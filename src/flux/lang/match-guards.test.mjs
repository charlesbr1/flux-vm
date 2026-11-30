// src/flux/lang/match-guards.test.mjs — tranche S3 de DESIGN-flux-syntax-refinements.md :
// candidat D (gardes `pat if cond ->`) + candidat E (alternances `A | B ->`).
//
// L'EXHAUSTIVITÉ est le sujet, pas l'ergonomie : `[ErrTotalMatch]` est un gate de TOTALITÉ
// (un match qui tombe en bout de chaîne exigerait un trap runtime — I7/no-repaint/sandbox
// tombent avec). Les deux formes ne changent qu'une chose à ce gate, et cette chose est
// vérifiée ici sur les TROIS dimensions OBSERVABLES du verdict — depuis la bascule F/α,
// l'autorité est la matrice d'utilité (usefulness.ts), mais le contrat reste le même :
//   couverture des ctors · attrape-tout · bras na
// (« pistes » ci-dessous = ces dimensions du CONTRAT, plus des variables de l'inférence.)
//
//   D « une garde ne couvre RIEN » — sur les trois pistes. Un `_ if g` seul ne rend pas le
//     match total (la garde est une donnée d'exécution) ; un `na if g` non plus.
//   D « une garde na n'est pas prise » — elle vaut faux, le bras suivant reçoit la main.
//   E « une alternance couvre l'UNION » — et v1 ne lie rien : alternatives SANS charge.
//
// Et la loi qui couvre le lowering d'un coup : une alternance est EXACTEMENT ses bras
// dépliés (`A | B -> e` ≡ `A -> e` puis `B -> e`) — mêmes valeurs sur les 3 moteurs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux, treeToString } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { compileDagWasm } from './wasm.ts';

const V = 'variant T { A | B | C }\n';
const W = 'variant W { S(x: num) | N }\n';
const parse = (src) => parseFlux(src);
const ast = (src) => {
  const { tree, errors } = parse(src);
  assert.deepEqual(errors, [], `parse errors in ${JSON.stringify(src)}`);
  return lowerProgram(src, tree);
};
const codes = (src) => inferProgram(ast(src)).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
const msg = (src) => inferProgram(ast(src)).diagnostics.filter((d) => d.severity === 'error').map((d) => d.message).join(' | ');
/** valeur du 1er sink à la barre 0 (données muettes : les fixtures sont const). */
function run(src, bars = { close: [0, 0] }) {
  const prog = ast(src);
  const inf = inferProgram(prog);
  assert.deepEqual(inf.diagnostics.filter((d) => d.severity === 'error'), [], `infer errors in ${JSON.stringify(src)}`);
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, `lowering: ${JSON.stringify(res.unsupported)} ${JSON.stringify(res.diagnostics)}`);
  const col = (k) => Float64Array.from(bars[k] ?? [0, 0]);
  return runDag(res.dag, { time: col('time'), open: col('open'), high: col('high'), low: col('low'), close: col('close'), volume: col('volume') })
    .sinks[0].columns[0][0];
}

// ── D — la garde, et ce qu'elle ne couvre PAS ───────────────────────────────

test('D — un bras gardé PREND quand la garde tient, et REND LA MAIN sinon (premier-qui-matche)', () => {
  assert.equal(run(`${V}plot match T.A { A if 1 > 0 -> 1\nA -> 2\nB -> 3\nC -> 4 }`), 1, 'garde vraie : le bras gardé');
  assert.equal(run(`${V}plot match T.A { A if 1 < 0 -> 1\nA -> 2\nB -> 3\nC -> 4 }`), 2, 'garde fausse : le bras SUIVANT');
  // la garde voit les LIAISONS de charge du motif (elle se type après elles)
  assert.equal(run(`${W}plot match W.S(7) { S(v) if v > 5 -> v\nS(v) -> 0\nN -> -1 }`), 7);
  assert.equal(run(`${W}plot match W.S(1) { S(v) if v > 5 -> v\nS(v) -> 0\nN -> -1 }`), 0);
  // scalaire : la garde voit la liaison du scrutinee
  assert.equal(run('plot match close { v if v > 0 -> 1\nw -> 2 }', { close: [5, 5] }), 1);
  assert.equal(run('plot match close { v if v > 0 -> 1\nw -> 2 }', { close: [0, 0] }), 2);
});

test('D/LOI — une garde ne couvre RIEN : les trois pistes d’exhaustivité, une par une', () => {
  // (1) piste `covered` : un ctor gardé ne compte pas comme couvert
  assert.deepEqual(codes(`${V}plot match T.A { A if 1 > 0 -> 1\nB -> 3\nC -> 4 }`), ['ErrTotalMatch'],
    'A gardé ⇒ A manque encore');
  // (2) piste `wildcard` : un attrape-tout GARDÉ ne rend pas le match total…
  assert.deepEqual(codes(`${V}plot match T.A { _ if 1 > 0 -> 1 }`), ['ErrTotalMatch'], '`_ if g` seul');
  assert.deepEqual(codes(`${V}plot match T.A { v if 1 > 0 -> 1 }`), ['ErrTotalMatch'], 'liaison gardée seule');
  assert.deepEqual(codes('plot match close { v if v > 0 -> 1 }'), ['ErrTotalMatch'], 'scalaire : liaison gardée seule');
  // (1bis) piste `covered`, l'AUTRE écriture : un ctor À CHARGE (parenthésé) gardé
  assert.deepEqual(codes(`${W}plot match W.N { S(v) if v > 0 -> 1\nN -> 2 }`), ['ErrTotalMatch'],
    'S(v) gardé ⇒ S manque encore (motif parenthésé, l’autre site de la piste covered)');
  assert.deepEqual(codes(`${W}plot match W.N { S(v) if v > 0 -> 1\nS(v) -> 0\nN -> 2 }`), [], 'contrôle');
  // (3) piste `naCovered` : un bras `na` GARDÉ ne couvre pas le na. Il faut un scrutinee
  // VARIANT maybeNa — sur un scalaire c'est `wildcard` qui décide, la piste na ne se voit pas.
  const maybeNa = `${V}x = if close > 0 then T.A else na\n`;
  assert.deepEqual(codes(`${maybeNa}plot match x { A -> 1\nB -> 2\nC -> 3 }`), ['ErrTotalMatch'],
    'contrôle : sans bras na, le scrutinee maybeNa est refusé');
  assert.deepEqual(codes(`${maybeNa}plot match x { A -> 1\nB -> 2\nC -> 3\nna -> 4 }`), [],
    'contrôle : le bras na NON gardé couvre');
  assert.deepEqual(codes(`${maybeNa}plot match x { A -> 1\nB -> 2\nC -> 3\nna if 1 > 0 -> 4 }`), ['ErrTotalMatch'],
    'le bras na GARDÉ ne couvre PLUS le na (piste naCovered)');
  assert.deepEqual(codes('x = close[1]\nplot match x { na if 1 > 0 -> 0\nv -> v }'), [],
    'contrôle : le `_`/liaison NON gardé couvre na');
  assert.deepEqual(codes('x = close[1]\nplot match x { na if 1 > 0 -> 0\nv if v > 0 -> v }'), ['ErrTotalMatch'],
    'na gardé + liaison gardée ⇒ rien n’est couvert');
  // …et le diagnostic le DIT (le mur porte le remède — cf. les diagnostics guidés)
  assert.match(msg(`${V}plot match T.A { A if 1 > 0 -> 1\nB if 1 > 0 -> 2\nC if 1 > 0 -> 3 }`),
    /tous les bras sont GARDÉS/, 'le message nomme la cause quand TOUS les bras sont gardés');
  // le contrôle qui prouve que la piste n'est pas cassée : les mêmes bras SANS garde passent
  assert.deepEqual(codes(`${V}plot match T.A { A -> 1\nB -> 3\nC -> 4 }`), []);
  assert.deepEqual(codes(`${V}plot match T.A { _ -> 1 }`), []);
});

test('D/LOI — une garde `na` n’est PAS prise (elle vaut faux ; Q3 du plan)', () => {
  // `na` n'est pas vrai : le bras est sauté, le suivant reçoit la main. Sans cette loi, un
  // select(na, …) propagerait na et le match rendrait na là où un bras VALIDE existe.
  assert.equal(run(`${V}plot match T.A { A if na -> 1\nA -> 2\nB -> 3\nC -> 4 }`), 2, 'ctor : garde na ⇒ suivant');
  assert.equal(run('plot match close { na if na -> 1\nv -> 2 }'), 2, 'scalaire : garde na ⇒ suivant');
  assert.equal(run(`${V}plot match T.A { _ if na -> 1\n_ -> 2 }`), 2, 'attrape-tout : garde na ⇒ suivant');
  // et une garde na sur le DERNIER bras utile retombe sur le défaut de chaîne, jamais sur na
  assert.equal(run(`${V}plot match T.A { A if na -> 1\n_ -> 9 }`), 9);
});

test('D — le na du SCRUTINEE reste routé quand l’attrape-tout est gardé', () => {
  // un `_ if g` ne couvre plus na : le na doit retomber sur le bras `na` qui SUIT, et le
  // routage doit rester premier-qui-matche quand la garde tient.
  const src = (g) => `x = close[1]\nplot match x { _ if ${g} -> 1\nna -> 2\nv -> 3 }`;
  assert.equal(run(src('1 > 0')), 1, 'garde vraie : l’attrape-tout gardé prend, même sur na');
  assert.equal(run(src('1 < 0')), 2, 'garde fausse : le na retombe sur le bras na');
});

// ── E — l'alternance ────────────────────────────────────────────────────────

test('E — une alternance couvre l’UNION de ses branches', () => {
  assert.deepEqual(codes(`${V}plot match T.A { A | B -> 1\nC -> 2 }`), [], 'A|B + C = total');
  assert.deepEqual(codes(`${V}plot match T.A { A | B | C -> 1 }`), [], 'les trois d’un coup');
  assert.deepEqual(codes(`${V}plot match T.A { A | B -> 1 }`), ['ErrTotalMatch'], 'C manque toujours');
  assert.equal(run(`${V}plot match T.A { A | B -> 1\nC -> 2 }`), 1);
  assert.equal(run(`${V}plot match T.C { A | B -> 1\nC -> 2 }`), 2);
  assert.equal(run(`${V}plot match T.B { A | B | C -> 7 }`), 7);
});

test('E/LOI — `A | B -> e` ≡ `A -> e` puis `B -> e` (le lowering ne peut pas diverger)', () => {
  // l'alternance n'est pas une nouvelle sémantique : c'est le dépliage, à l'octet près sur
  // les valeurs. On compare les DEUX écritures sur les trois constructeurs.
  for (const [ctor, expected] of [['T.A', 1], ['T.B', 1], ['T.C', 2]]) {
    const alt = `${V}plot match ${ctor} { A | B -> 1\nC -> 2 }`;
    const expanded = `${V}plot match ${ctor} { A -> 1\nB -> 1\nC -> 2 }`;
    assert.equal(run(alt), expected, `alternance sur ${ctor}`);
    assert.equal(run(expanded), run(alt), `${ctor} : dépliée ≡ alternée`);
  }
});

test('E/β — les refus d’alternance, chacun avec son remède (la restriction v1 est LEVÉE : les charges alternent, les liaisons s’unifient)', () => {
  // β : une alternative est un MOTIF complet — les refus qui restent sont les IRRÉFUTABLES
  // (liaison, `_`, record : ils rendraient les autres branches mortes), le scalaire, et les
  // liaisons qui ne s'UNIFIENT pas (mêmes noms, kinds identiques, dans chaque branche).
  assert.ok(codes(`${W}plot match W.N { S | N -> 1 }`).includes('ErrArg'), 'ctor à charge écrit NU (F2, comme partout)');
  assert.match(msg(`${W}plot match W.N { S | N -> 1 }`), /charge\(s\)/);
  assert.ok(codes(`${V}plot match T.A { A | zz -> 1\nB -> 2\nC -> 3 }`).includes('ErrArg'), 'LIAISON en alternance');
  assert.match(msg(`${V}plot match T.A { A | zz -> 1\nB -> 2\nC -> 3 }`), /est une LIAISON/);
  assert.ok(codes(`${V}plot match T.A { A | _ -> 1 }`).includes('ErrArg'), '`_` en alternance');
  assert.match(msg(`${V}plot match T.A { A | _ -> 1 }`), /ATTRAPE-TOUT/);
  assert.ok(codes('plot match close { na | v -> 1 }').includes('ErrArg'), 'alternance sur un SCALAIRE');
  // aucune de ces formes ne doit se croire exhaustive au passage (l'alternative morte ne couvre rien)
  assert.ok(codes(`${V}plot match T.A { A | _ -> 1 }`).includes('ErrTotalMatch'));
  // l'UNIFICATION : mêmes noms…
  assert.match(msg(`${W}plot match W.N { S(v) | N -> 1\nN -> 2 }`), /lient des noms différents/);
  // …et `na` n'alterne qu'avec des branches qui ne lient rien (sinon la liaison serait fantôme)
  assert.match(msg(`${W}plot match W.N { S(v) | na -> 1\nN -> 2 }`), /lient des noms différents/);
});

test('E/β — l’alternance à charge VIT : `S(v) | …` lie, la garde voit v, et ≡ ses bras dépliés', () => {
  const W2 = 'variant W2 { A(x: num) | B(y: num) | C }\n';
  // les deux branches lient v (kinds num ≡ num) — la valeur suit la branche qui matche
  assert.equal(run(`${W2}plot match W2.A(7) { A(v) | B(v) -> v\nC -> 0 }`), 7);
  assert.equal(run(`${W2}plot match W2.B(9) { A(v) | B(v) -> v\nC -> 0 }`), 9);
  // ≡ bras dépliés, mot pour mot (la loi E, étendue aux charges)
  assert.equal(run(`${W2}plot match W2.B(9) { A(v) -> v\nB(v) -> v\nC -> 0 }`), 9);
  // la garde VOIT la liaison unifiée, et rend la main quand elle est fausse
  assert.equal(run(`${W2}plot match W2.B(3) { A(v) | B(v) if v > 5 -> v\n_ -> -1 }`), -1);
  assert.equal(run(`${W2}plot match W2.B(9) { A(v) | B(v) if v > 5 -> v\n_ -> -1 }`), 9);
  // kinds discordants entre branches : refus nommé
  const WM = 'variant WM { P(x: num) | Q(c: color) }\n';
  assert.match(msg(`${WM}plot match WM.P(1) { P(v) | Q(v) -> 1 }`), /pas le même kind/);
});

test('E — `na` alterne avec des constructeurs (le « + na » du plan), et couvre la piste na', () => {
  // le doc l'admet explicitement : alternatives = ctors sans charge « + na ». Le bras couvre
  // alors les DEUX : son tag dans la chaîne de ctors, et le na dans le routage du na runtime.
  assert.deepEqual(codes(`${V}plot match T.A { A | na -> 1\nB -> 2\nC -> 3 }`), [], 'A|na accepté');
  assert.equal(run(`${V}plot match T.A { A | na -> 1\nB -> 2\nC -> 3 }`), 1, '… et le tag A prend');
  assert.equal(run(`${V}plot match T.B { A | na -> 1\nB -> 2\nC -> 3 }`), 2, '… sans voler les autres');
  // la piste naCovered : `na` en alternance dispense du bras `na` séparé
  assert.deepEqual(codes('x = close[1]\nplot match x { na -> 0\nv -> v }'), [], 'contrôle (bras na simple)');
  // …mais GARDÉE, elle ne couvre plus rien (la loi D s'applique aussi à l'alternance)
  assert.deepEqual(codes(`${V}plot match T.A { A | na if 1 > 0 -> 1\nB -> 2\nC -> 3 }`), ['ErrTotalMatch']);
});

test('I7 — les nouvelles formes passent le différentiel interp ≡ wasm (gate embarquée)', () => {
  // la valeur d'un match gardé/alterné doit être la MÊME sur les trois moteurs : c'est la
  // seule preuve qui compte pour un desugar (un select mal formé passe l'interp et diverge).
  for (const src of [
    `${V}plot match T.A { A if close > 0 -> 1\nA -> 2\nB -> 3\nC -> 4 }`,
    `${V}plot match T.A { A | B -> 1\nC -> 2 }`,
    `${V}plot match T.A { A | B if close > 0 -> 1\n_ -> 2 }`,
    `${W}plot match W.S(7) { S(v) if v > 5 -> v\nS(v) -> 0\nN -> -1 }`,
    'plot match close { v if v > 0 -> v\nna -> 0\nw -> -w }',
    'x = close[1]\nplot match x { _ if close > 0 -> 1\nna -> 2\nv -> 3 }',
  ]) {
    const prog = ast(src);
    const inf = inferProgram(prog);
    assert.deepEqual(inf.diagnostics.filter((d) => d.severity === 'error'), [], src);
    const res = lowerToDag(prog, inf);
    assert.notEqual(res.dag, null, `lowering: ${JSON.stringify(res.unsupported)}`);
    const c = compileDagWasm(res.dag, { capacity: 256 });
    assert.ok(c.ok, `I7 ROUGE (interp ≢ wasm) : ${c.error}\n${src}`);
    assert.equal(c.optDiag, undefined, `l’optimiseur a divergé (fallback O0 masqué) : ${c.optDiag}\n${src}`);
  }
});

// ── D+E ensemble, et le reste de la surface ─────────────────────────────────

test('D+E — alternance GARDÉE : union des tags ET garde, sans couvrir', () => {
  assert.equal(run(`${V}plot match T.A { A | B if 1 > 0 -> 1\n_ -> 2 }`), 1);
  assert.equal(run(`${V}plot match T.A { A | B if 1 < 0 -> 1\n_ -> 2 }`), 2);
  assert.equal(run(`${V}plot match T.C { A | B if 1 > 0 -> 1\n_ -> 2 }`), 2, 'C n’est pas dans l’union');
  assert.deepEqual(codes(`${V}plot match T.A { A | B if 1 > 0 -> 1\nC -> 2 }`), ['ErrTotalMatch'],
    'gardée, l’alternance ne couvre plus A|B');
});

test('D — le bras gardé ne PLIE pas, même sur un scrutinee statiquement connu', () => {
  // un tag const fait normalement disparaître le match (zéro nœud runtime) ; une garde reste
  // une donnée d'exécution — le bras doit rester un select, sinon la garde serait ignorée.
  assert.equal(run(`${V}plot match T.A { A if 1 < 0 -> 1\n_ -> 2 }`), 2,
    'la garde fausse l’emporte sur le pliage du tag const');
  assert.equal(run(`${V}plot match T.A { A if 1 > 0 -> 1\n_ -> 2 }`), 1);
});

test('D — l’ORDRE textuel commande, garde comprise (première-qui-matche, bras morts inclus)', () => {
  // la chaîne se construit à l'ENVERS ; c'est là que l'ordre se perd si on se trompe d'un cran.
  assert.equal(run(`${V}plot match T.A { A if 1 < 0 -> 1\nA -> 2\n_ -> 3 }`), 2, 'gardé AVANT le non-gardé du même ctor');
  assert.equal(run(`${V}plot match T.A { A -> 1\nA if 1 > 0 -> 2\n_ -> 3 }`), 1, 'gardé APRÈS : bras MORT');
  assert.equal(run(`${V}plot match T.A { A if 1 < 0 -> 1\nA if 1 > 0 -> 2\nA -> 3\n_ -> 4 }`), 2, 'deux gardes en cascade');
  assert.equal(run(`${V}plot match T.B { _ if 1 < 0 -> 1\nB -> 2\n_ -> 3 }`), 2, '`_` gardé n’avale pas la suite');
  assert.equal(run(`${V}plot match T.A { C if 1 > 0 -> 1\nA -> 2\nB -> 3\nC -> 4 }`), 2, 'la garde ne détourne pas un autre tag');
  // garde RUNTIME (pas const-foldée) : les deux issues, mêmes bras
  const rt = `${V}plot match T.A { A if close > 3 -> 1\nA -> 2\n_ -> 3 }`;
  assert.equal(run(rt, { close: [9, 9] }), 1);
  assert.equal(run(rt, { close: [0, 0] }), 2);
  // imbrication : un match gardé DANS le bras d'un autre, et une alternance dans un bras
  assert.equal(run(`${W}plot match W.S(3) { S(v) if v > 1 -> match v { u if u > 2 -> 10\nw -> 20 }\nN -> 0\nS(v) -> 1 }`), 10);
  assert.equal(run(`${V}plot match T.A { A -> match T.B { A | B -> 7\nC -> 8 }\n_ -> 0 }`), 7);
});

test('D+E — la forme SANS garde ni alternance est inchangée (additivité stricte)', () => {
  // le corpus la goldène ; ici l'AST, pour dire la forme : liste à un élément, garde null.
  const m = ast(`${V}plot match T.A { A -> 1\nB -> 2\nC -> 3 }`).stmts[1].exprs[0];
  assert.equal(m.kind, 'Match');
  for (const arm of m.arms) {
    assert.equal(arm.patterns.length, 1, 'un motif simple reste une liste à un élément');
    assert.equal(arm.guard, null, 'pas de garde ⇒ null');
  }
  // et la grammaire n'a pas volé la flèche à la garde : `A if c -> e` garde SES deux moitiés
  const g = ast(`${V}plot match T.A { A if 1 > 0 -> 1\n_ -> 2 }`).stmts[1].exprs[0];
  assert.equal(g.arms[0].guard.kind, 'Binary', 'la garde est la comparaison, pas une flèche');
  assert.equal(g.arms[0].body.kind, 'Number', 'le corps est bien après la flèche');
  assert.ok(treeToString(`${V}plot match T.A { A if 1 > 0 -> 1\n_ -> 2 }`, parse(`${V}plot match T.A { A if 1 > 0 -> 1\n_ -> 2 }`).tree).includes('ARROW'),
    'la flèche du bras est bien un ARROW du bras');
});
