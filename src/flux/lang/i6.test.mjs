// src/flux/lang/i6.test.mjs — P2 étape 3b : LA GATE I6 — l'indicateur Flux est BYTE-IDENTIQUE
// au kernel natif du moteur, au format f32 que le chart consomme (épreuve E2 du plan :
// « byte-identité RSI puis MACD = l'acceptation »).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { toDisplaySinks } from './sink-f32.ts';
import { ema, sma, wma } from '../../indicators/lib/ma.ts';
import { rsi, macd } from '../../indicators/lib/oscillators.ts';
import { stddev, bollinger } from '../../indicators/lib/volatility.ts';
import { momentum } from '../../indicators/lib/oscillators.ts';

function fluxF32(src, data) {
  const prog = lowerProgram(src, parseFlux(src).tree);
  const inf = inferProgram(prog);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), JSON.stringify(inf.diagnostics));
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, JSON.stringify(res.unsupported));
  const run = runDag(res.dag, data);
  assert.ok(run.ok, run.ok ? '' : run.error);
  return toDisplaySinks(run);
}

const bytes = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
const assertByteEqual = (fluxCol, nativeCol, what) => {
  assert.equal(fluxCol.length, nativeCol.length, what + ' longueur');
  assert.deepEqual(bytes(fluxCol), bytes(nativeCol), what + ' : OCTETS f32 ≠ natif');
};

function mkData(n, seed = 1234) {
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
  let p = 27412.55;
  for (let i = 0; i < n; i++) {
    const o = p;
    p = Math.max(0.01, p * (1 + (rnd() - 0.5) * 0.012));
    open[i] = o; close[i] = p;
    high[i] = Math.max(o, p) * (1 + rnd() * 0.004); low[i] = Math.min(o, p) * (1 - rnd() * 0.004);
    volume[i] = 900 + rnd() * 4000; time[i] = 1700000000 + i * 3600;
  }
  return { time, open, high, low, close, volume };
}

// référence EMA f64 PURE (miroir de la récurrence flux kEma) : graine = SMA des p premières finies,
// carry f64, k=2/(p+1), gap-skip conservant le carry. Oracle f64 du MACD (politique f64 canonique).
function emaF64(src, p) {
  const out = new Float64Array(src.length).fill(NaN);
  if (p <= 0 || p > src.length) return out;
  const k = 2 / (p + 1);
  let run = 0, sum = 0, carry = NaN;
  for (let i = 0; i < src.length; i++) {
    const x = src[i];
    if (carry !== carry) {
      if (!Number.isFinite(x)) { run = 0; sum = 0; continue; }
      run++; sum += x;
      if (run === p) { carry = sum / p; out[i] = carry; }
      continue;
    }
    if (!Number.isFinite(x)) continue;
    carry = k * x + (1 - k) * carry; out[i] = carry;
  }
  return out;
}

for (const n of [500, 2048]) {
  const DATA = mkData(n, 1234 + n);

  test(`I6 — ema/sma/wma/rsi byte-identiques aux natifs (${n} barres)`, () => {
    const sinks = fluxF32('plot ema(close, 20)\nplot sma(close, 14)\nplot wma(close, 9)\nplot rsi(close, 14)', DATA);
    assertByteEqual(sinks[0].columns[0], ema(DATA.close, 20), 'ema20');
    assertByteEqual(sinks[1].columns[0], sma(DATA.close, 14), 'sma14');
    assertByteEqual(sinks[2].columns[0], wma(DATA.close, 9), 'wma9');
    assertByteEqual(sinks[3].columns[0], rsi(DATA.close, 14), 'rsi14');
  });

  test(`I6 — MACD f64 CANONIQUE : ≡ référence f64 pure (sink f32) ; ≈ natif f32-chaîné (${n} barres)`, () => {
    // POLITIQUE f64 (project_flux_precision_policy) : la ligne/signal/hist sont composés en f64 PUR
    // (quantization au sink SEUL), PLUS de fround d'étage. Le golden n'est donc plus le natif f32-chaîné
    // mais une RÉFÉRENCE f64 indépendante, quantizée f32 comme le fait le sink flux → byte-identité.
    const sinks = fluxF32('{macd, signal, hist} = macd(close)\nplot macd\nplot signal\nplot hist', DATA);
    const line = new Float64Array(n).fill(NaN), hist = new Float64Array(n).fill(NaN);
    const ef = emaF64(DATA.close, 12), es = emaF64(DATA.close, 26);
    for (let i = 0; i < n; i++) if (Number.isFinite(ef[i]) && Number.isFinite(es[i])) line[i] = ef[i] - es[i];
    const sg = emaF64(line, 9);
    for (let i = 0; i < n; i++) if (Number.isFinite(line[i]) && Number.isFinite(sg[i])) hist[i] = line[i] - sg[i];
    const q = (a) => { const f = new Float32Array(a.length); f.set(a); return f; }; // même quantization que le sink flux
    assertByteEqual(sinks[0].columns[0], q(line), 'macd.macd ≡ réf f64→f32');
    assertByteEqual(sinks[1].columns[0], q(sg), 'macd.signal ≡ réf f64→f32');
    assertByteEqual(sinks[2].columns[0], q(hist), 'macd.hist ≡ réf f64→f32');
    // ≈ natif f32-chaîné : l'écart (fround d'étage abandonné) est BORNÉ + non-cumulatif — on le DOCUMENTE
    const nat = macd(DATA.close, 12, 26, 9);
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(nat.macd[i])) { assert.ok(Number.isNaN(sinks[0].columns[0][i]), `na@${i}`); continue; }
      const tol = Math.max(1e-2, Math.abs(es[i]) * 3e-6); // ~qq ulp f32 de l'échelle ema (staging natif)
      assert.ok(Math.abs(sinks[0].columns[0][i] - nat.macd[i]) < tol, `macd ≈ natif@${i}: ${sinks[0].columns[0][i]} vs ${nat.macd[i]}`);
    }
  });

  test(`I6 — stdev + bollinger byte-identiques (${n} barres)`, () => {
    const sinks = fluxF32('plot stdev(close, 20)\n{upper, middle, lower} = bollinger(close, 20)\nplot upper\nplot middle\nplot lower', DATA);
    assertByteEqual(sinks[0].columns[0], stddev(DATA.close, 20), 'stdev20');
    const nat = bollinger(DATA.close, 20, 2);
    assertByteEqual(sinks[1].columns[0], nat.upper, 'bb.upper');
    assertByteEqual(sinks[2].columns[0], nat.middle, 'bb.middle');
    assertByteEqual(sinks[3].columns[0], nat.lower, 'bb.lower');
  });
}

test('I6 — stdev SUR TROU : cadence d’ancre live épinglée (mutation N2 pass-6)', async () => {
  const { makeLive } = await import('./interp-live.ts');
  const D = mkData(80, 41);
  D.close[30] = NaN;
  const prog = lowerProgram('plot stdev(close, 4)', parseFlux('plot stdev(close, 4)').tree);
  const inf = inferProgram(prog);
  const res = lowerToDag(prog, inf);
  const run = runDag(res.dag, D);
  assert.ok(run.ok);
  const live = makeLive(res.dag);
  for (let i = 0; i < 80; i++) live.advance({ time: D.time[i], open: D.open[i], high: D.high[i], low: D.low[i], close: D.close[i], volume: D.volume[i] });
  const a = run.sinks[0].columns[0], b = live.sinkColumns()[0].columns[0];
  assert.deepEqual(Buffer.from(b.buffer, b.byteOffset, b.byteLength), Buffer.from(a.buffer, a.byteOffset, a.byteLength), 'sdI doit compter les trous (ancre en lockstep)');
  const f32 = new Float32Array(a.length); f32.set(a);
  assertByteEqual(f32, stddev(D.close, 4), 'et ≡ natif f32');
});

test('I6 — tient aussi sur données à TROUS (na en pleine série)', () => {
  const DATA = mkData(300, 99);
  DATA.close[40] = NaN; DATA.close[41] = NaN; DATA.close[200] = NaN;
  const sinks = fluxF32('plot ema(close, 10)\nplot rsi(close, 14)\nplot sma(close, 20)', DATA);
  assertByteEqual(sinks[0].columns[0], ema(DATA.close, 10), 'ema/troués');
  assertByteEqual(sinks[1].columns[0], rsi(DATA.close, 14), 'rsi/troués');
  assertByteEqual(sinks[2].columns[0], sma(DATA.close, 20), 'sma/troués');
});

test('I6 — stdev : le TÉMOIN à annulation-de-glissement (échoue sur le code pré-fix, prouvé pass-2)', () => {
  // vecteur minimal du relecteur : le 2-passes frais rend f32 74.9505386, le natif (et le
  // port glissant) 74.95057678 — l'arrondi GLISSÉ à l'index 2 est LA différence observable
  const D = mkData(3, 1);
  D.close.set([985985752.5210828, 1000000000, 999999850.0989237]);
  const sinks = fluxF32('plot stdev(close, 2)', D);
  assertByteEqual(sinks[0].columns[0], stddev(D.close, 2), 'témoin slide-cancellation P=2');
});

test('I6 — stdev aux PETITES périodes (P=2/3) et magnitudes pathologiques (balayage large)', () => {
  for (const [mag, seed] of [[8.4e6, 11], [1e-3, 13], [1e9, 17]]) {
    const D = mkData(4000, seed);
    for (let i = 0; i < 4000; i++) { D.close[i] = D.close[i] / 27412.55 * mag; }
    for (const P of [2, 3, 5]) {
      const sinks = fluxF32(`plot stdev(close, ${P})`, D);
      assertByteEqual(sinks[0].columns[0], stddev(D.close, P), `stdev P=${P} mag=${mag} (arrondi GLISSÉ porté)`);
    }
  }
});

test('I6 — change ≡ momentum natif sur le domaine FINI+na (sur ±Inf, la divergence est PAR DESIGN)', () => {
  const D = mkData(800, 23);
  D.close[100] = NaN;
  const sinks = fluxF32('plot change(close, 5)\nplot change(close, 1)', D);
  assertByteEqual(sinks[0].columns[0], momentum(D.close, 5), 'change5 (fini+na)');
  assertByteEqual(sinks[1].columns[0], momentum(D.close, 1), 'change1 (fini+na)');

  // ±Inf : change = TROU (invariant isFinite des kernels Flux) là où momentum natif PROPAGE
  // Inf — momentum n'est pas un oracle fidèle sur Inf ; la divergence est intentionnelle
  const DI = mkData(50, 29);
  DI.close[20] = Infinity;
  const si = fluxF32('plot change(close, 1)', DI);
  assert.ok(Number.isNaN(si[0].columns[0][21]), 'change : Inf = trou (design)');
  assert.ok(!Number.isNaN(momentum(DI.close, 1)[21]), 'momentum natif : propage (≠, assumé)');
});

test('I6 — le clamp vv<0 du stdev MORD (témoin AUTO-VALIDÉ : ses données atteignent vv<0)', () => {
  const n = 60, P = 4;
  const D = mkData(n, 5);
  for (let i = 0; i < n; i++) D.close[i] = 1 + (i % 13) * 1e-10;
  D.close[20] = 1e6; // le pic entre puis SORT de la fenêtre glissante → annulation Q−S²/P
  // auto-validation : la récurrence glissante (même cadence d'ancre) atteint vv<0 quelque part
  let c = 0, S = 0, Q = 0, anch = -1, hit = false;
  for (let i = P - 1; i < n; i++) {
    const st = i + 1 - P;
    if (anch < 0 || i - anch >= P) {
      c = D.close[i]; S = 0; Q = 0;
      for (let j = st; j <= i; j++) { const d = D.close[j] - c; S += d; Q += d * d; }
      anch = i;
    } else {
      const d = D.close[i] - c; S += d; Q += d * d;
      const e = D.close[st - 1] - c; S -= e; Q -= e * e;
    }
    if (Q - (S * S) / P < 0) hit = true;
  }
  assert.ok(hit, 'témoin VALIDE : vv pré-clamp < 0 atteint sur ces données');
  const sinks = fluxF32('plot stdev(close, 4)', D);
  assertByteEqual(sinks[0].columns[0], stddev(D.close, 4), 'clamp anti-négatif ≡ natif (NaN sans lui)');
});

test('I6 — rsi MARCHÉ PLAT → 50 (la branche l<1e-15 ∧ g<1e-15, byte vs natif)', () => {
  const D = mkData(60, 3);
  D.close.fill(42.5);
  const sinks = fluxF32('plot rsi(close, 14)', D);
  assertByteEqual(sinks[0].columns[0], rsi(D.close, 14), 'rsi plat ≡ natif (50, pas 100)');
  assert.equal(sinks[0].columns[0][30], 50, 'immobile = neutre 50');
});

test('I6 — rsi LIVE sur TROUS : reprise du carry Wilder ≡ batch ≡ natif (mutation M1/M3 pass-11)', async () => {
  const { makeLive } = await import('./interp-live.ts');
  const D = mkData(120, 47);
  D.close[60] = NaN; D.close[61] = NaN; D.close[90] = Infinity; // trous POST-graine (na + Inf)
  const prog = lowerProgram('plot rsi(close, 14)', parseFlux('plot rsi(close, 14)').tree);
  const res = lowerToDag(prog, inferProgram(prog));
  const run = runDag(res.dag, D);
  assert.ok(run.ok);
  const live = makeLive(res.dag);
  for (let i = 0; i < 120; i++) live.advance({ time: D.time[i], open: D.open[i], high: D.high[i], low: D.low[i], close: D.close[i], volume: D.volume[i] });
  const a = run.sinks[0].columns[0], b = live.sinkColumns()[0].columns[0];
  assert.deepEqual(Buffer.from(b.buffer, b.byteOffset, b.byteLength), Buffer.from(a.buffer, a.byteOffset, a.byteLength), 'reprise-de-trou live (prev/run) ≡ batch');
  const f32 = new Float32Array(a.length); f32.set(a);
  assertByteEqual(f32, rsi(D.close, 14), '≡ natif (le carry Wilder survit aux trous)');
  assert.ok(Number.isFinite(a[119]), 'et la série FINIT finie (pas de cascade)');
});

test('I6 — trou PENDANT la graine (idx < period) : reset run=0 témoigné, 2 moteurs (F1 pass-12)', async () => {
  const { makeLive } = await import('./interp-live.ts');
  const D = mkData(80, 53);
  D.close[5] = NaN; // trou DANS la fenêtre de seeding (tous les tests antérieurs = post-graine)
  for (const src of ['plot rsi(close, 14)', 'plot ema(close, 20)']) {
    const prog = lowerProgram(src, parseFlux(src).tree);
    const res = lowerToDag(prog, inferProgram(prog));
    const run = runDag(res.dag, D);
    const live = makeLive(res.dag);
    for (let i = 0; i < 80; i++) live.advance({ time: D.time[i], open: D.open[i], high: D.high[i], low: D.low[i], close: D.close[i], volume: D.volume[i] });
    const a = run.sinks[0].columns[0], b = live.sinkColumns()[0].columns[0];
    assert.deepEqual(Buffer.from(b.buffer, b.byteOffset, b.byteLength), Buffer.from(a.buffer, a.byteOffset, a.byteLength), src + ' live≡batch');
    const f32 = new Float32Array(a.length); f32.set(a);
    assertByteEqual(f32, src.includes('rsi') ? rsi(D.close, 14) : ema(D.close, 20), src + ' ≡ natif (graine redémarrée au trou)');
  }
});

test('I6 — rsi MONOTONE → 100 (le bras jumeau du plat→50, byte vs natif, 2 moteurs)', async () => {
  const { makeLive } = await import('./interp-live.ts');
  const D = mkData(60, 3);
  for (let i = 0; i < 60; i++) D.close[i] = 100 + i; // strictement croissant : zéro perte
  const prog = lowerProgram('plot rsi(close, 14)', parseFlux('plot rsi(close, 14)').tree);
  const res = lowerToDag(prog, inferProgram(prog));
  const run = runDag(res.dag, D);
  assert.equal(run.sinks[0].columns[0][30], 100, 'monotone = sur-acheté 100 (pas 50)');
  const f32 = new Float32Array(run.sinks[0].columns[0].length); f32.set(run.sinks[0].columns[0]);
  assertByteEqual(f32, rsi(D.close, 14), '≡ natif');
  const live = makeLive(res.dag);
  for (let i = 0; i < 60; i++) live.advance({ time: D.time[i], open: D.open[i], high: D.high[i], low: D.low[i], close: D.close[i], volume: D.volume[i] });
  const a = run.sinks[0].columns[0], b = live.sinkColumns()[0].columns[0];
  assert.deepEqual(Buffer.from(b.buffer, b.byteOffset, b.byteLength), Buffer.from(a.buffer, a.byteOffset, a.byteLength), 'live≡batch');
});

// ── MATRICE byte-identité systématique (audit 3b : « périodes non balayées, 0 classe hostile
// tabulée, pas de na=w barres ») — remplace le mono-exemple par le PRODUIT COMPLET. L'enveloppe
// byte-exacte flux-f32 ≡ natif-f32 est CLOSE (probe : 210/210) : les kernels carry/fenêtre-somme
// matchent le natif À L'OCTET même sur trous/±Inf/plat/monotone. Contraste À DESSEIN : les kernels
// highest/lowest full-window (classe williamsR) divergent par design — ABSENTS de cette matrice.
const MX_KERNELS = [
  { name: 'ema', flux: (p) => `plot ema(close, ${p})`, nat: (D, p) => ema(D.close, p), warm: (p) => p - 1 },
  { name: 'sma', flux: (p) => `plot sma(close, ${p})`, nat: (D, p) => sma(D.close, p), warm: (p) => p - 1 },
  { name: 'wma', flux: (p) => `plot wma(close, ${p})`, nat: (D, p) => wma(D.close, p), warm: (p) => p - 1 },
  { name: 'rsi', flux: (p) => `plot rsi(close, ${p})`, nat: (D, p) => rsi(D.close, p), warm: (p) => p },
  { name: 'stdev', flux: (p) => `plot stdev(close, ${p})`, nat: (D, p) => stddev(D.close, p), warm: (p) => p - 1 },
];
const MX_PERIODS = [2, 3, 9, 14, 20, 50]; // lo/singuliers {2,3} … défaut {9,14,20} … hi {50}
const MX_HOSTILE = [
  { name: 'clean', mut: (D) => D },
  { name: 'hole-mid', mut: (D) => { D.close[150] = NaN; return D; } },
  { name: 'hole-seed', mut: (D) => { D.close[1] = NaN; return D; } },   // trou DANS la fenêtre de graine
  { name: 'holes-x3', mut: (D) => { D.close[40] = NaN; D.close[41] = NaN; D.close[200] = NaN; return D; } },
  { name: 'plateau', mut: (D) => { D.close.fill(42.5); return D; } },
  { name: 'monotone', mut: (D) => { for (let i = 0; i < D.close.length; i++) D.close[i] = 100 + i * 0.5; return D; } },
  { name: 'inf', mut: (D) => { D.close[120] = Infinity; return D; } },  // ±Inf = trou (invariant isFinite)
];

test('I6 — MATRICE byte-identité : {ema,sma,wma,rsi,stdev} × 6 périodes × 7 classes hostiles ≡ natif f32 (à l’octet)', () => {
  const N = 300;
  let cases = 0;
  for (const K of MX_KERNELS) for (const P of MX_PERIODS) for (const H of MX_HOSTILE) {
    const D = H.mut(mkData(N, 1234 + P));
    const col = fluxF32(K.flux(P), D)[0].columns[0];
    assertByteEqual(col, K.nat(D, P), `${K.name}(${P})/${H.name}`);
    cases++;
  }
  assert.equal(cases, MX_KERNELS.length * MX_PERIODS.length * MX_HOSTILE.length, 'anti-vacuité : la matrice complète a tourné');
});

test('I6 — loi warm-up « na = w barres » : run de na EN TÊTE exact (indépendant du natif) puis TOUT fini (données propres)', () => {
  // oracle INDÉPENDANT (pas le natif) : la forme close du warm-up. Mord un kernel qui émettrait
  // une barre trop tôt/tard (w±1) OU qui laisserait FUIR un na après la graine (carry cassé).
  const N = 300;
  for (const K of MX_KERNELS) for (const P of MX_PERIODS) {
    const D = mkData(N, 4321 + P);
    const col = fluxF32(K.flux(P), D)[0].columns[0];
    let firstFinite = -1;
    for (let i = 0; i < N; i++) if (!Number.isNaN(col[i])) { firstFinite = i; break; }
    assert.equal(firstFinite, K.warm(P), `${K.name}(${P}) : 1ʳᵉ valeur finie @ w=${K.warm(P)} (na = w barres)`);
    for (let i = 0; i < firstFinite; i++) assert.ok(Number.isNaN(col[i]), `${K.name}(${P}) : na plein AVANT le warm-up @${i}`);
    for (let i = firstFinite; i < N; i++) assert.ok(!Number.isNaN(col[i]), `${K.name}(${P}) : AUCUNE fuite na après le warm-up @${i}`);
  }
});
