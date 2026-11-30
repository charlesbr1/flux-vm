// src/flux/lang/collections-tree.test.mjs — S3 flux-collections : Tree (node-pool T1 amendé)
// S3.0 : kind {k:'tree';el;n} + treillis N-RIGIDE (déviation vec voulue, patron map/set S2.0),
// cellules e{i}@{c} + fc{i}@/ns{i}@/rt@/fh@ (liens à @ TERMINAL, injectivité F5 motif (4) ;
// T1 AMENDÉ : fc des slots LIBRES = na = bit de vivacité O(1), lu RAW — plan S3-TREE-PLAN §0),
// marqueur empty@tree@N, signature structurelle, resolveKind Tree(κ, N).
// Run : node --test --experimental-strip-types src/flux/lang/collections-tree.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { compileDagWasm } from './wasm.ts';
import {
  kindEq, leq, join, meet, showKind,
  TOP, BOT, NUM, PRICE, LIT, CLOCK, vec, record,
} from './kinds.ts';
import {
  cellCountOf, treeCellNames, emptyMarkerName, parseEmptyMarker, containerSigOf,
} from './collections.ts';

const TREE = (el, n) => ({ k: 'tree', el, n });

function compile(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse : ${src}`);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  return { prog, inf, errs: inf.diagnostics.filter((d) => d.severity === 'error') };
}
function inferErrsOf(src) {
  const { errs } = compile(src);
  assert.ok(errs.length > 0, `infer devait rejeter : ${src}`);
  return errs.map((d) => `[${d.code}] ${d.message}`).join(' | ');
}
function cleanDecl(src) {
  const { errs } = compile(src + '\nplot close');
  assert.deepEqual(errs, [], `décl attendue propre : ${src}`);
}
function unsupOf(src) {
  const { prog, inf, errs } = compile(src);
  assert.deepEqual(errs, [], `infer : ${src}`);
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag, null, `dag null attendu : ${src}`);
  return res.unsupported.map((u) => u.what).join(' | ') + ' ' + res.diagnostics.map((d) => d.message).join(' | ');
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
function assertColBytes(got, want, what) {
  const ug = u64(got), uw = u64(want);
  assert.equal(ug.length, uw.length, `${what} : longueurs`);
  for (let i = 0; i < ug.length; i++) assert.equal(ug[i], uw[i], `${what} (barre ${i}) : ${got[i]} ≠ ${want[i]}`);
}
/** harnais 3 moteurs u64 (copie EXACTE du harnais map-set — batch ≡ live ≡ wasm au byte). */
function run3(dag, data, what) {
  const r = runDag(dag, data);
  assert.ok(r.ok, `interp (${what}) : ${r.ok ? '' : r.error}`);
  const c = compileDagWasm(dag, { capacity: data.close.length });
  assert.ok(c.ok, `wasm compile (${what}) : ${c.ok ? '' : c.error}`);
  const w = c.mod.run(data);
  assert.ok(w.ok, `wasm run (${what})`);
  const live = makeLive(dag);
  assert.ok(!('error' in live), `live (${what})`);
  for (let i = 0; i < data.close.length; i++) {
    live.advance({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
  }
  const lc = live.sinkColumns();
  for (let si = 0; si < r.sinks.length; si++) {
    for (let col = 0; col < r.sinks[si].columns.length; col++) {
      assertColBytes(w.sinks[si].columns[col], r.sinks[si].columns[col], `${what} sink ${si} col ${col} (wasm≡batch)`);
      assertColBytes(lc[si].columns[col], r.sinks[si].columns[col], `${what} sink ${si} col ${col} (live≡batch)`);
    }
  }
  return r;
}
function mkData(n) {
  const d = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  for (let i = 0; i < n; i++) {
    d.time[i] = 1700000000 + i * 1200;
    d.close[i] = 100 + i; d.open[i] = 99 + i; d.high[i] = 102 + i; d.low[i] = 98 + i; d.volume[i] = 10;
  }
  return d;
}

test('S3.0 treillis — kindEq/leq/join/meet de Tree : N-RIGIDE, composante-à-composante, jamais l\'élargissement vec', () => {
  const t4n = TREE(NUM, 4), t4n2 = TREE(NUM, 4), t8n = TREE(NUM, 8), t4p = TREE(PRICE, 4);
  // kindEq : composante + N
  assert.ok(kindEq(t4n, t4n2), 'eq même forme');
  assert.ok(!kindEq(t4n, t8n), 'eq N ≠');
  assert.ok(!kindEq(t4n, t4p), 'eq él ≠');
  assert.ok(!kindEq(t4n, { k: 'set', key: NUM, n: 4 }), 'eq famille ≠');
  // leq : covariant à N ÉGAL, jamais d'élargissement (≠ vec qui accepte k ≤ N)
  assert.ok(leq(t4n, t4n2) !== false, 'leq réflexif');
  assert.equal(leq(t4n, t8n), false, 'leq N ≠ = false (RIGIDE — vec aurait accepté)');
  assert.equal(leq(vec(NUM, 4), vec(NUM, 8)) === false, false, 'témoin : vec, lui, élargit');
  assert.ok(leq(TREE(BOT, 4), t4n) !== false, 'Tree(⊥,4) ⊑ Tree(num,4) — la forme C.empty');
  assert.equal(leq(t4n, TREE(BOT, 4)), false, 'concret ⋢ ⊥-forme');
  // join : N ≠ ⇒ ⊤ ; él componentwise ; cross-famille ⇒ ⊤
  assert.equal(join(t4n, t8n).k, 'top', 'join N ≠ = ⊤');
  assert.ok(kindEq(join(t4n, TREE(BOT, 4)), t4n), 'join avec ⊥-forme = concret');
  assert.equal(join(t4n, { k: 'map', key: NUM, val: NUM, n: 4 }).k, 'top', 'join cross-famille = ⊤');
  assert.equal(join(t4n, NUM).k, 'top', 'join avec scalaire = ⊤');
  const jv = join(TREE(LIT, 4), t4n);
  assert.equal(jv.k, 'tree', 'join él : componentwise');
  assert.equal(jv.n, 4, 'join garde N');
  // meet : N ≠ ⇒ ⊥ ; PAS de réduction deep-⊥ (Tree(⊥,N) = kind de Tree.empty(N), GLB exact)
  assert.equal(meet(t4n, t8n).k, 'bot', 'meet N ≠ = ⊥');
  const m = meet(t4n, t4p);
  assert.equal(m.k, 'tree', 'meet reste tree (jamais réduit deep-⊥)');
  assert.ok(kindEq(m.el, meet(NUM, PRICE)), 'meet él componentwise (price ⊑ num ⇒ price)');
  const mb = meet(TREE(CLOCK, 4), t4n);
  assert.equal(mb.k, 'tree', 'meet él incomparables : reste tree');
  assert.equal(mb.el.k, 'bot', 'él clock∧num = ⊥ SIGNIFIANT (la ⊥-forme, jamais réduit deep-⊥ — ≠ record)');
  assert.ok(kindEq(meet(t4n, t4n2), t4n), 'meet idempotent');
  // showKind
  assert.equal(showKind(t4n), 'Tree(num, 4)', 'showKind');
  assert.equal(showKind(TREE(record([{ name: 'w', kind: NUM }]), 2)), 'Tree(record{w: num}, 2)', 'showKind composite');
});

test('S3.0 cellules — treeCellNames golden (e-bloc slot-majeur puis fc/ns/rt/fh à @ TERMINAL) + cellCountOf', () => {
  assert.deepEqual(treeCellNames(1, 2), ['e0@0', 'e1@0', 'fc0@', 'fc1@', 'ns0@', 'ns1@', 'rt@', 'fh@'], 'N=2, |G|=1');
  assert.deepEqual(treeCellNames(2, 1), ['e0@0', 'e0@1', 'fc0@', 'ns0@', 'rt@', 'fh@'], 'N=1, |G|=2');
  assert.equal(cellCountOf(TREE(NUM, 4)), 4 + 8 + 2, 'N·|G| + 2N + 2 (liens fc/ns + rt + fh)');
  assert.equal(cellCountOf(TREE(record([{ name: 'a', kind: NUM }, { name: 'b', kind: NUM }]), 2)), 4 + 4 + 2, 'κ composite');
  assert.equal(cellCountOf(TREE(CLOCK, 2)), null, 'κ sans cellules ⇒ null (tranche aux ops)');
  assert.equal(cellCountOf(TREE(vec(NUM, 3), 2)), 6 + 4 + 2, 'κ vec');
});

test('S3.0 marqueur + signature — empty@tree@N, sig concrète round-trip, near-misses REJETÉS (anti-forgerie F5)', () => {
  // marqueur
  assert.equal(emptyMarkerName('tree', 7), 'empty@tree@7', 'nom');
  assert.deepEqual(parseEmptyMarker('empty@tree@7'), { fam: 'tree', n: 7 }, 'parse');
  assert.equal(parseEmptyMarker('empty@forest@7'), null, 'famille inconnue');
  const mkSig = containerSigOf(['empty@tree@3']);
  assert.deepEqual(mkSig, { fam: 'tree', n: 3, kCells: null, vCells: null }, 'sig marqueur (kCells null ⇔ marqueur ; gCells ABSENT — présent ⟺ concret)');
  // sig concrète : round-trip depuis les noms canoniques
  for (const [gc, n] of [[1, 1], [1, 4], [2, 3], [3, 2]]) {
    const sig = containerSigOf(treeCellNames(gc, n));
    assert.deepEqual(sig, { fam: 'tree', n, kCells: gc, vCells: null, gCells: gc }, `round-trip gc=${gc} n=${n} (kCells aliasé |G|)`);
  }
  // near-misses : chaque mutilation du motif DOIT rendre null (jamais une sig forgée)
  const good = treeCellNames(1, 2);
  assert.equal(containerSigOf(good.slice(0, -1)), null, 'fh@ manquant');
  assert.equal(containerSigOf(good.slice(0, -2)), null, 'rt@+fh@ manquants');
  assert.equal(containerSigOf([...good.slice(0, 2), ...good.slice(4)]), null, 'bloc fc manquant');
  assert.equal(containerSigOf(good.slice().reverse()), null, 'ordre inversé');
  const swapped = good.slice(); [swapped[2], swapped[4]] = [swapped[4], swapped[2]];
  assert.equal(containerSigOf(swapped), null, 'fc/ns intervertis');
  assert.equal(containerSigOf(['e0@0']), null, 'e-bloc seul');
  assert.equal(containerSigOf(['e0@0', 'fc0@', 'ns0@', 'rt@', 'fh@', 'x']), null, 'champ étranger en queue');
  const holed = good.slice(); holed[1] = 'e2@0';
  assert.equal(containerSigOf(holed), null, 'trou d\'index e');
  // les motifs map/set ne sont pas confondus
  assert.equal(containerSigOf(['k0@0', 'k1@0']).fam, 'set', 'set intact');
  assert.equal(containerSigOf(good).fam, 'tree', 'tree reconnu');
});

test('S3.0 resolveKind — Tree(κ, N) : miroir Map/Set (N const borné, garde user-decl, κ = doctrine des VALEURS)', () => {
  // décl propres (variant payload = la position kindExpr des tests S2)
  cleanDecl('variant W { C(Tree(num, 4)) | D }');
  cleanDecl('record P { w: num, d: num }\nvariant W { C(Tree(P, 6)) | D }'); // κ composite (record nommé — l'anonyme ne parse pas en kindArg)
  cleanDecl('variant W { C(Tree(price, 8)) | D }');
  // arité / bornes N
  assert.match(inferErrsOf('variant W { C(Tree(num)) | D }\nplot close'), /Tree\(κ, N\) attend 2 arguments/);
  assert.match(inferErrsOf('variant W { C(Tree(num, 0)) | D }\nplot close'), /entier CONST 0 < N/);
  assert.match(inferErrsOf('variant W { C(Tree(num, 2.5)) | D }\nplot close'), /entier CONST/);
  assert.match(inferErrsOf('variant W { C(Tree(num, 20000)) | D }\nplot close'), /N ≤/);
  // κ string/decimal : PASSENT la décl (tranche aux ops — doctrine des valeurs Map §5)
  cleanDecl('variant W { C(Tree(string, 4)) | D }');
  // garde user-decl : un `variant Tree` pré-existant garde le nom (jamais le kind container)
  cleanDecl('variant Tree { A | B }\nvariant W { C(Tree) | D }');
});

test('S3.1a ctor + occupation — Tree.empty(N) marqueur : cap const (⊥ légal), lectures ⊥-crispes ENSEIGNÉES, messages API des 2 sens, précédence user-decl', () => {
  const data = mkData(4);
  // cap = const du kind, ⊥ légal ; select whole-value de 2 marqueurs = marqueur vivant
  const r = run3(dagOf('plot Tree.empty(5).cap(), (if close > 102 then Tree.empty(4) else Tree.empty(4)).cap()'), data, 'cap-marqueur');
  for (let b = 0; b < 4; b++) {
    assert.equal(r.sinks[0].columns[0][b], 5, `cap (barre ${b})`);
    assert.equal(r.sinks[0].columns[1][b], 4, 'cap à travers le select');
  }
  // lectures sur ⊥ = ErrArg ENSEIGNÉ (règle crisp §5, uniforme S2)
  for (const m of ['count()', 'isEmpty()', 'isFull()', 'root()']) {
    assert.match(inferErrsOf(`plot Tree.empty(3).${m}`), /Tree au kind encore ⊥ — construisez concret/);
  }
  // méthode Map/Set sur un Tree → API nommée ; méthode Tree sur un Map → API S2 nommée
  assert.match(inferErrsOf('plot Tree.empty(3).insert(1, 2).count()'), /n'est pas une méthode Tree — l'API §3\.5/);
  assert.match(inferErrsOf('plot Tree.empty(3).minKey()'), /n'est pas une méthode Tree/);
  assert.match(inferErrsOf('plot Map.empty(3).insert(1, 2).root()'), /n'est pas une méthode Map/);
  // N invalides (même machinerie cap que Map/Set)
  assert.match(inferErrsOf('plot Tree.empty(0).cap()'), /capacité invalide|entier CONST/);
  // arité des lectures
  assert.match(inferErrsOf('variant W { C(Tree(num, 2)) | D }\nplot Tree.empty(2).cap(1)'), /attend \(\)/);
});

test('S3.1a précédence user-decl (fix du trou pré-existant S2) — un variant utilisateur Map/Tree garde la position membre-nullaire-QUALIFIÉ', () => {
  const data = mkData(4);
  // le trou : la branche « namespace member sans appel » tirait avant [CtorQual] pour les
  // noms de CONTAINER_CTOR_NS — variant Map { A } perdait Map.A (« est une fonction »)
  const r = run3(dagOf([
    'variant Tree { A | B }',
    'plot match Tree.A { A -> 1, B -> 2, na -> 0 }',
    'variant Map { X | Y }',
    'plot match Map.Y { X -> 1, Y -> 2, na -> 0 }',
  ].join('\n')), data, 'user-decl-qualifié');
  for (let b = 0; b < 4; b++) {
    assert.equal(r.sinks[0].columns[0][b], 1, 'Tree.A résolu au variant utilisateur');
    assert.equal(r.sinks[1].columns[0][b], 2, 'Map.Y idem');
  }
  // le message « fonction sans appel » reste pour les VRAIS namespaces
  assert.match(inferErrsOf('x = math.log\nplot close'), /est une fonction — il manque ses arguments/);
});

test('S3.1b Tree.node — feuille, étoile, nesté, kid VIDE sauté, composite, hygiène racine-na, caps/gardes', () => {
  const data = mkData(4);
  const r = run3(dagOf([
    't1 = Tree.node(7)',
    'plot t1.count(), t1.root(), t1.isFull(), t1.cap()',
    't2 = Tree.node(1, Tree.node(2), Tree.node(3))',
    'plot t2.count(), t2.root(), t2.isFull()',
    't3 = Tree.node(1, Tree.empty(2), Tree.node(3))',
    'plot t3.count(), t3.isFull(), t3.cap()',
    't4 = Tree.node(1, Tree.node(2, Tree.node(3)))',
    'plot t4.count(), t4.isFull()',
    'tc = Tree.node({ w: 3, d: 1 }, Tree.node({ w: 5, d: 2 }))',
    'plot tc.count(), tc.isFull()',
    'x = if close > 1000 then 1.0 else na',
    'tn = Tree.node(x, Tree.node(2))',
    'plot tn.count(), tn.isEmpty(), tn.isFull()',
  ].join('\n')), data, 'node-formes');
  for (let b = 0; b < 4; b++) {
    assert.deepEqual([0, 1, 2, 3].map((c) => r.sinks[0].columns[c][b]), [1, 0, 1, 1], `feuille (barre ${b})`);
    assert.deepEqual([0, 1, 2].map((c) => r.sinks[1].columns[c][b]), [3, 0, 1], 'étoile pleine');
    assert.deepEqual([0, 1, 2].map((c) => r.sinks[2].columns[c][b]), [2, 0, 4], 'kid VIDE sauté (2 libres, cap 1+2+1)');
    assert.deepEqual([0, 1].map((c) => r.sinks[3].columns[c][b]), [3, 1], 'chaîne nestée');
    assert.deepEqual([0, 1].map((c) => r.sinks[4].columns[c][b]), [2, 1], 'κ composite (gc=2)');
    assert.deepEqual([0, 1, 2].map((c) => r.sinks[5].columns[c][b]), [0, 1, 0], 'racine RUNTIME-na = arbre VIDE canonique (§5.1)');
  }
  // gardes infer : cap dérivé > nMax, kid non-tree, 0 argument
  assert.match(inferErrsOf('t = Tree.node(0, Tree.empty(9999), Tree.empty(9999))\nplot t.cap()'), /capacité dérivée .* > N_max/);
  assert.match(inferErrsOf('plot Tree.node(1, 5).count()'), /un Tree\(κ, N\) exigé — reçu/);
  assert.match(inferErrsOf('plot Tree.node().count()'), /Tree\.node attend \(x, kid1/);
});

test('S3.1b Tree.unfold — chaîne, binaire plein, REFUS value-na (branche coupée), surnuméraires ABANDONNÉS, RESET cap-N, formes du pas', () => {
  const data = mkData(4);
  const r = run3(dagOf([
    't1 = Tree.unfold(1.0, (s) -> { value: s, kids: [s + 1.0] }, 3)',
    'plot t1.count(), t1.root(), t1.isFull()',
    't2 = Tree.unfold(1.0, (s) -> { value: s, kids: [s * 2.0, s * 2.0 + 1.0] }, 7)',
    'plot t2.count(), t2.isFull()',
    't3 = Tree.unfold(1.0, (s) -> { value: if s > 2.5 then na else s, kids: [s + 1.0] }, 4)',
    'plot t3.count(), t3.isFull()',
    't4 = Tree.unfold(1.0, (s) -> { value: s, kids: [s + 1.0, s + 2.0, s + 3.0] }, 4)',
    'plot t4.count(), t4.isFull()',
    't5 = Tree.unfold(5.0, (s) -> { value: s, kids: [na] }, 8)',
    'plot t5.count(), t5.cap(), t5.root(), t5.isFull()',
    'ts = Tree.unfold({ a: 1.0, b: 2.0 }, (s) -> { value: s.a + s.b, kids: [{ a: s.a + 1.0, b: s.b }] }, 3)',
    'plot ts.count(), ts.isFull()',
  ].join('\n')), data, 'unfold-formes');
  for (let b = 0; b < 4; b++) {
    assert.deepEqual([0, 1, 2].map((c) => r.sinks[0].columns[c][b]), [3, 0, 1], `chaîne (barre ${b})`);
    assert.deepEqual([0, 1].map((c) => r.sinks[1].columns[c][b]), [7, 1], 'binaire complet');
    assert.deepEqual([0, 1].map((c) => r.sinks[2].columns[c][b]), [2, 0], 'REFUS value-na : branche coupée, slots libres THREADÉS');
    assert.deepEqual([0, 1].map((c) => r.sinks[3].columns[c][b]), [4, 1], 'B=3 sur N=4 : racine + 3 kids, petits-kids ABANDONNÉS (cap)');
    assert.deepEqual([0, 1, 2, 3].map((c) => r.sinks[4].columns[c][b]), [1, 8, 0, 0], 'idiome RESET cap-N : 1 nœud, cap 8');
    assert.deepEqual([0, 1].map((c) => r.sinks[5].columns[c][b]), [3, 1], 'seed COMPOSITE {a, b} (|S|=2)');
  }
  // formes du pas gatées à l'infer (épinglées, doc §3.5 sous-spécifié)
  assert.match(inferErrsOf('t = Tree.unfold(1.0, (s) -> s + 1.0, 3)\nplot t.cap()'), /rend record\{value, kids/);
  assert.match(inferErrsOf('t = Tree.unfold(1.0, (s) -> { value: s, kids: s }, 3)\nplot t.cap()'), /un vec\(seed, B\) exigé/);
  assert.match(inferErrsOf('t = Tree.unfold(1.0, (s) -> { value: s, kids: ["x"] }, 3)\nplot t.cap()'), /inconciliable avec le seed/);
  assert.match(inferErrsOf('t = Tree.unfold(1.0, (s) -> { value: s, kids: [s] }, 0)\nplot t.cap()'), /entier CONST 0 < N/);
  // garde user-decl : un variant Tree { node(num) } garde SON ctor qualifié (infer + dag)
  const data2 = mkData(4);
  const r2 = run3(dagOf('variant Tree { node(num) | leaf }\nplot match Tree.node(7) { node(x) -> x, leaf -> 0, na -> 0 - 1 }'), data2, 'user-decl-node');
  for (let b = 0; b < 4; b++) assert.equal(r2.sinks[0].columns[0][b], 7, 'Tree.node résolu au ctor utilisateur');
});

test('S3.1b ceintures décimales — feuille node et seed unfold : belt flatCells NOMMÉE (A11), jamais un dec survivant', () => {
  assert.match(unsupOf('t = Tree.node(1.50d)\nplot t.count()'), /valeur de Tree\.node : cellule décimale — convertir avec toFloat/);
  assert.match(unsupOf('t = Tree.unfold(1.50d, (s) -> { value: s, kids: [s] }, 3)\nplot t.cap()'), /seed de Tree\.unfold : cellule décimale/);
  // dec + kid f64 : le JOIN ⊤ parle à l'infer (loi a — encore plus tôt que la belt)
  assert.match(inferErrsOf('t = Tree.node(1.50d, Tree.node(2))\nplot t.count()'), /inconciliable/);
});

test('S3.2 lecteurs — depth/flatten (tour partagé CSE), children/parent : binaire-7, chaîne, feuille, handles invalides', () => {
  const data = mkData(3);
  const T7 = 't = Tree.unfold(1.0, (s) -> { value: s, kids: [s * 2.0, s * 2.0 + 1.0] }, 7)';
  // 2 programmes (budget honnête : depth+flatten partagent LEUR tour ; children+parent
  // ont leurs réseaux dédiés — tout réunir à N=7 déborderait, plan §8)
  const r = run3(dagOf([
    T7,
    'plot t.depth(), t.flatten()[0], t.flatten()[1], t.flatten()[2], t.flatten()[6]',
  ].join('\n')), data, 'lecteurs-tour');
  const rb = run3(dagOf([
    T7,
    'c = t.children(0)',
    'plot c[0], c[1], c[2]',
    'plot t.parent(0), t.parent(1), t.parent(5), t.parent(99)',
  ].join('\n')), data, 'lecteurs-liens');
  for (let b = 0; b < 3; b++) {
    // pré-ordre du binaire BFS-slotté : 1, 2, 4, 5, 3, 6, 7
    assert.deepEqual([0, 1, 2, 3, 4].map((c2) => r.sinks[0].columns[c2][b]), [3, 1, 2, 4, 7], `depth+flatten (barre ${b})`);
    assert.deepEqual([rb.sinks[0].columns[0][b], rb.sinks[0].columns[1][b]], [1, 2], 'children(0) = [1, 2]');
    assert.ok(Number.isNaN(rb.sinks[0].columns[2][b]), 'children na-paddé');
    assert.ok(Number.isNaN(rb.sinks[1].columns[0][b]), 'parent(racine) = na');
    assert.equal(rb.sinks[1].columns[1][b], 0, 'parent(1) = 0');
    assert.equal(rb.sinks[1].columns[2][b], 2, 'parent(5) = 2');
    assert.ok(Number.isNaN(rb.sinks[1].columns[3][b]), 'parent(hors-plage) = na');
  }
  const r2 = run3(dagOf([
    'tc = Tree.unfold(1.0, (s) -> { value: s, kids: [s + 1.0] }, 3)',
    'plot tc.depth(), tc.flatten()[2]',
    'plot Tree.node(9).depth(), Tree.node(9).children(0)[0]',
  ].join('\n')), data, 'lecteurs-formes');
  for (let b = 0; b < 3; b++) {
    assert.deepEqual([r2.sinks[0].columns[0][b], r2.sinks[0].columns[1][b]], [3, 3], 'chaîne : depth 3, flatten[2] = 3');
    assert.equal(r2.sinks[1].columns[0][b], 1, 'feuille : depth 1');
    assert.ok(Number.isNaN(r2.sinks[1].columns[1][b]), 'feuille : 0 enfant');
  }
});

test('S3.2 écritures — insertChild PREPEND (pin) + rejets orphan-proof ; prune post-ordre LIFO (fh = h) + ABA démontré + frontière budget', () => {
  const data = mkData(3);
  // insertChild : prepend visible, rejets (plein / parent invalide / x na)
  const r = run3(dagOf([
    't0 = Tree.unfold(5.0, (s) -> { value: s, kids: [na] }, 4)',
    'r1 = t0.insertChild(0, 9.0)',
    'r2 = r1.tree.insertChild(0, 7.0)',
    'plot r1.node, r2.node, r2.tree.count(), r2.tree.children(0)[0], r2.tree.children(0)[1]',
    'tf = Tree.node(1, Tree.node(2))',
    'plot tf.insertChild(0, 9.0).node, tf.insertChild(42, 9.0).node, tf.insertChild(0, 9.0).tree.count()',
    'x = if close > 1000 then 1.0 else na',
    'plot t0.insertChild(0, x).node, t0.insertChild(0, x).tree.count()',
  ].join('\n')), data, 'insertChild');
  for (let b = 0; b < 3; b++) {
    assert.deepEqual([0, 1, 2, 3, 4].map((c) => r.sinks[0].columns[c][b]), [1, 2, 3, 2, 1], `prepend : le 2e inséré passe DEVANT (barre ${b})`);
    assert.ok(Number.isNaN(r.sinks[1].columns[0][b]) && Number.isNaN(r.sinks[1].columns[1][b]), 'plein + parent invalide ⇒ node na');
    assert.equal(r.sinks[1].columns[2][b], 2, 'arbre INCHANGÉ au rejet');
    assert.ok(Number.isNaN(r.sinks[2].columns[0][b]), 'x na ⇒ sauté (hygiène §5.1)');
    assert.equal(r.sinks[2].columns[1][b], 1, 'arbre inchangé');
  }
  // prune : sous-arbre gauche du binaire-7 ; LIFO post-ordre ⇒ fh = h ⇒ le PROCHAIN insert
  // réutilise h (l'ABA DÉMONTRÉ : un handle retenu aliaserait le nouveau nœud — doctrine
  // value-local, id stable dans κ)
  const T7 = 't = Tree.unfold(1.0, (s) -> { value: s, kids: [s * 2.0, s * 2.0 + 1.0] }, 7)';
  const r2 = run3(dagOf([
    T7,
    'p = t.prune(1)',
    'plot p.count(), p.root(), p.children(0)[0]',
    'q = t.prune(1).insertChild(0, 50.0)',
    'plot q.node, q.tree.count()',
  ].join('\n')), data, 'prune-LIFO-ABA');
  for (let b = 0; b < 3; b++) {
    assert.deepEqual([0, 1, 2].map((c) => r2.sinks[0].columns[c][b]), [4, 0, 2], `prune(1) : count 4, le frère 2 SURVIT (barre ${b})`);
    assert.equal(r2.sinks[1].columns[0][b], 1, 'ABA : le slot libéré h=1 est RÉUTILISÉ en premier (LIFO post-ordre, fh = h)');
    assert.equal(r2.sinks[1].columns[1][b], 5, 'count post-réinsert');
  }
  const r3 = run3(dagOf([
    T7,
    'plot t.prune(0).isEmpty(), t.prune(na).count()',
    'ts = Tree.node(1, Tree.node(2), Tree.node(3))',
    'pp = ts.prune(1)',
    'plot pp.count(), pp.children(0)[0]',
  ].join('\n')), data, 'prune-edges');
  for (let b = 0; b < 3; b++) {
    assert.deepEqual([0, 1].map((c) => r3.sinks[0].columns[c][b]), [1, 7], 'prune(racine) = vide ; prune(na) = inchangé');
    assert.deepEqual([0, 1].map((c) => r3.sinks[1].columns[c][b]), [2, 2], 'prune d\'une feuille : le frère reste seul enfant');
  }
  // frontière budget HONNÊTE (plan §8) : chaîner prune + flatten à N=7 déborde structuré
  const { prog, inf, errs } = compile([T7, 'plot t.prune(1).flatten()[0]'].join('\n'));
  assert.deepEqual(errs, [], 'infer accepte');
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag, null, 'budget : dag null');
  assert.match((res.diagnostics ?? []).map((d) => d.message).join(' '), /ErrTotal.*maxNodes|graphe de .* nœuds/, 'ErrTotal STRUCTURÉ (jamais un crash)');
});

test('S3.3 map/fold/scanUp — masque fc-bit + liens VERBATIM, catamorphisme shift-reduce sentinelle, vivant-na pin, gates', () => {
  const data = mkData(3);
  const r = run3(dagOf([
    // map : valeurs ×10, STRUCTURE intacte (children/count), morts na
    't = Tree.unfold(1.0, (s) -> { value: s, kids: [s * 2.0, s * 2.0 + 1.0] }, 5)',
    'm = t.map((v) -> v * 10.0)',
    'plot m.flatten()[0], m.flatten()[1], m.count(), m.children(0)[0]',
    // vivant-na (§5 pin) : f(v)=na → nœud RETENU valeur na, structure INTACTE
    'z = t.map((v) -> if v == 2.0 then na else v)',
    'plot z.count(), z.children(0)[0], z.flatten()[1]',
  ].join('\n')), data, 'map-structure');
  for (let b = 0; b < 3; b++) {
    assert.deepEqual([0, 1, 2, 3].map((c) => r.sinks[0].columns[c][b]), [10, 20, 5, 1], `map ×10 (barre ${b})`);
    assert.equal(r.sinks[1].columns[0][b], 5, 'vivant-na : count INCHANGÉ (pas de purge — Tree n\'a ni where ni mask)');
    assert.equal(r.sinks[1].columns[1][b], 1, 'structure intacte');
    assert.ok(Number.isNaN(r.sinks[1].columns[2][b]), 'flatten émet le na EN PLACE (honnête)');
  }
  const r2 = run3(dagOf([
    't = Tree.unfold(1.0, (s) -> { value: s, kids: [s * 2.0, s * 2.0 + 1.0] }, 5)',
    'plot t.fold((v, ks) -> v + nz(ks[0], 0.0) + nz(ks[1], 0.0) + nz(ks[2], 0.0) + nz(ks[3], 0.0) + nz(ks[4], 0.0))',
  ].join('\n')), data, 'fold-somme');
  const r3 = run3(dagOf([
    'tc = Tree.unfold(1.0, (s) -> { value: s, kids: [s + 1.0] }, 3)',
    'u = tc.scanUp((v, ks) -> v + nz(ks[0], 0.0) + nz(ks[1], 0.0) + nz(ks[2], 0.0))',
    'plot u.flatten()[0], u.flatten()[1], u.flatten()[2], u.count()',
    'plot Tree.node(7).fold((v, ks) -> v + nz(ks[0], 0.0))',
    'plot Tree.unfold(na + 0.0, (s) -> { value: s, kids: [s] }, 2).fold((v, ks) -> v + 1.0)',
  ].join('\n')), data, 'scanUp-edges');
  for (let b = 0; b < 3; b++) {
    assert.equal(r2.sinks[0].columns[0][b], 15, 'fold = Σ sous-arbre (1+2+3+4+5)');
    assert.deepEqual([0, 1, 2, 3].map((c) => r3.sinks[0].columns[c][b]), [6, 5, 3, 3], 'scanUp = poids cumulés PAR NŒUD (flagship treemap)');
    assert.equal(r3.sinks[1].columns[0][b], 7, 'fold(feuille) = v (kidResults tout-na)');
    assert.ok(Number.isNaN(r3.sinks[2].columns[0][b]), 'fold(vide) = na (catamorphisme du vide, PIN)');
  }
  // gates : R composite (pont nommé), el composite
  assert.match(inferErrsOf('t = Tree.node(1)\nplot t.fold((v, ks) -> { a: v }).a'), /résultat COMPOSITE.*pont scanDown/);
  assert.match(inferErrsOf('t = Tree.node({ a: 1, b: 2 })\nplot t.fold((v, ks) -> nz(ks[0], 0.0)) '), /élément STRUCTURÉ/);
  assert.match(inferErrsOf('t = Tree.node({ a: 1, b: 2 })\nplot t.map((v) -> 1.0).count()'), /élément STRUCTURÉ/);
});

test('S3.4 scanDown/scanDownBatch — hérité intrinsèque, CONTRAT SCELLÉ (par-index, densité, rejet→seed), flagship treemap-1D N=7, ns tree', () => {
  const data = mkData(3);
  const r = run3(dagOf([
    'tc = Tree.unfold(1.0, (s) -> { value: s, kids: [s + 1.0] }, 3)',
    'd = tc.scanDown(0.0, (acc, v) -> acc + 1.0)',
    'plot d.flatten()[0], d.flatten()[1], d.flatten()[2]',
    't5 = Tree.unfold(1.0, (s) -> { value: s, kids: [s * 2.0, s * 2.0 + 1.0] }, 5)',
    'w = t5.scanDown(0.0, (acc, v) -> acc + v)',
    'plot w.flatten()[0], w.flatten()[1], w.flatten()[2], w.flatten()[3]',
  ].join('\n')), data, 'scanDown');
  for (let b = 0; b < 3; b++) {
    assert.deepEqual([0, 1, 2].map((c) => r.sinks[0].columns[c][b]), [1, 2, 3], `niveaux (barre ${b})`);
    assert.deepEqual([0, 1, 2, 3].map((c) => r.sinks[1].columns[c][b]), [1, 3, 7, 8], 'transforms hérités (worldX cumulé, pré-ordre [1,2,4,5,3])');
  }
  // contrat scellé : par-index OK / sous-arité REJETÉE / trou-compensé REJETÉ / racine = seed
  const r2 = run3(dagOf([
    't = Tree.node(10, Tree.node(3), Tree.node(7))',
    'b1 = t.scanDownBatch(0.0, (acc, v, ks) -> [acc, acc + nz(ks[0], 0.0)])',
    'plot b1.flatten()[0], b1.flatten()[1], b1.flatten()[2]',
    'b2 = t.scanDownBatch(99.0, (acc, v, ks) -> [acc])',
    'plot b2.flatten()[1], b2.flatten()[2]',
    'b3 = t.scanDownBatch(99.0, (acc, v, ks) -> [acc, na, acc + 1.0])',
    'plot b3.flatten()[1], b3.flatten()[2]',
  ].join('\n')), data, 'contrat-batch');
  for (let b = 0; b < 3; b++) {
    assert.deepEqual([0, 1, 2].map((c) => r2.sinks[0].columns[c][b]), [0, 0, 3], 'par-index : racine=seed, offsets [0, 3]');
    assert.deepEqual([0, 1].map((c) => r2.sinks[1].columns[c][b]), [99, 99], 'SOUS-ARITÉ (1 C pour 2 enfants) : lot REJETÉ → seed');
    assert.deepEqual([0, 1].map((c) => r2.sinks[2].columns[c][b]), [99, 99], 'TROU COMPENSÉ [C, na, C] (count=2, pushPos=3) : REJETÉ');
  }
  // FLAGSHIP treemap-1D : scanUp (poids) puis scanDownBatch (offsets = préfixe des poids
  // frères GAUCHES) — le CONTRAT INTÉGRAL à cc=1 (le rect 2D = backing hôte futur, §2).
  // Budget honnête : le CHAÎNAGE scanUp∘scanDownBatch tient à N=4 (3014 nœuds) ; N=6
  // chaîné = 6870 = ErrTotal (la note §6 : « un arbre de traversée PAR SCRIPT ») —
  // frontière gravée ci-dessous.
  // (post S3-R1 : la pile kidSlots ajoute ~2N³ — le chaînage 4-lectures dépasse 3072 ;
  // l'ESSENCE du flagship = l'offset de B APRÈS le sous-arbre de A, 1 lecture, 3038n)
  const r3 = run3(dagOf([
    't4 = Tree.node(0, Tree.node(1, Tree.node(9)), Tree.node(2))',
    'wts = t4.scanUp((v, ks) -> 1.0 + nz(ks[0], 0.0) + nz(ks[1], 0.0))',
    'offs = wts.scanDownBatch(0.0, (acc, v, ks) -> [acc, acc + nz(ks[0], 0.0)])',
    'plot offs.flatten()[3]',
  ].join('\n')), data, 'treemap-1D');
  for (let b = 0; b < 3; b++) {
    // poids A = 2 (1 + feuille) ⇒ offset de B = 2 (préfixe des poids frères gauches)
    assert.equal(r3.sinks[0].columns[0][b], 2, `treemap-1D : offset de B après le sous-arbre de A (barre ${b})`);
  }
  { // frontière : le chaînage N=6 déborde STRUCTURÉ (jamais un crash)
    const { prog, inf, errs } = compile([
      't6 = Tree.node(0, Tree.node(1, Tree.node(2), Tree.node(3)), Tree.node(4, Tree.node(5)))',
      'w6 = t6.scanUp((v, ks) -> 1.0 + nz(ks[0], 0.0) + nz(ks[1], 0.0) + nz(ks[2], 0.0) + nz(ks[3], 0.0))',
      'plot w6.scanDownBatch(0.0, (acc, v, ks) -> [acc, acc + nz(ks[0], 0.0)]).flatten()[0]',
    ].join('\n'));
    assert.deepEqual(errs, [], 'infer accepte');
    const res = lowerToDag(prog, inf);
    assert.equal(res.dag, null, 'budget chaînage : dag null');
    assert.match((res.diagnostics ?? []).map((d) => d.message).join(' '), /maxNodes/, 'ErrTotal structuré');
  }
  // ns tree : qualifié ≡ UFCS + garde d'OMBRAGE (un `tree` lié redevient receveur normal)
  const r4 = run3(dagOf([
    'tq = Tree.node(5, Tree.node(6))',
    'plot tree.depth(tq), tree.flatten(tq)[1]',
    'tree = Tree.node(7, Tree.node(8))',
    'plot tree.depth(), tree.count()',
  ].join('\n')), data, 'ns-tree');
  for (let b = 0; b < 3; b++) {
    assert.deepEqual([r4.sinks[0].columns[0][b], r4.sinks[0].columns[1][b]], [2, 6], 'tree.f(t) ≡ t.f()');
    assert.deepEqual([r4.sinks[1].columns[0][b], r4.sinks[1].columns[1][b]], [2, 2], 'ombrage : le binding `tree` gagne (R1 F9)');
  }
  assert.match(inferErrsOf('t = Tree.node(1)\nplot t.scanDownBatch(0.0, (a, v, ks) -> a).flatten()[0]'), /rend un vec\(C, B\)/);
});

test('S3.5 état inter-barres + routes — stateful {t, x} mixte, gscan @1h, ?? occupation rt (tree VIDE fallback), if/== routes, sonde marqueur', () => {
  const data = mkData(12); // commits @1h aux barres 3, 6, 9
  // état mixte : croissance + rejet-plein + gscan byte-id 3 moteurs
  const r = run3(dagOf([
    'st = stateful({t: Tree.unfold(0.0, (s) -> { value: s, kids: [na] }, 4), x: 0}, (p, bar) -> {t: p.t.insertChild(0, bar.close).tree, x: p.x + 1})',
    'plot st.t.count(), st.x, st.t.root()',
    'sg = stateful({t: Tree.unfold(0.0, (s) -> { value: s, kids: [na] }, 3), n: 0}, (p, bar) -> {t: p.t.insertChild(0, bar.close).tree, n: p.n + 1}) @ "1h"',
    'plot sg.t.count(), sg.n',
  ].join('\n')), data, 'stateful-tree');
  for (let b = 0; b < 12; b++) {
    assert.equal(r.sinks[0].columns[0][b], Math.min(2 + b, 4), `croissance + rejet-plein (barre ${b})`);
    assert.equal(r.sinks[0].columns[1][b], b + 1, 'x évoluant');
    assert.equal(r.sinks[0].columns[2][b], 0, 'root stable');
    const units = b < 3 ? 0 : b < 6 ? 1 : b < 9 ? 2 : 3; // unités commitées
    // count = Σ crisp (jamais na — convention Map R10) : warm-up 0, puis seed(1)+units, cap 3
    assert.equal(r.sinks[1].columns[0][b], units === 0 ? 0 : Math.min(1 + units, 3), 'gscan @1h : warm-up 0 puis croissance par unités (rejet-plein au cap)');
  }
  // ?? occupation PAR FAMILLE : un tree VIDE (rt = N, mais ns/fh SOME — le piège) FALLBACK
  const r2 = run3(dagOf([
    'tv = Tree.unfold(1.0, (s) -> { value: s, kids: [na] }, 3).prune(0)',
    'tb = Tree.unfold(9.0, (s) -> { value: s, kids: [na] }, 3)',
    'ta = Tree.unfold(1.0, (s) -> { value: s, kids: [s + 1.0] }, 3)',
    'z1 = tv ?? tb',
    'plot z1.count(), z1.flatten()[0]',
    'z2 = ta ?? tb',
    'plot z2.count(), z2.flatten()[0]',
    'z3 = if close > 101 then ta else tb',
    'plot z3.count()',
  ].join('\n')), data, 'routes-tree');
  for (let b = 0; b < 12; b++) {
    assert.deepEqual([r2.sinks[0].columns[0][b], r2.sinks[0].columns[1][b]], [1, 9], 'tree VIDE ?? tb = tb ENTIER (probe rt, jamais la someness des cellules)');
    assert.deepEqual([r2.sinks[1].columns[0][b], r2.sinks[1].columns[1][b]], [3, 1], 'non-vide : ta entier, jamais un mélange');
    assert.equal(r2.sinks[2].columns[0][b], data.close[b] > 101 ? 3 : 1, 'route if whole-value');
  }
  // == record-contenant-tree = ⊤ infer (route fermée) ; N-rigide inter-arbres
  assert.match(inferErrsOf('ta = Tree.node(1)\nplot if { a: ta } == { a: ta } then 1 else 0'), /égalité indéfinie/);
  assert.match(inferErrsOf('z = Tree.node(1, Tree.node(2)) ?? Tree.node(9)\nplot z.count()'), /inconciliables/);
  // sonde marqueur-tree en seed : insertChild = donneur (compile) ; l'arbre reste VIDE
  // (pas de racine — elle se crée par unfold, gap documenté) : count 0 HONNÊTE
  const r3 = run3(dagOf([
    'sm = stateful({t: Tree.empty(3), x: 0}, (p, bar) -> {t: p.t.insertChild(0, 1.0).tree, x: p.x + 1})',
    'plot sm.t.count(), sm.x',
  ].join('\n')), data, 'sonde-marqueur-tree');
  for (let b = 0; b < 12; b++) {
    assert.equal(r3.sinks[0].columns[0][b], 0, 'marqueur concrétisé par la sonde ; vide À JAMAIS (racine = unfold, documenté)');
    assert.equal(r3.sinks[0].columns[1][b], b + 1, 'x vit');
  }
});

// ── S3.6 : oracle RefTree JS — MIROIR EXACT du pool T1 amendé (fc-bit, PREPEND,
// prune post-ordre-LIFO, unfold BFS positions statiques, rejet-plein/invalide/x-na) ──
class RefTree {
  constructor(n) {
    this.n = n;
    this.e = Array(n).fill(NaN);
    this.fc = Array(n).fill(NaN); // na ⟺ libre (le bit)
    this.ns = Array.from({ length: n }, (_, i) => i + 1); // chaîne libre croissante
    this.rt = n; this.fh = 0;
  }
  static chain(vals, n) { // unfold chaîne : slot k = seed k (positions statiques)
    const t = new RefTree(n);
    for (let k = 0; k < vals.length && k < n; k++) {
      t.e[k] = vals[k]; t.fc[k] = k + 1 < vals.length && k + 1 < n ? k + 1 : n; t.ns[k] = n;
    }
    t.rt = vals.length > 0 ? 0 : n; t.fh = Math.min(vals.length, n);
    for (let k = vals.length; k < n; k++) t.ns[k] = k + 1;
    return t;
  }
  live(i) { return Number.isFinite(this.fc[i]) || this.fc[i] === this.n; }
  count() { let c = 0; for (let i = 0; i < this.n; i++) if (!Number.isNaN(this.fc[i])) c++; return c; }
  root() { return this.rt === this.n ? NaN : this.rt; }
  insertChild(p, x) {
    if (!(p >= 0 && p < this.n) || Number.isNaN(this.fc[p])) return NaN; // probe fc RAW
    if (this.fh === this.n || Number.isNaN(x)) return NaN;
    const s2 = this.fh;
    this.fh = this.ns[s2];
    this.e[s2] = x; this.ns[s2] = this.fc[p]; this.fc[s2] = this.n; this.fc[p] = s2; // PREPEND
    return s2;
  }
  children(h) {
    const out = [];
    if (!(h >= 0 && h < this.n) || Number.isNaN(this.fc[h])) return out;
    let c = this.fc[h];
    while (c !== this.n && !Number.isNaN(c)) { out.push(c); c = this.ns[c]; }
    return out;
  }
  preorder(h = this.rt, acc = []) {
    if (h === this.n || Number.isNaN(h)) return acc;
    acc.push(h);
    for (const c of this.children(h)) this.preorder(c, acc);
    return acc;
  }
  flatten() { return this.preorder().map((i) => this.e[i]); }
  depth() {
    const go = (h) => (h === this.n ? 0 : 1 + Math.max(0, ...this.children(h).map(go)));
    return this.rt === this.n ? 0 : go(this.rt);
  }
  prune(h) {
    if (!(h >= 0 && h < this.n) || Number.isNaN(this.fc[h])) return; // inchangé
    const sub = this.preorder(h, []);
    const post = []; // post-ordre du sous-arbre
    const walk = (x) => { for (const c of this.children(x)) walk(c); post.push(x); };
    walk(h);
    // unlink préd
    for (let j = 0; j < this.n; j++) {
      if (Number.isNaN(this.fc[j])) continue;
      if (this.fc[j] === h) this.fc[j] = this.ns[h];
      else if (this.ns[j] === h && !sub.includes(j)) this.ns[j] = this.ns[h];
    }
    if (this.rt === h) this.rt = this.n;
    // libération POST-ORDRE LIFO : chaque libéré pointe le PRÉCÉDENT ; fh = h (dernier)
    let prev = this.fh;
    for (const x of post) { this.e[x] = NaN; this.fc[x] = NaN; this.ns[x] = prev; prev = x; }
    this.fh = h;
  }
  map(f) { for (let i = 0; i < this.n; i++) if (!Number.isNaN(this.fc[i])) this.e[i] = f(this.e[i]); }
}

test('S3.6 FUZZ seedé vs RefTree — 12 programmes {ctor, insertChild/prune/map ×2, lectures} byte-id 3 moteurs ≡ oracle', () => {
  const data = mkData(3);
  let seed = 0x53f6a1;
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; return seed / 4294967296; };
  const N = 4;
  for (let prog = 0; prog < 12; prog++) {
    const len = 1 + Math.floor(rnd() * 3); // chaîne initiale 1..3
    const vals = Array.from({ length: len }, (_, k) => 10 + prog + k);
    const ref = RefTree.chain(vals, N);
    let src = `t0 = Tree.unfold(${vals[0]}.0, (s) -> { value: if s < ${vals[0] + len - 1}.5 then s else na, kids: [s + 1.0] }, ${N})`;
    let cur = 't0';
    for (let step = 0; step < 2; step++) {
      const op = rnd();
      const liveSlots = Array.from({ length: N }, (_, i) => i).filter((i) => !Number.isNaN(ref.fc[i]));
      if (op < 0.45 && liveSlots.length > 0) {
        const p2 = liveSlots[Math.floor(rnd() * liveSlots.length)];
        const x = 50 + prog * 10 + step;
        ref.insertChild(p2, x);
        src += `\nt${step + 1} = ${cur}.insertChild(${p2}, ${x}.0).tree`;
        cur = `t${step + 1}`;
      } else if (op < 0.7 && liveSlots.length > 1) {
        const h = liveSlots[1 + Math.floor(rnd() * (liveSlots.length - 1))]; // jamais un slot arbitraire : vivant non-racine de préférence
        ref.prune(h);
        src += `\nt${step + 1} = ${cur}.prune(${h})`;
        cur = `t${step + 1}`;
      } else {
        ref.map((v) => v * 2);
        src += `\nt${step + 1} = ${cur}.map((v) -> v * 2.0)`;
        cur = `t${step + 1}`;
      }
    }
    const fl = ref.flatten();
    src += `\nplot ${cur}.count(), ${cur}.root(), ${cur}.flatten()[0], ${cur}.flatten()[1]`;
    const r = run3(dagOf(src), data, `fuzz#${prog}`);
    const got = [0, 1, 2, 3].map((c) => r.sinks[0].columns[c][0]);
    const want = [ref.count(), ref.root(), fl[0] ?? NaN, fl[1] ?? NaN];
    for (let k = 0; k < 4; k++) {
      if (Number.isNaN(want[k])) assert.ok(Number.isNaN(got[k]), `fuzz#${prog} lecture ${k} : na attendu, reçu ${got[k]} (src:\n${src})`);
      else assert.equal(got[k], want[k], `fuzz#${prog} lecture ${k} (src:\n${src})`);
    }
  }
});

test('S3.6 goldens de nœuds PAR OP — bandes anti-dérive (le coût devient une régression détectable, re-mesure table §6)', () => {
  const T4 = 't = Tree.unfold(1.0, (s) -> { value: s, kids: [s + 1.0] }, 4)';
  const nodesOf = (src) => { const d = dagOf(src); return d.nodes.length; };
  // bandes ABSOLUES (programme complet ctor+op à N=4, mesures 2026-07-18 : count 106,
  // root 14, children 166, parent 220, depth 640, flatten 660, insertChild 170,
  // prune 843, map 106, fold 1408, scanDown 956) — ±40 % : la dérive quadratique casse
  const cases = {
    count: [`${T4}\nplot t.count()`, 60, 150],
    root: [`${T4}\nplot t.root()`, 8, 25],
    children: [`${T4}\nc = t.children(0)\nplot c[0], c[1]`, 100, 240],
    parent: [`${T4}\nplot t.parent(1)`, 130, 320],
    depth: [`${T4}\nplot t.depth()`, 380, 900],
    flatten: [`${T4}\nplot t.flatten()[0]`, 400, 940],
    insertChild: [`${T4}\nplot t.insertChild(0, 9.0).tree.count()`, 100, 250],
    prune: [`${T4}\nplot t.prune(1).count()`, 500, 1200],
    map: [`${T4}\nplot t.map((v) -> v * 2.0).count()`, 60, 150],
    fold: [`${T4}\nplot t.fold((v, ks) -> v + nz(ks[0], 0.0))`, 850, 2000],
    scanDown: [`${T4}\nplot t.scanDown(0.0, (a, v) -> a + v).flatten()[0]`, 570, 1400],
  };
  for (const [op, [src, lo, hi]] of Object.entries(cases)) {
    const total = nodesOf(src);
    assert.ok(total >= lo && total <= hi, `${op} : ${total} nœuds hors bande [${lo}, ${hi}] — dérive de réseau (re-mesurer la table §6)`);
  }
  // trace pour le handoff (re-mesure §6) — visible au --test-reporter verbose
});

test('S3-R1 MAJOR (kill-vectors) — scanDownBatch pop-then-side : appariement PAR SLOT (le rang par deltas de pile est MORT)', () => {
  const data = mkData(3);
  // 2 programmes (budget : la pile kidSlots ~2N³ — repro 2204n, treemap 3038n)
  const r = run3(dagOf([
    // LE repro : root -> [A(sous-arbre), B] — B (rang 1, atteint APRÈS le sous-arbre de A)
    // reçoit ret[1] = 2 (l'ancienne comptabilité double-incrémentait : na)
    't = Tree.node(0, Tree.node(1, Tree.node(9)), Tree.node(2))',
    'b = t.scanDownBatch(0.0, (acc, v, ks) -> [acc + 1.0, acc + 2.0])',
    'plot b.flatten()[0], b.flatten()[1], b.flatten()[3]',
  ].join('\n')), data, 'batch-pop-then-side');
  const rt2 = run3(dagOf([
    // le treemap RÉEL (consommateur nommé §3.5) : offset de B = préfixe du poids de A
    't = Tree.node(0, Tree.node(1, Tree.node(9)), Tree.node(2))',
    'wts = t.scanUp((v, ks) -> 1.0 + nz(ks[0], 0.0) + nz(ks[1], 0.0))',
    'offs = wts.scanDownBatch(0.0, (acc, v, ks) -> [acc, acc + nz(ks[0], 0.0)])',
    'plot offs.flatten()[3]',
  ].join('\n')), data, 'batch-treemap-reel');
  for (let b = 0; b < 3; b++) {
    assert.deepEqual([0, 1, 2].map((c) => r.sinks[0].columns[c][b]), [0, 1, 2], `par-index à travers le pop-then-side (barre ${b})`);
    assert.equal(rt2.sinks[0].columns[0][b], 2, 'treemap : offset de B = poids de A (préfixe frères gauches)');
  }
  // multi-niveaux (remontée ≥2 crans avant side) : IMMUNISÉ PAR CONSTRUCTION (plus aucune
  // comptabilité de deltas — l'acc s'apparie au SLOT) ; le programme N=5 batch déborde le
  // budget en un script : frontière STRUCTURÉE gravée
  const { prog, inf, errs } = compile([
    't5 = Tree.node(0, Tree.node(1, Tree.node(2, Tree.node(3))), Tree.node(4))',
    'plot t5.scanDownBatch(0.0, (acc, v, ks) -> [acc + 1.0, acc + 2.0]).flatten()[4]',
  ].join('\n'));
  assert.deepEqual(errs, [], 'infer accepte');
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag, null, 'budget batch N=5 : dag null');
  assert.match((res.diagnostics ?? []).map((d) => d.message).join(' '), /maxNodes/, 'ErrTotal structuré');
});

test('S3-R3 MINOR (kill-vector) — Tree en VALEUR de Map : tranche ENSEIGNÉE à l\'infer (structGate R6 uniforme), getOr-template vit', () => {
  // les ops exposantes enseignent à l'INFER (jamais l'unsup défensif du lowering)
  for (const op of ['get(1)', 'values()[0]', 'entries()[0].val', 'map((v) -> v)', 'fold(0.0, (a, e) -> a)', 'where((e) -> true)']) {
    assert.match(inferErrsOf(`m = Map.empty(4).insert(1, Tree.node(5.0))\nplot m.${op}.count()`.replace('.count()', op.startsWith('fold') ? '' : '.count()')), /STRUCTURÉE.*Tree|STRUCTURÉE/, op);
  }
  // Tree en CLÉ : représentation cachée — l'assertion vit sur le chemin type-DÉCLARÉ
  // (resolveKind, MOTIF-SENSIBLE : hidden → « CACHÉE », no-cells → « pas de représentation
  // en cellules ») ; le chemin runtime keyGate écrase les 2 motifs sur la même chaîne et
  // serait AVEUGLE au revert (S3-R4 harnais)
  assert.match(inferErrsOf('record W { m: Map(Tree(num, 2), num, 4) }\nplot close'), /représentation CACHÉE/);
  assert.match(inferErrsOf('m = Map.empty(2).insert(Tree.node(1), 5)\nplot m.count()'), /représentation cachée/i); // le chemin runtime reste couvert (message)
  // getOr-template : la SEULE lecture légale d'une valeur-Tree — exécutée
  const data = mkData(3);
  const r = run3(dagOf([
    'm = Map.empty(4).insert(1, Tree.node(5.0, Tree.node(6.0)))',
    'g = m.getOr(1, Tree.unfold(0.0, (s) -> { value: s, kids: [na] }, 2))',
    'plot g.count(), g.flatten()[0]',
    'ga = m.getOr(9, Tree.unfold(7.0, (s) -> { value: s, kids: [na] }, 2))',
    'plot ga.count(), ga.flatten()[0]',
  ].join('\n')), data, 'map-valeur-tree');
  for (let b = 0; b < 3; b++) {
    assert.deepEqual([r.sinks[0].columns[0][b], r.sinks[0].columns[1][b]], [2, 5], 'présent : le tree stocké ENTIER');
    assert.deepEqual([r.sinks[1].columns[0][b], r.sinks[1].columns[1][b]], [1, 7], 'absent : le défaut-template');
  }
});

test('S4-R1 #1 (trou CROSS-FAMILLE hérité S3) — marqueur Tree.empty en charge de ctor à kind déclaré : lecteurs via match-bind (expandMarkerFromKind case tree)', () => {
  const data = mkData(4);
  const r = run3(dagOf([
    'variant W { C(Tree(num, 2)) | D }',
    'w = W.C(Tree.empty(2))',
    'plot match w { C(t) -> t.count(), D -> 0 - 1, na -> 0 - 1 }, match w { C(t) -> (if t.isEmpty() then 1 else 0), D -> 9, na -> 9 }, match w { C(t) -> nz(t.root(), 0 - 7), D -> 9, na -> 9 }',
  ].join('\n')), data, 's4r1-marqueur-tree-charge');
  for (let b = 0; b < 4; b++) {
    assert.equal(r.sinks[0].columns[0][b], 0, 'count du vide déclaré = 0 (avant fix : unsup « défensif » mensonger)');
    assert.equal(r.sinks[0].columns[1][b], 1, 'isEmpty = vrai (défauts par-index sur toutes-na)');
    assert.equal(r.sinks[0].columns[2][b], -7, 'root = na (vide)');
  }
});

test('S4-R5 (classe R3/R4 cross-famille, pré-existant S3.3) — tree.fold/scanUp à λ-résultat DÉCIMAL : belt A11 (les kernels SANS SEED n\'ont aucun garde infer seed-vs-pas)', () => {
  // avant fix : dag forgé → crash 3 moteurs « op dec non interprété » sur programme infer-propre
  assert.match(
    unsupOf('plot Tree.node(1).fold((v, ks) -> 2.00d)'),
    /fold à résultat décimal — SCALAIRE f64 exigé \(convertir avec toFloat, A11\)/,
    'fold catamorphe belte son λ-résultat');
  assert.match(
    unsupOf('t = Tree.node(1).scanUp((v, ks) -> 2.00d)\nplot t.root()'),
    /scanUp à résultat décimal — SCALAIRE f64 exigé/,
    'scanUp idem');
});

test('SCEAU-CAMPAGNE R6 kill-vectors [MAJOR] — les 4 handles Tree gatés (children/parent/insertChild/prune : un BUNDLE ou un DÉCIMAL en handle forgeait un dag crashant les 3 moteurs — le cas NATUREL : parent(children(0)) passe un vec)', () => {
  // bundle en handle : ErrArg INFER enseignant (avant : « op record non interprété » au run)
  assert.match(
    inferErrsOf('t = Tree.node(1, Tree.node(2))\nplot t.parent(t.children(0))'),
    /le handle de parent : SCALAIRE exigé — reçu vec\(num, 2\)/,
    'parent(children(0)) — l\'erreur de projection NATURELLE (children rend un vec)');
  assert.match(
    inferErrsOf('t = Tree.node(1, Tree.node(2))\nplot t.children([1, 0])'),
    /le handle de children : SCALAIRE exigé/,
    'children(vec)');
  assert.match(
    inferErrsOf('t = Tree.node(1)\nplot t.insertChild({a: 1}, 5.0).node'),
    /le handle de insertChild : SCALAIRE exigé — reçu record/,
    'insertChild(record, x)');
  assert.match(
    inferErrsOf('t = Tree.node(1, Tree.node(2))\nplot t.prune(Set.empty(2)).count()'),
    /le handle de prune : SCALAIRE exigé — reçu Set/,
    'prune(container)');
  // handle DÉCIMAL : ceinture A11 au dag (la même que Deque.at — miroir S4-R3)
  assert.match(
    unsupOf('t = Tree.node(1, Tree.node(2))\nplot nz(t.parent(1.5d), 0 - 1)'),
    /handle de parent décimal — convertir avec toFloat \(A11\)/,
    'handle décimal = belt A11 nommé');
  // les handles SCALAIRES inchangés (0 régression)
  const data = mkData(4);
  const r = run3(dagOf('t = Tree.node(1, Tree.node(2))\nplot t.children(0)[0], nz(t.parent(99), 0 - 1)'), data, 'r6-handles-sains');
  for (let b = 0; b < 4; b++) {
    assert.equal(r.sinks[0].columns[0][b], 1, 'children(0)[0] = handle du 1er kid');
    assert.equal(r.sinks[0].columns[1][b], -1, 'parent(99) = na (invalide, règle 2)');
  }
});
