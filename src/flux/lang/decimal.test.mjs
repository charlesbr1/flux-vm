// src/flux/lang/decimal.test.mjs — T7a (A11) : le point-fixe `decimal` au plan CONST.
//
// PÉRIMÈTRE SCELLÉ (A11 le borne lui-même) : « les 84 kernels restent en f64 ; la série
// cumulative de l'ANALYSE reste en f64 » ⇒ en ANALYSE un décimal est un SCALAIRE PAR-RUN
// (const), jamais une série. Le décimal RUNTIME (séries, routine i128 multi-limb partagée
// interp≡wasm, money/blotter) est le plan APP (campagne T7b dédiée). Conséquence heureuse :
// le DAG ne contient QUE des consts f64 ⇒ I7 est GRATUIT (rien à faire diverger).
//
//   §1 la ROUTINE ÉPINGLÉE (decimal.ts) vs un ORACLE BigInt indépendant : ± × ÷ round,
//      propagation de scale (max / somme), half-even (ties-to-even), bornes, cas dégénérés
//   §2 f64 ⇄ decimal : fromF64 EXACT (jamais toFixed) + toF64 CORRECTEMENT ARRONDI (string)
//   §3 le langage : littéraux, arithmétique exacte, comparaisons exactes, ponts explicites
//   §4 les GATES : mélange f64/décimal rejeté ([ErrRepr]), ÷ non-fermé, décimal en SÉRIE,
//      décimal sous condition RUNTIME, dépassement de borne
//   §5 le DAG : aucun nœud 'dec' ne survit (matérialisation aux ponts) ; gate I7
// Run : node --test --experimental-strip-types src/flux/lang/decimal.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram, BUILTIN_PARAM_SPECS, NAMESPACE_PARAM_SPECS } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { validateDagShape } from './dag-validate.ts';
import { runDag } from './interp.ts';
import { compileDagWasm } from './wasm.ts';
import { parseDec, addDec, mulDec, negDec, divDec, cmpDec, rescale, fromF64, toF64, toStringDec, divHalfEven } from './decimal.ts';

// ── harnais ─────────────────────────────────────────────────────────────────

function compile(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse : ${src}`);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  return { prog, inf, errs: inf.diagnostics.filter((d) => d.severity === 'error') };
}
function dagOf(src) {
  const { prog, inf, errs } = compile(src);
  assert.deepEqual(errs, [], `infer : ${src}`);
  const res = lowerToDag(prog, inf);
  assert.deepEqual(res.unsupported, [], `lowering : ${src}`);
  assert.ok(res.dag, `dag : ${src}`);
  return res.dag;
}
/** rejet ATTENDU : soit un diagnostic d'infer, soit un unsup de lowering. */
function rejectOf(src) {
  const { prog, inf, errs } = compile(src);
  if (errs.length) return `infer:${errs[0].code}:${errs[0].message}`;
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag, null, `rejet attendu : ${src}`);
  return `lower:${res.unsupported.map((u) => u.what).join('|')}${res.diagnostics.map((d) => d.code).join('|')}`;
}
function valAt(src, i = 2, col = 0) {
  const dag = dagOf(src);
  const n = 5, mk = () => new Float64Array(n);
  const data = { time: mk(), open: mk(), high: mk(), low: mk(), close: mk(), volume: mk() };
  for (let k = 0; k < n; k++) { data.time[k] = 1700000000 + k * 60; data.close[k] = 100.75; data.open[k] = 100; data.high[k] = 101; data.low[k] = 99; data.volume[k] = 5; }
  const r = runDag(dag, data);
  assert.ok(r.ok, r.ok ? '' : r.error);
  return r.sinks[0].columns[col][i];
}

/** ORACLE indépendant (BigInt nu) — écrit dans un STYLE différent de la routine (pas de
 * partage de code) : une fraction exacte num/den, réduite au scale cible par half-even. */
function oracle(unscaledA, sa, unscaledB, sb, op, scale) {
  const A = { n: BigInt(unscaledA), s: sa }, B = { n: BigInt(unscaledB), s: sb };
  const P = (k) => 10n ** BigInt(k);
  const align = (x, s) => x.n * P(s - x.s);
  if (op === '+' || op === '-') {
    const s = Math.max(sa, sb);
    const v = op === '+' ? align(A, s) + align(B, s) : align(A, s) - align(B, s);
    return { unscaled: v, scale: s };
  }
  if (op === '*') return { unscaled: A.n * B.n, scale: sa + sb };
  // ÷ : (A/B) au scale cible, half-even — via une fraction exacte
  const num = A.n * P(scale + sb);
  const den = B.n * P(sa);
  const neg = (num < 0n) !== (den < 0n);
  const n0 = num < 0n ? -num : num, d0 = den < 0n ? -den : den;
  let q = n0 / d0; const r = n0 % d0;
  if (r * 2n > d0 || (r * 2n === d0 && (q & 1n) === 1n)) q += 1n;
  return { unscaled: neg ? -q : q, scale };
}

// ── §1 la routine vs l'oracle ───────────────────────────────────────────────

test('T7a §1 — ± × ÷ : propagation de scale (max / somme) et valeurs ≡ ORACLE BigInt indépendant', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let t = 0; t < 4000; t++) {
    const sa = Math.floor(rnd() * 9), sb = Math.floor(rnd() * 9);
    const ua = BigInt(Math.floor((rnd() - 0.5) * 2e9)), ub = BigInt(Math.floor((rnd() - 0.5) * 2e9) || 1);
    const A = { unscaled: ua, scale: sa, precision: null }, B = { unscaled: ub, scale: sb, precision: null };
    for (const op of ['+', '-', '*']) {
      const got = op === '+' ? addDec(A, B) : op === '-' ? addDec(A, B, true) : mulDec(A, B);
      const want = oracle(ua, sa, ub, sb, op, 0);
      assert.ok(got, `${op} : pas de dépassement attendu`);
      assert.equal(got.unscaled, want.unscaled, `${op} valeur`);
      assert.equal(got.scale, want.scale, `${op} scale (± = max, × = somme)`);
    }
    if (ub !== 0n) {
      const sc = Math.floor(rnd() * 10);
      const got = divDec(A, B, sc);
      const want = oracle(ua, sa, ub, sb, '/', sc);
      assert.ok(got);
      assert.equal(got.unscaled, want.unscaled, '÷ half-even ≡ oracle');
      assert.equal(got.scale, sc, '÷ : le scale est CIBLÉ (op non-fermé)');
    }
  }
});

test('T7a §1b — HALF-EVEN (ties-to-even) : goldens ; jamais « ties away from zero »', () => {
  // divHalfEven : la primitive
  assert.equal(divHalfEven(5n, 2n), 2n, '2.5 → 2 (pair)');
  assert.equal(divHalfEven(7n, 2n), 4n, '3.5 → 4 (pair)');
  assert.equal(divHalfEven(-5n, 2n), -2n, '−2.5 → −2');
  assert.equal(divHalfEven(-7n, 2n), -4n, '−3.5 → −4');
  assert.equal(divHalfEven(3n, 2n), 2n, '1.5 → 2');
  assert.equal(divHalfEven(1n, 2n), 0n, '0.5 → 0 (pair)');
  // rescale (quantize)
  const q = (raw, sc) => toStringDec(rescale(parseDec(raw), sc));
  assert.equal(q('2.5d', 0), '2');
  assert.equal(q('3.5d', 0), '4');
  assert.equal(q('0.125d', 2), '0.12', '0.125 → 0.12 (pair)');
  assert.equal(q('0.135d', 2), '0.14', '0.135 → 0.14 (pair)');
  assert.equal(q('-0.125d', 2), '-0.12');
});

test('T7a §1c — bornes, dégénérés : division par zéro, borne i128, précision déclarée', () => {
  const A = parseDec('1.00d'), Z = parseDec('0.00d');
  assert.equal(divDec(A, Z, 4), null, 'division par zéro ⇒ null (jamais ±∞, jamais un throw)');
  assert.equal(divDec(A, parseDec('3.00d'), 40), null, 'scale > 38 ⇒ null');
  // borne i128 (défaut) : un produit qui déborde ⇒ null
  const big = { unscaled: (1n << 100n), scale: 0, precision: null };
  assert.ok(mulDec(big, big) === null, 'dépassement i128 ⇒ null');
  // précision DÉCLARÉE : la borne est 10^precision − 1
  const p3 = { unscaled: 999n, scale: 0, precision: 3 };
  assert.ok(addDec(p3, { unscaled: 1n, scale: 0, precision: 3 }) === null, '999 + 1 hors precision(3)');
  assert.ok(addDec(p3, { unscaled: 0n, scale: 0, precision: 3 }) !== null, '999 tient dans precision(3)');
  // parse : formes valides / invalides
  assert.equal(toStringDec(parseDec('-0.005d')), '-0.005');
  assert.equal(toStringDec(parseDec('42d')), '42');
  assert.equal(parseDec('1.5'), null, 'sans suffixe d : pas un décimal');
  assert.equal(parseDec('1.2.3d'), null);
  // comparaison exacte
  assert.equal(cmpDec(parseDec('0.10d'), parseDec('0.1000d')), 0, 'scales ≠, valeurs égales');
  assert.equal(cmpDec(parseDec('0.11d'), parseDec('0.1d')), 1);
  assert.equal(toStringDec(negDec(parseDec('1.25d'))), '-1.25');
});

// ── §2 les ponts f64 ⇄ decimal ──────────────────────────────────────────────

test('T7a §2 — fromF64 EXACT (le f64 est un rationnel dyadique) : jamais l’arrondi de toFixed', () => {
  // 1.005 en f64 vaut EXACTEMENT 1.00499999999999989341858963598497211933135986328125 ⇒
  // half-even à 2 décimales donne 1.00 (toFixed(2) rendrait « 1.01 » : arrondi de la CHAÎNE)
  assert.equal(toStringDec(fromF64(1.005, 2)), '1.00', 'exactitude dyadique (1.005 f64 < 1.005 exact)');
  // LA divergence évitée : toFixed arrondit les TIES « away from zero », jamais half-even
  assert.equal((2.5).toFixed(0), '3', '(toFixed : 2.5 → 3, ties away)');
  assert.equal(toStringDec(fromF64(2.5, 0)), '2', 'half-even : 2.5 → 2 (pair)');
  assert.equal((0.5).toFixed(0), '1', '(toFixed : 0.5 → 1)');
  assert.equal(toStringDec(fromF64(0.5, 0)), '0', 'half-even : 0.5 → 0 (pair)');
  assert.equal(toStringDec(fromF64(2.675, 2)), '2.67', '2.675 f64 < 2.675 exact');
  assert.equal(toStringDec(fromF64(0.5, 0)), '0', 'tie exact ⇒ pair');
  assert.equal(toStringDec(fromF64(1.5, 0)), '2');
  assert.equal(toStringDec(fromF64(2.5, 0)), '2', 'tie exact ⇒ pair');
  assert.equal(toStringDec(fromF64(-0.5, 0)), '0');
  assert.equal(toStringDec(fromF64(0, 4)), '0.0000');
  assert.equal(fromF64(NaN, 2), null);
  assert.equal(fromF64(Infinity, 2), null);
  // dénormaux : exacts (pas de crash, pas d'approximation)
  assert.equal(toStringDec(fromF64(Number.MIN_VALUE, 0)), '0');
});

test('T7a §2b — toF64 CORRECTEMENT ARRONDI (via la chaîne) : round-trip sur des dyadiques', () => {
  for (const x of [0, 1, -1, 0.5, 0.25, 100.75, 1e15, -1e15, 1.5e-5, 12345.678, 2 ** 40 + 0.5]) {
    const d = fromF64(x, 12);
    assert.ok(d, `fromF64(${x})`);
    assert.equal(toF64(d), x, `round-trip exact pour un dyadique représentable (${x})`);
  }
  // un décimal NON dyadique : toF64 rend le f64 LE PLUS PROCHE (correctement arrondi)
  const third = divDec(parseDec('1d'), parseDec('3d'), 30);
  assert.ok(Math.abs(toF64(third) - 1 / 3) < 1e-16, 'plus proche f64 de 0.333…');
  assert.equal(toF64(parseDec('0.1d')), 0.1, '0.1d → le f64 « 0.1 » canonique');
});

// ── §3 le langage ───────────────────────────────────────────────────────────

test('T7a §3 — littéraux, arithmétique et comparaisons EXACTES (ce que le f64 rate)', () => {
  // LE classique : 0.1 + 0.2 ≠ 0.3 en f64 — exact en décimal
  assert.equal(valAt('plot toFloat(0.10d + 0.20d) - 0.3'), 0, '0.1d + 0.2d = 0.3d EXACTEMENT');
  assert.equal(valAt('mark 0.10d + 0.20d == 0.30d'), 1, 'comparaison exacte (le f64 dirait faux)');
  assert.notEqual(0.1 + 0.2, 0.3, '(en f64 pur, c’est faux — la preuve que le test mord)');
  // grille de niveaux : base + 3 × pas, sans accumulation d'erreur
  assert.equal(valAt('base = 100.00d\nstep = 0.25d\nplot close - toFloat(base + step + step + step)'), 0, 'grille exacte');
  // scale : × somme les scales (0.1 × 0.1 = 0.01 au scale 2)
  assert.equal(valAt('plot toFloat(0.1d * 0.1d)'), 0.01);
  // ÷ explicite (half-even au scale demandé)
  assert.equal(valAt('plot toFloat(decimal.div(1.00d, 3.00d, 4))'), 0.3333);
  assert.equal(valAt('plot toFloat(decimal.div(2.00d, 3.00d, 4))'), 0.6667, 'half-even au dernier chiffre');
  // round (quantize)
  assert.equal(valAt('plot toFloat(decimal.round(2.5d, 0)), toFloat(decimal.round(3.5d, 0))'), 2);
  assert.equal(valAt('plot toFloat(decimal.round(2.5d, 0)), toFloat(decimal.round(3.5d, 0))', 2, 1), 4);
  // toDecimal depuis un CONST f64 (exact, half-even)
  assert.equal(valAt('plot toFloat(toDecimal(1.005, 2))'), 1, 'toDecimal(1.005, 2) = 1.00 (exactitude dyadique)');
  // négation + comparaisons d'ordre
  assert.equal(valAt('mark -1.25d < 0.00d'), 1);
  assert.equal(valAt('mark 1.250d == 1.25d'), 1, 'scales ≠, valeurs égales');
});

// ── §4 les gates (le typage fait le travail) ───────────────────────────────

test('T7a §4 — GATES : mélange f64/décimal, ÷ non-fermé, décimal en SÉRIE, cond RUNTIME, borne', () => {
  assert.match(rejectOf('plot close + 1.50d'), /ErrRepr/, 'f64 + décimal ⇒ [ErrRepr] (jamais de coercition silencieuse)');
  assert.match(rejectOf('plot toFloat(1.00d / 3.00d)'), /NON-FERMÉ/, '÷ décimal : scale cible EXPLICITE exigé (A11)');
  assert.match(rejectOf('plot ema(1.50d, 5)'), /ErrArg|ErrRepr/, 'un décimal n’est pas une SÉRIE (A11 : les kernels restent f64)');
  assert.match(rejectOf('plot toFloat(if close > open then 1.00d else 2.00d)'), /RUNTIME/, 'décimal sous condition runtime = série décimale ⇒ plan APP');
  assert.match(rejectOf('plot toFloat(1.50d ?? 2.00d)'), /décimal/, '?? sur un décimal (un décimal n’est jamais na)');
  assert.match(rejectOf('plot toFloat(decimal.div(1.00d, 0.00d, 4))'), /ErrArg/, 'division par zéro ⇒ diagnostic NET');
  assert.match(rejectOf('plot toFloat(decimal.round(1.5d, 99))'), /ErrArg|scale/, 'scale hors [0,38]');
  assert.match(rejectOf('plot toFloat(toDecimal(close, 2))'), /CONST/, 'toDecimal d’une SÉRIE : plan CONST seulement');
  // dépassement de la borne i128 au produit (statiquement connu ⇒ diagnostic, pas un na muet)
  assert.match(rejectOf('x = 99999999999999999999999999999999999999d\nplot toFloat(x * x)'), /ErrArg|décimal/);
});

// ── §5 le DAG : rien ne fuit, I7 gratuit ───────────────────────────────────

test('T7a §5 — aucun nœud décimal ne SURVIT (matérialisation aux ponts) + gate I7 + dag forgé', () => {
  for (const src of [
    'plot 1.50d',
    'plot toFloat(0.10d + 0.20d)',
    'base = 100.00d\nplot close - toFloat(base + 0.25d)',
    'mark 0.10d + 0.20d == 0.30d',
    'plot toFloat(decimal.div(1.00d, 3.00d, 6))',
  ]) {
    const dag = dagOf(src);
    assert.ok(!dag.nodes.some((n) => n.o.op === 'dec'), `aucun nœud 'dec' ne survit : ${src}`);
    assert.equal(validateDagShape(dag), null, 'forme valide');
    const w = compileDagWasm(dag);
    assert.ok(w.ok, `gate I7 : ${src} — ${w.ok ? '' : w.error}`);
  }
  // dag FORGÉ portant un nœud décimal : rejeté (il ne peut pas atteindre un moteur)
  const dag = dagOf('plot 1.50d');
  const forged = { nodes: [{ id: 0, o: { op: 'dec', u: 0 }, deps: [], paramDeps: [], naClass: 'pure', from: 0, to: 1 }], sinks: [{ s: 'plot', deps: [0], label: null, kinds: [], names: [], from: 0, to: 1 }], memPlan: dag.memPlan };
  assert.match(validateDagShape(forged) ?? '', /dec/, 'un nœud décimal forgé est rejeté');
});

// ── revue Z6 : symétrie des ceintures f64/décimal (infer ↔ lowering) ─────────

test('T7a Z6 — F1 : `%` sur décimal REJETÉ à l’infer (symétrie avec `/`)', () => {
  // AVANT : `/` gaté à l'infer (ErrRepr) mais `%` ne rejetait que le MIX ⇒ deux décimaux
  // passaient l'infer, rejetés seulement tard au lowering. Symétrie rétablie.
  assert.match(rejectOf('plot toFloat(1.50d % 0.50d)'), /infer:ErrRepr/, '% décimal/décimal : ErrRepr à l’infer');
  assert.match(rejectOf('plot toFloat(2.00d % close)'), /ErrRepr|ErrDim/, '% décimal/f64 : rejeté');
  assert.match(rejectOf('plot toFloat(1.50d / 0.50d)'), /infer:ErrRepr/, '÷ (témoin) : ErrRepr à l’infer');
  // le `%` f64 ordinaire reste licite
  assert.ok(dagOf('plot close % 2'), '% f64 : licite');
});

test('T7a Z6 — F2 : `toDecimal(décimal)` REJETÉ des DEUX côtés (ceinture dag ≥ infer)', () => {
  // AVANT : infer=ErrArg (toDecimal prend un f64 ; re-quantize = decimal.round) MAIS le dag
  // construisait un dag runnable (branche morte re-quantize) ⇒ ceinture INVERSÉE.
  const r = rejectOf('plot toFloat(toDecimal(0.125d, 2))');
  assert.match(r, /infer:ErrArg/, 'infer rejette un arg0 décimal');
  // le dag ne doit PLUS produire de dag runnable : on force le chemin lowering directement
  {
    const { prog, inf } = compile('plot toFloat(toDecimal(0.125d, 2))');
    const res = lowerToDag(prog, inf);
    assert.ok(res.dag === null || res.unsupported.length > 0, 'lowering AU MOINS aussi strict qu’infer (plus de belt inversé)');
  }
  // la voie CANONIQUE de re-quantize d’un décimal fonctionne
  assert.equal(valAt('plot toFloat(decimal.round(0.125d, 2))'), 0.12, 'decimal.round(0.125d, 2) = 0.12 (half-even)');
  // toDecimal d’un f64 CONST reste licite
  assert.equal(valAt('plot toFloat(toDecimal(1.5, 2))'), 1.5, 'toDecimal(1.5, 2) f64 : licite');
});

test('T7a Z6 R2 — nz/?? sur un décimal REJETÉ au lowering (symétrie ??/nz ; aucun `dec` ne survit)', () => {
  // AVANT : `??` (Coalesce) gardait le décimal mais `nz` non ⇒ un nœud `dec` survivait le
  // lowering (« dag forgé » tardif). Un décimal n'est JAMAIS na (scalaire par-run, A11).
  for (const src of ['plot toFloat(nz(1.5d, 2.0d))', 'plot toFloat(nz(1.5d))', 'b = nz(1.5d, 2d)\nplot toFloat(b)']) {
    assert.match(rejectOf(src), /lower.*décimal|décimal/, `nz décimal rejeté au lowering : ${src}`);
  }
  assert.match(rejectOf('plot toFloat(1.50d ?? 2.00d)'), /décimal/, '?? (témoin) rejeté');
  // nz f64 ordinaire reste licite ; nz d'un f64 issu de toFloat(décimal) aussi
  assert.ok(dagOf('plot nz(close, 0)'), 'nz f64 : licite');
  assert.equal(valAt('plot nz(toFloat(1.5d), 0)'), 1.5, 'nz(toFloat(décimal)) : le pont f64 est licite');
});

test('T7a Z6 R3 — les 8 transcendantes math REJETTENT un décimal à l’infer (≡ sqrt/abs)', () => {
  // AVANT : log/exp/sin/cos/tan/atan/atan2/pow en `{p:'any'}` ne gataient pas un décimal (un
  // nœud `dec` survivait le lowering). Passés en `A` (alpha), comme sqrt/abs qui rejettent déjà.
  for (const f of ['math.log(1.5d)', 'math.exp(1.5d)', 'math.sin(1.5d)', 'math.cos(1.5d)', 'math.tan(1.5d)', 'math.atan(1.5d)', 'math.pow(1.5d, 2.0d)', 'math.atan2(1.5d, 2.0d)']) {
    assert.match(rejectOf(`plot toFloat(${f})`), /infer:ErrArg/, `${f} décimal : ErrArg à l’infer (pas de dec survivant)`);
  }
  // séries/f64 : intacts ; ceinture DAG (belt) sur un décimal qui percerait
  assert.ok(dagOf('plot math.log(close)'), 'math.log(série) : licite');
  assert.equal(valAt('plot math.pow(2.0, 3.0)'), 8, 'math.pow(f64) : licite');
});

test('T7a R4-Z6 — clamp + portes vec/[Index] RUNTIME gatent le décimal (bords manqués par R3)', () => {
  // AVANT : clamp COMPOSE min/max sans passer par le chemin MATH_FNS gaté (bornes {p:'any'}
  // à l'infer) ⇒ un dec survivait le lowering et makeLive rendait la valeur NON CLAMPÉE
  // (live ≠ batch sur un programme infer-valide). Même porte pour les éléments/valeurs des
  // vec.* select-based et l'index RUNTIME.
  assert.match(rejectOf('plot clamp(close, 1.50d, 2.50d)'), /infer:ErrArg/, 'clamp bornes décimales : ErrArg à l’infer (params A, miroir transcendantes)');
  assert.match(rejectOf('plot clamp(1.50d, 0, 100)'), /infer:ErrArg/, 'clamp x décimal : ErrArg');
  for (const [src, what] of [
    ['plot toFloat(vec.where([1.5d, 2.5d, 3.5d], (x) -> x > 2.0d)[0])', 'vec.where éléments déc'],
    ['plot toFloat(vec.mask([1.5d, 2.5d], [1, 0])[0])', 'vec.mask éléments déc'],
    ['plot toFloat(vec.setAt([1, 2, 3], 0, 1.5d)[0])', 'vec.setAt VALEUR déc'],
    ['k = input(1, 0..2)\nplot toFloat([1.5d, 2.5d, 3.5d][k])', '[Index] RUNTIME éléments déc'],
  ]) {
    assert.match(rejectOf(src), /toFloat.*A11|A11/, `${what} : rejet PROPRE au lowering (aucun dec survivant)`);
  }
  // témoins : l'indice CONST const-folde (matérialisation au pont toFloat) ; clamp f64 intact
  assert.equal(valAt('plot toFloat([1.5d, 2.5d, 3.5d][1])'), 2.5, '[Index] CONST sur éléments déc : const-foldé');
  assert.equal(valAt('plot clamp(close, 0, 100)'), 100, 'clamp(close=100.75, 0, 100) → 100 (valeurs exactes)');
  assert.equal(valAt('plot clamp(close, 101, 200)'), 101, 'clamp borne basse');
});

test('T7a R6-Z3/Z6 — ceintures décimales des BORDS R5 : compteur k de topK, masque de vec.mask', () => {
  // AVANT : le k décimal (accepté par `count` : kind lit) atteignait floor() et le masque
  // décimal atteignait truthy/select ⇒ un dec PERÇAIT le lowering (« dag forgé » interne aux
  // 4 voies) au lieu du rejet A11 propre qu'émettent toutes les surfaces sœurs.
  // R25-Z6 : la gate vit désormais à l'INFER (case `count` — lit·dec court-circuitait
  // `k !== 'lit'`) ; la ceinture lowering « compteur k décimal » reste en aval.
  assert.match(rejectOf('w = window(close, 4)\nplot vec.topK(w, (x) -> x, 2.5d)[0]'), /^infer:.*compteur entier.*A11/, 'topK k décimal : gate à l’INFER (ceinture lowering en aval)');
  assert.match(rejectOf('w = window(close, 4)\nplot vec.topK(w, (x) -> x, 1.0d + 1.5d)[0]'), /^infer:.*compteur entier.*A11/, 'topK k décimal composé : idem');
  assert.match(rejectOf('plot toFloat(vec.mask([1, 2], [1.5d, 0.5d])[0])'), /masque décimal.*toFloat|A11/, 'vec.mask masque décimal : rejet A11 propre');
  // témoins : la conversion explicite reste la voie légale (⌊2.5⌋ = 2 : les 2 premiers vivent)
  assert.equal(valAt('w = window(close, 4)\nplot toFloat(vec.topK(w, (x) -> x, toFloat(2.5d))[1])', 4), 100.75, 'k toFloat(2.5d) : ⌊k⌋=2, sortie [1] vivante');
  assert.ok(Number.isNaN(valAt('w = window(close, 4)\nplot toFloat(vec.topK(w, (x) -> x, toFloat(2.5d))[2])', 4)), 'sortie [2] = na (⌊2.5⌋=2)');
});

test('T7a R7-Z6 — `dec` est un scalaire PAR-RUN sous @clock (sampled ne le wrappe plus) + pont Assert', () => {
  // AVANT : sous @, les accesseurs (Index/vecElems/projField) passaient l'élément par
  // `sampled` qui enterrait le dec dans un clkagg AVANT matérialisation/ceintures ⇒
  // `[1.5d,2.5d][1]@"1h"` perçait en « dag forgé » quand le même source SANS @ const-folde.
  assert.equal(valAt('plot toFloat([1.5d, 2.5d][1])@"1h"', 4), 2.5, 'index const décimal sous @ : const-foldé 2.5 (miroir du sans-@)');
  const { prog, inf } = compile('plot toFloat([1.5d, 2.5d][1])@"1h"');
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag.nodes.filter((n) => n.o.op === 'dec').length, 0, 'aucun dec ne survit');
  assert.ok(compileDagWasm(res.dag).ok, 'wasm + gate I7 sous @');
  // les ceintures A11 restent premières quand la forme est un contexte RUNTIME
  assert.match(rejectOf('w = window(close, 4)\nplot vec.topK(w, (x) -> x, 2.5d)[0]@"1h"'), /toFloat|A11/, 'topK k déc sous @ : rejet A11 (pas « dag forgé »)');
  // témoin : toFloat(dec)@ inchangé
  assert.equal(valAt('plot toFloat(2.5d)@"1h"', 4), 2.5, 'toFloat @ : inchangé');
});

test('T7a R9-Z6 — parseDec borne scale ≤ 38 (miroir des sœurs) ; s=38 exact', () => {
  // AVANT : parseDec était le SEUL site constructeur sans la borne A11 (un littéral à 39
  // décimales fabriquait scale=39 — valeur pliée correcte mais domaine violé, risque T7b).
  assert.equal(parseDec('0.' + '0'.repeat(38) + '5d'), null, 'scale 39 : null (miroir rescale/fromF64/div)');
  const d38 = parseDec('0.' + '0'.repeat(37) + '5d');
  assert.ok(d38 !== null && d38.scale === 38, 'scale 38 : construit');
  assert.match(rejectOf('plot toFloat(0.' + '0'.repeat(38) + '5d)'), /./, 'littéral s=39 : rejeté (parse/infer)');
  assert.equal(valAt('plot toFloat(0.' + '0'.repeat(37) + '5d)'), 5e-38, 'littéral s=38 : toFloat exact');
});

test('T7a R10-Z6 — mulDec borne le scale RÉSULTAT (somme ≤ 38 — le dernier site sans la borne A11)', () => {
  // AVANT : s20 × s20 fabriquait un Dec scale 40 hors domaine (rescale/divDec/parseDec la
  // posent tous ; guard() ne borne que la MAGNITUDE i128, pas le scale).
  const D = (u, s) => ({ unscaled: u, scale: s, precision: null });
  assert.equal(mulDec(D(1n, 20), D(1n, 20)), null, 's20 × s20 = scale 40 : null');
  assert.equal(mulDec(D(1n, 0), D(1n, 39)), null, 's0 × s39 : null (entrée déjà hors domaine)');
  const s38 = mulDec(D(3n, 19), D(2n, 19));
  assert.ok(s38 !== null && s38.scale === 38 && s38.unscaled === 6n, 's19 × s19 = s38 : bord construit, exact');
  const b = mulDec(D(5n, 0), D(7n, 38));
  assert.ok(b !== null && b.scale === 38 && b.unscaled === 35n, 's0 × s38 : bord exact');
  // langage : produit const hors domaine ⇒ rejet PROPRE (jamais un throw, jamais un Dec s>38)
  assert.match(rejectOf(`plot toFloat(0.${'0'.repeat(19)}1d * 0.${'0'.repeat(19)}1d)`), /./, 's20 × s20 au const-fold : rejet propre');
  assert.equal(valAt(`plot toFloat(0.${'0'.repeat(18)}1d * 0.${'0'.repeat(18)}1d)`), 1e-38, 's19 × s19 : produit exact au bord');
});

test('T7a R10-Z6 — sci-notation SPÉCIFIÉE : parseDec ≡ les pins d’infer (1.5e3d = 1500) ; bornes via exposant', () => {
  // matrice exacte (unscaled, scale) — la spec = les pins d'infer (decimal(0) / decimal(2))
  const M = [
    ['1.5e3d', 1500n, 0], ['15e-2d', 15n, 2], ['1e2d', 100n, 0], ['0.5e1d', 5n, 0],
    ['1.23e1d', 123n, 1], ['-2.5e2d', -250n, 0], ['+1.5e-1d', 15n, 2], ['1.5E3d', 1500n, 0],
    ['1e0d', 1n, 0], ['1.50d', 150n, 2],
  ];
  for (const [raw, u, s] of M) {
    const d = parseDec(raw);
    assert.ok(d !== null, `${raw} : construit`);
    assert.equal(d.unscaled, u, `${raw} unscaled`);
    assert.equal(d.scale, s, `${raw} scale`);
  }
  // bornes : 1e38d TIENT (10^38 < 2^127) ; 2e38d/1e39d débordent i128 ; 1e-39d = scale 39 ;
  // exposant GÉANT rejeté SANS construire le BigInt transitoire
  const d38 = parseDec('1e38d');
  assert.ok(d38 !== null && d38.unscaled === 10n ** 38n && d38.scale === 0, '1e38d : dans la borne i128');
  for (const raw of ['2e38d', '1e39d', '1e40d', '1e999999d', '1e-39d', '1e-999999d']) {
    assert.equal(parseDec(raw), null, `${raw} : hors domaine`);
  }
  // métamorphique (seedé) : `${u}e${k}d` ≡ ×10^k de `${u}d` (exact) ; `${u}e-${k}d` ≡ scale k
  let seed = 0xdec;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let t = 0; t < 500; t++) {
    const u = Math.floor(rnd() * 1e6), k = Math.floor(rnd() * 30) + 1;
    const up = parseDec(`${u}e${k}d`), base = parseDec(`${u}d`), down = parseDec(`${u}e-${k}d`);
    assert.ok(up !== null && base !== null && down !== null);
    assert.equal(up.scale, 0, `${u}e${k}d : scale 0 (dénormalisé)`);
    assert.equal(up.unscaled, base.unscaled * 10n ** BigInt(k), `${u}e${k}d ≡ ${u}×10^${k}`);
    assert.ok(down.scale === k && down.unscaled === base.unscaled, `${u}e-${k}d : scale ${k}, unscaled intact`);
  }
  // bout-en-bout langage (infer + lowering + interp ; I7 des ponts couvert par §5)
  assert.equal(valAt('plot toFloat(1.5e3d)'), 1500, '1.5e3d → 1500 exact');
  assert.equal(valAt('plot toFloat(15e-2d)'), 0.15, '15e-2d → 0.15');
  assert.equal(valAt('plot toFloat(1e2d)'), 100, '1e2d → 100');
  assert.equal(valAt('plot toFloat(1.5e3d + 0.5e3d)'), 2000, 'arith const sur sci-notation : exacte');
  assert.match(rejectOf('plot toFloat(1e-39d)'), /hors domaine/i, 's=39 via exposant : ErrRepr à l’infer');
});

test('T7a R11-Z6 — point-de-tête (.5d) accepté (le lexer le produit) ; overflow d’op EXACTE émis à l’INFER (plus de repli float)', () => {
  // F1 : parseDec exigeait (\d+) — .5d/.25d/.5e3d (VALIDES, en domaine) mouraient en faux
  // [ErrRepr] « hors domaine » alors que la regex-scale d'infer les admet ((?:\d+)?) et que
  // le lexer les produit. Latent pré-R10 (le repli decVal les faisait mourir au dag).
  const M = [['.5d', 5n, 1], ['.25d', 25n, 2], ['.5e3d', 500n, 0], ['-.5d', -5n, 1], ['+.5e-1d', 5n, 2]];
  for (const [raw, u, s] of M) {
    const dd = parseDec(raw);
    assert.ok(dd !== null, `${raw} : construit`);
    assert.equal(dd.unscaled, u, `${raw} unscaled`);
    assert.equal(dd.scale, s, `${raw} scale`);
  }
  for (const raw of ['d', '.d', '.e3d']) assert.equal(parseDec(raw), null, `${raw} : rejeté (aucun chiffre)`);
  assert.equal(valAt('plot toFloat(.5d)'), 0.5, '.5d bout-en-bout');
  assert.equal(valAt('plot toFloat(.5e3d)'), 500, '.5e3d = 500');
  assert.equal(valAt('plot toFloat(.5d + .5d)'), 1, 'arith sur point-de-tête : exacte');
  // F2 : big*big (s20×s20 ⇒ mulDec null) tombait dans le repli decVal FLOAT — l'overflow
  // était AVALÉ quand l'expression est un DÉFAUT D'INPUT (jamais loweré) : input(big*big,0..1)
  // ACCEPTÉ bout-en-bout vs bind-jumeau REJETÉ. Désormais [ErrArg] à l'infer, miroir du
  // decOverflow du lowering — inline ≡ bind ≡ plot direct (référentiel).
  const big = '0.' + '0'.repeat(19) + '1d';
  const rejInline = rejectOf(`n = input(${big} * ${big}, 0..1)\nplot close`);
  assert.match(rejInline, /dépassement de la borne au produit/, 'inline : overflow émis');
  assert.match(rejInline, /^infer:/, 'inline : à l’INFER (le knob ne passe jamais par le lowering déc)');
  assert.match(rejectOf(`k = ${big} * ${big}\nn = input(k, 0..1)\nplot close`), /dépassement de la borne au produit/, 'bind ≡ inline (référentiel)');
  assert.match(rejectOf(`plot toFloat(${big} * ${big})`), /dépassement de la borne au produit/, 'plot direct : inchangé');
  const giant = '9'.repeat(38) + 'd';
  assert.match(rejectOf(`n = input(${giant} + ${giant}, 0..1e40)\nplot close`), /dépassement de la borne à l’addition/, 'addDec i128 débordé : idem (l’addition)');
  // témoins EN domaine : rien ne sur-rejette
  assert.equal(valAt(`plot toFloat(${big} * 2d)`), 2e-20, 'produit en domaine intact');
  assert.equal(rejectOf('n = input(1.5d + 1.5d, 5..200)\nplot close').includes('dépassement'), false, 'somme en domaine : pas d’overflow parasite (plancher seul)');
});

test('T7a R12-Z6 — decFold n’avale plus overflow/division-par-zéro en DÉFAUT DE KNOB (miroir decOverflow, inline ≡ direct)', () => {
  // AVANT [HIGH] : decimal.div/round/toDecimal DÉBORDÉS (ou div par 0d) en défaut d'input →
  // `return r` silencieux dans decFold : ACCEPTÉ sans diagnostic (un défaut de knob ne passe
  // JAMAIS par le lowering déc) pendant que la même expr inline `plot` rejetait au lowering —
  // la variante adjacente du fix R11 (combineBinary ±×).
  const tiny = '0.' + '0'.repeat(19) + '1d';
  const K = [
    ['div overflow', `x = input(decimal.div(1d, ${tiny}, 38))\nplot 1`, /dépassement à la division/],
    ['div par zéro', 'x = input(decimal.div(1d, 0d, 2))\nplot 1', /division par zéro/],
    ['round overflow', `x = input(decimal.round(${'9'.repeat(21)}d, 20))\nplot 1`, /dépassement à l’arrondi/],
    ['toDecimal hors borne', 'x = input(toDecimal(1e30, 20))\nplot 1', /conversion .* impossible/],
  ];
  for (const [what, src, re] of K) {
    const rej = rejectOf(src);
    assert.match(rej, /^infer:ErrArg/, `${what} : ErrArg à l'INFER (le knob court-circuite le lowering)`);
    assert.match(rej, re, `${what} : message miroir decOverflow`);
  }
  // référentiel : le plot direct rejette la MÊME famille de message (désormais dès l'infer)
  assert.match(rejectOf(`plot toFloat(decimal.div(1d, ${tiny}, 38))`), /dépassement à la division/, 'plot direct : inchangé');
  // témoins VALIDES : zéro sur-rejet, les checks aval vivent toujours
  assert.match(rejectOf('x = input(decimal.div(9d, 2d, 0), 5..10)\nplot 1'), /hors de la plage/, 'div valide : le check de plage lit toujours decVal (4 hors 5..10)');
  assert.equal(valAt('plot toFloat(decimal.div(1d, 2d, 2))'), 0.5, 'div valide inline : 0.5');
  assert.equal(valAt('plot toFloat(decimal.round(1.25d, 1))'), 1.2, 'round valide : half-even → 1.2');
  assert.equal(valAt('plot toFloat(toDecimal(0.1, 2))'), 0.1, 'toDecimal valide : 0.10');
});

test('T7a R13-Z6 — scale ARG hors domaine en DÉFAUT DE KNOB : rejeté à l’INFER (miroir dag — le court-circuit scaleAt ne masque plus)', () => {
  // AVANT [MED] : scaleAt confond « non-const » et « const hors domaine » — le court-circuit
  // `sc === undefined → return r` précédait la routine, donc l'ovf() R12 ne tirait jamais :
  // input(decimal.div(1d, 2d, 39), 0..200) compilait SANS diagnostic (un défaut de knob ne
  // passe jamais par le lowering) quand le jumeau inline rejette. Dès que arg0 QUALIFIE, le
  // scale invalide s'émet à l'infer, message miroir exact du dag.
  const KO = [
    ['div 39', 'p = input(decimal.div(1d, 2d, 39), 0..200)\nplot close', /scale de decimal\.div/],
    ['div 2.5', 'p = input(decimal.div(1d, 2d, 2.5), 0..200)\nplot close', /scale de decimal\.div/],
    ['div na', 'p = input(decimal.div(1d, 2d, na), 0..200)\nplot close', /scale de decimal\.div/],
    ['div s=knob', 's = input(2)\np = input(decimal.div(1d, 2d, s), 0..200)\nplot close', /scale de decimal\.div/],
    ['round 39', 'p = input(decimal.round(1.5d, 39), 0..200)\nplot close', /scale de decimal\.round/],
    ['toDecimal 39', 'p = input(toDecimal(1.5, 39), 0..200)\nplot close', /scale de toDecimal/],
  ];
  for (const [what, src, re] of KO) {
    const rej = rejectOf(src);
    assert.match(rej, /^infer:ErrArg/, `${what} : ErrArg à l'INFER (le knob court-circuite le lowering)`);
    assert.match(rej, re, `${what} : message miroir dag`);
    assert.match(rej, /entier 0 ≤ s ≤ 38 CONST exigé/, `${what} : domaine énoncé`);
  }
  // témoins : les formes VALIDES passent, l'inline garde son verdict
  assert.deepEqual(compile('p = input(decimal.div(1d, 2d, 2), 0..1)\nplot close').errs, [], 'div s=2 knob : accepté');
  assert.equal(valAt('plot toFloat(decimal.div(1d, 2d, 2))'), 0.5, 'inline valide inchangé');
  assert.match(rejectOf('plot toFloat(decimal.div(1d, 2d, 39))'), /scale de decimal\.div/, 'inline 39 : rejeté (désormais dès l’infer)');
});

test('T7a R14-Z6 — le scale décimal n’est PAS une longueur : ParamSpec dscale (maxLen intact, message du bon domaine)', () => {
  // AVANT [LOW] : le scale de decimal.div/round/toDecimal était typé LN (litNat = spec de
  // LONGUEUR de kernel) — (a) il GONFLAIT maxLen du manifeste (scale 38 écrasait la vraie
  // longueur 5) ; (b) un scale < 0 recevait « longueur -1 hors bornes (0..N_max) » au lieu
  // du domaine 0..38. dscale = kind-check seul, domaine par decFold.badScale, zéro trackLen.
  const infOf = (s) => inferProgram(lowerProgram(s, parseFlux(s).tree));
  assert.equal(infOf('plot sma(close, 5) + toFloat(decimal.round(1.50d, 38))').maxLen, 5, 'maxLen = la VRAIE longueur (5), plus le scale (38)');
  assert.equal(infOf('plot toFloat(toDecimal(0.1, 20)) + sma(close, 7)').maxLen, 7, 'toDecimal : idem');
  for (const [what, src] of [
    ['round -1', 'plot toFloat(decimal.round(1.5d, -1))'],
    ['div 2.5', 'plot toFloat(decimal.div(1d, 2d, 2.5))'],
    ['toDecimal na', 'plot toFloat(toDecimal(1.5, na))'],
  ]) {
    const rej = rejectOf(src);
    assert.match(rej, /scale de/, `${what} : message du DOMAINE décimal`);
    assert.doesNotMatch(rej, /longueur|N_max/, `${what} : plus le message « longueur » menteur`);
  }
  // témoins : scale const-foldée (1+1) acceptée ; formes valides intactes ; knob-scale = badScale (R13)
  assert.equal(valAt('plot toFloat(decimal.div(1d, 2d, 1 + 1))'), 0.5, 'scale 1+1 : const-foldée AVANT scaleAt');
  assert.equal(valAt('plot toFloat(decimal.round(1.25d, 1))'), 1.2, 'round valide intact');
  assert.match(rejectOf('s = input(2)\np = input(decimal.div(1d, 2d, s), 0..200)\nplot close'), /scale de decimal\.div/, 'knob-scale : badScale R13 intact');
});

test('T7a R22-Z6 — axe precision de la ROUTINE ≡ numReprJoin : null = i128 = TOP (élargit), jamais une SÉLECTION', () => {
  // AVANT [LOW] : les 3 sites de propagation faisaient `a.precision ?? b.precision` — face à
  // null(i128)+fini, ils SÉLECTIONNAIENT le fini (rétrécissaient) là où le treillis KIND
  // (numReprJoin, kinds.ts) élargit vers null : une VALEUR que le KIND accepte (1000 sous
  // i128) était overflow-rejetée par la routine. Mirror-break repr↔valeur — inatteignable en
  // T7a (toute valeur du langage a precision:null), dette T7b où la routine est « imposée
  // aux deux côtés » (interp≡wasm) et où la divergence toucherait A11 en plein.
  const D = (u, s, p) => ({ unscaled: BigInt(u), scale: s, precision: p });
  const J = (pa, pb) => (pa === null || pb === null ? null : Math.max(pa, pb)); // ≡ numReprJoin
  // la LOI, en matrice : 4 ops × 5 paires — le résultat porte le JOIN, pas une sélection
  for (const [pa, pb] of [[null, null], [null, 3], [3, null], [3, 5], [5, 3]]) {
    const a = D(7, 0, pa), b = D(3, 0, pb), want = J(pa, pb);
    assert.equal(addDec(a, b)?.precision, want, `add precision(${pa},${pb})`);
    assert.equal(addDec(a, b, true)?.precision, want, `sub precision(${pa},${pb})`);
    assert.equal(mulDec(a, b)?.precision, want, `mul precision(${pa},${pb})`);
    assert.equal(divDec(a, b, 0)?.precision, want, `div precision(${pa},${pb})`);
  }
  // la VALEUR témoin : 999(i128) + 1(p3) = 1000 — le KIND l'accepte, la routine suit désormais
  assert.deepEqual(addDec(D(999, 0, null), D(1, 0, 3)), { unscaled: 1000n, scale: 0, precision: null }, 'null+p3 : 1000 ACCEPTÉ (élargi i128)');
  assert.deepEqual(mulDec(D(500, 0, null), D(500, 0, 3)), { unscaled: 250000n, scale: 0, precision: null }, 'mul null+p3 : 250000 ACCEPTÉ');
  assert.deepEqual(divDec(D(100000, 0, null), D(1, 0, 3), 0), { unscaled: 100000n, scale: 0, precision: null }, 'div null+p3 : 100000 ACCEPTÉ');
  // …et le contrat FINI-FINI reste DUR : 999(p3)+1(p3) = 1000 déborde le join p3 ⇒ rejet (A11)
  assert.equal(addDec(D(999, 0, 3), D(1, 0, 3)), null, 'p3+p3 : 1000 déborde la precision déclarée — rejeté');
  // div : le paramètre precision EXPLICITE prime sur le join (API inchangée)
  assert.equal(divDec(D(10, 0, null), D(3, 0, null), 2, 4)?.precision, 4, 'div : precision explicite prime');
});

test('T7a R23-Z6 — domaine de l’axe precision : hors-domaine ⇒ null au chokepoint guard (JAMAIS un throw) ; p ≤ 38 ⇒ borne < i128 ; divDec distingue null explicite du défaut', () => {
  const D = (u, s, p) => ({ unscaled: BigInt(u), scale: s, precision: p });
  // AVANT [MED] : une precision négative/fractionnaire/NaN traversait jusqu'à pow10 →
  // RangeError sur les 3 entrées à paramètre (fromF64/divDec/rescale) ET sur tout Dec forgé
  // la portant — la SEULE violation du « jamais un throw » de l'en-tête (le scale, lui, est
  // validé aux 4 sites depuis R9/R10). Le domaine est validé au chokepoint guard/boundOf :
  // TOUS les chemins (paramètres, champs forgés) rendent null au caller.
  for (const bad of [-1, 0.5, NaN, 39, 1e9]) {
    assert.equal(fromF64(1.5, 2, bad), null, `fromF64 p=${bad}`);
    assert.equal(divDec(D(10, 0, null), D(3, 0, null), 2, bad), null, `divDec p=${bad}`);
    assert.equal(rescale(D(150, 2, bad), 2), null, `rescale Dec forgé p=${bad}`);
    assert.equal(rescale(D(150, 2, 3), 2, bad), null, `rescale param p=${bad}`);
  }
  // p=38 légal (10^38−1 < i128) ; p=39 forgé ne fabrique plus une borne > i128 — l'ordre des
  // bornes VALEUR suit le treillis (tout p fini < null = TOP), « +0 » ne tue plus de valeur
  assert.notEqual(fromF64(1, 0, 38), null, 'p38 légal');
  assert.equal(rescale(D('170141183460469231731687303715884106728', 0, 39), 0), null, 'p39 forgé : mort à la construction');
  // AVANT [LOW] : `precision ?? join` rendait le null EXPLICITE (« je déclare i128 »)
  // indistinguable du défaut (asymétrique de rescale où null explicite marche)
  assert.equal(divDec(D(10, 0, 3), D(3, 0, 4), 2).precision, 4, 'divDec défaut : join');
  assert.equal(divDec(D(10, 0, 3), D(3, 0, 4), 2, null).precision, null, 'divDec null explicite : i128');
  assert.equal(divDec(D(10, 0, null), D(3, 0, null), 2, 4).precision, 4, 'divDec fini explicite : prime');
});

test('T7a R23-Z6 — annotations decimal(…) : domaine validé à l’infer (ErrTotal, miroir badScale) ; decimal(p, s) légal accepté et VISIBLE dans les messages', () => {
  // AVANT [LOW] : `decimal(99)` / `decimal(2.5)` fabriquaient un kind hors-domaine qui
  // circulait bout-en-bout SANS diagnostic (vec(E,N) est validé 10 lignes au-dessus, et la
  // borne « 0 ≤ s ≤ 38 » est appliquée par TOUS les autres sites — parseDec/mulDec/decFold/
  // dag) ; et la precision était INVISIBLE dans showKind (« lit·decimal(2) n'est pas
  // coercible vers decimal(2) » — deux types identiques à l'œil déclarés incompatibles).
  for (const ann of ['decimal(99)', 'decimal(-3)', 'decimal(2.5)', 'decimal(-3, 99)', 'decimal(1, 2, 3)']) {
    const r = rejectOf(`variant V { C(${ann}) | N }\nx = V.C(1.50d)\nplot match x { C(d) -> toFloat(d) , N -> 0 }`);
    assert.match(r, /decimal : scale \(et precision\) entiers 0 ≤ x ≤ 38/, `${ann} : ${r.slice(0, 80)}`);
  }
  // decimal(p, s) DANS le domaine : kind légal — le rejet de coercition (precision null du
  // littéral ≰ p3) devient LISIBLE, syntaxe d'annotation NUMERIC(p, s) round-trippée
  const r2 = rejectOf('variant V { C(decimal(3, 2)) | N }\nx = V.C(1.50d)\nplot match x { C(d) -> toFloat(d) , N -> 0 }');
  assert.match(r2, /lit·decimal\(2\).*decimal\(3, 2\)/, `precision visible : ${r2.slice(0, 100)}`);
});

test('T7a R24-pilote — CLÔTURE de bonne-formation : champs forgés (axe SCALE, miroir du R23-precision) ⇒ null/NaN, JAMAIS un throw ; fuzz seedé de chaînes d’ops', () => {
  const D = (u, s, p) => ({ unscaled: BigInt(u), scale: s, precision: p });
  const wellFormed = (d) => d === null || (Number.isInteger(d.scale) && d.scale >= 0 && d.scale <= 38
    && (d.precision === null || (Number.isInteger(d.precision) && d.precision >= 0 && d.precision <= 38)));
  const legal = D(150, 2, null);
  // AVANT : les champs d'un Dec forgé alimentaient pow10 AVANT guard — scale 0.5/NaN JETAIT
  // (RangeError) dans addDec/cmpDec/rescale/divDec ; un scale négatif ENTIER blanchissait
  // (addDec(s−5, s−3) émettait Dec{scale:−3}). okScale aux têtes + clôture dans guard.
  for (const bad of [-1, 0.5, NaN, 39, 1e15, Infinity, -Infinity]) {
    for (const [what, fn] of [
      ['addDec a.scale', () => addDec(D(1, bad, null), legal)],
      ['addDec b.scale', () => addDec(legal, D(1, bad, null))],
      ['subDec a.scale', () => addDec(D(1, bad, null), legal, true)],
      ['mulDec scale', () => mulDec(D(1, bad, null), legal)],
      ['divDec a.scale', () => divDec(D(1, bad, null), legal, 2)],
      ['divDec b.scale', () => divDec(legal, D(1, bad, null), 2)],
      ['rescale champ', () => rescale(D(1, bad, null), 2)],
    ]) {
      let r;
      assert.doesNotThrow(() => { r = fn(); }, `${what} × ${bad} : jamais un throw`);
      assert.equal(r, null, `${what} × ${bad} : rejet net`);
    }
    // precision forgée en CHAMP : jamais un throw, sortie TOUJOURS bien formée (le join peut
    // blanchir vers l'opérande sain — bénin : la valeur est correcte sous la borne PLUS LARGE)
    for (const fn of [() => addDec(D(1, 0, bad), D(1, 0, 3)), () => mulDec(D(1, 0, bad), legal)]) {
      let r;
      assert.doesNotThrow(() => { r = fn(); }, `precision ${bad}`);
      assert.ok(wellFormed(r), `precision ${bad} : sortie bien formée`);
    }
    assert.doesNotThrow(() => cmpDec(D(1, bad, null), legal), `cmpDec × ${bad}`);
    assert.ok(Number.isNaN(cmpDec(D(1, bad, null), legal)), `cmpDec forge : NaN (« pas de comparaison »)`);
  }
  assert.equal(addDec(D(1, -5, null), D(1, -3, null)), null, 'scales négatifs entiers : plus de Dec hors-domaine émis (le blanchiment exact)');
  assert.equal(mulDec(D(5, -2, null), D(5, 1, null)), null, 'mulDec : clôture par guard');
  // CLÔTURE en fuzz seedé : chaînes d'ops sur Decs LÉGAUX — tout résultat non-null bien formé
  let seed = 42;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const pool = [D(150, 2, null), D(999, 0, 3), D(-1, 1, null), D(0, 0, 0), D(123456, 4, 8)];
  for (let i = 0; i < 2000; i++) {
    const a = pool[Math.floor(rnd() * pool.length)], b = pool[Math.floor(rnd() * pool.length)];
    const op = Math.floor(rnd() * 5);
    const r = op === 0 ? addDec(a, b) : op === 1 ? addDec(a, b, true) : op === 2 ? mulDec(a, b)
      : op === 3 ? divDec(a, b, Math.floor(rnd() * 6)) : rescale(a, Math.floor(rnd() * 6));
    assert.ok(wellFormed(r), `clôture (i=${i}, op=${op})`);
    if (r !== null && pool.length < 64) pool.push(r);
  }
  // bornes LÉGALES : p0 (seul 0 vit) ; p < s self-consistant (budget de chiffres sur unscaled)
  assert.deepEqual(addDec(D(0, 0, 0), D(0, 0, 0)), { unscaled: 0n, scale: 0, precision: 0 }, 'p0 : 0+0 vit');
  assert.equal(addDec(D(1, 0, 0), D(0, 0, 0)), null, 'p0 : 1 déborde');
  assert.notEqual(addDec(D(99, 5, 2), D(0, 5, 2)), null, 'p<s : 0.00099 vit (self-consistant)');
  assert.equal(addDec(D(99, 5, 2), D(1, 5, 2)), null, 'p<s : 100 déborde p2');
});

test('T7a R24-pilote — parseDec HOSTILE : exposants géants/Infinity, digits massifs, formes limites — null net ou valeur exacte, jamais un throw ni de géant transitoire', () => {
  for (const [raw, want] of [
    ['1e99999999999d', null],
    ['1e-99999999999d', null],
    [`1e${'9'.repeat(400)}d`, null],
    [`1e-${'9'.repeat(400)}d`, null],
    ['1e39d', null],
    ['1e38d', '1' + '0'.repeat(38)],
    [`.${'0'.repeat(37)}5d`, '0.' + '0'.repeat(37) + '5'],
    [`.${'0'.repeat(38)}5d`, null],
    [`${'9'.repeat(10000)}d`, null],
    ['+.5d', '0.5'],
    ['-.5d', '-0.5'],
    ['.e3d', null],
    ['1.5e+2d', '150'],
  ]) {
    let r;
    assert.doesNotThrow(() => { r = parseDec(raw); }, raw.slice(0, 24));
    assert.equal(r === null ? null : toStringDec(r), want, raw.slice(0, 24));
  }
});

test('T7a R24-pilote — annotations aux BORNES légales : decimal(0)/decimal(38)/decimal(0, 0)/decimal(2, 5) acceptées (p<s self-consistant) — pinnées d’avance', () => {
  for (const ann of ['decimal(0)', 'decimal(38)', 'decimal(0, 0)', 'decimal(38, 38)', 'decimal(2, 5)', 'decimal(18, 0)']) {
    const { errs } = compile(`type X = ${ann}\nplot close`);
    assert.deepEqual(errs, [], `${ann} : annotation légale acceptée`);
  }
});

test('T7a R24-Z6 (agent) — 4 findings : gate mix ×, ± lit×dim scales ≠, decimal.div dim0 → dim0·decimal, gate d’arg decimal.* à l’INFER (3e variante knob)', () => {
  // F1 : la gate MIX f64↔décimal MANQUAIT sur × (le lit décimal se DISSOLVAIT dans κ :
  // infer silencieux puis unsup générique au lowering, quand + rejette net) — miroir du ± ;
  // et le fabricant de message ×/÷ apprend isReprMismatch (ErrRepr, plus ErrDim menteur)
  assert.match(rejectOf('plot toFloat(close * 1.50d)'), /infer:ErrRepr.*représentations incompatibles/, '× mix : ErrRepr à l’INFER (≡ +)');
  assert.match(rejectOf('plot toFloat(1.50d * close)'), /infer:ErrRepr/, '× mix commuté');
  assert.match(rejectOf('r = close / open\nplot toFloat(r * 1.5d)'), /infer:ErrRepr/, '× mix ratio (other non-dim)');
  // F2 : ± lit×dim à scales ≠ — le numReprEq EXACT sur-rejetait (« dimensions incompatibles »
  // avec DIM0=DIM0 : message MENTEUR) ce que dim×dim et lit×lit joignent par A11 (max)
  const V = 'variant V { C(decimal(2)) }\nx = match V.C(1.50d) { C(v) -> v }\n';
  assert.equal(valAt(V + 'plot toFloat(x + 2.0000d)'), 3.5, '± scales ≠ : accepté, valeur EXACTE');
  assert.equal(valAt(V + 'plot toFloat(2.0000d + x)'), 3.5, '± scales ≠ commuté');
  assert.equal(valAt(V + 'plot toFloat(x * 2.0000d)'), 3, '× dec↔dec scales ≠ : accepté (le kind porte la SOMME des scales, plus de mensonge)');
  // F3 : decimal.div(dim0, dim0) — le quotient s'annulait en RATIO nu (withRepr no-op sur
  // sans-dim) et le décimal se PERDAIT : `+ 0.5` passait l'infer puis mourait en unsup
  // « mélange » au lowering, quand le jumeau lit rejette net. Le quotient sans dimension est
  // désormais dim0·decimal(s) (≡ annotation) et le mix rejette à l'infer.
  assert.match(rejectOf(V + 'plot toFloat(decimal.div(x, x, 2) + 0.5)'), /infer:ErrRepr/, 'div(a,a) + 0.5 : ErrRepr infer (plus d’unsup tardif)');
  assert.equal(valAt(V + 'plot toFloat(decimal.div(x, x, 2))'), 1, 'div(a,a) : valeur exacte 1.00');
  // F4 : le gate d'arg « attend un décimal » ne vivait qu'au LOWERING — un DÉFAUT DE KNOB le
  // court-circuitait (3e variante de la famille R12/R13) : input(decimal.round(1.5, 2)) et
  // input(decimal.div(1d, 1.5, 2)) compilaient SANS AUCUN diagnostic. Gate au decFold,
  // message ≡ belt dag ; l'inline reçoit le même diagnostic PLUS TÔT (le belt reste).
  for (const src of ['x = input(decimal.round(1.5, 2))\nplot close', 'x = input(decimal.div(1d, 1.5, 2))\nplot close', 'plot toFloat(decimal.round(1.5, 2))']) {
    assert.match(rejectOf(src), /infer:ErrArg.*attend un décimal/, src.slice(0, 34));
  }
  // témoins : les formes légales INTACTES (round const, produit dim·dec, précision du join)
  assert.equal(valAt('plot toFloat(decimal.round(1.55d, 1))'), 1.6, 'round légal intact (half-even 1.55→1.6)');
  assert.equal(valAt(V + 'plot toFloat(x * x)'), 2.25, 'dim·dec × dim·dec intact');
});

test('T7a R24-Z6 (verdict final) — dim×dim décimal : gate MIX seule (scales ≠ joignent par A11 aux DEUX opérateurs) ; l’annulation P⁰ GARDE le repr', () => {
  // [MED] la variante adjacente DU JOUR MÊME : lit×dim fixé, dim×dim oublié (numReprEq
  // EXACT) — dim·dec(2) ± dim·dec(4) → « dimensions incompatibles » avec deux dims
  // IDENTIQUES affichées, pendant que routine/dag/lit×lit/lit×dim joignent par A11.
  const V = 'variant V { C(decimal(2)) | D(decimal(4)) | N }\n';
  const nest = (body) => V + `plot toFloat(match V.C(1.50d) { C(a) -> match V.D(1.5000d) { D(b) -> ${body}, _ -> 0.000000d }, _ -> 0.000000d })`;
  assert.equal(valAt(nest('a + b')), 3, 'dim·dec2 + dim·dec4 : join A11 (max), valeur EXACTE');
  assert.equal(valAt(nest('b - a')), 0, '− : 1.5000 − 1.50 = 0 exact');
  // variante × du F3 : P⁰ × P⁰ s'ANNULE — dimResult retombait en RATIO NU (repr décimal
  // PERDU, les bras du match mélangeaient ratio vs decimal) → dim0·decimal
  assert.equal(valAt(nest('a * b')), 2.25, 'dim·dec2 × dim·dec4 : annulation P⁰ → dim0·decimal (repr gardé), valeur exacte');
});

test('T7a R24-AUDIT — matrice d’étages : un décimal ne meurt JAMAIS tard (gates infer, knob-défauts compris) ; [0] identité préservée', () => {
  // AUDIT-BLOC de la jambe kinds×décimal (ordre owner) : 4 trous du MÊME motif — l'infer
  // laissait passer ce que le lowering (ou le RUNTIME !) rejetait, et un DÉFAUT DE KNOB ne
  // rencontre jamais le lowering. (1) délai [n≥1] : un nœud dec SURVIVAIT au lowering
  // (batch « op dec non interprété », wasm « dag forgé ») et input((1.50d)[1]) compilait
  // SANS diagnostic ; (2) nz/?? sur décimal : gate lowering-only — input(nz(1.50d, 2.50d))
  // muet (5e variante famille R12/R13) ; (3) dim·dec × sans-dim (ratio/osc) : dissolution
  // silencieuse (la jambe lit avait sa gate, la jambe dim non) ; (4) raccourci QUANTITY :
  // dec × quantity → QUANTITY (le décimal s'évaporait), aux 3 opérateurs. Toutes les gates
  // vivent à l'INFER désormais — les belts lowering restent en ceinture.
  const V = 'variant P2 { C2(decimal(2)) }\nx2 = match P2.C2(1.50d) { C2(v) -> v }\n';
  for (const [what, src, re] of [
    ['délai lit inline', 'plot toFloat((1.50d)[1])', /délai e\[1\] sur un décimal/],
    ['délai dim', V + 'plot toFloat(x2[1])', /délai e\[1\] sur un décimal/],
    ['délai en DÉFAUT DE KNOB', 'k = input((1.50d)[1])\nplot close', /délai e\[1\] sur un décimal/],
    ['?? lhs-dec', 'plot toFloat(1.50d ?? 2.50d)', /\?\? sur un décimal/],
    ['nz lhs-dec', 'plot toFloat(nz(1.50d, 2.50d))', /\?\? sur un décimal/],
    ['nz 1-arg dec', 'plot toFloat(nz(1.50d))', /\?\? sur un décimal/],
    ['nz en DÉFAUT DE KNOB', 'k = input(nz(1.50d, 2.50d))\nplot close', /\?\? sur un décimal/],
    ['nz défaut-dec = MIX (le join diagnostique, pin P1 intact)', 'plot nz(close, 1.50d)', /mélangent deux représentations/],
    ['dim·dec × ratio', V + 'plot toFloat(x2 * (close / open))', /représentations incompatibles/],
    ['dim·dec × osc', V + 'plot toFloat(x2 * rsi(close, 2))', /représentations incompatibles/],
    ['dec × quantity', V + 'plot toFloat(x2 * (high + low))', /représentations incompatibles/],
    ['quantity + dec', V + 'plot toFloat((high + low) + x2)', /représentations incompatibles/],
    // R25-Z6 (finding agent : la matrice « complète » OMETTAIT l'étage longueur-de-kernel).
    // Un lit·dec court-circuitait `k !== 'lit'` des cases litNat/count : les 18 builtins
    // acceptaient `sma(close, 3d)` (mort lowering « ni const ni input » — MENSONGE, 3d EST
    // une const) et le BIND MORT compilait 0-diagnostic ; topK idem ; cmpEq acceptait
    // `dir == 1.50d` par la porte de l'idiome `dir == 1` (mort lowering « mélange ») ;
    // le 2ᵉ param de math.round était un FANTÔME (le lowering n'a que round/1).
    ['longueur de kernel lit·dec', 'plot sma(close, 3d)', /longueur entière.*A11/],
    ['longueur de kernel dim·dec', V + 'plot sma(close, x2)', /longueur entière.*A11/],
    ['longueur en bind MORT (compilait 0-diag)', 'x = sma(close, 3d)\nplot close', /longueur entière.*A11/],
    ['longueur en KNOB (input(3d))', 'plot sma(close, input(3d))', /longueur entière.*A11/],
    ['compteur k de topK en bind MORT', 'w = window(close, 4)\ny = vec.topK(w, (x) -> x, 2.5d)\nplot close', /compteur entier.*A11/],
    ['cmpEq dir == lit·dec (la porte de l’idiome dir == 1)', 's = superTrend().dir == 1.50d\nplot s ? 1 : 0', /représentations incompatibles/],
    ['cmpEq dec == dir en bind MORT', 'y = 1.50d == superTrend().dir\nplot close', /représentations incompatibles/],
    ['math.round 2-arg (param fantôme retiré de la sig)', 'plot math.round(close, 3d)', /attend 1[^0-9]*argument/],
    // sœurs SAINES sondées (bind mort compris), gravées pour verrouiller l'étage : `cap`
    // meurt à l'infer faute de cv (« const-foldée exigée »), `dscale` par le CONST exigé
    // de decFold — pas de gate dédiée à ajouter, mais l'étage ne doit jamais reculer.
    ['capacité window lit·dec (sœur cap, déjà infer)', 'w = window(close, 3d)\nplot close', /capacité const-foldée exigée/],
    ['capacité vec.fill lit·dec (idem)', 'v = vec.fill(3d, 0)\nplot close', /capacité const-foldée exigée/],
    ['scale decimal.round lit·dec (sœur dscale, déjà infer)', 'y = decimal.round(1.234d, 2d)\nplot close', /entier 0 ≤ s ≤ 38 CONST exigé/],
    // R26-Z6 : l'indice ORDINAL de vec.setAt/update — la sœur vec-std du trou R25 (sigs
    // en {p:'any'}, belt lowering-only) : bind mort/knob compilaient ET TOURNAIENT.
    ['indice vec.setAt lit·dec', 'plot vec.setAt([10, 20], 1.50d, 99)[0]', /ordinal \(num\).*A11/],
    ['indice vec.setAt en bind MORT (tournait !)', 'y = vec.setAt([10, 20], 1.50d, 99)\nplot close', /ordinal \(num\).*A11/],
    ['indice vec.update en KNOB (tournait !)', 'k = input(vec.update([10, 20], 1.50d, (x) -> x)[0])\nplot close', /ordinal \(num\).*A11/],
    // R29-Z6 (méta-revue) : le mix lit·dec × lit-f64 par × n'avait aucun témoin PIPELINE de
    // zone (le + oui, pin R25 « legit ») — sous le mutant de la gate :705, le knob compilait.
    ['mix lit·dec × lit-f64 (jumeau MUL du + pinné)', 'plot toFloat(1.50d * 5)', /représentations incompatibles/],
    ['mix × en DÉFAUT DE KNOB', 'n = input(1.50d * 5, 0..1)\nplot close', /représentations incompatibles/],
    ['mix ÷ lit·dec / lit-f64 (pré-gate ÷ non-fermée AVANT divClass)', 'plot toFloat(1.50d / 5)', /NON-FERMÉE.*A11/],
  ]) {
    const r = rejectOf(src);
    assert.match(r, /^infer:/, `${what} : à l'INFER (jamais un unsup tardif) — ${r.slice(0, 70)}`);
    assert.match(r, re, `${what} : ${r.slice(0, 80)}`);
  }
  assert.equal(valAt('plot toFloat((1.50d)[0])'), 1.5, '[0] = identité : reste légal et exact');
});

test('T7a R25-Z6 — catégoriels op-aware : le conseil « conversion » n’est émis que si le jumeau f64 est LÉGAL ; jumeaux f64 inchangés ; remèdes témoins', () => {
  // Finding agent (LOW → généralisé) : `1.50d + true` disait [ErrRepr] « conversion
  // explicite (toDecimal/toFloat) » alors que `toFloat(1.50d) + true` échoue AUSSI (le
  // jumeau f64 `1.5 + true` est [ErrDim]) — conseil MENTEUR. Or `1.5 > true`, `dir == 1`
  // et `cond ? true : 1.5` sont LÉGAUX : là, toFloat répare vraiment. La règle générale :
  // isReprMismatch reçoit de l'APPELANT les catégories où le remède marche (± × % : aucune ;
  // cmpOrd : signal ; cmpEq et joins : signal + dir). Mes sondes ont élargi le finding :
  // `1.50d > dir` mentait aussi (f64 > dir est [ErrDim]) et `1.50d == dir` était ACCEPTÉ
  // à l'infer (mort lowering « mélange ») — cmpEq (kinds) refuse désormais le lit·DÉCIMAL
  // dans la porte de l'idiome `dir == 1`.
  const D = 's = superTrend().dir\n';
  // ── le conseil ne MENT plus : ± × sur signal/dir, cmpOrd sur dir → générique honnête
  for (const [what, src, re] of [
    ['dec + signal', 'plot 1.50d + true', /dimensions incompatibles/],
    ['signal + dec (swap)', 'plot true + 1.50d', /dimensions incompatibles/],
    ['dec × signal', 'plot 1.50d * true', /dimensionnellement indéfinie/],
    ['dec + dir', D + 'plot 1.50d + s', /dimensions incompatibles/],
    ['dec > dir', D + 'plot (1.50d > s) ? 1 : 0', /l’ordre n’existe que sur des scalaires/],
  ]) {
    const r = rejectOf(src);
    assert.match(r, /^infer:ErrDim/, `${what} : ErrDim honnête — ${r.slice(0, 70)}`);
    assert.doesNotMatch(r, /conversion/, `${what} : PAS de conseil conversion (menteur) — ${r.slice(0, 80)}`);
    assert.match(r, re, `${what} : ${r.slice(0, 80)}`);
  }
  // ── le conseil RESTE là où il est vrai (jumeau f64 légal) — cmpOrd×signal, cmpEq×signal/dir, joins
  for (const [what, src] of [
    ['dec > signal', 'plot (1.50d > true) ? 1 : 0'],
    ['dec == signal', 'plot (1.50d == true) ? 1 : 0'],
    ['dec == dir', D + 'plot (1.50d == s) ? 1 : 0'],
    ['dir == dec (swap)', D + 'plot (s == 1.50d) ? 1 : 0'],
    ['dec != dir', D + 'plot (1.50d != s) ? 1 : 0'],
    ['join if signal:dec', 'plot (close > open) ? true : 1.50d'],
    ['join if dir:dec', D + 'plot (close > open) ? s : 1.50d'],
  ]) {
    const r = rejectOf(src);
    assert.match(r, /^infer:ErrRepr/, `${what} : ErrRepr — ${r.slice(0, 70)}`);
    assert.match(r, /conversion/, `${what} : conseil conversion (VRAI ici) — ${r.slice(0, 80)}`);
  }
  // ── pins préservés : dec × f64 = le VRAI cas conversion, toutes familles
  assert.match(rejectOf('plot 1.50d + 1.5'), /^infer:ErrRepr.*conversion/, '± dec×f64 : conseil conservé');
  assert.match(rejectOf('plot (1.50d > 1.5) ? 1 : 0'), /^infer:ErrRepr.*conversion/, 'cmpOrd dec×f64 : conseil conservé');
  assert.match(rejectOf('plot (1.50d == 1.5) ? 1 : 0'), /^infer:ErrRepr.*conversion/, 'cmpEq dec×f64 : conseil conservé');
  // ── jumeaux f64 INCHANGÉS (le contrat du fix : aucun comportement f64 ne bouge)
  assert.match(rejectOf('plot 1.5 + true'), /^infer:ErrDim/, 'f64 + signal : ErrDim (inchangé)');
  assert.match(rejectOf(D + 'plot (1.5 > s) ? 1 : 0'), /^infer:ErrDim.*l’ordre n’existe/, 'f64 > dir : ErrDim (inchangé)');
  dagOf('plot (1.5 > true) ? 1 : 0'); // signal ordonnable avec un lit — LÉGAL, inchangé
  dagOf(D + 'plot (1.5 == s) ? 1 : 0'); // idiome dir == lit f64 — LÉGAL, inchangé
  dagOf('plot (close > open) ? true : 1.5'); // join lit ⊑ signal — LÉGAL, inchangé
  // ── remèdes TÉMOINS : ce que le conseil recommande MARCHE réellement
  dagOf('plot (toFloat(1.50d) > true) ? 1 : 0');
  dagOf(D + 'plot (toFloat(1.50d) == s) ? 1 : 0');
  assert.equal(valAt('plot sma(close, toFloat(3d))', 4), 100.75, 'longueur : toFloat(3d) — le remède conseillé par la gate litNat marche');
  assert.equal(valAt('plot math.round(close)'), 101, 'math.round/1 : seul survivant de la sig (le 2ᵉ param était fantôme)');
  assert.match(rejectOf('plot math.round(close, 3)'), /^infer:ErrArg.*attend 1[^0-9]*argument/, 'math.round 2-arg MACHINE : arité à l’infer (avant : accepté puis « round attend 1 arg(s) » au lowering)');
});

// ─────────────────────────────────────────────────────────────────────────────
// R26-Z6 — CLÔTURE PAR CONSTRUCTION (réponse au « pourquoi tant d'oublis ? ») :
// les gates décimales étaient posées par-CAS (opérateurs R24, param-cases R25, sigs
// vec-std R26) — chaque round trouvait la surface d'énumération suivante. CE test ferme
// la classe : il dérive TOUTES les positions d'argument des tables de sigs elles-mêmes
// (BUILTIN_PARAM_SPECS + NAMESPACE_PARAM_SPECS, source unique) et impose la LOI :
//   ∀ (fn, position) : un décimal substitué à la position doit
//     (a) mourir à l'INFER, OU
//     (b) se comporter EXACTEMENT comme son jumeau f64 (même étage — pas décimal-
//         spécifique : la légalité/le rejet vient d'ailleurs), OU
//     (c) appartenir à une liste FERMÉE nommée :
//         PLAN_BOUNDARY (frontière T7a : belt lowering dec-nommé quand ça se matérialise,
//         bind mort compile — doctrine R26) ou DEC_LEGAL_ONLY (le décimal est ATTENDU là,
//         le jumeau f64 est celui qui meurt : positions decimal.*).
// Une sig ajoutée/relâchée demain ENTRE dans le balayage sans geste manuel ; une cellule
// qui change de catégorie = ROUGE ici (les listes sont exhaustives ET exactes).
// DESIGN (R27) : la comparaison d'étage se fait en forme MORTE (`x = call`) — les VALEURS
// des chemins acceptants sont pinnées à part (test « indice ordinal … dec-légal » + I7).
// R40 : l'hypothèse R27 « WarnTop puis ErrPlot suffit » sur les cellules lambda est DÉFAITE
// (les launderers str/is_na/norm absorbaient le ⊤ vierge du join seed⊔corps en 0-diagnostic
// RUNNABLE) — le ⊤ vierge des sigs à lambda est désormais DIAGNOSTIQUÉ à l'infer (queue
// d'applySig, miroir joinBranches) : fold[2]/loop[2]/vec.fold[2] meurent à l'infer (loi a) ;
// map[1] reste famille-plan (vec-dec, pas un join — belt « exige const » au vif).
test('T7a R26-Z6 — CLÔTURE : un décimal à CHAQUE position d’argument (builtins + namespaces), loi infer|jumeau|liste-fermée', () => {
  const stageOf = (src) => {
    const t = parseFlux(src);
    if (t.errors.length) return 'parse';
    const prog = lowerProgram(src, t.tree);
    const inf = inferProgram(prog);
    if (inf.diagnostics.some((d) => d.severity === 'error')) return 'infer';
    return lowerToDag(prog, inf).dag === null ? 'lower' : 'accept';
  };
  const VALID = { alpha: 'close', litNat: '9', dscale: '2', cap: '4', count: '2', ordIdx: '1', any: 'close', 'kind:num': '2', 'kind:signal': '(close > 0)', 'kind:string': '"x"', 'kind:color': 'up', 'kind:level': '10' };
  const OVR = {
    'vec.map': ['[10, 20]'], 'vec.fold': ['[10, 20]', '0'], 'vec.where': ['[10, 20]'],
    'vec.sortBy': ['[10, 20]'], 'vec.topK': ['[10, 20]'], 'vec.mask': ['[10, 20]', '[1, 0]'],
    'vec.setAt': ['[10, 20]', '1', '99'], 'vec.update': ['[10, 20]', '1'], 'vec.findIndex': ['[10, 20]'],
    'vec.push': ['[10, 20]', '99'], // S1 : arg0 vec RÉEL ⇒ la cellule valeur [1] exerce le belt (miroir setAt[2])
    'vec.slice': ['[10, 20]', '0', '2'], // S1 : off/cap — un dec-lit y meurt à l'INFER (cv undefined), loi (a)
    'vec.zip': ['[10, 20]', '[1, 2]'], // S1 : deux vecs RÉELS ⇒ la lambda [2] exerce le belt (PLAN_BOUNDARY)
    'vec.scan': ['[10, 20]', '0'], // S1 : miroir vec.fold — la lambda dec meurt à l'INFER (join ErrRepr, loi a)
    'vec.fill': ['4', '0'], 'decimal.div': ['3.00d', '2.00d', '2'], 'decimal.round': ['1.234d', '2'],
    'fold': ['window(close, 4)', '0'], 'map': ['window(close, 4)'], 'loop': ['4', '0'],
    // A14 : fmt.meas exige une MESURE en position 0 (le rendu lit le tag) — le baseline `any`
    // du harnais (close) est refusé par le gate ; un décimal y meurt aussi (loi (a), closure OK)
    'fmt.meas': ['unit.m(5)'],
    'Deque.of': ['[10, 20]'], // S4.3 : arg0 vec RÉEL ; un dec SCALAIRE à [0] meurt « attend un vec » à l'infer (loi a)
    'Set.of': ['[10, 20]'], // S5.2 : idem — le vec-de-dec est belté au DAG (kill-vector suite deque)
    'Map.of': ['[{key: 1, val: 10}]'], // S5.3 : pairs RÉELLES ; le dec dans une paire est belté au DAG
    'Tree.node': ['1', 'Tree.node(2)'], // S3.1b : x + kid RÉEL ; x dec [0] = join ⊤ ErrDim infer (loi a — la feuille-dec pure est beltée aux tests tree), kid dec [1] = ErrArg infer
    'Tree.unfold': ['1.0', '(s) -> { value: s, kids: [s] }', '3'], // S3.1b : seed dec [0] = belt (BOUNDARY) ; lambda dec [1] = forme du pas ErrArg (loi a) ; cap dec [2] = loi a
    // S3.4 : ns tree — arg0 = un Tree RÉEL (un dec y meurt « attend un Tree » loi a)
    'tree.fold': ['Tree.node(1, Tree.node(2))', '(v, ks) -> v + nz(ks[0], 0.0)'], // le 2e bind est un VEC (kidResults) — la lambda auto (a+x) ne s'applique pas
    'tree.map': ['Tree.node(1, Tree.node(2))'],
    'tree.flatten': ['Tree.node(1, Tree.node(2))'],
    'tree.depth': ['Tree.node(1, Tree.node(2))'],
    'tree.scanUp': ['Tree.node(1, Tree.node(2))', '(v, ks) -> v + nz(ks[0], 0.0)'],
    'tree.scanDown': ['Tree.node(1, Tree.node(2))', '0.0'],
    'tree.scanDownBatch': ['Tree.node(1, Tree.node(2))', '0.0', '(a, v, ks) -> [a]'],
  };
  const keyOf = (p) => (p.p === 'kind' ? `kind:${p.kindTag}` : p.p);
  const lam = (p, dec) => (p.arity === 2 ? (dec ? '(a, x) -> toDecimal(x, 2)' : '(a, x) -> a + x') : (dec ? '(x) -> toDecimal(x, 2)' : '(x) -> x'));
  // substitutions par cellule quand la position attend une FORME (un vec) : le décimal
  // pertinent est le vec DÉCIMAL (le scalaire nu y est le jumeau du scalaire f64)
  const DEC_AT = { 'vec.mask[1]': ['[1.5d, 0.5d]', '[1.0, 0.5]'] };
  const argAt = (fn, j, p, mode) => (mode === 'valid' ? (OVR[fn]?.[j] ?? (p.p === 'lambda' ? lam(p, false) : VALID[keyOf(p)]))
    : DEC_AT[`${fn}[${j}]`]?.[mode === 'dec' ? 0 : 1]
      ?? (p.p === 'lambda' ? lam(p, mode === 'dec') : mode === 'dec' ? '1.50d' : '1.5'));
  // (c) — listes FERMÉES (exhaustives ET exactes : toute dérive = rouge)
  // NB : toDecimal[1] (scale dec sur un arg0 SÉRIE) n'y est PAS — le jumeau f64 non-entier
  // meurt au même étage lowering (famille toDecimal(série), résiduel) : loi (b) le couvre.
  const PLAN_BOUNDARY = new Set(['vec.setAt[2]', 'vec.mask[1]', 'vec.findIndex[1]', 'vec.update[2]', 'vec.push[1]', 'vec.zip[2]', 'Tree.unfold[0]']); // S1 : valeur poussée + lambda zip ; S3.1b : seed d'unfold (belt flatCells A11) — node[0] dec meurt à l'INFER (join ⊤ avec le kid, loi a) et la feuille-dec pure est beltée aux tests tree. c16-F-2 (2026-07-29) : where[1]/sortBy[1]/topK[1] PURGÉS — le bras décimal du notBundle est désormais MIRRORÉ à l'infer (sites du contrat c, loi a — FN-C3-21)
  const DEC_LEGAL_ONLY = new Set(['decimal.div[0]', 'decimal.div[1]', 'decimal.round[0]']);
  const misses = [], planSeen = new Set(), legalSeen = new Set();
  let cells = 0;
  for (const table of [BUILTIN_PARAM_SPECS, NAMESPACE_PARAM_SPECS]) {
    for (const [fn, params] of Object.entries(table)) {
      const required = params.filter((p) => !p.opt).length;
      const len = Math.max(required, Math.min(params.length, OVR[fn]?.length ?? required));
      const call = (decAt, mode) => `${fn}(${Array.from({ length: Math.max(required, decAt + 1, len) }, (_, j) =>
        argAt(fn, j, params[j], j === decAt ? mode : 'valid')).join(', ')})`;
      const sane = stageOf(`x = ${call(-1, 'valid')}\nplot close`);
      assert.notEqual(sane, 'parse', `appel valide imparsable : ${fn}`);
      assert.notEqual(sane, 'infer', `appel valide rejeté à l'infer (harnais) : ${fn}`);
      for (let i = 0; i < params.length; i++) {
        cells++;
        const cell = `${fn}[${i}]`;
        const dec = stageOf(`x = ${call(i, 'dec')}\nplot close`);
        if (dec === 'infer') { // (a) — y compris bind MORT par construction
          if (PLAN_BOUNDARY.has(cell) || DEC_LEGAL_ONLY.has(cell)) misses.push(`${cell} : listé (c) mais meurt à l'infer — liste à purger`);
          continue;
        }
        if (DEC_LEGAL_ONLY.has(cell)) { legalSeen.add(cell); continue; } // (c2) dec attendu — accept
        if (PLAN_BOUNDARY.has(cell)) { // (c1) frontière T7a : le VIF meurt au belt dec-nommé
          planSeen.add(cell);
          let named = null; // 1re forme vive qui MATÉRIALISE (dag null) — le belt doit nommer le décimal
          for (const form of [`plot toFloat((${call(i, 'dec')})[0])`, `plot toFloat(${call(i, 'dec')})`, `plot (${call(i, 'dec')})`, `plot (${call(i, 'dec')}).count()`]) { // S3.1b : 4e gabarit — un retour CONTAINER n'a pas de forme plot-able directe (count = la lecture universelle §4)
            const t = parseFlux(form);
            if (t.errors.length) continue;
            const prog = lowerProgram(form, t.tree);
            const inf = inferProgram(prog);
            if (inf.diagnostics.some((d) => d.severity === 'error')) continue;
            const res = lowerToDag(prog, inf);
            if (res.dag === null) { named = [...(res.unsupported?.map((u) => u.what) ?? []), ...(res.diagnostics?.map((d) => d.message) ?? [])].join('|'); break; }
          }
          if (named === null || !/décimal|decimal/.test(named)) misses.push(`${cell} : frontière-de-plan sans belt dec-nommé au vif (${(named ?? 'aucune forme vive').slice(0, 60)})`);
          continue;
        }
        const twin = stageOf(`x = ${call(i, 'twin')}\nplot close`);
        if (dec !== twin) misses.push(`${cell} : dec=${dec} ≠ jumeau f64=${twin} (hors listes) — trou décimal-spécifique`);
      }
    }
  }
  assert.deepEqual(misses, [], `cellules hors-loi :\n  ${misses.join('\n  ')}`);
  assert.deepEqual([...PLAN_BOUNDARY].filter((c) => !planSeen.has(c)), [], 'PLAN_BOUNDARY : entrées mortes (jamais vues) — purger');
  assert.deepEqual([...DEC_LEGAL_ONLY].filter((c) => !legalSeen.has(c)), [], 'DEC_LEGAL_ONLY : entrées mortes — purger');
  assert.ok(cells > 300, `couverture attendue (vu ${cells} cellules)`);
});

test('T7a R26-Z6 — indice ordinal vec.setAt/update : gate infer ; famille frontière-de-plan pinnée deux-tiers ; dec-légal vec-std = valeurs EXACTES', () => {
  // Finding agent R26 (MED) : l'indice décimal de setAt/update ne vivait qu'au belt
  // notBundle du lowering ⇒ bind mort ET défaut de knob compilaient 0-diagnostic et
  // TOURNAIENT — la sœur READ v[i] rejette « ordinal (num) » à l'infer depuis toujours.
  for (const [what, src] of [
    ['setAt idx vif', 'plot vec.setAt([10, 20], 1.50d, 99)[0]'],
    ['setAt idx MORT', 'y = vec.setAt([10, 20], 1.50d, 99)\nplot close'],
    ['setAt idx KNOB', 'k = input(vec.setAt([10, 20], 1.50d, 99)[0])\nplot close'],
    ['update idx MORT', 'y = vec.update([10, 20], 1.50d, (x) -> x)\nplot close'],
    ['update idx KNOB', 'k = input(vec.update([10, 20], 1.50d, (x) -> x)[0])\nplot close'],
  ]) assert.match(rejectOf(src), /^infer:ErrArg.*ordinal \(num\).*A11/, `${what} : à l'infer, message ordinal+A11`);
  // deux-tiers : la famille valeur/masque/clé/prédicat = frontière T7a (belt dec-nommé au
  // VIF — vec dec littéral LÉGAL, map/fold dec LÉGAUX : c'est une limite d'OPS, pas un type)
  assert.match(rejectOf('plot vec.setAt([10, 20], 1, 1.50d)[1]'), /^lower:.*valeur insérée décimal/, 'setAt val : belt vif (frontière)');
  assert.match(rejectOf('plot vec.mask([10, 20], [1.5d, 0.5d])[0]'), /^lower:.*masque décimal/, 'mask : belt vif');
  dagOf('y = vec.setAt([10, 20], 1, 1.50d)\nplot close'); // bind mort de frontière compile (doctrine R26)
  // témoins légaux : l'indice machine tourne ; les ops dec SUPPORTÉES rendent l'EXACT
  assert.equal(valAt('plot vec.setAt([10, 20], 1, 99)[1]'), 99, 'setAt machine : vivant');
  assert.equal(valAt('plot toFloat(vec.map([10, 20], (x) -> toDecimal(x, 2))[0])'), 10, 'map λ→dec : légal, exact');
  assert.equal(valAt('plot toFloat(vec.fill(4, 1.50d)[2])'), 1.5, 'fill dec : légal, exact');
  assert.equal(valAt('plot toFloat(vec.fold([10, 20], 0.00d, (a, x) -> a + toDecimal(x, 2)))'), 30, 'fold λ dec : légal, exact');
  assert.equal(valAt('plot toFloat(loop(3, 0.00d, (a) -> a + 0.50d))'), 1.5, 'loop dec const-unrolled : légal, exact');
  // le knob d'une VALEUR dec légale reste le résiduel input-dec : vif = unsup P2+, mort = compile
  assert.match(rejectOf('plot input(vec.fill(4, 1.50d)[0])'), /^lower:.*input non-numérique/, 'knob dec vif : résiduel P2+ (l’input se matérialise)');
});

test('T7a R30-Z6 — canal [ErrRepr] sur la jambe DIM×DIM même-dimension : le message nomme le REPR, jamais la dimension (identique)', () => {
  // Finding R30 (méta-revue, classe R29) : le 2ᵉ disjoint d'isReprMismatch (dim×dim
  // même-dim) n'avait AUCUN témoin de zone — son mutant `false` survivait 55/55 alors
  // qu'il fait régresser `toDecimal(close,2) + close` vers « dimensions incompatibles »,
  // un MENSONGE (les deux sont price ; la cause est le repr) — la classe R11-Z2/R24
  // « nommer le VRAI motif ». Les gates kinds (rejet) étaient pinnées ; le RAFFINEMENT
  // de code/message de l'infer ne l'était pas sur cette jambe.
  for (const [what, src] of [
    ['± dim·dec + dim·f64 même dim', 'plot toFloat(toDecimal(close, 2) + close)'],
    ['× dim·dec × dim·f64 même dim', 'plot toFloat(toDecimal(close, 2) * close)'],
    ['cmpOrd dim·dec < dim·f64 même dim', 'plot (toDecimal(close, 2) < close) ? 1 : 0'],
    ['cmpEq dim·dec == dim·f64 même dim', 'plot (toDecimal(close, 2) == close) ? 1 : 0'],
    ['cross_up (famille cmpOrd)', 'plot (toDecimal(close, 2) cross_up close) ? 1 : 0'],
  ]) {
    const r = rejectOf(src);
    assert.match(r, /^infer:ErrRepr/, `${what} : le canal ErrRepr — ${r.slice(0, 70)}`);
    assert.match(r, /représentations incompatibles/, `${what} : le repr est nommé`);
    assert.doesNotMatch(r, /dimensions incompatibles|dimensionnellement/, `${what} : la dimension (IDENTIQUE) n'est jamais imputée — ${r.slice(0, 80)}`);
  }
});

test('T7a R32-Z6 — le na-shortcut arithmétique ne porte JAMAIS la valeur : dec×na gaté à l’infer ; le fantôme cv/decVal est mort ; knob-de-knob préservé', () => {
  // Finding R32 (LOW agent) : `{...b}` du na-shortcut (na+x kinds as x, A8) recopiait
  // cv/cvMax/dec/decVal À TRAVERS na — le check de plage d'input jugeait un FANTÔME
  // (« défaut d'input 5 hors de la plage 10..200 » sur un défaut RÉELLEMENT na) et
  // `1.5d + na` mourait au lowering pendant que sa sœur `1.5d + 2.0` meurt à l'infer.
  // Fix : le kind traverse, la valeur jamais (strip + maybeNa) ; le survivant DÉCIMAL est
  // gaté (un décimal n'est JAMAIS na — famille nz/??/délai R24) ; le défaut d'input lit
  // na-provenant SANS valeur est rejeté honnêtement (maybeNa distingue le knob-de-knob).
  for (const [what, src] of [
    ['dec + na vif', 'plot toFloat(1.5d + na)'],
    ['dec + na MORT (compilait et tournait)', 'y = 1.5d + na\nplot close'],
    ['na + dec (swap)', 'plot toFloat(na + 1.5d)'],
    ['dec − na', 'plot toFloat(1.5d - na)'],
    ['dec × na', 'plot toFloat(1.5d * na)'],
    ['dec + na en DÉFAUT DE KNOB (jugeait le fantôme 1.5)', 'k = input(1.5d + na, 3..200)\nplot close'],
  ]) assert.match(rejectOf(src), /^infer:ErrArg.*jamais na.*A11/, `${what} : gate infer (scalaire par-run)`);
  // le fantôme f64 est MORT : plus de « défaut 5 hors de la plage » sur une valeur na —
  // le défaut na-arithmétique rejoint la famille « défaut CALCULÉ = P2+ » (≡ input(math.abs(-5)) :
  // vif = unsup lowering « input non-numérique », bind mort compile — doctrine R26)
  for (const [what, src] of [
    ['défaut na+5 VIF (disait « 5 hors de la plage »)', 'plot input(na + 5.0, 10..200)'],
    ['référentiel : via bind, VIF', 'x = na + 5.0\nplot input(x, 10..200)'],
  ]) {
    const r = rejectOf(src);
    assert.match(r, /^lower:.*input non-numérique/, `${what} : famille P2+ — ${r.slice(0, 80)}`);
    assert.doesNotMatch(r, /hors de la plage/, `${what} : le FANTÔME n'est plus jugé`);
  }
  dagOf('k = input(na + 5.0, 10..200)\nplot close'); // bind mort de défaut-calculé compile (doctrine P2+)
  // knob-de-knob = lit sans cv sans provenance na — reste LÉGAL
  dagOf('k = input(5, 3..200)\nm = input(k, 3..200)\nplot close');
  // étages AMÉLIORÉS par le strip : les positions const voient « pas de const » à l'INFER
  assert.match(rejectOf('plot vec.fill(na + 4, 0)[0]'), /^infer:ErrTotal.*const-foldée exigée/, 'cap na+4 : infer (avant : NaN au lowering)');
  assert.match(rejectOf('plot toDecimal(1.5, na + 2)'), /^infer:ErrArg.*CONST exigé/, 'dscale na+2 : infer');
  // jumeau-général préservé : na NU et na+5 en longueur = même famille lowering (NaN honnête)
  assert.match(rejectOf('plot sma(close, na + 5)'), /^lower:/, 'litNat na+5 : lowering (≡ sma(close, na) nu)');
  assert.match(rejectOf('plot sma(close, na)'), /^lower:/, 'litNat na nu : même étage');
  // témoins runtime : le na-shortcut reste na-PRÉSERVANT côté valeur
  assert.equal(valAt('plot nz(na + 5.0, 9)'), 9, 'nz(na+5, 9) = 9 — la valeur runtime EST na, jamais 5');
  assert.equal(valAt('plot nz(na + na, 7)'), 7, 'na+na = na');
  assert.ok(Number.isNaN(valAt('plot na + close')), 'na + série = na (kind price, valeur na)');
});

test('T7a R33-Z6 — joinBranches (mode both) ne porte plus la VALEUR à travers na : délai et bornes d’input join-na ≡ leurs frères (infer) ; nz/?? (rhs) reste valeur-correct', () => {
  // Finding R33 (LOW, la SŒUR du R32) : `{...survivant, maybeNa}` du join `?:`/if recopiait
  // cv/cvMax/dec/decVal à travers na — le cv FANTÔME défaisait les gates de TYPE à l'infer :
  // `close[c ? 1 : na]` compilait PROPRE en bind mort (et rétrogradait au belt en vif)
  // pendant que c?1:2 / na+1 / na nu meurent TOUS ErrTotal. Un join na-free ne portant
  // JAMAIS de cv, le strip rend join-na ≡ join-na-free (zéro sur-rejet possible).
  const C = '(close > open)';
  for (const [what, src, re] of [
    ['délai join-na MORT (compilait et tournait)', `y = close[${C} ? 1 : na]\nplot close`, /délai e\[n\] exige un n constant/],
    ['délai join-na VIF (rétrogradait au belt)', `plot close[${C} ? 1 : na]`, /délai e\[n\] exige un n constant/],
    ['délai if-else-na', `y = close[if ${C} then 1 else na]\nplot close`, /délai e\[n\] exige un n constant/],
    ['frère na-free (référentiel)', `y = close[${C} ? 1 : 2]\nplot close`, /délai e\[n\] exige un n constant/],
    ['borne BASSE join-na (compilait)', `k = input(15, (${C} ? 10 : na)..200)\nplot close`, /borne d.input invalide.*constant/],
    ['borne HAUTE join-na (compilait)', `k = input(5, 3..(${C} ? 200 : na))\nplot close`, /borne HAUTE.*constant/],
  ]) {
    const r = rejectOf(src);
    assert.match(r, /^infer:Err(Total|Arg)/, `${what} : à l'infer — ${r.slice(0, 70)}`);
    assert.match(r, re, `${what} : message du frère — ${r.slice(0, 85)}`);
  }
  // le mode rhs (nz/??) est VALEUR-CORRECT — le strip ne le touche pas
  assert.equal(valAt('plot nz(na, 5)'), 5, 'nz(na, 5) = 5 (le défaut remédie — cv VRAI)');
  assert.equal(valAt('plot nz(5, na)'), 5, 'nz(5, na) = 5');
  // résiduels inchangés (témoins de non-régression du strip)
  assert.match(rejectOf('plot toFloat(nz(na, 1.50d))'), /^lower:.*\?\? sur un décimal/, 'nz(na, dec) : belt inchangé');
  assert.match(rejectOf(`plot toFloat(${C} ? 1.5d : na)`), /^lower:.*condition RUNTIME/, 'dec sous join-na : résiduel « condition RUNTIME » inchangé');
});

test('T7a R34-Z6 — le na-shortcut exige un survivant NUMÉRIQUE et sv ne traverse plus na (arith NI join) : le blanchiment A9/T9 est mort', () => {
  // Finding R34 (la 3ᵉ sœur, LOW→générale) : le shortcut arithmétique tirait AVANT toute
  // gate de type — `na + "BTC"` typait STRING et TOURNAIT (jumeau `1 + "BTC"` = ErrDim), et
  // `sv` (string-const T9) n'était strippé nulle part : `series(na + "BTC")` résolvait un
  // tag d'actif CONCRET (A9 subverti — prouvé par le cross-actif fantôme vs ETH). Mes
  // sondes ont trouvé la 4ᵉ : le strip R33 du join avait le MÊME oubli — `series((c) ?
  // "BTC" : na)` compilait pendant que le jumeau `series(c ? "BTC" : "ETH")` meurt « clé
  // dynamique ». Référentiel : na op X ≡ <nombre> op X ; join-na ≡ join-na-free.
  for (const [what, src] of [
    ['na + string MORT (typait string, tournait)', 'y = na + "BTC-USD"\nplot close'],
    ['series(na + "BTC") VIF (blanchissait le tag)', 'plot series(na + "BTC-USD").close'],
    ['laundering cross-actif (résolvait BTC vs ETH)', 'plot series(na + "BTC-USD").close - series("ETH-USD").close'],
    ['na + color', 'y = na + up\nplot close'],
    ['na + signal', 'y = na + true\nplot close'],
    ['na % string', 'y = na % "x"\nplot close'],
  ]) {
    const r = rejectOf(src);
    assert.match(r, /^infer:ErrDim.*opérande non-numérique/, `${what} : gate survivant-numérique — ${r.slice(0, 75)}`);
  }
  // jumeaux référentiels (inchangés — le contrat)
  assert.match(rejectOf('y = 1 + "BTC-USD"\nplot close'), /^infer:ErrDim.*dimensions incompatibles/, 'jumeau 1 + string : ErrDim');
  assert.match(rejectOf('y = 1 + true\nplot close'), /^infer:ErrDim/, 'jumeau 1 + signal : ErrDim');
  // S2 [ColLift] (flux-compute §2.4) : un survivant VEC n'est plus « non-numérique » — le na
  // se BROADCASTE élément-par-élément, comme son jumeau `1 + [1, 2]` (référentiel « na op X ≡
  // <nombre> op X » PRÉSERVÉ : les deux jumeaux liftent). sv toujours strippé par le lift
  // (aucun laundering possible) ; les éléments valent na — sémantique en table-lift.test §4.
  dagOf('y = na + [1, 2]\nplot y[0]');
  dagOf('y = 1 + [1, 2]\nplot y[0]');
  // sv à travers le JOIN : les deux jumeaux meurent pareil désormais (« clé dynamique »)
  assert.match(rejectOf('plot series((close > open) ? "BTC-USD" : na).close'), /^lower:.*clé dynamique/, 'series(join-na string) : sv strippé — clé dynamique comme le jumeau');
  assert.match(rejectOf('plot series((close > open) ? "BTC-USD" : "ETH-USD").close'), /^lower:.*clé dynamique/, 'jumeau na-free : idem');
  // nz(const-string) : la valeur est VRAIMENT la const (jamais na) — sv légitime, préservé
  dagOf('plot series(nz("BTC-USD")).close');
  // survivants NUMÉRIQUES : le shortcut reste na-préservant (kind traverse, valeur na)
  assert.ok(Number.isNaN(valAt('plot na + close')), 'na + série : NaN');
  assert.ok(Number.isNaN(valAt('plot na * volume')), 'na × volume : NaN');
  assert.equal(valAt('plot nz(na + na, 7)'), 7, 'na+na (survivant bot ⊑ quantity) : passe le shortcut, nz remédie');
});

test('T7a R35-Z6 — la gate survivant-numérique est FIDÈLE (isScalar, plus le proxy leq-quantity) : period vit comme son jumeau ; le guard n’est plus à sens unique', () => {
  // Finding R35 (MED — régression fraîche R34) : `leq(period, QUANTITY) === false` (l'arête
  // d'effacement quantity est réservée aux dims MACHINE) faisait SUR-rejeter `na + time.days(2)`
  // avec un message FAUX (« non-numérique » sur un kind numérique) pendant que le jumeau
  // `1 + time.days(2)` est légal ET que la sœur duration (machine) mirroitait. Prédicat
  // fidèle : !isScalar (+ exclusion signal/dir ≡ addClass ; bot passe). Et le guard R34
  // n'avait QUE la direction meurt — on grave la direction VIT (les deux jumeaux, chaque
  // famille de survivant numérique).
  for (const [what, src] of [
    ['na + period ≡ jumeau', 'y = na + time.days(2)\nplot close'],
    ['jumeau 1 + period', 'y = 1 + time.days(2)\nplot close'],
    ['na × period', 'y = na * time.months(3)\nplot close'],
    ['na + duration (machine, mirroitait déjà)', 'y = na + 2s\nplot close'],
    ['na + osc', 'y = na + rsi(close, 5)\nplot close'],
    ['na + quantity', 'y = na + (high + low)\nplot close'],
    ['join (c) ? period : na (sœur R33)', 'y = (close > open) ? time.days(2) : na\nplot close'],
  ]) dagOf(src);
  // la direction MEURT tient toujours (non-régression de la gate R34, échantillon)
  assert.match(rejectOf('y = na + "x"\nplot close'), /^infer:ErrDim.*non-numérique/, 'string : gaté');
  assert.match(rejectOf('y = na + true\nplot close'), /^infer:ErrDim.*non-numérique/, 'signal : gaté');
});

test('T7a R37-Z6 — la borne i128 NÉGATIVE de guard a ses témoins (routine + langage) ; la ceinture precision-forge à unscaled=0 aussi', () => {
  // Finding R37 (LOW test-gap, classe R29) : la borne POSITIVE était pinnée (2^100² → null)
  // mais son jumeau NÉGATIF (`d.unscaled < -b`) n'avait AUCUN témoin corpus-wide — le mutant
  // qui droppe la clause survivait 60/60 alors qu'il PLOTTAIT −1e76 en silence (wrong-accept).
  // La variante adjacente côté tests, axe du SIGNE cette fois.
  const G = '9'.repeat(20);  // 1e20 : le carré (1e40) déborde i128 (~1.7e38)
  const B = '9'.repeat(38);  // ~1e38 en domaine ; la somme ×2 déborde
  assert.equal(mulDec(negDec(parseDec(`${G}d`)), parseDec(`${G}d`)), null, 'routine : produit NÉGATIF débordant → null');
  assert.equal(addDec(negDec(parseDec(`${B}d`)), negDec(parseDec(`${B}d`))), null, 'routine : somme NÉGATIVE débordante → null');
  assert.match(rejectOf(`plot toFloat(-${G}d * ${G}d)`), /^infer:ErrArg.*dépassement de la borne au produit/, 'langage : −g × g meurt à l’infer, message historique');
  assert.match(rejectOf(`plot toFloat(-${B}d + -${B}d)`), /^infer:ErrArg.*dépassement de la borne à l’addition/, 'langage : −b + −b idem');
  // témoins légaux : les mêmes magnitudes EN domaine vivent (le pin ne sur-rejette pas)
  assert.equal(valAt(`plot toFloat(-${B}d + ${B}d)`), 0, '−b + b = 0 : en domaine, exact');
  // ceinture precision-forge à unscaled=0 (le seul point où `b === null → null` diffère
  // d'un passage : unscaled≠0 est rejeté par la borne, 0 ne l'est que par la ceinture)
  assert.equal(rescale({ unscaled: 0n, scale: 0, precision: 99 }, 2), null, 'forge precision hors-domaine à 0 : rejet propre par la ceinture');
});

test('T7a R38-Z6 — le na-shortcut COMPARAISON/LOGIQUE gate le survivant décimal (6ᵉ sœur, axe non-arithmétique du R32)', () => {
  // Finding R38 (LOW) : le shortcut cmp/logic rendait SIGNAL sans regarder le survivant —
  // `na == 1.50d` court-circuitait les gates cmpEq/cmpOrd/and-or et mourait au belt
  // lowering (bind mort COMPILAIT) pendant que le jumeau `1 == 1.50d` meurt à l'infer.
  for (const [what, src] of [
    ['na == dec VIF', 'plot (na == 1.50d) ? 1 : 0'],
    ['na == dec MORT (compilait)', 'y = na == 1.50d\nplot close'],
    ['dec == na (swap)', 'y = 1.50d == na\nplot close'],
    ['na < dec (cmpOrd)', 'y = na < 1.50d\nplot close'],
    ['na cross_up dec', 'y = na cross_up 1.50d\nplot close'],
    ['na and dec (logique)', 'y = na and 1.50d\nplot close'],
    ['na != dec', 'y = na != 1.50d\nplot close'],
  ]) assert.match(rejectOf(src), /^infer:ErrArg.*jamais na.*A11/, `${what} : gate infer — scalaire par-run`);
  // jumeaux inchangés (le contrat référentiel)
  assert.match(rejectOf('y = 1 == 1.50d\nplot close'), /^infer:ErrRepr/, 'jumeau 1 == dec : ErrRepr');
  assert.match(rejectOf('y = 1.50d and true\nplot close'), /^infer:ErrArg.*attend des signals/, 'jumeau dec and true : ErrArg signals');
  // survivants NON-dec : le shortcut reste légal (SIGNAL)
  dagOf('y = na == close\nplot close');
  dagOf('y = na == 5\nplot close');
  dagOf('y = na and true\nplot close');
});

test('T7a R39-Z6 — decFold : l’opérande na de decimal.div/round est gaté à l’infer (⊥ ≠ ⊤ : na n’est JAMAIS déjà-diagnostiqué) ; le blanchiment str() est mort', () => {
  // Finding R39 (LOW, la 7ᵉ sœur) : l'anti-cascade R24 « ⊤/⊥ passent en opaque » était
  // trop large d'une MOITIÉ — `str(decimal.div(1.50d, na, 2))` compilait 0-diagnostic ET
  // TOURNAIT (divClass(dec, bot) → ⊤ silencieux ; str absorbe le ⊤ en STRING et contourne
  // le filet WarnTop) pendant que les jumeaux (dec+na R32, div(dec, close) f64, scale-na
  // badScale) meurent tous à l'infer.
  for (const [what, src] of [
    ['str(div(dec, na)) — le repro 0-diag', 'x = str(decimal.div(1.50d, na, 2))\nplot close'],
    ['str(div(na, dec)) — numérateur', 'x = str(decimal.div(na, 1.50d, 2))\nplot close'],
    ['div(dec, na) bind mort nu', 'y = decimal.div(1.50d, na, 2)\nplot close'],
    ['round(na, 2)', 'y = decimal.round(na, 2)\nplot close'],
    ['round(na) en KNOB', 'k = input(decimal.round(na, 2))\nplot close'],
  ]) assert.match(rejectOf(src), /^infer:ErrArg.*opérande na.*jamais na.*A11/, `${what} : gate infer — ${rejectOf(src).slice(0, 70)}`);
  // jumeaux inchangés
  assert.match(rejectOf('y = decimal.div(1.50d, close, 2)\nplot close'), /^infer:ErrArg.*attend un décimal/, 'jumeau f64 : « attend un décimal »');
  assert.match(rejectOf('y = decimal.round(1.50d, na)\nplot close'), /^infer:ErrArg.*CONST exigé/, 'jumeau scale-na : badScale');
  // ⊤ reste OPAQUE (anti-cascade : une SEULE erreur, la racine — jamais une 2ᵉ du decFold)
  const r = rejectOf('y = decimal.round(1.50d + close, 2)\nplot close');
  assert.match(r, /^infer:ErrRepr/, '⊤ amont : la racine seule');
  assert.doesNotMatch(r, /opérande na/, '⊤ opaque : pas de faux na');
  // légaux inchangés
  assert.equal(valAt('plot toFloat(decimal.div(3.00d, 2.00d, 2))'), 1.5, 'div fold : exact');
  assert.equal(valAt('plot toFloat(decimal.round(1.234d, 2))'), 1.23, 'round fold : exact');
});

test('T7a R40-Z6 — le ⊤ VIERGE du join seed⊔corps (fold/loop/vec.fold) est diagnostiqué à l’infer : les launderers ne blanchissent plus rien', () => {
  // Finding R40 (LOW, généralisation du R39) : les réducteurs HO retournaient join(seed,
  // corps) BRUT — un ⊤ jamais diagnostiqué que str/is_na/norm ({p:'any'} → kind fixe)
  // blanchissaient en 0-diagnostic RUNNABLE, contournant WarnTop (top-level binds only).
  // Les sœurs scan/stateful (joinBranches) diagnostiquaient depuis toujours — l'asymétrie
  // interne était la preuve. Le check vit à la queue d'applySig, scopé aux sigs À LAMBDA
  // (decimal.div/round gardent leurs gates decFold précises), paire MIX nommée d'abord.
  const W4 = 'w = window(close, 4)\n';
  for (const [what, src] of [
    ['canon str(fold f64×dec) — compilait ET tournait', 'x = str(fold(window(close, 4), 0, (a, y) -> toDecimal(y, 2)))\nplot close'],
    ['swap dec×f64', 'x = str(fold(window(close, 4), 0.00d, (a, y) -> y))\nplot close'],
    ['vec.fold', W4 + 'x = str(vec.fold(w, 0, (a, y) -> toDecimal(y, 2)))\nplot close'],
    ['launderer is_na', 'x = is_na(fold(window(close, 4), 0, (a, y) -> toDecimal(y, 2)))\nplot close'],
    ['bind nu (ne dégrade plus en WarnTop)', 'y = fold(window(close, 4), 0, (a, y2) -> toDecimal(y2, 2))\nplot close'],
  ]) {
    const r = rejectOf(src);
    assert.match(r, /^infer:ErrRepr.*mélangent deux représentations/, `${what} : la paire MIX nommée — ${r.slice(0, 80)}`);
  }
  // la sœur scan (joinBranches) inchangée ; loop corps-acc meurt via l'unroll (R24)
  assert.match(rejectOf('x = str(scan(0, (p) -> toDecimal(1, 2)))\nplot close'), /^infer:ErrRepr.*seed et le pas/, 'scan : sa propre gate');
  assert.match(rejectOf('x = str(loop(3, 0, (a) -> a + toDecimal(1, 2)))\nplot close'), /^infer:ErrRepr/, 'loop acc-touché : unroll R24');
  // légaux inchangés (homogènes + variant/na-maybeNa)
  assert.equal(valAt('plot toFloat(fold(window(close, 4), 0.00d, (a, y) -> a + toDecimal(1, 2)))', 4), 4, 'fold tout-dec : exact (4 × 1.00d)');
  dagOf('variant P { on | off }\ny = vec.fold([1, 2], P.off, (a, x) -> if x > 1 then P.on else na)\nplot close');
});

test('T7a R41-Z6 — WarnBranchDim sur l’effacement de dimension de fold/loop/vec.fold (l’autre moitié de l’asymétrie R40) : le warning survit au blanchiment', () => {
  // Finding R41 (LOW, jumeau du R40) : join(price, volume) = QUANTITY (pas ⊤) — hors du
  // bras ⊤ R40 : aucun WarnBranchDim chez fold-famille (les sœurs joinBranches l'émettent
  // au SITE) et le WarnTop se blanchissait par str()/record. Miroir joinBranches, scope
  // lambda, jamais sur passthrough (une entrée déjà quantity).
  const warnsOf = (src) => { const { inf } = compile(src); return inf.diagnostics.filter((d) => d.severity === 'warning').map((d) => d.code); };
  for (const [what, src] of [
    ['str(fold) blanchi', 'y = str(fold(window(close, 4), close, (a, x) -> volume))\nplot close'],
    ['record{a: fold}', 'r = {a: fold(window(close, 4), close, (b, y) -> volume)}\nplot close'],
    ['fold nu', 'y = fold(window(close, 4), close, (a, x) -> volume)\nplot close'],
    ['loop', 'y = loop(3, close, (a) -> volume)\nplot close'],
    ['vec.fold', 'y = vec.fold([1, 2], close, (a, x) -> volume)\nplot close'],
  ]) assert.ok(warnsOf(src).includes('WarnBranchDim'), `${what} : WarnBranchDim émis au site — vu [${warnsOf(src)}]`);
  // sœurs inchangées + pas de faux positif même-dim
  assert.ok(warnsOf('y = str(scan(close, (p) -> volume))\nplot close').includes('WarnBranchDim'), 'sœur scan : inchangée');
  assert.deepEqual(warnsOf('y = fold(window(close, 4), close, (a, x) -> open)\nplot close'), [], 'même dim : aucun warning');
  // pas de DOUBLE warning quand l'effacement vient du CORPS (le joinBranches interne a déjà averti)
  const w = warnsOf('y = fold(window(close, 4), close, (a, x) -> if x > 0 then close else volume)\nplot close');
  assert.equal(w.filter((c) => c === 'WarnBranchDim').length, 1, `un SEUL WarnBranchDim (l'interne) — vu [${w}]`);
  // R42 : le guard passthrough est PAR-PAIRE (miroir joinBranches exact) — une COLLECTION
  // scalaire-quantity (arg0, pas un opérande du join seed⊔corps) ne supprime plus le warning
  assert.ok(warnsOf('y = fold(emadaptive(close, norm(close)), close, (a, x) -> volume)\nplot close').includes('WarnBranchDim'), 'collection quantity : le warning du join seed⊔corps tire quand même');
});

test('T7a R43-Z6 — bundle NICHÉ en plot : unsup honnête à la matérialisation (§5 rétabli — aucun nœud dec ne survit dans un dag non-null)', () => {
  // Finding R43 (MED) : presentable est RÉCURSIF mais le bundle-split du plot ne recurse
  // pas — `plot {a: [1.5d], b: close}` produisait un dag NON-NULL avec des nœuds dec
  // survivants (§5 violé) : compileFluxIndicator annonçait ok:true puis les 4 moteurs
  // rejetaient « dag forgé » et runFor avalait le ko ⇒ PLOT SILENCIEUSEMENT VIDE. La sœur
  // f64 partageait la racine (« op record non interprété » au runtime). Garde miroir du
  // notBundle de vec.std aux 3 points du split (champ record, élément vec, fallthrough).
  for (const [what, src, re] of [
    ['record{vec-dec} (le repro)', 'plot {a: [toDecimal(1.5, 2), toDecimal(2.5, 2)], b: close}', /bundle NICHÉ/],
    ['record imbriqué dec', 'plot {outer: {inner: 1.5d}}', /bundle NICHÉ/],
    ['vec[record-dec]', 'plot [{a: 1.5d}]', /vec de BUNDLES/],
    ['vec[[dec]]', 'plot [[1.5d]]', /vec de BUNDLES/],
    ['3 niveaux', 'plot {a: {b: {c: 1.5d}}}', /bundle NICHÉ/],
    ['bind puis plot', 'r = {a: [1.5d], b: close}\nplot r', /bundle NICHÉ/],
    ['sœur f64 (racine partagée, même étage)', 'plot {a: [1.5, 2.5], b: close}', /bundle NICHÉ/],
  ]) {
    const r = rejectOf(src);
    assert.match(r, /^lower:/, `${what} : unsup à la matérialisation — ${r.slice(0, 70)}`);
    assert.match(r, re, `${what} : message honnête`);
  }
  // légaux : le split plat marche, matDec ponte, aucun dec ne survit
  assert.equal(valAt('plot toFloat({a: 1.5d, b: close}.a)'), 1.5, 'champ scalaire dec : ponté exact');
  dagOf('plot {a: 1.5d, b: close}');
  dagOf('plot [1.5d, 2.5d]');
  dagOf('plot bollinger(close, 20)');
});

test('T7a R44-Z6 — la sœur FEED du R43 : fmt.*(bundle) meurt à la matérialisation (§5 tenu sur le 7ᵉ sink)', () => {
  // Finding R44 (MED, sœur directe R43) : les params any de fmt.* + dataPV sans garde +
  // matDec non-récursif ⇒ `text { content: fmt.price({a: 1.5d}), … }` produisait un dag
  // NON-NULL à dec survivant (§5), compile ok:true, overlay silencieusement vide. Garde
  // miroir au point feed (op 'record' = LE détecteur bundle, celui de validate).
  for (const [what, src] of [
    ['fmt.price(record-dec) — le repro', 'text { content: fmt.price({a: 1.5d}), at: (bar.i, high) }'],
    ['fmt.num', 'text { content: fmt.num({a: 1.5d}), at: (bar.i, high) }'],
    ['fmt.cat', 'text { content: fmt.cat({a: 1.5d}, "x"), at: (bar.i, high) }'],
    ['forme positionnelle', 'text fmt.price({a: 1.5d}) { at: (bar.i, high) }'],
    ['sœur f64 (même étage)', 'text { content: fmt.price({a: close}), at: (bar.i, high) }'],
    ['vec niché', 'text { content: fmt.price([1.5d, 2.5d]), at: (bar.i, high) }'],
  ]) {
    const r = rejectOf(src);
    assert.match(r, /^lower:.*argument BUNDLE.*hors tranche/, `${what} : unsup honnête — ${r.slice(0, 70)}`);
  }
  // légaux : le dec top-level est PONTÉ (matDec), aucun dec/record ne survit
  for (const src of [
    'text { content: fmt.price(1.5d), at: (bar.i, high) }',
    'text { content: fmt.price(close - toFloat(1.5d)), at: (bar.i, high) }',
    'text { content: fmt.price(close), at: (bar.i, high) }',
  ]) {
    const d = dagOf(src);
    assert.equal(d.nodes.filter((n) => n.o.op === 'dec' || n.o.op === 'record').length, 0, `§5 : aucun dec/record survivant — ${src.slice(0, 45)}`);
  }
});

test('T7a R45-Z6 — la garde feed utilise isBundleNode : kernel-records et scan-records au même étage que les littéraux', () => {
  // Finding R45 (MED) : la garde R44 (`op === 'record'`) était plus étroite que le vrai
  // prédicat isBundleNode — fmt.price(bollinger(close, 20)) compilait ok:true et l'overlay
  // valait SILENCIEUSEMENT la colonne primaire du kernel (≡ .middle à l'octet).
  for (const [what, src] of [
    ['kernel-record bollinger', 'text { content: fmt.price(bollinger(close, 20)), at: (bar.i, high) }'],
    ['kernel-record macd', 'text { content: fmt.num(macd(close)), at: (bar.i, high) }'],
    ['scan-record stateful', 'text { content: fmt.num(stateful({a: 0.0, b: 0.0}, (s, bar) -> s)), at: (bar.i, high) }'],
    ['record littéral (R44, même étage)', 'text { content: fmt.price({a: close}), at: (bar.i, high) }'],
  ]) assert.match(rejectOf(src), /^lower:.*argument BUNDLE.*hors tranche/, `${what} : unsup honnête`);
  // légaux : la PROJECTION scalaire d'un kernel-record reste la voie (et le pont dec)
  dagOf('text { content: fmt.price(bollinger(close, 20).middle), at: (bar.i, high) }');
  dagOf('text { content: fmt.price(1.5d), at: (bar.i, high) }');
});

test('T7a R46-Z6 — un DEC constant en position de valeur de scène se PLIE comme son jumeau f64 (constValueOf ponte via decOf, plus de colonnes fantômes)', () => {
  // Finding R46 (LOW moteur) : constValueOf ne reconnaissait qu'op 'const' — le dec (valeur
  // dans decOf, pontée au sink) rendait undefined ⇒ dataPV le COLONNISAIT : repeat N à
  // valeur dec allouait N colonnes feed runtime vs 0 pour le jumeau (valeurs justes,
  // ressource ×N). Le pont = toF64 (matDec), I7-cohérent.
  const feedColsOf = (src) => dagOf(src).sinks.filter((s) => s.s === 'feed').reduce((a, s) => a + s.deps.length, 0);
  assert.equal(feedColsOf('repeat 3 as i { dot { at: (bar.i, 1.5d) } }'), 0, 'dot dec ×3 : plié (0 colonne, ≡ jumeau f64)');
  assert.equal(feedColsOf('repeat 3 as i { dot { at: (bar.i, 1.5) } }'), 0, 'jumeau f64 : 0 colonne (inchangé)');
  assert.equal(feedColsOf('text { content: fmt.price(1.5d), at: (bar.i, high) }'), feedColsOf('text { content: fmt.price(toFloat(1.5d)), at: (bar.i, high) }'), 'fmt.price(dec) ≡ jumeau toFloat (même artefact)');
  // le compte de repeat reste gaté à l'INFER (le pli ne l'atteint pas)
  assert.match(rejectOf('repeat 2.5d as i { dot { at: (bar.i, 1.5) } }'), /^infer:ErrSceneBudget.*CONST-foldé/, 'repeat 2.5d : toujours rejeté');
  // R47 (doc-only, sceau) : la VALEUR pliée est celle du jumeau — le PLAN de scène entier
  // est byte-identique (tue le mutant « toF64(d) * 2 + 777 » que le pin structurel ratait)
  const planOf = (src) => { const { prog, inf } = compile(src); return JSON.stringify(lowerToDag(prog, inf).scenePlan); };
  assert.equal(planOf('repeat 3 as i { dot { at: (bar.i, 1.5d) } }'), planOf('repeat 3 as i { dot { at: (bar.i, 1.5) } }'), 'plan dec ≡ plan f64 (valeur pliée correcte, pas juste le compte)');
});
