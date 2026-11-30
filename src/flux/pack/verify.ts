// src/flux/pack/verify.ts — recompile-provenance : la vérification SOUND d'un pack `open` (node + worker).
//
// Décision owner (« ok A ») : au lieu d'ÉCHANTILLONNER les sorties (best-effort — un mensonge à un
// flottant de mesure nulle, à un joint multi-knob, ou dans une queue de période échappait), on
// RECOMPILE la source livrée en wasm avec la MÊME toolchain épinglée, et on compare les OCTETS au wasm
// livré (via le wasmHash scellé). Identiques ⇒ le wasm livré EST la compilation de la source ⇒ SOUND
// pour TOUTES les entrées d'un coup (tous knobs, toutes valeurs, multi-knob, périodes géantes, batch ET
// live). Remplace tout l'appareil d'échantillonnage (hostSweep/corpus/advance) par un hash-compare.
//
// Importe binaryen (via compileDagWasmPack) ⇒ node OU le worker de compilation du navigateur
// (flux-compiler-worker, qui charge DÉJÀ binaryen à l'intent éditeur) — JAMAIS le chemin de chargement
// léger `openFluxPack` (loader.ts, browser-safe), qui reste sans binaryen. La détermination du rebuild
// (même source + même toolchain ⇒ mêmes octets) est l'invariant de la gate rebuild (§2.6, golden packHash).

import { openFluxPack } from './loader.ts';
import type { SafetyOpts } from './loader.ts';
import type { DetImports } from '../lang/wasm-run.ts';
import { unzip } from './zip.ts';
import { sha256hex, jcs } from './manifest.ts';
import { compileDagWasmPack } from '../lang/wasm.ts';
import { sourceToDag, derivePackPresentation } from '../display/indicator.ts';
import { N_MAX } from '../lang/limits.ts';

export interface VerifyResult { ok: true; verifiable: boolean }

/**
 * Vérifie un pack par RECOMPILE-PROVENANCE (§2.4) : le wasm livré EST-il la compilation de sa SOURCE ?
 * Charge (safety gauntlet + seal), recompile la source (parse/lower/infer/lowerToDag → binaryen) avec la
 * capacité + nMax du pack, et exige `sha256(recompilation) == manifeste.wasmHash` (que openFluxPack a
 * déjà collé au wasm livré) ⇒ le wasm livré == la recompilation, byte-exact, pour TOUTES les entrées.
 * Couple aussi le meta, la période (maxLen) et la présentation à la même recompilation/source.
 * `verifiable:false` = pack sans source (closed) : confiance = sceau + sandbox. {ok:false} = pack qui
 * MENT ou artefact invalide. TOTAL (jamais un throw), async (crypto.subtle).
 */
export async function verifyPack(bytes: Uint8Array, det?: DetImports, opts?: SafetyOpts): Promise<VerifyResult | { ok: false; error: string }> {
  const opened = await openFluxPack(bytes, det, opts); // charge + safety + seal + gate maxLen
  if (!opened.ok) return opened;
  const uz = unzip(bytes);
  if (!uz.ok) return uz;
  const srcBytes = uz.entries.get('src/main.flux');
  if (!srcBytes) return { ok: true, verifiable: false }; // closed/wasm-only : non vérifiable (sceau + sandbox)
  let source: string;
  try { source = new TextDecoder('utf-8', { fatal: true }).decode(srcBytes); }
  catch { return { ok: false, error: 'verify : src/main.flux illisible (non UTF-8)' }; }
  const envNMax = opts?.nMax ?? N_MAX;

  // source → IR (front-end, total : jamais un throw sur du texte hostile) — l'IR de confiance
  const lowered = sourceToDag(source, { nMax: envNMax });
  if (!lowered.ok) return { ok: false, error: `verify : la source ne compile pas (${lowered.diagnostics.length} diagnostic·s)` };
  const dag = lowered.dag;
  // couplage maxLen ↔ source : le manifeste ne peut pas mentir sur la période réelle (gate navigateur)
  if (opened.manifest.maxLen !== lowered.maxLen) return { ok: false, error: `verify : manifeste.maxLen ${opened.manifest.maxLen} ≠ source (${lowered.maxLen})` };

  // PROVENANCE : recompile la source avec la capacité + nMax du pack, compare les OCTETS (via le hash
  // scellé). compileDagWasmPack est DÉTERMINISTE (source + toolchain ⇒ octets) ; capacité = celle du wasm
  // livré (déjà cross-checkée manifeste.memory par openFluxPack) ⇒ un rebuild honnête est byte-identique.
  let rebuilt;
  try { rebuilt = compileDagWasmPack(dag, { capacity: opened.mod.capacity, nMax: envNMax }); }
  catch (e) { return { ok: false, error: `verify : recompilation impossible (${String(e)})` }; }
  if (!rebuilt.ok) return { ok: false, error: `verify : recompilation échouée (${rebuilt.error})` };
  // provenance sous fallback (design optimiseur §5) : une recompilation NON-nominale (gate
  // locale a écarté l'optimiseur) ne peut PAS conclure — fail-closed avec la vraie cause,
  // jamais un faux « pack ment » (le build nominal refuse de sceller un optDiag, writer).
  if (rebuilt.optDiag !== undefined) {
    return { ok: false, error: `verify : recompilation non-nominale (${rebuilt.optDiag}) — impossible de conclure la provenance` };
  }
  const rebuiltHash = await sha256hex(rebuilt.mod.bytes);
  if (rebuiltHash !== opened.manifest.wasmHash) {
    // diagnostic PRÉCIS (finding pass-1, M1) : distinguer « pack d'une toolchain ANTÉRIEURE /
    // sans optimiseur » (recompile O0 == wasm livré) du vrai mensonge sémantique.
    const rebuiltO0 = compileDagWasmPack(dag, { capacity: opened.mod.capacity, nMax: envNMax, optLevel: 0 });
    if (rebuiltO0.ok && (await sha256hex(rebuiltO0.mod.bytes)) === opened.manifest.wasmHash) {
      return { ok: false, error: 'verify : pack construit par une toolchain antérieure (sans optimiseur T1) — re-publier avec la toolchain courante' };
    }
    return { ok: false, error: 'verify : le wasm livré ≠ recompilation de la source (le pack ment sur sa sémantique)' };
  }

  // le meta, la présentation : dérivés de la MÊME recompilation/source ⇒ couplés aussi (une forge de
  // meta.json — offsets/stateBytes/paramCells — ou de présentation est démasquée par égalité JCS).
  const metaBytes = uz.entries.get('module/meta.json');
  let shippedMeta: unknown;
  try { shippedMeta = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(metaBytes as Uint8Array)); }
  catch { return { ok: false, error: 'verify : module/meta.json illisible' }; }
  try {
    // P3-T2.c : le scenePlan (méta de PRÉSENTATION) est hors CompiledMeta — séparé du compare
    // compute puis prouvé contre la RE-DÉRIVATION de la source. Provenance TOTALE : valeur ET
    // présence — l'OMISSION est une forge (un pack muet d'une source à scène changerait le
    // display en silence, classe A-LOW-2), l'AJOUT sur source sans scène aussi. openFluxPack a
    // déjà validé la FORME du plan livré ; ici on prouve son ORIGINE.
    const { scenePlan: shippedPlan, ...shippedMetaCore } = shippedMeta as { scenePlan?: unknown } & Record<string, unknown>;
    if (jcs(shippedMetaCore) !== jcs(rebuilt.mod.meta)) return { ok: false, error: 'verify : module/meta.json ≠ recompilation (méta forgée)' };
    if ((shippedPlan === undefined) !== (lowered.scenePlan === null)) return { ok: false, error: 'verify : scenePlan livré ↔ source désaccordés (présence/omission forgée)' };
    if (shippedPlan !== undefined && jcs(shippedPlan) !== jcs(lowered.scenePlan)) return { ok: false, error: 'verify : scenePlan ≠ recompilation (plan forgé)' };
    if (jcs(opened.manifest.presentation) !== jcs(derivePackPresentation(dag))) return { ok: false, error: 'verify : manifeste.presentation ≠ source (présentation forgée)' };
  } catch (e) { return { ok: false, error: `verify : comparaison non canonicalisable (${String(e)})` }; }

  return { ok: true, verifiable: true };
}
