// src/layout/ripple-field.test.mjs — P-LM wave-1 gate for the traversal ripple (§22 « ripple »
// row + §6 lock): pure-data invariants (determinism, zero relative imports = zero capture by
// construction) · radial impulse (nearest-vertex origin, outward direction, exponential
// falloff, tanh speed saturation, on-vertex crossing, zero-speed) · rigid depression pulse
// (0 at t=0, EXACT peak at τ, bounded by depressionPx, aimed along v̂, dead past end) ·
// preset lock (« subtil » §6 : ≤ 2px) · LIVE integration through the sealed ring seam
// (excite + waveOriginIndex → traveling wave from the crossing, settles bit-exact).
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sweepImpulse, depressionAt, depressionEndMs, RIPPLE_PRESETS } from './ripple-field.ts';
import { createSoftBody, ringRestPositions } from './soft-body.ts';

const RECT = { x: 200, y: 100, w: 300, h: 200 };
const N = 32;
const ringArrays = () => {
  const restX = new Float64Array(N), restY = new Float64Array(N);
  ringRestPositions(RECT, 16, N, restX, restY);
  return { restX, restY };
};
const sweep = (over = {}) => {
  const { restX, restY } = ringArrays();
  const input = {
    restX, restY,
    crossingX: RECT.x, crossingY: RECT.y + RECT.h / 2,   // mid-left edge
    vx: 800, vy: 0,
    paneW: RECT.w, paneH: RECT.h,
    params: RIPPLE_PRESETS.subtle,
    ...over,
  };
  const outVx = new Float64Array(N), outVy = new Float64Array(N);
  const { originIndex } = sweepImpulse(input, outVx, outVy);
  return { input, outVx, outVy, originIndex, restX, restY };
};

describe('ripple-field — purity and zero-capture by construction', () => {
  test('the module imports NOTHING (pure data mint — it cannot touch substrates)', () => {
    const src = readFileSync(fileURLToPath(new URL('./ripple-field.ts', import.meta.url)), 'utf8');
    assert.ok(!/^\s*import /m.test(src), 'zero imports of any kind');
  });

  test('deterministic: identical sweeps mint identical impulses', () => {
    const a = sweep();
    const b = sweep();
    assert.deepStrictEqual([...a.outVx], [...b.outVx]);
    assert.deepStrictEqual([...a.outVy], [...b.outVy]);
    assert.strictEqual(a.originIndex, b.originIndex);
  });
});

describe('ripple-field — radial sweep impulse', () => {
  test('origin = the nearest ring vertex to the crossing (brute-force checked)', () => {
    const { originIndex, restX, restY, input } = sweep();
    let best = 0, bestD = Infinity;
    for (let i = 0; i < N; i++) {
      const d = Math.hypot(restX[i] - input.crossingX, restY[i] - input.crossingY);
      if (d < bestD) { bestD = d; best = i; }
    }
    assert.strictEqual(originIndex, best);
  });

  test('every impulse points OUTWARD from the crossing', () => {
    const { outVx, outVy, restX, restY, input } = sweep();
    for (let i = 0; i < N; i++) {
      const dot = (restX[i] - input.crossingX) * outVx[i] + (restY[i] - input.crossingY) * outVy[i];
      assert.ok(dot >= 0, `vertex ${i} pushed inward`);
    }
  });

  test('exponential falloff: magnitude strictly decreases with distance', () => {
    const { outVx, outVy, restX, restY, input } = sweep();
    const rows = [];
    for (let i = 0; i < N; i++) {
      rows.push([Math.hypot(restX[i] - input.crossingX, restY[i] - input.crossingY), Math.hypot(outVx[i], outVy[i])]);
    }
    rows.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < rows.length; i++) {
      if (rows[i][0] - rows[i - 1][0] > 1e-9) {
        assert.ok(rows[i][1] < rows[i - 1][1] + 1e-12, `magnitude rose with distance at row ${i}`);
      }
    }
  });

  test('speed saturation: tanh caps the impulse below amp; knee at speedRef', () => {
    const p = RIPPLE_PRESETS.subtle;
    const slow = sweep({ vx: p.speedRef, vy: 0 });
    const fast = sweep({ vx: p.speedRef * 50, vy: 0 });
    const mag = (s) => Math.hypot(s.outVx[s.originIndex], s.outVy[s.originIndex]);
    assert.ok(mag(fast) <= p.amp + 1e-9, 'a flick never mints an unbounded impulse');
    assert.ok(Math.abs(mag(slow) / mag(fast) - Math.tanh(1)) < 0.05, 'knee ≈ tanh(1) of the cap');
  });

  test('zero speed mints zero impulse but still resolves the origin', () => {
    const { outVx, outVy, originIndex } = sweep({ vx: 0, vy: 0 });
    assert.ok(outVx.every((v) => v === 0) && outVy.every((v) => v === 0));
    assert.ok(originIndex >= 0 && originIndex < N);
  });

  test('a crossing ON a vertex pushes it along the drag direction (radial is undefined there)', () => {
    const { restX, restY } = ringArrays();
    const { outVx, outVy, originIndex } = sweep({ crossingX: restX[5], crossingY: restY[5], vx: 0, vy: 600 });
    assert.strictEqual(originIndex, 5);
    assert.strictEqual(outVx[5], 0);
    assert.ok(outVy[5] > 0, 'aimed along v̂');
  });

  test('length mismatch and empty ring throw', () => {
    const { restX, restY } = ringArrays();
    const input = { restX, restY, crossingX: 0, crossingY: 0, vx: 1, vy: 0, paneW: 10, paneH: 10, params: RIPPLE_PRESETS.subtle };
    assert.throws(() => sweepImpulse(input, new Float64Array(4), new Float64Array(N)), /length mismatch/);
    assert.throws(() => sweepImpulse({ ...input, restX: new Float64Array(0), restY: new Float64Array(0) }, new Float64Array(0), new Float64Array(0)), /empty ring/);
  });
});

describe('ripple-field — rigid depression pulse (closed form)', () => {
  const p = RIPPLE_PRESETS.subtle;
  const at = (t, vx = 900, vy = 0) => {
    const out = { x: NaN, y: NaN };
    depressionAt(vx, vy, t, p, out);
    return out;
  };

  test('0 at t=0, EXACT peak = depressionPx at τ, bounded everywhere, dead past end', () => {
    assert.deepStrictEqual(at(0), { x: 0, y: 0 });
    assert.strictEqual(at(p.depressionTauMs).x, p.depressionPx, 'r·e^(1−r) = 1 exactly at r=1');
    for (let t = 0; t <= 2000; t += 25) {
      const m = Math.hypot(at(t).x, at(t).y);
      assert.ok(m <= p.depressionPx + 1e-12, `bounded at t=${t}`);
    }
    const end = Math.hypot(at(depressionEndMs(p)).x, at(depressionEndMs(p)).y);
    assert.ok(end < p.depressionPx * 0.01, 'visually dead past depressionEndMs');
  });

  test('aimed along the drag direction; zero velocity or degenerate time ⇒ zero', () => {
    const d = at(p.depressionTauMs, 300, 400);
    assert.ok(Math.abs(d.x / d.y - 300 / 400) < 1e-12, 'direction = v̂');
    assert.deepStrictEqual(at(100, 0, 0), { x: 0, y: 0 });
    assert.deepStrictEqual(at(-5), { x: 0, y: 0 });
    assert.deepStrictEqual(at(NaN), { x: 0, y: 0 });
  });

  test('the « subtil » lock (§6): depression ≤ 2px on every preset, presets frozen', () => {
    for (const [name, preset] of Object.entries(RIPPLE_PRESETS)) {
      assert.ok(preset.depressionPx <= 2, `${name}: ${preset.depressionPx}px within the 1-2px design`);
      assert.ok(Object.isFrozen(preset), `${name} frozen`);
    }
    assert.ok(Object.isFrozen(RIPPLE_PRESETS));
  });
});

describe('ripple-field — LIVE through the sealed ring seam (§6 frame-only)', () => {
  test('sweep → excite(origin): traveling wave from the crossing, settles bit-exact, pane below never migrates', () => {
    const ring = createSoftBody({
      rect: RECT, cornerRadius: 16,
      params: { omega: 18, zeta: 0.55, neighborOmega: 24, radialPhaseMs: 120 },
    });
    const n = ring.pointCount;
    const restX = new Float64Array(n), restY = new Float64Array(n);
    ring.readRest(restX, restY);
    const outVx = new Float64Array(n), outVy = new Float64Array(n);
    const { originIndex } = sweepImpulse({
      restX, restY, crossingX: RECT.x, crossingY: RECT.y + RECT.h / 2,
      vx: 1200, vy: 0, paneW: RECT.w, paneH: RECT.h, params: RIPPLE_PRESETS.subtle,
    }, outVx, outVy);

    const dur = ring.excite(outVx, outVy, 1000, originIndex);
    assert.ok(dur > 0, 'the rim waves');
    const at0 = new Float64Array(2 * n);
    const early = new Float64Array(2 * n);
    ring.writeRenderPositions(at0, 1000);
    ring.writeRenderPositions(early, 1030);
    const far = (originIndex + n / 2) % n;
    assert.strictEqual(early[2 * far], at0[2 * far], 'the far side holds — the wave TRAVELS from the crossing');
    assert.strictEqual(early[2 * far + 1], at0[2 * far + 1]);
    const nearMoved = Math.hypot(early[2 * originIndex] - at0[2 * originIndex], early[2 * originIndex + 1] - at0[2 * originIndex + 1]);
    assert.ok(nearMoved > 0, 'the near rim is already waving (radial push is ~vertical on an edge vertex)');

    const done = new Float64Array(2 * n);
    ring.writeRenderPositions(done, 1000 + dur);
    for (let i = 0; i < n; i++) {
      assert.strictEqual(done[2 * i], restX[i], 'bit-exact home — frame-only, nothing persists');
      assert.strictEqual(done[2 * i + 1], restY[i]);
    }
    assert.ok(ring.isSettled(1000 + dur));
  });

  test('two consecutive sweeps superpose (velocities add through the resample) and still settle home', () => {
    const ring = createSoftBody({ rect: RECT, cornerRadius: 16 });
    const n = ring.pointCount;
    const restX = new Float64Array(n), restY = new Float64Array(n);
    ring.readRest(restX, restY);
    const vx1 = new Float64Array(n), vy1 = new Float64Array(n);
    const vx2 = new Float64Array(n), vy2 = new Float64Array(n);
    const s1 = sweepImpulse({ restX, restY, crossingX: RECT.x, crossingY: RECT.y + 40, vx: 900, vy: 0, paneW: RECT.w, paneH: RECT.h, params: RIPPLE_PRESETS.subtle }, vx1, vy1);
    ring.excite(vx1, vy1, 0, s1.originIndex);
    const s2 = sweepImpulse({ restX, restY, crossingX: RECT.x + RECT.w, crossingY: RECT.y + 160, vx: -700, vy: 200, paneW: RECT.w, paneH: RECT.h, params: RIPPLE_PRESETS.subtle }, vx2, vy2);
    const dur2 = ring.excite(vx2, vy2, 90, s2.originIndex);
    assert.notStrictEqual(s1.originIndex, s2.originIndex, 'each crossing recenters the wave');
    const done = new Float64Array(2 * n);
    ring.writeRenderPositions(done, 90 + dur2);
    for (let i = 0; i < n; i++) assert.strictEqual(done[2 * i], restX[i], 'superposition still lands home');
  });
});
