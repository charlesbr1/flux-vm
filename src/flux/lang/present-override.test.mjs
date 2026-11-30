// src/flux/lang/present-override.test.mjs — P2 #14a : le bloc plot/fill/mark → PresentOverride.
// La source UNIQUE de parsing/validation des overrides (§3.2.6 règle 6), lue par l'inférence
// (émission) ET l'abaissement (dag). Extraction structurelle pure, jamais de throw.
import test from 'node:test';
import assert from 'node:assert/strict';

import { collectPresentOverrides, findColorChannel, OVERRIDE_PROP_NAMES } from './present-override.ts';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';

/** parse un statement `plot`/`fill`/`mark` et rend son bloc de style (BlockItem[]). */
function styleOf(src) {
  const parsed = parseFlux(src);
  assert.equal(parsed.errors.length, 0, 'syntaxe: ' + JSON.stringify(parsed.errors));
  const prog = lowerProgram(src, parsed.tree);
  const s = prog.stmts.find((s) => s.kind === 'Plot' || s.kind === 'Fill' || s.kind === 'Mark');
  return s.style ?? [];
}
const collect = (src) => collectPresentOverrides(styleOf(src));
const codes = (r) => r.issues.map((i) => i.code);

test('overrides valides : placement, échelle, cosmétiques, guides — 0 issue', () => {
  const { present, issues } = collect('plot rsi(close, 14) { pane; scale: own; style: histogram; title: "Force"; precision: 1; width: 3; offset: 2; guides: [30, 70] }');
  assert.deepEqual(issues, []);
  assert.deepEqual(present, {
    placement: 'pane', scale: 'own', glyph: 'histogram', title: 'Force',
    precision: 1, width: 3, offset: 2, guides: [30, 70],
  });
});

test('placement nu overlay / pane ; guides négatifs (Neg littéral)', () => {
  assert.deepEqual(collect('plot ema(close, 20) { overlay }').present, { placement: 'overlay' });
  assert.deepEqual(collect('plot macd(close) { guides: [-30, 0, 30] }').present.guides, [-30, 0, 30]);
});

test('scale : own | shared uniquement', () => {
  assert.equal(collect('plot ema(close, 20) { scale: shared }').present.scale, 'shared');
  assert.deepEqual(codes(collect('plot ema(close, 20) { scale: middle }')), ['ErrPresent']);
  assert.deepEqual(codes(collect('plot ema(close, 20) { scale: 3 }')), ['ErrPresent']);
});

test('style : enum host-allowlisté clos (line inclus, défaut)', () => {
  for (const g of ['line', 'histogram', 'columns', 'stepline', 'area', 'circles', 'cross']) {
    assert.equal(collect(`plot ema(close, 20) { style: ${g} }`).present.glyph, g, g);
  }
  assert.deepEqual(codes(collect('plot ema(close, 20) { style: candles }')), ['ErrPresent'], 'glyphe hors enum');
  assert.deepEqual(codes(collect('plot ema(close, 20) { style: "area" }')), ['ErrPresent'], 'string ≠ ident glyphe');
});

test('offset SIGNÉ #8 (entier, ±MAX_OFFSET_BARS — un offset d’affichage n’est JAMAIS non-causal) ; precision/width restent ≥ 0', () => {
  assert.equal(collect('plot ema(close, 20) { offset: 0 }').present.offset, 0);
  assert.equal(collect('plot ema(close, 20) { offset: -26 }').present.offset, -26, 'vers le passé (chikou)');
  assert.equal(collect('plot ema(close, 20) { offset: 500 }').present.offset, 500);
  assert.equal(collect('plot ema(close, 20) { offset: -500 }').present.offset, -500);
  assert.deepEqual(codes(collect('plot ema(close, 20) { offset: 501 }')), ['ErrPresent'], '> +MAX');
  assert.deepEqual(codes(collect('plot ema(close, 20) { offset: -501 }')), ['ErrPresent'], '< −MAX');
  assert.deepEqual(codes(collect('plot ema(close, 20) { offset: 2.5 }')), ['ErrPresent'], 'fractionnaire');
  assert.deepEqual(codes(collect('plot ema(close, 20) { precision: -2 }')), ['ErrPresent'], 'precision reste ≥ 0');
  assert.deepEqual(codes(collect('plot ema(close, 20) { width: -1 }')), ['ErrPresent'], 'width reste ≥ 0');
  assert.deepEqual(codes(collect('plot ema(close, 20) { width: "x" }')), ['ErrPresent'], 'non-littéral');
  assert.deepEqual(codes(collect('plot ema(close, 20) { precision: close }')), ['ErrPresent'], 'expression ≠ lit');
});

test('title = chaîne littérale', () => {
  assert.equal(collect('plot ema(close, 20) { title: "Ma moyenne" }').present.title, 'Ma moyenne');
  assert.deepEqual(codes(collect('plot ema(close, 20) { title: 42 }')), ['ErrPresent']);
});

test('title : les méta-caractères de BALISAGE restent LÉGAUX ici (la sûreté du balisage est au PUITS)', () => {
  // Le CONTENU hostile (contrôles non-blancs, bidi, surrogates) est rejeté à la RACINE — infer
  // `astScan`, garde UNIQUE de TOUT littéral String du langage (cf. infer.test.mjs).
  // La dédoubler ici émettrait deux diagnostics pour une seule faute. Ce module valide la FORME.
  // Ce qui se verrouille ICI, c'est le CONTRAIRE : `RSI < 30` est un titre parfaitement légitime
  // et rejeter `<`/`&` casserait l'usage réel — l'échappement du balisage appartient au PUITS
  // (escapeHtml dans indicators-host), jamais à la grammaire.
  assert.deepEqual(collect('plot ema(close, 20) { title: "RSI < 30 & plus" }').issues, [], '< et & restent LÉGAUX');
  assert.equal(collect('plot ema(close, 20) { title: "RSI < 30 & plus" }').present.title, 'RSI < 30 & plus', 'et voyagent VERBATIM');
  assert.equal(collect('plot ema(close, 20) { title: "Moyenne · 移動平均" }').present.title, 'Moyenne · 移動平均', 'accents et CJK intacts');
});

test('guides = liste de niveaux littéraux', () => {
  assert.deepEqual(codes(collect('plot ema(close, 20) { guides: 30 }')), ['ErrPresent'], 'pas une liste');
  assert.deepEqual(codes(collect('plot ema(close, 20) { guides: [30, close] }')), ['ErrPresent'], 'membre non-littéral');
});

test('placement nu refuse une valeur ; overlay+pane = conflit', () => {
  assert.deepEqual(codes(collect('plot ema(close, 20) { overlay: 3 }')), ['ErrPresent'], 'placement nu');
  assert.deepEqual(codes(collect('plot ema(close, 20) { overlay; pane }')), ['ErrPresent'], 'mutuellement exclusifs');
  assert.equal(collect('plot ema(close, 20) { overlay; pane }').present.placement, 'pane', 'dernier gagne malgré le conflit');
});

test('props host inconnues (size…) et statements = IGNORÉS (surface fermée + cosmétiques host)', () => {
  const r = collect('mark close cross_up open "x" { size: 8 }');
  assert.deepEqual(r.issues, [], 'size inconnu ne produit aucun diagnostic');
  assert.deepEqual(r.present, {}, 'size n’entre pas dans les overrides');
  assert.ok(!OVERRIDE_PROP_NAMES.has('size'));
  assert.ok(!OVERRIDE_PROP_NAMES.has('color'), 'color = #14b, non reconnu ici');
});

test('bloc vide / absent = override vide', () => {
  assert.deepEqual(collect('fill open .. close { }'), { present: {}, issues: [] });
  assert.deepEqual(collectPresentOverrides([]), { present: {}, issues: [] });
});

// ── MATRICE prop×valeur (complément) — pour CHAQUE prop de OVERRIDE_PROP_NAMES, la forme
// « valeur absente » : overlay/pane l'EXIGENT (placement nu), les 6 autres la REFUSENT. ──

test('valeur ABSENTE : invalide pour scale/style/title/guides — SEULS overlay/pane exigent l’absence (matrice « no value »)', () => {
  assert.deepEqual(codes(collect('plot ema(close, 20) { scale }')), ['ErrPresent'], 'scale nu');
  assert.deepEqual(codes(collect('plot ema(close, 20) { style }')), ['ErrPresent'], 'style nu');
  assert.deepEqual(codes(collect('plot ema(close, 20) { title }')), ['ErrPresent'], 'title nu');
  assert.deepEqual(codes(collect('plot ema(close, 20) { guides }')), ['ErrPresent'], 'guides nu');
});

test('pane AVEC valeur = ErrPresent (miroir de overlay) ; pane;overlay confirme le « dernier gagne » dans les deux sens', () => {
  // mutant : un validateur qui accepterait « pane: <valeur> » (oubli du miroir de overlay), ou
  // qui coderait en dur « overlay gagne toujours » au lieu du dernier-écrit, doit être attrapé ici.
  assert.deepEqual(codes(collect('plot ema(close, 20) { pane: 1 }')), ['ErrPresent'], 'placement nu — pane aussi');
  const r = collect('plot ema(close, 20) { pane; overlay }');
  assert.deepEqual(codes(r), ['ErrPresent'], 'conflit détecté');
  assert.equal(r.present.placement, 'overlay', 'dernier gagne — symétrique de overlay;pane⇒pane');
});

test('scale : une STRING "own"/"shared" reste invalide — seul un Ident est reconnu', () => {
  // mutant : une comparaison par valeur textuelle (au lieu d'exiger expr.kind==='Ident') accepterait
  // à tort `scale: "own"`.
  assert.deepEqual(codes(collect('plot ema(close, 20) { scale: "own" }')), ['ErrPresent']);
});

test('title : une expression non-littérale (identifiant) reste invalide — pas seulement le mauvais type de littéral', () => {
  assert.deepEqual(codes(collect('plot ema(close, 20) { title: close }')), ['ErrPresent']);
});

test('guides : liste vide = valide ; membres invalides multiples ⇒ UNE issue par membre (pas de court-circuit) ; liste mixte ne committe RIEN (atomique)', () => {
  assert.deepEqual(collect('plot ema(close, 20) { guides: [] }'), { present: { guides: [] }, issues: [] }, 'liste vide acceptée');
  // mutant : un `break` ajouté à la première erreur ne rapporterait qu'UNE issue au lieu de DEUX.
  assert.deepEqual(codes(collect('plot ema(close, 20) { guides: [close, open] }')), ['ErrPresent', 'ErrPresent'], 'deux membres invalides ⇒ deux issues');
  // mutant : un validateur qui pousserait les membres valides déjà vus dans present.guides même
  // quand un membre plus loin est invalide laisserait fuir un guides:[30,70] partiel.
  const mixed = collect('plot ema(close, 20) { guides: [30, close, 70] }');
  assert.equal(mixed.issues.length, 1, 'un seul membre invalide (close) sur trois');
  assert.equal(mixed.present.guides, undefined, 'aucun commit partiel — guides absent, pas [30,70]');
});

test('offset : frontière EXACTE autour de MAX_OFFSET_BARS=500, des deux côtés du signe', () => {
  // mutant : un off-by-one (`>=` pour `>`, ou bornes asymétriques) déplacerait la limite d’une unité —
  // les trois valeurs CONTIGUËS 499/500/501 (et leur miroir négatif) l’épinglent exactement.
  assert.equal(collect('plot ema(close, 20) { offset: 499 }').present.offset, 499);
  assert.equal(collect('plot ema(close, 20) { offset: 500 }').present.offset, 500);
  assert.deepEqual(codes(collect('plot ema(close, 20) { offset: 501 }')), ['ErrPresent']);
  assert.equal(collect('plot ema(close, 20) { offset: -499 }').present.offset, -499);
  assert.equal(collect('plot ema(close, 20) { offset: -500 }').present.offset, -500);
  assert.deepEqual(codes(collect('plot ema(close, 20) { offset: -501 }')), ['ErrPresent']);
});

test('offset/precision : littéral infini (dépassement d’exposant) ⇒ ErrPresent via la garde isFinite, pas la garde de borne', () => {
  assert.deepEqual(codes(collect('plot ema(close, 20) { offset: 1e400 }')), ['ErrPresent']);
  assert.deepEqual(codes(collect('plot ema(close, 20) { precision: 1e400 }')), ['ErrPresent']);
});

test('precision/width acceptent des valeurs FRACTIONNAIRES — seul offset est contraint à l’entier', () => {
  // mutant : un validateur qui imposerait Number.isInteger() à precision/width (comme offset)
  // rejetterait à tort ces overrides fractionnaires légitimes (ex. épaisseur de trait 2.5px).
  assert.equal(collect('plot ema(close, 20) { precision: 1.5 }').present.precision, 1.5);
  assert.equal(collect('plot ema(close, 20) { width: 2.5 }').present.width, 2.5);
});

// ── LOIS : silence hors-allowlist, statements ignorés, permutation ── (audit : « pas de matrice
// prop×valeur ; lois (permutation/silence hors-allowlist) non posées »)

test('props hors-allowlist : silence pour PLUSIEURS noms distincts (color/size/foo), mêlés à des overrides valides', () => {
  // mutant : un `case 'color':` ajouté par erreur au switch (fallthrough vers un handler existant,
  // ex. partagé avec 'title') ferait fuir une valeur dans `present` ou émettrait un ErrPresent
  // parasite — vérifié empiriquement (mutant appliqué à une copie, non commité). NB : élargir SEUL
  // le Set OVERRIDE_PROP_NAMES sans case assortie reste sans effet ici (switch fermé, pas de
  // `default`) — le Set documente les cases existantes, il ne les gate pas indépendamment ; c'est
  // donc le couple Set+switch qui doit rester synchronisé, pas le Set isolément.
  const r = collect('plot ema(close, 20) { color: red; size: 8; foo: 1; overlay }');
  assert.deepEqual(r.issues, []);
  assert.deepEqual(r.present, { placement: 'overlay' }, 'color/size/foo absents — seul overlay entre');
});

test('statements (assert…) dans le bloc de style sont IGNORÉS — seuls les BlockItem tag=prop sont analysés', () => {
  // mutant : un validateur qui tenterait de lire .prop.name sur un BlockItem tag=stmt (au lieu du
  // `continue` sur tag!=='prop') planterait ou corromprait le résultat au lieu d’ignorer proprement.
  const r = collect('plot ema(close, 20) { assert close > 0; overlay }');
  assert.deepEqual(r, { present: { placement: 'overlay' }, issues: [] });
});

test('LOI de PERMUTATION : props à champs disjoints (hors overlay/pane) — l’ordre du bloc ne change pas le résultat collecté', () => {
  const expected = {
    placement: 'overlay', scale: 'shared', glyph: 'area', title: 'T',
    precision: 2, width: 3, offset: 5, guides: [1, 2],
  };
  const a = collect('plot ema(close, 20) { overlay; scale: shared; style: area; title: "T"; precision: 2; width: 3; offset: 5; guides: [1,2] }');
  const b = collect('plot ema(close, 20) { guides: [1,2]; offset: 5; width: 3; precision: 2; title: "T"; style: area; scale: shared; overlay }');
  const c = collect('plot ema(close, 20) { title: "T"; overlay; width: 3; guides: [1,2]; scale: shared; offset: 5; style: area; precision: 2 }');
  assert.deepEqual(a, { present: expected, issues: [] }, 'ordre A (déclaration)');
  assert.deepEqual(b, { present: expected, issues: [] }, 'ordre B (inverse)');
  assert.deepEqual(c, { present: expected, issues: [] }, 'ordre C (mélangé)');
});

test('findColorChannel : absente⇒null ; PREMIÈRE occurrence gagne (contraste avec le dernier-gagne de placement) ; ignore les stmt', () => {
  // mutant : une implémentation qui ne retourne pas dès la première correspondance (ex. garde la
  // DERNIÈRE au lieu de la première `color:`) inverserait la loi documentée par le module (§14b).
  assert.equal(findColorChannel([]), null);
  assert.equal(findColorChannel(styleOf('plot ema(close, 20) { overlay }')), null, 'aucun canal color');
  const style = styleOf('plot ema(close, 20) { color: red; overlay; color: blue }');
  const ch = findColorChannel(style);
  assert.equal(ch.name, 'color');
  assert.equal(ch.value.expr.name, 'red', 'première occurrence — pas blue');
  // le stmt intercalé ne doit ni faire planter, ni être confondu avec une prop color.
  const withStmt = findColorChannel(styleOf('plot ema(close, 20) { assert close > 0; color: red }'));
  assert.equal(withStmt.value.expr.name, 'red');
  // collectPresentOverrides ignore color dans tous les cas (allowlist fermée, §14b) — les deux
  // fonctions lisent le MÊME bloc sans interférence.
  assert.deepEqual(collectPresentOverrides(style), { present: { placement: 'overlay' }, issues: [] });
});
