// src/flux/display/scene-overlay.test.mjs — T3.c (2/2) : le runtime overlay.
// Renderer MOCK structurel : capture (méthode, count, u) — pinne la POLITIQUE d'upload
// (frame steady = 'skip' partout, repack sur advance/vue), le routage vp data/px, les
// stream keys UNIQUES et STABLES entre frames (le cache GrowBuffer du renderer est
// keyé — une clé instable re-uploaderait à chaque frame).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateScenePlanShape } from '../lang/draw.ts';
import { createFluxSceneOverlay } from './scene-overlay.ts';

const HOSTS = {
  glyph: () => null,
  asset: () => null,
  token: () => 0x8899aaff,
};
const plan = {
  v: 'scene-plan-v1',
  nodes: [
    { t: 'dot', parent: -1, key: null, when: null, count: null, props: { at: { p: 'coord', x: { p: 'bar', dx: 0 }, y: { p: 'feed', col: 0 }, space: 'data' }, r: { p: 'const', v: 4 } } },
    { t: 'line', parent: -1, key: null, when: null, count: null, props: { at: { p: 'coord', x: null, y: { p: 'const', v: 50 }, space: 'data' }, width: { p: 'const', v: 2 } } },
  ],
  events: [], pools: [], ambient: [], feeds: 1,
  budgets: { ops: 2, instances: 2 },
};
assert.equal(validateScenePlanShape(plan, 1).ok, true);
const VIEW = { i0: 0, i1: 8, sx: 10, tx: 0, sy: -1, ty: 300, rect: { x: 0, y: 0, w: 400, h: 300 } };

function mockR() {
  const calls = [];
  const grab = (k) => (cam, a, b, c, d, e) => calls.push({ k, u: k === 'mesh' ? e : c ?? b });
  return {
    calls,
    drawSceneShapes: grab('shape'), drawSceneSegs: grab('seg'), drawSceneTex: grab('tex'),
    drawSceneMesh: (cam, v, vc, ii, c, u) => calls.push({ k: 'mesh', u }),
  };
}

test('T7.b b3b — overlay.usesSubPane() : vrai ssi le plan porte un coord d\'axe sous-pane (le signal de clip)', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  const feeds = [Float64Array.from([10, 20, 30, 40, 50, 60, 70, 80])];
  const mk = (yAxis) => ({
    v: 'scene-plan-v1', events: [], pools: [], ambient: [], feeds: 1, budgets: { ops: 1, instances: 1 },
    nodes: [{ t: 'dot', parent: -1, key: null, when: null, count: null, props: { at: { p: 'coord', x: { p: 'bar', dx: 0 }, y: { p: 'feed', col: 0 }, space: 'data', ...(yAxis ? { yAxis } : {}) }, r: { p: 'const', v: 4 } } }],
  });
  const paneP = mk({ a: 'pane', s: { t: 'sym0' } });
  assert.equal(validateScenePlanShape(paneP, 1).ok, true);
  ov.setPlan(paneP, feeds, 8);
  assert.equal(ov.usesSubPane(), true, 'plan avec coord pane ⇒ usesSubPane true (clip étendu)');
  ov.setPlan(mk({ a: 'vol' }), feeds, 8);
  assert.equal(ov.usesSubPane(), false, 'plan volume-seul ⇒ false (bande dans le rect prix)');
  ov.setPlan(mk(null), feeds, 8);
  assert.equal(ov.usesSubPane(), false, 'plan prix-seul ⇒ false (clip prix exact)');
  ov.setPlan(paneP, feeds, 8);
  assert.equal(ov.usesSubPane(), true, 'ré-armé sur un plan pane');
  ov.setPlan(null, feeds, 8);
  assert.equal(ov.usesSubPane(), false, 'plan null (éteint) ⇒ reset à false');
});

test('T7.b b3 (purge A-r1) — un coord vol/pane REPACKE quand le domaine (yAxisFp) change ; prix-seul NON', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  const feeds = [Float64Array.from([10, 20, 30, 40, 50, 60, 70, 80])];
  // scène VOLUME (coord d'axe vol, pixel-baké — dépend de la bande hôte maxV)
  const volPlan = {
    v: 'scene-plan-v1', events: [], pools: [], ambient: [], feeds: 1, budgets: { ops: 1, instances: 1 },
    nodes: [{ t: 'dot', parent: -1, key: null, when: null, count: null, props: { at: { p: 'coord', x: { p: 'bar', dx: 0 }, y: { p: 'const', v: 1000 }, space: 'data', yAxis: { a: 'vol' } }, r: { p: 'const', v: 4 } } }],
  };
  assert.equal(validateScenePlanShape(volPlan, 1).ok, true);
  ov.setPlan(volPlan, feeds, 8);
  const r1 = mockR(); ov.render(r1, {}, { ...VIEW, yVol: (v) => 300 - v / 100, yAxisFp: 5000 });
  assert.ok(r1.calls.length >= 1 && r1.calls.every((c) => c.u.upload === undefined), 'frame 1 : pack plein');
  // MÊME vue viewEq (sx/tx/sy/ty/rect identiques) mais la BANDE a changé (maxV monté ⇒ yAxisFp
  // différent) : DOIT repacker pour re-projeter — sinon le coord volume reste PÉRIMÉ (A-r1)
  const r2 = mockR(); ov.render(r2, {}, { ...VIEW, yVol: (v) => 300 - v / 200, yAxisFp: 9000 });
  assert.ok(r2.calls.every((c) => c.u.upload === undefined), 'bande changée (yAxisFp) ⇒ REPACK plein, PAS skip');
  const r3 = mockR(); ov.render(r3, {}, { ...VIEW, yVol: (v) => 300 - v / 200, yAxisFp: 9000 });
  assert.ok(r3.calls.every((c) => c.u.upload === 'skip'), 'même bande (fp) ⇒ skip (steady)');
  // CONTRÔLE : une scène PRIX-SEUL ne SUR-repacke pas sur un changement de yAxisFp (usesNonPrice false)
  const ov2 = createFluxSceneOverlay(HOSTS);
  ov2.setPlan(plan, feeds, 8); // plan = prix-seul (haut du fichier)
  ov2.render(mockR(), {}, { ...VIEW, yAxisFp: 1 });
  const p2 = mockR(); ov2.render(p2, {}, { ...VIEW, yAxisFp: 999 });
  assert.ok(p2.calls.every((c) => c.u.upload === 'skip'), 'prix-seul : un changement de bande ne sur-repacke pas (viewEq ignore yAxisFp)');
});

test('O1 : frame 1 = pack+upload plein ; frames steady = skip ; advance/vue = repack', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  const feeds = [Float64Array.from([10, 20, 30, 40, 50, 60, 70, 80])];
  ov.setPlan(plan, feeds, 8);
  const r1 = mockR();
  ov.render(r1, {}, VIEW);
  assert.equal(r1.calls.length, 2, 'dot data-space + niveau px');
  assert.ok(r1.calls.every((c) => c.u.upload === undefined), 'frame 1 : upload PLEIN');
  assert.deepEqual(r1.calls[0].u.viewport, [10, 0, -1, 300], 'draw data-space : le vp de la vue');
  assert.equal(r1.calls[1].u.viewport, undefined, 'draw px : vp identité');
  // frame steady (même vue, mêmes données) : SKIP partout, clés STABLES
  const r2 = mockR();
  ov.render(r2, {}, VIEW);
  assert.ok(r2.calls.every((c) => c.u.upload === 'skip'), 'steady : skip');
  assert.deepEqual(r2.calls.map((c) => c.u.streamKey), r1.calls.map((c) => c.u.streamKey), 'clés stables entre frames');
  assert.equal(new Set(r1.calls.map((c) => c.u.streamKey)).size, 2, 'clés UNIQUES par draw');
  // advance (barre neuve) : repack + upload plein
  const feeds9 = [Float64Array.from([10, 20, 30, 40, 50, 60, 70, 80, 90])];
  ov.advance(feeds9, 9);
  const r3 = mockR();
  ov.render(r3, {}, { ...VIEW, i1: 9 });
  assert.ok(r3.calls.every((c) => c.u.upload === undefined), 'post-advance : upload plein');
  // vue déplacée (pan) : repack aussi (v1 — l'optim data-skip est différée, consignée)
  const r4 = mockR();
  ov.render(r4, {}, { ...VIEW, i1: 9, tx: -20 });
  assert.ok(r4.calls.every((c) => c.u.upload === undefined), 'vue changée : repack');
  const c = ov.counters();
  assert.equal(c.packs, 3, 'packs : init + advance + pan');
  assert.equal(c.skips, 1, 'skips : la frame steady');
});

test('O2 : setPlan(null) éteint ; dispose idempotent ; scène vide = zéro draw', () => {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.advance([], 1); // advance SANS plan : no-op TOTAL (le contrat dégradé — jamais un throw)
  ov.setPlan(null, [], 0);
  const r = mockR();
  ov.render(r, {}, VIEW);
  assert.equal(r.calls.length, 0);
  ov.setPlan(plan, [Float64Array.from([1])], 1);
  ov.setPlan(null, [], 0);
  const r2 = mockR();
  ov.render(r2, {}, VIEW);
  assert.equal(r2.calls.length, 0, 'null ÉTEINT après un plan vivant');
  ov.dispose(); ov.dispose();
});

// ── O3/O4 — blindage T3.c : dispatch par-kind PINNÉ (un mixte 4-kernels), identité de
// plan (switch ⇒ recompile, même plan ⇒ garde le programme), garde advance, compteurs ──

const HOSTS3 = {
  glyph: (cluster, sizePx) => ({ u0: 0, v0: 0, u1: 0.1, v1: 1, w: sizePx * 0.6, h: sizePx, dx: 0, dy: 0, advance: sizePx * 0.62, texture: 'ATLAS', sdf: 1 }),
  asset: () => null,
  token: () => 0x8899aaff,
};
const mkN = (t, props) => ({ t, parent: -1, key: null, when: null, count: null, props });
const CO = (x, y) => ({ p: 'coord', x, y, space: 'data' });
const planMixed = {
  v: 'scene-plan-v1',
  nodes: [
    mkN('dot', { at: CO({ p: 'bar', dx: 0 }, { p: 'feed', col: 0 }), r: { p: 'const', v: 4 } }),
    mkN('line', { at: CO(null, { p: 'const', v: 50 }) }),
    mkN('text', { content: { p: 'str', v: '42' }, at: CO({ p: 'const', v: 1 }, { p: 'const', v: 60 }) }),
    mkN('path', { d: { p: 'path', cmds: [{ c: 'M', xs: [0, -5] }, { c: 'L', xs: [5, 5] }, { c: 'L', xs: [-5, 5] }, { c: 'Z', xs: [] }] }, at: CO({ p: 'const', v: 2 }, { p: 'const', v: 40 }), fill: { p: 'color', v: 0x8844ffff } }),
  ],
  events: [], pools: [], ambient: [], feeds: 1,
  // T6 : le claim budgets est RE-COMPTÉ par le validateur — miroir exact de finish()
  // (4 prims sans repeat ⇒ instances 4, jamais un claim « au jugé »)
  budgets: { ops: 4, instances: 4 },
};
assert.equal(validateScenePlanShape(planMixed, 1).ok, true);

function mockR3() {
  const calls = [];
  return {
    calls,
    drawSceneShapes: (cam, data, count, u) => calls.push({ k: 'shape', count, u }),
    drawSceneSegs: (cam, data, count, u) => calls.push({ k: 'seg', count, u }),
    drawSceneTex: (cam, data, count, u) => calls.push({ k: 'tex', count, u }),
    drawSceneMesh: (cam, v, vc, ii, count, u) => calls.push({ k: 'mesh', count, u }),
  };
}

test('O3 : scène mixte — CHAQUE kind route vers SA méthode renderer (jamais un fourre-tout)', () => {
  const ov = createFluxSceneOverlay(HOSTS3);
  ov.setPlan(planMixed, [Float64Array.from([10, 20, 30, 40])], 4);
  const r = mockR3();
  ov.render(r, {}, VIEW);
  const kinds = {};
  for (const c of r.calls) kinds[c.k] = (kinds[c.k] ?? 0) + 1;
  assert.equal(kinds.shape, 1, 'dot → drawSceneShapes');
  assert.ok(kinds.seg >= 2, 'niveau + contour path → drawSceneSegs');
  assert.equal(kinds.tex, 1, 'text → drawSceneTex');
  assert.equal(kinds.mesh, 1, 'path fill → drawSceneMesh');
  const keys = r.calls.map((c) => c.u.streamKey);
  assert.equal(new Set(keys).size, keys.length, 'clés de stream uniques');
  const shape = r.calls.find((c) => c.k === 'shape');
  assert.deepEqual(shape.u.viewport, [VIEW.sx, VIEW.tx, VIEW.sy, VIEW.ty], 'dot pur-data : vp de la vue');
});

// ── O5 — T4.a : le runtime d'événements câblé à l'overlay (provider draws/vue courants,
// setProgram au plan NEUF seulement, état préservé au re-feed même-plan, extinction) ──

test('O5 : input()/processInput() — picke la frame AFFICHÉE, survit au même-plan, s éteint au null', () => {
  const planEv = {
    ...planMixed,
    // le dot data-space (r=4) — AVEC fill : un draw à couleurs 0 est invisible donc NON pickable (règle épinglée)
    nodes: [{ ...planMixed.nodes[0], props: { ...planMixed.nodes[0].props, fill: { p: 'color', v: 0x11aa55ff } } }],
    events: [
      { on: { e: 'host', name: 'click' }, do: [] },
      { on: { e: 'host', name: 'drag' }, do: [] },
    ],
    budgets: { ops: 1, instances: 1 },
  };
  assert.equal(validateScenePlanShape(planEv, 1).ok, true);
  const ov = createFluxSceneOverlay(HOSTS3);
  const feeds = [Float64Array.from([10, 20, 30, 40])];
  ov.setPlan(planEv, feeds, 4);
  const rt = ov.input();
  assert.equal(rt.wantsDrag(), true, 'setProgram câblé au setPlan (plan neuf) — on drag vu');
  // AVANT le premier render : aucune VUE (lastView null) ⇒ pas de pane, rien d'interactif
  assert.equal(rt.pointerDown(10, 290), false, 'pré-render : pas de vue, pas de claim');
  rt.pointerUp(10, 290);
  assert.deepEqual(ov.processInput(), [], 'pré-render : rien d affiché = aucun événement (le pane n existe pas)');
  // render (le pack pose draws + vue) : le dot barre 1 → px (10·1+0, −20+300) = (10, 280)
  ov.render(mockR3(), {}, VIEW);
  assert.equal(rt.pointerDown(10, 280), true, 'down SUR l instance packée : claim (drag déclaré)');
  rt.pointerMove(20, 280);
  const f1 = ov.processInput();
  assert.deepEqual(f1.map((f) => [f.name, f.dx]), [['drag', 10]], 'drag armé au-delà du seuil, delta cumulé');
  rt.pointerUp(20, 280);
  ov.processInput();
  // re-feed MÊME plan (identité) : l'état du runtime SURVIT (pas de reset des bords)
  rt.pointerMove(10, 280);
  ov.processInput();
  assert.equal(rt.hovered()?.op, 0, 'hover tenu');
  ov.setPlan(planEv, feeds, 4);
  assert.equal(rt.hovered()?.op, 0, 'même-plan : l état de survol/bords survit (setProgram NON re-déclenché)');
  // extinction
  ov.setPlan(null, [], 0);
  rt.pointerMove(11, 280);
  assert.deepEqual(ov.processInput(), [], 'éteint : silence total');
  assert.equal(rt.pointerDown(10, 280), false, 'éteint : plus de claim');
  ov.dispose();
});

// ── O6 — T4.b : la boucle complète actions→pack (éphémères + voile + steady) ──

test('O6 : click → spawn + flash rendus ; presDirty repacke UNE fois ; steady redevient skip', () => {
  const planAct = {
    v: 'scene-plan-v1',
    nodes: [
      mkN('dot', { at: CO({ p: 'bar', dx: 0 }, { p: 'feed', col: 0 }), r: { p: 'const', v: 4 }, fill: { p: 'color', v: 0x11aa55ff } }),
      mkN('dot', { at: { p: 'coord', x: { p: 'self', f: 'x' }, y: { p: 'self', f: 'y' }, space: 'neutral' }, r: { p: 'const', v: 6 }, fill: { p: 'color', v: 0xff8800ff }, life: { p: 'dur', ms: 800 } }),
    ],
    events: [{ on: { e: 'host', name: 'click' }, do: [
      { a: 'pool', pool: 0 },
      { a: 'effect', fx: 'flash', target: null, props: { color: { p: 'color', v: 0xff220088 }, over: { p: 'dur', ms: 300 }, amp: { p: 'const', v: 1 } } },
    ] }],
    pools: [{ prim: 1, mode: { m: 'spawn' }, cap: 256 }],
    ambient: [], feeds: 1,
    budgets: { ops: 3, instances: 257 }, // recount T6 : 2 prims ×1 + pool ×255
  };
  assert.equal(validateScenePlanShape(planAct, 1).ok, true);
  const ov = createFluxSceneOverlay(HOSTS3);
  ov.setPlan(planAct, [Float64Array.from([10, 20, 30, 40])], 4);
  const r1 = mockR3();
  ov.render(r1, {}, VIEW);
  assert.equal(r1.calls.length, 1, 'au repos : le dot retenu SEUL (template de pool exclu)');
  // click au pane → spawn + flash
  const rt = ov.input();
  rt.pointerDown(120, 130);
  rt.pointerUp(120, 130);
  ov.processInput(1000);
  const r2 = mockR3();
  ov.render(r2, {}, VIEW);
  assert.equal(r2.calls.length, 3, 'retenu + éphémère + voile flash');
  // T4.c invalidation SÉLECTIVE : le click ne salit que éphémères+effets — le dot
  // RETENU (zéro dep d'état) re-sert son stream en 'skip', seuls les frais uploadent
  const byKey = Object.fromEntries(r2.calls.map((c) => [c.u.streamKey, c.u.upload]));
  const retainedKey = Object.keys(byKey).find((k) => k.startsWith('flux:0:'));
  assert.equal(byKey[retainedKey], 'skip', 'le retenu intact re-sert (jamais re-uploadé par une action)');
  assert.ok(Object.entries(byKey).filter(([k]) => !k.startsWith('flux:0:')).every(([, u]) => u === undefined), 'éphémère + voile : upload PLEIN (frais)');
  // frame steady (aucun nouvel état) : skip intégral
  ov.processInput(1016);
  const r3 = mockR3();
  ov.render(r3, {}, VIEW);
  assert.ok(r3.calls.every((c) => c.u.upload === 'skip'), 'steady post-action : skip (presDirty drainé)');
  // le flash expire → repack, le voile tombe
  ov.processInput(1400);
  const r4 = mockR3();
  ov.render(r4, {}, VIEW);
  assert.equal(r4.calls.length, 2, 'voile expiré (300 ms), l éphémère vit (800 ms)');
  ov.dispose();
});

test('O4 : compteurs à zéro ; advance NOURRIT (garde !scene) ; SWITCH de plan recompile (identité stricte)', () => {
  const ov = createFluxSceneOverlay(HOSTS3);
  assert.deepEqual(ov.counters(), { packs: 0, skips: 0, draws: 0, packedOps: 0, animDropped: 0 }, 'zéro avant tout');
  // garde advance : un plan chargé, l'advance étend la scène (2 barres de plus)
  const planDot = { ...planMixed, nodes: [planMixed.nodes[0]], budgets: { ops: 1, instances: 1 } };
  ov.setPlan(planDot, [Float64Array.from([10, 20, 30, 40])], 4);
  const r1 = mockR3();
  ov.render(r1, {}, VIEW);
  assert.equal(r1.calls[0].count, 4, '4 barres packées');
  ov.advance([Float64Array.from([10, 20, 30, 40, 50, 60])], 6);
  const r2 = mockR3();
  ov.render(r2, {}, VIEW);
  assert.equal(r2.calls[0].count, 6, 'advance a nourri la scène EXISTANTE');
  // switch de plan (objet NEUF) : le programme suit le plan — les draws sont ceux du NOUVEAU
  const planText = { ...planMixed, nodes: [planMixed.nodes[2]], budgets: { ops: 1, instances: 1 } };
  ov.setPlan(planText, [Float64Array.from([10])], 1);
  const r3 = mockR3();
  ov.render(r3, {}, VIEW);
  assert.deepEqual([...new Set(r3.calls.map((c) => c.k))], ['tex'], 'après switch : draws du plan NEUF (recompilé)');
  ov.dispose();
});

// ── T5V.b — la ROUTE VIDÉO du render : ext se résout PER-FRAME via hosts.extFrame
//    (une GPUExternalTexture expire à la tâche — le pack ne peut pas la porter) ;
//    null ⇒ fallback résident (drawSceneTex) ; ni l'un ni l'autre ⇒ draw sauté. ──

const VID_PLAN = {
  v: 'scene-plan-v1',
  nodes: [
    { t: 'dot', parent: -1, key: null, when: null, count: null, props: { at: { p: 'coord', x: { p: 'const', v: 1 }, y: { p: 'const', v: 50 }, space: 'data' }, r: { p: 'const', v: 4 } } },
    { t: 'image', parent: -1, key: null, when: null, count: null, props: { content: { p: 'str', v: 'vid' }, at: { p: 'coord', x: { p: 'const', v: 2 }, y: { p: 'const', v: 100 }, space: 'data' } } },
  ],
  events: [], pools: [], ambient: [], feeds: 0,
  budgets: { ops: 2, instances: 2 },
};
assert.equal(validateScenePlanShape(VID_PLAN, 0).ok, true);
const vidHosts = (extResult, texture) => {
  const extCalls = [];
  return {
    extCalls,
    glyph: () => null, token: () => 0x8899aaff,
    asset: (key) => (key === 'vid' ? { texture, w: 20, h: 10, ext: 'vid' } : null),
    extFrame: (key) => { extCalls.push(key); return typeof extResult === 'function' ? extResult() : extResult; },
  };
};
function mockRVid() {
  const calls = [];
  const grab = (k) => (cam, data, count, u) => calls.push({ k, count, u });
  return { calls, drawSceneShapes: grab('shape'), drawSceneSegs: grab('seg'), drawSceneTex: grab('tex'), drawSceneTexExt: grab('texExt'), drawSceneMesh: (cam, v, vc, ii, c, u) => calls.push({ k: 'mesh', u }) };
}

test('T5VB-O1 : ext résolu ⇒ drawSceneTexExt (externalTexture per-frame, streamKey/vp/upload propagés) — RE-résolu à CHAQUE frame, skip compris', () => {
  const et1 = { __ext: 1 }, et2 = { __ext: 2 };
  let n = 0;
  const hosts = vidHosts(() => (n++ === 0 ? et1 : et2), null);
  const ov = createFluxSceneOverlay(hosts);
  ov.setPlan(VID_PLAN, [], 0);
  const r1 = mockRVid();
  ov.render(r1, {}, VIEW);
  const x1 = r1.calls.find((c) => c.k === 'texExt');
  assert.ok(x1, 'draw vidéo → drawSceneTexExt');
  assert.equal(x1.u.externalTexture, et1, 'la texture externe de CETTE frame');
  assert.equal(x1.u.upload, undefined, 'frame 1 : upload plein');
  assert.ok('anim' in x1.u, 'purge r1 A-r1-3 : le canal COMPOSITEUR (writeFa16) est câblé au draw ext — une anim de quad vidéo (KCH tex : alpha/x/y/rot) passerait ; un drop du champ serait silencieux sans ce pin');
  assert.equal(r1.calls.filter((c) => c.k === 'tex').length, 0, 'jamais le kernel tex pour un ext résolu');
  assert.equal(r1.calls.filter((c) => c.k === 'shape').length, 1, 'les autres draws inchangés');
  const r2 = mockRVid();
  ov.render(r2, {}, VIEW);
  const x2 = r2.calls.find((c) => c.k === 'texExt');
  assert.equal(x2.u.upload, 'skip', 'steady : le stream skippe (octets stables — zéro-copie)');
  assert.equal(x2.u.externalTexture, et2, 'MAIS la texture externe est RE-résolue (frame courante)');
  assert.equal(x2.u.streamKey, x1.u.streamKey, 'clé de stream STABLE entre frames');
  assert.deepEqual(hosts.extCalls, ['vid', 'vid'], 'extFrame appelé 1×/frame/draw (le signal d\'usage du gating)');
});

test('T5VB-O2 : ext null + texture résidente ⇒ FALLBACK drawSceneTex (copy-path) ; ni l\'un ni l\'autre ⇒ draw SAUTÉ sans crash', () => {
  const hostsFb = vidHosts(null, 'FBTEX');
  const ov = createFluxSceneOverlay(hostsFb);
  ov.setPlan(VID_PLAN, [], 0);
  const r = mockRVid();
  ov.render(r, {}, VIEW);
  const t = r.calls.find((c) => c.k === 'tex');
  assert.ok(t && t.u.texture === 'FBTEX' && t.u.mode === 0, 'fallback : kernel tex, texture résidente, mode image');
  assert.equal(r.calls.filter((c) => c.k === 'texExt').length, 0, 'jamais texExt sans texture externe');
  assert.deepEqual(hostsFb.extCalls, ['vid'], 'l\'usage reste noté (gating du copy-path)');
  const hostsNone = vidHosts(null, null);
  const ov2 = createFluxSceneOverlay(hostsNone);
  ov2.setPlan(VID_PLAN, [], 0);
  const r2 = mockRVid();
  ov2.render(r2, {}, VIEW);
  assert.equal(r2.calls.filter((c) => c.k === 'tex' || c.k === 'texExt').length, 0, 'vidéo pas prête : draw sauté (dégradé total)');
  assert.equal(r2.calls.filter((c) => c.k === 'shape').length, 1, 'le reste de la scène vit');
});

test('T5VB-O3 : hosts LEGACY (sans extFrame) ⇒ un draw ext sert le fallback résident ; les draws image ordinaires byte-inchangés', () => {
  const legacy = { glyph: () => null, token: () => 0x8899aaff, asset: (key) => (key === 'vid' ? { texture: 'RES', w: 8, h: 4, ext: 'vid' } : null) };
  const ov = createFluxSceneOverlay(legacy);
  ov.setPlan(VID_PLAN, [], 0);
  const r = mockRVid();
  ov.render(r, {}, VIEW);
  const t = r.calls.find((c) => c.k === 'tex');
  assert.ok(t && t.u.texture === 'RES', 'optional chaining : pas de crash, fallback servi');
  assert.equal(r.calls.filter((c) => c.k === 'texExt').length, 0, 'jamais texExt sans hosts.extFrame');
});

test('T5VB-O4 : les DEUX présents (externe résolue ET fallback résident) ⇒ l\'EXTERNE PRIME (le zéro-copie ne meurt jamais sous une résidente)', () => {
  const et = { __ext: 9 };
  const hosts = vidHosts(et, 'RES-TEX');
  const ov = createFluxSceneOverlay(hosts);
  ov.setPlan(VID_PLAN, [], 0);
  const r = mockRVid();
  ov.render(r, {}, VIEW);
  const x = r.calls.find((c) => c.k === 'texExt');
  assert.ok(x && x.u.externalTexture === et, 'drawSceneTexExt servi');
  assert.equal(r.calls.filter((c) => c.k === 'tex').length, 0, 'le kernel tex JAMAIS servi quand l\'externe est résolue — la priorité du contrat §4');
});
