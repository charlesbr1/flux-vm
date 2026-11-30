// src/layout/safe-area.test.mjs — §15.1 pure core, the write-time-exhaustive matrix (design §5 S4):
// 0/1/2 obstacles × all four edges × corners (two edges at once) × clipping × canonical order
// (z desc, x/y ties) × edge-kissing exclusion × inside-float (obstacle, zero inset) × full-cover ×
// fractional rounding × pane-local re-expression. The ×4 generalization of computeSafeBottom.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

const { computeObstacles, computeSafeArea } = await import('./safe-area.ts');

const PANE = { x: 100, y: 50, w: 400, h: 300 };
const ob = (rect, z = 1) => ({ rect, z });
const safe = (obstacles) => computeSafeArea(PANE.w, PANE.h, obstacles);

describe('computeObstacles — clip + pane-local + canonical order', () => {
  test('0 obstacles: outside / edge-kissing floats produce NOTHING', () => {
    assert.deepEqual(computeObstacles(PANE, []), []);
    assert.deepEqual(computeObstacles(PANE, [ob({ x: 600, y: 0, w: 50, h: 50 })]), [], 'fully outside');
    assert.deepEqual(computeObstacles(PANE, [ob({ x: 0, y: 50, w: 100, h: 300 })]), [], 'kisses the left border (zero-area overlap) — a docked neighbour is NOT an obstacle');
  });

  test('1 obstacle: clipped to the pane and re-expressed PANE-LOCAL', () => {
    const r = computeObstacles(PANE, [ob({ x: 80, y: 30, w: 100, h: 100 })]);   // overlaps the top-left corner
    assert.deepEqual(r, [{ x: 0, y: 0, w: 80, h: 80 }], 'clip at the pane borders; origin = pane top-left');
  });

  test('inside float: appears UNCLIPPED (already inside), pane-local', () => {
    const r = computeObstacles(PANE, [ob({ x: 250, y: 150, w: 60, h: 40 })]);
    assert.deepEqual(r, [{ x: 150, y: 100, w: 60, h: 40 }]);
  });

  test('canonical order: z DESCENDING first, then x, then y — never input order', () => {
    const r = computeObstacles(PANE, [
      ob({ x: 300, y: 100, w: 20, h: 20 }, 1),
      ob({ x: 200, y: 100, w: 20, h: 20 }, 5),
      ob({ x: 200, y: 80, w: 20, h: 10 }, 5),    // same z, same x as the previous → y breaks the tie
      ob({ x: 150, y: 100, w: 20, h: 20 }, 3),
    ]);
    assert.deepEqual(r.map((o) => [o.x, o.y]), [[100, 30], [100, 50], [50, 50], [200, 50]],
      'z=5 pair first (x tie → y asc), then z=3, then z=1');
  });
});

describe('computeSafeArea — per-edge crossing insets, integers', () => {
  test('no obstacles ⇒ all-zero insets', () => {
    assert.deepEqual(safe([]), { top: 0, right: 0, bottom: 0, left: 0 });
  });

  test('each edge alone: a border-crossing obstacle insets ITS edge by its penetration', () => {
    assert.deepEqual(safe([{ x: 40, y: 0, w: 100, h: 36 }]), { top: 36, right: 0, bottom: 0, left: 0 }, 'top');
    assert.deepEqual(safe([{ x: 0, y: 100, w: 24, h: 50 }]), { top: 0, right: 0, bottom: 0, left: 24 }, 'left');
    assert.deepEqual(safe([{ x: 40, y: 260, w: 100, h: 40 }]), { top: 0, right: 0, bottom: 40, left: 0 }, 'bottom (300−260)');
    assert.deepEqual(safe([{ x: 370, y: 100, w: 30, h: 50 }]), { top: 0, right: 30, bottom: 0, left: 0 }, 'right (400−370)');
  });

  test('an INSIDE obstacle (touching no border) insets NOTHING — the candidate-chain consumer dodges it via obstacles[]', () => {
    assert.deepEqual(safe([{ x: 150, y: 100, w: 60, h: 40 }]), { top: 0, right: 0, bottom: 0, left: 0 });
  });

  test('corner obstacle insets BOTH its edges', () => {
    assert.deepEqual(safe([{ x: 0, y: 0, w: 70, h: 30 }]), { top: 30, right: 0, bottom: 0, left: 70 });
  });

  test('2 obstacles on ONE edge: the MAX penetration wins (never the sum)', () => {
    assert.deepEqual(safe([{ x: 10, y: 0, w: 50, h: 20 }, { x: 200, y: 0, w: 50, h: 44 }]).top, 44);
  });

  test('full-cover obstacle insets every edge fully', () => {
    assert.deepEqual(safe([{ x: 0, y: 0, w: 400, h: 300 }]), { top: 300, right: 400, bottom: 300, left: 400 });
  });

  test('fractional geometry rounds to INTEGERS (§15.1)', () => {
    assert.deepEqual(safe([{ x: 0, y: 0, w: 33.4, h: 21.6 }]), { top: 22, right: 0, bottom: 0, left: 33 });
  });

  test('seal p4: FRACTIONAL pane dims — right/bottom hugs still inset (the IEEE754 far-edge reconstruction falls BELOW paneW)', () => {
    // COMPUTED failing pair (not guessed — .5-style dims sum back exactly and prove nothing):
    // paneW = 320.8 (device 401 @ dpr 1.25), obstacle x = 11.3339 spanning past the border ⇒ the
    // clip reconstructs far−x, and x + (paneW − x) = 320.79999999999995 < 320.8 ⇒ the strict
    // pre-fix gate MISSED the hug (inset 0). The EPS gate holds.
    const pane = { x: 0, y: 0, w: 320.8, h: 320.8 };
    const rightFloat = computeObstacles(pane, [ob({ x: 11.3339, y: 100, w: 400, h: 40 })]);   // a wide toolbar-like float crossing the RIGHT border
    assert.ok(rightFloat[0].x + rightFloat[0].w < pane.w, 'precondition: the reconstructed far edge genuinely lands below paneW');
    assert.equal(computeSafeArea(pane.w, pane.h, rightFloat).right, Math.round(pane.w - 11.3339), 'right inset survives (was 0 pre-fix)');
    const bottomFloat = computeObstacles(pane, [ob({ x: 100, y: 11.3339, w: 40, h: 400 })]);  // same class on the BOTTOM border
    assert.equal(computeSafeArea(pane.w, pane.h, bottomFloat).bottom, Math.round(pane.h - 11.3339), 'bottom inset survives too');
    const inside = computeObstacles(pane, [ob({ x: 50.25, y: 50.25, w: 50, h: 40 })]);        // genuinely inside — the tolerance must NOT mint a hug
    assert.deepEqual(computeSafeArea(pane.w, pane.h, inside), { top: 0, right: 0, bottom: 0, left: 0 });
  });

  test('end-to-end: a float crossing the pane top through computeObstacles feeds the padT-fold consumer', () => {
    const obs = computeObstacles(PANE, [ob({ x: 200, y: 20, w: 120, h: 80 }, 7)]);   // workspace-space, crosses the top border
    assert.deepEqual(obs, [{ x: 100, y: 0, w: 120, h: 50 }], 'clipped to y=0 pane-local by construction');
    assert.equal(safe(obs).top, 50, 'inset.top = the visible penetration');
  });
});
