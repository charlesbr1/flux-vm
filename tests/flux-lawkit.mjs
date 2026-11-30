// tests/flux-lawkit.mjs — TESTKIT MÉTAMORPHIQUE PARTAGÉ pour la surface flux lang.
//
// Factorise les primitives que goldens.test.mjs / metamorphic.test.mjs (et les futurs retrofits)
// dupliquaient : RNG seedé, générateurs de datasets (normaux + hostiles), transformations
// (×échelle, préfixe), pipelines (interp batch / live), comparateurs BYTE (f32 sink u32 et f64
// brut u64), et les LOIS métamorphiques réutilisables. Les CLASSES d'échelle (ÉQUIVARIANT ×k vs
// INVARIANT) sont ÉTABLIES EMPIRIQUEMENT (sanity ×2 seeds concordants), pas supposées.
//
// N'est PAS un fichier *.test.mjs : ni exécuté par le glob test:flux, ni compté comme test.
// Importé par ../src/flux/lang/*.test.mjs via '../../../tests/flux-lawkit.mjs'.

import assert from 'node:assert/strict';
import { parseFlux } from '../src/flux/lang/parse.ts';
import { lowerProgram } from '../src/flux/lang/ast.ts';
import { inferProgram } from '../src/flux/lang/infer.ts';
import { lowerToDag } from '../src/flux/lang/dag.ts';
import { runDag } from '../src/flux/lang/interp.ts';
import { makeLive } from '../src/flux/lang/interp-live.ts';
import { compileDagWasm } from '../src/flux/lang/wasm.ts';
import { toDisplaySinks } from '../src/flux/lang/sink-f32.ts';

// ── RNG seedé (mulberry32 — idiome extrema-deque/i6/wasm) ──
export function mulberry(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}

// ── datasets ──────────────────────────────────────────────────────────────────
// walk positif de MAGNITUDE NORMALE (~100) : les gardes à seuil absolu (rsi 1e-15…) ne se
// déclenchent jamais ⇒ les lois d'échelle tiennent à l'octet. `holes` insère des rafales NaN.
export function mkWalk(seed, n, { holes = false } = {}) {
  const r = mulberry(seed);
  const d = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  let px = 100;
  for (let i = 0; i < n; i++) {
    px = Math.max(5, px + (r() - 0.5) * 3);
    d.time[i] = 1700000000 + i * 60; d.open[i] = px; d.close[i] = Math.max(5, px + (r() - 0.5));
    d.high[i] = Math.max(d.open[i], d.close[i]) + r(); d.low[i] = Math.max(1, Math.min(d.open[i], d.close[i]) - r());
    d.volume[i] = 700 + r() * 600;
  }
  if (holes) for (let i = 60; i < n; i += 73) { const len = 1 + (i % 3); for (let k = 0; k < len && i + k < n; k++) d.close[i + k] = NaN; }
  return d;
}
// classes HOSTILES (magnitude normale) pour les lois universelles (causalité, live≡batch) :
// un walk propre + un troué + un plateau (ties massives dans les fenêtres extrema).
export function hostileDatasets() {
  const plateau = (() => {
    const n = 360, r = mulberry(0x91a7), d = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
    let v = 100, i = 0;
    while (i < n) { const len = 5 + Math.floor(r() * 25); for (let k = 0; k < len && i < n; k++, i++) { d.time[i] = 1700000000 + i * 60; d.open[i] = v; d.close[i] = v; d.high[i] = v + 0.5; d.low[i] = v - 0.5; d.volume[i] = 800; } v = v === 100 ? 108 : 100; }
    return d;
  })();
  return [['walk', mkWalk(0x5ca1e0, 384)], ['holes', mkWalk(0xb0b0, 320, { holes: true })], ['plateau', plateau]];
}

// ── transformations ──
// ×k sur les PRIX (o/h/l/c) ; volume/time inchangés.
export function scalePrices(d, k) {
  return { time: d.time, volume: d.volume, open: Float64Array.from(d.open, (v) => v * k), high: Float64Array.from(d.high, (v) => v * k), low: Float64Array.from(d.low, (v) => v * k), close: Float64Array.from(d.close, (v) => v * k) };
}
export function prefixData(d, b) {
  const sub = (a) => a.subarray(0, b);
  return { time: sub(d.time), open: sub(d.open), high: sub(d.high), low: sub(d.low), close: sub(d.close), volume: sub(d.volume) };
}
const barAt = (d, i) => ({ time: d.time[i], open: d.open[i], high: d.high[i], low: d.low[i], close: d.close[i], volume: d.volume[i] });

// ── pipelines ──
export function dagOf(src) {
  const parsed = parseFlux(src);
  const prog = lowerProgram(src, parsed.tree);
  const inf = inferProgram(prog);
  assert.equal(inf.diagnostics.filter((x) => x.severity === 'error').length, 0, `infer [${src}]: ${JSON.stringify(inf.diagnostics)}`);
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, `lower [${src}]: ${JSON.stringify(res.unsupported)}`);
  return res.dag;
}
// dag OU null si le programme est REJETÉ (infer error / lowering non supporté) — un rejet est
// LÉGITIME (ex. stdev période<2 → ErrArg) ; distinguer d'une DIVERGENCE moteur (interp accepte,
// wasm rejette) reste à l'appelant.
export function tryDagOf(src) {
  const parsed = parseFlux(src);
  const prog = lowerProgram(src, parsed.tree);
  const inf = inferProgram(prog);
  if (inf.diagnostics.some((x) => x.severity === 'error')) return null;
  const res = lowerToDag(prog, inf);
  return res.dag ?? null;
}
// interp batch → sinks f32 (l'affichage — LA couture que le chart consomme, idiome i6/goldens).
export function runFluxOn(src, data) {
  const run = runDag(dagOf(src), data);
  assert.ok(run.ok, `run [${src}]: ${run.ok ? '' : run.error}`);
  return toDisplaySinks(run);
}
// interp batch → sinks f64 BRUTS (pour les lois byte-f64 croisées interp/live).
export function runRawOn(src, data) {
  const run = runDag(dagOf(src), data);
  assert.ok(run.ok, `run [${src}]`);
  return run.sinks;
}
// LIVE (streaming barre-à-barre) → sink columns f64 (mêmes octets que le batch si correct).
export function runLiveOn(src, data) {
  const l = makeLive(dagOf(src));
  assert.ok(!('error' in l), `live [${src}]: ${l.error ?? ''}`);
  const n = data.close.length;
  for (let i = 0; i < n; i++) l.advance(barAt(data, i));
  return l.sinkColumns();
}
// WASM (module compilé binaryen) → sinks f64. `null` si le programme ne compile pas en wasm
// (feature hors-tranche) — l'appelant décide (skip vs finding). capacity = longueur des barres.
export function runWasmOn(src, data) {
  const c = compileDagWasm(dagOf(src), { capacity: data.close.length });
  if (!c.ok) return null;
  const r = c.mod.run(data);
  assert.ok(r.ok !== false, `wasm run [${src}]: ${r.error ?? ''}`);
  return r.sinks;
}

// ── extraction de colonne par NOM de champ (records éclatés) — idiome goldens.col ──
export function colOf(sinks, sinkIdx, fieldName) {
  const sink = sinks[sinkIdx];
  assert.ok(sink, `sink index ${sinkIdx} absent (n=${sinks.length})`);
  if (fieldName === null) {
    assert.equal(sink.columns.length, 1, `sink ${sinkIdx}: 1 colonne attendue, vu ${sink.columns.length}`);
    return sink.columns[0];
  }
  const c = sink.names.indexOf(fieldName);
  assert.ok(c >= 0, `champ « ${fieldName} » absent des names ${JSON.stringify(sink.names)}`);
  return sink.columns[c];
}

// ── comparateurs BYTE ──
export const u32 = (c) => new Uint32Array(c.buffer, c.byteOffset, c.length); // colonnes f32 (sink)
export const u64 = (c) => new BigUint64Array(c.buffer, c.byteOffset, c.length); // colonnes f64 (brut/live)
// byte-égalité f64 (NaN payloads compris) — pour interp≡live.
export function assertRawColBytes(got, want, what) {
  const a = u64(got), b = u64(want);
  assert.equal(a.length, b.length, `${what}: longueur ${a.length}≠${b.length}`);
  for (let i = 0; i < a.length; i++) assert.equal(a[i], b[i], `${what}: barre ${i} — ${a[i].toString(16)} ≠ ${b[i].toString(16)}`);
}

// ── LOIS métamorphiques réutilisables ──────────────────────────────────────────
// ÉCHELLE ×2 (colonnes f32) : c2 == (équi ? 2·c1 : c1), NaN co-localisés. Retourne #points comparés.
export function assertScaleLaw(c1, c2, equi, what) {
  assert.equal(c1.length, c2.length, `${what}: longueurs ${c1.length}≠${c2.length}`);
  const tmp = new Float32Array(1), tv = new Uint32Array(tmp.buffer), b2 = u32(c2);
  let cmp = 0;
  for (let i = 0; i < c1.length; i++) {
    if (Number.isNaN(c1[i])) { assert.ok(Number.isNaN(c2[i]), `${what}[${i}]: na doit co-localiser (c1 na, c2=${c2[i]})`); continue; }
    assert.ok(!Number.isNaN(c2[i]), `${what}[${i}]: c2 na mais c1=${c1[i]} fini`);
    tmp[0] = equi ? 2 * c1[i] : c1[i]; // f32(2·v) == 2·f32(v) exact (décalage d'exposant IEEE)
    assert.equal(b2[i], tv[0], `${what}[${i}]: loi ${equi ? '×2' : 'inv'} — c2=${c2[i]} attendu ${tmp[0]}`);
    cmp++;
  }
  return cmp;
}
// CAUSALITÉ (colonnes f32) : full[0..B) == cut[0..B) byte-exact (pas de look-ahead). Retourne #points.
export function assertCausalCols(full, cut, what) {
  const B = cut.length;
  assert.ok(full.length >= B, `${what}: full ${full.length} < cut ${B}`);
  const bf = u32(full), bc = u32(cut);
  let checked = 0;
  for (let i = 0; i < B; i++) {
    if (Number.isNaN(full[i])) { assert.ok(Number.isNaN(cut[i]), `${what}[${i}]: causalité na (full na, cut=${cut[i]})`); continue; }
    assert.equal(bc[i], bf[i], `${what}[${i}]: LOOK-AHEAD — préfixe ${cut[i]} ≠ full ${full[i]}`);
    checked++;
  }
  return checked;
}

// ── CLASSES d'échelle ÉTABLIES EMPIRIQUEMENT (sanity ×2 seeds) — [src, field] ──
export const SCALE_EQUI = [
  ['plot sma(close, 14)', null], ['plot ema(close, 14)', null], ['plot wma(close, 14)', null], ['plot smma(close, 14)', null],
  ['plot dema(close, 14)', null], ['plot tema(close, 14)', null], ['plot hma(close, 14)', null],
  ['plot typical()', null], ['plot median()', null], ['plot ohlc4', null], ['plot trueRange()', null],
  ['plot stdev(close, 14)', null], ['plot bollinger(close, 14, 2)', 'upper'], ['plot bollinger(close, 14, 2)', 'middle'], ['plot bollinger(close, 14, 2)', 'lower'],
  ['plot atr(14)', null], ['plot donchian(14)', 'upper'], ['plot donchian(14)', 'lower'],
  ['plot keltner(close, 14, 2, 10)', 'upper'], ['plot keltner(close, 14, 2, 10)', 'middle'], ['plot keltner(close, 14, 2, 10)', 'lower'],
  ['plot stdErrorBands(close, 14, 2)', 'upper'], ['plot stdErrorBands(close, 14, 2)', 'middle'], ['plot stdErrorBands(close, 14, 2)', 'lower'],
  ['plot momentum(close, 14)', null], ['plot macd(close)', 'macd'], ['plot macd(close)', 'signal'], ['plot macd(close)', 'hist'],
  ['plot priceOscillator(close, 12, 24)', null], ['plot dpo(close, 20)', null],
  ['plot pivotStandard()', 'p'], ['plot pivotStandard()', 'r1'], ['plot pivotStandard()', 's1'],
  ['plot fiftyTwoWeek(252)', 'high'], ['plot fiftyTwoWeek(252)', 'low'],
  ['plot chandeKrollStop(10, 1, 9)', 'long'], ['plot chandeKrollStop(10, 1, 9)', 'short'],
  ['plot directionalMovement()', 'plus'], ['plot directionalMovement()', 'minus'],
  ['plot accumulativeSwingIndex(1)', null], ['plot vwap()', null],
];
export const SCALE_INV = [
  ['plot balanceOfPower()', null], ['plot choppiness(14)', null], ['plot historicalVolatility(close, 14)', null], ['plot chaikinVolatility(10)', null],
  ['plot cci(close, 14)', null], ['plot roc(close, 14)', null], ['plot rsi(close, 14)', null], ['plot stochastic(14, 3)', 'k'], ['plot stochastic(14, 3)', 'd'],
  ['plot trix(close, 14)', null], ['plot cmo(close, 14)', null], ['plot correl(close, close, 14)', null], ['plot connorsRsi(close, 3, 2, 100)', null],
  ['plot chopZone(34)', null], ['plot fisher(14)', 'fisher'], ['plot fisher(14)', 'trigger'],
  ['plot kdj(9, 3, 3)', 'k'], ['plot kdj(9, 3, 3)', 'd'], ['plot kdj(9, 3, 3)', 'j'], ['plot stochRsi(close, 14, 14, 3, 3)', 'k'], ['plot stochRsi(close, 14, 14, 3, 3)', 'd'],
  ['plot adx(14)', 'adx'], ['plot adx(14)', 'plusDi'], ['plot adx(14)', 'minusDi'], ['plot aroon(14)', 'up'], ['plot aroon(14)', 'down'],
  ['plot mfi(14)', null], ['plot rvi(10)', 'rvi'], ['plot rvi(10)', 'signal'], ['plot klingerOscillator(34, 55)', 'kvo'],
  ['plot obv()', null], ['plot pvt()', null], ['plot ad()', null], ['plot cmf(14)', null], ['plot volumeOscillator(12, 26)', null], ['plot coppock(close, 14, 11, 10)', null],
];
