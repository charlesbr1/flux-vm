// src/flux/pack/manifest.ts — P2 étape 7b : le manifeste .fluxpack + canonicalisation JCS.
//
// DESIGN-flux-wasm-runtime §2.2 : manifest.json en JSON canonique (RFC 8785 JCS — clés
// triées, échappement minimal) ⇒ deux builds du même manifeste = MÊMES octets (entrée du
// rebuild-gate). §2.5 : le manifeste est une frontière NON FIABLE — parse JSON strict →
// validation de schéma (own-property, PAS de pollution de proto) → re-canonicalisation JCS
// qui doit re-hasher IDENTIQUE. Browser-safe : aucune dépendance node.

// ── JCS (RFC 8785) : sérialisation canonique déterministe ─────────────────────
//
// clés triées par unités de code UTF-16 ; pas d'espaces ; strings via les règles JSON
// d'échappement minimal (JSON.stringify les respecte : " \ et contrôles U+0000..001F
// seuls échappés, non-ASCII littéral) ; nombres via toString ES (RFC §3.2.2.3 — exact pour
// notre domaine : entiers + décimaux simples de params ; NaN/Inf INTERDITS dans un manifeste).

import { MAX_NODES } from '../lang/limits.ts'; // borne des tableaux de méta, DÉRIVÉE du budget de graphe (source unique)

export function jcs(value: unknown): string {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'boolean') return value ? 'true' : 'false';
  if (t === 'number') {
    const n = value as number;
    if (!Number.isFinite(n)) throw new Error('JCS : nombre non fini interdit dans un manifeste');
    return Object.is(n, -0) ? '0' : String(n);
  }
  if (t === 'string') return JSON.stringify(value); // échappement JCS-conforme
  if (Array.isArray(value)) return '[' + value.map(jcs).join(',') + ']';
  if (t === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + jcs(obj[k])).join(',') + '}';
  }
  throw new Error(`JCS : valeur non sérialisable (${t})`);
}

const enc = new TextEncoder();
export function canonicalBytes(value: unknown): Uint8Array { return enc.encode(jcs(value)); }

// ── le manifeste ──────────────────────────────────────────────────────────────

export interface ParamSchema { name: string; kind: 'int' | 'float'; default: number; lo: number | null; hi: number | null; step: number }
/** sortie du système de kinds (D2) par sink : le consommateur rend SANS inférer. Miroir de
 * `PackPresentationSink` (flux/display/indicator.ts, l'ÉMETTEUR) — les cosmétiques authorés et le
 * canal couleur sont OPTIONNELS (omis quand par défaut ⇒ manifeste byte-identique). */
export interface PresentationSink {
  s: string;
  label: string | null;
  names: Array<string | null>;
  mode: string; paneScale: string | null; paneRange?: [number, number]; refLines: number[]; cssClass: string | null; a11y: string | null;
  /** cosmétiques authorés (§3.2.6 règle 6, #14a) — un consommateur typé les voit. */
  glyph?: string; title?: string; width?: number; offset?: number; precision?: number;
  /** #14b G : index de la colonne CANAL COULEUR par-barre (u32) parmi les colonnes du sink —
   * absent si pas de canal `{ color: }` ; les `names` décrivent les SÉRIES seules ([0, colorIdx)). */
  colorIdx?: number;
  /** #8 : offsets d'affichage PAR SÉRIE portés par la DÉFINITION (ichimoku chikou/senkou,
   * fractal −2), tronqués aux séries. **Dérive de miroir corrigée 2026-07-25** : l'ÉMETTEUR
   * (`PackPresentationSink`, display/indicator.ts) l'émet depuis #8, ce miroir ne le déclarait
   * pas ⇒ un consommateur TYPÉ du pack ne voyait pas des offsets qui voyageaient réellement.
   * Même classe de bug que celle qu'U-D1 a évitée pour `unit` en mettant ce miroir à jour. */
  offsets?: number[];
  /** U-D1 : l'UNITÉ de l'axe lue au tag (A14 `meas[u]` units §6) — le consommateur ÉTIQUETTE
   * sans ré-inférer. Absente quand il n'y en a pas ⇒ manifeste byte-identique. */
  unit?: string;
  /** U-D1 : axe à unités MIXTES (co-tracé incompatible) — omis sinon ; JAMAIS avec `unit`. */
  unitMixed?: true;
}

/** sha256 hex (crypto.subtle — présent en navigateur ET node ≥ 20). */
export async function sha256hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export interface FluxManifest {
  format: 'fluxpack/1';
  kind: 'indicator' | 'representation' | 'tool' | 'app';
  distribution: 'open' | 'closed' | 'licensed';
  name: string;
  version: string;
  license: string;          // SPDX
  author: string;
  wasmHash: string;         // ⊕ sha256(module/analysis.wasm)
  compiler: { fluxc: string; binaryen: string };        // ⊕
  pinnedRoutines: { detMath: string };                  // ⊕
  memory: { pages: number; stateCells: number; capacityMax: number }; // ⊕ Q1
  /** N_max dynamique (§3.2.7) : la période/délai RÉEL max du programme (bornes-hautes de knobs comprises).
   * Le loader gate `nMax(env) ≥ maxLen` — un pack serveur (période 50 000) est REFUSÉ net au navigateur. */
  maxLen: number;
  params: ParamSchema[];
  presentation: PresentationSink[];
  capabilities: string[];   // default-deny : [] pour ANALYSE
  gate: { corpusBars: number; sinkColumns: number; liveChecked: boolean; paramSweep: number };
  icon?: string;
  iconAlt?: Record<string, string>;
  encryption?: { alg: string; kdf: string; nonce: string; keyRef: string; licenseServer?: string };
}

const SPDX_RE = /^[A-Za-z0-9.+()-]+( (AND|OR|WITH) [A-Za-z0-9.+()-]+)*$/;
const HEX64 = /^[0-9a-f]{64}$/;
/** plafond de longueur des tableaux du manifeste (params/presentation/capabilities) : un pack
 *  légitime a ≤ MAX_NODES nœuds ⇒ autant de knobs/sinks au plus (pass-2 sibling anti-DoS).
 *  DÉRIVÉ du budget (R4-ties) — le littéral 1024 divergeait du budget à chaque bump. */
const MANIFEST_ARRAY_MAX = MAX_NODES;
/** liste blanche des clés de premier niveau (schéma fermé §2.5) — toute autre clé = refus. */
const MANIFEST_KEYS = new Set(['format', 'kind', 'distribution', 'name', 'version', 'license', 'author', 'wasmHash', 'compiler', 'pinnedRoutines', 'memory', 'maxLen', 'params', 'presentation', 'capabilities', 'gate', 'icon', 'iconAlt', 'encryption']);

/** validation de schéma d'un manifeste PARSÉ (frontière non fiable) — own-property seul,
 *  jamais un throw : {ok:false} sur tout écart. Ne fait PAS confiance aux valeurs héritées. */
export function validateManifest(v: unknown): { ok: true; manifest: FluxManifest } | { ok: false; error: string } {
  const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
  const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
  if (!isObj(v)) return { ok: false, error: 'manifeste : objet attendu' };
  // SCHÉMA FERMÉ (audit NEW-4) : rejeter toute clé de premier niveau INCONNUE. Un manifeste OPEN est
  // forgeable et re-canonicalisé (jcs préserve les clés inconnues en position triée) ⇒ sans liste
  // blanche, une clé injectée survivait — inerte à verifyPack mais piège pour un consommateur qui fait
  // `{...manifest}`. Rejette aussi `__proto__` (clé OWN que JSON.parse matérialise) : hors liste ⇒ refus.
  for (const k of Object.keys(v)) if (!MANIFEST_KEYS.has(k)) return { ok: false, error: `manifeste : clé de premier niveau inconnue « ${k} » (schéma fermé §2.5)` };
  const S = (k: string): string | null => (own(v, k) && typeof v[k] === 'string' ? (v[k] as string) : null);
  const need = (k: string): string | { e: string } => { const s = S(k); return s === null ? { e: `manifeste : ${k} (chaîne) manquant` } : s; };

  if (v.format !== 'fluxpack/1') return { ok: false, error: 'manifeste : format ≠ fluxpack/1' };
  if (!['indicator', 'representation', 'tool', 'app'].includes(v.kind as string)) return { ok: false, error: 'manifeste : kind invalide' };
  const dist = v.distribution;
  if (!['open', 'closed', 'licensed'].includes(dist as string)) return { ok: false, error: 'manifeste : distribution invalide' };
  for (const k of ['name', 'version', 'author']) { const r = need(k); if (typeof r === 'object') return { ok: false, error: r.e }; }
  const lic = need('license'); if (typeof lic === 'object') return { ok: false, error: lic.e };
  if (!SPDX_RE.test(lic)) return { ok: false, error: 'manifeste : license non SPDX' };
  const wh = need('wasmHash'); if (typeof wh === 'object') return { ok: false, error: wh.e };
  if (!HEX64.test(wh)) return { ok: false, error: 'manifeste : wasmHash non sha256-hex' };
  if (!isObj(v.compiler) || typeof v.compiler.fluxc !== 'string' || typeof v.compiler.binaryen !== 'string') return { ok: false, error: 'manifeste : compiler {fluxc,binaryen} exigé' };
  if (!isObj(v.pinnedRoutines) || !(typeof v.pinnedRoutines.detMath === 'string' && HEX64.test(v.pinnedRoutines.detMath))) return { ok: false, error: 'manifeste : pinnedRoutines.detMath sha256 exigé' };
  if (!isObj(v.memory)) return { ok: false, error: 'manifeste : memory manquant' };
  for (const k of ['pages', 'stateCells', 'capacityMax']) if (!Number.isInteger(v.memory[k]) || (v.memory[k] as number) < 0) return { ok: false, error: `manifeste : memory.${k} entier ≥ 0 exigé` };
  // N_max dynamique (§3.2.7) : check STRUCTUREL (entier ≥ 0) ; la borne sémantique nMax(env) ≥ maxLen
  // est appliquée par le loader (openFluxPack) qui connaît la cible du chargement.
  if (!Number.isInteger(v.maxLen) || (v.maxLen as number) < 0) return { ok: false, error: 'manifeste : maxLen entier ≥ 0 exigé (N_max dynamique §3.2.7)' };
  if (!Array.isArray(v.params)) return { ok: false, error: 'manifeste : params doit être un tableau' };
  // BORNE DE LONGUEUR (anti-DoS) : un pack légitime a une poignée de knobs/sinks (≤ le nb de
  // nœuds d'entrée). Sans cap, un manifeste forgé (≤ cap zip) porte ~500k params ⇒ un consommateur
  // qui construit l'UI de params (une tuile/slider par entrée) explose — rejet O(1) au parse.
  if ((v.params as unknown[]).length > MANIFEST_ARRAY_MAX) return { ok: false, error: `manifeste : ${(v.params as unknown[]).length} params > ${MANIFEST_ARRAY_MAX}` };
  for (const p of v.params as unknown[]) {
    if (!isObj(p) || typeof p.name !== 'string' || !['int', 'float'].includes(p.kind as string)) return { ok: false, error: 'manifeste : param malformé' };
    for (const k of ['default', 'step']) if (typeof p[k] !== 'number' || !Number.isFinite(p[k] as number)) return { ok: false, error: `manifeste : param.${k} fini exigé` };
    for (const k of ['lo', 'hi']) if (p[k] !== null && (typeof p[k] !== 'number' || !Number.isFinite(p[k] as number))) return { ok: false, error: `manifeste : param.${k} (nombre|null) exigé` };
  }
  if (!Array.isArray(v.presentation)) return { ok: false, error: 'manifeste : presentation doit être un tableau' };
  if ((v.presentation as unknown[]).length > MANIFEST_ARRAY_MAX) return { ok: false, error: `manifeste : ${(v.presentation as unknown[]).length} sinks de présentation > ${MANIFEST_ARRAY_MAX}` };
  if (!Array.isArray(v.capabilities) || (v.capabilities as unknown[]).length > MANIFEST_ARRAY_MAX || (v.capabilities as unknown[]).some((c) => typeof c !== 'string')) return { ok: false, error: 'manifeste : capabilities [string] (≤ cap) exigé' };
  // default-deny §2.5 : SEUL un pack app-plane déclare des capabilities ; indicator/
  // representation/tool sont TOUS plan ANALYSE ⇒ 0 capability (pass-1 : la garde testait
  // `dist !== 'app'` [dist n'est jamais 'app' → clause morte] et ne couvrait qu'indicator)
  if (v.kind !== 'app' && (v.capabilities as unknown[]).length !== 0) return { ok: false, error: 'manifeste : un pack ANALYSE (indicator/representation/tool) ne déclare AUCUNE capability (default-deny §2.5)' };
  if (!isObj(v.gate)) return { ok: false, error: 'manifeste : gate manquant' };
  // sous-champs gate typés/bornés — MÊMES garanties fail-closed que memory/params/compiler. Le
  // manifeste est une frontière NON FIABLE (§2.5) : un `gate:{}` ou `gate.corpusBars:-5` forgé ne
  // doit PAS passer, même si aucun consommateur actuel ne lit ces champs (défense en profondeur).
  for (const k of ['corpusBars', 'sinkColumns', 'paramSweep']) if (!Number.isInteger(v.gate[k]) || (v.gate[k] as number) < 0) return { ok: false, error: `manifeste : gate.${k} entier ≥ 0 exigé` };
  if (typeof v.gate.liveChecked !== 'boolean') return { ok: false, error: 'manifeste : gate.liveChecked booléen exigé' };
  if (dist === 'licensed') {
    if (!isObj(v.encryption)) return { ok: false, error: 'manifeste : distribution licensed exige un bloc encryption (§2.7)' };
    // sous-champs encryption : EXACTEMENT ce qu'un futur consommateur de déchiffrement lirait — un
    // `encryption:{}` ou `alg:123` forgé sous licensed doit être rejeté fail-closed, pas fait confiance.
    for (const k of ['alg', 'kdf', 'nonce', 'keyRef']) if (typeof v.encryption[k] !== 'string') return { ok: false, error: `manifeste : encryption.${k} (chaîne) exigé` };
    if (own(v.encryption, 'licenseServer') && typeof v.encryption.licenseServer !== 'string') return { ok: false, error: 'manifeste : encryption.licenseServer (chaîne) exigé' };
  } else if (own(v, 'encryption')) {
    return { ok: false, error: 'manifeste : encryption réservé à distribution licensed' };
  }
  return { ok: true, manifest: v as unknown as FluxManifest };
}

/** parse + valide + EXIGE la re-canonicalisation identique (anti-injection §2.5). */
export function parseManifest(bytes: Uint8Array): { ok: true; manifest: FluxManifest } | { ok: false; error: string } {
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return { ok: false, error: 'manifeste : octets non UTF-8' }; }
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return { ok: false, error: 'manifeste : JSON invalide' }; }
  const val = validateManifest(parsed);
  if (!val.ok) return val;
  // les octets livrés DOIVENT être déjà canoniques (un manifeste non-JCS = rejet : pas de
  // canonicalisation silencieuse d'une entrée non fiable)
  let recanon: string;
  try { recanon = jcs(parsed); } catch (e) { return { ok: false, error: `manifeste : non canonicalisable (${String(e)})` }; }
  if (recanon !== text) return { ok: false, error: 'manifeste : octets non canoniques (JCS re-sérialisé ≠ livré)' };
  return val;
}
