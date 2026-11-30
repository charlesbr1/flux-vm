// ─────────────────────────────────────────────────────────────────────────────
// S11 — les recettes TABLEUR §7 + les KILLERS §8 en TESTS EXÉCUTABLES sur la
// surface scellée S1-S10. Tranche TEST-ONLY (précédent S8 : ZÉRO ligne moteur).
//
// Adaptations documentées (kickoff S11 (c), handoff) : KILLER #1 sans colonne
// string (clé numérique + series(id)) et vwap = agg{sp,sv} puis derive sp/sv
// (le corps agg S5 = UN réducteur par champ) ; KILLER #3 = la part ANALYSE
// (le tableur réactif complet = plan APP, §7 L389) ; le cycle Excel est
// INEXPRIMABLE as-built (liaison séquentielle) — plus fort que « détecté ».
// ─────────────────────────────────────────────────────────────────────────────
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, requiredAssets } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { compileDagWasm } from './wasm.ts';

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
// données par défaut : close = [100, 110, 104, 114, 108, 95], volume = [1000, 1013, 1026, 1010, 1023, 1007]

// ── §1 SUM / AVERAGE — blank-skipping (§7 L393) ─────────────────────────────

test('S11 §1 — SUM/AVERAGE : dropNa PROMEUT le na-de-valeur en tombale, réducteur gaté-live ; groupe vide → na (#DIV/0) ; vec nu PROPAGE (anti-recette)', () => {
  const data = mkData(6);
  const r = runBoth(dagOf([
    // cellules c aux barres 2..5 (fenêtre 4 à la barre 5) : close[4] = [na, na, 100, 110]
    't = {c: close[4], v: volume}.toTable(4)',
    's = t.dropNa(c).groupBy((r) -> 1, maxGroups: 1).agg((g) -> { s: g.c.sum(), m: g.c.mean(), n: g.count() })',
    // groupe VIDE (critère jamais vrai) → cellule na — le #DIV/0!/na d'Excel, jamais 0
    'e = t.where(t.v > 99999).groupBy((r) -> 1, maxGroups: 1).agg((g) -> { s: g.c.sum() })',
    // ANTI-RECETTE (§7 : « PAS vec.sum nu ») : le na-de-valeur PROPAGE (A8) — rendrait na
    'anti = fold(window(close[4], 4), 0, (a, x) -> a + x)',
    'plot s.s[0], s.m[0], s.n[0], e.s[0], anti',
  ].join('\n')), data, 'sum-average');
  const b = 5;
  eqNa(col(r, 0, 0)[b], 210, 'SUM saute les blancs (100 + 110)');
  eqNa(col(r, 0, 1)[b], 105, 'AVERAGE divise par le compte des PRÉSENTS (2)');
  eqNa(col(r, 0, 2)[b], 2, 'count des présents');
  eqNa(col(r, 0, 3)[b], NaN, 'groupe vide → na (parité #DIV/0!, jamais 0)');
  eqNa(col(r, 0, 4)[b], NaN, 'anti-recette : le fold nu PROPAGE le na (A8) — la voie TABLE est OBLIGATOIRE');
});

test('S11 §1b — observation design (kickoff (d)) : g.c.sum() ÷ g.count() TYPE α (D÷sans-dim, A2) et VAUT la moyenne live-gatée', () => {
  // la note §7 L393 (« typerait α÷osc = ErrDim, aucune arête D÷osc ») est INEXACTE vs
  // l'as-built (kinds L829) ET §6 L357 (pv÷ratio→pv) — remontée owner ; le POSITIF :
  const s1 = kindOf('t = {c: close, v: volume}.toTable(4)\nq = t.groupBy((r) -> 1, maxGroups: 1).agg((g) -> { s: g.c.sum(), n: g.count() })\nm = q.s[0] / q.n[0]\nplot m', 'm');
  assert.ok(s1.includes('m: price'), `sum÷count → price (A2 : D ÷ sans-dim → D) — reçu ${s1}`);
  const data = mkData(6);
  const r = runBoth(dagOf([
    't = {c: close, v: volume}.toTable(4)',
    'q = t.groupBy((r) -> 1, maxGroups: 1).agg((g) -> { s: g.c.sum(), n: g.count(), m: g.c.mean() })',
    'plot q.s[0] / q.n[0], q.m[0]',
  ].join('\n')), data, 'sum-div-count');
  eqNa(col(r, 0, 0)[5], col(r, 0, 1)[5], 'sum/count ≡ mean (live-gaté des deux côtés) — mean() reste la voie canonique');
});

// ── §2 SUMIF / COUNTIF / AVERAGEIF (§7 L393) ────────────────────────────────

test('S11 §2 — SUMIF/SUMIFS/COUNTIF/AVERAGEIF : where pose live=0, dropNa étend aux blancs du sum-range (parité Excel)', () => {
  const data = mkData(6);
  const r = runBoth(dagOf([
    // rows barres 2..5 : k = [1026, 1010, 1023, 1007], c = [104, 114, 108, 95]
    't = {k: volume, c: close}.toTable(4)',
    'si = t.where(t.k > 1015).dropNa(c).groupBy((r) -> 1, maxGroups: 1).agg((g) -> { s: g.c.sum() })',
    'ci = t.where(t.k > 1015).groupBy((r) -> 1, maxGroups: 1).agg((g) -> { c: g.count() })',
    'ai = t.where(t.k > 1015).dropNa(c).groupBy((r) -> 1, maxGroups: 1).agg((g) -> { a: g.c.mean() })',
    // SUMIFS = chaîne de where (critères ANDés par masques successifs)
    'ss = t.where(t.k > 1015).where(t.c > 105).dropNa(c).groupBy((r) -> 1, maxGroups: 1).agg((g) -> { s: g.c.sum() })',
    // blancs du SUM-RANGE ignorés mais lignes matchantes COMPTÉES : c2 = close[4] = [na, na, 100, 110]
    't3 = {k: volume, c2: close[4]}.toTable(4)',
    'sb = t3.where(t3.k > 1008).dropNa(c2).groupBy((r) -> 1, maxGroups: 1).agg((g) -> { s: g.c2.sum() })',
    'cb = t3.where(t3.k > 1008).groupBy((r) -> 1, maxGroups: 1).agg((g) -> { c: g.count() })',
    'plot si.s[0], ci.c[0], ai.a[0], ss.s[0], sb.s[0], cb.c[0]',
  ].join('\n')), data, 'sumif');
  const b = 5;
  eqNa(col(r, 0, 0)[b], 212, 'SUMIF k>1015 : 104 + 108');
  eqNa(col(r, 0, 1)[b], 2, 'COUNTIF (sans dropNa du sum-range)');
  eqNa(col(r, 0, 2)[b], 106, 'AVERAGEIF = 212/2');
  eqNa(col(r, 0, 3)[b], 108, 'SUMIFS (2 critères ANDés) : 108 seul');
  eqNa(col(r, 0, 4)[b], 100, 'SUMIF avec blancs du sum-range IGNORÉS (100 seul — na des barres 2-3 exclus)');
  eqNa(col(r, 0, 5)[b], 3, 'COUNTIF compte les lignes MATCHANTES (3), blancs inclus — la différence Excel SUMIF/COUNTIF');
});

// ── §3 VLOOKUP exact + range-match floorJoin (§7 L393) ──────────────────────

test('S11 §3 — VLOOKUP nu = equi-join Left maxFanout:1 (Truncate garde la 1ʳᵉ, na = #N/A) ; paliers = floorJoin', () => {
  const data = mkData(6);
  const r = runBoth(dagOf([
    // left keys (barres 3..5) = [114, 108, 95] ; right keys = close[1] = [104, 114, 108], b = open = [113, 107, 94]
    'lt = {k: close, a: volume}.toTable(3)',
    'rt = {k: close[1], b: open}.toTable(3)',
    'vl = lt.join(rt, key: k, maxFanout: 1, kind: Left)',
    // clé droite DUPLIQUÉE (k constant 114) → Truncate par défaut = garde la 1ʳᵉ ligne droite
    'r2 = {k: 114, b: volume}.toTable(3)',
    'vd = lt.join(r2, key: k, maxFanout: 1, kind: Left)',
    'plot vl.b[0], vl.b[1], vl.b[2], vd.b[0], vd.b[2]',
  ].join('\n')), data, 'vlookup');
  const b = 5;
  eqNa(col(r, 0, 0)[b], 107, 'VLOOKUP 114 → 107 (correspondance EXACTE)');
  eqNa(col(r, 0, 1)[b], 94, 'VLOOKUP 108 → 94');
  eqNa(col(r, 0, 2)[b], NaN, 'VLOOKUP 95 → na (#N/A, aucune correspondance)');
  eqNa(col(r, 0, 3)[b], 1010, 'clé dupliquée → Truncate GARDE LA 1ʳᵉ (plus petit rang droit — parité Excel, silencieux)');
  eqNa(col(r, 0, 4)[b], NaN, 'ligne 95 : toujours na');
});

test('S11 §3b — range-match (tranches d\'impôt) : VLOOKUP(…, TRUE) ≡ floorJoin sur clé TRIÉE ; sous le 1er palier → na', () => {
  const data = mkData(6, [10, 20, 30, 40, 50, 60]);
  const r = runBoth(dagOf([
    // paliers (barres 3..5) : k = [40, 50, 60], rate = open = [39, 49, 59]
    'rt = {k: close, rate: open}.toTable(3)',
    // requêtes : close − 5 = [45, 55] (barres 4..5) → floors 40, 50 → rates 39, 49
    'q1 = {k: close - 5, z: volume}.toTable(2)',
    'f1 = q1.floorJoin(rt, key: k, take: rate)',
    // requêtes SOUS le premier palier : close − 45 = [5, 15] → na (pas de floor)
    'q2 = {k: close - 45, z: volume}.toTable(2)',
    'f2 = q2.floorJoin(rt, key: k, take: rate)',
    'plot f1.rate[0], f1.rate[1], f2.rate[0], f2.rate[1]',
  ].join('\n')), data, 'brackets');
  const b = 5;
  eqNa(col(r, 0, 0)[b], 39, 'palier : 45 → floor 40 → taux 39');
  eqNa(col(r, 0, 1)[b], 49, 'palier : 55 → floor 50 → taux 49');
  eqNa(col(r, 0, 2)[b], NaN, 'sous le 1er palier → na (jamais un taux inventé)');
  eqNa(col(r, 0, 3)[b], NaN, 'idem');
});

// ── §4 adressage cellule + derive (§7 L391/L393) ────────────────────────────

test('S11 §4 — cellule = g.px[i] : OOB → na (JAMAIS #REF!) ; ajout de colonne = derive (kind vrai pv)', () => {
  const s1 = kindOf('t = {c: close, v: volume}.toTable(4)\nd = derive(t, tot: t.c * t.v)\nplot d.tot[0] == d.tot[0] ? 1 : 0', 'd');
  assert.ok(s1.includes('tot:') && s1.includes('pv'), `derive tot = price×volume → pv — reçu ${s1}`);
  const data = mkData(6);
  const r = runBoth(dagOf([
    't = {c: close, v: volume}.toTable(4)',
    'd = derive(t, tot: t.c * t.v)',
    'plot t.c[99], t.c[0], d.tot[3]',
  ].join('\n')), data, 'cells');
  const b = 5;
  eqNa(col(r, 0, 0)[b], NaN, 'OOB [99] → na (jamais #REF!)');
  eqNa(col(r, 0, 1)[b], 104, 'cellule [0] = plus ancienne de la fenêtre (barre 2)');
  eqNa(col(r, 0, 2)[b], 95 * 1007, 'derive tot[3] = c·v de la barre 5');
});

// ── §5 cycle / itératif licite (§7 L397, KILLER #3 part analyse) ────────────

test('S11 §5 — référence circulaire INEXPRIMABLE (erreur compile propre) ; look-ahead → ErrCausal ; itératif licite = scan sous délai-unité', () => {
  // le cycle Excel : auto-référence → diagnostic PROPRE au compile (liaison séquentielle —
  // plus fort que « détecté » : inexprimable), jamais un 0 propagé
  assert.match(errsOf('a = a + 1\nplot a'), /ErrUnbound|inconnu/);
  assert.match(errsOf('plot close[-1]'), /ErrCausal|négatif|futur/);
  // itératif licite : le cycle TRAVERSE un délai (scan) — règle Lustre
  const data = mkData(6);
  const r = runBoth(dagOf('acc = scan(0, (prev) -> prev + close)\nplot acc'), data, 'scan-cumsum');
  eqNa(col(r, 0, 0)[5], 631, 'cumul par scan : Σ close = 631');
});

// ── §6 KILLER #1 — spread cross-actif REFUSÉ, vwap fusionné (§8) ────────────

function mkMulti(n) {
  const base = mkData(n);
  const asset = (closes) => {
    const time = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n),
      low = new Float64Array(n), close = Float64Array.from(closes), volume = new Float64Array(n);
    for (let i = 0; i < n; i++) { time[i] = base.time[i]; open[i] = closes[i] - 1; high[i] = closes[i] + 1; low[i] = closes[i] - 2; volume[i] = 500 + i; }
    return { time, open, high, low, close, volume };
  };
  return { ...base, assets: {
    'BTC-USD': asset([100, 101, 102, 103, 104, 105]),
    'ETH-USD': asset([200, 199, 198, 197, 196, 195]),
    'BTC-EUR': asset([90, 91, 92, 93, 94, 95]),
  } };
}

test('S11 §6 — KILLER #1 : spread BTC−ETH → ErrDim AU COMPILE (actifs ET devises), ratio/fx admis, vwap pv÷volume→price live-gaté', () => {
  // le bug que Pandas/Polars/q laissent passer EN SILENCE — refusé au compile
  assert.match(errsOf('plot series("BTC-USD").close - series("ETH-USD").close'), /ErrDim|±/);
  assert.match(errsOf('plot series("BTC-USD").close - series("BTC-EUR").close'), /ErrDim|±|devise/);
  // les formes LÉGITIMES : cross-rate et taux de change
  const s1 = kindOf('x = series("BTC-USD").close / series("ETH-USD").close\nplot x', 'x');
  assert.ok(s1.includes('x: ratio'), `cross-rate → ratio sans-dimension — reçu ${s1}`);
  const s2 = kindOf('x = series("BTC-USD").close / series("BTC-EUR").close\nplot x', 'x');
  assert.ok(s2.includes('fx[USD/EUR]'), `même base, quotes ≠ → fx[USD/EUR] (taux de change, A9) — reçu ${s2}`);
  // vwap : kind price PAR CONSTRUCTION (pv ÷ volume) — adaptation kickoff (c) : le corps agg
  // S5 = UN réducteur par champ ⇒ agg{sp, sv} puis derive sp/sv (mêmes lois, même fusion)
  // NB : p·s exige le volume du MÊME actif — price[BTC,USD] × volume(chart) → ErrDim
  // (la gate de tags A9 refuse le money-flow cross-actif : la sûreté #1 travaille ICI aussi)
  const prog = [
    'b = series("BTC-USD").close',
    't = {k: b >= 103 ? 1 : 0, p: b, s: series("BTC-USD").volume}.toTable(6)',
    'd = derive(t, pv: t.p * t.s)',
    'a = d.groupBy((r) -> r.k, maxGroups: 2).agg((g) -> { sp: g.pv.sum(), sv: g.s.sum() })',
    'v = derive(a, vwap: a.sp / a.sv)',
    'plot v.vwap[0], v.vwap[1]',
  ].join('\n');
  const sv = kindOf(prog, 'v');
  // pv[USD] ÷ volume[BTC] → price[BTC,USD] — la RECOMPOSITION de tags A9 (base du dénominateur,
  // quote du numérateur) : plus fort que le killer ne le demande
  assert.ok(sv.includes('vwap: vec(price[BTC,USD]'), `vwap = pv÷volume → price[BTC,USD] (sûreté §8 #1 + A9) — reçu ${sv}`);
  const data = mkMulti(6);
  const r = runBoth(dagOf(prog), data, 'vwap');
  // groupes en ordre CANONIQUE de clé (0 puis 1) ; volume BTC = [500..505] (mkMulti)
  const vol = [500, 501, 502, 503, 504, 505];
  const px = [100, 101, 102, 103, 104, 105];
  const grp = (lo, hi) => {
    let sp = 0, sv2 = 0;
    for (let i = lo; i <= hi; i++) { sp += px[i] * vol[i]; sv2 += vol[i]; }
    return sp / sv2;
  };
  eqNa(col(r, 0, 0)[5], grp(0, 2), 'vwap groupe k=0 (100..102)');
  eqNa(col(r, 0, 1)[5], grp(3, 5), 'vwap groupe k=1 (103..105)');
});

// ── §7 KILLER #2 — asof SANS look-ahead (§8) ────────────────────────────────

test('S11 §7 — KILLER #2 : asofJoin = pointeur floor-contenant (I2) — jamais le futur, na avant la 1ʳᵉ obs, AUCUN paramètre direction', () => {
  const data = mkData(8);
  const r = runBoth(dagOf([
    // gauche fenêtre 5, droite fenêtre 2 : les gauches PLUS VIEILLES que la plus vieille
    // droite n\'ont AUCUNE obs ≤ → na (« na avant la 1ère obs ») ; jamais une obs future
    'stock = {t: time, c: close}.toTable(5)',
    'idx = {t: time, ic: open}.toTable(2)',
    'al = stock.asofJoin(idx, key: t, take: ic)',
    'plot al.ic[0], al.ic[1], al.ic[2], al.ic[3], al.ic[4]',
  ].join('\n')), data, 'asof-causal');
  const b = 7; // fenêtre gauche = barres 3..7 ; droites vivantes = barres 6..7
  eqNa(col(r, 0, 0)[b], NaN, 'barre 3 : AUCUNE obs d\'indice ≤ → na (jamais la future)');
  eqNa(col(r, 0, 1)[b], NaN, 'barre 4 : idem');
  eqNa(col(r, 0, 2)[b], NaN, 'barre 5 : idem');
  eqNa(col(r, 0, 3)[b], data.open[6], 'barre 6 : sa propre obs (≤, la plus récente)');
  eqNa(col(r, 0, 4)[b], data.open[7], 'barre 7 : idem');
  // PAS de paramètre direction à se tromper (le merge_asof direction="nearest" de Pandas)
  assert.match(errsOf('s = {t: time, c: close}.toTable(3)\ni = {t: time, x: open}.toTable(2)\nplot s.asofJoin(i, key: t, take: x, direction: 1).x[0]'), /direction|label|inconnu/);
});

// ── §8 KILLER #3 — part ANALYSE : topo/CSE, byte-identité, gates decimal (§8) ─

test('S11 §8 — KILLER #3 (part analyse) : diamant CSE 3-moteurs byte-identique, gate décimale propre — la feuille exacte vit au plan APP', () => {
  const data = mkData(6);
  // diamant de dépendances (la topologie glitch-free du recalcul §7 L396)
  const dag = dagOf('a2 = close * 2\nb2 = a2 + 1\nc2 = a2 + 2\nd2 = b2 + c2\nplot d2, b2');
  const r = runBoth(dag, data, 'diamond');
  eqNa(col(r, 0, 0)[5], 95 * 4 + 3, 'diamant : d2 = 4·close + 3');
  const w = compileDagWasm(dag);
  assert.ok(w.ok, `wasm : ${w.ok ? '' : w.error}`);
  assert.equal(w.optDiag, undefined, 'optimiseur non écarté');
  // NIT r2 (plié au seal) : le wasm EXÉCUTÉ et byte-comparé — « 3-moteurs » test-vrai
  const wr = w.mod.run(data);
  for (let s = 0; s < r.sinks.length; s++) {
    for (let c = 0; c < r.sinks[s].columns.length; c++) {
      const wa = u64(wr.sinks[s].columns[c]), ib = u64(col(r, s, c));
      for (let i = 0; i < wa.length; i++) assert.equal(wa[i], ib[i], `wasm≡interp sink ${s} col ${c} barre ${i}`);
    }
  }
  // NIT r3 (plié au seal) : la ligne SOTA « Sûreté représentation » (§8 L434) — f64+decimal
  // → ErrRepr AU COMPILE (la dernière ligne de sûreté du tableau killer non-pinnée)
  assert.match(errsOf('plot close + 1.5d'), /ErrRepr|représentation/i);
  // decimal : la gate est PROPRE côté analyse — au LOWERING (ceinture, jamais un octet faux)
  // (la feuille decimal(2) exacte + journal/undo = plan APP §7, hors-campagne)
  const { prog, inf } = compile('t = {c: 1.50d}.toTable(2)\nplot t.c[0]');
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag, null, 'colonne décimale : dag null (ceinture lowering)');
  const msg = res.unsupported.map((u) => u.what).join(' ') + ' ' + res.diagnostics.map((d) => d.message).join(' ');
  assert.match(msg, /décimal|toFloat/i);
});

// ── §9 KILLER #4 — bêta glissant cross-actif causal (§8) ────────────────────

test('S11 §9 — KILLER #4 : rollOls(returns(ALT), returns(BTC), 60) → ratio ; β = 2 exact sur relation quadratique ; warmup na honnête', () => {
  const n = 70;
  const closes = new Float64Array(n);
  closes[0] = 100;
  for (let i = 1; i < n; i++) closes[i] = closes[i - 1] * (1 + 0.005 * ((i % 5) - 2));
  const alt = Float64Array.from(closes, (v) => (v * v) / 100); // ln(alt_t/alt_s) = 2·ln(x_t/x_s) EXACT en réels
  const base = mkData(n, Array.from(closes));
  const at = (cl) => {
    const time = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n),
      low = new Float64Array(n), close = Float64Array.from(cl), volume = new Float64Array(n);
    for (let i = 0; i < n; i++) { time[i] = base.time[i]; open[i] = cl[i]; high[i] = cl[i]; low[i] = cl[i]; volume[i] = 1; }
    return { time, open, high, low, close, volume };
  };
  const data = { ...base, assets: { 'ALT-USD': at(alt) } };
  const prog = 'beta = fin.rollOls(returns(series("ALT-USD").close), returns(close), 60)\nplot beta';
  const s1 = kindOf(prog, 'beta');
  assert.ok(s1.includes('beta: ratio'), `KILLER #4 : returns ⇒ osc, covar = osc×osc → num, num÷num → ratio (§6) — reçu ${s1}`);
  const r = runBoth(dagOf(prog), data, 'killer4');
  eqNa(col(r, 0, 0)[30], NaN, 'warmup (fenêtre 60 incomplète) → na — no-repaint hérité, jamais un β partiel');
  assert.ok(Math.abs(col(r, 0, 0)[n - 1] - 2) < 1e-8, `β = 2 (relation quadratique exacte) — reçu ${col(r, 0, 0)[n - 1]}`);
});

// ── §10 folds r1 (S11) : money-flow pinné, bornes exactes, bit-mean, OOB négatif/runtime ──

test('S11 §10 — folds r1 : money-flow cross-actif REFUSÉ pinné (m1), price+volume en-cellule (n4), floorJoin au SEUIL exact (n3), OOB négatif/runtime (n2)', () => {
  // m1 : la découverte §6 ASSERTÉE — le money-flow cross-actif est REFUSÉ (classe S5 mulClass)
  assert.match(errsOf('plot series("BTC-USD").close * volume'), /ErrDim/);
  assert.match(errsOf('plot series("BTC-USD").close * series("ETH-USD").volume'), /ErrDim/);
  // n4 : l'exemple canonique §7 L393 en-cellule — price+volume → ErrDim (liseré rouge)
  assert.match(errsOf('plot close + volume'), /ErrDim/);
  assert.match(errsOf('t = {p: close, q: volume}.toTable(3)\nplot derive(t, x: t.p + t.q).x[0]'), /ErrDim/);
  const data = mkData(6, [10, 20, 30, 40, 50, 60]);
  const r = runBoth(dagOf([
    // n3 : requête EXACTEMENT au seuil → floor-CONTENANT (≤) pick le seuil (une mutation < → na)
    'rt = {k: close, rate: open}.toTable(3)',
    'q3 = {k: close - 10, z: volume}.toTable(2)',
    'f3 = q3.floorJoin(rt, key: k, take: rate)',
    // n2 : OOB NÉGATIF → na (jamais #REF!, jamais un wrap) + index RUNTIME résolu
    't = {c: close, v: volume}.toTable(4)',
    'idx = volume > 0 ? 2 : 0',
    'plot f3.rate[0], f3.rate[1], t.c[0 - 1], t.c[idx]',
  ].join('\n')), data, 'folds-r1');
  const b = 5;
  eqNa(col(r, 0, 0)[b], 39, 'requête 40 == seuil 40 → taux 39 (floor-CONTENANT ≤)');
  eqNa(col(r, 0, 1)[b], 49, 'requête 50 == seuil 50 → taux 49');
  eqNa(col(r, 0, 2)[b], NaN, 'OOB négatif [-1] → na (jamais #REF!)');
  eqNa(col(r, 0, 3)[b], 50, 'index RUNTIME [2] → cellule (barre 4 = 50)');
});
