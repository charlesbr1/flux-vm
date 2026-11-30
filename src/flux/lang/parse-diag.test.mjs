// src/flux/lang/parse-diag.test.mjs — P#24 : diagnostic « expression trop profondément imbriquée ».
//
// Le parser lezer a un BUDGET DE PILE (~100-125 nœuds dans UNE chaîne de parenthésage imbriqué —
// cf. grammar-fuzz.test.mjs item 4 / échantillon #1538). Au dépassement il ne rendait qu'un « nœud
// d'erreur à EOF » cryptique. parse.ts:diagnoseDeepNesting ENRICHIT cette erreur d'une `reason`
// actionnable, RELOCALISÉE à la parenthèse la plus profonde — SANS jamais ajouter d'erreur ni rejeter
// un programme valide (aucun plafond dur). Ce fichier couvre la SIGNATURE (mord / ne mord pas), des
// lois métamorphiques, l'exactitude de la localisation, et ancre la régression #1538.
//
// CŒUR (robuste) : deux VÉRIFICATIONS par re-parse tranchent « la profondeur est-elle LA cause ? » —
// (a) CAUSALITÉ-EN-CONTEXTE : RÉDUIRE la profondeur du SEUL GROUPE diagnostiqué [openPos,end) (un sous-groupe
// au-delà du cap → `close`), le RESTE DU SOURCE VERBATIM ; si le réduit parse ENCORE, la profondeur n'est PAS
// la cause (construct incomplet `if <profond> then` sans else / opérateur pendant frère `a + (<profond> +)` /
// `.`-pendant `a.(…)` / erreur de contexte / erreur NON-profondeur dans un FRÈRE hors du groupe [round 8]) —
// testé au BUDGET RÉEL, ≠ isolé ;
// (b) ISOLATION : le groupe re-parsé seul déborde AUSSI (exclut la typo interne effacée par (a)). Ensemble =
// loi let-factoring EXÉCUTÉE, robuste au budget-de-pile ≠ selon la position (bras > top-level).
//
// Mutants prouvés (posé→ROUGE→restauré, séparément) — 9 gardes de CORRECTION : MI-DIAG-OFF (retrait de
// l'appel), MI-DIAG-CAUSALITY (retrait de (a) ⇒ faux positif sur bras profond à la limite / opérateur
// pendant / `.`-pendant), MI-DIAG-GROUP (réduire (a) sur TOUT le source au lieu du SEUL groupe diagnostiqué
// [openPos,end) ⇒ faux positif : l'erreur d'un FRÈRE hors-groupe est collabée avec la profondeur — round 8),
// MI-DIAG-REPARSE (retrait de (b) ⇒ faux positif sur typo interne), MI-DIAG-COUNT
// (retrait de « count===1 » dans (b) ⇒ faux positif sur typo PROFONDE / mé-appariement de type `]`/`(` —
// tous deux recouvrent en ≥ 2 nœuds, alors qu'un vrai débordement en produit UN seul), MI-DIAG-DEPTH
// (seuil, sens haut), MI-DIAG-CAP (cap de réduction ≥ 14 ⇒ le réduit déborderait ⇒ faux négatif), MI-DIAG-
// MASK (masque String/Comment — au MILIEU de l'imbrication il fausse l'appariement), MI-DIAG-LOC (reloc).
// Gardes d'efficacité/robustesse SUBSUMÉES : « chaîne finit par `)` », `openPos<0`.
// Gardes d'EFFICACITÉ/ROBUSTESSE subsumées par (a)+(b) (pas des mutants de correction) : « chaîne finit par
// `)` » (early-out, sinon 2 re-parses inutiles) ; `openPos<0` (évite slice(-1) sur source déséquilibrée).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux, fluxParser } from './parse.ts';
import { perfTest } from '../../../tests/perf-guard.mjs';

// ── générateurs des 3 formes qui débordent réellement le budget de pile ───────────────────────
const bare = (d) => 'plot ' + '('.repeat(d) + 'close' + ')'.repeat(d);
const tern = (d) => { let e = 'close'; for (let i = 0; i < d; i++) e = `(close > ${i} ? ${e} : open)`; return 'plot ' + e; };
const wif = (d) => { let e = 'close'; for (let i = 0; i < d; i++) e = `(if close > ${i} then ${e} else open)`; return 'plot ' + e; };
const FORMS = { bare, tern, wif };

// helpers : la `reason` de la dernière erreur (ou null), et parse propre (0 erreur)
const reasonOf = (src) => { const e = parseFlux(src).errors.at(-1); return e && e.reason ? e.reason : null; };
const parsesClean = (src) => parseFlux(src).errors.length === 0;
const RE = /trop profondément imbriquée/;

// ── (a) MORD : les 3 formes, à profondeur bien au-delà du seuil ───────────────────────────────
test('parse-diag — MORD : bare/ternaire/if-emballé débordants ⇒ reason claire + relocalisée', () => {
  for (const [name, gen, deep] of [['bare', bare, 200], ['tern', tern, 40], ['wif', wif, 25]]) {
    const src = gen(deep);
    const res = parseFlux(src);
    const e = res.errors.at(-1);
    assert.ok(e && e.reason, `${name} d=${deep} : une reason DOIT être posée`);
    assert.match(e.reason, RE, `${name} : message « trop profondément imbriquée »`);
    assert.match(e.reason, /let|match/, `${name} : le message propose l'escape-hatch let/match`);
    // RELOCALISÉE : from pointe une PARENTHÈSE (pas EOF), et strictement avant la fin
    assert.ok(src[e.from] === '(' || src[e.from] === '[', `${name} : from pointe une parenthèse ouvrante (reçu '${src[e.from]}')`);
    assert.ok(e.to <= src.trimEnd().length - 1, `${name} : relocalisée AVANT EOF (from=${e.from}, len=${src.length})`);
    assert.ok(e.line >= 1 && e.col >= 1, `${name} : line/col 1-based recalculés`);
  }
});

// ── (b) N exact = profondeur réelle de parenthésage ───────────────────────────────────────────
test('parse-diag — le N annoncé = profondeur de parenthésage réelle', () => {
  for (const [gen, d] of [[bare, 130], [tern, 25], [wif, 16]]) {
    const src = gen(d);
    const rawDepth = (() => { let k = 0, mx = 0; for (const c of src) { if (c === '(' || c === '[') { if (++k > mx) mx = k; } else if (c === ')' || c === ']') k--; } return mx; })();
    const e = parseFlux(src).errors.at(-1);
    assert.ok(e && e.reason, 'reason posée');
    assert.match(e.reason, new RegExp(`\\(${rawDepth} niveaux`), `N=${rawDepth} annoncé dans « (${rawDepth} niveaux » : ${e.reason}`);
  }
});

// ── (c) NE MORD PAS : programmes valides (aucune erreur ⇒ rien à enrichir) ────────────────────
test('parse-diag — NE MORD PAS : programmes VALIDES profonds ou non', () => {
  for (const src of [
    bare(120), tern(20), wif(13),                 // profonds mais SOUS le budget → parsent
    'plot close[close[close[1]]]',                // index imbriqué (peu profond) : parse
    'plot sma(close, 20)', 'plot close', 'a = close\nplot a',
    // témoin round 8 : un bras else PROFOND (125) dans un `if` COMPLET est SOUS le budget d'un bras (> top-level)
    // ⇒ VALIDE (0 erreur). C'est pourquoi enrichir ce bras quand un FRÈRE erre [cf. (d)] était un FAUX POSITIF :
    // la profondeur d'un bras bénin n'est jamais la cause d'une erreur.
    'plot if a then close else ' + '('.repeat(125) + 'close' + ')'.repeat(125),
  ]) {
    assert.equal(parsesClean(src), true, `doit parser SANS erreur : ${src.slice(0, 40)}`);
    assert.equal(reasonOf(src), null, `aucune reason sur un programme valide : ${src.slice(0, 40)}`);
  }
  // index PROFOND imbriqué : parse même à 250 (le budget de pile ne s'applique pas aux `[expr]`)
  let idx = '1'; for (let i = 0; i < 250; i++) idx = `close[${idx}]`;
  assert.equal(parsesClean('plot ' + idx), true, 'index imbriqué profond parse (hors budget de pile)');
});

// ── (d) NE MORD PAS : erreurs qui NE SONT PAS un débordement d'imbrication ─────────────────────
test('parse-diag — NE MORD PAS : erreurs de syntaxe non-débordement', () => {
  const cases = {
    'superficielle vide': 'plot ',
    'superficielle op final': 'plot close +',
    'appel non fermé': 'plot sma(close,',
    'bracket profond NON FERMÉ (déséquilibré)': 'plot ' + '('.repeat(30) + 'close',
    'bracket EN TROP (déséquilibré)': 'plot ' + '('.repeat(20) + 'close' + ')'.repeat(25),
    // UN `)` manquant sur une chaîne profonde (déséquilibré : 14 ouvrantes, 13 fermantes) : la CAUSALITÉ
    // (4) [le réduit reste non-fermé ⇒ erre] ET l'ISOLATION (5) [le groupe apparié isolé parse propre] le
    // gardent (redondamment) ; sans elles ⇒ faux positif « imbriqué » sur un simple bracket non-fermé
    'un `)` manquant sur chaîne profonde (déséquilibré, finit par `)`)': 'plot ' + '('.repeat(14) + 'close' + ')'.repeat(13),
    // expr profonde VALIDE + opérateur final : finit par `+` ≠ `)` ⇒ écarté au test (1) « chaîne finit
    // par `)` » (l'erreur est le `+` incomplet, pas l'imbrication)
    'expr profonde valide + opérateur final': bare(20) + ' +',
    // typo AU MILIEU : finit par `)`, mais le groupe ISOLÉ (5) échoue AILLEURS (nœud non-vide au `@@`) ≠ débordement
    'typo AU MILIEU d\'une imbrication profonde': 'plot ' + '('.repeat(20) + 'close @@ open' + ')'.repeat(20),
    'expr profonde VALIDE + erreur SÉPARÉE finale': bare(20) + '\nplot @@',
    // erreur APRÈS un `)` profond + suite valide : la source finit par `b` (plot b) ≠ `)` ⇒ écarté au test (1)
    'jeton parasite après `)` profond, PAS à EOF': bare(15) + ' 5\nb = close\nplot b',
    // jeton parasite (nombre/accolade/mot-clé) : la source finit par `5`/`}`/`then` ≠ `)` ⇒ écarté au
    // test (1) « chaîne finit par `)` » — pas de chaîne profonde en DERNIER élément
    'nombre parasite à EOF après `)` profond valide': bare(13) + ' 5',
    'accolade parasite à EOF après `)` profond valide': bare(13) + '}',
    'mot-clé parasite à EOF après `)` profond valide': bare(20) + ' then',
    // finding A round 4 : un `.`/`?.` PENDANT devant le groupe profond (`a.(deep)`) — réduire la profondeur
    // en gardant le `.(` laisse `a.(…)` qui ERRE comme l'original ⇒ causalité (4) décline (l'erreur est le
    // `.(` malformé, pas la profondeur)
    'membre pendant a.(profond)': 'plot a.' + '('.repeat(125) + 'close' + ')'.repeat(125),
    'safenav pendant a?.(profond)': 'plot a?.' + '('.repeat(125) + 'close' + ')'.repeat(125),
    // finding A round 5 : compte ÉQUILIBRÉ mais TYPE mé-apparié (un `]` ferme un `(`) à profondeur ≥13 —
    // c'est une erreur de BRACKET, pas d'imbrication ; le groupe isolé recouvre en ≥ 2 nœuds d'erreur ⇒
    // écarté par « count===1 » de (5) (la version bien typée parse propre à cette profondeur ⇒ profondeur ≠ cause)
    'mé-appariement de type `]`/`(` profond': 'plot ' + '('.repeat(16) + 'close]' + ')'.repeat(15),
    'mé-appariement de type profond (30)': 'plot ' + '('.repeat(30) + 'close]' + ')'.repeat(29),
    // finding A round 6 : groupe profond DANS un contexte COMPLET à haut budget (`a + (…)`, `f((…))`) avec
    // une erreur NON-profondeur À L'INTÉRIEUR (opérateur pendant) — RÉDUIRE la profondeur en gardant le `+`
    // laisse `a + ( … + )` qui erre ⇒ profondeur ≠ cause (la même imbrication sans `+` parse propre)
    'opérateur pendant frère a + (profond +)': 'plot a + ( ' + '('.repeat(124) + '1' + ')'.repeat(124) + ' + )',
    'arg + pendant f((profond +))': 'plot f(( ' + '('.repeat(124) + '1' + ')'.repeat(124) + ' + ))',
    // finding A round 7 : une expr NON-débordante (sous le budget) avec une typo PROFONDE (au-delà du cap
    // de réduction) recouvre en PLUSIEURS nœuds d'erreur à EOF — la réduction (4) EFFACE la typo profonde et
    // l'isolation (5) voyait la recovery ; gardé par « count===1 » ((5) : un vrai débordement = 1 SEUL nœud)
    'ternaire profond (16) à typo PROFONDE (non-débordant)': (() => { let e = 'close'; for (let i = 0; i < 16; i++) e = i === 0 ? `(close > ${i} ? ${e} X open)` : `(close > ${i} ? ${e} : open)`; return 'plot ' + e; })(),
    'if profond (13) à typo PROFONDE (non-débordant)': (() => { let e = 'close'; for (let i = 0; i < 13; i++) e = i === 0 ? `(if close > ${i} then ${e} elseX open)` : `(if close > ${i} then ${e} else open)`; return 'plot ' + e; })(),
    // CŒUR du fix round-2 (finding A) : un CONSTRUIT INCOMPLET dont un BRAS est une expr profonde VALIDE
    // produit AUSSI un nœud d'erreur VIDE à EOF (mot-clé manquant) — MAIS le groupe profond ISOLÉ parse
    // propre ⇒ la VÉRIFICATION par re-parse ne mord pas (l'erreur est le mot-clé, pas la profondeur).
    'if <profond> then, SANS else': 'plot if up then ' + 'sma('.repeat(13) + 'close' + ')'.repeat(13),
    'let x = <profond>, SANS in': 'plot let x = ' + 'sma('.repeat(13) + 'close' + ')'.repeat(13),
    'ternaire ? <profond>, SANS :': 'plot up ? ' + 'sma('.repeat(13) + 'close' + ')'.repeat(13),
    'if a then ((close)) — peu profond, incomplet': 'plot if a then ((close))',
    // finding A round 3 : un bras À LA LIMITE top-level (wif d=14 / tern d=21) DÉBORDE en isolation mais
    // PAS dans son contexte (le budget d'un bras then/`:` est + haut) ⇒ gardé par la CAUSALITÉ-EN-CONTEXTE :
    // réduire la profondeur du bras laisse `if up then <peu profond>` (sans else) qui erre ⇒ profondeur ≠ cause
    'if then wif(14), SANS else (bras à la limite)': 'plot if up then ' + wif(14).slice(5),
    'ternaire ? tern(21), SANS : (bras à la limite)': 'plot up ? ' + tern(21).slice(5),
    // finding A round 8 : une erreur NON-profondeur (opérateur/typo/mé-appariement pendant) dans un FRÈRE (bras
    // then/x/?) d'un construct COMPLET (if/let/ternaire) dont le bras FINAL est profond mais BÉNIN (sous le budget
    // d'un bras, > top-level) et finit à EOF. Réduire TOUT le source EFFAÇAIT le frère (collabé avec la profondeur)
    // ⇒ la causalité (4) voyait un réduit propre, et l'isolation (5) re-parse le bras final au budget TOP-LEVEL (où
    // il déborde) ⇒ faux positif « imbriqué » relocalisé sur le bras innocent. Fix : (4) ne réduit QUE le groupe
    // diagnostiqué [openPos,end) ⇒ l'erreur du frère (hors groupe) survit ⇒ le réduit erre ⇒ décline. Bras final =
    // 125 : déborde au top-level de l'isolation mais bénin dans un bras (cf. le témoin valide correspondant en (c)).
    'op pendant bras-then + else profond bénin (if)': 'plot if a then ' + '('.repeat(9) + 'close +' + ')'.repeat(9) + ' else ' + '('.repeat(125) + 'close' + ')'.repeat(125),
    'typo bras-then + else profond bénin (if)': 'plot if a then ' + '('.repeat(9) + 'close @@ open' + ')'.repeat(9) + ' else ' + '('.repeat(125) + 'close' + ')'.repeat(125),
    'op pendant bras-x + in profond bénin (let)': 'plot let x = ' + '('.repeat(9) + 'close +' + ')'.repeat(9) + ' in ' + '('.repeat(125) + 'close' + ')'.repeat(125),
    'op pendant bras-? + : profond bénin (ternaire)': 'plot a ? ' + '('.repeat(9) + 'close +' + ')'.repeat(9) + ' : ' + '('.repeat(125) + 'close' + ')'.repeat(125),
    'mé-appariement de type bras-then + else profond bénin (if)': 'plot if a then ' + '('.repeat(9) + 'close]' + ')'.repeat(9) + ' else ' + '('.repeat(125) + 'close' + ')'.repeat(125),
  };
  for (const [label, src] of Object.entries(cases)) {
    const res = parseFlux(src);
    assert.ok(res.errors.length > 0, `${label} : DOIT produire une erreur`);
    assert.equal(reasonOf(src), null, `${label} : PAS de reason « imbriquée » (erreur ordinaire)`);
  }
});

// ── (e) LOI : immunité chaîne/commentaire (une `(` dans une String/Comment ne compte PAS) ──────
test('parse-diag — LOI immunité String/Comment : parenthèses dans une chaîne/commentaire ignorées', () => {
  // 40 `(` DANS une chaîne, expression réelle superficielle et erronée → PAS de reason (profondeur masquée = 0)
  assert.equal(reasonOf('plot "' + '('.repeat(40) + '" + close +'), null, 'parenthèses dans String masquées');
  assert.equal(reasonOf('plot close // ' + '('.repeat(40) + '\nplot close +'), null, 'parenthèses dans Comment masquées');
  // témoin : les MÊMES parenthèses en CODE (pas dans une chaîne) mordent bien
  assert.ok(reasonOf(bare(200)), 'témoin : parenthèses en code → mord');
  // interpolation : le masque FEUILLES (StrHead/StrTail) n'engloutit PAS le conteneur InterpStr —
  // une chaîne interpolée au CŒUR d'une expression profonde ne casse pas le comptage (mord quand même)
  let ei = '"v${close}w"'; for (let i = 0; i < 25; i++) ei = '(close > ' + i + ' ? ' + ei + ' : open)';
  assert.ok(reasonOf('plot ' + ei), 'chaîne interpolée au cœur d\'une expr profonde : mord (littéral masqué, code compté)');
  // masque LOAD-BEARING dans l'AUTRE sens : un `)` PARASITE dans un commentaire/chaîne AVANT un vrai
  // débordement ne doit PAS l'occulter (sans masque, un `)` de commentaire/chaîne fausse l'appariement)
  const overflowTail = '('.repeat(200) + 'close' + ')'.repeat(200);
  assert.ok(reasonOf('// fix foo( )\nplot ' + overflowTail), 'commentaire à `)` parasite AVANT débordement → mord quand même');
  assert.ok(reasonOf('a = "note )"\nplot ' + overflowTail), 'chaîne à `)` parasite AVANT débordement → mord quand même');
  // masque INDISPENSABLE quand le `)` est AU MILIEU de l'imbrication (entre ouvrantes et fermantes) :
  // sans masque il fausse l'appariement `)`→`(` ⇒ mauvais groupe isolé ⇒ FAUX NÉGATIF (débordement raté)
  assert.ok(reasonOf('plot ' + '('.repeat(200) + 'close\n// note )\n' + ')'.repeat(200)), 'commentaire à `)` AU MILIEU du débordement : mord (appariement masqué)');
  assert.ok(reasonOf('plot ' + '('.repeat(200) + 'close + "x)y"' + ')'.repeat(200)), 'chaîne à `)` AU MILIEU du débordement : mord (appariement masqué)');
  // débordement suivi d'un COMMENTAIRE final : la « fin significative » l'ignore (jeton non significatif) ⇒ mord
  assert.ok(reasonOf(bare(200) + '  // TODO fix'), 'débordement + commentaire final : mord (fin significative masquée)');
  // débordement suivi d'une CHAÎNE (jeton SIGNIFICATIF parasite) : réduire la profondeur laisse la chaîne
  // parasite ⇒ le réduit erre encore ⇒ causalité-en-contexte décline (conservateur, base préservée)
  assert.equal(reasonOf(bare(200) + ' "x"'), null, 'débordement + chaîne parasite finale : NE MORD PAS (jeton significatif séparé)');
  // item A11-1 : masque PRÉ-CALCULÉ O(n) (Uint8Array) — une source à NOMBREUSES feuilles String (groupe LARGE,
  // profondeur 1, erreur `@@`) est masquée correctement et DÉCLINE (cause = le `@@`, pas l'imbrication). Le
  // budget-TEMPS linéaire (le scan de `skip` par caractère était O(n²)) est vérifié par le perfTest « A11-1 »
  // ci-dessous (opt-in RUN_PERF=1 — assertion wall-clock HORS du gate hermétique parallèle, cf. lint:timing).
  {
    const big = 'plot (' + '"s"+'.repeat(20000) + '@@)'; // ~80 KB : 20000 feuilles String masquées
    const res = parseFlux(big);
    assert.ok(res.errors.length > 0, 'A11-1 : produit une erreur (le `@@` pendant)');
    assert.equal(res.errors.at(-1)?.reason ?? null, null, 'A11-1 : décline (la cause est le `@@`, pas l\'imbrication)');
  }
});

// item A11-1 (PERF, opt-in RUN_PERF=1) : masque Uint8Array O(n) ⇒ overhead LINÉAIRE sur une source à nombreuses
// feuilles String/Comment ; le scan de `skip` PAR CARACTÈRE était O(n²) (~100× le parse brut à 80 KB). Wall-clock
// ⇒ perfTest (non-hermétique) pour ne pas flaker le gate parallèle (lint:timing). Borne LARGE : ratio 30× + 50 ms.
perfTest('parse-diag — A11-1 : masque Uint8Array O(n) ⇒ overhead LINÉAIRE (perf)', () => {
  const big = 'plot (' + '"s"+'.repeat(20000) + '@@)';
  const t2 = performance.now(); fluxParser().parse(big); const raw = performance.now() - t2;
  const t0 = performance.now(); parseFlux(big); const diag = performance.now() - t0;
  assert.ok(diag < 30 * raw + 50, `A11-1 : overhead LINÉAIRE attendu (masque O(n)) ; diag=${diag.toFixed(0)}ms vs raw=${raw.toFixed(0)}ms — régression O(n²) ?`);
});

// ── (f) LOI let-factoring : ce que le message conseille RÉSOUT le problème ─────────────────────
test('parse-diag — LOI let-factoring : l\'over-imbriqué mord, la forme factorisée parse propre', () => {
  assert.ok(reasonOf(tern(30)), 'ternaire over-imbriqué : mord');
  // factorisation par LIAISONS d'instruction (a = …; b = …; plot b) — chaque ligne courte
  assert.equal(parsesClean('a = close > 0 ? close : open\nb = close > 1 ? a : open\nc = close > 2 ? b : open\nplot c'), true, 'factorisation par binds parse propre');
  // factorisation par `let … in …` (expression)
  assert.equal(parsesClean('plot (let x = close > 0 ? close : open in (let y = close > 1 ? x : open in y))'), true, 'factorisation let-in parse propre');
});

// ── (g) LOI monotone : sous un seuil D* ça parse, à partir de D* ça mord — flip UNIQUE ─────────
test('parse-diag — LOI monotone : frontière unique parse→mord par forme (budget du parser)', () => {
  for (const [name, gen] of Object.entries(FORMS)) {
    let flip = -1;
    for (let d = 2; d <= 260; d++) {
      const fires = !!reasonOf(gen(d));
      if (fires && flip === -1) flip = d;
      // une fois passé le flip, TOUJOURS mordre (monotonie) ; avant, JAMAIS
      if (flip !== -1 && d >= flip) assert.ok(fires, `${name} d=${d} : au-delà de la frontière ${flip} DOIT mordre`);
      if (flip === -1) assert.equal(fires, false, `${name} d=${d} : sous la frontière NE DOIT PAS mordre`);
      if (fires) if (d > flip + 5) break; // assez confirmé
    }
    assert.ok(flip > MIN_EXPECTED[name], `${name} : frontière ${flip} plausible (> ${MIN_EXPECTED[name]})`);
    // juste SOUS la frontière : parse propre (pas juste « pas de reason » — vraiment 0 erreur)
    assert.equal(parsesClean(gen(flip - 1)), true, `${name} : d=${flip - 1} (juste sous) parse propre`);
  }
});
const MIN_EXPECTED = { bare: 100, tern: 15, wif: 10 }; // frontières observées ≈ 125/21/14 sur l'artefact courant

// ── (h) déterminisme : même source → même reason + même localisation (2 parses) ───────────────
test('parse-diag — déterminisme : reason + from/to stables sur re-parse', () => {
  const src = tern(35);
  const a = parseFlux(src).errors.at(-1), b = parseFlux(src).errors.at(-1);
  assert.equal(a.reason, b.reason, 'reason stable');
  assert.deepEqual([a.from, a.to, a.line, a.col], [b.from, b.to, b.line, b.col], 'localisation stable');
});

// ── (i) totalité : le diagnostic ne jette JAMAIS, quelle que soit l'entrée ─────────────────────
test('parse-diag — totalité : jamais de throw sur entrées hostiles', () => {
  for (const src of ['', '(', ')'.repeat(50), '('.repeat(300), '"' + '('.repeat(300), '\n\n\n', 'plot ' + '['.repeat(200) + '('.repeat(200)]) {
    assert.doesNotThrow(() => parseFlux(src), `pas de throw : ${JSON.stringify(src.slice(0, 20))}`);
  }
});

// ── (j) ANCRE régression #1538 : la CLASSE de l'échantillon fuzzer (ternaires emballés imbriqués) ─
test('parse-diag — ancre #1538 : classe ternaires-emballés-imbriqués (col EOF cryptique → reason)', () => {
  // #1538 (seed 1291) : une chaîne de conditionnels ternaires emballés dépassait le budget, échouant
  // au dernier `)` (« nœud d'erreur à EOF, col 427 »). Le générateur est désormais borné (item 4,
  // TERN_MAX_NEST=2) ; on ancre ici la CLASSE : une telle chaîne mord le diagnostic (plus de cryptique).
  const src = tern(28);
  const e = parseFlux(src).errors.at(-1);
  assert.ok(e && e.reason, '#1538-classe : reason posée (plus de « nœud d\'erreur à EOF » nu)');
  assert.match(e.reason, RE);
  assert.ok(src[e.from] === '(', 'localisée à une parenthèse, pas au dernier `)`/EOF');
});

// ── Batch B item e (contreseing 2026-07-24) : ident unicode → le nœud d'erreur Lezer était
//    à message VIDE (lexer v1 ASCII). Enrichissement diagnoseNonAscii : le caractère est
//    NOMMÉ ; une vraie faute ASCII reste générique (0 faux positif) ; les strings unicode
//    légales ne produisent aucun nœud. Mutant M-NOASCII-DIAG (appel retiré → rangées rouges).
test('batch-B e — ident unicode : le caractère non-ASCII est NOMMÉ ; ASCII/strings inchangés', () => {
  const errs = (src) => parseFlux(src).errors;
  const e1 = errs('é = 1.0\nplot close');
  assert.ok(e1.length > 0 && e1.some((e) => e.reason?.includes('non-ASCII « é »')), `é nommé — vu ${JSON.stringify(e1.map((e) => e.reason ?? ''))}`);
  const e2 = errs('prix_é = 1.0\nplot close');
  assert.ok(e2.some((e) => e.reason?.includes('non-ASCII « é »')), 'é en milieu d\'ident nommé');
  const e3 = errs('x = = 1.0\nplot close');
  assert.ok(e3.length > 0 && e3.every((e) => e.reason === undefined || !e.reason.includes('non-ASCII')), 'faute ASCII : jamais le message unicode');
  assert.deepEqual(errs('s = "été"\nplot close'), [], 'string unicode légale : 0 erreur');
});
