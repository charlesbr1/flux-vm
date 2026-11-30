// src/flux/lang/loop-until.test.mjs — T1 (conformité item 4, T-K1 recursion §8) : le 4ᵉ arg
// OPTIONNEL `until` de loop (état)->signal, spec gelée lang §3.5. Sémantique PRÉ-TEST
// épinglée (recursion §3.0) : l'état au PREMIER until-vrai est GELÉ — init convergé ⇒ 0 pas ;
// max sans until-vrai ⇒ round max. v1 = SELECT-GATING dans le dépliage (mêmes nœuds aux 3
// moteurs, byte-identique par construction) ; le nœud-boucle wasm (br_if, étage 1
// bounded-loops) = optimisation ULTÉRIEURE consignée, même contrat d'octets. Budget statique
// inchangé (max × corps). Mutants : M-POSTTEST (step avant gate → §2 gel rouge) ·
// M-NOGATE-SIG (gate signal retiré → §3 rouge) · M-GATE-NUM/M-GATE-QUANTITY/M-GATE-LOSSY
// (cible du leq relâchée — round T1-R1 F1 : `price` seul ne discriminait pas ; les témoins
// d'épine osc/ratio du §3 les tuent).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { compileDagWasm, compileDagWasmPack } from './wasm.ts';

const N = 4;
const mk = (v) => new Float64Array(N).fill(v);
const DATA = { time: mk(1), open: mk(1), high: mk(1), low: mk(1), close: mk(2), volume: mk(1) };

function runValue(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse:\n${src}`);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), JSON.stringify(inf.diagnostics.filter((d) => d.severity === 'error')));
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, JSON.stringify(res.unsupported));
  const o = runDag(res.dag, DATA);
  assert.ok(o.ok);
  const c = compileDagWasm(res.dag, { capacity: N });
  assert.ok(c.ok);
  const w = c.mod.run(DATA);
  assert.ok(w.ok);
  const iv = o.sinks[0].columns[0][N - 1];
  assert.ok(Object.is(iv, w.sinks[0].columns[0][N - 1]), 'I7 interp≡wasm');
  return iv;
}
function firstErr(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse:\n${src}`);
  const inf = inferProgram(lowerProgram(src, tree));
  return inf.diagnostics.find((d) => d.severity === 'error') ?? null;
}

// ── §1 GOLDEN Newton : ±until bit-égaux au fixpoint ; I7 partout ─────────────────────────
test('T1 §1 — Newton √2 : loop(50) avec et sans until rendent le MÊME octet (fixpoint) ; I7', () => {
  const newton = (u) => `x = loop(50, 1.0, (p) -> (p + close / p) / 2${u ? ', (p) -> abs(p * p - close) < 1e-12' : ''})\nplot x`;
  const a = runValue(newton(false));
  const b = runValue(newton(true));
  assert.ok(Object.is(a, b), `±until bit-égaux — sans=${a} avec=${b}`);
  assert.ok(Math.abs(a - Math.SQRT2) < 1e-15, `√2 : ${a}`);
});

// ── §2 SÉMANTIQUE PRÉ-TEST épinglée : gel au 1er until-vrai ──────────────────────────────
test('T1 §2 — pré-test : init convergé ⇒ init exact (0 pas) ; gel au 1er vrai ; max sans vrai ⇒ round max ≡ 3-args', () => {
  assert.equal(runValue('x = loop(10, 2.0, (p) -> p + 1.0, (p) -> p >= 1.0)\nplot x'), 2, 'init convergé : l\'état EST init (0 pas)');
  assert.equal(runValue('x = loop(5, 0.0, (p) -> p + 1.0, (p) -> p >= 2.0)\nplot x'), 2, 'gel au PREMIER until-vrai (pas de sur-pas)');
  assert.equal(runValue('x = loop(3, 0.0, (p) -> p + 1.0, (p) -> p > 99.0)\nplot x'), 3, 'max sans until-vrai : round max');
  assert.equal(runValue('x = loop(3, 0.0, (p) -> p + 1.0)\nplot x'), 3, '3-args INCHANGÉ (byte-parité de la forme historique)');
});

// ── §3 NÉGATIFS : until non-signal / arité / 5 args — messages nommés ────────────────────
test('T1 §3 — gates : until doit rendre un signal ; arité 1 ; 3–4 args', () => {
  const e1 = firstErr('x = loop(3, 0.0, (p) -> p + 1.0, (p) -> p + close)\nplot x');
  assert.ok(e1 !== null && e1.code === 'ErrArg' && e1.message.includes('signal exigé'), `until price : ${e1?.message}`);
  // round T1-R2 F2 : le message nommait le MAUVAIS lambda (« le pas rend price » — price
  // est le kind de l'UNTIL, le pas rend num). Le label est épinglé :
  assert.ok(e1.message.includes("l'until rend"), `le message nomme l'UNTIL, pas le pas — vu : ${e1.message}`);
  // round T1-R1, finding F1 : `price` seul est NON-DISCRIMINANT (il non-safe-≤ NUM et
  // QUANTITY aussi) — trois mutants du gate (`SIGNAL`→NUM, →QUANTITY, `!== 'safe'`→===false)
  // survivaient. Les témoins d'ÉPINE verrouillent la cible exacte `leq(uk, SIGNAL)` :
  const e1b = firstErr('x = loop(3, 0.0, (p) -> p + 1.0, (p) -> rsi(14))\nplot x');
  assert.ok(e1b !== null && e1b.code === 'ErrArg' && e1b.message.includes('signal exigé'), `until osc (rsi) : ${e1b?.message}`);
  const e1c = firstErr('x = loop(3, 0.0, (p) -> p + 1.0, (p) -> close / open)\nplot x');
  assert.ok(e1c !== null && e1c.code === 'ErrArg' && e1c.message.includes('signal exigé'), `until ratio : ${e1c?.message}`);
  const e2 = firstErr('x = loop(3, 0.0, (p) -> p + 1.0, (a, b) -> a > b)\nplot x');
  assert.ok(e2 !== null && e2.message.includes('1 paramètre'), `until arité 2 : ${e2?.message}`);
  const e3 = firstErr('x = loop(3, 0.0, (p) -> p, (p) -> p > 1.0, 9)\nplot x');
  assert.ok(e3 !== null && e3.message.includes('3–4'), `5 args : ${e3?.message}`);
});

// ── §4 ÉTAT STRUCTURÉ (round T1-R2, finding 1) : « l'ÉTAT au 1er until-vrai » vaut pour un
//    RECORD comme pour un scalaire — le gate passe par selectBundles (la brique de if/match,
//    champ-par-champ à cond partagée ≡ whole-value), là où un select brut rendait dag=null
//    avec un diagnostic accusant la projection de l'utilisateur. Le scalaire garde son
//    select brut (byte-parité Newton). Mutant : M-RAWSEL (dispatch bundle retiré → rouge). ──
test('T1 §4 — état record : gel, init convergé multi-champ, bisection √2 ±until, I7', () => {
  assert.equal(runValue('s = loop(5, {a: 0.0}, (p) -> {a: p.a + 1.0}, (p) -> p.a >= 2.0)\nplot s.a'), 2, 'gel au 1er vrai sur état record');
  assert.equal(runValue('s = loop(3, {a: 0.0}, (p) -> {a: p.a + 1.0})\nplot s.a'), 3, '3-args record : inchangé (témoin)');
  assert.equal(
    runValue('s = loop(10, {a: 2.0, b: 0.0}, (p) -> {a: p.a + 1.0, b: p.b + 2.0}, (p) -> p.a >= 2.0)\nplot s.a + s.b'),
    2,
    'init convergé multi-champ : {a:2, b:0} EXACT (0 pas — le champ b non-premier reste 0)');
  const bis = (u) => `s = loop(60, {lo: 1.0, hi: 2.0}, (p) -> if ((p.lo + p.hi) / 2) * ((p.lo + p.hi) / 2) > close then {lo: p.lo, hi: (p.lo + p.hi) / 2} else {lo: (p.lo + p.hi) / 2, hi: p.hi}${u === null ? '' : `, (p) -> (p.hi - p.lo) < ${u}`})\nplot (s.lo + s.hi) / 2`;
  const a = runValue(bis(null));
  // la bisection ne s'auto-stabilise PAS (l'intervalle se resserre à chaque round) : l'until
  // à eps gèle PLUS TÔT que le round max — c'est la sémantique pré-test même. Tolérances
  // honnêtes chacune, et byte-parité sur le témoin jamais-vrai (≡ 3-args exigé).
  const b = runValue(bis('1e-9'));
  assert.ok(Math.abs(a - Math.SQRT2) < 1e-15, `bisection 3-args au fixpoint f64 : ${a}`);
  assert.ok(Math.abs(b - Math.SQRT2) < 1e-9, `bisection until eps=1e-9 : gelée dans la tolérance — ${b}`);
  const never = runValue(bis('0.0'));
  assert.ok(Object.is(a, never), `until jamais-vrai ≡ 3-args octet-pour-octet (état record) — sans=${a} jamais=${never}`);
});

// ── §5 CEINTURE A11 (round T1-R3) : un état DÉCIMAL nu ±until doit être un unsup NOMMÉ au
//    lowering — jamais un dag « réussi » que les 5 moteurs rejettent en « dag forgé »
//    (la classe compile-ok-puis-crash que le repo ferme partout). La forme 3-args décimale
//    continue de tourner. Mutant : M-NOBELT (ceinture retirée → rouge). ──────────────────
test('T1 §5 — état décimal : ±until = rejet PROPRE au lowering (A11, toFloat) ; 3-args tourne', () => {
  const mk = (u) => {
    const src = `x = loop(3, 1.5d, (p) -> p${u ? ', (p) -> close > 0.0' : ''})\nplot toFloat(x)`;
    const { tree, errors } = parseFlux(src);
    assert.deepEqual(errors, [], 'parse');
    const prog = lowerProgram(src, tree);
    const inf = inferProgram(prog);
    assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), 'infer clean (dégénéré mais légal)');
    return lowerToDag(prog, inf);
  };
  const withU = mk(true);
  assert.equal(withU.dag, null, 'dag=null : rejet propre, pas de dag forgé');
  assert.ok(JSON.stringify(withU.unsupported).includes('A11') && JSON.stringify(withU.unsupported).includes('toFloat'),
    `unsup NOMMÉ (A11/toFloat) — vu ${JSON.stringify(withU.unsupported)}`);
  const threeArgs = mk(false);
  assert.notEqual(threeArgs.dag, null, '3-args décimal : tourne (témoin)');
  const o = runDag(threeArgs.dag, DATA);
  assert.ok(o.ok, '3-args décimal : interp ok');
});

// ── §6 CHAÎNE PROFONDE (phase-finale R6, F1) : until state-INDÉPENDANT (gate CSE partagé —
//    ~2 nœuds/itér) restait SOUS MAX_NODES à 800 itérations, mais simplify-locals (O3
//    épinglé owner) cousait les local.set mono-usage en UNE expression imbriquée que
//    l'écrivain binaire récursif de binaryen ne survivait pas : RangeError NON-CONTRÔLÉ sur
//    wasm0/wasm1 ET compileDagWasmPack (chemin de déploiement) quand batch/live calculaient
//    juste — falsifiait « la forme 4-args est protégée » du flag N2 (rapport §2.3). Barrière
//    CHAIN_SPILL_DEPTH (wasm.ts) : aller-retour chainCell (scratch INERTE) tous les 64 nœuds
//    de profondeur de chaîne ⇒ imbrication post-O3 bornée par construction, artefact
//    byte-identique (chaînes < 64 : 0 barrière — tout le corpus antérieur inchangé). Ferme
//    AUSSI la route 3-args du flag N2 (chaîne d'adds data-dépendante). Mutant M-NOBARRIER
//    (seuil → 1e9) : cette section THROW RangeError → rouge. ─────────────────────────────────
test('T1 §6 — chaînes profondes : until state-indépendant @800/@1000, 3-args data @1500 — wasm ET pack compilent, byte ≡ interp', () => {
  const N6 = 8;
  const mk6 = () => new Float64Array(N6).map((_, i) => 4000 + ((i * 37) % 11) * 3.25);
  const data6 = { time: new Float64Array(N6).map((_, i) => i * 60), open: mk6(), high: mk6(), low: mk6(), close: mk6(), volume: mk6() };
  const FORMS = [
    ['until-indep @800', 'x = loop(800, 0.0, (p) -> p + 1.0, (p) -> close > open)\nplot x'],
    ['until-indep @1000', 'x = loop(1000, 0.0, (p) -> p + 1.0, (p) -> close > open)\nplot x'],
    ['3-args data @1500', 'x = loop(1500, 0.0, (p) -> p + close / 4000.0)\nplot x'],
  ];
  for (const [label, src] of FORMS) {
    const { tree, errors } = parseFlux(src);
    assert.deepEqual(errors, [], `${label} : parse`);
    const prog = lowerProgram(src, tree);
    const inf = inferProgram(prog);
    assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), `${label} : infer`);
    const res = lowerToDag(prog, inf);
    assert.notEqual(res.dag, null, `${label} : lower — ${JSON.stringify(res.unsupported)}`);
    const o = runDag(res.dag, data6);
    assert.ok(o.ok, `${label} : batch`);
    const c = compileDagWasm(res.dag, { capacity: N6 });
    assert.ok(c.ok, `${label} : compile wasm — ${c.ok ? '' : c.error}`);
    const w = c.mod.run(data6);
    assert.ok(w.ok, `${label} : run wasm`);
    for (let i = 0; i < N6; i++) {
      assert.ok(Object.is(o.sinks[0].columns[0][i], w.sinks[0].columns[0][i]), `${label} : byte interp≡wasm à la barre ${i}`);
    }
    const p = compileDagWasmPack(res.dag, { capacity: N6 });
    assert.ok(p.ok, `${label} : compile PACK — ${p.ok ? '' : p.error}`);
  }
});

// ── §6b CORPS DE SCAN PROFOND (phase-finale R7, F1) : les nœuds de corps λ (o.body.nodes,
//    émis inline par emitBody) vivent HORS dag.nodes — la barrière R6 ne les voyait pas :
//    un corps ≥ ~2300 nœuds débordait l'écrivain binaryen (wasm0/wasm1/pack/merged) quand
//    batch/live calculaient juste — falsifiait « bornée par construction » du commit R6.
//    Même remède, portée corps (bodyDepth re-raciné aux feuilles, barrière chainCell).
//    Contrôle d'attribution du round : une chaîne main-dag de MÊME profondeur compilait
//    (barriérée R6) — le trou était emitBody seul. Mutant M-BODY-NOBARRIER (barrière du
//    corps retirée) : cette section THROW RangeError → rouge. ─────────────────────────────
test('T1 §6b — corps de scan @3000 : wasm ET pack compilent, byte ≡ interp (barrière emitBody)', () => {
  const N6 = 8;
  const mk6 = () => new Float64Array(N6).map((_, i) => 4000 + ((i * 37) % 11) * 3.25);
  const data6 = { time: new Float64Array(N6).map((_, i) => i * 60), open: mk6(), high: mk6(), low: mk6(), close: mk6(), volume: mk6() };
  const SRC6B = 'x = scan(0.0, (p) -> p' + ' + close'.repeat(3000) + ')\nplot x';
  const { tree, errors } = parseFlux(SRC6B);
  assert.deepEqual(errors, [], 'parse');
  const prog = lowerProgram(SRC6B, tree);
  const inf = inferProgram(prog);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), 'infer');
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, JSON.stringify(res.unsupported));
  const o = runDag(res.dag, data6);
  assert.ok(o.ok, 'batch');
  const c = compileDagWasm(res.dag, { capacity: N6 });
  assert.ok(c.ok, `compile wasm — ${c.ok ? '' : c.error}`);
  const w = c.mod.run(data6);
  assert.ok(w.ok, 'run wasm');
  for (let i = 0; i < N6; i++) assert.ok(Object.is(o.sinks[0].columns[0][i], w.sinks[0].columns[0][i]), `byte interp≡wasm à la barre ${i}`);
  const p = compileDagWasmPack(res.dag, { capacity: N6 });
  assert.ok(p.ok, `compile PACK — ${p.ok ? '' : p.error}`);
});

// ── §6c CHAÎNE BAR-INVARIANTE (phase-finale R8, F1) : la 3ᵉ route de la classe R6/R7 —
//    les nœuds invariants (support ⊆ {const,input}) émettent au PRÉAMBULE (invariantStmts),
//    que l'exclusion isInv du R6 laissait SANS barrière : en mode pack/RUNTIME (input =
//    knob NON-foldé), une chaîne pure-paramètre ≥ ~2295 nœuds débordait l'écrivain binaryen
//    sur le SEUL chemin de déploiement (compileDagWasmPack opt0+opt1) quand l'éditeur
//    (const-fold), merged, batch et live étaient TOUS verts — surprise au déploiement.
//    Attribution du round : la même profondeur bar-VARIANTE packait (barrière R6). Fix :
//    barrière étendue au préambule (cible = local hissée, cellule couverte par l'épilogue
//    F2 car invariantStmts ⊂ stepRange). Mutant M-INV-NOBARRIER (exclusion isInv rétablie) :
//    cette section THROW → rouge. ─────────────────────────────────────────────────────────
test('T1 §6c — chaîne bar-invariante @3000 sur knob : le PACK runtime compile (barrière au préambule) ; const-fold inchangé', () => {
  const SRC6C = 'x = input(5.0)\nplot x' + ' + x'.repeat(3000);
  const { tree, errors } = parseFlux(SRC6C);
  assert.deepEqual(errors, [], 'parse');
  const prog = lowerProgram(SRC6C, tree);
  const inf = inferProgram(prog);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), 'infer');
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, JSON.stringify(res.unsupported));
  const p = compileDagWasmPack(res.dag, { capacity: 8 });
  assert.ok(p.ok, `PACK runtime (knob non-foldé) — ${p.ok ? '' : p.error}`);
  const c = compileDagWasm(res.dag, { capacity: 8 });
  assert.ok(c.ok, 'const-fold (éditeur) : inchangé');
});

// ── §7 NA-UNTIL = POISON (contreseing owner 2026-07-24, flag 1) : un until qui rend na
//    EMPOISONNE l'état de la barre — na-strict, LE modèle Kleene unique (if/select/logic).
//    L'équivalence « max sans vrai ⇒ ≡ 3-args » exige DONC « et until jamais-na » (contrat
//    amendé §3.5). L'opt-out appartient à l'utilisateur : (p) -> nz(cond, 0.0) — épinglé
//    ≡ 3-args AU BYTE sur les barres na. Cette rangée EST l'épingle directionnelle : toute
//    implémentation « na = pas-encore-vrai » (coercition du gate au dépliage) la rougit ;
//    la na-strictness du select est mutation-couverte A9-wide (brique partagée). ──────────
test('T1 §7 — until na ⇒ POISON de la barre ; recette nz ≡ 3-args au byte ; I7', () => {
  const N7 = 4;
  const data7 = {
    time: new Float64Array([0, 60, 120, 180]),
    open: new Float64Array(N7).fill(1),
    high: new Float64Array(N7).fill(3),
    low: new Float64Array(N7).fill(1),
    close: new Float64Array(N7).fill(2),
    volume: new Float64Array(N7).fill(1),
  };
  const run7 = (src) => {
    const { tree, errors } = parseFlux(src);
    assert.deepEqual(errors, [], 'parse');
    const prog = lowerProgram(src, tree);
    const inf = inferProgram(prog);
    assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), 'infer');
    const res = lowerToDag(prog, inf);
    assert.notEqual(res.dag, null, JSON.stringify(res.unsupported));
    const o = runDag(res.dag, data7);
    assert.ok(o.ok, 'batch');
    const c = compileDagWasm(res.dag, { capacity: N7 });
    assert.ok(c.ok, 'wasm');
    const w = c.mod.run(data7);
    assert.ok(w.ok, 'wasm run');
    const col = o.sinks[0].columns[0];
    const wol = w.sinks[0].columns[0];
    for (let i = 0; i < N7; i++) assert.ok(Object.is(col[i], wol[i]), `I7 barre ${i} : ${col[i]} vs ${wol[i]}`);
    return col;
  };
  // close[3] : na aux barres 0-2 (warmup delay), vrai (2 > 1) à la barre 3
  const poison = run7('x = loop(3, 0.0, (p) -> p + 1.0, (p) -> close[3] > open)\nplot x');
  const recipe = run7('x = loop(3, 0.0, (p) -> p + 1.0, (p) -> nz(close[3] > open, 0.0))\nplot x');
  const three = run7('x = loop(3, 0.0, (p) -> p + 1.0)\nplot x');
  for (let i = 0; i < 3; i++) {
    assert.ok(Number.isNaN(poison[i]), `barre ${i} : gate na ⇒ POISON (na) — vu ${poison[i]}`);
    assert.ok(Object.is(recipe[i], three[i]), `barre ${i} : recette nz ≡ 3-args au byte — ${recipe[i]} vs ${three[i]}`);
  }
  assert.equal(poison[3], 0, 'barre 3 : gate VRAI ⇒ init gelé (0 pas)');
  assert.equal(recipe[3], 0, 'barre 3 : recette — même gel');
  assert.equal(three[3], 3, 'barre 3 : 3-args = round max (témoin)');
});

// ── §8 ANTI-CASCADE du param λ (batch B bonus, borderline R10) : un seed DÉJÀ diagnostiqué
//    (ErrUnbound) liait le param en ⊤ NU — le corps re-signalait « ⊤ + lit » parasite sur
//    un programme déjà rejeté (loop cascade quand scan/binding se taisaient). Le param
//    HÉRITE le poison de sa source (patron anti-cascade maison, uniforme à TOUS les sites
//    λ). Mutant M-NOPOISON-INHERIT (héritage retiré → rangée 1-diag rouge). ────────────────
test('T1 §8 — init empoisonné : UN diagnostic (la racine), le corps se tait ; légal inchangé', () => {
  const diags = (src) => {
    const { tree, errors } = parseFlux(src);
    assert.deepEqual(errors, [], 'parse');
    return inferProgram(lowerProgram(src, tree)).diagnostics.filter((d) => d.severity === 'error');
  };
  const e1 = diags('x = loop(5, zzUNBOUND, (p) -> p + 1.0)\nplot x');
  assert.deepEqual(e1.map((d) => d.code), ['ErrUnbound'], `loop init unbound : la racine SEULE — vus ${JSON.stringify(e1.map((d) => d.code))}`);
  const e2 = diags('s = vec.sortBy(zzVEC, (x) -> x)\nplot close');
  assert.deepEqual(e2.map((d) => d.code), ['ErrUnbound'], 'sortBy vec poison : idem (uniforme à tous les sites λ)');
  assert.deepEqual(diags('x = loop(5, 0.0, (p) -> p + 1.0)\nplot x'), [], 'légal : inchangé');
  // R11 phase-finale (finding LOW) : la forme PLACEHOLDER `_` (T8) divergeait — pas
  // d'héritage poison sur son chemin de liaison dédié (l'équivalence T8 « _ ≡ (x)->x »
  // cassait au DIAGNOSTIC sur 5 sites arity-1). Rangées jumelles + contrôle
  // non-sur-suppression. Mutant M-NOPOISON-PLACEHOLDER (héritage `_` retiré → rouges).
  const e3 = diags('plot vec.map(window(zzUNB, 4), _ + 1.0)[0]');
  assert.deepEqual(e3.map((d) => d.code), ['ErrUnbound'], `_ ≡ (x)->x au diagnostic (map) — vus ${JSON.stringify(e3.map((d) => d.code))}`);
  const e4 = diags('s = vec.sortBy(window(zzUNB, 4), _ * 2.0)\nplot close');
  assert.deepEqual(e4.map((d) => d.code), ['ErrUnbound'], '_ sortBy : la racine seule');
  const e5 = diags('plot vec.map(window(zzUNB, 4), _ + zzALSO)[0]');
  assert.deepEqual(e5.map((d) => d.code), ['ErrUnbound', 'ErrUnbound'], 'non-sur-suppression : la 2ᵉ erreur INDÉPENDANTE du corps reste');
});
