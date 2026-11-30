// src/flux/editor/ide-extensions.test.mjs — M-ide : hover / lint / inlays (cœurs purs).

import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { analyze } from './lang-service.ts';
import { wordAt, hoverDataAt, renderHover, lintDiagnostics, kindInlayMarks } from './ide-extensions.ts';

const at = (src, sub, occ = 0) => { let i = -1; for (let n = 0; n <= occ; n++) i = src.indexOf(sub, i + 1); return i; };

// ── wordAt ───────────────────────────────────────────────────────────────────
test('M-ide wordAt — frontières d’ident, nombres exclus, bornes sûres', () => {
  assert.deepEqual(wordAt('plot close', 7), { from: 5, to: 10, word: 'close' });
  assert.equal(wordAt('x = 42', 5), null);                   // nombre
  assert.equal(wordAt('x + y', 2), null);                    // espace/op
  assert.equal(wordAt('abc', -1), null);
  assert.equal(wordAt('abc', 99), null);
  assert.deepEqual(wordAt('abc', 3), { from: 0, to: 3, word: 'abc' }); // fin de mot incluse
});

// ── hoverDataAt : priorité binding > doc > kind ─────────────────────────────
test('M-ide hover — binding utilisateur : label + kind précis (prioritaire sur la doc)', () => {
  const src = 'r1 = rsi(close, 14)\nplot r1';
  const a = analyze(src);
  const h = hoverDataAt(a, src, at(src, 'r1', 1) + 1);
  assert.equal(h.tag, 'binding');
  assert.ok(h.binding.label.includes('osc(0,100)'), h.binding.label);   // showKind : sans espace
});

test('M-ide hover — builtin/host/mot-clé : la fiche doc ; ns.membre par chemin', () => {
  const src = 'plot ema(close, 20)\nx = math.log(close)';
  const a = analyze(src);
  assert.deepEqual(hoverDataAt(a, src, at(src, 'ema') + 1).tag, 'doc');
  assert.equal(hoverDataAt(a, src, at(src, 'close') + 2).name, 'close');
  assert.equal(hoverDataAt(a, src, at(src, 'plot') + 1).name, 'plot');
  // le membre : survol de « log » OU de « math » → la fiche plate math.log
  assert.equal(hoverDataAt(a, src, at(src, 'log') + 1).name, 'math.log');
  assert.equal(hoverDataAt(a, src, at(src, 'math') + 1).name, 'math.log');
});

test('M-ide hover — corps de def : hedge approx sur un binding ; expression nue : kind', () => {
  const src = 'def f(a) = ema(a, 9)\nq = f(close)\nplot q';
  const a = analyze(src);
  const q = hoverDataAt(a, src, at(src, 'q', 1) + 1);        // la réf de q dans plot
  assert.equal(q.tag, 'binding');
  // un ident SANS fiche ni binding : param `a` dans le corps → kind (approx)
  const inBody = hoverDataAt(a, src, src.indexOf('(a, 9)') + 1);
  assert.equal(inBody.tag, 'kind');
  assert.equal(inBody.at.approx, true, 'hedge approx dans un corps de def');
});

test('M-ide hover — source PÉRIMÉE : la doc marche (par nom), le kind se tait (positions)', () => {
  const a = analyze('x = close');
  const live = 'plot ema(close, 20)';                        // ≠ analysis.source
  assert.equal(hoverDataAt(a, live, at(live, 'ema') + 1).tag, 'doc');
  assert.equal(hoverDataAt(a, live, at(live, 'close') + 1).tag, 'doc'); // host ref = fiche
});

// ── renderHover (jsdom) ─────────────────────────────────────────────────────
test('M-ide renderHover — carte doc / binding+hedge / kind nu', () => {
  const dom = new JSDOM('<body></body>');
  const saved = globalThis.document;
  globalThis.document = dom.window.document;
  try {
    const src = 'r1 = rsi(close, 14)\nplot r1';
    const a = analyze(src);
    const doc = renderHover({ tag: 'doc', name: 'ema' });
    assert.ok(doc.querySelector('.fxe-doc-summary'), 'carte doc');
    const b = hoverDataAt(a, src, at(src, 'r1', 1) + 1);
    const bindEl = renderHover(b);
    assert.ok(bindEl.querySelector('.fxe-doc-sig').textContent.includes('r1'), 'label du binding');
  } finally {
    globalThis.document = saved;
  }
});

// ── lintDiagnostics : mapping + actions ─────────────────────────────────────
test('M-ide lint — code en chip, sévérités, spans bornés jamais vides', () => {
  const src = 'plot nope\nx = close +';
  const a = analyze(src);
  const ds = lintDiagnostics(a);
  assert.ok(ds.length >= 2);
  for (const d of ds) {
    assert.ok(d.from >= 0 && d.to <= src.length && d.from < d.to, `span ${d.from}..${d.to}`);
    assert.match(d.message, /^\[Err|^\[Warn/, 'code en préfixe');
    assert.ok(d.severity === 'error' || d.severity === 'warning');
  }
});

test('M-ide lint — les ACTIONS appliquent le quick-fix (did-you-mean)', () => {
  const src = 'plot clse';
  const a = analyze(src);
  const ds = lintDiagnostics(a);
  const withFix = ds.find((d) => d.actions.length > 0);
  assert.ok(withFix, 'un diagnostic porte des actions');
  const action = withFix.actions.find((x) => x.name.includes('close'));
  assert.ok(action, 'fix « close » proposé');
  // fake view : capture le dispatch
  let applied = null;
  action.apply({ dispatch: (tr) => { applied = tr.changes; } });
  assert.deepEqual(applied, { from: 5, to: 9, insert: 'close' });
});

test('M-ide lint — diagnostic à span vide (from==to) : élargi à 1 caractère', () => {
  // ErrParse en fin de source a souvent from==to — le lint CM6 exige from<to
  const a = analyze('x = close +');
  for (const d of lintDiagnostics(a)) assert.ok(d.from < d.to);
});

// ── inlays ──────────────────────────────────────────────────────────────────
test('M-ide inlays — un ⟦kind⟧ par bind top-level (pas les defs), positions triées', () => {
  const src = 'r1 = rsi(close, 14)\ndef f(a) = a\n{u, l} = donchian(20)';
  const a = analyze(src);
  const marks = kindInlayMarks(a);
  assert.ok(marks.some((m) => m.label === '⟦osc(0,100)⟧'), 'kind de r1');
  assert.ok(!marks.some((m) => m.label.includes('→')), 'pas de def');
  for (let i = 1; i < marks.length; i++) assert.ok(marks[i].at >= marks[i - 1].at, 'triées');
  // la déstructuration : un inlay PAR champ, tous en fin du même statement
  const dLine = marks.filter((m) => m.at === src.length);
  assert.equal(dLine.length, 2, 'u et l');
});

test('M-ide inlays — source vide / cassée : liste vide ou saine, jamais un throw', () => {
  for (const src of ['', 'x =', 'plot @#$']) {
    const marks = kindInlayMarks(analyze(src));
    for (const m of marks) assert.ok(m.at >= 0 && m.at <= src.length);
  }
});

test('P7 lintDiagnostics — warningsOn=false : erreurs SEULES, quick-fixes préservés (indices alignés)', async () => {
  const { lintDiagnostics } = await import('./ide-extensions.ts');
  const { analyze } = await import('./lang-service.ts');
  // warning (WarnLit) AVANT l'erreur (ErrUnbound + did-you-mean) : le filtre court APRÈS le
  // mapping — les actions attachées par diagIndex restent sur la bonne erreur
  const a = analyze('s = rsi(close, 14) > 150\nplot emaa(close, 20)');
  const all = lintDiagnostics(a);
  assert.ok(all.some((d) => d.severity === 'warning') && all.some((d) => d.severity === 'error'), 'les deux présents par défaut');
  const errOnly = lintDiagnostics(a, false);
  assert.ok(errOnly.length >= 1 && errOnly.every((d) => d.severity === 'error'), 'erreurs seules sous masque');
  const withFix = errOnly.find((d) => d.actions.length > 0);
  assert.ok(withFix, 'le did-you-mean survit au filtre');
  assert.match(withFix.actions[0].name, /ema/, 'et vise le bon remplacement');
  const proj = (ds) => ds.map((d) => ({ from: d.from, to: d.to, severity: d.severity, message: d.message, nActions: d.actions.length }));
  assert.deepStrictEqual(proj(lintDiagnostics(a, true)), proj(all), 'true ≡ défaut (projection — les closures d’action diffèrent par référence)');
});

test('c-5 F-1 — le hover (4e surface) suit le shadow : agg lié ⇒ plus la fiche du prélude ; sain ⇒ la fiche order.by', () => {
  const shad = 'agg = 3.0\nplot agg.sum(1, 2)';
  const h = hoverDataAt(analyze(shad), shad, shad.indexOf('sum') + 1);
  assert.notEqual(h?.tag, 'doc'); // hier : la carte « agg.sum : pas de fold (acc, x)… » sur un agg NUMÉRIQUE
  const sain = 'plot vec.sortBy(window(close, 2), order.by(fn.id))[0]';
  const h2 = hoverDataAt(analyze(sain), sain, sain.indexOf('by(') + 1);
  assert.equal(h2?.tag, 'doc');
  assert.equal(h2?.name, 'order.by');
});

test('c28-F-2 (fixED) — la fiche doc d\'un ns builtin OMBRABLE cédé se tait (le hover retombe sur kind/binding) ; le ns vivant et les non-ombrables gardent leur fiche', () => {
  const ceded = 'record Set { a9: num }\nzz = Set.of([1.0])\nplot 1 + close * 0';
  const h1 = hoverDataAt(analyze(ceded), ceded, ceded.indexOf('of([') + 1);
  assert.notEqual(h1?.tag, 'doc', `Set.of sous record Set : plus de fiche ns — vu ${JSON.stringify(h1?.tag)}`);
  const live = 'zz = Set.of([1.0])\nplot 1 + close * 0';
  const h2 = hoverDataAt(analyze(live), live, live.indexOf('of([') + 1);
  assert.equal(h2?.tag, 'doc');
  assert.equal(h2?.name, 'Set.of');
  const ctrl = 'record math { a9: num }\nzz = math.log(close)\nplot 1 + close * 0';
  const h3 = hoverDataAt(analyze(ctrl), ctrl, ctrl.indexOf('log(') + 1);
  assert.equal(h3?.tag, 'doc'); // math jamais cédé (non-ombrable)
});
