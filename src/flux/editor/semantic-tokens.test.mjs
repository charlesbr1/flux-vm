// src/flux/editor/semantic-tokens.test.mjs — H3 : l'overlay sémantique.
// Matrices : rôles def/réf (le CONTRAT différé par M1), familles de kind, opérateurs,
// invariants RangeSet (tri/bornes), métamorphique, never-throw sur sources cassées.

import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from './lang-service.ts';
import { semanticMarks, kindFamily } from './semantic-tokens.ts';
import { PRICE, LEVEL, VOLUME, SIGNAL, COLOR, STRING, NUM, LIT, QUANTITY, TOP, osc, vec, record } from '../lang/kinds.ts';

/** les classes posées sur la PREMIÈRE occurrence de `sub` (occ optionnelle) */
function clsAt(src, sub, occ = 0) {
  let at = -1;
  for (let i = 0; i <= occ; i++) { at = src.indexOf(sub, at + 1); assert.notEqual(at, -1, `« ${sub} »#${occ} absent de ${JSON.stringify(src)}`); }
  return semanticMarks(analyze(src)).filter((m) => m.from <= at && at < m.to).map((m) => m.cls);
}
const has = (src, sub, cls, occ = 0) => assert.ok(clsAt(src, sub, occ).includes(cls), `« ${sub} » dans ${JSON.stringify(src)} : attendu ${cls}, obtenu [${clsAt(src, sub, occ).join(', ')}]`);

// ── rôles def/réf : le CONTRAT M1 (chaque classe différée apparaît désormais) ─
test('H3 contrat M1 — bind/def/call/field/ns/ctor peints depuis l’AST', () => {
  has('x = ema(close, 20)', 'x', 'fxe-bind');
  has('x = ema(close, 20)', 'ema', 'fxe-call');
  has('def band(s) = ema(s, 9)', 'band', 'fxe-def-fn');
  has('b = macd(close).hist', 'hist', 'fxe-field');
  has('y = math.log(close)', 'math', 'fxe-ns');
  has('y = math.log(close)', 'log', 'fxe-call');
  has('m = match d { Up(v) -> v }', 'Up', 'fxe-ctor');
});

test('H3 contrat M1 complet — variables liées de motif + clés record/with/prop (R-A)', () => {
  has('m = match d { Up(v) -> v }', 'v', 'fxe-bind');           // la variable LIÉE du motif
  has('p = {level: close, on: close > open}', 'level', 'fxe-field-def');
  has('q = macd(close) with { title: "t" }', 'title', 'fxe-field-def');
  has('plot close { color: up }', 'color', 'fxe-field-def');   // clé de prop d'un bloc de style
});

test('H3 contrat M1 × F/β — les motifs PROFONDS se peignent récursivement (spans AST, plus de re-recherche)', () => {
  const D = 'variant In { A | B }\nvariant Out { W(i: In) | Z }\n';
  const M = `${D}m = match Out.Z { W(A) -> 1\nW(v) -> v\nZ -> 3 }`;
  has(M, 'W(A)', 'fxe-ctor');  // la TÊTE (le span de la sous-chaîne commence sur W)
  has(M, 'A) ->', 'fxe-ctor'); // le ctor IMBRIQUÉ (le span commence sur A)
  has(M, 'v) ->', 'fxe-bind'); // la liaison imbriquée, à SON span AST
  // Q4b : la forme QUALIFIÉE peint ses DEUX segments
  const Q = `${D}m = match Out.Z { W(In.A) -> 1\nW(v) -> v\nOut.Z -> 3 }`;
  has(Q, 'In.A', 'fxe-ctor');     // le segment TYPE (span sur In)
  has(Q, 'A) ->', 'fxe-ctor');    // le segment CTOR
  has(Q, 'Out.Z ->', 'fxe-ctor'); // qualifié racine, segment type
  has(Q, 'Z ->', 'fxe-ctor');     // qualifié racine, segment ctor
});

test('H3 binds — déstructuration, let, BlockExpr, binder de for/repeat', () => {
  const d = '{upper, lower} = bollinger(close)';
  has(d, 'upper', 'fxe-bind'); has(d, 'lower', 'fxe-bind');
  has('y = let m = close in m + 1', 'm', 'fxe-bind');
  has('y = { t = close\n t + 1 }', 't', 'fxe-bind');
  has('repeat 3 as i { dot }', 'i', 'fxe-bind');
});

test('H3 anti-faux-positif — une RÉFÉRENCE ne prend jamais une classe de définition', () => {
  // le `close` d'un bind, l'arg d'un appel, le récepteur d'un membre : jamais bind/call
  const marks = semanticMarks(analyze('x = ema(close, 20)\np = x.hist'));
  const src = 'x = ema(close, 20)\np = x.hist';
  const at = src.indexOf('close');
  const clsClose = marks.filter((m) => m.from <= at && at < m.to).map((m) => m.cls);
  assert.ok(!clsClose.includes('fxe-bind') && !clsClose.includes('fxe-call'), `close : [${clsClose.join(', ')}]`);
  const atX = src.indexOf('x.hist');                          // la RÉF x (récepteur), pas le bind
  const clsX = marks.filter((m) => m.from <= atX && atX < m.to).map((m) => m.cls);
  assert.ok(!clsX.includes('fxe-bind'), `réf x : [${clsX.join(', ')}]`);
});

// ── familles de kind (la coloration dimensionnelle §3.2.6(5)) ────────────────
test('H3 familles — les références portent fxe-k-<famille> de leur kind inféré', () => {
  // ⚠ sondes NON-AMBIGUËS : un nom d'1 lettre matche DANS d'autres mots (« r » dans « rsi »)
  has('x = ema(close, 20)', 'close', 'fxe-k-price');
  has('vv = obv()\nww = vv + volume', 'volume', 'fxe-k-volume');
  has('oscA = rsi(close, 14)\nplot oscA', 'oscA', 'fxe-k-osc', 1);   // la RÉF (occurrence 2)
  has('sigA = close > open\nalert sigA', 'sigA', 'fxe-k-signal', 1);
  has('colA = rgb(255, 0, 0)\nqq = colA', 'colA', 'fxe-k-color', 1);
  has('bb = macd(close).hist', 'hist', 'fxe-k-level');               // champ : kind du membre
});

test('H3 kindFamily — table par sorte (matrice)', () => {
  const CASES = [
    [PRICE, 'price'], [LEVEL, 'level'], [VOLUME, 'volume'],
    [osc(0, 100), 'osc'], [SIGNAL, 'signal'], [COLOR, 'color'], [STRING, 'string'],
    [NUM, 'num'], [LIT, 'num'], [QUANTITY, 'num'],
    [vec(PRICE, 3), 'vec'], [record([{ name: 'a', kind: PRICE }]), 'record'],
    [TOP, null],
  ];
  for (const [k, fam] of CASES) assert.equal(kindFamily(k), fam, k.k);
});

// ── opérateurs (tokens lezer anonymes — la leçon M1) ─────────────────────────
test('H3 opérateurs — binaires, comparaison, = de bind, @ d’horloge', () => {
  has('x = close + open', '+', 'fxe-op');
  has('x = close * 2', '*', 'fxe-op');
  has('s = close > open', '>', 'fxe-op-cmp');
  has('s = close == open', '==', 'fxe-op-cmp');
  has('x = close', '=', 'fxe-op-def');
  has('w = close@"1h"', '@', 'fxe-clock');
});

test('H3 opérateurs — commentaire entre opérandes : l’op de continuation est peint, jamais le « // » (R-B)', () => {
  has('x = close // c\n + open', '+', 'fxe-op');
  has('s = close // c\n > open', '>', 'fxe-op-cmp');
  for (const src of ['x = close // c\n + open', 's = close // c\n and open > 1']) {
    const at = src.indexOf('//');
    const cls = semanticMarks(analyze(src)).filter((m) => m.from <= at && at < m.to).map((m) => m.cls);
    assert.deepEqual(cls.filter((c) => c.startsWith('fxe-op')), [], `« // » repeint dans ${JSON.stringify(src)} : [${cls.join(', ')}]`);
  }
});

test('H3 opérateurs — littéral négatif : « a < -1 » peint « < » seul (Neg.from = le tiret)', () => {
  has('s = close < -1', '<', 'fxe-op-cmp');
  has('x = close * -2', '*', 'fxe-op');
});

test('H3 opérateurs — and/or/cross_* (mots-clés M1) ne sont PAS repeints', () => {
  const src = 's = close > open and volume > 0';
  const at = src.indexOf('and');
  const cls = semanticMarks(analyze(src)).filter((m) => m.from <= at && at < m.to).map((m) => m.cls);
  assert.deepEqual(cls.filter((c) => c.startsWith('fxe-op')), [], `and repeint : [${cls.join(', ')}]`);
});

// ── invariants RangeSet ──────────────────────────────────────────────────────
test('H3 invariants — marks triés (from,to), bornés, non-inversés, dédoublonnés', () => {
  const SRCS = [
    'x = ema(close, 20)\ndef band(s, n) = ema(s, n) + stdev(s, n)\nplot band(close, 20)',
    '{upper, middle, lower} = bollinger(close)\nplot upper\nmark upper > close "x"',
    'r = rsi(close, 14)\ncolor bars: r > 50\non click -> dot { opacity: 0.5 }',
  ];
  for (const src of SRCS) {
    const marks = semanticMarks(analyze(src));
    for (let i = 0; i < marks.length; i++) {
      const m = marks[i];
      assert.ok(m.from >= 0 && m.to <= src.length && m.from < m.to, `borne ${JSON.stringify(m)}`);
      if (i > 0) {
        const p = marks[i - 1];
        assert.ok(m.from > p.from || (m.from === p.from && m.to >= p.to), 'tri (from,to)');
        assert.ok(!(m.from === p.from && m.to === p.to && m.cls === p.cls), 'doublon exact');
      }
    }
  }
});

// ── b39-F-4 (forme de la revue, vérifiée DISCRIMINANTE contre ablSEM) ────────
// b38-F-2 : nullaryCtors suit first-wins (ownerVariantStmts) — sans le garde, le ctor
// nullaire `zz9` d'une redécl V8 REFUSÉE par le langage peignait la variable LIÉE du
// motif `C9(zz9)` en fxe-ctor (classe de la CHARGE inversée, en silence).
test('b39-F-4 × b38-F-2 — nullaryCtors first-wins : la redécl morte ne repeint pas une liaison de motif en ctor', () => {
  const M = 'variant W9 { C9(z: num) }\nvariant V8 { A8 }\nvariant V8 { zz9 }\nplot (match W9.C9(1) { C9(zz9) -> zz9 }) + close * 0';
  has(M, 'zz9) ->', 'fxe-bind');   // la variable LIÉE — PAS le ctor fantôme de la décl morte
  // c25-F-4 (L2) : la même liaison sous redécl INTER-familles (record propriétaire) —
  // la cellule intra ci-dessus garde b38-F-2 (v24) ; CELLE-CI garde le par-NOM (v25)
  const M2 = 'variant W9 { C9(z: num) }\nrecord V8 { a9: num }\nvariant V8 { zz9 }\nplot (match W9.C9(1) { C9(zz9) -> zz9 }) + close * 0';
  has(M2, 'zz9) ->', 'fxe-bind');
  // (le chemin POSITIF du même lecteur — nullaire du PROPRIÉTAIRE en charge de motif ⇒
  // fxe-ctor — est déjà épinglé par « H3 contrat M1 × F/β » : has(M, 'A) ->', 'fxe-ctor'))
});

// ── c28-F-2 (fixED) : un ns builtin OMBRABLE cédé ne se peint plus fxe-ns ────
test('c28-F-2 — fxe-ns cède avec le langage : record Set ⇒ Set n\'est plus peint ns ; vivant/non-ombrable inchangés', () => {
  const ceded = 'record Set { a9: num }\nzz = Set.of([1.0])\nplot 1 + close * 0';
  const at = ceded.indexOf('Set.of');
  const m = semanticMarks(analyze(ceded)).filter((x) => x.from <= at && at < x.to).map((x) => x.cls);
  assert.ok(!m.includes('fxe-ns'), `Set cédé : plus fxe-ns — vu [${m.join(',')}]`);
  has('zz = Set.of([1.0])\nplot 1 + close * 0', 'Set', 'fxe-ns');             // vivant
  has('record math { a9: num }\nzz = math.log(close)\nplot 1 + close * 0', 'math', 'fxe-ns', 1); // non-ombrable, occurrence d'USAGE
});

// ── métamorphique ────────────────────────────────────────────────────────────
test('H3 métamorphique — un commentaire préfixe translate tous les marks', () => {
  const prefix = '// en-tête\n';
  for (const src of ['x = ema(close, 20)', '{a, b} = macd(close)\nplot a', 's = close > open']) {
    const base = semanticMarks(analyze(src));
    const pre = semanticMarks(analyze(prefix + src))
      .map((m) => ({ from: m.from - prefix.length, to: m.to - prefix.length, cls: m.cls }));
    assert.deepEqual(pre, base, src);
  }
});

// ── never-throw sur sources cassées / canvas / app ───────────────────────────
test('H3 robustesse — jamais un throw (ErrorExpr/ErrorStmt, canvas, app, vide)', () => {
  const SRCS = [
    '', 'x =', 'plot @#$', 'def', 'match {', 'x = ema(',
    'on click -> tween self.x 0 -> 1 over 300ms',
    'scene { dot { x: close } }',
    'app a { capabilities: [net:fetch]\n init() = { n: 0 } }',
    'representation r() { transform: close, render: dot }',
    'tool t() { barExtent: 5, render: line }',
    'spawn burst(3) dot when close > open',
  ];
  for (const src of SRCS) {
    const marks = semanticMarks(analyze(src));
    for (const m of marks) assert.ok(m.from >= 0 && m.to <= src.length && m.from < m.to, `${src} → ${JSON.stringify(m)}`);
  }
});
