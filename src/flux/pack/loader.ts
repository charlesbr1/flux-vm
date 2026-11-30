// src/flux/pack/loader.ts — P2 étape 7c : le chargement SÉCURISÉ d'un module de pack.
//
// DESIGN-flux-wasm-runtime §2.5 : un pack est une entrée NON FIABLE. AVANT d'instancier :
//   • allowlist d'IMPORTS en HARD LOAD CHECK — ⊆ detmath.{log,…,fmod} ; tout autre = refus.
//     L'hôte ne lie AUCUN autre import ⇒ zéro surface syscall, même pour un module forgé.
//   • allowlist d'EXPORTS — ⊆ {memory,run,advance,reset,warmup,beginWindow,warmupRange} (et les 4 historiques présents ; warmup/beginWindow = M5 §8, fenêtrage).
//   • bombe MÉMOIRE : la section memory est PARSÉE DEPUIS LES OCTETS (l'API JS ne la révèle
//     qu'après allocation, trop tard) → min=max exigé (Q1, grow impossible) + collé au
//     manifeste + cap de politique.
// `WebAssembly.Module(bytes)` COMPILE sans INSTANCIER (aucune exécution) — les allowlists
// se lisent là ; la limite mémoire se parse à la main. TOTAL : {ok:false}, jamais un throw.
// Browser-safe (AUCUN binaryen) : c'est le chemin de chargement léger. La VÉRIFICATION de
// sémantique (recompile-provenance, qui recompile la source) vit dans verify.ts — node/worker,
// binaryen — pour ne jamais alourdir ce chemin. L'instanciation reste attachCompiledFlux (runtime unique).

import { attachCompiledFlux, DETMATH_ID } from '../lang/wasm-run.ts';
import type { CompiledFlux, CompiledMeta, DetImports } from '../lang/wasm-run.ts';
import { validateScenePlanShape } from '../lang/draw.ts'; // P3-T2.c : frontière non-fiable du plan (browser-safe, zéro binaryen)
import { showForged } from '../lang/show-forged.ts'; // O1 : présentation sûre des noms/clés forgés dans les rejets (feuille partagée draw/loader/wasm-run)
import type { ScenePlan } from '../lang/draw.ts';
import { unzip } from './zip.ts';
import { parseManifest, sha256hex, jcs } from './manifest.ts';
import type { FluxManifest } from './manifest.ts';
import { N_MAX } from '../lang/limits.ts';

const IMPORT_ALLOW = new Set(['log', 'exp', 'sin', 'cos', 'tan', 'atan', 'pow', 'atan2', 'fmod']);
const EXPORT_ALLOW = new Set(['memory', 'run', 'advance', 'reset', 'warmup', 'beginWindow', 'warmupRange', 'stageAsset']); // M5 : surface fenêtrage ; warmupRange = warmup batch É6 (P2.6 — ALLOW seul, jamais REQUIRED : les packs pré-É6 restent valides) ; stageAsset = dépôt de barre d'actif T2 (O1 ∪ R92-Z2, convergence indépendante — même patron ALLOW-seul : émis SSI la source a `series()`, type-checké à l'usage par wasm-run R54)
const EXPORT_REQUIRED = ['memory', 'run', 'advance', 'reset'];
const MAX_POLICY_PAGES = 8192; // 512 Mo plafond dur par instance (§2.5 + §7.3)
// schéma FERMÉ de meta.json (audit D2 — miroir de MANIFEST_KEYS) : meta.json est une frontière NON
// FIABLE au même titre que le manifeste ; sans liste blanche, une clé OWN inconnue (`{...meta, evilExtra}`)
// survivait jusqu'au consommateur (`mod.meta.evilExtra`). Clés = CompiledMeta (7 requises + paramCells opt)
// + assetKeys opt (O1 : multi-actifs T2 — le writer l'émet depuis CompiledMeta pour toute source à
// `series()` ; sans cette clé le pack était INCHARGEABLE. La VALIDATION du champ vit dans validateMeta
// [gardes Z7 R54/R55/R56 + borne layout 6+6K], exécutée par attachCompiledFlux via loadPackModule —
// le schéma fermé ne fait qu'ADMETTRE la clé, jamais la croire)
// + scenePlan opt (P3-T2.c : IR canvas — validé par validateScenePlanShape puis STRIPPÉ de la méta compute).
const META_KEYS = new Set(['capacity', 'pages', 'totalBytes', 'stateBytes', 'barBase', 'sinkColumnCount', 'sinks', 'paramCells', 'assetKeys', 'scenePlan']);

export interface SafetyOpts {
  /** collé au manifeste (Q1) : pages déclarées ⇒ le module DOIT avoir min=max=cette valeur. */
  expectedPages?: number;
  /** plafond de politique (défaut MAX_POLICY_PAGES). */
  maxPages?: number;
  /** N_max dynamique (§3.2.7) : le plafond `nMax` de la CIBLE de chargement (défaut navigateur `N_MAX`).
   * openFluxPack REFUSE un pack dont `maxLen > nMax` (période au-delà de ce que la cible tolère). */
  nMax?: number;
}

/** vérifie l'innocuité d'un module compilé AVANT instanciation (allowlists + limites mémoire). */
export function checkModuleSafety(bytes: Uint8Array, opts?: SafetyOpts): { ok: true } | { ok: false; error: string } {
  if (!(bytes instanceof Uint8Array)) return { ok: false, error: 'safety : Uint8Array attendu' };
  // parse mémoire AVANT toute compilation (le moins de code exécuté sur des octets hostiles)
  const mem = parseMemoryLimits(bytes);
  if (!mem.ok) return mem;
  if (mem.min !== mem.max) return { ok: false, error: `safety : mémoire growable (min ${mem.min} ≠ max ${mem.max}) — Q1 exige min=max` };
  const maxPages = opts?.maxPages ?? MAX_POLICY_PAGES;
  if (mem.max > maxPages) return { ok: false, error: `safety : ${mem.max} pages > plafond ${maxPages}` };
  if (opts?.expectedPages !== undefined && mem.max !== opts.expectedPages) {
    return { ok: false, error: `safety : mémoire ${mem.max} pages ≠ manifeste ${opts.expectedPages} (Q1 = contrat)` };
  }
  // compile (sans instancier) pour lire imports/exports via l'API statique
  let mod: WebAssembly.Module;
  try { mod = new WebAssembly.Module(bytes as BufferSource); }
  catch (e) { return { ok: false, error: `safety : module invalide (${String(e)})` }; }
  // O1 (classe loader.ts fermée avec :130) : les NOMS d'imports/exports d'un module FORGÉ sont des
  // strings arbitraires — interpolés bruts, un nom à bidi/contrôles rendait le message de rejet
  // trompeur en console/UI (trojan-source). showForged échappe + borne (patron show() T6).
  for (const imp of WebAssembly.Module.imports(mod)) {
    if (imp.module !== 'detmath' || !IMPORT_ALLOW.has(imp.name)) {
      return { ok: false, error: `safety : import interdit ${showForged(imp.module)}.${showForged(imp.name)} (⊆ detmath.{…} exigé)` };
    }
  }
  const exps = new Set<string>();
  for (const ex of WebAssembly.Module.exports(mod)) {
    if (!EXPORT_ALLOW.has(ex.name)) return { ok: false, error: `safety : export interdit ${showForged(ex.name)}` };
    exps.add(ex.name);
  }
  for (const need of EXPORT_REQUIRED) if (!exps.has(need)) return { ok: false, error: `safety : export ${need} manquant` };
  return { ok: true };
}

/** charge un module de pack : safety gauntlet PUIS attachCompiledFlux (le runtime unique). */
export function loadPackModule(bytes: Uint8Array, meta: CompiledMeta, det?: DetImports, opts?: SafetyOpts): { ok: true; mod: CompiledFlux } | { ok: false; error: string } {
  const safe = checkModuleSafety(bytes, { expectedPages: meta?.pages, ...opts });
  if (!safe.ok) return safe;
  const a = attachCompiledFlux(bytes, meta, det, opts?.nMax); // N_max dynamique : le runtime borne les périodes à la cible de chargement
  if (!a.ok) return { ok: false, error: a.error };
  return { ok: true, mod: a.mod };
}

/** ouvre un .fluxpack (le chemin CONSOMMATEUR complet, browser-safe) : unzip durci → manifeste
 *  JCS → wasmHash scellé vérifié → det-math épinglée vérifiée (drift §2.5) → safety gauntlet →
 *  attach. TOTAL : {ok:false} sur tout écart, jamais un throw. Async (sha256 = crypto.subtle). */
export async function openFluxPack(bytes: Uint8Array, det?: DetImports, opts?: SafetyOpts): Promise<{ ok: true; mod: CompiledFlux; manifest: FluxManifest; scenePlan: ScenePlan | null } | { ok: false; error: string }> {
  const uz = unzip(bytes);
  if (!uz.ok) return uz;
  const mfBytes = uz.entries.get('manifest.json');
  if (!mfBytes) return { ok: false, error: 'pack : manifest.json absent' };
  const mf = parseManifest(mfBytes);
  if (!mf.ok) return mf;
  // N_max dynamique (§3.2.7) : un pack compilé pour une cible plus permissive (serveur/backtest, ex.
  // période 50 000) est REFUSÉ NET si la cible de chargement (défaut navigateur, nMax 10 000) ne peut
  // l'honorer — échec EARLY et clair, pas un crash tardif à l'instanciation d'un kernel trop long.
  // item 3 panier (round 2 scellage — 6ᵉ lecteur `> nMax`, frère du finding A round 1) : `??` ne
  // capture PAS NaN (opts.nMax=NaN passe `?? N_MAX`) ⇒ `maxLen > NaN` = false ⇒ la garde de cible
  // ci-dessous serait DÉSARMÉE (un pack SERVEUR de 2,8 Mo accepté sur cible navigateur, prouvé :
  // openFluxPack(serverPack,{nMax:NaN}).ok===true). Repli conservateur N_MAX ; fini INCHANGÉ.
  let envNMax = opts?.nMax ?? N_MAX;
  if (!Number.isFinite(envNMax)) envNMax = N_MAX;
  if (mf.manifest.maxLen > envNMax) {
    return { ok: false, error: `pack : maxLen ${mf.manifest.maxLen} > nMax de la cible (${envNMax}) — pack compilé pour une cible plus permissive (serveur/backtest ≈ ${mf.manifest.maxLen})` };
  }
  const wasm = uz.entries.get('module/analysis.wasm');
  const metaBytes = uz.entries.get('module/meta.json');
  if (!wasm || !metaBytes) return { ok: false, error: 'pack : module/analysis.wasm ou module/meta.json absent' };
  // le wasmHash SCELLÉ : le module livré DOIT être exactement celui du manifeste (intégrité)
  if ((await sha256hex(wasm)) !== mf.manifest.wasmHash) return { ok: false, error: 'pack : wasmHash ≠ manifeste (module altéré)' };
  // det-math ÉPINGLÉE : un consommateur à routines ≠ refuse (dérive de libm, protège I7)
  if (mf.manifest.pinnedRoutines.detMath !== (await sha256hex(new TextEncoder().encode(DETMATH_ID)))) {
    return { ok: false, error: 'pack : det-math épinglée ≠ celle de l’hôte (refus — dérive de routines)' };
  }
  // meta.json est une frontière NON FIABLE au même titre que le manifeste : parse strict PUIS
  // re-canonicalisation JCS identique (audit NEW-4 : sans elle, meta.json acceptait des clés dupliquées /
  // une forme non canonique / une clé OWN `__proto__` — inerte à verify mais piège pour un consommateur
  // qui fait `{...meta}`). Miroir exact de parseManifest.
  let metaText: string;
  try { metaText = new TextDecoder('utf-8', { fatal: true }).decode(metaBytes); }
  catch { return { ok: false, error: 'pack : module/meta.json illisible (non UTF-8)' }; }
  let metaParsed: unknown;
  try { metaParsed = JSON.parse(metaText); } catch { return { ok: false, error: 'pack : module/meta.json JSON invalide' }; }
  if (typeof metaParsed !== 'object' || metaParsed === null || Object.prototype.hasOwnProperty.call(metaParsed, '__proto__')) return { ok: false, error: 'pack : module/meta.json invalide (objet sans clé __proto__ exigé)' };
  try { if (jcs(metaParsed) !== metaText) return { ok: false, error: 'pack : module/meta.json non canonique (JCS re-sérialisé ≠ livré)' }; }
  catch (e) { return { ok: false, error: `pack : module/meta.json non canonicalisable (${String(e)})` }; }
  // schéma FERMÉ (audit D2) : toute clé OWN hors META_KEYS = refus (miroir manifeste, §2.5). AVANT le
  // cast — une clé inconnue re-canonicalisée (jcs préserve les clés OWN) passait tout le reste.
  for (const k of Object.keys(metaParsed as object)) {
    // O1 (registre T7 item 3) : k vient d'un JSON hostile — un bidi/contrôle interpolé brut
    // fabriquait un message trompeur (même patron trojan-source que show(), fermé ici en classe
    // avec les noms d'imports/exports ci-dessus).
    if (!META_KEYS.has(k)) return { ok: false, error: `pack : module/meta.json clé de premier niveau inconnue « ${showForged(k)} » (schéma fermé §2.5, miroir manifeste)` };
  }
  // P3-T2.c : le scenePlan est de la MÉTA DE PRÉSENTATION, pas du CompiledMeta — SPLITTÉ ici :
  // la méta compute (cache IDB, transport worker) ne porte jamais le plan ; le plan validé sort
  // par le champ dédié du retour.
  const { scenePlan: rawScenePlan, ...metaCore } = metaParsed as { scenePlan?: unknown } & Record<string, unknown>;
  const meta = metaCore as unknown as CompiledMeta;
  // cohérence COMPLÈTE méta ↔ manifeste (Q1 : l'empreinte déclarée est un contrat, pas une
  // surprise) : pages + stateCells + capacityMax doivent concorder, sinon rejet
  const mem = mf.manifest.memory;
  if (meta?.pages !== mem.pages || meta?.stateBytes / 8 !== mem.stateCells || meta?.capacity !== mem.capacityMax) {
    return { ok: false, error: 'pack : méta ≠ manifeste.memory (pages/stateCells/capacityMax incohérents)' };
  }
  // P3-T2.c : validation STRUCTURELLE du plan (schéma clos, bornes, index) + cohérence
  // plan.feeds ≡ colonnes déclarées du sink 'feed' — frontière NON FIABLE : un plan forgé
  // piloterait le renderer T3 en silence (classe A-LOW-2). AVANT l'instanciation wasm
  // (fail-fast : pas de coût module sur un plan pourri). Défensif sur meta.sinks (lui-même
  // non-fiable ici — loadPackModule le valide ensuite) ; la politique hôte fine (allowlists
  // tokens/gens, clamps) = sanitizer T6.
  let scenePlan: ScenePlan | null = null;
  if (rawScenePlan !== undefined) {
    const feedSink = Array.isArray(meta.sinks) ? meta.sinks.find((s) => s && s.s === 'feed') : undefined;
    const v = validateScenePlanShape(rawScenePlan, feedSink && Array.isArray(feedSink.kinds) ? feedSink.kinds.length : 0);
    if (!v.ok) return { ok: false, error: `pack : ${v.error}` };
    scenePlan = v.plan;
  }
  const loaded = loadPackModule(wasm, meta, det, { expectedPages: mf.manifest.memory.pages, ...opts });
  if (!loaded.ok) return loaded;
  return { ok: true, mod: loaded.mod, manifest: mf.manifest, scenePlan };
}

// ── parse minimal de la section memory (id 5) — LEB128, TOTAL ─────────────────

function parseMemoryLimits(bytes: Uint8Array): { ok: true; min: number; max: number } | { ok: false; error: string } {
  if (bytes.length < 8) return { ok: false, error: 'wasm : trop court' };
  // en-tête \0asm + version 1
  if (bytes[0] !== 0x00 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) return { ok: false, error: 'wasm : magic invalide' };
  if (bytes[4] !== 0x01 || bytes[5] !== 0x00 || bytes[6] !== 0x00 || bytes[7] !== 0x00) return { ok: false, error: 'wasm : version ≠ 1' };
  let p = 8;
  const u32 = (): { v: number; ok: true } | { ok: false } => {
    let shift = 0, result = 0, byte = 0, count = 0;
    do {
      if (p >= bytes.length || count >= 5) return { ok: false };
      byte = bytes[p++]; result |= (byte & 0x7f) << shift; shift += 7; count++;
    } while (byte & 0x80);
    return { v: result >>> 0, ok: true };
  };
  // ALLOWLIST de sections (pass-1 HIGH) : les modules Flux n'émettent QUE {type, import,
  // function, memory, export, code}. Rejeter tout le reste ferme d'un coup, AVANT
  // instanciation : table(4)/element(9) [bombe funcref], global(6), start(8) [CODE exécuté
  // à l'instanciation !], data(11), custom(0) [junk]. On balaye TOUT (jamais de retour
  // anticipé) : une 2e mémoire ou une section interdite APRÈS la mémoire est aussi bloquée.
  let mem: { min: number; max: number } | null = null;
  while (p < bytes.length) {
    const id = bytes[p++];
    const sz = u32(); if (!sz.ok) return { ok: false, error: 'wasm : taille de section illisible' };
    const end = p + sz.v;
    if (end > bytes.length) return { ok: false, error: 'wasm : section hors bornes' };
    if (!SECTION_ALLOW.has(id)) return { ok: false, error: `wasm : section id ${id} interdite (allowlist type/import/function/memory/export/code — table/global/start/data/custom refusés)` };
    if (id === 5) { // section memory
      const count = u32(); if (!count.ok) return { ok: false, error: 'wasm : count memory illisible' };
      if (count.v !== 1) return { ok: false, error: `wasm : ${count.v} mémoires ≠ 1 (Q1 : exactement une)` };
      const flags = u32(); if (!flags.ok) return { ok: false, error: 'wasm : flags memory illisibles' };
      const min = u32(); if (!min.ok) return { ok: false, error: 'wasm : min memory illisible' };
      if ((flags.v & 0x01) === 0) return { ok: false, error: 'wasm : mémoire sans max (growable non bornée)' };
      const max = u32(); if (!max.ok) return { ok: false, error: 'wasm : max memory illisible' };
      mem = { min: min.v, max: max.v };
    }
    p = end;
  }
  if (!mem) return { ok: false, error: 'wasm : section memory absente' };
  return { ok: true, min: mem.min, max: mem.max };
}
const SECTION_ALLOW = new Set([1, 2, 3, 5, 7, 10]); // type, import, function, memory, export, code
