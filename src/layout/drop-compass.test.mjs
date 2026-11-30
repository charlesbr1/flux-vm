// src/layout/drop-compass.test.mjs — W2 drop compass (spec §12, §10.1, §22 row « drop /
// boussole »). Families: partition TOTALITY fuzz · 25% band + diagonal corner ties ·
// 3-zone degradation boundaries 95/96 + 175/176 per pointerType · container-edge bands +
// priority · gutter T-junction tiers · Schmitt hysteresis oscillation · replay determinism ·
// translation metamorphic · ghost min-gating · command minting goldens + REAL store apply.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  HIT_TARGET_PX, CENTER_BAND, DEGRADE_FACTOR,
  resolveDropZone, createDropCompass, nearestGutter, wouldFit, commandForDrop, compassLayoutOf,
  ghostTreeForDrop,
} from './drop-compass.ts';
import { solveLayout } from './layout-solver.ts';
import { GESTURE_SLOP_PX } from './gesture.ts';
import {
  applyCommand, tryApplyCommand, invertCommand, migrateFromLegacy, lintLayout, STRUCTURAL, DEFAULT_CHART_CELL_ID,
} from './layout-store.ts';

// ── Harness ───────────────────────────────────────────────────────────────────────────────────

const MOUSE = { pointerType: 'mouse' };
const TOUCH = { pointerType: 'touch' };

// A hand-built 800×600 layout: two cells split by one vertical gutter at x=[396,404].
const L2 = Object.freeze({
  containerCss: { w: 800, h: 600 },
  cells: [
    { id: 'cell:a', rect: { x: 0, y: 0, w: 396, h: 600 } },
    { id: 'cell:b', rect: { x: 404, y: 0, w: 396, h: 600 } },
  ],
  gutters: [{ branchPath: [], seam: 0, axis: 'row', rect: { x: 396, y: 0, w: 8, h: 600 } }],
});

// A big single cell far from every container edge — pure 5-zone probing ground.
const CELL = { id: 'cell:x', rect: { x: 200, y: 150, w: 400, h: 300 } };
const L1 = Object.freeze({ containerCss: { w: 800, h: 600 }, cells: [CELL], gutters: [] });

const at = (u, v, cell = CELL) => ({ x: cell.rect.x + u * cell.rect.w, y: cell.rect.y + v * cell.rect.h });

const lcg = (seed) => { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0), s / 2 ** 32); };

const REC = () => ({ type: 'panel', title: 'X', asset: null, tf: null, linkGroup: null, minW: 40, minH: 40 });

const boot = () => {
  let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  s = applyCommand(s, { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:b', paneId: 'pane:b', paneRecord: REC(), scope: STRUCTURAL });
  return s;
};
const wsOf = (s) => s.workspaces.find((w) => w.name === s.activeWorkspace).layout;

// ── 5-zone partition ──────────────────────────────────────────────────────────────────────────

describe('drop-compass — 5-zone partition (§12)', () => {
  test('center band: min edge distance ≥ 0.25 is a tab; just under is a split', () => {
    assert.deepStrictEqual(resolveDropZone(at(0.5, 0.5), L1, MOUSE), { kind: 'tab', cellId: 'cell:x' });
    assert.deepStrictEqual(resolveDropZone(at(0.25, 0.5), L1, MOUSE), { kind: 'tab', cellId: 'cell:x' }, 'exactly at 0.25 = tab (≥)');
    assert.deepStrictEqual(resolveDropZone(at(0.2499, 0.5), L1, MOUSE), { kind: 'split', cellId: 'cell:x', edge: 'w' });
    assert.deepStrictEqual(resolveDropZone(at(0.5, 0.76), L1, MOUSE), { kind: 'split', cellId: 'cell:x', edge: 's' });
  });

  test('diagonal partition resolves corners; exact ties break w,e,n,s', () => {
    assert.deepStrictEqual(resolveDropZone(at(0.1, 0.05), L1, MOUSE).edge, 'n', 'nw corner, closer to top');
    assert.deepStrictEqual(resolveDropZone(at(0.05, 0.1), L1, MOUSE).edge, 'w', 'nw corner, closer to left');
    assert.deepStrictEqual(resolveDropZone(at(0.1, 0.1), L1, MOUSE).edge, 'w', 'EXACT u=v tie → w before n');
    assert.deepStrictEqual(resolveDropZone(at(0.9, 0.9), L1, MOUSE).edge, 'e', 'EXACT (1−u)=(1−v) tie → e before s');
  });

  test('partition TOTALITY + tiling: every cell point resolves to a zone OF THAT cell (fuzz)', () => {
    const rnd = lcg(42);
    for (let iter = 0; iter < 60; iter++) {
      const w = 1 + rnd() * 500, h = 1 + rnd() * 400;
      const cell = { id: 'c', rect: { x: 150 + rnd() * 50, y: 120 + rnd() * 40, w, h } };
      const layout = { containerCss: { w: 800, h: 600 }, cells: [cell], gutters: [] };
      for (let k = 0; k < 40; k++) {
        const p = at(rnd(), rnd(), cell);
        if (p.x < 12 || p.y < 12 || p.x > 788 || p.y > 588) continue;   // outside the edge band
        const z = resolveDropZone(p, layout, MOUSE);
        assert.ok(z.kind === 'tab' || z.kind === 'split', `zone kind ${z.kind}`);
        assert.strictEqual(z.cellId, 'c');
      }
    }
  });

  test('outside everything → none; non-finite point → none', () => {
    assert.deepStrictEqual(resolveDropZone({ x: 100, y: 100 }, L1, MOUSE), { kind: 'none' }, 'inside container, no cell');
    assert.deepStrictEqual(resolveDropZone({ x: 900, y: 100 }, L1, MOUSE), { kind: 'none' });
    assert.deepStrictEqual(resolveDropZone({ x: Number.NaN, y: 100 }, L1, MOUSE), { kind: 'none' });
  });
});

// ── 3-zone degradation ────────────────────────────────────────────────────────────────────────

describe('drop-compass — 3-zone degradation (§12: strict < 4×hit target, per pointerType)', () => {
  const mk = (w, h) => ({
    containerCss: { w: 2000, h: 2000 },
    cells: [{ id: 'c', rect: { x: 500, y: 500, w, h } }],
    gutters: [],
  });
  for (const [opts, threshold] of [[MOUSE, 96], [TOUCH, 176]]) {
    test(`${opts.pointerType}: min(w,h) = ${threshold} keeps 5 zones; ${threshold - 0.1} degrades to 3`, () => {
      assert.strictEqual(DEGRADE_FACTOR * HIT_TARGET_PX[opts.pointerType], threshold);
      const wide5 = mk(400, threshold);
      const p5 = { x: 700, y: 500 + threshold * 0.1 };            // near the top, mid-x
      assert.deepStrictEqual(resolveDropZone(p5, wide5, opts), { kind: 'split', cellId: 'c', edge: 'n' },
        'at the threshold: full 5-zone (north exists)');
      const wide3 = mk(400, threshold - 0.1);
      const p3 = { x: 700, y: 500 + (threshold - 0.1) * 0.1 };
      assert.deepStrictEqual(resolveDropZone(p3, wide3, opts), { kind: 'tab', cellId: 'c' },
        'below: 3-zone on the dominant x axis — the north band is GONE (mid-x = tab)');
      assert.deepStrictEqual(resolveDropZone({ x: 520, y: 520 }, wide3, opts), { kind: 'split', cellId: 'c', edge: 'w' });
      assert.deepStrictEqual(resolveDropZone({ x: 880, y: 520 }, wide3, opts), { kind: 'split', cellId: 'c', edge: 'e' });
    });
  }

  test('dominant axis follows the larger side (tall cell degrades to n/s)', () => {
    const tall = { containerCss: { w: 2000, h: 2000 }, cells: [{ id: 'c', rect: { x: 500, y: 500, w: 90, h: 400 } }], gutters: [] };
    assert.deepStrictEqual(resolveDropZone({ x: 545, y: 520 }, tall, MOUSE), { kind: 'split', cellId: 'c', edge: 'n' });
    assert.deepStrictEqual(resolveDropZone({ x: 545, y: 700 }, tall, MOUSE), { kind: 'tab', cellId: 'c' });
    assert.deepStrictEqual(resolveDropZone({ x: 545, y: 880 }, tall, MOUSE), { kind: 'split', cellId: 'c', edge: 's' });
  });
});

// ── Container edges + gutters ─────────────────────────────────────────────────────────────────

describe('drop-compass — container edges and gutters', () => {
  test('edge band (hitTarget/2) wins over the border cell; ties break by proximity then w,e,n,s', () => {
    assert.deepStrictEqual(resolveDropZone({ x: 11.9, y: 300 }, L2, MOUSE), { kind: 'container-edge', edge: 'w' });
    assert.deepStrictEqual(resolveDropZone({ x: 12.1, y: 300 }, L2, MOUSE).kind, 'split', 'past the band: the cell zone');
    assert.deepStrictEqual(resolveDropZone({ x: 5, y: 3 }, L2, MOUSE), { kind: 'container-edge', edge: 'n' }, 'corner: nearest edge wins');
    assert.deepStrictEqual(resolveDropZone({ x: 6, y: 6 }, L2, MOUSE), { kind: 'container-edge', edge: 'w' }, 'EXACT corner tie → w first');
    assert.deepStrictEqual(resolveDropZone({ x: 400, y: 599 }, L2, TOUCH), { kind: 'container-edge', edge: 's' }, 'touch band is 22px');
  });

  test('gutter band captures the seam neighborhood; the cells own the rest', () => {
    assert.deepStrictEqual(resolveDropZone({ x: 400, y: 300 }, L2, MOUSE), { kind: 'gutter', branchPath: [], seam: 0 });
    assert.deepStrictEqual(resolveDropZone({ x: 395, y: 300 }, L2, MOUSE), { kind: 'gutter', branchPath: [], seam: 0 },
      'total band grows to hitTarget/2 = 12px centered → [394,406] (x=395 in the grown margin)');
    const z = resolveDropZone({ x: 380, y: 300 }, L2, MOUSE);
    assert.strictEqual(z.kind, 'split', 'outside the grown band: cell zone (east of cell:a)');
  });

  test('T-junction tie: deeper branch wins, then row before column', () => {
    const layout = {
      containerCss: { w: 800, h: 600 },
      cells: [],
      gutters: [
        { branchPath: [], seam: 0, axis: 'row', rect: { x: 396, y: 0, w: 8, h: 600 } },
        { branchPath: [1], seam: 0, axis: 'column', rect: { x: 404, y: 296, w: 396, h: 8 } },
      ],
    };
    // A point equidistant from both gutter centers: (404, 300) is 4px from the row-gutter
    // center (x=400) and 4px above the column-gutter center (y=300)… choose the exact spot.
    const g = nearestGutter({ x: 404, y: 304 }, layout, MOUSE);
    assert.deepStrictEqual([g.branchPath, g.seam], [[1], 0],
      'equidistant (4px, 4px): the DEEPER branch [1] wins over the root row gutter');
  });
});

// ── Schmitt hysteresis ────────────────────────────────────────────────────────────────────────

describe('drop-compass — Schmitt hysteresis (§12: flip only past 2×slop)', () => {
  test('oscillation within the band never flips; a deep crossing flips exactly once', () => {
    const compass = createDropCompass(MOUSE);              // hyst = 2 × 4 = 8px
    const yBorder = CELL.rect.y + CENTER_BAND * CELL.rect.h;   // tab/north frontier at v=0.25
    const xMid = CELL.rect.x + CELL.rect.w / 2;
    assert.strictEqual(compass.update({ x: xMid, y: yBorder + 20 }, L1).kind, 'tab');
    const flips = [];
    for (let i = 0; i < 12; i++) {
      const y = yBorder + (i % 2 === 0 ? -7 : +7);         // ±7px oscillation < 8px band
      flips.push(compass.update({ x: xMid, y }, L1).kind);
    }
    assert.ok(flips.every((k) => k === 'tab'), `no flicker: ${flips.join(',')}`);
    const deep = compass.update({ x: xMid, y: yBorder - 9 }, L1);   // 9px past the frontier
    assert.deepStrictEqual(deep, { kind: 'split', cellId: 'cell:x', edge: 'n' }, 'deep crossing flips');
    assert.strictEqual(compass.update({ x: xMid, y: yBorder - 7 }, L1).kind, 'split', 'and latches');
  });

  test('REVIEW LOCK (P1): DIAGONAL hysteresis — jitter across the w/n and e/s diamond seams never flips', () => {
    // The axis-aligned latch test leaves every diagonal plane slack: a swap of the west
    // zone's diagonals (uLEv,uLE1v → vLEu,oneVLEu) makes planesFor('w') an EMPTY region —
    // zero hysteresis on w/e/s splits, real flicker — and the rest of the suite stays green.
    // Points at ±4.8px across the u=v seam (hyst = 8px mouse) must hold the latch.
    const A = at(0.12, 0.14);                       // west side of the u=v diagonal
    const B = at(0.14, 0.12);                       // north side, 4.8px past the seam
    const w = createDropCompass(MOUSE);
    assert.deepStrictEqual(w.update(A, L1), { kind: 'split', cellId: 'cell:x', edge: 'w' });
    for (let i = 0; i < 8; i++) {
      const z = w.update(i % 2 === 0 ? B : A, L1);
      assert.strictEqual(z.edge, 'w', `w latch holds through diagonal jitter (iter ${i})`);
    }
    assert.deepStrictEqual(w.update(at(0.14, 0.05), L1).edge, 'n', 'a 21.6px plunge flips once');
    const e = createDropCompass(MOUSE);
    assert.deepStrictEqual(e.update(at(0.88, 0.86), L1).edge, 'e');
    assert.strictEqual(e.update(at(0.86, 0.88), L1).edge, 'e', 'e latch holds across the e/s seam');
    const s = createDropCompass(MOUSE);
    assert.deepStrictEqual(s.update(at(0.86, 0.88), L1).edge, 's');
    assert.strictEqual(s.update(at(0.88, 0.86), L1).edge, 's', 's latch holds across the s/e seam');
  });

  test('REVIEW LOCK (P2): a minor-axis split latch dies when the cell DEGRADES under the drag', () => {
    // Latch {split,n} on a wide non-degraded cell, then the layout re-solves the cell to
    // min<96 (container resize mid-drag): the fresh resolution can only offer w/e/tab —
    // the stale north latch must RESET, never survive to be minted as a structural split.
    const wide = { containerCss: { w: 2000, h: 2000 }, cells: [{ id: 'c', rect: { x: 500, y: 500, w: 400, h: 120 } }], gutters: [] };
    const shrunk = { containerCss: { w: 2000, h: 2000 }, cells: [{ id: 'c', rect: { x: 500, y: 500, w: 400, h: 90 } }], gutters: [] };
    const compass = createDropCompass(MOUSE);
    assert.deepStrictEqual(compass.update({ x: 700, y: 510 }, wide), { kind: 'split', cellId: 'c', edge: 'n' });
    assert.deepStrictEqual(compass.update({ x: 700, y: 510 }, shrunk), { kind: 'tab', cellId: 'c' },
      'degradation mid-latch = structural change = no hysteresis (the docstring contract)');
    // Control: a DOMINANT-axis latch (w on an x-degraded cell) legitimately survives.
    const c2 = createDropCompass(MOUSE);
    assert.deepStrictEqual(c2.update({ x: 520, y: 545 }, wide).edge, 'w');
    assert.deepStrictEqual(c2.update({ x: 520, y: 545 }, shrunk).edge, 'w', 'dominant-axis latch is still producible');
  });

  test('REVIEW LOCK (P3): hysteresis INSIDE a degraded cell — the tab band planes are live geometry', () => {
    // P2 locked the reset path only; this one traverses cellZonePlanes(degraded): a tab latch
    // in a 400×90 x-degraded cell must HOLD on a sub-band nudge past the dominant-e frontier
    // (x=800) and FLIP once past 2×slop — a mutant that inflates the band edge (+40px) glues
    // the latch and ships silent flicker in small cells (§12 flagship path).
    const deg = { containerCss: { w: 2000, h: 2000 }, cells: [{ id: 'c', rect: { x: 500, y: 500, w: 400, h: 90 } }], gutters: [] };
    const compass = createDropCompass(MOUSE);
    assert.deepStrictEqual(compass.update({ x: 700, y: 545 }, deg), { kind: 'tab', cellId: 'c' });
    assert.strictEqual(compass.update({ x: 806, y: 545 }, deg).kind, 'tab', '6px past the frontier: held (<8)');
    assert.deepStrictEqual(compass.update({ x: 812, y: 545 }, deg), { kind: 'split', cellId: 'c', edge: 'e' },
      '12px past: flips exactly at the degraded band edge, not 40px later');
    assert.strictEqual(compass.update({ x: 806, y: 545 }, deg).edge, 'e', 'and latches on the split side');
  });

  test('REVIEW LOCK (P4): container-edge hysteresis — inward release point and corner w→n flip', () => {
    // The highest-priority zone was the only one never latched. (i) Latch w at the left band
    // (12px mouse), drag inward: the full-height dock preview must release just past
    // band+2×slop = 20px (hold at 19, flip at 21 — a +40px band mutant glues it to x=52).
    const compass = createDropCompass(MOUSE);
    assert.deepStrictEqual(compass.update({ x: 6, y: 300 }, L2), { kind: 'container-edge', edge: 'w' });
    assert.strictEqual(compass.update({ x: 19, y: 300 }, L2).kind, 'container-edge', 'x=19: 7px out, held');
    assert.strictEqual(compass.update({ x: 21, y: 300 }, L2).kind, 'split', 'x=21: 9px out, released');
    // (ii) Corner slide along the top edge: w latched at the corner must flip to n once the
    // pointer is 8px+ outside the w band — a sameZone that treats all container-edges as
    // equal (edge ignored) would stay stuck on w forever.
    const corner = createDropCompass(MOUSE);
    assert.deepStrictEqual(corner.update({ x: 6, y: 6 }, L2), { kind: 'container-edge', edge: 'w' });
    assert.deepStrictEqual(corner.update({ x: 14, y: 5 }, L2).edge, 'w', '2px out of the w band: held');
    assert.deepStrictEqual(corner.update({ x: 30, y: 5 }, L2), { kind: 'container-edge', edge: 'n' },
      '18px out: flips to the north band (edge identity is part of the zone)');
  });

  test('AUDIT LOCK: gutter latch — the last zone-kind × hysteresis pairing (band-exact release)', () => {
    // Grown band [394,406]; hyst 8px mouse. Hold 5px out, release 9px out — completes the
    // zone-kind × latch matrix (tab P1-osc, split-diag P1, degraded P3, container-edge P4).
    const compass = createDropCompass(MOUSE);
    assert.deepStrictEqual(compass.update({ x: 400, y: 300 }, L2), { kind: 'gutter', branchPath: [], seam: 0 });
    assert.strictEqual(compass.update({ x: 411, y: 300 }, L2).kind, 'gutter', '5px out of the grown band: held');
    assert.strictEqual(compass.update({ x: 415, y: 300 }, L2).kind, 'split', '9px out: released to the cell');
  });

  test('REVIEW LOCK (P8): a cell latch NEVER traps higher-priority bands (wall + gutter entry)', () => {
    // Drag toward the west wall through cell:a — the natural §12 full-height-dock gesture.
    // Before the fix, split-w stayed latched down to x=2; now the container band takes over
    // once the pointer is 2×slop INSIDE it (band 12 + hyst 8 → flip below x=4).
    const wall = createDropCompass(MOUSE);
    assert.deepStrictEqual(wall.update({ x: 80, y: 300 }, L2), { kind: 'split', cellId: 'cell:a', edge: 'w' });
    assert.strictEqual(wall.update({ x: 11, y: 300 }, L2).kind, 'split', '1px into the band: still held');
    assert.deepStrictEqual(wall.update({ x: 3, y: 300 }, L2), { kind: 'container-edge', edge: 'w' },
      '9px into the band: the wall dock takes over — the border cell split never traps it');
    // Toward the gutter from cell:a — split-e must yield to the seam insertion (§12).
    const seam = createDropCompass(MOUSE);
    assert.deepStrictEqual(seam.update({ x: 320, y: 300 }, L2), { kind: 'split', cellId: 'cell:a', edge: 'e' });
    assert.strictEqual(seam.update({ x: 400, y: 300 }, L2).kind, 'split', '6px into the grown band [394..]: held');
    assert.deepStrictEqual(seam.update({ x: 403, y: 300 }, L2), { kind: 'gutter', branchPath: [], seam: 0 },
      '9px in: the seam insertion takes over');
  });

  test('REVIEW LOCK (P9): non-overlapping bands never leak ghost faces into a cell latch', () => {
    // Canonical trading layout: a full-width chart cell ABOVE a vertical split. The bottom
    // gutter's cell-side face (x ≤ 394) does not touch the top cell — without the overlap
    // guard it would cut the top cell's right half and a tab latch there would flip on
    // every sub-hysteresis jitter across the tab/split-e frontier (reviewer: 9 flips vs 0).
    const stacked = {
      containerCss: { w: 800, h: 600 },
      cells: [
        { id: 'top', rect: { x: 0, y: 0, w: 800, h: 200 } },
        { id: 'bl', rect: { x: 0, y: 208, w: 396, h: 392 } },
        { id: 'br', rect: { x: 404, y: 208, w: 396, h: 392 } },
      ],
      gutters: [
        { branchPath: [], seam: 0, axis: 'column', rect: { x: 0, y: 200, w: 800, h: 8 } },
        { branchPath: [1], seam: 0, axis: 'row', rect: { x: 396, y: 208, w: 8, h: 392 } },
      ],
    };
    const compass = createDropCompass(MOUSE);
    assert.deepStrictEqual(compass.update({ x: 590, y: 100 }, stacked), { kind: 'tab', cellId: 'top' });
    for (let i = 0; i < 8; i++) {
      const z = compass.update({ x: i % 2 === 0 ? 604 : 596, y: 100 }, stacked);
      assert.strictEqual(z.kind, 'tab', `jitter ${i}: the latch holds (a ghost face would dump it)`);
    }
    assert.strictEqual(compass.update({ x: 612, y: 100 }, stacked).kind, 'split', '12px past: legit flip');
  });

  test('REVIEW LOCK (P10): a gutter latch releases to the container band (P8 twin, full-span corridor)', () => {
    // The vertical root gutter spans the full height; drag straight up along it — the north
    // container band must take over at 2×slop inside (band 12 + 8 → flip above y<4), never
    // trapping the §12 full-width dock in the gutter corridor.
    const compass = createDropCompass(MOUSE);
    assert.deepStrictEqual(compass.update({ x: 400, y: 300 }, L2), { kind: 'gutter', branchPath: [], seam: 0 });
    assert.strictEqual(compass.update({ x: 400, y: 11 }, L2).kind, 'gutter', '1px into the band: held');
    assert.deepStrictEqual(compass.update({ x: 400, y: 3 }, L2), { kind: 'container-edge', edge: 'n' },
      '9px in: the full-width dock takes over — the gutter corridor never traps it');
  });

  test('REVIEW LOCK (P11): sameZone identity — gutter handoff switches branchPath, split switches cellId', () => {
    // (a) The P9 stacked layout has TWO seam:0 gutters with overlapping grown bands — a
    // vertical drag hands off A(branchPath []) → B(branchPath [1]) directly; a seam-only
    // sameZone would keep inserting at the ROOT seam while hovering the bottom one.
    const stacked = {
      containerCss: { w: 800, h: 600 },
      cells: [
        { id: 'top', rect: { x: 0, y: 0, w: 800, h: 200 } },
        { id: 'bl', rect: { x: 0, y: 208, w: 396, h: 392 } },
        { id: 'br', rect: { x: 404, y: 208, w: 396, h: 392 } },
      ],
      gutters: [
        { branchPath: [], seam: 0, axis: 'column', rect: { x: 0, y: 200, w: 800, h: 8 } },
        { branchPath: [1], seam: 0, axis: 'row', rect: { x: 396, y: 208, w: 8, h: 392 } },
      ],
    };
    const g = createDropCompass(MOUSE);
    assert.deepStrictEqual(g.update({ x: 400, y: 204 }, stacked).branchPath, [], 'latched on the ROOT gutter');
    assert.deepStrictEqual(g.update({ x: 400, y: 400 }, stacked),
      { kind: 'gutter', branchPath: [1], seam: 0 }, 'deep in the bottom gutter: branchPath flips []→[1]');
    // (b) Two adjacent cells, no gutter: a horizontal drag along the top hands off
    // split-n(a) → split-n(b) — SAME edge, different cellId (an edge-only sameZone sticks to a).
    const twins = {
      containerCss: { w: 800, h: 600 },
      cells: [
        { id: 'a', rect: { x: 0, y: 0, w: 400, h: 600 } },
        { id: 'b', rect: { x: 400, y: 0, w: 400, h: 600 } },
      ],
      gutters: [],
    };
    const s = createDropCompass(MOUSE);
    assert.deepStrictEqual(s.update({ x: 200, y: 30 }, twins), { kind: 'split', cellId: 'a', edge: 'n' });
    assert.deepStrictEqual(s.update({ x: 600, y: 30 }, twins), { kind: 'split', cellId: 'b', edge: 'n' },
      'same edge, other cell: the cellId is part of the latch identity');
  });

  test('vanished zone resets the latch; none adopts immediately', () => {
    const compass = createDropCompass(MOUSE);
    assert.strictEqual(compass.update(at(0.5, 0.5), L1).kind, 'tab');
    const gone = { containerCss: L1.containerCss, cells: [{ id: 'cell:RENAMED', rect: CELL.rect }], gutters: [] };
    assert.deepStrictEqual(compass.update(at(0.5, 0.5, { rect: CELL.rect }), gone),
      { kind: 'tab', cellId: 'cell:RENAMED' }, 'cell:x vanished → adopt fresh, no stale latch');
    compass.reset();
    assert.strictEqual(compass.current().kind, 'none');
    assert.strictEqual(compass.update(at(0.5, 0.5), L1).kind, 'tab', 'from none: adopt immediately');
  });

  test('replay determinism: the same recorded stream twice → identical zone sequences', () => {
    const rnd = lcg(7);
    const stream = Array.from({ length: 120 }, () => ({ x: rnd() * 800, y: rnd() * 600 }));
    const runOnce = () => {
      const compass = createDropCompass(TOUCH);
      return stream.map((p) => JSON.stringify(compass.update(p, L2)));
    };
    assert.deepStrictEqual(runOnce(), runOnce());
  });

  test('translation metamorphic: layout+point shifted together → same zone', () => {
    const rnd = lcg(99);
    const dx = 137, dy = 71;
    const shifted = {
      containerCss: { w: L2.containerCss.w + dx, h: L2.containerCss.h + dy },
      cells: L2.cells.map((c) => ({ id: c.id, rect: { ...c.rect, x: c.rect.x + dx, y: c.rect.y + dy } })),
      gutters: L2.gutters.map((g) => ({ ...g, rect: { ...g.rect, x: g.rect.x + dx, y: g.rect.y + dy } })),
    };
    for (let i = 0; i < 200; i++) {
      // Sample away from container edges: translation moves the s/e edge bands (container
      // grew), so only the interior is invariant — cells/gutters/none must match exactly.
      const p = { x: 30 + rnd() * 740, y: 30 + rnd() * 540 };
      const a = resolveDropZone(p, L2, MOUSE);
      if (a.kind === 'container-edge') continue;
      const b = resolveDropZone({ x: p.x + dx, y: p.y + dy }, shifted, MOUSE);
      assert.deepStrictEqual(b, a, `at ${p.x},${p.y}`);
    }
  });

  test('update never mutates the layout it reads (frozen fixture crossing every branch)', () => {
    const frozen = JSON.parse(JSON.stringify(L2));
    Object.freeze(frozen); Object.freeze(frozen.cells); Object.freeze(frozen.gutters);
    frozen.cells.forEach((c) => { Object.freeze(c); Object.freeze(c.rect); });
    frozen.gutters.forEach((g) => { Object.freeze(g); Object.freeze(g.rect); g.branchPath && Object.freeze(g.branchPath); });
    const compass = createDropCompass(MOUSE);
    for (const p of [{ x: 5, y: 300 }, { x: 400, y: 300 }, { x: 200, y: 300 }, { x: 600, y: 20 }]) {
      compass.update(p, frozen);                    // throws under 'use strict' on any write
    }
    assert.deepStrictEqual(frozen, JSON.parse(JSON.stringify(L2)));
  });
});

// ── Ghost min-gating (§10.1) ──────────────────────────────────────────────────────────────────

describe('drop-compass — wouldFit ghost gating', () => {
  const tree2 = () => wsOf(boot()).splitTree;       // row root: [chart, cell:b]
  const FIT = (over = {}) => ({
    tree: tree2(), containerCss: { w: 800, h: 600 }, gutterCss: 8,
    minsOf: () => ({ minW: 100, minH: 100 }), paneMins: { minW: 100, minH: 100 }, ...over,
  });

  test('split fits with generous mins; refuses when the ghost cannot fit', () => {
    const zone = { kind: 'split', cellId: 'cell:b', edge: 'e' };
    assert.strictEqual(wouldFit(zone, FIT()), true, '100+100+100 + gutters ≤ 800');
    assert.strictEqual(wouldFit(zone, FIT({ minsOf: () => ({ minW: 300, minH: 100 }), paneMins: { minW: 300, minH: 100 } })),
      false, '3×300 + gutters > 800 → greyed');
  });

  test('tab gating binds the incoming pane mins onto the target cell', () => {
    const zone = { kind: 'tab', cellId: 'cell:b' };
    assert.strictEqual(wouldFit(zone, FIT()), true);
    assert.strictEqual(wouldFit(zone, FIT({ paneMins: { minW: 900, minH: 100 } })), false,
      'a pane whose min exceeds the container can never dock as tab');
  });

  test('gutter, container-edge (parallel, perpendicular, single-cell) and none', () => {
    assert.strictEqual(wouldFit({ kind: 'gutter', branchPath: [], seam: 0 }, FIT()), true);
    assert.strictEqual(wouldFit({ kind: 'container-edge', edge: 'w' }, FIT()), true, 'parallel: root splice');
    assert.strictEqual(wouldFit({ kind: 'container-edge', edge: 'n' }, FIT()), true, 'perpendicular: wrap fits 600−gutter ≥ 2×100');
    assert.strictEqual(wouldFit({ kind: 'container-edge', edge: 'n' }, FIT({ minsOf: () => ({ minW: 100, minH: 400 }), paneMins: { minW: 100, minH: 400 } })),
      false, 'wrap: 400+400+gutter > 600 → greyed');
    const single = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    assert.strictEqual(wouldFit({ kind: 'container-edge', edge: 'e' }, FIT({ tree: wsOf(single).splitTree })), true, 'single-cell → plain split path');
    assert.strictEqual(wouldFit({ kind: 'none' }, FIT()), false);
    // MATRIX CELL (P6): wouldFit × COLUMN root — n is the PARALLEL edge (root splice). The
    // 450px min discriminates: the splice fits (minW = max = 450 ≤ 800) while a mutant that
    // wraps instead aggregates along x (450+450+8 = 908 > 800) and would wrongly grey it.
    const colBase = applyCommand(migrateFromLegacy(null, (z, i) => `uid3-${z}-${i}`),
      { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'south', newCellId: 'cell:s', paneId: 'pane:s', paneRecord: REC(), scope: STRUCTURAL });
    const colFit = FIT({ tree: wsOf(colBase).splitTree, minsOf: () => ({ minW: 450, minH: 100 }), paneMins: { minW: 450, minH: 100 } });
    assert.strictEqual(wouldFit({ kind: 'container-edge', edge: 'n' }, colFit), true,
      'column root: north edge gates through the SPLICE tree, never the wrap');
  });
});

// ── T-B EXACT-FIT rider: doomedCellId closes the single-member source in the simulation ──────
// MATRIX: {split, tab, gutter} × {no doomed, doomed, doomed=self-target, stale doomed}.
// Geometry: [chart(min 700), cell:b(min 40)] row, container 800, gutter 8, dragged pane
// mins 100 — WITHOUT doomed every drop needs chart's 700 and over-greys (856 > 800);
// WITH doomed the source closes and the drop fits (148 ≤ 800).

describe('drop-compass — wouldFit exact fit (T-B doomedCellId)', () => {
  const MINS = (id) => (id === DEFAULT_CHART_CELL_ID ? { minW: 700, minH: 100 } : { minW: 40, minH: 100 });
  const XFIT = (over = {}) => ({
    tree: wsOf(boot()).splitTree, containerCss: { w: 800, h: 600 }, gutterCss: 8,
    minsOf: MINS, paneMins: { minW: 100, minH: 100 }, doomedCellId: DEFAULT_CHART_CELL_ID, ...over,
  });

  test('split: the historical over-grey becomes ACCEPTED once the doomed source closes', () => {
    const zone = { kind: 'split', cellId: 'cell:b', edge: 'e' };
    assert.strictEqual(wouldFit(zone, XFIT({ doomedCellId: null })), false, 'conservative: 700+40+100+16 = 856 > 800');
    assert.strictEqual(wouldFit(zone, XFIT()), true, 'exact: source closed → 40+100+8 = 148 ≤ 800');
  });

  test('split targeting the DOOMED cell itself stays conservative (the model refuses self-drops anyway)', () => {
    const zone = { kind: 'split', cellId: DEFAULT_CHART_CELL_ID, edge: 'w' };
    assert.strictEqual(wouldFit(zone, XFIT()), false, 'self-target: no close → 856 > 800 (a close-always mutant would accept)');
  });

  test('tab: the doomed source closes before binding the incoming mins on the target', () => {
    const zone = { kind: 'tab', cellId: 'cell:b' };
    assert.strictEqual(wouldFit(zone, XFIT({ doomedCellId: null })), false, '700 + max(40,100) + 8 = 808 > 800');
    assert.strictEqual(wouldFit(zone, XFIT()), true, 'source closed → max(40,100) = 100 ≤ 800');
  });

  test('gutter: the doomed source closes in the ghost too', () => {
    const zone = { kind: 'gutter', branchPath: [], seam: 0 };
    assert.strictEqual(wouldFit(zone, XFIT({ doomedCellId: null })), false, '700+100+40+16 = 856 > 800');
    assert.strictEqual(wouldFit(zone, XFIT()), true, '100+40+8 = 148 ≤ 800');
  });

  test('a STALE doomed id (cell already gone) is a defensive no-op, never a throw', () => {
    const zone = { kind: 'split', cellId: 'cell:b', edge: 'e' };
    assert.strictEqual(wouldFit(zone, XFIT({ doomedCellId: 'cell:vanished' })), false, 'behaves as conservative');
  });
});

describe('drop-compass — ghostTreeForDrop (the §12 preview tree, shared with wouldFit)', () => {
  test('structural zones return the exact hypothetical tree; tab/none/vanished return null', () => {
    const tree = wsOf(boot()).splitTree;
    const g = ghostTreeForDrop({ kind: 'split', cellId: 'cell:b', edge: 'e' }, tree, 'ghost:1');
    assert.ok(JSON.stringify(g).includes('ghost:1'), 'the ghost leaf is in the preview tree');
    const solved = solveLayout({ tree: g, containerCss: { w: 800, h: 600 }, dpr: 1, gutterCss: 8 });
    const ghost = solved.cells.find((c) => c.id === 'ghost:1');
    assert.ok(ghost.rectCss.x > 400, 'preview solve places the ghost on the east side');
    assert.strictEqual(ghostTreeForDrop({ kind: 'tab', cellId: 'cell:b' }, tree, 'ghost:1'), null, 'tab = highlight only');
    assert.strictEqual(ghostTreeForDrop({ kind: 'none' }, tree, 'ghost:1'), null);
    assert.strictEqual(ghostTreeForDrop({ kind: 'split', cellId: 'cell:GONE', edge: 'e' }, tree, 'ghost:1'), null, 'vanished target mid-drag');
    // Coherence with the committed command — REVIEW LOCK (P7): pin the SIDE, not just the
    // presence (a seam+1→seam mutant put the ghost before BOTH cells and stayed green).
    const gg = JSON.stringify(ghostTreeForDrop({ kind: 'gutter', branchPath: [], seam: 0 }, tree, 'ghost:2'));
    const chartIdx = gg.indexOf(DEFAULT_CHART_CELL_ID);
    assert.ok(chartIdx !== -1, 'fixture sanity: chart cell present');
    assert.ok(chartIdx < gg.indexOf('ghost:2') && gg.indexOf('ghost:2') < gg.indexOf('cell:b'),
      'seam 0 → index 1: the ghost sits strictly BETWEEN the chart cell and cell:b');
    // Container-edge parallel polarity of the ghost (twin of the P5 command golden).
    const gw = JSON.stringify(ghostTreeForDrop({ kind: 'container-edge', edge: 'w' }, tree, 'ghost:3'));
    assert.ok(gw.indexOf('ghost:3') < gw.indexOf(DEFAULT_CHART_CELL_ID), 'west ghost docks LEFTMOST');
    const ge = JSON.stringify(ghostTreeForDrop({ kind: 'container-edge', edge: 'e' }, tree, 'ghost:4'));
    assert.ok(ge.indexOf('ghost:4') > ge.indexOf('cell:b'), 'east ghost docks RIGHTMOST');
  });
});

// ── Command minting + REAL store integration ──────────────────────────────────────────────────

describe('drop-compass — commandForDrop mints onto the real store', () => {
  const MINT = (tree) => ({ paneId: 'pane:new', paneRecord: REC(), newCellId: 'cell:minted', tree });

  test('goldens: one command kind per zone kind (incl. the three container-edge shapes)', () => {
    const s = boot();
    const tree = wsOf(s).splitTree;
    assert.strictEqual(commandForDrop({ kind: 'tab', cellId: 'cell:b' }, MINT(tree)).kind, 'dock-as-tab');
    assert.strictEqual(commandForDrop({ kind: 'split', cellId: 'cell:b', edge: 's' }, MINT(tree)).direction, 'south');
    const gut = commandForDrop({ kind: 'gutter', branchPath: [], seam: 0 }, MINT(tree));
    assert.deepStrictEqual([gut.kind, gut.index], ['gutter-with-pane', 1], 'seam 0 inserts at index 1');
    const par = commandForDrop({ kind: 'container-edge', edge: 'e' }, MINT(tree));
    assert.deepStrictEqual([par.kind, par.index], ['gutter-with-pane', 2], 'parallel edge = root splice at the end');
    const parW = commandForDrop({ kind: 'container-edge', edge: 'w' }, MINT(tree));
    assert.deepStrictEqual([parW.kind, parW.index], ['gutter-with-pane', 0],
      'REVIEW LOCK (P5): parallel-START polarity — the west dock lands LEFTMOST (§12 watchlist)');
    const perp = commandForDrop({ kind: 'container-edge', edge: 'n' }, MINT(tree));
    assert.deepStrictEqual([perp.kind, perp.side], ['wrap-root-with-pane', 'start']);
    // REVIEW LOCK (P6a): the FULL direction map — a one-token DIR_OF regression ships a
    // wrong-side dock (mutant DIR_OF.w='east' landed the west drop at x=404, 503/503 green).
    for (const [edge, direction] of [['w', 'west'], ['e', 'east'], ['n', 'north'], ['s', 'south']]) {
      assert.strictEqual(commandForDrop({ kind: 'split', cellId: 'cell:b', edge }, MINT(tree)).direction,
        direction, `split ${edge} mints direction:${direction}`);
    }
    // REVIEW LOCK (P6b): the parallel/perp classification on a COLUMN root (templates t4/t6/t8
    // and any south-split boot) — n/s become the PARALLEL edges (root splice), e/w the wraps.
    const single2 = migrateFromLegacy(null, (z, i) => `uid2-${z}-${i}`);
    const colState = applyCommand(single2, { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'south', newCellId: 'cell:s', paneId: 'pane:s', paneRecord: REC(), scope: STRUCTURAL });
    const colTree = wsOf(colState).splitTree;
    assert.strictEqual(colTree.rootOrientation, 'column', 'fixture sanity: column root');
    const colN = commandForDrop({ kind: 'container-edge', edge: 'n' }, MINT(colTree));
    assert.deepStrictEqual([colN.kind, colN.index], ['gutter-with-pane', 0], 'column root: north = root splice at 0');
    const colS = commandForDrop({ kind: 'container-edge', edge: 's' }, MINT(colTree));
    assert.deepStrictEqual([colS.kind, colS.index], ['gutter-with-pane', 2], 'column root: south = root splice at end');
    const colW = commandForDrop({ kind: 'container-edge', edge: 'w' }, MINT(colTree));
    assert.deepStrictEqual([colW.kind, colW.side], ['wrap-root-with-pane', 'start'], 'column root: west = perpendicular wrap');
    const single = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    const leafEdge = commandForDrop({ kind: 'container-edge', edge: 'e' }, MINT(wsOf(single).splitTree));
    assert.strictEqual(leafEdge.kind, 'split-with-pane', 'single-cell layout: edge dock = plain split');
    assert.strictEqual(commandForDrop({ kind: 'none' }, MINT(tree)), null);
  });

  test('REAL apply: every minted command lands the pane where the zone said, lint-clean, undo-exact', () => {
    const zones = [
      { kind: 'tab', cellId: 'cell:b' },
      { kind: 'split', cellId: 'cell:b', edge: 'e' },
      { kind: 'gutter', branchPath: [], seam: 0 },
      { kind: 'container-edge', edge: 'w' },
      { kind: 'container-edge', edge: 's' },        // perpendicular on a row root → wrap rider
    ];
    for (const zone of zones) {
      const s0 = boot();
      const cmd = commandForDrop(zone, MINT(wsOf(s0).splitTree));
      const inverse = invertCommand(s0, cmd);
      const r = tryApplyCommand(s0, cmd);
      assert.strictEqual(r.applied, true, `${JSON.stringify(zone)} applies`);
      assert.deepStrictEqual(lintLayout(r.state), [], 'lint-clean after commit');
      const ws = wsOf(r.state);
      assert.strictEqual(ws.panes['pane:new'].type, 'panel', 'the pane record landed');
      if (zone.kind === 'tab') {
        // The tree DOES change (members live in the leaf's TabGroup) — the STRUCTURE doesn't.
        assert.ok(!JSON.stringify(ws.splitTree).includes('cell:minted'), 'tab: no minted cell');
        assert.ok(JSON.stringify(ws.splitTree).includes('"pane:new"'), 'tab: the pane joined the group');
      } else {
        assert.ok(JSON.stringify(ws.splitTree).includes('cell:minted'), 'structural: the minted cell exists');
      }
      const back = tryApplyCommand(r.state, inverse);
      assert.strictEqual(back.applied, true);
      assert.deepStrictEqual(back.state, s0, 'undo restores byte-exact');
    }
  });

  test('wrap rider end-to-end: south wrap puts the new full-width cell BELOW (solve proves it)', () => {
    const s0 = boot();
    const cmd = commandForDrop({ kind: 'container-edge', edge: 's' }, MINT(wsOf(s0).splitTree));
    const s1 = applyCommand(s0, cmd);
    const solved = solveLayout({ tree: wsOf(s1).splitTree, containerCss: { w: 800, h: 600 }, dpr: 1, gutterCss: 8 });
    const minted = solved.cells.find((c) => c.id === 'cell:minted');
    assert.strictEqual(minted.rectCss.w, 800, 'full width');
    assert.ok(minted.rectCss.y > 300, 'docked at the bottom');
    const layout = compassLayoutOf(solved, 1);
    assert.strictEqual(layout.containerCss.w, 800, 'compassLayoutOf round-trips the container');
    // REVIEW LOCK (P4): retina discriminance — dpr=2 must divide canvasDev back to CSS px,
    // and the last cell's CSS right edge must reach the CSS container (units agree).
    const solved2 = solveLayout({ tree: wsOf(s1).splitTree, containerCss: { w: 800, h: 600 }, dpr: 2, gutterCss: 8 });
    const layout2 = compassLayoutOf(solved2, 2);
    assert.strictEqual(layout2.containerCss.w, solved2.canvasDev.w / 2, 'dpr=2: device→CSS divided');
    assert.strictEqual(layout2.containerCss.w, 800);
    const rightMost = Math.max(...layout2.cells.map((c) => c.rect.x + c.rect.w));
    assert.strictEqual(rightMost, layout2.containerCss.w, 'CSS cells tile to the CSS container');
  });
});
