// src/flux/lang/canvas-yaxis.test.mjs — P3-T7.b : MULTI-ÉCHELLE Y (§4.5 display).
//
// Une coordonnée déduit son AXE Y de son KIND (present.ts, gelé §3.2.6/§4.5) : price/level
// → axe PRIX (yAxis ABSENT, byte-identique) ; volume → bande hôte ({a:'vol'}) ; osc/ratio →
// SOUS-PANE à l'échelle du kind ({a:'pane', s:…}). Le yAxis est ADDITIF (spread conditionnel :
// l'axe prix ne porte AUCUN champ ⇒ octets inchangés). Un segment qui relie deux échelles
// distinctes est [ErrDim] (axe prix ≠ sous-pane ≠ volume = espaces distincts, §4.5). La
// frontière (validateScenePlanShape) re-valide le schéma yAxis CLOS sur pack hostile.
//
// Ce fichier exerce le PIPELINE RÉEL (parse→infer→lowerToDag → scenePlan) — les kinds sont
// réels (rsi=osc(0,100), cci=osc centré→sym0, close/open=ratio→around1), là où draw.test est
// un contrat de lowering mock-kinds (l'axe y dérive du kind, invisible aux mocks {k:'dim'}).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { validateScenePlanShape, encodeScenePlan, SCENE_PLAN_VER } from './draw.ts';

/** pipeline RÉEL : renvoie {plan, codes, unsup}. plan=null si diag d'erreur ou hors-tranche. */
function compileScene(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse errors:\n${src}`);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  const res = lowerToDag(prog, inf);
  return { plan: res.scenePlan, codes: res.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code), unsup: res.unsupported.map((u) => u.what) };
}

/** l'axe y du 1er nœud (at). undefined = axe prix (défaut). */
function axisOf(src) {
  const { plan, codes, unsup } = compileScene(src);
  assert.deepEqual([codes, unsup], [[], []], `attendu CLEAN & in-tranche : ${src}`);
  assert.ok(plan, `plan attendu : ${src}`);
  return plan.nodes[0].props.at;
}

// ── 1. la matrice kind → axe Y (le cœur de §4.5) ────────────────────────────

test('T7.b — yAxis dérivé du kind : la matrice price/level/volume/osc/ratio', () => {
  // PRICE → axe prix = yAxis ABSENT (défaut byte-identique)
  assert.equal(axisOf('dot { at: (bar.i, close) }').yAxis, undefined, 'price → axe prix (absent)');
  assert.equal(axisOf('dot { at: (bar.i, high + 8px) }').yAxis, undefined, 'ancre prix → axe prix (absent)');
  assert.equal(axisOf('dot { at: (bar.i, sma(close, 20)) }').yAxis, undefined, 'sma(price) → prix (absent)');
  // LEVEL (écart de prix P=1 !pt) PARTAGE l'axe prix — pas de sous-pane en v1 (scope T7.b)
  assert.equal(axisOf('dot { at: (bar.i, ema(close, 20) - ema(close, 50)) }').yAxis, undefined, 'level → axe prix (absent)');
  // VOLUME (V=1) → la bande hôte
  assert.deepEqual(axisOf('dot { at: (bar.i, volume) }').yAxis, { a: 'vol' }, 'volume → bande');
  // OSC BORNÉ (rsi = osc(0,100)) → sous-pane fixed
  assert.deepEqual(axisOf('dot { at: (bar.i, rsi(close, 14)) }').yAxis, { a: 'pane', s: { t: 'fixed', lo: 0, hi: 100 } }, 'rsi → pane fixed[0,100]');
  // OSC CENTRÉ ZÉRO (cci doublement non-borné) → sous-pane sym0
  assert.deepEqual(axisOf('dot { at: (bar.i, cci(close, 20)) }').yAxis, { a: 'pane', s: { t: 'sym0' } }, 'cci → pane sym0');
  // RATIO (close/open = rapport multiplicatif) → sous-pane around1
  assert.deepEqual(axisOf('dot { at: (bar.i, close / open) }').yAxis, { a: 'pane', s: { t: 'around1' } }, 'close/open → pane around1');
  assert.deepEqual(axisOf('dot { at: (bar.i, close / sma(close, 20)) }').yAxis, { a: 'pane', s: { t: 'around1' } }, 'price/price → around1');
});

test('T7.b — magnitude (A-r1 2-streak) : un osc borné SCALÉ hors gamme dégrade fixed→auto (miroir COMPLET, JAMAIS l\'auto-check)', () => {
  // rsi × 9e13 = osc(0, 9e15) → présentation fixed[0,9e15] ; 9e15 > ABS (8,64e15) ⇒ le
  // producteur DÉGRADE en auto (miroir de la borne magnitude du validateur, draw:379). Sans
  // la 2e moitié de la discipline T7.a, le fixed hors-gamme émis serait REJETÉ à la frontière
  // ⇒ ErrTotal auto-check sur plan LÉGAL (infer-clean) = la classe interdite.
  const r = compileScene('dot { at: (bar.i, rsi(close, 14) * 9e13) }');
  assert.deepEqual(r.codes, [], 'programme LÉGAL (infer-clean) : AUCUN ErrTotal auto-check');
  assert.ok(r.plan, 'plan produit');
  assert.deepEqual(r.plan.nodes[0].props.at.yAxis, { a: 'pane', s: { t: 'auto' } }, 'fixed hors magnitude → auto');
  // DANS la gamme : le fixed est PRÉSERVÉ (rsi×2 = osc(0,200) ; (rsi−50)×1e14 = osc(±5e15) < ABS)
  assert.deepEqual(axisOf('dot { at: (bar.i, rsi(close, 14) * 2) }').yAxis, { a: 'pane', s: { t: 'fixed', lo: 0, hi: 200 } }, 'dans la gamme : fixed intact');
  assert.deepEqual(axisOf('dot { at: (bar.i, (rsi(close, 14) - 50) * 1e14) }').yAxis, { a: 'pane', s: { t: 'fixed', lo: -5e15, hi: 5e15 } }, 'proche de la borne (5e15 < ABS) : fixed intact');
});

test('T7.b — l\'axe vit sur la COORD (dérivé du y) ; le y-seul (comète) le porte aussi', () => {
  // y-seul (idiome comète) : x=null mais l'axe se dérive quand même du y (reclassé data)
  const cnu = axisOf('dot { at: (rsi(close, 14)) }');
  assert.equal(cnu.x, null, 'comète : x live (null)');
  assert.equal(cnu.space, 'data', 'osc-y reclassé DATA (§4.5, T7.b) — pas neutre');
  assert.deepEqual(cnu.yAxis, { a: 'pane', s: { t: 'fixed', lo: 0, hi: 100 } }, 'comète osc → pane');
  // y-nu SANS parens (`at: expr`) : même dérivation
  assert.deepEqual(axisOf('dot { at: rsi(close, 14) }').yAxis, { a: 'pane', s: { t: 'fixed', lo: 0, hi: 100 } }, 'y-nu osc → pane');
  // l'axe suit le y même quand x est un scalaire neutre (x neutre ⇒ espace = y ; l'axe y tient)
  assert.deepEqual(axisOf('dot { at: (100, volume) }').yAxis, { a: 'vol' }, 'x neutre / y volume → axe volume');
});

// ── 2. byte-identité : l'axe prix n'ajoute AUCUN octet (invariant b1) ────────

test('T7.b — byte-identité : un coord d\'axe prix encode SANS champ yAxis', () => {
  const pricePlan = compileScene('dot { at: (bar.i, close), r: 4 }').plan;
  assert.ok(pricePlan, 'plan prix');
  const enc = encodeScenePlan(pricePlan);
  assert.equal(enc.includes('yAxis'), false, 'axe prix ⇒ ZÉRO champ yAxis dans le JCS (byte-identique au parent T3)');
  assert.ok(enc.includes(`"v":"${SCENE_PLAN_VER}"`));
  // le coord volume, lui, PORTE le champ (le seul delta d'octets est intentionnel)
  const volPlan = compileScene('dot { at: (bar.i, volume), r: 4 }').plan;
  assert.ok(volPlan, 'plan volume');
  assert.equal(encodeScenePlan(volPlan).includes('"yAxis":{"a":"vol"}'), true, 'volume ⇒ champ yAxis présent');
});

// ── 3. mix d'axes Y au segment : deux échelles distinctes = [ErrDim] (§4.5) ──

test('T7.b — segment : les deux extrémités partagent la MÊME échelle', () => {
  const seg = (src) => compileScene(src);
  // MÊME axe = CLEAN
  assert.deepEqual(seg('line { at: (bar.i, close) -> (bar.i, high) }').codes, [], 'prix -> prix : clean');
  assert.deepEqual(seg('line { at: (bar.i, rsi(close,14)) -> (bar.i, rsi(close,14)) }').codes, [], 'même osc -> même osc : clean');
  assert.deepEqual(seg('line { at: (bar.i, tsi(close,25,13)) -> (bar.i, tsi(close,25,13)) }').codes, [], 'même fixed[-100,100] -> même : clean');
  assert.deepEqual(seg('line { at: (bar.i - 20, low) -> (bar.i, high) }').codes, [], 'prix -> prix (ancré x) : clean');
  // AXES DISTINCTS = ErrDim + plan MORT (jamais un plan mal formé)
  for (const [src, why] of [
    ['line { at: (bar.i, close) -> (bar.i, volume) }', 'prix -> volume'],
    ['line { at: (bar.i, close) -> (bar.i, rsi(close,14)) }', 'prix -> osc'],
    ['line { at: (bar.i, volume) -> (bar.i, rsi(close,14)) }', 'volume -> osc'],
    ['line { at: (bar.i, rsi(close,14)) -> (bar.i, cci(close,20)) }', 'osc fixed -> osc sym0 (échelles ≠)'],
    ['line { at: (bar.i, rsi(close,14)) -> (bar.i, tsi(close,25,13)) }', 'fixed[0,100] -> fixed[-100,100] (lo/hi ≠)'],
    ['line { at: (bar.i, rsi(close,14)) -> (bar.i, close/open) }', 'osc -> ratio'],
  ]) {
    const r = seg(src);
    assert.deepEqual(r.codes, ['ErrDim'], `${why} : ErrDim`);
    assert.equal(r.plan, null, `${why} : plan MORT (guard scellage)`);
  }
});

// ── 4. reclassement osc/ratio → data : le mix avec l'écran est [ErrDim] ──────

test('T7.b — osc/ratio sont DATA : mélange avec screen.* = [ErrDim] (miroir infer/lowering)', () => {
  // AVANT T7.b osc/ratio étaient 'neutral' (px) : screen × osc passait. Désormais osc est
  // DATA (sous-pane) ⇒ screen × osc = mélange d'espaces = ErrDim (§4.5).
  for (const [src, why] of [
    ['dot { at: (screen.cx, rsi(close, 14)) }', 'screen x / osc y'],
    ['dot { at: (screen.cx, close / open) }', 'screen x / ratio y'],
  ]) assert.deepEqual(compileScene(src).codes, ['ErrDim'], `${why} : ErrDim`);
  // data × data (bar.i × osc) reste CLEAN — c'est l'usage idiomatique
  assert.deepEqual(compileScene('dot { at: (bar.i, rsi(close, 14)) }').codes, [], 'bar.i × osc : clean');
  // osc/ratio en X restent NEUTRES (un oscillateur n'est pas un barindex) : MIROIR EXACT
  // infer↔lowering — `at: (rsi, screen.cy)` est un scalaire-x neutre + y écran ⇒ CLEAN aux
  // deux étages (l'axe-conscience de componentSpace, sans quoi le lowering divergerait ErrDim)
  assert.deepEqual(compileScene('dot { at: (rsi(close,14), screen.cy) }').codes, [], 'osc-x neutre × screen-y : clean (miroir)');
});

// ── 5. la FRONTIÈRE (validateScenePlanShape) : schéma yAxis CLOS sur pack hostile ──

const mkPlan = (at) => ({ v: SCENE_PLAN_VER, feeds: 1, budgets: { instances: 1, ops: 1 }, events: [], pools: [], ambient: [], nodes: [{ count: null, key: null, parent: -1, t: 'dot', when: null, props: { at } }] });
const coord = (extra) => ({ p: 'coord', x: { p: 'bar', dx: 0 }, y: { p: 'feed', col: 0 }, space: 'data', ...extra });
const okShape = (at) => validateScenePlanShape(mkPlan(at), 1).ok;

test('T7.b — frontière : les formes yAxis LÉGALES passent', () => {
  assert.equal(okShape(coord({})), true, 'coord sans yAxis (axe prix)');
  assert.equal(okShape(coord({ yAxis: { a: 'vol' } })), true, 'yAxis vol');
  assert.equal(okShape(coord({ yAxis: { a: 'pane', s: { t: 'fixed', lo: 0, hi: 100 } } })), true, 'pane fixed');
  assert.equal(okShape(coord({ yAxis: { a: 'pane', s: { t: 'sym0' } } })), true, 'pane sym0');
  assert.equal(okShape(coord({ yAxis: { a: 'pane', s: { t: 'around1' } } })), true, 'pane around1');
  assert.equal(okShape(coord({ yAxis: { a: 'pane', s: { t: 'zero-max' } } })), true, 'pane zero-max');
  assert.equal(okShape(coord({ yAxis: { a: 'pane', s: { t: 'auto' } } })), true, 'pane auto');
  assert.equal(okShape(coord({ yAxis: { a: 'pane', s: { t: 'fixed', lo: -180, hi: 180 } } })), true, 'pane fixed négatif');
});

test('T7.b — frontière : les formes yAxis FORGÉES sont refusées (schéma CLOS)', () => {
  const bad = (at, why) => assert.equal(okShape(coord(at)), false, why);
  // yAxis hors data-space (vol en screen = incohérent)
  assert.equal(validateScenePlanShape(mkPlan({ p: 'coord', x: null, y: { p: 'screen', f: 'cy' }, space: 'screen', yAxis: { a: 'vol' } }), 1).ok, false, 'yAxis en screen-space');
  bad({ yAxis: { a: 'bogus' } }, 'famille inconnue');
  bad({ yAxis: { a: 'vol', extra: 1 } }, 'vol : clé en trop');
  bad({ yAxis: { a: 'pane' } }, 'pane sans échelle');
  bad({ yAxis: { a: 'pane', s: { t: 'shared-price' } } }, 'échelle shared-price (= axe prix, pas une pane)');
  bad({ yAxis: { a: 'pane', s: { t: 'signed-auto' } } }, 'échelle signed-auto (= volume, pas une pane)');
  bad({ yAxis: { a: 'pane', s: { t: 'none' } } }, 'échelle none');
  bad({ yAxis: { a: 'pane', s: { t: 'bogus' } } }, 'échelle inconnue');
  bad({ yAxis: { a: 'pane', s: { t: 'fixed', lo: 5, hi: 5 } } }, 'fixed dégénéré lo == hi');
  bad({ yAxis: { a: 'pane', s: { t: 'fixed', lo: 100, hi: 0 } } }, 'fixed lo > hi (jamais émis : le producteur normalise)');
  bad({ yAxis: { a: 'pane', s: { t: 'fixed', lo: 0, hi: 1e300 } } }, 'fixed hors magnitude T7.a');
  bad({ yAxis: { a: 'pane', s: { t: 'fixed', lo: 0, hi: NaN } } }, 'fixed non fini');
  bad({ yAxis: { a: 'pane', s: { t: 'fixed', lo: 0 } } }, 'fixed sans hi');
  bad({ yAxis: { a: 'pane', s: { t: 'fixed', lo: 0, hi: 1, z: 2 } } }, 'fixed clé en trop');
  bad({ yAxis: { a: 'pane', s: { t: 'sym0', lo: 0 } } }, 'sym0 clé en trop');
  bad({ yAxis: { a: 'pane', s: null } }, 'pane s null');
  bad({ yAxis: { a: 'pane', s: 'fixed' } }, 'pane s string');
  bad({ yAxis: null }, 'yAxis null');
  bad({ yAxis: 'vol' }, 'yAxis string');
  bad({ yAxis: { a: 'pane', s: { t: 'fixed', lo: 0, hi: 100 }, extra: 1 } }, 'pane clé en trop');
});
