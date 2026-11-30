// src/flux/display/scene-anim-runtime.test.mjs — P3-T5.c : le COMPOSITEUR au runtime
// (overlay ⇄ pack ⇄ events). Horloges INJECTÉES via processInput(ts) — le contrat T4.a
// (le mount bat processInput AVANT render) : chaque frame de test est déterministe.
// Les valeurs de courbe se pinnent à BRACKET (hors-oracle §2.2) ; les BAKES packés,
// les sels et le settle se pinnent EXACT.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateScenePlanShape } from '../lang/draw.ts';
import { createFluxSceneOverlay } from './scene-overlay.ts';
import { packSel, ANIM_CH, ANIM_KIND, ANIM_EASE, EFFECT_CH, EFFECT_KIND, BOUNCE_PX, THROB_S, NOW_WRAP, curveValue, noiseHash, SEL_AUXBASE } from './scene-anim.ts'; // T7.j.4-text — le bit 13 du slot ch13 size-texte (base aux)
import { rgbaToLE } from './scene-pack.ts'; // AN-T7E8 — les octets couleur du fil colorMix
import { oklabMix } from '../lang/color-value.ts'; // AN-T7E8 — la référence CPU du settle-rebake

const HOSTS = { glyph: () => null, asset: () => null, token: () => 0x8899aaff };
const VIEW = { i0: 0, i1: 8, sx: 10, tx: 0, sy: -1, ty: 300, rect: { x: 0, y: 0, w: 400, h: 300 } };
const F8 = [Float64Array.from([10, 20, 30, 40, 50, 60, 70, 80])];
const C = (v) => ({ p: 'const', v });
const F = (col) => ({ p: 'feed', col });
const D = (ms) => ({ p: 'dur', ms });
const G = (g, args = []) => ({ p: 'gen', g, args });
const M = (a, op, b) => ({ p: 'mod', op, a, b });
const AT = { p: 'coord', x: { p: 'bar', dx: 0 }, y: F(0), space: 'data' };
const mkPlan = (nodes, extra = {}) => {
  const p = {
    v: 'scene-plan-v1', nodes, events: [], pools: [], ambient: [], feeds: 1,
    budgets: { ops: nodes.length + (extra.pools?.length ?? 0), instances: nodes.filter((n) => n.t !== 'group' && n.t !== 'repeat').reduce((a, n, i) => a + (nodes[n.parent]?.count ?? 1), 0) + (extra.pools?.length ?? 0) * 255 },
    ...extra,
  };
  const v = validateScenePlanShape(structuredClone(p), p.feeds);
  assert.equal(v.ok, true, `plan de test valide : ${v.ok ? '' : v.error}`);
  return p;
};
const dot = (props, o = {}) => ({ t: 'dot', parent: -1, key: null, when: null, count: null, props, ...o });

function mockR() {
  const calls = [];
  return {
    calls,
    drawSceneShapes: (cam, data, count, u) => calls.push({ k: 'shape', data, count, u }),
    drawSceneSegs: (cam, data, count, u) => calls.push({ k: 'seg', data, count, u }),
    drawSceneTex: (cam, data, count, u) => calls.push({ k: 'tex', data, count, u }),
    drawSceneMesh: (cam, v, vc, ii, c, u) => calls.push({ k: 'mesh', insts: ii, count: c, u }),
  };
}
const frame = (ov, ts, view = VIEW) => { ov.processInput(ts); const r = mockR(); ov.render(r, {}, view); return r.calls; };

test('AN-1 : throb-size — bake ZÉROÉ aux octets, slot uniform exact, clock périodique, needsFrames', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  // size = 6 + throb(1.2s)·12 → P4 : K = 12, bake 0 ⇒ packé hw = 3 (6/2)
  ov.setPlan(mkPlan([dot({ at: AT, size: M(C(6), '+', M(C(12), '*', G('throb', []))), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  const c0 = frame(ov, 1000);
  assert.equal(c0.length, 1);
  assert.equal(c0[0].data[2], 6, 'BAKE ZÉROÉ : le stream packe la BASE (dot : size = rayon direct) — « peint = packé + K·c »');
  const fa = c0[0].u.anim;
  assert.ok(fa, 'le draw animé porte son fa16');
  assert.equal(fa[0], packSel(ANIM_CH.half, ANIM_KIND.throb, ANIM_EASE.linear), 'sel exact (le contrat de fil)');
  assert.equal(fa[1], 12, 'K en unités SLOT : dot size = rayon ⇒ ×1 (square/rect = ÷2)');
  assert.equal(fa[2], 0, 'clock à l\'époque = 0 (φ = (now−epoch)/T)');
  assert.equal(fa[3], 0, 'sans stagger');
  assert.equal(fa[12], -1, 'targetRow −1 (tous)');
  // t = époque + T/2 : φ = 0,5 — steady (upload skip) mais l'uniform VIT
  const cMid = frame(ov, 1000 + THROB_S * 1000 / 2);
  assert.equal(cMid[0].u.upload, 'skip', 'steady : les octets se re-servent');
  assert.ok(Math.abs(cMid[0].u.anim[2] - 0.5) < 1e-9, 'φ = 0,5 (l\'horloge avance, zéro repack)');
  assert.equal(ov.needsFrames(), true, 'périodique visible ⇒ frames');
});

test('AN-2 : sweep FINI — vol easé, settle-REBAKE (octets = côté b, anim éteinte, repos)', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  // size: sweep(6 -> 24, 300ms) → bake a = 6 (hw 3), settle b = 24 (hw 12)
  ov.setPlan(mkPlan([dot({ at: AT, size: G('sweep', [{ p: 'pair', a: C(6), b: C(24) }, D(300)]), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  const c0 = frame(ov, 2000);
  assert.equal(c0[0].data[2], 6, 'en vol : les octets portent le DÉPART (côté a — dot : rayon direct)');
  
  const cMid = frame(ov, 2150);
  assert.ok(Math.abs(cMid[0].u.anim[2] - 0.5) < 1e-9, 'u = 0,5 à mi-vol');
  // u ≥ 1 : cette frame marque le settle ; la SUIVANTE re-bake (pick exact)
  frame(ov, 2400);
  const cAfter = frame(ov, 2450);
  assert.equal(cAfter[0].u.anim, undefined, 'settlé : plus de programme');
  assert.equal(cAfter[0].data[2], 24, 'SETTLE-REBAKE : les octets = côté b — pick exact');
  assert.equal(ov.needsFrames(), false, 'repos = 0 rAF');
  const cSteady = frame(ov, 2500);
  assert.equal(cSteady[0].u.upload, 'skip', 'post-settle : steady redevient skip');
});

test('AN-3 : coord data ±wave — K uniform ∝ sx (zoom-correct SANS repack de la valeur)', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  // at.x = bar + wave(sin, 2, 1000ms) → canal x, unit dataX ⇒ kFinal = 2·sx
  ov.setPlan(mkPlan([dot({ at: { p: 'coord', x: M({ p: 'bar', dx: 0 }, '+', G('wave', [G('sin'), C(2), D(1000)])), y: F(0), space: 'data' }, r: C(4), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  const c1 = frame(ov, 100);
  assert.equal(c1[0].u.anim[0], packSel(ANIM_CH.x, ANIM_KIND.sin, ANIM_EASE.linear));
  assert.equal(c1[0].u.anim[1], 2 * VIEW.sx, 'K px = K_data × sx (le delta suit le zoom)');
  const c2 = frame(ov, 116, { ...VIEW, sx: 25 });
  assert.equal(c2[0].u.anim[1], 2 * 25, 'zoom : le K uniform se re-dérive à la frame (données re-packées par la vue, K par le vp)');
  // le JUMEAU @y (pin de symétrie — sceau T5.a r4 : le mutant unit-@y→@x survivait,
  // AN-3 n'épinglait que l'axe x ; l'échelle VERTICALE est ×sy SIGNÉ, pas ×sx)
  const ov2 = createFluxSceneOverlay(HOSTS);
  ov2.setPlan(mkPlan([dot({ at: { p: 'coord', x: { p: 'bar', dx: 0 }, y: M(F(0), '+', G('throb', [])), space: 'data' }, r: C(4), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  const cy = frame(ov2, 100);
  assert.equal(cy[0].u.anim[0], packSel(ANIM_CH.y, ANIM_KIND.throb, ANIM_EASE.linear));
  assert.equal(cy[0].u.anim[1], 1 * VIEW.sy, 'K px @y = K_data × sy SIGNÉ (−1 ici — l\'axe y-bas)');
});

test('AN-4 : spring — cible au dataChanged, bake = from runtime, re-visée au tick', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  // size: spring(feed) → cible = feed@lastBar = 80 ; immobile au 1er plan (from = to)
  ov.setPlan(mkPlan([dot({ at: AT, size: G('spring', [F(0)]), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  const c0 = frame(ov, 3000);
  assert.equal(c0[0].data[2], 80, '1er état : immobile à la cible — pas de vol fantôme');
  // la donnée bouge : 80 → 120 ⇒ from = 80 (valeur affichée), vol vers 120
  ov.advance([Float64Array.from([10, 20, 30, 40, 50, 60, 70, 120])], 8);
  const c1 = frame(ov, 3016);
  assert.equal(c1[0].data[2], 80, 'bake = FROM runtime — le départ du vol');
  assert.equal(c1[0].u.anim[0], packSel(ANIM_CH.half, ANIM_KIND.spring, ANIM_EASE.linear));
  assert.equal(c1[0].u.anim[1], 40, 'K slot = 120−80');
  assert.ok(c1[0].u.anim[2] >= 0 && c1[0].u.anim[2] < 0.1, 'le vol vient de partir');
});

test('AN-5 : effets CIBLÉS — key → l\'op visé seul ; shake sans cible → pane entier', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  const plan = mkPlan([
    dot({ at: AT, r: C(4), fill: { p: 'color', v: 0xffffffff } }, { key: { p: 'str', v: 'd1' } }),
    dot({ at: { ...AT, y: C(200) }, r: C(4), fill: { p: 'color', v: 0xff0000ff } }),
  ], {
    events: [
      { on: { e: 'host', name: 'click' }, do: [{ a: 'effect', fx: 'bounce', target: { p: 'str', v: 'd1' }, props: { over: D(400) } }] },
      { on: { e: 'host', name: 'wheel' }, do: [{ a: 'effect', fx: 'shake', target: null, props: { over: D(300) } }] },
    ],
  });
  ov.setPlan(plan, F8, 8);
  frame(ov, 100);
  const rt = ov.input();
  rt.pointerDown(50, 50); rt.pointerUp(50, 50); // click (tap) — le fire résout la cible
  const c1 = frame(ov, 116);
  const d1 = c1.find((c) => c.u.anim !== undefined && c.count === 8 && c.data[1] !== 200);
  const d2 = c1.find((c) => c.data && c.data[1] === 200);
  assert.ok(d1, 'l\'op ciblé par key porte le slot bounce');
  assert.equal(d1.u.anim[0], packSel(EFFECT_CH.bounce, EFFECT_KIND.bounce, 0), 'sel = programme bounce');
  assert.equal(d1.u.anim[1], -BOUNCE_PX, 'K = −amp·BOUNCE_PX (vers le haut d\'abord)');
  assert.equal(d2.u.anim, undefined, 'l\'op NON ciblé ne bouge pas');
  // shake sans cible = pane ENTIER (les deux draws)
  rt.wheel(50, 50, 1);
  const c2 = frame(ov, 132);
  assert.ok(c2.every((c) => c.u.anim !== undefined), 'shake : tous les draws secoués');
  assert.ok(c2.every((c) => (c.u.anim[0] % 16) === ANIM_CH.x), 'canal x (jitter horizontal)');
  // l'effet expire : plus de slots
  const c3 = frame(ov, 132 + 900);
  assert.ok(c3.every((c) => c.u.anim === undefined), 'effets expirés : plus un slot');
});

test('AN-6 : stagger — repeat staggé : stag = spread/(count−1) au payload, rangs à clocks BIAISÉS (rowStag = spread/(rows−1) — T7.j.1), settle en CASCADE par rang', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  const plan = mkPlan([
    { t: 'repeat', parent: -1, key: null, when: null, count: 3, props: { stagger: C(1) } },
    dot({ at: AT, size: G('sweep', [{ p: 'pair', a: C(2), b: C(10) }, D(100)]), fill: { p: 'color', v: 0xffffffff } }, { parent: 0 }),
  ]);
  ov.setPlan(plan, F8, 8);
  const byKey = (calls) => Object.fromEntries(calls.map((c) => [c.u.streamKey, c]));
  const K = ['flux:1:0:0', 'flux:1:1:0', 'flux:1:2:0'];
  const c0 = byKey(frame(ov, 500));
  assert.ok(K.every((k) => c0[k] && c0[k].u.anim), 'les 3 rangs rendent, chacun SON draw + fa16');
  assert.equal(c0[K[0]].u.anim[3], Math.fround(0.55 / 7), 'stag = spread/(instances−1) [f32 du fa16] — l\'onde cadence LES INSTANCES du draw (8 barres, ltr), INCHANGÉ');
  // T7.j.1 — stagger INTER-RANGS : le rang r porte le clock BIAISÉ clock − rowStag·r
  // (rowStag = spread/(rows−1) = 0,275 — rang 0 d'abord ; compose avec le col-stagger :
  // clock_i,rang = (clock − 0,275·rang) − stag·i, le WGSL slot.z − slot.w·tk INCHANGÉ).
  for (const r of [0, 1, 2]) {
    assert.ok(Math.abs(c0[K[r]].u.anim[2] - (0 - 0.275 * r)) < 1e-6, `rang ${r} : clock = 0 − 0,275·${r} (l'époque PARTAGÉE, le biais PER-DRAW)`);
    assert.equal(c0[K[r]].u.anim[3], Math.fround(0.55 / 7), 'même stag per-instance sur CHAQUE rang (composition)');
  }
  // à u = 1 la première instance du rang 0 a fini, mais RIEN ne settle (1,16 < 1,55)
  frame(ov, 600);
  const c1 = frame(ov, 616);
  assert.ok(c1.every((c) => c.u.anim !== undefined), 'tous les rangs volent (le settle du rang 0 attend SES instances : rawU ≥ 1 + stag·7)');
  // CASCADE : rang 0 settle à rawU ≥ 1,55 (t = 655) — marqué, drainé ; les rangs 1-2 VOLENT
  frame(ov, 656);
  const c2 = byKey(frame(ov, 660));
  assert.equal(c2[K[0]].u.anim, undefined, 'rang 0 SETTLÉ (plus de slot — la marque est per-(genRef, rang))');
  assert.equal(c2[K[0]].data[2], 10, 'rang 0 rebaké à b (pick exact) PENDANT que les cadets volent');
  assert.ok(c2[K[1]].u.anim && c2[K[2]].u.anim, 'rangs 1-2 encore EN VOL — la cascade inter-rangs');
  assert.equal(c2[K[1]].data[2], 2, 'rang 1 : octets côté a (en vol)');
  assert.equal(ov.needsFrames(), true, 'la boucle tient tant qu\'un rang vole');
  // rang 1 : rawU ≥ 1,825 (t = 682,5) ; rang 2 : rawU ≥ 2,1 (t = 710) — le rang max EN DERNIER
  frame(ov, 684); frame(ov, 690);
  frame(ov, 711);
  const c3 = byKey(frame(ov, 720));
  assert.ok(K.every((k) => c3[k].u.anim === undefined), 'TOUS settlés (seuil étendu : 1 + stag·(count−1) + rowStag·rang)');
  assert.ok(K.every((k) => c3[k].data[2] === 10), 'rebake per-rangée : chaque rang à b (aucune orpheline au bake)');
  assert.equal(ov.needsFrames(), false, 'repos = 0 rAF');
});

test('AN-7 : époque — posée au PREMIER battement (processInput ts), les clocks en dérivent', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([dot({ at: AT, opacity: G('ramp', [D(1000)]), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  const c0 = frame(ov, 5000);
  assert.equal(c0[0].u.anim[2], 0, 'epoch = 5000 ⇒ u = 0 au premier battement (jamais un temps absolu)');
  const c1 = frame(ov, 5500);
  assert.ok(Math.abs(c1[0].u.anim[2] - 0.5) < 1e-9, 'u = 0,5 à +500 ms');
  assert.equal(c1[0].u.anim[0], packSel(ANIM_CH.alpha, ANIM_KIND.fin, ANIM_EASE.linear), 'ramp = alpha fin-linear');
});

test('AN-8 : le settle-rebake N\'EST JAMAIS échoué — needsFrames tient jusqu\'au drain (purge r3 F1)', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([dot({ at: AT, size: G('sweep', [{ p: 'pair', a: C(6), b: C(24) }, D(100)]), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  frame(ov, 0);
  // la frame EXACTE du settle : animLive retombe MAIS le rebake est PENDING — la boucle
  // rAF doit tenir UNE frame de plus (sans ce terme, pick ≠ paint échouait en idle)
  const cSettle = frame(ov, 150);
  assert.equal(cSettle[0].data[2], 6, 'à la frame du settle les octets sont ENCORE au départ');
  assert.equal(ov.needsFrames(), true, 'needsFrames TIENT (settlePending non drainé — F1)');
  const cRebake = frame(ov, 166);
  assert.equal(cRebake[0].data[2], 24, 'le rebake draine (octets = b, pick exact)');
  assert.equal(ov.needsFrames(), false, 'PUIS le repos (0 rAF)');
});

test('AN-9 : cap 3 — PRIORITÉ AUX EFFETS, l\'excédent COMPTÉ (purge r3 F2)', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  const plan = mkPlan([
    dot({ at: AT, size: G('throb', []), rotate: G('throb', [C(0.5)]), opacity: G('throb', [C(0.7)]), fill: { p: 'color', v: 0xffffffff } }, { key: { p: 'str', v: 'd1' } }),
  ], {
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'effect', fx: 'bounce', target: { p: 'str', v: 'd1' }, props: { over: D(400) } }] }],
  });
  ov.setPlan(plan, F8, 8);
  frame(ov, 100);
  const before = ov.counters().animDropped;
  const rt = ov.input();
  rt.pointerDown(50, 50); rt.pointerUp(50, 50);
  const c1 = frame(ov, 116);
  const fa = c1[0].u.anim;
  assert.equal(fa[0], packSel(EFFECT_CH.bounce, EFFECT_KIND.bounce, 0), 'le BOUNCE prend le slot 0 (priorité aux transitoires — plus jamais préempté par les gens)');
  assert.equal(ov.counters().animDropped, before + 1, 'le gen débordé est COMPTÉ (jamais silencieux)');
});

test('AN-10 : tween PRÉ-EASÉ staggé — col-stagger INERTE (slot.w = 0), rangs BIAISÉS quand même (le biais décale le TEMPS avant l\'ease — T7.j.1), settle au TEMPS BRUT par rang', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  const plan = mkPlan([
    { t: 'repeat', parent: -1, key: null, when: null, count: 3, props: { stagger: C(1) } },
    dot({ at: AT, size: G('tween', [{ p: 'pair', a: C(2), b: C(10) }, D(100), G('cubicBezier', [C(0.25), C(0.1), C(0.25), C(1)])]) , fill: { p: 'color', v: 0xffffffff } }, { parent: 0 }),
  ]);
  ov.setPlan(plan, F8, 8);
  const byKey = (calls) => Object.fromEntries(calls.map((c) => [c.u.streamKey, c]));
  const K = ['flux:1:0:0', 'flux:1:1:0', 'flux:1:2:0'];
  const c0 = byKey(frame(ov, 500));
  assert.ok(K.every((k) => c0[k] && c0[k].u.anim), 'les 3 rangs pre volent');
  assert.ok(K.every((k) => c0[k].u.anim[3] === 0), 'col-stagger INERTE pour un slot pré-easé (slot.w = 0 — jamais un décalage de VALEUR déjà easée)');
  // T7.j.1 — le biais INTER-RANGS passe, lui : per-draw CPU, il décale le TEMPS AVANT
  // l'ease (u_rang = pre(clamp01(rawU − rowStag·rang))) — exact, contrairement au col.
  const cMid = byKey(frame(ov, 530)); // rawU = 0,3 : rang 0 = pre(0,3) > rang 1 = pre(0,025) > rang 2 = pre(0)
  const u0 = cMid[K[0]].u.anim[2], u1 = cMid[K[1]].u.anim[2], u2 = cMid[K[2]].u.anim[2];
  assert.ok(u0 > u1 && u1 > u2, `rangs easés à des TEMPS biaisés (${u0} > ${u1} > ${u2})`);
  assert.equal(u2, 0, 'rang 2 pré-né : pre(clamp 0) = 0 — il attend son heure');
  // rawU ≥ 1 + rowBias : le settle se juge au TEMPS BRUT par rang — le clamp pre(1)=1 ne gèle jamais
  frame(ov, 500 + 101);
  const c2 = byKey(frame(ov, 500 + 120));
  assert.equal(c2[K[0]].u.anim, undefined, 'rang 0 settlé À SON heure (rawU ≥ 1 + rowBias 0)');
  assert.equal(c2[K[0]].data[2], 10, 'rang 0 rebaké à b');
  assert.ok(c2[K[1]].u.anim && c2[K[2]].u.anim, 'rangs 1-2 encore en vol (rawU < 1 + rowStag·rang) — la cascade vaut aussi pour pre');
  // rang 1 : rawU ≥ 1,275 (t = 627,5) ; rang 2 : rawU ≥ 1,55 (t = 655)
  frame(ov, 629); frame(ov, 640);
  frame(ov, 656);
  const c3 = byKey(frame(ov, 662));
  assert.ok(K.every((k) => c3[k].u.anim === undefined), 'settlés en cascade (le seuil au rawU + rowBias, plus jamais 1 ≥ 1+stag·(n−1))');
  assert.ok(K.every((k) => c3[k].data[2] === 10), 'rebake à b (les rangs plus jamais gelés hors-cible)');
  assert.equal(ov.needsFrames(), false, 'REPOS = 0 rAF (le rAF perpétuel du finding est mort)');
});

// octet alpha du fill packé (rgbaToLE : u32 LE, a = bits 24..31) — instance `inst`
const fillAlpha = (call, inst = 0) => new Uint32Array(call.data.buffer)[inst * 10 + 5] >>> 24; // T7.d #10 : stride shape 9→10

test('AN-11 : opacité ANIMÉE — couleurs foldées à 1 (VISIBLE + pickable en vol), settle re-folde (purge r3 T5.c HIGH)', () => {
  // P1 périodique : throb — pré-fix le fold posait alpha 0 ⇒ invisible À JAMAIS
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([dot({ at: AT, r: C(4), opacity: G('throb', []), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  const c0 = frame(ov, 1000);
  assert.equal(fillAlpha(c0[0]), 255, 'fill packé à opacité 1 — animA = clamp(K·c) porte la courbe (canal MULTIPLICATIF) ; fillA ≠ 0 ⇒ hitInstance re-picke (§8 repos)');
  assert.equal(c0[0].u.anim[0], packSel(ANIM_CH.alpha, ANIM_KIND.throb, ANIM_EASE.linear));
  assert.equal(c0[0].u.anim[1], 1, 'K = 1 (P1)');
  // P3 fin : 0,5·ramp(100 ms) — vol foldé 1 (K = 0,5), settle re-folde l'opacité NATURELLE
  const ov2 = createFluxSceneOverlay(HOSTS);
  ov2.setPlan(mkPlan([dot({ at: AT, r: C(4), opacity: M(C(0.5), '*', G('ramp', [D(100)])), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  const d0 = frame(ov2, 0);
  assert.equal(fillAlpha(d0[0]), 255, 'en vol : couleurs à 1');
  assert.equal(d0[0].u.anim[1], 0.5, 'K = 0,5 — animA(u=1) = clamp(0,5) ≡ le fold du settle (continuité EXACTE)');
  frame(ov2, 101);
  const d2 = frame(ov2, 120);
  assert.equal(d2[0].u.anim, undefined, 'settlé : plus de slot');
  assert.equal(fillAlpha(d2[0]), 128, 'settle-rebake : fold NATUREL 0,5·genBase(1) → 128 — pick exact');
  assert.equal(ov2.needsFrames(), false, 'repos');
  // T6R.d d4 (FLIP B10) : sweep-sur-opacité ADMIS — le départ voyage en TERME DE
  // BASE (fa[14] = animMeta.z) : en vol couleurs foldées 1 + animA = clamp(0,2+0,7·c) ;
  // au settle, refold NATUREL à b (continuité clamp(0,2+0,7·1) = 0,9 EXACTE).
  const ov3 = createFluxSceneOverlay(HOSTS);
  ov3.setPlan(mkPlan([dot({ at: AT, r: C(4), opacity: G('sweep', [{ p: 'pair', a: C(0.2), b: C(0.9) }, D(300)]), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  const e0 = frame(ov3, 0);
  assert.ok(e0[0].u.anim, 'sweep-sur-opacité : slot PRÉSENT (d4)');
  assert.equal(fillAlpha(e0[0]), 255, 'en vol : couleurs à 1 (animA porte base + K·c en entier)');
  assert.ok(Math.abs(e0[0].u.anim[14] - 0.2) < 1e-6, 'fa[14] = baseA = 0,2 (animMeta.z)');
  assert.ok(Math.abs(e0[0].u.anim[1] - 0.7) < 1e-6, 'K = 0,7');
  frame(ov3, 301);
  const e2 = frame(ov3, 320);
  assert.equal(e2[0].u.anim, undefined, 'settlé : plus de slot');
  assert.equal(fillAlpha(e2[0]), Math.round(255 * 0.9), 'settle-refold NATUREL : 0,9·255 — pick exact, continuité clamp(base+K·1)=b');
});

test('AN-12 : éphémères BATCHÉS étagés dans le TEMPS (c2.b) — settle PER-RANGÉE par sentinelle, replay au respawn (purge r3 T5.c HIGH)', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    { t: 'dot', parent: -1, key: null, when: null, count: null, props: { at: { p: 'coord', x: { p: 'self', f: 'x' }, y: { p: 'self', f: 'y' }, space: 'neutral' }, r: G('sweep', [{ p: 'pair', a: C(2), b: C(10) }, D(100)]), fill: { p: 'color', v: 0xffffffff }, life: D(300) } },
  ], {
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
  }), F8, 8);
  frame(ov, 900);
  const rt = ov.input();
  const click = () => { rt.pointerDown(50, 50); rt.pointerUp(50, 50); };
  click(); frame(ov, 1000); // A née à 1000 (rangée 0)
  click(); const c1 = frame(ov, 1050); // B née à 1050 (rangée 1)
  // c2.b : UN draw batché count-2 — l'identité per-instance en rows/ib, l'HORLOGE au
  // kernel (stream a_t0 = bornMs_j − t0Ref ; slot.z = u du référent, slot.w = msInv)
  assert.equal(c1.length, 1, 'BATCHÉ : un seul draw pour les deux instances (c2.b)');
  assert.equal(c1[0].count, 2);
  assert.deepEqual([...c1[0].u.t0], [0, 50], 'stream a_t0 : offsets bornMs − t0Ref (A = référence, B = +50 ms)');
  assert.ok(Math.abs(c1[0].u.anim[2] - 0.5) < 1e-9, 'slot.z = u BRUT du référent ((1050−1000)/100)');
  assert.ok(Math.abs(c1[0].u.anim[3] - 0.01) < 1e-9, 'slot.w = msInv (1/100, f32) — le kernel dérive clock_j = z − w·a_t0');
  assert.equal(c1[0].data[2], 2, 'case A côté a');
  assert.equal(c1[0].data[12], 2, 'case B côté a (T7.d #10 stride 10, inst 1 hw @ 12)');
  // t=1116 : A MÛRE (âge 116 ≥ ms 100) — marque + pending ; B vole (âge 66). Le slot
  // n'est JAMAIS clampé CPU : clock_A = 1,16 tient c(1) au kernel (continuité), clock_B = 0,66.
  const c2 = frame(ov, 1116);
  assert.ok(Math.abs(c2[0].u.anim[2] - 1.16) < 0.01, 'z BRUT (jamais clampé) : les cadettes dérivent LEUR clock du même z');
  // t=1132 : rebake drainé — case A au genBase + SENTINELLE ; B vole encore (per-case)
  const c3 = frame(ov, 1132);
  assert.equal(c3.length, 1, 'le batch ne se FRAGMENTE pas au settle partiel');
  assert.equal(c3[0].u.t0[0], -1, 'SENTINELLE t0s = −1 : la rangée settlée est NEUTRE au kernel (animDelta 0 / animAlpha 1) — jamais genBase + K·c(1)');
  assert.equal(c3[0].u.t0[1], 50, 'B garde son offset');
  assert.equal(c3[0].data[2], 10, 'case A rebakée à b (pick exact)');
  assert.equal(c3[0].data[12], 2, 'case B au DÉPART (le bake per-case ne force pas les cadettes)');
  assert.ok(c3[0].u.anim, 'le slot VIT tant qu\'UNE rangée vole');
  // B settle À SON heure
  frame(ov, 1151);
  const c4 = frame(ov, 1167);
  assert.equal(c4[0].data[12], 10, 'B rebakée à b à SON heure');
  assert.equal(c4[0].u.anim, undefined, 'TOUTES settlées : plus de slot (l\'attache anim skip all-rows)');
  assert.equal(c4[0].u.t0, undefined, 'plus de stream t0 : pipeline LEGACY (byte-stable au repos)');
  // REPLAY : A/B meurent (life 300) ; C respawn (rangée recyclée, bornMs NEUF) REJOUE
  click(); const c5 = frame(ov, 1400);
  assert.equal(c5.length, 1, 'C seule (A morte à 1300, B à 1350)');
  assert.equal(c5[0].count, 1);
  assert.equal(c5[0].data[2], 2, 'C part du côté a — la marque de la rangée morte est PURGÉE (réconciliation wrapper), pas de sentinelle héritée');
  assert.ok(c5[0].u.anim, 'C vole');
  assert.equal(c5[0].u.anim[2], 0, 'clock 0 : la naissance de C (t0Ref = SON bornMs)');
});

test('AN-C2B-1 : latch batché sous STAGGER hérité — le spread est SACRIFIÉ (slot.w = msInv, dropped compté au pack)', () => {
  // le stagger d'un batché ne peut pas voyager (slot.w est PRIS par msInv) — et il
  // était DÉJÀ inerte sur les draws per-instance count-1 (f32(i) = 0) : zéro régression.
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    { t: 'group', parent: -1, key: null, when: null, count: null, props: { stagger: C(0.5) } },
    { t: 'dot', parent: 0, key: null, when: null, count: null, props: { at: { p: 'coord', x: { p: 'self', f: 'x' }, y: { p: 'self', f: 'y' }, space: 'neutral' }, r: G('sweep', [{ p: 'pair', a: C(2), b: C(8) }, D(200)]), fill: { p: 'color', v: 0xffffffff }, life: D(5000) } },
  ], {
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'nodes', nodes: [0] }] }],
  }), F8, 8);
  frame(ov, 100);
  const rt = ov.input();
  rt.pointerDown(60, 60); rt.pointerUp(60, 60);
  frame(ov, 1000);
  const c0 = frame(ov, 1040);
  const dd = c0.find((c) => c.u.anim);
  assert.ok(dd, 'le dot du latch vole');
  assert.deepEqual([...dd.u.t0], [0], 'batché singleton (rows[0])');
  assert.ok(Math.abs(dd.u.anim[3] - 1 / 200) < 1e-9, 'slot.w = msInv (f32) — JAMAIS le stagger hérité (0,5 sacrifié-compté)');
  assert.ok(Math.abs(dd.u.anim[2] - 0.2) < 1e-6, 'z = (1040−1000)/200 (f32)');
});

test('AN-C2B-2 : batché × coord DATA animée — le K du slot se convertit ×view.sx (unit) dans le bras batché', () => {
  // le scope gap consigné à la réparation T5C-unit-sx (le bras batché duplique la
  // séquence unit du solo — ce test est son tueur côté batché) : sweep sur @x d'une
  // coord space 'data' ⇒ dataUnit 1, K slot = k·(b−a)·view.sx au render.
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    { t: 'dot', parent: -1, key: null, when: null, count: null, props: { at: { p: 'coord', x: G('sweep', [{ p: 'pair', a: C(2), b: C(5) }, D(100)]), y: F(0), space: 'data' }, r: C(4), fill: { p: 'color', v: 0xffffffff }, life: D(5000) } },
  ], {
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
  }), F8, 8);
  frame(ov, 900);
  const rt = ov.input();
  rt.pointerDown(50, 50); rt.pointerUp(50, 50);
  frame(ov, 1000);
  const c0 = frame(ov, 1040);
  assert.ok(c0[0].u.t0, 'batché (une coord data animée FINIE est fin-pure — ephBatchAnimOK)');
  assert.equal(c0[0].u.anim[1], 30, 'K slot = (5−2) × view.sx = 30 (la conversion data→px du bras batché)');
  assert.ok(Math.abs(c0[0].u.anim[3] - 1 / 100) < 1e-9, 'msInv intact à côté');
});

test('AN-C2B-4 : 4 progs (cap 3) — le prog DROPPÉ n\'empoisonne pas la sentinelle (purge streak-c2-r1 A HIGH)', () => {
  // 4 courbes finies transportables sur un pool (@x, @y, r, opacity) : le cap 3 slots
  // droppe la 4ᵉ À VIE (rang de transport FIGÉ — jamais de promotion). PRÉ-purge :
  // l'intersection sentinelle itérait TOUS les progs et le ref jamais-marqué la
  // tuait (break → null) ⇒ les rangées settlées re-prenaient K·c(1) sur du genBase
  // (DOUBLE sur chaque canal actif). POST : un ref sans AUCUNE marque est ignoré.
  const SELF = (f) => ({ p: 'self', f });
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    { t: 'dot', parent: -1, key: null, when: null, count: null, props: {
      at: { p: 'coord', x: M(SELF('x'), '+', G('sweep', [{ p: 'pair', a: C(0), b: C(30) }, D(100)])), y: M(SELF('y'), '+', G('sweep', [{ p: 'pair', a: C(0), b: C(-20) }, D(100)])), space: 'neutral' },
      r: G('sweep', [{ p: 'pair', a: C(2), b: C(10) }, D(100)]),
      opacity: M(C(0.5), '*', G('ramp', [D(100)])),
      fill: { p: 'color', v: 0xffffffff }, life: D(5000) } },
  ], {
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
  }), F8, 8);
  frame(ov, 900);
  const rt = ov.input();
  const click = () => { rt.pointerDown(50, 50); rt.pointerUp(50, 50); };
  click(); frame(ov, 1000); // A née (rangée 0)
  click(); const c1 = frame(ov, 1050); // B née (rangée 1)
  assert.equal(c1.length, 1, 'batché count-2');
  assert.ok(c1[0].u.anim, 'slots vivants');
  assert.equal(c1[0].u.anim[8] !== 0 || c1[0].u.anim[4] !== 0, true, 'au plus 3 slots écrits (le cap tient — le 4ᵉ prog est droppé-compté au pack)');
  frame(ov, 1116); // A mûre (tous les slots ÉCRITS : maxMs 100) — marques posées
  const c2 = frame(ov, 1132); // drain → repack
  assert.equal(c2[0].u.t0[0], -1, 'SENTINELLE posée MALGRÉ le prog droppé (pré-purge : intersection empoisonnée → 0, la rangée settlée DOUBLAIT sur x/y/r)');
  assert.equal(c2[0].u.t0[1], 50, 'B vole avec son offset');
  assert.ok(c2[0].u.anim, 'le slot vit (B vole)');
});

test('AN-C2B-5 : rangée SPLITTÉE (effet inst) d\'un nœud batchable — JAMAIS de marques partielles ; la résorption à l\'expiration rattrape le settle (purge streak-c2-r1 A MEDIUM)', () => {
  // 2 courbes finies de durées ≠ (r 100 ms, opacity 200 ms) : le solo historique
  // marquait PER-SLOT à des heures différentes — une rangée splittée par un effet
  // inst gagnait la marque du COURT sans celle du LONG ⇒ au re-batch, sentinelle
  // impossible + case genBase + slot vivant = DOUBLE du court. POST-purge : le solo
  // d'un nœud batchable ne marque JAMAIS (le slot tient c(1), affiché genBase-exact) ;
  // l'expiration de l'effet inst sale l'éphémère (re-batch) et le settle batché
  // rattrape TOUT à la maturité totale.
  // déclencheurs SÉPARÉS (leçon sonde : deux events 'click' créaient un bounce PANE
  // parasite au 1er click — un slot mangé, le slot r droppé au cap ⇒ test aveugle) :
  // click → pool ; hover → bounce (le hit de survol EST l'instance : cible inst nette).
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    { t: 'dot', parent: -1, key: null, when: null, count: null, props: {
      at: { p: 'coord', x: { p: 'self', f: 'x' }, y: { p: 'self', f: 'y' }, space: 'neutral' },
      r: G('sweep', [{ p: 'pair', a: C(2), b: C(10) }, D(100)]),
      opacity: M(C(0.5), '*', G('ramp', [D(200)])),
      fill: { p: 'color', v: 0xffffffff }, life: D(60000) } },
  ], {
    events: [
      { on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] },
      { on: { e: 'host', name: 'hover' }, do: [{ a: 'effect', fx: 'bounce', target: null, props: { over: D(600) } }] },
    ],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
  }), F8, 8);
  frame(ov, 900);
  const rt = ov.input();
  const click = () => { rt.pointerDown(50, 50); rt.pointerUp(50, 50); };
  click(); frame(ov, 1000); // A née (1000), batchée singleton
  rt.pointerMove(51, 50);
  frame(ov, 1020); // hover sur A → bounce inst posé (expire 1620) — le split attend le PROCHAIN repack de l'op (sémantique c2.a : la défense mask/targetRow sert l'effet entre-temps)
  click(); frame(ov, 1050); // B née (dirtyEph → repack) : le split se MATÉRIALISE — A solo, B batchée
  const byKey = (calls) => Object.fromEntries(calls.map((c) => [c.u.streamKey, c]));
  const c1 = byKey(frame(ov, 1070));
  assert.ok(c1['flux:0:0:0'], 'A splittée SOLO (split-on-target)');
  assert.ok(c1['flux:0:B:0'], 'B batchée singleton');
  const sels = [0, 4, 8].map((o) => c1['flux:0:0:0'].u.anim[o]);
  assert.equal(sels.filter((x) => x !== 0).length, 3, 'les 3 slots de A vivent (bounce + r + opacity — aucun droppé au cap)');
  frame(ov, 1116); // le slot COURT de A (r, 100 ms) dépasse u=1 — PRÉ-purge : marque partielle posée → rebake genBase
  const c2 = byKey(frame(ov, 1150));
  assert.equal(c2['flux:0:0:0'].data[2], 2, 'A reste CÔTÉ A (aucune marque du solo batchable — pré-purge : 10 au genBase + slot r vivant = double kernel)');
  assert.ok(c2['flux:0:0:0'].u.anim, 'ses slots tiennent c(1) — affiché genBase-exact pendant l\'effet');
  // expiration du bounce à 1620 (cible inst ⇒ dirtyEph → re-batch) puis maturité TOTALE
  frame(ov, 1700); // le scan batché marque r ET opacity ENSEMBLE (âges 700/650 ≥ maxMs 200)
  const c3 = byKey(frame(ov, 1720));
  const batched = c3['flux:0:B:0'];
  assert.ok(batched && !c3['flux:0:0:0'], 'A RÉSORBÉE dans le batch (l\'expiration inst sale l\'éphémère)');
  assert.equal(batched.count, 2, 'A + B re-mergées');
  assert.equal(batched.u.t0, undefined, 'settle TOTAL : plus de stream t0 (anim éteinte, legacy)');
  assert.equal(batched.u.anim, undefined, 'plus un slot');
  assert.equal(batched.data[2], 10, 'case A au genBase (pick exact — le settle batché a rattrapé la rangée splittée)');
  assert.equal(batched.data[12], 10, 'case B au genBase');
  assert.equal(fillAlpha(batched), 128, 'opacité naturelle re-foldée (0,5)');
});

test('AN-C2B-6 : effet PANE × 3 gens au cap — le gen ÉVINCÉ du render mûrit AVEC ses frères, jamais gelé (purge streak-c2-r2 A HIGH)', () => {
  // le budget si du render est PARTAGÉ effets+gens (les transitoires d'abord, loi §4) :
  // un shake pane évince le 3e gen (r) de l'ÉCRITURE pendant que @x/@y mûrissent.
  // PRÉ-purge-r2 : r ne marquait jamais → la sentinelle (posée sur @x∩@y) verrouillait
  // son ripeness à VIE → r GELÉ côté a (2) même après l'expiration. POST : la maturité
  // et les marques suivent la population du PACK (an.slots entier) — r saute au genBase
  // au rebake (le comportement établi du drop-compté), la sentinelle est LÉGITIME.
  const SELF = (f) => ({ p: 'self', f });
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    { t: 'dot', parent: -1, key: null, when: null, count: null, props: {
      at: { p: 'coord', x: M(SELF('x'), '+', G('sweep', [{ p: 'pair', a: C(0), b: C(30) }, D(100)])), y: M(SELF('y'), '+', G('sweep', [{ p: 'pair', a: C(0), b: C(-20) }, D(100)])), space: 'neutral' },
      r: G('sweep', [{ p: 'pair', a: C(2), b: C(10) }, D(100)]),
      fill: { p: 'color', v: 0xffffffff }, life: D(60000) } },
  ], {
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }, { a: 'effect', fx: 'shake', target: null, props: { over: D(600) } }] }],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
  }), F8, 8);
  frame(ov, 900);
  const rt = ov.input();
  rt.pointerDown(50, 50); rt.pointerUp(50, 50);
  const c0 = frame(ov, 1000); // A née + shake pane (expire 1600) : slots render = [shake, @x, @y] — r ÉVINCÉ
  assert.ok(c0[0].u.anim, 'slots vivants (shake + 2 gens)');
  frame(ov, 1116); // âge 116 ≥ maxMs 100 (du PACK-set entier) : les TROIS refs marquent ENSEMBLE
  const c2 = frame(ov, 1132); // drain → repack
  assert.equal(c2[0].u.t0[0], -1, 'sentinelle LÉGITIME (les 3 refs marqués — la rangée est entièrement settled)');
  assert.equal(c2[0].data[2], 10, 'case r au genBase (pré-purge-r2 : 2 GELÉ À VIE — r jamais mûr sous la sentinelle)');
  assert.equal(c2[0].data[0], 80, 'case @x au genBase (50 + 30)');
  frame(ov, 1700); // shake expiré (1600) — repos
  const c3 = frame(ov, 1720);
  assert.equal(c3[0].u.anim, undefined, 'repos total (plus d\'effet, tous settled)');
  assert.equal(c3[0].data[2], 10, 'r RESTE au genBase (le gel est mort)');
});

test('AN-C2B-3 : batché MULTI-SLOTS (ms ≠) — la maturité de rangée = MAX des durées, les marques tombent ENSEMBLE', () => {
  // la sentinelle est UNIQUE par rangée (un seul stream a_t0) : marquer un ref avant
  // l'autre poserait la sentinelle pendant que le slot long vole — le settle attend
  // le slot le PLUS LONG, et le slot court TIENT c(1) au kernel entre-temps (clamp fin).
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    { t: 'dot', parent: -1, key: null, when: null, count: null, props: { at: { p: 'coord', x: { p: 'self', f: 'x' }, y: { p: 'self', f: 'y' }, space: 'neutral' }, r: G('sweep', [{ p: 'pair', a: C(2), b: C(10) }, D(100)]), opacity: M(C(0.5), '*', G('ramp', [D(200)])), fill: { p: 'color', v: 0xffffffff }, life: D(5000) } },
  ], {
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
  }), F8, 8);
  frame(ov, 900);
  const rt = ov.input();
  rt.pointerDown(50, 50); rt.pointerUp(50, 50);
  frame(ov, 1000); // née à 1000
  frame(ov, 1116); // slot r (100 ms) dépassé — mais ramp (200 ms) vole : PAS de marque
  const c1 = frame(ov, 1130);
  assert.equal(c1[0].data[2], 2, 'PAS de rebake précoce : la maturité attend le slot le PLUS LONG');
  assert.ok(c1[0].u.anim, 'les slots vivent');
  assert.equal(c1[0].u.t0[0], 0, 'pas de sentinelle en vol');
  frame(ov, 1210); // mûre (210 ≥ 200) : les DEUX refs marqués ensemble
  const c2 = frame(ov, 1220);
  assert.equal(c2[0].u.anim, undefined, 'settle TOTAL : les deux programmes éteints ensemble');
  assert.equal(c2[0].data[2], 10, 'r au genBase');
  assert.equal(fillAlpha(c2[0]), 128, 'opacité NATURELLE re-foldée aux couleurs (0,5 → 128)');
});

test('AN-12b : latch RE-ARMÉ — le re-fire re-base bornMs ⇒ la courbe finie REJOUE (purge r3 T5.c, volet replay)', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    { t: 'dot', parent: -1, key: null, when: null, count: null, props: { at: { p: 'coord', x: { p: 'self', f: 'x' }, y: { p: 'self', f: 'y' }, space: 'neutral' }, r: G('sweep', [{ p: 'pair', a: C(2), b: C(10) }, D(100)]), fill: { p: 'color', v: 0xffffffff }, life: D(5000) } },
  ], {
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'nodes', nodes: [0] }] }],
  }), F8, 8);
  frame(ov, 100);
  const rt = ov.input();
  rt.pointerDown(60, 60); rt.pointerUp(60, 60);
  const c0 = frame(ov, 2000);
  assert.equal(c0[0].data[2], 2, 'naissance : côté a');
  frame(ov, 2101);
  const c1 = frame(ov, 2117);
  assert.equal(c1[0].data[2], 10, 'settlée à b');
  assert.equal(c1[0].u.anim, undefined);
  // RE-FIRE : le latch singleton ré-arme (scene-events:530 — bornMs re-basé) : le t0
  // du settle ne matche plus ⇒ la rangée REJOUE (réconciliation wrapper au repack dirtyEph)
  rt.pointerDown(60, 60); rt.pointerUp(60, 60);
  const c2 = frame(ov, 2200);
  assert.equal(c2[0].data[2], 2, 'REPLAY : re-bakée côté a (pré-fix : genRef hanté ⇒ gelée à 10 pour toujours)');
  assert.ok(c2[0].u.anim, 'le slot re-vit');
  assert.equal(c2[0].u.anim[2], 0, 'clock re-parti de 0 (t0 = le re-fire)');
  frame(ov, 2301);
  assert.equal(frame(ov, 2317)[0].data[2], 10, 're-settle : le cycle re-converge (rebake à b)');
});

test('AN-13 : setPlan(null) / dispose EN PLEIN VOL — le compositeur s\'éteint (purge r3 T5.c MEDIUM)', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([dot({ at: AT, size: G('throb', []), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  frame(ov, 100);
  assert.equal(ov.needsFrames(), true, 'périodique vif');
  ov.setPlan(null, F8, 8);
  assert.equal(ov.needsFrames(), false, 'scène VIDÉE = plus une frame (pré-fix : rAF à vide pour TOUJOURS)');
  // dispose pendant un settle PENDING (le terme settlePending aussi)
  const ov2 = createFluxSceneOverlay(HOSTS);
  ov2.setPlan(mkPlan([dot({ at: AT, size: G('sweep', [{ p: 'pair', a: C(2), b: C(10) }, D(100)]), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  frame(ov2, 0);
  frame(ov2, 150); // marque le settle — settlePending NON drainé
  assert.equal(ov2.needsFrames(), true, 'pending vif');
  ov2.dispose();
  assert.equal(ov2.needsFrames(), false, 'dispose = extinction (settlePending/animLive/settled/springs purgés)');
  // la re-matérialisation après null repart PROPRE (époque re-posée)
  ov.setPlan(mkPlan([dot({ at: AT, size: G('ramp', [D(100)]), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  const c = frame(ov, 9000);
  assert.equal(c[0].u.anim[2], 0, 'époque RE-POSÉE au premier battement post-null (jamais un temps hérité)');
});

test('AN-14 : deux effets INST sur un même draw — targetRow UNIQUE, le conflit DROPPE+COMPTÉ, même-instance cumule (purge r3-A T5.b MEDIUM)', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  const plan = mkPlan([
    dot({ at: AT, r: C(6), fill: { p: 'color', v: 0xffffffff } }),
  ], {
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'effect', fx: 'bounce', target: null, props: { over: D(400) } }] }],
  });
  ov.setPlan(plan, F8, 8);
  frame(ov, 50);
  const rt = ov.input();
  // hit barre 1 (px 10, 300−20) puis barre 3 (px 30, 300−40) — deux instances DISTINCTES du même draw count=8
  rt.pointerDown(10, 280); rt.pointerUp(10, 280);
  frame(ov, 100);
  const before = ov.counters().animDropped;
  rt.pointerDown(30, 260); rt.pointerUp(30, 260);
  const c1 = frame(ov, 200);
  const fa = c1[0].u.anim;
  assert.equal(fa[12], 1, 'targetRow = la PREMIÈRE instance frappée (premier-arrivé gagne — pré-fix : écrasée par la 2ᵈᵉ)');
  assert.equal(fa[13], 0b1, 'mask : le slot 0 seul est ciblé');
  assert.equal(fa[4], 0, 'le 2ᵉ effet en CONFLIT ne pose PAS de slot (sel 0)');
  assert.equal(ov.counters().animDropped, before + 1, 'le conflit est COMPTÉ (jamais silencieux)');
  // MÊME instance re-frappée : pas un conflit — les deux slots cumulent sur la rangée
  const ov2 = createFluxSceneOverlay(HOSTS);
  ov2.setPlan(plan, F8, 8);
  frame(ov2, 50);
  const rt2 = ov2.input();
  rt2.pointerDown(10, 280); rt2.pointerUp(10, 280);
  frame(ov2, 100);
  rt2.pointerDown(10, 280); rt2.pointerUp(10, 280);
  const c2 = frame(ov2, 200);
  const fb = c2[0].u.anim;
  assert.equal(fb[12], 1, 'même instance : targetRow stable');
  assert.equal(fb[13], 0b11, 'les DEUX slots gated sur la rangée (cumul légal)');
  assert.ok(fb[0] !== 0 && fb[4] !== 0, 'deux bounces vivants (le drop ne vise QUE le conflit inter-instances)');
});

test('AN-15 : path rempli MULTI-ancres — rot animé ADMIS aux DEUX draws (borne de synchronie LEVÉE T7.c #4), translate x SYNC aux deux', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  // T7.c #4 : le kernel seg porte un pivot PER-INSTANCE (i_anchor) ⇒ le contour tourne
  // chaque ancre autour de SON pivot en SYNC avec le fill mesh (r5-A/d3 : borne levée).
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    { t: 'path', parent: -1, key: null, when: null, count: null, props: { d: { p: 'path', cmds }, at: { p: 'coord', x: { p: 'bar', dx: 0 }, y: C(100), space: 'data' }, fill: { p: 'color', v: 0x8844ffff }, rotate: G('throb', []) } },
  ]), F8, 8);
  const c0 = frame(ov, 100);
  const mesh0 = c0.find((c) => c.k === 'mesh');
  const seg0 = c0.find((c) => c.k === 'seg');
  assert.ok(mesh0 && seg0, 'fill ⇒ mesh + contour auto seg');
  assert.ok(mesh0.u.anim, 'rot animé ADMIS au mesh multi-ancre (borne levée)');
  assert.ok(seg0.u.anim, 'ET au contour seg (i_anchor per-instance ⇒ chaque ancre son pivot)');
  assert.equal(mesh0.u.anim[0], seg0.u.anim[0], 'même sel rot : fill+contour SYNC');
  // contrôle POSITIF : translate x — les DEUX kernels le portent (KCH.mesh∩seg ⊇ {4,5}),
  // le contour SUIT le fill (la loi de sync qui a motivé le retrait de rot)
  const ov2 = createFluxSceneOverlay(HOSTS);
  ov2.setPlan(mkPlan([
    { t: 'path', parent: -1, key: null, when: null, count: null, props: { d: { p: 'path', cmds }, at: { p: 'coord', x: M({ p: 'bar', dx: 0 }, '+', G('wave', [G('sin'), C(2), D(1000)])), y: C(100), space: 'data' }, fill: { p: 'color', v: 0x8844ffff } } },
  ]), F8, 8);
  const c1 = frame(ov2, 100);
  const mesh1 = c1.find((c) => c.k === 'mesh');
  const seg1 = c1.find((c) => c.k === 'seg');
  assert.ok(mesh1.u.anim && seg1.u.anim, 'translate x : slot posé sur LES DEUX draws');
  assert.equal(mesh1.u.anim[0], packSel(ANIM_CH.x, ANIM_KIND.sin, ANIM_EASE.linear));
  assert.equal(mesh1.u.anim[0], seg1.u.anim[0], 'même sel — le contour SUIT le fill (translate SYNC)');
  assert.equal(mesh1.u.anim[1], seg1.u.anim[1], 'même K (×sx) — jamais une double-image en translate');
});

// ⚠ HARNAIS (INFO r6-A) : mockR garde la RÉFÉRENCE de u.anim — les draws EFFET-SEULEMENT
// d'une même frame partagent effScratch (le vrai renderer COPIE les 16 floats par draw,
// setAnim). Pour asserter PLUSIEURS draws effet-seulement d'une frame : copier au push.
function mockRCopy() {
  const calls = [];
  const grab = (k) => (cam, data, count, u) => calls.push({ k, data, count, u: { ...u, anim: u.anim ? Float32Array.from(u.anim) : undefined } });
  return { calls, drawSceneShapes: grab('shape'), drawSceneSegs: grab('seg'), drawSceneTex: grab('tex'), drawSceneMesh: (cam, v, vc, ii, c, u) => calls.push({ k: 'mesh', count: c, u: { ...u, anim: u.anim ? Float32Array.from(u.anim) : undefined } }) };
}
const frameC = (ov, ts, view = VIEW) => { ov.processInput(ts); const r = mockRCopy(); ov.render(r, {}, view); return r.calls; };

test('AN-16 : effet INST sur path — mono-barre = draw ENTIER (sync fill/contour), multi-barres = droppé+compté, pulse hors-kernel = slot LIBÉRÉ (purge r6-A)', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  // ① MONO-barre : path const-coord (1 ancre, contour ib = [-1,-1,-1]) — le bounce inst
  // du hit s'applique NON-gaté aux DEUX draws : le contour suit le fill D'UN BLOC
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    { t: 'path', parent: -1, key: null, when: null, count: null, props: { d: { p: 'path', cmds }, at: { p: 'coord', x: C(5), y: C(150), space: 'data' }, fill: { p: 'color', v: 0x8844ffff } } },
  ], {
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'effect', fx: 'bounce', target: null, props: { over: D(400) } }] }],
  }), F8, 8);
  frameC(ov, 50);
  const rt = ov.input();
  rt.pointerDown(50, 150); rt.pointerUp(50, 150); // hit DANS le fill (data 5×150 → px 50, 300−150)
  const c1 = frameC(ov, 100);
  const mesh1 = c1.find((c) => c.k === 'mesh');
  const seg1 = c1.find((c) => c.k === 'seg');
  assert.ok(mesh1.u.anim && seg1.u.anim, 'bounce inst : slot posé sur LES DEUX draws (pré-fix : seul le segment 0 du contour bougeait)');
  assert.equal(seg1.u.anim[13], 0, 'mono-barre : NON-gaté (mask 0 — le contour bouge d\'UN BLOC, sync avec le fill)');
  assert.equal(seg1.u.anim[12], -1, 'ni targetRow');
  assert.equal(mesh1.u.anim[0], seg1.u.anim[0], 'même sel bounce des deux côtés');
  // ② MULTI-barres : path per-barre — T6R.d d2 (FLIP du droppé-compté r6-A) : la barre
  // visée SORT en draws MONO-barre dédiés (split-on-target, matérialisé par le repack
  // fxOps de la POSE) : le fill ET le contour de LA barre bougent SYNC non-gatés ;
  // les groupés ne matchent plus (per-ib exact) ; ZÉRO drop.
  const ov3 = createFluxSceneOverlay(HOSTS);
  ov3.setPlan(mkPlan([
    { t: 'path', parent: -1, key: null, when: null, count: null, props: { d: { p: 'path', cmds }, at: { p: 'coord', x: { p: 'bar', dx: 0 }, y: C(150), space: 'data' }, fill: { p: 'color', v: 0x8844ffff } } },
  ], {
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'effect', fx: 'bounce', target: null, props: { over: D(400) } }] }],
  }), F8, 8);
  frameC(ov3, 50);
  const before = ov3.counters().animDropped;
  const rt3 = ov3.input();
  rt3.pointerDown(20, 150); rt3.pointerUp(20, 150); // hit le path de la barre 2 (px 10·2)
  const c3 = frameC(ov3, 100);
  const meshes3 = c3.filter((c) => c.k === 'mesh');
  const segs3 = c3.filter((c) => c.k === 'seg');
  assert.equal(meshes3.length, 2, 'd2 : le fill SPLITTE — groupé + solo de la barre visée');
  assert.equal(segs3.length, 2, 'd2 : le contour SPLITTE pareil');
  const mSolo = meshes3.find((c) => c.count === 1);
  const mGrp = meshes3.find((c) => c.count === 7);
  const sSolo = segs3.find((c) => c.u.anim);
  const sGrp = segs3.find((c) => !c.u.anim);
  assert.ok(mSolo && mGrp && sSolo && sGrp, 'les 4 draws (2 solos animés, 2 groupés inertes)');
  assert.ok(mSolo.u.anim, 'le fill SOLO porte le bounce');
  assert.equal(mSolo.u.anim[12], -1, 'NON-gaté (count-1 : le draw ENTIER est l\'instance)');
  assert.equal(sSolo.u.anim[12], -1, 'le contour SOLO mono-barre : non-gaté — SYNC avec le fill');
  assert.equal(mSolo.u.anim[0], sSolo.u.anim[0], 'même sel des deux côtés (la loi de sync)');
  assert.equal(mGrp.u.anim, undefined, 'le groupé ne matche plus (per-ib exact : la barre est sortie)');
  assert.equal(ov3.counters().animDropped, before, 'ZÉRO drop (le droppé-compté r6-A est mort pour ce cas)');
  // RÉSORPTION : l'expiry (over 400) sale l'op (fxOps) — les draws se re-groupent
  frameC(ov3, 600);
  const c3b = frameC(ov3, 620);
  assert.equal(c3b.filter((c) => c.k === 'mesh').length, 1, 'expiry : le fill re-groupé (count 8)');
  assert.equal(c3b.find((c) => c.k === 'mesh').count, 8);
  assert.equal(c3b.filter((c) => c.k === 'seg').length, 1, 'le contour re-groupé');
  // ③ pulse (half = shape-only §4) sur le path : slot LIBÉRÉ des deux côtés — pas brûlé
  const ov4 = createFluxSceneOverlay(HOSTS);
  ov4.setPlan(mkPlan([
    { t: 'path', parent: -1, key: null, when: null, count: null, props: { d: { p: 'path', cmds }, at: { p: 'coord', x: C(5), y: C(150), space: 'data' }, fill: { p: 'color', v: 0x8844ffff } } },
  ], {
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'effect', fx: 'pulse', target: null, props: { over: D(400) } }] }],
  }), F8, 8);
  frameC(ov4, 50);
  const before4 = ov4.counters().animDropped;
  const rt4 = ov4.input();
  rt4.pointerDown(50, 150); rt4.pointerUp(50, 150);
  const c4 = frameC(ov4, 100);
  assert.ok(c4.every((c) => c.u.anim === undefined), 'pulse hors-kernel (mesh/seg sans canal half) : AUCUN slot écrit — libéré');
  assert.equal(ov4.counters().animDropped, before4, 'scoping du design §4 : pas un débordement (pas de compteur per-frame)');
});

test('AN-17 : effet inst sur draw count==1 — l\'identité BARRE tient au tick (when:isLast ne fait plus sauter l\'effet — purge r8-A MEDIUM)', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    dot({ at: AT, r: C(5), fill: { p: 'color', v: 0xffffffff } }, { when: G('isLast') }),
  ], {
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'effect', fx: 'bounce', target: null, props: { over: D(400) } }] }],
  }), F8, 8);
  frame(ov, 50);
  const rt = ov.input();
  rt.pointerDown(70, 220); rt.pointerUp(70, 220); // hit le marqueur barre-live (barre 7 : px 70, 300−80)
  const c1 = frame(ov, 100);
  assert.equal(c1.length, 1, 'le marqueur isLast = 1 draw count=1');
  assert.ok(c1[0].u.anim, 'le bounce frappe l\'instance cliquée (barre 7)');
  // TICK : la dernière barre devient 8 — le marqueur isLast rend LA BARRE 8 (count=1, ib=[8])
  ov.advance([Float64Array.from([10, 20, 30, 40, 50, 60, 70, 80, 90])], 9);
  const c2 = frame(ov, 116, { ...VIEW, i1: 9 });
  assert.equal(c2.length, 1);
  assert.equal(c2[0].u.anim, undefined, 'l\'effet NE SAUTE PLUS : l\'identité inst = (op, row, BAR) — ib[0] rive la barre (pré-fix : le bounce frappait la barre 8, jamais cliquée)');
  // l'effet reste vif (t < 400) mais sa cible (barre 7) n'est plus rendue — inerte, propre
});

test('AN-18 : settle-rebake × scope PARTIEL même frame — freshOps s\'UNIT (l\'upload du rebake ne se perd plus — purge r10-A MEDIUM)', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    dot({ at: AT, size: G('sweep', [{ p: 'pair', a: C(6), b: C(24) }, D(300)]), fill: { p: 'color', v: 0xffffffff } }),
    dot({ at: { p: 'coord', x: { p: 'bar', dx: 0 }, y: C(200), space: 'data' }, r: M(G('hover', []), '+', C(4)), fill: { p: 'color', v: 0xff8800ff } }),
  ]), F8, 8);
  frame(ov, 0);
  frame(ov, 350); // op0 : rawU ≥ 1 — le settle est MARQUÉ (drain au prochain render)
  // hover sur op1 (barre 1 : px 10, 300−200) — le scope hover percute le drain
  const rt = ov.input();
  rt.pointerMove(10, 100);
  const c = frame(ov, 400);
  const byKey = Object.fromEntries(c.map((d) => [d.u.streamKey, d.u]));
  assert.equal(byKey['flux:0:0:0'].anim, undefined, 'op0 settlée : slot éteint');
  assert.equal(c.find((d) => d.u.streamKey === 'flux:0:0:0').data[2], 24, 'op0 rebakée à b dans les buckets');
  assert.equal(byKey['flux:0:0:0'].upload, undefined, 'UPLOAD PLEIN du rebake (pré-fix : le scope hover REMPLAÇAIT freshOps ⇒ skip ⇒ le GPU re-servait le côté a, pick ≠ paint PERSISTANT)');
  assert.equal(byKey['flux:1:0:0'].upload, undefined, 'op1 hover-repackée : upload plein aussi (l\'union porte les deux)');
  // steady suivante : tout re-sert en skip (freshOps vidé en fin de render — zéro report)
  const c2 = frame(ov, 416);
  assert.ok(c2.every((d) => d.u.upload === 'skip'), 'steady : skip intégral (aucun re-upload fantôme)');
});

test('AN-19 : path rempli × gen FINI à travers le settle — les DEUX frères écrivent leur slot à LA frame du settle (jamais une frame de tear — purge r12-A MEDIUM)', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    { t: 'path', parent: -1, key: null, when: null, count: null, props: { d: { p: 'path', cmds }, at: { p: 'coord', x: M({ p: 'bar', dx: 0 }, '+', G('sweep', [{ p: 'pair', a: C(0), b: C(3) }, D(300)])), y: C(150), space: 'data' }, fill: { p: 'color', v: 0x8844ffff } } },
  ]), F8, 8);
  const byK = (calls) => ({ mesh: calls.find((c) => c.k === 'mesh'), seg: calls.find((c) => c.k === 'seg') });
  const c0 = byK(frame(ov, 0));
  assert.ok(c0.mesh.u.anim && c0.seg.u.anim, 'en vol : slot des DEUX (translate x sync — AN-15)');
  const cMid = byK(frame(ov, 250));
  assert.ok(Math.abs(cMid.mesh.u.anim[2] - cMid.seg.u.anim[2]) < 1e-12, 'mi-vol : même clock');
  // LA frame du settle (rawU ≥ 1) : la marque est DIFFÉRÉE — les deux frères écrivent
  // leur slot clock≥1 (le shader peint c(1)=1 = côté b des DEUX côtés, SYNC)
  const cSettle = byK(frame(ov, 400));
  assert.ok(cSettle.mesh.u.anim, 'fill mesh : slot à la frame du settle');
  assert.ok(cSettle.seg.u.anim, 'contour seg : slot AUSSI (pré-fix : la marque du fill le faisait sauter ⇒ octets côté a = double-image pleine amplitude UNE frame)');
  assert.equal(cSettle.mesh.u.anim[0], cSettle.seg.u.anim[0], 'même sel');
  assert.ok(cSettle.mesh.u.anim[2] >= 1 && cSettle.seg.u.anim[2] >= 1, 'clock ≥ 1 des deux (peint = côté b, sync)');
  // frame suivante : rebake drainé — plus un slot, octets au settle des deux côtés
  const cAfter = byK(frame(ov, 450));
  assert.equal(cAfter.mesh.u.anim, undefined, 'rebakée : fill sans slot');
  assert.equal(cAfter.seg.u.anim, undefined, 'contour sans slot (re-sync durable)');
  assert.equal(ov.needsFrames(), false, 'repos');
});

test('AN-T6RD-1 : SPRING-sur-opacity (d4) — base = k·from RUNTIME (fa[14] re-visée au tick), settle-refold à to', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  const OP01 = [Float64Array.from([0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.8])];
  ov.setPlan(mkPlan([dot({ at: { p: 'coord', x: { p: 'bar', dx: 0 }, y: C(5), space: 'data' }, r: C(4), opacity: G('spring', [F(0)]), fill: { p: 'color', v: 0xffffffff } })]), OP01, 8);
  const c0 = frame(ov, 3000);
  assert.equal(c0[0].u.anim, undefined, '1er état : immobile à la cible (from = to)');
  assert.equal(fillAlpha(c0[0]), Math.round(255 * 0.8), 'repos = genBase (0,8)');
  ov.advance([Float64Array.from([0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.3])], 8);
  const c1 = frame(ov, 3016);
  assert.ok(c1[0].u.anim, 'le vol repart (0,8 → 0,3)');
  assert.equal(fillAlpha(c1[0]), 255, 'en vol : couleurs foldées à 1');
  assert.ok(Math.abs(c1[0].u.anim[14] - 0.8) < 1e-6, 'fa[14] = k·from = 0,8 (RUNTIME)');
  assert.ok(Math.abs(c1[0].u.anim[1] - (-0.5)) < 1e-6, 'K = to − from = −0,5 (le vol DESCEND)');
  frame(ov, 3016 + 2000); // spring settle (ms analytique)
  const c2 = frame(ov, 3016 + 2100);
  assert.equal(c2[0].u.anim, undefined, 'settlé');
  assert.equal(fillAlpha(c2[0]), Math.round(255 * 0.3), 'refold à TO (0,3) — la continuité clamp(from + (to−from)·1) = to');
});

test('AN-T6RD-2 : sweep-sur-opacity BATCHÉ (d4 × c2.b) — la base voyage au bras batché, la sentinelle refolde b per-case', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    { t: 'dot', parent: -1, key: null, when: null, count: null, props: {
      at: { p: 'coord', x: { p: 'self', f: 'x' }, y: { p: 'self', f: 'y' }, space: 'neutral' },
      r: C(4), opacity: G('sweep', [{ p: 'pair', a: C(0.2), b: C(0.9) }, D(100)]),
      fill: { p: 'color', v: 0xffffffff }, life: D(60000) } },
  ], {
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
  }), F8, 8);
  frame(ov, 900);
  const rt = ov.input();
  const click = () => { rt.pointerDown(50, 50); rt.pointerUp(50, 50); };
  click(); frame(ov, 1000); // A née
  click(); const c1 = frame(ov, 1050); // B née — batché count-2
  assert.equal(c1.length, 1, 'batché (sweep-alpha est fin pur — ephBatchAnimOK)');
  assert.ok(Math.abs(c1[0].u.anim[14] - 0.2) < 1e-6, 'fa[14] = baseA au bras BATCHÉ');
  assert.equal(fillAlpha(c1[0], 0), 255, 'case A foldée à 1 en vol');
  assert.equal(fillAlpha(c1[0], 1), 255, 'case B foldée à 1 en vol');
  frame(ov, 1116); // A mûre
  const c2 = frame(ov, 1132);
  assert.equal(c2[0].u.t0[0], -1, 'sentinelle A');
  assert.equal(fillAlpha(c2[0], 0), Math.round(255 * 0.9), 'case A refoldée à b (0,9) — la sentinelle skip le slot alpha, l\'opacité naturelle re-folde');
  assert.equal(fillAlpha(c2[0], 1), 255, 'case B toujours foldée 1 (vole)');
  frame(ov, 1151);
  const c3 = frame(ov, 1167);
  assert.equal(c3[0].u.anim, undefined, 'repos total');
  assert.equal(fillAlpha(c3[0], 1), Math.round(255 * 0.9), 'B refoldée à b à SON heure');
});

test('AN-T6RD-3 : ROT-AUTOUR-ANCRE (d3/T7.c #4) — path MONO-ancre : rot animé ADMIS aux DEUX draws (i_anchor per-instance ≡ i_pos, sync) ; line : self-spin mode 0', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    { t: 'path', parent: -1, key: null, when: null, count: null, props: { d: { p: 'path', cmds }, at: { p: 'coord', x: C(3), y: C(100), space: 'data' }, fill: { p: 'color', v: 0x8844ffff }, rotate: G('throb', []) } },
  ]), F8, 8);
  const c0 = frame(ov, 100);
  const mesh0 = c0.find((c) => c.k === 'mesh');
  const seg0 = c0.find((c) => c.k === 'seg');
  assert.ok(mesh0.u.anim && seg0.u.anim, 'MONO-ancre : le slot rot vit sur LES DEUX draws (d3 — la purge r5-A levée)');
  assert.equal(mesh0.u.anim[0], packSel(ANIM_CH.rot, ANIM_KIND.throb, ANIM_EASE.linear));
  assert.equal(mesh0.u.anim[0], seg0.u.anim[0], 'même sel : les deux kernels tournent SYNC');
  assert.equal(seg0.u.segMode, 1, 'le contour est en MODE 1 (rot autour de i_anchor PER-INSTANCE)');
  assert.ok(Math.abs(seg0.data[6] - mesh0.insts[0]) < 1e-9 && Math.abs(seg0.data[7] - mesh0.insts[1]) < 1e-9, 'i_anchor (seg data [6][7]) ≡ i_pos du fill mesh (le même pivot px per-instance)');
  // LINE : self-spin — rot admis, PAS d'ancre (le VS tourne autour du milieu du segment)
  const ov2 = createFluxSceneOverlay(HOSTS);
  ov2.setPlan(mkPlan([
    { t: 'line', parent: -1, key: null, when: null, count: null, props: { at: { p: 'pair', a: { p: 'coord', x: C(1), y: C(50), space: 'data' }, b: { p: 'coord', x: C(6), y: C(120), space: 'data' } }, width: C(2), stroke: { p: 'color', v: 0xffffffff }, rotate: G('throb', []) } },
  ]), F8, 8);
  const c1 = frame(ov2, 100);
  const seg1 = c1.find((c) => c.k === 'seg');
  assert.ok(seg1.u.anim, 'line : rot animé ADMIS (KCH.seg += 6)');
  assert.ok(!seg1.u.segMode, 'pas de mode contour : MILIEU-du-segment (self-spin per-instance au VS)');
});

test('AN-T6RD-4 : path PER-BARRE (multi-ancres) — la BORNE DE SYNCHRONIE LEVÉE (T7.c #4) : rot ADMIS aux DEUX draws, chaque contour autour de SON i_anchor', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    { t: 'path', parent: -1, key: null, when: null, count: null, props: { d: { p: 'path', cmds }, at: { p: 'coord', x: { p: 'bar', dx: 0 }, y: C(100), space: 'data' }, fill: { p: 'color', v: 0x8844ffff }, rotate: G('throb', []) } },
  ]), F8, 8);
  const c0 = frame(ov, 100);
  const mesh0 = c0.find((c) => c.k === 'mesh');
  const seg0 = c0.find((c) => c.k === 'seg');
  assert.ok(mesh0.u.anim, 'multi-ancres : rot ADMIS au MESH (per-ancre via i_pos, jamais bridé)');
  assert.ok(seg0.u.anim, 'ET au SEG (i_anchor per-instance ⇒ chaque contour tourne autour de SON ancre)');
  assert.equal(mesh0.u.anim[0], seg0.u.anim[0], 'même sel rot : les DEUX kernels SYNC (jamais l\'un sans l\'autre)');
  assert.equal(seg0.u.segMode, 1, 'contour = mode 1 (rot autour de i_anchor)');
  // PER-INSTANCE : les segs de 2 ancres DIFFÉRENTES portent des i_anchor DIFFÉRENTS, chacun
  // ≡ l\'i_pos du fill mesh de SA barre (le pivot suit l\'ancre — LA borne levée).
  const nSegPerAnchor = seg0.count / mesh0.count; // 3 segs de contour par ancre (triangle)
  const a0x = seg0.data[6], a1x = seg0.data[nSegPerAnchor * 9 + 6]; // T7.d #10 : stride seg 8→9
  assert.ok(a0x !== a1x, 'i_anchor DISTINCT par ancre (chaque ancre son pivot)');
  assert.ok(Math.abs(a0x - mesh0.insts[0]) < 1e-9, 'i_anchor ancre 0 ≡ i_pos du fill mesh ancre 0');
  assert.ok(Math.abs(a1x - mesh0.insts[5]) < 1e-9, 'i_anchor ancre 1 ≡ i_pos du fill mesh ancre 1 (insts[5] : stride 5, 2e instance)');
});

test('AN-T6RD-5 (T7.c #4 fix, relecture A r1) : path REMPLI sous STAGGER + rot animé — rot DROPPÉ aux DEUX draws (phase per-segment du contour ≠ per-ancre du fill ⇒ déchirure évitée)', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    { t: 'group', parent: -1, key: null, when: null, count: null, props: { stagger: C(1) } },
    { t: 'path', parent: 0, key: null, when: null, count: null, props: { d: { p: 'path', cmds }, at: { p: 'coord', x: { p: 'bar', dx: 0 }, y: C(100), space: 'data' }, fill: { p: 'color', v: 0x8844ffff }, rotate: G('throb', []) } },
  ]), F8, 8);
  const c0 = frame(ov, 100);
  const mesh0 = c0.find((c) => c.k === 'mesh');
  const seg0 = c0.find((c) => c.k === 'seg');
  const rotSel = packSel(ANIM_CH.rot, ANIM_KIND.throb, ANIM_EASE.linear);
  assert.ok(!mesh0.u.anim || mesh0.u.anim[0] !== rotSel, 'stagger⊗rot⊗path-rempli : rot DROPPÉ au fill mesh (phase per-ancre ≠ celle du contour)');
  assert.ok(!seg0.u.anim || seg0.u.anim[0] !== rotSel, 'ET au contour seg (jamais le fill qui tourne seul = double-image + contour déchiré)');
});

test('AN-T6RD-6 (T7.c #4 fix A-r2) : path STROKE-SEUL (SANS fill mesh) sous STAGGER + rot animé — rot DROPPÉ au contour (la déchirure est une propriété du CONTOUR multi-segments, mesh ou pas)', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    { t: 'group', parent: -1, key: null, when: null, count: null, props: { stagger: C(1) } },
    { t: 'path', parent: 0, key: null, when: null, count: null, props: { d: { p: 'path', cmds }, at: { p: 'coord', x: { p: 'bar', dx: 0 }, y: C(100), space: 'data' }, stroke: { p: 'color', v: 0xff0000ff }, width: C(2), rotate: G('throb', []) } },
  ]), F8, 8);
  const c0 = frame(ov, 100);
  const mesh0 = c0.find((c) => c.k === 'mesh');
  const seg0 = c0.find((c) => c.k === 'seg');
  assert.equal(mesh0, undefined, 'stroke-seul : PAS de fill mesh');
  assert.ok(seg0 && seg0.u.segMode === 1, 'mais un CONTOUR seg (segMode 1)');
  const rotSel = packSel(ANIM_CH.rot, ANIM_KIND.throb, ANIM_EASE.linear);
  assert.ok(!seg0.u.anim || seg0.u.anim[0] !== rotSel, 'rot DROPPÉ au contour (les N arêtes staggeraient de phases divergentes ⇒ déchirure aux sommets — l\'absence de mesh n\'y change rien : le drop se déclenche sur le CONTOUR)');
});

test('AN-T7E8 : colorMix runtime — mixB + slot canal 8 au fil, en-vol A packé, fini SETTLE = rebake fold-B + mixB éteint (pick exact)', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  const A = 0xff0000ff, B = 0x00ff00ff;
  const mixPV = { p: 'gen', g: 'mix', args: [{ p: 'color', v: A }, { p: 'color', v: B }, G('ramp', [D(300)])] };
  ov.setPlan(mkPlan([dot({ at: AT, r: C(4), fill: mixPV })]), F8, 8);
  // EN VOL (époque = 1er battement) : octets = A EXACT (« peint = packé + mix(t) »),
  // slot canal 8 armé, B au fil du draw (u.mixB → p0.z côté renderer)
  const c0 = frame(ov, 1000);
  assert.equal(new Uint32Array(c0[0].data.buffer)[5], rgbaToLE(A, 1), 'EN VOL : i_fill = A (le GPU porte le mélange)');
  assert.equal(c0[0].u.anim[0], packSel(ANIM_CH.mixFill, ANIM_KIND.fin, ANIM_EASE.linear), 'sel mixFill exact (le contrat de fil)');
  assert.equal(c0[0].u.anim[1], 1, 'K = 1 (la courbe pilote t)');
  assert.deepEqual([...c0[0].u.mixB], [rgbaToLE(B, 1), 0], 'u.mixB = [B_fill LE, 0] (p0.z/w)');
  assert.equal(ov.needsFrames(), true, 'fini en vol ⇒ frames');
  // mi-vol : l'horloge avance (skip), mixB toujours transmis
  const cMid = frame(ov, 1150);
  assert.ok(Math.abs(cMid[0].u.anim[2] - 0.5) < 1e-9, 'clock 0,5 à mi-vol');
  assert.equal(cMid[0].u.upload, 'skip', 'steady : les octets A se re-servent');
  assert.deepEqual([...cMid[0].u.mixB], [rgbaToLE(B, 1), 0]);
  // u ≥ 1 : la frame marque le settle ; la SUIVANTE rebake — octets = fold CPU
  // oklabMix(A, B, 1) (la référence color-value : pop GPU→CPU < 1 LSB), slot ÉTEINT,
  // mixB PLUS transmis (p0.z/w retombent à 0 — byte-identique au monde non-mix)
  frame(ov, 1400);
  const cS = frame(ov, 1450);
  assert.equal(new Uint32Array(cS[0].data.buffer)[5], rgbaToLE(oklabMix(A, B, 1) >>> 0, 1), 'SETTLE : rebake au fold-B (pick exact post-settle)');
  assert.equal(cS[0].u.anim, undefined, 'slot éteint (le repos EST le bake)');
  assert.equal(cS[0].u.mixB, undefined, 'mixB éteint avec l\'anim');
  assert.equal(ov.needsFrames(), false, 'boucle rAF rendue (settle drainé)');
});

test('AN-T7E9 : fade runtime — A@255 packé + slot canal 10 au fil (SANS mixB), mi-vol clock 0,5, fini K=1 SETTLE = slot éteint octets BYTE-STABLES (zéro pop)', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  const A = 0xff000080; // alpha PROPRE 0x80 — remplacé par la courbe (withAlpha)
  const fadePV = { p: 'gen', g: 'fade', args: [{ p: 'color', v: A }, G('ramp', [D(300)])] };
  ov.setPlan(mkPlan([dot({ at: AT, r: C(4), fill: fadePV })]), F8, 8);
  // EN VOL (époque = 1er battement) : octets = A@255 (« peint = packé × courbe(t) » —
  // la courbe vit au canal 10, jamais dans le stream), slot canal 10 armé, AUCUN mixB
  const c0 = frame(ov, 1000);
  assert.equal(new Uint32Array(c0[0].data.buffer)[5], rgbaToLE(0xff0000ff, 1), 'i_fill = A@255 (l\'alpha propre 0x80 remplacé — le GPU porte le fade)');
  assert.equal(c0[0].u.anim[0], packSel(ANIM_CH.alphaFillLeg, ANIM_KIND.fin, ANIM_EASE.linear), 'sel alphaFillLeg exact (le contrat de fil)');
  assert.equal(c0[0].u.anim[1], 1, 'K = 1 (la courbe pilote l\'alpha de jambe)');
  assert.equal(c0[0].u.mixB, undefined, 'AUCUN mixB au fil (le fade n\'a pas d\'uniforme B — p0.z/w restent 0)');
  assert.equal(ov.needsFrames(), true, 'fini en vol ⇒ frames');
  // mi-vol : l'horloge avance (skip re-sert les octets)
  const cMid = frame(ov, 1150);
  assert.ok(Math.abs(cMid[0].u.anim[2] - 0.5) < 1e-9, 'clock 0,5 à mi-vol');
  assert.equal(cMid[0].u.upload, 'skip', 'steady : les octets A@255 se re-servent');
  // u ≥ 1 : la frame marque le settle ; la SUIVANTE rebake — le slot s'éteint et les
  // octets RESTENT A@255 (c(1) = 1 ⇒ alpha de jambe plein : le refold paintAt est
  // BYTE-IDENTIQUE — la continuité du settle du fade K=1, zéro pop)
  frame(ov, 1400);
  const cS = frame(ov, 1450);
  assert.equal(new Uint32Array(cS[0].data.buffer)[5], rgbaToLE(0xff0000ff, 1), 'SETTLE : octets INCHANGÉS (le repos d\'un fade K=1 EST l\'alpha plein)');
  assert.equal(cS[0].u.anim, undefined, 'slot éteint (le repos EST le bake)');
  assert.equal(ov.needsFrames(), false, 'boucle rAF rendue (settle drainé)');
});

test('AN-T7EK : colorMix ÉTENDU — l\'overlay CÂBLE u.mixB aux draws mesh (fill → p0.z) et seg (color → p0.w) ; le fil du kernel atteint le renderer', () => {
  const A = 0xff0000ff, B = 0x00ff00ff;
  const mixG = (a, b) => ({ p: 'gen', g: 'mix', args: [{ p: 'color', v: a }, { p: 'color', v: b }, G('throb', [])] });
  const CO = (dx) => ({ p: 'coord', x: { p: 'bar', dx }, y: F(0), space: 'data' });
  // mesh (path FILL mix) : canal 8 → mixB[0] (p0.z)
  const ovM = createFluxSceneOverlay(HOSTS);
  ovM.setPlan(mkPlan([{ t: 'path', parent: -1, key: null, when: null, count: null, props: { d: { p: 'path', cmds: [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }] }, at: AT, fill: mixG(A, B) } }]), F8, 8);
  const mesh = frame(ovM, 1000).find((c) => c.k === 'mesh');
  assert.ok(mesh && mesh.u.mixB, 'draw mesh émis AVEC u.mixB (l\'overlay a passé mixB — sans le câble p0.z/w resteraient 0)');
  assert.deepEqual([...mesh.u.mixB], [rgbaToLE(B, 1), 0], 'mesh : u.mixB = [B, 0] (fill → mixFill 8 → p0.z)');
  // seg (line color mix) : canal 9 → mixB[1] (p0.w)
  const ovS = createFluxSceneOverlay(HOSTS);
  ovS.setPlan(mkPlan([{ t: 'line', parent: -1, key: null, when: null, count: null, props: { at: { p: 'pair', a: CO(0), b: CO(3) }, width: C(2), color: mixG(A, B) } }]), F8, 8);
  const seg = frame(ovS, 1000).find((c) => c.k === 'seg');
  assert.ok(seg && seg.u.mixB, 'draw seg émis AVEC u.mixB');
  assert.deepEqual([...seg.u.mixB], [0, rgbaToLE(B, 1)], 'seg : u.mixB = [0, B] (color/stroke → mixStroke 9 → p0.w)');
});

test('AN-T7EC : sweep-du-t-de-mix — l\'overlay CÂBLE u.auxB au draw shape (base aux packée → animMeta.w) ; le fil de la base atteint le renderer', () => {
  const A = 0xff0000ff, B = 0x00ff00ff;
  // fill : mix(A, B, sweep(0.2 → 0.8)) — mix PARTIEL ⇒ le t-base 0,2 est routé en AUX (p0.z tient le
  // colorB du mix) ⇒ auxB fill = round(0.2·65535) = 13107. MIROIR de AN-T7EK (mixB), pour la base aux.
  const mixSweep = { p: 'gen', g: 'mix', args: [{ p: 'color', v: A }, { p: 'color', v: B }, G('sweep', [{ p: 'pair', a: C(0.2), b: C(0.8) }, D(300)]) ] };
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([dot({ at: AT, r: C(4), fill: mixSweep })]), F8, 8);
  const shape = frame(ov, 1000).find((c) => c.k === 'shape');
  assert.ok(shape, 'draw shape émis');
  assert.equal(shape.u.auxB, (Math.round(0.2 * 65535)) >>> 0, 'u.auxB = round(0.2·65535) = 13107 (fill) — sans le câble overlay→renderer, animMeta.w resterait 0 (la base du sweep-mix-t perdue)');
});

test('AN-T7F3 : affine-conteneur runtime — l\'overlay CÂBLE u.parent + le slot ch12 au fa16 ; octets packés INTACTS per-frame ; le slot TIENT c ≥ 1 (settleZero, zéro pop)', () => {
  const SCRC = (x, y) => ({ p: 'coord', x: C(x), y: C(y), space: 'screen' });
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    { t: 'group', parent: -1, key: null, when: null, count: null, props: { at: SCRC(100, 150), rotate: M(C(Math.PI), '*', G('ramp', [D(400)])) } },
    dot({ at: SCRC(160, 150), r: C(6), fill: { p: 'color', v: 0xffffffff } }, { parent: 0 }),
  ]), F8, 8);
  const sh = frame(ov, 1000).find((c) => c.k === 'shape');
  assert.ok(sh.u.parent instanceof Float32Array, 'u.parent câblé au renderer (sans lui le kernel tournerait autour de l\'ORIGINE — P = 0)');
  assert.deepEqual([...sh.u.parent], [100, 150, 0, 0], 'P = le pivot `at` du groupe en px ({P.x, P.y, flags 0, spare 0})');
  const fa = sh.u.anim;
  assert.equal(fa[0], packSel(ANIM_CH.containerRot, ANIM_KIND.fin, ANIM_EASE.linear), 'slot ch12 (containerRot) au fil');
  assert.ok(Math.abs(fa[1] - Math.PI) < 1e-6, 'K = π (P3 const·ramp)');
  assert.equal(fa[2], 0, 'clock 0 à l\'époque');
  assert.deepEqual([sh.data[0], sh.data[1]], [160, 150], 'octets packés INTACTS (bake ramp → 0 : l\'affine vit au VS SEUL — anti-double-compte)');
  // mi-course : l'horloge avance au FIL (zéro repack — les octets ne bougent jamais)
  const s1 = frame(ov, 1200).find((c) => c.k === 'shape');
  assert.equal(s1.u.anim[2], 0.5, 'clock = (now − epoch)/ms = 0,5');
  assert.deepEqual([s1.data[0], s1.data[1]], [160, 150], 'octets stables (per-frame = uniformes seuls)');
  // au-delà du settle : le slot TIENT c ≥ 1 (settleZero — θ = K au fil = LE settle ; jamais de
  // settle-rebake cross-feuilles, jamais de pop : le fold reste au bake tant que le plan vit)
  const s2 = frame(ov, 1700).find((c) => c.k === 'shape');
  assert.ok(s2.u.anim[2] >= 1, 'clock ≥ 1 : la finie tient c(1) = 1 au kernel (θ = π pour toujours)');
  assert.deepEqual([...s2.u.parent], [100, 150, 0, 0], 'parent toujours câblé au settle');
  assert.deepEqual([s2.data[0], s2.data[1]], [160, 150], 'octets JAMAIS re-foldés (le pack nu seul photographie le settle)');
  // byte-inertie : sans conteneur animé, u.parent ABSENT (le renderer écrit 4 zéros — identité)
  const ov2 = createFluxSceneOverlay(HOSTS);
  ov2.setPlan(mkPlan([dot({ at: AT, r: C(4), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  assert.equal(frame(ov2, 1000)[0].u.parent, undefined, 'sans conteneur animé : u.parent ABSENT (byte-identique)');
});

// ═══ T7.f.1 (#11) — effet sur CONTENEUR : le match fxHits frappe les FEUILLES ═══
// keyOps résout la clé conteneur → ops prim descendantes AU setProgram ; le fire arme
// {t:'ops', ops feuilles} ; l'overlay matche d.op ∈ ops = les draws des feuilles. Canal
// hors-kernel sur une feuille mixte : KCH droppe per-draw (r6-A) — jamais un slot forcé.

test('AN-T7F1a : bounce sur clé de GROUP — les 2 feuilles descendantes portent le slot, le dot hors-groupe JAMAIS ; expiry propre', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  const plan = mkPlan([
    { t: 'group', parent: -1, key: { p: 'str', v: 'g' }, when: null, count: null, props: {} },
    dot({ at: { p: 'coord', x: C(2), y: C(100), space: 'data' }, r: C(4), fill: { p: 'color', v: 0xffffffff } }, { parent: 0 }),
    dot({ at: { p: 'coord', x: C(4), y: C(150), space: 'data' }, r: C(4), fill: { p: 'color', v: 0xff0000ff } }, { parent: 0 }),
    dot({ at: { p: 'coord', x: C(6), y: C(200), space: 'data' }, r: C(4), fill: { p: 'color', v: 0x00ff00ff } }),
  ], {
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'effect', fx: 'bounce', target: { p: 'str', v: 'g' }, props: { over: D(400) } }] }],
  });
  ov.setPlan(plan, F8, 8);
  frame(ov, 100);
  const rt = ov.input();
  rt.pointerDown(50, 50); rt.pointerUp(50, 50); // click — le fire résout la clé conteneur
  const c1 = frame(ov, 116);
  assert.equal(c1.length, 3, '3 dots rendus');
  const byY = (y) => c1.find((c) => c.data[1] === y); // octets DATA-space (le GPU mappe via viewport)
  for (const y of [100, 150]) {
    const d = byY(y);
    assert.ok(d.u.anim !== undefined, `feuille y=${y} : armée par la clé du groupe`);
    assert.equal(d.u.anim[0], packSel(EFFECT_CH.bounce, EFFECT_KIND.bounce, 0), 'sel = programme bounce (canal per-feuille EXISTANT)');
    assert.equal(d.u.anim[1], -BOUNCE_PX, 'K = −amp·BOUNCE_PX — la même mécanique que la cible prim (AN-5)');
  }
  assert.equal(byY(200).u.anim, undefined, 'HORS groupe : jamais frappé (la descente ne fuit pas)');
  const c2 = frame(ov, 116 + 900);
  assert.ok(c2.every((c) => c.u.anim === undefined), 'expiry : plus un slot (le monde AN-5)');
});

test('AN-T7F1b : pulse sur GROUP MIXTE {dot, line} — la feuille shape armée, la feuille seg KCH-droppée per-draw (r6-A) : jamais un canal forcé hors-kernel', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  // ordre : line (op 1) AVANT dot (op 2) — les draws effet-seuls PARTAGENT effScratch
  // (le renderer réel copie au push ; le mock retient la RÉFÉRENCE) : la feuille armée
  // rend en DERNIER pour que le mock observe son fa16 intact.
  const plan = mkPlan([
    { t: 'group', parent: -1, key: { p: 'str', v: 'm' }, when: null, count: null, props: {} },
    { t: 'line', parent: 0, key: null, when: null, count: null, props: { at: { p: 'pair', a: { p: 'coord', x: C(1), y: C(50), space: 'data' }, b: { p: 'coord', x: C(6), y: C(120), space: 'data' } }, width: C(2), stroke: { p: 'color', v: 0xffffffff } } },
    dot({ at: { p: 'coord', x: C(2), y: C(100), space: 'data' }, r: C(4), fill: { p: 'color', v: 0xffffffff } }, { parent: 0 }),
  ], {
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'effect', fx: 'pulse', target: { p: 'str', v: 'm' }, props: { over: D(400) } }] }],
  });
  ov.setPlan(plan, F8, 8); // compile légal : ≥1 feuille (dot) supporte half — la garde T7.f.1
  frame(ov, 100);
  const rt = ov.input();
  rt.pointerDown(50, 50); rt.pointerUp(50, 50);
  const c1 = frame(ov, 116);
  const sh = c1.find((c) => c.k === 'shape');
  const sg = c1.find((c) => c.k === 'seg');
  assert.ok(sh.u.anim !== undefined, 'dot (shape ∋ half) : armé');
  assert.equal(sh.u.anim[0], packSel(EFFECT_CH.pulse, EFFECT_KIND.pulse, 0), 'sel = programme pulse');
  assert.equal(sg.u.anim, undefined, 'line (seg ∌ half) : KCH droppe le slot per-draw — le dégradé compté du monde r6-A, jamais une géométrie poussée hors-kernel');
});

test('AN-T7F1c : bounce sur clé de REPEAT — TOUTES les instances secouées (le match per-draw d.op ∈ ops = toutes rangées, granularité v1)', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  const plan = mkPlan([
    { t: 'repeat', parent: -1, key: { p: 'str', v: 'r' }, when: null, count: 3, props: {} },
    dot({ at: { p: 'coord', x: C(3), y: C(120), space: 'data' }, r: C(4), fill: { p: 'color', v: 0xffffffff } }, { parent: 0 }),
  ], {
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'effect', fx: 'bounce', target: { p: 'str', v: 'r' }, props: { over: D(400) } }] }],
  });
  ov.setPlan(plan, F8, 8);
  frame(ov, 100);
  const rt = ov.input();
  rt.pointerDown(50, 50); rt.pointerUp(50, 50);
  const c1 = frame(ov, 116);
  assert.ok(c1.length >= 1, 'le repeat rend');
  assert.ok(c1.every((c) => c.u.anim !== undefined && c.u.anim[0] === packSel(EFFECT_CH.bounce, EFFECT_KIND.bounce, 0)),
    'repeat ciblé = toutes ses instances (chaque draw de l\'op descendante porte le slot — un repeat à op propre n\'en armerait AUCUNE)');
});

// ── fermeture différé T7.f.1 « eph-leaf target » (TEST-ONLY — vérifié : la descente
// traite une feuille ÉPHÉMÈRE À L'IDENTIQUE d'une statique ; un draw d'instance éph
// porte d.op = op STATIQUE de la feuille [jamais rootOpOf], donc fxHits arme chaque
// instance vive ; zéro spawn ⇒ zéro draw ⇒ effet inerte, sans crash) ──
const EPHDOT_NODE = (parent) => dot({
  at: { p: 'coord', x: { p: 'self', f: 'x' }, y: { p: 'self', f: 'y' }, space: 'neutral' },
  r: C(5), fill: { p: 'color', v: 0x11aa55ff }, life: D(100000),
}, { parent });

test('AN-T7F1d : feuille ÉPHÉMÈRE (latch) sous group ciblé — ARMÉE quand spawnée : le draw d\'instance porte d.op = op de la feuille ⇒ fxHits (t.ops ∋ d.op) le frappe comme un statique', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  // op 0 group clé 'g' = racine de latch ; op 1 dot éph (clôture) ; op 2 dot statique
  // HORS groupe (la scène vit ; il n'arme JAMAIS — pas d'écrivain concurrent
  // d'effScratch : la référence u.anim du draw éph reste intacte post-render).
  const plan = mkPlan([
    { t: 'group', parent: -1, key: { p: 'str', v: 'g' }, when: null, count: null, props: {} },
    EPHDOT_NODE(0),
    dot({ at: { p: 'coord', x: C(6), y: C(200), space: 'data' }, r: C(4), fill: { p: 'color', v: 0x00ff00ff } }),
  ], {
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'nodes', nodes: [0] }, { a: 'effect', fx: 'bounce', target: { p: 'str', v: 'g' }, props: { over: D(400) } }] }],
  });
  ov.setPlan(plan, F8, 8);
  frame(ov, 100);
  const rt = ov.input();
  rt.pointerDown(50, 50); rt.pointerUp(50, 50); // UN fire : latch (spawn) + effet sur la clé du group
  const c1 = frame(ov, 116);
  const eph = c1.find((c) => c.k === 'shape' && c.data[2] === 5); // r=5 : l'instance éphémère
  const stat = c1.find((c) => c.k === 'shape' && c.data[2] === 4); // r=4 : le statique hors-groupe
  assert.ok(eph !== undefined, 'l\'instance éphémère spawnée REND (latch armé au fire)');
  assert.ok(eph.u.anim !== undefined, 'ARMÉE : d.op = op statique de la feuille ∈ ops résolus par keyOps — un draw forgé à rootOpOf (op du group) ne matcherait JAMAIS');
  assert.equal(eph.u.anim[0], packSel(EFFECT_CH.bounce, EFFECT_KIND.bounce, 0), 'sel = programme bounce (le même contrat que la feuille statique AN-T7F1a)');
  assert.equal(eph.u.anim[1], -BOUNCE_PX, 'K = −BOUNCE_PX (up first) — la mécanique prim intacte');
  assert.ok(stat !== undefined && stat.u.anim === undefined, 'HORS groupe : jamais frappé (la descente ne fuit pas vers un op étranger)');
});

test('AN-T7F1e : feuille ÉPHÉMÈRE déclarée mais JAMAIS spawnée — l\'effet sur la clé du group est INERTE (zéro draw à matcher), zéro throw : l\'effet meurt en silence (bénin)', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  // le latch vit dans un event NON-tiré (hover) : op 1 est ÉPHÉMÈRE à la compile
  // (jamais packé sans spawn) ; le click ne tire QUE l'effet.
  const plan = mkPlan([
    { t: 'group', parent: -1, key: { p: 'str', v: 'g' }, when: null, count: null, props: {} },
    EPHDOT_NODE(0),
    dot({ at: { p: 'coord', x: C(6), y: C(200), space: 'data' }, r: C(4), fill: { p: 'color', v: 0x00ff00ff } }),
  ], {
    events: [
      { on: { e: 'host', name: 'hover' }, do: [{ a: 'nodes', nodes: [0] }] }, // déclaré, JAMAIS tiré
      { on: { e: 'host', name: 'click' }, do: [{ a: 'effect', fx: 'bounce', target: { p: 'str', v: 'g' }, props: { over: D(400) } }] },
    ],
  });
  ov.setPlan(plan, F8, 8);
  frame(ov, 100);
  const rt = ov.input();
  rt.pointerDown(50, 50); rt.pointerUp(50, 50); // click SEUL : l'effet tire, le latch reste froid
  const c1 = frame(ov, 116); // un throw ferait échouer le test — le no-crash est l'assert implicite
  assert.equal(c1.find((c) => c.k === 'shape' && c.data[2] === 5), undefined, 'zéro draw éphémère (0 instance vive : le template ne packe jamais)');
  assert.ok(c1.length >= 1 && c1.every((c) => c.u.anim === undefined), 'effet INERTE : aucun draw ne porte un slot (la cible résolue [op feuille] ne matche rien — mort silencieux, compté nulle part : jamais un drop)');
});

// ── T7.j.1 — SIGNAUX VIFS (now/rand) + stagger-inter-rangs : la strate-b vive au
// runtime. Horloges INJECTÉES (processInput ts — déterministe) ; valeurs de courbe
// jugées à la RÉFÉRENCE CPU curveValue (brackets hors-oracle §2.2) ; octets packés
// pinnés EXACT au genBase 0 (l'invariant : la valeur vive n'existe QUE per-frame). ──

test('AN-T7J1a : now() — spin continu : clock = SECONDES écoulées (wrap NOW_WRAP), delta = K·elapsed, octets au genBase 0, needsFrames PERMANENT', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  // rotate: 0,5·now() → K = 0,5 rad/s sur le canal rot (additif)
  ov.setPlan(mkPlan([dot({ at: AT, r: C(4), rotate: M(C(0.5), '*', G('now', [])), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  const c0 = frame(ov, 5000); // époque = 5000
  assert.equal(c0[0].u.anim[0], packSel(ANIM_CH.rot, ANIM_KIND.now, ANIM_EASE.linear), 'sel = rot · kind now · linear');
  assert.equal(c0[0].u.anim[1], 0.5, 'K = le taux (P3 const·gen)');
  assert.equal(c0[0].u.anim[2], 0, 'clock 0 à l\'époque (elapsed_sec = (now − t0)/1000)');
  assert.equal(c0[0].data[4], 0, 'octets : rot PACKÉE au genBase 0 — repos/replay/oracle voient 0, JAMAIS la valeur vive');
  // +2,5 s : le clock avance en SECONDES, le delta strate-b = K·c(clock) = K·elapsed (spin)
  const c1 = frame(ov, 5000 + 2500);
  assert.ok(Math.abs(c1[0].u.anim[2] - 2.5) < 1e-9, 'clock = 2,5 s (l\'unité du kind now)');
  assert.ok(Math.abs(c1[0].u.anim[1] * curveValue(ANIM_KIND.now, 0, c1[0].u.anim[2]) - 1.25) < 1e-9, 'delta = K·elapsed = 1,25 rad (la référence CPU — parité animCurve)');
  assert.equal(c1[0].u.upload, 'skip', 'steady : zéro repack (l\'uniform seul vit)');
  assert.equal(c1[0].data[4], 0, 'octets INCHANGÉS en vol (genBase 0 — jamais de re-bake)');
  assert.equal(ov.needsFrames(), true, 'needsFrames PERMANENT (un vif ne settle JAMAIS)');
  // wrap NOW_WRAP (continuité f32) : à époque + (NOW_WRAP + 2) s, le clock est revenu à 2
  const c2 = frame(ov, 5000 + (NOW_WRAP + 2) * 1000);
  assert.ok(Math.abs(c2[0].u.anim[2] - 2) < 1e-6, `wrap : clock enroulé à ${NOW_WRAP} s (saut 1 frame/période, consigné)`);
  assert.equal(ov.needsFrames(), true, 'toujours vif après le wrap');
});

test('AN-T7J1b : rand([seed]) — flicker : clock = MS écoulées BRUTES, alpha ∈ [0,1] par frame, seedé ⊕ décorrélé, couleurs foldées à 1', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([dot({ at: AT, r: C(4), opacity: G('rand', []), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  const c0 = frame(ov, 2000); // époque
  assert.equal(c0[0].u.anim[0], packSel(ANIM_CH.alpha, ANIM_KIND.rand, ANIM_EASE.linear), 'sel = alpha · kind rand · linear');
  assert.equal(c0[0].u.anim[1], 1, 'K = 1 (P1 — l\'amplitude du flicker)');
  assert.equal(c0[0].u.anim[14], 0, 'base alpha 0 (fa[14] — clamp(K·c), jamais un terme animMeta.z)');
  assert.equal(fillAlpha(c0[0]), 255, 'couleurs foldées à 1 en vol (canal MULTIPLICATIF — animAlpha porte le flicker), pick vivant');
  // 3 frames (cadence rAF réaliste) : le clock suit les ms BRUTES, la valeur de référence flicke ∈ [0,1]
  const clocks = [];
  const vals = [];
  for (const ts of [2016, 2033, 2050]) {
    const c = frame(ov, ts);
    clocks.push(c[0].u.anim[2]);
    vals.push(curveValue(ANIM_KIND.rand, 0, c[0].u.anim[2]));
  }
  assert.deepEqual(clocks, [16, 33, 50], 'clock = ms écoulées BRUTES (jamais une période — ms slot = 0)');
  assert.ok(vals.every((v) => v >= 0 && v <= 1), 'flicker borné [0,1] (hash recentré)');
  assert.equal(new Set(vals).size, 3, 'chaque frame (ms ≠) rend SA valeur — le flicker (synchronisé sur les instances du draw, v1)');
  assert.equal(ov.needsFrames(), true, 'needsFrames permanent');
  // SEEDÉ : rand(7) écrit ⌊ms⌋ ^ 7 au clock (le ⊕ CPU — le fil uniform reste seed-aveugle)
  const ov2 = createFluxSceneOverlay(HOSTS);
  ov2.setPlan(mkPlan([dot({ at: AT, r: C(4), opacity: G('rand', [C(7)]), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  frame(ov2, 2000);
  const d2 = frame(ov2, 2050);
  assert.equal(d2[0].u.anim[2], 50 ^ 7, 'clock seedé = ⌊elapsed_ms⌋ ^ seed (53 — la séquence saute ailleurs sur la ligne de hash)');
  assert.notEqual(curveValue(ANIM_KIND.rand, 0, d2[0].u.anim[2]), vals[2], 'seedé ≠ nu au MÊME instant injecté (séquences décorrélées)');
  assert.equal(ov2.needsFrames(), true, 'le seedé vit pareil');
});

test('AN-T7J1d : signaux vifs × stagger-inter-rangs — now() BORNÉ ≥ 0 au rang pré-né (jamais un wrap à K·NOW_WRAP) + rand() biaisé per-rang [couvre les lignes changées overlay:542/550]', () => {
  // rowStag = spread/(rows−1) = 0,55/2 = 0,275.
  // ── now : à l'ÉPOQUE le rang r a rowBias = 0,275·r > elapsed(0) ⇒ sec = max(0, −0,275·r) = 0.
  //    SANS le clamp ≥ 0, sec < 0 wrapperait à ~NOW_WRAP ⇒ le spin naîtrait à K·(4096−ε) = glitch.
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    { t: 'repeat', parent: -1, key: null, when: null, count: 3, props: { stagger: C(1) } },
    dot({ at: AT, r: C(4), rotate: M(C(0.5), '*', G('now', [])), fill: { p: 'color', v: 0xffffffff } }, { parent: 0 }),
  ]), F8, 8);
  const byKey = (calls) => Object.fromEntries(calls.map((c) => [c.u.streamKey, c]));
  const K = ['flux:1:0:0', 'flux:1:1:0', 'flux:1:2:0'];
  const c0 = byKey(frame(ov, 5000)); // époque : elapsed 0
  for (const r of [0, 1, 2]) {
    assert.equal(c0[K[r]].u.anim[2], 0, `rang ${r} : clock now BORNÉ à 0 à l'époque (rang pré-né tient 0, JAMAIS un wrap à ${NOW_WRAP})`);
  }
  const c1 = byKey(frame(ov, 6000)); // +1 s : spin décalé inter-rangs, rang 0 en tête
  for (const [r, exp] of [[0, 1], [1, 0.725], [2, 0.45]]) {
    assert.ok(Math.abs(c1[K[r]].u.anim[2] - exp) < 1e-4, `rang ${r} : clock now = max(0, 1 − 0,275·${r}) = ${exp} (spin inter-rangs)`);
  }
  // ── rand : la ligne `ms = nowMs − t0 − rowBias` — le rang r décale ⌊ms⌋ de rowStag·r
  const ov2 = createFluxSceneOverlay(HOSTS);
  ov2.setPlan(mkPlan([
    { t: 'repeat', parent: -1, key: null, when: null, count: 3, props: { stagger: C(1) } },
    dot({ at: AT, r: C(4), opacity: G('rand', []), fill: { p: 'color', v: 0xffffffff } }, { parent: 0 }),
  ]), F8, 8);
  frame(ov2, 2000); // époque
  const c2 = byKey(frame(ov2, 3000)); // elapsed 1000 ms
  for (const [r, exp] of [[0, 1000], [1, 1000 - 0.275], [2, 1000 - 0.55]]) {
    assert.ok(Math.abs(c2[K[r]].u.anim[2] - exp) < 1e-2, `rang ${r} : clock rand = 1000 − 0,275·${r} = ${exp} (biais inter-rangs sur ⌊ms⌋)`);
  }
  assert.equal(ov.needsFrames(), true, 'now vif permanent');
  assert.equal(ov2.needsFrames(), true, 'rand vif permanent');
});

test('AN-T7J1c : stagger-inter-rangs × PÉRIODIQUE — la PHASE se biaise per-draw (raw − rowStag·rang avant wrap) ; onde de rangs sur la même époque', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: { stagger: C(0.4) } },
    dot({ at: AT, size: M(C(6), '+', G('throb', [C(1)])), fill: { p: 'color', v: 0xffffffff } }, { parent: 0 }),
  ]), F8, 8);
  frame(ov, 3000); // époque
  const d = frame(ov, 3500); // +0,5 s = φ 0,5 ; rowStag = 0,4/(2−1) = 0,4
  const r0 = d.find((x) => x.u.streamKey === 'flux:1:0:0');
  const r1 = d.find((x) => x.u.streamKey === 'flux:1:1:0');
  assert.ok(r0 && r0.u.anim && r1 && r1.u.anim, 'les 2 rangs volent');
  assert.ok(Math.abs(r0.u.anim[2] - 0.5) < 1e-6, 'rang 0 : φ BRUT (0,5 — rang 0 d\'abord)');
  assert.ok(Math.abs(r1.u.anim[2] - 0.1) < 1e-6, 'rang 1 : φ − rowStag (0,5 − 0,4 — le biais en PHASE, appliqué AVANT le wrap NOISE_WRAP)');
  assert.equal(ov.needsFrames(), true, 'périodiques : vifs (jamais de settle — le biais ne touche pas leur loi)');
  // borne (inchangée, AN-C2B-1) : les rangs BATCHÉS (d.rows/EphA) sacrifient TOUT stagger
  // (slot.w = msInv) — l'inter-rangs y reste DIFFÉRÉ-consigné via le drop-compté existant.
});

// ── T7.j.1b — pick([...]) : CPU per-frame VALUE-WRITE (la dernière vive de j.1). Le CPU
// hash-sélectionne idx sur ⌊nowMs⌋ BRUT (le hash de rand — déterministe given nowMs, ⇒
// testable) et écrit K = k·args[idx] au slot ; animCurve(pick) = 1 CONST ⇒ delta = K·1.
// ⚠ K PER-FRAME = le SEUL écart au contrat « K const au plan » (consigné design j.1).
// Octets pinnés EXACT au genBase 0 (la valeur vive n'existe QUE dans le compositeur). ──

test('AN-T7J1e : pick([10,20,30]) — K = k·args[idx] par ⌊nowMs⌋ (per-frame, 0-repack), clock inerte, octets genBase 0, needsFrames PERMANENT', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([dot({ at: AT, size: G('pick', [C(10), C(20), C(30)]), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  // idx(ts) = ⌊(noiseHash(⌊ts⌋)+1)/2·N⌋ — indépendant de l'ÉPOQUE (l'entrée est nowMs BRUT) :
  // ts 2000 → idx 0 (h≈−0,994) ; 2016 → 0 (h≈−0,578 — un hash sur l'ELAPSED 16 donnerait 2 :
  // discrimine l'entrée) ; 2033 → 1 (h≈0,120) ; 2083 → 2 (h≈0,9936 — la fraction frôle 1 :
  // ⌊·3⌋ = 2 = N−1 atteint SANS le clamp défense, hash < 1 STRICT).
  const c0 = frame(ov, 2000); // époque = 2000
  assert.equal(c0[0].u.anim[0], packSel(ANIM_CH.half, ANIM_KIND.pick, ANIM_EASE.linear), 'sel = half · kind pick(14) · linear');
  assert.equal(c0[0].u.anim[1], 10, '⚠ K PER-FRAME (l\'écart consigné) : K = k·args[idx] = 10 (idx 0 @ ⌊2000⌋)');
  assert.equal(c0[0].u.anim[2], 0, 'clock 0 (inerte — animCurve(pick) = 1 const : la sélection vit dans K, pas dans l\'horloge)');
  assert.equal(curveValue(ANIM_KIND.pick, 0, c0[0].u.anim[2]), 1, 'référence CPU : c = 1 ⇒ delta = K·1 = la valeur (parité animCurve kind 14)');
  assert.equal(c0[0].data[2], 0, 'octets : size PACKÉE au genBase 0 — repos/replay/oracle voient 0, JAMAIS la valeur vive');
  assert.equal(frame(ov, 2016)[0].u.anim[1], 10, 'ts 2016 : idx 0 sur ⌊nowMs⌋ BRUT (l\'elapsed 16 donnerait 30 — l\'entrée hash est nowMs, la cohérence rand)');
  const c1 = frame(ov, 2033);
  assert.equal(c1[0].u.anim[1], 20, 'ts 2033 : idx 1 — le flicker per-frame (K réécrit à CHAQUE frame, ZÉRO repack)');
  assert.equal(c1[0].u.upload, 'skip', 'steady : les octets se re-servent (seul l\'uniform vit)');
  assert.equal(c1[0].data[2], 0, 'octets INCHANGÉS en vol (genBase 0 — jamais de re-bake)');
  assert.equal(frame(ov, 2083)[0].u.anim[1], 30, 'ts 2083 : idx 2 = N−1 (h≈0,9936 — la borne haute atteinte, hash < 1 strict)');
  assert.equal(ov.needsFrames(), true, 'needsFrames PERMANENT (un vif ne settle JAMAIS)');
  // déterminisme : une 2e scène à ÉPOQUE DIFFÉRENTE rend la MÊME valeur au même ⌊nowMs⌋
  // (synchronisé toutes instances/props v1 — per-instance/per-prog = différé-registre)
  const ov2 = createFluxSceneOverlay(HOSTS);
  ov2.setPlan(mkPlan([dot({ at: AT, size: G('pick', [C(10), C(20), C(30)]), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  frame(ov2, 1000); // époque 1000 ≠ 2000 — l'entrée hash reste ⌊nowMs⌋
  assert.equal(frame(ov2, 2033)[0].u.anim[1], 20, 'même ⌊nowMs⌋ ⇒ même valeur (époques ≠ : déterministe given nowMs)');
  // P3 : le K du chemin COMPOSE — size: 2·pick([10,20,30]) ⇒ K = 2·args[idx]
  const ov3 = createFluxSceneOverlay(HOSTS);
  ov3.setPlan(mkPlan([dot({ at: AT, size: M(C(2), '*', G('pick', [C(10), C(20), C(30)])), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  frame(ov3, 2000);
  assert.equal(frame(ov3, 2033)[0].u.anim[1], 40, 'K = k(chemin)·args[idx] = 2·20 (le gain P3 survit au value-write)');
});

test('AN-T7J1f : pick — N=2 / N=5 (les 5 idx atteints, bornes 0 et N−1), sweep membership (jamais hors-bornes), alpha foldé 1, still genBase 0', () => {
  // N=2 : ⌊2000⌋ → idx 0 ; ⌊2002⌋ → idx 1
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([dot({ at: AT, size: G('pick', [C(7), C(9)]), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  assert.equal(frame(ov, 2000)[0].u.anim[1], 7, 'N=2 : idx 0 @ 2000');
  assert.equal(frame(ov, 2002)[0].u.anim[1], 9, 'N=2 : idx 1 @ 2002');
  // N=5 : les CINQ indices atteints sur des ts voisins (bornes 0 ET 4 = N−1 incluses)
  const ov5 = createFluxSceneOverlay(HOSTS);
  ov5.setPlan(mkPlan([dot({ at: AT, size: G('pick', [C(1), C(2), C(3), C(4), C(16)]), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  const got = [];
  for (const ts of [2000, 2001, 2002, 2003, 2005]) got.push(frame(ov5, ts)[0].u.anim[1]);
  assert.deepEqual(got, [1, 3, 4, 16, 2], 'N=5 : idx {0,2,3,4,1} — chaque frame rend args[idx(⌊ts⌋)], bornes 0 et N−1 atteintes');
  // sweep 40 frames (cadence rAF) : la valeur reste DANS l'ensemble (idx ∈ [0, N−1] — jamais un débordement/NaN)
  const SET = new Set([1, 2, 3, 4, 16]);
  for (let ts = 2016; ts <= 2016 + 39 * 16; ts += 16) {
    const v = frame(ov5, ts)[0].u.anim[1];
    assert.ok(SET.has(v), `ts ${ts} : valeur ${v} ∈ args (bornes tenues)`);
  }
  assert.equal(ov5.needsFrames(), true, 'permanent après le sweep');
  assert.equal(frame(ov5, 3000)[0].data[2], 0, 'octets TOUJOURS au genBase 0 (aucun settle, aucun re-bake — le still/oracle = 0)');
  // alpha : opacity pick — couleurs foldées à 1 en vol (canal MULTIPLICATIF : animAlpha
  // porte la valeur, clamp(0 + K·1)), base fa[14] = 0 (baseA null — jamais un animMeta.z)
  const ovA = createFluxSceneOverlay(HOSTS);
  ovA.setPlan(mkPlan([dot({ at: AT, r: C(4), opacity: G('pick', [C(0.25), C(0.75)]), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  const a0 = frame(ovA, 2000);
  assert.equal(a0[0].u.anim[0], packSel(ANIM_CH.alpha, ANIM_KIND.pick, ANIM_EASE.linear), 'sel = alpha · kind pick(14) · linear');
  assert.equal(a0[0].u.anim[1], 0.25, 'K = args[0] (idx 0 @ 2000 — l\'alpha per-frame)');
  assert.equal(a0[0].u.anim[14], 0, 'base alpha 0 (fa[14] — clamp(K·c), jamais un terme animMeta.z)');
  assert.equal(fillAlpha(a0[0]), 255, 'couleurs foldées à 1 en vol (le canal multiplicatif porte la valeur), pick(hit) vivant');
  assert.equal(ovA.needsFrames(), true, 'alpha pick : vif permanent');
});

test('AN-T7J2N : NAISSANCE bare-pair — vol depuis côté a (octets a + slot sweep a→b, RAMP_MS), settle-REBAKE côté b (byte-id repos), direction préservée, opacity base animMeta.z = a', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  // size: 6->24 (paire NUE — AUCUN gen enveloppant) : le sweep(a→b) IMPLICITE de la naissance.
  // Avant j.2 : bake statique côté b (24), ZÉRO entrée. Après : l'entrée a→b joue toute seule.
  ov.setPlan(mkPlan([dot({ at: AT, size: { p: 'pair', a: C(6), b: C(24) }, fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  const c0 = frame(ov, 2000);
  assert.equal(c0[0].data[2], 6, 'EN VOL : les octets portent le DÉPART (côté a — LE byte-flip ; avant j.2 : 24 statique)');
  const fa = c0[0].u.anim;
  assert.ok(fa, 'le draw animé porte son fa16');
  assert.equal(fa[0], packSel(ANIM_CH.half, ANIM_KIND.fin, ANIM_EASE.smooth), 'sel : half · fin · smooth (les défauts EXACTS du sweep authoré sans dur/ease)');
  assert.equal(fa[1], 18, 'K = b−a = +18 (la direction a→b : l\'entrée MONTE de 6 vers 24)');
  assert.equal(fa[2], 0, 'clock 0 à l\'époque');
  // mi-vol : la durée DÉFAUT est RAMP_MS = 300 ms ⇒ u = 0,5 à +150 ms
  const cMid = frame(ov, 2150);
  assert.ok(Math.abs(cMid[0].u.anim[2] - 0.5) < 1e-9, 'u = 0,5 à +150 ms (durée défaut RAMP_MS = 300 — la const du design)');
  assert.equal(ov.needsFrames(), true, 'entrée en vol ⇒ frames');
  // u ≥ 1 : cette frame marque le settle ; la SUIVANTE re-bake (pick exact)
  frame(ov, 2300);
  const cAfter = frame(ov, 2350);
  assert.equal(cAfter[0].u.anim, undefined, 'settlé : plus de programme');
  assert.equal(cAfter[0].data[2], 24, 'SETTLE-REBAKE : côté b — le repos byte-identique au monde d\'avant (la loi §2)');
  assert.equal(ov.needsFrames(), false, 'repos = 0 rAF (jamais une boucle fantôme)');
  assert.equal(frame(ov, 2400)[0].u.upload, 'skip', 'post-settle : steady redevient skip');
  // DIRECTION load-bearing (draw.test « la pair nue garde sa direction ») : 24->6 DESCEND —
  // octets en vol = côté a = 24 (pas 6 !), K = −18. Un swap a↔b inverserait les DEUX.
  const ovD = createFluxSceneOverlay(HOSTS);
  ovD.setPlan(mkPlan([dot({ at: AT, size: { p: 'pair', a: C(24), b: C(6) }, fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  const d0 = frame(ovD, 5000);
  assert.deepEqual([d0[0].data[2], d0[0].u.anim[1]], [24, -18], '24->6 : départ à 24, K = −18 (l\'entrée DESCEND — a→b, jamais b→a)');
  // OPACITY : couleurs foldées à 1 en vol, la courbe au canal ch0 avec BASE animMeta.z = a
  // (animA = clamp(0,2 + 0,7·c) — à u=1 exactement 0,9) ; settle → opacité naturelle 0,9.
  const ovO = createFluxSceneOverlay(HOSTS);
  ovO.setPlan(mkPlan([dot({ at: AT, r: C(4), fill: { p: 'color', v: 0xffffffff }, opacity: { p: 'pair', a: C(0.2), b: C(0.9) } })]), F8, 8);
  const o0 = frame(ovO, 3000);
  assert.equal(new Uint32Array(o0[0].data.buffer)[5] >>> 24, 255, 'EN VOL : couleurs foldées à 1 (le canal multiplicatif porte la courbe)');
  assert.equal(o0[0].u.anim[0], packSel(ANIM_CH.alpha, ANIM_KIND.fin, ANIM_EASE.smooth), 'sel ch0 fin smooth');
  assert.equal(o0[0].u.anim[1], Math.fround(0.9 - 0.2), 'K = b−a = 0,7 (f32 du fa16 — EXACT au fround)');
  assert.equal(o0[0].u.anim[14], Math.fround(0.2), 'fa[14] = animMeta.z = côté a (le terme de BASE d4 — le miroir sweep-sur-opacity)');
  frame(ovO, 3300);
  const oAfter = frame(ovO, 3350);
  assert.equal(oAfter[0].u.anim, undefined, 'opacity settlée : slot éteint');
  assert.equal(new Uint32Array(oAfter[0].data.buffer)[5] >>> 24, Math.round(255 * 0.9), 'settle : opacité NATURELLE côté b re-foldée (0,9)');
});

// ── T7.j.2 (replay-on-toggle) — un nœud RETENU when-togglé caché puis re-montré reçoit
// un t0 RE-BASÉ (shownAt re-stampé au pack de ré-apparition) : le chemin re-armé
// `sT0 !== t0` (overlay) rejoue sa courbe finie GRATIS ; les périodiques/vifs re-ancrent
// φ/elapsed (fork B1 owner : ré-apparition = époque fraîche du nœud). Toujours-présent =
// stampé 1× (= epochMs) ⇒ byte-identique ; epochMs global JAMAIS perturbé. ──
const SELF = (f) => ({ p: 'self', f });
const WHEN_SHOWN = { p: 'mod', op: '-', a: C(1), b: SELF('glow') }; // 1−glow : glow 0 ⇒ montré
const TOGGLE_EV = [
  { on: { e: 'host', name: 'click' }, do: [{ a: 'set', path: 'self.glow', v: C(1) }] }, // cacher
  { on: { e: 'host', name: 'wheel' }, do: [{ a: 'set', path: 'self.glow', v: C(0) }] }, // re-montrer
];
const tapHide = (ov) => { const rt = ov.input(); rt.pointerDown(50, 50); rt.pointerUp(50, 50); };
const wheelShow = (ov) => { ov.input().wheel(50, 50, 1); };
const byKey = (calls) => Object.fromEntries(calls.map((c) => [c.u.streamKey, c]));

test('AN-T7J2R-1 : replay-on-toggle — le sweep SETTLÉ d\'un nœud when-togglé REJOUE à la ré-apparition (repos 1 frame → côté a → re-settle) ; le toujours-présent est INTACT (époque JAMAIS perturbée)', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    dot({ at: AT, size: G('sweep', [{ p: 'pair', a: C(6), b: C(24) }, D(300)]), fill: { p: 'color', v: 0xffffffff } }, { when: WHEN_SHOWN }),
    dot({ at: { ...AT, y: C(200) }, size: M(C(6), '+', G('throb', [C(1)])), fill: { p: 'color', v: 0xff0000ff } }), // TÉMOIN toujours-présent (φ ancrée à l'époque 1000)
  ], { events: TOGGLE_EV }), F8, 8);
  const c0 = byKey(frame(ov, 1000)); // époque = 1000 ; 1re apparition = stamp shownAt = epochMs ⇒ byte-identique
  assert.equal(c0['flux:0:0:0'].data[2], 6, '1re apparition : côté a (le monde d\'avant — jamais un replay parasite)');
  assert.equal(c0['flux:0:0:0'].u.anim[2], 0, 'clock 0 à l\'époque (t0 = shownAt = epochMs à la 1re frame)');
  assert.equal(c0['flux:1:0:0'].u.anim[2], 0, 'témoin : φ 0 à l\'époque');
  frame(ov, 1300); // u = 1 : marque du settle
  const c1 = byKey(frame(ov, 1316)); // rebake
  assert.equal(c1['flux:0:0:0'].data[2], 24, 'settlé : côté b');
  assert.equal(c1['flux:0:0:0'].u.anim, undefined, 'settlé : plus de programme');
  // ── CACHER (when → 0 : le nœud n\'est plus packé) ──
  tapHide(ov);
  const c2 = frame(ov, 2000);
  assert.equal(c2.length, 1, 'caché : seul le témoin est packé');
  assert.equal(c2[0].u.streamKey, 'flux:1:0:0', 'le survivant est le témoin');
  assert.equal(c2[0].u.anim[2], 1, 'témoin : φ = 1 période (2000−1000)/1000 — le toggle n\'a PAS re-stampé le présent');
  // ── RE-MONTRER : shownAt re-stampé (3000) ≠ sT0 (1000) ⇒ dé-settle + replay ──
  wheelShow(ov);
  const c3 = byKey(frame(ov, 3000));
  assert.ok(c3['flux:0:0:0'], 'ré-apparu au pack scopé');
  assert.equal(c3['flux:0:0:0'].data[2], 24, 'frame de ré-apparition : octets CONTINUS (le repos précédent — la cadence établie du re-armé AN-12b)');
  assert.equal(c3['flux:0:0:0'].u.anim, undefined, 'frame de ré-apparition : dé-settle (continue) — le slot ne rejoue qu\'au rebake');
  assert.equal(ov.needsFrames(), true, 'settlePending armé : la boucle porte le rebake du replay');
  assert.equal(c3['flux:1:0:0'].u.anim[2], 2, 'témoin INTACT : φ = 2 périodes depuis l\'époque 1000 — epochMs JAMAIS perturbé, le témoin jamais re-stampé');
  const c4 = byKey(frame(ov, 3016)); // drain : la courbe finie REJOUE côté a
  assert.equal(c4['flux:0:0:0'].data[2], 6, 'REPLAY : les octets re-partent du côté a');
  assert.equal(c4['flux:0:0:0'].u.anim[2], Math.fround(16 / 300), 'clock re-basé : u = (3016−3000)/300 (t0 = shownAt, PAS l\'époque — f32 du fa16, EXACT au fround)');
  assert.equal(c4['flux:1:0:0'].u.anim[2], Math.fround(2.016), 'témoin : φ = 2,016 depuis l\'époque 1000 — l\'horloge du toujours-présent ne bouge JAMAIS');
  frame(ov, 3316); // u = (3316−3000)/300 ≥ 1 : re-settle
  const c5 = byKey(frame(ov, 3332));
  assert.equal(c5['flux:0:0:0'].data[2], 24, 're-settlé : côté b (marques au t0 re-basé — stable)');
  assert.equal(c5['flux:0:0:0'].u.anim, undefined, 're-settlé : slot éteint');
  assert.equal(byKey(frame(ov, 3400))['flux:0:0:0'].u.upload, 'skip', 'repos re-settlé : steady redevient skip');
});

test('AN-T7J2R-2 : fork B1 — périodique (throb) ET vifs j.1 (now/rand) re-ancrent φ/elapsed au re-show ; pick reste ⌊nowMs⌋ (indépendant d\'époque, consigné)', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    dot({ at: AT, r: C(4), rotate: M(C(0.5), '*', G('now', [])), fill: { p: 'color', v: 0xffffffff } }, { when: WHEN_SHOWN }),
    dot({ at: { ...AT, y: C(180) }, size: M(C(6), '+', G('throb', [C(1)])), fill: { p: 'color', v: 0xffffffff } }, { when: WHEN_SHOWN }),
    dot({ at: { ...AT, y: C(200) }, r: C(4), opacity: G('rand', []), fill: { p: 'color', v: 0xffffffff } }, { when: WHEN_SHOWN }),
    dot({ at: { ...AT, y: C(220) }, size: G('pick', [C(10), C(20), C(30)]), fill: { p: 'color', v: 0xffffffff } }, { when: WHEN_SHOWN }),
  ], { events: TOGGLE_EV }), F8, 8);
  const K = ['flux:0:0:0', 'flux:1:0:0', 'flux:2:0:0', 'flux:3:0:0'];
  const c0 = byKey(frame(ov, 1000)); // époque
  for (const k of K) assert.equal(c0[k].u.anim[2], 0, `${k} : clock 0 à l'époque`);
  const c1 = byKey(frame(ov, 2500));
  assert.equal(c1[K[0]].u.anim[2], 1.5, 'now : 1,5 s écoulées');
  assert.equal(c1[K[1]].u.anim[2], 1.5, 'throb : φ = 1,5 période');
  assert.equal(c1[K[2]].u.anim[2], 1500, 'rand : 1500 ms écoulées');
  // ── CACHER : plus un draw, plus une frame demandée (jamais un rAF fantôme caché) ──
  tapHide(ov);
  assert.equal(frame(ov, 3000).length, 0, 'caché : zéro draw');
  assert.equal(ov.needsFrames(), false, 'caché : les vifs/périodiques ne demandent PLUS de frames');
  // ── RE-MONTRER à 5250 : époque FRAÎCHE du nœud (pré-drain : now 4,25 s / φ 4,25 / rand 4250) ──
  wheelShow(ov);
  const c2 = byKey(frame(ov, 5250));
  assert.equal(c2[K[0]].u.anim[2], 0, 'now RE-ANCRÉ : le spin redémarre à 0 (fork B1 — interaction j.1 consignée)');
  assert.equal(c2[K[1]].u.anim[2], 0, 'throb RE-ANCRÉ : φ reset (le périodique repart en phase 0)');
  assert.equal(c2[K[2]].u.anim[2], 0, 'rand RE-ANCRÉ : elapsed_ms repart à 0 (la séquence de flicker re-née)');
  const nA = 3;
  let idx = Math.floor((noiseHash(5250) + 1) * 0.5 * nA);
  if (idx >= nA) idx = nA - 1;
  assert.equal(c2[K[3]].u.anim[1], [10, 20, 30][idx], 'pick : K = args[idx(⌊nowMs⌋)] — AUCUNE époque à re-ancrer (⌊nowMs⌋ BRUT, la loi j.1b consignée)');
  assert.equal(c2[K[3]].u.anim[2], 0, 'pick : clock inerte (const)');
  const c3 = byKey(frame(ov, 5750));
  assert.equal(c3[K[0]].u.anim[2], 0.5, 'now : 0,5 s depuis la RÉ-APPARITION');
  assert.equal(c3[K[1]].u.anim[2], 0.5, 'throb : φ = 0,5 depuis la ré-apparition');
  assert.equal(c3[K[2]].u.anim[2], 500, 'rand : 500 ms depuis la ré-apparition');
  assert.equal(ov.needsFrames(), true, 're-montrés : les vifs redemandent des frames');
});

test('AN-T7J2R-3 : caché EN VOL (jamais settlé) — le re-show re-base t0 : la courbe repart de u = 0 (côté a, sans saut, dès la frame de ré-apparition)', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    dot({ at: AT, size: G('sweep', [{ p: 'pair', a: C(6), b: C(24) }, D(300)]), fill: { p: 'color', v: 0xffffffff } }, { when: WHEN_SHOWN }),
  ], { events: TOGGLE_EV }), F8, 8);
  assert.equal(frame(ov, 1000)[0].data[2], 6, 'en vol : côté a');
  const cMid = frame(ov, 1100);
  assert.equal(cMid[0].u.anim[2], Math.fround(1 / 3), 'u = 1/3 en vol (f32 du fa16)');
  tapHide(ov);
  assert.equal(frame(ov, 1150).length, 0, 'caché EN VOL : plus packé (jamais settlé — pas de marque posée)');
  assert.equal(ov.needsFrames(), false, 'caché : plus de frames demandées');
  wheelShow(ov);
  const c1 = frame(ov, 4000); // pré-drain : u = (4000−1000)/300 = 10 ⇒ settle immédiat (le nœud POPPAIT à 24)
  assert.equal(c1[0].data[2], 6, 're-show : côté a DÈS la frame de ré-apparition (jamais settlé ⇒ bake genBase direct, zéro frame de repos)');
  assert.equal(c1[0].u.anim[2], 0, 'u = (4000−4000)/300 = 0 — la courbe REPART de a (aucun saut)');
  const c2 = frame(ov, 4150);
  assert.ok(Math.abs(c2[0].u.anim[2] - 0.5) < 1e-9, 'mi-vol depuis la ré-apparition');
  frame(ov, 4300); // settle
  const c3 = frame(ov, 4316);
  assert.equal(c3[0].data[2], 24, 'settle normal au bout du re-vol : côté b');
  assert.equal(c3[0].u.anim, undefined, 'slot éteint');
  assert.equal(ov.needsFrames(), false, 'repos');
});

test('AN-T7J2R-4 : plan-neuf/dispose VIDENT le tracking — jamais un fantôme d\'époque d\'apparition (clock 0 exact au plan suivant)', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    dot({ at: AT, size: G('sweep', [{ p: 'pair', a: C(6), b: C(24) }, D(300)]), fill: { p: 'color', v: 0xffffffff } }, { when: WHEN_SHOWN }),
  ], { events: TOGGLE_EV }), F8, 8);
  frame(ov, 1000); frame(ov, 1300); frame(ov, 1316); // settlé
  tapHide(ov); frame(ov, 2000);
  wheelShow(ov); frame(ov, 3000); // shownAt(0,0) re-stampé = 3000 (dé-settle)
  assert.equal(frame(ov, 3016)[0].data[2], 6, 'sanity : le replay a bien re-parti côté a sur le plan A');
  // ── PLAN NEUF : même identité (op 0, row 0) — le stamp 3000 du plan A serait un FANTÔME ──
  ov.setPlan(mkPlan([
    dot({ at: AT, size: G('sweep', [{ p: 'pair', a: C(6), b: C(24) }, D(300)]), fill: { p: 'color', v: 0xffffffff } }),
  ]), F8, 8);
  const b0 = frame(ov, 5000); // époque B = 5000
  assert.equal(b0[0].data[2], 6, 'plan neuf : entrée côté a');
  assert.equal(b0[0].u.anim[2], 0, 'plan neuf : clock 0 EXACT (t0 = époque B — un fantôme 3000 donnerait u = 6,67)');
  // ── DISPOSE puis RÉ-USAGE : même extinction (le tracking ne survit pas) ──
  const ov2 = createFluxSceneOverlay(HOSTS);
  ov2.setPlan(mkPlan([
    dot({ at: AT, size: G('sweep', [{ p: 'pair', a: C(6), b: C(24) }, D(300)]), fill: { p: 'color', v: 0xffffffff } }, { when: WHEN_SHOWN }),
  ], { events: TOGGLE_EV }), F8, 8);
  frame(ov2, 1000); tapHide(ov2); frame(ov2, 1500); wheelShow(ov2); frame(ov2, 3000); // stamp 3000
  ov2.dispose();
  assert.equal(ov2.needsFrames(), false, 'dispose = extinction (aucune boucle fantôme)');
  ov2.setPlan(mkPlan([
    dot({ at: AT, size: G('sweep', [{ p: 'pair', a: C(6), b: C(24) }, D(300)]), fill: { p: 'color', v: 0xffffffff } }),
  ]), F8, 8);
  const d0 = frame(ov2, 7000);
  assert.equal(d0[0].u.anim[2], 0, 'après dispose + plan neuf : clock 0 exact (tracking vidé — jamais un stamp survivant)');
});

test('AN-T7J2R-5 : COMPOSITION naissance × when — le bare-pair when-gaté naît à sa PREMIÈRE matérialisation (tardive) et RE-NAÎT à chaque ré-apparition', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  // when: self.glow (0 au départ ⇒ CACHÉ d'emblée) ; click → glow 0 (cacher), wheel → glow 1 (montrer)
  ov.setPlan(mkPlan([
    dot({ at: AT, size: { p: 'pair', a: C(6), b: C(24) }, fill: { p: 'color', v: 0xffffffff } }, { when: SELF('glow') }),
  ], { events: [
    { on: { e: 'host', name: 'click' }, do: [{ a: 'set', path: 'self.glow', v: C(0) }] },
    { on: { e: 'host', name: 'wheel' }, do: [{ a: 'set', path: 'self.glow', v: C(1) }] },
  ] }), F8, 8);
  assert.equal(frame(ov, 1000).length, 0, 'when faux d\'emblée : rien de packé (l\'époque 1000 se pose quand même)');
  // ── PREMIÈRE matérialisation TARDIVE (2000) : la naissance JOUE (pré-drain : t0 = époque 1000 ⇒ u ≥ 1, entrée invisible) ──
  wheelShow(ov);
  const c0 = frame(ov, 2000);
  assert.equal(c0.length, 1, 'matérialisé');
  assert.equal(c0[0].data[2], 6, 'naissance TARDIVE : octets côté a (le sweep implicite de j.2 vive 1)');
  assert.equal(c0[0].u.anim[0], packSel(ANIM_CH.half, ANIM_KIND.fin, ANIM_EASE.smooth), 'sel naissance : half · fin · smooth');
  assert.equal(c0[0].u.anim[1], 18, 'K = b−a = +18');
  assert.equal(c0[0].u.anim[2], 0, 'clock 0 : t0 = shownAt (2000) — l\'entrée joue PLEINE à la matérialisation');
  frame(ov, 2300); // settle (RAMP_MS = 300)
  const c1 = frame(ov, 2316);
  assert.equal(c1[0].data[2], 24, 'settle : côté b (byte-id repos)');
  assert.equal(c1[0].u.anim, undefined, 'slot éteint');
  // ── CACHER puis RE-MONTRER : re-naissance (re-birth = re-entrance, composition des 2 vives) ──
  tapHide(ov);
  assert.equal(frame(ov, 3000).length, 0, 're-caché');
  wheelShow(ov);
  const c2 = frame(ov, 4000);
  assert.equal(c2[0].data[2], 24, 'frame de ré-apparition : repos continu (dé-settle, cadence AN-12b)');
  assert.equal(c2[0].u.anim, undefined, 'pas encore de slot (le rebake du drain arrive)');
  const c3 = frame(ov, 4016);
  assert.equal(c3[0].data[2], 6, 'RE-NAISSANCE : côté a re-baké');
  assert.equal(c3[0].u.anim[1], 18, 'le sweep implicite re-joue (K = +18)');
  assert.equal(c3[0].u.anim[2], Math.fround(16 / 300), 'clock re-basé à la ré-apparition (f32 du fa16)');
  frame(ov, 4316);
  const c4 = frame(ov, 4332);
  assert.equal(c4[0].data[2], 24, 're-settlé côté b — stable');
});

test('AN-T7J2R-6 : le présent se relève sur l\'ÉTAT COMPLET (buckets) — un pack SCOPÉ d\'un autre op ne fabrique NI disparition NI replay parasite du settlé', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([
    dot({ at: AT, size: M(C(4), '+', SELF('x')), fill: { p: 'color', v: 0xffffffff } }), // op 0 : self-géométrique (repack scopé sur set self.x)
    dot({ at: { ...AT, y: C(200) }, size: G('sweep', [{ p: 'pair', a: C(6), b: C(24) }, D(300)]), fill: { p: 'color', v: 0xff0000ff } }), // op 1 : sweep qui settle
  ], { events: [
    { on: { e: 'host', name: 'click' }, do: [{ a: 'set', path: 'self.x', v: C(3) }] },
  ] }), F8, 8);
  frame(ov, 1000); frame(ov, 1300);
  const c0 = byKey(frame(ov, 1316));
  assert.equal(c0['flux:1:0:0'].data[2], 24, 'op 1 settlé : côté b');
  assert.equal(c0['flux:1:0:0'].u.anim, undefined, 'op 1 : slot éteint');
  // ── pack SCOPÉ de l'op 0 SEUL : l'op 1 (hors scope) reste dans le présent (bucket re-servi) ──
  tapHide(ov); // le click porte ici `set self.x = 3` (pas un hide — le nom de l'aide est le geste)
  const c1 = byKey(frame(ov, 2000));
  assert.equal(c1['flux:0:0:0'].data[2], 4 + 3, 'op 0 repacké (self.x = 3)');
  assert.equal(c1['flux:0:0:0'].u.upload, undefined, 'op 0 : frais');
  assert.equal(c1['flux:1:0:0'].u.upload, 'skip', 'op 1 : bucket RE-SERVI (hors scope — la preuve du pack scopé)');
  assert.equal(c1['flux:1:0:0'].u.anim, undefined, 'op 1 : toujours settlé');
  // ── puis pack PLEIN (tick de donnée) : l'op 1 n'a JAMAIS quitté le présent ⇒ pas de re-stamp ⇒ pas de replay ──
  ov.advance([Float64Array.from([10, 20, 30, 40, 50, 60, 70, 90])], 8);
  const c2 = byKey(frame(ov, 2100));
  assert.equal(c2['flux:1:0:0'].data[2], 24, 'op 1 : repos INTACT au pack plein (côté b — pas de replay parasite)');
  assert.equal(c2['flux:1:0:0'].u.anim, undefined, 'op 1 : aucun slot ressuscité');
  assert.equal(ov.needsFrames(), false, 'aucun dé-settle fantôme (settlePending vide — un présent scopé au lieu du complet re-stamperait l\'op 1 ici)');
  const c3 = byKey(frame(ov, 2116));
  assert.equal(c3['flux:1:0:0'].data[2], 24, 'steady : le settlé RESTE settlé (le présent complet a tenu)');
  assert.equal(c3['flux:1:0:0'].u.upload, 'skip', 'steady : skip');
});

// ═══ T7.j.3 — anim-de-when : l'alpha-gate au fil (blink 0/1 per-frame, zéro repack) ═══

test('AN-T7J3a : `when throb() − 0.5` — packé, slot gate exact au fil, blink 0/1 au bracket CPU-miroir, opacité statique intacte, needsFrames permanent', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  // opacity 0,8 STATIQUE — le pin de l'armement SKIPPÉ : les couleurs restent foldées à 0,8
  // (un fold-à-1 parasite du gate ch0 aurait peint 255 au repos), le gate multiplie PAR-DESSUS.
  ov.setPlan(mkPlan([dot({ at: AT, r: C(4), opacity: C(0.8), fill: { p: 'color', v: 0xffffffff } }, { when: M(G('throb'), '-', C(0.5)) })]), F8, 8);
  const c0 = frame(ov, 1000);
  assert.equal(c0.length, 1, 'PACKÉ (la visibilité vit au kernel — jamais au pack)');
  assert.equal(new Uint32Array(c0[0].data.buffer)[5], rgbaToLE(0xffffffff, 0.8), 'couleurs foldées à l\'opacité STATIQUE 0,8 (l\'armement du fold est skippé pour un gate)');
  const fa = c0[0].u.anim;
  assert.ok(fa, 'le draw gaté porte son fa16');
  assert.equal(fa[0], packSel(ANIM_CH.alpha, ANIM_KIND.throb, ANIM_EASE.linear) + 16384 + 32768, 'sel = ch0·throb·linear + GATE(14) + DIR \'>\'(15) — le contrat de fil');
  assert.equal(fa[1], 0.5, 'K = LE SEUIL (0,5 — jamais une amplitude)');
  assert.equal(fa[2], 0, 'φ = 0 à l\'époque');
  assert.equal(fa[14], 0, 'animMeta.z = 0 (un gate ne porte JAMAIS de base alpha)');
  // BRACKET (miroir CPU du kernel — strate-b hors-oracle) : gate OUVERT ⟺ curve cmp_dir K
  const open = (f) => ((f[0] & 32768) !== 0 ? curveValue((f[0] >> 4) & 15, (f[0] >> 8) & 15, f[2]) > f[1] : curveValue((f[0] >> 4) & 15, (f[0] >> 8) & 15, f[2]) < f[1]);
  assert.equal(open(fa), false, 'φ = 0 : throb(0) = 0 ≯ 0,5 — alpha ×0, INVISIBLE à l\'époque (packé-mais-gaté-0)');
  const cMid = frame(ov, 1000 + THROB_S * 1000 / 2);
  const faM = cMid[0].u.anim;
  assert.ok(Math.abs(faM[2] - 0.5) < 1e-9, 'φ = 0,5 (l\'horloge avance, zéro repack)');
  assert.equal(open(faM), true, 'φ = 0,5 : throb = 1 > 0,5 — OUVERT (le blink per-frame)');
  assert.equal(cMid[0].u.upload, 'skip', 'steady : les octets se re-servent (le compositeur hôte 0 JS/frame)');
  assert.equal(ov.needsFrames(), true, 'gate périodique : frames PERMANENTES (needsFrames du gen)');
});

test('AN-T7J3b : `when throb() − 0` (⟺ throb > 0) — l\'ancien monde le CACHAIT (genBase 0 − 0 = 0) : désormais packé-gaté ; dir \'<\' au fil', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([dot({ at: AT, r: C(4), fill: { p: 'color', v: 0xffffffff } }, { when: M(G('throb'), '-', C(0)) })]), F8, 8);
  const c0 = frame(ov, 500);
  assert.equal(c0.length, 1, 'PACKÉ — le flip observable du drain (non-packé → packé-invisible-à-φ0)');
  assert.deepEqual([c0[0].u.anim[0], c0[0].u.anim[1]], [packSel(ANIM_CH.alpha, ANIM_KIND.throb, ANIM_EASE.linear) + 16384 + 32768, 0], 'slot gate au seuil 0');
  assert.equal(ov.needsFrames(), true);
  // dir '<' : `0.3 − throb()` — bit 15 UNSET au fil
  const ov2 = createFluxSceneOverlay(HOSTS);
  ov2.setPlan(mkPlan([dot({ at: AT, r: C(4), fill: { p: 'color', v: 0xffffffff } }, { when: M(C(0.3), '-', G('throb')) })]), F8, 8);
  const c2 = frame(ov2, 500);
  assert.equal(c2[0].u.anim[0], packSel(ANIM_CH.alpha, ANIM_KIND.throb, ANIM_EASE.linear) + 16384, 'dir \'<\' : bit 14 seul (15 unset)');
  assert.equal(c2[0].u.anim[1], Math.fround(0.3), 'K = seuil 0,3 (au f32 du fil)');
});

// ═══ T7.j.4 — glow Tier 2 (canal 14) au RUNTIME : le câble overlay→renderer u.glow
// (base per-draw statique — PAS gaté par anim) + le slot ch14 pulsé au fa16. ═══

test('AN-T7J4Ga : glow STATIQUE — u.glow câblé SANS programme (zéro slot, zéro rAF) ; sans glow : u.glow undefined (byte-identique)', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([dot({ at: AT, r: C(4), fill: { p: 'color', v: 0xffffffff }, glow: C(0.5) })]), F8, 8);
  const c0 = frame(ov, 1000);
  assert.equal(c0[0].u.glow, 0.5, 'u.glow = 0.5 au renderer (→ parent.w — le halo statique peint sans slot)');
  assert.equal(c0[0].u.anim, undefined, 'AUCUN programme (le glow statique n\'anime rien)');
  assert.equal(ov.needsFrames(), false, 'statique = 0 rAF (le halo est un still)');
  // sans glow : undefined (la lane reste 0 au renderer — les scènes sans glow ne bougent pas)
  const ov2 = createFluxSceneOverlay(HOSTS);
  ov2.setPlan(mkPlan([dot({ at: AT, r: C(4), fill: { p: 'color', v: 0xffffffff } })]), F8, 8);
  assert.equal(frame(ov2, 1000)[0].u.glow, undefined, 'sans glow : u.glow ABSENT (byte-identique)');
});

test('AN-T7J4Gb : glow: throb() — slot ch14 au fa16 (sel exact), clock périodique per-frame, base u.glow ABSENTE (bake 0), needsFrames ; miroir curveValue au bracket', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([dot({ at: AT, r: C(4), fill: { p: 'color', v: 0xffffffff }, glow: M(C(0.8), '*', G('throb', [])) })]), F8, 8);
  const c0 = frame(ov, 1000);
  const fa = c0[0].u.anim;
  assert.ok(fa, 'programme au fil');
  assert.equal(fa[0], packSel(ANIM_CH.glow, ANIM_KIND.throb, ANIM_EASE.linear), 'slot ch14 (glow), throb — le contrat de fil');
  assert.ok(Math.abs(fa[1] - 0.8) < 1e-6, 'K = 0,8 (P3 const·throb)');
  assert.equal(fa[2], 0, 'φ = 0 à l\'époque');
  assert.equal(c0[0].u.glow, undefined, 'base ABSENTE (throb bake 0 — le halo vit au slot seul : g = 0.8·c(φ))');
  assert.equal(ov.needsFrames(), true, 'périodique ⇒ frames permanentes (halo pulsé)');
  // mi-période : φ = 0,5 ⇒ curveValue(throb) = 1 ⇒ g = 0,8 (le kernel : max(0 + 0.8·1, 0))
  const cMid = frame(ov, 1000 + THROB_S * 1000 / 2);
  assert.ok(Math.abs(cMid[0].u.anim[2] - 0.5) < 1e-9, 'φ = 0,5 au fil');
  assert.ok(Math.abs(curveValue(ANIM_KIND.throb, ANIM_EASE.linear, cMid[0].u.anim[2]) - 1) < 1e-12, 'miroir CPU : c(0,5) = 1 — g pic 0,8');
  // les octets packés ne bougent JAMAIS (per-frame = uniformes seuls — zéro repack)
  assert.deepEqual(Array.from(cMid[0].data), Array.from(c0[0].data), 'octets byte-stables (le halo est un uniform)');
});

test('AN-T7J4Gc : glow: 0,2 + sweep(0→0,6) — base u.glow = 0,2 AVEC slot fin (résidu foldé) ; au settle : rebake base 0,8, slot éteint, 0 rAF (continuité exacte)', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(mkPlan([dot({ at: AT, r: C(4), fill: { p: 'color', v: 0xffffffff }, glow: M(C(0.2), '+', G('sweep', [{ p: 'pair', a: C(0), b: C(0.6) }, D(400)])) })]), F8, 8);
  const c0 = frame(ov, 2000);
  assert.ok(Math.abs(c0[0].u.glow - 0.2) < 1e-9, 'base = 0,2 (le résidu statique ; le sweep 0→0,6 bake côté a = 0)');
  assert.equal(c0[0].u.anim[0], packSel(ANIM_CH.glow, ANIM_KIND.fin, ANIM_EASE.smooth), 'slot ch14 fin (sweep)');
  assert.ok(Math.abs(c0[0].u.anim[1] - 0.6) < 1e-6, 'K = 0,6');
  assert.equal(ov.needsFrames(), true, 'fini en vol ⇒ frames');
  // mi-vol : clock 0,5 — la base ne bouge pas (peint = 0,2 + 0,6·c)
  const cMid = frame(ov, 2200);
  assert.ok(Math.abs(cMid[0].u.glow - 0.2) < 1e-9, 'base stable en vol');
  assert.ok(Math.abs(cMid[0].u.anim[2] - 0.5) < 1e-9, 'clock 0,5');
  // settle (u ≥ 1) : la marque tombe, le REBAKE réécrit la base au repos genBase — 0,2 + 0,6 = 0,8
  frame(ov, 2450); // la frame du settle (marque différée — patron AN-8)
  const cS = frame(ov, 2500); // le drain rebake
  assert.ok(Math.abs(cS[0].u.glow - 0.8) < 1e-9, 'settle-rebake : base = 0,8 (0,2 + sweep côté b) — la continuité du halo (0,2 + 0,6·1 au fil ≡ 0,8 rebaké)');
  assert.equal(cS[0].u.anim, undefined, 'slot éteint (settlé — le repos EST la base)');
  assert.equal(ov.needsFrames(), false, 'repos = 0 rAF');
});

// ═══ T7.j.4-text — le MIX size-de-texte au RUNTIME : affine-vol (ch13 + base aux) + settle-rebake natif ═══
// La 7e vive drainée : les glyphes CUISENT à M = max(a,b) en vol (le slot ch13 rend
// s(t) = size(t)/M ≤ 1 — MINIFY, net les 2 directions), le settle-rebake EXISTANT recuit
// à la taille finale NATIVE (slot/parent/aux éteints — byte-id à un statique).

const TS_HOSTS = { ...HOSTS, glyph: (cluster, sizePx) => ({ u0: 0, v0: 0, u1: 0.5, v1: 1, w: sizePx * 0.6, h: sizePx, dx: 0, dy: 0, advance: sizePx * 0.62, texture: 'ATLAS', sdf: 1 }) };
const SCRT = (x, y) => ({ p: 'coord', x: C(x), y: C(y), space: 'screen' });
const textNode = (props) => ({ t: 'text', parent: -1, key: null, when: null, count: null, props });

test('AN-T7J4Ta : size: sweep(12→24) sur TEXT — VOL : glyphes cuits à 24 (bake-max dès la naissance), slot ch13|bit13 + auxB + parent câblés, clock au fil ; SETTLE : rebake natif, tout éteint, 0 rAF', () => {
  const ov = createFluxSceneOverlay(TS_HOSTS);
  ov.setPlan(mkPlan([textNode({ content: { p: 'str', v: '42' }, at: SCRT(120, 80), size: G('sweep', [{ p: 'pair', a: C(12), b: C(24) }, D(300)]), color: { p: 'color', v: 0xffffffff } })]), F8, 8);
  const c0 = frame(ov, 1000).find((c) => c.k === 'tex');
  assert.ok(c0, 'draw tex rendu');
  // les glyphes portent M = 24 dès la PREMIÈRE frame (painted = 24·s(0) = 12 — minify pur,
  // jamais une magnification : le SDF reste net dans les 2 directions)
  assert.equal(c0.data[2], Math.fround((24 * 0.6) / 2), 'half-w = cuit à M = 24 (bake-max ; l\'ancien monde figeait à 12)');
  assert.equal(c0.data[3], 12, 'half-h = M/2');
  const fa = c0.u.anim;
  assert.ok(fa, 'fa16 câblé');
  assert.equal(fa[0], packSel(ANIM_CH.containerScale, ANIM_KIND.fin, ANIM_EASE.smooth) + SEL_AUXBASE, 'sel = ch13 fin smooth | SEL_AUXBASE (la base du MIX)');
  assert.equal(fa[1], 0.5, 'K = (24−12)/24 (normalisé M)');
  assert.equal(fa[2], 0, 'clock 0 à l\'époque');
  assert.equal(fa[3], 0, 'stag 0 (les glyphes scalent EN PHASE — le run entier)');
  assert.equal(c0.u.auxB, Math.round(0.5 * 65535), 'u.auxB = base a/M = 0,5 unorm16 lane FILL → animMeta.w.x (sans lui s = K·c : le texte NAÎTRAIT à moitié)');
  assert.deepEqual([...c0.u.parent], [120, 80, 0, 0], 'u.parent = l\'ANCRE du texte (le pivot du scale-affine)');
  assert.equal(c0.u.glow, undefined, 'aucune fuite vers la lane glow (parent.w reste 0)');
  // mi-vol : u = 0,5 (painted = 24·(0,5 + 0,5·smooth(0,5)) = 18 px) — octets STABLES (zéro repack)
  const cM = frame(ov, 1150).find((c) => c.k === 'tex');
  assert.ok(Math.abs(cM.u.anim[2] - 0.5) < 1e-9, 'u = 0,5 à mi-vol');
  assert.equal(cM.u.upload, 'skip', 'steady : les octets se re-servent (l\'anim vit aux uniformes SEULS)');
  assert.equal(cM.data[2], Math.fround((24 * 0.6) / 2), 'octets stables en vol (cuits à M une fois)');
  assert.equal(ov.needsFrames(), true, 'fini en vol ⇒ frames');
  // settle (u ≥ 1) : marque différée puis DRAIN — rebake natif 24 (grow : même cuisson,
  // provenance genBase), slot/aux/parent ÉTEINTS — byte-id à un texte statique 24
  frame(ov, 1400);
  const cS = frame(ov, 1450).find((c) => c.k === 'tex');
  assert.equal(cS.data[2], Math.fround((24 * 0.6) / 2), 'repos : natif 24');
  assert.equal(cS.u.anim, undefined, 'slot éteint (settle-rebake drainé)');
  assert.equal(cS.u.auxB, undefined, 'aux éteinte');
  assert.equal(cS.u.parent, undefined, 'parent éteint (identité kernel — s = 1 implicite)');
  assert.equal(ov.needsFrames(), false, 'repos = 0 rAF');
  assert.equal(frame(ov, 1500).find((c) => c.k === 'tex').u.upload, 'skip', 'post-settle : steady');
});

test('AN-T7J4Tb : SHRINK 24→12 en paire NUE — vol cuit à 24 (M = max, base aux 1,0 : s(0) = 1), settle-rebake 12 NATIF (les octets RÉTRÉCISSENT — jamais « resté scalé au repos »)', () => {
  const ov = createFluxSceneOverlay(TS_HOSTS);
  // la naissance T7.j.2 (paire nue) routée ch13 : sweep implicite 24→12, défauts RAMP_MS/smooth
  ov.setPlan(mkPlan([textNode({ content: { p: 'str', v: '4' }, at: SCRT(200, 60), size: { p: 'pair', a: C(24), b: C(12) }, color: { p: 'color', v: 0xffffffff } })]), F8, 8);
  const c0 = frame(ov, 3000).find((c) => c.k === 'tex');
  assert.equal(c0.data[2], Math.fround((24 * 0.6) / 2), 'vol : cuit à M = 24 (la GRANDE taille — minify en descendant)');
  assert.equal(c0.u.anim[0], packSel(ANIM_CH.containerScale, ANIM_KIND.fin, ANIM_EASE.smooth) + SEL_AUXBASE, 'sel ch13 | bit 13 (défauts du sweep implicite)');
  assert.equal(c0.u.anim[1], -0.5, 'K = (12−24)/24 — s : 1 → 0,5');
  assert.equal(c0.u.auxB, 65535, 'base = 1,0 (s(0) = 1 : le départ à la GRANDE taille native)');
  // settle (RAMP_MS = 300) : rebake natif 12 — le pin « jamais resté scalé » (un settle mort
  // laisserait les octets à 24 pendant que le slot s\'éteint = texte DOUBLE de la cible)
  frame(ov, 3300);
  const cS = frame(ov, 3350).find((c) => c.k === 'tex');
  assert.equal(cS.data[2], Math.fround((12 * 0.6) / 2), 'SETTLE-REBAKE : glyphes recuits à 12 NATIF (crisp au repos — le MIX complet)');
  assert.equal(cS.data[3], 6, 'half-h natif');
  assert.equal(cS.u.anim, undefined, 'plus un programme');
  assert.equal(ov.needsFrames(), false, '0 rAF au repos');
});
