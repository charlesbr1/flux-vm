// src/flux/lang/table-setops.test.mjs — pilier CALCUL S6 : set-ops + melt/cast (§3.7)
// (DESIGN-flux-compute §3.7 ; campagne flux-compute-impl).
//
// concat : empilement (cap Na+Nb), kind par colonne = ⊔ (élargissement de tags ; dims ≠ →
// quantity WARN ; inter-sorte = DUR). union = concat + dedup LIGNE ENTIÈRE par masque
// (survivant = plus bas rang, Kleene sur na). intersect/except : masque de a par la présence
// de sa ligne dans b (cap Na, T2). unpivot : K blocs empilés bloc-major, nameCol = INDEX num
// v1 (pas de dataflow string — décision §2). pivot : LA réalisation groupBy sur les colonnes
// ID (pin canonique hérité) × C colonnes déclarées {nom: lit} (match RUNTIME), cellule =
// réducteur mono-valeur ; hors-liste dropé (T4).
//   §1 concat : goldens, tags élargis, WarnBranchDim quantity, count recompté
//   §2 union : dedup ligne-entière (survivant bas rang), na jamais égal
//   §3 intersect/except : présence/absence, gate [CmpEq] par champ
//   §4 unpivot : bloc-major, label = index, ids répétés, value ⊔, tombales
//   §5 pivot : cellules par (groupe id × match), débordement R, hors-liste dropé, median+M
//   §6 erreurs : ensembles de colonnes ≠, caps, columns/agg invalides, maxCols
//   §7 @clock lié ≡ inline ; §8 gate I7 wasm ; composition aval
// Run : node --test --experimental-strip-types src/flux/lang/table-setops.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, requiredAssets } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { compileDagWasm } from './wasm.ts';

// ── harnais (patron table-groupby.test.mjs) ─────────────────────────────────

function compile(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse : ${src}`);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  return {
    prog, inf,
    errs: inf.diagnostics.filter((d) => d.severity === 'error'),
    warns: inf.diagnostics.filter((d) => d.severity === 'warning'),
  };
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

// ── référence JS §3.7 ───────────────────────────────────────────────────────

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
const rowEq = (a, b, names) => names.every((nm) => a[nm] === b[nm]); // NaN ≠ NaN — Kleene

// ── §1 concat ───────────────────────────────────────────────────────────────

test('S6b §1 — concat : empilement colonne par colonne, tombales conservées, count = Σ vivantes', () => {
  const data = mkData(8);
  const r = runBoth(dagOf([
    'a = {k: close, v: volume}.toTable(2)',
    'b = {k: open, v: volume}.toTable(3)',
    'c = a.concat(b)',
    'plot c.k[0], c.k[2], c.k[4], c.count',
  ].join('\n')), data, 'concat');
  for (let b = 0; b < 8; b++) {
    const A = winAt(data, 2, b, { k: 'close' });
    const B = winAt(data, 3, b, { k: 'open' });
    eqNa(col(r, 0, 0)[b], A[0].live ? A[0].k : NaN, `k[0] barre ${b} (bloc a)`);
    eqNa(col(r, 0, 1)[b], B[0].live ? B[0].k : NaN, `k[2] barre ${b} (début du bloc b)`);
    eqNa(col(r, 0, 2)[b], B[2].live ? B[2].k : NaN, `k[4] barre ${b}`);
    assert.equal(col(r, 0, 3)[b], Math.min(b + 1, 2) + Math.min(b + 1, 3), `count barre ${b}`);
  }
});

test('S6b §1b — concat : tags ÉLARGIS par-composante (BTC⊔ETH → ⊤base) ; dims ≠ → quantity WARN ; inter-sorte DUR', () => {
  const cross = compile([
    'a = {p: series("BTC-USD").close}.toTable(2)',
    'b = {p: series("ETH-USD").close}.toTable(2)',
    'c = a.concat(b)',
    'plot c.count',
  ].join('\n'));
  assert.deepEqual(cross.errs, [], 'cross-actif concat COMPILE (élargissement, jamais ErrRepr)');
  const gLine = cross.inf.summary.find((s) => s.startsWith('c: '));
  assert.ok(gLine.includes('p: vec(price[⊤base,USD]'), `p élargi ⊤base — reçu ${gLine}`);
  const q = compile('a = {x: close}.toTable(2)\nb = {x: volume}.toTable(2)\nc = a.concat(b)\nplot c.count');
  assert.deepEqual(q.errs, [], 'dims ≠ : pas une erreur dure');
  assert.ok(q.warns.some((w) => w.message.includes('quantity')), 'WarnBranchDim quantity émis');
  // NB : le rejet DUR « join inter-sorte → ⊤ » (branche colElAdmissible du concat/unpivot)
  // est une CEINTURE défensive v1 — les seuls ⊔ vers ⊤ entre éléments admissibles passent
  // par color (price⊔color/signal⊔color = ⊤, sondé), or une colonne color n'est pas
  // constructible en plan ANALYSE (les constantes color vivent côté présentation) ; la
  // ceinture garde recognition ≡ creation pour de futurs flux color. signal⊔dir = num,
  // signal⊔price = quantity (WARN ci-dessus) — jamais ⊤.
  const sd = compile('t0 = {x: close}.toTable(2)\na = t0.derive(s: t0.x > 0).without(x).rename(s: x)\nst = superTrend(3, 2).dir\nb = {x: st}.toTable(2)\nc = a.concat(b)\nplot c.count');
  assert.deepEqual(sd.errs, [], 'signal⊔dir → num : concat admis (lattice gelé)');
});

// ── §2 union ────────────────────────────────────────────────────────────────

test('S6b §2 — union : dedup LIGNE ENTIÈRE (survivant = plus bas rang de l\'empilement), na jamais égal', () => {
  const vals = [5, 5, 5, 5, 5, 5, 5, 5];
  const data = mkData(8, vals, { vols: [7, 7, 7, 7, 7, 7, 7, 7], naAt: [5] });
  const r = runBoth(dagOf([
    'a = {k: close, v: volume}.toTable(2)',
    'b = {k: close, v: volume}.toTable(3)',
    'u = a.union(b)',
    'plot u.count, u.k[0]',
  ].join('\n')), data, 'union');
  for (let b = 0; b < 8; b++) {
    const A = winAt(data, 2, b, { k: 'close', v: 'volume' });
    const B = winAt(data, 3, b, { k: 'close', v: 'volume' });
    const all = [...A, ...B].filter((x) => x.live);
    const seen = [];
    let cnt = 0;
    for (const row of all) {
      const dup = !Number.isNaN(row.k) && !Number.isNaN(row.v) && seen.some((s) => rowEq(s, row, ['k', 'v']));
      if (!dup) { seen.push(row); cnt += 1; }
    }
    assert.equal(col(r, 0, 0)[b], cnt, `count barre ${b} (doublons masqués ; lignes à na TOUTES gardées — Kleene)`);
  }
});

// ── §3 intersect / except ───────────────────────────────────────────────────

test('S6b §3 — intersect/except : présence de la LIGNE entière dans b (Kleene), cap Na, masque T2', () => {
  const valsBase = [5, 2, 7, 5, 2, 9, 5, 2];
  const data = mkData(8, valsBase, { vols: [1, 1, 1, 1, 1, 1, 1, 1] });
  const r = runBoth(dagOf([
    'a = {k: close, v: volume}.toTable(4)',
    'b = {k: close, v: volume}.toTable(2)',
    'i = a.intersect(b)',
    'x = a.except(b)',
    'plot i.count, x.count, i.k[3], x.k[3]',
  ].join('\n')), data, 'setops');
  for (let b = 0; b < 8; b++) {
    const A = winAt(data, 4, b, { k: 'close', v: 'volume' });
    const B = winAt(data, 2, b, { k: 'close', v: 'volume' }).filter((x) => x.live);
    const inB = (row) => B.some((s) => rowEq(s, row, ['k', 'v']));
    const iCnt = A.filter((x) => x.live && inB(x)).length;
    const xCnt = A.filter((x) => x.live && !inB(x)).length;
    assert.equal(col(r, 0, 0)[b], iCnt, `intersect.count barre ${b}`);
    assert.equal(col(r, 0, 1)[b], xCnt, `except.count barre ${b}`);
    const last = A[3];
    eqNa(col(r, 0, 2)[b], last.live && inB(last) ? last.k : NaN, `i.k[3] barre ${b}`);
    eqNa(col(r, 0, 3)[b], last.live && !inB(last) ? last.k : NaN, `x.k[3] barre ${b}`);
  }
});

// ── §4 unpivot ──────────────────────────────────────────────────────────────

test('S6b §4 — unpivot : bloc-major, label = INDEX v1 (masqué tombale), ids répétés, value empilée', () => {
  const data = mkData(7);
  const r = runBoth(dagOf([
    't = {a: close, b: open, id: volume}.toTable(2)',
    'm = t.unpivot([a, b], which, val)',
    // cap 4 : [a-bloc rangée0, a-bloc rangée1, b-bloc rangée0, b-bloc rangée1]
    'plot m.which[0], m.which[2], m.val[0], m.val[2], m.id[0], m.id[2], m.count',
  ].join('\n')), data, 'unpivot');
  for (let b = 0; b < 7; b++) {
    const T = winAt(data, 2, b, { a: 'close', bb: 'open', id: 'volume' });
    eqNa(col(r, 0, 0)[b], T[0].live ? 0 : NaN, `which[0] barre ${b} (bloc a = index 0 ; tombale na)`);
    eqNa(col(r, 0, 1)[b], T[0].live ? 1 : NaN, `which[2] barre ${b} (bloc b = index 1)`);
    eqNa(col(r, 0, 2)[b], T[0].live ? T[0].a : NaN, `val[0] barre ${b}`);
    eqNa(col(r, 0, 3)[b], T[0].live ? T[0].bb : NaN, `val[2] barre ${b}`);
    eqNa(col(r, 0, 4)[b], T[0].live ? T[0].id : NaN, `id[0] barre ${b}`);
    eqNa(col(r, 0, 5)[b], T[0].live ? T[0].id : NaN, `id[2] barre ${b} (ids RÉPÉTÉS par bloc)`);
    assert.equal(col(r, 0, 6)[b], 2 * Math.min(b + 1, 2), `count barre ${b} = 2×vivantes`);
  }
});

// ── §5 pivot ────────────────────────────────────────────────────────────────

test('S6b §5 — pivot : cellules (groupe id × match lit), hors-liste DROPPÉ (T4), débordement R canonique, median+M', () => {
  const keys = [1, 2, 1, 3, 2, 1, 2, 1, 3, 2];
  const vols = [10, 20, 30, 40, 50, 60, 70, 80, 90, 15];
  const data = mkData(10, keys, { vols });
  const r = runBoth(dagOf([
    // id implicite : AUCUNE colonne id (schéma = key+value seulement) → UN groupe global
    't = {side: close, amt: volume}.toTable(6)',
    'p = t.pivot(key: side, value: amt, columns: {buys: 1, sells: 2}, agg: sum, maxRows: 1)',
    'q = t.pivot(key: side, value: amt, columns: {b: 1}, agg: median, maxRows: 1, maxPerGroup: 4)',
    'plot p.buys[0], p.sells[0], p.count, q.b[0]',
  ].join('\n')), data, 'pivot');
  for (let b = 0; b < 10; b++) {
    const T = winAt(data, 6, b, { side: 'close', amt: 'volume' }).filter((x) => x.live);
    const sum = (k) => T.filter((x) => x.side === k).reduce((a, x) => a + x.amt, 0);
    eqNa(col(r, 0, 0)[b], T.length ? sum(1) : NaN, `buys barre ${b} (side=3 HORS-LISTE dropé)`);
    eqNa(col(r, 0, 1)[b], T.length ? sum(2) : NaN, `sells barre ${b}`);
    assert.equal(col(r, 0, 2)[b], T.length ? 1 : 0, `count barre ${b} (groupe global unique)`);
    const kept = T.filter((x) => x.side === 1).slice(0, 4).map((x) => x.amt);
    let md = NaN;
    if (T.length && kept.length) {
      const s = [...kept].sort((x, y) => x - y);
      const h = (s.length - 1) * 0.5, lo = Math.floor(h), hi = Math.ceil(h), f = h - lo;
      md = f === 0 ? s[lo] : s[lo] + f * (s[hi] - s[lo]);
    }
    eqNa(col(r, 0, 3)[b], md, `q.b (median maxPerGroup:4) barre ${b}`);
  }
});

test('S6b §5b — pivot avec colonnes ID : groupes canoniques (pin §3.5 hérité), R déborde → R plus petites clés', () => {
  const keys = [1, 2, 1, 2, 1, 2, 1, 2];
  const grp = [7, 7, 3, 3, 9, 9, 3, 7];
  const data = mkData(8, grp, { vols: keys.map((k, i) => 10 * (i + 1) + k) });
  const r = runBoth(dagOf([
    // g (close) = id ; side = volume%2 est trop tordu — on met side dans open via mkData ?
    // plus simple : side = volume - 10·(i+1) n'existe pas ; on pivote par (g) × side lit
    // avec side = la parité du volume : derive
    't0 = {g: close, v: volume}.toTable(6)',
    't = t0.derive(side: t0.v % 2)',
    'p = t.pivot(key: side, value: v, columns: {odd: 1, even: 0}, agg: count, maxRows: 2)',
    'plot p.g[0], p.g[1], p.odd[0], p.even[0], p.count',
  ].join('\n')), data, 'pivot-ids');
  for (let b = 0; b < 8; b++) {
    const T = winAt(data, 6, b, { g: 'close', v: 'volume' }).filter((x) => x.live);
    const gs = [...new Set(T.map((x) => x.g))].sort((a, c) => a - c).slice(0, 2);
    eqNa(col(r, 0, 0)[b], gs[0] ?? NaN, `g[0] barre ${b} (plus PETITE clé id)`);
    eqNa(col(r, 0, 1)[b], gs[1] ?? NaN, `g[1] barre ${b}`);
    if (gs.length) {
      const rows0 = T.filter((x) => x.g === gs[0]);
      eqNa(col(r, 0, 2)[b], rows0.filter((x) => x.v % 2 === 1).length, `odd[0] barre ${b}`);
      eqNa(col(r, 0, 3)[b], rows0.filter((x) => x.v % 2 === 0).length, `even[0] barre ${b}`);
    }
    assert.equal(col(r, 0, 4)[b], gs.length, `count barre ${b}`);
  }
});

test('S6b §5c — [R27] pivot maxRows : ceinture JUMELLE au dag (nMax par CIBLE, miroir toTable)', () => {
  // nMax est un paramètre PAR CIBLE (limits.ts : navigateur 10 000 / serveur 100 000) — l'infer
  // borne contre SA cible, le dag doit re-borner contre la SIENNE (toTable le fait, dag:4198 ;
  // pivot ne le faisait pas, dag:4879 : un appelant cross-target ou qui ignore les diagnostics
  // compilait maxRows 64 sous nMax=8 — 450 nœuds, 8× la capacité cible). M-R27-PIVOTNMAX.
  const src = ['t = {side: close, amt: volume}.toTable(6)', 'p = t.pivot(key: side, value: amt, columns: {buys: 1}, agg: sum, maxRows: 64)', 'plot p.buys[0], p.count'].join('\n');
  const { tree, errors } = parseFlux(src);
  assert.equal(errors.length, 0, 'parse');
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  assert.equal(inf.diagnostics.filter((d) => d.severity === 'error').length, 0, 'infer (même-cible défaut) : accepte maxRows 64');
  const res8 = lowerToDag(prog, inf, 8);
  assert.equal(res8.dag, null, 'cross-target nMax=8 : REFUSÉ au dag (avant : compilait)');
  assert.ok(res8.diagnostics.some((d) => d.code === 'ErrArg' && /maxRows de pivot/.test(d.message)), 'ErrArg canonique du miroir toTable');
  assert.ok(lowerToDag(prog, inf).dag, 'même-cible défaut : compile toujours (0 sur-réjection)');
  // 1re ceinture (infer, même-cible) : pinnée — maxRows > N_max rejeté AVANT le dag
  const big = src.replace('maxRows: 64', 'maxRows: 20000');
  const infB = inferProgram(lowerProgram(big, parseFlux(big).tree));
  assert.ok(infB.diagnostics.some((d) => d.severity === 'error' && d.code === 'ErrTotal' && /pivot/.test(d.message)), 'même-cible 20000 > N_max : ErrTotal à l\'infer (1re ceinture)');
});

// ── §6 erreurs ──────────────────────────────────────────────────────────────

test('S6b §6 — erreurs : ensembles ≠, caps, columns/agg invalides, maxCols, maxPerGroup', () => {
  assert.match(errsOf('a = {x: close}.toTable(2)\nb = {y: close}.toTable(2)\nc = a.concat(b)\nplot c.count'), /mêmes ensembles/);
  assert.match(errsOf('a = {x: close}.toTable(5000)\nb = {x: close}.toTable(5001)\nc = a.concat(b)\nplot c.count'), /ErrTotal.*N_max/);
  assert.match(errsOf('a = {x: close}.toTable(2)\nb = {y: close}.toTable(2)\ni = a.intersect(b)\nplot i.count'), /mêmes ensembles/);
  assert.match(errsOf('t = {a: close, b: open}.toTable(2)\nm = t.unpivot([a, z], nm, vl)\nplot m.count'), /absent du schéma/);
  assert.match(errsOf('t = {a: close, b: open}.toTable(2)\nm = t.unpivot([a], b, vl)\nplot m.count'), /existe déjà|FRAÎCHE/);
  assert.match(errsOf('t = {a: close, b: open, c: high}.toTable(4000)\nm = t.unpivot([a, b, c], nm, vl)\nplot m.count'), /ErrTotal.*N_max/);
  const P = 't = {side: close, amt: volume}.toTable(4)';
  assert.match(errsOf(`${P}\np = t.pivot(key: side, value: amt, columns: {b: close}, agg: sum, maxRows: 2)\nplot p.count`), /littéral|const/);
  assert.match(errsOf(`${P}\np = t.pivot(key: side, value: amt, columns: {b: 1}, agg: zorp, maxRows: 2)\nplot p.count`), /ensemble clos/);
  assert.match(errsOf(`${P}\np = t.pivot(key: side, value: amt, columns: {b: 1}, agg: correl, maxRows: 2)\nplot p.count`), /ensemble clos|mono-valeur/);
  assert.match(errsOf(`${P}\np = t.pivot(key: side, value: amt, columns: {b: 1}, agg: median, maxRows: 2)\nplot p.count`), /ErrState.*maxPerGroup/);
  assert.match(errsOf(`${P}\np = t.pivot(key: side, value: amt, columns: {b: 1}, agg: sum, maxRows: 2, maxPerGroup: 3)\nplot p.count`), /median\/quantile/);
  const many = Array.from({ length: 17 }, (_, i) => `c${i}: ${i}`).join(', ');
  assert.match(errsOf(`${P}\np = t.pivot(key: side, value: amt, columns: {${many}}, agg: sum, maxRows: 2)\nplot p.count`), /maxCols/);
  // unpivot d'une seule colonne ⇒ table sans id : légal (nameCol+valueCol suffisent)
  const ok = compile('t = {a: close}.toTable(2)\nm = t.unpivot([a], nm, vl)\nplot m.count');
  assert.deepEqual(ok.errs, [], 'unpivot total (0 id) admis');
});

// ── §7 @clock ───────────────────────────────────────────────────────────────

test('S6b §7 — @clock : concat/pivot sur récepteurs LIÉS ≡ inline (champs close-flavored)', () => {
  const data = mkData(22);
  const r = runBoth(dagOf([
    'r1 = {k: close, v: close + 1}',
    'plot (r1.toTable(2).concat(r1.toTable(2))).count @ "5m", ({k: close, v: close + 1}.toTable(2).concat({k: close, v: close + 1}.toTable(2))).count @ "5m"',
    'plot (r1.toTable(3).pivot(key: k, value: v, columns: {a: 100}, agg: count, maxRows: 1)).a[0] @ "5m", ({k: close, v: close + 1}.toTable(3).pivot(key: k, value: v, columns: {a: 100}, agg: count, maxRows: 1)).a[0] @ "5m"',
  ].join('\n')), data, '@setops');
  for (let i = 0; i < 22; i++) {
    assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `concat lié ≡ inline (barre ${i})`);
    assert.equal(u64(col(r, 1, 0))[i], u64(col(r, 1, 1))[i], `pivot lié ≡ inline (barre ${i})`);
  }
});

// ── §8 gate I7 + composition ────────────────────────────────────────────────

test('S6b §8 — gate I7 wasm §3.7 ; composition aval (le résultat est une table ordinaire)', () => {
  const data = mkData(12);
  for (const src of [
    'a = {k: close, v: volume}.toTable(2)\nb = {k: open, v: volume}.toTable(3)\nc = a.concat(b)\nplot c.k[0], c.count',
    'a = {k: close, v: volume}.toTable(3)\nb = {k: close, v: volume}.toTable(2)\nu = a.union(b)\nplot u.count',
    'a = {k: close, v: volume}.toTable(3)\nb = {k: close, v: volume}.toTable(2)\nx = a.except(b)\nplot x.count',
    't = {a: close, b: open}.toTable(2)\nm = t.unpivot([a, b], nm, vl)\nplot m.vl[0], m.count',
    't = {side: close, amt: volume}.toTable(4)\np = t.pivot(key: side, value: amt, columns: {x: 1, y: 2}, agg: mean, maxRows: 1)\nplot p.x[0], p.count',
  ]) {
    const dag = dagOf(src);
    runBoth(dag, data, src.split('\n').pop());
    const w = compileDagWasm(dag);
    assert.ok(w.ok, `gate I7 : ${src.split('\n').pop()} — ${w.ok ? '' : w.error}`);
    assert.equal(w.optDiag, undefined, 'optimiseur non écarté');
  }
  // composition : union → where → sortBy → groupBy (tout du long des tranches S3–S5)
  const r = runBoth(dagOf([
    'a = {k: close, v: volume}.toTable(2)',
    'b = {k: open, v: volume}.toTable(2)',
    'u = a.concat(b)',
    'w = u.where(u.k > 3)',
    's = w.sortBy((x) -> x.k)',
    'g = s.groupBy((x) -> x.k, maxGroups: 2).agg((q) -> { n: q.count() })',
    'plot g.key[0], g.n[0], g.count',
  ].join('\n')), data, 'compose');
  assert.ok(r.ok !== false, 'chaîne complète S3→S6 exécutée');
});
