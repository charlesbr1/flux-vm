// src/flux/display/scene-invalidation.test.mjs — T4.c : l'invalidation SÉLECTIVE
// (les 3 classes §7.2 par draw), les clés de stream STABLES par (op,row,seq), la
// route ALPHA (uniform-only), la discipline d'énergie (needsFrames). Le compteur
// packedOps MESURE la sélectivité — un hover ne repacke que les nœuds hover-dépendants.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateScenePlanShape } from '../lang/draw.ts';
import { compileDrawProgram } from './draw-list.ts';
import { createFluxSceneOverlay } from './scene-overlay.ts';

const C = (v) => ({ p: 'const', v });
const F = (col) => ({ p: 'feed', col });
const BAR = (dx) => ({ p: 'bar', dx });
const COORD = (x, y, space = 'data') => ({ p: 'coord', x, y, space });
const SELFPV = (f) => ({ p: 'self', f });
const HOVER = { p: 'gen', g: 'hover', args: [] };
const COLOR = (v) => ({ p: 'color', v });
const mkN = (props = {}, extra = {}) => ({ t: extra.t ?? 'dot', parent: extra.parent ?? -1, key: null, when: extra.when ?? null, count: extra.count ?? null, props });

const HOSTS = {
  glyph: (cl, s) => ({ u0: 0, v0: 0, u1: 0.1, v1: 1, w: s * 0.6, h: s, dx: 0, dy: 0, advance: s * 0.62, texture: 'A', sdf: 1 }),
  asset: () => null,
  token: () => 0x8899aaff,
};
const VIEW = { i0: 0, i1: 8, sx: 10, tx: 40, sy: -2, ty: 400, rect: { x: 40, y: 20, w: 600, h: 300 } };

function mkPlan(p) {
  const nodes = p.nodes ?? [];
  const pools = p.pools ?? [];
  const mult = nodes.map((n) => { let m = 1; let q = n.parent; while (q >= 0) { const a = nodes[q]; if (a.t === 'repeat') m *= a.count ?? 1; q = a.parent; } return m; });
  const instances = nodes.reduce((s, n, i) => s + ((n.t === 'group' || n.t === 'repeat') ? 0 : mult[i]), 0) + pools.length * 255;
  const plan = {
    v: 'scene-plan-v1', nodes, events: p.events ?? [], pools, ambient: p.ambient ?? [], feeds: p.feeds ?? 0,
    budgets: { ops: nodes.length + pools.length, instances }, // recount T6 (mult ancêtres-repeat + pools×255)
  };
  assert.equal(validateScenePlanShape(plan, plan.feeds).ok, true);
  return plan;
}
function mockR() {
  const calls = [];
  const push = (k) => (cam, data, count, u) => calls.push({ k, data, count, u });
  return { calls, drawSceneShapes: push('shape'), drawSceneSegs: push('seg'), drawSceneTex: push('tex'), drawSceneMesh: (cam, v, vc, ii, c, u) => calls.push({ k: 'mesh', count: c, u }) };
}

// la scène de référence : 4 nœuds aux 4 classes — statique pur, hover-dépendant,
// alpha-routé (opacity: self.opacity NUE), self-géométrique (at lit self.x)
const PLAN = () => mkPlan({
  feeds: 1,
  nodes: [
    mkN({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x2288ffff) }), // 0 : STATIQUE (aucune dep)
    mkN({ at: COORD(BAR(0), F(0)), r: { p: 'mod', op: '+', a: HOVER, b: C(4) }, fill: COLOR(0x11aa55ff) }), // 1 : HOVER-dep
    mkN({ at: COORD(C(2), C(100)), r: C(8), fill: COLOR(0xff8800ff), opacity: SELFPV('opacity') }), // 2 : ALPHA-routé
    mkN({ at: COORD(SELFPV('x'), SELFPV('y'), 'neutral'), r: C(5), fill: COLOR(0xff00ffff) }), // 3 : SELF-géométrique
  ],
  events: [
    { on: { e: 'host', name: 'hover' }, do: [] },
    { on: { e: 'host', name: 'click' }, do: [{ a: 'set', path: 'self.opacity', v: C(0.5) }] },
    { on: { e: 'host', name: 'wheel' }, do: [{ a: 'set', path: 'self.x', v: C(200) }] },
  ],
});
const FEEDS = [Float64Array.from([100, 100, 100, 100])];

function rigOverlay() {
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(PLAN(), FEEDS, 4);
  const r0 = mockR();
  ov.render(r0, {}, VIEW);
  return { ov, rt: ov.input(), r0 };
}

test('IV-1 : stateDeps au compile — les 4 classes détectées (héritage conteneur compris)', () => {
  const prog = compileDrawProgram(PLAN());
  assert.deepEqual(prog.stateDeps[0], { hover: false, selfFields: [], alphaOnly: false }, 'statique');
  assert.deepEqual(prog.stateDeps[1], { hover: true, selfFields: [], alphaOnly: false }, 'hover-dep');
  assert.deepEqual(prog.stateDeps[2], { hover: false, selfFields: ['opacity'], alphaOnly: true }, 'alpha-routé');
  assert.deepEqual(prog.stateDeps[3], { hover: false, selfFields: ['x', 'y'], alphaOnly: false }, 'self-géométrique AU CHAMP près');
  // héritage : un enfant sous un groupe à opacité self N'EST PAS alpha-routable (groupFx)
  const p2 = mkPlan({
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: SELFPV('opacity') } },
      mkN({ at: COORD(C(1), C(50)), r: C(3), fill: COLOR(0x11aa55ff) }, { parent: 0 }),
    ],
  });
  const prog2 = compileDrawProgram(p2);
  assert.deepEqual(prog2.stateDeps[1], { hover: false, selfFields: ['opacity'], alphaOnly: false }, 'l enfant hérite du self de l ancêtre, jamais alpha-routable');
  // héritage HOVER du conteneur + neutralité d un groupe SANS état (blindage pass 2) :
  // l enfant d un parent hover-dépendant EST hover-dépendant ; un ancêtre neutre ne
  // tue JAMAIS l alpha-route de son enfant routé.
  const p3 = mkPlan({
    nodes: [
      { t: 'group', parent: -1, key: null, when: HOVER, count: null, props: {} }, // 0 : groupe hover-gated
      mkN({ at: COORD(C(1), C(50)), r: C(3), fill: COLOR(0x11aa55ff) }, { parent: 0 }), // 1 : enfant statique
      { t: 'group', parent: -1, key: null, when: null, count: null, props: {} }, // 2 : groupe NEUTRE
      mkN({ at: COORD(C(2), C(100)), r: C(8), fill: COLOR(0xff8800ff), opacity: SELFPV('opacity') }, { parent: 2 }), // 3 : routé sous neutre
    ],
  });
  const prog3 = compileDrawProgram(p3);
  assert.equal(prog3.stateDeps[1].hover, true, 'l enfant HÉRITE du hover de l ancêtre (la jambe conteneur porte)');
  assert.equal(prog3.stateDeps[3].alphaOnly, true, 'un ancêtre NEUTRE ne tue jamais l alpha-route (l héritage ne sur-approxime pas)');
  // alphaOnly exige qu AUCUNE autre lecture d état n existe — ni dans les AUTRES
  // props (r: self.opacity → la géométrie bouge avec l opacité), ni dans WHEN
  // (when: self.opacity > .5 → la VISIBILITÉ bascule au seuil) : dans les deux cas
  // un set self.opacity doit REPACKER, jamais la route in-place.
  const p4 = mkPlan({
    nodes: [
      mkN({ at: COORD(C(1), C(50)), r: { p: 'mod', op: '+', a: SELFPV('opacity'), b: C(4) }, fill: COLOR(0x11aa55ff), opacity: SELFPV('opacity') }),
      mkN({ at: COORD(C(3), C(80)), r: C(5), fill: COLOR(0xff8800ff), opacity: SELFPV('opacity') }, { when: { p: 'mod', op: '-', a: SELFPV('opacity'), b: C(0.5) } }),
    ],
  });
  const prog4 = compileDrawProgram(p4);
  assert.equal(prog4.stateDeps[0].alphaOnly, false, 'une AUTRE prop lit self.opacity (r) : jamais alpha-routable');
  assert.equal(prog4.stateDeps[1].alphaOnly, false, 'when lit self.opacity : jamais alpha-routable (la visibilité bascule)');
  // r4 (A-r4-3) : l héritage remonte TOUS les ancêtres — profondeur ≥ 2 (un walk
  // tronqué au 1er ancêtre rendrait l enfant PROFOND stale au changement hover/self)
  const p5 = mkPlan({
    nodes: [
      { t: 'group', parent: -1, key: null, when: HOVER, count: null, props: {} }, // grand-parent hover-gated
      { t: 'group', parent: 0, key: null, when: null, count: null, props: {} }, // parent NEUTRE interposé
      mkN({ at: COORD(C(1), C(50)), r: C(3), fill: COLOR(0x11aa55ff) }, { parent: 1 }),
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: SELFPV('opacity') } }, // 2e chaîne : self au grand-parent
      { t: 'group', parent: 3, key: null, when: null, count: null, props: {} },
      mkN({ at: COORD(C(2), C(80)), r: C(3), fill: COLOR(0xff8800ff) }, { parent: 4 }),
    ],
  });
  const prog5 = compileDrawProgram(p5);
  assert.equal(prog5.stateDeps[2].hover, true, 'profondeur 2 : le hover du GRAND-parent traverse le parent neutre');
  assert.deepEqual(prog5.stateDeps[5].selfFields, ['opacity'], 'profondeur 2 : le selfField du GRAND-parent traverse aussi');
});

test('IV-2 : hover — repacke LE SEUL nœud hover-dépendant (packedOps mesuré)', () => {
  const rigRef = rigOverlay();
  const { ov, rt } = rigRef;
  const base = ov.counters().packedOps;
  rt.pointerMove(41, 200); // survole le dot statique (op 0, barre 0) — le hover CHANGE
  ov.processInput(16);
  const r = mockR();
  ov.render(r, {}, VIEW);
  assert.equal(ov.counters().packedOps - base, 1, 'UN seul nœud repacké (op 1, le hover-dépendant)');
  // la politique d upload suit : op 1 frais, les autres re-servent
  const ups = Object.fromEntries(r.calls.map((c) => [c.u.streamKey, c.u.upload]));
  for (const [k, u] of Object.entries(ups)) {
    if (k.startsWith('flux:1:')) assert.equal(u, undefined, `${k} : frais`);
    else assert.equal(u, 'skip', `${k} : re-servi`);
  }
  // le filtre onlyOps est PORTEUR : les buckets intacts re-servent le MÊME Float32Array
  // (identité d'objet — un repack fantôme des nœuds propres fabriquerait des octets neufs)
  const d0before = rigRef.r0.calls.find((c) => c.u.streamKey === 'flux:0:0:0').data;
  const d0after = r.calls.find((c) => c.u.streamKey === 'flux:0:0:0').data;
  assert.equal(d0after, d0before, 'op 0 : le buffer est LE MÊME objet (jamais repacké au hover)');
  // hover-steady (pointeur immobile) : ZÉRO repack, skip intégral
  const r2 = mockR();
  ov.processInput(32);
  ov.render(r2, {}, VIEW);
  assert.equal(ov.counters().packedOps - base, 1, 'steady : aucun repack de plus');
  assert.ok(r2.calls.every((c) => c.u.upload === 'skip'), 'steady : skip intégral');
});

test('IV-3 : route ALPHA — set self.opacity ne repacke RIEN (uniform-only)', () => {
  const { ov, rt } = rigOverlay();
  const basePacked = ov.counters().packedOps;
  const basePacks = ov.counters().packs;
  rt.pointerDown(300, 150); rt.pointerUp(300, 150); // click sur le vide → set self.opacity = 0.5
  ov.processInput(16);
  const r = mockR();
  ov.render(r, {}, VIEW);
  assert.equal(ov.counters().packedOps, basePacked, 'ZÉRO nœud repacké (la classe uniform-only)');
  assert.equal(ov.counters().packs, basePacks, 'zéro pack');
  assert.ok(r.calls.every((c) => c.u.upload === 'skip'), 'streams intacts (skip intégral)');
  // et l alpha du draw de l op 2 a bougé (l uniforme est réécrit chaque frame)
  const op2 = r.calls.find((c) => c.u.streamKey.startsWith('flux:2:'));
  assert.equal(op2.u.alpha, 0.5, 'alphaMul = self.opacity (le renderer le pousse par frame)');
  // les DEUX moitiés de la route : couleurs PLEINES (une route désarmée folderait
  // l opacité 0 initiale aux couleurs — pixels invisibles malgré l alphaMul)
  const u2 = new Uint32Array(op2.data.buffer);
  assert.equal((u2[5] >>> 24) & 255, 255, 'couleurs pleines (l opacité ne folde JAMAIS pour un nœud routé)');
});

test('IV-4 : self GÉOMÉTRIQUE — repacke le seul nœud self-dépendant non-routable', () => {
  const { ov, rt } = rigOverlay();
  const base = ov.counters().packedOps;
  rt.wheel(300, 150, 1); // → set self.x = 200
  ov.processInput(16);
  const r = mockR();
  ov.render(r, {}, VIEW);
  // le raffinement AU CHAMP : self.x ne touche que l'op 3 (qui lit x/y) — l'op 2
  // (opacity seule) reste servi tel quel
  assert.equal(ov.counters().packedOps - base, 1, 'op 3 SEUL repacké (dep au champ près)');
  const d3 = r.calls.find((c) => c.u.streamKey.startsWith('flux:3:'));
  assert.equal(d3.u.upload, undefined, 'op 3 frais');
});

test('IV-5 : clés STABLES par (op,row,seq) — un toggle de nœud ne shifte JAMAIS les voisins', () => {
  const plan = mkPlan({
    feeds: 1,
    nodes: [
      mkN({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x2288ffff) }),
      mkN({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0x11aa55ff) }, { when: HOVER }), // apparaît/disparaît au hover
      mkN({ at: COORD(C(2), C(100)), r: C(8), fill: COLOR(0xff8800ff) }),
    ],
    events: [{ on: { e: 'host', name: 'hover' }, do: [] }],
  });
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(plan, FEEDS, 4);
  const r1 = mockR();
  ov.render(r1, {}, VIEW);
  const keys1 = r1.calls.map((c) => c.u.streamKey);
  assert.deepEqual(keys1, ['flux:0:0:0', 'flux:2:0:0'], 'nœud when:hover absent au repos — les clés nomment (op,row,seq)');
  ov.input().pointerMove(41, 200); // survole op 0 barre 0 → le when:hover de l op 1 s allume À CETTE BARRE
  ov.processInput(16);
  const r2 = mockR();
  ov.render(r2, {}, VIEW);
  const keys2 = r2.calls.map((c) => c.u.streamKey);
  assert.deepEqual(keys2, ['flux:0:0:0', 'flux:1:0:0', 'flux:2:0:0'], 'le toggle INSÈRE sa clé — les voisines INCHANGÉES (jamais un shift positionnel)');
  const ups = Object.fromEntries(r2.calls.map((c) => [c.u.streamKey, c.u.upload]));
  assert.equal(ups['flux:0:0:0'], 'skip', 'voisin intact re-servi');
  assert.equal(ups['flux:2:0:0'], 'skip', 'voisin intact re-servi');
  assert.equal(ups['flux:1:0:0'], undefined, 'le togglé uploade');
});

test('IV-6 : needsFrames — la discipline d énergie (TTL wall/effet/rate/every-ms vs repos)', () => {
  // scène au repos : jamais de frame auto-entretenue
  const { ov } = rigOverlay();
  assert.equal(ov.needsFrames(), false, 'au repos : zéro frame (exactement T3)');
  // TTL wall vivant → frames ; expiré → plus de frames
  const plan = mkPlan({
    nodes: [mkN({ at: COORD(SELFPV('x'), SELFPV('y'), 'neutral'), r: C(5), fill: COLOR(0x11aa55ff), life: { p: 'dur', ms: 300 } })],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }],
  });
  const ov2 = createFluxSceneOverlay(HOSTS);
  ov2.setPlan(plan, [], 0);
  ov2.render(mockR(), {}, VIEW);
  assert.equal(ov2.needsFrames(), false, 'pool vide : repos');
  ov2.input().pointerDown(100, 100); ov2.input().pointerUp(100, 100);
  ov2.processInput(0);
  assert.equal(ov2.needsFrames(), true, 'instance à TTL wall vivante : la boucle tourne');
  ov2.processInput(301);
  assert.equal(ov2.needsFrames(), false, 'expirée : la boucle s arrête (énergie)');
  // every-ms déclaré : toujours des frames tant que le plan vit
  const plan3 = mkPlan({
    nodes: [mkN({ at: COORD(C(1), C(100)), r: C(3), fill: COLOR(0x11aa55ff) })],
    events: [{ on: { e: 'every', ms: 500, approx: false }, do: [] }],
  });
  const ov3 = createFluxSceneOverlay(HOSTS);
  ov3.setPlan(plan3, [], 0);
  assert.equal(ov3.needsFrames(), true, 'every-ms : cadence vivante');
  ov3.setPlan(null, [], 0);
  assert.equal(ov3.needsFrames(), false, 'éteint : repos');
});

test('IV-7 : fx partiel — un flash expire SANS repacker la scène (pseudo-op −1 seul)', () => {
  const plan = mkPlan({
    feeds: 1,
    nodes: [mkN({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x2288ffff) })],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'effect', fx: 'flash', target: null, props: { color: COLOR(0xff220088), over: { p: 'dur', ms: 200 }, amp: C(1) } }] }],
  });
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(plan, FEEDS, 4);
  ov.render(mockR(), {}, VIEW);
  const base = ov.counters().packedOps;
  ov.input().pointerDown(300, 150); ov.input().pointerUp(300, 150);
  ov.processInput(0);
  const r1 = mockR();
  ov.render(r1, {}, VIEW);
  assert.equal(ov.counters().packedOps - base, 1, 'armement : le pseudo-op fx SEUL');
  assert.ok(r1.calls.some((c) => c.u.streamKey.startsWith('flux:-1:')), 'le voile vit sous sa clé propre');
  const retained = r1.calls.find((c) => c.u.streamKey.startsWith('flux:0:'));
  assert.equal(retained.u.upload, 'skip', 'la scène retenue re-sert pendant le flash');
  assert.equal(ov.needsFrames(), true, 'flash actif : la boucle tourne (l expiry se peindra seule)');
  ov.processInput(201); // expiry
  assert.equal(ov.needsFrames(), false, 'flash expiré : la boucle s arrête');
  const r2 = mockR();
  ov.render(r2, {}, VIEW);
  assert.equal(ov.counters().packedOps - base, 2, 'expiry : le pseudo-op fx seul, encore');
  assert.equal(r2.calls.find((c) => c.u.streamKey.startsWith('flux:-1:')), undefined, 'voile éteint');
  assert.equal(r2.calls.find((c) => c.u.streamKey.startsWith('flux:0:')).u.upload, 'skip', 'scène JAMAIS repackée par le cycle du flash');
});
// ═══ IV-8..12 — blindage T4.c : les JAMBES fines du sweep (triage) ═══

test('IV-8 : needsFrames, jambes fines — rate armé/déclaré, latch persistant/life/expiré, every-bars', () => {
  // rate DÉCLARÉ jamais armé : repos (pas d énergie fantôme) ; ARMÉ (0 instance) : frames
  const mkRate = (ambient) => {
    const plan = mkPlan({
      nodes: [mkN({ at: COORD(SELFPV('x'), SELFPV('y'), 'neutral'), r: C(5), fill: COLOR(0x11aa55ff), life: { p: 'dur', ms: 300 } })],
      pools: [{ prim: 0, mode: { m: 'rate', r: C(2) }, cap: 256 }],
      ambient,
    });
    const ov = createFluxSceneOverlay(HOSTS);
    ov.setPlan(plan, [], 0);
    ov.render(mockR(), {}, VIEW);
    return ov;
  };
  const ovOff = mkRate([]);
  ovOff.processInput(0);
  assert.equal(ovOff.needsFrames(), false, 'rate DÉCLARÉ non armé : repos');
  const ovOn = mkRate([{ a: 'pool', pool: 0 }]);
  ovOn.processInput(0); // ambient ARME
  assert.equal(ovOn.needsFrames(), true, 'rate armé (zéro instance vivante) : la boucle tourne');
  // latch : persistant vivant = repos (piloté données) ; life-ms vivant = frames ; expiré = repos
  const mkLatch = (life) => {
    const plan = mkPlan({
      nodes: [mkN({ at: COORD(SELFPV('x'), SELFPV('y'), 'neutral'), r: C(5), fill: COLOR(0x11aa55ff), ...(life ? { life } : {}) })],
      events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'nodes', nodes: [0] }] }],
    });
    const ov = createFluxSceneOverlay(HOSTS);
    ov.setPlan(plan, [], 0);
    ov.render(mockR(), {}, VIEW);
    ov.input().pointerDown(100, 100); ov.input().pointerUp(100, 100);
    ov.processInput(50);
    return ov;
  };
  const ovP = mkLatch(null);
  assert.equal(ovP.needsFrames(), false, 'latch PERSISTANT vivant : repos (rien n expire au wall)');
  const ovL = mkLatch({ p: 'dur', ms: 300 });
  assert.equal(ovL.needsFrames(), true, 'latch life-ms vivant : frames (l expiry est due)');
  ovL.processInput(351);
  assert.equal(ovL.needsFrames(), false, 'latch expiré : repos');
  // every-BARS seul : piloté DONNÉES — jamais de frames wall
  const planB = mkPlan({
    nodes: [mkN({ at: COORD(C(1), C(100)), r: C(3), fill: COLOR(0x11aa55ff) })],
    events: [{ on: { e: 'every', bars: 2, approx: false }, do: [] }],
  });
  const ovB = createFluxSceneOverlay(HOSTS);
  ovB.setPlan(planB, [], 0);
  assert.equal(ovB.needsFrames(), false, 'every-bars seul : zéro frame wall (les données pilotent)');
});

test('IV-9 : route alpha, EXACTITUDE — valeur exacte, clamp [0,1], op 0 balayé, voisin non-routé intact', () => {
  // le nœud ROUTÉ est l OP 0 (le balayage alpha doit commencer À l op 0) + un statique voisin
  const mkA = (v) => {
    const plan = mkPlan({
      nodes: [
        mkN({ at: COORD(C(2), C(100)), r: C(8), fill: COLOR(0xff8800ff), opacity: SELFPV('opacity') }), // 0 ROUTÉ
        mkN({ at: COORD(C(4), C(100)), r: C(4), fill: COLOR(0x2288ffff) }), // 1 statique
      ],
      events: [{ on: { e: 'host', name: 'wheel' }, do: [{ a: 'set', path: 'self.opacity', v: C(v) }] }],
    });
    const ov = createFluxSceneOverlay(HOSTS);
    ov.setPlan(plan, [], 0);
    ov.render(mockR(), {}, VIEW);
    ov.input().wheel(100, 100, 1);
    ov.processInput(0);
    const r = mockR();
    ov.render(r, {}, VIEW);
    return r;
  };
  const alphaOf = (r, pfx) => r.calls.find((c) => c.u.streamKey.startsWith(pfx)).u.alpha;
  const r03 = mkA(0.3);
  assert.equal(alphaOf(r03, 'flux:0:'), 0.3, 'alphaMul = LA valeur du store, exacte (op 0 balayé)');
  assert.equal(alphaOf(r03, 'flux:1:'), 1, 'le voisin NON-routé garde alphaMul 1 (jamais contaminé par le balayage)');
  assert.equal(alphaOf(mkA(2), 'flux:0:'), 1, 'clamp HAUT : set 2 → alphaMul 1');
  assert.equal(alphaOf(mkA(-0.5), 'flux:0:'), 0, 'clamp BAS : set −0.5 → alphaMul 0');
  // le clamp tient aussi au FULL pack (chemin data-dirty : alphaDraw du packer, pas
  // seulement l update partiel de l overlay) — blindage pass 2
  const plan2 = mkPlan({
    nodes: [mkN({ at: COORD(C(2), C(100)), r: C(8), fill: COLOR(0xff8800ff), opacity: SELFPV('opacity') })],
    events: [{ on: { e: 'host', name: 'wheel' }, do: [{ a: 'set', path: 'self.opacity', v: C(3) }] }],
  });
  const ov2 = createFluxSceneOverlay(HOSTS);
  ov2.setPlan(plan2, [], 0);
  ov2.render(mockR(), {}, VIEW);
  ov2.input().wheel(100, 100, 1);
  ov2.processInput(0);
  ov2.advance([], 0); // data-dirty ⇒ repack PLEIN au prochain render
  const rf = mockR();
  ov2.render(rf, {}, VIEW);
  assert.equal(alphaOf(rf, 'flux:0:'), 1, 'FULL pack : alphaDraw clampé [0,1] (set 3 → 1) — le packer clampe comme l overlay');
});

test('IV-10 : scope self N INCLUT JAMAIS les éphémères — et le voile fx s aplatit DERNIER', () => {
  const plan = mkPlan({
    feeds: 1,
    nodes: [
      mkN({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x2288ffff) }), // 0 statique
      mkN({ at: COORD(C(2), C(100)), r: C(8), fill: COLOR(0xff8800ff), opacity: SELFPV('opacity') }), // 1 routé
      mkN({ at: COORD(SELFPV('x'), SELFPV('y'), 'neutral'), r: C(5), fill: COLOR(0x11aa55ff), life: { p: 'dur', ms: 60_000 } }), // 2 template pool
    ],
    pools: [{ prim: 2, mode: { m: 'spawn' }, cap: 256 }],
    events: [
      { on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] },
      { on: { e: 'host', name: 'wheel' }, do: [{ a: 'set', path: 'self.opacity', v: C(0.4) }] },
      { on: { e: 'host', name: 'enter' }, do: [{ a: 'effect', fx: 'flash', target: null, props: { color: COLOR(0xff220088), over: { p: 'dur', ms: 200 }, amp: C(1) } }] },
    ],
  });
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(plan, FEEDS, 4);
  ov.render(mockR(), {}, VIEW);
  // spawn une instance (pool packé une fois), puis un set self PUR : le pool re-sert
  ov.input().pointerDown(300, 150); ov.input().pointerUp(300, 150);
  ov.processInput(10); // click (spawn) + enter (flash) + wheel absent
  ov.render(mockR(), {}, VIEW);
  ov.input().wheel(310, 160, 1);
  ov.processInput(20);
  const r = mockR();
  ov.render(r, {}, VIEW);
  const poolCall = r.calls.find((c) => c.u.streamKey.startsWith('flux:2:'));
  assert.ok(poolCall, 'l instance éphémère vit');
  assert.equal(poolCall.u.upload, 'skip', 'set self PUR : le stream du pool RE-SERT (jamais dans le scope self)');
  // l ordre d aplatissement : ops réguliers ASCENDANTS puis le pseudo-op −1 DERNIER
  const opsSeq = r.calls.map((c) => Number(c.u.streamKey.split(':')[1]));
  const regs = opsSeq.filter((o) => o >= 0);
  assert.deepEqual(regs, [...regs].sort((a, b) => a - b), 'ops réguliers en ordre ascendant');
  assert.equal(opsSeq[opsSeq.length - 1], -1, 'le voile fx S APLATIT DERNIER (peint au-dessus, jamais avant)');
});

test('IV-11 : TTL-barres, jambes fines — bar 0 compte, pré-données immortel, latch exact, mort silencieuse', () => {
  const mk = (n0, feeds0, lifeBars, latchLife) => {
    const plan = mkPlan({
      feeds: 1,
      nodes: [
        mkN({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0x2288ffff) }), // 0 retenu
        mkN({ at: COORD(SELFPV('x'), SELFPV('y'), 'neutral'), r: C(5), fill: COLOR(0x11aa55ff), life: { p: 'span', bars: lifeBars } }), // 1 pool
        mkN({ at: COORD(SELFPV('x'), SELFPV('y'), 'neutral'), r: C(6), fill: COLOR(0xff0000ff), life: { p: 'span', bars: latchLife } }), // 2 latch
      ],
      pools: [{ prim: 1, mode: { m: 'spawn' }, cap: 256 }],
      events: [
        { on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] },
        { on: { e: 'host', name: 'click' }, do: [{ a: 'nodes', nodes: [2] }] },
      ],
    });
    const ov = createFluxSceneOverlay(HOSTS);
    ov.setPlan(plan, feeds0, n0);
    ov.render(mockR(), {}, VIEW);
    ov.input().pointerDown(100, 100); ov.input().pointerUp(100, 100);
    ov.processInput(10);
    return ov;
  };
  const alive = (ov) => [ov.input().ephemerals().instancesOf(1).length, ov.input().ephemerals().instancesOf(2).length];
  // né à la barre 0 (n=1) : la barre 0 COMPTE (le gel bornBar ancre bien à 0)
  const ovZ = mk(1, [Float64Array.from([100])], 1, 1);
  assert.deepEqual(alive(ovZ), [1, 1], 'nés barre 0, vivants');
  ovZ.advance([Float64Array.from([100, 100])], 2);
  ovZ.processInput(20);
  assert.deepEqual(alive(ovZ), [0, 0], '+1 barre : life 1 barre EXPIRE — né barre 0 n est PAS pré-données');
  // né PRÉ-données (n=0, bar −1) : le TTL-barres est INOPÉRANT (pas d ancre) — consigné
  const ovP = mk(0, [Float64Array.from([])], 1, 1);
  assert.deepEqual(alive(ovP), [1, 1], 'nés pré-données (bar −1), vivants');
  ovP.advance([Float64Array.from([100, 100, 100])], 3);
  ovP.processInput(20);
  assert.deepEqual(alive(ovP), [1, 1], 'pré-données : jamais purgé-barres (pas d ancre bornBar — sémantique v1)');
  // latch life 2 barres né barre 2 : vivant à +1, mort à +2 EXACT — et la mort ne
  // ré-salit PLUS rien ensuite (le purgé reste purgé en silence)
  const ovL = mk(3, [Float64Array.from([100, 100, 100])], 9, 2);
  ovL.advance([Float64Array.from([100, 100, 100, 100])], 4);
  ovL.processInput(20);
  assert.equal(alive(ovL)[1], 1, 'latch life 2 : VIVANT à +1 barre (jamais purgé trop tôt)');
  ovL.advance([Float64Array.from([100, 100, 100, 100, 100])], 5);
  ovL.processInput(30);
  assert.equal(alive(ovL)[1], 0, 'latch life 2 : MORT à +2 barres exactement');
  ovL.render(mockR(), {}, VIEW); // draine le dirty de la purge
  ovL.advance([Float64Array.from([100, 100, 100, 100, 100, 100])], 6);
  const scope = ovL.input().consumeDirtyScope();
  assert.equal(scope === null || scope.eph === false, true, 'avance APRÈS la mort : le mort ne ré-salit jamais l éphémère');
  // life 0 BARRES (légal — validateur bars ≥ 0) : meurt à la PREMIÈRE avance (ttlBars=0 compte)
  const ov00 = mk(2, [Float64Array.from([100, 100])], 0, 0);
  assert.deepEqual(alive(ov00), [1, 1], 'life 0 barres : vivants à la naissance');
  ov00.advance([Float64Array.from([100, 100, 100])], 3);
  ov00.processInput(40);
  assert.deepEqual(alive(ov00), [0, 0], 'life 0 barres : morts à la PREMIÈRE avance — la jambe ttlBars ≥ 0 porte le zéro');
});

test('IV-12 : clés seq — un path (mesh + contour) tient DEUX clés distinctes sur (op,row)', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const plan = mkPlan({
    nodes: [mkN({ d: { p: 'path', cmds }, at: COORD(C(5), C(100)), fill: COLOR(0x8844ffff) }, { t: 'path' })],
  });
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(plan, [], 0);
  const r = mockR();
  ov.render(r, {}, VIEW);
  const keys = r.calls.map((c) => c.u.streamKey);
  assert.deepEqual(keys, ['flux:0:0:0', 'flux:0:0:1'], 'mesh :0 + contour :1 — le seq sépare les sous-draws d une même (op,row)');
});

test('IV-13 : opacity + hover dans LA MÊME frame — le raccourci alpha ne mange JAMAIS le hover', () => {
  // la 3e jambe de onlyOpacity (`!scope.hover`) : si le self touché = {opacity} MAIS que
  // le hover a AUSSI bougé cette frame, le raccourci uniform-only doit céder — le nœud
  // hover-dépendant se repacke ET l alpha routé suit.
  const plan = mkPlan({
    feeds: 1,
    nodes: [
      mkN({ at: COORD(BAR(0), F(0)), r: { p: 'mod', op: '+', a: HOVER, b: C(4) }, fill: COLOR(0x11aa55ff) }), // 0 hover-dep
      mkN({ at: COORD(C(2), C(100)), r: C(8), fill: COLOR(0xff8800ff), opacity: SELFPV('opacity') }), // 1 routé
    ],
    events: [
      { on: { e: 'host', name: 'hover' }, do: [] },
      { on: { e: 'host', name: 'wheel' }, do: [{ a: 'set', path: 'self.opacity', v: C(0.6) }] },
    ],
  });
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(plan, FEEDS, 4);
  ov.render(mockR(), {}, VIEW);
  const base = ov.counters().packedOps;
  // wheel AU-DESSUS de la barre 0 du nœud hover-dep : le MÊME process porte
  // set self.opacity (scope {opacity}) ET le changement de hover (vide → instance)
  ov.input().wheel(41, 200, 1);
  ov.processInput(16);
  const r = mockR();
  ov.render(r, {}, VIEW);
  assert.ok(ov.counters().packedOps - base >= 1, 'le nœud hover-dépendant SE REPACKE (le hover n est jamais mangé)');
  const hoverCall = r.calls.find((c) => c.u.streamKey.startsWith('flux:0:'));
  assert.equal(hoverCall.u.upload, undefined, 'op 0 frais (le raccourci alpha ne l avale pas)');
  const routed = r.calls.find((c) => c.u.streamKey.startsWith('flux:1:'));
  assert.equal(routed.u.alpha, 0.6, 'et l alpha routé atterrit dans la MÊME frame (par repack OU in-place — la route est libre, le résultat non)');
});

test('IV-14 : opacité éphémère PER-INSTANCE — routée, in-place ET foldée (jamais served[0] pour tous)', () => {
  // A/B r1 convergents : le hoist row=0 gelait l opacité de toutes les instances.
  const plan = mkPlan({
    nodes: [mkN({ at: COORD(C(200), C(150), 'neutral'), r: C(5), fill: COLOR(0x11aa55ff), opacity: SELFPV('opacity'), life: { p: 'dur', ms: 60_000 } })], // ancre CONST : opacity = SEULE lecture d état ⇒ alphaOnly
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
    events: [
      { on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] },
      { on: { e: 'host', name: 'wheel' }, do: [{ a: 'set', path: 'self.opacity', v: C(0.9) }] },
    ],
    ambient: [{ a: 'set', path: 'self.opacity', v: C(0.2) }],
  });
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(plan, [], 0);
  ov.render(mockR(), {}, VIEW);
  ov.input().pointerDown(100, 100); ov.input().pointerUp(100, 100);
  ov.processInput(10); // spawn#1 : snapshot opacity 0.2
  ov.input().wheel(100, 100, 1);
  ov.processInput(20); // store → 0.9
  ov.input().pointerDown(200, 150); ov.input().pointerUp(200, 150);
  ov.processInput(30); // spawn#2 : snapshot 0.9
  const r = mockR();
  ov.render(r, {}, VIEW);
  // c2.a (ruling GO-B) : l'op éphémère batchable est DÉ-CLASSIFIÉ alphaOnly à la
  // compile — UN draw batché, alpha NEUTRE, opacités per-instance FOLDÉES aux couleurs.
  const foldOf = (rr) => {
    const out = [];
    for (const c of rr.calls.filter((x) => x.k === 'shape' && x.u.streamKey.startsWith('flux:0:'))) {
      const u = new Uint32Array(c.data.buffer, c.data.byteOffset, c.data.length);
      for (let j = 0; j < c.count; j++) out.push(u[j * 10 + 5] >>> 24);
    }
    return out.sort((a, b) => a - b);
  };
  assert.deepEqual(r.calls.filter((c) => c.u.streamKey.startsWith('flux:0:')).map((c) => c.u.alpha), [1], 'UN draw batché, alphaMul NEUTRE (la route per-draw ne peut pas porter N opacités)');
  assert.deepEqual(foldOf(r), [51, 230], 'FULL pack : chaque instance SON opacité — FOLDÉE (round(255·0,2)=51, round(255·0,9)=230)');
  // set self.opacity ⇒ REPACK de l'op (le chemin in-place laisserait le batch GELÉ —
  // la dé-classification compile route le scope {opacity} vers dirtyOps)
  ov.input().wheel(110, 110, 1); // set 0.9 → store inchangé MAIS scope opacity sale
  ov.processInput(40);
  const r2 = mockR();
  ov.render(r2, {}, VIEW);
  assert.deepEqual(foldOf(r2), [51, 230], 'repack : les snapshots per-instance SURVIVENT (jamais served[0] pour tous)');
  assert.ok(r2.calls.some((c) => c.u.streamKey.startsWith('flux:0:') && c.u.upload !== 'skip'), 'le scope opacity REPACKE l\'op batché (l\'in-place serait un gel — le trou IV-14 c2.a)');
  // jambe PACK PURE : un data-dirty (advance) force le FULL pack SANS scope self
  ov.advance([], 0);
  const r3 = mockR();
  ov.render(r3, {}, VIEW);
  assert.deepEqual(foldOf(r3), [51, 230], 'PACK pur : per-instance aussi — la boucle ré-évalue l opacité PAR rangée');
});

test('IV-10b : le voile fx reste DERNIER même après un repack PARTIEL pendant un flash vivant', () => {
  // B r1 R-B : la réinsertion de clé d un repack partiel poussait l op APRÈS le −1
  // dans l ordre d insertion des buckets — seul le SORT le remet dernier.
  const plan = mkPlan({
    feeds: 1,
    nodes: [
      mkN({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x2288ffff) }), // 0 statique
      mkN({ at: COORD(SELFPV('x'), SELFPV('y'), 'neutral'), r: C(5), fill: COLOR(0xff00ffff) }), // 1 self-géo
    ],
    events: [
      { on: { e: 'host', name: 'click' }, do: [{ a: 'effect', fx: 'flash', target: null, props: { color: COLOR(0xff220088), over: { p: 'dur', ms: 5000 }, amp: C(1) } }] },
      { on: { e: 'host', name: 'wheel' }, do: [{ a: 'set', path: 'self.x', v: C(240) }] },
    ],
  });
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(plan, FEEDS, 4);
  ov.render(mockR(), {}, VIEW);
  ov.input().pointerDown(300, 150); ov.input().pointerUp(300, 150);
  ov.processInput(10); // flash VIVANT (5 s)
  ov.render(mockR(), {}, VIEW);
  ov.input().wheel(310, 160, 1);
  ov.processInput(20); // set self.x → repack PARTIEL de l op 1 pendant le flash
  const r = mockR();
  ov.render(r, {}, VIEW);
  const ops = r.calls.map((c) => Number(c.u.streamKey.split(':')[1]));
  assert.equal(ops[ops.length - 1], -1, 'le voile s aplatit DERNIER même après réinsertion (le sort porte, pas l ordre d insertion)');
  const regs = ops.filter((o) => o >= 0);
  assert.deepEqual(regs, [...regs].sort((a, b) => a - b), 'et les ops réguliers restent ascendants');
});

test('IV-15 : opacité FOLDÉE per-row (non-alphaOnly) — le fold multiplie l opacité du RANG par celle du groupe', () => {
  // A r2 (NM-1/NM-2) : la jambe FOLD du fix per-row (templates non-alphaOnly) n avait
  // aucun pin — le gel row-0 du fold ET la perte du ×fx.opacity survivaient la suite
  // pleine. (1) pack pur : groupe opacité 0,5 > repeat ×2 > dot per-opacity [0.4, 0.8]
  // ⇒ alphas foldées EXACTES [51, 102] — discriminent les DEUX mutations d un coup
  // (gel row-0 → [51, 51] ; perte du groupe → [51, 204]).
  const plan = mkPlan({
    nodes: [
      mkN({ opacity: C(0.5) }, { t: 'group' }),
      mkN({}, { t: 'repeat', parent: 0, count: 2 }),
      mkN({ at: COORD(C(1), C(100)), size: C(4), fill: COLOR(0xffffffff), opacity: { p: 'per', vals: [C(0.4), C(0.8)] } }, { parent: 1 }),
    ],
  });
  assert.equal(!!compileDrawProgram(plan).stateDeps[2]?.alphaOnly, false, 'précondition ARMÉE : opacity per (pas self nue) ⇒ non-alphaRoute ⇒ FOLD');
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(plan, [], 0);
  const r = mockR();
  ov.render(r, {}, VIEW);
  const folded = r.calls.filter((c) => c.k === 'shape').map((c) => new Uint32Array(c.data.buffer, c.data.byteOffset, c.data.length)[5] >>> 24).sort((a, b) => a - b);
  assert.deepEqual(folded, [51, 102], 'fold per-row : round(255·0,4·0,5)=51 et round(255·0,8·0,5)=102 — le RANG × le groupe, jamais le row-0 gelé ni le groupe perdu');
  // (2) la classe canonique RUNTIME : pool PULSANT (r lit self.glow) + FADANT (opacity
  // lit self.opacity) ⇒ 2e lecture self ⇒ alphaOnly=false ⇒ l éphémère FOLDE per-instance
  const plan2 = mkPlan({
    nodes: [mkN({ at: COORD(C(200), C(150), 'neutral'), r: { p: 'mod', op: '+', a: SELFPV('glow'), b: C(5) }, fill: COLOR(0x11aa55ff), opacity: SELFPV('opacity') })],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
    events: [
      { on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] },
      { on: { e: 'host', name: 'wheel' }, do: [{ a: 'set', path: 'self.opacity', v: C(0.9) }] },
    ],
    ambient: [{ a: 'set', path: 'self.opacity', v: C(0.2) }],
  });
  assert.equal(compileDrawProgram(plan2).stateDeps[0]?.alphaOnly, false, 'précondition ARMÉE : glow = 2e lecture self ⇒ non-alphaOnly ⇒ FOLD');
  const ov2 = createFluxSceneOverlay(HOSTS);
  ov2.setPlan(plan2, [], 0);
  ov2.render(mockR(), {}, VIEW);
  ov2.input().pointerDown(100, 100); ov2.input().pointerUp(100, 100);
  ov2.processInput(10); // spawn#1 : snapshot opacity 0.2
  ov2.input().wheel(100, 100, 1);
  ov2.processInput(20); // store → 0.9
  ov2.input().pointerDown(200, 150); ov2.input().pointerUp(200, 150);
  ov2.processInput(30); // spawn#2 : snapshot 0.9
  const r2 = mockR();
  ov2.render(r2, {}, VIEW);
  const folded2 = [];
  for (const c of r2.calls.filter((x) => x.k === 'shape')) {
    const u = new Uint32Array(c.data.buffer, c.data.byteOffset, c.data.length);
    for (let j = 0; j < c.count; j++) folded2.push(u[j * 10 + 5] >>> 24);
  }
  folded2.sort((a, b) => a - b);
  assert.deepEqual(folded2, [51, 230], 'éphémères foldés per-instance (c2.a : UN draw batché, slots 5/14) : round(255·0,2)=51 et round(255·0,9)=230 — jamais served[0] pour tous');
});

test('IV-16 : pool.prim ENFANT-DE-REPEAT = mort-silencieux v1 (racine ≠ prim) — tripwire de l as-built', () => {
  // A r3 M-NEW-3 (résolution) : la SEULE voie plan+compile-valide vers un per débordé
  // par les éphémères serait un pool.prim pointant un enfant de repeat (per hors repeat
  // = forge compile). Or côté pack rootOpOf remonte au TOP-LEVEL (= le repeat) tandis
  // que poolByRoot est clé par PRIM ⇒ instancesOf(racine) = vide : les spawns ne
  // packent JAMAIS (pools = prims PLATES par design v1). La garde clamp
  // vals[Math.min(row, len−1)] est donc DÉFENSIVE-INATTEIGNABLE (classée au TRIAGE) et
  // CE test pinne le mort-silencieux : si un jour les pools profonds sont câblés
  // (T6/T7), il rougit et exige de re-juger le clamp + un diag au validateur.
  const plan = mkPlan({
    nodes: [
      mkN({}, { t: 'repeat', count: 2 }),
      mkN({
        at: COORD(C(200), C(150), 'neutral'), r: C(5),
        fill: { p: 'per', vals: [COLOR(0xff0000ff), COLOR(0x11aa55ff)] },
        opacity: { p: 'per', vals: [C(0.3), C(0.6)] },
      }, { parent: 0 }),
    ],
    pools: [{ prim: 1, mode: { m: 'spawn' }, cap: 256 }],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }],
  });
  assert.deepEqual([...compileDrawProgram(plan).ephemeralOps], [1], 'précondition ARMÉE : le compile ACCEPTE (ephemeralOps=[1]) — le mort-silencieux est runtime, pas une forge');
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(plan, [], 0);
  ov.render(mockR(), {}, VIEW);
  for (let k = 0; k < 3; k++) {
    ov.input().pointerDown(100, 100); ov.input().pointerUp(100, 100);
    ov.processInput(10 + k * 10);
  }
  const r = mockR();
  ov.render(r, {}, VIEW);
  assert.equal(r.calls.filter((c) => c.k === 'shape').length, 0, 'v1 as-built : AUCUN draw (le template profond ne packe jamais) — sans throw ni corruption');
});

test('IV-17 : pool.prim = le REPEAT ancêtre — la voie VIVANTE du per débordé (C11 réfutée) : clamp pinné aux 5 sites', () => {
  // A r4 (MAJEUR) : C11 disait « seule voie = prim→enfant » (morte) — l énumération
  // manquait prim = l ANCÊTRE : rootOpOf(enfant) = prim ⇒ instancesOf NON-vide ⇒ les
  // enfants packent rangée=INSTANCE, et la rangée 2 DÉBORDE les per (len 2). Le clamp
  // vals[Math.min(row, len−1)] est PORTEUR (retiré ⇒ vals[2]=undefined explose) —
  // pinné aux 5 SITES (:150 scalarAt via opacity, :199 paintAt via fill,
  // :232 componentPx via at-composantes-per NEUTRAL, :259 coordData via
  // at-composantes-per DATA [purge r5 — l adjudication « défensif » du r4 confondait
  // per-de-COORD (rejeté shape, per-shape-probe.mjs) et per-de-COMPOSANTE (accepté,
  // whitelisté coordIsPureData) : les DEUX routes d espace s énumèrent], :759 textAt
  // via content — labels de LONGUEURS distinctes, le mock glyphe étant aveugle aux
  // codepoints).
  const plan = mkPlan({
    nodes: [
      mkN({}, { t: 'repeat', count: 2 }),
      mkN({
        at: COORD({ p: 'per', vals: [C(180), C(220)] }, { p: 'per', vals: [C(140), C(160)] }, 'neutral'),
        r: C(5),
        fill: { p: 'per', vals: [COLOR(0xff0000ff), COLOR(0x11aa55ff)] },
        opacity: { p: 'per', vals: [C(0.3), C(0.6)] },
      }, { parent: 0 }),
      mkN({ // jambe DATA-SPACE (r5) : per-composante en space 'data' → route coordData :259
        at: COORD({ p: 'per', vals: [C(3), C(7)] }, C(100), 'data'),
        r: C(4), fill: COLOR(0x8888ffff),
      }, { parent: 0 }),
      mkN({
        at: COORD({ p: 'per', vals: [C(180), C(220)] }, C(180), 'neutral'),
        content: { p: 'per', vals: [{ p: 'str', v: 'a' }, { p: 'str', v: 'bb' }] },
        size: C(10), color: COLOR(0xffffffff),
      }, { parent: 0, t: 'text' }),
    ],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }],
  });
  const ov = createFluxSceneOverlay(HOSTS);
  ov.setPlan(plan, [], 0);
  ov.render(mockR(), {}, VIEW);
  for (let k = 0; k < 3; k++) { // 3 spawns > 2 vals : la rangée 2 déborde TOUS les per
    ov.input().pointerDown(100, 100); ov.input().pointerUp(100, 100);
    ov.processInput(10 + k * 10);
  }
  const r = mockR();
  ov.render(r, {}, VIEW);
  // c2.a : les DEUX pools de dots sont BATCHÉS (1 draw count-3 chacun) — lectures
  // PER-INSTANCE ; le classement des calls se fait au fill de l'instance 0
  // (0xff8888 = le dot DATA-space, constant ; le neutral porte les fills per).
  const instsOf = (c) => {
    const u = new Uint32Array(c.data.buffer, c.data.byteOffset, c.data.length);
    return Array.from({ length: c.count }, (_, j) => ({ u5: u[j * 10 + 5], x: c.data[j * 10], y: c.data[j * 10 + 1] }));
  };
  const shapeCalls = r.calls.filter((c) => c.k === 'shape');
  const dataCall = shapeCalls.find((c) => (new Uint32Array(c.data.buffer, c.data.byteOffset, c.data.length)[5] & 0xffffff) === 0xff8888);
  const neutralCall = shapeCalls.find((c) => (new Uint32Array(c.data.buffer, c.data.byteOffset, c.data.length)[5] & 0xffffff) !== 0xff8888);
  const shapes = neutralCall ? instsOf(neutralCall) : [];
  assert.equal(shapes.length, 3, 'précondition ARMÉE : la voie prim=ancêtre PACKE (3 instances batchées — ≠ IV-16)');
  assert.equal(dataCall ? dataCall.count : 0, 3, 'précondition ARMÉE : le dot DATA-space packe aussi (3 instances)');
  assert.deepEqual(shapes.map((i) => i.u5 >>> 24).sort((a, b) => a - b), [77, 153, 153], 'opacités per : rangée 2 CLAMPÉE à la dernière (153) — scalarAt :150');
  assert.equal(shapes.map((i) => i.u5 & 0xffffff).filter((v) => v === 0x55aa11).length, 2, 'fills per : rangée 2 clampe au vert — paintAt :199');
  assert.deepEqual(shapes.map((i) => i.x).sort((a, b) => a - b), [180, 220, 220], 'x-composante per du dot : rangée 2 clampe à 220 — componentPx :232 (jambe x)');
  assert.deepEqual(shapes.map((i) => i.y).sort((a, b) => a - b), [140, 160, 160], 'y-composante per du dot : rangée 2 clampe à 160 — componentPx :232 (jambe y)');
  const dataDots = dataCall ? instsOf(dataCall).map((i) => i.x) : [];
  assert.deepEqual(dataDots.sort((a, b) => a - b), [3, 7, 7], 'per-COMPOSANTE en DATA-space : rangée 2 clampée à 7 — coordData :259 (la route que neutral ne prend jamais)');
  const texts = r.calls.filter((c) => c.k === 'tex');
  assert.deepEqual(texts.map((c) => c.count).sort((a, b) => a - b), [1, 2, 2], 'contenus per : rangée 2 clampe à « bb » (2 glyphes) — textAt :759');
  const xs = texts.map((c) => c.data[0]);
  assert.equal(xs.filter((x) => x > 200).length, 2, 'x-composante per : rangée 2 clampe à 220 — componentPx :232');
});

test('IV-18 : per NICHÉ sous mod/neg en DATA-space — reclassé PX (coordData n unwrap que le top-level)', () => {
  // A r6 (MEDIUM, bug prod hérité T3.c) : coordIsPureData récursait dans mod/neg/per
  // mais coordData.comp n unwrap QUE le per top-level et evalScalarPV n a pas de case
  // per ⇒ un per niché en data CRASHAIT le packer dès row 0 (contrat : plan validé ⇒
  // jamais un throw ; la route px, elle, récurse). Fix : le classifieur ne laisse en
  // data que le per TOP-LEVEL ; niché ⇒ route PX. Le bare per top-level RESTE data
  // (la jambe data d IV-17 ne bouge pas).
  const mk = (xpv) => mkPlan({
    nodes: [
      mkN({}, { t: 'repeat', count: 2 }),
      mkN({ at: { p: 'coord', x: xpv, y: C(100), space: 'data' }, r: C(4), fill: COLOR(0x11aa55ff) }, { parent: 0 }),
    ],
  });
  const render = (plan) => {
    const ov = createFluxSceneOverlay(HOSTS);
    ov.setPlan(plan, [], 0);
    const r = mockR();
    ov.render(r, {}, VIEW);
    return r.calls.filter((c) => c.k === 'shape');
  };
  // mod(per, ·10) : SANS throw, route PX — x px = 10·(3·10)+40 = 340 et 10·(7·10)+40 = 740
  const sMod = render(mk({ p: 'mod', op: '*', a: { p: 'per', vals: [C(3), C(7)] }, b: C(10) }));
  assert.equal(sMod.length, 2, 'précondition : 2 rangées packées'); // r7-INFO : l ancien assert projetait c.u.space (inerte) puis jetait la projection — seul le count mordait
  assert.deepEqual(sMod.map((c) => c.data[0]).sort((a, b) => a - b), [340, 740], 'per niché (mod) : positions PROJETÉES px (route px), jamais un throw');
  // neg(per) : idem — x px = 10·(−3)+40 = 10 et 10·(−7)+40 = −30
  const sNeg = render(mk({ p: 'neg', a: { p: 'per', vals: [C(3), C(7)] } }));
  assert.deepEqual(sNeg.map((c) => c.data[0]).sort((a, b) => a - b), [-30, 10], 'per niché (neg) : route px aussi');
  // CONTRÔLE : le bare per top-level reste DATA-space (x data BRUTS — le classifieur ne sur-rejette pas)
  const sBare = render(mk({ p: 'per', vals: [C(3), C(7)] }));
  assert.deepEqual(sBare.map((c) => c.data[0]).sort((a, b) => a - b), [3, 7], 'per top-level : x data bruts (la jambe data d IV-17 intacte)');
});
