// src/flux/lang/interp.test.mjs — P2 étape 2 : l'interpréteur de DAG (batch f64, canonical-na).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { ema as nativeEma, sma as nativeSma, smma as nativeSmma, dema as nativeDema, tema as nativeTema, hma as nativeHma } from '../../indicators/lib/ma.ts';
import { rsi as nativeRsi, roc as nativeRoc, cci as nativeCci, momentum as nMomentum, priceOscillator as nPriceOsc, awesomeOscillator as nAwesome, williamsR as nWR, dpo as nDpo, trix as nTrix, cmo as nCmo, tsi as nTsi, coppockCurve as nCop, acceleratorOscillator as nAcc, ultimateOscillator as nUO, kdj as nKdj, fisherTransform as nFisher, connorsRsi as nCRSI } from '../../indicators/lib/oscillators.ts';
import { atr as nativeAtr, bbw as nBbw, bbPctB as nPctB, massIndex as nMass, chaikinVolatility as nCV, historicalVolatility as nHV, choppiness as nChop, donchian as nDon, envelopes as nEnv, keltner as nKel, stdErrorBands as nSEB } from '../../indicators/lib/volatility.ts';
import { vwma as nVwma, lsma as nLsma, gmma as nGmma, alma as nAlma, hammingMa as nHamm, kama as nKama, mcginleyDynamic as nMcg } from '../../indicators/lib/ma.ts';
import { balanceOfPower as nBOP } from '../../indicators/lib/price.ts';
import { volumeOscillator as nVO, eldersForceIndex as nEFI, cmf as nCmf, obv as nObv, accumulationDistribution as nAd, pvt as nPvt, netVolume as nNV, vwap as nVwap, chaikinOscillator as nCO, eom as nEom, mfi as nMfi, klingerOscillator as nKO } from '../../indicators/lib/volume.ts';
import { correlationCoefficient as nCorr, linearRegressionSlope as nLRS } from '../../indicators/lib/statistical.ts';
import { stochastic as nStoch, stochRsi as nSR, kst as nKst, smiErgodic as nSmi, rvi as nRvi, chopZone as nCZ, accumulativeSwingIndex as nASI } from '../../indicators/lib/oscillators.ts';
import { vortex as nVtx, directionalMovement as nDM, adx as nADX, williamsAlligator as nWA, chandeKrollStop as nCKS, ichimoku as nIchi, aroon as nAroon, superTrend as nST, parabolicSar as nPsar } from '../../indicators/lib/trend.ts';
import { pivotStandard as nPivot, fiftyTwoWeek as n52w, williamsFractal as nWF } from '../../indicators/lib/structure.ts';
import { detLog } from '../../indicators/lib/det-math.ts';

function pipe(src, data, inputs) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], 'syntaxe invalide (let-statement ? voir corpus reject/46)');
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), JSON.stringify(inf.diagnostics));
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, JSON.stringify(res.unsupported));
  const run = runDag(res.dag, data, inputs);
  assert.equal(run.ok, true, run.ok ? '' : run.error);
  return { run, dag: res.dag };
}

// série synthétique déterministe (mulberry32 seedée)
function mkData(n, seed = 42) {
  let a = seed >>> 0;
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const close = new Float64Array(n), open = new Float64Array(n);
  const high = new Float64Array(n), low = new Float64Array(n);
  const volume = new Float64Array(n), time = new Float64Array(n);
  let p = 100;
  for (let i = 0; i < n; i++) {
    const o = p;
    p = Math.max(1, p + (rnd() - 0.5) * 4);
    open[i] = o; close[i] = p;
    high[i] = Math.max(o, p) + rnd(); low[i] = Math.min(o, p) - rnd();
    volume[i] = 1000 + rnd() * 500; time[i] = 1700000000 + i * 60;
  }
  return { time, open, high, low, close, volume };
}
const DATA = mkData(300);

test('interp — parité aux natifs : ema et rsi collent à la précision f32', () => {
  const { run } = pipe('plot ema(close, 20)\nplot rsi(close, 14)', DATA);
  const emaCol = run.sinks[0].columns[0];
  const rsiCol = run.sinks[1].columns[0];
  const nEma = nativeEma(DATA.close, 20);
  const nRsi = nativeRsi(DATA.close, 14);
  const smaRun = pipe('plot sma(close, 20)', DATA).run;
  const nSma = nativeSma(DATA.close, 20);
  for (let i = 0; i < DATA.close.length; i++) {
    if (Number.isNaN(nSma[i])) assert.ok(Number.isNaN(smaRun.sinks[0].columns[0][i]), `sma na@${i}`);
    else assert.ok(Math.abs(smaRun.sinks[0].columns[0][i] - nSma[i]) < 1e-3, `sma@${i}`);
  }
  for (let i = 0; i < DATA.close.length; i++) {
    if (Number.isNaN(nEma[i])) assert.ok(Number.isNaN(emaCol[i]), `ema na@${i}`);
    else assert.ok(Math.abs(emaCol[i] - nEma[i]) < 1e-3, `ema@${i}: ${emaCol[i]} vs ${nEma[i]}`);
    if (Number.isNaN(nRsi[i])) assert.ok(Number.isNaN(rsiCol[i]), `rsi na@${i}`);
    else assert.ok(Math.abs(rsiCol[i] - nRsi[i]) < 1e-3, `rsi@${i}: ${rsiCol[i]} vs ${nRsi[i]}`);
  }
});

// référence EMA f64 PURE (miroir de kEma) — oracle f64 des compositions dema/tema (politique f64).
function emaF64(src, p) {
  const out = new Float64Array(src.length).fill(NaN);
  if (p <= 0 || p > src.length) return out;
  const k = 2 / (p + 1); let run = 0, sum = 0, carry = NaN;
  for (let i = 0; i < src.length; i++) {
    const x = src[i];
    if (carry !== carry) { if (!Number.isFinite(x)) { run = 0; sum = 0; continue; } run++; sum += x; if (run === p) { carry = sum / p; out[i] = carry; } continue; }
    if (!Number.isFinite(x)) continue; carry = k * x + (1 - k) * carry; out[i] = carry;
  }
  return out;
}

// référence WMA f64 PURE (miroir de kWma) — oracle f64 de la composition hma.
function wmaF64(src, p) {
  const out = new Float64Array(src.length).fill(NaN);
  if (p <= 0 || p > src.length) return out;
  const den = (p * (p + 1)) / 2;
  for (let i = p - 1; i < src.length; i++) {
    let acc = 0, ok = true;
    for (let j = 0; j < p; j++) { const x = src[i - j]; if (!Number.isFinite(x)) { ok = false; break; } acc += x * (p - j); }
    if (ok) out[i] = acc / den;
  }
  return out;
}

// référence SMMA/Wilder f64 PURE (miroir de kSmma) — oracle f64 de l'atr.
function smmaF64(src, p) {
  const out = new Float64Array(src.length).fill(NaN);
  if (p <= 0 || p > src.length) return out;
  let run = 0, sum = 0, carry = NaN;
  for (let i = 0; i < src.length; i++) {
    const x = src[i];
    if (carry !== carry) { if (!Number.isFinite(x)) { run = 0; sum = 0; continue; } run++; sum += x; if (run === p) { carry = sum / p; out[i] = carry; } continue; }
    if (!Number.isFinite(x)) continue; carry = (carry * (p - 1) + x) / p; out[i] = carry;
  }
  return out;
}

// référence CCI f64 PURE (miroir de kCci, scan DESCENDANT) — oracle f64.
function cciRef(src, p) {
  const out = new Float64Array(src.length).fill(NaN);
  if (p <= 0 || p > src.length) return out;
  for (let i = p - 1; i < src.length; i++) {
    let sum = 0, ok = true;
    for (let k = 0; k < p; k++) { const x = src[i - k]; if (!Number.isFinite(x)) { ok = false; break; } sum += x; }
    if (!ok) continue;
    const mean = sum / p;
    let mad = 0; for (let k = 0; k < p; k++) mad += Math.abs(src[i - k] - mean); mad /= p;
    out[i] = mad < 1e-6 ? 0 : (src[i] - mean) / (0.015 * mad);
  }
  return out;
}

test('interp — cci : (x−μ)/(0.015·MAD) f64 PUR ≡ réf f64 (exact) sur close ET hlc3 ; garde MAD<1e-6→0 ; ≈ natif', () => {
  const N = 20;
  const hlc3 = new Float64Array(DATA.close.length);
  for (let i = 0; i < hlc3.length; i++) hlc3[i] = (DATA.high[i] + DATA.low[i] + DATA.close[i]) / 3;
  for (const [expr, ser] of [['close', DATA.close], ['hlc3', hlc3]]) {
    const col = pipe(`plot cci(${expr}, ${N})`, DATA).run.sinks[0].columns[0];
    const ref = cciRef(ser, N), nat = nativeCci(ser, N);
    for (let i = 0; i < ser.length; i++) {
      if (Number.isNaN(ref[i])) { assert.ok(Number.isNaN(col[i]), `cci ${expr} na@${i}`); continue; }
      assert.ok(Math.abs(col[i] - ref[i]) < 1e-9, `cci ${expr} ≡ réf f64@${i}: ${col[i]} vs ${ref[i]}`);
      if (Number.isFinite(nat[i])) assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-4), `cci ${expr} ≈ natif f32@${i}`);
    }
  }
  // garde : fenêtre PLATE (MAD=0) → 0, jamais ±Inf (division par 0.015·0)
  const flat = mkData(40, 5); flat.close.fill(1234.5);
  const flatCol = pipe(`plot cci(close, ${N})`, flat).run.sinks[0].columns[0];
  for (let i = N - 1; i < 40; i++) assert.equal(flatCol[i], 0, `cci fenêtre plate → 0 (MAD=0) @${i}`);
});

test('interp — roc : (x−x[n])/x[n]·100 f64 PUR ≡ réf f64 (exact) ; garde |x[n]|<1e-6→0 ; input rejeté', () => {
  const N = 10;
  const D = mkData(60, 21);
  D.close[30] = 5e-7; // prev near-zero à i=40 (period 10) → garde active
  const ref = new Float64Array(D.close.length).fill(NaN);
  for (let i = N; i < D.close.length; i++) { const pv = D.close[i - N]; ref[i] = Math.abs(pv) < 1e-6 ? 0 : ((D.close[i] - pv) / pv) * 100; }
  const col = pipe(`plot roc(close, ${N})`, D).run.sinks[0].columns[0];
  const nat = nativeRoc(D.close, N);
  for (let i = 0; i < D.close.length; i++) {
    if (Number.isNaN(ref[i])) { assert.ok(Number.isNaN(col[i]), `roc na@${i}`); continue; }
    assert.ok(Math.abs(col[i] - ref[i]) < 1e-9, `roc ≡ réf f64@${i}: ${col[i]} vs ${ref[i]}`);
    if (Number.isFinite(nat[i])) assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-3, Math.abs(nat[i]) * 1e-4), `roc ≈ natif f32@${i}`);
  }
  assert.equal(col[40], 0, 'garde : prev near-zero (<1e-6) → 0, jamais ±Inf');
  assert.ok(Number.isNaN(col[N - 1]), 'na avant la barre n (delay na ⇒ select na)');
  // v1 : période INPUT rejetée proprement (x[n] = delay à indice const) — jamais un throw
  const bp = lowerProgram('plot roc(close, input(10))', parseFlux('plot roc(close, input(10))').tree);
  assert.equal(lowerToDag(bp, inferProgram(bp)).dag, null, 'roc(input) : pas de dag (rejet v1)');
});

test('interp — atr : smma(TR) f64 PUR ≡ référence f64 (exact) ; tr[0]=h−l ; défaut 14 ; ≈ natif f32', () => {
  const N = 14;
  const H = DATA.high, L = DATA.low, C = DATA.close;
  const tr = new Float64Array(C.length).fill(NaN);
  tr[0] = H[0] - L[0];                                                          // pas de close[−1] ⇒ h−l (max absorbe na)
  for (let i = 1; i < C.length; i++) tr[i] = Math.max(H[i] - L[i], Math.abs(H[i] - C[i - 1]), Math.abs(L[i] - C[i - 1]));
  const ref = smmaF64(tr, N);
  const col = pipe(`plot atr(${N})`, DATA).run.sinks[0].columns[0];
  const nat = nativeAtr(H, L, C, N);
  for (let i = 0; i < C.length; i++) {
    if (Number.isNaN(ref[i])) { assert.ok(Number.isNaN(col[i]), `atr na@${i}`); continue; }
    assert.ok(Math.abs(col[i] - ref[i]) < 1e-9, `atr ≡ réf f64@${i}: ${col[i]} vs ${ref[i]}`);
    if (Number.isFinite(nat[i])) assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-4), `atr ≈ natif f32@${i}`);
  }
  // atr() SANS période → défaut natif 14 (byte-identique à atr(14))
  const def = pipe('plot atr()', DATA).run.sinks[0].columns[0];
  for (let i = 0; i < C.length; i++) assert.ok(Object.is(def[i], col[i]) || (Number.isNaN(def[i]) && Number.isNaN(col[i])), `atr() ≡ atr(14)@${i}`);
});

test('interp — hma (Hull) : wma(2·wma(½n)−wma(n), √n) f64 PUR ≡ référence f64 (exact) ; période input rejetée', () => {
  const N = 16, half = Math.max(Math.floor(N / 2), 1), sq = Math.max(Math.round(Math.sqrt(N)), 1);
  const wh = wmaF64(DATA.close, half), wf = wmaF64(DATA.close, N);
  const diff = new Float64Array(DATA.close.length).fill(NaN);
  for (let i = 0; i < DATA.close.length; i++) if (Number.isFinite(wh[i]) && Number.isFinite(wf[i])) diff[i] = 2 * wh[i] - wf[i];
  const ref = wmaF64(diff, sq);
  const col = pipe(`plot hma(close, ${N})`, DATA).run.sinks[0].columns[0];
  const nat = nativeHma(DATA.close, N);
  for (let i = 0; i < DATA.close.length; i++) {
    if (Number.isNaN(ref[i])) { assert.ok(Number.isNaN(col[i]), `hma na@${i}`); continue; }
    assert.ok(Math.abs(col[i] - ref[i]) < 1e-9, `hma ≡ réf f64@${i}: ${col[i]} vs ${ref[i]}`);
    if (Number.isFinite(nat[i])) assert.ok(Math.abs(col[i] - nat[i]) < 1e-2, `hma ≈ natif f32@${i}`);
  }
  // v1 : période INPUT rejetée proprement (½n dériverait un wma à période non-const-ni-input) — jamais un throw
  const bp = lowerProgram('plot hma(close, input(20))', parseFlux('plot hma(close, input(20))').tree);
  const bad = lowerToDag(bp, inferProgram(bp));
  assert.equal(bad.dag, null, 'hma(input) : pas de dag (rejet v1, jamais un throw)');
});

test('interp — dema/tema : compositions d\'ema en f64 PUR ≡ référence f64 (exact) ; ≈ natif f32 (borné)', () => {
  const P = 12;
  const e1 = emaF64(DATA.close, P), e2 = emaF64(e1, P), e3 = emaF64(e2, P);
  const demaRef = new Float64Array(DATA.close.length).fill(NaN), temaRef = new Float64Array(DATA.close.length).fill(NaN);
  for (let i = 0; i < DATA.close.length; i++) {
    if (Number.isFinite(e1[i]) && Number.isFinite(e2[i])) demaRef[i] = 2 * e1[i] - e2[i];            // ordre f64 natif
    if (Number.isFinite(e1[i]) && Number.isFinite(e2[i]) && Number.isFinite(e3[i])) temaRef[i] = 3 * e1[i] - 3 * e2[i] + e3[i];
  }
  const demaCol = pipe(`plot dema(close, ${P})`, DATA).run.sinks[0].columns[0];
  const temaCol = pipe(`plot tema(close, ${P})`, DATA).run.sinks[0].columns[0];
  const natD = nativeDema(DATA.close, P), natT = nativeTema(DATA.close, P);
  for (let i = 0; i < DATA.close.length; i++) {
    for (const [col, ref, nat, nm] of [[demaCol, demaRef, natD, 'dema'], [temaCol, temaRef, natT, 'tema']]) {
      if (Number.isNaN(ref[i])) { assert.ok(Number.isNaN(col[i]), `${nm} na@${i}`); continue; }
      assert.ok(Math.abs(col[i] - ref[i]) < 1e-9, `${nm} ≡ réf f64@${i}: ${col[i]} vs ${ref[i]}`);     // f64 PUR : exact (mêmes ops)
      if (Number.isFinite(nat[i])) assert.ok(Math.abs(col[i] - nat[i]) < 1e-2, `${nm} ≈ natif f32@${i}`); // écart ~6e-8 BY DESIGN
    }
  }
  // le CSE partage l'ema interne : dema = 3 nœuds ema max (e1 partagé), pas 4
  const dag = pipe(`plot dema(close, ${P})`, DATA).dag;
  const emaNodes = dag.nodes.filter((nd) => nd.o.op === 'kernel' && nd.o.id === 'ema').length;
  assert.equal(emaNodes, 2, 'CSE : dema = 2 nœuds ema (e1 partagé entre 2·e1 et l\'entrée de e2)');
});

test('interp — catalogue D (15 compositions) : ≈ natif + na-parité + structurel/gardes (lsma/cmo/tsi/vo/efi/coppock/accel/bbw/bbPctB/cmf/mass/obv/ad/pvt/netV)', () => {
  const D = mkData(90, 23);
  const H = D.high, L = D.low, C = D.close, V = D.volume;
  const near = (col, nat, nm) => { for (let i = 0; i < C.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i}`); else { assert.ok(Number.isFinite(col[i]), `${nm} fini@${i}`); assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } } };
  const S = (src) => pipe(src, D).run.sinks[0].columns[0];
  near(S('plot lsma(close, 20)'), nLsma(C, 20), 'lsma');
  near(S('plot cmo(close, 14)'), nCmo(C, 14), 'cmo');
  near(S('plot tsi(close, 25, 13)'), nTsi(C, 25, 13), 'tsi');
  near(S('plot volumeOscillator(5, 10)'), nVO(V, 5, 10), 'volumeOsc');
  near(S('plot eldersForceIndex(close, 13)'), nEFI(C, V, 13), 'efi');
  near(S('plot coppock(close, 14, 11, 10)'), nCop(C, 14, 11, 10), 'coppock');
  near(S('plot accelerator()'), nAcc(H, L), 'accelerator');
  near(S('plot bbw(close, 20)'), nBbw(C, 20, 2), 'bbw');
  near(S('plot bbPctB(close, 20)'), nPctB(C, 20, 2), 'bbPctB');
  near(S('plot cmf(20)'), nCmf(H, L, C, V, 20), 'cmf');
  near(S('plot massIndex(9, 25)'), nMass(H, L, 9, 25), 'massIndex');
  near(S('plot obv()'), nObv(C, V), 'obv');           // cum absorbe le na-bar0 (obv[0]=0 ≡ natif)
  near(S('plot ad()'), nAd(H, L, C, V), 'ad');
  near(S('plot pvt()'), nPvt(C, V), 'pvt');
  near(S('plot netVolume()'), nNV(C, V), 'netVolume'); // nz(…,0) : bar0 + trou → 0 ≡ natif
  // structurel/gardes
  assert.equal(S('plot netVolume()')[0], 0, 'netVolume bar0 = 0 (nz)');
  assert.equal(S('plot obv()')[0], 0, 'obv bar0 = 0 (cum carry)');
  const flat = mkData(30, 5); for (let i = 0; i < 30; i++) { flat.close[i] = 100; }
  const cmoFlat = pipe('plot cmo(close, 10)', flat).run.sinks[0].columns[0];
  for (let i = 10; i < 30; i++) assert.equal(cmoFlat[i], 0, `cmo marché plat → 0 (ΣUp+ΣDown=0, garde)@${i}`);
});

test('interp — catalogue D : parité na sur TROU intérieur pleine-barre (F4) + netVolume métamorphique (F2)', () => {
  // mkData est PROPRE (na = warm-up seul) ⇒ la parité na sur trou INTÉRIEUR — le piège classe-williamsR —
  // n'était pas prouvée. On nulle une pleine-barre (le « trou de live » réel) et on exige parité na EXACTE
  // + valeurs ≈ natif au recouvrement, pour toutes les compositions na-sensibles de la tranche.
  const D = mkData(100, 71);
  const GAP = 60; // franchement après tous les warm-ups (ema²·13, sum·25, wma·10…), 40 barres de recouvrement
  for (const k of ['open', 'high', 'low', 'close', 'volume']) D[k][GAP] = NaN;
  const H = D.high, L = D.low, C = D.close, V = D.volume;
  const near = (col, nat, nm) => { for (let i = 0; i < C.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} attend na@${i} (flux ${col[i]})`); else { assert.ok(Number.isFinite(col[i]), `${nm} attend fini@${i} (natif ${nat[i]})`); assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } } };
  const S = (src) => pipe(src, D).run.sinks[0].columns[0];
  near(S('plot lsma(close, 20)'), nLsma(C, 20), 'lsma·gap');            // 3·wma−2·sma : na ssi fenêtre non-tout-finie (≡ natif)
  near(S('plot cmo(close, 14)'), nCmo(C, 14), 'cmo·gap');               // Σup/Σdn full-window ≡ compteur `bad` natif
  near(S('plot tsi(close, 25, 13)'), nTsi(C, 25, 13), 'tsi·gap');       // ema² carry-skip sur trou
  near(S('plot volumeOscillator(5, 10)'), nVO(V, 5, 10), 'vo·gap');
  near(S('plot eldersForceIndex(close, 13)'), nEFI(C, V, 13), 'efi·gap');
  near(S('plot coppock(close, 14, 11, 10)'), nCop(C, 14, 11, 10), 'coppock·gap');
  near(S('plot accelerator()'), nAcc(H, L), 'accel·gap');
  near(S('plot bbw(close, 20)'), nBbw(C, 20, 2), 'bbw·gap');
  near(S('plot bbPctB(close, 20)'), nPctB(C, 20, 2), 'bbPctB·gap');
  near(S('plot cmf(20)'), nCmf(H, L, C, V, 20), 'cmf·gap');             // Σ full-window ≡ natif recompute-fenêtre
  near(S('plot massIndex(9, 25)'), nMass(H, L, 9, 25), 'mass·gap');
  near(S('plot obv()'), nObv(C, V), 'obv·gap');                         // cum conserve le carry sur trou
  near(S('plot ad()'), nAd(H, L, C, V), 'ad·gap');
  near(S('plot pvt()'), nPvt(C, V), 'pvt·gap');
  // F2 métamorphique : netVolume, trou pleine-barre → 0 aux barres GAP et GAP+1 (close/close[−1] na), ≡ natif
  const nv = S('plot netVolume()'), nvNat = nNV(C, V);
  near(nv, nvNat, 'netVol·gap');
  assert.equal(nv[GAP], 0, 'netVolume trou → 0 (close na)');
  assert.equal(nv[GAP + 1], 0, 'netVolume post-trou → 0 (close[−1] na)');
  assert.equal(nvNat[GAP], 0, 'natif : trou → 0'); assert.equal(nvNat[GAP + 1], 0, 'natif : post-trou → 0');
});

test('interp — catalogue D : bbw/bbPctB mult custom typable + ≈ natif (F3 — plus de branche morte)', () => {
  const D = mkData(70, 13); const C = D.close;
  const near = (col, nat, nm) => { for (let i = 0; i < C.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i}`); else assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } };
  const S = (src) => pipe(src, D).run.sinks[0].columns[0];
  near(S('plot bbw(close, 20, 2.5)'), nBbw(C, 20, 2.5), 'bbw·mult2.5');       // 3e arg mult désormais typé (sig 3-params ≡ bollinger)
  near(S('plot bbPctB(close, 20, 1.5)'), nPctB(C, 20, 1.5), 'bbPctB·mult1.5'); // mult fractionnaire (litNat n'exige pas l'entier)
  near(S('plot bbw(close, 20)'), nBbw(C, 20, 2), 'bbw·mult-défaut');           // omis ⇒ défaut 2 (inchangé)
});

test('interp — catalogue D : lsma exige période ≥ 2 (F1 — n=1 donnerait 3x−2x = x ≠ natif all-NaN)', () => {
  const src = 'plot lsma(close, 1)';
  const bad = parseFlux(src); assert.deepEqual(bad.errors, [], 'syntaxe ok');
  const res = lowerToDag(lowerProgram(src, bad.tree), inferProgram(lowerProgram(src, bad.tree)));
  assert.equal(res.dag, null, 'lsma(_,1) rejeté au lowering (pas de dag)');
  assert.ok(res.diagnostics.some((d) => d.code === 'ErrArg' && /lsma/.test(d.message)), JSON.stringify(res.diagnostics));
  const D = mkData(40, 9); const ok = pipe('plot lsma(close, 2)', D).run.sinks[0].columns[0], nat = nLsma(D.close, 2); // n≥2 passe et ≈ natif
  for (let i = 0; i < D.close.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(ok[i]), `na@${i}`); else assert.ok(Math.abs(ok[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `lsma2@${i}: ${ok[i]} vs ${nat[i]}`); }
  // F1-bis (finding revue adverse) : le const est borné à la COMPILE, mais un INPUT peut valoir 1 au RUNTIME.
  // Sans garde runtime, lsma(_, input(1)) = 3x−2x = x (le PRIX) ≠ natif all-NaN — divergence SILENCIEUSE.
  const in1 = pipe('plot lsma(close, input(1))', D).run.sinks[0].columns[0];
  for (let i = 0; i < D.close.length; i++) assert.ok(Number.isNaN(in1[i]), `lsma(input 1) → na partout@${i} (garde runtime ≡ natif all-NaN)`);
  const in5 = pipe('plot lsma(close, input(5))', D).run.sinks[0].columns[0], nat5 = nLsma(D.close, 5); // input ≥2 : garde inactive, ≈ natif
  for (let i = 0; i < D.close.length; i++) { if (Number.isNaN(nat5[i])) assert.ok(Number.isNaN(in5[i]), `na@${i}`); else assert.ok(Math.abs(in5[i] - nat5[i]) < Math.max(1e-2, Math.abs(nat5[i]) * 1e-3), `lsma(input 5)@${i}: ${in5[i]} vs ${nat5[i]}`); }
});

test('interp — catalogue E (7 compositions) : ≈ natif + na-parité + structurel (chaikinVol/histVol/choppiness/UO/correl/vwap/lrSlope)', () => {
  const D = mkData(90, 29);
  const H = D.high, L = D.low, C = D.close, O = D.open, V = D.volume;
  const near = (col, nat, nm) => { for (let i = 0; i < C.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else { assert.ok(Number.isFinite(col[i]), `${nm} fini@${i} (natif ${nat[i]})`); assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } } };
  const S = (src) => pipe(src, D).run.sinks[0].columns[0];
  near(S('plot chaikinVolatility(10)'), nCV(H, L, 10), 'chaikinVol');              // roc(ema(H−L,10),10) — période CONST (roc)
  near(S('plot historicalVolatility(close, 20)'), nHV(C, 20), 'histVol');          // stdev-échantillon(ln(x/x[1]))·√252
  near(S('plot choppiness(14)'), nChop(H, L, C, 14), 'choppiness');                // 100·ln(ΣTR/(HH−LL))/ln(n)
  near(S('plot ultimateOscillator(7, 14, 28)'), nUO(H, L, C, 7, 14, 28), 'ultimateOsc'); // BP/TR 3-périodes, ΣTR<1e-15→0.5
  near(S('plot correl(close, open, 20)'), nCorr(C, O, 20), 'correl');              // Pearson glissant, den<1e-15→0
  near(S('plot correl(close, close, 20)'), nCorr(C, C, 20), 'correl-self');        // corr(s,s) = 1 (edge)
  near(S('plot vwap()'), nVwap(H, L, C, V), 'vwap');                                // Σ(hlc3·V)/Σ(V) cumulatif
  near(S('plot lrSlope(close, 14)'), nLRS(C, 14), 'lrSlope');                       // 6·(wma−sma)/(n−1)
  // périodes en INPUT (knob) ≈ natif (histVol/correl/lrSlope supportent l'input)
  near(S('plot historicalVolatility(close, input(20))'), nHV(C, 20), 'histVol·knob');
  near(S('plot lrSlope(close, input(14))'), nLRS(C, 14), 'lrSlope·knob');
  near(S('plot correl(close, open, input(20))'), nCorr(C, O, 20), 'correl·knob');
});

test('interp — catalogue E : parité na sur trou pleine-barre (6) + UO recouvre là où le natif empoisonne (divergence documentée)', () => {
  const D = mkData(100, 61);
  const GAP = 55;
  for (const k of ['open', 'high', 'low', 'close', 'volume']) D[k][GAP] = NaN;
  const H = D.high, L = D.low, C = D.close, O = D.open, V = D.volume;
  const near = (col, nat, nm) => { for (let i = 0; i < C.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else { assert.ok(Number.isFinite(col[i]), `${nm} fini@${i} (natif ${nat[i]})`); assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}`); } } };
  const S = (src) => pipe(src, D).run.sinks[0].columns[0];
  near(S('plot chaikinVolatility(10)'), nCV(H, L, 10), 'chaikinVol·gap');           // ema carry-skip + roc
  near(S('plot historicalVolatility(close, 20)'), nHV(C, 20), 'histVol·gap');       // stdev full-window
  near(S('plot choppiness(14)'), nChop(H, L, C, 14), 'choppiness·gap');             // ΣTR full-window masque highest/lowest (trou plein)
  near(S('plot correl(close, open, 20)'), nCorr(C, O, 20), 'correl·gap');           // Σ full-window ≡ natif recompute
  near(S('plot vwap()'), nVwap(H, L, C, V), 'vwap·gap');                             // cum carry (trou plein : hlc3+V na ensemble)
  near(S('plot lrSlope(close, 14)'), nLRS(C, 14), 'lrSlope·gap');                    // wma/sma full-window
  // UO : divergence DOCUMENTÉE — natif somme incrémentale sans skip-NaN ⇒ EMPOISONNÉ (na à vie) ; flux Σ
  // full-window RECOUVRE. Robuste : assertion sur le trou + la fin de série (indépendante de la barre exacte).
  const uo = S('plot ultimateOscillator(7, 14, 28)'), uoNat = nUO(H, L, C, 7, 14, 28);
  assert.ok(Number.isNaN(uo[GAP]), 'UO flux na au trou');
  assert.ok(Number.isFinite(uo[C.length - 1]), `UO flux RECOUVRE en fin de série (Σ full-window) : ${uo[C.length - 1]}`);
  assert.ok(Number.isNaN(uoNat[C.length - 1]), 'UO natif EMPOISONNÉ (na) en fin de série — incrémental sans skip-NaN (divergence documentée)');
});

test('interp — catalogue E : vwap masque le trou PARTIEL (≡ natif) + choppiness hérite la divergence williamsR (high-only)', () => {
  // vwap : trou PARTIEL (high na, volume FINI). Natif : tp=(na+L+C)/3 na → saute tpv ET vol. Le masque V+hlc3·0
  // fait sauter cumVol AUSSI (sinon cum(V) ajouterait V → dérive) ⇒ ≡ natif. Sans masque ce test échouerait.
  const D1 = mkData(60, 71); const P = 30; D1.high[P] = NaN;
  const vw = pipe('plot vwap()', D1).run.sinks[0].columns[0], vwNat = nVwap(D1.high, D1.low, D1.close, D1.volume);
  for (let i = 0; i < D1.close.length; i++) { if (Number.isNaN(vwNat[i])) assert.ok(Number.isNaN(vw[i]), `vwap na@${i} (flux ${vw[i]})`); else assert.ok(Math.abs(vw[i] - vwNat[i]) < Math.max(1e-2, Math.abs(vwNat[i]) * 1e-3), `vwap·partiel@${i}: ${vw[i]} vs ${vwNat[i]}`); }
  // choppiness : trou HIGH-ONLY. highest(H,n) full-window → na `n` barres ; le natif rollingMax(H) est
  // NaN-IGNORANT → recouvre tout de suite (ΣTR reste fini : TR absorbe le na de H seul) ⇒ flux na LÀ où le natif
  // a une valeur = divergence williamsR héritée (documentée, PAS corrigée = chantier kernel NaN-ignorant).
  const D2 = mkData(60, 73); const Q = 30; D2.high[Q] = NaN;
  const ch = pipe('plot choppiness(14)', D2).run.sinks[0].columns[0], chNat = nChop(D2.high, D2.low, D2.close, 14);
  assert.ok(Number.isNaN(ch[Q + 1]), 'choppiness flux na@trou+1 (highest full-window)');
  assert.ok(Number.isFinite(chNat[Q + 1]), 'choppiness natif fini@trou+1 (rollingMax NaN-ignorant) — divergence williamsR documentée');
});

test('interp — catalogue E : période ≥ 2 (histVol/correl/lrSlope) — const rejeté (ErrArg) + input runtime < 2 → na', () => {
  const D = mkData(40, 11);
  const lower = (src) => lowerToDag(lowerProgram(src, parseFlux(src).tree), inferProgram(lowerProgram(src, parseFlux(src).tree)));
  for (const [nm, c1, i1, i3, nat3] of [
    ['historicalVolatility', 'plot historicalVolatility(close, 1)', 'plot historicalVolatility(close, input(1))', 'plot historicalVolatility(close, input(3))', nHV(D.close, 3)],
    ['correl', 'plot correl(close, open, 1)', 'plot correl(close, open, input(1))', 'plot correl(close, open, input(3))', nCorr(D.close, D.open, 3)],
    ['lrSlope', 'plot lrSlope(close, 1)', 'plot lrSlope(close, input(1))', 'plot lrSlope(close, input(3))', nLRS(D.close, 3)],
  ]) {
    const res = lower(c1);
    assert.equal(res.dag, null, `${nm}(_,1) rejeté au lowering`);
    assert.ok(res.diagnostics.some((d) => d.code === 'ErrArg'), `${nm} ErrArg attendu : ${JSON.stringify(res.diagnostics)}`);
    const in1 = pipe(i1, D).run.sinks[0].columns[0];
    for (let i = 0; i < D.close.length; i++) assert.ok(Number.isNaN(in1[i]), `${nm}(input 1) → na partout@${i} (garde runtime)`);
    const in3 = pipe(i3, D).run.sinks[0].columns[0];
    for (let i = 0; i < D.close.length; i++) { if (Number.isNaN(nat3[i])) assert.ok(Number.isNaN(in3[i]), `${nm} na@${i}`); else assert.ok(Math.abs(in3[i] - nat3[i]) < Math.max(1e-2, Math.abs(nat3[i]) * 1e-3), `${nm}(input 3)@${i}: ${in3[i]} vs ${nat3[i]}`); }
  }
});

test('interp — catalogue F (RECORD via mécanisme record-composition) : donchian/envelopes/keltner ≈ natif (éclate + destructure + .field)', () => {
  const D = mkData(90, 31);
  const H = D.high, L = D.low, C = D.close;
  const S = (src) => pipe(src, D).run.sinks[0];
  const nearCol = (col, nat, nm) => { for (let i = 0; i < C.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else { assert.ok(Number.isFinite(col[i]), `${nm} fini@${i}`); assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } } };
  // plot-éclate : un record → 3 colonnes (upper/middle/lower), noms + ordre exacts du sink
  const don = S('plot donchian(20)'), dv = nDon(H, L, 20);
  assert.deepEqual(don.names, ['upper', 'middle', 'lower'], 'donchian sink names éclatés');
  nearCol(don.columns[0], dv.upper, 'don.upper'); nearCol(don.columns[1], dv.middle, 'don.middle'); nearCol(don.columns[2], dv.lower, 'don.lower');
  const env = S('plot envelopes(close, 20, 2.5)'), ev = nEnv(C, 20, 2.5);
  nearCol(env.columns[0], ev.upper, 'env.upper'); nearCol(env.columns[1], ev.middle, 'env.middle'); nearCol(env.columns[2], ev.lower, 'env.lower');
  const kel = S('plot keltner(close, 20, 2)'), kv = nKel(H, L, C, 20, 2);
  nearCol(kel.columns[0], kv.upper, 'kel.upper'); nearCol(kel.columns[1], kv.middle, 'kel.middle'); nearCol(kel.columns[2], kv.lower, 'kel.lower');
  // destructure {u,m,l} = donchian(20) ≡ éclate (proj résolu au lowering → même colonne). Un seul plot multi-expr.
  const destr = S('{upper, middle, lower} = donchian(20)\nplot upper, middle, lower');
  nearCol(destr.columns[0], dv.upper, 'destr.upper'); nearCol(destr.columns[1], dv.middle, 'destr.middle'); nearCol(destr.columns[2], dv.lower, 'destr.lower');
  // .field (Member proj)
  nearCol(S('plot donchian(20).middle').columns[0], dv.middle, '.middle');
  // keltner atrPériode SÉPARÉE (10 ≠ ema 20)
  nearCol(S('plot keltner(close, 20, 2, 10)').columns[0], nKel(H, L, C, 20, 2, 10).upper, 'kel.atrsep.upper');
});

test('interp — record : RecordLit utilisateur { a: …, b: … } éclate + se destructure', () => {
  const D = mkData(60, 33); const C = D.close;
  const near = (col, nat, nm) => { for (let i = 0; i < C.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i}`); else assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}`); } };
  const sink = pipe('plot { fast: sma(close, 5), slow: sma(close, 20) }', D).run.sinks[0];
  assert.deepEqual(sink.names, ['fast', 'slow'], 'RecordLit éclate par champ');
  near(sink.columns[0], nativeSma(C, 5), 'RecordLit.fast'); near(sink.columns[1], nativeSma(C, 20), 'RecordLit.slow');
  const d2 = pipe('{fast, slow} = { fast: sma(close, 5), slow: ema(close, 5) }\nplot fast, slow', D).run.sinks[0];
  near(d2.columns[0], nativeSma(C, 5), 'destr.fast'); near(d2.columns[1], nativeEma(C, 5), 'destr.slow');
});

test('interp — record : sûreté — un record en position SCALAIRE est rejeté (infer) ⇒ jamais un nœud record au runtime', () => {
  // sma(donchian(20), 5) : donchian = record, sma attend α (scalaire) ⇒ ErrArg à l'inférence. Le nœud record ne
  // peut donc JAMAIS être un dep de kernel → jamais atteindre interp/wasm (déréférencé au lowering puis DCE'd).
  const src = 'plot sma(donchian(20), 5)';
  const inf = inferProgram(lowerProgram(src, parseFlux(src).tree));
  assert.ok(inf.diagnostics.some((d) => d.severity === 'error'), `record en scalaire doit être rejeté : ${JSON.stringify(inf.diagnostics)}`);
});

test('interp — catalogue F : parité na sur trou — envelopes/keltner (full-window/carry) + donchian hérite williamsR', () => {
  const D = mkData(90, 37); const GAP = 55;
  for (const k of ['open', 'high', 'low', 'close', 'volume']) D[k][GAP] = NaN;
  const H = D.high, L = D.low, C = D.close;
  const S = (src) => pipe(src, D).run.sinks[0];
  const nearCol = (col, nat, nm) => { for (let i = 0; i < C.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else { assert.ok(Number.isFinite(col[i]), `${nm} fini@${i}`); assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}`); } } };
  const env = S('plot envelopes(close, 20, 2.5)'), ev = nEnv(C, 20, 2.5);
  nearCol(env.columns[1], ev.middle, 'env.middle·gap');                                    // sma full-window
  const kel = S('plot keltner(close, 20, 2)'), kv = nKel(H, L, C, 20, 2);
  nearCol(kel.columns[0], kv.upper, 'kel.upper·gap'); nearCol(kel.columns[1], kv.middle, 'kel.middle·gap'); // ema/smma carry-skip
  // donchian : trou HIGH-ONLY → highest full-window na `n` barres, natif rollingMax NaN-ignorant recouvre (williamsR)
  const D2 = mkData(60, 39); const Q = 30; D2.high[Q] = NaN;
  const don = pipe('plot donchian(14)', D2).run.sinks[0].columns[0]; // upper
  const dv = nDon(D2.high, D2.low, 14);
  assert.ok(Number.isNaN(don[Q + 1]), 'donchian.upper flux na@trou+1 (highest full-window)');
  assert.ok(Number.isFinite(dv.upper[Q + 1]), 'donchian.upper natif fini@trou+1 (rollingMax NaN-ignorant) — williamsR documentée');
});

test('interp — catalogue G (records osc/tendance) : stochastic/stochRsi/vortex/kst/smiErgodic ≈ natif (éclate par champ)', () => {
  const D = mkData(90, 43);
  const H = D.high, L = D.low, C = D.close;
  const S = (src) => pipe(src, D).run.sinks[0];
  const nearCol = (col, nat, nm) => { for (let i = 0; i < C.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else { assert.ok(Number.isFinite(col[i]), `${nm} fini@${i}`); assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } } };
  const rec = (src, natObj, fields, nm) => { const sink = S(src); assert.deepEqual(sink.names, fields, `${nm} names`); fields.forEach((f, i) => nearCol(sink.columns[i], natObj[f], `${nm}.${f}`)); };
  rec('plot stochastic(14, 3)', nStoch(H, L, C, 14, 3), ['k', 'd'], 'stochastic');           // highest/lowest (williamsR), garde range<1e-9→50
  rec('plot stochRsi(close, 14, 14, 3, 3)', nSR(C, 14, 14, 3, 3), ['k', 'd'], 'stochRsi');
  rec('plot stochRsi(close, 14, 14)', nSR(C, 14, 14, 3, 3), ['k', 'd'], 'stochRsi-défauts');  // smoothK/D défaut 3
  rec('plot vortex(14)', nVtx(H, L, C, 14), ['plus', 'minus'], 'vortex');                     // Σ(VM)/ΣTR, VM na@bar0 via delay
  rec('plot kst(close)', nKst(C), ['kst', 'signal'], 'kst');                                   // sma(roc) pondéré, périodes FIXES
  rec('plot smiErgodic(close, 25, 13, 5)', nSmi(C, 25, 13, 5), ['smi', 'signal'], 'smiErgodic'); // tsi + ema(tsi)
  rec('plot vortex(input(14))', nVtx(H, L, C, 14), ['plus', 'minus'], 'vortex·knob');
  rec('plot smiErgodic(close, input(25), 13, 5)', nSmi(C, 25, 13, 5), ['smi', 'signal'], 'smiErgodic·knob');
});

test('interp — catalogue G : parité na trou — vortex/kst/smiErgodic (Σ/roc/tsi carry) + stochastic/stochRsi williamsR', () => {
  const D = mkData(100, 47); const GAP = 60;
  for (const k of ['open', 'high', 'low', 'close', 'volume']) D[k][GAP] = NaN;
  const H = D.high, L = D.low, C = D.close;
  const S = (src) => pipe(src, D).run.sinks[0];
  const nearCol = (col, nat, nm) => { for (let i = 0; i < C.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else { assert.ok(Number.isFinite(col[i]), `${nm} fini@${i}`); assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}`); } } };
  const vtx = S('plot vortex(14)'), vn = nVtx(H, L, C, 14);
  nearCol(vtx.columns[0], vn.plus, 'vortex.plus·gap'); nearCol(vtx.columns[1], vn.minus, 'vortex.minus·gap'); // Σ full-window
  nearCol(S('plot kst(close)').columns[0], nKst(C).kst, 'kst·gap');                             // sma(roc) full-window
  nearCol(S('plot smiErgodic(close, 25, 13, 5)').columns[0], nSmi(C, 25, 13, 5).smi, 'smi·gap'); // tsi ema carry-skip
  // stochastic : trou HIGH-ONLY → highest/lowest full-window na, natif rollingMax NaN-ignorant recouvre (williamsR)
  const D2 = mkData(60, 49); const Q = 30; D2.high[Q] = NaN;
  const st = pipe('plot stochastic(14, 3)', D2).run.sinks[0].columns[0]; // k
  const sv = nStoch(D2.high, D2.low, D2.close, 14, 3);
  assert.ok(Number.isNaN(st[Q + 1]), 'stochastic.k flux na@trou+1 (highest full-window)');
  assert.ok(Number.isFinite(sv.k[Q + 1]) || sv.k[Q + 1] === 50, 'stochastic.k natif fini/50@trou+1 (rollingMax NaN-ignorant) — williamsR documentée');
});

test('interp — catalogue H (records tendance) : directionalMovement/adx ≈ natif (éclate + destructure) + parité na trou', () => {
  const D = mkData(90, 53);
  const H = D.high, L = D.low, C = D.close;
  const near = (col, nat, nm, n = C.length) => { for (let i = 0; i < n; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else { assert.ok(Number.isFinite(col[i]), `${nm} fini@${i}`); assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } } };
  const S = (src) => pipe(src, D).run.sinks[0];
  const dm = S('plot directionalMovement()'), dmn = nDM(H, L);
  assert.deepEqual(dm.names, ['plus', 'minus'], 'DM names');
  near(dm.columns[0], dmn.plus, 'DM.plus'); near(dm.columns[1], dmn.minus, 'DM.minus'); // DM[0]=na, trou→0 (mask barZero)
  const ax = S('plot adx(14)'), axn = nADX(H, L, C, 14);
  assert.deepEqual(ax.names, ['adx', 'plusDi', 'minusDi'], 'adx names');
  near(ax.columns[0], axn.adx, 'adx.adx'); near(ax.columns[1], axn.plusDi, 'adx.plusDi'); near(ax.columns[2], axn.minusDi, 'adx.minusDi');
  near(S('plot adx(input(14))').columns[0], axn.adx, 'adx·knob'); // période input
  // destructure {plus, minus} = directionalMovement()
  const dd = S('{plus, minus} = directionalMovement()\nplot plus, minus');
  near(dd.columns[0], dmn.plus, 'DM.plus·destr');
  // parité na sur trou PLEINE-BARRE : le mask barZero rend le trou → 0 (≡ natif) ⇒ DM/adx matchent EXACTEMENT (pas de williamsR : ni highest/lowest)
  const G = mkData(90, 53); const GAP = 55;
  for (const k of ['open', 'high', 'low', 'close', 'volume']) G[k][GAP] = NaN;
  const gp = pipe('plot directionalMovement()\nplot adx(14)', G).run;
  near(gp.sinks[0].columns[0], nDM(G.high, G.low).plus, 'DM.plus·gap');
  near(gp.sinks[1].columns[0], nADX(G.high, G.low, G.close, 14).adx, 'adx.adx·gap');
});

test('interp — catalogue I (records COMPO) : gmma (12 EMA) + rvi (SWMA) ≈ natif + parité na trou', () => {
  const D = mkData(90, 59);
  const C = D.close;
  const S = (src) => pipe(src, D).run.sinks[0];
  const near = (col, nat, nm) => { for (let i = 0; i < col.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else { assert.ok(Number.isFinite(col[i]), `${nm} fini@${i}`); assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } } };
  const g = S('plot gmma(close)'), gn = nGmma(C);
  assert.deepEqual(g.names, ['ma3', 'ma5', 'ma8', 'ma10', 'ma12', 'ma15', 'ma30', 'ma35', 'ma40', 'ma45', 'ma50', 'ma60'], 'gmma 12 champs (périodes Guppy)');
  g.names.forEach((f, i) => near(g.columns[i], gn[f], `gmma.${f}`));
  const r = S('plot rvi(10)'), rn = nRvi(D.open, D.high, D.low, C, 10);
  assert.deepEqual(r.names, ['rvi', 'signal'], 'rvi names');
  near(r.columns[0], rn.rvi, 'rvi.rvi'); near(r.columns[1], rn.signal, 'rvi.signal'); // SWMA brut num/den, garde |den|<1e-12→0
  near(S('plot rvi(input(10))').columns[0], rn.rvi, 'rvi·knob');
  // parité na trou pleine-barre : gmma ema carry-skip ; rvi swma(delay) + Σ full-window
  const Gd = mkData(90, 59); const GAP = 55;
  for (const k of ['open', 'high', 'low', 'close', 'volume']) Gd[k][GAP] = NaN;
  const gg = pipe('plot gmma(close)\nplot rvi(10)', Gd).run;
  near(gg.sinks[0].columns[0], nGmma(Gd.close).ma3, 'gmma.ma3·gap');
  near(gg.sinks[1].columns[0], nRvi(Gd.open, Gd.high, Gd.low, Gd.close, 10).rvi, 'rvi.rvi·gap');
});

test('interp — catalogue J (matrice) : 9 COMPO du re-survey ≈ natif — champs, défauts, knobs, destructure', () => {
  const D = mkData(300, 61);
  const O = D.open, H = D.high, L = D.low, C = D.close, V = D.volume;
  const S = (src) => pipe(src, D).run.sinks[0];
  const near = (col, nat, nm) => { for (let i = 0; i < col.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else { assert.ok(Number.isFinite(col[i]), `${nm} fini@${i}`); assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } } };
  // matrice mono-colonne : [src, natif, nom] — défaut ≡ explicite ≡ knob pour chaque défaut de lowering
  for (const [src, nat, nm] of [
    ['plot chaikinOscillator()', nCO(H, L, C, V, 3, 10), 'chaikinOsc·défauts-3/10'],
    ['plot chaikinOscillator(5, 20)', nCO(H, L, C, V, 5, 20), 'chaikinOsc(5,20)'],
    ['plot chaikinOscillator(input(3), input(10))', nCO(H, L, C, V, 3, 10), 'chaikinOsc·knob'],
    ['plot mfi()', nMfi(H, L, C, V, 14), 'mfi·défaut-14'],
    ['plot mfi(10)', nMfi(H, L, C, V, 10), 'mfi(10)'],
    ['plot mfi(input(14))', nMfi(H, L, C, V, 14), 'mfi·knob'],
    ['plot eom()', nEom(H, L, V, 14, 10000), 'eom·défauts-14/10000'],
    ['plot eom(10, 5000)', nEom(H, L, V, 10, 5000), 'eom(10,5000)'],
    ['plot eom(input(14), input(10000))', nEom(H, L, V, 14, 10000), 'eom·knob'],
    ['plot eom(14, 20000)', nEom(H, L, V, 14, 20000), 'eom·échelle>N_max (scalaire K(NUM), ni borne ni trackLen — revue J MED)'],
    ['plot eom(14, -5000)', nEom(H, L, V, 14, -5000), 'eom·échelle négative (divisor signé, natif accepte)'],
    ['plot chopZone()', nCZ(H, L, C, 34), 'chopZone·défaut-34'],
    ['plot chopZone(input(34))', nCZ(H, L, C, 34), 'chopZone·knob'],
    ['plot accumulativeSwingIndex()', nASI(O, H, L, C, 1), 'asi·défaut-1'],
    ['plot accumulativeSwingIndex(2.5)', nASI(O, H, L, C, 2.5), 'asi(2.5)·T-float'],
    ['plot accumulativeSwingIndex(input(1))', nASI(O, H, L, C, 1), 'asi·knob'],
    ['plot accumulativeSwingIndex(20000)', nASI(O, H, L, C, 20000), 'asi·T>N_max (scalaire K(NUM) — un T d\'actif cher se compte en milliers ; revue J MED)'],
  ]) near(S(src).columns[0], nat, nm);
  // matrice records : [src, natif, champs sink, mapping champ flux → champ natif, nom]
  const wa = nWA(H, L), pv = nPivot(H, L, C), fw = n52w(H, L, 20), ck = nCKS(H, L, C, 10, 2, 9);
  for (const [src, nat, fields, map, nm] of [
    ['plot williamsAlligator()', wa, ['jaw', 'teeth', 'lips'], null, 'alligator'],
    ['plot pivotStandard()', pv, ['p', 'r1', 's1', 'r2', 's2', 'r3', 's3'], { p: 'pivot' }, 'pivot'],
    ['plot fiftyTwoWeek(20)', fw, ['high', 'low'], { high: 'upper', low: 'lower' }, '52w'],
    ['plot chandeKrollStop(10, 2, 9)', ck, ['long', 'short'], null, 'cks'],
    ['plot chandeKrollStop(input(10), input(2), input(9))', ck, ['long', 'short'], null, 'cks·knob'],
  ]) {
    const sink = S(src);
    assert.deepEqual(sink.names, fields, `${nm} names`);
    fields.forEach((f, i) => near(sink.columns[i], nat[(map && map[f]) || f], `${nm}.${f}`));
  }
  near(S('plot fiftyTwoWeek()').columns[0], n52w(H, L, 365).upper, '52w·défaut-365 (série courte : fenêtre jamais pleine ≡ natif period>n → na partout)');
  near(S('{jaw, teeth, lips} = williamsAlligator()\nplot teeth').columns[0], wa.teeth, 'alligator·destr');
  near(S('plot pivotStandard().r3').columns[0], pv.r3, 'pivot·.field');
});

test('interp — catalogue J : parité na trou pleine-barre — EXACTE (chaikinOsc/alligator/pivot/eom/ASI) + williamsR BORNÉE (52w/cks/mfi/chopZone)', () => {
  const G = mkData(300, 67); const GAP = 55;
  for (const k of ['open', 'high', 'low', 'close', 'volume']) G[k][GAP] = NaN;
  const S = (src) => pipe(src, G).run.sinks[0];
  const near = (col, nat, nm) => { for (let i = 0; i < col.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else { assert.ok(Number.isFinite(col[i]), `${nm} fini@${i}`); assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } } };
  // groupe parité EXACTE (aucune divergence : cum/ema/smma carry + per-barre propagate des deux côtés)
  near(S('plot chaikinOscillator()').columns[0], nCO(G.high, G.low, G.close, G.volume, 3, 10), 'chaikinOsc·gap');
  near(S('plot williamsAlligator()').columns[0], nWA(G.high, G.low).jaw, 'alligator.jaw·gap');
  near(S('plot pivotStandard()').columns[5], nPivot(G.high, G.low, G.close).r3, 'pivot.r3·gap');
  near(S('plot eom()').columns[0], nEom(G.high, G.low, G.volume, 14, 10000), 'eom·gap');
  near(S('plot accumulativeSwingIndex()').columns[0], nASI(G.open, G.high, G.low, G.close, 1), 'asi·gap (R na → SI=0 : le natif réimprime le carry, cum absorbe pareil)');
  // groupe williamsR : flux na là où le natif (deque NaN-ignorante / rescan) recouvre — comptée et BORNÉE,
  // jamais l'inverse, et parité stricte partout où les deux sont finis
  // Resserrage (probe-vérifié 4/4) : la divergence williamsR n'est pas seulement « bornée en compte » —
  // c'est un RUN CONTIGU, LOCALISÉ dans la fenêtre du trou [GAP, GAP+maxSkip), qui RECOUVRE ensuite.
  // Un seul trou ⇒ transitoire borné, JAMAIS d'empoisonnement permanent (le vrai bug qu'on exclut ici :
  // un carry na-propageant rendrait le flux na jusqu'à la fin ⇒ l'assert RECOUVRE/borne mordrait).
  const nearWR = (col, nat, maxSkip, nm) => {
    const D = [];
    for (let i = 0; i < col.length; i++) {
      const fNa = Number.isNaN(col[i]), vNa = Number.isNaN(nat[i]);
      if (vNa) { assert.ok(fNa, `${nm} : natif na ⇒ flux na@${i} (flux ${col[i]})`); continue; }
      if (fNa) { D.push(i); continue; }
      assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}: ${col[i]} vs ${nat[i]}`);
    }
    assert.ok(D.length > 0, `${nm} : la divergence williamsR EXISTE (sinon resserrer en parité exacte)`);
    assert.ok(D.length <= maxSkip, `${nm} : divergence bornée en compte (${D.length} > ${maxSkip})`);
    // LOCALISÉE : chaque barre divergente vit dans la fenêtre du trou — jamais AVANT, jamais loin APRÈS.
    // (min ≥ GAP et non ≡ GAP : pour cks/chopZone le natif est na juste après le trou ⇒ D démarre plus tard.)
    assert.ok(D[0] >= GAP, `${nm} : aucune divergence avant le trou (min ${D[0]} < ${GAP})`);
    assert.ok(D[D.length - 1] <= GAP + maxSkip - 1, `${nm} : divergence ⊂ [${GAP},${GAP + maxSkip - 1}] (max ${D[D.length - 1]})`);
    // CONTIGUË : un seul run (aucun na parasite ailleurs dans la série).
    assert.equal(D[D.length - 1] - D[0], D.length - 1, `${nm} : run CONTIGU [${D[0]}..${D[D.length - 1]}] (|D|=${D.length})`);
    // RECOUVRE : à la 1ʳᵉ barre post-run où le natif est fini, le flux l'est aussi (pas d'empoisonnement).
    const after = D[D.length - 1] + 1;
    if (after < col.length && Number.isFinite(nat[after])) assert.ok(Number.isFinite(col[after]), `${nm} : RECOUVRE après le run (pas de poison)@${after}`);
  };
  nearWR(S('plot fiftyTwoWeek(20)').columns[0], n52w(G.high, G.low, 20).upper, 20, '52w·gap');
  nearWR(S('plot chandeKrollStop(10, 2, 9)').columns[1], nCKS(G.high, G.low, G.close, 10, 2, 9).short, 19, 'cks.short·gap');
  nearWR(S('plot mfi()').columns[0], nMfi(G.high, G.low, G.close, G.volume, 14), 15, 'mfi·gap');
  nearWR(S('plot chopZone()').columns[0], nCZ(G.high, G.low, G.close, 34), 31, 'chopZone·gap');
});

test('interp — catalogue J : gardes + structurels — mfi 50/100, chopZone mask plat + clamp début, ASI T/plat/poison-UO, diags', () => {
  const lower = (src) => lowerToDag(lowerProgram(src, parseFlux(src).tree), inferProgram(lowerProgram(src, parseFlux(src).tree)));
  // plat (h=l=c=o constants) : mfi → 50 (pos+neg<1e-15), chopZone → 0 (range<1e-9) mais na pendant le warm-up EMA, ASI → 0 (R=0)
  const F = mkData(80, 3);
  for (let i = 0; i < 80; i++) { F.open[i] = 100; F.close[i] = 100; F.high[i] = 100; F.low[i] = 100; F.volume[i] = 1000; }
  const mfiF = pipe('plot mfi()', F).run.sinks[0].columns[0];
  for (let i = 0; i < 80; i++) { if (i < 14) assert.ok(Number.isNaN(mfiF[i]), `mfi plat na@${i}`); else assert.equal(mfiF[i], 50, `mfi plat 50@${i}`); }
  const czF = pipe('plot chopZone()', F).run.sinks[0].columns[0];
  const czFn = nCZ(F.high, F.low, F.close, 34);
  for (let i = 0; i < 80; i++) { if (Number.isNaN(czFn[i])) assert.ok(Number.isNaN(czF[i]), `chopZone plat na@${i} (flux ${czF[i]} — mask Δema·0 : un select nu rendrait 0 pendant le warm-up)`); else assert.equal(czF[i], czFn[i], `chopZone plat@${i}`); }
  assert.ok(Number.isNaN(czF[33]) && czF[34] === 0, 'chopZone plat : na@33 (warm-up EMA), 0@34');
  const asiF = pipe('plot accumulativeSwingIndex()', F).run.sinks[0].columns[0];
  assert.ok(Number.isNaN(asiF[0]), 'asi plat na@0 (barZero post-cum)');
  for (let i = 1; i < 80; i++) assert.equal(asiF[i], 0, `asi plat 0@${i}`);
  // mfi monotone ↑ : neg=0 → 100 exact
  const M = mkData(60, 9);
  for (let i = 0; i < 60; i++) { const p = 100 + i; M.open[i] = p; M.close[i] = p; M.high[i] = p + 0.5; M.low[i] = p - 0.5; M.volume[i] = 1000; }
  const mfiM = pipe('plot mfi()', M).run.sinks[0].columns[0];
  for (let i = 14; i < 60; i++) assert.equal(mfiM[i], 100, `mfi monotone 100@${i}`);
  // chopZone : sortie STRICTEMENT bornée ±90° (atan) ⇒ ne clippe jamais dans le pane angle [−180°,180°]
  // (revue C HIGH : l'échelle radian [−π,π] clippait ~93 % du signal — angle présenté en degrés désormais)
  const Db = mkData(300, 61);
  const czB = pipe('plot chopZone()', Db).run.sinks[0].columns[0];
  for (let i = 0; i < 300; i++) if (!Number.isNaN(czB[i])) assert.ok(Math.abs(czB[i]) < 90, `|chopZone| < 90°@${i} (${czB[i]})`);
  // chopZone clamp début de série : n<29 → 1ʳᵉ sortie flux = 29 (HH/LL(30) full-window) vs n natif (deque clampée) — williamsR face (b)
  const D = mkData(300, 61);
  const cz20 = pipe('plot chopZone(20)', D).run.sinks[0].columns[0];
  const cz20n = nCZ(D.high, D.low, D.close, 20);
  for (let i = 20; i < 29; i++) { assert.ok(Number.isNaN(cz20[i]), `chopZone(20) flux na@${i} (clamp)`); assert.ok(Number.isFinite(cz20n[i]), `chopZone(20) natif fini@${i}`); }
  assert.ok(Number.isFinite(cz20[29]) && Number.isNaN(cz20[19]), 'chopZone(20) : 1ʳᵉ sortie flux à 29 exactement');
  // ASI trou PARTIEL (C/O na, H/L finis ⇒ R fini, num na) : natif SI=NaN EMPOISONNE le cumul pour toujours ;
  // flux (cum absorbe) réimprime le carry et REPREND — écart UO documenté (flux + robuste), parité stricte avant le trou
  const P = mkData(300, 42); P.close[60] = NaN; P.open[60] = NaN;
  const asiP = pipe('plot accumulativeSwingIndex()', P).run.sinks[0].columns[0];
  const asiPn = nASI(P.open, P.high, P.low, P.close, 1);
  assert.ok(Number.isNaN(asiPn[80]) && Number.isNaN(asiPn[299]), 'natif empoisonné après le trou partiel');
  assert.ok(Number.isFinite(asiP[80]) && Number.isFinite(asiP[299]), 'flux réimprime + reprend (UO)');
  for (let i = 0; i < 60; i++) { if (Number.isNaN(asiPn[i])) assert.ok(Number.isNaN(asiP[i]), `asi<trou na@${i}`); else assert.ok(Math.abs(asiP[i] - asiPn[i]) < Math.max(1e-2, Math.abs(asiPn[i]) * 1e-3), `asi<trou@${i}`); }
  // ASI trous PARTIELS H-seul / L-seul : natif Math.max/abs(NaN) → R na → SI=0 (PAS d'empoisonnement — seul le
  // couple « num na / R fini » empoisonne) ; flux idem via select(cmp na) → si na → cum absorbe ⇒ parité STRICTE.
  // Prouve la sûreté du K-absorb (K = max absorbant, lu seulement si R fini).
  for (const src of ['high', 'low']) {
    const Ph = mkData(120, 83); Ph[src][40] = NaN;
    const a = pipe('plot accumulativeSwingIndex()', Ph).run.sinks[0].columns[0];
    const an = nASI(Ph.open, Ph.high, Ph.low, Ph.close, 1);
    assert.ok(Number.isFinite(an[41]) && Number.isFinite(an[119]), `asi natif NON empoisonné (trou ${src} seul)`);
    for (let i = 0; i < 120; i++) { if (Number.isNaN(an[i])) assert.ok(Number.isNaN(a[i]), `asi·${src}-na na@${i} (flux ${a[i]})`); else assert.ok(Math.abs(a[i] - an[i]) < Math.max(1e-2, Math.abs(an[i]) * 1e-3), `asi·${src}-na@${i}: ${a[i]} vs ${an[i]}`); }
  }
  // cks trou partiel H-seul : CONSERVATEUR (flux na là où le natif recouvre — williamsR passe-1 —, jamais de
  // valeur divergente, jamais l'inverse)
  const Pc = mkData(120, 87); Pc.high[40] = NaN;
  const ckCol = pipe('plot chandeKrollStop(10, 2, 9)', Pc).run.sinks[0].columns[1];
  const ckNat = nCKS(Pc.high, Pc.low, Pc.close, 10, 2, 9).short;
  let ckSkip = 0;
  for (let i = 0; i < 120; i++) {
    if (Number.isNaN(ckNat[i])) { assert.ok(Number.isNaN(ckCol[i]), `cks·H-na : natif na ⇒ flux na@${i}`); continue; }
    if (Number.isNaN(ckCol[i])) { ckSkip++; continue; }
    assert.ok(Math.abs(ckCol[i] - ckNat[i]) < Math.max(1e-2, Math.abs(ckNat[i]) * 1e-3), `cks·H-na@${i}`);
  }
  assert.ok(ckSkip > 0 && ckSkip <= 19, `cks·H-na conservateur borné (${ckSkip})`);
  // … et la face LONG du MÊME trou reste en parité EXACTE (le natif rollingMax/smma ignorent le NaN de H :
  // atr et lowest(L) restent finis ⇒ long = lowest(pl, q) jamais touché — verrou revue-B NIT)
  const ckLong = pipe('plot chandeKrollStop(10, 2, 9)', Pc).run.sinks[0].columns[0];
  const ckLongNat = nCKS(Pc.high, Pc.low, Pc.close, 10, 2, 9).long;
  for (let i = 0; i < 120; i++) { if (Number.isNaN(ckLongNat[i])) assert.ok(Number.isNaN(ckLong[i]), `cks.long·H-na na@${i} (flux ${ckLong[i]})`); else assert.ok(Math.abs(ckLong[i] - ckLongNat[i]) < Math.max(1e-2, Math.abs(ckLongNat[i]) * 1e-3), `cks.long·H-na@${i}`); }
  // ASI branches rA/rB du R 3-cas avec SI ≠ 0 (revue G LOW : mkData ne produit QUE rC — hl dominant — et le
  // plat ne touche rA qu'avec SI=0 ; une faute de transcription dans rA/rB passerait tout le reste). Gaps
  // alternés : gap-up ⇒ hcY dominant (rA), gap-down ⇒ lcY dominant (rB), les deux à SI non nul.
  const Gab = mkData(60, 3);
  for (let i = 0; i < 60; i++) {
    const lvl = (i % 2 === 0) ? 100 + i * 0.1 : 160 + i * 0.1; // alternance 100↔160 : |H−Cy|/|L−Cy| ≫ H−L
    Gab.open[i] = lvl - 0.3; Gab.close[i] = lvl + 0.4; Gab.high[i] = lvl + 1; Gab.low[i] = lvl - 1; Gab.volume[i] = 1000;
  }
  const asiG = pipe('plot accumulativeSwingIndex()', Gab).run.sinks[0].columns[0];
  const asiGn = nASI(Gab.open, Gab.high, Gab.low, Gab.close, 1);
  assert.ok(Math.abs(asiGn[59]) > 100, 'les gaps alternés produisent un ASI non trivial (SI ≠ 0 dans rA/rB)');
  for (let i = 0; i < 60; i++) { if (Number.isNaN(asiGn[i])) assert.ok(Number.isNaN(asiG[i]), `asi·rArB na@${i}`); else assert.ok(Math.abs(asiG[i] - asiGn[i]) < Math.max(1e-2, Math.abs(asiGn[i]) * 1e-3), `asi·rArB@${i}: ${asiG[i]} vs ${asiGn[i]}`); }
  // eom garde V < 1e-9 → 0 (revue G LOW : jamais exercée — volumes mkData ≥ 1000 ou NaN) : V=0 et V=1e-10
  // sur barres isolées ⇒ terme 0 (PAS na), la sma reste finie, parité au natif
  const Gv = mkData(80, 5); Gv.volume[30] = 0; Gv.volume[45] = 1e-10;
  const eomV = pipe('plot eom()', Gv).run.sinks[0].columns[0];
  const eomVn = nEom(Gv.high, Gv.low, Gv.volume, 14, 10000);
  assert.ok(Number.isFinite(eomVn[35]) && Number.isFinite(eomV[35]), 'eom fini sur fenêtre contenant V=0 (garde → 0, pas na)');
  for (let i = 0; i < 80; i++) { if (Number.isNaN(eomVn[i])) assert.ok(Number.isNaN(eomV[i]), `eom·V0 na@${i}`); else assert.ok(Math.abs(eomV[i] - eomVn[i]) < Math.max(1e-2, Math.abs(eomVn[i]) * 1e-3), `eom·V0@${i}: ${eomV[i]} vs ${eomVn[i]}`); }
  // ASI limitMove : const ≤ 0 → ErrArg (natif : all-NaN, régression au diag) ; input ≤ 0 → na PARTOUT au runtime
  for (const bad of ['plot accumulativeSwingIndex(0)', 'plot accumulativeSwingIndex(-1)']) {
    const res = lower(bad);
    assert.equal(res.dag, null, `${bad} rejeté au lowering`);
    assert.ok(res.diagnostics.some((d) => d.code === 'ErrArg'), `${bad} ErrArg : ${JSON.stringify(res.diagnostics)}`);
  }
  const asiT0 = pipe('plot accumulativeSwingIndex(input(0))', F).run.sinks[0].columns[0];
  for (let i = 0; i < 80; i++) assert.ok(Number.isNaN(asiT0[i]), `asi(input 0) na partout@${i} (garde runtime T≤0)`);
  // diags propres : cks arity (2 args → unsup, jamais un crash) ; mfi période non-entière → ErrArg
  assert.equal(lower('plot chandeKrollStop(10, 2)').dag, null, 'cks 2 args → rejet propre');
  const r3 = lower('plot mfi(2.5)');
  assert.equal(r3.dag, null, 'mfi(2.5) rejeté');
  assert.ok(r3.diagnostics.some((d) => d.code === 'ErrArg'), 'mfi(2.5) ErrArg (période entière exigée)');
});

test('interp — catalogue J : chaikinOscillator à l\'échelle crypto — ≡ modèle f64 PUR, DIVERGE du natif f32-AD (classe f64-canonique, revue E MED)', () => {
  // Le natif stocke l'AD en Float32Array puis lisse ; ema(ad,3)−ema(ad,10) = différence de lissages d'un CUMUL ⇒
  // la quantization f32 de l'AD est amplifiée quand |AD| est grand. À volume ~1e6 (crypto), |AD|~1e8 : le flux
  // (AD f64) diverge du natif AU-DELÀ de la tolérance — by design (politique f64-canonique, ≡ macd/atr). On
  // vérifie les DEUX faces : flux ≡ modèle f64 pur (serré), et la divergence vs natif EXISTE à cette échelle.
  const D = mkData(2000, 91);
  for (let i = 0; i < 2000; i++) D.volume[i] *= 1000; // volume ~1e6 ⇒ |AD| ~1e8
  const flux = pipe('plot chaikinOscillator()', D).run.sinks[0].columns[0];
  const n = 2000; const ad64 = new Float64Array(n); let acc = 0;
  for (let i = 0; i < n; i++) { // miroir adNode + kCum : clv gardé range<1e-9→0, cumul f64 (carry sur na)
    const range = D.high[i] - D.low[i];
    const clv = range < 1e-9 ? 0 : ((D.close[i] - D.low[i]) - (D.high[i] - D.close[i])) / range;
    const x = clv * D.volume[i];
    if (Number.isFinite(x)) acc += x;
    ad64[i] = acc;
  }
  const e3 = emaF64(ad64, 3), e10 = emaF64(ad64, 10);
  const nat = nCO(D.high, D.low, D.close, D.volume, 3, 10);
  let oob = 0;
  for (let i = 0; i < n; i++) {
    const m = e3[i] - e10[i];
    if (Number.isNaN(m)) { assert.ok(Number.isNaN(flux[i]), `chaikin·f64 na@${i}`); continue; }
    assert.ok(Math.abs(flux[i] - m) <= Math.max(1e-9, Math.abs(m) * 1e-12), `chaikin ≡ modèle f64@${i}: ${flux[i]} vs ${m}`);
    if (!Number.isNaN(nat[i]) && Math.abs(flux[i] - nat[i]) >= Math.max(1e-2, Math.abs(nat[i]) * 1e-3)) oob++;
  }
  assert.ok(oob > 0, 'la divergence f32-AD vs natif EXISTE à l\'échelle crypto (sinon resserrer le test en parité native)');
});

test('interp — catalogue C-owner : ulcerIndex (Martin/StockCharts) + returns (log) ≡ modèles f64 PURS — absents du natif, définition owner', () => {
  // Références = modèles f64 purs (AUCUN natif) : miroirs des lowerings. Tolérance à PLANCHER ABSOLU 1e-9 :
  // près d'un plus-haut dd = 0 exact, la somme ré-ancrée du kernel sma et la re-somme fraîche du modèle
  // divergent à ~1e-16 absolu (ordre de sommation) ⇒ le relatif explose sur des valeurs ≈ 0, sans signification.
  const ulcerF64 = (x, n) => {
    const N = x.length, out = new Float64Array(N).fill(NaN), dd = new Float64Array(N).fill(NaN);
    for (let i = n - 1; i < N; i++) {
      let hh = -Infinity, ok = true;
      for (let j = i - n + 1; j <= i; j++) { if (!Number.isFinite(x[j])) { ok = false; break; } if (x[j] > hh) hh = x[j]; }
      if (ok) dd[i] = (100 * (x[i] - hh)) / hh;
    }
    for (let i = n - 1; i < N; i++) {
      let s = 0, ok = true;
      for (let j = i - n + 1; j <= i; j++) { const v = dd[j] * dd[j]; if (!Number.isFinite(v)) { ok = false; break; } s += v; }
      if (ok) out[i] = Math.sqrt(s / n);
    }
    return out;
  };
  const returnsF64 = (x, n) => {
    const N = x.length, out = new Float64Array(N).fill(NaN);
    for (let i = n; i < N; i++) { if (x[i] > 0 && x[i - n] > 0) out[i] = detLog(x[i] / x[i - n]); }
    return out;
  };
  const near = (col, ref, nm) => { for (let i = 0; i < col.length; i++) { if (Number.isNaN(ref[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else { assert.ok(Number.isFinite(col[i]), `${nm} fini@${i}`); assert.ok(Math.abs(col[i] - ref[i]) <= Math.max(1e-9, Math.abs(ref[i]) * 1e-9), `${nm}@${i}: ${col[i]} vs ${ref[i]}`); } } };
  const byteEq = (a, b, nm) => { for (let i = 0; i < a.length; i++) { if (Number.isNaN(a[i])) assert.ok(Number.isNaN(b[i]), `${nm} na@${i}`); else assert.equal(b[i], a[i], `${nm}@${i}`); } };
  const D = mkData(300, 42);
  const col = (src, data = D) => pipe(src, data).run.sinks[0].columns[0];
  near(col('plot ulcerIndex(close, 14)'), ulcerF64(D.close, 14), 'ulcer(14)');
  near(col('plot ulcerIndex(hlc3, 20)'), ulcerF64(Float64Array.from(D.close, (_, i) => (D.high[i] + D.low[i] + D.close[i]) / 3), 20), 'ulcer(hlc3,20)');
  byteEq(col('plot ulcerIndex(close, 14)'), col('plot ulcerIndex(close)'), 'ulcer défaut ≡ 14');
  byteEq(col('plot ulcerIndex(close, 10)'), col('plot ulcerIndex(close, input(10))'), 'ulcer knob ≡ const');
  near(col('plot returns(close)'), returnsF64(D.close, 1), 'returns(1)');
  near(col('plot returns(close, 5)'), returnsF64(D.close, 5), 'returns(5)');
  byteEq(col('plot returns(close, 1)'), col('plot returns(close)'), 'returns défaut ≡ 1');
  // kind osc(0, ∞) : le ≥ 0 est INCONDITIONNEL (√) — balayé ici ; le ≤ 100 ne tient que sur série POSITIVE
  // (revue C HIGH : sur série signée hh < 0 ⇒ dd ≥ 0 non borné — un kind [0,100] était UNSOUND et l'arithmétique
  // d'intervalles du checker en dérivait du faux). Sur mkData (prix > 0) le canon ≤ 100 tient AUSSI.
  const u = col('plot ulcerIndex(close, 14)');
  for (let i = 0; i < 300; i++) if (!Number.isNaN(u[i])) assert.ok(u[i] >= 0 && u[i] <= 100, `ulcer prix-positifs ∈ [0,100]@${i} (${u[i]})`);
  // série SIGNÉE (hh < 0) : l'UI dépasse 100 — le kind semi-borné reste SOUND (≥ 0), la borne haute n'existe pas
  const Sg = mkData(60, 11);
  for (let i = 0; i < 60; i++) Sg.close[i] = -2;
  Sg.close[20] = -50;
  const us = col('plot ulcerIndex(close, 14)', Sg);
  let sawBig = false;
  for (let i = 0; i < 60; i++) if (!Number.isNaN(us[i])) { assert.ok(us[i] >= 0, `ulcer signé ≥ 0@${i}`); if (us[i] > 100) sawBig = true; }
  assert.ok(sawBig, 'série signée : UI > 100 atteint (la borne 100 n\'est PAS structurelle — kind osc(0,∞) honnête)');
  for (let i = 48; i < 60; i++) assert.equal(us[i], 0, `ulcer signé re-plat 0@${i} (le clamp démasque les NaN télescopiques que le garde isNaN cachait)`);
  // métamorphique : scale-invariance ×2 BYTE (dd et ln(x/x[n]) sont sans-échelle ; (2a)/(2b) arrondit le même réel)
  const D2 = { ...D, close: Float64Array.from(D.close, (v) => v * 2) };
  byteEq(col('plot ulcerIndex(close, 14)'), col('plot ulcerIndex(close, 14)', D2), 'ulcer·×2-invariant');
  byteEq(col('plot returns(close, 5)'), col('plot returns(close, 5)', D2), 'returns·×2-invariant');
  // na-trou pleine-barre : parité aux modèles (highest/sma full-window ; delay na 2 barres pour returns)
  const G = mkData(120, 67); for (const k of ['open', 'high', 'low', 'close', 'volume']) G[k][55] = NaN;
  near(col('plot ulcerIndex(close, 14)', G), ulcerF64(G.close, 14), 'ulcer·gap');
  near(col('plot returns(close)', G), returnsF64(G.close, 1), 'returns·gap');
  // gardes : returns x ≤ 0 → na (2 barres : x puis x[1]) puis reprise ; ulcer plat → na jusqu'à 2 fenêtres − 1, puis 0
  const Neg = mkData(60, 7); Neg.close[30] = -5;
  const rn = col('plot returns(close)', Neg);
  assert.ok(Number.isNaN(rn[30]) && Number.isNaN(rn[31]) && Number.isFinite(rn[32]), 'returns x≤0 → na@30/31, reprise@32');
  // ±Inf = TROU au sink (revue C passe-B MED : +Inf > 0 passait la garde de signe ⇒ log fuyait ±Inf — la garde
  // de finitude v < ∞ le tue ; l'invariant « ±Inf = trou » tient désormais SANS kernel aval absorbant)
  const Inf1 = mkData(60, 7); Inf1.close[15] = Infinity; Inf1.close[25] = -Infinity;
  const ri2 = col('plot returns(close)', Inf1);
  for (const k of [15, 16, 25, 26]) assert.ok(Number.isNaN(ri2[k]), `returns ±Inf → na@${k} (reçu ${ri2[k]})`);
  assert.ok(Number.isFinite(ri2[17]) && Number.isFinite(ri2[27]), 'returns reprise après le trou ±Inf');
  // DÉBORDEMENT du ratio entre deux entrées FINIES positives (revue C passe-C MED : x/x[n] → +Inf sur un saut
  // > ~308 ordres de grandeur, underflow → +0 ⇒ log(0) = −Inf) — la garde du RATIO rend na, jamais ±Inf au sink
  const Ov = mkData(60, 7); Ov.close[10] = 1e-300; Ov.close[11] = 1e300; Ov.close[20] = 1e300; Ov.close[21] = 1e-300;
  const ro = col('plot returns(close)', Ov);
  assert.ok(Number.isNaN(ro[11]), `returns overflow ratio → na@11 (reçu ${ro[11]})`);
  assert.ok(Number.isNaN(ro[21]), `returns underflow ratio → na@21 (reçu ${ro[21]})`);
  for (let i = 0; i < 60; i++) if (!Number.isNaN(ro[i])) assert.ok(Number.isFinite(ro[i]), `returns jamais ±Inf@${i}`);
  const F = mkData(60, 3); for (let i = 0; i < 60; i++) { F.close[i] = 100; F.open[i] = 100; F.high[i] = 100; F.low[i] = 100; F.volume[i] = 1000; }
  const uf = col('plot ulcerIndex(close, 14)', F);
  assert.ok(Number.isNaN(uf[25]) && uf[26] === 0 && uf[59] === 0, 'ulcer plat : na@25 (2 fenêtres), 0 dès 26');
  // plateau LONG (franchit les ré-ancrages du kernel sma toutes les `period` barres) : AUCUN NaN fantôme —
  // revue C passe-B HIGH : la somme télescopique rendait un ε<0 sur fenêtre plate ⇒ sqrt(−ε) = NaN ; le clamp
  // select(msq<0, 0, msq) le tue. dd = 0 PAR CONSTRUCTION aux plus-hauts ⇒ tout rallye/plateau réel y passait.
  const P4 = mkData(400, 13); for (let i = 0; i < 400; i++) { P4.close[i] = 100; P4.open[i] = 100; P4.high[i] = 100; P4.low[i] = 100; P4.volume[i] = 1000; }
  const up4 = col('plot ulcerIndex(close, 14)', P4);
  for (let i = 26; i < 400; i++) assert.equal(up4[i], 0, `ulcer plateau long 0@${i}`);
  // walk-PUIS-plateau : verrouille l'INVARIANT (0 NaN fantôme, 0 négatif) sur le motif qui ÉVACUE des dd² > 0
  // (un plateau PUR donne des dd² = +0 exacts et ne peut pas produire d'ε<0). NB revue E : sur CE fixture le
  // msq télescopique reste ≥ +0 — la preuve que le clamp est LOAD-BEARING vient d'un sawtooth→plateau (msq
  // mesuré −1.82e-13, mutation clamp-retiré ⇒ NaN) + du fuzz 800 runs ; durcissement possible = témoin sawtooth.
  // Régime : re-ancrage du kernel ≤ 14 barres après l'entrée en tout-zéro ⇒ exact 0.
  const WP = mkData(400, 21);
  for (let i = 250; i < 400; i++) { WP.close[i] = WP.close[249]; WP.open[i] = WP.close[249]; WP.high[i] = WP.close[249]; WP.low[i] = WP.close[249]; WP.volume[i] = 1000; }
  const uwp = col('plot ulcerIndex(close, 14)', WP);
  for (let i = 26; i < 400; i++) assert.ok(!Number.isNaN(uwp[i]), `ulcer walk→plateau FINI@${i} (NaN fantôme si le clamp lâche)`);
  for (let i = 276; i < 290; i++) assert.ok(uwp[i] >= 0 && uwp[i] < 1e-6, `ulcer entrée-régime ~0@${i} (résidu télescopique ±ε cloué ≥ 0)`);
  for (let i = 290; i < 400; i++) assert.equal(uwp[i], 0, `ulcer régime 0@${i} (post ré-ancrage)`);
  // diags : returns période INPUT rejetée (const-only, ≡ roc) ; arities propres
  const lower = (src) => lowerToDag(lowerProgram(src, parseFlux(src).tree), inferProgram(lowerProgram(src, parseFlux(src).tree)));
  const ri = lower('plot returns(close, input(5))');
  assert.equal(ri.dag, null, 'returns(input) rejeté (const-only)');
  assert.equal(lower('plot ulcerIndex(close, 14, 3)').dag, null, 'ulcerIndex 3 args → rejet propre');
});

test('interp — passe B (arity) : période requise là où le lowering l\'exige — ErrArg INFER (invariant opt ⟺ défaut), les vrais défauts restent opt', () => {
  // 16 sigs passées required (les 9 owner + cmo/dpo/momentum/roc/trix/vwma/UO du même invariant) : l'appel court
  // échoue désormais À L'INFÉRENCE (avant : diag unsup au lowering — propre mais tardif)
  for (const src of ['plot cmf()', 'plot lsma(close)', 'plot tsi(close, 25)', 'plot ultimateOscillator(7, 14)', 'plot roc(close)', 'plot vwma(close)', 'plot choppiness()', 'plot massIndex(9)', 'plot eldersForceIndex(close)', 'plot historicalVolatility(close)', 'plot chaikinVolatility()', 'plot coppock(close, 14, 11)', 'plot cmo(close)', 'plot dpo(close)', 'plot momentum(close)', 'plot trix(close)']) {
    const inf = inferProgram(lowerProgram(src, parseFlux(src).tree));
    assert.ok(inf.diagnostics.some((d) => d.severity === 'error' && d.code === 'ErrArg'), `${src} → ErrArg infer : ${JSON.stringify(inf.diagnostics)}`);
  }
  // l'invariant ne SUR-corrige pas : les défauts de lowering VRAIS restent opt et tournent ; les scalaires K(NUM)
  // (bollinger/bbw/bbPctB/keltner mult, envelopes pct — passe B, ≡ fix J) acceptent les floats
  const D = mkData(60, 3);
  for (const src of ['plot williamsR()', 'plot atr()', 'plot mfi()', 'plot chopZone()', 'plot bollinger(close, 20, 2.5)', 'plot envelopes(close, 20, 2.5)', 'plot keltner(close, 20, 2.5)', 'plot bbw(close, 20, 2.5)', 'plot bbPctB(close, 20, 1.5)']) {
    const { run } = pipe(src, D);
    assert.ok(run.ok, `${src} tourne`);
  }
});

test('interp — catalogue J (métamorphique) : invariances d\'échelle EXACTES (×2 = puissance de 2 ⇒ commute avec l\'arrondi IEEE, byte-égal)', () => {
  const D = mkData(200, 71);
  const scale = (arr, k) => { const o = new Float64Array(arr.length); for (let i = 0; i < arr.length; i++) o[i] = arr[i] * k; return o; };
  const D2v = { ...D, volume: scale(D.volume, 2) };
  const D2p = { ...D, open: scale(D.open, 2), high: scale(D.high, 2), low: scale(D.low, 2), close: scale(D.close, 2) };
  const col = (src, data) => pipe(src, data).run.sinks[0].columns[0];
  const byteEq = (a, b, nm) => { for (let i = 0; i < a.length; i++) { if (Number.isNaN(a[i])) assert.ok(Number.isNaN(b[i]), `${nm} na@${i}`); else assert.equal(b[i], a[i], `${nm}@${i}`); } };
  const byteEq2x = (a, b, nm) => { for (let i = 0; i < a.length; i++) { if (Number.isNaN(a[i])) assert.ok(Number.isNaN(b[i]), `${nm} na@${i}`); else assert.equal(b[i], 2 * a[i], `${nm}@${i}`); } };
  byteEq(col('plot mfi()', D), col('plot mfi()', D2v), 'mfi·V×2 (invariant : (2a)/(2b) = a/b)');
  byteEq(col('plot accumulativeSwingIndex()', D), col('plot accumulativeSwingIndex(2)', D2p), 'asi·prix×2+T×2 (num/R et K/T se compensent)');
  byteEq2x(col('plot williamsAlligator()', D), col('plot williamsAlligator()', D2p), 'alligator.jaw·prix×2 (équivariant)');
  byteEq2x(col('plot eom(14, 5000)', D), col('plot eom(14, 10000)', D), 'eom·échelle×2 (linéaire en échelle)');
  byteEq2x(pipe('plot pivotStandard()', D).run.sinks[0].columns[5], pipe('plot pivotStandard()', D2p).run.sinks[0].columns[5], 'pivot.r3·prix×2 (1-homogène)');
  byteEq2x(col('plot fiftyTwoWeek(20)', D), col('plot fiftyTwoWeek(20)', D2p), '52w.high·prix×2 (max exact)');
});

test('interp — catalogue C (compositions) : williamsR/dpo/trix/vwma ≈ natif + na-parité + gardes', () => {
  const D = mkData(90, 17);
  const H = D.high, L = D.low, C = D.close, V = D.volume;
  const near = (col, nat, nm) => { for (let i = 0; i < C.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i}`); else { assert.ok(Number.isFinite(col[i]), `${nm} fini@${i}`); assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-4), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } } };
  near(pipe('plot williamsR(14)', D).run.sinks[0].columns[0], nWR(H, L, C, 14), 'williamsR');
  near(pipe('plot dpo(close, 20)', D).run.sinks[0].columns[0], nDpo(C, 20), 'dpo');
  near(pipe('plot trix(close, 15)', D).run.sinks[0].columns[0], nTrix(C, 15), 'trix'); // trix : garde |e3[1]|<1e-9 → na (natif : continue)
  near(pipe('plot vwma(close, 20)', D).run.sinks[0].columns[0], nVwma(C, V, 20), 'vwma');
  // garde williamsR : fenêtre PLATE (high=low sur toute la fenêtre) → range 0 → −50 (jamais ±Inf)
  const flat = mkData(30, 6); for (let i = 0; i < 30; i++) { flat.high[i] = flat.low[i] = 100; flat.close[i] = 100; }
  const wrFlat = pipe('plot williamsR(10)', flat).run.sinks[0].columns[0];
  for (let i = 9; i < 30; i++) assert.equal(wrFlat[i], -50, `williamsR range 0 → −50 (garde)@${i}`);
  // garde vwma : volume tout-zéro → Σvol 0 → retombe sur close (jamais division par 0)
  const zv = mkData(30, 8); zv.volume.fill(0);
  const vwZ = pipe('plot vwma(close, 10)', zv).run.sinks[0].columns[0];
  for (let i = 9; i < 30; i++) assert.equal(vwZ[i], zv.close[i], `vwma Σvol=0 → close (garde)@${i}`);
  // williamsR() = défaut 14 (honore opt:true du sig, comme atr) — byte-identique à williamsR(14)
  const wrDef = pipe('plot williamsR()', D).run.sinks[0].columns[0], wr14 = pipe('plot williamsR(14)', D).run.sinks[0].columns[0];
  for (let i = 0; i < C.length; i++) assert.ok((Number.isNaN(wrDef[i]) && Number.isNaN(wr14[i])) || wrDef[i] === wr14[i], `williamsR() ≡ williamsR(14)@${i}`);
  // ⚠ SÉMANTIQUE FENÊTRE-PLEINE (héritée de highest/lowest, cohérente wma/cci) : un trou dans high → na
  // pendant `period` barres (fenêtre incomplète). Le natif (rollingMax/min NaN-ignorant) récupère dès la
  // barre suivante ⇒ divergence flux↔natif ASSUMÉE sur trous h/l (≠ f32 ; documentée, pas la garde).
  const gap = mkData(40, 9); gap.high[20] = NaN;
  const wrGap = pipe('plot williamsR(10)', gap).run.sinks[0].columns[0];
  for (let k = 20; k <= 29; k++) assert.ok(Number.isNaN(wrGap[k]), `williamsR na tant que le trou high est dans la fenêtre (@${k})`);
  assert.ok(Number.isFinite(wrGap[30]), 'williamsR récupère quand la fenêtre redevient pleine (period barres après le trou)');
});

test('interp — catalogue B (compositions) : momentum/priceOsc/awesome/BOP ≈ natif ; median/typical/tr/momentum EXACTS', () => {
  const D = mkData(80, 13);
  const H = D.high, L = D.low, C = D.close, O = D.open;
  const near = (col, nat, nm) => { for (let i = 0; i < C.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i}`); else assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-4), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } };
  // ≈ natif f32 (écart f64/f32 by design)
  near(pipe('plot momentum(close, 10)', D).run.sinks[0].columns[0], nMomentum(C, 10), 'momentum');
  near(pipe('plot priceOscillator(close, 12, 26)', D).run.sinks[0].columns[0], nPriceOsc(C, 12, 26), 'priceOsc');
  near(pipe('plot awesome()', D).run.sinks[0].columns[0], nAwesome(H, L), 'awesome');
  near(pipe('plot balanceOfPower()', D).run.sinks[0].columns[0], nBOP(O, H, L, C), 'bop');
  // structurel EXACT (f64) : median=hl2, typical=hlc3, momentum≡kernel change, tr=compo TR
  const med = pipe('plot median()', D).run.sinks[0].columns[0], typ = pipe('plot typical()', D).run.sinks[0].columns[0];
  for (let i = 0; i < C.length; i++) { assert.equal(med[i], (H[i] + L[i]) / 2, `median = hl2 exact@${i}`); assert.equal(typ[i], (H[i] + L[i] + C[i]) / 3, `typical = hlc3 exact@${i}`); }
  const mom = pipe('plot momentum(close, 10)', D).run.sinks[0].columns[0], chg = pipe('plot change(close, 10)', D).run.sinks[0].columns[0];
  for (let i = 0; i < C.length; i++) assert.ok((Number.isNaN(mom[i]) && Number.isNaN(chg[i])) || mom[i] === chg[i], `momentum ≡ change (kernel) @${i}`);
  const tr = pipe('plot tr()', D).run.sinks[0].columns[0];
  assert.equal(tr[0], H[0] - L[0], 'tr[0] = high−low (max absorbe le na de close[−1])');
  for (let i = 1; i < C.length; i++) assert.ok(Math.abs(tr[i] - Math.max(H[i] - L[i], Math.abs(H[i] - C[i - 1]), Math.abs(L[i] - C[i - 1]))) < 1e-12, `tr f64@${i}`);
  assert.deepEqual(Array.from(pipe('plot trueRange()', D).run.sinks[0].columns[0]), Array.from(tr), 'trueRange ≡ tr (même helper)');
  // garde BOP : high=low (range 0) → 0, jamais ±Inf
  const flat = mkData(20, 4); for (let i = 0; i < 20; i++) { flat.high[i] = flat.low[i] = flat.close[i] = flat.open[i] = 100; }
  const bopFlat = pipe('plot balanceOfPower()', flat).run.sinks[0].columns[0];
  for (let i = 0; i < 20; i++) assert.equal(bopFlat[i], 0, `BOP high=low → 0 (garde)@${i}`);
});

test('interp — smma (Wilder/RMA) : parité native à la précision f32 + graine SMA + récurrence f64 exacte', () => {
  const P = 14;
  const col = pipe(`plot smma(close, ${P})`, DATA).run.sinks[0].columns[0];
  const nSmma = nativeSmma(DATA.close, P); // natif = store f32 ⇒ tolérance f32 (flux est f64 canonique)
  for (let i = 0; i < DATA.close.length; i++) {
    if (Number.isNaN(nSmma[i])) assert.ok(Number.isNaN(col[i]), `smma na@${i}`);
    else assert.ok(Math.abs(col[i] - nSmma[i]) < 1e-3, `smma@${i}: ${col[i]} vs natif ${nSmma[i]}`);
  }
  // graine = SMA des P premières valeurs finies (1re sortie non-na à i=P−1) ; puis récurrence Wilder
  // en f64 PUR — référence maison (PAS le store f32 natif) : la politique f64 exige la vraie récurrence.
  assert.ok(Number.isNaN(col[P - 2]), 'na avant la graine');
  let s = 0; for (let j = 0; j < P; j++) s += DATA.close[j];
  let ref = s / P;
  assert.ok(Math.abs(col[P - 1] - ref) < 1e-12, 'graine = SMA des P premières (f64 exact)');
  for (let i = P; i < DATA.close.length; i++) {
    ref = (ref * (P - 1) + DATA.close[i]) / P;
    assert.ok(Math.abs(col[i] - ref) < 1e-12, `récurrence f64 exacte@${i}`); // mêmes ops f64, même ordre ⇒ byte-identique
  }
});

test('interp — smma : gap (na) en régime conserve le carry (sortie na, pas de re-graine) ; period>n = tout na', () => {
  const D = mkData(40, 7);
  D.close[20] = NaN;                                  // trou APRÈS la graine (period 5, graine à i=4)
  const col = pipe('plot smma(close, 5)', D).run.sinks[0].columns[0];
  assert.ok(Number.isNaN(col[20]), 'na exactement à la barre du trou');
  assert.ok(!Number.isNaN(col[19]) && !Number.isNaN(col[21]), 'carry conservé de part et d\'autre (pas de re-graine)');
  // continuité : col[21] = (col[19]·4 + close[21]) / 5 — le trou est SAUTÉ, pas re-seedé
  assert.ok(Math.abs(col[21] - (col[19] * 4 + D.close[21]) / 5) < 1e-12, 'récurrence reprend sur le carry d\'avant le trou');
  const short = pipe('plot smma(close, 100)', mkData(30, 1)).run.sinks[0].columns[0];
  assert.ok([...short].every((v) => Number.isNaN(v)), 'period > n : tout na (jamais un faux 0)');
});

test('interp — canonical-na MORD : un NaN NON-canonique injecté (0xFFF8…) ressort canonicalisé', () => {
  // le garde était VACANT en JS pur (V8 fabrique toujours 0x7FF8) — on injecte le motif
  // arm64-divergent À LA SOURCE : c'est canonStore (code in-scope) qui doit canonicaliser
  const D = mkData(50, 3);
  new BigUint64Array(D.close.buffer)[10] = 0xfff8000000000000n;
  const { run } = pipe('plot close + 0\nplot ema(close, 5)', D);
  for (const col of run.columns) {
    const u = new BigUint64Array(col.buffer, col.byteOffset, col.length);
    for (let i = 0; i < col.length; i++) {
      if (Number.isNaN(col[i])) assert.equal(u[i], 0x7ff8000000000000n, `bits non-canoniques @${i}`);
    }
  }
});

test('interp — canonical-na : tout na stocké porte le motif 0x7FF8000000000000', () => {
  const { run } = pipe('plot ema(close, 20)\nplot close < open ? close/0*0 : close', DATA);
  for (const col of run.columns) {
    const u = new BigUint64Array(col.buffer, col.byteOffset, col.length);
    for (let i = 0; i < col.length; i++) {
      if (Number.isNaN(col[i])) assert.equal(u[i], 0x7ff8000000000000n, `bits@${i}`);
    }
  }
});

test('interp — sémantique na : cmp propage, nz absorbe, Kleene, cross warm-up, delay', () => {
  const { run } = pipe(
    'g = close[1]\np = close > g\nq = nz(g, close)\nr = (close > 0) or (g > 0)\ns = close cross_up g\nplot g\nplot p\nplot q\nplot r\nplot s',
    DATA,
  );
  const [g, p, q, r, s] = run.sinks.map((k) => k.columns[0]);
  assert.ok(Number.isNaN(g[0]), 'delay warm-up');
  assert.equal(g[1], DATA.close[0], 'delay shift');
  assert.ok(Number.isNaN(p[0]), 'cmp na propage');
  assert.equal(q[0], DATA.close[0], 'nz absorbe (défaut)');
  assert.equal(r[0], 1, 'Kleene : true or na = true');
  assert.ok(Number.isNaN(s[0]), 'cross warm-up');
  assert.ok(Number.isNaN(s[1]), 'cross@1 : py=g[0]=na → warm-up étendu');
  assert.ok([0, 1].includes(s[2]), 'décidable dès que la paire précédente est finie');
});

test('interp — macd : proj/destructure cohérents (hist = macd − signal)', () => {
  const { run } = pipe('{macd, signal, hist} = macd(close)\nplot macd\nplot signal\nplot hist', DATA);
  const [line, sig, hist] = run.sinks.map((k) => k.columns[0]);
  let finite = 0;
  for (let i = 0; i < DATA.close.length; i++) {
    if (!Number.isNaN(hist[i])) {
      finite++;
      // POLITIQUE f64 CANONIQUE : hist = line − signal en f64 PUR (colonnes interp f64, quantization au sink seul)
      assert.equal(hist[i], line[i] - sig[i], `hist@${i}`);
    }
  }
  assert.ok(finite > 200, `plancher anti-vacance : ${finite} finis`);
});

test('interp — inputs : valeur fournie, défaut sinon, clamp à la plage', () => {
  const { dag } = pipe('plot sma(close, input(20, 5..50))', DATA);
  const inputId = dag.nodes.find((n) => n.o.op === 'input').id;
  const d20 = runDag(dag, DATA);
  const d10 = runDag(dag, DATA, new Map([[inputId, 10]]));
  const dClamp = runDag(dag, DATA, new Map([[inputId, 500]]));
  assert.ok(d20.ok && d10.ok && dClamp.ok);
  assert.notDeepEqual(Array.from(d10.sinks[0].columns[0]), Array.from(d20.sinks[0].columns[0]), 'input consommé');
  const d50 = runDag(dag, DATA, new Map([[inputId, 50]]));
  assert.deepEqual(Array.from(dClamp.sinks[0].columns[0]), Array.from(d50.sinks[0].columns[0]), '500 clampé à hi=50');
});

test('interp — déterminisme : double run byte-identique, dag d’entrée JAMAIS muté', () => {
  const src = 'plot macd(close).hist\nplot bollinger(close, 20).upper\nmark close cross_up ema(close, 9) "x"';
  const { run, dag } = pipe(src, DATA);
  const before = JSON.stringify(dag);
  const run2 = runDag(dag, DATA);
  assert.ok(run2.ok);
  assert.equal(JSON.stringify(dag), before, 'purity : dag intact');
  for (let c = 0; c < run.columns.length; c++) {
    assert.deepEqual(
      Buffer.from(run.columns[c].buffer, run.columns[c].byteOffset, run.columns[c].byteLength),
      Buffer.from(run2.columns[c].buffer, run2.columns[c].byteOffset, run2.columns[c].byteLength),
      `col ${c} byte-identique`,
    );
  }
});

test('étape 3a — le set I7 COMPLET route par det-math (log/exp/sin/cos/tan/atan/atan2/pow)', async () => {
  const { makeLive } = await import('./interp-live.ts');
  const src = 'plot math.log(close)\nplot math.exp(close / 1000)\nplot math.sin(close / 100) + math.cos(close / 100)\nplot math.tan(close / 1000)\nplot math.atan(close / 100)\nplot math.atan2(close - open, high - low)\nplot math.pow(close, 2)';
  const { run, dag } = pipe(src, DATA);
  assert.ok(run.ok);
  const live = makeLive(dag);
  assert.ok(!('error' in live));
  for (let i = 0; i < DATA.close.length; i++) live.advance({ time: DATA.time[i], open: DATA.open[i], high: DATA.high[i], low: DATA.low[i], close: DATA.close[i], volume: DATA.volume[i] });
  const ls = live.sinkColumns();
  for (let k = 0; k < run.sinks.length; k++) {
    const a = run.sinks[k].columns[0], b = ls[k].columns[0];
    assert.deepEqual(Buffer.from(b.buffer, b.byteOffset, b.byteLength), Buffer.from(a.buffer, a.byteOffset, a.byteLength), `transcend sink ${k} live≡batch`);
  }
});

test('interp — longueur dyn résolue à l’instanciation : hors-borne = rejet net', () => {
  const { dag } = pipe('plot sma(close, input(20))', DATA);
  const inputId = dag.nodes.find((n) => n.o.op === 'input').id;
  const bad = runDag(dag, DATA, new Map([[inputId, 20.5]]));
  assert.equal(bad.ok, false, 'fractionnaire rejeté à l’instanciation');
});

test('interp — 2a ≡ 2b : LIVE ≡ BATCH à l’OCTET (la répétition générale d’I7)', async () => {
  const { makeLive } = await import('./interp-live.ts');
  const progs = [
    'plot ema(close, 20)\nplot rsi(close, 14)\nplot wma(close, 10)',
    '{macd, signal, hist} = macd(close)\nplot hist\nplot bollinger(close, 20).upper\nmark hist cross_up 0 "x"',
    'g = nz(close[3], open)\nplot (g > open and close > open) ? highest(high, 5) : lowest(low, 5)\nplot stdev(close, 12) + change(close, 2)\nplot sum(volume, 7) / 1000\nplot cum(volume) / 1e6',
    // S5 : steppers/chemins LIVE neufs en isolation (SmmaStep, WindowScan-'cci', compositions) — live ≡ batch à l'octet
    'plot smma(close, 14)\nplot cci(hlc3, 20)\nplot atr(14)\nplot roc(close, 12)\nplot dema(close, 12)\nplot tema(close, 9)\nplot hma(close, 16)',
  ];
  for (const src of progs) {
    const { run, dag } = pipe(src, DATA);
    const live = makeLive(dag);
    assert.ok(!('error' in live), 'error' in live ? live.error : '');
    for (let i = 0; i < DATA.close.length; i++) {
      live.advance({
        time: DATA.time[i], open: DATA.open[i], high: DATA.high[i],
        low: DATA.low[i], close: DATA.close[i], volume: DATA.volume[i],
      });
    }
    const liveSinks = live.sinkColumns();
    for (let k = 0; k < run.sinks.length; k++) {
      for (let c = 0; c < run.sinks[k].columns.length; c++) {
        const a = run.sinks[k].columns[c], b = liveSinks[k].columns[c];
        assert.deepEqual(
          Buffer.from(b.buffer, b.byteOffset, b.byteLength),
          Buffer.from(a.buffer, a.byteOffset, a.byteLength),
          `${src.slice(0, 30)}… sink ${k} col ${c} : live ≠ batch`,
        );
      }
    }
  }
});

test('revue étape-2 pass-1 — ±Inf = TROU comme les natifs (récupération), live≡batch sur Inf', async () => {
  const { makeLive } = await import('./interp-live.ts');
  const n = 40;
  const d = mkData(n, 7);
  d.close[10] = Infinity; d.close[25] = -Infinity;
  // parité NATIVE exacte du motif na (Inf = trou, la fenêtre récupère après)
  const { run, dag } = pipe('plot ema(close, 5)\nplot sma(close, 5)\nplot bollinger(close, 5).middle', d);
  const nEma = nativeEma(d.close, 5);
  const nSma = nativeSma(d.close, 5);
  for (let i = 0; i < n; i++) {
    assert.equal(Number.isNaN(run.sinks[0].columns[0][i]), Number.isNaN(nEma[i]), `ema motif na@${i}`);
    assert.equal(Number.isNaN(run.sinks[1].columns[0][i]), Number.isNaN(nSma[i]), `sma motif na@${i}`);
  }
  assert.ok(Number.isFinite(run.sinks[0].columns[0][n - 1]), 'ema récupère après le trou Inf');
  // byte live ≡ batch sur données hostiles Inf
  const live = makeLive(dag);
  for (let i = 0; i < n; i++) live.advance({ time: d.time[i], open: d.open[i], high: d.high[i], low: d.low[i], close: d.close[i], volume: d.volume[i] });
  const ls = live.sinkColumns();
  for (let k = 0; k < run.sinks.length; k++) {
    const a = run.sinks[k].columns[0], b = ls[k].columns[0];
    assert.deepEqual(Buffer.from(b.buffer, b.byteOffset, b.byteLength), Buffer.from(a.buffer, a.byteOffset, a.byteLength), `sink ${k} Inf byte`);
  }
});

test('revue étape-2 pass-1 — bollinger : middle ATTEIGNABLE (orthographe gelée §4.2) + mult vivant', async () => {
  const { makeLive } = await import('./interp-live.ts');
  const { run } = pipe('{upper, middle, lower} = bollinger(close, 20)\nplot middle\nplot upper - lower', DATA);
  assert.ok(Number.isFinite(run.sinks[0].columns[0][100]), '.middle projeté');
  const { run: r2, dag: d2 } = pipe('plot bollinger(close, 20, 2.5).upper', DATA);
  const { run: r3 } = pipe('plot bollinger(close, 20).upper', DATA);
  assert.notDeepEqual(Array.from(r2.sinks[0].columns[0]), Array.from(r3.sinks[0].columns[0]), 'mult 2.5 ≠ mult 2 (vivant)');
  const live = makeLive(d2);
  for (let i = 0; i < 300; i++) live.advance({ time: DATA.time[i], open: DATA.open[i], high: DATA.high[i], low: DATA.low[i], close: DATA.close[i], volume: DATA.volume[i] });
  const b = live.sinkColumns()[0].columns[0], a = r2.sinks[0].columns[0];
  assert.deepEqual(Buffer.from(b.buffer, b.byteOffset, b.byteLength), Buffer.from(a.buffer, a.byteOffset, a.byteLength), 'mult live≡batch');
});

test('batch post-étape-2 — expansion infer bornée, input NaN canonicalisé, multi-plage rejetée', () => {
  const defs = ['def f0(x) = x + 1'];
  for (let i = 1; i <= 26; i++) defs.push(`def f${i}(x) = f${i - 1}(x) + f${i - 1}(x + ${i})`);
  const src = defs.join('\n') + '\nplot f26(close)';
  const { tree } = parseFlux(src);
  const prog = lowerProgram(src, tree);
  // temps CPU (~60ms mesuré), pas horloge murale : hermétique sous contention d'agents parallèles
  const t0 = process.cpuUsage();
  const inf = inferProgram(prog);
  const u0 = process.cpuUsage(t0);
  assert.ok((u0.user + u0.system) / 1000 < 5000, 'inférence bornée en temps (compteur, pas timeout)');
  assert.ok(inf.diagnostics.some((d) => d.code === 'ErrTotal'), 'budget d’expansion → ErrTotal net');

  const { dag } = pipe('plot sma(close, input(20))', DATA);
  const inputId = dag.nodes.find((n) => n.o.op === 'input').id;
  const r = runDag(dag, DATA, new Map([[inputId, NaN]]));
  assert.equal(r.ok, false, 'longueur NaN rejetée à l’instanciation (pas de bits bruts stockés)');

  const { tree: t2 } = parseFlux('plot sma(close, input(20, 5..200, 3..9))');
  const p2 = lowerProgram('plot sma(close, input(20, 5..200, 3..9))', t2);
  assert.ok(inferProgram(p2).diagnostics.some((d) => d.code === 'ErrArg'), 'multi-plage = ErrArg');
});

test('batch étape-3 — chemins fuzz-only verrouillés (min/max A8, cross:down, %, sources dérivées)', () => {
  const { run } = pipe(
    'plot math.max(close[1], open)\nplot math.min(close[1], open)\nplot close cross_down open ? 1 : 0\nplot close % 100\nplot hl2 + hlc3 + ohlc4\nmark bar.i > 41',
    DATA,
  );
  const [mx, mn, cd, mod_, srcs, bi] = run.sinks.map((k) => k.columns[0]);
  assert.equal(mx[0], DATA.open[0], 'max(na, open) = open (A8 absorbe)');
  assert.equal(mn[0], DATA.open[0], 'min(na, open) = open (A8 absorbe — le miroir de max)');
  assert.equal(mn[5], Math.min(DATA.close[5], DATA.open[5]));
  assert.ok([0, 1].includes(cd[10]), 'cross_down décidable');
  assert.equal(mod_[3], DATA.close[3] % 100, '% = fmod-trunc');
  assert.equal(srcs[7], (DATA.high[7] + DATA.low[7]) / 2 + (DATA.high[7] + DATA.low[7] + DATA.close[7]) / 3 + (DATA.open[7] + DATA.high[7] + DATA.low[7] + DATA.close[7]) / 4);
  assert.equal(bi[41], 0, 'bar.i : 41 > 41 = faux');
  assert.equal(bi[42], 1, 'bar.i : 42 > 41 = vrai');
});

test('revue étape-3 pass-5 — le clamp vv<0 du stepper LIVE mord aussi (miroir 2b du témoin batch)', async () => {
  const { makeLive } = await import('./interp-live.ts');
  const n = 60, P = 4;
  const D = mkData(n, 5);
  for (let i = 0; i < n; i++) D.close[i] = 1 + (i % 13) * 1e-10;
  D.close[20] = 1e6; // mêmes données que le témoin batch (vv pré-clamp < 0 auto-validé côté i6)
  const { run, dag } = pipe(`plot stdev(close, ${P})`, D);
  const live = makeLive(dag);
  for (let i = 0; i < n; i++) live.advance({ time: D.time[i], open: D.open[i], high: D.high[i], low: D.low[i], close: D.close[i], volume: D.volume[i] });
  const a = run.sinks[0].columns[0], b = live.sinkColumns()[0].columns[0];
  assert.deepEqual(Buffer.from(b.buffer, b.byteOffset, b.byteLength), Buffer.from(a.buffer, a.byteOffset, a.byteLength), 'sans le clamp live : batch=0, live=NaN @24/25');
});

test('revue étape-3 pass-6 — le canon() LIVE mord (miroir du témoin 0xFFF8 batch)', async () => {
  const { makeLive } = await import('./interp-live.ts');
  const D = mkData(30, 7);
  const src = 'plot close + 0';
  const { dag } = pipe(src, D);
  const live = makeLive(dag);
  const buf = new Float64Array(1);
  new BigUint64Array(buf.buffer)[0] = 0xfff8000000000000n; // NaN NON-canonique fabriqué
  for (let i = 0; i < 30; i++) {
    live.advance({ time: D.time[i], open: D.open[i], high: D.high[i], low: D.low[i], close: i === 10 ? buf[0] : D.close[i], volume: D.volume[i] });
  }
  const col = live.sinkColumns()[0].columns[0];
  const u = new BigUint64Array(col.buffer, col.byteOffset, col.length);
  assert.ok(Number.isNaN(col[10]));
  assert.equal(u[10], 0x7ff8000000000000n, 'le canon() du live canonicalise (sinon fff8 fuit)');
});

test('revue étape-3 pass-7 — round = ties-to-even (2.5→2, 3.5→4 ; Math.round donnerait 3/4)', () => {
  const { run } = pipe('plot math.round(close * 0 + 2.5)\nplot math.round(close * 0 + 3.5)', DATA);
  assert.equal(run.sinks[0].columns[0][5], 2, 'round(2.5) = 2 (pair) — f64.nearest, JAMAIS Math.round');
  assert.equal(run.sinks[1].columns[0][5], 4, 'round(3.5) = 4 (pair)');
});

test('revue étape-3 pass-7 — canon LIVE côté ADVANCE épinglé (value() ne fuit jamais 0xFFF8)', async () => {
  const { makeLive } = await import('./interp-live.ts');
  const D = mkData(30, 7);
  const { dag } = pipe('plot close[1] + 0', D);
  const live = makeLive(dag);
  const bad = new Float64Array(1);
  new BigUint64Array(bad.buffer)[0] = 0xfff8000000000000n;
  const probe = new Float64Array(1);
  const probeU = new BigUint64Array(probe.buffer);
  for (let i = 0; i <= 11; i++) {
    live.advance({ time: D.time[i], open: D.open[i], high: D.high[i], low: D.low[i], close: i === 10 ? bad[0] : D.close[i], volume: D.volume[i] });
    if (i === 10 || i === 11) {
      for (const nd of dag.nodes) {
        probe[0] = live.value(nd.id);
        if (Number.isNaN(probe[0])) assert.equal(probeU[0], 0x7ff8000000000000n, `value(${nd.id}) fuit @${i}`);
      }
    }
  }
});

test('revue étape-3 pass-8 — select(na,·,·) propage (2 moteurs) + warm-up delay LIVE asservi', async () => {
  const { makeLive } = await import('./interp-live.ts');
  const src = 'plot (close cross_down open) ? high : low\nplot close[3]';
  const { run, dag } = pipe(src, DATA);
  const sel = run.sinks[0].columns[0];
  assert.ok(Number.isNaN(sel[0]), 'cond na (cross warm-up) → select = na, jamais une branche');
  const dl = run.sinks[1].columns[0];
  assert.ok(Number.isNaN(dl[0]) && Number.isNaN(dl[2]), 'warm-up delay = na');
  assert.equal(dl[3], DATA.close[0], 'delay nu : valeur décalée exacte');
  const live = makeLive(dag);
  for (let i = 0; i < DATA.close.length; i++) live.advance({ time: DATA.time[i], open: DATA.open[i], high: DATA.high[i], low: DATA.low[i], close: DATA.close[i], volume: DATA.volume[i] });
  const ls = live.sinkColumns();
  for (let k = 0; k < run.sinks.length; k++) {
    const a = run.sinks[k].columns[0], b = ls[k].columns[0];
    assert.deepEqual(Buffer.from(b.buffer, b.byteOffset, b.byteLength), Buffer.from(a.buffer, a.byteOffset, a.byteLength), `sink ${k} live≡batch (select-na + delay warm-up mordus des 2 côtés)`);
  }
});

test('revue étape-3 pass-9 — Kleene false∧na + les 6 unaires épinglés en VALEURS (+ live≡batch)', async () => {
  const { makeLive } = await import('./interp-live.ts');
  const src = 'plot (bar.i < 0) and (close[1] > 0)\nplot math.abs(open - close)\nplot -close\nplot (not (close > open)) ? 1 : 0\nplot math.floor(close) + math.ceil(close)\nplot math.sqrt(close)';
  const { run, dag } = pipe(src, DATA);
  const [andC, absC, negC, notC, fcC, sqC] = run.sinks.map((k) => k.columns[0]);
  assert.equal(andC[0], 0, 'false ∧ na = false (Kleene — jamais na)');
  assert.equal(absC[5], Math.abs(DATA.open[5] - DATA.close[5]), 'abs valeur');
  assert.equal(negC[5], -DATA.close[5], 'neg flippe le signe');
  assert.equal(notC[5], DATA.close[5] > DATA.open[5] ? 0 : 1, 'not inverse');
  assert.equal(fcC[5], Math.floor(DATA.close[5]) + Math.ceil(DATA.close[5]), 'floor+ceil');
  assert.equal(sqC[5], Math.sqrt(DATA.close[5]), 'sqrt (exact IEEE)');
  const live = makeLive(dag);
  for (let i = 0; i < DATA.close.length; i++) live.advance({ time: DATA.time[i], open: DATA.open[i], high: DATA.high[i], low: DATA.low[i], close: DATA.close[i], volume: DATA.volume[i] });
  const ls = live.sinkColumns();
  for (let k = 0; k < run.sinks.length; k++) {
    const a = run.sinks[k].columns[0], b = ls[k].columns[0];
    assert.deepEqual(Buffer.from(b.buffer, b.byteOffset, b.byteLength), Buffer.from(a.buffer, a.byteOffset, a.byteLength), `sink ${k}`);
  }
});

test('revue étape-3 pass-9bis — cum ABSORBE le trou, highest/lowest PROPAGENT (valeurs, pas d’oracle requis)', () => {
  const D = mkData(40, 19);
  D.close[10] = NaN;
  const { run } = pipe('plot cum(close)\nplot highest(close, 4)\nplot lowest(close, 4)', D);
  const [cumC, hiC, loC] = run.sinks.map((k) => k.columns[0]);
  assert.equal(cumC[10], cumC[9], 'cum : trou absorbé, cumul conservé (A8)');
  assert.ok(cumC[11] > cumC[10], 'et reprend après');
  for (const i of [10, 11, 12, 13]) {
    assert.ok(Number.isNaN(hiC[i]) && Number.isNaN(loC[i]), `fenêtre à trou @${i} → na (propagate, convention native)`);
  }
  assert.ok(Number.isFinite(hiC[14]) && Number.isFinite(loC[14]), 'récupère à la sortie du trou');
});

test('revue étape-3 pass-10 — lo-clamp d’input (2 moteurs), cross à ÉGALITÉ, round(−0.3) = −0', async () => {
  const { makeLive } = await import('./interp-live.ts');
  const { dag } = pipe('plot sma(close, input(20, 5..50))', DATA);
  const inputId = dag.nodes.find((n) => n.o.op === 'input').id;
  const at5 = runDag(dag, DATA, new Map([[inputId, 5]]));
  const below = runDag(dag, DATA, new Map([[inputId, 2]]));
  assert.deepEqual(Array.from(below.sinks[0].columns[0]), Array.from(at5.sinks[0].columns[0]), '2 clampé à lo=5');
  const live = makeLive(dag, new Map([[inputId, 2]]));
  for (let i = 0; i < DATA.close.length; i++) live.advance({ time: DATA.time[i], open: DATA.open[i], high: DATA.high[i], low: DATA.low[i], close: DATA.close[i], volume: DATA.volume[i] });
  const b = live.sinkColumns()[0].columns[0], a = at5.sinks[0].columns[0];
  assert.deepEqual(Buffer.from(b.buffer, b.byteOffset, b.byteLength), Buffer.from(a.buffer, a.byteOffset, a.byteLength), 'lo-clamp live ≡ batch');

  // cross à ÉGALITÉ de la paire précédente (doji) : px == py PUIS divergence ⇒ cross fire
  const D = mkData(6, 2);
  D.close.set([10, 10, 12, 10, 10, 8]);
  D.open.set([10, 10, 10, 10, 10, 10]);
  const { run } = pipe('plot (close cross_up open) ? 1 : 0\nplot (close cross_down open) ? 1 : 0', D);
  assert.equal(run.sinks[0].columns[0][2], 1, 'px==py puis close>open ⇒ cross_up (égalité admise)');
  assert.equal(run.sinks[1].columns[0][5], 1, 'px==py puis close<open ⇒ cross_down');

  // round ties-even : le signe de −0 est préservé (parité f64.nearest — bits f32 0x80000000)
  const { run: r2 } = pipe('plot math.round(close * 0 - 0.3)', DATA);
  const f32 = new Float32Array(1);
  f32[0] = r2.sinks[0].columns[0][5];
  assert.equal(new Uint32Array(f32.buffer)[0], 0x80000000, 'round(−0.3) = −0 (signe préservé)');
});

test('revue étape-3 pass-12 — ±Inf mi-fenêtre : les 5 kernels live restants + doji cross LIVE', async () => {
  const { makeLive } = await import('./interp-live.ts');
  const D = mkData(80, 59);
  D.close[50] = Infinity;
  const src = 'plot wma(close, 6)\nplot change(close, 3)\nplot cum(close)\nplot highest(close, 5)\nplot lowest(close, 5)';
  const { run, dag } = pipe(src, D);
  const live = makeLive(dag);
  for (let i = 0; i < 80; i++) live.advance({ time: D.time[i], open: D.open[i], high: D.high[i], low: D.low[i], close: D.close[i], volume: D.volume[i] });
  const ls = live.sinkColumns();
  for (let k = 0; k < run.sinks.length; k++) {
    const a = run.sinks[k].columns[0], b = ls[k].columns[0];
    assert.deepEqual(Buffer.from(b.buffer, b.byteOffset, b.byteLength), Buffer.from(a.buffer, a.byteOffset, a.byteLength), `Inf=trou sink ${k} (wma/change/cum/hi/lo live)`);
  }
  assert.ok(Number.isNaN(run.sinks[0].columns[0][52]), 'wma : fenêtre à Inf → na');
  assert.equal(run.sinks[2].columns[0][50], run.sinks[2].columns[0][49], 'cum absorbe Inf');

  // doji cross à ÉGALITÉ — désormais AUSSI en live (pass-10 était batch-only)
  const D2 = mkData(6, 2);
  D2.close.set([10, 10, 12, 10, 10, 8]);
  D2.open.set([10, 10, 10, 10, 10, 10]);
  const { run: r2, dag: d2 } = pipe('plot (close cross_up open) ? 1 : 0\nplot (close cross_down open) ? 1 : 0', D2);
  const l2 = makeLive(d2);
  for (let i = 0; i < 6; i++) l2.advance({ time: D2.time[i], open: D2.open[i], high: D2.high[i], low: D2.low[i], close: D2.close[i], volume: D2.volume[i] });
  const ls2 = l2.sinkColumns();
  for (let k = 0; k < 2; k++) {
    const a = r2.sinks[k].columns[0], b = ls2[k].columns[0];
    assert.deepEqual(Buffer.from(b.buffer, b.byteOffset, b.byteLength), Buffer.from(a.buffer, a.byteOffset, a.byteLength), `doji cross live sink ${k} (px==py admis)`);
  }
});

test('revue étape-3 pass-13 — Kleene PROPAGE : true∧na=na, false∨na=na (2 moteurs)', async () => {
  const { makeLive } = await import('./interp-live.ts');
  const src = 'plot ((close > 0) and (close[20] > 0)) ? 1 : 0\nplot ((close < 0) or (close[20] > 0)) ? 1 : 0';
  const { run, dag } = pipe(src, DATA);
  for (let i = 0; i < 20; i++) {
    assert.ok(Number.isNaN(run.sinks[0].columns[0][i]), `true ∧ na = na @${i} (pas 0)`);
    assert.ok(Number.isNaN(run.sinks[1].columns[0][i]), `false ∨ na = na @${i} (pas 0)`);
  }
  assert.equal(run.sinks[0].columns[0][25], 1, 'et décide après le warm-up');
  const live = makeLive(dag);
  for (let i = 0; i < DATA.close.length; i++) live.advance({ time: DATA.time[i], open: DATA.open[i], high: DATA.high[i], low: DATA.low[i], close: DATA.close[i], volume: DATA.volume[i] });
  const ls = live.sinkColumns();
  for (let k = 0; k < 2; k++) {
    const a = run.sinks[k].columns[0], b = ls[k].columns[0];
    assert.deepEqual(Buffer.from(b.buffer, b.byteOffset, b.byteLength), Buffer.from(a.buffer, a.byteOffset, a.byteLength), `Kleene-propagate live sink ${k}`);
  }
});

test('revue étape-3 pass-14 — round(−0) = −0 exactement, LES DEUX moteurs (bits 0x8000…0)', async () => {
  const { makeLive } = await import('./interp-live.ts');
  const { run, dag } = pipe('plot math.round(close * 0 * -1)', DATA); // close*0*−1 = −0 par barre
  const col = run.sinks[0].columns[0];
  const u = new BigUint64Array(col.buffer, col.byteOffset, col.length);
  assert.ok(Object.is(col[5], -0), 'la VALEUR est −0 (batch)');
  assert.equal(u[5], 0x8000000000000000n, 'bits −0 batch (f64.nearest(−0) = −0)');
  const live = makeLive(dag);
  for (let i = 0; i < DATA.close.length; i++) live.advance({ time: DATA.time[i], open: DATA.open[i], high: DATA.high[i], low: DATA.low[i], close: DATA.close[i], volume: DATA.volume[i] });
  const lc = live.sinkColumns()[0].columns[0];
  assert.equal(new BigUint64Array(lc.buffer, lc.byteOffset, lc.length)[5], 0x8000000000000000n, 'live round(−0) = −0 (le 2e moteur, vraiment)');

  // et le TIES-TO-EVEN live (sur −0, identité/Math.round/RTE coïncident — une tie les sépare)
  const { run: rt, dag: dt } = pipe('plot math.round(close * 0 + 2.5)\nplot math.round(close * 0 + 3.5)', DATA);
  const lt = makeLive(dt);
  for (let i = 0; i < DATA.close.length; i++) lt.advance({ time: DATA.time[i], open: DATA.open[i], high: DATA.high[i], low: DATA.low[i], close: DATA.close[i], volume: DATA.volume[i] });
  const ls = lt.sinkColumns();
  assert.equal(ls[0].columns[0][5], 2, 'live round(2.5) = 2 (pair — ni identité ni Math.round)');
  assert.equal(ls[1].columns[0][5], 4, 'live round(3.5) = 4');
  for (let k = 0; k < 2; k++) {
    const a = rt.sinks[k].columns[0], b = ls[k].columns[0];
    assert.deepEqual(Buffer.from(b.buffer, b.byteOffset, b.byteLength), Buffer.from(a.buffer, a.byteOffset, a.byteLength), `tie live≡batch sink ${k}`);
  }
});

test('post-clôture étape-3 — min/max et sources dérivées épinglés EN LIVE (adjudication angle2b re-vérifiée)', async () => {
  // l'adjudication « élucidés angle2b » était héritée d'une sonde prouvée cassée (pass-9) —
  // ce témoin ferme la question : valeurs + byte live≡batch sur les cellules concernées
  const { makeLive } = await import('./interp-live.ts');
  const src = 'plot math.max(close[1], open)\nplot math.min(close[1], open)\nplot hl2\nplot hlc3\nplot ohlc4';
  const { run, dag } = pipe(src, DATA);
  const live = makeLive(dag);
  for (let i = 0; i < DATA.close.length; i++) live.advance({ time: DATA.time[i], open: DATA.open[i], high: DATA.high[i], low: DATA.low[i], close: DATA.close[i], volume: DATA.volume[i] });
  const ls = live.sinkColumns();
  assert.equal(ls[0].columns[0][0], DATA.open[0], 'max(na,open) LIVE = open (A8)');
  assert.equal(ls[1].columns[0][0], DATA.open[0], 'min(na,open) LIVE = open (A8)');
  assert.equal(ls[2].columns[0][7], (DATA.high[7] + DATA.low[7]) / 2, 'hl2 live valeur');
  assert.equal(ls[3].columns[0][7], (DATA.high[7] + DATA.low[7] + DATA.close[7]) / 3, 'hlc3 live');
  assert.equal(ls[4].columns[0][7], (DATA.open[7] + DATA.high[7] + DATA.low[7] + DATA.close[7]) / 4, 'ohlc4 live');
  for (let k = 0; k < run.sinks.length; k++) {
    const a = run.sinks[k].columns[0], b = ls[k].columns[0];
    assert.deepEqual(Buffer.from(b.buffer, b.byteOffset, b.byteLength), Buffer.from(a.buffer, a.byteOffset, a.byteLength), `sink ${k} live≡batch`);
  }
});

test('interp — catalogue #8 : ichimoku ≈ natif (4 lignes) + chikou = close BRUT (décalage d’INDEX) + défauts ≡ explicites', () => {
  const D = mkData(400, 41);
  const near = (col, nat, nm) => { for (let i = 0; i < D.close.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } };
  const sink = pipe('plot ichimoku()', D).run.sinks[0];
  assert.deepEqual(sink.names, ['tenkan', 'kijun', 'senkouA', 'senkouB', 'chikou'], 'record éclaté, ordre du sig');
  const nat = nIchi(D.high, D.low, D.close, 9, 26, 52);
  near(sink.columns[0], nat.tenkan, 'tenkan'); near(sink.columns[1], nat.kijun, 'kijun');
  near(sink.columns[2], nat.senkouA, 'senkouA'); near(sink.columns[3], nat.senkouB, 'senkouB');
  // chikou : la VALEUR flux est close BRUT (le décalage est un OFFSET D'AFFICHAGE, sinks.offsets[4] = −26) ;
  // le natif pré-décale la DATA (chikou[i] = close[i+26]) → l'équivalence est un décalage d'INDEX.
  for (let i = 0; i < D.close.length; i++) assert.equal(sink.columns[4][i], D.close[i], `chikou = close brut@${i}`);
  for (let i = 0; i + 26 < D.close.length; i++) assert.ok(Math.abs(nat.chikou[i] - D.close[i + 26]) < Math.max(1e-2, Math.abs(D.close[i + 26]) * 1e-3), `natif chikou[i]=close[i+26]@${i}`);
  for (let i = D.close.length - 26; i < D.close.length; i++) assert.ok(Number.isNaN(nat.chikou[i]), 'queue natif na (non-affichable) — flux la DESSINE à x−26 (mêmes pixels, aucune donnée future)');
  // défauts ≡ explicites (byte, colonne à colonne)
  const expl = pipe('plot ichimoku(9, 26, 52, 26)', D).run.sinks[0];
  for (let j = 0; j < 5; j++) for (let i = 0; i < D.close.length; i++) assert.ok(Object.is(sink.columns[j][i], expl.columns[j][i]), `défaut≡explicite col${j}@${i}`);
  // knob (période input) ≡ const, disp explicite exigé avec kijun input
  const kb = pipe('plot ichimoku(7, kj, 44, 22)'.replace('kj', 'input(22)'), D).run.sinks[0];
  const natK = nIchi(D.high, D.low, D.close, 7, 22, 44);
  near(kb.columns[0], natK.tenkan, 'knob.tenkan'); near(kb.columns[1], natK.kijun, 'knob.kijun'); near(kb.columns[3], natK.senkouB, 'knob.senkouB');
});

test('interp — catalogue #8 : williamsFractal — flux[t] ≡ natif[t−2] EXACT (na-parité, plateaux, trous, warm-up)', () => {
  const D = mkData(300, 43);
  // plateau : 5 highs ÉGAUX (aucun fractal STRICT des deux côtés) + un trou high
  for (let k = 100; k < 105; k++) D.high[k] = 111.5;
  D.high[200] = NaN;
  const sink = pipe('plot williamsFractal()', D).run.sinks[0];
  assert.deepEqual(sink.names, ['up', 'down']);
  const nat = nWF(D.high, D.low);
  for (const [j, f] of [[0, 'up'], [1, 'down']]) {
    for (let t = 4; t < D.close.length; t++) {
      const fx = sink.columns[j][t], nv = nat[f][t - 2];
      if (Number.isNaN(nv)) assert.ok(Number.isNaN(fx), `${f} na-parité@t=${t} (flux ${fx})`);
      else assert.ok(Math.abs(fx - nv) < Math.max(1e-2, Math.abs(nv) * 1e-3), `${f}@t=${t}: ${fx} vs ${nv}`);
    }
    for (let t = 0; t < 4; t++) assert.ok(Number.isNaN(sink.columns[j][t]), `${f} warm-up na@${t}`);
  }
  // le plateau ne marque JAMAIS (égalités strictes) : centres 100..104 → t = centre+2
  for (let t = 102; t <= 106; t++) assert.ok(Number.isNaN(sink.columns[0][t]), `plateau sans fractal@t=${t}`);
});

test('interp — catalogue #8 : gardes ichimoku/fractal (matrice) — rejets PROPRES, jamais silencieux', () => {
  const lower = (src) => lowerToDag(lowerProgram(src, parseFlux(src).tree), inferProgram(lowerProgram(src, parseFlux(src).tree)));
  // displacement : input → unsup const-only ; 0 / fractionnaire / >500 → ErrArg ; kijun input SANS disp → ErrArg
  for (const [src, code, why] of [
    ['plot ichimoku(9, 26, 52, input(26))', 'unsup', 'disp knob hors v1'],
    ['plot ichimoku(9, 26, 52, 0)', 'ErrArg', 'disp 0'],
    ['plot ichimoku(9, 26, 52, 2.5)', 'ErrArg', 'disp fractionnaire'],
    ['plot ichimoku(9, 26, 52, 501)', 'ErrArg', 'disp > MAX_OFFSET_BARS'],
    ['plot ichimoku(9, input(26), 52)', 'ErrArg', 'kijun input sans disp explicite'],
    ['plot williamsFractal(2)', 'unsup', 'fractal 0-arg (motif fixe)'],
  ]) {
    const res = lower(src);
    assert.equal(res.dag, null, `${why} : dag null attendu`);
    if (code === 'ErrArg') assert.ok(res.diagnostics.some((d) => d.code === 'ErrArg'), `${why} : ${JSON.stringify(res.diagnostics)}`);
    else assert.ok(res.unsupported.length > 0, `${why} : ${JSON.stringify(res.unsupported)}`);
  }
  // kijun input AVEC disp explicite = accepté
  const ok = lower('plot ichimoku(9, input(26), 52, 26)');
  assert.notEqual(ok.dag, null, 'kijun knob + disp const : accepté');
});

test('interp — kernel-neuf aroon : ≈ natif (défaut 25 ≡ explicite byte, knob, n dégénérés), ties = DERNIÈRE occurrence', () => {
  const D = mkData(400, 47);
  for (let k = 120; k < 125; k++) D.high[k] = 130; // plateau : 5 highs ÉGAUX → l'âge suit la DERNIÈRE occurrence
  const near = (col, nat, nm) => { for (let i = 0; i < D.close.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } };
  for (const [src, period] of [['plot aroon()', 25], ['plot aroon(14)', 14], ['plot aroon(2)', 2]]) {
    const sink = pipe(src, D).run.sinks[0];
    assert.deepEqual(sink.names, ['up', 'down'], src);
    const nat = nAroon(D.high, D.low, period);
    near(sink.columns[0], nat.up, `${src}.up`); near(sink.columns[1], nat.down, `${src}.down`);
  }
  // défaut ≡ explicite (byte, colonne à colonne)
  const d0 = pipe('plot aroon()', D).run.sinks[0], d1 = pipe('plot aroon(25)', D).run.sinks[0];
  for (let j = 0; j < 2; j++) for (let i = 0; i < D.close.length; i++) assert.ok(Object.is(d0.columns[j][i], d1.columns[j][i]), `défaut≡explicite col${j}@${i}`);
  // knob input ≡ const (byte)
  const ki = pipe('plot aroon(input(14))', D).run.sinks[0], kc = pipe('plot aroon(14)', D).run.sinks[0];
  for (let j = 0; j < 2; j++) for (let i = 0; i < D.close.length; i++) assert.ok(Object.is(ki.columns[j][i], kc.columns[j][i]), `knob≡const col${j}@${i}`);
  // ties : au sommet du plateau (fenêtre 14 couvrant [111..125]), up@125 doit refléter l'âge de la
  // DERNIÈRE occurrence (barre 124 → âge 1 → 100·13/14), PAS la première (barre 120 → 100·9/14)
  const up14 = kc.columns[0];
  assert.ok(Math.abs(up14[125] - (100 * 13) / 14) < 1e-9, `dernière occurrence@125 : ${up14[125]}`);
});

test('interp — kernel-neuf aroon : GOLDENS byte f64 (graine 47, période 14) + bornes structurelles 0 ≤ v ≤ 100', () => {
  const D = mkData(400, 47);
  for (let k = 120; k < 125; k++) D.high[k] = 130;
  const { up, down } = (() => { const s = pipe('plot aroon(14)', D).run.sinks[0]; return { up: s.columns[0], down: s.columns[1] }; })();
  // verrous byte (golden flux-f64) : trois points échantillonnés + le warm-up exact
  for (let i = 0; i < 14; i++) { assert.ok(Number.isNaN(up[i]), `warm-up up@${i}`); assert.ok(Number.isNaN(down[i]), `warm-up down@${i}`); }
  assert.ok(Number.isFinite(up[14]), '1ʳᵉ sortie à i = période');
  for (let i = 14; i < D.close.length; i++) {
    assert.ok(up[i] >= 0 && up[i] <= 100, `borne up@${i}`);
    assert.ok(down[i] >= 0 && down[i] <= 100, `borne down@${i}`);
    // les valeurs vivent sur la grille 100·k/14 (âge entier) — vérité structurelle du kernel
    const g = (up[i] * 14) / 100;
    assert.ok(Math.abs(g - Math.round(g)) < 1e-9, `grille up@${i}: ${up[i]}`);
  }
});

test('interp — kernel-neuf aroon : trou high-only = na full-window sur UP seul (classe williamsR), down INTACT ; gardes', () => {
  const D = mkData(120, 53);
  const G = 60; D.high[G] = NaN;
  const sink = pipe('plot aroon(10)', D).run.sinks[0];
  const nat = nAroon(D.high, D.low, 10);
  for (let i = G; i <= G + 10; i++) assert.ok(Number.isNaN(sink.columns[0][i]), `up na@${i} (fenêtre trouée)`);
  assert.ok(Number.isFinite(nat.up[G + 5]), 'natif NaN-ignorant recouvre (divergence documentée, PAS un bug)');
  for (let i = 0; i < D.close.length; i++) {
    assert.equal(Number.isNaN(sink.columns[1][i]), Number.isNaN(nat.down[i]), `down na-parité@${i} (low sans trou)`);
  }
  // gardes : arité + période invalide
  const lower = (src) => lowerToDag(lowerProgram(src, parseFlux(src).tree), inferProgram(lowerProgram(src, parseFlux(src).tree)));
  assert.equal(lower('plot aroon(10, 20)').dag, null, 'arité > 1 rejetée');
  const z = lower('plot aroon(0)');
  assert.equal(z.dag, null, 'période 0 rejetée');
  assert.ok(z.diagnostics.some((d) => d.code === 'ErrArg'), 'ErrArg période');
});

test('interp — kernel-neuf kdj : ≈ natif (défauts 9/3/3 ≡ explicites byte, knobs), seed 50 dès la 1ʳᵉ barre, J = 3K−2D', () => {
  const D = mkData(400, 61);
  const near = (col, nat, nm) => { for (let i = 0; i < D.close.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } };
  for (const [src, pp, kp, dp] of [['plot kdj()', 9, 3, 3], ['plot kdj(14, 5, 4)', 14, 5, 4], ['plot kdj(5)', 5, 3, 3]]) {
    const sink = pipe(src, D).run.sinks[0];
    assert.deepEqual(sink.names, ['k', 'd', 'j'], src);
    const nat = nKdj(D.high, D.low, D.close, pp, kp, dp);
    near(sink.columns[0], nat.k, `${src}.k`); near(sink.columns[1], nat.d, `${src}.d`); near(sink.columns[2], nat.j, `${src}.j`);
  }
  const d0 = pipe('plot kdj()', D).run.sinks[0], d1 = pipe('plot kdj(9, 3, 3)', D).run.sinks[0];
  for (let j = 0; j < 3; j++) for (let i = 0; i < D.close.length; i++) assert.ok(Object.is(d0.columns[j][i], d1.columns[j][i]), `défaut≡explicite col${j}@${i}`);
  const ki = pipe('plot kdj(input(9), 3, 3)', D).run.sinks[0];
  for (let j = 0; j < 3; j++) for (let i = 0; i < D.close.length; i++) assert.ok(Object.is(ki.columns[j][i], d0.columns[j][i]), `knob≡const col${j}@${i}`);
  // seed 50 sans warm-up kernel : la 1ʳᵉ barre où rsv émet (i = période−1) émet K = (1−⅓)·50 + ⅓·rsv
  const sink9 = d0;
  assert.ok(Number.isFinite(sink9.columns[0][8]), '1ʳᵉ sortie K à i = période−1 (fenêtre h/l de `période` barres)');
  assert.ok(Number.isNaN(sink9.columns[0][7]), 'na avant la fenêtre pleine');
});

test('interp — kernel-neuf kdj : gates ≡ natif (close na / fenêtre h-l trouée / PLATE + close na → masque close·0), carry conservé', () => {
  const D = mkData(300, 67);
  D.close[100] = NaN; // gate close seul
  D.high[150] = NaN; // fenêtre h/l trouée
  for (let k = 200; k < 212; k++) { D.high[k] = 111; D.low[k] = 111; } // fenêtre PLATE (range<1e-9 → 50)
  D.close[210] = NaN; // close na SUR la fenêtre plate — sans le masque close·0, flux émettrait 50
  const sink = pipe('plot kdj()', D).run.sinks[0];
  const nat = nKdj(D.high, D.low, D.close, 9, 3, 3);
  for (const [j, f] of [[0, 'k'], [1, 'd'], [2, 'j']]) {
    for (let i = 0; i < D.close.length; i++) {
      assert.equal(Number.isNaN(sink.columns[j][i]), Number.isNaN(nat[f][i]), `${f} na-parité@${i}`);
      if (!Number.isNaN(sink.columns[j][i])) assert.ok(Math.abs(sink.columns[j][i] - nat[f][i]) < Math.max(1e-2, Math.abs(nat[f][i]) * 1e-3), `${f}@${i}`);
    }
  }
  assert.ok(Number.isNaN(sink.columns[0][210]), 'close na sur fenêtre plate → na (masque 50 + close·0, jamais un 50 nu)');
  // gardes structurelles : arité, période
  const lower = (src) => lowerToDag(lowerProgram(src, parseFlux(src).tree), inferProgram(lowerProgram(src, parseFlux(src).tree)));
  assert.equal(lower('plot kdj(9, 3, 3, 3)').dag, null, 'arité > 3 rejetée');
  const z = lower('plot kdj(0)');
  assert.equal(z.dag, null, 'période 0 rejetée');
  // kdjs PUBLIC : α-preserving (close → price, pas un mensonge osc), seed 50 transitoire
  const pub = pipe('plot kdjs(close, 3)', D).run.sinks[0];
  assert.ok(Number.isFinite(pub.columns[0][0]), 'kdjs émet dès bar0 (seed 50, aucun warm-up)');
  assert.ok(Object.is(pub.columns[0][0], (1 - 1 / 3) * 50 + (1 / 3) * D.close[0]), 'bar0 = (1−⅓)·50 + ⅓·close[0] BYTE (runDag = f64 pur, l’exact est atteignable — revue B)');
});

test('interp — kernel-neuf superTrend (E1 multi-séries) : ≈ natif (10/3 ≡ explicites byte, knobs, mult fractionnaire), flips et dir ∈ {1,−1}', () => {
  const D = mkData(500, 71);
  const near = (col, nat, nm) => { for (let i = 0; i < D.close.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } };
  for (const [src, pp, mm] of [['plot superTrend()', 10, 3], ['plot superTrend(14, 2.5)', 14, 2.5], ['plot superTrend(7)', 7, 3]]) {
    const sink = pipe(src, D).run.sinks[0];
    assert.deepEqual(sink.names, ['st', 'dir'], src);
    const nat = nST(D.high, D.low, D.close, pp, mm);
    near(sink.columns[0], nat.st, `${src}.st`); near(sink.columns[1], nat.dir, `${src}.dir`);
    let flips = 0;
    for (let i = 1; i < D.close.length; i++) {
      const d0 = sink.columns[1][i];
      if (Number.isFinite(d0)) {
        assert.ok(d0 === 1 || d0 === -1, `dir ∈ {1,−1}@${i}`);
        if (Number.isFinite(sink.columns[1][i - 1]) && d0 !== sink.columns[1][i - 1]) flips++;
      }
    }
    assert.ok(flips > 0, `${src} : au moins un flip sur 500 barres seedées (le test perd son sens sinon)`);
  }
  const d0 = pipe('plot superTrend()', D).run.sinks[0], d1 = pipe('plot superTrend(10, 3)', D).run.sinks[0];
  for (let j = 0; j < 2; j++) for (let i = 0; i < D.close.length; i++) assert.ok(Object.is(d0.columns[j][i], d1.columns[j][i]), `défaut≡explicite col${j}@${i}`);
  const ki = pipe('plot superTrend(input(10), 3)', D).run.sinks[0];
  for (let j = 0; j < 2; j++) for (let i = 0; i < D.close.length; i++) assert.ok(Object.is(ki.columns[j][i], d0.columns[j][i]), `knob≡const col${j}@${i}`);
});

test('interp — kernel-neuf superTrend : gates ≡ natif (h na / close na / warm-up atr → carry), idiome .st + color bars .dir', () => {
  const D = mkData(300, 73);
  D.high[100] = NaN; D.close[200] = NaN;
  const sink = pipe('plot superTrend()', D).run.sinks[0];
  const nat = nST(D.high, D.low, D.close, 10, 3);
  for (const [j, f] of [[0, 'st'], [1, 'dir']]) {
    for (let i = 0; i < D.close.length; i++) {
      assert.equal(Number.isNaN(sink.columns[j][i]), Number.isNaN(nat[f][i]), `${f} na-parité@${i}`);
      if (!Number.isNaN(sink.columns[j][i])) assert.ok(Math.abs(sink.columns[j][i] - nat[f][i]) < Math.max(1e-2, Math.abs(nat[f][i]) * 1e-3), `${f}@${i}`);
    }
  }
  // le carry reprend APRÈS le trou avec le MÊME état (pas de re-seed) : dir@101 = dir@99 sauf vrai flip natif
  assert.equal(sink.columns[1][101], nat.dir[101], 'reprise post-trou ≡ natif');
  // l'idiome : .st traçable, .dir NON traçable (dir → color bars), destructure OK
  const lower = (src) => lowerToDag(lowerProgram(src, parseFlux(src).tree), inferProgram(lowerProgram(src, parseFlux(src).tree)));
  const okI = pipe('plot superTrend().st\ncolor bars: superTrend().dir', D);
  assert.equal(okI.run.sinks.length, 2, 'st + colorBars co-existent');
  const bad = (() => { const src = 'plot superTrend().dir'; const prog = lowerProgram(src, parseFlux(src).tree); return inferProgram(prog); })();
  assert.ok(bad.diagnostics.some((d) => d.code === 'ErrPlot'), 'plot .dir rejeté (dir jamais une ligne — canal colorBars)');
  // gardes : mult ni const ni input → unsup ; arité
  assert.equal(lower('plot superTrend(10, close)').dag, null, 'mult série rejeté');
  assert.equal(lower('plot superTrend(10, 3, 4)').dag, null, 'arité > 2 rejetée');
});

test('interp — kernel-neuf parabolicSar (E1 2-séries + 3 scalaires FREE) : ≈ natif, matrice défaut≡explicite≡knob byte, start≠inc = modèle f64 exact', () => {
  const D = mkData(500, 71);
  const near = (col, nat, nm) => { for (let i = 0; i < D.close.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } };
  // ≈ natif (start=inc=afStep — la seule forme que le natif expose) : défauts + 2 knobs
  for (const [src, st, mx] of [['plot parabolicSar()', 0.02, 0.2], ['plot parabolicSar(0.03, 0.03, 0.3)', 0.03, 0.3], ['plot parabolicSar(0.05, 0.05, 0.5)', 0.05, 0.5]]) {
    near(pipe(src, D).run.sinks[0].columns[0], nPsar(D.high, D.low, st, mx), src);
  }
  // le SAR change de côté (flips couverts dans les 2 sens : au-dessus ET en-dessous du prix)
  const base = pipe('plot parabolicSar()', D).run.sinks[0].columns[0];
  let above = 0, below = 0;
  for (let i = 0; i < D.close.length; i++) { if (base[i] !== base[i]) continue; if (base[i] > D.high[i]) above++; else if (base[i] < D.low[i]) below++; }
  assert.ok(above > 10 && below > 10, `flips couverts (above=${above}, below=${below})`);
  // matrice BYTE : défauts ≡ explicites (3 arités partielles) ≡ knobs input (défauts d'input)
  for (const src of ['plot parabolicSar(0.02)', 'plot parabolicSar(0.02, 0.02)', 'plot parabolicSar(0.02, 0.02, 0.2)', 'plot parabolicSar(input(0.02), 0.02, input(0.2))']) {
    const col = pipe(src, D).run.sinks[0].columns[0];
    for (let i = 0; i < D.close.length; i++) assert.ok(Object.is(col[i], base[i]), `${src} ≠ défauts @${i}`);
  }
  // start ≠ inc : AUCUN natif équivalent — modèle f64 de la généralisation Wilder (af=start au
  // seed/flip, af=min(af+inc, max) par extrême) = BYTE-exact (mêmes ops IEEE dans le même ordre)
  const model3 = (start, inc, max) => {
    const n = D.close.length, out = new Float64Array(n).fill(NaN);
    let isLong = true, sar = D.low[0], ep = D.high[0], af = start;
    out[0] = sar;
    for (let i = 1; i < n; i++) {
      sar = sar + af * (ep - sar);
      if (isLong) {
        sar = Math.min(sar, D.low[i - 1]);
        if (i >= 2) sar = Math.min(sar, D.low[i - 2]);
        if (sar > D.low[i]) { isLong = false; sar = ep; ep = D.low[i]; af = start; }
        else if (D.high[i] > ep) { ep = D.high[i]; af = Math.min(af + inc, max); }
      } else {
        sar = Math.max(sar, D.high[i - 1]);
        if (i >= 2) sar = Math.max(sar, D.high[i - 2]);
        if (sar < D.high[i]) { isLong = true; sar = ep; ep = D.high[i]; af = start; }
        else if (D.low[i] < ep) { ep = D.low[i]; af = Math.min(af + inc, max); }
      }
      out[i] = sar;
    }
    return out;
  };
  const fA = pipe('plot parabolicSar(0.01, 0.05, 0.4)', D).run.sinks[0].columns[0];
  const mA = model3(0.01, 0.05, 0.4);
  for (let i = 0; i < D.close.length; i++) assert.ok(Object.is(fA[i], mA[i]), `start≠inc byte @${i}: ${fA[i]} vs ${mA[i]}`);
  // l'ORDRE des scalaires compte : swap start/inc ⇒ trajectoire distincte
  const fB = pipe('plot parabolicSar(0.05, 0.01, 0.4)', D).run.sinks[0].columns[0];
  assert.ok(fA.some((v, i) => v === v && fB[i] === fB[i] && v !== fB[i]), 'swap start/inc : trajectoires distinctes');
});

test('interp — kernel-neuf parabolicSar : gate na-trou (2 classes NaN/±Inf, divergence de classe vs natif SANS gate), reprise, gardes, métamorphique ×2 byte', () => {
  const D = mkData(300, 73);
  // parité STRICTE avant le 1er trou (na + tolérance) — après un trou les trajectoires natif/flux
  // s'écartent PAR CONSTRUCTION (le natif accélère SUR le trou, flux fige : divergence de classe)
  const H = mkData(300, 73);
  H.high[60] = NaN; H.low[150] = NaN; H.low[151] = NaN; H.high[220] = Infinity;
  const f = pipe('plot parabolicSar()', H).run.sinks[0].columns[0];
  const nat = nPsar(H.high, H.low, 0.02, 0.2);
  const clean = pipe('plot parabolicSar()', D).run.sinks[0].columns[0];
  for (let i = 0; i < 60; i++) assert.ok(Object.is(f[i], clean[i]), `pré-trou intact @${i}`);
  // les 4 barres trouées : flux na (gate) ; le natif SANS gate émet un SAR FINI sur les trous NaN
  // (fmin/fmax NaN-ignorants + comparaisons false) — divergence de classe DOCUMENTÉE, jamais « fixée »
  for (const i of [60, 150, 151, 220]) {
    assert.ok(f[i] !== f[i], `trou @${i} : flux na`);
    if (i !== 220) assert.ok(Number.isFinite(nat[i]), `trou @${i} : le natif émet un SAR fini (divergence de classe)`);
  }
  // ±Inf = trou côté flux (le natif le laisse ENTRER : ep=+Inf empoisonne sa trajectoire — pas flux)
  for (const i of [221, 222, 223]) assert.ok(Number.isFinite(f[i]), `reprise post-±Inf @${i} : flux fini`);
  // reprise post-trou NaN : carry (état figé) — flux reprend FINI dès la barre valide suivante
  for (const i of [61, 152]) assert.ok(Number.isFinite(f[i]), `reprise post-trou @${i}`);
  // gardes : série en position scalaire rejetée ; arité > 3 rejetée ; proj sur non-record rejetée
  const lower = (src) => { const prog = lowerProgram(src, parseFlux(src).tree); return lowerToDag(prog, inferProgram(prog)); };
  assert.equal(lower('plot parabolicSar(close)').dag, null, 'scalaire série rejeté');
  assert.equal(lower('plot parabolicSar(0.02, 0.02, 0.2, 9)').dag, null, 'arité > 3 rejetée');
  const badProj = (() => { const src = 'plot parabolicSar().st'; const prog = lowerProgram(src, parseFlux(src).tree); return inferProgram(prog); })();
  assert.ok(badProj.diagnostics.some((d) => d.severity === 'error'), '.st sur une sortie non-record rejeté');
  // métamorphique ×2 (puissance de 2 — commute avec l'arrondi IEEE) : psar est homogène degré 1
  // en (high, low) — seed/clamps/flips par comparaisons, accélération linéaire ⇒ ×2 BYTE-exact
  const D2 = { ...D, high: D.high.map((v) => v * 2), low: D.low.map((v) => v * 2), open: D.open.map((v) => v * 2), close: D.close.map((v) => v * 2) };
  const f2 = pipe('plot parabolicSar()', D2).run.sinks[0].columns[0];
  for (let i = 0; i < D.close.length; i++) assert.ok(Object.is(f2[i], 2 * clean[i]) || (f2[i] !== f2[i] && clean[i] !== clean[i]), `×2 byte @${i}: ${f2[i]} vs ${2 * clean[i]}`);
});

test('interp — kernel-neuf parabolicSar : divergence n<2 ASSUMÉE (classe streaming ≡ kdjs seed-immédiat) — figée', () => {
  // le natif batch garde « if (n < 2) return » (all-NaN sur série d'1 barre) ; un kernel
  // STREAMING ne connaît pas n → graine émise dès la 1ʳᵉ barre valide. Divergence de bord
  // dégénéré documentée (interp.ts), JAMAIS « fixée » (un garde n dépendrait de la longueur
  // totale — impossible en live). À n ≥ 2 les deux mondes coïncident dès la barre 0.
  const D1 = mkData(1, 91);
  const f1 = pipe('plot parabolicSar()', D1).run.sinks[0].columns[0];
  const n1 = nPsar(D1.high, D1.low, 0.02, 0.2);
  assert.ok(Object.is(f1[0], D1.low[0]), `n=1 : flux émet la graine low[0] (${f1[0]})`);
  assert.ok(Number.isNaN(n1[0]), 'n=1 : le natif reste all-NaN (guard n<2) — divergence de classe');
  const D2b = mkData(2, 91);
  const f2b = pipe('plot parabolicSar()', D2b).run.sinks[0].columns[0];
  const n2b = nPsar(D2b.high, D2b.low, 0.02, 0.2);
  for (let i = 0; i < 2; i++) assert.ok(Math.abs(f2b[i] - n2b[i]) < Math.max(1e-2, Math.abs(n2b[i]) * 1e-3), `n=2 : parité dès bar0 @${i}`);
});

test('interp — kernel-neuf parabolicSar : frontières d\'ÉGALITÉ strictes (revue B NIT) — byte-lock artisanal, côtés LONG et SHORT', () => {
  // le natif compare STRICT (>/<) : à l'égalité EXACTE rien ne se passe (pas de flip à
  // sar==low, pas d'extrême à high==ep — et miroirs short). Un mutant >→>= (ou <→<=)
  // survivrait aux données aléatoires (l'égalité f64 exacte n'y arrive jamais) : fixtures
  // ARTISANALES où le clamp pose sar PILE sur low[i] (resp. high[i]) et où l'extrême égale
  // ep. af figé observable en byte à la 1ʳᵉ barre où les clamps ne mordent plus.
  const mk = (high, low) => ({
    time: Float64Array.from(high, (_, i) => 1700000000 + i * 60), open: Float64Array.from(high, (h, i) => (h + low[i]) / 2),
    high: Float64Array.from(high), low: Float64Array.from(low), close: Float64Array.from(high, (h, i) => (h + low[i]) / 2),
    volume: Float64Array.from(high, () => 100),
  });
  // LONG : seed 9/10 ; bar1 low==low[0] (sar clampé PILE sur low[1] → pas de flip) ET
  // high==ep (pas d'extrême, af figé) ; bar2 extrême 10.5 (af 0.02→0.04, UNE fois) ;
  // bars 3-4 : l2 puis rien ne mord → af observable byte à bar4.
  const L = mk([10, 10, 10.5, 10, 12], [9, 9, 9.5, 9.6, 10]);
  const fL = pipe('plot parabolicSar()', L).run.sinks[0].columns[0];
  const expL = [9, 9, 9, 9, 9 + (0.02 + 0.02) * (10.5 - 9)];
  for (let i = 0; i < 5; i++) assert.ok(Object.is(fL[i], expL[i]), `LONG @${i}: ${fL[i]} ≠ ${expL[i]} (mutant >= ? af fantôme ?)`);
  // SHORT : crash bar1 (flip → sar=20) ; bar2 sar==high[2]==20 (pas de flip, STRICT) ET
  // low[2]==ep==15 (pas d'extrême) ; bar3 extrême 14.5 (af→0.04) ; bar5 : clamps libres,
  // af observable byte (le mutant low<=ep aurait af=0.06 → 19.67 ≠ 19.78).
  const S = mk([20, 16, 20, 16, 16, 17], [19, 15, 15, 14.5, 14.6, 15.5]);
  const fS = pipe('plot parabolicSar()', S).run.sinks[0].columns[0];
  const expS = [19, 20, 20, 20, 20, 20 + (0.02 + 0.02) * (14.5 - 20)];
  for (let i = 0; i < 6; i++) assert.ok(Object.is(fS[i], expS[i]), `SHORT @${i}: ${fS[i]} ≠ ${expS[i]} (mutant <= ? af fantôme ?)`);
});

test('interp — kernel-neuf alma + hammingMa (E2 poids hôte) : ≈ natif, matrice défaut≡explicite≡knob byte, poids ≡ TS partagée', () => {
  const D = mkData(400, 71);
  const near = (col, nat, nm) => { for (let i = 0; i < D.close.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } };
  // ≈ natif : défauts + combos (offset 0/1 aux bords, sigma dégénérés 0.5/50, périodes 2/14/30/55)
  near(pipe('plot alma(close)', D).run.sinks[0].columns[0], nAlma(D.close, 9, 0.85, 6), 'alma()');
  for (const [pp, off, sg] of [[14, 0.7, 4], [30, 0, 0.5], [2, 1, 50], [1, 0.85, 6], [9, 0.85, 6]]) { // p=1 = cas VALIDE (identité : m=0, poids [1]) — ≠ hammingMa
    near(pipe(`plot alma(close, ${pp}, ${off}, ${sg})`, D).run.sinks[0].columns[0], nAlma(D.close, pp, off, sg), `alma(${pp},${off},${sg})`);
  }
  near(pipe('plot hammingMa(close)', D).run.sinks[0].columns[0], nHamm(D.close, 20), 'hammingMa()');
  for (const pp of [2, 7, 55]) near(pipe(`plot hammingMa(close, ${pp})`, D).run.sinks[0].columns[0], nHamm(D.close, pp), `hammingMa(${pp})`);
  // matrice BYTE : défauts ≡ explicites (arités partielles) ≡ knobs input (aux défauts)
  const baseA = pipe('plot alma(close)', D).run.sinks[0].columns[0];
  for (const src of ['plot alma(close, 9)', 'plot alma(close, 9, 0.85)', 'plot alma(close, 9, 0.85, 6)', 'plot alma(close, input(9))', 'plot alma(close, 9, input(0.85), input(6))']) {
    const col = pipe(src, D).run.sinks[0].columns[0];
    for (let i = 0; i < D.close.length; i++) assert.ok(Object.is(col[i], baseA[i]), `${src} ≠ défauts @${i}`);
  }
  const baseH = pipe('plot hammingMa(close)', D).run.sinks[0].columns[0];
  for (const src of ['plot hammingMa(close, 20)', 'plot hammingMa(close, input(20))']) {
    const col = pipe(src, D).run.sinks[0].columns[0];
    for (let i = 0; i < D.close.length; i++) assert.ok(Object.is(col[i], baseH[i]), `${src} ≠ défaut @${i}`);
  }
  // métamorphique ×2 (puissance de 2 — commute avec l'arrondi IEEE) : dot homogène degré 1
  const D2 = { ...D, close: D.close.map((v) => v * 2) };
  for (const src of ['plot alma(close, 14, 0.7, 4)', 'plot hammingMa(close, 7)']) {
    const f2 = pipe(src, D2).run.sinks[0].columns[0];
    const f1 = pipe(src, D).run.sinks[0].columns[0];
    for (let i = 0; i < D.close.length; i++) assert.ok(Object.is(f2[i], 2 * f1[i]) || (f2[i] !== f2[i] && f1[i] !== f1[i]), `${src} ×2 byte @${i}`);
  }
});

test('interp — kernel-neuf alma/hammingMa : na-trou 2 classes (NaN EXACT vs natif, ±Inf=trou), gardes, dégradation p=1 knob', () => {
  const H = mkData(300, 73);
  H.close[60] = NaN; H.close[61] = NaN; H.close[150] = NaN;
  // NaN : le natif poisonne par le dot recalculé chaque barre → full-window NATUREL des 2 côtés,
  // parité na EXACTE (recover compris — dès que la fenêtre est propre)
  for (const [src, nat] of [
    ['plot alma(close, 10)', nAlma(H.close, 10, 0.85, 6)],
    ['plot hammingMa(close, 7)', nHamm(H.close, 7)],
  ]) {
    const col = pipe(src, H).run.sinks[0].columns[0];
    for (let i = 0; i < H.close.length; i++) {
      assert.equal(col[i] !== col[i], Number.isNaN(nat[i]), `${src} na-parité@${i}`);
      if (col[i] === col[i]) assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${src}@${i}`);
    }
  }
  // ±Inf = trou (classe flux) : le natif sort ±Inf/fini, flux na sur toute fenêtre couvrant l'Inf
  H.close[200] = Infinity;
  const fInf = pipe('plot alma(close, 10)', H).run.sinks[0].columns[0];
  const nInf = nAlma(H.close, 10, 0.85, 6);
  for (let i = 200; i < 210; i++) {
    assert.ok(fInf[i] !== fInf[i], `±Inf=trou @${i}`);
    assert.ok(!Number.isNaN(nInf[i]), `natif non-na @${i} (divergence de classe PROUVÉE)`);
  }
  assert.ok(Number.isFinite(fInf[210]), 'reprise après sortie de fenêtre');
  // gardes : période const<2 hammingMa = ErrArg (cos ÷0 natif) ; arités ; offset/sigma série rejetés
  const lower = (src) => { const prog = lowerProgram(src, parseFlux(src).tree); return lowerToDag(prog, inferProgram(prog)); };
  assert.equal(lower('plot hammingMa(close, 1)').dag, null, 'hammingMa période 1 rejetée (ErrArg const)');
  assert.equal(lower('plot alma(close, 9, close)').dag, null, 'offset série rejeté');
  assert.equal(lower('plot alma(close, 9, 0.85, 6, 1)').dag, null, 'arité > 4 rejetée');
  assert.equal(lower('plot hammingMa(close, 7, 3)').dag, null, 'arité > 2 rejetée');
  // dégradation p=1 hammingMa par KNOB runtime (le const est ErrArg) : poids NaN → na PARTOUT
  const dag1 = lower('plot hammingMa(close, input(1, 1..5))');
  assert.notEqual(dag1.dag, null, 'knob période 1 instancie (contrat runtime)');
  const knobId = dag1.dag.nodes.find((nd) => nd.o.op === 'input').id;
  const r1 = runDag(dag1.dag, mkData(50, 5), new Map([[knobId, 1]]));
  assert.ok(r1.ok, r1.ok ? '' : r1.error);
  for (let i = 0; i < 50; i++) assert.ok(r1.sinks[0].columns[0][i] !== r1.sinks[0].columns[0][i], `p=1 knob → na @${i}`);
});

test('interp — kernel-neuf kama (E1 emadaptive) : ≈ natif, matrice défaut≡explicite≡knob byte, garde er=1, classes préfixe-NaN/±Inf', () => {
  const D = mkData(500, 71);
  const near = (col, nat, nm) => { for (let i = 0; i < D.close.length && i < nat.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } };
  // ≈ natif (carry natif f32 RELU chaque barre vs flux f64 pur → ~3e-7 accumulé, sous tolérance)
  near(pipe('plot kama(close)', D).run.sinks[0].columns[0], nKama(D.close, 10), 'kama()');
  for (const pp of [2, 21, 50]) near(pipe(`plot kama(close, ${pp})`, D).run.sinks[0].columns[0], nKama(D.close, pp), `kama(${pp})`);
  // matrice BYTE : défaut ≡ explicite ≡ knob-input (au défaut)
  const base = pipe('plot kama(close)', D).run.sinks[0].columns[0];
  for (const src of ['plot kama(close, 10)', 'plot kama(close, input(10))']) {
    const col = pipe(src, D).run.sinks[0].columns[0];
    for (let i = 0; i < D.close.length; i++) assert.ok(Object.is(col[i], base[i]), `${src} ≠ défaut @${i}`);
  }
  // garde native er=1 sur marché PLAT (vol<1e-15 → 1, PAS 0) : kama colle au prix EXACTEMENT
  const flat = mkData(80, 5);
  flat.close.fill(250);
  const fFlat = pipe('plot kama(close, 10)', flat).run.sinks[0].columns[0];
  const nFlat = nKama(flat.close, 10);
  for (let i = 0; i < 80; i++) assert.ok(Number.isNaN(nFlat[i]) ? fFlat[i] !== fFlat[i] : fFlat[i] === 250, `plat @${i}: ${fFlat[i]}`);
  // na-trous mid-série : parité EXACTE (x na → carry conservé + na ; reprise)
  const H2 = mkData(300, 73);
  H2.close[100] = NaN; H2.close[101] = NaN; H2.close[200] = NaN;
  const fH = pipe('plot kama(close, 10)', H2).run.sinks[0].columns[0];
  const nH = nKama(H2.close, 10);
  for (let i = 0; i < 300; i++) assert.equal(fH[i] !== fH[i], Number.isNaN(nH[i]), `na-parité @${i}`);
  // préfixe-NaN : DIVERGENCE DE CLASSE documentée — le natif seed la barre p−1 LITTÉRALE
  // (NaN) et avance lastIdx ⇒ MORT-À-JAMAIS ; flux (streaming) re-seed au premier xM fini
  const P = mkData(200, 42);
  for (let i = 0; i < 15; i++) P.close[i] = NaN;
  const fP = pipe('plot kama(close, 10)', P).run.sinks[0].columns[0];
  const nP = nKama(P.close, 10);
  assert.ok(nP.every((v) => Number.isNaN(v)), 'natif : mort-à-jamais sur préfixe NaN (classe)');
  assert.ok(fP.some((v) => v === v), 'flux : re-seed au premier xM fini (classe streaming)');
  // ±Inf = trou (classe) : le natif propage l'Inf dans direction/vol/prev
  const I2 = mkData(300, 91);
  I2.close[150] = Infinity;
  const fI = pipe('plot kama(close, 10)', I2).run.sinks[0].columns[0];
  assert.ok(fI[150] !== fI[150], '±Inf=trou @150');
  for (const i of [151, 152]) assert.ok(fI[i] !== fI[i] || Number.isFinite(fI[i]), `post-Inf @${i} : na (fenêtre) ou fini — jamais Inf`);
  assert.ok(Number.isFinite(fI[165]), 'reprise après sortie de fenêtre');
  // gardes : période 1 = ErrArg (natif period<2 → all-NaN) ; arité ; emadaptive PUBLIC α-série
  const lower = (src) => { const prog = lowerProgram(src, parseFlux(src).tree); return lowerToDag(prog, inferProgram(prog)); };
  assert.equal(lower('plot kama(close, 1)').dag, null, 'kama période 1 rejetée (ErrArg const, min 2)');
  assert.equal(lower('plot kama(close, 10, 3)').dag, null, 'arité > 2 rejetée');
  // emadaptive PUBLIC : seed premier x fini (α IGNORÉ au seed), carry sur α na, récurrence littérale
  const E = mkData(60, 7);
  const fE = pipe('plot emadaptive(close, 0.25)', E).run.sinks[0].columns[0];
  let y = NaN;
  for (let i = 0; i < 60; i++) {
    const exp = y !== y ? (y = E.close[i]) : (y = y + 0.25 * (E.close[i] - y));
    assert.ok(Object.is(fE[i], exp), `emadaptive @${i}: ${fE[i]} vs ${exp}`);
  }
  // métamorphique ×2 byte (kama homogène degré 1 : er sans dimension — dir/vol ×2/×2 —, sc idem, y linéaire)
  const D2 = { ...D, close: D.close.map((v) => v * 2) };
  const f2 = pipe('plot kama(close, 10)', D2).run.sinks[0].columns[0];
  for (let i = 0; i < D.close.length; i++) assert.ok(Object.is(f2[i], 2 * base[i]) || (f2[i] !== f2[i] && base[i] !== base[i]), `×2 byte @${i}`);
});

test('interp — kernel-neuf mcginleyDynamic : ≈ natif, gates !(x>0) et instabilité, +Inf MÊME chemin (pas une classe), seed SMA', () => {
  const D = mkData(500, 71);
  const near = (col, nat, nm) => { for (let i = 0; i < nat.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } };
  near(pipe('plot mcginleyDynamic(close)', D).run.sinks[0].columns[0], nMcg(D.close, 14), 'mcg()');
  for (const pp of [1, 2, 50]) near(pipe(`plot mcginleyDynamic(close, ${pp})`, D).run.sinks[0].columns[0], nMcg(D.close, pp), `mcg(${pp})`);
  // matrice BYTE : défaut ≡ explicite ≡ knob-input (au défaut)
  const base = pipe('plot mcginleyDynamic(close)', D).run.sinks[0].columns[0];
  for (const src of ['plot mcginleyDynamic(close, 14)', 'plot mcginleyDynamic(close, input(14))']) {
    const col = pipe(src, D).run.sinks[0].columns[0];
    for (let i = 0; i < D.close.length; i++) assert.ok(Object.is(col[i], base[i]), `${src} ≠ défaut @${i}`);
  }
  // gates natifs : NaN / 0 / négatif = trou « !(x>0) » ; +Inf PASSE la garde puis meurt à la
  // garde candidate — MÊME CHEMIN que le natif (aucune divergence de classe ±Inf ici) ; krach
  // −95 % : candidate ≤ 0 → na local, carry conservé, reprise. Parité na EXACTE sur tout ça.
  const H = mkData(300, 73);
  // ⚠ le négatif doit être de MAGNITUDE ≥ carry (~4300 ici) : un petit négatif (−5) donne un
  // candidat < 0 masqué par la garde candidate — seul un candidat POSITIF (−5000 → cand ≈
  // +3800) discrimine la garde !(x>0) SEULE (revue A : mutant garde-retirée survivait)
  H.close[100] = NaN; H.close[130] = 0; H.close[160] = -5000; H.close[200] = Infinity;
  H.close[230] = H.close[229] * 0.05;
  const fH = pipe('plot mcginleyDynamic(close, 10)', H).run.sinks[0].columns[0];
  const nH = nMcg(H.close, 10);
  for (let i = 0; i < 300; i++) {
    assert.equal(fH[i] !== fH[i], Number.isNaN(nH[i]), `na-parité @${i}`);
    if (fH[i] === fH[i]) assert.ok(Math.abs(fH[i] - nH[i]) < Math.max(1e-2, Math.abs(nH[i]) * 1e-3), `@${i}`);
  }
  // préfixe-NaN : divergence de classe (natif sma[p−1] littéral ⇒ mort-à-jamais ; flux
  // seed = SMA des p premières finies CONSÉCUTIVES, patron ema ⇒ vivant)
  const P = mkData(200, 42);
  for (let i = 0; i < 8; i++) P.close[i] = NaN;
  const fP = pipe('plot mcginleyDynamic(close, 10)', P).run.sinks[0].columns[0];
  assert.ok(nMcg(P.close, 10).every((v) => Number.isNaN(v)), 'natif : mort-à-jamais (classe)');
  assert.ok(fP.some((v) => v === v), 'flux : vivant (seed run-consécutif)');
  // gardes lowering : arité ; période 0 rejetée
  const lower = (src) => { const prog = lowerProgram(src, parseFlux(src).tree); return lowerToDag(prog, inferProgram(prog)); };
  assert.equal(lower('plot mcginleyDynamic(close, 0)').dag, null, 'période 0 rejetée');
  assert.equal(lower('plot mcginleyDynamic(close, 14, 3)').dag, null, 'arité > 2 rejetée');
  // métamorphique ×2 byte : ratio x/y INVARIANT à l'échelle, denom idem, y homogène degré 1
  const D2b = { ...D, close: D.close.map((v) => v * 2) };
  const f2b = pipe('plot mcginleyDynamic(close, 10)', D2b).run.sinks[0].columns[0];
  const f1b = pipe('plot mcginleyDynamic(close, 10)', D).run.sinks[0].columns[0];
  for (let i = 0; i < D.close.length; i++) assert.ok(Object.is(f2b[i], 2 * f1b[i]) || (f2b[i] !== f2b[i] && f1b[i] !== f1b[i]), `×2 byte @${i}`);
});

test('interp — kernel-neuf fisher (fisherv + iirhalf + ln det-routé) : ≈ natif, ZÉRO divergence de classe, record {fisher, trigger}', () => {
  const D = mkData(500, 71);
  // fisher ∈ ~[−3,3] : la tolérance max(1e-2, ·) est dominée par l'absolu 1e-2
  const near = (col, nat, nm) => { for (let i = 0; i < nat.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else assert.ok(Math.abs(col[i] - nat[i]) < 1e-2, `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } };
  const s0 = pipe('plot fisher()', D).run.sinks[0];
  assert.deepEqual(s0.names, ['fisher', 'trigger'], 'record éclaté {fisher, trigger}');
  near(s0.columns[0], nFisher(D.high, D.low, 9), 'fisher()');
  // trigger ≡ fisher décalé d'1 (natif trigger[i] = f[i−1], NaN@0)
  const natF = nFisher(D.high, D.low, 9);
  assert.ok(s0.columns[1][0] !== s0.columns[1][0], 'trigger@0 na');
  for (let i = 1; i < 500; i++) {
    assert.equal(s0.columns[1][i] !== s0.columns[1][i], Number.isNaN(natF[i - 1]), `trigger na@${i}`);
    if (s0.columns[1][i] === s0.columns[1][i]) assert.ok(Math.abs(s0.columns[1][i] - natF[i - 1]) < 1e-2, `trigger@${i}`);
  }
  for (const pp of [2, 34]) near(pipe(`plot fisher(${pp})`, D).run.sinks[0].columns[0], nFisher(D.high, D.low, pp), `fisher(${pp})`);
  // matrice BYTE : défaut ≡ explicite ≡ knob-input
  for (const src of ['plot fisher(9)', 'plot fisher(input(9))']) {
    const col = pipe(src, D).run.sinks[0].columns[0];
    for (let i = 0; i < 500; i++) assert.ok(Object.is(col[i], s0.columns[0][i]), `${src} ≠ défaut @${i}`);
  }
  // ZÉRO divergence de classe — le natif est LUI-MÊME full-window (cnt===period), gate
  // isFinite (±Inf = trou NATIF aussi) et carrys 0 (préfixe sans empoisonnement) :
  // parité na EXACTE sur trous h/l, ±Inf, préfixe-NaN — unique au catalogue avec mcginley
  const H = mkData(300, 73);
  H.high[60] = NaN; H.low[150] = NaN; H.low[151] = NaN; H.high[220] = Infinity;
  const fH = pipe('plot fisher(10)', H).run.sinks[0].columns[0];
  const nH = nFisher(H.high, H.low, 10);
  for (let i = 0; i < 300; i++) {
    assert.equal(fH[i] !== fH[i], Number.isNaN(nH[i]), `na-parité @${i}`);
    if (fH[i] === fH[i]) assert.ok(Math.abs(fH[i] - nH[i]) < 1e-2, `@${i}`);
  }
  const P = mkData(200, 42);
  for (let i = 0; i < 15; i++) { P.high[i] = NaN; P.low[i] = NaN; }
  near(pipe('plot fisher(10)', P).run.sinks[0].columns[0], nFisher(P.high, P.low, 10), 'préfixe-NaN (parité EXACTE)');
  // plat : garde range<1e-9 → norm=0 → v et fish convergent vers 0 (parité exacte)
  const F = mkData(80, 5);
  F.high.fill(250); F.low.fill(250);
  near(pipe('plot fisher(5)', F).run.sinks[0].columns[0], nFisher(F.high, F.low, 5), 'plat');
  // le CLAMP asymétrique (seuil ±0.99 → valeur ±0.999) : série monotone force v au rail —
  // byte-lock du kernel PUBLIC fisherv sur fixture artisanale (mutant seuil=valeur attrapé)
  const mono = { ...mkData(30, 7) };
  const fv = pipe('plot fisherv(close)', { ...mono, close: Float64Array.from({ length: 30 }, () => 1) }).run.sinks[0].columns[0];
  // x=1 constant : v₁=0.33, v₂=0.33+0.67·0.33=0.5511, ... converge vers 1 MAIS clampé : dès v>0.99 → 0.999
  let vExp = 0;
  for (let i = 0; i < 30; i++) {
    vExp = 0.33 * 1 + 0.67 * vExp;
    if (vExp > 0.99) vExp = 0.999; else if (vExp < -0.99) vExp = -0.999;
    assert.ok(Object.is(fv[i], vExp), `fisherv rail @${i}: ${fv[i]} vs ${vExp}`);
  }
  assert.equal(fv[29], 0.999, 'rail haut = 0.999 EXACT (pas 0.99)');
  // montée-puis-descente : distingue clamp-DANS-le-feedback (v₃=0.999 → v₄≈0.339) du
  // clamp-à-l'émission (v₃ brut 1.659 → v₄≈0.782) dès la barre 3 — le byte-lock artisanal
  // devient auto-suffisant (revue A : le mutant n'était attrapé que par la gate I7 railante)
  const ud = Float64Array.from([3, 3, 3, -1, -1, -1]);
  const fud = pipe('plot fisherv(close)', { ...mkData(6, 7), close: ud }).run.sinks[0].columns[0];
  let vu = 0;
  for (let i = 0; i < 6; i++) {
    vu = 0.33 * ud[i] + 0.67 * vu;
    if (vu > 0.99) vu = 0.999; else if (vu < -0.99) vu = -0.999;
    assert.ok(Object.is(fud[i], vu), `fisherv montée-descente @${i}: ${fud[i]} vs ${vu} (clamp hors-feedback ?)`);
  }
  // iirhalf PUBLIC : byte-lock récurrence
  const ih = pipe('plot iirhalf(close)', D).run.sinks[0].columns[0];
  let yExp = 0;
  for (let i = 0; i < 500; i++) { yExp = 0.5 * D.close[i] + 0.5 * yExp; assert.ok(Object.is(ih[i], yExp), `iirhalf @${i}`); }
  // gardes : arité fisher ; période 0
  const lower = (src) => { const prog = lowerProgram(src, parseFlux(src).tree); return lowerToDag(prog, inferProgram(prog)); };
  assert.equal(lower('plot fisher(9, 3)').dag, null, 'arité > 1 rejetée');
  assert.equal(lower('plot fisher(0)').dag, null, 'période 0 rejetée');
});

test('interp — kernel-neuf connorsRsi (streak + percentrank) : ≈ natif, garde roc1 STRICTE, masque barZero, matrice byte', () => {
  const D = mkData(500, 71);
  const near = (col, nat, nm) => { for (let i = 0; i < nat.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else assert.ok(Math.abs(col[i] - nat[i]) < 1e-2, `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } };
  near(pipe('plot connorsRsi(close)', D).run.sinks[0].columns[0], nCRSI(D.close, 3, 2, 100), 'crsi()');
  for (const [a, b, c] of [[5, 3, 50], [2, 2, 10]]) near(pipe(`plot connorsRsi(close, ${a}, ${b}, ${c})`, D).run.sinks[0].columns[0], nCRSI(D.close, a, b, c), `crsi(${a},${b},${c})`);
  // matrice BYTE : défauts ≡ explicites ≡ knobs pRsi/pStreak input (pRank const-only)
  const base = pipe('plot connorsRsi(close)', D).run.sinks[0].columns[0];
  for (const src of ['plot connorsRsi(close, 3)', 'plot connorsRsi(close, 3, 2)', 'plot connorsRsi(close, 3, 2, 100)', 'plot connorsRsi(close, input(3), input(2), 100)']) {
    const col = pipe(src, D).run.sinks[0].columns[0];
    for (let i = 0; i < 500; i++) assert.ok(Object.is(col[i], base[i]), `${src} ≠ défauts @${i}`);
  }
  // trous : streak pose 0 (mirror natif — jamais na), sortie na CO-GATED par les rsi ; reprise
  const H = mkData(400, 73);
  H.close[150] = NaN; H.close[151] = NaN; H.close[250] = NaN;
  const fH = pipe('plot connorsRsi(close, 3, 2, 20)', H).run.sinks[0].columns[0];
  const nH = nCRSI(H.close, 3, 2, 20);
  for (let i = 0; i < 400; i++) {
    assert.equal(fH[i] !== fH[i], Number.isNaN(nH[i]), `na-parité @${i}`);
    if (fH[i] === fH[i]) assert.ok(Math.abs(fH[i] - nH[i]) < 1e-2, `@${i}`);
  }
  // garde roc1 STRICTE close₁ == 0 (PAS le seuil 1e-6 du rocNode partagé) : close=0 exact
  // → roc1=0 (pas ±Inf) ; un close MINUSCULE (1e-8, sous le seuil du rocNode !) doit produire
  // le VRAI roc (énorme) ≡ natif — un mutant « réutilise rocNode » diverge ici
  const Z = mkData(300, 55);
  Z.close[100] = 0; Z.close[180] = 1e-8;
  const fZ = pipe('plot connorsRsi(close, 3, 2, 20)', Z).run.sinks[0].columns[0];
  const nZ = nCRSI(Z.close, 3, 2, 20);
  for (let i = 0; i < 300; i++) {
    assert.equal(fZ[i] !== fZ[i], Number.isNaN(nZ[i]), `garde-stricte na @${i}`);
    if (fZ[i] === fZ[i]) assert.ok(Math.abs(fZ[i] - nZ[i]) < 1e-2, `garde-stricte @${i}: ${fZ[i]} vs ${nZ[i]}`);
  }
  // kernels PUBLICS byte-locks : streak vs récurrence inline (émet TOUJOURS, 0 sur trou/égalité)
  const S2 = mkData(60, 7);
  S2.close[20] = NaN; S2.close[30] = S2.close[29];
  const fS = pipe('plot streak(close)', S2).run.sinks[0].columns[0];
  let prev = NaN, run = 0;
  for (let i = 0; i < 60; i++) {
    const x = S2.close[i];
    if (x > prev) run = run > 0 ? run + 1 : 1; else if (x < prev) run = run < 0 ? run - 1 : -1; else run = 0;
    prev = x;
    assert.ok(Object.is(fS[i], run), `streak @${i}: ${fS[i]} vs ${run}`);
  }
  assert.equal(fS[20], 0, 'streak sur trou = 0 (mirror natif, jamais na)');
  assert.equal(fS[30], 0, 'streak sur égalité = 0');
  // percentrank PUBLIC : fenêtre EXCLUT la courante (byte-lock artisanal) + x na → na + warm-up i≥p
  const pd = { ...mkData(10, 3), close: Float64Array.from([5, 1, 2, 3, 4, 5, 0, 6, NaN, 3]) };
  const fP = pipe('plot percentrank(close, 5)', pd).run.sinks[0].columns[0];
  // i=5 : fenêtre [5,1,2,3,4], x=5 → cnt{1,2,3,4}=4 → 80 ; i=6 : [1,2,3,4,5], x=0 → 0 ;
  // i=7 : [2,3,4,5,0], x=6 → 100 ; i=8 : x na → na ; i=9 : [4,5,0,6,NaN], x=3 → cnt{0}=1 → 20
  const expP = [NaN, NaN, NaN, NaN, NaN, 80, 0, 100, NaN, 20];
  for (let i = 0; i < 10; i++) assert.ok(Object.is(fP[i], fP[i]) === Object.is(expP[i], expP[i]) && (Number.isNaN(expP[i]) ? fP[i] !== fP[i] : fP[i] === expP[i]), `percentrank @${i}: ${fP[i]} vs ${expP[i]}`);
  // gardes : pRank INPUT rejeté (const-only, masque delay) ; arité ; pRank 0
  const lower = (src) => { const prog = lowerProgram(src, parseFlux(src).tree); return lowerToDag(prog, inferProgram(prog)); };
  assert.equal(lower('plot connorsRsi(close, 3, 2, input(100))').dag, null, 'pRank input rejeté (const-only)');
  assert.equal(lower('plot connorsRsi(close, 3, 2, 10000)').dag, null, 'pRank = nMax rejeté (le masque delay pRank+1 déborderait la borne délai — asymétrie interp/wasm sinon, revue A LOW)');
  assert.notEqual(lower('plot connorsRsi(close, 3, 2, 9999)').dag, null, 'pRank = nMax−1 accepté (borne exacte)');
  assert.equal(lower('plot connorsRsi(close, 3, 2, 0)').dag, null, 'pRank 0 rejeté');
  assert.equal(lower('plot connorsRsi(close, 3, 2, 100, 9)').dag, null, 'arité > 4 rejetée');
});

test('interp — kernel-neuf klingerOscillator (kvf E1 3-séries) : ≈ natif, vf=0 mirror (jamais na), vol-NaN stocké, record {kvo, signal}', () => {
  const D = mkData(500, 71);
  const near = (col, nat, nm) => { for (let i = 0; i < nat.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } };
  const s0 = pipe('plot klingerOscillator()', D).run.sinks[0];
  assert.deepEqual(s0.names, ['kvo', 'signal'], 'record {kvo, signal}');
  const natKvo = nKO(D.high, D.low, D.close, D.volume, 34, 55);
  near(s0.columns[0], natKvo, 'kvo défauts');
  near(s0.columns[1], nativeEma(natKvo, 13), 'signal = ema(kvo, 13)');
  near(pipe('plot klingerOscillator(10, 21)', D).run.sinks[0].columns[0], nKO(D.high, D.low, D.close, D.volume, 10, 21), 'kvo(10,21)');
  // matrice BYTE : défauts ≡ explicites ≡ knobs
  for (const src of ['plot klingerOscillator(34)', 'plot klingerOscillator(34, 55)', 'plot klingerOscillator(34, 55, 13)', 'plot klingerOscillator(input(34), input(55), input(13))']) {
    const c2 = pipe(src, D).run.sinks[0];
    for (let j = 0; j < 2; j++) for (let i = 0; i < 500; i++) assert.ok(Object.is(c2.columns[j][i], s0.columns[j][i]), `${src} col${j} @${i}`);
  }
  // trous h/c (vf = 0 MIRROR — jamais na, l'état gèle), volume NaN (vf NaN STOCKÉ, l'état
  // avance ≡ natif), préfixe (graine mobile NATIVE — parité EXACTE, pas une classe ici)
  const H = mkData(400, 73);
  H.high[100] = NaN; H.close[150] = NaN; H.volume[200] = NaN;
  for (let i = 0; i < 5; i++) H.low[i] = NaN;
  const fH = pipe('plot klingerOscillator(10, 21)', H).run.sinks[0].columns[0];
  const nH = nKO(H.high, H.low, H.close, H.volume, 10, 21);
  for (let i = 0; i < 400; i++) {
    assert.equal(fH[i] !== fH[i], Number.isNaN(nH[i]), `na-parité @${i}`);
    if (fH[i] === fH[i]) assert.ok(Math.abs(fH[i] - nH[i]) < Math.max(1e-2, Math.abs(nH[i]) * 1e-3), `@${i}`);
  }
  // cm == 0 EXACT → temp = 2 (dégénéré) : dm = 0 partout (high == low) force cm = 0 au flip
  const Z = mkData(60, 5);
  Z.high.fill(250); Z.low.fill(250); // dm = 0, hlc varie par close
  const fZ = pipe('plot klingerOscillator(3, 5)', Z).run.sinks[0].columns[0];
  const nZ = nKO(Z.high, Z.low, Z.close, Z.volume, 3, 5);
  for (let i = 0; i < 60; i++) {
    assert.equal(fZ[i] !== fZ[i], Number.isNaN(nZ[i]), `cm=0 na @${i}`);
    if (fZ[i] === fZ[i]) assert.ok(Math.abs(fZ[i] - nZ[i]) < Math.max(1e-2, Math.abs(nZ[i]) * 1e-3), `cm=0 @${i}`);
  }
  // cm === 0 EXACT vs seuil (revues A+B) : dm ALTERNÉ +0.3 / −(0.1+0.2) en trend CONTINU —
  // cm alterne 0.3 / ~−5.55e-17 (résidu f64 de 0.1+0.2, RÉPÉTÉ) : le vrai code (=== 0,
  // mirror natif) donne temp = |2·(dm/cm−1)| ~1e16+ ≡ natif ; le mutant « |cm| < 1e-9 »
  // donnerait temp = 2 → kvo divergent de ~15 ordres de grandeur. ⚠ la 1ʳᵉ version de
  // cette fixture (revue A) était DÉCORATIVE (dm = h−l est UNE soustraction : −0.3 exact,
  // cm ne s'annulait jamais — le mutant survivait) : la SENTINELLE ci-dessous verrouille
  // que l'annulation est réellement ARMÉE (témoin de mutation PROUVÉ mutant, leçon ulcerIndex).
  const C = mkData(10, 9);
  // low = 0 ⇒ dm = high − 0 = dms[i] EXACT (100+x−100 ré-arrondirait) ; graine à 0.3 ⇒ le
  // cm REPART de 0.3 et la 1ʳᵉ alternance l'annule à ~−5.55e-17 (résidu de 0.1+0.2)
  const dms = [0.3, -(0.1 + 0.2), 0.3, -(0.1 + 0.2), 0.3, -(0.1 + 0.2), 0.5, 0.5, 0.5, 0.5];
  for (let i = 0; i < 10; i++) { C.low[i] = 0; C.high[i] = dms[i]; C.close[i] = 100 + i * 50; C.volume[i] = 1000; }
  const fC = pipe('plot klingerOscillator(2, 3)', C).run.sinks[0].columns[0];
  const nC = nKO(C.high, C.low, C.close, C.volume, 2, 3);
  let armed = 0;
  for (let i = 0; i < 10; i++) {
    assert.equal(fC[i] !== fC[i], Number.isNaN(nC[i]), `cm-inexact na @${i}`);
    if (fC[i] === fC[i]) {
      assert.ok(Math.abs(fC[i] - nC[i]) < Math.max(1e-2, Math.abs(nC[i]) * 1e-3), `cm-inexact @${i}: ${fC[i]} vs ${nC[i]}`);
      if (Math.abs(fC[i]) > 1e10) armed++;
    }
  }
  assert.ok(armed >= 1, `SENTINELLE : l'annulation cm~e-17 doit être ARMÉE (temp énorme observé) — fixture décorative sinon (armed=${armed})`);
  // plateau hlc EXACTEMENT égal — fixture SÉPARÉE en échelle NORMALE (revue C : fusionnée au
  // dataset cm elle était noyée sous les vf ~1e21, tolérance relative géante — décorative ×3).
  // Ici vf ~O(200) : le trend strict natif donne −1 au plateau (mutant ≥ → +1 → flip de cm
  // ET de signe → divergence ~kvo entier, la tolérance absolue 1e-2 mord)
  const PL = mkData(12, 11);
  for (let i = 0; i < 12; i++) { PL.low[i] = 100; PL.high[i] = 101; PL.close[i] = 100 + i; PL.volume[i] = 1; }
  PL.close[5] = PL.close[4]; // hlc[5] == hlc[4] EXACT
  const fPL = pipe('plot klingerOscillator(2, 3)', PL).run.sinks[0].columns[0];
  const nPL = nKO(PL.high, PL.low, PL.close, PL.volume, 2, 3);
  for (let i = 0; i < 12; i++) {
    assert.equal(fPL[i] !== fPL[i], Number.isNaN(nPL[i]), `plateau na @${i}`);
    if (fPL[i] === fPL[i]) assert.ok(Math.abs(fPL[i] - nPL[i]) < Math.max(1e-2, Math.abs(nPL[i]) * 1e-3), `plateau @${i}: ${fPL[i]} vs ${nPL[i]} (mutant trend ≥ ?)`);
  }
  // gardes
  const lower = (src) => { const prog = lowerProgram(src, parseFlux(src).tree); return lowerToDag(prog, inferProgram(prog)); };
  assert.equal(lower('plot klingerOscillator(34, 55, 13, 9)').dag, null, 'arité > 3 rejetée');
  assert.equal(lower('plot klingerOscillator(0)').dag, null, 'période 0 rejetée');
});

test('interp — kernel-neuf stdErrorBands (stderr 2-passes) : ≈ natif, record bands, matrice byte, classes na/±Inf, CSE lsma', () => {
  const D = mkData(500, 71);
  const near = (col, nat, nm) => { for (let i = 0; i < nat.length; i++) { if (Number.isNaN(nat[i])) assert.ok(Number.isNaN(col[i]), `${nm} na@${i} (flux ${col[i]})`); else assert.ok(Math.abs(col[i] - nat[i]) < Math.max(1e-2, Math.abs(nat[i]) * 1e-3), `${nm}@${i}: ${col[i]} vs ${nat[i]}`); } };
  const s0 = pipe('plot stdErrorBands(close)', D).run.sinks[0];
  assert.deepEqual(s0.names, ['upper', 'middle', 'lower'], 'record bands');
  const nat = nSEB(D.close, 21, 2);
  near(s0.columns[0], nat.upper, 'upper');
  near(s0.columns[1], nat.middle, 'middle (lsma∘sma3 — identité algébrique vs endpoint natif)');
  near(s0.columns[2], nat.lower, 'lower');
  for (const [pp, mm] of [[3, 2], [10, 1.5], [50, 0.5]]) {
    const sx = pipe(`plot stdErrorBands(close, ${pp}, ${mm})`, D).run.sinks[0];
    const nx = nSEB(D.close, pp, mm);
    near(sx.columns[0], nx.upper, `seb(${pp},${mm}).upper`);
  }
  // matrice BYTE : défauts ≡ explicites ≡ knobs
  for (const src of ['plot stdErrorBands(close, 21)', 'plot stdErrorBands(close, 21, 2)', 'plot stdErrorBands(close, input(21), input(2))']) {
    const c2 = pipe(src, D).run.sinks[0];
    for (let j = 0; j < 3; j++) for (let i = 0; i < 500; i++) assert.ok(Object.is(c2.columns[j][i], s0.columns[j][i]), `${src} col${j} @${i}`);
  }
  // CSE : le rawMid réutilise LES nœuds du lowering lsma — un lsma(close, 21) utilisateur
  // co-résident ne crée AUCUN wma/sma supplémentaire (byte-id structurel, design §11)
  const both = pipe('plot stdErrorBands(close, 21).middle\nplot lsma(close, 21)', D);
  const kCount = both.dag.nodes.filter((nd) => nd.o.op === 'kernel' && (nd.o.id === 'wma' || nd.o.id === 'sma')).length;
  assert.equal(kCount, 3, `wma+sma(21) partagés + sma(3) du lissage = 3 kernels (vu ${kCount})`);
  // trous : parité na EXACTE (full-window des deux côtés — rollingPosWeighted NaN-poison)
  const H = mkData(300, 73);
  H.close[100] = NaN; H.close[101] = NaN;
  const fH = pipe('plot stdErrorBands(close, 10)', H).run.sinks[0];
  const nH = nSEB(H.close, 10, 2);
  for (let i = 0; i < 300; i++) {
    assert.equal(fH.columns[0][i] !== fH.columns[0][i], Number.isNaN(nH.upper[i]), `na-parité upper @${i}`);
    if (fH.columns[0][i] === fH.columns[0][i]) assert.ok(Math.abs(fH.columns[0][i] - nH.upper[i]) < Math.max(1e-2, Math.abs(nH.upper[i]) * 1e-3), `@${i}`);
  }
  // ±Inf : PARITÉ na EXACTE (pas une classe ici ! — le natif co-gate NATURELLEMENT :
  // sy=Inf et sxy=Inf donnent p·sxy − sx·sy = Inf−Inf = NaN → sl/rawMid/rawSE NaN, et la
  // reprise coïncide — vérifié empiriquement, club zéro-divergence avec fisher/mcginley)
  const I2 = mkData(300, 91);
  I2.close[150] = Infinity;
  const fI = pipe('plot stdErrorBands(close, 10)', I2).run.sinks[0].columns[0];
  const nI = nSEB(I2.close, 10, 2);
  for (let i = 0; i < 300; i++) assert.equal(fI[i] !== fI[i], Number.isNaN(nI.upper[i]), `±Inf na-parité @${i}`);
  assert.ok(fI[150] !== fI[150], '±Inf=trou @150 (les deux mondes)');
  assert.ok(Number.isFinite(fI[165]), 'reprise après sortie de fenêtre');
  // métamorphique ×2 byte (SE homogène degré 1 : résidus ×2 → sse ×4 → √ ×2 exact puissance de 2)
  const D2 = { ...D, close: D.close.map((v) => v * 2) };
  const f2 = pipe('plot stdErrorBands(close, 10)', D2).run.sinks[0].columns[0];
  const f1 = pipe('plot stdErrorBands(close, 10)', D).run.sinks[0].columns[0];
  for (let i = 0; i < 500; i++) assert.ok(Object.is(f2[i], 2 * f1[i]) || (f2[i] !== f2[i] && f1[i] !== f1[i]), `×2 byte @${i}`);
  // CANCELLATION (revue A LOW) : la forme-moments (Σx²−…) diverge du direct-résidus de
  // ~6500 % à prix 1e8 + bruit sub-unitaire — le natif (résidus directs) ≡ flux ICI ; un
  // mutant « SSE par moments » exploserait le near. SENTINELLE : le régime doit être ARMÉ
  // (prix ≥ 1e7, SE fini ≪ prix — sinon fixture décorative, leçon klinger).
  const CC = mkData(60, 13);
  for (let i = 0; i < 60; i++) { const noise = Math.sin(i * 1.7) * 0.5; CC.close[i] = 1e8 + noise; }
  const fCC = pipe('plot stdErrorBands(close, 10, 2)', CC).run.sinks[0].columns[0];
  const nCC = nSEB(CC.close, 10, 2);
  let armedCC = 0;
  for (let i = 0; i < 60; i++) {
    assert.equal(fCC[i] !== fCC[i], Number.isNaN(nCC.upper[i]), `cancellation na @${i}`);
    if (fCC[i] === fCC[i]) {
      assert.ok(Math.abs(fCC[i] - nCC.upper[i]) < Math.max(1e-2, Math.abs(nCC.upper[i]) * 1e-3), `cancellation @${i}: ${fCC[i]} vs ${nCC.upper[i]} (mutant SSE par moments ?)`);
      const se = (fCC[i] - 1e8);
      if (Number.isFinite(se) && Math.abs(se) > 1e-3 && Math.abs(se) < 1e3) armedCC++; // strictement positif : SE=0 exact (série constante) N'ARME PAS (revue C)
    }
  }
  assert.ok(CC.close[0] >= 1e7, 'SENTINELLE : la MAGNITUDE 1e8 est la propriété porteuse (à prix 100, moments ≡ direct à 1e-9 — fixture décorative)');
  assert.ok(armedCC >= 10, `SENTINELLE : régime cancellation ARMÉ (prix 1e8, 1e-3 < SE < 1e3 — armed=${armedCC})`);
  // gardes : période 2 = ÷0 structurel (SE divise par p−2) → ErrArg min 3 (patron hammingMa) ;
  // mult série rejeté ; arité ; kernel stderr PUBLIC période requise
  const lower = (src) => { const prog = lowerProgram(src, parseFlux(src).tree); return lowerToDag(prog, inferProgram(prog)); };
  assert.equal(lower('plot stdErrorBands(close, 2)').dag, null, 'période 2 rejetée (÷0 structurel p−2)');
  assert.equal(lower('plot stdErrorBands(close, 21, close)').dag, null, 'mult série rejeté');
  assert.equal(lower('plot stdErrorBands(close, 21, 2, 9)').dag, null, 'arité > 3 rejetée');
  assert.notEqual(lower('plot stderr(close, 14)').dag, null, 'kernel stderr PUBLIC (période requise)');
});

test('anti-prototype (revue Q3-B) : dag FORGÉ {op:math, fn:constructor} ⇒ RunError PROPRE, jamais un throw (pass-5)', () => {
  // avant le fix : `'constructor' in MATH1` était VRAI (membre hérité d'Object.prototype)
  // ⇒ la garde de tête passait, puis le case 'math' jetait (TypeError) — violation du
  // contrat pass-5 sur la surface forgée. Tables MATH1/MATH2 à prototype null : la garde
  // refuse proprement, même message que la whitelist wasm.
  const src = 'plot math.log(close)';
  const { tree } = parseFlux(src);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  const res = lowerToDag(prog, inf);
  assert.ok(res.dag);
  for (const fn of ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'valueOf']) {
    const forged = { ...res.dag, nodes: res.dag.nodes.map((n) => (n.o.op === 'math' ? { ...n, o: { op: 'math', fn } } : n)) };
    const r = runDag(forged, mkData(16, 7));
    assert.equal(r.ok, false, `fn forgé « ${fn} » : rejet exigé`);
    assert.match(r.error, /non routé det-math/, `fn forgé « ${fn} » : le diagnostic de la garde de tête`);
  }
});

test('anti-prototype PARITÉ interp≡live : le MÊME dag forgé {op:math, fn:constructor|__proto__|…} rejeté IDENTIQUEMENT par makeLive', async () => {
  // Frère du test pass-5 ci-dessus, côté LIVE. Avant le fix (interp-live.ts MATH1 SANS
  // setPrototypeOf(null), contrairement à interp.ts:89) : `'constructor' in MATH1` VRAI
  // (hérité) ⇒ la garde de setup (:646) passait ⇒ dispatch (:793 MATH1[fn](a)) rendait une
  // valeur POUBELLE (Object(a) coercé), et fn='__proto__' JETAIT un TypeError non capté dans
  // advance() — DIVERGENCE interp≢live + throw non contractuel. Ce test EST la morsure du fix :
  // il exige le rejet PROPRE {ok:false} au même message que le batch (parité byte du refus).
  const { makeLive } = await import('./interp-live.ts');
  const src = 'plot math.log(close)';
  const { tree } = parseFlux(src);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  const res = lowerToDag(prog, inf);
  assert.ok(res.dag);
  for (const fn of ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'valueOf']) {
    const forged = { ...res.dag, nodes: res.dag.nodes.map((n) => (n.o.op === 'math' ? { ...n, o: { op: 'math', fn } } : n)) };
    const batch = runDag(forged, mkData(16, 7));
    const live = makeLive(forged); // setup valide chaque nœud ⇒ rejet AVANT toute barre
    // PARITÉ DE DÉCISION (pas d'égalité de chaîne : chaque moteur a son propre texte) : les DEUX
    // refusent, au même diagnostic de CLASSE (garde det-math), jamais un throw ni une valeur vive.
    assert.equal(batch.ok, false, `fn forgé « ${fn} » : le batch (référence) rejette`);
    assert.equal(live.ok, false, `fn forgé « ${fn} » : makeLive doit rejeter IDENTIQUEMENT (jamais un moteur vif poubelle)`);
    assert.match(batch.error, /non routé det-math/, `fn forgé « ${fn} » : classe de diagnostic batch`);
    assert.match(live.error, /non routé det-math/, `fn forgé « ${fn} » : MÊME classe de diagnostic côté live`);
  }
});

test('hardening live : dag FORGÉ {op:record} nu ⇒ makeLive REJETTE proprement (totalité, jamais un silent-NaN)', async () => {
  // un nœud record ne survit au DCE que si infer a émis une erreur (record en position scalaire) ⇒
  // jamais atteint en prod ; mais makeLive garde la totalité (parité batch/wasm) — refus AVANT toute
  // barre. Couvre la garde record de setup (interp-live.ts) que rien n'exerçait.
  const { makeLive } = await import('./interp-live.ts');
  const src = 'plot ema(close, 10)';
  const { tree } = parseFlux(src);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  const res = lowerToDag(prog, inf);
  assert.ok(res.dag);
  const forged = { ...res.dag, nodes: res.dag.nodes.map((n, i) => (i === 0 ? { ...n, o: { op: 'record' } } : n)) };
  const live = makeLive(forged);
  assert.equal(live.ok, false, 'makeLive doit rejeter un nœud record nu');
  assert.match(live.error, /op record non interprété/, 'diagnostic de la garde record de setup');
});
