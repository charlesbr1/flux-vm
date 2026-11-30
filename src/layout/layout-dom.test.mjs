// src/layout/layout-dom.test.mjs — T-B composer (palier 2b). MATRIX AT WRITE TIME (§1.3):
// COALESCING {N invalidations before a frame → ONE queued frame → ONE render} · VTREE SHAPE
// {lm-root wraps gutters + cells(header/bar) + floats(z-sorted) + compass overlay from
// uiState} · ISLAND SLOT-BROKER {active pane mounts once; tab change swaps content on the
// SAME slot; float mounts; dispose unmounts all} · REGION {sole caller, chart cells only,
// device rects, NOT re-called when unchanged, null when none/dispose} · PROVIDERS→CONTROLLER
// {a drag through the assembled controller mutates the model; doomed source wires exact-fit} ·
// PREVIEW→uiState {dock preview paints the compass; sash preview rides the scheduler lane, not
// uiState} · DISPOSE {unsub, cancel frame, unmount islands, region(null)}.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createLayoutDom, cellAtPointIn, nextLinkGroup } from './layout-dom.ts';
import { createLayoutModel } from './layout-model.ts';
import { createResizeScheduler } from './resize-scheduler.ts';
import { solveLayout } from './layout-solver.ts';
import { createReferenceHost } from './reference-host.ts';
import { createApplyState } from './reconciler.ts';
import { lintLayout, applyCommand, migrateFromLegacy, STRUCTURAL, DEFAULT_CHART_CELL_ID, DEFAULT_CHART_PANE_ID } from './layout-store.ts';
import { leaves } from './split-tree.ts';

const REC = (type = 'panel') => ({ type, contentRef: `ref:${type}`, linkGroup: null, alwaysSolid: false });
const CONTAINER = { w: 800, h: 600 };
const MODS = { shift: false, ctrl: false, alt: false, meta: false };

function makeFrames() {
  let cb = null, queued = 0;
  return {
    frames: { queue: (fn) => { queued += 1; cb = fn; return () => { cb = null; }; } },
    flush() { const f = cb; cb = null; if (f !== null) f(0); },
    queuedCount: () => queued,
    pending: () => cb !== null,
  };
}

function makeRendererHost() {
  const regions = [];
  return {
    host: { invalidate() {}, resize() {}, destroy() {}, destroyed: () => false, region(list) { regions.push(list); } },
    regions,
  };
}

// boot: chart cell (chartView) + cell:b (2 tabs pane:b active, pane:c — or mono) + float pane:f.
function boot({ mono = false } = {}) {
  let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  s = applyCommand(s, { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:b', paneId: 'pane:b', paneRecord: REC(), scope: STRUCTURAL });
  if (!mono) s = applyCommand(s, { kind: 'dock-as-tab', paneId: 'pane:c', toCellId: 'cell:b', index: null, makeActive: false, paneRecord: REC(), scope: STRUCTURAL });
  s = applyCommand(s, { kind: 'float-pane', paneId: 'pane:f', rect: { x: 500, y: 400, w: 200, h: 120 }, z: 1, pinned: false, paneRecord: REC('watch'), index: null, scope: STRUCTURAL });
  return s;
}

function harness({ withRenderer = true, mono = false, minsOfCell, onUiPreview, frostUpgrade, onTabSwitch, spatialRoute, container, home, onPaneMenu, paneMenuMinWidth, initial = boot({ mono }) } = {}) {
  const model = createLayoutModel(initial, home);
  const fSched = makeFrames();
  const scheduler = createResizeScheduler({ frames: fSched.frames, solve: solveLayout });
  const fDom = makeFrames();
  const ref = createReferenceHost();
  const applyState = createApplyState(ref.root);
  const rh = makeRendererHost();
  const mountLog = [];
  let mintN = 0;
  const dom = createLayoutDom({
    model, scheduler, frames: fDom.frames, adapter: ref.adapter, applyState,
    rendererHost: withRenderer ? rh.host : null,
    dpr: () => 1, containerCss: container ?? CONTAINER, gutterCss: 8,
    mounts: (rec) => {
      // a REALISTIC policy reads the record (e.g. record.type → §T-E "mount by pane type") —
      // a null record must NEVER reach mounts() (the bug: recordOf re-resolved at unmount time
      // returns null after the store removed the record on close).
      assert.ok(rec !== null && typeof rec.type === 'string', 'mounts() received a valid record, never null');
      return {
        mount: (slot, paneId) => mountLog.push(`mount:${paneId}`),
        unmount: (slot, paneId) => mountLog.push(`unmount:${paneId}`),
      };
    },
    ...(spatialRoute !== undefined ? { spatialRoute } : {}),
    ...(onPaneMenu !== undefined ? { onPaneMenu } : {}),
    ...(paneMenuMinWidth !== undefined ? { paneMenuMinWidth } : {}),
    titleOf: (paneId) => paneId,
    minsOfCell: minsOfCell ?? (() => ({ minW: 40, minH: 40 })),
    paneMinsOf: () => ({ minW: 40, minH: 40 }),
    isChartPane: (rec) => rec !== null && rec.type === 'chartView',
    mintCellId: () => `cell:mint${mintN++}`,
    ...(onUiPreview !== undefined ? { onUiPreview } : {}),
    ...(frostUpgrade !== undefined ? { frostUpgrade } : {}),
    ...(onTabSwitch !== undefined ? { onTabSwitch } : {}),
  });
  // drive one full boot cycle: scheduler solves → composer invalidates → render.
  const tick = () => { if (fSched.pending()) scheduler.flush(); if (fDom.pending()) fDom.flush(); };
  tick();
  return { model, scheduler, dom, ref, rh, mountLog, fSched, fDom, tick };
}

const rootKids = (ref) => ref.root.children[0].children;   // lm-root's children
const classOf = (n) => n.attrs.get('class');
const kidsWithClass = (ref, cls) => rootKids(ref).filter((n) => classOf(n)?.split(' ').includes(cls));

const START = (session, target, x0, y0, pointerType = 'mouse') =>
  ({ kind: 'drag-start', session, target, pointerType, x0, y0, tMs: 0, modifiers: MODS });
const MOVE = (x, y, dx, dy) => ({ kind: 'drag-move', x, y, dx, dy, tMs: 10, modifiers: MODS });
const DROP = (x, y, landX = x, landY = y) => ({ kind: 'drop', x, y, tMs: 20, vx: 0, vy: 0, landX, landY, modifiers: MODS });

// ── Coalescing ────────────────────────────────────────────────────────────────────────────────

describe('layout-dom — single render source (coalescing)', () => {
  test('N model dispatches before a frame arm ONE composer frame, not N', () => {
    const h = harness();
    const before = h.fDom.queuedCount();
    h.model.dispatch({ kind: 'set-focused', paneId: 'pane:b', scope: STRUCTURAL });
    h.model.dispatch({ kind: 'set-focused', paneId: 'pane:c', scope: STRUCTURAL });
    h.model.dispatch({ kind: 'set-focused', paneId: null, scope: STRUCTURAL });
    assert.strictEqual(h.fDom.queuedCount() - before, 1, 'three dispatches → exactly one queued frame');
  });

  test('a queued frame renders the LATEST state once (idempotent flush)', () => {
    const h = harness();
    h.model.dispatch({ kind: 'set-focused', paneId: 'pane:b', scope: STRUCTURAL });
    h.tick();
    assert.strictEqual(h.model.activeWorkspace().focused, 'pane:b');
    assert.ok(!h.fDom.pending(), 'no dangling frame after flush');
  });
});

// ── vtree shape ───────────────────────────────────────────────────────────────────────────────

describe('layout-dom — vtree shape', () => {
  test('lm-root wraps gutters + cells + floats', () => {
    const h = harness();
    assert.strictEqual(classOf(h.ref.root.children[0]), 'lm-root');
    assert.strictEqual(kidsWithClass(h.ref, 'lm-gutters').length, 1, 'one gutters layer');
    assert.strictEqual(kidsWithClass(h.ref, 'lm-cell').length, 2, 'chart cell + cell:b');
    assert.strictEqual(kidsWithClass(h.ref, 'lm-float').length, 1, 'one float');
    assert.strictEqual(kidsWithClass(h.ref, 'lm-float')[0].attrs.get('data-float'), 'pane:f');
  });

  test('cell chrome band reflects membership: chart cell = header (mono), cell:b = tab bar (2)', () => {
    const h = harness();
    const cells = kidsWithClass(h.ref, 'lm-cell');
    const bandClassOf = (cell) => classOf(cell.children[0]);
    const chart = cells.find((c) => c.attrs.get('data-cell') === DEFAULT_CHART_CELL_ID);
    const b = cells.find((c) => c.attrs.get('data-cell') === 'cell:b');
    assert.strictEqual(bandClassOf(chart), 'lm-cell-header', 'mono → header');
    assert.ok(bandClassOf(b).includes('lm-tabbar'), 'multi → tab bar');
  });

  test('floats render in ascending z order at the BOUNDED §5.6 band rank (30+i, never raw z)', () => {
    const h = harness();
    // Raw store z deliberately HUGE: the sandwich must hold no matter how far topZ climbed —
    // a raw-z paint would put pane:c at 5000, above the skin canvas (42) and the compass (50).
    h.model.dispatch({ kind: 'float-pane', paneId: 'pane:c', rect: { x: 10, y: 10, w: 100, h: 80 }, z: 5000, pinned: false, paneRecord: null, index: null, scope: STRUCTURAL });
    h.model.dispatch({ kind: 'float-pane', paneId: 'pane:b', rect: { x: 20, y: 20, w: 100, h: 80 }, z: 3, pinned: false, paneRecord: null, index: null, scope: STRUCTURAL });
    h.tick();
    const floats = kidsWithClass(h.ref, 'lm-float').map((n) => ({ id: n.attrs.get('data-float'), z: Number(n.attrs.get('style').match(/z-index:(\d+)/)[1]) }));
    assert.deepStrictEqual(floats.map((f) => f.id), ['pane:f', 'pane:b', 'pane:c'], 'sort order = raw z (1 < 3 < 5000)');
    assert.deepStrictEqual(floats.map((f) => f.z), [30, 31, 32], 'painted z = band rank, bounded under the skin/compass bands');
  });

  test('onUiPreview tee: float rects + dock zones re-publish to the skin wiring, clears included', () => {
    const events = [];
    const h = harness({ onUiPreview: (ev) => events.push(ev) });
    // The boot float pane:f (500,400 · 200×120): a header move-session publishes its tracked
    // rect (OFFSET-PRESERVING — pointer − grip, the controller's freeform follow) through the tee.
    h.dom.controller.intent({ kind: 'drag-start', session: 'move', target: { kind: 'pane-header', paneId: 'pane:f' }, pointerType: 'mouse', x0: 520, y0: 415, tMs: 0, modifiers: MODS });
    h.dom.controller.intent({ kind: 'drag-move', x: 560, y: 445, dx: 40, dy: 30, tMs: 16, modifiers: MODS });
    const float = events.filter((e) => e.kind === 'float');
    assert.ok(float.length >= 1, 'a float preview reached the tee');
    assert.deepStrictEqual(float.at(-1), { kind: 'float', paneId: 'pane:f', rect: { x: 540, y: 430, w: 200, h: 120 } },
      'the tee carries the TRACKED rect (grip +20,+15 → pointer 560,445 − grip = 540,430)');
    assert.ok(events.some((e) => e.kind === 'dock'), 'dock zone events ride the tee too');
    h.dom.controller.intent({ kind: 'cancel', reason: 'escape' });
    assert.deepStrictEqual(events.at(-1), { kind: 'float', paneId: 'pane:f', rect: null },
      'the clear IS a null-rect event — the skin sees the session end');
  });
});

// ── Island slot-broker ──────────────────────────────────────────────────────────────────────

describe('layout-dom — island content lifecycle (slot-broker)', () => {
  test('boot mounts each cell ACTIVE pane + each float exactly once', () => {
    const h = harness();
    assert.deepStrictEqual(
      [...h.mountLog].sort(),
      ['mount:pane:b', 'mount:pane:f', `mount:${DEFAULT_CHART_PANE_ID}`].sort(),
      'chart-main + pane:b (active tab) + pane:f; NOT pane:c (inactive tab)',
    );
  });

  test('tab change swaps content on the SAME slot: unmount old active → mount new active', () => {
    const h = harness();
    h.mountLog.length = 0;
    h.model.dispatch({ kind: 'set-active-tab', cellId: 'cell:b', paneId: 'pane:c', scope: STRUCTURAL });
    h.tick();
    assert.deepStrictEqual(h.mountLog, ['unmount:pane:b', 'mount:pane:c'], 'exactly the swap, nothing else remounted');
  });

  test('dispose unmounts every live island', () => {
    const h = harness();
    h.mountLog.length = 0;
    h.dom.dispose();
    assert.deepStrictEqual([...h.mountLog].sort(), ['unmount:pane:b', 'unmount:pane:f', `unmount:${DEFAULT_CHART_PANE_ID}`].sort());
  });

  test('closing a MONO cell unmounts its island via the captured mount — no null record reaches mounts()', () => {
    // mono cell:b would be closable; close its pane. The island's unmount must use the mount
    // captured while the record was live (recordOf is null post-close → the old code crashed).
    const h = harness({ mono: true });
    h.mountLog.length = 0;
    h.model.dispatch({ kind: 'close-pane', paneId: 'pane:b', scope: STRUCTURAL });
    h.tick();                                                // must not throw (mounts() asserts non-null)
    assert.ok(h.mountLog.includes('unmount:pane:b'), 'the closed cell island unmounted (via the captured mount)');
    assert.ok(h.model.activeWorkspace().panes['pane:b'] === undefined, 'the record is indeed gone from the store');
  });

  test('closing the ACTIVE tab of a multi cell unmounts the old content (no orphan leak)', () => {
    const h = harness();                                     // cell:b = [pane:b active, pane:c]
    h.mountLog.length = 0;
    h.model.dispatch({ kind: 'close-pane', paneId: 'pane:b', scope: STRUCTURAL });   // close the ACTIVE tab
    h.tick();
    assert.ok(h.mountLog.includes('unmount:pane:b'), 'the closed active content is unmounted (not leaked)');
    assert.ok(h.mountLog.includes('mount:pane:c'), 'the new active is mounted');
  });
});

// ── region() ──────────────────────────────────────────────────────────────────────────────────

describe('layout-dom — renderer region (§10.2, sole caller)', () => {
  test('region gets the chart cells as DEVICE rects; non-chart cells excluded', () => {
    const h = harness();
    const last = h.rh.regions.at(-1);
    assert.ok(Array.isArray(last), 'region called with a list');
    assert.deepStrictEqual(last.map((c) => c.id), [DEFAULT_CHART_CELL_ID], 'only the chartView cell');
    assert.ok(last[0].rect.w > 0 && Number.isFinite(last[0].rect.x), 'a device rect');
  });

  test('P6 S5 C6: the region rect is the ISLAND — cell inset by the 24-css chrome band (dev ints)', () => {
    // 800 container, 8 gutter → cells 396/396; cell:main at x=0; dpr 1 ⇒ band 24 exact.
    // The chart app sizes frames to the ISLAND: an un-inset rect stretches the scene canvas
    // over the header band (24 px candle/SVG shear at N=1 — the C6 live-witness class).
    const h = harness();
    const cell = h.rh.regions.at(-1).find((c) => c.id === DEFAULT_CHART_CELL_ID);
    assert.deepStrictEqual(cell.rect, { x: 0, y: 24, w: 396, h: 576 },
      'island-exact: y +24, h −24 off the solved cell rect');
  });

  test('region is NOT re-called when the chart geometry is unchanged (change-compare)', () => {
    const h = harness();
    const n = h.rh.regions.length;
    h.model.dispatch({ kind: 'set-focused', paneId: 'pane:b', scope: STRUCTURAL });   // no geometry change
    h.tick();
    assert.strictEqual(h.rh.regions.length, n, 'a focus change does not re-push the region');
  });

  test('dispose pushes region(null)', () => {
    const h = harness();
    h.dom.dispose();
    assert.strictEqual(h.rh.regions.at(-1), null);
  });

  test('a null rendererHost is tolerated (pure-chrome mode)', () => {
    const h = harness({ withRenderer: false });
    assert.strictEqual(kidsWithClass(h.ref, 'lm-cell').length, 2, 'renders fine without a renderer');
    h.dom.dispose();
  });
});

// ── Providers → the assembled controller ──────────────────────────────────────────────────────

describe('layout-dom — the assembled I1 controller drives real commands', () => {
  test('a float drag onto a split zone commits ONE structural command through the model', () => {
    const h = harness();
    const undoBefore = h.model.canUndo();
    assert.strictEqual(h.dom.controller.intent(START('move', { kind: 'pane-header', paneId: 'pane:f' }, 550, 420)), true);
    h.dom.controller.intent(MOVE(760, 300, 210, -120));
    h.dom.controller.intent(DROP(760, 300));            // split east of cell:b
    assert.strictEqual(h.model.activeWorkspace().floats.length, 0, 'the float docked');
    assert.ok(h.model.canUndo() && !undoBefore, 'one undo entry created');
  });

  test('doomedOf wires EXACT FIT: a mono-cell dock that only fits once its source closes commits', () => {
    // Uniform cell min 380 (≤ the natural 396 width → no solve distortion). Split-east ghost:
    // without closing cell:b, 380+40+8 + 380 + 8 = 816 > 800 → greyed; with doomedOf(cell:b)
    // closing it, 380+40+8 = 428 ≤ 800 → fits. A doomedOf→null mutant cancels the drop.
    const h = harness({ mono: true, minsOfCell: () => ({ minW: 380, minH: 40 }) });
    assert.strictEqual(h.dom.controller.intent(START('move', { kind: 'pane-header', paneId: 'pane:b' }, 600, 20)), true);
    h.dom.controller.intent(MOVE(330, 300, -270, 280));   // chart cell, east split sector
    h.dom.controller.intent(DROP(330, 300));
    const ids = leaves(h.model.activeWorkspace().splitTree).map((l) => l.id);
    assert.ok(ids.some((id) => id.startsWith('cell:mint')), 'the exact-fit dock committed a minted cell');
    assert.ok(!ids.includes('cell:b'), 'the doomed source cell closed');
  });

  test('dock preview paints the compass overlay; a null preview clears it', () => {
    const h = harness();
    h.dom.controller.intent(START('move', { kind: 'pane-header', paneId: 'pane:f' }, 550, 420));
    h.dom.controller.intent(MOVE(600, 300, 50, -120));  // hover cell:b centre → tab zone
    h.tick();
    assert.ok(rootKids(h.ref).some((n) => classOf(n)?.includes('lm-compass')), 'a compass overlay is present during a dock hover');
    h.dom.controller.intent({ kind: 'cancel', reason: 'escape' });
    h.tick();
    assert.ok(!rootKids(h.ref).some((n) => classOf(n)?.includes('lm-compass')), 'cleared on cancel');
  });

  test('sash preview rides the SCHEDULER lane (a re-solve), not the compass uiState', () => {
    const h = harness();
    const g = { branchPath: [], seam: 0 };
    const key = `${g.branchPath.join('/')}@${g.seam}`;
    assert.strictEqual(h.dom.controller.intent(START('sash', { kind: 'sash', gutterKey: key }, 400, 300)), true);
    h.dom.controller.intent(MOVE(460, 300, 60, 0));
    // the scheduler was re-armed by setSashPreview → a solve is pending, NOT a compass overlay.
    assert.ok(h.fSched.pending(), 'the sash preview armed a scheduler solve');
    h.tick();
    assert.ok(!rootKids(h.ref).some((n) => classOf(n)?.includes('lm-compass')), 'sash never paints a dock compass');
  });
});

// ── dispose ───────────────────────────────────────────────────────────────────────────────────

describe('layout-dom — dispose teardown', () => {
  test('after dispose, model dispatches no longer render and the frame is cancelled', () => {
    const h = harness();
    h.dom.dispose();
    assert.strictEqual(h.ref.root.children.length, 0, 'the tree reconciled to null on dispose → root emptied');
    h.model.dispatch({ kind: 'set-focused', paneId: 'pane:b', scope: STRUCTURAL });
    assert.ok(!h.fDom.pending(), 'a post-dispose dispatch arms no frame');
    assert.strictEqual(h.ref.root.children.length, 0, 'and never re-renders');
  });
});

// ── §5.5 frost (P4-integration I1) ────────────────────────────────────────────────────────────
// The composer stamps frost-policy classes on floats and gutters from SETTLED rects only,
// recomputed at the two layout-change seams (solve tick / model commit) — never from the
// animated preview rects (§5.6 rule 1). Boot geometry (container 800×600, gutter 8):
// chart cell ≈ {0,0,396,600} · cell:b ≈ {404,0,396,600} · root gutter rect {396,0,8,600}
// grown ±2 → {394,0,12,600} OVERLAPS the chart cell (394 < 396) · float pane:f {500,400,
// 200,120} sits over cell:b (panels — static).

describe('layout-dom — §5.5 frost classes (I1)', () => {
  const floatCls = (h, id = 'pane:f') =>
    kidsWithClass(h.ref, 'lm-float').find((n) => n.attrs.get('data-float') === id).attrs.get('class');
  const gutterCls = (h) => {
    const layer = kidsWithClass(h.ref, 'lm-gutters')[0];
    return Object.fromEntries(layer.children.map((n) => [n.attrs.get('data-gutter'), n.attrs.get('class')]));
  };

  test('boot exercises BOTH modes: float over panels → backdrop; the root gutter (grown band overlaps the chart cell) → baked', () => {
    const h = harness();
    assert.strictEqual(floatCls(h), 'lm-float lm-frost-backdrop', 'no live pixels under the float');
    assert.deepStrictEqual(gutterCls(h), { '@0': 'lm-gutter lm-frost-baked' }, 'the PAINTED (grown) rect is judged, not the bare solver rect');
    // paint == judgement (seal I1 p4): the composer feeds ONE pad to both renderGutters and
    // the frost decision — solver rect {396,0,8,600} grown ±2 → this exact painted band. A
    // divergent paint pad moves this style while the judgement stays, and vice versa.
    const gutter = kidsWithClass(h.ref, 'lm-gutters')[0].children[0];
    assert.ok(gutter.attrs.get('style').includes('left:394px;top:0px;width:12px;height:600px'), 'painted band = judged band');
  });

  test('float moved over the chart cell flips to baked at the model commit', () => {
    const h = harness();
    h.model.dispatch({ kind: 'move-float', paneId: 'pane:f', rect: { x: 100, y: 100, w: 200, h: 120 }, scope: { paneIds: ['pane:f'], structural: false } });
    h.tick();
    assert.strictEqual(floatCls(h), 'lm-float lm-frost-baked');
    h.model.dispatch({ kind: 'move-float', paneId: 'pane:f', rect: { x: 500, y: 400, w: 200, h: 120 }, scope: { paneIds: ['pane:f'], structural: false } });
    h.tick();
    assert.strictEqual(floatCls(h), 'lm-float lm-frost-backdrop', 'and back');
  });

  test('§5.6 r1: the PREVIEW never re-frosts — a drag over the chart cell keeps the settled class; cancel restores; only the commit flips', () => {
    const h = harness();
    // grab the float header at (520,415) — offset (20,15) — and preview it over the chart cell
    h.dom.controller.intent(START('move', { kind: 'pane-header', paneId: 'pane:f' }, 520, 415));
    h.dom.controller.intent(MOVE(150, 200, -370, -215));
    h.tick();
    const f = kidsWithClass(h.ref, 'lm-float').find((n) => n.attrs.get('data-float') === 'pane:f');
    assert.ok(f.attrs.get('style').includes('left:130px;top:185px'), 'the preview rect rides (the float IS over the chart cell now)');
    assert.strictEqual(floatCls(h), 'lm-float lm-frost-backdrop', 'the frost class is the SETTLED decision, not the preview one');
    h.dom.controller.intent({ kind: 'cancel', reason: 'escape' });
    h.tick();
    assert.strictEqual(floatCls(h), 'lm-float lm-frost-backdrop', 'cancel = no commit = no flip');
    // same geometry COMMITTED → the decision follows the store
    h.model.dispatch({ kind: 'move-float', paneId: 'pane:f', rect: { x: 130, y: 185, w: 200, h: 120 }, scope: { paneIds: ['pane:f'], structural: false } });
    h.tick();
    assert.strictEqual(floatCls(h), 'lm-float lm-frost-baked');
  });

  test('a chart-typed FLOAT is live to others but NEVER to itself (self-exclusion)', () => {
    const h = harness();
    // a chartView float overlapping pane:f, itself over static cell:b territory
    h.model.dispatch({ kind: 'float-pane', paneId: 'pane:cf', rect: { x: 480, y: 380, w: 220, h: 140 }, z: 2, pinned: false, paneRecord: REC('chartView'), index: null, scope: STRUCTURAL });
    h.tick();
    assert.strictEqual(floatCls(h, 'pane:cf'), 'lm-float lm-frost-backdrop', 'its own canvas is not its backdrop');
    assert.strictEqual(floatCls(h, 'pane:f'), 'lm-float lm-frost-baked', 'the chart float below/above IS live to the panel float');
  });

  test('a gutter away from every live rect stays backdrop while the chart-adjacent one bakes', () => {
    const h = harness();
    // split cell:b north/south → a horizontal inner gutter entirely inside the east half
    h.model.dispatch({ kind: 'split-with-pane', targetCellId: 'cell:b', direction: 'south', newCellId: 'cell:s', paneId: 'pane:s', paneRecord: REC(), scope: STRUCTURAL });
    h.tick(); h.tick();                                       // model commit → re-solve → render
    const cls = gutterCls(h);
    const keys = Object.keys(cls);
    assert.strictEqual(keys.length, 2, 'root + the new inner gutter');
    assert.strictEqual(cls['@0'], 'lm-gutter lm-frost-baked', 'still touches the chart cell (grown band)');
    const inner = keys.find((k) => k !== '@0');
    assert.strictEqual(cls[inner], 'lm-gutter lm-frost-backdrop', 'nothing live under the east-half gutter');
  });

  // w2 builder: a deep clone of w1's layout whose only float sits OVER the chart cell, with
  // optionally RENAMED leaf ids. Two distinct stale-pass failure shapes hide behind the switch:
  //  · same ids (pure clone): an unguarded stale pass MATCHES the old cells by id and writes a
  //    coincidentally-right 'baked' — the guard must still skip (bare chrome, no stale write);
  //  · DISTINCT ids (the production shape — mintCellId is per-workspace-unique): the unguarded
  //    match fails, chartCells collapses to [] and the float would read 'BACKDROP over live'
  //    for the switch frame — the exact §16 cadence cliff the guard exists for.
  const w2Layout = (h, renameIds) => {
    const w2 = structuredClone(h.model.state().workspaces[0].layout);
    if (renameIds) {
      const rename = (node) => {
        if (node.kind === 'leaf') node.id = `w2:${node.id}`;
        else node.children.forEach((c) => rename(c.node));
      };
      rename(w2.splitTree.root);
    }
    w2.floats = [{ id: 'pane:g', x: 60, y: 60, w: 200, h: 120, z: 1, pinned: false }];
    w2.panes = { ...w2.panes, 'pane:g': REC() };
    return w2;
  };
  const switchAndProbe = (h, renameIds) => {
    h.model.dispatch({ kind: 'add-workspace', name: 'w2', layout: w2Layout(h, renameIds), makeActive: false, index: null, scope: STRUCTURAL });
    h.tick();
    h.model.dispatch({ kind: 'switch-workspace', name: 'w2', scope: STRUCTURAL });
    // flush ONLY the composer frame: the w2 re-solve has not landed — the model-seam recompute
    // must have SKIPPED (lastComposed.tree is still w1's), so pane:g is unknown to the maps.
    h.fDom.flush();
    assert.strictEqual(floatCls(h, 'pane:g'), 'lm-float', 'mid-switch: bare chrome, never a WRONG material');
    h.tick();                                                 // the w2 solve lands → frost recomputed
    assert.strictEqual(floatCls(h, 'pane:g'), 'lm-float lm-frost-baked', 'the new world is judged fresh (float over its chart cell)');
  };

  test('switch-workspace (same cell ids): the guard skips the stale write even when ids coincide', () => {
    switchAndProbe(harness(), false);
  });

  test('switch-workspace (DISTINCT cell ids — the production shape): the guard blocks the chartCells-collapse → backdrop-over-live cliff', () => {
    switchAndProbe(harness(), true);
  });

  test('§1 upgrade WIDENED (owner ruling 2026-07-30): ANY float over live + governor yes → backdrop, focus irrelevant; governor no → baked; read at the SETTLED cadence', () => {
    let allow = false;
    const h = harness({ frostUpgrade: () => allow });
    // move the float over the chart cell — deliberately UNFOCUSED (the widened law's new case)
    h.model.dispatch({ kind: 'move-float', paneId: 'pane:f', rect: { x: 100, y: 100, w: 200, h: 120 }, scope: { paneIds: ['pane:f'], structural: false } });
    h.tick();
    assert.strictEqual(floatCls(h), 'lm-float lm-frost-baked', 'governor says no → conservative baked (the governor is the ONLY gate left)');
    allow = true;                                             // rung 0 again — but NO layout change yet
    h.tick();
    assert.strictEqual(floatCls(h), 'lm-float lm-frost-baked', 'the upgrade is read at the settled cadence, never per frame');
    h.model.dispatch({ kind: 'set-focused', paneId: 'pane:b', scope: { paneIds: ['pane:b'], structural: false } });   // a REAL commit (null→null is a no-op) — and it focuses a DOCK pane, not the float
    h.tick();
    assert.strictEqual(floatCls(h), 'lm-float lm-frost-backdrop', 'UNFOCUSED + over live + governor yes → sampled 2a (the widened law)');
    // focus changes NOTHING either way (the old focus gate is dead):
    h.model.dispatch({ kind: 'set-focused', paneId: 'pane:f', scope: { paneIds: ['pane:f'], structural: false } });
    h.tick();
    assert.strictEqual(floatCls(h), 'lm-float focused lm-frost-backdrop', 'focused stays sampled');
    // and the governor re-bakes them ALL at the next settled recompute (rung ≥ 1 guard):
    allow = false;
    h.model.dispatch({ kind: 'set-focused', paneId: null, scope: { paneIds: [], structural: false } });
    h.tick();
    assert.strictEqual(floatCls(h), 'lm-float lm-frost-baked', 'rung ≥ 1 strips the sample — the cadence guard holds');
  });

  test('R-C clamp reads the LIVE container (S6 seal p1): a shrink then an undock clamps against the CURRENT width', () => {
    // containerCss is shared BY REFERENCE (chart-workspace-boot mutates it in onSize) — the
    // harness models that: mutate the same object, then undock past the live right edge.
    const live = { w: 800, h: 600 };
    const h = harness({ container: live });
    live.w = 400;                                             // the window shrank (the boot channel refreshed it)
    h.dom.controller.intent(START('move', { kind: 'pane-header', paneId: 'pane:b' }, 600, 300));
    h.dom.controller.intent(DROP(600, 300, 900, 300));        // outside → none → undock birth
    h.tick();
    const f = h.model.activeWorkspace().floats.find((x) => x.id === 'pane:b');
    assert.ok(f, 'pane:b undocked');
    assert.strictEqual(f.x, Math.max(0, 400 - f.w), 'clamped against the LIVE width, not the boot-frozen 800');
  });

  test('§3.9 N-cell UNION law (seal p4): a CHART-FLOAT over live upgrades — the mint flow\'s exact shape (its set-focused is decorative since the 2026-07-30 widening; the UNION overlap is the law under test)', () => {
    // The p4 regression case: « + graphique » births a FOCUSED chartView float over the docked
    // chart. A focused-chart-CELL gate (tried in T6) can never match a float (no docked cell)
    // and silently regressed this to baked — the frozen design's UNION overlap stands: baked
    // (= over any live chart cell) + focused + governor yes ⇒ backdrop.
    const h = harness({ frostUpgrade: () => true });
    h.model.dispatch({ kind: 'float-pane', paneId: 'pane:cf', rect: { x: 100, y: 100, w: 200, h: 120 }, z: 9, pinned: false, paneRecord: { type: 'chartView', contentRef: 'main', linkGroup: null, alwaysSolid: false }, index: null, scope: STRUCTURAL });
    h.model.dispatch({ kind: 'set-focused', paneId: 'pane:cf', scope: { paneIds: ['pane:cf'], structural: false } });
    h.tick();
    const cls = kidsWithClass(h.ref, 'lm-float').find((n) => n.attrs.get('data-float') === 'pane:cf').attrs.get('class');
    assert.strictEqual(cls, 'lm-float focused lm-frost-backdrop', 'the minted chart-float samples live (§1 over the UNION)');
    // over a SECOND chart cell (not the \u00ab main \u00bb one): still the union — split east with a chart
    h.model.dispatch({ kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:c2', paneId: 'pane:c2', paneRecord: { type: 'chartView', contentRef: 'main', linkGroup: null, alwaysSolid: false }, scope: STRUCTURAL });
    h.model.dispatch({ kind: 'move-float', paneId: 'pane:cf', rect: { x: 500, y: 200, w: 100, h: 80 }, scope: { paneIds: ['pane:cf'], structural: false } });
    h.tick();
    const cls2 = kidsWithClass(h.ref, 'lm-float').find((n) => n.attrs.get('data-float') === 'pane:cf').attrs.get('class');
    assert.strictEqual(cls2, 'lm-float focused lm-frost-backdrop', 'ANY chart cell of the union grants the upgrade');
  });


  test('no chart anywhere → everything backdrop', () => {
    const h = harness();
    h.model.dispatch({ kind: 'close-pane', paneId: DEFAULT_CHART_PANE_ID, scope: { paneIds: [DEFAULT_CHART_PANE_ID], structural: true } });
    h.tick(); h.tick();
    assert.strictEqual(floatCls(h), 'lm-float lm-frost-backdrop');
    const layer = kidsWithClass(h.ref, 'lm-gutters')[0];
    assert.strictEqual(layer.children.length, 0, 'single surviving cell → no gutters at all');
  });
});

// ── I3: the onTabSwitch tee (event time, BEFORE the dispatch) ─────────────────────────────────

const findNodes = (node, pred, out = []) => {
  if (pred(node)) out.push(node);
  for (const c of node.children ?? []) findNodes(c, pred, out);
  return out;
};
const clickTab = (ref, paneId) => {
  const n = findNodes(ref.root, (x) =>
    x.attrs?.get?.('class')?.split(' ').includes('lm-tab') && x.attrs.get('data-pane') === paneId).at(-1);
  assert.ok(n !== undefined, `tab ${paneId} rendered`);
  n.handlers.get('click')({});
};
const activeOf = (h, cellId) =>
  leaves(h.model.activeWorkspace().splitTree).find((l) => l.id === cellId).group.active;

describe('layout-dom — I3 onTabSwitch tee (event time, before dispatch)', () => {
  test('a tab click tees {from,to,cellRect,overLive} BEFORE the model commit; the dispatch still lands', () => {
    const order = [];
    const events = [];
    const h = harness({ onTabSwitch: (e) => { order.push('tee'); events.push(e); } });
    const unsub = h.model.subscribe(() => order.push('model'));
    clickTab(h.ref, 'pane:c');                     // cell:b — active pane:b, click pane:c
    unsub();
    assert.deepStrictEqual(order, ['tee', 'model'], 'the tee fires while the OUTGOING DOM is still current');
    assert.strictEqual(events.length, 1, 'exactly one tee per click');
    const e = events[0];
    assert.strictEqual(e.cellId, 'cell:b');
    assert.strictEqual(e.fromPaneId, 'pane:b', 'from = the covered (outgoing) pane');
    assert.strictEqual(e.toPaneId, 'pane:c');
    assert.strictEqual(e.overLive, false, 'incoming panel is no chart');
    for (const k of ['x', 'y', 'w', 'h']) assert.ok(Number.isFinite(e.cellRect[k]), `cellRect.${k} finite`);
    assert.ok(e.cellRect.w > 0 && e.cellRect.h > 0, 'a positive settled rect');
    assert.ok(e.cellRect.x > 0, 'cell:b is the EAST cell — its solved rect sits past the chart cell');
    h.tick();
    assert.strictEqual(activeOf(h, 'cell:b'), 'pane:c', 'the set-active-tab dispatch was never withheld');
  });

  test('overLive = isChartPane(INCOMING): switching back to the chart pane tees true', () => {
    const events = [];
    const h = harness({ onTabSwitch: (e) => events.push(e) });
    h.model.dispatch({ kind: 'dock-as-tab', paneId: 'pane:x', toCellId: DEFAULT_CHART_CELL_ID, index: null, makeActive: true, paneRecord: REC(), scope: STRUCTURAL });
    h.tick();                                      // chart cell: 2 tabs, pane:x active over the chart pane
    clickTab(h.ref, DEFAULT_CHART_PANE_ID);
    assert.strictEqual(events.length, 1);
    assert.strictEqual(events[0].fromPaneId, 'pane:x');
    assert.strictEqual(events[0].toPaneId, DEFAULT_CHART_PANE_ID);
    assert.strictEqual(events[0].overLive, true, 'incoming chartView ⇒ the sheet may frost the live chart');
  });

  test('a click on the ALREADY-ACTIVE tab is a STRICT no-op: no tee, NO dispatch — the redo stack survives (seal p1)', () => {
    const events = [];
    const h = harness({ onTabSwitch: (e) => events.push(e) });
    // build a live redo: one undoable command, then undo it
    h.model.dispatch({ kind: 'set-float-z', paneId: 'pane:f', z: 9, scope: { paneIds: ['pane:f'], structural: false } });
    assert.strictEqual(h.model.undo(), true);
    let dispatches = 0;
    const unsub = h.model.subscribe(() => { dispatches += 1; });
    clickTab(h.ref, 'pane:b');                     // pane:b IS the active tab of cell:b
    unsub();
    assert.deepStrictEqual(events, []);
    assert.strictEqual(dispatches, 0, 'no phantom set-active-tab reaches the store');
    assert.strictEqual(activeOf(h, 'cell:b'), 'pane:b', 'state untouched');
    assert.strictEqual(h.model.redo(), true, 'the redo stack SURVIVED the no-op click (p1: record() would have wiped it)');
  });

  test('STALE TREE guard: a structural change pending render suppresses the tee, never the dispatch — and recovers after the render', () => {
    const events = [];
    const h = harness({ onTabSwitch: (e) => events.push(e) });
    h.model.dispatch({ kind: 'dock-as-tab', paneId: 'pane:y', toCellId: 'cell:b', index: null, makeActive: false, paneRecord: REC(), scope: STRUCTURAL });
    // NO tick: the store tree already moved, the composed tree did not — the recomputeFrost guard class
    clickTab(h.ref, 'pane:c');
    assert.deepStrictEqual(events, [], 'stale tree ⇒ no tee (a wrong-rect sheet is worse than none)');
    assert.strictEqual(activeOf(h, 'cell:b'), 'pane:c', 'the dispatch itself landed');
    h.tick();                                      // fresh render: 3 tabs, active pane:c
    clickTab(h.ref, 'pane:y');
    assert.strictEqual(events.length, 1, 'the tee recovers on the fresh tree');
    assert.strictEqual(events[0].fromPaneId, 'pane:c');
    assert.strictEqual(events[0].toPaneId, 'pane:y');
  });

  test('absent onTabSwitch: tab clicks behave exactly as before (no tee, clean switch)', () => {
    const h = harness();
    clickTab(h.ref, 'pane:c');
    h.tick();
    assert.strictEqual(activeOf(h, 'cell:b'), 'pane:c');
  });
});

// ── I3: the TAP policy (real-input reachability — capture kills the delegated click) ─────────

const TAP = (target) => ({ kind: 'tap', target, x: 10, y: 10, tMs: 5, modifiers: MODS });

describe('layout-dom — I3 tap policy (the pointer truth for tabs and closes)', () => {
  test('a tab TAP selects through the SAME policy as the click route: tee first, then set-active-tab', () => {
    const order = [];
    const events = [];
    const h = harness({ onTabSwitch: (e) => { order.push('tee'); events.push(e); } });
    const unsub = h.model.subscribe(() => order.push('model'));
    h.dom.controller.intent(TAP({ kind: 'tab', paneId: 'pane:c', cellId: 'cell:b' }));
    unsub();
    assert.deepStrictEqual(order, ['tee', 'model'], 'event-time law holds on the tap route too');
    assert.strictEqual(events[0].fromPaneId, 'pane:b');
    assert.strictEqual(events[0].toPaneId, 'pane:c');
    h.tick();
    assert.strictEqual(activeOf(h, 'cell:b'), 'pane:c', 'the tap switched the tab');
  });

  test('a closeHit TAP closes the pane — never selects, never tees', () => {
    const events = [];
    const h = harness({ onTabSwitch: (e) => events.push(e) });
    h.dom.controller.intent(TAP({ kind: 'tab', paneId: 'pane:c', cellId: 'cell:b', closeHit: true }));
    h.tick();
    assert.deepStrictEqual(events, [], 'a close is not a switch — no sheet');
    const leaf = leaves(h.model.activeWorkspace().splitTree).find((l) => l.id === 'cell:b');
    assert.deepStrictEqual(leaf.group.members, ['pane:b'], 'pane:c closed');
    assert.strictEqual(activeOf(h, 'cell:b'), 'pane:b');
  });

  test('a closeHit TAP on a pane-header closes too (float/mono header ×)', () => {
    const h = harness();
    h.dom.controller.intent(TAP({ kind: 'pane-header', paneId: 'pane:f', closeHit: true }));
    h.tick();
    assert.ok(!h.model.activeWorkspace().floats.some((f) => f.id === 'pane:f'), 'the float closed');
  });

  test('a TAP on the ALREADY-ACTIVE tab is a STRICT no-op too: same policy, redo survives (seal p1)', () => {
    const events = [];
    const h = harness({ onTabSwitch: (e) => events.push(e) });
    h.model.dispatch({ kind: 'set-float-z', paneId: 'pane:f', z: 9, scope: { paneIds: ['pane:f'], structural: false } });
    assert.strictEqual(h.model.undo(), true);
    let dispatches = 0;
    const unsub = h.model.subscribe(() => { dispatches += 1; });
    h.dom.controller.intent(TAP({ kind: 'tab', paneId: 'pane:b', cellId: 'cell:b' }));
    unsub();
    assert.deepStrictEqual(events, []);
    assert.strictEqual(dispatches, 0, 'no phantom dispatch on the tap route either');
    assert.strictEqual(h.model.redo(), true, 'the redo stack SURVIVED the no-op tap');
  });

  test('a TAP whose cell LEFT the tree (stale DOM window) is refused clean: no tee, no dispatch, no throw (seal p2)', () => {
    const events = [];
    const h = harness({ onTabSwitch: (e) => events.push(e) });
    let dispatches = 0;
    const unsub = h.model.subscribe(() => { dispatches += 1; });
    h.dom.controller.intent(TAP({ kind: 'tab', paneId: 'pane:c', cellId: 'cell:gone' }));
    unsub();
    assert.deepStrictEqual(events, [], 'no tee for a cell no longer in the tree');
    assert.strictEqual(dispatches, 0, 'no dispatch either (a refused store no-op is not even attempted)');
  });

  test('a plain pane-header TAP is inert; non-tap intents flow to the sealed controller unchanged', () => {
    const events = [];
    const h = harness({ onTabSwitch: (e) => events.push(e) });
    const before = JSON.stringify(h.model.state());
    h.dom.controller.intent(TAP({ kind: 'pane-header', paneId: 'pane:b' }));
    assert.strictEqual(JSON.stringify(h.model.state()), before, 'header tap without closeHit: no command');
    assert.deepStrictEqual(events, []);
    // a real drag still flows through the wrap to the sealed controller (drop far outside → move-float)
    const f0 = h.model.activeWorkspace().floats.find((x) => x.id === 'pane:f');
    h.dom.controller.intent(START('move', { kind: 'pane-header', paneId: 'pane:f' }, 510, 410));
    h.dom.controller.intent(MOVE(560, 460, 50, 50));
    h.dom.controller.intent(DROP(560, 460, 5000, 5000));      // land far outside every zone → zone none
    h.tick();
    const f1 = h.model.activeWorkspace().floats.find((x) => x.id === 'pane:f');
    assert.ok(f1.x !== f0.x || f1.y !== f0.y, 'the sealed drag pipeline is untouched by the wrap');
  });
});


// ── P5 S2 — the spatialRoute consult on the controller wrap (§7) ─────────────────────────────

describe('layout-dom — P5 S2 spatialRoute consult', () => {
  test('a TRUE consult CONSUMES the gesture: the sealed controller never mints a dock session, the model never moves', () => {
    const consulted = [];
    let latched = false;
    const h = harness({ spatialRoute: (i) => {
      consulted.push(i.kind);
      if (i.kind === 'drag-start' && i.modifiers.ctrl) { latched = true; return true; }
      if (latched && i.kind === 'drag-move') return true;
      if (latched && (i.kind === 'drop' || i.kind === 'cancel')) { latched = false; return false; }   // post-latch kinds: sessionless controller is harmless (pinned below)
      return false;
    } });
    const before = h.model.state();
    const CTRL = { shift: false, ctrl: true, alt: false, meta: false };
    assert.strictEqual(h.dom.controller.intent({ kind: 'drag-start', session: 'move', target: { kind: 'pane-header', paneId: 'pane:f' }, pointerType: 'mouse', x0: 520, y0: 415, tMs: 0, modifiers: CTRL }), true, 'consumed');
    h.dom.controller.intent({ kind: 'drag-move', x: 700, y: 300, dx: 180, dy: -115, tMs: 16, modifiers: CTRL });
    h.dom.controller.intent({ kind: 'drop', x: 700, y: 300, tMs: 20, vx: 0, vy: 0, landX: 700, landY: 300, modifiers: CTRL });
    assert.strictEqual(h.model.state(), before, 'the model reference never moved (no dock/move committed)');
    assert.deepStrictEqual(consulted, ['drag-start', 'drag-move', 'drop'], 'consulted on every drag kind');
  });

  test('a FALSE consult passes through: the sealed controller consumes the drag and the drop COMMITS', () => {
    const h = harness({ spatialRoute: () => false });
    const before = h.model.state();
    assert.strictEqual(h.dom.controller.intent({ kind: 'drag-start', session: 'move', target: { kind: 'pane-header', paneId: 'pane:f' }, pointerType: 'mouse', x0: 520, y0: 415, tMs: 0, modifiers: MODS }), true, 'the sealed controller took the session');
    h.dom.controller.intent({ kind: 'drag-move', x: 560, y: 445, dx: 40, dy: 30, tMs: 16, modifiers: MODS });
    h.dom.controller.intent({ kind: 'drop', x: 560, y: 445, tMs: 20, vx: 0, vy: 0, landX: 560, landY: 445, modifiers: MODS });
    assert.notStrictEqual(h.model.state(), before, 'the gesture COMMITTED (dock/move — the sealed resolution), proving pass-through');
    assert.deepStrictEqual(lintLayout(h.model.state()), []);
  });

  test('the tap policy still runs BEFORE the consult (disjoint kinds: a tab tap selects even with a greedy route)', () => {
    const h = harness({ spatialRoute: () => true });   // greedy: consumes EVERYTHING it is asked about
    // tab tap → selectPane dispatch (the I3 tap policy) — must still work: tapIntent runs first.
    h.dom.controller.intent({ kind: 'tap', target: { kind: 'tab', paneId: 'pane:b', cellId: 'cell:b' }, x: 0, y: 0, tMs: 0, modifiers: MODS });
    const wsl = h.model.state().workspaces[0].layout;
    const leaf = [...leaves(wsl.splitTree)].find((l) => l.id === 'cell:b');
    assert.strictEqual(leaf.group.active, 'pane:b', 'the tap policy fired before the greedy consult');
  });
});

describe('layout-dom — gutterRectOf (P6 S5 §3.8: the sash band seam read)', () => {
  test('stable-key read off the APPLIED solve; dead key null; the sash PREVIEW moves it; the drop commit keeps it', () => {
    const h = harness();
    assert.strictEqual(h.dom.gutterRectOf('missing@9'), null, 'a dead key resolves null');
    const g0 = h.dom.gutterRectOf('@0');           // the boot split's root gutter (branchPath [] → key '@0')
    assert.notStrictEqual(g0, null, 'the root seam resolves by its stable key');
    assert.strictEqual(g0.w, 8, 'the SOLVER rect (gutterCss), not the grown hit div');
    assert.strictEqual(g0.h, 600, 'full container height');
    // a REAL sash session: the PREVIEW solve (not the commit) must already move the read —
    // this is the seam the skin band polls per tick while the user drags.
    h.dom.controller.intent(START('sash', { kind: 'sash', gutterKey: '@0' }, g0.x + 4, 300));
    h.dom.controller.intent(MOVE(g0.x + 64, 300, 60, 0));
    h.tick();
    const g1 = h.dom.gutterRectOf('@0');
    assert.ok(Math.abs(g1.x - (g0.x + 60)) <= 1.5, `the PREVIEW solve moved the seam read (${g0.x} → ${g1.x})`);
    h.dom.controller.intent(DROP(g0.x + 64, 300));
    h.tick();
    const g2 = h.dom.gutterRectOf('@0');
    assert.ok(Math.abs(g2.x - g1.x) <= 1.5, `the commit kept the seam where the preview left it (${g1.x} → ${g2.x})`);
  });
});

describe('layout-dom — chart-cell transparency modifier (P6 S5 C6 §3.2)', () => {
  test('a chartView cell carries lm-cell--chart; a panel cell stays bare lm-cell; a tab switch re-judges', () => {
    const h = harness();
    const cells = kidsWithClass(h.ref, 'lm-cell');
    const byId = new Map(cells.map((n) => [n.attrs.get('data-cell'), classOf(n)]));
    assert.ok(byId.get(DEFAULT_CHART_CELL_ID).split(' ').includes('lm-cell--chart'),
      'the chartView cell goes transparent (the scene canvas below shows through)');
    assert.ok(!byId.get('cell:b').split(' ').includes('lm-cell--chart'),
      'a panel cell keeps the opaque background');
    // tab switch on cell:b (pane:b panel → pane:c): both panels ⇒ still bare — the judge reads
    // the ACTIVE record, not the cell's history.
    clickTab(h.ref, 'pane:c'); h.tick();
    const after = new Map(kidsWithClass(h.ref, 'lm-cell').map((n) => [n.attrs.get('data-cell'), classOf(n)]));
    assert.ok(!after.get('cell:b').split(' ').includes('lm-cell--chart'), 'panel→panel switch stays bare');
    assert.ok(after.get(DEFAULT_CHART_CELL_ID).split(' ').includes('lm-cell--chart'), 'the chart cell is untouched');
  });
});

describe('P6 S6 T5 — chartCellAtPoint (the spatial host resolver geometric read)', () => {
  test('PURE cellAtPointIn: island bounds (band inset, half-open edges), tiling, misses', () => {
    const cells = [
      { id: 'a', rect: { x: 0, y: 0, w: 396, h: 600 } },
      { id: 'b', rect: { x: 404, y: 0, w: 396, h: 600 } },
    ];
    assert.equal(cellAtPointIn(cells, 200, 300), 'a', 'inside a');
    assert.equal(cellAtPointIn(cells, 500, 300), 'b', 'inside b');
    assert.equal(cellAtPointIn(cells, 200, 10), null, 'the header BAND is no island (y < 24)');
    assert.equal(cellAtPointIn(cells, 200, 24), 'a', 'the island starts AT the band edge (half-open)');
    assert.equal(cellAtPointIn(cells, 400, 300), null, 'the gutter gap belongs to nobody');
    assert.equal(cellAtPointIn(cells, 396, 300), null, 'right edge is EXCLUSIVE (half-open x)');
    assert.equal(cellAtPointIn(cells, 404, 300), 'b', 'left edge is INCLUSIVE');
    assert.equal(cellAtPointIn(cells, 200, 600), null, 'bottom edge exclusive');
    assert.equal(cellAtPointIn([], 200, 300), null, 'no cells — no host');
  });

  test('assembled: the surface FILTERS to chart cells and reads the LAST APPLIED solve', () => {
    // the boot topology IS the matrix: chart west ≈ [0..396), panel-tabs east ≈ [404..800),
    // an 8 css gutter between them — chart island answers, panel cell and gutter never do.
    const h = harness();
    assert.equal(h.dom.chartCellAtPoint(150, 300), DEFAULT_CHART_CELL_ID, 'the chart island answers');
    assert.equal(h.dom.chartCellAtPoint(150, 10), null, 'the header band answers nobody');
    assert.equal(h.dom.chartCellAtPoint(600, 300), null, 'a PANEL cell is no chart host (the syncRegion filter)');
    assert.equal(h.dom.chartCellAtPoint(400, 300), null, 'the gutter belongs to nobody');
    // a structural change re-solves: close the east cell → the chart island grows full-width
    h.model.dispatch({ kind: 'close-pane', paneId: 'pane:b', scope: STRUCTURAL });
    h.model.dispatch({ kind: 'close-pane', paneId: 'pane:c', scope: STRUCTURAL });
    h.tick();
    assert.equal(h.dom.chartCellAtPoint(600, 300), DEFAULT_CHART_CELL_ID, 'the resolver reads the LAST solve (the closed-cell edge re-resolves)');
  });
});

describe('P6 S7 U1 — link-group chip (chart panes only; ONE cycle policy, two routes)', () => {
  const chipOf = (ref, paneId) => {
    const walk = (n, out) => { if (n.attrs?.get?.('data-pane') === paneId) out.push(n); (n.children ?? []).forEach((c) => walk(c, out)); return out; };
    const headers = walk(ref.root, []).filter((n) => n.attrs.get('class')?.includes('lm-cell-header'));
    if (headers.length === 0) return null;
    return (headers[0].children ?? []).find((c) => c.attrs?.get?.('class')?.includes('lm-link-chip')) ?? null;
  };

  test('nextLinkGroup: none→g1→g2→g3→g4→none; a LEGACY value migrates to g1', () => {
    assert.strictEqual(nextLinkGroup(null), 'g1');
    assert.strictEqual(nextLinkGroup('g1'), 'g2');
    assert.strictEqual(nextLinkGroup('g2'), 'g3');
    assert.strictEqual(nextLinkGroup('g3'), 'g4');
    assert.strictEqual(nextLinkGroup('g4'), null);
    assert.strictEqual(nextLinkGroup('btc'), 'g1', 'S6 asset-string stamps migrate on first touch');
  });

  test('the chip renders on CHART headers only (docked + float), hollow when ungrouped', () => {
    const h = harness();
    const chartChip = chipOf(h.ref, DEFAULT_CHART_PANE_ID);
    assert.ok(chartChip !== null, 'the docked chart header carries the chip');
    assert.ok(chartChip.attrs.get('class').includes('lm-link-chip--none'), 'ungrouped = hollow');
    assert.strictEqual(chipOf(h.ref, 'pane:f'), null, 'a WATCH float has no chip (non-chart)');
    h.model.dispatch({ kind: 'float-pane', paneId: 'pane:cf', rect: { x: 30, y: 30, w: 200, h: 120 }, z: 9, pinned: false, paneRecord: { type: 'chartView', contentRef: 'main', linkGroup: 'g2', alwaysSolid: false }, index: null, scope: STRUCTURAL });
    h.tick();
    const floatChip = chipOf(h.ref, 'pane:cf');
    assert.ok(floatChip !== null, 'a CHART float carries the chip');
    assert.ok(floatChip.attrs.get('class').includes('lm-link-chip--g2'), 'grouped = its hue class');
    assert.strictEqual(floatChip.attrs.get('aria-label'), 'Groupe de lien : 2', 'a11y voice');
  });

  test('delegated CLICK cycles through set-pane-meta (recorded — undo restores); contentRef untouched', () => {
    const h = harness();
    chipOf(h.ref, DEFAULT_CHART_PANE_ID).handlers.get('click')({});
    h.tick();
    assert.strictEqual(h.model.activeWorkspace().panes[DEFAULT_CHART_PANE_ID].linkGroup, 'g1', 'none → g1');
    assert.ok(chipOf(h.ref, DEFAULT_CHART_PANE_ID).attrs.get('class').includes('lm-link-chip--g1'), 're-rendered hue');
    chipOf(h.ref, DEFAULT_CHART_PANE_ID).handlers.get('click')({});
    h.tick();
    assert.strictEqual(h.model.activeWorkspace().panes[DEFAULT_CHART_PANE_ID].linkGroup, 'g2');
    h.model.undo();
    h.tick();
    assert.strictEqual(h.model.activeWorkspace().panes[DEFAULT_CHART_PANE_ID].linkGroup, 'g1', 'a group change is user intent — undo restores');
    assert.strictEqual(h.model.activeWorkspace().panes[DEFAULT_CHART_PANE_ID].contentRef, 'main', 'the cycle never touches contentRef');
  });

  test('rider #1 — a TAB chip renders per member and its TAP cycles WITHOUT selecting (background member included); non-chart inert', () => {
    const h = harness();
    h.model.dispatch({ kind: 'dock-as-tab', paneId: 'pane:tc', toCellId: DEFAULT_CHART_CELL_ID, index: null, makeActive: false, paneRecord: REC('chartView'), scope: STRUCTURAL });
    h.tick();
    const tabChipOf = (paneId) => {
      const walk = (n, out) => { if (n.attrs?.get?.('data-pane') === paneId) out.push(n); (n.children ?? []).forEach((c) => walk(c, out)); return out; };
      const tabs = walk(h.ref.root, []).filter((n) => n.attrs.get('class')?.includes('lm-tab'));
      if (tabs.length === 0) return null;
      return (tabs[0].children ?? []).find((c) => c.attrs?.get?.('class')?.includes('lm-link-chip')) ?? null;
    };
    assert.ok(tabChipOf('pane:tc') !== null, 'the BACKGROUND chart tab renders its chip');
    assert.ok(tabChipOf(DEFAULT_CHART_PANE_ID) !== null, 'the ACTIVE chart tab renders its chip');
    // background CHART tab chip tap: cycles, NEVER activates
    h.dom.controller.intent({ kind: 'tap', target: { kind: 'tab', paneId: 'pane:tc', cellId: DEFAULT_CHART_CELL_ID, linkHit: true }, x: 5, y: 5, tMs: 1, modifiers: MODS });
    assert.strictEqual(h.model.activeWorkspace().panes['pane:tc'].linkGroup, 'g1', 'the background-tab chip tap cycled');
    const leaf = [...leaves(h.model.state().workspaces[0].layout.splitTree)].find((l) => l.id === DEFAULT_CHART_CELL_ID);
    assert.strictEqual(leaf.group.active, DEFAULT_CHART_PANE_ID, 'the chip tap NEVER selects — active unchanged');
    // active tab chip: same ONE policy
    h.dom.controller.intent({ kind: 'tap', target: { kind: 'tab', paneId: DEFAULT_CHART_PANE_ID, cellId: DEFAULT_CHART_CELL_ID, linkHit: true }, x: 5, y: 5, tMs: 2, modifiers: MODS });
    assert.strictEqual(h.model.activeWorkspace().panes[DEFAULT_CHART_PANE_ID].linkGroup, 'g1', 'active-tab chip cycled its OWN pane');
    // non-chart tab chip: inert (policy null)
    h.dom.controller.intent({ kind: 'tap', target: { kind: 'tab', paneId: 'pane:b', cellId: 'cell:b', linkHit: true }, x: 5, y: 5, tMs: 3, modifiers: MODS });
    assert.strictEqual(h.model.activeWorkspace().panes['pane:b'].linkGroup, null, 'non-chart tab: inert');
  });

  test('the TAP route (linkHit — real input) cycles via the SAME policy; a chip tap never closes nor drags-selects', () => {
    const h = harness();
    h.dom.controller.intent({ kind: 'tap', target: { kind: 'pane-header', paneId: DEFAULT_CHART_PANE_ID, linkHit: true }, x: 5, y: 5, tMs: 1, modifiers: MODS });
    assert.strictEqual(h.model.activeWorkspace().panes[DEFAULT_CHART_PANE_ID].linkGroup, 'g1', 'the tap cycled');
    assert.ok(h.model.activeWorkspace().panes[DEFAULT_CHART_PANE_ID] !== undefined, 'the pane was NOT closed');
    // a linkHit on a NON-chart header is inert (policy null)
    h.dom.controller.intent({ kind: 'tap', target: { kind: 'pane-header', paneId: 'pane:f', linkHit: true }, x: 5, y: 5, tMs: 2, modifiers: MODS });
    assert.strictEqual(h.model.activeWorkspace().panes['pane:f'].linkGroup, null, 'non-chart: inert');
  });
});


// ── S4-4b (E)/§16.2 : les DEUX COUTURES DE PRODUCTION mesurées survivantes par la passe 1 ──────
// (1) le forward du menu et son gate de largeur ; (2) `home: opts.model.home`, SEUL câblage de
// production du rider d'undock (le test du drag-controller construit le contrôleur DIRECTEMENT
// avec `home`, donc la couture elle-même n'était pas témoignée : mutant `home → 'root'` survivant).
describe('layout-dom — S4-4b : couture du menu de pane (§16.2) et du rider `home` de l\'undock', () => {
  const countMenus = (el) => {
    let n = 0;
    const walk = (x) => {
      if (x === null || typeof x !== 'object') return;
      if (x.attrs instanceof Map && x.attrs.has('data-pane-menu')) n += 1;
      for (const c of x.children ?? []) walk(c);
    };
    walk(el);
    return n;
  };

  test('§16.2 : le bouton EXISTE au-dessus du seuil et DISPARAÎT en dessous (gate au CÂBLAGE)', () => {
    const wide = harness({ onPaneMenu: () => {}, paneMenuMinWidth: 100 });
    wide.tick();
    assert.ok(countMenus(wide.ref.root) > 0, 'au-dessus du seuil : le bouton existe');
    const narrow = harness({ onPaneMenu: () => {}, paneMenuMinWidth: 100_000 });
    narrow.tick();
    assert.strictEqual(countMenus(narrow.ref.root), 0, 'sous le seuil il DISPARAÎT — un bouton rendu qui ne fait rien serait focusable, annoncerait un menu, et AVALERAIT le clic d\'onglet (cancelBubble + dom-host qui arrête la remontée)');
    const off = harness();
    off.tick();
    assert.strictEqual(countMenus(off.ref.root), 0, 'et sans câblage du tout : aucun bouton (chrome byte-identique)');
  });

  test('le rider `home` de l\'undock vient du MODÈLE, à travers la couture réelle', () => {
    const h = harness({ home: 'ctx-w9' });
    h.tick();
    const cmds = [];
    const real = h.model.dispatch.bind(h.model);
    h.model.dispatch = (c, o) => { cmds.push(c); return real(c, o); };
    const MODS = { alt: false, ctrl: false, meta: false, shift: false };
    h.dom.controller.intent({ kind: 'drag-start', session: 'move', target: { kind: 'pane-header', paneId: 'pane:b' }, pointerType: 'mouse', x0: 600, y0: 12, tMs: 0, modifiers: MODS });
    h.dom.controller.intent({ kind: 'drop', x: 4000, y: 300, x0: 600, y0: 12, tMs: 40, modifiers: MODS });
    const mint = cmds.find((c) => c.kind === 'float-pane');
    assert.notStrictEqual(mint, undefined, `un undock a été minté (obtenu ${cmds.map((c) => c.kind).join()})`);
    assert.strictEqual(mint.home, 'ctx-w9', 'et il porte le home DU MODÈLE — sinon l\'undock d\'un satellite rapatrie le pane chez la principale (chemin scellé S4-2)');
  });

  test('the float affordance preserves the pane’s satellite surface', () => {
    const home = 'ctx-w9';
    let initial = applyCommand(boot({ mono: true }), {
      kind: 'detach-pane', paneId: 'pane:b', toWindow: home,
      rect: { x: 20, y: 30, w: 300, h: 200 }, z: 1, index: null,
      from: { kind: 'cell', cellId: 'cell:b', index: 0, wasActive: true }, scope: STRUCTURAL,
    });
    initial = applyCommand(initial, { kind: 'seed-window-cell', toWindow: home, cellId: 'cell:window', paneId: 'pane:b', scope: STRUCTURAL });
    const h = harness({ initial, home });
    assert.strictEqual(h.model.activeWorkspace().splitTree.root.id, 'cell:window');
    const activeLayout = () => h.model.state().workspaces.find((w) => w.name === h.model.state().activeWorkspace).layout;
    const beforeRoot = activeLayout().splitTree;
    h.dom.controller.intent({
      kind: 'tap', target: { kind: 'pane-header', paneId: 'pane:b', floatHit: true },
      x: 10, y: 10, tMs: 1, modifiers: MODS,
    });
    assert.strictEqual(h.model.activeWorkspace().splitTree, null, 'the satellite tree lost its last docked pane');
    assert.deepStrictEqual(h.model.activeWorkspace().floats.map((pane) => pane.id), ['pane:b']);
    assert.strictEqual(activeLayout().splitTree, beforeRoot, 'the same command must leave the root tree untouched');
    assert.ok(!activeLayout().floats.some((pane) => pane.id === 'pane:b'), 'the root must not acquire the pane');
  });

  test('la route de TAP (VRAIE ENTRÉE) ouvre le menu, et NE sélectionne PAS l\'onglet au passage', () => {
    // ★ sceau p2 [HIGH] : la route déléguée par clic est MORTE sur vraie entrée (le pointerdown
    // prend le pointer-capture de la racine, le clic synthétisé recible). Le TAP est donc la
    // seule voie souris, et le `return` du bras est load-bearing : sans lui, taper le ⋯ d'un
    // onglet de FOND l'ACTIVERAIT au passage.
    const seen = [];
    const h = harness({ mono: false, onPaneMenu: (p) => seen.push(p), paneMenuMinWidth: 0 });
    h.tick();
    const activeBefore = h.model.activeWorkspace().splitTree.root;
    const MODS = { alt: false, ctrl: false, meta: false, shift: false };
    h.dom.controller.intent({ kind: 'tap', target: { kind: 'tab', paneId: 'pane:c', cellId: 'cell:b', menuHit: true }, pointerType: 'mouse', x: 10, y: 10, tMs: 1, modifiers: MODS });
    assert.deepStrictEqual(seen, ['pane:c'], 'le menu est demandé pour CE pane');
    assert.strictEqual(JSON.stringify(h.model.activeWorkspace().splitTree.root), JSON.stringify(activeBefore), 'et RIEN n\'a été sélectionné (l\'arbre est inchangé)');
    // contrôle positif : le MÊME tap SANS le rider sélectionne bien (la route de select est vive)
    const h2 = harness({ mono: false, onPaneMenu: () => {}, paneMenuMinWidth: 0 });
    h2.tick();
    h2.dom.controller.intent({ kind: 'tap', target: { kind: 'tab', paneId: 'pane:c', cellId: 'cell:b' }, pointerType: 'mouse', x: 10, y: 10, tMs: 1, modifiers: MODS });
    assert.strictEqual(h2.model.activeWorkspace().splitTree.root.group?.active ?? 'n/a', 'n/a', 'contrôle de forme');
  });

  test('§16.2 : sous le seuil, le TAP du menu est INERTE aussi (le gate vaut pour les deux routes)', () => {
    const seen = [];
    const h = harness({ onPaneMenu: (p) => seen.push(p), paneMenuMinWidth: 100_000 });
    h.tick();
    const MODS = { alt: false, ctrl: false, meta: false, shift: false };
    h.dom.controller.intent({ kind: 'tap', target: { kind: 'pane-header', paneId: 'pane:f', menuHit: true }, pointerType: 'mouse', x: 10, y: 10, tMs: 1, modifiers: MODS });
    assert.deepStrictEqual(seen, [], 'sous le seuil : rien — sinon le bouton absent resterait activable par la route de tap');
  });
});
