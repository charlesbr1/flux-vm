// scripts/flux-vs-native-bench.mjs — COMPARATIF flux-wasm vs TypeScript natif (outil manuel).
//
// Question owner : « le port flux est-il plus rapide que l'original TS ? » — prérequis chiffré
// de la migration du pipeline indicateurs du chart vers flux (nettoyage des natifs redondants).
// Méthode : mêmes 50 000 barres seedées ; chaque côté produit LA SÉRIE COMPLÈTE (bout en bout,
// allocations incluses) ; médiane de RUNS passes (WARMUP jetées). Le flux-wasm est compilé HORS
// chrono (le chart compile une fois puis re-run) ; le natif est l'appel de fonction direct.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types \
//     scripts/flux-vs-native-bench.mjs

import { parseFlux } from '../src/flux/lang/parse.ts';
import { lowerProgram } from '../src/flux/lang/ast.ts';
import { inferProgram } from '../src/flux/lang/infer.ts';
import { lowerToDag } from '../src/flux/lang/dag.ts';
import { compileDagWasm } from '../src/flux/lang/wasm.ts';
import { ema, sma, wma, smma, dema, tema, hma, alma, lsma, kama, mcginleyDynamic, hammingMa, vwma, gmma } from '../src/indicators/lib/ma.ts';
import { rsi, cci, roc, momentum, trix, cmo, tsi, macd, stochastic, kdj, fisherTransform, connorsRsi, dpo, coppockCurve, williamsR, ultimateOscillator, stochRsi, accumulativeSwingIndex, chopZone } from '../src/indicators/lib/oscillators.ts';
import { stddev, bollinger, atr, keltner, donchian, stdErrorBands, choppiness, historicalVolatility, chaikinVolatility, envelopes, bbw, bbPctB, massIndex } from '../src/indicators/lib/volatility.ts';
import { obv, pvt, accumulationDistribution, cmf, vwap, volumeOscillator, eom, mfi, klingerOscillator, eldersForceIndex, chaikinOscillator, netVolume } from '../src/indicators/lib/volume.ts';
import { aroon, adx, superTrend, parabolicSar, ichimoku, vortex, williamsAlligator, chandeKrollStop, directionalMovement } from '../src/indicators/lib/trend.ts';
import { correlationCoefficient, linearRegressionSlope } from '../src/indicators/lib/statistical.ts';

const N = 50_000, RUNS = 9, WARMUP = 2;

function mulberry(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; }
function mkData(n, seed = 77) {
  const rnd = mulberry(seed);
  const close = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n), low = new Float64Array(n), volume = new Float64Array(n), time = new Float64Array(n);
  let p = 4321.5;
  for (let i = 0; i < n; i++) { const o = p; p = Math.max(0.5, p * (1 + (rnd() - 0.5) * 0.02)); open[i] = o; close[i] = p; high[i] = Math.max(o, p) + rnd(); low[i] = Math.min(o, p) - rnd(); volume[i] = 100 + rnd() * 900; time[i] = 1700000000 + i * 60; }
  return { time, open, high, low, close, volume };
}
const D = mkData(N);
const { open, high, low, close, volume } = D;

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  if (errors.length) throw new Error('syntaxe: ' + src);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  const errs = inf.diagnostics.filter((d) => d.severity === 'error');
  if (errs.length) throw new Error('infer: ' + src + ' ' + JSON.stringify(errs[0]));
  const res = lowerToDag(prog, inf);
  if (!res.dag) throw new Error('lower: ' + src);
  return res.dag;
}
function median(xs) { const s = [...xs].sort((a, b) => a - b); return s[(s.length - 1) >> 1]; }
function bench(fn) {
  const ts = [];
  for (let r = 0; r < RUNS; r++) { const t0 = performance.now(); fn(); const t1 = performance.now(); if (r >= WARMUP) ts.push(t1 - t0); }
  return median(ts);
}

// [nom, source flux, () => natif] — le natif produit la MÊME sortie sémantique (série(s) complète(s))
const CASES = [
  ['sma(14)', 'plot sma(close, 14)', () => sma(close, 14)],
  ['ema(14)', 'plot ema(close, 14)', () => ema(close, 14)],
  ['smma(14)', 'plot smma(close, 14)', () => smma(close, 14)],
  ['wma(14)', 'plot wma(close, 14)', () => wma(close, 14)],
  ['rsi(14)', 'plot rsi(close, 14)', () => rsi(close, 14)],
  ['stdev(14)', 'plot stdev(close, 14)', () => stddev(close, 14)],
  ['cci(20)', 'plot cci(close, 20)', () => cci(close, 20)],
  ['highest(14)', 'plot highest(close, 14)', () => null], // pas de natif direct exporté équivalent → skip natif
  ['macd', 'plot macd(close)', () => macd(close, 12, 26, 9)],
  ['bollinger(20,2)', 'plot bollinger(close, 20, 2)', () => bollinger(close, 20, 2)],
  ['atr(14)', 'plot atr(14)', () => atr(high, low, close, 14)],
  ['aroon(14)', 'plot aroon(14)', () => aroon(high, low, 14)],
  ['kdj(9,3,3)', 'plot kdj()', () => kdj(high, low, close, 9, 3, 3)],
  ['superTrend(10,3)', 'plot superTrend()', () => superTrend(high, low, close, 10, 3)],
  ['parabolicSar', 'plot parabolicSar()', () => parabolicSar(high, low, 0.02, 0.2)],
  ['alma(9)', 'plot alma(close)', () => alma(close, 9, 0.85, 6)],
  ['hammingMa(20)', 'plot hammingMa(close)', () => hammingMa(close, 20)],
  ['kama(10)', 'plot kama(close)', () => kama(close, 10)],
  ['mcginley(14)', 'plot mcginleyDynamic(close)', () => mcginleyDynamic(close, 14)],
  ['fisher(9)', 'plot fisher()', () => fisherTransform(high, low, 9)],
  ['connorsRsi(3,2,100)', 'plot connorsRsi(close)', () => connorsRsi(close, 3, 2, 100)],
  ['klinger(34,55)+sig', 'plot klingerOscillator()', () => { const k = klingerOscillator(high, low, close, volume, 34, 55); return ema(k, 13); }],
  ['stdErrorBands(21,2)', 'plot stdErrorBands(close)', () => stdErrorBands(close, 21, 2)],
  ['stochastic(14,3)', 'plot stochastic(14, 3)', () => stochastic(high, low, close, 14, 3)],
  ['ichimoku', 'plot ichimoku()', () => ichimoku(high, low, close, 9, 26, 52)],
  ['obv', 'plot obv()', () => obv(close, volume)],
  ['vwap', 'plot vwap()', () => vwap(high, low, close, volume)],
  ['mfi(14)', 'plot mfi(14)', () => mfi(high, low, close, volume, 14)],
  ['adx(14)', 'plot adx(14)', () => adx(high, low, close, 14)],
  ['choppiness(14)', 'plot choppiness(14)', () => choppiness(high, low, close, 14)],
];

console.log(`# flux-wasm vs TypeScript natif — N=${N}, médiane de ${RUNS - WARMUP} runs (${WARMUP} warmup)`);
console.log(`# charge au lancement :`);
const { execSync } = await import('node:child_process');
try { console.log('#   ' + execSync('uptime').toString().trim()); } catch {}
console.log('');
console.log('| indicateur | natif ns/barre | flux-wasm ns/barre | ratio flux/natif |');
console.log('|---|---|---|---|');

const rows = [];
for (const [name, src, natFn] of CASES) {
  let natNs = null;
  if (natFn() !== null) {
    const ms = bench(natFn);
    natNs = (ms * 1e6) / N;
  }
  const dag = dagOf(src);
  const c = compileDagWasm(dag, { capacity: N });
  if (!c.ok) { console.log(`| ${name} | — | COMPILE FAIL: ${c.error} | — |`); continue; }
  const msW = bench(() => { const r = c.mod.run(D); if (!r.ok) throw new Error('run fail'); });
  const wasmNs = (msW * 1e6) / N;
  const ratio = natNs === null ? '—' : (wasmNs / natNs).toFixed(2) + '×';
  const natStr = natNs === null ? '—' : natNs.toFixed(1);
  rows.push([name, natNs, wasmNs]);
  console.log(`| ${name} | ${natStr} | ${wasmNs.toFixed(1)} | ${ratio} |`);
}
const both = rows.filter((r) => r[1] !== null);
const gm = (xs) => Math.exp(xs.reduce((s, x) => s + Math.log(x), 0) / xs.length);
console.log('');
console.log(`# moyenne géométrique du ratio flux/natif (${both.length} cas) : ${gm(both.map((r) => r[2] / r[1])).toFixed(2)}×`);
