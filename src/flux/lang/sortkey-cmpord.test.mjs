// src/flux/lang/sortkey-cmpord.test.mjs — T6 (conformité items 7/22) : la CLÉ de tri est
// un scalaire ORDONNÉ [CmpOrd] aux DEUX routes (vec.sortBy/topK — gate applySig neuf —
// et table sortBy — rowKey §3.4 pré-existant), string COMPRISE : l'ordre string est un
// fait de STRUCTURE (code-point, i18n §5), jamais l'opérateur — le remède nommé est
// Map/Set (backing à ordre épinglé, inchangé). Pré-hunt VIDE (aucun golden scellé à clé
// string) ; la route vec ACCEPTAIT avant le gate puis mourait au lowering en unsup
// générique sans remède. Mutants : M-NOGATE (gate vec retiré → §1 rouge) · M-NOHINT
// (hint retiré → §1/§2 rouges) · M-TABLE-HINT (hint table retiré → §2 rouge).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';

function firstErr(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse:\n${src}`);
  const inf = inferProgram(lowerProgram(src, tree));
  return inf.diagnostics.find((d) => d.severity === 'error') ?? null;
}

// ── §1 ROUTE VEC : clé string rejetée à l'INFER (plus jamais l'unsup tardif générique) ───
test('T6 §1 — vec.sortBy/topK clé string ⇒ ErrDim nommé + remède Map/Set (à l\'infer)', () => {
  const CASES = [
    ['sortBy identité', 'v = ["b", "a"]\ns = vec.sortBy(v, (x) -> x)\nsig = s[0] == "a"\nplot if sig then 1.0 else 0.0'],
    ['topK identité', 'v = ["b", "a"]\nk = vec.topK(v, (x) -> x, 1)\nsig = k[0] == "b"\nplot if sig then 1.0 else 0.0'],
    ['sortBy même NON consommé (le gate vit à l\'infer, pas au DCE)', 'v = ["b", "a"]\ns = vec.sortBy(v, (x) -> x)\nplot close'],
  ];
  for (const [label, src] of CASES) {
    const e = firstErr(src);
    assert.ok(e !== null && e.code === 'ErrDim', `${label} : ErrDim attendu — vu ${e?.code} ${e?.message}`);
    assert.ok(e.message.includes('[CmpOrd]') && e.message.includes('string'), `${label} : nomme [CmpOrd] et string — vu : ${e.message}`);
    assert.ok(e.message.includes('code-point') && e.message.includes('Map/Set'), `${label} : le remède est NOMMÉ (code-point, Map/Set) — vu : ${e.message}`);
    // round T6-R2 (M-NOHINT-PREFIX) : le séparateur « ) ; ordre » est épinglé (sans lui, le
    // hint se COLLE à la parenthèse — « A12)ordre string… »)
    assert.ok(e.message.includes(') ; ordre string'), `${label} : séparateur du hint — vu : ${e.message}`);
  }
  // le trio A12 COMPLET : dir ET color (rounds T6-R1 M-TRIO-DIR / T6-R3 M-TRIO-COLOR —
  // dir et color n'ont AUCUN filet aval, le gate infer est leur pare-feu unique : sans ces
  // rangées, retirer un bras faisait S'EXÉCUTER un tri par représentation opaque, suite
  // verte), SANS hint string à tort
  const ed = firstErr('w = window(superTrend(10, 3).dir, 4)\ns = vec.sortBy(w, (x) -> x)\nplot close');
  assert.ok(ed !== null && ed.code === 'ErrDim' && ed.message.includes('reçu dir'), `clé dir vec : ErrDim — vu ${ed?.code} ${ed?.message}`);
  assert.ok(!ed.message.includes('Map/Set'), `dir : pas de hint string — vu : ${ed.message}`);
  const csrc = 'w = window(close, 4)\ns = vec.sortBy(w, (x) -> rgb(1.0, 0.0, 0.0))\nplot s[0]';
  const ec = firstErr(csrc);
  assert.ok(ec !== null && ec.code === 'ErrDim' && ec.message.includes('reçu color'), `clé color vec : ErrDim — vu ${ec?.code} ${ec?.message}`);
  assert.ok(!ec.message.includes('Map/Set'), `color : pas de hint string — vu : ${ec.message}`);
  // round T6-R3 F2 : le SPAN vise la lambda-clé (comme la route table), pas l'appel entier
  assert.equal(ec.from, csrc.indexOf('(x) -> rgb'), `span = la lambda-clé — vu from=${ec.from}`);
});

// ── §2 ROUTE TABLE : le rejet pré-existant (rowKey §3.4) porte désormais le même remède ──
test('T6 §2 — table sortBy clé string : rejet rowKey + remède Map/Set', () => {
  const e = firstErr('t = {c: close}.toTable(2)\nplot t.sortBy((r) -> "k").c[0]');
  assert.ok(e !== null && e.code === 'ErrDim' && e.message.includes('[CmpOrd]'), `rejet rowKey — vu ${e?.code} ${e?.message}`);
  assert.ok(e.message.includes('code-point') && e.message.includes('Map/Set'), `remède nommé — vu : ${e.message}`);
  assert.ok(e.message.includes(') ; ordre string'), `séparateur du hint (table) — vu : ${e.message}`);
  // le golden scellé pré-existant (dir) reste vrai et SANS hint string (hint conditionnel)
  const ed = firstErr('t = {d: superTrend(10, 3).dir, c: close}.toTable(3)\nplot t.sortBy((r) -> r.d).c[0]');
  assert.ok(ed !== null && /scalaire ORDONNÉ|\[CmpOrd\]/.test(ed.message), `dir : rejet inchangé — vu : ${ed?.message}`);
  assert.ok(!ed.message.includes('Map/Set'), `dir : pas de hint string à tort — vu : ${ed.message}`);
});

// ── §3 POSITIFS INCHANGÉS : clé numérique vec ; Map/Set string au backing ────────────────
test('T6 §3 — clé numérique vec CLEAN ; Map(string, …) décl CLEAN (backing intouché)', () => {
  assert.equal(firstErr('w = window(close, 4)\ns = vec.sortBy(w, (x) -> x)\nplot s[0]'), null, 'clé num : CLEAN');
  assert.equal(firstErr('w = window(close, 4)\nk = vec.topK(w, (x) -> x, 2)\nplot k[0]'), null, 'topK num : CLEAN');
  assert.equal(firstErr('record W { m: Map(string, num, 4) }\nplot close'), null, 'Map(string,…) : décl CLEAN (ordre épinglé côté backing, i18n §5)');
  // round T6-R4 (durcissement, précédent T3-r6) : la frontière HAUTE du trio — les
  // orderables EXOTIQUES restent admis (routine d'ordre totale f64+na, §18.8) ; sans ces
  // rangées, M-WIDEN-{signal,ratio,osc} (un kind ajouté au trio par régression) rejetaient
  // à tort des programmes légaux, suite verte.
  assert.equal(firstErr('w = window(close, 4)\ns = vec.sortBy(w, (x) -> x > 0.0)\nplot s[0]'), null, 'clé signal : CLEAN (orderable)');
  assert.equal(firstErr('w = window(close, 4)\ns = vec.sortBy(w, (x) -> x / close)\nplot s[0]'), null, 'clé ratio : CLEAN');
  assert.equal(firstErr('w = window(close, 4)\nk = vec.topK(w, (x) -> rsi(14), 2)\nplot k[0]'), null, 'clé osc : CLEAN');
  // round T6-R5 (durcissement) : la garde poison — une clé DÉJÀ en erreur (arité de rgb)
  // rend EXACTEMENT son erreur, jamais un trio ErrDim redondant par-dessus
  const src5 = 'w = window(close, 4)\ns = vec.sortBy(w, (x) -> rgb(1.0, 0.0))\nplot s[0]';
  const { tree: t5 } = parseFlux(src5);
  const inf5 = inferProgram(lowerProgram(src5, t5));
  const errs5 = inf5.diagnostics.filter((d) => d.severity === 'error');
  assert.deepEqual(errs5.map((d) => d.code), ['ErrArg'], `clé poison : la SEULE erreur est l'arité — vus ${JSON.stringify(errs5.map((d) => d.code))}`);
  // et l'admission ⊥ à la route TABLE (miroir de la rangée ⊥ vec — clé dégénérée LÉGALE)
  assert.equal(firstErr('t = {c: close}.toTable(2)\nplot t.sortBy((r) -> na).c[0]'), null, 'table clé na const : CLEAN (dégénérée totale, rowKey admet ⊥)');
});

// ── §5 CLÉ MEAS (phase-finale R4, F1) : le mur measMathHook « famille pinnée » usurpait le
//    gate T6 pour sortBy/topK — PASS-THROUGH (ret ≡ args[0]) : la clé n'entre pas dans la
//    sortie, rien à blanchir — avec un message TRIPLE-faux (pas une famille pinnée ; change/
//    stdev pas des siblings ; trier des mesures par identité est LÉGAL). §18.8 scellé : le
//    trio A12 est le SEUL rejet de clé — la clé meas ordonne par valeur in-scale (table α),
//    repr-STABLE (conversions positives-affines ⇒ monotones : jumeau physique °C/°F épinglé
//    au runtime). Mutants : M-F1-UNEXEMPT (mur ré-armé pour les 2 noms → 4 rangées rouges) ·
//    M-F1-HALF (topK seul ré-armé → SA rangée rouge). where/mask/update = même mécanisme
//    SANS contrat scellé (prédicat lâche pré-existant / el-join R31) : flag owner, intacts. ──
test('T6 §5 — clé MEAS légale (le mur n\'usurpe plus le gate T6) ; sélection ≡ jumeau nu au byte', () => {
  assert.equal(firstErr('w = window(close, 4)\ns = vec.sortBy(w, (x) -> unit.m(x / close))\nplot s[0]'), null, 'clé meas lin : CLEAN');
  assert.equal(firstErr('w = window(close, 4)\nk = vec.topK(w, (x) -> unit.tempC(x / close), 2)\nplot k[0]'), null, 'clé meas point (topK) : CLEAN');
  const run = (src) => {
    const { tree, errors } = parseFlux(src);
    assert.deepEqual(errors, [], 'parse');
    const prog = lowerProgram(src, tree);
    const inf = inferProgram(prog);
    assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), JSON.stringify(inf.diagnostics));
    const res = lowerToDag(prog, inf);
    assert.notEqual(res.dag, null, JSON.stringify(res.unsupported));
    const n = 8;
    const mk = () => new Float64Array(n).map((_, i) => 4000 + ((i * 37) % 11) * 3.25);
    const data = { time: new Float64Array(n).map((_, i) => i * 60), open: mk(), high: mk(), low: mk(), close: mk(), volume: mk() };
    const o = runDag(res.dag, data);
    assert.ok(o.ok, 'run');
    return o.sinks[0].columns[0][n - 1];
  };
  // le tag est infer-seul (effacé au lowering) : la clé taguée sélectionne EXACTEMENT comme
  // son jumeau nu — et le jumeau PHYSIQUE °C/°F (r ↦ r·1.8+32, même température) aussi
  const vM = run('w = window(close, 4)\ns = vec.sortBy(w, (x) -> unit.m(x / close))\nplot s[0]');
  const vN = run('w = window(close, 4)\ns = vec.sortBy(w, (x) -> x / close)\nplot s[0]');
  assert.ok(Object.is(vM, vN), `clé m(r) ≡ clé r au byte — ${vM} vs ${vN}`);
  const vC = run('w = window(close, 4)\ns = vec.sortBy(w, (x) -> unit.tempC(x / close))\nplot s[0]');
  const vF = run('w = window(close, 4)\ns = vec.sortBy(w, (x) -> unit.tempF((x / close) * 1.8 + 32.0))\nplot s[0]');
  assert.ok(Object.is(vC, vF), `jumeau physique °C/°F : sélection identique — ${vC} vs ${vF}`);
  // NON-sur-exemption : la VRAIE famille pinnée (momentum) garde son mur mot-pour-mot
  const em = firstErr('x = momentum(unit.m(math.log(close / open)), 5)\nplot close');
  assert.ok(em !== null && em.code === 'ErrDim' && em.message.includes('PINNÉE'), `momentum × meas : le mur reste — vu ${em?.code} ${em?.message}`);
});

// ── §4 LA GARDE `k === 'vec'` (round T6-R2, M-VEC-GUARD) : le gate trio ne DÉTOURNE pas
//    l'erreur d'un topK/sortBy vec MISAPPLIQUÉ à une table — le vrai mal (« attend un
//    vec ») garde sa voix ; sans la garde, la clé string prenait le blâme. ───────────────
test('T6 §4 — vec.topK sur une TABLE : jamais le gate trio — le diagnostic « attend un vec » [RÉCONCILIÉE b32-F-1/c18-F-1 : le VRAI mal se nomme désormais à l\'INFER (gate récepteur au post-pass) — le canal a monté, l\'intention de la cellule est SERVIE]', () => {
  const src = 't = {c: close}.toTable(3)\nplot t.topK((r) -> "k", 1).c[0]';
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], 'parse');
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  const errs = inf.diagnostics.filter((d) => d.severity === 'error');
  assert.ok(errs.length > 0 && !errs.some((d) => d.message.includes('[CmpOrd]')), `le récepteur parle, JAMAIS le trio — vu ${JSON.stringify(errs.map((d) => d.code))}`);
  assert.ok(errs.some((d) => d.message.includes('attend un vec')), `le VRAI mal nommé à l'INFER — vu ${JSON.stringify(errs.map((d) => d.message))}`);
});

// ── Batch B item i (épingle) : le remède T6 « passer par Map/Set » est CONCEPTUEL (backing
//    à ordre épinglé) — les ops string au DATAFLOW restent v1-bornées au lowering avec un
//    unsup NOMMÉ (jamais un crash ni un silence). Le runtime string wasm = projet séparé
//    (repr/déterminisme), flaggé owner. ─────────────────────────────────────────────────────
test('batch-B i — Map string au dataflow : unsup v1 NOMMÉ au lowering (le remède reste conceptuel)', () => {
  const src = 'm = Map.empty(8).insert("k", close)\nx = m.getOr("k", 0.0)\nplot x';
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], 'parse');
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), 'infer : la décl/ops string PASSENT (ordre épinglé côté kinds)');
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag, null, 'lowering : v1 borne');
  assert.ok(JSON.stringify(res.unsupported).includes('string dans le dataflow'), `unsup NOMMÉ — vu ${JSON.stringify(res.unsupported).slice(0, 120)}`);
});
