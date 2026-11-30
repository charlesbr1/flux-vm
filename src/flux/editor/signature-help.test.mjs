// src/flux/editor/signature-help.test.mjs — H2 : l'aide de signature.
// Matrice builtin/namespace/def-utilisateur/inconnu + activeIndex sur code cassé +
// overflow + rendu DOM (jsdom) + métamorphique.

import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { analyze } from './lang-service.ts';
import { signatureAt, renderSignature } from './signature-help.ts';

const sig = (src, pos = src.length) => signatureAt(analyze(src), src, pos);

// ── la matrice : [source, callee, labels, activeIndex, overflow] ────────────
const MATRIX = [
  ['x = ema(', 'ema', ['α', 'n'], 0, false],
  ['x = ema(close', 'ema', ['α', 'n'], 0, false],
  ['x = ema(close, ', 'ema', ['α', 'n'], 1, false],
  ['x = ema(close, 20, ', 'ema', ['α', 'n'], 2, true],            // 3e arg : overflow
  ['x = math.atan2(1, ', 'math.atan2', ['α', 'α'], 1, false],
  ['x = typical(', 'typical', [], 0, true],                        // 0-param : tout arg = overflow
  ['x = ema(sma(close, ', 'sma', ['α', 'n'], 1, false],            // imbriqué : l'appel INTERNE
  ['x = count(close > open, ', 'count', ['signal', 'n'], 1, false],
  ['x = fmt.cat("a,b", ', 'fmt.cat', ['…', '…', '…', '…'], 1, false], // virgule en chaîne ignorée
];
test('H2 signatureAt — matrice builtin/namespace/imbriqué/overflow', () => {
  for (const [src, callee, params, active, overflow] of MATRIX) {
    const s = sig(src);
    assert.ok(s, `signature attendue pour ${JSON.stringify(src)}`);
    assert.equal(s.callee, callee, `callee ${src}`);
    assert.deepEqual(s.params.map((p) => p.label), params, `params ${src}`);
    assert.equal(s.activeIndex, active, `activeIndex ${src}`);
    assert.equal(s.overflow, overflow, `overflow ${src}`);
  }
});

test('H2 signatureAt — params OPTIONNELS marqués (ema n?, fmt.time string?)', () => {
  assert.deepEqual(sig('x = ema(').params.map((p) => p.opt), [false, true]);
  assert.deepEqual(sig('x = fmt.time(close, ').params.map((p) => p.opt), [false, true]);
});

test('H2 signatureAt — def UTILISATEUR : noms réels + défauts depuis l’AST', () => {
  const src = 'def band(s, n = 20) = ema(s, n)\nx = band(';
  const s = sig(src);
  assert.ok(s, 'signature du def');
  assert.equal(s.callee, 'band');
  assert.deepEqual(s.params.map((p) => [p.label, p.opt]), [['s', false], ['n = …', true]]);
  assert.equal(s.activeIndex, 0);
});

test('H2 signatureAt — appelé INCONNU / hors appel : null (jamais un tooltip mensonger)', () => {
  assert.equal(sig('x = nope('), null);
  assert.equal(sig('x = close'), null);
  assert.equal(sig('x = (a + b', 8), null);
});

test('H2 signatureAt — le curseur APRÈS le ) fermant ne montre plus la signature', () => {
  const src = 'x = ema(close, 20)';
  assert.equal(sig(src, src.length), null);
  assert.ok(sig(src, src.length - 1), 'mais DANS l’appel, oui');
});

// ── rendu DOM (jsdom) : param actif, overflow ────────────────────────────────
test('H2 renderSignature — param actif marqué, overflow signalé', () => {
  const dom = new JSDOM('<body></body>');
  const saved = globalThis.document;
  globalThis.document = dom.window.document;
  try {
    const el = renderSignature({ callee: 'ema', params: [{ label: 'α', opt: false }, { label: 'n', opt: true }], activeIndex: 1, overflow: false, openParen: 0 });
    assert.equal(el.querySelector('.fxe-sig-callee').textContent, 'ema');
    const ps = [...el.querySelectorAll('.fxe-sig-param')];
    assert.deepEqual(ps.map((p) => p.textContent), ['α', 'n?']);
    assert.ok(!ps[0].classList.contains('fxe-sig-active') && ps[1].classList.contains('fxe-sig-active'), 'le 2e param est actif');
    assert.equal(el.querySelector('.fxe-sig-overflow'), null);

    const over = renderSignature({ callee: 'typical', params: [], activeIndex: 0, overflow: true, openParen: 0 });
    assert.ok(over.querySelector('.fxe-sig-overflow'), 'overflow signalé');
    assert.equal(over.querySelectorAll('.fxe-sig-active').length, 0, 'aucun actif en overflow');
  } finally {
    globalThis.document = saved;
  }
});

// ── métamorphique + robustesse ───────────────────────────────────────────────
test('H2 métamorphique — préfixe-commentaire : mêmes données, openParen translaté', () => {
  const prefix = '// en-tête\n';
  for (const src of ['x = ema(close, ', 'x = math.atan2(1, ']) {
    const base = sig(src);
    const pre = signatureAt(analyze(prefix + src), prefix + src, (prefix + src).length);
    assert.equal(pre.callee, base.callee);
    assert.deepEqual(pre.params, base.params);
    assert.equal(pre.activeIndex, base.activeIndex);
    assert.equal(pre.openParen - prefix.length, base.openParen);
  }
});

test('H2 robustesse — signatureAt ne jette jamais (toutes positions)', () => {
  const SRCS = ['x = ema(close, 20)', 'x = ema(', 'x = "a,b(', '// ema(', 'def f(a) = f(', ''];
  for (const src of SRCS) {
    const a = analyze(src);
    for (let p = 0; p <= src.length; p++) signatureAt(a, src, p);
  }
  assert.ok(true);
});

test('H2 anti-prototype — un nom d’Object.prototype tapé en tête d’appel : null, jamais un throw (R-B CRITICAL)', () => {
  // specs['toString'] rendait la MÉTHODE HÉRITÉE (truthy) → specs.map jetait dans le StateField
  for (const name of ['toString', 'constructor', 'hasOwnProperty', 'valueOf', '__defineGetter__']) {
    const src = `x = ${name}(`;
    assert.equal(sig(src), null, name);
  }
});

test('H2 chaînes MONO-LIGNE — un « " » non fermé ne fausse pas l’appel des lignes suivantes (R-B MAJOR)', () => {
  // sans le stop-\n, la chaîne ouverte avalait « ema( » de la ligne 2 (aucune signature)
  const src = 'mark up "note\nx = ema(';
  const s = sig(src);
  assert.ok(s, 'signature attendue sous la chaîne non fermée');
  assert.equal(s.callee, 'ema');
});

test('batch-C UFCS — recv.f( : specs MOINS le receveur (def d\'abord D7, kernels, prélude math)', () => {
  // prélude math : abs 1-aire → 0 param restant ; atan2 2-aire → 1 restant
  const s1 = sig('x = close.abs(');
  assert.ok(s1 !== null && s1.params.length === 0, `close.abs( : 0 param restant — vu ${JSON.stringify(s1?.params)}`);
  const s2 = sig('x = close.atan2(');
  assert.ok(s2 !== null && s2.params.length === 1, `close.atan2( : 1 param restant — vu ${JSON.stringify(s2?.params)}`);
  // kernel (trou pré-existant fermé au passage) : rsi(x, n) → n restant
  const s3 = sig('x = close.rsi(');
  assert.ok(s3 !== null && s3.params.length >= 1, `close.rsi( : params du kernel moins le receveur — vu ${JSON.stringify(s3?.params)}`);
  // D7 : def homonyme gagne
  const s4 = sig('def abs(q, k) = q + k\nx = close.abs(');
  assert.ok(s4 !== null && s4.params.length === 1 && s4.params[0].label === 'k', `def-UFCS : params du def moins le receveur — vu ${JSON.stringify(s4?.params)}`);
  // qualifié INCHANGÉ : math.log( garde sa table pleine
  const s5 = sig('x = math.log(');
  assert.ok(s5 !== null && s5.params.length === 1, `math.log( : table pleine (1 param) — vu ${JSON.stringify(s5?.params)}`);
});

// R16 — le bras UFCS de batch C supposait « les appels QUALIFIÉS matchent la table PLEINE en
// amont — jamais ici ». Vrai des namespaces à table PEUPLÉE (math.*) ; FAUX des 7 namespaces
// compute, déclarés VIDES : `econ.fisher(` / `geom.norm(` / `mat.norm(` tombaient dans le bras
// UFCS et recevaient l'aide du builtin (ou du def) HOMONYME — « trop d'arguments » sur du code
// qui COMPILE, ou l'arité d'un def que le compilateur rejette. Classe R4 (diagnostic MENSONGER).
// Un `ns.f(` n'est JAMAIS un UFCS : même SSOT que le lowering (dag.ts, NAMESPACE_NAMES).
// Mutant M-SIGHELP-NONSGUARD. Byte-neutre au runtime (surface éditeur seule).
test('R16 — aide de signature : un membre de namespace compute n\'emprunte JAMAIS l\'aide d\'un homonyme', () => {
  for (const [src, why] of [
    ['x = econ.fisher([1.0, 2.0],', 'econ.fisher vs le builtin fisher'],
    ['x = geom.norm({x: 3.0, y: 4.0}', 'geom.norm vs le builtin norm'],
    ['x = mat.norm([[3.0, 4.0]]', 'mat.norm vs le builtin norm'],
    ['x = fin.impliedVol(1.0,', 'fin.* sans homonyme : silence, pas d\'emprunt'],
  ]) {
    const s = sig(src);
    assert.equal(s, null, `${why} : aucune aide plutôt qu'une aide MENTEUSE — vu ${JSON.stringify(s)}`);
  }
  // le def homonyme ne doit pas davantage prêter son arité à un membre de namespace
  const sd = sig('def norm(a, b, c) = a + b + c\nx = geom.norm(');
  assert.equal(sd, null, `def homonyme : geom.norm( n'emprunte pas l'arité du def — vu ${JSON.stringify(sd)}`);
  // NON-VACUITÉ : les acquis de batch C sont intacts (sinon le garde se dégraderait en « tout taire »)
  assert.ok(sig('x = math.log(') !== null, 'math.log( garde sa table pleine');
  assert.ok(sig('x = close.rsi(') !== null, 'close.rsi( garde son UFCS kernel');
  assert.ok(sig('x = close.abs(') !== null, 'close.abs( garde son UFCS prélude');
});

test('rc3 F-6 — le prélude fns ne répond que NON-shadowé (D-C2) : un `agg = …` utilisateur rend la parole à l’UFCS réel ; le chemin sain garde les noms SOURCE', () => {
  assert.equal(sig('agg = 3\nx = agg.sum(')?.params.map((p) => p.label).join(','), 'n'); // le verbe réel, plus la signature (acc, x) du prélude
  assert.equal(sig('fn = 3\nx = fn.count(')?.params.map((p) => p.label).join(','), 'n');
  assert.equal(sig('x = order.by(')?.callee, 'order.by');
  assert.equal(sig('x = order.by(')?.params.map((p) => p.label).join(','), 'p'); // c-1 LOW-6 : le nom SOURCE (lit)
  assert.equal(sig('x = pred.all(')?.params.map((p) => p.label).join(','), 'p,q');
});

test('c-4 F-3/F-4 — le shadow du prélude est SÉQUENTIEL (un bind APRÈS la position ne shadow pas — le langage résout le prélude AVANT sa ligne) et connaît les rails TYPE (variant/ctor/record)', () => {
  // avant le bind : le prélude répond (le langage aussi — y = 3 compile) ; hier l'aide mentait (n)
  const src = 'y = agg.sum(1, ';
  assert.equal(sig(src + '\nagg = 3', src.length)?.params.map((p) => p.label).join(','), 'acc,x');
  // après le bind : l'UFCS réel
  assert.equal(sig('agg = 3\nx = agg.sum(')?.params.map((p) => p.label).join(','), 'n');
  // un VARIANT nommé agg shadow partout (décl hoistée) — plus la fiche prélude. RÉCONCILIÉ
  // b31-F-3 (2026-07-29) : le langage refuse « constructeur inconnu « sum » » (prouvé par
  // exécution) — l'ancienne attente « n » (l'UFCS réel) était une fiche FAUSSE ; null est
  // la seule fiche honnête sur un champ non-ctor d'un variant.
  assert.equal(sig('variant agg { A }\nx = agg.sum('), null);
});

test('c-5 F-2/F-3 — la frontière séquentielle est la FIN du statement (dans SA valeur, un bind ne shadow pas : fn = fn.compose( sert f,g) ; les lieurs LOCAUX (param de def) shadowent', () => {
  assert.equal(sig('fn = fn.compose(')?.params.map((p) => p.label).join(','), 'f,g'); // hier : null — l'idiome le plus naturel du catalogue
  assert.equal(sig('order = order.by(')?.params.map((p) => p.label).join(','), 'p');
  assert.notEqual(sig('def g(agg) = agg.sum(')?.params.map((p) => p.label).join(','), 'acc,x'); // le param shadow (langage : ErrField)
});

test('c-6 F-1 — les 3 lieurs MORTS re-vivants : Arrow parenthésée (items[].value.name), for/repeat (corps = TABLEAU) — le prélude se tait sous leur portée', () => {
  assert.notEqual(sig('plot vec.map([1.0], (agg) -> agg.sum(')?.params.map((p) => p.label).join(','), 'acc,x'); // hier : acc,x sous le param
  assert.equal(sig('repeat 3 as order { q = order.by('), null); // hier : order.by(p) sous le binder
  assert.equal(sig('x = order.by(')?.params.map((p) => p.label).join(','), 'p'); // sain intact
});

test('c-7 F-1 — les AUTRES porteurs de params (tool/repr/membres d’app) shadowent à l’éditeur comme au langage', () => {
  assert.notEqual(sig('tool t9(agg) { on click -> agg.sum(')?.params.map((p) => p.label).join(','), 'acc,x');
  assert.equal(sig('x = order.by(')?.params.map((p) => p.label).join(','), 'p'); // sain
});

test('c9-F4 — l’aide de signature lit L’ÉCHELLE : un def homonyme d’un builtin sert SES params (le langage exécute le def, D1) ; les builtins sans def restent eux-mêmes', () => {
  assert.equal(sig('def rsi(x9, n9) = x9 * 2\nplot rsi(')?.params.map((p) => p.label).join(','), 'x9,n9'); // hier : α,n (le builtin — 130/134 noms mentaient)
  assert.equal(sig('x = ema(')?.params.map((p) => p.label).join(','), 'α,n');
});

test('b24-F-3/c10-F-2 — l’aide lit TOUS les rungs : UNSHADOWABLE garde le builtin (window/map…), count = arité-dispatch ⇒ builtin, fn-LIAISON et CTOR taisent le def (le chemin legacy qui les court-circuitait est mort)', () => {
  assert.notEqual(sig('def map(src9, f9) = src9\nx = map(')?.params.map((p) => p.label).join(','), 'src9,f9'); // UNSHADOWABLE
  assert.equal(sig('f8 = (a) -> a\ndef f8(x9, y9) = x9\nx = f8('), null); // fn-liaison gagne — pas la fiche du def
  assert.equal(sig('variant V9 { A9(a: num) | B9 }\ndef A9(f9) = 7\nx = A9('), null); // rung CTOR
  assert.equal(sig('def band(s, n = 20) = ema(s, n)\nx = band(')?.params.map((p) => p.label).join(','), 's,n = …'); // le def SAIN sert toujours (loi MATRIX)
});

test('c11-F-2 — les rungs sur la BONNE table : un def qui REND une fn garde sa fiche (!isDef), la fn-liaison est SÉQUENTIELLE, count sert le def dès argIndex ≥ 1', () => {
  assert.equal(sig('def by9(p) = (a, b) -> p(a)\nx = by9(')?.params.map((p) => p.label).join(','), 'p'); // hier : « fn-liaison » (le kind du RETOUR) ⇒ fiche perdue
  assert.equal(sig('y = f8(1)\nf8 = (a) -> a\ndef f8(x9, y9) = x9', 8)?.params.map((p) => p.label).join(','), 'x9,y9'); // avant le bind : le def
  assert.equal(sig('f8 = (a) -> a\ndef f8(x9, y9) = x9\nx = f8('), null); // après : la liaison gagne
  assert.equal(sig('def count(p9, q9) = p9\nx = count(1, ')?.params.map((p) => p.label).join(','), 'p9,q9'); // arité ≥ 2 ⇒ le def (D4)
  assert.notEqual(sig('def count(p9, q9) = p9\nx = count(')?.params.map((p) => p.label).join(','), 'p9,q9'); // arité inconnue ⇒ builtin
});

test('b27-F-1/F-2 + c13-F-1 — count PARSE-AWARE (multi-lignes, vecteurs, chaînes) et rung local par NATURE (une donnée locale — param compris — rend la fiche du DEF, jamais celle du builtin)', () => {
  // count : la virgule d'un VECTEUR ne compte pas ; le multi-lignes compte
  assert.notEqual(sig('def count(p9, q9) = p9\nx = count([1, 2])', 'def count(p9, q9) = p9\nx = count([1, 2])'.length - 1)?.params.map((p) => p.label).join(','), 'p9,q9');
  const ml = 'def count(p9, q9) = p9\nx = count(1,\n  2)';
  assert.equal(sig(ml, ml.indexOf('count(') + 6)?.params.map((p) => p.label).join(','), 'p9,q9'); // multi-lignes : l'arité se lit quand même
  // rung local rév. b29-F-3 : un PARAM est AMBIGU par preuve (g9(fn.id) + g9(3) = 202 —
  // le même site route param OU def selon l'argument) : la seule fiche honnête est null
  // (ni le builtin α,n [le mensonge c-13], ni le def [ma cellule d'hier, arbitrée par la preuve])
  const pd = 'def sma(a9, b9) = a9 + b9 + 100\ndef hi9(sma) = sma(1, 2)\nplot hi9(3)';
  assert.equal(sig(pd, pd.indexOf('sma(1') + 4), null);
  // un let-ARROW local (fn-liaison) supprime bien
  const la = 'def f7(a9, b9) = a9\ny = (let f7 = (q) -> q in f7(2))';
  assert.notEqual(sig(la, la.indexOf('f7(2)') + 3)?.params.map((p) => p.label).join(','), 'a9,b9');
});

test('b28-F-1/F-2/F-3 — count par ÉVÉNEMENT (interpolations équilibrées, budget 4 Kio), nature RÉSOLUE (let fn.id supprime, let-donnée rend la fiche), lieur INNERMOST (la donnée interne re-démet l’arrow externe)', () => {
  const pos = (src) => src.lastIndexOf('count(') + 6; // la POSITION est l'APPEL, jamais la liste de params du def (piège c-14)
  const i1 = 'def count(p9, q9) = p9\nx = count("a{f(1, 2)}b")';
  assert.notEqual(sig(i1, pos(i1))?.params.map((p) => p.label).join(','), 'p9,q9'); // CONTRÔLE (c15-F-4 : stable sous les 7 ablations — la frontière est i2) : la virgule d'interpolation est INTERNE
  const i2 = 'def count(p9, q9) = p9\nx = count("a{g(1)}b", 2)';
  assert.equal(sig(i2, pos(i2))?.params.map((p) => p.label).join(','), 'p9,q9'); // la virgule top-level à côté d'une interpolation compte
  const n1 = 'def f7(a9, b9) = a9\ny = (let f7 = fn.id in f7(2))';
  assert.equal(sig(n1, n1.indexOf('f7(2)') + 3), null); // fn.id = fn-liaison SANS Arrow — la nature résolue supprime
  const n2 = 'def f7(a9, b9) = a9\ny = (let f7 = close in f7(2, 3))';
  assert.equal(sig(n2, n2.indexOf('f7(2') + 3)?.params.map((p) => p.label).join(','), 'a9,b9'); // CONTRÔLE (c15-F-4 : stable sous les 7 ablations — la discrimination nature vit dans n1/n3) : un let-DONNÉE (kind exact au kindIndex) rend la fiche du def — déterminable, contrairement au param
  const n3 = 'def sc9(a9, b9) = a9\ny = (let sc9 = (x) -> x in (let sc9 = 5 in sc9(2, 3)))';
  assert.equal(sig(n3, n3.indexOf('sc9(2') + 4)?.params.map((p) => p.label).join(','), 'a9,b9'); // l'INNERMOST décide
});

test('b30-F-4 / c16-F-4 — les lieurs de DONNÉES par construction servent la fiche (match/for/repeat = data, la preuve-202 ne couvre que les params) ; la démotion du TRIPLE atteint le 5e lecteur (ctorHom) ; le ctor QUALIFIÉ sert SES charges', () => {
  const lbl = (src, i) => sig(src, i)?.params.map((p) => p.label).join(',') ?? 'null';
  // repeat-as : le compte est un NOMBRE — le binder est une DONNÉE, le def sert ([103,103] au langage)
  const r1 = 'def g9(a9, b9) = a9 + b9 + 100\nrepeat 2 as g9 { plot g9(1, 2) }';
  assert.equal(lbl(r1, r1.indexOf('g9(1') + 3), 'a9,b9');
  // repeat-as homonyme d'un BUILTIN : le builtin sert (le langage exécute sma)
  const r2 = 'repeat 2 as sma { plot sma(close, 3) }';
  assert.equal(lbl(r2, r2.indexOf('sma(close') + 4), 'α,n');
  // match : charge de ctor, motif NU, motif-record — tous DONNÉES ⇒ fiche du def
  const m1 = 'variant W8 { C8(a: num) | D8 }\ndef g9(a9, b9) = a9 + b9 + 100\nz9 = match W8.C8(1) { C8(g9) -> g9(1, 2), D8 -> 0 }\nplot z9 + close * 0';
  assert.equal(lbl(m1, m1.indexOf('g9(1,') + 3), 'a9,b9');
  const m2 = 'def g9(a9, b9) = a9 + b9 + 100\nz9 = match 1 { g9 -> g9(1, 2) }\nplot z9 + close * 0';
  assert.equal(lbl(m2, m2.indexOf('g9(1,') + 3), 'a9,b9');
  // contrôle preuve-202 : un PARAM reste ambigu ⇒ null (disposition b-29, NE PAS rouvrir)
  const p1 = 'def sma(a9, b9) = a9 + b9 + 100\ndef hi9(sma) = sma(1, 2)\nplot hi9(3)';
  assert.equal(sig(p1, p1.indexOf('sma(1') + 4), null);
  // c16-F-4a : la démotion du TRIPLE au rung ctorHom — le langage exécute le def [2,2], la fiche suit
  const t1 = 'variant V8 { A8(a: num) | B8 }\nA8 = 3\ndef A8(x9, y9) = x9 * 2\ny = A8(1, 2)\nplot y + close * 0';
  assert.equal(lbl(t1, t1.indexOf('A8(1') + 3), 'x9,y9');
  // garde : ctor + def SANS liaison — le ctor tient, fiche null (le langage refuse par le ctor)
  const t2 = 'variant V8 { A8(a: num) | B8 }\ndef A8(x9, y9) = x9 * 2\ny = A8(1, 2)\nplot y + close * 0';
  assert.equal(sig(t2, t2.indexOf('A8(1') + 3), null);
  // c16-F-4b : le ctor QUALIFIÉ sert SES charges (hier : les params du def moins un receveur imaginaire)
  const q1 = 'variant V8 { A8(aa: num, bb: num) | B8 }\ndef A8(x9) = x9 * 2\ny = V8.A8(1, 2)\nplot 1 + close * 0';
  assert.equal(lbl(q1, q1.indexOf('V8.A8(1') + 6), 'aa,bb');
  // b31-F-3 : V8.<champ-NON-ctor>( — le langage refuse (« constructeur inconnu ») :
  // fiche null, plus jamais les params du def/builtin moins un receveur imaginaire
  const q2 = 'variant V8 { B8(a: num) | C8 }\ndef A8(r9, s9) = r9 + s9\ny = V8.A8(1, 2)\nplot 1 + close * 0';
  assert.equal(sig(q2, q2.indexOf('V8.A8(1') + 6), null);
  const q3 = 'variant V8 { B8(a: num) | C8 }\ny = V8.sma(1, 2)\nplot 1 + close * 0';
  assert.equal(sig(q3, q3.indexOf('V8.sma(1') + 7), null);
  // b31-F-4 rév. b32-F-3 : ctor 0-aire — pas de badge à l'index 0 (V8.A8() légal),
  // badge VRAI dès l'index 1 (le langage refuse « attend 0, reçu 2 »)
  const q4 = 'variant V8 { A8 | B8 }\ny = V8.A8()\nplot 1 + close * 0';
  const s4b = sig(q4, q4.indexOf('V8.A8(') + 6);
  assert.ok(s4b !== null && s4b.overflow === false, `ctor 0-aire index 0 : sans overflow — vu ${JSON.stringify(s4b)}`);
  const q5 = 'variant V8 { A8 | B8 }\ny = V8.A8(1, 2)\nplot 1 + close * 0';
  const s5b = sig(q5, q5.indexOf('V8.A8(1') + 9); // curseur à l'index 1 (après « 1, »)
  assert.ok(s5b !== null && s5b.overflow === true, `ctor 0-aire index 1 : badge VRAI — vu ${JSON.stringify(s5b)}`);
});

test('c25-F-4 (L4/L5) — INTER-familles : la fiche du ctor FANTÔME est muette (record/type propriétaire) ; le def homonyme d\'un variant MORT garde SA fiche (ctorHom par NOM)', () => {
  const q1 = 'record V8 { a9: num }\nvariant V8 { C8(z: num) }\nplot V8.C8(';
  assert.equal(sig(q1), null); // L4 : v24 (par famille) servait V8.C8(z)@0 — la fiche d'un ctor que le langage refuse
  const q2 = 'type V8 = num\nvariant V8 { Zz9(p: num) }\nplot V8.Zz9(';
  assert.equal(sig(q2), null);
  const q3 = 'record W7 { a9: num }\nvariant W7 { ordre9(z: num) }\ndef ordre9(f9, g9) = 7\nx = ordre9(';
  const s3 = sig(q3);
  assert.ok(s3 !== null && s3.callee === 'ordre9' && s3.params.length === 2, `L5 : le def VIT (le ctor du variant MORT ne le démote plus) — vu ${JSON.stringify(s3)}`);
  const q4 = 'variant V8 { C8(z: num) }\nplot V8.C8(';
  const s4 = sig(q4);
  assert.ok(s4 !== null && s4.callee === 'V8.C8', 'CTRL : le ctor du PROPRIÉTAIRE garde sa fiche');
});

test('c28-F-2 (fixED) — la table PLEINE d\'un ns cédé ne sert plus sa fiche (l\'UFCS reprend, symétrique du prélude) ; vivant/non-ombrable inchangés', () => {
  assert.equal(sig('record Set { a9: num }\nzz = Set.of('), null); // cédé : la fiche Set.of se tait
  const s2 = sig('zz = Set.of(');
  assert.ok(s2 !== null && s2.callee === 'Set.of', 'vivant : la fiche sert');
  const s3 = sig('record math { a9: num }\nzz = math.log(');
  assert.ok(s3 !== null && s3.callee === 'math.log', 'non-ombrable : jamais cédé');
  const s4 = sig('Map = [1.0, 2.0]\nzz = Map.map('); // liaison : le bras UFCS reprend la parole
  assert.ok(s4 !== null && s4.callee === 'Map.map', `UFCS de la valeur — vu ${JSON.stringify(s4?.callee ?? null)}`);
});
