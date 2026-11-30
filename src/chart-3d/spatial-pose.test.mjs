// src/chart-3d/spatial-pose.test.mjs — P5 S4 pose-math gates (DESIGN-p5-spatial §6/§13):
// depthMap clamp property (±1e9/NaN/−0 — §22 row) · zRofWorld ≡ the documented camera
// identity · « remonter » closed-form endpoints (τ=0 exact pose, τ=1 exactly 0) · floor
// Schmitt (single transition each way, crossed-pair throws) · hit-test front-to-back on
// settled poses (viewport/billboard/in-plane + misses) · anchor toggle round-trip < 1e-6 px
// · zNorm ⇄ zR total round-trip.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  depthMap, zRofWorld, surfaceZR, projectedMinorAxis, makeSchmitt, hitSpatial,
  viewportAnchorToChart, chartAnchorToViewport, zRofNorm, normOfZR, worldZforZR,
  LIFT_FULL_PX, FLOOR_ENTER, FLOOR_EXIT,
  makeLodLadder, lodInput, dofBias, farAtten, FAR_ATTEN_MIN,
  POINT_ENTER, POINT_EXIT, CULL_ENTER, CULL_EXIT,
} from './spatial-pose.ts';
import { makeCamera, unproject, zLimOf } from './camera.ts';

const F = { cw: 1024, ch: 768, padX: 12, padR: 60, padT: 8, chartH: 700, betaDeg: 0, yawDeg: 0 };
const FT = { ...F, betaDeg: 30, yawDeg: 15 };
const Z = zLimOf(F);

const SQ = (paneId, over = {}) => ({
  paneId, anchorMode: 'viewport', anchorX: 300, anchorY: 250, halfW: 80, halfH: 60,
  depth: 0, zR: 0, billboard: false, flat: false, mipBias: 0, opacity: 1, radiusPx: 6, bandPx: 2,
  accent: [0.2, 0.8, 0.6, 1], ...over,
});

describe('spatial-pose — depthMap (§6 owner ruling 3: INTO the scene only)', () => {
  test('clamp property over the degenerate domain (±1e9/NaN/±Inf/−0) — always ∈ [−zLim, 0], total', () => {
    for (const px of [-1e9, -1, -0, 0, 1, 50, LIFT_FULL_PX, 1e9, NaN, Infinity, -Infinity]) {
      const z = depthMap(px, Z);
      assert.ok(Number.isFinite(z), `finite at dragPx=${px}`);
      assert.ok(z <= 0 && z >= -Z, `∈ [−zLim, 0] at dragPx=${px} (got ${z})`);
    }
    assert.strictEqual(depthMap(NaN, Z), 0, 'NaN drag ⇒ 0 (total, the S1 stance)');
    assert.strictEqual(depthMap(100, 0), 0, 'degenerate zLim ⇒ 0');
    assert.strictEqual(depthMap(100, NaN), 0);
  });

  test('the law: linear to −zLim at LIFT_FULL_PX, then clamped; negative drag never lifts OUT', () => {
    assert.strictEqual(LIFT_FULL_PX, 300, 'the §7.2 reach LITERAL (anti-tautology, seal p9 — constant and law must not drift together)');
    assert.ok(Math.abs(depthMap(150, Z) - (-Z / 2)) < 1e-12, '150 px = half the 300 px reach (literal px, literal fraction)');
    assert.strictEqual(depthMap(0, Z), -0);
    assert.strictEqual(depthMap(LIFT_FULL_PX / 2, Z), -Z / 2);
    assert.strictEqual(depthMap(LIFT_FULL_PX, Z), -Z);
    assert.strictEqual(depthMap(LIFT_FULL_PX * 4, Z), -Z, 'clamped at full depth');
    assert.strictEqual(depthMap(-500, Z), -0, 'a backward drag never goes in FRONT of the glass');
  });
});

describe('spatial-pose — zRofWorld ≡ the documented camera identity (zero new trig)', () => {
  test('property: zR = d·(1−project(x,y,zW).w) EXACTLY, over a β/yaw × zW grid', () => {
    for (const f of [F, FT, { ...F, betaDeg: -45, yawDeg: 60 }]) {
      const cam = makeCamera(f);
      for (const zW of [-200, -50, 0, 50, 200]) {
        for (const [x, y] of [[100, 100], [500, 400], [900, 700]]) {
          const expected = cam.d * (1 - cam.project(x, y, zW).w);
          assert.strictEqual(zRofWorld(f, x, y, zW), expected, `at β${f.betaDeg}/yaw${f.yawDeg} zW${zW} (${x},${y})`);
        }
      }
    }
    assert.strictEqual(zRofWorld(F, NaN, 0, 0), 0, 'non-finite ⇒ 0 (sortable key kept)');
  });

  test('β=0: zR ≡ zW (the flat plane is the identity depth)', () => {
    for (const zW of [-300, -1, 0, 1, 300]) {
      assert.ok(Math.abs(zRofWorld(F, 400, 300, zW) - zW) < 1e-9, `zW ${zW}`);
    }
  });
});

describe('spatial-pose — « remonter » closed form (§6: exact endpoints)', () => {
  test('τ=0 is the EXACT parked pose; τ≥1 is EXACTLY 0; the ride is monotone toward 0', () => {
    const zR0 = -0.7 * Z;
    assert.strictEqual(surfaceZR(zR0, 0), zR0);
    assert.strictEqual(surfaceZR(zR0, 1), 0);
    assert.strictEqual(surfaceZR(zR0, 1.5), 0);
    let prev = zR0;
    for (let t = 0.1; t < 1; t += 0.1) {
      const z = surfaceZR(zR0, t);
      assert.ok(z >= prev && z <= 0, `monotone at τ=${t.toFixed(1)}`);
      prev = z;
    }
    // a FRONT-of-glass pose (zR0 > 0 — the wheel scrub reaches it) descends by POSITIVE values
    const zP = 0.6 * Z;
    let prevP = zP;
    for (let t = 0.1; t <= 1.001; t += 0.1) {
      const z = surfaceZR(zP, Math.min(t, 1));
      assert.ok(z <= prevP && z >= 0, `signed monotone at τ=${t.toFixed(1)} (positive ride, no undershoot)`);
      prevP = z;
    }
  });
});

describe('spatial-pose — floor Schmitt (§22: single transition each way, no flutter)', () => {
  test('an oscillating minor axis crossing 0.5/0.6 produces EXACTLY one enter and one exit', () => {
    const s = makeSchmitt(FLOOR_ENTER, FLOOR_EXIT);
    const seq = [0.9, 0.62, 0.55, 0.52, 0.49, 0.55, 0.58, 0.59, 0.61, 0.55, 0.63, 0.9];
    const states = seq.map((v) => s.below(v));
    assert.deepStrictEqual(states, [false, false, false, false, true, true, true, true, false, false, false, false],
      'below fires at <0.5 only, releases at >0.6 only — the 0.5..0.6 band never flutters');
  });

  test('a crossed pair THROWS (a backwards Schmitt would flutter by construction)', () => {
    assert.throws(() => makeSchmitt(0.6, 0.5), /must be </);
    assert.throws(() => makeSchmitt(0.5, 0.5), /must be </);
  });
});

describe('spatial-pose — projected minor axis (§6 floor signal)', () => {
  test('viewport-anchored: FIXED screen size (the §7.1 construction) — camera-independent', () => {
    const q = SQ('v', { halfW: 80, halfH: 60, zR: -0.8 * Z, depth: -0.8 * Z });
    assert.strictEqual(projectedMinorAxis(F, q), 120);
    assert.strictEqual(projectedMinorAxis(FT, q), 120, 'tilt does not touch a viewport quad');
  });

  test('chart billboard: shrinks with 1/w (recedes ⇒ smaller); in-plane compresses by the tilt cosines', () => {
    const back = SQ('b', { anchorMode: 'chart', billboard: true, anchorX: 500, anchorY: 350, depth: -0.5 * Z, zR: -0.5 * Z });
    const front = { ...back, depth: 0.5 * Z, zR: 0.5 * Z };
    const mBack = projectedMinorAxis(F, back);
    const mFront = projectedMinorAxis(F, front);
    assert.ok(mBack < 120 && mFront > 120, `perspective: behind ${mBack.toFixed(1)} < 120 < front ${mFront.toFixed(1)}`);
    const plane = SQ('p', { anchorMode: 'chart', billboard: false, anchorX: 500, anchorY: 350, depth: 0, zR: 0 });
    const flatM = projectedMinorAxis(F, plane);
    const tiltM = projectedMinorAxis({ ...F, betaDeg: 60 }, plane);
    assert.ok(tiltM < flatM, `the tilt compresses the minor axis (${tiltM.toFixed(1)} < ${flatM.toFixed(1)})`);
  });
});

describe('spatial-pose — hit-test (§5.6 rule 1: settled poses, front-to-back)', () => {
  test('the FRONT quad wins an overlap; misses fall through; empty/NaN are total', () => {
    const back = SQ('back', { anchorX: 300, anchorY: 250, zR: -100, depth: -100 });
    const front = SQ('front', { anchorX: 320, anchorY: 260, zR: 50, depth: 50 });
    assert.strictEqual(hitSpatial(F, [back, front], 310, 255), 'front', 'descending zR wins');
    assert.strictEqual(hitSpatial(F, [front, back], 310, 255), 'front', 'input order irrelevant');
    assert.strictEqual(hitSpatial(F, [back, front], 230, 200), 'back', 'outside front, inside back');
    assert.strictEqual(hitSpatial(F, [back, front], 900, 700), null, 'miss');
    assert.strictEqual(hitSpatial(F, [], 10, 10), null);
    assert.strictEqual(hitSpatial(F, [back], NaN, 10), null, 'non-finite pointer ⇒ null (total)');
  });

  test('chart billboard hits at its PROJECTED anchor; in-plane hits inside its projected corners under tilt', () => {
    const bb = SQ('bb', { anchorMode: 'chart', billboard: true, anchorX: 500, anchorY: 350, depth: -0.5 * Z, zR: -0.5 * Z, halfW: 60, halfH: 40 });
    const cam = makeCamera(FT);
    const p = cam.project(500, 350, -0.5 * Z);
    assert.strictEqual(hitSpatial(FT, [bb], p.px, p.py), 'bb', 'projected centre hits');
    // the boundary is halfW/w (the RENDERED size — 1/w shader law), NOT the raw halfW:
    // behind the glass (w > 1) the visible card is SMALLER. Probe BETWEEN the two models
    // (visible edge 60/w < probe < raw 60): the raw model hits there, the correct one
    // misses — the discriminating band, not a both-models-miss dead probe.
    assert.ok(p.w > 1.05, `behind the glass shrinks (w = ${p.w.toFixed(3)} > 1)`);
    const edge = 60 / p.w;
    assert.strictEqual(hitSpatial(FT, [bb], p.px + (edge + 60) / 2, p.py), null,
      `between the visible edge (${edge.toFixed(1)}) and the raw halfW (60) ⇒ MISS (the hit region matches what is DRAWN)`);
    assert.strictEqual(hitSpatial(FT, [bb], p.px + edge - 2, p.py), 'bb', 'just inside the visible edge ⇒ hit');
    const front = SQ('front-of-glass', { anchorMode: 'chart', billboard: true, anchorX: 500, anchorY: 350, depth: 0.5 * Z, zR: 0.5 * Z, halfW: 60, halfH: 40 });
    const pf = cam.project(500, 350, 0.5 * Z);
    assert.ok(pf.w < 0.95, `front of the glass grows (w = ${pf.w.toFixed(3)} < 1)`);
    assert.strictEqual(hitSpatial(FT, [front], pf.px + 60 / pf.w - 2, pf.py), 'front-of-glass',
      'the card RENDERS BIGGER than its raw halves — a raw-half model would dead-zone the visible rim (« I can see it but not click it »)');
    const ip = SQ('ip', { anchorMode: 'chart', billboard: false, anchorX: 500, anchorY: 350, depth: 40, zR: 38, halfW: 100, halfH: 70 });
    const centre = cam.project(500, 350, 40);
    assert.strictEqual(hitSpatial(FT, [ip], centre.px, centre.py), 'ip', 'inside the projected quad');
    const far = cam.project(500 + 300, 350, 40);
    assert.strictEqual(hitSpatial(FT, [ip], far.px, far.py), null, 'outside the projected quad misses');
  });
});

describe('spatial-pose — anchor toggle (§6: event-time conversions, round-trip < 1e-6 px)', () => {
  test('viewport → chart → viewport round-trips the SCREEN anchor at the pose depth (β/yaw sweep)', () => {
    // a synthetic affine: world x = 40 + bar·8 ; world y = 700 − price·2 (invertible)
    const dataFromWorld = (x, y) => ({ bar: (x - 40) / 8, price: (700 - y) / 2 });
    const worldFromData = (bar, price) => ({ x: 40 + bar * 8, y: 700 - price * 2 });
    for (const f of [F, FT, { ...F, betaDeg: -60, yawDeg: 45 }]) {
      const zR = -0.4 * zLimOf(f);
      const anchor = { x: 420, y: 310 };
      const d = viewportAnchorToChart(f, anchor, zR, dataFromWorld);
      assert.ok(d !== null);
      const w = worldFromData(d.bar, d.price);
      // world z of the unprojected point: recover via unproject (the same plane)
      const wpt = unproject(f, anchor.x, anchor.y, zR);
      assert.ok(Math.abs(wpt.x - w.x) < 1e-9 && Math.abs(wpt.y - w.y) < 1e-9, 'the affine inverted exactly');
      // back: project the world point at ITS world z — recover zW by inverting the rotation
      // via the identity: chartAnchorToViewport at the SAME world point must land the anchor.
      // The world z of a constant-zR plane point is not zR under rotation, so round-trip
      // through zW = the value that projects to (anchor, zR): find it from the camera —
      // at event time the session stores (bar, price) + zNorm and re-derives; here we prove
      // the SCREEN fixed point: project(unproject(px,py,zR) at the world plane that yielded
      // it) returns (px,py) — the camera's own round-trip, delegated:
      const back = chartAnchorToViewport(f, { x: wpt.x, y: wpt.y }, zR);   // SAME currency both ways (seal p3)
      assert.ok(back !== null);
      assert.ok(Math.abs(back.x - anchor.x) < 1e-6 && Math.abs(back.y - anchor.y) < 1e-6, `round-trip < 1e-6 px at β${f.betaDeg}/yaw${f.yawDeg} (got ${Math.abs(back.x - anchor.x)}, ${Math.abs(back.y - anchor.y)})`);
      assert.ok(Math.abs(back.zR - zR) < 1e-6, 'the depth survives the round-trip');
    }
  });

  test('degenerate inputs are total: null affine result / non-finite anchor ⇒ null', () => {
    assert.strictEqual(viewportAnchorToChart(F, { x: NaN, y: 10 }, 0, () => ({ bar: 1, price: 1 })), null);
    assert.strictEqual(viewportAnchorToChart(F, { x: 10, y: 10 }, 0, () => null), null);
    assert.strictEqual(viewportAnchorToChart(F, { x: 10, y: 10 }, 0, () => ({ bar: NaN, price: 1 })), null);
    assert.strictEqual(chartAnchorToViewport(F, { x: NaN, y: 0 }, 0), null);
  });
});

describe('spatial-pose — zNorm ⇄ zR (§14 storage rule, total)', () => {
  test('round-trip exact on the domain; clamped outside; total on garbage', () => {
    for (const n of [-1, -0.5, -0, 0, 0.25, 1]) {
      assert.ok(Math.abs(normOfZR(F, zRofNorm(F, n)) - n) < 1e-12, `zNorm ${n}`);
    }
    assert.strictEqual(zRofNorm(F, 5), zLimOf(F), 'clamped high');
    assert.strictEqual(zRofNorm(F, -5), -zLimOf(F), 'clamped low');
    assert.strictEqual(zRofNorm(F, NaN), 0);
    assert.strictEqual(normOfZR(F, NaN), 0);
    assert.strictEqual(normOfZR(F, 10 * zLimOf(F)), 1, 'clamped');
  });
});

describe('spatial-pose — S5 LOD ladder (§8: chained Schmitt, per-boundary hysteresis)', () => {
  test('descending sweep crosses full→proxy→point→culled at the EXACT graved enters; ascending exits at the exits', () => {
    assert.strictEqual(FLOOR_ENTER, 0.5); assert.strictEqual(FLOOR_EXIT, 0.6);
    assert.strictEqual(POINT_ENTER, 0.15); assert.strictEqual(POINT_EXIT, 0.2);
    assert.strictEqual(CULL_ENTER, 0.05); assert.strictEqual(CULL_EXIT, 0.065);
    const l = makeLodLadder();
    assert.strictEqual(l.current(), 'full');
    assert.strictEqual(l.rung(0.51, false), 'full', 'above the enter — stays');
    assert.strictEqual(l.rung(0.49, false), 'proxy', 'crosses 0.5');
    assert.strictEqual(l.rung(0.55, false), 'proxy', 'inside the 0.5..0.6 band — HOLDS (hysteresis)');
    assert.strictEqual(l.rung(0.61, false), 'full', 'exits at 0.6');
    assert.strictEqual(l.rung(0.14, false), 'point', 'crosses 0.15 (through proxy in ONE call)');
    assert.strictEqual(l.rung(0.18, false), 'point', 'inside 0.15..0.2 — holds');
    assert.strictEqual(l.rung(0.04, false), 'culled', 'crosses 0.05');
    assert.strictEqual(l.rung(0.06, false), 'culled', 'inside 0.05..0.065 — holds');
    assert.strictEqual(l.rung(0.07, false), 'point', 'exits at 0.065');
  });

  test('a BIG jump lands the right rung in ONE call, both directions (the chained Schmitt)', () => {
    const l = makeLodLadder();
    assert.strictEqual(l.rung(0.01, false), 'culled', '0.9→0.01 in one call: full→culled direct');
    assert.strictEqual(l.rung(0.9, false), 'full', '0.01→0.9 in one call: culled→full direct');
  });

  test('frustum-out forces culled at ANY ratio; re-entry climbs from the ratio; non-finite ratio ⇒ culled (total)', () => {
    const l = makeLodLadder();
    assert.strictEqual(l.rung(0.9, true), 'culled', 'out at ratio 0.9 still culls (§8 OR clause)');
    // seal p15: frustum-out ANCHORS the hysteresis at the culled index — a re-entry INSIDE
    // the cull band [0.05, 0.065] must HOLD culled (an index left at point would resume+draw)
    assert.strictEqual(l.rung(0.06, false), 'culled', 're-entry inside the cull band holds culled (the i=3 anchor is load-bearing)');
    assert.strictEqual(l.rung(0.9, false), 'full', 're-entry climbs straight home');
    assert.strictEqual(l.rung(NaN, false), 'culled', 'garbage ratio ⇒ fewest draws (safe side)');
    assert.strictEqual(l.rung(0.3, false), 'proxy', 'recovers to the ratio rung');
    assert.strictEqual(makeLodLadder().rung(Infinity, false), 'culled', 'ANY non-finite ratio (±Inf incl.) takes the safe side — fewest draws');
  });

  test('no flutter: an oscillation INSIDE each band never transitions', () => {
    const l = makeLodLadder();
    l.rung(0.49, false);                               // → proxy
    for (const r of [0.52, 0.58, 0.51, 0.59, 0.55]) assert.strictEqual(l.rung(r, false), 'proxy');
    l.rung(0.14, false);                               // → point
    for (const r of [0.16, 0.19, 0.155, 0.198]) assert.strictEqual(l.rung(r, false), 'point');
  });
});

describe('spatial-pose — S5 lodInput (billboard law ratio = 1/w; frustum AABB)', () => {
  test('ratio ≡ 1/w exactly (w = 1 − zR/d, the camera identity); w returned for the fixed-size pre-scale', () => {
    const cam = makeCamera(F);
    for (const zR of [-0.9 * Z, -0.4 * Z, 0, 0.4 * Z]) {
      const r = lodInput(F, { x: 500, y: 350 }, zR, 200, 140);
      assert.ok(r !== null);
      const w = 1 - zR / cam.d;
      assert.ok(Math.abs(r.ratio - 1 / w) < 1e-12, `ratio at zR=${zR}`);
      assert.ok(Math.abs(r.w - w) < 1e-12, 'w exact');
      assert.strictEqual(r.frustumOut, false, 'centre anchor is in');
    }
    const behind = lodInput(F, { x: 500, y: 350 }, -0.99 * Z, 200, 140);
    const front = lodInput(F, { x: 500, y: 350 }, 0.5 * Z, 200, 140);
    assert.ok(behind.ratio < 1 && front.ratio > 1, 'recedes ⇒ smaller, approaches ⇒ bigger');
    // the billboard floor: at zLim = 0.6·d the ratio NEVER reaches the proxy enter (0.5) —
    // the deep rungs are driven by the IN-PLANE face under tilt (and frustum-out).
    assert.ok(behind.ratio > FLOOR_ENTER, `billboard floors at ${behind.ratio.toFixed(3)} > 0.5 by the depth law`);
  });

  test('IN-PLANE face under tilt DRIVES the deep rungs (cos β compression through the sealed projectedMinorAxis)', () => {
    const at = (beta) => lodInput({ ...F, betaDeg: beta }, { x: 500, y: 350 }, 0, 200, 140, false).ratio;
    assert.ok(Math.abs(at(0) - 1) < 1e-9, 'flat in-plane at zR=0 ⇒ ratio 1');
    const r75 = at(75), r85 = at(85), r88 = at(88);
    assert.ok(r75 < FLOOR_ENTER && r75 > POINT_ENTER, `β=75 lands the PROXY band (${r75.toFixed(3)})`);
    assert.ok(r85 < POINT_ENTER && r85 > CULL_ENTER, `β=85 lands the POINT band (${r85.toFixed(3)})`);
    assert.ok(r88 < CULL_ENTER, `β=88 lands CULLED (${r88.toFixed(3)})`);
    const l = makeLodLadder();
    assert.strictEqual(l.rung(r75, false), 'proxy');
    assert.strictEqual(l.rung(r85, false), 'point');
    assert.strictEqual(l.rung(r88, false), 'culled');
    assert.strictEqual(l.rung(at(0), false), 'full', 'tilting back climbs home in one call');
  });

  test('frustumOut flips EXACTLY when the full-rung AABB leaves the canvas — partially visible is NOT out', () => {
    const partly = lodInput(F, { x: -20, y: 350 }, 0, 200, 140);   // centre off-left but half=100 overlaps
    assert.strictEqual(partly.frustumOut, false, 'partially visible stays drawn');
    const gone = lodInput(F, { x: -200, y: 350 }, 0, 200, 140);    // −200+100 < 0
    assert.strictEqual(gone.frustumOut, true, 'fully off-left culls');
    const below = lodInput(F, { x: 500, y: F.ch + 200 }, 0, 200, 140);
    assert.strictEqual(below.frustumOut, true, 'fully below culls');
    // seal p13: ALL FOUR edges crossed (right/top had no kill-check — a clause mutant survived)
    assert.strictEqual(lodInput(F, { x: F.cw + 200, y: 350 }, 0, 200, 140).frustumOut, true, 'fully off-right culls');
    assert.strictEqual(lodInput(F, { x: 500, y: -200 }, 0, 200, 140).frustumOut, true, 'fully off-top culls');
    assert.strictEqual(lodInput(F, { x: F.cw - 20, y: 350 }, 0, 200, 140).frustumOut, false, 'partly-right stays drawn');
    assert.strictEqual(lodInput(F, { x: 500, y: 20 }, 0, 200, 140).frustumOut, false, 'partly-top stays drawn');
    assert.strictEqual(lodInput(F, { x: NaN, y: 10 }, 0, 200, 140), null, 'degenerate anchor ⇒ null (caller keeps rung)');
    // seal p15: the AABB half-extents are the RENDERED ones (÷w) — at depth the card is
    // SMALLER. World x chosen so the PROJECTED anchor sits 90 px off-right at w=1.3
    // (perspective pulls world points toward the centre: wx = cx + (cw+90−cx)·w):
    const zR5 = zRofNorm(F, -0.5);
    const wxDeep = F.cw / 2 + (F.cw + 90 - F.cw / 2) * 1.3;
    const deepEdge = lodInput(F, { x: wxDeep, y: 350 }, zR5, 200, 140, true);
    assert.strictEqual(deepEdge.frustumOut, true,
      'projected anchor 90 px off-right at depth: rendered half 100/1.3 = 76.9 < 90 ⇒ OUT (a raw-half AABB would keep its live feed forever)');
    assert.strictEqual(lodInput(F, { x: F.cw + 90, y: 350 }, 0, 200, 140, true).frustumOut, false,
      'anchor 90 px off-right AT the glass (w=1, half 100 > 90) ⇒ partially visible, stays');
  });
});

describe('spatial-pose — S5 depth whisper (§8 laws; Calme zeroes at the caller)', () => {
  test('dofBias: 0 at/in front of the glass → 1 at −zLim, clamped beyond; total on garbage', () => {
    assert.strictEqual(dofBias(0, Z), 0);
    assert.strictEqual(dofBias(0.5 * Z, Z), 0, 'FRONT of glass is never blurred');
    assert.ok(Math.abs(dofBias(-0.5 * Z, Z) - 0.5) < 1e-12);
    assert.strictEqual(dofBias(-Z, Z), 1);
    assert.strictEqual(dofBias(-5 * Z, Z), 1, 'clamped');
    assert.strictEqual(dofBias(NaN, Z), 0); assert.strictEqual(dofBias(-1, 0), 0);
  });

  test('farAtten: 1 at/in front → FAR_ATTEN_MIN at −zLim; a whisper (≥ 0.85), never a fade', () => {
    assert.strictEqual(farAtten(0, Z), 1);
    assert.strictEqual(farAtten(0.3 * Z, Z), 1);
    assert.ok(Math.abs(farAtten(-Z, Z) - FAR_ATTEN_MIN) < 1e-12);
    assert.ok(Math.abs(farAtten(-0.5 * Z, Z) - (1 - 0.075)) < 1e-12, 'linear midpoint');
    assert.strictEqual(farAtten(-9 * Z, Z), FAR_ATTEN_MIN, 'clamped');
    assert.strictEqual(FAR_ATTEN_MIN, 0.85, 'the graved whisper floor');
    assert.strictEqual(farAtten(NaN, Z), 1);
  });
});

describe('spatial-pose — S5 worldZforZR (the shared affine inversion, now a named export)', () => {
  test('round-trip: zRofWorld(f, x, y, worldZforZR(f, x, y, zR)) ≡ zR at any tilt; degenerate ⇒ null', () => {
    for (const f of [F, FT, { ...F, betaDeg: -60, yawDeg: 40 }]) {
      for (const zR of [-100, -1, 0, 1, 100]) {
        const zW = worldZforZR(f, 400, 300, zR);
        assert.ok(zW !== null);
        assert.ok(Math.abs(zRofWorld(f, 400, 300, zW) - zR) < 1e-9, `β${f.betaDeg} zR${zR}`);
      }
    }
    assert.strictEqual(worldZforZR(F, 400, 300, NaN), null, 'non-finite zR total');
  });
});
