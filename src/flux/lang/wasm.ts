// src/flux/lang/wasm.ts — P2 étape 5 : le backend WASM (Binaryen) + la gate I7.
//
// DESIGN (décisions actées — trail dans HANDOFF-flux-P1-asbuilt.md) :
//   • UNITÉ DE COMPILATION = (dag, params RÉSOLUS, capacité barres). Les inputs sont
//     résolus au compile (clamp = miroir exact d'inputVal) : un knob qui change ⇒
//     recompilation + re-gate. Conséquences : layout d'état 100% statique, Memory
//     min=max EXACTE (Q1 : « le plafond n'est pas un check, c'est l'ALLOCATION »),
//     et la gate I7 valide LES OCTETS ET L'INSTANCE QUI SERVENT — zéro écart
//     validé≠servi. Les scalaires dérivés des params (alpha, 1−alpha, dénominateurs)
//     sont calculés UNE fois dans l'émetteur avec les MÊMES opérations f64 que les
//     constructeurs de l'interpréteur.
//   • UN SEUL CORPS PAR-PLAGE `$stepRange(i0, i1, cbBase, colStride)` (O4b É0 — la boucle
//     de barres vit DANS le module) partagé par `run(n)` (batch : colonnes de barres,
//     stride cap·8) et `advance`/`warmup` (live : plage de 1 sur le scratch barre-live en
//     queue d'état, stride 8 — scratch INERTE, re-zéroé en épilogue). LIVE≡BATCH par
//     CONSTRUCTION dans le module — la seule couture (bases de colonnes vs scratch) est
//     elle-même sous la gate (passe batch + passe live).
//   • KERNELS = la forme STEPPER canonique (celle d'interp-live, prouvée ≡ batch à
//     l'octet à l'étape 2). Depuis O4b É2/É3 : les kernels à SCALAIRES PERSISTÉS sont
//     INLINÉS PAR NŒUD dans le corps de plage (scalaires hissés en locals, rings en
//     mémoire — 24 kinds : 13 carry É2 + l'op cross, 11 ring/déque/winw É3) ; seuls
//     les ring-scans PURS (wma, cci, change, stderr, percentrank — zéro scalaire
//     persisté) restent des FONCTIONS partagées par kind.
//     Les positions de rings sont DÉRIVÉES du compteur de barre (slot k = k mod p),
//     jamais stockées — le plan A13 (stateCellsOf, source unique dag.ts) EST la carte
//     d'allocation. macd = 3 ema + composition f64 pure (quantization au sink seul, politique
//     f64 canonique) ; bollinger = slide + stdev + composition f64 pure.
//   • CANONICAL-NA aux frontières OBSERVABLES : les valeurs par-barre vivent dans des
//     LOCALS wasm (la frame, pas la mémoire linéaire) où un NaN circule avec payload
//     libre — aucune op du jeu n'observe un payload (que des x≠x et de l'arithmétique).
//     Le motif 0x7FF8… est forcé à CHAQUE écriture de colonne de sink (i64.store du
//     jumeau bit-exact du canonStore de l'interpréteur) et à la sérialisation snapshot
//     (§7.2 : frontières de stockage/sérialisation).
//   • DÉTERMINISME (§7.2/§7.4) : transcendantaux = IMPORTS 'detmath' (les MÊMES
//     routines det-math épinglées que l'interpréteur — jamais Math.*) ; `%` = import
//     fmod DE LA LIBM AS depuis P2.1 (liaison directe wasm→wasm — bit-identique au % JS,
//     IEEE-exact, NaN fabriquée canonicalisée dans l'AS) ; round = f64.nearest NATIF (l'interpréteur porte le jumeau JS
//     2^52) ; min/max = la chaîne de sélection EXACTE d'A8 (JAMAIS f64.min/max natifs :
//     NaN-propagateurs ET min(−0,+0)=−0 ≠ le `a<b?a:b` de l'oracle) ; constantes NaN
//     émises par i64.const+reinterpret (un NaN marshalé à travers l'API JS de Binaryen
//     n'a pas de bits garantis) ; optimize O3 OBLIGATOIRE (pipeline épinglé O3/shrink0/
//     fastMath(false)/MVP, re-validé par la gate à CHAQUE compile — DESIGN-flux-wasm-
//     runtime §3, décision 6 évoluée) ; binaryen ÉPINGLÉ (130.0.0).
//   • GATE I7 (bloquante, à CHAQUE compilation — §7.1/§7.2) : l'oracle = l'interpréteur
//     (runDag) ; le candidat = l'instance wasm. Corpus HOSTILE déterministe adaptatif
//     (longueur ≥ maxLen résolu + marge : trous, ±Inf, −0, 0xFFF8 bruts, demi-entiers,
//     plat, monotone, magnitudes 1e±9) comparé À L'OCTET sur toutes les colonnes de
//     sinks, en batch PUIS en live (advance barre-à-barre), PUIS sur les données
//     réelles si fournies. Toute divergence ⇒ { ok:false } — compilation BLOQUÉE,
//     l'interpréteur reste le moteur qui sert.
//   • MÉMOIRE (Q1) : interne, exportée, min=max = ceil(layout/64Ko) pages — grow
//     IMPOSSIBLE. Layout : [header barCount][cellules d'état][6 colonnes de barres]
//     [colonnes de sinks], le tout dimensionné à la capacité déclarée au compile.
//   • SURFACE 'recursive' (engine-core) : make ≡ instancier+reset ; advance(bar) ≡ le
//     pas live ; snapshot/restore ≡ copie de la région d'état (checkpoint = memcpy,
//     repris à l'octet — prouvé par test). Le BRANCHEMENT chart (LIVE_OF des defs
//     flux) attend la décision de chargement Binaryen-navigateur — voir l'as-built.
//
// Node-only (import binaryen) : AUCUN module navigateur ne doit importer ce fichier —
// le chemin chart (flux/display/indicator.ts) reste sur l'interpréteur.

import binaryen from 'binaryen';
import type { BarData, RunResult, RunError } from './interp.ts';
import { runDag, badScanBody } from './interp.ts';
import { MAX_NODES, N_ACTIVE_MAX, N_MAX, implicitLenHi } from './limits.ts';
import type { Dag, DagNode } from './dag.ts';
import { planMemory, stateCellsOf, verifyA13Plan, lengthInputIds, clockBucketStart } from './dag.ts';
import { validateDagShape, show } from './dag-validate.ts'; // MT-SHOW purge r1-A : show — parité de texte du message « source d'actif malformée » avec dag-validate (les deux échappent)
import type { MergedScript, RewriteRule } from './opt.ts';
import { mergeDags, optimizeDag, T1_RULES } from './opt.ts';
import type { CompiledFlux, CompiledMeta, DetImports, WasmRunOk, ParamCell } from './wasm-run.ts';
import { attachCompiledFlux, defaultDetImports, CANON_BITS, PAGE } from './wasm-run.ts';
import type { Kind } from './kinds.ts';

/** Borne osc non finie → null PAR BORNE dans le meta SÉRIALISABLE (JSON/jcs n'ont pas d'Infinity ;
 *  present.ts pilote par Number.isFinite ⇒ null ≡ ±∞ ≡ auto-échelle, la borne FINIE survit en refLine).
 *  Couvre le tout-∞ (OSC_FULL : cci/roc/returns — fix S5, [null,null] inchangé byte) ET le MIXTE
 *  (osc(0,∞) d'ulcerIndex — revue C passe-C HIGH : le mixte est devenu NOMINAL, l'ancien rejet-jcs cassait
 *  buildFluxPack sur l'usage normal ; un dérivé débordé comme `rsi·1e308` packe aussi désormais, ses
 *  valeurs débordées étant des trous ±Inf au runtime). Le cast est la FRONTIÈRE mémoire(±∞)↔JSON(null),
 *  confinée ici : le type reste `Kind` (aucun consommateur ne lit une borne sans isFinite / garde null). */
/** R20-Z7 : sink.kinds FORGÉ (non-array, entrée null/non-objet) — rejet PROPRE de la jambe
 * compile (« jamais un throw ») ; le contrat writer (P4bis-A/S1-A/S2-A) attend {ok:false}
 * /compile/ sur les 3 voies. Les moteurs batch/live ignorent kinds (métadonnée de
 * présentation) — l'asymétrie accept-moteurs/reject-compile est by-design (consommateur). */
function sinkKindsErrorOf(dag: Dag): string | null {
  if (dag == null || !Array.isArray((dag as { sinks?: unknown }).sinks)) return null; // dag null/malformé : la garde de FORME historique répond
  for (const s of dag.sinks) {
    if (s == null || typeof s !== 'object') return null; // R21-Z7 : élément sink malformé → la garde de FORME historique répond (la boucle R20 re-créait le throw qu'elle fermait)
    const ks = (s as { kinds?: unknown }).kinds;
    if (ks === undefined) continue;
    if (!Array.isArray(ks)) return `dag forgé : sink.kinds non-tableau (jambe compile)`;
    for (const k of ks) {
      if (k !== undefined && (k === null || typeof k !== 'object' || typeof (k as { k?: unknown }).k !== 'string')) {
        return `dag forgé : entrée sink.kinds malformée (jambe compile)`;
      }
    }
  }
  return null;
}
function metaSafeKinds(kinds: ReadonlyArray<Kind | undefined>): Array<Kind | undefined> {
  // R22-Z7 : kinds ABSENT (undefined forgé — 3ᵉ variante R20/R21) ≡ métadonnée absente,
  // accept concordant 4 voies : la garde amont sinkKindsErrorOf whiteliste undefined
  // (`continue`) et le .map ci-dessous re-créait le throw qu'elle fermait.
  if (!Array.isArray(kinds)) return [];
  // borne osc non finie → null PAR BORNE (jcs refuse tout non-fini dans le manifeste). Le tout-∞ (cci/roc,
  // régression S5) donne [null,null] comme avant (byte-identique) ; le MIXTE osc(0,∞) (ulcerIndex — revue C
  // passe-C HIGH) gardait hi=Infinity brut ⇒ buildFluxPack impossible sur l'usage NOMINAL. present.ts pilote
  // par isFinite ⇒ null ≡ ±∞ (auto-échelle / borne finie en refLine), la présentation ne change pas.
  // R20-Z7 : nullish (≠ undefined seul) — un sink.kind FORGÉ null passait validate/interp/
  // live puis THROWait ici (« jamais un throw ») ; null ≡ absent, accept concordant 4 voies.
  return kinds.map((k) => (k != null && k.k === 'osc' && (!Number.isFinite(k.lo) || !Number.isFinite(k.hi))
    ? ({ k: 'osc', lo: Number.isFinite(k.lo) ? k.lo : null, hi: Number.isFinite(k.hi) ? k.hi : null } as unknown as Kind)
    : k));
}

// le runtime (browser-safe) vit dans wasm-run.ts — re-exports pour les consommateurs node
export type { CompiledFlux, CompiledMeta, DetImports, WasmRunOk, WasmSink, SinkMeta, ParamCell } from './wasm-run.ts';
export { attachCompiledFlux, defaultDetImports } from './wasm-run.ts';

// ── constantes & petits outils bits ─────────────────────────────────────────

const CAP_MAX = 2_000_000; // garde d'adressage i32 : (6+K)·cap·8 + état ≪ 2^31

// ── É-U (Slice U, catalogue P2.3) : DÉROULAGE des scans à p CONST — bornes du spike
// scripts/flux-u-spike.mjs (M4, 2026-07-12 ; parité byte S≡CL≡UR vérifiée sur 50k barres
// à chaque case AVANT mesure). U_MAX = croisée du gain marginal : l'unroll gagne −19..−43 %
// sous la borne (cci −6.9 ns@20, −18.2@64 ; wma −31 %@14 ; stderr −19 %@20) et S'INVERSE
// à p≈100 (front-end saturé par la ligne droite) — sauf winw (dot table) qui gagne encore
// à 200 (−11.7 ns, 12.3 Ko). Budgets = Decision record (≤16 Ko/site, ≤64 Ko/module,
// fallback boucle-const-inline DÉTERMINISTE en ordre dag). percentrank : NO-GO mesuré
// (les deux leviers ≈ 0 — scan linéaire déjà optimal), INTOUCHÉ. Octets/élément mesurés
// (UR−CL à p=200) : wma 58, cci 76, stderr 108, winw 62 — arrondis en garde.
const UNROLL_MAX = { wma: 64, cci: 64, stderr: 50, winw: 200 } as const;
const UNROLL_BYTES_EL = { wma: 60, cci: 80, stderr: 112, winw: 64 } as const; // octets/élément mesurés au spike, arrondis en GARDE — pinés à la baisse par kind (M-U11)
const UNROLL_SITE_BUDGET = 16 * 1024;
const UNROLL_MODULE_BUDGET = 64 * 1024;
const RUNTIME_CORPUS_CEIL = 2048; // plafond de corpus de gate pour un knob (l'état reste à la borne)

const F1 = new Float64Array(1);
const U1 = new BigUint64Array(F1.buffer);
function bitsOf(v: number): bigint { F1[0] = v; return U1[0]; }

export interface WasmCompileOpts {
  /** réglages de knobs (mêmes clés que runDag : id de nœud input → valeur). */
  inputs?: ReadonlyMap<number, number>;
  /** barres servables par l'instance (défaut : la longueur du corpus de gate). */
  capacity?: number;
  /** données réelles à gater EN PLUS du corpus hostile (§7.2 « données réelles »). */
  data?: BarData;
  /** mode d'émission des params (DESIGN-flux-wasm-runtime §2.3) :
   *  - 'const' (défaut, chemin ÉDITEUR) : knobs foldés en constantes ⇒ un knob qui change
   *    = recompile+re-gate ; layout d'état exact, codegen le plus simple/strict ;
   *  - 'runtime' (chemin PACK) : knobs dans un BLOC DE PARAMS mémoire, état alloué aux
   *    BORNES effectives (hi déclaré, sinon borne implicite P2.5 `implicitLenHi(def)` pour
   *    un knob de LONGUEUR non borné — plus jamais N_MAX), reset() clampe (miroir inputVal)
   *    et $step lit/dérive les scalaires — UN module sert tous les knobs sans compilateur.
   *  Les deux modes partagent l'émetteur ET la gate (le sweep de params du pack). */
  mode?: 'const' | 'runtime';
  /** N_max dynamique (§3.2.7) : le plafond de validation `nMax` de la CIBLE (défaut navigateur `N_MAX`) —
   * borne les longueurs à l'ÉMISSION (allocation des knobs non bornés) ET au GATE (runDag oracle). Un
   * programme à longueurs const/bornées produit des octets INDÉPENDANTS de nMax ; seul un knob de longueur
   * NON borné alloue jusqu'à nMax (rare). Le gate reste I7 (interp≡wasm au MÊME nMax). */
  nMax?: number;
  /** optimiseur §7.1 (niveau DAG, AMONT de l'émission — binaryen O3 reste obligatoire en
   *  aval) : 0 = off, 1 = table T1 (défaut). La gate compare interp(dag-O0) au wasm émis ⇒
   *  l'optimiseur est vérifié à CHAQUE compilation ; échec ⇒ retry O0 servi + `optDiag`
   *  (jamais bloquer — « gain de perf pur, jamais un risque »). Toutes les surfaces (inputs,
   *  paramCells.inputId, knobs[].id) restent exprimées dans les ids du dag d'ENTRÉE. */
  optLevel?: 0 | 1;
  /** TEST-ONLY : override partiel des imports det (prouve que la gate MORD). */
  _imports?: Partial<DetImports>;
  /** TEST-ONLY : table de règles injectée (prouve gate/fallback/ABI — T1_RULES en prod). */
  _optRules?: readonly RewriteRule[];
}

/** source d'un slot de param d'un kernel (runtime) : littéral folé, ou knob en mémoire. */
type ParamSrc = { kind: 'const'; v: number } | { kind: 'knob'; cell: number; lo: number; hi: number; def: number; bound: number };

/** descripteur d'un knob (nœud input) — l'ordre EST le layout du bloc de params. `kind`
 *  = int si def/lo/hi tous entiers (période), sinon float (facteur/mult) : dirige le sweep. */
export interface KnobDesc { id: number; cell: number; lo: number; hi: number; def: number; bound: number; kind: 'int' | 'float' }

// ── résolution des params (miroir EXACT d'inputVal/paramOf/checkLen d'interp) ──

const MATH1 = new Set(['abs', 'floor', 'ceil', 'sqrt', 'round', 'log', 'exp', 'sin', 'cos', 'tan', 'atan']);
const MATH2 = new Set(['pow', 'atan2', 'min', 'max']);
const IMPORT1 = new Set(['log', 'exp', 'sin', 'cos', 'tan', 'atan']);

interface Resolved {
  /** longueur(s) par nœud kernel — const : lens EXACTES ; runtime : BORNES (hi/N_MAX/const)
   *  qui dimensionnent l'état (le p RÉEL vient du bloc de params à l'exécution). */
  params: Map<number, number[]>;
  /** valeur résolue de chaque nœud const (+ input en mode const). */
  constOf: Map<number, number>;
  maxLen: number;
  imports: string[]; // sous-ensemble utilisé, ordre canonique
  mode: 'const' | 'runtime';
  /** runtime : nœuds input dans l'ordre (= layout du bloc de params) ; [] en const. */
  knobs: KnobDesc[];
  /** runtime : source de chaque slot de param par kernel (const folé | knob mémoire). */
  kparams: Map<number, ParamSrc[]>;
  /** runtime : cells des knobs de PÉRIODE (length-slot) — leur valeur runtime doit être entière (§3.2.7). */
  periodCells: Set<number>;
  /** @clock (D1) : plan de corpus MULTI-RÉGIME — un segment par régime de clocks, du plus
   * GROSSIER au plus FIN (`planGateSegments`) ; null si le programme n'a aucune clock
   * (corpus historique 60 s, octets inchangés). Mono-régime = un segment au pas
   * min(step)/8 et au maxLen historique — octets de corpus inchangés. */
  clkSegments: GateCorpusSegment[] | null;
  /** T2 multi-actifs (§8.5(d)) : clés d'actifs requises, TRIÉES — l'ordre EST le layout des
   * colonnes supplémentaires (6 par actif, ordre de champs = les 6 primaires). [] sinon. */
  assetKeys: string[];
}

// ── D1 : corpus de gate MULTI-RÉGIME (@clock) ───────────────────────────────
// La gate I7 doit faire CYCLER chaque clock ≥ (période+2) fois — sinon elle compare des
// colonnes vacuously-na (interdit). Une barre UNIQUE = min(pas)/8 explosait le budget dès
// qu'un script mêle une clock FINE (5m) et une GROSSE (1w) : (p+2)×ceil(604800/37) barres
// > CAP_MAX ⇒ rejet. Le corpus devient une CONCATÉNATION de segments — chacun l'actuel
// corpus complet (zones hostiles A→N) au pas de SON régime de clocks, times STRICTEMENT
// monotones au raccord. L'oracle interp et le candidat wasm consomment la concaténation
// telle quelle (zéro changement moteur).

/** une clock du dag (op bstart) : pas en secondes + ancrage lundi (multi-jours). */
export interface ClockSpec { step: number; mon: boolean }
/** un « besoin » d'un op gated : voir `units` unités CLOSES de sa clock dans son segment ;
 * `raw` = sa contribution NON amplifiée historique (périodes/délais bruts — rangée dans le
 * MÊME régime, jamais dans le chart-domaine). `step` null = gate forgé (repli chart, ub=1). */
export interface ClockDemand { step: number | null; units: number; raw?: number }
/** un segment du corpus de gate : l'actuel corpus complet à SON pas de barre. `alignStep`
 * (segments ≥ 2) cale le départ QUELQUES barres avant une frontière de la clock la plus
 * GROSSE du dag — au moins un commit de la grosse tombe DANS le régime fin (couverture des
 * commits coïncidents). `clocks` = diagnostic (message de CAP) : les clocks du régime et
 * leur pire période résolue. */
export interface GateCorpusSegment {
  barStepSec: number;
  maxLen: number;
  alignStep?: number;
  alignMon?: boolean;
  clocks?: Array<{ step: number; worstP: number }>;
}

/** Plan des segments du corpus de gate (PUR — exporté pour preuve directe) :
 *  - régime d'une clock = pas de barre max(1, floor(step/8)) ; les régimes à ratio < 8 sont
 *    FUSIONNÉS (l'ancre = le pas le plus FIN du groupe) ⇒ l'amplification intra-groupe reste
 *    bornée (≤ ~64 barres/unité) ;
 *  - chaque régime porte son maxLen : max sur ses demandes de units×ceil(step/ancre) et des
 *    contributions brutes `raw` ; le régime le plus FIN porte AUSSI `chartMaxLen` (délais/
 *    périodes non-gated) — c'est le segment de base ;
 *  - ordre rendu : du plus GROSSIER au plus FIN. null si aucune clock (corpus historique).
 *  Mono-régime ⇒ [{ barStepSec: min(pas), maxLen: formule historique }] — BYTE-IDENTIQUE. */
export function planGateSegments(clocks: readonly ClockSpec[], demands: readonly ClockDemand[], chartMaxLen: number): GateCorpusSegment[] | null {
  const valid = clocks.filter((c) => Number.isFinite(c.step) && c.step > 0);
  if (valid.length === 0) return null;
  // dédoublonne par (step, mon) puis trie par pas CROISSANT (fin → gros)
  const uniq = new Map<string, ClockSpec>();
  for (const c of valid) uniq.set(`${c.step}|${c.mon ? 1 : 0}`, c);
  const sorted = [...uniq.values()].sort((a, b) => a.step - b.step);
  const pasOf = (s: number): number => Math.max(1, Math.floor(s / 8));
  interface Group { anchor: number; maxLen: number; diag: Map<number, number>; steps: Set<number> }
  const groups: Group[] = [];
  for (const c of sorted) {
    const p = pasOf(c.step);
    const g = groups[groups.length - 1];
    if (g !== undefined && p / g.anchor < 8) g.steps.add(c.step);
    else groups.push({ anchor: p, maxLen: 2, diag: new Map(), steps: new Set([c.step]) });
  }
  const groupOfStep = new Map<number, Group>();
  for (const g of groups) for (const s of g.steps) groupOfStep.set(s, g);
  // demandes : units unités closes dans SON segment (ub = barres/unité sur la grille du
  // régime) + la contribution brute historique ; gate forgé/inconnu = repli chart (ub=1)
  let chartEff = Math.max(2, chartMaxLen);
  for (const d of demands) {
    const g = d.step !== null ? groupOfStep.get(d.step) : undefined;
    if (g === undefined || d.step === null) { chartEff = Math.max(chartEff, d.units, d.raw ?? 2); continue; }
    const ub = Math.ceil(d.step / g.anchor);
    g.maxLen = Math.max(g.maxLen, d.units * ub, d.raw ?? 2);
    g.diag.set(d.step, Math.max(g.diag.get(d.step) ?? 1, d.units - 2));
  }
  groups[0].maxLen = Math.max(groups[0].maxLen, chartEff); // le régime le plus FIN = segment de base
  const cMax = sorted[sorted.length - 1]; // la clock la plus GROSSE (alignement des raccords)
  const out: GateCorpusSegment[] = [];
  for (let k = groups.length - 1; k >= 0; k--) {
    const g = groups[k];
    const seg: GateCorpusSegment = { barStepSec: g.anchor, maxLen: g.maxLen };
    if (out.length > 0) { seg.alignStep = cMax.step; seg.alignMon = cMax.mon; }
    if (g.diag.size) seg.clocks = [...g.diag].sort((a, b) => a[0] - b[0]).map(([step, worstP]) => ({ step, worstP }));
    out.push(seg);
  }
  return out;
}

function resolveDag(dag: Dag, inputs?: ReadonlyMap<number, number>, mode: 'const' | 'runtime' = 'const', nMax: number = N_MAX): Resolved | { error: string } {
  // item 3 panier post-P (S3-A/S5-B) : garde nMax non-fini — un nMax forgé (NaN) désarmait la
  // validation d'acceptation checkLen EN SILENCE (`len > NaN` = false ⇒ aucune longueur rejetée,
  // état alloué au-delà de N_MAX). Retombée conservatrice au défaut navigateur N_MAX ; en prod
  // nMax vient de TARGET_BROWSER/SERVER (fini) ⇒ AUCUN octet ne bouge (chemin forgé seul).
  nMax = Number.isFinite(nMax) ? nMax : N_MAX;
  const runtime = mode === 'runtime';
  // P2.5 : hi EFFECTIF d'un input — déclaré, sinon borne implicite si le nœud alimente un
  // slot de LONGUEUR (lengthInputIds). Miroir EXACT d'interp/interp-live ; il alimente le
  // fold const ET les KnobDesc runtime (bound/clamp émis/paramCells) — lockstep structurel.
  const lenIds = lengthInputIds(dag);
  const effHi = (id: number, o: { hi?: number; def: number; lo?: number }): number | undefined =>
    o.hi ?? (lenIds.has(id) ? implicitLenHi(o.def, o.lo) : undefined);
  const inputVal = (id: number): number => {
    const o = dag.nodes[id].o;
    if (o.op === 'const') return o.v;
    if (o.op === 'input') {
      const raw = inputs?.get(id);
      // R61-Z7 : miroir setParams/batch/live — valeur d'input non-number (valueOf-jetant,
      // BigInt) IGNORÉE (fallback def) ; la comparaison/l'arith en aval jetait sinon.
      const v = typeof raw === 'number' ? raw : o.def;
      const hi = effHi(id, o);
      if (o.lo !== undefined && v < o.lo) return o.lo;
      if (hi !== undefined && v > hi) return hi;
      return v;
    }
    return NaN;
  };
  const checkLen = (len: number): string | null =>
    !Number.isInteger(len) || len <= 0 || len > nMax
      ? `longueur ${len} invalide à l'instanciation (entier 0 < n ≤ ${nMax}, §3.2.7)`
      : null;

  // runtime : bloc de params = un f64 par nœud input, dans l'ordre des ids
  const knobs: KnobDesc[] = [];
  const knobOf = new Map<number, KnobDesc>();
  if (runtime) {
    for (const node of dag.nodes) {
      if (node.o.op !== 'input') continue;
      const o = node.o;
      // P2.5 : hi effectif (déclaré | implicite-longueur) — un knob de LONGUEUR non borné
      // n'alloue plus à N_MAX mais à implicitLenHi(def) ; un knob-VALEUR non borné reste
      // sans hi (bound = plafond cible, jamais alloué : aucun slot de longueur ne le lit).
      const dHi = effHi(node.id, o);
      const hi = dHi ?? nMax; // borne d'allocation (§3.2.7 : « chiffrable d'avance »)
      // PAS de checkLen(hi) EAGER ici : le `hi` d'un knob-VALEUR est une borne de clamp (peut être
      // négatif/fractionnaire/>N_MAX) — il n'alimente aucune allocation. Seuls les knobs à SLOT DE LONGUEUR
      // (via srcOf → checkLenSrc aux sites kernel) sont length-checkés sur leur borne d'allocation.
      const intK = Number.isInteger(o.def) && (o.lo === undefined || Number.isInteger(o.lo)) && (dHi === undefined || Number.isInteger(dHi));
      const k: KnobDesc = { id: node.id, cell: knobs.length, lo: o.lo ?? -Infinity, hi: dHi ?? Infinity, def: o.def, bound: hi, kind: intK ? 'int' : 'float' };
      knobs.push(k); knobOf.set(node.id, k);
    }
  }

  // runtime : source d'un slot de param (const folé, ou knob mémoire avec sa borne)
  const kparams = new Map<number, ParamSrc[]>();
  const srcOf = (paramDep: number | undefined, dflt: number): ParamSrc => {
    if (paramDep === undefined) return { kind: 'const', v: dflt };
    const dn = dag.nodes[paramDep].o;
    if (dn.op === 'const') return { kind: 'const', v: dn.v };
    const k = knobOf.get(paramDep) as KnobDesc; // input (garanti par la tranche : périodes = const|input)
    return { kind: 'knob', cell: k.cell, lo: k.lo, hi: k.hi, def: k.def, bound: k.bound };
  };
  const boundOf = (s: ParamSrc): number => (s.kind === 'const' ? s.v : s.bound);
  // longueur du CORPUS de gate (runtime) : un const est testé EXACTEMENT ; un knob est
  // balayé jusqu'à min(borne, plafond) — l'ÉTAT reste dimensionné à la borne pleine
  // (boundOf), seul le corpus est capé (un knob non borné ⇒ N_MAX de ring mais corpus
  // raisonnable ; la gate prouve ≤ plafond, l'évidence n'est pas exhaustive — §2.3 sweep).
  const sweepLenOf = (s: ParamSrc): number => (s.kind === 'const' ? s.v : Math.min(s.bound, RUNTIME_CORPUS_CEIL));
  // checkLen d'une source de LONGUEUR (appelé UNIQUEMENT aux slots de longueur des kernels). Un const est
  // testé exactement. Pour un knob, sa borne (hi ?? N_MAX) est une LIMITE HAUTE d'ALLOCATION, pas la période
  // réelle : on teste `ceil(borne)` = ce que `buildLayout` alloue vraiment (§3.2.4c « allocate the range hi »,
  // arrondi sup) — sinon une borne fractionnaire `input(20, 5..200.5)` était rejetée à tort ici alors que
  // interp/DAG/const-wasm allouent ceil(200.5)=201. La période VALEUR (const|knob) doit être un ENTIER, mais
  // c'est validé à l'INSTANCIATION (interp ET wasm : « longueur X invalide (entier 0 < n), §3.2.7 »).
  // periodCells = cells des knobs alimentant une LONGUEUR : leur VALEUR runtime doit être entière — marquées
  // ici (seul point qui distingue période/valeur) puis validées au run/reset (wasm-run.ts), miroir interp.
  const periodCells = new Set<number>();
  const checkLenSrc = (s: ParamSrc): string | null => {
    if (s.kind === 'knob') periodCells.add(s.cell);
    return checkLen(s.kind === 'const' ? s.v : Math.ceil(s.bound));
  };

  const params = new Map<number, number[]>();
  const constOf = new Map<number, number>();
  let maxLen = 2;
  // D1 : la contribution NON amplifiée d'un kernel GATED (périodes résolues/sweep) est
  // rangée dans SON régime de clock via ClockDemand.raw — jamais dans le maxLen
  // chart-domaine (un ema(close,200)@"1w" ne gonfle pas le segment FIN de 200 barres).
  // Pour un kernel chart, growLen ≡ l'accumulation historique — octets inchangés.
  const gatedRaw = new Map<number, number>();
  const used = new Set<string>();

  const ASSET_FIELDS = new Set(['time', 'open', 'high', 'low', 'close', 'volume']);
  const assetKeySet = new Set<string>();
  for (const node of dag.nodes) {
    const o = node.o;
    if (o.op === 'src' && o.name.startsWith('asset:')) {
      const cut = o.name.lastIndexOf(':');
      const key = o.name.slice(6, cut), field = o.name.slice(cut + 1);
      // MT-SHOW purge r1-A (MED-2) : show(name) — miroir de dag-validate (parité de texte, les
      // deux échappent le nom malformé forgé — asset:BIDI:champBogus fuyait brut des 2 côtés).
      if (cut <= 6 || !key || !ASSET_FIELDS.has(field)) return { error: `source d'actif malformée « ${show(o.name)} » (asset:CLÉ:champ)` };
      assetKeySet.add(key);
    }
    if (o.op === 'const') constOf.set(node.id, o.v);
    else if (o.op === 'input') { if (!runtime) constOf.set(node.id, inputVal(node.id)); }
    else if (o.op === 'bin' && o.o === '%') used.add('fmod');
    else if (o.op === 'math') {
      if (!MATH1.has(o.fn) && !MATH2.has(o.fn)) {
        // MT-SHOW purge r2-A : show(fn) — 2e math.fn de resolveDag, DOMINÉ par validateDagShape:105
        // (ceinture morte, comme le nom malformé :395) mais string LIBRE : échappé par uniformité
        // du principe + parité de texte + défense en profondeur. Mutant = équivalent prouvé.
        return { error: `math.${show(o.fn)} non routé det-math (rebuild étape 3) — déterminisme d'abord` };
      }
      if (IMPORT1.has(o.fn) || o.fn === 'pow' || o.fn === 'atan2') used.add(o.fn);
    } else if (o.op === 'delay') {
      maxLen = Math.max(maxLen, o.n);
    } else if (o.op === 'kernel' || o.op === 'gkernel') {
      const p = (i: number, dflt: number): number => (node.paramDeps[i] !== undefined ? inputVal(node.paramDeps[i]) : dflt);
      const growLen = (...vals: number[]): void => {
        const m = Math.max(...vals);
        if (o.op === 'gkernel') gatedRaw.set(node.id, Math.max(gatedRaw.get(node.id) ?? 2, m));
        else maxLen = Math.max(maxLen, m);
      };
      if (o.id === 'macd') {
        if (runtime) {
          const srcs = [srcOf(node.paramDeps[0], 12), srcOf(node.paramDeps[1], 26), srcOf(node.paramDeps[2], 9)];
          kparams.set(node.id, srcs);
          const bounds = srcs.map(boundOf);
          for (const [nm, s] of [['fast', srcs[0]], ['slow', srcs[1]], ['signal', srcs[2]]] as const) {
            const e = checkLenSrc(s); if (e) return { error: `macd.${nm} : ${e}` };
          }
          params.set(node.id, bounds);
          growLen(...srcs.map(sweepLenOf));
        } else {
          const fast = p(0, 12), slow = p(1, 26), sig = p(2, 9);
          for (const [nm, v] of [['fast', fast], ['slow', slow], ['signal', sig]] as const) {
            const e = checkLen(v); if (e) return { error: `macd.${nm} : ${e}` };
          }
          params.set(node.id, [fast, slow, sig]);
          growLen(fast, slow, sig);
        }
      } else if (o.id === 'bollinger') {
        if (runtime) {
          const sLen = srcOf(node.paramDeps[0], 20), sMult = node.paramDeps.length > 1 ? srcOf(node.paramDeps[1], 2) : { kind: 'const', v: 2 } as ParamSrc;
          kparams.set(node.id, [sLen, sMult]);
          { const e = checkLenSrc(sLen); if (e) return { error: `bollinger : ${e}` }; } // sLen = longueur ; sMult (slot valeur) JAMAIS length-checké
          params.set(node.id, [boundOf(sLen), boundOf(sMult)]);
          growLen(sweepLenOf(sLen));
        } else {
          const len = p(0, 20), mult = node.paramDeps.length > 1 ? p(1, 2) : 2;
          const e = checkLen(len); if (e) return { error: `bollinger : ${e}` };
          params.set(node.id, [len, mult]);
          growLen(len);
        }
      } else if (o.id === 'cum' || o.id === 'supertrend' || o.id === 'emadaptive' || o.id === 'fisherv' || o.id === 'iirhalf' || o.id === 'streak' || o.id === 'kvf') {
        params.set(node.id, []);
        if (runtime) kparams.set(node.id, []);
      } else if (o.id === 'psar') {
        // 3 scalaires FREE (start, inc, max — fractionnaires : JAMAIS length-checkés, JAMAIS
        // dans maxLen ; l'état psar est constant, state()=8 ignore params[0]).
        if (runtime) {
          const srcs = [srcOf(node.paramDeps[0], 0.02), srcOf(node.paramDeps[1], 0.02), srcOf(node.paramDeps[2], 0.2)];
          kparams.set(node.id, srcs);
          params.set(node.id, srcs.map(boundOf));
        } else {
          params.set(node.id, [p(0, 0.02), p(1, 0.02), p(2, 0.2)]);
        }
      } else if (o.id === 'alma') {
        // période = LN (ring — compte dans maxLen) ; offset/sigma = scalaires FREE. La table de
        // poids est posée par reset() via det_exp (E2 §5) → l'import est requis dans les 2 modes.
        used.add('exp');
        if (runtime) {
          const sLen = srcOf(node.paramDeps[0], 9), sOff = srcOf(node.paramDeps[1], 0.85), sSig = srcOf(node.paramDeps[2], 6);
          { const e = checkLenSrc(sLen); if (e) return { error: `alma : ${e}` }; }
          kparams.set(node.id, [sLen, sOff, sSig]);
          params.set(node.id, [boundOf(sLen), boundOf(sOff), boundOf(sSig)]);
          growLen(sweepLenOf(sLen));
        } else {
          const len = p(0, 9), off = p(1, 0.85), sig = p(2, 6);
          const e = checkLen(len); if (e) return { error: `alma : ${e}` };
          params.set(node.id, [len, off, sig]);
          growLen(len);
        }
      } else if (o.id === 'hammingMa') {
        // période seule (LN) — la table 0.54−0.46·cos posée par reset() via det_cos (E2 §5).
        used.add('cos');
        if (runtime) {
          const s = srcOf(node.paramDeps[0], 20);
          { const e = checkLenSrc(s); if (e) return { error: `hammingMa : ${e}` }; }
          kparams.set(node.id, [s]);
          params.set(node.id, [boundOf(s)]);
          growLen(sweepLenOf(s));
        } else {
          const len = p(0, 20);
          const e = checkLen(len); if (e) return { error: `hammingMa : ${e}` };
          params.set(node.id, [len]);
          growLen(len);
        }
      } else if (['sma', 'ema', 'smma', 'wma', 'cci', 'rsi', 'stdev', 'sum', 'change', 'highest', 'lowest', 'aroonup', 'aroondown', 'kdjs', 'mcginleyDynamic', 'percentrank', 'stderr'].includes(o.id)) {
        if (runtime) {
          const s = srcOf(node.paramDeps[0], NaN);
          { const e = checkLenSrc(s); if (e) return { error: `${o.id} : ${e}` }; }
          kparams.set(node.id, [s]);
          params.set(node.id, [boundOf(s)]);
          growLen(sweepLenOf(s));
        } else {
          const len = p(0, NaN);
          const e = checkLen(len); if (e) return { error: `${o.id} : ${e}` };
          params.set(node.id, [len]);
          growLen(len);
        }
      } else {
        return { error: `kernel ${show(o.id)} non compilé (tranche étape 5 ≡ étape 2)` }; // MT-SHOW r4 (cohérence) : dominé par validateDagShape comme :406/:395 — même défense en profondeur uniforme
      }
    } else if (o.op === 'proj') {
      const dep = dag.nodes[node.deps[0]];
      const dk = dep.o.op === 'kernel' || dep.o.op === 'gkernel' ? dep.o.id : null;
      const scanField = (dep.o.op === 'scan' || dep.o.op === 'gscan') && dep.o.fields?.includes(o.field); // T5 : champ d'état
      if (!scanField && dk !== 'macd' && dk !== 'bollinger' && dk !== 'supertrend') {
        return { error: `proj .${show(o.field)} sans kernel-record/scan-record en amont (dag malformé)` }; // MT-SHOW r4 (cohérence) : dominé par projErrorOf/validateDagShape — défense en profondeur uniforme
      }
    } else if (o.op === 'gdelay') {
      // contribution brute (o.n) rangée dans SON régime de clock — ClockDemand.raw ci-dessous (D1)
    } else if (o.op === 'scan' || o.op === 'gscan') {
      // T5 : validation du corps (miroir tri-moteurs) + imports det des ops du corps
      const nF = o.fields === null ? 1 : o.fields.length;
      const nCaps = node.deps.length - nF - (o.op === 'gscan' ? 1 : 0);
      const err = badScanBody(o, nCaps, 'wasm');
      if (err) return { error: err };
      for (const bn of o.body.nodes) {
        const bo = bn.o as { op: string; o?: string; fn?: string };
        if (bo.op === 'bin' && bo.o === '%') used.add('fmod');
        else if (bo.op === 'math' && (IMPORT1.has(bo.fn as string) || bo.fn === 'pow' || bo.fn === 'atan2')) used.add(bo.fn as string);
      }
    }
  }
  // ── @clock (D1) : corpus de gate MULTI-RÉGIME — un op gated avance UNE fois par unité ;
  //    son warm-up en BARRES = (périodes/délais + marge) × barres-par-unité sur la grille de
  //    SON segment (pas du régime = pas de la clock la plus FINE du groupe : chaque clock du
  //    groupe cycle en ≤ ~64 barres, la gate MORD au lieu de comparer des colonnes
  //    vacuously-NaN). Le TOTAL des segments peut encore dépasser le budget (CAP_MAX) sur des
  //    combinaisons extrêmes (nombreux régimes × périodes knob) — rejet HONNÊTE et FAÇONNÉ en
  //    aval (emitDagWasm), jamais une gate aveugle. ──
  const clocks: ClockSpec[] = [];
  for (const node of dag.nodes) if (node.o.op === 'bstart') clocks.push({ step: node.o.step, mon: node.o.mon });
  const demands: ClockDemand[] = [];
  {
    const stepOfGate = (gid: number): number | null => {
      const g = dag.nodes[gid];
      if (!g || g.o.op !== 'clkgate') return null;
      const b = dag.nodes[g.deps[0]];
      return b && b.o.op === 'bstart' ? b.o.step : null;
    };
    for (const node of dag.nodes) {
      const o = node.o;
      if (o.op === 'clkgate') demands.push({ step: stepOfGate(node.id), units: 3 });
      else if (o.op === 'clkagg' || o.op === 'clkaggfm') demands.push({ step: stepOfGate(node.deps[0]), units: 3 }); // #8.3b : même fenêtre (même machine)
      else if (o.op === 'gdelay') demands.push({ step: stepOfGate(node.deps[0]), units: o.n + 2, raw: o.n });
      else if (o.op === 'gcross') demands.push({ step: stepOfGate(node.deps[0]), units: 3 });
      // T5 × D1 : un gscan n'a PAS de période — 4 unités = graine + 3 pas, la récurrence est
      // réellement exercée par la gate (3 suffiraient à la non-vacuité ; 4 la fait respirer)
      else if (o.op === 'gscan') demands.push({ step: stepOfGate(node.deps[0]), units: 4 });
      else if (o.op === 'gkernel') {
        const lens = params.get(node.id) ?? [];
        const worst = Math.max(2, ...lens.map((v) => (Number.isFinite(v) ? Math.min(v, RUNTIME_CORPUS_CEIL) : 2)));
        demands.push({ step: stepOfGate(node.deps[0]), units: worst + 2, raw: gatedRaw.get(node.id) ?? 2 });
      }
    }
  }
  const clkSegments = planGateSegments(clocks, demands, maxLen);
  if (clkSegments !== null) {
    for (const s of clkSegments) maxLen = Math.max(maxLen, s.maxLen);
  } else {
    // sans clock : repli chart-domaine HISTORIQUE des ops gated FORGÉS (gdelay.n, périodes de
    // gkernel — un dag sans bstart n'en a que par forge) : mêmes octets de corpus qu'avant D1
    for (const d of demands) if (d.raw !== undefined) maxLen = Math.max(maxLen, d.raw);
  }
  const order = ['log', 'exp', 'sin', 'cos', 'tan', 'atan', 'pow', 'atan2', 'fmod'];
  return { params, constOf, maxLen, imports: order.filter((f) => used.has(f)), mode, knobs, kparams, periodCells, clkSegments, assetKeys: [...assetKeySet].sort() };
}

// ── layout mémoire (Q1 : le plan EST l'allocation) ──────────────────────────

interface Layout {
  stateBase: Map<number, number>; // nœud stateful → offset octets
  stateBytes: number;             // header (barCount) + bloc de params (runtime) + état + scratch
  paramBase: number;              // runtime : offset du bloc de params (8) ; 0 si aucun
  paramCount: number;             // runtime : nb de cellules f64 du bloc de params
  stateStart: number;             // 1er octet de la région d'état (après header+params)
  /** O4b É0 : 6 cellules scratch (48 o) en QUEUE d'état — advance/warmup y déposent la barre
   * live puis stepRange la relit comme « colonnes » de stride 8. DANS le snapshot (la région
   * d'état finit à stateBytes, couplage barBase === stateBytes de validateMeta préservé) mais
   * INERTE : écrit-avant-lu par advance/warmup, re-zéroé en épilogue ⇒ tout export return
   * laisse scratch = 0 (parité memcmp run ≡ advance des verrous L4/L5). */
  scratchBase: number;
  /** PHASE-FINALE R6 : cellule barrière de profondeur de chaîne (dernière cellule du scratch,
   * même contrat INERTE — écrite-avant-lue pendant step, re-zéroée en épilogue). Borne
   * l'imbrication post-O3 : simplify-locals coud les local.set mono-usage en une expression
   * imbriquée dont l'écrivain binaire récursif de binaryen déborde ~800 niveaux (loop-until
   * T1 à gate CSE) ; l'aller-retour mémoire est insinkable ⇒ profondeur ≤ CHAIN_SPILL_DEPTH. */
  chainCell: number;
  barBase: number;                // 6 colonnes : time, open, high, low, close, volume
  colBase: Map<number, number>;   // dep de sink unique → offset octets de sa colonne
  uniqueDeps: number[];
  totalBytes: number;
  pages: number;
}

function buildLayout(dag: Dag, res: Resolved, cap: number): Layout | { error: string } {
  // header (barCount@0) ; puis, en runtime, le bloc de params (un f64 par knob) ; puis l'état
  const paramCount = res.knobs.length;
  const paramBase = paramCount > 0 ? 8 : 0;
  const stateStart = 8 + paramCount * 8;
  let off = stateStart;
  const stateBase = new Map<number, number>();
  for (const node of dag.nodes) {
    const len = node.o.op === 'kernel' || node.o.op === 'gkernel' ? (res.params.get(node.id) as number[])[0] ?? null : null;
    const cells = stateCellsOf(node.o, len);
    if (cells === 'dyn') return { error: `état 'dyn' non résolu au compile (nœud ${node.id}) — bug interne` };
    if (cells !== 0) { stateBase.set(node.id, off); off += cells * 8; }
  }
  const scratchBase = off; // O4b É0 : scratch barre-live (6 + 6·K cellules — primaires + actifs T2) en queue d'état
  off += (6 + 6 * res.assetKeys.length) * 8;
  const chainCell = off; // R6 : cellule barrière de chaîne (scratch INERTE, cellule 6+6K)
  off += 8;
  const stateBytes = off;
  const stride = cap * 8;
  const barBase = stateBytes;
  const uniqueDeps = [...new Set(dag.sinks.flatMap((k) => k.deps))].sort((a, b) => a - b);
  const sinkBase = barBase + (6 + 6 * res.assetKeys.length) * stride; // T2 : colonnes d'actifs APRÈS les 6 primaires
  const colBase = new Map<number, number>(uniqueDeps.map((d, i) => [d, sinkBase + i * stride]));
  const totalBytes = sinkBase + uniqueDeps.length * stride;
  if (totalBytes > 0x7000_0000) return { error: `layout ${totalBytes} octets hors adressage sûr — réduire la capacité` };
  return { stateBase, stateBytes, paramBase, paramCount, stateStart, scratchBase, chainCell, barBase, colBase, uniqueDeps, totalBytes, pages: Math.ceil(totalBytes / PAGE) };
}

// ── émission Binaryen ───────────────────────────────────────────────────────

/** pattern 8-octets d'init d'une cellule (reset) : 0 partout sauf ces exceptions. */
interface InitCell { byteOff: number; bits: bigint }

export interface EmittedDag {
  bytes: Uint8Array;
  layout: Layout;
  resolved: Resolved;
  capacity: number;
  /** runtime : ordre = layout du bloc de params ; [] en mode const. */
  paramCells: ParamCell[];
  /** É-U : nombre de scans const-p DÉROULÉS dans ce module (pins de tests, télémétrie).
   *  Les VALEURS sont identiques déroulé/boucle — ce compte ne trace que le codegen. */
  unrolledScans: number;
  /** P2.11 : nombre de cmps CONDITION-CONSOMMÉS qui ÉMETTENT des locals fusées (condNa/condRaw).
   *  Comme unrolledScans : les VALEURS sont identiques fusé/décodé — ces comptes sont le SEUL
   *  observable de l'optimisation. Sans eux, une fusion silencieusement DÉSARMÉE (garde
   *  inversée, pré-scan cassé) laisse tsc/test:flux/oracle/gate I7 VERTS et le produit
   *  perd sur les scripts à signaux, pour toujours. Ils rendent la classe épinglable. */
  fusedConds: number;
  /** P2.11 : nombre de SITES CONSOMMATEURS qui LISENT ces locals (cond de select, opérandes de
   *  logic, opérande de not). fusedConds compte QUI POSE, fusedReads compte QUI LIT — il faut
   *  LES DEUX : une régression de lookup au consommateur (scellage A-F1) laisse fusedConds
   *  intact pendant que le code retombe sur le décode générique (+9..+12 % d'octets, valeurs
   *  inchangées, tout vert). Multi-consommateurs : fusedConds=1, fusedReads=N (calcul unique,
   *  N lectures) — la signature même de l'optimisation. */
  fusedReads: number;
  /** P3.1 : MASQUE 6 bits des colonnes PRIMAIRES (time..volume = bits 0..5) que le module LIT
   *  réellement, après DCE (usedCols ∩ {0..5}). L'hôte n'uploade que ces colonnes (run/warmup) ⇒
   *  copie d'entrée élaguée. Les colonnes d'ACTIF (≥6) restent uploadées en entier (phase 1
   *  conservatrice). Le masque ⊇ lectures est PROUVÉ par la gate I7 (run élagué ≡ interp), pas
   *  supposé — un masque trop étroit rougit la gate à la compile. */
  usedColsMask: number;
}

/** Garde STRUCTURELLE (revue pass-5) : emitDagWasm/compileDagWasm sont des API exportées —
 * la totalité F1 vaut aussi sur un dag FORGÉ (ne venant pas de lowerToDag) : ids denses,
 * deps/paramDeps STRICTEMENT topologiques (d < id — rejette self-cycle, avant-référence,
 * indice négatif), délais naturels bornés, sinks dans le graphe. Sans elle, un dag
 * impossible atteignait l'oracle runDag (TypeError interp) ou un offset de layout négatif
 * (RangeError bitCopy) — jamais un throw non-contrôlé, même sur entrée impossible.
 * Extrait dans dag-validate.ts (browser-safe) — partagé avec verifyPack (étape 7e). */

/** Émission PURE et déterministe du module — fonction de (dag, params résolus, cap) seul.
 * `_noOptimize` = TEST-ONLY (la jambe « optimisé ≡ référence » §7.1 émet les deux variantes).
 * `_sinkScratch` = BENCH-ONLY (P1.6 variante no-store) : les écritures de sinks visent UNE
 * cellule fixe (col0[0]) au lieu de colBase+writeIdx·8 — l'arithmétique et le canon
 * survivent (aucune prise au DCE), seul le spread write-allocate/RFO des colonnes meurt.
 * L'artefact est FAUX PAR CONSTRUCTION (jamais gaté, jamais servi) : aucun chemin
 * compileDagWasm/compileDagWasmPack/service ne transmet cette option.
 * `_disableUnroll` = TEST-ONLY (jambe « déroulé ≡ boucle » É-U) : force la boucle const
 * inline sur les sites const-p — les VALEURS sont identiques par construction (mêmes ops,
 * même ordre), seul le codegen change ; aucun chemin prod ne la transmet.
 * `_disableCmpFusion` = TEST-ONLY (jambe « fusé ≡ décodé » P2.11 + mesure A/B) : neutralise
 * le pré-scan des cmps condition-consommés — cmp émis à l'ancienne (tests inline), les
 * consommateurs décodent le tri-state f64 — valeurs identiques par la table de cas fermée,
 * seul le codegen change ; aucun chemin prod ne la transmet. */
export function emitDagWasm(dag: Dag, opts?: Pick<WasmCompileOpts, 'inputs' | 'capacity' | 'mode' | 'nMax'> & { _noOptimize?: boolean; _sinkScratch?: boolean; _disableUnroll?: boolean; _disableCmpFusion?: boolean; maxNodes?: number }): EmittedDag | { error: string } {
  // maxNodes : borne de forme par-script par DÉFAUT ; le chemin MERGED (§7.1 T2, M2b) passe
  // la borne GLOBALE élargie — CLAMPÉE à N_ACTIVE_MAX×MAX_NODES : l'option ne peut JAMAIS
  // affaiblir la garde anti-DoS au-delà de la seule borne légitime (opts = surface forgée).
  const maxNodes = Math.min(Number.isFinite(opts?.maxNodes as number) ? (opts?.maxNodes as number) : MAX_NODES, N_ACTIVE_MAX * MAX_NODES);
  const shape = validateDagShape(dag, opts?.nMax, maxNodes); // N_max dynamique : borne de délai à la CIBLE (sinon un délai serveur > 10000 est faux-rejeté)
  if (shape) return { error: shape };
  // OPTS forgées (pass-6, même classe que la présence structurelle) : capacity NaN passait
  // le garde CAP_MAX (NaN > x = false) et corrompait le layout ; fractionnaire > gateLen =
  // offsets fractionnaires ; inputs sans .get callable = TypeError au premier knob
  if (opts?.capacity !== undefined && (!Number.isInteger(opts.capacity) || opts.capacity < 0)) {
    return { error: `options forgées : capacity ${opts.capacity} (entier ≥ 0 exigé)` };
  }
  if (opts?.inputs !== undefined && typeof opts.inputs?.get !== 'function') {
    return { error: 'options forgées : inputs doit être une Map (get callable)' };
  }
  const res = resolveDag(dag, opts?.inputs, opts?.mode ?? 'const', opts?.nMax);
  if ('error' in res) return res;
  // D1 : le corpus de gate d'un programme @clock = la CONCATÉNATION des segments par régime
  const gateLen = res.clkSegments !== null
    ? res.clkSegments.reduce((t, s) => t + gateCorpusLength(s.maxLen), 0)
    : gateCorpusLength(res.maxLen);
  const cap = Math.max(opts?.capacity ?? 0, gateLen);
  if (cap > CAP_MAX) {
    if (res.clkSegments !== null && gateLen > CAP_MAX) {
      // message FAÇONNÉ (D1) : nommer les clocks/périodes responsables — l'utilisateur peut agir
      const tok = (s: number): string =>
        s % 604800 === 0 ? `${s / 604800}w` : s % 86400 === 0 ? `${s / 86400}d` : s % 3600 === 0 ? `${s / 3600}h` : s % 60 === 0 ? `${s / 60}m` : `${s}s`;
      const who = res.clkSegments
        .map((s) => `[pas ${s.barStepSec}s : ${(s.clocks ?? []).map((c) => `@${tok(c.step)} (période ≤ ${c.worstP})`).join(' + ') || 'segment de base'} → ${gateCorpusLength(s.maxLen)} barres]`)
        .join(' ; ');
      return { error: `corpus de gate ${gateLen} barres > ${CAP_MAX} (adressage i32) — clocks et périodes en cause : ${who} — scinder en scripts séparés (chaque compile dimensionne son corpus sur SES clocks)` };
    }
    return { error: `capacité ${cap} > ${CAP_MAX} barres (adressage i32)` };
  }
  const layout = buildLayout(dag, res, cap);
  if ('error' in layout) return layout;

  const m = new binaryen.Module();
  const { i32, f64, none } = binaryen;
  const t = (xs: number[]) => binaryen.createType(xs);
  m.setMemory(layout.pages, layout.pages, 'memory'); // Q1 : min=max, grow IMPOSSIBLE — déclarée AVANT tout load/store (le validateur lie les accès à la mémoire existante)

  // ── briques (chaque helper CRÉE une expression fraîche — arbres binaryen à usage unique) ──
  const I = (v: number) => m.i32.const(v);
  const F = (v: number) => (v === v ? m.f64.const(v) : m.f64.reinterpret(m.i64.const(CANON_BITS)));
  const NAN = () => m.f64.reinterpret(m.i64.const(CANON_BITS));
  /** fini ⇔ |x| < ∞ (payload-aveugle, miroir Number.isFinite — faux pour NaN ET ±Inf). */
  const finite = (x: () => number) => m.f64.lt(m.f64.abs(x()), m.f64.const(Infinity));
  // ⚠ JAMAIS |x| ≥ ∞ : une comparaison avec NaN est FALSE — un na passerait pour fini
  const notFinite = (x: () => number) => m.i32.eqz(finite(x));
  const isNan = (x: () => number) => m.f64.ne(x(), x());

  // ── accesseurs de params (const : folés en constantes — bytes IDENTIQUES à l'étape 5 ;
  //    runtime : lus du bloc de params [reset les a clampés lo/hi], scalaires dérivés inline
  //    avec les MÊMES ops f64 que les constructeurs de l'interpréteur) ─────────────────
  const knobCellOf = new Map<number, number>(res.knobs.map((k) => [k.id, k.cell]));
  // slots de params d'un kernel, uniformisés en ParamSrc (const mode : bornes = valeurs exactes)
  const srcsOf = (id: number): ParamSrc[] =>
    res.mode === 'runtime' ? (res.kparams.get(id) as ParamSrc[]) : (res.params.get(id) as number[]).map((v) => ({ kind: 'const', v }) as ParamSrc);
  // ── É-U : budget de déroulage par MODULE — compteur décrémenté en ordre d'ÉMISSION
  //    (= ordre dag) ⇒ fallback boucle DÉTERMINISTE. Les VALEURS sont identiques
  //    déroulé/boucle (preuve : mêmes ops même ordre, folds valeur-exacts) — le budget
  //    n'affecte que la VITESSE, jamais un octet de sortie. Number.isInteger = ceinture
  //    (resolveDag garantit des périodes entières ≥ 1 — même hypothèse que pPI/I(s.v)). ──
  let unrollBytesLeft = UNROLL_MODULE_BUDGET;
  let unrolledScans = 0;
  const tryUnroll = (kind: keyof typeof UNROLL_MAX, p: number): boolean => {
    if (opts?._disableUnroll) return false;
    if (!Number.isInteger(p) || p < 1 || p > UNROLL_MAX[kind]) return false;
    const est = p * UNROLL_BYTES_EL[kind];
    if (est > UNROLL_SITE_BUDGET || est > unrollBytesLeft) return false; // site : jamais mordu sous U_MAX (max 12.8 Ko = winw@200) ; `>` STRICT sur le module — est == reste consomme PILE (pin M-U10)
    unrollBytesLeft -= est;
    unrolledScans += 1;
    return true;
  };
  const pRaw = (cell: number) => m.f64.load(0, 8, I(layout.paramBase + cell * 8)); // valeur CLAMPÉE lo/hi (reset)
  // ── É4 params preamble : HOOK de mémoïsation des dérivations runtime — installé par
  //    l'assemblage du corps (newLocal existe alors), ACTIF pendant l'émission du corps
  //    de plage SEULEMENT (emitWinwTable/reset restent bruts : ils s'exécutent au reset,
  //    pas dans la plage). Une dérivation (cellule, kind) = UNE local calculée au
  //    préambule ; la cellule knob est GELÉE pendant une plage (loi 10) ⇒ une-fois-par-
  //    plage ≡ par-barre, et advance (plage de 1) re-dérive à chaque tick : contrat L6
  //    (re-lecture par barre) préservé EXACTEMENT — variante contract-neutral du
  //    catalogue (la dérivation-au-reset reste owner-gated, ce n'est PAS elle). ──
  let pMemoHook: (key: string, ty: number, raw: () => number) => number = (_k, _t, raw) => raw();
  // période bornée [1, bound] EN f64 (trap-safety du modulo/région ; NaN→1 ; no-op pour un
  // knob valide lo≥1/hi=bound ⇒ byte-identique à l'oracle) — chaîne select A8 (jamais f64.min/max)
  const clampPF = (s: Extract<ParamSrc, { kind: 'knob' }>) => {
    // geq1 = (raw < 1 || raw≠raw) ? 1 : raw   (fraîche à chaque appel — arbres à usage unique)
    const geq1 = () => m.select(m.i32.or(m.f64.lt(pRaw(s.cell), m.f64.const(1)), isNan(() => pRaw(s.cell))), m.f64.const(1), pRaw(s.cell));
    return m.select(m.f64.gt(geq1(), m.f64.const(s.bound)), m.f64.const(s.bound), geq1());
  };
  // période en f64 (pF) : const → const(v) ; knob → clamp [1,bound]
  const pPF = (s: ParamSrc) => (s.kind === 'const' ? m.f64.const(s.v) : pMemoHook(`pf:${s.cell}`, f64, () => clampPF(s)));
  // période en i32 (pI) : trunc de la période clampée (finie ⇒ trunc_s sûr)
  const pPI = (s: ParamSrc) => (s.kind === 'const' ? I(s.v) : pMemoHook(`pi:${s.cell}`, i32, () => m.i32.trunc_s.f64(clampPF(s))));
  // valeur brute d'un knob (input utilisé comme VALEUR) : lo/hi seulement (reset), pas [1,bound]
  const pValF = (cell: number) => pMemoHook(`val:${cell}`, f64, () => pRaw(cell));
  // scalaires dérivés (MÊME calcul f64 que les constructeurs) — const : pré-calculés
  const pAlpha = (s: ParamSrc) => (s.kind === 'const' ? m.f64.const(2 / (s.v + 1)) : pMemoHook(`al:${s.cell}`, f64, () => m.f64.div(m.f64.const(2), m.f64.add(clampPF(s), m.f64.const(1)))));
  const pOneM = (s: ParamSrc) => (s.kind === 'const' ? m.f64.const(1 - 2 / (s.v + 1)) : pMemoHook(`om:${s.cell}`, f64, () => m.f64.sub(m.f64.const(1), m.f64.div(m.f64.const(2), m.f64.add(clampPF(s), m.f64.const(1))))));
  const pDenom = (s: ParamSrc) => (s.kind === 'const' ? m.f64.const((s.v * (s.v + 1)) / 2) : pMemoHook(`dn:${s.cell}`, f64, () => m.f64.div(m.f64.mul(clampPF(s), m.f64.add(clampPF(s), m.f64.const(1))), m.f64.const(2))));
  const pM1 = (s: ParamSrc) => (s.kind === 'const' ? m.f64.const(s.v - 1) : pMemoHook(`m1:${s.cell}`, f64, () => m.f64.sub(clampPF(s), m.f64.const(1))));

  // imports det (ordre canonique, sous-ensemble utilisé)
  for (const fn of res.imports) {
    const one = fn !== 'pow' && fn !== 'atan2' && fn !== 'fmod';
    m.addFunctionImport(`det_${fn}`, 'detmath', fn, one ? t([f64]) : t([f64, f64]), f64);
  }

  // ── kernels PARTAGÉS restants (ring-scans purs — les kinds à scalaires persistés sont
  //    inlinés É2/É3, voir les annotations INLINÉ ci-dessous) ; forme stepper interp-live ──
  const usedKinds = new Set<string>();
  for (const node of dag.nodes) {
    if (node.o.op !== 'kernel' && node.o.op !== 'gkernel') continue;
    const id = node.o.id;
    // ema/smma/macd : INLINÉS É2a (aucune fonction partagée à émettre)
    // sma/sum (slide), stdev, bollinger : INLINÉS É3a (ring en mémoire, scalaires hissés)
    // É-U : wma/cci/stderr à p CONST sont INLINÉS au site (déroulé ou boucle const) — la
    // fonction partagée n'est émise que s'il reste au moins un site à p RUNTIME (knob).
    if (id === 'wma' && srcsOf(node.id)[0].kind !== 'const') usedKinds.add('wma');
    if (id === 'cci' && srcsOf(node.id)[0].kind !== 'const') usedKinds.add('cci');
    // rsi : INLINÉ É3b
    // highest/lowest (hilo), aroonup/aroondown : INLINÉS É3c (déques en mémoire, scalaires hissés)
    // kdjs/supertrend/psar : INLINÉS É2c
    // alma/hammingMa (winw) : INLINÉS É3b
    // emadaptive/mcginley/fisherv/iirhalf/streak : INLINÉS É2b ; kvf : É2c
    if (id === 'stderr' && srcsOf(node.id)[0].kind !== 'const') usedKinds.add('stderr'); // É-U
    if (id === 'percentrank') usedKinds.add('percentrank'); // É-U : NO-GO mesuré — INTOUCHÉ (const compris)
    if (id === 'change') usedKinds.add('change');
    // cum : INLINÉ É2b
  }

  // adresse d'un slot de ring : base + ((k mod p) << 3) — position DÉRIVÉE, jamais stockée
  const ringAt = (base: () => number, k: () => number, p: () => number) =>
    m.i32.add(base(), m.i32.shl(m.i32.rem_u(k(), p()), I(3)));

  // É2a : ema/smma/macd sont INLINÉS par nœud (inlineEmaLike, corps verbatim + cellules
  // hissées) — les fonctions partagées k_ema/k_smma n'ont plus de site d'appel et ne sont
  // plus émises. Les kernels à RING restent des fonctions partagées (loi : rings en
  // mémoire, scalaires en locals — « Rings in locals » est au mur des rejets).

  if (usedKinds.has('wma')) {
    // params: 0 base, 1 i, 2 pI, 3 pF, 4 denom, 5 x — poids du plus récent au plus ancien (ordre f64 du batch)
    const B = () => m.local.get(0, i32), Ix = () => m.local.get(1, i32), P = () => m.local.get(2, i32);
    const PF = () => m.local.get(3, f64), DN = () => m.local.get(4, f64), X = () => m.local.get(5, f64);
    const k = () => m.local.get(6, i32), acc = () => m.local.get(7, f64), v = () => m.local.get(8, f64);
    // position du scan DÉCRÉMENTE-et-wrap (un seul rem_u à l'init, plus aucun par élément) —
    // mêmes slots lus dans le même ordre que l'ancien `(i−k) mod p` ⇒ byte-identique.
    const pos = () => m.local.get(9, i32);
    m.addFunction('k_wma', t([i32, i32, i32, f64, f64, f64]), f64, [i32, f64, f64, i32],
      m.block(null, [
        m.f64.store(0, 8, ringAt(B, Ix, P), X()),
        m.if(m.i32.lt_s(Ix(), m.i32.sub(P(), I(1))), m.return(NAN())),
        m.local.set(7, m.f64.const(0)),
        m.local.set(6, I(0)),
        m.local.set(9, m.i32.rem_u(Ix(), P())),
        m.block('wx', [m.loop('wl', m.block(null, [
          m.br('wx', m.i32.ge_s(k(), P())),
          m.local.set(8, m.f64.load(0, 8, m.i32.add(B(), m.i32.shl(pos(), I(3))))),
          m.if(notFinite(v), m.return(NAN())), // fenêtre trouée ⇒ na (≡ break du batch)
          m.local.set(7, m.f64.add(acc(), m.f64.mul(v(), m.f64.sub(PF(), m.f64.convert_s.i32(k()))))),
          m.local.set(6, m.i32.add(k(), I(1))),
          m.local.set(9, m.select(m.i32.eqz(pos()), m.i32.sub(P(), I(1)), m.i32.sub(pos(), I(1)))),
          m.br('wl'),
        ]))]),
        m.return(m.f64.div(acc(), DN())),
      ]));
  }

  if (usedKinds.has('cci')) {
    // CCI fenêtré : ring de période ; 2 passes DESCENDANTES (plus récent → ancien, ≡ interp/live) —
    // pass1 somme→mean, pass2 MAD=Σ|v−mean|/p ; garde mad<1e-6→0. params: 0 base, 1 i, 2 pI, 3 pF, 4 x.
    const B = () => m.local.get(0, i32), Ix = () => m.local.get(1, i32), P = () => m.local.get(2, i32);
    const PF = () => m.local.get(3, f64), X = () => m.local.get(4, f64);
    const k = () => m.local.get(5, i32), sum = () => m.local.get(6, f64), v = () => m.local.get(7, f64);
    const mean = () => m.local.get(8, f64), mad = () => m.local.get(9, f64);
    // position DÉCRÉMENTE-et-wrap (1 rem_u par passe, plus aucun par élément) — mêmes slots,
    // même ordre que l'ancien `(i−k) mod p` ⇒ byte-identique.
    const pos = () => m.local.get(10, i32);
    const posDec = () => m.local.set(10, m.select(m.i32.eqz(pos()), m.i32.sub(P(), I(1)), m.i32.sub(pos(), I(1))));
    m.addFunction('k_cci', t([i32, i32, i32, f64, f64]), f64, [i32, f64, f64, f64, f64, i32],
      m.block(null, [
        m.f64.store(0, 8, ringAt(B, Ix, P), X()),
        m.if(m.i32.lt_s(Ix(), m.i32.sub(P(), I(1))), m.return(NAN())),
        m.local.set(6, m.f64.const(0)), // pass1 : somme (mean)
        m.local.set(5, I(0)),
        m.local.set(10, m.i32.rem_u(Ix(), P())),
        m.block('cx', [m.loop('cl', m.block(null, [
          m.br('cx', m.i32.ge_s(k(), P())),
          m.local.set(7, m.f64.load(0, 8, m.i32.add(B(), m.i32.shl(pos(), I(3))))),
          m.if(notFinite(v), m.return(NAN())), // fenêtre trouée ⇒ na (≡ break interp)
          m.local.set(6, m.f64.add(sum(), v())),
          m.local.set(5, m.i32.add(k(), I(1))),
          posDec(),
          m.br('cl'),
        ]))]),
        m.local.set(8, m.f64.div(sum(), PF())), // mean = sum/period
        m.local.set(9, m.f64.const(0)), // pass2 : MAD
        m.local.set(5, I(0)),
        m.local.set(10, m.i32.rem_u(Ix(), P())),
        m.block('dx', [m.loop('dl', m.block(null, [
          m.br('dx', m.i32.ge_s(k(), P())),
          m.local.set(7, m.f64.load(0, 8, m.i32.add(B(), m.i32.shl(pos(), I(3))))),
          m.local.set(9, m.f64.add(mad(), m.f64.abs(m.f64.sub(v(), mean())))),
          m.local.set(5, m.i32.add(k(), I(1))),
          posDec(),
          m.br('dl'),
        ]))]),
        m.local.set(9, m.f64.div(mad(), PF())), // mad /= period
        m.return(m.select(m.f64.lt(mad(), m.f64.const(1e-6)), m.f64.const(0),
          m.f64.div(m.f64.sub(X(), mean()), m.f64.mul(m.f64.const(0.015), mad())))),
      ]));
  }

  if (usedKinds.has('stderr')) {
    // params: 0 base, 1 i, 2 pI, 3 pF, 4 sx, 5 dd, 6 x — sx/dd calculés AU SITE depuis pF
    // (const-foldés si p const ; mêmes ops que le natif). L'ancien param sx2 était MORT
    // (jamais lu — dd le subsume au site) : retiré au fix revue A3, sorties byte-identiques.
    // Ring p ; 2 scans (sy/sxy chronologiques puis SSE résidus) ; garde |dd|<1e-10 mirror ;
    // non-fini → na full-window.
    const B = () => m.local.get(0, i32), Ix = () => m.local.get(1, i32), P = () => m.local.get(2, i32), PF = () => m.local.get(3, f64);
    const SX = () => m.local.get(4, f64), DD = () => m.local.get(5, f64), X = () => m.local.get(6, f64);
    const j = () => m.local.get(7, i32), sy = () => m.local.get(8, f64), sxy = () => m.local.get(9, f64);
    const v = () => m.local.get(10, f64), sl = () => m.local.get(11, f64), ic = () => m.local.get(12, f64), sse = () => m.local.get(13, f64);
    // position INCRÉMENTE-et-wrap depuis start = i−p+1 (1 rem_u par passe — l'ancien slot()
    // recalculait (i−p+1+j) rem_u p À CHAQUE élément) — mêmes slots, même ordre ⇒ byte-id.
    const pos = () => m.local.get(14, i32);
    const posInit = () => m.local.set(14, m.i32.rem_u(m.i32.add(m.i32.sub(Ix(), P()), I(1)), P()));
    const posInc = () => m.local.set(14, m.select(m.i32.eq(m.i32.add(pos(), I(1)), P()), I(0), m.i32.add(pos(), I(1))));
    m.addFunction('k_stderr', t([i32, i32, i32, f64, f64, f64, f64]), f64, [i32, f64, f64, f64, f64, f64, f64, i32],
      m.block(null, [
        m.f64.store(0, 8, ringAt(B, Ix, P), X()),
        m.if(m.i32.lt_s(Ix(), m.i32.sub(P(), I(1))), m.return(NAN())),
        m.local.set(8, m.f64.const(0)),
        m.local.set(9, m.f64.const(0)),
        m.local.set(7, I(0)),
        posInit(),
        m.block('s1x', [m.loop('s1l', m.block(null, [
          m.br('s1x', m.i32.ge_s(j(), P())),
          m.local.set(10, m.f64.load(0, 8, m.i32.add(B(), m.i32.shl(pos(), I(3))))),
          m.if(notFinite(v), m.return(NAN())),
          m.local.set(8, m.f64.add(sy(), v())),
          m.local.set(9, m.f64.add(sxy(), m.f64.mul(m.f64.convert_s.i32(j()), v()))),
          m.local.set(7, m.i32.add(j(), I(1))),
          posInc(),
          m.br('s1l'),
        ]))]),
        m.if(m.f64.lt(m.f64.abs(DD()), m.f64.const(1e-10)), m.return(NAN())),
        m.local.set(11, m.f64.div(m.f64.sub(m.f64.mul(PF(), sxy()), m.f64.mul(SX(), sy())), DD())),
        m.local.set(12, m.f64.div(m.f64.sub(sy(), m.f64.mul(sl(), SX())), PF())),
        m.local.set(13, m.f64.const(0)),
        m.local.set(7, I(0)),
        posInit(),
        m.block('s2x', [m.loop('s2l', m.block(null, [
          m.br('s2x', m.i32.ge_s(j(), P())),
          m.local.set(10, m.f64.sub(m.f64.load(0, 8, m.i32.add(B(), m.i32.shl(pos(), I(3)))), m.f64.add(ic(), m.f64.mul(sl(), m.f64.convert_s.i32(j()))))),
          m.local.set(13, m.f64.add(sse(), m.f64.mul(v(), v()))),
          m.local.set(7, m.i32.add(j(), I(1))),
          posInc(),
          m.br('s2l'),
        ]))]),
        m.return(m.f64.sqrt(m.f64.div(sse(), m.f64.sub(PF(), m.f64.const(2))))),
      ]));
  }

  if (usedKinds.has('percentrank')) {
    // params: 0 base, 1 i, 2 pI, 3 pF, 4 x — ring p (lu AVANT push : fenêtre = les p barres
    // STRICTEMENT précédentes). cnt = ENTIER (comparaisons pures) ⇒ byte-safe ; x na → na ;
    // warm-up i < p → na (le push a TOUJOURS lieu). Sortie (cnt/p)·100.
    const B = () => m.local.get(0, i32), Ix = () => m.local.get(1, i32), P = () => m.local.get(2, i32), PF = () => m.local.get(3, f64), X = () => m.local.get(4, f64);
    const j = () => m.local.get(5, i32), cnt = () => m.local.get(6, i32), v = () => m.local.get(7, f64), res = () => m.local.get(8, f64);
    m.addFunction('k_percentrank', t([i32, i32, i32, f64, f64]), f64, [i32, i32, f64, f64],
      m.block(null, [
        m.local.set(8, NAN()),
        m.if(m.i32.and(m.i32.ge_s(Ix(), P()), finite(X)),
          m.block(null, [
            m.local.set(6, I(0)),
            m.local.set(5, I(0)),
            m.block('px', [m.loop('pl', m.block(null, [
              m.br('px', m.i32.ge_s(j(), P())),
              m.local.set(7, m.f64.load(0, 8, m.i32.add(B(), m.i32.shl(j(), I(3))))),
              m.local.set(6, m.i32.add(cnt(), m.i32.and(finite(v), m.f64.lt(v(), X())))),
              m.local.set(5, m.i32.add(j(), I(1))),
              m.br('pl'),
            ]))]),
            m.local.set(8, m.f64.mul(m.f64.div(m.f64.convert_s.i32(cnt()), PF()), m.f64.const(100))),
          ])),
        m.f64.store(0, 8, ringAt(B, Ix, P), X()),
        m.return(res()),
      ]));
  }

  if (usedKinds.has('change')) {
    // params: 0 base, 1 i, 2 pI, 3 x — b = ring[i mod p] (barre i−p), lu AVANT le push
    const B = () => m.local.get(0, i32), Ix = () => m.local.get(1, i32), P = () => m.local.get(2, i32), X = () => m.local.get(3, f64);
    const b = () => m.local.get(4, f64), out = () => m.local.get(5, f64);
    m.addFunction('k_change', t([i32, i32, i32, f64]), f64, [f64, f64],
      m.block(null, [
        m.local.set(4, m.f64.load(0, 8, ringAt(B, Ix, P))),
        m.local.set(5, NAN()),
        m.if(m.i32.and(m.i32.ge_s(Ix(), P()), m.i32.and(finite(X), finite(b))),
          m.local.set(5, m.f64.sub(X(), b()))),
        m.f64.store(0, 8, ringAt(B, Ix, P), X()),
        m.return(out()),
      ]));
  }

  // ── $stepRange : le corps par-PLAGE (O4b É0, catalogue P1.1) — la boucle de barres vit
  //    DANS le module ; run/advance/warmup deviennent des coutures vers un corps UNIQUE.
  //    stepRange(i0, i1, cbBase, colStride) : j = 0..i1−i0, i = i0+j REBÂTI par add (les
  //    kernels consomment i ABSOLU — ancres/rings/délais) ; colonnes lues à cb_k + (j<<3),
  //    bases par colonne cb_k = cbBase + k·colStride en locals (batch : colStride = cap·8,
  //    les 6 colonnes de barres ; live : colStride = 8, les 6 cellules scratch adjacentes).
  //    É0 = refactor PUR : kernels = fonctions, état = mémoire, hoist/spill VIDES — la
  //    preuve byte (mêmes ops f64, même ordre, mêmes opérandes ; seul le TRANSPORT des
  //    valeurs de barre change, param → store/load bit-préservant) précède tout hoisting.
  //    (M3b-1 §9.4 : une local f64 par SLOT A13 — le plan de vivacité EST la carte
  //    d'allocation des locals ; pic ≪ N, surtout mergé.)
  const plan = planMemory(dag.nodes, dag.sinks); // recalculé ici : source unique, jamais confiance au champ transporté
  const pv = verifyA13Plan(dag.nodes, dag.sinks, plan);
  if (!pv.ok) return { error: pv.error }; // I-M3-1 — refus AVANT émission (les fallbacks O0/optDiag des appelants s'appliquent)
  // params 0..3 : i0, i1, cbBase, colStride — locals : j, i (absolu), cb0..cb5 (bases de
  // colonnes), WL (writeIdx hissé É1), t..v (valeurs de la barre courante), slots A13,
  // extras record, temps
  const P_I0 = 0, P_I1 = 1, P_CB = 2, P_CS = 3;
  const R_J = 4, P_I = 5, CB0 = 6, WL = 12;
  const P_T = 13, P_O = 14, P_H = 15, P_L = 16, P_C = 17, P_V = 18;
  const locOf = (id: number) => 19 + (plan.slotOf[id] as number);
  const extraOf = new Map<number, [number, number]>(); // kernel-record → [local champ 2, local champ 3]
  let nextLocal = 19 + plan.valueSlots;
  for (const node of dag.nodes) {
    if ((node.o.op === 'kernel' || node.o.op === 'gkernel') && (node.o.id === 'macd' || node.o.id === 'bollinger' || node.o.id === 'supertrend')) {
      extraOf.set(node.id, [nextLocal, nextLocal + 1]); // supertrend n'use que e1 (dir) — e2 inerte
      nextLocal += 2;
    }
  }
  // T2 : locals dédiées des colonnes d'ACTIF utilisées (base + valeur par barre) — indices
  // au-delà du bloc fixe (CB0..WL..P_V restent positionnels)
  const assetCbLocal = new Map<number, number>();
  const assetValLocal = new Map<number, number>();
  // T5 : locals des champs 1.. d'un scan-record (le champ 0 = la local A13 du nœud) —
  // consommées par le case 'proj' (résolution PAR INDEX de champ, noms arbitraires)
  const scanExtraOf = new Map<number, number[]>();
  const TA = nextLocal, TB = nextLocal + 1, TI = nextLocal + 2, TJ = nextLocal + 3;
  const stepVars = [i32, i32, i32, i32, i32, i32, i32, i32, i32, f64, f64, f64, f64, f64, f64, ...Array(plan.valueSlots + extraOf.size * 2).fill(f64), f64, f64, i32, i32];
  // allocateur de locals DYNAMIQUE (É2+) : index = 4 params + position dans stepVars
  const newLocal = (ty: number): number => { stepVars.push(ty); return stepVars.length + 3; };
  // T2 : une paire (base i32, valeur f64) par colonne d'actif UTILISÉE — remplies dans le
  // préambule/les barLoads comme les 6 primaires (nécessite usedCols, peuplé plus bas :
  // l'allocation est différée à l'assemblage via ensureAssetLocals)
  const ensureAssetLocals = (idx: number): void => {
    if (!assetCbLocal.has(idx)) { assetCbLocal.set(idx, newLocal(i32)); assetValLocal.set(idx, newLocal(f64)); }
  };

  // ── É4 : installation du memo de dérivations (voir le hook aux accesseurs) ──
  const paramLocals = new Map<string, number>();
  const paramDerivs: number[] = [];
  let hoistParams = false;
  pMemoHook = (key, ty, raw) => {
    if (!hoistParams || res.mode !== 'runtime') return raw();
    let loc = paramLocals.get(key);
    if (loc === undefined) {
      loc = newLocal(ty);
      paramLocals.set(key, loc);
      paramDerivs.push(m.local.set(loc, raw()));
    }
    return m.local.get(loc, ty);
  };

  // ── É4 : nœuds BAR-INVARIANTS (support transitif ⊆ {const, input}, ops PURES) —
  //    calculés UNE fois au préambule dans des locals DÉDIÉES (hors espace A13 : le slot
  //    A13 d'un nœud peut être RÉUTILISÉ par la vivacité — on ne l'écrit jamais, L(id)
  //    est redirigé). Runtime seul (en const, const-fold a déjà tout plié). Ops pures :
  //    const/input/bin/neg/not/cmp/logic/select/nz/math (les det_* sont purs et
  //    déterministes — log(period) au préambule est EXACTEMENT le motif du catalogue). ──
  const INV_OPS = new Set(['const', 'input', 'bin', 'neg', 'not', 'cmp', 'logic', 'select', 'nz', 'math']);
  const invariantIds = new Set<number>();
  if (res.mode === 'runtime') {
    for (const node of dag.nodes) {
      if (!INV_OPS.has(node.o.op)) continue;
      if (node.deps.every((d) => invariantIds.has(d))) invariantIds.add(node.id);
    }
  }
  const hoistedNodeLocal = new Map<number, number>();
  const invariantStmts: number[] = [];

  // ── O4b É2 : hoist/spill des scalaires d'état de la famille CARRY ─────────────────────
  // Registre rempli PAR NŒUD à l'émission du corps ; l'assemblage de plage émet le
  // PRÉAMBULE (un load par cellule, AVANT la boucle — run() a déjà reset) et l'ÉPILOGUE
  // (spill EXACT : f64.store pour une cellule f64, i32.store 4 octets pour une cellule
  // i32 — JAMAIS i64 : la moitié haute doit garder le pattern posé par reset, 0 ou M1,
  // sinon la canonicalisation NaN du snapshot fabrique des cellules divergentes).
  // Légal parce que chaque cellule d'état a UN SEUL propriétaire (état par nœud, jamais
  // partagé dans la famille carry — le ring-sharing sma↔sum est hors famille) et que la
  // mémoire n'est observable qu'aux frontières d'export (loi 10) : la valeur spillée =
  // la dernière écriture du corps = ce que le per-bar d'hier laissait.
  interface HoistedCell { addr: number; ty: 'f64' | 'i32'; local: number }
  const hoistedCells: HoistedCell[] = [];
  /** cellules hissées d'un nœud inliné : accès par OFFSET (octets) dans sa sous-région. */
  interface CellAcc {
    ldF(off: number): number; stF(off: number, v: number): number;
    ldI(off: number): number; stI(off: number, v: number): number;
  }
  const hoistCells = (base: number, cells: Array<{ off: number; ty: 'f64' | 'i32' }>): CellAcc => {
    const map = new Map<number, HoistedCell>();
    for (const c of cells) {
      const h: HoistedCell = { addr: base + c.off, ty: c.ty, local: newLocal(c.ty === 'f64' ? f64 : i32) };
      hoistedCells.push(h); map.set(c.off, h);
    }
    const at = (off: number, ty: 'f64' | 'i32'): HoistedCell => {
      const h = map.get(off);
      if (!h || h.ty !== ty) throw new Error(`hoistCells : cellule ${ty}@${off} absente du plan (bug émetteur É2)`);
      return h;
    };
    return {
      ldF: (off) => m.local.get(at(off, 'f64').local, f64),
      stF: (off, v) => m.local.set(at(off, 'f64').local, v),
      ldI: (off) => m.local.get(at(off, 'i32').local, i32),
      stI: (off, v) => m.local.set(at(off, 'i32').local, v),
    };
  };
  // ── É3 : groupes de cellules à ADRESSE DYNAMIQUE — les scalaires d'un kernel fenêtré
  // vivent à So = base + pPI·8 (offsets RUNTIME-p) : l'adresse est calculée UNE fois par
  // plage dans une local i32 (en const, addrE est une constante foldée). LÉGAL : la
  // cellule knob est GELÉE pendant une plage (setParams n'existe qu'entre exports, loi
  // 10) ⇒ adresse-par-plage ≡ adresse-par-barre ; le contrat L6 (re-lecture par barre)
  // est préservé par la re-dérivation au préambule de CHAQUE plage-de-1 (advance).
  // `ro` = cellule posée par reset et jamais écrite par le corps (wSum winw) : hissée
  // sans spill (read-only hoist du catalogue).
  interface HoistedDynCell { off: number; ty: 'f64' | 'i32'; local: number; ro?: boolean }
  interface HoistedDynGroup { addrLocal: number; addrE: () => number; cells: HoistedDynCell[] }
  const hoistedDynGroups: HoistedDynGroup[] = [];
  const hoistCellsDyn = (addrE: () => number, cells: Array<{ off: number; ty: 'f64' | 'i32'; ro?: boolean }>): CellAcc => {
    const g: HoistedDynGroup = {
      addrLocal: newLocal(i32), addrE,
      cells: cells.map((c) => ({ ...c, local: newLocal(c.ty === 'f64' ? f64 : i32) })),
    };
    hoistedDynGroups.push(g);
    const at = (off: number, ty: 'f64' | 'i32'): HoistedDynCell => {
      const h = g.cells.find((c) => c.off === off);
      if (!h || h.ty !== ty) throw new Error(`hoistCellsDyn : cellule ${ty}@${off} absente du plan (bug émetteur É3)`);
      return h;
    };
    return {
      ldF: (off) => m.local.get(at(off, 'f64').local, f64),
      stF: (off, v) => m.local.set(at(off, 'f64').local, v),
      ldI: (off) => m.local.get(at(off, 'i32').local, i32),
      stI: (off, v) => m.local.set(at(off, 'i32').local, v),
    };
  };
  /** étiquettes uniques par site inliné (locals/labels suffixés — transplantation VERBATIM). */
  let inlineSeq = 0;

  // ── corps VERBATIM des kernels CARRY inlinés (É2a : ema/smma — cells carry@0 f64,
  //    run@8 i32, sum@16 f64). La GRAINE est identique aux deux (mêmes arbres que les
  //    ex-k_ema/k_smma) ; seule la récurrence steady diffère. `ret` = écrire le résultat
  //    dans la local cible + br (l'ancien return) ; les ARGS sont liés PAR BARRE dans des
  //    locals au site (l'évaluation unique du call d'origine, ordre des args préservé). ──
  const carrySeedStmts = (c: CellAcc, P: () => number, PF: () => number, X: () => number, ret: (v: number) => number): number[] => [
    m.if(notFinite(X), m.block(null, [ // trou = non-fini (na OU ±Inf, comme le natif)
      c.stI(8, I(0)),
      c.stF(16, m.f64.const(0)),
      ret(NAN()),
    ])),
    c.stI(8, m.i32.add(c.ldI(8), I(1))),
    c.stF(16, m.f64.add(c.ldF(16), X())),
    m.if(m.i32.eq(c.ldI(8), P()), m.block(null, [ // run === period ⇒ carry = sum/period
      c.stF(0, m.f64.div(c.ldF(16), PF())),
      ret(c.ldF(0)),
    ])),
    ret(NAN()),
  ];
  /** inline ema/smma : émet UN bloc étiqueté (args liés → corps verbatim → résultat dans
   * `target`). Le site remplace l'ancien m.call('k_ema'/'k_smma', …). */
  const inlineEmaLike = (variant: 'ema' | 'smma', base: number, s: ParamSrc, xE: () => number, target: number): number => {
    const c = hoistCells(base, [{ off: 0, ty: 'f64' }, { off: 8, ty: 'i32' }, { off: 16, ty: 'f64' }]);
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const aP = newLocal(i32), aPF = newLocal(f64), aX = newLocal(f64);
    const P = () => m.local.get(aP, i32), PF = () => m.local.get(aPF, f64), X = () => m.local.get(aX, f64);
    const sets: number[] = [];
    const steady: number[] = [];
    if (variant === 'ema') {
      const aAL = newLocal(f64), aOM = newLocal(f64);
      const AL = () => m.local.get(aAL, f64), OM = () => m.local.get(aOM, f64);
      // ordre d'évaluation du call d'origine : pPI, pAlpha, pOneM, pPF, x
      sets.push(m.local.set(aP, pPI(s)), m.local.set(aAL, pAlpha(s)), m.local.set(aOM, pOneM(s)), m.local.set(aPF, pPF(s)), m.local.set(aX, xE()));
      steady.push(c.stF(0, m.f64.add(m.f64.mul(AL(), X()), m.f64.mul(OM(), c.ldF(0)))));
    } else {
      // ordre d'évaluation du call d'origine : pPI, pPF, x — récurrence Wilder/RMA
      sets.push(m.local.set(aP, pPI(s)), m.local.set(aPF, pPF(s)), m.local.set(aX, xE()));
      steady.push(c.stF(0, m.f64.div(m.f64.add(m.f64.mul(c.ldF(0), m.f64.sub(PF(), m.f64.const(1))), X()), PF())));
    }
    return m.block(lbl, [
      ...sets,
      m.if(m.f64.ne(c.ldF(0), c.ldF(0)), // graine en cours (carry !== carry)
        m.block(null, carrySeedStmts(c, P, PF, X, ret))),
      m.if(notFinite(X), ret(NAN())), // trou : carry conservé, sortie na
      ...steady,
      ret(c.ldF(0)),
    ]);
  };

  // ── É3a : la famille S-ring (slide/stdev/boll) — RING EN MÉMOIRE (loi : « Rings in
  //    locals » au mur des rejets), SCALAIRES hissés en groupe dynamique (So = base +
  //    pPI·8 — offsets runtime-p ; const = adresse foldée). Corps VERBATIM des ex-k_*,
  //    labels suffixés par site, Ix/X passés DIRECTS (locals stables par barre — la
  //    sémantique du param), pI/pF liés par barre (l'évaluation unique du call). ──
  const soOf = (base: number, s: ParamSrc): (() => number) =>
    s.kind === 'const' ? () => I(base + (s.v as number) * 8) : () => m.i32.add(I(base), m.i32.shl(pPI(s), I(3)));
  const inlineSlide = (base: number, s: ParamSrc, xE: () => number, target: number): number => {
    // cells: ring×p (mémoire) ; S@So+0 f64, fin@So+8 i32, anch@So+16 i32 (M1 au reset).
    // Port EXACT de SlidingSum : ré-ancre chronologique toutes les p barres.
    const c = hoistCellsDyn(soOf(base, s), [{ off: 0, ty: 'f64' }, { off: 8, ty: 'i32' }, { off: 16, ty: 'i32' }]);
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const aP = newLocal(i32), lEv = newLocal(f64), lJ = newLocal(i32), lV = newLocal(f64);
    const P = () => m.local.get(aP, i32), X = xE;
    const ev = () => m.local.get(lEv, f64), j = () => m.local.get(lJ, i32), v = () => m.local.get(lV, f64);
    const B = () => I(base);
    return m.block(lbl, [
      m.local.set(aP, pPI(s)),
      // evicted = valeur du slot AVANT écriture (barre i−p) quand i ≥ p ; lue avant le push
      m.local.set(lEv, m.select(m.i32.ge_s(kIx(), P()), m.f64.load(0, 8, ringAt(B, kIx, P)), NAN())),
      m.f64.store(0, 8, ringAt(B, kIx, P), X()),
      m.if(m.i32.lt_s(kIx(), m.i32.sub(P(), I(1))), ret(NAN())),
      m.if(m.i32.or(m.i32.lt_s(c.ldI(16), I(0)), m.i32.ge_s(m.i32.sub(kIx(), c.ldI(16)), P())),
        m.block(null, [ // ré-ancrage : somme chronologique j = i−p+1 .. i
          c.stF(0, m.f64.const(0)),
          c.stI(8, I(0)),
          m.local.set(lJ, m.i32.add(m.i32.sub(kIx(), P()), I(1))),
          m.block(`${lbl}sx`, [m.loop(`${lbl}sl`, m.block(null, [
            m.br(`${lbl}sx`, m.i32.gt_s(j(), kIx())),
            m.local.set(lV, m.f64.load(0, 8, ringAt(B, j, P))),
            m.if(finite(v), m.block(null, [
              c.stF(0, m.f64.add(c.ldF(0), v())),
              c.stI(8, m.i32.add(c.ldI(8), I(1))),
            ])),
            m.local.set(lJ, m.i32.add(j(), I(1))),
            m.br(`${lbl}sl`),
          ]))]),
          c.stI(16, kIx()),
        ]),
        m.block(null, [ // glissement : + entrant, − évincé (ordre du natif)
          m.if(finite(X), m.block(null, [
            c.stF(0, m.f64.add(c.ldF(0), X())),
            c.stI(8, m.i32.add(c.ldI(8), I(1))),
          ])),
          m.if(finite(ev), m.block(null, [
            c.stF(0, m.f64.sub(c.ldF(0), ev())),
            c.stI(8, m.i32.sub(c.ldI(8), I(1))),
          ])),
        ])),
      m.if(m.i32.lt_s(c.ldI(8), P()), ret(NAN())),
      ret(c.ldF(0)),
    ]);
  };
  const inlineStdev = (base: number, s: ParamSrc, xE: () => number, target: number): number => {
    // cells: ring×p ; c@So+0, S@So+8, Q@So+16 f64, fin@So+24 i32, anch@So+32 i32.
    // Port GLISSANT shift-origin (≡ kStdev ≡ rollingMeanVar natif) : l'arrondi glissé
    // fait partie de la récurrence.
    const c = hoistCellsDyn(soOf(base, s), [{ off: 0, ty: 'f64' }, { off: 8, ty: 'f64' }, { off: 16, ty: 'f64' }, { off: 24, ty: 'i32' }, { off: 32, ty: 'i32' }]);
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const aP = newLocal(i32), aPF = newLocal(f64);
    const lEv = newLocal(f64), lJ = newLocal(i32), lV = newLocal(f64), lD = newLocal(f64), lVV = newLocal(f64);
    const P = () => m.local.get(aP, i32), PF = () => m.local.get(aPF, f64), X = xE;
    const ev = () => m.local.get(lEv, f64), j = () => m.local.get(lJ, i32), v = () => m.local.get(lV, f64);
    const d = () => m.local.get(lD, f64), vv = () => m.local.get(lVV, f64);
    const B = () => I(base);
    return m.block(lbl, [
      m.local.set(aP, pPI(s)), m.local.set(aPF, pPF(s)),
      m.local.set(lEv, m.select(m.i32.ge_s(kIx(), P()), m.f64.load(0, 8, ringAt(B, kIx, P)), NAN())),
      m.f64.store(0, 8, ringAt(B, kIx, P), X()),
      m.if(m.i32.lt_s(kIx(), m.i32.sub(P(), I(1))), ret(NAN())),
      m.if(m.i32.or(m.i32.lt_s(c.ldI(32), I(0)), m.i32.ge_s(m.i32.sub(kIx(), c.ldI(32)), P())),
        m.block(null, [ // ré-ancrage : c = x fini ? x : 0 ; scan chronologique
          c.stF(0, m.select(finite(X), X(), m.f64.const(0))),
          c.stF(8, m.f64.const(0)),
          c.stF(16, m.f64.const(0)),
          c.stI(24, I(0)),
          m.local.set(lJ, m.i32.add(m.i32.sub(kIx(), P()), I(1))),
          m.block(`${lbl}dx`, [m.loop(`${lbl}dl`, m.block(null, [
            m.br(`${lbl}dx`, m.i32.gt_s(j(), kIx())),
            m.local.set(lV, m.f64.load(0, 8, ringAt(B, j, P))),
            m.if(finite(v), m.block(null, [
              m.local.set(lD, m.f64.sub(v(), c.ldF(0))),
              c.stF(8, m.f64.add(c.ldF(8), d())),
              c.stF(16, m.f64.add(c.ldF(16), m.f64.mul(d(), d()))),
              c.stI(24, m.i32.add(c.ldI(24), I(1))),
            ])),
            m.local.set(lJ, m.i32.add(j(), I(1))),
            m.br(`${lbl}dl`),
          ]))]),
          c.stI(32, kIx()),
        ]),
        m.block(null, [
          m.if(finite(X), m.block(null, [
            m.local.set(lD, m.f64.sub(X(), c.ldF(0))),
            c.stF(8, m.f64.add(c.ldF(8), d())),
            c.stF(16, m.f64.add(c.ldF(16), m.f64.mul(d(), d()))),
            c.stI(24, m.i32.add(c.ldI(24), I(1))),
          ])),
          m.if(finite(ev), m.block(null, [
            m.local.set(lD, m.f64.sub(ev(), c.ldF(0))),
            c.stF(8, m.f64.sub(c.ldF(8), d())),
            c.stF(16, m.f64.sub(c.ldF(16), m.f64.mul(d(), d()))),
            c.stI(24, m.i32.sub(c.ldI(24), I(1))),
          ])),
        ])),
      m.if(m.i32.lt_s(c.ldI(24), P()), ret(NAN())),
      m.local.set(lVV, m.f64.sub(c.ldF(16), m.f64.div(m.f64.mul(c.ldF(8), c.ldF(8)), PF()))),
      m.if(m.f64.lt(vv(), m.f64.const(0)), m.local.set(lVV, m.f64.const(0))),
      ret(m.f64.sqrt(m.f64.div(vv(), PF()))),
    ]);
  };
  const inlineBoll = (base: number, s: ParamSrc, xE: () => number, target: number): { stmt: number; c: CellAcc } => {
    // bollinger FUSIONNÉ (O3) : UN ring partagé + accumulateurs JUMELÉS — S plain et
    // c/Sd/Q shift-origin, UNE cadence d'ancre, UN compteur fini. RETOUR = S (contrat
    // de l'ancien k_slide) ; le SITE dérive middle = S/p et sd depuis Sd/Q — il reçoit
    // l'accesseur c pour viser les LOCALS HISSÉES (jamais les cellules, périmées pendant
    // la plage). cells: ring×p ; S@So+0, c@So+8, Sd@So+16, Q@So+24 f64, fin@So+32 i32,
    // anch@So+40 i32 (M1 au reset).
    const c = hoistCellsDyn(soOf(base, s), [{ off: 0, ty: 'f64' }, { off: 8, ty: 'f64' }, { off: 16, ty: 'f64' }, { off: 24, ty: 'f64' }, { off: 32, ty: 'i32' }, { off: 40, ty: 'i32' }]);
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const aP = newLocal(i32);
    const lEv = newLocal(f64), lCnt = newLocal(i32), lV = newLocal(f64), lD = newLocal(f64), lPos = newLocal(i32);
    const P = () => m.local.get(aP, i32), X = xE;
    const ev = () => m.local.get(lEv, f64), cnt = () => m.local.get(lCnt, i32), v = () => m.local.get(lV, f64);
    const d = () => m.local.get(lD, f64), pos = () => m.local.get(lPos, i32);
    const B = () => I(base);
    const stmt = m.block(lbl, [
      m.local.set(aP, pPI(s)),
      m.local.set(lEv, m.select(m.i32.ge_s(kIx(), P()), m.f64.load(0, 8, ringAt(B, kIx, P)), NAN())),
      m.f64.store(0, 8, ringAt(B, kIx, P), X()),
      m.if(m.i32.lt_s(kIx(), m.i32.sub(P(), I(1))), ret(NAN())),
      m.if(m.i32.or(m.i32.lt_s(c.ldI(40), I(0)), m.i32.ge_s(m.i32.sub(kIx(), c.ldI(40)), P())),
        m.block(null, [ // ré-ancrage fusionné : un scan chronologique, chaque chaîne dans son ordre
          c.stF(0, m.f64.const(0)),
          c.stF(8, m.select(finite(X), X(), m.f64.const(0))),
          c.stF(16, m.f64.const(0)),
          c.stF(24, m.f64.const(0)),
          c.stI(32, I(0)),
          m.local.set(lCnt, I(0)),
          m.local.set(lPos, m.i32.rem_u(m.i32.add(m.i32.sub(kIx(), P()), I(1)), P())),
          m.block(`${lbl}bx`, [m.loop(`${lbl}bl`, m.block(null, [
            m.br(`${lbl}bx`, m.i32.ge_s(cnt(), P())),
            m.local.set(lV, m.f64.load(0, 8, m.i32.add(B(), m.i32.shl(pos(), I(3))))),
            m.if(finite(v), m.block(null, [
              c.stF(0, m.f64.add(c.ldF(0), v())),
              m.local.set(lD, m.f64.sub(v(), c.ldF(8))),
              c.stF(16, m.f64.add(c.ldF(16), d())),
              c.stF(24, m.f64.add(c.ldF(24), m.f64.mul(d(), d()))),
              c.stI(32, m.i32.add(c.ldI(32), I(1))),
            ])),
            m.local.set(lCnt, m.i32.add(cnt(), I(1))),
            m.local.set(lPos, m.select(m.i32.eq(m.i32.add(pos(), I(1)), P()), I(0), m.i32.add(pos(), I(1)))),
            m.br(`${lbl}bl`),
          ]))]),
          c.stI(40, kIx()),
        ]),
        m.block(null, [ // glissement : + entrant puis − évincé, chaque chaîne dans son ordre
          m.if(finite(X), m.block(null, [
            c.stF(0, m.f64.add(c.ldF(0), X())),
            m.local.set(lD, m.f64.sub(X(), c.ldF(8))),
            c.stF(16, m.f64.add(c.ldF(16), d())),
            c.stF(24, m.f64.add(c.ldF(24), m.f64.mul(d(), d()))),
            c.stI(32, m.i32.add(c.ldI(32), I(1))),
          ])),
          m.if(finite(ev), m.block(null, [
            c.stF(0, m.f64.sub(c.ldF(0), ev())),
            m.local.set(lD, m.f64.sub(ev(), c.ldF(8))),
            c.stF(16, m.f64.sub(c.ldF(16), d())),
            c.stF(24, m.f64.sub(c.ldF(24), m.f64.mul(d(), d()))),
            c.stI(32, m.i32.sub(c.ldI(32), I(1))),
          ])),
        ])),
      m.if(m.i32.lt_s(c.ldI(32), P()), ret(NAN())),
      ret(c.ldF(0)), // le contrat de l'ancien k_slide — sd dérivé des LOCALS au site
    ]);
    return { stmt, c };
  };

  // ── É3b : rsi (ring de variations en mémoire, 6 scalaires hissés à So dynamique) et
  //    winw (ring/poids en mémoire, wSum hissé READ-ONLY — posé par reset, jamais écrit
  //    par le corps). Corps VERBATIM, labels suffixés. ──
  const inlineRsi = (base: number, s: ParamSrc, xE: () => number, target: number): number => {
    // cells: ring×p (variations) ; run@So+0 i32, prev@So+8 f64, seeded@So+16 i32,
    // avgGain@So+24 f64, avgLoss@So+32 f64, push@So+40 i32.
    const c = hoistCellsDyn(soOf(base, s), [{ off: 0, ty: 'i32' }, { off: 8, ty: 'f64' }, { off: 16, ty: 'i32' }, { off: 24, ty: 'f64' }, { off: 32, ty: 'f64' }, { off: 40, ty: 'i32' }]);
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const aP = newLocal(i32), aPF = newLocal(f64), aPM1 = newLocal(f64);
    const lCh = newLocal(f64), lG = newLocal(f64), lL = newLocal(f64), lJ = newLocal(i32);
    const P = () => m.local.get(aP, i32), PF = () => m.local.get(aPF, f64), PM1 = () => m.local.get(aPM1, f64), X = xE;
    const ch = () => m.local.get(lCh, f64), g = () => m.local.get(lG, f64), l = () => m.local.get(lL, f64), j = () => m.local.get(lJ, i32);
    const prev = () => c.ldF(8);
    // rsiVal(g,l) = l < 1e-15 ? (g < 1e-15 ? 50 : 100) : 100 − 100/(1+g/l) — l'ordre EXACT
    const rsiVal = (gv: () => number, lv: () => number) =>
      m.select(m.f64.lt(lv(), m.f64.const(1e-15)),
        m.select(m.f64.lt(gv(), m.f64.const(1e-15)), m.f64.const(50), m.f64.const(100)),
        m.f64.sub(m.f64.const(100), m.f64.div(m.f64.const(100), m.f64.add(m.f64.const(1), m.f64.div(gv(), lv())))));
    const pushSlot = () => m.i32.add(I(base), m.i32.shl(m.i32.rem_u(c.ldI(40), P()), I(3)));
    const seedSlot = () => m.i32.add(I(base), m.i32.shl(m.i32.rem_u(m.i32.add(m.i32.sub(c.ldI(40), P()), j()), P()), I(3)));
    const aG = () => c.ldF(24), aL = () => c.ldF(32);
    return m.block(lbl, [
      m.local.set(aP, pPI(s)), m.local.set(aPF, pPF(s)), m.local.set(aPM1, pM1(s)),
      m.if(m.i32.eqz(c.ldI(16)), m.block(null, [
        m.if(notFinite(X), m.block(null, [ // trou pendant la graine : run et prev repartent
          c.stI(0, I(0)),
          c.stF(8, NAN()),
          ret(NAN()),
        ])),
        m.if(m.f64.eq(prev(), prev()), m.block(null, [ // prev fini ⇒ pousser la variation
          m.f64.store(0, 8, pushSlot(), m.f64.sub(X(), prev())),
          c.stI(40, m.i32.add(c.ldI(40), I(1))),
        ])),
        c.stF(8, X()),
        c.stI(0, m.i32.add(c.ldI(0), I(1))),
        m.if(m.i32.gt_s(c.ldI(0), P()), m.block(null, [ // graine : somme chronologique des p variations
          m.local.set(lG, m.f64.const(0)),
          m.local.set(lL, m.f64.const(0)),
          m.local.set(lJ, I(0)),
          m.block(`${lbl}rx`, [m.loop(`${lbl}rl`, m.block(null, [
            m.br(`${lbl}rx`, m.i32.ge_s(j(), P())),
            m.local.set(lCh, m.f64.load(0, 8, seedSlot())),
            m.if(m.f64.gt(ch(), m.f64.const(0)),
              m.local.set(lG, m.f64.add(g(), ch())),
              m.local.set(lL, m.f64.add(l(), m.f64.neg(ch())))),
            m.local.set(lJ, m.i32.add(j(), I(1))),
            m.br(`${lbl}rl`),
          ]))]),
          c.stF(24, m.f64.div(g(), PF())),
          c.stF(32, m.f64.div(l(), PF())),
          c.stI(16, I(1)),
          ret(rsiVal(aG, aL)),
        ])),
        ret(NAN()),
      ])),
      m.if(m.i32.or(notFinite(X), notFinite(prev)), m.block(null, [ // trou : carry conservé
        c.stF(8, X()),
        ret(NAN()),
      ])),
      m.local.set(lCh, m.f64.sub(X(), prev())),
      c.stF(8, X()),
      m.local.set(lG, m.select(m.f64.gt(ch(), m.f64.const(0)), ch(), m.f64.const(0))),
      m.local.set(lL, m.select(m.f64.lt(ch(), m.f64.const(0)), m.f64.neg(ch()), m.f64.const(0))),
      c.stF(24, m.f64.div(m.f64.add(m.f64.mul(aG(), PM1()), g()), PF())),
      c.stF(32, m.f64.div(m.f64.add(m.f64.mul(aL(), PM1()), l()), PF())),
      ret(rsiVal(aG, aL)),
    ]);
  };
  const inlineWinw = (base: number, bnd: number, s: ParamSrc, xE: () => number, target: number): number => {
    // É-U : p const dans la borne → jambe DÉROULÉE (spike : le dot table gagne jusqu'à
    // p=200 inclus — poids à adresses CONST, chaîne pos const-p). Sinon corps original.
    if (s.kind === 'const' && tryUnroll('winw', s.v)) return inlineWinwUnrolled(base, bnd, s.v, xE, target);
    // sous-régions à la BORNE (statiques même en runtime) : ring @base, poids
    // @base+bnd·8, wSum @base+2·bnd·8 — les poids sont DÉJÀ en mémoire (reset, miroir
    // byte de kernel-weights.ts). wSum hissé READ-ONLY (ro : jamais spillé). Ring
    // cursorless i mod p ; warm-up i < p−1 → na ; dot en ordre CHRONOLOGIQUE puis UNE
    // division par wSum. Fenêtre trouée → na ; un POIDS NaN (p=1 hammingMa knob, sigma
    // dégénéré) traverse l'acc → na, ≡ interp/live.
    const wBase = base + bnd * 8, sumAddr = base + 2 * bnd * 8;
    const c = hoistCellsDyn(() => I(sumAddr), [{ off: 0, ty: 'f64', ro: true }]);
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const aP = newLocal(i32);
    const lJ = newLocal(i32), lAcc = newLocal(f64), lV = newLocal(f64), lPos = newLocal(i32);
    const P = () => m.local.get(aP, i32), X = xE;
    const j = () => m.local.get(lJ, i32), acc = () => m.local.get(lAcc, f64), v = () => m.local.get(lV, f64);
    const pos = () => m.local.get(lPos, i32);
    const RB = () => I(base);
    return m.block(lbl, [
      m.local.set(aP, pPI(s)),
      m.f64.store(0, 8, ringAt(RB, kIx, P), X()),
      m.if(m.i32.lt_s(kIx(), m.i32.sub(P(), I(1))), ret(NAN())), // 1re sortie à i = p−1
      m.local.set(lPos, m.i32.rem_u(m.i32.sub(m.i32.add(kIx(), I(1)), P()), P())), // pos(start = i+1−p)
      m.local.set(lAcc, m.f64.const(0)),
      m.local.set(lJ, I(0)),
      m.block(`${lbl}wx`, [m.loop(`${lbl}wl`, m.block(null, [
        m.br(`${lbl}wx`, m.i32.ge_s(j(), P())),
        m.local.set(lV, m.f64.load(0, 8, m.i32.add(RB(), m.i32.shl(pos(), I(3))))),
        m.if(notFinite(v), ret(NAN())), // fenêtre trouée ⇒ na (NaN et ±Inf=classe)
        m.local.set(lAcc, m.f64.add(acc(), m.f64.mul(m.f64.load(0, 8, m.i32.add(I(wBase), m.i32.shl(j(), I(3)))), v()))),
        m.local.set(lJ, m.i32.add(j(), I(1))),
        m.local.set(lPos, m.select(m.i32.eq(m.i32.add(pos(), I(1)), P()), I(0), m.i32.add(pos(), I(1)))),
        m.br(`${lbl}wl`),
      ]))]),
      ret(m.f64.div(acc(), c.ldF(0))),
    ]);
  };

  // ── É-U (Slice U, catalogue P2.3) : scans à p CONST inlinés au nœud — l'inline par site
  //    EST le « cloning per-(kind, p) » du catalogue (caller unique, const propagée), sans
  //    machinerie de clones. Corps ≡ k_wma/k_cci/k_stderr/inlineWinw VERBATIM : mêmes
  //    loads, mêmes f64-ops, MÊME ORDRE — seuls le compteur i32 et le branch disparaissent
  //    en jambe déroulée ; poids (pF−k), indices j et dénominateurs foldés en consts
  //    VALEUR-EXACTES (entiers < 2^53 ⇒ le sub/convert runtime rend les MÊMES octets) ;
  //    early-outs na aux MÊMES points de flot (return → br label). p RUNTIME (knob) :
  //    fonctions partagées k_* INCHANGÉES (véhicule du sweep de gate). ──
  const inlineWinwUnrolled = (base: number, bnd: number, p: number, xE: () => number, target: number): number => {
    const wBase = base + bnd * 8, sumAddr = base + 2 * bnd * 8;
    const c = hoistCellsDyn(() => I(sumAddr), [{ off: 0, ty: 'f64', ro: true }]);
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const lAcc = newLocal(f64), lV = newLocal(f64), lPos = newLocal(i32);
    const acc = () => m.local.get(lAcc, f64), v = () => m.local.get(lV, f64), pos = () => m.local.get(lPos, i32);
    const X = xE, RB = () => I(base);
    const body: number[] = [
      m.f64.store(0, 8, ringAt(RB, kIx, () => I(p)), X()),
      m.if(m.i32.lt_s(kIx(), I(p - 1)), ret(NAN())), // 1re sortie à i = p−1
      m.local.set(lPos, m.i32.rem_u(m.i32.sub(m.i32.add(kIx(), I(1)), I(p)), I(p))), // pos(start = i+1−p)
      m.local.set(lAcc, F(0)),
    ];
    for (let j = 0; j < p; j++) {
      body.push(m.local.set(lV, m.f64.load(0, 8, m.i32.add(RB(), m.i32.shl(pos(), I(3))))));
      body.push(m.if(notFinite(v), ret(NAN()))); // fenêtre trouée ⇒ na — PORTEUR (M-U9 : ±Inf isolé traverserait, classe M-U8)
      body.push(m.local.set(lAcc, m.f64.add(acc(), m.f64.mul(m.f64.load(0, 8, I(wBase + j * 8)), v())))); // poids : adresse CONST
      if (j < p - 1) body.push(m.local.set(lPos, m.select(m.i32.eq(m.i32.add(pos(), I(1)), I(p)), I(0), m.i32.add(pos(), I(1)))));
    }
    body.push(ret(m.f64.div(acc(), c.ldF(0))));
    return m.block(lbl, body);
  };
  const inlineScanWma = (base: number, p: number, xE: () => number, target: number, unroll: boolean): number => {
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const lAcc = newLocal(f64), lV = newLocal(f64), lPos = newLocal(i32);
    const acc = () => m.local.get(lAcc, f64), v = () => m.local.get(lV, f64), pos = () => m.local.get(lPos, i32);
    const X = xE, RB = () => I(base);
    const ldPos = () => m.f64.load(0, 8, m.i32.add(RB(), m.i32.shl(pos(), I(3))));
    const posDec = () => m.local.set(lPos, m.select(m.i32.eqz(pos()), I(p - 1), m.i32.sub(pos(), I(1))));
    const body: number[] = [
      m.f64.store(0, 8, ringAt(RB, kIx, () => I(p)), X()),
      m.if(m.i32.lt_s(kIx(), I(p - 1)), ret(NAN())),
      m.local.set(lAcc, F(0)),
      m.local.set(lPos, m.i32.rem_u(kIx(), I(p))),
    ];
    if (unroll) {
      for (let k = 0; k < p; k++) {
        body.push(m.local.set(lV, ldPos()));
        body.push(m.if(notFinite(v), ret(NAN()))); // fenêtre trouée ⇒ na (≡ break du batch) — PORTEUR ici (M-U8 : un ±Inf isolé traverserait en ±Inf ≠ NaN ; contraste cci où l'empoisonnement rend l'early-out équivalent)
        body.push(m.local.set(lAcc, m.f64.add(acc(), m.f64.mul(v(), F(p - k))))); // (pF−k) : entiers exacts, mêmes octets
        if (k < p - 1) body.push(posDec());
      }
    } else {
      const lK = newLocal(i32);
      const k = () => m.local.get(lK, i32);
      body.push(m.local.set(lK, I(0)));
      body.push(m.block(`${lbl}wx`, [m.loop(`${lbl}wl`, m.block(null, [
        m.br(`${lbl}wx`, m.i32.ge_s(k(), I(p))),
        m.local.set(lV, ldPos()),
        m.if(notFinite(v), ret(NAN())),
        m.local.set(lAcc, m.f64.add(acc(), m.f64.mul(v(), m.f64.sub(F(p), m.f64.convert_s.i32(k()))))),
        m.local.set(lK, m.i32.add(k(), I(1))),
        posDec(),
        m.br(`${lbl}wl`),
      ]))]));
    }
    body.push(ret(m.f64.div(acc(), F((p * (p + 1)) / 2)))); // ≡ pDenom branche const
    return m.block(lbl, body);
  };
  const inlineScanCci = (base: number, p: number, xE: () => number, target: number, unroll: boolean): number => {
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const lSum = newLocal(f64), lV = newLocal(f64), lMean = newLocal(f64), lMad = newLocal(f64), lPos = newLocal(i32);
    const sum = () => m.local.get(lSum, f64), v = () => m.local.get(lV, f64);
    const mean = () => m.local.get(lMean, f64), mad = () => m.local.get(lMad, f64), pos = () => m.local.get(lPos, i32);
    const X = xE, RB = () => I(base);
    const ldPos = () => m.f64.load(0, 8, m.i32.add(RB(), m.i32.shl(pos(), I(3))));
    const posDec = () => m.local.set(lPos, m.select(m.i32.eqz(pos()), I(p - 1), m.i32.sub(pos(), I(1))));
    const body: number[] = [
      m.f64.store(0, 8, ringAt(RB, kIx, () => I(p)), X()),
      m.if(m.i32.lt_s(kIx(), I(p - 1)), ret(NAN())),
      m.local.set(lSum, F(0)), // pass1 : somme (mean) — DESCENDANTE, ≡ interp/live
      m.local.set(lPos, m.i32.rem_u(kIx(), I(p))),
    ];
    if (unroll) {
      for (let k = 0; k < p; k++) {
        body.push(m.local.set(lV, ldPos()));
        body.push(m.if(notFinite(v), ret(NAN()))); // fenêtre trouée ⇒ na (≡ break interp) — ÉQUIVALENT-PROUVÉ côté VALEURS (M-U5 1re forme : mean NaN/±Inf ⇒ mad=NaN toujours, canon sink) ; gardé : miroir de flot k_cci + court-circuit
        body.push(m.local.set(lSum, m.f64.add(sum(), v())));
        if (k < p - 1) body.push(posDec());
      }
      body.push(m.local.set(lMean, m.f64.div(sum(), F(p)))); // mean = sum/period
      body.push(m.local.set(lMad, F(0))); // pass2 : MAD (pas d'early-out — fenêtre déjà validée)
      body.push(m.local.set(lPos, m.i32.rem_u(kIx(), I(p)))); // ré-init pos pass2 (M-U5 : retirée → pass2 tourné d'un slot ; bit-STABLE sur walk homogène [0/481, n=500/p=20], divergent sur amplitudes multi-décades [193/481 au seed 0xe001 de la sonde ; ~35-40 % selon seed, B-F6] — la jambe « décades » du test A/B l'attrape)
      for (let k = 0; k < p; k++) {
        body.push(m.local.set(lV, ldPos()));
        body.push(m.local.set(lMad, m.f64.add(mad(), m.f64.abs(m.f64.sub(v(), mean())))));
        if (k < p - 1) body.push(posDec());
      }
    } else {
      const lK = newLocal(i32);
      const k = () => m.local.get(lK, i32);
      body.push(m.local.set(lK, I(0)));
      body.push(m.block(`${lbl}cx`, [m.loop(`${lbl}cl`, m.block(null, [
        m.br(`${lbl}cx`, m.i32.ge_s(k(), I(p))),
        m.local.set(lV, ldPos()),
        m.if(notFinite(v), ret(NAN())),
        m.local.set(lSum, m.f64.add(sum(), v())),
        m.local.set(lK, m.i32.add(k(), I(1))),
        posDec(),
        m.br(`${lbl}cl`),
      ]))]));
      body.push(m.local.set(lMean, m.f64.div(sum(), F(p))));
      body.push(m.local.set(lMad, F(0)));
      body.push(m.local.set(lK, I(0)));
      body.push(m.local.set(lPos, m.i32.rem_u(kIx(), I(p))));
      body.push(m.block(`${lbl}dx`, [m.loop(`${lbl}dl`, m.block(null, [
        m.br(`${lbl}dx`, m.i32.ge_s(k(), I(p))),
        m.local.set(lV, ldPos()),
        m.local.set(lMad, m.f64.add(mad(), m.f64.abs(m.f64.sub(v(), mean())))),
        m.local.set(lK, m.i32.add(k(), I(1))),
        posDec(),
        m.br(`${lbl}dl`),
      ]))]));
    }
    body.push(m.local.set(lMad, m.f64.div(mad(), F(p)))); // mad /= period
    body.push(ret(m.select(m.f64.lt(mad(), F(1e-6)), F(0),
      m.f64.div(m.f64.sub(X(), mean()), m.f64.mul(F(0.015), mad())))));
    return m.block(lbl, body);
  };
  const inlineScanStderr = (base: number, p: number, xE: () => number, target: number, sxE: () => number, ddE: () => number, unroll: boolean): number => {
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const lSy = newLocal(f64), lSxy = newLocal(f64), lV = newLocal(f64);
    const lSl = newLocal(f64), lIc = newLocal(f64), lSse = newLocal(f64), lPos = newLocal(i32);
    const sy = () => m.local.get(lSy, f64), sxy = () => m.local.get(lSxy, f64), v = () => m.local.get(lV, f64);
    const sl = () => m.local.get(lSl, f64), ic = () => m.local.get(lIc, f64), sse = () => m.local.get(lSse, f64);
    const pos = () => m.local.get(lPos, i32);
    const X = xE, RB = () => I(base);
    const ldPos = () => m.f64.load(0, 8, m.i32.add(RB(), m.i32.shl(pos(), I(3))));
    // position INCRÉMENTE-et-wrap depuis start = i−p+1 (≡ k_stderr) — mêmes slots, même ordre
    const posInit = () => m.local.set(lPos, m.i32.rem_u(m.i32.add(m.i32.sub(kIx(), I(p)), I(1)), I(p)));
    const posInc = () => m.local.set(lPos, m.select(m.i32.eq(m.i32.add(pos(), I(1)), I(p)), I(0), m.i32.add(pos(), I(1))));
    const body: number[] = [
      m.f64.store(0, 8, ringAt(RB, kIx, () => I(p)), X()),
      m.if(m.i32.lt_s(kIx(), I(p - 1)), ret(NAN())),
      m.local.set(lSy, F(0)),
      m.local.set(lSxy, F(0)),
    ];
    const mid: number[] = [
      // |dd| < 1e-10 → na (≡ k_stderr ; dd const ⇒ l'if se folde, jamais vrai pour p ≥ 3 — même flot)
      m.if(m.f64.lt(m.f64.abs(ddE()), F(1e-10)), ret(NAN())),
      m.local.set(lSl, m.f64.div(m.f64.sub(m.f64.mul(F(p), sxy()), m.f64.mul(sxE(), sy())), ddE())),
      m.local.set(lIc, m.f64.div(m.f64.sub(sy(), m.f64.mul(sl(), sxE())), F(p))),
      m.local.set(lSse, F(0)),
    ];
    if (unroll) {
      body.push(posInit());
      for (let j = 0; j < p; j++) {
        body.push(m.local.set(lV, ldPos()));
        body.push(m.if(notFinite(v), ret(NAN())));
        body.push(m.local.set(lSy, m.f64.add(sy(), v())));
        body.push(m.local.set(lSxy, m.f64.add(sxy(), m.f64.mul(F(j), v())))); // convert_s(j) exact ⇒ F(j) mêmes octets
        if (j < p - 1) body.push(posInc());
      }
      body.push(...mid, posInit());
      for (let j = 0; j < p; j++) {
        body.push(m.local.set(lV, m.f64.sub(ldPos(), m.f64.add(ic(), m.f64.mul(sl(), F(j))))));
        body.push(m.local.set(lSse, m.f64.add(sse(), m.f64.mul(v(), v()))));
        if (j < p - 1) body.push(posInc());
      }
    } else {
      const lJ = newLocal(i32);
      const j = () => m.local.get(lJ, i32);
      body.push(m.local.set(lJ, I(0)), posInit());
      body.push(m.block(`${lbl}s1x`, [m.loop(`${lbl}s1l`, m.block(null, [
        m.br(`${lbl}s1x`, m.i32.ge_s(j(), I(p))),
        m.local.set(lV, ldPos()),
        m.if(notFinite(v), ret(NAN())),
        m.local.set(lSy, m.f64.add(sy(), v())),
        m.local.set(lSxy, m.f64.add(sxy(), m.f64.mul(m.f64.convert_s.i32(j()), v()))),
        m.local.set(lJ, m.i32.add(j(), I(1))),
        posInc(),
        m.br(`${lbl}s1l`),
      ]))]));
      body.push(...mid, m.local.set(lJ, I(0)), posInit());
      body.push(m.block(`${lbl}s2x`, [m.loop(`${lbl}s2l`, m.block(null, [
        m.br(`${lbl}s2x`, m.i32.ge_s(j(), I(p))),
        m.local.set(lV, m.f64.sub(ldPos(), m.f64.add(ic(), m.f64.mul(sl(), m.f64.convert_s.i32(j()))))),
        m.local.set(lSse, m.f64.add(sse(), m.f64.mul(v(), v()))),
        m.local.set(lJ, m.i32.add(j(), I(1))),
        posInc(),
        m.br(`${lbl}s2l`),
      ]))]));
    }
    body.push(ret(m.f64.sqrt(m.f64.div(sse(), m.f64.sub(F(p), F(2))))));
    return m.block(lbl, body);
  };

  // ── É3c : les déques monotones hilo/aroon — rings valeurs/index EN MÉMOIRE, scalaires
  //    tête/queue/naUntil hissés (base BS STATIQUE : sous-régions à la borne — i32 en
  //    cellules 8 octets, spill 4 octets). Le pattern original « copies de travail +
  //    persist » se transplante verbatim : les persists visent les locals hissées. ──
  const inlineHilo = (base: number, bnd: number, s: ParamSrc, isHi: number, xE: () => number, target: number): number => {
    // DÉQUE MONOTONE O(1) amorti, byte-id au scan remplacé (comparaisons pures) :
    // éviction le/ge ⇒ ties = DERNIÈRE occurrence (±0 compris) ; na FULL-WINDOW via
    // naUntil = dernier-non-fini + w (les non-finis n'entrent JAMAIS dans la déque) ;
    // EXPIRATION (index ≤ i−w) AVANT éviction/push ; warm-up i ≥ p−1. Tête/queue =
    // compteurs monotones i32, positions dérivées rem_u (cursorless).
    const BV = () => I(base), BI = () => I(base + bnd * 8);
    const c = hoistCells(base + 2 * bnd * 8, [{ off: 0, ty: 'i32' }, { off: 8, ty: 'i32' }, { off: 16, ty: 'i32' }]);
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const aP = newLocal(i32), aHI = newLocal(i32);
    const lHead = newLocal(i32), lTail = newLocal(i32), lV = newLocal(f64);
    const P = () => m.local.get(aP, i32), HI = () => m.local.get(aHI, i32), X = xE;
    const head = () => m.local.get(lHead, i32), tail = () => m.local.get(lTail, i32), v = () => m.local.get(lV, f64);
    return m.block(lbl, [
      m.local.set(aP, pPI(s)), m.local.set(aHI, I(isHi)),
      m.local.set(lHead, c.ldI(0)),
      m.local.set(lTail, c.ldI(8)),
      m.if(finite(X), m.block(null, [
        // expire : tête < queue ∧ dqi[tête mod p] ≤ i − p → tête++
        m.block(`${lbl}ex`, [m.loop(`${lbl}el`, m.block(null, [
          m.br(`${lbl}ex`, m.i32.ge_s(head(), tail())),
          m.br(`${lbl}ex`, m.i32.gt_s(m.i32.load(0, 4, ringAt(BI, head, P)), m.i32.sub(kIx(), P()))),
          m.local.set(lHead, m.i32.add(head(), I(1))),
          m.br(`${lbl}el`),
        ]))]),
        // évince : tête < queue ∧ (hi ? dqv[(queue−1) mod p] ≤ x : ≥ x) → queue−−
        m.block(`${lbl}vx`, [m.loop(`${lbl}vl`, m.block(null, [
          m.br(`${lbl}vx`, m.i32.ge_s(head(), tail())),
          m.local.set(lV, m.f64.load(0, 8, ringAt(BV, () => m.i32.sub(tail(), I(1)), P))),
          m.br(`${lbl}vx`, m.select(HI(), m.f64.gt(v(), X()), m.f64.lt(v(), X()))),
          m.local.set(lTail, m.i32.sub(tail(), I(1))),
          m.br(`${lbl}vl`),
        ]))]),
        // push (x, i) + persiste tête/queue (→ locals hissées)
        m.f64.store(0, 8, ringAt(BV, tail, P), X()),
        m.i32.store(0, 4, ringAt(BI, tail, P), kIx()),
        m.local.set(lTail, m.i32.add(tail(), I(1))),
        c.stI(0, head()),
        c.stI(8, tail()),
      ]), c.stI(16, m.i32.add(kIx(), P()))), // non-fini : naUntil = i + w
      m.if(m.i32.lt_s(kIx(), m.i32.sub(P(), I(1))), ret(NAN())), // warm-up
      m.if(m.i32.lt_s(kIx(), c.ldI(16)), ret(NAN())), // fenêtre trouée ⇒ na
      ret(m.f64.load(0, 8, ringAt(BV, head, P))), // front = extremum, DERNIÈRE occurrence
    ]);
  };
  const inlineAroon = (base: number, wB: number, s: ParamSrc, isHi: number, xE: () => number, target: number): number => {
    // MÊME déque monotone que hilo sur la fenêtre canon [i−p .. i] (w = p+1, 1re sortie
    // à i = p) ; le front porte (extremum, index absolu de DERNIÈRE occurrence) — l'âge
    // i − bestJ et la sortie f64 (100·(p − (i − bestJ))) / p sont ceux du scan remplacé.
    const BV = () => I(base), BI = () => I(base + wB * 8);
    const c = hoistCells(base + 2 * wB * 8, [{ off: 0, ty: 'i32' }, { off: 8, ty: 'i32' }, { off: 16, ty: 'i32' }]);
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const aP = newLocal(i32), aHI = newLocal(i32);
    const lHead = newLocal(i32), lTail = newLocal(i32), lV = newLocal(f64), lW = newLocal(i32);
    const P = () => m.local.get(aP, i32), HI = () => m.local.get(aHI, i32), X = xE;
    const head = () => m.local.get(lHead, i32), tail = () => m.local.get(lTail, i32), v = () => m.local.get(lV, f64);
    const W = () => m.local.get(lW, i32);
    return m.block(lbl, [
      m.local.set(aP, pPI(s)), m.local.set(aHI, I(isHi)),
      m.local.set(lW, m.i32.add(P(), I(1))), // w = period+1 (fenêtre ET taille des rings)
      m.local.set(lHead, c.ldI(0)),
      m.local.set(lTail, c.ldI(8)),
      m.if(finite(X), m.block(null, [
        m.block(`${lbl}ax`, [m.loop(`${lbl}al`, m.block(null, [
          m.br(`${lbl}ax`, m.i32.ge_s(head(), tail())),
          m.br(`${lbl}ax`, m.i32.gt_s(m.i32.load(0, 4, ringAt(BI, head, W)), m.i32.sub(kIx(), W()))),
          m.local.set(lHead, m.i32.add(head(), I(1))),
          m.br(`${lbl}al`),
        ]))]),
        m.block(`${lbl}bx`, [m.loop(`${lbl}bl`, m.block(null, [
          m.br(`${lbl}bx`, m.i32.ge_s(head(), tail())),
          m.local.set(lV, m.f64.load(0, 8, ringAt(BV, () => m.i32.sub(tail(), I(1)), W))),
          m.br(`${lbl}bx`, m.select(HI(), m.f64.gt(v(), X()), m.f64.lt(v(), X()))),
          m.local.set(lTail, m.i32.sub(tail(), I(1))),
          m.br(`${lbl}bl`),
        ]))]),
        m.f64.store(0, 8, ringAt(BV, tail, W), X()),
        m.i32.store(0, 4, ringAt(BI, tail, W), kIx()),
        m.local.set(lTail, m.i32.add(tail(), I(1))),
        c.stI(0, head()),
        c.stI(8, tail()),
      ]), c.stI(16, m.i32.add(kIx(), W()))), // non-fini : naUntil = i + w
      m.if(m.i32.lt_s(kIx(), P()), ret(NAN())), // 1re sortie à i = period
      m.if(m.i32.lt_s(kIx(), c.ldI(16)), ret(NAN())), // fenêtre trouée ⇒ na
      ret(m.f64.div(
        m.f64.mul(m.f64.const(100), m.f64.convert_s.i32(m.i32.sub(P(), m.i32.sub(kIx(), m.i32.load(0, 4, ringAt(BI, head, W)))))),
        m.f64.convert_s.i32(P()))),
    ]);
  };

  // ── É2b : les carries simples — corps VERBATIM des ex-k_mcginley/k_streak/k_cum/
  //    k_iirhalf/k_emadaptive/k_fisherv (mêmes arbres, cellules hissées, args par barre).
  const inlineMcginley = (base: number, s: ParamSrc, xE: () => number, target: number): number => {
    // cells: y@0 f64, run@8 i32, sum@16 f64 (patron k_ema). Seed = SMA des p premières
    // finies CONSÉCUTIVES ; puis y = y₁ + (x−y₁)/max(n·r⁴, 1e-15), r⁴ = sq(sq(x/y₁)).
    // Gates : !(x>0) → na carry ; candidate non-fini/≤0 → na carry. f64.max ≡ Math.max
    // (le cas NaN est mort).
    const c = hoistCells(base, [{ off: 0, ty: 'f64' }, { off: 8, ty: 'i32' }, { off: 16, ty: 'f64' }]);
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const aPI = newLocal(i32), aPF = newLocal(f64), aX = newLocal(f64);
    const lY = newLocal(f64), lR = newLocal(f64), lC = newLocal(f64);
    const PI = () => m.local.get(aPI, i32), PF = () => m.local.get(aPF, f64), X = () => m.local.get(aX, f64);
    const y = () => m.local.get(lY, f64), r = () => m.local.get(lR, f64), cand = () => m.local.get(lC, f64);
    return m.block(lbl, [
      m.local.set(aPI, pPI(s)), m.local.set(aPF, pPF(s)), m.local.set(aX, xE()),
      m.local.set(lY, c.ldF(0)),
      m.if(m.f64.ne(y(), y()),
        m.block(null, [ // seed : run de p finies CONSÉCUTIVES, somme chronologique / p
          m.if(notFinite(X), m.block(null, [
            c.stI(8, I(0)),
            c.stF(16, m.f64.const(0)),
            ret(NAN()),
          ])),
          c.stI(8, m.i32.add(c.ldI(8), I(1))),
          c.stF(16, m.f64.add(c.ldF(16), X())),
          m.if(m.i32.eq(c.ldI(8), PI()),
            m.block(null, [
              m.local.set(lY, m.f64.div(c.ldF(16), PF())),
              c.stF(0, y()),
              ret(y()),
            ])),
          ret(NAN()),
        ])),
      m.if(m.i32.eqz(m.f64.gt(X(), m.f64.const(0))), ret(NAN())), // !(x>0) : NaN/±0/négatif
      m.local.set(lR, m.f64.div(X(), y())),
      m.local.set(lR, m.f64.mul(r(), r())),
      m.local.set(lR, m.f64.mul(r(), r())), // r⁴ = sq(sq(ratio))
      m.local.set(lC, m.f64.add(y(), m.f64.div(m.f64.sub(X(), y()), m.f64.max(m.f64.mul(PF(), r()), m.f64.const(1e-15))))),
      m.if(m.i32.or(notFinite(cand), m.f64.le(cand(), m.f64.const(0))), ret(NAN())),
      c.stF(0, cand()),
      ret(cand()),
    ]);
  };
  const inlineStreak = (base: number, xE: () => number, target: number): number => {
    // cells: prev@0 f64 (CANON-init au reset), run@8 f64. Mirror natif LITTÉRAL :
    // x>prev / x<prev / else 0 (NaN-compare-false ⇒ 0) ; ÉMET TOUJOURS ; prev ← x TOUJOURS.
    const c = hoistCells(base, [{ off: 0, ty: 'f64' }, { off: 8, ty: 'f64' }]);
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const aX = newLocal(f64), lRun = newLocal(f64);
    const X = () => m.local.get(aX, f64), run = () => m.local.get(lRun, f64);
    return m.block(lbl, [
      m.local.set(aX, xE()),
      m.local.set(lRun, c.ldF(8)),
      m.if(m.f64.gt(X(), c.ldF(0)),
        m.local.set(lRun, m.select(m.f64.gt(run(), m.f64.const(0)), m.f64.add(run(), m.f64.const(1)), m.f64.const(1))),
        m.if(m.f64.lt(X(), c.ldF(0)),
          m.local.set(lRun, m.select(m.f64.lt(run(), m.f64.const(0)), m.f64.sub(run(), m.f64.const(1)), m.f64.const(-1))),
          m.local.set(lRun, m.f64.const(0)))),
      c.stF(8, run()),
      c.stF(0, X()),
      ret(run()),
    ]);
  };
  const inlineCum = (base: number, xE: () => number, target: number): number => {
    // cell: acc@0 — trou (na/±Inf) sauté, cumul conservé (A8)
    const c = hoistCells(base, [{ off: 0, ty: 'f64' }]);
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const aX = newLocal(f64);
    const X = () => m.local.get(aX, f64);
    return m.block(lbl, [
      m.local.set(aX, xE()),
      m.if(finite(X), c.stF(0, m.f64.add(c.ldF(0), X()))),
      ret(c.ldF(0)),
    ]);
  };
  const inlineFisherv = (base: number, xE: () => number, target: number): number => {
    // cell v@0 (zéro-init = carry 0 natif). v = 0.33·x + 0.67·v₁ puis clamp seuil
    // ±0.99 → ±0.999 DANS le feedback. Gate na → carry.
    const c = hoistCells(base, [{ off: 0, ty: 'f64' }]);
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const aX = newLocal(f64), lV = newLocal(f64);
    const X = () => m.local.get(aX, f64), v = () => m.local.get(lV, f64);
    return m.block(lbl, [
      m.local.set(aX, xE()),
      m.if(notFinite(X), ret(NAN())),
      m.local.set(lV, m.f64.add(m.f64.mul(m.f64.const(0.33), X()), m.f64.mul(m.f64.const(0.67), c.ldF(0)))),
      m.if(m.f64.gt(v(), m.f64.const(0.99)),
        m.local.set(lV, m.f64.const(0.999)),
        m.if(m.f64.lt(v(), m.f64.const(-0.99)),
          m.local.set(lV, m.f64.const(-0.999)))),
      c.stF(0, v()),
      ret(v()),
    ]);
  };
  const inlineIirhalf = (base: number, xE: () => number, target: number): number => {
    // y = 0.5·x + 0.5·y₁, cell y@0 zéro-init (carry 0 natif). Gate na → carry.
    const c = hoistCells(base, [{ off: 0, ty: 'f64' }]);
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const aX = newLocal(f64), lY = newLocal(f64);
    const X = () => m.local.get(aX, f64), y = () => m.local.get(lY, f64);
    return m.block(lbl, [
      m.local.set(aX, xE()),
      m.if(notFinite(X), ret(NAN())),
      m.local.set(lY, m.f64.add(m.f64.mul(m.f64.const(0.5), X()), m.f64.mul(m.f64.const(0.5), c.ldF(0)))),
      c.stF(0, y()),
      ret(y()),
    ]);
  };
  // ── É2c : les carries multi-scalaires — kdjs, kvf, supertrend, psar (corps VERBATIM).
  const inlineKdjs = (base: number, alE: () => number, omE: () => number, xE: () => number, target: number): number => {
    // cells: y@0 f64, init@8 i32 (flag lazy : le seed y=50 est posé au premier step, gaté
    // ou non — ≡ pk=50 natif dès bar0). Trou : carry conservé, sortie na.
    // y' = oneM·y + alpha·x (ordre natif (1−aK)·pk + aK·rsv).
    const c = hoistCells(base, [{ off: 0, ty: 'f64' }, { off: 8, ty: 'i32' }]);
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const aAL = newLocal(f64), aOM = newLocal(f64), aX = newLocal(f64), lY = newLocal(f64);
    const AL = () => m.local.get(aAL, f64), OM = () => m.local.get(aOM, f64), X = () => m.local.get(aX, f64), y = () => m.local.get(lY, f64);
    return m.block(lbl, [
      m.local.set(aAL, alE()), m.local.set(aOM, omE()), m.local.set(aX, xE()),
      m.if(m.i32.eqz(c.ldI(8)), m.block(null, [
        c.stF(0, m.f64.const(50)),
        c.stI(8, I(1)),
      ])),
      m.if(notFinite(X), ret(NAN())),
      m.local.set(lY, m.f64.add(m.f64.mul(OM(), c.ldF(0)), m.f64.mul(AL(), X()))),
      c.stF(0, y()),
      ret(y()),
    ]);
  };
  const inlineKvf = (base: number, hlcE: () => number, dmE: () => number, volE: () => number, target: number): number => {
    // cells: prevHlc@0, cm@8, prevDm@16, trend@24 (0 = non-seedé, zéro-init ✓). Mirror
    // natif : pré-graine/trous → 0 (jamais na) ; graine (cm=dm, trend=1) émet 0 ; vol NaN
    // → vf NaN stocké (état avance). cm==0 EXACT → temp=2.
    const c = hoistCells(base, [{ off: 0, ty: 'f64' }, { off: 8, ty: 'f64' }, { off: 16, ty: 'f64' }, { off: 24, ty: 'f64' }]);
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const aH = newLocal(f64), aD = newLocal(f64), aV = newLocal(f64);
    const lTr = newLocal(f64), lCm = newLocal(f64), lTmp = newLocal(f64);
    const HLC = () => m.local.get(aH, f64), DM = () => m.local.get(aD, f64), V = () => m.local.get(aV, f64);
    const tr = () => m.local.get(lTr, f64), cm = () => m.local.get(lCm, f64), tmp = () => m.local.get(lTmp, f64);
    return m.block(lbl, [
      m.local.set(aH, hlcE()), m.local.set(aD, dmE()), m.local.set(aV, volE()),
      m.if(m.i32.or(notFinite(HLC), notFinite(DM)), ret(m.f64.const(0))),
      m.if(m.f64.eq(c.ldF(24), m.f64.const(0)),
        m.block(null, [ // graine : cm=dm, prevDm=dm, prevHlc=hlc, trend=1 — émet 0
          c.stF(0, HLC()),
          c.stF(8, DM()),
          c.stF(16, DM()),
          c.stF(24, m.f64.const(1)),
          ret(m.f64.const(0)),
        ])),
      m.local.set(lTr, m.select(m.f64.gt(HLC(), c.ldF(0)), m.f64.const(1), m.f64.const(-1))),
      m.local.set(lCm, m.select(m.f64.eq(tr(), c.ldF(24)),
        m.f64.add(c.ldF(8), DM()),
        m.f64.add(c.ldF(16), DM()))),
      m.local.set(lTmp, m.select(m.f64.eq(cm(), m.f64.const(0)), m.f64.const(2),
        m.f64.abs(m.f64.mul(m.f64.const(2), m.f64.sub(m.f64.div(DM(), cm()), m.f64.const(1)))))),
      c.stF(8, cm()),
      c.stF(16, DM()),
      c.stF(24, tr()),
      c.stF(0, HLC()),
      ret(m.f64.mul(m.f64.mul(m.f64.mul(V(), tmp()), tr()), m.f64.const(100))),
    ]);
  };
  const inlineSupertrend = (base: number, upE: () => number, dnE: () => number, clE: () => number, target: number): { stmt: number; c: CellAcc } => {
    // cells: lastSt@0 f64, lastDir@8 f64, seeded@16 i32. Machine à état natif EXACTE.
    // Gate : une entrée non-finie → na SANS toucher l'état (carry). f64.max/min ≡
    // Math.max/min sur opérandes finis (±0 inclus). Le SITE relit lastDir APRÈS le corps
    // (dir masqué na) — il reçoit l'accesseur c pour viser la LOCAL hissée, jamais la
    // cellule mémoire (périmée pendant la plage).
    const c = hoistCells(base, [{ off: 0, ty: 'f64' }, { off: 8, ty: 'f64' }, { off: 16, ty: 'i32' }]);
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const aU = newLocal(f64), aD = newLocal(f64), aC = newLocal(f64);
    const lSt = newLocal(f64), lDir = newLocal(f64), lTmp = newLocal(f64);
    const U = () => m.local.get(aU, f64), D = () => m.local.get(aD, f64), C = () => m.local.get(aC, f64);
    const stv = () => m.local.get(lSt, f64), dirv = () => m.local.get(lDir, f64), tmp = () => m.local.get(lTmp, f64);
    const stmt = m.block(lbl, [
      m.local.set(aU, upE()), m.local.set(aD, dnE()), m.local.set(aC, clE()),
      m.if(m.i32.or(notFinite(U), m.i32.or(notFinite(D), notFinite(C))), ret(NAN())),
      m.if(m.i32.eqz(c.ldI(16)),
        m.block(null, [ // seed : close > dn ? (up, +1) : (dn, −1)
          m.if(m.f64.gt(C(), D()),
            m.block(null, [m.local.set(lSt, U()), m.local.set(lDir, m.f64.const(1))]),
            m.block(null, [m.local.set(lSt, D()), m.local.set(lDir, m.f64.const(-1))])),
          c.stI(16, I(1)),
        ]),
        m.if(m.f64.eq(c.ldF(8), m.f64.const(1)),
          m.block(null, [ // lastDir = 1 : newUp = max(up, lastSt) ; close < newUp → flip (dn, −1)
            m.local.set(lTmp, m.f64.max(U(), c.ldF(0))),
            m.if(m.f64.lt(C(), tmp()),
              m.block(null, [m.local.set(lSt, D()), m.local.set(lDir, m.f64.const(-1))]),
              m.block(null, [m.local.set(lSt, tmp()), m.local.set(lDir, m.f64.const(1))])),
          ]),
          m.block(null, [ // lastDir = −1 : newDn = min(dn, lastSt) ; close > newDn → flip (up, +1)
            m.local.set(lTmp, m.f64.min(D(), c.ldF(0))),
            m.if(m.f64.gt(C(), tmp()),
              m.block(null, [m.local.set(lSt, U()), m.local.set(lDir, m.f64.const(1))]),
              m.block(null, [m.local.set(lSt, tmp()), m.local.set(lDir, m.f64.const(-1))])),
          ]))),
      c.stF(0, stv()),
      c.stF(8, dirv()),
      ret(stv()),
    ]);
    return { stmt, c };
  };
  const inlinePsar = (base: number, stE: () => number, incE: () => number, mxE: () => number, hE: () => number, loE: () => number, target: number): number => {
    // cells (f64 ×8) : sar@0, ep@8, af@16, dir@24 (0 = non-seedé), h₁@32, l₁@40, h₂@48,
    // l₂@56 (sentinelle NaN tant que la 2ᵉ barre post-seed n'existe pas — clamp i−2 du
    // natif). Machine SAR de Wilder EXACTE, ordre byte littéral. Gate : entrée non-finie
    // → na SANS toucher l'état. f64.min/max ≡ Math.min/max.
    const c = hoistCells(base, [0, 8, 16, 24, 32, 40, 48, 56].map((off) => ({ off, ty: 'f64' as const })));
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const aST = newLocal(f64), aIN = newLocal(f64), aMX = newLocal(f64), aH = newLocal(f64), aL = newLocal(f64);
    const lSar = newLocal(f64), lEp = newLocal(f64), lAf = newLocal(f64);
    const STa = () => m.local.get(aST, f64), INC = () => m.local.get(aIN, f64), MX = () => m.local.get(aMX, f64);
    const H = () => m.local.get(aH, f64), Lo = () => m.local.get(aL, f64);
    const sar = () => m.local.get(lSar, f64), ep = () => m.local.get(lEp, f64), af = () => m.local.get(lAf, f64);
    return m.block(lbl, [
      m.local.set(aST, stE()), m.local.set(aIN, incE()), m.local.set(aMX, mxE()), m.local.set(aH, hE()), m.local.set(aL, loE()),
      m.if(m.i32.or(notFinite(H), notFinite(Lo)), ret(NAN())),
      m.if(m.f64.eq(c.ldF(24), m.f64.const(0)),
        m.block(null, [ // seed (1ʳᵉ barre valide) : sar=low, ep=high, af=start, LONG — sortie SANS accélération
          c.stF(0, Lo()),
          c.stF(8, H()),
          c.stF(16, STa()),
          c.stF(24, m.f64.const(1)),
          c.stF(32, H()),   // h₁
          c.stF(40, Lo()),  // l₁
          c.stF(48, NAN()), // h₂ : sentinelle — clamp i−2 pas encore actif
          c.stF(56, NAN()), // l₂
          ret(Lo()),
        ])),
      // barre post-seed : sar = sar + af·(ep − sar) (ordre natif littéral), clamps, flip/extrême
      m.local.set(lSar, c.ldF(0)),
      m.local.set(lEp, c.ldF(8)),
      m.local.set(lAf, c.ldF(16)),
      m.local.set(lSar, m.f64.add(sar(), m.f64.mul(af(), m.f64.sub(ep(), sar())))),
      m.if(m.f64.eq(c.ldF(24), m.f64.const(1)),
        m.block(null, [ // LONG : clamp l₁ (+ l₂ si posée) ; flip si sar > low, sinon extrême high
          m.local.set(lSar, m.f64.min(sar(), c.ldF(40))),
          m.if(m.f64.eq(c.ldF(56), c.ldF(56)),
            m.local.set(lSar, m.f64.min(sar(), c.ldF(56)))),
          m.if(m.f64.gt(sar(), Lo()),
            m.block(null, [ // flip → SHORT : sar = l'ANCIEN ep, ep = low, af = start
              m.local.set(lSar, ep()),
              m.local.set(lEp, Lo()),
              m.local.set(lAf, STa()),
              c.stF(24, m.f64.const(-1)),
            ]),
            m.if(m.f64.gt(H(), ep()),
              m.block(null, [ // nouvel extrême : ep = high, af = min(af + inc, max)
                m.local.set(lEp, H()),
                m.local.set(lAf, m.f64.min(m.f64.add(af(), INC()), MX())),
              ]))),
        ]),
        m.block(null, [ // SHORT — miroir : clamp h₁ (+ h₂ si posée) ; flip si sar < high, sinon extrême low
          m.local.set(lSar, m.f64.max(sar(), c.ldF(32))),
          m.if(m.f64.eq(c.ldF(48), c.ldF(48)),
            m.local.set(lSar, m.f64.max(sar(), c.ldF(48)))),
          m.if(m.f64.lt(sar(), H()),
            m.block(null, [ // flip → LONG : sar = l'ANCIEN ep, ep = high, af = start
              m.local.set(lSar, ep()),
              m.local.set(lEp, H()),
              m.local.set(lAf, STa()),
              c.stF(24, m.f64.const(1)),
            ]),
            m.if(m.f64.lt(Lo(), ep()),
              m.block(null, [
                m.local.set(lEp, Lo()),
                m.local.set(lAf, m.f64.min(m.f64.add(af(), INC()), MX())),
              ]))),
        ])),
      // shift h₂←h₁, l₂←l₁, h₁←high, l₁←low puis persistance sar/ep/af
      c.stF(48, c.ldF(32)),
      c.stF(56, c.ldF(40)),
      c.stF(32, H()),
      c.stF(40, Lo()),
      c.stF(0, sar()),
      c.stF(8, ep()),
      c.stF(16, af()),
      ret(sar()),
    ]);
  };
  const inlineEmadaptive = (base: number, xE: () => number, alE: () => number, target: number): number => {
    // cells: y@0 f64, seeded@8 i32 (zéro-init). Seed au premier x FINI, alpha IGNORÉ au
    // seed (kama : α est na à la barre de seed p−1 par construction). Seedé : x na OU
    // alpha na → na SANS toucher l'état (carry) ; y = y₁ + α·(x−y₁) littéral.
    const c = hoistCells(base, [{ off: 0, ty: 'f64' }, { off: 8, ty: 'i32' }]);
    const lbl = `ik${inlineSeq++}`;
    const ret = (v: number) => m.block(null, [m.local.set(target, v), m.br(lbl)]);
    const aX = newLocal(f64), aAL = newLocal(f64), lY = newLocal(f64);
    const X = () => m.local.get(aX, f64), AL = () => m.local.get(aAL, f64), y = () => m.local.get(lY, f64);
    return m.block(lbl, [
      m.local.set(aX, xE()), m.local.set(aAL, alE()),
      m.if(notFinite(X), ret(NAN())),
      m.if(m.i32.eqz(c.ldI(8)),
        m.block(null, [
          c.stF(0, X()),
          c.stI(8, I(1)),
          ret(X()),
        ])),
      m.if(notFinite(AL), ret(NAN())),
      m.local.set(lY, c.ldF(0)),
      m.local.set(lY, m.f64.add(y(), m.f64.mul(AL(), m.f64.sub(X(), y())))),
      c.stF(0, y()),
      ret(y()),
    ]);
  };

  // ── colonnes UTILISÉES (O4b É1) : dérivées des nœuds src du MÊME dag que l'émission
  //    itère — l'ensemble est EXACTEMENT {colonnes consommées par le corps} (les seuls
  //    lecteurs de P_T..P_V sont les cas 'src' ci-dessous ; un dag O0 non-DCE sur-couvre
  //    sans jamais sous-couvrir). Colonnes jamais chargées ni déposées au scratch :
  //    récupère la taxe six-params mesurée (0.54–0.57 ns/barre) sur les scripts étroits. ──
  const usedCols = new Set<number>(); // 0..5 = time..volume ; 6+6k+f = colonnes d'actif k (T2)
  const ASSET_FIELD_ORDER = ['time', 'open', 'high', 'low', 'close', 'volume'];
  const assetColIdx = (name: string): number => {
    const cut = name.lastIndexOf(':');
    const key = name.slice(6, cut), field = name.slice(cut + 1);
    return 6 + 6 * res.assetKeys.indexOf(key) + ASSET_FIELD_ORDER.indexOf(field);
  };
  for (const node of dag.nodes) {
    if (node.o.op !== 'src') continue;
    const nm = node.o.name;
    if (nm.startsWith('asset:')) { usedCols.add(assetColIdx(nm)); continue; }
    if (nm === 'time') usedCols.add(0);
    else if (nm === 'open') usedCols.add(1);
    else if (nm === 'high') usedCols.add(2);
    else if (nm === 'low') usedCols.add(3);
    else if (nm === 'close') usedCols.add(4);
    else if (nm === 'volume') usedCols.add(5);
    else if (nm === 'hl2') { usedCols.add(2); usedCols.add(3); }
    else if (nm === 'hlc3') { usedCols.add(2); usedCols.add(3); usedCols.add(4); }
    else if (nm === 'ohlc4') { usedCols.add(1); usedCols.add(2); usedCols.add(3); usedCols.add(4); }
    // 'bar.i' : aucune colonne
  }

  for (const c of usedCols) if (c >= 6) ensureAssetLocals(c); // T2 : locals des colonnes d'actif
  const iGet = () => m.local.get(P_I, i32);
  // @clock : index de FLUX des émetteurs kernel — iGet (barre absolue) en chart-domaine,
  // substitué au compteur d'unités j pendant l'émission d'un nœud gated (gkernel).
  let kIx: () => number = iGet;
  // É4 : un nœud hissé se lit dans SA local dédiée (le slot A13 n'est jamais écrit)
  const L = (id: number) => m.local.get(hoistedNodeLocal.get(id) ?? locOf(id), f64);
  const dep = (node: DagNode, k: number) => L(node.deps[k]);
  const canonAt = (addr: () => number, val: () => number) =>
    m.if(m.f64.eq(val(), val()),
      m.f64.store(0, 8, addr(), val()),
      m.i64.store(0, 8, addr(), m.i64.const(CANON_BITS)));

  // ── P2.11 : fusion cmp → consommateur-de-vérité ────────────────────────────
  // Un cmp consommé COMME CONDITION (cond de select, opérande de logic, opérande de
  // not) émet ses 2 tests dans des locals i32 DÉDIÉES (condNa = x≠x|y≠y, condRaw =
  // prédicat brut), posées À SON site d'émission (ses deps y sont lus dans le contrat
  // du plan A13 — AUCUNE extension de vivacité, le pool de slots f64 est intouché ;
  // leçon du 1er jet : relire L(dep) au site consommateur lisait un slot RECYCLÉ).
  // Son tri-state f64 se construit SUR ces locals (mêmes tests, une seule évaluation) ;
  // les consommateurs-condition les lisent au lieu de décoder le f64 (c≠c puis c≠0).
  // Multi-consommateurs : tous lisent les mêmes locals (calcul UNIQUE — le « duplicate
  // rawcmp » du catalogue est sans objet). Sinks/consommateurs par-VALEUR : le f64
  // reste émis, binaryen le DCE quand il meurt. Cmp bar-invariant (É4) : les sets
  // partent au préambule avec lui, les locals persistent — fusion valable aussi.
  // Table de cas FERMÉE (les 2 formes évaluent les 2 bras — selects stricts purs) :
  // x|y NaN ⇒ NaN canon dans les 2 formes ; sinon raw vrai ⇒ branche vraie, faux ⇒
  // fausse — bits identiques. La priorité de Kleene est PRÉSERVÉE par construction :
  // la fusion s'applique à l'OPÉRANDE cmp (tx/ty), jamais à la combinaison and/or.
  // rawPred = LA table d'opérateurs, partagée avec le case 'cmp' (zéro dérive).
  const rawPred = (op: '<' | '>' | '<=' | '>=' | '==' | '!=', x: () => number, y: () => number) =>
    op === '<' ? m.f64.lt(x(), y()) : op === '>' ? m.f64.gt(x(), y()) :
    op === '<=' ? m.f64.le(x(), y()) : op === '>=' ? m.f64.ge(x(), y()) :
    op === '==' ? m.f64.eq(x(), y()) : m.f64.ne(x(), y());
  // pré-scan : les cmps consommés comme condition (les formes NON concernées restent
  // émises À L'IDENTIQUE — surface de diff minimale, `_disableCmpFusion` = TEST-ONLY)
  const condCmpIds = new Set<number>();
  if (!opts?._disableCmpFusion) {
    const mark = (id: number) => { if (dag.nodes[id].o.op === 'cmp') condCmpIds.add(id); };
    for (const n of dag.nodes) {
      if (n.o.op === 'select' || n.o.op === 'not') mark(n.deps[0]);
      else if (n.o.op === 'logic') { mark(n.deps[0]); mark(n.deps[1]); }
    }
  }
  const cmpCond = new Map<number, { na: number; raw: number }>(); // cmpId → locals i32 posées
  // fusedReads : combien de SITES CONSOMMATEURS lisent réellement les locals fusées. Distinct
  // de cmpCond.size (= combien de cmps les POSENT) : le compteur d'ÉMISSION ne peut pas voir
  // une régression de LECTURE (scellage A-F1 : `fusedCond(node.deps[k])` → `fusedCond(node.id)`
  // dans la jambe logic ⇒ le consommateur retombe sur le décode générique, le module grossit
  // de +9..+12 %, les VALEURS ne bougent pas, et cmpCond.size continue d'annoncer la fusion).
  // Les deux compteurs ÉPINGLENT LES DEUX CÔTÉS : qui pose, et qui lit.
  // fusedReads est incrémenté AU POINT D'ENGAGEMENT (dans chaque branche `if (f)`), JAMAIS
  // dans ce lookup : un compteur qui tique à la DEMANDE ment dès qu'un consommateur demande
  // les locals puis émet quand même le décode générique (scellage A-F1 du round 1 : mutant
  // `if (f)` → `if (f && res.mode === 'runtime')` — la voie CONST, la voie servie PRIMAIRE,
  // perdait TOUTE sa fusion pendant que le compteur certifiait « 1 site lit »).
  let fusedReads = 0;
  const fusedCond = (id: number) => cmpCond.get(id) ?? null;

  /** corps d'émission d'un nœud KERNEL (chart-domaine) — RÉUTILISÉ par gkernel (@clock)
   * sur une VUE deps-sans-gate, kIx substitué au compteur d'unités j, corps gardé par le
   * commit. `set` = écrire la valeur du nœud dans sa local A13 (celle du site d'appel). */
  const emitKernelNode = (node: DagNode, set: (e: number) => void): void => {
    const o = node.o as { op: 'kernel'; id: string; field: string | null };
        const id = o.id;
        const base = layout.stateBase.get(node.id) as number;
        const S = srcsOf(node.id);              // sources de params (const folées | knobs mémoire)
        const bnd = res.params.get(node.id) as number[]; // BORNES : offsets de sous-régions (layout)
        const pMult = (s: ParamSrc) => (s.kind === 'const' ? m.f64.const(s.v) : pValF(s.cell)); // mult : valeur, pas période
        const x = () => dep(node, 0);
        // É2a : ema/smma inlinés par nœud, cellules hissées (corps verbatim, résultat
        // directement dans la local A13 du nœud — l'ancien set(m.call(…)))
        if (id === 'ema') stepStmts.push(inlineEmaLike('ema', base, S[0], x, locOf(node.id)));
        else if (id === 'smma') stepStmts.push(inlineEmaLike('smma', base, S[0], x, locOf(node.id))); // Wilder

        else if (id === 'sma') {
          stepStmts.push(inlineSlide(base, S[0], x, TA)); // É3a
          const s = () => m.local.get(TA, f64);
          set(m.select(m.f64.ne(s(), s()), NAN(), m.f64.div(s(), pPF(S[0]))));
        } else if (id === 'sum') stepStmts.push(inlineSlide(base, S[0], x, locOf(node.id))); // É3a
        else if (id === 'wma') {
          // É-U : p const → inline au site (déroulé si ≤ U_MAX + budget, sinon boucle const)
          if (S[0].kind === 'const') stepStmts.push(inlineScanWma(base, S[0].v, x, locOf(node.id), tryUnroll('wma', S[0].v)));
          else set(m.call('k_wma', [I(base), kIx(), pPI(S[0]), pPF(S[0]), pDenom(S[0]), x()], f64));
        } else if (id === 'cci') {
          if (S[0].kind === 'const') stepStmts.push(inlineScanCci(base, S[0].v, x, locOf(node.id), tryUnroll('cci', S[0].v))); // É-U
          else set(m.call('k_cci', [I(base), kIx(), pPI(S[0]), pPF(S[0]), x()], f64)); // fenêtré : base, i, pI, pF, x
        } else if (id === 'rsi') {
          stepStmts.push(inlineRsi(base, S[0], x, locOf(node.id))); // É3b
        } else if (id === 'stdev') stepStmts.push(inlineStdev(base, S[0], x, locOf(node.id))); // É3a
        else if (id === 'highest' || id === 'lowest') {
          // déque : sous-régions à la BORNE — valeurs @base, index @base+bnd·8,
          // scalaires (tête/queue/naUntil) @base+2·bnd·8, HISSÉS (É3c)
          stepStmts.push(inlineHilo(base, bnd[0], S[0], id === 'highest' ? 1 : 0, x, locOf(node.id))); // É3c
        } else if (id === 'aroonup' || id === 'aroondown') {
          const wB = bnd[0] + 1; // rings à la BORNE = period_max + 1 (fenêtre canon)
          stepStmts.push(inlineAroon(base, wB, S[0], id === 'aroonup' ? 1 : 0, x, locOf(node.id))); // É3c
        } else if (id === 'kdjs') {
          // alpha = 1/p, oneM = 1 − 1/p — dérivés du param f64 AU SITE (≡ interp `const a = 1/period`)
          const inv = () => m.f64.div(m.f64.const(1), pPF(S[0]));
          stepStmts.push(inlineKdjs(base, inv, () => m.f64.sub(m.f64.const(1), inv()), x, locOf(node.id))); // É2c
        } else if (id === 'change') set(m.call('k_change', [I(base), kIx(), pPI(S[0]), x()], f64));
        else if (id === 'cum') stepStmts.push(inlineCum(base, x, locOf(node.id))); // É2b
        else if (id === 'supertrend') {
          // E1 : 3 deps par-barre (up, dn, close) — dep(node, k) est déjà général (les bin lisent 2 deps).
          const [se1] = extraOf.get(node.id) as [number, number];
          const st = inlineSupertrend(base, () => dep(node, 0), () => dep(node, 1), () => dep(node, 2), TA); // É2c
          stepStmts.push(st.stmt);
          const stv = () => m.local.get(TA, f64);
          set(stv()); // st = le nœud nu
          // dir : lastDir APRÈS le corps == le dir émis ; masqué na quand st est na — lu de
          // la LOCAL HISSÉE (st.c), jamais de la cellule mémoire (périmée pendant la plage É2c)
          stepStmts.push(m.local.set(se1, m.select(m.f64.ne(stv(), stv()), NAN(), st.c.ldF(8))));
        }
        else if (id === 'psar') {
          // E1 : 2 deps par-barre (high, low) + 3 scalaires au site (const foldés | knobs, pMult
          // = valeur brute — jamais clampée période). Ordre : start, inc, max, high, low (le call).
          stepStmts.push(inlinePsar(base, () => pMult(S[0]), () => pMult(S[1]), () => pMult(S[2]), () => dep(node, 0), () => dep(node, 1), locOf(node.id))); // É2c
        }
        else if (id === 'alma' || id === 'hammingMa') {
          // E2 : les poids sont DÉJÀ en mémoire (reset) — sous-régions à la BORNE
          // (statiques), wSum hissé read-only. Corps inliné É3b.
          stepStmts.push(inlineWinw(base, bnd[0], S[0], x, locOf(node.id))); // É3b
        }
        else if (id === 'emadaptive') {
          // E1 : 2 deps par-barre (x, alpha) — zéro param (le shell kama compose sc en amont).
          stepStmts.push(inlineEmadaptive(base, () => dep(node, 0), () => dep(node, 1), locOf(node.id))); // É2b
        }
        else if (id === 'mcginleyDynamic') {
          stepStmts.push(inlineMcginley(base, S[0], x, locOf(node.id))); // É2b
        }
        else if (id === 'fisherv') stepStmts.push(inlineFisherv(base, x, locOf(node.id))); // É2b
        else if (id === 'iirhalf') stepStmts.push(inlineIirhalf(base, x, locOf(node.id))); // É2b
        else if (id === 'streak') stepStmts.push(inlineStreak(base, x, locOf(node.id))); // É2b
        else if (id === 'kvf') stepStmts.push(inlineKvf(base, () => dep(node, 0), () => dep(node, 1), () => dep(node, 2), locOf(node.id))); // É2c
        else if (id === 'stderr') {
          // sx = (p·(p−1))/2 ; sx2 = ((p·(p−1))·(2p−1))/6 ; dd = p·sx2 − sx·sx — ordre natif
          // littéral, dérivés de pF au SITE (const-foldés si p const). É4 : sx et dd sont
          // MÉMOÏSÉS par cellule en mode knob (une fois par plage) ; sx2 n'existe qu'À
          // L'INTÉRIEUR de dd (l'ancien argument sx2 de k_stderr était MORT — jamais lu,
          // retiré au fix revue A3 ; le catalogue nommait sx/sx2/dd d'après l'ancien
          // prototype à 8 params).
          const pf = () => pPF(S[0]);
          const sxRaw = () => m.f64.div(m.f64.mul(pf(), m.f64.sub(pf(), m.f64.const(1))), m.f64.const(2));
          const sx2Raw = () => m.f64.div(m.f64.mul(m.f64.mul(pf(), m.f64.sub(pf(), m.f64.const(1))), m.f64.sub(m.f64.mul(m.f64.const(2), pf()), m.f64.const(1))), m.f64.const(6));
          const ddRaw = () => m.f64.sub(m.f64.mul(pf(), sx2Raw()), m.f64.mul(sxRaw(), sxRaw()));
          const sK = S[0];
          if (sK.kind === 'const') {
            // É-U : inline au site — sxRaw/ddRaw sont des exprs de consts (pf const),
            // binaryen les folde aux MÊMES valeurs que la voie mémoïsée knob.
            stepStmts.push(inlineScanStderr(base, sK.v, x, locOf(node.id), sxRaw, ddRaw, tryUnroll('stderr', sK.v)));
          } else {
            const sxE = () => pMemoHook(`sx:${sK.cell}`, f64, sxRaw);
            const ddE = () => pMemoHook(`dd:${sK.cell}`, f64, ddRaw);
            set(m.call('k_stderr', [I(base), kIx(), pPI(S[0]), pf(), sxE(), ddE(), x()], f64));
          }
        }
        else if (id === 'percentrank') set(m.call('k_percentrank', [I(base), kIx(), pPI(S[0]), pPF(S[0]), x()], f64));
        else if (id === 'macd') {
          const [e1, e2] = extraOf.get(node.id) as [number, number];
          const a = () => m.local.get(TA, f64), b = () => m.local.get(TB, f64);
          // É2a : les 3 ema du macd inlinés (sous-états à base/base+24/base+48, 9 cellules
          // hissées pour le nœud) — résultats dans TA/TB/TA comme les anciens calls
          stepStmts.push(inlineEmaLike('ema', base, S[0], x, TA));
          stepStmts.push(inlineEmaLike('ema', base + 24, S[1], x, TB));
          // POLITIQUE f64 CANONIQUE : ligne (ema_fast−ema_slow), signal (ema de la ligne), hist
          // (ligne−signal) en f64 PUR — quantization au sink SEUL, comme bollinger ; ≡ l'interp
          // (aucun fround d'étage). Écart ~6e-8 au natif BY DESIGN (project_flux_precision_policy).
          set(m.select(m.i32.or(m.f64.ne(a(), a()), m.f64.ne(b(), b())), NAN(),
            m.f64.sub(a(), b())));
          const line = () => L(node.id);
          stepStmts.push(inlineEmaLike('ema', base + 48, S[2], line, TA));
          stepStmts.push(m.local.set(e1, m.select(m.f64.ne(a(), a()), NAN(), a())));
          const sg = () => m.local.get(e1, f64);
          stepStmts.push(m.local.set(e2, m.select(m.i32.or(m.f64.ne(line(), line()), m.f64.ne(sg(), sg())), NAN(),
            m.f64.sub(line(), sg()))));
        } else { // bollinger — corps FUSIONNÉ inliné É3a ; composition f64 PURE (le natif ne stage pas)
          const [e1, e2] = extraOf.get(node.id) as [number, number];
          // s = le sum plain (contrat de l'ancien k_slide : NaN ⟺ warm-up | fin<p)
          const bl = inlineBoll(base, S[0], x, TA); // É3a — expose l'accesseur des cellules hissées
          stepStmts.push(bl.stmt);
          const s0 = () => m.local.get(TA, f64);
          // sd dérivé des cellules Sd@p+2 / Q@p+3 (vv → clamp<0 → sqrt : les ops de l'ancien
          // k_stdev dans le même ordre), gaté sur s (l'ancien stdev rendait NaN sous les
          // MÊMES gardes) — un vv = Inf−Inf → sd NaN avec s FINI reste possible (overflow) :
          // middle ne se gate JAMAIS sur sd. ⚠ TB posé AVANT que TA devienne middle (s0 = TA).
          // Les cellules MÉMOIRE Sd/Q sont PÉRIMÉES pendant la plage (classe M-O) — on lit
          // les LOCALS HISSÉES via bl.c (Sd@So+16, Q@So+24), jamais load(base + (pPI+k)·8).
          const vvE = () => m.f64.sub(bl.c.ldF(24), m.f64.div(m.f64.mul(bl.c.ldF(16), bl.c.ldF(16)), pPF(S[0])));
          stepStmts.push(m.local.set(TB, m.select(m.f64.ne(s0(), s0()), NAN(),
            m.f64.sqrt(m.f64.div(m.select(m.f64.lt(vvE(), m.f64.const(0)), m.f64.const(0), vvE()), pPF(S[0]))))));
          const sd = () => m.local.get(TB, f64);
          stepStmts.push(m.local.set(TA, m.select(m.f64.ne(s0(), s0()), NAN(), m.f64.div(s0(), pPF(S[0]))))); // middle = s/p — VERBATIM l'ancien
          const b = () => m.local.get(TA, f64);
          set(b()); // middle = le nœud nu
          const gu = () => m.i32.or(m.f64.ne(b(), b()), m.f64.ne(sd(), sd()));
          stepStmts.push(m.local.set(e1, m.select(gu(), NAN(), m.f64.add(b(), m.f64.mul(pMult(S[1]), sd())))));
          stepStmts.push(m.local.set(e2, m.select(gu(), NAN(), m.f64.sub(b(), m.f64.mul(pMult(S[1]), sd())))));
        }
  };

  const stepStmts: number[] = [];
  hoistParams = true; // É4 : memo ACTIF pendant l'émission du corps (désactivé après l'assemblage)
  // PHASE-FINALE R6 : borne d'imbrication post-O3. simplify-locals (pipeline épinglé) coud
  // les local.set mono-usage en UNE expression imbriquée — une chaîne de ~800 selects
  // (loop-until T1 à gate CSE : 2 nœuds/itér, SOUS MAX_NODES) débordait la pile de
  // l'écrivain binaire récursif de binaryen (RangeError non-contrôlé, wasm+pack morts
  // quand batch/live calculent — falsifiait « 4-args protégée » du flag N2). Tous les
  // CHAIN_SPILL_DEPTH nœuds de profondeur de chaîne, le slot fait un aller-retour par
  // chainCell (f64.store/load bit-préservant, INERTE — cellule de scratch zéroée en
  // épilogue) : un load ne se coud pas à travers le store suivant à la même adresse ⇒
  // profondeur bornée par construction. Chaînes < seuil (tout le corpus) : 0 barrière,
  // artefact byte-identique.
  const CHAIN_SPILL_DEPTH = 64;
  const chainDepth = new Int32Array(dag.nodes.length);
  // R7 (F2) : vrai dès qu'une barrière est ÉMISE (main-dag OU corps de scan) — l'épilogue
  // de stepRange re-zéroe alors chainCell pour TOUT appelant (run/warmupRange/advance) :
  // sans cela, run() laissait le dernier spill SALE quand advance() laissait 0 — snapshots
  // divergents entre les deux entrées pour la MÊME séquence de barres (parité memcmp
  // run ≡ advance des verrous L4/L5). Conditionnel : un module sans barrière garde ses
  // octets EXACTS (goldens pack inchangés).
  let chainBarrierUsed = false;
  for (const node of dag.nodes) {
    const o = node.o;
    // É4 : un nœud invariant émet dans le PRÉAMBULE (invariantStmts), cible = local dédiée
    const isInv = invariantIds.has(node.id);
    if (isInv) hoistedNodeLocal.set(node.id, newLocal(f64));
    const out = isInv ? invariantStmts : stepStmts;
    // R8 (F1) : la barrière vaut AUSSI pour les nœuds bar-INVARIANTS — le préambule
    // (invariantStmts, splicé dans stepRange AVANT la boucle) est une séquence de local.set
    // mono-usage comme les autres : en mode pack/RUNTIME (input = knob NON-foldé), une
    // chaîne pure-paramètre ≥ ~2295 nœuds débordait l'écrivain binaryen sur le SEUL chemin
    // de déploiement (éditeur/const/merged foldent, batch/live corrects — surprise au
    // déploiement). L'exclusion isInv du R6 raisonnait sur la couture cross-frontière de
    // bloc, pas sur la couture INTERNE au préambule. L'épilogue F2 couvre la cellule
    // (invariantStmts ⊂ stepRange).
    {
      let cd = 0;
      for (const d of node.deps) { const v = chainDepth[d]; if (v > cd) cd = v; }
      chainDepth[node.id] = cd + 1;
    }
    const set = (e: number) => {
      const tgt = isInv ? (hoistedNodeLocal.get(node.id) as number) : locOf(node.id);
      out.push(m.local.set(tgt, e));
      if (chainDepth[node.id] >= CHAIN_SPILL_DEPTH) {
        chainBarrierUsed = true;
        out.push(m.f64.store(0, 8, I(layout.chainCell), m.local.get(tgt, f64)));
        out.push(m.local.set(tgt, m.f64.load(0, 8, I(layout.chainCell))));
        chainDepth[node.id] = 0;
      }
    };
    switch (o.op) {
      case 'src': {
        const nm = o.name;
        if (nm === 'bar.i') { set(m.f64.convert_s.i32(iGet())); break; }
        if (nm.startsWith('asset:')) { set(m.local.get(assetValLocal.get(assetColIdx(nm)) as number, f64)); break; }
        const g = (p: number) => m.local.get(p, f64);
        if (nm === 'close') set(g(P_C));
        else if (nm === 'open') set(g(P_O));
        else if (nm === 'high') set(g(P_H));
        else if (nm === 'low') set(g(P_L));
        else if (nm === 'volume') set(g(P_V));
        else if (nm === 'time') set(g(P_T));
        // hl2/ohlc4 : ÷2/÷4 → ×0.5/×0.25 (Q4/P2.2, même preuve que div-pow2 : ±2^k et
        // son inverse exacts ⇒ un seul et même arrondi, bits identiques ∀x — l'interp
        // GARDE la division, valeurs bit-égales par la preuve). hlc3 (÷3) INTOUCHABLE :
        // 1/3 inexact = double arrondi = illégal.
        else if (nm === 'hl2') set(m.f64.mul(m.f64.add(g(P_H), g(P_L)), m.f64.const(0.5)));
        else if (nm === 'hlc3') set(m.f64.div(m.f64.add(m.f64.add(g(P_H), g(P_L)), g(P_C)), m.f64.const(3)));
        else set(m.f64.mul(m.f64.add(m.f64.add(m.f64.add(g(P_O), g(P_H)), g(P_L)), g(P_C)), m.f64.const(0.25))); // ohlc4
        break;
      }
      case 'const': {
        set(F(res.constOf.get(node.id) as number));
        break;
      }
      case 'input': {
        // const : folé (constOf) ; runtime : la valeur CLAMPÉE lo/hi du bloc de params (reset)
        if (res.mode === 'runtime') set(pValF(knobCellOf.get(node.id) as number));
        else set(F(res.constOf.get(node.id) as number));
        break;
      }
      case 'bin': {
        const x = () => dep(node, 0), y = () => dep(node, 1);
        if (o.o === '+') set(m.f64.add(x(), y()));
        else if (o.o === '-') set(m.f64.sub(x(), y()));
        else if (o.o === '*') set(m.f64.mul(x(), y()));
        else if (o.o === '/') set(m.f64.div(x(), y()));
        else set(m.call('det_fmod', [x(), y()], f64)); // % : fmod IEEE-exact, libm AS liée direct (P2.1)
        break;
      }
      case 'neg': set(m.f64.neg(dep(node, 0))); break;
      case 'not': {
        const f = fusedCond(node.deps[0]);
        if (f) { // P2.11 : bras INVERSÉS (not) — raw vrai ⇒ 0, faux ⇒ 1 ; NaN ⇒ NaN
          fusedReads++; // ENGAGEMENT : on émet vraiment la lecture des locals
          set(m.select(m.local.get(f.na, i32), NAN(),
            m.select(m.local.get(f.raw, i32), m.f64.const(0), m.f64.const(1))));
          break;
        }
        const x = () => dep(node, 0);
        set(m.select(m.f64.ne(x(), x()), NAN(), m.select(m.f64.eq(x(), m.f64.const(0)), m.f64.const(1), m.f64.const(0))));
        break;
      }
      case 'cmp': {
        const x = () => dep(node, 0), y = () => dep(node, 1);
        if (condCmpIds.has(node.id)) { // P2.11 : tests → locals i32 dédiées, tri-state DESSUS
          const na = newLocal(i32), raw = newLocal(i32);
          out.push(m.local.set(na, m.i32.or(m.f64.ne(x(), x()), m.f64.ne(y(), y()))));
          out.push(m.local.set(raw, rawPred(o.o, x, y)));
          cmpCond.set(node.id, { na, raw });
          set(m.select(m.local.get(na, i32), NAN(),
            m.select(m.local.get(raw, i32), m.f64.const(1), m.f64.const(0))));
          break;
        }
        set(m.select(m.i32.or(m.f64.ne(x(), x()), m.f64.ne(y(), y())), NAN(),
          m.select(rawPred(o.o, x, y), m.f64.const(1), m.f64.const(0))));
        break;
      }
      case 'cross': {
        // É2d : les 2 cellules (paire précédente, CANON-init au reset) sont HISSÉES —
        // le corps était déjà inline ; TA/TB gardent les copies AVANT-écriture (lecture
        // read-before-write préservée : les c.stF viennent après les lectures).
        const base = layout.stateBase.get(node.id) as number;
        const c = hoistCells(base, [{ off: 0, ty: 'f64' }, { off: 8, ty: 'f64' }]);
        const x = () => dep(node, 0), y = () => dep(node, 1);
        const pa = () => m.local.get(TA, f64), pb = () => m.local.get(TB, f64);
        stepStmts.push(m.local.set(TA, c.ldF(0)));
        stepStmts.push(m.local.set(TB, c.ldF(8)));
        const anyNa = m.i32.or(
          m.i32.or(m.f64.ne(x(), x()), m.f64.ne(y(), y())),
          m.i32.or(m.f64.ne(pa(), pa()), m.f64.ne(pb(), pb())));
        const hit = o.o === 'up'
          ? m.i32.and(m.f64.le(pa(), pb()), m.f64.gt(x(), y()))
          : m.i32.and(m.f64.ge(pa(), pb()), m.f64.lt(x(), y()));
        set(m.select(anyNa, NAN(), m.select(hit, m.f64.const(1), m.f64.const(0))));
        stepStmts.push(c.stF(0, x()));
        stepStmts.push(c.stF(8, y()));
        break;
      }
      case 'logic': {
        // P2.11 : l'encode tx/ty fuse un opérande cmp (lecture des locals condNa/condRaw
        // au lieu du décode e≠e/e≠0 du f64) ; la combinaison de Kleene reste INTACTE.
        const triOf = (k: number) => {
          const f = fusedCond(node.deps[k]);
          if (f) { fusedReads++; return m.select(m.local.get(f.na, i32), I(-1), m.select(m.local.get(f.raw, i32), I(1), I(0))); } // ENGAGEMENT
          const e = () => dep(node, k);
          return m.select(m.f64.ne(e(), e()), I(-1), m.select(m.f64.ne(e(), m.f64.const(0)), I(1), I(0)));
        };
        out.push(m.local.set(TI, triOf(0))); // É4 : suit le flux du nœud (TI/TJ consommés immédiatement)
        out.push(m.local.set(TJ, triOf(1)));
        const tx = () => m.local.get(TI, i32), ty = () => m.local.get(TJ, i32);
        if (o.o === 'and') {
          set(m.select(m.i32.or(m.i32.eqz(tx()), m.i32.eqz(ty())), m.f64.const(0),
            m.select(m.i32.or(m.i32.eq(tx(), I(-1)), m.i32.eq(ty(), I(-1))), NAN(), m.f64.const(1))));
        } else {
          set(m.select(m.i32.or(m.i32.eq(tx(), I(1)), m.i32.eq(ty(), I(1))), m.f64.const(1),
            m.select(m.i32.or(m.i32.eq(tx(), I(-1)), m.i32.eq(ty(), I(-1))), NAN(), m.f64.const(0))));
        }
        break;
      }
      case 'select': {
        const f = fusedCond(node.deps[0]);
        if (f) { // P2.11 : la forme du catalogue — select(condNa, NaN, select(condRaw, a, b))
          fusedReads++; // ENGAGEMENT
          set(m.select(m.local.get(f.na, i32), NAN(),
            m.select(m.local.get(f.raw, i32), dep(node, 1), dep(node, 2))));
          break;
        }
        const c = () => dep(node, 0);
        set(m.select(m.f64.ne(c(), c()), NAN(),
          m.select(m.f64.ne(c(), m.f64.const(0)), dep(node, 1), dep(node, 2))));
        break;
      }
      case 'nz': {
        const x = () => dep(node, 0);
        set(m.select(m.f64.eq(x(), x()), x(), dep(node, 1)));
        break;
      }
      case 'delay': {
        // R7-Z7 : k=0 forgé = IDENTITÉ, court-circuit MIROIR d'interp/live (ruling owner
        // « ceinture parité n=0 » — l'anneau mm=1 lisait le slot de la barre PRÉCÉDENTE ⇒
        // wasm divergeait du ruling et le gate rejetait un dag que batch/live acceptent).
        if (o.n === 0) { set(dep(node, 0)); break; }
        const base = layout.stateBase.get(node.id) as number;
        const k = o.n, mm = k + 1;
        const slotR = () => m.i32.add(I(base), m.i32.shl(m.i32.rem_u(m.i32.add(iGet(), I(1)), I(mm)), I(3)));
        const slotW = () => m.i32.add(I(base), m.i32.shl(m.i32.rem_u(iGet(), I(mm)), I(3)));
        set(m.select(m.i32.ge_s(iGet(), I(k)), m.f64.load(0, 8, slotR()), NAN()));
        stepStmts.push(m.f64.store(0, 8, slotW(), dep(node, 0)));
        break;
      }
      case 'math': {
        const fn = o.fn;
        const x = () => dep(node, 0);
        if (fn === 'abs') set(m.f64.abs(x()));
        else if (fn === 'floor') set(m.f64.floor(x()));
        else if (fn === 'ceil') set(m.f64.ceil(x()));
        else if (fn === 'sqrt') set(m.f64.sqrt(x()));
        else if (fn === 'round') set(m.f64.nearest(x())); // LA décision : le natif, l'interpréteur porte le jumeau 2^52
        else if (IMPORT1.has(fn)) {
          set(m.if(m.f64.ne(x(), x()), NAN(), m.call(`det_${fn}`, [x()], f64))); // garde miroir : det ne voit jamais na
        } else if (fn === 'pow' || fn === 'atan2') {
          const y = () => dep(node, 1);
          set(m.if(m.i32.or(m.f64.ne(x(), x()), m.f64.ne(y(), y())), NAN(), m.call(`det_${fn}`, [x(), y()], f64)));
        } else { // min/max : chaîne EXACTE A8 (jamais f64.min/max — NaN-propagateurs, min(−0,+0)=−0)
          const y = () => dep(node, 1);
          const pick = fn === 'min' ? m.f64.lt(x(), y()) : m.f64.gt(x(), y());
          set(m.select(m.f64.ne(x(), x()), y(), m.select(m.f64.ne(y(), y()), x(), m.select(pick, x(), y()))));
        }
        break;
      }
      case 'proj': {
        const depNode = dag.nodes[node.deps[0]];
        const f = o.field;
        if (depNode.o.op === 'scan' || depNode.o.op === 'gscan') { // T5 : champ d'état par INDEX
          const idx = (depNode.o.fields as string[]).indexOf(f);
          if (idx === 0) set(L(depNode.id));
          else set(m.local.get((scanExtraOf.get(depNode.id) as number[])[idx - 1], f64));
          break;
        }
        const [e1, e2] = extraOf.get(depNode.id) as [number, number];
        if (f === 'macd' || f === 'middle' || f === 'st') set(L(depNode.id));
        else if (f === 'signal' || f === 'upper' || f === 'dir') set(m.local.get(e1, f64));
        else set(m.local.get(e2, f64)); // hist | lower
        break;
      }
      case 'kernel': {
        emitKernelNode(node, set);
        break;
      }
      // ── T5 scan/stateful : y[0] = seed(0) ; y[t] = corps(prev, captures) — corps PUR
      //    émis inline (les MÊMES briques f64 que les cases principaux : cmp na-propage,
      //    Kleene, nz absorbe, min/max A8, det imports). État = 1 cellule/champ. ──
      case 'scan': case 'gscan': {
        const gated = o.op === 'gscan';
        const nF = o.fields === null ? 1 : o.fields.length;
        const base = layout.stateBase.get(node.id) as number;
        const jCell = gated ? base + nF * 8 : -1; // gscan : compteur d'unités APRÈS les champs
        const off = gated ? 1 : 0; // deps : [gate?][seeds…][captures…]
        const prevL: number[] = [];
        for (let f2 = 0; f2 < nF; f2++) prevL.push(newLocal(f64));
        const bodyL: number[] = [];
        for (let k2 = 0; k2 < o.body.nodes.length; k2++) bodyL.push(newLocal(f64));
        if (nF > 1) scanExtraOf.set(node.id, prevL.slice(1)); // proj des champs 1..
        const tI = newLocal(i32), tJ2 = newLocal(i32); // temps Kleene locaux au corps
        const pv = (f2: number) => m.local.get(prevL[f2], f64);
        const bv = (k2: number) => m.local.get(bodyL[k2], f64);
        // émission d'un op de corps → expression (les deps lisent les locals bodyL)
        const emitBody = (): number[] => {
          const outS: number[] = [];
          // PHASE-FINALE R7 (F1) : même couture simplify-locals que la chaîne main-dag (R6)
          // — le corps λ est une séquence de local.set mono-usage HORS dag.nodes, donc hors
          // barrière R6 : un corps ≥ ~2300 nœuds débordait l'écrivain binaryen (wasm/pack/
          // merged) quand batch/live calculaient juste. Même remède, portée corps : la
          // profondeur re-racine à 1 aux feuilles (sprev/scap/const, deps vides), barrière
          // chainCell tous les CHAIN_SPILL_DEPTH nœuds de profondeur.
          const bodyDepth = new Int32Array(o.body.nodes.length);
          o.body.nodes.forEach((bn, k2) => {
            const bo = bn.o;
            const dd = (q: number) => bv(bn.deps[q]);
            {
              let bd = 0;
              for (const q of bn.deps) if (bodyDepth[q] > bd) bd = bodyDepth[q];
              bodyDepth[k2] = bd + 1;
            }
            let ex: number;
            switch (bo.op) {
              case 'sprev': ex = pv(bo.f); break;
              case 'scap': ex = dep(node, off + nF + bo.k); break;
              case 'const': ex = F(bo.v); break;
              case 'bin':
                ex = bo.o === '+' ? m.f64.add(dd(0), dd(1)) : bo.o === '-' ? m.f64.sub(dd(0), dd(1))
                  : bo.o === '*' ? m.f64.mul(dd(0), dd(1)) : bo.o === '/' ? m.f64.div(dd(0), dd(1))
                  : m.call('det_fmod', [dd(0), dd(1)], f64);
                break;
              case 'neg': ex = m.f64.neg(dd(0)); break;
              case 'not': ex = m.select(m.f64.ne(dd(0), dd(0)), NAN(), m.select(m.f64.eq(dd(0), m.f64.const(0)), m.f64.const(1), m.f64.const(0))); break;
              case 'cmp': {
                const c2 = bo.o === '<' ? m.f64.lt(dd(0), dd(1)) : bo.o === '>' ? m.f64.gt(dd(0), dd(1))
                  : bo.o === '<=' ? m.f64.le(dd(0), dd(1)) : bo.o === '>=' ? m.f64.ge(dd(0), dd(1))
                  : bo.o === '==' ? m.f64.eq(dd(0), dd(1)) : m.f64.ne(dd(0), dd(1));
                ex = m.select(m.i32.or(m.f64.ne(dd(0), dd(0)), m.f64.ne(dd(1), dd(1))), NAN(), m.select(c2, m.f64.const(1), m.f64.const(0)));
                break;
              }
              case 'logic': {
                const tri = (e2: () => number) => m.select(m.f64.ne(e2(), e2()), I(-1), m.select(m.f64.ne(e2(), m.f64.const(0)), I(1), I(0)));
                outS.push(m.local.set(tI, tri(() => dd(0))));
                outS.push(m.local.set(tJ2, tri(() => dd(1))));
                const tx = () => m.local.get(tI, i32), ty = () => m.local.get(tJ2, i32);
                ex = bo.o === 'and'
                  ? m.select(m.i32.or(m.i32.eqz(tx()), m.i32.eqz(ty())), m.f64.const(0), m.select(m.i32.or(m.i32.eq(tx(), I(-1)), m.i32.eq(ty(), I(-1))), NAN(), m.f64.const(1)))
                  : m.select(m.i32.or(m.i32.eq(tx(), I(1)), m.i32.eq(ty(), I(1))), m.f64.const(1), m.select(m.i32.or(m.i32.eq(tx(), I(-1)), m.i32.eq(ty(), I(-1))), NAN(), m.f64.const(0)));
                break;
              }
              case 'select': ex = m.select(m.f64.ne(dd(0), dd(0)), NAN(), m.select(m.f64.ne(dd(0), m.f64.const(0)), dd(1), dd(2))); break;
              case 'nz': ex = m.select(m.f64.eq(dd(0), dd(0)), dd(0), dd(1)); break;
              default: { // math
                const fn = (bo as { fn: string }).fn;
                if (fn === 'abs') ex = m.f64.abs(dd(0));
                else if (fn === 'floor') ex = m.f64.floor(dd(0));
                else if (fn === 'ceil') ex = m.f64.ceil(dd(0));
                else if (fn === 'sqrt') ex = m.f64.sqrt(dd(0));
                else if (fn === 'round') ex = m.f64.nearest(dd(0));
                else if (IMPORT1.has(fn)) ex = m.if(m.f64.ne(dd(0), dd(0)), NAN(), m.call(`det_${fn}`, [dd(0)], f64));
                else if (fn === 'pow' || fn === 'atan2') ex = m.if(m.i32.or(m.f64.ne(dd(0), dd(0)), m.f64.ne(dd(1), dd(1))), NAN(), m.call(`det_${fn}`, [dd(0), dd(1)], f64));
                else { // min/max : chaîne A8 exacte
                  const pick = fn === 'min' ? m.f64.lt(dd(0), dd(1)) : m.f64.gt(dd(0), dd(1));
                  ex = m.select(m.f64.ne(dd(0), dd(0)), dd(1), m.select(m.f64.ne(dd(1), dd(1)), dd(0), m.select(pick, dd(0), dd(1))));
                }
              }
            }
            outS.push(m.local.set(bodyL[k2], ex));
            if (bodyDepth[k2] >= CHAIN_SPILL_DEPTH) {
              chainBarrierUsed = true;
              outS.push(m.f64.store(0, 8, I(layout.chainCell), bv(k2)));
              outS.push(m.local.set(bodyL[k2], m.f64.load(0, 8, I(layout.chainCell))));
              bodyDepth[k2] = 0;
            }
          });
          return outS;
        };
        const loadPrevs = (): number[] => prevL.map((l2, f2) => m.local.set(l2, m.f64.load(0, 8, I(base + f2 * 8))));
        const seedPrevs = (): number[] => prevL.map((l2, f2) => m.local.set(l2, dep(node, off + f2)));
        const commitRoots = (): number[] => o.body.roots.map((r2, f2) => m.local.set(prevL[f2], bv(r2)));
        const storePrevs = (): number[] => prevL.map((l2, f2) => m.f64.store(0, 8, I(base + f2 * 8), m.local.get(l2, f64)));
        if (!gated) {
          // Pine-var : prev = (i==0 ? seed : état) puis le corps tourne TOUJOURS
          stepStmts.push(m.if(m.i32.eqz(kIx()), m.block(null, seedPrevs()), m.block(null, loadPrevs())));
          stepStmts.push(...emitBody(), ...commitRoots(), ...storePrevs());
          set(pv(0));
        } else {
          // held = les cellules d'état ELLES-MÊMES (CANON avant la 1re clôture — initCells)
          stepStmts.push(...loadPrevs());
          const jL2 = newLocal(i32);
          stepStmts.push(m.if(m.f64.eq(L(node.deps[0]), m.f64.const(1)), m.block(null, [
            m.local.set(jL2, m.i32.load(0, 4, I(jCell))),
            m.if(m.i32.eqz(m.local.get(jL2, i32)), m.block(null, seedPrevs())), // seed = prev initial (Pine-var)
            ...emitBody(), ...commitRoots(),
            ...storePrevs(),
            m.i32.store(0, 4, I(jCell), m.i32.add(m.local.get(jL2, i32), I(1))),
          ])));
          set(pv(0));
        }
        break;
      }
      // ── @clock (T1) ─────────────────────────────────────────────────────────
      case 'bstart': {
        // début d'unité — PUR, miroir op-à-op de clockBucketStart (mêmes f64 floor/div/mul/add)
        const tE = () => dep(node, 0);
        if (!o.mon) {
          set(m.f64.mul(m.f64.floor(m.f64.div(tE(), m.f64.const(o.step))), m.f64.const(o.step)));
        } else {
          const f = o.step / 86400; // const JS ⇒ le même f64 que l'interp (step/86400)
          const di = () => m.f64.floor(m.f64.div(tE(), m.f64.const(86400)));
          const q = m.f64.floor(m.f64.div(m.f64.sub(di(), m.f64.const(4)), m.f64.const(f)));
          set(m.f64.mul(m.f64.add(m.f64.mul(q, m.f64.const(f)), m.f64.const(4)), m.f64.const(86400)));
        }
        break;
      }
      case 'clkgate': {
        // 1 ssi nouvelle unité vs dernier début VALIDE (cell prev@base, CANON au reset) ;
        // un temps na est plié dans l'unité courante. Émet 0/1 (jamais na).
        const base = layout.stateBase.get(node.id) as number;
        const bE = () => dep(node, 0);
        const prev = () => m.f64.load(0, 8, I(base));
        stepStmts.push(
          m.if(m.f64.ne(bE(), bE()),
            m.local.set(locOf(node.id), m.f64.const(0)),
            m.if(m.f64.ne(prev(), prev()),
              m.block(null, [m.f64.store(0, 8, I(base), bE()), m.local.set(locOf(node.id), m.f64.const(0))]),
              m.if(m.f64.ne(bE(), prev()),
                m.block(null, [m.f64.store(0, 8, I(base), bE()), m.local.set(locOf(node.id), m.f64.const(1))]),
                m.local.set(locOf(node.id), m.f64.const(0))))));
        break;
      }
      case 'clkagg':
      case 'clkaggfm': {
        // agrégat TENU de la dernière unité clôturée — cells cur@0, out@8, opened@16 (i32) ;
        // folds LITTÉRAUX d'aggregateToSeries (max = `if (x > cur)`, NaN-compare-false ;
        // sum = cur+x, na poisonne comme le natif v += vol[i]).
        // #8.3b clkaggfm : BLOC PARTAGÉ (une seule machine, divergence impossible) — seule la
        // lecture émise diffère : cur@0 POST-fold (bucket formant) au lieu de out@8 (clos).
        const base = layout.stateBase.get(node.id) as number;
        const gE = () => dep(node, 0), xE = () => dep(node, 1);
        const cur = () => m.f64.load(0, 8, I(base));
        const open = m.block(null, [m.f64.store(0, 8, I(base), xE()), m.i32.store(0, 4, I(base + 16), I(1))]);
        const fold =
          o.f === 'first' ? m.nop()
          : o.f === 'last' ? m.f64.store(0, 8, I(base), xE())
          : o.f === 'sum' ? m.f64.store(0, 8, I(base), m.f64.add(cur(), xE()))
          : o.f === 'max' ? m.if(m.f64.gt(xE(), cur()), m.f64.store(0, 8, I(base), xE()))
          : m.if(m.f64.lt(xE(), cur()), m.f64.store(0, 8, I(base), xE()));
        stepStmts.push(
          m.if(m.f64.eq(gE(), m.f64.const(1)),
            m.block(null, [
              m.f64.store(0, 8, I(base + 8), cur()), // out ← cur (commit de l'unité close)
              m.f64.store(0, 8, I(base), xE()),      // cur ← x (la nouvelle unité s'ouvre)
              m.i32.store(0, 4, I(base + 16), I(1)),
            ]),
            m.if(m.i32.eqz(m.i32.load(0, 4, I(base + 16))), open, fold)));
        set(m.f64.load(0, 8, I(base + (o.op === 'clkaggfm' ? 0 : 8)))); // la valeur du nœud : clos = out@8 (na avant 1re clôture) ; formant = cur@0 post-fold
        break;
      }
      case 'gdelay': {
        // délai en UNITÉS — ring n+1 @base, j @base+(n+1)·8 (i32), held @+8 ; slots du
        // delay chart (lecture (j+1) mod m AVANT écriture j mod m), index = compteur j
        const base = layout.stateBase.get(node.id) as number;
        const k = o.n, mm = k + 1;
        const jCell = base + mm * 8, heldCell = jCell + 8;
        const jL = newLocal(i32);
        const jE = () => m.local.get(jL, i32);
        const slotR = () => m.i32.add(I(base), m.i32.shl(m.i32.rem_u(m.i32.add(jE(), I(1)), I(mm)), I(3)));
        const slotW = () => m.i32.add(I(base), m.i32.shl(m.i32.rem_u(jE(), I(mm)), I(3)));
        stepStmts.push(m.local.set(locOf(node.id), m.f64.load(0, 8, I(heldCell))));
        stepStmts.push(m.if(m.f64.eq(dep(node, 0), m.f64.const(1)), m.block(null, [
          m.local.set(jL, m.i32.load(0, 4, I(jCell))),
          m.local.set(locOf(node.id), m.select(m.i32.ge_s(jE(), I(k)), m.f64.load(0, 8, slotR()), NAN())),
          m.f64.store(0, 8, slotW(), dep(node, 1)),
          canonAt(() => I(heldCell), () => L(node.id)),
          m.i32.store(0, 4, I(jCell), m.i32.add(jE(), I(1))),
        ])));
        break;
      }
      case 'gcross': {
        // cross par UNITÉ — pa@0, pb@8, held@16 (CANON au reset) ; corps du cross chart
        const base = layout.stateBase.get(node.id) as number;
        const xE = () => dep(node, 1), yE = () => dep(node, 2);
        const pa = () => m.local.get(TA, f64), pb = () => m.local.get(TB, f64);
        const anyNa = m.i32.or(
          m.i32.or(m.f64.ne(xE(), xE()), m.f64.ne(yE(), yE())),
          m.i32.or(m.f64.ne(pa(), pa()), m.f64.ne(pb(), pb())));
        const hit = o.o === 'up'
          ? m.i32.and(m.f64.le(pa(), pb()), m.f64.gt(xE(), yE()))
          : m.i32.and(m.f64.ge(pa(), pb()), m.f64.lt(xE(), yE()));
        stepStmts.push(m.local.set(locOf(node.id), m.f64.load(0, 8, I(base + 16))));
        stepStmts.push(m.if(m.f64.eq(dep(node, 0), m.f64.const(1)), m.block(null, [
          m.local.set(TA, m.f64.load(0, 8, I(base))),
          m.local.set(TB, m.f64.load(0, 8, I(base + 8))),
          m.local.set(locOf(node.id), m.select(anyNa, NAN(), m.select(hit, m.f64.const(1), m.f64.const(0)))),
          m.f64.store(0, 8, I(base), xE()),
          m.f64.store(0, 8, I(base + 8), yE()),
          canonAt(() => I(base + 16), () => L(node.id)),
        ])));
        break;
      }
      case 'gkernel': {
        // kernel steppé PAR UNITÉ : mêmes émetteurs que 'kernel' (VUE deps sans gate),
        // kIx = j (compteur d'unités en cellule), corps entier GARDÉ par le commit ; la
        // valeur (et les champs record) TENUE(S) en cellules held, rechargée(s) chaque barre.
        const kview: DagNode = { ...node, o: { op: 'kernel', id: o.id, field: o.field }, deps: node.deps.slice(1) };
        const base = layout.stateBase.get(node.id) as number;
        const pv = res.params.get(node.id) as number[];
        const kc = stateCellsOf(kview.o, pv[0] ?? null) as number;
        const jCell = base + kc * 8, heldCell = jCell + 8;
        const isRec = o.id === 'macd' || o.id === 'bollinger' || o.id === 'supertrend';
        const recLocals = isRec ? (extraOf.get(node.id) as [number, number]) : null;
        stepStmts.push(m.local.set(locOf(node.id), m.f64.load(0, 8, I(heldCell))));
        if (recLocals) {
          stepStmts.push(m.local.set(recLocals[0], m.f64.load(0, 8, I(heldCell + 8))));
          stepStmts.push(m.local.set(recLocals[1], m.f64.load(0, 8, I(heldCell + 16))));
        }
        const jL = newLocal(i32);
        const mark = stepStmts.length;
        kIx = () => m.local.get(jL, i32);
        emitKernelNode(kview, set);
        kIx = iGet;
        const guarded = stepStmts.splice(mark);
        stepStmts.push(m.if(m.f64.eq(L(node.deps[0]), m.f64.const(1)), m.block(null, [
          m.local.set(jL, m.i32.load(0, 4, I(jCell))),
          ...guarded,
          canonAt(() => I(heldCell), () => L(node.id)),
          ...(recLocals ? [
            canonAt(() => I(heldCell + 8), () => m.local.get(recLocals[0], f64)),
            canonAt(() => I(heldCell + 16), () => m.local.get(recLocals[1], f64)),
          ] : []),
          m.i32.store(0, 4, I(jCell), m.i32.add(m.local.get(jL, i32), I(1))),
        ])));
        break;
      }
      default:
        m.dispose();
        return { error: `op ${(o as { op: string }).op} non compilé (étape 5)` };
    }
  }
  // écritures de sinks — canonical-na à CHAQUE frontière observable. M5 (§8) : l'adresse
  // d'écriture est writeIdx (i32@4, l'INDEX DE FENÊTRE), PAS la barre absolue — gardées
  // par writeIdx < cap (le warmup pose writeIdx=cap+1, sentinelle DISTINCTE du buffer
  // plein [finding pass-4] ⇒ écritures sautées, l'état avance seul) ; beginWindow()
  // remet writeIdx à 0. Un step qui écrit incrémente writeIdx.
  // É1 : writeIdx vit dans la local WL pendant la plage (chargé au préambule, spillé à
  // l'épilogue — voir l'assemblage) ; la garde < cap et les adresses le lisent en LOCAL,
  // trajectoire de valeur par barre IDENTIQUE (mêmes gardes, mêmes incréments — la cellule
  // i32@4 n'est observable qu'aux frontières d'export, toujours post-spill).
  {
    const WIDX = () => m.local.get(WL, i32);
    const sinkWrites: number[] = [];
    for (const d of layout.uniqueDeps) {
      const cb = layout.colBase.get(d) as number;
      // _sinkScratch (BENCH-ONLY, voir emitDagWasm) : adresse FIXE — même canon, même
      // store, zéro spread de colonnes ; la garde et l'incrément writeIdx restent identiques
      const addr = opts?._sinkScratch
        ? () => I(layout.colBase.get(layout.uniqueDeps[0]) as number)
        : () => m.i32.add(I(cb), m.i32.shl(WIDX(), I(3)));
      sinkWrites.push(canonAt(addr, () => L(d)));
    }
    sinkWrites.push(m.local.set(WL, m.i32.add(WIDX(), I(1))));
    stepStmts.push(m.if(m.i32.lt_u(WIDX(), I(cap)), m.block(null, sinkWrites)));
  }
  // ── assemblage stepRange : préambule (bases des colonnes UTILISÉES + hoist writeIdx) +
  //    boucle j/i + corps par-barre + épilogue (spill writeIdx, i32 4 octets @4).
  //    Ordre par barre IDENTIQUE à l'ancien couple run-loop/step : loads t..v (filtrés
  //    aux colonnes utilisées — les loads retirés étaient PURS et leurs locals sans
  //    lecteur) puis corps — mêmes valeurs, mêmes ops, mêmes octets.
  {
    const jGet = () => m.local.get(R_J, i32);
    const cb = (k: number) => m.local.get(CB0 + k, i32);
    const rangeStmts: number[] = [];
    // É4 : dérivations de params D'ABORD (lectures mémoire + ops purs, indépendantes
    // entre elles), puis les nœuds bar-invariants (ils consomment les locals de params ;
    // ordre topo du dag préservé) — AVANT les hoists d'état et les adresses dynamiques
    // (dont les addrE consomment les locals de params).
    rangeStmts.push(...paramDerivs);
    rangeStmts.push(...invariantStmts);
    for (let k = 0; k < 6; k++) {
      if (!usedCols.has(k)) continue; // colonne jamais consommée : ni base ni load (É1)
      rangeStmts.push(m.local.set(CB0 + k, k === 0
        ? m.local.get(P_CB, i32)
        : m.i32.add(m.local.get(P_CB, i32), m.i32.mul(m.local.get(P_CS, i32), I(k)))));
    }
    for (const [idx, cbL] of assetCbLocal) { // T2 : bases des colonnes d'actif utilisées
      rangeStmts.push(m.local.set(cbL, m.i32.add(m.local.get(P_CB, i32), m.i32.mul(m.local.get(P_CS, i32), I(idx)))));
    }
    rangeStmts.push(m.local.set(WL, m.i32.load(4, 4, I(0)))); // hoist writeIdx (É1)
    // É2 : hoist des scalaires d'état inlinés (run() a déjà reset — les loads voient
    // l'état posé ; advance/warmup = plage de 1, hoist+spill à chaque appel = le coût
    // plancher du live, identique aux loads/stores que le corps par-barre faisait hier)
    for (const h of hoistedCells) {
      rangeStmts.push(m.local.set(h.local, h.ty === 'f64' ? m.f64.load(0, 8, I(h.addr)) : m.i32.load(0, 4, I(h.addr))));
    }
    // É3 : groupes à adresse dynamique — adresse UNE fois par plage, puis un load par cellule
    for (const g of hoistedDynGroups) {
      rangeStmts.push(m.local.set(g.addrLocal, g.addrE()));
      for (const c of g.cells) {
        rangeStmts.push(m.local.set(c.local, c.ty === 'f64'
          ? m.f64.load(c.off, 8, m.local.get(g.addrLocal, i32))
          : m.i32.load(c.off, 4, m.local.get(g.addrLocal, i32))));
      }
    }
    rangeStmts.push(m.local.set(R_J, I(0)));
    const barAt = (k: number) => m.f64.load(0, 8, m.i32.add(cb(k), m.i32.shl(jGet(), I(3))));
    const barLoads: number[] = [];
    const P_COL = [P_T, P_O, P_H, P_L, P_C, P_V];
    for (let k = 0; k < 6; k++) if (usedCols.has(k)) barLoads.push(m.local.set(P_COL[k], barAt(k)));
    for (const [idx, valL] of assetValLocal) { // T2 : valeurs de barre des colonnes d'actif
      barLoads.push(m.local.set(valL, m.f64.load(0, 8, m.i32.add(m.local.get(assetCbLocal.get(idx) as number, i32), m.i32.shl(jGet(), I(3))))));
    }
    rangeStmts.push(m.block('rx', [m.loop('rl', m.block(null, [
      m.local.set(P_I, m.i32.add(m.local.get(P_I0, i32), jGet())), // i ABSOLU rebâti par add
      m.br('rx', m.i32.ge_s(iGet(), m.local.get(P_I1, i32))),
      ...barLoads,
      ...stepStmts,
      m.local.set(R_J, m.i32.add(jGet(), I(1))),
      m.br('rl'),
    ]))]));
    // É2 : spill EXACT des scalaires hissés — f64.store cellule f64, i32.store 4 octets
    // cellule i32 (JAMAIS i64 : la moitié haute garde le pattern du reset, 0 ou M1) ;
    // la valeur spillée = la dernière écriture du corps = le memcmp d'hier.
    for (const h of hoistedCells) {
      rangeStmts.push(h.ty === 'f64'
        ? m.f64.store(0, 8, I(h.addr), m.local.get(h.local, f64))
        : m.i32.store(0, 4, I(h.addr), m.local.get(h.local, i32)));
    }
    // É3 : spill des groupes dynamiques via leur local d'adresse (ro = jamais spillé)
    for (const g of hoistedDynGroups) {
      for (const c of g.cells) {
        if (c.ro) continue;
        rangeStmts.push(c.ty === 'f64'
          ? m.f64.store(c.off, 8, m.local.get(g.addrLocal, i32), m.local.get(c.local, f64))
          : m.i32.store(c.off, 4, m.local.get(g.addrLocal, i32), m.local.get(c.local, i32)));
      }
    }
    // R7 (F2) : la barrière écrit chainCell dans le corps de pas PARTAGÉ — l'épilogue du
    // pas la re-zéroe pour TOUT appelant (run/warmupRange/advance) : scratch INERTE tenu,
    // parité memcmp run ≡ advance (L4/L5). Émis SEULEMENT si une barrière existe.
    if (chainBarrierUsed) rangeStmts.push(m.i64.store(0, 8, I(layout.chainCell), m.i64.const(0n)));
    rangeStmts.push(m.i32.store(4, 4, I(0), m.local.get(WL, i32))); // spill writeIdx (É1)
    m.addFunction('stepRange', t([i32, i32, i32, i32]), none, stepVars, m.block(null, rangeStmts));
    hoistParams = false; // É4 : OFF — emitWinwTable/reset (émis après) restent BRUTS
  }

  // ── E2 (§5) : tables de poids alma/hammingMa posées par reset() — miroir BYTE de
  // kernel-weights.ts (mêmes det_exp/det_cos IMPORTÉS que la TS partagée — scalaire ≡ batch
  // prouvé —, mêmes ops f64 dans le même ordre, wSum accumulé chronologiquement j=0..p−1).
  // Sous-régions à la BORNE : ring @base, poids @base+bnd·8, wSum @base+2·bnd·8. Émis dans
  // les DEUX modes (const : params foldés en f64.const ; runtime : lus du bloc CLAMPÉ — les
  // boucles viennent APRÈS les clamps lo/hi du reset). Locals reset : 1 = j (i32), 2 = wSum
  // (f64), 3 = m (f64), 4 = 2s² (f64), 5 = scratch d/poids (f64). Labels par nœud (frères).
  const emitWinwTable = (node: DagNode, outStmts: number[]): void => {
    const o = node.o;
    if ((o.op !== 'kernel' && o.op !== 'gkernel') || (o.id !== 'alma' && o.id !== 'hammingMa')) return;
    const base = layout.stateBase.get(node.id) as number;
    const bnd = (res.params.get(node.id) as number[])[0];
    const S = srcsOf(node.id);
    const pVal = (s: ParamSrc) => (s.kind === 'const' ? m.f64.const(s.v) : pRaw(s.cell));
    const wBase = base + bnd * 8, sumAddr = base + 2 * bnd * 8;
    const jL = () => m.local.get(1, i32), sum = () => m.local.get(2, f64);
    const mM = () => m.local.get(3, f64), t2s = () => m.local.get(4, f64), wv = () => m.local.get(5, f64);
    const wAt = () => m.i32.add(I(wBase), m.i32.shl(jL(), I(3)));
    const jF = () => m.f64.convert_s.i32(jL());
    const lbl = `winw${node.id}`;
    const body: number[] = [];
    if (o.id === 'alma') {
      // m = offset·(p−1) ; s = p/sigma ; 2s² = (2·s)·s ; arg = (−(d·d))/2s² — ordre TS littéral
      outStmts.push(m.local.set(3, m.f64.mul(pVal(S[1]), m.f64.sub(pPF(S[0]), m.f64.const(1)))));
      outStmts.push(m.local.set(4, m.f64.div(pPF(S[0]), pVal(S[2]))));
      outStmts.push(m.local.set(4, m.f64.mul(m.f64.mul(m.f64.const(2), t2s()), t2s())));
      body.push(m.local.set(5, m.f64.sub(jF(), mM())));
      body.push(m.local.set(5, m.f64.div(m.f64.neg(m.f64.mul(wv(), wv())), t2s())));
      body.push(m.local.set(5, m.call('det_exp', [wv()], f64)));
    } else {
      // angle = ((2π)·j)/(p−1) — 2π foldé au CODEGEN (le même f64 que 2*Math.PI de la TS fn) ;
      // w = 0.54 − 0.46·cos(angle)
      body.push(m.local.set(5, m.f64.div(m.f64.mul(m.f64.const(2 * Math.PI), jF()), m.f64.sub(pPF(S[0]), m.f64.const(1)))));
      body.push(m.local.set(5, m.call('det_cos', [wv()], f64)));
      body.push(m.local.set(5, m.f64.sub(m.f64.const(0.54), m.f64.mul(m.f64.const(0.46), wv()))));
    }
    body.push(m.f64.store(0, 8, wAt(), wv()));
    body.push(m.local.set(2, m.f64.add(sum(), wv())));
    body.push(m.local.set(1, m.i32.add(jL(), I(1))));
    body.push(m.br(lbl + 'l'));
    outStmts.push(m.local.set(2, m.f64.const(0)));
    outStmts.push(m.local.set(1, I(0)));
    outStmts.push(m.block(lbl + 'x', [m.loop(lbl + 'l', m.block(null, [
      m.br(lbl + 'x', m.i32.ge_s(jL(), pPI(S[0]))),
      ...body,
    ]))]));
    outStmts.push(m.f64.store(0, 8, I(sumAddr), sum()));
  };

  // ── reset : zéro la région d'état puis pose les cellules non-nulles (NaN canonique, −1) ──
  const M1 = 0x00000000ffffffffn; // −1 en i32, moitié haute nulle
  if (res.mode === 'const') {
    const a = () => m.local.get(0, i32);
    const zero: number[] = [
      m.local.set(0, I(0)),
      m.block('zx', [m.loop('zl', m.block(null, [
        m.br('zx', m.i32.ge_u(a(), I(layout.stateBytes))),
        m.i64.store(0, 8, a(), m.i64.const(0n)),
        m.local.set(0, m.i32.add(a(), I(8))),
        m.br('zl'),
      ]))]),
    ];
    const initCells: InitCell[] = [];
    for (const node of dag.nodes) {
      const base = layout.stateBase.get(node.id);
      if (base === undefined) continue;
      const o = node.o;
      if (o.op === 'cross') {
        initCells.push({ byteOff: base, bits: CANON_BITS }, { byteOff: base + 8, bits: CANON_BITS });
      } else if (o.op === 'kernel' || o.op === 'gkernel') {
        const pv = res.params.get(node.id) as number[];
        if (o.id === 'ema' || o.id === 'smma' || o.id === 'mcginleyDynamic' || o.id === 'streak') initCells.push({ byteOff: base, bits: CANON_BITS }); // carry/prev (smma/mcginley/streak = même layout @base — la zéro-init donnerait « x>0 » à bar0)
        else if (o.id === 'sma' || o.id === 'sum') initCells.push({ byteOff: base + (pv[0] + 2) * 8, bits: M1 }); // anchored
        else if (o.id === 'stdev') initCells.push({ byteOff: base + (pv[0] + 4) * 8, bits: M1 });
        else if (o.id === 'rsi') initCells.push({ byteOff: base + (pv[0] + 1) * 8, bits: CANON_BITS }); // prev
        else if (o.id === 'macd') initCells.push({ byteOff: base, bits: CANON_BITS }, { byteOff: base + 24, bits: CANON_BITS }, { byteOff: base + 48, bits: CANON_BITS });
        else if (o.id === 'bollinger') {
          const len = (res.params.get(node.id) as number[])[0];
          initCells.push({ byteOff: base + (len + 5) * 8, bits: M1 }); // anchored du kernel fusionné
        }
        if (o.op === 'gkernel') {
          // held(s) CANON aux offsets APRÈS les cellules kernel (j @kc zéro-init gratuit)
          const kc = stateCellsOf({ op: 'kernel', id: o.id, field: o.field }, pv[0] ?? null) as number;
          const extra = (stateCellsOf(o, pv[0] ?? null) as number) - kc; // 2 | 4 (record)
          initCells.push({ byteOff: base + (kc + 1) * 8, bits: CANON_BITS });
          if (extra === 4) initCells.push({ byteOff: base + (kc + 2) * 8, bits: CANON_BITS }, { byteOff: base + (kc + 3) * 8, bits: CANON_BITS });
        }
      } else if (o.op === 'clkgate') {
        initCells.push({ byteOff: base, bits: CANON_BITS }); // prev bucket-start
      } else if (o.op === 'clkagg' || o.op === 'clkaggfm') {
        initCells.push({ byteOff: base, bits: CANON_BITS }, { byteOff: base + 8, bits: CANON_BITS }); // cur + out (opened@16 zéro) — #8.3b même layout
      } else if (o.op === 'gcross') {
        initCells.push({ byteOff: base, bits: CANON_BITS }, { byteOff: base + 8, bits: CANON_BITS }, { byteOff: base + 16, bits: CANON_BITS });
      } else if (o.op === 'gdelay') {
        initCells.push({ byteOff: base + (o.n + 2) * 8, bits: CANON_BITS }); // held (ring + j : zéro-init)
      } else if (o.op === 'gscan') {
        const nF = o.fields === null ? 1 : o.fields.length;
        for (let f2 = 0; f2 < nF; f2++) initCells.push({ byteOff: base + f2 * 8, bits: CANON_BITS }); // held/état avant 1re clôture (j zéro-init)
      }
    }
    for (const c of initCells) zero.push(m.i64.store(0, 8, I(c.byteOff), m.i64.const(c.bits)));
    for (const node of dag.nodes) emitWinwTable(node, zero);
    m.addFunction('reset', t([]), none, [i32, i32, f64, f64, f64, f64], m.block(null, zero));
  } else {
    // runtime : (1) clampe les knobs lo/hi EN PLACE (miroir inputVal) ; (2) barCount=0 ;
    // (3) zéro la région d'ÉTAT SEULE (jamais le bloc de params posé par le consommateur) ;
    // (4) pose les cellules non-nulles aux offsets RUNTIME-p (les rings sont dimensionnés à
    // la borne, les cellules aux/anchored flottent avec p ≤ borne). pPI/clampPF garantissent
    // p fini ∈ [1,borne] ⇒ trunc_s sûr, offset dans la sous-région.
    const rParts: number[] = [];
    for (const k of res.knobs) {
      const off = layout.paramBase + k.cell * 8;
      const ld = () => m.f64.load(0, 8, I(off));
      if (Number.isFinite(k.lo)) rParts.push(m.f64.store(0, 8, I(off), m.select(m.f64.lt(ld(), m.f64.const(k.lo)), m.f64.const(k.lo), ld())));
      if (Number.isFinite(k.hi)) rParts.push(m.f64.store(0, 8, I(off), m.select(m.f64.gt(ld(), m.f64.const(k.hi)), m.f64.const(k.hi), ld())));
    }
    rParts.push(m.i32.store(0, 4, I(0), I(0))); // barCount=0 (le param-block reste intact)
    rParts.push(m.i32.store(4, 4, I(0), I(0))); // writeIdx=0 (M5 §8 — le zéro-loop runtime part de stateStart et ne couvre PAS le header)
    // P2.4 reset-vif : zéro PAR NŒUD, borné par la géométrie RUNTIME — la région vive d'un
    // kernel est CONTIGUË depuis base (les scalaires flottent avec p : state(p) cellules,
    // formule AFFINE a + b·p SONDÉE sur stateCellsOf — a = state(0), b = state(1)−state(0),
    // vérifiée à state(7) ET à la borne allouée ; sonde non-affine ⇒ fallback plein-span
    // conservateur). Les cellules au-delà de state(p) (rings dimensionnés à la BORNE) ne
    // sont JAMAIS lues à p courant (accès rem_u/déque p-bornés — le sweep de la gate le
    // re-prouve par combo à chaque compile) : elles restent STALE ⇒ le blob de snapshot
    // devient HISTOIRE-DÉPENDANT (aucun effet au restore — restore réécrit tout ; consigné
    // au handoff, variante lastP si un hash de snapshot devient une surface un jour).
    // Gain : le reset ne touche plus les ~99 % d'un ring sur-alloué (borne ≫ p).
    const a = () => m.local.get(0, i32);
    const endL = () => m.local.get(1, i32);
    /** zéro [startE, endE) par pas de 8 — la boucle historique, bornée ; la fin est évaluée
     * UNE fois dans le local 1 (le clamp du pPI dynamique ne se recalcule pas par itération). */
    const zeroSpan = (startE: number, endE: () => number, tag: string) => {
      rParts.push(m.local.set(0, startE));
      rParts.push(m.local.set(1, endE()));
      rParts.push(m.block(`zx${tag}`, [m.loop(`zl${tag}`, m.block(null, [
        m.br(`zx${tag}`, m.i32.ge_u(a(), endL())),
        m.i64.store(0, 8, a(), m.i64.const(0n)),
        m.local.set(0, m.i32.add(a(), I(8))),
        m.br(`zl${tag}`),
      ]))]));
    };
    let zi = 0;
    let staticRun: { start: number; end: number } | null = null; // spans STATIQUES adjacents coalescés
    const flushStatic = () => {
      if (staticRun) { const r = staticRun; staticRun = null; zeroSpan(I(r.start), () => I(r.end), `s${zi++}`); }
    };
    const pushStatic = (start: number, bytes: number) => {
      if (staticRun && staticRun.end === start) staticRun.end = start + bytes;
      else { flushStatic(); staticRun = { start, end: start + bytes }; }
    };
    // familles PROUVÉES (défaut = plein-span conservateur pour tout autre kind knobbé) :
    // CONTIG = layout p-relatif CONTIGU depuis base — scalaires FLOTTANTS avec p (preuve :
    // les dynStore d'init ci-dessous adressent (p+k) pour sma/sum/stdev/rsi/boll) ou ring
    // pur state=n (wma/cci/change/stderr/percentrank). DÉQUE/WINW = sous-régions à bases
    // FIXES à la borne (têtes vives [0,p) de chaque sous-ring + scalaires — voir
    // inlineHilo/inlineAroon/inlineWinw : valeurs @base, index/poids @base+ringB·8,
    // scalaires @base+2·ringB·8 ; aroon ringB = borne+1, fenêtre canon p+1).
    const CONTIG_IDS = new Set(['sma', 'sum', 'stdev', 'rsi', 'bollinger', 'wma', 'cci', 'change', 'stderr', 'percentrank']);
    const DEQUE_IDS = new Set(['highest', 'lowest', 'aroonup', 'aroondown']);
    const WINW_IDS = new Set(['alma', 'hammingMa']);
    // fin vive dynamique : base + (a + b·pI)·8 (+1 sur p pour la fenêtre canon aroon)
    const dynEnd = (byteBase: number, aC: number, bC: number, knob: Extract<ParamSrc, { kind: 'knob' }>, plus1: boolean) => () => {
      const p = plus1 ? m.i32.add(pPI(knob), I(1)) : pPI(knob);
      return m.i32.add(I(byteBase), m.i32.shl(m.i32.add(I(aC), bC === 1 ? p : m.i32.mul(p, I(bC))), I(3)));
    };
    for (const node of dag.nodes) {
      const base = layout.stateBase.get(node.id);
      if (base === undefined) continue;
      const o = node.o;
      const resolvedLen = o.op === 'kernel' || o.op === 'gkernel' ? ((res.params.get(node.id) as number[])[0] ?? null) : null;
      const allocCells = stateCellsOf(o, resolvedLen) as number; // buildLayout a déjà exclu 'dyn'
      const S = o.op === 'kernel' || o.op === 'gkernel' ? srcsOf(node.id) : [];
      const knob = S[0]?.kind === 'knob' ? S[0] : null;
      if (o.op === 'kernel' && knob && CONTIG_IDS.has(o.id)) {
        // sonde d'affinité sur LA source unique de géométrie (stateCellsOf) — a = state(0),
        // b = state(1)−state(0), vérifiée à state(7) ET à l'allocation ; sinon plein-span
        const a0 = stateCellsOf(o, 0), a1 = stateCellsOf(o, 1), a7 = stateCellsOf(o, 7);
        const affine = typeof a0 === 'number' && typeof a1 === 'number' && typeof a7 === 'number'
          && Number.isInteger(a0) && Number.isInteger(a1)
          && a7 === a0 + 7 * (a1 - a0) && allocCells === a0 + resolvedLen! * (a1 - a0);
        if (affine && a1 - a0 > 0) {
          flushStatic();
          zeroSpan(I(base), dynEnd(base, a0 as number, a1 - a0, knob, false), `d${zi++}`);
          continue;
        }
      } else if (o.op === 'kernel' && knob && DEQUE_IDS.has(o.id)) {
        const aroon = o.id === 'aroonup' || o.id === 'aroondown';
        const ringB = aroon ? resolvedLen! + 1 : resolvedLen!; // taille allouée d'UN sous-ring (cellules)
        flushStatic();
        zeroSpan(I(base), dynEnd(base, 0, 1, knob, aroon), `d${zi++}`); // tête vive ring VALEURS
        zeroSpan(I(base + ringB * 8), dynEnd(base + ringB * 8, 0, 1, knob, aroon), `d${zi++}`); // tête vive ring INDEX
        pushStatic(base + 2 * ringB * 8, (allocCells - 2 * ringB) * 8); // scalaires (3 cellules)
        continue;
      } else if (o.op === 'kernel' && knob && WINW_IDS.has(o.id)) {
        // ring vif [0,p) seul — les POIDS [0,p) + wSum sont réécrits par emitWinwTable
        // juste après (le reste du sous-ring de poids au-delà de p : stale, jamais lu).
        // PORTEUR au témoin snapshot-post-reset (M-RV1, verrou POISON — ex-« défensif »)
        flushStatic();
        zeroSpan(I(base), dynEnd(base, 0, 1, knob, false), `d${zi++}`);
        continue;
      }
      pushStatic(base, allocCells * 8); // const-param, kinds fixes, ou kind knobbé NON listé (conservateur)
    }
    pushStatic(layout.scratchBase, (6 + 6 * res.assetKeys.length) * 8 + 8); // scratch 6+6K cellules + cellule barrière R6 — l'invariant INERTE exige 0 à tout export return ; PORTEUR au témoin snapshot-post-reset (M-RV2, verrou POISON)
    flushStatic();
    const dynStore = (byteBase: number, pI: number, k: number, bits: bigint) =>
      m.i64.store(0, 8, m.i32.add(I(byteBase), m.i32.shl(m.i32.add(pI, I(k)), I(3))), m.i64.const(bits));
    for (const node of dag.nodes) {
      const base = layout.stateBase.get(node.id);
      if (base === undefined) continue;
      const o = node.o;
      if (o.op === 'cross') {
        rParts.push(m.i64.store(0, 8, I(base), m.i64.const(CANON_BITS)), m.i64.store(0, 8, I(base + 8), m.i64.const(CANON_BITS)));
      } else if (o.op === 'kernel' || o.op === 'gkernel') {
        const S = srcsOf(node.id);
        const bnd = res.params.get(node.id) as number[];
        if (o.id === 'ema' || o.id === 'smma' || o.id === 'mcginleyDynamic' || o.id === 'streak') rParts.push(m.i64.store(0, 8, I(base), m.i64.const(CANON_BITS)));
        else if (o.id === 'sma' || o.id === 'sum') rParts.push(dynStore(base, pPI(S[0]), 2, M1));
        else if (o.id === 'stdev') rParts.push(dynStore(base, pPI(S[0]), 4, M1));
        else if (o.id === 'rsi') rParts.push(dynStore(base, pPI(S[0]), 1, CANON_BITS));
        else if (o.id === 'macd') rParts.push(m.i64.store(0, 8, I(base), m.i64.const(CANON_BITS)), m.i64.store(0, 8, I(base + 24), m.i64.const(CANON_BITS)), m.i64.store(0, 8, I(base + 48), m.i64.const(CANON_BITS)));
        else if (o.id === 'bollinger') {
          rParts.push(dynStore(base, pPI(S[0]), 5, M1)); // anchored du kernel fusionné (offset runtime-p)
        }
        if (o.op === 'gkernel') {
          // held(s) CANON — offsets STATIQUES (kc à la BORNE allouée, comme le layout)
          const kc = stateCellsOf({ op: 'kernel', id: o.id, field: o.field }, bnd[0] ?? null) as number;
          const extra = (stateCellsOf(o, bnd[0] ?? null) as number) - kc;
          rParts.push(m.i64.store(0, 8, I(base + (kc + 1) * 8), m.i64.const(CANON_BITS)));
          if (extra === 4) rParts.push(m.i64.store(0, 8, I(base + (kc + 2) * 8), m.i64.const(CANON_BITS)), m.i64.store(0, 8, I(base + (kc + 3) * 8), m.i64.const(CANON_BITS)));
        }
      } else if (o.op === 'clkgate') {
        rParts.push(m.i64.store(0, 8, I(base), m.i64.const(CANON_BITS)));
      } else if (o.op === 'clkagg' || o.op === 'clkaggfm') {
        rParts.push(m.i64.store(0, 8, I(base), m.i64.const(CANON_BITS)), m.i64.store(0, 8, I(base + 8), m.i64.const(CANON_BITS))); // #8.3b même layout
      } else if (o.op === 'gcross') {
        rParts.push(m.i64.store(0, 8, I(base), m.i64.const(CANON_BITS)), m.i64.store(0, 8, I(base + 8), m.i64.const(CANON_BITS)), m.i64.store(0, 8, I(base + 16), m.i64.const(CANON_BITS)));
      } else if (o.op === 'gdelay') {
        rParts.push(m.i64.store(0, 8, I(base + (o.n + 2) * 8), m.i64.const(CANON_BITS)));
      } else if (o.op === 'gscan') {
        const nF = o.fields === null ? 1 : o.fields.length;
        for (let f2 = 0; f2 < nF; f2++) rParts.push(m.i64.store(0, 8, I(base + f2 * 8), m.i64.const(CANON_BITS)));
      }
    }
    for (const node of dag.nodes) emitWinwTable(node, rParts);
    m.addFunction('reset', t([]), none, [i32, i32, f64, f64, f64, f64], m.block(null, rParts));
  }

  // ── run(n) : reset + stepRange(0, n) sur les colonnes de barres ; laisse barCount = n ──
  {
    const n = () => m.local.get(0, i32);
    m.addFunction('run', t([i32]), i32, [], m.block(null, [
      m.if(m.i32.or(m.i32.lt_s(n(), I(0)), m.i32.gt_s(n(), I(cap))), m.return(I(1))),
      m.call('reset', [], none),
      m.call('stepRange', [I(0), n(), I(layout.barBase), I(cap * 8)], none),
      m.i32.store(0, 4, I(0), n()),
      m.return(I(0)),
    ]));
  }

  // ── couture live (O4b É0) : advance/warmup déposent la barre (params f64) dans le
  //    scratch (transport store/load BIT-PRÉSERVANT — la spec wasm ne canonicalise pas les
  //    NaN au store/load) puis stepRange(bc, bc+1, scratchBase, 8) la relit comme colonnes
  //    de stride 8. ÉPILOGUE : re-zéro du scratch (i64, le pattern du reset) — le scratch
  //    est INERTE : tout export return laisse scratch = 0, l'état memcmp-identique au
  //    chemin run (verrous L4/L5) ; un blob restauré au scratch forgé est SANS EFFET
  //    (écrit-avant-lu). ──
  // É1 : seules les cellules des colonnes UTILISÉES sont déposées (le corps ne lit
  // qu'elles) — mais le re-zéro d'épilogue couvre LES SIX : l'invariant fort « tout
  // export qui exécute le corps laisse scratch = 0 » tient même sur un blob RESTAURÉ
  // à la queue forgée (sinon le garbage des cellules inutilisées circulerait à jamais
  // dans les snapshots — verrou « scratch inerte » d'o4b-range). Coût : 6 i64.store
  // par advance/warmup, sub-ns par tick de marché.
  const scratchStores = (): number[] => {
    const out: number[] = [];
    for (let k = 0; k < 6; k++) {
      if (usedCols.has(k)) out.push(m.f64.store(0, 8, I(layout.scratchBase + k * 8), m.local.get(k, f64)));
    }
    return out;
  };
  // T2 : le re-zéro d'épilogue couvre AUSSI les cellules d'actif (scratch INERTE inchangé —
  // stageAsset écrit, advance consomme, l'épilogue efface : tout export return laisse 0)
  const scratchCells = 6 + 6 * res.assetKeys.length + 1; // +1 : cellule barrière R6 (même loi d'épilogue)
  const scratchZero = (): number[] => {
    const out: number[] = [];
    for (let k = 0; k < scratchCells; k++) out.push(m.i64.store(0, 8, I(layout.scratchBase + k * 8), m.i64.const(0n)));
    return out;
  };

  // ── T2 : stageAsset(k, t,o,h,l,c,v) — dépose la barre ALIGNÉE de l'actif k dans ses
  //    cellules scratch AVANT advance/warmup (le wrapper hôte la stage par clé, ordre méta).
  //    k hors [0,K) = no-op (retour 1) — total, jamais un trap. EXCEPTION SANCTIONNÉE à la
  //    lettre « tout export return laisse scratch = 0 » : stageAsset est un TAMPON DE STAGING
  //    consommé par le PROCHAIN advance/warmup (write-before-read, re-zéroé par leur épilogue) ;
  //    un snapshot pris entre stage et advance capture les valeurs stagées, INERTE au restore
  //    (le wrapper hôte re-stage toujours avant chaque pas). ──
  if (res.assetKeys.length > 0) {
    const kk = () => m.local.get(0, i32);
    const stores: number[] = [];
    for (let f2 = 0; f2 < 6; f2++) {
      stores.push(m.f64.store(0, 8, m.i32.add(I(layout.scratchBase + 48), m.i32.add(m.i32.mul(kk(), I(48)), I(f2 * 8))), m.local.get(1 + f2, f64)));
    }
    m.addFunction('stageAsset', t([i32, f64, f64, f64, f64, f64, f64]), i32, [], m.block(null, [
      m.if(m.i32.or(m.i32.lt_s(kk(), I(0)), m.i32.ge_s(kk(), I(res.assetKeys.length))), m.return(I(1))),
      ...stores,
      m.return(I(0)),
    ]));
    m.addFunctionExport('stageAsset', 'stageAsset');
  }

  // ── advance(t,o,h,l,c,v) : un pas live — même corps de plage. La garde de capacité
  //    porte sur writeIdx (les ÉCRITURES) : identique à l'historique quand writeIdx suit
  //    barCount, et sert la FENÊTRE post-warmup (§8) ──
  {
    const i = () => m.local.get(6, i32);
    m.addFunction('advance', t([f64, f64, f64, f64, f64, f64]), i32, [i32], m.block(null, [
      m.if(m.i32.ge_u(m.i32.load(4, 4, I(0)), I(cap)), m.return(I(1))),
      m.local.set(6, m.i32.load(0, 4, I(0))),
      ...scratchStores(),
      m.call('stepRange', [i(), m.i32.add(i(), I(1)), I(layout.scratchBase), I(8)], none),
      ...scratchZero(),
      m.i32.store(0, 4, I(0), m.i32.add(i(), I(1))),
      m.return(I(0)),
    ]));
  }

  // ── M5 (§8) : warmup = avancer l'ÉTAT sans écrire (writeIdx=cap+1, sentinelle
  //    distincte du buffer plein [pass-4] ⇒ garde du corps de plage) ni borner ;
  //    beginWindow = writeIdx←0 (l'état intact) — la séquence fenêtrée est
  //    reset → warmup×a → beginWindow → advance×(b−a) → colonnes = [a,b) ──
  {
    const i = () => m.local.get(6, i32);
    m.addFunction('warmup', t([f64, f64, f64, f64, f64, f64]), i32, [i32], m.block(null, [
      // sentinelle cap+1 (finding pass-4) : DISTINCTE du buffer PLEIN (writeIdx=cap après
      // cap écritures, dernière valeur VALIDE au slot cap-1) — les gardes du corps de
      // plage/advance et les lectures min(raw,cap) la traitent comme cap ; seul current()
      // les distingue.
      m.i32.store(4, 4, I(0), I(cap + 1)),
      m.local.set(6, m.i32.load(0, 4, I(0))),
      ...scratchStores(),
      m.call('stepRange', [i(), m.i32.add(i(), I(1)), I(layout.scratchBase), I(8)], none),
      ...scratchZero(),
      m.i32.store(0, 4, I(0), m.i32.add(i(), I(1))),
      m.return(I(0)),
    ]));
    m.addFunction('beginWindow', t([]), none, [], m.i32.store(4, 4, I(0), I(0)));
  }

  // ── É6 : warmupRange(n) — le warmup BATCH (P2.6). n barres lues des COLONNES (l'hôte
  //    a re-rempli ≤ cap avant l'appel), sentinelle writeIdx = cap+1 INCHANGÉE (les
  //    écritures de sinks restent sautées), i ABSOLU continue de barCount — la SEULE
  //    origine légale (un `from` d'API serait une surface de désynchronisation d'état ;
  //    le (from,to) du catalogue est descriptif du corps de plage réutilisé).
  //    n = 0 : NO-OP total (pas de sentinelle — ≡ zéro appel warmup, la coupe
  //    warmupRange(k)+warmupRange(0) ≡ warmupRange(k) tient à l'octet). Par barre :
  //    ≡ warmup(bar) modulo le transport (colonnes vs scratch — même argument
  //    store/load bit-préservant qu'É0) ; barCount écrit UNE fois en fin de plage
  //    (inobservable en cours de plage, loi 10). ──
  {
    const n = () => m.local.get(0, i32), bc = () => m.local.get(1, i32);
    m.addFunction('warmupRange', t([i32]), i32, [i32], m.block(null, [
      m.if(m.i32.or(m.i32.lt_s(n(), I(0)), m.i32.gt_s(n(), I(cap))), m.return(I(1))),
      m.if(m.i32.eqz(n()), m.return(I(0))), // no-op AVANT la sentinelle
      m.i32.store(4, 4, I(0), I(cap + 1)), // sentinelle warmup (le hoist WL du corps la voit)
      m.local.set(1, m.i32.load(0, 4, I(0))),
      m.call('stepRange', [bc(), m.i32.add(bc(), n()), I(layout.barBase), I(cap * 8)], none),
      // Consigné-3 (GO owner 2026-07-24) : warmupRange était le SEUL export exécutant le
      // corps sans re-zéro du scratch — un blob RESTAURÉ à scratch forgé le gardait sale
      // (violation de la lettre o4b « tout export return laisse scratch = 0 » ; value-inerte
      // — écrit-avant-lu — mais le memcmp du contrat cassait sur ce chemin). Même épilogue
      // que advance/warmup : l'invariant INERTE redevient vrai PARTOUT.
      ...scratchZero(),
      m.i32.store(0, 4, I(0), m.i32.add(bc(), n())),
      m.return(I(0)),
    ]));
  }

  m.addFunctionExport('run', 'run');
  m.addFunctionExport('advance', 'advance');
  m.addFunctionExport('reset', 'reset');
  m.addFunctionExport('warmup', 'warmup');
  m.addFunctionExport('beginWindow', 'beginWindow');
  m.addFunctionExport('warmupRange', 'warmupRange');

  if (!m.validate()) {
    m.dispose();
    return { error: 'module Binaryen invalide (bug émetteur — signaler)' };
  }
  // OPTIMISATION OBLIGATOIRE (décision owner 2026-07-03, DESIGN-flux-wasm-runtime §3) :
  // pipeline ÉPINGLÉ — O3 vitesse, shrink 0, fastMath(false) EXPLICITE (la ré-association
  // FP/FMA reste interdite §7.2), features MVP seules (aucune capacité non émise ne peut
  // être introduite par une passe). Sûre SANS confiance : la gate I7 re-valide CHAQUE
  // artefact optimisé contre l'oracle (§7.1 « agressif sans qu'on lui fasse confiance »),
  // le déterminisme ×2-process est testé sur CE pipeline, et la jambe O0≡O3 est asserée
  // dans la suite. Les états globaux binaryen sont re-posés à chaque émission (déterminisme).
  if (!opts?._noOptimize) {
    binaryen.setOptimizeLevel(3);
    binaryen.setShrinkLevel(0);
    binaryen.setFastMath(false);
    m.setFeatures(binaryen.Features.MVP);
    m.optimize();
    if (!m.validate()) {
      m.dispose();
      return { error: 'module Binaryen invalide POST-optimize (bug binaryen/émetteur — signaler)' };
    }
  }
  const bytes = m.emitBinary();
  m.dispose();
  const paramCells: ParamCell[] = res.knobs.map((k) => ({
    inputId: k.id,
    offset: layout.paramBase + k.cell * 8,
    lo: Number.isFinite(k.lo) ? k.lo : null,
    hi: Number.isFinite(k.hi) ? k.hi : null,
    def: k.def,
    ...(res.periodCells.has(k.cell) ? { period: true } : {}), // knob de PÉRIODE : valeur validée entière au run/reset
  }));
  // P3.1 : masque des PRIMAIRES réellement lues (usedCols ∩ {0..5}) — l'ordre de bit = index de
  // colonne. Les colonnes d'actif (≥6) sont EXCLUES du masque (phase 1 : upload d'actif intégral).
  let usedColsMask = 0;
  for (const c of usedCols) if (c < 6) usedColsMask |= 1 << c;
  return { bytes, layout, resolved: res, capacity: cap, paramCells, unrolledScans, fusedConds: cmpCond.size, fusedReads, usedColsMask };
}

// ── le corpus HOSTILE déterministe de la gate I7 ────────────────────────────

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

const FIXED_SEGS = 8 + 5 + 32 + 256 + 192 + 32 + 64 + 96 + 64 + 96 + 64 + 16 + 128;
/** zone M (quasi-constant piqué, revue pass-1) : 176 denses + 2 pics isolés espacés de
 * maxLen+41 + marge — adaptée pour que l'annulation catastrophique vv<0 du stdev soit
 * ATTEINTE à toute période résolue ≤ maxLen (prouvé par balayage dans la suite). */
function pegSegLength(maxLen: number): number {
  return 176 + 2 * (maxLen + 41) + 128;
}
export function gateCorpusLength(maxLen: number): number {
  // tête A2/A3/A4 (pass-2) : interruption de graine + graine PLATE (maxLen+2) + rampe ;
  // segment PROPRE ≥ le plus long kernel ; zone M (pass-1)
  return FIXED_SEGS + (maxLen + 2) + maxLen + 512 + pegSegLength(maxLen);
}

/** Corpus OHLCV hostile, déterministe (graine fixe), adapté au plus long kernel résolu :
 * trous (na en tête, dentelle, barres entières), ±Inf, plat (rsi→50), monotone (rsi→100),
 * demi-entiers (ties de round), −0, magnitudes 1e±9 (annulations de glissement),
 * 0xFFF8… BRUTS injectés au bit près (leçon étape-3 : la canonicalisation doit MORDRE). */
export function buildGateCorpus(maxLen: number, barStepSec: number = 60, seed: number = 0x5eed5): BarData {
  const L = gateCorpusLength(maxLen);
  const BSTEP = Number.isFinite(barStepSec) && barStepSec > 0 ? barStepSec : 60; // @clock : le pas amplifié fait CYCLER les unités dans le corpus
  const rnd = mulberry32(seed >>> 0);
  const close = new Float64Array(L), open = new Float64Array(L);
  const high = new Float64Array(L), low = new Float64Array(L);
  const volume = new Float64Array(L), time = new Float64Array(L);
  let p = 100;
  const setBar = (i: number, c: number) => {
    const o = p;
    p = c;
    open[i] = o; close[i] = c;
    high[i] = Math.max(o, c) + rnd(); low[i] = Math.min(o, c) - rnd();
    volume[i] = 500 + rnd() * 2000; time[i] = 1700000000 + i * BSTEP;
  };
  const holeBar = (i: number) => { open[i] = NaN; close[i] = NaN; high[i] = NaN; low[i] = NaN; volume[i] = NaN; time[i] = 1700000000 + i * BSTEP; };
  let i = 0;
  for (let k = 0; k < 8; k++) holeBar(i++); // A — trous de tête (graine jamais vue)
  // A2 — INTERRUPTION DE GRAINE AVEC PROGRÈS (pass-2, 3e sœur) : un trou à run=1 puis à
  // run=2 interrompt la graine de TOUT kernel (0 < run < p) — sans quoi le bras
  // « trou-pendant-graine » ne s'exécutait qu'à état déjà nul (mutant sans reset INVISIBLE
  // pour p ≤ 256, la graine se complétant avant la première dentelle).
  setBar(i++, 101); holeBar(i++); setBar(i++, 102); setBar(i++, 103); holeBar(i++);
  // A3 — GRAINE PLATE (pass-2, sœur rsiVal) : le trou final de A2 fait DÉMARRER la graine
  // ici ⇒ la fenêtre de graine du rsi est entièrement plate (avgGain=avgLoss=0 EXACTS) ⇒
  // le bras l<1e-15 ∧ g<1e-15 → 50 est ÉMIS à la graine, à TOUTE période. Toutes colonnes
  // pegées (un rsi(hl2)/rsi(high) hérite de la platitude — précédent zone M).
  for (let k = 0; k < maxLen + 2; k++) {
    open[i] = 250; close[i] = 250; high[i] = 250; low[i] = 250;
    volume[i] = 1000; time[i] = 1700000000 + i * BSTEP; i++;
  }
  // A4 — RAMPE STRICTEMENT MONOTONE (pegée) : après la graine plate, avgLoss vaut 0 EXACT
  // et le reste (l=0 à chaque barre) ⇒ le bras l<1e-15 ∧ g≥1e-15 → 100 est émis dès la
  // première hausse, à toute période.
  for (let k = 0; k < 32; k++) {
    const v = 250 + (k + 1) * 0.75;
    open[i] = v; close[i] = v; high[i] = v; low[i] = v;
    volume[i] = 1000 + k; time[i] = 1700000000 + i * BSTEP; i++;
  }
  p = close[i - 1];
  for (let k = 0; k < 256; k++) setBar(i++, Math.max(1, p + (rnd() - 0.5) * 4)); // B — marche normale
  for (let k = 0; k < 192; k++) { // C — dentelle : close na 1/5, barre entière na 1/16
    if (k % 16 === 7) { holeBar(i++); continue; }
    setBar(i, Math.max(1, p + (rnd() - 0.5) * 4));
    if (k % 5 === 2) close[i] = NaN;
    if (k % 11 === 3) volume[i] = NaN;
    i++;
  }
  for (let k = 0; k < 32; k++) { // D — ±Inf : close 1/3, volume 1/7 + high/low ISOLÉS 1/5 (l'autre jambe FINIE — kernels 2-séries h/l, ex. psar : le chemin « ±Inf=trou au gate » devient byte-vérifié par la gate, pas seulement les trous NaN pleine-barre)
    setBar(i, 100 + k);
    if (k % 3 === 0) close[i] = k % 2 ? -Infinity : Infinity;
    if (k % 7 === 2) volume[i] = Infinity;
    if (k % 5 === 1) high[i] = Infinity;
    else if (k % 5 === 4) low[i] = -Infinity;
    i++;
  }
  for (let k = 0; k < maxLen + 512; k++) setBar(i++, Math.max(1, p + (rnd() - 0.5) * 4)); // E — PROPRE (ré-amorce tout)
  for (let k = 0; k < 64; k++) setBar(i++, 250); // F — plat (rsi 50, stdev 0)
  for (let k = 0; k < 96; k++) setBar(i++, 250 + (k + 1) * 0.75); // G — monotone (rsi→100)
  for (let k = 0; k < 64; k++) { // H — ties (x.5 exacts), −0, ±0.5
    const v = k % 4 === 0 ? Math.floor(rnd() * 20) + 0.5 : k % 4 === 1 ? -(Math.floor(rnd() * 20) + 0.5) : k % 4 === 2 ? -0 : (k - 32) * 0.5;
    setBar(i, v); time[i] = k % 9 === 4 ? NaN : time[i]; i++; // + trous de time
  }
  p = 1e9;
  for (let k = 0; k < 96; k++) setBar(i++, Math.max(1, p + (rnd() - 0.5) * 150)); // I — magnitudes 1e9
  p = 1e-9;
  for (let k = 0; k < 64; k++) setBar(i++, Math.abs(p + (rnd() - 0.5) * 1e-10) + 1e-12); // J — magnitudes 1e-9
  p = 100;
  for (let k = 0; k < 16; k++) setBar(i++, Math.max(1, p + (rnd() - 0.5) * 4)); // K — support des NaN bruts
  const u = new BigUint64Array(close.buffer);
  u[i - 3] = 0xfff8000000000000n; // NaN négatif BRUT (x64 en fabrique — la canonicalisation doit mordre)
  u[i - 9] = 0x7ff8000000000001n; // payload non-canonique
  new BigUint64Array(volume.buffer)[i - 5] = 0xfff8000000000000n;
  // M — QUASI-CONSTANT PIQUÉ (finding pass-1) : peg + dither 1e-10 sur TOUTES les colonnes
  // (un kernel sur high/volume/expression dérivée hérite de la quasi-constance), pics FINIS
  // 1e6 (jamais Inf : Inf = trou, zéro débris d'annulation) — zone dense à pas premiers
  // (petites périodes) puis 2 pics ISOLÉS espacés de maxLen+41 (une fenêtre ≤ maxLen
  // traverse le pic puis redevient quasi-constante ⇒ Q−S²/P sous-déborde négatif et le
  // clamp vv<0 du stdev est MORDU — sans cette zone, un module sans clamp PASSAIT la gate).
  {
    const sparse = maxLen + 41;
    const segLen = pegSegLength(maxLen);
    const spike = new Set<number>();
    const primes = [3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41];
    let pos = 2, k = 0;
    while (pos < 176) { spike.add(pos); pos += primes[k % primes.length]; k++; }
    spike.add(176 + 64);
    spike.add(176 + 64 + sparse);
    for (let k2 = 0; k2 < segLen; k2++) {
      const dith = ((k2 * 7) % 13) * 1e-10;
      const v = spike.has(k2) ? 1e6 : 1 + dith;
      open[i] = v; close[i] = v; high[i] = v; low[i] = v;
      volume[i] = spike.has(k2) ? 1e9 : 1000 + dith;
      time[i] = 1700000000 + i * BSTEP;
      i++;
    }
    p = close[i - 1];
  }
  for (let k = 0; k < 96; k++) setBar(i++, Math.max(1, p + (rnd() - 0.5) * 4)); // L — queue propre
  // N — RÉGIMES EXTRÊMES (finding pass-B) : subnormaux (±MIN_VALUE, k·MIN) et near-overflow
  // (±MAX_VALUE, MAX/2…) — les mensonges MULTI-ARRONDI ((x·0.5)·2→x, (x/2)·2→x, (x·2)/2→x)
  // ne divergent QUE dans ces régimes ; sans ces barres la gate était AVEUGLE à la classe
  // (3 menteuses survivaient, revue pass-B). Longueur CONSTANTE : 32 barres prises sur la
  // queue L (128 → 96+32) ⇒ gateLen, cap et les octets émis STRICTEMENT inchangés.
  {
    const MINV = Number.MIN_VALUE, MAXV = Number.MAX_VALUE;
    const EXTREMES = [
      MINV, -MINV, 3 * MINV, -7 * MINV, 2.5e-323, -1.5e-323, 4.9e-324, 12 * MINV,
      MAXV, -MAXV, MAXV / 2, -MAXV / 2, MAXV / 4, 1.5e308, -1.7e308, 8.98846567431158e307,
      MINV, MAXV, -MINV, -MAXV, 5e-323, MAXV / 8, 2 * MINV, -MAXV / 4,
      1e-320, -1e-320, 1.2e308, -1.3e308, 6 * MINV, MAXV / 2, -9 * MINV, 1.79e308,
    ];
    for (let k = 0; k < 32; k++) {
      const v = EXTREMES[k];
      // toutes colonnes pegées au régime (un kernel sur high/hl2/volume hérite — précédent
      // zone M) ; volume alterne subnormal/near-overflow/normal (kernels sur volume)
      open[i] = k % 4 === 1 ? -v : v; close[i] = v; high[i] = v; low[i] = v;
      volume[i] = k % 3 === 0 ? MINV * (k + 1) : k % 3 === 1 ? MAXV / (k + 1) : 1000;
      time[i] = 1700000000 + i * BSTEP; i++;
    }
  }
  return { time, open, high, low, close, volume };
}

/** corpus COURT à GRAINE MIXTE (revue pass-3, 4e sœur) : zigzag d'amplitudes INÉGALES dès
 * la barre 0 — la fenêtre de graine de TOUT kernel (∀p) porte des gains ET des pertes
 * déséquilibrés (g ≠ l, max ≥ 1e-15) ⇒ le split gain/perte de la graine rsi et le
 * pushCount du ring de variations deviennent OBSERVABLES. Le corpus PRINCIPAL sème PLAT
 * (bras 50) : les deux graines coexistent par MULTI-RUN de la gate (run() re-seed),
 * jamais par compromis sur un seul flux. */
export function buildMixedSeedCorpus(maxLen: number, barStepSec: number = 60, seed: number = 0xa11ce): BarData {
  const L = maxLen + 32;
  const BSTEP = Number.isFinite(barStepSec) && barStepSec > 0 ? barStepSec : 60;
  const rnd = mulberry32(seed >>> 0);
  const close = new Float64Array(L), open = new Float64Array(L);
  const high = new Float64Array(L), low = new Float64Array(L);
  const volume = new Float64Array(L), time = new Float64Array(L);
  let c = 500;
  for (let i = 0; i < L; i++) {
    const o = c;
    const amp = 0.5 + rnd() * 2;
    c = i % 2 ? c - amp * 0.7 : c + amp * 1.3; // hausses et baisses ALTERNÉES, échelles inégales
    open[i] = o; close[i] = c;
    high[i] = Math.max(o, c) + rnd(); low[i] = Math.min(o, c) - rnd();
    volume[i] = 800 + rnd() * 400; time[i] = 1700000000 + i * BSTEP;
  }
  return { time, open, high, low, close, volume };
}

// ── D1 : corpus SEGMENTÉ multi-régime (@clock fine + grosse dans un même script) ──────────

const CORPUS_T0 = 1700000000; // base de temps de buildGateCorpus/buildMixedSeedCorpus

/** Concatène un corpus par segment (chacun = le corpus COMPLET du builder à SON pas), times
 * STRICTEMENT monotones au raccord : le segment k démarre à lastTime + son pas — et, si
 * `alignStep` est posé (couverture des commits coïncidents), QUATRE de ses barres AVANT la
 * prochaine frontière de la clock la plus grosse (bucketStart(t)+step − 4×pas), pour qu'au
 * moins un commit de la grosse tombe DANS le régime fin. Mono-segment = le builder TEL QUEL
 * (byte-identique). Colonnes de valeurs copiées au BIT près (payloads NaN bruts préservés) ;
 * les times décalés préservent les trous (NaN reste NaN canonique). */
function concatCorpusSegments(segments: readonly GateCorpusSegment[], seed: number, build: (maxLen: number, barStepSec: number, seed: number) => BarData): BarData {
  if (segments.length === 0) return build(2, 60, seed); // défensif — jamais émis par resolveDag
  if (segments.length === 1) return build(segments[0].maxLen, segments[0].barStepSec, seed);
  const parts = segments.map((s) => build(s.maxLen, s.barStepSec, seed));
  const total = parts.reduce((t, p) => t + p.time.length, 0);
  const out: BarData = {
    time: new Float64Array(total), open: new Float64Array(total), high: new Float64Array(total),
    low: new Float64Array(total), close: new Float64Array(total), volume: new Float64Array(total),
  };
  let off = 0, lastTime = 0;
  for (let k = 0; k < parts.length; k++) {
    const p = parts[k], s = segments[k], n = p.time.length;
    const bs = Number.isFinite(s.barStepSec) && s.barStepSec > 0 ? s.barStepSec : 60; // miroir de la garde du builder
    let start = CORPUS_T0;
    if (k > 0) {
      const base = lastTime + bs; // raccord RÉGULIER : un pas de barre PLEIN (jamais de barre dégénérée)
      start = base;
      const as = s.alignStep;
      // L'alignement n'a de SENS que si la grille d'ancrage est plus GROSSIÈRE que le pas de
      // barre (« 4 barres AVANT la frontière ») — vrai par CONSTRUCTION pour tout plan
      // légitime (alignStep = la clock la plus grosse ; bs ≤ minStep/8 < alignStep) : la garde
      // `as >= bs` ne mord donc QUE sur un plan FORGÉ (repli = raccord régulier). L'ancre
      // candidate vit dans (lastTime, lastTime+as] ; si elle tombe SOUS le raccord régulier
      // (frontière trop proche), on prend la SUIVANTE (≤ 1 tour, as ≥ bs) — on garde ainsi
      // l'alignement ET le raccord régulier, sans jamais reculer.
      if (as !== undefined && Number.isFinite(as) && as >= bs) {
        let cand = clockBucketStart(lastTime + 4 * bs, as, s.alignMon ?? false) + as - 4 * bs;
        while (cand < base) cand += as;
        start = cand;
      }
    }
    const delta = start - CORPUS_T0;
    for (let i = 0; i < n; i++) { const t = p.time[i]; out.time[off + i] = t === t ? t + delta : NaN; }
    for (const f of ['open', 'high', 'low', 'close', 'volume'] as const) {
      // copie au BIT près (les payloads NaN BRUTS 0xFFF8…/0x7FF8…01 du corpus doivent survivre)
      new BigUint64Array(out[f].buffer).set(new BigUint64Array(p[f].buffer, p[f].byteOffset, p[f].length), off);
    }
    lastTime = start + (n - 1) * bs;
    off += n;
  }
  return out;
}

/** Corpus de gate MULTI-RÉGIME (D1) : concaténation du corpus hostile complet par segment
 * (`planGateSegments`) — chaque clock cycle ≥ (période+2) fois dans SON segment, la gate
 * n'est jamais vacueuse, et le total reste ≪ CAP_MAX là où l'ancien pas unique explosait. */
export function buildGateCorpusSegments(segments: readonly GateCorpusSegment[], seed: number = 0x5eed5): BarData {
  return concatCorpusSegments(segments, seed, buildGateCorpus);
}

/** miroir GRAINE MIXTE du corpus segmenté (mêmes segments, graine mixte inchangée). */
export function buildMixedSeedCorpusSegments(segments: readonly GateCorpusSegment[], seed: number = 0xa11ce): BarData {
  return concatCorpusSegments(segments, seed, buildMixedSeedCorpus);
}

/** T2 : colonnes d'actifs HOSTILES du corpus de gate — un corpus complet par clé (graine
 * dérivée DÉTERMINISTE de l'index de clé triée), mêmes zones (trous de tête = warm-up as-of,
 * dentelle NaN, ±Inf, régimes extrêmes) et MÊMES segments @clock (D1 : times alignés au
 * primaire par construction). L'oracle interp et le candidat wasm lisent le MÊME objet.
 * `mixed` bascule sur le corpus court à graine mixte. */
function corpusAssets(resolved: Resolved, mixed: boolean): Record<string, BarData> | undefined {
  const keys = resolved.assetKeys;
  if (keys.length === 0) return undefined;
  const out: Record<string, BarData> = {};
  keys.forEach((k, i) => {
    const seed = ((mixed ? 0xa11ce : 0x5eed5) ^ (0x9e3779b9 * (i + 1))) >>> 0;
    out[k] = resolved.clkSegments !== null
      ? (mixed ? buildMixedSeedCorpusSegments(resolved.clkSegments, seed) : buildGateCorpusSegments(resolved.clkSegments, seed))
      : (mixed ? buildMixedSeedCorpus(resolved.maxLen, 60, seed) : buildGateCorpus(resolved.maxLen, 60, seed));
  });
  return out;
}

/** le corpus de gate du programme RÉSOLU (+ colonnes d'actifs T2) : mono-corpus historique
 * sans clock, concaténation MULTI-RÉGIME (D1) sinon — un objet PARTAGÉ oracle/candidat. */
function gateCorpusOf(resolved: Resolved): BarData {
  const c = resolved.clkSegments !== null ? buildGateCorpusSegments(resolved.clkSegments) : buildGateCorpus(resolved.maxLen);
  c.assets = corpusAssets(resolved, false);
  return c;
}

/** miroir graine MIXTE de gateCorpusOf. */
function mixedCorpusOf(resolved: Resolved): BarData {
  const c = resolved.clkSegments !== null ? buildMixedSeedCorpusSegments(resolved.clkSegments) : buildMixedSeedCorpus(resolved.maxLen);
  c.assets = corpusAssets(resolved, true);
  return c;
}

/** T2 : la barre d'actifs ALIGNÉE au tick i (couture live de la gate). */
function assetBarsAt(assets: Record<string, BarData> | undefined, keys: readonly string[], i: number): Record<string, { time: number; open: number; high: number; low: number; close: number; volume: number }> | undefined {
  if (!assets || keys.length === 0) return undefined;
  const out: Record<string, { time: number; open: number; high: number; low: number; close: number; volume: number }> = {};
  for (const k of keys) {
    const a = assets[k];
    out[k] = { time: a.time[i], open: a.open[i], high: a.high[i], low: a.low[i], close: a.close[i], volume: a.volume[i] };
  }
  return out;
}

// ── la gate I7 : oracle interpréteur ↔ candidat wasm, à l'octet ─────────────

export function firstDiff(a: Float64Array, b: Float64Array): number { // export TEST-ONLY (R53-Z7 : pin barre-0 du juge de gate)
  const ua = new BigUint64Array(a.buffer, a.byteOffset, a.length);
  const ub = new BigUint64Array(b.buffer, b.byteOffset, b.length);
  for (let i = 0; i < ua.length; i++) if (ua[i] !== ub[i]) return i;
  return a.length === b.length ? -1 : Math.min(a.length, b.length);
}

function hex(v: number): string { return bitsOf(v).toString(16).padStart(16, '0'); }

function compareSinks(oracle: RunResult, cand: WasmRunOk, what: string): string | null {
  for (let s = 0; s < oracle.sinks.length; s++) {
    const os = oracle.sinks[s], cs = cand.sinks[s];
    for (let c = 0; c < os.columns.length; c++) {
      const d = firstDiff(os.columns[c], cs.columns[c]);
      if (d >= 0) {
        return `gate I7 (${what}) : divergence sink ${s} (${os.s}) col ${c} barre ${d} — oracle ${hex(os.columns[c][d])} ≠ wasm ${hex(cs.columns[c][d])}`;
      }
    }
  }
  return null;
}

// ── compilation validée : émettre + instancier + GATER (bloquant) ───────────

/** Plan d'optimisation §7.1 (compile-time, worker/node — JAMAIS le serve interp éditeur). */
interface OptPlan {
  emitDag: Dag;
  /** id-opt → id-O0, restreint aux nœuds `input` (BIJECTIF par la garde ABI d'optimizeDag) —
   * sert à réexprimer knobs[].id et paramCells.inputId dans les ids du dag d'ENTRÉE. */
  knobIdBack: Map<number, number>;
  remap: ReadonlyMap<number, number>;
}

/** Décide l'optimisation : `{}` = inactive (identité/level 0/table vide) ; `optDiag` seul =
 * l'optimiseur s'est ÉCARTÉ de lui-même (panne interne) — on compile O0 et on le remonte. */
function planOpt(dag: Dag, opts?: Pick<WasmCompileOpts, 'optLevel' | '_optRules' | 'nMax'> & { maxNodes?: number }): OptPlan | { optDiag?: string } {
  const rules = opts?._optRules ?? T1_RULES;
  if ((opts?.optLevel ?? 1) === 0 || rules.length === 0) return {};
  // nMax/maxNodes de la CIBLE threadés au post-shape de l'optimiseur (finding pass-2
  // M2b-1) — sinon délai serveur ou merged légitimes ⇒ optimiseur désarmé + optDiag spurieux
  const r = optimizeDag(dag, { rules, nMax: opts?.nMax, maxNodes: opts?.maxNodes });
  if (r.stats.failed !== undefined) return { optDiag: `optimiseur écarté (${r.stats.failed})` };
  if (!r.changed) return {};
  const knobIdBack = new Map<number, number>();
  for (const n of dag.nodes) {
    if (n.o.op === 'input') knobIdBack.set(r.remap.get(n.id) as number, n.id);
  }
  return { emitDag: r.dag, knobIdBack, remap: r.remap };
}

/** Traduit les réglages keyed ids-O0 vers les ids du dag optimisé (émission). Sonde les
 * nœuds `input` du dag-O0 via inputs.get — JAMAIS d'itération d'inputs : le contrat
 * historique (garde « options forgées ») n'exige que `get` callable (un pseudo-Map non
 * itérable doit rester servable — finding du test totalité pass-5 à l'activation T1). */
function translateInputs(dag: Dag, inputs: ReadonlyMap<number, number> | undefined, remap: ReadonlyMap<number, number>): Map<number, number> | undefined {
  if (!inputs) return undefined;
  const out = new Map<number, number>();
  for (const n of dag.nodes) {
    if (n.o.op !== 'input') continue;
    const v = inputs.get(n.id);
    if (v === undefined) continue;
    const nid = remap.get(n.id);
    if (nid !== undefined) out.set(nid, v);
  }
  return out;
}

/** Compile + gate I7 en mode CONST exclusivement (les inputs sont foldés en constantes —
 * le chemin éditeur/service). Le mode RUNTIME (bloc de knobs + setParams) passe par
 * compileDagWasmPack, qui ajoute le SWEEP de params à la gate ; `mode` est retiré du type
 * ICI pour qu'un appelant ne puisse pas le passer en croyant qu'il est honoré (il ne l'était
 * pas — piège vécu, verrou L6). */
/** maxLen (P4-A F4) : la période/délai RÉEL max du programme RÉSOLU (const : inputs foldés aux
 * défauts/overrides — resolveDag.maxLen, plancher 2 du corpus de gate). Un pack SCELLÉ doit
 * enregistrer CE maxLen au manifeste, pas la borne du knob que le scellage vient d'effacer. */
export function compileDagWasm(dag: Dag, opts?: Omit<WasmCompileOpts, 'mode'>): { ok: true; mod: CompiledFlux; maxLen: number; unrolledScans: number; fusedConds: number; fusedReads: number; optDiag?: string } | RunError {
  { const ke = sinkKindsErrorOf(dag); if (ke !== null) return { ok: false, error: ke }; } // R20-Z7
  // garde de FORME en tête (finding pass-B, miroir compileDagWasmPack) : un dag forgé doit
  // être rejeté AVANT planOpt/optimizeDag — même message que la re-validation d'emitDagWasm
  const shape = validateDagShape(dag, opts?.nMax);
  if (shape) return { ok: false, error: shape };
  if (opts?.inputs !== undefined && typeof opts.inputs?.get !== 'function') {
    return { ok: false, error: 'options forgées : inputs doit être une Map (get callable)' };
  }
  // data forgée (pass-6) : lue AVANT le garde de run() (dimensionnement de capacité + oracle)
  if (opts?.data !== undefined && (!opts.data || !(opts.data.close instanceof Float64Array))) {
    return { ok: false, error: 'options forgées : data doit être un BarData (close Float64Array)' };
  }
  if (opts?.capacity !== undefined && (!Number.isInteger(opts.capacity) || opts.capacity < 0)) {
    return { ok: false, error: `options forgées : capacity ${opts.capacity} (entier ≥ 0 exigé)` };
  }

  // Une TENTATIVE = émission(emitDag) + attach + gate I7. L'oracle de la gate est TOUJOURS
  // interp(dag-O0) (la sémantique de RÉFÉRENCE §7.1) : une seule comparaison couvre
  // l'optimiseur ET l'émetteur ; un échec avec opt actif est bissecté par le retry O0.
  const attempt = (emitDag: Dag, emitInputs: ReadonlyMap<number, number> | undefined): { ok: true; mod: CompiledFlux; maxLen: number; unrolledScans: number; fusedConds: number; fusedReads: number } | RunError => {
    const emitted = emitDagWasm(emitDag, {
      inputs: emitInputs,
      capacity: Math.max(opts?.capacity ?? 0, opts?.data?.close.length ?? 0),
      nMax: opts?.nMax,
    });
    if ('error' in emitted) return { ok: false, error: emitted.error };
    const { bytes, layout, resolved, capacity: cap } = emitted;

    // méta SÉRIALISABLE (étape 6) : offsets de colonnes précalculés par sink — le runtime
    // (wasm-run.ts, browser-safe) n'a besoin ni du Dag ni du Layout ; le handle node et le
    // handle navigateur sortent du MÊME attachCompiledFlux (la gate valide le code qui sert)
    const meta: CompiledMeta = {
      capacity: cap,
      pages: layout.pages,
      totalBytes: layout.totalBytes,
      stateBytes: layout.stateBytes,
      barBase: layout.barBase,
      sinkColumnCount: layout.uniqueDeps.length,
      usedCols: emitted.usedColsMask, // P3.1 : masque des primaires lues (live/gate) — run() élague la copie d'entrée
      sinks: emitDag.sinks.map((k) => ({
        s: k.s, label: k.label, kinds: metaSafeKinds(k.kinds), names: k.names,
        colOffsets: k.deps.map((d) => layout.colBase.get(d) as number),
      })),
      ...(emitted.paramCells.length ? { paramCells: emitted.paramCells } : {}), // vide en mode const (éditeur)
      ...(resolved.assetKeys.length ? { assetKeys: resolved.assetKeys } : {}), // T2 : ordre = layout des colonnes d'actifs
    };
    const det: DetImports = { ...defaultDetImports(), ...(opts?._imports ?? {}) };
    const attached = attachCompiledFlux(bytes as Uint8Array, meta, det, opts?.nMax);
    if (!attached.ok) return attached;
    const handle = attached.mod;

    // ── GATE I7 — l'oracle est l'interpréteur sur le dag-O0 ; divergence = tentative REJETÉE ──
    const corpus = gateCorpusOf(resolved); // D1 : segmenté multi-régime si @clock (+ actifs T2)
    const oracle = runDag(dag, corpus, opts?.inputs, opts?.nMax);
    if (!oracle.ok) return { ok: false, error: `gate I7 : l'oracle interpréteur rejette — ${oracle.error}` };
    const batch = handle.run(corpus);
    if (!batch.ok) return { ok: false, error: `gate I7 : le candidat wasm rejette — ${batch.error}` };
    let err = compareSinks(oracle, batch, 'batch');
    if (err) return { ok: false, error: err };
    // passe LIVE : la couture advance (params directs) sous la même gate
    handle.reset();
    const n = corpus.close.length;
    for (let i = 0; i < n; i++) {
      handle.advance({ time: corpus.time[i], open: corpus.open[i], high: corpus.high[i], low: corpus.low[i], close: corpus.close[i], volume: corpus.volume[i], assets: assetBarsAt(corpus.assets, resolved.assetKeys, i) });
    }
    err = compareSinks(oracle, { ok: true, sinks: handle.sinkColumns() }, 'live');
    if (err) return { ok: false, error: err };
    // passe GRAINE MIXTE (pass-3) : run() re-seed — la graine plate du corpus principal
    // (bras 50) et la graine mixte (split g/l + pushCount observables) coexistent par
    // multi-run, sans compromis sur un seul flux
    const mixed = mixedCorpusOf(resolved); // D1 : mêmes segments, graine mixte (+ actifs T2)
    const oracleMixed = runDag(dag, mixed, opts?.inputs, opts?.nMax);
    if (!oracleMixed.ok) return { ok: false, error: `gate I7 (graine mixte) : l'oracle rejette — ${oracleMixed.error}` };
    const candMixed = handle.run(mixed);
    if (!candMixed.ok) return { ok: false, error: `gate I7 (graine mixte) : ${candMixed.error}` };
    err = compareSinks(oracleMixed, candMixed, 'graine mixte');
    if (err) return { ok: false, error: err };
    handle.gate = { bars: n, mixedBars: mixed.close.length, sinkColumns: layout.uniqueDeps.length, liveChecked: true, realDataChecked: false };
    // données réelles (§7.2) si fournies
    if (opts?.data) {
      const real = runDag(dag, opts.data, opts?.inputs, opts?.nMax);
      if (!real.ok) return { ok: false, error: `gate I7 (données réelles) : l'oracle rejette — ${real.error}` };
      const candReal = handle.run(opts.data);
      if (!candReal.ok) return { ok: false, error: `gate I7 (données réelles) : ${candReal.error}` };
      err = compareSinks(real, candReal, 'données réelles');
      if (err) return { ok: false, error: err };
      handle.gate.realDataChecked = true;
    }
    handle.reset(); // l'instance validée est rendue PROPRE
    return { ok: true, mod: handle, maxLen: resolved.maxLen, unrolledScans: emitted.unrolledScans, fusedConds: emitted.fusedConds, fusedReads: emitted.fusedReads };
  };

  const plan = planOpt(dag, opts);
  if ('emitDag' in plan) {
    const r = attempt(plan.emitDag, translateInputs(dag, opts?.inputs, plan.remap));
    if (r.ok) return r;
    // FALLBACK §7.1 : l'artefact optimisé a divergé (optimiseur ou émetteur-sur-dag-opt) —
    // servir O0 (« jamais pire qu'aujourd'hui ») + optDiag ; la suite de tests traite tout
    // fallback comme un ÉCHEC (silencieux-correct en produit, bruyant en CI).
    const r0 = attempt(dag, opts?.inputs);
    if (!r0.ok) return r0; // vrai échec émetteur/gate — comportement inchangé
    return { ok: true, mod: r0.mod, maxLen: r0.maxLen, unrolledScans: r0.unrolledScans, fusedConds: r0.fusedConds, fusedReads: r0.fusedReads, optDiag: `optimiseur écarté (gate) : ${r.error}` };
  }
  const r0 = attempt(dag, opts?.inputs);
  if (!r0.ok || plan.optDiag === undefined) return r0;
  return { ok: true, mod: r0.mod, maxLen: r0.maxLen, unrolledScans: r0.unrolledScans, fusedConds: r0.fusedConds, fusedReads: r0.fusedReads, optDiag: plan.optDiag };
}

// ── compilation de PACK : module param-RUNTIME + gate à SWEEP de params (§2.3) ──

/** combos de balayage (§2.3) : par knob {défaut, lo, hi, 2 échantillons} — int arrondi
 *  (période, checkLen exige entier), float brut (facteur) ; cartésien capé à 32 combos. */
export function buildParamSweep(knobs: KnobDesc[]): Map<number, number>[] {
  if (knobs.length === 0) return [new Map()];
  const perKnob = knobs.map((k) => {
    const lo = Number.isFinite(k.lo) ? k.lo : (k.kind === 'int' ? 2 : 0.1);
    const hi = Number.isFinite(k.hi) ? k.hi : Math.min(RUNTIME_CORPUS_CEIL, Math.max(lo + 1, Math.round(k.def * 4) || 200));
    const R = k.kind === 'int' ? (v: number) => Math.round(v) : (v: number) => v;
    const s = new Set<number>([k.def, lo, hi, R(lo + (hi - lo) * 0.33), R(lo + (hi - lo) * 0.66)]);
    return [...s].filter((v) => Number.isFinite(v));
  });
  let combos: number[][] = [[]];
  for (const vals of perKnob) {
    const next: number[][] = [];
    for (const c of combos) for (const v of vals) { if (next.length < 256) next.push([...c, v]); }
    combos = next;
  }
  return combos.slice(0, 32).map((c) => new Map(knobs.map((k, i) => [k.id, c[i]])));
}

/** compile un module param-RUNTIME (pack) et le GATE sur TOUT le sweep (batch+live+mixte,
 *  à l'octet vs l'interpréteur par combo) — UN module sert tous les réglages. Divergence =
 *  compilation BLOQUÉE. Renvoie le handle gaté + ses knobs (schéma de params du manifeste).
 *  Optimiseur §7.1 : mêmes règles que compileDagWasm (oracle = interp(dag-O0) par combo,
 *  fallback O0 + optDiag) ; knobs[].id et paramCells.inputId restent en ids du dag d'ENTRÉE. */
export function compileDagWasmPack(dag: Dag, opts?: Pick<WasmCompileOpts, 'capacity' | '_imports' | 'nMax' | 'optLevel' | '_optRules'>): { ok: true; mod: CompiledFlux; knobs: KnobDesc[]; sweep: number; unrolledScans: number; fusedConds: number; fusedReads: number; optDiag?: string } | RunError {
  { const ke = sinkKindsErrorOf(dag); if (ke !== null) return { ok: false, error: ke }; } // R20-Z7
  const shape = validateDagShape(dag, opts?.nMax);
  if (shape) return { ok: false, error: shape };

  const attempt = (emitDag: Dag, knobIdBack: Map<number, number> | null): { ok: true; mod: CompiledFlux; knobs: KnobDesc[]; sweep: number; unrolledScans: number; fusedConds: number; fusedReads: number } | RunError => {
    const emitted = emitDagWasm(emitDag, { capacity: opts?.capacity, mode: 'runtime', nMax: opts?.nMax });
    if ('error' in emitted) return { ok: false, error: emitted.error };
    const { bytes, layout, resolved } = emitted;
    // surfaces publiques en ids-O0 (knobIdBack bijectif — garde ABI d'optimizeDag) : le
    // schéma de knobs (manifeste/UI) ET paramCells.inputId (setParams) parlent au dag
    // d'ENTRÉE ; les combos du sweep servent alors l'oracle ET setParams sans traduction.
    const knobsPub = knobIdBack ? resolved.knobs.map((k) => ({ ...k, id: knobIdBack.get(k.id) ?? k.id })) : resolved.knobs;
    const paramCells = knobIdBack ? emitted.paramCells.map((c) => ({ ...c, inputId: knobIdBack.get(c.inputId) ?? c.inputId })) : emitted.paramCells;
    const meta: CompiledMeta = {
      capacity: emitted.capacity, pages: layout.pages, totalBytes: layout.totalBytes, stateBytes: layout.stateBytes,
      barBase: layout.barBase, sinkColumnCount: layout.uniqueDeps.length,
      sinks: emitDag.sinks.map((k) => ({ s: k.s, label: k.label, kinds: metaSafeKinds(k.kinds), names: k.names, colOffsets: k.deps.map((d) => layout.colBase.get(d) as number) })),
      ...(paramCells.length ? { paramCells } : {}),
      ...(resolved.assetKeys.length ? { assetKeys: resolved.assetKeys } : {}), // T2
    };
    const det: DetImports = { ...defaultDetImports(), ...(opts?._imports ?? {}) };
    const attached = attachCompiledFlux(bytes as Uint8Array, meta, det, opts?.nMax);
    if (!attached.ok) return attached;
    const handle = attached.mod;

    const combos = buildParamSweep(knobsPub);
    const corpus = gateCorpusOf(resolved); // D1 : segmenté multi-régime si @clock (+ actifs T2)
    const mixed = mixedCorpusOf(resolved); // D1 : mêmes segments, graine mixte (+ actifs T2)
    let gated = 0;
    for (const combo of combos) {
      const tag = `[${knobsPub.map((k) => combo.get(k.id)).join(',')}]`;
      const oracle = runDag(dag, corpus, combo, opts?.nMax);
      if (!oracle.ok) continue; // combo hors-domaine (interp rejette) — non gatable, sauté
      handle.setParams(combo);
      const cand = handle.run(corpus);
      if (!cand.ok) return { ok: false, error: `gate pack (batch ${tag}) : ${cand.error}` };
      let err = compareSinks(oracle, cand, `batch ${tag}`);
      if (err) return { ok: false, error: err };
      handle.setParams(combo); handle.reset(); // live : la couture advance, mêmes params
      for (let i = 0; i < corpus.close.length; i++) handle.advance({ time: corpus.time[i], open: corpus.open[i], high: corpus.high[i], low: corpus.low[i], close: corpus.close[i], volume: corpus.volume[i], assets: assetBarsAt(corpus.assets, resolved.assetKeys, i) });
      err = compareSinks(oracle, { ok: true, sinks: handle.sinkColumns() }, `live ${tag}`);
      if (err) return { ok: false, error: err };
      const om = runDag(dag, mixed, combo, opts?.nMax); // graine mixte
      if (om.ok) {
        handle.setParams(combo);
        const cm = handle.run(mixed);
        if (!cm.ok) return { ok: false, error: `gate pack (mixte ${tag}) : ${cm.error}` };
        err = compareSinks(om, cm, `mixte ${tag}`);
        if (err) return { ok: false, error: err };
      }
      gated++;
    }
    if (gated === 0) return { ok: false, error: 'gate pack : aucun combo gatable (bornes de knobs invalides ?)' };
    handle.gate = { bars: corpus.close.length, mixedBars: mixed.close.length, sinkColumns: layout.uniqueDeps.length, liveChecked: true, realDataChecked: false };
    // audit deferred M3 : le sweep laissait son DERNIER combo dans les cellules de params
    // (reset() les préserve par design M5) — un consommateur runtime qui omettait
    // setParams tournait avec des valeurs de sweep arbitraires. Contrat rendu prévisible :
    // post-compile, les cellules portent les DÉFAUTS du programme.
    // R48-Z7 PILOTE : reset() fait un throw CONTRÔLÉ (miroir restore) sur une période
    // invalide — un DÉFAUT forgé non-fini (def: NaN, inatteignable depuis la source :
    // l'infer rejette tout défaut non-fini) passait le sweep (combos lo..hi FINIS, gated>0)
    // puis explosait ICI, seule jambe discordante (wasm/merged rejettent via l'oracle).
    // La frontière compile CONSOMME le throw contrôlé → RunError (totalité, jamais un throw).
    try {
      handle.setParams(new Map(knobsPub.map((k) => [k.id, k.def])));
      handle.reset();
    } catch (e) {
      return { ok: false, error: `pack : défauts du programme invalides à l'instanciation — ${e instanceof Error ? e.message : String(e)}` };
    }
    return { ok: true, mod: handle, knobs: knobsPub, sweep: gated, unrolledScans: emitted.unrolledScans, fusedConds: emitted.fusedConds, fusedReads: emitted.fusedReads };
  };

  const plan = planOpt(dag, opts);
  if ('emitDag' in plan) {
    const r = attempt(plan.emitDag, plan.knobIdBack);
    if (r.ok) return r;
    const r0 = attempt(dag, null); // fallback §7.1 : servir O0 + optDiag (jamais bloquer)
    if (!r0.ok) return r0;
    return { ...r0, optDiag: `optimiseur écarté (gate) : ${r.error}` };
  }
  const r0 = attempt(dag, null);
  if (!r0.ok || plan.optDiag === undefined) return r0;
  return { ...r0, optDiag: plan.optDiag };
}

// ── compilation d'un SET CO-ACTIF (§7.1 T2, M2b) : un module pour N scripts ──

/** Compile N scripts co-actifs en UN module (mergeDags → T1 → émission const-mode) et le
 *  GATE PAR SCRIPT : l'oracle de chaque script est son interp SOLO (dag_i-O0, réglages
 *  propres) comparé à SA TRANCHE de sinks du module merged — batch, live et graine mixte,
 *  à l'octet. C'est LA relation métamorphique co-actif ≡ solo (M2a) élevée en gate de
 *  compile : jamais interp(merged) (pas d'OOM oracle), et une divergence nomme le script.
 *  Fallback §7.1 : l'optimiseur écarté ⇒ merged-O0 servi + optDiag (politique owner).
 *  `inputsPerScript[i]` = réglages du script i dans SES ids (traduits via MergedScript.remap).
 *  Le retour expose `scripts` (tranches + remaps) — le démux du service (M2b-2). */
export function compileMergedDagWasm(
  dags: readonly Dag[],
  opts?: Pick<WasmCompileOpts, 'capacity' | 'nMax' | '_imports' | 'optLevel' | '_optRules'> & { inputsPerScript?: ReadonlyArray<ReadonlyMap<number, number> | undefined> },
): { ok: true; mod: CompiledFlux; scripts: MergedScript[]; unrolledScans: number; fusedConds: number; fusedReads: number; optDiag?: string } | RunError {
  if (opts?.capacity !== undefined && (!Number.isInteger(opts.capacity) || opts.capacity < 0)) {
    return { ok: false, error: `options forgées : capacity ${opts.capacity} (entier ≥ 0 exigé)` };
  }
  if (opts?.inputsPerScript !== undefined && !Array.isArray(opts.inputsPerScript)) {
    return { ok: false, error: 'options forgées : inputsPerScript doit être un tableau (un Map|undefined par script)' };
  }
  // R23-Z7 : la VOIE manquante de la garde R20 — merged n'appelait pas sinkKindsErrorOf et
  // ACCEPTAIT (meta émise, artefact gate-passé) les kinds forgés que compile/pack rejettent ;
  // pré-R22 il THROWait ici, la normalisation metaSafeKinds a converti ce throw en accept.
  // Un `dags` non-tableau saute la boucle : mergeDags répond comme avant (comportement historique).
  if (Array.isArray(dags)) {
    for (let i = 0; i < dags.length; i++) {
      const ke = sinkKindsErrorOf(dags[i]);
      if (ke !== null) return { ok: false, error: dags.length > 1 ? `${ke} — script ${i}` : ke };
    }
  }
  const m = mergeDags(dags, opts?.nMax);
  if (!m.ok) return { ok: false, error: m.error };
  // réglages par script → Map GLOBALE (ids du merged) ; les knobs ne sont jamais consés ⇒ 0 collision
  const globalInputs = new Map<number, number>();
  for (let i = 0; i < dags.length; i++) {
    const inp = opts?.inputsPerScript?.[i];
    if (inp === undefined) continue;
    if (typeof inp?.get !== 'function') return { ok: false, error: `options forgées : inputsPerScript[${i}] doit être une Map (get callable)` };
    for (const n of dags[i].nodes) {
      if (n.o.op !== 'input') continue;
      const v = inp.get(n.id);
      if (v === undefined) continue;
      const gid = m.scripts[i].remap.get(n.id);
      if (gid !== undefined) globalInputs.set(gid, v);
    }
  }
  const mergedMaxNodes = N_ACTIVE_MAX * MAX_NODES; // borne GLOBALE (mergeDags l'a déjà validée)

  const attempt = (emitDag: Dag, emitInputs: ReadonlyMap<number, number> | undefined): { ok: true; mod: CompiledFlux; unrolledScans: number; fusedConds: number; fusedReads: number } | RunError => {
    const emitted = emitDagWasm(emitDag, { inputs: emitInputs, capacity: opts?.capacity, nMax: opts?.nMax, maxNodes: mergedMaxNodes });
    if ('error' in emitted) {
      // chemin d'ERREUR seulement : identifier le(s) script(s) fautif(s) par émission SOLO
      // (un réglage invalide dans UN script rejette le merged entier — nommer le coupable)
      const guilty: number[] = [];
      for (let i = 0; i < dags.length; i++) {
        const solo = emitDagWasm(dags[i], { inputs: opts?.inputsPerScript?.[i], nMax: opts?.nMax });
        if ('error' in solo) guilty.push(i);
      }
      const who = guilty.length ? ` (script${guilty.length > 1 ? 's' : ''} ${guilty.join(', ')})` : '';
      return { ok: false, error: `${emitted.error}${who}` };
    }
    const { bytes, layout, resolved, capacity: cap } = emitted;
    const meta: CompiledMeta = {
      capacity: cap, pages: layout.pages, totalBytes: layout.totalBytes, stateBytes: layout.stateBytes,
      barBase: layout.barBase, sinkColumnCount: layout.uniqueDeps.length,
      usedCols: emitted.usedColsMask, // P3.1 : masque des primaires lues — MERGÉ = union auto (usedCols du dag mergé)
      sinks: emitDag.sinks.map((k) => ({ s: k.s, label: k.label, kinds: metaSafeKinds(k.kinds), names: k.names, colOffsets: k.deps.map((d) => layout.colBase.get(d) as number) })),
      ...(emitted.paramCells.length ? { paramCells: emitted.paramCells } : {}),
      ...(resolved.assetKeys.length ? { assetKeys: resolved.assetKeys } : {}), // T2
    };
    const det: DetImports = { ...defaultDetImports(), ...(opts?._imports ?? {}) };
    const attached = attachCompiledFlux(bytes as Uint8Array, meta, det, opts?.nMax);
    if (!attached.ok) return attached;
    const handle = attached.mod;

    // ── GATE PAR SCRIPT : oracle solo_i vs tranche_i, batch PUIS live PUIS graine mixte ──
    const corpus = gateCorpusOf(resolved); // D1 : segmenté multi-régime si @clock (+ actifs T2)
    const mixed = mixedCorpusOf(resolved); // D1 : mêmes segments, graine mixte (+ actifs T2)
    const oracles: RunResult[] = [];
    for (let i = 0; i < dags.length; i++) {
      const o = runDag(dags[i], corpus, opts?.inputsPerScript?.[i], opts?.nMax);
      if (!o.ok) return { ok: false, error: `gate merged (script ${i}) : l'oracle interpréteur rejette — ${o.error}` };
      oracles.push(o);
    }
    const sliceOf = (all: { sinks: WasmRunOk['sinks'] }, i: number): WasmRunOk =>
      ({ ok: true, sinks: all.sinks.slice(m.scripts[i].sinkStart, m.scripts[i].sinkStart + m.scripts[i].sinkCount) });
    const batch = handle.run(corpus);
    if (!batch.ok) return { ok: false, error: `gate merged : le candidat wasm rejette — ${batch.error}` };
    for (let i = 0; i < dags.length; i++) {
      const err = compareSinks(oracles[i], sliceOf(batch, i), `merged batch script ${i}`);
      if (err) return { ok: false, error: err };
    }
    handle.reset();
    for (let k = 0; k < corpus.close.length; k++) {
      handle.advance({ time: corpus.time[k], open: corpus.open[k], high: corpus.high[k], low: corpus.low[k], close: corpus.close[k], volume: corpus.volume[k], assets: assetBarsAt(corpus.assets, resolved.assetKeys, k) });
    }
    const liveSinks = { sinks: handle.sinkColumns() };
    for (let i = 0; i < dags.length; i++) {
      const err = compareSinks(oracles[i], sliceOf(liveSinks, i), `merged live script ${i}`);
      if (err) return { ok: false, error: err };
    }
    const candMixed = handle.run(mixed);
    if (!candMixed.ok) return { ok: false, error: `gate merged (graine mixte) : ${candMixed.error}` };
    for (let i = 0; i < dags.length; i++) {
      const om = runDag(dags[i], mixed, opts?.inputsPerScript?.[i], opts?.nMax);
      if (!om.ok) return { ok: false, error: `gate merged (graine mixte, script ${i}) : l'oracle rejette — ${om.error}` };
      const err = compareSinks(om, sliceOf(candMixed, i), `merged mixte script ${i}`);
      if (err) return { ok: false, error: err };
    }
    handle.gate = { bars: corpus.close.length, mixedBars: mixed.close.length, sinkColumns: layout.uniqueDeps.length, liveChecked: true, realDataChecked: false };
    handle.reset();
    return { ok: true, mod: handle, unrolledScans: emitted.unrolledScans, fusedConds: emitted.fusedConds, fusedReads: emitted.fusedReads };
  };

  const plan = planOpt(m.dag, { ...opts, maxNodes: mergedMaxNodes });
  if ('emitDag' in plan) {
    const r = attempt(plan.emitDag, translateInputs(m.dag, globalInputs, plan.remap));
    if (r.ok) return { ok: true, mod: r.mod, scripts: m.scripts, unrolledScans: r.unrolledScans, fusedConds: r.fusedConds, fusedReads: r.fusedReads };
    const r0 = attempt(m.dag, globalInputs); // fallback §7.1 : merged-O0 servi + optDiag
    if (!r0.ok) return r0;
    return { ok: true, mod: r0.mod, scripts: m.scripts, unrolledScans: r0.unrolledScans, fusedConds: r0.fusedConds, fusedReads: r0.fusedReads, optDiag: `optimiseur écarté (gate) : ${r.error}` };
  }
  const r0 = attempt(m.dag, globalInputs);
  if (!r0.ok) return r0;
  return plan.optDiag !== undefined
    ? { ok: true, mod: r0.mod, scripts: m.scripts, unrolledScans: r0.unrolledScans, fusedConds: r0.fusedConds, fusedReads: r0.fusedReads, optDiag: plan.optDiag }
    : { ok: true, mod: r0.mod, scripts: m.scripts, unrolledScans: r0.unrolledScans, fusedConds: r0.fusedConds, fusedReads: r0.fusedReads };
}
