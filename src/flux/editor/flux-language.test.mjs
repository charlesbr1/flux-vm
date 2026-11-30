// src/flux/editor/flux-language.test.mjs — M1 : le package de langage CM6.
// Matrice data-driven (chaque FAMILLE de tokens de la grammaire a une entrée) + indentation +
// pliage + loi métamorphique (préfixer un commentaire translate les spans, rien d'autre).

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EditorState } from '@codemirror/state';
import { getIndentation, foldNodeProp, ensureSyntaxTree } from '@codemirror/language';

/** durcissement anti-FLAKY (signalé 2026-07-17, suite complète order-dependent) : le parse
 * CM6 est BUDGÉTÉ — sous charge de suite, l'arbre d'un state frais peut être incomplet et le
 * service d'indentation rendre null. FORCER l'arbre (synchrone, borné) avant d'interroger. */
function indentAt(st, pos) {
  ensureSyntaxTree(st, st.doc.length, 2000);
  return getIndentation(st, pos);
}
import { highlightTree } from '@lezer/highlight';
import { fluxLanguage, fluxHighlightStyle, fluxLanguageSupport, STYLED_KEYWORDS } from './flux-language.ts';

/** toutes les plages colorées de `src` : [{from, to, cls}] */
function highlights(src) {
  const tree = fluxLanguage.parser.parse(src);
  const out = [];
  highlightTree(tree, fluxHighlightStyle, (from, to, cls) => out.push({ from, to, cls }));
  return out;
}

/** les classes-tokens EXACTES couvrant l'occurrence `occ` (0-based) de `sub` dans `src`.
 * Retourne un tableau (chaque plage `highlightTree` peut porter plusieurs classes espacées). */
function classesAt(src, sub, occ = 0) {
  let at = -1;
  for (let i = 0; i <= occ; i++) { at = src.indexOf(sub, at + 1); assert.notEqual(at, -1, `échantillon sans "${sub}"#${occ}: ${src}`); }
  return highlights(src)
    .filter((h) => h.from <= at && at < h.to)
    .flatMap((h) => h.cls.split(/\s+/).filter(Boolean));
}

// ── la matrice POSITIVE : [source valide, token, classe attendue EXACTE] ────
// Une entrée par FAMILLE de tokens de la grammaire §4.1 (exhaustive : mots-clés par rôle,
// primitives CANVAS, hooks, littéraux dont interpolation, CapRef, positions à Ident-unique).
const MATRIX = [
  // verbes de sortie + host refs + littéraux
  ['plot close', 'plot', 'fxe-kw'],
  ['plot close', 'close', 'fxe-ident'],
  ['x = ema(close, 20)', '20', 'fxe-num'],
  ['def fn(a) = a + 1', 'def', 'fxe-kw-def'],
  ['def fn(a) = a + 1', 'a', 'fxe-param'],       // Param/Ident (position SÛRE : 1 seul Ident)
  ['y = if close > open then 1 else 0', 'if', 'fxe-kw-ctrl'],
  ['y = if close > open and volume > 0 then 1 else 0', 'and', 'fxe-kw-op'],
  ['sig = close cross_up open', 'cross_up', 'fxe-kw-op'],
  ['b = macd(close) with { title: "t" }', 'with', 'fxe-kw-op'],
  ['// note', '// note', 'fxe-comment'],
  ['/// doc', '/// doc', 'fxe-doc-comment'],
  ['mark close > open "up"', '"up"', 'fxe-str'],
  ['t = "hi {close} bye"', 'hi {', 'fxe-str-interp'],   // StrHead d'une chaîne interpolée
  ['flag = true', 'true', 'fxe-bool'],
  ['v = na', 'na', 'fxe-na'],
  ['p = 5%', '5%', 'fxe-unit'],
  ['d = 3s', '3s', 'fxe-unit'],
  ['n = input(14, 2..200)', 'input', 'fxe-kw'],
  ['n = input(14, 2..200)', '..', 'fxe-op'],
  ['n = input(9, title: "T")', 'title', 'fxe-field-def'],  // MetaArg/Ident (clé SÛRE)
  ['record Point { x: price }', 'record', 'fxe-kw-def'],
  ['record Point { x: price }', 'Point', 'fxe-kind-def'],
  ['record Point { x: price }', 'price', 'fxe-kind'],
  ['record Point { x: price }', 'x', 'fxe-field-def'],     // FieldDecl/Ident (clé SÛRE)
  ['variant Dir { Up | Down }', 'Up', 'fxe-ctor'],
  ['import ns/mod as m', 'ns', 'fxe-ns'],
  ['g = (x) -> x', '->', 'fxe-op-def'],
  // CANVAS : primitive, hook, CapRef
  ['on click -> dot', 'dot', 'fxe-prim'],
  ['representation r() { transform: close }', 'transform', 'fxe-hook'],
  ['app a { capabilities: [net:fetch] }', 'net:fetch', 'fxe-capref'],
];

test('M1 matrice de coloration — chaque famille de tokens a sa classe EXACTE', () => {
  for (const [src, sub, cls] of MATRIX) {
    const got = classesAt(src, sub);       // liste des classes-tokens exactes
    assert.ok(got.includes(cls), `"${sub}" dans "${src}" : attendu [${cls}], obtenu [${got.join(', ')}]`);
  }
});

// ── anti-FAUX-POSITIF : une RÉFÉRENCE/valeur nue ne prend JAMAIS une classe DÉFINISSANTE ───
// C'est la classe de bug prouvée par sonde (Ident réutilisé pour def↔réf + inline lezer) : la
// couche syntaxique ne colore que les positions non-ambiguës, le reste = fxe-ident (l'overlay
// H3 raffine depuis l'AST). Ce test aurait attrapé le défaut initial.
const NO_FALSE = [
  ['x = close', 'close', 'fxe-bind'],           // valeur de bind nue
  ['def f(a) = a', 'a', 'fxe-def-fn', 1],        // corps de def (réf au param)
  ['p = {k: close}', 'close', 'fxe-field-def'],  // valeur de record nue
  ['p = a.b', 'a', 'fxe-field'],                 // RÉCEPTEUR d'un accès membre
  ['p = a?.b', 'a', 'fxe-field'],                // récepteur safe-nav
  ['y = match d { Up(v) -> v }', 'v', 'fxe-ctor', 0], // variable liée d'un motif ctor
  // R-B #1 (MAJOR) : argList/arg inlinés ⇒ un arg NU prenait fxe-call. Contexte de bind VALIDE
  // obligatoire (un fragment nu `f(close)` parse en dégradé et masquait le défaut).
  ['x = ema(close, 20)', 'close', 'fxe-call'],   // ARGUMENT d'appel (le vrai bug R-B)
  ['x = ema(close, 20)', 'ema', 'fxe-call'],      // callee (déféré à H3, pas fxe-call ici)
  ['on click -> set obj.x = 1', 'obj', 'fxe-field'], // R-B #2 : récepteur lvalue d'un PropPath
  ['type T(A) = price', 'A', 'fxe-kind'],         // R-B #3 : paramètre de type (position def)
];

test('M1 anti-faux-positif — aucune référence nue ne reçoit une classe de définition', () => {
  for (const [src, sub, forbidden, occ] of NO_FALSE) {
    const got = classesAt(src, sub, occ ?? 0);
    assert.ok(!got.includes(forbidden), `"${sub}" dans "${src}" : classe interdite [${forbidden}] présente — obtenu [${got.join(', ')}]`);
    assert.ok(got.includes('fxe-ident') || got.includes('fxe-param'), `"${sub}" dans "${src}" : attendu fxe-ident/param, obtenu [${got.join(', ')}]`);
  }
});

test('M1 les échantillons de la matrice parsent SANS nœud d’erreur', () => {
  for (const [src] of [...MATRIX, ...NO_FALSE]) {
    const tree = fluxLanguage.parser.parse(src);
    assert.equal(tree.topNode.name, 'Program', src);
    let errs = 0;
    tree.iterate({ enter: (n) => { if (n.type.isError) errs++; } });
    assert.equal(errs, 0, `nœud d'erreur dans: ${src}`);
  }
});

test('M1 anti-dérive — TOUS les mots réservés de la grammaire sont stylés (aucun ident nu)', () => {
  // source de vérité = le parser généré (spec_Ident = mots réservés lezer). Un mot ajouté au
  // langage et non stylé ici rendrait comme une variable ⇒ ce diff machine l'attrape.
  const gen = readFileSync(new URL('../lang/grammar/flux-parser.js', import.meta.url), 'utf8');
  const m = gen.match(/spec_Ident = \{__proto__:null,([^}]*)\}/);
  assert.ok(m, 'spec_Ident introuvable dans le parser généré');
  const reserved = m[1].split(',').map((s) => s.split(':')[0].trim()).filter(Boolean);
  assert.ok(reserved.length > 80, `attendu >80 mots réservés, obtenu ${reserved.length}`);
  const missing = reserved.filter((w) => !STYLED_KEYWORDS.has(w));
  assert.deepEqual(missing, [], `mots réservés non stylés (→ ident nu) : ${missing.join(', ')}`);
});

test('M1 métamorphique — préfixer un commentaire translate les spans d’exactement son offset', () => {
  const prefix = '// en-tête\n\n';
  for (const [src] of MATRIX) {
    const base = highlights(src);
    const shifted = highlights(prefix + src)
      .filter((h) => h.from >= prefix.length)               // la plage du commentaire préfixe
      .map((h) => ({ from: h.from - prefix.length, to: h.to - prefix.length, cls: h.cls }));
    assert.deepEqual(shifted, base, `translation non-uniforme pour: ${src}`);
  }
});

test('M1 indentation — ouvrir un bloc indente d’une unité, la fermeture ré-aligne', () => {
  const open = EditorState.create({ doc: 'group {\n', extensions: [fluxLanguageSupport()] });
  const ind = indentAt(open, open.doc.length);
  assert.ok(ind !== null && ind >= 2, `indentation après '{' attendue ≥ 2, obtenu ${ind}`);

  const close = EditorState.create({ doc: 'group {\n}', extensions: [fluxLanguageSupport()] });
  const atClose = close.doc.lineAt(close.doc.length).from;  // la ligne du '}'
  assert.equal(indentAt(close, atClose), 0);
});

test('M1 indentation — les args d’appel multi-lignes s’indentent (R-B #4)', () => {
  // f(\n  1  → la ligne du 1 s'indente d'une unité, comme une parenthèse nue
  for (const doc of ['x = foo(\n', 'y = bar[\n']) {
    const st = EditorState.create({ doc, extensions: [fluxLanguageSupport()] });
    assert.ok((indentAt(st, st.doc.length) ?? 0) >= 2, `indent attendu ≥2 pour ${JSON.stringify(doc)}`);
  }
  // la ligne de fermeture ré-aligne à 0
  const closed = EditorState.create({ doc: 'x = foo(\n)', extensions: [fluxLanguageSupport()] });
  assert.equal(indentAt(closed, closed.doc.lineAt(closed.doc.length).from), 0);
});

// NOTE headless : `foldable()`/`syntaxTree(state)` lisent le parse INITIAL de l'état, qui
// est PARTIEL sans vue (viewport vide — prouvé : len 6 sur un doc de 24). On teste donc la
// FONCTION de pliage (foldNodeProp) sur l'arbre complet ; l'intégration service+gutter est
// couverte par le e2e (vraie vue, parse piloté par le ViewPlugin du langage).
function foldOf(doc, nodeName) {
  const st = EditorState.create({ doc, extensions: [fluxLanguageSupport()] });
  const tree = fluxLanguage.parser.parse(doc);
  let found = null;
  tree.iterate({ enter(n) {
    if (n.name !== nodeName || found) return;
    const f = n.type.prop(foldNodeProp);
    if (f) found = f(n.node, st);
  } });
  return found;
}

test('M1 pliage — un Block multi-lignes plie sur son intérieur', () => {
  const doc = 'group {\n  dot\n  circle\n}';
  const r = foldOf(doc, 'Block');
  assert.ok(r, 'plage de pliage attendue sur le Block');
  assert.equal(doc.slice(0, r.from), 'group {');
  assert.equal(doc.slice(r.to), '}');
});

test('M1 pliage — MatchExpr plie sur son corps (le `{` est APRÈS le scrutiné)', () => {
  const doc = 'm = match close > open {\n  na -> 0\n  _ -> 1\n}';
  const r = foldOf(doc, 'MatchExpr');
  assert.ok(r, 'plage de pliage attendue sur le MatchExpr');
  assert.equal(doc.slice(0, r.from), 'm = match close > open {');
  assert.equal(doc.slice(r.to), '}');
});

test('M1 pliage — un bloc NON fermé plie jusqu’à la fin du nœud (arbre partiel)', () => {
  const doc = 'group {\n  dot\n  circle';
  const r = foldOf(doc, 'Block');
  assert.ok(r, 'plage de pliage attendue sur le Block non fermé');
  assert.equal(doc.slice(0, r.from), 'group {');
  assert.equal(r.to, doc.length);
});
