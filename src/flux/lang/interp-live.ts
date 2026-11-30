// src/flux/lang/interp-live.ts — P2 étape 2b : le moteur LIVE incrémental (advance par barre).
//
// DESIGN (court) :
//   • makeLive(dag, inputs?) → moteur à ÉTAT par nœud ; advance(bar) évalue les nœuds en
//     ordre topo, O(coût-par-barre) constant (REC) : ema=carry, sma/sum=somme ré-ancrée,
//     rings delay, paire cross ; wma/stdev/cci = rescan O(period) en ordre CHRONOLOGIQUE
//     (même ordre d'opérations f64 que le batch ⇒ mêmes octets) ; extrema (highest/lowest/
//     aroon) = déque monotone O(1) amorti (comparaisons pures ⇒ mêmes octets — DESIGN §1).
//   • ÉQUIVALENCE 2a≡2b : la relation métamorphique « live ≡ batch à l'OCTET » est la
//     répétition générale d'I7 (deux moteurs, un DAG) — testée sur les colonnes complètes.
//   • Même discipline : canonical-na à l'écriture, det-math pour log/pow, Kleene, A8.
//   • L'état kernel est dimensionné à l'instanciation (longueurs résolues const|input,
//     'dyn' compris) — rejet net hors 0<n≤N_max (§3.2.7).

import type { Dag, DagNode } from './dag.ts';
import { lengthInputIds, clockBucketStart, KERNELS, MATH2_FN_NAMES } from './dag.ts'; // P2.5 : knobs de longueur (borne implicite) ; @clock : grille partagée ; KERNELS : métadonnée fields (proj-live R2-Z7) ; MATH2 dérivé (revue-gate R2 O-1 : la liste en dur était la 3e copie)
const MATH2_FNS: ReadonlySet<string> = new Set(MATH2_FN_NAMES);
import { arityErrorOf, opEnumErrorOf, paramArityErrorOf, projErrorOf, show } from './dag-validate.ts'; // R3-Z7 + R4-Z7 + revues-gate R2/R4 : arité (deps ET paramDeps) + discriminants routeurs + forme de proj (parité tri-moteurs — avant, makeLive DIVERGEAIT sur forge, puis sur field omis)

/** R61-Z7 : coercition SÛRE d'un champ de barre — MIROIR EXACT du f64 de wasm-run (le
 *  boundary wasm y coerce ToNumber ; ici l'objet hostile circulait jusqu'au store
 *  Float64Array = throw NON CONTRÔLÉ tardif). number = identité ; valueOf-jetant/Symbol
 *  = NaN (contrat « champ absent = NaN, barre na ») ; BigInt (transport-légal) converti. */
const f64 = (v: unknown): number => { if (typeof v === 'number') return v; try { return Number(v); } catch { return NaN; } };
import { evalScanBody, badScanBody } from './interp.ts'; // T5 : LA source unique de l'évaluateur de corps (batch ≡ live par construction)
import { detLog, detPow, detExp, detSin, detCos, detTan, detAtan, detAtan2 } from '../../indicators/lib/det-math.ts';
import { almaWeights, hammingWeights, type WinWeights } from './kernel-weights.ts'; // E2 : la MÊME source TS que le batch (le wasm la miroite au reset)
import { N_MAX, implicitLenHi } from './limits.ts'; // §3.2.7 : borne d'instanciation des longueurs kernel + borne implicite P2.5, source unique

const CANON = new Float64Array(1);
new BigUint64Array(CANON.buffer)[0] = 0x7ff8000000000000n;
const CANON_NAN = CANON[0];
const canon = (v: number): number => (v === v ? v : CANON_NAN);

const TWO52 = 2 ** 52;
const roundTiesToEven = (x: number): number => {
  if (!Number.isFinite(x) || Math.abs(x) >= TWO52) return x;
  const r = x >= 0 ? (x + TWO52) - TWO52 : (x - TWO52) + TWO52;
  // r===0 : le signe suit l'ENTRÉE, −0 comprise (x>=0 est vrai pour −0 — f64.nearest(−0)=−0)
  return r === 0 ? (x < 0 || Object.is(x, -0) ? -0 : 0) : r;
};
const MATH1: Record<string, (x: number) => number> = {
  abs: Math.abs, floor: Math.floor, ceil: Math.ceil, sqrt: Math.sqrt,
  round: roundTiesToEven, log: detLog, exp: detExp, sin: detSin, cos: detCos, tan: detTan, atan: detAtan,
};
// ANTI-PROTOTYPE (parité interp.ts:85-90, revue Q3-B) : un dag FORGÉ {op:'math', fn:'constructor'} (ou
// '__proto__'/'valueOf'/…) passait la garde « fn in MATH1 » de setup (:646, membre HÉRITÉ d'Object.prototype)
// puis atteignait le dispatch (:793 MATH1[fn](a)) → valeur POUBELLE (Object(a) coercé) ou throw non capté
// (MATH1['__proto__'] n'est pas une fonction) — DIVERGENCE interp≢live (batch rejette proprement en :381).
// Prototype null ⇒ `in` rend false, la garde de setup refuse proprement (parité byte du rejet).
Object.setPrototypeOf(MATH1, null);

export interface Bar {
  time: number; open: number; high: number; low: number; close: number; volume: number;
  /** T2 multi-actifs : valeurs PRÉ-ALIGNÉES de la barre courante par clé d'actif —
   * absent = na (« pas de donnée »), miroir batch. */
  assets?: Record<string, { time: number; open: number; high: number; low: number; close: number; volume: number }>;
}

interface Stepper { step(x: number): number }

/** ring chronologique : push + itération du plus ancien au plus récent. */
class Ring {
  private readonly buf: Float64Array;
  private pos = 0;
  private count = 0;
  constructor(n: number) { this.buf = new Float64Array(n); }
  push(x: number): void {
    this.buf[this.pos] = x;
    this.pos = (this.pos + 1) % this.buf.length;
    if (this.count < this.buf.length) this.count++;
  }
  get full(): boolean { return this.count === this.buf.length; }
  /** valeur la plus ancienne (celle qui sera évincée au prochain push, ring plein). */
  oldest(): number { return this.buf[this.pos]; }
  /** itère chronologiquement (même ordre que le batch sma/stdev/fold) — position
   * incrémente-et-wrap, zéro modulo par élément (mêmes slots, même ordre : byte-id). */
  each(f: (x: number, j: number) => void): void {
    const n = this.buf.length;
    let p = this.full ? this.pos : 0;
    for (let j = 0; j < this.count; j++) { f(this.buf[p], j); p = p + 1 === n ? 0 : p + 1; }
  }
  /** itère du PLUS RÉCENT au plus ancien (ordre du batch wma — f64 non-associatif !) —
   * position décrémente-et-wrap, zéro modulo par élément. */
  eachRev(f: (x: number, j: number) => void): void {
    const n = this.buf.length;
    let p = this.pos === 0 ? n - 1 : this.pos - 1;
    for (let j = 0; j < this.count; j++) { f(this.buf[p], j); p = p === 0 ? n - 1 : p - 1; }
  }
}

class EmaStep implements Stepper {
  private run = 0; private sum = 0; private carry = NaN;
  private readonly alpha: number; private readonly period: number;
  constructor(period: number) { this.period = period; this.alpha = 2 / (period + 1); }
  step(x: number): number {
    if (this.carry !== this.carry) {
      if (!Number.isFinite(x)) { this.run = 0; this.sum = 0; return NaN; } // trou = non-fini (natif)
      this.run++; this.sum += x;
      if (this.run === this.period) { this.carry = this.sum / this.period; return this.carry; }
      return NaN;
    }
    if (!Number.isFinite(x)) return NaN;
    this.carry = this.alpha * x + (1 - this.alpha) * this.carry;
    return this.carry;
  }
}

class SmmaStep implements Stepper {
  // Wilder/RMA — MÊME graine + gap-skip + état que EmaStep, SEULE la récurrence change :
  // carry = (carry·(period−1) + x) / period (α = 1/period). Port EXACT indicators/lib::smma.
  private run = 0; private sum = 0; private carry = NaN;
  private readonly period: number;
  constructor(period: number) { this.period = period; }
  step(x: number): number {
    if (this.carry !== this.carry) {
      if (!Number.isFinite(x)) { this.run = 0; this.sum = 0; return NaN; } // trou = non-fini (natif)
      this.run++; this.sum += x;
      if (this.run === this.period) { this.carry = this.sum / this.period; return this.carry; }
      return NaN;
    }
    if (!Number.isFinite(x)) return NaN;
    this.carry = (this.carry * (this.period - 1) + x) / this.period;
    return this.carry;
  }
}

class SlidingSum implements Stepper {
  // port EXACT de window.ts::rollingSum : ré-ancrage toutes les `period` barres (recompute
  // chronologique depuis le ring — même ordre d'additions que le batch), trous = non-FINIS
  private readonly ring: Ring;
  private S = 0; private finite = 0; private i = -1; private anchored = -1;
  private readonly period: number; private readonly mean: boolean;
  private evicted = NaN;
  constructor(period: number, mean: boolean) {
    this.period = period; this.mean = mean;
    this.ring = new Ring(period);
  }
  step(x: number): number {
    this.i++;
    this.evicted = this.ring.full ? this.ring.oldest() : NaN;
    this.ring.push(x);
    if (this.i < this.period - 1) return NaN;
    if (this.anchored < 0 || this.i - this.anchored >= this.period) {
      this.S = 0; this.finite = 0;
      this.ring.each((v) => { if (Number.isFinite(v)) { this.S += v; this.finite++; } });
      this.anchored = this.i;
    } else {
      if (Number.isFinite(x)) { this.S += x; this.finite++; }
      const xo = this.evicted;
      if (Number.isFinite(xo)) { this.S -= xo; this.finite--; }
    }
    if (this.finite < this.period) return NaN;
    return this.mean ? this.S / this.period : this.S;
  }
}

class RsiStep implements Stepper {
  private readonly period: number;
  private run = 0; private prev = NaN; private seeded = false;
  private avgGain = 0; private avgLoss = 0;
  private readonly changes: Ring;
  private readonly rsiVal = (g: number, l: number): number => (l < 1e-15 ? (g < 1e-15 ? 50 : 100) : 100 - 100 / (1 + g / l));
  constructor(period: number) { this.period = period; this.changes = new Ring(period); }
  step(x: number): number {
    if (!this.seeded) {
      if (!Number.isFinite(x)) { this.run = 0; this.prev = NaN; return NaN; }
      if (this.prev === this.prev) this.changes.push(x - this.prev);
      this.prev = x;
      this.run++;
      if (this.run > this.period) {
        // graine : somme chronologique des period variations (même ordre que le batch)
        let g = 0, l = 0;
        this.changes.each((c) => { if (c > 0) g += c; else l += -c; });
        this.avgGain = g / this.period;
        this.avgLoss = l / this.period;
        this.seeded = true;
        return this.rsiVal(this.avgGain, this.avgLoss);
      }
      return NaN;
    }
    if (!Number.isFinite(x) || !Number.isFinite(this.prev)) { this.prev = x; return NaN; } // trou : carry conservé
    const change = x - this.prev;
    this.prev = x;
    const g = change > 0 ? change : 0;
    const l = change < 0 ? -change : 0;
    this.avgGain = (this.avgGain * (this.period - 1) + g) / this.period;
    this.avgLoss = (this.avgLoss * (this.period - 1) + l) / this.period;
    return this.rsiVal(this.avgGain, this.avgLoss);
  }
}

class WindowScan implements Stepper {
  private readonly ring: Ring;
  private readonly kind: 'wma' | 'stdev' | 'cci';
  private readonly period: number;
  // états shift-origin du stdev glissant (port rollingMeanVar) — sdI = index de barre absolu
  private sdC = 0; private sdS = 0; private sdQ = 0; private sdFinite = 0;
  private sdAnchored = -1; private sdI = -1; private sdEvicted = NaN;
  constructor(period: number, kind: 'wma' | 'stdev' | 'cci') {
    this.period = period; this.kind = kind; this.ring = new Ring(period);
  }
  step(x: number): number {
    this.sdI++;
    this.sdEvicted = this.ring.full ? this.ring.oldest() : NaN;
    this.ring.push(x);
    if (!this.ring.full) return NaN;
    const p = this.period;
    let bad = false;
    if (this.kind === 'wma') {
      // MÊME ordre d'addition que le batch : du plus récent au plus ancien, poids p−j
      // (f64 non-associatif — l'ordre chronologique donnerait d'AUTRES octets)
      let acc = 0;
      this.ring.eachRev((v, j) => { if (!Number.isFinite(v)) bad = true; else acc += v * (p - j); });
      return bad ? NaN : acc / ((p * (p + 1)) / 2);
    }
    if (this.kind === 'cci') {
      // MÊME ordre DESCENDANT (plus récent → ancien) qu'interp/wasm : mean puis MAD par rescan.
      let sum = 0;
      this.ring.eachRev((v) => { if (!Number.isFinite(v)) bad = true; else sum += v; });
      if (bad) return NaN; // fenêtre trouée ⇒ na
      const mean = sum / p;
      let mad = 0;
      this.ring.eachRev((v) => { mad += Math.abs(v - mean); });
      mad /= p;
      return mad < 1e-6 ? 0 : (x - mean) / (0.015 * mad); // x = la valeur courante (plus récente)
    }
    // stdev : port GLISSANT shift-origin (≡ kStdev batch ≡ rollingMeanVar natif) : états
    // c/S/Q + cadence d'ancre i∈{p-1, 2p-1, …} — l'arrondi GLISSÉ fait partie de la récurrence
    if (this.sdAnchored < 0 || this.sdI - this.sdAnchored >= p) {
      this.sdC = Number.isFinite(x) ? x : 0;
      this.sdS = 0; this.sdQ = 0; this.sdFinite = 0;
      this.ring.each((v) => {
        if (Number.isFinite(v)) { const d = v - this.sdC; this.sdS += d; this.sdQ += d * d; this.sdFinite++; }
      });
      this.sdAnchored = this.sdI;
    } else {
      if (Number.isFinite(x)) { const d = x - this.sdC; this.sdS += d; this.sdQ += d * d; this.sdFinite++; }
      const xo = this.sdEvicted;
      if (Number.isFinite(xo)) { const d = xo - this.sdC; this.sdS -= d; this.sdQ -= d * d; this.sdFinite--; }
    }
    if (this.sdFinite < p) return NaN;
    let vv = this.sdQ - (this.sdS * this.sdS) / p; if (vv < 0) vv = 0;
    return Math.sqrt(vv / p);
  }
}

/** highest/lowest/aroonup/aroondown en DÉQUE MONOTONE O(1) amorti — jumeau byte du batch
 * (kExtremum/kAroonAge, interp.ts) : déque (valeur, index) strictement décroissante (hi) /
 * croissante (lo) du front au back, éviction `<=`/`>=` (ties = DERNIÈRE occurrence, ±0
 * compris), na FULL-WINDOW via naUntil = dernier-non-fini + w (les non-finis n'entrent
 * jamais), expiration (index ≤ i−w) AVANT push ⇒ occupation ≤ w. Fenêtre w = period (hilo)
 * | period+1 (aroon, canon [i−period .. i]) ; 1ʳᵉ sortie à i = w−1. Index absolus en f64
 * (exacts — i live sans borne) ; head/tail = compteurs monotones, position dérivée mod w. */
class ExtremaDeque implements Stepper {
  private readonly period: number;
  private readonly w: number;
  private readonly hi: boolean;
  private readonly aroon: boolean;
  private readonly dqv: Float64Array;
  private readonly dqi: Float64Array;
  private head = 0; private tail = 0; private naUntil = 0; private i = -1;
  constructor(period: number, kind: 'highest' | 'lowest' | 'aroonup' | 'aroondown') {
    this.period = period;
    this.aroon = kind === 'aroonup' || kind === 'aroondown';
    this.hi = kind === 'highest' || kind === 'aroonup';
    this.w = this.aroon ? period + 1 : period;
    this.dqv = new Float64Array(this.w);
    this.dqi = new Float64Array(this.w);
  }
  step(x: number): number {
    const i = ++this.i, w = this.w;
    if (Number.isFinite(x)) {
      while (this.head < this.tail && this.dqi[this.head % w] <= i - w) this.head++;
      if (this.hi) { while (this.head < this.tail && this.dqv[(this.tail - 1) % w] <= x) this.tail--; }
      else { while (this.head < this.tail && this.dqv[(this.tail - 1) % w] >= x) this.tail--; }
      const s = this.tail % w;
      this.dqv[s] = x; this.dqi[s] = i; this.tail++;
    } else {
      this.naUntil = i + w;
    }
    if (i < w - 1 || i < this.naUntil) return NaN;
    if (this.aroon) {
      const bestJ = this.dqi[this.head % w];
      return (100 * (this.period - (i - bestJ))) / this.period; // formule native littérale (entiers exacts en f64)
    }
    return this.dqv[this.head % w];
  }
}

class ComposedSupertrend {
  // machine à état natif EXACTE (E1 : stepper MULTI-séries — step(up, dn, close)) ; gate = une
  // entrée non-finie → {na, na}, état intact (carry). Math.max/min sur opérandes finis ≡ wasm.
  private lastSt = NaN; private lastDir = 0; private seeded = false;
  step(up: number, dn: number, close: number): { st: number; dir: number } {
    if (!Number.isFinite(up) || !Number.isFinite(dn) || !Number.isFinite(close)) return { st: NaN, dir: NaN };
    let st: number, dir: number;
    if (!this.seeded) {
      if (close > dn) { st = up; dir = 1; } else { st = dn; dir = -1; }
      this.seeded = true;
    } else if (this.lastDir === 1) {
      const newUp = Math.max(up, this.lastSt);
      if (close < newUp) { st = dn; dir = -1; } else { st = newUp; dir = 1; }
    } else {
      const newDn = Math.min(dn, this.lastSt);
      if (close > newDn) { st = up; dir = 1; } else { st = newDn; dir = -1; }
    }
    this.lastSt = st; this.lastDir = dir;
    return { st, dir };
  }
}

class WinwStep implements Stepper {
  // E2 (§5) : dot fenêtre-de-poids alma/hammingMa — table de kernel-weights.ts (la MÊME
  // source TS que le batch ; le wasm la miroite au reset). Ring cursorless, scan en ordre
  // CHRONOLOGIQUE puis UNE division par wSum (ordre natif littéral). Un x non-fini dans la
  // fenêtre → na (full-window ≡ natif sur NaN ; ±Inf = trou, classe flux) ; un POIDS NaN
  // (hammingMa p=1 knob, sigma dégénéré) traverse l'acc → na, ≡ interp/wasm.
  private readonly ring: Float64Array; private readonly w: Float64Array; private readonly wSum: number;
  private readonly period: number; private seen = 0;
  constructor(period: number, ww: WinWeights) { this.period = period; this.ring = new Float64Array(period); this.w = ww.w; this.wSum = ww.wSum; }
  step(x: number): number {
    this.ring[this.seen % this.period] = x;
    this.seen++;
    if (this.seen < this.period) return NaN; // 1ʳᵉ sortie à la p-ième barre (i = p−1)
    const start = this.seen - this.period;
    let acc = 0;
    for (let j = 0; j < this.period; j++) {
      const v = this.ring[(start + j) % this.period];
      if (!Number.isFinite(v)) return NaN;
      acc += this.w[j] * v;
    }
    return acc / this.wSum;
  }
}

class StderrStep implements Stepper {
  // erreur-type OLS fenêtrée (§11) ≡ interp/wasm : 2 scans chronologiques, SSE résidus.
  private readonly ring: Float64Array; private seen = 0;
  private readonly period: number; private readonly sx: number; private readonly sx2: number; private readonly dd: number;
  constructor(period: number) {
    this.period = period; this.ring = new Float64Array(period);
    this.sx = (period * (period - 1)) / 2;
    this.sx2 = (period * (period - 1) * (2 * period - 1)) / 6;
    this.dd = period * this.sx2 - this.sx * this.sx;
  }
  step(x: number): number {
    this.ring[this.seen % this.period] = x;
    this.seen++;
    if (this.seen < this.period) return NaN;
    const start = this.seen - this.period;
    let sy = 0, sxy = 0;
    for (let j = 0; j < this.period; j++) {
      const v = this.ring[(start + j) % this.period];
      if (!Number.isFinite(v)) return NaN;
      sy += v; sxy += j * v;
    }
    if (Math.abs(this.dd) < 1e-10) return NaN;
    const sl = (this.period * sxy - this.sx * sy) / this.dd;
    const ic = (sy - sl * this.sx) / this.period;
    let sse = 0;
    for (let j = 0; j < this.period; j++) {
      const diff = this.ring[(start + j) % this.period] - (ic + sl * j);
      sse += diff * diff;
    }
    return Math.sqrt(sse / (this.period - 2));
  }
}

class KvfStep {
  // E1 3-séries (hlc, dm, vol) — Volume Force Klinger (§10) mirror natif ≡ interp/wasm.
  private prevHlc = NaN; private cm = NaN; private prevDm = NaN; private trend = 0;
  step(hlc: number, dm: number, vol: number): number {
    if (!Number.isFinite(hlc) || !Number.isFinite(dm)) return 0;
    if (this.trend === 0) {
      this.cm = dm; this.prevDm = dm; this.prevHlc = hlc; this.trend = 1;
      return 0;
    }
    const tr = hlc > this.prevHlc ? 1 : -1;
    this.cm = tr === this.trend ? this.cm + dm : this.prevDm + dm;
    const temp = this.cm === 0 ? 2 : Math.abs(2 * (dm / this.cm - 1));
    this.prevDm = dm; this.trend = tr; this.prevHlc = hlc;
    return ((vol * temp) * tr) * 100;
  }
}

class StreakStep implements Stepper {
  // run-length signé (§9) — mirror natif : NaN-compare-false → 0 ; émet TOUJOURS ; prev ← x
  // TOUJOURS. ≡ interp/wasm.
  private prev = NaN; private run = 0;
  step(x: number): number {
    if (x > this.prev) this.run = this.run > 0 ? this.run + 1 : 1;
    else if (x < this.prev) this.run = this.run < 0 ? this.run - 1 : -1;
    else this.run = 0;
    this.prev = x;
    return this.run;
  }
}

class PercentrankStep implements Stepper {
  // % strict des p PRÉCÉDENTES (ring lu avant push) < x ; x na → na. ≡ interp/wasm.
  private readonly ring: Float64Array; private seen = 0;
  private readonly period: number;
  constructor(period: number) { this.period = period; this.ring = new Float64Array(period).fill(NaN); }
  step(x: number): number {
    let res = NaN;
    if (this.seen >= this.period && Number.isFinite(x)) {
      let cnt = 0;
      for (let j = 0; j < this.period; j++) { const v = this.ring[j]; if (Number.isFinite(v) && v < x) cnt++; }
      res = (cnt / this.period) * 100;
    }
    this.ring[this.seen % this.period] = x;
    this.seen++;
    return res;
  }
}

class FishervStep implements Stepper {
  // pré-lissage Ehlers (§8) : v = 0.33·x + 0.67·v₁, clamp ±0.99→±0.999 dans le feedback ;
  // carry 0 ≡ natif (aucun seed) ; gate na → carry. ≡ interp/wasm.
  private v = 0;
  step(x: number): number {
    if (!Number.isFinite(x)) return NaN;
    this.v = 0.33 * x + 0.67 * this.v;
    if (this.v > 0.99) this.v = 0.999; else if (this.v < -0.99) this.v = -0.999;
    return this.v;
  }
}

class IirhalfStep implements Stepper {
  // y = 0.5·x + 0.5·y₁ (lissage final fisher §8) — carry 0, gate na → carry. ≡ interp/wasm.
  private y = 0;
  step(x: number): number {
    if (!Number.isFinite(x)) return NaN;
    this.y = 0.5 * x + 0.5 * this.y;
    return this.y;
  }
}

class McginleyStep implements Stepper {
  // récurrence à feedback (§7) : seed SMA des p premières finies CONSÉCUTIVES (patron EmaStep),
  // puis y = y₁ + (x−y₁)/max(n·((x/y₁)²)², 1e-15) — gates natifs !(x>0) et candidate ≤0/non-fini
  // → carry + na. Ordre byte ≡ interp/wasm.
  private run = 0; private sum = 0; private y = NaN;
  private readonly period: number;
  constructor(period: number) { this.period = period; }
  step(x: number): number {
    if (this.y !== this.y) {
      if (!Number.isFinite(x)) { this.run = 0; this.sum = 0; return NaN; }
      this.run++; this.sum += x;
      if (this.run === this.period) { this.y = this.sum / this.period; return this.y; }
      return NaN;
    }
    if (!(x > 0)) return NaN;
    const ratio = x / this.y;
    const r2 = ratio * ratio;
    const denom = Math.max(this.period * (r2 * r2), 1e-15);
    const cand = this.y + (x - this.y) / denom;
    if (!Number.isFinite(cand) || cand <= 0) return NaN;
    this.y = cand;
    return this.y;
  }
}

class EmadaptiveStep {
  // E1 2-séries (x, alpha) — lissage à α par-barre (kama §6). Seed premier x fini (α ignoré
  // au seed) ; seedé : x na OU α na → carry + na ; sinon y = y₁ + α·(x−y₁) ≡ interp/wasm.
  private y = NaN; private seeded = false;
  step(x: number, alpha: number): number {
    if (!Number.isFinite(x)) return NaN;
    if (!this.seeded) { this.y = x; this.seeded = true; return this.y; }
    if (!Number.isFinite(alpha)) return NaN;
    this.y = this.y + alpha * (x - this.y);
    return this.y;
  }
}

class PsarStep {
  // machine à état SAR de Wilder EXACTE (E1 : stepper 2-séries — step(high, low)), ordre byte
  // ≡ interp/wasm/natif (trend.ts::parabolicSar). Gate = une entrée non-finie → na, état intact
  // (carry). dir 0 = non-seedé ; h₂/l₂ NaN = clamp i−2 pas encore actif (natif `if (i >= 2)`).
  private sar = NaN; private ep = NaN; private af = NaN; private dir = 0;
  private h1 = NaN; private l1 = NaN; private h2 = NaN; private l2 = NaN;
  private readonly start: number; private readonly inc: number; private readonly max: number;
  constructor(start: number, inc: number, max: number) { this.start = start; this.inc = inc; this.max = max; }
  step(h: number, l: number): number {
    if (!Number.isFinite(h) || !Number.isFinite(l)) return NaN;
    if (this.dir === 0) {
      this.sar = l; this.ep = h; this.af = this.start; this.dir = 1; // seed : sortie SANS accélération
    } else {
      let sar = this.sar + this.af * (this.ep - this.sar); // accélération (ordre natif littéral)
      if (this.dir === 1) {
        sar = Math.min(sar, this.l1);
        if (this.l2 === this.l2) sar = Math.min(sar, this.l2);
        if (sar > l) { this.dir = -1; sar = this.ep; this.ep = l; this.af = this.start; } // flip : sar = l'ANCIEN ep
        else if (h > this.ep) { this.ep = h; this.af = Math.min(this.af + this.inc, this.max); }
      } else {
        sar = Math.max(sar, this.h1);
        if (this.h2 === this.h2) sar = Math.max(sar, this.h2);
        if (sar < h) { this.dir = 1; sar = this.ep; this.ep = h; this.af = this.start; }
        else if (l < this.ep) { this.ep = l; this.af = Math.min(this.af + this.inc, this.max); }
      }
      this.sar = sar;
    }
    this.h2 = this.h1; this.l2 = this.l1; this.h1 = h; this.l1 = l;
    return this.sar;
  }
}

class KdjsStep implements Stepper {
  // lissage KDJ : y = (1−a)·y + a·x, a = 1/period, seed 50 (aucun warm-up) ; trou → carry conservé.
  private y = 50;
  private readonly a: number;
  constructor(period: number) { this.a = 1 / period; }
  step(x: number): number {
    if (!Number.isFinite(x)) return NaN;
    this.y = (1 - this.a) * this.y + this.a * x; // ordre byte ≡ interp/wasm/natif
    return this.y;
  }
}

class ChangeStep implements Stepper {
  private readonly ring: Float64Array; private pos = 0; private seen = 0;
  private readonly period: number;
  constructor(period: number) { this.ring = new Float64Array(period); this.period = period; }
  step(x: number): number {
    let out = NaN;
    if (this.seen >= this.period) {
      const b = this.ring[this.pos];
      if (Number.isFinite(x) && Number.isFinite(b)) out = x - b;
    }
    this.ring[this.pos] = x;
    this.pos = (this.pos + 1) % this.period;
    this.seen++;
    return out;
  }
}

class CumStep implements Stepper {
  private acc = 0;
  step(x: number): number { if (Number.isFinite(x)) this.acc += x; return this.acc; }
}

class ComposedMacd {
  private readonly ef: EmaStep; private readonly es: EmaStep; private readonly eg: EmaStep;
  constructor(fast: number, slow: number, sig: number) {
    this.ef = new EmaStep(fast); this.es = new EmaStep(slow); this.eg = new EmaStep(sig);
  }
  step(x: number): { macd: number; signal: number; hist: number } {
    // POLITIQUE f64 CANONIQUE (project_flux_precision_policy) : ligne/signal/hist en f64 PUR
    // (quantization au sink SEUL), comme ComposedBollinger — ≡ le batch, plus de fround d'étage.
    const a = this.ef.step(x), b = this.es.step(x);
    const line = a !== a || b !== b ? NaN : a - b;
    const sg = this.eg.step(line);
    const hist = line !== line || sg !== sg ? NaN : line - sg;
    return { macd: line, signal: sg, hist };
  }
}

class ComposedBollinger {
  // kernel FUSIONNÉ (O3, jumeau byte du wasm k_boll) : UN ring + accumulateurs JUMELÉS —
  // S plain (≡ ancien SlidingSum : middle = S/p) et c/Sd/Q shift-origin (≡ ancien
  // WindowScan-stdev), UNE cadence d'ancre (les deux anciennes déclenchaient aux mêmes
  // barres), UN compteur fini (les deux étaient toujours égaux). Chaque accumulateur garde
  // SA séquence f64 d'origine (chaînes indépendantes) ⇒ mêmes octets que la composition.
  private readonly ring: Ring;
  private readonly period: number; private readonly mult: number;
  private S = 0; private c = 0; private Sd = 0; private Q = 0; private fin = 0;
  private anchored = -1; private i = -1;
  constructor(len: number, mult: number) {
    this.period = len; this.mult = mult; this.ring = new Ring(len);
  }
  step(x: number): { upper: number; middle: number; lower: number } {
    this.i++;
    const ev = this.ring.full ? this.ring.oldest() : NaN;
    this.ring.push(x);
    if (this.i < this.period - 1) return { upper: NaN, middle: NaN, lower: NaN };
    if (this.anchored < 0 || this.i - this.anchored >= this.period) {
      // ré-ancrage fusionné : un scan chronologique, chaque chaîne dans son ordre
      this.S = 0; this.c = Number.isFinite(x) ? x : 0; this.Sd = 0; this.Q = 0; this.fin = 0;
      this.ring.each((v) => {
        if (Number.isFinite(v)) { this.S += v; const d = v - this.c; this.Sd += d; this.Q += d * d; this.fin++; }
      });
      this.anchored = this.i;
    } else {
      if (Number.isFinite(x)) { this.S += x; const d = x - this.c; this.Sd += d; this.Q += d * d; this.fin++; }
      if (Number.isFinite(ev)) { this.S -= ev; const d = ev - this.c; this.Sd -= d; this.Q -= d * d; this.fin--; }
    }
    if (this.fin < this.period) return { upper: NaN, middle: NaN, lower: NaN };
    const b = this.S / this.period;
    let vv = this.Q - (this.Sd * this.Sd) / this.period; if (vv < 0) vv = 0;
    const s = Math.sqrt(vv / this.period);
    // composition f64 PUR (le natif bollinger ne stage PAS — une boucle f64, store f32 final)
    return { upper: b + this.mult * s, middle: b, lower: b - this.mult * s };
  }
}

interface NodeState {
  stepper?: Stepper;
  macd?: ComposedMacd;
  boll?: ComposedBollinger;
  strend?: ComposedSupertrend;
  psar?: PsarStep;
  emad?: EmadaptiveStep;
  kvf?: KvfStep;
  fields?: Record<string, number>; // dernières sorties record, PAR NOM (robuste aux kernels futurs)
  ring?: Float64Array; // delay (chart : taille n ; gdelay : taille n+1, slots wasm)
  rpos?: number;
  seen?: number;
  prevA?: number; // cross / gcross
  prevB?: number;
  // ── @clock ──
  prevBS?: number; // clkgate : dernier début d'unité VALIDE
  aggCur?: number; // clkagg : agrégat de l'unité en cours
  aggOut?: number; // clkagg : agrégat de la dernière unité clôturée (tenu)
  aggOpened?: boolean; // clkagg : une unité a été ouverte
  gheld?: number; // gdelay/gcross/gkernel : valeur tenue entre commits
  // ── T5 scan/stateful ──
  scanPrev?: Float64Array; // état par champ (y[t−1])
  scanVals?: Float64Array; // scratch d'évaluation du corps (réutilisé)
  scanJ?: number; // gscan : compteur d'unités (0 = seed à la 1re clôture) ; scan : compteur de barres
}

export interface LiveEngine {
  advance(bar: Bar): void;
  /** valeur courante d'un nœud (dernière barre avancée). */
  value(id: number): number;
  /** colonnes accumulées par sink (mêmes octets que le batch — testé). */
  sinkColumns(): Array<{ s: string; label: string | null; columns: Float64Array[] }>;
  readonly bars: number;
}

/** collect : 'sinks' (défaut — O(1) hors colonnes de sinks), 'all' (debug/oracle §10.2.1),
 * 'none' (run pur, valeurs courantes seules — A13 strict). `collectFrom` (M5 §8) : les
 * colonnes n'accumulent qu'À PARTIR de cette barre — le jumeau interp du fenêtrage wasm
 * (warmup 0..a-1 sans matérialisation, fenêtre [a,b) collectée), l'état avance toujours. */
export function makeLive(dag: Dag, inputs?: ReadonlyMap<number, number>, collect: 'sinks' | 'all' | 'none' = 'sinks', nMax: number = N_MAX, collectFrom: number = 0): LiveEngine | { ok: false; error: string } {
  // item 3 panier (round 1 scellage — frère du finding A) : garde nMax non-fini, symétrique à
  // runDag/resolveDag/validateDagShape/badPeriod (`len > NaN` = false désarmerait badLen). Fini inchangé.
  nMax = Number.isFinite(nMax) ? nMax : N_MAX;
  // revue-gate #17 F5/F2 + R3 F-1 : ceinture STRUCTURELLE d'abord — présence + IDS DENSES +
  // ordre TOPOLOGIQUE strict des deps/paramDeps + sinks en graphe (miroir EXACT de
  // validateDagShape/batch). Le live ÉCRIT par node.id (`state[node.id]`, `cur[node.id]`,
  // `hist[node.id]`) et lit par position — un id forgé servait des VALEURS FAUSSES ok:true
  // (permutation, ou écriture OOB de typed-array silencieusement ignorée ⇒ colonnes de
  // zéros — prouvé R3). Avant F5 : avant-référence/self-cycle TOURNAIT sur valeurs STALES ;
  // paramDep hors-bornes jetait dans lengthInputIds (appelé ci-dessous, AVANT la ceinture
  // sémantique). Jamais atteint par un dag lowerToDag.
  if (!dag || !Array.isArray(dag.nodes) || !Array.isArray(dag.sinks)) {
    return { ok: false, error: 'structure racine malformée (live) — dag forgé' };
  }
  // R61-Z7 (audit pilote) : miroir compile/batch « options forgées » — un inputs sans get
  // callable faisait TypeError au premier knob ; rejet propre au setup.
  if (inputs !== undefined && typeof inputs?.get !== 'function') {
    return { ok: false, error: 'options forgées : inputs doit être une Map (get callable) (live)' };
  }
  for (let i = 0; i < dag.nodes.length; i++) {
    const nd = dag.nodes[i];
    if (!nd || nd.o == null || !Array.isArray(nd.deps) || !Array.isArray(nd.paramDeps)) {
      return { ok: false, error: `nœud ${i} structurellement malformé (live) — dag forgé` };
    }
    if (nd.id !== i) return { ok: false, error: `nodes[${i}].id = ${show(nd.id)} (ids denses exigés) (live) — dag forgé` };
    for (const d of nd.deps) {
      if (!Number.isInteger(d) || d < 0 || d >= i) return { ok: false, error: `dep ${show(d)} du nœud ${i} hors ordre topologique (live) — dag forgé` };
    }
    for (const d of nd.paramDeps) {
      if (!Number.isInteger(d) || d < 0 || d >= i) return { ok: false, error: `paramDep ${show(d)} du nœud ${i} hors ordre topologique (live) — dag forgé` };
    }
  }
  for (const k of dag.sinks) {
    if (!k || !Array.isArray(k.deps)) return { ok: false, error: 'sink structurellement malformé (live) — dag forgé' };
    for (const d of k.deps) {
      if (!Number.isInteger(d) || d < 0 || d >= dag.nodes.length) return { ok: false, error: `dep de sink ${show(d)} hors graphe (live) — dag forgé` };
    }
  }
  const nodes = dag.nodes;
  const state: NodeState[] = new Array(nodes.length);
  const cur = new Float64Array(nodes.length);
  // accumulation SÉLECTIVE (A13 : le live n'accumule pas O(barres×nœuds) par défaut)
  const wanted = new Set<number>();
  if (collect === 'all') for (const nd of nodes) wanted.add(nd.id);
  else if (collect === 'sinks') for (const k of dag.sinks) for (const d of k.deps) wanted.add(d);
  const hist: Array<number[] | null> = nodes.map((nd) => (wanted.has(nd.id) ? [] : null));

  const lenIds = lengthInputIds(dag); // P2.5 : inputs de LONGUEUR sans hi déclaré → borne implicite
  const inputVal = (id: number): number => {
    const node = nodes[id];
    if (node.o.op === 'const') return node.o.v;
    if (node.o.op === 'input') {
      const raw = inputs?.get(id);
      // R61-Z7 : miroir setParams/batch — valeur d'input non-number IGNORÉE (fallback def).
      const v = typeof raw === 'number' ? raw : node.o.def;
      // P2.5 : miroir EXACT d'interp/resolveDag — un knob de longueur non-borné se
      // comporte comme borné-déclaré à implicitLenHi(def) (lockstep trois moteurs).
      const hi = node.o.hi ?? (lenIds.has(id) ? implicitLenHi(node.o.def, node.o.lo) : undefined);
      if (node.o.lo !== undefined && v < node.o.lo) return node.o.lo;
      if (hi !== undefined && v > hi) return hi;
      return v;
    }
    return NaN;
  };
  const lenOf = (node: DagNode, i: number, dflt: number): number =>
    node.paramDeps[i] !== undefined ? inputVal(node.paramDeps[i]) : dflt;
  const badLen = (len: number): boolean => !Number.isInteger(len) || len <= 0 || len > nMax;

  for (const node of nodes) {
    const st: NodeState = {};
    if (node.o.op === 'record') {
      // un nœud record ne survit au DCE que si infer a émis une erreur (record en position scalaire) ⇒ jamais
      // atteint en prod. Rejet PROPRE (parité batch interp.ts / wasm.ts : jamais un silent-NaN via le default advance).
      return { ok: false, error: 'op record non interprété (live) — devrait être DCE (record hors déstructuration)' };
    }
    // R4-Z6/Z7 : ops INTERNES au lowering (placeholders de scan, décimal plan-const) — jamais
    // dans un dag rendu ; le `default` d'advance() les absorbait en NaN SILENCIEUX pendant que
    // batch/wasm/validate rejettent (mirror-break : la 4e voie manquait). Rejet PROPRE au setup.
    // Vue string : l'union DagOp n'admet pas scap/sprev top-level — la forge viole exactement ça.
    {
      const opn = (node.o as { op: string }).op;
      if (opn === 'scap' || opn === 'sprev' || opn === 'dec' || opn === 'sph') {
        return { ok: false, error: `op ${opn} non interprété (live) — interne lowering, dag forgé` };
      }
    }
    if (node.o.op === 'math' && !(node.o.fn in MATH1) && !MATH2_FNS.has(node.o.fn)) {
      // MT-SHOW purge r2-A (MED) : show(fn) — le 3e JUMEAU du math.fn non-routé. La purge r1
      // avait fermé le batch (interp:795) et laissé CELUI-CI (live) brut : makeLive porte sa
      // ceinture PROPRE (check inline AVANT opEnumErrorOf:735 qui échapperait) et shadowe le
      // check échappé ⇒ « parité tri-moteurs » du commentaire dag-validate.show était FAUSSE.
      return { ok: false, error: `math.${show(node.o.fn)} non routé det-math (étape 3)` };
    }
    // R3-Z7 : arité forgée — R2 ne l'avait que dans validateDagShape ; makeLive ACCEPTAIT en
    // silence (NaN) une forge d'arité que batch/émission REJETTENT. Miroir (parité tri-moteurs).
    { const ae = arityErrorOf(node.o, node.deps.length); if (ae !== null) return { ok: false, error: `${ae} (live) — dag forgé` }; }
    // revue-gate R2 F-A : slots REQUIS des paramDeps (source unique paramArityErrorOf — miroir
    // validateDagShape/batch ; avant, alma/hammingMa forgés vides faisaient rejeter live SEUL
    // pendant que batch/wasm tournaient sur des défauts inline : split tri-moteurs).
    { const pae = paramArityErrorOf(node.o, node.paramDeps.length); if (pae !== null) return { ok: false, error: `${pae} (live) — dag forgé` }; }
    // R4-Z7 : discriminant ROUTEUR forgé (bin.o '^' calculait `%` en silence). Source unique
    // opEnumErrorOf — miroir validateDagShape/batch.
    { const oe = opEnumErrorOf(node.o); if (oe !== null) return { ok: false, error: `${oe} (live) — dag forgé` }; }
    // revue-gate R2 F-B : KIND des paramDeps — miroir EXACT de validateDagShape/batch (avant,
    // un paramDep re-câblé sur un op ≠ const|input d'un param LIBRE servait des colonnes NaN
    // ok:true EN SILENCE — seule la jambe LONGUEUR badLen backstoppait).
    if (node.o.op === 'kernel' || node.o.op === 'gkernel') {
      for (const d of node.paramDeps) {
        const po = nodes[d]?.o;
        if (po != null && po.op !== 'const' && po.op !== 'input') return { ok: false, error: `paramDep du ${node.o.op} nœud ${node.id} n'est pas const|input (op « ${po.op} ») (live) — dag forgé` };
      }
    }
    // revue R2-Z7/R4-Z7/R5-Z7 + revue-gate R4 F-1 : forme d'un `proj` — SOURCE UNIQUE
    // projErrorOf (miroir EXACT de validateDagShape/batch, patron interp.ts). L'ancienne
    // logique INLINE exigeait `src.field === null` STRICT là où projErrorOf traite un
    // `field` OMIS (undefined, JSON-représentable) comme non-projeté : live SEUL rejetait
    // un dag que validate/batch/wasm acceptaient en servant des valeurs CORRECTES — le
    // risque de dérive consigné en O3 round 1, matérialisé. Historique des trous couverts
    // (dep sans champs, champ fantôme scan/kernel) : documenté sur la fabrique.
    if (node.o.op === 'proj') {
      const pe = projErrorOf(nodes[node.deps[0]]?.o, node.o.field);
      if (pe !== null) return { ok: false, error: `${pe} (live) — dag forgé` };
    }
    if (node.o.op === 'delay') {
      // item 3 panier (round 2 scellage — frère du finding A round 1) : l'anneau par-délai est
      // alloué à node.o.n SANS borne vs nMax (la garde makeLive round 1 réarmait badLen — PÉRIODES
      // de kernel — pas les DÉLAIS). Un dag forgé/serveur atteignant makeLive sans validateDagShape
      // (voie d'émission SEULE gardée) sur-alloue : close[200000000] sous nMax=NaN ≈ 1,6 Go, ou
      // close[50000] sous navigateur pendant que validateDagShape le rejette. Miroir EXACT de la
      // borne validateDagShape (`n<0 || n>nMax`) : rejet PROPRE (totalité préservée, pas de RangeError).
      if (!Number.isInteger(node.o.n) || node.o.n < 0 || node.o.n > nMax) return { ok: false, error: `délai ${show(node.o.n)} hors [0, ${nMax}] (live) — anneau non alloué` };
      st.ring = new Float64Array(node.o.n); st.rpos = 0; st.seen = 0;
    }
    // ceinture RD3 (miroir dag-validate/batch — parité tri-moteurs) : bornes DÉCLARÉES
    // forgées (lo > hi / non finies) → rejet PROPRE identique aux trois moteurs.
    // R56-Z7 (miroir tri-moteurs, cf. interp.ts) : TYPE de const.v et d'input.def — les
    // coercions du chemin d'éval (fill/clamp ToPrimitive) jetaient sur un objet forgé.
    if (node.o.op === 'const' && typeof node.o.v !== 'number') {
      return { ok: false, error: `const ${node.id} v non-numérique (${typeof node.o.v}) (live) — dag forgé` };
    }
    if (node.o.op === 'input') {
      const { lo, hi } = node.o;
      if (typeof node.o.def !== 'number') {
        return { ok: false, error: `input ${node.id} def non-numérique (${typeof node.o.def}) (live) — dag forgé` };
      }
      // libellés HARMONISÉS avec dag-validate (scellage U R1, OBS-1) : « non finie » ≠ « incohérentes »
      if ((lo !== undefined && !Number.isFinite(lo)) || (hi !== undefined && !Number.isFinite(hi))) {
        return { ok: false, error: `input ${node.id} borne déclarée non finie (lo ${show(lo)}, hi ${show(hi)}) (live) — dag forgé` };
      }
      if (lo !== undefined && hi !== undefined && lo > hi) {
        return { ok: false, error: `input ${node.id} bornes déclarées incohérentes (lo ${lo} > hi ${hi}) (live) — dag forgé` };
      }
    }
    if (node.o.op === 'cross') { st.prevA = NaN; st.prevB = NaN; }
    // ── @clock : états + ceintures MIROIR (dag-validate / batch — parité tri-moteurs) ──
    if (node.o.op === 'bstart' && (!Number.isFinite(node.o.step) || node.o.step <= 0 || typeof node.o.mon !== 'boolean')) {
      // R4-Z1 : `mon` couvert comme son voisin `step` (miroir dag-validate/batch).
      return { ok: false, error: `bstart step ${show(node.o.step)} / mon ${show(node.o.mon)} invalide (live) — dag forgé` };
    }
    if (node.o.op === 'clkgate') st.prevBS = NaN;
    if (node.o.op === 'clkagg' || node.o.op === 'clkaggfm') {
      if (!['first', 'max', 'min', 'last', 'sum'].includes(node.o.f)) {
        return { ok: false, error: `${node.o.op} f « ${show(node.o.f)} » inconnu (live) — dag forgé` };
      }
      st.aggCur = NaN; st.aggOut = NaN; st.aggOpened = false; // #8.3b : clkaggfm = même machine (aggOut écrit, jamais lu)
    }
    if (node.o.op === 'gdelay') {
      if (!Number.isInteger(node.o.n) || node.o.n < 0 || node.o.n > nMax) {
        return { ok: false, error: `gdelay ${show(node.o.n)} hors [0, ${nMax}] (live) — anneau non alloué` };
      }
      st.ring = new Float64Array(node.o.n + 1); st.seen = 0; st.gheld = NaN;
    }
    if (node.o.op === 'gcross') { st.prevA = NaN; st.prevB = NaN; st.gheld = NaN; }
    if (node.o.op === 'scan' || node.o.op === 'gscan') {
      // revue-gate R5 F-2 : FORME des fields AVANT le `.length` ci-dessous — un fields forgé
      // OMIS/non-array faisait JETER le setup (miroir 1re clause validate ; profond →
      // badScanBody, source unique batch/live).
      if (node.o.fields !== null && !Array.isArray(node.o.fields)) {
        return { ok: false, error: `${node.o.op} : fields malformés (live) — dag forgé` };
      }
      const nF = node.o.fields === null ? 1 : node.o.fields.length;
      const nCaps = node.deps.length - nF - (node.o.op === 'gscan' ? 1 : 0);
      const err = badScanBody(node.o, nCaps, 'live');
      if (err) return { ok: false, error: err };
      st.scanPrev = new Float64Array(nF).fill(NaN);
      st.scanVals = new Float64Array(node.o.body.nodes.length);
      st.scanJ = 0;
      if (node.o.fields) st.fields = {};
    }
    if (node.o.op === 'kernel' || node.o.op === 'gkernel') {
      if (node.o.op === 'gkernel') st.gheld = NaN;
      const id = node.o.id;
      if (id === 'macd') {
        const f = lenOf(node, 0, 12), s = lenOf(node, 1, 26), g = lenOf(node, 2, 9);
        if (badLen(f) || badLen(s) || badLen(g)) return { ok: false, error: 'macd : longueur invalide à l’instanciation' };
        st.macd = new ComposedMacd(f, s, g);
      } else if (id === 'bollinger') {
        const len = lenOf(node, 0, 20), mult = node.paramDeps.length > 1 ? lenOf(node, 1, 2) : 2;
        if (badLen(len)) return { ok: false, error: 'bollinger : longueur invalide à l’instanciation' };
        st.boll = new ComposedBollinger(len, mult);
      } else if (id === 'supertrend') {
        st.strend = new ComposedSupertrend(); // E1 : zéro param (période/mult dans la compo amont)
      } else if (id === 'psar') {
        // 3 scalaires FREE (start, inc, max — fractionnaires, jamais badLen) ; défauts natifs
        st.psar = new PsarStep(lenOf(node, 0, 0.02), lenOf(node, 1, 0.02), lenOf(node, 2, 0.2));
      } else if (id === 'emadaptive') {
        st.emad = new EmadaptiveStep(); // E1 : zéro param (α = 2ᵉ série)
      } else if (id === 'kvf') {
        st.kvf = new KvfStep(); // E1 : zéro param (3 séries)
      } else if (id === 'fisherv') {
        st.stepper = new FishervStep(); // zéro param (carry 0)
      } else if (id === 'streak') {
        st.stepper = new StreakStep(); // zéro param (prev NaN, run 0)
      } else if (id === 'iirhalf') {
        st.stepper = new IirhalfStep();
      } else if (id === 'cum') {
        st.stepper = new CumStep();
      } else {
        const len = lenOf(node, 0, NaN);
        if (badLen(len)) return { ok: false, error: `${id} : longueur invalide à l'instanciation (entier 0 < n ≤ ${nMax})` };
        st.stepper =
          id === 'ema' ? new EmaStep(len) :
          id === 'smma' ? new SmmaStep(len) :
          id === 'sma' ? new SlidingSum(len, true) :
          id === 'sum' ? new SlidingSum(len, false) :
          id === 'rsi' ? new RsiStep(len) :
          id === 'change' ? new ChangeStep(len) :
          id === 'wma' ? new WindowScan(len, 'wma') :
          id === 'cci' ? new WindowScan(len, 'cci') :
          id === 'stdev' ? new WindowScan(len, 'stdev') :
          id === 'highest' ? new ExtremaDeque(len, 'highest') :
          id === 'lowest' ? new ExtremaDeque(len, 'lowest') :
          id === 'aroonup' ? new ExtremaDeque(len, 'aroonup') :
          id === 'aroondown' ? new ExtremaDeque(len, 'aroondown') :
          id === 'kdjs' ? new KdjsStep(len) :
          id === 'mcginleyDynamic' ? new McginleyStep(len) :
          id === 'percentrank' ? new PercentrankStep(len) :
          id === 'stderr' ? new StderrStep(len) :
          id === 'alma' ? new WinwStep(len, almaWeights(len, lenOf(node, 1, 0.85), lenOf(node, 2, 6))) :
          id === 'hammingMa' ? new WinwStep(len, hammingWeights(len)) : undefined;
        if (!st.stepper) return { ok: false, error: `kernel ${id} non interprété (live)` };
      }
    }
    state[node.id] = st;
  }

  let bars = 0;
  const engine: LiveEngine = {
    get bars() { return bars; },
    advance(bar: Bar): void {
      // R62-Z7 : miroir EXACT de la garde de PRÉSENCE wasm-run (throw CONTRÔLÉ pinné) —
      // le live jetait TypeError brut sur null/undefined (la barrière R61 lit bar.time)
      // et FABRIQUAIT une barre na sur un primitif (42/'x') que wasm REJETTE : désaccord
      // des 2 moteurs sur la validité de la MÊME entrée. Même message que wasm-run.
      if (!bar || typeof bar !== 'object') throw new Error('advance : bar {time,open,high,low,close,volume} attendu');
      // R61-Z7 : miroir wasm-run advance — champs de barre method-hostiles coercés NaN à
      // l'ENTRÉE (une seule barrière, le case 'src' est l'unique consommateur) ; le chemin
      // légal (6 numbers) ne paie que les typeof, zéro allocation.
      if (typeof bar.time !== 'number' || typeof bar.open !== 'number' || typeof bar.high !== 'number'
        || typeof bar.low !== 'number' || typeof bar.close !== 'number' || typeof bar.volume !== 'number') {
        bar = { time: f64(bar.time), open: f64(bar.open), high: f64(bar.high), low: f64(bar.low), close: f64(bar.close), volume: f64(bar.volume), assets: bar.assets };
      }
      const i = bars;
      for (const node of nodes) {
        const st = state[node.id];
        const d = (k: number): number => cur[node.deps[k]];
        let v: number;
        switch (node.o.op) {
          case 'src': {
            const nm = node.o.name;
            if (nm.startsWith('asset:')) {
              const cut = nm.lastIndexOf(':');
              const ab = bar.assets?.[nm.slice(6, cut)];
              v = ab ? f64(ab[nm.slice(cut + 1) as keyof typeof ab] ?? NaN) : NaN; // R61-Z7 : champ d'actif method-hostile → NaN (miroir stageAssets wasm-run)
              break;
            }
            v = nm === 'close' ? bar.close : nm === 'open' ? bar.open : nm === 'high' ? bar.high
              : nm === 'low' ? bar.low : nm === 'volume' ? bar.volume : nm === 'time' ? bar.time
              : nm === 'bar.i' ? i
              : nm === 'hl2' ? (bar.high + bar.low) / 2
              : nm === 'hlc3' ? (bar.high + bar.low + bar.close) / 3
              : (bar.open + bar.high + bar.low + bar.close) / 4;
            break;
          }
          case 'const': v = node.o.v; break;
          case 'input': v = inputVal(node.id); break;
          case 'bin': {
            const x = d(0), y = d(1), o = node.o.o;
            v = o === '+' ? x + y : o === '-' ? x - y : o === '*' ? x * y : o === '/' ? x / y : x % y;
            break;
          }
          case 'neg': v = -d(0); break;
          case 'not': { const x = d(0); v = x !== x ? NaN : x === 0 ? 1 : 0; break; }
          case 'cmp': {
            const x = d(0), y = d(1), o = node.o.o;
            if (x !== x || y !== y) v = NaN;
            else v = (o === '<' ? x < y : o === '>' ? x > y : o === '<=' ? x <= y : o === '>=' ? x >= y : o === '==' ? x === y : x !== y) ? 1 : 0;
            break;
          }
          case 'cross': {
            const x = d(0), y = d(1), px = st.prevA as number, py = st.prevB as number;
            if (x !== x || y !== y || px !== px || py !== py) v = NaN;
            else v = (node.o.o === 'up' ? px <= py && x > y : px >= py && x < y) ? 1 : 0;
            st.prevA = x; st.prevB = y;
            break;
          }
          case 'logic': {
            const x = d(0), y = d(1), and = node.o.o === 'and';
            const tx = x !== x ? -1 : x !== 0 ? 1 : 0;
            const ty = y !== y ? -1 : y !== 0 ? 1 : 0;
            v = and
              ? (tx === 0 || ty === 0 ? 0 : tx === -1 || ty === -1 ? NaN : 1)
              : (tx === 1 || ty === 1 ? 1 : tx === -1 || ty === -1 ? NaN : 0);
            break;
          }
          case 'select': { const c = d(0); v = c !== c ? NaN : c !== 0 ? d(1) : d(2); break; }
          case 'nz': { const x = d(0); v = x === x ? x : d(1); break; }
          case 'delay': {
            const ring = st.ring as Float64Array, k = ring.length;
            // ceinture parité n=0 (post-scellage) : délai 0 = IDENTITÉ (lockstep batch interp:507
            // `i>=0 ? a[i-0]=a[i]`). Sans ce court-circuit, ring vide + `(pos+1)%0`=NaN ⇒ garbage,
            // là où batch rend l'entrée. n=0 est folded au lowering (dag:821 `if(n===0) return r`) —
            // INATTEIGNABLE légitimement ; durcissement sur dag forgé (validateDagShape accepte n=0).
            if (k === 0) { v = d(0); break; }
            const seen = st.seen as number, pos = st.rpos as number;
            v = seen >= k ? ring[pos] : NaN;
            ring[pos] = d(0);
            st.rpos = (pos + 1) % k;
            st.seen = seen + 1;
            break;
          }
          case 'math': {
            const fn = node.o.fn;
            if (fn === 'min' || fn === 'max') {
              const a = d(0), b = d(1);
              v = a !== a ? b : b !== b ? a : fn === 'min' ? (a < b ? a : b) : (a > b ? a : b);
            } else if (fn === 'pow' || fn === 'atan2') {
              const a = d(0), b = d(1);
              v = a !== a || b !== b ? NaN : (fn === 'pow' ? detPow(a, b) : detAtan2(a, b));
            } else {
              const a = d(0);
              v = a !== a ? NaN : MATH1[fn](a);
            }
            break;
          }
          case 'kernel': {
            const x = d(0);
            if (st.macd) { const r = st.macd.step(x); st.fields = r as unknown as Record<string, number>; v = r.macd; }
            else if (st.boll) { const r = st.boll.step(x); st.fields = r as unknown as Record<string, number>; v = r.middle; }
            else if (st.strend) { const r = st.strend.step(x, d(1), d(2)); st.fields = r as unknown as Record<string, number>; v = r.st; } // E1 : x = d(0)
            else if (st.psar) v = st.psar.step(x, d(1)); // E1 : x = d(0) = high, d(1) = low
            else if (st.emad) v = st.emad.step(x, d(1)); // E1 : x = d(0), alpha = d(1)
            else if (st.kvf) v = st.kvf.step(x, d(1), d(2)); // E1 : hlc, dm, vol
            else v = (st.stepper as Stepper).step(x);
            break;
          }
          case 'proj': {
            const f = state[node.deps[0]].fields;
            v = f ? (f[node.o.field] ?? NaN) : NaN; // par NOM — parité batch, robuste
            break;
          }
          // ── @clock (mêmes expressions f64 que batch/wasm — byte-lockstep) ──
          case 'bstart': v = clockBucketStart(d(0), node.o.step, node.o.mon); break;
          case 'clkgate': {
            const b = d(0), prev = st.prevBS as number;
            if (b !== b) v = 0;
            else if (prev !== prev) { st.prevBS = b; v = 0; }
            else if (b !== prev) { st.prevBS = b; v = 1; }
            else v = 0;
            break;
          }
          case 'clkagg': {
            const xi = d(1), f = node.o.f;
            if (d(0) === 1) { st.aggOut = st.aggCur; st.aggCur = xi; st.aggOpened = true; }
            else if (!st.aggOpened) { st.aggCur = xi; st.aggOpened = true; }
            else if (f === 'last') st.aggCur = xi;
            else if (f === 'sum') st.aggCur = (st.aggCur as number) + xi;
            else if (f === 'max') { if (xi > (st.aggCur as number)) st.aggCur = xi; }
            else if (f === 'min') { if (xi < (st.aggCur as number)) st.aggCur = xi; }
            v = st.aggOut as number;
            break;
          }
          case 'clkaggfm': {
            // #8.3b : MÊMES transitions que clkagg (aggOut committé, jamais lu) — la valeur
            // émise = aggCur POST-fold (bucket partiel courant, dès la 1re barre)
            const xi = d(1), f = node.o.f;
            if (d(0) === 1) { st.aggOut = st.aggCur; st.aggCur = xi; st.aggOpened = true; }
            else if (!st.aggOpened) { st.aggCur = xi; st.aggOpened = true; }
            else if (f === 'last') st.aggCur = xi;
            else if (f === 'sum') st.aggCur = (st.aggCur as number) + xi;
            else if (f === 'max') { if (xi > (st.aggCur as number)) st.aggCur = xi; }
            else if (f === 'min') { if (xi < (st.aggCur as number)) st.aggCur = xi; }
            v = st.aggCur as number;
            break;
          }
          case 'gdelay': {
            if (d(0) === 1) {
              const ring = st.ring as Float64Array, k = node.o.n, mSize = k + 1;
              const j = st.seen as number;
              st.gheld = j >= k ? ring[(j + 1) % mSize] : NaN;
              ring[j % mSize] = d(1);
              st.seen = j + 1;
            }
            v = st.gheld as number;
            break;
          }
          case 'gcross': {
            if (d(0) === 1) {
              const x = d(1), y = d(2), px = st.prevA as number, py = st.prevB as number;
              st.gheld = (x !== x || y !== y || px !== px || py !== py) ? NaN
                : (node.o.o === 'up' ? px <= py && x > y : px >= py && x < y) ? 1 : 0;
              st.prevA = x; st.prevB = y;
            }
            v = st.gheld as number;
            break;
          }
          case 'gkernel': {
            // stepper EXISTANT, steppé UNE fois par commit (le flux dense des unités) ;
            // valeur (et champs record) TENUS entre commits — na avant le premier.
            if (d(0) === 1) {
              const x = d(1);
              let nv: number;
              if (st.macd) { const r = st.macd.step(x); st.fields = r as unknown as Record<string, number>; nv = r.macd; }
              else if (st.boll) { const r = st.boll.step(x); st.fields = r as unknown as Record<string, number>; nv = r.middle; }
              else if (st.strend) { const r = st.strend.step(x, d(2), d(3)); st.fields = r as unknown as Record<string, number>; nv = r.st; }
              else if (st.psar) nv = st.psar.step(x, d(2));
              else if (st.emad) nv = st.emad.step(x, d(2));
              else if (st.kvf) nv = st.kvf.step(x, d(2), d(3));
              else nv = (st.stepper as Stepper).step(x);
              st.gheld = nv;
            }
            v = st.gheld as number;
            break;
          }
          case 'scan': {
            const nF = node.o.fields === null ? 1 : node.o.fields.length;
            const prev = st.scanPrev as Float64Array;
            if ((st.scanJ as number) === 0) for (let f = 0; f < nF; f++) prev[f] = d(f); // prev initial = seed (Pine-var)
            evalScanBody(node.o.body, prev, (k) => d(nF + k), st.scanVals as Float64Array);
            for (let f = 0; f < nF; f++) prev[f] = (st.scanVals as Float64Array)[node.o.body.roots[f]];
            st.scanJ = (st.scanJ as number) + 1;
            if (node.o.fields) node.o.fields.forEach((f, k) => { (st.fields as Record<string, number>)[f] = canon(prev[k]); });
            v = prev[0];
            break;
          }
          case 'gscan': {
            const nF = node.o.fields === null ? 1 : node.o.fields.length;
            const prev = st.scanPrev as Float64Array;
            if (d(0) === 1) {
              if ((st.scanJ as number) === 0) for (let f = 0; f < nF; f++) prev[f] = d(1 + f); // seed = prev initial
              evalScanBody(node.o.body, prev, (k) => d(1 + nF + k), st.scanVals as Float64Array);
              for (let f = 0; f < nF; f++) prev[f] = (st.scanVals as Float64Array)[node.o.body.roots[f]];
              st.scanJ = (st.scanJ as number) + 1;
              if (node.o.fields) node.o.fields.forEach((f, k) => { (st.fields as Record<string, number>)[f] = canon(prev[k]); });
            }
            v = (st.scanJ as number) > 0 ? prev[0] : NaN;
            break;
          }
          default: v = NaN;
        }
        const cv = canon(v);
        cur[node.id] = cv;
        if (bars >= collectFrom) hist[node.id]?.push(cv); // M5 : warmup = pas d'accumulation
      }
      bars++;
    },
    // R62-Z7 : miroir current() wasm (durci R59) — un id forgé toString-jetant coerçait à
    // `cur[id]` (ToPropertyKey → throw NON CONTRÔLÉ) ; un id hors-borne/fractionnaire
    // rendait `undefined` (le type déclaré ment). Contrat identique : index invalide → NaN.
    value(id: number): number { if (!Number.isInteger(id)) return NaN; const v = cur[id]; return v === undefined ? NaN : v; },
    sinkColumns() {
      return dag.sinks.map((k) => ({
        s: k.s,
        label: k.label,
        columns: k.deps.map((dep) => {
          const h = hist[dep];
          if (!h) return new Float64Array(0); // collect:'none' — pas de colonnes
          const col = new Float64Array(h.length);
          for (let j = 0; j < col.length; j++) col[j] = canon(h[j]);
          return col;
        }),
      }));
    },
  };
  return engine;
}
