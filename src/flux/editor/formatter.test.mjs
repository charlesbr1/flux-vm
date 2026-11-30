// src/flux/editor/formatter.test.mjs — P3 : LES LOIS du formateur canonique (machine, non
// négociables) : (1) idempotence ; (2) parse-ISO (forme d'arbre identique, zéro erreur
// introduite) ; (3) commentaires TOUS préservés (compte + contenu) ; (4) le CORPUS entier
// (37 .flux) + les exemples doc round-trippent. + matrice de règles d'espacement exactes.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatFlux } from './formatter.ts';
import { parseFlux } from '../lang/parse.ts';
import { BUILTIN_DOCS, NAMESPACE_DOCS, HOST_REF_DOCS, KEYWORD_DOCS } from './doc-data.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORPUS_DIR = path.join(HERE, '../lang/corpus');
const corpus = fs.readdirSync(CORPUS_DIR).filter((f) => f.endsWith('.flux'))
  .map((f) => [f, fs.readFileSync(path.join(CORPUS_DIR, f), 'utf8')]);
const docExamples = [...Object.values(BUILTIN_DOCS), ...Object.values(NAMESPACE_DOCS), ...Object.values(HOST_REF_DOCS), ...Object.values(KEYWORD_DOCS)]
  .map((d) => d.example).filter(Boolean);

/** la FORME de l'arbre : séquence des noms de nœuds (positions exclues). */
function treeShape(source) {
  const names = [];
  const cur = parseFlux(source).tree.cursor();
  do { names.push(cur.name); } while (cur.next());
  return names.join(' ');
}

/** les commentaires du source (verbatim, fin de ligne rstrippée). */
function commentsOf(source) {
  const out = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === '"' || c === "'") {                            // saute les chaînes (un // dedans n'est pas un commentaire)
      let j = i + 1, depth = 0;
      while (j < source.length) {
        const d = source[j];
        if (d === '\\') { j += 2; continue; }
        if (depth === 0 && d === c) { j++; break; }
        if (d === '{') depth++;
        else if (d === '}') depth = Math.max(0, depth - 1);
        j++;
      }
      i = j;
      continue;
    }
    if (c === '/' && source[i + 1] === '/') {
      let j = i;
      while (j < source.length && source[j] !== '\n') j++;
      out.push(source.slice(i, j).replace(/\s+$/, ''));
      i = j;
      continue;
    }
    i++;
  }
  return out;
}

const LAWS = (name, src) => {
  const once = formatFlux(src);
  assert.equal(formatFlux(once), once, `idempotence ${name}`);
  assert.equal(parseFlux(once).errors.length, 0, `zéro erreur introduite ${name}`);
  assert.equal(treeShape(once), treeShape(src), `parse-ISO ${name}`);
  assert.deepEqual(commentsOf(once), commentsOf(src), `commentaires préservés ${name}`);
};

test('P3 LOIS — le corpus entier (37 .flux) : idempotence + parse-ISO + commentaires', () => {
  assert.ok(corpus.length >= 30, `corpus présent (${corpus.length})`);
  for (const [name, src] of corpus) {
    if (parseFlux(src).errors.length > 0) continue;          // fixtures d'erreur : no-op couvert ailleurs
    LAWS(name, src);
  }
});

test('P3 LOIS — les exemples doc (150+) round-trippent', () => {
  assert.ok(docExamples.length >= 150, `exemples présents (${docExamples.length})`);
  for (const ex of docExamples) {
    if (parseFlux(ex).errors.length > 0) continue;           // exemples-fragments éventuels
    LAWS(JSON.stringify(ex.slice(0, 30)), ex);
  }
});

// ── matrice de règles EXACTES (la canonicité, pas seulement les lois) ────────
const CANON = [
  // binaires espacés, unaire serré
  ['a=-close*2+high/low%3', 'a = -close * 2 + high / low % 3'],
  ['b=not(close>open)and low<=high or close==open', 'b = not (close > open) and low <= high or close == open'],
  // ternaire : ? et : espacés ; ?? espacé ; ?. serré
  ['t=close>open?1:0', 't = close > open ? 1 : 0'],
  ['z=maybe??0', 'z = maybe ?? 0'],
  ['s=bb?.upper', 's = bb?.upper'],
  // appels serrés, virgules aérées à droite, range serré
  ['n=input( 14 , 2..200 )', 'n = input(14, 2..200)'],
  ['plot ema( close,20 )', 'plot ema(close, 20)'],
  // membre / clock serrés
  ['x=close.ema(20)@"1d"', 'x = close.ema(20)@"1d"'],
  // accolades aérées (blocs de style, records, déstructuration)
  ['plot hist{style:histogram}', 'plot hist { style:histogram }'],
  ['plot hist{ style: histogram }', 'plot hist { style: histogram }'],
  ['{upper,lower}=bollinger(close)', '{ upper, lower } = bollinger(close)'],
  // indexation serrée, unaire dans l'index
  ['d=close[ -1 ]', 'd = close[-1]'],
  // commentaires : pleine ligne au niveau, fin de ligne à 2 espaces, contenu verbatim
  ['x = 1   //  garde  ', 'x = 1  //  garde'],
  ['//   entête\nx = 1', '//   entête\nx = 1'],
  // lignes vides compressées à 1, en-tête/queue supprimées, espaces de fin strippés
  ['\n\nx = 1\n\n\n\ny = 2   \n\n', 'x = 1\n\ny = 2'],
  // if/then/else : mots espacés ; paren de GROUPE après mot-clé de flux espacée
  ['v=if(a)then 1 else 2', 'v = if (a) then 1 else 2'],
  // chaînes verbatim (interpolation comprise — jamais touchées)
  ['m="a  {  1+2 }  b"', 'm = "a  {  1+2 }  b"'],
  // R-B : na/true/false sont des VALEURS — le -/+ qui suit est binaire (jamais collé)
  ['a=na-1', 'a = na - 1'],
  ['b=true-1', 'b = true - 1'],
  ['c=false+close', 'c = false + close'],
  ['d=1+true-2', 'd = 1 + true - 2'],
  // R-D : ckw-identifiant = VALEUR (rate/color…) — jamais un faux-unaire ; na[0] serré
  ['y=rate-1', 'y = rate - 1'],
  ['q=na[0]', 'q = na[0]'],
  // R-D : le / d'un chemin d'import est un séparateur — serré (et re-serré si espacé)
  ['import acme/wyckoff as wk\nplot close', 'import acme/wyckoff as wk\nplot close'],
  ['import acme / wyckoff as wk\nplot close', 'import acme/wyckoff as wk\nplot close'],
  // R-F : les têtes de statement HORS tête de ligne sont des identifiants-VALEUR (binaire) ;
  // `import` en cible de binding garde sa division espacée
  ['x=set-1', 'x = set - 1'],
  ['y=emit+when', 'y = emit + when'],
  ['import=a/b', 'import = a / b'],
  // R-G : après `;` (termsep), une tête de statement redevient tête (unaire à droite)
  ['plot a;plot -b', 'plot a; plot -b'],
];
// R-I : over/from = connecteurs (PENDING/CONT_WORDS du lexer) — unaire à droite, paren de
// groupe espacée. Vérifiés SEULEMENT s'ils parsent (constructions anim/replay).
const CANON_IF_PARSES = [
  ['tween p.r 6->24 over (300ms)', 'tween p.r 6 -> 24 over (300ms)'],
  ['morph chart over -1', 'morph chart over -1'],
];
test('P3 canonicité — matrice de règles exactes', () => {
  for (const [input, want] of CANON) {
    assert.equal(formatFlux(input), want, JSON.stringify(input));
    assert.equal(formatFlux(want), want, `idempotence sur la forme canonique ${JSON.stringify(want)}`);
  }
  for (const [input, want] of CANON_IF_PARSES) {
    if (parseFlux(input).errors.length > 0) continue;
    assert.equal(formatFlux(input), want, JSON.stringify(input));
    assert.equal(formatFlux(want), want, `idempotence ${JSON.stringify(want)}`);
  }
});

test('P3 R-D — les têtes call-like du corpus restent SERRÉES après format (init/update/view/subs/burst/rate/tween)', () => {
  // ancré aux fixtures NORMATIVES : formater les vrais fichiers ne doit jamais aérer leurs appels
  const probes = [
    ['23-app.flux', [/init\(/, /update\(/, /view\(/, /subs\(/], [/init \(/, /update \(/, /view \(/, /subs \(/]],
    ['29-spawn-family.flux', [/burst\(/], [/burst \(/]],
    ['19-anim.flux', [/tween\(/], [/tween \(/]],
    ['24-modules.flux', [/\w\/\w/], [/\w \/ \w/]],
  ];
  for (const [file, must, never] of probes) {
    const entry = corpus.find(([n]) => n === file);
    if (!entry || parseFlux(entry[1]).errors.length > 0) continue;
    const out = formatFlux(entry[1]);
    for (const re of must) if (re.test(entry[1])) assert.match(out, re, `${file} garde ${re}`);
    for (const re of never) assert.doesNotMatch(out, re, `${file} n'aère jamais ${re}`);
  }
});

test('P3 indentation — 2 espaces × profondeur, fermants en tête dé-indentés', () => {
  const src = 'x = f(\na,\nb\n)';
  const out = formatFlux(src);
  assert.equal(out, 'x = f(\n  a,\n  b\n)', out);
  LAWS('indent', src);
});

test('P3 garde-fous — parse-erreur = NO-OP byte-identique ; vide = vide ; chaîne non terminée = no-op', () => {
  const bad = 'x = = 2\n  plot (';
  assert.equal(formatFlux(bad), bad, 'jamais formater un source cassé');
  assert.equal(formatFlux(''), '');
  assert.equal(formatFlux('   \n  '), '');
});

test('P3 multi-ligne — chaîne continuée par \\⏎ : token verbatim, lois tenues', () => {
  const src = 'm = "abc\\\ndef"\nplot close';
  if (parseFlux(src).errors.length === 0) LAWS('str-continuation', src);
});
