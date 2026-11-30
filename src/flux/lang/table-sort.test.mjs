// src/flux/lang/table-sort.test.mjs — pilier CALCUL S4 : tri/rang/top + argsort/gather
// (DESIGN-flux-compute §3.4 ; campagne flux-compute-impl).
//
// Réalisation A1 : UN argsort (lanes (clé, slot) préparées comme vecStd — na en QUEUE
// STRICTE via slot décalé r+n, stable (clé, slot)) + le GATHER des lignes ENTIÈRES par la
// permutation DÉ-DÉCALÉE (les valeurs/live d'une ligne à clé na VOYAGENT ; prédicats
// partagés par colonnes+live, CSE). rankBy = rang MOYEN pairwise O(N²). top = sélection
// partielle (vecTopKNetwork) + remplissage TOMBALES sous k.
//   §1 sortBy : goldens JS (asc/desc/stabilité/tombales), live/count rident, schéma intact
//   §2 rankBy : rangs moyens (ex æquo), clé na → na
//   §3 top : k plus grandes, padding tombales, k>N, count re-compté
//   §4 argsort/gather : permutation JS, gather∘argsort ≡ vec.sortBy (métamorphique)
//   §5 erreurs : clé non-ordonnée (dir), dir invalide, k non-const, cap réseau >32, defs
//   §6 @clock lié ≡ inline ; §7 gate I7 wasm ; budget
// Run : node --test --experimental-strip-types src/flux/lang/table-sort.test.mjs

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

// ── harnais (patron table.test.mjs) ─────────────────────────────────────────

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
/** données à VALEURS PILOTÉES (close = vals[i]) — ex æquo et na constructibles. */
function mkData(n, vals = null, { naAt = [] } = {}) {
  const time = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n),
    low = new Float64Array(n), close = new Float64Array(n), volume = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    time[i] = 1700000100 + i * 60;
    const v = vals ? vals[i] : 100 + ((i * 37) % 23) - ((i * 11) % 7);
    close[i] = naAt.includes(i) ? NaN : v;
    open[i] = v - 1; high[i] = v + 2; low[i] = v - 3;
    volume[i] = 1000 + ((i * 13) % 29);
  }
  return { time, open, high, low, close, volume };
}
const col = (r, s, c) => r.sinks[s].columns[c];

/** golden JS : la table {c: close, o: open}[n] à la barre b — slots chronologiques,
 * tombale si slot non rempli ; clé na (Kleene) si une valeur lue est na. */
function tableAt(data, n, b) {
  const rows = [];
  for (let k = 0; k < n; k++) {
    const src = b - (n - 1 - k);
    const liveB = src >= 0;
    rows.push({
      c: liveB ? data.close[src] : NaN,
      o: liveB ? data.open[src] : NaN,
      live: liveB ? 1 : 0,
      slot: k,
    });
  }
  return rows;
}
/** l'ordre épinglé : (clé na → (+∞, slot+n)), sinon (clé, slot) ; asc lexicographique. */
function pinnedOrder(rows, keyOf, desc) {
  const n = rows.length;
  return rows.map((r) => {
    const kRaw = keyOf(r);
    const k = desc ? -kRaw : kRaw;
    return Number.isNaN(k) ? { key: Infinity, slot: r.slot + n, r } : { key: k, slot: r.slot, r };
  }).sort((a, b2) => (a.key - b2.key) || (a.slot - b2.slot)).map((x) => x.r);
}

// ── §1 sortBy ───────────────────────────────────────────────────────────────

test('S4 §1 — sortBy asc : goldens JS par barre (valeurs, live, count) ; tombales et clés na en QUEUE', () => {
  const vals = [7, 3, 9, 3, 5, 1, 8, 3, 9, 2];
  const data = mkData(10, vals, { naAt: [6] });
  const r = runBoth(dagOf([
    't = {c: close, o: open}.toTable(4).sortBy((r) -> r.c)',
    'plot t.c[0], t.c[1], t.c[2], t.c[3], t.o[0], t.count',
  ].join('\n')), data, 'sortBy-asc');
  for (let b = 0; b < 10; b++) {
    const exp = pinnedOrder(tableAt(data, 4, b), (row) => row.c, false);
    for (let p = 0; p < 4; p++) {
      const got = col(r, 0, p)[b], want = exp[p].c;
      if (Number.isNaN(want)) assert.ok(Number.isNaN(got), `c[${p}] barre ${b} na`);
      else assert.equal(got, want, `c[${p}] barre ${b}`);
    }
    const wantO = exp[0].o;
    if (Number.isNaN(wantO)) assert.ok(Number.isNaN(col(r, 0, 4)[b]), `o[0] barre ${b} na (la ligne VOYAGE)`);
    else assert.equal(col(r, 0, 4)[b], wantO, `o[0] barre ${b} — la colonne o suit la permutation de c`);
    assert.equal(col(r, 0, 5)[b], Math.min(b + 1, 4), `count barre ${b} PRÉSERVÉ (cap N, §3.4)`);
  }
});

test('S4 §1b — dir=-1 : décroissant STABLE ; clé CONSTANTE ⇒ ordre d’origine (les deux sens)', () => {
  const vals = [4, 9, 2, 9, 6, 1, 9, 5];
  const data = mkData(8, vals);
  const r = runBoth(dagOf([
    'd = {c: close}.toTable(4).sortBy((r) -> r.c, -1)',
    'k = {c: close}.toTable(4).sortBy((r) -> 1)',
    'k2 = {c: close}.toTable(4).sortBy((r) -> 1, -1)',
    'plot d.c[0], d.c[3], k.c[0], k2.c[0], k.c[3], k2.c[3]',
  ].join('\n')), data, 'sortBy-desc');
  for (let b = 3; b < 8; b++) {
    const exp = pinnedOrder(tableAt(data, 4, b), (row) => row.c, true);
    assert.equal(col(r, 0, 0)[b], exp[0].c, `desc c[0] barre ${b} (le plus GRAND)`);
    assert.equal(col(r, 0, 1)[b], exp[3].c, `desc c[3] barre ${b}`);
    // clé constante : STABILITÉ = ordre d'origine, asc ET desc (ties par slot)
    assert.equal(col(r, 0, 2)[b], data.close[b - 3], 'clé const asc : slot 0 = plus ancien');
    assert.equal(col(r, 0, 3)[b], data.close[b - 3], 'clé const desc : MÊME ordre (stable)');
    assert.equal(u64(col(r, 0, 2))[b], u64(col(r, 0, 4) === undefined ? col(r, 0, 2) : col(r, 0, 2))[b], 'sanity');
    assert.equal(col(r, 0, 4)[b], col(r, 0, 5)[b], 'ties : asc ≡ desc sur toute la table');
  }
});

test('S4 §1c — clé COMPOSÉE de colonnes ((r) -> r.c - r.o) : level ordonné, goldens', () => {
  const data = mkData(8);
  const r = runBoth(dagOf('t = {c: close, o: open}.toTable(3).sortBy((r) -> r.c - r.o)\nplot t.c[0], t.count'), data, 'key-expr');
  for (let b = 2; b < 8; b++) {
    const exp = pinnedOrder(tableAt(data, 3, b), (row) => row.c - row.o, false);
    assert.equal(col(r, 0, 0)[b], exp[0].c, `barre ${b}`);
    assert.equal(col(r, 0, 1)[b], 3, 'count');
  }
});

// ── §2 rankBy ───────────────────────────────────────────────────────────────

test('S4 §2 — rankBy : rangs MOYENS 1-basés (ex æquo), clé na → rang na, tombale → na', () => {
  const vals = [5, 3, 5, 8, 3, 5, 7, 5];
  const data = mkData(8, vals, { naAt: [4] });
  const r = runBoth(dagOf('rk = {c: close}.toTable(4).rankBy((r) -> r.c)\nplot rk[0], rk[1], rk[2], rk[3]'), data, 'rankBy');
  for (let b = 0; b < 8; b++) {
    const rows = tableAt(data, 4, b);
    for (let p = 0; p < 4; p++) {
      const ki = rows[p].c;
      const got = col(r, 0, p)[b];
      if (Number.isNaN(ki)) { assert.ok(Number.isNaN(got), `rang na (slot ${p} barre ${b})`); continue; }
      const less = rows.filter((x) => !Number.isNaN(x.c) && x.c < ki).length;
      const eq = rows.filter((x) => !Number.isNaN(x.c) && x.c === ki).length;
      assert.equal(got, less + (eq + 1) / 2, `rang moyen slot ${p} barre ${b}`);
    }
  }
});

// ── §3 top ──────────────────────────────────────────────────────────────────

test('S4 §3 — top(k) : les k plus GRANDES (desc stable), padding TOMBALES sous k, count re-compté', () => {
  const vals = [4, 9, 2, 9, 6, 1, 8, 5];
  const data = mkData(8, vals);
  const r = runBoth(dagOf([
    't = {c: close, o: open}.toTable(4).top(2, (r) -> r.c)',
    'p = {c: close}.toTable(4).top(6, (r) -> r.c)',
    'plot t.c[0], t.c[1], t.count, t.live[0], p.count, p.live[5], p.c[5]',
  ].join('\n')), data, 'top');
  for (let b = 0; b < 8; b++) {
    const exp = pinnedOrder(tableAt(data, 4, b), (row) => row.c, true);
    const liveN = Math.min(b + 1, 4);
    assert.equal(col(r, 0, 0)[b], exp[0].c, `top c[0] barre ${b}`);
    if (liveN >= 2) assert.equal(col(r, 0, 1)[b], exp[1].c, `top c[1] barre ${b}`);
    else assert.ok(Number.isNaN(col(r, 0, 1)[b]), `top c[1] barre ${b} : tombale (1 seul vivant)`);
    assert.equal(col(r, 0, 2)[b], Math.min(liveN, 2), `top count barre ${b} = min(vivants, k)`);
    assert.equal(col(r, 0, 3)[b], 1, 'top live[0] : le meilleur est vivant');
    // k=6 > N=4 : cap 6, padding tombales au-delà des lignes gatherées
    assert.equal(col(r, 0, 4)[b], Math.min(liveN, 6), `p.count barre ${b}`);
    assert.equal(col(r, 0, 5)[b], 0, 'p.live[5] : slot de padding = tombale');
    assert.ok(Number.isNaN(col(r, 0, 6)[b]), 'p.c[5] : colonne de padding = na');
  }
});

// ── §4 argsort / gather ─────────────────────────────────────────────────────

test('S4 §4 — argsort : la PERMUTATION de l’ordre épinglé (slots d’origine, na en queue) ; gather∘argsort ≡ vec.sortBy', () => {
  const vals = [7, 3, 9, 3, 5, 1, 8, 3];
  const data = mkData(8, vals, { naAt: [5] });
  const r = runBoth(dagOf([
    'w = window(close, 4)',
    'a = argsort(w)',
    'g = gather(w, a)',
    's = vec.sortBy(w, (x) -> x)',
    'plot a[0], a[3], g[0], s[0], g[1], s[1], g[2], s[2], g[3], s[3]',
  ].join('\n')), data, 'argsort');
  for (let b = 0; b < 8; b++) {
    const rows = tableAt(data, 4, b).map((x, k) => ({ v: x.c, slot: k }));
    const perm = rows.map((x) => Number.isNaN(x.v) ? { key: Infinity, slot: x.slot + 4, o: x.slot } : { key: x.v, slot: x.slot, o: x.slot })
      .sort((p, q) => (p.key - q.key) || (p.slot - q.slot)).map((x) => x.o);
    assert.equal(col(r, 0, 0)[b], perm[0], `a[0] barre ${b}`);
    assert.equal(col(r, 0, 1)[b], perm[3], `a[3] barre ${b} (slot d'ORIGINE, dé-décalé)`);
    for (let p = 0; p < 4; p++) {
      assert.equal(u64(col(r, 0, 2 + 2 * p))[b], u64(col(r, 0, 3 + 2 * p))[b], `gather∘argsort ≡ vec.sortBy (p=${p}, barre ${b})`);
    }
  }
});

test('S4 §4b — gather : hors-borne / idx na → na ; indices RUNTIME (colonne)', () => {
  const data = mkData(8);
  const r = runBoth(dagOf('w = window(close, 3)\nplot gather(w, [0, 9, na])[0], gather(w, [0, 9, na])[1], gather(w, [0, 9, na])[2]'), data, 'gather-oob');
  for (let b = 2; b < 8; b++) {
    assert.equal(col(r, 0, 0)[b], data.close[b - 2], 'idx 0 = plus ancien');
    assert.ok(Number.isNaN(col(r, 0, 1)[b]), 'idx 9 hors-borne → na');
    assert.ok(Number.isNaN(col(r, 0, 2)[b]), 'idx na → na');
  }
});

// ── §5 erreurs / gates ──────────────────────────────────────────────────────

test('S4 §5 — clé non-ordonnée (dir, A12) → ErrDim ; dir invalide ; k non-const ; cap réseau', () => {
  assert.match(errsOf('t = {d: superTrend(10, 3).dir, c: close}.toTable(3)\nplot t.sortBy((r) -> r.d).c[0]'), /scalaire ORDONNÉ|\[CmpOrd\]/);
  assert.match(errsOf('t = {c: close}.toTable(3)\nplot t.sortBy((r) -> r.c, 0).c[0]'), /dir = littéral 1/);
  assert.match(errsOf('t = {c: close}.toTable(3)\nplot t.sortBy((r) -> r.c, close).c[0]'), /dir = littéral 1/);
  assert.match(errsOf('t = {c: close}.toTable(3)\nplot t.top(close, (r) -> r.c).c[0]'), /littéral const-foldé/);
  assert.match(errsOf('t = {c: close}.toTable(3)\nplot t.top(0, (r) -> r.c).c[0]'), /entier 1 ≤ k/);
  assert.match(errsOf('t = {c: close}.toTable(3)\nplot rankBy(t).count'), /rankBy attend/);
  // réseau déplié : cap VEC_SORT_MAX (tranche) — miroir vecStd
  assert.match(
    unsupOf(`t = {c: close}.toTable(${VEC_SORT_MAX + 1})\nplot t.sortBy((r) -> r.c).c[0]`),
    new RegExp(`≤ ${VEC_SORT_MAX} lignes`),
  );
  // argsort : éléments non-ordonnés ([CmpOrd]) — colonne dir
  assert.match(errsOf('t = {d: superTrend(10, 3).dir}.toTable(3)\nplot argsort(t.d)[0]'), /ORDONNÉ|\[CmpOrd\]/);
});

test('S4 §5b — defs homonymes gagnent (sortBy/top/gather) ; délégation vec.sortBy sur récepteur VEC intacte', () => {
  const data = mkData(8);
  const r = runBoth(dagOf('def sortBy(x) = x + 1\ndef gather(x) = x * 2\nplot sortBy(close), gather(close)'), data, 'defs');
  for (let b = 0; b < 8; b++) {
    assert.equal(col(r, 0, 0)[b], data.close[b] + 1, 'def sortBy');
    assert.equal(col(r, 0, 1)[b], data.close[b] * 2, 'def gather');
  }
  // récepteur VEC (pas une table) : sortBy délègue à la stdlib vec — mêmes octets que vec.sortBy
  const a = dagOf('w = window(close, 4)\nplot w.sortBy((x) -> x)[0]');
  const b2 = dagOf('w = window(close, 4)\nplot vec.sortBy(w, (x) -> x)[0]');
  assert.equal(a.nodes.length, b2.nodes.length, 'délégation : même graphe');
  const ra = runBoth(a, data, 'deleg-ufcs'), rb = runBoth(b2, data, 'deleg-ns');
  for (let i = 0; i < 8; i++) assert.equal(u64(col(ra, 0, 0))[i], u64(col(rb, 0, 0))[i], `délégation octets (barre ${i})`);
});

// ── §6 @clock ───────────────────────────────────────────────────────────────

test('S4 §6 — @clock : sortBy sur récepteur LIÉ ≡ inline (loi sampled à la déstructuration)', () => {
  const data = mkData(22);
  const r = runBoth(dagOf([
    'r = {c: close}',
    'plot (r.toTable(2).sortBy((x) -> x.c)).c[0] @ "5m", ({c: close}.toTable(2).sortBy((x) -> x.c)).c[0] @ "5m"',
  ].join('\n')), data, '@sort');
  for (let i = 0; i < 22; i++) {
    assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `lié ≡ inline (barre ${i})`);
  }
});

// ── §7 gate I7 + budget ─────────────────────────────────────────────────────

test('S4 §7 — gate I7 : les programmes §3.4 compilent en WASM byte-identique ; budget sain', () => {
  const data = mkData(12, [7, 3, 9, 3, 5, 1, 8, 3, 9, 2, 4, 6], { naAt: [6] });
  for (const src of [
    't = {c: close, o: open}.toTable(4).sortBy((r) -> r.c)\nplot t.c[0], t.o[3], t.count',
    't = {c: close}.toTable(4).top(2, (r) -> r.c)\nplot t.c[0], t.c[1], t.count',
    'rk = {c: close}.toTable(4).rankBy((r) -> r.c)\nplot rk[0], rk[2]',
    'w = window(close, 4)\nplot gather(w, argsort(w))[0], gather(w, argsort(w))[3]',
    't = {c: close, v: volume}.toTable(3).where(close > open).sortBy((r) -> r.v, -1)\nplot t.v[0], t.count',
  ]) {
    const dag = dagOf(src);
    runBoth(dag, data, src.split('\n').pop());
    const w = compileDagWasm(dag);
    assert.ok(w.ok, `gate I7 : ${src.split('\n').pop()} — ${w.ok ? '' : w.error}`);
    assert.equal(w.optDiag, undefined, 'optimiseur non écarté');
  }
  const d = dagOf('t = {c: close, o: open}.toTable(16).sortBy((r) -> r.c)\nplot t.c[0], t.count');
  assert.ok(d.nodes.length < MAX_NODES, `sortBy 16×2 : ${d.nodes.length} nœuds < ${MAX_NODES}`);
});

test('S4 §8 — [R28] top(k) : ceinture JUMELLE au dag (nMax par CIBLE, miroir toTable/pivot-maxRows)', () => {
  // cross-target (infer serveur 100 000 → lower navigateur 10 000) : k=10001 COMPILAIT à
  // 65 nœuds — les elems[] par colonne grossissent SANS nœuds, le budget maxNodes ne voit
  // rien sous DCE (seul un .count plotté le rattrapait par coïncidence). M-R28-TOPNMAX.
  const src = 't = {c: close, o: open}.toTable(4).top(10001, (r) -> r.c)\nplot t.c[0]';
  const prog = lowerProgram(src, parseFlux(src).tree);
  const infNav = inferProgram(prog);
  assert.ok(infNav.diagnostics.some((d) => d.severity === 'error'), 'même-cible : l\'infer refuse (1re ceinture)');
  const infSrv = inferProgram(prog, 100000);
  assert.deepEqual(infSrv.diagnostics.filter((d) => d.severity === 'error'), [], 'infer serveur accepte');
  const res = lowerToDag(prog, infSrv, 10000);
  assert.equal(res.dag, null, 'cross-target : REFUSÉ au dag (avant : 65 nœuds compilés)');
  assert.ok(res.diagnostics.some((d) => d.code === 'ErrArg' && /k de top/.test(d.message)), 'ErrArg canonique du miroir toTable');
  assert.ok(lowerToDag(prog, infSrv, 100000).dag, 'même-cible serveur : compile toujours (0 sur-réjection)');
});
