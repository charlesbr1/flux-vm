// src/flux/lang/constlen.test.mjs — T3 (conformité item 5) : constLen = NUMBER | IDENT
// (§4.1.2) en position N des kindExpr. Un bind top-level `MAX_Q = 64` (littéral entier) est
// collecté en PRÉ-PASSE (ordre-indépendant, miroir du hissage des types — les typeDecls se
// résolvent avant la marche des statements) et référençable aux 4 slots N : vec / Map / Set /
// Tree / Deque, y compris typeDecl RHS et alias paramétré C33. Liaison const UNIQUE et
// LITTÉRALE (re-lié ou pattern record ⇒ poison — round T3-R1) ; un param d'alias homonyme
// MASQUE la constante. Un IDENT non-const ⇒ ErrTotal NOMMANT l'ident ; la VALEUR flue
// (borne N_max exacte). Mutants : M-NOPASS (pré-passe retirée → §1 rouge) · M-NONAME
// (erreur générique → §2 rouge) · M-SKIP (binds non-littéraux sautés → §2b K-rangées
// rouges) · M-NOPOISON (has() retiré → §2b double-littéral/ordre-inverse rouges) ·
// M-SUBST (garde param d'alias retirée → §2c rouge) · M-ARGS-GUARD (garde nom-nu
// retirée → §2c nom appliqué rouge).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';

function verdict(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse:\n${src}`);
  const inf = inferProgram(lowerProgram(src, tree));
  const errs = inf.diagnostics.filter((d) => d.severity === 'error');
  return errs.length ? errs[0] : null;
}

// ── §1 POSITIFS : les 5 formes de container × IDENT, typeDecl/alias/C33, ordre hissé ─────
test('T3 §1 — IDENT const-foldé accepté aux 5 slots N + typeDecl + alias paramétré + ordre-indépendant', () => {
  const OK = [
    ['record vec', 'MAX_Q = 64\nrecord W { v: vec(num, MAX_Q) }\nplot close'],
    ['ordre inverse (hissé)', 'record W { v: vec(num, MAX_Q) }\nMAX_Q = 8\nplot close'],
    ['typeDecl RHS + usage', 'MAX_BARS = 16\ntype Series = vec(num, MAX_BARS)\nrecord W { s: Series }\nplot close'],
    ['alias paramétré C33', 'MAX_BARS = 16\ntype Series(T) = vec(T, MAX_BARS)\nrecord W { s: Series(num) }\nplot close'],
    ['Map', 'CAP = 6\nrecord W { m: Map(num, num, CAP) }\nplot close'],
    ['Set', 'CAP = 6\nrecord W { s: Set(num, CAP) }\nplot close'],
    ['Tree', 'N = 4\nrecord W { t: Tree(num, N) }\nplot close'],
    ['Deque', 'N = 4\nrecord W { d: Deque(num, N) }\nplot close'],
    ['variant payload', 'K = 3\nvariant P { A(vec(num, K)) | B }\nplot close'],
    ['littéral inchangé', 'record W { v: vec(num, 5) }\nplot close'],
    // round T3-R4 (M-CAP-ZERO) : la FRONTIÈRE n=0 — là où l'espace « code de cause »
    // (négatif) touche l'espace « longueur légitime » (≥ 0). Les DEUX routes acceptent 0,
    // et le fold IDENT doit rester marié au littéral jusqu'à la borne exacte (v >= 0,
    // jamais v > 0).
    ['zéro littéral (borne basse vec)', 'record W { v: vec(num, 0) }\nplot close'],
    ['zéro via IDENT (frontière codes de cause)', 'Z = 0\nrecord W { v: vec(num, Z) }\nplot close'],
  ];
  for (const [label, src] of OK) assert.equal(verdict(src), null, `${label} : CLEAN attendu`);
});

// ── §2 NÉGATIFS : l'IDENT non-const est REJETÉ en NOMMANT l'ident (ErrTotal) ──────────────
test('T3 §2 — non-const ⇒ ErrTotal nommant l\'ident (série, inconnu, non-entier, def, duration)', () => {
  const BAD = [
    ['série', 'q = close\nrecord W { v: vec(num, q) }\nplot close', 'q'],
    ['jamais lié', 'record W { v: vec(num, JAMAIS_LIE) }\nplot close', 'JAMAIS_LIE'],
    ['non-entier', 'F = 1.5\nrecord W { v: vec(num, F) }\nplot close', 'F'],
    ['expr calculée', 'C = 32 * 2\nrecord W { v: vec(num, C) }\nplot close', 'C'],
    ['def homonyme seul (pas une liaison de valeur)', 'def L() = 4\nrecord W { v: vec(num, L) }\nplot close', 'L'],
    ['duration', 'D = 5m\nrecord W { v: vec(num, D) }\nplot close', 'D'],
    ['Map non-const', 'q = close\nrecord W { m: Map(num, num, q) }\nplot close', 'q'],
    ['Tree non-const', 'q = close\nrecord W { t: Tree(num, q) }\nplot close', 'q'],
  ];
  for (const [label, src, ident] of BAD) {
    const e = verdict(src);
    assert.ok(e !== null && e.code === 'ErrTotal', `${label} : ErrTotal attendu`);
    assert.ok(e.message.includes(`« ${ident} »`), `${label} : le message NOMME « ${ident} » — vu : ${e.message}`);
    assert.ok(e.message.includes('constLen'), `${label} : cite §4.1.2 constLen`);
  }
});

// ── §2b RE-LIAISON (round T3-R1, finding 1) : liaison const UNIQUE et LITTÉRALE exigée —
//    un littéral FANTÔME shadowé ne doit JAMAIS dimensionner un container (les types sont
//    hissés, la valeur est dernier-gagne : re-lié ⇒ ambigu ⇒ POISON, ErrTotal nommé).
//    Mutants : M-SKIP (pré-passe qui SAUTE les binds non-littéraux → K1-K4 rouges) ·
//    M-NOPOISON (has() retiré → double-littéral / ordre-inverse rouges). ─────────────────
test('T3 §2b — re-liaison ⇒ poison : littéral puis série/input/float, ordre inverse, double littéral, pattern record', () => {
  const REBOUND = [
    ['littéral puis série (K1)', 'MAX = 64\nMAX = close\nrecord W { v: vec(num, MAX) }\nplot close', 'MAX'],
    ['littéral puis input (K2)', 'BARS = 20\nBARS = input(50)\nrecord W { h: vec(num, BARS) }\nplot close', 'BARS'],
    ['littéral puis float (K3)', 'F = 64\nF = 1.5\nrecord W { v: vec(num, F) }\nplot close', 'F'],
    ['Set : littéral puis série (K4)', 'CAP = 6\nCAP = close\nrecord W { s: Set(num, CAP) }\nplot close', 'CAP'],
    ['ordre inverse (série puis littéral)', 'K = close\nK = 8\nrecord W { v: vec(num, K) }\nplot close', 'K'],
    ['double littéral (liaison non unique)', 'N = 4\nN = 8\nrecord W { v: vec(num, N) }\nplot close', 'N'],
    ['pattern record re-lie', 'MAX = 4\n{MAX} = {MAX: close}\nrecord W { v: vec(num, MAX) }\nplot close', 'MAX'],
    ['pattern record multi-champ, nom NON-premier (R2)', 'MAX = 8\n{x, MAX} = {x: 1, MAX: close}\nrecord W { v: vec(num, MAX) }\nplot close', 'MAX'],
  ];
  for (const [label, src, ident] of REBOUND) {
    const e = verdict(src);
    assert.ok(e !== null && e.code === 'ErrTotal', `${label} : ErrTotal attendu — vu : ${e?.code} ${e?.message}`);
    assert.ok(e.message.includes(`« ${ident} »`), `${label} : le message NOMME « ${ident} » — vu : ${e.message}`);
    assert.ok(e.message.includes('constLen'), `${label} : cite §4.1.2 constLen`);
  }
  // témoin de valeur : la re-liaison est LÉGALE côté valeurs (dernier-gagne) — seul le
  // slot N la refuse ; et une liaison unique reste acceptée après coup (non-contamination).
  assert.equal(verdict('MAX = 64\nMAX = close\ny = MAX + open\nplot y'), null, 're-liaison sans usage en slot N : légale');
  assert.equal(verdict('A = 4\nB = close\nrecord W { v: vec(num, A) }\nplot close'), null, 'voisin non-const : A reste const');
});

// ── §2c PARAMÈTRE D'ALIAS (round T3-R1, finding 1b) : un param C33 homonyme d'une constante
//    MASQUE la constante (lexical) — S(8) ne doit pas lire le 64 top-level. Mutant :
//    M-SUBST (garde subst retirée → rouge). Et un nom APPLIQUÉ en slot N reste rejeté
//    (route générique) — verrouille M-ARGS-GUARD (survivant du round 1). ────────────────
test('T3 §2c — param d\'alias homonyme masqué ; nom appliqué rejeté', () => {
  const e1 = verdict('MAX_Q = 64\ntype S(MAX_Q) = vec(num, MAX_Q)\nrecord W { v: S(8) }\nplot close');
  assert.ok(e1 !== null && e1.code === 'ErrTotal', `param d'alias : ErrTotal attendu — vu : ${e1?.code}`);
  assert.ok(e1.message.includes('« MAX_Q »') && e1.message.includes('PARAMÈTRE'), `param d'alias : nommé comme PARAMÈTRE — vu : ${e1.message}`);
  const e2 = verdict('MAX = 64\nrecord W { v: vec(num, MAX(3)) }\nplot close');
  assert.ok(e2 !== null && e2.code === 'ErrTotal' && e2.message.includes('const-foldable'), `nom appliqué MAX(3) : jamais un lookup const — vu : ${e2?.message}`);
});

// ── §2d MESSAGE de destructuration (round T3-R2, finding 2) : `{a} = {a: 5}` lie a UNE fois
//    à un littéral — « re-lié ou non-littérale » était factuellement FAUX. Le rejet reste
//    (une liaison destructurée n'est pas un bind littéral direct §4.1.2), mais la cause
//    énoncée doit être la vraie. Mutant : M-SENT-MERGE (sentinelle -Inf fusionnée en NaN →
//    rouge ici). ─────────────────────────────────────────────────────────────────────────
test('T3 §2d — destructuration-vers-littéral : rejet exact « lié par DESTRUCTURATION » (jamais le message re-lié/non-littéral)', () => {
  const e = verdict('{a} = {a: 5}\nrecord W { v: vec(num, a) }\nplot close');
  assert.ok(e !== null && e.code === 'ErrTotal', `rejet attendu — vu : ${e?.code}`);
  assert.ok(e.message.includes('« a »') && e.message.includes('DESTRUCTURATION'), `cause exacte nommée — vu : ${e.message}`);
  assert.ok(!e.message.includes('re-lié'), `le disjoint faux « re-lié » a disparu — vu : ${e.message}`);
  // témoin : côté VALEURS, a est parfaitement utilisable (lié une fois, vaut 5)
  assert.equal(verdict('{a} = {a: 5}\ny = a + 1.0\nplot y'), null, 'a destructuré : légal en valeur');
});

// ── §2e CODES DE CAUSE (round T3-R3) : chaque cause de rejet porte SON message VRAI —
//    « F = 1.5 » (lié UNE fois à un littéral) ne s'entend plus dire « re-lié » ni
//    « non-littérale » ; le message est indépendant de l'ORDRE des liaisons. Les 4 codes
//    sont épinglés par substring (M-MSG-BLIND ne peut plus survivre). Mutants :
//    M-CAUSE-MERGE (-3→-4) · M-HAS-DROP (record sans has()) · M-MSG-BLIND (re-tir). ──────
test('T3 §2e — messages de cause exacts : non-entier / plusieurs-fois (2 ordres) / destructuré / non-littérale', () => {
  const CAUSES = [
    // round T3-R7 (M-UNDEF-MSG) : la 5ᵉ cause — « jamais lié » — a SON texte épinglé aussi
    // (sans cette rangée, une régression la confondant avec « lié à une valeur
    // non-littérale » passait verte : l'utilisateur au typo chassait une liaison inexistante).
    ['jamais lié (5ᵉ cause)', 'record W { v: vec(num, JAMAIS) }\nplot close', 'JAMAIS', 'doit lier un LITTÉRAL entier top-level', 'NON-LITTÉRALE'],
    ['littéral non entier', 'F = 1.5\nrecord W { v: vec(num, F) }\nplot close', 'F', 'NON ENTIER', 'PLUSIEURS'],
    ['plusieurs fois (lit puis série)', 'M = 64\nM = close\nrecord W { v: vec(num, M) }\nplot close', 'M', 'PLUSIEURS fois', 'DESTRUCTURATION'],
    ['plusieurs fois (record puis lit — ordre inverse, même cause)', '{K} = {K: 2}\nK = 64\nrecord W { v: vec(num, K) }\nplot close', 'K', 'PLUSIEURS fois', 'DESTRUCTURATION'],
    ['plusieurs fois (lit puis record)', 'MAX = 64\n{MAX} = {MAX: 5}\nrecord W { v: vec(num, MAX) }\nplot close', 'MAX', 'PLUSIEURS fois', 'DESTRUCTURATION'],
    ['destructuré (unique)', '{a} = {a: 5}\nrecord W { v: vec(num, a) }\nplot close', 'a', 'DESTRUCTURATION', 'PLUSIEURS'],
    ['non-littérale (série, unique)', 'q = close\nrecord W { v: vec(num, q) }\nplot close', 'q', 'NON-LITTÉRALE', 'PLUSIEURS'],
    // round T3-R10 : `5m`/`8px`/`"hi"` SONT des littéraux (ast LITERAL_NODES) — la cause
    // -5 « LITTÉRAL non NUMÉRIQUE » remplace le mensonge « non-littérale » que la 1ʳᵉ
    // version de cette rangée (r3) avait ENCHÂSSÉ.
    ['littéral non NUMÉRIQUE (durée)', 'D = 5m\nrecord W { v: vec(num, D) }\nplot close', 'D', 'LITTÉRAL non NUMÉRIQUE', 'NON-LITTÉRALE'],
    ['littéral non NUMÉRIQUE (pixel)', 'X = 8px\nrecord W { v: vec(num, X) }\nplot close', 'X', 'LITTÉRAL non NUMÉRIQUE', 'NON-LITTÉRALE'],
    ['littéral non NUMÉRIQUE (chaîne)', 'S = "hi"\nrecord W { v: vec(num, S) }\nplot close', 'S', 'LITTÉRAL non NUMÉRIQUE', 'NON-LITTÉRALE'],
    // round T3-R11 : les 2 genres HORS de la règle grammaticale `literal` (Rate — oubli
    // grammatical, Span y est ; Na — sentinelle) sont des littéraux pour l'oracle de CAUSE
    // (CONSTLEN_LIT_KINDS) ; + span/booléen pour couvrir TOUTE la largeur in-set
    // (M-SPAN-DROP survivait : mes rangées -5 ne gardaient que Dur/Px/String).
    ['littéral non NUMÉRIQUE (rate)', 'R = 40/min\nrecord W { v: vec(num, R) }\nplot close', 'R', 'LITTÉRAL non NUMÉRIQUE', 'NON-LITTÉRALE'],
    ['littéral non NUMÉRIQUE (na)', 'NAV = na\nrecord W { v: vec(num, NAV) }\nplot close', 'NAV', 'LITTÉRAL non NUMÉRIQUE', 'NON-LITTÉRALE'],
    ['littéral non NUMÉRIQUE (span)', 'Y = 5bars\nrecord W { v: vec(num, Y) }\nplot close', 'Y', 'LITTÉRAL non NUMÉRIQUE', 'NON-LITTÉRALE'],
    ['littéral non NUMÉRIQUE (booléen)', 'B = true\nrecord W { v: vec(num, B) }\nplot close', 'B', 'LITTÉRAL non NUMÉRIQUE', 'NON-LITTÉRALE'],
    // round T3-R12 : les 2 derniers membres — la grille couvre ENFIN les 9 non-Number
    // (M-DEC-DROP/M-PCT-DROP survivaient ; le message -5 nommait « décimal » et
    // « pourcentage » que la grille ne gardait pas).
    ['littéral non NUMÉRIQUE (décimal)', 'G = 5d\nrecord W { v: vec(num, G) }\nplot close', 'G', 'LITTÉRAL non NUMÉRIQUE', 'NON-LITTÉRALE'],
    ['littéral non NUMÉRIQUE (pourcentage)', 'P = 50%\nrecord W { v: vec(num, P) }\nplot close', 'P', 'LITTÉRAL non NUMÉRIQUE', 'NON-LITTÉRALE'],
  ];
  for (const [label, src, ident, mustHave, mustNot] of CAUSES) {
    const e = verdict(src);
    assert.ok(e !== null && e.code === 'ErrTotal' && e.message.includes(`« ${ident} »`), `${label} : ErrTotal nommé — vu : ${e?.message}`);
    assert.ok(e.message.includes(mustHave), `${label} : cause « ${mustHave} » énoncée — vu : ${e.message}`);
    assert.ok(!e.message.includes(mustNot), `${label} : cause étrangère « ${mustNot} » ABSENTE — vu : ${e.message}`);
  }
});

// ── §2f ÉDITEUR (round T3-R14, durcissement HORS-TRANCHE — précédent r6/NMAX) : les
//    ErrTotal de constLen ne portent JAMAIS de quick-fix did-you-mean (computeFixes est
//    ErrUnbound/ErrField-only — ligne éditeur GÉNÉRIQUE pré-existante). Sous
//    M-EDITOR-TOTAL-FIX (élargissement d'un token), chaque erreur constLen offrait
//    « hex/roc/Set » corrompant le programme, 57 tests éditeur verts. Ce pin protège TOUS
//    les émetteurs d'ErrTotal, pas seulement constLen. ────────────────────────────────────
test('T3 §2f — éditeur : les erreurs constLen (ErrTotal) n\'ont AUCUN quick-fix parasite', async () => {
  const { analyze } = await import('../editor/lang-service.ts');
  const SRCS = [
    'record W { v: vec(num, JAMAIS) }\nplot close',
    'M = 4\nM = 8\nrecord W { v: vec(num, M) }\nplot close',
    'q = close\nrecord W { v: vec(num, q) }\nplot close',
  ];
  for (const src of SRCS) {
    const r = analyze(src);
    const errs = r.diagnostics.filter((d) => d.severity === 'error');
    assert.ok(errs.length === 1 && errs[0].code === 'ErrTotal', `ErrTotal seul — vus ${JSON.stringify(errs.map((d) => d.code))}`);
    assert.equal((r.fixes ?? []).length, 0, `0 quick-fix — vus ${JSON.stringify((r.fixes ?? []).map((f) => f.insert))}`);
  }
});

// ── §3 LA VALEUR FLUE : borne N_max exacte (le clamp lit la valeur collectée) — les 5
//    slots (round T3-R6 : seule la borne vec était épinglée ; M-{MAPSET,TREE,DEQUE}-NMAX
//    [`>` → `>=`] survivaient — un clamp resserré d'un cran aurait rejeté des programmes
//    valides à n=10000 sans qu'aucun test ne rougisse). ──────────────────────────────────
test('T3 §3 — valeur effective : N_max exact passe, N_max+1 clampe (les 5 slots)', () => {
  assert.equal(verdict('B = 10000\nrecord W { v: vec(num, B) }\nplot close'), null, 'vec N_max exact : CLEAN');
  const e = verdict('B = 10001\nrecord W { v: vec(num, B) }\nplot close');
  assert.ok(e !== null && e.code === 'ErrTotal' && e.message.includes('N_max'), `vec N_max+1 : clamp — vu : ${e?.message}`);
  const CONTAINERS = [
    ['Map', 'record W { m: Map(num, num, B) }'],
    ['Set', 'record W { s: Set(num, B) }'],
    ['Tree', 'record W { t: Tree(num, B) }'],
    ['Deque', 'record W { d: Deque(num, B) }'],
  ];
  for (const [name, decl] of CONTAINERS) {
    assert.equal(verdict(`B = 10000\n${decl}\nplot close`), null, `${name} N_max exact (10000) : CLEAN`);
    const ec = verdict(`B = 10001\n${decl}\nplot close`);
    assert.ok(ec !== null && ec.code === 'ErrTotal' && ec.message.includes('10000'), `${name} N_max+1 : clamp nommé — vu : ${ec?.message}`);
  }
});

// ── §4 DÉDUP DES DIAGNOSTICS IDENTIQUES (contreseing owner flag 6, C33) : N usages d'un
//    alias fautif ré-émettaient N diagnostics OCTET-identiques au même span (3 records ⇒
//    3 × le même ErrTotal). Dédup premier-gagne au retour d'inferProgram — les diagnostics
//    DISTINCTS (autre span ou autre message) restent tous. Mutant M-NODEDUP (dédup
//    court-circuitée → rangée 1-diag rouge). ────────────────────────────────────────────────
test('C33 §4 — alias fautif à 3 usages : UN diagnostic (dédup octet-identique) ; les distincts restent', () => {
  const src = 'type Bad = vec(num, 1.5)\nrecord A { s: Bad }\nrecord B { t: Bad }\nrecord C { u: Bad }\nplot close';
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], 'parse');
  const inf = inferProgram(lowerProgram(src, tree));
  const errs = inf.diagnostics.filter((d) => d.severity === 'error');
  assert.equal(errs.length, 1, `3 usages ⇒ 1 diagnostic dédupliqué — vus ${errs.length} : ${JSON.stringify(errs.map((d) => `${d.code}@${d.from}`))}`);
  assert.equal(errs[0].code, 'ErrTotal', 'le diagnostic survivant est le vrai');
  // contrôle NON-dédup : deux erreurs DISTINCTES (spans différents) restent deux
  const src2 = 'a = zzUnbound1\nb = zzUnbound2\nplot close';
  const { tree: t2 } = parseFlux(src2);
  const inf2 = inferProgram(lowerProgram(src2, t2));
  const errs2 = inf2.diagnostics.filter((d) => d.severity === 'error');
  assert.equal(errs2.length, 2, `2 erreurs distinctes restent 2 — vues ${errs2.length}`);
});

// ── §5 ÉPINGLES batch B items d+f (contreseing 2026-07-24) ───────────────────────────────
// d : le flag « decimal(IDENT) non-foldé, message CONST trompeur » était PÉRIMÉ — T3
//     (constLens) a résolu le slot dscale en passant : l'IDENT const-foldé PASSE, et le
//     message non-const est VRAI (il nomme le kind reçu). Épinglé contre la régression.
// f : l'asymétrie n=0 est PRINCIPIELLE — [] est une VALEUR dégénérée légale (vec(⊥,0)),
//     les conteneurs sont des ALLOCATIONS d'état (capacité 0 = anneau sans sens, ErrTotal
//     NOMMÉ « 0 < N »). Décision : documentée, pas uniformisée (les deux sens casseraient
//     du scellé sans gain).
test('batch-B d+f — decimal(IDENT) résolu par T3 (épingle) ; asymétrie n=0 voulue (vec-valeur vs conteneur-allocation)', () => {
  // d
  assert.equal(verdict('P = 4\nx = decimal.div(1.50d, 2.5d, P)\nplot close'), null, 'decimal.div(…, IDENT const-foldé) : PASSE (T3)');
  const ed2 = verdict('P = close\nx = decimal.div(1.50d, 2.5d, P)\nplot close');
  assert.ok(ed2 !== null && ed2.message.includes('reçu price'), `non-const : le message nomme le kind reçu (VRAI) — vu ${ed2?.message}`);
  // f
  assert.equal(verdict('v = []\nplot close'), null, '[] : valeur dégénérée LÉGALE (vec(⊥, 0))');
  for (const [label, src] of [
    ['vec.fill(0)', 'v = vec.fill(0, 1.0)\nplot close'],
    ['window(close, 0)', 'v = window(close, 0)\nplot close'],
    ['Deque(num, 0)', 'record W { d: Deque(num, 0) }\nplot close'],
    ['Map(num, num, 0)', 'record W { m: Map(num, num, 0) }\nplot close'],
  ]) {
    const e = verdict(src);
    assert.ok(e !== null && e.code === 'ErrTotal' && /0 < N/.test(e.message), `${label} : ErrTotal nommé « 0 < N » — vu ${e?.code} ${e?.message}`);
  }
});
