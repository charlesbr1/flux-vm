// src/flux/lang/collections.test.mjs — T3 collections ANALYSE (§3.5/§4.6) : vec littéraux,
// [Index] (const + indice RUNTIME), window/fold/map/loop DÉPLIÉS au lowering, `?.` (SafeNav).
//
// Architecture prouvée : ZÉRO op runtime neuf — les HO se déplient en ops scalaires
// existantes (substitution de lambda), donc I7 (interp ≡ wasm) est hérité ; on prouve ici
// la SÉMANTIQUE (goldens + lois), le lockstep live ≡ batch, la gate, la totalité (bornes
// const, budget de nœuds, hors-borne → na) et la composition @clock / multi-actifs.
// Run : node --test --experimental-strip-types src/flux/lang/collections.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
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
const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
function runBoth(dag, data, what) {
  const r = runDag(dag, data);
  assert.ok(r.ok, `interp (${what}) : ${r.ok ? '' : r.error}`);
  const live = makeLive(dag);
  assert.ok(!('ok' in live), `live (${what})`);
  for (let i = 0; i < data.close.length; i++) {
    live.advance({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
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
function intData(n, { holes = false } = {}) {
  const d = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  for (let i = 0; i < n; i++) {
    d.time[i] = 1700000000 + i * 1200;
    d.close[i] = 100 + i; d.open[i] = 99 + i; d.high[i] = 102 + i; d.low[i] = 98 + i; d.volume[i] = 10;
    if (holes && i % 7 === 3) d.close[i] = NaN;
    if (holes && i % 11 === 5) { d.open[i] = NaN; d.high[i] = NaN; d.low[i] = NaN; d.close[i] = NaN; d.volume[i] = NaN; }
    if (holes && i % 13 === 8) d.close[i] = Infinity;
  }
  return d;
}

// ── §1 goldens de sémantique ────────────────────────────────────────────────

test('T3 §1 — fold(window)/n : somme chronologique dépliée (goldens entiers EXACTS) + na-parité vs sma', () => {
  const n = 24;
  const data = intData(n);
  const dag = dagOf('plot fold(window(close, 3), 0, (a, x) -> a + x) / 3, sma(close, 3)');
  const r = runBoth(dag, data, 'fold-sma');
  const [foldC, smaC] = r.sinks[0].columns;
  // valeurs entières petites : les DEUX chemins f64 sont exacts ⇒ égalité stricte
  for (let i = 0; i < n; i++) {
    if (i < 2) { assert.ok(Number.isNaN(foldC[i]), `warm-up délais (barre ${i})`); continue; }
    assert.equal(foldC[i], smaC[i], `fold(window,+)/n ≡ sma sur entiers (barre ${i})`);
  }
  // na-parité sur données trouées NaN : la fenêtre dépliée PROPAGE le na (arith), le
  // kernel sma rend na full-window — les motifs na coïncident. ⚠ ±Inf DIVERGE by design :
  // les ops pures propagent ∞ (fold → ±Inf), les kernels le traitent en TROU (sma → na) —
  // la divergence de classe documentée (±Inf = trou chez les natifs). Dataset NaN-only ici.
  const dh = intData(40, { holes: true });
  for (let i = 0; i < 40; i++) if (dh.close[i] === Infinity) dh.close[i] = 100 + i; // retire la zone ±Inf
  const rh = runBoth(dag, dh, 'fold-sma-holes');
  const [fh, sh] = rh.sinks[0].columns;
  for (let i = 0; i < 40; i++) {
    assert.equal(Number.isNaN(fh[i]), Number.isNaN(sh[i]), `motif na identique (barre ${i})`);
  }
  // …et le pin de la divergence ±Inf (consciente, jamais silencieuse)
  const di = intData(20);
  di.close[5] = Infinity;
  const ri = runBoth(dag, di, 'fold-sma-inf');
  assert.equal(ri.sinks[0].columns[0][6], Infinity, 'fold PROPAGE ∞ (ops pures)');
  assert.ok(Number.isNaN(ri.sinks[0].columns[1][6]), 'sma TROU sur ∞ (kernel)');
});

test('T3 §1b — window est CHRONOLOGIQUE (élément 0 = le plus ancien, n−1 = la barre courante)', () => {
  const data = intData(10);
  const dag = dagOf('w = window(close, 3)\nplot w[0], w[2], close[2]');
  const r = runBoth(dag, data, 'window-order');
  const [w0, w2, c2] = r.sinks[0].columns;
  for (let i = 2; i < 10; i++) {
    assert.equal(w0[i], c2[i], `w[0] ≡ close[2] (le plus ancien) — barre ${i}`);
    assert.equal(w2[i], data.close[i], `w[n−1] ≡ close (courant) — barre ${i}`);
  }
});

test('T3 §1c — map / loop / imbrication (goldens)', () => {
  const data = intData(16);
  const r = runBoth(dagOf('plot map(window(close, 2), (x) -> x * 2)[1], loop(4, close, (p) -> p * 0.5), loop(1, close, (p) -> p)'), data, 'map-loop');
  const [m1, l4, l0] = r.sinks[0].columns;
  for (let i = 1; i < 16; i++) {
    assert.equal(m1[i], data.close[i] * 2, `map ×2 (barre ${i})`);
    assert.equal(l4[i], data.close[i] * 0.0625, `loop 4 × 0.5 (barre ${i})`);
    assert.equal(l0[i], data.close[i], 'loop(1, x, id) ≡ x (cap min 1 — règle [Window] d’infer)');
  }
  // imbrication fold ∘ map ∘ window : Σ x² sur 3 barres (entiers exacts)
  const r2 = runBoth(dagOf('plot fold(map(window(close, 3), (x) -> x * x), 0, (a, x) -> a + x)'), data, 'fold-map');
  const c = r2.sinks[0].columns[0];
  for (let i = 2; i < 16; i++) {
    const want = data.close[i] ** 2 + data.close[i - 1] ** 2 + data.close[i - 2] ** 2;
    assert.equal(c[i], want, `Σx² (barre ${i})`);
  }
});

// ── §2 [Index] ──────────────────────────────────────────────────────────────

test('T3 §2 — [Index] : const résolu au lowering ; indice RUNTIME total (hors-borne/na/non-entier → na)', () => {
  const n = 12;
  const data = intData(n);
  // const : dans la borne = l'élément ; hors-borne = na STATIQUE
  const r = runBoth(dagOf('plot [close, open, hl2][1], [close, open][5]'), data, 'idx-const');
  for (let i = 0; i < n; i++) {
    assert.equal(r.sinks[0].columns[0][i], data.open[i]);
    assert.ok(Number.isNaN(r.sinks[0].columns[1][i]), 'hors-borne const → na');
  }
  // runtime : un knob 0..4 sur un vec de 3 — 2 = hl2 ; 3/4 = hors-borne → na
  const { prog, inf } = compile('k = input(2, 0..4)\nplot [close, open, hl2][k]');
  const res = lowerToDag(prog, inf);
  assert.ok(res.dag);
  const at = (kv) => {
    const kid = res.dag.nodes.find((nd) => nd.o.op === 'input').id;
    const rr = runDag(res.dag, data, new Map([[kid, kv]]));
    assert.ok(rr.ok);
    return rr.sinks[0].columns[0][6];
  };
  assert.equal(at(0), data.close[6]);
  assert.equal(at(2), (data.high[6] + data.low[6]) / 2);
  assert.ok(Number.isNaN(at(3)), 'hors-borne runtime → na');
  assert.ok(Number.isNaN(at(1.5)), 'indice non-entier → na (== exact)');
});

// ── §3 SafeNav ──────────────────────────────────────────────────────────────

test('T3 §3 — ?. ≡ projection dans le modèle scalaire (le na du record EST celui des champs)', () => {
  const data = intData(20);
  const a = runBoth(dagOf('bb = bollinger(close, 5)\nplot bb?.upper'), data, 'safenav');
  const b = runBoth(dagOf('bb = bollinger(close, 5)\nplot bb.upper'), data, 'nav');
  const ua = u64(a.sinks[0].columns[0]), ub = u64(b.sinks[0].columns[0]);
  for (let i = 0; i < 20; i++) assert.equal(ua[i], ub[i], `?. ≡ . (barre ${i})`);
});

// ── §4 gate I7 + hostiles ───────────────────────────────────────────────────

const PROGRAMS = [
  'plot fold(window(close, 3), 0, (a, x) -> a + x) / 3',
  'plot [close, open, hl2][1]',
  'k = input(2, 0..2)\nplot [close, open, hl2][k]',
  'plot map(window(close, 3), (x) -> x * 2)',
  'plot loop(4, close, (p) -> p * 0.5)',
  'plot fold(map(window(close, 4), (x) -> x * x), 0, (a, x) -> a + x)',
  'bb = bollinger(close, 5)\nplot bb?.upper',
  'plot fold(window(close, 3), 0, (a, x) -> a + x)@"1h"',
  'plot fold(window(ema(close, 3), 2), 0, (a, x) -> a + x)',
];

test('T3 §4 — live ≡ batch (hostiles) + gate I7 sur la matrice', () => {
  const dh = intData(60, { holes: true });
  for (const src of PROGRAMS) {
    const dag = dagOf(src);
    runBoth(dag, dh, src);
    const w = compileDagWasm(dag);
    assert.ok(w.ok, `gate : ${src} — ${w.ok ? '' : w.error}`);
    assert.equal(w.optDiag, undefined, `optimiseur : ${src}`);
  }
});

test('T3 §4b — composition @clock : window sous @ = fenêtre d’UNITÉS (golden)', () => {
  // barres 20 min, unités 1h de 3 barres — fold(window(close,3))@1h à la barre i =
  // somme des closes des 3 dernières UNITÉS CLOSES
  const data = intData(30);
  const r = runBoth(dagOf('plot fold(window(close, 3), 0, (a, x) -> a + x)@"1h"'), data, 'window@');
  const c = r.sinks[0].columns[0];
  // frontières : t0 = 1700000000 (offset 800 s dans l'heure) ⇒ commits aux barres 3, 6, 9…
  // closes d'unités = close[2], close[5], close[8], … ; 3 unités closes dès la barre 9
  for (let i = 0; i < 9; i++) assert.ok(Number.isNaN(c[i]), `warm-up unités (barre ${i})`);
  assert.equal(c[9], data.close[2] + data.close[5] + data.close[8]);
  assert.equal(c[12], data.close[5] + data.close[8] + data.close[11]);
});

// ── §5 rejets / totalité ────────────────────────────────────────────────────

test('T3 §5 — bornes CONST exigées, vec vide, arité de lambda, fold sur non-vec, budget §3.2.7', () => {
  const unsupOf = (src) => {
    const { prog, inf } = compile(src);
    const res = lowerToDag(prog, inf);
    assert.equal(res.dag, null, `dag null attendu : ${src}`);
    return res.unsupported.map((u) => u.what).join(' | ') + ' ' + res.diagnostics.map((d) => d.message).join(' | ');
  };
  assert.match(unsupOf('n = input(3, 1..10)\nplot fold(window(close, n), 0, (a, x) -> a + x)'), /window CONST/);
  assert.match(unsupOf('m = input(3, 1..10)\nplot loop(m, close, (p) -> p * 0.5)'), /loop CONST/);
  assert.match(unsupOf('plot loop(4, close, (p, q) -> p * 0.5)'), /paramètre/i);
  // budget de nœuds : un déroulé pathologique = [ErrTotal] NET, jamais un OOM
  {
    const { prog, inf } = compile('plot loop(9000, close, (p) -> p * 0.5 + close * 0.1)');
    const res = lowerToDag(prog, inf);
    assert.equal(res.dag, null);
    assert.ok(res.diagnostics.some((d) => d.code === 'ErrTotal'), 'budget §3.2.7');
  }
  // vec vide : unsup propre
  {
    const { tree } = parseFlux('plot [][0]');
    const prog = lowerProgram('plot [][0]', tree);
    const inf = inferProgram(prog);
    const res = lowerToDag(prog, inf);
    assert.equal(res.dag, null);
  }
});

// ── T4 : assert … at <barre> (sucre — select(bar.i == at, cond, na), na = PASS) ──

test('T4 — assert … at : la condition n’est exigée qu’à la barre donnée (na = PASS ailleurs)', () => {
  const data = intData(10);
  const dag = dagOf('assert close > 104 "close(6) > 104" at 6\nplot close');
  const r = runBoth(dag, data, 'assert-at');
  const a = r.sinks.find((k) => k.s === 'assert');
  assert.ok(a, 'sink assert présent');
  for (let i = 0; i < 10; i++) {
    if (i === 6) assert.equal(a.columns[0][i], 1, 'tient à la barre 6 (close=106 > 104)');
    else assert.ok(Number.isNaN(a.columns[0][i]), `vacuously PASS ailleurs (barre ${i})`);
  }
  // à une barre calculée + un échec RÉEL (close(2)=102 > 104 est FAUX ⇒ 0 à la barre 2)
  const dag2 = dagOf('assert close > 104 at 1 + 1\nplot close');
  const r2 = runBoth(dag2, data, 'assert-at-fail');
  const a2 = r2.sinks.find((k) => k.s === 'assert');
  assert.equal(a2.columns[0][2], 0, 'échec DÉFINITIF (0) à la barre visée');
  assert.ok(Number.isNaN(a2.columns[0][5]), 'na ailleurs');
  // gate I7 : le sucre est fait d'ops existantes
  const w = compileDagWasm(dag);
  assert.ok(w.ok, w.ok ? '' : w.error);
});

// ── D4 §6 : `with` — mise à jour fonctionnelle de record (lowering-only, [With] infer) ──

// égalité BYTE de deux colonnes (NaN canonique compris)
function assertColsEq(a, b, what) {
  const ua = u64(a), ub = u64(b);
  assert.equal(ua.length, ub.length, `${what} : longueurs`);
  for (let i = 0; i < ua.length; i++) assert.equal(ua[i], ub[i], `${what} (barre ${i})`);
}

test('D4 §6a — with : composition record + KERNEL-record (remplacement, champs non-cités intacts) + éclat plot', () => {
  const data = intData(24);
  // composition (keltner = record de composition) : middle remplacé, upper/lower INTACTS
  const rw = runBoth(dagOf('k = keltner(close, 5)\nplot (k with {middle: 0}).middle, (k with {middle: 0}).upper, (k with {middle: 0}).lower'), data, 'with-comp');
  const rb = runBoth(dagOf('k = keltner(close, 5)\nplot k.middle, k.upper, k.lower'), data, 'with-comp-base');
  for (let i = 0; i < 24; i++) assert.equal(rw.sinks[0].columns[0][i], 0, `champ cité remplacé (barre ${i})`);
  assertColsEq(rw.sinks[0].columns[1], rb.sinks[0].columns[1], 'upper intact');
  assertColsEq(rw.sinks[0].columns[2], rb.sinks[0].columns[2], 'lower intact');
  // KERNEL-record (bollinger) : champs projetés d'abord (proj), puis re-bundle
  const kw = runBoth(dagOf('bb = bollinger(close, 5)\nplot (bb with {upper: 0}).upper, (bb with {upper: 0}).lower'), data, 'with-kernel');
  const kb = runBoth(dagOf('bb = bollinger(close, 5)\nplot bb.lower'), data, 'with-kernel-base');
  for (let i = 0; i < 24; i++) assert.equal(kw.sinks[0].columns[0][i], 0, `upper remplacé (barre ${i})`);
  assertColsEq(kw.sinks[0].columns[1], kb.sinks[0].columns[0], 'lower intact (kernel)');
  // un record with-é TRACÉ s'éclate par champ, ordre du RECEVEUR conservé (kind-preserving)
  const sp = runBoth(dagOf('bb = bollinger(close, 5)\nplot (bb with {middle: 42})'), data, 'with-splat');
  const bs = runBoth(dagOf('bb = bollinger(close, 5)\nplot bb'), data, 'with-splat-base');
  assert.equal(sp.sinks[0].columns.length, 3, '3 colonnes (upper/middle/lower)');
  assertColsEq(sp.sinks[0].columns[0], bs.sinks[0].columns[0], 'splat upper intact');
  for (let i = 0; i < 24; i++) assert.equal(sp.sinks[0].columns[1][i], 42, 'splat middle remplacé');
  assertColsEq(sp.sinks[0].columns[2], bs.sinks[0].columns[2], 'splat lower intact');
  // plusieurs champs cités + valeur DÉRIVÉE du receveur : (bb with {upper: bb.lower}).upper ≡ bb.lower
  const iw = runBoth(dagOf('bb = bollinger(close, 5)\nplot (bb with {upper: bb.lower, middle: 7}).upper, (bb with {upper: bb.lower, middle: 7}).middle'), data, 'with-nest');
  assertColsEq(iw.sinks[0].columns[0], kb.sinks[0].columns[0], '(bb with {upper: bb.lower}).upper ≡ bb.lower');
  for (let i = 0; i < 24; i++) assert.equal(iw.sinks[0].columns[1][i], 7);
  // imbrication de with : ((k with {a}) with {b}) — les deux remplacements tiennent
  const nw = runBoth(dagOf('k = keltner(close, 5)\nplot ((k with {upper: 1}) with {lower: 2}).upper, ((k with {upper: 1}) with {lower: 2}).lower, ((k with {upper: 1}) with {lower: 2}).middle'), data, 'with-chain');
  const nb = runBoth(dagOf('k = keltner(close, 5)\nplot k.middle'), data, 'with-chain-base');
  for (let i = 0; i < 24; i++) { assert.equal(nw.sinks[0].columns[0][i], 1); assert.equal(nw.sinks[0].columns[1][i], 2); }
  assertColsEq(nw.sinks[0].columns[2], nb.sinks[0].columns[0], 'middle intact après chaîne');
});

test('D4 §6b — with sous @clock : le bundle se wrappe champ-par-champ à l’usage + gate I7', () => {
  const data = intData(30);
  // champ NON remplacé lu sous @ ≡ la projection nue sous @ (agg-last tenu, même chemin)
  const a = runBoth(dagOf('bb = bollinger(close, 5)\nplot (bb with {upper: 0}).middle@"1h"'), data, 'with@-kept');
  const b = runBoth(dagOf('bb = bollinger(close, 5)\nplot bb.middle@"1h"'), data, 'with@-kept-base');
  assertColsEq(a.sinks[0].columns[0], b.sinks[0].columns[0], '(bb with {…}).middle@1h ≡ bb.middle@1h');
  // champ remplacé par une SÉRIE chart lue sous @ ≡ la série elle-même sous @
  const c = runBoth(dagOf('bb = bollinger(close, 5)\nplot (bb with {upper: bb.lower}).upper@"1h"'), data, 'with@-repl');
  const d = runBoth(dagOf('bb = bollinger(close, 5)\nplot bb.lower@"1h"'), data, 'with@-repl-base');
  assertColsEq(c.sinks[0].columns[0], d.sinks[0].columns[0], '(bb with {upper: bb.lower}).upper@1h ≡ bb.lower@1h');
  // champ remplacé CONST : jamais resamplé (scalaire par-run)
  const e = runBoth(dagOf('bb = bollinger(close, 5)\nplot (bb with {upper: 3}).upper@"1h"'), data, 'with@-const');
  for (let i = 0; i < 30; i++) assert.equal(e.sinks[0].columns[0][i], 3);
  // gate I7 : le with est fait d'ops existantes (composition + kernel + @)
  for (const src of [
    'k = keltner(close, 5)\nplot (k with {middle: close}).middle, (k with {middle: close}).upper',
    'bb = bollinger(close, 5)\nplot (bb with {upper: bb.lower, middle: 7})',
    'bb = bollinger(close, 5)\nplot (bb with {upper: 0}).middle@"1h"',
  ]) {
    const w = compileDagWasm(dagOf(src));
    assert.ok(w.ok, `gate I7 : ${src} — ${w.ok ? '' : w.error}`);
    assert.equal(w.optDiag, undefined, `optimiseur : ${src}`);
  }
});

test('D4 §6c — with : rejets infer (champ absent / répété / non-record) — défense lowering jamais atteinte', () => {
  {
    const { errs } = compile('bb = bollinger(close, 5)\nplot (bb with {wat: 1}).upper');
    assert.ok(errs.some((d) => d.code === 'ErrField' && d.message.includes('ne crée pas de champ')), errs[0]?.message ?? 'aucune erreur');
  }
  {
    const { errs } = compile('bb = bollinger(close, 5)\nplot (bb with {upper: 1, upper: 2}).upper');
    assert.ok(errs.some((d) => d.code === 'ErrField' && d.message.includes('répété')), errs[0]?.message ?? 'aucune erreur');
  }
  {
    const { errs } = compile('plot (close with {upper: 1}).upper');
    assert.ok(errs.some((d) => d.code === 'ErrField'), errs[0]?.message ?? 'aucune erreur');
  }
  {
    const { errs } = compile('plot ([close, open] with {a: 1})[0]');
    assert.ok(errs.some((d) => d.code === 'ErrField'), 'with sur vec = ErrField (un vec n’est pas un record)');
  }
});

// ── pins de revue T3/T4 (F1 : at = indice de barre ; F2 : fold/map exigent le KIND vec) ──

test('T3/T4 revue — F1 : `at` dimensionné = ErrArg (plus de bar.i == price fantôme) ; F2 : map/fold sur record = unsup', () => {
  // F1 : un `at` prix est REJETÉ à l'infer (avant T4-fix il compilait et rapportait des
  // échecs fantômes là où bar.i == close coïncidait)
  {
    const { errs } = compile('assert close > 5 at close');
    assert.ok(errs.some((d) => d.code === 'ErrArg' && d.message.includes('indice de barre')), errs[0]?.message ?? 'aucune erreur');
  }
  {
    const { errs } = compile('assert close > 5 at 3'); // lit : ok
    assert.deepEqual(errs, []);
  }
  {
    const { errs } = compile('assert close > 5 at bar.i'); // barindex : ok (triviale mais typée)
    assert.deepEqual(errs, []);
  }
  // F2 : un record de COMPOSITION n'est pas un vec — unsup PROPRE (infer le typait
  // vec(record, 0) pendant que le dag itérait ses champs)
  {
    const { prog, inf } = compile('plot map(keltner(close, 20, 2), (x) -> x)');
    const res = lowerToDag(prog, inf);
    assert.equal(res.dag, null);
    assert.ok(res.unsupported.some((u) => u.what.includes('attend un vec')), JSON.stringify(res.unsupported));
  }
  {
    const { prog, inf } = compile('plot fold({a: close, b: open}, 0, (a, x) -> a + x)');
    const res = lowerToDag(prog, inf);
    assert.equal(res.dag, null);
    assert.ok(res.unsupported.some((u) => u.what.includes('attend un vec')));
  }
});
