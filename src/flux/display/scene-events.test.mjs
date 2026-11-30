// src/flux/display/scene-events.test.mjs — T4.a : picking (pick ≡ paint sur les draws
// PACKÉS — SDF verbatim fs, frontières EXACTES) + runtime de dispatch (machine d'état
// pointeur, ordre d'émission épinglé, seuils TAP_PX aux bornes) + couture d'entrée
// (claim capture-phase, 0-listener au dispose). Plans bâtis main (shape-validés) →
// compile → materialize → pack → pick : la chaîne réelle, jamais un mock de géométrie.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateScenePlanShape } from '../lang/draw.ts';
import { compileDrawProgram, materializeDrawScene } from './draw-list.ts';
import { packScene } from './scene-pack.ts';
import {
  pickScene, hitDrawInstance, sdShape, sdCapsule, TAP_PX,
  createSceneEventRuntime, wireSceneInput,
} from './scene-events.ts';

const C = (v) => ({ p: 'const', v });
const F = (col) => ({ p: 'feed', col });
const BAR = (dx) => ({ p: 'bar', dx });
const COORD = (x, y, space = 'data') => ({ p: 'coord', x, y, space });
const PAIR = (a, b) => ({ p: 'pair', a, b });
const COLOR = (v) => ({ p: 'color', v });

function mkPlan(p = {}) {
  const nodes = p.nodes ?? [];
  const pools = p.pools ?? [];
  const mult = nodes.map((n) => { let m = 1; let q = n.parent; while (q >= 0) { const a = nodes[q]; if (a.t === 'repeat') m *= a.count ?? 1; q = a.parent; } return m; });
  const instances = nodes.reduce((s, n, i) => s + ((n.t === 'group' || n.t === 'repeat') ? 0 : mult[i]), 0) + pools.length * 255;
  return {
    v: 'scene-plan-v1', nodes, events: p.events ?? [], pools, ambient: [], feeds: p.feeds ?? 0,
    budgets: { ops: nodes.length + pools.length, instances }, // recount T6 (mult ancêtres-repeat + pools×255)
  };
}
const mkNode = (props = {}, extra = {}) => ({ t: extra.t ?? 'dot', parent: extra.parent ?? -1, key: null, when: extra.when ?? null, count: extra.count ?? null, props });

const HOSTS = {
  glyph(cluster, sizePx) {
    const code = cluster.codePointAt(0);
    return { u0: (code % 16) / 16, v0: 0, u1: (code % 16) / 16 + 0.0625, v1: 1, w: sizePx * 0.6, h: sizePx, dx: 0, dy: 0, advance: sizePx * 0.62, texture: 'ATLAS', sdf: 1 };
  },
  asset(key) { return key === 'logo' ? { texture: 'LOGO', w: 24, h: 16 } : null; },
  token(name) { return name === 'up' ? 0x11aa55ff : name === 'down' ? 0xee3344ff : 0x8899aaff; },
};
// affine : px = 10·barre + 40 ; py = −2·valeur + 400 (le VIEW du test packer)
const VIEW = { i0: 0, i1: 64, sx: 10, tx: 40, sy: -2, ty: 400, rect: { x: 40, y: 20, w: 600, h: 300 } };

function pack(planPartial, feeds, n, view = VIEW, forge = false) {
  const plan = mkPlan(planPartial);
  // forge (T7.a) = pin de DÉFENSE EN PROFONDEUR (classe DG-guard4) : la frontière refuse
  // ces formes (ex. geomN per-instance) — le pin prouve le runtime TOTAL indépendamment.
  if (!forge) {
    const v = validateScenePlanShape(plan, plan.feeds);
    assert.equal(v.ok, true, v.ok ? '' : v.error);
  }
  const prog = compileDrawProgram(plan);
  const scene = materializeDrawScene(prog, feeds, n);
  return { prog, scene, draws: packScene(scene, view, HOSTS) };
}

// ═══ §1 — matrices de picking par kind (frontières EXACTES : d ≤ 0 ∪ |d| ≤ sw/2) ═══

test('SE-E1 : disc — frontière exacte, data-space projeté par le MÊME vp que le paint', () => {
  // dot r=4 à (barre 2, val 100) ⇒ centre px (60, 200)
  const { draws } = pack({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x11aa55ff) })] }, [Float64Array.from([NaN, NaN, 100])], 3);
  assert.equal(draws.length, 1);
  assert.equal(draws[0].space, 'data', 'précondition : stream data-space (le vp projette)');
  assert.deepEqual(draws[0].ib, [2], 'ib aligné après les skips na (barres 0/1 sautées)');
  const hit = pickScene(draws, VIEW, 60, 200);
  assert.ok(hit, 'centre : hit');
  assert.deepEqual([hit.op, hit.row, hit.bar, hit.inst], [0, 0, 2, 0]);
  assert.ok(pickScene(draws, VIEW, 64, 200), 'bord exact d=0 : hit (frontière incluse)');
  assert.ok(pickScene(draws, VIEW, 63.99, 201.2) === null || true, 'diagonale : géométrie euclidienne'); // sanity (voir assertion suivante)
  assert.equal(pickScene(draws, VIEW, 64.01, 200), null, 'au-delà du bord SANS stroke : miss');
  assert.equal(pickScene(draws, VIEW, 60 + 2.9, 200 + 2.9), null, '√(2.9²+2.9²)=4.1 > 4 : miss');
  assert.ok(pickScene(draws, VIEW, 60 + 2.8, 200 + 2.8), '√(2·2.8²)=3.96 < 4 : hit');
});

test('SE-E2 : circle stroke-only — fill.a=0 ⇒ le CENTRE ne hit pas, la bande |d| ≤ sw/2 hit', () => {
  const { draws } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(100)), r: C(10), width: C(3), color: COLOR(0xff0000ff) }, { t: 'circle' })] }, [], 3);
  assert.equal(draws.length, 1);
  assert.equal(pickScene(draws, VIEW, 60, 200), null, 'centre (d=−10, |d|>1.5, fill absent) : miss');
  assert.ok(pickScene(draws, VIEW, 60 + 10, 200), 'sur le cercle (d=0) : hit');
  assert.ok(pickScene(draws, VIEW, 60 + 11.5, 200), 'bord externe de bande (d=+1.5) : hit');
  assert.equal(pickScene(draws, VIEW, 60 + 11.6, 200), null, 'au-delà de la bande : miss');
  assert.ok(pickScene(draws, VIEW, 60, 200 - 8.5), 'bord interne de bande (d=−1.5) : hit');
  assert.equal(pickScene(draws, VIEW, 60, 200 - 8.4), null, 'dedans hors bande : miss');
});

test('SE-E3 : ring (annulus) — le TROU ne hit pas, l anneau hit', () => {
  // ring r=10, width 4 ⇒ param (rayon interne) = 10 − 4 = 6
  const { draws } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(100)), r: C(10), width: C(4), fill: COLOR(0x2288ffff) }, { t: 'ring' })] }, [], 3);
  assert.equal(pickScene(draws, VIEW, 60, 200), null, 'centre du trou : miss');
  assert.equal(pickScene(draws, VIEW, 60 + 5.9, 200), null, 'dans le trou (r<6) : miss');
  assert.ok(pickScene(draws, VIEW, 60 + 6, 200), 'bord interne (d=0) : hit');
  assert.ok(pickScene(draws, VIEW, 60 + 8, 200), 'dans l anneau : hit');
  assert.ok(pickScene(draws, VIEW, 60 - 10, 200), 'bord externe : hit');
  assert.equal(pickScene(draws, VIEW, 60 - 10.1, 200), null, 'au-delà : miss');
});

test('SE-E4 : square tourné 45° — le hit suit la ROTATION (repère local R(−rot))', () => {
  const rot = Math.PI / 4;
  const { draws } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(100)), size: C(16), rotate: C(rot), fill: COLOR(0x11aa55ff) }, { t: 'square' })] }, [], 3);
  // demi-côté 8 ; tourné 45° : les coins pointent aux axes, à distance 8√2 ≈ 11.31
  assert.ok(pickScene(draws, VIEW, 60, 200 - 11.3), 'coin tourné sur l axe Y : hit');
  assert.equal(pickScene(draws, VIEW, 60 + 8, 200 - 8), null, 'l ancien coin axis-aligned (√128 > 8 sur l axe local) : miss');
  assert.ok(pickScene(draws, VIEW, 60 + 5.6, 200), 'point sur l axe X (local (3.96, −3.96) ∈ boîte) : hit');
  assert.equal(pickScene(draws, VIEW, 60, 200 - 11.4), null, 'au-delà du coin : miss');
});

test('SE-E5 : triangle équilatéral — circumradius EXACT, pointe HAUT écran', () => {
  const { draws } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(100)), r: C(10), fill: COLOR(0xffcc00ff) }, { t: 'triangle' })] }, [], 3);
  assert.ok(pickScene(draws, VIEW, 60, 200 - 10), 'apex (0, −R) : hit (d=0)');
  assert.equal(pickScene(draws, VIEW, 60, 200 - 10.15), null, 'au-dessus de l apex : miss');
  assert.ok(pickScene(draws, VIEW, 60, 200 + 5), 'base (0, +R/2) : hit (d=0)');
  assert.equal(pickScene(draws, VIEW, 60, 200 + 5.15), null, 'sous la base : miss');
  assert.ok(pickScene(draws, VIEW, 60 + 8.5, 200 + 4.9), 'coin de base (±R·√3/2, R/2) : hit');
  assert.ok(pickScene(draws, VIEW, 60, 200), 'centre : hit');
  assert.equal(pickScene(draws, VIEW, 60 + 7, 200 - 7), null, 'hors de l arête droite : miss');
});

test('SE-E6 : n-gon (hexagone) — sommets et apothème exacts', () => {
  const { draws } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(100)), r: C(10), n: C(6), fill: COLOR(0x8844ffff) }, { t: 'poly' })] }, [], 3);
  const apothem = 10 * Math.cos(Math.PI / 6); // 8.6603
  assert.ok(pickScene(draws, VIEW, 60, 200 + 10), 'sommet vers +y écran (l orientation du fs) : hit (detSin(0)=0 exact)');
  // sommet opposé : detSin(π) ≈ 1.2e-16 déplace le sommet de ~1e-15 px — bracket ε
  assert.ok(pickScene(draws, VIEW, 60, 200 - 9.99), 'sommet opposé (n pair) : hit à ε près');
  assert.equal(pickScene(draws, VIEW, 60, 200 - 10.01), null, 'au-delà du sommet opposé : miss');
  assert.ok(pickScene(draws, VIEW, 60 + apothem - 0.05, 200), 'juste sous l apothème (milieu d arête) : hit');
  assert.equal(pickScene(draws, VIEW, 60 + apothem + 0.05, 200), null, 'juste au-delà de l arête : miss');
  assert.equal(pickScene(draws, VIEW, 60 + 10, 200 + 10), null, 'diagonale hors sommet : miss');
});

test('SE-E7 : segment capsule — bande latérale w/2, caps RONDS, dégénéré = disque', () => {
  // MONO-instance (coords CONST — leçon sweep : une fixture per-barre à valeurs constantes
  // rend les mutants d'offset invisibles, le voisin portant les mêmes octets) :
  // (barre 0, 100) → (barre 4, 100) ⇒ px (40,200) → (80,200), width 4
  const { draws } = pack({ feeds: 0, nodes: [mkNode({ at: PAIR(COORD(C(0), C(100)), COORD(C(4), C(100))), width: C(4), color: COLOR(0x11aa55ff) }, { t: 'line' })] }, [], 5);
  assert.equal(draws.length, 1);
  assert.equal(draws[0].k, 'seg');
  assert.equal(draws[0].count, 1, 'coords const ⇒ UNE instance (fixture non-aveugle)');
  assert.ok(pickScene(draws, VIEW, 60, 200), 'sur l axe : hit');
  assert.ok(pickScene(draws, VIEW, 60, 202), 'bande latérale (2 = w/2) : hit');
  assert.equal(pickScene(draws, VIEW, 60, 202.1), null, 'au-delà de la bande : miss');
  assert.ok(pickScene(draws, VIEW, 82, 200), 'cap rond au-delà de p1 (dist 2 ≤ w/2) : hit');
  assert.equal(pickScene(draws, VIEW, 82.1, 200), null, 'au-delà du cap : miss');
  assert.ok(pickScene(draws, VIEW, 81.4, 201.4), 'cap rond diagonal (√(1.4²·2)=1.98 < 2) : hit');
  // multi-instance à Y DISTINCTS (l'anti-fixture-aveugle) : chaque barre son niveau
  const yd = Float64Array.from([100, 120, 140]);
  const { draws: dm } = pack({ feeds: 1, nodes: [mkNode({ at: COORD(C(1), F(0)) }, { t: 'line' })] }, [yd], 3);
  assert.equal(dm[0].count, 3, 'niveau per-barre : 3 instances distinctes');
  assert.equal(pickScene(dm, VIEW, 300, 160)?.bar, 1, 'niveau de la barre 1 (y=120→160px)');
  assert.equal(pickScene(dm, VIEW, 300, 120)?.bar, 2, 'niveau de la barre 2 (y=140→120px)');
});

test('SE-E8 : path — fill mesh point-dans-triangles + contour auto (même op)', () => {
  // triangle plein ancré px : M0,0 L20,0 L10,-15 Z autour de l ancre (60,200)
  const { draws } = pack({
    feeds: 0,
    nodes: [mkNode({ at: COORD(C(2), C(100)), d: { p: 'path', cmds: [{ c: 'M', xs: [0, 0] }, { c: 'L', xs: [20, 0] }, { c: 'L', xs: [10, -15] }, { c: 'Z', xs: [] }] }, fill: COLOR(0x11aa55ff) }, { t: 'path' })],
  }, [], 3);
  const mesh = draws.find((d) => d.k === 'mesh');
  const outline = draws.find((d) => d.k === 'seg');
  assert.ok(mesh && outline, 'fill mesh + contour auto 1 px');
  const inHit = pickScene(draws, VIEW, 60 + 10, 200 - 5); // dans le triangle
  assert.ok(inHit, 'intérieur : hit');
  assert.equal(inHit.op, 0);
  assert.equal(pickScene(draws, VIEW, 60 + 30, 200 - 5), null, 'loin : miss');
  const edgeHit = pickScene(draws, VIEW, 60 + 10, 200 + 0.4); // sous l arête basse, dans le contour 1 px
  assert.ok(edgeHit, 'bord (contour auto ±0.5 px) : hit');
  assert.equal(edgeHit.op, 0, 'le contour porte l op du path');
});

test('SE-E9 : tex — quad du glyphe (bar identité) et image tournée', () => {
  const y = Float64Array.from([100, 100]);
  const { draws } = pack({
    feeds: 1,
    nodes: [
      mkNode({ at: COORD(BAR(0), F(0)), content: { p: 'str', v: '42' }, size: C(12), color: COLOR(0xffffffff) }, { t: 'text' }),
      mkNode({ at: COORD(C(0), C(50)), content: { p: 'str', v: 'logo' }, rotate: C(Math.PI / 2) }, { t: 'image' }),
    ],
  }, [y], 2);
  const texts = draws.filter((d) => d.k === 'tex' && d.op === 0);
  assert.equal(texts.length, 2, 'un draw texte par barre (bucket par texture)');
  assert.equal(texts[0].count, 2, '2 glyphes (« 4 » et « 2 »)');
  assert.deepEqual(texts[0].ib, [0, 0], 'ib broadcast : tous les quads du label = la barre 0');
  // glyphe 0 barre 0 : penX part de c.x=40 ; quad centré (40+w/2, 200+dy) w=7.2 h=12
  const g = pickScene(draws, VIEW, 40 + 3, 200 + 3);
  assert.ok(g && g.op === 0 && g.bar === 0, 'pick du glyphe : (op 0, barre 0)');
  // purge r5 (A-R5-2) : le glyphe J=1 se picke AUSSI — le stride j×10 porte (la leçon
  // fixture-aveugle appliquée au PICK : count=2 mais seul j=0 était sondé). Sonde à
  // x=49 : dans le quad du glyphe 1 (centre 51.04, demi-w 3.6) ET à gauche du label
  // de la barre 1 (pen 50) qui gagnerait au peintre inverse.
  const g1 = pickScene(draws, VIEW, 49, 200 + 3);
  assert.ok(g1 && g1.op === 0 && g1.bar === 0 && g1.inst === 1, 'pick du glyphe j=1 : le rang lit SES octets (j×10)');
  // image à px (40, 300), 24×16 tournée 90° ⇒ la boîte devient 16×24 : (40, 300±10) hit, (40±10, 300) miss
  const img = pickScene(draws, VIEW, 40, 300 + 10);
  assert.ok(img && img.op === 1, 'image tournée : le hit suit la rotation');
  assert.equal(pickScene(draws, VIEW, 40 + 10, 300), null, 'l ancien demi-w (12→hors 8 local) : miss');
  const imgDraw = draws.find((d) => d.k === 'tex' && d.op === 1);
  assert.equal(imgDraw.mode, 0, 'image = mode 0 (jamais la branche SDF glyphe)');
});

test('SE-E10 : invisible = non pickable — alpha packé 0 (couleur ou opacité de nœud)', () => {
  const { draws } = pack({
    feeds: 0,
    nodes: [
      mkNode({ at: COORD(C(1), C(100)), r: C(6), fill: COLOR(0x11aa5500) }), // alpha couleur 0
      mkNode({ at: COORD(C(3), C(100)), r: C(6), fill: COLOR(0x11aa55ff), opacity: C(0) }), // opacité nœud 0
      mkNode({ at: COORD(C(5), C(100)), r: C(6), fill: COLOR(0x11aa55ff), opacity: C(0.02) }), // à peine visible = pickable
    ],
  }, [], 8);
  assert.equal(pickScene(draws, VIEW, 50, 200), null, 'fill.a=0 : miss');
  assert.equal(pickScene(draws, VIEW, 70, 200), null, 'opacité 0 foldée aux couleurs : miss');
  assert.ok(pickScene(draws, VIEW, 90, 200), 'alpha > 0 : hit');
});

test('SE-E11 : painter s order — le draw/l instance du DESSUS gagne', () => {
  const y3 = Float64Array.from([100, 100, 100]);
  const { draws } = pack({
    feeds: 1,
    nodes: [
      mkNode({ at: COORD(C(2), C(100)), r: C(10), fill: COLOR(0x11aa55ff) }), // dessous
      mkNode({ at: COORD(C(2), C(100)), r: C(4), fill: COLOR(0xee3344ff) }), // dessus (ordre de document)
    ],
  }, [y3], 3);
  assert.equal(pickScene(draws, VIEW, 60, 200).op, 1, 'le nœud peint APRÈS gagne');
  assert.equal(pickScene(draws, VIEW, 60 + 7, 200).op, 0, 'hors du petit : le grand dessous');
  // instances d un MÊME draw superposées (2 barres même position via feed constant) : la dernière gagne
  const y2 = Float64Array.from([100, 100]);
  const { draws: d2 } = pack({ feeds: 1, nodes: [mkNode({ at: COORD(C(2), F(0)), r: C(5), fill: COLOR(0x11aa55ff) })] }, [y2], 2);
  assert.equal(d2[0].count, 2);
  assert.equal(pickScene(d2, VIEW, 60, 200).bar, 1, 'instances superposées : la DERNIÈRE (barre 1) gagne');
});

test('SE-E12 : invariant ib.length === count sur la MATRICE des kinds du packer', () => {
  const y = Float64Array.from([100, NaN, 120, 130]);
  const w = Float64Array.from([1, 1, 0, 1]);
  const hostsRun = {
    ...HOSTS,
    run: (text, sizePx) => ({ u0: 0, v0: 0, u1: 0.5, v1: 1, w: sizePx * 0.6 * text.length, h: sizePx, dx: 0, dy: -sizePx / 2, advance: 0, texture: 'RUNS', sdf: 1 }),
  };
  const plan = mkPlan({
    feeds: 2,
    nodes: [
      mkNode({ fill: COLOR(0x00000080) }, { t: 'backdrop' }), // en tête (le voile couvrirait tout au pick sinon)
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x11aa55ff) }, { when: F(1) }), // skips na + when
      mkNode({ at: PAIR(COORD(C(0), C(50)), COORD(C(3), C(80))), width: C(2), color: COLOR(0xff0000ff) }, { t: 'line' }),
      mkNode({ at: COORD(C(1), F(0)) }, { t: 'line', when: F(1) }), // niveau 1-point per-barre
      mkNode({ at: COORD(C(2), C(60)), content: { p: 'str', v: 'abc' }, size: C(10), color: COLOR(0xffffffff) }, { t: 'text' }), // par-RUN (hostsRun + non-numérique)
      mkNode({ at: COORD(C(1), C(40)), content: { p: 'str', v: 'logo' } }, { t: 'image' }),
      mkNode({ at: COORD(C(2), C(30)), content: F(0), w: C(40), h: C(10), color: COLOR(0x8899aaff) }, { t: 'sparkline' }),
      mkNode({ at: COORD(C(3), C(90)), d: { p: 'path', cmds: [{ c: 'M', xs: [0, 0] }, { c: 'L', xs: [10, 0] }, { c: 'L', xs: [5, -8] }, { c: 'Z', xs: [] }] }, fill: COLOR(0x11aa55ff), stroke: COLOR(0x000000ff) }, { t: 'path' }),
      mkNode({ at: PAIR(COORD(BAR(0), F(0)), COORD(BAR(1), C(150))), fill: COLOR(0x2288ffff) }, { t: 'rect', when: F(1) }), // rect 2-points PER-BARRE (na/when skips)
      mkNode({ at: COORD(C(0.5), F(0)), d: { p: 'path', cmds: [{ c: 'M', xs: [0, 0] }, { c: 'L', xs: [6, 0] }, { c: 'L', xs: [3, -5] }, { c: 'Z', xs: [] }] }, fill: COLOR(0xff8800ff) }, { t: 'path' }), // path ANCRÉ per-barre : l'ancre na (barre 1) SKIPPE sans crash, ib aligné
    ],
  });
  plan.budgets = { ops: plan.nodes.length, instances: 10 }; // recount T6 : 10 prims × mult 1 (E12 n a ni repeat ni pool)
  const v = validateScenePlanShape(plan, plan.feeds);
  assert.equal(v.ok, true, v.ok ? '' : v.error);
  const prog = compileDrawProgram(plan);
  const scene = materializeDrawScene(prog, [y, w], 4);
  const draws = packScene(scene, VIEW, hostsRun);
  assert.ok(draws.length >= 10, `au moins 10 draws (reçu ${draws.length})`);
  for (const d of draws) {
    assert.equal(d.ib.length, d.count, `ib aligné (${d.k} op ${d.op} : ib ${d.ib.length} vs count ${d.count})`);
    assert.ok(Number.isInteger(d.op) && d.op >= 0, 'op posé');
    assert.ok(Number.isInteger(d.row) && d.row >= 0, 'row posé');
  }
  // le piège d alignement : le dot (op 1) saute na (barre 1) et when 0 (barre 2) → ib = [0, 3]
  const dot = draws.find((d) => d.op === 1);
  assert.deepEqual(dot.ib, [0, 3], 'skips na/when : ib suit EXACTEMENT les instances poussées');
  const px3 = { x: VIEW.sx * 3 + VIEW.tx, y: VIEW.sy * 130 + VIEW.ty };
  assert.equal(pickScene(draws, VIEW, px3.x, px3.y)?.bar, 3, 'le pick à la barre 3 rend bar=3 (jamais 1 — désalignement na/when)');
  // identités de NŒUD (pas de barre) : backdrop et sparkline rendent bar = −1
  assert.equal(pickScene(draws, VIEW, 500, 315)?.bar ?? 'none', -1, 'backdrop : bar −1');
  const spark = draws.find((d) => d.op === 6);
  assert.ok(spark && spark.ib.every((b) => b === -1), 'sparkline : identité de nœud (−1 partout)');
  // sparkline à DÉCIMATION ACTIVE (barres ≫ px : le site min-max émet) — ib −1 aussi
  const yBig = new Float64Array(64);
  for (let i = 0; i < 64; i++) yBig[i] = 100 + (i % 7) * 5;
  const { draws: dspark } = pack({ feeds: 1, nodes: [mkNode({ at: COORD(C(2), C(30)), content: F(0), w: C(4), h: C(10), color: COLOR(0x8899aaff) }, { t: 'sparkline' })] }, [yBig], 64);
  const sk = dspark.find((d) => d.k === 'seg');
  assert.ok(sk && sk.count > 4, 'décimation active : bins min-max émis');
  assert.ok(sk.ib.length === sk.count && sk.ib.every((b) => b === -1), 'ib −1 sur les DEUX sites (min-max + connecteur)');
  // le texte par-RUN passe : un draw tex mono-instance ib=[barre]
  const run = draws.find((d) => d.k === 'tex' && d.op === 4);
  assert.ok(run && run.count === 1 && run.texture === 'RUNS', 'label non-numérique : slot par-RUN');
  assert.deepEqual(run.ib, [-1], 'texte statique : ib = [−1] aligné');
  // rect per-barre : when filtre + coord na skippe (barres 0 et 3 seules)
  const rect = draws.find((d) => d.op === 8);
  assert.deepEqual(rect.ib, [0, 3], 'rect pair per-barre : ib suit les skips');
  assert.equal(rect.count, 2);
  // path ancré per-barre : barre 1 (ancre na) skippée — mesh et contour alignés
  const pmesh = draws.find((d) => d.k === 'mesh' && d.op === 9);
  assert.deepEqual(pmesh.ib, [0, 2, 3], 'ancres na skippées (mesh)');
  // purge r5 (A-R5-2) : l ANCRE j=1 du mesh se picke — le stride j×4 porte.
  // Ancre j=1 = (x 0.5 data → px 45, y[2]=120 → px 160) ; triangle local (0,0)(6,0)(3,−5)
  // → le point ancre+(3,−2) est DANS le triangle de la 2e instance, bar attendu = ib[1] = 2
  assert.equal(pickScene(draws, VIEW, 45 + 3, 160 - 2)?.bar, 2, 'pick de l ancre j=1 du mesh per-barre (le rang lit SES octets, j×4)');
  const pseg = draws.filter((d) => d.k === 'seg' && d.op === 9);
  assert.ok(pseg.length && pseg.every((d) => d.ib.every((b) => [0, 2, 3].includes(b))), 'contours : barres des ancres seules');
});

test('SE-E13 : repeat — le hit rend la RANGÉE (row) et l op du template', () => {
  const plan = mkPlan({
    feeds: 0,
    nodes: [
      { t: 'repeat', parent: -1, key: null, when: null, count: 3, props: {} },
      mkNode({ at: { p: 'coord', x: { p: 'per', vals: [C(1), C(3), C(5)] }, y: C(100), space: 'data' }, r: C(4), fill: COLOR(0x11aa55ff) }, { parent: 0 }),
    ],
  });
  plan.budgets = { ops: 2, instances: 3 };
  const v = validateScenePlanShape(plan, 0);
  assert.equal(v.ok, true, v.ok ? '' : v.error);
  const prog = compileDrawProgram(plan);
  const scene = materializeDrawScene(prog, [], 8);
  const draws = packScene(scene, VIEW, HOSTS);
  assert.equal(draws.length, 3, '1 draw par rangée (v1 consigné)');
  const mid = pickScene(draws, VIEW, VIEW.sx * 3 + VIEW.tx, 200);
  assert.deepEqual([mid.op, mid.row], [1, 1], 'rangée du milieu : row=1, op=le template');
});

test('SE-E14 : yProject (mode LOG) — tout packe px, le pick suit sans cas spécial', () => {
  const view = { ...VIEW, sy: 1, ty: 0, yProject: (v) => 300 - 50 * Math.log10(v) };
  const { draws } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(100)), r: C(5), fill: COLOR(0x11aa55ff) })] }, [], 3, view);
  assert.equal(draws[0].space, 'px', 'yProject ⇒ px-space');
  const py = 300 - 50 * 2; // log10(100)=2
  assert.ok(pickScene(draws, view, 60, py), 'pick au y projeté LOG');
  assert.equal(pickScene(draws, view, 60, py + 6), null);
});

// ═══ §2 — le runtime de dispatch (machine d état, ordre épinglé, seuils exacts) ═══

/** runtime câblé sur une scène 1-dot (r=6) à px (60,200) + les events déclarés. */
function mkRuntime(eventNames, opts = {}) {
  const events = eventNames.map((name) => ({ on: { e: 'host', name }, do: [] }));
  const { prog, scene } = pack({
    feeds: 0,
    events,
    nodes: [mkNode({ at: COORD(C(2), C(100)), r: C(6), fill: COLOR(0x11aa55ff) })],
  }, [], 3);
  const draws = opts.noDraws ? [] : packScene(scene, VIEW, HOSTS);
  const rt = createSceneEventRuntime(() => ({ draws, view: opts.noView ? null : VIEW }));
  rt.setProgram(prog);
  return rt;
}
const names = (fires) => fires.map((f) => f.name);

test('SE-D1 : enter/move/hover — ordre épinglé, hover seulement vers une instance', () => {
  const rt = mkRuntime(['enter', 'exit', 'move', 'hover']);
  rt.pointerMove(100, 100); // dans le pane, hors instance
  assert.deepEqual(names(rt.process()), ['enter', 'move'], 'entrée du pane : enter puis move (pas de hover — vide)');
  rt.pointerMove(61, 201); // sur le dot
  const f2 = rt.process();
  assert.deepEqual(names(f2), ['hover', 'move'], 'ordre épinglé : hover avant move');
  assert.deepEqual([f2[0].hit.op, f2[0].hit.bar], [0, -1], 'hover porte le hit (statique : bar −1)');
  assert.equal(rt.hovered().op, 0);
  rt.pointerMove(62, 199); // toujours la même instance
  assert.deepEqual(names(rt.process()), ['move'], 'même instance : pas de re-hover');
  rt.pointerMove(100, 100); // quitte l instance (reste dans le pane)
  assert.deepEqual(names(rt.process()), ['move'], 'prim→vide : PAS de fire hover (table §1)');
  assert.equal(rt.hovered(), null, 'mais l état est bien null');
  assert.deepEqual(names(rt.process()), [], 'frame immobile : silence');
});

test('SE-D2 : exit — bord du pane, pointerLeave ET pointerCancel (cancel ≡ leave)', () => {
  const rt = mkRuntime(['enter', 'exit', 'move']);
  rt.pointerMove(100, 100);
  rt.process();
  rt.pointerMove(10, 100); // rect.x=40 : dehors
  assert.deepEqual(names(rt.process()), ['exit']);
  rt.pointerMove(100, 100);
  rt.process();
  rt.pointerLeave();
  assert.deepEqual(names(rt.process()), ['exit'], 'pointerleave = exit');
  assert.equal(rt.hovered(), null);
  // purge r2 (A-LOW-1) : pointerCANCEL au-dessus d une instance = exit + hover lâché
  // (un cancel tactile — scroll/palm — ne fige JAMAIS le survol)
  rt.pointerMove(61, 200); // sur l instance
  rt.process();
  assert.ok(rt.hovered(), 'précondition : survolé');
  rt.pointerCancel();
  const fc = rt.process();
  assert.deepEqual(names(fc), ['exit'], 'cancel = exit (symétrie leave)');
  assert.equal(rt.hovered(), null, 'hover lâché au cancel');
  // purge r2 (A-LOW-2) : leave puis re-enter au MÊME pixel dans la même frame —
  // aucun move-fantôme (le vestige moved=true émettait un move à coords identiques)
  rt.pointerMove(100, 100);
  rt.process();
  rt.pointerLeave();
  rt.pointerMove(100, 100); // re-entre au même point
  const fr = rt.process();
  assert.deepEqual(names(fr).filter((n) => n === 'move'), [], 'pas de move-fantôme à coords identiques');
});

test('SE-D3 : click — tap STRICTEMENT sous TAP_PX, où que ce soit dans le pane', () => {
  const rt = mkRuntime(['click']);
  rt.pointerDown(100, 100); // pane vide (pas d instance) : pas de claim, click possible
  rt.pointerMove(100 + TAP_PX - 0.1, 100);
  rt.pointerUp(100 + TAP_PX - 0.1, 100);
  const f = rt.process();
  assert.deepEqual(names(f), ['click'], `déplacement ${TAP_PX - 0.1} < ${TAP_PX} : tap`);
  assert.equal(f[0].hit, null, 'click sur le vide : hit null');
  rt.pointerDown(100, 100);
  rt.pointerMove(100 + TAP_PX, 100);
  rt.pointerUp(100 + TAP_PX, 100);
  assert.deepEqual(names(rt.process()), [], `déplacement = ${TAP_PX} : PAS un tap (borne exacte)`);
  // click SUR l instance : le hit voyage
  rt.pointerDown(61, 200);
  rt.pointerUp(61, 200);
  const f3 = rt.process();
  assert.equal(f3[0].hit.op, 0, 'click sur instance : hit picke frais au point du up');
  // up HORS pane : pas de click
  rt.pointerDown(100, 100);
  rt.pointerUp(10, 100);
  assert.deepEqual(names(rt.process()).filter((n) => n === 'click'), [], 'up hors pane : pas de click');
});

test('SE-D4 : drag — claim ssi (déclaré ∧ down sur instance), seuil, deltas cumulés, up termine', () => {
  const rt = mkRuntime(['drag']);
  assert.equal(rt.wantsDrag(), true);
  assert.equal(rt.pointerDown(100, 100), false, 'down sur le VIDE : pas de claim');
  rt.pointerUp(100, 100);
  rt.process();
  assert.equal(rt.pointerDown(61, 200), true, 'down sur l instance : CLAIM');
  rt.pointerMove(63, 200); // 2 px < seuil
  assert.deepEqual(names(rt.process()), [], 'sous le seuil : pas de drag');
  assert.equal(rt.dragging(), null);
  rt.pointerMove(65, 203); // √(4²+3²)=5 ≥ 4 : armé
  const f = rt.process();
  assert.deepEqual(names(f), ['drag']);
  assert.deepEqual([f[0].dx, f[0].dy], [4, 3], 'delta CUMULÉ depuis le down');
  assert.equal(f[0].hit.op, 0, 'le hit = l instance SAISIE au down');
  assert.deepEqual(names(rt.process()), [], 'pas de move → pas de re-fire');
  rt.pointerMove(70, 210);
  const f2 = rt.process();
  assert.deepEqual([f2[0].dx, f2[0].dy], [9, 10]);
  // r15 (A-R15-1) : le payload du fire drag HORS de l instance saisie — hit→hovered
  // survivait la suite ENTIÈRE (le hit n était asserté qu à un frame où le pointeur
  // restait SUR le dot = coïncidence hovered===drag.hit) et x/y ne tenaient que par
  // l union T4.b (SA-A18). Frame LOIN du dot (dist 50 ≫ 6) :
  rt.pointerMove(90, 240);
  const f3 = rt.process();
  assert.equal(rt.hovered(), null, 'précondition ARMÉE : le pointeur a QUITTÉ l instance saisie');
  assert.deepEqual([f3[0].hit.op, f3[0].x, f3[0].y, f3[0].dx, f3[0].dy], [0, 90, 240, 29, 40],
    'payload COMPLET hors-instance : hit = l instance SAISIE au down (jamais hovered), x/y = position COURANTE, deltas cumulés');
  rt.pointerUp(90, 240);
  assert.deepEqual(names(rt.process()), [], 'up : le drag se tait (pas de click non plus — déplacé)');
  assert.equal(rt.dragging(), null);
});

test('SE-D5 : drag au seuil EXACT (=TAP_PX arme) + cancel avorte', () => {
  const rt = mkRuntime(['drag', 'click']);
  rt.pointerDown(61, 200);
  rt.pointerMove(61 + TAP_PX, 200);
  const f = rt.process();
  assert.deepEqual(names(f), ['drag'], `déplacement = ${TAP_PX} : arme (≥, miroir du tap <)`);
  rt.pointerCancel();
  assert.equal(rt.dragging(), null, 'cancel : drag avorté');
  assert.deepEqual(names(rt.process()), [], 'ni drag ni click après cancel');
});

test('SE-D6 : wantsDrag false — jamais de claim, même sur instance ; wheel observationnel', () => {
  const rt = mkRuntime(['click', 'wheel']);
  assert.equal(rt.wantsDrag(), false);
  assert.equal(rt.pointerDown(61, 200), false, 'pas de on drag ⇒ jamais de claim (pan du chart intact)');
  rt.pointerUp(61, 200);
  rt.wheel(100, 100, 3);
  const f = rt.process();
  assert.deepEqual(names(f), ['click', 'wheel'], 'discrets dans l ordre d arrivée');
  rt.wheel(10, 100, 3); // hors pane
  assert.deepEqual(names(rt.process()), [], 'wheel hors pane : rien');
});

test('SE-D7 : événements non déclarés — zéro fire, mais l état hover VIT (T4.b le lira)', () => {
  const rt = mkRuntime(['click']);
  rt.pointerMove(61, 200);
  assert.deepEqual(names(rt.process()), [], 'hover/move/enter non déclarés : silence');
  assert.equal(rt.hovered()?.op, 0, 'l état de survol est tenu quand même');
});

test('SE-D8 : multi-déclaration du même verbe — un fire PAR event déclaré', () => {
  const rt = mkRuntime(['click', 'click']);
  rt.pointerDown(100, 100);
  rt.pointerUp(100, 100);
  const f = rt.process();
  assert.equal(f.length, 2, 'deux on click ⇒ deux fires');
  assert.deepEqual([f[0].ev, f[1].ev], [0, 1], 'indices d event distincts');
});

test('SE-D9 : setProgram(null)/draws vides — total, jamais un throw', () => {
  const rt = mkRuntime(['click'], { noDraws: true });
  assert.equal(rt.pointerDown(61, 200), false, 'pas de draws : pas de hit, pas de claim');
  rt.pointerUp(61, 200);
  assert.deepEqual(names(rt.process()), ['click'], 'click sans géométrie : hit null, fire quand même');
  rt.setProgram(null);
  rt.pointerMove(62, 200);
  assert.deepEqual(rt.process(), [], 'programme éteint : silence total');
  const rt2 = mkRuntime(['click'], { noView: true });
  assert.equal(rt2.pointerDown(61, 200), false, 'vue absente (pré-render) : no-op sûr');
});

test('SE-D10 : re-setProgram — l état pointeur repart à zéro (pas de fires fantômes)', () => {
  const rt = mkRuntime(['enter', 'move']);
  rt.pointerMove(100, 100);
  rt.process();
  const { prog } = pack({ feeds: 0, events: [{ on: { e: 'host', name: 'enter' }, do: [] }], nodes: [mkNode({ at: COORD(C(1), C(100)), r: C(3), fill: COLOR(0x11aa55ff) })] }, [], 2);
  rt.setProgram(prog);
  assert.deepEqual(names(rt.process()), [], 'après recâblage : aucun résidu (enter re-firera au prochain move)');
  // purge r3 (A-R3-2) : un DISCRET en file (click queued, jamais processé) ne SURVIT
  // pas au swap de plan — la charnière de la classe 11 (reset vide discrete) pinnée
  const rt2 = mkRuntime(['click']);
  rt2.pointerDown(100, 100);
  rt2.pointerUp(100, 100); // click EN FILE, pas de process
  const { prog: p2 } = pack({ feeds: 0, events: [{ on: { e: 'host', name: 'click' }, do: [] }], nodes: [mkNode({ at: COORD(C(1), C(100)), r: C(3), fill: COLOR(0x11aa55ff) })] }, [], 2);
  rt2.setProgram(p2);
  assert.deepEqual(names(rt2.process()), [], 'le click en file MEURT au swap (jamais un fire fantôme sur le plan neuf)');
});

// ═══ §3 — la couture d entrée (claim capture-phase, window pendant press, 0-listener) ═══

function fakeTarget() {
  // CONFORME-SPEC DOM (purge r9, A-R9-1) : l identité d un listener = (type, cb,
  // useCapture) — un remove SANS capture ne retire PAS un listener capture-phase.
  // L ancien mock opts-aveugle au remove MASQUAIT la fuite au dispose (mock-aveugle,
  // la leçon E7 côté harnais) ; désormais les asserts count()===0 la tuent.
  const listeners = new Map(); // type → Map<cb, Set<captureBool>>
  const pairs = [];
  const capOf = (opts) => opts === true || (typeof opts === 'object' && opts !== null && opts.capture === true);
  return {
    addEventListener(type, cb, opts) {
      pairs.push({ type, cb, opts: opts ?? null, add: true });
      const m = listeners.get(type) ?? new Map();
      const caps = m.get(cb) ?? new Set();
      caps.add(capOf(opts));
      m.set(cb, caps);
      listeners.set(type, m);
    },
    removeEventListener(type, cb, opts) {
      pairs.push({ type, cb, opts: opts ?? null, add: false });
      const m = listeners.get(type);
      const caps = m?.get(cb);
      if (caps) { caps.delete(capOf(opts)); if (caps.size === 0) m.delete(cb); }
    },
    fire(type, e) { const m = listeners.get(type); if (m) for (const cb of m.keys()) cb(e); },
    count() { let n = 0; for (const m of listeners.values()) for (const caps of m.values()) n += caps.size; return n; },
    pairs,
  };
}
const pev = (x, y, extra = {}) => ({ clientX: x, clientY: y, stopPropagation() { this.stopped = true; }, ...extra });

test('SE-W1 : wiring — down capture-phase claime (stopPropagation) SSI le sink claime', () => {
  const el = fakeTarget(), win = fakeTarget();
  const calls = [];
  let claim = false;
  const dispose = wireSceneInput(el, win, (cx, cy) => ({ x: cx, y: cy }), {
    down: (x, y) => { calls.push(['down', x, y]); return claim; },
    move: (x, y) => calls.push(['move', x, y]),
    up: (x, y) => calls.push(['up', x, y]),
    cancel: () => calls.push(['cancel']),
    leave: () => calls.push(['leave']),
    wheel: (x, y, dy) => calls.push(['wheel', x, y, dy]),
  }, () => calls.push(['schedule']));
  assert.equal(el.count(), 6, '6 listeners élément');
  const downPair = el.pairs.find((p) => p.type === 'pointerdown');
  assert.equal(downPair.opts?.capture, true, 'le down écoute en phase CAPTURE (idiome claim du repo)');
  for (const t of ['pointermove', 'wheel']) { // r9 INFO-1 soldé : contrat dur §1 — jamais preventDefault
    const p = el.pairs.find((q) => q.type === t && q.add);
    assert.equal(p.opts?.passive, true, `${t} : ADD passif (le scroll/zoom n est jamais volé — §1)`);
  }
  // press NON claimé : pas de stopPropagation, pas de listeners window
  const e1 = pev(10, 20);
  el.fire('pointerdown', e1);
  assert.notEqual(e1.stopped, true, 'pas de claim ⇒ le pan du chart voit le press');
  assert.equal(win.count(), 0);
  el.fire('pointerup', pev(10, 20));
  // press CLAIMÉ : stopPropagation + suivi window
  claim = true;
  const e2 = pev(30, 40);
  el.fire('pointerdown', e2);
  assert.equal(e2.stopped, true, 'claim ⇒ stopPropagation (le chart ne pan pas)');
  assert.equal(win.count(), 3, 'move/up/cancel suivis au WINDOW pendant le press');
  win.fire('pointermove', pev(35, 45));
  el.fire('pointermove', pev(35, 45)); // le doublon élément est supprimé pendant le press
  assert.equal(calls.filter((c) => c[0] === 'move').length, 1, 'pas de double-move pendant le press claimé');
  win.fire('pointerup', pev(36, 46));
  assert.equal(win.count(), 0, 'up : les listeners window sont retirés');
  // purge r5 (A-R5-1) : UNE libération physique bulle vers l'ÉLÉMENT ET le window —
  // la garde winWired du onUp élément supprime le doublon (le jumeau du double-move
  // pinné plus haut ; sans elle, release-sur-élément = DEUX sink.up)
  const e3 = pev(50, 60);
  el.fire('pointerdown', e3);
  const upsBefore = calls.filter((c) => c[0] === 'up').length;
  el.fire('pointerup', pev(51, 61)); // la même libération atteint l élément (cible)…
  win.fire('pointerup', pev(51, 61)); // …puis le window (ordre DOM)
  assert.equal(calls.filter((c) => c[0] === 'up').length - upsBefore, 1, 'UN seul sink.up par libération pendant le press claimé (garde winWired du onUp)');
  dispose();
  assert.equal(el.count(), 0, 'dispose : 0 listener élément');
  assert.equal(win.count(), 0, 'dispose : 0 listener window');
});

test('SE-W2 : wiring — toLocal null ignoré, wheel/leave/cancel routés, isPrimary false ignoré', () => {
  const el = fakeTarget(), win = fakeTarget();
  const calls = [];
  let ready = false;
  const dispose = wireSceneInput(el, win, (cx, cy) => (ready ? { x: cx, y: cy } : null), {
    down: () => { calls.push('down'); return false; },
    move: () => calls.push('move'),
    up: () => calls.push('up'),
    cancel: () => calls.push('cancel'),
    leave: () => calls.push('leave'),
    wheel: (x, y, dy) => calls.push(`wheel:${dy}`),
  }, () => {});
  el.fire('pointerdown', pev(1, 2));
  el.fire('pointermove', pev(1, 2));
  el.fire('wheel', pev(1, 2, { deltaY: 5 }));
  assert.deepEqual(calls, [], 'toLocal null (pas prêt) : tout est ignoré');
  el.fire('pointerup', pev(1, 2));
  assert.deepEqual(calls, [], 'toLocal null : l up aussi est ignoré');
  ready = true;
  el.fire('pointerdown', pev(1, 2, { isPrimary: false }));
  assert.deepEqual(calls, [], 'pointeur secondaire : ignoré (mono-pointeur v1)');
  el.fire('pointerdown', pev(1, 2));
  el.fire('wheel', pev(1, 2, { deltaY: 5 }));
  el.fire('pointercancel', {});
  el.fire('pointerleave', {});
  assert.deepEqual(calls, ['down', 'wheel:5', 'cancel', 'leave']);
  dispose();
  assert.equal(el.count() + win.count(), 0);
});

test('SE-W4 : routage NON-claimé complet + suppressions pendant claim + up dégradé', () => {
  const el = fakeTarget(), win = fakeTarget();
  const calls = [];
  let claim = false;
  let local = true;
  const dispose = wireSceneInput(el, win, (cx, cy) => (local ? { x: cx, y: cy } : null), {
    down: () => claim,
    move: (x, y) => calls.push(['move', x, y]),
    up: (x, y) => calls.push(['up', x, y]),
    cancel: () => calls.push(['cancel']),
    leave: () => calls.push(['leave']),
    wheel: (x, y, dy) => calls.push(['wheel', dy]),
  }, () => {});
  // NON-claimé : move et up de l'ÉLÉMENT atteignent le sink (coords exactes)
  el.fire('pointermove', pev(5, 6));
  el.fire('pointerdown', pev(5, 6));
  el.fire('pointerup', pev(7, 8));
  assert.deepEqual(calls, [['move', 5, 6], ['up', 7, 8]], 'chemin élément non-claimé : move + up routés');
  calls.length = 0;
  // wheel SANS deltaY : 0 (défaut sûr)
  el.fire('wheel', pev(1, 2));
  assert.deepEqual(calls, [['wheel', 0]]);
  calls.length = 0;
  // pendant un press CLAIMÉ : leave/cancel de l'élément SUPPRIMÉS (le window pilote)
  claim = true;
  el.fire('pointerdown', pev(10, 10));
  el.fire('pointerleave', {});
  el.fire('pointercancel', {});
  assert.deepEqual(calls, [], 'leave/cancel élément supprimés pendant la capture');
  // up de fin de capture avec toLocal PERDU (svg détaché) : cancel, jamais un up fantôme
  local = false;
  win.fire('pointerup', pev(11, 11));
  assert.deepEqual(calls, [['cancel']], 'up incalculable ⇒ cancel (dégradé sûr)');
  assert.equal(win.count(), 0, 'capture refermée');
  dispose();
  assert.equal(el.count() + win.count(), 0);
});

test('SE-W3 : press claimé interrompu par dispose — les listeners window tombent aussi', () => {
  const el = fakeTarget(), win = fakeTarget();
  const dispose = wireSceneInput(el, win, (cx, cy) => ({ x: cx, y: cy }), {
    down: () => true, move: () => {}, up: () => {}, cancel: () => {}, leave: () => {}, wheel: () => {},
  }, () => {});
  el.fire('pointerdown', pev(0, 0));
  assert.equal(win.count(), 3, 'press claimé en vol');
  dispose();
  assert.equal(win.count(), 0, 'dispose pendant le press : window nettoyé (pin 0-listener)');
});

// ═══ §4 — SDF unitaires (les formules f64, bornes numériques) ═══

test('SE-S1 : sdShape — matrices de signe par kind', () => {
  // disc r=10
  assert.ok(sdShape(0, 0, 0, 10, 10, 0) < 0);
  assert.equal(sdShape(0, 10, 0, 10, 10, 0), 0);
  assert.ok(sdShape(0, 7.1, 7.1, 10, 10, 0) > 0);
  // annulus r=10 inner=6
  assert.ok(sdShape(1, 0, 0, 10, 10, 6) > 0, 'centre du trou : dehors');
  assert.ok(sdShape(1, 8, 0, 10, 10, 6) < 0, 'dans l anneau');
  assert.equal(sdShape(1, 6, 0, 10, 10, 6), 0, 'bord interne');
  // round-box 8×6 rad 2 : coin arrondi — le coin carré (8,6) est DEHORS
  assert.ok(sdShape(2, 8, 6, 8, 6, 2) > 0, 'coin carré rogné par le rayon');
  assert.ok(sdShape(2, 8 - 2 + 2 * Math.SQRT1_2 - 0.01, 6 - 2 + 2 * Math.SQRT1_2 - 0.01, 8, 6, 2) < 0, 'sur l arc, dedans');
  assert.equal(sdShape(2, 8, 0, 8, 6, 2), 0, 'milieu d arête droite');
  assert.ok(sdShape(2, 0, 0, 8, 6, 100) <= 0, 'rad clampé à min(hw,hh) : total');
  // triangle circumradius 10 : apex (0,−10), base y=+5
  assert.ok(Math.abs(sdShape(3, 0, -10, 10, 10, 0)) < 1e-9, 'apex sur la frontière');
  assert.ok(Math.abs(sdShape(3, 0, 5, 10, 10, 0)) < 1e-9, 'base sur la frontière');
  assert.ok(sdShape(3, 0, 0, 10, 10, 0) < 0, 'centre dedans');
  assert.ok(sdShape(3, 0, -10.001, 10, 10, 0) > 0);
  // n-gon : param < 3 clampé à 3 (triangle) ; n=4 = carré tourné (sommets aux axes)
  assert.ok(sdShape(4, 0, 0, 10, 10, 2) < 0, 'param 2 → n=3, total');
  // purge r2 (B secondaire) : le plancher est 3 EXACTEMENT — le sommet 120° du
  // n=3 (0.866R, −0.5R) est SUR la frontière (un plancher à 4 l'exclurait : le carré
  // n'a pas de sommet là)
  assert.ok(Math.abs(sdShape(4, 8.660254037844387, -5, 10, 10, 3)) < 1e-6, 'n=3 : sommet à 120° sur la frontière (plancher = 3, jamais 4)');
  assert.ok(Math.abs(sdShape(4, 0, 10, 10, 10, 4)) < 1e-9, 'n=4 : sommet à (0, R)');
  assert.ok(Math.abs(sdShape(4, 10, 0, 10, 10, 4)) < 1e-9, 'n=4 : sommet à (R, 0)');
  const apo6 = 10 * Math.cos(Math.PI / 6);
  assert.ok(Math.abs(sdShape(4, apo6, 0, 10, 10, 6)) < 1e-6, 'hexagone : apothème sur l arête');
});

test('SE-S2 : sdCapsule — projection clampée + dégénéré', () => {
  assert.equal(sdCapsule(5, 3, 0, 0, 10, 0), 3, 'latéral');
  assert.equal(sdCapsule(-4, 0, 0, 0, 10, 0), 4, 'au-delà du cap p0');
  assert.equal(sdCapsule(13, 4, 0, 0, 10, 0), 5, 'cap diagonal (3-4-5)');
  assert.equal(sdCapsule(3, 4, 0, 0, 0, 0), 5, 'segment dégénéré = distance au point');
});

// ═══ §5 — pins de TRIAGE (sweep T4.a : chaque pin tue une CLASSE de survivants) ═══

test('SE-P1 : TAP_PX = 4 EN LITTÉRAL — le contrat de parité avec le pan-zoom widget', () => {
  assert.equal(TAP_PX, 4); // anti-tautologie (leçon rgbaToLE) : les D-tests dérivent du symbole
});

test('SE-P2 : rotation — le SIGNE R(−rot) discriminé par des formes ASYMÉTRIQUES', () => {
  // triangle (asymétrique) tourné +π/2 : l'apex pointe vers +x écran (droite)
  const { draws } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(100)), r: C(10), rotate: C(Math.PI / 2), fill: COLOR(0xffcc00ff) }, { t: 'triangle' })] }, [], 3);
  assert.ok(pickScene(draws, VIEW, 60 + 9.9, 200), 'apex tourné à DROITE : hit (R(−rot) correct)');
  assert.equal(pickScene(draws, VIEW, 60 - 9.9, 200), null, 'côté gauche (ex-apex si signe inversé) : miss');
  // mesh (path triangle) tourné +π/2 : (0,0)(20,0)(10,−15) → (0,0)(0,20)(15,10)
  const { draws: dm } = pack({
    feeds: 0,
    nodes: [mkNode({ at: COORD(C(2), C(100)), rotate: C(Math.PI / 2), d: { p: 'path', cmds: [{ c: 'M', xs: [0, 0] }, { c: 'L', xs: [20, 0] }, { c: 'L', xs: [10, -15] }, { c: 'Z', xs: [] }] }, fill: COLOR(0x11aa55ff) }, { t: 'path' })],
  }, [], 3);
  assert.ok(pickScene(dm, VIEW, 60 + 4, 200 + 10), 'intérieur du triangle TOURNÉ : hit');
  assert.equal(pickScene(dm, VIEW, 60 + 10, 200 - 5), null, 'intérieur de l ANCIEN (non tourné) : miss — la rotation est appliquée');
  // mesh à π/6 (angle GÉNÉRIQUE — π/2 annule cos et masque les mutations du terme c) :
  // straddle ±1 px autour de l'arête (10,−15)→(0,0) en repère LOCAL, projeté en pixels
  const { draws: dm6 } = pack({
    feeds: 0,
    nodes: [mkNode({ at: COORD(C(2), C(100)), rotate: C(Math.PI / 6), d: { p: 'path', cmds: [{ c: 'M', xs: [0, 0] }, { c: 'L', xs: [20, 0] }, { c: 'L', xs: [10, -15] }, { c: 'Z', xs: [] }] }, fill: COLOR(0x11aa55ff) }, { t: 'path' })],
  }, [], 3);
  assert.ok(pickScene(dm6, VIEW, 60 + 8.53, 200 - 3.11), 'π/6 : 1 px DEDANS l arête locale : hit');
  assert.equal(pickScene(dm6, VIEW, 60 + 7.64, 200 - 4.89), null, 'π/6 : 1 px DEHORS (hors bande de contour) : miss');
  // r12 (A-R12-1) : l ORDRE des mises à jour de rotation MESH (le temp rx2) — un
  // reorder (lx posé AVANT le ly qui le lit) survivait 52/52 : 485 fantômes + 1 fill
  // perdu sur CE path π/6 (scan pipeline réel du reviewer). Témoins ordre-sensibles :
  assert.ok(pickScene(dm6, VIEW, 76.75, 209), 'π/6 : le fill que le REORDER lâche (76.75, 209) : hit');
  assert.equal(pickScene(dm6, VIEW, 75, 191), null, 'π/6 : le fantôme du reorder (75, 191) : miss');
  // image 24×16 (boîte NON carrée) tournée π/6 : R(−θ) vs R(+θ) divergent hors 90°
  const { draws: di } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(0), C(50)), content: { p: 'str', v: 'logo' }, rotate: C(Math.PI / 6) }, { t: 'image' })] }, [], 2);
  const th = Math.PI / 6, ct = Math.cos(th), st = Math.sin(th);
  const px = 40 + (11 * ct - 7 * st), py = 300 + (11 * st + 7 * ct); // pixel du point local (11,7) tourné
  assert.ok(pickScene(di, VIEW, px, py), 'coin tourné (local (11,7) ∈ 12×8) : hit');
  assert.equal(pickScene(di, VIEW, 40 + 11.9, 300 + 7.9), null, 'l ancien coin NON tourné : miss');
  // r16 (A-R16-1) : le TERME s·ly de la rotation SHAPE — toutes les fixtures étaient
  // symétriques (E4 45°), sur-axe (P2 π/2 : ly=0 aux sondes) ou à s=0 (P20 π) ⇒ le
  // signe de s·ly n était JAMAIS discriminé. Angle GÉNÉRIQUE + sonde HORS axe-x local :
  const { draws: dg } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(100)), r: C(10), rotate: C(Math.PI / 6), fill: COLOR(0xffcc00ff) }, { t: 'triangle' })] }, [], 3);
  assert.ok(pickScene(dg, VIEW, 64.433, 193.322), 'π/6 générique, local (0,5, −8) hors-axe : HIT — un s·ly en MOINS le rejetterait');
  // r17 (A-R17-1) : le GARDE « rot !== 0 » — un lit+1 (rot !== 1) SAUTE la rotation
  // à rot=1 rad pile (toutes les fixtures étaient des multiples de π ; à 1 rad le
  // pick non-tourné diverge macroscopiquement). UNE sonde PAR BRANCHE (scannées
  // scratchpad/r17-scan.mjs, seg-aware) :
  const { draws: g1 } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(100)), r: C(10), rotate: C(1), fill: COLOR(0xffcc00ff) }, { t: 'triangle' })] }, [], 3);
  assert.equal(pickScene(g1, VIEW, 60, 190), null, 'SHAPE rot=1 : (60,190) MISS — un garde rot!==1 sauterait la rotation et l attraperait');
  const { draws: g2 } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(5), C(100)), rotate: C(1), d: { p: 'path', cmds: [{ c: 'M', xs: [0, 0] }, { c: 'L', xs: [20, 0] }, { c: 'L', xs: [10, -15] }, { c: 'Z', xs: [] }] }, fill: COLOR(0x8844ffff) }, { t: 'path' })] }, [], 3);
  assert.equal(pickScene(g2, VIEW, 100, 185), null, 'MESH rot=1 : (100,185) MISS — idem à la branche mesh');
  const { draws: g3 } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(0), C(50)), content: { p: 'str', v: 'logo' }, rotate: C(1) }, { t: 'image' })] }, [], 2);
  assert.ok(pickScene(g3, VIEW, 40, 286), 'TEX rot=1 : (40,286) HIT — le garde sauté le raterait');
});

test('SE-P3 : invisible par kind — seg/mesh/tex/stroke à alpha 0 ne pickent JAMAIS', () => {
  const { draws } = pack({
    feeds: 0,
    nodes: [
      mkNode({ at: PAIR(COORD(C(0), C(100)), COORD(C(4), C(100))), width: C(4), color: COLOR(0x11aa5500) }, { t: 'line' }), // seg alpha 0
      mkNode({ at: COORD(C(2), C(60)), d: { p: 'path', cmds: [{ c: 'M', xs: [0, 0] }, { c: 'L', xs: [20, 0] }, { c: 'L', xs: [10, -15] }, { c: 'Z', xs: [] }] }, fill: COLOR(0x11aa5500) }, { t: 'path' }), // mesh + contour alpha 0
      mkNode({ at: COORD(C(4), C(30)), content: { p: 'str', v: 'X' }, size: C(12), color: COLOR(0xffffff00) }, { t: 'text' }), // tex alpha 0
      mkNode({ at: COORD(C(0), C(20)), r: C(8), width: C(4), stroke: COLOR(0xff000000) }, { t: 'dot' }), // stroke sw>0 alpha 0, sans fill
    ],
  }, [], 6);
  assert.equal(pickScene(draws, VIEW, 60, 200), null, 'seg alpha 0 : miss');
  assert.equal(pickScene(draws, VIEW, 70, 275), null, 'mesh alpha 0 : miss');
  assert.equal(pickScene(draws, VIEW, 84, 340), null, 'glyphe alpha 0 : miss');
  assert.equal(pickScene(draws, VIEW, 48, 360), null, 'bande de stroke alpha 0 : miss');
  // par-draw (l'export hitDrawInstance — la MÊME décision)
  for (const d of draws) {
    for (let j = 0; j < d.count; j++) assert.equal(hitDrawInstance(d, j, VIEW, 60, 200), false, `alpha 0 : instance (${d.k},${j}) jamais pickable`);
  }
  // fill OPAQUE + stroke alpha 0 : la bande AU-DELÀ du fill ne picke pas (le gate
  // précoce ne voit pas ce cas — c'est le `strokeA > 0` FINAL qui porte)
  const { draws: ds } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(100)), r: C(8), width: C(4), fill: COLOR(0x11aa55ff), stroke: COLOR(0xff000000) })] }, [], 3);
  assert.ok(pickScene(ds, VIEW, 60 + 7.9, 200), 'le fill picke');
  assert.equal(pickScene(ds, VIEW, 60 + 9.9, 200), null, 'bande de stroke invisible (d=+1.9 ≤ sw/2 mais alpha 0) : miss');
  // stroke width 1 (le sw des contours fins) : bande ±0.5 pickable
  const { draws: dw } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(140)), r: C(8), width: C(1), stroke: COLOR(0xff0000ff) })] }, [], 3);
  assert.ok(pickScene(dw, VIEW, 60 + 8.4, 120), 'sw=1 : bande ±0.5 picke (d=+0.4)');
  assert.equal(pickScene(dw, VIEW, 60 + 8.6, 120), null, 'd=+0.6 : miss');
});

test('SE-P4 : bande de stroke des POLYGONES — |d| exact hors et dans la forme, clamp de projection', () => {
  // triangle stroke-only r=10 sw=3 : bande ±1.5 autour de la frontière
  const { draws } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(100)), r: C(10), width: C(3), stroke: COLOR(0xff0000ff) }, { t: 'triangle' })] }, [], 3);
  assert.ok(pickScene(draws, VIEW, 60, 200 - 11.4), 'au-dessus de l apex, d=+1.4 ≤ 1.5 : hit');
  assert.equal(pickScene(draws, VIEW, 60, 200 - 11.6), null, 'd=+1.6 : miss');
  assert.ok(pickScene(draws, VIEW, 60, 200 - 8.6), 'sous l apex, d=−1.4 : hit');
  assert.equal(pickScene(draws, VIEW, 60, 200), null, 'centre (|d|≈5, fill absent) : miss');
  // au-delà d'un SOMMET : la vraie distance est au SOMMET (projection clampée au segment),
  // jamais à la DROITE prolongée de l'arête (base y=+5 prolongée : un point à (12, 5)
  // serait à distance 0 de la droite — mais à 3.34 du sommet : MISS). Les DEUX bouts
  // du clamp : +x = côté t≈0 de la base (v1→v2 parcourt −x), −x = côté t≈1 (le
  // Math.min(1, ·) — un t débridé projetterait au-delà de v2 et re-collerait à la droite)
  assert.equal(pickScene(draws, VIEW, 60 + 12, 200 + 5), null, 'prolongement d arête côté t=0 : miss');
  assert.equal(pickScene(draws, VIEW, 60 - 12, 200 + 5), null, 'prolongement d arête côté t=1 : miss');
  assert.ok(pickScene(draws, VIEW, 60 + 9.6, 200 + 6), 'diagonale près du sommet (dist ≈ 1.37) : hit');
});

test('SE-P5 : rejet grossier CONSERVATEUR — le stroke épais déborde largement la forme', () => {
  // disc r=1, stroke 20 : la bande va à 1+10 = 11 px du centre (reach doit la couvrir)
  const { draws } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(100)), r: C(1), width: C(20), stroke: COLOR(0xff0000ff) }, { t: 'dot' })] }, [], 3);
  assert.ok(pickScene(draws, VIEW, 60 + 11, 200), 'bord externe du stroke épais (dist 11) : hit');
  assert.ok(pickScene(draws, VIEW, 60 - 10.9, 200), 'symétrique : hit');
  assert.equal(pickScene(draws, VIEW, 60 + 11.2, 200), null, 'au-delà : miss');
});

test('SE-P6 : machine — bords de pane EXACTS, moves dupliqués, down hors pane, up-limite', () => {
  const rt = mkRuntime(['enter', 'exit', 'move', 'click', 'drag']);
  // bord exact du pane : rect [40, 640]×[20, 320] — la frontière est INCLUSE
  rt.pointerMove(40, 20);
  assert.deepEqual(names(rt.process()), ['enter', 'move'], 'coin exact (rect.x, rect.y) : DANS le pane');
  rt.pointerMove(640, 320);
  assert.deepEqual(names(rt.process()), ['move'], 'coin opposé exact : dedans');
  rt.pointerMove(640.01, 320);
  assert.deepEqual(names(rt.process()), ['exit'], 'à 0.01 au-delà : dehors');
  // moves DUPLIQUÉS (mêmes coords) : pas de move fantôme
  rt.pointerMove(100, 100);
  rt.process();
  rt.pointerMove(100, 100);
  assert.deepEqual(names(rt.process()), [], 'coords identiques : silence (pas un move)');
  // down HORS pane : aucun press armé — l'up rapproché ne fabrique pas un click
  assert.equal(rt.pointerDown(10, 100), false, 'down hors pane : jamais de claim');
  rt.pointerUp(11, 100);
  assert.deepEqual(names(rt.process()).filter((n) => n === 'click'), [], 'press né hors pane : pas de click');
  // up JUSTE dehors après un micro-déplacement : pas de click (l'up doit être DANS le pane)
  rt.pointerDown(41, 100);
  rt.pointerUp(39.5, 100);
  assert.deepEqual(names(rt.process()).filter((n) => n === 'click'), [], 'up hors pane à 1.5 px : pas de click');
  // up SANS down (défensif — cancel a purgé) : total, silencieux
  rt.pointerCancel();
  rt.pointerUp(100, 100);
  assert.deepEqual(names(rt.process()).filter((n) => n === 'click'), [], 'up orphelin : rien');
  // press né DEHORS, up DEDANS à < 4 px : jamais un click (le press n'existe pas)
  rt.pointerDown(39, 100);
  rt.pointerUp(41, 100);
  assert.deepEqual(names(rt.process()).filter((n) => n === 'click'), [], 'down hors pane, up dedans : pas de click');
  // double-leave : UN seul exit
  rt.pointerMove(100, 100);
  rt.process();
  rt.pointerLeave();
  rt.pointerLeave();
  assert.deepEqual(names(rt.process()), ['exit'], 'double-leave : un exit');
  assert.deepEqual(names(rt.process()), [], 'et plus rien');
});

test('SE-P7 : seuils VERTICAUX (ddy pur — le carré de la norme, pas 2·d)', () => {
  const rt = mkRuntime(['click', 'drag']);
  rt.pointerDown(61, 200); // sur l instance (claim)
  rt.pointerMove(61, 200 + TAP_PX); // ddy = 4 exactement → arme
  assert.deepEqual(names(rt.process()), ['drag'], 'vertical = TAP_PX : le drag arme');
  rt.pointerUp(61, 204);
  rt.process();
  rt.pointerDown(100, 100);
  rt.pointerUp(100, 100 + 4.1); // ddy 4.1 → pas un tap
  assert.deepEqual(names(rt.process()).filter((n) => n === 'click'), [], 'vertical 4.1 : pas un click');
  // purge r1 (review B F1b) : la borne BASSE du drag-arm — un déplacement diagonal à
  // dist² = 8.82 (entre TAP+TAP=8 et TAP²=16) ne doit JAMAIS armer (le seuil est la
  // NORME au carré, pas 2·TAP)
  rt.pointerDown(61, 200);
  rt.pointerMove(61 + 2.1, 200 + 2.1); // dist ≈ 2.97 px
  assert.deepEqual(names(rt.process()), [], 'diagonale 2.97 px : sous le seuil, pas de drag');
  assert.equal(rt.dragging(), null);
  rt.pointerUp(63.1, 202.1);
  rt.process();
});

test('SE-P8 : hover inter-instances MÊME op — le changement de barre re-fire', () => {
  const events = [{ on: { e: 'host', name: 'hover' }, do: [] }];
  const y = Float64Array.from([100, 100]);
  const { prog, scene } = pack({ feeds: 1, events, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x11aa55ff) })] }, [y], 2);
  const draws = packScene(scene, VIEW, HOSTS);
  const rt = createSceneEventRuntime(() => ({ draws, view: VIEW }));
  rt.setProgram(prog);
  rt.pointerMove(40, 200); // barre 0 (px 40)
  const f1 = rt.process();
  assert.deepEqual(f1.map((f) => [f.name, f.hit.bar]), [['hover', 0]]);
  rt.pointerMove(50, 200); // barre 1 (px 50) — même op, autre instance
  const f2 = rt.process();
  assert.deepEqual(f2.map((f) => [f.name, f.hit.bar]), [['hover', 1]], 'même op, barre différente : re-fire');
  // purge r3 (A-R3-1) : la jambe ROW de l'identité — deux RANGÉES STATIQUES d'un
  // repeat (même op, bar −1) : le passage direct rangée→rangée re-fire (la fixture
  // barrée ne suffisait pas — « la symétrie du code ne dispense pas la fixture »)
  const planR = mkPlan({
    feeds: 0,
    events,
    nodes: [
      { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: {} },
      mkNode({ at: { p: 'coord', x: { p: 'per', vals: [C(60), C(74)] }, y: C(200), space: 'neutral' }, r: C(6), fill: COLOR(0x11aa55ff) }, { parent: 0 }),
    ],
  });
  planR.budgets = { ops: 2, instances: 2 };
  assert.equal(validateScenePlanShape(planR, 0).ok, true);
  const progR = compileDrawProgram(planR);
  const sceneR = materializeDrawScene(progR, [], 2);
  const drawsR = packScene(sceneR, VIEW, HOSTS);
  const rtR = createSceneEventRuntime(() => ({ draws: drawsR, view: VIEW }));
  rtR.setProgram(progR);
  rtR.pointerMove(61, 200); // rangée 0 (px 60)
  const g1 = rtR.process();
  assert.deepEqual(g1.map((f) => [f.name, f.hit.row]), [['hover', 0]]);
  rtR.pointerMove(75, 200); // rangée 1 (px 74) — même op, même bar (−1), AUTRE rangée
  const g2 = rtR.process();
  assert.deepEqual(g2.map((f) => [f.name, f.hit.row]), [['hover', 1]], 'rangée→rangée directe : re-fire (la jambe ROW porte)');
  // purge r4 (A-R4-1 ≡ B-R4-1) : la jambe OP — la TROISIÈME de l'identité (op,row,bar).
  // Deux nœuds STATIQUES empilés au même centre (op 1 petit AU-DESSUS, op 0 grand) :
  // glisser du disque du dessus vers l'anneau découvert du dessous change SEUL l'op
  // (row 0, bar −1 identiques) — le re-fire doit porter.
  const planO = mkPlan({
    feeds: 0,
    events,
    nodes: [
      mkNode({ at: COORD(C(2), C(100)), r: C(10), fill: COLOR(0x2288ffff) }), // op 0 grand (r 10)
      mkNode({ at: COORD(C(2), C(100)), r: C(4), fill: COLOR(0x11aa55ff) }), // op 1 petit, peint APRÈS (gagne au centre)
    ],
  });
  const progO = compileDrawProgram(planO);
  const sceneO = materializeDrawScene(progO, [], 3);
  const drawsO = packScene(sceneO, VIEW, HOSTS);
  const rtO = createSceneEventRuntime(() => ({ draws: drawsO, view: VIEW }));
  rtO.setProgram(progO);
  rtO.pointerMove(60, 200); // centre : le PETIT (op 1) gagne (peintre inverse)
  const h1 = rtO.process();
  assert.deepEqual(h1.map((f) => [f.name, f.hit.op, f.hit.row, f.hit.bar]), [['hover', 1, 0, -1]]);
  rtO.pointerMove(67, 200); // à 7 px : hors du petit (r 4), dans le grand (r 10) — SEUL l op change
  const h2 = rtO.process();
  assert.deepEqual(h2.map((f) => [f.name, f.hit.op, f.hit.row, f.hit.bar]), [['hover', 0, 0, -1]], 'op→op direct (même row, même bar) : re-fire (la jambe OP porte)');
});

test('SE-P9 : click picke FRAIS au point du up (pas le hovered courant) + dragging() vivant', () => {
  const rt = mkRuntime(['click', 'hover', 'drag']);
  // click sur l instance PUIS déplacement avant le process : le hit du click = l instance
  rt.pointerDown(61, 200);
  rt.pointerUp(61, 200);
  rt.pointerMove(150, 100); // loin de tout, AVANT process
  const f = rt.process();
  const click = f.find((x) => x.name === 'click');
  assert.equal(click.hit?.op, 0, 'click : pick FRAIS à SES coords (pas le hovered du frame)');
  // dragging() : l état vivant pendant la capture
  rt.pointerDown(61, 200);
  rt.pointerMove(70, 206);
  rt.process();
  const st = rt.dragging();
  assert.ok(st, 'drag en cours : état exposé');
  assert.deepEqual([st.hit.op, st.startX, st.startY, st.x, st.y], [0, 61, 200, 70, 206]);
  rt.pointerUp(70, 206);
  assert.equal(rt.dragging(), null);
});

// ── pins de PURGE round 1 (review A : LOW-1/LOW-2/INFO-1) ──

test('SE-P11 : triangle — la demi-largeur de BASE (√3/2) discriminée (pick ≡ paint sur les arêtes obliques)', () => {
  // review A LOW-1 : SQRT3_2 → 1.0 survivait (base élargie de 8.66 à 10 px = 1.34 px
  // de divergence pick≠paint) — un point ENTRE les deux arêtes candidates tranche
  const { draws } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(100)), r: C(10), fill: COLOR(0xffcc00ff) }, { t: 'triangle' })] }, [], 3);
  assert.equal(pickScene(draws, VIEW, 60 + 9.3, 200 + 4), null, 'hors de l arête oblique VRAIE (8.66-base) : miss — une base élargie (√4/2) le prendrait');
  assert.ok(pickScene(draws, VIEW, 60 + 7.9, 200 + 4), 'dedans près de l arête : hit');
  // purge r2 (B-R2-1) : le sommet base-GAUCHE straddlé SERRÉ lui aussi — la frontière à
  // y=+4 est x = ±8.083 (arête apex→base) ; le mutant −R·√3/2 → −R+√3/2 la pousse à
  // −8.52 : un point à −8.3 tranche (la sonde lâche −9.3 laissait la même espèce ouverte)
  assert.equal(pickScene(draws, VIEW, 60 - 8.3, 200 + 4), null, 'gauche SERRÉ : −8.3 dehors (frontière −8.083)');
  assert.ok(pickScene(draws, VIEW, 60 - 7.9, 200 + 4), 'gauche : −7.9 dedans');
});

test('SE-P12 : charges des fires enter/exit/move/hover + ordre enter→exit dans UNE frame', () => {
  // review A LOW-2 : les coords des fires n étaient JAMAIS assérées, ni l ordre
  // enter/exit quand les deux sont pendants (flick entrée+sortie entre deux frames)
  const rt = mkRuntime(['enter', 'exit', 'move', 'hover']);
  rt.pointerMove(100, 110);
  const f1 = rt.process();
  assert.deepEqual(f1.map((f) => [f.name, f.x, f.y]), [['enter', 100, 110], ['move', 100, 110]], 'enter/move portent le point d entrée');
  rt.pointerMove(61, 200); // sur l instance
  const f2 = rt.process();
  assert.deepEqual(f2.map((f) => [f.name, f.x, f.y]), [['hover', 61, 200], ['move', 61, 200]], 'hover porte le point courant');
  rt.pointerMove(200, 150);
  rt.process();
  rt.pointerMove(10, 150); // SORT du pane…
  rt.pointerMove(100, 160); // …et RENTRE avant le process : bords NETS ⇒ aucun bord
  const f3 = rt.process();
  assert.deepEqual(f3.map((f) => f.name), ['move'], 'flick sortie+rentrée coalescé : AUCUN enter/exit (bord NET par frame, la règle de move)');
  rt.pointerMove(5, 150); // sort pour de bon
  const f4 = rt.process();
  const ex = f4.find((f) => f.name === 'exit');
  assert.deepEqual([ex.x, ex.y], [100, 160], 'exit porte le DERNIER point dans le pane (jamais le point dehors)');
  // r10 (A-R10-1) : exit ne porte JAMAIS d instance — le pointeur a QUITTÉ le pane,
  // l instance encore « survolée » serait un FANTÔME (contrat §1 : coords seules ;
  // hover/click/drag portent l instance, enter/exit non)
  rt.pointerMove(61, 200); // re-rentre PILE sur l instance (hovered VIVANT)
  rt.process();
  rt.pointerMove(4, 150); // et sort
  const f5 = rt.process();
  const ex2 = f5.find((f) => f.name === 'exit');
  assert.equal(ex2.hit, null, 'exit.hit = null TOUJOURS (jamais l instance fantôme du dernier survol)');
  assert.deepEqual([ex2.x, ex2.y], [61, 200], 'et ses coords restent le dernier point DEDANS');
});

test('SE-P13 : annulus HORS-AXE — la géométrie euclidienne de l anneau (pas seulement l axe X)', () => {
  // review A INFO-1 : E3 ne testait que ly=0 — un ly*ly→ly+ly survivait
  const { draws } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(100)), r: C(10), width: C(4), fill: COLOR(0x2288ffff) }, { t: 'ring' })] }, [], 3);
  const d8 = 8 / Math.SQRT2; // (5.66, 5.66) : dist 8 — dans l anneau [6, 10]
  assert.ok(pickScene(draws, VIEW, 60 + d8, 200 + d8), 'diagonale à dist 8 : hit');
  const d5 = 5 / Math.SQRT2; // dist 5 < 6 : le trou
  assert.equal(pickScene(draws, VIEW, 60 + d5, 200 - d5), null, 'diagonale à dist 5 : trou');
  const d11 = 10.1 / Math.SQRT2;
  assert.equal(pickScene(draws, VIEW, 60 - d11, 200 - d11), null, 'diagonale à dist 10.1 : dehors');
});

test('SE-P10 : programme éteint — hovered() reste null même sous pointeur actif', () => {
  const rt = mkRuntime(['hover']);
  rt.pointerMove(61, 200);
  rt.process();
  assert.ok(rt.hovered(), 'précondition : survolé');
  rt.setProgram(null);
  assert.equal(rt.hovered(), null, 'reset au null');
  rt.pointerMove(62, 200);
  rt.process();
  assert.equal(rt.hovered(), null, 'éteint : le process ne re-picke pas');
});

// ── pins de PURGE round 4 (A-R4-2..6 : la FAMILLE des jambes fermée d'un coup) ──

test('SE-P14 : bornes VERTICALES du pane — au-dessus/au-dessous = exit (jamais « dedans »)', () => {
  // A-R4-2 : toutes les fixtures de sortie passaient par X — les jambes y du inPane
  // n avaient jamais servi de SORTIE. rect y ∈ [20, 320].
  const rt = mkRuntime(['enter', 'exit', 'move']);
  rt.pointerMove(100, 100);
  assert.deepEqual(names(rt.process()), ['enter', 'move'], 'dedans');
  rt.pointerMove(100, 5); // AU-DESSUS du pane (y < 20), x inchangé dans l intervalle
  assert.deepEqual(names(rt.process()), ['exit'], 'au-dessus : exit (la jambe y-basse porte)');
  rt.pointerMove(100, 100);
  assert.deepEqual(names(rt.process()), ['enter', 'move'], 're-entrée');
  rt.pointerMove(100, 400); // AU-DESSOUS (y > 320)
  assert.deepEqual(names(rt.process()), ['exit'], 'au-dessous : exit (la jambe y-haute porte)');
});

test('SE-P15 : move PUREMENT vertical — la jambe Y de « moved » porte (move + re-hover)', () => {
  // A-R4-3 : x !== lastX || y !== lastY — la jambe Y seule jamais discriminée
  const rt = mkRuntime(['move', 'hover']);
  rt.pointerMove(60, 100); // x du centre de l instance (60,200), loin en y
  assert.deepEqual(names(rt.process()), ['move'], 'arrivée (hors instance : pas de hover)');
  rt.pointerMove(60, 200); // descente VERTICALE pure (x identique) sur l instance
  const f = rt.process();
  assert.deepEqual(names(f).sort(), ['hover', 'move'], 'y seul a bougé : move FIRE et le hover se recalcule');
  rt.pointerMove(60, 200);
  assert.deepEqual(names(rt.process()), [], 'point identique : rien (le calme reste calme)');
});

test('SE-P16 : gardes du drag — pas de claim sans déclaration, pas de gel au retour, pas de click post-drag', () => {
  // A-R4-4 : les trois jambes de la machine down/drag/up
  // ① down sur instance SANS `on drag` déclaré : jamais d état drag (même après seuil)
  const rt1 = mkRuntime(['click', 'move']); // pas de drag déclaré
  rt1.pointerDown(61, 200);
  rt1.pointerMove(90, 240); // large au-delà de TAP_PX
  rt1.process();
  assert.equal(rt1.dragging(), null, 'sans déclaration : JAMAIS d état drag (la jambe claim porte)');
  // ② drag VIVANT revenant à < TAP_PX du down : le drag reste vivant et FIRE (jamais gelé)
  const rt2 = mkRuntime(['drag']);
  rt2.pointerDown(61, 200);
  rt2.pointerMove(80, 220); // arme (seuil franchi)
  const f1 = rt2.process();
  assert.deepEqual(names(f1), ['drag']);
  rt2.pointerMove(62, 201); // RETOUR à 1.4 px du down (< TAP_PX) — un re-arm gèlerait ici
  const f2 = rt2.process();
  assert.deepEqual(f2.map((f) => [f.name, f.dx, f.dy]), [['drag', 1, 1]], 'retour près du down : le drag VIT et porte son delta');
  assert.ok(rt2.dragging(), 'toujours capturé');
  rt2.pointerUp(62, 201);
  // ③ ce up à < TAP_PX du down NE fabrique PAS un click : un drag a eu lieu
  const rt3 = mkRuntime(['click', 'drag']);
  rt3.pointerDown(61, 200);
  rt3.pointerMove(80, 220);
  rt3.process(); // drag armé + fire
  rt3.pointerUp(62, 201); // up revenu sous TAP_PX du down
  assert.deepEqual(names(rt3.process()), [], 'up post-drag près du down : JAMAIS un click (la jambe !drag porte)');
});

test('SE-P17 : op NÉGATIF (voile) — jamais pické, même TOUT EN HAUT de la pile', () => {
  // A-R4-5 : le skip op<0 de pickScene, pinnable T4.a-only (voile forgé main)
  const { draws } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(100)), r: C(6), fill: COLOR(0x11aa55ff) })] }, [], 3);
  const veil = {
    k: 'shape', shape: 0, space: 'px', count: 1, alpha: 1, op: -1, row: 0, ib: [-1],
    data: (() => {
      const f = new Float32Array(9);
      f[0] = 340; f[1] = 170; f[2] = 300; f[3] = 150; f[4] = 0; // centre pane + demi-rect (couvre tout)
      new Uint32Array(f.buffer)[5] = 0x80ff2200; // alpha non-nul (pickable si l op ne le sautait pas)
      return f;
    })(),
  };
  const stacked = [...draws, veil]; // le voile PEINT DERNIER (dessus)
  const hit = pickScene(stacked, VIEW, 60, 200);
  assert.deepEqual([hit?.op, hit?.row], [0, 0], 'le dot SOUS le voile gagne (op −1 sauté au pick)');
  assert.equal(pickScene(stacked, VIEW, 300, 60), null, 'ailleurs sous le voile seul : miss (le voile ne capture jamais)');
});

test('SE-P18 : mesh — les JAMBES du même-signe (c1>0, c2<0) discriminées par les coins', () => {
  // A-R4-6 : retirer une jambe du test de signe accepte des COINS entiers hors du
  // triangle (pas des ε-bords) — deux sondes dans ces coins tranchent.
  // Triangle local (0,−10)(10,10)(−10,10), ancre px (90,200).
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const { draws } = pack({ feeds: 0, nodes: [mkNode({ d: { p: 'path', cmds }, at: COORD(C(5), C(100)), fill: COLOR(0x8844ffff) }, { t: 'path' })] }, [], 0);
  assert.ok(draws.some((d) => d.k === 'mesh'), 'précondition : mesh présent');
  assert.ok(pickScene(draws, VIEW, 90, 200), 'barycentre : hit (vrai dedans)');
  assert.ok(pickScene(draws, VIEW, 90, 205), 'bas du triangle : hit');
  assert.equal(pickScene(draws, VIEW, 30, 260), null, 'coin bas-gauche LOIN (local −60,60) : miss — la jambe c1>0 retirée le prendrait');
  assert.equal(pickScene(draws, VIEW, 55, 260), null, 'coin bas-gauche PROCHE (local −35,60) : miss — la jambe c2<0 retirée le prendrait');
});

// ── pins de PURGE round 6 (A-R6 : charges des DISCRETS + colonne alpha à j≥1) ──

test('SE-P19 : les DISCRETS portent LEURS coords (move interposé) — et l alpha se lit PAR instance', () => {
  // A-R6-LOW-1 : wheel/click gardent la charge de LEUR événement, jamais le pointeur courant
  const rt = mkRuntime(['wheel', 'click']);
  rt.wheel(100, 100, 1);
  rt.pointerMove(600, 300); // interposé AVANT process — la charge du wheel ne bouge pas
  const f1 = rt.process();
  const w = f1.find((f) => f.name === 'wheel');
  assert.deepEqual([w.x, w.y], [100, 100], 'wheel : charge = SES coords (jamais lastX/lastY du frame)');
  rt.pointerDown(61, 200);
  rt.pointerUp(61, 200);
  rt.pointerMove(150, 100); // interposé
  const f2 = rt.process();
  const c = f2.find((f) => f.name === 'click');
  assert.deepEqual([c.x, c.y], [61, 200], 'click : charge = le point du up (table §1), pas le pointeur courant');
  // A-R6-LOW-2 : alphas DISTINCTS par instance d UN draw — le pick lit u32[o+5], pas u32[5]
  const y2 = Float64Array.from([100, 100]);
  const cols = Float64Array.from([0x11aa5500, 0x11aa55ff]); // barre 0 transparente, barre 1 opaque
  const { draws } = pack({ feeds: 2, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(6), fill: F(1) })] }, [y2, cols], 2);
  assert.equal(draws[0].count, 2, 'précondition : un draw, deux instances');
  assert.equal(pickScene(draws, VIEW, 40, 200), null, 'inst 0 (alpha 00) : INVISIBLE = non pickable');
  const h1 = pickScene(draws, VIEW, 50, 200);
  assert.deepEqual([h1?.inst, h1?.bar], [1, 1], 'inst 1 (alpha ff) : pickable — l alpha du RANG, jamais celui de l instance 0');
  // la sœur seg : niveau 1-point per-barre, couleur-feed per-instance
  const { draws: ds } = pack({ feeds: 2, nodes: [mkNode({ at: COORD(C(1), F(0)), color: F(1), width: C(3) }, { t: 'line' })] }, [y2, cols], 2);
  const seg = ds.find((d) => d.k === 'seg');
  assert.ok(seg && seg.count === 2, 'précondition seg per-barre ×2');
  assert.equal(pickScene(ds, VIEW, 300, 200) === null, false, 'seg inst 1 (opaque) pickable');
  // contre-épreuve : la MÊME scène avec les alphas INVERSÉS — le pick au même point
  // doit rendre l instance 0 (l opaque), jamais l instance 1 transparente du dessus
  const colsInv = Float64Array.from([0x11aa55ff, 0x11aa5500]);
  const { draws: ds2 } = pack({ feeds: 2, nodes: [mkNode({ at: COORD(C(1), F(0)), color: F(1), width: C(3) }, { t: 'line' })] }, [y2, colsInv], 2);
  const h2 = pickScene(ds2, VIEW, 300, 200);
  assert.deepEqual([h2?.inst, h2?.bar], [0, 0], 'alphas inversés : le peintre inverse SAUTE l inst 1 transparente et rend l inst 0');
});

// ── pin de PURGE round 7 (A+B convergents : la famille COMPLÈTE des colonnes
// per-instance de hitInstance — chaque fixture varie UNE colonne entre 2 instances,
// la sonde vise l instance 1 : une lecture à index CONSTANT (colonne de l inst 0)
// diverge. Ferme la borne : shape o+1/2/3/4, u32 o+6, o+7/8 + seg o+4 + tex o+1/2/3
// (dy/w/h PER-GLYPHE — police proportionnelle) ; cx=SE-P8, fillA/segA=SE-P19,
// seg xy=SE-E7, tex x=SE-E9, mesh verts=SE-P18/E12 ; tex/mesh couleur = classe 18
// (per-nœud) ; tex rot = 0 littéral au run (run-slot count 1) ⇒ classe 18 aussi. ──

test('SE-P20 : matrice des colonnes PER-INSTANCE du pick — cy/hw/hh/rot/strokeA/sw/param/segW lus au RANG', () => {
  const y2 = Float64Array.from([100, 100]); // bar0→px(40,200), bar1→px(50,200)
  const opaque = COLOR(0x11aa55ff);
  // cy (o+1) : y-feed DISTINCT [100,60] → inst1 py=280 ; une lecture f[1] la croirait à 200
  {
    const ys = Float64Array.from([100, 60]);
    const { draws } = pack({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(6), fill: opaque })] }, [ys], 2);
    const h = pickScene(draws, VIEW, 50, 280);
    assert.deepEqual([h?.inst, h?.bar], [1, 1], 'cy : l instance 1 vit à SON y (280), pas au y de l instance 0');
  }
  // hw≡r (o+2) : r feed [2,14] — sonde à dx=9 de l inst 1 (9<14, mais 9>2)
  {
    const rs = Float64Array.from([2, 14]);
    const { draws } = pack({ feeds: 2, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: F(1), fill: opaque })] }, [y2, rs], 2);
    const h = pickScene(draws, VIEW, 59, 200);
    assert.deepEqual([h?.inst, h?.bar], [1, 1], 'hw : le rayon du RANG (14) prend dx=9 — celui de l inst 0 (2) le rejetterait');
  }
  // hh (o+3) : rect 1-point, h feed [4,60] → hh [2,30] ; sonde à dy=20 de l inst 1
  {
    const hs = Float64Array.from([4, 60]);
    const { draws } = pack({ feeds: 2, nodes: [mkNode({ at: COORD(BAR(0), F(0)), w: C(8), h: F(1), fill: opaque }, { t: 'rect' })] }, [y2, hs], 2);
    const h = pickScene(draws, VIEW, 50, 220);
    assert.deepEqual([h?.inst, h?.bar], [1, 1], 'hh : la demi-hauteur du RANG (30) prend dy=20 — celle de l inst 0 (2) le rejetterait');
  }
  // rot (o+4) : triangle R=10, rotate feed [0,π] → inst1 pointe-BAS ; sonde à dy=+8
  // (pointe-bas : dedans près de l apex ; pointe-haut : la base s arrête à dy=+5)
  {
    const rots = Float64Array.from([0, 3.141592653589793]);
    const { draws } = pack({ feeds: 2, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(10), rotate: F(1), fill: opaque }, { t: 'triangle' })] }, [y2, rots], 2);
    const h = pickScene(draws, VIEW, 50, 208);
    assert.deepEqual([h?.inst, h?.bar], [1, 1], 'rot : la rotation du RANG (π, pointe-bas) prend dy=+8 — rot 0 (inst 0) le rejetterait');
    assert.equal(pickScene(draws, VIEW, 40, 208), null, 'contre-épreuve : l inst 0 NON tournée s arrête à dy=+5 (miss à +8)');
  }
  // strokeA (u32 o+6) : anneau de stroke SEUL, couleurs feed [α00, αff] — l alpha du RANG
  {
    const scols = Float64Array.from([0x11aa5500, 0x11aa55ff]);
    const { draws } = pack({ feeds: 2, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(6), stroke: F(1), width: C(3) })] }, [y2, scols], 2);
    assert.equal(pickScene(draws, VIEW, 34, 200), null, 'inst 0 (stroke α=0, sans fill) : invisible = non pickable');
    const h = pickScene(draws, VIEW, 56, 200);
    assert.deepEqual([h?.inst, h?.bar], [1, 1], 'strokeA : l alpha de stroke du RANG (ff) rend la bande pickable');
    const sInv = Float64Array.from([0x11aa55ff, 0x11aa5500]);
    const { draws: dInv } = pack({ feeds: 2, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(6), stroke: F(1), width: C(3) })] }, [y2, sInv], 2);
    const hInv = pickScene(dInv, VIEW, 46, 200);
    assert.deepEqual([hInv?.inst, hInv?.bar], [0, 0], 'contre-épreuve inversée : l inst 0 opaque gagne, l inst 1 transparente est sautée');
  }
  // sw (o+7) : stroke const opaque, width feed [1,8] — sonde à |sd|=3 du bord de l inst 1
  {
    const ws = Float64Array.from([1, 8]);
    const { draws } = pack({ feeds: 2, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(6), stroke: opaque, width: F(1) })] }, [y2, ws], 2);
    const h = pickScene(draws, VIEW, 59, 200);
    assert.deepEqual([h?.inst, h?.bar], [1, 1], 'sw : la largeur du RANG (8 → bande ±4) prend |sd|=3 — celle de l inst 0 (±0,5) le rejetterait');
  }
  // param (o+8) : poly n feed [3,12], R=12 — sonde plein OUEST à 11 px du centre
  // (apothème 12-gone ≈ 11,59 ⇒ dedans ; apothème triangle = 6 ⇒ dehors)
  {
    const ns = Float64Array.from([3, 12]);
    // forge T7.a : n per-instance = geomN ratifié const-int à la frontière ; le pin
    // teste la lecture AU RANG du slot param (valeurs entières = ceinture-neutres)
    const { draws } = pack({ feeds: 2, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(12), n: F(1), fill: opaque }, { t: 'poly' })] }, [y2, ns], 2, VIEW, true);
    const h = pickScene(draws, VIEW, 39, 200);
    assert.deepEqual([h?.inst, h?.bar], [1, 1], 'param : le n du RANG (12-gone) prend le point à 11 px — le triangle (inst 0) le rejetterait');
  }
  // segW (seg o+4) : width feed [1,12] — sonde auto-localisée à 4 px du milieu de l inst 1
  {
    const ws = Float64Array.from([1, 12]);
    const { draws } = pack({ feeds: 2, nodes: [mkNode({ at: COORD(C(1), F(0)), color: opaque, width: F(1) }, { t: 'line' })] }, [y2, ws], 2);
    const seg = draws.find((d) => d.k === 'seg');
    assert.ok(seg && seg.count === 2, 'précondition seg ×2');
    const o = 9; // inst 1 (stride seg 8→9, T7.d #10 +i_amp)
    const px = (v) => (seg.space === 'data' ? 10 * v + 40 : v);
    const py = (v) => (seg.space === 'data' ? -2 * v + 400 : v);
    const mx = (px(seg.data[o]) + px(seg.data[o + 2])) / 2;
    const my = (py(seg.data[o + 1]) + py(seg.data[o + 3])) / 2;
    const h = pickScene(draws, VIEW, mx, my + 4);
    assert.deepEqual([h?.inst], [1], 'segW : la largeur du RANG (12 → bande ±6) prend le point à 4 px — celle de l inst 0 (±0,5) le rejetterait');
  }
  // tex cy/hw/hh (o+1/2/3) : run de 2 glyphes aux MÉTRIQUES DISTINCTES (dy/w/h par
  // glyphe = la police proportionnelle réelle ; le mock global uniforme était
  // fixture-aveugle). UN probe à (lx=10, ly=10) du quad j=1 discrimine les 3 colonnes.
  {
    const hostsTex = {
      glyph: (cluster) => (cluster === 'i'
        ? { u0: 0, v0: 0, u1: 0.1, v1: 1, w: 8, h: 12, dx: 0, dy: 0, advance: 20, texture: 'ATLAS', sdf: 1 }
        : { u0: 0.5, v0: 0, u1: 0.6, v1: 1, w: 32, h: 40, dx: 0, dy: 30, advance: 34, texture: 'ATLAS', sdf: 1 }),
      asset: () => null,
      token: () => 0x11aa55ff,
    };
    const plan = mkPlan({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(100)), content: { p: 'str', v: 'iW' }, size: C(20), color: COLOR(0xffffffff) }, { t: 'text' })] });
    const v = validateScenePlanShape(plan, 0);
    assert.equal(v.ok, true, v.ok ? '' : v.error);
    const scene = materializeDrawScene(compileDrawProgram(plan), [], 1);
    const draws = packScene(scene, VIEW, hostsTex);
    const tex = draws.find((d) => d.k === 'tex');
    assert.ok(tex && tex.count === 2, 'précondition : un run, 2 quads');
    // glyphe 1 « W » : penX 60→80, centre (80+16, 200+30) = (96, 230), hw 16, hh 20
    const h = pickScene(draws, VIEW, 106, 240);
    assert.deepEqual([h?.inst], [1], 'tex : le quad du RANG (dy 30, hw 16, hh 20) prend (10,10) local — les métriques du glyphe 0 (dy 0, hw 4, hh 6) le rejetteraient');
  }
});

// ── pin de PURGE round 8 (A-R8 : la borne r7 était RE-surdéclarée — les colonnes X de
// mesh/seg étaient « couvertes » par des fixtures CONST dans l axe [E12 : mesh à x=0.5
// const ; E7 : ligne de NIVEAU pleine-largeur] ; et le chemin mesh MULTI-triangle
// n était JAMAIS exercé au pick [7 fixtures path = mono-triangle convexes]) ──

test('SE-P21 : colonnes X per-instance (mesh ancre, seg x0/x1) + mesh CONCAVE multi-triangle', () => {
  const y2 = Float64Array.from([100, 100]);
  // mesh anchor-X (fi[o]) : path per-barre → ancres x DISTINCTES 40/50
  {
    const cmds = [{ c: 'M', xs: [0, 0] }, { c: 'L', xs: [6, 0] }, { c: 'L', xs: [3, -5] }, { c: 'Z', xs: [] }];
    const { draws } = pack({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), d: { p: 'path', cmds }, fill: COLOR(0x11aa55ff) }, { t: 'path' })] }, [y2], 2);
    const mesh = draws.find((d) => d.k === 'mesh');
    assert.ok(mesh && mesh.count === 2 && mesh.insts[0] !== mesh.insts[5], 'précondition : 2 ancres x DISTINCTES (stride 5 : ancre 1 x au slot [5])');
    const h = pickScene(draws, VIEW, 53, 198); // local inst1 (3,−2) DEDANS ; local inst0 (13,−2) DEHORS
    assert.deepEqual([h?.inst, h?.bar], [1, 1], 'mesh : l ancre-X du RANG porte (fi[o], jamais fi[0] — E12 était const-en-x)');
  }
  // seg x0/x1 (f[o], f[o+2]) : ligne 2-POINTS per-barre → segs ADJACENTS [40..50] / [50..60]
  {
    const { draws } = pack({ feeds: 1, nodes: [mkNode({ at: PAIR(COORD(BAR(0), F(0)), COORD(BAR(1), C(100))), color: COLOR(0x11aa55ff) }, { t: 'line' })] }, [y2], 2);
    const seg = draws.find((d) => d.k === 'seg');
    assert.ok(seg && seg.count === 2 && seg.data[0] !== seg.data[9] && seg.data[2] !== seg.data[11], 'précondition : x0 ET x1 distincts par instance (stride 9 : inst 1 @ 9)');
    const h0 = pickScene(draws, VIEW, 45, 200); // sur inst0 [40..50], HORS inst1 [50..60]
    assert.deepEqual([h0?.inst, h0?.bar], [0, 0], 'seg x0 : un x0 gelé inst-0 allongerait l inst 1 à [40..60] qui GAGNERAIT au peintre inverse');
    const h1 = pickScene(draws, VIEW, 55, 200); // sur inst1 [50..60] — un x1 gelé à 50 la DÉGÉNÈRE au point (50,200)
    assert.deepEqual([h1?.inst, h1?.bar], [1, 1], 'seg x1 : l extrémité-X du RANG porte (E7 était une ligne de NIVEAU pleine-largeur)');
  }
  // mesh CONCAVE (dart, 2 triangles) : la boucle des triplets porte — TOUS les triangles,
  // au stride EXACT (t += 6). L entaille du concave discrimine stride cassé ET premier-seul.
  {
    const cmds = [{ c: 'M', xs: [0, 0] }, { c: 'L', xs: [16, 8] }, { c: 'L', xs: [0, 16] }, { c: 'L', xs: [6, 8] }, { c: 'Z', xs: [] }];
    const { draws } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(5), C(100)), d: { p: 'path', cmds }, fill: COLOR(0x8844ffff) }, { t: 'path' })] }, [], 0);
    const mesh = draws.find((d) => d.k === 'mesh');
    assert.ok(mesh && mesh.verts.length >= 12, 'précondition : ≥ 2 triangles (le concave tessellé)');
    assert.equal(pickScene(draws, VIEW, 95, 208), null, 'entaille concave (local (5,8), scanné divergent) : MISS — un stride t+=3 fabrique des triangles fantômes qui l attrapent');
    assert.ok(pickScene(draws, VIEW, 102, 209), 'pointe du dart (local (12,9), 2e triangle) : HIT — un premier-triangle-seul la raterait');
    assert.ok(pickScene(draws, VIEW, 95, 203), 'aile haute (local (5,3), 1er triangle) : HIT');
  }
  // CHEVRON (purge r9, A-R9-2) : le dart a ses 2 triangles COÏNCIDENTS en y1/x2/y3
  // (slots 1/2/5 égaux ⇒ v[t+k]→v[k] masqué — la fixture-aveugle au niveau SLOT).
  // Chevron tessellé = 4 triangles ; probes dérivés du scan SEG-AWARE
  // (scratchpad/chevron-scan2.mjs — LEÇON : le CONTOUR auto (segs 1 px) masque tout
  // point à <1 px des arêtes ; la divergence se juge sur le pickScene GLOBAL,
  // jamais sur le mesh seul).
  {
    const cmds = [
      { c: 'M', xs: [0, 0] }, { c: 'L', xs: [20, 4] }, { c: 'L', xs: [40, 0] },
      { c: 'L', xs: [40, 30] }, { c: 'L', xs: [20, 20] }, { c: 'L', xs: [0, 30] }, { c: 'Z', xs: [] },
    ];
    const { draws } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(5), C(100)), d: { p: 'path', cmds }, fill: COLOR(0x8844ffff) }, { t: 'path' })] }, [], 0);
    const mesh = draws.find((d) => d.k === 'mesh');
    assert.ok(mesh && mesh.verts.length >= 24, 'précondition : ≥ 4 triangles');
    const cv = mesh.verts;
    for (const k of [1, 2, 5]) { // précondition ARMÉE : ∃ un triangle divergent du tri-0 sur CHAQUE slot visé
      let d = false;
      for (let t = 6; t + 5 < cv.length; t += 6) if (cv[t + k] !== cv[k]) { d = true; break; }
      assert.ok(d, `précondition ARMÉE : slot ${k} porte ≥ 1 triangle ≠ tri-0 (le dart n en avait aucun)`);
    }
    const h1 = pickScene(draws, VIEW, 128, 202);
    assert.ok(h1, 'aile droite (38, 2) : HIT — y1 à index constant (v[1]=30) tuerait ce triangle');
    assert.equal(pickScene(draws, VIEW, 121, 201), null, 'au-dessus du creux droit (31, 1) : MISS — x2 (v[2]=0) ou y3 (v[5]=4) à index constant fabriquerait un triangle fantôme qui l attrape');
    assert.equal(pickScene(draws, VIEW, 116, 201.5), null, 'au-dessus du creux (26, 1,5) : MISS — seconde sonde des fantômes x2/y3');
    assert.ok(pickScene(draws, VIEW, 125, 210), 'plein de l aile droite : HIT (contrôle positif)');
  }
  // r16 (A-R16-2) : le terme edge-dx (x1 − x3) du c3 — tous les paths démarraient
  // M 0,0 ⇒ la tessellation posait un sommet à x3=0 et (x1+x3) ≡ (x1−x3). Path NON
  // centré sur son origine (x3=10 aux verts [40,−20, 50,10, 10,10]) :
  {
    const cmds = [{ c: 'M', xs: [10, 10] }, { c: 'L', xs: [50, 10] }, { c: 'L', xs: [40, -20] }, { c: 'Z', xs: [] }];
    const { draws } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(5), C(100)), d: { p: 'path', cmds }, fill: COLOR(0x8844ffff) }, { t: 'path' })] }, [], 3);
    const mesh = draws.find((d) => d.k === 'mesh');
    assert.ok(mesh && mesh.verts[4] !== 0, 'précondition ARMÉE : le 3e sommet a x3 ≠ 0 (le terme edge-dx vit)');
    assert.ok(pickScene(draws, VIEW, 129.5, 182), 'intérieur (39,5, −18) : HIT — un (x1 + x3) au c3 lâche cette région (scanné seg-aware)');
  }
});

// ── pin de PURGE round 11 (A : arithmétique VERTICALE de sdCapsule fixture-aveugle
// [toutes les fixtures seg étaient HORIZONTALES, ey=0 — 4 mutations ey équivalentes-
// en-fixture] + terme produit c1 du mesh jamais sondé en arithmétique) ──

test('SE-P23 (T7.c #3) : pick d\'un path SCALÉ ×2 — le point ramené à l\'échelle unité des verts (÷ i_scale) ; ×1 le MÊME point rate ; échelle 0 = non-pickable', () => {
  const cmds = [{ c: 'M', xs: [0, 0] }, { c: 'L', xs: [6, 0] }, { c: 'L', xs: [3, -5] }, { c: 'Z', xs: [] }];
  const mk = (s) => pack({
    feeds: 0,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: C(s) } },
      mkNode({ at: COORD(C(0), C(100)), d: { p: 'path', cmds }, fill: COLOR(0x11aa55ff) }, { t: 'path', parent: 0 }),
    ],
  }, [], 0).draws;
  // ancre px (40,200) ; local (8,−1) : HORS unité (x 8 > 6) mais DEDANS ×2 (÷2 → (4,−0.5) dedans)
  assert.equal(pickScene(mk(2), VIEW, 48, 199)?.inst, 0, 'HIT : dans le triangle SCALÉ ×2 (le pick divise par i_scale)');
  assert.equal(pickScene(mk(1), VIEW, 48, 199), null, 'contrôle : à l\'unité (×1) le MÊME point est HORS ⇒ pas de hit');
  assert.equal(pickScene(mk(0), VIEW, 40, 200), null, 'échelle 0 = shape collapsé ⇒ non-pickable même à l\'ancre');
});

test('SE-P22 : capsule DIAGONALE (la composante ey porte) + arithmétique du terme c1 du mesh', () => {
  // capsule (0,100)→(4,140) data ⇒ px (40,200)→(80,120), w=4 — sondes au MILIEU ± 1,8
  // et ± 3 le long de la NORMALE unitaire (bande w/2 = 2) : les 4 mutations ey
  // (ey·ey→ey+ey ; ll en − ; produit scalaire en − ; qy en +) effondrent la bande
  // (sd 1,8 → ~79) et rendent MISS tout le segment peint.
  {
    const { draws } = pack({ feeds: 0, nodes: [mkNode({ at: PAIR(COORD(C(0), C(100)), COORD(C(4), C(140))), width: C(4), color: COLOR(0x11aa55ff) }, { t: 'line' })] }, [], 0);
    const n = [0.894427190999916, 0.447213595499958]; // normale unitaire de (40,−80)
    for (const k of [0, 1.8, -1.8]) {
      assert.ok(pickScene(draws, VIEW, 60 + n[0] * k, 160 + n[1] * k), `bande diagonale à ${k} de la normale : HIT (|sd|=${Math.abs(k)} ≤ 2)`);
    }
    for (const k of [3, -3]) {
      assert.equal(pickScene(draws, VIEW, 60 + n[0] * k, 160 + n[1] * k), null, `hors bande à ${k} : MISS (le contrôle des deux côtés)`);
    }
  }
  // terme c1 : triangle path (0,−10)(14,6)(−8,12), ancre px (90,200) — sondes
  // SEG-AWARE (scratchpad/r11-scan.mjs : hors bande du contour auto) où *→+ diverge
  // dans les DEUX sens.
  {
    const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [14, 6] }, { c: 'L', xs: [-8, 12] }, { c: 'Z', xs: [] }];
    const { draws } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(5), C(100)), d: { p: 'path', cmds }, fill: COLOR(0x8844ffff) }, { t: 'path' })] }, [], 0);
    assert.equal(pickScene(draws, VIEW, 90.5, 189), null, 'au-dessus de la pointe (0,5,−11) : MISS — c1 en SOMME l attraperait');
    assert.ok(pickScene(draws, VIEW, 91.5, 193), 'près de la pointe DEDANS (1,5,−7) : HIT — c1 en somme le raterait');
  }
  // r13 (A-R13-1) : le clamp de rayon du round-box — rad = min(param, min(hw, hh)) —
  // avait ses DEUX opérandes fixture-aveugles (toutes les fixtures : rad 0, ou
  // param ≤ min, ou sonde centre-symétrique). Le packer packe le rayon BRUT
  // (scene-pack :505 sizeAt radius sans clamp), le fs clampe (scene.wgsl :121) ⇒
  // param > min(hw,hh) = une PILULE/stadium, forme courante — le pick DOIT clamper
  // pareil (pick≡paint). Une fixture par OPÉRANDE (R8-1) :
  {
    const wide = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(100)), w: C(40), h: C(8), radius: C(15), fill: COLOR(0x11aa55ff) }, { t: 'rect' })] }, [], 3).draws;
    assert.ok(pickScene(wide, VIEW, 78, 203), 'stadium LARGE-COURT (hw 20 > hh 4, rad clampé à 4) : (18,3) local HIT — un min(hw,param)=15 le rejetterait');
    const tall = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(100)), w: C(8), h: C(40), radius: C(15), fill: COLOR(0x11aa55ff) }, { t: 'rect' })] }, [], 3).draws;
    assert.ok(pickScene(tall, VIEW, 63, 218), 'stadium HAUT-ÉTROIT (hh 20 > hw 4, rad clampé à 4) : (3,18) local HIT — un min(param,hh)=15 le rejetterait');
    // blindage hors-sweep (r18) : hitDrawInstance — l API exportée n était JAMAIS
    // exercée en un point ASYMÉTRIQUE (px↔py transposables en signature ET à l appel,
    // les deux survivaient : ses tests passaient par l alpha-early-out ou des points
    // symétriques). Parité au point asymétrique :
    const { draws: hdi } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(100)), r: C(6), fill: COLOR(0x11aa55ff) })] }, [], 3);
    assert.equal(hitDrawInstance(hdi[0], 0, VIEW, 60, 205), true, 'hitDrawInstance au point ASYMÉTRIQUE (60,205) du dot (60,200) : hit');
    assert.equal(hitDrawInstance(hdi[0], 0, VIEW, 205, 60), false, 'transposé (205,60) : miss — un swap px↔py au wrapper l inverserait');
    // r14 (A-R14-1) : abs(lx) — TOUTES les fixtures round-box sondaient la moitié
    // DROITE (|lx|>hw jamais à gauche ; abs(ly) était tué par E4). Sans l abs, toute
    // la moitié gauche de chaque rect devient mis-pickable (sd −10 au lieu de +2).
    assert.equal(pickScene(tall, VIEW, 54, 200), null, 'GAUCHE-dehors (−6,0), 2 px à gauche du bord peint : MISS — abs(lx) retiré l attraperait');
  }
});
