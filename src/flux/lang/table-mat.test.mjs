// src/flux/lang/table-mat.test.mjs — pilier CALCUL S9 : la couche Mat (§2.3/§5)
// (DESIGN-flux-compute ; campagne flux-compute-impl).
//
// S9a directs : Mat = bundle vec-de-vec RECTANGULAIRE ([MatLit] : gate niveau-littéral à
// l'infer + ceinture BUNDLE au lowering — le join [ListLit] masque le jagged au kind) ;
// axes ≤ Mat_max ([ErrTotal]) ; sommes de contraction = ARBRE PAIRWISE à forme figée
// (Higham §5.2 — pin distinct du left-fold d'agg) ; transport dimensionnel §5.2 (produit
// A2, Σ unaire dim-préservée, contraction bilinéaire ×-d'abord, catégoriel = ErrDim,
// inv/solve κ⁻¹ par-composante).
//   §1 directs : goldens JS (matMul/flip/matVec/dotProd/outer/trace/add/sub/scale/norm/at)
//   §2 [MatLit] : jagged ErrLen (infer littéral + lowering bundle), axes Mat_max
//   §3 dims/tags : pv, catégoriel ErrDim, préservation trace/norm
//   §4 erreurs : axes incompatibles, non-carrée, décimal, indices
//   §5 @clock lié ≡ inline ; gate I7 wasm ; budget
// Run : node --test --experimental-strip-types src/flux/lang/table-mat.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, requiredAssets } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { compileDagWasm } from './wasm.ts';
import { MAT_MAX } from './limits.ts';

// ── harnais (patron table-groupby.test.mjs) ─────────────────────────────────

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
function errsOf(src) {
  const { errs } = compile(src);
  assert.ok(errs.length > 0, `erreur d'infer attendue : ${src}`);
  return errs.map((d) => `${d.code} ${d.message}`).join(' | ');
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

// ── §1 directs ──────────────────────────────────────────────────────────────

test('S9a §1 — directs : goldens JS (matMul/flip/matVec/dotProd/outer/trace/add/scale/norm/at)', () => {
  const data = mkData(4);
  const r = runBoth(dagOf([
    'm = mat.matMul([[1, 2], [3, 4]], [[5, 6], [7, 8]])',
    'f = mat.flip([[1, 2], [3, 4]])',
    'v = mat.matVec([[1, 2], [3, 4]], [10, 20])',
    'o = mat.outer([1, 2], [10, 20, 30])',
    'a = mat.add([[1, 2], [3, 4]], [[10, 20], [30, 40]])',
    's = mat.scale([[1, 2], [3, 4]], 3)',
    'plot m[0][0], m[0][1], m[1][0], m[1][1], f[0][1], v[0], v[1]',
    'plot o[1][2], a[1][0], s[1][1], mat.trace([[1, 2], [3, 4]]), mat.dotProd([1, 2, 3], [4, 5, 6]), mat.norm([3, 4]), mat.at(o, 0, 1)',
  ].join('\n')), data, 'directs');
  const b = 2;
  for (const [ci, want] of [[0, 19], [1, 22], [2, 43], [3, 50], [4, 3], [5, 50], [6, 110]]) {
    eqNa(col(r, 0, ci)[b], want, `sink0 col ${ci}`);
  }
  for (const [ci, want] of [[0, 60], [1, 33], [2, 12], [3, 5], [4, 32], [5, 5], [6, 20]]) {
    eqNa(col(r, 1, ci)[b], want, `sink1 col ${ci}`);
  }
});

test('S9a §1b — éléments RUNTIME (colonnes de table dans une Mat) + sub + hors-borne na', () => {
  const data = mkData(6);
  const r = runBoth(dagOf([
    'm = [[close, open], [low, high]]',
    'd = mat.sub(mat.scale(m, 2), m)', // 2m − m = m
    'plot d[0][0], d[1][1], mat.at(m, 3, 0), mat.at(m, 0, 1)',
  ].join('\n')), data, 'runtime');
  for (let b = 0; b < 6; b++) {
    eqNa(col(r, 0, 0)[b], data.close[b], `d[0][0] barre ${b} (2m − m = m)`);
    eqNa(col(r, 0, 1)[b], data.high[b], `d[1][1] barre ${b}`);
    assert.ok(Number.isNaN(col(r, 0, 2)[b]), `at(3,0) barre ${b} : hors-borne ⇒ na`);
    eqNa(col(r, 0, 3)[b], data.open[b], `at(0,1) barre ${b}`);
  }
});

// ── §2 [MatLit] ─────────────────────────────────────────────────────────────

test('S9a §2 — [MatLit] : jagged = ErrLen (infer littéral), axes > Mat_max = ErrTotal', () => {
  assert.match(errsOf('plot mat.trace([[1, 2], [3]])'), /RECTANGULAIRE|longueurs ≠/);
  assert.match(errsOf('plot mat.norm([[1, 2], [3, 4], [5]])'), /RECTANGULAIRE|longueurs ≠/);
  const big = `[${Array.from({ length: MAT_MAX + 1 }, () => '1').join(', ')}]`;
  assert.match(errsOf(`plot mat.outer(${big}, [1, 2])[0][0]`), /Mat_max|ErrTotal/);
  // fill-construits : rectangulaires PAR KIND (vec.fill de vecs) — admis
  const ok = compile('m = vec.fill(2, vec.fill(3, close))\nplot mat.norm(m)');
  assert.deepEqual(ok.errs, [], 'vec.fill imbriqué = Mat rectangulaire par kind');
});

// ── §3 dims / tags ──────────────────────────────────────────────────────────

test('S9a §3 — transport dimensionnel §5.2 : produit A2 (pv), catégoriel ErrDim, ± tags', () => {
  const kindOf = (src, bind) => {
    const { inf, errs } = compile(src);
    assert.deepEqual(errs, [], `infer : ${src}`);
    return inf.summary.find((s) => s.startsWith(`${bind}: `));
  };
  // dotProd(price, volume) → pv (produit d'abord, Σ contractée)
  const s1 = kindOf('x = mat.dotProd([close, close], [volume, volume])\nplot x', 'x');
  assert.ok(s1.includes('x: pv'), `dotProd price·volume → pv — reçu ${s1}`);
  // trace préserve (Σ unaire) ; norm préserve (carré+racine)
  const s2 = kindOf('t = mat.trace([[close, open], [low, high]])\nplot t', 't');
  assert.ok(s2.includes('t: price'), `trace Mat<price> → price — reçu ${s2}`);
  // §5.2 (a) : trace d'un Mat<osc(L,H)>[C,C] → osc(C·L, C·H) — l'intervalle EXACT (r1 m1)
  const s2b = kindOf('c = stat.correl([close, open], [low, high])\nt = mat.trace([[c, c], [c, c]])\nplot t == t ? 1 : 0', 't');
  assert.ok(s2b.includes('t: osc(-2,2)'), `trace Mat<osc(-1,1)>[2,2] → osc(-2,2) — reçu ${s2b}`);
  // §5.2 (b) : norm d'éléments osc → num (la borne PERDUE au carré — frère du fix trace, r4 m1)
  const s2c = kindOf('c = stat.correl([close, open], [low, high])\nn = mat.norm([c, c])\nplot n', 'n');
  assert.ok(s2c.includes('n: num'), `norm vec<osc> → num (‖·‖ peut dépasser hi) — reçu ${s2c}`);
  // classe r5 M1-M3 : eigSym.values / qr.r / lu.u sur éléments osc → num (λ ≤ R·max, R = ±‖col‖, U croît)
  const s2d = kindOf('c = stat.correl([close, open], [low, high])\nf = mat.eigSym([[c, c], [c, c]], 8)\nplot f.converged', 'f');
  assert.ok(s2d.includes('values: vec(num'), `eigSym.values osc → num — reçu ${s2d}`);
  const s2e = kindOf('c = stat.correl([close, open], [low, high])\nf = mat.qr([[c, c], [c, c]])\nplot f.ok', 'f');
  assert.ok(s2e.includes('r: vec(vec(num'), `qr.r osc → num — reçu ${s2e}`);
  const s2f = kindOf('c = stat.correl([close, open], [low, high])\nf = mat.lu([[c, c], [c, c]])\nplot f.ok', 'f');
  assert.ok(s2f.includes('u: vec(vec(num'), `lu.u osc → num — reçu ${s2f}`);
  // classe r6 m1 : ci.lo/hi sur éléments osc → num (mean ± z·s/√n sort de [L,H] — surface STAT de la classe)
  const s2g = kindOf('c = stat.correl([close, open], [low, high])\nf = stat.ci([c, c, c, c])\nplot f.lo', 'f');
  assert.ok(s2g.includes('lo: num') && s2g.includes('hi: num'), `ci osc → num — reçu ${s2g}`);
  // covMat jagged : gate niveau-littéral à l'INFER (r4 n1)
  assert.match(errsOf('plot stat.covMat([[1, 2, 3], [1, 2]])[0][0]'), /longueurs ≠/);
  // catégoriel : aucune arithmétique
  assert.match(errsOf('plot mat.dotProd([close > 0, close > 0], [close > 0, close > 0])'), /CATÉGORIEL/);
  // ± cross-actif concret : ErrDim (la loi ± stricte ride les éléments)
  assert.match(errsOf('a = [[series("BTC-USD").close]]\nb = [[series("ETH-USD").close]]\nplot mat.add(a, b)[0][0]'), /ErrDim|indéfini/);
});

// ── §4 erreurs ──────────────────────────────────────────────────────────────

test('S9a §4 — erreurs : axes incompatibles, non-carrée, indices non-num, inconnu', () => {
  assert.match(errsOf('plot mat.matMul([[1, 2]], [[1, 2]])[0][0]'), /axes incompatibles/);
  assert.match(errsOf('plot mat.trace([[1, 2, 3], [4, 5, 6]])'), /CARRÉE/);
  assert.match(errsOf('plot mat.add([[1]], [[1, 2], [3, 4]])[0][0]'), /axes ≠/);
  assert.match(errsOf('plot mat.dotProd([1, 2], [1, 2, 3])'), /longueurs/);
  assert.match(errsOf('plot mat.at([[1, 2]], time, 0)'), /ORDINAUX/); // (un signal 0/1 COERCE vers num — cohérent gather S4)
  assert.match(errsOf('plot mat.zorp([[1]])'), /inconnu/);
  assert.match(errsOf('plot mat.matVec([[1, 2]], [1, 2, 3])[0]'), /coïncider/);
});

// ── §6 factorisations LU-famille (S9b) ──────────────────────────────────────

test('S9b §6 — det/lu/solve/inv : pivot PARTIEL lexical, permutation, singulière = drapeau + na', () => {
  const data = mkData(4);
  const r = runBoth(dagOf([
    's = mat.solve([[0, 1], [1, 0]], [3, 7])', // pivot OBLIGATOIRE (tête nulle)
    's3 = mat.solve([[2, 1, 1], [1, 3, 2], [1, 0, 0]], [4, 5, 6])',
    'sg = mat.solve([[1, 2], [2, 4]], [1, 2])',
    'iv = mat.inv([[4, 7], [2, 6]])',
    'f = mat.lu([[0, 1], [1, 0]])',
    'plot mat.det([[0, 1], [1, 0]]), mat.det([[2, 1], [1, 3]]), mat.det([[1, 2], [2, 4]]), s.x[0], s.x[1], s.ok',
    'plot s3.x[0], s3.x[1], s3.x[2], sg.x[0], sg.ok, iv.m[0][0], iv.m[1][1], f.p[0]',
  ].join('\n')), data, 'lu-family');
  const b = 2;
  for (const [ci, want] of [[0, -1], [1, 5], [2, 0], [3, 7], [4, 3], [5, 1]]) eqNa(col(r, 0, ci)[b], want, `sink0 col ${ci}`);
  for (const [ci, want] of [[0, 6], [1, 15], [2, -23], [3, NaN], [4, 0], [5, 0.6], [6, 0.4], [7, 1]]) eqNa(col(r, 1, ci)[b], want, `sink1 col ${ci}`);
});

test('S9b §6b — chol (SPD + drapeau non-SPD), solveTri (lower/upper), kinds (κ⁻¹/κ^R/√ dims)', () => {
  const data = mkData(4);
  const r = runBoth(dagOf([
    'c = mat.chol([[4, 2], [2, 3]])',
    'cn = mat.chol([[1, 2], [2, 1]])',
    'tl = mat.solveTri([[2, 0], [1, 4]], [4, 10], 0)',
    'tu = mat.solveTri([[2, 1], [0, 4]], [10, 8], 1)',
    'plot c.l[0][0], c.l[1][0], c.l[1][1], c.ok, cn.ok, cn.l[0][0], tl.x[0], tl.x[1], tu.x[0], tu.x[1]',
  ].join('\n')), data, 'chol-tri');
  const b = 2;
  for (const [ci, want] of [[0, 2], [1, 1], [2, Math.SQRT2], [3, 1], [4, 0], [5, NaN], [6, 2], [7, 2], [8, 4], [9, 2]]) {
    eqNa(col(r, 0, ci)[b], want, `col ${ci}`);
  }
  // kinds : det(Mat<price>[2,2]) → P² ; solve(price, b: pv) → pv÷price = volume-ish ; chol(P²) → level
  const kindOf = (src, bind) => {
    const { inf, errs } = compile(src);
    assert.deepEqual(errs, [], `infer : ${src}`);
    return inf.summary.find((s) => s.startsWith(`${bind}: `));
  };
  const d1 = kindOf('d = mat.det([[close, open], [low, high]])\nplot d == d ? 1 : 0', 'd');
  assert.ok(d1.includes('dim[P^2]'), `det Mat<price>[2,2] → P² — reçu ${d1}`);
  const c1 = kindOf('c = mat.chol([[close * close, close * open], [open * close, open * open]])\nplot c.ok', 'c');
  assert.ok(c1.includes('l: vec(vec(level'), `chol(Mat<P²>) → Mat<level> — reçu ${c1}`);
  assert.match(errsOf('c = mat.chol([[close, open], [low, high]])\nplot c.ok'), /PAIRS|√/);
  assert.match(errsOf('s = mat.solveTri([[2, 0], [1, 4]], [4, 10], 2)\nplot s.ok'), /0 \| 1|littéral 0/);
  assert.match(errsOf('plot mat.det([[1, 2, 3], [4, 5, 6]])'), /carrée/);
});

// ── §7 QR / lstsq / eigSym (S9b-2) ──────────────────────────────────────────

test('S9b §7 — qr (Householder signe stable, Q·R = A, QᵀQ = I), lstsq (jamais XᵀX), eigSym (Jacobi, partie symétrique)', () => {
  const data = mkData(4);
  const r = runBoth(dagOf([
    'f = mat.lstsq([[1, 0], [1, 1], [1, 2]], [1, 3, 5])', // y = 1 + 2x EXACT
    'g = mat.lstsq([[1, 1], [1, -1], [1, 1]], [6, 0, 0])', // normales à la main : beta = [1.5, 1.5]
    'q = mat.qr([[3, 1], [4, 2]])',
    'rc = mat.matMul(q.q, q.r)',
    'qq = mat.matMul(mat.flip(q.q), q.q)',
    'e1 = mat.eigSym([[2, 1], [1, 2]], 8)', // valeurs {1, 3}
    'e2 = mat.eigSym([[2, 3], [1, 2]], 8)', // lit (A+Aᵀ)/2 = [[2,2],[2,2]] → {0, 4} (sémantique épinglée)
    'plot f.beta[0], f.beta[1], f.ok, g.beta[0], g.beta[1]',
    'plot rc[0][0], rc[1][0], qq[0][0], qq[0][1], qq[1][1], q.ok',
    'plot e1.values[0], e1.values[1], e1.converged, e2.values[0], e2.values[1]',
  ].join('\n')), data, 'qr-eig');
  const b = 2;
  for (const [ci, want] of [[0, 1], [1, 2], [2, 1], [3, 1.5], [4, 1.5]]) eqNa(col(r, 0, ci)[b], want, `lstsq col ${ci}`);
  for (const [ci, want] of [[0, 3], [1, 4], [2, 1], [3, 0], [4, 1], [5, 1]]) eqNa(col(r, 1, ci)[b], want, `qr col ${ci}`);
  for (const [ci, want] of [[0, 1], [1, 3], [2, 1], [3, 0], [4, 4]]) eqNa(col(r, 2, ci)[b], want, `eig col ${ci}`);
  assert.match(errsOf('f = mat.qr([[1, 2, 3], [4, 5, 6]])\nplot f.ok'), /R ≥ C/);
  assert.match(errsOf('f = mat.eigSym([[1, 2], [2, 1]], volume)\nplot f.converged'), /littéral|const/);
  assert.match(errsOf('f = mat.eigSym([[1, 2], [2, 1]], 100)\nplot f.converged'), /maxIter.*64|plafond/);
});

// ── §8 stat-sur-vec WELFORD + covMat/corrMat (S9c) ──────────────────────────

test('S9c §8 — Welford épinglé (population), covMat/corrMat symétriques, voie SÉRIE intacte', () => {
  const data = mkData(4);
  const r = runBoth(dagOf([
    'v = [2, 4, 4, 4, 5, 5, 7, 9]',
    'z = stat.zscore(v)',
    'cm = stat.covMat([[1, 2, 3], [2, 4, 6]])',
    'rm = stat.corrMat([[1, 2, 3], [3, 1, 2]])',
    'plot stat.mean(v), stat.variance(v), stat.stdev(v), z[0], z[7]',
    'plot stat.covar([1, 2, 3], [2, 4, 6]), stat.correl([1, 2, 3], [2, 4, 6]), stat.beta([1, 2, 3], [2, 4, 6])',
    'plot cm[0][0], cm[0][1], cm[1][0], cm[1][1], rm[0][0], rm[0][1]',
    'plot stat.stdev(close, 2)', // la forme SÉRIE scellée passe toujours (récepteur non-vec)
  ].join('\n')), data, 'welford');
  const b = 2;
  for (const [ci, want] of [[0, 5], [1, 4], [2, 2], [3, -1.5], [4, 2]]) eqNa(col(r, 0, ci)[b], want, `moments col ${ci}`);
  for (const [ci, want] of [[0, 4 / 3], [1, 1], [2, 0.5]]) eqNa(col(r, 1, ci)[b], want, `cov col ${ci}`);
  for (const [ci, want] of [[0, 2 / 3], [1, 4 / 3], [2, 4 / 3], [3, 8 / 3], [4, 1], [5, -0.5]]) eqNa(col(r, 2, ci)[b], want, `covMat col ${ci}`);
  // kinds : variance(vec<price>) → P² (dispersionProductKind partagé — la saga ⊤⊤ S5 ride ici)
  const kindOf = (src, bind) => {
    const { inf, errs } = compile(src);
    assert.deepEqual(errs, [], `infer : ${src}`);
    return inf.summary.find((s) => s.startsWith(`${bind}: `));
  };
  const s1 = kindOf('x = stat.variance([close, open])\nplot x == x ? 1 : 0', 'x');
  assert.ok(s1.includes('dim[P^2]'), `variance vec<price> → P² — reçu ${s1}`);
  const s2 = kindOf('m = stat.covMat([[series("BTC-USD").close, series("BTC-USD").close], [series("ETH-USD").close, series("ETH-USD").close]])\nplot m[0][0] == m[0][0] ? 1 : 0', 'm');
  assert.ok(s2.includes('⊤base'), `covMat multi-actif → élément UNIFORME élargi — reçu ${s2}`);
  assert.match(errsOf(`v = [1, 2]\nplot stat.covMat([${Array.from({ length: 65 }, () => 'v').join(', ')}])[0][0]`), /Mat_max/);
  assert.match(errsOf('st = superTrend(3, 2).dir\nplot stat.mean([st, st])'), /ARITHMÉTIQUES/);
});

// ── §9 dist/erf + inférence + fft (S9c) ─────────────────────────────────────

test('S9c §9 — erf/normCdf épinglés (A&S 7.1.26), tTest/ci/corrTest (échantillon, p normal-approx), fft radix-2', () => {
  const data = mkData(4);
  const r = runBoth(dagOf([
    't = stat.tTest([4.1, 3.9, 4.0, 4.2, 3.8], 4)',
    'c = stat.ci([4.1, 3.9, 4.0, 4.2, 3.8])',
    'ct = stat.corrTest([1, 2, 3, 4], [2, 4, 5, 9])',
    'f = mat.fft([1, 2, 3, 4])',
    'plot dist.erf(0), dist.erf(1), dist.normCdf(0), dist.normCdf(1.959963984540054), dist.normPdf(0)',
    'plot t.t, c.lo, c.hi, ct.r, f.re[0], f.re[1], f.im[1], f.re[2]',
  ].join('\n')), data, 'dist-fft');
  const b = 2;
  eqNa(col(r, 0, 0)[b], 0, 'erf(0)');
  assert.ok(Math.abs(col(r, 0, 1)[b] - 0.8427008) < 1e-4, 'erf(1) ≈ 0.84270 (A&S |ε| ≤ 1.5e-7)');
  eqNa(col(r, 0, 2)[b], 0.5, 'Φ(0)');
  assert.ok(Math.abs(col(r, 0, 3)[b] - 0.975) < 1e-4, 'Φ(1.96) ≈ 0.975');
  assert.ok(Math.abs(col(r, 0, 4)[b] - 0.3989422804014327) < 1e-12, 'φ(0) = 1/√(2π)');
  eqNa(col(r, 1, 0)[b], 0, 'tTest : moyenne = mu0 ⇒ t = 0');
  assert.ok(col(r, 1, 1)[b] < 4 && col(r, 1, 2)[b] > 4, 'IC 95 % encadre 4');
  assert.ok(col(r, 1, 3)[b] > 0.9, 'corrTest r fort positif');
  for (const [ci, want] of [[4, 10], [5, -2], [6, 2], [7, -2]]) eqNa(col(r, 1, ci)[b], want, `fft col ${ci} (DFT exact [10, −2+2i, −2, −2−2i])`);
  assert.match(errsOf('f = mat.fft([1, 2, 3])\nplot f.re[0]'), /puissance de 2/);
  assert.match(errsOf('f = mat.fft([close, close])\nplot f.re[0]'), /SANS-dimension/);
  assert.match(errsOf('plot dist.erf(close)'), /SANS-dimension/);
});

// ── §10 opt.* (S9d) ─────────────────────────────────────────────────────────

test('S9d §10 — bisect/newton/minScalar/gradDesc : budget fixe, converged honnête, lambdas ordinaires', () => {
  const data = mkData(4);
  const r = runBoth(dagOf([
    'b = opt.bisect((x) -> x * x - 2, 0, 2, 40)',
    'n = opt.newton((x) -> x * x - 2, (x) -> 2 * x, 1, 12)',
    'm = opt.minScalar((x) -> (x - 3) * (x - 3), 0, 10, 40)',
    'g = opt.gradDesc((x) -> (x - 3) * (x - 3), (x) -> 2 * (x - 3), 0, 0.25, 30)',
    'u = opt.newton((x) -> x * x + 1, (x) -> 2 * x, 1, 6)', // aucune racine réelle
    'plot b.x, b.converged, n.x, n.converged, m.x, m.converged, g.x, g.converged, u.converged',
  ].join('\n')), data, 'opt');
  const b = 2;
  assert.ok(Math.abs(col(r, 0, 0)[b] - Math.SQRT2) < 1e-9, 'bisect √2');
  eqNa(col(r, 0, 1)[b], 1, 'bisect converged');
  assert.ok(Math.abs(col(r, 0, 2)[b] - Math.SQRT2) < 1e-12, 'newton √2');
  eqNa(col(r, 0, 3)[b], 1, 'newton converged');
  assert.ok(Math.abs(col(r, 0, 4)[b] - 3) < 1e-6, 'minScalar x* = 3');
  eqNa(col(r, 0, 5)[b], 1, 'minScalar converged');
  assert.ok(Math.abs(col(r, 0, 6)[b] - 3) < 1e-6, 'gradDesc x* = 3');
  eqNa(col(r, 0, 7)[b], 1, 'gradDesc converged');
  eqNa(col(r, 0, 8)[b], 0, 'newton sans racine : converged = 0 (drapeau HONNÊTE, meilleur itéré)');
  assert.match(errsOf('r = opt.bisect((x) -> x, 0, 1, 100)\nplot r.x'), /64|plafond/);
  assert.match(errsOf('r = opt.newton((x) -> x, (x) -> 1, 1, volume)\nplot r.x'), /littéral|const/);
  // gate décimale à l'INFER (dead-bind — revue r2 m1) : borne/objectif décimal meurent avec diagnostic
  assert.match(errsOf('r = opt.bisect((x) -> x, 1.50d, 2, 8)\nplot close'), /décimal|toFloat/);
  assert.match(errsOf('r = opt.newton((x) -> 1.50d, (x) -> 1, 1, 8)\nplot close'), /décimal|toFloat/);
});

test('S9d §10b — bisect converged = RÉSIDU (revue r2 M1) : sans changement de signe ⇒ 0, racine au bord', () => {
  const data = mkData(4);
  const r = runBoth(dagOf([
    'n0 = opt.bisect((x) -> x * x + 1, 0, 2, 40)', // aucune racine sur [0,2] — l\'intervalle collapse
    'lo = opt.bisect((x) -> x, 0, 2, 40)', // racine EXACTEMENT en lo (f(0) = 0)
    'ok = opt.bisect((x) -> x * x - 2, 0, 2, 40)',
    'plot n0.converged, lo.converged, ok.converged, ok.x',
  ].join('\n')), data, 'bisect-honest');
  const b = 2;
  eqNa(col(r, 0, 0)[b], 0, 'sans racine : converged = 0 (la largeur seule MENTAIT)');
  eqNa(col(r, 0, 1)[b], 0, 'racine au bord lo, marchée à l\'opposé : drapeau honnête 0');
  eqNa(col(r, 0, 2)[b], 1, 'racine bracketée : converged = 1');
  assert.ok(Math.abs(col(r, 0, 3)[b] - Math.SQRT2) < 1e-9, '√2 intact');
});

// ── §5 @clock + gate I7 ─────────────────────────────────────────────────────

test('S9a §5 — @clock lié ≡ inline ; gate I7 wasm ; defs', () => {
  const data = mkData(22);
  const r = runBoth(dagOf([
    'r1 = {a: close, b: close + 1}',
    'plot mat.dotProd([r1.a, r1.b], [r1.b, r1.a]) @ "5m", mat.dotProd([close, close + 1], [close + 1, close]) @ "5m"',
  ].join('\n')), data, '@mat');
  for (let i = 0; i < 22; i++) {
    assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `lié ≡ inline (barre ${i})`);
  }
  for (const src of [
    'm = mat.matMul([[close, 2], [3, open]], [[5, 6], [7, 8]])\nplot m[0][0], m[1][1]',
    'plot mat.norm([close, open, low]), mat.trace([[close, 1], [2, open]])',
  ]) {
    const dag = dagOf(src);
    runBoth(dag, mkData(8), src.split('\n').pop());
    const w = compileDagWasm(dag);
    assert.ok(w.ok, `gate I7 : ${src.split('\n').pop()} — ${w.ok ? '' : w.error}`);
    assert.equal(w.optDiag, undefined, 'optimiseur non écarté');
  }
  const r2 = runBoth(dagOf([
    'def sq(m) = mat.matMul(m, m)',
    'a = sq([[1, 1], [0, 1]])',
    'b = sq([[2, 0], [0, 2]])',
    'plot a[0][1], b[0][0]',
  ].join('\n')), mkData(4), 'defs');
  eqNa(col(r2, 0, 0)[2], 2, 'def sq [[1,1],[0,1]]² → [0][1] = 2');
  eqNa(col(r2, 0, 1)[2], 4, 'def sq multi-instancié → 4');
});

// ── §11 hardening post-seal §5.3-bis (NIT r7) — sondes de PRÉCISION commises ─
// Les fixtures §1-§10 sont entières-exactes en f64 : une mutation de forme
// (pairwiseSum → left-fold, signe de rotation Jacobi, twiddles) y passerait.
// Ce bloc verrouille les OCTETS as-built : Hilbert 4×4 (cond ≈ 1.5e4), DFT N=8
// vs référence hors-ligne, discriminateur FP arbre-pairwise, signes Jacobi.

test('S9 §11 — hardening §5.3-bis : Hilbert LU, DFT N=8 référence, pairwise ≠ left-fold, signes eigSym', () => {
  const data = mkData(4);
  const H = '[[1, 1/2, 1/3, 1/4], [1/2, 1/3, 1/4, 1/5], [1/3, 1/4, 1/5, 1/6], [1/4, 1/5, 1/6, 1/7]]';
  const r = runBoth(dagOf([
    `h = mat.solve(${H}, [25/12, 77/60, 19/20, 319/420])`,
    `d = mat.det(${H})`,
    'p = mat.dotProd([10000000000000000, 1, -10000000000000000, 1], [1, 1, 1, 1])',
    'f = mat.fft([1, 2, 0, -1, 3, 0, 1, 2])',
    'e = mat.eigSym([[2, 1], [1, 2]], 8)',
    'plot h.x[0], h.x[1], h.x[2], h.x[3], h.ok, d',
    'plot p, f.re[1], f.im[1], f.re[3], f.im[3], f.re[4]',
    'plot e.values[0], e.values[1], e.vectors[0][0], e.vectors[1][0], e.vectors[0][1], e.vectors[1][1], e.converged',
  ].join('\n')), data, 'hardening');
  const b = 2;
  // Hilbert 4×4 : H·x = b avec x = 1⃗ — pivot partiel lexical, cond ≈ 1.55e4 ⇒ erreur ≪ 1e-9
  for (let i = 0; i < 4; i++) assert.ok(Math.abs(col(r, 0, i)[b] - 1) < 1e-9, `Hilbert x[${i}] = 1 — reçu ${col(r, 0, i)[b]}`);
  eqNa(col(r, 0, 4)[b], 1, 'Hilbert ok');
  assert.ok(Math.abs(col(r, 0, 5)[b] - 1 / 6048000) < 1e-13, `det H4 = 1/6048000 — reçu ${col(r, 0, 5)[b]}`);
  // discriminateur d'ARBRE : pairwise (1e16+1)+(−1e16+1) = 0 ; un left-fold donnerait 1
  assert.equal(col(r, 1, 0)[b], 0, 'dotProd pairwise ⌊len/2⌋ (left-fold ⇒ 1)');
  // DFT N=8 vs référence hors-ligne (naïve O(N²), écart radix-2 ≲ 1e-13)
  for (const [ci, want, what] of [
    [1, 1.5355339059327369, 're[1]'], [2, 1.7071067811865477, 'im[1]'],
    [3, -5.5355339059327369, 're[3]'], [4, -0.29289321881345343, 'im[3]'], [5, 2, 're[4]'],
  ]) assert.ok(Math.abs(col(r, 1, ci)[b] - want) < 1e-10, `DFT8 ${what} = ${want} — reçu ${col(r, 1, ci)[b]}`);
  // Jacobi [[2,1],[1,2]] : tau = 0 ⇒ t = 1, c = s = 1/√2 ; V = [[c, s], [−s, c]] — SIGNES épinglés
  eqNa(col(r, 2, 0)[b], 1, 'λ₀ = 1');
  eqNa(col(r, 2, 1)[b], 3, 'λ₁ = 3');
  eqNa(col(r, 2, 2)[b], Math.SQRT1_2, 'v₀ = [+c, −s] (signe as-built)');
  eqNa(col(r, 2, 3)[b], -Math.SQRT1_2, 'v₀[1] = −s');
  eqNa(col(r, 2, 4)[b], Math.SQRT1_2, 'v₁ = [+s, +c]');
  eqNa(col(r, 2, 5)[b], Math.SQRT1_2, 'v₁[1] = +c');
  eqNa(col(r, 2, 6)[b], 1, '2×2 : 1 balayage diagonalise — converged');
});

// ── [R20] seuils RELATIFS — la classe « seuil absolu sur une quantité dimensionnée » ────
// Quatre instances payées : opt.* (×4 noyaux), eigSym (plancher F3), qr/lstsq (rang F2),
// identifiabilité IV (R19). Chaque drapeau est désormais relatif à l'échelle initiale du
// problème, SANS plancher (un plancher réinstaure l'absolu sous son échelle), branche
// zéro-exact par select. Témoins : chaque mensonge mesuré (R19/R20) rouge, chaque
// convergence vraie verte, verdict INVARIANT sous f→c·f.

test('S9d §10c — opt.* converged RELATIF [R20] : un facteur f→c·f ne retourne plus le verdict', () => {
  const data = mkData(4);
  const b = 2;
  // ① les quatre mensonges mesurés sous seuil ABSOLU — rouges désormais, x au bit près inchangé
  const r1 = runBoth(dagOf([
    'b1 = opt.bisect((x) -> (x - 0.1) * 0.00000001, 0, 10, 8)',
    'm1 = opt.minScalar((x) -> (x - 3) * (x - 3), 0, 0.000001, 1)',
    'g1 = opt.gradDesc((x) -> (x - 3) * (x - 3) * 0.000000000001, (x) -> 2 * (x - 3) * 0.000000000001, 0, 0.1, 3)',
    'n1 = opt.newton((x) -> (x * x * x - 8) * 0.000000000001, (x) -> 3 * x * x * 0.000000000001, 10, 1)',
    'plot b1.x, b1.converged, m1.converged, g1.converged, n1.x, n1.converged',
  ].join('\n')), data, 'opt-rel-mensonges');
  assert.equal(col(r1, 0, 0)[b], 0.09765625, 'bisect λ×1e-8 : x inchangé (2.3 % de la racine 0.1)');
  eqNa(col(r1, 0, 1)[b], 0, 'bisect λ×1e-8 mi=8 : ROUGE (absolu : vert — le drapeau basculait sous f→c·f)');
  eqNa(col(r1, 0, 2)[b], 0, 'minScalar bracket [0,1e-6] mi=1 : ROUGE (absolu : vert SANS travail, x faux ×4e6)');
  eqNa(col(r1, 0, 3)[b], 0, 'gradDesc λ×1e-12 mi=3 : ROUGE (absolu : vert sur x≈0 pour minimum 3)');
  assert.ok(Math.abs(col(r1, 0, 4)[b] - 6.693333333333333) < 1e-12, 'newton loin mi=1 : x = 6.693… (racine 2)');
  eqNa(col(r1, 0, 5)[b], 0, 'newton λ×1e-12 mi=1 : ROUGE (absolu : vert sur x faux de 235 %)');
  // ② convergences VRAIES — vertes aux DEUX bouts de l'échelle (invariance sous f→c·f),
  //   et le faux ROUGE du seuil absolu réparé (R20 : c=4e4 — une échelle de PRIX ordinaire —
  //   déclarait l'échec d'une racine exacte)
  //   ([R23] : scindé en 2 programmes — le collapse isRoot de F4 coûte +5 nœuds/itération)
  const r2a = runBoth(dagOf([
    'b2 = opt.bisect((x) -> x - 0.1, 0, 10, 40)',
    'b3 = opt.bisect((x) -> (x - 0.1) * 0.000000000001, 0, 10, 40)',
    'n2 = opt.newton((x) -> x * x * x - 8, (x) -> 3 * x * x, 2.5, 6)',
    'n3 = opt.newton((x) -> (x * x * x - 8) * 1000000000000, (x) -> 3 * x * x * 1000000000000, 2.5, 6)',
    'plot b2.converged, b3.converged, n2.converged, n3.converged, n2.x',
  ].join('\n')), data, 'opt-rel-verts-a');
  const r2b = runBoth(dagOf([
    'b4 = opt.bisect((x) -> 40000.0 * (x - 1.3), 0, 2, 40)',
    'b5 = opt.bisect((x) -> 1.0e9 * (x - 1.3), 0, 2, 40)',
    'plot b4.x, b4.converged, b5.converged',
  ].join('\n')), data, 'opt-rel-verts-b');
  const r2 = { get: null };
  const col2 = (ri, ci) => ci <= 1 ? col(r2a, 0, ci) : ci <= 4 ? col(r2b, 0, ci - 2) : col(r2a, 0, ci - 3);
  eqNa(col2(0, 0)[b], 1, 'bisect mi=40 λ×1 : VERT');
  eqNa(col2(0, 1)[b], 1, 'bisect mi=40 λ×1e-12 : VERT (même verdict — invariance)');
  assert.ok(Math.abs(col2(0, 2)[b] - 1.3) < 1e-9, 'bisect c=4e4 : x = 1.3 (racine exacte)');
  eqNa(col2(0, 3)[b], 1, 'bisect c=4e4 : VERT (absolu : ROUGE sur racine exacte — faux rouge réparé)');
  eqNa(col2(0, 4)[b], 1, 'bisect c=1e9 : VERT (idem)');
  eqNa(col2(0, 5)[b], 1, 'newton x0=2.5 mi=6 λ×1 : VERT');
  eqNa(col2(0, 6)[b], 1, 'newton x0=2.5 mi=6 λ×1e+12 : VERT (même verdict — invariance)');
  eqNa(col2(0, 7)[b], 2, 'newton : x = 2 exact');
  // ③ bords : racine collée à a0 (l'échelle prend les DEUX bornes), départ SUR la solution
  //   (0/0 ne fait pas de faux rouge — branche zéro-exact, PAS un plancher), objectif NaN
  const r3 = runBoth(dagOf([
    'e1 = opt.bisect((x) -> x - 0.000000001, 0, 10, 40)',
    'e2 = opt.newton((x) -> x * x * x - 8, (x) -> 3 * x * x, 2, 1)',
    'e3 = opt.gradDesc((x) -> (x - 3) * (x - 3), (x) -> 2 * (x - 3), 3, 0.1, 1)',
    'e4 = opt.minScalar((x) -> math.sqrt(0 - 1) * x, 0, 10, 35)',
    'e5 = opt.minScalar((x) -> (x - 3) * (x - 3), 0, 10, 35)',
    'plot e1.converged, e2.converged, e3.converged, e4.converged, e5.converged, e5.x',
  ].join('\n')), data, 'opt-rel-bords');
  eqNa(col(r3, 0, 0)[b], 1, 'bisect racine collée à a0 : VERT (échelle = max des DEUX bornes)');
  eqNa(col(r3, 0, 1)[b], 1, 'newton départ SUR la racine : VERT (branche zéro-exact, pas de faux rouge 0/0)');
  eqNa(col(r3, 0, 2)[b], 1, 'gradDesc départ SUR le minimum : VERT');
  eqNa(col(r3, 0, 3)[b], 0, 'minScalar objectif NaN : ROUGE (garde |f(x)| < ∞ — la largeur seule bénirait)');
  eqNa(col(r3, 0, 4)[b], 1, 'minScalar [0,10] mi=35 : VERT');
  assert.ok(Math.abs(col(r3, 0, 5)[b] - 3) < 1e-4, 'minScalar : x* ≈ 3');
  // ④ R20-F1 : minScalar dépend désormais de f (garde de finitude), la loi est CONTRAINTE
  //   au bracket (documentée [R20]), et le plafond dur w0 > 2.37e7 (converged inatteignable
  //   sous l'absolu à tout maxIter ≤ 64) est levé par la largeur RELATIVE
  const r4 = runBoth(dagOf([
    'q1 = opt.minScalar((x) -> 1.0 / (x - x), 0, 10, 40)',
    'q2 = opt.minScalar((x) -> (x - 3) * (x - 3), 5, 5, 1)',
    'q3 = opt.minScalar((x) -> (x - x) / (x - x), 5, 5, 1)',
    'q4 = opt.minScalar((x) -> (x - 3.0e8) * (x - 3.0e8), 0, 1.0e9, 64)',
    'q5 = opt.minScalar((x) -> (x - 500) * (x - 500), 0, 10, 40)',
    'plot q1.converged, q2.x, q2.converged, q3.converged, q4.x, q4.converged, q5.x, q5.converged',
  ].join('\n')), data, 'opt-rel-f1');
  eqNa(col(r4, 0, 0)[b], 0, 'minScalar objectif +∞ : ROUGE (R20-F1 — la largeur seule bénissait)');
  eqNa(col(r4, 0, 1)[b], 5, 'bracket dégénéré (5,5) : x = 5 (le point)');
  eqNa(col(r4, 0, 2)[b], 1, 'bracket dégénéré (5,5) : VERT (min CONTRAINT trivial — loi documentée)');
  eqNa(col(r4, 0, 3)[b], 0, 'bracket dégénéré + objectif NaN : ROUGE (la garde de finitude tient)');
  assert.ok(Math.abs(col(r4, 0, 4)[b] - 3.0e8) < 1, 'bracket [0,1e9] mi=64 : x = 3e8 (min vrai)');
  eqNa(col(r4, 0, 5)[b], 1, 'bracket [0,1e9] mi=64 : VERT (faux ROUGE du plafond dur absolu réparé)');
  assert.ok(Math.abs(col(r4, 0, 6)[b] - 10) < 1e-6, 'min hors bracket : x → borne 10 (min CONTRAINT)');
  eqNa(col(r4, 0, 7)[b], 1, 'min hors bracket : VERT — le min CONTRAINT à [a,b] est localisé (loi documentée)');
});

test('S9b §7-bis — qr/lstsq ok = plein rang RELATIF [R20-F2] : |r_kk| > 1e-12·max|r_jj|', () => {
  const data = mkData(4);
  const b = 2;
  // Le test ==0 exact ratait un pivot Householder à 4.4e-16 : lstsq rendait β ~ 1e13 sous
  // ok=1 (résidu PIRE que l'optimum) sur un design rang-1 — y compris deux colonnes
  // IDENTIQUES, l'erreur utilisateur la plus banale. Relatif ⇒ invariant d'échelle.
  const r = runBoth(dagOf([
    'f1 = mat.lstsq([[1, 2], [2, 4], [3, 6]], [1, 2, 3.1])',
    'f2 = mat.lstsq([[1, 1], [2, 2], [3, 3]], [1, 2, 3.1])',
    'q1 = mat.qr([[1, 2], [2, 4]])',
    'q2 = mat.qr([[2, 1], [1, 2]])',
    'q3 = mat.qr([[2.0e-14, 1.0e-14], [1.0e-14, 2.0e-14]])',
    'q4 = mat.qr([[2.0e14, 1.0e14], [1.0e14, 2.0e14]])',
    'f3 = mat.lstsq([[1, 0], [1, 1], [1, 2]], [1, 3, 5])',
    'f4 = mat.lstsq([[1, 1], [1, 1.000001], [1, 2]], [1, 2, 3])',
    'plot nz(f1.beta[0], 0 - 777), f1.ok, nz(f2.beta[0], 0 - 777), f2.ok',
    'plot q1.ok, q2.ok, q3.ok, q4.ok',
    'plot f3.beta[0], f3.beta[1], f3.ok, f4.ok',
  ].join('\n')), data, 'qr-rang-relatif');
  eqNa(col(r, 0, 0)[b], -777, 'lstsq rang-1 : β = na (sorties na sur singulier — §5.2, restaurées par ok honnête)');
  eqNa(col(r, 0, 1)[b], 0, 'lstsq rang-1 [1,2]/[2,4]/[3,6] : ok = 0 (avant : ok=1, β ~ 2.9e13)');
  eqNa(col(r, 0, 2)[b], -777, 'lstsq colonnes identiques : β = na');
  eqNa(col(r, 0, 3)[b], 0, 'lstsq colonnes IDENTIQUES : ok = 0 (avant : ok=1 — pivot chanceux 1e-16)');
  eqNa(col(r, 1, 0)[b], 0, 'qr [[1,2],[2,4]] (pivot 4.4e-16) : ok = 0');
  eqNa(col(r, 1, 1)[b], 1, 'qr plein rang : ok = 1');
  eqNa(col(r, 1, 2)[b], 1, 'qr plein rang ×1e-14 : ok = 1 (relatif — un seuil absolu dirait 0)');
  eqNa(col(r, 1, 3)[b], 1, 'qr plein rang ×1e14 : ok = 1');
  eqNa(col(r, 2, 0)[b], 1, 'lstsq y=1+2x exact : β₀ = 1 (épingle §7 intacte)');
  eqNa(col(r, 2, 1)[b], 2, 'lstsq y=1+2x exact : β₁ = 2');
  eqNa(col(r, 2, 2)[b], 1, 'lstsq plein rang : ok = 1');
  eqNa(col(r, 2, 3)[b], 1, 'lstsq κ~1e6 mais PLEIN RANG : ok = 1 (le seuil 1e-12 ne sur-rejette pas)');
});

test('S9 §11-bis — eigSym converged sur (A/m∞)² [R20-F3] : verdict ≡ à toute échelle, plancher ôté', () => {
  const data = mkData(4);
  const b = 2;
  // Le plancher max(1e-300, ·) du fix R19 réinstaurait l'ABSOLU sous |A| ≲ 1e-150 (les
  // CARRÉS underflowent 150 décades avant la première puissance : 1e-200² = 0 exact) —
  // vert à 2.18 % d'erreur là où l'échelle 1 dit rouge. Normaliser par m∞ = max|a_ij|
  // rend le verdict identique dans la plage normale et juste dans les bandes extrêmes.
  const A1 = '[[4, 3, 2], [3, 5, 3], [2, 3, 6]]';
  const A200 = '[[4.0e-200, 3.0e-200, 2.0e-200], [3.0e-200, 5.0e-200, 3.0e-200], [2.0e-200, 3.0e-200, 6.0e-200]]';
  const r = runBoth(dagOf([
    `s1 = mat.eigSym(${A1}, 1)`,
    `s6 = mat.eigSym(${A1}, 6)`,
    `t1 = mat.eigSym(${A200}, 1)`,
    `t6 = mat.eigSym(${A200}, 6)`,
    'z0 = mat.eigSym([[0, 0], [0, 0]], 1)',
    'g1 = mat.eigSym([[0.0000000004, 0.0000000003], [0.0000000003, 0.0000000005]], 1)',
    'g6 = mat.eigSym([[0.0000000004, 0.0000000003], [0.0000000003, 0.0000000005]], 6)',
    'plot s1.converged, s6.converged, t1.converged, t6.converged, z0.converged, g1.converged, g6.converged',
  ].join('\n')), data, 'eig-echelle');
  eqNa(col(r, 0, 0)[b], 0, 'échelle 1, mi=1 : ROUGE (référence — 2.18 % d\'erreur restante)');
  eqNa(col(r, 0, 1)[b], 1, 'échelle 1, mi=6 : VERT');
  eqNa(col(r, 0, 2)[b], 0, 'échelle 1e-200, mi=1 : ROUGE ≡ échelle 1 (sous plancher : VERT menteur)');
  eqNa(col(r, 0, 3)[b], 1, 'échelle 1e-200, mi=6 : VERT ≡ échelle 1');
  eqNa(col(r, 0, 4)[b], 1, 'matrice ZÉRO : VERT (déjà diagonale — m∞ = 0, seule vraie branche zéro)');
  eqNa(col(r, 0, 5)[b], 1, '2×2 ×4e-10 mi=1 : VERT (un balayage diagonalise un 2×2 — ≡ §11 échelle 1)');
  eqNa(col(r, 0, 6)[b], 1, '2×2 ×4e-10 mi=6 : VERT');
});

test('S9 §12 — [R21] : gardes de finitude opt.*, anti-astronomique bisect, rang PAR COLONNE qr/lstsq, Rutishauser eigSym', () => {
  const data = mkData(4);
  const b = 2;
  // ① R21-F1 : f(borne)=±∞ rendait le seuil relatif VACUEUX (|f|<∞ vrai pour tout résidu) ;
  //   et un x=−∞ sortait certifié même à échelle FINIE — les 4 premiers étaient VERTS avant
  const r1 = runBoth(dagOf([
    'a1 = opt.bisect((x) -> math.log(x), 0, 10, 1)',
    'a2 = opt.bisect((x) -> 1.0 / x, 0, 2, 40)',
    'a3 = opt.newton((x) -> 1.0 / x, (x) -> 0, 1, 1)',
    'a4 = opt.gradDesc((x) -> math.log(x), (x) -> 1.0 / x, 0, 0.1, 4)',
    'a5 = opt.bisect((x) -> math.log(x), 1.0e-30, 10, 40)',
    'plot a1.converged, a2.converged, a3.x, a3.converged, a4.converged, a5.x, a5.converged',
  ].join('\n')), data, 'r21-finitude');
  eqNa(col(r1, 0, 0)[b], 0, 'bisect log, lo=0 : f(0)=−∞ ⇒ ROUGE (le seuil ∞ bénissait σ faux de 1298 %)');
  eqNa(col(r1, 0, 1)[b], 0, 'bisect 1/x : AUCUNE racine — plus jamais bénie');
  eqNa(col(r1, 0, 3)[b], 0, 'newton d=0 : x=−∞ à échelle FINIE — |x|<∞ exigé (défaut indépendant)');
  eqNa(col(r1, 0, 4)[b], 0, 'gradDesc log : x=−∞ ⇒ ROUGE');
  assert.ok(Math.abs(col(r1, 0, 5)[b] - 1) < 1e-9, 'contrôle lo=1e-30 : racine 1 trouvée');
  eqNa(col(r1, 0, 6)[b], 1, 'contrôle lo>0 : VERT — seul « f(borne)=∞ » pilotait le mensonge');
  // ② R21-F4 : résidu-relatif seul, le drapeau était fonction PURE de maxIter sur f affine —
  //   le bracket final doit tenir dans 1 % de x, OU s'être resserré autour de ZÉRO
  const r2 = runBoth(dagOf([
    'b1 = opt.bisect((x) -> x - 1, 0, 1.0e30, 64)',
    'b2 = opt.bisect((x) -> x - 1, 0, 1.0e12, 64)',
    'b3 = opt.bisect((x) -> x, 0 - 1, 2, 40)',
    'b4 = opt.bisect((x) -> x, 0 - 1, 2, 20)',
    'plot b1.x, b1.converged, b2.x, b2.converged, b3.converged, b4.converged',
  ].join('\n')), data, 'r21-astro');
  assert.ok(col(r2, 0, 0)[b] > 1.0e10, '[0,1e30] k=64 : x ~ 2.7e10 (le meilleur itéré, inchangé)');
  eqNa(col(r2, 0, 1)[b], 0, '[0,1e30] k=64 : ROUGE — x est faux de 10 ordres (était VERT)');
  assert.ok(Math.abs(col(r2, 0, 2)[b] - 1) < 1e-4, '[0,1e12] k=64 : x ≈ 1');
  eqNa(col(r2, 0, 3)[b], 1, '[0,1e12] k=64 : VERT (le bracket tient dans 1 % de x)');
  eqNa(col(r2, 0, 4)[b], 1, 'racine à ZÉRO, k=40 : VERT (bras straddle — x*≈0 n\'a pas d\'échelle relative)');
  eqNa(col(r2, 0, 5)[b], 0, 'racine à ZÉRO, k=20 : ROUGE (2⁻²⁰ du bracket initial > 1e-9)');
  // ③ R21-F5 : preuve d'impossibilité — aucun seuil sur diag(R) normalisé GLOBALEMENT ne
  //   sépare le rang d'un QR non pivoté ; par NORME DE COLONNE (sin θ), la paire se sépare
  const r3 = runBoth(dagOf([
    'c1 = mat.qr([[1, 7], [3, 21]])',
    'c2 = mat.qr([[1, 0], [1, 1.0e-15]])',
    'c3 = mat.qr([[1, 100], [3, 300]])',
    'c4 = mat.qr([[1, 0], [0, 1.0e-12]])',
    'c5 = mat.lstsq([[40000.0, 0.000000001], [40100.0, 0.0000000012], [40200.0, 0.0000000009], [40300.0, 0.0000000015]], [1, 1.1, 0.95, 1.2])',
    'plot c1.ok, c2.ok, c3.ok, c4.ok, c5.ok, nz(c5.beta[1], 0 - 777)',
  ].join('\n')), data, 'r21-rang');
  eqNa(col(r3, 0, 0)[b], 0, 'SINGULIÈRE exacte [[1,7],[3,21]] (det=0 exact, lu.ok=0) : ok=0 — eps·max|r_jj| la bénissait (β~1e13)');
  eqNa(col(r3, 0, 1)[b], 1, 'PLEIN RANG [[1,0],[1,1e-15]] : ok=1 — la paire est SÉPARÉE (sin θ = 0.707)');
  eqNa(col(r3, 0, 2)[b], 0, 'col2 = 100·col1 : ok=0 (le bruit Householder est ~eps·‖a_k‖ — la famille meurt à tout c)');
  eqNa(col(r3, 0, 3)[b], 1, 'diag(1,1e-12) inversible : ok=1 (la sur-réjection R20-F5 ne revient pas)');
  eqNa(col(r3, 0, 4)[b], 1, '[prix~4e4, bps~1e-9] plein rang : ok=1 — le ré-échelonnement d\'une colonne ne décide plus');
  assert.ok(Number.isFinite(col(r3, 0, 5)[b]), '[prix, bps] : β servis (plus jamais na sur plein rang)');
  // ④ R21-F3 : Rutishauser PAR PAIRE — la variance d'une colonne SANS RAPPORT ne pilote
  //   plus le drapeau (le bloc 3×3 est byte-identique dans les deux matrices)
  //   (4 programmes SÉPARÉS : deux eigSym 4×4 dans un même DAG > maxNodes 3072 — §3.2.7)
  const BLOC = '[0, 0.0000004, 0.0000003, 0.0000002], [0, 0.0000003, 0.0000005, 0.0000003], [0, 0.0000002, 0.0000003, 0.0000006]';
  const T170 = '[[4.0e-170, 3.0e-170, 2.0e-170], [3.0e-170, 5.0e-170, 3.0e-170], [2.0e-170, 3.0e-170, 6.0e-170]]';
  const e1 = runBoth(dagOf(`e = mat.eigSym([[2755.6, 0, 0, 0], ${BLOC}], 1)\nplot e.converged`), data, 'r21-eig1');
  const e2 = runBoth(dagOf(`e = mat.eigSym([[2755.6, 0, 0, 0], ${BLOC}], 6)\nplot e.converged`), data, 'r21-eig2');
  const e3 = runBoth(dagOf(`e = mat.eigSym(${T170}, 1)\nplot e.converged`), data, 'r21-eig3');
  const e4 = runBoth(dagOf(`e = mat.eigSym(${T170}, 6)\nplot e.converged`), data, 'r21-eig4');
  eqNa(col(e1, 0, 0)[b], 0, 'coin 2755.6 + bloc 4e-7, mi=1 : ROUGE (Frobenius global : VERT avec λ du bloc fausses de 16.5 %)');
  eqNa(col(e2, 0, 0)[b], 1, 'même matrice, mi=6 : VERT (le bloc a convergé)');
  eqNa(col(e3, 0, 0)[b], 0, '3×3 ×1e-170 mi=1 : ROUGE — √·√ en première puissance (le produit des carrés underflowerait)');
  eqNa(col(e4, 0, 0)[b], 1, '3×3 ×1e-170 mi=6 : VERT');
});

test('S9 §13 — [R22] : ‖a_k‖ dlapy2 + r_kk fini, straddle à bornes MOBILES, pas-relatif newton/gradDesc', () => {
  const data = mkData(4);
  const b = 2;
  // ① R22-F1 : la somme de carrés NUE de ‖a_k‖ underflowait — le test redevenait le ==0
  //   pré-R20 (β servi sur singulière EXACTE, ±Inf sous ok=1 dès que beta=2/vtv overflowe)
  const r1 = runBoth(dagOf([
    'f1 = mat.lstsq([[1, 1.0e-200], [3, 3.0e-200], [5, 5.0e-200]], [1, 2, 3.1])',
    'q1 = mat.qr([[1, 1.0e-140], [3, 3.0e-140], [5, 5.0e-140]])',
    'q2 = mat.qr([[1, 1.0e-100], [3, 3.0e-100], [5, 5.0e-100]])',
    'q3 = mat.qr([[1.0e-200, 0], [0, 2.0e-200]])',
    'plot f1.ok, nz(f1.beta[0], 0 - 777), q1.ok, q2.ok, q3.ok',
  ].join('\n')), data, 'r22-dlapy2');
  eqNa(col(r1, 0, 0)[b], 0, 'lstsq col2=1e-200·col1 (SINGULIÈRE exacte, lu.ok=0) : ok=0 — ‖a‖² underflowait à 0');
  eqNa(col(r1, 0, 1)[b], -777, 'β = na (avant : β~1e214 servi)');
  eqNa(col(r1, 0, 2)[b], 0, 'qr c=1e-140 : ok=0 — r₁₁=−∞ (overflow 2/vtv) passait tout seuil fini');
  eqNa(col(r1, 0, 3)[b], 0, 'contrôle c=1e-100 : ok=0 (singulière, plage saine — déjà juste avant)');
  eqNa(col(r1, 0, 4)[b], 1, 'diag(1e-200, 2e-200) PLEIN RANG : ok=1 — la mise à l\'échelle ne sur-rejette pas');
  // ② R22-F2 : le bras straddle testait « contient zéro », pas « resserré autour » — un
  //   signe sur a₀ retournait le verdict du témoin R21
  //   ([R23] : scindé — 5 bisects k=64 + collapse isRoot > maxNodes en un seul DAG)
  const r2a = runBoth(dagOf([
    'b1 = opt.bisect((x) -> x - 1, 0 - 1, 1.0e30, 64)',
    'b2 = opt.bisect((x) -> x - 1, 0 - 1, 1.0e300, 64)',
    'b3 = opt.bisect((x) -> x, 0 - 1, 2, 40)',
    'plot b1.converged, b2.converged, b3.converged',
  ].join('\n')), data, 'r22-straddle-a');
  const r2b = runBoth(dagOf([
    'b4 = opt.bisect((x) -> x, 0 - 1.0e12, 1.0e30, 64)',
    'b5 = opt.bisect((x) -> x, 0 - 1.0e30, 1.0e30, 64)',
    'plot b4.converged, b5.converged',
  ].join('\n')), data, 'r22-straddle-b');
  const r2 = null;
  const colS = (ci) => ci <= 2 ? col(r2a, 0, ci) : col(r2b, 0, ci - 3);
  eqNa(colS(0)[b], 0, '[-1, 1e30] k=64 racine 1 : ROUGE (a₀ n\'a jamais bougé — x=2.7e10 passait vert)');
  eqNa(colS(1)[b], 0, '[-1, 1e300] k=64 : ROUGE');
  eqNa(colS(2)[b], 1, 'racine à ZÉRO [-1,2] k=40 : VERT (les deux bornes ont bougé — l\'épingle R21 tient)');
  eqNa(colS(3)[b], 1, 'racine à ZÉRO [-1e12,1e30] k=64 : VERT (asymétrique, resserré AUTOUR de zéro à 2.9e-21 du bracket initial)');
  eqNa(colS(4)[b], 1, 'racine à ZÉRO [-1e30,1e30] : VERT — [R23-F4] le 1er midpoint tombe EXACTEMENT sur la racine (f(m)=0) : le bracket COLLAPSE dessus et x=0 exact (avant : dérive vers le bord, x=1e30 sous rouge)');
  // ③ R22-F3 : newton/gradDesc — résidu-relatif au départ = fonction PURE de maxIter sur
  //   f homogène ; le DERNIER pas doit tenir dans 1 % de x (∨ pas exactement nul)
  const r3 = runBoth(dagOf([
    'n1 = opt.newton((x) -> x*x*x - 1, (x) -> 3.0*x*x, 1.0e100, 18)',
    'n2 = opt.newton((x) -> x*x*x - 1, (x) -> 3.0*x*x, 1.0e100, 64)',
    'n3 = opt.newton((x) -> x*x*x - 1, (x) -> 3.0*x*x, 2.0, 30)',
    'g1 = opt.gradDesc((x) -> x*x*0.5, (x) -> x, 1.0e100, 0.5, 20)',
    'g2 = opt.gradDesc((x) -> (x-3.0)*(x-3.0), (x) -> 2.0*(x-3.0), 0, 0.1, 64)',
    'g3 = opt.gradDesc((x) -> x*x*0.5, (x) -> x, 1.0, 0.5, 30)',
    'plot n1.converged, n2.converged, n3.x, n3.converged, g1.converged, g2.converged, g3.x, g3.converged',
  ].join('\n')), data, 'r22-pas');
  eqNa(col(r3, 0, 0)[b], 0, 'newton x³−1 x₀=1e100 k=18 : ROUGE (bascule pure-k à 18, x faux de 96 décades — était VERT)');
  eqNa(col(r3, 0, 1)[b], 0, 'newton x₀=1e100 k=64 (budget MAX) : ROUGE (x=5.4e88 passait vert)');
  assert.ok(Math.abs(col(r3, 0, 2)[b] - 1) < 1e-9, 'newton x₀=2 k=30 : x=1');
  eqNa(col(r3, 0, 3)[b], 1, 'newton convergence VRAIE : VERT (le dernier pas est quadratiquement petit)');
  eqNa(col(r3, 0, 4)[b], 0, 'gradDesc x₀=1e100 : ROUGE (gradient 9.5e93 n\'est pas le « plateau lointain »)');
  eqNa(col(r3, 0, 5)[b], 1, 'gradDesc (x−3)² : VERT (min à 3 — le pas final est minuscule devant x)');
  assert.ok(col(r3, 0, 6)[b] < 1e-8, 'gradDesc min EN ZÉRO : x=9.3e-10 (le meilleur itéré, inchangé)');
  eqNa(col(r3, 0, 7)[b], 0, 'gradDesc min EXACTEMENT à 0 : ROUGE CONSERVATEUR documenté [R22] — la décroissance géométrique ne se stabilise jamais relativement ; minScalar/bisect (brackets) portent ce cas');
});

test('S9 §14 — [R23] : correl Welford partout, √·√, norm dlapy2, collapse racine exacte, sharpe m∞, budget monotone', () => {
  const data = mkData(8);
  const b = 4;
  // ① F1 : stat.correl SÉRIE passait par le kernel one-pass INTERDIT (§334) — au niveau
  //   décalé +4e6 il rendait 0.0 sur une paire affine (r vrai = 1 EXACT) ; désormais
  //   Welford fenêtre-matérialisée, BIT-IDENTIQUE à la forme vec
  const r1 = runBoth(dagOf([
    's = stat.correl(close + 4.0e6, (close + 4.0e6) * 0.4 + (open + 4.0e6) * 0.6, 5)',
    'v = stat.correl(window(close + 4.0e6, 5), window((close + 4.0e6) * 0.4 + (open + 4.0e6) * 0.6, 5))',
    'plot s, v',
  ].join('\n')), data, 'r23-correl');
  assert.ok(Math.abs(col(r1, 0, 0)[b] - 1) < 1e-6, `correl série niveau 4e6 : r ≈ 1 (one-pass : 0.0) — reçu ${col(r1, 0, 0)[b]}`);
  eqNa(col(r1, 0, 0)[b], col(r1, 0, 1)[b], 'série ≡ vec BIT-IDENTIQUE (même lowering Welford)');
  // ② F2 : √·√ — la diagonale de corrMat vaut 1 par définition (avant : 1.000003 puis ∞)
  const r2 = runBoth(dagOf([
    'm = stat.corrMat([[1.0e-80, 2.0e-80, 3.5e-80, 4.0e-80], [2.0e-80, 1.0e-80, 4.5e-80, 3.0e-80]])',
    't = stat.corrTest([1.0e78, 2.0e78, 3.5e78, 4.0e78], [2.0e78, 1.0e78, 4.5e78, 3.0e78])',
    'plot m[0][0], m[0][1], t.r, t.p',
  ].join('\n')), data, 'r23-diag');
  assert.ok(Math.abs(col(r2, 0, 0)[b] - 1) < 1e-12, 'corrMat[0][0] à c=1e-80 : 1 ± ULP (avant : 1.000003)');
  assert.ok(Math.abs(col(r2, 0, 2)[b] - 0.678988185723477) < 1e-12, 'corrTest.r à c=1e78 : 0.679 (avant : 0)');
  assert.ok(col(r2, 0, 3)[b] > 0.15 && col(r2, 0, 3)[b] < 0.25, 'corrTest.p : ≈0.19 (avant : 0.9999999)');
  // ③ F3 : mat.norm dlapy2 — [3,4]·c vaut 5c EXACTEMENT partout
  const r3 = runBoth(dagOf([
    'plot mat.norm([3.0e-200, 4.0e-200]), mat.norm([3.0e155, 4.0e155]), mat.norm([0, 0, 0]), mat.norm([3, 4])',
  ].join('\n')), data, 'r23-norm');
  eqNa(col(r3, 0, 0)[b], 5.0e-200, 'norm 1e-200 : 5e-200 exact (avant : 0.0 — vecteur non nul de norme nulle)');
  eqNa(col(r3, 0, 1)[b], 5.0e155, 'norm 1e155 : 5e155 exact (avant : +Infinity)');
  eqNa(col(r3, 0, 2)[b], 0, 'vecteur NUL : 0 (branche mx=0)');
  eqNa(col(r3, 0, 3)[b], 5, 'norm [3,4] : 5 (bande normale intacte)');
  // ④ F4/F5 : midpoint exact ⇒ COLLAPSE (x=racine, vert) ; f==0 ⇒ newton gelé
  const r4 = runBoth(dagOf([
    'b1 = opt.bisect((x) -> x - 1, 0, 2, 64)',
    'n1 = opt.newton((x) -> (x - 1.0) * (x - 1.0), (x) -> 2.0 * (x - 1.0), 2, 64)',
    'plot b1.x, b1.converged, n1.x, n1.converged',
  ].join('\n')), data, 'r23-exact');
  eqNa(col(r4, 0, 0)[b], 1, 'bisect [0,2] racine 1 : x = 1 EXACT (avant : x = 2.0, le bord opposé, anti-monotone en budget)');
  eqNa(col(r4, 0, 1)[b], 1, 'et VERT');
  eqNa(col(r4, 0, 2)[b], 1, 'newton (x−1)² k=64 : x = 1 (avant : NaN — plus de budget détruisait un vert)');
  eqNa(col(r4, 0, 3)[b], 1, 'et VERT');
  // ⑤ F6 : sharpe (sans dimension) INVARIANT sur 330 décades — S de Welford normalisé m∞
  const r5 = runBoth(dagOf([
    'plot fin.sharpe([1.0, 2.0, 3.5, 4.0, 2.5]), fin.sharpe([1.0e160, 2.0e160, 3.5e160, 4.0e160, 2.5e160]), fin.sharpe([1.0e-170, 2.0e-170, 3.5e-170, 4.0e-170, 2.5e-170])',
  ].join('\n')), data, 'r23-sharpe');
  for (const [ci, what] of [[0, 'c=1'], [1, 'c=1e160 (avant : 0.0 sans AUCUN drapeau)'], [2, 'c=1e-170 (avant : +Inf)']]) {
    assert.ok(Math.abs(col(r5, 0, ci)[b] - 2.4351231101124045) < 1e-13, `sharpe ${what} — reçu ${col(r5, 0, ci)[b]}`);
  }
  // ⑥ F7 : le budget de scène est MONOTONE — imbriquer n'efface plus le diagnostic
  assert.match(errsOf('for c in close { for d in window(open, 5000) { dot { at: (bar.i, d) } } }'), /ErrSceneBudget|BORNÉE/);
});

test('S9 §15 — [R24] : clamp de r, diagonale exacte, invariance décalage-échelle, norm na-fidèle', () => {
  const data = mkData(8);
  const b = 4;
  // ① F1 : r clampé — une paire AFFINE exacte rend t=±Inf, p=0 (avant : r=1+ULP ⇒ √(1−r²)
  //   = √(négatif) ⇒ t=NaN, p=NaN, à prix 100) ; diagonale de corrMat EXACTEMENT 1
  const r1 = runBoth(dagOf([
    't = stat.corrTest([100.0, 101.0, 102.5, 103.0, 104.5, 101.5], [300.0, 302.0, 305.0, 306.0, 309.0, 303.0])',
    'm = stat.corrMat([[100.0, 101.0, 102.5, 103.0], [300.0, 302.0, 305.0, 306.0]])',
    'plot t.r, t.t, t.p, m[0][0], m[1][1]',
  ].join('\n')), data, 'r24-clamp');
  eqNa(col(r1, 0, 0)[b], 1, 'paire affine : r = 1 (clampé — avant 1.0000000000000013)');
  assert.equal(col(r1, 0, 1)[b], Infinity, 't = +Inf (la bonne réponse ; avant NaN)'); // eqNa exige du fini
  eqNa(col(r1, 0, 2)[b], 0, 'p = 0 (avant NaN)');
  assert.equal(col(r1, 0, 3)[b], 1, 'corrMat[0][0] = 1 EXACT — égalité STRICTE (eqNa tolère 1e-9 ; le calcul rendait 0.9999999999999999 même à c=1)');
  assert.equal(col(r1, 0, 4)[b], 1, 'corrMat[1][1] = 1 EXACT (strict)');
  // diagonale : le témoin SOUS-1 (√S·√S > S — le clamp ne corrige que le côté sur-1) et
  // la convention colonne CONSTANTE (r(const,const) = 0/0 = na, jamais 1)
  const r1b = runBoth(dagOf([
    'm = stat.corrMat([[2.5, 1.3, 8.9, 4.7], [1.0, 2.0, 3.5, 4.0]])',
    'c = stat.corrMat([[5.0, 5.0, 5.0, 5.0], [1.0, 2.0, 3.5, 4.0]])',
    'plot m[0][0], c[0][0]',
  ].join('\n')), data, 'r24-diag2');
  assert.equal(col(r1b, 0, 0)[b], 1, 'diag [2.5,1.3,8.9,4.7] = 1 STRICT (le calcul rendait 0.9999999999999999)');
  eqNa(col(r1b, 0, 1)[b], NaN, 'diag d\'une colonne CONSTANTE = na (0/0 — jamais un 1 menteur)');
  // ② F2 : r INVARIANT par échelle sur 325 décades (le S de Welford était un produit
  //   d'écarts — NaN à 1e155 et 1e-170 avant)
  const r2 = runBoth(dagOf([
    'plot stat.correl([1.0, 2.0, 3.5, 4.0], [2.0, 1.0, 4.5, 3.0]), stat.correl([1.0e155, 2.0e155, 3.5e155, 4.0e155], [2.0e155, 1.0e155, 4.5e155, 3.0e155]), stat.correl([1.0e-170, 2.0e-170, 3.5e-170, 4.0e-170], [2.0e-170, 1.0e-170, 4.5e-170, 3.0e-170])',
  ].join('\n')), data, 'r24-inv');
  for (const [ci, what] of [[0, 'c=1'], [1, 'c=1e155 (avant NaN)'], [2, 'c=1e-170 (avant NaN)']]) {
    assert.ok(Math.abs(col(r2, 0, ci)[b] - 0.678988185723477) < 1e-13, `r ${what} — reçu ${col(r2, 0, ci)[b]}`);
  }
  // ②bis F4 : invariance par DÉCALAGE au plancher du stdev — niveau 1e3 vs données décalées
  const r2b = runBoth(dagOf([
    'z = stat.zscore([1000.125, 1000.25, 1000.375, 1000.5])',
    'd = stat.zscore([0.125, 0.25, 0.375, 0.5])',
    'plot z[0], d[0]',
  ].join('\n')), data, 'r24-shift');
  assert.equal(col(r2b, 0, 0)[b], col(r2b, 0, 1)[b], 'zscore décalage-invariant AU BIT — égalité STRICTE (données exactes en binaire ; la normalisation par le NIVEAU perdait 33× la précision du stdev)');
  // ③ F3 : mat.norm ne convertit plus « inconnu » en « exactement zéro »
  const r3 = runBoth(dagOf([
    'w = sma(close, 20) - sma(close, 20)',
    'plot mat.norm([0, w]), mat.norm([0, 0]), mat.norm([3, 4])',
  ].join('\n')), data, 'r24-normna');
  eqNa(col(r3, 0, 0)[b], NaN, 'norm([0, na-warmup]) = na (avant : 0 — « vecteur nul »)');
  eqNa(col(r3, 0, 1)[b], 0, 'norm([0,0]) = 0 (le vrai vecteur nul, intact)');
  eqNa(col(r3, 0, 2)[b], 5, 'norm([3,4]) = 5');
});

test('S9 §16 — [R25] : na-fidélité (diag corrMat, impliedVol.sigma, cvar) + garde naClass des min/max', () => {
  const data = mkData(8);
  const b = 4;
  const NA = '(close - close) / (close - close)';
  // ① F1 : diag=1 était rendu sur une colonne à na (le max de variance est na-SKIPPING) —
  //   3 voix contre 1 : correl(v,v), covMat et l'off-diagonale disaient na
  const r1 = runBoth(dagOf([
    `w = ${NA}`,
    'm = stat.corrMat([[1.0, 2.0, w, 4.0], [1.0, 2.0, 3.5, 4.0]])',
    'plot m[0][0], m[0][1], m[1][1]',
  ].join('\n')), data, 'r25-diagna');
  eqNa(col(r1, 0, 0)[b], NaN, 'diag d\'une colonne à na : na (avant : 1 nu — spec [R24](c) violée par son propre fix)');
  eqNa(col(r1, 0, 1)[b], NaN, 'off-diagonale : na (inchangé)');
  assert.equal(col(r1, 0, 2)[b], 1, 'diag de la colonne SAINE : 1 STRICT (inchangé)');
  // ② F2 : impliedVol.sigma = 1e-9 (une vol PLAUSIBLE) sur entrée na — 6e instance [R20]
  const r2 = runBoth(dagOf([
    `w = ${NA}`,
    'iv = fin.impliedVol(5.0 + w, 100.0, 100.0, 1.0, 0.05, 12)',
    'ok2 = fin.impliedVol(5.0, 100.0, 100.0, 1.0, 0.05, 12)',
    'pv = fin.impliedVolPut(5.0, 100.0, 100.0 + w, 1.0, 0.05, 12)',
    'plot iv.sigma, iv.converged, ok2.sigma, pv.sigma',
  ].join('\n')), data, 'r25-ivna');
  eqNa(col(r2, 0, 0)[b], NaN, 'sigma sur prix na : na (avant : 1e-9 — domN re-clampait le na à chaque itération)');
  eqNa(col(r2, 0, 1)[b], 0, 'converged reste 0');
  assert.ok(Math.abs(col(r2, 0, 2)[b] - 0.0353847431766733) < 1e-15, 'témoin sain BIT-stable');
  eqNa(col(r2, 0, 3)[b], NaN, 'impliedVolPut sur spot na : na');
  // ③ F3 : cvar excluait le na de la queue (rendement inconnu = « le meilleur possible »)
  const r3 = runBoth(dagOf([
    `w = ${NA}`,
    'plot fin.cvar([0.02 + w, 0.0 - 0.01, 0.03, 0.04], 0.25), fin.cvar([0.0 - 0.9, 0.0 - 0.01, 0.03, 0.04], 0.25)',
  ].join('\n')), data, 'r25-cvar');
  eqNa(col(r3, 0, 0)[b], NaN, 'cvar avec un rendement na : na (avant : identique au vec sans lui)');
  eqNa(col(r3, 0, 1)[b], -0.9, 'témoin sain : la vraie pire valeur');
  // ④ F5 : GARDE — tout nœud math.min/max porte naClass=absorb (le nœud est
  //   inconditionnellement na-skipping ; 17 étiquettes « propagate » fausses ont produit
  //   F1-R25, F2-R25 et F3-R24 — l'étiquette est inerte au runtime mais elle MENT au lecteur)
  //   [R27] + les 2 FABRIQUES m2 partagées (geomStd 'atan2|min|max|pow' dag:6886, layoutStd
  //   squarify dag:7450) échappaient au balayage R25 (constructions INDIRECTES) — 4 + 31
  //   nœuds min/max 'propagate' mesurés sur ces deux seuls programmes ; M-R27-GUARDSCOPE
  for (const src of ['plot mat.norm([close, open])', 'm = stat.corrMat([[1.0, 2.0, 3.5, 4.0], [2.0, 1.0, 4.5, 3.0]])\nplot m[0][1]', 'iv = fin.impliedVol(5.0, 100.0, 100.0, 1.0, 0.05, 4)\nplot iv.sigma', 'plot min(close, open), max(close, open)',
    'ds = geom.distToSeg({x: 0, y: 2}, {x: 0 - 1, y: 0}, {x: 1, y: 0})\nnp = geom.nearestOnSeg({x: 5, y: 5}, {x: 0, y: 0}, {x: 2, y: 0})\nplot ds, np.x, np.y',
    't = layout.treemap([6, 6, 4, 3, 2, 2, 1], {x: 0, y: 0, w: 6, h: 4})\nplot t[0].x, t[2].w, t[6].x']) {
    const dag = dagOf(src);
    for (const nd of dag.nodes) {
      const o = nd.o ?? nd.op ?? nd;
      if (o && o.op === 'math' && (o.fn === 'min' || o.fn === 'max')) {
        assert.equal(nd.naClass ?? nd.naC ?? nd.na, 'absorb', `nœud min/max mal étiqueté dans « ${src.slice(0, 40)} » — le nœud SKIPPE le na, l'étiquette doit le dire`);
      }
    }
  }
});

test('S9 §17 — [R26] : le masque de la diagonale est PAR ÉLÉMENT (Σ 0·x) — jamais 0·Σ', () => {
  const data = mkData(8);
  const b = 4;
  const NA = '(close - close) / (close - close)';
  const r = runBoth(dagOf([
    `w = ${NA}`,
    'm1 = stat.corrMat([[4.5e307, 4.6e307, 4.7e307, 4.8e307], [1.0, 2.0, 3.5, 4.0]])',
    'm2 = stat.corrMat([[1.7e308, 1.7e308, 0.0 - 1.7e308, 0.0 - 1.6e308], [1.0, 2.0, 3.5, 4.0]])',
    'm3 = stat.corrMat([[1.0, 2.0, w, 4.0], [1.0, 2.0, 3.5, 4.0]])',
    'plot m1[0][0], m2[0][0], m3[0][0], m1[1][1]',
  ].join('\n')), data, 'r26-maskelem');
  assert.equal(col(r, 0, 0)[b], 1, 'diag colonne ÉNORME 100 % finie : 1 STRICT (0·Σ débordait ⇒ faux na)');
  assert.equal(col(r, 0, 1)[b], 1, 'diag signes opposés (Inf−Inf dans la somme) : 1 STRICT');
  eqNa(col(r, 0, 2)[b], NaN, 'diag colonne à na : na (R25-F1 préservé)');
  assert.equal(col(r, 0, 3)[b], 1, 'diag saine ordinaire : 1 STRICT (R24 préservé)');
});
