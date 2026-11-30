// src/flux/lang/table-groupby.test.mjs — pilier CALCUL S5 : groupBy/agg (§3.5)
// (DESIGN-flux-compute §3.5 ; campagne flux-compute-impl).
//
// Réalisation A1 (β segments-triés) : clé par ligne GATÉE live (kEff = na pour une tombale —
// une clé CONST ne recrute jamais une ligne morte), lanes épinglées multi-composantes
// (record plat SPLATTÉ, ordre lexicographique), tri lexSortCarry transportant drapeaux +
// colonnes UTILISÉES, runs de clés égales, groupe g = (g+1)-ième run ⇒ les G premiers runs
// = les G plus PETITES clés (débordement T4 Truncate canonique PAR CONSTRUCTION). Réducteurs
// = chaînes gatées par membre en ordre de rang d'origine (left-fold séquentiel épinglé) ;
// na de TOMBALE exclu AVANT réduction (gating T3), na de VALEUR d'une ligne vivante PROPAGE
// (A8) — sauf first/last (positionnels) et count (masque pur).
//   §1 base : count/sum/mean par groupe, ordre canonique CROISSANT des clés, clé na exclue
//   §2 débordement : G plus petites clés survivent ; tombales de groupe (G > runs), recount
//   §3 gating live : clé CONSTANTE + tombales ; groupBy après where
//   §4 clé composite {a, b} : splat, ordre lexicographique, composante na ⇒ ligne exclue
//   §5 réducteurs : lowest/highest (na propage), first/last (positionnels), stdev/variance,
//      median/quantile (R-7, maxPerGroup, retenue par plus BAS rang), correl/covar, foldAgg
//      (ordre séquentiel prouvé par un pas NON-associatif), -0 épinglé
//   §6 sortes de clé : signal, dir (sign), +∞ réel ; composition aval (.where/.sortBy)
//   §7 erreurs infer : admission de clé, réducteurs, Q5 [ErrState], collisions d'étiquettes,
//      groupBy seul / agg orphelin / defs homonymes (précédence, jamais un hijack)
//   §8 lowering : cap réseau >32, maxPerGroup >32, budget MAX_NODES [ErrTotal] propre
//   §9 @clock lié ≡ inline ; §10 defs multi-instanciés ; §11 gate I7 wasm ; §12 métamorphique
// Run : node --test --experimental-strip-types src/flux/lang/table-groupby.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, requiredAssets, VEC_SORT_MAX } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { compileDagWasm } from './wasm.ts';
import { MAX_NODES } from './limits.ts';

// ── harnais (patron table-sort.test.mjs) ────────────────────────────────────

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
function mkData(n, vals = null, { naAt = [], opens = null, vols = null } = {}) {
  const time = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n),
    low = new Float64Array(n), close = new Float64Array(n), volume = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    time[i] = 1700000100 + i * 60;
    const v = vals ? vals[i] : 100 + ((i * 37) % 23) - ((i * 11) % 7);
    close[i] = naAt.includes(i) ? NaN : v;
    open[i] = opens ? opens[i] : v - 1;
    high[i] = v + 2; low[i] = v - 3;
    volume[i] = vols ? vols[i] : 1000 + ((i * 13) % 29);
  }
  return { time, open, high, low, close, volume };
}
const col = (r, s, c) => r.sinks[s].columns[c];
const eqNa = (got, want, msg) => {
  if (Number.isNaN(want)) assert.ok(Number.isNaN(got), `${msg} — na attendu, reçu ${got}`);
  else assert.equal(got, want, msg);
};

// ── référence JS de la sémantique épinglée §3.5 ─────────────────────────────

/** les lignes de la fenêtre {c, o, v}[n] à la barre b (slots chronologiques). */
function tableAt(data, n, b) {
  const rows = [];
  for (let k = 0; k < n; k++) {
    const src = b - (n - 1 - k);
    const liveB = src >= 0;
    rows.push({
      c: liveB ? data.close[src] : NaN,
      o: liveB ? data.open[src] : NaN,
      v: liveB ? data.volume[src] : NaN,
      live: liveB ? 1 : 0,
      slot: k,
    });
  }
  return rows;
}
/** groupBy épinglé : lignes vivantes à clé réelle, groupes par clé, ordre CROISSANT sur la
 * valeur (lexicographique par composante), Truncate canonique aux G plus petites clés ;
 * les membres restent en ordre de slot (= rang de ligne d'origine). */
function groupsOf(rows, keyOf, G) {
  const m = new Map();
  for (const r of rows) {
    if (!r.live) continue;
    const k = keyOf(r);
    const comps = Array.isArray(k) ? k : [k];
    if (comps.some((x) => Number.isNaN(x))) continue;
    const ks = comps.join('\0');
    if (!m.has(ks)) m.set(ks, { comps, rows: [] });
    m.get(ks).rows.push(r);
  }
  return [...m.values()].sort((a, b) => {
    for (let c = 0; c < a.comps.length; c++) { if (a.comps[c] !== b.comps[c]) return a.comps[c] < b.comps[c] ? -1 : 1; }
    return 0;
  }).slice(0, G);
}
const refSum = (xs) => xs.reduce((a, x) => a + x, 0);
const refMean = (xs) => refSum(xs) / xs.length;
const refVar = (xs) => { const mu = refMean(xs); return refSum(xs.map((x) => (x - mu) * (x - mu))) / xs.length; };
const refMinMax = (xs, hi) => (xs.some(Number.isNaN) ? NaN : (hi ? Math.max(...xs) : Math.min(...xs)));
/** R-7 sur les M retenus de plus bas rang (na de valeur parmi les retenus → na). */
function refQuantile(xs, q, M) {
  const kept = xs.slice(0, M);
  if (kept.some(Number.isNaN)) return NaN;
  const s = [...kept].sort((a, b) => a - b);
  const h = (s.length - 1) * q, lo = Math.floor(h), hi = Math.ceil(h), frac = h - lo;
  return frac === 0 ? s[lo] : s[lo] + frac * (s[hi] - s[lo]);
}
function refCov(xs, ys) {
  const mx = refMean(xs), my = refMean(ys);
  return refSum(xs.map((x, i) => (x - mx) * (ys[i] - my))) / xs.length;
}
function refCorrel(xs, ys) { return refCov(xs, ys) / Math.sqrt(refVar(xs) * refVar(ys)); }

// ── §1 base ─────────────────────────────────────────────────────────────────

test('S5 §1 — count/sum/mean par groupe : goldens JS, ordre CROISSANT des clés, clé na exclue', () => {
  const vals = [5, 2, 5, 8, 2, 5, 9, 2, 8, 5, 2, 8];
  const data = mkData(12, vals, { naAt: [7] });
  const r = runBoth(dagOf([
    't = {c: close, v: volume}.toTable(6).groupBy((r) -> r.c, maxGroups: 3).agg((g) -> { n: g.count(), s: g.v.sum(), m: g.v.mean() })',
    'plot t.key[0], t.key[1], t.key[2], t.n[0], t.n[1], t.s[0], t.m[1], t.count',
  ].join('\n')), data, 'base');
  for (let b = 0; b < 12; b++) {
    const exp = groupsOf(tableAt(data, 6, b), (row) => row.c, 3);
    eqNa(col(r, 0, 0)[b], exp[0] ? exp[0].comps[0] : NaN, `key[0] barre ${b} (plus PETITE clé)`);
    eqNa(col(r, 0, 1)[b], exp[1] ? exp[1].comps[0] : NaN, `key[1] barre ${b}`);
    eqNa(col(r, 0, 2)[b], exp[2] ? exp[2].comps[0] : NaN, `key[2] barre ${b}`);
    eqNa(col(r, 0, 3)[b], exp[0] ? exp[0].rows.length : NaN, `n[0] barre ${b}`);
    eqNa(col(r, 0, 4)[b], exp[1] ? exp[1].rows.length : NaN, `n[1] barre ${b}`);
    eqNa(col(r, 0, 5)[b], exp[0] ? refSum(exp[0].rows.map((x) => x.v)) : NaN, `s[0] barre ${b}`);
    eqNa(col(r, 0, 6)[b], exp[1] ? refMean(exp[1].rows.map((x) => x.v)) : NaN, `m[1] barre ${b}`);
    assert.equal(col(r, 0, 7)[b], exp.length, `count barre ${b} = nombre de groupes ≤ G`);
  }
});

// ── §2 débordement ──────────────────────────────────────────────────────────

test('S5 §2 — débordement (> G clés) : les G plus PETITES clés survivent ; G > runs ⇒ tombales', () => {
  const vals = [9, 1, 7, 3, 9, 5, 1, 7, 3, 5];
  const data = mkData(10, vals);
  const r = runBoth(dagOf([
    'a = {c: close}.toTable(5).groupBy((r) -> r.c, maxGroups: 2).agg((g) -> { n: g.count() })',
    'b = {c: close}.toTable(3).groupBy((r) -> r.c, maxGroups: 4).agg((g) -> { n: g.count() })',
    'plot a.key[0], a.key[1], a.count, b.key[3], b.n[3], b.count',
  ].join('\n')), data, 'overflow');
  for (let b = 0; b < 10; b++) {
    const exp2 = groupsOf(tableAt(data, 5, b), (row) => row.c, 2);
    eqNa(col(r, 0, 0)[b], exp2[0] ? exp2[0].comps[0] : NaN, `a.key[0] barre ${b}`);
    eqNa(col(r, 0, 1)[b], exp2[1] ? exp2[1].comps[0] : NaN, `a.key[1] barre ${b} (la 2e plus petite — le surplus DROPPÉ)`);
    assert.equal(col(r, 0, 2)[b], exp2.length, `a.count barre ${b}`);
    const exp4 = groupsOf(tableAt(data, 3, b), (row) => row.c, 4);
    assert.ok(Number.isNaN(col(r, 0, 3)[b]), `b.key[3] barre ${b} : G > runs ⇒ ligne de groupe TOMBALE (na)`);
    assert.ok(Number.isNaN(col(r, 0, 4)[b]), `b.n[3] barre ${b} : cellule tombale na (jamais 0)`);
    assert.equal(col(r, 0, 5)[b], exp4.length, `b.count barre ${b} RE-compté`);
  }
});

// ── §3 gating live ──────────────────────────────────────────────────────────

test('S5 §3 — clé CONSTANTE + tombales : les lignes MORTES ne rejoignent aucun groupe (T3)', () => {
  const data = mkData(8, [4, 4, 4, 4, 4, 4, 4, 4]);
  const r = runBoth(dagOf([
    't = {c: close}.toTable(5).groupBy((r) -> 1, maxGroups: 2).agg((g) -> { n: g.count(), s: g.c.sum() })',
    'plot t.key[0], t.n[0], t.s[0], t.count',
  ].join('\n')), data, 'const-key');
  for (let b = 0; b < 8; b++) {
    const liveN = Math.min(b + 1, 5);
    assert.equal(col(r, 0, 0)[b], 1, `key[0] barre ${b}`);
    assert.equal(col(r, 0, 1)[b], liveN, `n[0] barre ${b} = vivantes SEULES (une clé const ne recrute pas une tombale)`);
    assert.equal(col(r, 0, 2)[b], 4 * liveN, `s[0] barre ${b}`);
    assert.equal(col(r, 0, 3)[b], 1, `count barre ${b} : UN groupe`);
  }
});

test('S5 §3b — groupBy après where : les lignes masquées sortent des groupes, counts recomptés', () => {
  const vals = [5, 2, 5, 8, 2, 5, 9, 2];
  const vols = [1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008];
  const data = mkData(8, vals, { vols });
  const r = runBoth(dagOf([
    't0 = {c: close, v: volume}.toTable(6)',
    't = t0.where(t0.c > 3)',
    'g = t.groupBy((r) -> r.c, maxGroups: 3).agg((x) -> { n: x.count(), s: x.v.sum() })',
    'plot g.key[0], g.n[0], g.s[0], g.count',
  ].join('\n')), data, 'where-then-group');
  for (let b = 0; b < 8; b++) {
    const masked = tableAt(data, 6, b).map((row) => (row.live && row.c > 3 ? row : { ...row, c: NaN, o: NaN, v: NaN, live: 0 }));
    const exp = groupsOf(masked, (row) => row.c, 3);
    eqNa(col(r, 0, 0)[b], exp[0] ? exp[0].comps[0] : NaN, `key[0] barre ${b}`);
    eqNa(col(r, 0, 1)[b], exp[0] ? exp[0].rows.length : NaN, `n[0] barre ${b}`);
    eqNa(col(r, 0, 2)[b], exp[0] ? refSum(exp[0].rows.map((x) => x.v)) : NaN, `s[0] barre ${b}`);
    assert.equal(col(r, 0, 3)[b], exp.length, `count barre ${b}`);
  }
});

// ── §4 clé composite ────────────────────────────────────────────────────────

test('S5 §4 — clé record PLATE {a, b} : SPLAT en colonnes, ordre LEXICOGRAPHIQUE, na-composante exclut', () => {
  const vals = [2, 1, 2, 1, 2, 1, 2, 1, 2];
  const vols = [10, 30, 10, 10, 30, 10, 30, 30, 10];
  const data = mkData(9, vals, { vols, naAt: [5] });
  const r = runBoth(dagOf([
    't = {c: close, v: volume}.toTable(6).groupBy((r) -> { a: r.c, b: r.v }, maxGroups: 4).agg((g) -> { n: g.count() })',
    'plot t.a[0], t.b[0], t.a[1], t.b[1], t.a[3], t.b[3], t.n[0], t.count',
  ].join('\n')), data, 'composite');
  for (let b = 0; b < 9; b++) {
    const exp = groupsOf(tableAt(data, 6, b), (row) => [row.c, row.v], 4);
    eqNa(col(r, 0, 0)[b], exp[0] ? exp[0].comps[0] : NaN, `a[0] barre ${b}`);
    eqNa(col(r, 0, 1)[b], exp[0] ? exp[0].comps[1] : NaN, `b[0] barre ${b}`);
    eqNa(col(r, 0, 2)[b], exp[1] ? exp[1].comps[0] : NaN, `a[1] barre ${b} (tie sur a ⇒ b départage — lexicographique)`);
    eqNa(col(r, 0, 3)[b], exp[1] ? exp[1].comps[1] : NaN, `b[1] barre ${b}`);
    eqNa(col(r, 0, 4)[b], exp[3] ? exp[3].comps[0] : NaN, `a[3] barre ${b}`);
    eqNa(col(r, 0, 5)[b], exp[3] ? exp[3].comps[1] : NaN, `b[3] barre ${b}`);
    eqNa(col(r, 0, 6)[b], exp[0] ? exp[0].rows.length : NaN, `n[0] barre ${b}`);
    assert.equal(col(r, 0, 7)[b], exp.length, `count barre ${b} (la ligne na — clé Kleene — hors de TOUT groupe)`);
  }
});

// ── §5 réducteurs ───────────────────────────────────────────────────────────

test('S5 §5 — lowest/highest (na PROPAGE), first/last (positionnels), stdev/variance : goldens', () => {
  const vals = [7, 2, 7, 2, 7, 2, 7, 2, 7];
  const vols = [13, 8, 21, 5, 34, 55, 3, 89, 1];
  const data = mkData(9, vals, { vols });
  const r = runBoth(dagOf([
    't = {c: close, v: volume}.toTable(6).groupBy((r) -> r.c, maxGroups: 2).agg((g) -> { lo: g.v.lowest(), hi: g.v.highest(), f: g.v.first(), l: g.v.last(), sd: g.v.stdev(), vr: g.v.variance() })',
    'plot t.lo[0], t.hi[0], t.f[0], t.l[0], t.sd[1], t.vr[1]',
  ].join('\n')), data, 'reducers-1');
  for (let b = 0; b < 9; b++) {
    const exp = groupsOf(tableAt(data, 6, b), (row) => row.c, 2);
    const g0 = exp[0] ? exp[0].rows.map((x) => x.v) : null;
    const g1 = exp[1] ? exp[1].rows.map((x) => x.v) : null;
    eqNa(col(r, 0, 0)[b], g0 ? refMinMax(g0, false) : NaN, `lo[0] barre ${b}`);
    eqNa(col(r, 0, 1)[b], g0 ? refMinMax(g0, true) : NaN, `hi[0] barre ${b}`);
    eqNa(col(r, 0, 2)[b], g0 ? g0[0] : NaN, `f[0] barre ${b} (1er par rang d'origine)`);
    eqNa(col(r, 0, 3)[b], g0 ? g0[g0.length - 1] : NaN, `l[0] barre ${b}`);
    if (g1) {
      assert.ok(Math.abs(col(r, 0, 4)[b] - Math.sqrt(refVar(g1))) < 1e-9, `sd[1] barre ${b}`);
      assert.ok(Math.abs(col(r, 0, 5)[b] - refVar(g1)) < 1e-9, `vr[1] barre ${b}`);
    } else {
      assert.ok(Number.isNaN(col(r, 0, 4)[b]) && Number.isNaN(col(r, 0, 5)[b]), `sd/vr[1] barre ${b} tombale`);
    }
  }
});

test('S5 §5b — na de VALEUR d\'une ligne vivante : sum/mean/lowest na ; first/last gardent la valeur', () => {
  // clé = 1 (const) ; v porte un na à la barre 4 (ligne VIVANTE, valeur manquante)
  const vals = [1, 1, 1, 1, 1, 1];
  const data = mkData(6, vals);
  data.volume[4] = NaN;
  const r = runBoth(dagOf([
    't = {c: close, v: volume}.toTable(3).groupBy((r) -> r.c, maxGroups: 1).agg((g) -> { s: g.v.sum(), m: g.v.mean(), lo: g.v.lowest(), f: g.v.first(), l: g.v.last(), n: g.count() })',
    'plot t.s[0], t.m[0], t.lo[0], t.f[0], t.l[0], t.n[0]',
  ].join('\n')), data, 'na-value');
  for (let b = 2; b < 6; b++) {
    const win = [data.volume[b - 2], data.volume[b - 1], data.volume[b]];
    const hasNa = win.some(Number.isNaN);
    eqNa(col(r, 0, 0)[b], hasNa ? NaN : refSum(win), `s barre ${b} (na de valeur PROPAGE, A8)`);
    eqNa(col(r, 0, 1)[b], hasNa ? NaN : refMean(win), `m barre ${b}`);
    eqNa(col(r, 0, 2)[b], hasNa ? NaN : Math.min(...win), `lo barre ${b}`);
    eqNa(col(r, 0, 3)[b], win[0], `f barre ${b} (POSITIONNEL — rend la valeur, même na)`);
    eqNa(col(r, 0, 4)[b], win[2], `l barre ${b}`);
    assert.equal(col(r, 0, 5)[b], 3, `n barre ${b} : count = masque pur (le na de valeur ne décompte pas)`);
  }
});

test('S5 §5b-bis — na de VALEUR parmi les M retenus : median/quantile PROPAGENT (ceinture anyNa)', () => {
  // durcissement post-seal r7 : la ceinture anyNa (median) n'était couverte par aucun test
  // commité — un na de valeur d'une ligne VIVANTE dans la colonne réduite, DANS la fenêtre
  // retenue, doit rendre na ; les slots de construction (j ≥ cnt) restent exclus (groupes
  // courts → médiane réelle).
  const data = mkData(6, [1, 1, 1, 1, 1, 1]);
  data.volume[3] = NaN; // ligne vivante, valeur manquante
  const r = runBoth(dagOf([
    't = {c: close, v: volume}.toTable(3).groupBy((r) -> r.c, maxGroups: 1).agg((g) -> { md: g.v.median(maxPerGroup: 3), q: g.v.quantile(0.25, maxPerGroup: 3) })',
    'plot t.md[0], t.q[0]',
  ].join('\n')), data, 'median-na');
  for (let b = 0; b < 6; b++) {
    const win = [];
    for (let k = Math.max(0, b - 2); k <= b; k++) win.push(data.volume[k]);
    eqNa(col(r, 0, 0)[b], refQuantile(win, 0.5, 3), `md barre ${b} — na retenu ⇒ na ; groupe court ⇒ réelle`);
    eqNa(col(r, 0, 1)[b], refQuantile(win, 0.25, 3), `q barre ${b}`);
  }
});

test('S5 §5c — median/quantile : R-7 impair/pair, q∈{0, 0.25, 1}, maxPerGroup tronque au plus BAS rang', () => {
  const vals = [1, 1, 1, 1, 1, 1, 1, 1];
  const vols = [50, 10, 40, 20, 30, 60, 5, 25];
  const data = mkData(8, vals, { vols });
  const r = runBoth(dagOf([
    't = {c: close, v: volume}.toTable(5).groupBy((r) -> r.c, maxGroups: 1).agg((g) -> { md: g.v.median(maxPerGroup: 5), q0: g.v.quantile(0, maxPerGroup: 5), q1: g.v.quantile(1, maxPerGroup: 5), qq: g.v.quantile(0.25, maxPerGroup: 5), t3: g.v.median(maxPerGroup: 3) })',
    'plot t.md[0], t.q0[0], t.q1[0], t.qq[0], t.t3[0]',
  ].join('\n')), data, 'median');
  for (let b = 0; b < 8; b++) {
    const rows = tableAt(data, 5, b).filter((x) => x.live);
    const vs = rows.map((x) => x.v);
    eqNa(col(r, 0, 0)[b], refQuantile(vs, 0.5, 5), `md barre ${b} (impair exact / pair interpolé)`);
    eqNa(col(r, 0, 1)[b], refQuantile(vs, 0, 5), `q0 barre ${b} = min`);
    eqNa(col(r, 0, 2)[b], refQuantile(vs, 1, 5), `q1 barre ${b} = max`);
    eqNa(col(r, 0, 3)[b], refQuantile(vs, 0.25, 5), `q(0.25) barre ${b}`);
    eqNa(col(r, 0, 4)[b], refQuantile(vs, 0.5, 3), `median maxPerGroup:3 barre ${b} — les 3 de plus BAS rang retenues (T4)`);
  }
});

test('S5 §5d — correl/covar : goldens population (anti-corrélation exacte -1) ; foldAgg SÉQUENTIEL', () => {
  const vals = [1, 1, 1, 1, 1, 1, 1];
  const vols = [10, 20, 15, 40, 25, 30, 12];
  const opens = vols.map((v) => 100 - v); // o = 100 − v ⇒ correl(v, o) = −1 exact
  const data = mkData(7, vals, { vols, opens });
  const r = runBoth(dagOf([
    't = {c: close, v: volume, o: open}.toTable(4).groupBy((r) -> r.c, maxGroups: 1).agg((g) -> { cv: g.v.covar(g.o), cr: g.v.correl(g.o), fd: g.v.foldAgg(0, (acc, x) -> acc * 2 + x) })',
    'plot t.cv[0], t.cr[0], t.fd[0]',
  ].join('\n')), data, 'correl');
  for (let b = 3; b < 7; b++) {
    const rows = tableAt(data, 4, b).filter((x) => x.live);
    const xs = rows.map((x) => x.v), ys = rows.map((x) => x.o);
    assert.ok(Math.abs(col(r, 0, 0)[b] - refCov(xs, ys)) < 1e-9, `covar barre ${b}`);
    assert.ok(Math.abs(col(r, 0, 1)[b] - refCorrel(xs, ys)) < 1e-9, `correl barre ${b} (≈ −1)`);
    const fd = xs.reduce((acc, x) => acc * 2 + x, 0); // NON-associatif : l'ordre du rang prouvé
    assert.equal(col(r, 0, 2)[b], fd, `foldAgg barre ${b} — left-fold séquentiel épinglé`);
  }
});

test('S5 §5e — -0 épinglé : la chaîne gatée somme depuis +0 (0 + (-0) = +0) ; lowest garde le 1er ex æquo', () => {
  const data = mkData(4, [1, 1, 1, 1], { vols: [-0, 0, -0, 0] });
  const r = runBoth(dagOf([
    't = {c: close, v: volume}.toTable(2).groupBy((r) -> r.c, maxGroups: 1).agg((g) -> { s: g.v.sum(), lo: g.v.lowest() })',
    'plot t.s[0], t.lo[0]',
  ].join('\n')), data, 'minus-zero');
  for (let b = 1; b < 4; b++) {
    assert.equal(u64(col(r, 0, 0))[b], 0n, `sum barre ${b} = +0 (bits) — la chaîne part de 0`);
    // fenêtre [v[b−1], v[b]] : lowest = le PREMIER par rang sur ex æquo IEEE (−0 == 0)
    const first = Object.is(data.volume[b - 1], -0);
    assert.equal(u64(col(r, 0, 1))[b], first ? u64(new Float64Array([-0]))[0] : 0n, `lowest barre ${b} — bits épinglés du 1er membre`);
  }
});

test('S5 §5f — tags de covar : ×-ÉLARGISSEMENT par-composante (§3.5) — jamais [ErrDim], ⊤ hérité jamais rétréci', () => {
  // assertions EXACTES sur la fiche de kind (inf.summary) — durcies revue r3 (le motif
  // « avant la 1re virgule » inspectait la BASE en prétendant lire la quote)
  const kindOf = (src) => {
    const { inf, errs } = compile(src);
    assert.deepEqual(errs, [], `infer : ${src}`);
    const line = inf.summary.find((s) => s.startsWith('g: '));
    assert.ok(line, 'summary de g');
    return line;
  };
  const prog = (x, y) => [
    `t = {x: ${x}, y: ${y}}.toTable(3)`,
    'g = t.groupBy((r) -> 1, maxGroups: 1).agg((q) -> { cv: q.x.covar(q.y) })',
    'plot g.count',
  ].join('\n');
  const expect = (line, cvKind, what) =>
    assert.ok(line.includes(`cv: vec(${cvKind}, 1)`), `${what} : cv = ${cvKind} attendu — reçu « ${line} »`);
  // (A) cross-actif MONO-devise (le cas NOMMÉ du spec) : P²[⊤base,USD] — mulClass nu rejetait [r2 M1]
  expect(kindOf(prog('series("BTC-USD").close', 'series("ETH-USD").close')), 'dim[P^2][⊤base,USD]', 'cross-base');
  // (B) même-base, CROSS-quote : base préservée, quote ⊤ — P²[BTC,⊤quote]
  expect(kindOf(prog('series("BTC-USD").close', 'series("BTC-EUR").close')), 'dim[P^2][BTC,⊤quote]', 'cross-quote');
  // (E) CROSS-DEVISE plein (base ET quote ≠) : P²[⊤base,⊤quote] ÉPINGLÉ §3.5/§5.3 — le
  //     collapse « plus rien à porter » de tagDimResult effaçait le top fraîchement joint
  //     en dim[P²] NU = point primaire-implicite, fail-open A9 [revue r3 m1]
  expect(kindOf(prog('series("BTC-USD").close', 'series("ETH-EUR").close')), 'dim[P^2][⊤base,⊤quote]', 'cross-devise plein');
  // (F) ⊤base HÉRITÉ (join de branches) × concret : reste ⊤base — JAMAIS rétréci vers BTC
  expect(kindOf([
    'm = close > 0 ? series("BTC-USD").close : series("ETH-USD").close',
    't = {x: m, y: series("BTC-USD").close}.toTable(3)',
    'g = t.groupBy((r) -> 1, maxGroups: 1).agg((q) -> { cv: q.x.covar(q.y) })',
    'plot g.count',
  ].join('\n')), 'dim[P^2][⊤base,USD]', '⊤ hérité');
  // (C) même-actif price×volume : quote USD vs quote ABSENTE du volume → ⊤quote PORTÉ
  // (union merge R14-Z2 : les sentinelles PARTIELLES restent — le collapse qui rendait « pv
  // nu » était le fail-open que la loi S5 « ⊤ jamais rétréci » combattait ; plus fidèle)
  expect(kindOf(prog('series("BTC-USD").close', 'series("BTC-USD").volume')), 'pv[⊤quote]', 'même-actif pv');
  // (D) mono-actif primaire (non taggé) : chemin d'avant INTACT
  expect(kindOf(prog('close', 'volume')), 'pv', 'mono-actif');
  // (G) variance ≡ covar(x, x) — MÊME régime de tags (revue r4 M1 : variance re-laundrait
  //     un ⊤⊤ hérité en dim[P²] NU = primaire-implicite, fail-open, quand covar(x,x)/stdev/
  //     sum le préservent) : ⊤⊤ hérité / concret / primaire nu
  const varProg = (x) => [
    `m = close > 0 ? series("BTC-USD").close : series("ETH-EUR").close`,
    `t = {x: ${x}, c: close}.toTable(3)`,
    'g = t.groupBy((r) -> 1, maxGroups: 1).agg((q) -> { v: q.x.variance() })',
    'plot g.count',
  ].join('\n');
  assert.ok(kindOf(varProg('m')).includes('v: vec(dim[P^2][⊤base,⊤quote], 1)'), `variance(⊤⊤) hérite ⊤⊤ — reçu « ${kindOf(varProg('m'))} »`);
  assert.ok(kindOf(varProg('series("BTC-USD").close')).includes('v: vec(dim[P^2][BTC,USD], 1)'), 'variance(concret) préservé');
  assert.ok(kindOf(varProg('close')).includes('v: vec(dim[P^2], 1)'), 'variance(primaire) nu');
});

// ── §6 sortes de clé + composition ──────────────────────────────────────────

test('S5 §6 — clé signal (r.c > seuil) et clé dir (colonne superTrend.dir) : ordres énumérés', () => {
  const vals = [2, 8, 5, 2, 8, 5, 2, 8, 3, 9, 4, 7];
  const data = mkData(12, vals);
  const r = runBoth(dagOf([
    's = {c: close}.toTable(6).groupBy((r) -> r.c > 4, maxGroups: 2).agg((g) -> { n: g.count() })',
    'st = superTrend(3, 2).dir',
    'd = {x: st}.toTable(4).groupBy((r) -> r.x, maxGroups: 3).agg((g) -> { n: g.count() })',
    // dir n'est pas traçable — observé via == (cmp dir↔lit légal, R25-Z6) : ±1, na préservé
    'plot s.key[0], s.key[1], s.n[0], (st == 1 ? 1 : -1), (d.key[0] == 1 ? 1 : (d.key[0] == -1 ? -1 : na)), d.n[0], d.count',
  ].join('\n')), data, 'key-kinds');
  for (let b = 5; b < 12; b++) {
    const rows = tableAt(data, 6, b);
    const es = groupsOf(rows, (row) => (row.c > 4 ? 1 : 0), 2);
    assert.equal(col(r, 0, 0)[b], es[0].comps[0], `signal key[0] barre ${b} (0 < 1)`);
    assert.equal(col(r, 0, 1)[b], es[1].comps[0], `signal key[1] barre ${b}`);
    assert.equal(col(r, 0, 2)[b], es[0].rows.length, `signal n[0] barre ${b}`);
    // clé dir : la fenêtre du dir PLOTTÉ (col 3) est la référence — kind dir, valeurs ±1
    const dirWin = [];
    for (let k = 0; k < 4; k++) {
      const src = b - (3 - k);
      dirWin.push({ x: src >= 0 ? col(r, 0, 3)[src] : NaN, live: src >= 0 ? 1 : 0, slot: k });
    }
    const ed = groupsOf(dirWin, (row) => row.x, 3);
    eqNa(col(r, 0, 4)[b], ed[0] ? ed[0].comps[0] : NaN, `dir key[0] barre ${b} (−1 < +1, ordre de valeur)`);
    eqNa(col(r, 0, 5)[b], ed[0] ? ed[0].rows.length : NaN, `dir n[0] barre ${b}`);
    assert.equal(col(r, 0, 6)[b], ed.length, `dir count barre ${b}`);
  }
});

test('S5 §6b — clés ±∞ RÉELLES : −∞ = plus petit groupe, +∞ groupe APRÈS les finies — jamais confondues avec na', () => {
  const vals = [3, Infinity, -Infinity, 3, Infinity, -Infinity, 3, 7];
  const data = mkData(8, vals, { naAt: [4] });
  const r = runBoth(dagOf([
    't = {c: close}.toTable(5).groupBy((r) -> r.c, maxGroups: 4).agg((g) -> { n: g.count() })',
    'plot t.key[0], t.key[1], t.key[2], t.key[3], t.n[0], t.n[2], t.count',
  ].join('\n')), data, 'inf-key');
  for (let b = 0; b < 8; b++) {
    const exp = groupsOf(tableAt(data, 5, b), (row) => row.c, 4);
    eqNa(col(r, 0, 0)[b], exp[0] ? exp[0].comps[0] : NaN, `key[0] barre ${b} (−∞ = la plus PETITE clé)`);
    eqNa(col(r, 0, 1)[b], exp[1] ? exp[1].comps[0] : NaN, `key[1] barre ${b}`);
    eqNa(col(r, 0, 2)[b], exp[2] ? exp[2].comps[0] : NaN, `key[2] barre ${b} (+∞ après les finies)`);
    eqNa(col(r, 0, 3)[b], exp[3] ? exp[3].comps[0] : NaN, `key[3] barre ${b}`);
    eqNa(col(r, 0, 4)[b], exp[0] ? exp[0].rows.length : NaN, `n[0] barre ${b} (−∞ compté)`);
    eqNa(col(r, 0, 5)[b], exp[2] ? exp[2].rows.length : NaN, `n[2] barre ${b} (le na EXCLU, l'∞ compté)`);
    assert.equal(col(r, 0, 6)[b], exp.length, `count barre ${b}`);
  }
});

test('S5 §6c — composition aval : le résultat d\'agg est une TABLE (where/sortBy la consomment)', () => {
  const vals = [5, 2, 5, 8, 2, 5, 9, 2, 8, 5];
  const data = mkData(10, vals);
  const r = runBoth(dagOf([
    'g = {c: close}.toTable(6).groupBy((r) -> r.c, maxGroups: 4).agg((x) -> { n: x.count() })',
    'w = g.where(g.n > 1)',
    's = g.sortBy((r) -> r.n, -1)',
    'plot w.count, s.n[0], s.key[0]',
  ].join('\n')), data, 'compose');
  for (let b = 0; b < 10; b++) {
    const exp = groupsOf(tableAt(data, 6, b), (row) => row.c, 4);
    assert.equal(col(r, 0, 0)[b], exp.filter((gexp) => gexp.rows.length > 1).length, `w.count barre ${b}`);
    if (exp.length > 0) {
      // tri desc STABLE par n : le plus gros groupe, ties par ordre de clé (slot du groupe)
      const best = [...exp].map((gexp, i) => ({ n: gexp.rows.length, k: gexp.comps[0], i }))
        .sort((a, b2) => (b2.n - a.n) || (a.i - b2.i))[0];
      assert.equal(col(r, 0, 1)[b], best.n, `s.n[0] barre ${b}`);
      assert.equal(col(r, 0, 2)[b], best.k, `s.key[0] barre ${b}`);
    } else {
      assert.ok(Number.isNaN(col(r, 0, 1)[b]), `s.n[0] barre ${b} tombale`);
    }
  }
});

// ── §7 erreurs (infer) ──────────────────────────────────────────────────────

test('S5 §7 — admission de clé : décimale, string, record imbriqué, vec, variant, ⊥, clock', () => {
  const T = 't = {c: close}.toTable(3)';
  assert.match(errsOf(`${T}\ng = t.groupBy((r) -> 1.50d, maxGroups: 2).agg((x) -> { n: x.count() })\nplot g.count`), /décimale|toFloat/);
  assert.match(errsOf(`${T}\ng = t.groupBy((r) -> "x", maxGroups: 2).agg((x) -> { n: x.count() })\nplot g.count`), /string/);
  assert.match(errsOf(`${T}\ng = t.groupBy((r) -> { a: { b: r.c } }, maxGroups: 2).agg((x) -> { n: x.count() })\nplot g.count`), /IMBRIQUÉE|plat/i);
  assert.match(errsOf(`${T}\ng = t.groupBy((r) -> window(close, 2), maxGroups: 2).agg((x) -> { n: x.count() })\nplot g.count`), /composite|vec|IMBRIQUÉE/i);
  assert.match(errsOf(`variant Side { Buy | Sell }\n${T}\ng = t.groupBy((r) -> Side.Buy, maxGroups: 2).agg((x) -> { n: x.count() })\nplot g.count`), /variant/);
  assert.match(errsOf(`${T}\ng = t.groupBy((r) -> na, maxGroups: 2).agg((x) -> { n: x.count() })\nplot g.count`), /na|⊥|Kleene/);
  assert.match(errsOf(`${T}\ng = t.groupBy((r) -> { live: r.c }, maxGroups: 2).agg((x) -> { n: x.count() })\nplot g.count`), /réservé|live/);
});

test('S5 §7b — réducteurs : ensemble clos, catégorielles, arités, Q5 maxPerGroup, q hors [0,1]', () => {
  const T = 't = {c: close, v: volume}.toTable(3)';
  assert.match(errsOf(`${T}\ng = t.groupBy((r) -> r.c, maxGroups: 2).agg((x) -> { z: x.v.zorp() })\nplot g.count`), /inconnu|clos/);
  assert.match(errsOf(`${T}\ng = t.groupBy((r) -> r.c, maxGroups: 2).agg((x) -> { z: x.v.sum() + 1 })\nplot g.count`), /réducteur|record/);
  assert.match(errsOf(`${T}\ng = t.groupBy((r) -> r.c, maxGroups: 2).agg((x) -> { z: x.count(1) })\nplot g.count`), /argument/);
  assert.match(errsOf(`${T}\ng = t.groupBy((r) -> r.c, maxGroups: 2).agg((x) -> { z: x.v.median() })\nplot g.count`), /ErrState.*borne par-groupe|maxPerGroup/);
  assert.match(errsOf(`${T}\ng = t.groupBy((r) -> r.c, maxGroups: 2).agg((x) -> { z: x.v.quantile(1.5, maxPerGroup: 3) })\nplot g.count`), /\[0, 1\]|q =/);
  assert.match(errsOf(`${T}\ng = t.groupBy((r) -> r.c, maxGroups: 2).agg((x) -> { z: x.v.median(maxPerGroup: volume) })\nplot g.count`), /littéral|const/);
  assert.match(errsOf(`${T}\ng = t.groupBy((r) -> r.c, maxGroups: 2).agg((x) -> { z: x.w.sum() })\nplot g.count`), /absent du schéma/);
  assert.match(errsOf(`${T}\ng = t.groupBy((r) -> r.c, maxGroups: 2).agg((x) -> { z: x.v.correl(volume) })\nplot g.count`), /seconde colonne/);
  // catégorielle : signal en sum → rejet ; en first/lowest → admis (§3.5 tags)
  const T2 = 't0 = {c: close}.toTable(3)\nt = t0.derive(s: t0.c > 4)';
  assert.match(errsOf(`${T2}\ng = t.groupBy((r) -> r.c, maxGroups: 2).agg((x) -> { z: x.s.sum() })\nplot g.count`), /CATÉGORIELLE/);
  const ok = compile(`${T2}\ng = t.groupBy((r) -> r.c, maxGroups: 2).agg((x) -> { z: x.s.first(), lo: x.s.lowest() })\nplot g.count`);
  assert.deepEqual(ok.errs, [], 'first/lowest sur signal admis (ordre [CmpOrd] du signal)');
});

test('S5 §7c — plomberie : groupBy seul, agg orphelin, arités, collisions d\'étiquettes, foldAgg seed', () => {
  const T = 't = {c: close, v: volume}.toTable(3)';
  assert.match(errsOf(`${T}\nb = t.groupBy((r) -> r.c, maxGroups: 2)\nplot 1`), /ENCHAÎNÉ|enchaîné/);
  assert.match(errsOf(`${T}\nz = t.agg((g) -> { n: g.count() })\nplot 1`), /DIRECT de groupBy/);
  assert.match(errsOf(`${T}\nz = t.groupBy((r) -> r.c).agg((g) -> { n: g.count() })\nplot 1`), /maxGroups/);
  assert.match(errsOf(`${T}\nz = t.groupBy((r) -> r.c, maxBins: 2).agg((g) -> { n: g.count() })\nplot 1`), /étiquette|maxGroups/);
  assert.match(errsOf(`${T}\nz = t.groupBy((r) -> r.c, maxGroups: 0).agg((g) -> { n: g.count() })\nplot 1`), /entier 1 ≤/);
  assert.match(errsOf(`${T}\nz = t.groupBy((r) -> r.c, maxGroups: 2).agg((g) -> { key: g.count() })\nplot 1`), /dupliquée|key/);
  assert.match(errsOf(`${T}\nz = t.groupBy((r) -> r.c, maxGroups: 2).agg((g) -> { live: g.count() })\nplot 1`), /réservé/);
  assert.match(errsOf(`${T}\nz = t.groupBy((r) -> r.c, maxGroups: 2).agg((g) -> { n: g.count(), n: g.v.sum() })\nplot 1`), /dupliquée/);
  assert.match(errsOf(`${T}\nz = t.groupBy((r) -> r.c, maxGroups: 2).agg((g) -> g.count())\nplot 1`), /record LITTÉRAL/);
  assert.match(errsOf(`${T}\nz = t.groupBy((r) -> r.c, maxGroups: 2).agg((g) -> { f: g.v.foldAgg({ a: 1 }, (acc, x) -> acc) })\nplot 1`), /ErrState.*seed|scalaire/);
});

test('S5 §7d — defs homonymes : un def groupBy/agg utilisateur garde la main (jamais un hijack)', () => {
  const T = 't = {c: close}.toTable(3)';
  // def groupBy : le verbe s'efface — l'appel est jugé contre les PARAMÈTRES DU DEF.
  // (D14 def-arity, campagne flux-def-arity : l'étiquette `maxGroups:` du BUILTIN n'existe
  // pas sur le def ⇒ l'erreur DIRECTE du def — qui LISTE ses paramètres, la preuve du
  // non-hijack — remplace l'ancienne paire indirecte « argument manquant g » + erreur
  // d'enchaînement aval, qui reposait sur l'AVALEMENT silencieux du label inconnu.)
  assert.match(
    errsOf(`def groupBy(x, k, g) = 42\n${T}\nz = t.groupBy((r) -> r.c, maxGroups: 2).agg((q) -> { n: q.count() })\nplot 1`),
    /étiquette inconnue « maxGroups » de groupBy \(paramètres : x, k, g\)/,
  );
  // le même def appelé CONFORMÉMENT à sa signature (sans lambda — second-class, un def
  // n'en reçoit jamais) : le def s'applique — le verbe builtin n'a jamais la main (le
  // cœur du témoin, désormais épinglé aussi par la voie POSITIVE)
  assert.deepEqual(compile(`def groupBy(x, k, g) = 42\n${T}\nplot t.groupBy(1, 2) + 1`).errs, [], 'def groupBy conforme (UFCS, receveur = x) = zéro diagnostic');
  // def agg : le def gagne le dispatch — son CORPS voit l'argument groupBy (⇒ l'erreur d'enchaînement)
  assert.match(
    errsOf(`def agg(x, f) = 7\n${T}\nz = agg(t.groupBy((r) -> r.c, maxGroups: 2), 1)\nplot z`),
    /ENCHAÎNÉ|enchaîné/,
  );
});

// ── §8 lowering (caps + budget) ─────────────────────────────────────────────

test('S5 §8 — caps : table > 32 lignes, maxPerGroup > 32 ; budget MAX_NODES = [ErrTotal] PROPRE', () => {
  assert.match(
    unsupOf(`t = {c: close}.toTable(${VEC_SORT_MAX + 1}).groupBy((r) -> r.c, maxGroups: 2).agg((g) -> { n: g.count() })\nplot t.count`),
    /réseau de tri DÉPLIÉ/,
  );
  assert.match(
    unsupOf(`t = {c: close}.toTable(4).groupBy((r) -> r.c, maxGroups: 2).agg((g) -> { m: g.c.median(maxPerGroup: ${VEC_SORT_MAX + 1}) })\nplot t.count`),
    /maxPerGroup ≤/,
  );
  // budget : 32 lignes × clé composite × 24 groupes × médianes — dépasse MAX_NODES ⇒ [ErrTotal]
  const { prog, inf, errs } = compile('t = {c: close, o: open}.toTable(32).groupBy((r) -> { a: r.c, b: r.o }, maxGroups: 24).agg((g) -> { m1: g.c.median(maxPerGroup: 24), m2: g.o.median(maxPerGroup: 24), f: g.c.foldAgg(0, (acc, x) -> acc * 2 + x) })\nplot t.count');
  assert.deepEqual(errs, [], 'infer passe (le budget est un fait du LOWERING)');
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag, null, 'dag null (budget)');
  const all = res.diagnostics.map((d) => `${d.code} ${d.message}`).join(' | ');
  assert.match(all, /ErrTotal/, `ErrTotal attendu : ${all.slice(0, 200)}`);
});

// ── §9 @clock ───────────────────────────────────────────────────────────────

test('S5 §9 — @clock : groupBy/agg sur récepteur LIÉ ≡ inline (loi sampled à la déstructuration)', () => {
  const data = mkData(22);
  const r = runBoth(dagOf([
    'r = {c: close}',
    'plot (r.toTable(3).groupBy((x) -> x.c, maxGroups: 2).agg((g) -> { s: g.c.sum() })).s[0] @ "5m", ({c: close}.toTable(3).groupBy((x) -> x.c, maxGroups: 2).agg((g) -> { s: g.c.sum() })).s[0] @ "5m"',
  ].join('\n')), data, '@group');
  for (let i = 0; i < 22; i++) {
    assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `lié ≡ inline (barre ${i})`);
  }
});

// ── §10 defs ────────────────────────────────────────────────────────────────

test('S5 §10 — def multi-instancié : groupBy dans un corps de def, deux tables de FORMES ≠', () => {
  const vals = [5, 2, 5, 8, 2, 5];
  const data = mkData(6, vals);
  const r = runBoth(dagOf([
    'def top1(t) = t.groupBy((r) -> r.c, maxGroups: 2).agg((g) -> { n: g.count() })',
    'a = top1({c: close}.toTable(4))',
    'b = top1({c: close, v: volume}.toTable(3))',
    'plot a.key[0], a.n[0], b.key[0], b.n[0]',
  ].join('\n')), data, 'defs');
  for (let b = 0; b < 6; b++) {
    const ea = groupsOf(tableAt(data, 4, b), (row) => row.c, 2);
    const eb = groupsOf(tableAt(data, 3, b), (row) => row.c, 2);
    eqNa(col(r, 0, 0)[b], ea[0] ? ea[0].comps[0] : NaN, `a.key[0] barre ${b}`);
    eqNa(col(r, 0, 1)[b], ea[0] ? ea[0].rows.length : NaN, `a.n[0] barre ${b}`);
    eqNa(col(r, 0, 2)[b], eb[0] ? eb[0].comps[0] : NaN, `b.key[0] barre ${b} (instanciation propre — jamais l'ann périmée)`);
    eqNa(col(r, 0, 3)[b], eb[0] ? eb[0].rows.length : NaN, `b.n[0] barre ${b}`);
  }
});

// ── §11 gate I7 ─────────────────────────────────────────────────────────────

test('S5 §11 — gate I7 : les programmes §3.5 compilent en WASM ; budget sain sur le cas type', () => {
  const data = mkData(12, [5, 2, 5, 8, 2, 5, 9, 2, 8, 5, 2, 8], { naAt: [6] });
  for (const src of [
    't = {c: close, v: volume}.toTable(5).groupBy((r) -> r.c, maxGroups: 3).agg((g) -> { n: g.count(), s: g.v.sum() })\nplot t.key[0], t.n[0], t.s[2], t.count',
    't = {c: close, v: volume}.toTable(4).groupBy((r) -> { a: r.c > 4, b: r.v > 1010 }, maxGroups: 4).agg((g) -> { m: g.v.mean() })\nplot t.a[0], t.b[0], t.m[0]',
    't = {c: close, v: volume}.toTable(4).where(close > 3).groupBy((r) -> r.c, maxGroups: 2).agg((g) -> { md: g.v.median(maxPerGroup: 4) })\nplot t.md[0], t.count',
  ]) {
    const dag = dagOf(src);
    runBoth(dag, data, src.split('\n').pop());
    const w = compileDagWasm(dag);
    assert.ok(w.ok, `gate I7 : ${src.split('\n').pop()} — ${w.ok ? '' : w.error}`);
    assert.equal(w.optDiag, undefined, 'optimiseur non écarté');
  }
  const d = dagOf('t = {c: close}.toTable(8).groupBy((r) -> r.c, maxGroups: 3).agg((g) -> { n: g.count(), s: g.c.sum() })\nplot t.key[0], t.n[0], t.s[0], t.count');
  assert.ok(d.nodes.length < MAX_NODES, `groupBy 8×3 : ${d.nodes.length} nœuds < ${MAX_NODES}`);
});

// ── §12 métamorphique ───────────────────────────────────────────────────────

test('S5 §12 — conservation : Σ n[g] = count(table) et Σ s[g] = somme de la colonne vivante', () => {
  const vals = [5, 2, 5, 8, 2, 5, 9, 2, 8, 5, 2, 8, 3, 9];
  const data = mkData(14, vals);
  const r = runBoth(dagOf([
    't0 = {c: close, v: volume}.toTable(6)',
    'g = t0.groupBy((r) -> r.c, maxGroups: 6).agg((x) -> { n: x.count(), s: x.v.sum() })',
    'plot g.n[0] ?? 0, g.n[1] ?? 0, g.n[2] ?? 0, g.n[3] ?? 0, g.n[4] ?? 0, g.n[5] ?? 0, t0.count',
    'plot g.s[0] ?? 0, g.s[1] ?? 0, g.s[2] ?? 0, g.s[3] ?? 0, g.s[4] ?? 0, g.s[5] ?? 0',
  ].join('\n')), data, 'metamorphic');
  for (let b = 0; b < 14; b++) {
    let n = 0, s = 0;
    for (let i = 0; i < 6; i++) { n += col(r, 0, i)[b]; s += col(r, 1, i)[b]; }
    assert.equal(n, col(r, 0, 6)[b], `Σ n barre ${b} = count de la table (G ≥ clés distinctes)`);
    const rows = tableAt(data, 6, b).filter((x) => x.live);
    assert.equal(s, refSum(rows.map((x) => x.v)), `Σ s barre ${b} = somme colonne vivante`);
  }
});
