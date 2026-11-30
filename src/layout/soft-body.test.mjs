// src/layout/soft-body.test.mjs — P-LM wave-1 gate for the perimeter ring (§22 soft-body
// family T1-T10): T1 fixed-step determinism (golden trace + exact replay) · T2 frame-schedule
// invariance (EXACT, not approximate — the sim samples the pointer timeline at simTime) ·
// T3 store isolation (source-level import ban; the command-log half is the palier-2
// integration gate) · T4 stability envelope on the worst ring eigenmode (grid + storm) ·
// T5 pin exactness + velocity handoff · T6 corner-arc chord rigidity · T7 anti-self-
// intersection corpus (polygon stays simple under violent drags) · T8 settle: bit-exact
// finish on rest[], continuity at release, radial traveling wave, pure isSettled · T9 per-
// substep displacement clamp (saturated equality) · T10 velocity tracker (windowed LSQ,
// eviction, wrap) + glideLanding goldens — plus geometry (perimeter sampling, corner arcs,
// r=0 squares), setRest retargeting in all three modes, and zero-alloc render output.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  createSoftBody, SOFT_BODY_PRESETS, FIXED_STEP_MS, stabilityMargin,
  ringRestPositions, cornerArcIndices, createVelocityTracker, glideLanding,
} from './soft-body.ts';

const RECT = { x: 100, y: 50, w: 320, h: 240 };
const mk = (over = {}) => createSoftBody({ rect: RECT, cornerRadius: 16, ...over });
const render = (ring, t) => {
  const out = new Float64Array(ring.pointCount * 2);
  ring.writeRenderPositions(out, t);
  return out;
};
const state = (ring) => {
  const n = ring.pointCount;
  const px = new Float64Array(n), py = new Float64Array(n), vx = new Float64Array(n), vy = new Float64Array(n);
  ring.readState(px, py, vx, vy);
  return { px, py, vx, vy };
};
const lcg = (seed) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

// ── Geometry ──────────────────────────────────────────────────────────────────────────────────

describe('soft-body — perimeter geometry', () => {
  // Reference rounded-rect SDF (exact for points near the boundary).
  const sdRoundRect = (px, py, rect, r) => {
    const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2;
    const qx = Math.abs(px - cx) - (rect.w / 2 - r);
    const qy = Math.abs(py - cy) - (rect.h / 2 - r);
    const ox = Math.max(qx, 0), oy = Math.max(qy, 0);
    return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
  };

  test('every sample lies ON the rounded-rect boundary (SDF ≈ 0), for radii 0/16/max', () => {
    for (const r of [0, 16, 120]) {
      const n = 32;
      const xs = new Float64Array(n), ys = new Float64Array(n);
      ringRestPositions(RECT, r, n, xs, ys);
      const rr = Math.min(r, RECT.w / 2, RECT.h / 2);
      for (let i = 0; i < n; i++) {
        assert.ok(Math.abs(sdRoundRect(xs[i], ys[i], RECT, rr)) < 1e-9, `r=${r} i=${i}`);
      }
    }
  });

  test('r=0 square golden: 8 points land on the corners and edge midpoints, clockwise', () => {
    const xs = new Float64Array(8), ys = new Float64Array(8);
    ringRestPositions({ x: 0, y: 0, w: 100, h: 100 }, 0, 8, xs, ys);
    assert.deepStrictEqual([...xs], [0, 50, 100, 100, 100, 50, 0, 0]);
    assert.deepStrictEqual([...ys], [0, 0, 0, 50, 100, 100, 100, 50]);
  });

  test('degenerate rects: 0×0 collapses onto the corner (never NaN), single-axis stays finite', () => {
    // The solver's gutter-starved clamp legitimately emits zero rects (§10.1) — setRest can
    // receive them mid-gesture. NaN here would corrupt the skin ring silently.
    const n = 16;
    const xs = new Float64Array(n), ys = new Float64Array(n);
    ringRestPositions({ x: 40, y: 60, w: 0, h: 0 }, 16, n, xs, ys);
    for (let i = 0; i < n; i++) {
      assert.strictEqual(xs[i], 40, `x[${i}]`);
      assert.strictEqual(ys[i], 60, `y[${i}]`);
    }
    ringRestPositions({ x: 0, y: 0, w: 0, h: 120 }, 8, n, xs, ys);
    for (let i = 0; i < n; i++) assert.ok(Number.isFinite(xs[i]) && Number.isFinite(ys[i]), 'flat segment finite');
    const ring = createSoftBody({ rect: { x: 40, y: 60, w: 0, h: 0 }, cornerRadius: 16 });
    const out = render(ring, 0);
    for (const v of out) assert.ok(Number.isFinite(v), 'ring on a zero rect stays finite');
    ring.setRest({ x: 40, y: 60, w: 200, h: 100 }, 8, 0);
    for (const v of render(ring, 0)) assert.ok(Number.isFinite(v), 'and recovers to a real rect');
  });

  test('corner arcs: non-empty, disjoint, each in its quadrant; tiny radius falls back to k=1', () => {
    const rect = { x: 0, y: 0, w: 200, h: 200 };
    const seen = new Set();
    const n = 32;
    const xs = new Float64Array(n), ys = new Float64Array(n);
    ringRestPositions(rect, 40, n, xs, ys);
    for (const corner of ['nw', 'ne', 'se', 'sw']) {
      const arc = cornerArcIndices(rect, 40, n, corner);
      assert.ok(arc.length >= 2, `${corner}: got ${arc.length}`);
      for (const i of arc) {
        assert.ok(!seen.has(i), `${corner}: index ${i} shared between corners`);
        seen.add(i);
        const inX = corner.includes('w') ? xs[i] < 100 : xs[i] > 100;
        const inY = corner.includes('n') ? ys[i] < 100 : ys[i] > 100;
        assert.ok(inX && inY, `${corner}: index ${i} at (${xs[i]}, ${ys[i]}) outside its quadrant`);
      }
    }
    const tiny = cornerArcIndices(rect, 1, 8, 'se');
    assert.strictEqual(tiny.length, 1, 'nearest-vertex fallback');
  });
});

// ── Presets & stability (T4) ──────────────────────────────────────────────────────────────────

describe('soft-body — stability envelope (T4)', () => {
  test('every preset is inside the envelope and constructs', () => {
    for (const [name, p] of Object.entries(SOFT_BODY_PRESETS)) {
      assert.ok(stabilityMargin(p) < 0.5, `${name}: margin ${stabilityMargin(p)}`);
      createSoftBody({ rect: RECT, cornerRadius: 16, params: p });
      assert.ok(Object.isFrozen(p), `${name} frozen`);
    }
    assert.ok(Object.isFrozen(SOFT_BODY_PRESETS));
  });

  test('(ω, ωn) grid: past the worst-eigenmode bound the constructor fails loud', () => {
    for (const [omega, neighborOmega, ok] of [
      [50, 0, true], [59.9, 0, true], [60.5, 0, false],
      [0.1, 29, true], [0.1, 30.5, false],               // 4ωn² dominates: 2ωn·h < 0.5 ⇒ ωn < 30
      [40, 20, true], [45, 22, false],
    ]) {
      const params = { omega, zeta: 0.6, neighborOmega, radialPhaseMs: 0 };
      const make = () => createSoftBody({ rect: RECT, cornerRadius: 16, params });
      if (ok) make();
      else assert.throws(make, /unstable params/, `ω=${omega} ωn=${neighborOmega}`);
    }
  });

  test('violent storm stays bounded and settles, for every preset', () => {
    const diag = Math.hypot(RECT.w, RECT.h);
    for (const [name, params] of Object.entries(SOFT_BODY_PRESETS)) {
      const ring = createSoftBody({ rect: RECT, cornerRadius: 16, params });
      const rand = lcg(7);
      ring.grab([0], 0, RECT.x, RECT.y, 0);
      let t = 0;
      for (let i = 0; i < 120; i++) {                    // 2 s of teleport slams
        t += 16.67;
        ring.movePointer(RECT.x + (rand() - 0.5) * 1000, RECT.y + (rand() - 0.5) * 1000, t);
        ring.step(16.67);
      }
      const { px, py } = state(ring);
      const xs = new Float64Array(ring.pointCount), ys = new Float64Array(ring.pointCount);
      ring.readRest(xs, ys);
      for (let i = 0; i < ring.pointCount; i++) {
        assert.ok(Number.isFinite(px[i]) && Number.isFinite(py[i]), `${name}: finite`);
        if (i !== 0) {
          assert.ok(Math.hypot(px[i] - xs[i], py[i] - ys[i]) < diag * 2, `${name}: bounded excursion`);
        }
      }
      const dur = ring.release(t);
      assert.ok(dur > 0 && Number.isFinite(dur), `${name}: settles`);
      assert.ok(ring.isSettled(t + dur + 1), `${name}: done after its duration`);
    }
  });

  test('invalid construction fails loud (every param guarded — never a silent NaN ring)', () => {
    assert.throws(() => mk({ pointCount: 4 }), /pointCount 4 out of/);
    assert.throws(() => mk({ pointCount: 100 }), /out of/);
    assert.throws(() => mk({ params: { omega: 10, zeta: 0, neighborOmega: 10, radialPhaseMs: 0 } }), /invalid zeta/);
    assert.throws(() => mk({ params: { omega: 10, zeta: NaN, neighborOmega: 10, radialPhaseMs: 0 } }), /invalid zeta/);
    assert.throws(() => mk({ params: { omega: 0, zeta: 0.5, neighborOmega: 10, radialPhaseMs: 0 } }), /invalid omega/,
      'ω=0 would mint ωd=0 → NaN settle coefficients (or an Infinity duration at ζ=1)');
    assert.throws(() => mk({ params: { omega: -5, zeta: 0.5, neighborOmega: 10, radialPhaseMs: 0 } }), /invalid omega/);
    assert.throws(() => mk({ params: { omega: 10, zeta: 0.5, neighborOmega: -1, radialPhaseMs: 0 } }), /invalid neighborOmega/);
    assert.throws(() => mk({ params: { omega: 10, zeta: 0.5, neighborOmega: 10, radialPhaseMs: NaN } }), /invalid radialPhaseMs/);
  });
});

// ── Fixed step: determinism + schedule invariance (T1, T2) ────────────────────────────────────

const canonicalScript = (ring) => {
  ring.grab([0, 1, 2], 1, 260, 50, 1000);
  const rand = lcg(99);
  let t = 1000;
  for (let i = 0; i < 40; i++) {
    t += 16.67;
    ring.movePointer(260 + Math.sin(i / 5) * 120 + rand() * 4, 50 + Math.cos(i / 7) * 80, t);
    ring.step(16.67);
  }
  return t;
};

describe('soft-body — fixed-step determinism (T1)', () => {
  test('exact replay: two identical runs produce bit-identical substepped state', () => {
    const a = mk(); const b = mk();
    canonicalScript(a); canonicalScript(b);
    assert.deepStrictEqual(state(a), state(b));
  });

  test('golden trace: the canonical drag lands on pinned literal coordinates', () => {
    const ring = mk();
    canonicalScript(ring);
    const { px, py } = state(ring);
    const sig = [px[0], py[0], px[8], py[8], px[16], py[16]].map((v) => v.toFixed(6)).join(',');
    assert.strictEqual(sig, '345.700098,102.520785,388.955120,49.301826,404.021945,290.001574');
  });
});

describe('soft-body — frame-schedule invariance (T2)', () => {
  const timeline = [];
  {
    const rand = lcg(31);
    let t = 0;
    for (let i = 0; i < 30; i++) { t += 10; timeline.push([300 + rand() * 200, 120 + rand() * 150, t]); }
  }
  const feed = (ring, schedule) => {
    ring.grab([5], 5, 300, 120, 0);
    let fed = 0;
    let simConsumed = 0;
    for (const dt of schedule) {
      const target = simConsumed + dt;
      while (fed < timeline.length && timeline[fed][2] <= target) {
        ring.movePointer(timeline[fed][0], timeline[fed][1], timeline[fed][2]);
        fed += 1;
      }
      ring.step(dt);
      simConsumed = target;
    }
    while (fed < timeline.length) { ring.movePointer(...timeline[fed]); fed += 1; }
  };

  test('EXACT: 16.67ms, 33.33ms and irregular schedules over the same pointer timeline agree bitwise', () => {
    // All samples are buffered up-front relative to sim time; substeps sample the TIMELINE at
    // simTime, so the chunking of step() calls is invisible (as long as nothing is dropped).
    const mkSched = (chunks) => { const r = mk(); feed(r, chunks); return state(r); };
    const a = mkSched(new Array(18).fill(16.6875));      // 18 × 16.6875 = 300.375ms
    const b = mkSched(new Array(9).fill(33.375));
    const rand = lcg(5);
    const irregular = [];
    let left = 300.375;
    while (left > 0) { const c = Math.min(left, 4 + rand() * 25); irregular.push(c); left -= c; }
    const c = mkSched(irregular);
    assert.deepStrictEqual(a, b);
    assert.deepStrictEqual(a, c);
  });

  test('max-4-substeps: a monster frame equals exactly one 4h-clamped frame (the rest is dropped)', () => {
    const a = mk(); const b = mk();
    a.grab([0], 0, 500, 500, 0);
    b.grab([0], 0, 500, 500, 0);
    a.step(1000);                                        // clamped to 4h
    b.step(4 * FIXED_STEP_MS);
    assert.deepStrictEqual(state(a), state(b));
    const c = mk();
    c.grab([0], 0, 500, 500, 0);
    c.step(4 * FIXED_STEP_MS);
    c.step(4 * FIXED_STEP_MS);                           // 8 substeps ≠ 4 — proves the drop
    assert.notDeepStrictEqual(state(a), state(c));
  });

  test('invalid dt throws', () => {
    const ring = mk();
    ring.grab([0], 0, 0, 0, 0);
    assert.throws(() => ring.step(-1), /invalid frame dt/);
    assert.throws(() => ring.step(NaN), /invalid frame dt/);
  });
});

// ── Store isolation (T3 — source-level half; command-log parity gates the palier-2 store) ─────

describe('soft-body — store isolation (T3)', () => {
  test('zero imports toward the store/machine layers (display-only physics)', () => {
    const src = readFileSync(fileURLToPath(new URL('./soft-body.ts', import.meta.url)), 'utf8');
    for (const banned of ['layout-model', 'layout-store', 'statechart', 'effect-runtime', 'context-bus', 'slots']) {
      assert.ok(!src.includes(`./${banned}`), `soft-body must not import ${banned}`);
    }
    // STRENGTHENED by corner-2D: soft-body now imports NOTHING at all — it entered the worker
    // program (skin-renderer pulls cornerArcIndices) and its old `Rect from port.ts` type-pulled
    // the DOM-typed chart-render/geometry graph, which does not exist under lib:webworker. The
    // structural Rect is declared locally (the capture-geometry webworker-clean pattern).
    assert.ok(!/from '\.\//.test(src), 'soft-body imports NOTHING relative (webworker-clean by construction)');
    assert.match(src, /export interface Rect/, 'the local structural Rect stands in for the port.ts contract');
  });
});

// ── Pins (T5) & corner rigidity (T6) ──────────────────────────────────────────────────────────

describe('soft-body — hard pins (T5)', () => {
  test('a pinned vertex sits EXACTLY at pointer + rigid offset after every substep', () => {
    const ring = mk();
    const n = ring.pointCount;
    const rx = new Float64Array(n), ry = new Float64Array(n);
    ring.readRest(rx, ry);
    ring.grab([0, 1, 2], 1, 700, 400, 0);
    ring.step(50);
    const { px, py } = state(ring);
    assert.strictEqual(px[1], 700);
    assert.strictEqual(py[1], 400);
    assert.ok(Math.abs(px[0] - (700 + rx[0] - rx[1])) < 1e-9, 'arc member keeps its rest offset');
    assert.ok(Math.abs(py[2] - (400 + ry[2] - ry[1])) < 1e-9);
  });

  test('velocity handoff: linear motion hands its exact velocity to the settle (never stale forces)', () => {
    const ring = mk();
    ring.grab([0], 0, 100, 50, 0);
    for (let t = 10; t <= 100; t += 10) {
      ring.movePointer(100 + 0.24 * t, 50, t);           // 240 px/s along x
      ring.step(10);
    }
    ring.release(100);
    const r0 = render(ring, 100);
    const r1 = render(ring, 102);
    const v = ((r1[0] - r0[0]) / 2) * 1000;              // px/s from the closed form's first 2ms
    assert.ok(Math.abs(v - 240) < 15, `inherited ≈240 px/s, got ${v.toFixed(1)}`);
  });

  test('render shows the pinned vertex at the RAW latest pointer (1:1), free verts lerped', () => {
    const ring = mk();
    ring.grab([0], 0, 100, 50, 0);
    ring.movePointer(400, 300, 5);                       // ahead of any substep
    const out = render(ring, 5);
    assert.strictEqual(out[0], 400, 'raw pointer, not the sim-lagged pin');
    assert.strictEqual(out[1], 300);
  });

  test('grab validation', () => {
    const ring = mk();
    assert.throws(() => ring.grab([], 0, 0, 0, 0), /no indices/);
    assert.throws(() => ring.grab([1, 2], 0, 0, 0, 0), /anchorIndex must be one of/);
    assert.throws(() => ring.grab([64], 64, 0, 0, 0), /out of range/);
  });
});

describe('soft-body — corner-arc chord rigidity (T6)', () => {
  test('the pinned arc moves rigidly: every intra-arc distance is preserved through a wild drag', () => {
    const rect = { x: 0, y: 0, w: 300, h: 200 };
    const ring = createSoftBody({ rect, cornerRadius: 40 });
    const arc = cornerArcIndices(rect, 40, ring.pointCount, 'se');
    assert.ok(arc.length >= 2, 'k ≥ 2 on this geometry');
    const n = ring.pointCount;
    const rx = new Float64Array(n), ry = new Float64Array(n);
    ring.readRest(rx, ry);
    ring.grab(arc, arc[0], 300, 200, 0);
    const rand = lcg(3);
    let t = 0;
    for (let i = 0; i < 30; i++) {
      t += 16.67;
      ring.movePointer(300 + (rand() - 0.5) * 400, 200 + (rand() - 0.5) * 400, t);
      ring.step(16.67);
      const { px, py } = state(ring);
      for (let a = 0; a < arc.length; a++) {
        for (let b = a + 1; b < arc.length; b++) {
          const dRest = Math.hypot(rx[arc[a]] - rx[arc[b]], ry[arc[a]] - ry[arc[b]]);
          const dNow = Math.hypot(px[arc[a]] - px[arc[b]], py[arc[a]] - py[arc[b]]);
          assert.ok(Math.abs(dNow - dRest) < 1e-9, `chord ${arc[a]}-${arc[b]} drifted ${dNow - dRest}`);
        }
      }
    }
  });
});

// ── Clamp (T9) & anti-self-intersection corpus (T7) ───────────────────────────────────────────

describe('soft-body — displacement clamp (T9)', () => {
  test('a free vertex moves at most clamp = max(r, 2)/2 per substep — saturated equality', () => {
    const ring = mk();                                   // r=16 ⇒ clamp 8
    ring.grab([0], 0, 100, 50, 0);
    ring.movePointer(2000, 2000, 1);
    ring.step(FIXED_STEP_MS);                            // substep 1: the pin teleports; forces
    const before = state(ring);                          // were computed pre-teleport (staggered)
    ring.step(FIXED_STEP_MS);                            // substep 2: neighbours SEE the far pin
    const after = state(ring);
    let maxD = 0;
    for (let i = 1; i < ring.pointCount; i++) {
      const d = Math.hypot(after.px[i] - before.px[i], after.py[i] - before.py[i]);
      assert.ok(d <= 8 + 1e-9, `vertex ${i} moved ${d}`);
      if (d > maxD) maxD = d;
    }
    assert.ok(Math.abs(maxD - 8) < 1e-9, `the nearest neighbour saturates the clamp (got ${maxD})`);
  });
});

describe('soft-body — anti-self-intersection corpus (T7)', () => {
  const segsIntersect = (ax, ay, bx, by, cx, cy, dx, dy) => {
    const o = (px, py, qx, qy, rx2, ry2) => Math.sign((qx - px) * (ry2 - py) - (qy - py) * (rx2 - px));
    const o1 = o(ax, ay, bx, by, cx, cy), o2 = o(ax, ay, bx, by, dx, dy);
    const o3 = o(cx, cy, dx, dy, ax, ay), o4 = o(cx, cy, dx, dy, bx, by);
    return o1 !== o2 && o3 !== o4 && o1 !== 0 && o2 !== 0 && o3 !== 0 && o4 !== 0;
  };
  const assertSimple = (out, n, label) => {
    for (let i = 0; i < n; i++) {
      const i2 = (i + 1) % n;
      for (let j = i + 2; j < n; j++) {
        const j2 = (j + 1) % n;
        if (j2 === i) continue;                          // adjacent share a vertex
        assert.ok(!segsIntersect(
          out[2 * i], out[2 * i + 1], out[2 * i2], out[2 * i2 + 1],
          out[2 * j], out[2 * j + 1], out[2 * j2], out[2 * j2 + 1],
        ), `${label}: edges ${i}-${i2} × ${j}-${j2} cross`);
      }
    }
  };

  test('10 seeded VIOLENT-BUT-CONTINUOUS drags (fast spirals, zigzag bursts): the polygon stays SIMPLE every frame', () => {
    // The clamp guards the FREE verts against folding under violent DRAGS (§5.1). The PIN
    // target domain is the resize-controller's contract (§9: min-size clamps keep a corner on
    // its own side — the ring never receives an inside-out target); the corpus therefore stays
    // in the corner's OUTWARD quadrant, at burst velocities (~5000 px/s) far beyond real hands.
    // The teleport-through-the-body regime is covered by the finiteness seed below.
    for (let seed = 1; seed <= 10; seed++) {
      const ring = mk();
      const rand = lcg(seed * 13);
      const which = seed % 2 ? 'ne' : 'sw';
      const corner = cornerArcIndices(RECT, 16, ring.pointCount, which);
      const cx = which === 'ne' ? RECT.x + RECT.w : RECT.x;
      const cy = which === 'ne' ? RECT.y : RECT.y + RECT.h;
      const dx = which === 'ne' ? 1 : -1;                // outward quadrant direction
      const dy = which === 'ne' ? -1 : 1;
      ring.grab(corner, corner[0], cx + dx * 10, cy + dy * 10, 0);
      let u = 10, v = 10, t = 0;
      for (let i = 0; i < 60; i++) {
        t += 16.67;
        if (seed % 3 === 0) {
          const a = i / 4;                               // wiggling outward spiral, in-quadrant
          u = 10 + a * 18 * (1 + 0.5 * Math.sin(3 * a));
          v = 10 + a * 14 * (1 + 0.5 * Math.cos(3 * a));
        } else {
          u = Math.min(500, Math.max(10, u + (rand() - 0.45) * 80));   // zigzag bursts
          v = Math.min(400, Math.max(10, v + (rand() - 0.45) * 70));
        }
        ring.movePointer(cx + dx * u, cy + dy * v, t);
        ring.step(16.67);
        assertSimple(render(ring, t), ring.pointCount, `seed ${seed} frame ${i}`);
      }
      const dur = ring.release(t);
      for (let k = 0; k <= 8; k++) {
        assertSimple(render(ring, t + (dur * k) / 8), ring.pointCount, `seed ${seed} settle ${k}/8`);
      }
    }
  });

  test('teleport slams (beyond any physical drag): everything stays finite and bounded', () => {
    const ring = mk();
    const rand = lcg(77);
    ring.grab([0], 0, 100, 50, 0);
    let t = 0;
    for (let i = 0; i < 60; i++) {
      t += 16.67;
      ring.movePointer(100 + (rand() - 0.5) * 1600, 50 + (rand() - 0.5) * 1200, t);
      ring.step(16.67);
    }
    const { px, py } = state(ring);
    const diag = Math.hypot(RECT.w, RECT.h);
    for (let i = 1; i < ring.pointCount; i++) {
      assert.ok(Number.isFinite(px[i]) && Number.isFinite(py[i]));
      assert.ok(Math.hypot(px[i] - RECT.x, py[i] - RECT.y) < 2000 + diag, 'bounded chase');
    }
    const dur = ring.release(t);
    assert.ok(ring.isSettled(t + dur));
  });
});

// ── Settle (T8) ───────────────────────────────────────────────────────────────────────────────

describe('soft-body — closed-form settle (T8)', () => {
  test('finishes BIT-EXACT on rest[] (crossfade cannot pop) and isSettled is a pure query', () => {
    const ring = mk();
    const t0 = canonicalScript(ring);
    const dur = ring.release(t0);
    assert.ok(dur > 0);
    assert.strictEqual(ring.settleDurationMs(), dur);
    assert.strictEqual(ring.isSettled(t0 + dur - 1), false);
    assert.strictEqual(ring.isSettled(t0 + dur), true);
    assert.strictEqual(ring.isSettled(t0 + dur - 1), false, 'pure: no commit happened on query');
    const n = ring.pointCount;
    const rx = new Float64Array(n), ry = new Float64Array(n);
    ring.readRest(rx, ry);
    const out = render(ring, t0 + dur + 5000);
    for (let i = 0; i < n; i++) {
      assert.strictEqual(out[2 * i], rx[i], `x[${i}] bit-exact`);
      assert.strictEqual(out[2 * i + 1], ry[i], `y[${i}] bit-exact`);
    }
  });

  test('continuity at release: the closed form starts exactly where the grab rendered', () => {
    const ring = mk();
    const t0 = canonicalScript(ring);
    const before = render(ring, t0);
    ring.release(t0);
    const after = render(ring, t0);
    for (let i = 0; i < before.length; i++) {
      assert.ok(Math.abs(after[i] - before[i]) < 1e-6, `component ${i}: ${before[i]} → ${after[i]}`);
    }
  });

  test('the switch is INVISIBLE: residual at duration⁻ ≤ EPS(0.05px) for every damping regime', () => {
    // The envelope bound must be derived from the REAL closed-form coefficients; the loose
    // |u|+|v|/ω heuristic under-estimated critical releases by 12× (review-caught pop).
    const residual = (ring, t) => {
      const out = render(ring, t);
      const n = ring.pointCount;
      const rx = new Float64Array(n), ry = new Float64Array(n);
      ring.readRest(rx, ry);
      let worst = 0;
      for (let i = 0; i < n; i++) worst = Math.max(worst, Math.hypot(out[2 * i] - rx[i], out[2 * i + 1] - ry[i]));
      return worst;
    };
    const cases = [
      ['under (default preset)', SOFT_BODY_PRESETS.default],
      ['near-critical (snappy preset)', SOFT_BODY_PRESETS.snappy],
      ['critical ζ=1', { omega: 16, zeta: 1, neighborOmega: 20, radialPhaseMs: 60 }],
      ['overdamped ζ=1.6', { omega: 16, zeta: 1.6, neighborOmega: 20, radialPhaseMs: 0 }],
    ];
    for (const [name, params] of cases) {
      // (a) the pure-velocity impulse (the T8/excite case that popped 0.11px pre-fix)
      const ringA = createSoftBody({ rect: RECT, cornerRadius: 16, params });
      const iv = new Float64Array(ringA.pointCount);
      const iv2 = new Float64Array(ringA.pointCount);
      iv[3] = 500; iv2[3] = -300; iv[17] = -250;
      const durA = ringA.excite(iv, iv2, 0);
      assert.ok(residual(ringA, durA - 1e-3) <= 0.0501, `${name} excite: residual ${residual(ringA, durA - 1e-3)}`);
      // (b) the grab→drag→release corner case (popped 0.60px at ζ=1 pre-fix)
      const ringB = createSoftBody({ rect: RECT, cornerRadius: 16, params });
      const arc = cornerArcIndices(RECT, 16, ringB.pointCount, 'se');
      ringB.grab(arc, arc[0], RECT.x + RECT.w, RECT.y + RECT.h, 0);
      let t = 0;
      for (let i = 0; i < 20; i++) {
        t += 16.67;
        ringB.movePointer(RECT.x + RECT.w + 40 + i * 6, RECT.y + RECT.h + 30 + i * 4, t);
        ringB.step(16.67);
      }
      const durB = ringB.release(t);
      assert.ok(residual(ringB, t + durB - 1e-3) <= 0.0501, `${name} release: residual ${residual(ringB, t + durB - 1e-3)}`);
    }
  });

  test('excite can recenter the traveling wave (the T8 ripple names its origin)', () => {
    const ring = mk({ params: { omega: 16, zeta: 0.6, neighborOmega: 18, radialPhaseMs: 200 } });
    const n = ring.pointCount;
    const ivx = new Float64Array(n).fill(60);
    const ivy = new Float64Array(n);
    const origin = 12;
    ring.excite(ivx, ivy, 0, origin);
    const at0 = render(ring, 0);
    const early = render(ring, 30);
    const far = (origin + n / 2) % n;
    assert.strictEqual(early[2 * far], at0[2 * far], 'the vertex opposite the origin holds inside its delay');
    assert.notStrictEqual(early[2 * origin], at0[2 * origin], 'the origin vertex moves first');
    assert.throws(() => ring.excite(ivx, ivy, 0, 99), /waveOriginIndex 99 out of range/);
  });

  test('all three damping branches settle to bit-exact rest', () => {
    for (const zeta of [0.4, 1, 1.6]) {
      const ring = mk({ params: { omega: 16, zeta, neighborOmega: 20, radialPhaseMs: 0 } });
      ring.grab([0], 0, 100, 50, 0);
      ring.movePointer(400, 300, 30);
      ring.step(40);
      const dur = ring.release(40);
      const out = render(ring, 40 + dur);
      const n = ring.pointCount;
      const rx = new Float64Array(n), ry = new Float64Array(n);
      ring.readRest(rx, ry);
      for (let i = 0; i < n; i++) assert.strictEqual(out[2 * i], rx[i], `ζ=${zeta} x[${i}]`);
    }
  });

  test('radial traveling wave: a far vertex HOLDS its release pose until its delay elapses', () => {
    const ring = mk({ params: { omega: 16, zeta: 0.6, neighborOmega: 18, radialPhaseMs: 200 } });
    ring.grab([0], 0, 100, 50, 0);
    ring.movePointer(350, 250, 40);
    ring.step(50);
    const t0 = 60;
    ring.release(t0);
    const atRelease = render(ring, t0);
    const early = render(ring, t0 + 40);                 // < far-vertex delay
    const n = ring.pointCount;
    const far = n / 2;                                   // opposite the anchor 0
    assert.strictEqual(early[2 * far], atRelease[2 * far], 'far vertex frozen inside its delay');
    assert.notStrictEqual(early[0], atRelease[0], 'anchor-side vertex already moving');
  });

  test('release without displacement is a zero-duration settle straight to rest', () => {
    const ring = mk();
    ring.grab([0], 0, RECT.x + 16, RECT.y, 0);           // grab AT the vertex rest position
    assert.strictEqual(ring.release(0), 0);
    assert.strictEqual(ring.mode(), 'rest');
  });

  test('excite() is the T8 seam: impulse from rest settles back bit-exact; misuse throws', () => {
    const ring = mk();
    const n = ring.pointCount;
    const ivx = new Float64Array(n), ivy = new Float64Array(n);
    ivx[3] = 400; ivy[3] = -250;
    const dur = ring.excite(ivx, ivy, 100);
    assert.ok(dur > 0);
    assert.strictEqual(ring.mode(), 'settling');
    const mid = render(ring, 100 + dur / 6);
    const rx = new Float64Array(n), ry = new Float64Array(n);
    ring.readRest(rx, ry);
    assert.notStrictEqual(mid[6], rx[3], 'the impulse visibly displaced vertex 3');
    const done = render(ring, 100 + dur);
    for (let i = 0; i < n; i++) assert.strictEqual(done[2 * i], rx[i]);
    assert.throws(() => ring.excite(new Float64Array(2), new Float64Array(2), 0), /expects 32 velocities/);
    const grabbed = mk();
    grabbed.grab([0], 0, 0, 0, 0);
    assert.throws(() => grabbed.excite(ivx, ivy, 0), /excite while grabbed/);
  });

  test('re-grab MID-SETTLE resumes from the animated state (continuity, no pop)', () => {
    const ring = mk();
    const t0 = canonicalScript(ring);
    const dur = ring.release(t0);
    const tMid = t0 + dur / 4;
    const midRender = render(ring, tMid);
    ring.grab([0], 0, midRender[0], midRender[1], tMid); // grab AT the animated vertex position
    const { px, py } = state(ring);
    for (let i = 1; i < ring.pointCount; i++) {
      assert.ok(Math.abs(px[i] - midRender[2 * i]) < 1e-6, `vertex ${i} resumed in place`);
      assert.ok(Math.abs(py[i] - midRender[2 * i + 1]) < 1e-6);
    }
  });
});

// ── setRest (§9 resize retarget) ──────────────────────────────────────────────────────────────

describe('soft-body — setRest retargeting', () => {
  const RECT2 = { x: 100, y: 50, w: 400, h: 300 };

  test('at rest: snap (the ring does not visually exist at rest — I-LM3)', () => {
    const ring = mk();
    ring.setRest(RECT2, 16, 0);
    const out = render(ring, 0);
    const rx = new Float64Array(ring.pointCount), ry = new Float64Array(ring.pointCount);
    ring.readRest(rx, ry);
    assert.strictEqual(out[0], rx[0]);
    assert.strictEqual(out[1], ry[0]);
  });

  test('while grabbed: rest and pin offsets retarget to the new geometry', () => {
    const ring = mk();
    ring.grab([0, 1], 0, 600, 400, 0);
    ring.setRest(RECT2, 16, 10);
    ring.step(FIXED_STEP_MS);
    const { px, py } = state(ring);
    const rx = new Float64Array(ring.pointCount), ry = new Float64Array(ring.pointCount);
    ring.readRest(rx, ry);
    assert.ok(Math.abs(px[1] - (600 + rx[1] - rx[0])) < 1e-9, 'offset recomputed from the NEW rest');
    assert.ok(Math.abs(py[1] - (400 + ry[1] - ry[0])) < 1e-9);
  });

  test('while settling: resample + re-release toward the new rest — no jump, new bit-exact target', () => {
    const ring = mk();
    const t0 = canonicalScript(ring);
    ring.release(t0);
    const tMid = t0 + 40;
    const before = render(ring, tMid);
    ring.setRest(RECT2, 16, tMid);
    const after = render(ring, tMid);
    for (let i = 0; i < before.length; i++) {
      assert.ok(Math.abs(after[i] - before[i]) < 1e-6, 'retarget is seamless');
    }
    const dur = ring.settleDurationMs();
    const done = render(ring, tMid + dur + 1);
    const rx = new Float64Array(ring.pointCount), ry = new Float64Array(ring.pointCount);
    ring.readRest(rx, ry);
    assert.strictEqual(done[0], rx[0], 'lands bit-exact on the NEW rest');
  });
});

// ── Velocity tracker + glide landing (T10) ────────────────────────────────────────────────────

describe('soft-body — velocity tracker (T10)', () => {
  test('windowed LSQ: exact on linear motion, never the last-two-samples estimate', () => {
    const tr = createVelocityTracker(100);
    for (let t = 0; t <= 100; t += 10) tr.addSample(3 + 0.5 * t, 7 - 0.25 * t, t);
    const v = tr.velocityAt(100);
    assert.ok(Math.abs(v.vx - 500) < 1e-9, `vx ${v.vx}`);
    assert.ok(Math.abs(v.vy - -250) < 1e-9);
  });

  test('window eviction: only the last 100ms weigh in (two-phase motion)', () => {
    const tr = createVelocityTracker(100);
    for (let t = 0; t <= 200; t += 10) tr.addSample(t <= 100 ? 0 : (t - 100) * 1, 0, t);
    const v = tr.velocityAt(200);
    assert.ok(Math.abs(v.vx - 1000) < 1e-6, `second phase only: ${v.vx}`);
  });

  test('degenerates: empty, single sample, zero time-spread ⇒ zero velocity', () => {
    const tr = createVelocityTracker(100);
    assert.deepStrictEqual({ ...tr.velocityAt(0) }, { vx: 0, vy: 0 });
    tr.addSample(10, 10, 0);
    assert.deepStrictEqual({ ...tr.velocityAt(0) }, { vx: 0, vy: 0 });
    tr.addSample(20, 20, 0);
    assert.deepStrictEqual({ ...tr.velocityAt(0) }, { vx: 0, vy: 0 }, 'same-t samples: denom guard');
  });

  test('capacity wrap: 48 samples keep the newest 32 and stay exact', () => {
    const tr = createVelocityTracker(1000);
    for (let i = 0; i < 48; i++) tr.addSample(2 * i, 0, i);
    const v = tr.velocityAt(47);
    assert.ok(Math.abs(v.vx - 2000) < 1e-9, `${v.vx}`);
    assert.deepStrictEqual(tr.latest(), { x: 94, y: 0, tMs: 47 });
  });

  test('positionAt is CAUSAL: zero-order hold at the latest sample ≤ t (no future lookahead)', () => {
    const tr = createVelocityTracker(100);
    tr.addSample(0, 0, 0);
    tr.addSample(100, 50, 100);
    assert.deepStrictEqual({ ...tr.positionAt(50) }, { x: 0, y: 0 }, 'holds — never interpolates toward t=100');
    assert.deepStrictEqual({ ...tr.positionAt(100) }, { x: 100, y: 50 });
    assert.deepStrictEqual({ ...tr.positionAt(-10) }, { x: 0, y: 0 }, 'clamps before the first sample');
    assert.deepStrictEqual({ ...tr.positionAt(500) }, { x: 100, y: 50 }, 'holds after the last');
  });

  test('glideLanding golden: p_land = p0 + clamp(v0/λ, maxGlide)', () => {
    assert.deepStrictEqual(glideLanding({ x: 10, y: 20 }, { vx: 300, vy: 400 }, 2, 300), { x: 160, y: 220 });
    const clamped = glideLanding({ x: 0, y: 0 }, { vx: 300, vy: 400 }, 2, 100);
    assert.ok(Math.abs(Math.hypot(clamped.x, clamped.y) - 100) < 1e-9, 'norm capped at maxGlide');
    assert.ok(Math.abs(clamped.x - 60) < 1e-9 && Math.abs(clamped.y - 80) < 1e-9, 'direction preserved');
    assert.deepStrictEqual(glideLanding({ x: 5, y: 5 }, { vx: 0, vy: 0 }, 2, 100), { x: 5, y: 5 });
  });

  test('reproducible on a recorded stream (the §22 T10 throw gate)', () => {
    const run = () => {
      const tr = createVelocityTracker(100);
      const rand = lcg(17);
      let x = 0, y = 0;
      for (let t = 0; t <= 160; t += 8) {
        x += rand() * 12;
        y += rand() * 6 - 2;
        tr.addSample(x, y, t);
      }
      const v = tr.velocityAt(160);
      return glideLanding({ x, y }, v, 2, 400);
    };
    assert.deepStrictEqual(run(), run());
  });
});

// ── Zero-alloc render output ──────────────────────────────────────────────────────────────────

describe('soft-body — render output discipline', () => {
  test('writes into a caller Float32Array (the display sink view) as well as f64', () => {
    const ring = mk();
    ring.grab([0], 0, 300, 300, 0);
    ring.step(20);
    const f32 = new Float32Array(ring.pointCount * 2);
    const f64 = new Float64Array(ring.pointCount * 2);
    ring.writeRenderPositions(f32, 20);
    ring.writeRenderPositions(f64, 20);
    for (let i = 0; i < f32.length; i++) {
      assert.ok(Math.abs(f32[i] - f64[i]) < 1e-3, 'f32 narrowing only');
    }
  });

  test('a custom params object is copied semantically at create (later mutation is inert)', () => {
    const params = { omega: 16, zeta: 0.6, neighborOmega: 18, radialPhaseMs: 0 };
    const a = createSoftBody({ rect: RECT, cornerRadius: 16, params });
    const b = createSoftBody({ rect: RECT, cornerRadius: 16, params: { ...params } });
    params.omega = 999;                                  // hostile late mutation
    const drive = (r) => { r.grab([0], 0, 500, 500, 0); r.step(100); return state(r); };
    assert.deepStrictEqual(drive(a), drive(b));
  });
});

// ── capLag — the P6 S1 live-drag lag budget ──────────────────────────────────────────────────

describe('soft-body — capLag lag budget (P6 S1)', () => {
  const rest0 = (ring) => {
    const rx = new Float64Array(ring.pointCount), ry = new Float64Array(ring.pointCount);
    ring.readRest(rx, ry);
    return { rx, ry };
  };
  const grabTop = (ring, t = 0) => {
    const { rx, ry } = rest0(ring);
    ring.grab([0, 1, 2], 1, rx[1], ry[1], t);
    return { rx, ry };
  };
  const JUMP = { x: RECT.x + 600, y: RECT.y + 300, w: RECT.w, h: RECT.h };

  test('DORMANT under budget: a slow tracked walk is bit-exact with and without capLag', () => {
    const a = mk(), b = mk();
    grabTop(a); grabTop(b);
    let t = 0;
    for (let k = 1; k <= 30; k++) {
      const rect = { x: RECT.x + 2 * k, y: RECT.y + k, w: RECT.w, h: RECT.h };
      for (const r of [a, b]) {
        r.movePointer(RECT.x + 2 * k, RECT.y + k, t);
        r.setRest(rect, 16, t);
      }
      t += 16; a.step(16); b.step(16);
      b.capLag(48);                                    // the SESSION site (post-step, pre-pack) — the fixture regime never reaches the budget
    }
    const sa = state(a), sb = state(b);
    assert.deepStrictEqual([...sa.px], [...sb.px], 'px bit-exact');
    assert.deepStrictEqual([...sa.py], [...sb.py], 'py bit-exact');
    assert.deepStrictEqual([...sa.vx], [...sb.vx], 'vx bit-exact');
    assert.deepStrictEqual([...sa.vy], [...sb.vy], 'vy bit-exact');
    assert.deepStrictEqual([...render(a, t)], [...render(b, t)], 'render bit-exact');
  });

  test('OVER budget: every free vertex lands ≤ maxLag of its (new) rest, direction preserved; pins untouched', () => {
    const r = mk();
    grabTop(r);
    r.movePointer(JUMP.x, JUMP.y, 5);                  // the hand rides with the rect
    r.setRest(JUMP, 16, 5);
    const before = state(r);
    const { rx, ry } = rest0(r);
    const overs = [];
    for (let i = 0; i < r.pointCount; i++) {
      if (Math.hypot(before.px[i] - rx[i], before.py[i] - ry[i]) > 48) overs.push(i);
    }
    assert.ok(overs.length > 20, `the jump puts most free verts over budget (${overs.length})`);
    r.capLag(48);
    const after = state(r);
    const pins = new Set(r.pinnedIndices());
    for (let i = 0; i < r.pointCount; i++) {
      if (pins.has(i)) {
        assert.strictEqual(after.px[i], before.px[i], `pin ${i} untouched`);
        assert.strictEqual(after.py[i], before.py[i], `pin ${i} untouched`);
        continue;
      }
      const dx = after.px[i] - rx[i], dy = after.py[i] - ry[i];
      assert.ok(Math.hypot(dx, dy) <= 48 + 1e-9, `free ${i} capped`);
      const bdx = before.px[i] - rx[i], bdy = before.py[i] - ry[i];
      if (Math.hypot(bdx, bdy) > 48) {
        assert.strictEqual(Math.abs(Math.hypot(dx, dy) - 48) < 1e-9, true, `free ${i} lands ON the budget sphere`);
        const cross = Math.abs(bdx * dy - bdy * dx) / Math.hypot(bdx, bdy);
        assert.ok(cross < 1e-9, `free ${i} pulled ALONG p−rest (no rotation)`);
      }
    }
    assert.deepStrictEqual([...after.vx], [...before.vx], 'vx untouched (residual dynamics intact)');
    assert.deepStrictEqual([...after.vy], [...before.vy], 'vy untouched');
  });

  test('prev shifts with the cap: the SAME-frame render lerp is capped (no one-substep ghost)', () => {
    const r = mk();
    grabTop(r);
    r.movePointer(JUMP.x, JUMP.y, 5);
    r.setRest(JUMP, 16, 5);                            // NO step: acc=0 ⇒ alpha=0 ⇒ free render == prev
    r.capLag(48);
    const out = render(r, 5);
    const { rx, ry } = rest0(r);
    const pins = new Set(r.pinnedIndices());
    for (let i = 0; i < r.pointCount; i++) {
      if (pins.has(i)) continue;
      const d = Math.hypot(out[2 * i] - rx[i], out[2 * i + 1] - ry[i]);
      assert.ok(d <= 48 + 1e-9, `rendered free ${i} within budget the very frame the cap ran (d=${d})`);
    }
  });

  test('guards: rest/settling modes and degenerate maxLag are bit-exact no-ops; the cap is idempotent', () => {
    const restRing = mk();
    const s0 = state(restRing);
    restRing.capLag(48);
    assert.deepStrictEqual([...state(restRing).px], [...s0.px], 'rest mode untouched');

    const settling = mk();
    grabTop(settling);
    settling.movePointer(JUMP.x, JUMP.y, 5);
    settling.setRest(JUMP, 16, 5);
    settling.release(6);                               // → settling
    const s1 = state(settling);
    settling.capLag(48);
    const s2 = state(settling);
    assert.deepStrictEqual([...s2.px], [...s1.px], 'settling untouched (the glide chase is the sealed anim)');
    assert.deepStrictEqual([...s2.py], [...s1.py], 'settling untouched');

    const g = mk();
    grabTop(g);
    g.movePointer(JUMP.x, JUMP.y, 5);
    g.setRest(JUMP, 16, 5);
    const gBefore = state(g);
    for (const bad of [0, -5, NaN, Infinity]) {
      g.capLag(bad);
      assert.deepStrictEqual([...state(g).px], [...gBefore.px], `maxLag ${bad} is a no-op`);
    }
    g.capLag(48);
    const once = state(g);
    g.capLag(48);
    const twice = state(g);
    assert.deepStrictEqual([...twice.px], [...once.px], 'idempotent');
    assert.deepStrictEqual([...twice.py], [...once.py], 'idempotent');
  });

  test('CONTINUOUS fast drag at the SESSION site (post-step, pre-pack): 40 cycles, δ ≤ budget EXACT every frame', () => {
    // The session caps in its tick AFTER ring.step — a between-move cap lets the neighbor-
    // spring shape-restoration overshoot through (measured 61 css post-step on this very
    // trajectory). This pins the REAL site's contract: what gets packed never exceeds 48.
    const r = mk();
    grabTop(r);
    let t = 0;
    let sawOvershoot = false;                        // the scenario must EXERCISE the overshoot, else it is vacuous
    const rx = new Float64Array(r.pointCount), ry = new Float64Array(r.pointCount);
    const cur = state(r);
    for (let k = 1; k <= 40; k++) {
      const rect = { x: RECT.x + 200 * k, y: RECT.y + 60 * k, w: RECT.w, h: RECT.h };
      r.movePointer(rect.x, rect.y, t);
      r.setRest(rect, 16, t);
      t += 16;
      r.step(16);                                    // session order: step FIRST…
      const pins = new Set(r.pinnedIndices());
      r.readState(cur.px, cur.py, cur.vx, cur.vy);
      r.readRest(rx, ry);
      for (let i = 0; i < r.pointCount; i++) {
        if (!pins.has(i) && Math.hypot(cur.px[i] - rx[i], cur.py[i] - ry[i]) > 48) sawOvershoot = true;
      }
      r.capLag(48);                                  // …then the tick-site cap, then the pack reads
      r.readState(cur.px, cur.py, cur.vx, cur.vy);
      for (let i = 0; i < r.pointCount; i++) {
        if (pins.has(i)) continue;
        const d = Math.hypot(cur.px[i] - rx[i], cur.py[i] - ry[i]);
        assert.ok(d <= 48 + 1e-9, `frame ${k} packed-facing free ${i} within budget (d=${d})`);
      }
    }
    assert.ok(sawOvershoot, 'the trajectory really exercised the pre-cap overshoot (site-matters proof)');
  });});
