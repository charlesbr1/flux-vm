// src/flux/editor/lessons.test.mjs — P6 : les leçons guidées (GATE anti-dérive + juge).
// Le gate est la LOI des leçons : une leçon dont le golden ne rend pas ✓, ou dont le départ
// rend déjà ✓, ne peut pas shipper — quand le langage évolue, ce test casse AVANT l'utilisateur.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LESSONS, judgeLesson } from './lessons.ts';
import { analyze } from './lang-service.ts';

test('P6 leçons — GATE anti-dérive : golden → done, départ → PAS done, pour CHAQUE leçon', () => {
  assert.equal(LESSONS.length, 6, '3 leçons de démo (plan §10.3) + 3 leçons capacités (P12)');
  for (const l of LESSONS) {
    const golden = judgeLesson(l, analyze(l.golden));
    assert.equal(golden.status, 'done', `${l.id} : le golden résout la leçon`);
    const start = judgeLesson(l, analyze(l.start));
    assert.notEqual(start.status, 'done', `${l.id} : le départ ne triche pas`);
    assert.ok(l.asserts.split('\n').every((line) => line.startsWith('assert ')), `${l.id} : asserts = des AssertStmt`);
    assert.ok(l.hint.length > 0 && l.brief.length > 0 && l.title.length > 0, `${l.id} : textes présents`);
  }
});

test('P6 leçons — erreurs de compilation → errors (jamais jugé sur un doc cassé)', () => {
  for (const l of LESSONS) {
    const st = judgeLesson(l, analyze('zzz = nope('));
    assert.equal(st.status, 'errors', l.id);
  }
});

test('P6 leçons — requiresPlot : la solution SANS plot reste todo', () => {
  const l = LESSONS.find((x) => x.id === 'rsi-borne');
  const noPlot = judgeLesson(l, analyze('r = rsi(close, 14)'));
  assert.equal(noPlot.status, 'todo');
  assert.match(noPlot.detail, /plot/);
});

test('P6 leçons — expects discrimine le KIND : r = close (price) ≠ un RSI (osc)', () => {
  const l = LESSONS.find((x) => x.id === 'rsi-borne');
  // `assert r <= 100` typecheck pour n'importe quel r numérique — SANS expects, ceci
  // passerait : la discrimination vient du kind osc attendu
  const cheat = judgeLesson(l, analyze('r = close\nplot r'));
  assert.equal(cheat.status, 'todo', 'un price nommé r ne résout pas la leçon RSI');
  assert.equal(cheat.detail, l.hint, 'le hint guide');
});

test('P6 leçons — croisement : x doit être un SIGNAL (l’assert discrimine seul)', () => {
  const l = LESSONS.find((x) => x.id === 'croisement');
  const wrongKind = judgeLesson(l, analyze('fast = ema(close, 9)\nslow = ema(close, 21)\nx = fast - slow\nplot fast\nplot slow'));
  assert.equal(wrongKind.status, 'todo', 'x numérique (différence) n’est pas un signal');
  const missing = judgeLesson(l, analyze('fast = ema(close, 9)\nslow = ema(close, 21)\nplot fast\nplot slow'));
  assert.equal(missing.status, 'todo', 'x absent → ErrUnbound dans le combiné');
});

test('P6 leçons — bandes : la déstructuration lie upper/lower (ordre des bandes vérifié)', () => {
  const l = LESSONS.find((x) => x.id === 'bandes');
  const one = judgeLesson(l, analyze('upper = ema(close, 20)\nplot upper'));
  assert.equal(one.status, 'todo', 'lower manquant');
});

test('P12 leçons — requiresInputIn discrimine par l’AST : littéral, commentaire ET input-leurre hors du binding → todo', () => {
  const l = LESSONS.find((x) => x.id === 'periode-reglable');
  const literal = judgeLesson(l, analyze('r = rsi(close, 14)\nplot r'));
  assert.equal(literal.status, 'todo', 'sans input(), la leçon n’est pas résolue');
  assert.match(literal.detail, /input/);
  // un grep TEXTUEL serait dupé par le commentaire — la marche d'AST (nœud Input) ne l'est pas
  const comment = judgeLesson(l, analyze('r = rsi(close, 14) // input(14, 2..100)\nplot r'));
  assert.equal(comment.status, 'todo', 'input mentionné en commentaire ne compte pas');
  // passe 2 : un input posé AILLEURS ne nourrit pas le rsi — le juge exige l'Input DANS
  // le statement du binding « r » (contre-exemple prouvé par la revue)
  const decoy = judgeLesson(l, analyze('k = input(14, 2..100)\nr = rsi(close, 14)\nplot r'));
  assert.equal(decoy.status, 'todo', 'un input-leurre hors de r ne résout pas la leçon');
  assert.match(decoy.detail, /« r »/);
});

test('P12 leçons — requiresMark : le croisement résolu SANS mark reste todo', () => {
  const l = LESSONS.find((x) => x.id === 'croisement-marque');
  const noMark = judgeLesson(l, analyze('fast = ema(close, 9)\nslow = ema(close, 21)\nx = fast > slow\nplot fast\nplot slow'));
  assert.equal(noMark.status, 'todo');
  assert.match(noMark.detail, /mark/);
});

test('P6 leçons — séparateur : source sans \\n final + asserts → le combiné parse', () => {
  const l = LESSONS.find((x) => x.id === 'rsi-borne');
  assert.ok(!l.golden.endsWith('\n'), 'précondition : le golden n’a pas de \\n final');
  assert.equal(judgeLesson(l, analyze(l.golden)).status, 'done');
  assert.equal(judgeLesson(l, analyze(l.golden + '\n')).status, 'done', 'avec \\n final aussi');
});

test('P6 leçons — le juge ne mute rien (analysis et source intacts)', () => {
  const l = LESSONS[0];
  const a = analyze(l.golden);
  const srcBefore = a.source;
  const stmtsBefore = a.program.stmts.length;
  judgeLesson(l, a);
  assert.equal(a.source, srcBefore);
  assert.equal(a.program.stmts.length, stmtsBefore);
});
