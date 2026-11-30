// src/flux/lang/collections-deque.test.mjs — S4 flux-collections : Deque (anneau D1)
// S4.0 : kind {k:'deque';el;n} + treillis N-RIGIDE (patron map/set/tree), cellules e{i}@{c}
// + hd@/ln@ (@ TERMINAL, injectivité F5 motif (4) ; D1 : fenêtre dense modulaire, cellules
// HORS fenêtre = na — plan S4-DEQUE-PLAN D-1/D-2), marqueur empty@deque@N, signature
// structurelle (suffixe hd@/ln@ discriminant vs tree rt@/fh@), resolveKind Deque(κ, N),
// gates PROACTIVES leçon S3-R3/R4 : clé-deque = CACHÉE (chemin type-déclaré), structured.
// Run : node --test --experimental-strip-types src/flux/lang/collections-deque.test.mjs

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
  BOT, NUM, PRICE, LIT, CLOCK, vec, record,
} from './kinds.ts';
import {
  cellCountOf, dequeCellNames, treeCellNames, emptyMarkerName, parseEmptyMarker, containerSigOf,
} from './collections.ts';

const DEQUE = (el, n) => ({ k: 'deque', el, n });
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
/** harnais 3 moteurs u64 (copie EXACTE du harnais map-set/tree — batch ≡ live ≡ wasm au byte). */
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

test('S4.0 treillis — kindEq/leq/join/meet de Deque : N-RIGIDE, composante-à-composante, familles jamais confondues', () => {
  const d4n = DEQUE(NUM, 4), d4n2 = DEQUE(NUM, 4), d8n = DEQUE(NUM, 8), d4p = DEQUE(PRICE, 4);
  // kindEq : composante + N + famille
  assert.ok(kindEq(d4n, d4n2), 'eq même forme');
  assert.ok(!kindEq(d4n, d8n), 'eq N ≠');
  assert.ok(!kindEq(d4n, d4p), 'eq él ≠');
  assert.ok(!kindEq(d4n, TREE(NUM, 4)), 'eq famille ≠ (deque vs tree — MÊME géométrie {el,n} : la famille discrimine)');
  assert.ok(!kindEq(d4n, { k: 'set', key: NUM, n: 4 }), 'eq famille ≠ (set)');
  // leq : covariant à N ÉGAL, jamais d'élargissement
  assert.ok(leq(d4n, d4n2) !== false, 'leq réflexif');
  assert.equal(leq(d4n, d8n), false, 'leq N ≠ = false (RIGIDE)');
  assert.ok(leq(DEQUE(BOT, 4), d4n) !== false, 'Deque(⊥,4) ⊑ Deque(num,4) — la forme C.empty');
  assert.equal(leq(d4n, DEQUE(BOT, 4)), false, 'concret ⋢ ⊥-forme');
  assert.equal(leq(d4n, TREE(NUM, 4)), false, 'leq cross-famille = false');
  // join : N ≠ ⇒ ⊤ ; él componentwise ; cross-famille ⇒ ⊤
  assert.equal(join(d4n, d8n).k, 'top', 'join N ≠ = ⊤');
  assert.ok(kindEq(join(d4n, DEQUE(BOT, 4)), d4n), 'join avec ⊥-forme = concret');
  assert.equal(join(d4n, TREE(NUM, 4)).k, 'top', 'join cross-famille deque/tree = ⊤ (jamais un pont accidentel)');
  assert.equal(join(d4n, NUM).k, 'top', 'join avec scalaire = ⊤');
  const jv = join(DEQUE(LIT, 4), d4n);
  assert.equal(jv.k, 'deque', 'join él : componentwise');
  assert.equal(jv.n, 4, 'join garde N');
  // meet : N ≠ ⇒ ⊥ ; PAS de réduction deep-⊥ (Deque(⊥,N) = kind de Deque.empty(N), GLB exact)
  assert.equal(meet(d4n, d8n).k, 'bot', 'meet N ≠ = ⊥');
  const m = meet(d4n, d4p);
  assert.equal(m.k, 'deque', 'meet reste deque (jamais réduit deep-⊥)');
  assert.ok(kindEq(m.el, meet(NUM, PRICE)), 'meet él componentwise');
  const mb = meet(DEQUE(CLOCK, 4), d4n);
  assert.equal(mb.k, 'deque', 'meet él incomparables : reste deque');
  assert.equal(mb.el.k, 'bot', 'él clock∧num = ⊥ SIGNIFIANT (la ⊥-forme)');
  assert.equal(meet(d4n, TREE(NUM, 4)).k, 'bot', 'meet cross-famille = ⊥');
  // showKind
  assert.equal(showKind(d4n), 'Deque(num, 4)', 'showKind');
  assert.equal(showKind(DEQUE(record([{ name: 'w', kind: NUM }]), 2)), 'Deque(record{w: num}, 2)', 'showKind composite');
});

test('S4.0 cellules — dequeCellNames golden (e-bloc slot-majeur puis hd@/ln@ à @ TERMINAL) + cellCountOf', () => {
  assert.deepEqual(dequeCellNames(1, 2), ['e0@0', 'e1@0', 'hd@', 'ln@'], 'N=2, |G|=1');
  assert.deepEqual(dequeCellNames(2, 1), ['e0@0', 'e0@1', 'hd@', 'ln@'], 'N=1, |G|=2');
  assert.deepEqual(dequeCellNames(1, 1), ['e0@0', 'hd@', 'ln@'], 'N=1, |G|=1 (forme minimale, 3 champs)');
  assert.equal(cellCountOf(DEQUE(NUM, 4)), 4 + 2, 'N·|G| + 2 (hd + ln)');
  assert.equal(cellCountOf(DEQUE(record([{ name: 'a', kind: NUM }, { name: 'b', kind: NUM }]), 2)), 4 + 2, 'κ composite');
  assert.equal(cellCountOf(DEQUE(CLOCK, 2)), null, 'κ sans cellules ⇒ null (tranche aux ops)');
  assert.equal(cellCountOf(DEQUE(vec(NUM, 3), 2)), 6 + 2, 'κ vec');
});

test('S4.0 marqueur + signature — empty@deque@N, sig concrète round-trip, near-misses REJETÉS, JAMAIS confondu avec tree (anti-forgerie F5)', () => {
  // marqueur
  assert.equal(emptyMarkerName('deque', 7), 'empty@deque@7', 'nom');
  assert.deepEqual(parseEmptyMarker('empty@deque@7'), { fam: 'deque', n: 7 }, 'parse');
  assert.equal(parseEmptyMarker('empty@dequeue@7'), null, 'famille inconnue (segment EXACT)');
  const mkSig = containerSigOf(['empty@deque@3']);
  assert.deepEqual(mkSig, { fam: 'deque', n: 3, kCells: null, vCells: null }, 'sig marqueur (kCells null ⇔ marqueur ; gCells ABSENT — présent ⟺ concret)');
  // sig concrète : round-trip depuis les noms canoniques
  for (const [gc, n] of [[1, 1], [1, 4], [2, 3], [3, 2]]) {
    const sig = containerSigOf(dequeCellNames(gc, n));
    assert.deepEqual(sig, { fam: 'deque', n, kCells: gc, vCells: null, gCells: gc }, `round-trip gc=${gc} n=${n} (kCells aliasé |G|)`);
  }
  // near-misses : chaque mutilation du motif DOIT rendre null (jamais une sig forgée)
  const good = dequeCellNames(1, 2);
  assert.equal(containerSigOf(good.slice(0, -1)), null, 'ln@ manquant');
  assert.equal(containerSigOf(good.slice(0, -2)), null, 'hd@+ln@ manquants (e-bloc seul)');
  assert.equal(containerSigOf(good.slice().reverse()), null, 'ordre inversé');
  const swapped = good.slice(); [swapped[2], swapped[3]] = [swapped[3], swapped[2]];
  assert.equal(containerSigOf(swapped), null, 'hd@/ln@ intervertis');
  assert.equal(containerSigOf(['e0@0']), null, 'e-cellule seule');
  assert.equal(containerSigOf([...good, 'x']), null, 'champ étranger en queue');
  const holed = good.slice(); holed[1] = 'e2@0';
  assert.equal(containerSigOf(holed), null, 'trou d\'index e');
  assert.equal(containerSigOf(['e0@0', 'e0@2', 'hd@', 'ln@']), null, 'trou d\'index de cellule (e0@1 manquant)');
  // familles JAMAIS confondues : suffixe rt@/fh@ (tree) vs hd@/ln@ (deque)
  assert.equal(containerSigOf(treeCellNames(1, 2)).fam, 'tree', 'tree intact (rt@/fh@)');
  assert.equal(containerSigOf(dequeCellNames(1, 2)).fam, 'deque', 'deque reconnu (hd@/ln@)');
  assert.equal(containerSigOf(['e0@0', 'e1@0', 'rt@', 'fh@']), null, 'suffixe tree SANS blocs fc/ns = ni tree ni deque');
  assert.equal(containerSigOf(['k0@0', 'k1@0']).fam, 'set', 'set intact');
});

test('S4.0 resolveKind — Deque(κ, N) : miroir Map/Set/Tree (N const borné, garde user-decl, κ = doctrine des VALEURS)', () => {
  // décl propres (variant payload = la position kindExpr des tests S2/S3)
  cleanDecl('variant W { C(Deque(num, 4)) | D }');
  cleanDecl('record P { w: num, d: num }\nvariant W { C(Deque(P, 6)) | D }'); // κ composite
  cleanDecl('variant W { C(Deque(price, 8)) | D }');
  // arité / bornes N
  assert.match(inferErrsOf('variant W { C(Deque(num)) | D }\nplot close'), /Deque\(κ, N\) attend 2 arguments/);
  assert.match(inferErrsOf('variant W { C(Deque(num, 0)) | D }\nplot close'), /entier CONST 0 < N/);
  assert.match(inferErrsOf('variant W { C(Deque(num, 2.5)) | D }\nplot close'), /entier CONST/);
  assert.match(inferErrsOf('variant W { C(Deque(num, 20000)) | D }\nplot close'), /N ≤/);
  // κ string : PASSE la décl (tranche aux ops — doctrine des valeurs Map §5)
  cleanDecl('variant W { C(Deque(string, 4)) | D }');
  // garde user-decl : un `variant Deque` pré-existant garde le nom (jamais le kind container)
  cleanDecl('variant Deque { A | B }\nvariant W { C(Deque) | D }');
});

test('S4.0 gates PROACTIVES (leçon S3-R3/R4 appliquée à l\'écriture, pas découverte au sceau) — clé-deque CACHÉE (chemin type-DÉCLARÉ, motif-sensible), valeur-deque déclarable', () => {
  // clé-deque rejetée par le MOTIF 'hidden' — assertion sur le chemin type-DÉCLARÉ
  // (leçon R4 : le keyGate runtime rabat les motifs ; seul le chemin déclaré est motif-sensible)
  assert.match(
    inferErrsOf('record W { m: Map(Deque(num, 2), num, 4) }\nplot close'),
    /représentation CACHÉE/,
    'clé-deque de Map = CACHÉE (jamais no-cells — un deque A des cellules)');
  assert.match(
    inferErrsOf('record W { s: Set(Deque(num, 2), 4) }\nplot close'),
    /représentation CACHÉE/,
    'clé-deque de Set = CACHÉE');
  // valeur-deque DÉCLARABLE (doctrine des valeurs : la tranche vit aux ops, jamais à la décl)
  cleanDecl('variant W { C(Map(num, Deque(num, 2), 3)) | D }');
  cleanDecl('variant W { C(Tree(Deque(num, 2), 3)) | D }'); // deque comme κ de Tree : décl propre
  // NOTE : le témoin structGate EXÉCUTABLE (op exposante → tranche enseignée à l'infer)
  // arrive en S4.1 avec Deque.empty — le prédicat `structured` porte 'deque' dès S4.0,
  // et flatten/scanDown de treeCall passent par la liste UNIQUE structuredEl (S4.0 a
  // unifié l'énumération dupliquée de flatten, qui avait dérivé — kill-vector S4.1 :
  // Tree.node(Deque.empty(2), [na]).flatten() → ErrArg STRUCTURÉ).
});

test('S4.1 ctor + occupation — Deque.empty(N) marqueur : cap const (⊥ légal, à travers select), lectures ⊥-crispes ENSEIGNÉES, messages API des 2 sens, ?? marqueurs, précédence user-decl', () => {
  const data = mkData(4);
  // cap = const du kind, ⊥ légal ; select whole-value de 2 marqueurs = marqueur vivant ;
  // ?? entre marqueurs (contOf route, probe mono-champ na → fallback — vides identiques)
  const r = run3(dagOf('plot Deque.empty(5).cap(), (if close > 102 then Deque.empty(4) else Deque.empty(4)).cap(), (Deque.empty(2) ?? Deque.empty(2)).cap()'), data, 'cap-marqueur');
  for (let b = 0; b < 4; b++) {
    assert.equal(r.sinks[0].columns[0][b], 5, `cap (barre ${b})`);
    assert.equal(r.sinks[0].columns[1][b], 4, 'cap à travers le select');
    assert.equal(r.sinks[0].columns[2][b], 2, 'cap à travers ??');
  }
  // lectures sur ⊥ = ErrArg ENSEIGNÉ (règle crisp §5, uniforme S2/S3)
  for (const m of ['count()', 'isEmpty()', 'isFull()', 'peekFront()', 'peekBack()', 'at(0)']) {
    assert.match(inferErrsOf(`plot Deque.empty(3).${m}`), /Deque au kind encore ⊥ — construisez concret/);
  }
  // méthode Map/Tree sur un Deque → API §3.2 nommée ; peekFront sur Map/Tree → leurs APIs
  assert.match(inferErrsOf('plot Deque.empty(3).insert(1, 2).count()'), /n'est pas une méthode Deque — l'API §3\.2/);
  assert.match(inferErrsOf('plot Deque.empty(3).root()'), /n'est pas une méthode Deque/);
  assert.match(inferErrsOf('plot Map.empty(3).peekFront()'), /n'est pas une méthode Map/);
  assert.match(inferErrsOf('plot Tree.empty(3).peekFront()'), /n'est pas une méthode Tree/);
  // N invalides (même machinerie cap que Map/Set/Tree) + arité
  assert.match(inferErrsOf('plot Deque.empty(0).cap()'), /capacité invalide|entier CONST/);
  assert.match(inferErrsOf('variant W { C(Deque(num, 2)) | D }\nplot Deque.empty(2).cap(1)'), /attend \(\)/);
  // précédence user-decl au membre-nullaire-qualifié (trou S2 fixé S3.1a — témoin deque)
  const r2 = run3(dagOf('variant Deque { A | B }\nplot match Deque.A { A -> 1, B -> 2, na -> 0 }'), data, 'user-decl-qualifié');
  for (let b = 0; b < 4; b++) assert.equal(r2.sinks[0].columns[0][b], 1, 'Deque.A résolu au variant utilisateur');
});

test('S4.1 kill-vector structuredEl UNIFIÉ (S4.0) — un él deque DANS Tree : flatten = ErrArg STRUCTURÉ enseigné ; l\'imbriqué ⊥ non-concrétisé = message honnête', () => {
  // la liste unique structuredEl (S4.0 : l'énumération dupliquée de flatten avait dérivé —
  // sans le fix, flatten sur Tree(Deque(⊥,2)) passait la gate R6 vers l'aval indéfini)
  assert.match(
    inferErrsOf('plot Tree.node(Deque.empty(2)).flatten()'),
    /flatten exposerait un élément STRUCTURÉ \(Deque\(⊥, 2\)\)/,
    'flatten gate l\'él deque (liste UNIQUE structuredEl)');
  // sans exposition : le lowering nomme honnêtement le marqueur imbriqué non-concrétisé
  assert.match(
    unsupOf('plot Tree.node(Deque.empty(2)).count()'),
    /container au kind encore ⊥ \(C\.empty non concrétisé\)/,
    'valeur-marqueur imbriquée : message honnête (jamais un silencieux)');
});

test('S4.2 push*/pop* — FIFO/LIFO/donneuse, UN bit ok (D-3), plein/vide/na-scalaire INCHANGÉS, byte-id 3 moteurs', () => {
  const data = mkData(4);
  // donneuse (marqueur→concret par le join) + FIFO de base — front→back canonique
  const r1 = run3(dagOf('d = Deque.empty(3).pushBack(10).pushBack(20).pushBack(30)\nplot d.count(), d.peekFront(), d.peekBack(), d.at(1)'), data, 'fifo-base');
  for (let b = 0; b < 4; b++) {
    assert.equal(r1.sinks[0].columns[0][b], 3, 'count');
    assert.equal(r1.sinks[0].columns[1][b], 10, 'peekFront');
    assert.equal(r1.sinks[0].columns[2][b], 30, 'peekBack');
    assert.equal(r1.sinks[0].columns[3][b], 20, 'at(1)');
  }
  // plein ⇒ inchangé silencieux (éviction EXPLICITE §3.2) — le 99 REJETÉ
  const r2 = run3(dagOf('d = Deque.empty(2).pushBack(1).pushBack(2).pushBack(99)\nplot d.count(), d.at(0), d.at(1), d.isFull()'), data, 'plein-inchangé');
  for (let b = 0; b < 4; b++) {
    assert.equal(r2.sinks[0].columns[0][b], 2, 'count plein');
    assert.equal(r2.sinks[0].columns[1][b], 1, 'at(0) intact');
    assert.equal(r2.sinks[0].columns[2][b], 2, 'at(1) intact');
    assert.equal(r2.sinks[0].columns[3][b], 1, 'isFull');
  }
  // push(na) SCALAIRE = no-op (dense §3.2) ; le suivant s'écrit à sa place
  const r3 = run3(dagOf('d = Deque.empty(2).pushBack(na).pushBack(5)\nplot d.count(), d.peekFront()'), data, 'push-na-noop');
  for (let b = 0; b < 4; b++) {
    assert.equal(r3.sinks[0].columns[0][b], 1, 'count na sauté');
    assert.equal(r3.sinks[0].columns[1][b], 5, 'peekFront = 5');
  }
  // pop* sur ⊥-forme = ErrArg ENSEIGNÉ (rien à retirer d'un kind jamais construit)
  assert.match(inferErrsOf('d = Deque.empty(2).popFront().popBack()\nplot d.count()'), /Deque au kind encore ⊥/);
  // éviction explicite (l'idiome spec §3.2) : fenêtre glissante 2 → [2, 3]
  const r4 = run3(dagOf('d = Deque.empty(2).pushBack(1).pushBack(2)\ne = (if d.isFull() then d.popFront() else d).pushBack(3)\nplot e.count(), e.peekFront(), e.peekBack()'), data, 'éviction-explicite');
  for (let b = 0; b < 4; b++) {
    assert.equal(r4.sinks[0].columns[0][b], 2, 'count glissant');
    assert.equal(r4.sinks[0].columns[1][b], 2, 'front glissé');
    assert.equal(r4.sinks[0].columns[2][b], 3, 'back = poussé');
  }
  // arités
  assert.match(inferErrsOf('plot Deque.empty(2).pushBack()'), /attend \(x\)/);
  assert.match(inferErrsOf('d = Deque.empty(2).pushBack(1)\nplot d.popFront(9).count()'), /attend \(\)/);
  // ErrDim : él inconciliable (record vs num — join ⊤)
  assert.match(inferErrsOf('plot Deque.empty(2).pushBack(1).pushBack({a: 2}).count()'), /inconciliable/);
});

test('S4.2 WRAPAROUND (matrice D-14) — slot réutilisé plein-tour, pushFront wrap immédiat, NETTOYAGE des pops prouvé (canonicité D1)', () => {
  const data = mkData(4);
  // plein → popFront → pushBack : fenêtre WRAPPÉE (hd=1, slot 0 réutilisé)
  const r1 = run3(dagOf('d = Deque.empty(3).pushBack(10).pushBack(20).pushBack(30).popFront().pushBack(40)\nplot d.count(), d.at(0), d.at(1), d.at(2), d.peekBack(), d.isFull()'), data, 'wrap-plein-tour');
  for (let b = 0; b < 4; b++) {
    assert.equal(r1.sinks[0].columns[0][b], 3, 'count wrappé');
    assert.equal(r1.sinks[0].columns[1][b], 20, 'at(0) = nouveau front');
    assert.equal(r1.sinks[0].columns[2][b], 30, 'at(1)');
    assert.equal(r1.sinks[0].columns[3][b], 40, 'at(2) = slot 0 physique réutilisé');
    assert.equal(r1.sinks[0].columns[4][b], 40, 'peekBack wrappé');
    assert.equal(r1.sinks[0].columns[5][b], 1, 'isFull re-plein');
  }
  // pushFront sur VIDE : hd recule à N−1 dès le premier (fenêtre wrappée d'entrée)
  const r2 = run3(dagOf('d = Deque.empty(3).pushFront(9).pushFront(8)\nplot d.count(), d.at(0), d.at(1), d.peekFront(), d.peekBack()'), data, 'pushFront-wrap');
  for (let b = 0; b < 4; b++) {
    assert.equal(r2.sinks[0].columns[0][b], 2, 'count');
    assert.equal(r2.sinks[0].columns[1][b], 8, 'at(0) = dernier pushFront');
    assert.equal(r2.sinks[0].columns[2][b], 9, 'at(1) = premier');
    assert.equal(r2.sinks[0].columns[3][b], 8, 'peekFront');
    assert.equal(r2.sinks[0].columns[4][b], 9, 'peekBack');
  }
  // KILL-VECTOR nettoyage : popBack PUIS popFront → vide à hd décalé ; peekBack lit
  // (hd+ln−1)%N = un slot PHYSIQUE qui portait 10 — un pop-sans-nettoyage le rendrait
  const r3 = run3(dagOf('d = Deque.empty(2).pushBack(10).pushBack(20).popBack().popFront()\nplot d.count(), d.peekBack(), d.peekFront(), d.isEmpty()'), data, 'nettoyage-pops');
  for (let b = 0; b < 4; b++) {
    assert.equal(r3.sinks[0].columns[0][b], 0, 'count vide');
    assert.ok(Number.isNaN(r3.sinks[0].columns[1][b]), 'peekBack = na (slot NETTOYÉ — mutant pop-sale TUÉ)');
    assert.ok(Number.isNaN(r3.sinks[0].columns[2][b]), 'peekFront = na');
    assert.equal(r3.sinks[0].columns[3][b], 1, 'isEmpty');
  }
  // ABA : pop puis push — le slot physique se réécrit, at() suit la fenêtre logique
  const r4 = run3(dagOf('d = Deque.empty(2).pushBack(1).popFront().pushBack(2).pushFront(3)\nplot d.count(), d.at(0), d.at(1)'), data, 'aba-slots');
  for (let b = 0; b < 4; b++) {
    assert.equal(r4.sinks[0].columns[0][b], 2, 'count ABA');
    assert.equal(r4.sinks[0].columns[1][b], 3, 'at(0) = pushFront');
    assert.equal(r4.sinks[0].columns[2][b], 2, 'at(1) = pushBack');
  }
  // at fenêtre-gardé sur anneau WRAPPÉ (hd=1, ln=1) : i≥ln, i<0, i non-entier → na
  // (ici les positions modulaires (1+1)%3=2 et (1+2)%3=0 sont des slots MORTS — l'alias
  // plein-tour sur slot VIVANT est tué par le kill-vector S4-R1 #2 ci-dessous)
  const r5 = run3(dagOf('d = Deque.empty(3).pushBack(1).pushBack(2).popFront()\nplot d.at(0), d.at(1), d.at(2), d.at(0-1), d.at(0.5)'), data, 'at-garde');
  for (let b = 0; b < 4; b++) {
    assert.equal(r5.sinks[0].columns[0][b], 2, 'at(0) = le seul vivant');
    assert.ok(Number.isNaN(r5.sinks[0].columns[1][b]), 'at(1) ≥ ln → na');
    assert.ok(Number.isNaN(r5.sinks[0].columns[2][b]), 'at(2) ≥ ln → na (jamais l\'alias plein-tour)');
    assert.ok(Number.isNaN(r5.sinks[0].columns[3][b]), 'at(−1) → na');
    assert.ok(Number.isNaN(r5.sinks[0].columns[4][b]), 'at(0.5) → na (index non-entier, politique vec)');
  }
});

test('S4.2 composite (doctrine (d)) — tout-na STOCKÉ (l\'occupation vit sur ln), peek/at gatés STRUCTURÉ, ?? ln-probe (D-10)', () => {
  const data = mkData(4);
  // composite : présent MÊME tout-na (≠ vec où tout-na = absence — divergence NOMMÉE note (c)/(d))
  const r1 = run3(dagOf('d = Deque.empty(2).pushBack({a: close, b: 1}).pushBack({a: na, b: na})\nplot d.count(), d.isFull()'), data, 'composite-tout-na');
  for (let b = 0; b < 4; b++) {
    assert.equal(r1.sinks[0].columns[0][b], 2, 'count : le tout-na COMPTE (doctrine (d))');
    assert.equal(r1.sinks[0].columns[1][b], 1, 'isFull');
  }
  // exposition nue gatée (structGate R6) — kill-vector peek composite
  assert.match(inferErrsOf('plot Deque.empty(2).pushBack({a: close, b: 1}).peekFront()'), /peekFront exposerait un élément STRUCTURÉ/);
  assert.match(inferErrsOf('plot Deque.empty(2).pushBack({a: close, b: 1}).at(0)'), /at exposerait un élément STRUCTURÉ/);
  // ?? whole-value : deque VIDE ?? d2 = d2 ENTIER (probe nz(ln,0)≠0 — JAMAIS la someness
  // des cellules : hd/ln du vide concret sont SOME-0, le piège tree-S3.5 transposé)
  const r2 = run3(dagOf('e = Deque.empty(2).pushBack(1).popFront()\nf = Deque.empty(2).pushBack(7)\nplot (e ?? f).peekFront(), (f ?? e).peekFront(), (e ?? f).count()'), data, 'nafix-ln-probe');
  for (let b = 0; b < 4; b++) {
    assert.equal(r2.sinks[0].columns[0][b], 7, 'vide ?? f = f ENTIER');
    assert.equal(r2.sinks[0].columns[1][b], 7, 'non-vide ?? e = lui-même');
    assert.equal(r2.sinks[0].columns[2][b], 1, 'count du remède');
  }
});

test('S4.3 Deque.of — compaction na-sautée STABLE (D-8) : hd=0, ordre source, cap=N source, byte-préservation −0, el ⊥ légal', () => {
  const data = mkData(4);
  // compaction : na internes SAUTÉS, ordre front→back = ordre source, cap préservé
  const r1 = run3(dagOf('d = Deque.of([3, na, 7, na])\nplot d.count(), d.at(0), d.at(1), d.peekBack(), d.cap(), d.isFull(), d.at(2)'), data, 'of-compaction');
  for (let b = 0; b < 4; b++) {
    assert.equal(r1.sinks[0].columns[0][b], 2, 'count = 2 (na sautés)');
    assert.equal(r1.sinks[0].columns[1][b], 3, 'at(0) = premier some');
    assert.equal(r1.sinks[0].columns[2][b], 7, 'at(1) = second (ordre STABLE)');
    assert.equal(r1.sinks[0].columns[3][b], 7, 'peekBack');
    assert.equal(r1.sinks[0].columns[4][b], 4, 'cap = N source');
    assert.equal(r1.sinks[0].columns[5][b], 0, 'pas plein (2 < 4)');
    assert.ok(Number.isNaN(r1.sinks[0].columns[6][b]), 'at(2) hors fenêtre');
  }
  // source RUNTIME (pas littérale pure) — byte-id 3 moteurs
  const r2 = run3(dagOf('d = Deque.of([close, na, open])\nplot d.count(), d.at(0), d.at(1)'), data, 'of-runtime');
  for (let b = 0; b < 4; b++) {
    assert.equal(r2.sinks[0].columns[0][b], 2, 'count runtime');
    assert.equal(r2.sinks[0].columns[1][b], 100 + b, 'at(0) = close');
    assert.equal(r2.sinks[0].columns[2][b], 99 + b, 'at(1) = open (le na du milieu sauté)');
  }
  // of compacte hd=0 : le push suivant écrit à (0+ln)%N — trous re-remplis
  const r3 = run3(dagOf('d = Deque.of([3, na, 7]).pushBack(9)\nplot d.count(), d.at(2)'), data, 'of-puis-push');
  for (let b = 0; b < 4; b++) {
    assert.equal(r3.sinks[0].columns[0][b], 3, 'count après push');
    assert.equal(r3.sinks[0].columns[1][b], 9, 'at(2) = poussé dans le slot libéré par la compaction');
  }
  // byte-préservation : −0 est SOME (compté) et son bit de signe TRAVERSE (1/−0 = −∞ ;
  // NB : 0−0.0 = +0 en IEEE round-to-nearest — le −0 se fabrique par (0−1)*0)
  const r4 = run3(dagOf('d = Deque.of([(0-1) * 0, 2])\nplot d.count(), 1 / d.peekFront()'), data, 'of-moins-zero');
  for (let b = 0; b < 4; b++) {
    assert.equal(r4.sinks[0].columns[0][b], 2, '−0 est SOME (jamais confondu avec na)');
    assert.equal(r4.sinks[0].columns[1][b], -Infinity, '−0 byte-PRÉSERVÉ (1/−0 = −∞)');
  }
  // el ⊥ (source toute-na) : la ⊥-forme reste — lecteurs needForm ENSEIGNÉS
  assert.match(inferErrsOf('d = Deque.of([na, na])\nplot d.count()'), /Deque au kind encore ⊥/);
  // gates : non-vec, arité, el structuré
  assert.match(inferErrsOf('plot Deque.of(5).count()'), /Deque\.of attend un vec ou un container — reçu lit/); // message élargi S5.4 (auto-pont)
  assert.match(inferErrsOf('plot Deque.of([1], [2]).count()'), /attend \(v\)/);
  assert.match(inferErrsOf('v = [{a: 1}, {a: 2}]\nplot Deque.of(v).count()'), /éléments STRUCTURÉS|hors tranche/);
});

test('S4.4 fold/map/where — pli ordonné front→back na-skip (D-6), map IN-PLACE structure-préservante + vivant-na (D-5), where retire + re-compacte hd=0 (D-7)', () => {
  const data = mkData(4);
  // fold sur fenêtre WRAPPÉE : ordre front→back EXACT (base-10 discriminant), na-skip
  const r1 = run3(dagOf('d = Deque.of([1, 2, 3]).popFront().pushBack(10)\nplot d.fold(0, (a, x) -> a + x), d.fold(0, (a, x) -> a * 10 + x)'), data, 'fold-wrappé');
  for (let b = 0; b < 4; b++) {
    assert.equal(r1.sinks[0].columns[0][b], 15, 'Σ [2,3,10]');
    assert.equal(r1.sinks[0].columns[1][b], 240, 'ordre front→back ((2)·10+3)·10+10 — un ordre physique donnerait autre chose');
  }
  // fold : seed runtime + dimension (price) ; seed composite GATÉ
  const r2 = run3(dagOf('d = Deque.of([1, 2])\nplot d.fold(close, (a, x) -> a + x)'), data, 'fold-seed-runtime');
  for (let b = 0; b < 4; b++) assert.equal(r2.sinks[0].columns[0][b], 100 + b + 3, 'close + 1 + 2');
  assert.match(inferErrsOf('d = Deque.of([1, 2])\nplot d.fold({a: 0}, (a, x) -> a)'), /accumulateur COMPOSITE/);
  // map IN-PLACE sur fenêtre wrappée : hd/ln VERBATIM (count/at/peek suivent la fenêtre)
  const r3 = run3(dagOf('d = Deque.of([1, 2, 3]).popFront().pushBack(10)\nm = d.map((x) -> x * 2)\nplot m.count(), m.at(0), m.at(1), m.at(2), m.peekBack()'), data, 'map-wrappé');
  for (let b = 0; b < 4; b++) {
    assert.equal(r3.sinks[0].columns[0][b], 3, 'count préservé');
    assert.equal(r3.sinks[0].columns[1][b], 4, 'at(0) = 2·2');
    assert.equal(r3.sinks[0].columns[2][b], 6, 'at(1) = 3·2');
    assert.equal(r3.sinks[0].columns[3][b], 20, 'at(2) = 10·2 (slot wrappé)');
    assert.equal(r3.sinks[0].columns[4][b], 20, 'peekBack');
  }
  // map → VIVANT-na (pin D-5 miroir tree.map) : count INCHANGÉ, la valeur na, le fold la SAUTE (D-6)
  const r4 = run3(dagOf('d = Deque.of([1, 2, 3])\nm = d.map((x) -> if x == 2 then na else x)\nplot m.count(), m.at(1), m.fold(0, (a, x) -> a + x)'), data, 'map-vivant-na');
  for (let b = 0; b < 4; b++) {
    assert.equal(r4.sinks[0].columns[0][b], 3, 'count : le vivant-na COMPTE (occupation = ln)');
    assert.ok(Number.isNaN(r4.sinks[0].columns[1][b]), 'at(1) = na (la valeur)');
    assert.equal(r4.sinks[0].columns[2][b], 4, 'fold saute le vivant-na (pli par VALEUR, D-6)');
  }
  // map → R COMPOSITE : STOCKÉ (gcR>1), exposition nue gatée
  const r5 = run3(dagOf('d = Deque.of([1, 2])\nm = d.map((x) -> {a: x, b: x * 2})\nplot m.count()'), data, 'map-composite');
  for (let b = 0; b < 4; b++) assert.equal(r5.sinks[0].columns[0][b], 2, 'count composite');
  assert.match(inferErrsOf('d = Deque.of([1, 2])\nplot d.map((x) -> {a: x}).peekFront()'), /peekFront exposerait un élément STRUCTURÉ/);
  // where sur fenêtre wrappée : RETIRE + re-compacte hd'=0, ordre front→back préservé
  const r6 = run3(dagOf('d = Deque.of([5, 2, 8, 1]).popFront().pushBack(9)\nw = d.where((x) -> x > 2)\nplot w.count(), w.at(0), w.at(1), w.peekBack()'), data, 'where-wrappé');
  for (let b = 0; b < 4; b++) {
    assert.equal(r6.sinks[0].columns[0][b], 2, 'count filtré ([2,8,1,9] > 2 → [8,9])');
    assert.equal(r6.sinks[0].columns[1][b], 8, 'at(0) ordre préservé');
    assert.equal(r6.sinks[0].columns[2][b], 9, 'at(1)');
    assert.equal(r6.sinks[0].columns[3][b], 9, 'peekBack');
  }
  // pred na = FAUX (retiré — S2 :2320 miroir) ; tout-retiré = VIDE canonique
  const r7 = run3(dagOf('d = Deque.of([1, na, 3])\nw = d.where((x) -> if x == 1 then na else 1)\nplot w.count(), w.peekFront()'), data, 'where-pred-na');
  for (let b = 0; b < 4; b++) {
    assert.equal(r7.sinks[0].columns[0][b], 1, 'pred(1)=na retiré, pred(3)=1 gardé');
    assert.equal(r7.sinks[0].columns[1][b], 3, 'front = 3');
  }
  const r8 = run3(dagOf('d = Deque.of([1, 2])\nw = d.where((x) -> 0)\nplot w.count(), w.isEmpty()'), data, 'where-tout-retiré');
  for (let b = 0; b < 4; b++) assert.equal(r8.sinks[0].columns[1][b], 1, 'vide canonique');
  // KILL-VECTOR fantômes : λ CONSTANTE vraie — les positions hors-fenêtre (na) ne sont
  // JAMAIS gardées (keep = isSome ∧ truthy0 : sans isSome, ln gonflerait à 4)
  const r9 = run3(dagOf('d = Deque.of([7, na, na, na])\nw = d.where((x) -> 1)\nplot w.count(), w.peekFront(), w.at(1)'), data, 'where-fantômes');
  for (let b = 0; b < 4; b++) {
    assert.equal(r9.sinks[0].columns[0][b], 1, 'count = 1 (fantômes hors-fenêtre TUÉS par isSome)');
    assert.equal(r9.sinks[0].columns[1][b], 7, 'front = 7');
    assert.ok(Number.isNaN(r9.sinks[0].columns[2][b]), 'at(1) = na');
  }
  // enchaîné : where → pushBack (le hd'=0 re-compacté rend la suite exacte)
  const r10 = run3(dagOf('d = Deque.of([5, 2, 8]).where((x) -> x > 3).pushBack(6)\nplot d.count(), d.at(0), d.at(1), d.at(2)'), data, 'where-puis-push');
  for (let b = 0; b < 4; b++) {
    assert.equal(r10.sinks[0].columns[0][b], 3, 'count enchaîné');
    assert.equal(r10.sinks[0].columns[1][b], 5, 'at(0)');
    assert.equal(r10.sinks[0].columns[2][b], 8, 'at(1)');
    assert.equal(r10.sinks[0].columns[3][b], 6, 'at(2) = poussé après re-compaction');
  }
  // arités
  assert.match(inferErrsOf('d = Deque.of([1])\nplot d.fold(0)'), /attend \(seed/);
  assert.match(inferErrsOf('d = Deque.of([1])\nplot d.map().count()'), /attend \(\(x\) -> r\)/);
});

test('S4.5 état inter-barres + routes — stateful {d, x}, FENÊTRE GLISSANTE (l\'anneau tourne à travers les barres), gscan @1h + ??-scan, per-run F4, ==/if N-rigide, sonde honnête', () => {
  const data = mkData(12); // commits @1h aux barres 3, 6, 9
  // croissance + rejet-plein : l'état container vit (sonde S2.5 concrétise via pushBack DONNEUSE)
  const r1 = run3(dagOf([
    'st = stateful({d: Deque.empty(3), x: 0}, (p, bar) -> {d: p.d.pushBack(bar.close), x: p.x + 1})',
    'plot st.d.count(), st.d.peekFront(), st.d.peekBack()',
  ].join('\n')), data, 'stateful-deque');
  for (let b = 0; b < 12; b++) {
    assert.equal(r1.sinks[0].columns[0][b], Math.min(1 + b, 3), `croissance + rejet-plein (barre ${b})`);
    assert.equal(r1.sinks[0].columns[1][b], 100, 'peekFront stable (les pushes pleins REJETÉS)');
    assert.equal(r1.sinks[0].columns[2][b], 100 + Math.min(b, 2), 'peekBack = dernier accepté');
  }
  // FENÊTRE GLISSANTE (idiome spec §3.2 éviction explicite DANS le pas) — l'anneau TOURNE
  // à travers les barres (hd fait plusieurs tours physiques) ; PIN idiome seed-CONCRET-VIDE :
  // le pas d'un stateful sur seed-⊥ n'a droit qu'aux DONNEUSES (push*) — isFull/popFront
  // exigent la forme ⇒ `Deque.empty(N).pushBack(0.0).popBack()` type l'élément (miroir
  // du RESET tree par unfold)
  const r2 = run3(dagOf([
    's0 = Deque.empty(3).pushBack(0.0).popBack()',
    'st = stateful({d: s0, x: 0}, (p, bar) -> {d: (if p.d.isFull() then p.d.popFront() else p.d).pushBack(bar.close), x: 0})',
    'plot st.d.count(), st.d.peekFront(), st.d.peekBack(), st.d.at(1)',
  ].join('\n')), data, 'fenêtre-glissante');
  for (let b = 0; b < 12; b++) {
    assert.equal(r2.sinks[0].columns[0][b], Math.min(1 + b, 3), 'count sature');
    assert.equal(r2.sinks[0].columns[1][b], 100 + Math.max(0, b - 2), 'peekFront GLISSE (fenêtre des 3 derniers closes)');
    assert.equal(r2.sinks[0].columns[2][b], 100 + b, 'peekBack = close courant');
    if (b >= 1) assert.equal(r2.sinks[0].columns[3][b], 100 + Math.max(0, b - 2) + 1, 'at(1) = milieu de fenêtre');
  }
  // gscan @1h : count CRISP au warm-up (convention Map R10) + ??-scan : le deque d'ÉTAT
  // VIDE au warm-up FALLBACK (probe ln — D-10), puis le vrai dès le premier commit
  const r3 = run3(dagOf([
    'sg = stateful({d: Deque.empty(3), n: 0}, (p, bar) -> {d: p.d.pushBack(bar.close), n: p.n + 1}) @ "1h"',
    'plot sg.d.count(), (sg.d ?? Deque.of([9.0, na, na])).count(), (sg.d ?? Deque.of([9.0, na, na])).peekFront()',
  ].join('\n')), data, 'gscan-nafix');
  for (let b = 0; b < 12; b++) {
    const units = b < 3 ? 0 : b < 6 ? 1 : b < 9 ? 2 : 3;
    assert.equal(r3.sinks[0].columns[0][b], Math.min(units, 3), 'gscan count crisp (0 au warm-up, jamais na)');
    assert.equal(r3.sinks[0].columns[1][b], units === 0 ? 1 : Math.min(units, 3), '??-scan : fallback [9] au warm-up puis le vrai');
    assert.equal(r3.sinks[0].columns[2][b], units === 0 ? 9 : 102, 'peekFront du remède (premier close commité = 102)');
  }
  // per-run LOI F4 : deque CONST sous @1h visible dès la barre 0 (jamais na au warm-up)
  const r4 = run3(dagOf('dc = Deque.of([1, 2])\nplot dc.count() @ "1h", dc.peekFront() @ "1h"'), data, 'per-run-F4');
  for (let b = 0; b < 12; b++) {
    assert.equal(r4.sinks[0].columns[0][b], 2, 'count per-run barre 0');
    assert.equal(r4.sinks[0].columns[1][b], 1, 'peekFront per-run barre 0 (LOI F4)');
  }
  // if concret PLAT (hd=0) vs WRAPPÉ (hd=1) même N : le select per-cell est COHÉRENT
  const r5 = run3(dagOf([
    'd1 = Deque.of([10, 20, 30])',
    'd2 = Deque.of([40, 50, 60]).popFront().pushBack(70)',
    'z = if close > 101.5 then d1 else d2',
    'plot z.count(), z.peekFront(), z.peekBack(), z.at(1)',
  ].join('\n')), data, 'if-plat-vs-wrappé');
  for (let b = 0; b < 12; b++) {
    const d1Side = 100 + b > 101.5;
    assert.equal(r5.sinks[0].columns[0][b], 3, 'count des deux côtés');
    assert.equal(r5.sinks[0].columns[1][b], d1Side ? 10 : 50, 'peekFront suit la cond');
    assert.equal(r5.sinks[0].columns[2][b], d1Side ? 30 : 70, 'peekBack');
    assert.equal(r5.sinks[0].columns[3][b], d1Side ? 20 : 60, 'at(1) — les liens hd/ln mélangés par-cellule restent cohérents (cond crisp uniforme)');
  }
  // == : containers HORS [CmpEq] (représentation cachée §2)
  assert.match(inferErrsOf('a = Deque.of([1])\nb = Deque.of([1])\nplot (if a == b then 1 else 0)'), /égalité indéfinie entre Deque/);
  // if/?? N-RIGIDES : jamais un pont entre capacités
  assert.match(inferErrsOf('plot (if close > 0 then Deque.of([1, 2]) else Deque.of([1, 2, 3])).count()'), /inconciliables.*⊤|inconciliables/);
  // sonde honnête : un pas qui ne CONCRÉTISE jamais le seed-⊥ = message net (jamais un silencieux)
  assert.match(
    unsupOf('sm = stateful({d: Deque.empty(3), x: 0}, (p, bar) -> {d: p.d, x: p.x + 1})\nplot sm.x'),
    /ne CONCRÉTISE pas le container ⊥/,
    'sonde honnête');
});

test('S4.6 FUZZ seedé vs RefDeque JS (miroir EXACT : anneau hd/ln, pops nettoyants, bit ok unique) — byte-id 3 moteurs ≡ oracle par séquence', () => {
  const data = mkData(3);
  // RefDeque = transcription LITTÉRALE du réseau D-3/D-4 (pushs gatés plein+na, pops
  // nettoyants, peek nus par canonicité, at fenêtre-gardé)
  class RefDeque {
    constructor(n) { this.n = n; this.buf = Array(n).fill(NaN); this.hd = 0; this.ln = 0; }
    pushBack(x) { if (this.ln >= this.n || Number.isNaN(x)) return; this.buf[(this.hd + this.ln) % this.n] = x; this.ln++; }
    pushFront(x) { if (this.ln >= this.n || Number.isNaN(x)) return; this.hd = (this.hd + this.n - 1) % this.n; this.buf[this.hd] = x; this.ln++; }
    popFront() { if (this.ln === 0) return; this.buf[this.hd] = NaN; this.hd = (this.hd + 1) % this.n; this.ln--; }
    popBack() { if (this.ln === 0) return; this.buf[(this.hd + this.ln - 1) % this.n] = NaN; this.ln--; }
    count() { return this.ln; }
    peekFront() { return this.buf[this.hd]; } // NU : canonicité (vide ⇒ cellule na)
    peekBack() { return this.buf[(((this.hd + this.ln - 1) % this.n) + this.n) % this.n]; }
    at(i) { return (Number.isInteger(i) && i >= 0 && i < this.ln) ? this.buf[(this.hd + i) % this.n] : NaN; }
  }
  const mulberry32 = (seed) => () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rng = mulberry32(0xD3B0C412);
  for (let prog = 0; prog < 12; prog++) {
    const N = [2, 3, 5][prog % 3];
    const ref = new RefDeque(N);
    // préfixe : UN push some — le kind doit se concrétiser avant pop*/lecteurs (treillis
    // ⊥ needForm, testé à part S4.1/S4.5) ; le fuzz vise le RUNTIME de l'anneau
    const v0 = Math.floor(rng() * 90);
    ref.pushBack(v0);
    const steps = [`.pushBack(${v0})`];
    const nOps = 6 + Math.floor(rng() * 8);
    for (let s = 0; s < nOps; s++) {
      const op = Math.floor(rng() * 5);
      if (op <= 1) { const v = op === 0 && rng() < 0.2 ? NaN : Math.floor(rng() * 90) + s / 2; ref.pushBack(v); steps.push(`.pushBack(${Number.isNaN(v) ? 'na' : v})`); }
      else if (op === 2) { const v = Math.floor(rng() * 90) + s / 2; ref.pushFront(v); steps.push(`.pushFront(${v})`); }
      else if (op === 3) { ref.popFront(); steps.push('.popFront()'); }
      else { ref.popBack(); steps.push('.popBack()'); }
    }
    const reads = ['count()', 'peekFront()', 'peekBack()', ...Array.from({ length: N }, (_, j) => `at(${j})`)];
    const src = `d = Deque.empty(${N})${steps.join('')}\nplot ${reads.map((r) => 'd.' + r).join(', ')}`;
    const r = run3(dagOf(src), data, `fuzz-${prog}`);
    const want = [ref.count(), ref.peekFront(), ref.peekBack(), ...Array.from({ length: N }, (_, j) => ref.at(j))];
    for (let c = 0; c < want.length; c++) {
      const got = r.sinks[0].columns[c][0];
      if (Number.isNaN(want[c])) assert.ok(Number.isNaN(got), `fuzz-${prog} lecteur ${reads[c]} : na attendu, ${got} (seq ${steps.join('')})`);
      else assert.equal(got, want[c], `fuzz-${prog} lecteur ${reads[c]} (seq ${steps.join('')})`);
    }
  }
});

test('S4.6 goldens compte-de-nœuds PAR OP (bandes ABSOLUES ±40 % — la dérive quadratique casse le test) + frontières budget GRAVÉES', () => {
  const nodesOf = (src) => dagOf(src).nodes.length;
  const band = (got, center, what) => assert.ok(got >= center * 0.6 && got <= center * 1.4, `${what} : ${got} hors bande [${Math.ceil(center * 0.6)}, ${Math.floor(center * 1.4)}] (centre ${center})`);
  const base = 'd = Deque.of([1, 2, 3, na])\n';
  // lecteurs (N=4) — mesures au scellement S4.6
  band(nodesOf(base + 'plot d.count()'), 18, 'of+count');
  band(nodesOf(base + 'plot d.isEmpty()'), 20, 'of+isEmpty');
  band(nodesOf(base + 'plot d.isFull()'), 21, 'of+isFull');
  assert.equal(nodesOf('plot Deque.empty(4).cap()'), 1, 'cap marqueur = 1 nœud (const pur)');
  band(nodesOf(base + 'plot d.peekFront()'), 93, 'of+peekFront (gather 3N)');
  band(nodesOf(base + 'plot d.peekBack()'), 99, 'of+peekBack');
  band(nodesOf(base + 'plot d.at(1)'), 104, 'of+at');
  // point-ops AVEC lecture (le peek retient le scatter — un golden sans lecture MENT sous DCE, leçon S3.6)
  band(nodesOf(base + 'e = d.pushBack(9)\nplot e.peekFront(), e.peekBack(), e.count()'), 139, 'of+pushBack+lectures');
  band(nodesOf(base + 'e = d.pushFront(9)\nplot e.peekFront(), e.peekBack(), e.count()'), 139, 'of+pushFront+lectures');
  band(nodesOf(base + 'e = d.popFront()\nplot e.peekFront(), e.peekBack(), e.count()'), 135, 'of+popFront+lectures');
  band(nodesOf(base + 'e = d.popBack()\nplot e.peekFront(), e.peekBack(), e.count()'), 135, 'of+popBack+lectures');
  // balayages (N=4)
  band(nodesOf(base + 'plot d.fold(0, (a, x) -> a + x)'), 154, 'of+fold (dé-rotation 3N² + pli)');
  band(nodesOf(base + 'plot d.map((x) -> x * 2).peekFront()'), 123, 'of+map+peek (in-place D-5 — PAS de 6N²)');
  band(nodesOf(base + 'plot d.where((x) -> x > 1).count()'), 163, 'of+where+count (dé-rotation + compaction)');
  // frontières budget RÉELLES (mesurées) : les N de la table §6 as-built tiennent
  const mkP = (n, k) => 'd = Deque.empty(' + n + ')' + Array.from({ length: k }, (_, i) => `.pushBack(${i}.0)`).join('') + '\nplot d.peekBack(), d.count()';
  band(nodesOf(mkP(64, 8)), 2398, 'point-ops : 8 pushes LUS à N=64 tiennent (≈2400 < 3072)');
  const mkF = (n) => 'v = [' + Array.from({ length: n }, (_, i) => i + '.0').join(', ') + ']\nplot Deque.of(v).fold(0, (a, x) -> a + x)';
  band(nodesOf(mkF(20)), 3000, 'fold N=20 = le plafond (3000)');
  assert.match(unsupOf(mkF(24)), /ErrTotal|maxNodes|3072/, 'fold N=24 DÉBORDE — frontière STRUCTURÉE');
  const mkW = (n) => 'v = [' + Array.from({ length: n }, (_, i) => i + '.0').join(', ') + ']\nplot Deque.of(v).where((x) -> x > 1).count()';
  band(nodesOf(mkW(20)), 3041, 'where N=20 = le plafond (3041)');
  assert.match(unsupOf(mkW(24)), /ErrTotal|maxNodes|3072/, 'where N=24 DÉBORDE — frontière STRUCTURÉE');
});

test('S4-R1 kill-vectors — #1 marqueur en charge de ctor (expandMarkerFromKind case deque), #2 at ALIAS PLEIN-TOUR sur slot VIVANT, #3 map inWindow (fantômes na→some relus)', () => {
  const data = mkData(4);
  // #1 : un Deque.empty stocké en charge de VARIANT à kind déclaré concret — les lecteurs
  // via match-bind marchent (avant fix : unsup « défensif » au message FAUX, l'infer accepte)
  const r1 = run3(dagOf([
    'variant W { C(Deque(num, 2)) | D }',
    'w = W.C(Deque.empty(2))',
    'plot match w { C(d) -> d.count(), D -> 0 - 1, na -> 0 - 1 }, match w { C(d) -> d.pushBack(5.0).count(), D -> 0 - 1, na -> 0 - 1 }, match w { C(d) -> nz(d.peekFront(), 0 - 7), D -> 9, na -> 9 }',
  ].join('\n')), data, 'r1-marqueur-charge-ctor');
  for (let b = 0; b < 4; b++) {
    assert.equal(r1.sinks[0].columns[0][b], 0, '#1 count du vide déclaré = 0 (jamais l\'unsup défensif)');
    assert.equal(r1.sinks[0].columns[1][b], 1, '#1 donneuse sur la charge étendue');
    assert.equal(r1.sinks[0].columns[2][b], -7, '#1 peekFront = na (vide canonique toutes-na)');
  }
  // #1 tranche NOMMÉE (jamais « défensif ») : el string → message string-dataflow
  assert.match(
    unsupOf('variant W { C(Deque(string, 2)) | D }\nw = W.C(Deque.empty(2))\nplot match w { C(d) -> d.count(), D -> 0, na -> 0 }'),
    /Deque à élément string — pas de string-dataflow/,
    '#1 cellules null = tranche nommée');
  // #2 : ALIAS PLEIN-TOUR sur slot VIVANT — at(3) sur PLEIN N=3 : (0+3)%3=0 = slot hd
  // VIVANT (10) ; wrappé : hd=1, at(3) → (1+3)%3=1 = slot VIVANT (2). La garde i<ln rend na
  // (mutant garde-retirée : rendrait 10 / 2 — la suite d'avant ne visait que des slots morts)
  const r2 = run3(dagOf('plot Deque.of([10, 20, 30]).at(3), Deque.empty(3).pushBack(1).pushBack(2).popFront().at(3)'), data, 'r1-at-alias-vivant');
  for (let b = 0; b < 4; b++) {
    assert.ok(Number.isNaN(r2.sinks[0].columns[0][b]), '#2 at(3) plein : alias slot 0 VIVANT → na par la garde');
    assert.ok(Number.isNaN(r2.sinks[0].columns[1][b]), '#2 at(3) wrappé : alias slot 1 VIVANT → na');
  }
  // #3 : map(na→some) sur NON-plein + fold/where RELISENT — sans inWindow les slots morts
  // deviendraient 99 et la dé-rotation les plierait (mutant : fold=297, where.count=3)
  const r3 = run3(dagOf('m = Deque.of([1, na, na]).map((x) -> 99)\nplot m.fold(0, (a, x) -> a + x), m.where((x) -> x > 0).count(), m.count()'), data, 'r1-map-fantômes');
  for (let b = 0; b < 4; b++) {
    assert.equal(r3.sinks[0].columns[0][b], 99, '#3 fold = 99 seul (les slots morts restent na)');
    assert.equal(r3.sinks[0].columns[1][b], 1, '#3 where.count = 1');
    assert.equal(r3.sinks[0].columns[2][b], 1, '#3 count = ln inchangé');
  }
});

test('S4-R3 kill-vectors — #1 belt décimal A11 (of + at-index : la BONNE couche, message toFloat, jamais « op dec non interprété »), #2 base NAc de la donneuse RELUE par dé-rotation, NIT toVec enseignant', () => {
  const data = mkData(4);
  // #1 : Deque.of était le SEUL writer sans belt — le dec cuit rendait « op dec non
  // interprété » aux lecteurs (mauvaise couche, non-récupérable même par map(toFloat))
  assert.match(
    unsupOf('plot Deque.of([2.00d, 3.00d]).peekFront()'),
    /Deque\.of : cellule décimale — convertir avec toFloat \(A11\)/,
    '#1 of belte (miroir insert/add/pushBack/node)');
  assert.match(
    unsupOf('d = Deque.of([1, 2])\nplot d.at(1.50d)'),
    /at : index décimal — convertir avec toFloat \(A11\)/,
    '#1 at belte son index');
  // #2 : la base marqueur de la donneuse push = NAc (slots morts na) — RELUE par une op
  // DÉROTANTE (mutant NAc→cst(0) : where garderait les 2 slots morts base-0 → count 3,
  // fold multiplicatif → 2000 ; les lecteurs fenêtre-gardés du fuzz n'observaient jamais
  // les cellules mortes)
  const r = run3(dagOf('d = Deque.empty(3).pushBack(10)\nplot d.where((y) -> 1).count(), d.fold(1, (a, x) -> a * 10 + x), d.map((x) -> nz(x, 5)).fold(0, (a, x) -> a + x)'), data, 'r3-donneuse-nac');
  for (let b = 0; b < 4; b++) {
    assert.equal(r.sinks[0].columns[0][b], 1, '#2 where.count = 1 (slots morts na JAMAIS gardés)');
    assert.equal(r.sinks[0].columns[1][b], 20, '#2 fold multiplicatif = 20 (2000 si base-0)');
    assert.equal(r.sinks[0].columns[2][b], 10, '#2 map+fold : les morts restent hors fenêtre');
  }
  // NIT (SUPERSÉDÉ S5.1 : toVec est devenu une VRAIE méthode — témoin dans le test S5.1) :
  // le default reste ENSEIGNANT et liste toVec dans l'API complète
  assert.match(inferErrsOf('d = Deque.of([1, 2])\nplot d.getOr(0, 1)'), /n'est pas une méthode Deque.*fold\/map\/where\/toVec/);
});

test('S4-R4 kill-vectors — belt A11 fold-seed + where-pred (la classe « writer sans belt » R3-#1 : dernier balayage, asymétrie map/set/tree fermée)', () => {
  // fold seed dec : crashait les 3 moteurs « op dec non interprété » (infer-propre !) —
  // belt miroir fold container :2663
  assert.match(
    unsupOf('plot Deque.of([1, 2]).fold(2.00d, (a, x) -> a)'),
    /seed de fold deque : SCALAIRE exigé \(décimal — convertir avec toFloat, A11\)/,
    'fold seed dec = BONNE couche');
  // where pred dec + BUNDLE : même classe — le canal a MONTÉ à l'infer (c16-F-5,
  // 2026-07-29 : le miroir du belt vit dans dequeCall — refus NOMMÉ, l'éditeur ondule ;
  // le belt de lowering reste en ceinture défensive, chaque bras SA cause)
  assert.match(
    inferErrsOf('plot Deque.of([1, 2]).where((x) -> 1.00d).count()'),
    /prédicat de where deque : SCALAIRE exigé \(décimal — convertir avec toFloat, A11\)/,
    'where pred dec = refus infer nommé');
  assert.match(
    inferErrsOf('plot Deque.of([1, 2]).where((x) -> {a: x}).count()'),
    /prédicat de where deque : SCALAIRE exigé \(un bundle record\/vec\/variant/,
    'where pred bundle = refus infer nommé (cause VRAIE — le message unique « décimal » est mort)');
  // b31-F-5 : la GARDE du canal DAG (la moitié c16-F-5 côté lowering n'en avait aucune —
  // son ablation laissait tout vert). dag-FORCÉ : le programme est refusé à l'infer, le
  // belt de ceinture doit quand même nommer SA cause (jamais « décimal » pour un record).
  {
    const dagForced = (src) => {
      const { tree } = parseFlux(src);
      const prog = lowerProgram(src, tree);
      const inf = inferProgram(prog);
      assert.ok(inf.diagnostics.some((d) => d.severity === 'error'), 'dag-forcé exige un refus infer');
      const res = lowerToDag(prog, inf);
      assert.equal(res.dag, null, 'la ceinture doit unsupper');
      return res.unsupported.map((u) => u.what).join(' | ');
    };
    assert.match(dagForced('plot Deque.of([1, 2]).where((x) -> {a: x}).count()'), /prédicat de where deque : SCALAIRE exigé \(un bundle record\/vec\/variant/);
    assert.match(dagForced('plot Deque.of([1, 2]).where((x) -> 1.00d).count()'), /prédicat de where deque : SCALAIRE exigé \(décimal — convertir avec toFloat, A11\)/);
  }
  // le body-dec de fold reste gaté à l'INFER (jamais le belt dag — couche confirmée) ;
  // R114-Z2 : le join seed⊔pas passe par joinBranches (portage A9, source unique) — le clash
  // decimal est désormais nommé ErrRepr repr-spécifique (conseil conversion), même couche amont.
  assert.match(
    inferErrsOf('plot Deque.of([1, 2]).fold(0, (a, x) -> 2.00d)'),
    /le seed et le pas du fold mélangent deux représentations.*decimal/,
    'fold body dec = infer ErrRepr (couche amont)');
});

test('S5.1 toVec — le PIVOT §4 sur les 4 familles (réseaux VERBATIM : keys/entries/deRotate/flatten), gates uniformes, round-trip of∘toVec', () => {
  const data = mkData(4);
  // deque WRAPPÉ → dé-rotation canonique (préfixe dense + queue na) ; round-trip recompacte
  const r1 = run3(dagOf([
    'v = Deque.of([1, 2, 3]).popFront().pushBack(9).toVec()',
    'plot v[0], v[1], v[2], v.count()',
    'd = Deque.of([1, 2, 3]).popFront()',
    'e = Deque.of(d.toVec())',
    'plot e.count(), e.at(0), e.at(1), e.cap()',
  ].join('\n')), data, 'toVec-deque');
  for (let b = 0; b < 4; b++) {
    assert.equal(r1.sinks[0].columns[0][b], 2, 'v[0] dé-roté');
    assert.equal(r1.sinks[0].columns[1][b], 3, 'v[1]');
    assert.equal(r1.sinks[0].columns[2][b], 9, 'v[2] (slot wrappé)');
    assert.equal(r1.sinks[0].columns[3][b], 3, 'count du vec');
    assert.equal(r1.sinks[1].columns[0][b], 2, 'round-trip count');
    assert.equal(r1.sinks[1].columns[1][b], 2, 'round-trip at(0)');
    assert.equal(r1.sinks[1].columns[2][b], 3, 'round-trip at(1)');
    assert.equal(r1.sinks[1].columns[3][b], 3, 'round-trip cap = N source');
  }
  // set → keys TRIÉES ; map → entries (records projetables) ; tree → flatten pré-ordre
  const r2 = run3(dagOf([
    's = Set.empty(4).add(30).add(10).add(20)',
    'sv = s.toVec()',
    'plot sv[0], sv[1], sv[2], nz(sv[3], 0 - 1)',
    'm = Map.empty(3).insert(2, 20).insert(1, 10)',
    'mv = m.toVec()',
    'plot mv[0].key, mv[0].val, mv[1].key, mv[1].val',
    't = Tree.node(5, Tree.node(6))',
    'tv = t.toVec()',
    'plot tv[0], tv[1], nz(tv[2], 0 - 1)',
  ].join('\n')), data, 'toVec-3-familles');
  for (let b = 0; b < 4; b++) {
    assert.deepEqual([r2.sinks[0].columns[0][b], r2.sinks[0].columns[1][b], r2.sinks[0].columns[2][b], r2.sinks[0].columns[3][b]], [10, 20, 30, -1], 'set.toVec ≡ keys triées + queue na');
    assert.deepEqual([r2.sinks[1].columns[0][b], r2.sinks[1].columns[1][b], r2.sinks[1].columns[2][b], r2.sinks[1].columns[3][b]], [1, 10, 2, 20], 'map.toVec ≡ entries ordre M1');
    assert.deepEqual([r2.sinks[2].columns[0][b], r2.sinks[2].columns[1][b], r2.sinks[2].columns[2][b]], [5, 6, -1], 'tree.toVec ≡ flatten pré-ordre');
  }
  // gates uniformes : el structuré ENSEIGNÉ, ⊥ needForm, arité
  assert.match(inferErrsOf('d = Deque.empty(2).pushBack({a: 1})\nplot d.toVec()'), /toVec exposerait un élément STRUCTURÉ/);
  assert.match(inferErrsOf('plot Deque.empty(2).toVec()'), /Deque au kind encore ⊥/);
  assert.match(inferErrsOf('d = Deque.of([1])\nplot d.toVec(9)'), /attend \(\)/);
});

test('S5.2 Set.of / v.toSet — tri+dedup+compact (setFromLane S2.4 verbatim), na sautés, −0 canonisé, belt A11, gates clé/composite/⊥, round-trip', () => {
  const data = mkData(4);
  const r1 = run3(dagOf([
    's = Set.of([30, 10, na, 30, 20])',
    'plot s.count(), s.has(30), s.minKey(), s.maxKey(), s.cap()',
    't = [3, 1, 3, na].toSet()',
    'plot t.count(), t.has(3), t.minKey()',
    'u = Set.of([(0-1) * 0, 0])',
    'plot u.count()',
    'w = Set.of([30, 10, 30]).toVec()',
    'plot w[0], w[1], nz(w[2], 0 - 1)',
  ].join('\n')), data, 's5-set-of');
  for (let b = 0; b < 4; b++) {
    assert.deepEqual([r1.sinks[0].columns[0][b], r1.sinks[0].columns[1][b], r1.sinks[0].columns[2][b], r1.sinks[0].columns[3][b], r1.sinks[0].columns[4][b]], [3, 1, 10, 30, 5], 'Set.of : tri+dedup+na-sautés, cap=N source');
    assert.deepEqual([r1.sinks[1].columns[0][b], r1.sinks[1].columns[1][b], r1.sinks[1].columns[2][b]], [2, 1, 1], 'v.toSet() même réseau');
    assert.equal(r1.sinks[2].columns[0][b], 1, '−0 CANONISÉ (une seule clé — hygiène canonCellNet)');
    assert.deepEqual([r1.sinks[3].columns[0][b], r1.sinks[3].columns[1][b], r1.sinks[3].columns[2][b]], [10, 30, -1], 'round-trip toVec∘of = tri-dedup');
  }
  // gates : belt dec (BONNE couche), clé inadmissible MOTIF nommé, composite tranche
  // mono-cellule (miroir fold/union S2), non-vec enseignant, ⊥ needForm
  assert.match(unsupOf('plot Set.of([2.00d, 3.00d]).count()'), /Set\.of : cellule décimale — convertir avec toFloat \(A11\)/);
  assert.match(inferErrsOf('v = [close > 100, close > 101]\nplot Set.of(v).count()'), /clé de « Set\.of » inadmissible — signal \(pas d'ordre canonique SSOT\)/);
  assert.match(inferErrsOf('v = [{a: 2}, {a: 1}]\nplot Set.of(v).count()'), /Set\.of d'éléments COMPOSITES.*mono-cellule/);
  assert.match(inferErrsOf('plot Set.of(5).count()'), /Set\.of attend un vec ou un container — reçu lit/); // message élargi S5.4 (auto-pont)
  assert.match(inferErrsOf('plot Set.of([na, na]).count()'), /Set au kind encore ⊥/);
  assert.match(inferErrsOf('s = [1, 2].toSet()\nplot s.count(9)'), /attend \(\)/);
});

test('S5.3 Map.of / v.toMap — mapFromLanes (tri M1 stable, DERNIÈRE-GAGNE §8, clé na sautée), round-trip Map.of(m.toVec()) ≡ m, gates 5 couches', () => {
  const data = mkData(4);
  const r1 = run3(dagOf([
    'm = Map.of([{key: 2, val: 20}, {key: 1, val: 10}, {key: 2, val: 99}])',
    'plot m.count(), m.getOr(1, 0 - 1), m.getOr(2, 0 - 1), m.minKey()',
    'n0 = Map.of([{key: na, val: 5}, {key: 1, val: 10}])',
    'plot n0.count(), n0.getOr(1, 0 - 1)',
    'm0 = Map.empty(3).insert(2, 20).insert(1, 10)',
    'rt = Map.of(m0.toVec())',
    'plot rt.count(), rt.getOr(1, 0 - 1), rt.getOr(2, 0 - 1), rt.cap()',
    'tm = [10, 25, 30].toMap((x) -> x % 2)',
    'plot tm.count(), tm.getOr(0, 0 - 1), tm.getOr(1, 0 - 1)',
  ].join('\n')), data, 's5-map-of');
  for (let b = 0; b < 4; b++) {
    assert.deepEqual([r1.sinks[0].columns[0][b], r1.sinks[0].columns[1][b], r1.sinks[0].columns[2][b], r1.sinks[0].columns[3][b]], [2, 10, 99, 1], 'Map.of : tri M1 + DERNIÈRE paire gagne (99, jamais 20)');
    assert.deepEqual([r1.sinks[1].columns[0][b], r1.sinks[1].columns[1][b]], [1, 10], 'clé na = paire SAUTÉE');
    assert.deepEqual([r1.sinks[2].columns[0][b], r1.sinks[2].columns[1][b], r1.sinks[2].columns[2][b], r1.sinks[2].columns[3][b]], [2, 10, 20, 3], 'round-trip Map.of(m.toVec()) ≡ m (cap incluse)');
    assert.deepEqual([r1.sinks[3].columns[0][b], r1.sinks[3].columns[1][b], r1.sinks[3].columns[2][b]], [2, 30, 25], 'toMap : collision → dernière-gagne (30 écrase 10)');
  }
  // gates : forme {key,val} EXACTE, belt dec, clé keyFn inadmissible, clé composite, non-vec
  assert.match(inferErrsOf('plot Map.of([{a: 1, b: 2}]).count()'), /record \{key, val\} EXACT/);
  assert.match(unsupOf('plot Map.of([{key: 2.00d, val: 1}]).count()'), /Map\.of : cellule décimale — convertir avec toFloat \(A11\)/);
  assert.match(inferErrsOf('m = [1, 2].toMap((x) -> close > 0)\nplot m.count()'), /clé de « toMap » inadmissible — signal/);
  assert.match(inferErrsOf('m = [1, 2].toMap((x) -> {a: x})\nplot m.count()'), /toMap à clé COMPOSITE/);
  assert.match(inferErrsOf('plot Map.of(5).count()'), /Map\.of attend un vec de records \{key, val\}/);
});

test('S5.4 auto-PONT §8 « C.of(foldable) » — un container en arg de of se projette par SON toVec (Set.of(set/deque/tree), Deque.of(set), Map.of(m) round-trip direct), ⊥ honnête', () => {
  const data = mkData(4);
  const r = run3(dagOf([
    's1 = Set.of(Set.empty(3).add(2).add(1))',
    'plot s1.count(), s1.minKey()',
    'd0 = Deque.empty(3).pushBack(7).pushBack(7).pushBack(3)',
    's2 = Set.of(d0)',
    'plot s2.count(), s2.minKey(), s2.maxKey()',
    'q = Deque.of(Set.empty(3).add(30).add(10))',
    'plot q.count(), q.peekFront(), q.peekBack(), q.cap()',
    'm0 = Map.empty(3).insert(2, 20).insert(1, 10)',
    'm = Map.of(m0)',
    'plot m.count(), m.getOr(1, 0 - 1), m.getOr(2, 0 - 1)',
    't = Tree.node(5, Tree.node(3), Tree.node(5))',
    's3 = Set.of(t)',
    'plot s3.count(), s3.minKey(), s3.maxKey()',
  ].join('\n')), data, 's5-auto-pont');
  for (let b = 0; b < 4; b++) {
    assert.deepEqual([r.sinks[0].columns[0][b], r.sinks[0].columns[1][b]], [2, 1], 'Set.of(set) ≡ id-dédup');
    assert.deepEqual([r.sinks[1].columns[0][b], r.sinks[1].columns[1][b], r.sinks[1].columns[2][b]], [2, 3, 7], 'Set.of(deque) : doublons fondus');
    assert.deepEqual([r.sinks[2].columns[0][b], r.sinks[2].columns[1][b], r.sinks[2].columns[2][b], r.sinks[2].columns[3][b]], [2, 10, 30, 3], 'Deque.of(set) : file triée, cap = N source');
    assert.deepEqual([r.sinks[3].columns[0][b], r.sinks[3].columns[1][b], r.sinks[3].columns[2][b]], [2, 10, 20], 'Map.of(m) ≡ m (round-trip DIRECT sans .toVec())');
    assert.deepEqual([r.sinks[4].columns[0][b], r.sinks[4].columns[1][b], r.sinks[4].columns[2][b]], [2, 3, 5], 'Set.of(tree) : dédup du flatten pré-ordre');
  }
  // ⊥ container : message honnête au DAG (l'infer laisse la ⊥-forme passer — miroir marqueurs imbriqués)
  assert.match(inferErrsOf('plot Set.of(Map.empty(2)).count()'), /Set\.of d'éléments COMPOSITES \(record\{key: ⊥, val: ⊥\}\)/);
  // Map→Set : entries composites = tranche mono-cellule (cohérent, jamais un silencieux)
  assert.match(inferErrsOf('m = Map.empty(2).insert(1, 10)\nplot Set.of(m).count()'), /éléments COMPOSITES.*mono-cellule/);
});

test('S5.5 compositions §8 — la preuve « tout compose » : compteur, multimap, BFS 3-FAMILLES, file de priorité, LRU, replay ring (oracles main, byte-id 3 moteurs)', () => {
  const data = mkData(6);
  // COMPTEUR (Map upsert par parité — l'idiome seed-CONCRET-VIDE s'étend aux Map : le pas
  // d'un stateful sur seed-⊥ n'a droit qu'aux donneuses, getOr est un LECTEUR)
  const r1 = run3(dagOf([
    'm0 = Map.empty(2).insert(0.0, 0.0).remove(0.0)',
    'st = stateful({m: m0, x: 0}, (p, bar) -> {m: p.m.insert(bar.close % 2, p.m.getOr(bar.close % 2, 0) + 1), x: 0})',
    'plot st.m.getOr(0, 0), st.m.getOr(1, 0)',
  ].join('\n')), data, 'compo-compteur');
  for (let b = 0; b < 6; b++) {
    assert.equal(r1.sinks[0].columns[0][b], Math.floor(b / 2) + 1, 'compteur pair (closes 100..105)');
    assert.equal(r1.sinks[0].columns[1][b], Math.floor((b + 1) / 2), 'compteur impair');
  }
  // MULTIMAP (valeur-container STOCKÉE ; getOr = TEMPLATE concret-vide porte la forme)
  const r2 = run3(dagOf([
    'sv = Set.empty(2).add(0.0).remove(0.0)',
    's1 = Set.empty(2).add(7)',
    'm = Map.empty(2).insert(1, s1).insert(1, s1.add(9))',
    'plot m.getOr(1, sv).count(), m.getOr(5, sv).count(), m.getOr(1, sv).has(9)',
  ].join('\n')), data, 'compo-multimap');
  for (let b = 0; b < 6; b++) {
    assert.deepEqual([r2.sinks[0].columns[0][b], r2.sinks[0].columns[1][b], r2.sinks[0].columns[2][b]], [2, 0, 1], 'multimap : remplacement de valeur-set, template vide sur clé absente');
  }
  // BFS BORNÉ (LE témoin 3-familles : frontière Deque + visités Set + loop N) — chaîne 0→1→2→3
  const r3 = run3(dagOf([
    'g0 = Deque.empty(4).pushBack(0)',
    'v0 = Set.empty(4)',
    'r = loop(4, {f: g0, v: v0}, (st) -> {f: st.f.popFront().pushBack(nz(st.f.peekFront(), 0 - 1) + 1), v: st.v.add(nz(st.f.peekFront(), 0 - 1))})',
    'plot r.v.count(), r.v.has(0), r.v.has(3), r.v.has(4)',
  ].join('\n')), data, 'compo-bfs');
  for (let b = 0; b < 6; b++) {
    assert.deepEqual([r3.sinks[0].columns[0][b], r3.sinks[0].columns[1][b], r3.sinks[0].columns[2][b], r3.sinks[0].columns[3][b]], [4, 1, 1, 0], 'BFS : 4 nœuds visités exactement');
  }
  // FILE DE PRIORITÉ (Map ordonnée : pop-min = minKey + remove — le Heap différé n'est qu'une constante)
  const r4 = run3(dagOf([
    'm = Map.empty(3).insert(30, 3).insert(10, 1).insert(20, 2)',
    'k1 = m.minKey()',
    'm2 = m.remove(k1)',
    'k2 = m2.minKey()',
    'plot k1, k2, m2.remove(k2).minKey(), m2.count()',
  ].join('\n')), data, 'compo-pq');
  for (let b = 0; b < 6; b++) {
    assert.deepEqual([r4.sinks[0].columns[0][b], r4.sinks[0].columns[1][b], r4.sinks[0].columns[2][b], r4.sinks[0].columns[3][b]], [10, 20, 30, 2], 'PQ : pops en ordre de priorité');
  }
  // LRU (cap 2 : évict-du-min PUIS insert — miroir éviction explicite deque)
  const r5 = run3(dagOf([
    'lru = Map.empty(2).insert(1, 100).insert(2, 200)',
    'l2 = (if lru.isFull() then lru.remove(lru.minKey()) else lru).insert(3, 300)',
    'plot l2.count(), l2.minKey(), l2.getOr(3, 0 - 1), l2.has(1)',
  ].join('\n')), data, 'compo-lru');
  for (let b = 0; b < 6; b++) {
    assert.deepEqual([r5.sinks[0].columns[0][b], r5.sinks[0].columns[1][b], r5.sinks[0].columns[2][b], r5.sinks[0].columns[3][b]], [2, 2, 300, 0], 'LRU : le plus ancien évincé, le neuf présent');
  }
  // REPLAY RING (fenêtre glissante des 3 derniers closes + fold — S4.5 étendu au calcul)
  const r6 = run3(dagOf([
    's0 = Deque.empty(3).pushBack(0.0).popBack()',
    'st = stateful({d: s0, x: 0}, (p, bar) -> {d: (if p.d.isFull() then p.d.popFront() else p.d).pushBack(bar.close), x: 0})',
    'plot st.d.fold(0, (a, x) -> a + x)',
  ].join('\n')), data, 'compo-replay');
  const closes = [100, 101, 102, 103, 104, 105];
  for (let b = 0; b < 6; b++) {
    const lo = Math.max(0, b - 2);
    const want = closes.slice(lo, b + 1).reduce((a, x) => a + x, 0);
    assert.equal(r6.sinks[0].columns[0][b], want, `replay : somme fenêtre 3 (barre ${b})`);
  }
});

test('S5.6 goldens compte-de-nœuds des ops S5 (bandes ABSOLUES ±40%) + frontières tri-based GRAVÉES (Set.of/Map.of plafond N=16, N=32 ErrTotal)', () => {
  const nodesOf = (src) => dagOf(src).nodes.length;
  const band = (got, center, what) => assert.ok(got >= center * 0.6 && got <= center * 1.4, `${what} : ${got} hors bande [${Math.ceil(center * 0.6)}, ${Math.floor(center * 1.4)}] (centre ${center})`);
  band(nodesOf('v = Deque.of([1, 2, 3, na]).toVec()\nplot v[0], v[3]'), 110, 'toVec deque N=4');
  band(nodesOf('v = Set.empty(4).add(3).add(1).toVec()\nplot v[0], v[3]'), 130, 'toVec set N=4 (re-bundle keys ≈0 — le coût est les adds)');
  band(nodesOf('v = Map.empty(3).insert(1, 10).toVec()\nplot v[0].key, v[2].val'), 50, 'toVec map N=3 (entries 0-nœud)');
  band(nodesOf('v = Tree.node(1, Tree.node(2), Tree.node(3)).toVec()\nplot v[0], v[3]'), 420, 'toVec tree N=4 (≡ flatten, tour 24N²)');
  band(nodesOf('s = Set.of([3, 1, 3, na])\nplot s.count(), s.minKey()'), 220, 'Set.of N=4 (tri Batcher + dedup + compact)');
  band(nodesOf('m = Map.of([{key: 2, val: 20}, {key: 1, val: 10}, {key: 2, val: 99}])\nplot m.count(), m.getOr(1, 0 - 1)'), 164, 'Map.of N=3 (mapFromLanes)');
  band(nodesOf('m = [10, 25, 30, 5].toMap((x) -> x % 3)\nplot m.count(), m.getOr(0, 0 - 1)'), 278, 'toMap N=4 (keyFn + lanes)');
  band(nodesOf('s = Set.of(Deque.of([3, 1, 3]))\nplot s.count()'), 205, 'auto-pont Set.of(deque) (toVec inséré)');
  // frontières tri-based (la table §6 as-built « ≤ 8-16 » CONFIRMÉE par mesure)
  const vecN = (n) => '[' + Array.from({ length: n }, (_, i) => ((i * 7) % n) + '.0').join(', ') + ']';
  band(nodesOf('s = Set.of(' + vecN(16) + ')\nplot s.count()'), 2707, 'Set.of N=16 = le plafond (2707)');
  assert.match(unsupOf('s = Set.of(' + vecN(32) + ')\nplot s.count()'), /ErrTotal|maxNodes|3072/, 'Set.of N=32 DÉBORDE — frontière STRUCTURÉE');
  const pairsN = (n) => '[' + Array.from({ length: n }, (_, i) => `{key: ${(i * 5) % n}, val: ${i}}`).join(', ') + ']';
  band(nodesOf('m = Map.of(' + pairsN(16) + ')\nplot m.count()'), 2707, 'Map.of N=16 = le plafond');
  assert.match(unsupOf('m = Map.of(' + pairsN(32) + ')\nplot m.count()'), /ErrTotal|maxNodes|3072/, 'Map.of N=32 DÉBORDE');
});

test('SCEAU-CAMPAGNE R2 kill-vectors — #1 toMap neutralisation-na (keyFn NON-na-propagatrice : jamais de clé fantôme), #2 pont ⊥-marqueur honnête, NIT mask container ENSEIGNANT', () => {
  const data = mkData(4);
  // #1 : keyFn nz(x, 0) mappe le slot na → clé 0 RÉELLE — sans la neutralisation
  // (select isSome(el)) le slot ABSENT fabriquerait une clé fantôme (count 3, getOr(0)=0)
  const r1 = run3(dagOf('tmn = [10, na, 30].toMap((x) -> nz(x, 0))\nplot tmn.count(), tmn.getOr(0, 0 - 1), tmn.getOr(10, 0 - 1)'), data, 'camp-toMap-na');
  for (let b = 0; b < 4; b++) {
    assert.equal(r1.sinks[0].columns[0][b], 2, '#1 count = 2 (le slot na JAMAIS transformé en clé — mutant select-retiré : 3)');
    assert.equal(r1.sinks[0].columns[1][b], -1, '#1 pas de clé fantôme 0');
    assert.equal(r1.sinks[0].columns[2][b], 10, '#1 la vraie clé 10 → val 10');
  }
  // #2 : marqueur BRUT dans C.of — message honnête (jamais « attend un vec » mensonger),
  // concrétisation AVAL pour passer l'infer (le résultat ⊥ se concrétise par la donneuse)
  assert.match(unsupOf('plot Set.of(Set.empty(2)).add(5).count()'), /Set\.of d'un container au kind encore ⊥ \(C\.empty non concrétisé\)/, '#2 pont ⊥ Set.of');
  assert.match(unsupOf('plot Deque.of(Deque.empty(2)).pushBack(5).count()'), /Deque\.of d'un container au kind encore ⊥/, '#2 pont ⊥ Deque.of');
  assert.match(unsupOf('plot Map.of(Map.empty(2)).insert(1, 2).count()'), /Map\.of d'un container au kind encore ⊥/, '#2 pont ⊥ Map.of');
  // NIT hérité S2 : mask sur container = default ENSEIGNANT par famille (§4 séquence-seule)
  assert.match(inferErrsOf('m = Map.empty(2).insert(1, 2)\nplot m.mask([1, 0]).count()'), /« mask » n'est pas une méthode Map/);
  assert.match(inferErrsOf('d = Deque.of([1, 2])\nplot d.mask([1, 0]).count()'), /« mask » n'est pas une méthode Deque/);
  // receveur VEC : comportement mask INCHANGÉ (dual-home fallthrough)
  const r2 = run3(dagOf('v = [10, 20].mask([1, 0])\nplot v[0], nz(v[1], 0 - 1)'), data, 'camp-mask-vec');
  for (let b = 0; b < 4; b++) {
    assert.equal(r2.sinks[0].columns[0][b], 10, 'mask vec garde');
    assert.equal(r2.sinks[0].columns[1][b], -1, 'mask vec troue na');
  }
});

test('SCEAU-CAMPAGNE R3 kill-vector — pin S1 (user-decl gagne) PRÉSERVÉ sur receveur vec pour les noms S5 : def mask/toSet/toMap = le DEF aux 2 étages (infer ≡ lowering), containers inchangés', () => {
  const data = mkData(4);
  // le finding R3 : l'infer routait au builtin (interception AVANT defs) pendant que le
  // lowering honorait le def (garde VEC_STD) — désaccord infer↔lowering. Le fallthrough
  // rend le def GAGNANT aux deux étages (comportement pré-S5, pin S1 R2-F6)
  const r = run3(dagOf([
    'def mask(a, b) = close',
    'plot [10, 20].mask([1, 0]) * 2',
    'def toSet(a) = close',
    'plot [10, 20].toSet() * 2',
    'def toMap(a, b) = close',
    'plot [1, 2].toMap(9) * 2',
  ].join('\n')), data, 'camp-pin-s1');
  for (let b = 0; b < 4; b++) {
    assert.equal(r.sinks[0].columns[0][b], (100 + b) * 2, 'def mask gagne (infer ≡ lowering — avant fix : ErrDim infer sur builtin)');
    assert.equal(r.sinks[1].columns[0][b], (100 + b) * 2, 'def toSet gagne (désaccord PRÉ-EXISTANT S5 réparé)');
    assert.equal(r.sinks[2].columns[0][b], (100 + b) * 2, 'def toMap gagne');
  }
  // SANS def : les routes S5 intactes (container enseignant, vec dual-home)
  assert.match(inferErrsOf('m = Map.empty(2).insert(1, 2)\nplot m.mask([1, 0]).count()'), /« mask » n'est pas une méthode Map/);
});

test('SCEAU-CAMPAGNE R4 kill-vector [MAJOR] — garde def MIROIR du lowering sur la route vec-builtin : def cap/isEmpty/isFull/where/update = le DEF aux 2 étages ; count reste builtin (occupation)', () => {
  const data = mkData(4);
  // avant fix : infer typait le BUILTIN (cap → lit cv, isEmpty → signal) pendant que le
  // lowering exécutait le DEF (close) — isEmpty rendait une VALEUR FAUSSE silencieuse
  const r = run3(dagOf([
    'def cap(a) = close',
    'plot [10, 20].cap() * 2',
    'def isEmpty(a) = close',
    'plot [10, 20].isEmpty() * 2',
    'def isFull(a) = close',
    'plot [10, 20].isFull() * 2',
    'def where(a, b) = close',
    'plot [10, 20].where([1, 0]) * 2',
    'def update(a, b) = close',
    'plot [10, 20].update(1) * 2',
    'def count(a) = close',
    'plot [10, 20].count()',
  ].join('\n')), data, 'camp-r4-def-miroir');
  for (let b = 0; b < 4; b++) {
    const c2 = (100 + b) * 2;
    assert.equal(r.sinks[0].columns[0][b], c2, 'def cap gagne (2 étages)');
    assert.equal(r.sinks[1].columns[0][b], c2, 'def isEmpty gagne (la valeur fausse silencieuse TUÉE)');
    assert.equal(r.sinks[2].columns[0][b], c2, 'def isFull gagne');
    assert.equal(r.sinks[3].columns[0][b], c2, 'def where gagne');
    assert.equal(r.sinks[4].columns[0][b], c2, 'def update gagne');
    assert.equal(r.sinks[5].columns[0][b], 2, 'count = BUILTIN-wins (occupation, accord des 2 côtés)');
  }
});

test('SCEAU-CAMPAGNE R5 kill-vector — Deque.at(indice BUNDLE) gaté ENSEIGNÉ (la seule position indice/clé qui manquait — un vec/set en indice forgeait un dag crashant les 3 moteurs)', () => {
  assert.match(
    inferErrsOf('plot Deque.empty(4).pushBack(9).at([1, 0])'),
    /l'indice de at : SCALAIRE exigé — reçu vec\(lit, 2\)/,
    'vec en indice = ErrArg infer (avant : op record non interprété au run)');
  assert.match(
    inferErrsOf('plot Deque.empty(4).pushBack(9).at(Set.empty(2))'),
    /l'indice de at : SCALAIRE exigé — reçu Set/,
    'container en indice = ErrArg');
  assert.match(
    inferErrsOf('plot Deque.empty(4).pushBack(9).at({a: 1})'),
    /l'indice de at : SCALAIRE exigé — reçu record/,
    'record en indice = ErrArg');
});

test('POST-SCEAU E3 — le message budget ErrTotal affiche le TOTAL testé (nodes + corps de scan) : fini le « 3005 > 3072 » absurde quand des corps de scan existent', () => {
  // calibré : nodes post-DCE ≈ 3003 (< 3072) MAIS total avec corps de scan ≈ 3166 (> 3072)
  // — le cas EXACT où l'ancien message mentait (il n'affichait que nodes.length)
  const vecN = '[' + Array.from({ length: 20 }, (_, i) => i + '.0').join(', ') + ']';
  const chain = Array.from({ length: 40 }, (_, i) => `nz(p.x * 2 - ${i}, 0)`).join(' + ');
  const src = [
    'st = stateful({x: 0}, (p, bar) -> {x: ' + chain + ' + bar.close})',
    'plot st.x, Deque.of(' + vecN + ').fold(0, (a, x) -> a + x)',
  ].join('\n');
  const msg = unsupOf(src);
  assert.match(msg, /graphe de \d+ nœuds \(\d+ \+ \d+ en corps de scan\) > maxNodes \(3072\)/, 'total + décomposition affichés');
  const m = /graphe de (\d+) nœuds \((\d+) \+ (\d+) en corps de scan\)/.exec(msg);
  assert.ok(m !== null && Number(m[1]) === Number(m[2]) + Number(m[3]), 'l\'arithmétique du message est HONNÊTE (total = somme)');
  assert.ok(Number(m[1]) > 3072 && Number(m[2]) < 3072, 'le cas du mensonge : nodes seul SOUS la borne, total AU-DESSUS');
});
