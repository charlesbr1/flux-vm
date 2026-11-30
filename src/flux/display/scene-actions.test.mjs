// src/flux/display/scene-actions.test.mjs — T4.b : les ACTIONS vivantes (pools/latches/
// self/effets), l'exclusion des templates éphémères au pack retenu (le gap T3 fermé),
// la présentation injectée (self/hover), les bords data (cond/every) et l'horloge
// injectée (TTL/cadences — jamais un wall-clock interne). Chaîne RÉELLE plan validé →
// compile → materialize → runtime → pack ; horloge = paramètre de process (testable).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateScenePlanShape } from '../lang/draw.ts';
import { compileDrawProgram, materializeDrawScene, advanceDrawScene } from './draw-list.ts';
import { packScene, PRES_BASE, rgbaToLE } from './scene-pack.ts';
import { pickScene, createSceneEventRuntime } from './scene-events.ts';

const C = (v) => ({ p: 'const', v });
const F = (col) => ({ p: 'feed', col });
const BAR = (dx) => ({ p: 'bar', dx });
const COORD = (x, y, space = 'data') => ({ p: 'coord', x, y, space });
const SELFPV = (f) => ({ p: 'self', f });
const HOVER = { p: 'gen', g: 'hover', args: [] };
const COLOR = (v) => ({ p: 'color', v });
const DUR = (ms) => ({ p: 'dur', ms });
const mkNode = (props = {}, extra = {}) => ({ t: extra.t ?? 'dot', parent: extra.parent ?? -1, key: null, when: extra.when ?? null, count: extra.count ?? null, props });

const HOSTS = {
  glyph: (cluster, sizePx) => ({ u0: 0, v0: 0, u1: 0.1, v1: 1, w: sizePx * 0.6, h: sizePx, dx: 0, dy: 0, advance: sizePx * 0.62, texture: 'ATLAS', sdf: 1 }),
  asset: () => null,
  token: (name) => (name === 'accent' ? 0x3366ffff : 0x8899aaff),
};
const VIEW = { i0: 0, i1: 64, sx: 10, tx: 40, sy: -2, ty: 400, rect: { x: 40, y: 20, w: 600, h: 300 } };

function mkPlan(p = {}, forge = false) {
  const nodes = p.nodes ?? [];
  const pools = p.pools ?? [];
  const mult = nodes.map((n) => { let m = 1; let q = n.parent; while (q >= 0) { const a = nodes[q]; if (a.t === 'repeat') m *= a.count ?? 1; q = a.parent; } return m; });
  const instances = nodes.reduce((s, n, i) => s + ((n.t === 'group' || n.t === 'repeat') ? 0 : mult[i]), 0) + pools.length * 255;
  const plan = {
    v: 'scene-plan-v1', nodes, events: p.events ?? [], pools, ambient: p.ambient ?? [], feeds: p.feeds ?? 0,
    budgets: { ops: nodes.length + pools.length, instances }, // recount T6 (mult ancêtres-repeat + pools×255)
  };
  // forge (T7.a) = pin de DÉFENSE EN PROFONDEUR (classe DG-guard4) : la frontière
  // refuse ces formes (magnitude/schémas d'args) — le pin prouve que le RUNTIME reste
  // TOTAL indépendamment (« la frontière est la ligne AVANT », T6R.a).
  if (!forge) {
    const v = validateScenePlanShape(plan, plan.feeds);
    assert.equal(v.ok, true, v.ok ? '' : v.error);
  }
  return plan;
}

/** monte la chaîne runtime : plan → prog → scène → runtime (provider vivant). */
function rig(planPartial, feeds = [], n = 4, forge = false) {
  const plan = mkPlan(planPartial, forge);
  const prog = compileDrawProgram(plan);
  const scene = materializeDrawScene(prog, feeds, n);
  const st = { draws: [], view: VIEW, scene };
  const rt = createSceneEventRuntime(() => st);
  rt.setProgram(prog);
  rt.dataChanged(scene);
  rt.consumePresDirty(); // draine le sale INITIAL de setProgram — les asserts de dirty isolent alors l'ACTION testée
  const pack = () => {
    st.draws = packScene(scene, VIEW, HOSTS, undefined, rt.presentation(), rt.ephemerals());
    return st.draws;
  };
  return { plan, prog, scene, rt, st, pack };
}

/** c2.a — total d'INSTANCES d'un op à travers les draws (batché : count-N à rows[] ;
 * legacy/solo : count par draw) — vrai dans LES DEUX mondes. */
const liveOf = (draws, op = 0) => draws.filter((d) => d.op === op).reduce((a, d) => a + d.count, 0);
/** c2.a — les paires (x,y) PER-INSTANCE d'un op, stride 10 (shape, T7.d #10 +i_amp), à travers les draws. */
const xyOf = (draws, op = 0) => {
  const out = [];
  for (const d of draws.filter((x) => x.op === op)) for (let j = 0; j < d.count; j++) out.push([d.data[j * 10], d.data[j * 10 + 1]]);
  return out;
};

const POOL_DOT = (props = {}) => mkNode({ at: COORD(SELFPV('x'), SELFPV('y'), 'neutral'), r: C(5), fill: COLOR(0x11aa55ff), ...props });

// ═══ A1 — exclusion des templates éphémères (le GAP T3 fermé) ═══

test('SA-A1 : prims de pool et nœuds d action ne packent JAMAIS au retenu', () => {
  const { prog, pack } = rig({
    nodes: [
      mkNode({ at: COORD(C(2), C(100)), r: C(4), fill: COLOR(0x2288ffff) }), // retenu
      POOL_DOT({ life: DUR(500) }), // template de pool (op 1)
      mkNode({ at: COORD(C(3), C(80)), r: C(6), fill: COLOR(0xff0000ff) }), // cible {a:'nodes'} (op 2)
    ],
    pools: [{ prim: 1, mode: { m: 'spawn' }, cap: 256 }],
    events: [
      { on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] },
      { on: { e: 'host', name: 'click' }, do: [{ a: 'nodes', nodes: [2] }] },
    ],
  });
  assert.deepEqual([...prog.ephemeralOps].sort(), [1, 2], 'templates détectés (pool + action)');
  const draws = pack();
  assert.deepEqual(draws.map((d) => d.op), [0], 'seul le nœud retenu packe (la prim de pool ne se dessine plus statiquement)');
});

// ═══ A2 — spawn semé au pointeur + TTL wall (horloge injectée) ═══

test('SA-A2 : click → spawn à (self.x, self.y) = le pointeur du fire ; TTL ms exact', () => {
  const { rt, pack } = rig({
    nodes: [POOL_DOT({ life: DUR(500) })],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }],
  });
  pack(); // draws posés (le pick du click a une géométrie — vide ici, hit null, le fire part quand même)
  rt.pointerDown(150, 200);
  rt.pointerUp(150, 200);
  const fires = rt.process(1000);
  assert.deepEqual(fires.map((f) => f.name), ['click']);
  assert.equal(rt.consumePresDirty(), true, 'spawn ⇒ présentation sale');
  const draws = pack();
  assert.equal(draws.length, 1, 'une instance éphémère packée');
  assert.equal(draws[0].op, 0);
  assert.deepEqual([draws[0].data[0], draws[0].data[1]], [150, 200], 'position = px du click (self.x/y semés)');
  rt.process(1400);
  assert.equal(rt.consumePresDirty(), false, 'à 400 ms : vivante (pas de churn)');
  rt.process(1500);
  assert.equal(rt.consumePresDirty(), true, 'TTL 500 ms atteint EXACTEMENT ⇒ purge (frontière ≥ NETTE) — purge r1');
  assert.equal(pack().length, 0, 'expirée : plus rien');
});

// ═══ A3 — drop-NOUVEAU au plein (ruling ②) ═══

test('SA-A3 : pool plein — le spawn en excès est DROPPÉ (diag), le plus ancien INTACT', () => {
  const { rt, pack } = rig({
    nodes: [POOL_DOT()],
    pools: [{ prim: 0, mode: { m: 'burst', n: 256 }, cap: 256 }],
    events: [
      { on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }, // burst 256
      { on: { e: 'host', name: 'wheel' }, do: [{ a: 'pool', pool: 0 }] }, // burst 256 encore (tout droppe)
    ],
  });
  pack();
  rt.pointerDown(100, 100); rt.pointerUp(100, 100);
  rt.process(0);
  assert.equal(liveOf(pack()), 256, 'ring PLEIN (cap host-fixe) — c2.a : 1 draw batché count-256');
  assert.equal(rt.counters().spawnDropped, 0);
  assert.deepEqual([pack()[0].data[0], pack()[0].data[1]], [100, 100], 'la première instance : graine du 1er fire');
  rt.wheel(300, 150, 1);
  rt.process(16);
  assert.equal(rt.counters().spawnDropped, 256, 'plein ⇒ drop-NOUVEAU compté (jamais évincer l ancien)');
  assert.equal(liveOf(pack()), 256);
  assert.deepEqual([pack()[0].data[0], pack()[0].data[1]], [100, 100], 'le plus ancien est INTACT (instance 0 du batch)');
});

// ═══ A4 — TTL en BARRES (le temps-données) ═══

test('SA-A4 : life en barres — l instance meurt quand les DONNÉES avancent, pas l horloge', () => {
  const feeds = [Float64Array.from([10, 20, 30, 40])];
  const { rt, scene, pack } = rig({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0x11aa55ff), life: { p: 'span', bars: 2 } })],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }],
  }, feeds, 4);
  pack();
  rt.pointerDown(100, 100); rt.pointerUp(100, 100);
  rt.process(0);
  const d1 = pack();
  assert.equal(d1.length, 1, 'née à la barre 3 (dernière)');
  assert.deepEqual(d1[0].ib, [3], 'contexte per-barre GELÉ à bornBar');
  rt.process(999_999);
  assert.equal(pack().length, 1, 'l horloge wall ne la tue PAS (TTL en barres)');
  advanceDrawScene(scene, [Float64Array.from([10, 20, 30, 40, 50])], 5);
  rt.dataChanged(scene);
  const dAfter = pack();
  assert.equal(dAfter.length, 1, '+1 barre : vivante (2 requises)');
  assert.deepEqual(dAfter[0].ib, [3], 'le contexte reste GELÉ à bornBar après l avance (jamais la dernière barre)');
  assert.deepEqual([dAfter[0].data[0], dAfter[0].data[1]], [3, 40], 'position figée à (3, f0[3])');
  advanceDrawScene(scene, [Float64Array.from([10, 20, 30, 40, 50, 60])], 6);
  rt.dataChanged(scene);
  assert.equal(pack().length, 0, '+2 barres : expirée');
});

// ═══ A5 — latch {a:'nodes'} : singleton, réarmé, persistant, groupe+enfants ═══

test('SA-A5 : latch — singleton budget-exact, re-fire réarme, sans life = persistant', () => {
  const { rt, pack } = rig({
    nodes: [POOL_DOT({ life: DUR(400) })],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'nodes', nodes: [0] }] }],
  });
  pack();
  // 1er fire à t=100 (JAMAIS t=0 : bornMs 0 est falsy — un mutant « no-rearm » y serait
  // dégénéré-invisible ; leçon kill-dégénéré du programme)
  rt.pointerDown(80, 90); rt.pointerUp(80, 90);
  rt.process(100);
  assert.equal(pack().length, 1, 'armé (expire à 500 sans re-fire)');
  rt.pointerDown(120, 130); rt.pointerUp(120, 130);
  rt.process(300);
  const d = pack();
  assert.equal(d.length, 1, 'SINGLETON : le re-fire remplace, jamais 2 instances');
  assert.deepEqual([d[0].data[0], d[0].data[1]], [120, 130], 'ré-armé à la graine du 2e fire');
  rt.process(650); // 350 ms après le re-fire (mais 550 après le 1er : un TTL non réarmé serait mort)
  assert.equal(pack().length, 1, 'TTL repart au re-fire');
  rt.process(701);
  assert.equal(pack().length, 0, 'expiré 400 ms après le re-fire');
});

test('SA-A5b : latch GROUPE — les enfants packent gated, gelés à bornBar', () => {
  const feeds = [Float64Array.from([10, 20, 30])];
  const { rt, pack } = rig({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: {} },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x11aa55ff) }, { parent: 0 }), // per-barre : gelé à bornBar
      mkNode({ at: COORD(C(1), C(15)), content: { p: 'str', v: 'go' }, size: C(10), color: COLOR(0xffffffff) }, { t: 'text', parent: 0 }),
    ],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'nodes', nodes: [0] }] }],
  }, feeds, 3);
  assert.equal(pack().length, 0, 'groupe d action : rien au repos (enfants exclus du retenu)');
  rt.pointerDown(100, 100); rt.pointerUp(100, 100);
  rt.process(0);
  const draws = pack();
  const ops = draws.map((x) => x.op).sort();
  assert.deepEqual(ops, [1, 2], 'les ENFANTS du groupe packent (le groupe est conteneur)');
  const dot = draws.find((x) => x.op === 1);
  assert.deepEqual([dot.data[0], dot.data[1]], [2, 30], 'per-barre gelé à bornBar (barre 2, valeur 30 — data-space)');
});

// ═══ A6 — set / tween → le store self (les nœuds RETENUS lisent) ═══

test('SA-A6 : set/tween self.* — le store au pack ; tween INTERPOLE (T5.c) et settle EXACT à to', () => {
  const { rt, pack } = rig({
    nodes: [mkNode({ at: COORD(C(2), C(100)), r: C(4), fill: COLOR(0x11aa55ff), opacity: SELFPV('opacity') })],
    events: [
      { on: { e: 'host', name: 'click' }, do: [{ a: 'set', path: 'self.opacity', v: C(0.5) }] },
      { on: { e: 'host', name: 'wheel' }, do: [{ a: 'tween', path: 'self.opacity', from: C(0.5), to: C(1), over: DUR(200), ease: null }] },
    ],
  });
  // T4.c : `opacity: self.opacity` NUE = classe UNIFORM-ONLY — l'opacité sort par
  // l'UNIFORME alphaMul du draw (mathématiquement ≡ au fold premult), les COULEURS
  // restent pleines : un set d'opacité ne repackera RIEN (l'invalidation sélective)
  const d0 = pack();
  const u0 = new Uint32Array(d0[0].data.buffer);
  assert.equal((u0[5] >>> 24) & 255, 255, 'route alpha : les couleurs restent PLEINES');
  assert.equal(d0[0].alpha, 0, 'base T3 : self.opacity 0 ⇒ alphaMul 0 (pixels ≡ fold)');
  rt.pointerDown(100, 100); rt.pointerUp(100, 100);
  rt.process(0);
  const d1 = pack();
  assert.equal(d1[0].alpha, 0.5, 'set 0.5 ⇒ alphaMul 0.5 (le pack lit le store)');
  assert.equal((new Uint32Array(d1[0].data.buffer)[5] >>> 24) & 255, 255, 'couleurs intactes');
  rt.wheel(100, 100, 1);
  rt.process(16);
  // T5.c — LE FLIP RATIFIÉ (l'ancien pin « settle immédiat » annonçait lui-même
  // « interpolation = T5 ») : le provider rend from + (to−from)·smooth(u).
  const d2 = pack();
  assert.equal(d2[0].alpha, 0.5, 'au fire (u = 0) : le tween PART de from — plus le saut à to');
  rt.process(16 + 100); // u = 0,5 — smooth(0,5) = 0,5 ⇒ 0,75
  const dMid = pack();
  assert.ok(Math.abs(dMid[0].alpha - 0.75) < 1e-12, 'mi-course : from + (to−from)·smooth(0,5) = 0,75');
  rt.process(16 + 200); // u = 1 — settle EXACT (le store reste l'autorité)
  const d3 = pack();
  assert.equal(d3[0].alpha, 1, 'à fire+overMs : to EXACT (byte-exact — la loi du settle)');
  // le tween entretient la boucle PENDANT le vol, la relâche au settle
  assert.equal(rt.needsFrames(), false, 'settlé ⇒ plus de frames (repos = 0 rAF)');
});

// ═══ A7 — effet flash : voile plein-pane, non pickable, expire ═══

test('SA-A7 : flash — voile op −1 pendant over, jamais pické, disparaît', () => {
  const { rt, pack } = rig({
    nodes: [mkNode({ at: COORD(C(2), C(100)), r: C(6), fill: COLOR(0x11aa55ff) })],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'effect', fx: 'flash', target: null, props: { color: COLOR(0xff220088), over: DUR(300), amp: C(2) } }] }],
  });
  pack();
  rt.pointerDown(100, 100); rt.pointerUp(100, 100);
  rt.process(0);
  const draws = pack();
  const veil = draws.find((d) => d.op === -1);
  assert.ok(veil, 'voile présent');
  assert.equal(veil.k, 'shape');
  assert.deepEqual([veil.data[0], veil.data[1]], [40 + 300, 20 + 150], 'centré sur le pane');
  const uv = new Uint32Array(veil.data.buffer);
  assert.equal((uv[5] >>> 24) & 255, Math.round(0x88 * 0.5), 'alpha = a-couleur × 0.25·amp(2)');
  assert.equal(pickScene(draws, VIEW, 300, 150)?.op ?? null, null, 'le voile ne CAPTURE jamais le pointeur (op −1 sauté)');
  assert.ok(pickScene(draws, VIEW, 60, 200), 'le dot SOUS le voile reste pickable');
  rt.process(300);
  assert.equal(pack().find((d) => d.op === -1), undefined, 'expiré à over EXACT (frontière ≥ NETTE) — purge r1');
});

// ═══ A8 — cond : bord LIVE 0/na → ≠0, init sans rafale, re-armable ═══

test('SA-A8 : cond — fire au VRAI bord seulement (jamais au chargement, na ≡ 0)', () => {
  const f0 = Float64Array.from([1, 1, 1]); // DÉJÀ vrai au chargement
  const { rt, scene } = rig({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0x11aa55ff) })],
    events: [{ on: { e: 'cond', on: F(0) }, do: [{ a: 'set', path: 'self.x', v: C(7) }] }],
  }, [f0], 3);
  rt.process(0);
  assert.equal(rt.presentation().self('x', 99, 0, -1), 0, 'chargement à 1 : PAS de fire rétroactif');
  const grow = (arr) => { advanceDrawScene(scene, [Float64Array.from(arr)], arr.length); rt.dataChanged(scene); rt.process(16); };
  grow([1, 1, 1, 0]); // retombe à 0
  assert.equal(rt.presentation().self('x', 99, 0, -1), 0, '1→0 : pas un bord montant');
  grow([1, 1, 1, 0, 3]); // 0 → 3 : LE bord
  assert.equal(rt.presentation().self('x', 99, 0, -1), 7, '0→≠0 : fire');
  // chargement d un coup (0→na→2 dans l historique) : la base se pose à la DERNIÈRE
  // barre sans rejouer les bords passés — zéro rafale rétroactive
  const { rt: rt2 } = rig({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0x11aa55ff) })],
    events: [{ on: { e: 'cond', on: F(0) }, do: [{ a: 'pool', pool: 0 }] }],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
  }, [Float64Array.from([0, NaN, 2])], 3);
  rt2.process(0);
  assert.equal(rt2.ephemerals().instancesOf(0).length, 0, 'chargement : base posée sans fire (jamais de rafale)');
  // na ≡ 0 RE-ARMABLE (purge r1) : ≠0→na RE-POSE la base — la remontée na→≠0 re-fire.
  // Une base qui garderait « jamais vu » sur na (prev=null) éteindrait le bord suivant.
  const { rt: rt3, scene: s3 } = rig({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0x11aa55ff) })],
    events: [{ on: { e: 'cond', on: F(0) }, do: [{ a: 'set', path: 'self.glow', v: { p: 'mod', op: '+', a: SELFPV('glow'), b: C(1) } }] }],
  }, [Float64Array.from([0])], 1);
  const glow3 = () => rt3.presentation().self('glow', 99, 0, -1);
  const grow3 = (arr) => { advanceDrawScene(s3, [Float64Array.from(arr)], arr.length); rt3.dataChanged(s3); rt3.process(16); };
  rt3.process(0);
  grow3([0, 5]);
  assert.equal(glow3(), 1, '0→5 : premier bord');
  grow3([0, 5, NaN]);
  assert.equal(glow3(), 1, '5→na : pas un bord montant — mais RE-ARME (na ≡ 0)');
  grow3([0, 5, NaN, 7]);
  assert.equal(glow3(), 2, 'na→7 : RE-fire (le bord re-armé porte)');
});

// ═══ A9/A10 — cadences every (barres = données ; ms = horloge présentation) ═══

test('SA-A9 : every(2 bars) — fire aux multiples de barres NEUVES, jamais au chargement', () => {
  const { rt, scene } = rig({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0x11aa55ff) })],
    events: [{ on: { e: 'every', bars: 2, approx: false }, do: [{ a: 'set', path: 'self.glow', v: { p: 'mod', op: '+', a: SELFPV('glow'), b: C(1) } }] }],
  }, [Float64Array.from([1, 2, 3])], 3);
  const glow = () => rt.presentation().self('glow', 99, 0, -1);
  rt.process(0);
  assert.equal(glow(), 0, 'chargement (3 barres) : zéro fire');
  const grow = (arr) => { advanceDrawScene(scene, [Float64Array.from(arr)], arr.length); rt.dataChanged(scene); rt.process(16); };
  grow([1, 2, 3, 4]);
  assert.equal(glow(), 0, '+1 barre : pas encore');
  grow([1, 2, 3, 4, 5]);
  assert.equal(glow(), 1, '+2 barres : fire (la valeur d action lit le store : glow += 1)');
  grow([1, 2, 3, 4, 5, 6, 7, 8, 9]); // +4 barres d un coup = 2 périodes
  assert.equal(glow(), 3, 'rattrapage : un fire PAR période franchie');
});

test('SA-A10 : every(100 ms) — minuterie de présentation, base au premier process, ~approx saute', () => {
  const mk = (approx) => rig({
    nodes: [mkNode({ at: COORD(C(1), C(100)), r: C(3), fill: COLOR(0x11aa55ff) })],
    events: [{ on: { e: 'every', ms: 100, approx }, do: [{ a: 'set', path: 'self.glow', v: { p: 'mod', op: '+', a: SELFPV('glow'), b: C(1) } }] }],
  });
  const { rt } = mk(false);
  const glow = () => rt.presentation().self('glow', 99, 0, -1);
  rt.process(0);
  assert.equal(glow(), 0, 'base posée au premier process (pas de fire)');
  rt.process(90);
  assert.equal(glow(), 0, '90 ms : pas encore');
  rt.process(250);
  assert.equal(glow(), 1, '250 ms : UN fire (coalescé), base recalée au multiple (200)');
  rt.process(310);
  assert.equal(glow(), 2, '310 : période suivante depuis 200');
  const { rt: rta } = mk(true);
  const glowA = () => rta.presentation().self('glow', 99, 0, -1);
  rta.process(0);
  rta.process(950);
  assert.equal(glowA(), 1, '~approx : un fire, base = now (le retard saute)');
  rta.process(1000);
  assert.equal(glowA(), 1, '50 ms après la base approx : rien');
  // base NON-dégénérée (purge r1, la leçon kill-dégénéré appliquée à every-ms) : en
  // prod la 1re frame rAF arrive à une horloge GRANDE — la base se pose à now, jamais
  // à 0 implicite (sinon la 1re période firerait immédiatement).
  const { rt: rtl } = mk(false);
  const glowL = () => rtl.presentation().self('glow', 99, 0, -1);
  rtl.process(5000);
  assert.equal(glowL(), 0, 'première frame à t=5000 : base posée, ZÉRO fire immédiat');
  rtl.process(5090);
  assert.equal(glowL(), 0, '90 ms après la BASE (5000) : rien — la base n est pas 0');
  rtl.process(5150);
  assert.equal(glowL(), 1, '150 ms : première période depuis 5000, pas depuis l origine');
});

// ═══ A11 — rate : émetteur continu armé, accumulateur ═══

test('SA-A11 : emit rate(2/s) ambient — accumulation par dt, fractionnaire correct', () => {
  const { rt, pack } = rig({
    nodes: [POOL_DOT({ life: DUR(10_000) })],
    pools: [{ prim: 0, mode: { m: 'rate', r: C(2) }, cap: 256 }],
    ambient: [{ a: 'pool', pool: 0 }],
  });
  pack();
  rt.process(0); // ambient : ARME l émetteur (dt=0, rien d émis)
  assert.equal(pack().length, 0, 't=0 : accumulateur vide');
  rt.process(1000); // dt 1000 ms × 2/s = 2
  assert.equal(liveOf(pack()), 2, '1 s : 2 émis');
  rt.process(1400); // +0.8 : rien
  assert.equal(liveOf(pack()), 2);
  rt.process(1600); // +0.4 → 1.2 : 1 émis
  assert.equal(liveOf(pack()), 3, 'accumulateur fractionnaire (0.8+0.4)');
  // le REPORT survit au PASSAGE d une émission (purge r1) : 1.5 → 1 émis, reste 0.5 ;
  // +0.5 → 1.0 → 1 émis. Un accumulateur remis à zéro au passage n émettrait rien ici.
  const { rt: rt2, pack: pack2 } = rig({
    nodes: [POOL_DOT({ life: DUR(10_000) })],
    pools: [{ prim: 0, mode: { m: 'rate', r: C(2) }, cap: 256 }],
    ambient: [{ a: 'pool', pool: 0 }],
  });
  pack2();
  rt2.process(0);
  rt2.process(750); // 1.5 : 1 émis, REPORT 0.5
  assert.equal(liveOf(pack2()), 1, '0.75 s × 2/s = 1.5 : 1 émis');
  rt2.process(1000); // +0.5 → report 0.5+0.5 = 1.0 : 1 émis
  assert.equal(liveOf(pack2()), 2, 'le report 0.5 PORTE l émission suivante (jamais jeté au passage)');
});

// ═══ A12 — PARITÉ T3 : sans état vécu, le pack est IDENTIQUE ═══

test('SA-A12 : parité — pres absent ≡ PRES_BASE ≡ runtime vierge (octets identiques)', () => {
  const feeds = [Float64Array.from([10, 20, NaN, 40])];
  const plan = mkPlan({
    feeds: 1,
    nodes: [
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x11aa55ff), opacity: SELFPV('opacity') }),
      mkNode({ at: COORD(C(1), F(0)) }, { t: 'line', when: HOVER }),
    ],
    events: [{ on: { e: 'host', name: 'click' }, do: [] }],
  });
  const prog = compileDrawProgram(plan);
  const scene = materializeDrawScene(prog, feeds, 4);
  const base = packScene(scene, VIEW, HOSTS);
  const withBase = packScene(scene, VIEW, HOSTS, undefined, PRES_BASE, undefined);
  const st = { draws: [], view: VIEW, scene };
  const rt = createSceneEventRuntime(() => st);
  rt.setProgram(prog);
  rt.dataChanged(scene);
  rt.process(0);
  const withRt = packScene(scene, VIEW, HOSTS, undefined, rt.presentation(), rt.ephemerals());
  const flat = (draws) => draws.map((d) => [d.k, d.op, d.row, d.count, [...(d.k === 'mesh' ? d.insts : d.data)]]);
  assert.deepEqual(flat(withBase), flat(base), 'PRES_BASE ≡ absent');
  assert.deepEqual(flat(withRt), flat(base), 'runtime vierge (self 0, hover 0, zéro éphémère) ≡ base T3');
});

// ═══ A13 — hover au pack : per-BARRE (tooltip) + grossissement ═══

test('SA-A13 : when:hover per-barre = la BARRE survolée (via n importe quelle prim) ; r = hover+4', () => {
  const feeds = [Float64Array.from([100, 100, 100])];
  const { rt, st, pack } = rig({
    feeds: 1,
    nodes: [
      mkNode({ at: COORD(BAR(0), F(0)), r: { p: 'mod', op: '+', a: HOVER, b: C(4) }, fill: COLOR(0x11aa55ff) }), // r = hover + 4
      mkNode({ at: COORD(BAR(0), { p: 'anchor', base: F(0), dxPx: -10 }), content: { p: 'fmt', f: 'price', args: [F(0)] }, size: C(10), color: COLOR(0xffffffff) }, { t: 'text', when: HOVER }), // étiquette à la barre survolée
    ],
  }, feeds, 3);
  let draws = pack();
  assert.equal(draws.filter((d) => d.k === 'tex').length, 0, 'sans survol : zéro étiquette');
  assert.equal(draws.find((d) => d.k === 'shape').data[2], 4, 'r = 0+4');
  st.draws = draws;
  rt.pointerMove(50, 200); // le dot de la barre 1 (px 50, 200)
  rt.process(0);
  assert.equal(rt.hovered()?.bar, 1, 'précondition : barre 1 survolée');
  draws = pack();
  const texts = draws.filter((d) => d.k === 'tex');
  assert.ok(texts.length >= 1, 'étiquette de la barre survolée VISIBLE (le patron tooltip)');
  assert.ok(texts.every((d) => d.ib.every((b) => b === 1)), 'étiquette à la barre 1 seule');
  const dot1 = draws.find((d) => d.k === 'shape');
  assert.equal(dot1.data[10 * 1 + 2], 5, 'l instance survolée grossit (r = 1+4)'); // T7.d #10 : stride shape 9→10
  assert.equal(dot1.data[10 * 0 + 2], 4, 'les autres restent à 4');
});

// ═══ A14 — les éphémères sont PICKABLES ═══

test('SA-A14 : une instance spawnée se picke (op du template)', () => {
  const { rt, st, pack } = rig({
    nodes: [POOL_DOT()],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }],
  });
  pack();
  rt.pointerDown(200, 250); rt.pointerUp(200, 250);
  rt.process(0);
  st.draws = pack();
  const hit = pickScene(st.draws, VIEW, 200, 250);
  assert.ok(hit, 'l éphémère se picke');
  assert.equal(hit.op, 0, 'op = le template');
});

// ═══ A15 — evalActionPV : data-dépendant à la dernière barre ; na s abstient ═══

test('SA-A15 : set self.y = feed → la valeur DERNIÈRE-BARRE au fire ; na = no-op', () => {
  const { rt, scene } = rig({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0x11aa55ff) })],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'set', path: 'self.y', v: F(0) }] }],
  }, [Float64Array.from([10, 20, 30])], 3);
  const y = () => rt.presentation().self('y', 99, 0, -1);
  rt.pointerDown(100, 100); rt.pointerUp(100, 100);
  rt.process(0);
  assert.equal(y(), 30, 'set = f0[dernière barre]');
  advanceDrawScene(scene, [Float64Array.from([10, 20, 30, NaN])], 4);
  rt.dataChanged(scene);
  rt.pointerDown(100, 100); rt.pointerUp(100, 100);
  rt.process(16);
  assert.equal(y(), 30, 'valeur na au fire : l action S ABSTIENT (le store garde 30)');
});

// ═══ A17 — evalActionPV : la MATRICE des formes de valeur d action (triage sweep) ═══

test('SA-A17 : evalActionPV — chaque forme de PV évaluée exactement au fire', () => {
  const CASES = [
    ['const', C(42), 42],
    ['color', COLOR(0x11aa55ff), 0x11aa55ff],
    ['dur', DUR(2000), 2000],
    ['span', { p: 'span', bars: 5 }, 5],
    ['bar+dx', { p: 'bar', dx: -2 }, 0], // lastBar(2) − 2
    ['lastBar', { p: 'lastBar' }, 2],
    ['screen.w', { p: 'screen', f: 'w' }, 600],
    ['screen.h', { p: 'screen', f: 'h' }, 300],
    ['screen.cx', { p: 'screen', f: 'cx' }, 340],
    ['screen.cy', { p: 'screen', f: 'cy' }, 170],
    ['screen.left', { p: 'screen', f: 'left' }, 40],
    ['screen.right', { p: 'screen', f: 'right' }, 640],
    ['screen.top', { p: 'screen', f: 'top' }, 20],
    ['screen.bottom', { p: 'screen', f: 'bottom' }, 320],
    ['anchor', { p: 'anchor', base: { p: 'screen', f: 'left' }, dxPx: 8 }, 48],
    ['isLast', { p: 'gen', g: 'isLast', args: [] }, 1],
    ['ramp', { p: 'gen', g: 'ramp', args: [] }, 1],
    ['spring(3)', { p: 'gen', g: 'spring', args: [C(3)] }, 3],
    ['hold(7)', { p: 'gen', g: 'hold', args: [C(7), DUR(100)] }, 7],
    ['sweep pair→b', { p: 'gen', g: 'sweep', args: [{ p: 'pair', a: C(1), b: C(9) }, DUR(100)] }, 9],
    ['tween pair→b', { p: 'gen', g: 'tween', args: [{ p: 'pair', a: C(0), b: C(6) }] }, 6],
    ['lerp(2,10,.25)', { p: 'gen', g: 'lerp', args: [C(2), C(10), C(0.25)] }, 4],
    ['throb→0', { p: 'gen', g: 'throb', args: [] }, 0],
    ['neg', { p: 'neg', a: C(5) }, -5],
    ['mod −', { p: 'mod', op: '-', a: C(9), b: C(4) }, 5],
    ['mod ×', { p: 'mod', op: '*', a: C(3), b: C(4) }, 12],
    ['mod ÷', { p: 'mod', op: '/', a: C(10), b: C(4) }, 2.5],
    ['mod %', { p: 'mod', op: '%', a: C(10), b: C(4) }, 2],
    ['pair→b', { p: 'pair', a: C(1), b: C(8) }, 8],
    // per : RETIRÉ de la matrice au rebase T6-lang — per hors contexte per-instance
    // (rangées < 2) = FORGE au validateur désormais ; la forme vit aux tests IV (repeat/pools)
  ];
  const ABSTAIN = [
    ['token', { p: 'token', t: 'up' }],
    ['str', { p: 'str', v: 'x' }],
    ['mod ÷0', { p: 'mod', op: '/', a: C(1), b: C(0) }],
    ['feed@na', F(1)],
    ['lerp à trou', { p: 'gen', g: 'lerp', args: [C(1)] }],
  ];
  const { rt } = rig({
    feeds: 2,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0x11aa55ff) })],
    events: CASES.map(([, v]) => ({ on: { e: 'host', name: 'click' }, do: [{ a: 'set', path: 'self.x', v }] }))
      .concat(ABSTAIN.map(([, v]) => ({ on: { e: 'host', name: 'wheel' }, do: [{ a: 'set', path: 'self.x', v }] }))),
  }, [Float64Array.from([10, 20, 30]), Float64Array.from([1, 2, NaN])], 3, true); // forge T7.a : ABSTAIN porte des formes hors-schéma (lerp à trou) — pin de défense
  const x = () => rt.presentation().self('x', 99, 0, -1);
  assert.deepEqual(
    ['opacity', 'x', 'y', 'glow'].map((f) => rt.presentation().self(f, 99, 0, -1)),
    [0, 0, 0, 0], 'bases initiales TOUTES à 0',
  );
  // chaque event set self.x avec SA forme : un seul click les applique TOUS en ordre —
  // on vérifie forme par forme en re-câblant un runtime par cas (isolation)
  for (const [label, v, expected] of CASES) {
    const { rt: r1 } = rig({
      feeds: 2,
      nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0x11aa55ff) })],
      events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'set', path: 'self.x', v }] }],
    }, [Float64Array.from([10, 20, 30]), Float64Array.from([1, 2, NaN])], 3);
    r1.pointerDown(100, 100); r1.pointerUp(100, 100);
    r1.process(0);
    assert.equal(r1.presentation().self('x', 99, 0, -1), expected, `evalActionPV(${label})`);
  }
  for (const [label, v] of ABSTAIN) {
    const { rt: r2 } = rig({
      feeds: 2,
      nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0x11aa55ff) })],
      events: [{ on: { e: 'host', name: 'click' }, do: [
        { a: 'set', path: 'self.x', v: C(55) },
        { a: 'set', path: 'self.x', v },
      ] }],
    }, [Float64Array.from([10, 20, 30]), Float64Array.from([1, 2, NaN])], 3, true); // forge T7.a (défense : lerp à trou hors-schéma)
    r2.pointerDown(100, 100); r2.pointerUp(100, 100);
    r2.process(0);
    assert.equal(r2.presentation().self('x', 99, 0, -1), 55, `${label} : l action S ABSTIENT (55 conservé)`);
  }
  void x;
});

// ═══ A18 — graines par VERBE (la liste seeded) + TTL-barres du LATCH ═══

test('SA-A18 : chaque verbe pointeur SÈME (enter/hover/move/drag/wheel) ; cond sème au STORE', () => {
  const mkV = (name) => {
    const r = rig({
      feeds: 1,
      nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(6), fill: COLOR(0x2288ffff) }), POOL_DOT()],
      pools: [{ prim: 1, mode: { m: 'spawn' }, cap: 256 }],
      events: [{ on: name === 'cond' ? { e: 'cond', on: F(0) } : { e: 'host', name }, do: [{ a: 'pool', pool: 0 }] }],
    }, [Float64Array.from([100, 100, 100])], 3);
    r.pack();
    r.st.draws = r.pack();
    return r;
  };
  const seedOf = (r) => { const d = r.pack().find((x) => x.op === 1); return d ? [d.data[0], d.data[1]] : null; };
  // enter
  let r = mkV('enter');
  r.rt.pointerMove(111, 222);
  r.rt.process(0);
  assert.deepEqual(seedOf(r), [111, 222], 'enter sème au pointeur');
  // hover (survole l instance : le dot barre 0 = px (40,200))
  r = mkV('hover');
  r.rt.pointerMove(41, 201);
  r.rt.process(0);
  assert.deepEqual(seedOf(r), [41, 201], 'hover sème au pointeur');
  // move
  r = mkV('move');
  r.rt.pointerMove(150, 250);
  r.rt.process(0);
  assert.deepEqual(seedOf(r), [150, 250], 'move sème au pointeur');
  // drag (down sur l instance, dépasse le seuil)
  r = mkV('drag');
  r.rt.pointerDown(41, 200);
  r.rt.pointerMove(60, 230);
  r.rt.process(0);
  assert.deepEqual(seedOf(r), [60, 230], 'drag sème au pointeur courant');
  // wheel
  r = mkV('wheel');
  r.rt.wheel(90, 120, 1);
  r.rt.process(0);
  assert.deepEqual(seedOf(r), [90, 120], 'wheel sème au pointeur');
  // exit (purge r1 — divergence table §1 corrigée) : sème au DERNIER point DANS le pane
  r = mkV('exit');
  r.rt.pointerMove(123, 234);
  r.rt.process(0);
  r.rt.pointerLeave();
  r.rt.process(16);
  assert.deepEqual(seedOf(r), [123, 234], 'exit sème au dernier point dans le pane (table §1) — jamais le store');
  // cond (data — pas de pointeur) : graine = le STORE
  r = mkV('cond');
  r.rt.pointerDown(100, 100); r.rt.pointerUp(100, 100); // pointeur vivant MAIS le fire est data
  r.rt.process(0);
  advanceDrawScene(r.scene, [Float64Array.from([100, 100, 100, 0])], 4);
  r.rt.dataChanged(r.scene);
  r.rt.process(16);
  advanceDrawScene(r.scene, [Float64Array.from([100, 100, 100, 0, 3])], 5);
  r.rt.dataChanged(r.scene);
  r.rt.process(32);
  assert.deepEqual(seedOf(r), [0, 0], 'cond sème au store (0,0) — jamais au pointeur');
});

test('SA-A18b : TTL en BARRES d un LATCH (la jambe latch du dataChanged)', () => {
  const { rt, scene, pack } = rig({
    feeds: 1,
    nodes: [POOL_DOT({ life: { p: 'span', bars: 1 } })],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'nodes', nodes: [0] }] }],
  }, [Float64Array.from([10, 20])], 2);
  pack();
  rt.pointerDown(80, 90); rt.pointerUp(80, 90);
  rt.process(50);
  assert.equal(pack().length, 1, 'latch armé (life 1 barre)');
  rt.process(999_999);
  assert.equal(pack().length, 1, 'le wall ne tue pas un TTL-barres');
  advanceDrawScene(scene, [Float64Array.from([10, 20, 30])], 3);
  rt.dataChanged(scene);
  assert.equal(pack().length, 0, '+1 barre : latch expiré (la jambe LATCH, pas pool)');
});

// ═══ A23 — opacity/glow = SNAPSHOT du store au spawn (purge r1, §3/§4) ═══

test('SA-A23 : le spawn fige opacity/glow du store — pool ET latch, jusqu au pixel', () => {
  const { rt, pack } = rig({
    nodes: [
      POOL_DOT({ life: DUR(9000), opacity: SELFPV('opacity') }), // template pool (op 0)
      POOL_DOT({ opacity: SELFPV('opacity') }), // cible latch persistant (op 1)
    ],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
    ambient: [
      { a: 'set', path: 'self.opacity', v: C(0.5) },
      { a: 'set', path: 'self.glow', v: C(2) },
    ],
    events: [
      { on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] },
      { on: { e: 'host', name: 'click' }, do: [{ a: 'nodes', nodes: [1] }] },
      { on: { e: 'host', name: 'wheel' }, do: [{ a: 'set', path: 'self.opacity', v: C(0.9) }] },
    ],
  });
  pack();
  rt.pointerDown(60, 70); rt.pointerUp(60, 70);
  rt.process(100); // ambient (store ← 0.5/2) PUIS les fires du click : snapshot au spawn
  const pool = rt.ephemerals().instancesOf(0);
  const latch = rt.ephemerals().instancesOf(1);
  assert.equal(pool.length, 1, 'instance de pool spawnée');
  assert.equal(latch.length, 1, 'latch armé');
  assert.deepEqual([pool[0].opacity, pool[0].glow], [0.5, 2], 'pool : SNAPSHOT du store (jamais 0)');
  assert.deepEqual([latch[0].opacity, latch[0].glow], [0.5, 2], 'latch : SNAPSHOT du store (jamais 0)');
  // le snapshot ATTEINT le pixel : opacity per-instance foldée dans la couleur au pack
  const d = pack().find((x) => x.op === 0);
  assert.ok(d, 'instance packée');
  const u32 = new Uint32Array(d.data.buffer, d.data.byteOffset, d.data.length);
  assert.equal(u32[5] >>> 24, 128, 'alpha byte = 0.5 × 255 (le slot, pas le store live)');
  // le store BOUGE (wheel → set 0.9) — l instance vivante GARDE son snapshot (gel au spawn)
  rt.wheel(65, 75, 1);
  rt.process(150);
  assert.equal(rt.presentation().self('opacity', 99, 0, -1), 0.9, 'précondition : le store a bougé');
  const d2 = pack().find((x) => x.op === 0);
  assert.equal(new Uint32Array(d2.data.buffer, d2.data.byteOffset, d2.data.length)[5] >>> 24, 128, 'toujours 128 : le snapshot est un GEL, pas une liaison live');
});

// ═══ A19 — hover STATIQUE = sa propre géométrie (op,row) ═══

test('SA-A19 : hover d un nœud statique — SA géométrie seule (pas la barre, pas les voisins)', () => {
  const { rt, st, pack } = rig({
    nodes: [
      mkNode({ at: COORD(C(1), C(100)), r: { p: 'mod', op: '+', a: HOVER, b: C(6) }, fill: COLOR(0x11aa55ff) }), // statique (const coords)
      mkNode({ at: COORD(C(4), C(100)), r: { p: 'mod', op: '+', a: HOVER, b: C(6) }, fill: COLOR(0xff0000ff) }), // voisin statique
    ],
  });
  st.draws = pack();
  rt.pointerMove(50, 200); // sur le nœud 0 (px 50,200)
  rt.process(0);
  assert.equal(rt.hovered()?.op, 0, 'précondition');
  const draws = pack();
  assert.equal(draws.find((d) => d.op === 0).data[2], 7, 'le nœud survolé grossit (6+1)');
  assert.equal(draws.find((d) => d.op === 1).data[2], 6, 'le voisin statique reste à 6 (jamais la contagion)');
});

// ═══ A20 — when d un ÉPHÉMÈRE + effet : défauts/ring/géométrie du voile ═══

test('SA-A20 : when sur une prim de pool — évalué au contexte d instance (0/na = caché)', () => {
  const { rt, scene, pack } = rig({
    feeds: 1,
    nodes: [mkNode({ at: COORD(SELFPV('x'), SELFPV('y'), 'neutral'), r: C(5), fill: COLOR(0x11aa55ff), life: DUR(60000) }, { when: F(0) })],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }],
  }, [Float64Array.from([0, 1])], 2);
  pack();
  rt.pointerDown(100, 100); rt.pointerUp(100, 100);
  rt.process(0); // bornBar = 1, when = f0[1] = 1 → visible
  assert.equal(pack().length, 1, 'when vrai à bornBar : visible');
  advanceDrawScene(scene, [Float64Array.from([0, 0, 5])], 3); // f0[1] RÉÉCRIT à 0 (le when gelé re-lit la colonne)
  rt.dataChanged(scene);
  assert.equal(pack().length, 0, 'when 0 à bornBar : instance vivante mais CACHÉE');
});

test('SA-A20b : effet — défauts (accent/amp 1/over 300), ring plein droppe, voile exact', () => {
  const { rt, pack } = rig({
    nodes: [mkNode({ at: COORD(C(2), C(100)), r: C(4), fill: COLOR(0x11aa55ff) })],
    events: [
      { on: { e: 'host', name: 'click' }, do: [{ a: 'effect', fx: 'flash', target: null, props: {} }] }, // TOUT par défaut
      // T6 cappe do[] à 16 : le débordement du ring (16) se pilote par DEUX events du
      // MÊME wheel (9+8 = 17 effets au même frame — le dispatch tire tous les matchs)
      { on: { e: 'host', name: 'wheel' }, do: Array.from({ length: 9 }, () => ({ a: 'effect', fx: 'flash', target: null, props: { amp: C(10) } })) },
      { on: { e: 'host', name: 'wheel' }, do: Array.from({ length: 8 }, () => ({ a: 'effect', fx: 'flash', target: null, props: { amp: C(10) } })) },
    ],
  });
  pack();
  rt.pointerDown(100, 100); rt.pointerUp(100, 100);
  rt.process(0);
  let veil = pack().find((d) => d.op === -1);
  assert.ok(veil, 'flash sans props : voile présent');
  assert.deepEqual([veil.data[0], veil.data[1], veil.data[2], veil.data[3]], [340, 170, 300, 150], 'voile = le pane exact (centre + demis)');
  const uv = new Uint32Array(veil.data.buffer);
  assert.equal((uv[5] >>> 24) & 255, Math.round(0xff * 0.25), 'défauts : accent (alpha ff) × 0.25 × amp 1');
  rt.process(301);
  assert.equal(pack().find((d) => d.op === -1), undefined, 'over par défaut 300 ms');
  rt.wheel(100, 100, 1);
  rt.process(400);
  assert.equal(rt.counters().effectDropped, 1, '17 effets : le ring (16) droppe le NOUVEAU + diag');
  veil = pack().find((d) => d.op === -1);
  const uv2 = new Uint32Array(veil.data.buffer);
  assert.equal((uv2[5] >>> 24) & 255, 255, 'amp 10 : alpha clampé à 1 (jamais > 255)');
});

// ═══ A21 — bords/défenses : every-ms silence post-fire, rate gardes, scène vide/n=1, racine profonde ═══

test('SA-A21 : bords résiduels — every-ms recalé silencieux, rate r=0/dt=0, spawn n=1/n=0, latch profond', () => {
  // every-ms : après le fire coalescé, la frame suivante est SILENCIEUSE (base au multiple)
  const { rt } = rig({
    nodes: [mkNode({ at: COORD(C(1), C(100)), r: C(3), fill: COLOR(0x11aa55ff) })],
    events: [{ on: { e: 'every', ms: 100, approx: false }, do: [{ a: 'set', path: 'self.glow', v: { p: 'mod', op: '+', a: SELFPV('glow'), b: C(1) } }] }],
  });
  const glow = () => rt.presentation().self('glow', 99, 0, -1);
  rt.process(0); rt.process(250);
  assert.equal(glow(), 1);
  rt.process(260);
  assert.equal(glow(), 1, 'base recalée à 200 : 260 est silencieux');
  // rate r=0 : jamais d émission ; dt=0 (même timestamp) : rien
  const { rt: rr, pack: pr } = rig({
    nodes: [POOL_DOT()],
    pools: [{ prim: 0, mode: { m: 'rate', r: C(0) }, cap: 256 }],
    ambient: [{ a: 'pool', pool: 0 }],
  });
  pr();
  rr.process(0); rr.process(5000); rr.process(5000);
  assert.equal(pr().length, 0, 'rate 0 : jamais');
  // spawn sur scène n=1 : bar 0 ; scène n=0 : bar −1, pack total sans crash
  const one = rig({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x11aa55ff) })],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }],
  }, [Float64Array.from([70])], 1);
  one.pack();
  one.rt.pointerDown(100, 100); one.rt.pointerUp(100, 100);
  one.rt.process(0);
  assert.deepEqual(one.pack().find((d) => d.op === 0)?.ib, [0], 'n=1 : bornBar 0');
  const zero = rig({
    nodes: [POOL_DOT()],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }],
  }, [], 0);
  zero.pack();
  zero.rt.pointerDown(100, 100); zero.rt.pointerUp(100, 100);
  zero.rt.process(0);
  assert.equal(zero.pack().length, 1, 'n=0 : l éphémère (coords self px) packe sans crash, bar −1');
  assert.deepEqual(zero.pack()[0].ib, [-1]);
  // latch à racine PROFONDE (group > group > dot) : la marche rootOf remonte 2 niveaux —
  // ET le self de l'instance est lu par le PETIT-ENFANT (les deux marches, pack + pres)
  const deep = rig({
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: {} },
      { t: 'group', parent: 0, key: null, when: null, count: null, props: {} },
      mkNode({ at: COORD(SELFPV('x'), SELFPV('y'), 'neutral'), r: C(5), fill: COLOR(0xff00ffff) }, { parent: 1 }),
    ],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'nodes', nodes: [0] }] }],
  });
  assert.equal(deep.pack().length, 0, 'exclusion transitive à 2 niveaux');
  deep.rt.pointerDown(210, 260); deep.rt.pointerUp(210, 260);
  deep.rt.process(0);
  const dd = deep.pack();
  assert.equal(dd.length, 1, 'le petit-enfant packe via la racine du latch');
  assert.deepEqual([dd[0].data[0], dd[0].data[1]], [210, 260], 'le self de l INSTANCE lu à 2 niveaux (rootOf du pres)');
  // hover-SCÈNE en valeur d action (hors nœud) : 1 ssi une instance est survolée
  const hv = rig({
    nodes: [mkNode({ at: COORD(C(2), C(100)), r: C(6), fill: COLOR(0x11aa55ff) })],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'set', path: 'self.x', v: HOVER }] }],
  });
  hv.st.draws = hv.pack();
  hv.rt.pointerMove(61, 200); // survole l instance
  hv.rt.process(0);
  hv.rt.pointerDown(61, 200); hv.rt.pointerUp(61, 200);
  hv.rt.process(16);
  assert.equal(hv.rt.presentation().self('x', 99, 0, -1), 1, 'hover hors-nœud = survol SCÈNE (1 sous survol)');
});

// ═══ A22 — cond sur PV NON-feed (la jambe evalActionPV du dataChanged) ═══

test('SA-A22 : cond sur un MOD (feed − seuil) — la jambe non-fast-path du bord', () => {
  const { rt, scene } = rig({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0x11aa55ff) })],
    events: [{ on: { e: 'cond', on: { p: 'mod', op: '-', a: F(0), b: C(25) } }, do: [{ a: 'set', path: 'self.x', v: C(9) }] }],
  }, [Float64Array.from([20, 25])], 2);
  rt.process(0);
  const x = () => rt.presentation().self('x', 99, 0, -1);
  assert.equal(x(), 0, 'chargement (25−25 = 0) : base sans fire');
  advanceDrawScene(scene, [Float64Array.from([20, 25, 30])], 3);
  rt.dataChanged(scene);
  rt.process(16);
  assert.equal(x(), 9, '30−25 = 5 : bord 0→≠0 via la jambe evalActionPV');
});

// ═══ A16 — ambient : UNE fois, jamais re-déclenché ═══

test('SA-A16 : ambient set/burst au premier process SEULEMENT', () => {
  const { rt, pack } = rig({
    nodes: [POOL_DOT()],
    pools: [{ prim: 0, mode: { m: 'burst', n: 3 }, cap: 256 }],
    ambient: [
      { a: 'set', path: 'self.opacity', v: C(0.7) },
      { a: 'pool', pool: 0 },
    ],
  });
  pack();
  rt.process(0);
  assert.equal(rt.presentation().self('opacity', 99, 0, -1), 0.7, 'ambient set appliqué');
  assert.equal(liveOf(pack()), 3, 'ambient burst : 3 instances');
  rt.process(100);
  assert.equal(liveOf(pack()), 3, 'process suivant : PAS de re-déclenchement');
  assert.equal(rt.counters().fires, 0, 'ambient n est pas un fire d event');
});
// ═══ A24/A25 — purge r2 : le mapping rang→instance + les graines des chemins CONTINUS ═══

test('SA-A24 : DEUX instances vivantes à des graines DISTINCTES — le rang mappe SON instance (jamais served[0])', () => {
  const { rt, pack } = rig({
    nodes: [POOL_DOT({ life: DUR(60_000) })],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }],
  });
  pack();
  rt.pointerDown(100, 120); rt.pointerUp(100, 120);
  rt.process(10);
  rt.pointerDown(300, 240); rt.pointerUp(300, 240);
  rt.process(20);
  const draws = pack();
  assert.equal(liveOf(draws), 2, 'deux instances vivantes (c2.a : un draw batché count-2)');
  const seeds = xyOf(draws).sort((a, b) => a[0] - b[0]);
  assert.deepEqual(seeds, [[100, 120], [300, 240]], 'chaque RANG porte SA graine — le pack lit served[row], jamais un collapse à l instance 0');
});

test('SA-A25 : graines des chemins CONTINUS — le rate suit le pointeur VIVANT (dedans), l ambient reste au store', () => {
  // rate : pointeur DEDANS → chaque émission naît au pointeur courant du beat
  const { rt, pack } = rig({
    nodes: [POOL_DOT({ life: DUR(60_000) })],
    pools: [{ prim: 0, mode: { m: 'rate', r: C(2) }, cap: 256 }],
    ambient: [{ a: 'pool', pool: 0 }],
  });
  pack();
  rt.process(0); // arme
  rt.pointerMove(150, 250);
  rt.process(1000); // 2 émis, pointeur vivant à (150,250)
  const d1 = pack();
  assert.equal(liveOf(d1), 2);
  assert.ok(xyOf(d1).every(([x, y]) => x === 150 && y === 250), 'émissions rate SEMÉES au pointeur courant (la jambe inside porte)');
  // pointeur SORTI → les émissions suivantes retombent au store (0,0)
  rt.pointerLeave();
  rt.process(2000); // +2 émis hors pane
  const d2 = pack();
  assert.equal(liveOf(d2), 4);
  assert.equal(xyOf(d2).filter(([x, y]) => x === 0 && y === 0).length, 2, 'hors pane : graine = store — jamais un pointeur fantôme');
  // ambient : le pointeur n a JAMAIS de rôle (le chargement sème au store)
  const r2 = rig({
    nodes: [POOL_DOT({ life: DUR(60_000) })],
    pools: [{ prim: 0, mode: { m: 'burst', n: 1 }, cap: 256 }],
    ambient: [{ a: 'pool', pool: 0 }],
  });
  r2.pack();
  r2.rt.pointerMove(200, 200); // pointeur vivant AVANT le premier process
  r2.rt.process(0); // ambient burst
  const d3 = r2.pack();
  assert.equal(d3.length, 1);
  assert.deepEqual([d3[0].data[0], d3[0].data[1]], [0, 0], 'ambient sème TOUJOURS au store — le chargement n a pas de pointeur déclencheur');
});

// ═══ A26/A27 — purge r3 : le STORE non-zéro des spawns non-semés + re-gel bornBar au re-fire ═══

test('SA-A26 : spawn NON-semé — la graine lit le STORE VRAI (jamais 0) — pool ET latch', () => {
  // r3 A-LOW-1 : tous les chemins non-semés existants n exerçaient le store x/y qu à
  // ZÉRO — « sinon au store » était indistinguable de « sinon 0 ». Store posé AVANT.
  const { rt, pack } = rig({
    nodes: [
      POOL_DOT({ life: DUR(60_000) }), // template pool (op 0)
      POOL_DOT(), // cible latch persistante (op 1)
    ],
    pools: [{ prim: 0, mode: { m: 'burst', n: 1 }, cap: 256 }],
    ambient: [
      { a: 'set', path: 'self.x', v: C(123) },
      { a: 'set', path: 'self.y', v: C(234) },
      { a: 'pool', pool: 0 },
      { a: 'nodes', nodes: [1] },
    ],
  });
  pack();
  rt.process(0); // ambient : sets PUIS burst PUIS latch — l ordre du tableau
  const pool = rt.ephemerals().instancesOf(0);
  const latch = rt.ephemerals().instancesOf(1);
  assert.equal(pool.length, 1);
  assert.equal(latch.length, 1);
  assert.deepEqual([pool[0].x, pool[0].y], [123, 234], 'pool : graine = LE store (x et y, pas 0)');
  assert.deepEqual([latch[0].x, latch[0].y], [123, 234], 'latch : graine = LE store (x et y, pas 0)');
  const d = pack().find((x) => x.op === 0);
  assert.deepEqual([d.data[0], d.data[1]], [123, 234], 'et la graine ATTEINT les pixels');
});

test('SA-A27 : latch re-fire APRÈS avance — bornBar RE-GELÉ à la barre du re-fire', () => {
  // r3 A-LOW-2 : SA-A5 re-fire sans avance (wall), SA-A18b fire unique — aucun test
  // ne re-firait un latch après un dataChanged. Le re-arm re-gèle bar (contexte
  // per-barre frais) et le TTL-barres repart de LÀ.
  const { rt, scene, pack } = rig({
    feeds: 1,
    nodes: [POOL_DOT({ life: { p: 'span', bars: 2 } })],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'nodes', nodes: [0] }] }],
  }, [Float64Array.from([10, 20])], 2);
  pack();
  rt.pointerDown(80, 90); rt.pointerUp(80, 90);
  rt.process(10);
  assert.deepEqual(pack()[0]?.ib, [1], 'armé : gelé à la barre du fire (lastBar 1)');
  const grow = (arr, t) => { advanceDrawScene(scene, [Float64Array.from(arr)], arr.length); rt.dataChanged(scene); rt.process(t); };
  grow([10, 20, 30], 20);
  assert.equal(pack().length, 1, '+1 barre : vivant (life 2)');
  rt.pointerDown(80, 90); rt.pointerUp(80, 90);
  rt.process(30); // RE-fire à lastBar 2
  assert.deepEqual(pack()[0]?.ib, [2], 're-fire : bornBar RE-GELÉ à la barre courante (jamais l ancien)');
  grow([10, 20, 30, 40], 40);
  assert.equal(pack().length, 1, '+1 barre après re-fire : vivant (le TTL repart du re-gel — un keep-old serait mort ici)');
  grow([10, 20, 30, 40, 50], 50);
  assert.equal(pack().length, 0, '+2 barres après re-fire : expiré à la frontière exacte');
});

test('SA-A6b : set PENDANT un tween vif — le set impératif TUE le tween (autorité immédiate, jamais un snap au settle — purge r8-A LOW)', () => {
  const { rt, pack } = rig({
    nodes: [mkNode({ at: COORD(C(2), C(100)), r: C(4), fill: COLOR(0x11aa55ff), opacity: SELFPV('opacity') })],
    events: [
      { on: { e: 'host', name: 'click' }, do: [{ a: 'set', path: 'self.opacity', v: C(0.5) }] },
      { on: { e: 'host', name: 'wheel' }, do: [{ a: 'tween', path: 'self.opacity', from: C(0.5), to: C(1), over: DUR(200), ease: null }] },
    ],
  });
  rt.wheel(100, 100, 1);
  rt.process(16);
  rt.process(16 + 100); // u = 0,5 → le provider rend 0,75 (tween vif)
  assert.ok(Math.abs(pack()[0].alpha - 0.75) < 1e-12, 'tween vif à mi-course');
  // SET à mi-vol : autorité IMMÉDIATE (pré-fix : l'interpolation masquait le set
  // jusqu'au settle puis SNAPPAIT — hover-tween + exit-set = glow qui monte encore)
  rt.pointerDown(100, 100); rt.pointerUp(100, 100);
  rt.process(16 + 120);
  assert.equal(pack()[0].alpha, 0.5, 'le set GAGNE tout de suite (le tween en vol est tué)');
  assert.equal(rt.needsFrames(), false, 'plus un tween vif — la boucle se relâche AU set');
  rt.process(16 + 300); // après l'ex-settle : AUCUN snap (le tween est mort, pas suspendu)
  assert.equal(pack()[0].alpha, 0.5, 'jamais un snap posthume à to');
});

// ── T6R.a — « evalActionPV TOTAL » RÉPARÉ : lerp/anchor gatés finis (na s'abstient) ──

test('SA-T6R-1 : set self.opacity ← lerp(feeds finis EXTRÊMES) — l\'action S\'ABSTIENT (store intact), plus jamais un NaN au store (chaîne réelle : d.alpha GPU restait NaN via min/max)', () => {
  const { rt } = rig({
    feeds: 3,
    nodes: [mkNode({ at: COORD(BAR(0), C(10)), size: C(4), fill: COLOR(0xffffffff) })],
    ambient: [
      { a: 'set', path: 'self.glow', v: C(5) },
      { a: 'set', path: 'self.glow', v: { p: 'gen', g: 'lerp', args: [F(0), F(1), F(2)] } },
      { a: 'set', path: 'self.opacity', v: { p: 'gen', g: 'lerp', args: [F(0), F(1), F(2)] } },
    ],
  }, [Float64Array.from([1e308]), Float64Array.from([-1e308]), Float64Array.from([0])], 1);
  rt.process(0); // l'ambient s'applique au PREMIER process (:847) — sans lui le pin est VACUEUX
  // lerp = 1e308 + (−1e308 − 1e308)·0 = 1e308 + NaN : AVANT T6R.a le store se NaN-isait
  const pres = rt.presentation();
  assert.equal(pres.self('opacity', 0, 0, -1), 0, 'abstention — la base 0 tient (na s\'abstient, LA loi du set)');
  // PURGE r1 (A-F2) : base NON NULLE — l'abstention GARDE 5 (un null→0 écraserait :
  // « na s'abstient » DISTINGUÉ de « set 0 » ; base-0 seule ne les sépare pas)
  assert.equal(pres.self('glow', 0, 0, -1), 5, 'l\'abstention garde la valeur précédente');
});

test('SA-T6R-1b : les FRÈRES du gate lerp — ancre d\'action débordante et moitié ±Inf — s\'abstiennent pareil (purge r2, A-F2/F3)', () => {
  const { rt } = rig({
    feeds: 3,
    nodes: [mkNode({ at: COORD(BAR(0), C(10)), size: C(4), fill: COLOR(0xffffffff) })],
    ambient: [
      { a: 'set', path: 'self.x', v: C(5) },
      { a: 'set', path: 'self.x', v: { p: 'anchor', base: C(1.7976931348623157e308), dxPx: 1.7976931348623157e308 } },
      { a: 'set', path: 'self.y', v: C(7) },
      { a: 'set', path: 'self.y', v: { p: 'gen', g: 'lerp', args: [F(0), F(1), { p: 'const', v: 0.5 }] } },
      { a: 'set', path: 'self.glow', v: C(3) },
      { a: 'set', path: 'self.glow', v: F(2) }, // feed = ±Inf DIRECT (matrice r4 : nan-only de :425)
    ],
    // forge T7.a : ancre/const à 1,79e308 = hors gamme du plan désormais (magnitude a1) —
    // le pin prouve que le STORE s'abstient MÊME sur un plan que la frontière refuse
  }, [Float64Array.from([1e308]), Float64Array.from([-1e308]), Float64Array.from([Infinity])], 1, true);
  rt.process(0);
  const pres = rt.presentation();
  // MAX + MAX = +Inf à l'ANCRE (chemin STORE, disjoint du côté peint T6R-6b) : abstention
  assert.equal(pres.self('x', 0, 0, -1), 5, 'ancre débordante — le store GARDE 5');
  // lerp t=0.5 → 1e308 + (−2e308)·0.5 = −Inf (PAS NaN — un gate !isNaN le laisserait passer)
  assert.equal(pres.self('y', 0, 0, -1), 7, 'lerp −Inf — le store GARDE 7');
  // feed@lastBar = +Inf DIRECT (les kernels div du moteur émettent Inf — chemin LÉGAL) : abstention
  assert.equal(pres.self('glow', 0, 0, -1), 3, 'feed +Inf — le store GARDE 3');
});

test('SA-T6R-2b : tween à from/to finis-extrêmes — l\'INTERPOLATION déborde et le vol s\'ABSTIENT (rend le store = to, l\'autorité du settle) — purge r2, A-F1 MEDIUM', () => {
  const { rt } = rig({
    feeds: 0,
    nodes: [mkNode({ at: COORD(C(2), C(10), 'screen'), size: C(4), fill: COLOR(0xffffffff) })],
    ambient: [
      { a: 'tween', path: 'self.opacity', from: C(1e308), to: C(-1e308), over: DUR(200), ease: null },
    ],
    // forge T7.a : from/to à 1e308 = hors gamme du plan (magnitude a1) — le gate
    // d'interpolation du vol reste la défense totale, prouvé sur plan forgé
  }, [], 1, true);
  rt.process(0); // fire : store ← to ; trace armée (from = 1e308)
  rt.process(100); // mi-vol : u = 0,5 — interp = 1e308 + (−2e308)·ease(0,5) = non-fini AVANT le gate
  const mid = rt.presentation().self('opacity', 0, 0, -1);
  assert.ok(Number.isFinite(mid), 'JAMAIS un non-fini hors provider (avant purge r2 : −Inf/NaN)');
  assert.equal(mid, -1e308, 'le vol s\'abstient ⇒ store = to (l\'autorité du settle T4)');
});

test('SA-T6R-2 : set self.x ← lerp SAIN sur les mêmes feeds extrêmes pris un à un — le chemin vivant reste servi exact', () => {
  const { rt } = rig({
    feeds: 3,
    nodes: [mkNode({ at: COORD(BAR(0), C(10)), size: C(4), fill: COLOR(0xffffffff) })],
    ambient: [{ a: 'set', path: 'self.x', v: { p: 'gen', g: 'lerp', args: [C(10), C(20), C(0.25)] } }],
  }, [Float64Array.from([1e308]), Float64Array.from([-1e308]), Float64Array.from([0])], 1);
  rt.process(0); // ambient au premier process
  assert.equal(rt.presentation().self('x', 0, 0, -1), 12.5, 'lerp fini exact (le gate ne mord jamais le vivant)');
});

// ═══ T6R.c c1 — BUDGETS EN VIGUEUR : la classe CPU-BOUND (troncature comptée, loi du débit) ═══

test('SE-T6RC-1 : burst FORGÉ n ≫ ring (bypass frontière) — tronqué COMPTÉ exact, split truncated/dropped, temps borné O(cap²)', () => {
  // La frontière borne burst n ∈ [1..cap] ⇒ la troncature est FORGE-ONLY (défense en
  // profondeur, l'airbag runtime) : on forge le plan À DESSEIN (compileDrawProgram
  // direct — le patron des tests T6R du pack). Sans la troncature, ce fire coûterait
  // O(n·cap) = 2,56e8 scans ; avec elle O(cap²), et le compte reste EXACT (ruling ②).
  const plan = {
    v: 'scene-plan-v1', feeds: 0,
    nodes: [POOL_DOT({ life: DUR(500) })],
    pools: [{ prim: 0, mode: { m: 'burst', n: 1_000_000 }, cap: 256 }],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }],
    ambient: [], budgets: { ops: 1, instances: 1 },
  };
  const prog = compileDrawProgram(plan);
  const scene = materializeDrawScene(prog, [], 4);
  const st = { draws: [], view: VIEW, scene };
  const rt = createSceneEventRuntime(() => st);
  rt.setProgram(prog);
  rt.dataChanged(scene);
  const pack = () => { st.draws = packScene(scene, VIEW, HOSTS, undefined, rt.presentation(), rt.ephemerals()); return st.draws; };
  pack();
  rt.pointerDown(150, 200); rt.pointerUp(150, 200);
  rt.process(0);
  assert.equal(liveOf(pack()), 256, 'ring rempli (cap host-fixe 256)');
  assert.equal(rt.counters().spawnTruncated, 1_000_000 - 256, 'surplus TRONQUÉ compté exact (ruling ② : jamais tu)');
  assert.equal(rt.counters().spawnDropped, 0, 'ring libre au fire : zéro tentative droppée (le split truncated/dropped est EXACT)');
  // 2e fire ring PLEIN : les cap tentatives conservées droppent, le surplus re-tronqué
  rt.pointerDown(160, 210); rt.pointerUp(160, 210);
  rt.process(16);
  assert.equal(rt.counters().spawnTruncated, 2 * (1_000_000 - 256), 'troncature re-comptée au 2e fire');
  assert.equal(rt.counters().spawnDropped, 256, 'les 256 tentatives conservées droppent ring-plein (total = n−libre, exact)');
});

test('SE-T6RC-2 : rate LÉGAL-EXTRÊME (1e12/s) — LA LOI DU DÉBIT : une sonnerie pleine par frame, carry < 1, zéro troncature (débit ≠ dette)', () => {
  const { rt, pack } = rig({
    nodes: [POOL_DOT({ life: DUR(50) })],
    pools: [{ prim: 0, mode: { m: 'rate', r: C(1e12) }, cap: 256 }],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }],
  });
  pack();
  rt.pointerDown(150, 200); rt.pointerUp(150, 200);
  rt.process(0); // arme l'émetteur
  rt.process(16); // frame 1 : acc += 1,6e10 → clampé ring(256) → émet 256
  assert.equal(liveOf(pack()), 256, 'une sonnerie PLEINE émise — jamais 1,6e10 tentatives');
  assert.equal(rt.counters().spawnTruncated, 0, 'le débit est borné AVANT spawnInto (surplus ni dû ni compté — la loi consignée)');
  assert.equal(rt.counters().spawnDropped, 0, 'ring exactement rempli : zéro drop');
  rt.process(32); // frame 2 : ring plein (TTL 50 ms pas expiré) — acc re-clampé, 8 tentatives droppent
  assert.equal(rt.counters().spawnDropped, 256, 'frame 2 : une sonnerie de tentatives, toutes ring-plein — le régime PERMANENT est O(cap)/frame');
  assert.equal(rt.counters().spawnTruncated, 0, 'toujours zéro troncature en régime rate');
});

test('SE-T6RC-3 : rate NORMAL — parité stricte de la loi du débit (2,5/s × 1 s = 2 spawns + carry 0,5 exact ; le clamp ne mord jamais le légal)', () => {
  const { rt, pack } = rig({
    nodes: [POOL_DOT({ life: DUR(10_000) })],
    pools: [{ prim: 0, mode: { m: 'rate', r: C(2.5) }, cap: 256 }],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }],
  });
  pack();
  rt.pointerDown(150, 200); rt.pointerUp(150, 200);
  rt.process(0);
  rt.process(1000); // acc = 2,5 → émet 2, carry 0,5
  assert.equal(liveOf(pack()), 2, '2 émissions à 2,5/s sur 1 s');
  rt.process(1200); // +0,5 → acc = 1,0 → émet 1, carry 0
  assert.equal(liveOf(pack()), 3, 'le carry fractionnaire SURVIT au clamp (0,5 + 0,5 = la 3e) — parité de l\'accumulateur');
  assert.deepEqual([rt.counters().spawnTruncated, rt.counters().spawnDropped], [0, 0], 'zéro budget mordu sur le légal');
});

test('SE-T6RC-4 : latches BORNÉS PAR CONSTRUCTION — 1 par op racine posé au feed, 50 fires ne créent RIEN (l\'instance se ré-arme)', () => {
  const { rt, pack } = rig({
    nodes: [
      mkNode({ at: COORD(C(2), C(100)), r: C(4), fill: COLOR(0x2288ffff) }),
      mkNode({ at: COORD(C(3), C(80)), r: C(6), fill: COLOR(0xff0000ff) }), // cible {a:'nodes'} (op 1)
    ],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'nodes', nodes: [1] }] }],
  });
  pack();
  for (let k = 0; k < 50; k++) { rt.pointerDown(150 + (k % 3), 200); rt.pointerUp(150 + (k % 3), 200); rt.process(k * 16); }
  const eph = rt.ephemerals().instancesOf(1);
  assert.equal(eph.length, 1, '50 fires = TOUJOURS 1 instance de latch (ré-armée, jamais empilée — la borne = #ops du plan)');
  assert.equal(pack().filter((d) => d.op === 1).length, 1, 'un seul draw de latch');
});

// ═══ T6R.c c2.a — BATCH AU PACK des éphémères (ruling owner GO-B : fondation rows[]) ═══

test('SE-C2A-1 : PARITÉ OCTETS — le draw batché ≡ concat EXACTE des per-row (data/ib), rows[] = identités, clé stable', () => {
  const mk = () => rig({
    nodes: [POOL_DOT({ life: DUR(60_000) })],
    pools: [{ prim: 0, mode: { m: 'burst', n: 5 }, cap: 256 }],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }],
  });
  const { rt, pack } = mk();
  pack();
  rt.pointerDown(150, 200); rt.pointerUp(150, 200);
  rt.process(0);
  rt.pointerMove(300, 240);
  rt.pointerDown(300, 240); rt.pointerUp(300, 240);
  rt.process(16); // 2e burst : 5 instances de plus, graine différente
  const draws = pack();
  assert.equal(draws.length, 1, 'UN draw batché');
  const d = draws[0];
  assert.equal(d.count, 10);
  assert.deepEqual(d.rows, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 'rows[] = rangées (∥ ib, length === count)');
  assert.equal(d.ib.length, 10);
  assert.equal(d.data.length, 10 * 10, 'stride shape 10 × 10 instances — concat exacte (T7.d #10 +i_amp)');
  const xy = xyOf(draws);
  assert.deepEqual(xy.slice(0, 5), Array.from({ length: 5 }, () => [150, 200]), 'burst 1 : graine du 1er fire PER-INSTANCE');
  assert.deepEqual(xy.slice(5), Array.from({ length: 5 }, () => [300, 240]), 'burst 2 : graine du 2e fire — jamais un collapse');
});

test('SE-C2A-2 : PICK à travers le batch — l\'instance frappée rend SON row/bar (première, dernière, milieu)', () => {
  const { rt, pack, st } = rig({
    nodes: [POOL_DOT({ life: DUR(60_000), r: C(6) })],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }],
  });
  pack();
  for (const [x, y] of [[100, 100], [200, 150], [300, 200]]) {
    rt.pointerDown(x, y); rt.pointerUp(x, y); rt.process(0);
  }
  st.draws = pack();
  assert.equal(st.draws[0].count, 3, 'batch de 3');
  for (const [j, [x, y]] of [[0, [100, 100]], [1, [200, 150]], [2, [300, 200]]]) {
    const hit = pickScene(st.draws, VIEW, x, y);
    assert.ok(hit, `hit @${x},${y}`);
    assert.deepEqual([hit.op, hit.row], [0, j], `l'instance ${j} rend SON row (rows[])`);
  }
});

test('SE-C2A-3 : SPLIT-ON-TARGET — un effet inst sort SA rangée du batch (solo count-1), les autres restent batchées, ordre peintre intact', () => {
  const { rt, pack, st } = rig({
    nodes: [POOL_DOT({ life: DUR(60_000), r: C(6) })],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
    events: [
      { on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] },
      { on: { e: 'host', name: 'wheel' }, do: [{ a: 'effect', fx: 'bounce', props: {}, target: null }] },
    ],
  });
  pack();
  for (const x of [100, 200, 300]) { rt.pointerDown(x, 100); rt.pointerUp(x, 100); rt.process(0); }
  st.draws = pack();
  // wheel SUR l'instance 1 (200,100) : l'effet cible (op 0, row 1) via le pick du fire
  rt.pointerMove(200, 100);
  rt.wheel(200, 100, 1);
  rt.process(16);
  st.draws = pack();
  const d = st.draws.filter((x) => x.op === 0);
  assert.equal(liveOf(st.draws), 3, 'toujours 3 vivantes');
  assert.equal(d.length, 3, 'split : [batch(0)] [solo(1)] [batch(2)] — la cible est SEULE dans son draw');
  const solo = d.find((x) => x.count === 1 && !x.rows);
  assert.ok(solo && solo.row === 1, 'la rangée ciblée est SOLO en forme LEGACY (sans rows — le matching exact row+bar de l\'overlay s\'applique tel quel)');
  assert.deepEqual(d.map((x) => (x.rows ? x.rows[0] : x.row)), [0, 1, 2], 'ordre peintre préservé (consécutifs seuls)');
  // corner MÊME-BARRE : les 3 instances partagent bornBar — seul (row,bar) discrimine ;
  // le solo legacy porte row=1 exact (l'ambiguïté ib.indexOf que le split élimine)
  assert.ok(d.every((x) => x.ib[0] === d[0].ib[0]), 'fixture : bornBar identique aux 3 (le corner voulu)');
});

test('SE-C2A-4 : alphaRoute FOLDÉE pour l\'eph batché — opacité self PER-INSTANCE aux couleurs, d.alpha=1, et l\'overlay ne double JAMAIS (rows ⇒ skip)', () => {
  const { rt, pack } = rig({
    nodes: [POOL_DOT({ life: DUR(60_000), opacity: SELFPV('opacity') })],
    pools: [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }],
    events: [
      { on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] },
    ],
    ambient: [{ a: 'set', path: 'self.opacity', v: C(0.5) }],
  });
  pack();
  rt.process(0); // ambient : store.opacity = 0.5
  rt.pointerDown(100, 100); rt.pointerUp(100, 100);
  rt.process(16); // spawn : instance gèle opacity=0.5
  const draws = pack();
  const d = draws[0];
  assert.ok(d.rows, 'batché (rows présent)');
  assert.equal(d.alpha, 1, 'alphaRoute FOLDÉE : alphaDraw NEUTRE (jamais l\'uniforme)');
  const u = new Uint32Array(d.data.buffer);
  assert.equal(u[5], rgbaToLE(0x11aa55ff, 0.5), 'l\'opacité self voyage dans la COULEUR per-instance');
});

test('SE-C2A-5 : FRONTIÈRE animée c2.b — les courbes FINIES pures BATCHENT (t0s ∥ rows, t0Ms = réf, stag sacrifié) ; un PÉRIODIQUE reste PER-ROW', () => {
  const { rt, pack } = rig({
    nodes: [
      POOL_DOT({ life: DUR(60_000), r: { p: 'gen', g: 'tween', args: [{ p: 'pair', a: C(6), b: C(24) }, DUR(500)] } }),
      POOL_DOT({ life: DUR(60_000) }),
      POOL_DOT({ life: DUR(60_000), r: { p: 'gen', g: 'throb', args: [] } }),
    ],
    pools: [
      { prim: 0, mode: { m: 'burst', n: 3 }, cap: 256 },
      { prim: 1, mode: { m: 'burst', n: 3 }, cap: 256 },
      { prim: 2, mode: { m: 'burst', n: 3 }, cap: 256 },
    ],
    events: [
      { on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }, { a: 'pool', pool: 1 }, { a: 'pool', pool: 2 }] },
    ],
  });
  pack();
  rt.pointerDown(150, 200); rt.pointerUp(150, 200);
  rt.process(0);
  const draws = pack();
  const fin = draws.filter((d) => d.op === 0);
  const plain = draws.filter((d) => d.op === 1);
  const perio = draws.filter((d) => d.op === 2);
  assert.equal(fin.length, 1, 'pool à courbe FINIE : BATCHÉ (c2.b — l\'horloge per-instance voyage en t0s, kernel EphA)');
  assert.equal(fin[0].count, 3);
  assert.ok(fin[0].rows && fin[0].t0s, 'identité (rows) + horloges (t0s) per-instance');
  assert.equal(fin[0].t0s.length, 3, 't0s ∥ rows');
  assert.equal(fin[0].anim?.t0Ms, fin[0].t0RefMs, 'attache anim : t0 = LA RÉFÉRENCE du batch (les offsets voyagent en t0s)');
  assert.equal(fin[0].anim?.stag, 0, 'stagger JAMAIS transporté sur un batché (slot.w = msInv au render)');
  assert.equal(plain.length, 1, 'pool NU : batché (c2.a intact)');
  assert.equal(plain[0].count, 3);
  assert.equal(perio.length, 3, 'pool PÉRIODIQUE (throb) : per-row — le wrap CPU de φ est per-draw, hors batch (ephBatchAnimOK)');
  assert.ok(perio.every((d) => !d.rows), 'jamais rows[] sur les formes non-batchables (le monde solo T5, exact)');
});

// ═══ T7.f.1 (#11) — cible d'effet CONTENEUR → ops feuilles descendantes (keyOps) ═══
// La clé d'un group/repeat résout AU FIRE vers les ops PRIM descendantes (un conteneur
// n'a aucun draw : son op ne matcherait jamais un d.op à l'overlay). Un prim à clé reste
// son propre op ; un conteneur VIDE fire à vide (ops []) — le miroir du skip compile.

const KEYNODE = (key, extra = {}) => ({ ...mkNode(extra.props ?? {}, extra), key: { p: 'str', v: key } });

test('SA-T7F1-1 : effet sur clé de GROUP — la cible résolue = les feuilles descendantes SEULES (ni l\'op conteneur, ni le hors-groupe)', () => {
  const { rt } = rig({
    nodes: [
      KEYNODE('g', { t: 'group' }),                                                                 // op 0 — conteneur ciblé
      mkNode({ at: COORD(C(1), C(50)), r: C(4), fill: COLOR(0x11aa55ff) }, { parent: 0 }),          // op 1 — feuille
      mkNode({ at: COORD(C(2), C(60)), r: C(4), fill: COLOR(0x11aa55ff) }, { parent: 0 }),          // op 2 — feuille
      mkNode({ at: COORD(C(3), C(70)), r: C(4), fill: COLOR(0x11aa55ff) }),                         // op 3 — HORS groupe
    ],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'effect', fx: 'bounce', target: { p: 'str', v: 'g' }, props: {} }] }],
  });
  rt.pointerDown(100, 100); rt.pointerUp(100, 100);
  rt.process(0);
  const fx = rt.ephemerals().effects();
  assert.equal(fx.length, 1, 'un effet armé');
  assert.deepEqual(fx[0].target, { t: 'ops', ops: [1, 2] }, 'clé conteneur = ops feuilles descendantes (ordre document), jamais 0 ni 3');
});

test('SA-T7F1-2 : granularités — repeat ciblé = l\'op prim descendante (toutes instances au match per-draw) ; nested C>D>P = P seul ; prim à clé = son op (INCHANGÉ)', () => {
  const { rt } = rig({
    nodes: [
      KEYNODE('c', { t: 'group' }),                                                                 // op 0 — C
      mkNode({}, { t: 'group', parent: 0 }),                                                        // op 1 — D (intermédiaire, sans clé)
      mkNode({ at: COORD(C(1), C(50)), r: C(4), fill: COLOR(0x11aa55ff) }, { parent: 1 }),          // op 2 — P (feuille de C via D)
      KEYNODE('r', { t: 'repeat', count: 3 }),                                                      // op 3 — repeat ciblé
      mkNode({ at: COORD(C(2), C(60)), r: C(4), fill: COLOR(0x11aa55ff) }, { parent: 3 }),          // op 4 — prim ×3 instances
      KEYNODE('d', { props: { at: COORD(C(3), C(70)), r: C(4), fill: COLOR(0x11aa55ff) } }),        // op 5 — prim à clé directe
    ],
    events: [{ on: { e: 'host', name: 'click' }, do: [
      { a: 'effect', fx: 'bounce', target: { p: 'str', v: 'c' }, props: {} },
      { a: 'effect', fx: 'bounce', target: { p: 'str', v: 'r' }, props: {} },
      { a: 'effect', fx: 'bounce', target: { p: 'str', v: 'd' }, props: {} },
    ] }],
  });
  rt.pointerDown(100, 100); rt.pointerUp(100, 100);
  rt.process(0);
  const fx = rt.ephemerals().effects();
  assert.equal(fx.length, 3);
  assert.deepEqual(fx[0].target, { t: 'ops', ops: [2] }, 'nested : la descente traverse D — P seul (jamais D)');
  assert.deepEqual(fx[1].target, { t: 'ops', ops: [4] }, 'repeat : l\'op prim descendante — le match d.op frappe TOUTES les instances (granularité per-draw v1)');
  assert.deepEqual(fx[2].target, { t: 'ops', ops: [5] }, 'prim à clé : son propre op — le monde T5.c inchangé');
});

test('SA-T7F1-3 : conteneur VIDE ciblé — le fire arme ops [] (bénin : aucun draw ne matchera) ; zéro drop, zéro throw — la non-régression runtime du skip compile', () => {
  const { rt } = rig({
    nodes: [
      KEYNODE('g', { t: 'group' }),                                                                 // op 0 — group vide ciblé
      mkNode({ at: COORD(C(1), C(50)), r: C(4), fill: COLOR(0x11aa55ff) }),                         // op 1 — prim hors groupe (la scène vit)
    ],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'effect', fx: 'bounce', target: { p: 'str', v: 'g' }, props: {} }] }],
  });
  rt.pointerDown(100, 100); rt.pointerUp(100, 100);
  rt.process(0);
  const fx = rt.ephemerals().effects();
  assert.equal(fx.length, 1, 'l\'effet vit (expire à over) — jamais un throw');
  assert.deepEqual(fx[0].target, { t: 'ops', ops: [] }, 'zéro op résolu : le slot ne frappera aucun draw');
  assert.equal(rt.counters().effectDropped, 0, 'jamais compté comme drop (le ring a servi — la cible est simplement vide)');
});

test('SA-T7F1-4 : clé PARTAGÉE conteneur+prim — un group et un prim distinct portent la MÊME clé \'k\' → l\'effet arme l\'UNION (feuilles descendantes + op du prim), le fxHits dédupe par membership (jamais un double-armement)', () => {
  const { rt } = rig({
    nodes: [
      KEYNODE('k', { t: 'group' }),                                                                 // op 0 — group clé 'k'
      mkNode({ at: COORD(C(1), C(50)), r: C(4), fill: COLOR(0x11aa55ff) }, { parent: 0 }),          // op 1 — feuille du group
      mkNode({ at: COORD(C(2), C(60)), r: C(4), fill: COLOR(0x11aa55ff) }, { parent: 0 }),          // op 2 — feuille du group
      KEYNODE('k', { props: { at: COORD(C(3), C(70)), r: C(4), fill: COLOR(0x11aa55ff) } }),        // op 3 — prim DISTINCT, MÊME clé 'k'
    ],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'effect', fx: 'bounce', target: { p: 'str', v: 'k' }, props: {} }] }],
  });
  rt.pointerDown(100, 100); rt.pointerUp(100, 100);
  rt.process(0);
  const fx = rt.ephemerals().effects();
  assert.equal(fx.length, 1, 'un effet armé');
  assert.deepEqual(fx[0].target, { t: 'ops', ops: [1, 2, 3] }, 'clé partagée = UNION : feuilles descendantes du group (1,2, ordre document) PUIS op du prim (3) ; le match fxHits par membership (t.ops.includes(d.op)) ne double-arme jamais un draw');
});

// ── fermeture différé T7.f.1 « eph-leaf target » — la descente est AVEUGLE à
// ephemeralOps (descendantPrimOps retourne l'op STATIQUE de la feuille, keyOps
// l'enregistre à l'identique d'une statique). Réalisable via latch/closure SEULEMENT ;
// le pool-sous-conteneur est un latent PRÉ-EXISTANT épinglé (SA-T7F1-6). ──

const EPH_LEAF = () => mkNode({ at: COORD(SELFPV('x'), SELFPV('y'), 'neutral'), r: C(5), fill: COLOR(0x11aa55ff), life: DUR(100000) }, { parent: 0 });

test('SA-T7F1-5 : feuille descendante ÉPHÉMÈRE (latch sur le group ciblé) — keyOps résout {t:ops, ops:[op feuille]} À L\'IDENTIQUE du statique (SA-T7F1-1) ; la clôture marque bien la feuille', () => {
  const { rt, prog } = rig({
    nodes: [
      KEYNODE('g', { t: 'group' }),                                                               // op 0 — racine de latch, clé ciblée
      EPH_LEAF(),                                                                                 // op 1 — feuille ÉPHÉMÈRE (clôture du latch)
    ],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'nodes', nodes: [0] }, { a: 'effect', fx: 'bounce', target: { p: 'str', v: 'g' }, props: {} }] }],
  });
  assert.ok(prog.ephemeralOps.has(0) && prog.ephemeralOps.has(1), 'pré-condition : la clôture latch marque root ET feuille éphémères (le fixture teste bien l\'éphémère)');
  rt.pointerDown(100, 100); rt.pointerUp(100, 100);
  rt.process(0);
  const fx = rt.ephemerals().effects();
  assert.equal(fx.length, 1, 'un effet armé');
  assert.deepEqual(fx[0].target, { t: 'ops', ops: [1] }, 'clé conteneur → op feuille ÉPH : la résolution ne consulte JAMAIS ephemeralOps (l\'op statique de la feuille = celui des draws d\'instance, fxHits matchera chaque instance vive)');
});

test('SA-T7F1-6 : latent PRÉ-EXISTANT épinglé — pool dont la PRIM vit SOUS un group : valide + keyOps résout la feuille, le spawn ENTRE au ring (0 drop), mais AUCUNE instance ne packe (rootOpOf(prim) = group ≠ clé poolByRoot) — inerte SANS crash ; un « fix » futur doit être une intention owner, jamais un accident', () => {
  const { rt, prog, pack } = rig({
    nodes: [
      KEYNODE('g', { t: 'group' }),                                                               // op 0 — group ciblé
      EPH_LEAF(),                                                                                 // op 1 — prim de POOL sous conteneur (le latent)
      mkNode({ at: COORD(C(1), C(50)), r: C(4), fill: COLOR(0x11aa55ff) }),                       // op 2 — statique hors groupe (la scène vit)
    ],
    pools: [{ prim: 1, mode: { m: 'spawn' }, cap: 256 }],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }, { a: 'effect', fx: 'bounce', target: { p: 'str', v: 'g' }, props: {} }] }],
  });
  assert.ok(prog.ephemeralOps.has(1), 'la prim de pool est éphémère (jamais au pack retenu)');
  rt.pointerDown(100, 100); rt.pointerUp(100, 100);
  rt.process(0);
  assert.deepEqual(rt.ephemerals().effects()[0].target, { t: 'ops', ops: [1] }, 'keyOps résout la feuille pool comme toute descendante (aveugle à la topologie du pool)');
  assert.equal(rt.counters().spawnDropped, 0, 'le spawn ENTRE au ring (pas un drop) — le miss est côté PACK, pas côté action');
  const draws = pack(); // no-throw = l'assert implicite
  assert.equal(liveOf(draws, 1), 0, 'ZÉRO instance packée : scene-pack lit instancesOf(rootOpOf(op)) = instancesOf(group) pendant que poolByRoot est clé par la PRIM — le latent PRÉ-#11 (les pools exigent un prim top-level) ; épinglé pour qu\'un futur fix soit VOULU');
  assert.equal(liveOf(draws, 2), 1, 'le statique hors-groupe packe (la scène vit — le latent est LOCAL au pool mal né)');
});
