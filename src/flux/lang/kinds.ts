// src/flux/lang/kinds.ts — the Flux kind lattice + dimensional operator algebra (§3.2, FROZEN).
//
// Two systems joined by ONE error channel (§3.2.0):
//   (A) the coercion lattice (K, ≤, ⊔, ⊓, ⊤, ⊥) — join unifies (if-branches, nz), meet
//       constrains; ≤ has two edge tiers: ≤safe (silent) and ≤lossy (compiles + warning).
//   (B) the dimensional operator algebra (+ − × ÷ compare) — a rule table over the abelian
//       exponent group ℤ^{P,V,T,I,rad} with the affine point/vector split on P/T/I.
//   Any undefined (B) rule and any (A) incompatibility yields ⊤ — hard only in demanding
//   positions (§3.2.5).
//
// Representation tags (§3.2.2, A10/A11) ride orthogonally: numeric `f64 | decimal(scale)`,
// temporal `machine | calendar` (period). Same dim + different tags join to ⊤ ([ErrRepr]);
// identical tags fall through to the dimension rules, tag preserved.
//
// A14 `meas[u]` (units — DESIGN-flux-units.md, amendement gouverné) : le tag d'unité ride
// `num` SEUL (top = num nu, 0 sorte, 0 hauteur — le précédent fx-sur-ratio) ; l'algèbre du
// tag (composition ×/÷, collision→canonique, gate ±/compare, ⊔ élargit par-axe / ⊓ = ⊥
// d'axe L1-EXCLU) vit dans units.ts (SSOT) et est appelée d'ici — jamais re-dérivée.
//
// Deliberate P1 transcription notes (documented, not spec reopenings):
//   • asset tags (A9, multi-asset §8.5) ARE carried: `dim` kinds hold an optional
//     `asset: {base, quote}` (null component = ⊤ per-component top ; ABSENT = the chart's
//     implicit primary/baseccy, byte-identical mono-asset). `ratio` holds the optional
//     `fx: {num, den}` pair annotation (4th per-family tag axis, top = the bare ratio).
//     ± / cmp / affine gate component-wise; join WIDENS per-component; ÷ same-base → fx;
//     × carries the FX role rule (quote rewrite). Untagged programs take none of these paths.
//   • spine arithmetic closure: ± over two arithmetic sans-dim kinds of DIFFERENT spine role
//     (osc±ratio, num±osc…) yields `num` (dimension-equal — all P⁰ — so ± is defined; the
//     ROLE degrades to the spine LUB), mirroring osc⊔ratio=num. signal/dir stay non-arithmetic.
//   • × by a dimensionless spine kind (ratio / osc / num) preserves the dimensioned operand
//     (group law: P⁰ is neutral), generalizing the spec's D×ratio→D and D×osc(0,1)→D lines.

import type { MeasTag } from './units.ts';
import {
  measTagEq, measScaleEq, measCompose, measPureTimeNet, measProductLeg, showMeasTag, SECONDS_LEG,
  isExpOverflow,
} from './units.ts';

// ── dimensions ──────────────────────────────────────────────────────────────

export interface Dim {
  P: number;
  V: number;
  T: number;
  I: number;
  rad: number;
}

export const DIM0: Dim = { P: 0, V: 0, T: 0, I: 0, rad: 0 };

export const dimEq = (a: Dim, b: Dim): boolean =>
  a.P === b.P && a.V === b.V && a.T === b.T && a.I === b.I && a.rad === b.rad;
const dimAdd = (a: Dim, b: Dim): Dim =>
  ({ P: a.P + b.P, V: a.V + b.V, T: a.T + b.T, I: a.I + b.I, rad: a.rad + b.rad });
const dimSub = (a: Dim, b: Dim): Dim =>
  ({ P: a.P - b.P, V: a.V - b.V, T: a.T - b.T, I: a.I - b.I, rad: a.rad - b.rad });
const dimIsZero = (d: Dim): boolean => dimEq(d, DIM0);

/** Human label for a dimension (A3: composite dims plot in an exponent-labeled pane). */
export function dimLabel(d: Dim): string {
  const parts: string[] = [];
  for (const [g, e] of Object.entries(d) as [keyof Dim, number][]) {
    if (e === 0) continue;
    parts.push(e === 1 ? g : `${g}^${e}`);
  }
  return parts.length ? parts.join('·') : 'P⁰';
}

// ── representation tags (orthogonal axes, §3.2.2) ───────────────────────────

export type NumRepr = { r: 'f64' } | { r: 'decimal'; scale: number; precision: number | null };
export type TimeRepr = 'machine' | 'calendar';

// ── asset tags (A9, §8.5) — 3rd orthogonal axis on price-dimension kinds ────
/** per-component asset identity: null = ⊤ component (unknown/widened), string = concrete.
 * An ABSENT tag on a dim = the chart's implicit (primary, baseccy) — never provably equal
 * to a series() tag, and byte-identical to the pre-A9 lattice. */
export interface AssetTag { base: string | null; quote: string | null }
/** fx pair annotation on `ratio` (A9): price[B,Q1] ÷ price[B,Q2] → fx[Q1/Q2]. */
export interface FxTag { num: string; den: string }
/** the chart's implicit quote symbol for dash-less series keys ("BTC" → quote #baseccy). */
export const BASECCY = '#baseccy';
/** parse a series() resolution key: "BTC-USD" → {base BTC, quote USD} ; "ALT" → {ALT, #baseccy}. */
export function assetTagOf(key: string): AssetTag {
  const i = key.indexOf('-');
  if (i > 0 && i < key.length - 1) return { base: key.slice(0, i), quote: key.slice(i + 1) };
  return { base: key, quote: BASECCY };
}

/** A9 (revue Z2-F2/F3) : une clé series() LÉGALE — non vide, SANS le symbole réservé « # »
 *  (les sentinelles internes #baseccy/#primary ne sont jamais des clés hôte : sinon
 *  `assetTagOf("BTC-#baseccy")` = `assetTagOf("BTC")` ⇒ collision de tag, le TYPE croit « même
 *  actif » que le DAG fetche en DEUX séries), et SANS tiret en tête/fin (base ou quote vide —
 *  `assetTagOf` produirait un symbole malformé que le sink wasm rejette, divergence 3-moteurs).
 *  Rend un message d'erreur, ou null si la clé est légale. */
export function assetKeyError(key: string): string | null {
  if (key.length === 0) return 'clé vide';
  if (key.includes('#')) return '« # » est réservé aux symboles internes (#baseccy / #primary)';
  const i = key.indexOf('-');
  if (i === 0 || i === key.length - 1) return 'tiret en tête ou en fin — forme « BASE » ou « BASE-QUOTE »';
  return null;
}
const tagEq = (a: AssetTag | undefined, b: AssetTag | undefined): boolean =>
  a === undefined ? b === undefined
    : b !== undefined && a.base === b.base && a.quote === b.quote;
/** component compatibility for ± / cmp / affine : equal, or either side ⊤ (null) — an ABSENT
 * tag is the implicit concrete (primary/baseccy), incompatible with any series() tag. */
const compOk = (a: string | null, b: string | null): boolean => a === null || b === null || a === b;
const compMerge = (a: string | null, b: string | null): string | null => (a === null ? b : b === null ? a : a);
/** une composante est-elle une SENTINELLE interne (l'actif/devise IMPLICITE du chart) ? — jamais
 * un actif hôte réel (`#` est réservé, cf. assetKeyError). */
export const isSentinelComp = (s: string | null): boolean => s === '#primary' || s === BASECCY;
/** un tag porte un ACTIF RÉEL dès qu'UNE composante est concrète NON-sentinelle (`series("BTC")`
 * = price[BTC,#baseccy] : le #baseccy y est la DEVISE-DÉFAUT d'un actif réel, PAS un fragment) ;
 * un tag tout-⊤/sentinelle est un FRAGMENT de l'implicite du chart (R71). */
export const isRealAssetTag = (t: AssetTag): boolean =>
  (t.base !== null && !isSentinelComp(t.base)) || (t.quote !== null && !isSentinelComp(t.quote));
/** widen UNE-FACE gaté (base OU quote) : ⊤/null d'un côté, un CONCRET de l'autre. Le concret
 * déclenche le gate s'il est un actif RÉEL — OU une sentinelle appartenant à un tag d'actif RÉEL
 * (la devise-défaut de `series("BTC")`, concrète). Une sentinelle dans un tag FRAGMENT (R71,
 * l'implicite qui se reconstruit) reste permissive. ⚠ le contexte est le TAG ENTIER, pas la seule
 * composante — sinon un ⊤quote sur fiats réels se blanchit contre `#baseccy` d'un actif réel
 * (mix cross-devise silencieux `nz(BTC-USD,BTC-EUR)+series("BTC")`, trou de revue adversariale). */
const oneSidedRealGate = (xc: string | null, yc: string | null, tx: AssetTag, ty: AssetTag): boolean => {
  if ((xc === null) === (yc === null)) return false; // deux ⊤, ou deux concrets → pas une-face
  const xConcrete = yc === null; // exactement un est null : si yc null ⇒ xc est la face concrète (sur tx)
  const concrete = xConcrete ? xc : yc;
  return !isSentinelComp(concrete) || isRealAssetTag(xConcrete ? tx : ty);
};
/** ± / cmp / affine gate (A9) : same-(B,Q) component-wise, absent≠tagged.
 * [DURCI ⊤-widen, ruling owner ; corrigé revue adversariale] : un widen UNE-FACE (⊤/null sur une
 * composante face à un actif RÉEL) est AMBIGU au ±/cmp — le ⊤ pourrait désigner un actif ≠ du
 * concret : `nz(BTC,ETH)+ETH` (⊤base + BTC réel) FUIT sinon un mix silencieux au runtime ;
 * `var(BTC)+cov(BTC,ETH)` (même classe, covariance R120) gate aussi. RESTENT permissifs : `⊤+⊤`
 * (deux inconnus, ex. cov+cov de portefeuille, pv+pv), concret+même, et un ⊤ complété par une
 * SENTINELLE d'un tag FRAGMENT (l'implicite du chart qui se reconstruit — R71). Miroir base ET
 * quote. Le ÷ reste permissif (n'utilise PAS assetCompat) ; le MERGE/JOIN reste permissif
 * (compMerge/assetJoin, séparés) — seul le GATE ±/cmp se durcit. */
export function assetCompat(a: AssetTag | undefined, b: AssetTag | undefined): boolean {
  if (a === undefined || b === undefined) return a === b ? true : false;
  if (oneSidedRealGate(a.base, b.base, a, b)) return false; // widen une-face de BASE
  if (oneSidedRealGate(a.quote, b.quote, a, b)) return false; // idem QUOTE
  return compOk(a.base, b.base) && compOk(a.quote, b.quote);
}
/** compat PRÉ-durcissement (widen une-face PERMISSIF) — pour la famille SÉLECTION/APPARTENANCE seule
 * (cmpEqSelectGates, ruling owner Finding 2 « combiner gate, sélectionner non »). Un ⊤ (null) d'une
 * composante reste compatible avec un concret : une op qui DÉCIDE ∈ par égalité et RETIRE/GARDE un
 * élément entier (Set/Map/Table remove·update·intersect·except·diff·dédup-de-ligne) ne COMBINE pas
 * d'actifs (ni somme de magnitudes ni fusion de colonnes) — un conteneur ⊤base HÉTÉROGÈNE ratifié
 * (R100, has/get déjà permissifs) reste opérable. Le mismatch CONCRET-concret (R110) et absent≠taggé
 * (R14) gatent TOUJOURS ; seul le durcissement ⊤-widen (oneSidedRealGate, réservé à ±/cmp/join qui
 * COMBINENT) est levé ici. */
export function assetCompatPermissiveWiden(a: AssetTag | undefined, b: AssetTag | undefined): boolean {
  if (a === undefined || b === undefined) return a === b ? true : false; // absent≠taggé gate (R14), inchangé
  return compOk(a.base, b.base) && compOk(a.quote, b.quote); // ⊤ permissif (pas de oneSidedRealGate)
}
function assetMerge(a: AssetTag | undefined, b: AssetTag | undefined): AssetTag | undefined {
  if (a === undefined && b === undefined) return undefined;
  if (a === undefined || b === undefined) return a ?? b; // unreachable under assetCompat, defensive
  // R71-Z2 : normAsset — le producteur que R14 avait manqué. Sans lui, un ± dont les
  // opérandes COMPLÈTENT la paire ({#primary,⊤}+{⊤,#baseccy}) émettait {#primary,#baseccy}
  // NON-normalisé ⇒ assetCompat(paire, absent)=false : sur-réjection métamorphique
  // ((p−q)+close rejeté alors que la forme normalisée équivalente passait).
  return normAsset({ base: compMerge(a.base, b.base), quote: compMerge(a.quote, b.quote) });
}
/** join widening (A9): components that differ WIDEN to ⊤ (null) — safety lives in ±, not ⊔.
 * Exporté pour le régime ÉLARGISSEMENT de §3.5 « Tags des agrégats » (covar d'agg, S5) —
 * la SSOT du geste « composante identique préservée, différente → ⊤, jamais [ErrDim] ». */
export function assetJoin(a: AssetTag | undefined, b: AssetTag | undefined): AssetTag | undefined {
  if (a === undefined && b === undefined) return undefined;
  const ea = a ?? IMPLICIT_TAG, eb = b ?? IMPLICIT_TAG;
  return normAsset({ base: ea.base === eb.base ? ea.base : null, quote: ea.quote === eb.quote ? ea.quote : null });
}
const IMPLICIT_TAG: AssetTag = { base: '#primary', quote: BASECCY };
/** R14-Z2 : la paire sentinelle COMPLÈTE {#primary,#baseccy} ≡ tag ABSENT — la normaliser à
 * CHAQUE producteur (assetJoin, règles fx ×/÷ ; meet le faisait déjà seul). Sans
 * ce collapse, U ≤ S ≤ U sans kindEq (antisymétrie violée, meet non-commutatif via son
 * court-circuit leq) et le ROUND-TRIP `(close·r)/r` était sur-rejeté face à `close` nu.
 * Les sentinelles PARTIELLES ({#baseccy, BTC}…) restent — elles portent de l'information. */
export const normAsset = (t: AssetTag | undefined): AssetTag | undefined => // R71-Z2 : exporté (assetMergeOf, le jumeau infer, doit normaliser aussi)
  (t !== undefined && t.base === IMPLICIT_TAG.base && t.quote === IMPLICIT_TAG.quote ? undefined : t);
const fxEq = (a: FxTag | undefined, b: FxTag | undefined): boolean =>
  a === undefined ? b === undefined : b !== undefined && a.num === b.num && a.den === b.den;

export const F64: NumRepr = { r: 'f64' };

const numReprEq = (a: NumRepr, b: NumRepr): boolean =>
  a.r === b.r && (a.r !== 'decimal' || b.r !== 'decimal' || (a.scale === b.scale && a.precision === b.precision));

/** A11 — ORDRE des représentations numériques. `f64` et `decimal` restent INCOMPARABLES
 * (le canal [ErrRepr] : jamais de coercition silencieuse). MAIS deux décimaux s'ordonnent
 * par leur SCALE : un `decimal(2)` EST exactement un `decimal(4)` (l'élargissement est sans
 * perte — c'est la même loi que le `±` de A11, dont le scale résultat est le MAX). La
 * `precision` absente = la borne i128 par défaut, donc le TOP de l'axe. */
function numReprLeq(a: NumRepr, b: NumRepr): boolean {
  if (a.r !== b.r) return false;
  if (a.r !== 'decimal' || b.r !== 'decimal') return true; // f64 ≤ f64
  if (a.scale > b.scale) return false;
  if (b.precision === null) return true; // borne i128 : le plus large
  return a.precision !== null && a.precision <= b.precision;
}
/** R23-Z6 : JOIN de l'axe precision (null = i128 = TOP, élargit) — UNE formule pour
 *  numReprJoin ET les opérateurs ± / × (decimalAdd/decimalMul posaient `null` EN DUR :
 *  le TYPE déclarait i128 pendant que la VALEUR — joinPrecision, routine — rejette au
 *  max des finies : mirror-break INVERSE de R22, aux sites opérateurs). Miroir exact de
 *  decimal.ts::joinPrecision. */
/** R24-AUDIT : l'opérande porte-t-il une repr DÉCIMALE ? (lit/dim — les autres scalaires,
 *  quantity compris, sont f64 par nature). Sert aux raccourcis quantity des opérateurs ;
 *  exporté pour la SSOT table.ts (colonnes décimales exclues, A11 — jamais deux dérivations). */
export const decOperand = (k: Kind): boolean => (k.k === 'lit' || k.k === 'dim') && k.repr.r === 'decimal';

export function joinPrec(a: number | null, b: number | null): number | null {
  return a === null || b === null ? null : Math.max(a, b); // R24-Z6 : exporté (sigs decimal.div/round d'infer — le miroir 3-jambes, pas une 3e copie)
}
/** A11 — JOIN des représentations : scale = max, precision = la plus large (null = i128). */
function numReprJoin(a: NumRepr, b: NumRepr): NumRepr | null {
  if (a.r !== b.r) return null; // f64 ⊔ decimal = ⊤ ([ErrRepr])
  if (a.r !== 'decimal' || b.r !== 'decimal') return F64;
  return { r: 'decimal', scale: Math.max(a.scale, b.scale), precision: joinPrec(a.precision, b.precision) };
}
/** A11 — MEET des représentations (revue R3-Z2, dual EXACT de numReprJoin) : scale = MIN ;
 *  precision = MIN des déclarées (null = borne i128 = +∞, ignorée par le min ; deux null → null).
 *  Sans lui, `meet` SÉLECTIONNAIT une repr d'opérande ⇒ deux décimales qui se CROISENT sur
 *  (scale, precision) chutaient en ⊥ alors qu'une borne inf. dimensionnée EXISTE (GLB violé). */
function numReprMeet(a: NumRepr, b: NumRepr): NumRepr | null {
  if (a.r !== b.r) return null; // f64 ⊓ decimal : axes repr incomparables (pas de borne dim)
  if (a.r !== 'decimal' || b.r !== 'decimal') return F64;
  const precision = a.precision === null ? b.precision : b.precision === null ? a.precision : Math.min(a.precision, b.precision);
  return { r: 'decimal', scale: Math.min(a.scale, b.scale), precision };
}

// ── kinds ───────────────────────────────────────────────────────────────────

export type Kind =
  | { k: 'top' }
  | { k: 'bot' }
  | { k: 'lit'; repr: NumRepr } // dimension-polymorphic literal (≤safe every scalar)
  | { k: 'ratio'; fx?: FxTag } // fx = annotation OPTIONNELLE de paire (A9) ; top = ratio nu
  | { k: 'osc'; lo: number; hi: number } // lo/hi ∈ ℝ ∪ ±Infinity (interval lattice)
  | { k: 'signal' }
  | { k: 'dir' }
  | { k: 'depth' }
  | { k: 'num'; meas?: MeasTag } // A14 : `meas[u]` ≜ num portant l'annotation d'UNITÉ (top = num nu, 0 sorte)
  | { k: 'quantity' } // erased dimension — LUB of the scalar sort (suspect, plottable)
  | { k: 'dim'; dim: Dim; pt: boolean; repr: NumRepr; trepr: TimeRepr; asset?: AssetTag } // dimensioned scalar (asset = tag A9, absent = primaire implicite)
  | { k: 'string' }
  | { k: 'color' }
  | { k: 'clock' }
  | { k: 'ui' }
  // P1-a fns (DESIGN-flux-first-class-fns §2.1) : sorte NON-DONNÉE des valeurs-fonctions —
  // une donnée de COMPILATION (étage statique), effacée par instanciation avant le DAG.
  // Classe des sorts CONSOMMÉS (ui/clock) : join/cmp = ⊤ TOUJOURS, même fn ⊔ fn (l'égalité
  // de fonctions n'a pas de sens, [CmpEq] §7.2) — aucun merge non-intercepté ne peut
  // fabriquer une sorte fn sans sa valeur statique (invariant Synth.fn ⟺ kind fn).
  | { k: 'fn' }
  | { k: 'vec'; el: Kind; n: number } // n = const-folded CAPACITY
  | { k: 'record'; fields: ReadonlyArray<{ name: string; kind: Kind }> }
  | { k: 'variant'; name: string | null; ctors: ReadonlyArray<{ name: string; payload: ReadonlyArray<Kind> }> }
  // S2 flux-collections (DESIGN-flux-collections §3, note as-built §5) : kinds container
  // ABSTRAITS (représentation cachée — bundle de cellules plates, cellsOf de collections.ts).
  // n = capacité CONST (0 < n ≤ N_max, trackLen). Le treillis est RIGIDE en n : join/meet
  // composante-à-composante à N ÉGAL, sinon ⊤/⊥ — déviation DÉLIBÉRÉE du patron vec (qui
  // élargit n au join) : la forme de cellules d'un container est rigide, élargir n au join
  // rouvrirait la couture « infer accepte / lowering rejette » (note §5).
  | { k: 'map'; key: Kind; val: Kind; n: number }
  | { k: 'set'; key: Kind; n: number }
  | { k: 'tree'; el: Kind; n: number }
  | { k: 'deque'; el: Kind; n: number } // S4 : anneau D1 ⟨e-bloc, hd, ln⟩ — même rigidité N
  | { k: 'opaque'; name: string } // host-opaque sort (C31): Handle/Domaine/Cursor/Bar/Tick/Tf — flat under ⊤
  // codec<κ>/Sink<μ> (net §3/§10, C31 amdt#1, précision post-scellage 2026-07-13) : sortes
  // catégorielles PLATES directement sous ⊤ (statut de clock), paramétrées par un kind
  // INVARIANT — deux axes ORTHOGONAUX : position plate (⊔=⊤/⊓=⊥ hors identité, 0 hauteur)
  // + famille indexée élaborée au site (JAMAIS un axe de coercition : codec<κ>⊔codec<λ≠κ>=⊤,
  // même si κ≤λ — une covariance en ferait une sorte STRUCTURELLE, interdit par net §3 scellé).
  | { k: 'codec'; target: Kind } // κ = kind CIBLE du décodage (§4.1) — jamais consommé, jamais coercé
  | { k: 'sink'; target: Kind }; // μ = kind encodé sortant (sink.send) — dual du codec, mêmes lois

export const TOP: Kind = { k: 'top' };
export const BOT: Kind = { k: 'bot' };
export const LIT: Kind = { k: 'lit', repr: F64 };
export const RATIO: Kind = { k: 'ratio' };
export const SIGNAL: Kind = { k: 'signal' };
export const DIR: Kind = { k: 'dir' };
export const DEPTH: Kind = { k: 'depth' };
export const NUM: Kind = { k: 'num' };
export const QUANTITY: Kind = { k: 'quantity' };
export const STRING: Kind = { k: 'string' };
export const COLOR: Kind = { k: 'color' };
export const CLOCK: Kind = { k: 'clock' };
export const UI: Kind = { k: 'ui' };
export const FN: Kind = { k: 'fn' }; // P1-a fns : sorte non-donnée (étage statique)

const mkDim = (dim: Dim, pt: boolean, repr: NumRepr = F64, trepr: TimeRepr = 'machine'): Kind =>
  ({ k: 'dim', dim, pt, repr, trepr });

export const PRICE: Kind = mkDim({ ...DIM0, P: 1 }, true);
export const LEVEL: Kind = mkDim({ ...DIM0, P: 1 }, false);
export const VOLUME: Kind = mkDim({ ...DIM0, V: 1 }, false);
export const PV: Kind = mkDim({ ...DIM0, P: 1, V: 1 }, false);
export const TIME: Kind = mkDim({ ...DIM0, T: 1 }, true);
export const DURATION: Kind = mkDim({ ...DIM0, T: 1 }, false);
export const PERIOD: Kind = mkDim({ ...DIM0, T: 1 }, false, F64, 'calendar');
export const BARINDEX: Kind = mkDim({ ...DIM0, I: 1 }, true);
export const BARSPAN: Kind = mkDim({ ...DIM0, I: 1 }, false);
export const SLOPE: Kind = mkDim({ ...DIM0, P: 1, I: -1 }, false);
export const ANGLE: Kind = mkDim({ ...DIM0, rad: 1 }, false);

/** A14 : `meas[u]` — num taggé d'une map d'unités (units §2). */
export const measNum = (tag: MeasTag): Kind => ({ k: 'num', meas: tag });
/** tag meas d'un kind (null = non-taggé — tout kind non-num inclus). */
export const measOfKind = (k: Kind): MeasTag | null => (k.k === 'num' && k.meas ? k.meas : null);

/** A14 : kind d'un RÉSULTAT de composition ×/÷ (units §2) — map vide → `ratio`
 * (full-cancellation, jamais num nu) ; map nette PUR-TEMPS : {s:+1} → `duration` (le
 * pont — l'op EST le pont, cas ETA ; un meas temps standalone est algébriquement
 * inatteignable) et net ≠ +1 → ⊤ [ErrDim] ; sinon le num taggé. */
function measResultKind(tag: MeasTag | null): Kind {
  if (!tag) return RATIO;
  if (isExpOverflow(tag)) return TOP; // exposant composé hors borne de totalité (units)
  const pt = measPureTimeNet(tag);
  if (pt !== null) return pt === 1 ? DURATION : TOP;
  return measNum(tag);
}

/** A14 pont temps (units §2, les arêtes temps — clé sur le TAG de représentation, jamais
 * le kind nu) : la jambe d'un opérande de ×/÷ vue par la composition meas — son tag meas,
 * OU la map exacte {s:1} pour une `duration` MACHINE f64 (un `period` CALENDAIRE n'entre
 * JAMAIS : [ErrDim] + quick-fix — la dispatch précède le mur mixte, précédent fx). */
export function measLegOf(k: Kind): MeasTag | null {
  if (k.k === 'num' && k.meas) return k.meas;
  if (k.k === 'dim' && k.dim.T === 1 && k.dim.P === 0 && k.dim.V === 0 && k.dim.I === 0 && k.dim.rad === 0 &&
    !k.pt && k.trepr === 'machine' && k.repr.r === 'f64') return SECONDS_LEG;
  return null;
}

export const osc = (lo: number, hi: number): Kind => ({ k: 'osc', lo, hi });
export const OSC_FULL: Kind = osc(-Infinity, Infinity); // A4: centred-0 unbounded (percent-change family)
export const vec = (el: Kind, n: number): Kind => ({ k: 'vec', el, n });
export const record = (fields: ReadonlyArray<{ name: string; kind: Kind }>): Kind => ({ k: 'record', fields });
export const decimalLit = (scale: number, precision: number | null = null): Kind =>
  ({ k: 'lit', repr: { r: 'decimal', scale, precision } });
export const codec = (target: Kind): Kind => ({ k: 'codec', target }); // net §3 — param inféré au site
export const sink = (target: Kind): Kind => ({ k: 'sink', target });

// spine membership (sans-dim scalar roles between lit and num, §3.2.1)
const SPINE = new Set(['ratio', 'osc', 'signal', 'dir', 'depth']);
const isSpine = (a: Kind): boolean => SPINE.has(a.k);
/** Scalar sort membership (everything ≤ quantity). */
export const isScalar = (a: Kind): boolean =>
  a.k === 'lit' || isSpine(a) || a.k === 'num' || a.k === 'quantity' || a.k === 'dim';
/** Arithmetic-capable sans-dim spine roles (signal/dir are categorical-discrete: no ± × ÷). */
const isArithSpine = (a: Kind): boolean => a.k === 'ratio' || a.k === 'osc' || a.k === 'num' || a.k === 'depth';
/** Sortes CONSOMMÉES par un éliminateur dédié — jamais `==` ⇒ canal [ErrArg] (§3.2.2 ;
 * net §3 pour codec/Sink, statut de clock). SSOT du classifieur : cmpEq (ici) ET le canal
 * d'erreur du site jumeau d'infer lisent CETTE liste — la dupliquer est exactement le
 * défaut attrapé en revue N1-r1 (le jumeau ne connaissait que clock/ui). */
export const consumedEqSort = (a: Kind): boolean =>
  a.k === 'clock' || a.k === 'ui' || a.k === 'fn' || a.k === 'codec' || a.k === 'sink';

export function kindEq(a: Kind, b: Kind): boolean {
  if (a.k !== b.k) return false;
  switch (a.k) {
    case 'osc': {
      const bb = b as Extract<Kind, { k: 'osc' }>;
      return a.lo === bb.lo && a.hi === bb.hi;
    }
    case 'lit':
      return numReprEq(a.repr, (b as Extract<Kind, { k: 'lit' }>).repr);
    case 'dim': {
      const bb = b as Extract<Kind, { k: 'dim' }>;
      return dimEq(a.dim, bb.dim) && a.pt === bb.pt && numReprEq(a.repr, bb.repr) && a.trepr === bb.trepr && tagEq(a.asset, bb.asset);
    }
    case 'ratio':
      return fxEq(a.fx, (b as Extract<Kind, { k: 'ratio' }>).fx);
    case 'vec': {
      const bb = b as Extract<Kind, { k: 'vec' }>;
      return a.n === bb.n && kindEq(a.el, bb.el);
    }
    case 'record': {
      const bb = b as Extract<Kind, { k: 'record' }>;
      return a.fields.length === bb.fields.length &&
        a.fields.every((f, i) => f.name === bb.fields[i].name && kindEq(f.kind, bb.fields[i].kind));
    }
    case 'variant': {
      const bb = b as Extract<Kind, { k: 'variant' }>;
      return a.name === bb.name && a.ctors.length === bb.ctors.length &&
        a.ctors.every((c, i) => c.name === bb.ctors[i].name && c.payload.length === bb.ctors[i].payload.length &&
          c.payload.every((p, j) => kindEq(p, bb.ctors[i].payload[j])));
    }
    case 'map': {
      const bb = b as Extract<Kind, { k: 'map' }>;
      return a.n === bb.n && kindEq(a.key, bb.key) && kindEq(a.val, bb.val);
    }
    case 'set': {
      const bb = b as Extract<Kind, { k: 'set' }>;
      return a.n === bb.n && kindEq(a.key, bb.key);
    }
    case 'tree': {
      const bb = b as Extract<Kind, { k: 'tree' }>;
      return a.n === bb.n && kindEq(a.el, bb.el);
    }
    case 'deque': {
      const bb = b as Extract<Kind, { k: 'deque' }>;
      return a.n === bb.n && kindEq(a.el, bb.el);
    }
    case 'opaque':
      return a.name === (b as Extract<Kind, { k: 'opaque' }>).name;
    case 'num': {
      // A14 : le tag meas fait partie de l'identité du kind (meas[m] ≠ num nu ≠ meas[km])
      const bb = b as Extract<Kind, { k: 'num' }>;
      if (!a.meas && !bb.meas) return true;
      return !!a.meas && !!bb.meas && measTagEq(a.meas, bb.meas);
    }
    case 'codec': // identité = identité du PARAMÈTRE (invariant, net §3) — sans ce cas, le
      return kindEq(a.target, (b as Extract<Kind, { k: 'codec' }>).target); // default:true équerait codec<A>≡codec<B>
    case 'sink':
      return kindEq(a.target, (b as Extract<Kind, { k: 'sink' }>).target);
    default:
      return true;
  }
}

/** A9 display — la loi de PORTAGE gouverne aussi l'affichage : un tag n'imprime que ses
 * composantes PORTEUSES. La quote ride toute dimension contenant P (price/level/pv +
 * composées) ; la base toute dimension SAUF le pv pur (P¹V¹ — money-flow, base droppée by
 * design). Les SENTINELLES implicites s'affichent `¤` — « celui/celle du chart » : la quote
 * #baseccy (clé sans tiret) ET, en MIROIR (R10-Z2), la base #primary (lecture positionnelle
 * [base,quote]) ; une composante ⊤ (null) portée s'affiche `⊤base`/`⊤quote` ; un dim sans tag
 * s'affiche nu. Affichage seul — le treillis porte toujours le n-uplet complet. */
function showAssetTag(a: Extract<Kind, { k: 'dim' }>): string {
  if (!a.asset) return '';
  const isPv = a.dim.P === 1 && a.dim.V === 1 && a.dim.T === 0 && a.dim.I === 0 && a.dim.rad === 0;
  const parts: string[] = [];
  if (!isPv) parts.push(showBase(a.asset.base));
  if (a.dim.P !== 0) parts.push(showCcy(a.asset.quote));
  return parts.length ? `[${parts.join(',')}]` : '';
}
// R10-Z2 + R11-Z2 : les DEUX sentinelles (#primary/#baseccy) → ¤ dans les DEUX slots — la
// prettification n'est pas positionnelle : des sentinelles PARTIELLES peuvent occuper l'un
// ou l'autre slot (assetMerge complète les paires), et l'interne ne doit JAMAIS fuir brute.
const showCcy = (q: string | null): string => (q === BASECCY || q === '#primary' ? '¤' : q ?? '⊤quote');
const showBase = (b: string | null): string => (b === '#primary' || b === BASECCY ? '¤' : b ?? '⊤base');

/** Render a kind for diagnostics ("humain + dimensionnel", §3.2.5). */
/** R23-Z6 : affichage d'une repr décimale ≡ la SYNTAXE d'annotation — `decimal(s)` sans
 *  precision, `decimal(p, s)` avec (ordre NUMERIC(p, s), miroir de namedKind). AVANT, la
 *  precision était invisible : « lit·decimal(2) n'est pas coercible vers decimal(2) » —
 *  deux types visuellement identiques déclarés incompatibles quand elle est LA cause. */
function showDec(r: { scale: number; precision: number | null }): string {
  return r.precision === null ? `decimal(${r.scale})` : `decimal(${r.precision}, ${r.scale})`;
}

export function showKind(a: Kind): string {
  switch (a.k) {
    case 'top': return '⊤';
    case 'bot': return '⊥';
    case 'lit': return a.repr.r === 'decimal' ? `lit·${showDec(a.repr)}` : 'lit';
    case 'ratio': return a.fx ? `fx[${showCcy(a.fx.num)}/${showCcy(a.fx.den)}]` : 'ratio';
    case 'osc': {
      const b = (x: number) => (x === Infinity ? '∞' : x === -Infinity ? '-∞' : String(x));
      return `osc(${b(a.lo)},${b(a.hi)})`;
    }
    case 'dim': {
      const named = NAMED_DIMS.find((nd) => dimEq(nd.dim, a.dim) && nd.pt === a.pt && a.trepr === nd.trepr);
      const base = named ? named.name : `dim[${dimLabel(a.dim)}${a.pt ? ' pt' : ''}]`;
      const tag = showAssetTag(a);
      return a.repr.r === 'decimal' ? `${showDec(a.repr)} ${base}${tag}` : `${base}${tag}`;
    }
    case 'num': return a.meas ? `meas[${showMeasTag(a.meas)}]` : 'num';
    case 'vec': return `vec(${showKind(a.el)}, ${a.n})`;
    case 'map': return `Map(${showKind(a.key)}, ${showKind(a.val)}, ${a.n})`;
    case 'set': return `Set(${showKind(a.key)}, ${a.n})`;
    case 'tree': return `Tree(${showKind(a.el)}, ${a.n})`;
    case 'deque': return `Deque(${showKind(a.el)}, ${a.n})`;
    case 'record': return `record{${a.fields.map((f) => `${f.name}: ${showKind(f.kind)}`).join(', ')}}`;
    case 'variant': return a.name ?? `variant{${a.ctors.map((c) => c.name).join(' | ')}}`;
    case 'opaque': return a.name;
    case 'codec': return `codec<${showKind(a.target)}>`; // notation de la spec net §3
    case 'sink': return `Sink<${showKind(a.target)}>`;
    default: return a.k;
  }
}

const NAMED_DIMS: Array<{ name: string; dim: Dim; pt: boolean; trepr: TimeRepr }> = [
  { name: 'price', dim: { ...DIM0, P: 1 }, pt: true, trepr: 'machine' },
  { name: 'level', dim: { ...DIM0, P: 1 }, pt: false, trepr: 'machine' },
  { name: 'volume', dim: { ...DIM0, V: 1 }, pt: false, trepr: 'machine' },
  { name: 'pv', dim: { ...DIM0, P: 1, V: 1 }, pt: false, trepr: 'machine' },
  { name: 'time', dim: { ...DIM0, T: 1 }, pt: true, trepr: 'machine' },
  { name: 'duration', dim: { ...DIM0, T: 1 }, pt: false, trepr: 'machine' },
  { name: 'period', dim: { ...DIM0, T: 1 }, pt: false, trepr: 'calendar' },
  { name: 'barindex', dim: { ...DIM0, I: 1 }, pt: true, trepr: 'machine' },
  { name: 'barspan', dim: { ...DIM0, I: 1 }, pt: false, trepr: 'machine' },
  { name: 'slope', dim: { ...DIM0, P: 1, I: -1 }, pt: false, trepr: 'machine' },
  { name: 'angle', dim: { ...DIM0, rad: 1 }, pt: false, trepr: 'machine' },
];

// ── order ≤ (§3.2.1): two tiers, strictly ascending edges ──────────────────

export type Leq = 'safe' | 'lossy' | false;

/** a ≤ b — 'safe' (silent), 'lossy' (warning), or false. */
export function leq(a: Kind, b: Kind): Leq {
  if (kindEq(a, b)) return 'safe';
  if (a.k === 'bot' || b.k === 'top') return 'safe';
  if (a.k === 'top' || b.k === 'bot') return false;
  // lit ≤safe every scalar (dimension-polymorphic), same numeric repr axis.
  // quantity is the erasure of the F64/machine scalar sort only: a decimal-tagged lit has
  // no quantity edge (else quantity would upper-bound the [ErrRepr] pairs and break LUB
  // uniqueness — "l'arête tags ≠ est énumérée, l'unicité LUB/GLB tient", §3.2.2).
  if (a.k === 'lit') {
    if (!isScalar(b)) return false;
    const bRepr = b.k === 'dim' ? b.repr : b.k === 'lit' ? b.repr : F64;
    if (b.k === 'quantity') return a.repr.r === 'f64' ? 'safe' : false;
    return numReprLeq(a.repr, bRepr) ? 'safe' : false; // A11 : le scale s'élargit sans perte
  }
  // spine: {ratio, osc, signal, dir, depth} ≤ num ≤ quantity — le num NU seulement :
  // un rôle d'épine ne se coerce JAMAIS silencieusement vers un num TAGGÉ meas (A14 —
  // « l'opérande non-taggé doit être taggé », units §2)
  if (isSpine(a)) {
    if ((b.k === 'num' && !b.meas) || b.k === 'quantity') return 'safe';
    if (a.k === 'osc' && b.k === 'osc') return a.lo >= b.lo && a.hi <= b.hi ? 'safe' : false; // interval inclusion
    if (a.k === 'ratio' && b.k === 'ratio') return b.fx === undefined ? 'safe' : false; // A9 : fx[N/D] ≤ ratio nu (l'annotation s'oublie)
    return false;
  }
  if (a.k === 'num') {
    // A14 : `meas[u] ≤ num` = ≤lossy (WARN + quick-fix meas.value — jamais la coercition
    // silencieuse fx→ratio, units §2 [CallPoly]) ; idem vers quantity (l'effacement transite
    // par num). Un num NU ne se coerce JAMAIS vers un tag (l'opérande non-taggé doit être
    // taggé explicitement) ; deux tags ≠ sont incomparables (l'identité est déjà passée par
    // kindEq). L'exclusion du POINT affine (→ [ErrDim]) arrive avec la famille température.
    if (a.meas) {
      // §4 : un POINT affine est EXCLU du tier ≤ (un site bare-num serait scale-ambigu —
      // [ErrDim], quick-fix valueIn) ; l'admission α passe par l'axe DIMENSION (inférence).
      if (a.meas.bit === 'point') return false;
      return b.k === 'quantity' || (b.k === 'num' && !b.meas) ? 'lossy' : false;
    }
    return b.k === 'quantity' ? 'safe' : false;
  }
  // dimensioned antichain: D ≤lossy quantity (erasure — F64/machine only, see lit note),
  // pairwise incomparable — EXCEPT the A9 tag axis: a concretely-tagged dim ≤safe the same
  // dim with ⊤ components (price[BTC,USD] ≤ price[⊤base,USD] ≤ price[⊤base,⊤quote]).
  if (a.k === 'dim') {
    // A9+A11 (revue Z2-F5) : même dimension/pt/trepr, la repr s'ÉLARGIT (numReprLeq : decimal(2)
    // ≤ decimal(4), sans perte) ET le tag d'actif se GÉNÉRALISE (composantes concrètes → ⊤) —
    // conjointement, en UNE branche. Deux branches disjointes (l'une pour la repr, l'autre pour
    // le tag) cassaient la TRANSITIVITÉ de ≤ : élargir la repr PUIS le tag était irreprésentable.
    // Un dim non taggé = l'actif primaire concret {#primary, ¤} (jamais ⊤) : un dim taggé BTC
    // n'est donc PAS ≤ un dim non taggé (bases ≠), seul ⊤ (composante null) l'absorbe.
    if (b.k === 'dim' && dimEq(a.dim, b.dim) && a.pt === b.pt && a.trepr === b.trepr && numReprLeq(a.repr, b.repr)) {
      const ea = a.asset ?? { base: '#primary', quote: BASECCY };
      const eb = b.asset ?? { base: '#primary', quote: BASECCY };
      const up = (x: string | null, y: string | null): boolean => y === null || x === y;
      return up(ea.base, eb.base) && up(ea.quote, eb.quote) ? 'safe' : false;
    }
    return b.k === 'quantity' && a.repr.r === 'f64' && a.trepr === 'machine' ? 'lossy' : false;
  }
  if (a.k === 'quantity') return false;
  // vec: capacity widening (k ≤ N) + element covariance (the tier rides the element edge)
  if (a.k === 'vec' && b.k === 'vec') {
    if (a.n > b.n) return false;
    return leq(a.el, b.el);
  }
  // S2 containers : composante-covariants à N ÉGAL (jamais d'élargissement de n — forme de
  // cellules RIGIDE, note §5) ; tier = pire des composantes (patron record)
  if (a.k === 'map' && b.k === 'map') {
    if (a.n !== b.n) return false;
    const kk = leq(a.key, b.key), vv = leq(a.val, b.val);
    if (kk === false || vv === false) return false;
    return kk === 'lossy' || vv === 'lossy' ? 'lossy' : 'safe';
  }
  if (a.k === 'set' && b.k === 'set') {
    if (a.n !== b.n) return false;
    return leq(a.key, b.key);
  }
  if (a.k === 'tree' && b.k === 'tree') {
    if (a.n !== b.n) return false;
    return leq(a.el, b.el);
  }
  if (a.k === 'deque' && b.k === 'deque') {
    if (a.n !== b.n) return false;
    return leq(a.el, b.el);
  }
  // record: width-invariant v1 (monomorphic records §3.2.7), depth-covariant (worst tier)
  if (a.k === 'record' && b.k === 'record') {
    if (a.fields.length !== b.fields.length) return false;
    let tier: Leq = 'safe';
    for (let i = 0; i < a.fields.length; i++) {
      if (a.fields[i].name !== b.fields[i].name) return false;
      const f = leq(a.fields[i].kind, b.fields[i].kind);
      if (f === false) return false;
      if (f === 'lossy') tier = 'lossy';
    }
    return tier;
  }
  // variant: derived identically from record (§3.2.2) — labels invariant, payload covariant
  if (a.k === 'variant' && b.k === 'variant') {
    if (a.name !== b.name || a.ctors.length !== b.ctors.length) return false;
    let tier: Leq = 'safe';
    for (let i = 0; i < a.ctors.length; i++) {
      const ca = a.ctors[i], cb = b.ctors[i];
      if (ca.name !== cb.name || ca.payload.length !== cb.payload.length) return false;
      for (let j = 0; j < ca.payload.length; j++) {
        const f = leq(ca.payload[j], cb.payload[j]);
        if (f === false) return false;
        if (f === 'lossy') tier = 'lossy';
      }
    }
    return tier;
  }
  return false;
}

// ── join ⊔ / meet ⊓ (§3.2.2, corrections L1/L2) ────────────────────────────

export function join(a: Kind, b: Kind): Kind {
  // P1-a fns : fn ⊔ κ = ⊤ TOUJOURS (même fn ⊔ fn) — AVANT kindEq. Le treillis ne fusionne
  // jamais des fonctions : un `f ?? g` joindrait deux sorts fn en un Synth SANS valeur
  // statique (invariant fn ⟺ .fn cassé) ; l'if-de-fonctions est intercepté EN AMONT
  // (fnValueOf → sel), tout merge résiduel est un contexte DONNÉE → diagnostiqué.
  if (a.k === 'fn' || b.k === 'fn') return TOP;
  if (kindEq(a, b)) return a;
  if (a.k === 'bot') return b;
  if (b.k === 'bot') return a;
  if (a.k === 'top' || b.k === 'top') return TOP;
  // lit joins into any scalar (same numeric repr; decimal-lit ⊔ f64-scalar → ⊤ [ErrRepr])
  if (a.k === 'lit' || b.k === 'lit') {
    const lit = a.k === 'lit' ? a : (b as Extract<Kind, { k: 'lit' }>);
    const other = a.k === 'lit' ? b : a;
    if (!isScalar(other)) return TOP;
    if (other.k === 'quantity') return lit.repr.r === 'f64' ? QUANTITY : TOP; // erasure is F64-only
    const oRepr = other.k === 'dim' || other.k === 'lit' ? other.repr : F64;
    const jr = numReprJoin(lit.repr, oRepr);
    if (jr === null) return TOP; // [ErrRepr] channel (f64 ⊔ decimal)
    if (other.k === 'lit') return { k: 'lit', repr: jr }; // A11 : scale = max
    if (other.k === 'dim') return { ...other, repr: jr };
    return other;
  }
  if (isScalar(a) && isScalar(b)) {
    // A14 §4 carve-out : un join qui élargirait AWAY le bit POINT = ⊤ ([ErrDim]-classe —
    // le précédent [ErrRepr] ; jamais un nombre nu scale-ambigu). kindEq/lit/⊥ déjà servis
    // plus haut (lit ⊔ point = point par l'arête scellée lit⊔κ=κ).
    if ((a.k === 'num' && a.meas?.bit === 'point') || (b.k === 'num' && b.meas?.bit === 'point')) return TOP;
    // quantity-erasure joins only exist for F64/machine kinds (see the leq note): a
    // decimal/calendar-tagged operand has no upper bound below ⊤ across roles.
    const erasable = (x: Kind): boolean =>
      x.k !== 'dim' || (x.repr.r === 'f64' && x.trepr === 'machine');
    if (a.k === 'quantity' || b.k === 'quantity') {
      return erasable(a) && erasable(b) ? QUANTITY : TOP;
    }
    if (a.k === 'osc' && b.k === 'osc') return osc(Math.min(a.lo, b.lo), Math.max(a.hi, b.hi)); // envelope
    if (a.k === 'ratio' && b.k === 'ratio') return fxEq(a.fx, b.fx) ? a : RATIO; // A9 : fx ≠ ⊔ = le ratio nu (top de famille)
    if (isSpine(a) && isSpine(b)) return NUM; // spine sisters (incl dir⊔signal=num)
    if ((isSpine(a) && b.k === 'num') || (isSpine(b) && a.k === 'num')) return NUM;
    if (a.k === 'num' && b.k === 'num') return NUM;
    if (a.k === 'dim' && b.k === 'dim') {
      if (dimEq(a.dim, b.dim)) {
        // same dimension: f64 vs decimal = [ErrRepr] ; deux décimaux ⇒ scale = MAX (A11)
        const jr = numReprJoin(a.repr, b.repr);
        if (jr === null || a.trepr !== b.trepr) return TOP;
        // pt(d) ⊔ vec(d) — AVANT le court-circuit repr (revue Z2-F5 : sinon `join(price·d2,
        // level·d4)` ≠ `join(level·d4, price·d2)` — ⊔ non commutatif, pas une borne sup).
        if (a.pt !== b.pt) return erasable(a) ? QUANTITY : TOP;
        const asset = tagEq(a.asset, b.asset) ? a.asset : assetJoin(a.asset, b.asset); // A9 : ⊔ ÉLARGIT par-composante
        if (!numReprEq(a.repr, b.repr)) return { ...a, repr: jr, asset };
        if (!tagEq(a.asset, b.asset)) return { ...a, asset };
        return a;
      }
      return erasable(a) && erasable(b) ? QUANTITY : TOP; // D ⊔ D' — antichain
    }
    // D ⊔ spine/num — L2: quantity, never ⊤ (both scalar, erasable side required)
    return erasable(a) && erasable(b) ? QUANTITY : TOP;
  }
  // structural sorts
  if (a.k === 'vec' && b.k === 'vec') {
    const el = join(a.el, b.el);
    if (el.k === 'top') return TOP; // deep-⊤ reduction
    return vec(el, Math.max(a.n, b.n));
  }
  // S2 containers : join composante-à-composante à N ÉGAL, sinon ⊤ (forme rigide, note §5 —
  // jamais l'élargissement de n du patron vec)
  if (a.k === 'map' && b.k === 'map') {
    if (a.n !== b.n) return TOP;
    const key = join(a.key, b.key), val = join(a.val, b.val);
    if (key.k === 'top' || val.k === 'top') return TOP;
    return { k: 'map', key, val, n: a.n };
  }
  if (a.k === 'set' && b.k === 'set') {
    if (a.n !== b.n) return TOP;
    const key = join(a.key, b.key);
    if (key.k === 'top') return TOP;
    return { k: 'set', key, n: a.n };
  }
  if (a.k === 'tree' && b.k === 'tree') {
    if (a.n !== b.n) return TOP;
    const el = join(a.el, b.el);
    if (el.k === 'top') return TOP;
    return { k: 'tree', el, n: a.n };
  }
  if (a.k === 'deque' && b.k === 'deque') {
    if (a.n !== b.n) return TOP;
    const el = join(a.el, b.el);
    if (el.k === 'top') return TOP;
    return { k: 'deque', el, n: a.n };
  }
  if (a.k === 'record' && b.k === 'record') {
    if (a.fields.length !== b.fields.length) return TOP;
    const fields: Array<{ name: string; kind: Kind }> = [];
    for (let i = 0; i < a.fields.length; i++) {
      if (a.fields[i].name !== b.fields[i].name) return TOP;
      const f = join(a.fields[i].kind, b.fields[i].kind);
      if (f.k === 'top') return TOP; // deep-⊤ reduction
      fields.push({ name: a.fields[i].name, kind: f });
    }
    return record(fields);
  }
  if (a.k === 'variant' && b.k === 'variant') {
    // labels invariant, payload covariant (derived from record, app-plane §1)
    if (a.name !== b.name || a.ctors.length !== b.ctors.length) return TOP;
    const ctors: Array<{ name: string; payload: Kind[] }> = [];
    for (let i = 0; i < a.ctors.length; i++) {
      const ca = a.ctors[i], cb = b.ctors[i];
      if (ca.name !== cb.name || ca.payload.length !== cb.payload.length) return TOP;
      const payload: Kind[] = [];
      for (let j = 0; j < ca.payload.length; j++) {
        const p = join(ca.payload[j], cb.payload[j]);
        if (p.k === 'top') return TOP;
        payload.push(p);
      }
      ctors.push({ name: ca.name, payload });
    }
    return { k: 'variant', name: a.name, ctors };
  }
  return TOP; // inter-sort — the ONLY join source of ⊤
}

export function meet(a: Kind, b: Kind): Kind {
  if (kindEq(a, b)) return a;
  if (a.k === 'top') return b;
  if (b.k === 'top') return a;
  if (a.k === 'bot' || b.k === 'bot') return BOT;
  const ab = leq(a, b);
  if (ab !== false) return a;
  const ba = leq(b, a);
  if (ba !== false) return b;
  if (isScalar(a) && isScalar(b)) {
    // A14 : deux tags meas ≠ sur num = le ⊥ D'AXE (units §2, dual du meet asset-currency §2.5)
    // — la correction L1 gouverne les KINDS scalaires incomparables, PAS les composantes de
    // tag d'un même kind : meas[m] ⊓ meas[ft] est le bas de l'axe, JAMAIS lit ([ErrDim]-classe
    // en position exigeante). Atteint ssi les deux portent un tag (sinon le raccourci ≤ ci-dessus
    // a déjà rendu le raffiné).
    if (a.k === 'num' && b.k === 'num' && (a.meas || b.meas)) return BOT;
    if (a.k === 'osc' && b.k === 'osc') {
      const lo = Math.max(a.lo, b.lo), hi = Math.min(a.hi, b.hi);
      if (lo > hi) return LIT; // disjoint intervals: cross-lattice GLB is lit (L1), never global ⊥
      return osc(lo, hi);
    }
    // A9 : ⊓ RESSERRE par-composante (le dual du ⊔ qui élargit — revue T2 F3) : deux dims
    // taggés incomparables à composantes COMPLÉMENTAIRES (⊤ d'un côté, concret de l'autre)
    // ont pour GLB le tag précis ; composantes concrètes ≠ ⇒ aucune borne inf. dimensionnée
    // (chute lit ci-dessous). Absent (implicite) vs taggé : couvert par les leq() plus haut
    // ou incomparable ⇒ lit.
    if (a.k === 'dim' && b.k === 'dim' && dimEq(a.dim, b.dim) && a.pt === b.pt && a.trepr === b.trepr) {
      // repr : le GLB = le scale MIN (decimal(2) ⊓ decimal(4) = decimal(2) ; A11) ; f64 vs
      // decimal = incomparable ⇒ pas de borne dim (chute lit). Sans ça, deux dims de scales ≠
      // (revue Z2-F5/R2) chutaient en lit, violant le GLB (`c ≤ a,b` mais `c ⊀ meet(a,b)`).
      const mRepr = numReprMeet(a.repr, b.repr); // R3-Z2 : le vrai GLB de repr (scale/precision min), pas une sélection d'opérande
      // tag : ⊓ RESSERRE par-composante (⊤ d'un côté prend le concret de l'autre) ; un dim non
      // taggé = l'actif primaire concret {#primary, ¤}. Composantes concrètes ≠ ⇒ pas de borne.
      const ea = a.asset ?? IMPLICIT_TAG, eb = b.asset ?? IMPLICIT_TAG;
      if (mRepr !== null && compOk(ea.base, eb.base) && compOk(ea.quote, eb.quote)) {
        const base = compMerge(ea.base, eb.base), quote = compMerge(ea.quote, eb.quote);
        const asset = base === IMPLICIT_TAG.base && quote === IMPLICIT_TAG.quote ? undefined : { base, quote };
        return { ...a, repr: mRepr, asset };
      }
    }
    // (quantity/num shortcuts are subsumed by the leq() checks above: when neither side
    // is ≤ the other, a tagged operand makes even quantity⊓x fall through to the lit GLB)
    // L1: incomparable scalars meet at the lit that ≤ BOTH (repr-aware); none ⇒ ⊥
    for (const cand of litCandidates(a, b)) {
      if (leq(cand, a) !== false && leq(cand, b) !== false) return cand;
    }
    return BOT;
  }
  if (a.k === 'vec' && b.k === 'vec') {
    const el = meet(a.el, b.el);
    if (el.k === 'bot') return BOT;
    return vec(el, Math.min(a.n, b.n));
  }
  // S2 containers : meet composante-à-composante à N ÉGAL, sinon ⊥ (dual du join rigide).
  // PAS de réduction deep-⊥ (≠ record) : un composant ⊥ est SIGNIFIANT — Map(⊥, ⊥, N) est
  // le kind de C.empty(N), le bas de la famille à N fixé (le GLB exact, pas ⊥ global).
  if (a.k === 'map' && b.k === 'map') {
    if (a.n !== b.n) return BOT;
    return { k: 'map', key: meet(a.key, b.key), val: meet(a.val, b.val), n: a.n };
  }
  if (a.k === 'set' && b.k === 'set') {
    if (a.n !== b.n) return BOT;
    return { k: 'set', key: meet(a.key, b.key), n: a.n };
  }
  if (a.k === 'tree' && b.k === 'tree') {
    if (a.n !== b.n) return BOT;
    return { k: 'tree', el: meet(a.el, b.el), n: a.n };
  }
  if (a.k === 'deque' && b.k === 'deque') {
    if (a.n !== b.n) return BOT;
    return { k: 'deque', el: meet(a.el, b.el), n: a.n };
  }
  if (a.k === 'record' && b.k === 'record') {
    if (a.fields.length !== b.fields.length) return BOT;
    const fields: Array<{ name: string; kind: Kind }> = [];
    for (let i = 0; i < a.fields.length; i++) {
      if (a.fields[i].name !== b.fields[i].name) return BOT;
      const f = meet(a.fields[i].kind, b.fields[i].kind);
      if (f.k === 'bot') return BOT;
      fields.push({ name: a.fields[i].name, kind: f });
    }
    return record(fields);
  }
  if (a.k === 'variant' && b.k === 'variant') {
    if (a.name !== b.name || a.ctors.length !== b.ctors.length) return BOT;
    const ctors: Array<{ name: string; payload: Kind[] }> = [];
    for (let i = 0; i < a.ctors.length; i++) {
      const ca = a.ctors[i], cb = b.ctors[i];
      if (ca.name !== cb.name || ca.payload.length !== cb.payload.length) return BOT;
      const payload: Kind[] = [];
      for (let j = 0; j < ca.payload.length; j++) {
        const f = meet(ca.payload[j], cb.payload[j]);
        if (f.k === 'bot') return BOT;
        payload.push(f);
      }
      ctors.push({ name: ca.name, payload });
    }
    return { k: 'variant', name: a.name, ctors };
  }
  return BOT; // inter-sort meet (lit does not cross sorts)
}

function litCandidates(a: Kind, b: Kind): Kind[] {
  const out: Kind[] = [LIT];
  for (const x of [a, b]) {
    if (x.k === 'lit' && x.repr.r === 'decimal') out.push(x);
    if (x.k === 'dim' && x.repr.r === 'decimal') out.push({ k: 'lit', repr: x.repr });
  }
  // R23-Z6 : le candidat n'est plus une pure SÉLECTION d'opérande — deux reprs décimales qui
  // se CROISENT sur (scale, precision) ont pour GLB `lit·numReprMeet` (la loi R3-Z2 du meet
  // dim⊓dim, jamais appliquée ici : lit·decimal(2) ⊓ decimal(3,4)·price chutait en ⊥ alors
  // que lit·decimal(3, 2) est une borne inférieure — violation GLB, débusquée en peuplant
  // l'axe precision ; atteint seulement quand aucun opérande ne convient, donc le candidat
  // est ajouté EN DERNIER : quand un opérande convient, il EST le meet).
  const reprOf = (x: Kind) => ((x.k === 'lit' || x.k === 'dim') && x.repr.r === 'decimal' ? x.repr : null);
  const ra = reprOf(a), rb = reprOf(b);
  if (ra !== null && rb !== null) {
    const m = numReprMeet(ra, rb);
    if (m !== null && m.r === 'decimal') out.push({ k: 'lit', repr: m });
  }
  return out;
}

// ── (B) dimensional operator algebra (§3.2.2, A2/A3/A7) ────────────────────
// Every function returns ⊤ for an absent rule (⇒ [ErrDim] at the caller).

/** Constant values, when known, refine osc-bound arithmetic (rsi−50 → osc(-50,50)). */
export interface Operand {
  kind: Kind;
  constVal?: number;
}

const shiftOsc = (o: Extract<Kind, { k: 'osc' }>, by: number, sign: 1 | -1): Kind =>
  osc(o.lo + sign * by, o.hi + sign * by);

export function addClass(op: '+' | '-', a: Operand, b: Operand): Kind {
  const A = a.kind, B = b.kind;
  // categorical line: string + string → string (concatenation; the ONLY categorical arithmetic)
  if (A.k === 'string' && B.k === 'string') return op === '+' ? STRING : TOP;
  if (A.k === 'string' || B.k === 'string') return TOP;
  // lit ± x → x (with osc-bound shifting when the literal value is const-known)
  if (A.k === 'lit' && B.k === 'lit') {
    if (!numReprEq(A.repr, B.repr) && (A.repr.r === 'decimal') !== (B.repr.r === 'decimal')) return TOP; // [ErrRepr]
    return { k: 'lit', repr: decimalAdd(A.repr, B.repr) }; // A11: ± scale = max
  }
  if (A.k === 'lit' || B.k === 'lit') {
    const other = A.k === 'lit' ? B : A;
    const lit = A.k === 'lit' ? A : (B as Extract<Kind, { k: 'lit' }>);
    if (!isScalar(other)) return TOP;
    if (other.k === 'signal' || other.k === 'dir') return TOP; // no arithmetic on categorical-discrete
    // R24-Z6 : gate du MIX f64↔décimal SEULE ([ErrRepr]) — l'ancien `numReprEq` EXACT
    // sur-rejetait lit·dec(4) ± dim·dec(2) (scales ≠) que le frère dim×dim JOINT par A11
    // (max), avec en prime un message aval « dimensions incompatibles » MENTEUR (DIM0=DIM0,
    // la cause était le repr). Décimal↔décimal : le repr résultat suit la loi A11 (max),
    // miroir du bras lit×lit.
    const oRepr = other.k === 'dim' ? other.repr : F64;
    if ((lit.repr.r === 'decimal') !== (oRepr.r === 'decimal')) return TOP; // [ErrRepr]
    if (other.k === 'dim' && oRepr.r === 'decimal') return { ...other, repr: decimalAdd(lit.repr, oRepr) };
    if (other.k === 'osc') {
      const litVal = A.k === 'lit' ? a.constVal : b.constVal;
      if (litVal !== undefined) {
        // shift bounds; for `lit − osc` the interval negates then shifts
        if (A.k === 'lit' && op === '-') return osc(litVal - other.hi, litVal - other.lo);
        return shiftOsc(other, litVal, op === '-' ? -1 : 1);
      }
      return OSC_FULL;
    }
    // A14 §4 — la table lit ÉPINGLÉE au niveau kinds : `lit − point` est l'EXCEPTION (le
    // lit lit POINT, delta−point ∉ [Add]) → un DELTA (50 − tempC(20) = Δ30) ; partout
    // ailleurs le lit lit delta et l'adoption rend `other` tel quel.
    if (A.k === 'lit' && op === '-' && other.k === 'num' && other.meas?.bit === 'point') {
      return measNum({ units: other.meas.units, bit: 'delta' });
    }
    // [R126] fx ± lit suit son JUMEAU fx±fx (§3.1 : annotation droppée → ratio nu) : un taux
    // DÉCALÉ (fx+1, 1−fx) n'est plus un quotient de devises — l'adoption verbatim gardait la
    // paire et RÉ-ARMAIT la conversion × en silence (price[B,EUR] × (fx[USD/EUR]+1) passait
    // en price[B,USD] à 0 diagnostic). Le scaling ×lit, degré-1 dim-neutre, PORTE toujours.
    return other.k === 'ratio' && other.fx !== undefined ? RATIO : other;
  }
  if (!isScalar(A) || !isScalar(B)) return TOP;
  if (A.k === 'signal' || B.k === 'signal' || A.k === 'dir' || B.k === 'dir') return TOP;
  // A14 : `meas ± quantity` n'est PAS une arête énumérée (units §2 — le gate exige l'unité
  // IDENTIQUE ou un lit) ⇒ le défaut-⊤ de §3.2.0 ; l'absorption quantity ne blanchit jamais
  // un tag (ni ne droppe un bit de POINT en silence)
  if ((A.k === 'num' && A.meas) || (B.k === 'num' && B.meas)) {
    if (A.k === 'quantity' || B.k === 'quantity') return TOP;
  }
  if (A.k === 'quantity' || B.k === 'quantity') return decOperand(A) || decOperand(B) ? TOP : QUANTITY; // R24-AUDIT : quantity n'AVALE pas un décimal (mix [ErrRepr] — `x2 × (high+low)` passait l'infer puis unsup tardif)
  if (A.k === 'dim' && B.k === 'dim') {
    if (!dimEq(A.dim, B.dim)) return TOP; // dims ≠ → [ErrDim] (price+osc, price+volume…)
    // R24-Z6 (variante adjacente du fix lit×dim, MÊME jour) : gate du MIX f64↔décimal SEULE —
    // le numReprEq EXACT rejetait dim·dec(2) ± dim·dec(4) (« dimensions incompatibles » avec
    // deux dims IDENTIQUES affichées) là où routine/dag/lit×lit/lit×dim joignent par A11 ;
    // decimalAdd (max des scales, join des precisions) prend le relai.
    if ((A.repr.r === 'decimal') !== (B.repr.r === 'decimal')) return TOP; // [ErrRepr] (f64↔decimal)
    if (!assetCompat(A.asset, B.asset)) return TOP; // A9 : actifs/devises ≠ → [ErrDim] (BTC+ETH, BTC-USD+BTC-EUR)
    // the machine/calendar tag lives on VECTORS: duration±period → [ErrRepr], but an instant
    // absorbs either (t+duration exact, t+period DST-aware — both pt(T)+vec(T)→pt(T), A10)
    if (!A.pt && !B.pt && A.trepr !== B.trepr) return TOP;
    const repr = decimalAdd(A.repr, B.repr);
    const tag = assetMerge(A.asset, B.asset); // (B,Q) commun — ⊤ absorbé par la composante concrète
    const withTag = (k: Kind): Kind => (k.k === 'dim' && tag !== undefined ? { ...k, asset: tag } : k);
    // affine: pt−pt→vec · pt±vec→pt · vec±vec→vec · pt+pt→⊤ (point+point has no affine meaning;
    // the [Affine] Σλ route of the checker intercepts point combinations BEFORE this table)
    if (A.pt && B.pt) return op === '-' ? withTag(mkDim(A.dim, false, 'machine' === A.trepr ? repr : repr, 'machine')) : TOP;
    if (A.pt || B.pt) {
      if (op === '-' && !A.pt) return TOP; // vec − pt is not affine either
      return withTag(mkDim(A.dim, true, repr, 'machine'));
    }
    return withTag(mkDim(A.dim, false, repr, A.trepr));
  }
  if (A.k === 'dim' || B.k === 'dim') return TOP; // dimensioned ± sans-dim
  // A14 ± : gate d'IDENTITÉ de la MAP meas (units §2, la discipline A9 — pas le drop fx) ;
  // le BIT suit ensuite les arêtes [Add] (§4) : point−point→delta · point±delta→point ·
  // delta±delta→delta · point+point→⊤ (aucune lecture affine — la route [Affine] Σλ de
  // l'inférence intercepte les λ-combinaisons AVANT cette table, comme pour les prix).
  // Tout autre mélange (maps ≠, opérande sans-dim NU non-lit) ⇒ ⊤ [ErrDim] + quick-fix.
  if ((A.k === 'num' && A.meas) || (B.k === 'num' && B.meas)) {
    if (A.k === 'num' && B.k === 'num' && A.meas && B.meas && measScaleEq(A.meas, B.meas)) {
      const bA = A.meas.bit ?? null, bB = B.meas.bit ?? null;
      if (bA === null && bB === null) return A; // linéaire / composite bitless : identité
      if (bA === 'point' && bB === 'point') {
        return op === '-' ? measNum({ units: A.meas.units, bit: 'delta' }) : TOP; // pt−pt→delta ; pt+pt = ⊤
      }
      if (bA === 'point') return A; // point ± delta → point
      if (bB === 'point') return op === '+' ? B : TOP; // delta + point → point ; delta − point ∉ [Add]
      return A; // delta ± delta → delta
    }
    return TOP;
  }
  // arithmetic sans-dim spine closure
  if (A.k === 'osc' && B.k === 'osc') {
    return op === '+' ? osc(A.lo + B.lo, A.hi + B.hi) : osc(A.lo - B.hi, A.hi - B.lo);
  }
  if (A.k === 'ratio' && B.k === 'ratio') return RATIO;
  if (A.k === 'depth' && B.k === 'depth') return DEPTH;
  if (isArithSpine(A) && isArithSpine(B)) return NUM; // mixed roles degrade to num (see header note)
  return TOP;
}

function decimalAdd(a: NumRepr, b: NumRepr): NumRepr {
  if (a.r === 'decimal' && b.r === 'decimal') {
    return { r: 'decimal', scale: Math.max(a.scale, b.scale), precision: joinPrec(a.precision, b.precision) }; // A11: ± scale = max ; precision = join (R23-Z6)
  }
  return a;
}

export function mulClass(a: Operand, b: Operand): Kind {
  const A = a.kind, B = b.kind;
  if (A.k === 'lit' && B.k === 'lit') {
    if ((A.repr.r === 'decimal') !== (B.repr.r === 'decimal')) return TOP; // [ErrRepr]
    const mRepr = decimalMul(A.repr, B.repr);
    if (mRepr === null) return TOP; // R24-Z6 : scale-somme > 38 (miroir mulDec R10)
    return { k: 'lit', repr: mRepr }; // A11: × scale = sum
  }
  if (A.k === 'lit' || B.k === 'lit') {
    // lit × κ → κ (role-preserving: k·stdev→level, A7); osc bounds scale when const-known
    const other = A.k === 'lit' ? B : A;
    const lit = A.k === 'lit' ? A : (B as Extract<Kind, { k: 'lit' }>);
    if (!isScalar(other)) return TOP;
    if (other.k === 'signal' || other.k === 'dir') return TOP;
    // R24-Z6 : la gate du MIX f64↔décimal MANQUAIT ici (le ± l'a toujours eue) — `close *
    // 1.50d` / `ratio * 1.5d` DISSOLVAIENT le lit décimal dans κ : infer silencieux puis
    // unsup générique au lowering, quand le + rejette [ErrRepr] net à l'infer. Miroir exact
    // du ± ; décimal↔décimal : repr résultat = loi A11 du × (somme des scales), miroir du
    // bras lit×lit — le kind ne MENT plus (la valeur fold à la somme).
    const oRepr = other.k === 'dim' ? other.repr : F64;
    if ((lit.repr.r === 'decimal') !== (oRepr.r === 'decimal')) return TOP; // [ErrRepr]
    if (other.k === 'dim' && oRepr.r === 'decimal') {
      const mRepr = decimalMul(lit.repr, oRepr);
      return mRepr === null ? TOP : { ...other, repr: mRepr }; // R24-Z6 : scale-somme bornée
    }
    if (other.k === 'osc') {
      const v = A.k === 'lit' ? a.constVal : b.constVal;
      if (v !== undefined) {
        const lo = other.lo * v, hi = other.hi * v;
        return osc(Math.min(lo, hi), Math.max(lo, hi));
      }
      return OSC_FULL;
    }
    // A14 §4 : lit × POINT affine — le K offset-0 compose K-LINÉAIRE (re-entry delta :
    // tempK(300)×2 → meas[K·delta]) ; un autre point PASSE en λ-scaling (la route [Affine]
    // Σλ de l'inférence possède le kind final — jamais un ride-through silencieux)
    if (other.k === 'num' && other.meas?.bit === 'point') {
      const leg = measProductLeg(other.meas);
      if (leg !== 'point-blocked') return measResultKind(measCompose(leg, null, false).tag);
    }
    return other;
  }
  if (!isScalar(A) || !isScalar(B)) return TOP;
  if (A.k === 'signal' || B.k === 'signal' || A.k === 'dir' || B.k === 'dir') return TOP;
  // A14 : quantity n'est PAS un co-opérande sans-dim énuméré (units §2 liste ratio/osc/
  // num-nu/lit) ⇒ défaut-⊤ (§3.2.0) — une dimension EFFACÉE pourrait cacher de la finance
  if ((A.k === 'num' && A.meas) || (B.k === 'num' && B.meas)) {
    if (A.k === 'quantity' || B.k === 'quantity') return TOP;
  }
  if (A.k === 'quantity' || B.k === 'quantity') return decOperand(A) || decOperand(B) ? TOP : QUANTITY; // R24-AUDIT : quantity n'AVALE pas un décimal (mix [ErrRepr] — `x2 × (high+low)` passait l'infer puis unsup tardif)
  if (A.k === 'dim' && B.k === 'dim') {
    // R24-Z6 : gate MIX seule (miroir du ± dim×dim et du lit×dim — le numReprEq exact
    // rejetait deux dims décimaux à scales ≠ que les 3 autres jambes joignent par A11)
    if ((A.repr.r === 'decimal') !== (B.repr.r === 'decimal')) return TOP;
    const mRepr = decimalMul(A.repr, B.repr);
    if (mRepr === null) return TOP; // R24-Z6 : scale-somme > 38 — miroir de mulDec (R10)
    const d = dimAdd(A.dim, B.dim); // group law (A2) — points multiply as their dimension
    return tagDimResult(dimResult(d, mRepr), d, A, B, '*');
  }
  if (A.k === 'dim' || B.k === 'dim') {
    const other = A.k === 'dim' ? B : A;
    if (other.k === 'num' && other.meas) {
      // A14 pont temps (dispatché AVANT le mur, le précédent fx-edge) : une `duration`
      // MACHINE entre comme la jambe exacte {s:1} — `meas[u·s⁻¹] × duration → meas[u]` ;
      // un `period` calendaire ou tout autre kind dimensionnel = le MUR mixte (units §2,
      // arête énumérée SYMÉTRIQUE `D ×/÷ meas[u]` → [ErrDim]). `D × sans-dim nu` scellé intact.
      if (measLegOf(A) && measLegOf(B)) {
        const la = measProductLeg(measLegOf(A)!), lb = measProductLeg(measLegOf(B)!);
        // §4 : un point ×/÷ duration est refusé COMME POINT, AVANT le carve-out machine
        if (la === 'point-blocked' || lb === 'point-blocked') return TOP;
        const r = measCompose(la, lb, false);
        return measResultKind(r.tag);
      }
      return TOP;
    }
    // D × sans-dim → D (P⁰ neutral; ratio / osc / num scalars preserve the dimensioned role)
    const d = A.k === 'dim' ? A : (B as Extract<Kind, { k: 'dim' }>);
    const r = A.k === 'dim' ? B : A;
    // R24-AUDIT : un dim DÉCIMAL × un sans-dim est un MIX f64↔décimal (ratio/osc/num sont
    // f64 par nature, sans repr) — la jambe lit×κ a sa gate (R24), la jambe dim×sans-dim
    // l'AVALAIT : `x2 * rsi(close, 2)` passait l'infer en silence puis mourait en unsup
    // « mélange » au lowering. Rejet net [ErrRepr].
    if (d.repr.r === 'decimal') return TOP;
    // A9 règle de RÔLE FX : (× par fx[N/D]) réécrit la quote D → N — conversion = annulation
    // d'unité ; une quote qui ne matche pas la paire = [ErrDim] (mauvaise devise attrapée)
    if (r.k === 'ratio' && r.fx !== undefined && d.dim.P !== 0) {
      // R14 phase-finale (défense-en-profondeur, ceinture INATTEIGNABLE-prouvée) : la règle
      // de rôle fx est la seule attacheuse de tag SANS la garde R13 (P<0/V<0) — protégée
      // aujourd'hui par l'invariant #baseccy (un P⁻ⁿ NU porte la quote implicite, jamais
      // égale à un den concret — 527 constructions, 0 atteinte). Si un futur producteur
      // laissait exister un P⁻ⁿ nu à quote concrète/⊤, cette branche frapperait le
      // réciproque taggé sans elle. Miroir exact du verdict R13.
      if (d.dim.P < 0 || d.dim.V < 0) return TOP;
      // Consigné fx-exposant (GO owner 2026-07-24, option 1) : la conversion n'est vraie
      // que pour UN facteur de prix (×taux¹) — sur P^k≥2 la règle réécrivait la quote en
      // appliquant le taux LINÉAIREMENT (P²[USD] × fx → étiqueté P²[EUR], valeur fausse
      // d'un facteur taux^(k−1), silencieuse). Gate P === 1 : convertir AVANT d'élever —
      // (close × fx)² ; V/T/I/rad libres (pv et P·T⁻¹ = UN facteur prix, exacts).
      if (d.dim.P !== 1) return TOP;
      const q = (d.asset ?? { base: '#primary', quote: BASECCY }).quote;
      if (q === null) return { ...d, asset: { base: d.asset?.base ?? null, quote: null } }; // ⊤quote reste ⊤
      if (q !== r.fx.den) return TOP; // btcUsd × fx[USD/EUR] = non-sens — la paire convertit den→num
      // R72-Z2 volet A : `?? '#primary'` mordait AUSSI un tag PRÉSENT à base ⊤ (null) — le
      // narrow ⊤→implicite-concret sur-rejetait ensuite (cmp vs base concrète) avec un
      // message « ¤ » menteur ; seul l'ABSENT reçoit l'implicite.
      return { ...d, asset: normAsset({ base: d.asset === undefined ? '#primary' : d.asset.base, quote: r.fx.num }) }; // R14-Z2
    }
    return d;
  }
  // A14 × : composition des maps d'exposants (units §2) — collision cross-symbole d'une même
  // famille → unification au CANONIQUE (facteurs exacts value-foldés par l'abaissement, même
  // helper measCompose = SSOT) ; full-cancellation → ratio ; co-opérande sans-dim = map vide
  // (le D×ratio→D scellé appliqué à l'axe — le tag ride, jamais élargi).
  if ((A.k === 'num' && A.meas) || (B.k === 'num' && B.meas)) {
    // §4 dispatch point (PRÉ-EMPTE le ride-through sans-dim) : un point n'entre jamais en
    // produit — sauf le K offset-0, K-linéaire (bit strippé, re-entry delta à la sortie)
    const la = A.k === 'num' && A.meas ? measProductLeg(A.meas) : null;
    const lb = B.k === 'num' && B.meas ? measProductLeg(B.meas) : null;
    if (la === 'point-blocked' || lb === 'point-blocked') return TOP;
    const r = measCompose(la, lb, false);
    return measResultKind(r.tag);
  }
  // Règle de rôle ×-P⁰ (compute §6 L360/§9, arête DÉCLARÉE §4.6.4 — S10a) : un produit de
  // deux sans-dim est un NOMBRE, ni ratio ni oscillateur (`ratio×ratio→num` ; retombée §9 :
  // `fx×fx→num`, l'annotation fx tombe). Le ÷ garde son coin P⁰ → RATIO (divClass, L832).
  // Auto-corrige variance/covar(vec<ratio>)→num via dispersionProductKind (obs S5 r5).
  // (union merge : le bloc A14 meas [units] PRÉ-EMPTE, l'arête ×-P⁰ [compute S10a] suit)
  if (A.k === 'ratio' && B.k === 'ratio') return NUM;

  if (isArithSpine(A) && isArithSpine(B)) return NUM;
  return TOP;
}

/** R24-Z6 : null = scale-somme HORS DOMAINE (> 38) — miroir exact de mulDec (R10) et de
 *  l'annotation-gate (R23) : la jambe KIND fabriquait un `decimal(40)` que les deux autres
 *  jambes rejettent. Les callers rendent ⊤. */
function decimalMul(a: NumRepr, b: NumRepr): NumRepr | null {
  if (a.r === 'decimal' && b.r === 'decimal') {
    if (a.scale + b.scale > 38) return null;
    return { r: 'decimal', scale: a.scale + b.scale, precision: joinPrec(a.precision, b.precision) }; // A11: × scale = sum ; precision = join (R23-Z6)
  }
  return a;
}

export function divClass(a: Operand, b: Operand): Kind {
  const A = a.kind, B = b.kind;
  if (A.k === 'lit' && B.k === 'lit') {
    if ((A.repr.r === 'decimal') !== (B.repr.r === 'decimal')) return TOP; // [ErrRepr]
    return { k: 'lit', repr: A.repr }; // A11 ÷ is non-closed: P1 keeps the numerator repr
  }
  if (B.k === 'lit') {
    if (!isScalar(A)) return TOP;
    if (A.k === 'signal' || A.k === 'dir') return TOP;
    // A14 §4 : POINT ÷ lit — K compose K-linéaire ; autre point = λ-scaling (route [Affine]
    // de l'inférence — le kind kinds-level reste le point, jamais consommé tel quel)
    if (A.k === 'num' && A.meas?.bit === 'point') {
      const la = measProductLeg(A.meas);
      if (la !== 'point-blocked') return measResultKind(measCompose(la, null, true).tag);
      return A;
    }
    if (A.k === 'osc') {
      const v = b.constVal;
      if (v !== undefined && v !== 0) {
        const lo = A.lo / v, hi = A.hi / v;
        return osc(Math.min(lo, hi), Math.max(lo, hi));
      }
      return OSC_FULL;
    }
    return A;
  }
  if (A.k === 'lit') {
    if (!isScalar(B) || B.k === 'signal' || B.k === 'dir') return TOP;
    if (B.k === 'dim') return recipDim(B); // lit ÷ D : taggé → [ErrDim] (OQ-AC1 [R123]) ; implicite → D⁻¹ nu
    if (B.k === 'num' && B.meas) {
      // A14 : lit ÷ meas[u] → meas[u⁻¹] (le miroir de lit÷D→D⁻¹) — un POINT au dénominateur
      // n'est PAS une λ-forme (§4) : refusé sauf K offset-0
      const lb = measProductLeg(B.meas);
      if (lb === 'point-blocked') return TOP;
      return measResultKind(measCompose(null, lb, true).tag);
    }
    // A9 §3.3 [R123] : `lit(1) ÷ fx[Q1/Q2] → fx[Q2/Q1]` — la RÉCIPROQUE fx, SEULE voie
    // d'inversion de tag (numérateur = littéral 1 reconnu au const-fold, matché AVANT la
    // coercition ≤ ratio ⇒ arête DISJOINTE de `ratio NU ÷ fx → ratio` ; `2 ÷ fx` → ratio nu).
    if (B.k === 'ratio' && B.fx !== undefined && a.constVal === 1) {
      return { k: 'ratio', fx: { num: B.fx.den, den: B.fx.num } };
    }
    return B.k === 'ratio' ? RATIO : NUM;
  }
  if (!isScalar(A) || !isScalar(B)) return TOP;
  if (A.k === 'signal' || B.k === 'signal' || A.k === 'dir' || B.k === 'dir') return TOP;
  // A14 : quantity ∉ co-opérandes sans-dim énumérés ⇒ défaut-⊤ (§3.2.0), voir mulClass
  if ((A.k === 'num' && A.meas) || (B.k === 'num' && B.meas)) {
    if (A.k === 'quantity' || B.k === 'quantity') return TOP;
  }
  if (A.k === 'quantity' || B.k === 'quantity') return decOperand(A) || decOperand(B) ? TOP : QUANTITY; // R24-AUDIT : quantity n'AVALE pas un décimal (mix [ErrRepr] — `x2 × (high+low)` passait l'infer puis unsup tardif)
  if (A.k === 'dim' && B.k === 'dim') {
    // A11: ÷ on decimal is the one non-closed op (explicit target scale + rounding). P1 keeps
    // the numerator repr on the dimension result; the explicit-scale division form arrives
    // with the decimal.* stdlib.
    const d = dimSub(A.dim, B.dim); // price÷price→ratio, level÷barspan→slope, pv÷volume→price…
    return tagDimResult(dimResult(d, A.repr.r === 'decimal' || B.repr.r === 'decimal' ? A.repr : F64), d, A, B, '/');
  }
  if (A.k === 'dim') {
    // A14 : le MUR mixte / pont temps EN ÷ — `dim ÷ meas` : une `duration` MACHINE = la jambe
    // {s:1} (`meas[u]÷duration→meas[u·s⁻¹]`, distance÷temps=vitesse), tout autre dim = [ErrDim].
    // Dispatché AVANT la règle FX (meas est un num-taggé, fx un ratio-taggé — disjoints).
    if (B.k === 'num' && B.meas) {
      const lb = measProductLeg(B.meas);
      if (measLegOf(A) && lb !== 'point-blocked') return measResultKind(measCompose(measLegOf(A), lb, true).tag);
      return TOP;
    }
    // A9 : ÷ par fx[N/D] = conversion INVERSE (quote N → D)
    if (B.k === 'ratio' && B.fx !== undefined && A.dim.P !== 0) {
      if (A.dim.P < 0 || A.dim.V < 0) return TOP; // R14 : ceinture miroir du site × (défense-en-profondeur, inatteignable-prouvée)
      if (A.dim.P !== 1) return TOP; // consigné fx-exposant option 1 : UN facteur de prix (miroir du site ×)
      const q = (A.asset ?? { base: '#primary', quote: BASECCY }).quote;
      if (q === null) return { ...A, asset: { base: A.asset?.base ?? null, quote: null } };
      if (q !== B.fx.num) return TOP;
      return { ...A, asset: normAsset({ base: A.asset === undefined ? '#primary' : A.asset.base, quote: B.fx.den }) }; // R14-Z2 + R72-Z2 volet A (miroir du site ×)
    }
    return A; // D ÷ sans-dim → D
  }
  if (B.k === 'dim') {
    // A14 : `meas ÷ dim` — pont temps (duration jambe {s:1}) sinon mur mixte [ErrDim]
    if (A.k === 'num' && A.meas) {
      const la = measProductLeg(A.meas);
      // §4 : un point ÷ duration est refusé COMME POINT, avant le carve-out machine
      if (measLegOf(B) && la !== 'point-blocked') return measResultKind(measCompose(la, measLegOf(B), true).tag);
      return TOP;
    }
    return recipDim(B); // A9 : sans-dim ÷ D — taggé → [ErrDim] (règle absente, OQ-AC1 [R123]) ; implicite → D⁻¹ nu
  }
  // A14 ÷ : composition des maps (exposants soustraits) — collision→canonique value-foldée,
  // full-cancellation → ratio (`meas[km] ÷ meas[m] → ratio` ×1000, LE golden units §7) ;
  // meas ÷ sans-dim nu → meas (co-opérande = map vide) ; sans-dim nu ÷ meas → map inversée.
  if ((A.k === 'num' && A.meas) || (B.k === 'num' && B.meas)) {
    const la = A.k === 'num' && A.meas ? measProductLeg(A.meas) : null;
    const lb = B.k === 'num' && B.meas ? measProductLeg(B.meas) : null;
    if (la === 'point-blocked' || lb === 'point-blocked') return TOP; // §4 dispatch point
    const r = measCompose(la, lb, true);
    return measResultKind(r.tag);
  }
  // A9 §3.3 [R123] : CHAÎNAGE triangulaire `fx[A/Q] ÷ fx[B/Q] → fx[A/B]` — le dénominateur Q
  // PARTAGÉ s'annule (cross-rate) ; A=B → fx[A/A] NORMALISÉ en ratio nu. Toute autre paire
  // (fx,fx) — pivot numérateur partagé ou aucun — reste ratio nu (seule cellule énumérée ;
  // annotation droppée). Les annotations fx ne portent que des clés CONCRÈTES (armement §3.3).
  if (A.k === 'ratio' && A.fx !== undefined && B.k === 'ratio' && B.fx !== undefined && A.fx.den === B.fx.den) {
    return A.fx.num === B.fx.num ? RATIO : { k: 'ratio', fx: { num: A.fx.num, den: B.fx.num } };
  }
  return RATIO; // sans-dim ÷ sans-dim → ratio (multiplicative comparison: bbw, vortex)
}

/** A9 [R123-Z2, ruling OQ-AC1 2026-07-14] : le RÉCIPROQUE `1 ÷ D`. Un D TAGGÉ est REFUSÉ à la
 *  source — la dispatch ÷ énumérée (§3.3/§8.5c) n'a AUCUNE arête `lit ÷ price` : le bypass ±
 *  `1/price[BTC,USD] + 1/price[ETH,USD]` ne COMPOSE même plus, sans introduire de kind P⁻¹
 *  taggé (l'ancien tag INVERSÉ base↔quote de la revue Z2-F1 fermait le bypass mais violait le
 *  ruling — un pin de build n'est pas un ruling). L'inversion de tag n'existe que sur l'axe-
 *  paire fx : `lit(1) ÷ fx[Q1/Q2] → fx[Q2/Q1]` (divClass, arête dédiée). L'IMPLICITE (non
 *  taggé — le primaire du chart) reste PERMISSIF au ÷ : D⁻¹ nu (chemin mono-actif intact). */
function recipDim(B: Extract<Kind, { k: 'dim' }>): Kind {
  if (B.asset !== undefined) return TOP; // OQ-AC1 : règle absente ⇒ [ErrDim] — UNE source de vérité pour les 2 sites d'appel
  return dimResult(dimSub(DIM0, B.dim), F64);
}

/** A9 : tags du résultat d'un ×/÷ dimensionné. Enumération par-famille (§4.6.4) :
 *  • résultat SANS-DIM (ratio) : même-(B,Q) → ratio nu ; même-B & quotes concrètes ≠ → fx[QA/QB]
 *    (÷ seulement) ; même-Q & bases ≠ → ratio nu (cross-rate) ; B ET Q concrètement ≠ → [ErrDim].
 *  • résultat DIMENSIONNÉ : quote portée si P≠0 (concordante, ⊤ absorbé, discordance → [ErrDim]) ;
 *    base portée SAUF pv (P¹V¹ — money-flow, base droppée par design) ; bases concrètes
 *    discordantes → [ErrDim]. Deux opérandes non-taggés → résultat non-taggé (mono-actif intact). */
function tagDimResult(res: Kind, d: Dim, A: Extract<Kind, { k: 'dim' }>, B: Extract<Kind, { k: 'dim' }>, op: '*' | '/'): Kind {
  if (A.asset === undefined && B.asset === undefined) return res; // chemin mono-actif : intact
  const ea = A.asset ?? { base: '#primary', quote: BASECCY };
  const eb = B.asset ?? { base: '#primary', quote: BASECCY };
  if (res.k === 'ratio') {
    // A9 — L'ACTIF IMPLICITE (le primaire du chart, non taggé) est PERMISSIF au `÷` : un
    // quotient de deux prix est TOUJOURS un cross-rate valide (`series("ETH").close / close`
    // = force relative vs le chart — LE cas d'usage), et l'actif du chart n'est pas connu à
    // la compile. Il reste STRICT au `±` et aux comparaisons (additionner deux prix d'actifs
    // possiblement différents est un non-sens indémontrable ⇒ [ErrDim], cf. assetCompat).
    if (A.asset === undefined || B.asset === undefined) return RATIO;
    const sameB = ea.base !== null && ea.base === eb.base;
    const sameQ = ea.quote !== null && ea.quote === eb.quote;
    if (op === '/' && sameB && !sameQ && ea.quote !== null && eb.quote !== null) {
      return { k: 'ratio', fx: { num: ea.quote, den: eb.quote } }; // taux de change (A9)
    }
    if (sameB || sameQ) return RATIO; // spread même-base / cross-rate même-quote
    if (ea.base !== null && eb.base !== null && ea.quote !== null && eb.quote !== null) return TOP; // tout ≠ = non-sens
    return RATIO; // une composante ⊤ : générique, permissif
  }
  if (res.k !== 'dim') return res;
  // R88-Z2 : un résultat FULLY SANS-DIM (P=0 ∧ V=0 — donc ni price ni volume ni pv) est un
  // CROSS-RATE ; en f64 dimResult le rend RATIO (branche permissive ci-dessus), mais en
  // DÉCIMAL R24-Z6 le garde `dim0·decimal` (pour préserver le repr) — il tombait alors dans
  // les checks STRICTS dimensionnés ci-dessous et SUR-REJETTAIT un cross-rate décimal légal
  // (`decimal.div(toDecimal(BTC), toDecimal(ETH))` → ⊤, blanchi à 0 diagnostic par str()).
  // Il doit suivre la MÊME doctrine PERMISSIVE que la branche ratio (un implicite → permissif ;
  // base ET quote concrètement ≠ → non-sens [ErrDim] ; sinon accepté), jamais les checks
  // stricts. Le dim0 ne porte pas de fx (réservé au kind ratio) : le taux décimal reste nu.
  if (dimIsZero(res.dim)) {
    if (A.asset === undefined || B.asset === undefined) return res; // implicite → permissif (cross-rate vs chart)
    const sameB = ea.base !== null && ea.base === eb.base;
    const sameQ = ea.quote !== null && ea.quote === eb.quote;
    const allConcreteDiff = ea.base !== null && eb.base !== null && ea.quote !== null && eb.quote !== null && !sameB && !sameQ;
    return allConcreteDiff ? TOP : res; // tout concrètement ≠ = non-sens ; sinon cross-rate accepté
  }
  const carriesQ = res.dim.P !== 0;
  const isPv = res.dim.P === 1 && res.dim.V === 1 && res.dim.T === 0 && res.dim.I === 0 && res.dim.rad === 0;
  // discordance de QUOTE concrète = [ErrDim] MÊME quand le résultat n'en porte pas (P=0 :
  // pv[·,USD] ÷ price[B,EUR] mélange les devises — revue T2 L1, le drop silencieux masquait)
  if (!compOk(ea.quote, eb.quote)) return TOP;
  const q = compMerge(ea.quote, eb.quote);
  if (carriesQ && q === undefined) return TOP;
  const bOk = compOk(ea.base, eb.base);
  if (!bOk) {
    // R120-Z2 (RULING OWNER « × différencié », miroir du ÷ R99) : bases concrètes ≠ MAIS les
    // DEUX opérandes ANCRÉS à la MÊME devise concrète = la forme COVARIANCE (Δ[BTC,USD] ×
    // Δ[ETH,USD] — terme de covar/β/portefeuille ; EWMA-covar = ema(Δ×Δ, n)) : la base
    // s'ÉLARGIT (⊤base) et la QUOTE est PRÉSERVÉE — la sûreté devise reste au ± aval
    // (P²[⊤base,USD] + P²[⊤base,EUR] = [ErrDim] ; l'accumulation same-quote = la variance de
    // portefeuille, légale). Spec §3.4 AMENDÉE [R120] : l'« élargit par-composante partout »
    // originel était trop lax (cross-devise, price×volume cross-base = pièges) ; le tout-strict
    // du build interdisait la covariance manuelle (incohérent vs stat.covar widen ratifié §3.5
    // et vs le ÷ différencié R99). Toute autre forme bases-≠ — quote ABSENTE d'un côté (le
    // piège money-flow price[B1]×volume[B2], isPv en ceinture), quote ⊤, résultat sans ancre
    // de quote (V², carriesQ faux) — reste [ErrDim] fail-closed.
    if (!(carriesQ && !isPv && ea.quote !== null && ea.quote === eb.quote)) return TOP;
  }
  const b = bOk ? compMerge(ea.base, eb.base) : null; // bases ≠ légales (covariance) → ⊤base
  const tag: AssetTag = { base: isPv ? null : b, quote: carriesQ ? (q as string | null) : null };
  // R72-Z2 volet B : un tag TOUT-⊤ produit d'opérandes TAGGÉS est PORTÉ {⊤,⊤} — plus JAMAIS
  // dissous en absent (= l'implicite CONCRET du chart) : la dissolution ouvrait la
  // SOUS-réjection (pv d'actif à quote inconnue + pv du chart accepté sans diagnostic — la
  // gate ± contournée) ET la SUR-réjection (le ⊤ n'absorbait plus face à un tag concret).
  // Le chemin mono-actif (2 opérandes non-taggés) sort en tête de fonction — ici ≥1 opérande
  // visait un actif. showAssetTag rend ⊤base/⊤quote (affichage véridique).
  // n'étiquette pas les dims hors-actif pures (T/I/rad seuls) : rien contenant P ni V
  if (res.dim.P === 0 && res.dim.V === 0) return res;
  // R71-Z2 : normAsset — le frère ×/÷ du producteur fuyant assetMerge (les branches fx
  // :892/:991 normalisent depuis R14 ; la branche dimensionnée générique ne le faisait pas).
  const nt = normAsset(tag);
  // R13 phase-finale (finding MED, jumeau ÷ du R12) : un exposant NÉGATIF sur P ou V ne
  // porte JAMAIS le tag d'actif — le réciproque taggé est irreprésentable (OQ-AC1 ; le
  // garde recipDim ne couvrait que les numérateurs lit/sans-dim, la branche dim÷dim
  // générique fabriquait dim[P⁻ⁿ][asset] — price/(price·price), pow²/pow³ — que la règle
  // de rôle fx consommait en mis-conversion silencieuse fx²). MÊME verdict que les jumeaux
  // 1.0÷price et pow(price, k<0) : TOP (l'appelant émet son ErrDim). Les axes T/I/rad
  // restent libres — les TAUX taggés (P·T⁻¹) sont scellés légaux.
  if (nt !== undefined && (res.dim.P < 0 || res.dim.V < 0)) return TOP;
  return nt === undefined ? res : { ...res, asset: nt };
}

/** Map an exponent vector back to a kind: zero → ratio; an exact P¹ is the PRICE point
 * (frozen A2 line `pv÷volume→price`; level÷ratio never routes here — it returns its operand). */
function dimResult(d: Dim, repr: NumRepr): Kind {
  // R24-Z6 : des dims qui S'ANNULENT retombaient en RATIO nu — sans champ repr, le DÉCIMAL
  // se perdait (dim·dec2 × dim·dec4 → ratio ⇒ mélanges/pertes en aval), la variante × du
  // finding decimal.div (F3). Le sans-dimension DÉCIMAL est dim0·decimal (≡ annotation).
  if (dimIsZero(d)) return repr.r === 'decimal' ? mkDim(d, false, repr, 'machine') : RATIO;
  if (d.P === 1 && d.V === 0 && d.T === 0 && d.I === 0 && d.rad === 0) return mkDim(d, true, repr, 'machine');
  return mkDim(d, false, repr, 'machine');
}

// ── comparisons (§3.2.2 two families) ───────────────────────────────────────

/** A14 : les comparaisons gatent sur l'IDENTITÉ du tag meas comme `±` (units §2 — le
 * `[CmpOrd]`/`[CmpEq]` A9 scellé, §3.2.3) : `meas[m] < meas[ft]` = [ErrDim] + quick-fix
 * toUnit — la sûreté ne repose JAMAIS sur le chemin d'élargissement du ⊔. Un `lit`
 * adopte l'échelle de son opérande (l'arête lit scellée). */
export function measCmpGateOk(a: Kind, b: Kind): boolean {
  if (a.k === 'lit' || b.k === 'lit') return true;
  const mA = a.k === 'num' ? a.meas : undefined;
  const mB = b.k === 'num' ? b.meas : undefined;
  if (!mA && !mB) return true;
  return !!mA && !!mB && measTagEq(mA, mB);
}

/** [CmpOrd] < > <= >= cross_*: ordered-SCALAR sort only, dimensionally compatible. */
export function cmpOrd(a: Kind, b: Kind): Kind {
  if (a.k === 'dir' || b.k === 'dir') return TOP; // dir is out of order — compare by == only
  if (!isScalar(a) || !isScalar(b)) return TOP;
  if (!measCmpGateOk(a, b)) return TOP; // A14 : tags meas ≠ → [ErrDim] (jamais via le join)
  if (a.k === 'dim' && b.k === 'dim' && dimEq(a.dim, b.dim) && !assetCompat(a.asset, b.asset)) return TOP; // A9 : [CmpOrd] gate sur (B,Q)
  const j = join(a, b);
  if (j.k === 'quantity' || j.k === 'top') return TOP; // price<osc → [ErrDim]
  return SIGNAL;
}

/** [CmpEq] == !=: decidable equality — bit-eq string/dir/color + scalars; deep for record/vec/variant.
 * `assetGate` (défaut = assetCompat DURCI) : le point d'injection de la compat-actif — la famille
 * SÉLECTION/APPARTENANCE passe assetCompatPermissiveWiden (cmpEqSelectGates, ruling Finding 2) ; tout
 * autre appelant (scalaire ==, join-key §3.6c qui COMBINE) garde le défaut durci. Threadé dans leafEq. */
export function cmpEq(a: Kind, b: Kind, assetGate: (x: AssetTag | undefined, y: AssetTag | undefined) => boolean = assetCompat): Kind {
  if (consumedEqSort(a) || consumedEqSort(b)) return TOP; // [ErrArg] : sortes consommées et fonctions statiques
  if (a.k === 'string' && b.k === 'string') return SIGNAL;
  if (a.k === 'color' && b.k === 'color') return SIGNAL;
  // R25-Z6 : l'idiome `dir == 1` accepte un LIT — mais un lit·DÉCIMAL passait par la même
  // porte (mix repr : dir est f64 ±1/na par nature) et mourait au LOWERING (« mélange
  // décimal / f64 »), bind mort = 0 diagnostic. Refusé ICI ⇒ ⊤ (join(dir, lit·dec) = ⊤
  // aussi : pas de repli accidentel) ; l'infer nomme alors le mix [ErrRepr], et le conseil
  // toFloat est VRAI (`toFloat(1.50d) == dir` est légal).
  const dirLitOk = (k: Kind): boolean => k.k === 'lit' && k.repr.r !== 'decimal';
  if (a.k === 'dir' && (b.k === 'dir' || dirLitOk(b))) return SIGNAL;
  if (b.k === 'dir' && dirLitOk(a)) return SIGNAL;
  if (isScalar(a) && isScalar(b)) {
    if (!measCmpGateOk(a, b)) return TOP; // A14 : le gate d'identité vaut pour == != aussi
    if (a.k === 'dim' && b.k === 'dim' && dimEq(a.dim, b.dim) && !assetGate(a.asset, b.asset)) return TOP; // A9 : [CmpEq] gate sur (B,Q) — assetGate injectable (SELECT = permissif ⊤-widen)
    const j = join(a, b);
    if (j.k === 'quantity' || j.k === 'top') return TOP;
    return SIGNAL;
  }
  if ((a.k === 'record' && b.k === 'record') || (a.k === 'vec' && b.k === 'vec') || (a.k === 'variant' && b.k === 'variant')) {
    if (join(a, b).k === 'top') return TOP; // FORMES ≠ (champs/ctors) ⇒ [ErrDim]
    // R12-Z2 : la compat des FEUILLES récurse cmpEq — `join` ÉLARGIT un mismatch d'actif
    // (⊤base) au lieu de le rejeter : record == record CROSS-ACTIF passait alors que le
    // scalaire rejette (la gate A9 ci-dessus). Formes = join ; feuilles = leafEq
    // (couvre récursivement record-de-record, vec-de-record, charges de variant).
    // R13 : leafEq = cmpEq + belt DÉCIMAL — une feuille à repr decimal est un compare
    // RUNTIME au lowering (bundleEq belt « == sur un champ décimal ») alors que le
    // SCALAIRE top-level dec==dec est const-foldé légal : le miroir exige le rejet ICI.
    const leafEq = (x: Kind, y: Kind): boolean => {
      const dec = (k: Kind): boolean => (k.k === 'lit' || k.k === 'dim') && k.repr.r === 'decimal';
      return !dec(x) && !dec(y) && cmpEq(x, y, assetGate).k !== 'top';
    };
    if (a.k === 'record') {
      const bb = b as Extract<Kind, { k: 'record' }>;
      return a.fields.every((f) => { const g = bb.fields.find((x) => x.name === f.name); return g !== undefined && leafEq(f.kind, g.kind); }) ? SIGNAL : TOP;
    }
    // R13 (bord R12v2) : le contrôle de LONGUEUR manquait à la branche vec seule (record
    // l'a via join, variant via payload.length) — infer acceptait `[a,b] == [c]` que le
    // lowering rejetait en unsup (mirror-break, la voie unsup doit être inatteignable).
    if (a.k === 'vec') { const bv = b as Extract<Kind, { k: 'vec' }>; return a.n === bv.n && leafEq(a.el, bv.el) ? SIGNAL : TOP; }
    const bb = b as Extract<Kind, { k: 'variant' }>;
    return a.ctors.every((c) => { const g = bb.ctors.find((x) => x.name === c.name); return g !== undefined && c.payload.length === g.payload.length && c.payload.every((k, j) => leafEq(k, g.payload[j])); }) ? SIGNAL : TOP;
  }
  return TOP;
}

/** A14-R20 : le gate d'identité meas STRUCTUREL — la version RÉCURSIVE de measCmpGateOk
 * pour les décisions d'égalité des lecteurs/union sur clés de conteneur : l'axe meas d'une
 * clé record/vec/variant est IMBRIQUÉ dans ses FEUILLES (la leçon-axes R116/R117 appliquée
 * à NOS propres fixes R14/§1.23 — le gate shallow laissait le widen champ→num décider le
 * dédup BRUT : {u:m2000}∪{u:km2} métamorphique-divergent, fausse présence/absence get/has).
 * Marche PARALLÈLE des feuilles, le MIROIR de la récursion de cmpEq (champs par NOM, vec
 * par élément, variant par ctor+payload) — meas-SEUL : aucune jambe asset ni repr (R96/R100
 * souverains, le décimal garde sa ceinture), measCmpGateOk au scalaire (lit adopte,
 * one-sided gate). Une divergence de FORME rend true : l'incompatibilité de forme est
 * jugée par join/needForm, jamais par l'axe meas. */
export function measKeyGateOkDeep(a: Kind, b: Kind): boolean {
  if (a.k === 'record' && b.k === 'record') {
    return a.fields.every((f) => {
      const g = b.fields.find((x) => x.name === f.name);
      return g === undefined || measKeyGateOkDeep(f.kind, g.kind);
    });
  }
  if (a.k === 'vec' && b.k === 'vec') return measKeyGateOkDeep(a.el, b.el);
  if (a.k === 'variant' && b.k === 'variant') {
    return a.ctors.every((c) => {
      const g = b.ctors.find((x) => x.name === c.name);
      if (g === undefined || c.payload.length !== g.payload.length) return true;
      return c.payload.every((p, i) => measKeyGateOkDeep(p, g.payload[i]));
    });
  }
  return measCmpGateOk(a, b);
}

/** SSOT du gate d'une op de SÉLECTION / APPARTENANCE / DÉDUP-DE-LIGNE (Set·Map·Table :
 * remove·update·intersect·except·diff·subset·union-dedup — les jumeaux mutants/masquants de
 * has·get·union déjà permissifs). Ruling owner Finding 2 « combiner gate, sélectionner non » : ces
 * ops DÉCIDENT ∈ par égalité et RETIRENT/GARDENT un élément entier, elles ne COMBINENT pas d'actifs
 * (ni somme de magnitudes, ni fusion de colonnes de ligne comme le join §3.6c) — donc un conteneur
 * ⊤base HÉTÉROGÈNE ratifié (R100) reste opérable, exactement comme has/get. Gate SI cmpEq est
 * indécidable pour une raison AUTRE que le durcissement ⊤-widre : mismatch CONCRET-concret (R110,
 * ex. Set[BTC].remove(ETH)), absent≠taggé (R14), ou dim/sorte/repr/meas incompatibles. Rend true =
 * « ça gate » (⊤). Le scalaire == et le join-key gardent cmpEq DURCI (ils ne passent pas par ici). */
export function cmpEqSelectGates(a: Kind, b: Kind): boolean {
  return cmpEq(a, b, assetCompatPermissiveWiden).k === 'top';
}

// ── [Plot] presentability (§3.2.3) ─────────────────────────────────────────

export function presentable(a: Kind): boolean {
  switch (a.k) {
    case 'dim': {
      // time/duration/period and barindex are axis/anchor material, never a series
      if (dimEq(a.dim, { ...DIM0, T: 1 })) return false;
      if (dimEq(a.dim, { ...DIM0, I: 1 }) && a.pt) return false; // barindex
      return true; // price/level/volume/pv/slope/barspan/angle + composite dims (A3)
    }
    case 'osc': case 'ratio': case 'signal': case 'num': case 'quantity': case 'depth':
      return true;
    case 'record':
      return a.fields.every((f) => presentable(f.kind) || f.kind.k === 'dir' || f.kind.k === 'signal');
    case 'vec':
      return presentable(a.el);
    case 'lit':
      return true;
    default:
      return false; // string, dir (bar-paint, not a line), color, clock, variant, ui, ⊤, ⊥, opaque
  }
}

/** Ordered price-like operands admissible for `fill a..b` (§3.2.3 [Fill]). */
export function fillOperand(a: Kind): boolean {
  return a.k === 'lit' || a.k === 'ratio' || a.k === 'osc' || a.k === 'num' ||
    (a.k === 'dim' && !dimEq(a.dim, { ...DIM0, T: 1 }) && !dimEq(a.dim, { ...DIM0, I: 1 }));
}

// ── surface kind names (kindExpr resolution, §4.1.2) ───────────────────────

const HOST_OPAQUE = new Set(['Handle', 'Domaine', 'Cursor', 'Bar', 'Tick', 'Tf']); // C31: frozen host table

/** Resolve a base kind name from the surface syntax. Returns null for unknown names. */
export function namedKind(name: string, args: number[] | null): Kind | null {
  switch (name) {
    case 'price': return PRICE;
    case 'level': return LEVEL;
    case 'volume': return VOLUME;
    case 'pv': return PV;
    case 'time': return TIME;
    case 'duration': return DURATION;
    case 'period': return PERIOD;
    case 'barindex': return BARINDEX;
    case 'barspan': return BARSPAN;
    case 'slope': return SLOPE;
    case 'angle': return ANGLE;
    case 'num': return NUM;
    case 'ratio': return RATIO;
    case 'signal': return SIGNAL;
    case 'dir': return DIR;
    case 'depth': return DEPTH;
    case 'quantity': return QUANTITY;
    case 'string': return STRING;
    case 'color': return COLOR;
    case 'clock': return CLOCK;
    case 'ui': return UI;
    case 'lit': return LIT;
    case 'osc':
      if (args && args.length === 2) return osc(args[0], args[1]);
      return OSC_FULL;
    case 'decimal': {
      if (args && args.length === 2) return { k: 'dim', dim: DIM0, pt: false, repr: { r: 'decimal', scale: args[1], precision: args[0] }, trepr: 'machine' };
      if (args && args.length === 1) return { k: 'dim', dim: DIM0, pt: false, repr: { r: 'decimal', scale: args[0], precision: null }, trepr: 'machine' };
      return null;
    }
    default:
      if (HOST_OPAQUE.has(name)) return { k: 'opaque', name };
      return null;
  }
}
