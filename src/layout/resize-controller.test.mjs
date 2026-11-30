// src/layout/resize-controller.test.mjs — W3 (spec §9, §10.1). MATRIX LAID OUT AT WRITE TIME
// (house rule §1.3). Dimensions × mechanisms, every cell discriminant:
//   hitTestHandle: 11 outputs (8 handles + header + inside + null) × band positions
//     {corner-square, edge-straddle in/out, exact-at frontier, past} × pointerType (8/16px)
//   applyHandleDrag: 8 handles × {free, min-clamp, bounds-clamp, mins-win-conflict} + anchors
//     (the opposite edges NEVER move — asserted per handle) + non-finite fail-soft
//   cursorFor: total mapping (data-driven over the whole domain)
//   sash session: latch anchor-stability (metamorphic), preview↔commit solve EQUALITY on the
//     real store, cross-check vs direct T6, seeded fuzz (finite positive weights), fail-loud
//     on bad paths.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  RESIZE_HANDLE_PX, HEADER_PX, hitTestHandle, cursorFor, applyHandleDrag, createSashSession,
} from './resize-controller.ts';
import { sashDragPx, solveLayout } from './layout-solver.ts';
import { applyCommand, migrateFromLegacy, STRUCTURAL, DEFAULT_CHART_CELL_ID } from './layout-store.ts';

const R = Object.freeze({ x: 100, y: 100, w: 300, h: 200 });   // right=400, bottom=300
const MOUSE = { pointerType: 'mouse' };                        // band 8, half 4
const TOUCH = { pointerType: 'touch' };                        // band 16, half 8

const REC = () => ({ type: 'panel', title: 'X', asset: null, tf: null, linkGroup: null, minW: 40, minH: 40 });
const wsOf = (s) => s.workspaces.find((w) => w.name === s.activeWorkspace).layout;
const boot3 = () => {
  let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  s = applyCommand(s, { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:b', paneId: 'pane:b', paneRecord: REC(), scope: STRUCTURAL });
  s = applyCommand(s, { kind: 'split-with-pane', targetCellId: 'cell:b', direction: 'east', newCellId: 'cell:c', paneId: 'pane:c', paneRecord: REC(), scope: STRUCTURAL });
  return s;
};

// ── hitTestHandle matrix ──────────────────────────────────────────────────────────────────────

describe('resize — hitTestHandle (11-output matrix × positions × pointerType)', () => {
  // [label, point, expected(mouse)] — half=4; corners are 8×8 squares on each corner.
  const MOUSE_CASES = [
    ['nw corner center', { x: 100, y: 100 }, 'nw'],
    ['nw corner outer diagonal', { x: 97, y: 97 }, 'nw'],
    ['nw corner inner diagonal', { x: 103, y: 103 }, 'nw'],
    ['ne corner', { x: 400, y: 100 }, 'ne'],
    ['sw corner', { x: 100, y: 300 }, 'sw'],
    ['se corner', { x: 400, y: 300 }, 'se'],
    ['n edge mid, straddle outer', { x: 250, y: 97 }, 'n'],
    ['n edge mid, straddle inner', { x: 250, y: 103 }, 'n'],
    ['n edge exact-at inner frontier', { x: 250, y: 104 }, 'n'],
    ['s edge mid', { x: 250, y: 301 }, 's'],
    ['w edge mid', { x: 98, y: 200 }, 'w'],
    ['e edge mid', { x: 402, y: 200 }, 'e'],
    ['corner-square frontier: x at corner edge +band → n not ne', { x: 391, y: 100 }, 'n'],
    ['header band (below n straddle, above headerPx)', { x: 250, y: 110 }, 'header'],
    ['header exact-at bottom (y+28)', { x: 250, y: 128 }, 'header'],
    ['inside (below header)', { x: 250, y: 129.01 }, 'inside'],
    ['inside deep', { x: 250, y: 250 }, 'inside'],
    ['outside past straddle north', { x: 250, y: 95 }, null],
    ['outside far', { x: 600, y: 200 }, null],
    ['outside past straddle east', { x: 405, y: 200 }, null],
  ];
  for (const [label, p, want] of MOUSE_CASES) {
    test(`mouse: ${label} → ${String(want)}`, () => {
      assert.strictEqual(hitTestHandle(p, R, MOUSE), want);
    });
  }

  test('pointerType axis COMPLETE: the same physical point across mouse/pen/touch bands', () => {
    // 6px out: beyond the 8px band (mouse AND pen — pen rides the mouse band, W1 standard),
    // inside the 16px touch band. A pen:8→99 regression must die here (P7 surviving mutant).
    assert.strictEqual(hitTestHandle({ x: 250, y: 94 }, R, MOUSE), null, '6px out > mouse half 4');
    assert.strictEqual(hitTestHandle({ x: 250, y: 94 }, R, { pointerType: 'pen' }), null, '6px out > pen half 4');
    assert.strictEqual(hitTestHandle({ x: 250, y: 94 }, R, TOUCH), 'n', '6px out < touch half 8');
    assert.strictEqual(hitTestHandle({ x: 250, y: 97 }, R, { pointerType: 'pen' }), 'n', 'pen grabs inside its 8px band');
    assert.strictEqual(hitTestHandle({ x: 107, y: 107 }, R, TOUCH), 'nw', 'touch corner square is 16×16');
  });

  test('REVIEW LOCK (P3): the override axis — handlePx/headerPx are RESPECTED, not decorative', () => {
    // Same physical points flip under overrides (chrome passes per-pane title heights):
    assert.strictEqual(hitTestHandle({ x: 250, y: 145 }, R, MOUSE), 'inside', 'default headerPx 28');
    assert.strictEqual(hitTestHandle({ x: 250, y: 145 }, R, { pointerType: 'mouse', headerPx: 60 }), 'header',
      'a taller title bar extends the MOVE band (a dropped override mis-routes it to content)');
    assert.strictEqual(hitTestHandle({ x: 250, y: 88 }, R, MOUSE), null, 'default band 8 misses at 12px out');
    assert.strictEqual(hitTestHandle({ x: 250, y: 88 }, R, { pointerType: 'mouse', handlePx: 40 }), 'n',
      'a wider grab band reaches it (accessibility override is load-bearing)');
  });

  test('non-finite points and degenerate rects never throw, never match', () => {
    assert.strictEqual(hitTestHandle({ x: Number.NaN, y: 100 }, R, MOUSE), null);
    assert.strictEqual(hitTestHandle({ x: 100, y: Infinity }, R, MOUSE), null);
    const tiny = { x: 0, y: 0, w: 0, h: 0 };
    assert.strictEqual(hitTestHandle({ x: 0, y: 0 }, tiny, MOUSE), 'nw', 'zero rect: all corners coincide, nw wins by order');
  });

  test('every rect point maps to exactly ONE of the 11 outputs (seeded fuzz totality)', () => {
    let s = 7;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0), s / 2 ** 32);
    const domain = new Set(['n', 's', 'e', 'w', 'nw', 'ne', 'se', 'sw', 'header', 'inside', null]);
    for (let i = 0; i < 4000; i++) {
      const p = { x: 90 + rnd() * 320, y: 90 + rnd() * 220 };
      const hit = hitTestHandle(p, R, i % 2 ? MOUSE : TOUCH);
      assert.ok(domain.has(hit), `unknown output ${String(hit)}`);
    }
  });
});

// ── cursorFor total mapping ───────────────────────────────────────────────────────────────────

describe('resize — cursorFor (total)', () => {
  const MAP = [
    ['n', 'ns-resize'], ['s', 'ns-resize'], ['e', 'ew-resize'], ['w', 'ew-resize'],
    ['nw', 'nwse-resize'], ['se', 'nwse-resize'], ['ne', 'nesw-resize'], ['sw', 'nesw-resize'],
    ['header', 'grab'], ['inside', 'default'], [null, 'default'],
  ];
  for (const [hit, cursor] of MAP) {
    test(`${String(hit)} → ${cursor}`, () => { assert.strictEqual(cursorFor(hit), cursor); });
  }
});

// ── applyHandleDrag matrix ────────────────────────────────────────────────────────────────────

describe('resize — applyHandleDrag (8 handles × {free, min, bounds, conflict} + anchors)', () => {
  const C = Object.freeze({ minW: 80, minH: 60, bounds: Object.freeze({ x: 0, y: 0, w: 800, h: 600 }) });
  // Per-handle: which edges move; the OTHERS are anchors and must never move.
  const CASES = [
    // [handle, dx, dy, expected rect]
    ['w', -20, 999, { x: 80, y: 100, w: 320, h: 200 }],        // dy ignored by w
    ['e', 30, 999, { x: 100, y: 100, w: 330, h: 200 }],
    ['n', 999, -10, { x: 100, y: 90, w: 300, h: 210 }],
    ['s', 999, 25, { x: 100, y: 100, w: 300, h: 225 }],
    ['nw', -20, -10, { x: 80, y: 90, w: 320, h: 210 }],
    ['ne', 30, -10, { x: 100, y: 90, w: 330, h: 210 }],
    ['sw', -20, 25, { x: 80, y: 100, w: 320, h: 225 }],
    ['se', 30, 25, { x: 100, y: 100, w: 330, h: 225 }],
  ];
  for (const [h, dx, dy, want] of CASES) {
    test(`free drag ${h}: moved edges only, anchors pinned`, () => {
      const r = applyHandleDrag(R, h, dx, dy, C);
      assert.deepStrictEqual(r, want);
      // anchor assertions: right/bottom (or left/top) never moved unless the handle owns them
      if (!h.includes('w')) assert.strictEqual(r.x, R.x, 'left anchored');
      if (!h.includes('e')) assert.strictEqual(r.x + r.w, R.x + R.w, 'right anchored');
      if (!h.includes('n')) assert.strictEqual(r.y, R.y, 'top anchored');
      if (!h.includes('s')) assert.strictEqual(r.y + r.h, R.y + R.h, 'bottom anchored');
    });
  }

  test('min clamps: the dragged edge stops at minW/minH (all 4 directions)', () => {
    assert.deepStrictEqual(applyHandleDrag(R, 'w', 500, 0, C), { x: 320, y: 100, w: 80, h: 200 });
    assert.deepStrictEqual(applyHandleDrag(R, 'e', -500, 0, C), { x: 100, y: 100, w: 80, h: 200 });
    assert.deepStrictEqual(applyHandleDrag(R, 'n', 0, 500, C), { x: 100, y: 240, w: 300, h: 60 });
    assert.deepStrictEqual(applyHandleDrag(R, 's', 0, -500, C), { x: 100, y: 100, w: 300, h: 60 });
  });

  test('bounds clamps: the dragged edge stops at the container (all 4 + corner both-axes)', () => {
    assert.deepStrictEqual(applyHandleDrag(R, 'w', -500, 0, C), { x: 0, y: 100, w: 400, h: 200 });
    assert.deepStrictEqual(applyHandleDrag(R, 'e', 900, 0, C), { x: 100, y: 100, w: 700, h: 200 });
    assert.deepStrictEqual(applyHandleDrag(R, 'n', 0, -500, C), { x: 100, y: 0, w: 300, h: 300 });
    assert.deepStrictEqual(applyHandleDrag(R, 's', 0, 900, C), { x: 100, y: 100, w: 300, h: 500 });
    assert.deepStrictEqual(applyHandleDrag(R, 'nw', -500, -500, C), { x: 0, y: 0, w: 400, h: 300 });
  });

  test('mins WIN over bounds on conflict — ALL 4 edges + a double-conflict corner (§10.1)', () => {
    const tightW = { minW: 900, minH: 60, bounds: { x: 0, y: 0, w: 800, h: 600 } };
    const tightH = { minW: 80, minH: 700, bounds: { x: 0, y: 0, w: 800, h: 600 } };
    for (const [h, c, axis] of [['w', tightW, 'w'], ['e', tightW, 'w'], ['n', tightH, 'h'], ['s', tightH, 'h']]) {
      const r = applyHandleDrag(R, h, h === 'w' ? 500 : h === 'e' ? -500 : 0, h === 'n' ? 500 : h === 's' ? -500 : 0, c);
      assert.strictEqual(axis === 'w' ? r.w : r.h, axis === 'w' ? 900 : 700,
        `${h}: held at min even though it exceeds bounds (clamp ORDER is load-bearing)`);
      if (!h.includes('w')) assert.strictEqual(r.x, R.x, 'left anchored');
      if (!h.includes('e')) assert.strictEqual(r.x + r.w, R.x + R.w, 'right anchored');
      if (!h.includes('n')) assert.strictEqual(r.y, R.y, 'top anchored');
      if (!h.includes('s')) assert.strictEqual(r.y + r.h, R.y + R.h, 'bottom anchored');
    }
    const both = { minW: 900, minH: 700, bounds: { x: 0, y: 0, w: 800, h: 600 } };
    const corner = applyHandleDrag(R, 'nw', 500, 500, both);
    assert.deepStrictEqual([corner.w, corner.h], [900, 700], 'double-conflict corner: both axes min-held');
  });

  test('the inX/inY gate: a point in an edge band but off-pane on the OTHER axis is null', () => {
    assert.strictEqual(hitTestHandle({ x: 96, y: 500 }, R, MOUSE), null, 'w-band x, 200px below the pane');
    assert.strictEqual(hitTestHandle({ x: 250, y: 280 }, R, MOUSE), 'inside', 'sanity: in-pane control');
    assert.strictEqual(hitTestHandle({ x: 600, y: 98 }, R, MOUSE), null, 'n-band y, far east of the pane');
    // exact-at OUTER frontiers (last grabbable pixel — a <= → < mutant loses it)
    assert.strictEqual(hitTestHandle({ x: 404, y: 200 }, R, MOUSE), 'e', 'x=right+half exact');
    assert.strictEqual(hitTestHandle({ x: 96, y: 200 }, R, MOUSE), 'w', 'x=left−half exact');
    assert.strictEqual(hitTestHandle({ x: 250, y: 96 }, R, MOUSE), 'n', 'y=top−half exact');
    assert.strictEqual(hitTestHandle({ x: 250, y: 304 }, R, MOUSE), 's', 'y=bottom+half exact');
  });

  test('REVIEW LOCK (P4): NON-ORIGIN bounds — all four origin terms are load-bearing', () => {
    // A float bounded to the chart zone (under the toolbar, right of the sidebar): the
    // container origin is (100,100), right edge 900, bottom 700. Dragging each edge to its
    // bound pins bounds.x / bounds.y / bounds.x+w / bounds.y+h — a dropped origin term
    // clamps 100px short (reviewer: 4 surviving mutants, all killed by this case).
    const C2 = { minW: 80, minH: 60, bounds: { x: 100, y: 100, w: 800, h: 600 } };
    const F = { x: 300, y: 300, w: 200, h: 150 };    // right=500, bottom=450
    assert.deepStrictEqual(applyHandleDrag(F, 'w', -900, 0, C2), { x: 100, y: 300, w: 400, h: 150 }, 'west stops at bounds.x=100');
    assert.deepStrictEqual(applyHandleDrag(F, 'n', 0, -900, C2), { x: 300, y: 100, w: 200, h: 350 }, 'north stops at bounds.y=100');
    assert.deepStrictEqual(applyHandleDrag(F, 'e', 900, 0, C2), { x: 300, y: 300, w: 600, h: 150 }, 'east stops at bounds.x+w=900');
    assert.deepStrictEqual(applyHandleDrag(F, 's', 0, 900, C2), { x: 300, y: 300, w: 200, h: 400 }, 'south stops at bounds.y+h=700');
  });

  test('non-finite deltas are a no-op (fail-soft, W1 doctrine)', () => {
    assert.deepStrictEqual(applyHandleDrag(R, 'se', Number.NaN, 5, C), R);
    assert.deepStrictEqual(applyHandleDrag(R, 'n', 0, -Infinity, C), R);
  });
});

// ── Sash session ──────────────────────────────────────────────────────────────────────────────

describe('resize — latched sash session (T6 push-chain, preview↔commit equality)', () => {
  const INPUT = () => ({
    tree: wsOf(boot3()).splitTree,
    containerCss: { w: 900, h: 600 },
    dpr: 1,
    gutterCss: 8,
    minsOf: () => ({ minW: 60, minH: 60 }),
  });

  test('previewTree(delta) === direct sealed sashDragPx on the latched input (cross-check)', () => {
    const input = INPUT();
    const session = createSashSession({ home: 'root', input, branchPath: [], seam: 0 });
    for (const d of [-120, -30, 0, 45, 200]) {
      assert.deepStrictEqual(session.previewTree(d), sashDragPx(input, [], 0, d), `delta ${d}`);
    }
  });

  test('anchor stability (metamorphic): the same cumulative delta through ANY move path', () => {
    const session = createSashSession({ home: 'root', input: INPUT(), branchPath: [], seam: 0 });
    const direct = session.previewTree(70);
    session.previewTree(10); session.previewTree(-40); session.previewTree(180);   // noise moves
    assert.deepStrictEqual(session.previewTree(70), direct, 'pure function of the cumulative delta');
  });

  test('commit = set-branch-weights captured from the preview; store apply solves IDENTICALLY', () => {
    const s0 = boot3();
    const input = { ...INPUT(), tree: wsOf(s0).splitTree };
    const session = createSashSession({ home: 'root', input, branchPath: [], seam: 0 });
    const preview = session.previewTree(85);
    const cmd = session.commitCommand(85);
    assert.strictEqual(cmd.kind, 'set-branch-weights');
    const s1 = applyCommand(s0, cmd);
    const a = solveLayout({ ...input, tree: preview });
    const b = solveLayout({ ...input, tree: wsOf(s1).splitTree });
    assert.deepStrictEqual(b.cells.map((c) => c.rectDev), a.cells.map((c) => c.rectDev),
      'the committed layout is pixel-identical to the preview — they can never diverge');
  });

  test('the latch really is a latch: a caller MUTATING its own input never moves the anchor', () => {
    const input = INPUT();
    const session = createSashSession({ home: 'root', input, branchPath: [], seam: 0 });
    const before = session.previewTree(50);
    // REVIEW LOCK (P1): readonly is TS-only — a real in-place mutation of the caller's input
    // (container resize mid-drag writing into the same object) must NOT reach the latch.
    input.containerCss.w = 450;                    // IN-PLACE (zero-alloc caller pattern) —
    input.containerCss.h = 300;                    // discriminates the nested DEEP copy
    input.gutterCss = 40;                          // reassignment covers the shell copy
    assert.deepStrictEqual(session.previewTree(50), before, 'defensive snapshot holds the anchor');
  });

  test('sash on a NESTED branch (path [1]): descent, preview and commit target the right branch', () => {
    let s = boot3();                                 // row root: [chart, b, c]
    s = applyCommand(s, { kind: 'split-with-pane', targetCellId: 'cell:b', direction: 'south', newCellId: 'cell:d', paneId: 'pane:d', paneRecord: REC(), scope: STRUCTURAL });
    const input = { tree: wsOf(s).splitTree, containerCss: { w: 900, h: 600 }, dpr: 1, gutterCss: 8, minsOf: () => ({ minW: 40, minH: 40 }) };
    const session = createSashSession({ home: 'root', input, branchPath: [1], seam: 0 });
    const preview = session.previewTree(60);
    const cmd = session.commitCommand(60);
    assert.deepStrictEqual(cmd.branchPath, [1]);
    const s1 = applyCommand(s, cmd);
    const a = solveLayout({ ...input, tree: preview });
    const b = solveLayout({ ...input, tree: wsOf(s1).splitTree });
    assert.deepStrictEqual(b.cells.map((c) => c.rectDev), a.cells.map((c) => c.rectDev),
      'nested-branch commit is pixel-identical to its preview');
    const rootBefore = input.tree.root.children.map((ch) => ch.weight);
    const rootAfter = wsOf(s1).splitTree.root.children.map((ch) => ch.weight);
    assert.deepStrictEqual(rootAfter, rootBefore, 'the ROOT branch weights were untouched');
  });

  test('seeded fuzz: previews keep weights finite and non-negative across wild deltas', () => {
    let s = 13;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0), s / 2 ** 32);
    const session = createSashSession({ home: 'root', input: INPUT(), branchPath: [], seam: 1 });
    for (let i = 0; i < 300; i++) {
      const tree = session.previewTree((rnd() - 0.5) * 4000);
      const weights = tree.root.children.map((ch) => ch.weight);
      assert.ok(weights.every((w) => Number.isFinite(w) && w >= 0), `iter ${i}: ${weights}`);
    }
  });

  test('fail-loud: a commit against a path that is not a branch throws with the path named', () => {
    const single = migrateFromLegacy(null, (z, i) => `u-${z}-${i}`);
    const session = createSashSession({
      home: 'root',
      input: { tree: wsOf(single).splitTree, containerCss: { w: 800, h: 600 }, dpr: 1, gutterCss: 8 },
      branchPath: [], seam: 0,
    });
    assert.throws(() => session.commitCommand(10), /branch|seam|range|tree/i, 'fails loud (T6 or local guard — never a silent wrong commit)');
  });
});

// ── ★ sceau S4-4b p5 — le producteur nomme sa surface ─────────────────────────────────────────
describe('★ sceau S4-4b p5 — createSashSession et le rider `home`', () => {
  const INP = () => ({
    tree: { root: { kind: 'branch', orientation: 'row', children: [
      { weight: 1, node: { kind: 'leaf', id: 'cell:a', group: { members: ['pane:a'], active: 'pane:a' } } },
      { weight: 1, node: { kind: 'leaf', id: 'cell:b', group: { members: ['pane:b'], active: 'pane:b' } } },
    ] }, rootOrientation: 'row' },
    containerCss: { w: 1000, h: 600 }, dpr: 1, gutterCss: 8,
  });

  test('une surface de FENÊTRE fait porter le rider à la commande', () => {
    const cmd = createSashSession({ home: 'ctx-w1', input: INP(), branchPath: [], seam: 0 }).commitCommand(120);
    assert.equal(cmd.kind, 'set-branch-weights');
    assert.equal(cmd.home, 'ctx-w1', 'sinon la commande redimensionne la RACINE, pas la fenêtre tirée');
  });

  test('à la RACINE, AUCUNE clé `home` — pas même `home: \'root\'`, que `resolveHome` refuse', () => {
    const cmd = createSashSession({ home: 'root', input: INP(), branchPath: [], seam: 0 }).commitCommand(120);
    assert.equal(Object.hasOwn(cmd, 'home'), false, 'parité byte du chemin scellé');
  });

  test('omettre `home` est REFUSÉ BRUYAMMENT — ce fichier de test est en `.mjs`, que tsc ne regarde pas', () => {
    // Sans ce refus, un harnais non typé construirait une session dont le rider serait
    // `home: undefined` : une clé de plus sur un chemin qui doit rester byte-identique.
    assert.throws(() => createSashSession({ input: INP(), branchPath: [], seam: 0 }), /`home` is required/);
    assert.throws(() => createSashSession({ home: '', input: INP(), branchPath: [], seam: 0 }), /`home` is required/);
  });
});
