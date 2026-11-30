// src/flux/lang/fns.test.mjs — P1-a : fonctions PREMIÈRE CLASSE à l'étage statique
// (DESIGN-flux-first-class-fns §2/§7 ; contrat d'implémentation scratchpad P1a-design.md).
//
// Les lois, et leurs raisons :
//   • ACCEPTATION × RUNTIME — chaque forme de valeur-fonction (lambda liée, réf-de-def nue,
//     if-fonction, combinateur, curry, param-HOF) × chaque position fn-capable, PROUVÉE par
//     les octets (run2 = interp + différentiel I7 wasm embarqué). Jamais un « ça type ».
//   • REFUS NOMMÉS (§7.2) — une fonction n'est JAMAIS une donnée : chaque position donnée
//     refuse avec remède. Un join → ⊤ muet serait la classe anti-diagnostic.
//   • OCCURS-CHECK (§7.1) — omega/Y/auto-application refusés [ErrTotalRec], AVEC témoin ;
//     le plafond de profondeur et le budget d'expansion NOMMENT les pathologies.
//   • CAPTURE (D-A3) — SNAPSHOT lexical à la création : le re-bind est invisible, le
//     pare-feu TRAVERSE, sv/live RIDENT, les clés meas ne collisionnent jamais (D-A7).
//   • ÉQUIVALENCE/CSE — `map(v, f)` ≡ `map(v, (x) -> corps)` ≡ placeholder : mêmes nœuds
//     (le hash-consing unifie les instanciations — l'effacement est TOTAL, zéro moteur).
//   • MIROIR infer ⟺ dag — jamais une divergence accept/unsup (la classe F1/F2) ; les
//     ceintures dag-forcé rendent unsup, jamais un crash ni un abaissement silencieux.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux, presentableParseErrors } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { compileDagWasm } from './wasm.ts';

const ast = (src) => {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse errors in ${JSON.stringify(src)}`);
  return lowerProgram(src, tree);
};
const errs = (src) => inferProgram(ast(src)).diagnostics.filter((d) => d.severity === 'error');
const codes = (src) => errs(src).map((d) => d.code);
const msg = (src) => errs(src).map((d) => d.message).join(' | ');
const allDiag = (src) => { const { tree: t } = parseFlux(src); return inferProgram(lowerProgram(src, t)).diagnostics; };
const clean = (src) => assert.deepEqual(errs(src).map((d) => `${d.code}: ${d.message}`), [], src);
/** valeurs du 1er sink sur 2 barres (close = [2, 8]) à l'interp, PLUS le différentiel
 * interp ≡ wasm embarqué du compilateur (c.ok = byte-identité — le patron I7 maison). */
function run2(src, bars = { close: [2, 8] }) {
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
/** run2 à N barres — rend la COLONNE entière du 1er sink (null→NaN normalisé), différentiel
 * I7 embarqué (lois @clock R6). */
function run2n(src, bars) {
  const prog = ast(src);
  const inf = inferProgram(prog);
  assert.deepEqual(inf.diagnostics.filter((d) => d.severity === 'error'), [], `infer errors in ${JSON.stringify(src)}`);
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, `lowering: ${JSON.stringify(res.unsupported)}`);
  const n = (bars.close ?? bars.time).length;
  const col = (k) => Float64Array.from(bars[k] ?? new Array(n).fill(0));
  const cols = { time: col('time'), open: col('open'), high: col('high'), low: col('low'), close: col('close'), volume: col('volume') };
  const vi = runDag(res.dag, cols).sinks[0].columns[0];
  const c = compileDagWasm(res.dag, { capacity: 256 });
  assert.ok(c.ok, `I7 ROUGE (interp ≢ wasm) : ${c.error}\n${src}`);
  return Array.from(vi);
}

/** le dag d'un programme infer-CLEAN — pour les lois de CSE/effacement (comptes de nœuds). */
function dagOf(src) {
  const prog = ast(src);
  const inf = inferProgram(prog);
  assert.deepEqual(inf.diagnostics.filter((d) => d.severity === 'error'), [], src);
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, `lowering: ${JSON.stringify(res.unsupported)}`);
  return res.dag;
}
/** dag-FORCÉ : abaisser un programme REFUSÉ par l'infer — la ceinture doit rendre unsup
 * (null + messages), JAMAIS un crash ni un dag silencieux. */
function forcedUnsup(src) {
  const prog = ast(src);
  const inf = inferProgram(prog);
  assert.ok(inf.diagnostics.some((d) => d.severity === 'error'), `dag-forcé exige un programme REFUSÉ : ${src}`);
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag, null, `dag-forcé : l'abaissement devait unsupper, il a produit un dag\n${src}`);
  return [...res.unsupported.map((u) => u.what), ...res.diagnostics.map((d) => d.message)].join(' | ');
}
/** la surface infer-CLEAN + dag-unsup NOMMÉ — le patron du jumeau données A11 (décimal sous
 * cond runtime) : symétrique, fail-closed, pré-existant côté données. */
function forcedUnsupInferClean(src) {
  const prog = ast(src);
  const inf = inferProgram(prog);
  assert.deepEqual(inf.diagnostics.filter((d) => d.severity === 'error'), [], `infer devait être CLEAN : ${src}`);
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag, null, `le dag devait unsupper (miroir du jumeau données)\n${src}`);
  return res.unsupported.map((u) => u.what).join(' | ');
}

// ═══ A. ACCEPTATION × RUNTIME (chaque cellule prouvée par les octets, I7 embarqué) ═══

test('FN-A1 — lambda LIÉE appliquée : f = (x) -> x*2 ; f(close)', () => {
  assert.deepEqual(run2('double = (x) -> x * 2\nplot double(close)'), [4, 16]);
});

test('FN-A2 — réf-de-def NUE en position HO (vec.map) — §2.2, zéro syntaxe neuve', () => {
  // window : [0] = ancien (na au warm-up), [1] = la barre courante
  assert.deepEqual(run2('def tenX(x) = x * 10\nw = window(close, 2)\nplot vec.map(w, tenX)[1]'), [20, 80]);
});

test('FN-A3 — if-fonction (sel) : la SÉLECTION est runtime, elle FLIPPE par barre', () => {
  // bar0 : close=2 ≤ 5 → h (−100) ; bar1 : close=8 > 5 → g (+100)
  assert.deepEqual(run2('g = (x) -> x + 100\nh = (x) -> x - 100\nf = if close > 5 then g else h\nplot f(close)'), [-98, 108]);
});

test('FN-A4 — combinateur utilisateur (def → lam) + curry : addK(7)(close)', () => {
  assert.deepEqual(run2('def addK(k) = (x) -> x + k\nplot addK(7)(close)'), [9, 15]);
});

test('FN-A5 — param-HOF d’un def : applyTwice(f, x) = f(f(x))', () => {
  assert.deepEqual(run2('def twice(f, x) = f(f(x))\ninc = (a) -> a + 1\nplot twice(inc, close)'), [4, 10]);
});

test('FN-A6 — composition par fn-args : compose(inc, dbl)(close) = inc(dbl(x))', () => {
  assert.deepEqual(run2('def compose(f, g) = (x) -> f(g(x))\ninc = (a) -> a + 1\ndbl = (a) -> a * 2\nplot compose(inc, dbl)(close)'), [5, 17]);
});

test('FN-A7 — curry INLINE anonyme (1 étage d’application immédiate) : ((a) -> (b) -> a*b)(3)(close)', () => {
  assert.deepEqual(run2('plot ((a) -> (b) -> a * b)(3)(close)'), [6, 24]);
});

test('FN-A8 — sel-CALLEE à branches combinateur : (if c then mkA(10) else mkB(10))(close)', () => {
  assert.deepEqual(run2('def mkA(k) = (x) -> x + k\ndef mkB(k) = (x) -> x - k\nplot (if close > 5 then mkA(10) else mkB(10))(close)'), [-8, 18]);
});

test('FN-A9 — valeur-fonction aux formes KERNEL plates : fold / scan / loop', () => {
  assert.deepEqual(run2('w = window(close, 2)\nsum2 = (a, b) -> a + b\nplot fold(w, 0, sum2)'), [NaN, 10]);
  assert.deepEqual(run2('step = (prev) -> nz(prev, 0) + close\nplot scan(na, step)'), [2, 10]);
  assert.deepEqual(run2('inc = (p) -> p + 1\nplot loop(3, close, inc)'), [5, 11]);
});

test('FN-A10 — curry à position HO : vec.map(w, ((a) -> (b) -> a + b)(100))', () => {
  assert.deepEqual(run2('w = window(close, 2)\nplot vec.map(w, ((a) -> (b) -> a + b)(100))[1]'), [102, 108]);
});

test('FN-A11 — sel à position HO : vec.map(w, if c then g else h)', () => {
  assert.deepEqual(run2('g = (x) -> x * 2\nh = (x) -> x * 3\nw = window(close, 2)\nplot vec.map(w, if close > 5 then g else h)[0]'), [NaN, 4]);
});

test('FN-A12 — étiquettes sur une lambda liée (lambda ≡ def local, résolution D14)', () => {
  assert.deepEqual(run2('f = (a, b) -> a - b\nplot f(b: 1, a: close)'), [1, 7]);
});

test('FN-A13 — Let-expression et BlockExpr lient des fonctions (portées scopées)', () => {
  assert.deepEqual(run2('plot let f = (x) -> x * 2 in f(close)'), [4, 16]);
  assert.deepEqual(run2('y = { f = (x) -> x + 5; f(close) }\nplot y', { close: [2, 8] }), [7, 13]);
});

test('FN-A14 — réf-de-def nue comme ARG de def (params-HOF) + à CHAQUE position vec.*', () => {
  const W = 'def isPos(x) = x > 0\ndef dbl(x) = x * 2\nw = window(close, 2)\n';
  // where GARDE PAR SLOT (select el/na) : bar1 w = [2, -8] → [2, na] → [1] = na
  assert.deepEqual(run2(`${W}plot vec.where(w, isPos)[1]`, { close: [2, -8] }), [2, NaN]);
  assert.deepEqual(run2(`${W}plot vec.where(w, isPos)[0]`, { close: [2, 8] }), [NaN, 2]);
  assert.deepEqual(run2(`${W}plot vec.findIndex(w, isPos)`), [1, 0]); // bar0 : slot0 na (pred faux), slot1 = close → 1
  assert.deepEqual(run2(`${W}plot vec.update(w, 0, dbl)[0]`), [NaN, 4]);
  assert.deepEqual(run2(`${W}plot vec.sortBy(w, dbl)[0]`), [2, 2]); // clés na en QUEUE : bar0 [na,2] trié → [2,na]
  assert.deepEqual(run2(`${W}plot fold(w, 0, (a, b) -> a + dbl(b))`), [NaN, 20]);
});

test('FN-A15 — le def qui REND une fonction se lie, se passe, se re-applique', () => {
  assert.deepEqual(run2('def mk(k) = (x) -> x + k\nf = mk(5)\ng = f\nplot g(close)'), [7, 13]);
});

test('FN-A16 — une chaîne CONST traverse une lambda (sv ride — clés series précises)', () => {
  // la clé statique traverse la capture : le lowering RÉSOUT series("BTC-USD") (aucun unsup
  // « clé dynamique ») — les colonnes hôte absentes du harnais rendent na, c'est la preuve
  // que la résolution a EU LIEU (une clé dynamique aurait unsuppé, run2 aurait échoué).
  assert.deepEqual(run2('mk = (k) -> series(k).close\nplot mk("BTC-USD")'), [NaN, NaN]);
});

test('FN-A17 — défauts de def : DONNÉE-littéral seulement (grammaire) — un défaut-lambda ne parse pas (consigné)', () => {
  assert.deepEqual(run2('def foo(x, f = 0) = x + f\nplot foo(close)'), [2, 8]); // témoin : défauts DONNÉE inchangés
  // `Param { Ident ("=" literal)? }` — un Arrow n'est pas un literal : le défaut-fonction
  // est HORS v1 par la grammaire même (design §2.4 « Param reste Ident (= literal)? ») ;
  // la position se sert par ARGUMENT (FN-I3). Consigné §7 as-built.
  const { errors } = parseFlux('def foo(x, f = (y) -> y * 3) = f(x)\nplot foo(close)');
  assert.ok(errors.length > 0, 'un défaut-lambda devrait être un refus de GRAMMAIRE (literal-only)');
});

// ═══ B. REFUS NOMMÉS (§7.2) — une fonction n'est JAMAIS une donnée ═══

test('FN-B1 — plot f : refus nommé avec remède', () => {
  assert.match(msg('f = (x) -> x\nplot f'), /valeur-FONCTION n'est pas traçable — l'appliquer d'abord/);
  assert.deepEqual(codes('f = (x) -> x\nplot f'), ['ErrPlot']);
});

test('FN-B2 — arithmétique et comparaisons sur fn : choke-point nommé', () => {
  assert.match(msg('f = (x) -> x\nplot f + 1'), /« \+ » sur une valeur-FONCTION/);
  assert.match(msg('f = (x) -> x\ng = (y) -> y\nplot f == g'), /l'égalité\/l'ordre de fonctions n'a pas de sens \(\[CmpEq\]/);
  assert.match(msg('f = (x) -> x\nplot f < close'), /\[CmpEq\]/);
});

test('FN-B3 — élément de vec / charge de variant : palier 2 nommé', () => {
  assert.match(msg('g = (x) -> x\nplot [g, g][0]'), /un élément de vec ne porte pas de FONCTION \(sélection runtime = palier 2/);
  assert.match(msg('variant V { C(p: num) }\ng = (x) -> x\nplot match V.C(1) { C(p) -> p }\nz = V.C(g)'), /n’est pas coercible|ne porte pas de FONCTION/);
});

test('FN-B4 — état : seed de scan refusé nommé', () => {
  assert.match(msg('g = (x) -> x\nplot scan(g, (p) -> nz(p, 0) + 1)'), /le seed de « scan » ne porte pas de FONCTION/);
});

test('FN-B5 — match sur une fn : refusé nommé (une fonction ne se discrimine pas)', () => {
  assert.match(msg('g = (x) -> x\nplot match g { _ -> 1 }'), /match sur une valeur-FONCTION/);
});

test('FN-B6 — if MIXTE fonction/donnée : nommé, jamais un join ⊤ muet', () => {
  assert.match(msg('g = (x) -> x\nf = if close > 0 then g else 2\nplot f(1)'), /if mixte fonction\/donnée/);
});

test('FN-B7 — appel d’une liaison DONNÉE : nommé ; l’anti-cascade tait le poison', () => {
  assert.match(msg('x = 2\nplot x(3)'), /« x » est lié à une DONNÉE \(lit\) — pas appelable/);
  // liaison déjà en erreur → l'appel se TAIT (anti-cascade : 1 seul diagnostic)
  assert.equal(errs('g = (x) -> x\nf = if close > 0 then g else 2\nplot f(1)').length, 1);
});

test('FN-B8 — arité et liaison D14 aux applies : messages nommés', () => {
  assert.match(msg('f = (a, b) -> a + b\nplot f(1)'), /argument manquant « b » de f/);
  assert.match(msg('f = (a) -> a\nplot f(1, 2)'), /« f » attend 1 argument\(s\)/);
  assert.match(msg('f = (a) -> a\nplot f(z: 1)'), /étiquette inconnue « z » de f/);
  assert.match(msg('def band2(a, b) = a + b\nw = window(close, 2)\nplot vec.map(w, band2)[0]'), /argument manquant « b » de band2/);
  // callee-EXPRESSION : la gate D16 (fname null) refuse l'étiquette EN AMONT — générique, positionnel
  assert.match(msg('g = (x) -> x\nh = (y) -> y\nplot (if close > 0 then g else h)(a: 1)'), /étiquette « a » sur/);
});

test('FN-B9 — pub/package sur une liaison-fonction : hors palier 1, nommé', () => {
  assert.match(msg('pub f = (x) -> x\nplot 1'), /« pub » sur une liaison-fonction : hors palier 1/);
});

test('FN-B10 — le refus historique des BUILTINS reste : x = log garde « il manque ses arguments »', () => {
  assert.match(msg('x = log\nplot x'), /« log » est une fonction — il manque ses arguments/);
  assert.match(msg('plot sma((a) -> a, 5)'), /./); // une lambda en position donnée d'un builtin = erreur (kind fn refusé)
});

test('FN-B11 — balayage anti-acceptation-silencieuse : fn aux positions donnée = TOUJOURS une erreur', () => {
  const F = 'f = (x) -> x\n';
  for (const p of [
    `${F}plot close[f]`, // index
    `${F}plot nz(f, 1)`, // remède-na
    `${F}plot f ?? 1`, // coalesce
    `${F}plot -f`, // neg
    `${F}plot not f`, // not
    `${F}plot sma(f, 5)`, // builtin data-param
    `${F}plot window(f, 4)[0]`, // window source
    `${F}plot math.log(f)`, // namespace math
    `${F}mark f`, // mark cond
    `${F}alert f`, // alert cond
    `${F}x = { a: f }\nplot x.a`, // record-lit (palier d : refus v1)
  ]) {
    assert.ok(errs(p).length > 0, `acceptation SILENCIEUSE d'une fn en position donnée :\n${p}`);
  }
});

// ═══ C. OCCURS-CHECK (§7.1) + bornes (§7.4) ═══

test('FN-C1 — omega : (x) -> x(x) auto-appliquée → [ErrTotalRec] témoin', () => {
  assert.match(msg('omega = (x) -> x(x)\nplot omega(omega)'), /récursion par VALEUR-fonction : cette lambda s'appliquerait pendant sa propre instanciation/);
  assert.deepEqual(codes('omega = (x) -> x(x)\nplot omega(omega)'), ['ErrTotalRec']);
});

test('FN-C2 — selfApp par DEF : def s(f) = f(f) ; s(s) → [ErrTotalRec] nommé fn-route', () => {
  assert.match(msg('def s(f) = f(f)\nplot s(s)'), /ErrTotalRec|récursion/);
  assert.ok(codes('def s(f) = f(f)\nplot s(s)').includes('ErrTotalRec'));
});

test('FN-C3 — récursion MUTUELLE par valeurs : a passe b, b re-applique a', () => {
  const src = 'def a(f, x) = f(a, x)\ndef b(g, x) = g(b, x)\nplot a(b, close)';
  assert.ok(codes(src).includes('ErrTotalRec'), msg(src));
});

test('FN-C4 — le Y-combinator est refusé (auto-application interne)', () => {
  const src = 'y = (f) -> ((x) -> f((v) -> x(x)(v)))((x) -> f((v) -> x(x)(v)))\nfac = (self) -> (n) -> if n > 0 then n * self(n - 1) else 1\nplot y(fac)(3)';
  assert.ok(codes(src).includes('ErrTotalRec') || errs(src).length > 0, msg(src));
});

test('FN-C5 — la même fonction appliquée N fois SÉQUENTIELLEMENT reste légale (jamais un faux positif)', () => {
  assert.deepEqual(run2('inc = (a) -> a + 1\nplot inc(inc(inc(close)))'), [5, 11]);
  assert.deepEqual(run2('def sq(x) = x * x\nplot sq(sq(2))'), [16, 16]);
});

test('FN-C6 — plafond de profondeur d’instanciation (composition pathologique nommée)', () => {
  // 40 lambdas mutuellement imbriquées par apply — chaque corps applique la suivante :
  // la pile d'instanciation dépasse FN_LAM_DEPTH_MAX = 32 → [ErrTotal] nommé
  const n = 40;
  const binds = Array.from({ length: n }, (_, i) => `f${i} = (x) -> ${i + 1 < n ? `f${i + 1}(x)` : 'x'} + 1`).reverse().join('\n');
  const src = `${binds}\nplot f0(close)`;
  assert.match(msg(src), /profondeur d'instanciation de lambdas > 32/);
});

test('FN-C7 — chaîne de 40 DEFS légale (le plafond est NOUVEAU-CHEMIN-SEULEMENT — zéro régression)', () => {
  const n = 40;
  const defs = Array.from({ length: n }, (_, i) => `def d${i}(x) = ${i + 1 < n ? `d${i + 1}(x)` : 'x'} + 1`).join('\n');
  assert.deepEqual(run2(`${defs}\nplot d0(close)`), [42, 48]);
});

// ═══ D. CAPTURE (D-A3) — snapshot lexical, pare-feu, rides ═══

test('FN-D1 — SNAPSHOT : le re-bind après capture est INVISIBLE (le dernier bind ne gagne pas dans la lambda)', () => {
  assert.deepEqual(run2('k = 3\nmul = (a) -> a * k\nk = 100\nplot mul(close)'), [6, 24]);
});

test('FN-D2 — une lambda ÉCHAPPÉE de son let garde sa capture', () => {
  assert.deepEqual(run2('f = let k = 7 in (x) -> x + k\nplot f(close)'), [9, 15]);
});

test('FN-D3 — lexicalité STRICTE : un nom non-lié À LA CAPTURE est ErrUnbound à l’apply, même lié après', () => {
  const src = 'f = (x) -> x + y\ny = close\nplot f(1)';
  assert.ok(codes(src).includes('ErrUnbound'), msg(src));
});

test('FN-D4 — le pare-feu TRAVERSE le corps : une fn capturant la présentation meurt à l’apply en ANALYSE', () => {
  const src = 'f = (x) -> x + hover\nplot f(close)';
  assert.ok(codes(src).includes('ErrFirewall'), msg(src));
});

test('FN-D5 — live() RIDE la condition d’un if-fonction (le taint sélecteur ne se lave pas)', () => {
  const g = 'g = (x) -> x\nh = (y) -> y\n';
  const src = `${g}f = if live(close) > 5 then g else h\nplot sma(f(close), 3)`;
  assert.ok(codes(src).includes('ErrFirewall'), msg(src));
});

test('FN-D6 — clés meas DISTINCTES par site d’apply (D-A7) : 2 applies d’une même lambda, 2 folds corrects', () => {
  // conv appliquée à km(2) puis cm(4) — si les clés de fold collisionnaient (dernière-
  // écriture-gagne), UN des deux facteurs serait faux. km→m = ×1000 ; cm→m = ×0.01.
  assert.deepEqual(run2('conv = (x) -> toUnit(x, m)\nplot meas.value(conv(unit.km(2))) + meas.value(conv(unit.cm(4)))'), [2000.04, 2000.04]);
});

test('FN-D7 — dernier-bind-gagne TRIPLE-env : fn → donnée, donnée → fn, chaîne → fn', () => {
  assert.deepEqual(run2('f = (x) -> x * 2\nf = 10\nplot f + close'), [12, 18]); // fn puis donnée : la donnée gagne
  assert.deepEqual(run2('f = 10\nf = (x) -> x * 2\nplot f(close)'), [4, 16]); // donnée puis fn
  assert.deepEqual(run2('k = "BTC-USD"\nk = (x) -> x + 1\nplot k(close)'), [3, 9]); // chaîne puis fn
});

test('FN-D8 — masquage scopé : un let DONNÉE masque une fn homonyme externe dans son corps', () => {
  assert.deepEqual(run2('f = (x) -> x * 2\nplot let f = 5 in f + close'), [7, 13]);
  assert.deepEqual(run2('f = (x) -> x * 2\ny = let f = 5 in f + close\nplot f(y)'), [14, 26]); // et la fn REVIT après le let
});

// ═══ E. SEL — l'if-fonction en profondeur ═══

test('FN-E1 — sel-de-sel (imbrication) : la sélection compose', () => {
  const src = 'a = (x) -> x + 1\nb = (x) -> x + 2\nc = (x) -> x + 3\nf = if close > 5 then (if volume > 0 then a else b) else c\nplot f(close)';
  assert.deepEqual(run2(src, { close: [2, 8], volume: [1, 0] }), [5, 10]); // bar0: c(2)=5 ; bar1: close>5, vol=0 → b(8)=10
});

test('FN-E2 — cond non-signal : refusée (la condition d’un if est un signal)', () => {
  assert.ok(errs('g = (x) -> x\nh = (y) -> y\nf = if "txt" then g else h\nplot f(1)').length > 0);
});

test('FN-E3 — le sel s’EFFACE en un SELECT borné : cond const → +4 nœuds bruts max (l’OPT plie le reste)', () => {
  // dag BRUT : le sel laisse select + cmp + 2 consts (l'OPT const-folde en aval — I7 le
  // couvre) ; la loi borne le RÉSIDU : jamais un corps de fonction dupliqué non-CSE.
  const direct = dagOf('plot close * 2').nodes.length;
  const sel = dagOf('g = (x) -> x * 2\nh = (x) -> x * 3\nf = if 1 > 0 then g else h\nplot f(close)').nodes.length;
  assert.ok(sel <= direct + 4, `sel const : ${sel} nœuds vs direct ${direct} — résidu > select+cmp+consts`);
});

// ═══ F. ÉQUIVALENCE / CSE — l'effacement est total, les formes convergent ═══

test('FN-F1 — map(v, réf-de-def) ≡ map(v, (x) -> corps) ≡ map(v, _-corps) : MÊMES nœuds', () => {
  const byRef = dagOf('def dbl(x) = x * 2\nw = window(close, 2)\nplot vec.map(w, dbl)[0]').nodes.length;
  const byLam = dagOf('w = window(close, 2)\nplot vec.map(w, (x) -> x * 2)[0]').nodes.length;
  const byPh = dagOf('w = window(close, 2)\nplot vec.map(w, _ * 2)[0]').nodes.length;
  const byBind = dagOf('f = (x) -> x * 2\nw = window(close, 2)\nplot vec.map(w, f)[0]').nodes.length;
  assert.equal(byRef, byLam, 'réf-de-def ≡ lambda inline');
  assert.equal(byLam, byPh, 'lambda ≡ placeholder');
  assert.equal(byLam, byBind, 'lambda inline ≡ lambda liée');
});

test('FN-F2 — l’apply direct ≡ l’inline manuel : f(close) et close*2, mêmes octets', () => {
  const a = dagOf('f = (x) -> x * 2\nplot f(close)').nodes.length;
  const b = dagOf('plot close * 2').nodes.length;
  assert.equal(a, b, 'l’effacement est TOTAL (zéro nœud résiduel de la fonction)');
});

test('FN-F3 — la MÊME fonction appliquée deux fois au MÊME argument : CSE partage (1 seul corps)', () => {
  const twice = dagOf('f = (x) -> x * 2\nplot f(close) + f(close)').nodes.length;
  const once = dagOf('plot close * 2 + close * 2').nodes.length; // le CSE plie déjà la forme manuelle
  assert.equal(twice, once);
});

// ═══ G. PRÉCÉDENCE / SHADOWING ═══

test('FN-G1 — une liaison-fn locale GAGNE sur un def homonyme au callee (résolution la plus interne)', () => {
  assert.deepEqual(run2('def f(x) = x + 1000\nf = (x) -> x + 1\nplot f(close)'), [3, 9]);
});

test('FN-G2 — les noms UNSHADOWABLE gardent leur sémantique de FORME (map/fold/scan/nz jamais détournés)', () => {
  // un bind fn nommé « map » ne détourne pas la forme kernel
  assert.deepEqual(run2('map = (x) -> x + 1000\nw = window(close, 2)\nplot map(w, _ * 2)[1]'), [4, 16]);
  // idem nz (mot-clé D3)
  assert.deepEqual(run2('nz = (x) -> x + 1000\nplot nz(close, 0)'), [2, 8]);
});

test('FN-G3 — un def peut porter le nom d’une fn IMPOSSIBLE à référencer nue (UNSHADOWABLE) : la réf ne détourne pas', () => {
  // `x = scan` : scan est UNSHADOWABLE — la réf-de-def nue est REFUSÉE (le refus historique parle)
  assert.ok(errs('def scan(a) = a + 1\nx = scan\nplot 1').length > 0);
});

// ═══ H. DAG-FORCÉ — les ceintures du lowering (jamais un crash, jamais un abaissement silencieux) ═══

test('FN-H1 — dag-forcé : omega ne crashe JAMAIS le lowering (ceinture occurs)', () => {
  assert.match(forcedUnsup('omega = (x) -> x(x)\nplot omega(omega)'), /récursion par valeur-fonction|rejetée à l'inférence/);
});

test('FN-H2 — dag-forcé : une fn en position donnée unsuppe nommé (jamais un nœud fantôme)', () => {
  assert.match(forcedUnsup('f = (x) -> x\nplot f + 1'), /VALEUR-fonction|rejeté à l'inférence|étage statique/);
});

test('FN-H3 — dag-forcé : arité fausse à l’apply → unsup nommé (miroir du refus infer)', () => {
  assert.match(forcedUnsup('f = (a, b) -> a + b\nplot f(1)'), /argument manquant|rejeté à l'inférence/);
});

test('FN-H4 — dag-forcé : if MIXTE → unsup nommé', () => {
  assert.match(forcedUnsup('g = (x) -> x\nf = if close > 0 then g else 2\nplot f(1)'), /rejetée? à l'inférence|non-fonction/);
});

// ═══ I. INTÉGRITÉ transverses ═══

test('FN-I1 — le résumé (summary) nomme la sorte : f: fn', () => {
  const inf = inferProgram(ast('f = (x) -> x * 2\nplot f(close)'));
  assert.ok(inf.summary.some((s) => s === 'f: fn'), JSON.stringify(inf.summary));
});

test('FN-I2 — un programme SANS fonctions est byte-identique (le chemin legacy ne bouge pas)', () => {
  // sentinelle de non-régression : compte de nœuds d'un programme représentatif pré-P1a
  assert.deepEqual(run2('plot sma(close, 2)'), [NaN, 5]);
  assert.deepEqual(run2('w = window(close, 2)\nplot vec.map(w, _ * 2)[1] + fold(w, 0, (a, b) -> a + b)'), [NaN, 26]);
});

test('FN-I3 — la fn traverse un def par étiquette : foo(f: inc, x: close)', () => {
  assert.deepEqual(run2('def foo(x, f) = f(x)\ninc = (a) -> a + 1\nplot foo(f: inc, x: close)'), [3, 9]);
});

// ═══ R1 — les lois PAYÉES du round adversarial 1 (chaque finding devient une loi) ═══

test('FN-R1-F1 — BlockExpr qui REND une fn : ride + runtime, toutes formes (peek modélise le bloc)', () => {
  assert.deepEqual(run2('f = { g = (x) -> x * 2; g }\nplot f(close)'), [4, 16]);
  assert.deepEqual(run2('def mk(z) = { c = z; (x) -> x + c }\nplot mk(5)(close)'), [7, 13]);
  assert.deepEqual(run2('def use2(f, x) = f(x)\nplot use2({ g = (a) -> a * 2; g }, close)'), [4, 16]);
  assert.deepEqual(run2('h = (x) -> x * 3\nf = if close > 5 then { g = (x) -> x * 2; g } else h\nplot f(close)'), [6, 16]);
  // let-DESTRUCTURE (données) dont le corps rend une fn
  assert.deepEqual(run2('g = (a) -> a * 2\nr = { p: 1 }\nf = let { p } = r in g\nplot f(close)'), [4, 16]);
});

test('FN-R1-F2 — un PARAMÈTRE masque l’homonyme de sa capture sur LES TROIS rails (octets prouvés)', () => {
  // (a) nœud sur fn capturée — le bug rendait [200, 800] (la lambda capturée appliquée)
  assert.deepEqual(run2('scale = (x) -> x * 100\nw = window(close, 2)\npick = (scale) -> vec.map(w, scale)[1]\nplot pick(2)'), [2, 2]);
  // témoin sans collision : mêmes octets
  assert.deepEqual(run2('scale = (x) -> x * 100\nw = window(close, 2)\npick = (q) -> vec.map(w, q)[1]\nplot pick(2)'), [2, 2]);
  // (b) fn sur fn capturée homonyme — accept/unsup avant le fix
  assert.deepEqual(run2('mkX = (a) -> a + 1\ncomp = (fn1, mkX) -> fn1(mkX)\nplot comp((z) -> z * 2, close)'), [4, 16]);
  // (c) donnée sur fn capturée : l'infer refuse — et le dag-forcé UNSUPPE (jamais un
  // abaissement silencieux du refus — la classe D-A8)
  assert.match(msg('g = (a) -> a + 1\nf = (g) -> g(close)\nplot f(5)'), /« g » est lié à une DONNÉE/);
  assert.match(forcedUnsup('g = (a) -> a + 1\nf = (g) -> g(close)\nplot f(5)'), /appel « g » hors tranche|VALEUR-fonction/);
  // (c') le rail CHAÎNE : un param masque la clé series capturée — refus infer + unsup dag
  assert.match(msg('k = "BTC-USD"\nf = (k) -> series(k).close\nplot f(close)'), /series attend une clé string/);
  assert.match(forcedUnsup('k = "BTC-USD"\nf = (k) -> series(k).close\nplot f(close)'), /clé/);
  // (c'') le trou PRÉ-EXISTANT des lambdas INLINE, fermé par le même masque
  assert.match(forcedUnsup('k = "BTC-USD"\nw = window(close, 2)\nplot vec.map(w, (k) -> series(k).close)[0]'), /clé/);
});

test('FN-R1-F3 — le peek est LINÉARISÉ (mémo) et BORNÉ (budget) : la chaîne doublante n’explose plus', () => {
  // n=24 : 2²⁴ expansions potentielles — le peek mémoïsé répond vite, le programme refuse
  // proprement par le budget d'expansion (§3.2.7) ; sans mémo, le PEEK seul prenait ~5 s à
  // n=24 et 90 s à n=28 (mesuré R1) et le test ne terminerait pas dans la suite.
  const n = 24;
  const defs = ['def g0(a) = a + 1'];
  for (let i = 1; i <= n; i++) defs.push(`def g${i}(a) = g${i - 1}(g${i - 1}(a))`);
  const src = `${defs.join('\n')}\nw = window(close, 2)\nplot vec.map(w, g${n}(1))[0]`;
  assert.ok(codes(src).includes('ErrTotal'), msg(src)); // le budget d'expansion NOMME la pathologie
});

test('FN-R1-F4 rév. P1-d (D-D1) — le record de config est LÉGAL : le champ-fn entre dans fnFields (kind = data seuls, I1/I1-bis tenus), se projette, s\'applique et traverse un def', () => {
  assert.deepEqual(codes('f = (x) -> x\nr = { a: f }\nplot 1 + close * 0'), []); // le refus tranche-a est SUPERSÉDÉ
  assert.deepEqual(run2('f = (x) -> x + 1\nr = { a: f }\nplot r.a(close)'), [3, 9]); // projection APPLIQUÉE
  assert.deepEqual(codes('f = (x) -> x\ndef use2(q) = 1\nr = { a: f }\nplot use2(r) + close * 0'), []); // la config traverse un def
});

test('FN-R1-F5 — ceintures dag-forcé : étiquette sur callee-expression + pub-fn (miroir des refus infer)', () => {
  assert.match(forcedUnsup('def mk(k) = (x, y) -> x - y + k\nplot mk(10)(y: 1, x: close)'), /étiquette « y »/);
  assert.match(forcedUnsup('pub f = (x) -> x\nplot f(close)'), /« pub » sur une liaison-fonction/);
});

test('FN-R1-F6 — anti-cascade du pub-fn : UN diagnostic (le nom reste lié-empoisonné)', () => {
  assert.equal(errs('pub f = (x) -> x\nplot f(close)').length, 1, msg('pub f = (x) -> x\nplot f(close)'));
});

// ═══ R2 — les lois PAYÉES du round adversarial 2 ═══

test('FN-R2-F1 — le mémo du peek est clé par (corps-cible × portée × ENV) : jamais une réponse stale, ordre-indépendant', () => {
  // A et B instancient le MÊME def (même corps AST) avec des captures fn DIFFÉRENTES — la
  // clé R1 (nœud d'appel, sans env) collisionnait : l'ordre des binds changeait le verdict.
  const PRE = 'retFn = (x) -> ((z) -> z * 2)\nretNum = (x) -> x + 1\ndef mk(g) = (y) -> g(y)\nA = mk(retFn)\nB = mk(retNum)\n';
  assert.deepEqual(run2(`${PRE}r = let u = B(3) in (let w = A(3) in w)\nplot r(close)`), [4, 16]);
  assert.deepEqual(run2(`${PRE}r = let w = A(3) in (let u = B(3) in w)\nplot r(close)`), [4, 16]);
  assert.deepEqual(run2(`${PRE}r = { u = B(3); w = A(3); w }\nplot r(close)`), [4, 16]);
  assert.deepEqual(run2(`${PRE}win = window(close,2)\nplot vec.map(win, { u = B(3); q = A(3); q })[1]`), [4, 16]); // q = A(3) = (z) -> z*2 → el*2 ; [1] = close courant ×2
});

test('FN-R2-F2 — le budget de peek = la garde d’AST (MAX_NODES×64) : une passe linéaire LÉGALE ne trippe jamais', () => {
  // helper à 200 lets, 14 sites — la clé corps-cible PARTAGE entre sites (def clos) ; le
  // budget plat 4096 refusait dès K=11 pendant que l'infer acceptait (divergence F1/F2).
  const M = 200, K = 14;
  let helper = 'def helper(a) = ';
  for (let i = 0; i < M; i++) helper += `let t${i} = a in `;
  helper += '((x) -> x * 2)';
  let chain = 'r = ';
  for (let i = 0; i < K; i++) chain += `let u${i} = helper(${i}) in `;
  chain += 'u0';
  assert.deepEqual(run2(`${helper}\n${chain}\nplot r(close)`), [4, 16]);
  // bloc de 4200 binds triviaux (au-delà de l'ancien 4096 plat) — LÉGAL, accepté
  const binds = Array.from({ length: 4200 }, (_, i) => `b${i} = 1`).join('; ');
  assert.deepEqual(run2(`r = { ${binds}; ((x) -> x * 2) }\nplot r(close)`), [4, 16]);
});

test('FN-R2-F3 — le rail CHAÎNE du peek circule (corps clos ⇒ null ; capture de lam ⇒ la sienne) — jamais celui du site', () => {
  // un homonyme-chaîne du SITE (param de l'appelant / bind de bloc) ne doit pas voiler un
  // def du corps CLOS ni de la capture — R2 prouvait infer-accepte / dag-unsup.
  assert.deepEqual(run2('def dbl(x) = x * 2\ndef wrap2(a) = if a > 0 then dbl else dbl\ndef outer(dbl, w) = vec.map(w, wrap2(1))[0]\nplot outer("x", window(close,2))'), [NaN, 4]);
  assert.deepEqual(run2('def dbl(x) = x * 2\npick = (u) -> (if u > 0 then dbl else dbl)\nr = { dbl = "x"; g = pick(1); g(close) }\nplot r'), [4, 16]);
});

test('FN-R2-F4 — les QUEUES sont fn-capables : def/lam/let/bloc rendant une réf-de-def NUE (statué #1)', () => {
  const D = 'def dbl(x) = x * 2\n';
  assert.deepEqual(run2(`${D}def wrap2(a) = dbl\nplot wrap2(1)(close)`), [4, 16]);
  assert.deepEqual(run2(`${D}f = (a) -> dbl\nplot f(1)(close)`), [4, 16]);
  assert.deepEqual(run2(`${D}f = let z = 1 in dbl\nplot f(close)`), [4, 16]);
  assert.deepEqual(run2(`${D}f = { z = 1; dbl }\nplot f(close)`), [4, 16]);
  assert.deepEqual(run2(`${D}def wrap3(a) = { z = a; dbl }\nplot wrap3(1)(close)`), [4, 16]);
});

test('FN-R2-F5 — le plafond de profondeur vaut en MODE-VALEUR (combinateurs) : refus miroir, jamais un abaissement', () => {
  const n = 40;
  let src = 'v0 = (a) -> ((x) -> x + a)\n';
  for (let i = 1; i <= n; i++) src += `v${i} = (a) -> v${i - 1}(a)\n`;
  src += `plot v${n}(1)(close)`;
  assert.match(msg(src), /profondeur d'instanciation de lambdas > 32/);
  assert.match(forcedUnsup(src), /profondeur d'instanciation de lambdas > 32/);
});

test('FN-R2-F6 — ceintures lam : param répété / non-Ident / range — refus NOMMÉS symétriques aux deux étages', () => {
  assert.match(msg('f = (x, x) -> x\nplot f(1, 2)'), /paramètre « x » répété dans la lambda/);
  assert.match(forcedUnsup('f = (x, x) -> x\nplot f(1, 2)'), /paramètre « x » répété/);
  assert.match(msg('f = (a, 2) -> a\nplot f(close)'), /identifiants nus/);
  assert.match(forcedUnsup('f = (a, 2) -> a\nplot f(close)'), /identifiants nus/);
  // un item-RANGE n'est un paramètre nulle part : refus NOMMÉ aux DEUX étages (R8 F-4 —
  // l'arité seule laissait passer un range ACCOMPAGNÉ du bon compte ; le refus est
  // désormais explicite, range seul comme accompagné)
  assert.match(msg('w = window(close, 2)\nplot vec.map(w, (a..b) -> a)[1]'), /identifiants nus/);
  assert.match(forcedUnsup('w = window(close, 2)\nplot vec.map(w, (a..b) -> a)[1]'), /identifiants nus/);
});

// ═══ R3 — les lois PAYÉES du round adversarial 3 (l'architecture de SONDE remplace le peek) ═══

test('FN-R3-F1 — application partielle via def relais : le dag route par ÉVALUATION (fini la sous-approx du peek)', () => {
  assert.deepEqual(run2('add = (a) -> ((b) -> a + b)\ndef partial(f, k) = f(k)\ninc = partial(add, 1)\nplot inc(close)'), [3, 9]);
  // …et à travers un bloc + un let (les 3 positions divergentes de R3)
  assert.deepEqual(run2('add = (a) -> ((b) -> a + b)\ndef partial(f, k) = f(k)\nplot (let i = partial(add, 1) in i)(close)'), [3, 9]);
  assert.deepEqual(run2('add = (a) -> ((b) -> a + b)\ndef partial(f, k) = f(k)\nr = { i = partial(add, 1); i(close) }\nplot r'), [3, 9]);
});

test('FN-R3-F2 — le sel de COMBINATEURS s’applique : (if c then mkA else mkB)(1) est une fonction (miroir des deux étages)', () => {
  const src = 'mkA = (u) -> ((z) -> z * 2)\nmkB = (u) -> ((z) -> z * 3)\npick = if close > 3 then mkA else mkB\nf = pick(1)\nplot f(close)';
  assert.deepEqual(run2(src), [6, 16]); // bar0 : close=2 ≤ 3 → mkB → ×3 ; bar1 : ×2
  // via des defs à queue fn-capable aussi
  assert.deepEqual(run2('def dbl(x) = x * 2\ndef trp(x) = x * 3\ndef mA(u) = dbl\ndef mB(u) = trp\nplot (if close > 3 then mA else mB)(1)(close)'), [6, 16]);
});

test('FN-R3-F3 — la réf-de-def PARENTHÉSÉE est un callee légal : (dbl)(close) ≡ dbl(close)', () => {
  assert.deepEqual(run2('def dbl(x) = x * 2\nplot (dbl)(close)'), [4, 16]);
  assert.deepEqual(run2('def dbl(x) = x * 2\nplot ((dbl))(close)'), [4, 16]);
});

test('FN-R3-F4 — l’occurs-check est par FERMETURE (key), pas par corps : la composition IMBRIQUÉE passe, omega reste refusé', () => {
  // deux fermetures distinctes du MÊME Arrow (le corps de compose) ne sont pas une récursion
  assert.deepEqual(run2('def compose(f, g) = (x) -> f(g(x))\nadd1 = (x) -> x + 1\ndbl = (x) -> x * 2\nh1 = compose(add1, dbl)\nh2 = compose(dbl, h1)\nplot h2(close)'), [10, 34]);
  assert.deepEqual(run2('def mk(f) = ((x) -> f(x))\ninc = (a) -> a + 1\nplot mk(mk(inc))(close)'), [3, 9]);
  // la chaîne then-style du catalogue (3 étages du même corps)
  assert.deepEqual(run2('def then2(c1, c2) = (x) -> c1(c2(x))\ni = (a) -> a + 1\nd = (a) -> a * 2\nplot then2(i, then2(d, then2(i, d)))(close)'), [11, 35]); // i∘d∘i∘d = 4x+3
  // l'AUTO-application re-rencontre la MÊME fermeture : toujours [ErrTotalRec]
  assert.ok(codes('omega = (x) -> x(x)\nplot omega(omega)').includes('ErrTotalRec'));
  assert.ok(codes('def s(f) = f(f)\nplot s(s)').includes('ErrTotalRec'));
});

test('FN-R3-F5 — le curry passe À TOUT ÉTAGE, nommé comme anonyme (le consigné #7 est LEVÉ par la sonde)', () => {
  assert.deepEqual(run2('def dbl(x) = x * 2\ndef a2(x) = b2\ndef b2(x) = dbl\nf = a2(1)(2)\nplot f(close)'), [4, 16]);
  assert.deepEqual(run2('mk = (a) -> ((b) -> ((c) -> a + b + c))\nf = mk(1)(2)\nplot f(close)'), [5, 11]);
  assert.deepEqual(run2('plot ((a) -> (b) -> (c) -> a * b * c)(2)(3)(close)'), [12, 48]);
});

// ═══ R4 — les lois PAYÉES du round adversarial 4 (le gate `_` de la sonde) ═══

test('FN-R4-F1 — un `_` LIÉ par le wrap T8 englobant laisse SONDER l’intérieur (capture du placeholder)', () => {
  const PRE = 'def useF(f, y) = f(y)\ndef mkMul(k) = (x) -> x * k\nw = window(close, 2)\n';
  assert.deepEqual(run2(`${PRE}plot vec.map(w, useF((y) -> y + _, 1))[1]`), [3, 9]);
  assert.deepEqual(run2(`${PRE}plot vec.map(w, let z = mkMul(_) in z(2))[1]`), [4, 16]);
  assert.deepEqual(run2(`${PRE}plot vec.map(w, { z = (y) -> y + _; z(1) })[1]`), [3, 9]);
  assert.deepEqual(run2(`${PRE}plot vec.map(w, let z = (y) -> y + _ in z(1))[1]`), [3, 9]);
});

test('FN-R4-F2 — `(_) -> _ * 2` est une lambda EXPLICITE (paramètre nommé `_`), jamais un corps-placeholder', () => {
  const C = 'def idf(x) = x\ndef compose(f, g) = (x) -> f(g(x))\n';
  assert.deepEqual(run2(`${C}plot compose(idf, (_) -> _ * 2)(close)`), [4, 16]);
  assert.deepEqual(run2(`${C}g = compose(idf, (_) -> _ * 2)\nplot g(close)`), [4, 16]);
  assert.deepEqual(run2(`${C}def use2(f) = f(close)\nplot use2(compose(idf, (_) -> _ * 2))`), [4, 16]);
  assert.deepEqual(run2(`def compose(f, g) = (x) -> f(g(x))\ninc = (a) -> a + 1\nw = window(close, 2)\nplot vec.map(w, compose(inc, (_) -> _ * 2))[1]`), [5, 17]);
});

test('FN-R4-F3 — le CORPS d’une position HO qui rend une fn est refusé NOMMÉ (miroir de l’unsup dag, tous verbes)', () => {
  const CUR = 'def cur(a) = (b) -> b * a\nw = window(close, 2)\n';
  for (const verb of ['vec.sortBy(w, cur)[1]', 'vec.where(w, cur)[1]', 'vec.findIndex(w, cur)', 'vec.update(w, 0, cur)[0]']) {
    assert.match(msg(`${CUR}plot ${verb}`), /le corps de cette position rend une FONCTION/, verb);
  }
});

test('FN-R4-F4 — une sonde JETÉE ne consomme pas le budget §3.2.7 : map(w, d16(close)) ≡ d16(close)', () => {
  const n = 16;
  let defs = 'def d0(x) = x + 1\n';
  for (let i = 1; i <= n; i++) defs += `def d${i}(x) = d${i - 1}(x) + d${i - 1}(x)\n`;
  const a = run2(`${defs}plot d16(close)`);
  const c = run2(`${defs}w = window(close, 2)\nplot vec.map(w, d16(close))[1]`);
  assert.deepEqual(c, a); // avant le fix : C mourait ErrTotal pendant que A passait (double décompte)
});

// ═══ R5 — les lois PAYÉES du round adversarial 5 (transversal) ═══

test('FN-R5-F1 — le sel-apply est le MIROIR EXACT du if-donnée : bundles par champ, décimal refusé A11, jamais un dag forgé', () => {
  // record/vec sélectionnés runtime : mêmes octets que le jumeau données
  assert.deepEqual(run2('a = (s) -> { u: s }\nb = (s) -> { u: s * 2 }\nf = if close > 5 then a else b\nplot f(close).u'), [4, 8]);
  assert.deepEqual(run2('a = (s) -> [s, s + 1]\nb = (s) -> [s * 2, s * 3]\nf = if close > 5 then a else b\nplot f(close)[0]'), [4, 8]);
  assert.deepEqual(run2('a = (s) -> s + 1\nb = (s) -> s * 2\nw = window(close, 2)\nplot vec.map(w, if close > 5 then a else b)[1]'), [4, 9]);
  // décimal sélectionné runtime : l'unsup A11 NOMMÉ (le jumeau du if-donnée), plus jamais
  // un « dag forgé » qui perdait la colonne à l'interp et rougissait wasm
  assert.match(forcedUnsupInferClean('a = (x) -> 1.5d\nb = (x) -> 2.5d\nf = if close > 5 then a else b\nplot f(close)'), /décimal sous une condition RUNTIME/);
  // cond CONST : la branche prise seule (fold miroir)
  assert.deepEqual(run2('a = (s) -> s + 1\nb = (s) -> s * 2\nf = if 1 > 0 then a else b\nplot f(close)'), [3, 9]);
});

test('FN-R5-F2 — le slot p:any refuse une valeur-fonction NOMMÉ (str/fmt.*/is_na/vec.push ne passent plus muets)', () => {
  const F = 'f = (x) -> x\n';
  assert.match(msg(`${F}plot is_na(f) ? 1 : 0`), /une valeur-FONCTION n'est pas une donnée/);
  assert.match(msg(`${F}plot vec.push([1,2,3], f)[0]`), /une valeur-FONCTION n'est pas une donnée/);
  assert.match(msg(`${F}mark close > open "v {str(f)}"\nplot 1`), /une valeur-FONCTION n'est pas une donnée/);
  assert.match(msg(`${F}mark close > open "v {fmt.num(f, 2)}"\nplot 1`), /une valeur-FONCTION n'est pas une donnée/);
});

test('FN-R5-F3 — hasLive ne fuit pas d’une sonde JETÉE : un live() en branche morte const-foldée ne marque pas le programme', () => {
  const dead = lowerToDag(ast('def d(x) = x * 2\nf = if 0 then d(live(close)) else close\nplot f'), inferProgram(ast('def d(x) = x * 2\nf = if 0 then d(live(close)) else close\nplot f')));
  assert.equal(dead.hasLive, false, 'branche morte const-foldée : hasLive doit rester false');
  const alive = lowerToDag(ast('def d(x) = x * 2\nf = if close > 5 then d(live(close)) else close\nplot f'), inferProgram(ast('def d(x) = x * 2\nf = if close > 5 then d(live(close)) else close\nplot f')));
  assert.equal(alive.hasLive, true, 'témoin vivant : hasLive true');
});

test('FN-R5-F4 — I1 tenu au « @ » : f@"1d" refuse NOMMÉ (jamais un kind fn sans valeur)', () => {
  assert.match(msg('f = (x) -> x\nz = f@"1d"\nplot 1'), /« @ » sur une valeur-FONCTION/);
  assert.equal(errs('f = (x) -> x\nz = f@"1d"\nplot 1').length, 1);
});

test('FN-R5-F5 — le message d’agg dit la vraie contrainte (lambda ÉCRITE SUR PLACE, forme lue à l’AST — c.3)', () => {
  const src = 't = {c: close, v: volume}.toTable(4)\nag = (q) -> { n: q.count() }\nplot t.groupBy((r) -> r.c, maxGroups: 2).agg(ag).n[0]';
  assert.match(msg(src), /lambda ÉCRITE SUR PLACE/);
});

// ═══ R6 — les lois PAYÉES du round adversarial 6 ═══

test('FN-R6-F1 — la branche MORTE d’un sel const-foldé n’est jamais ABAISSÉE : ni fuite hasLive, ni unsup de code mort', () => {
  const dead = lowerToDag(ast('f = if 0 then (x) -> live(x) else (x) -> x * 2\nplot f(close)'), inferProgram(ast('f = if 0 then (x) -> live(x) else (x) -> x * 2\nplot f(close)')));
  assert.notEqual(dead.dag, null);
  assert.equal(dead.hasLive, false, 'un live() dans le bras MORT d’un sel const ne marque pas le badge');
  // un bras mort dont l'abaissement échouerait (décimal-sous-cond) ne tue plus le programme
  assert.deepEqual(run2('a = (x) -> toFloat(if close > 5 then 1.5d else 2.5d)\nb = (x) -> toFloat(3.5d)\nf = if 0 then a else b\nplot f(close)'), [3.5, 3.5]);
});

test('FN-R6-F2 — la cond d’un sel s’échantillonne à l’ÉMISSION (@clock du site d’apply) : octets ≡ jumeau données', () => {
  const bars6 = { time: [0, 43200, 86400, 129600, 172800, 216000], close: [10, 2, 9, 1, 8, 3] };
  const fnSel = run2n('a = (x) -> x + 1\nb = (x) -> x * 2\nf = if close > 5 then a else b\nplot f(close)@"1d"', bars6);
  const twin = run2n('c = close > 5\nplot (if c then close + 1 else close * 2)@"1d"', bars6);
  assert.deepEqual(fnSel, twin); // avant le fix : [.., 3, ..] vs [.., 4, ..] — cond lue à la TF du chart
  assert.deepEqual(twin.slice(2), [4, 4, 2, 2]);
});

test('FN-R6-F3 — agg : TROIS causes, TROIS messages exacts (arité / liaison→c.3 / pas-une-lambda)', () => {
  const T = 't = {c: close, v: volume}.toTable(4)\n';
  assert.match(msg(`${T}plot t.groupBy((r) -> r.c, maxGroups: 2).agg((q, z) -> { n: q.count() }).n[0]`), /lambda MONO-PARAMÈTRE/);
  assert.match(msg(`${T}ag = (q) -> { n: q.count() }\nplot t.groupBy((r) -> r.c, maxGroups: 2).agg(ag).n[0]`), /ÉCRITE SUR PLACE/);
  assert.match(msg(`${T}plot t.groupBy((r) -> r.c, maxGroups: 2).agg(3).n[0]`), /agg attend une lambda \(g\)/);
});

test('FN-R6-F4 — live(f) sur une valeur-fonction : refus NOMMÉ (le spread préservait .fn — accept/unsup)', () => {
  assert.match(msg('f = (x) -> x\ng = live(f)\nplot g(close)'), /live\(\) tague une SÉRIE en formation — pas une valeur-FONCTION/);
  assert.match(msg('plot live((x) -> x * 2)(close)'), /live\(\) tague une SÉRIE/);
  assert.equal(errs('f = (x) -> x\ng = live(f)\nplot g(close)').length, 1); // anti-cascade
});

// ═══ R7 — les lois PAYÉES du round adversarial 7 ═══

test('FN-R7-F1 — les DEUX canaux du badge live sont propres sur un bras MORT : hasLive (dag) ET sink.live (ann)', () => {
  const probe = (src) => {
    const p = ast(src);
    const res = lowerToDag(p, inferProgram(p));
    assert.notEqual(res.dag, null, src);
    return { hasLive: res.hasLive, sinkLive: res.dag.sinks.map((s) => s.live === true) };
  };
  // bras mort à cond CONST : les deux canaux faux — et byte-identique au contrôle
  assert.deepEqual(probe('f = if 0 then (x) -> live(x) else (x) -> x * 2\nplot f(close)'), { hasLive: false, sinkLive: [false] });
  assert.deepEqual(probe('def d(x) = x * 2\nf = if 0 then d(live(close)) else close\nplot f'), { hasLive: false, sinkLive: [false] }); // le programme de la loi R5-F3, canal ANN compris
  assert.deepEqual(probe('plot if 0 then live(close) else close * 2'), { hasLive: false, sinkLive: [false] }); // jumeau donnée
  // témoin VIVANT : les deux canaux vrais
  assert.deepEqual(probe('f = if close > 0 then (x) -> live(x) else (x) -> x * 2\nplot f(close)'), { hasLive: true, sinkLive: [true] });
  // cond-na : hasLive faux (probes R6/R7) ; le canal ANN reste SYMÉTRIQUE fn ≡ jumeau
  // (sur-conservation consignée : le cv-na de cond n'est pas foldé à l'infer — fail-closed #8)
  const fnNa = probe('k = na\na = (x) -> live(x)\nb = (x) -> x * 2\nf = if k > 0 then a else b\nplot f(close)');
  const twNa = probe('k = na\nplot (if k > 0 then live(close) else close * 2)');
  assert.deepEqual(fnNa, twNa);
  assert.equal(fnNa.hasLive, false);
});

test('FN-R7-F2 — nz(f) refuse NOMMÉ (le dernier producteur kind-preserving — spread 1-arg hors BUILTINS)', () => {
  assert.match(msg('f = (x) -> x * 2\ng = nz(f)\nplot g(close)'), /nz coalesce une SÉRIE — pas une valeur-FONCTION/);
  assert.match(msg('f = (x) -> x\ng = (y) -> y\nplot nz(f, g)(close)'), /nz coalesce une SÉRIE/);
  assert.equal(errs('f = (x) -> x * 2\ng = nz(f)\nplot g(close)').length, 1); // anti-cascade
});

test('FN-R7-F3/F4 — agg : un param-RANGE est refusé (miroir R2 F-6) ; la lambda sur-place PARENTHÉSÉE est admise', () => {
  const T = 't = {c: close, v: volume}.toTable(4)\n';
  assert.match(msg(`${T}plot t.groupBy((r) -> r.c, maxGroups: 2).agg((g..h) -> { n: g.count() }).n[0]`), /lambda MONO-PARAMÈTRE/);
  clean(`${T}plot t.groupBy((r) -> r.c, maxGroups: 2).agg(((g) -> { n: g.count() })).n[0]`);
});

test('FN-R7-F5 — un paramètre HO lié à une source FN hérite sa valeur (I1) : la VRAIE faute parle', () => {
  // avant : « « a » est lié à une DONNÉE (fn) — pas appelable » (auto-contradictoire) ;
  // après : l'apply se fait et la faute RÉELLE du programme est nommée (dimension)
  const m = msg('f = (x) -> x * 2\nm = Map.empty(4).insert(1, close)\nplot m.fold(f, (a, e) -> a(e))');
  assert.ok(!/lié à une DONNÉE \(fn\)/.test(m), m);
  assert.ok(errs('f = (x) -> x * 2\nm = Map.empty(4).insert(1, close)\nplot m.fold(f, (a, e) -> a(e))').length > 0);
  // un corps qui REND l'acc-fn est refusé nommé (hoBodyResult)
  assert.match(msg('f = (x) -> x * 2\nm = Map.empty(4).insert(1, close)\nplot m.fold(f, (a, e) -> a)'), /rend une FONCTION/);
});

test('FN-R2-F7 — messages : callee-EXPRESSION nommé au gate D16 ; record-fn SANS cascade ; [f, f] = UN diagnostic', () => {
  assert.match(msg('def mk(k) = (x, y) -> x - y + k\nplot mk(10)(y: 1, x: close)'), /sur un callee-EXPRESSION/);
  assert.equal(errs('f = (x) -> x\nr = { a: f }\nplot r.a(close)').length, 0); // P1-d : config LÉGALE — la projection s'applique (plus de poison)
  assert.equal(errs('g = (x) -> x\nplot [g, g][0]').length, 1);
});

// ═══ R8 — les lois PAYÉES du round adversarial 8 ═══

test('FN-R8-F1 — le bras MORT d’un if-fonction se SONDE à la CRÉATION : ni unsup ni badge de code mort (miroir exact du if-donnée)', () => {
  // la CONSTRUCTION du bras mort portait ses émissions pour de vrai (le fold R6 F-1 de
  // l'apply arrivait trop tard) : un unsup A11 dans l'ARG d'un combinateur mort tuait un
  // programme dont le jumeau données compile
  assert.deepEqual(run2('a = (x) -> x + 1\ndef mk(k) = (x) -> x + k\nf = if 0 then mk(toFloat(if close > 5 then 1.5d else 2.5d)) else a\nplot f(close)'), [3, 9]);
  assert.deepEqual(run2('plot if 0 then close + toFloat(if close > 5 then 1.5d else 2.5d) else close + 1'), [3, 9]); // le jumeau données
  // …même racine à travers un BLOC (le bind mort s'évalue en route de construction)
  assert.deepEqual(run2('a = (x) -> x + 1\ndef mk(k) = (x) -> x + k\nf = if 0 then { z = toFloat(if close > 5 then 1.5d else 2.5d); mk(z) } else a\nplot f(close)'), [3, 9]);
  // badge : un live() dans la COND d'un sel IMBRIQUÉ du bras mort ne badge AUCUN canal
  const probe = (src) => {
    const p = ast(src);
    const res = lowerToDag(p, inferProgram(p));
    assert.notEqual(res.dag, null, src);
    return { hasLive: res.hasLive, sinkLive: res.dag.sinks.map((s) => s.live === true) };
  };
  assert.deepEqual(probe('a = (x) -> x + 1\nb = (x) -> x * 2\nf = if 0 then (if live(close) > 5 then a else b) else a\nplot f(close)'), { hasLive: false, sinkLive: [false] });
  assert.deepEqual(probe('plot if 0 then (if live(close) > 5 then close + 1 else close * 2) else close + 1'), { hasLive: false, sinkLive: [false] }); // jumeau
  assert.deepEqual(probe('a = (x) -> x + 1\nb = (x) -> x * 2\nf = if 1 then a else (if live(close) > 5 then a else b)\nplot f(close)'), { hasLive: false, sinkLive: [false] }); // else-mort
  // témoin VIVANT : la même construction dans le bras PRIS émet pour de vrai (le fold ne
  // sonde que le MORT — un « sonde les deux » serait tué ici)
  assert.deepEqual(probe('a = (x) -> x + 1\ndef mk(k) = (x) -> x + k\nf = if 1 then mk(live(close)) else a\nplot f(close)'), { hasLive: true, sinkLive: [true] });
  assert.deepEqual(run2('a = (x) -> x + 1\ndef mk(k) = (x) -> x + k\nf = if 1 then mk(live(close)) else a\nplot f(close)'), [4, 16]);
  // cond-na : AUCUN bras ne vit — les deux en sonde, l'apply rend naLike ≡ jumeau
  assert.deepEqual(run2('k = na\na = (x) -> x + 1\ndef mk(q) = (x) -> x + q\nf = if k > 0 then mk(toFloat(if close > 5 then 1.5d else 2.5d)) else a\nplot f(close)'), [NaN, NaN]);
  // le MIXTE reste refusé SOUS fold (l'infer refuse indépendamment de cv — ceinture miroir)
  assert.match(msg('a = (x) -> x + 1\nf = if 0 then close else a\nplot f(close)'), /if mixte fonction\/donnée/);
  assert.match(forcedUnsup('a = (x) -> x + 1\nf = if 0 then close else a\nplot f(close)'), /if mixte/);
});

test('FN-R8-F2 — fn à un slot DONNÉE (any) : le refus POISONNE l’entrée — UN diagnostic nommé, jamais un TypeError ni la cascade', () => {
  // le crash R8 : le param el hérité d'une source FN non-vec avait kind fn SANS valeur —
  // le sel construit dessus faisait déréférencer undefined à l'apply (inferProgram ET
  // l'éditeur levaient) ; la gate any parlait puis la cascade auto-contradictoire par-dessus
  for (const src of [
    'f = (x) -> x * 2\nplot vec.map(f, (y) -> (if close > 5 then y else y)(3))[0]',
    'f = (x) -> x * 2\nplot vec.map(f, (y) -> (close > 5 ? y : y)(3))[0]',
    'f = (x) -> x * 2\nplot vec.map(f, (y) -> { s = if close > 5 then y else y; s(3) })[0]',
    'f = (x) -> x * 2\nw = window(close, 2)\nplot fold(f, 0, (a, e) -> (if close > 5 then e else e)(1))',
    'f = (x) -> x * 2\nplot vec.sortBy(f, (y) -> (if close > 5 then y else y)(1))[0]',
    'f = (x) -> x * 2\nplot vec.where(f, (y) -> (if close > 5 then y else y)(1) > 0)[0]',
    'f = (x) -> x * 2\nplot vec.update(f, 0, (y) -> (if close > 5 then y else y)(1))[0]',
    'f = (x) -> x * 2\nplot vec.findIndex(f, (y) -> (if close > 5 then y else y)(1) > 0)',
    'f = (x) -> x * 2\nplot map(f, (y) -> (if close > 5 then y else y)(1))[1]',
    'f = (x) -> x * 2\nplot vec.map(f, (if close > 5 then _ else _)(3))[0]',
    'a = (x) -> x\nb = (x) -> x\nplot vec.map(if close > 5 then a else b, (y) -> (if close > 5 then y else y)(1))[0]',
    'def mk(k) = (x) -> x + k\nplot vec.map(mk(1), (y) -> (if close > 5 then y else y)(1))[0]',
  ]) {
    const ee = errs(src); // ne LÈVE plus (le crash était ici)
    assert.ok(ee.some((d) => /valeur-FONCTION n'est pas une donnée/.test(d.message)), src);
    assert.ok(!ee.some((d) => /lié à une DONNÉE/.test(d.message)), `cascade auto-contradictoire : ${src}`);
  }
  // anti-cascade : la gate parle SEULE (le corps aval se tait sur la source empoisonnée)
  assert.equal(errs('f = (x) -> x * 2\nplot vec.map(f, (y) -> y(3))[0]').length, 1);
  // la ceinture dag-forcé reste nommée (jamais un crash côté dag non plus)
  assert.match(forcedUnsup('f = (x) -> x * 2\nplot vec.map(f, (y) -> (if close > 5 then y else y)(3))[0]'), /VALEUR-fonction \(étage statique\)/);
});

test('FN-R8-F3 — deque.fold passe le Synth RÉEL de seed/acc (4e site HO — miroir Map/Set, extension FN-R7-F5) : la VRAIE faute parle', () => {
  // le crash R8 : acc reconstruit du KIND seul (fn sans .fn) — sel sans valeur → TypeError ;
  // désormais le join seed⊔pas NOMME, même classe que les témoins Set.fold/tree.scanDown
  const m1 = msg('f = (x) -> x * 2\nd = Deque.of(window(close, 2))\nplot d.fold(f, (a, e) -> (if close > 5 then a else a)(e))');
  assert.match(m1, /seed et le pas du fold ont des kinds inconciliables : fn ⊔/);
  assert.doesNotMatch(m1, /lié à une DONNÉE/);
  const m2 = msg('f = (x) -> x * 2\nd = Deque.of(window(close, 2))\nplot d.fold(f, (a, e) -> a(e))');
  assert.match(m2, /seed et le pas du fold ont des kinds inconciliables : fn ⊔/);
  assert.doesNotMatch(m2, /lié à une DONNÉE/); // l'auto-contradiction d'hier
  // ceinture dag-forcé : le seed fn refusé nommé à l'étage dag aussi
  assert.match(forcedUnsup('f = (x) -> x * 2\nd = Deque.of(window(close, 2))\nplot d.fold(f, (a, e) -> a(e))'), /VALEUR-fonction \(étage statique\)/);
  // témoin : le fold DONNÉE inchangé (byte-compat du chemin sain)
  assert.deepEqual(run2('d = Deque.of(window(close, 2))\nplot d.fold(0, (a, e) -> a + e)'), [2, 10]);
  // le corps qui REND l'acc-fn reste attrapé par hoBodyResult (R4 F-3, inchangé)
  assert.match(msg('f = (x) -> x * 2\nd = Deque.of(window(close, 2))\nplot d.fold(f, (a, e) -> a)'), /le corps de cette position rend une FONCTION/);
});

test('FN-R8-F4 — un item-RANGE ACCOMPAGNÉ du bon compte est refusé NOMMÉ (le drop silencieux contournait la garde R2 F-6)', () => {
  // (g..h, x) -> x droppait le range en silence — l'arité ne changeait pas, rien ne parlait
  // (pré-P1-a refusait par le compte) ; le refus est désormais explicite aux DEUX étages
  for (const src of [
    'w = window(close, 2)\nplot vec.map(w, (g..h, x) -> x)[1]',
    'w = window(close, 2)\nplot fold(w, 0, (a..b, x, y) -> x + y)',
    'plot scan(0, (a..b, p) -> p + close)',
    'w = window(close, 2)\nplot vec.zip(w, w, (x, a..b, y) -> x + y)[1]',
  ]) {
    assert.match(msg(src), /identifiants nus/, src);
    assert.match(forcedUnsup(src), /identifiants nus/, src);
  }
  // le jumeau LIÉ refusait déjà à la CRÉATION — symétrie inline ≡ liée restaurée
  assert.match(msg('g = (g..h, x) -> x\nw = window(close, 2)\nplot vec.map(w, g)[1]'), /identifiants nus/);
});

// ═══ R9 — les lois PAYÉES du round adversarial 9 ═══

test('FN-R9-F1 — probeFn restaure formingGstar (#8.3b) : un kernel du bras MORT sous @ live(tf) ne tue plus le programme', () => {
  const B6 = { time: [0, 3600, 7200, 10800, 14400, 18000], close: [2, 8, 4, 9, 1, 7] };
  // le kernel (sma) vit dans la CONSTRUCTION du bras mort (arg du combinateur) — node()
  // posait formingGstar pendant la sonde et le handler @ unsuppait APRÈS coup, sur un
  // programme dont le jumeau données compile
  assert.deepEqual(run2n('def mk(k) = (x) -> x + k\na1 = (x) -> x + 1\nplot ((if 1 then a1 else mk(sma(close, 3)))(close)) @ live(tf("1h"))', B6), [3, 9, 5, 10, 2, 8]);
  assert.deepEqual(run2n('plot (if 1 then close + 1 else close + sma(close, 3)) @ live(tf("1h"))', B6), [3, 9, 5, 10, 2, 8]); // le jumeau données
  assert.deepEqual(run2n('def mk(k) = (x) -> x + k\na1 = (x) -> x + 1\nf = if 1 then a1 else mk(sma(close, 3))\nplot (f(close)) @ live(tf("1h"))', B6), [3, 9, 5, 10, 2, 8]); // sel créé au BIND
  // témoin : le MÊME kernel au bras PRIS garde la borne #8.3b NOMMÉE — symétrique au jumeau
  assert.match(forcedUnsupInferClean('def mk(k) = (x) -> x + k\na1 = (x) -> x + 1\nplot ((if 0 then a1 else mk(sma(close, 3)))(close)) @ live(tf("1h"))'), /kernel\/retard/);
  assert.match(forcedUnsupInferClean('plot (if 0 then close + 1 else close + sma(close, 3)) @ live(tf("1h"))'), /kernel\/retard/);
});

test('FN-R9-F2 — le sel appliqué en MODE-VALEUR triage ses args UNE fois : input garde son identité (1 occurrence = 1 knob)', () => {
  const M = 'def mA(k) = (x) -> x + k\ndef mB(k) = (x) -> x * k\n';
  const knobs = (src) => dagOf(src).nodes.filter((n) => n.o.op === 'input').length;
  // hier : chaque bras ré-abaissait les args — 2 knobs au MÊME span pour UNE occurrence
  // source (2ⁿ en imbrication) ; bouger « le » knob ne mettait à jour qu'une branche sur
  // deux, sans diagnostic, i7 vert — la classe VALEURS FAUSSES muettes
  assert.equal(knobs(`${M}plot (if close > 5 then mA else mB)(input(7))(close)`), 1);
  assert.deepEqual(run2(`${M}plot (if close > 5 then mA else mB)(input(7))(close)`), [14, 15]);
  assert.deepEqual(run2('k = input(7)\nplot if close > 5 then close + k else close * k'), [14, 15]); // le jumeau 1-knob
  assert.equal(knobs(`${M}h = if close > 5 then mA else mB\ng = h(input(7))\nplot g(close)`), 1); // forme liée
  assert.equal(knobs(`${M}def mC(k) = (x) -> x - k\nplot (if close > 5 then (if close > 6 then mA else mC) else mB)(input(7))(close)`), 1); // sel-de-sel (3 bras)
  // étiquette sur un sel appliqué en mode-valeur : belt NOMMÉE (hier, la feuille liait
  // l'étiquette en silence — un abaissement muet d'un refus d'infer)
  assert.match(forcedUnsup(`${M}plot (if close > 5 then mA else mB)(k: 7)(close)`), /étiquette sur un if-fonction : liaison positionnelle/);
  // défauts per-leaf sous sel : préservés (deux feuilles, deux défauts — statué #3)
  assert.deepEqual(run2('def mA(k = 2) = (x) -> x + k\ndef mB(k = 3) = (x) -> x * k\nplot (if close > 5 then mA else mB)()(close)'), [6, 10]);
});

test('FN-R9-F3 — le fold CONST vaut au 3e site d’apply (mode-VALEUR) : ni unsup ni badge du bras mort d’un combinateur', () => {
  // (a) un unsup A11 dans le CORPS du combinateur MORT ne tue plus (jumeau et bras vif compilent)
  assert.deepEqual(run2('def mA(k) = { z = toFloat(if close > 5 then 1.5d else 2.5d); (x) -> x + z }\ndef mB(k) = (x) -> x + k\nplot (if 0 then mA else mB)(1)(close)'), [3, 9]);
  // (b) badge : un live() du corps MORT ne badge AUCUN canal — les deux sens
  const probe = (src) => {
    const p = ast(src);
    const res = lowerToDag(p, inferProgram(p));
    assert.notEqual(res.dag, null, src);
    return { hasLive: res.hasLive, sinkLive: res.dag.sinks.map((s) => s.live === true) };
  };
  const ML = 'def mL(k) = { z = live(close); (x) -> x + z }\ndef mB(k) = (x) -> x + k\n';
  assert.deepEqual(probe(`${ML}plot (if 0 then mL else mB)(1)(close)`), { hasLive: false, sinkLive: [false] });
  assert.deepEqual(probe(`${ML}plot (if 1 then mB else mL)(1)(close)`), { hasLive: false, sinkLive: [false] });
  // témoin VIVANT : à cond RUNTIME les deux corps vivent — le live ride (les DEUX canaux)
  assert.deepEqual(probe(`${ML}plot (if close > 5 then mL else mB)(1)(close)`), { hasLive: true, sinkLive: [true] });
  // cond-na : bras en SONDE, l'apply rend naLike ≡ jumeau — même avec un bras A11-cassé
  assert.deepEqual(run2('k2 = na\ndef mA(k) = (x) -> x + k\ndef mB(k) = (x) -> x * k\nplot (if k2 > 0 then mA else mB)(1)(close)'), [NaN, NaN]);
  assert.deepEqual(run2('k2 = na\ndef mA(q) = { z = toFloat(if close > 5 then 1.5d else 2.5d); (x) -> x + z }\ndef mB(q) = (x) -> x * q\nplot (if k2 > 0 then mA else mB)(2)(close)'), [NaN, NaN]);
});

// ═══ R10 — les lois PAYÉES du round adversarial 10 ═══

test('FN-R10-F1 — le bras mort CASSÉ se juge AVANT le mixte : un if de DONNÉES PURES à bras mort cassé n’est plus « mixte »', () => {
  // le test mixte précédait `dead === null` : la cellule (taken='data', dead=cassé) était
  // refusée « if mixte fonction/donnée » — message doublement faux (infer CLEAN, zéro
  // fonction au programme) sur une RÉGRESSION pré-P1-a de données pures
  assert.deepEqual(run2('g = if 1 then close else { z = sma(close, 0); close }\nplot g'), [2, 8]); // (a) création, const
  assert.deepEqual(run2('def good(q) = q + 1\ndef legacy(q) = { z = sma(close, 0); q * 2 }\ng = if 1 then good(close) else legacy(close)\nplot g'), [3, 9]); // flag const + branche héritée cassée
  assert.deepEqual(run2('q = na\ng = if q > 0 then close else { z = sma(close, 0); close }\nplot g'), [NaN, NaN]); // (b) création, na
  assert.deepEqual(run2('def mA(k) = close + k\ndef mB(k) = { z = sma(close, 0); close * k }\ng = (if 1 then mA else mB)(1)\nplot g'), [3, 9]); // (c) mode-valeur, const
  assert.deepEqual(run2('q = na\ndef mA(k) = close + k\ndef mB(k) = { z = sma(close, 0); close * k }\ng = (if q > 0 then mA else mB)(1)\nplot g'), [NaN, NaN]); // (d) mode-valeur, na
  // invariance de POSITION : le plot direct (voie données, aucune sonde) juge PAREIL
  assert.deepEqual(run2('plot (if 1 then close else { z = sma(close, 0); close })'), [2, 8]);
  // témoins : (fn, cassé) prend toujours le vif (R8 F-1) ; le VRAI mixte (deux bras
  // évaluables) refuse toujours aux deux étages
  assert.deepEqual(run2('a = (x) -> x + 1\ndef mk(k) = (x) -> x + k\nf = if 0 then mk(toFloat(if close > 5 then 1.5d else 2.5d)) else a\nplot f(close)'), [3, 9]);
  assert.match(msg('a = (x) -> x + 1\nf = if 0 then close else a\nplot f(close)'), /if mixte fonction\/donnée/);
  assert.match(forcedUnsup('a = (x) -> x + 1\nf = if 0 then close else a\nplot f(close)'), /if mixte/);
});

test('FN-R10-F2 — un bind ÉCHOUÉ référencé dans un fold reste CASSÉ (null + causes réalisées) : plus de « mixte » usurpé', () => {
  // reclassé 'data' (fnEnv effacé, causes différées), la référence faisait un faux
  // (fn, 'data') → « if mixte » qui EFFAÇAIT la vraie cause
  const AB = 'a1 = (x) -> x + 1\naBad = { z = toFloat(if close > 5 then 1.5d else 2.5d); (x) -> x - 1 }\n';
  // bras MORT : la sonde jette les causes, le fold prend le vif — jumeau exact
  assert.deepEqual(run2(`${AB}plot ((if 1 then a1 else aBad)(close))`), [3, 9]);
  // bras VIF : la cause RÉELLE (A11) parle, plus jamais « mixte »
  const u = forcedUnsupInferClean(`${AB}plot ((if 0 then a1 else aBad)(close))`);
  assert.match(u, /décimal sous une condition RUNTIME/);
  assert.doesNotMatch(u, /if mixte/);
  // le programme SAIN de base (bind échoué jamais lu) reste sain — cause différée
  assert.deepEqual(run2('aBad = { z = toFloat(if close > 5 then 1.5d else 2.5d); (x) -> x - 1 }\nplot close'), [2, 8]);
});

// ═══ R11 — la loi PAYÉE du round adversarial 11 ═══

test('FN-R11-F1 — filtre NÉGATIF de spine : les imbrications de DONNÉES PURES restent LINÉAIRES (le 2^profondeur payé)', () => {
  // le bind fn-capable s'abaissait DEUX fois (sonde jetée + voie données) : 2^d sur des
  // blocs imbriqués de données pures (8,8 s à prof. 24 — régression pré-P1-a classe
  // R1 F-3, invisible de MAX_NODES : les nœuds re-créés sont hash-consés, seul le
  // TRAVAIL double). Sans le filtre, CE test ne terminerait pas (2^31 — précédent
  // FN-R1-F3 : le mutant meurt par non-terminaison de la suite).
  let blk = 'close';
  for (let i = 0; i <= 30; i++) blk = `{ b${i} = ${blk}; b${i} + 1 }`;
  assert.deepEqual(run2(`plot ${blk}`), [33, 39]); // close + 31, plat (~0,2 ms)
  // la spine d'IDENTS — la variante qui survivrait à un filtre purement syntaxique :
  // l'Ident se résout par RAILS (miroir exact du case Ident), les liaisons locales en marchant les binds
  let spine = 'close';
  for (let i = 0; i <= 30; i++) spine = `{ c${i} = ${spine}; c${i} }`;
  assert.deepEqual(run2(`plot ${spine} + 1`), [3, 9]);
  // le case Let du résolveur (la grammaire borne elle-même la profondeur des let-en-valeur)
  assert.deepEqual(run2('g = let k = close in k + 1\nplot g'), [3, 9]);
  // NÉGATIF-seulement : une vraie fn au bout d'une spine de blocs passe toujours
  assert.deepEqual(run2('f = { k = 2; { g = (x) -> x * k; g } }\nplot f(close)'), [4, 16]);
  // …et le masquage LOCAL (donnée sur fn externe) rend le bloc DONNÉES — le rail local gagne
  assert.deepEqual(run2('g = (x) -> x * 2\nh = { g = close; g + 1 }\nplot h'), [3, 9]);
});

// ═══ R12 — la loi PAYÉE du round adversarial 12 ═══

test('FN-R12-F1 — la sonde ne JETTE plus son travail ({data} réutilisé) : TOUTE queue de spine reste linéaire, le faux refus mort', () => {
  // R11 avait payé le 2^d par un filtre négatif de spine — mais toute queue « peut-être-fn »
  // (appel builtin/def/HOF, if-de-calls) y échappait STRUCTURELLEMENT : abs(b) re-doublait,
  // et avec un input dans l'imbrication (2^d nœuds RÉELS, jamais hash-consés) le garde
  // MAX_NODES×64 rendait [ErrTotal] sur un programme de DONNÉES PURES que pré-P1-a exécute.
  // Le 4e état {data} supprime le ré-abaissement LUI-MÊME (le filtre est retiré — patron
  // R3 : l'évaluation est l'autorité, on la rend non-jetable). Sans lui, CE test ne
  // terminerait pas (2^27 — le mutant meurt par non-terminaison, précédent FN-R1-F3).
  const mk = (d, tail, leaf = 'close') => { let b = leaf; for (let i = 0; i <= d; i++) b = `{ b${i} = ${b}; ${tail.replace(/B/g, `b${i}`)} }`; return b; };
  // (a) le FAUX REFUS R12 : knob dans l'imbrication, queue-Call — compile, UN seul knob
  const kn = `plot ${mk(17, 'abs(B)', 'input(3) + close')}`;
  assert.deepEqual(run2(kn), [5, 11]);
  assert.equal(dagOf(kn).nodes.filter((n) => n.o.op === 'input').length, 1);
  // (b) chaque famille de queue, profond : builtin, def, HOF, if-de-calls
  assert.deepEqual(run2(`plot ${mk(26, 'abs(B)')}`), [2, 8]);
  assert.deepEqual(run2(`def dbl(q) = q * 2\nplot ${mk(12, 'dbl(B)')}`), [16384, 65536]);
  assert.deepEqual(run2(`def use(f, q) = f(q)\nuF = (q) -> q + 1\nplot ${mk(26, 'use(uF, B)')}`), [29, 35]);
  assert.deepEqual(run2(`plot ${mk(26, 'if close > 5 then abs(B) else B')}`), [2, 8]);
  // (c) le badge d'un {data} est RÉEL (son abaissement EST la voie données — pas de restore)
  const p = ast('h = { z = live(close); z + 1 }\nplot h');
  const res = lowerToDag(p, inferProgram(p));
  assert.notEqual(res.dag, null);
  assert.deepEqual({ hasLive: res.hasLive, sinkLive: res.dag.sinks.map((s) => s.live === true) }, { hasLive: true, sinkLive: [true] });
});

// ═══ R13 — les lois PAYÉES du round adversarial 13 ═══

test('FN-R13-F1 — la cellule If COMPLÈTE ses verdicts données (miroir des 3 queues d’expr(If)) : les chaînes if-de-blocs restent linéaires', () => {
  // norm3 (R12) jetait le nœud d'un bras-conteneur : T(d)=2·T(d−1) re-vivait à travers
  // l'if, jusqu'au FAUX REFUS [ErrTotal] (input imbriqué = 2^d nœuds RÉELS). Après le
  // fix, plus AUCUN conteneur récursif ne rend 'data' nu. Sans lui, CE test ne
  // terminerait pas (2^27 — le mutant meurt par non-terminaison, précédent FN-R1-F3).
  const mkIf = (d, leaf) => { let b = leaf; for (let i = 0; i <= d; i++) b = `{ z${i} = if close > 3 then ${b} else 0; z${i} + 0 }`; return b; };
  const kn = `plot ${mkIf(16, 'input(3) + close')}`;
  assert.deepEqual(run2(kn), [0, 11]); // le faux refus R13 : compile, valeurs pré-P1-a
  assert.equal(dagOf(kn).nodes.filter((n) => n.o.op === 'input').length, 1);
  assert.deepEqual(run2(`plot ${mkIf(26, 'close')}`), [0, 8]);
  // ternaire + bras-combinateur : la même cellule
  assert.deepEqual(run2((() => { let b = 'close'; for (let i = 0; i <= 20; i++) b = `{ z${i} = close > 3 ? ${b} : 0; z${i} + 0 }`; return `plot ${b}`; })()), [0, 8]);
  assert.deepEqual(run2((() => { let b = 'close'; for (let i = 0; i <= 14; i++) b = `{ z${i} = if close > 3 then mk1(${b}) else 0; z${i} + 0 }`; return `def mk1(q) = q + 1\nplot ${b}`; })()), [0, 23]);
  // la queue NA complétée (naLike de la forme — miroir exact)
  assert.deepEqual(run2('q = na\ng = { z = if q > 3 then close + 1 else 0; z + 0 }\nplot g'), [NaN, NaN]);
});

test('FN-R13-F2 — un échec DONNÉES reste un échec DONNÉES ({data: null}) : plus jamais de ceinture pub-fn usurpée', () => {
  // completeData → null classait un bloc-données CASSÉ en « fn-formée cassée » : la
  // ceinture « pub sur une liaison-fonction » tirait sur un programme SANS fonction
  const u = forcedUnsupInferClean('pub hh = { zz = 1; toFloat(if close > 5 then 1.5d else 2.5d) + zz - 1 }\nplot hh');
  assert.match(u, /décimal sous une condition RUNTIME/);
  assert.doesNotMatch(u, /liaison-fonction/);
  // le VRAI pub-fn garde sa ceinture
  assert.match(forcedUnsup('pub g = (x) -> x + 1\nplot g(close)'), /« pub » sur une liaison-fonction/);
});

test('FN-R13-F3/F4 — positions NON-consommatrices : un {data} jeté ROULE ses traces (ceinture non-nominale restaurée, zéro fuite live/warn)', () => {
  // F-3 : la cause interne d'un callee-bloc cassé remplaçait la ceinture historique
  assert.match(forcedUnsup('plot ({ zz = 1; crosses(close, 5) + zz - 1 })(close)'), /appel à cible non-nominale hors tranche/);
  // F-4 : le badge/warn d'un callee-bloc jeté fuyait (hasLive=true sans live vivant)
  const p1 = ast('plot ({ zz = live(close); zz + 0 })(close)');
  const r1 = lowerToDag(p1, inferProgram(p1));
  assert.equal(r1.hasLive, false); // le live du bloc JETÉ ne badge pas
  const p2 = ast('plot ({ zz = 1; Map.empty(2).insert(0.1 + 0.2, 1).count() + zz - 1 })(close)');
  const r2 = lowerToDag(p2, inferProgram(p2));
  assert.ok(!r2.diagnostics.some((d) => /FloatKey/.test(d.code ?? '') || /flottante/.test(d.message)), 'warn du callee-bloc jeté'); // le warn roule arrière
  // témoin : le MÊME bloc CONSOMMÉ garde son badge (l'abaissement est réel)
  const p3 = ast('h = { z = live(close); z + 1 }\nplot h');
  const r3 = lowerToDag(p3, inferProgram(p3));
  assert.equal(r3.hasLive, true);
});

test('FN-R13-F5 — expr(Let)/expr(Block) ADOPTENT le nœud de la sonde : l’ordre des nœuds redevient celui de la voie données', () => {
  // les 2 adoptions manquaient (le double abaissement re-permutait les ids : const AVANT
  // input pour une occurrence unique) — l'ordre pré-P1-a est restauré, input en tête
  assert.deepEqual(dagOf('plot { uu = { zz = input(3); zz + 0 }; uu + 0 }').nodes.map((n) => n.o.op), ['input', 'const', 'bin', 'bin']);
  assert.deepEqual(run2('plot { uu = { zz = input(3); zz + 0 }; uu + 0 }'), [3, 3]);
  assert.deepEqual(run2('plot (let vv = { zz = input(3); zz + 0 } in vv + 0)'), [3, 3]);
});

// ═══ R14 — les lois PAYÉES du round adversarial 14 ═══

test('FN-R14-F1 — la position HO ADOPTE le {data} : les blocs imbriqués aux positions lambda restent linéaires (3e résurgence du 2^d payée)', () => {
  // probeDataDiscarded JETAIT le nœud à la position HO (infer-CLEAN) et le wrap T8
  // ré-abaissait : T(d)=2·T(d−1) — 22 091 ms à d=22, faux refus [ErrTotal] avec knob.
  // Sans l'adoption, CE test ne terminerait pas (2^17+ — précédent FN-R1-F3).
  let b = 'input(3) + close';
  for (let i = 0; i <= 16; i++) b = `vec.map(w, { z${i} = ${i}; ${b} })[0]`;
  const src = `w = window(close, 1)\nplot ${b}`;
  assert.deepEqual(run2(src), [5, 11]);
  assert.equal(dagOf(src).nodes.filter((n) => n.o.op === 'input').length, 1);
  let c = 'close + 0';
  for (let i = 0; i <= 22; i++) c = `vec.map(w, { z${i} = ${i}; ${c} })[0]`;
  assert.deepEqual(run2(`w = window(close, 1)\nplot ${c}`), [2, 8]);
});

test('FN-R14-F2 — la cellule If abaisse dans l’ORDRE de la voie données : l’identité des knobs et les spans sont ceux d’expr(If)', () => {
  // le bras feuille se complétait APRÈS l'autre bras : les ids d'input étaient PERMUTÉS
  // (le curseur k<id> agissait sur le MAUVAIS paramètre, silencieusement) et le span d'un
  // `close` de bras MORT fuyait sur le nœud vivant (CSE premier-arrivé)
  const src = 'x = if close > 5 then sma(close, input(2)) else { z = 2; ema(close, input(9)) }\nplot x';
  const ins = dagOf(src).nodes.map((n, i) => (n.o.op === 'input' ? { i, def: n.o.def ?? n.o.v } : null)).filter((w) => w !== null);
  assert.equal(ins.length, 2);
  assert.equal(ins[0].def, 2); // input(2) du bras THEN créé AVANT input(9) du bras ELSE
  assert.equal(ins[1].def, 9);
  const d2 = dagOf('x = if 1 then close else { z = 1; sma(close, 3) }\nplot x');
  const srcN = d2.nodes.find((n) => n.o.op === 'src');
  assert.deepEqual({ from: srcN.from, to: srcN.to }, { from: 14, to: 19 }); // le span VIVANT (jamais celui du bras mort)
});

test('FN-R14-F3 — probeDataDiscarded sous inProbe : la cause différée d’un bind échoué SURVIT à une sonde jetée (pin (iii))', () => {
  // la sonde consommait failedBinds (réalisation) puis le rollback effaçait les causes
  // réalisées — la cause n'existait plus nulle part : « référence hors tranche » NUE
  const u = forcedUnsupInferClean('bad = { z = toFloat(if close > 5 then 1.5d else 2.5d); z + 1 }\nw = window(close, 2)\nplot vec.map(w, { q = 1; bad + q })[0]');
  assert.match(u, /décimal sous une condition RUNTIME/);
  assert.match(u, /référence « bad »/);
});

test('FN-R14-F4 — la queue na laisse FUIR formingGstar (miroir probeArm) : un kernel de bras-na sous @ live(tf) refuse ≡ jumeau', () => {
  const belt = /kernel\/retard/;
  assert.match(forcedUnsupInferClean('plot (let q = if na then close + 1 else close + sma(close, 3) in q) @ live(tf("1h"))'), belt);
  assert.match(forcedUnsupInferClean('plot (if na then close + 1 else close + sma(close, 3)) @ live(tf("1h"))'), belt); // le jumeau sans let
  // témoin : le bras MORT d'un fold cv-DÉFINI garde le restore R9 F-1 (compile)
  const B6 = { time: [0, 3600, 7200, 10800, 14400, 18000], close: [2, 8, 4, 9, 1, 7] };
  assert.deepEqual(run2n('def mk(k) = (x) -> x + k\na1 = (x) -> x + 1\nplot ((if 1 then a1 else mk(sma(close, 3)))(close)) @ live(tf("1h"))', B6), [3, 9, 5, 10, 2, 8]);
});

test('FN-R14-F5 — l’échec d’un BIND de conteneur se juge AVANT la ceinture pub-fn (un échec ne prouve pas une fonction)', () => {
  const u = forcedUnsupInferClean('pub hh = { zz = toFloat(if close > 5 then 1.5d else 2.5d); zz + 1 }\nplot hh');
  assert.match(u, /décimal sous une condition RUNTIME/);
  assert.doesNotMatch(u, /liaison-fonction/);
  // le VRAI pub-fn (RÉSULTAT fn, binds sains) garde sa ceinture
  assert.match(forcedUnsup('pub g = { k = 2; (x) -> x * k }\nplot g(close)'), /« pub » sur une liaison-fonction/);
});

// ═══ R15 — les lois PAYÉES du round adversarial 15 ═══

test('FN-R15-F1 — l’adoption HO exige un corps SANS `_` : sous wraps imbriqués, le `_` INTERNE gagne (plus jamais l’externe)', () => {
  // le gate `_` ne tire que si `_` est NON-LIÉ (R4 F-1) : sous un wrap englobant, un
  // corps-`_` fn-shaped se sondait et l'adoption () => n lisait le `_` EXTERNE — valeurs
  // FAUSSES muettes sur 8 verbes. Un corps-`_` appartient au wrap (re-lié par apply).
  assert.deepEqual(run2('plot vec.map(window(close, 2), vec.map(window(open, 2), { zk = 0; _ + zk })[0])[1]'), [NaN, 0]);
  assert.deepEqual(run2('_ = 100\nu = window(close, 2)\nplot vec.map(u, { zk = 0; _ + zk })[0]'), [NaN, 2]);
  assert.deepEqual(run2('_ = 100\nu = window(close, 2)\nplot vec.map(u, { zk = 0; _ + zk })[1]'), [2, 8]);
  // …et R9 F-2 ne re-rentre pas : UN knob pour une occurrence dans un corps-`_` wrappé
  const src = 'plot loop(2, close, vec.map(window(close, 2), (let z = _ + input(1) in z))[0])';
  assert.equal(dagOf(src).nodes.filter((n) => n.o.op === 'input').length, 1);
  // le verdict FN d'un corps-`_` reste possible (R4 F-1) — la loi FN-R4-F1 le pinne déjà ;
  // et l'adoption SANS `_` garde la linéarité R14 (la loi FN-R14-F1 le pinne)
});

test('FN-R15-F2 — la FORME du bras mort d’un fold à MARQUEUR se sonde sous FUITE formingGstar : #8.3b tire ≡ jumeau', () => {
  // le jumeau expr(If) sonde le mort par probeArm (sans restore) dès que le bras pris
  // porte un marqueur — un kernel du bras mort compilait côté fn, refusait côté données
  const belt = /kernel\/retard/;
  assert.match(forcedUnsupInferClean('plot (let q = if 1 then Map.empty(4) else Map.empty(4).insert(1, sma(close, 3)) in q.count()) @ live(tf("1h"))'), belt);
  assert.match(forcedUnsupInferClean('plot ((if 1 then Map.empty(4) else Map.empty(4).insert(1, sma(close, 3))).count()) @ live(tf("1h"))'), belt); // le jumeau
  // R16 F-3 : la cellule à bras mort CONTENEUR ({data} — le verdict-probe a déjà abaissé,
  // la fuite vient du FG CAPTURÉ, jamais d'un ré-abaissement) — c'est ELLE qui distingue
  assert.match(forcedUnsupInferClean('plot (let q = if 1 then Map.empty(4) else { ww = Map.empty(4).insert(1, sma(close, 3)); ww } in q.count()) @ live(tf("1h"))'), belt);
  // témoins : marqueur SANS kernel compile ; kernel de bras mort SANS marqueur garde le
  // restore R9 F-1 (le témoin vivant de FN-R14-F4 le pinne)
  assert.deepEqual(run2n('plot (let q = if 1 then Map.empty(4) else Map.empty(4).insert(1, close) in q.count()) @ live(tf("1h"))', { time: [0, 3600], close: [2, 8] }), [0, 0]);
});

test('FN-R15-F3 — la sonde jetée SNAPSHOT le registre failedBinds : la cause différée parle EXACTEMENT une fois', () => {
  // l'inProbe blanket (R14 F-3) empêchait la purge sur verdict null : la cause sortait
  // TROIS fois (deux réalisations sous sonde + la vraie)
  const src = 'aBad = { zz = toFloat(if close > 5 then 1.5d else 2.5d); (x) -> x + zz }\nplot (if close > 5 then aBad else aBad)(close)\nplot aBad(close)';
  const prog = ast(src);
  const res = lowerToDag(prog, inferProgram(prog));
  assert.equal(res.dag, null);
  const n = res.unsupported.filter((u) => /décimal sous une condition RUNTIME/.test(u.what)).length;
  assert.equal(n, 1);
  // …et la survie d'une cause à une sonde {data} jetée reste garantie (FN-R14-F3 la pinne)
});

// ═══ R16 — les lois PAYÉES du round adversarial 16 ═══

test('FN-R16-F1 — la fuite FG du fold-marqueur se fait SANS ré-abaisser : les chaînes de fold-marqueur restent linéaires', () => {
  // probeFGLeak(expr(deadE)) RE-abaissait le bras mort (5e résurgence du 2^d — 30 756 ms
  // à d=20, faux refus [ErrTotal] à d=13 sur données pures) ; le nœud {data} se RÉUTILISE,
  // la fuite vient du FG CAPTURÉ pendant la sonde de verdict. Sans le fix, CE test ne
  // terminerait pas (2^17 — précédent FN-R1-F3).
  const mkChain = (d, leaf) => { let b = leaf; for (let i = 0; i <= d; i++) b = `if 1 then Map.empty(4) else { z${i} = ${b}; z${i} }`; return b; };
  assert.deepEqual(run2(`a = ${mkChain(16, 'Map.empty(4).insert(1, close)')}\nplot a.count()`), [0, 0]);
  const kn = `a = ${mkChain(13, 'Map.empty(4).insert(1, close + input(1))')}\nplot a.count()`;
  assert.deepEqual(run2(kn), [0, 0]); // le faux refus R16 compile
  assert.equal(dagOf(kn).nodes.filter((n) => n.o.op === 'input').length, 0); // le knob vit en CODE MORT : sondé-jeté puis DCE (≡ jumeau/PRE)
});

test('FN-R16-F2 — le poison d’une sonde-`_` n’est JAMAIS fatal au funnel : le wrap T8 re-lie `_` (kind externe ≠, équivalence T8 restaurée)', () => {
  // sous un `_` externe de kind ≠ (record/chaîne/signal), la sonde évaluait le corps
  // fn-shaped avec le MAUVAIS `_` et son poison BLOQUAIT le wrap : faux refus au
  // diagnostic MENSONGER (« record + lit » sans addition de record au programme)
  const B4 = { close: [2, 8, 5, 9], open: [3, 7, 4, 6] };
  assert.deepEqual(run2n('plot vec.map(vec.map(window(close, 2), { aa: _ }), vec.map(window(open, 2), { z = 1; _ + z })[0])[1]', B4), [NaN, 4, 8, 5]);
  assert.deepEqual(run2n('plot vec.map(vec.map(window(close, 2), { aa: _ }), vec.map(window(open, 2), (x) -> { z = 1; x + z })[0])[1]', B4), [NaN, 4, 8, 5]); // ≡ jumeau ARROW
  // un corps SANS `_` poisonné garde ses diagnostics réels (pas de wrap-lavage)
  assert.ok(errs('w = window(close, 2)\nplot vec.map(w, { q = zz9 + 1; q })[0]').some((d) => /zz9/.test(d.message)));
  // la capture légitime R4 F-1 reste intacte (la loi FN-R4-F1 la pinne aussi)
  assert.deepEqual(run2('def useF(f, k) = f(k)\nw = window(close, 2)\nplot vec.map(w, useF((y) -> y + _, 1))[1]'), [3, 9]);
});

// ═══ R17 — les lois PAYÉES du round adversarial 17 + les 2 STATUÉS owner 2026-07-27 ═══

test('FN-R17-F1 — la sonde-`_` n’est JAMAIS fatale au lowering non plus (miroir dag de R16 F-2) : le wrap re-lie et re-juge', () => {
  const B4 = { close: [2, 8, 5, 9], open: [3, 7, 4, 6] };
  assert.deepEqual(run2n('def idf(z) = z\nplot vec.map(vec.map(window(close, 2), { aa: _ }), vec.map(window(open, 2), idf(_ + 1))[0])[1]', B4), [NaN, 4, 8, 5]);
  // le wrap re-diagnostique ce qui est réel (cause indépendante du `_` : nom inconnu)
  assert.match(forcedUnsup('w = window(close, 2)\nplot vec.map(w, { q = zz9 + _; q })[0]'), /zz9|hors tranche/);
});

test('FN-R17-F2 — cond-na aux DEUX bras DONNÉES-cassés : cst(na) ≡ jumeau (la position ne décide plus de l’acceptation)', () => {
  // les bras {data: null} (A11 & co — ifs imbriqués classifiés par le fold) dégradent en
  // cst(na) comme la queue na d'expr(If) à sondes échouées ; le résiduel « ré-évaluation
  // réelle » ne reste que pour un bras FN-cassé (consigné R8)
  assert.deepEqual(run2('def idf(z) = z\nplot idf(if na then (if 1 then toFloat(if close > 5 then 1.5d else 2.5d) else 0) else (if 1 then toFloat(if close > 5 then 1.5d else 2.5d) else 0))'), [NaN, NaN]);
  assert.deepEqual(run2('plot (if na then (if 1 then toFloat(if close > 5 then 1.5d else 2.5d) else 0) else (if 1 then toFloat(if close > 5 then 1.5d else 2.5d) else 0)) + 0'), [NaN, NaN]); // le jumeau position-donnée
});

test('FN-R17-F3 — applyDagSelToVal COMPLÈTE ses cellules données ({data:nœud}) : les chaînes de sels appliqués restent linéaires', () => {
  // rendre 'data' NU après avoir tout abaissé faisait ré-abaisser l'appel entier (6e
  // résurgence du 2^d — 17 580 ms à d=18, faux refus [ErrTotal] à d=12 avec knob).
  // Sans le fix, CE test ne terminerait pas (2^17 — précédent FN-R1-F3).
  const mkA = (d) => { let b = 'Map.empty(4).insert(1, close + input(1))'; for (let i = 0; i <= d; i++) b = `g9(${b})`; return `g9 = if close > 5 then (x) -> x else (x) -> x\na = ${b}\nplot a.count()`; };
  assert.deepEqual(run2(mkA(14)), [1, 1]); // le faux refus R17 compile
  assert.equal(dagOf(mkA(14)).nodes.filter((n) => n.o.op === 'input').length, 1);
  const mkB = (d) => { let b = 'Map.empty(4).insert(1, close)'; for (let i = 0; i <= d; i++) b = `g9(${b})`; return `g9 = if close > 5 then (x) -> x else (x) -> x\na = if 1 then Map.empty(4) else ${b}\nplot a.count()`; };
  assert.deepEqual(run2(mkB(17)), [0, 0]); // la surface R16 (fold-marqueur × sel appliqué) plate
});

test('FN-ST8 — statué owner 2026-07-27 : aux positions LAMBDA, `_` NU est TOUJOURS le placeholder — aucun rail n’y capture', () => {
  // le privilège du rail fn (la réf nue gagnait) était un accident d'ordre de résolution ;
  // les rails donnée/chaîne cédaient déjà (R15 ≡ PRE). Hors positions lambda, `_` reste
  // un nom ordinaire (« les noms ne sont jamais réservés »).
  const D = 'def dbl(x) = x * 2\n_ = dbl\nw = window(close, 2)\n';
  assert.deepEqual(run2(`${D}plot vec.map(w, _)[1]`), [2, 8]); // map identité — PAS dbl
  assert.deepEqual(run2(`${D}plot vec.map(w, _ + 0)[1]`), [2, 8]); // corps composite = wrap (inchangé)
  assert.deepEqual(run2('def dbl(x) = x * 2\n_ = dbl\nplot _(3)'), [6, 6]); // callee : le nom parle
  assert.deepEqual(run2('def dbl(x) = x * 2\n_ = dbl\ng = _\nplot g(3)'), [6, 6]); // bind-RHS : le nom parle
  assert.deepEqual(run2('_ = 100\nw = window(close, 2)\nplot vec.map(w, _)[1]'), [2, 8]); // rail donnée : identité aussi (≡ PRE)
});

test('FN-ST9 — statué owner 2026-07-27 : seed AVANT corps aux sites HO — l’identité k<id> des scripts pré-P1-a à corps-bloc est préservée', () => {
  const knobs = (src) => dagOf(src).nodes.filter((n) => n.o.op === 'input').map((n) => n.o.def ?? n.o.v);
  assert.deepEqual(knobs('plot scan(input(7), { q = input(3); q + 1 })'), [7, 3]); // scan : seed d'abord
  assert.deepEqual(knobs('def mk2(k) = (a, x) -> a + x + k\nd = Deque.of(window(close, 2))\nplot d.fold(input(7), mk2(input(3)))'), [7, 3]); // deque.fold (curry — l'arg du combinateur s'abaisse à la sonde)
  assert.deepEqual(run2('plot scan(input(7), { q = input(3); q + 1 })'), [4, 4]); // valeurs inchangées
});

// ═══ R18 — les lois PAYÉES du round adversarial 18 ═══

test('FN-R18-F1 — l’ADOPTION vaut aussi à l’INFER : un corps DONNÉE sans `_` ne se re-synthétise plus (2^d de l’infer payé, frappe dégelée)', () => {
  // le funnel sondait puis le wrap RE-synthétisait : 5 550 ms d'infer à d=20 sur données
  // pures, 21 s de frappe éditeur — le dag était plat depuis R12/R14. Sans le fix, CE
  // test ne terminerait pas (2^23 — précédent FN-R1-F3).
  const mk = (d) => { let b = 'close + input(1)'; for (let i = 0; i <= d; i++) b = `vec.map(window(close, 1), { z${i} = ${i}; ${b} })[0]`; return `plot ${b}`; };
  // R19 F-4 : d=30 — sous le mutant (adoption retirée), 2^31 évaluations ≈ des heures :
  // la suite PEND (d=22 passait en 47 s, le mutant survivait)
  assert.deepEqual(run2(mk(30)), [3, 9]);
  assert.equal(dagOf(mk(30)).nodes.filter((n) => n.o.op === 'input').length, 1);
  // arité ≠ 1 : le refus historique, sans re-synthèse (message inchangé)
  assert.match(msg('w = window(close, 2)\nplot fold(w, 0, { q = 1; q })'), /attend une lambda \(2 paramètre/);
});

test('FN-R18-F2 — la classification {data:null} TRAVERSE les binds de conteneurs : le RÉSULTAT dit le genre (cst(na) ≡ jumeau ≡ PRE)', () => {
  // un bind cassé rendait null (« fn-cassée ») : la queue na ré-évaluait et refusait un
  // programme de DONNÉES PURES que le jumeau position-donnée et PRE compilent
  const f2 = 'a9 = if na then { zq = toFloat(if close > 5 then 1.5d else 2.5d); zq } else { zq = toFloat(if open > 5 then 1.5d else 2.5d); zq }\nplot a9 + 0';
  assert.deepEqual(run2(f2), [NaN, NaN]);
  assert.deepEqual(run2('plot (if na then { zq = toFloat(if close > 5 then 1.5d else 2.5d); zq } else { zq = toFloat(if open > 5 then 1.5d else 2.5d); zq }) + 0'), [NaN, NaN]); // le jumeau
  // le contre-exemple R14 TIENT : un conteneur à résultat FN cassé parle par ses causes
  assert.match(forcedUnsupInferClean('plot ({ zz = toFloat(if close > 5 then 1.5d else 2.5d); (x) -> x + zz })(close)'), /décimal sous une condition RUNTIME/);
});

test('FN-R18-F3 — le gate `_` du dag consulte le rail DEFS : `def _` est un nom ordinaire hors positions lambda (ST8, miroir infer ≡ dag)', () => {
  assert.deepEqual(run2('def _(x) = x * 2\ng9 = _\nplot g9(3)'), [6, 6]);
  assert.deepEqual(run2('def _(x) = x * 2\nplot (if close > 5 then _ else _)(3)'), [6, 6]); // composite hors-lambda : le def parle aussi
  // …et aux positions LAMBDA le placeholder gagne toujours (ST8 intact, def compris)
  assert.deepEqual(run2('def _(x) = x * 2\nw = window(close, 2)\nplot vec.map(w, _)[1]'), [2, 8]);
});

test('FN-R18-F4 — ST9 complété : deque.map/where — lambdaOf après les nœuds structurels, l’identité k<id> pré-P1-a restaurée', () => {
  const kIds = (src) => dagOf(src).nodes.map((n, i) => (n.o.op === 'input' ? i : null)).filter((x) => x !== null);
  assert.deepEqual(kIds('d9 = Deque.of([close])\nplot d9.where({ q9 = input(3); q9 + 5 }).count()'), [16]); // ≡ PRE (k16)
  assert.deepEqual(kIds('d9 = Deque.of([close])\nplot d9.map({ q9 = input(3); q9 + 5 }).at(0)'), [8]); // ≡ PRE (k8)
});

// ═══ R19 — les lois PAYÉES du round adversarial 19 ═══

test('FN-R19-F1 — le rail defs ne lève le gate `_` que HORS positions lambda : un def `_` ne capture jamais le wrap (ST8 complet)', () => {
  const B4 = { close: [2, 8, 5, 3] };
  // le fix R18 F-3 levait le gate PARTOUT : un corps composite `_`-mentionnant sous
  // def `_` appliquait le def — valeurs fausses muettes (i7 vert, zéro diagnostic)
  assert.deepEqual(run2n('def _(x) = 42\nw9 = window(close, 2)\nplot vec.map(w9, { z = 1; _ })[1]', B4), [2, 8, 5, 3]);
  assert.deepEqual(run2n('def _(x) = 42\nw9 = window(close, 2)\nplot vec.map(w9, let q = 1 in _)[1]', B4), [2, 8, 5, 3]);
  // …et hors positions lambda, le def `_` parle toujours (FN-R18-F3 intacte)
  assert.deepEqual(run2('def _(x) = 42\ng9 = _\nplot g9(3)'), [42, 42]);
});

test('FN-R19-F2 — la classification au bind cassé juge JUSTE : suite-du-bloc marchée, null = preuve FN, le corps dit le genre d’un apply', () => {
  const BK = 'def bk9() = toFloat(if close > 5 then 1.5d else 2.5d)\n';
  const a11 = /décimal sous une condition RUNTIME/;
  // (a) une fn liée APRÈS le bind cassé est vue (la sonde marche la suite du bloc)
  assert.match(forcedUnsupInferClean(`${BK}plot ({ zz = bk9(); bb = (x) -> x + 1; bb })(close)`), a11);
  // (b) un résultat fn-CASSÉ (null) est une preuve FN — les causes parlent
  assert.match(forcedUnsupInferClean(`${BK}plot ({ q1 = bk9(); { q2 = bk9(); (x) -> x + 1 } })(close)`), a11);
  // (c) un ARG cassé : le CORPS dit le genre — fn ⇒ les vraies causes
  assert.match(forcedUnsupInferClean(`${BK}def mk9(k) = (x) -> x + k\nplot mk9(bk9())(close)`), a11);
});

test('FN-R19-F3 — l’échec de SONDE classifie aussi : plus de position-dépendance sur données pures (cst(na) ≡ jumeau)', () => {
  // les sorties « échec de sonde » rendaient null brut : la queue na refusait au bind ce
  // que la position donnée compile (belt décimale de la queue runtime comprise)
  const src = 'a9 = if na then { z9 = (if close > 5 then 1.5d else 2.5d); close } else { z8 = (if close > 5 then 1.5d else 2.5d); close }\nplot a9 + 0';
  assert.deepEqual(run2(src), [NaN, NaN]);
  assert.deepEqual(run2('plot (if na then { z9 = (if close > 5 then 1.5d else 2.5d); close } else { z8 = (if close > 5 then 1.5d else 2.5d); close }) + 0'), [NaN, NaN]); // le jumeau
  // A11 direct au bind : cause différée (≡ patron pré-P1-a), la lecture réalise
  assert.match(forcedUnsupInferClean('x9 = if close > 5 then 1.5d else 2.5d\nplot toFloat(x9)'), /décimal sous une condition RUNTIME/);
});

// ═══ R20 — les lois PAYÉES du round adversarial 20 ═══

test('FN-R20-F1 — la sonde de genre d’un apply reçoit les RAILS RÉELS : un corps rendant un param-FN reste FN (la cause A11 parle)', () => {
  const BK = 'def bk9() = toFloat(if close > 5 then 1.5d else 2.5d)\n';
  const a11 = /décimal sous une condition RUNTIME/;
  assert.match(forcedUnsupInferClean(`${BK}def id9(g, k) = g\nw9 = window(close, 2)\nplot vec.map(w9, if na then id9((x) -> x + 1, bk9()) else id9((x) -> x + 2, bk9()))[1]`), a11);
  // sanity : sans faute, le même programme compile (naLike)
  assert.deepEqual(run2('def id9(g, k) = g\nw9 = window(close, 2)\nplot vec.map(w9, if na then id9((x) -> x + 1, 0) else id9((x) -> x + 2, 0))[1]'), [NaN, NaN]);
});

test('FN-R20-F2 — la marche PRÉSERVE l’évidence : un bind fn-CASSÉ = sentinelle FN (plus jamais cst(na) muet d’une fonction, D-A8 tenu)', () => {
  const BK = 'def bk9() = toFloat(if close > 5 then 1.5d else 2.5d)\n';
  const a11 = /décimal sous une condition RUNTIME/;
  // 2 niveaux : le bloc interne fn-cassé, nommé par le résultat — les causes parlent
  assert.match(forcedUnsupInferClean(`${BK}def dbl9(x) = x * 2\nw9 = window(close, 2)\nplot vec.map(w9, if na then { z9 = { z8 = bk9(); dbl9 }; z9 } else { z9 = { z8 = bk9(); dbl9 }; z9 })[1]`), a11);
  // le corollaire D-A8 : l'infer refuse (« + » sur fn) ET le dag refuse — plus d'abaissement muet
  const p = ast(`${BK}def dbl9(x) = x * 2\na9 = if na then { z9 = { z8 = bk9(); dbl9 }; z9 } else { z9 = { z8 = bk9(); dbl9 }; z9 }\nplot a9 + 0`);
  const res = lowerToDag(p, inferProgram(p));
  assert.equal(res.dag, null);
  // le let jumeau
  assert.match(forcedUnsupInferClean(`${BK}def dbl9(x) = x * 2\nw9 = window(close, 2)\nplot vec.map(w9, if na then (let z9 = { z8 = bk9(); dbl9 } in z9) else (let z9 = { z8 = bk9(); dbl9 } in z9))[1]`), a11);
});

test('FN-R20-F3 — le callee-SEL classifie ses args cassés : le sel appliqué (placeholders na) dit le genre — la cause parle', () => {
  const BK = 'def bk9() = toFloat(if close > 5 then 1.5d else 2.5d)\n';
  const MM = 'def mA9(k) = (x) -> x + k\ndef mB9(k) = (x) -> x * k\n';
  const a11 = /décimal sous une condition RUNTIME/;
  assert.match(forcedUnsupInferClean(`${BK}${MM}w9 = window(close, 2)\nplot vec.map(w9, if na then (if close > 3 then mA9 else mB9)(bk9()) else (if close > 3 then mA9 else mB9)(bk9()))[1]`), a11);
  assert.match(forcedUnsupInferClean(`${BK}${MM}plot (if close > 3 then mA9 else mB9)(bk9())(close)`), a11);
});

test('FN-R21-F1 — APPLIQUER un bind fn-cassé = échec DONNÉES ({data: na} aux deux portes d’apply) : une application n’est pas la fonction', () => {
  const P = 'def bk9() = toFloat(if close > 5 then 1.5d else 2.5d)\ndef dbl9(x) = x * 2\n';
  // porte applyDagFnToVal : le résultat APPLIQUE le bind cassé — genre données, ≡ T19/pré-R20
  assert.deepEqual(run2(`${P}a9 = if na then { z9 = { z8 = bk9(); dbl9 }; z9(close) } else { z9 = { z8 = bk9(); dbl9 }; z9(close) }\nplot a9 + 0`), [NaN, NaN]);
  // porte applyDagLeafFromVals : la sentinelle au BRAS d'un sel appliqué (cond runtime)
  assert.deepEqual(run2(`${P}a9 = if na then { z9 = { z8 = bk9(); dbl9 }; w9 = if close > 3 then z9 else dbl9; w9(close) } else { z9 = { z8 = bk9(); dbl9 }; w9 = if close > 3 then z9 else dbl9; w9(close) }\nplot a9 + 0`), [NaN, NaN]);
  // le jumeau LET (sentinelle de scopedLetFn)
  assert.deepEqual(run2(`${P}a9 = if na then (let z9 = { z8 = bk9(); dbl9 } in z9(close)) else (let z9 = { z8 = bk9(); dbl9 } in z9(close))\nplot a9 + 0`), [NaN, NaN]);
  // hors bras mort : l'échec données DIFFÈRE (les causes parlent — pas de silence)
  assert.match(forcedUnsupInferClean(`${P}a9 = { z9 = { z8 = bk9(); dbl9 }; z9(close) }\nplot a9 + 0`), /décimal sous une condition RUNTIME/);
});

test('FN-R21-F2 — l’évidence du bind d’entrée est PASSÉE à la marche (seed), jamais re-dérivée : chaînes d=30 LINÉAIRES (8e strate du 2^d morte)', () => {
  const P = 'def bk9() = toFloat(if close > 5 then 1.5d else 2.5d)\ndef dbl9(x) = x * 2\n';
  const a11 = /décimal sous une condition RUNTIME/;
  const chain = (leaf) => { let b = leaf; for (let k = 1; k <= 30; k++) b = `{ z${k} = ${b}; z${k} }`; return `${P}a9 = ${b}\nplot a9 + 0`; };
  // chaîne DONNÉES-cassée (seed placeholder na à chaque niveau) — la cause VRAIE parle
  assert.match(forcedUnsupInferClean(chain('{ z0 = bk9(); z0 }')), a11);
  // chaîne FN-cassée (seed sentinelle à chaque niveau) — refus des deux étages, cause conservée
  const prog = ast(chain('{ z0 = bk9(); dbl9 }'));
  const inf = inferProgram(prog);
  assert.notEqual(inf.diagnostics.filter((d) => d.severity === 'error').length, 0);
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag, null);
  assert.equal(res.unsupported.some((u) => a11.test(u.what)), true);
  // (le kill du mutant est le CHRONO : re-dériver l'évidence re-double l'abaissement —
  //  T(d)=2·T(d−1), ces deux cellules passeraient de ~1 ms à ~2^34 évaluations)
});

test('FN-R21-F3 — un arg cassé ne COUPE plus le triage : l’ordre des paramètres ne change pas le genre (D-A8 tenu, la cause vraie parle)', () => {
  const BK = 'def bk9() = toFloat(if close > 5 then 1.5d else 2.5d)\n';
  const a11 = /décimal sous une condition RUNTIME/;
  // le MIROIR de FN-R20-F1 : cassé en 1er, la fn en 2e — même verdict, même cause
  assert.match(forcedUnsupInferClean(`${BK}def id9(k, g) = g\nw9 = window(close, 2)\nplot vec.map(w9, if na then id9(bk9(), (x) -> x + 1) else id9(bk9(), (x) -> x + 2))[1]`), a11);
  // arité 3, cassé en 1er, la fn au MILIEU
  assert.match(forcedUnsupInferClean(`${BK}def tri9(a, b, c) = b\nw9 = window(close, 2)\nplot vec.map(w9, if na then tri9(bk9(), (x) -> x + 1, sma(close, 2)) else tri9(bk9(), (x) -> x + 2, sma(close, 2)))[1]`), a11);
  // sain : les mêmes cellules sans faute compilent (naLike)
  assert.deepEqual(run2('def id9(k, g) = g\nw9 = window(close, 2)\nplot vec.map(w9, if na then id9(0, (x) -> x + 1) else id9(0, (x) -> x + 2))[1]'), [NaN, NaN]);
});

// ═══ P1-b — la lecture `_`-implicite aux positions d'ARGUMENT (D-B1/D-B2) ═══

test('FN-PB1 — `_`-libre à un ARGUMENT de def = lambda implicite : composé, nu (identité), 2×`_` = MÊME paramètre, chaîne _.a.b, étiquette', () => {
  assert.deepEqual(run2('def ap9(f) = f(3)\nplot ap9(_ * 2) + close * 0'), [6, 6]);
  assert.deepEqual(run2('def ap9(f) = f(3)\nplot ap9(_) + close * 0'), [3, 3]);
  assert.deepEqual(run2('def ap9(f) = f(3)\nplot ap9(_ + _) + close * 0'), [6, 6]);
  assert.deepEqual(run2('def pk9(p) = p({ a: { b: 7 } })\nplot pk9(_.a.b) + close * 0'), [7, 7]);
  assert.deepEqual(run2('def ap9(f) = f(3)\nplot ap9(f: _ * 2) + close * 0'), [6, 6]);
});

test('FN-PB2 — les APPLIES lisent aussi le `_`-argument : lam-callee, if-fonction-callee ; un corps NON-HO refuse NOMMÉ', () => {
  assert.deepEqual(run2('g9 = (f) -> f(4)\nplot g9(_ * 2) + close * 0'), [8, 8]);
  assert.deepEqual(run2('def aA9(f) = f(3)\ndef aB9(f) = f(5)\nplot (if close > 3 then aA9 else aB9)(_ * 2) + close * 0'), [10, 6]);
  const inf = inferProgram(ast('def mk9(k) = (x) -> x + k\nplot mk9(2)(_ * 3)'));
  assert.ok(inf.diagnostics.some((d) => d.severity === 'error' && /« \+ » sur une valeur-FONCTION/.test(d.message)), JSON.stringify(inf.diagnostics.map((d) => d.message)));
});

test('FN-PB3 — équivalence à l’Arrow écrite : mêmes nœuds ET mêmes octets (spans neutralisés) — le miroir exact', () => {
  const neut = (d) => JSON.stringify(d).replace(/"from":\d+,"to":\d+/g, 'S').replace(/"at":\{[^}]*\}/g, 'A');
  const dA = dagOf('def ap9(f) = f(3)\nplot ap9(_ * 2) + close * 0');
  const dB = dagOf('def ap9(f) = f(3)\nplot ap9((x) -> x * 2) + close * 0');
  assert.equal(dA.nodes.length, dB.nodes.length);
  assert.equal(neut(dA), neut(dB), 'lam implicite ≡ Arrow à l’octet (spans neutralisés)');
  const dC = dagOf('g9 = (f) -> f(4)\nplot g9(_ * 2) + close * 0');
  const dD = dagOf('g9 = (f) -> f(4)\nplot g9((x) -> x * 2) + close * 0');
  assert.equal(neut(dC), neut(dD), 'idem au lam-callee');
});

test('FN-PB4 — garde-fous : `_` LIÉ ⇒ donnée (refus nommé en position fn) ; le BIND reste ErrUnbound ; les positions à SPEC gardent le wrap T8 — SAUF les appels-combinateurs à positions-fn (prélude c-5 F-4 + defs-Arrow b-20 F-2), qui se sondent', () => {
  assert.deepEqual(run2('def id9(x) = x\n_ = 5\nplot id9(_ * 2) + close * 0'), [10, 10]);
  const inf1 = inferProgram(ast('def ap9(f) = f(3)\n_ = 5\nplot ap9(_ * 2) + close * 0'));
  assert.ok(inf1.diagnostics.some((d) => d.severity === 'error' && /lié.* à une DONNÉE/.test(d.message)), JSON.stringify(inf1.diagnostics.map((d) => d.message)));
  const inf2 = inferProgram(ast('x9 = _ + 1\nplot close'));
  assert.ok(inf2.diagnostics.some((d) => d.severity === 'error' && /identifiant non/.test(d.message)), JSON.stringify(inf2.diagnostics.map((d) => d.message)));
  assert.deepEqual(run2('w9 = window(close, 2)\nplot vec.map(w9, _ * 2)[1]'), [4, 16]);
});

test('FN-PB6 — (paiement b-1 HIGH-1) le scan de liberté honore le BINDER T8 : un wrap `_` imbriqué dans un argument N\u2019est PAS avalé — D-B2 tenu à travers les imbrications', () => {
  // la cellule du finding : PRÉ-b compilait, la lecture aveugle refusait — re-morte
  assert.deepEqual(run2('def avg9(v) = vec.fold(v, 0, (a, b) -> a + b) / 3\nw9 = window(close, 3)\nplot avg9(vec.map(w9, _ * 2))'), [NaN, NaN]);
  // wrap T8 d'un verbe CÂBLÉ (hors-table Sig) dans un argument : scan
  assert.deepEqual(run2('def id9(x) = x\nplot id9(scan(0, _ + close))'), [2, 10]);
  // UFCS (receveur-valeur) dans un argument : args sautés en bloc, le wrap interne lie
  assert.deepEqual(run2('def id9(x) = x\nw9 = window(close, 2)\nplot id9(w9.map(_ * 2))[1]'), [4, 16]);
  // la COMPOSITION par un builtin DONNÉE reste une capture externe (nz n'est pas un binder)
  assert.deepEqual(run2('def ap9(f) = f(3)\nplot ap9(nz(_) + 1) + close * 0'), [4, 4]);
  // MIXTE : `_` à une position DONNÉE d'un verbe HO (le seed) capture ; le step spec'd est protégé
  assert.deepEqual(run2('def ap9(f) = f(3)\nw9 = window(close, 2)\nplot ap9(vec.fold(w9, _, (a, b) -> a + b)) + close * 0'), [NaN, 13]);
});

test('FN-PB7 — (paiement b-1 MED-2) le rail defs R19 F-1 vaut aux ARGUMENTS : un `def _` est un nom ordinaire qui GAGNE (jamais une capture muette)', () => {
  assert.deepEqual(run2('def _(x) = x + 1\ndef ap9(f) = f(3)\nplot ap9(_) + close * 0'), [4, 4]);
  assert.deepEqual(run2('def _(x) = x + 1\ndef id9(x) = x\nplot id9(_(2)) + close * 0'), [3, 3]);
});

test('FN-PB8 — (paiement b-2 HIGH-1) le namespace opt (VIDE dans les tables, câblé dans optCall) est dans la carte : ses wraps T8 ne sont plus avalés', () => {
  assert.deepEqual(run2('def id9(x) = x\nplot id9(opt.bisect(_ - 2, 0, 5, 20)).x'), [2.000000476837158, 2.000000476837158]);
  // newton = DEUX positions lambda (0 et 1)
  assert.deepEqual(run2('def id9(x) = x\nplot id9(opt.newton(_ * _ - 4, _ + _, 3, 20)).x'), [2, 2]);
});

test('FN-PB9 — (paiement b-2 MED-2) UNSHADOWABLE vaut aussi pour une LIAISON-fn : le builtin garde ses args (skip), le shadowable garde les siens (lecture)', () => {
  // map/scan sont UNSHADOWABLE : la liaison homonyme ne désarme pas le skip — ≡ pré-b
  assert.deepEqual(run2('map = (a, b) -> a\ndef id9(x) = x\nplot id9(map([1, 2], _ * 2))[1] + close * 0'), [4, 4]);
  assert.deepEqual(run2('scan = (a, b) -> a\ndef id9(x) = x\nplot id9(scan(0, _ + 1)) + close * 0'), [1, 2]);
  // contrôle : un nom SHADOWABLE lié-fn gagne le callee ET ses args lisent le `_`
  assert.deepEqual(run2('sortBy = (a, b) -> 42\nplot sortBy(1, _ * 2) + close * 0'), [42, 42]);
});

test('FN-PB10 — (paiement b-3 HIGH-1) receveur-namespace OMBRÉ = UFCS : le scan est SHADOW-AWARE (une seule vérité, nsReceiverLive/nsNameLive)', () => {
  assert.deepEqual(run2('def s9(x) = x + 0\ntree = Tree.node(close)\nplot s9(tree.map(_ * 2).flatten()[0])'), [4, 16]);
  assert.deepEqual(run2('def s9(x) = x + 0\nMap = Map.of([{key: 1, val: close}])\nplot s9(Map.map(_ * 2).get(1))'), [4, 16]);
  assert.deepEqual(run2('def s9(x) = x + 0\nDeque = Deque.of([close])\nplot s9(Deque.map(_ * 2).peekBack())'), [4, 16]);
  // contrôle : le namespace NON-ombré garde ses index (position à spec = wrap T8)
  assert.deepEqual(run2('w9 = window(close, 2)\ndef id9(x) = x\nplot id9(vec.map(w9, _ * 2))[1]'), [4, 16]);
});

test('FN-PB11 — (paiement b-3 LOW-3) `_` en position de CALLEE est une MENTION (miroir T8) : hof9(_(3)) lit λ_. _(3)', () => {
  assert.deepEqual(run2('def hof9(g) = g((x) -> x + 1)\nplot hof9(_(3)) + close * 0'), [4, 4]);
  // le refus est NOMMÉ quand l'argument lié est une donnée (plus jamais un ErrUnbound muet)
  const inf = inferProgram(ast('def ap9(f) = f(3)\nplot ap9(_(3)) + close * 0'));
  assert.ok(inf.diagnostics.some((d) => d.severity === 'error' && /« _ » est lié à une DONNÉE/.test(d.message)), JSON.stringify(inf.diagnostics.map((d) => d.message)));
});

test('FN-PB12 — (paiement b-4 MED-1) le TROISIÈME binder : un let/bloc/destructure INTERNE qui lie `_` couvre sa suite — la donnée reste une donnée', () => {
  assert.deepEqual(run2('def d9(x) = x + 1\nplot d9(let _ = 3 in _ * 2)'), [7, 7]);
  assert.deepEqual(run2('def d9(x) = x + 1\nplot d9({ _ = 3; _ * 2 })'), [7, 7]);
  assert.deepEqual(run2('def d9(x) = x + 1\nplot d9(let {_, b} = { _: 3, b: 1 } in _ + b)'), [5, 5]);
  // un let NON-`_` ne couvre rien : la capture externe reste la règle
  assert.deepEqual(run2('def ap9(f) = f(3)\nplot ap9(let k = 2 in _ * k) + close * 0'), [6, 6]);
  // la RHS du let voit le `_` EXTERNE (le binder ne couvre que la suite)
  assert.deepEqual(run2('def ap9(f) = f(3)\nplot ap9(let k = _ + 1 in k * 2) + close * 0'), [8, 8]);
});

test('FN-PB13 — (paiement b-5 MED-1) le QUATRIÈME binder : le MOTIF-RECORD d\u2019un bras de match lie `_` (racine et charge profonde) — jamais un wildcard', () => {
  assert.deepEqual(run2('def d9(x) = x + 1\nr9 = { a: 2, _: 5 }\nplot d9(match r9 { {a, _} -> _ * 2 })'), [11, 11]);
  // le fail-open est mort : le paramètre ignoré ne compile plus — parité pré-b (refus nommé)
  const inf = inferProgram(ast('def ap9(f) = f(4)\nr9 = { a: 2, _: 5 }\nplot ap9(match r9 { {a, _} -> _ * 2 })'));
  assert.ok(inf.diagnostics.some((d) => d.severity === 'error' && /est lié.* à une DONNÉE|lié à une DONNÉE/.test(d.message)), JSON.stringify(inf.diagnostics.map((d) => d.message)));
  // charge de ctor PROFONDE (deepPattern)
  assert.deepEqual(run2('record P9 { q: num, _: num }\nvariant V9 { C9(P9) | D9 }\ndef d9(x) = x + 1\nv9 = V9.C9({ q: 1, _: 5 })\nplot d9(match v9 { C9({q, _}) -> _ * 2, D9 -> 0, na -> 0 })'), [11, 11]);
  // le motif `_` NU est un WILDCARD (ne lie rien) : la capture externe reste la règle
  assert.deepEqual(run2('def ap9(f) = f(3)\nv9 = 5\nplot ap9(match v9 { na -> 0, _ -> _ * 2 }) + close * 0'), [6, 6]);
  // le SCRUTINEE voit le `_` externe
  assert.deepEqual(run2('def ap9(f) = f({ a: 7 })\nplot ap9(match _ { {a} -> a * 2 }) + close * 0'), [14, 14]);
});

test('FN-PB14 — (paiement b-6 MED-1) le CINQUIÈME lieur : le `for` d\u2019une scène-expression lie `_` — le refus « présentation dans l\u2019analyse » ne disparaît plus', () => {
  // le fail-open : la scène-argument était lue λ_. scene{…} et compilait [20,80] là où pré-b refusait
  assert.match(forcedUnsupInferClean('def ig9(a, b) = b * 10\nplot ig9(scene { for _ in window(close, 3) { dot { at: (bar.i, _) } } }, close)'), /présentation dans l/);
  // α-rename : le même programme avec `zz` — même refus (le verdict ne dépend plus du NOM de la variable)
  assert.match(forcedUnsupInferClean('def ig9(a, b) = b * 10\nplot ig9(scene { for zz in window(close, 3) { dot { at: (bar.i, zz) } } }, close)'), /présentation dans l/);
  // témoin : la scène au BIND (hors argument) compile — `_` y est lié par le for
  assert.deepEqual(run2('s9 = scene { for _ in window(close, 2) { dot { at: (bar.i, _) } } }\nplot close'), [2, 8]);
});

test('FN-PB15 — (paiement b-7 MED-1) le rail CTORS : un constructeur nommé `_` (résolu AVANT les defs) est un nom ordinaire qui GAGNE aux arguments', () => {
  // fail-closed mort : programme légal pré-b re-compile
  assert.deepEqual(run2('variant V9 { _ | B9 }\ndef id9(x) = x\nplot match id9(_) { _ -> 1, B9 -> 2 } + close * 0'), [1, 1]);
  // fail-open mort : le refus NOMMÉ revient (une valeur ne naît plus)
  const inf = inferProgram(ast('variant V9 { _ | B9 }\ndef ap9(f) = f(3)\nplot ap9(_) + close * 0'));
  assert.ok(inf.diagnostics.some((d) => d.severity === 'error' && /lié à une DONNÉE \(V9\)/.test(d.message)), JSON.stringify(inf.diagnostics.map((d) => d.message)));
  // ctor à CHARGE : le refus d'arité revient aussi
  const inf2 = inferProgram(ast('variant V9 { _(v: num) | B9 }\ndef ap9(f) = f(3)\nplot ap9(_) + close * 0'));
  assert.ok(inf2.diagnostics.some((d) => d.severity === 'error' && /constructeur « _ » attend 1/.test(d.message)), JSON.stringify(inf2.diagnostics.map((d) => d.message)));
  // sans variant `_`, la lecture-lambda reste la règle (non-régression de la feature)
  assert.deepEqual(run2('def ap9(f) = f(3)\nplot ap9(_) + close * 0'), [3, 3]);
});

test('FN-VAGUE-1 — (sans-différé owner) les crashs dag-forcé d\u2019arité manquante sont des REFUS nommés (constOf borné + gardes opt)', () => {
  const p1 = ast('def id9(x) = x\nplot id9(opt.gradDesc((z) -> z * z, (x) -> 2 * x, 3)).x');
  assert.equal(lowerToDag(p1, inferProgram(p1)).dag, null); // crashait « reading value »
  const p2 = ast('t9 = {c: close, o: open}.toTable(4)\nplot agg(groupBy(t9, maxGroups: 2, (r) -> r.c), (g) -> { s: g.c.sum() }).s[0]');
  assert.equal(lowerToDag(p2, inferProgram(p2)).dag, null); // crashait « reading o » (constOf(-1))
});

test('FN-VAGUE-2 — (sans-différé) étiquette sur verbe HO = skip EN BLOC : la cause VRAIE parle ; tuple-let = remède NOMMÉ ; variant Map = miroir dag', () => {
  const inf = inferProgram(ast('def s9(x) = x + 0\nplot s9(opt.bisect(maxIter: 20, _ - 2, 0, 5).x)'));
  assert.ok(inf.diagnostics.some((d) => d.severity === 'error' && /étiquette « maxIter » inadmissible/.test(d.message)), JSON.stringify(inf.diagnostics.map((d) => d.message)));
  // b-9 F-1 : le label LÉGAL à sa place n'éteint plus la composition (position écrite = résolue)
  assert.deepEqual(run2('def ap9(f) = f(0)\nplot ap9(opt.bisect((z) -> z - 2, _, 5, maxIter: 20).x)'), [2.000000476837158, 2.000000476837158]);
  const pr = parseFlux('def ap9(f) = f(3)\nplot (let (a9, b9) = (4, 5) in ap9(a9 * 2)) + close * 0');
  assert.ok(pr.errors.some((e) => e.reason !== undefined && /motif de `let`/.test(e.reason)), JSON.stringify(pr.errors.map((e) => e.reason)));
  // b-10 F-1/F-2 : la présentation PAR-LIGNE (vérité unique des 2 surfaces) — le remède
  // fait taire SA ligne seulement ; une vraie erreur d'une AUTRE ligne reste audible
  const un = parseFlux('plot close +\nz9 = 1\nplot (let (a9, b9) = (4, 5) in a9) + close * 0');
  const pe = presentableParseErrors(un.errors);
  assert.ok(pe.some((e) => e.reason === undefined && e.line !== 3), 'l\u2019erreur réelle hors ligne-remède doit rester (le + pendant surface ligne 2)');
  assert.ok(pe.some((e) => e.reason !== undefined), 'le remède doit parler');
  assert.ok(!pe.some((e) => e.reason === undefined && e.line === 3), 'la cascade de la ligne du remède se tait');
  // b-11 F-1 : DEUX occurrences ⇒ DEUX remèdes (le break global re-cascadait la 2e)
  const two = parseFlux('plot (let (a9, b9) = (4, 5) in a9) + close * 0\nplot (let (c9, d9) = (1, 2) in c9) + close * 0');
  assert.equal(presentableParseErrors(two.errors).filter((e) => e.reason !== undefined).length, 2);
  assert.equal(presentableParseErrors(two.errors).length, 2);
  // b-12 (REVERT de la zone b-11 — elle avalait en silence) : le multi-ligne laisse sa
  // cascade VISIBLE (bruit assumé, jamais de silence — doctrine gravée)
  const ml = parseFlux('plot (let (a9, b9) = (4, 5)\n  in a9) + close * 0');
  const mlP = presentableParseErrors(ml.errors);
  assert.equal(mlP.filter((e) => e.reason !== undefined).length, 1);
  assert.equal(mlP.length, 7); // 1 remède + 6 bruits ligne 2 — la parité pré-b-11 exacte (bruit, jamais silence)
  // b-12 : la VRAIE faute d'un autre statement reste TOUJOURS visible (jamais avalée)
  const rf = parseFlux('plot (let (a9, b9) = (4, 5) in a9) + close * 0\nplot close +');
  const rfP = presentableParseErrors(rf.errors);
  assert.equal(rfP.filter((e) => e.reason !== undefined).length, 1);
  assert.ok(rfP.some((e) => e.reason === undefined && e.line === 2), 'la faute réelle de la ligne 2 doit rester');
  // b-12 (consignés payés) : le let COUPÉ se remédie (virgule pendante) ; forArrow = 1 panneau/ligne
  const cut = parseFlux('plot (let (a9,\n  b9) = (4, 5) in a9) + close * 0');
  assert.equal(presentableParseErrors(cut.errors).filter((e) => e.reason !== undefined).length, 1);
  const fa = parseFlux('plot close\nfor x in [1,2] -> dot { at: (x, x) }');
  assert.equal(presentableParseErrors(fa.errors).filter((e) => e.reason !== undefined).length, 1);
  // b-13 : une ligne DÉJÀ remédiée n'ouvre pas la fenêtre — pas de panneau DOUBLON qui
  // filtrerait les brutes VRAIES de la ligne suivante (4 diags ≡ b-10 : 1 remède + 3 brutes)
  const dbl = parseFlux('def f9(x) = let (a9,\nplot close +');
  const dblP = presentableParseErrors(dbl.errors);
  assert.equal(dblP.filter((e) => e.reason !== undefined).length, 1);
  assert.equal(dblP.filter((e) => e.reason === undefined && e.line === 2).length, 3);
  const p3 = ast('variant Map { A(num) | B(num) }\ndef id9(f) = f(3)\nplot(id9(match Map.A(_ + 1) { A(x) -> x, B(y) -> y }))');
  const i3 = inferProgram(p3);
  assert.notEqual(i3.diagnostics.filter((d) => d.severity === 'error').length, 0);
  assert.equal(lowerToDag(p3, i3).dag, null); // le dag PRODUISAIT (asymétrie types)
});

test('FN-PB16 — (paiement b-8 MED-1) le SEPTIÈME rail : failedBinds — un bind `_` CASSÉ garde ses causes (jamais une valeur muette, FN-R10-F2)', () => {
  assert.match(forcedUnsupInferClean('_ = close > 5 ? 1.50d : 2.50d\ndef use9(x) = 1\nplot use9(_) + close * 0'), /décimal sous une condition RUNTIME/);
  // b-9 F-2 : la CONSOMMATION (parking y9 = _) ne ré-ouvre plus le gate — drapeau monotone
  const pk = ast('_ = close > 5 ? 1.50d : 2.50d\ny9 = _\ndef use9(x) = 1\nplot use9(_) + close * 0');
  const pkRes = lowerToDag(pk, inferProgram(pk));
  assert.equal(pkRes.dag, null);
  assert.notEqual(pkRes.unsupported.length, 0);
  // re-bind VIF referme le gate par le rail env — la donnée coule
  assert.deepEqual(run2('_ = close > 5 ? 1.50d : 2.50d\n_ = 7\ndef use9(x) = x\nplot use9(_) + close * 0'), [7, 7]);
});

// ═══ P1-c — le CATALOGUE (lois c-1 MED-3 : « chaque entrée » D-C4 ; valeurs DUMPÉES avant gravure) ═══

test('FN-C1-1 — pred.* : tables de vérité, bornes INCLUSES (between), strict (outside), na', () => {
  assert.deepEqual(run2('plot pred.above(3)(close)'), [0, 1]);
  assert.deepEqual(run2('plot pred.below(3)(close)'), [1, 0]);
  assert.deepEqual(run2('plot pred.between(2, 8)(2)'), [1, 1]); // borne basse INCLUSE
  assert.deepEqual(run2('plot pred.between(2, 8)(8)'), [1, 1]); // borne haute INCLUSE
  assert.deepEqual(run2('plot pred.between(2, 8)(1)'), [0, 0]);
  assert.deepEqual(run2('plot pred.outside(2, 8)(2)'), [0, 0]); // STRICT : la borne n'est pas dehors
  assert.deepEqual(run2('plot pred.outside(2, 8)(1)'), [1, 1]);
  assert.deepEqual(run2('plot pred.isNa(na)'), [1, 1]);
  assert.deepEqual(run2('plot pred.isNa(1)'), [0, 0]);
  assert.deepEqual(run2('plot pred.not(pred.above(3))(2)'), [1, 1]);
  assert.deepEqual(run2('plot pred.all(pred.above(1), pred.below(9))(5)'), [1, 1]);
  assert.deepEqual(run2('plot pred.any(pred.above(9), pred.below(1))(5)'), [0, 0]);
  assert.deepEqual(run2('plot pred.above(3)(na)'), [NaN, NaN]);
});

test('FN-C1-2 — fn.* : const = SNAPSHOT ; compose = f∘g ; pipe = g∘f (f,g non commutants)', () => {
  assert.deepEqual(run2('k9 = 7\nc9 = fn.const(k9)\nk9 = 100\nplot c9(1) + close * 0'), [7, 7]);
  assert.deepEqual(run2('def f9(x) = x * 2\ndef g9(x) = x + 1\nplot fn.compose(f9, g9)(3) + close * 0'), [8, 8]);
  assert.deepEqual(run2('def f9(x) = x * 2\ndef g9(x) = x + 1\nplot fn.pipe(f9, g9)(3) + close * 0'), [7, 7]);
});

test('FN-C1-3 — agg.* aux graines DOCUMENTÉES (na-SKIPPING v1 — voir HIGH-2 c-1 : ≢ réducteurs table sur na, statué à part)', () => {
  assert.deepEqual(run2('plot vec.fold(window(close, 2), 0, agg.sum)'), [2, 10]);
  assert.deepEqual(run2('w9 = window(close, 2)\nplot vec.fold(w9, na, agg.lowest)'), [2, 2]);
  assert.deepEqual(run2('plot vec.fold(window(close, 2), 0, agg.count)'), [1, 2]);
});

test('FN-C2-1 — résolution : bind d\u2019un membre, refus NOMMÉ à liste, portée close M3 (un def pirate n\u2019infecte pas), remap M4 (span au site)', () => {
  assert.deepEqual(run2('k9 = order.desc\nplot k9(1, 2) + close * 0'), [1, 1]);
  const inf = inferProgram(ast('plot order.zzz(1)'));
  assert.ok(inf.diagnostics.some((d) => d.severity === 'error' && /« order\.zzz » n/.test(d.message) && /asc/.test(d.message)), JSON.stringify(inf.diagnostics.map((d) => d.message)));
  assert.deepEqual(run2('def asc(a, b) = 99\nplot order.by(fn.id)(3, 5) + close * 0'), [-1, -1]);
  const src = 'plot order.asc("a", 2) + close * 0';
  const inf2 = inferProgram(ast(src));
  const d2 = inf2.diagnostics.find((d) => d.severity === 'error');
  assert.ok(d2 !== undefined && /dans « order\.asc »/.test(d2.message), JSON.stringify(inf2.diagnostics.map((d) => d.message)));
  assert.ok(d2.from < src.length, 'le span est AU SITE, jamais 16M+');
});

test('FN-C3-14 — (paiement c-1 HIGH-1) un comparateur NORMALISÉ ne type jamais son corps : les clés DIMENSIONNÉES passent (≡ nue, octets compris) ; string refusée [CmpOrd] ; piège C intact', () => {
  assert.deepEqual(run2('w9 = window(close, 3)\nplot vec.sortBy(w9, order.by((x) -> x * 2))[0]'), [2, 2]);
  const neut = (d) => JSON.stringify(d).replace(/"from":\d+,"to":\d+/g, 'S');
  const dA = dagOf('w9 = window(close, 3)\nplot vec.sortBy(w9, order.by((x) -> x * 2))[0]');
  const dB = dagOf('w9 = window(close, 3)\nplot vec.sortBy(w9, (x) -> x * 2)[0]');
  assert.equal(neut(dA), neut(dB), 'by(clé) ≡ clé nue à l\u2019octet');
  const i1 = inferProgram(ast('w9 = window(close, 2)\nplot vec.sortBy(w9, order.by((x) -> "a"))[0]'));
  assert.ok(i1.diagnostics.some((d) => d.severity === 'error' && /CmpOrd/.test(d.message)), JSON.stringify(i1.diagnostics.map((d) => d.message)));
  const i2 = inferProgram(ast('w9 = window(close, 3)\nplot vec.sortBy(w9, (a, b) -> a - b)[0]'));
  assert.ok(i2.diagnostics.some((d) => d.severity === 'error' && /diff\u00e9rence num\u00e9rique/.test(d.message)), JSON.stringify(i2.diagnostics.map((d) => d.message)));
});

test('FN-PB17 — (paiement b-15 HIGH-1) fallback dag SANS gate `_` aux arguments : fn.id/compose(_) ≡ l\u2019Arrow, les 2 étages d\u2019accord', () => {
  assert.deepEqual(run2('def ap9(f) = f(close)\nplot ap9(fn.id(_))'), [2, 8]);
  assert.deepEqual(run2('def ap9(f) = f(close)\nplot ap9(fn.compose(_, fn.id))'), [2, 8]);
  assert.deepEqual(run2('def ap9(f) = f(close)\ndef id9(x) = x\nplot ap9(id9(_))'), [2, 8]);
});

test('FN-PB5 — portée de la lecture : la position d’argument la plus EXTERNE capture (miroir T8) ; SNAPSHOT à la création ; 2 arguments `_` = 2 lambdas DISTINCTES', () => {
  // externe : ap9 reçoit λ_. id9(_ * 2) — à l'apply, id9 voit une DONNÉE (l'interne ne capture pas)
  assert.deepEqual(run2('def ap9(f) = f(3)\ndef id9(x) = x\nplot ap9(id9(_ * 2)) + close * 0'), [6, 6]);
  // snapshot D-A3 : k9 re-lié APRÈS la création — la lambda voit l'ANCIEN k9
  assert.deepEqual(run2('def ap9(f) = f(3)\nk9 = 5\nr9 = ap9(_ * k9)\nk9 = 100\nplot r9 + close * 0'), [15, 15]);
  // chaque position d'argument porte SA lambda — `_` n'unifie pas à travers les arguments
  assert.deepEqual(run2('def two9(f, g) = f(1) + g(10)\nplot two9(_ * 2, _ * 3) + close * 0'), [32, 32]);
});

// ═══ FN-C3 — P1-c c.3 : COMPARATEURS de tri (arité [1, 2], refus dir M8, normalisation
//     D-C3-bis, réseau lexicographique M7, N_CMP_MAX M10). Chaque valeur DUMPÉE par
//     exécution avant gravure (harnais scratchpad c.3, 2026-07-27) ; run2 = I7 embarqué
//     (le `+ close * 0` ancre le sink sur les 2 barres : résultat [v, v]). ═══

test('FN-C3-1 — sortBy(v, order.asc) ≡ legacy-asc à l’OCTET (normalisation → clé identité, réseau scellé)', () => {
  const neut = (d) => JSON.stringify(d).replace(/"from":\d+,"to":\d+/g, 'S').replace(/"at":\{[^}]*\}/g, 'A');
  const dA = dagOf('v = [3, 1, 2]\nplot vec.sortBy(v, order.asc)[0]');
  const dB = dagOf('v = [3, 1, 2]\nplot vec.sortBy(v, (x) -> x)[0]');
  assert.equal(neut(dA), neut(dB), 'order.asc ≡ clé identité (octets, spans neutralisés)');
  assert.deepEqual(run2('v = [3, 1, 2]\nplot vec.sortBy(v, order.asc)[1] + close * 0'), [2, 2]); // trié [1,2,3] (dumpé)
  assert.deepEqual(run2('v = [3, 1, 2]\nplot vec.sortBy(v, order.desc)[0] + close * 0'), [3, 3]); // desc = 3 en tête (dumpé)
});

test('FN-C3-2 — order.by(fn.id) ≡ clé identité à l’octet ; order.by(_ * 1) ≡ le wrap `_ * 1` à l’octet (b∥c scalaire)', () => {
  const neut = (d) => JSON.stringify(d).replace(/"from":\d+,"to":\d+/g, 'S').replace(/"at":\{[^}]*\}/g, 'A');
  assert.equal(
    neut(dagOf('v = [3, 1, 2]\nplot vec.sortBy(v, order.by(fn.id))[0]')),
    neut(dagOf('v = [3, 1, 2]\nplot vec.sortBy(v, (x) -> x)[0]')),
  );
  assert.equal(
    neut(dagOf('w = window(close, 4)\nplot vec.sortBy(w, order.by(_ * 1))[1]')),
    neut(dagOf('w = window(close, 4)\nplot vec.sortBy(w, _ * 1)[1]')),
    'by(p) route la clé p au réseau SCELLÉ — l’émission du wrap, pas le réseau cmp',
  );
});

test('FN-C3-3 — la cellule-ancre b∥c : order.by(_.close) sur un vec de RECORDS ≡ la clé `_.close` (MÊME refus, même message — les éléments container restent hors tranche vec) [RÉCONCILIÉE b32-F-2 : le canal a MONTÉ à l’infer — la ceinture d’éléments est mirroitée, l’équivalence se prouve au nouvel étage]', () => {
  const m1 = msg('v = [{close: 3, q: 1}, {close: 1, q: 2}]\nplot vec.sortBy(v, order.by(_.close))[0].q');
  const m2 = msg('v = [{close: 3, q: 1}, {close: 1, q: 2}]\nplot vec.sortBy(v, _.close)[0].q');
  assert.equal(m1, m2, 'les deux formes refusent à l’identique (équivalence tenue sur tout le domaine)');
  assert.match(m1, /éléments SCALAIRES exigés/);
});

test('FN-C3-4 — reverse(asc) ≡ desc à l’octet ; reverse(reverse(asc)) ≡ asc ; reverse(cmp libre) inverse par c(b, a)', () => {
  const neut = (d) => JSON.stringify(d).replace(/"from":\d+,"to":\d+/g, 'S').replace(/"at":\{[^}]*\}/g, 'A');
  assert.equal(
    neut(dagOf('v = [3, 1, 2]\nplot vec.sortBy(v, order.reverse(order.asc))[0]')),
    neut(dagOf('v = [3, 1, 2]\nplot vec.sortBy(v, order.desc)[0]')),
  );
  assert.equal(
    neut(dagOf('v = [3, 1, 2]\nplot vec.sortBy(v, order.reverse(order.reverse(order.asc)))[0]')),
    neut(dagOf('v = [3, 1, 2]\nplot vec.sortBy(v, order.asc)[0]')),
  );
  // reverse d'un comparateur NON normalisable : réseau cmp inversé c(b, a) — dumpé [3, 2, 1]
  assert.deepEqual(run2('v = [3, 1, 2]\nplot vec.sortBy(v, order.reverse((a, b) -> if a < b then -1 else if a > b then 1 else 0))[0] + close * 0'), [3, 3]);
});

test('FN-C3-5 — then(by(a), by(b)) LEXICOGRAPHIQUE (réseau multi-clés) + aplatissement récursif (3 clés) — valeurs dumpées', () => {
  // [31, 12, 32, 11] par (dizaine, unité) → [11, 12, 31, 32] (dumpé)
  const src = (i) => `v = [31, 12, 32, 11]\nplot vec.sortBy(v, order.then(order.by((x) -> math.floor(x / 10)), order.by((x) -> x % 10)))[${i}] + close * 0`;
  assert.deepEqual(run2(src(0)), [11, 11]);
  assert.deepEqual(run2(src(1)), [12, 12]);
  assert.deepEqual(run2(src(2)), [31, 31]);
  assert.deepEqual(run2(src(3)), [32, 32]);
  // then(a, then(b, c)) = 3 clés aplaties : [212, 211, 122] → [122, 211, 212] (dumpé)
  assert.deepEqual(run2('v = [212, 211, 122]\nplot vec.sortBy(v, order.then(order.by((x) -> math.floor(x / 100)), order.then(order.by((x) -> math.floor(x / 10) % 10), order.by((x) -> x % 10))))[0] + close * 0'), [122, 122]);
});

test('FN-C3-6 — STABILITÉ pinnée : ex-æquo PLEIN garde l’ordre d’ORIGINE — clés normalisées, then-complet ET cmp libre (dumpé)', () => {
  // toutes clés égales (dizaine, puis constante) : [13, 11, 12] reste [13, 11, 12]
  const kSrc = (i) => `v = [13, 11, 12]\nplot vec.sortBy(v, order.then(order.by((x) -> math.floor(x / 10)), order.by((x) -> 0)))[${i}] + close * 0`;
  assert.deepEqual(run2(kSrc(0)), [13, 13]);
  assert.deepEqual(run2(kSrc(1)), [11, 11]);
  assert.deepEqual(run2(kSrc(2)), [12, 12]);
  // mix ex-æquo/tri : [23, 13, 21] par (dizaine, 0-desc) → [13, 23, 21] (23 avant 21 : origine)
  assert.deepEqual(run2('v = [23, 13, 21]\nplot vec.sortBy(v, order.then(order.by((x) -> math.floor(x / 10)), order.byDesc((x) -> 0)))[1] + close * 0'), [23, 23]);
  // cmp LIBRE sur la dizaine seule : c == 0 ⇒ slot (ordre d'origine) — [13, 11, 12] tenu
  const cSrc = (i) => `v = [13, 11, 12]\nplot vec.sortBy(v, (a, b) -> if math.floor(a / 10) < math.floor(b / 10) then -1 else if math.floor(a / 10) > math.floor(b / 10) then 1 else 0)[${i}] + close * 0`;
  assert.deepEqual(run2(cSrc(0)), [13, 13]);
  assert.deepEqual(run2(cSrc(1)), [11, 11]);
});

test('FN-C3-7 — cmp ARBITRAIRE légal (if/then → dir) : ordre + na-QUEUE (éléments na) + c=na ⇒ flat-avec-slot + I7 (run2 embarqué)', () => {
  const CMP = '(a, b) -> if a < b then -1 else if a > b then 1 else 0';
  assert.deepEqual(run2(`v = [3, 1, 2]\nplot vec.sortBy(v, ${CMP})[0] + close * 0`), [1, 1]); // [1, 2, 3] (dumpé)
  assert.deepEqual(run2(`v = [3, 1, 2]\nplot vec.sortBy(v, ${CMP})[2] + close * 0`), [3, 3]);
  // éléments na en QUEUE, relatif na-vs-na = ordre d'origine : [na, 2, na, 1] → [1, 2, na, na] (dumpé)
  assert.deepEqual(run2(`v = [na, 2, na, 1]\nplot vec.sortBy(v, ${CMP})[0] + close * 0`), [1, 1]);
  assert.deepEqual(run2(`v = [na, 2, na, 1]\nplot vec.sortBy(v, ${CMP})[1] + close * 0`), [2, 2]);
  assert.deepEqual(run2n(`v = [na, 2, na, 1]\nplot vec.sortBy(v, ${CMP})[2]`, { close: [5] }), [NaN]);
  // comparateur-na TOTAL : flat-avec-slot (l'ordre d'origine, jamais un blocage) — dumpé [3, 1, 2]
  assert.deepEqual(run2('v = [3, 1, 2]\nplot vec.sortBy(v, (a, b) -> na)[0] + close * 0'), [3, 3]);
  assert.deepEqual(run2('v = [3, 1, 2]\nplot vec.sortBy(v, (a, b) -> na)[1] + close * 0'), [1, 1]);
  // sel 2-2 sous cond RUNTIME (réseau cmp distribué par select) : flippe PAR BARRE (dumpé)
  assert.deepEqual(run2('v = [3, 1, 2]\nc = close > 5\nplot vec.sortBy(v, if c then order.asc else order.desc)[0]'), [3, 1]);
});

test('FN-C3-8 — les DEUX pièges refusés NOMMÉS, même famille : booléen (Java) et différence numérique (C) ; littéral hors {−1, 0, +1} refusé (le lattice ne porte pas la valeur d’un lit — c’est Synth.cv qui juge le littéral seul ; les éléments ÉLARGIS num ferment `a − b` sur vec littéral)', () => {
  assert.match(msg('v = [3, 1, 2]\nplot vec.sortBy(v, (a, b) -> a > b)[0]'),
    /un comparateur rend un dir \(−1\/0\/\+1 — order\.asc\/order\.desc, fns §3\) ; un booléen ne dit pas l'ÉGALITÉ/);
  assert.match(msg('v = [3, 1, 2]\nplot vec.sortBy(v, (a, b) -> a - b)[0]'),
    /un comparateur rend un dir .* une différence numérique n'est pas un dir/);
  assert.match(msg('w = window(close, 4)\nplot vec.sortBy(w, (a, b) -> a - b)[0]'),
    /une différence numérique n'est pas un dir/); // éléments dim (delta) — même famille
  assert.match(msg('v = [3, 1, 2]\nplot vec.sortBy(v, (a, b) -> 5)[0]'), /le littéral 5 n'en est pas un/);
  clean('v = [3, 1, 2]\nplot vec.sortBy(v, (a, b) -> -1)[0]'); // −1 seul EST un dir (flat) — admis
  // le corps littéral d'order.asc lui-même vérifie ⇐ dir (l'arête lit ≤ dir du contrat)
  clean('v = [3, 1, 2]\nplot vec.sortBy(v, (a, b) -> if a < b then -1 else if a > b then 1 else 0)[0]');
});

test('FN-C3-9 — garde sel-arité-MIXTE (M9) : refus nommé aux DEUX étages (infer + miroir dag-forcé)', () => {
  const src = 'v = [3, 1, 2]\nc = close > 5\nplot vec.sortBy(v, if c then (x) -> x else order.asc)[0]';
  assert.match(msg(src), /les deux branches d'un if-fonction de tri doivent partager l'arité/);
  assert.match(forcedUnsup(src), /les deux branches d'un if-fonction de tri doivent partager l'arité/);
});

test('FN-C3-10 — N_CMP_MAX (M10, MESURÉ) : n = 16 passe (réseau cmp) ; n = 17 = ErrTotal au message EXACT ; la forme CLÉ tient VEC_SORT_MAX = 32', () => {
  const CMP = '(a, b) -> if a < b then -1 else if a > b then 1 else 0';
  clean(`w = window(close, 16)\nplot vec.sortBy(w, ${CMP})[0]`);
  const m = msg(`w = window(close, 17)\nplot vec.sortBy(w, ${CMP})[0]`);
  assert.equal(m, '[ErrTotal] sortBy : forme comparateur ≤ 16 éléments (le corps s\'inline par paire du réseau) — au-delà, la forme CLÉ (réseau partagé) : order.by/le catalogue passent à l\'échelle (reçu 17)');
  clean('w = window(close, 32)\nplot vec.sortBy(w, order.by(_ * 1))[0]'); // normalisé clé ⇒ réseau partagé, borne 32
  assert.match(msg('w = window(close, 17)\nplot vec.topK(w, (a, b) -> if a < b then -1 else 0, 3)[0]'), /topK : forme comparateur ≤ 16/); // topK, même borne (corps cmp non normalisable)
});

test('FN-C3-11 — topK 2-FORMES : by(fn.id) ≡ clé identité à l’octet (le pin « mêmes octets quand c = order.by(id) ») ; cmp libre = les k du TOP (dumpé) ; byDesc = le top de l’ordre inverse', () => {
  const neut = (d) => JSON.stringify(d).replace(/"from":\d+,"to":\d+/g, 'S').replace(/"at":\{[^}]*\}/g, 'A');
  assert.equal(
    neut(dagOf('w = window(close, 8)\nplot vec.topK(w, order.by(fn.id), 3)[0]')),
    neut(dagOf('w = window(close, 8)\nplot vec.topK(w, (x) -> x, 3)[0]')),
  );
  const CMP = '(a, b) -> if a < b then -1 else if a > b then 1 else 0';
  assert.deepEqual(run2(`v = [3, 1, 2]\nplot vec.topK(v, ${CMP}, 2)[0] + close * 0`), [3, 3]); // top (dumpé)
  assert.deepEqual(run2(`v = [3, 1, 2]\nplot vec.topK(v, ${CMP}, 2)[1] + close * 0`), [2, 2]); // puis 2 (dumpé)
  assert.deepEqual(run2('v = [3, 1, 2]\nplot vec.topK(v, order.byDesc(_ * 1), 2)[0] + close * 0'), [1, 1]); // top d'un ordre DESC = 1 (dumpé)
});

test('FN-C3-12 — budget/occurs À TRAVERS le prélude : by(by) refusé NOMMÉ avec provenance ; then PROFOND (9 clés aplaties) passe', () => {
  // by(by) : la clé rendue est une FONCTION — le cmp d'ordre des fns parle, remappé au site
  assert.match(msg('v = [3, 1, 2]\nplot vec.sortBy(v, order.by(order.by))[0]'),
    /clé du comparateur rend une FONCTION/); // re-pinné (paiement c-1 HIGH-1 : le chemin-clés refuse AVANT le corps — cause plus nette)
  // then-chaîne de 8 étages (9 clés) : l'aplatissement récursif tient, valeurs justes (dumpé)
  let c = 'order.asc';
  for (let i = 0; i < 8; i++) c = `order.then(order.by((x) -> x), ${c})`;
  assert.deepEqual(run2(`v = [2, 1]\nplot vec.sortBy(v, ${c})[0] + close * 0`), [1, 1]);
});

test('FN-C3-13 — le wrap `_` arité-1 INCHANGÉ à l’octet (l’Arrow écrite ≡ wrap à la position de tri) ; then-MIXTE (cmp + clé) ⇒ réseau cmp, valeurs justes', () => {
  const neut = (d) => JSON.stringify(d).replace(/"from":\d+,"to":\d+/g, 'S').replace(/"at":\{[^}]*\}/g, 'A');
  assert.equal(
    neut(dagOf('w = window(close, 4)\nplot vec.sortBy(w, _ * 2)[0]')),
    neut(dagOf('w = window(close, 4)\nplot vec.sortBy(w, (x) -> x * 2)[0]')),
    'wrap T8 ≡ Arrow écrite à la position de tri (octets, spans neutralisés)',
  );
  assert.deepEqual(run2('w = window(close, 2)\nplot vec.sortBy(w, _ * 2)[1]'), [NaN, 8]); // hier : warm-up na en queue au premier bar (dumpé)
  // then(cmp, by) MIXTE ⇒ réseau cmp — valeurs justes quand même (dumpé [11, 12, 13])
  assert.deepEqual(run2('v = [13, 11, 12]\nplot vec.sortBy(v, order.then((a, b) -> if a % 10 < b % 10 then -1 else if a % 10 > b % 10 then 1 else 0, order.by((x) -> x)))[0] + close * 0'), [11, 11]);
});

test('FN-PB18 — b-16 : `_`-implicite au BIND fn-capable (statement/let) — la sonde argMode couvre le RHS ; le gate infer TIENT au bind non-fn (typo = BRUIT)', () => {
  // RHS fn-capable d'un bind de statement : `q = twice(_ * 2)` — les DEUX étages (dumpé)
  assert.deepEqual(run2('def twice(f) = (x) -> f(f(x))\ndef ap(f) = f(3)\nq = twice(_ * 2)\nplot ap(q) + close * 0'), [12, 12]);
  // RHS fn-capable d'un let : même mécanique (dumpé)
  assert.deepEqual(run2('def ap(f) = f(3)\nplot (let q = fn.id(_) in ap(q)) + close * 0'), [3, 3]);
  // la protection anti-typo n'a PAS bougé : `x = _ + 1` (RHS non-fn) refuse à l'infer — jamais 2·close muet
  assert.deepEqual(codes('x = _ + 1\nplot close'), ['ErrUnbound']);
});

test('FN-C3-15 — c-2 H1/H2/H3 : les CANAUX traversent la clé normalisée by(f) — live ⇒ pare-feu, mesure pendante ⇒ refus, donnée ⇒ refus NOMMÉ ; témoin sain intact', () => {
  const W = 'w = window(close, 2)\n';
  // H1 : live() dans la clé — le pare-feu TIRE (le Synth DIR synthétique ne l'avale plus)
  assert.deepEqual(codes(`${W}plot vec.sortBy(w, order.by((x) -> x + live(close)))[0]`), ['ErrFirewall']);
  // H2 : mesure non normalisée dans la clé — le gate Σλ parle (measPendingOf/pxPendingOf par clé)
  assert.deepEqual(codes(`${W}plot vec.sortBy(w, order.by((x) -> unit.tempC(20) + unit.tempC(30)))[0]`), ['ErrDim']);
  // H3 : by(volume) — « p » lié à une DONNÉE, refus nommé (pv.fn exigé par cmpNormalizesToKeys)
  assert.match(msg(`${W}plot vec.sortBy(w, order.by(volume))[0]`), /« p » est lié à une DONNÉE/);
  // témoin sain : by(fn.id) trie toujours (dumpé)
  assert.deepEqual(run2(`${W}plot vec.sortBy(w, order.by(fn.id))[0]`), [2, 2]);
});

test('FN-C1-4 — MED-4 : DISCRIMINANTS du catalogue — bornes STRICTES (above/below à la borne), all≠any au même point, quatuor agg 4-distinct, last/count sautent le na', () => {
  // above/below à la borne : STRICT — 0 des deux côtés (une impl ≥/≤ rendrait 1 ; dumpé)
  assert.deepEqual(run2('plot pred.above(3)(3)'), [0, 0]);
  assert.deepEqual(run2('plot pred.below(3)(3)'), [0, 0]);
  // all/any au MÊME point (above(1) vrai, below(3) faux en 5) : 0 vs 1 — l'échange all↔any inverse (dumpé)
  assert.deepEqual(run2('plot pred.all(pred.above(1), pred.below(3))(5)'), [0, 0]);
  assert.deepEqual(run2('plot pred.any(pred.above(1), pred.below(3))(5)'), [1, 1]);
  // quatuor agg sur [2,9,1,5] — 4 valeurs DISTINCTES ⇒ chaque paire discriminée (dumpé)
  assert.deepEqual(run2('plot vec.fold([2, 9, 1, 5], na, agg.lowest) + close * 0'), [1, 1]);
  assert.deepEqual(run2('plot vec.fold([2, 9, 1, 5], na, agg.highest) + close * 0'), [9, 9]);
  assert.deepEqual(run2('plot vec.fold([2, 9, 1, 5], na, agg.first) + close * 0'), [2, 2]);
  assert.deepEqual(run2('plot vec.fold([2, 9, 1, 5], na, agg.last) + close * 0'), [5, 5]);
  // last/count avec un na au milieu : sauté, jamais absorbé (dumpé)
  assert.deepEqual(run2('plot vec.fold([3, na, 2], na, agg.last) + close * 0'), [2, 2]);
  assert.deepEqual(run2('plot vec.fold([3, na, 2], 0, agg.count) + close * 0'), [2, 2]);
});

test('FN-C1-5 — ST10 (D-C4 amendé) : agg.* SAUTE le na (nz/gardes dans la source du prélude) — le réducteur TABLE l’EMPOISONNE ; le CONTRASTE est contractuel, épinglé des deux côtés', () => {
  // fold agg.sum sur la fenêtre au warm-up ([na, 2] à bar0) : le na est SAUTÉ — 2, puis 2+8 (dumpé)
  assert.deepEqual(run2('w = window(close, 2)\nplot vec.fold(w, 0, agg.sum)'), [2, 10]);
  // le MÊME na à travers le réducteur table sum(·, 2) : POISON — na, na (dumpé)
  assert.deepEqual(run2('y = window(close, 2)[0]\nplot sum(y, 2)'), [NaN, NaN]);
});

test('FN-C1-6 — ST11 : la clé na va en QUEUE via by(p) (parité loi lambda-nue) ; by(nz) la RAMÈNE en tête — c’est la CLÉ qui gouverne, l’élément voyage', () => {
  // by(fn.id) sur [2,1,na,3] : tri [1,2,3,na] — head 1, tail na (dumpé)
  assert.deepEqual(run2('plot vec.sortBy([2, 1, na, 3], order.by(fn.id))[0] + close * 0'), [1, 1]);
  assert.deepEqual(run2('plot vec.sortBy([2, 1, na, 3], order.by(fn.id))[3] + close * 0'), [NaN, NaN]);
  // by(nz) : la clé du na devient 0 ⇒ il sort EN TÊTE — aucune queue spéciale d'ÉLÉMENT, que des clés (dumpé)
  assert.deepEqual(run2('plot vec.sortBy([2, 1, na, 3], order.by((x) -> nz(x)))[0] + close * 0'), [NaN, NaN]);
});

test('FN-C1-7 — rc1 F-4 : la GRAINE d’un agg.* est contractuelle — littéral discordant (ou na-où-numérique) REFUSÉ NOMMÉ avec remède ; graine juste, calculée, ou lambda manuelle : intactes', () => {
  // 0 avec agg.lowest : gagnerait tout fold positif en SILENCE — refus nommé + remède (dumpé)
  assert.match(msg('plot vec.fold([3, 1, 2], 0, agg.lowest) + close * 0'),
    /« agg\.lowest » attend sa graine documentée na — reçu 0 .* écris fold\(…, na, agg\.lowest\)/);
  // na avec agg.sum : na + nz(x) = na pour toujours — refus symétrique (dumpé)
  assert.deepEqual(codes('w = window(close, 2)\nplot vec.fold(w, na, agg.sum)'), ['ErrArg']);
  // e.2 (survivant FN-agg-seed-sum creusé) : le CHIFFRE de la graine documentée est LE contrat
  // du message — muté (sum 0→1), le refus subsistait mais la prescription MENTAIT (« écris
  // fold(…, 1, agg.sum) », qui calculerait FAUX) ; la loi :1823 ne lisait que le CODE.
  assert.match(msg('w = window(close, 2)\nplot vec.fold(w, na, agg.sum)'), /graine documentée 0/);
  assert.match(msg('w = window(close, 2)\nplot vec.fold(w, 0, agg.lowest)'), /graine documentée na/);
  // scan porte le MÊME contrat (accJoin partagé — dumpé)
  assert.deepEqual(codes('w = window(close, 2)\nplot vec.scan(w, 5, agg.highest)[0]'), ['ErrArg']);
  // les graines JUSTES passent (les lois FN-C1-4/5 les exécutent déjà) ; la CALCULÉE passe
  // (non prouvable statiquement) ; la lambda MANUELLE n'est jamais gatée (pas un agg.*)
  clean('k = close * 0\nplot vec.fold([3, 1, 2], k, agg.sum) + close * 0');
  clean('plot vec.fold([3, 1, 2], 0, (acc, x) -> acc + x) + close * 0');
});

test('FN-C1-8 — ST11-bis : deux RÉSEAUX, deux disciplines na (contractuel D-C4) — by(p) queue les CLÉS na (l’élément voyage avec sa clé remappée) ; le corps MANUEL pré-queue les ÉLÉMENTS na', () => {
  // mêmes données [2,1,na,3], même clé const(1) — le réseau CLÉ garde l'ordre STABLE (la clé
  // du na est 1, jamais na) ; le réseau CMP envoie l'élément na en queue (« na-cmp géré réseau »)
  const V = '[2, 1, na, 3]';
  const BY = 'order.by(fn.const(1))';
  const MY = '(a, b) -> order.asc(fn.const(1)(a), fn.const(1)(b))';
  assert.deepEqual([0, 1, 2, 3].map((k) => run2(`plot vec.sortBy(${V}, ${BY})[${k}] + close * 0`)[0]), [2, 1, NaN, 3]);
  assert.deepEqual([0, 1, 2, 3].map((k) => run2(`plot vec.sortBy(${V}, ${MY})[${k}] + close * 0`)[0]), [2, 1, 3, NaN]);
  // sur fn.id (p(na) = na) les DEUX formes coïncident — la divergence n'existe que si p REMAPPE le na
  assert.deepEqual([0, 3].map((k) => run2(`plot vec.sortBy(${V}, order.by(fn.id))[${k}] + close * 0`)[0]), [1, NaN]);
  assert.deepEqual([0, 3].map((k) => run2(`plot vec.sortBy(${V}, (a, b) -> order.asc(fn.id(a), fn.id(b)))[${k}] + close * 0`)[0]), [1, NaN]);
});

test('FN-C1-9 — rc3 F-1 : la graine agg est contractuelle à TOUS les accumulateurs (deque/Set/Map/tree.scanDown/foldAgg/stateful — plus seulement vec.fold) ; graine juste = valeur', () => {
  assert.match(msg('d = Deque.of([3, 1, 2])\nplot d.fold(0, agg.lowest) + close * 0'), /« agg\.lowest » attend sa graine documentée na/);
  assert.deepEqual(run2('d = Deque.of([3, 1, 2])\nplot d.fold(na, agg.lowest) + close * 0'), [1, 1]);
  assert.deepEqual(codes('s = Set.of([3, 1, 2])\nplot s.fold(0, agg.lowest) + close * 0'), ['ErrArg']);
  assert.deepEqual(codes('plot stateful(5, agg.highest) + close * 0'), ['ErrArg']); // le consigné de la vague b-16×c-2, payé
  assert.match(msg('plot stateful(na, agg.count) + close * 0'), /graine documentée 0/); // c13-F-4 : LA cellule stateful qui passe par le CONTRAT de graine (l'autre passait par le gate record) — son ablation rougit ici
  assert.deepEqual(codes('tc = Tree.unfold(3.0, (s) -> { value: s, kids: [s + 1.0] }, 3)\nd = tc.scanDown(0, agg.lowest)\nplot d.flatten()[2] + close*0'), ['ErrArg']);
  assert.deepEqual(codes('t = {c: 1, v: volume}.toTable(4)\ng = t.groupBy((r) -> r.c, maxGroups: 2).agg((x) -> { s: x.v.foldAgg(0, agg.lowest) })\nplot g.s[0] * 1'), ['ErrArg']);
});

test('FN-C1-10 — rc3 F-2 : un if-fonction d’agg.* ne contourne plus le check — refus ssi la graine est fausse pour TOUTES les feuilles ; une feuille où elle est juste = inprouvable, ça passe', () => {
  const V = 'v = [3, 1, 2]\n';
  // les DEUX branches na-bootstrap, graine 0 : faux partout — refus aux DEUX noms (dumpé)
  assert.match(msg(`${V}plot vec.fold(v, 0, if close > 0 then agg.lowest else agg.highest) + close * 0`),
    /« agg\.lowest \/ agg\.highest » attend sa graine documentée na — reçu 0/);
  // na sur sum|count : absorbant pour les deux — refus (dumpé)
  assert.deepEqual(codes(`${V}plot vec.fold(v, na, if close > 0 then agg.sum else agg.count) + close * 0`), ['ErrArg']);
  // sum|lowest avec 0 : JUSTE pour sum — inprouvable, la branche prise est runtime ⇒ passe (dumpé 6)
  assert.deepEqual(run2(`${V}plot vec.fold(v, 0, if close > 0 then agg.sum else agg.lowest) + close * 0`), [6, 6]);
});

test('FN-C1-11 — rc3 F-3 : l’OFFSET littéral de sum/count est LÉGAL (la graine 0 n’est pas structurelle — PRE-compat) ; seul le na-littéral (absorbant) reste refusé', () => {
  assert.deepEqual(run2('v = [3, 1, 2]\nplot vec.fold(v, 10, agg.sum) + close * 0'), [16, 16]); // somme + 10 (dumpé, = PRE)
  assert.deepEqual(run2('v = [3, 1, 2]\nplot vec.fold(v, 5, agg.count) + close * 0'), [8, 8]); // compte + 5 (dumpé, = PRE)
  assert.match(msg('w = window(close, 2)\nplot vec.fold(w, na, agg.sum)'), /reçu na \(ABSORBANT : chaque pas rendrait na\)/);
});

test('FN-C3-16 — rc3 F-4 rév. c-4 F-1 (ST13) : un def à paramètre PAR DÉFAUT est AMBIGU à une position de tri — refus NOMMÉ aux deux remèdes (le routage silencieux démotait un COMPARATEUR à défaut en clé : valeur fausse muette, pièges D-C3 éteints) ; by(f) lève l’ambiguïté', () => {
  const K = 'def k(x, y = 2) = x + y\nv = [3, 1, 2]\n';
  // la CLÉ à défaut : plus jamais le message « comparateur » de c-3 F-4 — l'ambiguïté nommée, remèdes cités (dumpé)
  assert.match(msg(`${K}plot vec.sortBy(v, k)[0] + close * 0`),
    /un def à paramètre PAR DÉFAUT est AMBIGU .* order\.by\(f\) pour trier par CLÉ, ou \(a, b\) -> f\(a, b\) pour le comparateur/);
  // le COMPARATEUR à défaut : hier DÉMOTÉ en clé — l'entrée sortait TELLE QUELLE, zéro diagnostic (c-4 F-1) ; refus désormais
  assert.deepEqual(codes('def c(a, b = 0) = if a < b then -1 else if a > b then 1 else 0\nplot vec.sortBy([3, 1, 2, 5, 4], c)[0] + close * 0'), ['ErrArg']);
  // le piège Java (D-C3, cellule OBLIGATOIRE) ne s'éteint plus derrière un défaut
  assert.deepEqual(codes('def c(a, b = 0) = a < b\nplot vec.sortBy([3, 1, 2], c)[0] + close * 0'), ['ErrArg']);
  // les remèdes VIVENT : by(k) = clé explicite ; la lambda 2-aire = comparateur explicite (dumpés)
  assert.deepEqual(run2(`${K}plot vec.sortBy(v, order.by(k))[0] + close * 0`), [1, 1]);
  assert.deepEqual(run2('def c(a, b = 0) = if a < b then -1 else if a > b then 1 else 0\nplot vec.sortBy([3, 1, 2], (a, b) -> c(a, b))[0] + close * 0'), [1, 1]);
  // le refus mixte {1}/{2} n'a pas bougé
  assert.match(msg('v = [3, 1, 2]\nplot vec.sortBy(v, if close > 0 then (x) -> x else (a, b) -> 0)[0] + close * 0'), /partager l'arité/);
});

test('FN-C3-17 — rc3 F-5 : la borne N_CMP_MAX ne CASCADE plus sur un argument déjà en faute (UN remède) — et tire toujours seule sur le comparateur sain trop large (FN-C3-10)', () => {
  const big = '[' + Array.from({ length: 33 }, (_, i) => 33 - i).join(', ') + ']';
  const bad = errs(`v = ${big}\nplot vec.sortBy(v, order.by(3))[0] + close * 0`);
  assert.equal(bad.length, 1); // hier : ErrArg PUIS ErrTotal au remède auto-contradictoire
  assert.equal(bad[0].code, 'ErrArg');
  const CMP = '(a, b) -> if a < b then -1 else if a > b then 1 else 0';
  assert.deepEqual(errs(`v = ${big}\nplot vec.sortBy(v, ${CMP})[0] + close * 0`).map((d) => d.code), ['ErrTotal']);
});

test('FN-PB19 — b-17 F-2 : la sonde de CALLEE (7e site b-16, dag.ts probeDataDiscarded) — une callee-EXPRESSION qui mentionne `_` vit, ≡ jumeau Arrow (hier : F1 « cible non-nominale »)', () => {
  assert.deepEqual(run2('def mk9(f) = f\nplot (mk9(_ + 1))(3) + close * 0'), [4, 4]);
  assert.deepEqual(run2('def mk9(f) = f\nplot (mk9((z9) -> z9 + 1))(3) + close * 0'), [4, 4]); // le jumeau
});

test('FN-PB20 — b-17 F-1 : un match qui REND une FONCTION est refusé NOMMÉ à l’inférence (les 2 chemins : scalaire/variant + record-destructure) — le sel/if reste LA voie, le match-DONNÉES vit', () => {
  assert.match(msg('def ap9(f) = f(3)\nq9 = match 1 { _ -> (z9) -> z9 }\nplot ap9(q9) + close * 0'),
    /un match qui REND une FONCTION — la sélection de fonctions passe par l'if-fonction/);
  assert.deepEqual(codes('def ap9(f) = f(3)\nr9 = { a: 1 }\nq9 = match r9 { { a } -> (z9) -> z9 + a }\nplot ap9(q9) + close * 0'), ['ErrArg']);
  assert.deepEqual(run2('def ap9(f) = f(3)\nq9 = if close > 0 then (z9) -> z9 else (z9) -> z9 * 2\nplot ap9(q9) + close * 0'), [3, 3]); // le jumeau sel VIT
  assert.deepEqual(run2('plot (match 1 { _ -> 7 }) + close * 0'), [7, 7]); // le match de DONNÉES n'a pas bougé
  // la lecture `_` de la tranche b tombait dans le trou (b-17 : « l'élargit ») — refus désormais
  assert.deepEqual(codes('def ap9(f) = f(3)\nq9 = match 1 { _ -> fn.id(_) }\nplot ap9(q9) + close * 0'), ['ErrArg']);
});

test('FN-C3-18 — b-18 F-2 / c-4 F-2 : la borne N_CMP_MAX ne se tait plus sur les erreurs FANTÔMES des sondes (roulées-arrière) — le slice SURVIVANT de diagnostics juge, pas un compteur monotone', () => {
  const big17 = '[' + Array.from({ length: 17 }, (_, i) => 17 - i).join(', ') + ']';
  const CMP = '(x9, y9) -> if x9 < y9 then -1 else if x9 > y9 then 1 else 0';
  // la sonde du corps-`_` erre-puis-est-jetée sur un élément RECORD : la borne doit tirer quand même (hier : silence total, F1 + éditeur muet)
  assert.deepEqual(codes(`def id9(x) = x\nrs9 = [{ a: 1 }]\nplot vec.map(rs9, vec.sortBy(vec.map(${big17}, id9(_ + 1)), ${CMP})[0])[0] + close * 0`), ['ErrTotal']);
  // le contrôle (élément num, sonde non poisonnée) tire aussi — même verdict
  assert.deepEqual(codes(`def id9(x) = x\nrs9 = [1]\nplot vec.map(rs9, vec.sortBy(vec.map(${big17}, id9(_ + 1)), ${CMP})[0])[0] + close * 0`), ['ErrTotal']);
});

test('FN-C1-12 — c-4 F-5 : le check graine ne CASCADE pas sur un pas déjà en faute (Map poisonné : les 2 causes vraies parlent, jamais le remède graine par-dessus)', () => {
  assert.equal(errs('plot Map.empty(3).insert(7, 7).fold(0, agg.lowest) + close * 0').length, 2); // PRE : 2 — le 3e (graine) ne s'ajoute plus
});

test('FN-PB21 — b-18 F-1 : le scan `_` connaît les positions du PRÉLUDE — DONNÉE compose vers l’extérieur (fn.id(_) + 1 ≡ jumeau def ≡ Arrow), FONCTION reste interne (FN-C3-2), shadowé = member-sur-donnée', () => {
  const AP = 'def ap9(f) = f(3)\n';
  // position DONNÉE (id, const) : le `_` compose — hier « + sur une valeur-FONCTION » sur un programme légal
  assert.deepEqual(run2(`${AP}plot ap9(fn.id(_) + 1) + close * 0`), [4, 4]);
  assert.deepEqual(run2(`${AP}def id9(x) = x\nplot ap9(id9(_) + 1) + close * 0`), [4, 4]); // le jumeau def (même corps 1-aire)
  assert.deepEqual(run2(`${AP}plot ap9((z9) -> fn.id(z9) + 1) + close * 0`), [4, 4]); // le jumeau Arrow
  assert.deepEqual(run2(`${AP}plot ap9(fn.const(_)(9)) + close * 0`), [3, 3]); // const : position donnée aussi
  // position FONCTION (by, compose) : lecture INTERNE inchangée (D-B1/FN-C3-2)
  assert.deepEqual(run2('w = window(close, 2)\nplot vec.sortBy(w, order.by(_ * 1))[0]'), [2, 2]);
  assert.deepEqual(run2(`${AP}def k9(x) = x + 1\nplot ap9(fn.compose(_, k9)) + close * 0`), [4, 4]);
  // ns SHADOWÉ : le scan rend la main — member-sur-donnée refuse nommé (pré-b)
  assert.deepEqual(codes(`fn = 3\n${AP}plot ap9(fn.id(_) + 1) + close * 0`), ['ErrField']);
});

test('FN-C3-19 — c-5 F-4 : le `_` aux arguments-FONCTION de TOUT combinateur (pred.not/all/any, fn.compose/pipe — plus seulement order.*) rejoint ses jumeaux lambda, aux deux étages', () => {
  const V = 'v = [3, 1, 2]\n';
  assert.deepEqual(run2(`${V}plot vec.where(v, pred.not(_ > 1))[1] + close * 0`), [1, 1]); // hier : « le corps rend une FONCTION »
  assert.deepEqual(run2(`${V}plot vec.where(v, pred.not((x) -> x > 1))[1] + close * 0`), [1, 1]); // le jumeau
  assert.deepEqual(run2('plot vec.map([3], fn.compose(_ + 1, _ * 2))[0] + close * 0'), [7, 7]);
  assert.deepEqual(run2('plot vec.map([3], fn.compose((x) -> x + 1, (x) -> x * 2))[0] + close * 0'), [7, 7]);
  assert.deepEqual(run2(`${V}plot vec.where(v, pred.all(_ > 1, _ < 3))[2] + close * 0`), [2, 2]);
});

test('FN-C3-20 — b-19 signalé-payé : VEC_SORT_MAX a son gate à l’INFÉRENCE (l’éditeur n’est plus muet — infer-clean/dag-refuse tué sur la borne sœur) ; 32 vit, les DEUX formes gatées', () => {
  const v33 = '[' + Array.from({ length: 33 }, (_, i) => 33 - i).join(', ') + ']';
  const v32 = '[' + Array.from({ length: 32 }, (_, i) => 32 - i).join(', ') + ']';
  assert.match(msg(`v = ${v33}\nplot vec.sortBy(v, (x9) -> x9)[0] + close * 0`), /sortBy : tri borné à 32 éléments .* reçu 33/);
  assert.deepEqual(codes(`v = ${v33}\nplot vec.sortBy(v, order.by(fn.id))[0] + close * 0`), ['ErrTotal']); // cmp-normalisé aussi
  assert.deepEqual(run2(`v = ${v32}\nplot vec.sortBy(v, (x9) -> x9)[0] + close * 0`), [1, 1]);
  assert.deepEqual(codes(`v = ${v33}\nplot vec.topK(v, (x9) -> x9, 3)[0] + close * 0`), ['ErrTotal']); // topK même borne
});

test('FN-C3-21 — c15-F-5 : clé/prédicat NON-SCALAIRE = refus NOMMÉ à l’INFÉRENCE (miroir verbatim du notBundle de lowering — 17 miroirs rompus tués, l’éditeur ondule) ; funnel compris ; map/fold restent LÉGAUX', () => {
  const SCAL = /doit être SCALAIRE \(un bundle record\/vec\/variant se projette d'abord : map\(v, \(r\) -> r\.champ\)\)/;
  // la clé (forme nue) : λ, def, ctor 0-aire — record, vec, variant
  assert.match(msg('plot vec.sortBy([3, 1, 2], (x9) -> {a: x9, b: x9})[0] + close * 0'), /vec\.sortBy : la clé de tri/);
  assert.match(msg('plot vec.sortBy([3, 1, 2], (x9) -> [x9, x9])[0] + close * 0'), SCAL);
  assert.deepEqual(codes('def k9(x9) = {a: x9, b: x9}\nplot vec.sortBy([3, 1, 2], k9)[0] + close * 0'), ['ErrDim']);
  assert.match(msg('variant V8 { A8 | B8 }\nplot vec.sortBy([3, 1, 2], A8)[0] + close * 0'), /vec\.sortBy : la clé de tri.*SCALAIRE/);
  assert.match(msg('plot vec.topK([3, 1, 2], (x9) -> [x9, x9], 2)[0] + close * 0'), /vec\.topK : la clé de tri/);
  // le prédicat de where — l’autre site de FORME du contrat c
  assert.match(msg('plot vec.where([3, 1, 2], (x9) -> {a: x9})[0] + close * 0'), /vec\.where : le prédicat de la lambda/);
  assert.match(msg('plot vec.where([3, 1, 2], (x9) -> {a: x9})[0] + close * 0'), SCAL);
  // le funnel (comparateur normalisé → clés typées UNE À UNE, c-1 HIGH-1 étendu à la scalarité)
  assert.match(msg('plot vec.sortBy([3, 1, 2], order.by((x9) -> {a: x9}))[0] + close * 0'), /la clé du comparateur doit être SCALAIRE/);
  assert.match(msg('plot vec.sortBy([3, 1, 2], order.then(order.by((x9) -> {a: x9}), order.asc))[0] + close * 0'), /la 1re clé du comparateur doit être SCALAIRE/);
  assert.match(msg('plot vec.sortBy([3, 1, 2], order.by(fn.const({a: 1})))[0] + close * 0'), /la clé du comparateur doit être SCALAIRE/);
  // b30-F-2 : le prédicat est PARTAGÉ (isBundleKind ≡ isBundleNode du dag) — les
  // containers Map/Set/Deque/Tree sont des records au dag, même refus même texte
  assert.match(msg('plot vec.sortBy([3, 1, 2], (x9) -> Map.of([{key: x9, val: 1}]))[0] + close * 0'), SCAL);
  assert.match(msg('plot vec.where([3, 1, 2], (x9) -> Deque.of([x9]))[1] + close * 0'), SCAL);
  // c16-F-2 : le SECOND bras du même notBundle — le DÉCIMAL (A11), verbatim lowering
  assert.match(msg('plot vec.sortBy([3, 1, 2], (x9) -> 1.50d)[0] + close * 0'), /vec\.sortBy : la clé de tri décimal — convertir avec toFloat \(A11\)/);
  assert.match(msg('plot vec.sortBy([3, 1, 2], order.by((x9) -> 1.50d))[0] + close * 0'), /la clé du comparateur est décimale — convertir avec toFloat/);
  // c17-F-1 : la décimalité DÉRIVÉE de l'élément vit aussi (le widening lit→num effaçait
  // la repr — le funnel type ses clés sur l'élément EXACT, miroir du chemin nu)
  assert.match(msg('plot vec.sortBy([3, 1, 2], order.by((x9) -> toDecimal(x9, 2)))[0] + close * 0'), /la clé du comparateur est décimale/);
  assert.match(msg('plot vec.sortBy([3, 1, 2], order.then(order.by(fn.id), order.by((x9) -> toDecimal(x9, 2))))[0] + close * 0'), /la 2e clé du comparateur est décimale/);
  assert.match(msg('plot vec.where([3, 1, 2], (x9) -> 1.50d)[1] + close * 0'), /vec\.where : le prédicat de la lambda décimal/);
  // c16-F-3 : le bras STRING du prédicat where (le jumeau T6 de sortBy refuse depuis
  // toujours) ; dir est un scalaire NUMÉRIQUE testé nz — LÉGAL, jamais refusé (contrôle)
  assert.match(msg('plot vec.where([3, 1, 2], (x9) -> "s")[1] + close * 0'), /vec\.where : le prédicat de la lambda rend string/);
  assert.deepEqual(run2('plot vec.where([3, 1, 2], (x9) -> order.asc(x9, 2))[1] + close * 0'), [1, 1]);
  // c17-F-5b : color est LÉGAL en prédicat (valeur numérique packée, nz la teste — le
  // trio T6 vaut pour l'ORDRE, pas la VÉRITÉ ; le refuser serait un sur-refus)
  assert.deepEqual(run2('plot vec.where([3, 1, 2], (x9) -> rgb(1, 2, 3))[1] + close * 0'), [1, 1]);
  // b31-F-2 ≡ c17-F-3 : le bras STRING des where CONTAINER (le 3e bras, même vague)
  assert.match(msg('d9 = Deque.of([3, 1, 2])\nplot d9.where((x9) -> "s").fold(0, agg.sum) + close * 0'), /prédicat de where deque : SCALAIRE exigé — une chaîne n'a pas de vérité/);
  assert.match(msg('s9 = Set.of([1, 2])\nplot s9.where((x9) -> "s").count() + close * 0'), /prédicat de where : SCALAIRE exigé — une chaîne n'a pas de vérité/);
  // b31-F-6 : la route TABLE reçoit le bras décimal ([CmpOrd] ne le couvrait pas)
  assert.match(msg('t9 = {c: close}.toTable(2)\nplot t9.sortBy((r9) -> (let x9 = r9.c in 1.50d)).c[0] + close * 0'), /sortBy : clé de tri décimale — convertir avec toFloat/);
  // b33-F-1 : LA GARDE du texte par-verbe (b32-F-4 était un paiement sans garde — son
  // ablation ne rougissait rien) : rankBy dit « clé décimale », SON texte dag
  assert.match(msg('t9 = {c: close}.toTable(2)\nplot t9.rankBy((r9) -> (let x9 = r9.c in 1.50d)).c[0] + close * 0'), /rankBy : clé décimale — convertir avec toFloat/);
  // c16-F-5 : deque/Set/Map.where — sites de consommation du catalogue : le miroir vit
  // (chaque bras SA cause — le message unique « décimal » pour un record est mort au dag)
  assert.match(msg('d9 = Deque.of([3, 1, 2])\ne9 = d9.where((x9) -> {a: x9})\nplot e9.fold(0, agg.sum) + close * 0'), /prédicat de where deque : SCALAIRE exigé \(un bundle record\/vec\/variant/);
  assert.match(msg('s9 = Set.of([1, 2])\nplot s9.where((x9) -> {a: x9}).count() + close * 0'), /prédicat de where : SCALAIRE exigé \(un bundle/);
  assert.deepEqual(run2('d9 = Deque.of([3, 1, 2])\ne9 = d9.where(pred.above(1))\nplot e9.fold(0, agg.sum) + close * 0'), [5, 5]); // CTRL catalogue
  // contrôles : le scalaire vit ; map à résultat-vec reste LÉGAL (la projection lowering) ;
  // les voisins S1 (mask/setAt/update/push/findIndex/zip/scan) gardent leur ceinture de
  // lowering — consigné daté, PAS ce refus (sonde scratchpad/fns-v15p2/p1).
  assert.deepEqual(run2('plot vec.sortBy([3, 1, 2], (x9) -> x9 * 2)[0] + close * 0'), [1, 1]);
  assert.deepEqual(run2('plot vec.map([3, 1, 2], (x9) -> [x9, x9])[0][0] + close * 0'), [3, 3]);
});

test('FN-PB22 — b-20 F-2 : la SYMÉTRIE prélude ≡ def-utilisateur du carve-out — un def à corps-Arrow (résultat toujours fn) et param appliqué se sonde aux positions à spec, comme pred.not ; les gardes tiennent', () => {
  const NOT9 = 'def not9(p) = (x) -> not (p(x))\n';
  const V = 'v = [3, 1, 2]\n';
  // hier : not9(_ > 1) refusait « rend une FONCTION » là où pred.not (verbatim) compilait — 64/84 cellules asymétriques
  assert.deepEqual(run2(`${NOT9}${V}plot vec.where(v, not9(_ > 1))[1] + close * 0`), [1, 1]);
  assert.deepEqual(run2(`${NOT9}${V}plot vec.where(v, not9((x) -> x > 1))[1] + close * 0`), [1, 1]); // le jumeau lambda
  assert.deepEqual(run2('def comp9(f, g) = (x) -> f(g(x))\nplot vec.map([3], comp9(_ + 1, _ * 2))[0] + close * 0'), [7, 7]); // compose utilisateur
  // les gardes : un def NON-Arrow (résultat pas structurellement fn) garde le wrap ; une liaison homonyme désarme
  assert.deepEqual(codes('def app9(f) = f(3)\nv = [3, 1, 2]\nplot vec.map(v, app9(_ > 1))[0] + close * 0'), ['ErrArg']);
  assert.deepEqual(run2(`${NOT9}plot (let not9 = 3 in vec.where([3, 1, 2], not9(_ > 1))[1]) + close * 0`), [1, 1]); // rév. c9-F1 : une liaison de DONNÉES ne tue plus le carve — le def garde la main (l'échelle), ≡ λ
  // la symétrie vaut aussi au DEF-ARG (les deux refusent PAREIL — signal au plot)
  assert.deepEqual(codes(`${NOT9}def ap9(f) = f(3)\nplot ap9(not9(_ > 1)) + close * 0`), ['ErrDim']);
  assert.deepEqual(codes('def ap9(f) = f(3)\nplot ap9(pred.not(_ > 1)) + close * 0'), ['ErrDim']);
});

test('FN-PB23 — rails du carve-out defs-Arrow (rév. c8-F1 : CONFINEMENT, la borne toutes-appliquées b-21 était trop large) — knob-combinateurs vivants ≡ λ, `_` en position DONNÉE ⇒ wrap, CTOR désarme, α-jumeaux identiques, count-1-arg sans fantôme', () => {
  // c8-F1 : les formes NATURELLES à knob vivent (hier : refusées 3-voix sans se nommer, PRE = 40)
  const SC = 'def scaled9(f, k) = (x) -> f(x) * k\nv9 = [3, 1, 2]\n';
  assert.deepEqual(run2(`${SC}plot vec.map(v9, scaled9(_ + 1, 10))[0] + close * 0`), [40, 40]);
  assert.deepEqual(run2(`${SC}plot vec.map(v9, scaled9((z) -> z + 1, 10))[0] + close * 0`), [40, 40]); // ≡ λ
  assert.deepEqual(run2('def m9(f, k = 2) = (x) -> f(x) * k\nplot vec.map([3], m9(_ + 1))[0] + close * 0'), [8, 8]); // défaut, 1 arg
  assert.deepEqual(run2('def pass9(f, y) = (x) -> f(x) + y\nplot vec.map([3], pass9(_ + 1, 2))[0] + close * 0'), [6, 6]); // `_` CONFINÉ à la position-fn ⇒ sonde
  // le `_` qui TOUCHE une position DONNÉE ⇒ pas de carve, wrap externe (le scan lit pareil — accord par construction)
  assert.deepEqual(codes('def pass9(f, y) = (x) -> f(x) + y\nplot vec.map([3], pass9(_ + 1, _ * 2))[0] + close * 0'), ['ErrArg']);
  // b-21 F-1 : un ctor de variant homonyme DÉSARME (pas de VAL silencieuse du def)
  // b-21 F-1 rév. b28-F-4 : LE révélateur du rail CTOR (mon ancienne cellule tombait
  // dag=null pour une AUTRE cause) — le ctor prend l'appel (ErrDim du corps), jamais le
  // fantôme « _ » du carve mordu.
  {
    const mc = msg('variant V9 { c9(a: num) | z9 }\ndef c9(f9) = (x) -> f9(x) * 3\ndef ap9(g9) = g9(2)\nplot ap9(c9(_ + 1)) + close * 0');
    assert.ok(!mc.includes('« _ »'));
    assert.deepEqual(codes('variant V9 { c9(a: num) | z9 }\ndef c9(f9) = (x) -> f9(x) * 3\ndef ap9(g9) = g9(2)\nplot ap9(c9(_ + 1)) + close * 0'), ['ErrDim']);
  }
  // c-7 F-2 : dérivation SCOPE-AWARE — α-jumeaux au MÊME verdict
  assert.deepEqual(codes('def s9(k) = (x) -> (let k = fn.id in k(x))\nv9 = [3, 1, 2]\nplot vec.map(v9, s9(_ * 2))[0] + close * 0'), ['ErrArg']);
  assert.deepEqual(codes('def s8(k) = (x) -> (let q = fn.id in q(x))\nv9 = [3, 1, 2]\nplot vec.map(v9, s8(_ * 2))[0] + close * 0'), ['ErrArg']);
  // c8-F2 : un motif nu homonyme d'un CTOR est un TEST (ne masque pas le param) — carve vivant
  assert.deepEqual(run2('variant W9 { on9 | off9 }\ndef pick9(p) = (x) -> match x > 0 { _ -> p(x) * 2 }\nplot vec.map([3], pick9(_ + 0))[0] + close * 0'), [6, 6]);
  // c8-F3 rév. b28-F-4 : LE révélateur du rail count-1-arg — avec un `_` DANS l'appel
  // (mon ancienne cellule n'en avait pas : vraie des deux côtés). HEAD : l'arité parle ;
  // sans le rail : le fantôme « _ » (mesuré : 8 programmes du corpus flippent).
  {
    const m0 = msg('def count(f9) = (x) -> f9(x) * 3\nplot vec.map([2], count(_ + 1))[0] + close * 0');
    assert.match(m0, /« count » attend 2 argument/);
    assert.ok(!m0.includes('« _ »'));
  }
});

test('FN-PB24 — b-22 (rév. du hunk b-21) : l’échelle du CALLEE est UNE — fn-liaison > DEFS > builtins > refus-DONNÉE, les 2 étages ; une liaison de DONNÉES n’a jamais rang (le def exécute, plus de ceinture menteuse ni de builtin fantôme)', () => {
  // le cas signalé b-21 : le def EXÉCUTE aux deux étages (hier : infer clean / dag ceinture menteuse)
  assert.deepEqual(run2('def c9(f, g) = (x) -> f(g(x))\nc9 = 3\ny9 = c9((a) -> a + 1, (a) -> a * 2)\nplot y9(2) + close * 0'), [5, 5]);
  // b-22 F-1 : builtin-homonyme + liaison — le DEF aux deux étages (hier : infer typait le BUILTIN [sorte fantôme], le dag inlinait le def)
  assert.deepEqual(run2('def rsi(x9, n9) = x9 * 2\nrsi = 3\ny9 = rsi(close, 2)\nplot y9'), [4, 16]);
  // b-22 F-2 : l'UFCS n'est pas une référence d'identifiant — la liaison ne le capture pas
  assert.deepEqual(run2('def f9(q9, k9) = q9 + k9\nf9 = 3\nplot close.f9(2)'), [4, 10]);
  // le refus-DONNÉE reste la voix du SANS-def
  assert.match(msg('c8 = 3\ny8 = c8(1)\nplot y8 + close * 0'), /« c8 » est lié à une DONNÉE/);
  // hoisting + poison-silence inchangés
  assert.deepEqual(run2('y9 = f9(1)\ndef f9(x) = x + 1\nplot y9 + close * 0'), [2, 2]);
  assert.equal(errs('c7 = zz7 + 1\ndef c7(x) = x\ny7 = c7(1)\nplot y7 + close * 0').length, 1);
});

test('FN-PB25 — c-9/b-23 : L’ÉCHELLE est UNE et les rails du carve LA citent — liaison-DONNÉE sans rang (d9(_ + 1, 10) ≡ λ), étiquettes = liaison D14 (rév. b24-F-1 : positionnels au COMPTEUR — FN-PB26), rung CTOR au dag (la valeur muette P1-a morte), param-vs-def = contrat pré-campagne', () => {
  const D9 = 'def d9(f9, k9) = (x) -> f9(x) * k9\nd9 = 3\nv9 = [3, 1, 2]\n';
  // c9-F1 : une liaison de DONNÉES ne tue plus le carve — le def garde la main, `_` ≡ λ re-tenue (hier : refus vs 40)
  assert.deepEqual(run2(D9 + 'plot vec.map(v9, d9(_ + 1, 10))[0] + close * 0'), [40, 40]);
  assert.deepEqual(run2(D9 + 'plot vec.map(v9, d9((z) -> z + 1, 10))[0] + close * 0'), [40, 40]);
  // b23-F-3 : la position d'un argument ÉTIQUETÉ est la liaison D14 — les deux ordres vivent (hier : le second refusait)
  assert.deepEqual(run2('def sc9(f9, k9) = (x) -> f9(x) * k9\nplot vec.map([2], sc9(f9: _ + 1, k9: 10))[0] + close * 0'), [30, 30]);
  assert.deepEqual(run2('def sc9(f9, k9) = (x) -> f9(x) * k9\nplot vec.map([2], sc9(k9: 10, f9: _ + 1))[0] + close * 0'), [30, 30]);
  // b23-F-1 (HIGH pré-existant P1-a, payé) : ctor-vs-def SANS `_` — le CTOR aux DEUX étages (hier : l'infer typait le ctor, le dag inlinait le def = 7 muet)
  assert.deepEqual(run2('variant V9 { A9(level: num) | B9 }\ndef A9(f9) = 7\ng9 = A9(1)\nplot (match g9 { A9(l) -> l, B9 -> 99 })'), [1, 1]);
  assert.deepEqual(run2('variant V9 { A9(level: num) | B9 }\ng9 = A9(1)\nplot (match g9 { A9(l) -> l, B9 -> 99 })'), [1, 1]); // le témoin sans def
  // c9-F2 : le rail count-1-arg vit dans defFnIdx (les 4 consommateurs) — plus de fantôme « _ » au def-arg
  assert.ok(!msg('def count(p) = (x) -> p(x)\ndef ap9(f) = f(3)\ns9 = close > 0\nplot ap9(count(s9)) + close * 0').includes('« _ »'));
  // c9-F3 (CONTRAT, ≡ pré-campagne — réouverture au GO owner) : une liaison de donnée LOCALE (param) n'a pas rang non plus — le def module exécute
  assert.deepEqual(run2('def h9(x) = x * 100\ndef g9(h9) = h9(2)\nplot g9(5) + close * 0'), [200, 200]);
  assert.deepEqual(run2('def h9(x) = x * 100\ndef g9(h9) = h9 + h9(2)\nplot g9(5) + close * 0'), [205, 205]); // valeur = param, callee = def — une portée, deux liaisons (documenté)
});

test('FN-PB26 — b-24/c-10 : le rung CTOR garde la FORME (l’UFCS d’un def-et-ctor vit), la D14 complète au confinement (positionnels au COMPTEUR), les étiquettes du prélude par SA table, ctor×liaison = DEUX régimes (contrat pré-campagne)', () => {
  // b24-F-2/c10-F-1 : l'UFCS d'un def homonyme d'un ctor vit (hier : drop dag muet, infer clean)
  assert.deepEqual(run2('variant W9 { m9(a: num) | z9 }\ndef m9(v9, k9) = v9 * k9\nplot close.m9(2)'), [4, 16]);
  assert.deepEqual(run2('variant W9 { m9(a: num) | z9 }\ndef m9(v9, k9) = v9 * k9\ng9 = m9(1)\nplot (match g9 { m9(l) -> l, z9 -> 99 })'), [1, 1]); // le rung Ident-nu tient
  // b24-F-1 : positionnel APRÈS étiquette = le compteur D14 (hier : refus, λ = 30)
  assert.deepEqual(run2('def sc9(f9, k9) = (x) -> f9(x) * k9\nplot vec.map([2], sc9(k9: 10, _ + 1))[0] + close * 0'), [30, 30]);
  // c10-F-3 : l'étiquette d'un membre QUALIFIÉ du prélude est LÉGALE par SA table — et un def sans-rapport est INERTE
  assert.deepEqual(run2('w = window(close, 2)\nplot vec.sortBy(w, order.by(p: fn.id))[0]'), [2, 2]);
  assert.deepEqual(run2('def by(zz9) = 999\nw = window(close, 2)\nplot vec.sortBy(w, order.by(p: fn.id))[0]'), [2, 2]);
  // b-24 signalé (CONTRAT ≡ pré-campagne, gravé — réouverture au GO owner) : ctor×liaison = DEUX régimes
  assert.deepEqual(run2('variant V9 { A9(a: num) | B9 }\nA9 = (z9) -> z9 * 5\nplot A9(2) + close * 0'), [10, 10]); // la fn-liaison BAT le ctor
  assert.match(msg('variant V9 { A9(a: num) | B9 }\nA9 = 3\ny9 = A9(2)\nplot y9 + close * 0'), /DONNÉE/); // la donnée-liaison refuse FACE AU CTOR (pas face au def — FN-PB24)
  // c14-F-5 RÉÉCRIT par c15-F-6b (supersède « les deux étages REFUSENT partout ») : sur
  // le TRIPLE, le dag suit LA LECTURE INFER — la liaison-DONNÉES démet le ctor, le def
  // gagne AUX DEUX ÉTAGES (l'ancienne cellule épinglait dag === null : un canal muet,
  // F-6c — les pins sont désormais VALEUR + MESSAGE).
  {
    const T = 'variant V8 { A8(a: num) | B8 }\nA8 = 3\ndef A8(x9, y9) = x9 * 2\n';
    assert.deepEqual(run2(T + 'y = A8(close, 2)\nplot y'), [4, 16]); // le def exécute (hier : dag UNSUP menteur)
    assert.match(msg(T + 'y9 = A8(1)\nplot y9 + close * 0'), /argument manquant « y9 » de A8/); // l'arité DU DEF parle (F-6c : le message, pas le silence — hier « attend 1 charge(s) », l'arité du CTOR hors-sujet)
  }
});

test('FN-PB30 — c15-F-6b : la DÉMOTION du ctor au dag sur le TRIPLE (ctor ∧ liaison-DONNÉES ∧ def) — le dag suit la lecture infer (12 cellules à message menteur mortes), UN prédicat aux TROIS lecteurs (mode-valeur, bloc ctor, def-inline du corps-λ) ; guard ÉTROIT : sans liaison ou sans def, le dispatch Q4b scellé tient', () => {
  // les 3 arités de ctor × liaison DONNÉE/signal : le def exécute aux 2 étages (hier :
  // « + sur un record/variant » ou l'arité DU CTOR hors-sujet, valeur jamais)
  assert.deepEqual(run2('variant V8 { A8(a: num) | B8 }\nA8 = 3\ndef A8(x9) = x9 * 2\ny = A8(1)\nplot y + close * 0'), [2, 2]);
  assert.deepEqual(run2('variant V8 { A8 | B8 }\nA8 = close\ndef A8(x9) = x9 * 2\ny = A8(1)\nplot y + close * 0'), [2, 2]);
  assert.deepEqual(run2('variant V8 { A8(a: num, b: num) | B8 }\nA8 = 3\ndef A8(x9, y9) = x9 * 2\ny = A8(1, 2)\nplot y + close * 0'), [2, 2]);
  // le 3e LECTEUR : le corps d'une λ-wrap (`_` aux positions-fn) passe par le def-inline
  // de call() — sans lui, « appel hors tranche » quand le mode-valeur servait déjà
  assert.deepEqual(run2('variant V8 { A8(a: num) | B8 }\nA8 = 3\ndef A8(x9) = x9 * 2\nplot vec.map([2], A8(_ + 1))[0] + close * 0'), [6, 6]);
  // b30-F-1 ≡ c16-F-1 : les RAILS DU CARVE suivent la démotion (les 2 étages) — sous le
  // TRIPLE, `_` ≡ λ à la valeur (156 paires asymétriques mortes ; le rail seul gardait
  // ctors.has inconditionnel pendant que le dispatch servait le def)
  {
    const T2 = 'variant V8 { A8(a: num) | B8 }\nA8 = 3\ndef A8(f9, k9) = (x) -> f9(x) * k9\n';
    assert.deepEqual(run2(T2 + 'plot vec.map([2], A8(_ + 1, 10))[0] + close * 0'), [30, 30]); // `_`
    assert.deepEqual(run2(T2 + 'plot vec.map([2], A8((z9) -> z9 + 1, 10))[0] + close * 0'), [30, 30]); // λ JUMEAU
    // garde ÉTROITE : ctor + def SANS liaison — les DEUX formes refusent encore (symétrie)
    const T3 = 'variant V8 { A8(a: num) | B8 }\ndef A8(f9, k9) = (x) -> f9(x) * k9\n';
    assert.ok(errs(T3 + 'plot vec.map([2], A8(_ + 1, 10))[0] + close * 0').length > 0);
    assert.ok(errs(T3 + 'plot vec.map([2], A8((z9) -> z9 + 1, 10))[0] + close * 0').length > 0);
  }
  // GUARD ÉTROIT — les régimes voisins NE BOUGENT PAS :
  // ctor + def SANS liaison : le rung CTOR tient (le variant se construit, match le voit)
  assert.deepEqual(run2('variant W9 { m9(a: num) | z9 }\ndef m9(v9, k9) = v9 * k9\ng9 = m9(1)\nplot (match g9 { m9(l) -> l, z9 -> 99 })'), [1, 1]);
  // ctor + liaison-DONNÉE SANS def : la donnée refuse FACE AU CTOR (2 régimes, FN-PB26)
  assert.match(msg('variant V9 { A9(a: num) | B9 }\nA9 = 3\ny9 = A9(2)\nplot y9 + close * 0'), /DONNÉE/);
  // ctor + fn-liaison (rung au-dessus, inatteignable par la démotion) : la liaison bat
  assert.deepEqual(run2('variant V9 { A9(a: num) | B9 }\nA9 = (z9) -> z9 * 5\nplot A9(2) + close * 0'), [10, 10]);
  // ctor QUALIFIÉ : T.A8 reste explicite même sous le TRIPLE (jamais démoté)
  assert.deepEqual(run2('variant V8 { A8(a: num) | B8 }\nA8 = 3\ndef A8(x9) = x9 * 2\ng9 = V8.A8(7)\nplot (match g9 { A8(l) -> l, B8 -> 99 })'), [7, 7]);
});

test('FN-PB27 — c-11 : le SCAN est le 5e lecteur D14 — l’orthographe étiquetée d’un membre du prélude ≡ la positionnelle (fn.id(x: _) + 1 vivait en positionnel, refusait étiqueté) ; les gates prélude sont PLATS (no-op prouvé, l’invariant mixtes=0 les garde)', () => {
  assert.deepEqual(run2('def ap9(f) = f(3)\nplot close * ap9(fn.id(x: _) + 1)'), [8, 32]); // hier : « + » sur une valeur-FONCTION
  assert.deepEqual(run2('def ap9(f) = f(3)\nplot close * ap9(fn.id(_) + 1)'), [8, 32]); // le jumeau positionnel
  assert.deepEqual(run2('w = window(close, 2)\nplot vec.sortBy(w, order.by(p: _ * 1))[0]'), [2, 2]); // `_` étiqueté à LA position-fn
});

test('FN-PB28 — b-25 F-1 : la D14 au SCAN, branche DEF comprise (mixte par définition — l’argument mixtes=0 du prélude n’y vaut pas) — l’orthographe étiquetée ≡ positionnelle ≡ λ-externe ; étiquette inconnue = fail-closed', () => {
  // le pivot b-25 : hier 6 muet (le `_` se liait À L'INTÉRIEUR au lieu de composer), jumeaux 4
  assert.deepEqual(run2('def ho9(q9) = q9(2)(3)\nplot ho9(fn.const(k: _ * 2)) + close * 0'), [4, 4]);
  assert.deepEqual(run2('def ho9(q9) = q9(2)(3)\nplot ho9(fn.const(_ * 2)) + close * 0'), [4, 4]);
  assert.deepEqual(run2('def ho9(q9) = q9(2)(3)\nplot ho9((w) -> fn.const(w * 2)) + close * 0'), [4, 4]); // le VRAI jumeau de la composition
  // la branche DEF du scan résout les étiquettes (positions mixtes réelles)
  assert.deepEqual(run2('def sc9(f9, k9) = (x) -> f9(x) * k9\ndef ap9(g) = g(2)\nplot ap9(sc9(k9: 10, _ + 1)) + close * 0'), [30, 30]);
  assert.deepEqual(run2('def sc9(f9, k9) = (x) -> f9(x) * k9\ndef ap9(g) = g(2)\nplot ap9(sc9(k9: 10, (z) -> z + 1)) + close * 0'), [30, 30]);
  assert.deepEqual(codes('def sc9(f9, k9) = (x) -> f9(x) * k9\ndef ap9(g) = g(2)\nplot ap9(sc9(zz: 10, _ + 1)) + close * 0'), ['ErrArg']); // étiquette inconnue
  // c12-F-1 : LA cellule du hunk b25-F-1 lui-même (les 6 ci-dessus survivaient à son retrait —
  // le pivot ho9 était payé par c11-F-1, branche PRÉLUDE) : le DOUBLE-APPLY d'un def à
  // position DONNÉE étiquetée — 156 divergences de VALEUR dans la classe, 0 épinglée hier
  assert.deepEqual(run2('def sc9(f9, k9) = (x) -> f9(x) * k9\ndef ho9(q9) = q9(2)(3)\nplot ho9(sc9(k9: _ + 1, fn.id)) + close * 0'), [9, 9]); // w=2 ⇒ k9=3 ⇒ id(3)·3 (dumpé)
  assert.deepEqual(run2('def sc9(f9, k9) = (x) -> f9(x) * k9\ndef ho9(q9) = q9(2)(3)\nplot ho9(sc9(fn.id, _ + 1)) + close * 0'), [9, 9]); // ≡ le VRAI jumeau positionnel (k9 en 2e — l'étiquette réordonne, le programme est le même)
  assert.deepEqual(run2('def sc9(f9, k9) = (x) -> f9(x) * k9\ndef ho9(q9) = q9(2)(3)\nplot ho9((w) -> sc9(fn.id, w + 1)) + close * 0'), [9, 9]); // ≡ λ-externe
});

test('FN-PB29 — c15-F-6a : un nom de MÉTHODE n’est pas une référence (b-22-F-2) — l’échelle MEMBER est defs > builtins, la fn-liaison ne capture JAMAIS un callee Member (l’infer suivait la liaison sur e.args SANS receveur : muet sur l’arité-def, sorte FANTÔME sinon) ; l’échelle IDENT scellée inchangée', () => {
  // LA conjonction du finding : liaison-fn + def homonyme en UFCS — refus d'ARITÉ def
  // NOMMÉ à l'infer (miroir verbatim du texte UNSUP d'hier), plus un silence
  assert.match(msg('A8 = (z9) -> z9 * 5\ndef A8(x9) = x9 * 2\nplot close.A8(2)'), /« A8 » attend 1 argument\(s\) \(x9\) — 2 positionnel\(s\) reçus/);
  // liaison arité-2 : hier l'infer refusait par LA LIAISON (« argument manquant w9 ») —
  // le message suit désormais le def (la cible réelle des deux étages)
  assert.match(msg('A8 = (z9, w9) -> z9 * w9\ndef A8(x9) = x9 * 2\nplot close.A8(2)'), /« A8 » attend 1 argument\(s\)/);
  // sorte FANTÔME morte (def-arité OK) : l'infer type le DEF, plus la liaison (lit) —
  // un def-record refuse nommé record+price là où le fantôme lit passait muet
  assert.deepEqual(run2('A8 = (z9) -> z9 * 5\ndef A8(x9, y9) = x9 * y9\nplot close.A8(2) + close * 0'), [4, 16]); // le def exécute aux 2 étages
  assert.match(msg('A8 = (z9) -> z9 * 5\ndef A8(x9, y9) = {a: x9}\nplot close.A8(2) + close * 0'), /record\{a: price\} \+ price : dimensions incompatibles/);
  // sorte FANTÔME builtin : close.rsi(14) sous une liaison rsi — l'infer type le BUILTIN
  // (osc), le + price refuse nommé (hier : liaison lit muette, le dag exécutait rsi)
  assert.match(msg('rsi = (z9) -> z9 * 5\nplot close.rsi(14) + close'), /dimensions incompatibles/);
  // contrôles : l'échelle IDENT scellée (fn-liaison > defs > builtins) NE BOUGE PAS
  assert.deepEqual(run2('A8 = (z9) -> z9 * 5\ndef A8(x9) = x9 * 2\nplot A8(3) + close * 0'), [15, 15]); // FN-PB24/25
  assert.deepEqual(run2('rsi = (z9) -> z9 * 5\nplot rsi(3) + close * 0'), [15, 15]);
  // contrôles Member : liaison seule = ErrField (consigné #2) ; def seul = arité nommée
  assert.deepEqual(codes('A8 = (z9) -> z9 * 5\nplot close.A8(2)'), ['ErrField']);
  assert.deepEqual(codes('def A8(x9) = x9 * 2\nplot close.A8(2)'), ['ErrArg']);
  // b30-F-3 : le « JAMAIS » vaut aussi pour le refus-DONNÉE et l'anti-cascade poison —
  // canvas/container/table/ns servent sous une liaison homonyme (fn, donnée, poison) ;
  // hier « spring » est lié à une DONNÉE (fn) » — auto-contradictoire, 0 forme à PRE
  assert.deepEqual(codes('spring = (z9) -> z9 * 5\ndot { at: (bar.i, close.spring()) }'), []); // le générateur canvas s'applique
  assert.deepEqual(codes('spring = 3\ndot { at: (bar.i, close.spring()) }'), []);
  assert.deepEqual(codes('mask = close\nplot vec.mask([1, 2], [1, 0])[0] + close * 0'), []);
  assert.deepEqual(codes('spring = zz8 + 1\ndot { at: (bar.i, close.spring()) }'), ['ErrUnbound']); // la liaison cassée parle UNE fois — le canvas sert quand même (pas d'anti-cascade sur un nom de méthode)
  // b31-F-1 ≡ c17-F-2 rév. b32-F-1/F-2 + c18-F-1 : le miroir « attend un vec » vit au
  // POST-PASS d'applySig — UNE vérité pour les 3 ROUTES (UFCS, qualifiée, nue via
  // délégation), topK compris, et les causes des ARGUMENTS survivent (le gate v17 au
  // point de délégation les avalait — 306 causes dont 48 badges pare-feu)
  assert.match(msg('where = 3\nplot close.where(3)'), /vec\.where attend un vec \(littéral \/ window \/ map\)/);
  assert.match(msg('plot close.where(3)'), /vec\.where attend un vec/); // le trou pré-existant sous le masque — fermé aussi
  assert.match(msg('plot vec.where(close, (x9) -> x9 > 0)[0]'), /vec\.where attend un vec/); // la route QUALIFIÉE (c18-F-1)
  assert.match(msg('plot close.topK(order.asc, 2)[0]'), /vec\.topK attend un vec/); // topK — l'asymétrie de v17 morte
  assert.deepEqual(codes('plot close.where(zz8 + 1)').sort(), ['ErrArg', 'ErrUnbound']); // b32-F-1 : les DEUX causes parlent
  assert.match(msg('plot close.where((x9) -> live(close))'), /ErrFirewall|live/); // le badge pare-feu survit (cause fatale d'arg : elle parle seule)
  // b32-F-2 : la ceinture d'ÉLÉMENTS du même site dag (verbes du contrat ; map/fold légaux)
  assert.match(msg('plot [[1, 2], [3, 4]].slice(0, 2)[0][0] + close * 0'), /vec\.slice : éléments SCALAIRES exigés/);
  assert.match(msg('plot vec.sortBy([1.5d, 2.5d], (x9) -> x9)[0] + close * 0'), /vec\.sortBy sur des éléments décimaux — convertir avec toFloat/);
  assert.deepEqual(run2('plot vec.map([[1, 2]], (x9) -> x9)[0][0] + close * 0'), [1, 1]); // CTRL : map vec-de-vec LÉGAL
  // b32-F-5(i) : le remède nomme le REÇU — un container se convertit (toVec), jamais
  // « projeter un champ » d'un Deque (classe ST12)
  assert.match(msg('d9 = Deque.of([3, 1, 2])\nplot where(d9, (x9) -> x9 > 1)[0] + close * 0'), /un container se convertit d'abord \(toVec\)/);
  // c19-F-1 rév. b34-F-1/c20-F-1/F-2 : AUCUN kind d'élément inventé — le funnel se TAIT
  // sur un récepteur non-vec (le gate parle SEUL, même pour une clé CALCULANTE), les
  // messages hors-gate gardent le RÉCEPTEUR (jamais « ⊤ »), le ⊥ garde son anti-cascade
  assert.deepEqual(codes('plot Deque.of([3, 1, 2]).sortBy(order.asc).fold(0, agg.sum) + close * 0'), ['ErrArg']);
  assert.match(msg('plot Deque.of([3, 1, 2]).sortBy(order.asc).fold(0, agg.sum) + close * 0'), /vec\.sortBy attend un vec/);
  assert.deepEqual(codes('def k9(x9) = x9 * 2\nd9 = Deque.of([3, 1, 2])\nplot d9.sortBy(order.by(k9)).fold(0, agg.sum) + close * 0'), ['ErrArg']); // clé CALCULANTE : UNE cause (ni « Deque * lit » ni « ⊤ * lit »)
  assert.match(msg('d9 = Deque.of([3, 1, 2])\nplot vec.scan(d9, 0, order.asc)[0] + close * 0'), /Deque/); // hors-gate : le message NOMME le récepteur
  assert.deepEqual(codes('plot na.map(fn.id)[0] + close * 0'), []); // ⊥ : le silence de PRE (le belt dag parle)
  assert.deepEqual(run2('def k9(a9, x9) = a9 + x9\nplot vec.fold([1, 2], 0, k9) + close * 0'), [3, 3]); // M2 : réf-de-def ≡ λ (64/104 cassées par le ⊤ d'hier)
  // b35-F-1 ≡ c21-F-1 (HIGH) : le skip du funnel lit LE prédicat partagé — sur ⊥/⊤ les
  // clés SE TYPENT (leurs fautes PROPRES parlent : un live() de clé sur récepteur na ne
  // compile plus JAMAIS) ; sur vec<bundle> le gate parle SEUL (fantôme c21-F-2 mort)
  assert.deepEqual(codes('def kl9(x9) = live(close)\nz9 = vec.sortBy(na, order.by(kl9))\nplot close'), ['ErrFirewall']);
  assert.deepEqual(codes('plot vec.sortBy([{a9: 1}], order.asc)[0] + close * 0'), ['ErrArg']); // UNE cause (la ceinture), plus la fantôme en tête
  // c19-F-2 : la ceinture d'éléments NOMME le reçu, remède JOUABLE par sorte
  assert.match(msg('plot [[1, 2], [3, 4]].slice(0, 2)[0][0] + close * 0'), /reçu vec<.*vec.*>.*élément CONTAINER\/vec reste hors tranche/);
  assert.match(msg('plot vec.where([{a: 1}, {a: 2}], (x9) -> 1)[0] + close * 0'), /reçu vec<record.*se projette d'abord \(map\(v, \(r\) -> r\.champ\)\)/);
  // c20-F-4 statué : le dag garde le texte COMBINÉ (il ne peut pas brancher par sorte —
  // un vec-bundle EST un record-op), l'infer sert le reçu + la branche jouable ; le
  // contrat = le PATRON, pas le verbatim (gravé Post-v20). Pin dag-forcé du combiné :
  assert.match(forcedUnsup('plot [[1, 2], [3, 4]].slice(0, 2)[0][0] + close * 0'), /un vec de records se projette d'abord.*élément CONTAINER reste hors tranche vec/);
  assert.deepEqual(run2('w = window(close, 2)\nplot vec.where(w, (x9) -> x9 > 0)[0]'), [NaN, 2]); // CTRL : le récepteur légal vit (warm-up na à la barre 0)
});

test('b36-F-2 (HIGH) — la REDÉCLARATION de variant homonyme est REFUSÉE (les tags repartaient de 0 : match V8.A8 { B8 -> 2 } rendait 2, A8 == B8 rendait 1, EN SILENCE) ; first-wins ; le garde croisé F1 intact', () => {
  assert.match(msg('variant V8 { A8 }\nvariant V8 { B8 }\nplot (match V8.A8 { B8 -> 2 }) + close * 0'), /variant « V8 » déjà déclaré/);
  assert.match(msg('variant V8 { A8 }\nvariant V8 { B8 }\nplot (if V8.A8 == V8.B8 then 1 else 0) + close * 0'), /variant « V8 » déjà déclaré/);
  assert.deepEqual(run2('variant V8 { A8 | B8 }\nplot (if V8.A8 == V8.B8 then 1 else 0) + close * 0'), [0, 0]); // CTRL 1 décl : distincts
  assert.match(msg('variant V8 { A8 }\nvariant W8 { A8 }\nplot 1 + close * 0'), /constructeur « A8 » déjà déclaré dans le variant/); // le garde CROISÉ tient
  assert.deepEqual(run2('variant V8 { A8(a: num) | B8 }\ng9 = V8.A8(7)\nplot (match g9 { A8(l) -> l, B8 -> 0 })'), [7, 7]); // CTRL : le nominal vit
});

test('b36-F-1/F-3 (rem1+rem2) — le prédicat partagé aux 4 LECTEURS (⊥/⊤ : clé nue et λ-clé refusent nommé) ; le pare-feu #8 traverse le skip du funnel (canaux FATAUX lus en silence)', () => {
  assert.match(msg('kstr9 = (x9) -> "s"\nplot vec.sortBy(na, kstr9)[0] + close * 0'), /scalaire ORDONNÉ/); // 3e lecteur (T6)
  assert.match(msg('plot vec.where(na, (x9) -> "s")[1] + close * 0'), /prédicat de la lambda rend string/); // 4e lecteur (where)
  assert.deepEqual(codes('def klive9(x9) = live(close)\nplot vec.sortBy([{a9: 1}], order.by(klive9))[0] + close * 0'), ['ErrFirewall']); // rem2 : le pare-feu traverse
  assert.deepEqual(codes('plot vec.sortBy([{a9: 1}], order.asc)[0] + close * 0'), ['ErrArg']); // CTRL : le fantôme reste mort (une cause)
  assert.match(msg('variant W9 { C9(a: num) | D9 }\nplot vec.where([W9.C9(1), W9.C9(2)], (x9) -> 1)[0].a + close * 0'), /élément VARIANT reste hors tranche vec/); // aVAR : le remède variant nommé (garde)
});

test('b37-F-1 ≡ c23-F-1 — les QUATRE canaux fataux traversent le skip (mesure/prix pendants ré-émis) ; b37-F-5 : une-décl-par-nom aux 3 familles (record positionnel, alias RÉTROACTIF)', () => {
  assert.deepEqual(codes('plot vec.sortBy([{a9: 1}], order.by((x9) -> unit.tempC(20) + unit.tempC(30)))[0].a9 + close * 0').sort(), ['ErrArg', 'ErrDim']); // mesure pendante + gate
  assert.deepEqual(codes('def klive9(x9) = live(close)\nplot vec.sortBy([{a9: 1}], order.by(klive9))[0].a9 + close * 0'), ['ErrFirewall']); // CTRL pare-feu
  assert.deepEqual(codes('plot vec.sortBy([{a9: 1}], order.asc)[0].a9 + close * 0'), ['ErrArg']); // CTRL fantôme mort
  assert.deepEqual(codes('zz = zz9 + 1\nplot vec.sortBy(zz, order.by(fn.id))[0] + close * 0'), ['ErrUnbound']); // aPOISON : anti-cascade une-cause
  assert.match(msg('record R9 { a: num }\nrecord R9 { b: num }\nplot 1 + close * 0'), /record « R9 » déjà déclaré/);
  assert.match(msg('type T9 = num\ntype T9 = signal\nplot 1 + close * 0'), /type « T9 » déjà déclaré/);
});

test('b39-F-4 — les cellules qui DISCRIMINENT (formes de la revue, 5/5 vérifiées contre leur ablation) : branche PRIX du skip, continue RECORD, clé par NOM, dette remT2 consignée', () => {
  // branche PRIX du skip (pend2) : le px-pendant de la clé RE-PARLE après la troncature
  // (ablation aPX mesurée : ErrArg seul — la forme c24 sur vec-bundle vivait HORS skip)
  assert.deepEqual(codes('s9 = series("BTC-USD")\nzz9 = 3\nplot vec.sortBy(zz9, order.by((x9) -> s9.high + s9.low))[0] + close * 0').sort(), ['ErrArg', 'ErrDim']);
  // b38-F-1 (continue RECORD) : la 1re décl GOUVERNE l'usage (ablation : le champ signal
  // de la décl MORTE fuyait dans Set(R9,4) ⇒ ErrArg,ErrTotalType)
  assert.deepEqual(codes('record R9 { a9: num }\nrecord R9 { b9: signal }\nrecord W9 { s: Set(R9, 4) }\nplot 1 + close * 0'), ['ErrTotalType']);
  // c24-F-1b (clé par NOM inter-familles) : refusé — l'ablation COMPILAIT (VAL:1,1)
  assert.deepEqual(codes('record N9 { a9: num }\ntype N9 = num\nplot 1 + close * 0'), ['ErrTotalType']);
  // v26bis : le canal poison-élément (1re tentative de payer la dette) RÉVERTÉ À MON
  // BANC — l'injection changeait les KINDS du corps de clé (24/36 formes, hover
  // menteur, classe c25-F-2). La dette (causes INDÉPENDANTES de l'élément tronquées
  // quand le gate parle ; oracle historique = v23 [b40-F-6]) est RE-CONSIGNÉE — ce pin
  // la DATE ; le vrai remède = flag de provenance elDep à l'émission (tranche de
  // DESIGN, GO owner).
  assert.deepEqual(codes('zz9 = 3\nplot vec.sortBy(zz9, order.by((x9) -> zzINCONNU9))[0] + close * 0'), ['ErrArg']);
});

test('v26bis — le skip sous la condition COMPLÈTE : troncature prouvée (le corps v23 — b41-F-3 : v24 contenait remT2 ; les kinds du corps ≡ PRE), canaux fataux intacts, dette CONSIGNÉE datée', () => {
  // la dette re-consignée : indépendantes-de-l'élément tronquées quand le gate parle
  assert.deepEqual(codes('zz9 = 3\nplot vec.sortBy(zz9, order.by((x9) -> zzINCONNU9 + 1))[0] + close * 0'), ['ErrArg']);
  assert.deepEqual(codes('zz9 = 3\nplot vec.topK(zz9, order.by((x9) -> zzINCONNU9))[0] + close * 0'), ['ErrArg']); // la route topK 2-args (c26-F-3) — couverte, même contrat
  assert.deepEqual(codes('zz9 = 3\nplot vec.sortBy(zz9, order.then(order.by((x9) -> x9), order.by((x9) -> zzINCONNU9)))[0] + close * 0'), ['ErrArg']);
  // impliquant l'élément : gate seul (le fantôme c21-F-2 mort — jamais une dette)
  assert.deepEqual(codes('zz9 = 3\nplot vec.sortBy(zz9, order.by((x9) -> x9.zzCHAMP9))[0] + close * 0'), ['ErrArg']);
  // canaux fataux : pare-feu #8 seul (fatal-en-amont) ; mesure pendante RÉ-ÉMISE ; contrôles
  assert.deepEqual(codes('def klive9(x9) = live(close)\nplot vec.sortBy([{a9: 1}], order.by(klive9))[0].a9 + close * 0'), ['ErrFirewall']);
  assert.deepEqual(codes('plot vec.sortBy([{a9: 1}], order.by((x9) -> unit.tempC(20) + unit.tempC(30)))[0].a9 + close * 0').sort(), ['ErrArg', 'ErrDim']);
  assert.deepEqual(codes('plot vec.sortBy([{a9: 1}], order.asc)[0].a9 + close * 0'), ['ErrArg']);
  assert.deepEqual(run2('w = window(close, 2)\nplot vec.sortBy(w, order.by(fn.id))[0]'), [2, 2]);
});

test('b40-F-1 ≡ c26-F-1 — le skip lit la condition COMPLÈTE du gate (vecReceiverGateWillSpeak) : sur récepteur POISON à kind parlant, la clé parle (v25 : « personne ne parle »)', () => {
  assert.deepEqual(codes('plot vec.sortBy({f9: (x9) -> x9}, order.by((x9) -> zzINCONNU9))[0] + close * 0').sort(), ['ErrArg', 'ErrUnbound']); // b-40 minimal : record à champ-fn = poison NON-⊤
  assert.deepEqual(codes('r9 = {f9: order.asc}\nplot vec.sortBy(r9, order.by((x9) -> zzINC9))[0] + close * 0').sort(), ['ErrArg', 'ErrUnbound']); // c-26 minimal
  // LE discriminant de la clause POST-canal (l'unbound parle par les deux chemins
  // désormais) : sur récepteur poison le FUNNEL NORMAL type ses clés sur l'élément
  // PROPRE — la classe CmpOrd (clé string) parle ; le skip (élément injecté poison) la
  // tairait. ≡ PRE — la cellule ROUGIT sous ablZ1 (clause re-retirée), vérifié.
  assert.deepEqual(codes('r9 = {f9: order.asc}\nplot vec.sortBy(r9, order.by((x9) -> "s"))[0] + close * 0').sort(), ['ErrArg', 'ErrDim']);
});

test('b41-F-2 ≡ c27-F-2 rév. P1-d.2 (b43-F-5) — la parité des orthographes sur le POISON∧PARLANT VIVANT ({inner: {cmp}} : config imbriquée refusée ⇒ record poison à kind parlant — {a9: zzINC9} était bad-gaté, INERTE) : la clé PARLE aux 3 orthographes', () => {
  assert.deepEqual(codes('plot vec.sortBy({inner: {cmp: order.asc}}, order.by((x9) -> "s"))[0] + close * 0').sort(), ['ErrArg', 'ErrDim']);
  assert.deepEqual(codes('plot vec.sortBy({inner: {cmp: order.asc}}, (x9) -> "s")[0] + close * 0').sort(), ['ErrArg', 'ErrDim']);
  assert.deepEqual(codes('r9 = {inner: {cmp: order.asc}}\nplot r9.sortBy((x9) -> "s")[0] + close * 0').sort(), ['ErrArg', 'ErrDim']);
  assert.deepEqual(codes('r9 = {inner: {cmp: order.asc}}\nplot r9.where((x9) -> "s")[0] + close * 0'), ['ErrArg']); // résidu where-UFCS CONSIGNÉ (pin daté)
  // le récepteur CONFIG (LÉGAL, refusé au gate) — verdicts datés P1-d :
  assert.deepEqual(codes('plot vec.sortBy({f9: fn.id}, order.by((x9) -> "s"))[0] + close * 0').sort(), ['ErrArg', 'ErrDim']);
  assert.deepEqual(run2('w = window(close, 2)\nplot vec.where(w, (x9) -> x9 > 0)[0]'), [NaN, 2]); // CTRL : le légal vit
});

test('b42-F-2 (remW2) rév. P1-d.2 — la parité qualifiée/UFCS/nue sur le poison∧parlant VIVANT ({inner: {…}}) : la clé string PARLE aux 3 orthographes ; {a9: zzINC9} reste un témoin bad-gaté (les 2 causes du récepteur)', () => {
  assert.deepEqual(codes('r9 = {inner: {cmp: order.asc}}\nplot sortBy(r9, (x9) -> "s")[0] + close * 0').sort(), ['ErrArg', 'ErrDim']); // nue
  assert.deepEqual(codes('r9 = {a9: zzINC9}\nplot r9.sortBy((x9) -> "s")[0] + close * 0').sort(), ['ErrArg', 'ErrUnbound']); // témoin bad-gaté (rem1 coupé par !bad — documenté)
  assert.deepEqual(run2('w = window(close, 2)\nplot w.sortBy((x9) -> x9)[0]'), [2, 2]); // CTRL : l'UFCS légal vit
});

test('c27-F-3 (documenté, ≡ pré-campagne) — l\'ALIAS mort est muet sur ses fautes propres : sa résolution est PARESSEUSE par design (params liés à l\'usage) — le miroir eager ne vaut que record/variant ; ce pin DATE l\'asymétrie', () => {
  assert.deepEqual(codes('record R9 { a9: num }\ntype R9 = NOPE9\nplot 1 + close * 0'), ['ErrTotalType']); // l'alias MORT : refus de redécl seul, NOPE9 muet (documenté)
  assert.deepEqual(codes('record R9 { a9: num }\nrecord R9 { b9: NOPE9 }\nplot 1 + close * 0').sort(), ['ErrTotalType', 'ErrUnbound']); // CTRL : les 2 familles EAGER parlent
});

test('b40-F-4/F-5 — la décl MORTE : pile amorcée au PROPRIÉTAIRE seul (plus de cycle FABRIQUÉ) ; resolveKind n\'écrit AUCUN état (maxLen restauré)', () => {
  assert.match(msg('type R9 = num\nrecord R9 { b9: R9 }\nplot 1 + close * 0'), /déjà déclaré/); // le refus…
  assert.doesNotMatch(msg('type R9 = num\nrecord R9 { b9: R9 }\nplot 1 + close * 0'), /cycliqu|cycle/); // …SANS cycle fabriqué (R9 de la décl morte = le propriétaire, légal)
  assert.doesNotMatch(msg('record R9 { a9: num }\nrecord R9 { b9: R9 }\nplot 1 + close * 0'), /cycle/);
  assert.match(msg('record C9 { c9: C9 }\nplot 1 + close * 0'), /cycle de références/); // CTRL : le VRAI cycle reste détecté
  const ml = (src) => inferProgram(lowerProgram(src, parseFlux(src).tree)).maxLen;
  assert.equal(ml('record R9 { a9: vec(num, 4) }\nrecord R9 { b9: vec(num, 512) }\nplot 1 + close * 0'), 4); // la morte ne gonfle pas le manifeste
  assert.equal(ml('variant V9 { A9(z9: vec(num, 4)) }\nvariant V9 { B9(z9: vec(num, 512)) }\nplot 1 + close * 0'), 4); // le miroir variant
});

test('b39-F-5/F-6 — le continue RECORD résout AVANT le saut (les fautes PROPRES de la décl refusée parlent, miroir variant) ; le message inter-familles nomme la famille du PROPRIÉTAIRE', () => {
  assert.deepEqual(codes('record R9 { a9: num }\nrecord R9 { b9: NOPE9 }\nplot 1 + close * 0').sort(), ['ErrTotalType', 'ErrUnbound']); // F-5 : ErrUnbound de la décl MORTE émis (HEAD b-39 : ErrTotalType seul)
  assert.deepEqual(codes('variant V9 { A9 }\nvariant V9 { B9(z9: NOPE9) }\nplot 1 + close * 0').sort(), ['ErrTotalType', 'ErrUnbound']); // le jumeau variant — symétrie retrouvée
  assert.match(msg('record N9 { a9: num }\ntype N9 = num\nplot 1 + close * 0'), /record « N9 » déjà déclaré — un nom de type est UNIQUE, toutes familles confondues/); // F-6 : record (le propriétaire), pas « type »
  assert.match(msg('variant N9 { A9 }\nrecord N9 { a9: num }\nplot 1 + close * 0'), /variant « N9 » déjà déclaré/); // l'autre sens
});

// ═══ P1-d — records de config (D-D1/D-D2) ═══

test('FN-CFG1 (ex-FN-D1 config, renommé c32-F-7 : doublon) — le record de config VIT : projection (data ET fn), traversée de def, if-de-configs (sel par champ), destructure, with data-seul, copie — VALEURS prouvées', () => {
  assert.deepEqual(run2('cfg = {tol: 2, cmp: order.asc}\nw = window(close, 2)\nplot vec.sortBy(w, cfg.cmp)[0] + cfg.tol'), [4, 4]);
  assert.deepEqual(run2('def srt(c9) = vec.sortBy(window(close, 2), c9.cmp)[0]\ncfg = {cmp: order.asc}\nplot srt(cfg)'), [2, 2]); // les clés composées TRAVERSENT le def
  assert.deepEqual(run2('cfg = if close > open then {cmp: order.asc} else {cmp: order.desc}\nw = window(close, 2)\nplot vec.sortBy(w, cfg.cmp)[0]'), [2, 2]); // sel PAR CHAMP, cond partagée
  assert.deepEqual(run2('{tol, cmp} = {tol: 7, cmp: order.desc}\nw = window(close, 2)\nplot vec.sortBy(w, cmp)[0] + tol'), [9, 15]); // destructure MIXTE (fn + data)
  assert.deepEqual(run2('cfg = {tol: 2, cmp: order.asc}\ncfg2 = cfg with {tol: 3}\nw = window(close, 2)\nplot vec.sortBy(w, cfg2.cmp)[0] + cfg2.tol'), [5, 5]); // with data-seul : les fnFields RIDENT
  assert.deepEqual(run2('cfg = {cmp: order.desc}\ncfg2 = cfg\nw = window(close, 2)\nplot vec.sortBy(w, cfg2.cmp)[0]'), [2, 8]); // la copie porte les clés
  assert.deepEqual(run2('def dbl(x9) = x9 * 2\ncfg = {k: dbl}\nw = window(close, 2)\nplot vec.sortBy(w, order.by(cfg.k))[0]'), [2, 2]); // réf-de-def nue en champ (fn-capable)
  assert.deepEqual(run2('cfg = {k: (x9) -> 0 - x9}\nw = window(close, 2)\nplot vec.sortBy(w, order.by(cfg.k))[0]'), [2, 8]); // lambda en champ
  assert.deepEqual(run2('plot (let cfg = {cmp: order.asc} in vec.sortBy(window(close, 2), cfg.cmp)[0])'), [2, 2]); // let-config (portée d'expression)
  assert.deepEqual(run2('cfg = {cmp: order.desc}\nplot (let cfg = {cmp: order.asc} in vec.sortBy(window(close, 2), cfg.cmp)[0])'), [2, 2]); // le let MASQUE (lexical)
  assert.deepEqual(run2('cfg = {cmp: order.desc}\nzz = (let cfg = {cmp: order.asc} in 1)\nplot vec.sortBy(window(close, 2), cfg.cmp)[0] + zz'), [3, 9]); // …et RESTAURE à la sortie
  assert.deepEqual(run2('y = { cfg = {cmp: order.desc}; vec.sortBy(window(close, 2), cfg.cmp)[0] }\nplot y'), [2, 8]); // bloc-config
  assert.deepEqual(run2('f = (x) -> x + 1\nr = { a: f }\nplot r.a(close)'), [3, 9]); // l'APPEL d'une projection (callee Member composite)
  assert.deepEqual(run2('cfg = {tol: 1, cmp: order.asc}\nplot (let {cmp} = cfg in vec.sortBy(window(close, 2), cmp)[0])'), [2, 2]); // let-DESTRUCTURE d'une config
  assert.deepEqual(run2('cfg = {tol: 7, cmp: order.desc}\nplot (let {tol, cmp} = cfg in vec.sortBy(window(close, 2), cmp)[0] + tol)'), [9, 15]); // …mixte fn+data
});

test('FN-CFG2 — la config est STATIQUE : matérialisation refusée NOMMÉE partout (vec-el, plot, seed, @, pub, slot any), update de champ-fn refusé, imbrication refusée, if mixte refusé', () => {
  assert.match(msg('v = [{cmp: order.asc}]\nplot 1 + close * 0'), /un élément de vec : un record de config est STATIQUE/);
  assert.match(msg('cfg = {tol: 2, cmp: order.asc}\nplot cfg'), /plot : un record de config est STATIQUE/);
  assert.match(msg('cfg = {cmp: order.asc}\nplot scan(cfg, (p) -> nz(p, 0))'), /un record de config est STATIQUE/); // c29-F-5 : l'ARITÉ VRAIE (l'ancienne cellule mourait d'arité et le |seed la blanchissait)
  assert.match(msg('cfg = {tol: 1, cmp: order.asc}\nplot (cfg @ "1d").tol'), /« @ » : un record de config est STATIQUE/); // la cellule @ manquante (ablAT rougit désormais)
  assert.match(msg('cfg = {cmp: order.asc}\ncfg2 = cfg with {cmp: order.desc}\nplot 1 + close * 0'), /with ne met pas à jour un champ-FONCTION/);
  assert.match(msg('cfg = {inner: {cmp: order.asc}}\nplot 1 + close * 0'), /ne s'imbrique pas/);
  assert.match(msg('cfg = if close > open then {cmp: order.asc} else {tol: 1}\nplot 1 + close * 0'), /les deux branches portent les MÊMES champs-fonction/);
  assert.match(msg('pub cfg = {cmp: order.asc}\nplot 1 + close * 0'), /« pub » : un record de config est STATIQUE/);
  assert.match(msg('cfg = {cmp: order.asc}\nplot fmt.num(cfg) == "" ? 1 : 0 + close * 0'), /un record de config est STATIQUE|n'est pas/); // le slot any (générique applySig)
  // la config MORTE (rebind data) : la projection fn refuse au champ absent (dernier-bind-gagne)
  assert.deepEqual(codes('cfg = {cmp: order.asc}\ncfg = {a9: 1}\nplot vec.sortBy(window(close, 2), cfg.cmp)[0]'), ['ErrField']);
  // le remède du champ absent NOMME les champs-fonction d'une config
  assert.match(msg('cfg = {tol: 1, cmp: order.asc}\nplot cfg.zzABS9 + close * 0'), /champs-fonction : cmp/);
});

test('FN-CFG3 (P1-d.2, b-43×c-29) — UNE clôture des deux côtés : les JONCTIONS refusent nommé (??/nz-2/match — les fnFields ne se blanchissent JAMAIS), les SORTIES refusent nommé (def/lambda/let/bloc ne RENDENT pas une config), == refuse, with ne niche pas, une config ne se passe pas à une lambda', () => {
  assert.match(msg('cfg = {tol: 1, cmp: order.asc}\ncfgB = {tol: 2, cmp: order.desc}\nplot (cfg ?? cfgB).tol + close * 0'), /une jonction.*un record de config est STATIQUE|record de config est STATIQUE/); // c29-F-1 : la porte ?? fermée
  assert.match(msg('cfg = {cmp: order.asc}\nrr9 = {a9: {tol: 1}}\nx9 = rr9 with {a9: cfg}\nplot 1 + close * 0'), /ne s'imbrique pas/); // c29-F-2 : le with-builder = même refus que [RecordLit]
  assert.match(msg('a9 = {tol: 2, cmp: order.asc}\nb9 = {tol: 2, cmp: order.desc}\nplot (if a9 == b9 then 1 else 0) + close * 0'), /« == ».*record de config est STATIQUE/); // c29-F-3 : l'égalité ne lit plus les data-seuls
  assert.match(msg('def mk9() = {cmp: order.asc}\ncfg = mk9()\nplot 1 + close * 0'), /un def ne rend pas un record de config/); // b43-F-1 : refus de SORTIE (l'infer-clean/dag-UNSUP fermé)
  assert.match(msg('cfg = { z9 = 1; {cmp: order.asc} }\nplot 1 + close * 0'), /un bloc ne rend pas un record de config/);
  assert.match(msg('cfg = (let z9 = 1 in {cmp: order.asc})\nplot 1 + close * 0'), /un let ne rend pas un record de config/);
  assert.match(msg('cfg = {cmp: order.asc}\nplot ((c9) -> 1)(cfg) + close * 0'), /ne se passe pas à une valeur-fonction/); // b43-F-1 : les defs SONT le véhicule (clés composées)
  assert.match(msg('cfg = {cmp: order.asc}\nplot (match cfg { _ -> 1 }) + close * 0'), /match.*record de config est STATIQUE/); // b43-F-1 : la config ne se discrimine pas (v1)
  assert.match(msg('cfg = {cmp: order.asc}\nplot nz(cfg).tol'), /nz : un record de config est STATIQUE|record de config/); // nz-1 sur config
  // b43-F-2 (VALEURS FAUSSES mortes) : le masquage composite — le bloc interne GAGNE puis l'externe REVIT
  assert.deepEqual(run2('cfg = {cmp: order.desc}\nplot { cfg = {cmp: order.asc}; vec.sortBy(window(close, 2), cfg.cmp)[0] }'), [2, 2]);
  assert.deepEqual(run2('cfg = {cmp: order.asc}\nplot { cfg = {cmp: order.desc}; vec.sortBy(window(close, 2), cfg.cmp)[0] }'), [2, 8]);
  assert.deepEqual(run2('cfg = {cmp: order.desc}\nf9 = (cfg) -> cfg.cmp + 1\nplot f9({cmp: 2})'), [3, 3]); // le param-data masque la config capturée (clé composée comprise)
  // b43-F-3 : l'échelle ALIGNÉE — le champ-fn projeté GAGNE sur un def homonyme, aux 2 étages
  assert.deepEqual(run2('def f9(a9, b9) = 1000\ncfg = {f9: (x9) -> x9 + 1}\nplot cfg.f9(close)'), [3, 9]);
  // c29-F-4 (fixPAREN) : (cfg).cmp ≡ cfg.cmp
  assert.deepEqual(run2('cfg = {cmp: order.asc}\nplot vec.sortBy(window(close, 2), (cfg).cmp)[0]'), [2, 2]);
  // b43-F-4 : toTable/tableVerb refuse le récepteur-config
  assert.match(msg('cfg = {tol: 1, cmp: order.asc}\nt9 = cfg.toTable(2)\nplot 1 + close * 0'), /« toTable » : un record de config est STATIQUE/);
});

test('FN-CFG4 (P1-d.3, b-44×c-30) — les précédences du rung (unit/meas GAGNENT, la config gagne ailleurs), le masquage composite aux 3 lieurs, les sorties/jonctions restantes, les cellules DISCRIMINANTES des 6 hunks nus', () => {
  // b44-F-1 (fixC) rév. b45-F-3 : unit/meas réservés au DISPATCH NU — le rung cède à la
  // forme NUE (c31-F-6 : le /./ était vacue ; cellules à MESSAGE réel + meas)
  assert.match(msg('unit = {m: (x9) -> x9 * 100}\nplot unit.m(close)'), /unit\./); // le dispatch unité parle (jamais la config)
  assert.match(msg('meas = {value: (x9) -> x9}\nplot meas.value(close)'), /meas\.|mesure/); // le jumeau meas
  // b44-F-2 (fixD) : le masque composite au 3e lieur (apply-lambda mode DONNÉE) — le param décide, pas le module
  assert.deepEqual(run2('cfg = {cmp: order.asc}\nw = window(close, 2)\ndef ap9(g9) = g9({tol: 9, cmp: 5})\nplot ap9((cfg) -> vec.sortBy(w, cfg.cmp)[0])'), [NaN, 2]);
  // b44-F-3 : l'if-de-configs en argument DIRECT d'un def (le rail lu AVANT les chemins {data})
  assert.deepEqual(run2('def srt(c9) = vec.sortBy(window(close, 2), c9.cmp)[0]\nplot srt(if close > open then {cmp: order.asc} else {cmp: order.desc})'), [2, 2]);
  // b44-F-4 (fixB) : un match ne REND pas une config (le jumeau fnFields de b-17 F-1, mono-bras compris)
  assert.match(msg('cfg = {cmp: order.asc}\nzz9 = 1\nx9 = match zz9 { _ -> cfg }\nplot 1 + close * 0'), /un match qui REND : un record de config est STATIQUE/);
  // c30-F-1 (fixLETD) : le let-DESTRUCTURE d'une config liée au module (mode-VALEUR)
  assert.deepEqual(run2('cfg = {tol: 1, cmp: order.desc}\nf9 = (let {cmp} = cfg in 1)\nplot vec.sortBy(window(close, 2), cfg.cmp)[0] + f9'), [3, 9]);
  // b44-F-5 : les formes DISCRIMINANTES des hunks nus (chacune vérifiée rouge sous SON ablation par b-44/c-30)
  assert.deepEqual(run2('def f9(a9) = a9 * 100\ncfg = {f9: (x9) -> x9 + 1}\nplot cfg.f9(close)'), [3, 9]); // ablRUNG : l'arité 1 discrimine (le def capturerait)
  assert.deepEqual(run2('def d9(c9) = c9.f9(close)\ncfg = {f9: (x9) -> x9 + 1}\nplot d9(cfg)'), [3, 9]); // ablRUNG : à travers un def
  assert.deepEqual(run2('cfg = {f9: (x9) -> x9 + 1}\nplot (cfg).f9(close)'), [3, 9]); // ablPARENCALL (3e lecteur)
  assert.match(msg('cfg = {tol: 1, cmp: order.asc}\nplot live(cfg).tol + close * 0'), /live\(\) : un record de config est STATIQUE/); // ablLIVE (matérialisation muette sinon)
  assert.match(msg('plot ((c9) -> {cmp: order.asc})(1).tol + close * 0'), /une lambda ne rend pas un record de config/); // ablLAMRES
  assert.deepEqual(run2('cfg = {tol: 3, cmp: order.asc}\nplot { cfg = {tol: 9, cmp: 5}; vec.sortBy(window(close, 2), cfg.cmp)[0] }'), [NaN, 2]); // ablBLKMASK : champ DATA homonyme d'un champ-FN externe — clé CONSTANTE (la config externe répondrait : 2,2)
  // b44-F-6b : le message VRAI de ?. sur un champ-FONCTION
  assert.match(msg('cfg = {tol: 1, cmp: order.asc}\nplot cfg?.cmp + close * 0'), /« cmp » est un champ-FONCTION du record de config/);
});

test('FN-CFG5 (P1-d.4, b-45×c-31) — le rung ANNOTE sans diagnostiquer (config gagne les ns non-réservés, 2 étages), unit/meas = dispatch NU (la forme parenthésée suit la config), le 7e lieur masqué, LA LOI aux valeurs-fonctions', () => {
  // b45-F-1 ≡ c31-F-1 : la config homonyme d'un ns non-réservé GAGNE — plus de ceinture réveillée (18 refus menteurs morts)
  assert.deepEqual(run2('math = {abs: (x9) -> x9 + 1}\nplot math.abs(close)'), [3, 9]);
  assert.deepEqual(run2('def use9(m9) = m9.abs(close)\nmath = {abs: (x9) -> x9 + 1}\nplot use9(math)'), [3, 9]); // en position de PARAM de def
  // b45-F-3 (fixC2) + c31-F-2 (fixVAL forme-NUE) : unit/meas = dispatch NU aux 2 faces
  assert.deepEqual(run2('unit = {m: (x9) -> x9 * 100}\nplot (unit).m(close)'), [200, 800]); // la forme parenthésée est une EXPRESSION — voie config (≡ dag)
  assert.deepEqual(run2('meas = {value: (x9) -> x9 * 100}\nx9 = meas.value(unit.px(3))\nplot close * x9'), [6, 24]);
  // c31-F-3 (fixMATCH) : le 7e lieur — le bras de match masque la config du module (triple + composite)
  assert.deepEqual(run2('cfg = {cmp: order.asc}\nw9 = window(close, 2)\nzz9 = {cfg: {cmp: 5}}\nplot (match zz9 { {cfg} -> vec.sortBy(w9, cfg.cmp)[0] })'), [NaN, 2]);
  // c31-F-4 (fixLETD2) : le site même de fixLETD masque les composites des noms destructurés
  assert.deepEqual(run2('cfg = {cmp: order.asc}\nw9 = window(close, 2)\nv9 = (let {cfg} = {cfg: {cmp: 5}} in vec.sortBy(w9, cfg.cmp)[0])\nplot v9'), [NaN, 2]);
  // b45-F-2 (LA LOI) : une config se passe à un def NOMMÉ — jamais à une valeur-fonction (sel/curry)
  assert.match(msg('def d1(c9) = 1\ndef d2(c9) = 2\ncfg = {cmp: order.asc}\nplot (if close > open then d1 else d2)(cfg) + close * 0'), /ne se passe pas à une valeur-fonction/);
  // b45-F-4 (ablB1) : le chemin RECORD-destructure de fixB (un match destructuré ne REND pas une config)
  assert.match(msg('cfg = {cmp: order.asc}\nzz9 = {a9: 1}\nx9 = match zz9 { {a9} -> cfg }\nplot 1 + close * 0'), /un match qui REND : un record de config est STATIQUE/);
});

test('FN-CFG6 (P1-d.5, b-46×c-32) — le 3e lecteur du dispatch NU, la GARDE dans le masque, et les BORNES v1 CONSIGNÉES datées (LOI-def-leaves, curry) — ces pins DATENT, ils ne bénissent pas', () => {
  // b46-F-1 ≡ c32-F-1 (fixF1/fixFACE3) rév. d.6 (fixMSG) : unit/meas NU ne projettent pas en VALEUR — le refus NOMME LA RÉSERVE
  assert.match(msg('unit = {m: order.asc}\nw9 = window(close, 2)\nplot vec.sortBy(w9, unit.m)[0]'), /« unit » est RÉSERVÉ au dispatch d'unités\/mesures \(A14\) : « unit\.m » NE projette pas/); // b50-F-1 : régex ANCRÉE — la forme lâche était satisfaite par le hint de d.8 (cellule désarmée)
  // b46-F-2 ≡ c32-F-2 (fixGUARD) : la GARDE d'un bras est masquée — la config du MODULE y est muette (≡ témoin)
  const PR = 'record R8 { cmp: num }\nvariant V8 { A9(R8) | B9 }\n';
  const G = (mod) => PR + mod + 'w9 = window(close, 3)\nv8 = V8.A9({cmp: 5})\nplot (match v8 { A9(cfg) if vec.sortBy(w9, cfg.cmp)[0] > -99 -> 1, B9 -> 0, _ -> 0 })';
  assert.deepEqual(run2(G('cfg = {cmp: order.desc}\n')), run2(G('zz8 = 1\n')));
  // c32-F-3 : la cellule qui DISCRIMINE fixC2 (l'ancienne (cfg).f9 était orpheline) — le
  // rung sur récepteur PARENTHÉSÉ unit applique la config PAR le carve-out de FORME
  assert.deepEqual(run2('unit = {m: (x9) -> x9 * 100}\nplot (unit).m(close)'), [200, 800]);
  assert.match(msg('unit = {m: (x9) -> x9 * 100}\nplot unit.m(close)'), /unit\./); // le NU dispatch (la paire des deux formes = LA cellule de fixC2)
  // b46-F-3 CONSIGNÉ daté (borne v1 assumée — perte mesurée 4/32) : LA LOI refuse la face
  // DATA d'une config via valeur-fonction (le dag la portait — réouverture = GO owner)
  assert.match(msg('def d9(c9) = c9.tol\ncfg = {tol: 7, cmp: order.asc}\nplot (if close > open then d9 else d9)(cfg) + close * 0'), /ne se passe pas à une valeur-fonction/);
  // b46-F-4 CONSIGNÉ daté : le CURRY (clôture échappée d'un def nommé capturant une config)
  // = UNSUP au dag, infer clean — miroir-menteur résiduel, rail dag = tranche au GO
  assert.deepEqual(codes('def mk(c9) = (x9) -> vec.sortBy(window(close, 2), c9.cmp)[0] + x9\ncfg = {cmp: order.asc}\nplot mk(cfg)(0)'), []);
});

test('FN-CFG7 (P1-d.6, b-47×c-33) — les cellules VÉRIFIÉES des rounds : la paire fixC2 RÉELLE, la garde du match SCALAIRE (site du minimal b46-F-2), fixWARN/fixMSG, et le DEF-PREMIÈRE-CLASSE VIVANT épinglé', () => {
  // b47-F-1 ≡ c33-F-2 : LA paire fixC2 discriminante (abs collisionne une méthode hôte — m était verdict-neutre)
  assert.deepEqual(run2('unit = {abs: (x9) -> x9 + 1}\nplot (unit).abs(close)'), [3, 9]);
  assert.match(msg('unit = {m: (x9) -> x9 * 100}\nplot (unit).m()'), /l'appel de unit\.m|attend 1 paramètre|fourni/); // le libellé d'arité de la VOIE CONFIG (c-32)
  // c33-F-1 : la garde du match SCALAIRE (rail fn) — le bind mort du module est MUET dans la garde (≡ témoin, ET valeur ABSOLUE épinglée [c34-F-4])
  assert.deepEqual(run2('f9 = order.asc\nplot (match close { f9 if vec.sortBy([2, 1], f9)[0] > 1 -> 111, z9 -> 222 }) + close * 0'), [111, 111]);
  assert.deepEqual(run2('zz8 = 1\nplot (match close { f9 if vec.sortBy([2, 1], f9)[0] > 1 -> 111, z9 -> 222 }) + close * 0'), [111, 111]);
  // c33-F-3 (fixWARN) : la face APPEL d'un réservé LIÉ n'est plus muette
  assert.ok(allDiag('unit = {m: (x9) -> x9 * 100}\nplot unit.m(3)').some((d) => d.code === 'WarnShadowReserved'));
  // b47-F-3 ≡ c33-F-4 (fixMSG) : le refus VALEUR nomme LA RÉSERVE (plus de « champ absent » contradictoire)
  assert.match(msg('unit = {m: order.asc}\nw9 = window(close, 2)\nplot vec.sortBy(w9, unit.m)[0]'), /« unit » est RÉSERVÉ au dispatch d'unités\/mesures \(A14\) : « unit\.m » NE projette pas/); // b50-F-1 : régex ANCRÉE — la forme lâche était satisfaite par le hint de d.8 (cellule désarmée)
  // c35-F-1 (fixCELLS) : les 2 hunks message-seuls de d.7 GARDÉS — fixSN…
  assert.match(msg('unit = {m: order.asc}\nw9 = window(close, 2)\nplot vec.sortBy(w9, unit?.m)[0]'), /RÉSERVÉ au dispatch d'unités[\s\S]*« \(unit\)\.m »/);
  // …et fixWARN2 (les DEUX branches du remède conditionné)
  const wOf = (s) => allDiag(s).find((d) => d.code === 'WarnShadowReserved').message;
  assert.doesNotMatch(wOf('unit = 5\nplot unit.m(3)'), /appelle le champ de votre record/);
  assert.match(wOf('unit = 5\nplot unit.m(3)'), /ne porte pas de champ-fonction/);
  assert.match(wOf('unit = {m: (x9) -> x9 * 100}\nplot unit.m(3)'), /appelle le champ de votre record/);
  // c35-F-2 (fixHINT) : le hint du champ-absent sur RÉSERVÉ dit la voie VIVANTE
  assert.match(msg('unit = {m: order.asc, cmp: order.desc}\nplot unit.zzABS9 + close * 0'), /atteignables par « \(unit\)\.champ »/);
  // b50-F-2 ≡ c36-F-1 (fixCELLS2) : le JUMEAU SafeNav du hint — fixHINT livré aux DEUX sites
  assert.match(msg('unit = {m: order.asc, cmp: order.desc}\nplot unit?.zzABS9 + close * 0'), /atteignables par « \(unit\)\.champ »/);
  // configRefusalMsg amendé — la prescription générique nomme la forme parenthésée
  assert.match(msg('unit = {tol: 7, m: order.asc}\nplot unit'), /« \(cfg\)\.champ » si le nom est réservé unit\/meas/);
  // le placeholder du SafeNav générique est NEUTRE sur un récepteur non-Ident
  assert.doesNotMatch(msg('unit = {m: order.asc}\nw9 = window(close, 2)\nplot vec.sortBy(w9, (unit)?.m)[0]'), /projeter avec « \. » : cfg\./);
  assert.match(msg('cfg9 = {m: order.asc}\nw9 = window(close, 2)\nplot vec.sortBy(w9, cfg9?.m)[0]'), /projeter avec « \. » : cfg9\.m/);
  // b51-F-1 ≡ c37-F-1 (fixTXT) : le hint PRÉCISÉ de d.9 (b50-F-6) était le SEUL changement de
  // TEXTE de la vague et RIEN ne le gardait (ablPREC = 221/0, harnais 0-diff — 9e récidive).
  // Le pin est AUX DEUX SITES (Member et SafeNav) et sur les DEUX ns (unit et meas).
  // b52-F-1 (fixNS2x2) : le pin de d.10 était une DIAGONALE — (Member,unit) et (SafeNav,meas) —
  // et TXT9 ne nommait PAS le ns. La case (Member, meas) n'avait donc AUCUNE cellule : le site
  // Member pouvait perdre `meas` (ablNSM) ou PRESCRIRE « (unit).champ » sur un récepteur meas
  // (ablSWAPM, remède MENTEUR) avec fns 221/0 ET corpus à 0 diff. Le pin est le PRODUIT
  // 2×2 et la régex est ANCRÉE AU NS — c'est le nom du ns qui porte la discrimination.
  // (réconciliation d.11 : la FABRIQUE TXT9(ns) de b-52 était invisible à l'extracteur de
  // classe [c38-F-1, régex calculée] — 2 constes LITTÉRALES, même sémantique ancrée-ns.)
  const TXT9U = /atteignables par « \(unit\)\.champ » — le nom nu réserve ses champs-FONCTION au dispatch d'unités\/mesures — les champs DATA se projettent normalement/;
  const TXT9M = /atteignables par « \(meas\)\.champ » — le nom nu réserve ses champs-FONCTION au dispatch d'unités\/mesures — les champs DATA se projettent normalement/;
  assert.match(msg('unit = {m: order.asc, cmp: order.desc}\nplot unit.zzABS9 + close * 0'), TXT9U);
  assert.match(msg('unit = {m: order.asc, cmp: order.desc}\nplot unit?.zzABS9 + close * 0'), TXT9U);
  assert.match(msg('meas = {m: order.asc, cmp: order.desc}\nplot meas.zzABS9 + close * 0'), TXT9M);
  assert.match(msg('meas = {m: order.asc, cmp: order.desc}\nplot meas?.zzABS9 + close * 0'), TXT9M);
  // b51-F-4 ≡ c37 : LA LOI QUE CE TEXTE AFFIRME est pinnée — le champ DATA d'un réservé se
  // projette (les 2 ns, les 2 voies, ET les homonymes du dispatch A14 : px / value).
  assert.deepEqual(run2('unit = {tol: 7, m: order.asc}\nplot unit.tol + close * 0'), [7, 7]);
  assert.deepEqual(run2('meas = {tol: 7, m: order.asc}\nplot meas.tol + close * 0'), [7, 7]);
  assert.deepEqual(run2('unit = {tol: 7, m: order.asc}\nplot unit?.tol + close * 0'), [7, 7]);
  assert.deepEqual(run2('unit = {px: 7, m: order.asc}\nplot unit.px + close * 0'), [7, 7]);
  assert.deepEqual(run2('meas = {value: 7, m: order.asc}\nplot meas.value + close * 0'), [7, 7]);
  // c32-F-6.3 ÉPINGLÉ daté : le def-première-classe VIT avec une config (2 voies) — route LÉGALE
  assert.deepEqual(run2('def d9(c9) = c9.tol\ncfg = {tol: 7, cmp: order.asc}\ndd = d9\nplot dd(cfg) + close * 0'), [7, 7]);
  assert.deepEqual(run2('def d9(c9) = c9.tol\ncfg = {tol: 7, cmp: order.asc}\nplot (d9)(cfg) + close * 0'), [7, 7]);
});
