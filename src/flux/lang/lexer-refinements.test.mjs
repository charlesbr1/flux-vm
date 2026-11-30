// src/flux/lang/lexer-refinements.test.mjs — tranche S1 de DESIGN-flux-syntax-refinements.md :
// candidat B (séparateurs `1_000_000`) + candidat C (commentaires `/* … */`). UN fichier pour
// les deux : ils partagent le lexer, et C a besoin des mêmes bornes que B (la MATRICE, pas
// l'échantillon — c'est elle qui a montré que le vrai coût de C n'est pas le token).
//
// Trois lois, machine-vérifiées :
//   L1 « un commentaire est du BLANC » — retirer un commentaire ne change PAS l'AST (spans mis
//       à part). C'est la loi FORTE : elle couvre d'un coup les trois miroirs qui lisent du
//       source BRUT entre deux nœuds (kids/gapScan côté AST, l'overlay d'opérateurs côté
//       éditeur) et elle a démasqué deux trous PRÉ-EXISTANTS, atteignables avec `//` seul.
//   L2 « bloc ≡ ligne » — à position égale, `/* c */` et `// c` prennent la MÊME décision de
//       TERM (le newline significatif, §4.1.4). Le bloc n'invente pas une 3e sémantique.
//   L3 « le séparateur est de la PRÉSENTATION » — `_` disparaît sous l'AST : toute la chaîne
//       aval (parseDec, durées, spans, px, %) ne voit jamais un `_`, et 1_000 ≡ 1000 au run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseFlux, treeToString } from './parse.ts';
import { lowerProgram, maskTrivia } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { formatFlux } from '../editor/formatter.ts';

const errs = (src) => parseFlux(src).errors.length;
const ast = (src) => {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse errors in ${JSON.stringify(src)}`);
  return lowerProgram(src, tree);
};
/** l'AST sans les positions — deux sources qui ne diffèrent que par du blanc/commentaire
 * doivent produire CE terme-là à l'identique (les spans, eux, bougent légitimement). */
const shape = (src) => JSON.stringify(ast(src), (k, v) => (k === 'from' || k === 'to' ? undefined : v));
const errCodes = (src) => inferProgram(ast(src)).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
const dump = (src) => treeToString(src, parseFlux(src).tree);
/** valeur du 1er sink à la barre 0 (2 barres muettes : les littéraux n'ont pas besoin de data). */
function runFirst(src) {
  const prog = ast(src);
  const res = lowerToDag(prog, inferProgram(prog));
  assert.notEqual(res.dag, null, `lowering failed for ${src}: ${JSON.stringify(res.diagnostics)}`);
  const z = () => new Float64Array(2);
  return runDag(res.dag, { time: z(), open: z(), high: z(), low: z(), close: z(), volume: z() }).sinks[0].columns[0][0];
}

// ── B — séparateurs numériques : la MATRICE de bornes ───────────────────────

test('B — `_` ACCEPTÉ strictement entre deux chiffres, dans les trois parties du littéral', () => {
  // un SEUL token à chaque fois (le munch ne se coupe pas au `_`) — la propriété que le
  // formateur doit refléter et sans laquelle `1_000` deviendrait `1 _000`.
  for (const [src, tok, text] of [
    ['plot 1_000', 'Number', '1_000'],
    ['plot 1_000_000', 'Number', '1_000_000'],
    ['plot 1_000.5', 'Number', '1_000.5'],
    ['plot 1.0_5', 'Number', '1.0_5'],                       // partie FRACTIONNAIRE
    ['plot 1e1_0', 'Number', '1e1_0'],                       // EXPOSANT (règle positionnelle unique)
    ['plot 1_0e1_0', 'Number', '1_0e1_0'],
  ]) {
    assert.ok(dump(src).includes(`${tok} "${text}"`), `${src} → un seul ${tok} :\n${dump(src)}`);
  }
});

test('B — le munch des SUFFIXES est intact (la famille numérique entière porte le séparateur)', () => {
  for (const [src, tok, text] of [
    ['plot 1_000.5d + 0d', 'Dec', '1_000.5d'],
    ['plot 1_000ms', 'Dur', '1_000ms'],
    ['plot 1_0s', 'Dur', '1_0s'],
    ['plot 1_0px', 'Px', '1_0px'],
    ['plot 1_0%', 'Pct', '1_0%'],
    ['plot 4_0/s', 'Rate', '4_0/s'],
    ['plot 20_0 bars', 'Span', '20_0 bars'],                 // SPAN à espace interne
    ['plot 20_0bars', 'Span', '20_0bars'],
  ]) {
    assert.ok(dump(src).includes(`${tok} "${text}"`), `${src} → ${tok} :\n${dump(src)}`);
  }
  // et la RANGE reste lisible : la règle « chiffres seulement » n'ouvre pas `.` au séparateur
  assert.equal(errs('fill 2_0..1_000 { }'), 0, '2_0..1_000 = NUMBER RANGE NUMBER');
  assert.ok(dump('fill 2_0..1_000 { }').includes('RANGE'), 'le `..` reste un RANGE');
});

test('B — un `_` NON encadré de deux chiffres arrête le munch (aucune forme douteuse ne passe)', () => {
  // le `_` restant ouvre un Ident ⇒ erreur de parse. Aucun de ces textes n'est un littéral.
  for (const src of ['plot 1_', 'plot 1__2', 'plot 1_.5', 'plot 1e_5', 'plot 1_000_', 'plot 1_e5']) {
    assert.ok(errs(src) > 0, `${JSON.stringify(src)} DOIT être rejeté`);
  }
  // `_1` est un IDENT (il l'a toujours été) et `1._5` une projection — deux formes VALIDES
  // qui ne sont simplement pas des nombres : la borne est lexicale, elle ne crée pas d'erreur
  // là où la grammaire en avait déjà une autre. (Comportement PRÉ-EXISTANT, non régressé.)
  assert.ok(dump('x = _1').includes('Ident "_1"'), '_1 = Ident');
  assert.ok(dump('plot 1._5').includes('MemberExpr'), '1._5 = projection, pas un littéral');
  assert.deepEqual(errCodes('plot 1._5'), ['ErrField'], '… rejetée à l’inférence, pas au lexer');
});

test('L3 — le séparateur ne survit PAS à l’AST : `raw` est canonique, la valeur est exacte', () => {
  const lit = (src) => ast(src).stmts[0].exprs[0];
  assert.equal(lit('plot 1_000').value, 1000, 'valeur numérique exacte (Number("1_000") vaudrait NaN)');
  assert.equal(lit('plot 1_000').raw, '1000', 'raw canonique — les ~15 lecteurs aval ne voient jamais un `_`');
  assert.equal(lit('plot 1e1_0').value, 1e10);
  // spans intacts : le diagnostic souligne CE QUE L’AUTEUR A ÉCRIT, séparateurs compris
  const n = lit('plot 1_000');
  assert.equal(n.to - n.from, '1_000'.length, 'le span couvre le littéral SOURCE');
  // la chaîne aval, prouvée par ses propres lecteurs (aucun n’a été touché)
  assert.deepEqual(errCodes('plot 1_000.5d + 0d'), [], 'parseDec lit un Dec à séparateur');
  assert.deepEqual(errCodes('plot 20_0 bars'), [], 'litSpanBars lit un Span à séparateur');
  assert.deepEqual(errCodes('on every(1_000ms) -> set self.opacity = 1'), [], 'litDurMs lit une Dur à séparateur');
  assert.deepEqual(errCodes('plot sma(close, 2_0)'), [], 'une longueur de fenêtre porte le séparateur');
  // …et jusqu’au RUN : 1_000 + 1 = 1001 (interp, bout en bout)
  assert.equal(runFirst('plot 1_000 + 1'), 1001);
  assert.equal(runFirst('plot 1_0%'), 0.1);
});

// ── C — commentaires de bloc ────────────────────────────────────────────────

test('C — le bloc est du BLANC : ouvert/fermé sur la ligne, empilé, vide, multi-ligne', () => {
  for (const src of [
    'x = close /* mid */ + open\nplot x',                    // mi-ligne, la ligne CONTINUE
    '/* header */\nplot close',                              // ligne entière
    'x = close /* a */ /* b */\nplot x',                     // EMPILÉ (les runs se dépouillent)
    'x = close /**/\nplot x',                                // vide
    'x = close\n/* a\nb */\nplot x',                         // multi-ligne ENTRE deux énoncés
    'plot close /* fin */',                                  // en fin de programme
    '/* a */ /* b */ plot close',                            // en tête
  ]) {
    assert.equal(errs(src), 0, `${JSON.stringify(src)} doit parser`);
  }
  // ce que le bloc ne fait PAS : diviser, manger un `///`, ou se lire dans une chaîne
  assert.equal(errs('plot close / open'), 0, 'la division reste une division');
  assert.equal(errs('/// doc\ndef f(x) = x\nplot f(close)'), 0, '/// intact');
  assert.equal(errs('x = "a /* b"\nplot close'), 0, 'un `/*` DANS une chaîne n’ouvre rien');
  assert.ok(dump('x = "a /* b"\nplot close').includes('String "\\"a /* b\\""'), 'la chaîne reste entière');
});

test('C — `*/*` : l’OUVREUR gagne (le lexer scanne de gauche à droite, DEPUIS le code)', () => {
  // `close */* c */` = une MULTIPLICATION suivie d'un commentaire — c'est ce que le vrai
  // lexer produit (prouvé sur une ligne, MulExpr + BlockComment). Le scanner de newline doit
  // lire pareil : sinon il prend le `*/` pour la FERMETURE d'un commentaire multi-ligne,
  // croit la ligne blanche, et COUPE un énoncé valide dont le dernier vrai jeton est le `*`.
  assert.ok(dump('x = close */* c */ open').includes('MulExpr'), 'sur une ligne : multiplication');
  assert.equal(errs('x = close */* c */\nopen'), 0, 'à cheval sur le newline : la ligne reste PENDING');
  assert.equal(shape('x = close */* c */\nopen'), shape('x = close * open'), '… et donne le même AST');
  assert.equal(errs('x = close * /* c */\nopen'), 0, 'la forme espacée, pour contrôle');
});

test('C — les trois refus BRUYANTS (pinnés) : TERM avalé, non-imbriqué, non terminé', () => {
  // (1) un bloc qui enjambe le newline AVALE le TERM ⇒ les énoncés fusionnent ⇒ erreur forte.
  //     C'est la loi « le commentaire n'émet JAMAIS de TERM », pas un accident.
  assert.ok(errs('a = close /*\n*/ plot a') > 0, 'le TERM avalé DOIT crier');
  // (2) v1 NON imbriqué : `/* /* in */ */` ferme au premier `*/`, le reste est du code cassé.
  assert.ok(errs('x = close /* /* in */ */\nplot x') > 0, 'pas d’imbrication en v1');
  // (3) non terminé : le token ne matche pas, le `/` redevient un opérateur ⇒ erreur.
  assert.ok(errs('x = close /* oops\nplot x') > 0, 'un bloc non terminé ne peut pas avaler le fichier');
});

test('L2 — bloc ≡ ligne : à position égale, MÊME décision de TERM (§4.1.4)', () => {
  // les deux moitiés du scanner sont concernées : lineIsPending (arrière) et
  // nextIsContinuator (avant). La paire prouve que le bloc n'invente pas de 3e règle.
  for (const [pos, line, block] of [
    ['commentaire de fin de ligne', 'x = close // c\nplot x', 'x = close /* c */\nplot x'],
    ['ligne de commentaire seule', 'x = close\n// c\nplot x', 'x = close\n/* c */\nplot x'],
    ['après une ligne PENDING', 'x = close +\n// c\nopen', 'x = close +\n/* c */\nopen'],
    // TRAÎNANT sur une ligne PENDING : le seul cas où la moitié ARRIÈRE décide seule — la
    // ligne continue PARCE QUE le `+` reste le dernier caractère significatif. Un scanner
    // aveugle au bloc y verrait une ligne « blanche » (il tombe sur le `*/`) et couperait.
    // (Trou de la matrice trouvé par le harnais de mutation, mutant S1-pending-blind.)
    ['opérateur PENDANT puis commentaire', 'x = close + // c\nopen', 'x = close + /* c */\nopen'],
    ['mot PENDANT puis commentaire', 'x = close and // c\ntrue', 'x = close and /* c */\ntrue'],
    ['dans une parenthèse ouverte', 'y = f(close, // c\nopen)', 'y = f(close, /* c */\nopen)'],
    ['avant un continuateur', 'x = close\n// c\nand true', 'x = close\n/* c */\nand true'],
    ['dans un bloc', 'col {\n// c\nx\n}', 'col {\n/* c */\nx\n}'],
  ]) {
    assert.equal(errs(block), errs(line), `${pos} : le bloc doit décider comme la ligne`);
    if (errs(line) === 0) assert.equal(shape(block), shape(line), `${pos} : même AST`);
  }
  // …y compris quand la décision est « ça casse » : une ligne PENDING que le commentaire
  // n'aboute pas (le blanc rompt la continuation — comportement `//` d'origine, conservé).
  assert.ok(errs('x = close +\n// c\nopen') > 0, 'témoin : `//` seul rompt déjà la continuation');
});

test('L1 — retirer un commentaire ne change pas l’AST (les 3 miroirs qui lisent le source brut)', () => {
  // Chaque paire est un TROU RÉEL, prouvé par exécution avant correction — et les deux
  // premiers étaient déjà atteignables avec `//` seul (le bloc les rend quotidiens).
  for (const [what, plain, withLine, withBlock] of [
    // (a) kids() — le nœud de commentaire était pris pour l'enfant positionnel
    ['for : 1er enfant du corps', 'for c in [1, 2] { dot(c) }',
      'for c in [1, 2] { // k\ndot(c) }', 'for c in [1, 2] { /* k */ dot(c) }'],
    ['decl : après le VisMod', 'pub x = 1', 'pub // c\nx = 1', 'pub /* c */ x = 1'],
    // (b) gapScan() — l'opérateur se lisait À TRAVERS le commentaire
    ['binaire : opérateur inter-opérandes', 'x = close - open',
      'x = close - // + faux\nopen', 'x = close - /* + faux */ open'],
    ['comparaison : cmpOp', 'x = close > open',
      'x = close > // <= faux\nopen', 'x = close > /* <= faux */ open'],
    // dernière ligne : PAS d'équivalent `//` (une coupe de ligne entre le nom et le `(` casse
    // l'énoncé) — la colonne « ligne » y répète volontairement la source propre, seul le bloc
    // peut se glisser là. C'est précisément ce que le bloc APPORTE : une position inline.
    ['appel : `(` collé au nom', 'y = f(1)\nplot y', 'y = f(1)\nplot y', 'y = f/* c */(1)\nplot y'],
  ]) {
    assert.equal(errs(withLine), 0, `${what} (ligne) doit parser`);
    assert.equal(errs(withBlock), 0, `${what} (bloc) doit parser`);
    assert.equal(shape(withLine), shape(plain), `${what} : le commentaire de LIGNE change l’AST`);
    assert.equal(shape(withBlock), shape(plain), `${what} : le commentaire de BLOC change l’AST`);
  }
  // le témoin le plus net : l'opérateur PEINT dans un commentaire ne doit pas être élu.
  const sub = ast('x = close - /* + */ open').stmts[0].value;
  assert.equal(sub.op, '-', 'l’AST garde la SOUSTRACTION (lire à travers le commentaire donnerait `+`)');
  // et aucun trou typé ne se glisse dans un parse propre
  for (const src of ['for c in [1, 2] { /* k */ dot(c) }', 'pub /* c */ x = 1', 'x = close - /* + */ open']) {
    assert.equal((JSON.stringify(ast(src)).match(/"kind":"Error(Expr|Stmt)"/g) ?? []).length, 0,
      `${JSON.stringify(src)} : parse propre ⇒ AST sans trou`);
  }
});

test('C — maskTrivia : ISO-LONGUEUR (la propriété porteuse : les offsets restent exacts)', () => {
  // tout consommateur mappe le résultat sur des positions du SOURCE ; une longueur qui bouge
  // déplacerait silencieusement un span d'opérateur. Vérifié sur des entrées tordues ET sur
  // le corpus entier (le seul texte réel dont on dispose).
  for (const s of ['a /* c */ b', 'a // c', 'a "s/*x" b', "a '/*' /* z */", 'a /* non terminé',
    'a "non terminée', '', '/* a\nb */ c', 'a /**/ b', 'x = "http://h" + y']) {
    assert.equal(maskTrivia(s).length, s.length, `iso-longueur violée : ${JSON.stringify(s)}`);
  }
  assert.equal(maskTrivia('a /* + */ - b'), 'a         - b', 'le contenu est BLANCHI, pas retiré');
  assert.equal(maskTrivia('x = "a // b"'), 'x = "a // b"', 'une chaîne n’est jamais masquée');
  const dir = fileURLToPath(new URL('./corpus/', import.meta.url));
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.flux'))) {
    const src = readFileSync(dir + f, 'utf8');
    assert.equal(maskTrivia(src).length, src.length, `iso-longueur violée sur ${f}`);
  }
});

test('C — CRLF : le bloc et la continuation survivent aux fins de ligne Windows', () => {
  assert.equal(errs('x = close /* c */\r\nplot x'), 0, 'bloc traînant + CRLF');
  assert.equal(errs('x = close\r\n/* a\r\nb */\r\nplot x'), 0, 'bloc multi-ligne en CRLF');
  assert.equal(errs('x = close +\r\nopen'), 0, 'continuation en CRLF (contrôle)');
  assert.equal(errs('x = close /* a /* b */\nplot x'), 0, 'faux-imbriqué : le `/*` interne est du contenu');
});

test('C/B — régression du scanner : une interpolation MULTI-LIGNE reste continue', () => {
  // lineIsPending ne considère plus qu'un guillemet ouvre une chaîne s'il ferme sur la ligne
  // (règle du lexer : scanFrag échoue sur NL). Le cas légal qui en dépend :
  assert.equal(errs('y = "sum {close +\nopen}"\nplot close'), 0, 'interp à newline interne');
  // et une apostrophe DANS un commentaire multi-ligne n’avale plus la suite
  assert.equal(errs("x = close\n/* don't\n do */\nplot x"), 0, 'apostrophe en commentaire');
});

// ── miroirs éditeur : le formateur (lois 1-4 du fichier) ────────────────────

test('B/C — formateur : commentaires VERBATIM, séparateurs préservés, idempotence', () => {
  const stable = (src) => {
    const once = formatFlux(src);
    assert.equal(formatFlux(once), once, `NON idempotent : ${JSON.stringify(src)}`);
    assert.equal(errs(once), 0, `le formatage a cassé le parse : ${JSON.stringify(once)}`);
    assert.equal(shape(once), shape(src), `le formatage a changé l’AST : ${JSON.stringify(once)}`);
    return once;
  };
  assert.equal(stable('plot 1_000_000'), 'plot 1_000_000', 'le séparateur est de l’auteur — jamais réécrit');
  assert.equal(stable('x = close /* mid */ + open\nplot x'), 'x = close /* mid */ + open\nplot x');
  assert.equal(stable('/* header */\nplot close'), '/* header */\nplot close');
  assert.equal(stable('plot close /* fin */'), 'plot close  /* fin */', 'en fin de ligne : 2 espaces (gofmt)');
  // multi-ligne : UN token, son corps ressort tel quel (et re-formater ne le déplace pas)
  assert.equal(stable('/* a\n   b */\nplot close'), '/* a\n   b */\nplot close');
  // le compte de commentaires est conservé (loi 3 du formateur)
  const src = 'x = close /* a */ /* b */\n/* c */\nplot x';
  assert.equal((stable(src).match(/\/\*/g) ?? []).length, 3, 'les 3 commentaires survivent');
});
