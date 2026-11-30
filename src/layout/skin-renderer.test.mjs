// src/layout/skin-renderer.test.mjs — P-LM palier-3 L1 gate for the skin CPU half. Write-time
// matrix: ringRestNormals (tangent-parity sweep vs the SEALED soft-body rest positions, exact
// edges, radial arcs, degenerate radii) · packRingDeltas (pure-normal displacement exactness,
// κ = 0 at rest, κ peaks under a bump, translation metamorphic) · shadowParams law ·
// planFrame (full-plan golden, ordering invariants incl. shell-after-max placement, rimOff on
// merged panes, margins ≥ every extent, box dst/src/scale arithmetic, skip rules ×2, deltas
// arity throw, merge×2b throw, ring-length throw, css→device single conversion, determinism)
// · WGSL⇄packer field-order pin (the ONE struct source parsed from skin.wgsl.ts).
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  RING_N, PANE_F32, SHELL_F32, BOX_F32, PANE_OFF, DEFAULT_SKIN_COLORS, DEFAULT_LENS_PX,
  GRID_CSS_PX, CR_OVERSHOOT, SHADOW_FADE_IN_Z,
  CORNER_2D_THRESHOLD, CORNER_2D_RAMP, CORNER_2D_SPAN, CORNER_SAMPLES, CORNER_TAIL_SAMPLES, CORNER_ARC_SAMPLES, CORNER_WINDOW_F32, CORNER_2D_MIN_RADIUS_PX,
  FOLD_RAMP_START, FOLD_RAMP_END, FOLD_SAMPLES_MAX, FOLD_MIN_IH_PX, PANE_RING_F32,
  CORNER_SEAM_BLEND_PX,
  ringRestNormals, ringPerimeter, packRingDeltas, shadowParams, planFrame, neckRect, CompFrameError, maskGrade2b,
} from './skin-renderer.ts';
import { ringRestPositions, cornerArcIndices, createSoftBody } from './soft-body.ts';
import { GRAB_PIN_SPAN } from './skin-session.ts';
import { SKIN_STRUCTS_SRC, SKIN_WGSL, SKIN_GLASS2B_WGSL, SKIN_SHELL_WGSL, SKIN_BOXES_WGSL } from '../chart-3d/webgpu/shaders/skin.wgsl.ts';

/** SEAM_BLEND_PX extracted from the ONE WGSL source (pin: a silent rename/retune breaks here). */
const SEAM_BLEND_PX_WGSL = (() => {
  const m = SKIN_WGSL.match(/const SEAM_BLEND_PX: f32 = ([\d.]+);/);
  return m ? Number(m[1]) : NaN;
})();

const N = RING_N;
const arr = () => new Float64Array(N);

function restOf(rect, radius) {
  const restX = arr(), restY = arr();
  ringRestPositions(rect, radius, N, restX, restY);
  return { restX, restY };
}
function normalsOf(rect, radius) {
  const nx = arr(), ny = arr();
  ringRestNormals(rect, radius, N, nx, ny);
  return { nx, ny };
}
const perimOf = (rect, radius) => {
  const r = Math.max(0, Math.min(radius, rect.w / 2, rect.h / 2));
  return 2 * (rect.w - 2 * r) + 2 * (rect.h - 2 * r) + 2 * Math.PI * r;
};

// ── ringPerimeter (the L4 conductor's ds source — ONE formula, oracle-checked) ────────────────

describe('ringPerimeter', () => {
  test('equals the independent oracle across the radius matrix (incl. the clamp regimes)', () => {
    const cases = [
      { rect: { x: 0, y: 0, w: 200, h: 120 }, r: 10 },     // normal
      { rect: { x: 5, y: 9, w: 300, h: 200 }, r: 0 },      // sharp box: 2(w+h)
      { rect: { x: 0, y: 0, w: 200, h: 120 }, r: 500 },    // clamp → stadium/circle regime
      { rect: { x: 0, y: 0, w: 80, h: 80 }, r: 40 },       // exact circle: 2πr
      { rect: { x: 0, y: 0, w: 0, h: 0 }, r: 10 },         // degenerate: 0
    ];
    for (const { rect, r } of cases) {
      assert.ok(Math.abs(ringPerimeter(rect, r) - perimOf(rect, r)) < 1e-9, `rect ${rect.w}×${rect.h} r=${r}`);
    }
    assert.ok(Math.abs(ringPerimeter({ x: 0, y: 0, w: 200, h: 120 }, 10) - (2 * 180 + 2 * 100 + 2 * Math.PI * 10)) < 1e-9,
      'the literal value pin (200×120 r10)');
  });
});

// ── ringRestNormals ────────────────────────────────────────────────────────────────────────────

describe('ringRestNormals', () => {
  test('tangent parity: n̂ ⟂ FINE numeric tangent of the SEALED rest walk (C¹ contour ⇒ tight bound), outward, unit', () => {
    const cases = [
      { rect: { x: 100, y: 50, w: 300, h: 200 }, r: 16 },
      { rect: { x: 0, y: 0, w: 200, h: 200 }, r: 40 },
      { rect: { x: -50, y: 20, w: 640, h: 120 }, r: 8 },
      { rect: { x: 5, y: 5, w: 90, h: 90 }, r: 45 },      // full circle (w/2 = r)
      { rect: { x: 0, y: 0, w: 30, h: 300 }, r: 15 },     // degenerate edgeW = 0 (pane ≤ 2r)
    ];
    const FINE = 64;                                       // 2048-sample walk; the rounded rect is
    const nFine = N * FINE;                                // tangent-CONTINUOUS, so a fine central
    for (const { rect, r } of cases) {                     // difference is smooth EVERYWHERE
      const fineX = new Float64Array(nFine), fineY = new Float64Array(nFine);
      ringRestPositions(rect, r, nFine, fineX, fineY);
      const { restX, restY } = restOf(rect, r);
      const { nx, ny } = normalsOf(rect, r);
      const cx = rect.x + rect.w / 2;
      const cy = rect.y + rect.h / 2;
      for (let i = 0; i < N; i++) {
        const len = Math.hypot(nx[i], ny[i]);
        assert.ok(Math.abs(len - 1) < 1e-12, `unit at ${i} (${JSON.stringify({ rect, r })})`);
        const ox = restX[i] - cx, oy = restY[i] - cy;
        assert.ok(nx[i] * ox + ny[i] * oy > 0, `outward at ${i}`);
        const k = i * FINE;
        const tx = fineX[(k + 1) % nFine] - fineX[(k + nFine - 1) % nFine];
        const ty = fineY[(k + 1) % nFine] - fineY[(k + nFine - 1) % nFine];
        const tl = Math.hypot(tx, ty);
        if (tl > 1e-9) {
          const dot = Math.abs((nx[i] * tx + ny[i] * ty) / tl);
          // bound: a corner-join sample's fine chord still turns by ≤ ds_fine/(2r) rad
          // (r=8, 2048 samples ⇒ 0.046 half-wedge ⇒ |cos| ≈ 0.023 measured). 0.05 is tight —
          // an off-by-one-segment normal scores ≥ 0.3, a swapped axis ≈ 1.
          assert.ok(dot < 0.05, `⟂ fine tangent at ${i}: |cos| ${dot} (${JSON.stringify({ rect, r })})`);
        }
      }
    }
  });

  test('edges are axis-exact; arc samples are radial from their corner centre', () => {
    const rect = { x: 0, y: 0, w: 400, h: 240 };
    const r = 20;
    const { restX, restY } = restOf(rect, r);
    const { nx, ny } = normalsOf(rect, r);
    for (let i = 0; i < N; i++) {
      const onTop = Math.abs(restY[i] - rect.y) < 1e-9 && restX[i] > rect.x + r - 1e-9 && restX[i] < rect.x + rect.w - r + 1e-9;
      if (onTop) { assert.equal(nx[i], 0); assert.equal(ny[i], -1); }
      const onRight = Math.abs(restX[i] - (rect.x + rect.w)) < 1e-9 && restY[i] > rect.y + r - 1e-9 && restY[i] < rect.y + rect.h - r + 1e-9;
      if (onRight) { assert.equal(nx[i], 1); assert.equal(ny[i], 0); }
      // NE arc: radial from centre (x+w−r, y+r)
      const inNE = restX[i] > rect.x + rect.w - r - 1e-9 && restY[i] < rect.y + r + 1e-9;
      if (inNE && !onTop && !onRight) {
        const vx = restX[i] - (rect.x + rect.w - r);
        const vy = restY[i] - (rect.y + r);
        const vl = Math.hypot(vx, vy);
        assert.ok(Math.abs(nx[i] - vx / vl) < 1e-9 && Math.abs(ny[i] - vy / vl) < 1e-9, `NE radial at ${i}`);
      }
    }
  });
});

// ── packRingDeltas ─────────────────────────────────────────────────────────────────────────────

describe('packRingDeltas', () => {
  const RECT = { x: 100, y: 50, w: 300, h: 200 };
  const R = 16;

  test('pure normal displacement: p = rest + a·n̂ ⇒ δ = a exactly; κ = 0 at rest', () => {
    const { restX, restY } = restOf(RECT, R);
    const { nx, ny } = normalsOf(RECT, R);
    const perim = perimOf(RECT, R);
    const px = arr(), py = arr();
    const out = new Float32Array(2 * N);

    packRingDeltas(restX, restY, restX, restY, nx, ny, perim, out);
    for (let i = 0; i < N; i++) {
      assert.equal(out[2 * i], 0, `δ=0 at rest, i=${i}`);
      assert.equal(out[2 * i + 1], 0, `κ=0 at rest, i=${i}`);
    }

    for (let i = 0; i < N; i++) { px[i] = restX[i] + 7.5 * nx[i]; py[i] = restY[i] + 7.5 * ny[i]; }
    packRingDeltas(px, py, restX, restY, nx, ny, perim, out);
    for (let i = 0; i < N; i++) {
      assert.ok(Math.abs(out[2 * i] - 7.5) < 1e-6, `δ=7.5 uniform, i=${i} got ${out[2 * i]}`);
      assert.ok(Math.abs(out[2 * i + 1]) < 1e-6, `uniform push has zero deviation-Laplacian, i=${i}`);
    }
  });

  test('κ peaks at a localized bump and vanishes far from it; tangential slide gives δ ≈ 0', () => {
    const { restX, restY } = restOf(RECT, R);
    const { nx, ny } = normalsOf(RECT, R);
    const perim = perimOf(RECT, R);
    const px = arr(), py = arr();
    const out = new Float32Array(2 * N);

    const B = 4;                                    // bump vertex
    for (let i = 0; i < N; i++) {
      const bump = 12 * Math.exp(-((i - B) * (i - B)) / 2);
      px[i] = restX[i] + bump * nx[i];
      py[i] = restY[i] + bump * ny[i];
    }
    packRingDeltas(px, py, restX, restY, nx, ny, perim, out);
    const kPeak = Math.abs(out[2 * B + 1]);
    const kFar = Math.abs(out[2 * ((B + N / 2) % N) + 1]);
    assert.ok(kPeak > 0.01, `κ peak ${kPeak} > 0.01 (ds = ${perim / N})`);
    assert.ok(kPeak > 20 * Math.max(kFar, 1e-12), `κ localized: peak ${kPeak} vs far ${kFar}`);
    // EXACT scale lock: κ[B] = (2δ_B − δ_{B−1} − δ_{B+1})/ds with the gaussian δ's — kills a
    // dropped /ds (×86 here), a /ds² (÷86), and a wrong-neighbour Laplacian alike
    const ds = perim / N;
    const dAt = (i) => 12 * Math.exp(-((i - B) * (i - B)) / 2);
    const kExpected = (2 * dAt(B) - dAt(B - 1) - dAt(B + 1)) / ds;
    assert.ok(Math.abs(kPeak - kExpected) < 1e-4, `κ peak exact: ${kPeak} vs ${kExpected}`);

    // tangential slide (⟂ n̂): δ stays ~0 — the packer projects on the normal only
    for (let i = 0; i < N; i++) { px[i] = restX[i] + 3 * -ny[i]; py[i] = restY[i] + 3 * nx[i]; }
    packRingDeltas(px, py, restX, restY, nx, ny, perim, out);
    for (let i = 0; i < N; i++) assert.ok(Math.abs(out[2 * i]) < 1e-9, `tangential δ≈0 at ${i}`);
  });
});

// ── shadowParams ───────────────────────────────────────────────────────────────────────────────

describe('shadowParams', () => {
  test('z=0/absent → all-zero (shader early-out); monotone growth; clamped at 1', () => {
    assert.deepEqual(shadowParams(0), { offX: 0, offY: 0, sigma: 0, alpha: 0 });
    assert.deepEqual(shadowParams(-3), { offX: 0, offY: 0, sigma: 0, alpha: 0 });
    const zs = [0.1, 0.3, 0.5, 0.8, 1];
    let prev = shadowParams(0.05);
    for (const z of zs) {
      const s = shadowParams(z);
      assert.ok(s.offY > prev.offY && s.sigma > prev.sigma && s.alpha >= prev.alpha, `monotone at z=${z}`);
      prev = s;
    }
    assert.deepEqual(shadowParams(5), shadowParams(1));
  });

  test('alpha ramps in C⁰ at lift-off — no 36-LSB pop on the first frame [kill: fade-in-dropped]', () => {
    // without the fade the alpha JUMPS 0 → 0.35·0.4 = 0.14 the instant z leaves 0
    assert.ok(shadowParams(1e-4).alpha < 1e-3, `lift-off alpha ${shadowParams(1e-4).alpha}`);
    assert.ok(shadowParams(0.001).alpha < 0.005);
    // …and the ramp is spent by SHADOW_FADE_IN_Z (the law's own value from there on)
    const atFade = shadowParams(SHADOW_FADE_IN_Z);
    assert.ok(Math.abs(atFade.alpha - 0.35 * (0.4 + 0.6 * SHADOW_FADE_IN_Z)) < 1e-12);
    assert.ok(atFade.alpha > 0.15);
    // strictly increasing across the ramp (a step would read as a pop)
    let prev = 0;
    for (let z = 0.001; z <= SHADOW_FADE_IN_Z; z += 0.005) {
      const a = shadowParams(z).alpha;
      assert.ok(a > prev, `monotone through the ramp at z=${z}`);
      prev = a;
    }
  });
});

// ── planFrame ──────────────────────────────────────────────────────────────────────────────────

const flatRing = () => new Float32Array(2 * N);
const paneIn = (over = {}) => ({
  paneId: 'p1',
  rect: { x: 20, y: 10, w: 300, h: 200 },
  radius: 16, band: 16, ring: flatRing(), mode: 'band',
  ...over,
});
const frameIn = (over = {}) => ({
  cw: 1280, ch: 720, dpr: 2, lookup: 'catmull',
  panes: [paneIn()], merges: [],
  ...over,
});
const BOXES = [
  { id: 'b0', rectDev: { x: 10, y: 10, w: 100, h: 40 }, anchorDev: { x: 60, y: 30 } },
  { id: 'b1', rectDev: { x: 10, y: 80, w: 200, h: 60 }, anchorDev: { x: 110, y: 110 } },
];
const texEntry = (over = {}) => ({ texW: 600, texH: 400, scale: 1, wDev: 600, hDev: 400, boxes: BOXES, ...over });
const noTex = () => null;

// ── the FINITENESS GATE matrix (review L1-F1) — every non-finite ingress refuses loud ─────────
// Without the gate: NaN δ zeroes maxAbsDelta → finite margin → the quad draws → NaN field →
// premultiplied NaN composited over the live DOM (the S1 phi() class); Inf δ → NDC ±∞; NaN
// cw → canvasDev NaN viewport. executeFrame only catches CompFrameError → anything else is a
// MUTE garbage render bypassing comp/warn.
describe('planFrame — non-finite ingress refuses loud (CompFrameError, never a garbage plan)', () => {
  const nanRing = (lane, v) => { const r = flatRing(); r[lane] = v; return r; };
  const CASES = [
    ['NaN ring δ', { panes: [paneIn({ ring: nanRing(2 * 5, NaN) })] }],
    ['Inf ring δ', { panes: [paneIn({ ring: nanRing(2 * 5, Infinity) })] }],
    ['NaN ring κ', { panes: [paneIn({ ring: nanRing(2 * 5 + 1, NaN) })] }],
    ['NaN rect.x', { panes: [paneIn({ rect: { x: NaN, y: 10, w: 300, h: 200 } })] }],
    ['Inf rect.y', { panes: [paneIn({ rect: { x: 20, y: Infinity, w: 300, h: 200 } })] }],
    ['NaN radius', { panes: [paneIn({ radius: NaN })] }],
    ['NaN shadowZ', { panes: [paneIn({ shadowZ: NaN })] }],
    ['NaN lens', { panes: [paneIn({ lens: NaN })] }],
    ['NaN frame cw', { cw: NaN }],
    ['Inf frame ch', { ch: Infinity }],
    ['Inf dpr', { dpr: Infinity }],
  ];
  for (const [name, over] of CASES) {
    test(`${name} → CompFrameError`, () => {
      assert.throws(() => planFrame(frameIn(over), noTex), CompFrameError, name);
    });
  }
  test('NaN boxDeltas → CompFrameError (the box-instance gate)', () => {
    const frame = frameIn({ panes: [paneIn({ mode: 'filled', tex: 2, boxDeltas: new Float32Array([NaN, 0, 0, 0]) })] });
    assert.throws(() => planFrame(frame, (id) => (id === 2 ? texEntry() : null)), CompFrameError);
  });
  test('positive control: the same shapes with FINITE values plan cleanly', () => {
    const frame = frameIn({ panes: [paneIn({ shadowZ: 0.5, lens: 10, mode: 'filled', tex: 2, boxDeltas: new Float32Array([1, 2, 3, 4]) })] });
    const plan = planFrame(frame, (id) => (id === 2 ? texEntry() : null));
    assert.ok(plan.draws.length >= 2, 'skin + boxes drawn');
  });
});

describe('planFrame', () => {
  test('single band pane golden: device conversion ONCE, ring δ×dpr / κ verbatim, margin = band/2 + CR·maxδ + AA', () => {
    const ring = flatRing();
    ring[2 * 5] = 9;                                 // δ css
    ring[2 * 5 + 1] = 0.07;                          // κ
    const plan = planFrame(frameIn({ panes: [paneIn({ ring })] }), noTex);
    assert.deepEqual(plan.canvasDev, { w: 2560, h: 1440 });
    assert.equal(plan.lookup, 'catmull');
    const f = plan.panesF32;
    assert.equal(f[PANE_OFF.center], (20 + 150) * 2);
    assert.equal(f[PANE_OFF.center + 1], (10 + 100) * 2);
    assert.equal(f[PANE_OFF.halfSize], 300);
    assert.equal(f[PANE_OFF.halfSize + 1], 200);
    assert.equal(f[PANE_OFF.radius], 32);
    assert.equal(f[PANE_OFF.band], 32);
    assert.ok(Math.abs(f[PANE_OFF.perim] - (2 * (600 - 64) + 2 * (400 - 64) + 2 * Math.PI * 32)) < 1e-3);
    assert.equal(f[PANE_OFF.ringBase], 0);
    assert.equal(f[PANE_OFF.flags], 0);              // band mode
    assert.equal(f[PANE_OFF.flags + 1], 0);          // rim on
    assert.equal(f[PANE_OFF.flags + 2], DEFAULT_LENS_PX * 2);
    assert.equal(f[PANE_OFF.flags + 3], 32 / 2 + CR_OVERSHOOT * 18 + 2);   // band/2 + CR·maxδdev(9×2) + AA
    assert.equal(f[PANE_OFF.shadow + 3], 0);         // no shadow
    assert.equal(plan.ringsF32[2 * 5], 18);          // δ device
    assert.equal(Math.fround(plan.ringsF32[2 * 5 + 1]), Math.fround(0.07));   // κ verbatim
    // all THREE colour blocks pinned at their offsets (a swapped/mis-offset write drifts silently)
    for (let c = 0; c < 4; c++) {
      assert.equal(plan.panesF32[PANE_OFF.rimColor + c], Math.fround(DEFAULT_SKIN_COLORS.rim[c]), `rim[${c}]`);
      assert.equal(plan.panesF32[PANE_OFF.matColor + c], Math.fround(DEFAULT_SKIN_COLORS.mat[c]), `mat[${c}]`);
      assert.equal(plan.panesF32[PANE_OFF.matLine + c], Math.fround(DEFAULT_SKIN_COLORS.matLine[c]), `matLine[${c}]`);
    }
    assert.deepEqual(plan.draws, [{ kind: 'skin', pane: 0 }]);
    assert.deepEqual(plan.boxesSkipped, []);
  });

  test('out-of-[0,1] colour REFUSED: the rim premultiply invariant depends on it [kill: no-colour-guard]', () => {
    // the rim colour flows through shadeRim's mix() unclamped — an rgb > 1 there emits rgb > a
    for (const bad of [
      { rim: [1.2, 0, 0, 1] }, { mat: [0, -0.1, 0, 1] }, { matLine: [0, 0, 0, 2] }, { rim: [0, 0, 0, -0.01] },
    ]) {
      assert.throws(() => planFrame(frameIn({ panes: [paneIn({ colors: bad })] }), noTex),
        (e) => e instanceof CompFrameError && /out-of-\[0,1\] colour/.test(e.message), JSON.stringify(bad));
    }
    // the exact endpoints 0 and 1 are legal (the product gold [1,0.84,0,0.8] must pass)
    assert.doesNotThrow(() => planFrame(frameIn({ panes: [paneIn({ colors: { rim: [1, 0.84, 0, 0.8], mat: [0, 0, 0, 0] } })] }), noTex));
  });

  test('CR_OVERSHOOT is the TRUE sup of the Catmull-Rom kernel — and the margin carries it only under catmull [kill: cr-factor-dropped]', () => {
    // sup over f of Σ|w_i(f)| — the amplification a ring of samples bounded by M can reach
    const wOf = (f) => {
      const f2 = f * f, f3 = f2 * f;
      return [
        0.5 * (-f + 2 * f2 - f3),
        0.5 * (2 - 5 * f2 + 3 * f3),
        0.5 * (f + 4 * f2 - 3 * f3),
        0.5 * (-f2 + f3),
      ];
    };
    let sup = 0, supAt = 0;
    for (let i = 0; i <= 20000; i++) {
      const f = i / 20000;
      const s = wOf(f).reduce((a, x) => a + Math.abs(x), 0);
      if (s > sup) { sup = s; supAt = f; }
    }
    assert.ok(Math.abs(sup - CR_OVERSHOOT) < 1e-6, `sup Σ|w| = ${sup} at f=${supAt}`);
    assert.ok(Math.abs(supAt - 0.5) < 1e-3);
    // …and it is ATTAINED by the shader's own lookup on the adversarial ±1 ring
    const [p0, p1, p2, p3] = [-1, 1, 1, -1];
    const f = 0.5, f2 = 0.25, f3 = 0.125;
    const val = 0.5 * (2 * p1 + (p2 - p0) * f
      + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f2
      + (3 * (p1 - p2) + p3 - p0) * f3);
    assert.ok(Math.abs(val - CR_OVERSHOOT) < 1e-12, `CR at the adversarial midpoint = ${val}`);

    // the margin: catmull carries the factor, linear (a convex combination) does not
    const ring = flatRing();
    ring[2 * 5] = 20;                                // 20 css → 40 device δ
    const marginOf = (lookup) => planFrame(frameIn({ lookup, panes: [paneIn({ ring })] }), noTex).panesF32[PANE_OFF.flags + 3];
    assert.equal(marginOf('linear'), 16 + 40 + 2);
    assert.equal(marginOf('catmull'), 16 + CR_OVERSHOOT * 40 + 2);
    assert.ok(marginOf('catmull') > marginOf('linear'), 'a CR rim needs a wider quad than a linear one');
  });

  test('invGrid: the graticule keeps ONE css period on every display [kill: device-px-literal]', () => {
    for (const dpr of [1, 1.25, 1.5, 2, 3]) {
      const plan = planFrame(frameIn({ dpr }), noTex);
      assert.ok(Math.abs(plan.invGrid - 1 / (GRID_CSS_PX * dpr)) < 1e-12, `dpr ${dpr}`);
      const periodCss = 1 / plan.invGrid / dpr;      // the shader samples device px → css period
      assert.ok(Math.abs(periodCss - GRID_CSS_PX) < 1e-9, `dpr ${dpr} → ${periodCss} css px`);
    }
  });

  test('shadow extent rides the margin; shadow block packed ×dpr with alpha verbatim', () => {
    const plan = planFrame(frameIn({ panes: [paneIn({ shadowZ: 1 })] }), noTex);
    const f = plan.panesF32;
    const s = shadowParams(1);
    assert.equal(f[PANE_OFF.shadow + 1], s.offY * 2);
    assert.equal(f[PANE_OFF.shadow + 2], s.sigma * 2);
    assert.equal(Math.fround(f[PANE_OFF.shadow + 3]), Math.fround(s.alpha));
    assert.equal(f[PANE_OFF.flags + 3], 16 + 0 + 2 + (s.offY * 2 + 3 * s.sigma * 2));
  });

  test('merge: rimOff on BOTH panes, shell packed ×dpr, shell drawn right after max(a,b) — not at the end', () => {
    const panes = [paneIn({ paneId: 'a' }), paneIn({ paneId: 'b', rect: { x: 340, y: 10, w: 300, h: 200 } }), paneIn({ paneId: 'c', rect: { x: 20, y: 230, w: 300, h: 200 } })];
    const plan = planFrame(frameIn({ panes, merges: [{ a: 0, b: 1, k: 20 }] }), noTex);
    assert.equal(plan.panesF32[0 * PANE_F32 + PANE_OFF.flags + 1], 1);
    assert.equal(plan.panesF32[1 * PANE_F32 + PANE_OFF.flags + 1], 1);
    assert.equal(plan.panesF32[2 * PANE_F32 + PANE_OFF.flags + 1], 0);
    // ringBase is a VEC2 index = i·RING_N (rb/2). Pin it for panes ≥ 1 — pane 0's 0 masks the
    // whole `rb`-vs-`rb/2` / `i` mutation class (a wrong base reads rings[] out of range → the
    // robustness clamp draws pane i UNDEFORMED, silent on every multi-pane frame).
    assert.equal(plan.panesF32[0 * PANE_F32 + PANE_OFF.ringBase], 0);
    assert.equal(plan.panesF32[1 * PANE_F32 + PANE_OFF.ringBase], RING_N);
    assert.equal(plan.panesF32[2 * PANE_F32 + PANE_OFF.ringBase], 2 * RING_N);
    assert.deepEqual(plan.draws, [
      { kind: 'skin', pane: 0 },
      { kind: 'skin', pane: 1 },
      { kind: 'shell', shell: 0 },                   // right after pane 1 (max), BEFORE pane 2
      { kind: 'skin', pane: 2 },
    ]);
    assert.deepEqual([...plan.shellsF32], [0, 1, 40, 0]);
  });

  test('boxes happy path: dst = pane device origin + rectDev + snapped delta; src = rectDev·scale; scale rides', () => {
    const deltas = new Float32Array([4, -2, 0, 6]);
    const panes = [paneIn({ mode: 'filled', tex: 7, boxDeltas: deltas })];
    const plan = planFrame(frameIn({ panes }), (id) => (id === 7 ? texEntry({ scale: 0.5 }) : null));
    assert.equal(plan.boxes.length, 1);
    const bx = plan.boxes[0];
    assert.equal(bx.texId, 7);
    assert.equal(bx.count, 2);
    const i0 = bx.instF32;
    assert.equal(i0[0], 40 + 10 + 4);                // originX(20·2) + rectDev.x + dx
    assert.equal(i0[1], 20 + 10 - 2);
    assert.equal(i0[2], 100);
    assert.equal(i0[3], 40);
    assert.equal(i0[4], 5);                          // src = rectDev.x·scale
    assert.equal(i0[5], 5);
    assert.equal(i0[6], 0.5);                        // scale in scalePad.x
    assert.deepEqual(plan.draws, [{ kind: 'skin', pane: 0 }, { kind: 'boxes', boxes: 0 }]);
  });

  test('FRACTIONAL device coords: box dstOrigin snaps NEAREST-integer; dims match via round; canvasDev rounds (H3 byte-exact)', () => {
    // Every other fixture uses dpr 2 × integer css (round = identity) — this is the ONE case
    // where round ≠ trunc ≠ raw: dpr 1.5, x 21 → 31.5 → 32 (nearest, NOT 31), h 267 → 400.5 →
    // 401 (a trunc-based dims check would SKIP the pane), cw 1281 → 1921.5 → 1922.
    const panes = [paneIn({ mode: 'filled', tex: 7, rect: { x: 21, y: 13, w: 400, h: 267 } })];
    const plan = planFrame(frameIn({ cw: 1281, dpr: 1.5, panes }), () => texEntry({ texW: 600, texH: 401, wDev: 600, hDev: 401 }));
    assert.equal(plan.canvasDev.w, 1922, 'canvas device width rounds nearest (1921.5 → 1922, not trunc 1921)');
    assert.equal(plan.boxes.length, 1, 'fractional-height pane matched its capture through round (a trunc check skips it)');
    const i0 = plan.boxes[0].instF32;
    assert.ok(Number.isInteger(i0[0]) && Number.isInteger(i0[1]), `dstOrigin is INTEGER-snapped: ${i0[0]},${i0[1]}`);
    assert.equal(i0[0], 32 + 10, 'x: round(21·1.5)=32 (nearest) + rectDev.x');
    assert.equal(i0[1], 20 + 10, 'y: round(13·1.5)=20 (19.5 rounds UP, a trunc gives 19)');
  });

  test('skip rules: unknown tex → skipped (not-ready NORMAL); dims drift (resize since capture) → skipped', () => {
    const panes = [
      paneIn({ mode: 'filled', tex: 1 }),
      paneIn({ paneId: 'p2', mode: 'filled', tex: 2, rect: { x: 0, y: 0, w: 310, h: 200 } }),
    ];
    const plan = planFrame(frameIn({ panes }), (id) => (id === 2 ? texEntry() : null));   // p2's entry says wDev 600 ≠ 620
    assert.deepEqual(plan.boxesSkipped, ['p1', 'p2']);
    assert.equal(plan.boxes.length, 0);
    assert.deepEqual(plan.draws.map((d) => d.kind), ['skin', 'skin']);
  });

  test('glass2b pane emits glass2b draw; merge×2b throws; bad merge indices throw; ring length throws; deltas arity throws', () => {
    const plan = planFrame(frameIn({ panes: [paneIn({ backdrop: 'below' })] }), noTex);
    assert.deepEqual(plan.draws, [{ kind: 'glass2b', pane: 0 }]);

    assert.throws(() => planFrame(frameIn({
      panes: [paneIn({ backdrop: 'below' }), paneIn({ paneId: 'p2' })],
      merges: [{ a: 0, b: 1, k: 20 }],
    }), noTex), CompFrameError);
    assert.throws(() => planFrame(frameIn({ merges: [{ a: 0, b: 3, k: 20 }] }), noTex), CompFrameError);
    assert.throws(() => planFrame(frameIn({ merges: [{ a: 0, b: 0, k: 20 }] }), noTex), CompFrameError);
    // chained merges refused (review L1-P1): a pane in two shells double-paints its rim
    assert.throws(() => planFrame(frameIn({
      panes: [paneIn(), paneIn({ paneId: 'p2' }), paneIn({ paneId: 'p3' })],
      merges: [{ a: 0, b: 1, k: 20 }, { a: 1, b: 2, k: 20 }],
    }), noTex), CompFrameError);
    assert.throws(() => planFrame(frameIn({ panes: [paneIn({ ring: new Float32Array(6) })] }), noTex), CompFrameError);
    assert.throws(() => planFrame(frameIn({
      panes: [paneIn({ mode: 'filled', tex: 7, boxDeltas: new Float32Array(3) })],
    }), (_) => texEntry()), CompFrameError);
    assert.throws(() => planFrame(frameIn({ dpr: 0 }), noTex), CompFrameError);
  });

  test('band-mode pane + capture REFUSED: replayed glyphs would double-paint the live DOM [kill: band-tex-allowed]', () => {
    assert.throws(
      () => planFrame(frameIn({ panes: [paneIn({ tex: 7 })] }), (_) => texEntry()),
      (e) => e instanceof CompFrameError && /band-mode with a capture/.test(e.message),
    );
    // …while the SAME pane in filled mode is legal (the guard discriminates the mode, not the tex)
    const ok = planFrame(frameIn({ panes: [paneIn({ mode: 'filled', tex: 7 })] }), (_) => texEntry());
    assert.deepEqual(ok.draws.map((d) => d.kind), ['skin', 'boxes']);
  });

  test('merge k > 2·max(band) REFUSED: the rim-only shell cannot fill a deeper neck [kill: k-guard-dropped]', () => {
    const pair = (band, k) => planFrame(frameIn({
      panes: [paneIn({ paneId: 'a', band }), paneIn({ paneId: 'b', band, rect: { x: 340, y: 10, w: 300, h: 200 } })],
      merges: [{ a: 0, b: 1, k }],
    }), noTex);
    // the geometric bound: the polynomial smin sags at most k/4 below min(dA,dB), so the neck
    // is inside the rim (|d| ≤ band/2) iff k ≤ 2·band. band 6 with §12's k=20 breaks it…
    assert.throws(() => pair(6, 20), (e) => e instanceof CompFrameError && /rim-only shell/.test(e.message));
    assert.throws(() => pair(16, 32.001), CompFrameError);
    assert.throws(() => pair(16, -1), CompFrameError);
    // …exactly at the bound it holds, and the production proportions (k 20 / band 16) pass wide
    assert.equal(pair(16, 32).draws.filter((d) => d.kind === 'shell').length, 1);
    assert.equal(pair(16, 20).draws.filter((d) => d.kind === 'shell').length, 1);
    assert.equal(pair(16, 0).draws.filter((d) => d.kind === 'shell').length, 1);   // k=0 ⇒ hard min(), legal
  });

  test('radius clamped like soft-body (min(w,h)/2) so the ring and the field share one geometry', () => {
    const plan = planFrame(frameIn({ panes: [paneIn({ radius: 500, rect: { x: 0, y: 0, w: 100, h: 60 } })] }), noTex);
    assert.equal(plan.panesF32[PANE_OFF.radius], 60);   // min(200, 120)/2 = 60 device
  });

  test('determinism: same frame twice ⇒ byte-identical plan arrays + same draws', () => {
    const mk = () => planFrame(frameIn({
      panes: [paneIn({ shadowZ: 0.4, mode: 'filled', tex: 3 }), paneIn({ paneId: 'p2', rect: { x: 400, y: 20, w: 200, h: 150 } })],
      merges: [{ a: 0, b: 1, k: 18 }],
    }), (id) => (id === 3 ? texEntry() : null));
    const a = mk(), b = mk();
    assert.deepEqual([...a.panesF32], [...b.panesF32]);
    assert.deepEqual([...a.ringsF32], [...b.ringsF32]);
    assert.deepEqual([...a.shellsF32], [...b.shellsF32]);
    assert.deepEqual(a.draws, b.draws);
  });
});

// ── CORNER-2D: mask exactness + densified window geometry (design §2 matrix) ──────────────────

describe('corner-2D mask + densified windows', () => {
  // paneIn's default geometry: rect 300×200 css @ dpr 2 → device 600×400, radius 32 device.
  // Device threshold = 0.5·32 = 16 → css δ threshold 8 (δ packs ×dpr).
  const DEV_RECT = { x: 40, y: 20, w: 600, h: 400 };
  const DEV_R = 32;
  const THR_CSS = (CORNER_2D_THRESHOLD * DEV_R) / 2;
  const ORDER = ['ne', 'se', 'sw', 'nw'];
  const laneOf = (packed, c) => Math.floor(packed / 64 ** c) % 64;
  /** arc ± 1 ring indices of a corner — the EXACT window the mask max-scans (D1). */
  const windowIdx = (corner) => {
    const idx = cornerArcIndices(DEV_RECT, DEV_R, N, corner);
    const out = new Set();
    for (let j = idx[0] - 1; j <= idx[idx.length - 1] + 1; j++) out.add(((j % N) + N) % N);
    return [...out];
  };
  const ringWith = (entries) => {
    const r = flatRing();
    for (const [i, d] of entries) r[2 * i] = d;
    return r;
  };
  const planOf = (ring, over = {}) => planFrame(frameIn({ panes: [paneIn({ ring })], ...over }), noTex);
  const maskOf = (plan) => plan.panesF32[PANE_OFF.cornerMask];

  test('calm ring → mask 0, every window zero, maxDelta/margin un-bumped', () => {
    const plan = planOf(flatRing());
    assert.equal(maskOf(plan), 0);
    assert.equal(plan.ringPosF32.length, PANE_RING_F32);
    for (let k = 0; k < PANE_RING_F32; k++) assert.equal(plan.ringPosF32[k], 0, `window float ${k}`);
    assert.equal(plan.panesF32[PANE_OFF.maxDelta], 0);
    assert.equal(plan.panesF32[PANE_OFF.flags + 3], 16 + 2);        // band/2 + AA, no bump
  });

  test('one corner hot → ONLY that lane flags, its window fills, the others stay zero — ×4 corners', () => {
    for (let c = 0; c < 4; c++) {
      const hot = windowIdx(ORDER[c]);
      const plan = planOf(ringWith(hot.map((i) => [i, THR_CSS * 1.3])));   // 1.3·thr ⇒ ramp saturated
      const packed = maskOf(plan);
      for (let k = 0; k < 4; k++) {
        assert.equal(laneOf(packed, k), k === c ? 63 : 0, `corner ${ORDER[c]} hot → lane ${ORDER[k]}`);
      }
      for (let k = 0; k < 4; k++) {
        const base = k * CORNER_SAMPLES * 2;
        let sum = 0;
        for (let j = 0; j < CORNER_SAMPLES * 2; j++) sum += Math.abs(plan.ringPosF32[base + j]);
        if (k === c) assert.ok(sum > 100, `flagged window ${ORDER[k]} is filled (Σ|xy| = ${sum})`);
        else assert.equal(sum, 0, `unflagged window ${ORDER[k]} stays zero`);
      }
    }
  });

  test('R5 ramp is bilateral + monotone: at thr → 0 · just above → 0 < q < 63 · ≥ (1+RAMP)·thr → 63', () => {
    const ne = windowIdx('ne');
    const qAt = (dCss) => laneOf(maskOf(planOf(ringWith(ne.map((i) => [i, dCss])))), 0);
    assert.equal(qAt(THR_CSS), 0, 'AT the threshold the corner is NOT flagged (strict >)');
    assert.equal(qAt(THR_CSS * 0.98), 0, 'just below');
    const justAbove = qAt(THR_CSS * 1.05);
    assert.ok(justAbove > 0 && justAbove < 63, `just above rides the ramp (q = ${justAbove})`);
    assert.equal(qAt(THR_CSS * (1 + CORNER_2D_RAMP)), 63, 'ramp saturates at (1+RAMP)·thr');
    assert.equal(qAt(THR_CSS * 4), 63, 'far past stays saturated');
    let prev = -1;
    for (const f of [1.0, 1.02, 1.05, 1.1, 1.15, 1.2, 1.3]) {
      const q = qAt(THR_CSS * f);
      assert.ok(q >= prev, `monotone at ${f}·thr (${prev} → ${q})`);
      prev = q;
    }
  });

  test('a vertex just OUTSIDE arc±1 does not flag (the D1 window is exact)', () => {
    const ne = windowIdx('ne');
    const outside = (Math.max(...ne) + 2) % N;                      // 2 past the window's high edge
    assert.ok(!ne.includes(outside));
    const plan = planOf(ringWith([[outside, THR_CSS * 3]]));
    assert.equal(laneOf(maskOf(plan), 0), 0, 'NE unflagged by a δ outside its window');
  });

  test('all-hot: every lane 63, the packed value is integer-exact in f32', () => {
    const ring = flatRing();
    for (let i = 0; i < N; i++) ring[2 * i] = THR_CSS * 2;
    const plan = planOf(ring);
    const packed = maskOf(plan);
    assert.equal(packed, 63 * (1 + 64 + 4096 + 262144), 'all four 6-bit lanes saturated');
    assert.equal(Math.fround(packed), packed, 'packed mask survives the f32 round-trip exactly');
  });

  test('tiny pane (width = 2r: no straight top edge, nearest-vertex fallback) flags without throwing', () => {
    // css 40×150 r 20 @ dpr 2 → device 80×300 r 40: edgeW = 0, arcs meet — the soft-body
    // fallback path (§10.1 gutter-starved panes are legitimate)
    const rect = { x: 10, y: 10, w: 40, h: 150 };
    const ring = flatRing();
    for (let i = 0; i < N; i++) ring[2 * i] = 25;                   // dev 50 > thr 20 everywhere
    const plan = planFrame(frameIn({ panes: [paneIn({ rect, radius: 20, ring })] }), noTex);
    const packed = maskOf(plan);
    for (let c = 0; c < 4; c++) assert.equal(laneOf(packed, c), 63, `corner ${ORDER[c]} flagged`);
    let fills = 0;
    for (let k = 0; k < CORNER_WINDOW_F32; k++) if (plan.ringPosF32[k] !== 0) fills++;
    assert.ok(fills > CORNER_WINDOW_F32 / 2, 'all four windows densified');
  });

  test('radius below CORNER_2D_MIN_RADIUS_PX device → never flagged, calm or hot, and NO NaN', () => {
    // css radius 0.5 @ dpr 2 = 1 device px < 2: the relative threshold would divide toward 0 —
    // a calm ring would then mint (0−0)/(0.2·0) = NaN into the packed mask and the finiteness
    // gate would refuse the whole pane. The floor keeps sharp corners on the (correct) 1D field.
    for (const ringD of [0, 30]) {
      const ring = flatRing();
      for (let i = 0; i < N; i++) ring[2 * i] = ringD;
      const plan = planFrame(frameIn({ panes: [paneIn({ radius: 0.5, ring })] }), noTex);
      assert.equal(maskOf(plan), 0, `δ=${ringD}: sharp corners stay 1D`);
    }
  });

  test('R2: a flagged pane bumps maxDelta AND margin by exactly 1 px — both consumers together', () => {
    const ne = windowIdx('ne');
    const below = planOf(ringWith(ne.map((i) => [i, THR_CSS * 0.9])));
    const above = planOf(ringWith(ne.map((i) => [i, THR_CSS * 1.5])));
    const dBelow = THR_CSS * 0.9 * 2, dAbove = THR_CSS * 1.5 * 2;   // device max|δ|
    assert.equal(below.panesF32[PANE_OFF.maxDelta], Math.fround(CR_OVERSHOOT * dBelow), 'unflagged: CR bound alone');
    assert.equal(above.panesF32[PANE_OFF.maxDelta], Math.fround(CR_OVERSHOOT * dAbove + 1), 'flagged: CR bound + 1 px sagitta');
    assert.equal(below.panesF32[PANE_OFF.flags + 3], Math.fround(16 + CR_OVERSHOOT * dBelow + 2));
    assert.equal(above.panesF32[PANE_OFF.flags + 3], Math.fround(16 + CR_OVERSHOOT * dAbove + 2 + 1), 'margin carries the same bump');
  });

  test('densified geometry: uniform δ → arc samples EXACTLY on the inflated arc, tails on the inflated edges', () => {
    // uniform δ = a: CR of a constant IS the constant (kernel weights sum to 1), so every
    // window sample must land at rest(s) + a·n̂(s) — an INDEPENDENT analytic oracle: arc
    // samples sit at distance (r + a_dev) from their corner centre, straight-tail samples on
    // the edge offset by a_dev. This exercises all 8 walk branches (4 windows × tail/arc/tail).
    const aCss = 12;                                                 // > thr 8 ⇒ all flagged
    const aDev = aCss * 2;
    const ring = flatRing();
    for (let i = 0; i < N; i++) ring[2 * i] = aCss;
    const plan = planOf(ring);
    assert.equal(maskOf(plan), 63 * (1 + 64 + 4096 + 262144));
    const centres = [
      [DEV_RECT.x + DEV_RECT.w - DEV_R, DEV_RECT.y + DEV_R],         // NE
      [DEV_RECT.x + DEV_RECT.w - DEV_R, DEV_RECT.y + DEV_RECT.h - DEV_R],   // SE
      [DEV_RECT.x + DEV_R, DEV_RECT.y + DEV_RECT.h - DEV_R],         // SW
      [DEV_RECT.x + DEV_R, DEV_RECT.y + DEV_R],                      // NW
    ];
    for (let c = 0; c < 4; c++) {
      const base = c * CORNER_SAMPLES * 2;
      for (let j = CORNER_TAIL_SAMPLES; j < CORNER_TAIL_SAMPLES + CORNER_ARC_SAMPLES; j++) {   // the arc samples
        const x = plan.ringPosF32[base + 2 * j], y = plan.ringPosF32[base + 2 * j + 1];
        const dist = Math.hypot(x - centres[c][0], y - centres[c][1]);
        assert.ok(Math.abs(dist - (DEV_R + aDev)) < 1e-3, `corner ${ORDER[c]} arc sample ${j}: ${dist} vs ${DEV_R + aDev}`);
      }
    }
    // NE window: tail A rides the TOP edge (y = rect.y − a), tail B the RIGHT edge (x = x1 + a)
    for (let j = 0; j < CORNER_TAIL_SAMPLES; j++) {
      assert.ok(Math.abs(plan.ringPosF32[2 * j + 1] - (DEV_RECT.y - aDev)) < 1e-3, `NE tail-A sample ${j} on the inflated top edge`);
    }
    for (let j = CORNER_TAIL_SAMPLES + CORNER_ARC_SAMPLES; j < CORNER_SAMPLES; j++) {
      assert.ok(Math.abs(plan.ringPosF32[2 * j] - (DEV_RECT.x + DEV_RECT.w + aDev)) < 1e-3, `NE tail-B sample ${j} on the inflated right edge`);
    }
  });

  test('R1 sagitta: consecutive-arc-sample chords stay within 0.5 px of the inflated arc (the +1 bound holds with margin)', () => {
    const aCss = 12;
    const ring = flatRing();
    for (let i = 0; i < N; i++) ring[2 * i] = aCss;
    const plan = planOf(ring);
    const cNE = [DEV_RECT.x + DEV_RECT.w - DEV_R, DEV_RECT.y + DEV_R];
    const rInf = DEV_R + aCss * 2;
    for (let j = CORNER_TAIL_SAMPLES; j < CORNER_TAIL_SAMPLES + CORNER_ARC_SAMPLES - 1; j++) {
      const mx = (plan.ringPosF32[2 * j] + plan.ringPosF32[2 * (j + 1)]) / 2;
      const my = (plan.ringPosF32[2 * j + 1] + plan.ringPosF32[2 * (j + 1) + 1]) / 2;
      const sag = rInf - Math.hypot(mx - cNE[0], my - cNE[1]);
      assert.ok(sag >= 0 && sag < 0.5, `chord ${j}→${j + 1} sagitta ${sag}`);
    }
  });

  test('governed lookup coherence: constant ring ⇒ catmull ≡ linear windows; wavy ring ⇒ they differ (rung 7 composes)', () => {
    const flat = flatRing();
    for (let i = 0; i < N; i++) flat[2 * i] = 12;
    const cat = planOf(flat, { lookup: 'catmull' });
    const lin = planOf(flat, { lookup: 'linear' });
    assert.deepEqual([...cat.ringPosF32], [...lin.ringPosF32], 'CR of a constant IS the constant');
    const wavy = flatRing();
    for (let i = 0; i < N; i++) wavy[2 * i] = i % 2 === 0 ? 14 : 10;   // min 10 > thr 8 keeps all flagged
    const catW = planOf(wavy, { lookup: 'catmull' });
    const linW = planOf(wavy, { lookup: 'linear' });
    let maxDiff = 0;
    for (let k = 0; k < CORNER_WINDOW_F32; k++) maxDiff = Math.max(maxDiff, Math.abs(catW.ringPosF32[k] - linW.ringPosF32[k]));
    assert.ok(maxDiff > 0.05, `the densifier follows the frame lookup (max window diff ${maxDiff})`);
  });

  test('the seam-blend capacity constraint holds: SPAN·(perim/RING_N) window tails overlap the WGSL blend (D3)', () => {
    // frozen constraint from the design: SEAM_BLEND_PX < SPAN·ds for every legal pane. The
    // SMALLEST ds comes from the smallest perimeter — pin the floor here so a future SPAN/
    // RING_N/SEAM retune that starves the overlap dies in node, not in a rendered seam.
    assert.ok(Number.isFinite(SEAM_BLEND_PX_WGSL), 'SEAM_BLEND_PX is declared in the WGSL source');
    assert.equal(SEAM_BLEND_PX_WGSL, CORNER_SEAM_BLEND_PX, 'ONE seam value: the WGSL constant == the TS export');
    const worst = { x: 0, y: 0, w: 40, h: 40 };                      // tiny square pane, css
    const ds = ringPerimeter(worst, 20) / RING_N;                    // device = ×dpr ≥ ×1
    assert.ok(CORNER_2D_SPAN * ds > SEAM_BLEND_PX_WGSL, `SPAN·ds = ${CORNER_2D_SPAN * ds} must exceed the seam blend`);
  });

  test('R8 cornerMargin: rim visibility bound when flagged, CAPACITY-CLAMPED on tiny panes, 0 when calm', () => {
    // flagged normal pane: margin = band/2 + (CR·maxδ + 1) — the exact reach past the wedge
    const ne = windowIdx('ne');
    const hot = planOf(ringWith(ne.map((i) => [i, THR_CSS * 1.5])));
    const dDev = THR_CSS * 1.5 * 2;
    assert.ok(Math.abs(hot.panesF32[PANE_OFF.cornerMargin] - (16 + CR_OVERSHOOT * dDev + 1)) < 1e-3,
      `flagged margin = band/2 + bound (${hot.panesF32[PANE_OFF.cornerMargin]})`);
    // calm pane: 0 (the shader's wedge test falls back to the bare wedge)
    assert.equal(planOf(flatRing()).panesF32[PANE_OFF.cornerMargin], 0);
    // circle pane (w = 2r ⇒ ih = 0): the HALF-EXTENT clamp zeroes the margin — there is no
    // straight edge to reach past, and beyond the centre axes lies the OPPOSITE quadrant
    // (seal pass-1 HIGH); the exact path stays wedge-only, which covers the circle fully.
    const circle = { x: 10, y: 10, w: 40, h: 40 };
    const circleRing = flatRing();
    for (let i = 0; i < N; i++) circleRing[2 * i] = 11;              // > thr (0.5·20 css = 10)
    const circlePlan = planFrame(frameIn({ dpr: 1, panes: [paneIn({ rect: circle, radius: 20, ring: circleRing })] }), noTex);
    assert.ok(circlePlan.panesF32[PANE_OFF.cornerMask] > 0, 'circle: flagged (control)');
    assert.equal(circlePlan.panesF32[PANE_OFF.cornerMargin], 0, 'circle: margin clamped to ih = 0');
    // window-capacity clamp: a small-radius square where SPAN·ds − SEAM < min(ih) < visibility —
    // else the extended region's nearest-segment falls outside the densified window and the
    // exact distance reads a truncation artefact.
    const sq = { x: 10, y: 10, w: 100, h: 100 };
    const sqRing = flatRing();
    for (let i = 0; i < N; i++) sqRing[2 * i] = 40;                  // ≫ thr (0.5·6 = 3)
    const sqPlan = planFrame(frameIn({ dpr: 1, panes: [paneIn({ rect: sq, radius: 6, ring: sqRing })] }), noTex);
    const capacity = CORNER_2D_SPAN * (ringPerimeter(sq, 6) / N) - CORNER_SEAM_BLEND_PX;
    const ihMin = 100 / 2 - 6;
    const visibility = 16 / 2 + CR_OVERSHOOT * 40 + 1;
    assert.ok(capacity < ihMin && ihMin < visibility, `the fixture orders the clamps (cap ${capacity} < ih ${ihMin} < vis ${visibility})`);
    assert.ok(Math.abs(sqPlan.panesF32[PANE_OFF.cornerMargin] - capacity) < 1e-3,
      `small-radius margin clamps to window capacity (${sqPlan.panesF32[PANE_OFF.cornerMargin]} vs ${capacity})`);
    // asymmetric short pane (seal pass-2 MED): the margin MAY cross the short axis — clamping
    // to min(ih) choked the blend on both axes and left a > 2.5 px tear at h ∈ (6.4r, 7r). The
    // centre stays excluded (max(ih) = 98 ≫ 40.25) and the coverage guard holds
    // (minIh + margin = 48.75 ≤ tail 70.5): the FULL visibility reach survives.
    const shortRect = { x: 10, y: 10, w: 240, h: 61 };
    const shortRing = flatRing();
    for (let i = 0; i < N; i++) shortRing[2 * i] = 25;
    const shortPlan = planFrame(frameIn({ dpr: 1, panes: [paneIn({ rect: shortRect, radius: 22, ring: shortRing })] }), noTex);
    assert.ok(Math.abs(shortPlan.panesF32[PANE_OFF.cornerMargin] - (16 / 2 + CR_OVERSHOOT * 25 + 1)) < 1e-3,
      `short-pane margin keeps the full visibility reach (${shortPlan.panesF32[PANE_OFF.cornerMargin]})`);
  });

  test('short pane: the centre axes NEVER read a foreign corner window — |d − d0| ≤ maxDelta everywhere, axes included [kill: ih-clamp-dropped, kill: nw-default-classification]', () => {
    // Seal pass-1 HIGH, the executed counter-example: 240×61 r22 dpr1 (device centre y = 40.5,
    // a HALF-INTEGER ⇒ q.y = 0 is a real pixel row), uniform δ = 25 ⇒ all corners flagged and
    // the UNCLAMPED visibility margin (40.25) would cross ihY = 8.5. Without the half-extent
    // clamp the centre row enters the exact domain and w saturates; without the TOTAL adjacent
    // classification q.y = 0 defaulted to NW — either mutant paints a +156 px field error on a
    // 1-px row (a rim hole). The bound-sweep below covers the whole quad INCLUDING both exact
    // axes, so it kills both halves independently.
    const CASES = [
      { rect: { x: 10, y: 10, w: 240, h: 61 }, radius: 22, d: 25 },
      { rect: { x: 20, y: 20, w: 320, h: 321 }, radius: 110, d: 200 },   // large radius, odd height
    ];
    for (const { rect, radius, d } of CASES) {
      const ring = flatRing();
      for (let i = 0; i < N; i++) ring[2 * i] = d;
      const plan = planFrame(frameIn({ dpr: 1, panes: [paneIn({ rect, radius, ring })] }), noTex);
      assert.ok(plan.panesF32[PANE_OFF.cornerMask] > 0, 'flagged (control)');
      const bound = plan.panesF32[PANE_OFF.maxDelta];
      const margin = plan.panesF32[PANE_OFF.flags + 3];
      const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2;
      const checkAt = (px, py) => {
        const dev = Math.abs(paneFieldMirror(plan, 0, px, py) - (() => {
          const f = plan.panesF32;
          return sdRoundBoxJS(px, py, f[PANE_OFF.center], f[PANE_OFF.center + 1], f[PANE_OFF.halfSize], f[PANE_OFF.halfSize + 1], f[PANE_OFF.radius]);
        })());
        assert.ok(dev <= bound + 1e-3, `|d − d0| = ${dev.toFixed(2)} > bound ${bound.toFixed(2)} at (${px}, ${py})`);
      };
      for (let py = cy - rect.h / 2 - margin; py <= cy + rect.h / 2 + margin; py += 2) {
        for (let px = cx - rect.w / 2 - margin; px <= cx + rect.w / 2 + margin; px += 2) checkAt(px, py);
      }
      for (let px = cx - rect.w / 2 - margin; px <= cx + rect.w / 2 + margin; px += 0.5) checkAt(px, cy);   // the exact horizontal axis
      for (let py = cy - rect.h / 2 - margin; py <= cy + rect.h / 2 + margin; py += 0.5) checkAt(cx, py);   // the exact vertical axis
    }
  });

  test('axis classification is ADJACENT even when the margin is inflated past ih (defence in depth) [kill: nw-default-classification]', () => {
    // The ih clamp keeps the exact axes structurally out of the domain, so the total adjacent
    // classification is the SECOND line — unreachable through planFrame output. Exercise it
    // white-box: inflate the packed cornerMargin past ihY (still ≤ the window capacity, so the
    // adjacent window's straight tails COVER the axis point and the exact distance stays
    // faithful). The old strict-sign form read q.y == 0 as NW — the horizontally OPPOSITE
    // window, ~200 px away — and painted a massive field error on the centre row.
    const rect = { x: 10, y: 10, w: 240, h: 61 };                    // device centre y = 40.5
    const ring = flatRing();
    for (let i = 0; i < N; i++) ring[2 * i] = 25;
    const plan = planFrame(frameIn({ dpr: 1, panes: [paneIn({ rect, radius: 22, ring })] }), noTex);
    const bound = plan.panesF32[PANE_OFF.maxDelta];
    const ihY = 61 / 2 - 22;
    plan.panesF32[PANE_OFF.cornerMargin] = ihY + 6;                  // past ih, well under capacity (64.5)
    const cy = 10 + 61 / 2;
    for (let px = rect.x + rect.w - 30; px <= rect.x + rect.w + 20; px += 0.5) {
      const f = plan.panesF32;
      const d0 = sdRoundBoxJS(px, cy, f[PANE_OFF.center], f[PANE_OFF.center + 1], f[PANE_OFF.halfSize], f[PANE_OFF.halfSize + 1], f[PANE_OFF.radius]);
      const dev = Math.abs(paneFieldMirror(plan, 0, px, cy) - d0);
      assert.ok(dev <= bound + 1e-3, `axis row under inflated margin: |d − d0| = ${dev.toFixed(2)} at (${px}, ${cy})`);
    }
  });

  test('determinism: ringPosF32 byte-identical across two identical frames', () => {
    const ring = flatRing();
    for (let i = 0; i < N; i++) ring[2 * i] = 11 + (i % 3);
    const a = planOf(ring), b = planOf(ring);
    assert.deepEqual([...a.ringPosF32], [...b.ringPosF32]);
    assert.equal(a.panesF32[PANE_OFF.cornerMask], b.panesF32[PANE_OFF.cornerMask]);
  });

  test('non-finite δ in a FLAGGED window is refused loud (the gate covers the densified lane)', () => {
    const ne = windowIdx('ne');
    const ring = ringWith(ne.map((i) => [i, THR_CSS * 2]));
    ring[2 * ne[0]] = Infinity;                                      // hot AND non-finite
    assert.throws(() => planOf(ring), CompFrameError);
  });
});

// ── CORNER-2D shader kernel — JS mirror of the T2 WGSL (the perimeterParamMirror pattern) ─────

/** The WGSL ringDelta's δ lane, mirrored (same fract/floor indexing, same CR kernel). */
function ringDeltaMirrorD(rings, floatBase, perim, s, catmull) {
  const u = s / perim;
  const tN = (u - Math.floor(u)) * N;
  const i1 = Math.min(Math.floor(tN), N - 1);
  const f = tN - i1;
  const d1 = rings[floatBase + 2 * i1];
  const d2 = rings[floatBase + 2 * ((i1 + 1) % N)];
  if (!catmull) return d1 + (d2 - d1) * f;
  const d0 = rings[floatBase + 2 * ((i1 + N - 1) % N)];
  const d3 = rings[floatBase + 2 * ((i1 + 2) % N)];
  const f2 = f * f, f3 = f2 * f;
  return 0.5 * (2 * d1 + (d2 - d0) * f + (2 * d0 - 5 * d1 + 4 * d2 - d3) * f2 + (3 * (d1 - d2) + d3 - d0) * f3);
}

/** The WGSL cornerExact, mirrored: min point-segment distance over the window's CORNER_SAMPLES − 1 segments,
 *  sign by ray-crossing parity over the window closed virtually through the pane centre. */
function cornerExactMirror(px, py, cx, cy, ringPos, wBase) {
  let bestD2 = 1e30, bestX = 0, bestY = 0;
  let par = false;
  for (let j = 0; j < CORNER_SAMPLES - 1; j++) {
    const ax = ringPos[2 * (wBase + j)], ay = ringPos[2 * (wBase + j) + 1];
    const bx = ringPos[2 * (wBase + j + 1)], by = ringPos[2 * (wBase + j + 1) + 1];
    const ex = bx - ax, ey = by - ay;
    const t = Math.max(0, Math.min(1, ((px - ax) * ex + (py - ay) * ey) / Math.max(ex * ex + ey * ey, 1e-9)));
    const qx = ax + t * ex, qy = ay + t * ey;
    const d2 = (px - qx) * (px - qx) + (py - qy) * (py - qy);
    if (d2 < bestD2) { bestD2 = d2; bestX = qx; bestY = qy; }
    if ((ay > py) !== (by > py)) {
      if (px < ax + ((py - ay) / (by - ay)) * (bx - ax)) par = !par;
    }
  }
  const v0x = ringPos[2 * wBase], v0y = ringPos[2 * wBase + 1];
  const vNx = ringPos[2 * (wBase + CORNER_SAMPLES - 1)], vNy = ringPos[2 * (wBase + CORNER_SAMPLES - 1) + 1];
  if ((cy > py) !== (v0y > py)) { if (px < cx + ((py - cy) / (v0y - cy)) * (v0x - cx)) par = !par; }
  if ((vNy > py) !== (cy > py)) { if (px < vNx + ((py - vNy) / (cy - vNy)) * (cx - vNx)) par = !par; }
  const dist = Math.sqrt(bestD2);
  const sgn = par ? -1 : 1;
  const inv = sgn / Math.max(dist, 1e-4);
  return { d: dist * sgn, gx: (px - bestX) * inv, gy: (py - bestY) * inv };
}

/** The FULL T2 paneFieldFrom distance lane, mirrored over the PACKED plan: 1D field, wedge +
 *  lane classification, exact kernel, planar×ramp blend. What the fragment computes, in JS. */
function paneFieldMirror(plan, paneIdx, px, py) {
  const f = plan.panesF32, o = paneIdx * PANE_F32;
  const cx = f[o + PANE_OFF.center], cy = f[o + PANE_OFF.center + 1];
  const d0 = sdRoundBoxJS(px, py, cx, cy, f[o + PANE_OFF.halfSize], f[o + PANE_OFF.halfSize + 1], f[o + PANE_OFF.radius]);
  const s = perimeterParamMirror(f, o, px, py);
  let d = d0 - ringDeltaMirrorD(plan.ringsF32, paneIdx * 2 * N, f[o + PANE_OFF.perim], s, plan.lookup === 'catmull');
  const fp = f[o + PANE_OFF.foldPack] >>> 0;                         // FOLD-FIELD (D6) — u32 trunc
  const foldFull = (fp & 63) === 63;
  const mask = f[o + PANE_OFF.cornerMask] >>> 0;                     // u32(f32) trunc, like WGSL
  if (mask !== 0 && !foldFull) {
    const qx = px - cx, qy = py - cy;
    const wedge = Math.min(Math.abs(qx) - f[o + PANE_OFF.walkA], Math.abs(qy) - f[o + PANE_OFF.walkA + 1]);
    const margin = f[o + PANE_OFF.cornerMargin];
    if (wedge > -margin) {
      // TOTAL adjacent classification (seal pass-1 HIGH) — mirror of the WGSL select form
      const east = qx > 0, south = qy > 0;
      const c = south ? (east ? 1 : 2) : (east ? 0 : 3);
      const lane = (mask >>> (6 * c)) & 63;
      if (lane !== 0) {
        const wBase = (Math.trunc(f[o + PANE_OFF.ringBase]) / N) * (PANE_RING_F32 / 2) + c * CORNER_SAMPLES;
        const ex = cornerExactMirror(px, py, cx, cy, plan.ringPosF32, wBase);
        const w = Math.min(1, Math.max(0, (wedge + margin) / SEAM_BLEND_PX_WGSL)) * (lane / 63);
        d += (ex.d - d) * w;
      }
    }
  }
  if (fp !== 0) {
    const base = (Math.trunc(f[o + PANE_OFF.ringBase]) / N) * (PANE_RING_F32 / 2) + 4 * CORNER_SAMPLES;
    const ex = foldExactMirror(px, py, plan.ringPosF32, base, fp >>> 6);
    const wf = (fp & 63) / 63;
    d += (ex.d - d) * wf;
  }
  return d;
}

/** JS mirror of the T2 foldExact WGSL: min point-segment over the CLOSED fold polyline
 *  (j → (j+1) mod count — no virtual closure) + NON-ZERO WINDING sign (±1 per crossing by
 *  segment orientation; parity would hole the self-intersecting fold overlap). */
function foldExactMirror(px, py, ringPos, base, count) {
  let bestD2 = 1e30;
  let bestX = 0, bestY = 0;
  let wind = 0;
  for (let j = 0; j < count; j++) {
    const jn = j === count - 1 ? 0 : j + 1;
    const ax = ringPos[2 * (base + j)], ay = ringPos[2 * (base + j) + 1];
    const bx = ringPos[2 * (base + jn)], by = ringPos[2 * (base + jn) + 1];
    const ex = bx - ax, ey = by - ay;
    const t = Math.min(1, Math.max(0, ((px - ax) * ex + (py - ay) * ey) / Math.max(ex * ex + ey * ey, 1e-9)));
    const qx = ax + t * ex, qy = ay + t * ey;
    const d2 = (px - qx) * (px - qx) + (py - qy) * (py - qy);
    if (d2 < bestD2) { bestD2 = d2; bestX = qx; bestY = qy; }
    if ((ay > py) !== (by > py)) {
      if (px < ax + ((py - ay) / (by - ay)) * (bx - ax)) wind += by > ay ? 1 : -1;
    }
  }
  const dist = Math.sqrt(bestD2);
  const sgn = wind !== 0 ? -1 : 1;
  const inv = sgn / Math.max(dist, 1e-4);
  return { d: dist * sgn, gx: (px - bestX) * inv, gy: (py - bestY) * inv, wind };
}

describe('corner-2D shader kernel (JS mirror of the T2 WGSL)', () => {
  const DEV_RECT = { x: 40, y: 20, w: 600, h: 400 };
  const DEV_R = 32;
  const NE_CTR = [DEV_RECT.x + DEV_RECT.w - DEV_R, DEV_RECT.y + DEV_R];
  const d0Of = (plan, i, px, py) => {
    const f = plan.panesF32, o = i * PANE_F32;
    return sdRoundBoxJS(px, py, f[o + PANE_OFF.center], f[o + PANE_OFF.center + 1],
      f[o + PANE_OFF.halfSize], f[o + PANE_OFF.halfSize + 1], f[o + PANE_OFF.radius]);
  };
  const uniformRing = (dCss) => {
    const r = flatRing();
    for (let i = 0; i < N; i++) r[2 * i] = dCss;
    return r;
  };

  test('uniform δ ⇒ the field IS the exact offset SDF: d ≡ d0 − δdev across the wedge, inside and out', () => {
    // A uniform inflate of a rounded box has the CLOSED-FORM SDF d0 − a. Both the 1D path and
    // the exact path must agree with it (the polyline to ±sagitta), so the blended field must
    // too — at EVERY wedge point, whatever the seam weight there is. One oracle covers kernel
    // distance, sign, window addressing and blend consistency at once.
    const aCss = 12, aDev = 24;                                      // > thr 8 css ⇒ all corners flagged
    const plan = planFrame(frameIn({ panes: [paneIn({ ring: uniformRing(aCss) })] }), noTex);
    assert.ok(plan.panesF32[PANE_OFF.cornerMask] > 0, 'flagged (control)');
    // the theoretical accuracy floor: the polyline's chord sagitta on the INFLATED arc —
    // ARC samples ⇒ half-angle π/(4·(ARC−1)) ⇒ (r + a)·(1 − cos(·)). Pinning the bound (not a
    // loose literal) kills a de-densified grid outright: half the samples ⇒ ×4 the sag.
    const sagMax = (DEV_R + aDev) * (1 - Math.cos(Math.PI / (4 * (CORNER_ARC_SAMPLES - 1)))) + 0.03;
    let checked = 0;
    for (let deg = 2; deg < 90; deg += 4) {
      const th = (deg * Math.PI) / 180;
      for (let rho = DEV_R - 25; rho <= DEV_R + aDev + 20; rho += 3) {
        const px = NE_CTR[0] + Math.cos(th) * rho;
        const py = NE_CTR[1] - Math.sin(th) * rho;
        const qx = px - (DEV_RECT.x + DEV_RECT.w / 2), qy = py - (DEV_RECT.y + DEV_RECT.h / 2);
        if (Math.abs(qx) <= DEV_RECT.w / 2 - DEV_R || Math.abs(qy) <= DEV_RECT.h / 2 - DEV_R) continue;   // wedge only
        const got = paneFieldMirror(plan, 0, px, py);
        const want = d0Of(plan, 0, px, py) - aDev;
        assert.ok(Math.abs(got - want) < sagMax, `(${px.toFixed(1)},${py.toFixed(1)}): got ${got.toFixed(3)} want ${want.toFixed(3)} (sag bound ${sagMax.toFixed(3)})`);
        checked++;
      }
    }
    assert.ok(checked > 200, `the sweep covered the wedge (${checked} points)`);
  });

  test('winding parity classes the TRUE deformed contour: ±1.5 px along each arc-segment normal flips the sign', () => {
    // a LOCAL bump (δ = 1.2·r on one corner window) — the regime where the 1D param tears.
    // Walk the densified polyline itself: just outside each arc segment must read > 0, just
    // inside < 0. This is the kill for a parity bug (wrong closure, wrong ray rule): a sign
    // error here is exactly the visible tear class.
    const idx = cornerArcIndices(DEV_RECT, DEV_R, N, 'ne');
    const hot = new Set();
    for (let j = idx[0] - 1; j <= idx[idx.length - 1] + 1; j++) hot.add(((j % N) + N) % N);
    const ring = flatRing();
    for (const i of hot) ring[2 * i] = (1.2 * DEV_R) / 2;            // css: 1.2·r dev after ×dpr
    const plan = planFrame(frameIn({ panes: [paneIn({ ring })] }), noTex);
    assert.ok((plan.panesF32[PANE_OFF.cornerMask] >>> 0) & 63, 'NE flagged (control)');
    const pos = plan.ringPosF32;                                     // NE window = base 0
    let probed = 0;
    for (let j = CORNER_TAIL_SAMPLES + 1; j < CORNER_TAIL_SAMPLES + 6; j++) {   // interior arc segments
      const ax = pos[2 * j], ay = pos[2 * j + 1];
      const bx = pos[2 * (j + 1)], by = pos[2 * (j + 1) + 1];
      const mx = (ax + bx) / 2, my = (ay + by) / 2;
      const len = Math.hypot(bx - ax, by - ay);
      const nx = (by - ay) / len, ny = -(bx - ax) / len;             // clockwise ring ⇒ outward left-normal
      const qx = mx - (DEV_RECT.x + DEV_RECT.w / 2), qy = my - (DEV_RECT.y + DEV_RECT.h / 2);
      const wedge = Math.min(Math.abs(qx) - (DEV_RECT.w / 2 - DEV_R), Math.abs(qy) - (DEV_RECT.h / 2 - DEV_R));
      if (wedge < SEAM_BLEND_PX_WGSL + 2) continue;                  // stay where the exact path OWNS the pixel
      const dOut = paneFieldMirror(plan, 0, mx + 1.5 * nx, my + 1.5 * ny);
      const dIn = paneFieldMirror(plan, 0, mx - 1.5 * nx, my - 1.5 * ny);
      assert.ok(dOut > 0.4, `outside probe at seg ${j}: ${dOut.toFixed(3)}`);
      assert.ok(dIn < -0.4, `inside probe at seg ${j}: ${dIn.toFixed(3)}`);
      probed++;
    }
    assert.ok(probed >= 3, `enough arc segments probed (${probed})`);
  });

  test('seam continuity: sweeping across the wedge boundary never steps more than Lipschitz allows', () => {
    // cross the |q.x| = ih.x boundary on a hot-corner ring at 0.5-px steps: a wrong window
    // base, an inverted sign or a missing blend jumps by ~2·|d| (tens of px); a healthy
    // blended field moves ≤ ~step (unit gradient) + the O(Δ²) seam residual.
    const idx = cornerArcIndices(DEV_RECT, DEV_R, N, 'ne');
    const ring = flatRing();
    for (let j = idx[0] - 1; j <= idx[idx.length - 1] + 1; j++) ring[2 * (((j % N) + N) % N)] = (1.5 * DEV_R) / 2;
    const plan = planFrame(frameIn({ panes: [paneIn({ ring })] }), noTex);
    const ihX = DEV_RECT.w / 2 - DEV_R;
    const cxP = DEV_RECT.x + DEV_RECT.w / 2;
    for (const yOff of [DEV_R * 0.2, DEV_R * 0.6, DEV_R * 1.4]) {    // rows through the corner zone
      const py = DEV_RECT.y - yOff + DEV_R;                          // above the top edge region
      let prev = null;
      for (let px = cxP + ihX - 15; px <= cxP + ihX + 40; px += 0.5) {
        const d = paneFieldMirror(plan, 0, px, py);
        if (prev !== null) {
          assert.ok(Math.abs(d - prev) < 1.5, `step at (${px.toFixed(1)},${py.toFixed(1)}): ${prev.toFixed(2)} → ${d.toFixed(2)}`);
        }
        prev = d;
      }
    }
  });

  test('short-pane seam (seal pass-2 MED): a smooth vertical shear on a 7.4r-tall pane leaves no rim-straddling step [kill: min-ih-clamp]', () => {
    // The measured regression class: on short panes the pass-1 min(ih) clamp choked the blend
    // on BOTH axes and the interior-Voronoï corner tear re-appeared (worst VISIBLE field step
    // 10.6 px at δ/r = 2.2 vs 0.5 healthy — measured on this exact fixture). The v3 clamp
    // (max(ih) + coverage guard) restores the full visibility reach. The ring is a smooth
    // VERTICAL SHEAR (δ varies along the edges — a uniform ring hides the defect: both corner
    // windows then agree everywhere). The judge counts only RIM-STRADDLING steps (|d| ≤ 12):
    // deep-interior Voronoï jumps are invisible (nothing paints there).
    // (h ≤ 6.8r with δ > ihY is the FOLD regime — a displaced edge rim crosses the pane's
    //  midline and the PRE-EXISTING 1D mid-edge param jump shows; out of corner-2D's scope,
    //  documented in DESIGN-corner-2d-impl.md §6 R11. This geometry stays above it.)
    const rect = { x: 100, y: 100, w: 260, h: 74 };                  // h = 7.4·r, dpr 1
    const A = 22;                                                    // δ/r = 2.2, the field regime
    const restX = arr(), restY = arr(), nx = arr(), ny = arr();
    ringRestPositions(rect, 10, N, restX, restY);
    ringRestNormals(rect, 10, N, nx, ny);
    const cy0 = rect.y + rect.h / 2;
    const px2 = arr(), py2 = arr();
    for (let i = 0; i < N; i++) {
      const dd = A * ((cy0 - restY[i]) / (rect.h / 2));
      px2[i] = restX[i] + dd * nx[i];
      py2[i] = restY[i] + dd * ny[i];
    }
    const ring = new Float32Array(2 * N);
    packRingDeltas(px2, py2, restX, restY, nx, ny, ringPerimeter(rect, 10), ring);
    const plan = planFrame(frameIn({ dpr: 1, panes: [paneIn({ rect, radius: 10, ring })] }), noTex);
    assert.ok(plan.panesF32[PANE_OFF.cornerMask] > 0, 'flagged (control)');
    const x1 = rect.x + rect.w;
    let worstStep = 0;
    const consider = (d, prev) => {
      if (prev !== null && Math.min(Math.abs(prev), Math.abs(d)) <= 12 && Math.abs(d - prev) > worstStep) worstStep = Math.abs(d - prev);
    };
    for (let py = rect.y - 14; py <= rect.y + rect.h + 14; py += 1) {
      let prev = null;
      for (let px = x1 - 50; px <= x1 + 35; px += 0.5) {
        const d = paneFieldMirror(plan, 0, px, py);
        consider(d, prev);
        prev = d;
      }
    }
    for (let px = x1 - 50; px <= x1 + 35; px += 1) {
      let prev = null;
      for (let py = rect.y - 14; py <= rect.y + rect.h + 14; py += 0.5) {
        const d = paneFieldMirror(plan, 0, px, py);
        consider(d, prev);
        prev = d;
      }
    }
    assert.ok(worstStep < 1.5, `no rim-straddling step on the short shear pane (worst ${worstStep.toFixed(2)} px per 0.5 px; the min-ih mutant measures 10.6)`);
  });

  test('lane pairing (seal pass-3 MED): a REAL asymmetric corner drag + midline crossing stays continuous [kill: no-lane-pairing]', () => {
    // The pass-3 scenario, reproduced with the REAL soft-body (pure + deterministic — the L6
    // harness loop): short pane, SW-corner grab, up-left fling. At mid-drag the SW window is
    // hot while NW is cold, and cornerMargin > ihY ⇒ the exact domain spans the horizontal
    // midline. Without pairing, the exact contribution drops lane 63→0 in one fragment step
    // ON the rim (pass 3 measured 3.56 px — above the 2.5 px bar). With pairing, both sides
    // take the exact path and their windows overlap on the shared edge.
    const rect0 = { x: 100, y: 100, w: 364, h: 105 };                // h = 7.5·r, dpr 1
    const R = 14;
    const grip = { x: rect0.x + 8, y: rect0.y + rect0.h - 8 };       // SW corner grab
    const body = createSoftBody({ rect: rect0, cornerRadius: R, pointCount: N });
    const restX = arr(), restY = arr(), nx = arr(), ny = arr();
    ringRestPositions(rect0, R, N, restX, restY);
    let anchor = 0, bestD = Infinity;
    for (let i = 0; i < N; i++) {
      const dx = restX[i] - grip.x, dy = restY[i] - grip.y;
      if (dx * dx + dy * dy < bestD) { bestD = dx * dx + dy * dy; anchor = i; }
    }
    const pins = [];
    for (let k = -GRAB_PIN_SPAN; k <= GRAB_PIN_SPAN; k++) pins.push((anchor + k + N) % N);
    const anchorX = restX[anchor], anchorY = restY[anchor];          // frozen: packNow reuses restX/restY
    body.grab(pins, anchor, anchorX, anchorY, 0);
    const rect = { ...rect0 };
    const V = { x: -520, y: -190 };                                  // the fling, px/s
    const ring = new Float32Array(2 * N);
    const interleaved = new Float64Array(2 * N);
    const px2 = arr(), py2 = arr();
    const STEP = 1000 / 120;
    const packNow = (out) => {
      ringRestPositions(rect, R, N, restX, restY);
      ringRestNormals(rect, R, N, nx, ny);
      body.writeRenderPositions(interleaved, bodyT);
      for (let i = 0; i < N; i++) { px2[i] = interleaved[2 * i]; py2[i] = interleaved[2 * i + 1]; }
      packRingDeltas(px2, py2, restX, restY, nx, ny, ringPerimeter(rect, R), out);
    };
    let bodyT = 0;
    let ringEarly = null;                                            // step 6: NW hot, SW cold — the
    let rectEarly = null;                                            // asymmetric-pair crossing moment
    for (let s = 1; s <= 60; s++) {                                  // 0.5 s of violent drag
      bodyT = s * STEP;
      body.movePointer(anchorX + (V.x * bodyT) / 1000, anchorY + (V.y * bodyT) / 1000, bodyT);
      rect.x = rect0.x + (V.x * bodyT) / 1000;
      rect.y = rect0.y + (V.y * bodyT) / 1000;
      body.setRest(rect, R, bodyT);
      body.step(STEP);
      if (s === 6) {
        ringEarly = new Float32Array(2 * N);
        packNow(ringEarly);
        rectEarly = { ...rect };
      }
    }
    packNow(ring);
    let maxAbs = 0;
    for (let i = 0; i < N; i++) maxAbs = Math.max(maxAbs, Math.abs(ring[2 * i]));
    assert.ok(maxAbs / R > 1.6 && maxAbs / R < 3.2, `the drag reaches the field regime (δ/r = ${(maxAbs / R).toFixed(2)})`);

    const pane = { paneId: 'p', rect: { x: 0, y: 0, w: rect.w, h: rect.h }, radius: R, band: 16, ring, mode: 'band' };
    pane.rect = { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
    const plan = planFrame(frameIn({ dpr: 1, panes: [pane] }), noTex);
    const mask = plan.panesF32[PANE_OFF.cornerMask] >>> 0;
    const lanes = [mask & 63, (mask >>> 6) & 63, (mask >>> 12) & 63, (mask >>> 18) & 63];
    assert.ok(plan.panesF32[PANE_OFF.cornerMargin] > rect.h / 2 - R, 'the margin crosses the horizontal midline (control)');
    assert.equal(lanes[0], lanes[1], 'NE/SE paired across the crossed midline');
    assert.equal(lanes[3], lanes[2], 'NW/SW paired across the crossed midline');
    // field continuity across the midline: columns spanning the pane's left half (the deformed
    // side), rim-straddling steps only (deep-interior jumps are invisible)
    const cy = rect.y + rect.h / 2;
    let worstStep = 0;
    for (let x = rect.x - 30; x <= rect.x + 120; x += 2) {
      let prev = null;
      for (let py = cy - 25; py <= cy + 25; py += 0.5) {
        const d = paneFieldMirror(plan, 0, x, py);
        if (prev !== null && Math.min(Math.abs(prev), Math.abs(d)) <= 12 && Math.abs(d - prev) > worstStep) worstStep = Math.abs(d - prev);
        prev = d;
      }
    }
    // measured (deterministic replay): paired = 1.77 (the seam residual over a SHORT shared
    // edge — 2.7 ring vertices of window overlap), unpaired = 3.56 (seal pass 3), product
    // acceptance = 2.5 (the headed probe bar). 2.2 sits between with margin on both sides.
    assert.ok(worstStep < 2.2, `no rim-straddling step at the lane boundary (worst ${worstStep.toFixed(2)}; unpaired measured 3.56 in seal pass 3)`);

    // ── TEMPORAL continuity across the crossing (seal pass-4 MED) ──
    // A hard pairing snapped the paired lane 0→63 the FRAME the margin crossed ihY (measured
    // 6 px rim pop at fixed geometry — the paired tail is densified along the shared edge and
    // carries the hot neighbour's deformation, not the rest contour). The depth ramp makes the
    // paired contribution continuous in the ring state. Use the EARLY drag ring (step 6):
    // there NW is hot and SW is still cold — the asymmetric pair (by step 60 every window is
    // hot and pairing is a no-op, blind to the pop). Sweep amplitude scales that carry the
    // margin across ihY, re-planning per scale (the full CPU path runs each time, per frame),
    // and pin the field's evolution at fixed sentinels on the shared edge near the midline.
    assert.ok(ringEarly !== null, 'early snapshot captured');
    const ihY = rectEarly.h / 2 - R;
    const paneEarly = { paneId: 'p', rect: rectEarly, radius: R, band: 16, ring: ringEarly, mode: 'band' };
    const cyE = rectEarly.y + rectEarly.h / 2;
    const sentinels = [];
    for (const sx of [rectEarly.x - 6, rectEarly.x, rectEarly.x + 6]) {
      for (const sy of [cyE - 4, cyE + 4]) sentinels.push([sx, sy]);
    }
    let crossed = false, asym = false, worstJump = 0;
    let prevD = null, prevMargin = 0;
    for (let s2 = 0.7; s2 <= 1.3001; s2 += 0.02) {
      const scaled = Float32Array.from(ringEarly, (v) => v * s2);
      const p2 = planFrame(frameIn({ dpr: 1, panes: [{ ...paneEarly, ring: scaled }] }), noTex);
      const m2 = p2.panesF32[PANE_OFF.cornerMargin];
      const mk = p2.panesF32[PANE_OFF.cornerMask] >>> 0;
      if (prevMargin > 0 && prevMargin <= ihY && m2 > ihY) {
        crossed = true;
        if (((mk >>> 18) & 63) !== ((mk >>> 12) & 63)) asym = true;   // NW ≠ SW at the crossing
      }
      const ds2 = sentinels.map(([sx, sy]) => paneFieldMirror(p2, 0, sx, sy));
      if (prevD !== null) {
        for (let k2 = 0; k2 < ds2.length; k2++) {
          const jump = Math.abs(ds2[k2] - prevD[k2]);
          if (Math.min(Math.abs(ds2[k2]), Math.abs(prevD[k2])) <= 12 && jump > worstJump) worstJump = jump;
        }
      }
      prevD = ds2;
      prevMargin = m2;
    }
    assert.ok(crossed, 'the amplitude sweep actually carries the margin across ihY (control)');
    assert.ok(asym, 'the pair is ASYMMETRIC at the crossing — the pop-prone configuration (control)');
    assert.ok(worstJump < 2.0, `the crossing is continuous in the ring state (worst sentinel jump ${worstJump.toFixed(2)} per step; hard pairing pops ≥ 2.5)`);
  });

  test('ground truth on the real drag (seal pass-5 MED): dense tails keep the field ≤ 2 px from a fine polyline [kill: coarse-tails]', () => {
    // Pass-5's counter-example, graven: the P3 fixture at frame 9 (margin crossed, all lanes
    // hot). A real ring KINKS at its vertices along the edges; with 4 ds-spaced tail samples
    // the window chord cut 5.2 px inside the true contour ON the rim (where pure 1D was
    // 0.6 px off) — a regression the whole battery missed because no judge compared against
    // a FINE polyline. This one does: ground truth = the same CR interpolant at 4000 samples.
    const rect0 = { x: 100, y: 100, w: 364, h: 105 };
    const R = 14;
    const grip = { x: rect0.x + 8, y: rect0.y + rect0.h - 8 };
    const body = createSoftBody({ rect: rect0, cornerRadius: R, pointCount: N });
    const rX = arr(), rY = arr(), nX = arr(), nY = arr();
    ringRestPositions(rect0, R, N, rX, rY);
    let anchor = 0, bd = Infinity;
    for (let i = 0; i < N; i++) { const dx = rX[i] - grip.x, dy = rY[i] - grip.y; if (dx * dx + dy * dy < bd) { bd = dx * dx + dy * dy; anchor = i; } }
    const pins = [];
    for (let k = -GRAB_PIN_SPAN; k <= GRAB_PIN_SPAN; k++) pins.push((anchor + k + N) % N);
    const ax0 = rX[anchor], ay0 = rY[anchor];
    body.grab(pins, anchor, ax0, ay0, 0);
    const rect = { ...rect0 };
    const V = { x: -520, y: -190 };
    const STEP = 1000 / 120;
    for (let s = 1; s <= 9; s++) {
      const t = s * STEP;
      body.movePointer(ax0 + (V.x * t) / 1000, ay0 + (V.y * t) / 1000, t);
      rect.x = rect0.x + (V.x * t) / 1000;
      rect.y = rect0.y + (V.y * t) / 1000;
      body.setRest(rect, R, t);
      body.step(STEP);
    }
    const ring = new Float32Array(2 * N);
    const inter = new Float64Array(2 * N);
    const px2 = arr(), py2 = arr();
    ringRestPositions(rect, R, N, rX, rY);
    ringRestNormals(rect, R, N, nX, nY);
    body.writeRenderPositions(inter, 9 * STEP);
    for (let i = 0; i < N; i++) { px2[i] = inter[2 * i]; py2[i] = inter[2 * i + 1]; }
    packRingDeltas(px2, py2, rX, rY, nX, nY, ringPerimeter(rect, R), ring);
    const plan = planFrame(frameIn({ dpr: 1, panes: [{ paneId: 'p', rect: { ...rect }, radius: R, band: 16, ring, mode: 'band' }] }), noTex);
    assert.ok(plan.panesF32[PANE_OFF.cornerMargin] > rect.h / 2 - R, 'margin crossed (the counter-example state)');

    // ground truth: the SAME CR interpolant densified to 4000 samples, winding-signed
    const K = 4000;
    const gtx = new Float64Array(K), gty = new Float64Array(K);
    {
      const perim = ringPerimeter(rect, R);
      const fx = new Float64Array(K), fy = new Float64Array(K);
      ringRestPositions(rect, R, K, fx, fy);
      const fnx = new Float64Array(K), fny = new Float64Array(K);
      ringRestNormals(rect, R, K, fnx, fny);
      for (let k = 0; k < K; k++) {
        const s = (perim * k) / K;
        const dd = ringDeltaMirrorD(plan.ringsF32, 0, perim, s, true);
        gtx[k] = fx[k] + dd * fnx[k];
        gty[k] = fy[k] + dd * fny[k];
      }
    }
    const truthAt = (qx, qy) => {
      let best = Infinity;
      for (let k = 0; k < K; k++) { const dx = qx - gtx[k], dy = qy - gty[k]; const d2 = dx * dx + dy * dy; if (d2 < best) best = d2; }
      let par = false;
      for (let k = 0; k < K; k++) {
        const b2 = (k + 1) % K;
        if ((gty[k] > qy) !== (gty[b2] > qy)) { if (qx < gtx[k] + ((qy - gty[k]) / (gty[b2] - gty[k])) * (gtx[b2] - gtx[k])) par = !par; }
      }
      return (par ? -1 : 1) * Math.sqrt(best);
    };

    // the left-edge rim zone across the whole height (midline, kink, joints); the pure-1D
    // control is measured on a mask-stripped COPY (the judge must SEE the method gap)
    const stripped = { ...plan, panesF32: Float32Array.from(plan.panesF32) };
    stripped.panesF32[PANE_OFF.cornerMask] = 0;
    stripped.panesF32[PANE_OFF.foldPack] = 0;   // the fold engages on this fixture too (foldNorm ≈ 0.8) — the control wants PURE 1D
    let worst = 0, worst1D = 0;
    for (let qy = rect.y + 6; qy <= rect.y + rect.h - 6; qy += 2.5) {
      for (let qx = rect.x - 26; qx <= rect.x + 14; qx += 2.5) {
        const t = truthAt(qx, qy);
        if (Math.abs(t) > 12) continue;                              // rim-relevant only
        const err = Math.abs(paneFieldMirror(plan, 0, qx, qy) - t);
        if (err > worst) worst = err;
        const e1 = Math.abs(paneFieldMirror(stripped, 0, qx, qy) - t);
        if (e1 > worst1D) worst1D = e1;
      }
    }
    // measured: dense tails 0.97; coarse (4-sample) tails 5.08; pure 1D 10.66 (the joint).
    assert.ok(worst <= 2.0, `the exact field rides the fine truth (worst ${worst.toFixed(2)}; coarse tails measured 5.08)`);
    assert.ok(worst1D > 6, `control: the judge sees the 1D method gap (${worst1D.toFixed(2)})`);
  });

  test('ground truth at HIGH in-scope δ/r on a LARGE pane, at the ANTIPODE (seal pass-6 MED) [kill: 10-sample-tails]', () => {
    // Pass-6's counter-example, graven: a 500×300 r16 pane (ordinary large chart pane),
    // SW grip, firm UP-LEFT fling (the defect lives in a ≥40° sector of that quadrant —
    // pass 6 measured 2.49-2.78 px across 190°-220° at ~808 px/s) reaches in-scope δ/r 3.7
    // (fold at 8.4). With 10-sample tails the chords near the top-edge↔arc JOINT of the NE
    // antipode were 19.6 px and the field sat 2.6 px off the fine truth — past the 2.5 bar,
    // invisible to the probe (δ/r capped at 2.2) and to the pass-5 judge (grip-side only).
    // Kink sagitta grows with δ, so the tails are sized for the WHOLE in-scope regime now.
    const rect0 = { x: 300, y: 300, w: 500, h: 300 };
    const R = 16;
    const grip = { x: rect0.x + 8, y: rect0.y + rect0.h - 8 };
    const body = createSoftBody({ rect: rect0, cornerRadius: R, pointCount: N });
    const rX = arr(), rY = arr(), nX = arr(), nY = arr();
    ringRestPositions(rect0, R, N, rX, rY);
    let anchor = 0, bd = Infinity;
    for (let i = 0; i < N; i++) { const dx = rX[i] - grip.x, dy = rY[i] - grip.y; if (dx * dx + dy * dy < bd) { bd = dx * dx + dy * dy; anchor = i; } }
    const pins = [];
    for (let k = -GRAB_PIN_SPAN; k <= GRAB_PIN_SPAN; k++) pins.push((anchor + k + N) % N);
    const ax0 = rX[anchor], ay0 = rY[anchor];
    body.grab(pins, anchor, ax0, ay0, 0);
    const rect = { ...rect0 };
    const V = { x: -750, y: -300 };
    const STEP = 1000 / 120;
    for (let s = 1; s <= 19; s++) {
      const t = s * STEP;
      body.movePointer(ax0 + (V.x * t) / 1000, ay0 + (V.y * t) / 1000, t);
      rect.x = rect0.x + (V.x * t) / 1000;
      rect.y = rect0.y + (V.y * t) / 1000;
      body.setRest(rect, R, t);
      body.step(STEP);
    }
    const ring = new Float32Array(2 * N);
    const inter = new Float64Array(2 * N);
    const px2 = arr(), py2 = arr();
    ringRestPositions(rect, R, N, rX, rY);
    ringRestNormals(rect, R, N, nX, nY);
    body.writeRenderPositions(inter, 19 * STEP);
    for (let i = 0; i < N; i++) { px2[i] = inter[2 * i]; py2[i] = inter[2 * i + 1]; }
    packRingDeltas(px2, py2, rX, rY, nX, nY, ringPerimeter(rect, R), ring);
    let maxAbs = 0;
    for (let i = 0; i < N; i++) maxAbs = Math.max(maxAbs, Math.abs(ring[2 * i]));
    assert.ok(maxAbs / R > 3.2 && maxAbs / R < 4.2, `high in-scope regime (δ/r = ${(maxAbs / R).toFixed(2)})`);
    assert.ok(maxAbs < Math.min(rect.w / 2 - R, rect.h / 2 - R), 'strictly below the fold boundary (control)');
    const plan = planFrame(frameIn({ dpr: 1, panes: [{ paneId: 'p', rect: { ...rect }, radius: R, band: 18, ring, mode: 'band' }] }), noTex);

    const K = 6000;
    const gtx = new Float64Array(K), gty = new Float64Array(K);
    {
      const perim = ringPerimeter(rect, R);
      const fx = new Float64Array(K), fy = new Float64Array(K);
      ringRestPositions(rect, R, K, fx, fy);
      const fnx = new Float64Array(K), fny = new Float64Array(K);
      ringRestNormals(rect, R, K, fnx, fny);
      for (let k = 0; k < K; k++) {
        const s = (perim * k) / K;
        const dd = ringDeltaMirrorD(plan.ringsF32, 0, perim, s, true);
        gtx[k] = fx[k] + dd * fnx[k];
        gty[k] = fy[k] + dd * fny[k];
      }
    }
    const truthAt = (qx, qy) => {
      let best = Infinity;
      for (let k = 0; k < K; k++) { const dx = qx - gtx[k], dy = qy - gty[k]; const d2 = dx * dx + dy * dy; if (d2 < best) best = d2; }
      let par = false;
      for (let k = 0; k < K; k++) {
        const b2 = (k + 1) % K;
        if ((gty[k] > qy) !== (gty[b2] > qy)) { if (qx < gtx[k] + ((qy - gty[k]) / (gty[b2] - gty[k])) * (gtx[b2] - gtx[k])) par = !par; }
      }
      return (par ? -1 : 1) * Math.sqrt(best);
    };

    // the NE-antipode rim zone (the corner farthest from the grip — where the tear class lives)
    const nex = rect.x + rect.w - R, ney = rect.y + R;
    let worst = 0;
    for (let qy = ney - 70; qy <= ney + 90; qy += 2) {
      for (let qx = nex - 90; qx <= nex + 70; qx += 2) {
        const t = truthAt(qx, qy);
        if (Math.abs(t) > 12) continue;
        const err = Math.abs(paneFieldMirror(plan, 0, qx, qy) - t);
        if (err > worst) worst = err;
      }
    }
    // measured: 20-sample tails 0.81; 10-sample tails 2.57-2.64 (the pass-6 finding).
    assert.ok(worst <= 2.0, `the antipode joint rides the fine truth at δ/r 3.7 (worst ${worst.toFixed(2)}; 10-sample tails measured 2.6)`);

    // ── the FULLSCREEN pane (seal pass-7 MED): arc sagitta ∝ r_eff, error linear in pane
    // size — the SAME ring/drag scaled ×4 (1920-class pane, r64, realistic band kept) put the
    // arc 2.76 px off with 8 arc samples. 16 arc samples ride the largest in-scope r_eff.
    // TWO regimes judged (design R15): INSIDE the guaranteed envelope (δ ≈ 140) the
    // product bar holds; at the pass-7 counter-example itself (δ = 237, beyond the envelope —
    // raising tail density was REFUSED by the measured GPU cost wall) the field must degrade
    // GRACEFULLY: bounded and ≥ 2× better than pure 1D, until the owner-decided fold
    // follow-up (full-polyline field) covers the large-δ regime wholesale. ──
    const ENV = 140 / 237;                                           // scale INTO the envelope
    const S4 = 4;
    const bigRect = { x: rect.x, y: rect.y, w: rect.w * S4, h: rect.h * S4 };
    const bigRing = Float32Array.from(ring, (v) => v * S4);
    const bigPlan = planFrame(frameIn({ dpr: 1, panes: [{ paneId: 'p', rect: bigRect, radius: R * S4, band: 18, ring: bigRing, mode: 'band' }] }), noTex);
    const KB = 4000;
    const bx = new Float64Array(KB), by = new Float64Array(KB);
    {
      const perim = ringPerimeter(bigRect, R * S4);
      const fx = new Float64Array(KB), fy = new Float64Array(KB);
      ringRestPositions(bigRect, R * S4, KB, fx, fy);
      const fnx = new Float64Array(KB), fny = new Float64Array(KB);
      ringRestNormals(bigRect, R * S4, KB, fnx, fny);
      for (let k = 0; k < KB; k++) {
        const s2 = (perim * k) / KB;
        const dd = ringDeltaMirrorD(bigPlan.ringsF32, 0, perim, s2, true);
        bx[k] = fx[k] + dd * fnx[k];
        by[k] = fy[k] + dd * fny[k];
      }
    }
    const bigTruth = (qx, qy) => {
      let best = Infinity;
      for (let k = 0; k < KB; k++) { const dx = qx - bx[k], dy = qy - by[k]; const d2 = dx * dx + dy * dy; if (d2 < best) best = d2; }
      let par = false;
      for (let k = 0; k < KB; k++) {
        const b2 = (k + 1) % KB;
        if ((by[k] > qy) !== (by[b2] > qy)) { if (qx < bx[k] + ((qy - by[k]) / (by[b2] - by[k])) * (bx[b2] - bx[k])) par = !par; }
      }
      return (par ? -1 : 1) * Math.sqrt(best);
    };
    const sweepBig = (plan2, truth2, stripped2) => {
      const bnex = bigRect.x + bigRect.w - R * S4, bney = bigRect.y + R * S4;
      let w2 = 0, w1D = 0;
      for (let qy = bney - 200; qy <= bney + 280; qy += 6) {
        for (let qx = bnex - 280; qx <= bnex + 200; qx += 6) {
          const t = truth2(qx, qy);
          if (Math.abs(t) > 12) continue;
          const err = Math.abs(paneFieldMirror(plan2, 0, qx, qy) - t);
          if (err > w2) w2 = err;
          if (stripped2) {
            const e1 = Math.abs(paneFieldMirror(stripped2, 0, qx, qy) - t);
            if (e1 > w1D) w1D = e1;
          }
        }
      }
      return { w2, w1D };
    };
    // (a) INSIDE the envelope: the same fullscreen geometry at δ ≈ 170 — the hard product bar
    const envRing = Float32Array.from(bigRing, (v) => v * ENV);
    const envPlan = planFrame(frameIn({ dpr: 1, panes: [{ paneId: 'p', rect: bigRect, radius: R * S4, band: 18, ring: envRing, mode: 'band' }] }), noTex);
    const envTruthPts = (() => {
      const perim = ringPerimeter(bigRect, R * S4);
      const fx = new Float64Array(KB), fy = new Float64Array(KB);
      ringRestPositions(bigRect, R * S4, KB, fx, fy);
      const fnx = new Float64Array(KB), fny = new Float64Array(KB);
      ringRestNormals(bigRect, R * S4, KB, fnx, fny);
      const ex = new Float64Array(KB), ey = new Float64Array(KB);
      for (let k = 0; k < KB; k++) {
        const s2 = (perim * k) / KB;
        const dd = ringDeltaMirrorD(envPlan.ringsF32, 0, perim, s2, true);
        ex[k] = fx[k] + dd * fnx[k];
        ey[k] = fy[k] + dd * fny[k];
      }
      return { ex, ey };
    })();
    const envTruth = (qx, qy) => {
      const { ex, ey } = envTruthPts;
      let best = Infinity;
      for (let k = 0; k < KB; k++) { const dx = qx - ex[k], dy = qy - ey[k]; const d2 = dx * dx + dy * dy; if (d2 < best) best = d2; }
      let par = false;
      for (let k = 0; k < KB; k++) {
        const b2 = (k + 1) % KB;
        if ((ey[k] > qy) !== (ey[b2] > qy)) { if (qx < ex[k] + ((qy - ey[k]) / (ey[b2] - ey[k])) * (ex[b2] - ex[k])) par = !par; }
      }
      return (par ? -1 : 1) * Math.sqrt(best);
    };
    const env = sweepBig(envPlan, envTruth, null);
    assert.ok(env.w2 <= 2.5, `INSIDE the envelope (δ≈140) the fullscreen pane holds the product bar (worst ${env.w2.toFixed(2)})`);
    // (b) AT the pass-7 counter-example (δ = 237, beyond the envelope): graceful degradation
    const strippedBig = { ...bigPlan, panesF32: Float32Array.from(bigPlan.panesF32) };
    strippedBig.panesF32[PANE_OFF.cornerMask] = 0;
    const out = sweepBig(bigPlan, bigTruth, strippedBig);
    assert.ok(out.w2 <= 4.0, `beyond the envelope the field stays bounded (worst ${out.w2.toFixed(2)}; measured 3.21 at the 20/16 grid)`);
    assert.ok(out.w1D >= out.w2 * 2, `and ≥ 2× better than pure 1D (${out.w1D.toFixed(2)} vs ${out.w2.toFixed(2)})`);
  });

  test('R2 in the field: |d − d0| ≤ packed maxDelta over the whole quad (wavy flagged ring, both lookups)', () => {
    const ring = flatRing();
    for (let i = 0; i < N; i++) ring[2 * i] = 11 + 6 * Math.sin((2 * Math.PI * i) / N);   // 5..17 css
    for (const lookup of ['catmull', 'linear']) {
      const plan = planFrame(frameIn({ lookup, panes: [paneIn({ ring })] }), noTex);
      const bound = plan.panesF32[PANE_OFF.maxDelta];
      assert.ok(plan.panesF32[PANE_OFF.cornerMask] > 0, 'flagged (control)');
      const margin = plan.panesF32[PANE_OFF.flags + 3];
      const cx = DEV_RECT.x + DEV_RECT.w / 2, cy = DEV_RECT.y + DEV_RECT.h / 2;
      let worst = 0;
      for (let py = cy - DEV_RECT.h / 2 - margin; py <= cy + DEV_RECT.h / 2 + margin; py += 4) {
        for (let px = cx - DEV_RECT.w / 2 - margin; px <= cx + DEV_RECT.w / 2 + margin; px += 4) {
          const dev = Math.abs(paneFieldMirror(plan, 0, px, py) - d0Of(plan, 0, px, py));
          if (dev > worst) worst = dev;
        }
      }
      assert.ok(worst <= bound + 1e-3, `${lookup}: worst |d − d0| = ${worst.toFixed(3)} vs bound ${bound.toFixed(3)}`);
      assert.ok(worst > bound / 3, `the sweep actually exercises the deformation (${worst.toFixed(3)})`);
    }
  });

  test('window addressing rides ringBase: pane 1 reads ITS OWN windows [kill: wBase-missing-pane-term]', () => {
    const aCss = 12, aDev = 24;
    const calm = paneIn({ paneId: 'calm' });                         // pane 0: no deformation
    const hot = paneIn({ paneId: 'hot', rect: { x: 400, y: 10, w: 300, h: 200 }, ring: uniformRing(aCss) });
    const plan = planFrame(frameIn({ panes: [calm, hot] }), noTex);
    assert.equal(plan.panesF32[0 * PANE_F32 + PANE_OFF.cornerMask], 0);
    assert.ok(plan.panesF32[1 * PANE_F32 + PANE_OFF.cornerMask] > 0);
    // pane 1's NE corner centre (device): rect (800,20,600,400) → (1368, 52)
    const ctr = [800 + 600 - DEV_R, 20 + DEV_R];
    const sagMax = (DEV_R + aDev) * (1 - Math.cos(Math.PI / (4 * (CORNER_ARC_SAMPLES - 1)))) + 0.03;   // the same chord bound
    let checked = 0;
    for (let deg = 10; deg < 90; deg += 8) {
      const th = (deg * Math.PI) / 180;
      const px = ctr[0] + Math.cos(th) * (DEV_R + aDev + 6);
      const py = ctr[1] - Math.sin(th) * (DEV_R + aDev + 6);
      const got = paneFieldMirror(plan, 1, px, py);
      const want = d0Of(plan, 1, px, py) - aDev;
      assert.ok(Math.abs(got - want) < sagMax, `pane-1 probe ${deg}°: got ${got.toFixed(3)} want ${want.toFixed(3)}`);
      checked++;
    }
    assert.ok(checked > 5);
  });

  test('the exact gradient is outward-unit on both sides of the contour (R4 feeds aaWidth from it)', () => {
    const aCss = 12, aDev = 24;
    const plan = planFrame(frameIn({ panes: [paneIn({ ring: uniformRing(aCss) })] }), noTex);
    const wBase = 0;                                                 // pane 0, NE window
    for (const rho of [DEV_R + aDev - 8, DEV_R + aDev + 8]) {        // inside / outside the inflated arc
      const th = Math.PI / 4;
      const px = NE_CTR[0] + Math.cos(th) * rho;
      const py = NE_CTR[1] - Math.sin(th) * rho;
      const g = cornerExactMirror(px, py, DEV_RECT.x + DEV_RECT.w / 2, DEV_RECT.y + DEV_RECT.h / 2, plan.ringPosF32, wBase);
      assert.ok(Math.abs(Math.hypot(g.gx, g.gy) - 1) < 0.01, `unit at ρ=${rho}`);
      // outward = radially away from the corner centre here
      const rx = (px - NE_CTR[0]) / rho, ry = (py - NE_CTR[1]) / rho;
      assert.ok(g.gx * rx + g.gy * ry > 0.98, `outward at ρ=${rho} (dot ${(g.gx * rx + g.gy * ry).toFixed(3)})`);
    }
  });
});

// ── The NECK RECT: the exact-partition proof (no hole, no double rim) ──────────────────────────

/** Round-box SDF, JS mirror of the shader's (the oracle for the containment property). */
function sdRoundBoxJS(px, py, cx, cy, hx, hy, r) {
  const dx = Math.abs(px - cx) - hx + r;
  const dy = Math.abs(py - cy) - hy + r;
  const mx = Math.max(dx, 0), my = Math.max(dy, 0);
  return Math.hypot(mx, my) + Math.min(Math.max(dx, dy), 0) - r;
}

describe('neck rect (the merge partition)', () => {
  const fieldOf = (r) => (x, y) => sdRoundBoxJS(x, y, r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 16);
  const reachOf = (band, k, maxD) => band / 2 + 2 + 1.25 * k + maxD;
  const inNeck = (x, y, nk) => x >= nk.x0 && x <= nk.x1 && y >= nk.y0 && y <= nk.y1;
  const LAYOUTS = [
    { a: { x: 100, y: 100, w: 260, h: 150 }, b: { x: 385, y: 100, w: 260, h: 150 }, k: 20, band: 14, dA: 0, dB: 0 },
    { a: { x: 100, y: 100, w: 260, h: 150 }, b: { x: 385, y: 100, w: 260, h: 150 }, k: 20, band: 14, dA: 15, dB: 15 },   // deformed
    { a: { x: 100, y: 100, w: 200, h: 200 }, b: { x: 100, y: 310, w: 200, h: 200 }, k: 24, band: 16, dA: 8, dB: 0 },     // stacked
    { a: { x: 100, y: 100, w: 200, h: 120 }, b: { x: 260, y: 190, w: 200, h: 120 }, k: 20, band: 14, dA: 5, dB: 5 },     // diagonal / overlapping
    // k = 0 (hard min: NO blending) with a rim-width gap — the double-rim case the partition
    // must still own, and the one a blend-based (rather than rect-based) suppression would miss
    { a: { x: 100, y: 100, w: 200, h: 120 }, b: { x: 308, y: 100, w: 200, h: 120 }, k: 0, band: 14, dA: 0, dB: 0 },
  ];

  test('STEP 1 — the ALGEBRA: a merge can only affect points within R of BOTH rest contours (seeded fuzz, 5 layouts × 40k deformed samples)', () => {
    // The claim the rect rests on: if the smin blends AND we are on the merged rim (or if both
    // panes' own rims light), then |d0A| ≤ R_A and |d0B| ≤ R_B. Checked against REAL per-point
    // deformations drawn inside the packed bounds — the same δ for both predicates, which is what
    // makes it the true affected set (a per-predicate δ would be a different, looser claim).
    let s = 0x5EED;
    const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x80000000;
    for (const L of LAYOUTS) {
      const fA = fieldOf(L.a), fB = fieldOf(L.b);
      const RA = reachOf(L.band, L.k, L.dA), RB = reachOf(L.band, L.k, L.dB);
      const half = L.band / 2 + 2;
      // sample over the two panes' bbox grown by R (+20) — the region the claim is ABOUT; a
      // canvas-wide box would drown a tight layout's affected set in empty space
      const R = Math.max(RA, RB) + 20;
      const bx0 = Math.min(L.a.x, L.b.x) - R, bx1 = Math.max(L.a.x + L.a.w, L.b.x + L.b.w) + R;
      const by0 = Math.min(L.a.y, L.b.y) - R, by1 = Math.max(L.a.y + L.a.h, L.b.y + L.b.h) + R;
      let affected = 0;
      for (let i = 0; i < 40000; i++) {
        const x = bx0 + rnd() * (bx1 - bx0), y = by0 + rnd() * (by1 - by0);
        const d0a = fA(x, y), d0b = fB(x, y);
        const da = d0a - (rnd() * 2 - 1) * L.dA;      // ONE deformation, both predicates
        const db = d0b - (rnd() * 2 - 1) * L.dB;
        const h = L.k > 0 ? Math.max(L.k - Math.abs(da - db), 0) / L.k : 0;
        const dm = Math.min(da, db) - h * h * L.k * 0.25;
        const blends = Math.abs(da - db) < L.k && Math.abs(dm) <= half;
        const bothRims = Math.abs(da) <= L.band / 2 && Math.abs(db) <= L.band / 2;
        if (blends || bothRims) {
          affected++;
          assert.ok(Math.abs(d0a) <= RA + 1e-9 && Math.abs(d0b) <= RB + 1e-9,
            `an affected point escapes the R bound: d0=(${d0a},${d0b}) R=(${RA},${RB}) ${JSON.stringify(L)}`);
        }
      }
      assert.ok(affected > 100, `the layout exercises the affected set (${affected})`);
    }
  });

  test('STEP 2 — the CODE: every point inside the R-bound lands inside neckRect (dense sweep × 5 layouts)', () => {
    for (const L of LAYOUTS) {
      const fA = fieldOf(L.a), fB = fieldOf(L.b);
      const RA = reachOf(L.band, L.k, L.dA), RB = reachOf(L.band, L.k, L.dB);
      const nk = neckRect(L.a, L.dA, L.b, L.dB, L.band, L.k);
      let checked = 0, escapes = 0;
      for (let y = 20; y <= 620; y += 1.5) {
        for (let x = 20; x <= 700; x += 1.5) {
          if (Math.abs(fA(x, y)) <= RA && Math.abs(fB(x, y)) <= RB) {
            checked++;
            if (!inNeck(x, y, nk)) escapes++;
          }
        }
      }
      assert.ok(checked > 300, `the sweep hits the bounded set (${checked})`);
      assert.equal(escapes, 0, `no bounded point escapes the neck rect (${JSON.stringify(L)})`);
    }
  });

  test('sminWeight is C0 at the midline: the JS mirror of the shader form is 0.5 at u=0 (kill: sign-based tear)', () => {
    // the shader now blends the merged normal with w = 0.5 − u/(2k); the sign(u)-based form
    // it replaced returned 0 at u=0 exactly (WGSL sign(0)=0), a ~18% lighting seam down the
    // symmetric median. This pins the closed form + its continuity + its endpoints.
    const w = (u, k) => (k <= 0 || Math.abs(u) >= k ? (u < 0 ? 1 : 0) : 0.5 - u / (2 * k));
    const k = 20;
    assert.equal(w(0, k), 0.5, 'midline blends the two normals equally (was 0 under sign(0)=0)');
    let prev = w(-k, k);
    for (let u = -k + 0.01; u <= k; u += 0.25) {
      const cur = w(u, k);
      assert.ok(Math.abs(cur - prev) < 0.02, `continuous at u=${u}: ${prev}→${cur}`);
      assert.ok(cur >= -1e-9 && cur <= 1 + 1e-9, `w in [0,1] at u=${u}`);
      prev = cur;
    }
    assert.ok(Math.abs(w(-k + 1e-6, k) - 1) < 1e-3, 'w→1 as pane A dominates (dA≪dB)');
    assert.ok(Math.abs(w(k - 1e-6, k)) < 1e-3, 'w→0 as pane B dominates');
    assert.equal(w(0, 0), 0, 'k=0 (hard min) has no blend interval — falls to the base');
  });

  test('planFrame packs the CR-inflated neck (robust to a shell drawn under a different lookup) [kill: neck-uses-frame-crover]', () => {
    // the neck must contain the SHELL's rim, whose overshoot follows the SHELL's lookup — so the
    // neck is sized for the WORST case (CR) regardless of the frame lookup. Under 'linear' the
    // pane margin uses crOver=1 but the neck must still carry CR_OVERSHOOT·maxδ.
    const ring = flatRing();
    ring[2 * 5] = 10;                                 // 10 css → 20 device δ
    const linear = planFrame(frameIn({
      lookup: 'linear',
      panes: [paneIn({ paneId: 'a', ring }), paneIn({ paneId: 'b', rect: { x: 340, y: 10, w: 300, h: 200 }, ring })],
      merges: [{ a: 0, b: 1, k: 20 }],
    }), noTex);
    // the pane's own margin rides crOver=1 (linear)…
    assert.equal(linear.panesF32[PANE_OFF.flags + 3], 16 + 20 + 2);
    // …but its neck carries CR_OVERSHOOT·maxδ (device units: δ 10css→20, band 16css→32, k 20→40)
    const nk = neckRect(
      { x: 40, y: 20, w: 600, h: 400 }, CR_OVERSHOOT * 20,
      { x: 680, y: 20, w: 600, h: 400 }, CR_OVERSHOOT * 20,
      32, 40,
    );
    // discriminant: the un-inflated neck (crOver=1 under linear) would be WIDER by 0.25·20 = 5 px
    const wrong = neckRect({ x: 40, y: 20, w: 600, h: 400 }, 20, { x: 680, y: 20, w: 600, h: 400 }, 20, 32, 40);
    assert.notEqual(nk.x0, wrong.x0, 'the CR inflation actually moves the rect (the mutant would use crOver=1)');
    assert.ok(Math.abs(linear.panesF32[PANE_OFF.neck] - nk.x0) < 1e-3, 'neck.x0 CR-inflated under linear');
    assert.ok(Math.abs(linear.panesF32[PANE_OFF.neck + 2] - nk.x1) < 1e-3, 'neck.x1 CR-inflated under linear');
  });

  test('0-area pane + non-positive band REFUSED (both ⇒ NaN/degenerate windows) [kill: no-dim-guard, no-band-guard]', () => {
    assert.throws(() => planFrame(frameIn({ panes: [paneIn({ rect: { x: 0, y: 0, w: 0, h: 100 } })] }), noTex),
      (e) => e instanceof CompFrameError && /non-positive rect/.test(e.message));
    assert.throws(() => planFrame(frameIn({ panes: [paneIn({ rect: { x: 0, y: 0, w: 100, h: 0 } })] }), noTex), CompFrameError);
    // band ≤ 0 → smoothstep(0,0,·)=NaN at the contour + a negative quad margin (same class)
    assert.throws(() => planFrame(frameIn({ panes: [paneIn({ band: 0 })] }), noTex),
      (e) => e instanceof CompFrameError && /non-positive band/.test(e.message));
    assert.throws(() => planFrame(frameIn({ panes: [paneIn({ band: -5 })] }), noTex), CompFrameError);
    // a 1×1 pane with band 1 is legal (the smallest real pane)
    assert.doesNotThrow(() => planFrame(frameIn({ panes: [paneIn({ rect: { x: 0, y: 0, w: 1, h: 1 }, radius: 0, band: 1 })] }), noTex));
  });

  test('STEP 3 — NOT SLACK on the axis that matters: 4 px tighter across the gap and the partition leaks', () => {
    const L = LAYOUTS[0];
    const fA = fieldOf(L.a), fB = fieldOf(L.b);
    const RA = reachOf(L.band, L.k, L.dA), RB = reachOf(L.band, L.k, L.dB);
    const nk = neckRect(L.a, L.dA, L.b, L.dB, L.band, L.k);
    const tight = { x0: nk.x0 + 4, y0: nk.y0, x1: nk.x1 - 4, y1: nk.y1 };
    let leaks = 0;
    for (let y = 20; y <= 620; y += 1.5) {
      for (let x = 20; x <= 700; x += 1.5) {
        if (Math.abs(fA(x, y)) <= RA && Math.abs(fB(x, y)) <= RB && !inNeck(x, y, tight)) leaks++;
      }
    }
    assert.ok(leaks > 50, `the gap-axis reach is TIGHT — a 4-px shave leaks ${leaks} affected points`);
  });

  test('far-apart panes ⇒ EMPTY neck (the merge is geometrically inert); planFrame packs it per pane', () => {
    const far = neckRect({ x: 0, y: 0, w: 100, h: 100 }, 0, { x: 900, y: 0, w: 100, h: 100 }, 0, 14, 20);
    assert.deepEqual(far, { x0: 0, y0: 0, x1: 0, y1: 0 });

    const plan = planFrame(frameIn({
      panes: [paneIn({ paneId: 'a' }), paneIn({ paneId: 'b', rect: { x: 340, y: 10, w: 300, h: 200 } })],
      merges: [{ a: 0, b: 1, k: 20 }],
    }), noTex);
    const nk = neckRect({ x: 40, y: 20, w: 600, h: 400 }, 0, { x: 680, y: 20, w: 600, h: 400 }, 0, 32, 40);
    for (const i of [0, 1]) {
      const o = i * PANE_F32 + PANE_OFF.neck;
      assert.ok(Math.abs(plan.panesF32[o] - nk.x0) < 1e-3, `pane ${i} neck.x0`);
      assert.ok(Math.abs(plan.panesF32[o + 2] - nk.x1) < 1e-3, `pane ${i} neck.x1`);
    }
    assert.ok(plan.panesF32[PANE_OFF.neck + 2] > plan.panesF32[PANE_OFF.neck], 'non-empty for a real pair');
    // an UNMERGED pane's neck stays empty ⇒ it always owns its rim
    const solo = planFrame(frameIn(), noTex);
    for (let c = 0; c < 4; c++) assert.equal(solo.panesF32[PANE_OFF.neck + c], 0);
  });
});

// ── The perimeter-walk ORACLE (the packed constants ⇄ the sealed soft-body walk) ───────────────

/** The WGSL `perimeterParam`, mirrored in JS against the PACKED PaneGeom floats. It is the
 *  oracle for the walk constants planFrame now precomputes: feed it the sealed soft-body's own
 *  rest samples and it must give their arc length back. A wrong offset, a swapped walkA/walkB
 *  lane or a bad ih shifts the result by tens of px — nothing here is fitted, it is a
 *  round-trip against an independent (sealed) parametrization. */
function perimeterParamMirror(f, o, px, py) {
  const cx = f[o + PANE_OFF.center], cy = f[o + PANE_OFF.center + 1];
  const hx = f[o + PANE_OFF.halfSize], hy = f[o + PANE_OFF.halfSize + 1];
  const r = f[o + PANE_OFF.radius];
  const ihx = f[o + PANE_OFF.walkA], ihy = f[o + PANE_OFF.walkA + 1];
  const offR = f[o + PANE_OFF.walkA + 2], offSE = f[o + PANE_OFF.walkA + 3];
  const offB = f[o + PANE_OFF.walkB], offSW = f[o + PANE_OFF.walkB + 1];
  const offL = f[o + PANE_OFF.walkB + 2], offNW = f[o + PANE_OFF.walkB + 3];
  const offNE = 2 * ihx;
  const qx = px - cx, qy = py - cy;
  const H = Math.PI / 2;
  const inX = Math.abs(qx) <= ihx;
  const inY = Math.abs(qy) <= ihy;
  if (inX && inY) {
    const dR = hx - qx, dL = hx + qx, dT = hy + qy, dB = hy - qy;
    const m = Math.min(Math.min(dR, dL), Math.min(dT, dB));
    if (m === dT) return qx + ihx;
    if (m === dR) return offR + (qy + ihy);
    if (m === dB) return offB + (ihx - qx);
    return offL + (ihy - qy);
  }
  if (inX) return qy < 0 ? qx + ihx : offB + (ihx - qx);
  if (inY) return qx > 0 ? offR + (qy + ihy) : offL + (ihy - qy);
  const kx = Math.max(-ihx, Math.min(ihx, qx));
  const ky = Math.max(-ihy, Math.min(ihy, qy));
  const t = Math.atan2(qy - ky, qx - kx);
  const cl = (a) => Math.max(0, Math.min(H, a));
  if (qx > 0 && qy < 0) return offNE + cl(t + H) * r;
  if (qx > 0 && qy > 0) return offSE + cl(t) * r;
  if (qx < 0 && qy > 0) return offSW + cl(t - H) * r;
  return offNW + cl(t + Math.PI) * r;
}

describe('perimeter walk oracle', () => {
  test('round-trip: perimeterParam(restRing(s)) ≡ s at 997 stations × 6 geometries (incl. degenerate)', () => {
    const cases = [
      { rect: { x: 20, y: 10, w: 300, h: 200 }, radius: 16, dpr: 1 },
      { rect: { x: 0, y: 0, w: 300, h: 200 }, radius: 16, dpr: 2 },       // device scaling
      { rect: { x: 5, y: 5, w: 200, h: 200 }, radius: 100, dpr: 1 },      // full circle (both edges 0)
      { rect: { x: 0, y: 0, w: 40, h: 300 }, radius: 20, dpr: 1 },        // degenerate edgeW = 0
      { rect: { x: 0, y: 0, w: 300, h: 40 }, radius: 20, dpr: 1.5 },      // degenerate edgeH = 0
      { rect: { x: 0, y: 0, w: 100, h: 60 }, radius: 0, dpr: 2 },         // sharp rect (no arcs)
    ];
    const M = 997;                                     // coprime with the walk's 8 segments
    for (const c of cases) {
      const plan = planFrame(frameIn({ dpr: c.dpr, panes: [paneIn({ rect: c.rect, radius: c.radius })] }), noTex);
      const f = plan.panesF32;
      const perim = f[PANE_OFF.perim];
      const devRect = { x: c.rect.x * c.dpr, y: c.rect.y * c.dpr, w: c.rect.w * c.dpr, h: c.rect.h * c.dpr };
      const devR = Math.max(0, Math.min(c.radius * c.dpr, devRect.w / 2, devRect.h / 2));
      const rx = new Float64Array(M), ry = new Float64Array(M);
      ringRestPositions(devRect, devR, M, rx, ry);     // the SEALED walk: station i sits at s = perim·i/M
      for (let i = 0; i < M; i++) {
        const s = (perim * i) / M;
        const got = perimeterParamMirror(f, 0, rx[i], ry[i]);
        const err = Math.min(Math.abs(got - s), Math.abs(got - s + perim), Math.abs(got - s - perim));
        assert.ok(err < 1e-2, `station ${i}: s=${s} got=${got} err=${err} (${JSON.stringify(c)})`);
      }
    }
  });

  test('the oracle BITES: a shifted walk lane is caught (mutation control)', () => {
    const plan = planFrame(frameIn({ panes: [paneIn()] }), noTex);
    const f = Float32Array.from(plan.panesF32);
    f[PANE_OFF.walkB] += 3;                            // offB shifted by 3 device px
    const perim = f[PANE_OFF.perim];
    const devRect = { x: 40, y: 20, w: 600, h: 400 };
    const rx = new Float64Array(128), ry = new Float64Array(128);
    ringRestPositions(devRect, 32, 128, rx, ry);
    let worst = 0;
    for (let i = 0; i < 128; i++) {
      const s = (perim * i) / 128;
      const got = perimeterParamMirror(f, 0, rx[i], ry[i]);
      worst = Math.max(worst, Math.min(Math.abs(got - s), Math.abs(got - s + perim), Math.abs(got - s - perim)));
    }
    assert.ok(worst > 2, `a 3-px lane shift must show up (worst ${worst})`);
  });
});

// ── WGSL ⇄ packer layout pin ───────────────────────────────────────────────────────────────────

describe('WGSL struct ⇄ CPU packer coherence', () => {
  test('PaneGeom field ORDER in the one WGSL source matches PANE_OFF; strides match', () => {
    const m = SKIN_STRUCTS_SRC.match(/struct PaneGeom \{([^}]+)\}/);
    assert.ok(m, 'PaneGeom struct found in the WGSL source');
    const fields = [...m[1].matchAll(/^\s*(\w+):\s*(vec2f|vec4f|f32),/gm)].map((f) => [f[1], f[2]]);
    const F32 = { f32: 1, vec2f: 2, vec4f: 4 };
    // WGSL storage alignment: vec2f→8, vec4f→16, f32→4 — recompute offsets and compare
    let off = 0;
    const offsets = {};
    for (const [name, ty] of fields) {
      const align = { f32: 1, vec2f: 2, vec4f: 4 }[ty];
      off = Math.ceil(off / align) * align;
      offsets[name] = off;
      off += F32[ty];
    }
    const stride = Math.ceil(off / 4) * 4;             // struct align 16 (vec4f member)
    assert.equal(stride, PANE_F32, 'PaneGeom stride == PANE_F32');
    assert.deepEqual(offsets, {
      center: PANE_OFF.center, halfSize: PANE_OFF.halfSize, radius: PANE_OFF.radius,
      band: PANE_OFF.band, perim: PANE_OFF.perim, ringBase: PANE_OFF.ringBase,
      flags: PANE_OFF.flags, shadow: PANE_OFF.shadow, rimColor: PANE_OFF.rimColor,
      matColor: PANE_OFF.matColor, matLine: PANE_OFF.matLine,
      walkA: PANE_OFF.walkA, walkB: PANE_OFF.walkB, maxDelta: PANE_OFF.maxDelta,
      cornerMask: PANE_OFF.cornerMask, cornerMargin: PANE_OFF.cornerMargin, foldPack: PANE_OFF.foldPack,
      neck: PANE_OFF.neck, extra: PANE_OFF.extra,
    });
  });

  test('maxDelta is the CR-INFLATED bound the fragment early-outs ride [kill: bound-under-inflated]', () => {
    const ring = flatRing();
    ring[2 * 9] = -7;                                // a negative δ counts by magnitude — kept
    ring[2 * 3] = 4;                                 // UNDER the corner-2D threshold (8 css) so
                                                     // this pins the pure CR factor; the +1 px
                                                     // flagged bump has its own bilateral test
    const boundOf = (lookup) => planFrame(frameIn({ lookup, panes: [paneIn({ ring })] }), noTex).panesF32[PANE_OFF.maxDelta];
    assert.equal(boundOf('linear'), 14);             // max|δ| = 7 css → 14 device
    assert.equal(boundOf('catmull'), CR_OVERSHOOT * 14);
    // the guard's soundness rests on |d − d0| ≤ maxDelta: the margin must therefore ALWAYS be
    // maxDelta beyond the outer reach (the fragment's single-compare early-out reads it that way)
    const plan = planFrame(frameIn({ panes: [paneIn({ ring, shadowZ: 0.7 })] }), noTex);
    const f = plan.panesF32;
    const sh = shadowParams(0.7);
    const outerReach = f[PANE_OFF.band] / 2 + 2 + (Math.hypot(sh.offX, sh.offY) + 3 * sh.sigma) * 2;
    assert.ok(Math.abs((f[PANE_OFF.flags + 3] - f[PANE_OFF.maxDelta]) - outerReach) < 1e-4,
      'margin − maxDelta must equal the outer reach (band/2 + AA + shadow extent)');
  });

  test('Shell and BoxInst strides match SHELL_F32/BOX_F32; FrameU carries invGrid', () => {
    const shell = SKIN_STRUCTS_SRC.match(/struct Shell \{([^}]+)\}/);
    assert.ok(shell);
    // ORDER, not a count (seal L1-P1): the packer writes shellsF32 = [a, b, k·dpr, 0] — a
    // k↔_pad reorder makes the GPU read k from the always-zero pad slot: every merge becomes a
    // silent hard-min() (the §12 meniscus dies) with the count still 4.
    const shellOff = {};
    let so = 0;
    for (const m of shell[1].matchAll(/(\w+):\s*f32,/g)) { shellOff[m[1]] = so; so += 1; }
    assert.equal(so, SHELL_F32, 'Shell stride == SHELL_F32');
    assert.deepEqual(shellOff, { a: 0, b: 1, k: 2, _pad: 3 }, 'Shell field ORDER matches the packer');
    const box = SKIN_STRUCTS_SRC.match(/struct BoxInst \{([^}]+)\}/);
    assert.ok(box);
    // ORDER+offsets, not a count (review L1-F2): the packer writes io+0 dstOrigin, io+2 size,
    // io+4 srcOrigin, io+6 scale(+pad) — a dstOrigin↔srcOrigin (or size↔scalePad) swap must die
    // HERE in node, not in the opt-in headed battery (same pattern as the PaneGeom pin above).
    const boxOff = {};
    let bo = 0;
    for (const m of box[1].matchAll(/(\w+):\s*vec2f,/g)) { boxOff[m[1]] = bo; bo += 2; }
    assert.equal(bo, BOX_F32, 'BoxInst stride == BOX_F32');
    assert.deepEqual(boxOff, { dstOrigin: 0, size: 2, srcOrigin: 4, scalePad: 6 });
    const frame = SKIN_STRUCTS_SRC.match(/struct FrameU \{([^}]+)\}/);
    assert.ok(frame);
    assert.match(frame[1], /invGrid:\s*f32,/, 'the dpr-corrected grid period rides FrameU');
  });

  test('RING_N is pinned between the WGSL source and the TS constant [kill: ring-size-drift]', () => {
    const m = SKIN_STRUCTS_SRC.match(/const RING_N: u32 = (\d+)u;/);
    assert.ok(m, 'RING_N is declared in the layout block (a silent drift corrupts every ring stride)');
    assert.equal(Number(m[1]), RING_N);
  });

  test('CORNER_SAMPLES is pinned the same way [kill: window-stride-drift]', () => {
    const m = SKIN_STRUCTS_SRC.match(/const CORNER_SAMPLES: u32 = (\d+)u;/);
    assert.ok(m, 'CORNER_SAMPLES is declared in the layout block (a drift shears every ringPos window)');
    assert.equal(Number(m[1]), CORNER_SAMPLES);
    assert.equal(CORNER_WINDOW_F32, 4 * CORNER_SAMPLES * 2, 'the plan stride is 4 windows of vec2');
  });

  test('FOLD_SAMPLES_MAX is pinned the same way [kill: fold-stride-drift]', () => {
    // pass-2 MED: a TS/WGSL divergence desyncs PANE_RING_VEC2 vs PANE_RING_F32/2 and SHEARS
    // every ringPos window (corners AND fold) of every pane index ≥ 1 — silent multi-pane
    // corruption only the opt-in headed battery would catch. Same pin family as RING_N.
    const m = SKIN_STRUCTS_SRC.match(/const FOLD_SAMPLES_MAX: u32 = (\d+)u;/);
    assert.ok(m, 'FOLD_SAMPLES_MAX is declared in the layout block');
    assert.equal(Number(m[1]), FOLD_SAMPLES_MAX);
    assert.equal(PANE_RING_F32, CORNER_WINDOW_F32 + FOLD_SAMPLES_MAX * 2, 'the pane ring stride is corners + fold');
  });
});

// ── S2 (P4-depth): the CompPane.opacity rider — packing, validation, draw-skip, WGSL pins ─────
// The design contract (DESIGN-p4-depth.md §2): ONE layout bump 44 → 48 (extra vec4 at 44,
// x = opacity, yzw reserved palier 5), a global premultiplied multiplier on the whole fragment
// output (skin, glass2b, shell — blended by the smin weight — and boxes via scalePad.y),
// planFrame-validated [0, 1]. Opacity 1 must be a BYTE-IDENTITY (the l6 goldens must not move).

describe('S2 opacity rider — packing + validation + draw skip', () => {
  test('packing: absent → extra = (1,0,0,0); explicit rides fround; boundaries 0/1 accepted', () => {
    const def = planFrame(frameIn(), noTex).panesF32;
    assert.equal(def[PANE_OFF.extra], 1);
    assert.equal(def[PANE_OFF.extra + 1], 0);
    assert.equal(def[PANE_OFF.extra + 2], 0);
    assert.equal(def[PANE_OFF.extra + 3], 0);
    const f = planFrame(frameIn({ panes: [paneIn({ opacity: 0.37 })] }), noTex).panesF32;
    assert.equal(f[PANE_OFF.extra], Math.fround(0.37));
    assert.equal(planFrame(frameIn({ panes: [paneIn({ opacity: 1 })] }), noTex).panesF32[PANE_OFF.extra], 1);
    assert.equal(planFrame(frameIn({ panes: [paneIn({ opacity: 0, mode: 'filled' })] }), noTex).panesF32[PANE_OFF.extra], 0);
  });

  test('explicit opacity 1 is plan-IDENTICAL to absent (the l6 byte-golden precondition)', () => {
    const a = planFrame(frameIn({ panes: [paneIn()] }), noTex);
    const b = planFrame(frameIn({ panes: [paneIn({ opacity: 1 })] }), noTex);
    assert.deepEqual(b.panesF32, a.panesF32);
    assert.deepEqual(b.draws, a.draws);
  });

  test('validation matrix: outside [0,1] and non-finite refuse loud; in-range passes', () => {
    for (const bad of [-0.001, 1.001, -1, 2, NaN, Infinity, -Infinity]) {
      assert.throws(
        () => planFrame(frameIn({ panes: [paneIn({ opacity: bad })] }), noTex),
        CompFrameError, `opacity ${bad} must refuse`,
      );
    }
    for (const ok of [0, 0.001, 0.5, 0.999, 1, undefined]) {
      assert.doesNotThrow(() => planFrame(frameIn({ panes: [paneIn({ opacity: ok })] }), noTex));
    }
  });

  test('boxes fade WITH their pane: scalePad.y carries the opacity (default 1)', () => {
    const panes = [paneIn({ mode: 'filled', tex: 7, opacity: 0.6 })];
    const plan = planFrame(frameIn({ panes }), (id) => (id === 7 ? texEntry() : null));
    assert.equal(plan.boxes.length, 1);
    const inst = plan.boxes[0].instF32;
    for (let b = 0; b < plan.boxes[0].count; b++) {
      assert.equal(inst[b * BOX_F32 + 7], Math.fround(0.6), `box ${b} scalePad.y`);
    }
    const defPlan = planFrame(frameIn({ panes: [paneIn({ mode: 'filled', tex: 7 })] }), () => texEntry());
    assert.equal(defPlan.boxes[0].instF32[7], 1, 'default opacity 1 rides the boxes too');
  });

  test('opacity EXACTLY 0 skips the pane draws (skin + boxes); 0.001 does not; arrays keep the pane', () => {
    const panes = [
      paneIn({ paneId: 'gone', mode: 'filled', tex: 7, opacity: 0 }),
      paneIn({ paneId: 'live', rect: { x: 400, y: 10, w: 300, h: 200 } }),
    ];
    const plan = planFrame(frameIn({ panes }), () => texEntry());
    assert.deepEqual(plan.draws, [{ kind: 'skin', pane: 1 }], 'only the live pane draws');
    assert.equal(plan.boxes.length, 0, 'no box stream was built for the invisible pane');
    assert.equal(plan.panesF32.length, 2 * PANE_F32, 'the pane STAYS in the arrays (indices stable)');
    assert.equal(plan.panesF32[PANE_OFF.extra], 0);
    // barely-visible is NOT skipped — the cutoff is exactly 0 (a premultiplied-zero no-op)
    const eps = planFrame(frameIn({ panes: [paneIn({ opacity: 0.001 })] }), noTex);
    assert.deepEqual(eps.draws, [{ kind: 'skin', pane: 0 }]);
  });

  test('a glass2b pane at opacity 0 is skipped too (no splice, no blur chain for nothing)', () => {
    const panes = [paneIn({ mode: 'filled', backdrop: 'below', opacity: 0 })];
    const plan = planFrame(frameIn({ panes }), noTex);
    assert.deepEqual(plan.draws, []);
  });

  test('merge partner at opacity 0: the SHELL still draws (its rim fades continuously instead)', () => {
    const panes = [
      paneIn({ paneId: 'a', opacity: 0 }),
      paneIn({ paneId: 'b', rect: { x: 330, y: 10, w: 300, h: 200 } }),
    ];
    const plan = planFrame(frameIn({ panes, merges: [{ a: 0, b: 1, k: 16 }] }), noTex);
    assert.deepEqual(plan.draws, [{ kind: 'skin', pane: 1 }, { kind: 'shell', shell: 0 }]);
  });

  test('WGSL pins: every fragment output rides the opacity (skin/glass2b × g.extra.x, shell × smin-blended, boxes × scalePad.y)', () => {
    assert.match(SKIN_WGSL, /return composeSkin\(p, g, fk, grad, matRgb, matA0\) \* g\.extra\.x;/);
    assert.match(SKIN_GLASS2B_WGSL, /return composeSkin\(p, g, fk, grad, frost, 1\.0\) \* g\.extra\.x;/);
    assert.match(SKIN_SHELL_WGSL, /\* mix\(gb\.extra\.x, ga\.extra\.x, w\);/);
    assert.match(SKIN_BOXES_WGSL, /return textureLoad\(contentTex, texel, 0\) \* b\.scalePad\.y;/);
  });
});

describe('S2 contentScale rider — the gel sheet capture-scaling lane', () => {
  test('validation: (0,1] accepted; 0, negative, >1, NaN, Inf refuse loud', () => {
    for (const bad of [0, -0.5, 1.001, 2, NaN, Infinity]) {
      assert.throws(
        () => planFrame(frameIn({ panes: [paneIn({ contentScale: bad })] }), noTex),
        CompFrameError, `contentScale ${bad} must refuse`,
      );
    }
    for (const ok of [0.001, 0.5, 0.96, 1, undefined]) {
      assert.doesNotThrow(() => planFrame(frameIn({ panes: [paneIn({ contentScale: ok })] }), noTex));
    }
  });

  test('contentScale 1 (and absent) is byte-identical to the sealed rigid path', () => {
    const mk = (extra) => planFrame(
      frameIn({ panes: [paneIn({ mode: 'filled', tex: 7, ...extra })] }),
      () => texEntry({ scale: 0.5 }),
    );
    const rigid = mk({});
    const one = mk({ contentScale: 1 });
    assert.deepEqual(one.boxes[0].instF32, rigid.boxes[0].instF32);
    assert.deepEqual(one.panesF32, rigid.panesF32);
  });

  test('scaled boxes: dst scales about the pane origin, src window is EXACT (scale/cs compensation)', () => {
    // pane rect 300×200 css @dpr 2 → 600×400 dev; sheet shrunk to cs = 0.96 ⇒ rect 288×192 css
    const cs = 0.96;
    const panes = [paneIn({
      mode: 'filled', tex: 7, contentScale: cs,
      rect: { x: 20, y: 10, w: 300 * cs, h: 200 * cs },
    })];
    const plan = planFrame(frameIn({ panes }), () => texEntry({ scale: 0.5 }));
    assert.equal(plan.boxes.length, 1, 'the dims gate matched the capture through rect / cs');
    const i0 = plan.boxes[0].instF32;
    // dst = pane device origin + rectDev·cs; size = rectDev size·cs
    assert.ok(Math.abs(i0[0] - (40 + 10 * cs)) < 1e-4, 'dst x');
    assert.ok(Math.abs(i0[1] - (20 + 10 * cs)) < 1e-4, 'dst y');
    assert.ok(Math.abs(i0[2] - 100 * cs) < 1e-4, 'dst w');
    assert.ok(Math.abs(i0[3] - 40 * cs) < 1e-4, 'dst h');
    // src origin UNCHANGED (capture texels); sampling scale compensates
    assert.equal(i0[4], 5);
    assert.equal(i0[5], 5);
    assert.ok(Math.abs(i0[6] - 0.5 / cs) < 1e-7, 'scalePad.x = e.scale / cs');
    // EXACTNESS: the shader's texel at the box's far corner reads the box's LAST texel —
    // (dst + size − dst)·(scale/cs) + srcOrigin = rectDev.w·e.scale + srcOrigin, cs-independent
    const farTexel = i0[2] * i0[6] + i0[4];
    assert.ok(Math.abs(farTexel - (100 * 0.5 + 5)) < 1e-4, 'texel window is cs-invariant');
  });

  test('dims gate under scale: a capture NOT matching rect/cs still skips (never stretch)', () => {
    const panes = [paneIn({
      mode: 'filled', tex: 7, contentScale: 0.96,
      rect: { x: 20, y: 10, w: 300, h: 200 },      // NOT shrunk — capture 600×400 ≠ 625×417
    })];
    const plan = planFrame(frameIn({ panes }), () => texEntry());
    assert.deepEqual(plan.boxesSkipped, ['p1']);
    assert.equal(plan.boxes.length, 0);
  });

  test('gel-sheet composite: opacity + contentScale + shadow ride ONE pane coherently', () => {
    const cs = 1 - 0.04 * 0.5;                     // mid-gel shrink
    const panes = [paneIn({
      mode: 'filled', tex: 7, contentScale: cs, opacity: 0.5, shadowZ: 0.5,
      rect: { x: 20, y: 10, w: 300 * cs, h: 200 * cs },
    })];
    const plan = planFrame(frameIn({ panes }), () => texEntry());
    assert.equal(plan.panesF32[PANE_OFF.extra], Math.fround(0.5));
    assert.ok(plan.panesF32[PANE_OFF.shadow + 3] > 0, 'shadow alpha rides');
    assert.equal(plan.boxes.length, 1);
    assert.equal(plan.boxes[0].instF32[7], Math.fround(0.5), 'boxes carry the pane opacity');
    assert.deepEqual(plan.draws.map((d) => d.kind), ['skin', 'boxes']);
  });
});

// ── S3 (P4-depth): backdrop 'below' | 'chart' + the §16.1 rung-1 mask ─────────────────────────

describe('S3 backdrop kind + maskGrade2b', () => {
  test("both backdrop kinds plan as 'glass2b' draws; absent plans as 'skin'", () => {
    for (const kind of ['below', 'chart']) {
      const plan = planFrame(frameIn({ panes: [paneIn({ mode: 'filled', backdrop: kind })] }), noTex);
      assert.deepEqual(plan.draws, [{ kind: 'glass2b', pane: 0 }], `backdrop '${kind}'`);
    }
    const plain = planFrame(frameIn(), noTex);
    assert.deepEqual(plain.draws, [{ kind: 'skin', pane: 0 }]);
  });

  test("merge × backdrop stays mutually exclusive for BOTH kinds (product cap)", () => {
    for (const kind of ['below', 'chart']) {
      assert.throws(() => planFrame(frameIn({
        panes: [paneIn({ backdrop: kind }), paneIn({ paneId: 'p2', rect: { x: 330, y: 10, w: 300, h: 200 } })],
        merges: [{ a: 0, b: 1, k: 16 }],
      }), noTex), CompFrameError, kind);
    }
  });

  test('maskGrade2b: allow=true is the SAME reference (zero alloc); nothing-to-strip too', () => {
    const panes = [paneIn({ backdrop: 'chart' }), paneIn({ paneId: 'p2' })];
    assert.equal(maskGrade2b(panes, true), panes, 'allowed → identity');
    const clean = [paneIn(), paneIn({ paneId: 'p2' })];
    assert.equal(maskGrade2b(clean, false), clean, 'nothing to strip → identity');
    assert.equal(maskGrade2b([], false).length, 0);
  });

  test('maskGrade2b: forbidden strips EVERY kind to grade-1, other panes ride untouched by identity', () => {
    const keep = paneIn({ paneId: 'keep', opacity: 0.5 });
    const panes = [keep, paneIn({ paneId: 'g1', backdrop: 'below' }), paneIn({ paneId: 'g2', backdrop: 'chart', shadowZ: 0.3 })];
    const out = maskGrade2b(panes, false);
    assert.notEqual(out, panes, 'a strip allocates a fresh array');
    assert.equal(out[0], keep, 'untouched panes keep their IDENTITY');
    assert.equal(out[1].backdrop, undefined);
    assert.equal(out[2].backdrop, undefined);
    assert.equal(out[2].shadowZ, 0.3, 'every other field survives the strip');
    assert.equal(out[1].paneId, 'g1');
    // the masked frame plans as plain skins — the whole 2b splice cost short-circuits
    const plan = planFrame(frameIn({ panes: out }), noTex);
    assert.deepEqual(plan.draws.map((d) => d.kind), ['skin', 'skin', 'skin']);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════
// FOLD-FIELD (« le rendu suit le pli » — DESIGN-fold-field.md). The fold regime: the drag lag
// folds the contour past the pane's half-extent and the 1D field's interior-Voronoï branch
// flips at the mid-edge. The fix: ONE closed adaptive polyline of the whole deformed contour,
// non-zero-winding signed, engaged by a stateless ramp on foldNorm = maxAbsDelta / min(ih).
// ═══════════════════════════════════════════════════════════════════════════════════════════
describe('fold-field (« le rendu suit le pli »)', () => {
  const FR = { x: 100, y: 100, w: 240, h: 61 };                      // minIh = 61/2 − 16 = 14.5
  const FR_R = 16;
  const MIN_IH = FR.h / 2 - FR_R;
  const foldRing = (dCss) => {
    const r = flatRing();
    for (let i = 0; i < N; i++) r[2 * i] = dCss;
    return r;
  };
  const foldPane = (ring, over = {}) => ({ paneId: 'f', rect: FR, radius: FR_R, band: 12, ring, mode: 'band', ...over });
  const foldPlan = (ring) => planFrame(frameIn({ dpr: 1, panes: [foldPane(ring)] }), noTex);
  const packOf = (plan) => plan.panesF32[PANE_OFF.foldPack] >>> 0;

  test('trigger: lane = round(63·clamp((foldNorm − START)/(END − START))) — the closed form, monotone, hard pins at the ends', () => {
    let prev = -1;
    for (const norm of [0.5, 0.74, 0.75, 0.78, 0.83, 0.88, 0.9, 1.0, 1.4]) {
      const plan = foldPlan(foldRing(norm * MIN_IH));
      const lane = packOf(plan) & 63;
      const want = Math.round(Math.min(1, Math.max(0, (norm - FOLD_RAMP_START) / (FOLD_RAMP_END - FOLD_RAMP_START))) * 63);
      assert.equal(lane, want, `norm ${norm}`);
      assert.ok(lane >= prev, `monotone at ${norm}`);
      prev = lane;
    }
    assert.equal(packOf(foldPlan(foldRing(0.74 * MIN_IH))), 0, 'below START: fully dormant');
    assert.equal(packOf(foldPlan(foldRing(0.95 * MIN_IH))) & 63, 63, 'past END: full lane');
  });

  test('foldPack round-trip: count·64 + lane exact in f32; dormant writes NOTHING [kill: stale-slots]', () => {
    const calm = foldPlan(flatRing());
    assert.equal(calm.panesF32[PANE_OFF.foldPack], 0);
    for (let k = 0; k < FOLD_SAMPLES_MAX * 2; k++) {
      assert.equal(calm.ringPosF32[CORNER_WINDOW_F32 + k], 0, `dormant fold slot ${k}`);
    }
    const hot = foldPlan(foldRing(1.0 * MIN_IH));
    const fp = packOf(hot);
    assert.equal(fp >>> 6, FOLD_SAMPLES_MAX, 'count is the fixed budget');
    assert.equal(fp & 63, 63);
    assert.equal(hot.panesF32[PANE_OFF.foldPack], FOLD_SAMPLES_MAX * 64 + 63, 'integer-exact in f32');
    let nz = 0;
    for (let k = 0; k < FOLD_SAMPLES_MAX * 2; k++) if (hot.ringPosF32[CORNER_WINDOW_F32 + k] !== 0) nz++;
    assert.ok(nz > FOLD_SAMPLES_MAX, `the fold window is filled (${nz} non-zero floats)`);
  });

  test('near-stadium guard: min(ih) < FOLD_MIN_IH_PX never engages (no straight run for the mid-edge flip)', () => {
    const rect = { x: 100, y: 100, w: 240, h: 2 * FR_R + 2 };        // ihY = 1 < FOLD_MIN_IH_PX
    const ring = flatRing();
    for (let i = 0; i < N; i++) ring[2 * i] = 40;                    // huge δ — foldNorm would explode
    const plan = planFrame(frameIn({ dpr: 1, panes: [foldPane(ring, { rect })] }), noTex);
    assert.equal(plan.panesF32[PANE_OFF.foldPack], 0);
  });

  test('mid-ramp mix routing (D6, §2 contract): at a partial lane the field IS mix(composite, fold, lane/63)', () => {
    // norm 0.825 ⇒ lane ≈ round(63·0.5) = 32 — the corner block is LIVE (not foldFull) and
    // the fold blends in. The mirror must equal the two components recombined at lane/63,
    // proving the routing (the WGSL mirrors this line-for-line).
    const plan = foldPlan(foldRing(0.825 * MIN_IH));
    const fp = packOf(plan);
    const lane = fp & 63;
    assert.ok(lane > 0 && lane < 63, `partial lane (${lane})`);
    const stripped = foldPlan(foldRing(0.825 * MIN_IH));
    stripped.panesF32[PANE_OFF.foldPack] = 0;                        // the pure composite arm
    const base = CORNER_WINDOW_F32 / 2;
    let checked = 0;
    for (const [px, py] of [
      [FR.x + FR.w / 2, FR.y - 6], [FR.x + FR.w / 2, FR.y + FR.h + 6],
      [FR.x - 6, FR.y + FR.h / 2], [FR.x + FR.w + 6, FR.y + FR.h / 2],
      [FR.x + FR.w - 4, FR.y + 4],
    ]) {
      const mixed = paneFieldMirror(plan, 0, px, py);
      const composite = paneFieldMirror(stripped, 0, px, py);
      const fold = foldExactMirror(px, py, plan.ringPosF32, base, fp >>> 6).d;
      const want = composite + (fold - composite) * (lane / 63);
      assert.ok(Math.abs(mixed - want) < 1e-6, `mix at (${px}, ${py}): got ${mixed.toFixed(6)} want ${want.toFixed(6)}`);
      checked++;
    }
    assert.equal(checked, 5);
  });

  // ── the deterministic fold replay (the step-0 fixture EVERY judge below reuses) ─────────────
  // Real createSoftBody, fixed 1/120 step, SW-corner grab, hard up-left fling on the small
  // pane: the lag outruns the per-substep clamp and foldNorm crosses 1 within the gesture.
  const foldReplay = (rectIn = FR, R = FR_R, V = { x: -900, y: -300 }, normCap = null) => {
    const rect0 = { ...rectIn };
    const minIhR = Math.min(rect0.w, rect0.h) / 2 - R;
    const grip = { x: rect0.x + 8, y: rect0.y + rect0.h - 8 };
    const body = createSoftBody({ rect: rect0, cornerRadius: R, pointCount: N });
    const restX = arr(), restY = arr(), nx = arr(), ny = arr();
    ringRestPositions(rect0, R, N, restX, restY);
    let anchor = 0, bestD = Infinity;
    for (let i = 0; i < N; i++) {
      const dx = restX[i] - grip.x, dy = restY[i] - grip.y;
      if (dx * dx + dy * dy < bestD) { bestD = dx * dx + dy * dy; anchor = i; }
    }
    const pins = [];
    for (let k = -GRAB_PIN_SPAN; k <= GRAB_PIN_SPAN; k++) pins.push((anchor + k + N) % N);
    const ax0 = restX[anchor], ay0 = restY[anchor];
    body.grab(pins, anchor, ax0, ay0, 0);
    const rect = { ...rect0 };
    const STEP = 1000 / 120;
    const interleaved = new Float64Array(2 * N);
    const px2 = arr(), py2 = arr();
    let peak = { norm: 0, ring: null, rect: null };
    for (let s = 1; s <= 60; s++) {
      const t = s * STEP;
      body.movePointer(ax0 + (V.x * t) / 1000, ay0 + (V.y * t) / 1000, t);
      rect.x = rect0.x + (V.x * t) / 1000;
      rect.y = rect0.y + (V.y * t) / 1000;
      body.setRest(rect, R, t);
      body.step(STEP);
      ringRestPositions(rect, R, N, restX, restY);
      ringRestNormals(rect, R, N, nx, ny);
      body.writeRenderPositions(interleaved, t);
      for (let i = 0; i < N; i++) { px2[i] = interleaved[2 * i]; py2[i] = interleaved[2 * i + 1]; }
      const ring = new Float32Array(2 * N);
      packRingDeltas(px2, py2, restX, restY, nx, ny, ringPerimeter(rect, R), ring);
      let maxAbs = 0;
      for (let i = 0; i < N; i++) maxAbs = Math.max(maxAbs, Math.abs(ring[2 * i]));
      const norm = maxAbs / minIhR;
      if (norm > peak.norm) peak = { norm, ring, rect: { ...rect } };
      if (normCap !== null && peak.norm >= normCap) return peak;    // first frame at the regime
    }
    return peak;
  };

  test('fold × merge smoke (pass-4 matrix hole): a folded pane inside a merge plans sane — finite fields, live neck, both windows filled', () => {
    // The shell composes paneFieldFrom of BOTH panes (D5 inheritance): a folded pane merged
    // with a calm one must produce a finite plan, a non-empty neck, corner+fold windows for
    // the hot pane, and finite mirror fields across the neck region (the smin inputs).
    const peak = foldReplay();
    assert.ok(peak.norm >= 1.0, `deep fold reached (${peak.norm.toFixed(2)})`);
    const calmRect = { x: peak.rect.x + peak.rect.w + 24, y: peak.rect.y, w: 240, h: 61 };
    const frame = frameIn({
      dpr: 1,
      panes: [foldPane(peak.ring, { rect: peak.rect }), foldPane(flatRing(), { paneId: 'calm', rect: calmRect })],
      merges: [{ a: 0, b: 1, k: 20 }],
    });
    const plan = planFrame(frame, noTex);
    assert.ok((plan.panesF32[PANE_OFF.foldPack] >>> 0) > 0, 'the hot pane folds');
    assert.equal(plan.panesF32[PANE_F32 + PANE_OFF.foldPack], 0, 'the calm pane stays dormant');
    for (let k = 0; k < plan.panesF32.length; k++) assert.ok(Number.isFinite(plan.panesF32[k]), `pane float ${k} finite`);
    for (let k = 0; k < plan.ringPosF32.length; k++) assert.ok(Number.isFinite(plan.ringPosF32[k]), `ringPos float ${k} finite`);
    const nx0 = plan.panesF32[PANE_OFF.neck], nx1 = plan.panesF32[PANE_OFF.neck + 2];
    assert.ok(nx1 > nx0, 'the neck rect is live (the merge is not inert)');
    assert.equal(plan.draws.filter((d) => d.kind === 'shell').length, 1, 'one shell drawn');
    // the smin inputs: both mirror fields finite across the neck span
    const ny = (plan.panesF32[PANE_OFF.neck + 1] + plan.panesF32[PANE_OFF.neck + 3]) / 2;
    for (let x = nx0; x <= nx1; x += Math.max(1, (nx1 - nx0) / 16)) {
      const dA = paneFieldMirror(plan, 0, x, ny);
      const dB = paneFieldMirror(plan, 1, x, ny);
      assert.ok(Number.isFinite(dA) && Number.isFinite(dB), `fields finite at neck x=${x.toFixed(0)}`);
    }
  });

  test('step 0 — REACHABILITY: the real soft-body reaches the fold regime under a human fling (the trigger is not dead code)', () => {
    const peak = foldReplay();
    assert.ok(peak.norm >= 0.9, `the gesture reaches full engagement (peak foldNorm ${peak.norm.toFixed(2)})`);
    const plan = planFrame(frameIn({ dpr: 1, panes: [foldPane(peak.ring, { rect: peak.rect })] }), noTex);
    assert.equal(packOf(plan) & 63, 63, 'planFrame engages at the peak');
  });

  // fine ground truth of the deformed contour: M uniform-s samples through the SAME interpolant
  const fineTruth = (plan, rect, M, R = FR_R, dpr = 1) => {
    const rectDev = { x: rect.x * dpr, y: rect.y * dpr, w: rect.w * dpr, h: rect.h * dpr };
    const rDev = R * dpr;
    const perim = ringPerimeter(rectDev, rDev);
    const rx = new Float64Array(M), ry = new Float64Array(M);
    const fnx = new Float64Array(M), fny = new Float64Array(M);
    ringRestPositions(rectDev, rDev, M, rx, ry);
    ringRestNormals(rectDev, rDev, M, fnx, fny);
    const pts = new Float64Array(2 * M);
    for (let k = 0; k < M; k++) {
      const s = (k / M) * perim;
      const dd = ringDeltaMirrorD(plan.ringsF32, 0, perim, s, true);
      pts[2 * k] = rx[k] + dd * fnx[k];
      pts[2 * k + 1] = ry[k] + dd * fny[k];
    }
    return pts;
  };
  // min distance from p to the closed fine polyline (the truth's own metric)
  const distToFine = (pts, M, px, py) => {
    let best = Infinity;
    for (let k = 0; k < M; k++) {
      const kn = k === M - 1 ? 0 : k + 1;
      const ax = pts[2 * k], ay = pts[2 * k + 1];
      const bx = pts[2 * kn], by = pts[2 * kn + 1];
      const ex = bx - ax, ey = by - ay;
      const t = Math.min(1, Math.max(0, ((px - ax) * ex + (py - ay) * ey) / Math.max(ex * ex + ey * ey, 1e-9)));
      const qx = ax + t * ex, qy = ay + t * ey;
      const d2 = (px - qx) * (px - qx) + (py - qy) * (py - qy);
      if (d2 < best) best = d2;
    }
    return Math.sqrt(best);
  };

  test('the 224-pt adaptive polyline hugs the fine truth (M=8000): sagitta ≤ 5 px on EVERY class, orientation, trajectory and dpr of the D9 envelope [kill: flat-measure]', () => {
    // Seal pass-1 HIGH lesson: the quasi-square fixture was BLIND to wide panes — the fold
    // engages by the SHORT axis (foldNorm) but the budget spreads over the LONG perimeter;
    // length-dominant weights starved the corner arcs (one chord across a quarter arc ⇒
    // sagitta ≈ R_eff·(1−cos 45°), measured 17.9 px on 1600×120). The matrix carries the
    // wide classes the defect lives on + the fixture + a large square.
    // TWO-REGIME envelope (the R15 pattern — and like R15 the boundary is ABSOLUTE δ, not
    // the ratio: a large pane at norm 2 carries a half-screen of lag). CURRENT regime =
    // norm ≤ 2.5 AND δ ≤ 100 dev px (pass-6 final): sagitta ≤ 5 px at fine truth over the
    // full measured domain (D9). EXTREME peaks (beyond either bound): a PRODUCT bar — the fold field must be
    // ≥ 4× closer to the true contour than the composite it replaces, plus a hard 12 px
    // safety net (absolute bars are arbitrary where δ runs to hundreds of px; the ×4 bound
    // is what « le rendu suit le pli » means there). Budget 224 + β=64, inverse-CDF measured
    // sampling (v5) — swept: β saturates at ~1.13 px on the strip at 192 pts (the mean-step
    // floor on bulge shoulders), 224 pts clears it.
    const CASES = [
      { rect: FR, R: FR_R, tag: 'fixture 240×61' },
      { rect: { x: 100, y: 300, w: 1600, h: 120 }, R: 8, tag: 'wide strip 1600×120 r8' },
      { rect: { x: 100, y: 300, w: 1400, h: 92 }, R: 16, tag: 'wide strip 1400×92 r16' },
      // pass-2/6: the envelope-corner classes — wide/portrait panes with minIh ∈ [60, 140];
      // minIh > 133 is extreme-only under the δ≤100 boundary (the peak arm still grades it)
      { rect: { x: 100, y: 300, w: 1600, h: 136 }, R: 8, tag: 'wide strip 1600×136 r8 (envelope corner)' },
      { rect: { x: 100, y: 200, w: 1600, h: 296 }, R: 8, tag: 'wide strip 1600×296 r8 (minIh 140)', V: { x: -1600, y: -550 } },
      // pass-4 HIGH: PORTRAIT panes put the fold crease AT the s=0 seam (grabbed bottom,
      // flung upward) — the non-cyclic turn integral facetted 5.26-6.28 px there
      { rect: { x: 300, y: 60, w: 120, h: 1600 }, R: 8, tag: 'portrait strip 120×1600 r8', V: { x: -300, y: -900 } },
      { rect: { x: 300, y: 60, w: 296, h: 1600 }, R: 8, tag: 'portrait strip 296×1600 r8', V: { x: -550, y: -1600 } },
      // pass-6 HIGH: TRAJECTORY diversity — a neighbouring equally-real fling on the same
      // geometry measured 6.66 px at 224 pts (one trajectory per geometry was blind)
      { rect: { x: 300, y: 60, w: 296, h: 1600 }, R: 8, tag: 'portrait 296×1600 (P6 fling)', V: { x: -200, y: -1400 } },
      // min(ih) = 264: the fold needs a fling scaled to the pane (the lag grows at ~(V−600) px/s)
      { rect: { x: 100, y: 100, w: 560, h: 560 }, R: 16, tag: 'large square 560', V: { x: -2600, y: -900 } },
    ];
    const sagittaAt = (rect, R, replay, dpr = 1) => {
      const plan = planFrame(frameIn({ dpr, panes: [foldPane(replay.ring, { rect: replay.rect, radius: R })] }), noTex);
      const M = 8000;
      const pts = fineTruth(plan, replay.rect, M, R, dpr);
      const base = CORNER_WINDOW_F32 / 2;                            // vec2 index of the fold window
      let worst = 0;
      for (let k = 0; k < M; k++) {
        const ex = foldExactMirror(pts[2 * k], pts[2 * k + 1], plan.ringPosF32, base, (plan.panesF32[PANE_OFF.foldPack] >>> 0) >>> 6);
        const d = Math.abs(ex.d);
        if (d > worst) worst = d;
      }
      return worst;
    };
    const covOf = (rect, R, replay, stripFold) => {
      const plan = planFrame(frameIn({ dpr: 1, panes: [foldPane(replay.ring, { rect: replay.rect, radius: R })] }), noTex);
      if (stripFold) plan.panesF32[PANE_OFF.foldPack] = 0;
      const M = 6000;
      const pts = fineTruth(plan, replay.rect, M, R);
      let worst = 0;
      for (let k = 0; k < M; k++) {
        const d = Math.abs(paneFieldMirror(plan, 0, pts[2 * k], pts[2 * k + 1]));
        if (d > worst) worst = d;
      }
      return worst;
    };
    for (const { rect, R, tag, V = { x: -900, y: -300 } } of CASES) {
      const minIh = Math.min(rect.w, rect.h) / 2 - R;
      // CURRENT regime boundary: norm ≤ 2.5 AND δ ≤ 100 dev px (pass-6 second iteration:
      // aligning the fold on corner-2D's δ≤140 was OVER-REACH — at fine truth (M=8000) the
      // large-minIh corner measures 6-7 px there for ANY placement of 224 points; at δ≤100
      // the 5 px bar holds everywhere and the crease stays INSIDE its own rim, < band/2).
      // A pane with min(ih) > 100/0.75 = 133 CANNOT fold in the current regime at all — its
      // first engagement is already extreme: extreme-only case.
      // aim ~10% under BOTH boundary arms: the discrete replay overshoots the cap by up to
      // one frame step, and the measured frame must land INSIDE the envelope (norm ≤ 2.5
      // AND δ ≤ 100 — the pass-6 final fold boundary)
      const cap = Math.min(2.4, (100 * 0.9) / minIh);
      if (cap >= 0.9) {
        const current = foldReplay(rect, R, V, cap);
        // the discrete replay overshoots the cap by up to one frame step (~0.15 norm) — a
        // frame slightly past 2.5 measures the boundary CONSERVATIVELY
        assert.ok(current.norm >= 0.9 && current.norm <= 2.75, `${tag}: current-regime frame (norm ${current.norm.toFixed(2)})`);
        assert.ok(current.norm * minIh <= 102, `${tag}: the measured frame sits inside the δ boundary (δ ${(current.norm * minIh).toFixed(0)})`);
        const wc = sagittaAt(rect, R, current);
        assert.ok(wc <= 5.0, `${tag} CURRENT regime: sagitta ≤ 5 px (worst ${wc.toFixed(3)} at norm ${current.norm.toFixed(2)}, δ ${(current.norm * minIh).toFixed(0)})`);
        if (tag === 'portrait 296×1600 (P6 fling)') {
          // pass-6 MED: the dpr-2 arm — the measure is dpr-normalised, so the CSS sagitta
          // must hold the same bar (the device sagitta is css·dpr by similarity)
          const wc2 = sagittaAt(rect, R, current, 2) / 2;
          assert.ok(wc2 <= 5.0, `${tag} @ dpr 2: CSS sagitta ≤ 5 px (worst ${wc2.toFixed(3)} css)`);
          assert.ok(Math.abs(wc2 - wc) <= Math.max(1.0, wc * 0.35), `${tag}: dpr-invariant placement (dpr1 ${wc.toFixed(2)} vs dpr2 ${wc2.toFixed(2)} css)`);
        }
      }
      const peak = foldReplay(rect, R, V);                              // the extreme peak
      const covON = covOf(rect, R, peak, false);
      const covOFF = covOf(rect, R, peak, true);
      // hard net scales with the regime: 3% of the lag is invisible in a gesture that
      // chaotic (a REAL break reads 50-900 px — the net always sees it); the product bar
      // (≥4× closer than the composite) is the meaning of « le rendu suit le pli » out here.
      const hardNet = Math.max(12, 0.03 * peak.norm * minIh);
      assert.ok(covON <= Math.max(2.5, covOFF / 4) && covON <= hardNet,
        `${tag} EXTREME peak (norm ${peak.norm.toFixed(2)}): fold ${covON.toFixed(2)} px vs composite ${covOFF.toFixed(2)} px (net ${hardNet.toFixed(1)})`);
    }
  });

  test('ground truth at the fold: rim coverage, the mid-edge walk is continuous, the overlap is SOLID [kill: fold-off ⇒ the 1D jump returns]', () => {
    const peak = foldReplay();
    assert.ok(peak.norm >= 1.0, `deep fold reached (${peak.norm.toFixed(2)})`);
    const plan = planFrame(frameIn({ dpr: 1, panes: [foldPane(peak.ring, { rect: peak.rect })] }), noTex);
    const M = 6000;
    const pts = fineTruth(plan, peak.rect, M);
    // (a) COVERAGE: walk the true contour — the mixed field must vanish on it
    let worstCov = 0;
    for (let k = 0; k < M; k++) {
      const d = Math.abs(paneFieldMirror(plan, 0, pts[2 * k], pts[2 * k + 1]));
      if (d > worstCov) worstCov = d;
    }
    assert.ok(worstCov <= 2.5, `the field vanishes on the true contour (worst ${worstCov.toFixed(3)} px — the peak frame is the EXTREME regime, envelope bar)`);
    // (b) MID-EDGE WALK: the fold field is 1-Lipschitz — no branch-flip step. The 1D flip
    // lives ON the interior-Voronoï axis and is seen CROSSING it: walk VERTICALS through the
    // pane's central third (outside the corner windows' reach) at a 0.5 px step.
    const walkWorst = (pl) => {
      let worst = 0;
      for (let fx = 0.35; fx <= 0.65; fx += 0.1) {
        const x = peak.rect.x + fx * peak.rect.w;
        let prev = null;
        for (let y = peak.rect.y - 20; y <= peak.rect.y + peak.rect.h + 20; y += 0.5) {
          const d = paneFieldMirror(pl, 0, x, y);
          if (prev !== null) worst = Math.max(worst, Math.abs(d - prev));
          prev = d;
        }
      }
      return worst;
    };
    const worstStep = walkWorst(plan);
    assert.ok(worstStep <= 1.0, `no mid-edge branch flip crossing the axis (worst step ${worstStep.toFixed(3)} px per 0.5 px)`);
    // KILL fold-off: strip the fold — the 1D mid-edge jump RETURNS (the defect this campaign fixes)
    const stripped = planFrame(frameIn({ dpr: 1, panes: [foldPane(peak.ring, { rect: peak.rect })] }), noTex);
    stripped.panesF32[PANE_OFF.foldPack] = 0;
    const strippedStep = walkWorst(stripped);
    assert.ok(strippedStep > 2.5, `control: the judge SEES the 1D mid-edge jump without the fold (${strippedStep.toFixed(2)} px)`);
    // (c) SOLIDITY: along verticals through the fold, "inside" is ONE connected run — the
    // winding sign keeps the folded material solid (parity would hole the overlap).
    for (let x = peak.rect.x + 20; x <= peak.rect.x + peak.rect.w - 20; x += 20) {
      let runs = 0, inside = false;
      for (let y = peak.rect.y - 40; y <= peak.rect.y + peak.rect.h + 40; y += 0.5) {
        const now = paneFieldMirror(plan, 0, x, y) < 0;
        if (now && !inside) runs++;
        inside = now;
      }
      assert.ok(runs <= 1, `x=${x}: the fold interior is connected (${runs} runs)`);
    }
  });
});
