// src/flux/lang/comprehension.test.mjs — tranche S2 de DESIGN-flux-syntax-refinements.md :
// candidat A, les accolades de compréhension `for c in xs { … }`.
//
// Une seule idée, trois lois :
//   L1 « la flèche EST le cas à un enfant » — `for c in xs -> e` et `for c in xs { e }`
//      abaissent le MÊME AST. Rien en aval ne distingue les deux formes, donc rien en aval
//      n'a deux chemins ; l'additivité stricte de la flèche est vérifiée par construction.
//   L2 « les enfants sont spliced dans l'ordre du BLOC, par itération » — c'est le point des
//      accolades : n éléments × k enfants, les k enfants d'un élément restant groupés.
//   L3 « un seul enfant CANVAS suffit à exiger la borne » — la branche vue/canvas se décide
//      désormais sur une LISTE ; le budget de scène et l'inférence posent la même question et
//      partagent le prédicat (isCanvasChild).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux, treeToString } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { sceneBudget } from './canvas.ts';
import { formatFlux } from '../editor/formatter.ts';

const errs = (src) => parseFlux(src).errors.length;
const ast = (src) => {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse errors in ${JSON.stringify(src)}`);
  return lowerProgram(src, tree);
};
const shape = (src) => JSON.stringify(ast(src), (k, v) => (k === 'from' || k === 'to' ? undefined : v));
const errCodes = (src) => inferProgram(ast(src)).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
const dump = (src) => treeToString(src, parseFlux(src).tree);
/** le `for` d'une scène top-level `s = scene { for … }`. */
const forOf = (src) => {
  const scene = ast(src).stmts[0].value;
  assert.equal(scene.kind, 'Scene', 'la fixture doit être une scène-valeur');
  const c = scene.children[0];
  assert.equal(c.tag, 'for', 'le 1er enfant de la scène doit être le for');
  return c.stmt;
};

// ── L1 — une seule forme, et la retirée porte son remède ────────────────────

test('A/L1 — le corps `{ e }` est la SEULE forme ; un enfant unique reste un enfant unique', () => {
  const brace = 's = scene { for c in window(close, 3) { dot { at: (bar.i, c) } } }';
  assert.equal(errs(brace), 0);
  assert.equal(forOf(brace).children.length, 1);
  // et le `{` de l'enfant reste SON bloc de style — le corps ne le lui vole pas
  const styled = 'for c in window(close, 3) { dot { at: (bar.i, c), r: 3 } }';
  assert.equal(errs(styled), 0);
  assert.equal(ast(styled).stmts[0].children.length, 1, 'un seul enfant, avec son style');
  assert.equal(ast(styled).stmts[0].children[0].prim.style.length, 2, '… et ses deux props');
});

test('A/Q1 — la forme FLÉCHÉE est RETIRÉE, et le refus porte le remède', () => {
  // ruling owner 2026-07-25 : deux écritures pour un même terme ne valaient pas leur ambiguïté
  // de lecture. Le mur doit être un PANNEAU (diagnostics guidés) — pas un cul-de-sac.
  for (const src of [
    'for c in window(close, 3) -> dot { at: (bar.i, c) }',
    's = scene { for c in window(close, 3) -> dot { at: (bar.i, c) } }',
    'panel(slot: side) { col { for s in slots -> renderSlot(s) } }',
  ]) {
    const { errors } = parseFlux(src);
    assert.ok(errors.length > 0, `la flèche doit être refusée : ${JSON.stringify(src)}`);
    assert.match(errors[0].reason ?? '', /compréhension FLÉCHÉE est retirée/, 'refus NOMMÉ');
    assert.match(errors[0].reason ?? '', /entre accolades/, '… avec le remède');
  }
  // le message CITE la collection de l'auteur (le remède est copiable tel quel)
  assert.match(parseFlux('for c in window(close, 3) -> dot { at: (bar.i, c) }').errors[0].reason,
    /for … in window\(close, 3\) \{ <enfant> \}/);
  // et la flèche des AUTRES lectures reste intacte : lambda, paire de tween, bras de match
  assert.equal(errs('plot map([1, 2, 3], x -> x + 1)[0]'), 0, 'lambda');
  assert.equal(errs('variant T { A | B }\nplot match T.A { A -> 1\nB -> 2 }'), 0, 'bras de match');
  assert.equal(errs('s = scene { dot { at: (bar.i, close), r: 6->24 } }'), 0, 'paire de tween');
  assert.equal(errs('on click -> pulse'), 0, 'événement → action');
});

// ── L2 — splice dans l'ordre du bloc ────────────────────────────────────────

test('A/L2 — enfants MULTIPLES, dans l’ordre du bloc, quel que soit le séparateur', () => {
  const names = (src) => forOf(src).children.map((c) =>
    c.tag === 'prim' ? `${c.prim.prim}:${c.prim.content?.value ?? ''}` : c.tag);
  const nl = 's = scene { for c in window(close, 3) {\ndot { at: (bar.i, c) }\ntext "b" { at: (bar.i, c) }\ncircle { at: (bar.i, c) }\n} }';
  assert.deepEqual(names(nl), ['dot:', 'text:b', 'circle:'], 'ordre du bloc, retour à la ligne');
  const semi = 's = scene { for c in window(close, 3) { dot { at: (bar.i, c) }; text "b" { at: (bar.i, c) }; circle { at: (bar.i, c) } } }';
  assert.deepEqual(names(semi), ['dot:', 'text:b', 'circle:'], 'ordre du bloc, `;`');
  const comma = 's = scene { for c in window(close, 3) { dot { at: (bar.i, c) }, text "b" { at: (bar.i, c) } } }';
  assert.deepEqual(names(comma), ['dot:', 'text:b'], 'ordre du bloc, `,`');
  // un bloc VIDE est légal et ne produit AUCUN enfant (comme `col { }`)
  assert.deepEqual(forOf('s = scene { for c in window(close, 3) { } }').children, []);
});

test('A/L2 — le budget de scène compte n × k (le splice multiplie VRAIMENT)', () => {
  // l'oracle du budget : `vecLenOf` rend le cardinal const d'une collection bornée.
  const o = { cvOf: () => undefined, vecLenOf: () => 3 };
  const budget = (src) => sceneBudget(ast(src).stmts, o);
  const one = budget('for c in window(close, 3) { dot { at: (bar.i, c) } }');
  const two = budget('for c in window(close, 3) { dot { at: (bar.i, c) }\ncircle { at: (bar.i, c) } }');
  assert.equal(one.instances, 3, '1 enfant × 3 éléments');
  assert.equal(two.instances, 6, '2 enfants × 3 éléments — chaque enfant porte le multiplicateur');
  assert.equal(two.ops, one.ops + 1, 'une op de plus : la 2e feuille');
  assert.equal(budget('for c in window(close, 3) { dot { at: (bar.i, c) } }').instances, one.instances,
    'un enfant unique compte une fois par élément');
});

test('A — imbrication, when-child, et niveau STATEMENT (le `for` reste un enfant/statement)', () => {
  const nested = 's = scene { for c in window(close, 3) { for d in window(open, 2) { dot { at: (bar.i, c) } } } }';
  assert.equal(errs(nested), 0, 'for dans for');
  assert.equal(forOf(nested).children[0].tag, 'for', 'l’enfant est bien le for interne');
  const when = 's = scene { for c in window(close, 3) { when c > 0: dot { at: (bar.i, c) } } }';
  assert.equal(forOf(when).children[0].tag, 'when');
  assert.equal(errs('for c in window(close, 3) { dot { at: (bar.i, c) } }'), 0, 'au niveau statement');
  assert.equal(errs('panel(slot: side) { for s in slots { renderSlot(s) } }'), 0, 'comme enfant de vue');
});

// ── désambiguïsation : le `{` du corps ne peut pas être lu comme la collection ─

test('A — le `{` du CORPS est déterministe : une accolade ne CONTINUE jamais une expression', () => {
  // la collection peut elle-même être brace-led (RecordLit) : le 1er `{` est l'expression
  // (primaire de DÉBUT), le 2nd le corps. Aucune ambiguïté — la grammaire régénère 0-conflit.
  const rec = 's = scene { for c in {a: 1} { dot { at: (bar.i, c) } } }';
  assert.equal(errs(rec), 0);
  const d = dump(rec);
  assert.ok(d.includes('RecordLit'), 'la collection RESTE un RecordLit');
  assert.equal(forOf(rec).children.length, 1, '… et le 2nd `{` est le corps');
  assert.equal(forOf(rec).coll.kind, 'Record');
  // collection en APPEL, en MEMBRE, en parenthèses : le `{` suivant reste le corps
  for (const src of [
    's = scene { for c in f(x) { dot { at: (bar.i, c) } } }',
    's = scene { for c in xs.ys { dot { at: (bar.i, c) } } }',
    's = scene { for c in (window(close, 3)) { dot { at: (bar.i, c) } } }',
  ]) assert.equal(errs(src), 0, src);
  // la contrepartie, PINNÉE : avec une seule accolade, c'est la COLLECTION qui la prend —
  // `for c in { dot }` n'a donc plus de corps et se fait rejeter. Le corps reste obligatoire,
  // exactement comme la flèche l'était (aucune forme muette n'apparaît).
  assert.ok(errs('s = scene { for c in { dot } }') > 0, 'une accolade unique = la collection, pas le corps');
  assert.ok(errs('s = scene { for c in xs }') > 0, 'sans corps : rejeté (comme avant)');
  assert.ok(errs('s = scene { for c in xs -> }') > 0, 'flèche sans enfant : rejeté (comme avant)');
});

test('A — le lowering de scène reste TOTAL (le refus nommé de la tranche v1)', () => {
  // `for`-canvas est hors tranche v1 côté draw : le refus doit être le MÊME pour les deux
  // formes — un abaissement qui jetterait (ou qui laisserait passer) serait la vraie faute.
  const unsup = (src) => {
    const prog = ast(src);
    const res = lowerToDag(prog, inferProgram(prog));
    return res.unsupported.map((u) => u.what);
  };
  const brace = unsup('for c in window(close, 3) { dot { at: (bar.i, c) } }\nplot close');
  const multi = unsup('for c in window(close, 3) { dot { at: (bar.i, c) }\ncircle { at: (bar.i, c) } }\nplot close');
  assert.deepEqual(multi, brace, 'même refus, mot pour mot, quel que soit le nombre d’enfants');
  assert.match(brace[0] ?? '', /for-canvas/, 'et c’est bien le refus nommé de la tranche v1');
});

// ── L3 — la branche canvas se décide sur la LISTE ───────────────────────────

test('A/L3 — un SEUL enfant canvas dans le bloc suffit à exiger une collection bornée', () => {
  const bounded = 's = scene { for c in window(close, 3) { dot { at: (bar.i, c) } } }';
  assert.deepEqual(errCodes(bounded), [], 'collection bornée : rien à dire');
  const unbounded = 's = scene { for c in close { dot { at: (bar.i, c) } } }';
  assert.deepEqual(errCodes(unbounded), ['ErrSceneBudget'], 'collection non bornée + primitive');
  // le cas que la LISTE introduit : la primitive n'est pas le PREMIER enfant
  const late = 's = scene { for c in close { renderSlot(c)\ndot { at: (bar.i, c) } } }';
  assert.ok(errCodes(late).includes('ErrSceneBudget'),
    'la primitive en 2e position exige la borne autant qu’en 1re (le `.some` de la liste)');
  // aucun enfant canvas ⇒ branche VUE, permissive (plan APP post-v1)
  assert.deepEqual(errCodes('panel(slot: side) { for c in close { renderSlot(c) } }').filter((c) => c === 'ErrSceneBudget'), [],
    'des enfants de VUE ne réclament pas de borne');
});

// ── miroirs éditeur ─────────────────────────────────────────────────────────

test('A — formateur : la forme à accolades est un point fixe, et le parse est préservé', () => {
  const stable = (src) => {
    const once = formatFlux(src);
    assert.equal(formatFlux(once), once, `NON idempotent : ${JSON.stringify(src)}`);
    assert.equal(errs(once), 0, `le formatage a cassé le parse : ${JSON.stringify(once)}`);
    assert.equal(shape(once), shape(src), `le formatage a changé l’AST : ${JSON.stringify(once)}`);
    return once;
  };
  stable('for c in window(close, 3) { dot { at: (bar.i, c) } }');
  stable('for c in window(close, 3) {\n  dot { at: (bar.i, c) }\n  circle { at: (bar.i, c) }\n}');
});

// ── [R24-F5/F6] le panneau du mur Q1 ne se cloue qu'à SA porte ──────────────
import { parseFlux as pfR24 } from './parse.ts';
import { readFileSync as rfR24 } from 'node:fs';

test('[R24-F5] diagnoseForArrow : zéro faux positif (lambda-collection, chaîne, commentaire), le vrai mur intact', () => {
  const panels = (src) => pfR24(src).errors.filter((e) => e.reason !== undefined).length;
  // faux positifs mesurés R24 — plus aucun panneau
  assert.equal(panels('for p in map(window(close, 5), (q) -> q * 2.0) { dot { at: (bar.i, p) @@@ } }'), 0, 'B2 : la flèche d\'une LAMBDA dans la collection n\'est pas la flèche de compréhension');
  assert.equal(panels('// for z in coll -> child\nplot close\nfor p in window(close, 5) { dot { at: (bar.i, p) @@@ } }'), 0, 'E1 : une flèche COMMENTÉE deux lignes plus haut n\'étiquette pas une erreur sans rapport');
  assert.equal(panels('line { at: (bar.i - 5, low) -> (bar.i, high), width: 1 }\nfor p in window(close, 5) { dot { at: (bar.i, p) @@@ } }'), 0, 'flèche de SEGMENT sur une autre ligne : pas de panneau');
  // le panneau reste sur SA ligne : une flèche retirée ligne 1 n'étiquette pas une
  // erreur SANS RAPPORT ligne 3 (borne de ligne — isolé du filtre commentaire/chaîne)
  const twoLines = 'for a in window(close, 3) -> dot { at: (bar.i, a) }\nplot close\nfor p in window(close, 5) { dot { at: (bar.i, p) @@@ } }';
  const line3At = twoLines.indexOf('@@@');
  const strayPanels = pfR24(twoLines).errors.filter((e) => e.reason !== undefined && e.from >= twoLines.lastIndexOf('\n', line3At));
  assert.equal(strayPanels.length, 0, 'aucun panneau sur l\'erreur de la ligne 3 (le mur de la ligne 1 garde le sien)');
  // le VRAI mur porte toujours son panneau, avec un remède qui parse
  const errs = pfR24('for x in window(close, 5) -> dot { at: (bar.i, x) }').errors.filter((e) => e.reason);
  assert.ok(errs.length > 0, 'la forme fléchée retirée est bien étiquetée');
  assert.match(errs[0].reason, /for … in window\(close, 5\) \{ <enfant> \}/, 'le remède imprime la collection COMPLÈTE (parse-able)');
});

test('[R24-F6] la doc de l\'éditeur n\'enseigne plus la forme fléchée retirée (grep-garde des 4 tables)', () => {
  const src = rfR24(new URL('../editor/doc-data.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /for\s+\w+\s+in\s+[^'"\n]*->/, 'aucune entrée doc ne montre « for … in … -> »');
});
