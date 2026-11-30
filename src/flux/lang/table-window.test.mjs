// src/flux/lang/table-window.test.mjs — pilier CALCUL S7 : fenêtres sur table (§3.8) +
// pont Series⇄Table (§2.5b) (DESIGN-flux-compute ; campagne flux-compute-impl).
//
// rolling(c, n, agg) : fenêtre STATIQUE de rangs [i−n+1, i], masque = live (T3), fold FRAIS
// par fenêtre (jamais de ring incrémental), ligne morte ⇒ na. expanding(c, agg) : [0, i] ;
// un agg d'ORDRE = [ErrState] (retiendrait tout). groupedRolling(c, keyFn, n, agg) : les n
// DERNIERS MEMBRES du groupe de la ligne (rang ≤ i, égalité Kleene par lanes), sortie en
// ordre de ligne, reset par groupe. toSeries : pick floor-contenant (dernière ligne à
// time ≤ MAINTENANT, dernier ex æquo) → record de flux scalaires (@ AVAL, v1).
//   §1 rolling : sum/mean/lowest/highest goldens, fenêtre bordure, tombales, median
//   §2 expanding : cumulatifs, first/last, ErrState median
//   §3 groupedRolling : reset par groupe, n derniers membres, clé composite, na
//   §4 toSeries : pick au temps courant, tombales/na, champs complets, kernels AVAL
//   §5 erreurs : arités, colonnes absentes, agg inconnus, n non-lit, time manquant
//   §6 @clock lié ≡ inline ; §7 gate I7 wasm ; defs ; budget
// Run : node --test --experimental-strip-types src/flux/lang/table-window.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, requiredAssets, VEC_SORT_MAX } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { compileDagWasm } from './wasm.ts';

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
function mkData(n, vals = null, { naAt = [], vols = null } = {}) {
  const time = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n),
    low = new Float64Array(n), close = new Float64Array(n), volume = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    time[i] = 1700000100 + i * 60;
    const v = vals ? vals[i] : 100 + ((i * 37) % 23) - ((i * 11) % 7);
    close[i] = naAt.includes(i) ? NaN : v;
    open[i] = v - 1; high[i] = v + 2; low[i] = v - 3;
    volume[i] = vols ? vols[i] : 1000 + ((i * 13) % 29);
  }
  return { time, open, high, low, close, volume };
}
const col = (r, s, c) => r.sinks[s].columns[c];
const eqNa = (got, want, msg) => {
  if (Number.isNaN(want)) assert.ok(Number.isNaN(got), `${msg} — na attendu, reçu ${got}`);
  else assert.equal(got, want, msg);
};

// ── référence JS §3.8 ───────────────────────────────────────────────────────

function winAt(data, n, b, fields) {
  const rows = [];
  for (let k = 0; k < n; k++) {
    const src = b - (n - 1 - k);
    const liveB = src >= 0;
    const row = { live: liveB ? 1 : 0, slot: k };
    for (const [nm, f] of Object.entries(fields)) row[nm] = liveB ? data[f][src] : NaN;
    rows.push(row);
  }
  return rows;
}
const refSum = (xs) => xs.reduce((a, x) => a + x, 0);
function refRed(red, xs, { q = 0.5, M = Infinity } = {}) {
  if (red === 'count') return xs.length;
  if (xs.length === 0) return red === 'sum' ? 0 : NaN;
  if (red === 'sum') return refSum(xs);
  if (red === 'mean') return refSum(xs) / xs.length;
  if (red === 'first') return xs[0];
  if (red === 'last') return xs[xs.length - 1];
  if (red === 'lowest') return xs.some(Number.isNaN) ? NaN : Math.min(...xs);
  if (red === 'highest') return xs.some(Number.isNaN) ? NaN : Math.max(...xs);
  if (red === 'stdev' || red === 'variance') {
    const mu = refSum(xs) / xs.length;
    const vr = refSum(xs.map((x) => (x - mu) * (x - mu))) / xs.length;
    return red === 'variance' ? vr : Math.sqrt(vr);
  }
  const kept = xs.slice(0, M);
  if (kept.some(Number.isNaN)) return NaN;
  const s = [...kept].sort((a, b) => a - b);
  const h = (s.length - 1) * q, lo = Math.floor(h), hi = Math.ceil(h), f = h - lo;
  return f === 0 ? s[lo] : s[lo] + f * (s[hi] - s[lo]);
}

// ── §1 rolling ──────────────────────────────────────────────────────────────

test('S7 §1 — rolling : sum/mean/lowest/median par rang, fenêtre bordure, ligne morte ⇒ na', () => {
  const vols = [13, 8, 21, 5, 34, 55, 3, 89, 1, 27];
  const data = mkData(10, null, { vols });
  const r = runBoth(dagOf([
    't = {v: volume}.toTable(6)',
    'plot t.rolling(v, 3, sum)[5], t.rolling(v, 3, mean)[5], t.rolling(v, 3, lowest)[5], t.rolling(v, 2, median)[5], t.rolling(v, 3, sum)[0], t.rolling(v, 3, sum)[1]',
  ].join('\n')), data, 'rolling');
  for (let b = 0; b < 10; b++) {
    const T = winAt(data, 6, b, { v: 'volume' });
    const memb = (i, n) => T.slice(Math.max(0, i - n + 1), i + 1).filter((x) => x.live).map((x) => x.v);
    eqNa(col(r, 0, 0)[b], T[5].live ? refRed('sum', memb(5, 3)) : NaN, `sum[5] barre ${b}`);
    eqNa(col(r, 0, 1)[b], T[5].live ? refRed('mean', memb(5, 3)) : NaN, `mean[5] barre ${b}`);
    eqNa(col(r, 0, 2)[b], T[5].live ? refRed('lowest', memb(5, 3)) : NaN, `lowest[5] barre ${b}`);
    eqNa(col(r, 0, 3)[b], T[5].live ? refRed('median', memb(5, 2), { M: 2 }) : NaN, `median n=2 [5] barre ${b}`);
    eqNa(col(r, 0, 4)[b], T[0].live ? refRed('sum', memb(0, 3)) : NaN, `sum[0] barre ${b} (bordure : fenêtre tronquée à gauche)`);
    eqNa(col(r, 0, 5)[b], T[1].live ? refRed('sum', memb(1, 3)) : NaN, `sum[1] barre ${b} (tombales du warm-up EXCLUES — T3)`);
  }
});

// ── §2 expanding ────────────────────────────────────────────────────────────

test('S7 §2 — expanding : cumulatifs depuis la rangée 0, first stable, ErrState pour median', () => {
  const vols = [13, 8, 21, 5, 34, 55];
  const data = mkData(6, null, { vols });
  const r = runBoth(dagOf([
    't = {v: volume}.toTable(4)',
    'plot t.expanding(v, sum)[3], t.expanding(v, first)[3], t.expanding(v, highest)[3], t.expanding(v, count)[3]',
  ].join('\n')), data, 'expanding');
  for (let b = 0; b < 6; b++) {
    const T = winAt(data, 4, b, { v: 'volume' });
    const memb = T.filter((x) => x.live).map((x) => x.v); // [0, 3] entier = toutes les vivantes
    eqNa(col(r, 0, 0)[b], T[3].live ? refRed('sum', memb) : NaN, `sum[3] barre ${b}`);
    eqNa(col(r, 0, 1)[b], T[3].live ? memb[0] : NaN, `first[3] barre ${b} (la plus ANCIENNE vivante)`);
    eqNa(col(r, 0, 2)[b], T[3].live ? refRed('highest', memb) : NaN, `highest[3] barre ${b}`);
    eqNa(col(r, 0, 3)[b], T[3].live ? memb.length : NaN, `count[3] barre ${b}`);
  }
  assert.match(errsOf('t = {v: volume}.toTable(3)\nplot t.expanding(v, median)[0]'), /ErrState.*retiendrait|ORDRE/);
  assert.match(errsOf('t = {v: volume}.toTable(3)\nplot t.expanding(v, quantile(0.25))[0]'), /ErrState.*retiendrait|ORDRE/);
});

// ── §3 groupedRolling ───────────────────────────────────────────────────────

test('S7 §3 — groupedRolling : les n derniers MEMBRES du groupe (rang ≤), reset par groupe, na hors groupe', () => {
  const keys = [1, 2, 1, 2, 1, 2, 1, 1];
  const vols = [10, 20, 30, 40, 50, 60, 70, 80];
  const data = mkData(8, keys, { vols, naAt: [5] });
  const r = runBoth(dagOf([
    't = {k: close, v: volume}.toTable(6)',
    'g2 = t.groupedRolling(v, (r) -> r.k, 2, sum)',
    'plot g2[5], g2[4], g2[3], g2[0]',
  ].join('\n')), data, 'grouped');
  for (let b = 0; b < 8; b++) {
    const T = winAt(data, 6, b, { k: 'close', v: 'volume' });
    const ref = (i) => {
      if (!T[i].live || Number.isNaN(T[i].k)) return NaN;
      const mem = [];
      for (let j = 0; j <= i; j++) if (T[j].live && T[j].k === T[i].k) mem.push(T[j].v);
      return refRed('sum', mem.slice(-2)); // les 2 DERNIERS membres
    };
    eqNa(col(r, 0, 0)[b], ref(5), `g2[5] barre ${b}`);
    eqNa(col(r, 0, 1)[b], ref(4), `g2[4] barre ${b} (la ligne à clé na ⇒ na, hors de TOUT groupe)`);
    eqNa(col(r, 0, 2)[b], ref(3), `g2[3] barre ${b}`);
    eqNa(col(r, 0, 3)[b], ref(0), `g2[0] barre ${b}`);
  }
});

test('S7 §3b — groupedRolling : clé COMPOSITE {a, b}, lowest par groupe', () => {
  const keys = [1, 1, 2, 2, 1, 1];
  const vols = [9, 3, 7, 1, 5, 4];
  const data = mkData(6, keys, { vols });
  const r = runBoth(dagOf([
    't = {k: close, p: open, v: volume}.toTable(5)',
    'g = t.groupedRolling(v, (r) -> { a: r.k, b: r.k }, 3, lowest)',
    'plot g[4], g[2]',
  ].join('\n')), data, 'grouped-comp');
  for (let b = 0; b < 6; b++) {
    const T = winAt(data, 5, b, { k: 'close', v: 'volume' });
    const ref = (i) => {
      if (!T[i].live || Number.isNaN(T[i].k)) return NaN;
      const mem = [];
      for (let j = 0; j <= i; j++) if (T[j].live && T[j].k === T[i].k) mem.push(T[j].v);
      return refRed('lowest', mem.slice(-3));
    };
    eqNa(col(r, 0, 0)[b], ref(4), `g[4] barre ${b}`);
    eqNa(col(r, 0, 1)[b], ref(2), `g[2] barre ${b}`);
  }
});

// ── §4 toSeries ─────────────────────────────────────────────────────────────

test('S7 §4 — toSeries : pick floor-contenant au temps de la barre — la ligne la plus récente, kernels AVAL', () => {
  const data = mkData(10);
  const r = runBoth(dagOf([
    't = {time: time, c: close}.toTable(4)',
    's = t.toSeries()',
    'plot s.c, (s.time == time ? 1 : 0), ema(s.c, 2)', // time (T¹) non traçable — observé par ==
  ].join('\n')), data, 'toseries');
  for (let b = 0; b < 10; b++) {
    // la fenêtre est chronologique : la dernière ligne vivante à time ≤ now = la barre courante
    eqNa(col(r, 0, 0)[b], data.close[b], `s.c barre ${b} (le pick = la ligne la plus récente ≤ now)`);
    eqNa(col(r, 0, 1)[b], 1, `s.time barre ${b} = le temps de la barre courante`);
    assert.ok(!Number.isNaN(col(r, 0, 2)[b]) || b === 0, `ema aval barre ${b} (kernel sur le champ re-indexé)`);
  }
});

test('S7 §4b — toSeries : après un where (la plus récente VIVANTE ≤ now) — le pick saute les tombales', () => {
  const vals = [5, 2, 7, 1, 9, 3, 8, 4];
  const data = mkData(8, vals);
  const r = runBoth(dagOf([
    't0 = {time: time, c: close}.toTable(4)',
    't = t0.where(t0.c > 4)',
    's = t.toSeries()',
    'plot s.c',
  ].join('\n')), data, 'toseries-where');
  for (let b = 0; b < 8; b++) {
    let want = NaN;
    for (let k = Math.max(0, b - 3); k <= b; k++) if (data.close[k] > 4) want = data.close[k];
    eqNa(col(r, 0, 0)[b], want, `s.c barre ${b} (la plus récente ligne > 4 dans la fenêtre)`);
  }
});

// ── §5 erreurs ──────────────────────────────────────────────────────────────

test('S7 §5 — erreurs : arités, colonnes, agg, n, time manquant, clé inadmissible', () => {
  const T = 't = {k: close, v: volume}.toTable(3)';
  assert.match(errsOf(`${T}\nplot t.rolling(z, 2, sum)[0]`), /absent du schéma/);
  assert.match(errsOf(`${T}\nplot t.rolling(v, 2, zorp)[0]`), /ensemble clos/);
  assert.match(errsOf(`${T}\nplot t.rolling(v, volume, sum)[0]`), /littéral|const/);
  assert.match(errsOf(`${T}\nplot t.rolling(v, 0, sum)[0]`), /entier 1 ≤/);
  assert.match(errsOf(`${T}\nplot t.expanding(v, sum, 3)[0]`), /attend \(table, colonne, agg\)/);
  assert.match(errsOf(`${T}\nplot t.groupedRolling(v, (r) -> 1.50d, 2, sum)[0]`), /décimale|toFloat/);
  assert.match(errsOf(`${T}\nplot t.groupedRolling(v, (r) -> window(close, 2), 2, sum)[0]`), /composite|IMBRIQUÉE|vec/i);
  assert.match(errsOf(`${T}\ns = t.toSeries()\nplot s.v`), /« time »/);
  // gate d'INSTANT machine (revue r2 m1) : une duration/period T¹ nommée time ne passe pas —
  // regex DISCRIMINANTES (durci post-seal r3 : « INSTANTS machine » seul matchait le message
  // constant sans épingler QUEL kind atteignait la gate)
  assert.match(errsOf('t = {time: time - time, c: close}.toTable(3)\ns = t.toSeries()\nplot s.c'), /reçu \{ time: duration/);
  assert.match(errsOf('t = {time: time.days(3), c: close}.toTable(3)\ns = t.toSeries()\nplot s.c'), /reçu \{ time: period/);
  assert.match(errsOf(`${T}\nplot t.rolling(v, 2, sum, 9)[0]`), /attend \(table, colonne, n:lit, agg\)/);
  // catégorielle : sum sur une colonne signal rejeté ; first admis
  const T2 = 't0 = {k: close}.toTable(3)\nt = t0.derive(s: t0.k > 4)';
  assert.match(errsOf(`${T2}\nplot t.rolling(s, 2, sum)[0]`), /CATÉGORIELLE/);
  const ok = compile(`${T2}\nplot t.rolling(s, 2, first)[0] == true ? 1 : 0`);
  assert.deepEqual(ok.errs, [], 'rolling first sur signal admis');
});

// ── §6 @clock ───────────────────────────────────────────────────────────────

test('S7 §6 — @clock : rolling sur récepteurs LIÉS ≡ inline (champs close-flavored ; toSeries @ couvert §4)', () => {
  const data = mkData(22);
  const r = runBoth(dagOf([
    'r1 = {v: close}',
    'plot (r1.toTable(3).rolling(v, 2, sum))[2] @ "5m", ({v: close}.toTable(3).rolling(v, 2, sum))[2] @ "5m"',
  ].join('\n')), data, '@rolling');
  for (let i = 0; i < 22; i++) {
    assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `lié ≡ inline (barre ${i})`);
  }
});

// ── §7 gate I7 + defs + budget ──────────────────────────────────────────────

test('S7 §7 — gate I7 wasm §3.8/§2.5b ; def multi-instancié ; budget médian propre', () => {
  const data = mkData(12);
  for (const src of [
    't = {v: volume}.toTable(5)\nplot t.rolling(v, 3, stdev)[4], t.rolling(v, 2, quantile(0.25))[4]',
    't = {v: volume}.toTable(5)\nplot t.expanding(v, variance)[4], t.expanding(v, count)[4]',
    't = {k: close, v: volume}.toTable(4)\nplot t.groupedRolling(v, (r) -> r.k, 2, mean)[3]',
    't = {time: time, c: close, v: volume}.toTable(3)\ns = t.toSeries()\nplot s.c, s.v',
  ]) {
    const dag = dagOf(src);
    runBoth(dag, data, src.split('\n').pop());
    const w = compileDagWasm(dag);
    assert.ok(w.ok, `gate I7 : ${src.split('\n').pop()} — ${w.ok ? '' : w.error}`);
    assert.equal(w.optDiag, undefined, 'optimiseur non écarté');
  }
  const r = runBoth(dagOf([
    'def r2(t) = t.rolling(v, 2, sum)',
    'a = r2({v: volume}.toTable(3))',
    'b = r2({v: volume, x: close}.toTable(4))',
    'plot a[2], b[3]',
  ].join('\n')), data, 'defs');
  for (let b = 0; b < 12; b++) {
    const A = winAt(data, 3, b, { v: 'volume' });
    const B = winAt(data, 4, b, { v: 'volume' });
    eqNa(col(r, 0, 0)[b], A[2].live ? refRed('sum', A.slice(1, 3).filter((x) => x.live).map((x) => x.v)) : NaN, `a[2] barre ${b}`);
    eqNa(col(r, 0, 1)[b], B[3].live ? refRed('sum', B.slice(2, 4).filter((x) => x.live).map((x) => x.v)) : NaN, `b[3] barre ${b} (formes ≠)`);
  }
  // budget : fenêtre d'ordre > VEC_SORT_MAX à l'abaissement (miroir S5)
  assert.match(
    unsupOf(`t = {v: volume}.toTable(${VEC_SORT_MAX + 2})\nplot t.rolling(v, ${VEC_SORT_MAX + 1}, median)[0]`),
    /fenêtre d'ORDRE|réseau/,
  );
});
