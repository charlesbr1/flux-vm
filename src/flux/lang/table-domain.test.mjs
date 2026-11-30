// ─────────────────────────────────────────────────────────────────────────────
// S10 — règles de rôle P⁰ (§6 L360/§9) + libs de domaine fin.*/econ.* (§6) +
// geom.*/layout.* (§6b). Réalisation : entrées NATIVES de namespace (décision
// kickoff S10 (a), extension A1 — 0 op runtime neuf, 0 grammaire, 0 sorte).
//
// §1 : le COIN SANS-DIMENSION exécutable — la table de kinds §6 en assertions.
//   ×-P⁰ → num (ratio×ratio la SEULE arête ajoutée S10a ; osc×osc/num×num déjà)
//   ÷-P⁰ → ratio (as-built L832 — vérifié ici comme loi, pas comme changement)
// ─────────────────────────────────────────────────────────────────────────────
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, requiredAssets } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';

function compile(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse : ${src}`);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  return { prog, inf, errs: inf.diagnostics.filter((d) => d.severity === 'error') };
}
function dagOf(src) {
  const { prog, inf, errs } = compile(src);
  assert.deepEqual(errs, [], `infer : ${src}`);
  const res = lowerToDag(prog, inf);
  assert.deepEqual(res.unsupported, [], `lowering : ${src}`);
  assert.ok(res.dag, `dag : ${src}`);
  return res.dag;
}
function unsupOf(src) {
  const { prog, inf } = compile(src);
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag, null, `dag null attendu : ${src}`);
  return res.unsupported.map((u) => u.what).join(' | ') + ' ' + res.diagnostics.map((d) => d.message).join(' | ');
}
const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
function runBoth(dag, data, what) {
  const r = runDag(dag, data);
  assert.ok(r.ok, `interp (${what}) : ${r.ok ? '' : r.error}`);
  const live = makeLive(dag);
  assert.ok(!('ok' in live), `live (${what})`);
  const keys = requiredAssets(dag);
  for (let i = 0; i < data.close.length; i++) {
    const assets = {};
    for (const k of keys) {
      const a = data.assets?.[k];
      if (a) assets[k] = { time: a.time[i], open: a.open[i], high: a.high[i], low: a.low[i], close: a.close[i], volume: a.volume[i] };
    }
    live.advance({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i], assets });
  }
  const lc = live.sinkColumns();
  for (let s = 0; s < r.sinks.length; s++) {
    for (let c = 0; c < r.sinks[s].columns.length; c++) {
      const ua = u64(lc[s].columns[c]), ub = u64(r.sinks[s].columns[c]);
      for (let i = 0; i < ua.length; i++) assert.equal(ua[i], ub[i], `${what} sink ${s} col ${c} barre ${i} (live≡batch)`);
    }
  }
  return r;
}
function mkData(n, vals = null) {
  const time = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n),
    low = new Float64Array(n), close = new Float64Array(n), volume = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    time[i] = 1700000100 + i * 60;
    const v = vals ? vals[i] : 100 + ((i * 37) % 23) - ((i * 11) % 7);
    close[i] = v; open[i] = v - 1; high[i] = v + 2; low[i] = v - 3;
    volume[i] = 1000 + ((i * 13) % 29);
  }
  return { time, open, high, low, close, volume };
}
const col = (r, s, c) => r.sinks[s].columns[c];
const eqNa = (got, want, msg) => {
  if (Number.isNaN(want)) assert.ok(Number.isNaN(got), `${msg} — na attendu, reçu ${got}`);
  else assert.ok(Math.abs(got - want) < 1e-9, `${msg} — ${want} attendu, reçu ${got}`);
};
function kindOf(src, bind) {
  const { inf, errs } = compile(src);
  assert.deepEqual(errs, [], `infer : ${src}`);
  return inf.summary.find((s) => s.startsWith(`${bind}: `));
}
function errsOf(src) {
  const { errs } = compile(src);
  assert.ok(errs.length > 0, `erreur d'infer attendue : ${src}`);
  return errs.map((d) => `${d.code} ${d.message}`).join(' | ');
}

// ── §1 rôles P⁰ ─────────────────────────────────────────────────────────────

test('S10a §1 — ×-P⁰ → num : ratio×ratio (l\'arête S10a), osc×osc (R²), retombée fx×fx', () => {
  // ratio×ratio → num (l'arête ajoutée — avant S10a : ratio)
  const s1 = kindOf('x = (close / open) * (high / low)\nplot x', 'x');
  assert.ok(s1.includes('x: num'), `ratio×ratio → num — reçu ${s1}`);
  // osc×osc → num (déjà as-built via isArithSpine) : R² = correl²
  const s2 = kindOf('c = stat.correl([close, open], [low, high])\nr2 = c * c\nplot r2', 'r2');
  assert.ok(s2.includes('r2: num'), `R² = osc×osc → num — reçu ${s2}`);
  // osc×ratio → num
  const s3 = kindOf('c = stat.correl([close, open], [low, high])\nx = c * (close / open)\nplot x', 'x');
  assert.ok(s3.includes('x: num'), `osc×ratio → num — reçu ${s3}`);
  // retombée §9 : fx×fx → num (l'annotation fx TOMBE — même arête)
  const s4 = kindOf('fxr = series("BTC-USD").close / series("BTC-EUR").close\nx = fxr * fxr\nplot x == x ? 1 : 0', 'x');
  assert.ok(s4.includes('x: num'), `fx×fx → num (§9) — reçu ${s4}`);
});

test('S10a §1b — ÷-P⁰ → ratio (loi as-built vérifiée) : sharpe-forme, beta-forme', () => {
  // ratio÷ratio → ratio
  const s1 = kindOf('x = (close / open) / (high / low)\nplot x', 'x');
  assert.ok(s1.includes('x: ratio'), `ratio÷ratio → ratio — reçu ${s1}`);
  // sharpe-forme : mean(osc)÷stdev(osc) = osc÷osc → ratio (§6 table, ligne Sharpe)
  const s2 = kindOf('c = stat.correl([close, open], [low, high])\ns = stat.mean([c, c, c]) / stat.stdev([c, c, c])\nplot s', 's');
  assert.ok(s2.includes('s: ratio'), `sharpe = osc÷osc → ratio — reçu ${s2}`);
  // num÷num → ratio (ligne beta §6)
  const s3 = kindOf('x = (close / open * (high / low)) / ((low / open) * (high / close))\nplot x', 'x');
  assert.ok(s3.includes('x: ratio'), `num÷num → ratio — reçu ${s3}`);
});

test('S10a §1c — auto-correction dispersion (obs S5 r5) : variance/covar(vec<ratio>) → num, beta → ratio', () => {
  // variance d'un vec<ratio> : δ(ratio)·δ(ratio) = ratio×ratio → num (avant S10a : ratio)
  const s1 = kindOf('v = stat.variance([close / open, high / low, low / open])\nplot v', 'v');
  assert.ok(s1.includes('v: num'), `variance(vec<ratio>) → num — reçu ${s1}`);
  const s2 = kindOf('c = stat.covar([close / open, high / low], [low / open, high / close])\nplot c', 'c');
  assert.ok(s2.includes('c: num'), `covar(vec<ratio>) → num — reçu ${s2}`);
  // beta sur vecs ratio : covar num ÷ variance num → ratio (chaîne complète §6)
  const s3 = kindOf('b = stat.beta([close / open, high / low], [low / open, high / close])\nplot b', 'b');
  assert.ok(s3.includes('b: ratio'), `beta(vec<ratio>) → ratio — reçu ${s3}`);
  // covMat de colonnes ratio : cellules num (dispersionProductKind partagé §4-16)
  const s4 = kindOf('m = stat.covMat([[close / open, high / low], [low / open, high / close]])\nplot m[0][0]', 'm');
  assert.ok(s4.includes('m: vec(vec(num'), `covMat(ratio) cellules → num — reçu ${s4}`);
});

test('S10a §1d — négatifs : le dimensionné et le lit ne bougent PAS', () => {
  // D × sans-dim → D (A2, inchangé)
  const s1 = kindOf('x = close * (high / low)\nplot x', 'x');
  assert.ok(s1.includes('x: price'), `price×ratio → price (A2 intact) — reçu ${s1}`);
  // lit × ratio → ratio (rôle préservé par lit, L713 intact)
  const s2 = kindOf('x = (close / open) * 2\nplot x', 'x');
  assert.ok(s2.includes('x: ratio'), `lit×ratio → ratio (préservation lit) — reçu ${s2}`);
  // price×price → P² (dim×dim intact)
  const s3 = kindOf('x = close * open\nplot x == x ? 1 : 0', 'x');
  assert.ok(s3.includes('dim[P^2]'), `price×price → P² intact — reçu ${s3}`);
});

// ── §2 fin.* / econ.* (S10b) ────────────────────────────────────────────────

test('S10b §2 — kinds fin.* : la table §6 exécutable (sharpe/volatility/pctChange/cagr/drawdown/cvar/rollOls)', () => {
  const s1 = kindOf('c = stat.correl([close, open], [low, high])\ns = fin.sharpe([c, c, c])\nplot s', 's');
  assert.ok(s1.includes('s: ratio'), `sharpe → ratio — reçu ${s1}`);
  const s2 = kindOf('v = fin.volatility([close, open, low])\nplot v == v ? 1 : 0', 'v');
  assert.ok(s2.includes('v: level'), `volatility(vec<price>) → level (δ price, §6) — reçu ${s2}`);
  const s3 = kindOf('c = stat.correl([close, open], [low, high])\nv = fin.volatility([c, c, c])\nplot v', 'v');
  assert.ok(s3.includes('v: osc'), `volatility(vec<osc>) → osc (δ osc) — reçu ${s3}`);
  const s4 = kindOf('p = fin.pctChange(close, open)\nplot p', 'p');
  assert.ok(s4.includes('p: osc'), `pctChange → osc pinné — reçu ${s4}`);
  const s5 = kindOf('g = fin.cagr([close / open, high / low], barsPerYear: 252)\nplot g', 'g');
  assert.ok(s5.includes('g: osc'), `cagr → osc pinné — reçu ${s5}`);
  const s6 = kindOf('d = fin.drawdown(close)\nm = fin.maxDrawdown(close)\nplot d, m', 'd');
  assert.ok(s6.includes('d: osc'), `drawdown → osc pinné — reçu ${s6}`);
  const s7 = kindOf('c = stat.correl([close, open], [low, high])\nq = fin.cvar([c, c, c, c], 0.5)\nplot q', 'q');
  assert.ok(s7.includes('q: osc(-1,1)'), `cvar → el PRÉSERVÉ (moyenne convexe in-bound) — reçu ${s7}`);
  const s8 = kindOf('b = fin.rollOls(returns(close), returns(open), 4)\nplot b', 'b');
  assert.ok(s8.includes('b: ratio'), `rollOls(returns, returns) → ratio (KILLER #4, §6) — reçu ${s8}`);
  const s9 = kindOf('i = econ.laspeyres([close, open], [low, high], [volume, volume])\nplot i', 'i');
  assert.ok(s9.includes('i: ratio'), `laspeyres → ratio PINNÉ — reçu ${s9}`);
  const s10 = kindOf('i = econ.fisher([close, open], [low, high], [volume, volume], [volume, volume])\nplot i', 'i');
  assert.ok(s10.includes('i: ratio'), `fisher → ratio PINNÉ (√(L·P) serait num sans le pin) — reçu ${s10}`);
});

test('S10b §2b — gates fin.*/econ.* : sans-dim, labels stricts, décimal, alpha, dims incohérentes', () => {
  assert.match(errsOf('s = fin.sharpe([close, open, low])\nplot s'), /SANS-dimension/);
  assert.match(errsOf('s = fin.sharpe([1, 2, 3], foo: 1)\nplot s'), /label.*inconnu/);
  assert.match(errsOf('s = fin.sharpe([1, 2, 3], barsPerYear: 0)\nplot s'), /barsPerYear/);
  assert.match(errsOf('s = fin.sharpe([1, 2, 3], barsPerYear: volume)\nplot s'), /barsPerYear/);
  assert.match(errsOf('p = fin.pctChange(close, volume)\nplot p'), /SANS-dimension/);
  assert.match(errsOf('p = fin.pctChange(1.50d, 2.00d)\nplot p'), /décimal|toFloat/);
  assert.match(errsOf('q = fin.cvar([1, 2, 3], 0)\nplot q'), /alpha/);
  assert.match(errsOf('q = fin.cvar([1, 2, 3], 1.5)\nplot q'), /alpha/);
  assert.match(errsOf('b = fin.rollOls(returns(close), returns(open), 1)\nplot b'), /n = entier/);
  assert.match(errsOf('i = econ.laspeyres([close, open], [volume, volume], [volume, volume])\nplot i'), /SANS-dimension/);
  assert.match(errsOf('s = fin.sortino([close > 0, close > 0])\nplot s'), /ARITHMÉTIQUE|SANS-dimension/);
  // réseau de tri borné (lowering) : cvar > VEC_SORT_MAX
  const big = `[${Array.from({ length: 33 }, (_, i) => i + 1).join(', ')}]`;
  assert.match(unsupOf(`q = fin.cvar(${big}, 0.5)\nplot q`), /tri DÉPLIÉ|≤ 32/);
});

test('S10b §2c — goldens : sharpe (√6), sortino, volatility, cagr, cvar (+ na honnête), econ 1.75', () => {
  const data = mkData(4);
  const r = runBoth(dagOf([
    's1 = fin.sharpe([0.01, 0.02, 0.03])',
    's2 = fin.sharpe([0.01, 0.02, 0.03], 0.01)',
    's3 = fin.sharpe([0.01, 0.02, 0.03], barsPerYear: 252)',
    'so = fin.sortino([0.02, 0 - 0.01, 0.03, 0 - 0.02])',
    'v1 = fin.volatility([100, 102, 98])',
    'g1 = fin.cagr([100, 121], barsPerYear: 2)',
    'g2 = fin.cagr([100, 121])',
    'q1 = fin.cvar([0.03, 0.01, 0.02, 0.05, 0.04], 0.4)',
    'q2 = fin.cvar([close[10] / close - 1, close[11] / close - 1, 0.01], 1)',
    'iL = econ.laspeyres([2, 3], [1, 2], [10, 5])',
    'iP = econ.paasche([2, 3], [1, 2], [8, 4])',
    'iF = econ.fisher([2, 3], [1, 2], [10, 5], [8, 4])',
    'plot s1, s2, s3, so, v1, g1',
    'plot g2, q1, q2, iL, iP, iF',
  ].join('\n')), data, 'fin-goldens');
  const b = 2;
  eqNa(col(r, 0, 0)[b], Math.sqrt(6), 'sharpe [1,2,3]% = √6 (population)');
  eqNa(col(r, 0, 1)[b], Math.sqrt(6) / 2, 'sharpe rf=1% = √6/2');
  eqNa(col(r, 0, 2)[b], Math.sqrt(6) * Math.sqrt(252), 'sharpe annualisé ×√252');
  eqNa(col(r, 0, 3)[b], 0.005 / Math.sqrt(1.25e-4), 'sortino : baisse = √(mean min(x,0)²) population');
  eqNa(col(r, 0, 4)[b], Math.sqrt(8 / 3), 'volatility population √(8/3)');
  eqNa(col(r, 0, 5)[b], 1.21 * 1.21 - 1, 'cagr (121/100)^2 − 1');
  eqNa(col(r, 1, 0)[b], 0.21, 'cagr par-barre (121/100)^1 − 1');
  eqNa(col(r, 1, 1)[b], 0.015, 'cvar α=0.4 : moyenne des 2 pires {0.01, 0.02}');
  eqNa(col(r, 1, 2)[b], NaN, 'cvar : moins de k non-na → na HONNÊTE');
  eqNa(col(r, 1, 3)[b], 1.75, 'laspeyres (20+15)/(10+10)');
  eqNa(col(r, 1, 4)[b], 1.75, 'paasche (16+12)/(8+8)');
  eqNa(col(r, 1, 5)[b], 1.75, 'fisher √(1.75²)');
});

test('S10b §2d — drawdown/maxDrawdown : running-max scan, na-warmup absorbé, séries par-barre', () => {
  const data = mkData(4, [100, 120, 90, 110]);
  const r = runBoth(dagOf('d = fin.drawdown(close)\nm = fin.maxDrawdown(close)\nplot d, m'), data, 'drawdown');
  const want = [0, 0, 90 / 120 - 1, 110 / 120 - 1];
  const wantM = [0, 0, 90 / 120 - 1, 90 / 120 - 1];
  for (let i = 0; i < 4; i++) {
    eqNa(col(r, 0, 0)[i], want[i], `drawdown barre ${i}`);
    eqNa(col(r, 0, 1)[i], wantM[i], `maxDrawdown barre ${i}`);
  }
});

test('S10b §2d-bis — [R27] drawdown/maxDrawdown : un na INTÉRIEUR empoisonne (masque collant), le warm-up reste sauté', () => {
  // ① Le nœud max du scan est na-SKIPPING : une barre INCONNUE était résolue en « pas un
  //   nouveau pic » — maxDD BIT-IDENTIQUE au cas concret, −0.25 servi sur dd[3]=na puis
  //   −0.40 final, sans drapeau, quand le trou pouvait cacher −0.88 (loi [R20] : la
  //   direction SOUS-ESTIME le risque ; frère de cvar [R25-F3] laissé sur place)
  const data = mkData(8, [10, 20, 15, 999, 12, 18, 14, 16]);
  const r = runBoth(dagOf([
    'x = if close > 998.0 then (close - close) / (close - close) else close',
    'plot x, fin.drawdown(x), fin.maxDrawdown(x)',
  ].join('\n')), data, 'r27-dd-trou');
  for (let i = 0; i < 3; i++) {
    assert.equal(col(r, 0, 1)[i], [0, 0, 15 / 20 - 1][i], `dd[${i}] pré-trou intact STRICT`);
    assert.equal(col(r, 0, 2)[i], [0, 0, 15 / 20 - 1][i], `maxDD[${i}] pré-trou intact STRICT`);
  }
  for (let i = 3; i < 8; i++) {
    eqNa(col(r, 0, 1)[i], NaN, `dd[${i}] na dès le trou (rm inconnu pour toujours)`);
    eqNa(col(r, 0, 2)[i], NaN, `maxDD[${i}] na dès le trou (avant : −0.25/−0.40 concrets)`);
  }
  // ② le témoin −0.88 : si le trou de ① valait 2.4, la vérité était −0.88 — tout-fini EXACT
  const r2 = runBoth(dagOf('plot fin.drawdown(close), fin.maxDrawdown(close)'), mkData(8, [10, 20, 15, 2.4, 12, 18, 14, 16]), 'r27-dd-088');
  assert.equal(col(r2, 0, 1)[7], 2.4 / 20 - 1, 'maxDD final = 2.4/20−1 STRICT (≈−0.88 — ce que ① ne peut plus affirmer)');
  // ③ warm-up : les na de TÊTE (avant le 1er x fini) restent SAUTÉS — parité bit incumbent
  //   (M-R27-DDSTARTED, masque armé sans démarrage, rendrait na pour toujours)
  const r3 = runBoth(dagOf('y = sma(close, 4)\nplot fin.drawdown(y), fin.maxDrawdown(y)'), mkData(8, [10, 11, 12, 13, 14, 15, 16, 17]), 'r27-dd-warmup');
  for (let i = 0; i < 3; i++) { eqNa(col(r3, 0, 0)[i], NaN, `warm-up dd[${i}] na`); eqNa(col(r3, 0, 1)[i], NaN, `warm-up maxDD[${i}] na`); }
  for (let i = 3; i < 8; i++) {
    assert.equal(col(r3, 0, 0)[i], 0, `dd[${i}] = 0 STRICT après warm-up (sma d'échelle monotone)`);
    assert.equal(col(r3, 0, 1)[i], 0, `maxDD[${i}] = 0 STRICT après warm-up`);
  }
});

test('S10b §2e — rollOls ≡ composition stat.covar(window)÷stat.variance(window) BYTE-IDENTIQUE (§6 L364)', () => {
  const data = mkData(10);
  const r1 = runBoth(dagOf('b = fin.rollOls(returns(close), returns(open), 4)\nplot b'), data, 'rollOls');
  const r2 = runBoth(dagOf([
    'y = returns(close)',
    'x = returns(open)',
    'b = stat.covar(window(y, 4), window(x, 4)) / stat.variance(window(x, 4))',
    'plot b',
  ].join('\n')), data, 'rollOls-composé');
  const a = u64(col(r1, 0, 0)), c = u64(col(r2, 0, 0));
  for (let i = 0; i < a.length; i++) assert.equal(a[i], c[i], `rollOls ≡ composition, barre ${i} (bit-exact)`);
});

test('S10b §2f — blackScholes (kinds vrais + goldens + parité) & impliedVol (Newton-vega, roundtrip, échec honnête)', () => {
  const s1 = kindOf('o = fin.blackScholes(close, open, 1, 0.05, 0.2)\nplot o.d1', 'o');
  assert.ok(s1.includes('call: price') && s1.includes('delta: ratio') && s1.includes('vega: price') && s1.includes('d1: num'),
    `blackScholes kinds §6 (call price, delta ratio, vega price) — reçu ${s1}`);
  const s2 = kindOf('iv = fin.impliedVol(close, close, open, 1, 0.05, 8)\nplot iv.converged', 'iv');
  assert.ok(s2.includes('sigma: num') && s2.includes('converged: signal'), `impliedVol kinds — reçu ${s2}`);
  assert.match(errsOf('o = fin.blackScholes(close, volume, 1, 0.05, 0.2)\nplot o.call'), /SANS-dimension/);
  assert.match(errsOf('o = fin.blackScholes(close, open, close, 0.05, 0.2)\nplot o.call'), /SANS-dimension/);
  assert.match(errsOf('iv = fin.impliedVol(close, close, open, 1, 0.05, 100)\nplot iv.sigma'), /64|plafond/);
  const data = mkData(4);
  const r = runBoth(dagOf([
    'o = fin.blackScholes(100, 100, 1, 0.05, 0.2)',
    'iv = fin.impliedVol(o.call, 100, 100, 1, 0.05, 12)',
    'lo = fin.impliedVol(0.000001, 100, 100, 1, 0.05, 12)', // < intrinsèque : AUCUNE solution
    'plot o.call, o.put, o.delta, o.gamma, o.vega, o.theta',
    'plot iv.sigma, iv.converged, lo.converged',
  ].join('\n')), data, 'black-scholes');
  const b = 2;
  const tol = (got, want, t, msg) => assert.ok(Math.abs(got - want) < t, `${msg} — ${want} attendu ±${t}, reçu ${got}`);
  // goldens (miroir A&S hors-ligne) + valeur canonique (erf exact) à 1e-3
  tol(col(r, 0, 0)[b], 10.450575415435083, 1e-6, 'call (A&S)');
  tol(col(r, 0, 0)[b], 10.450583572185565, 1e-3, 'call (canonique)');
  tol(col(r, 0, 1)[b], 5.5735178655064956, 1e-6, 'put');
  tol(col(r, 0, 2)[b], 0.63683058600703024, 1e-6, 'delta = Φ(d1)');
  tol(col(r, 0, 3)[b], 0.018762017345846895, 1e-8, 'gamma');
  tol(col(r, 0, 4)[b], 37.524034691693792, 1e-5, 'vega');
  tol(col(r, 0, 5)[b], -6.4140276284327769, 1e-5, 'theta');
  // parité put-call C − P = S − K·e^(−rT) : ALGÉBRIQUE à travers le MÊME Φ (erf impair exact)
  tol(col(r, 0, 0)[b] - col(r, 0, 1)[b], 100 - 100 * Math.exp(-0.05), 1e-9, 'parité put-call');
  // roundtrip : IV(BS(σ=0.2)) = 0.2 — Newton quadratique depuis le seed Brenner-Subrahmanyam
  tol(col(r, 1, 0)[b], 0.2, 1e-9, 'impliedVol roundtrip σ');
  eqNa(col(r, 1, 1)[b], 1, 'impliedVol converged (résidu < 1e-9)');
  eqNa(col(r, 1, 2)[b], 0, 'prix < intrinsèque : converged = 0 (drapeau HONNÊTE, jamais un σ menteur)');
});

// R17 — l'idiome CANONIQUE de l'API : un strike LITTÉRAL sur un sous-jacent série. Il était
// refusé (« s÷k doit être SANS-dimension — price ÷ lit ») alors que le jumeau `close - 90.0`
// adopte le littéral depuis toujours ; le corpus entier CONTOURNAIT l'API par `close*0.0 + 90.0`.
// L'adoption est le miroir exact du ± et ne troue rien : deux littéraux restent deux littéraux,
// et un sous-jacent taggé transmet son tag au strike — ce qui est la vérité, le littéral étant
// dans SA devise. Mutant M-BS-NOLITADOPT.
test('S10b §2f-quater — blackScholes/impliedVol* : le strike LITTÉRAL est adopté, les gardes tiennent (R17)', () => {
  const ok = (src) => { const { errs } = compile(src); return errs.length === 0; };
  const gate = (src) => { const { errs } = compile(src); return errs.some((d) => d.code === 'ErrDim'); };
  assert.ok(ok('b = fin.blackScholes(close, 90.0, 1, 0.05, 0.2)\nplot b.call'),      'strike littéral sur série : CLEAN');
  assert.ok(ok('b = fin.blackScholes(100.0, open, 1, 0.05, 0.2)\nplot b.call'),      'spot littéral sur série : CLEAN (symétrique)');
  assert.ok(ok('o = fin.blackScholes(close, 90.0, 1, 0.05, 0.2)\nb = fin.impliedVol(o.call, close, 90.0, 1, 0.05, 12)\nplot b.sigma'), 'impliedVol strike littéral : CLEAN');
  assert.ok(ok('b = fin.blackScholes(100.0, 90.0, 1, 0.05, 0.2)\nplot b.call'),      'deux littéraux : CLEAN (inchangé)');
  // les gardes ne doivent PAS être trouées par l'adoption
  assert.ok(gate('b = fin.blackScholes(close, volume, 1, 0.05, 0.2)\nplot b.call'),  'famille ≠ (volume en k) reste GATÉE');
  assert.ok(gate('b = fin.blackScholes(series("BTC-USD").close, series("BTC-EUR").close, 1, 0.05, 0.2)\nplot b.call'), 'cross-devise reste GATÉ');
  // le tag du sous-jacent se PROPAGE au résultat quand le strike est littéral
  const k = kindOf('b = fin.blackScholes(series("BTC-USD").close, 90.0, 1, 0.05, 0.2)\nplot b.call', 'b');
  assert.ok(k.includes('price[BTC,USD]'), `strike littéral : la prime garde le tag du sous-jacent — reçu ${k}`);
});

// R16 — le PLANCHER σ ≥ 1e-9 (max A8, « itéré gardé en domaine ») n'avait AUCUN filet :
// le mutant qui l'ôtait SURVIVAIT aux 5 bancs (classe non-vacuité R2②/R3). Sans lui, un prix
// hors-domaine (sous l'intrinsèque, ou quasi nul) fait plonger Newton vers les σ NÉGATIFS —
// une volatilité négative n'a pas de sens et ruissellerait dans le dataflow. Mutant M-IV-NOFLOOR.
// R16 [GO owner] — `converged` conjoint désormais l'INCERTITUDE EN σ. Le résidu seul apparie
// un PRIX : là où vega passe sous la résolution f64 (prix collé à l'intrinsèque), TOUT σ d'un
// large intervalle satisfait |V(σ)−p| < 1e-9. Mesuré sur 7180 contrats, la loi S9 r2 SEULE
// laissait passer 1367 feux verts sur une σ fausse, pire cas σ = 3.10 rendu pour σ_vrai = 0.05
// (61×) ; avec le gate, 0 — et l'erreur σ MAXIMALE parmi les 3086 verts tombe à 2.55e-7.
// Le critère est (|résidu| + ulp(V))/vega < 1e-6, INVARIANT D'ÉCHELLE de prix (un seuil sur
// vega seule serait scale-dépendant). Mutants M-IV-NOSIGMAGATE / M-IV-VEGAABS / M-IV-NOCAP.
test('S10b §2f-ter — impliedVol/impliedVolPut : le feu vert porte une GARANTIE ÉNONÇABLE sur σ (R16, corrigée R17)', () => {
  const data = mkData(4);
  const two = (src) => { const r = runBoth(dagOf(src), data, 'garantie σ'); return [col(r, 0, 0)[2], col(r, 0, 1)[2]]; };
  const bsOf = (s, k, t, r, sg) => { const rr = runBoth(dagOf(`o = fin.blackScholes(${s}, ${k}, ${t}, ${r}, ${sg})\nplot o.call, o.put`), data, 'bs'); return { c: col(rr, 0, 0)[2], p: col(rr, 0, 1)[2] }; };
  const solve = (fn, px, s, k) => two(`iv = fin.${fn}(${px}, ${s}, ${k}, 1, 0.05, 24)\nplot iv.sigma, iv.converged`);

  // ① le feu vert ne ment plus là où σ n'est pas déterminée (vega sous la résolution).
  for (const [fn, s, lbl] of [['impliedVol', 600, 'call 6× ITM'], ['impliedVol', 2000, 'call 20× ITM'],
    ['impliedVol', 100000, 'call 1000× ITM'], ['impliedVolPut', 10, 'put 10× ITM'], ['impliedVolPut', 5, 'put 20× ITM']]) {
    const px = bsOf(s, 100, 1, 0.05, 0.25);
    const [sg, cv] = solve(fn, fn === 'impliedVolPut' ? px.p : px.c, s, 100);
    assert.ok(cv === 0 || Math.abs(sg - 0.25) <= 1e-6,
      `${lbl} : converged=1 EXIGE σ juste à 1e-6 — reçu σ=${sg} (vraie 0.25) sous drapeau ${cv}`);
  }
  // ①bis le TERME ulp est PORTANT, et voici son témoin. Ici le résidu vaut ZÉRO (le prix est
  // collé à l'intrinsèque) : le seul quotient |résidu|/vega vaudrait 0 et laisserait passer le
  // feu vert. C'est la LARGEUR DU PLATEAU du prix, ulp(V) ≈ |V|·2⁻⁵², qui révèle que σ n'y est
  // pas déterminée — vega = 1.25e-9 pour un prix de 28.76, et la σ rendue est fausse de 0.01 %,
  // cent fois la garantie. Sans ce terme, la grille de 7180 contrats rend 4 feux verts menteurs.
  for (const [s, k] of [[35, 100], [3500, 10000]]) {
    const px = bsOf(s, k, 3, 0.15, 0.05);
    const [sg, cv] = two(`iv = fin.impliedVolPut(${px.p}, ${s}, ${k}, 3, 0.15, 24)\nplot iv.sigma, iv.converged`);
    assert.ok(cv === 0 || Math.abs(sg - 0.05) <= 1e-6,
      `put ITM à vega effondrée (S=${s} K=${k}) : converged=1 EXIGE σ juste à 1e-6 — reçu σ=${sg} (vraie 0.05) sous drapeau ${cv}`);
  }

  // ①quater LA CONSTANTE 1e-6 DOIT AVOIR UN FILET (R19). Le mutant qui la relâchait à 1e-3
  // SURVIVAIT à tout le banc : le nombre de la garantie énoncée pouvait dériver sans qu'un test
  // bronche (classe non-vacuité R2②/R3, comme le plancher σ de R16). Ces deux témoins mentent
  // à tol=1e-3 et disent vrai à 1e-6.
  for (const [px, s, k, t, r, mi, sv] of [
    [419.0828786376263, 1000, 500, 3, -0.05, 24, 0.2],
    [1522481.260412328, 15000000, 13500000, 0.08333333333333333, 0.02, 32, 1e-9],
  ]) {
    const [sg, cv] = two(`iv = fin.impliedVol(${px}, ${s}, ${k}, ${t}, ${r}, ${mi})\nplot iv.sigma, iv.converged`);
    assert.ok(cv === 0 || Math.abs(sg - sv) <= 1e-6,
      `tolérance de la garantie : converged=1 EXIGE σ juste à 1e-6 — reçu σ=${sg} (vraie ${sv}) sous drapeau ${cv}`);
  }

  // ①ter FENÊTRE ASYMÉTRIQUE — le témoin qui manquait, et qui tue la forme SOMME (R18).
  // Contrat ORDINAIRE : spot 5000, strike 4999.5, 3 mois, r=0, prix un cran AU-DESSUS de
  // l'intrinsèque forward. R17 avait fermé le prix EXACTEMENT à l'intrinsèque (vega ≡ 0 ⇒
  // rouge) ; un cran au-dessus, la fenêtre traverse le genou de vega : le demi-écart HAUT
  // est large, le demi-écart BAS est nul, et une SOMME les confond. σ=1e-9 est tout aussi
  // compatible avec ce prix que le σ=3.9e-5 rendu — 38.6× la borne promise.
  // Verrouille M-IV-SUMFORM (remettre la somme) et M-IV-ANCHORV (ancrer sur V(σ) au lieu de p).
  {
    const [sgA, cvA] = two('iv = fin.impliedVol(0.500000001, 5000, 4999.5, 0.25, 0, 16)\nplot iv.sigma, iv.converged');
    assert.equal(cvA, 0, `fenêtre asymétrique (prix un cran au-dessus de l'intrinsèque forward) : σ=1e-9 est aussi compatible, le drapeau DOIT être rouge — reçu σ=${sgA} sous drapeau ${cvA}`);
  }

  // ② NON-VACUITÉ : le feu vert reste ATTEIGNABLE et JUSTE là où le problème est bien posé.
  let verts = 0;
  for (const ratio of [0.8, 0.9, 1, 1.1, 1.25]) for (const fn of ['impliedVol', 'impliedVolPut']) {
    const px = bsOf(100 * ratio, 100, 1, 0.05, 0.25);
    const [sg, cv] = solve(fn, fn === 'impliedVolPut' ? px.p : px.c, 100 * ratio, 100);
    if (cv === 1) { verts++; eqNa(sg, 0.25, `${fn} S/K=${ratio} : feu vert ⇒ σ juste`); }
  }
  assert.ok(verts >= 8, `le feu vert doit rester atteignable autour de la monnaie — ${verts}/10 seulement`);
  // ③ LE RÉGIME BAS-σ — le jumeau que la LINÉARISATION ratait (round 17). Un call ATM coté
  // à son intrinsèque FORWARD (s − k·e^{−rT}) : le prix f64 y est rendu à l'octet près par
  // TOUT σ de [1e-12, 1.4e-3], un plateau 1400× plus large que la borne promise, et vega vaut
  // EXACTEMENT 0 sous 1e-4. Un critère bâti sur vega au point rendu estimait l'incertitude à
  // 8.2e-7 et donnait le feu vert ; la sonde à deux côtés LIT le prix aux bords et voit le
  // plateau. Détail aggravant qui rend le témoin indispensable : plus d'itérations = plus de
  // mensonge (maxIter ≤ 24 était honnête par accident, ≥ 32 mentait).
  for (const [fn, px, s, k, t, r, sv] of [
    ['impliedVol', 0.9950166250831955, 100, 100, 1, 0.01, 1e-6],
    ['impliedVolPut', 0.9950166250831955, 100, 100, 1, -0.01, 1e-6],
  ]) {
    for (const mi of [24, 32, 37]) {
      const [sg, cv] = two(`iv = fin.${fn}(${px}, ${s}, ${k}, ${t}, ${r}, ${mi})\nplot iv.sigma, iv.converged`);
      assert.ok(cv === 0 || Math.abs(sg - sv) <= 1e-6,
        `${fn} au plateau bas-σ (maxIter=${mi}) : converged=1 EXIGE σ juste à 1e-6 — reçu σ=${sg} (vraie ${sv}) sous drapeau ${cv}`);
    }
  }
  // ③bis ce que le drapeau NE promet PAS, et pourquoi. La tolérance d'acceptation de la loi
  // S9 r2 est ABSOLUE en unités de prix ; l'identifiabilité l'est donc aussi. Un sous-jacent
  // à bas prix détermine RÉELLEMENT moins bien sa vol — à l'échelle 1e-5, l'intervalle des σ
  // que le prix admet vaut ~5.5e-6, au-delà des 1e-6 promis, et le rouge est la VÉRITÉ.
  // (Une version antérieure de ce banc affirmait ici l'inverse — invariance d'échelle du
  // verdict — en s'appuyant sur ulp(V) ; c'était confondre la résolution de REPRÉSENTATION
  // avec la tolérance d'ACCEPTATION. Corrigé R17.)
  {
    const [, cvGros] = solve('impliedVol', bsOf(105, 100, 1, 0.05, 0.25).c, 105, 100);
    assert.equal(cvGros, 1, 'échelle usuelle : le feu vert reste atteignable');
    const [sgFin, cvFin] = solve('impliedVol', bsOf(105e-5, 100e-5, 1, 0.05, 0.25).c, 105e-5, 100e-5);
    assert.ok(cvFin === 0 || Math.abs(sgFin - 0.25) <= 1e-6,
      `échelle 1e-5 : le verdict doit rester VRAI (σ rendue ${sgFin} sous drapeau ${cvFin})`);
  }
  // ④ DOMAINE : σ reste FINIE — le plafond jumeau du plancher A8. Sans lui, un put dans la
  // monnaie fait sortir Newton du domaine et σ = +∞ ruisselle en na chez l'appelant
  // (52 entrées de grille discriminantes ; celles-ci en sont).
  for (const [px, s, t, mi] of [[80.1229, 15, 1, 12], [75.1229, 20, 1, 12], [56.1238, 30, 3, 12]]) {
    const [sg] = two(`iv = fin.impliedVolPut(${px}, ${s}, 100, ${t}, 0.05, ${mi})\nplot iv.sigma, iv.converged`);
    assert.ok(Number.isFinite(sg), `impliedVolPut(${px}, ${s}, …) : σ FINIE exigée (itéré gardé en domaine) — reçu ${sg}`);
  }
  for (const src of ['iv = fin.impliedVol(10.45, 100, 100, 0, 0.05, 12)\nplot iv.sigma, iv.converged',
    'iv = fin.impliedVol(150, 100, 100, 1, 0.05, 12)\nplot iv.sigma, iv.converged']) {
    const [sg] = two(src);
    assert.ok(Number.isFinite(sg), `σ FINIE exigée sur entrée dégénérée — reçu ${sg}`);
  }
});

test('S10b §2f-bis — impliedVol/impliedVolPut : le PLANCHER σ tient sur les prix hors-domaine (R16 ; mutant M-IV-NOFLOOR)', () => {
  const data = mkData(4);
  const one = (src) => col(runBoth(dagOf(src), data, 'plancher σ'), 0, 0)[2];
  for (const [lbl, src] of [
    ['call, prix < intrinsèque', 'iv = fin.impliedVol(0.000001, 100, 100, 1, 0.05, 12)\nplot iv.sigma'],
    ['call, prix quasi nul', 'iv = fin.impliedVol(0.0000000001, 100, 100, 1, 0.05, 12)\nplot iv.sigma'],
    ['put, prix < intrinsèque', 'iv = fin.impliedVolPut(0.000001, 100, 100, 1, 0.05, 12)\nplot iv.sigma'],
    ['call OTM profond', 'iv = fin.impliedVol(0.0001, 60, 100, 1, 0.05, 16)\nplot iv.sigma'],
  ]) {
    const sg = one(src);
    assert.ok(sg > 0, `${lbl} : σ STRICTEMENT positive exigée (une vol négative n'a pas de sens) — reçu ${sg}`);
    assert.equal(sg, 1e-9, `${lbl} : σ épinglée AU plancher 1e-9 (max A8) — reçu ${sg}`);
  }
});

// ── §3 geom.* (S10c) ────────────────────────────────────────────────────────

test('S10c §3 — geom V2/Xf : kinds, goldens, métamorphiques BIT-exactes (§6b)', () => {
  const s1 = kindOf('v = geom.add({x: 1, y: 2}, {x: 3, y: 4})\nplot v.x', 'v');
  assert.ok(s1.includes('x: num') && s1.includes('y: num'), `add → V2{num} — reçu ${s1}`);
  const s2 = kindOf('g = geom.inRect({x: 1, y: 2}, {x: 0, y: 0, w: 4, h: 4})\nplot g', 'g');
  assert.ok(s2.includes('g: signal'), `inRect → signal — reçu ${s2}`);
  assert.match(errsOf('v = geom.add({x: close, y: 2}, {x: 3, y: 4})\nplot v.x'), /SANS-dimension/);
  assert.match(errsOf('v = geom.len({y: 2})\nplot v'), /« x » manquant/);
  assert.match(errsOf('v = geom.bezierLen(geom.bezier({x: 0, y: 0}, {x: 1, y: 1}, {x: 2, y: 1}, {x: 3, y: 0}), 100)\nplot v'), /64|plafond/);
  const data = mkData(4);
  const r = runBoth(dagOf([
    'a = {x: 3, y: 4}',
    'l = geom.len(a)',
    'n = geom.norm(a)',
    'c = geom.cross({x: 1, y: 0}, {x: 0, y: 1})',
    'rot = geom.rotate({x: 1, y: 0}, 1.5707963267948966)', // π/2
    'ang = geom.angle({x: 0, y: 2})',
    'lp = geom.lerp({x: 0, y: 0}, {x: 10, y: 20}, 0.25)',
    // métamorphique BIT-exacte : translate(v) ∘ translate(−v) ≡ id (design §6b)
    'tt = geom.compose(geom.xfTranslate(5, 7), geom.xfTranslate(0 - 5, 0 - 7))',
    'p0 = geom.apply(tt, {x: 11, y: 13})',
    // rotate(0) ≡ id BIT-exacte
    'r0 = geom.apply(geom.xfRotate(0), {x: 11, y: 13})',
    // aller-retour rotation : tolérance NOMMÉE (c²+s² ≠ 1 à l ulp — JAMAIS une identité)
    'rr = geom.apply(geom.compose(geom.xfRotate(0.7), geom.xfRotate(0 - 0.7)), {x: 11, y: 13})',
    'iv = geom.invert(geom.compose(geom.xfTranslate(3, 1), geom.xfScale(2, 4)))',
    'ivp = geom.apply({a: iv.a, b: iv.b, c: iv.c, d: iv.d, tx: iv.tx, ty: iv.ty}, geom.apply(geom.compose(geom.xfTranslate(3, 1), geom.xfScale(2, 4)), {x: 5, y: 6}))',
    'sg = geom.invert({a: 1, b: 2, c: 2, d: 4, tx: 0, ty: 0})', // det = 0
    'plot l, n.x, n.y, c, rot.x, rot.y, ang',
    'plot lp.x, lp.y, p0.x, p0.y, r0.x, r0.y',
    'plot rr.x, rr.y, iv.ok, ivp.x, ivp.y, sg.ok, sg.a',
  ].join('\n')), data, 'geom-v2-xf');
  const b = 2;
  eqNa(col(r, 0, 0)[b], 5, 'len(3,4) = 5');
  eqNa(col(r, 0, 1)[b], 0.6, 'norm.x'); eqNa(col(r, 0, 2)[b], 0.8, 'norm.y');
  eqNa(col(r, 0, 3)[b], 1, 'cross(ex, ey) = 1');
  assert.ok(Math.abs(col(r, 0, 4)[b]) < 1e-15 && Math.abs(col(r, 0, 5)[b] - 1) < 1e-15, 'rotate(ex, π/2) = ey (det-math)');
  eqNa(col(r, 0, 6)[b], Math.PI / 2, 'angle(0, 2) = π/2');
  eqNa(col(r, 1, 0)[b], 2.5, 'lerp.x'); eqNa(col(r, 1, 1)[b], 5, 'lerp.y');
  assert.equal(col(r, 1, 2)[b], 11, 'translate∘translate(−v) ≡ id BIT (x)');
  assert.equal(col(r, 1, 3)[b], 13, 'translate∘translate(−v) ≡ id BIT (y)');
  assert.equal(col(r, 1, 4)[b], 11, 'rotate(0) ≡ id BIT (x)');
  assert.equal(col(r, 1, 5)[b], 13, 'rotate(0) ≡ id BIT (y)');
  assert.ok(Math.abs(col(r, 2, 0)[b] - 11) < 1e-12 && Math.abs(col(r, 2, 1)[b] - 13) < 1e-12, 'rotate(θ)∘rotate(−θ) : TOLÉRANCE nommée 1e-12');
  eqNa(col(r, 2, 2)[b], 1, 'invert ok');
  eqNa(col(r, 2, 3)[b], 5, 'invert roundtrip x'); eqNa(col(r, 2, 4)[b], 6, 'invert roundtrip y');
  eqNa(col(r, 2, 5)[b], 0, 'invert singulier : ok = 0');
  eqNa(col(r, 2, 6)[b], NaN, 'invert singulier : champs na');
});

test('S10c §3b — geom bezier/hit/intersect/snap : De Casteljau, even-odd, parallèles, argmin premier-gagne', () => {
  const data = mkData(4);
  const r = runBoth(dagOf([
    'bz = geom.bezier({x: 0, y: 0}, {x: 1, y: 2}, {x: 3, y: 2}, {x: 4, y: 0})',
    'mid = geom.bezierAt(bz, 0.5)',
    'sp = geom.bezierSplit(bz, 0.5)',
    'bb = geom.bezierBbox(bz)',
    'bl = geom.bezierLen(bz, 16)',
    'ip = geom.inPoly({x: 2, y: 1}, [{x: 0, y: 0}, {x: 4, y: 0}, {x: 4, y: 4}, {x: 0, y: 4}])',
    'op = geom.inPoly({x: 5, y: 1}, [{x: 0, y: 0}, {x: 4, y: 0}, {x: 4, y: 4}, {x: 0, y: 4}])',
    'ds = geom.distToSeg({x: 0, y: 2}, {x: 0 - 1, y: 0}, {x: 1, y: 0})',
    'np = geom.nearestOnSeg({x: 5, y: 5}, {x: 0, y: 0}, {x: 2, y: 0})', // clamp t → extrémité
    'xx = geom.segXseg({x: 0, y: 0}, {x: 2, y: 2}, {x: 0, y: 2}, {x: 2, y: 0})',
    'pp = geom.segXseg({x: 0, y: 0}, {x: 1, y: 0}, {x: 0, y: 1}, {x: 1, y: 1})', // parallèles
    'rx = geom.rectXrect({x: 0, y: 0, w: 2, h: 2}, {x: 1, y: 1, w: 2, h: 2})',
    'bi = geom.bboxIntersect({x: 0, y: 0, w: 1, h: 1}, {x: 5, y: 5, w: 1, h: 1})', // disjoints
    'sn = geom.snapToGrid({x: 3.4, y: 5.6}, 1)',
    'st = geom.snapToPoints({x: 1.1, y: 1.1}, [{x: 0, y: 0}, {x: 1, y: 1}, {x: 2, y: 2}], 0.5)',
    'sf = geom.snapToPoints({x: 10, y: 10}, [{x: 0, y: 0}], 0.5)', // hors tolérance
    'plot mid.x, mid.y, sp.left.p1.x, sp.right.p0.x, bb.x, bb.w, bl',
    'plot ip, op, ds, np.x, np.y, xx.hit, xx.x',
    'plot xx.y, pp.hit, pp.x, rx, bi.w, sn.x, sn.y',
    'plot st.snapped, st.idx, st.x, sf.snapped, sf.x',
  ].join('\n')), data, 'geom-bez-hit');
  const b = 2;
  eqNa(col(r, 0, 0)[b], 2, 'bezierAt(0.5).x (De Casteljau)');
  eqNa(col(r, 0, 1)[b], 1.5, 'bezierAt(0.5).y');
  assert.equal(col(r, 0, 2)[b], col(r, 0, 0)[b], 'split : left.p1 ≡ point (nœud PARTAGÉ)');
  assert.equal(col(r, 0, 3)[b], col(r, 0, 0)[b], 'split : right.p0 ≡ point');
  eqNa(col(r, 0, 4)[b], 0, 'bbox.x (exacte S13b — x-extrema aux extrémités ici)');
  eqNa(col(r, 0, 5)[b], 4, 'bbox.w');
  assert.ok(col(r, 0, 6)[b] > 4.5 && col(r, 0, 6)[b] < 5.5, `bezierLen ≈ longueur d'arc — reçu ${col(r, 0, 6)[b]}`);
  eqNa(col(r, 1, 0)[b], 1, 'inPoly intérieur');
  eqNa(col(r, 1, 1)[b], 0, 'inPoly extérieur');
  eqNa(col(r, 1, 2)[b], 2, 'distToSeg perpendiculaire');
  eqNa(col(r, 1, 3)[b], 2, 'nearestOnSeg clampé → extrémité x');
  eqNa(col(r, 1, 4)[b], 0, 'nearestOnSeg clampé → extrémité y');
  eqNa(col(r, 1, 5)[b], 1, 'segXseg hit');
  eqNa(col(r, 1, 6)[b], 1, 'segXseg x = 1');
  eqNa(col(r, 2, 0)[b], 1, 'segXseg y = 1');
  eqNa(col(r, 2, 1)[b], 0, 'parallèles : hit = 0 (na du dénominateur ABSORBÉ)');
  eqNa(col(r, 2, 2)[b], NaN, 'parallèles : x = na');
  eqNa(col(r, 2, 3)[b], 1, 'rectXrect chevauchement');
  eqNa(col(r, 2, 4)[b], 0, 'bboxIntersect disjoints : w CLAMPÉ 0 (jamais na)');
  eqNa(col(r, 2, 5)[b], 3, 'snapToGrid x (ties-even)');
  eqNa(col(r, 2, 6)[b], 6, 'snapToGrid y');
  eqNa(col(r, 3, 0)[b], 1, 'snapToPoints snapped');
  eqNa(col(r, 3, 1)[b], 1, 'snapToPoints idx = 1 (argmin)');
  eqNa(col(r, 3, 2)[b], 1, 'snapToPoints x');
  eqNa(col(r, 3, 3)[b], 0, 'hors tolérance : snapped = 0');
  eqNa(col(r, 3, 4)[b], NaN, 'hors tolérance : x = na');
});

// ── §4 layout.* (S10d) ──────────────────────────────────────────────────────

test('S10d §4 — layout.partition/treemap : positionnel, poids-0 dégénéré BIT-exact, proportions, na honnête', () => {
  const s1 = kindOf('p = layout.partition([3, 1, 2], {lo: 0, hi: 6})\nplot p[0].lo', 'p');
  assert.ok(s1.includes('p: vec(record') && s1.includes('lo: num'), `partition → vec<{lo,hi}> — reçu ${s1}`);
  assert.match(errsOf('p = layout.partition([close, open], {lo: 0, hi: 1})\nplot p[0].lo'), /SANS-dimension/);
  assert.match(errsOf('p = layout.tidyTree([1], {lo: 0, hi: 1})\nplot close'), /by-consumer|inconnu/);
  assert.match(errsOf('p = layout.force([1], {lo: 0, hi: 1})\nplot close'), /PRNG|inconnu/);
  const data = mkData(4);
  const r = runBoth(dagOf([
    'p = layout.partition([3, 0, 1, 2], {lo: 10, hi: 22})', // total 6, span 12
    't = layout.treemap([3, 0, 1], {x: 0, y: 0, w: 8, h: 2})', // côté long = x
    'v = layout.treemap([1, 1], {x: 0, y: 0, w: 2, h: 10})', // côté long = y
    'z = layout.partition([0, 0], {lo: 0, hi: 1})', // total 0 → na (documenté)
    'plot p[0].lo, p[0].hi, p[1].lo, p[1].hi, p[3].hi',
    'plot t[0].x, t[0].w, t[0].h, t[1].w, t[2].x, t[2].w',
    'plot v[1].y, v[1].h, v[1].w, z[0].lo',
  ].join('\n')), data, 'layout');
  const b = 2;
  eqNa(col(r, 0, 0)[b], 10, 'partition p[0].lo = lo');
  eqNa(col(r, 0, 1)[b], 16, 'partition p[0].hi = 10 + 3/6·12');
  assert.equal(col(r, 0, 2)[b], col(r, 0, 3)[b], 'poids 0 → sous-arc DÉGÉNÉRÉ lo == hi BIT-exact');
  eqNa(col(r, 0, 4)[b], 22, 'partition p[3].hi = hi (couverture totale)');
  eqNa(col(r, 1, 0)[b], 0, 'treemap t[0].x');
  eqNa(col(r, 1, 1)[b], 6, 'treemap t[0].w = 3/4·8 (côté long x)');
  eqNa(col(r, 1, 2)[b], 2, 'treemap t[0].h = H pleine');
  eqNa(col(r, 1, 3)[b], 0, 'poids 0 → rect ZÉRO-aire (w = 0), positionnel ret[1] ↔ weights[1]');
  eqNa(col(r, 1, 4)[b], 6, 'treemap t[2].x = offset cumulé (3+0)/4·8');
  eqNa(col(r, 1, 5)[b], 2, 'treemap t[2].w = 1/4·8');
  eqNa(col(r, 2, 0)[b], 5, 'treemap vertical v[1].y = 1/2·10');
  eqNa(col(r, 2, 1)[b], 5, 'treemap vertical v[1].h');
  eqNa(col(r, 2, 2)[b], 2, 'treemap vertical v[1].w = W pleine');
  eqNa(col(r, 2, 3)[b], NaN, 'total 0 → na (0/0 — contrat zéro-poids PAR-cellule, documenté)');
});

// ── §5 folds post-r1/r2 (S10) ───────────────────────────────────────────────

test('S10 §5 — classe borne-osc (r2 m1) : blackScholes sur sous-jacent osc → prime/vega NUM ; Xf ASYMÉTRIQUE b≠±c (NIT r1)', () => {
  // sous-jacent osc(0,1) (normCdf) : vega = s·φ·√t sort de [0,1] — les 4 champs prime → num
  const s1 = kindOf('u = dist.normCdf(close / open)\nbs = fin.blackScholes(u, dist.normCdf(low / high), 100, 0, 0.2)\nplot bs.d1', 'bs');
  assert.ok(s1.includes('call: num') && s1.includes('vega: num') && s1.includes('theta: num'),
    `BS(osc) → prime num (classe borne-osc) — reçu ${s1}`);
  // price intact (négatif du fix)
  const s2 = kindOf('bs = fin.blackScholes(close, open, 1, 0.05, 0.2)\nplot bs.d1', 'bs');
  assert.ok(s2.includes('call: price'), `BS(price) → call price INTACT — reçu ${s2}`);
  // Xf asymétrique b≠±c : une mutation transposant b/c passerait les fixtures b=c=0/b=−c (NIT r1)
  const data = mkData(4);
  const r = runBoth(dagOf([
    'M = {a: 2, b: 3, c: 5, d: 7, tx: 11, ty: 13}',
    'N = {a: 1, b: 2, c: 3, d: 4, tx: 5, ty: 6}',
    'ap = geom.apply(M, {x: 4, y: 6})',
    'cp = geom.compose(M, N)',
    'chk = geom.apply(cp, {x: 1, y: 1})',
    'iv = geom.invert(M)',
    'rt = geom.apply({a: iv.a, b: iv.b, c: iv.c, d: iv.d, tx: iv.tx, ty: iv.ty}, geom.apply(M, {x: 4, y: 6}))',
    'plot ap.x, ap.y, cp.a, cp.b, cp.c, cp.d',
    'plot cp.tx, cp.ty, chk.x, chk.y, rt.x, rt.y',
  ].join('\n')), data, 'xf-asym');
  const b = 2;
  eqNa(col(r, 0, 0)[b], 49, 'apply asym x = 2·4+5·6+11');
  eqNa(col(r, 0, 1)[b], 67, 'apply asym y = 3·4+7·6+13');
  for (const [ci, want, what] of [[2, 12, 'a'], [3, 17, 'b'], [4, 26, 'c'], [5, 37, 'd']]) {
    eqNa(col(r, 0, ci)[b], want, `compose asym ${what}`);
  }
  eqNa(col(r, 1, 0)[b], 51, 'compose tx');
  eqNa(col(r, 1, 1)[b], 70, 'compose ty');
  eqNa(col(r, 1, 2)[b], 89, 'apply(M∘N) ≡ apply(M, apply(N, ·)) x');
  eqNa(col(r, 1, 3)[b], 124, 'apply(M∘N) y');
  eqNa(col(r, 1, 4)[b], 4, 'invert asym roundtrip x (det = −1)');
  eqNa(col(r, 1, 5)[b], 6, 'invert asym roundtrip y');
});

test('S10 §5b — folds r3 : volatility ANNUALISÉE osc → num (m1), cvar lit → num (n2), ex-æquo argmin premier-gagne (n1)', () => {
  // ×√bpy invalide la borne δ(osc) — annualisé → num ; NON-annualisé → osc INTACT (conservatif)
  const s1 = kindOf('c = stat.correl([close, open], [low, high])\nv = fin.volatility([c, c, c], barsPerYear: 252)\nplot v', 'v');
  assert.ok(s1.includes('v: num'), `volatility(osc, bpy) → num (√252 ≈ 15.9 × borne) — reçu ${s1}`);
  const s2 = kindOf('c = stat.correl([close, open], [low, high])\nv = fin.volatility([c, c, c])\nplot v', 'v');
  assert.ok(s2.includes('v: osc'), `volatility(osc) SANS label → δ(osc) intact — reçu ${s2}`);
  // δ(price) = level VRAI annualisé (dim × sans-dim)
  const s3 = kindOf('v = fin.volatility([close, open, low], barsPerYear: 252)\nplot v == v ? 1 : 0', 'v');
  assert.ok(s3.includes('v: level'), `volatility(price, bpy) → level intact — reçu ${s3}`);
  // cvar de littéraux : lit → num (moyenne calculée)
  const s4 = kindOf('q = fin.cvar([1, 2, 3, 4], 0.5)\nplot q', 'q');
  assert.ok(s4.includes('q: num'), `cvar(lits) → num (hygiène) — reçu ${s4}`);
  // argmin STRICT < : deux candidats ÉQUIDISTANTS → le PREMIER gagne (une mutation <= rendrait 1)
  const data = mkData(4);
  const r = runBoth(dagOf([
    'st = geom.snapToPoints({x: 0, y: 0}, [{x: 1, y: 0}, {x: 0 - 1, y: 0}], 2)',
    // fixture DISCRIMINANTE (NIT r4 plié post-seal) : deux segments à d² = 2 ÉGAL avec
    // points nearest DISTINCTS (-1,0)/(1,0) — premier-gagne → (-1,0) ; mutation <= → (1,0)
    'np = geom.nearestOnPath({x: 0, y: 0 - 1}, [{x: 0 - 1, y: 0}, {x: 0, y: 1}, {x: 1, y: 0}])',
    'plot st.idx, st.x, np.x, np.y',
  ].join('\n')), data, 'argmin-ties');
  const b = 2;
  eqNa(col(r, 0, 0)[b], 0, 'snapToPoints ex-æquo → idx 0 (STRICT <, premier-gagne)');
  eqNa(col(r, 0, 1)[b], 1, 'snapToPoints ex-æquo → x du premier');
  eqNa(col(r, 0, 2)[b], -1, 'nearestOnPath ex-æquo DISCRIMINANT → premier segment (-1,0)');
  eqNa(col(r, 0, 3)[b], 0, 'nearestOnPath y');
});
