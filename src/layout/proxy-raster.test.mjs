// src/layout/proxy-raster.test.mjs — P5 S5: the proxy sparkline stroke, node-tested on an
// op-log ctx (DESIGN-p5-spatial §8 — no DOM/SVG capture regime).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { strokeSparkline } from './proxy-raster.ts';

function opCtx() {
  const ops = [];
  return {
    ops,
    strokeStyle: '', lineWidth: 0, lineJoin: '', lineCap: '',
    beginPath: () => ops.push(['beginPath']),
    moveTo: (x, y) => ops.push(['moveTo', x, y]),
    lineTo: (x, y) => ops.push(['lineTo', x, y]),
    stroke: () => ops.push(['stroke']),
  };
}

describe('proxy-raster — strokeSparkline (pure Canvas2D polyline)', () => {
  test('N points ⇒ ONE beginPath + 1 moveTo + N−1 lineTo + ONE stroke; style set in one place', () => {
    const ctx = opCtx();
    strokeSparkline(ctx, Float32Array.from([1, 3, 2, 5]), 10, 5, 120, 30, '#5ee', 2);
    assert.strictEqual(ctx.ops.filter((o) => o[0] === 'beginPath').length, 1);
    assert.strictEqual(ctx.ops.filter((o) => o[0] === 'moveTo').length, 1);
    assert.strictEqual(ctx.ops.filter((o) => o[0] === 'lineTo').length, 3);
    assert.strictEqual(ctx.ops.filter((o) => o[0] === 'stroke').length, 1);
    assert.strictEqual(ctx.strokeStyle, '#5ee');
    assert.strictEqual(ctx.lineWidth, 2);
    assert.strictEqual(ctx.lineJoin, 'round');
    assert.strictEqual(ctx.lineCap, 'round');
  });

  test('normalization: min → bottom, max → top, index → left-to-right across the exact rect', () => {
    const ctx = opCtx();
    strokeSparkline(ctx, [10, 30, 20], 100, 50, 80, 40, '#fff');
    const pts = ctx.ops.filter((o) => o[0] === 'moveTo' || o[0] === 'lineTo');
    assert.deepStrictEqual(pts[0], ['moveTo', 100, 90], 'min (10) sits at the BOTTOM edge');
    assert.deepStrictEqual(pts[1], ['lineTo', 140, 50], 'max (30) at the TOP edge, midway across');
    assert.deepStrictEqual(pts[2], ['lineTo', 180, 70], 'mid value at mid height, right edge');
  });

  test('degenerate inputs are total: <2 finite points ⇒ ZERO ops; flat series ⇒ midline; NaN entries dropped', () => {
    for (const data of [[], [5], [NaN, NaN, 3], Float32Array.of(7)]) {
      const ctx = opCtx();
      strokeSparkline(ctx, data, 0, 0, 100, 20, '#fff');
      assert.deepStrictEqual(ctx.ops, [], `no polyline from ${JSON.stringify([...data])}`);
    }
    const flat = opCtx();
    strokeSparkline(flat, [4, 4, 4], 0, 10, 90, 20, '#fff');
    const ys = flat.ops.filter((o) => o[0] !== 'beginPath' && o[0] !== 'stroke').map((o) => o[2]);
    assert.deepStrictEqual(ys, [20, 20, 20], 'min == max ⇒ the exact midline');
    const gap = opCtx();
    strokeSparkline(gap, [1, NaN, 3], 0, 0, 100, 10, '#fff');
    assert.strictEqual(gap.ops.filter((o) => o[0] === 'lineTo').length, 1, 'the NaN entry is dropped, polyline bridges');
    for (const [x, y, w, h] of [[NaN, 0, 10, 10], [0, 0, 0, 10], [0, 0, 10, -5], [0, Infinity, 10, 10], [0, 0, Infinity, 10], [0, 0, 10, Infinity]]) {
      const bad = opCtx();
      strokeSparkline(bad, [1, 2, 3], x, y, w, h, '#fff');
      assert.deepStrictEqual(bad.ops, [], `degenerate rect (${x},${y},${w},${h}) ⇒ zero ops`);
    }
  });
});
