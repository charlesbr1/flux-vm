// src/flux/lang/interp.ts — P2 étape 2 : l'interpréteur de DAG (oracle I7, moteur d'édition).
//
// DESIGN (court — trail as-built) :
//   • BATCH colonne-par-colonne en f64 : chaque nœud produit une colonne Float64Array sur
//     la série d'entrée, dans l'ordre topo (nodes[] EST topo — contrat étape-1 épinglé).
//     Le mode LIVE incrémental O(1) (advance par barre, REC) = seconde moitié de l'étape.
//   • CANONICAL-NA (§3.2.5/§7.2) : toute écriture de colonne passe par un store qui force
//     tout NaN au motif unique 0x7FF8000000000000 — la byte-identité I7 cross-machine est
//     FAUSSE sans lui (prouvé au spike étape-0 : x64 fabrique fff8…, arm64 7ff8…).
//   • na-SÉMANTIQUE runtime = les contrats na-class gravés à l'étape 1 : arith/cmp/select
//     propagent (cmp JAMAIS f64.lt brut — na<5 = na) ; nz/min/max ABSORBENT (A8) ;
//     logic = Kleene 3-valué ; delay/kernel/cross = warm-up na.
//   • KERNELS = les récurrences EXACTES des natifs indicators/lib (ema : seed = SMA des
//     `period` premières valeurs finies CONSÉCUTIVES, carry f64, trous sautés carry gardé ;
//     rsi : Wilder + règle marché-plat→50 + graine sur period+1 finies d'affilée) — en f64
//     pur (les natifs STOCKENT en f32 : la couche I6 de l'étape 3 compare au SINK, après
//     la même quantization f32). stdev = population 2-passes par fenêtre (parité native
//     vérifiée à l'étape 3 via bollinger).
//   • DÉTERMINISME : transcendantaux UNIQUEMENT via det-math (detLog/detPow épinglés) ;
//     round = roundTiesToEven (JAMAIS Math.round — divergerait de f64.nearest WASM sur les
//     demi-entiers) ; le set math hors-route (exp/sin/cos/tan/atan/atan2) = REJET à
//     l'instanciation tant que le rebuild det-math (étape 3) ne les expose pas.
//   • Un dag dont un kernel/'dyn' dépasse N_max à l'instanciation = rejet net (§3.2.7).

import type { Dag, DagNode } from './dag.ts';
import { lengthInputIds, clockBucketStart, requiredAssets } from './dag.ts'; // P2.5 : knobs de longueur (borne implicite) ; @clock : grille de bucket partagée ; R64-Z7 : clés d'actif requises (source unique)
import { arityErrorOf, bodyArityErrorOf, opEnumErrorOf, paramArityErrorOf, projErrorOf, show } from './dag-validate.ts'; // R3-Z5/Z7 + R4-Z7 + R6-Z7 + revue-gate R2 : arité (deps ET paramDeps) + discriminants routeurs + forme de proj, sources uniques partagées avec validateDagShape/live (parité tri-moteurs) — remplace l'ancien import FIXED_ARITY (P2.11)
import { detLog, detPow, detExp, detSin, detCos, detTan, detAtan, detAtan2 } from '../../indicators/lib/det-math.ts';
import { almaWeights, hammingWeights } from './kernel-weights.ts'; // E2 : tables de poids hôte (partagées avec le live ; le wasm les miroite au reset)
import { N_MAX, MAX_NODES, implicitLenHi } from './limits.ts'; // plafond d'instanciation des longueurs kernel (§3.2.7) + borne implicite P2.5 + borne du corps de scan (R4-Z5), source unique

export interface AssetBars {
  time: Float64Array;
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float64Array;
  volume: Float64Array;
}

export interface BarData extends AssetBars {
  /** T2 multi-actifs (§8.5(d)) : colonnes PRÉ-ALIGNÉES par l'hôte (as-of causal, asofAlign),
   * longueur = celle du chart. Un actif requis ABSENT = na partout (« pas de donnée »). */
  assets?: Record<string, AssetBars>;
}

export interface RunResult {
  ok: true;
  /** une colonne f64 canonicalisée par nœud (exposée pour le debug §10.2.1 / l'oracle I7). */
  columns: Float64Array[];
  /** colonnes par sink (mêmes objets que columns, indexés par deps). */
  sinks: Array<{ s: 'plot' | 'mark' | 'fill' | 'colorBars' | 'alert' | 'assert' | 'feed'; label: string | null; kinds: Array<import('./kinds.ts').Kind | undefined>; names: Array<string | null>; columns: Float64Array[] }>;
}

export interface RunError {
  ok: false;
  error: string;
}

// ── canonical-na (I7) ───────────────────────────────────────────────────────

const CANON = new Float64Array(1);
const CANON_U = new BigUint64Array(CANON.buffer);
CANON_U[0] = 0x7ff8000000000000n;
const CANON_NAN = CANON[0];

/** force tout NaN au motif canonique À L'ÉCRITURE (frontière de stockage). */
function canonStore(col: Float64Array, i: number, v: number): void {
  col[i] = v === v ? v : CANON_NAN;
}

/** roundTiesToEven — le jumeau JS de f64.nearest (spike étape-0 : fix −0 obligatoire). */
const TWO52 = 2 ** 52;
function roundTiesToEven(x: number): number {
  if (!Number.isFinite(x) || Math.abs(x) >= TWO52) return x;
  const r = x >= 0 ? (x + TWO52) - TWO52 : (x - TWO52) + TWO52;
  // r===0 : le signe suit l'ENTRÉE, −0 comprise (x>=0 est vrai pour −0 — f64.nearest(−0)=−0)
  return r === 0 ? (x < 0 || Object.is(x, -0) ? -0 : 0) : r;
}

const MATH1: Record<string, (x: number) => number> = {
  abs: Math.abs, floor: Math.floor, ceil: Math.ceil, sqrt: Math.sqrt,
  round: roundTiesToEven,
  log: detLog, exp: detExp, sin: detSin, cos: detCos, tan: detTan, atan: detAtan,
};
const MATH2: Record<string, (a: number, b: number) => number> = {
  pow: detPow, atan2: detAtan2,
  // min/max ABSORBENT na (A8) — jamais les Math.min/max natifs (NaN-propagateurs)
  min: (a, b) => (a !== a ? b : b !== b ? a : a < b ? a : b),
  max: (a, b) => (a !== a ? b : b !== b ? a : a > b ? a : b),
};
// ANTI-PROTOTYPE (revue Q3-B) : un dag FORGÉ {op:'math', fn:'constructor'} passait la
// garde « fn in MATH1 » (membre HÉRITÉ d'Object.prototype) puis JETAIT dans le case
// 'math' — violation du contrat pass-5 (rejet propre, jamais un throw). Prototype null
// = `in` rend false, la garde de tête refuse proprement.
Object.setPrototypeOf(MATH1, null);
Object.setPrototypeOf(MATH2, null);

// ── kernels f64 (récurrences natives, cf. indicators/lib) ───────────────────
// EXPORTÉS depuis l'ouverture du BENCH FINAL (loi 6, constat (b) S5-B) : la jambe TS
// du bench les appelle EN DIRECT — « le même code », littéralement. Zéro changement
// de comportement (le mot-clé export seul).

/** port EXACT de window.ts::rollingSum (ré-ancrage toutes les `period` barres, trous =
 * non-FINIS sautés — ±Inf est un trou comme chez les natifs) ; mean divise par period. */
export function kRolling(src: Float64Array, period: number, out: Float64Array, mean: boolean): void {
  const n = src.length;
  out.fill(CANON_NAN);
  if (period <= 0 || period > n) return;
  let S = 0, finite = 0, anchored = -1;
  for (let i = period - 1; i < n; i++) {
    const start = i + 1 - period;
    if (anchored < 0 || i - anchored >= period) {
      S = 0; finite = 0;
      for (let j = start; j <= i; j++) { const x = src[j]; if (Number.isFinite(x)) { S += x; finite++; } }
      anchored = i;
    } else {
      const xi = src[i]; if (Number.isFinite(xi)) { S += xi; finite++; }
      const xo = src[start - 1]; if (Number.isFinite(xo)) { S -= xo; finite--; }
    }
    if (finite < period) continue;
    canonStore(out, i, mean ? S / period : S);
  }
}

export function kSma(src: Float64Array, period: number, out: Float64Array): void {
  kRolling(src, period, out, true);
}

export function kEma(src: Float64Array, period: number, out: Float64Array): void {
  const n = src.length;
  out.fill(CANON_NAN);
  if (period <= 0 || period > n) return;
  const alpha = 2 / (period + 1);
  // seed = SMA des `period` premières valeurs finies CONSÉCUTIVES ; carry f64 ; trous sautés
  let run = 0, sum = 0, carry = NaN;
  for (let i = 0; i < n; i++) {
    const x = src[i];
    if (carry !== carry) {
      if (!Number.isFinite(x)) { run = 0; sum = 0; continue; } // trou (na OU ±Inf, comme le natif)
      run++; sum += x;
      if (run === period) { carry = sum / period; canonStore(out, i, carry); }
      continue;
    }
    if (!Number.isFinite(x)) continue; // trou : carry conservé, sortie na
    carry = alpha * x + (1 - alpha) * carry;
    canonStore(out, i, carry);
  }
}

/** SMMA / RMA (lissage de Wilder) — MÊME graine + gap-skip que kEma (SMA des `period`
 * premières valeurs finies CONSÉCUTIVES, carry f64 jamais relu), SEULE la récurrence change :
 * prev = (prev·(period−1) + x) / period (α = 1/period). Port EXACT de indicators/lib::smma. */
export function kSmma(src: Float64Array, period: number, out: Float64Array): void {
  const n = src.length;
  out.fill(CANON_NAN);
  if (period <= 0 || period > n) return;
  let run = 0, sum = 0, carry = NaN;
  for (let i = 0; i < n; i++) {
    const x = src[i];
    if (carry !== carry) {
      if (!Number.isFinite(x)) { run = 0; sum = 0; continue; } // trou (na OU ±Inf, comme le natif)
      run++; sum += x;
      if (run === period) { carry = sum / period; canonStore(out, i, carry); }
      continue;
    }
    if (!Number.isFinite(x)) continue; // trou : carry conservé, sortie na
    carry = (carry * (period - 1) + x) / period;
    canonStore(out, i, carry);
  }
}

export function kWma(src: Float64Array, period: number, out: Float64Array): void {
  const n = src.length;
  out.fill(CANON_NAN);
  if (period <= 0 || period > n) return;
  const denom = (period * (period + 1)) / 2;
  for (let i = period - 1; i < n; i++) {
    let acc = 0, ok = true;
    for (let j = 0; j < period; j++) {
      const x = src[i - j];
      if (!Number.isFinite(x)) { ok = false; break; }
      acc += x * (period - j);
    }
    if (ok) canonStore(out, i, acc / denom);
  }
}

/** CCI (Commodity Channel Index) : (x − μ) / (0.015 · MAD), μ = moyenne fenêtre, MAD = déviation
 * absolue moyenne autour de μ (O(period)/barre, non-télescopable). Garde MAD < 1e-6 → 0 (natif). Scan
 * DESCENDANT (x[i−k], k=0..p−1) — MÊME ordre f64 qu'interp-live/wasm (non-associatif). x = hlc3 en usage
 * standard. f64 canonique : le natif rolle la somme + store f32 ; flux = somme fraîche, écart by design. */
export function kCci(src: Float64Array, period: number, out: Float64Array): void {
  const n = src.length;
  out.fill(CANON_NAN);
  if (period <= 0 || period > n) return;
  for (let i = period - 1; i < n; i++) {
    let sum = 0, ok = true;
    for (let k = 0; k < period; k++) { const x = src[i - k]; if (!Number.isFinite(x)) { ok = false; break; } sum += x; } // fenêtre trouée ⇒ na
    if (!ok) continue;
    const mean = sum / period;
    let mad = 0;
    for (let k = 0; k < period; k++) mad += Math.abs(src[i - k] - mean);
    mad /= period;
    canonStore(out, i, mad < 1e-6 ? 0 : (src[i] - mean) / (0.015 * mad));
  }
}

export function kRsi(src: Float64Array, period: number, out: Float64Array): void {
  const n = src.length;
  out.fill(CANON_NAN);
  if (period <= 0 || period >= n) return;
  const rsiVal = (g: number, l: number): number => (l < 1e-15 ? (g < 1e-15 ? 50 : 100) : 100 - 100 / (1 + g / l));
  let seedEnd = -1, run = 0;
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(src[i])) { if (++run > period) { seedEnd = i; break; } } else run = 0;
  }
  if (seedEnd < 0) return;
  let avgGain = 0, avgLoss = 0;
  for (let i = seedEnd - period + 1; i <= seedEnd; i++) {
    const change = src[i] - src[i - 1];
    if (change > 0) avgGain += change; else avgLoss += -change;
  }
  avgGain /= period;
  avgLoss /= period;
  canonStore(out, seedEnd, rsiVal(avgGain, avgLoss));
  for (let i = seedEnd + 1; i < n; i++) {
    if (!Number.isFinite(src[i]) || !Number.isFinite(src[i - 1])) continue; // trou → na, carry conservé
    const change = src[i] - src[i - 1];
    const g = change > 0 ? change : 0;
    const l = change < 0 ? -change : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    canonStore(out, i, rsiVal(avgGain, avgLoss));
  }
}

/** port EXACT de window.ts::rollingMeanVar (shift-origin GLISSANT ré-ancré) — le 2-passes
 * frais divergeait du natif aux index de GLISSEMENT pour P∈{2,3} à magnitudes pathologiques
 * (finding pass-1 étape-3) : l'oracle porte l'arrondi GLISSÉ du natif, pas l'algèbre. */
export function kStdev(src: Float64Array, period: number, out: Float64Array): void {
  const n = src.length;
  out.fill(CANON_NAN);
  if (period <= 0 || period > n) return;
  let c = 0, S = 0, Q = 0, finite = 0, anchored = -1;
  for (let i = period - 1; i < n; i++) {
    const start = i + 1 - period;
    if (anchored < 0 || i - anchored >= period) {
      c = Number.isFinite(src[i]) ? src[i] : 0;
      S = 0; Q = 0; finite = 0;
      for (let j = start; j <= i; j++) {
        const x = src[j];
        if (Number.isFinite(x)) { const d = x - c; S += d; Q += d * d; finite++; }
      }
      anchored = i;
    } else {
      const xi = src[i];
      if (Number.isFinite(xi)) { const d = xi - c; S += d; Q += d * d; finite++; }
      const xo = src[start - 1];
      if (Number.isFinite(xo)) { const d = xo - c; S -= d; Q -= d * d; finite--; }
    }
    if (finite < period) continue;
    let vv = Q - (S * S) / period; if (vv < 0) vv = 0;
    canonStore(out, i, Math.sqrt(vv / period));
  }
}

/** highest/lowest en DÉQUE MONOTONE O(1) amorti (tranche déque — DESIGN-flux-kernels-neuf §1).
 * BYTE-IDENTIQUE au scan remplacé (comparaisons pures) :
 *   • déque (valeur, index) STRICTEMENT décroissante (hi) / croissante (lo) du front au back —
 *     le front est l'extremum de la fenêtre, son index la DERNIÈRE occurrence : l'éviction
 *     `<=` (hi) / `>=` (lo) évince toute égalité plus ancienne ≡ la convention `>=`/`<=` du
 *     scan chronologique (spec byte, ±0 compris : `<=`/`>=` les traitent égaux → même index
 *     élu → mêmes octets stockés) ;
 *   • na FULL-WINDOW via naUntil = (dernier non-fini) + w : un non-fini dans [i−w+1 .. i]
 *     ⟺ i < naUntil — les non-finis n'entrent JAMAIS dans la déque ;
 *   • warm-up inchangé (1ʳᵉ sortie à i = w−1) ;
 *   • EXPIRATION (front, index ≤ i−w) AVANT éviction/push ⇒ occupation ≤ w, rings exacts ;
 *     head/tail = compteurs monotones, position dérivée mod w (convention cursorless). */
export function kExtremum(src: Float64Array, period: number, out: Float64Array, hi: boolean): void {
  const n = src.length;
  out.fill(CANON_NAN);
  if (period <= 0 || period > n) return;
  const w = period;
  const dqv = new Float64Array(w);
  const dqi = new Int32Array(w);
  let head = 0, tail = 0, naUntil = 0;
  for (let i = 0; i < n; i++) {
    const x = src[i];
    if (Number.isFinite(x)) {
      while (head < tail && dqi[head % w] <= i - w) head++;
      if (hi) { while (head < tail && dqv[(tail - 1) % w] <= x) tail--; }
      else { while (head < tail && dqv[(tail - 1) % w] >= x) tail--; }
      const s = tail % w;
      dqv[s] = x; dqi[s] = i; tail++;
    } else {
      naUntil = i + w;
    }
    if (i >= w - 1 && i >= naUntil) canonStore(out, i, dqv[head % w]);
  }
}

export function kSum(src: Float64Array, period: number, out: Float64Array): void {
  kRolling(src, period, out, false);
}

/** kdjs : lissage KDJ y = (1 − a)·y + a·x avec a = 1/period, seed y=50 (émis dès la première
 * valeur FINIE — aucun warm-up, ≡ natif pk/pd=50). Trou (na/±Inf) : carry conservé, sortie na.
 * Ordre byte = l'expression native `(1 - aK) * pk + aK * rsv` littérale. */
export function kKdjs(src: Float64Array, period: number, out: Float64Array): void {
  const n = src.length;
  out.fill(CANON_NAN);
  if (period <= 0) return;
  const a = 1 / period;
  let y = 50;
  for (let i = 0; i < n; i++) {
    const x = src[i];
    if (!Number.isFinite(x)) continue; // trou : carry conservé
    y = (1 - a) * y + a * x;
    canonStore(out, i, y);
  }
}

/** aroonup/aroondown : 100·(period − âge(arg-extremum))/period sur la fenêtre de period+1
 * barres [i−period .. i] (canon TV/StockCharts — diviseur period, 1ʳᵉ sortie à i=period).
 * Égalités → DERNIÈRE occurrence ; na FULL-WINDOW (un non-fini dans la fenêtre → na) —
 * famille highest/lowest, hérite la divergence williamsR documentée (le natif est
 * NaN-ignorant). DÉQUE MONOTONE O(1) amorti (≡ kExtremum, fenêtre w = period+1) — le front
 * porte (extremum, index de DERNIÈRE occurrence) : l'âge i−bestJ et la formule native
 * littérale `(100·(period − âge))/period` (entiers exacts en f64) sont inchangés ⇒
 * byte-identique au scan remplacé (comparaisons pures, DESIGN-flux-kernels-neuf §1). */
export function kAroonAge(src: Float64Array, period: number, out: Float64Array, hi: boolean): void {
  const n = src.length;
  out.fill(CANON_NAN);
  if (period <= 0 || period + 1 > n) return;
  const w = period + 1;
  const dqv = new Float64Array(w);
  const dqi = new Int32Array(w);
  let head = 0, tail = 0, naUntil = 0;
  for (let i = 0; i < n; i++) {
    const x = src[i];
    if (Number.isFinite(x)) {
      while (head < tail && dqi[head % w] <= i - w) head++;
      if (hi) { while (head < tail && dqv[(tail - 1) % w] <= x) tail--; }
      else { while (head < tail && dqv[(tail - 1) % w] >= x) tail--; }
      const s = tail % w;
      dqv[s] = x; dqi[s] = i; tail++;
    } else {
      naUntil = i + w;
    }
    if (i >= period && i >= naUntil) {
      const bestJ = dqi[head % w];
      canonStore(out, i, (100 * (period - (i - bestJ))) / period);
    }
  }
}

export function kChange(src: Float64Array, period: number, out: Float64Array): void {
  const n = src.length;
  out.fill(CANON_NAN);
  for (let i = period; i < n; i++) {
    const a = src[i], b = src[i - period];
    if (Number.isFinite(a) && Number.isFinite(b)) canonStore(out, i, a - b);
  }
}

export function kCum(src: Float64Array, out: Float64Array): void {
  const n = src.length;
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const x = src[i];
    if (Number.isFinite(x)) acc += x; // trou (na/±Inf) : sauté, cumul conservé (A8)
    canonStore(out, i, acc);
  }
}

/** % STRICT des valeurs FINIES parmi les `period` barres PRÉCÉDENTES (exclut la
 * courante — ring lu AVANT push) < x ; sortie (cnt/period)·100. x na → na.
 * cnt = ENTIER (comptage, ordre-indépendant) ⇒ byte-safe par construction.
 * (Extrait du case 'percentrank' à l'identique — bench final loi 6, jambe TS.) */
export function kPercentrank(src: Float64Array, period: number, out: Float64Array): void {
  const n = src.length;
  out.fill(CANON_NAN);
  const ring = new Float64Array(period);
  for (let i = 0; i < n; i++) {
    const x = src[i];
    if (i >= period && Number.isFinite(x)) {
      let cnt = 0;
      for (let j = 0; j < period; j++) { const v = ring[j]; if (Number.isFinite(v) && v < x) cnt++; }
      canonStore(out, i, (cnt / period) * 100);
    }
    ring[i % period] = x;
  }
}

/** fenêtre-de-poids (alma/hammingMa — E2 §5) : dot en ordre CHRONOLOGIQUE puis UNE
 * division par wSum (ordre natif littéral, jamais de poids pré-normalisés). na
 * full-window ≡ natif EXACT sur NaN ; ±Inf = trou (classe flux). Warm-up : 1ʳᵉ sortie
 * à i = w.length−1. Poids NaN → acc NaN → na partout, byte-cohérent tri-moteurs.
 * (Extrait du case 'alma'/'hammingMa' à l'identique — bench final loi 6.) */
export function kWinw(src: Float64Array, w: Float64Array, wSum: number, out: Float64Array): void {
  const n = src.length, len = w.length;
  out.fill(CANON_NAN);
  for (let i = len - 1; i < n; i++) {
    const start = i + 1 - len;
    let acc = 0, okW = true;
    for (let j = 0; j < len; j++) {
      const v = src[start + j];
      if (!Number.isFinite(v)) { okW = false; break; } // trou (NaN, ou ±Inf = classe flux)
      acc += w[j] * v;
    }
    if (okW) canonStore(out, i, acc / wSum);
  }
}

/** McGinley Dynamic (§7, kernel à feedback) : seed = SMA des `period` premières finies
 * CONSÉCUTIVES (patron kEma — divergence de classe préfixe-NaN : le natif sma[p−1]
 * littéral meurt à jamais) ; puis y = y₁ + (x−y₁)/max(p·((x/y₁)²)², 1e-15) — sq∘sq,
 * ordre littéral. Gates natifs : !(x>0) → carry+na (≤0 = trou ; +Inf PASSE puis meurt
 * à la garde candidate) ; candidate non-finie/≤0 → carry+na. max = Math.max ≡ f64.max.
 * (Extrait du case 'mcginleyDynamic' à l'identique — bench final loi 6.) */
export function kMcginley(src: Float64Array, period: number, out: Float64Array): void {
  const n = src.length;
  out.fill(CANON_NAN);
  let run = 0, sum = 0, y = NaN;
  for (let i = 0; i < n; i++) {
    const x = src[i];
    if (y !== y) {
      if (!Number.isFinite(x)) { run = 0; sum = 0; continue; }
      run++; sum += x;
      if (run === period) { y = sum / period; canonStore(out, i, y); }
      continue;
    }
    if (!(x > 0)) continue; // trou natif : NaN, ±0, négatif (+Inf passe, meurt plus bas)
    const ratio = x / y;
    const r2 = ratio * ratio;
    const denom = Math.max(period * (r2 * r2), 1e-15);
    const cand = y + (x - y) / denom;
    if (!Number.isFinite(cand) || cand <= 0) continue; // instabilité → carry conservé
    y = cand;
    canonStore(out, i, y);
  }
}

/** erreur-type OLS fenêtrée (§11) — mirror natif : scan 1 chronologique sy/sxy
 * (≡ rollingPosWeighted byte-id), sl/ic forme moments, scan 2 SSE résidus DIRECTS,
 * SE = √(sse/(p−2)). Garde |d|<1e-10 MIRROR (morte p≥2). Fenêtre trouée → na
 * (±Inf = trou, classe flux). (Extrait du case 'stderr' à l'identique — bench loi 6.) */
export function kStderr(src: Float64Array, period: number, out: Float64Array): void {
  const n = src.length;
  out.fill(CANON_NAN);
  const fp = period;
  const sx = (fp * (fp - 1)) / 2;
  const sx2 = (fp * (fp - 1) * (2 * fp - 1)) / 6;
  const dd = fp * sx2 - sx * sx;
  const ring = new Float64Array(period);
  for (let i = 0; i < n; i++) {
    ring[i % period] = src[i];
    if (i < period - 1) continue;
    let sy = 0, sxy = 0, okW = true;
    for (let j = 0; j < period; j++) {
      const v = ring[(i + 1 - period + j) % period];
      if (!Number.isFinite(v)) { okW = false; break; }
      sy += v; sxy += j * v;
    }
    if (!okW || Math.abs(dd) < 1e-10) continue;
    const sl = (fp * sxy - sx * sy) / dd;
    const ic = (sy - sl * sx) / fp;
    let sse = 0;
    for (let j = 0; j < period; j++) {
      const diff = ring[(i + 1 - period + j) % period] - (ic + sl * j);
      sse += diff * diff;
    }
    canonStore(out, i, Math.sqrt(sse / (fp - 2)));
  }
}

/** Volume Force Klinger (§10, E1 3-séries hlcSum/dm/volume) — mirror natif : graine
 * 1ʳᵉ barre (hlc, dm) finis (cm=dm, trend=1, ÉMET 0) ; pré-graine et trous → 0 (jamais
 * na, état intact) ; vol NaN sur barre finie → vf NaN STOCKÉ. vf = |2(dm/cm − 1)|·vol·
 * trend·100, cm ré-ancré au flip de tendance. (Extrait du case 'kvf' — bench loi 6.) */
export function kKvf(hlcC: Float64Array, dmC: Float64Array, volC: Float64Array, out: Float64Array): void {
  const n = hlcC.length;
  out.fill(CANON_NAN);
  let prevHlc = NaN, cm = NaN, prevDm = NaN, trend = 0;
  for (let i = 0; i < n; i++) {
    const hlc = hlcC[i], dm = dmC[i];
    if (!Number.isFinite(hlc) || !Number.isFinite(dm)) { canonStore(out, i, 0); continue; }
    if (trend === 0) {
      cm = dm; prevDm = dm; prevHlc = hlc; trend = 1;
      canonStore(out, i, 0);
      continue;
    }
    const tr = hlc > prevHlc ? 1 : -1;
    cm = tr === trend ? cm + dm : prevDm + dm;
    const temp = cm === 0 ? 2 : Math.abs(2 * (dm / cm - 1));
    canonStore(out, i, ((volC[i] * temp) * tr) * 100);
    prevDm = dm; trend = tr; prevHlc = hlc;
  }
}

/** run-length signé (§9) — mirror natif LITTÉRAL : comparaisons NaN → false → 0 ;
 * émet TOUJOURS (jamais na) ; prev ← x TOUJOURS (même na) ; bar0 : x vs NaN → 0.
 * (Extrait du case 'streak' à l'identique — bench final loi 6.) */
export function kStreak(src: Float64Array, out: Float64Array): void {
  const n = src.length;
  out.fill(CANON_NAN);
  let prev = NaN, run = 0;
  for (let i = 0; i < n; i++) {
    const x = src[i];
    if (x > prev) run = run > 0 ? run + 1 : 1;
    else if (x < prev) run = run < 0 ? run - 1 : -1;
    else run = 0;
    prev = x;
    canonStore(out, i, run);
  }
}

/** pré-lissage Ehlers (§8) : v = 0.33·x + 0.67·v₁, clamp seuil ±0.99 → valeur ±0.999
 * DANS le feedback. Carry 0 initial ≡ natif (aucun seed) ; gate x na → carry + na.
 * (Extrait du case 'fisherv' à l'identique — bench final loi 6.) */
export function kFisherv(src: Float64Array, out: Float64Array): void {
  const n = src.length;
  out.fill(CANON_NAN);
  let v = 0;
  for (let i = 0; i < n; i++) {
    const x = src[i];
    if (!Number.isFinite(x)) continue;
    v = 0.33 * x + 0.67 * v;
    if (v > 0.99) v = 0.999; else if (v < -0.99) v = -0.999;
    canonStore(out, i, v);
  }
}

/** y = 0.5·x + 0.5·y₁ (lissage final fisher §8) — carry 0, gate na → carry.
 * (Extrait du case 'iirhalf' à l'identique — bench final loi 6.) */
export function kIirhalf(src: Float64Array, out: Float64Array): void {
  const n = src.length;
  out.fill(CANON_NAN);
  let y = 0;
  for (let i = 0; i < n; i++) {
    const x = src[i];
    if (!Number.isFinite(x)) continue;
    y = 0.5 * x + 0.5 * y;
    canonStore(out, i, y);
  }
}

/** lissage à α PAR-BARRE (kama §6, E1 2-séries). Seed au premier x FINI (alpha IGNORÉ
 * au seed — le shell kama masque x pour caler p−1) ; seedé : x na OU alpha na → carry
 * conservé, sortie na ; sinon y = y₁ + α·(x−y₁) (ordre byte littéral natif).
 * (Extrait du case 'emadaptive' à l'identique — bench final loi 6.) */
export function kEmadaptive(xC: Float64Array, aC: Float64Array, out: Float64Array): void {
  const n = xC.length;
  out.fill(CANON_NAN);
  let y = NaN, seeded = false;
  for (let i = 0; i < n; i++) {
    const xv = xC[i];
    if (!Number.isFinite(xv)) continue;
    if (!seeded) { y = xv; seeded = true; canonStore(out, i, y); continue; }
    const av = aC[i];
    if (!Number.isFinite(av)) continue;
    y = y + av * (xv - y);
    canonStore(out, i, y);
  }
}

/** machine à état superTrend (E1 3-séries — trend.ts EXACTE) : seed close>dn, ratchet
 * max/min, flip ; gate UNE entrée non-finie → carry conservé, sortie na. Remplit st ET
 * dir. (Extrait du case 'supertrend' à l'identique — bench final loi 6.) */
export function kSupertrend(up: Float64Array, dn: Float64Array, c: Float64Array, stC: Float64Array, drC: Float64Array): void {
  const n = up.length;
  stC.fill(CANON_NAN); drC.fill(CANON_NAN);
  let lastSt = NaN, lastDir = 0, seeded = false;
  for (let i = 0; i < n; i++) {
    const u = up[i], d = dn[i], cl = c[i];
    if (!Number.isFinite(u) || !Number.isFinite(d) || !Number.isFinite(cl)) continue;
    if (!seeded) {
      if (cl > d) { canonStore(stC, i, u); canonStore(drC, i, 1); } else { canonStore(stC, i, d); canonStore(drC, i, -1); }
      seeded = true;
    } else if (lastDir === 1) {
      const newUp = Math.max(u, lastSt); // opérandes FINIS (gate) — ≡ f64.max wasm, ±0 compris
      if (cl < newUp) { canonStore(stC, i, d); canonStore(drC, i, -1); } else { canonStore(stC, i, newUp); canonStore(drC, i, 1); }
    } else {
      const newDn = Math.min(d, lastSt);
      if (cl > newDn) { canonStore(stC, i, u); canonStore(drC, i, 1); } else { canonStore(stC, i, newDn); canonStore(drC, i, -1); }
    }
    lastSt = stC[i]; lastDir = drC[i];
  }
}

/** SAR de Wilder (machine à état 2-séries + 3 scalaires — trend.ts::parabolicSar,
 * ordre byte = l'expression native LITTÉRALE). Gate : entrée non-finie → carry + na.
 * Seed = 1ʳᵉ barre valide (sar=low, ep=high, LONG, sortie sans accélération) ; clamps
 * vs les 2 barres précédentes VALIDES (sentinelle NaN h₂/l₂ ⇒ le clamp i−2 attend la
 * 2ᵉ barre post-seed). (Extrait du case 'psar' à l'identique — bench final loi 6.) */
export function kPsar(hiC: Float64Array, loC: Float64Array, start: number, inc: number, mx: number, out: Float64Array): void {
  const n = hiC.length;
  out.fill(CANON_NAN); // les barres gatées (continue) doivent lire na, pas le 0.0 zéro-init
  let sar = NaN, ep = NaN, af = NaN, dir = 0;
  let h1 = NaN, l1 = NaN, h2 = NaN, l2 = NaN;
  for (let i = 0; i < n; i++) {
    const h = hiC[i], l = loC[i];
    if (!Number.isFinite(h) || !Number.isFinite(l)) continue;
    if (dir === 0) {
      sar = l; ep = h; af = start; dir = 1; // seed (natif : isLong=true, out[0]=low[0])
    } else {
      sar = sar + af * (ep - sar); // accélération (ordre natif littéral)
      if (dir === 1) {
        sar = Math.min(sar, l1); // opérandes finis (gate) — ≡ f64.min wasm, ±0 et NaN-params compris
        if (l2 === l2) sar = Math.min(sar, l2);
        if (sar > l) { dir = -1; sar = ep; ep = l; af = start; } // flip : sar = l'ANCIEN ep
        else if (h > ep) { ep = h; af = Math.min(af + inc, mx); }
      } else {
        sar = Math.max(sar, h1);
        if (h2 === h2) sar = Math.max(sar, h2);
        if (sar < h) { dir = 1; sar = ep; ep = h; af = start; }
        else if (l < ep) { ep = l; af = Math.min(af + inc, mx); }
      }
    }
    h2 = h1; l2 = l1; h1 = h; l1 = l;
    canonStore(out, i, sar);
  }
}

// ── T5 : l'évaluateur SCALAIRE du corps d'un scan — LA source unique batch ≡ live
//    (le wasm émet les MÊMES ops via ses briques). Sémantiques STRICTEMENT identiques aux
//    cases colonnes : cmp na-propage, logic Kleene, select na-cond→na, nz absorbe, min/max
//    A8, transcendantaux det-math. `out` réutilisé entre barres (zéro alloc par barre). ──
export function evalScanBody(
  body: { nodes: Array<{ o: { op: string; [k: string]: unknown }; deps: number[] }>; roots: number[] },
  prev: Float64Array,
  capAt: (k: number) => number,
  vals: Float64Array,
): void {
  const nodes = body.nodes;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const o = n.o as { op: string; f?: number; k?: number; v?: number; o?: string; fn?: string };
    let v: number;
    switch (o.op) {
      case 'sprev': v = prev[o.f as number]; break;
      case 'scap': v = capAt(o.k as number); break;
      case 'const': v = o.v as number; break;
      case 'bin': {
        const x = vals[n.deps[0]], y = vals[n.deps[1]], b = o.o as string;
        v = b === '+' ? x + y : b === '-' ? x - y : b === '*' ? x * y : b === '/' ? x / y : x % y;
        break;
      }
      case 'neg': v = -vals[n.deps[0]]; break;
      case 'not': { const x = vals[n.deps[0]]; v = x !== x ? NaN : x === 0 ? 1 : 0; break; }
      case 'cmp': {
        const x = vals[n.deps[0]], y = vals[n.deps[1]], b = o.o as string;
        if (x !== x || y !== y) v = NaN;
        else v = (b === '<' ? x < y : b === '>' ? x > y : b === '<=' ? x <= y : b === '>=' ? x >= y : b === '==' ? x === y : x !== y) ? 1 : 0;
        break;
      }
      case 'logic': {
        const x = vals[n.deps[0]], y = vals[n.deps[1]], and = (o.o as string) === 'and';
        const tx = x !== x ? -1 : x !== 0 ? 1 : 0;
        const ty = y !== y ? -1 : y !== 0 ? 1 : 0;
        v = and ? (tx === 0 || ty === 0 ? 0 : tx === -1 || ty === -1 ? NaN : 1)
          : (tx === 1 || ty === 1 ? 1 : tx === -1 || ty === -1 ? NaN : 0);
        break;
      }
      case 'select': { const c = vals[n.deps[0]]; v = c !== c ? NaN : c !== 0 ? vals[n.deps[1]] : vals[n.deps[2]]; break; }
      case 'nz': { const x = vals[n.deps[0]]; v = x === x ? x : vals[n.deps[1]]; break; }
      case 'math': {
        const fn = o.fn as string;
        if (fn === 'min' || fn === 'max') {
          const a = vals[n.deps[0]], b = vals[n.deps[1]];
          v = a !== a ? b : b !== b ? a : fn === 'min' ? (a < b ? a : b) : (a > b ? a : b);
        } else if (fn === 'pow' || fn === 'atan2') {
          const a = vals[n.deps[0]], b = vals[n.deps[1]];
          v = a !== a || b !== b ? NaN : (MATH2[fn] as (a: number, b: number) => number)(a, b);
        } else {
          const a = vals[n.deps[0]];
          v = a !== a ? NaN : (MATH1[fn] as (x: number) => number)(a);
        }
        break;
      }
      default: v = NaN; // op de corps forgée — la pré-validation a déjà rejeté
    }
    vals[i] = v;
  }
}

/** T5 : pré-validation d'un ScanBody (miroir tri-moteurs) — total, message précis. */
export function badScanBody(o: { fields: string[] | null; body: { nodes: Array<{ o: { op: string; fn?: string; f?: number; k?: number; v?: number }; deps: number[] }>; roots: number[] } }, nCaps: number, engine: string): string | null {
  const nF = o.fields === null ? 1 : o.fields.length;
  const B = o.body;
  // revue Z7-F2 : deps insuffisantes (nCaps < 0) — MIROIR du garde de dag-validate ; sans lui,
  // un scan forgé sans capture faisait diverger les 3 moteurs (validate rejette, runDag throw,
  // live tourne). Rejet en tête (source unique batch ≡ live).
  if (nCaps < 0) return `scan : seeds insuffisants (${engine}) — dag forgé`;
  if (!B || !Array.isArray(B.nodes) || !Array.isArray(B.roots) || B.roots.length !== nF) return `scan : corps malformé (${engine})`;
  // R4-Z5 : borne du corps (miroir validateDagShape) — un corps forgé à 2000+ nœuds passait
  // batch/live (sur-allocation scanVals) quand validate/wasm rejetaient.
  if (B.nodes.length > MAX_NODES) return `scan : corps de ${B.nodes.length} nœuds > maxNodes (${engine}) — dag forgé`;
  // R4-Z7 : fields forgés (non-array / non-string / dupliqués) — miroir validateDagShape (des
  // noms d'état dupliqués fabriquaient des colonnes de champs incohérentes ; live tournait).
  // R6-Z7 : + fields VIDE `[]` (nF=0) miroir validateDagShape — `Array.isArray([])===true` fuyait
  // le garde R5 ; batch/live servaient ok:true (colonne NaN) là où wasm rejetait (codegen nF≥1).
  if (o.fields !== null && (!Array.isArray(o.fields) || o.fields.length === 0 || o.fields.some((f) => typeof f !== 'string') || new Set(o.fields).size !== o.fields.length)) {
    return `scan : fields malformés (${engine}) — dag forgé`;
  }
  const OPS = new Set(['sprev', 'scap', 'const', 'bin', 'neg', 'not', 'cmp', 'logic', 'select', 'nz', 'math']);
  for (let i = 0; i < B.nodes.length; i++) {
    const n = B.nodes[i];
    // R4-Z5 : `!n.o` — un nœud de corps forgé SANS `o` jetait un TypeError ici même (le message
    // utilisait déjà `n?.o?.op` mais la CONDITION `OPS.has(n.o.op)` courait d'abord) ⇒
    // runDag/makeLive THROW au lieu de {ok:false} (validate/wasm rejetaient proprement).
    if (!n || !n.o || !OPS.has(n.o.op) || !Array.isArray(n.deps)) return `scan : op de corps « ${show(n?.o?.op)} » (${engine}) — dag forgé`;
    for (const d of n.deps) if (!Number.isInteger(d) || d < 0 || d >= i) return `scan : dep de corps hors ordre topo (${engine}) — dag forgé`;
    if (n.o.op === 'sprev' && !(Number.isInteger(n.o.f) && (n.o.f as number) >= 0 && (n.o.f as number) < nF)) return `scan : sprev.f hors champ (${engine})`;
    if (n.o.op === 'scap' && !(Number.isInteger(n.o.k) && (n.o.k as number) >= 0 && (n.o.k as number) < nCaps)) return `scan : scap.k hors captures (${engine})`;
    // R56-Z7 : TYPE de const.v de corps (jumeau du miroir top-level — l'éval `v = o.v` puis
    // l'arith coercent : batch jetait, wasm/pack jetaient à f64.const) ; et garde de CLÉ sur
    // fn AVANT `in` (ToPropertyKey jette sur un fn forgé toString-jetant).
    if (n.o.op === 'const' && typeof n.o.v !== 'number') return `scan : const de corps v non-numérique (${typeof n.o.v}) (${engine}) — dag forgé`;
    if (n.o.op === 'math' && (typeof n.o.fn !== 'string' || (!(n.o.fn in MATH1) && !(n.o.fn in MATH2)))) return `scan : math.${show(n.o.fn)} non routé det-math (${engine})`;
    { const be = bodyArityErrorOf(n.o, n.deps.length); if (be !== null) return `scan : ${be} (${engine}) — dag forgé`; } // R3-Z5/Z7 : arité des ops de corps (avant : batch/live acceptaient NaN, wasm rejetait)
  }
  for (const r of B.roots) if (!Number.isInteger(r) || r < 0 || r >= B.nodes.length) return `scan : root hors corps (${engine})`;
  return null;
}

// ── l'interpréteur ──────────────────────────────────────────────────────────

export function runDag(dag: Dag, data: BarData, inputs?: ReadonlyMap<number, number>, nMax: number = N_MAX): RunResult | RunError {
  // item 3 panier (round 1 scellage — frère du finding A) : garde nMax non-fini, symétrique à
  // resolveDag/validateDagShape/badPeriod. Un nMax forgé NaN désarmerait checkLen (`len > NaN`
  // = false) ⇒ une longueur > N_MAX (dag forgé) sur-allouerait en interp. Retombée N_MAX ; fini inchangé.
  nMax = Number.isFinite(nMax) ? nMax : N_MAX;
  // revue-gate #17 F5/F2 + R3 F-1 : ceinture STRUCTURELLE d'abord — présence + IDS DENSES +
  // ordre TOPOLOGIQUE strict des deps/paramDeps + sinks en graphe (miroir EXACT de
  // validateDagShape). Les moteurs LISENT par position mais ÉCRIVENT par node.id
  // (`cols[node.id]`, fieldCols) — l'identité id ≡ position est donc PORTEUSE : un id forgé
  // faisait THROW runDag (lecture d'une colonne jamais écrite) ou servait des VALEURS
  // FAUSSES ok:true (permutation d'ids — prouvé R3 par exécution ; la claim « la position
  // est la vérité » du round 1 était fausse côté écritures). Avant F5 : avant-référence/
  // self-cycle ⇒ THROW ; paramDep hors-bornes ⇒ THROW dans lengthInputIds. Jamais atteint
  // par un dag lowerToDag ; les gardes SÉMANTIQUES (arité/enum/proj/délais) suivent.
  if (!dag || !Array.isArray(dag.nodes) || !Array.isArray(dag.sinks)) {
    return { ok: false, error: 'structure racine malformée (batch) — dag forgé' };
  }
  // R61-Z7 (audit pilote) : miroir compile « options forgées » — un inputs sans get callable
  // faisait TypeError au premier knob (l'oracle est une API exportée : rejet propre exigé).
  if (inputs !== undefined && typeof inputs?.get !== 'function') {
    return { ok: false, error: 'options forgées : inputs doit être une Map (get callable) (batch)' };
  }
  for (let i = 0; i < dag.nodes.length; i++) {
    const nd = dag.nodes[i];
    if (!nd || nd.o == null || !Array.isArray(nd.deps) || !Array.isArray(nd.paramDeps)) {
      return { ok: false, error: `nœud ${i} structurellement malformé (batch) — dag forgé` };
    }
    if (nd.id !== i) return { ok: false, error: `nodes[${i}].id = ${show(nd.id)} (ids denses exigés) (batch) — dag forgé` };
    for (const d of nd.deps) {
      if (!Number.isInteger(d) || d < 0 || d >= i) return { ok: false, error: `dep ${show(d)} du nœud ${i} hors ordre topologique (batch) — dag forgé` };
    }
    for (const d of nd.paramDeps) {
      if (!Number.isInteger(d) || d < 0 || d >= i) return { ok: false, error: `paramDep ${show(d)} du nœud ${i} hors ordre topologique (batch) — dag forgé` };
    }
  }
  for (const k of dag.sinks) {
    if (!k || !Array.isArray(k.deps)) return { ok: false, error: 'sink structurellement malformé (batch) — dag forgé' };
    for (const d of k.deps) {
      if (!Number.isInteger(d) || d < 0 || d >= dag.nodes.length) return { ok: false, error: `dep de sink ${show(d)} hors graphe (batch) — dag forgé` };
    }
  }
  // R62-Z7 : miroir de la garde de PRÉSENCE wasm-run run() (pinnée) — l'ORACLE jetait
  // TypeError brut (« reading 'close' ») sur data null/{}/sans-close que wasm rejette
  // proprement ; R60/R61 avaient miroité length et instanceof mais PAS la garde amont.
  if (!data || !data.close) return { ok: false, error: 'run : données absentes (BarData avec 6 colonnes exigé) (batch)' };
  const n = data.close.length;
  // R60-Z7 : miroir wasm-run — un length forgé non-entier faisait THROW l'interp
  // (new Float64Array(-1)) ou tournait silent-wrong (NaN → 0 barres) là où run() wasm
  // rejette désormais proprement ; l'interp est l'ORACLE de la gate (« jamais un throw »).
  if (!Number.isInteger(n) || n < 0) return { ok: false, error: `run : longueur de colonne ${show(n)} invalide (entier ≥ 0 exigé) (batch)` };
  // R61-Z7 : miroir wasm-run — l'interp INDEXAIT tout porteur (array JS → valeurs, objet
  // sans buffer → NaN) pendant que wasm servait des colonnes STALE ok:true : deux accepts
  // INCOHÉRENTS (split I7). La voie actifs garde déjà instanceof ; les primaires suivent.
  { const pcols = [data.time, data.open, data.high, data.low, data.close, data.volume];
    if (pcols.some((c) => !(c instanceof Float64Array) || c.length < n)) return { ok: false, error: 'run : colonnes absentes, non-Float64Array ou de longueurs inégales (batch)' }; }
  const cols: Float64Array[] = new Array(dag.nodes.length);
  // colonnes de champs des kernels-records — LOCAL au run (jamais de mutation du dag d'entrée)
  const fieldCols = new Map<number, Record<string, Float64Array>>();

  // pré-validation : transcendantaux non-routés + longueurs runtime
  for (const node of dag.nodes) {
    if (node.o.op === 'math' && !(node.o.fn in MATH1) && !(node.o.fn in MATH2)) {
      // MT-SHOW purge r1-A (MED-1) : show(fn) — le jumeau CANONIQUE dag-validate:105 échappe
      // depuis MT-SHOW (la parité R5-Z7 « le texte doit matcher » divergeait sur un fn bidi) ;
      // le frère scan (:721) échappait DÉJÀ — ce site était le dernier hold-out brut.
      return { ok: false, error: `math.${show(node.o.fn)} non routé det-math (rebuild étape 3) — déterminisme d'abord` };
    }
    // ARITÉ (scellage P2.11 A-F1 + revue R3-Z7) : un dag forgé d'arité courte faisait THROW runDag
    // (`vals[undefined]` indexé) là où l'ÉMISSION le REJETTE — dé-totalisation d'une API exportée
    // (l'interp est l'ORACLE de la gate ; contrat indicator.ts « jamais un throw »). SOURCE UNIQUE
    // `arityErrorOf` (dag-validate) — jamais dupliquée ici ; math EXACT par fn ; MIN_ARITY compris.
    { const ae = arityErrorOf(node.o, node.deps.length); if (ae !== null) return { ok: false, error: `${ae} (batch) — dag forgé` }; }
    // revue-gate R2 F-A : slots REQUIS des paramDeps présents (source unique paramArityErrorOf —
    // AVANT, un requis manquant forgé faisait TOURNER batch sur un défaut inline 14/21/100
    // pendant que wasm/live rejetaient : split tri-moteurs ; le défaut inline devient
    // belt-shadowed sur les slots requis, les courts OPTIONNELS légaux — macd() — inchangés).
    { const pae = paramArityErrorOf(node.o, node.paramDeps.length); if (pae !== null) return { ok: false, error: `${pae} (batch) — dag forgé` }; }
    // R4-Z7 : discriminant ROUTEUR forgé (bin.o '^' calculait `%` pendant que wasm rejetait ;
    // kernel.id inconnu crashait). Source unique opEnumErrorOf — miroir validateDagShape/makeLive.
    { const oe = opEnumErrorOf(node.o); if (oe !== null) return { ok: false, error: `${oe} (batch) — dag forgé` }; }
    // R6-Z7 : forme de proj (source unique projErrorOf) — un proj forgé sur un kernel à
    // field ≠ null SERVAIT NaN en batch (live seul rejetait ; le gate I7 aveugle au split).
    if (node.o.op === 'proj') {
      const pe = projErrorOf(dag.nodes[node.deps[0]]?.o, node.o.field);
      if (pe !== null) return { ok: false, error: `${pe} (batch) — dag forgé` };
    }
    // revue-gate R2 F-B : KIND des paramDeps — miroir EXACT de validateDagShape. Avant, un
    // paramDep re-câblé sur un op ≠ const|input d'un param LIBRE (bollinger.mult, alma.sigma
    // — jamais length-checkés) servait des colonnes NaN ok:true EN SILENCE pendant que
    // validate/wasm rejetaient (seule la jambe LONGUEUR badLen backstoppait).
    if (node.o.op === 'kernel' || node.o.op === 'gkernel') {
      for (const d of node.paramDeps) {
        const po = dag.nodes[d]?.o;
        if (po != null && po.op !== 'const' && po.op !== 'input') return { ok: false, error: `paramDep du ${node.o.op} nœud ${node.id} n'est pas const|input (op « ${po.op} ») (batch) — dag forgé` };
      }
    }
    // revue-gate R5 F-2 : FORME des fields d'un scan/gscan AVANT tout `.length` — un fields
    // forgé OMIS (undefined) ou truthy non-array (42/true/{}) faisait JETER le moteur à
    // l'exec (`nF = fields.length` ; le badScanBody partagé arrive APRÈS ce calcul) pendant
    // que validate/wasm rejetaient proprement. Miroir de la 1re clause validate ; les
    // vérifications profondes (strings, dupliqués) restent à badScanBody (source unique).
    if ((node.o.op === 'scan' || node.o.op === 'gscan') && node.o.fields !== null && !Array.isArray(node.o.fields)) {
      return { ok: false, error: `${node.o.op} : fields malformés (batch) — dag forgé` };
    }
    // ceinture de parité tri-moteurs (post-scellage micro-items) : borne le DÉLAI forgé comme
    // validateDagShape (émission) et makeLive (live) le font déjà. runDag(batch) est memory-safe
    // PAR CONSTRUCTION (case 'delay' :507 `a[i-k]` n'alloue rien sur n — un délai hors-borne donne
    // juste NaN), donc PAS un vecteur OOM ; mais il ACCEPTAIT en silence (résultat NaN) un délai
    // qu'émission et live REJETTENT — asymétrie de lockstep sur dag forgé. Miroir EXACT de
    // validateDagShape (dag-validate:47) : rejet propre, totalité préservée, fini/légitime inchangé
    // (un dag lowerToDag a des délais ≤ nMax ; oracle byte-identique).
    if (node.o.op === 'delay' && (!Number.isInteger(node.o.n) || node.o.n < 0 || node.o.n > nMax)) {
      return { ok: false, error: `délai ${show(node.o.n)} hors [0, ${nMax}] (batch) — dag forgé` };
    }
    // ── @clock : mêmes ceintures que leurs jumeaux (miroir dag-validate, parité tri-moteurs) ──
    if (node.o.op === 'gdelay' && (!Number.isInteger(node.o.n) || node.o.n < 0 || node.o.n > nMax)) {
      return { ok: false, error: `gdelay ${show(node.o.n)} hors [0, ${nMax}] (batch) — dag forgé` };
    }
    if (node.o.op === 'bstart' && (!Number.isFinite(node.o.step) || node.o.step <= 0 || typeof node.o.mon !== 'boolean')) {
      // R4-Z1 : `mon` couvert comme son voisin `step` (miroir dag-validate) — un tag d'ancrage
      // LUNDI forgé non-booléen était accepté en silence quand validate/wasm rejetaient.
      return { ok: false, error: `bstart step ${show(node.o.step)} / mon ${show(node.o.mon)} invalide (batch) — dag forgé` };
    }
    if ((node.o.op === 'clkagg' || node.o.op === 'clkaggfm') && !['first', 'max', 'min', 'last', 'sum'].includes(node.o.f)) {
      return { ok: false, error: `${node.o.op} f « ${show(node.o.f)} » inconnu (batch) — dag forgé` };
    }
    // ceinture RD3 (miroir dag-validate — même parité tri-moteurs que le délai ci-dessus) :
    // bornes DÉCLARÉES forgées (lo > hi / non finies) — l'ordre des jambes de clamp est
    // PORTEUR : rejet identique aux trois moteurs plutôt que divergence silencieuse.
    // R56-Z7 (miroir tri-moteurs du jumeau R49-def côté validate) : TYPE de const.v — un v
    // non-number forgé jetait à la coercion out.fill ; v=NaN/±Inf = number, domaine moteurs.
    if (node.o.op === 'const' && typeof node.o.v !== 'number') {
      return { ok: false, error: `const ${node.id} v non-numérique (${typeof node.o.v}) (batch) — dag forgé` };
    }
    if (node.o.op === 'input') {
      const { lo, hi } = node.o;
      // R56-Z7 (miroir R49) : TYPE de def — un def non-number forgé jetait au clamp
      // d'inputVal (`v < lo` = ToPrimitive sur l'objet) ; def=NaN = number, domaine moteurs.
      if (typeof node.o.def !== 'number') {
        return { ok: false, error: `input ${node.id} def non-numérique (${typeof node.o.def}) (batch) — dag forgé` };
      }
      // libellés HARMONISÉS avec dag-validate (scellage U R1, OBS-1) : « non finie » ≠ « incohérentes »
      if ((lo !== undefined && !Number.isFinite(lo)) || (hi !== undefined && !Number.isFinite(hi))) {
        return { ok: false, error: `input ${node.id} borne déclarée non finie (lo ${show(lo)}, hi ${show(hi)}) (batch) — dag forgé` };
      }
      if (lo !== undefined && hi !== undefined && lo > hi) {
        return { ok: false, error: `input ${node.id} bornes déclarées incohérentes (lo ${lo} > hi ${hi}) (batch) — dag forgé` };
      }
    }
  }

  // R64-Z7 : miroir uploadAssets — le CONTRAT T2 exige les 6 colonnes ALIGNÉES de chaque clé
  // REQUISE (l'hôte pré-aligne via asofAlign) ; wasm/pack/warmupRange validaient les 6 champs
  // (même jamais lus) pendant que l'ORACLE ne regardait que les champs RÉFÉRENCÉS ⇒ split
  // accept/reject 4-voies sur un champ non-référencé désaligné (transport-légal). L'oracle
  // s'aligne sur le contrat : F64 désalignée = rejet MÊME MESSAGE ; non-F64/absente = na
  // (CANON, la branche du case src — inchangée). Placé APRÈS la pré-validation sémantique :
  // requiredAssets lit node.o.name (startsWith) — sur un name FORGÉ, les ceintures ci-dessus
  // rejettent d'abord (le sweep R56 l'épingle). Le case src par-champ reste en ceinture.
  for (const key of requiredAssets(dag)) {
    const ab = data.assets?.[key];
    for (const col of [ab?.time, ab?.open, ab?.high, ab?.low, ab?.close, ab?.volume]) {
      if (col instanceof Float64Array && col.length !== n) {
        // MT-SHOW : show(key) — le MIROIR wasm (uploadAssets) échappe la clé (showForged) ;
        // la parité de MESSAGE R64 exige le même texte, clé bidi comprise (show ∘ showForged
        // sur une string = showForged — identité sur clé légale, les pins R64 ne bougent pas).
        return { ok: false, error: `série d'actif « ${show(key)} » : longueur ${col.length} ≠ ${n} (colonnes alignées exigées)` };
      }
    }
  }

  const lenIds = lengthInputIds(dag); // P2.5 : inputs de LONGUEUR sans hi déclaré → borne implicite
  const inputVal = (id: number): number => {
    const node = dag.nodes[id];
    if (node.o.op === 'const') return node.o.v;
    if (node.o.op === 'input') {
      const raw = inputs?.get(id);
      // R61-Z7 : miroir setParams (wasm-run) — une VALEUR d'input non-number (valueOf-jetant,
      // BigInt, string) est IGNORÉE (fallback def), jamais un throw ni une coercition muette.
      const v = typeof raw === 'number' ? raw : node.o.def;
      // P2.5 : un knob de longueur non-borné reçoit implicitLenHi(def) et se comporte
      // ensuite comme borné-déclaré (miroité par interp-live et resolveDag — lockstep).
      const lo = node.o.lo, hi = node.o.hi ?? (lenIds.has(id) ? implicitLenHi(node.o.def, node.o.lo) : undefined);
      if (lo !== undefined && v < lo) return lo;
      if (hi !== undefined && v > hi) return hi; // clamp à la plage déclarée|implicite (réglage UI)
      return v;
    }
    return NaN;
  };

  const paramOf = (node: DagNode, i: number, dflt: number): number => {
    const id = node.paramDeps[i];
    if (id === undefined) return dflt;
    const v = inputVal(id);
    return v;
  };

  const checkLen = (node: DagNode, len: number): string | null => {
    if (!Number.isInteger(len) || len <= 0 || len > nMax) {
      return `longueur ${len} invalide à l'instanciation (entier 0 < n ≤ ${nMax}, §3.2.7)`;
    }
    return null;
  };

  /** dispatch kernel → colonnes, sur des colonnes de LONGUEUR ARBITRAIRE (extrait du case
   * 'kernel' à l'identique) : le chart-domaine l'appelle sur les colonnes pleines ; @clock
   * (gkernel) sur le flux DENSE des unités clôturées — mêmes fns kernel, mêmes ops f64,
   * même ordre ⇒ la preuve batch ≡ live ≡ wasm se transporte au flux dense telle quelle. */
  const kernelCols = (node: DagNode, dcols: Float64Array[], len: number): { out: Float64Array; fields?: Record<string, Float64Array> } | string => {
    const out = new Float64Array(len);
    const src = dcols[0];
    const id = (node.o as { id: string }).id;
    if (id === 'macd') {
      const fast = paramOf(node, 0, 12), slow = paramOf(node, 1, 26), sig = paramOf(node, 2, 9);
      for (const [nm, v] of [['fast', fast], ['slow', slow], ['signal', sig]] as const) {
        const e = checkLen(node, v); if (e) return `macd.${nm} : ${e}`;
      }
      // POLITIQUE f64 CANONIQUE (project_flux_precision_policy) : ligne (ema_fast − ema_slow),
      // signal (ema de la ligne) et histogramme (ligne − signal) composés en f64 PUR —
      // quantization au sink SEUL, comme bollinger. Le natif quantize f32 à chaque étage ;
      // flux s'en écarte de ~6e-8 BY DESIGN (invisible à l'écran, backtest-friendly).
      const ef = new Float64Array(len), es = new Float64Array(len), line = new Float64Array(len);
      const sg = new Float64Array(len), hist = new Float64Array(len);
      kEma(src, fast, ef); kEma(src, slow, es);
      for (let i = 0; i < len; i++) {
        const a = ef[i], b = es[i];
        canonStore(line, i, a !== a || b !== b ? NaN : a - b);
      }
      kEma(line, sig, sg); // signal = ema de la ligne (f64, pas de re-quantization d'étage)
      for (let i = 0; i < len; i++) {
        const a = line[i], b = sg[i];
        canonStore(hist, i, a !== a || b !== b ? NaN : a - b);
      }
      out.set(line); // le nœud nu vaut la ligne
      return { out, fields: { macd: line, signal: sg, hist } };
    }
    if (id === 'bollinger') {
      const blen = paramOf(node, 0, 20), mult = node.paramDeps.length > 1 ? paramOf(node, 1, 2) : 2;
      const e = checkLen(node, blen); if (e) return `bollinger : ${e}`;
      const middle = new Float64Array(len), sd = new Float64Array(len);
      const upper = new Float64Array(len), lower = new Float64Array(len);
      kSma(src, blen, middle); kStdev(src, blen, sd);
      // fidélité I6 : le natif compose les 3 bandes en f64 PUR (une boucle depuis
      // rollingMeanVar, store f32 final) — composition f64, quantization au sink seul
      for (let i = 0; i < len; i++) {
        const b = middle[i], s = sd[i];
        canonStore(upper, i, b !== b || s !== s ? NaN : b + mult * s);
        canonStore(lower, i, b !== b || s !== s ? NaN : b - mult * s);
      }
      out.set(middle);
      return { out, fields: { upper, middle, lower } };
    }
    if (id === 'supertrend') {
      // E1 multi-séries : deps = (up, dn, close) — la machine à état natif EXACTE (trend.ts).
      // Gate : UNE entrée non-finie → carry conservé, sortie na (≡ natif atr-na / h/l/c non-fini).
      const stC = new Float64Array(len), drC = new Float64Array(len);
      kSupertrend(dcols[0], dcols[1], dcols[2], stC, drC); // corps extrait (bench final loi 6) — notes au kernel
      out.set(stC); // le nœud nu = st
      return { out, fields: { st: stC, dir: drC } };
    }
    if (id === 'psar') {
      // E1 2-séries : deps = (high, low) — machine à état SAR de Wilder EXACTE (trend.ts::
      // parabolicSar), notes au case d'origine (divergence n<2 assumée, clamps i−2 sentinelle).
      const start = paramOf(node, 0, 0.02), inc = paramOf(node, 1, 0.02), mx = paramOf(node, 2, 0.2);
      kPsar(dcols[0], dcols[1], start, inc, mx, out); // corps extrait (bench final loi 6) — notes au kernel
      return { out };
    }
    if (id === 'alma' || id === 'hammingMa') {
      // E2 (§5) : fenêtre-de-poids — table de kernel-weights.ts (TS partagée avec le live ;
      // le wasm la MIROITE au reset via les imports det_exp/det_cos, mêmes fns).
      const wlen = paramOf(node, 0, id === 'alma' ? 9 : 20);
      const e = checkLen(node, wlen);
      if (e) return `${id} : ${e}`;
      const { w, wSum } = id === 'alma'
        ? almaWeights(wlen, paramOf(node, 1, 0.85), paramOf(node, 2, 6))
        : hammingWeights(wlen);
      kWinw(src, w, wSum, out);
      return { out };
    }
    if (id === 'mcginleyDynamic') {
      const mlen = paramOf(node, 0, 14);
      const e = checkLen(node, mlen);
      if (e) return `mcginleyDynamic : ${e}`;
      kMcginley(src, mlen, out); // corps extrait (bench final loi 6) — notes au kernel
      return { out };
    }
    if (id === 'stderr') {
      const slen = paramOf(node, 0, 21);
      const e = checkLen(node, slen);
      if (e) return `stderr : ${e}`;
      kStderr(src, slen, out); // corps extrait (bench final loi 6) — notes au kernel
      return { out };
    }
    if (id === 'kvf') {
      kKvf(dcols[0], dcols[1], dcols[2], out); // corps extrait (bench final loi 6) — notes au kernel
      return { out };
    }
    if (id === 'streak') { kStreak(src, out); return { out }; }
    if (id === 'percentrank') {
      const plen = paramOf(node, 0, 100);
      const e = checkLen(node, plen);
      if (e) return `percentrank : ${e}`;
      kPercentrank(src, plen, out);
      return { out };
    }
    if (id === 'fisherv') { kFisherv(src, out); return { out }; }
    if (id === 'iirhalf') { kIirhalf(src, out); return { out }; }
    if (id === 'emadaptive') { kEmadaptive(dcols[0], dcols[1], out); return { out }; }
    if (id === 'cum') { kCum(src, out); return { out }; }
    const klen = paramOf(node, 0, NaN);
    const e = checkLen(node, klen);
    if (e) return `${id} : ${e}`;
    if (id === 'sma') kSma(src, klen, out);
    else if (id === 'ema') kEma(src, klen, out);
    else if (id === 'smma') kSmma(src, klen, out);
    else if (id === 'cci') kCci(src, klen, out);
    else if (id === 'wma') kWma(src, klen, out);
    else if (id === 'rsi') kRsi(src, klen, out);
    else if (id === 'stdev') kStdev(src, klen, out);
    else if (id === 'sum') kSum(src, klen, out);
    else if (id === 'change') kChange(src, klen, out);
    else if (id === 'highest') kExtremum(src, klen, out, true);
    else if (id === 'lowest') kExtremum(src, klen, out, false);
    else if (id === 'aroonup') kAroonAge(src, klen, out, true);
    else if (id === 'aroondown') kAroonAge(src, klen, out, false);
    else if (id === 'kdjs') kKdjs(src, klen, out);
    else return `kernel ${id} non interprété (tranche étape 2)`;
    return { out };
  };

  for (const node of dag.nodes) {
    const out = new Float64Array(n);
    const dep = (i: number): Float64Array => cols[node.deps[i]];
    switch (node.o.op) {
      case 'src': {
        const name = node.o.name;
        if (name === 'bar.i') { for (let i = 0; i < n; i++) out[i] = i; break; }
        if (name.startsWith('asset:')) {
          const cut = name.lastIndexOf(':');
          const a = data.assets?.[name.slice(6, cut)];
          const col = a?.[name.slice(cut + 1) as keyof AssetBars];
          if (col instanceof Float64Array && col.length === n) {
            for (let i = 0; i < n; i++) canonStore(out, i, col[i]);
          } else if (col instanceof Float64Array) {
            // MT-SHOW purge r1-A : show(clé) — ceinture DOMINÉE par le pré-check (B-r1 l'a prouvée
            // morte) mais la clé est une string LIBRE : le principe « toute string libre forgée
            // passe par show » ne dépend pas d'une preuve de dominance fragile aux refactors.
            return { ok: false, error: `série d'actif « ${show(name.slice(6, cut))} » : longueur ${col.length} ≠ ${n} (colonnes alignées exigées)` };
          } else {
            out.fill(CANON_NAN); // actif absent = aucune donnée = na (jamais un throw)
          }
          break;
        }
        const base =
          name === 'close' ? data.close : name === 'open' ? data.open :
          name === 'high' ? data.high : name === 'low' ? data.low :
          name === 'volume' ? data.volume : name === 'time' ? data.time : null;
        if (base) { for (let i = 0; i < n; i++) canonStore(out, i, base[i]); break; }
        for (let i = 0; i < n; i++) {
          const h = data.high[i], l = data.low[i], c = data.close[i], o = data.open[i];
          const v = name === 'hl2' ? (h + l) / 2 : name === 'hlc3' ? (h + l + c) / 3 : (o + h + l + c) / 4;
          canonStore(out, i, v);
        }
        break;
      }
      case 'const': { out.fill(node.o.v === node.o.v ? node.o.v : CANON_NAN); break; }
      case 'input': { const v = inputVal(node.id); out.fill(v === v ? v : CANON_NAN); break; } // frontière de stockage : canonicalisée
      case 'bin': {
        const a = dep(0), b = dep(1), o = node.o.o;
        for (let i = 0; i < n; i++) {
          const x = a[i], y = b[i];
          canonStore(out, i, o === '+' ? x + y : o === '-' ? x - y : o === '*' ? x * y : o === '/' ? x / y : x % y);
        }
        break;
      }
      case 'neg': { const a = dep(0); for (let i = 0; i < n; i++) canonStore(out, i, -a[i]); break; }
      case 'not': {
        const a = dep(0);
        for (let i = 0; i < n; i++) { const x = a[i]; canonStore(out, i, x !== x ? NaN : x === 0 ? 1 : 0); }
        break;
      }
      case 'cmp': {
        const a = dep(0), b = dep(1), o = node.o.o;
        for (let i = 0; i < n; i++) {
          const x = a[i], y = b[i];
          if (x !== x || y !== y) { out[i] = CANON_NAN; continue; } // na PROPAGE — jamais f64.lt brut
          const r = o === '<' ? x < y : o === '>' ? x > y : o === '<=' ? x <= y : o === '>=' ? x >= y : o === '==' ? x === y : x !== y;
          out[i] = r ? 1 : 0;
        }
        break;
      }
      case 'cross': {
        const a = dep(0), b = dep(1), up = node.o.o === 'up';
        for (let i = 0; i < n; i++) {
          const x = a[i], y = b[i], px = i > 0 ? a[i - 1] : NaN, py = i > 0 ? b[i - 1] : NaN;
          if (x !== x || y !== y || px !== px || py !== py) { out[i] = CANON_NAN; continue; } // warm-up 1 barre
          out[i] = (up ? px <= py && x > y : px >= py && x < y) ? 1 : 0;
        }
        break;
      }
      case 'logic': {
        const a = dep(0), b = dep(1), and = node.o.o === 'and';
        for (let i = 0; i < n; i++) {
          // Kleene 3-valué : false-and-na = false ; true-or-na = true ; sinon na propage
          const x = a[i], y = b[i];
          const tx = x !== x ? -1 : x !== 0 ? 1 : 0;
          const ty = y !== y ? -1 : y !== 0 ? 1 : 0;
          let r: number;
          if (and) r = tx === 0 || ty === 0 ? 0 : tx === -1 || ty === -1 ? NaN : 1;
          else r = tx === 1 || ty === 1 ? 1 : tx === -1 || ty === -1 ? NaN : 0;
          canonStore(out, i, r);
        }
        break;
      }
      case 'select': {
        const c = dep(0), t = dep(1), f = dep(2);
        for (let i = 0; i < n; i++) {
          const cv = c[i];
          canonStore(out, i, cv !== cv ? NaN : cv !== 0 ? t[i] : f[i]);
        }
        break;
      }
      case 'nz': {
        const x = dep(0), d = dep(1);
        for (let i = 0; i < n; i++) { const v = x[i]; canonStore(out, i, v === v ? v : d[i]); }
        break;
      }
      case 'delay': {
        const a = dep(0), k = node.o.n;
        for (let i = 0; i < n; i++) canonStore(out, i, i >= k ? a[i - k] : NaN); // warm-up na
        break;
      }
      case 'math': {
        const fn = node.o.fn;
        if (fn in MATH2) {
          const f = MATH2[fn], a = dep(0), b = dep(1);
          if (fn === 'min' || fn === 'max') {
            for (let i = 0; i < n; i++) canonStore(out, i, f(a[i], b[i])); // A8 absorbants
          } else {
            for (let i = 0; i < n; i++) { const x = a[i], y = b[i]; canonStore(out, i, x !== x || y !== y ? NaN : f(x, y)); }
          }
        } else {
          const f = MATH1[fn], a = dep(0);
          for (let i = 0; i < n; i++) { const x = a[i]; canonStore(out, i, x !== x ? NaN : f(x)); }
        }
        break;
      }
      case 'proj': {
        // colonne du champ, calculée par le nœud kernel parent (stockée en aval de lui)
        const fields = fieldCols.get(node.deps[0]);
        const col = fields?.[node.o.field];
        if (!col) return { ok: false, error: `proj .${node.o.field} sans colonne de champ` };
        out.set(col);
        break;
      }
      case 'kernel': {
        const r = kernelCols(node, node.deps.map((d) => cols[d]), n);
        if (typeof r === 'string') return { ok: false, error: r };
        out.set(r.out);
        if (r.fields) fieldCols.set(node.id, r.fields);
        break;
      }
      // ── @clock ─────────────────────────────────────────────────────────────
      case 'bstart': {
        // début d'unité (grille UTC, ancrage lundi multi-jours) — PUR, miroir bucketStartSec
        const t = dep(0), step = node.o.step, mon = node.o.mon;
        for (let i = 0; i < n; i++) canonStore(out, i, clockBucketStart(t[i], step, mon));
        break;
      }
      case 'clkgate': {
        // 1 à la barre qui OUVRE une nouvelle unité (vs dernier début VALIDE), sinon 0 —
        // un temps na est plié dans l'unité courante (pas de frontière décidable)
        const b = dep(0);
        let prevB = NaN;
        for (let i = 0; i < n; i++) {
          const v = b[i];
          if (v !== v) { out[i] = 0; continue; }
          if (prevB !== prevB) { prevB = v; out[i] = 0; continue; }
          if (v !== prevB) { prevB = v; out[i] = 1; continue; }
          out[i] = 0;
        }
        break;
      }
      case 'clkagg': {
        // agrégat de la dernière unité CLÔTURÉE, tenu (na avant la 1re clôture). Folds
        // LITTÉRAUX d'aggregateToSeries : first=untouché, max=`if(x>cur)`, min=`if(x<cur)`,
        // last=écrase, sum=cur+x (na poisonne la somme, comme le natif v += vol[i]).
        const g = dep(0), x = dep(1), f = node.o.f;
        let cur = NaN, held = NaN, opened = false;
        for (let i = 0; i < n; i++) {
          const xi = x[i];
          if (g[i] === 1) { held = cur; cur = xi; opened = true; }
          else if (!opened) { cur = xi; opened = true; }
          else if (f === 'last') cur = xi;
          else if (f === 'sum') cur = cur + xi;
          else if (f === 'max') { if (xi > cur) cur = xi; }
          else if (f === 'min') { if (xi < cur) cur = xi; }
          canonStore(out, i, held);
        }
        break;
      }
      case 'clkaggfm': {
        // #8.3b : agrégat du bucket EN FORMATION — MÊME machine que clkagg (held maintenu,
        // jamais émis), la valeur par barre = cur POST-fold (le partiel courant, dès la barre 0 ;
        // pure f(barres ≤ i) — l'équivalence 3-moteurs tient, la non-replayabilité est
        // SÉMANTIQUE [badge #8.4], jamais un état hors-barres).
        const g = dep(0), x = dep(1), f = node.o.f;
        let cur = NaN, opened = false;
        for (let i = 0; i < n; i++) {
          const xi = x[i];
          if (g[i] === 1) { cur = xi; opened = true; }
          else if (!opened) { cur = xi; opened = true; }
          else if (f === 'last') cur = xi;
          else if (f === 'sum') cur = cur + xi;
          else if (f === 'max') { if (xi > cur) cur = xi; }
          else if (f === 'min') { if (xi < cur) cur = xi; }
          canonStore(out, i, cur);
        }
        break;
      }
      case 'gdelay': {
        // délai en UNITÉS : ring k+1 sur le flux dense des commits, valeur tenue — le slot
        // lu (j+1) mod (k+1) ≡ dense[j−k] (mêmes slots que le delay chart, index j)
        const g = dep(0), x = dep(1), k = node.o.n, mSize = k + 1;
        const ring = new Float64Array(mSize);
        let j = 0, held = NaN;
        for (let i = 0; i < n; i++) {
          if (g[i] === 1) {
            held = j >= k ? ring[(j + 1) % mSize] : NaN;
            ring[j % mSize] = x[i];
            j++;
          }
          canonStore(out, i, held);
        }
        break;
      }
      case 'gcross': {
        // cross par unité : paire précédente = l'unité clôturée d'avant ; tenu entre commits
        const g = dep(0), a = dep(1), b = dep(2), up = node.o.o === 'up';
        let pa = NaN, pb = NaN, held = NaN;
        for (let i = 0; i < n; i++) {
          if (g[i] === 1) {
            const x = a[i], y = b[i];
            held = (x !== x || y !== y || pa !== pa || pb !== pb) ? NaN
              : (up ? pa <= pb && x > y : pa >= pb && x < y) ? 1 : 0;
            pa = x; pb = y;
          }
          canonStore(out, i, held);
        }
        break;
      }
      case 'gkernel': {
        // COMPACTION : le flux DENSE des unités clôturées (une entrée par commit) passe par
        // le dispatch kernel EXISTANT (mêmes fns colonnes, mêmes ops f64, même ordre), puis
        // l'EXPANSION tient chaque valeur jusqu'au commit suivant (na avant le premier).
        const gate = dep(0);
        const idxs: number[] = [];
        for (let i = 0; i < n; i++) if (gate[i] === 1) idxs.push(i);
        const dn = idxs.length;
        const dcols = node.deps.slice(1).map((d) => {
          const c = cols[d];
          const dc = new Float64Array(dn);
          for (let j = 0; j < dn; j++) dc[j] = c[idxs[j]];
          return dc;
        });
        const r = kernelCols(node, dcols, dn);
        if (typeof r === 'string') return { ok: false, error: r };
        const expand = (dense: Float64Array): Float64Array => {
          const e2 = new Float64Array(n);
          let j = -1;
          for (let i = 0; i < n; i++) {
            if (gate[i] === 1) j++;
            canonStore(e2, i, j >= 0 ? dense[j] : NaN);
          }
          return e2;
        };
        out.set(expand(r.out));
        if (r.fields) {
          const ef: Record<string, Float64Array> = {};
          for (const key of Object.keys(r.fields)) ef[key] = expand(r.fields[key]);
          fieldCols.set(node.id, ef);
        }
        break;
      }
      case 'scan': {
        // T5 : y[0] = seed(0) ; y[t] = corps(prev = y[t−1], captures(t)) — évaluateur
        // scalaire PARTAGÉ (≡ live à l'octet par construction). État multi-champs (stateful).
        const nF = node.o.fields === null ? 1 : node.o.fields.length;
        const err = badScanBody(node.o, node.deps.length - nF, 'batch');
        if (err) return { ok: false, error: err };
        const body = node.o.body;
        const prev = new Float64Array(nF);
        const vals = new Float64Array(body.nodes.length);
        const fieldOuts = node.o.fields !== null ? node.o.fields.map(() => new Float64Array(n)) : null;
        for (let i = 0; i < n; i++) {
          // sémantique Pine-var (§3.5/§3.6 « var → scan ») : le corps tourne AUSSI à la
          // barre 0, avec prev = seed(0) — y[t] = corps(prev = t==0 ? seed : y[t−1])
          if (i === 0) for (let f = 0; f < nF; f++) prev[f] = cols[node.deps[f]][0];
          evalScanBody(body, prev, (k) => cols[node.deps[nF + k]][i], vals);
          for (let f = 0; f < nF; f++) prev[f] = vals[body.roots[f]];
          canonStore(out, i, prev[0]);
          if (fieldOuts) for (let f = 0; f < nF; f++) canonStore(fieldOuts[f], i, prev[f]);
        }
        if (fieldOuts && node.o.fields) {
          const rec: Record<string, Float64Array> = {};
          node.o.fields.forEach((f, k) => { rec[f] = fieldOuts[k]; });
          fieldCols.set(node.id, rec);
        }
        break;
      }
      case 'gscan': {
        // T5 × T1 : le scan par UNITÉ close — compaction (flux dense des commits), le MÊME
        // évaluateur, expansion tenue (na avant la première clôture)
        const nF = node.o.fields === null ? 1 : node.o.fields.length;
        const err = badScanBody(node.o, node.deps.length - 1 - nF, 'batch');
        if (err) return { ok: false, error: err };
        const body = node.o.body;
        const gate = dep(0);
        const prev = new Float64Array(nF);
        const vals = new Float64Array(body.nodes.length);
        const fieldOuts = node.o.fields !== null ? node.o.fields.map(() => new Float64Array(n)) : null;
        let j = 0;
        let held0 = NaN;
        const heldF = new Float64Array(nF).fill(NaN);
        for (let i = 0; i < n; i++) {
          if (gate[i] === 1) {
            if (j === 0) for (let f = 0; f < nF; f++) prev[f] = cols[node.deps[1 + f]][i]; // prev initial = seed (Pine-var)
            evalScanBody(body, prev, (k) => cols[node.deps[1 + nF + k]][i], vals);
            for (let f = 0; f < nF; f++) prev[f] = vals[body.roots[f]];
            j++;
            held0 = prev[0];
            for (let f = 0; f < nF; f++) heldF[f] = prev[f];
          }
          canonStore(out, i, held0);
          if (fieldOuts) for (let f = 0; f < nF; f++) canonStore(fieldOuts[f], i, heldF[f]);
        }
        if (fieldOuts && node.o.fields) {
          const rec: Record<string, Float64Array> = {};
          node.o.fields.forEach((f, k) => { rec[f] = fieldOuts[k]; });
          fieldCols.set(node.id, rec);
        }
        break;
      }
      default:
        return { ok: false, error: `op ${(node.o as { op: string }).op} non interprété` };
    }
    cols[node.id] = out;
  }

  return {
    ok: true,
    columns: cols,
    sinks: dag.sinks.map((k) => ({ s: k.s, label: k.label, kinds: k.kinds, names: k.names, columns: k.deps.map((d) => cols[d]) })),
  };
}
