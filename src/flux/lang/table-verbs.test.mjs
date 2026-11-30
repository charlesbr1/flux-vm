// src/flux/lang/table-verbs.test.mjs — pilier CALCUL S3 : les verbes §3.1-§3.3
// (projection/restructuration · sélection-par-masque · slice/limit).
//
//   §1 grounding par RÔLE : un IDENT-arg est un sélecteur [Proj] STATIQUE, jamais le
//      `close` ambiant ; erreurs précises (schéma listé)
//   §2 select / without / rename — ordre, re-câblage, collisions, réservés
//   §3 derive — étiquette FRAÎCHE, Col[N] ou broadcast, slots morts na, with-redéfinition
//   §4 where — masque length-préservant, live 0/1 TOTAL, na = FAUX, broadcast, délégation vec
//   §5 dropNa / distinct — is_some, survivant plus-bas-rang, clés na jamais égales, tombales
//   §6 take / dropFirst / slice — re-câblage de slots, count RE-compté (jamais min(count,k)),
//      bornes const strictes
//   §7 chaînes + def multi-instancié (classe R22-Z2) + UFCS ≡ direct
//   §8 @clock récepteur lié (loi sampled systématisée par tableParts)
//   §9 live ≡ batch + gate I7 wasm + budget
// Run : node --test --experimental-strip-types src/flux/lang/table-verbs.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, requiredAssets } from './dag.ts';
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
function mkData(n, { naAt = [] } = {}) {
  const time = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n),
    low = new Float64Array(n), close = new Float64Array(n), volume = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    time[i] = 1700000100 + i * 60;
    const v = 100 + ((i * 37) % 23) - ((i * 11) % 7);
    close[i] = naAt.includes(i) ? NaN : v;
    open[i] = v - 1; high[i] = v + 2; low[i] = v - 3;
    volume[i] = 1000 + ((i * 13) % 29);
  }
  return { time, open, high, low, close, volume };
}
const col = (r, s, c) => r.sinks[s].columns[c];
const T = 't = {c: close, o: open, v: volume}.toTable(3)\n';

// ── §1 grounding par RÔLE ───────────────────────────────────────────────────

test('S3 §1 — un IDENT-arg est un [Proj] STATIQUE : jamais le `close` ambiant, erreurs précises', () => {
  // la table n'a PAS de colonne `close` — l'ambiant existe pourtant : ErrField, pas [Var]
  assert.match(errsOf('t = {c: close}.toTable(3)\nplot select(t, close).c[0]'), /ErrField.*« close » absent du schéma \{ c \}/);
  assert.match(errsOf('t = {c: close}.toTable(3)\nplot without(t, close).c[0]'), /ErrField.*absent du schéma/);
  assert.match(errsOf('t = {c: close}.toTable(3)\nplot dropNa(t, close).c[0]'), /ErrField.*absent du schéma/);
  assert.match(errsOf('t = {c: close}.toTable(3)\nplot distinct(t, close).c[0]'), /ErrField.*absent du schéma/);
  // une EXPRESSION en position colonne-source : refusée (le rôle exige un IDENT nu)
  assert.match(errsOf(T + 'plot select(t, c + 1).c[0]'), /nom de COLONNE nu/);
  // live/count : plomberie, pas des colonnes de données
  assert.match(errsOf(T + 'plot select(t, live).live[0]'), /plomberie/);
});

// ── §2 select / without / rename ────────────────────────────────────────────

test('S3 §2 — select : sous-record DANS L\'ORDRE LISTÉ ; without : complément ; valeurs re-câblées à l\'octet', () => {
  const data = mkData(10);
  const r = runBoth(dagOf(T + 'plot select(t, v, c).v[2], t.v[2], without(t, o).c[1], t.c[1], select(t, v, c).count, t.count'), data, 'select');
  for (let i = 0; i < 10; i++) {
    assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `select re-câble v (barre ${i})`);
    assert.equal(u64(col(r, 0, 2))[i], u64(col(r, 0, 3))[i], `without garde c (barre ${i})`);
    assert.equal(u64(col(r, 0, 4))[i], u64(col(r, 0, 5))[i], `live/count portés tels quels (barre ${i})`);
  }
  assert.match(errsOf(T + 'plot select(t, c, c).c[0]'), /listée deux fois/);
  assert.match(errsOf(T + 'plot without(t, c, o, v).count'), /toutes les colonnes retirées/);
});

test('S3 §2b — rename : réétiquetage statique, collisions et réservés refusés', () => {
  const data = mkData(8);
  const r = runBoth(dagOf(T + 'r = rename(t, c: px)\nplot r.px[2], t.c[2]'), data, 'rename');
  for (let i = 0; i < 8; i++) assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `px ≡ c (barre ${i})`);
  assert.match(errsOf(T + 'plot rename(t, c: o).o[0]'), /étiquette finale « o » dupliquée/);
  assert.match(errsOf(T + 'plot rename(t, c: live).live[0]'), /réservé par la forme Table/);
  assert.match(errsOf(T + 'plot rename(t, zz: c).c[0]'), /ErrField.*absent du schéma/);
  assert.match(errsOf(T + 'plot rename(t, c).c[0]'), /ancien: nouveau/);
});

// ── §3 derive ───────────────────────────────────────────────────────────────

test('S3 §3 — derive : colonne FRAÎCHE (Col[N] par [ColLift]), slots morts na, broadcast scalaire', () => {
  const data = mkData(10);
  const r = runBoth(dagOf(T + 'd = derive(t, spread: t.c - t.o)\nplot d.spread[2], close - open, d.spread[0], d.count, t.count'), data, 'derive');
  for (let i = 0; i < 10; i++) {
    assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `spread[2] ≡ close−open (barre ${i})`);
    assert.equal(u64(col(r, 0, 3))[i], u64(col(r, 0, 4))[i], `count inchangé (barre ${i})`);
  }
  assert.ok(Number.isNaN(col(r, 0, 2)[0]), 'slot mort (warm-up) → na dans la colonne dérivée');
  // broadcast scalaire : chaque slot VIVANT porte la valeur COURANTE ; les morts na
  const r2 = runBoth(dagOf(T + 'd = derive(t, mark: close)\nplot d.mark[0], d.mark[2]'), data, 'derive-broadcast');
  assert.ok(Number.isNaN(col(r2, 0, 0)[1]), 'slot 0 mort à la barre 1 → na malgré le broadcast');
  assert.equal(col(r2, 0, 1)[4], data.close[4], 'slot courant = close courant');
  assert.equal(col(r2, 0, 0)[4], data.close[4], 'slot 0 vivant (barre ≥ 2) = close courant (broadcast)');
});

test('S3 §3b — derive vs with : étiquette fraîche EXIGÉE (le blocker §3.1) ; caps stricts', () => {
  assert.match(errsOf(T + 'plot derive(t, c: t.o).c[0]'), /existe déjà.*with/);
  assert.match(errsOf(T + 'plot derive(t, live: t.o).live[0]'), /réservé par la forme Table/);
  assert.match(errsOf(T + 'w = window(close, 4)\nplot derive(t, x: w).x[0]'), /cap 4 ≠ cap-ligne 3/);
  assert.match(errsOf(T + 'plot derive(t, x: t.c, y: t.o).x[0]'), /derive attend/);
  // with-redéfinition (le [With] gelé) reste la voie pour une colonne EXISTANTE
  const { errs } = compile(T + 'plot (t with { c: t.o }).c[2]');
  assert.deepEqual(errs, [], 'with { c: … } redéfinit une colonne existante');
});

// ── §4 where ────────────────────────────────────────────────────────────────

test('S3 §4 — where : masque length-préservant — colonnes na, live 0/1 TOTAL, count RE-compté', () => {
  const data = mkData(12);
  const r = runBoth(dagOf(T + 'f = where(t, t.c > t.o)\nplot f.c[2], f.live[2], f.count, f.v[2]'), data, 'where');
  for (let i = 0; i < 12; i++) {
    const keep = data.close[i] > data.open[i]; // slot courant : c > o à la barre i
    assert.equal(col(r, 0, 1)[i], keep ? 1 : 0, `live[2] TOTAL 0/1 (barre ${i})`);
    assert.ok(!Number.isNaN(col(r, 0, 2)[i]), `count jamais na (barre ${i})`);
    if (keep) assert.equal(col(r, 0, 0)[i], data.close[i], `gardé (barre ${i})`);
    else assert.ok(Number.isNaN(col(r, 0, 0)[i]) && Number.isNaN(col(r, 0, 3)[i]), `masqué → na TOUTES colonnes (barre ${i})`);
  }
});

test('S3 §4b — where : un masque na = FAUX ; live reste total sous données na', () => {
  const data = mkData(10, { naAt: [4] });
  const r = runBoth(dagOf(T + 'f = where(t, t.c > 0)\nplot f.live[2], f.count'), data, 'where-na');
  assert.equal(col(r, 0, 0)[4], 0, 'masque na (close na) = FAUX → slot mort');
  for (let i = 0; i < 10; i++) {
    assert.ok(col(r, 0, 0)[i] === 0 || col(r, 0, 0)[i] === 1, `live binaire (barre ${i})`);
    assert.ok(!Number.isNaN(col(r, 0, 1)[i]), `count total (barre ${i})`);
  }
});

test('S3 §4c — where broadcast scalaire + délégation vec (nom partagé) intacte', () => {
  const data = mkData(10);
  const r = runBoth(dagOf(T + 'f = where(t, close > open)\nplot f.count, t.count'), data, 'where-bcast');
  for (let i = 0; i < 10; i++) {
    const all = data.close[i] > data.open[i];
    assert.equal(col(r, 0, 0)[i], all ? col(r, 0, 1)[i] : 0, `tout-ou-rien par barre (barre ${i})`);
  }
  // vec.where via le nom partagé : récepteur VEC → sémantique vec (lambda), valeurs vec.where
  const r2 = runBoth(dagOf('w = window(close, 3)\nplot w.where((x) -> x > 100)[2], vec.where(w, (x) -> x > 100)[2]'), data, 'where-vec');
  for (let i = 0; i < 10; i++) assert.equal(u64(col(r2, 0, 0))[i], u64(col(r2, 0, 1))[i], `délégation ≡ qualifié (barre ${i})`);
  // la gate de masque tient en UFCS COMME en direct (le routage table-avant-vec, revue S3 :
  // sans lui, t.where(m) passait par la sig vec passe-plat et sautait la gate)
  assert.match(errsOf(T + 'plot t.where(t.c).count'), /masque Col<signal> attendu/);
  assert.match(errsOf(T + 'plot where(t, t.c).count'), /masque Col<signal> attendu/);
});

// ── §5 dropNa / distinct ────────────────────────────────────────────────────

test('S3 §5 — dropNa : les lignes à cellule ABSENTE meurent ; les autres intactes', () => {
  const data = mkData(10, { naAt: [3, 6] });
  const r = runBoth(dagOf(T + 'f = dropNa(t, c)\nplot f.live[2], f.c[2], f.count'), data, 'dropNa');
  for (let i = 0; i < 10; i++) {
    const dead = Number.isNaN(data.close[i]);
    assert.equal(col(r, 0, 0)[i], dead ? 0 : 1, `live[2] (barre ${i})`);
    assert.ok(!Number.isNaN(col(r, 0, 2)[i]), `count total (barre ${i})`);
  }
});

test('S3 §5b — distinct : survivant = PLUS BAS rang ; clés na jamais égales ; tombales inertes', () => {
  // données à valeurs RÉPÉTÉES contrôlées : close = [5,7,5,7,9,…] par construction
  const n = 8;
  const data = mkData(n);
  for (let i = 0; i < n; i++) { const v = [5, 7, 5, 7, 9, 5, 7, 9][i]; data.close[i] = v; data.open[i] = v - 1; data.high[i] = v + 2; data.low[i] = v - 3; }
  // table fenêtrée 4 : à la barre 3, colonne c = [5,7,5,7] → slots 2,3 dupliqués de 0,1
  const r = runBoth(dagOf('t = {c: close}.toTable(4)\nd = distinct(t, c)\nplot d.live[0], d.live[1], d.live[2], d.live[3], d.count, d.c[2]'), data, 'distinct');
  assert.deepEqual([col(r, 0, 0)[3], col(r, 0, 1)[3], col(r, 0, 2)[3], col(r, 0, 3)[3]], [1, 1, 0, 0], 'barre 3 : les 2 premiers survivent (plus bas rang)');
  assert.equal(col(r, 0, 4)[3], 2, 'count = 2 clés distinctes');
  assert.ok(Number.isNaN(col(r, 0, 5)[3]), 'dup masqué → na');
  // clés na : jamais égales (Kleene) — deux lignes na-clé survivent toutes deux
  const d2 = mkData(6, { naAt: [2, 3] });
  const r2 = runBoth(dagOf('t = {c: close}.toTable(2)\nd = distinct(t, c)\nplot d.count'), d2, 'distinct-na');
  assert.equal(col(r2, 0, 0)[3], 2, 'barre 3 : fenêtre [na, na] → 2 survivants (na ≠ na, Kleene)');
});

// ── §6 take / dropFirst / slice ─────────────────────────────────────────────

test('S3 §6 — take : cap min(N,k), count RE-COMPTÉ sur le masque pris (jamais min(count,k) — le fix §3.3)', () => {
  const data = mkData(8);
  const r = runBoth(dagOf('t = {c: close}.toTable(4)\nk = take(t, 2)\nplot k.count, k.c[0], k.c[1]'), data, 'take');
  // barre 1 : live = [0,0,1,1] → take(2) garde les slots 0,1 (morts) ⇒ count 0 (min(count,k) dirait 2 !)
  assert.equal(col(r, 0, 0)[1], 0, 'barre 1 : count RE-compté = 0');
  assert.equal(col(r, 0, 0)[7], 2, 'régime plein : 2');
  assert.ok(Number.isNaN(col(r, 0, 1)[1]), 'slot pris mort = na');
  // take(k > N) : cap = min(N,k) = N (jamais de slots fantômes)
  const r2 = runBoth(dagOf('t = {c: close}.toTable(3)\nplot take(t, 9).count, t.count'), data, 'take-min');
  for (let i = 0; i < 8; i++) assert.equal(u64(col(r2, 0, 0))[i], u64(col(r2, 0, 1))[i], `min(N,k) (barre ${i})`);
});

test('S3 §6b — dropFirst/slice : re-câblage de slots, bornes const STRICTES', () => {
  const data = mkData(8);
  const r = runBoth(dagOf('t = {c: close}.toTable(4)\nplot dropFirst(t, 2).c[0], t.c[2], slice(t, 1, 2).c[1], t.c[2], slice(t, 1, 2).count'), data, 'drop-slice');
  for (let i = 0; i < 8; i++) {
    assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `dropFirst décale (barre ${i})`);
    assert.equal(u64(col(r, 0, 2))[i], u64(col(r, 0, 3))[i], `slice(1,2)[1] = slot 2 (barre ${i})`);
    assert.ok(!Number.isNaN(col(r, 0, 4)[i]), `count total (barre ${i})`);
  }
  assert.match(errsOf('t = {c: close}.toTable(3)\nplot dropFirst(t, 3).count'), /≥ cap 3/);
  assert.match(errsOf('t = {c: close}.toTable(3)\nplot slice(t, 2, 2).count'), /> cap 3/);
  assert.match(errsOf('t = {c: close}.toTable(3)\nplot slice(t, close, 2).count'), /const-foldé/);
  const { errs } = compile('t = {c: close}.toTable(3)\nplot slice(t, 0, 3).count');
  assert.deepEqual(errs, [], 'slice(0, N) légal (identité)');
});

// ── §7 chaînes / defs / UFCS ────────────────────────────────────────────────

test('S3 §7 — chaîne where→derive→select→take : sémantique composée exacte', () => {
  const data = mkData(12);
  const r = runBoth(dagOf([
    't = {c: close, o: open, v: volume}.toTable(4)',
    'p = t.where(t.c > t.o).derive(spread: t.c - t.o).select(spread, v).take(3)',
    'plot p.count, p.spread[2], p.v[2]',
  ].join('\n')), data, 'chain');
  for (let i = 0; i < 12; i++) {
    const keepCur = data.close[i] > data.open[i];
    assert.ok(!Number.isNaN(col(r, 0, 0)[i]), `count total (barre ${i})`);
    if (i >= 3 && keepCur) assert.equal(col(r, 0, 1)[i], 1, `spread du slot courant-pris (barre ${i})`);
  }
});

test('S3 §r1 — fixes de revue : def-homonyme vec-std, derive ⊥, rename simultané, limit, derive positionnel', () => {
  const data = mkData(10);
  // M1 : un def homonyme d'un nom vec-std garde la main (where — et sortBy, le partagé de S4)
  const r = runBoth(dagOf('def where(v, k) = vec.mask(v, window(close > k, 2))\nplot where(window(close, 2), 100)[1]'), data, 'def-where');
  for (let i = 1; i < 10; i++) {
    const expect = data.close[i] > 100 ? data.close[i] : NaN;
    if (Number.isNaN(expect)) assert.ok(Number.isNaN(col(r, 0, 0)[i]), `def-where masque (barre ${i})`);
    else assert.equal(col(r, 0, 0)[i], expect, `def-where garde (barre ${i})`);
  }
  const r2 = runBoth(dagOf('def sortBy(a, b) = a + b\nplot sortBy(close, open)'), data, 'def-sortBy');
  assert.equal(col(r2, 0, 0)[3], data.close[3] + data.open[3], 'def sortBy scalaire honoré');
  // M2 : derive ⊥ refusé (recognition ≡ creation — pas de pseudo-table)
  assert.match(errsOf(T + 'plot derive(t, x: na).count'), /colonne de na \(⊥\)/);
  assert.match(errsOf(T + 'plot derive(t, x: vec.fill(3, na)).count'), /colonne de na \(⊥\)/);
  // m3 : rename SIMULTANÉ — même ensemble ⇒ même verdict, le swap est légal
  const { errs: e1 } = compile(T + 'plot rename(t, c: z, o: c).z[0]');
  const { errs: e2 } = compile(T + 'plot rename(t, o: c, c: z).z[0]');
  assert.deepEqual(e1, [], 'rename {c→z, o→c} légal (simultané)');
  assert.deepEqual(e2, [], 'même ensemble, autre ordre : même verdict');
  const rs = runBoth(dagOf(T + 'r = rename(t, c: o, o: c)\nplot r.c[2], t.o[2], r.o[2], t.c[2]'), data, 'rename-swap');
  for (let i = 0; i < 10; i++) {
    assert.equal(u64(col(rs, 0, 0))[i], u64(col(rs, 0, 1))[i], `swap : r.c ≡ t.o (barre ${i})`);
    assert.equal(u64(col(rs, 0, 2))[i], u64(col(rs, 0, 3))[i], `swap : r.o ≡ t.c (barre ${i})`);
  }
  // m4 : limit ≡ take (l'alias du doc §3.3)
  const rl = runBoth(dagOf('t = {c: close}.toTable(4)\nplot limit(t, 2).count, take(t, 2).count'), data, 'limit');
  for (let i = 0; i < 10; i++) assert.equal(u64(col(rl, 0, 0))[i], u64(col(rl, 0, 1))[i], `limit ≡ take (barre ${i})`);
  // m5 : la forme POSITIONNELLE du doc §2.4 — derive(t, tag, expr) ≡ derive(t, tag: expr)
  const rp = runBoth(dagOf(T + 'a = derive(t, s, t.c - t.o)\nb = derive(t, s: t.c - t.o)\nplot a.s[2], b.s[2]'), data, 'derive-pos');
  for (let i = 0; i < 10; i++) assert.equal(u64(col(rp, 0, 0))[i], u64(col(rp, 0, 1))[i], `positionnel ≡ labeled (barre ${i})`);
});

test('S3 §7b — def multi-instancié (classe R22-Z2) : chaque instance re-résout SES colonnes', () => {
  const data = mkData(10);
  const r = runBoth(dagOf([
    'def top2(x) = x.take(2)',
    'a = top2({c: close}.toTable(4))',
    'b = top2({q: volume, r: high}.toTable(3))',
    'plot a.c[1], b.q[1], b.r[0]',
  ].join('\n')), data, 'def-multi');
  assert.equal(col(r, 0, 1)[6], data.volume[5], 'b.q[1] = volume slot 1 (lag 1)');
});

test('S3 §7c — UFCS ≡ direct (mêmes octets, même graphe)', () => {
  const data = mkData(8);
  const a = dagOf(T + 'plot where(t, t.c > t.o).count, select(t, c).c[2], take(t, 2).count');
  const b = dagOf(T + 'plot t.where(t.c > t.o).count, t.select(c).c[2], t.take(2).count');
  assert.equal(a.nodes.length, b.nodes.length, 'même graphe');
  const ra = runBoth(a, data, 'direct'), rb = runBoth(b, data, 'ufcs');
  for (let c = 0; c < 3; c++) for (let i = 0; i < 8; i++) assert.equal(u64(col(ra, 0, c))[i], u64(col(rb, 0, c))[i], `col ${c} barre ${i}`);
});

// ── §8 @clock ───────────────────────────────────────────────────────────────

test('S3 §8 — @clock : verbe sur récepteur LIÉ ≡ inline (loi sampled par tableParts)', () => {
  const data = mkData(22);
  const r = runBoth(dagOf([
    'r = {c: close}',
    'plot (r.toTable(2)).take(1).c[0] @ "5m", ({c: close}.toTable(2)).take(1).c[0] @ "5m"',
  ].join('\n')), data, '@verbs');
  for (let i = 0; i < 22; i++) assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `lié ≡ inline (barre ${i})`);
});

// ── §9 I7 + budget ──────────────────────────────────────────────────────────

test('S3 §9 — gate I7 : la matrice des verbes compile en WASM byte-identique', () => {
  const data = mkData(16, { naAt: [7] });
  for (const src of [
    T + 'plot select(t, c, v).c[2], without(t, o).count',
    T + 'plot rename(t, c: px).px[1], derive(t, s: t.c - t.o).s[2]',
    T + 'plot where(t, t.c > t.o).count, dropNa(t, c).live[2]',
    't = {c: close}.toTable(4)\nplot distinct(t, c).count, take(t, 2).count, slice(t, 1, 2).c[0]',
  ]) {
    const dag = dagOf(src);
    runBoth(dag, data, src.split('\n').pop());
    const w = compileDagWasm(dag);
    assert.ok(w.ok, `gate I7 : ${src.split('\n').pop()} — ${w.ok ? '' : w.error}`);
    assert.equal(w.optDiag, undefined, 'optimiseur non écarté');
  }
});

test('S3 §9b — budget : distinct O(N²) sur toTable(12) vit sous MAX_NODES ; take = re-câblage quasi gratuit', () => {
  const d1 = dagOf('t = {c: close}.toTable(12)\nplot distinct(t, c).count');
  assert.ok(d1.nodes.length < MAX_NODES, `distinct(12) : ${d1.nodes.length} nœuds < ${MAX_NODES}`);
  const base = dagOf('t = {c: close}.toTable(8)\nplot t.count').nodes.length;
  const took = dagOf('t = {c: close}.toTable(8)\nplot take(t, 4).count').nodes.length;
  assert.ok(took - base < 12, `take : +${took - base} nœuds (re-câblage + re-compte seulement)`);
});
