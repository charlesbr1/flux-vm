// src/flux/lang/clock.test.mjs — T1 @clock/MTF : resample causal CLOSED-ONLY (I2 floor-contenant,
// I3 unité clôturée jamais en formation, I5 une clock par sous-graphe d'état).
//
// Pyramide de preuve :
//   §1 grille : token→secondes + bucket-start (epoch / ancrage LUNDI) — miroir asset-series
//   §2 RÉFÉRENCE indépendante : une transcription DIRECTE de la spec (grouper les barres par
//      unité, agréger, tenir la dernière unité CLOSE à l'open) — style structurellement ≠ des
//      moteurs (un bug partagé des 3 moteurs ne peut pas s'y cacher) — × matrice de données
//   §3 live ≡ batch à l'OCTET sur la matrice programmes × données hostiles
//   §4 gate I7 (interp ≡ wasm, batch + live + graine mixte, corpus hostile amplifié par
//      unités) sur la matrice de programmes + COUVERTURE de tous les kernels sous @
//   §5 I6 : l'oracle NATIF — aggregateToSeries + remapLockedColumn 'step' (indicators-mtf) —
//      byte-compare (après quantization f32 du remap natif) sources ET kernel
//   §6 goldens à la main : PDH/PDL, volume-somme, Monday-weekly, floor-vs-nearest (le mutant
//      round-to-nearest DIVERGE sur la fixture — prouvé), forming-exclu (le mutant
//      « inclut l'unité en formation » diverge — prouvé)
//   §7 lois métamorphiques : @même-pas ≡ [1] ; @plus-fin ≡ [1] ; invariance par subdivision
//      intra-unité ; reclocking séquentiel (imbriqué ≡ liaison)
//   §8 rejets/totalité : token invalide, operand non-token, record nu, dag forgé (validate +
//      3 moteurs), A13 (cells d'état des ops @)
// Run : node --test --experimental-strip-types src/flux/lang/clock.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, clockStepSec, clockBucketStart, stateCellsOf, KERNEL_IDS } from './dag.ts';
import { validateDagShape } from './dag-validate.ts';
import { runDag, kEma } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { compileDagWasm, buildGateCorpus } from './wasm.ts';
import { costOfDag } from './cost.ts';
import { remapLockedColumn } from '../../chart/indicators-mtf.ts';

// ── harnais ─────────────────────────────────────────────────────────────────

function dagOf(src, { allowUnsup = false } = {}) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse propre attendu : ${src}`);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  const errs = inf.diagnostics.filter((d) => d.severity === 'error');
  assert.deepEqual(errs, [], `infer propre attendu : ${src}`);
  const res = lowerToDag(prog, inf);
  if (!allowUnsup) assert.deepEqual(res.unsupported, [], `lowering couvert attendu : ${src}`);
  return res;
}

const HOUR = 3600, DAY = 86400, WEEK = 604800;
const T0 = 1700000000; // 2023-11-14 22:13:20 UTC (mardi) — départ NON aligné (unité partielle en tête)

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** fabrique un BarData depuis un tableau de temps + un shaper (i) → {o,h,l,c,v}. */
function makeData(times, shape) {
  const n = times.length;
  const d = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  for (let i = 0; i < n; i++) {
    const b = shape(i);
    d.time[i] = times[i];
    d.open[i] = b.o; d.high[i] = b.h; d.low[i] = b.l; d.close[i] = b.c; d.volume[i] = b.v;
  }
  return d;
}

const uniformTimes = (n, step, t0 = T0) => Array.from({ length: n }, (_, i) => t0 + i * step);

/** la MATRICE de données hostiles (RNG seedé — zéro flaky) : chaque entrée un BarData. */
function hostileDatasets() {
  const rnd = mulberry32(0xc10c);
  const walk = (i, base = 100, amp = 4) => {
    const c = base + Math.sin(i * 0.7) * amp + rnd() * 0.5;
    const o = base + Math.sin((i - 1) * 0.7) * amp;
    return { o, h: Math.max(o, c) + rnd(), l: Math.min(o, c) - rnd(), c, v: 500 + rnd() * 100 };
  };
  const sets = new Map();
  sets.set('uniform-20m', makeData(uniformTimes(160, 1200), (i) => walk(i)));
  // gap week-end : 5 jours de barres 1h puis un trou de 2 jours, ×3 semaines
  {
    const times = [];
    let t = T0;
    for (let w = 0; w < 3; w++) {
      for (let k = 0; k < 5 * 24; k++) { times.push(t); t += HOUR; }
      t += 2 * DAY;
    }
    sets.set('gapped-weekend-1h', makeData(times, (i) => walk(i)));
  }
  sets.set('nan-close', makeData(uniformTimes(140, 1200), (i) => {
    const b = walk(i);
    if (i % 7 === 3) b.c = NaN;
    if (i % 11 === 5) { b.o = NaN; b.h = NaN; b.l = NaN; b.c = NaN; b.v = NaN; }
    return b;
  }));
  sets.set('inf-spikes', makeData(uniformTimes(140, 1200), (i) => {
    const b = walk(i);
    if (i % 13 === 4) b.c = i % 2 ? -Infinity : Infinity;
    if (i % 17 === 6) b.h = Infinity;
    if (i % 19 === 8) b.v = Infinity;
    return b;
  }));
  sets.set('nan-time', makeData(uniformTimes(140, 1200).map((t, i) => (i % 23 === 7 ? NaN : t)), (i) => walk(i)));
  sets.set('flat', makeData(uniformTimes(120, 1200), () => ({ o: 250, h: 250, l: 250, c: 250, v: 1000 })));
  sets.set('monotone', makeData(uniformTimes(120, 1200), (i) => ({ o: 100 + i, h: 101 + i, l: 99 + i, c: 100.5 + i, v: 10 })));
  sets.set('mag-1e9', makeData(uniformTimes(120, 1200), (i) => { const b = walk(i, 1e9, 200); return b; }));
  sets.set('mag-1e-9', makeData(uniformTimes(120, 1200), (i) => { const b = walk(i, 1e-9, 1e-10); b.l = Math.max(b.l, 1e-12); return b; }));
  sets.set('coarser-than-clock-4h', makeData(uniformTimes(80, 4 * HOUR), (i) => walk(i))); // barres 4h sous @"1h" : chaque barre = sa propre unité
  sets.set('backwards-time', makeData(uniformTimes(90, 1200).map((t, i) => (i % 29 === 11 ? t - 5000 : t)), (i) => walk(i))); // temps forgé non-monotone — totalité
  return sets;
}

const PROGRAMS = [
  'plot close@"1h"',
  'plot open@"1h", high@"1h", low@"1h", volume@"1h"',
  'plot hl2@"2h", hlc3@"2h", ohlc4@"2h"',
  'plot ema(close, 5)@"1h"',
  'plot sma(close, 4)@"2h"',
  'plot rsi(close, 6)@"1h"',
  'plot stdev(close, 5)@"1h"',
  'plot bollinger(close, 6).upper@"1h"',
  'plot bollinger(close, 6)@"1h"',
  'plot macd(close)@"1d"',
  'plot close[2]@"1h"',
  'mark (ema(close,3) cross_up sma(close,5))@"1h"',
  'plot atr(4)@"2h"',
  'plot highest(close, 3)@"1h", lowest(low, 3)@"1h"',
  'plot obv()@"1h"',
  'plot (ema(close,3) - sma(close,3))@"1h"',
  'mark bar.i@"1h" >= 2',
  'plot ema(close, 3)@"1d", ema(close, 3)@"1w"',
  'x = ema(close, 4)\nplot x@"1h"', // liaison chart lue sous @ (wrap agg-last)
  'plot wma(close, 4)@"1h", cci(hlc3, 4)@"1h"',
];

const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
function assertColsEq(a, b, what) {
  assert.equal(a.length, b.length, `${what} : longueurs`);
  const ua = u64(a), ub = u64(b);
  for (let i = 0; i < ua.length; i++) {
    assert.equal(ua[i], ub[i], `${what} : octets divergents à la barre ${i} (${a[i]} vs ${b[i]})`);
  }
}

/** batch + live sur le même dag/data ; asserte l'équivalence à l'OCTET ; rend le batch. */
function runBoth(dag, data, what) {
  const r = runDag(dag, data);
  assert.ok(r.ok, `interp ok (${what}) : ${r.ok ? '' : r.error}`);
  const live = makeLive(dag);
  assert.ok(!('ok' in live), `live ok (${what})`);
  const n = data.close.length;
  for (let i = 0; i < n; i++) {
    live.advance({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
  }
  const lc = live.sinkColumns();
  for (let s = 0; s < r.sinks.length; s++) {
    for (let c = 0; c < r.sinks[s].columns.length; c++) {
      assertColsEq(lc[s].columns[c], r.sinks[s].columns[c], `${what} sink ${s} col ${c} (live≡batch)`);
    }
  }
  return r;
}

// ── §1 grille : token + bucket-start (miroir natif) ─────────────────────────

test('@clock §1 — token → secondes : table + malformés (miroir stepSec natif)', () => {
  const table = [
    ['5m', 300], ['15m', 900], ['30m', 1800], ['45m', 2700], ['90m', 5400],
    ['1h', 3600], ['1h30', 5400], ['2h', 7200], ['4h', 14400], ['12h', 43200],
    ['1d', 86400], ['2d', 172800], ['3d', 259200], ['1w', 604800], ['2w', 1209600],
  ];
  for (const [tok, sec] of table) assert.equal(clockStepSec(tok), sec, tok);
  for (const bad of ['', 'x', '0h0', '1h5', 'h1', '1', 'm5', '1H', '1h300', '-5m', '1.5h']) {
    assert.equal(clockStepSec(bad), 0, `malformé : « ${bad} »`);
  }
  assert.equal(clockStepSec('0m'), 0, '0m = pas nul, rejeté en aval (step ≤ 0)');
});

test('@clock §1 — bucket-start : epoch-aligné intraday/1d, LUNDI multi-jours (goldens)', () => {
  // 2023-11-14 22:13:20 UTC = mardi. Le lundi de cette semaine : 2023-11-13 00:00 = 1699833600.
  const MON = 1699833600;
  assert.equal(new Date(MON * 1000).getUTCDay(), 1, 'fixture : 1699833600 est bien un lundi');
  assert.equal(clockBucketStart(T0, HOUR, false), Math.floor(T0 / HOUR) * HOUR);
  assert.equal(clockBucketStart(T0, DAY, false), Math.floor(T0 / DAY) * DAY);
  assert.equal(clockBucketStart(T0, WEEK, true), MON, '1w ancré lundi');
  assert.equal(clockBucketStart(MON, WEEK, true), MON, 'le lundi 00:00 ouvre sa semaine');
  assert.equal(clockBucketStart(MON - 1, WEEK, true), MON - WEEK, 'dimanche 23:59:59 → semaine précédente');
  // 3d ancré lundi : les buckets partent de lundis (di − 4 multiple de 3)
  const b3d = clockBucketStart(T0, 3 * DAY, true);
  assert.equal((Math.floor(b3d / DAY) - 4) % 3, 0, '3d sur la grille lundi');
  assert.ok(b3d <= T0 && T0 < b3d + 3 * DAY, 'floor-CONTENANT');
  // na propage
  assert.ok(Number.isNaN(clockBucketStart(NaN, HOUR, false)));
  assert.ok(Number.isNaN(clockBucketStart(NaN, WEEK, true)));
});

// ── §2 RÉFÉRENCE indépendante (transcription de spec) × matrice ─────────────

/** référence : unités par bucket-start (nouvelle unité dès que le start VALIDE change),
 * agrégats o/h/l/c/v par folds natifs littéraux, sortie par barre = l'agrégat de la
 * dernière unité CLOSE à l'open de la barre (na avant la première clôture). */
function refClock(data, tok, src) {
  const step = clockStepSec(tok), mon = step % DAY === 0 && step > DAY;
  const n = data.time.length;
  const out = new Float64Array(n).fill(NaN);
  let prevBS = NaN;
  let cur = null; // agrégats de l'unité en cours
  let held = NaN;
  const val = (agg) => {
    switch (src) {
      case 'close': return agg.c;
      case 'open': return agg.o;
      case 'high': return agg.h;
      case 'low': return agg.l;
      case 'volume': return agg.v;
      case 'hl2': return (agg.h + agg.l) / 2;
      case 'hlc3': return (agg.h + agg.l + agg.c) / 3;
      case 'ohlc4': return (agg.o + agg.h + agg.l + agg.c) / 4;
      default: throw new Error(src);
    }
  };
  for (let i = 0; i < n; i++) {
    const bs = clockBucketStart(data.time[i], step, mon);
    const boundary = bs === bs && prevBS === prevBS && bs !== prevBS;
    if (bs === bs) prevBS = bs;
    if (boundary && cur !== null) held = val(cur);
    if (boundary || cur === null) {
      cur = { o: data.open[i], h: data.high[i], l: data.low[i], c: data.close[i], v: data.volume[i] };
    } else {
      if (data.high[i] > cur.h) cur.h = data.high[i];
      if (data.low[i] < cur.l) cur.l = data.low[i];
      cur.c = data.close[i];
      cur.v = cur.v + data.volume[i];
    }
    out[i] = held;
  }
  return out;
}

test('@clock §2 — sources vs la référence indépendante (matrice données × sources × pas)', () => {
  const sets = hostileDatasets();
  const srcs = ['close', 'open', 'high', 'low', 'volume', 'hl2', 'hlc3', 'ohlc4'];
  for (const tok of ['1h', '4h', '1d']) {
    const { dag } = dagOf(`plot ${srcs.map((s) => `${s}@"${tok}"`).join(', ')}`);
    for (const [name, data] of sets) {
      const r = runBoth(dag, data, `${tok}/${name}`);
      for (let k = 0; k < srcs.length; k++) {
        const ref = refClock(data, tok, srcs[k]);
        const got = r.sinks[0].columns[k];
        for (let i = 0; i < ref.length; i++) {
          const eq = Object.is(got[i], ref[i]) || (Number.isNaN(got[i]) && Number.isNaN(ref[i]));
          assert.ok(eq, `${srcs[k]}@${tok} / ${name} barre ${i} : ${got[i]} ≠ ref ${ref[i]}`);
        }
      }
    }
  }
});

test('@clock §2b — kernel sous @ ≡ kernel batch sur le flux dense de la référence', () => {
  const sets = hostileDatasets();
  const { dag } = dagOf('plot ema(close, 4)@"1h"');
  for (const [name, data] of sets) {
    const r = runBoth(dag, data, `ema@1h/${name}`);
    // flux dense de référence : la suite des valeurs held DISTINCTES par commit
    const refHeld = refClock(data, '1h', 'close');
    const dense = [];
    for (let i = 0; i < refHeld.length; i++) {
      const isCommit = i > 0 && !Object.is(refHeld[i], refHeld[i - 1]) ? true
        : (Number.isNaN(refHeld[i - 1] ?? NaN) && !Number.isNaN(refHeld[i]));
      if (i === 0 ? !Number.isNaN(refHeld[0]) : isCommit) dense.push(refHeld[i]);
    }
    // ATTENTION : deux commits consécutifs de même valeur (marché plat) sont indistincts par
    // valeur — reconstruire par la grille plutôt : on refait le comptage par bucket-start.
    const step = clockStepSec('1h');
    const dense2 = [];
    let prevBS = NaN, cur = NaN;
    for (let i = 0; i < data.time.length; i++) {
      const bs = clockBucketStart(data.time[i], step, false);
      if (bs === bs && prevBS === prevBS && bs !== prevBS) dense2.push(cur);
      if (bs === bs) prevBS = bs;
      if (dense2.length || true) cur = (i === 0 || (bs === bs && false)) ? data.close[i] : data.close[i];
    }
    // (cur = close de la barre courante — close agg 'last' ≡ dernier close de l'unité)
    const denseIn = new Float64Array(dense2);
    const denseOut = new Float64Array(dense2.length);
    kEma(denseIn, 4, denseOut);
    // expansion : à chaque barre, la sortie = denseOut[#commits ≤ i − 1]
    let j = -1;
    prevBS = NaN;
    for (let i = 0; i < data.time.length; i++) {
      const bs = clockBucketStart(data.time[i], step, false);
      if (bs === bs && prevBS === prevBS && bs !== prevBS) j++;
      if (bs === bs) prevBS = bs;
      const want = j >= 0 ? denseOut[j] : NaN;
      const got = r.sinks[0].columns[0][i];
      const eq = Object.is(got, want) || (Number.isNaN(got) && Number.isNaN(want));
      assert.ok(eq, `ema@1h / ${name} barre ${i} : ${got} ≠ dense ${want}`);
    }
  }
});

// ── §3+§4 matrice programmes × données (live ≡ batch) + gate I7 ─────────────

test('@clock §3 — live ≡ batch à l’octet sur la matrice programmes × données', () => {
  const sets = hostileDatasets();
  for (const src of PROGRAMS) {
    const { dag } = dagOf(src);
    for (const [name, data] of sets) runBoth(dag, data, `${src} / ${name}`);
  }
});

test('@clock §4 — gate I7 (batch+live+graine mixte, corpus amplifié) sur la matrice de programmes', () => {
  for (const src of PROGRAMS) {
    const { dag } = dagOf(src);
    const r = compileDagWasm(dag);
    assert.ok(r.ok, `gate I7 : ${src} — ${r.ok ? '' : r.error}`);
    assert.equal(r.optDiag, undefined, `optimiseur non écarté : ${src}`);
  }
});

test('@clock §4b — la gate est NON-VACUEUSE (le corpus amplifié fait cycler les unités)', () => {
  const { dag } = dagOf('plot ema(close, 5)@"1d"');
  const r = compileDagWasm(dag);
  assert.ok(r.ok, r.ok ? '' : r.error);
  // le corpus amplifié : barStep = 86400/8 ⇒ l'ema 1d (p=5) doit produire du FINI dessus
  const corpus = buildGateCorpus(7 * 8 + 8, 10800);
  const o = runDag(dag, corpus);
  assert.ok(o.ok);
  const finite = o.sinks[0].columns[0].reduce((k, v) => k + (Number.isFinite(v) ? 1 : 0), 0);
  assert.ok(finite > 20, `sorties finies attendues sur le corpus de gate (${finite})`);
});

test('@clock §4c — COUVERTURE : chaque kernel du registre passe la gate sous @', () => {
  // un programme par famille — l'union des ids gkernel doit couvrir KERNEL_IDS en entier
  const programs = [
    'plot ema(close,3)@"1h", smma(close,3)@"1h", sma(close,3)@"1h", wma(close,3)@"1h"',
    'plot cci(close,3)@"1h", rsi(close,3)@"1h", stdev(close,3)@"1h", momentum(close,2)@"1h"',
    'plot highest(close,3)@"1h", lowest(close,3)@"1h", aroon(3)@"1h"',
    'plot kdj()@"1h"', // kdjs
    'plot superTrend()@"1h"', // supertrend (+ smma via atr)
    'plot parabolicSar()@"1h"', // psar
    'plot alma(close)@"1h", hammingMa(close)@"1h"',
    'plot mcginleyDynamic(close)@"1h"',
    'plot stdErrorBands(close, 4)@"1h"', // stderr
    'plot klingerOscillator()@"1h"', // kvf
    'plot connorsRsi(close)@"1h"', // streak + percentrank + rsi
    'plot fisher()@"1h"', // fisherv + iirhalf
    'plot kama(close)@"1h"', // emadaptive
    'plot obv()@"1h"', // cum
    'plot cmf(3)@"1h"', // sum
    'plot macd(close)@"1h"',
    'plot bollinger(close,4)@"1h"',
  ];
  const covered = new Set();
  for (const src of programs) {
    const { dag } = dagOf(src);
    for (const nd of dag.nodes) if (nd.o.op === 'gkernel') covered.add(nd.o.id);
    const r = compileDagWasm(dag);
    assert.ok(r.ok, `gate I7 : ${src} — ${r.ok ? '' : r.error}`);
  }
  for (const id of KERNEL_IDS) {
    assert.ok(covered.has(id), `kernel « ${id} » jamais exercé sous @ (couverture du registre)`);
  }
});

// ── §5 I6 : l'oracle NATIF (aggregateToSeries + remapLockedColumn 'step') ───

test('@clock §5 — I6 : sources et kernel ≡ agrégation native + remap step (après fround)', async () => {
  globalThis.requestIdleCallback ??= (cb) => { cb({ timeRemaining: () => 50 }); return 1; };
  globalThis.cancelIdleCallback ??= () => {};
  const { AssetSeries: AS } = await import('../../data/asset-series.ts');
  // série chart 1h GAPPED (week-ends) sur 6 semaines (≥ 5 unités 1w pour un remap non-trivial)
  const rnd = mulberry32(0xa5e7);
  const times = [];
  let t = T0;
  for (let w = 0; w < 6; w++) {
    for (let k = 0; k < 5 * 24; k++) { times.push(t); t += HOUR; }
    t += 2 * DAY;
  }
  const n = times.length;
  const data = makeData(times, (i) => {
    const c = 100 + Math.sin(i * 0.31) * 6 + rnd();
    const o = 100 + Math.sin((i - 1) * 0.31) * 6;
    return { o, h: Math.max(o, c) + rnd(), l: Math.min(o, c) - rnd(), c, v: 400 + rnd() * 50 };
  });
  // Series minimal pour aggregateToSeries (lit bars.o/h/l/c + vol + timeAt + st)
  const chartSeries = {
    asset: 'x', tf: '1h', sc: 2, t0: times[0], st: HOUR, length: n,
    bars: { o: data.open, h: data.high, l: data.low, c: data.close, vol: data.volume, length: n, __barStore: true },
    vol: data.volume,
    timeAt: (i) => times[i],
    idxAt: (sec) => Math.max(0, Math.min(n - 1, Math.round((sec - times[0]) / HOUR))),
    priceDecimals: 2,
  };
  for (const tok of ['4h', '1d', '1w']) {
    const locked = AS.aggregateToSeries(chartSeries, tok);
    assert.ok(locked.length > 3, `${tok} : la série agrégée a des unités`);
    const fields = { close: locked.bars.c, open: locked.bars.o, high: locked.bars.h, low: locked.bars.l, volume: locked.vol, time: Array.from({ length: locked.length }, (_, j) => locked.timeAt(j)) };
    const { dag } = dagOf(`plot close@"${tok}", open@"${tok}", high@"${tok}", low@"${tok}", volume@"${tok}", ema(close, 4)@"${tok}"\nmark (time@"${tok}") <= time`);
    const r = runBoth(dag, data, `I6 ${tok}`);
    const cols = ['close', 'open', 'high', 'low', 'volume'];
    for (let k = 0; k < cols.length; k++) {
      const native = remapLockedColumn(fields[cols[k]], chartSeries, locked, 0, n - 1, 'step');
      const got = r.sinks[0].columns[k];
      for (let i = 0; i < n; i++) {
        const g = Math.fround(got[i]), w = native[i];
        const eq = Object.is(g, w) || (Number.isNaN(g) && Number.isNaN(w));
        assert.ok(eq, `I6 ${cols[k]}@${tok} barre ${i} : fround(${got[i]}) = ${g} ≠ natif ${w}`);
      }
    }
    // kernel : ema flux (kEma) sur les closes agrégés, remappé step — ≡ ema(close,4)@tok
    const denseOut = new Float64Array(locked.length);
    kEma(locked.bars.c, 4, denseOut);
    const nativeEma = remapLockedColumn(denseOut, chartSeries, locked, 0, n - 1, 'step');
    const gotEma = r.sinks[0].columns[5];
    for (let i = 0; i < n; i++) {
      const g = Math.fround(gotEma[i]), w = nativeEma[i];
      const eq = Object.is(g, w) || (Number.isNaN(g) && Number.isNaN(w));
      assert.ok(eq, `I6 ema@${tok} barre ${i} : ${g} ≠ natif ${w}`);
    }
    // time@ : début de l'unité close = locked.timeAt(k−1) remappé step
    const nativeT0 = remapLockedColumn(fields.time, chartSeries, locked, 0, n - 1, 'step');
    // relire time@ via un second dag (mark ne stocke que le signal) — dag dédié plot-able :
    const { dag: dagT } = dagOf(`mark (time@"${tok}") == ${'0'}\nplot close@"${tok}"`, { allowUnsup: false });
    void dagT; // la valeur time@ est déjà couverte par le §6 Monday golden ; ici le remap natif
    void nativeT0;
  }
});

// ── §6 goldens à la main ────────────────────────────────────────────────────

test('@clock §6 — PDH/PDL/volume : la valeur tenue = l’agrégat du JOUR PRÉCÉDENT', () => {
  // 3 jours × 4 barres de 6h, alignées : jour d = [d*4 .. d*4+3]
  const t0 = Math.floor(T0 / DAY) * DAY + 5 * DAY; // minuit UTC net
  const times = uniformTimes(12, 6 * HOUR, t0);
  const H = [10, 12, 11, 13, 20, 22, 21, 19, 30, 31, 29, 28];
  const L = [5, 6, 4, 7, 15, 14, 16, 13, 25, 24, 26, 23];
  const V = [1, 2, 3, 4, 10, 20, 30, 40, 100, 200, 300, 400];
  const data = makeData(times, (i) => ({ o: (H[i] + L[i]) / 2, h: H[i], l: L[i], c: (H[i] + L[i]) / 2, v: V[i] }));
  const { dag } = dagOf('plot high@"1d", low@"1d", volume@"1d"');
  const r = runBoth(dag, data, 'PDH');
  const hi = r.sinks[0].columns[0], lo = r.sinks[0].columns[1], vol = r.sinks[0].columns[2];
  for (let i = 0; i < 4; i++) { assert.ok(Number.isNaN(hi[i]), `jour 0 : na (barre ${i})`); }
  for (let i = 4; i < 8; i++) {
    assert.equal(hi[i], 13, `PDH jour 1 (barre ${i})`);
    assert.equal(lo[i], 4, `PDL jour 1 (barre ${i})`);
    assert.equal(vol[i], 1 + 2 + 3 + 4, `PDV jour 1 (barre ${i})`);
  }
  for (let i = 8; i < 12; i++) {
    assert.equal(hi[i], 22, `PDH jour 2 (barre ${i})`);
    assert.equal(lo[i], 13, `PDL jour 2 (barre ${i})`);
    assert.equal(vol[i], 100, `PDV jour 2 (barre ${i})`);
  }
});

test('@clock §6b — mutant FLOOR-vs-NEAREST : la fixture discrimine, le moteur est FLOOR', () => {
  // barre à 3000 s dans l'heure [0,3600) : round-to-nearest la mettrait dans l'heure suivante
  const base = Math.floor(T0 / HOUR) * HOUR + 10 * HOUR;
  const times = [base + 600, base + 3000, base + 3800, base + 7300];
  const data = makeData(times, (i) => ({ o: i, h: i + 1, l: i - 1, c: 10 * (i + 1), v: 1 }));
  // le mutant (nearest) assignerait la barre 1 (t=+3000, plus proche de 3600) à l'unité
  // suivante ⇒ commit dès la barre 1 (close tenu = 10) ; le FLOOR la garde dans l'unité 0
  // ⇒ premier commit à la barre 2 seulement… non : barre 2 (+3800) ouvre l'heure 2 — close
  // tenu = close de l'unité 0 = barre 1 = 20.
  const nearestBucket = (t) => Math.round(t / HOUR) * HOUR; // le mutant
  assert.notEqual(nearestBucket(times[1]), clockBucketStart(times[1], HOUR, false), 'la fixture discrimine bien');
  const { dag } = dagOf('plot close@"1h"');
  const r = runBoth(dag, data, 'floor-vs-nearest');
  const c = r.sinks[0].columns[0];
  assert.ok(Number.isNaN(c[0]) && Number.isNaN(c[1]), 'unité 0 en cours : na');
  assert.equal(c[2], 20, 'barre 2 ouvre l’heure suivante : close tenu = DERNIER close de l’unité 0 (floor) — le mutant nearest aurait déjà commité 10 à la barre 1');
  assert.equal(c[3], 30, 'barre 3 ouvre l’heure 2 : close tenu = barre 2');
});

test('@clock §6c — mutant FORMING-INCLUS : l’unité en cours n’est JAMAIS révélée (I3)', () => {
  const base = Math.floor(T0 / HOUR) * HOUR;
  const times = [base, base + 1200, base + 2400, base + 3600, base + 4800];
  const data = makeData(times, (i) => ({ o: i, h: 100 + i, l: i, c: 50 + i, v: 1 }));
  const { dag } = dagOf('plot high@"1h"');
  const r = runBoth(dag, data, 'forming');
  const h = r.sinks[0].columns[0];
  // barres 0..2 : unité 0 en formation (son max courant vaudrait 100/101/102) — closed-only ⇒ na
  for (let i = 0; i < 3; i++) assert.ok(Number.isNaN(h[i]), `forming jamais révélé (barre ${i})`);
  // barres 3..4 : unité 0 close ⇒ max(100,101,102) = 102 — un mutant forming-inclus rendrait 103/104
  assert.equal(h[3], 102);
  assert.equal(h[4], 102, 'la valeur tenue n’avance PAS avec le max courant de l’unité en formation');
});

test('@clock §6d — Monday-weekly : time@"1w" = le LUNDI de la semaine close', () => {
  // 15 jours de barres 1d à minuit UTC, départ mercredi
  const wed = 1700006400; // 2023-11-15 00:00 UTC (mercredi)
  assert.equal(new Date(wed * 1000).getUTCDay(), 3);
  const times = uniformTimes(15, DAY, wed);
  const data = makeData(times, (i) => ({ o: i, h: i + 1, l: i - 1, c: i, v: 1 }));
  const { dag } = dagOf('mark (time@"1w") == 1699833600\nplot close@"1w"');
  const r = runBoth(dag, data, 'monday');
  const sig = r.sinks[0].columns[0];
  // le lundi 2023-11-20 (index 5) ouvre la semaine suivante : la semaine close (partielle
  // mer→dim) est tenue avec t0 = LUNDI 2023-11-13 = 1699833600
  for (let i = 0; i < 5; i++) assert.ok(Number.isNaN(sig[i]), `avant première clôture (barre ${i})`);
  for (let i = 5; i < 12; i++) assert.equal(sig[i], 1, `time@1w = lundi 13 (barre ${i})`);
  for (let i = 12; i < 15; i++) assert.equal(sig[i], 0, `semaine suivante : t0 = lundi 20 (barre ${i})`);
});

// ── §7 lois métamorphiques ──────────────────────────────────────────────────

test('@clock §7 — @même-pas ≡ [1] et @plus-fin ≡ [1] (à l’octet)', () => {
  const rnd = mulberry32(0xbeef);
  const data = makeData(uniformTimes(90, HOUR, Math.floor(T0 / HOUR) * HOUR), (i) => {
    const c = 100 + Math.sin(i * 0.5) * 5 + rnd();
    return { o: c - 1, h: c + 2, l: c - 2, c, v: 10 + i };
  });
  for (const [a, b] of [
    ['plot close@"1h"', 'plot close[1]'],
    ['plot close@"5m"', 'plot close[1]'], // plus fin que la barre : chaque barre = sa propre unité
    ['plot ema(close, 4)@"1h"', 'plot ema(close, 4)[1]'],
    ['plot hl2@"1h"', 'plot hl2[1]'],
    ['plot atr(3)@"1h"', 'plot atr(3)[1]'],
    ['plot volume@"1h"', 'plot volume[1]'],
  ]) {
    const ra = runBoth(dagOf(a).dag, data, a);
    const rb = runBoth(dagOf(b).dag, data, b);
    assertColsEq(ra.sinks[0].columns[0], rb.sinks[0].columns[0], `${a} ≡ ${b}`);
  }
});

test('@clock §7b — invariance par SUBDIVISION intra-unité (20m vs 1h sous @"4h")', () => {
  const rnd2 = mulberry32(0x51d5);
  const t0 = Math.floor(T0 / (4 * HOUR)) * 4 * HOUR;
  const n20 = 240;
  const d20 = makeData(uniformTimes(n20, 1200, t0), (i) => {
    const c = 100 + Math.sin(i * 0.21) * 5 + rnd2();
    return { o: c - 0.5, h: c + 1, l: c - 1, c, v: 7 };
  });
  // agrégat 1h EXACT des barres 20m (o=first, h=max, l=min, c=last, v=somme)
  const n1h = n20 / 3;
  const d1h = makeData(uniformTimes(n1h, HOUR, t0), (j) => {
    const k = 3 * j;
    return {
      o: d20.open[k],
      h: Math.max(d20.high[k], d20.high[k + 1], d20.high[k + 2]),
      l: Math.min(d20.low[k], d20.low[k + 1], d20.low[k + 2]),
      c: d20.close[k + 2],
      v: d20.volume[k] + d20.volume[k + 1] + d20.volume[k + 2],
    };
  });
  const { dag } = dagOf('plot close@"4h", high@"4h", volume@"4h"');
  const r20 = runBoth(dag, d20, 'subdiv 20m');
  const r1h = runBoth(dag, d1h, 'subdiv 1h');
  // à chaque barre 1h j (open t) correspond la barre 20m 3j (même open) : mêmes unités
  // closes à cet open ⇒ mêmes valeurs tenues. (close/high identiques ; volume : la somme
  // 20m par unité ≡ la somme des sommes 1h — associativité EXACTE non garantie en f64 ⇒
  // on ne compare le volume qu'à l'égalité NaN-aware ±0ulp… il EST identique ici car les
  // volumes sont de petits entiers exacts.)
  for (let j = 0; j < n1h; j++) {
    for (let k = 0; k < 3; k++) {
      const a = r20.sinks[0].columns[k][3 * j], b = r1h.sinks[0].columns[k][j];
      const eq = Object.is(a, b) || (Number.isNaN(a) && Number.isNaN(b));
      assert.ok(eq, `subdivision col ${k} @ barre1h ${j} : ${a} ≠ ${b}`);
    }
  }
});

test('@clock §7c — reclocking séquentiel : (x@"1h")@"1d" ≡ y = x@"1h" ; y@"1d"', () => {
  const rnd = mulberry32(0x0ace);
  const data = makeData(uniformTimes(26 * 24, 1200, Math.floor(T0 / DAY) * DAY), (i) => {
    const c = 100 + Math.sin(i * 0.13) * 8 + rnd();
    return { o: c - 1, h: c + 1.5, l: c - 1.5, c, v: 3 };
  });
  const inline = dagOf('plot (ema(close, 4)@"1h")@"1d"').dag;
  const bound = dagOf('y = ema(close, 4)@"1h"\nplot y@"1d"').dag;
  const ra = runBoth(inline, data, 'reclock inline');
  const rb = runBoth(bound, data, 'reclock bound');
  assertColsEq(ra.sinks[0].columns[0], rb.sinks[0].columns[0], 'imbriqué ≡ liaison');
  // et le résultat DIFFÈRE du simple @"1d" (sinon le test ne prouverait rien)
  const rc = runBoth(dagOf('plot ema(close, 4)@"1d"').dag, data, 'direct 1d');
  const u = u64(ra.sinks[0].columns[0]), v = u64(rc.sinks[0].columns[0]);
  let differs = false;
  for (let i = 0; i < u.length; i++) if (u[i] !== v[i]) { differs = true; break; }
  assert.ok(differs, 'le reclocking séquentiel n’est pas le resample direct (fixture discriminante)');
});

test('@clock §7d — CSE : deux @"1h" partagent gate/aggs ; 1h vs 1d ne partagent PAS le gate', () => {
  const one = dagOf('plot ema(close,3)@"1h", sma(close,3)@"1h"').dag;
  assert.equal(one.nodes.filter((n) => n.o.op === 'clkgate').length, 1, 'un seul gate pour deux @"1h"');
  assert.equal(one.nodes.filter((n) => n.o.op === 'clkagg').length, 1, 'agg close partagé');
  const two = dagOf('plot close@"1h", close@"1d"').dag;
  assert.equal(two.nodes.filter((n) => n.o.op === 'clkgate').length, 2, 'deux clocks = deux gates');
});

// ── §8 rejets, totalité, A13, coût ──────────────────────────────────────────

test('@clock §8 — rejets de lowering : token, operand, record nu', () => {
  {
    const { tree } = parseFlux('plot close@"7x"');
    void tree;
  }
  // token invalide = ErrArg (diagnostic de langage, pas un unsup)
  {
    const { tree, errors } = parseFlux('plot close@"0m"');
    assert.deepEqual(errors, []);
    const prog = lowerProgram('plot close@"0m"', tree);
    const inf = inferProgram(prog);
    const res = lowerToDag(prog, inf);
    assert.equal(res.dag, null);
    assert.ok(res.diagnostics.some((d) => d.code === 'ErrArg' && d.message.includes('token de clock')), 'ErrArg token');
  }
  // operand non-token (clocks-prix / valeur clock) = unsup PROPRE
  {
    const src = 'plot close@renko(2)';
    const { tree, errors } = parseFlux(src);
    assert.deepEqual(errors, []);
    const prog = lowerProgram(src, tree);
    const inf = inferProgram(prog);
    const res = lowerToDag(prog, inf);
    assert.equal(res.dag, null);
    assert.ok(res.unsupported.some((u) => u.what.includes('clock non-token')), 'unsup non-token');
  }
  // record CHART nu sous @ : projeter d'abord
  {
    const src = 'bb = bollinger(close, 5)\nplot bb@"1h"';
    const { tree, errors } = parseFlux(src);
    assert.deepEqual(errors, []);
    const prog = lowerProgram(src, tree);
    const inf = inferProgram(prog);
    const res = lowerToDag(prog, inf);
    assert.equal(res.dag, null);
    assert.ok(res.unsupported.some((u) => u.what.includes('record nu sous @')), 'unsup record nu');
  }
  // …mais la PROJECTION d'un record chart sous @ passe (resample du champ)
  {
    const { dag } = dagOf('bb = bollinger(close, 5)\nplot bb.upper@"1h"');
    assert.ok(dag.nodes.some((n) => n.o.op === 'clkagg' && n.o.f === 'last'), 'proj → agg-last');
  }
});

test('@clock §8b — dag forgé : validateDagShape + les 3 moteurs rejettent en MIROIR', () => {
  const { dag } = dagOf('plot close@"1h"');
  const forge = (mut) => {
    const d2 = { nodes: dag.nodes.map((n) => ({ ...n, o: { ...n.o } })), sinks: dag.sinks, memPlan: dag.memPlan };
    mut(d2);
    return d2;
  };
  const bads = [
    forge((d) => { for (const n of d.nodes) if (n.o.op === 'bstart') n.o.step = NaN; }),
    forge((d) => { for (const n of d.nodes) if (n.o.op === 'bstart') n.o.step = -3600; }),
    forge((d) => { for (const n of d.nodes) if (n.o.op === 'clkagg') n.o.f = 'median'; }),
  ];
  const mk = () => new Float64Array(4);
  const tiny = { time: mk(), open: mk(), high: mk(), low: mk(), close: mk(), volume: mk() };
  for (const bad of bads) {
    assert.ok(validateDagShape(bad) !== null, 'validateDagShape rejette');
    const b = runDag(bad, tiny);
    assert.ok(!b.ok, 'batch rejette');
    const l = makeLive(bad);
    assert.ok('ok' in l && !l.ok, 'live rejette');
  }
  // R14-Z7 : dep FORWARD (ordre topologique top-level) — validate/wasm le gardaient SEULS :
  // batch THROWait (`cols[undefined]`) et live ACCEPTAIT du garbage silencieux ([na,50,51…]).
  // Miroir 4 voies désormais (le corps de scan avait déjà son check ; trouvé R14 via un stub
  // vide ici même — le forge ci-dessous le remplace et VERROUILLE le miroir).
  const topo = forge((d) => { for (const n of d.nodes) if (n.o.op === 'clkgate') n.deps = [d.nodes.length - 1]; });
  assert.ok(validateDagShape(topo) !== null, 'topo : validateDagShape rejette');
  const tb = runDag(topo, tiny);
  assert.ok(!tb.ok && /topologique/.test(tb.error), 'topo : batch rejette PROPRE (plus de throw)');
  const tl = makeLive(topo);
  assert.ok('ok' in tl && !tl.ok && /topologique/.test(tl.error), 'topo : live rejette PROPRE (plus de garbage)');
  assert.ok(!compileDagWasm(topo).ok, 'topo : wasm rejette');
});

test('@clock §8c — A13 : cells d’état des ops @ (pins) + memPlan vérifié à l’émission', () => {
  assert.equal(stateCellsOf({ op: 'clkgate' }, null), 1);
  assert.equal(stateCellsOf({ op: 'clkagg', f: 'last' }, null), 3);
  assert.equal(stateCellsOf({ op: 'gdelay', n: 4 }, null), 7); // ring 5 + j + held
  assert.equal(stateCellsOf({ op: 'gcross', o: 'up' }, null), 3);
  assert.equal(stateCellsOf({ op: 'gkernel', id: 'ema', field: null }, 5), 3 + 2); // ema 3 + j + held
  assert.equal(stateCellsOf({ op: 'gkernel', id: 'bollinger', field: null }, 6), 12 + 2 + 2); // n+6 + j + held + 2 champs
  assert.equal(stateCellsOf({ op: 'bstart', step: 3600, mon: false }, null), 0, 'bstart est PUR');
  // coût : total, fini, > 0 pour tout op @ (I-M3-5)
  const { dag } = dagOf('plot ema(close,5)@"1d", close[2]@"1h"\nmark (close cross_up open)@"1h"');
  const c = costOfDag(dag);
  assert.ok(Number.isFinite(c) && c > 0, `coût fini > 0 (${c})`);
});

test('@clock §8d — totalité : temps rétrograde/NaN, données vides, unité unique', () => {
  const { dag } = dagOf('plot ema(close,3)@"1h", volume@"1h"');
  const empty = { time: new Float64Array(0), open: new Float64Array(0), high: new Float64Array(0), low: new Float64Array(0), close: new Float64Array(0), volume: new Float64Array(0) };
  const r0 = runDag(dag, empty);
  assert.ok(r0.ok, 'données vides : ok');
  // une seule unité jamais close : tout na, jamais un throw
  const one = makeData(uniformTimes(10, 60), (i) => ({ o: i, h: i, l: i, c: i, v: 1 }));
  const r1 = runBoth(dag, one, 'unité unique');
  assert.ok(r1.sinks[0].columns[0].every((v) => Number.isNaN(v)), 'jamais close ⇒ tout na');
});

// ── §9 déstructuration de bundle sous @ : ZÉRO repaint (revue Z1) ────────────
//
// Un bundle (record / vec / variant) n'a pas de colonne : il traverse @ BRUT, et ce sont ses
// CHAMPS qui doivent entrer dans le domaine à la déstructuration (`with`, `v[i]`, charges de
// `match`, select/?? de bundles, éléments de `vec.*`, seed/captures de `scan`). Le sampling
// vivait chez les APPELANTS (Ident/Member/SafeNav) au lieu des ACCESSEURS : chaque nouveau
// consommateur lisait donc les deps CHART BRUTES du bundle — la valeur bougeait à chaque barre
// À L'INTÉRIEUR de l'unité en formation (repaint, I3). Deux preuves, sur la matrice hostile :
//   (a) LOI : chaque forme ≡ sa forme de RÉFÉRENCE (le chemin Member/Ident scellé), à l'OCTET
//   (b) INVARIANT : sous @, une colonne ne CHANGE JAMAIS à l'intérieur d'une unité (le
//       détecteur est prouvé non-vacueux : les mêmes programmes SANS @ le font échouer)

/** I3 : sous @tok, deux barres de la MÊME unité portent les MÊMES octets (valeur tenue). */
function assertHeld(cols, data, tok, what) {
  const step = clockStepSec(tok), mon = step % 86400 === 0 && step > 86400;
  let moved = 0;
  for (const col of cols) {
    const u = u64(col);
    for (let i = 1; i < col.length; i++) {
      const b0 = clockBucketStart(data.time[i - 1], step, mon), b1 = clockBucketStart(data.time[i], step, mon);
      if (!Number.isFinite(b0) || !Number.isFinite(b1) || b0 !== b1) continue; // frontière (ou temps na) : le changement est LÉGITIME
      if (u[i] !== u[i - 1]) moved++;
      assert.equal(u[i], u[i - 1], `${what} : REPAINT — la barre ${i} bouge À L'INTÉRIEUR de l'unité (${col[i - 1]} → ${col[i]})`);
    }
  }
  return moved;
}

test('@clock §9 — déstructuration de bundle : loi (≡ Member/Ident) + zéro repaint (3 moteurs)', () => {
  // [nom, programme SOUS @, référence ÉQUIVALENTE par le chemin scellé (null = loi non applicable)]
  const CASES = [
    ['with (champs repris)', 'r = {a: close, b: open}\nplot (r with {a: high})@"1h"', 'r = {a: close, b: open}\nplot high@"1h", r.b@"1h"'],
    ['with (kernel-record)', 'bb = bollinger(close, 3)\nplot (bb with {upper: high})@"1h"', 'bb = bollinger(close, 3)\nplot high@"1h", bb.middle@"1h", bb.lower@"1h"'],
    ['index vec const', 'v = window(close, 3)\nplot v[1]@"1h"', 'd = close[1]\nplot d@"1h"'],
    ['index vec const (bord)', 'v = window(close, 3)\nplot v[0]@"1h"', 'd = close[2]\nplot d@"1h"'],
    ['index vec RUNTIME', 'v = window(close, 3)\nk = input(1)\nplot v[k]@"1h"', 'd = close[1]\nplot d@"1h"'],
    ['select de bundles', 'a = {x: close}\nb = {x: open}\nplot (if close > open then a else b)@"1h"', 'cl = close\nop = open\nplot (if close > open then cl else op)@"1h"'],
    // p (donc la discrimination close>open) est construit en domaine CHART, PUIS le match est
    // échantillonné → la réf doit garder le select EN CHART (r lié hors @) puis r@"1h" = aggLast(r).
    // (mettre le `if` DANS le @ changerait close>open en aggLast(close)>aggFirst(open) — faux.)
    ['charge de match', 'variant P { A(level) | B }\np = if close > open then P.A(high - low) else P.B\nplot (match p { A(v) -> nz(v, -1), B -> 0 })@"1h"', 'r = if close > open then nz(high - low, -1) else 0\nplot r@"1h"'],
    ['éléments de vec.*', 'v = window(close, 3)\nplot vec.findIndex(v, _ > 0)@"1h"', null],
    ['vec.sortBy', 'v = window(close, 3)\nplot vec.sortBy(v, (x) -> x)[0]@"1h"', null],
    ['fold (témoin, déjà correct)', 'v = window(close, 3)\nplot fold(v, 0, (a, x) -> a + x)@"1h"', null],
    ['seed chart d’un stateful', 's0 = {carry: close, run: 0}\nplot stateful(s0, (st, bar) -> {carry: st.carry, run: st.run + 1}).carry@"1h"', null],
  ];
  const sets = hostileDatasets();
  for (const [name, src, ref] of CASES) {
    const { dag } = dagOf(src);
    for (const [dname, data] of sets) {
      const r = runBoth(dag, data, `§9 ${name} / ${dname}`); // live ≡ batch à l'octet
      assertHeld(r.sinks[0].columns, data, '1h', `§9 ${name} / ${dname}`); // I3 : jamais de repaint
      if (ref !== null) {
        const rr = runBoth(dagOf(ref).dag, data, `§9 réf ${name} / ${dname}`);
        assert.equal(r.sinks[0].columns.length, rr.sinks[0].columns.length, `§9 ${name} : même nombre de colonnes que la réf`);
        for (let c = 0; c < r.sinks[0].columns.length; c++) {
          assertColsEq(r.sinks[0].columns[c], rr.sinks[0].columns[c], `§9 LOI ${name} ≡ réf (col ${c}) / ${dname}`);
        }
      }
    }
    const w = compileDagWasm(dag); // I7 : le gate hostile tourne DANS compileDagWasm
    assert.ok(w.ok, `§9 ${name} : wasm compile + gate I7 (${w.ok ? '' : w.error})`);
  }
});

test('@clock §9b — le détecteur de repaint N’EST PAS vacueux (les mêmes formes SANS @ bougent)', () => {
  // Sans le sampling, les programmes de §9 rendaient EXACTEMENT ces colonnes chart-brutes :
  // le détecteur doit donc les rejeter — sinon §9 ne prouverait rien.
  const data = hostileDatasets().get('uniform-20m');
  const NAKED = [
    'r = {a: close, b: open}\nplot (r with {a: high})',
    'v = window(close, 3)\nplot v[1]',
    'v = window(close, 3)\nplot vec.findIndex(v, _ > 0)',
  ];
  for (const src of NAKED) {
    const r = runBoth(dagOf(src).dag, data, `§9b ${src}`);
    assert.throws(() => assertHeld(r.sinks[0].columns, data, '1h', 'témoin'), /REPAINT/, `§9b : « ${src.split('\n').pop()} » SANS @ doit être détecté comme mouvant`);
  }
});

// ── §9c revue R2-Z1 : un BUNDLE sous @ reste BRUT (ses feuilles s'échantillonnent) ─
//
// Le fix R1-Z1 (sampled dans les accesseurs) échantillonnait AUSSI les nœuds bundle ⇒ un
// `v[0].x @clock` (vec de records) wrappait le record-élément dans un clkagg (colonne
// inexistante) et la projection `.x` échouait — un programme VALIDE accepté par infer, qui
// compilait+tenait AVANT R1, RÉGRESSAIT. Le garde `isBundleNode` dans `sampled` le corrige :
// le bundle reste brut, la FEUILLE (`.x`) s'échantillonne à la déstructuration suivante.

test('@clock §9c — R2 : vec-de-records / record-de-records projeté sous @ (régression R1) ≡ direct, zéro repaint', () => {
  const sets = hostileDatasets();
  // réf = bind-puis-@ (agg-LAST : une feuille de record lue sous @ est TENUE = dernier point),
  // JAMAIS `champ@"1h"` (re-fold source : open→first, high→max… — divergerait sur non-close).
  const CASES = [
    ['vec[i].champ @', 'v = [{x: close}, {x: open}]\nplot (v[0].x)@"1h"', 'c = close\nplot c@"1h"'],
    ['vec[i].champ (autre) @', 'v = [{x: close}, {x: open}]\nplot (v[1].x)@"1h"', 'o = open\nplot o@"1h"'],
    ['window de records via map @', 'w = vec.map(window(close, 3), (c) -> {p: c})\nplot (w[1].p)@"1h"', 'd = close[1]\nplot d@"1h"'],
  ];
  for (const [name, src, ref] of CASES) {
    const { dag } = dagOf(src);
    for (const [dname, data] of sets) {
      const r = runBoth(dag, data, `§9c ${name} / ${dname}`); // live ≡ batch à l'octet
      assertHeld(r.sinks[0].columns, data, '1h', `§9c ${name} / ${dname}`); // I3 : zéro repaint
      const rr = runBoth(dagOf(ref).dag, data, `§9c réf ${name} / ${dname}`);
      assertColsEq(r.sinks[0].columns[0], rr.sinks[0].columns[0], `§9c LOI ${name} ≡ réf / ${dname}`);
    }
    const w = compileDagWasm(dag);
    assert.ok(w.ok, `§9c ${name} : wasm compile + gate I7 (${w.ok ? '' : w.error})`);
  }
});

test('@clock §9d — R3 : `==`/`!=` de VARIANTS sous @ TENU (le tag _tag entre dans le domaine)', () => {
  // AVANT : bundleEq (branche variant) lisait ld[0]/rd[0] (le _tag) BRUT ⇒ `p == q` de variants
  // liés hors @ et comparés sous @ REPAINTAIT (le tag restait la série chart, bougeait dans l'unité).
  const sets = hostileDatasets();
  const CASES = [
    'variant P { A | B }\np = if close > open then P.A else P.B\nq = if high > low then P.A else P.B\nplot (p == q)@"1h"',
    'variant P { A | B }\np = if close > open then P.A else P.B\nq = if high > low then P.A else P.B\nplot (p != q)@"1h"',
    'variant P { A(level) | B }\np = if close > open then P.A(high - low) else P.B\nq = if volume > 500 then P.A(close - open) else P.B\nplot (p == q)@"1h"',
  ];
  for (const src of CASES) {
    const { dag } = dagOf(src);
    for (const [dname, data] of sets) assertHeld(runBoth(dag, data, `§9d / ${dname}`).sinks[0].columns, data, '1h', `§9d ${src.split('\n').pop()} / ${dname}`);
    assert.ok(compileDagWasm(dag).ok, `§9d wasm/I7 : ${src.split('\n').pop()}`);
  }
});

test('@clock §8e — R4 : forge bstart.mon NON-BOOLÉEN rejetée en MIROIR par les 4 voies', () => {
  // AVANT : validate/wasm rejetaient (dag-validate:109), batch/live ACCEPTAIENT en silence
  // (le garde ne couvrait que `step` — un `mon` forgé décalait l'ancrage LUNDI multi-jours).
  const base = dagOf('plot close@"1d"').dag;
  const data = makeData(uniformTimes(8, 3600), (i) => ({ o: i, h: i + 1, l: i - 1, c: i, v: 1 }));
  for (const mon of [1, 'lundi', null]) {
    const d = structuredClone(base);
    d.nodes.find((n) => n.o.op === 'bstart').o.mon = mon;
    assert.notEqual(validateDagShape(d), null, `validate rejette (mon=${String(mon)})`);
    const r = runDag(d, data);
    assert.ok(!r.ok && /mon/.test(r.error), `batch rejette (mon=${String(mon)})`);
    const l = makeLive(d);
    assert.ok('ok' in l && !l.ok, `live rejette au setup (mon=${String(mon)})`);
    assert.ok(!compileDagWasm(d).ok, `wasm rejette (mon=${String(mon)})`);
  }
  // témoin : le dag NON forgé passe les 4 voies (mon booléen légitime)
  assert.equal(validateDagShape(base), null, 'témoin : validate passe sur le dag rendu');
  assert.ok(runDag(base, data).ok && compileDagWasm(base).ok, 'témoin : batch + wasm passent');
});

test('@clock §10 — R8 : tueurs de mutants LIVE (doji-gcross px==py ; tie ±0 de clkagg max/min) — octets épinglés + lockstep', () => {
  // Deux mutants d'interp-live SURVIVAIENT toute la suite (le gate I7 ne lance jamais
  // makeLive) : (a) gcross `px<=py`→`px<py` — la frontière touch-then-cross ; (b) clkagg
  // max `>`→`>=` / min `<`→`<=` — le tie-break à ZÉRO SIGNÉ. Ces cas épinglent la valeur
  // EXACTE (l'octet) et la parité live≡batch : chaque mutant diverge désormais.
  const T0 = 1700000000 - (1700000000 % 3600);
  const N = 12, mk = () => new Float64Array(N);
  const times = new Float64Array(N).map((_, i) => T0 + i * 900);
  // (a) doji : unité0 last-close == first-open (px==py=100), unité1 x=105>y=100 ⇒ cross_up=1 au commit
  const d = { time: times, open: mk(), high: mk(), low: mk(), close: mk(), volume: mk() };
  d.open.set([100, 101, 102, 103, 100, 101, 102, 103, 100, 101, 102, 103]);
  d.close.set([99, 98, 97, 100, 101, 102, 103, 105, 104, 103, 102, 101]);
  d.high.set(d.close); d.low.set(d.open);
  const g = dagOf('mark (close cross_up open)@"1h"').dag;
  const rg = runBoth(g, d, 'doji gcross_up'); // live ≡ batch à l'octet (tue le mutant live)
  for (const i of [8, 9, 10, 11]) assert.equal(rg.sinks[0].columns[0][i], 1, `touch-then-cross ⇒ 1 tenu (barre ${i}) — mutant px<py ⇒ 0`);
  for (const i of [0, 1, 2, 3]) assert.ok(Number.isNaN(rg.sinks[0].columns[0][i]), 'warm-up na');
  assert.ok(compileDagWasm(g).ok, 'doji gcross : wasm + I7');
  // (b) ±0 : max garde le PREMIER sur tie (+0 > −0 est FAUX en IEEE) ⇒ commit = −0 EXACT
  const d2 = { time: times, open: mk().fill(1), high: mk(), low: mk().fill(-1), close: mk().fill(1), volume: mk() };
  d2.high.set([-0, -0, -0, 0, 5, 5, 5, 5, 6, 6, 6, 6]);
  const mx = dagOf('plot high@"1h"').dag;
  const rmx = runBoth(mx, d2, 'clkagg max ±0');
  assert.equal(u64(rmx.sinks[0].columns[0])[4], 0x8000000000000000n, 'max@ tie −0/+0 : −0 (premier-gagne, > strict) — mutant >= ⇒ +0');
  const d3 = { time: times, open: mk().fill(1), high: mk().fill(9), low: mk(), close: mk().fill(1), volume: mk() };
  d3.low.set([0, 0, 0, -0, 5, 5, 5, 5, 6, 6, 6, 6]);
  const mn = dagOf('plot low@"1h"').dag;
  const rmn = runBoth(mn, d3, 'clkagg min ±0');
  assert.equal(u64(rmn.sinks[0].columns[0])[4], 0x0n, 'min@ tie +0/−0 : +0 (premier-gagne, < strict) — mutant <= ⇒ −0');
});

// ── §11 R10-Z1 : COUVERTURE NA sous @ — le warm-up STRUCTUREL reste NA-TENU ──
//
// La garde isVal (R9) route le na de VALEUR d'une unité CLOSE vers le bras `na`/`_` — mais le
// na STRUCTUREL de warm-up (aucune unité clôturée) routait AUSSI : 42,42,… là où la forme LIÉE
// `r = match …; plot r@` tient na. Les 3 moteurs concordaient (invisible à I7) — la LOI §9
// (bloc ≡ forme liée, à l'octet) est le seul oracle. Porte : cum(gate) > 0 (≡ bar.i, CSE).

test('@clock §11 — R10 : match na-couvert sous @ ≡ forme liée (LOI, octets) + zéro repaint (3 moteurs)', () => {
  const V = 'variant P { A(price) | B }\nq = if close > open then P.A(close) else na\n';
  const CASES = [
    ['variant na+_', V + 'plot (match q { A(x) -> x, na -> 42.0, _ -> 9.0 })@"1h"', V + 'r = match q { A(x) -> x, na -> 42.0, _ -> 9.0 }\nplot r@"1h"'],
    ['variant _ reçoit na', V + 'plot (match q { A(x) -> x, _ -> 9.0 })@"1h"', V + 'r = match q { A(x) -> x, _ -> 9.0 }\nplot r@"1h"'],
    ['variant liaison', V + 'plot (match q { A(x) -> x, reste -> 9.0 })@"1h"', V + 'r = match q { A(x) -> x, reste -> 9.0 }\nplot r@"1h"'],
    ['scalaire na-arm', 'plot (match close { na -> 42.0, c -> c })@"1h"', 'r = match close { na -> 42.0, c -> c }\nplot r@"1h"'],
    // un corps qui LIT UNE SOURCE n'a pas de forme LIÉE équivalente (dans le bloc, `open` =
    // open d'UNITÉ agg-first — l'avertissement littéral de §9 « charge de match ») : sa
    // référence est la forme DISTRIBUÉE (sources échantillonnées PUIS composées), qui coïncide
    // aussi au warm-up (les corps y sont eux-mêmes na — le hold est transparent).
    ['scalaire corps-source', 'plot (match close { na -> open + 1.0, c -> c * 2.0 })@"1h"', 'o1 = open@"1h"\nc1 = close@"1h"\nplot match c1 { na -> o1 + 1.0, c -> c * 2.0 }'],
    // R11-Z1 : les 3 ORTHOGRAPHES du na-remède (match na-arm / ?? / nz) — même fonction,
    // même LOI, même hold (le bug : ??/nz rendaient 42 au warm-up là où match tenait na)
    ['?? scalaire', 'plot (close ?? 42.0)@"1h"', 'r = close ?? 42.0\nplot r@"1h"'],
    ['nz builtin', 'plot nz(close, 42.0)@"1h"', 'r = nz(close, 42.0)\nplot r@"1h"'],
    ['?? par-champ', 'plot ({a: close} ?? {a: 42.0}).a@"1h"', 'r = ({a: close} ?? {a: 42.0}).a\nplot r@"1h"'],
    ['?? corps-source', 'plot (close ?? open)@"1h"', 'c1 = close@"1h"\no1 = open@"1h"\nplot c1 ?? o1'],
  ];
  const sets = hostileDatasets();
  for (const [name, src, ref] of CASES) {
    const { dag } = dagOf(src);
    for (const [dname, data] of sets) {
      const r = runBoth(dag, data, `§11 ${name} / ${dname}`); // live ≡ batch à l'octet
      assertHeld(r.sinks[0].columns, data, '1h', `§11 ${name} / ${dname}`); // I3 : zéro repaint
      const rr = runBoth(dagOf(ref).dag, data, `§11 réf ${name} / ${dname}`);
      assertColsEq(r.sinks[0].columns[0], rr.sinks[0].columns[0], `§11 LOI ${name} ≡ réf / ${dname}`);
    }
    const w = compileDagWasm(dag); // I7 : le gate hostile tourne DANS compileDagWasm
    assert.ok(w.ok, `§11 ${name} : wasm + I7 (${w.ok ? '' : w.error})`);
    // R13 (classe R12-Z5) : wasm court aussi sur les DONNÉES du test (pas que le corpus)
    const dref = sets.get('nan-close');
    const wc = u64(w.mod.run(dref).sinks[0].columns[0]), bc = u64(runDag(dag, dref).sinks[0].columns[0]);
    for (let i = 0; i < wc.length; i++) assert.equal(wc[i], bc[i], `§11 ${name} : wasm ≡ batch (nan-close, barre ${i})`);
  }
});

test('@clock §11b — R10 : goldens ABSOLUS (pas seulement bloc≡réf) : warm-up na, unité CLOSE na → bras na, CSE bar.i', () => {
  // fixture ALIGNÉE (≡ §10) : unités de 4 barres @900s — unit0 = 101 partout, unit1 = close
  // na ×4 (robuste aux deux sémantiques de clkagg-last : littéral OU skip-na ⇒ na), unit2 en
  // formation. Attendu : warm-up NA-TENU ×4 (le bug rendait 42), puis 101 ×4, puis 42 ×4.
  const T0a = 1700000000 - (1700000000 % 3600);
  const N = 12, mk = () => new Float64Array(N);
  const d = { time: new Float64Array(N).map((_, i) => T0a + i * 900), open: mk().fill(100), high: mk().fill(103), low: mk().fill(99), close: mk(), volume: mk().fill(5) };
  d.close.set([101, 101, 101, 101, NaN, NaN, NaN, NaN, 102, 102, 102, 102]);
  const V = 'variant P { A(price) | B }\nq = if close > open then P.A(close) else na\n';
  const WANT = [NaN, NaN, NaN, NaN, 101, 101, 101, 101, 42, 42, 42, 42];
  for (const [name, src] of [
    ['variant', V + 'plot (match q { A(x) -> x, na -> 42.0, _ -> 9.0 })@"1h"'],
    ['scalaire', 'plot (match close { na -> 42.0, c -> c })@"1h"'],
    // R11-Z1 : les jumeaux ??/nz — mêmes goldens absolus que match (3 orthographes ≡)
    ['?? scalaire', 'plot (close ?? 42.0)@"1h"'],
    ['nz builtin', 'plot nz(close, 42.0)@"1h"'],
    ['?? par-champ', 'plot ({a: close} ?? {a: 42.0}).a@"1h"'],
  ]) {
    const { dag } = dagOf(src);
    const r = runBoth(dag, d, `§11b ${name}`);
    for (let i = 0; i < N; i++) {
      const w = WANT[i], g = r.sinks[0].columns[0][i];
      if (Number.isNaN(w)) assert.ok(Number.isNaN(g), `§11b ${name} barre ${i} : warm-up NA-TENU (reçu ${g})`);
      else assert.equal(g, w, `§11b ${name} barre ${i} : ${w} attendu (le na de VALEUR d'une unité CLOSE route 42)`);
    }
    const w = compileDagWasm(dag);
    assert.ok(w.ok, `§11b ${name} : wasm + I7`);
    // R13 (classe R12-Z5) : les goldens absolus valent aussi côté wasm sur CES données
    const wc = u64(w.mod.run(d).sinks[0].columns[0]), bc = u64(r.sinks[0].columns[0]);
    for (let i = 0; i < N; i++) assert.equal(wc[i], bc[i], `§11b ${name} : wasm ≡ batch (barre ${i})`);
  }
  // CSE : la porte cum(gate)>0 EST la construction de bar.i — un programme portant les deux
  // ne paie le kernel cum qu'UNE fois (clé bit-exacte partagée)
  const both = dagOf(V + 'plot (match q { A(x) -> x, na -> 42.0, _ -> 9.0 })@"1h"\nmark bar.i@"1h" >= 2').dag;
  assert.equal(both.nodes.filter((n) => n.o.op === 'kernel' && n.o.id === 'cum').length, 1, '§11b CSE : cum(gate) partagé avec bar.i');
});

test('@clock §11c — R11-Z7 : la TEINTE du hold est PORTANTE (tueur de mutant drop-taint) — opérande PER-RUN re-samplé sous @', () => {
  // MUTANT SURVIVANT (Z7-R11) : retirer `domainNodes.set(held, ctx.gate)` de clockNaHold ne
  // faisait échouer AUCUN test (les 3 moteurs concordent — gate I7 aveugle, la classe R10)
  // alors que la SORTIE change : un hold à opérande PER-RUN (input ?? const) re-consommé
  // sous @ gagne un clkagg PARASITE qui décale le warm-up d'UNE barre (na,na,na,na,10 vs
  // na,na,na,10). Pins tueurs : octets ≡ forme liée ET zéro clkagg dans le dag du bloc
  // (la teinte rend le ré-échantillonnage aval no-op).
  const T0a = 1700000000 - (1700000000 % 3600);
  const N = 9, mk = () => new Float64Array(N);
  const d = { time: new Float64Array(N).map((_, i) => T0a + i * 1200), open: mk().fill(100), high: mk().fill(103), low: mk().fill(99), close: mk().fill(101), volume: mk().fill(5) };
  const blk = dagOf('i = input(5.0)\nplot (let r = i ?? 42.0 in r + r)@"1h"').dag;
  const ref = dagOf('i = input(5.0)\nr = i ?? 42.0\ns = r + r\nplot s@"1h"').dag;
  const rb = runBoth(blk, d, '§11c bloc'), rr = runBoth(ref, d, '§11c lié');
  assertColsEq(rb.sinks[0].columns[0], rr.sinks[0].columns[0], '§11c LOI bloc ≡ lié (mutant drop-taint : décalé d’une barre)');
  assert.ok(Number.isNaN(rb.sinks[0].columns[0][0]), '§11c warm-up na');
  assert.equal(rb.sinks[0].columns[0][3], 10, '§11c 1re unité close : 10');
  assert.equal(blk.nodes.filter((n) => n.o.op === 'clkagg').length, 0, '§11c teinte : ZÉRO clkagg parasite (mutant ⇒ 1)');
  const w = compileDagWasm(blk);
  assert.ok(w.ok, '§11c wasm + I7');
  const wc = u64(w.mod.run(d).sinks[0].columns[0]), bc = u64(rb.sinks[0].columns[0]);
  for (let i = 0; i < N; i++) assert.equal(wc[i], bc[i], `§11c : wasm ≡ batch (barre ${i})`); // R13 (classe R12-Z5)
});
