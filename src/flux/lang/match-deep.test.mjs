// src/flux/lang/match-deep.test.mjs — F sceau β : les MOTIFS PROFONDS (`W(A)`, `V(W(B))`),
// le TÉMOIN dans [ErrTotalMatch], et la doctrine na-de-charge.
//
// Les lois, et leurs raisons :
//   • TOTALITÉ HYBRIDE — un ctor absent EN BLOC garde le message historique (liste) ; un
//     trou PROFOND parle par TÉMOIN (« motif non couvert : « W(B) » ») ; le na RACINE garde
//     son émission historique. Les trois ne se marchent jamais dessus.
//   • DOCTRINE NA-DE-CHARGE (miroir R9) : le maybeNa d'infer est une provenance STATIQUE —
//     non trackée dans les charges. Le gate crédite la STRUCTURE (W(A)+W(B)+Z est TOTAL) ;
//     le na de charge résiduel PROPAGE (défaut na de chaîne), ou se fait prendre par un
//     bras `na` de profondeur — légal, EFFECTIF au runtime, non crédité (classe des gardes).
//   • LE PIÈGE TAG-CONSTANT (handoff §3) : « tag matche ⇒ motif matche » est FAUX en
//     profondeur — un scrutinee à tag statique garde ses tests de charge au runtime.
//   • I7 : les valeurs profondes sont BYTE-IDENTIQUES interp ≡ wasm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { compileDagWasm } from './wasm.ts';

const IN = 'variant In { A | B }\n';
const OUT = `${IN}variant Out { W(i: In) | Z }\n`;
const W = 'variant W { S(x: num) | N }\n';
const ast = (src) => {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse errors in ${JSON.stringify(src)}`);
  return lowerProgram(src, tree);
};
const errs = (src) => inferProgram(ast(src)).diagnostics.filter((d) => d.severity === 'error');
const codes = (src) => errs(src).map((d) => d.code);
const msg = (src) => errs(src).map((d) => d.message).join(' | ');
/** valeurs du 1er sink sur 2 barres (close = [2, 0]) à l'interp, PLUS le différentiel
 * interp ≡ wasm embarqué du compilateur (c.ok = byte-identité — le patron I7 maison). */
function run2(src, bars = { close: [2, 0] }) {
  const prog = ast(src);
  const inf = inferProgram(prog);
  assert.deepEqual(inf.diagnostics.filter((d) => d.severity === 'error'), [], `infer errors in ${JSON.stringify(src)}`);
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, `lowering: ${JSON.stringify(res.unsupported)}`);
  const col = (k) => Float64Array.from(bars[k] ?? [0, 0]);
  const cols = { time: col('time'), open: col('open'), high: col('high'), low: col('low'), close: col('close'), volume: col('volume') };
  const vi = runDag(res.dag, cols).sinks[0].columns[0];
  const c = compileDagWasm(res.dag, { capacity: 256 });
  assert.ok(c.ok, `I7 ROUGE (interp ≢ wasm) : ${c.error}\n${src}`);
  assert.equal(c.optDiag, undefined, `l’optimiseur a divergé (fallback O0 masqué) : ${c.optDiag}\n${src}`);
  return [vi[0], vi[1]];
}

// ── TOTALITÉ : la cascade hybride ───────────────────────────────────────────

test('F-β/L1 — le TÉMOIN profond : un ctor partiellement couvert parle par motif, pas par liste', () => {
  // W présent mais troué ⇒ témoin W(B) (jamais « constructeurs manquants : W »)
  assert.match(msg(`${OUT}plot match Out.Z { W(A) -> 1\nZ -> 3 }`), /motif non couvert : « W\(B\) »/);
  // ctor absent EN BLOC ⇒ la LISTE historique, à l'octet
  assert.match(msg(`${OUT}plot match Out.Z { W(A) -> 1\nW(B) -> 2 }`), /constructeurs manquants : Z \(ajouter les bras ou un « _ »\)/);
  // les deux à la fois ⇒ la liste d'abord (cascade : on répare l'absent, PUIS le trou parle)
  assert.match(msg(`${OUT}plot match Out.Z { W(A) -> 1 }`), /constructeurs manquants : Z/);
  // structure complète ⇒ TOTAL (doctrine na-de-charge : W(na) n'est PAS exigé — R9)
  assert.deepEqual(codes(`${OUT}plot match Out.Z { W(A) -> 1\nW(B) -> 2\nZ -> 3 }`), []);
  // W(_) et W(v) couvrent tout W d'un coup
  assert.deepEqual(codes(`${OUT}plot match Out.Z { W(_) -> 1\nZ -> 3 }`), []);
  assert.deepEqual(codes(`${OUT}plot match Out.Z { W(v) -> 1\nZ -> 3 }`), []);
  // un bras profond GARDÉ n'apporte aucune ligne : le témoin le redemande (sans hint — un
  // match TOUT-gardé n'a aucune ligne du tout, donc l'émission-liste prime toujours : le
  // hint « tous gardés » ne ride jamais sur le témoin, par construction)
  assert.match(msg(`${OUT}plot match Out.Z { W(A) if close > 0 -> 1\nW(B) -> 2\nZ -> 3 }`), /motif non couvert : « W\(A\) »/);
  assert.match(msg(`${OUT}plot match Out.Z { W(A) if close > 0 -> 1\nW(B) if close > 0 -> 2\nZ if close > 0 -> 3 }`), /constructeurs manquants : W, Z.*tous les bras sont GARDÉS/s);
});

test('F-β/L2 — trois niveaux : le témoin descend (« V(W(B)) »), et la totalité y monte', () => {
  const TOP = `${OUT}variant Top { V(o: Out) | E }\n`;
  assert.match(msg(`${TOP}plot match Top.E { V(W(A)) -> 1\nV(Z) -> 3\nE -> 4 }`), /motif non couvert : « V\(W\(B\)\) »/);
  assert.deepEqual(codes(`${TOP}plot match Top.E { V(W(A)) -> 1\nV(W(B)) -> 2\nV(Z) -> 3\nE -> 4 }`), []);
  assert.deepEqual(codes(`${TOP}plot match Top.E { V(W(_)) -> 1\nV(Z) -> 3\nE -> 4 }`), []);
});

test('F-β/L3 — na RACINE : l’émission historique prime sur le témoin (jamais « na » en témoin racine)', () => {
  const M = `${OUT}x = if close > 0 then Out.W(In.A) else na\n`;
  assert.match(msg(`${M}plot match x { W(_) -> 1\nZ -> 3 }`), /le scrutinee peut valoir na — ajouter un bras « na »/);
  assert.deepEqual(codes(`${M}plot match x { W(_) -> 1\nZ -> 3\nna -> 0 }`), []);
  // et le trou PROFOND se signale AVANT le na racine (l'ordre historique des émissions)
  assert.match(msg(`${M}plot match x { W(A) -> 1\nZ -> 3\nna -> 0 }`), /motif non couvert : « W\(B\) »/);
});

// ── VALEURS : profond, byte-identique, et le piège tag-constant ─────────────

test('F-β/L4 — les valeurs profondes suivent la branche, interp ≡ wasm', () => {
  const X = `${OUT}x = if close > 0 then Out.W(In.A) else Out.W(In.B)\n`;
  assert.deepEqual(run2(`${X}plot match x { W(A) -> 1\nW(B) -> 2\nZ -> 3 }`), [1, 2]);
  // la LIAISON profonde extrait la charge — et un match imbriqué la re-discrimine
  assert.deepEqual(run2(`${X}plot match x { W(i) -> match i { A -> 10\nB -> 20 }\nZ -> 0 }`), [10, 20]);
  // fallthrough profond : W(B) refusé à la barre 0 ? non — A matche ; à la barre 1, B saute W(A)
  assert.deepEqual(run2(`${X}plot match x { W(B) -> 2\nW(w) -> 9\nZ -> 0 }`), [9, 2]);
  // garde × profondeur : la garde voit la liaison profonde
  const Y = `${W}y = if close > 0 then 7 else 3\nx = W.S(y)\n`;
  assert.deepEqual(run2(`${Y}plot match x { S(v) if v > 5 -> v\nS(v) -> 0 - v\nN -> 0 }`), [7, -3]);
});

test('F-β/L5 — LE PIÈGE TAG-CONSTANT : tag statique, charge runtime — les tests de charge restent', () => {
  // scrutinee à tag STATIQUE W mais charge PAR-BARRE : le pli const-tag ne doit pas avaler W(A)/W(B)
  const X = `${OUT}i = if close > 0 then In.A else In.B\nx = Out.W(i)\n`;
  assert.deepEqual(run2(`${X}plot match x { W(A) -> 1\nW(B) -> 2\nZ -> 3 }`), [1, 2]);
  // et le pli reste ACQUIS quand le motif est plat (zéro nœud runtime — même valeur)
  assert.deepEqual(run2(`${OUT}plot match Out.W(In.B) { W(A) -> 1\nW(B) -> 2\nZ -> 3 }`), [2, 2]);
});

test('F-β/L6 — na DE CHARGE : non crédité par le gate, EFFECTIF au runtime (miroir R9)', () => {
  // y maybe-na ⇒ la charge porte na à la barre 1 ; le bras S(na) le PREND (uncredited mais réel)
  const Y = `${W}y = if close > 0 then 7 else na\nx = W.S(y)\n`;
  assert.deepEqual(run2(`${Y}plot match x { S(na) -> 0 - 1\nS(v) -> v\nN -> 0 }`), [7, -1]);
  // sans bras na de charge : S(v) LIE le na (une liaison couvre tout) — la valeur propage na,
  // exactement la doctrine résiduelle R9
  assert.deepEqual(run2(`${Y}plot match x { S(v) -> v\nN -> 0 }`), [7, NaN]);
  // et l'exhaustivité n'exige JAMAIS S(na) : structure seule
  assert.deepEqual(codes(`${Y}plot match x { S(v) -> v\nN -> 0 }`), []);
});

// ── PROFONDEUR : les refus, aux mêmes remèdes qu'à la racine ────────────────

test('F-β/L7 — la lecture sémantique §4.1.2 s’applique à CHAQUE profondeur', () => {
  const U = 'variant U { X }\n';
  // étranger à profondeur = motif MORT, nommé
  assert.match(msg(`${U}${OUT}plot match Out.Z { W(X) -> 1\nW(w) -> 2\nZ -> 3 }`), /« X » n’est pas un constructeur de In/);
  // sur-arité à profondeur (R6)
  assert.match(msg(`${OUT}plot match Out.Z { W(A(v)) -> 1\nW(w) -> 2\nZ -> 3 }`), /« A » attend 0 charge\(s\) — motif à 1 liaisons/);
  // F2 à profondeur : un ctor à charge écrit NU n'est jamais un attrape-tout silencieux
  const T2 = `${OUT}variant Top { V(o: Out) | E }\n`;
  assert.match(msg(`${T2}plot match Top.E { V(W) -> 1\nV(Z) -> 3\nE -> 4 }`), /« W » attend 1 charge\(s\) — écrire « W\(x0\) »/);
  // record-motif sur une charge non-record : le refus destructure, nommé
  assert.match(msg(`${OUT}plot match Out.Z { W({ h }) -> 1\nW(w) -> 2\nZ -> 3 }`), /destructuration d’un non-record \(In\)/);
  // motif ctor sur une charge SCALAIRE
  assert.match(msg(`${W}${IN}plot match W.N { S(A(x)) -> 1\nS(v) -> 2\nN -> 3 }`), /motif constructeur sur une charge/);
});

test('F-β/L8 — un motif profond MORT ne compte pas : la totalité reste exigée', () => {
  const U = 'variant U { X }\n';
  // W(X) est mort ⇒ W n'est couvert par personne… mais W a une ligne ? NON — bras mort, zéro ligne.
  const out = errs(`${U}${OUT}plot match Out.Z { W(X) -> 1\nZ -> 3 }`);
  assert.ok(out.some((d) => d.code === 'ErrArg' && /« X »/.test(d.message)), 'le mort est nommé');
  assert.ok(out.some((d) => d.code === 'ErrTotalMatch'), 'et il ne couvre RIEN');
});

// ── E levée × profondeur (le complément des lois match-guards) ──────────────

test('F-β/L9 — alternance × profondeur : des alternatives PROFONDES s’unifient et se déplient', () => {
  // alternatives profondes sans liaison : W(A) | Z
  const X = `${OUT}x = if close > 0 then Out.W(In.A) else Out.Z\n`;
  assert.deepEqual(run2(`${X}plot match x { W(A) | Z -> 1\nW(B) -> 2 }`), [1, 1]);
  assert.deepEqual(run2(`${X}plot match x { W(B) | Z -> 2\nW(w) -> 9 }`), [9, 2]);
  // la totalité voit CHAQUE alternative comme sa ligne : W(A)|Z laisse W(B) découvert
  assert.match(msg(`${OUT}plot match Out.Z { W(A) | Z -> 1 }`), /motif non couvert : « W\(B\) »/);
});

// ── Q4b — le ctor QUALIFIÉ en motif (`T.A`, `W.S(v)`, `W(In.A)`) ────────────

test('Q4b — le qualifié matche : nullaire, à charge, en profondeur, en alternance', () => {
  const T = 'variant T { A | B }\n';
  const WV = 'variant W { S(x: num) | N }\n';
  assert.deepEqual(run2(`${T}x = if close > 0 then T.A else T.B\nplot match x { T.A -> 1\nT.B -> 2 }`), [1, 2]);
  assert.deepEqual(run2(`${WV}x = if close > 0 then W.S(7) else W.N\nplot match x { W.S(v) -> v\nW.N -> 0 }`), [7, 0]);
  assert.deepEqual(run2(`${OUT}x = if close > 0 then Out.W(In.A) else Out.W(In.B)\nplot match x { W(In.A) -> 1\nW(In.B) -> 2\nZ -> 3 }`), [1, 2]);
  assert.deepEqual(run2(`${T}x = if close > 0 then T.A else T.B\nplot match x { T.A | B -> 1 }`), [1, 1]);
  // et le qualifié nullaire NU est un ctor, jamais une liaison silencieuse
  assert.deepEqual(codes(`${T}plot match T.A { T.A -> 1\nT.B -> 2 }`), []);
});

test('Q4b — les refus : qualifieur ÉTRANGER (nommé QUALIFIÉ, zéro couverture), F2 sur le nu-à-charge', () => {
  const T = 'variant T { A | B }\n';
  const WV = 'variant W { S(x: num) | N }\n';
  const U = 'variant U { X }\n';
  const out = errs(`${T}${U}plot match T.A { U.X -> 1\nB -> 2 }`);
  assert.ok(out.some((d) => /« U\.X » n’est pas un constructeur de T/.test(d.message)), 'le refus porte le nom QUALIFIÉ');
  assert.ok(out.some((d) => d.code === 'ErrTotalMatch' && /manquants : A/.test(d.message)), 'le refusé ne couvre RIEN (A manque encore)');
  // F2 : `W.S` nu (ctor à charge) — le remède est QUALIFIÉ lui aussi
  assert.match(msg(`${WV}plot match W.S(1) { W.S -> 1\nN -> 0 }`), /« W\.S » attend 1 charge\(s\) — écrire « W\.S\(x0\) »/);
  // et en PROFONDEUR : le qualifieur étranger est un motif mort nommé
  assert.match(msg(`${U}${OUT}plot match Out.Z { W(U.X) -> 1\nW(w) -> 2\nZ -> 3 }`), /« U\.X » n’est pas un constructeur de In/);
});

// ── G2 — le RECORD en charge (C29 : `record { … }` inline ou nommé) : la moitié
// record-à-profondeur, prouvée depuis la SOURCE (elle ne l'avait jamais été — la
// revendication « inatteignable » du sceau β sondait la mauvaise syntaxe). ─────

test('G2 — record en charge : destructuration à profondeur, inline C29 et nommé, valeurs par champ', () => {
  const INL = 'variant P { Pt(r: record { h: num, l: num }) | Zero }\n';
  assert.deepEqual(run2(`${INL}plot match P.Pt({ h: 5, l: 2 }) { Pt({ h, l }) -> h - l\nZero -> 0 }`), [3, 3]);
  const NMD = 'record R { h: num, l: num }\nvariant P { Pt(r: R) | Zero }\n';
  assert.deepEqual(run2(`${NMD}plot match P.Pt({ h: 5, l: 2 }) { Pt({ h, l }) -> h - l\nZero -> 0 }`), [3, 3]);
  // champs PARTIELS : on ne lie que ce qu'on nomme
  assert.deepEqual(run2(`${INL}plot match P.Pt({ h: 5, l: 2 }) { Pt({ h }) -> h\nZero -> 0 }`), [5, 5]);
});

test('G2 — le na ride PAR CHAMP (D4) : un champ na traverse la destructuration profonde', () => {
  const INL = 'variant P { Pt(r: record { h: num, l: num }) | Zero }\n';
  const src = `${INL}x = if close > 0 then 5 else na\nplot match P.Pt({ h: x, l: 2 }) { Pt({ h, l }) -> h - l\nZero -> 0 }`;
  assert.deepEqual(run2(src), [3, NaN]);
});

test('G2 — les refus à profondeur : champ inconnu nommé, record-motif irréfutable = total', () => {
  const INL = 'variant P { Pt(r: record { h: num, l: num }) | Zero }\n';
  assert.match(msg(`${INL}plot match P.Pt({ h: 1, l: 2 }) { Pt({ zz }) -> 1\nZero -> 0 }`), /champ « zz » absent du record/);
  // un motif record est IRRÉFUTABLE : Pt({ h }) couvre tout Pt — la totalité n'exige rien de plus
  assert.deepEqual(codes(`${INL}plot match P.Zero { Pt({ h }) -> 1\nZero -> 0 }`), []);
});

// ── W — [WarnDeadArm] : la redondance, jugée dans l'espace RUNTIME ──────────

const warns = (src) => inferProgram(ast(src)).diagnostics.filter((d) => d.severity === 'warning' && d.code === 'WarnDeadArm').map((d) => d.message);

test('W — les morts warnent : « _ » écran, doublon, branche d’alternance couverte, profond', () => {
  const T = 'variant T { A | B }\n';
  assert.match(warns(`${T}plot match T.A { _ -> 1\nA -> 2 }`).join(''), /« A » est déjà couvert/);
  assert.match(warns(`${T}plot match T.A { A -> 1\nA -> 2\nB -> 3 }`).join(''), /« A »/);
  assert.match(warns(`${T}plot match T.A { A | B -> 1\nB -> 2\n_ -> 9 }`).join(''), /« B »/);
  assert.match(warns(`${OUT}plot match Out.Z { W(_) -> 1\nW(In.A) -> 2\nZ -> 3 }`).join(''), /« W\(A\) »/);
});

test('W — les protégés ne warnent JAMAIS : « _ » défensif, bras na-résiduel (R9), bras gardé, match non-total', () => {
  const T = 'variant T { A | B }\n';
  assert.deepEqual(warns(`${T}plot match T.A { A -> 1\nB -> 2\n_ -> 9 }`), [], 'le « _ » défensif attrape le na runtime — vivant');
  assert.deepEqual(warns('variant W { S(x: num) | N }\ny = if close > 0 then 7 else na\nplot match W.S(y) { S(na) -> -1\nS(v) -> v\nN -> 0 }'), [], 'le bras na de charge est EFFECTIF au runtime (R9) — vivant');
  assert.deepEqual(warns(`${T}plot match T.A { A if close > 0 -> 1\nA -> 2\nB -> 3 }`), [], 'un bras gardé n’est jamais mort (la garde est une donnée)');
  assert.deepEqual(warns(`${T}plot match T.A { _ -> 1\nA -> 2\nB -> 3 }`.replace('\nB -> 3', '')), warns(`${T}plot match T.A { _ -> 1\nA -> 2 }`), 'cohérence');
  // non-total ⇒ les émissions d'erreur retournent AVANT : zéro bruit de redondance
  assert.deepEqual(warns(`${T}plot match T.A { _ -> 1\nA if close > 0 -> 2 }`.replace('_ -> 1\n', '')), []);
});

// ── [R28] : la base de chaîne n'élide jamais un TEST ; un nom-ctor nu ne LIE jamais ──

test('[R28]/F1 — charge na (warm-up) : plus jamais le corps CONCRET du dernier bras écrit — na, quel que soit l\'ORDRE', () => {
  // avant : b0 (charge na) rendait le corps du DERNIER bras W écrit — 20 ou 10 selon
  // l'ordre (deux programmes sémantiquement identiques divergeaient, byte-identiques au cas
  // concret légitime, sans drapeau) ; le gate d'exhaustivité crédite la STRUCTURE, jamais
  // le na de charge (nonExhaustiveWitness) — le trou assumé rend na. M-R28-CHAINBASE.
  const prog = (arms) => `${OUT}i = if close > 12.0 then In.A else na\nx = Out.W(i)\nplot match x { ${arms} }`;
  const [a0, a1] = run2(prog('W(A) -> 10\nW(B) -> 20\nZ -> 30'), { close: [2, 13] });
  const [b0, b1] = run2(prog('W(B) -> 20\nW(A) -> 10\nZ -> 30'), { close: [2, 13] });
  assert.ok(Number.isNaN(a0) && Number.isNaN(b0), `charge na → na dans les DEUX ordres (reçu ${a0} / ${b0})`);
  assert.equal(a1, 10, 'concret A intact'); assert.equal(b1, 10, 'concret A intact (ordre inversé)');
  const [c0] = run2(prog('W(A) -> 10\nW(B) -> 20\nW(na) -> 99\nZ -> 30'), { close: [2, 13] });
  assert.equal(c0, 99, 'un bras W(na) EXPLICITE reprend le trou');
  // non-surpoison : W(v) (charge-liaison, résiduel NUL) plie encore — une liaison couvre
  // TOUT, na compris ; le pli de base reste le chemin historique à l'octet
  const [d0, d1] = run2(prog('W(A) -> 10\nW(v) -> 20\nZ -> 30'), { close: [2, 13] });
  assert.equal(d0, 20, 'liaison couvre le na'); assert.equal(d1, 10, 'A prioritaire');
});

test('[R28]/F2 — un ctor ÉTRANGER À CHARGE écrit nu n\'est JAMAIS une liaison silencieuse (toute arité, toute profondeur)', () => {
  // le filtre « … && payload.length === 0 » des deux sites de lecture §4.1.2 laissait le
  // quadrant étranger-À-charge devenir une liaison irréfutable SILENCIEUSE : bras suivants
  // morts + ErrTotalMatch supprimé (le match se croyait exhaustif). M-R28-CTORARITY-A/B.
  const XTRA = `${OUT}variant Other { P(x: num) | Q }\n`;
  const M = (arms) => `${XTRA}o = if close > 12.0 then Out.W(In.A) else Out.Z\nplot match o { ${arms} }`;
  assert.match(msg(M('Q -> 99\nW(a) -> 10\nZ -> 30')), /n['’]est pas un constructeur/);
  assert.match(msg(M('W -> 99\nZ -> 30')), /attend 1 charge/);
  assert.match(msg(M('P -> 99\nW(a) -> 10\nZ -> 30')), /n['’]est pas un constructeur/);
  assert.ok(errs(M('W(P) -> 99\nW(a) -> 10\nZ -> 30')).length > 0, 'prof. 1 : W(P) nu → diagnostic');
  const deep = `${XTRA}variant Big { V(o2: Out) | E }\nb = if close > 12.0 then Big.V(Out.W(In.A)) else Big.V(Out.Z)\nplot match b { V(W(P)) -> 99\nV(W(a)) -> 10\nV(Z) -> 30\nE -> 5 }`;
  assert.ok(errs(deep).length > 0, 'prof. 3 : V(W(P)) nu → diagnostic');
  assert.deepEqual(codes(M('W(inner) -> 10\nZ -> 30')), [], 'non-surrejet : liaison MINUSCULE inchangée');
});

test('[R29]/F1 — tag RUNTIME : le pli de base est interdit dès qu\'un bras vivant teste une charge — na, ordre-indépendant', () => {
  // R28 ne regardait que le bras PLIÉ : un dernier bras NULLAIRE pliait quand même (test de
  // tag élidé) et servait son corps à la charge na que les résiduels ABSORBANTS des autres
  // bras venaient de rater — verdict concret d'un ctor que la valeur N'EST PAS (tag mesuré
  // = W, corps de Z servi), dépendant de l'ORDRE, route @clock (warm-up MTF sans na
  // littéral). M-R29-CHAINBASE2 ; M-R29-CHAINBASE2-BIND (l'arg de W(A) porte tag 'bind' à
  // l'AST — un prédicat na|ctor seul ne discrimine PAS : la lecture §4.1.2 du nom nu est
  // OBLIGATOIRE dans argTests — c'est le mutant qui survit à une sonde naïve).
  const RT = (arms) => `${OUT}i = if close > 12.0 then In.A else na\nx = if close > 25.0 then Out.Z else Out.W(i)\nplot match x { ${arms} }`;
  for (const arms of ['W(A) -> 10\nW(B) -> 20\nZ -> 30', 'Z -> 30\nW(A) -> 10\nW(B) -> 20', 'W(A) -> 10\nZ -> 30\nW(B) -> 20']) {
    const [b0, b1] = run2(RT(arms), { close: [2, 30] });
    assert.ok(Number.isNaN(b0), `charge na sous tag runtime → na (« ${arms.split('\n')[0]} » en tête — reçu ${b0})`);
    assert.equal(b1, 30, 'Z concret intact');
  }
  const [a0, a1] = run2(RT('W(A) -> 10\nW(B) -> 20\nZ -> 30'), { close: [13, 2] });
  assert.equal(a0, 10, 'W(A) concret intact'); assert.ok(Number.isNaN(a1), 'trou en 2e barre aussi');
  // non-surpoison : W(v) liaison (AUCUN test de charge dans la chaîne) → le pli reste légal
  const [v0, v1] = run2(`${OUT}i = if close > 12.0 then In.A else na\nx = if close > 25.0 then Out.Z else Out.W(i)\nplot match x { W(v) -> 20\nZ -> 30 }`, { close: [2, 30] });
  assert.equal(v0, 20, 'liaison couvre W(na)'); assert.equal(v1, 30, 'Z');
  // tag CONST : pli historique intact (loi [R28] inchangée à l'octet)
  const [c0, c1] = run2(`${OUT}i = if close > 12.0 then In.A else na\nx = Out.W(i)\nplot match x { W(A) -> 10\nW(B) -> 20\nZ -> 30 }`, { close: [2, 13] });
  assert.ok(Number.isNaN(c0), 'tag const : charge na → na'); assert.equal(c1, 10, 'concret');
});
