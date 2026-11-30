// src/layout/layout-store-satellites.test.mjs — §13 S4-2 « LE PLACEMENT FENÊTRE AU MODÈLE » :
// the satellites field + the window lens + the three window commands. Witnesses: reducer facts
// (detach from cell/float/spatial, tree reclosure, uniqueness, satellite→satellite, ghost-free
// entries) · redock (float / targeted root dock, root-cell guard) · close-window (refloat
// determinism, stash MRU block) · refusal matrix (stash source, reserved ids, stale `from`,
// non-detached redock) · N=1 BYTE PARITY (no 'satellites' key ever appears on root-only
// traffic) · exact/coarse inverses + undo×rebase (stale-from drop) · routed per-pane commands
// on satellite panes · lint matrix (global uniqueness, ghosts, off-window focus, root refs) ·
// normalizeSatelliteContainers (drop + rescue cascade, idempotence, same-ref fast path) ·
// a DEDICATED seeded fuzz (the sealed root fuzz stays byte-stable) with full inverse unwind.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import {
  STRUCTURAL, paneScope,
  applyCommand, tryApplyCommand, rebase, invertCommand, createUndoHistory,
  lintLayout, placementOf, locatePane, migrateFromLegacy, closeBootStateUnderDoor, isProvenNewerSchema,
  DEFAULT_CHART_PANE_ID, DEFAULT_CHART_CELL_ID,
  normalizeBootState, normalizeSatelliteContainers,
  surfaceOf,
  detachOnArrivalCommand, locateWindow,
} from './layout-store.ts';
import { leaves, leavesOf, findLeaf } from './split-tree.ts';
import { isCommandShaped, isLayoutStateShaped, isSafeId } from './hub-protocol.ts';
import { solveLayout, treeMinSize, sashDragPx } from './layout-solver.ts';
import { satelliteUrl, parseWindowClaim } from './window-identity.ts';
import { wouldFit, ghostTreeForDrop, commandForDrop } from './drop-compass.ts';

const lcg = (seed) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

const REC = (type = 'panel') => ({ type, contentRef: `ref:${type}`, linkGroup: null, alwaysSolid: false });
const split = (targetCellId, direction, newCellId, paneId, paneRecord = REC()) =>
  ({ kind: 'split-with-pane', targetCellId, direction, newCellId, paneId, paneRecord, scope: STRUCTURAL });
const dock = (paneId, toCellId, { index = null, makeActive = true, paneRecord = null } = {}) =>
  ({ kind: 'dock-as-tab', paneId, toCellId, index, makeActive, paneRecord, scope: paneRecord ? STRUCTURAL : paneScope(paneId) });
const floatCmd = (paneId, rect, z, { pinned = false, paneRecord = null, index = null, home = undefined } = {}) =>
  ({ kind: 'float-pane', paneId, rect, z, pinned, paneRecord, index, ...(home !== undefined ? { home } : {}), scope: paneScope(paneId) });
const SPATIAL_POSE = { anchorMode: 'viewport', zNorm: 0.4, billboard: true, anchor: { kind: 'viewport', cellFracX: 0.5, cellFracY: 0.5 }, keepAliveIfCulled: false };
const lift = (paneId, { placement = SPATIAL_POSE, paneRecord = null, index = null, home = undefined } = {}) =>
  ({ kind: 'lift-spatial', paneId, placement, paneRecord, index, ...(home !== undefined ? { home } : {}), scope: paneScope(paneId) });
const stash = (paneId, { lastRect = null, index = null } = {}) =>
  ({ kind: 'stash-pane', paneId, lastRect, index, scope: paneScope(paneId) });

const ws = (state) => state.workspaces.find((w) => w.name === state.activeWorkspace).layout;
const R = (x = 40, y = 40, w = 300, h = 200) => ({ x, y, w, h });

/** dispatch-side detach builder: materializes `from` from the live placement (the real
 *  dispatcher's job — §12bis: dispatch materializes, the reducer validates). */
const detach = (state, paneId, toWindow, { rect = R(), z = 1, index = null } = {}) => {
  const loc = locatePane(ws(state), paneId);
  assert.notStrictEqual(loc, null, `detach builder: '${paneId}' must be placed`);
  const p = loc.placement;
  const from = p.kind === 'cell'
    ? { kind: 'cell', cellId: p.cellId, index: p.index, wasActive: p.active }
    : p.kind === 'float'
      ? { kind: 'float', rect: { x: p.placement.x, y: p.placement.y, w: p.placement.w, h: p.placement.h }, z: p.placement.z, pinned: p.placement.pinned }
      : (() => { const { id, ...rest } = p.placement; void id; return { kind: 'spatial', placement: rest }; })();
  return { kind: 'detach-pane', paneId, toWindow, rect, z, index, from, scope: STRUCTURAL };
};
const redockFloat = (paneId, { rect = R(5, 5, 200, 150), z = 2, pinned = false, index = null } = {}) =>
  ({ kind: 'redock-pane', paneId, to: { kind: 'float', rect, z, pinned, index }, scope: STRUCTURAL });
const redockCell = (paneId, toCellId, { index = null, makeActive = true } = {}) =>
  ({ kind: 'redock-pane', paneId, to: { kind: 'cell', toCellId, index, makeActive }, scope: STRUCTURAL });
const closeWin = (state, ctxId, panes) => {
  const sat = ws(state).satellites?.[ctxId] ?? { splitTree: null, floats: [], spatial: [], focused: null };
  return { kind: 'close-window', ctxId, panes, closed: sat, scope: STRUCTURAL };
};

// Rich baseline (same shape as the sealed suite's boot): 2 cells (one 2-tab), float, spatial, stash.
const boot = () => {
  let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  s = applyCommand(s, split(DEFAULT_CHART_CELL_ID, 'east', 'cell:b', 'pane:b'));
  s = applyCommand(s, dock('pane:c', 'cell:b', { paneRecord: REC('tools') }));
  s = applyCommand(s, floatCmd('pane:f', { x: 10, y: 20, w: 200, h: 150 }, 1, { paneRecord: REC('watch') }));
  s = applyCommand(s, lift('pane:s', { paneRecord: REC('gauge') }));
  s = applyCommand(s, stash('pane:c', { lastRect: { x: 0, y: 0, w: 1, h: 1 } }));
  s = applyCommand(s, dock('pane:c2', 'cell:b', { paneRecord: REC('tools2') }));
  assert.deepStrictEqual(lintLayout(s), []);
  return s;
};

const CTX_A = 'ctx-0a1b2c3d-a';
const CTX_B = 'ctx-0a1b2c3d-b';

// ── Reducer facts ─────────────────────────────────────────────────────────────────────────────

describe('S4-2 — detach-pane facts', () => {
  test('detach a root FLOAT: entry created, arrival float (rect/z, unpinned), root lane emptied, uniqueness holds', () => {
    // seal p8: the origin is PINNED, so the `pinned: false` below is DISCRIMINANT — the graved
    // law « arrival = float, unpinned ALWAYS » is also the premise of the p7 payment (the coarse
    // fallback for a pinned redock inverse is only sound because a granular re-arrival never pins).
    let s0 = boot();
    s0 = applyCommand(s0, { kind: 'pin-float', paneId: 'pane:f', pinned: true, scope: paneScope('pane:f') });
    assert.strictEqual(ws(s0).floats.find((f) => f.id === 'pane:f').pinned, true, 'the ROOT origin is pinned');
    const s1 = applyCommand(s0, detach(s0, 'pane:f', CTX_A, { rect: R(100, 60), z: 7 }));
    assert.deepStrictEqual(lintLayout(s1), []);
    assert.deepStrictEqual(ws(s1).floats.map((f) => f.id), [], 'left the root floats lane');
    const sat = ws(s1).satellites[CTX_A];
    assert.deepStrictEqual(sat.floats, [{ id: 'pane:f', x: 100, y: 60, w: 300, h: 200, z: 7, pinned: false }], 'v1 arrival = float, unpinned, at the commanded rect/z');
    assert.strictEqual(sat.splitTree, null, 'a fresh window has no tree (floats-only legal)');
    assert.strictEqual(sat.focused, null);
    assert.deepStrictEqual(locatePane(ws(s1), 'pane:f'), { home: CTX_A, placement: { kind: 'float', placement: sat.floats[0], index: 0 } });
    assert.strictEqual(placementOf(ws(s1), 'pane:f'), null, 'the ROOT-surface probe no longer sees it');
  });

  test('detach a tab from a MULTI-member cell: member out, positional re-crown, tree shape intact', () => {
    const s0 = boot();
    const s1 = applyCommand(s0, { kind: 'set-active-tab', cellId: 'cell:b', paneId: 'pane:b', scope: STRUCTURAL });
    const s2 = applyCommand(s1, detach(s1, 'pane:b', CTX_A));
    assert.deepStrictEqual(lintLayout(s2), []);
    const leaf = findLeaf(ws(s2).splitTree, 'cell:b');
    assert.deepStrictEqual(leaf.leaf.group.members, ['pane:c2'], 'sibling stays');
    assert.strictEqual(leaf.leaf.group.active, 'pane:c2', 'active re-crowned positionally');
    assert.deepStrictEqual(leaves(ws(s2).splitTree).map((l) => l.id), [DEFAULT_CHART_CELL_ID, 'cell:b'], 'tree shape intact');
  });

  test('detach the last tab of a cell: the ROOT tree recloses through the sealed canonicalization', () => {
    let s = boot();
    s = applyCommand(s, { kind: 'move-tab', paneId: 'pane:c2', toCellId: DEFAULT_CHART_CELL_ID, index: null, makeActive: false, scope: STRUCTURAL });
    const before = leaves(ws(s).splitTree).length;
    assert.strictEqual(before, 2);
    s = applyCommand(s, detach(s, 'pane:b', CTX_A));
    assert.deepStrictEqual(lintLayout(s), []);
    assert.strictEqual(leaves(ws(s).splitTree).length, 1, 'emptied cell closed');
    assert.strictEqual(findLeaf(ws(s).splitTree, 'cell:b'), null);
  });

  test('detach a SPATIAL pane: spatial lane emptied, arrival is a float in the window', () => {
    const s0 = boot();
    const s1 = applyCommand(s0, detach(s0, 'pane:s', CTX_A));
    assert.deepStrictEqual(lintLayout(s1), []);
    assert.deepStrictEqual(ws(s1).spatial, [], 'left the root spatial lane');
    assert.deepStrictEqual(ws(s1).satellites[CTX_A].floats.map((f) => f.id), ['pane:s']);
  });

  test('detach clears ROOT focus/maximize on the departing pane (no off-surface refs)', () => {
    let s = boot();
    s = applyCommand(s, { kind: 'set-focused', paneId: 'pane:f', scope: paneScope('pane:f') });
    s = applyCommand(s, { kind: 'set-maximized', paneId: 'pane:f', scope: STRUCTURAL });
    s = applyCommand(s, detach(s, 'pane:f', CTX_A));
    assert.strictEqual(ws(s).focused, null);
    assert.strictEqual(ws(s).maximized, null);
    assert.deepStrictEqual(lintLayout(s), []);
  });

  test('two panes to the SAME window aggregate (append order); satellite→satellite transfer empties the source entry', () => {
    let s = boot();
    s = applyCommand(s, detach(s, 'pane:f', CTX_A, { rect: R(1, 1), z: 1 }));
    s = applyCommand(s, detach(s, 'pane:s', CTX_A, { rect: R(2, 2), z: 2 }));
    assert.deepStrictEqual(ws(s).satellites[CTX_A].floats.map((f) => f.id), ['pane:f', 'pane:s'], 'append order');
    // focus the window's pane, then transfer it away: the source focus clears with it
    s = applyCommand(s, { kind: 'set-focused', paneId: 'pane:f', scope: paneScope('pane:f') });
    assert.strictEqual(ws(s).satellites[CTX_A].focused, 'pane:f');
    s = applyCommand(s, detach(s, 'pane:f', CTX_B));
    assert.deepStrictEqual(lintLayout(s), []);
    assert.strictEqual(ws(s).satellites[CTX_A].focused, null, 'source window focus cleared');
    assert.deepStrictEqual(ws(s).satellites[CTX_B].floats.map((f) => f.id), ['pane:f']);
    // empty A entirely: the ENTRY vanishes (never a ghost), B survives
    s = applyCommand(s, detach(s, 'pane:s', CTX_B));
    assert.strictEqual(Object.hasOwn(ws(s).satellites, CTX_A), false, 'emptied entry vanished');
    assert.deepStrictEqual(Object.keys(ws(s).satellites), [CTX_B]);
  });

  test('refusal matrix: stash source, last-root-pane floor, reserved window ids, unknown pane, stale from', () => {
    const s0 = boot();
    const noApply = (cmd, label) => {
      const r = tryApplyCommand(s0, cmd);
      assert.strictEqual(r.applied, false, label);
    };
    noApply({ ...detach(s0, 'pane:f', CTX_A), paneId: 'pane:c', from: { kind: 'float', rect: R(), z: 1, pinned: false } }, 'a STASHED pane refuses (detach lives on visible panes)');
    noApply({ ...detach(s0, 'pane:f', CTX_A), toWindow: 'root' }, "toWindow 'root' refuses");
    noApply({ ...detach(s0, 'pane:f', CTX_A), toWindow: '__proto__' }, 'prototype window id refuses even at the reducer');
    noApply({ ...detach(s0, 'pane:f', CTX_A), paneId: 'pane:ghost' }, 'unknown pane refuses');
    // stale from: kind mismatch (pane:f floats, from says cell)
    noApply({ ...detach(s0, 'pane:f', CTX_A), from: { kind: 'cell', cellId: 'cell:b', index: 0, wasActive: false } }, 'stale from (kind moved) refuses');
    // stale from: same kind, wrong cell
    noApply({ ...detach(s0, 'pane:b', CTX_A), from: { kind: 'cell', cellId: DEFAULT_CHART_CELL_ID, index: 0, wasActive: false } }, 'stale from (cell moved) refuses');
    // continuous drift is TOLERATED: same kind/cell, different rect/z
    const drifted = { ...detach(s0, 'pane:f', CTX_A), from: { kind: 'float', rect: R(999, 999), z: 42, pinned: true } };
    assert.strictEqual(tryApplyCommand(s0, drifted).applied, true, 'rect/z/pinned drift on the same placement applies');
    // last root pane: single-cell root with one pane
    let s = migrateFromLegacy(null, () => 'u');
    const r = tryApplyCommand(s, detach(s, DEFAULT_CHART_PANE_ID, CTX_A));
    assert.strictEqual(r.applied, false, 'the last pane of the last root cell refuses (≥1 ChartView is a root rule)');
  });
});

describe('S4-2 — redock-pane facts', () => {
  test('redock as FLOAT: lands at rect/z/pinned/index, the emptied entry vanishes, the FIELD drops (byte parity)', () => {
    const s0 = boot();
    const s1 = applyCommand(s0, detach(s0, 'pane:f', CTX_A));
    const s2 = applyCommand(s1, redockFloat('pane:f', { rect: R(11, 22, 130, 90), z: 9, pinned: true, index: 0 }));
    assert.deepStrictEqual(lintLayout(s2), []);
    assert.strictEqual(ws(s2).satellites, undefined, 'no satellites field once the last window empties');
    assert.deepStrictEqual(ws(s2).floats[0], { id: 'pane:f', x: 11, y: 22, w: 130, h: 90, z: 9, pinned: true }, 'landed float at index 0');
  });

  test('redock as a targeted DOCK: root cell only — a satellite cell target refuses', () => {
    // build a satellite that OWNS a tree: replace-layout is the legal seeder pre-S4-4
    const s0 = boot();
    const base = ws(s0);
    const satTree = { root: { kind: 'leaf', id: 'cell:sat1', group: { members: ['pane:f'], active: 'pane:f' } }, rootOrientation: 'row' };
    const withSat = {
      ...base,
      floats: [],                                        // pane:f moved into the satellite tree
      satellites: { [CTX_A]: { splitTree: satTree, floats: [], spatial: [], focused: null } },
    };
    const s1 = applyCommand(s0, { kind: 'replace-layout', layout: withSat, scope: STRUCTURAL });
    assert.deepStrictEqual(lintLayout(s1), []);
    // dock the satellite pane into a ROOT cell
    const s2 = applyCommand(s1, redockCell('pane:f', 'cell:b', { index: 0, makeActive: true }));
    assert.deepStrictEqual(lintLayout(s2), []);
    assert.deepStrictEqual(findLeaf(ws(s2).splitTree, 'cell:b').leaf.group.members, ['pane:f', 'pane:b', 'pane:c2']);
    assert.strictEqual(ws(s2).satellites, undefined, 'satellite tree emptied → entry vanished');
    // a satellite cell as target refuses BY THE ROOT-ONLY GUARD (seal p4 LOW: the cell must
    // EXIST — an absent target refuses as 'unknown' and never exercises the guard; here
    // CTX_A really owns cell:sat1 and pane:s floats on CTX_B, so only the guard can refuse)
    const s3 = applyCommand(s0, { kind: 'replace-layout', layout: withSat, scope: STRUCTURAL });
    const s4 = applyCommand(s3, detach(s3, 'pane:s', CTX_B));
    assert.strictEqual(findLeaf(ws(s4).satellites[CTX_A].splitTree, 'cell:sat1') !== null, true, 'the target really exists (on a satellite)');
    const bad = tryApplyCommand(s4, redockCell('pane:s', 'cell:sat1'));
    assert.strictEqual(bad.applied, false, 'an EXISTING satellite cell as redock target refuses (root-only guard)');
    assert.match(bad.reason, /not a root cell/, 'refused by the guard, not by cell-unknown');
  });

  test('refusals: a ROOT pane is not detached; unknown pane', () => {
    const s0 = boot();
    assert.strictEqual(tryApplyCommand(s0, redockFloat('pane:f')).applied, false, 'root pane refuses');
    assert.strictEqual(tryApplyCommand(s0, redockFloat('pane:ghost')).applied, false, 'unknown refuses');
  });
});

describe('S4-2 — close-window facts', () => {
  /** window with: 2 floats (z inverted vs array), a docked pane, a spatial — via replace-layout. */
  const winState = () => {
    const s0 = boot();
    const base = ws(s0);
    const satTree = { root: { kind: 'leaf', id: 'cell:sat1', group: { members: ['pane:b'], active: 'pane:b' } }, rootOrientation: 'row' };
    const sat = {
      splitTree: satTree,
      floats: [
        { id: 'pane:f', x: 50, y: 60, w: 200, h: 150, z: 9, pinned: false },
        { id: 'pane:s', x: 70, y: 80, w: 210, h: 160, z: 3, pinned: true },
      ],
      // seal p17: DEUX poses — l'ordre d'un singleton est invariant, donc la loi gravée
      // « spatial en ORDRE ARRAY » n'avait aucun témoin (deux mutants d'ordre survivaient).
      spatial: [{ id: 'pane:sp', ...SPATIAL_POSE }, { id: 'pane:sp2', ...SPATIAL_POSE }],
      focused: 'pane:b',
    };
    const layout = {
      ...base,
      floats: [{ id: 'pane:root-f', x: 1, y: 2, w: 90, h: 80, z: 5, pinned: false }],
      spatial: [],
      panes: { ...base.panes, 'pane:root-f': REC('rf'), 'pane:sp': REC('sp'), 'pane:sp2': REC('sp2') },
      splitTree: (() => {
        // root keeps cell:main + cell:b (now only pane:c2 — pane:b moved to the satellite,
        // pane:f/pane:s left their lanes, pane:root-f floats instead)
        const t = structuredClone(base.splitTree);
        const leafB = findLeaf(t, 'cell:b');
        leafB.leaf.group.members = ['pane:c2'];
        leafB.leaf.group.active = 'pane:c2';
        return t;
      })(),
      satellites: { [CTX_A]: sat },
    };
    const s1 = applyCommand(s0, { kind: 'replace-layout', layout, scope: STRUCTURAL });
    assert.deepStrictEqual(lintLayout(s1), []);
    return s1;
  };

  test('refloat: floats keep rects and restack above root topZ in satellite-z order; tree+spatial cascade; entry gone', () => {
    const s1 = winState();
    const s2 = applyCommand(s1, closeWin(s1, CTX_A, 'refloat'));
    assert.deepStrictEqual(lintLayout(s2), []);
    assert.strictEqual(ws(s2).satellites, undefined);
    const floats = ws(s2).floats;
    // root float untouched first, then: pane:s (z3) → z6, pane:f (z9) → z7, then cascade pane:b, pane:sp
    // seal p17: the SPATIAL lane rides in ARRAY ORDER (sp then sp2) — the graved third arm of
    // the deterministic order, which a single-pose seed could not discriminate.
    assert.deepStrictEqual(floats.map((f) => f.id), ['pane:root-f', 'pane:s', 'pane:f', 'pane:b', 'pane:sp', 'pane:sp2']);
    assert.deepStrictEqual(floats.map((f) => f.z), [5, 6, 7, 8, 9, 10], 'restacked above the root topZ, relative order by satellite z');
    const sFloat = floats.find((f) => f.id === 'pane:s');
    assert.deepStrictEqual([sFloat.x, sFloat.y, sFloat.w, sFloat.h, sFloat.pinned], [70, 80, 210, 160, true], 'rect AND pinned preserved on refloat');
    const bFloat = floats.find((f) => f.id === 'pane:b');
    assert.deepStrictEqual([bFloat.x, bFloat.y, bFloat.w, bFloat.h], [24, 24, 320, 240], 'tree pane lands at the deterministic cascade');
    const spFloat = floats.find((f) => f.id === 'pane:sp');
    assert.deepStrictEqual([spFloat.x, spFloat.y], [40, 40], 'second cascade slot');
  });

  test('stash: one MRU-head block, satellite-z order, floats carry lastRect', () => {
    const s1 = winState();
    const s2 = applyCommand(s1, closeWin(s1, CTX_A, 'stash'));
    assert.deepStrictEqual(lintLayout(s2), []);
    assert.deepStrictEqual(ws(s2).stash.map((e) => e.id), ['pane:s', 'pane:f', 'pane:b', 'pane:sp', 'pane:sp2', 'pane:c'],
      'block at the MRU head, prior stash behind — and the spatial lane keeps its ARRAY order (seal p17)');
    assert.deepStrictEqual(ws(s2).stash[0].lastRect, { x: 70, y: 80, w: 210, h: 160 }, 'float origin carries its rect');
    assert.strictEqual(ws(s2).stash[2].lastRect, null, 'tree origin has no rect');
  });

  test('seal p9: a SPATIAL-ONLY satellite is not "empty" — a routed write must not evaporate the window', () => {
    // isEmptySatellite's `spatial.length === 0` term had no witness: dropping it makes a
    // satellite whose only content is a SPATIAL pane (a legal, lint-clean state, reachable by
    // replace-layout) VANISH at the first routed write — withSatellite drops the entry, and the
    // pane keeps its record while losing every placement ("has a record but no placement").
    // seal p12: a ROOT pose is seeded at the SAME lane index as the satellite one. Without it
    // the root lane was empty, so a mutant routing the write to the ROOT lane wrote nothing
    // observable and survived; with it, the write would land on pane:rootSp — « placed twice »
    // + « record but no placement ». update-spatial is NOT a carriesVerbatimPayload kind, so
    // the hub does not lint it: that dirt commits, rebroadcasts and persists.
    const s0 = applyCommand(boot(), { kind: 'set-pane-meta', paneId: 'pane:s', contentRef: 'ref:gauge', scope: paneScope('pane:s') });
    const base = ws(s0);
    const seeded = applyCommand(s0, {
      kind: 'replace-layout',
      layout: {
        ...base,
        panes: { ...base.panes, 'pane:rootSp': REC('rsp') },
        spatial: [{ id: 'pane:rootSp', ...SPATIAL_POSE }],
        satellites: { [CTX_A]: { splitTree: null, floats: [], spatial: [{ id: 'pane:s', ...SPATIAL_POSE }], focused: null } },
      },
      scope: STRUCTURAL,
    });
    assert.deepStrictEqual(lintLayout(seeded), [], 'a spatial-only window is a legal state');
    for (const [label, cmd] of [
      ['update-spatial', { kind: 'update-spatial', paneId: 'pane:s', placement: { ...SPATIAL_POSE, zNorm: 0.9 }, scope: paneScope('pane:s') }],
      ['set-focused', { kind: 'set-focused', paneId: 'pane:s', scope: paneScope('pane:s') }],
    ]) {
      const after = applyCommand(seeded, cmd);
      assert.deepStrictEqual(lintLayout(after), [], `${label}: no orphaned pane`);
      assert.ok(after !== seeded && ws(after).satellites?.[CTX_A] !== undefined, `${label}: the window SURVIVES its own write`);
      assert.deepStrictEqual(locatePane(ws(after), 'pane:s')?.home, CTX_A, `${label}: the pane is still placed in its window`);
      assert.strictEqual(ws(after).spatial, ws(seeded).spatial, `${label}: the ROOT spatial lane is untouched (same reference)`);
    }
    // and the write REALLY lands on the satellite pose (the arm is not a no-op)
    const moved = applyCommand(seeded, { kind: 'update-spatial', paneId: 'pane:s', placement: { ...SPATIAL_POSE, zNorm: 0.9 }, scope: paneScope('pane:s') });
    assert.strictEqual(ws(moved).satellites[CTX_A].spatial[0].zNorm, 0.9, 'the satellite pose is the one that changed');
    // seal p13: the arm selects BY INDEX, and no witness ever gave a satellite TWO poses — so
    // the `: s` branch was never taken and a map-ALL mutant survived 444 tests. With a second
    // pose it writes over the neighbour: lane ['pane:s2','pane:s2'], « placed twice » plus a
    // recordless pane. update-spatial carries no verbatim payload, so the hub never lints it.
    const two = applyCommand(seeded, {
      kind: 'replace-layout',
      layout: { ...ws(seeded),
        panes: { ...ws(seeded).panes, 'pane:s2': REC('g2') },
        satellites: { [CTX_A]: { ...ws(seeded).satellites[CTX_A], spatial: [{ id: 'pane:s', ...SPATIAL_POSE }, { id: 'pane:s2', ...SPATIAL_POSE }] } } },
      scope: STRUCTURAL,
    });
    assert.deepStrictEqual(lintLayout(two), [], 'a satellite with TWO spatial panes is legal');
    const one = applyCommand(two, { kind: 'update-spatial', paneId: 'pane:s', placement: { ...SPATIAL_POSE, zNorm: -0.4 }, scope: paneScope('pane:s') });
    const lane = ws(one).satellites[CTX_A].spatial;
    assert.deepStrictEqual(lane.map((p) => p.id), ['pane:s', 'pane:s2'], 'the NEIGHBOUR keeps its identity');
    assert.strictEqual(lane[0].zNorm, -0.4, 'the addressed pose moved');
    assert.deepStrictEqual(lane[1], ws(two).satellites[CTX_A].spatial[1], 'the neighbour pose is untouched, byte for byte');
    assert.deepStrictEqual(lintLayout(one), []);
    // seal p23: address the SECOND entry too — « selects BY INDEX » was only ever exercised at
    // index 0, so an `i === 0` mutant survived on BOTH surfaces (the fuzz reaches ≥2-float
    // satellites 155 times yet never addresses index ≥ 1). Same family as p12/p13/p17: a
    // single-entry seed makes any index law vacuously true.
    const second = applyCommand(two, { kind: 'update-spatial', paneId: 'pane:s2', placement: { ...SPATIAL_POSE, zNorm: 0.6 }, scope: paneScope('pane:s2') });
    const lane2 = ws(second).satellites[CTX_A].spatial;
    assert.deepStrictEqual(lane2.map((p) => p.id), ['pane:s', 'pane:s2'], 'addressing index 1: identities intact');
    assert.strictEqual(lane2[1].zNorm, 0.6, 'the SECOND pose is the one that moved');
    assert.deepStrictEqual(lane2[0], ws(two).satellites[CTX_A].spatial[0], 'the FIRST pose is untouched, byte for byte');
    // and the ROOT twin at index 1 (the third mutant of the same line family)
    const rootTwo = applyCommand(boot(), { kind: 'lift-spatial', paneId: 'pane:g2', placement: SPATIAL_POSE, paneRecord: REC('g2'), index: null, scope: paneScope('pane:g2') });
    assert.deepStrictEqual(ws(rootTwo).spatial.map((p) => p.id), ['pane:s', 'pane:g2'], 'fixture: two ROOT poses');
    const rootMoved = applyCommand(rootTwo, { kind: 'update-spatial', paneId: 'pane:g2', placement: { ...SPATIAL_POSE, zNorm: 0.9 }, scope: paneScope('pane:g2') });
    assert.strictEqual(ws(rootMoved).spatial[1].zNorm, 0.9, 'root: the SECOND pose moved');
    assert.deepStrictEqual(ws(rootMoved).spatial[0], ws(rootTwo).spatial[0], 'root: the first is untouched');
  });

  test('seal p8: the reducer reads the LIVE entry — a LYING `closed` payload injects NOTHING', () => {
    // `closed` rides the wire, is form-checked (isSatelliteState) but never checked for
    // TRUTH, and close-window is NOT lint-gated at the hub (carriesVerbatimPayload covers
    // replace-layout/add-workspace/set-slot-entries only). The single thing standing between
    // a mendacious payload and the canonical state is that the reducer ignores it.
    const s1 = winState();
    const honest = applyCommand(s1, closeWin(s1, CTX_A, 'refloat'));
    const lie = {
      ...closeWin(s1, CTX_A, 'refloat'),
      closed: {
        splitTree: null,
        floats: [
          { id: 'pane:root-f', x: 0, y: 0, w: 10, h: 10, z: 1, pinned: false },   // ALREADY placed at the root
          { id: 'pane:ghost', x: 0, y: 0, w: 10, h: 10, z: 2, pinned: false },    // no pane record at all
        ],
        spatial: [], focused: null,
      },
    };
    const s2 = applyCommand(s1, lie);
    assert.deepStrictEqual(lintLayout(s2), [], 'no dirt: neither a double placement nor a recordless pane entered the state');
    assert.deepStrictEqual(s2, honest, 'byte-identical to the honest close — `closed` is inert');
  });

  test('refusals: unknown window, the reserved root', () => {
    const s0 = boot();
    assert.strictEqual(tryApplyCommand(s0, { kind: 'close-window', ctxId: CTX_A, panes: 'refloat', closed: { splitTree: null, floats: [], spatial: [], focused: null }, scope: STRUCTURAL }).applied, false);
    assert.strictEqual(tryApplyCommand(s0, { kind: 'close-window', ctxId: 'root', panes: 'refloat', closed: { splitTree: null, floats: [], spatial: [], focused: null }, scope: STRUCTURAL }).applied, false);
  });
});

// ── N=1 byte parity ───────────────────────────────────────────────────────────────────────────

describe('S4-2 — N=1 byte parity (the satellites field never appears on root-only traffic)', () => {
  test('boot sequence, goldens and normalize keep the serialized bytes free of any satellites key', () => {
    let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    assert.ok(!JSON.stringify(s).includes('"satellites"'), 'migration golden clean');
    for (const cmd of [
      split(DEFAULT_CHART_CELL_ID, 'east', 'cell:b', 'pane:b'),
      floatCmd('pane:f', R(), 1, { paneRecord: REC('watch') }),
      lift('pane:s', { paneRecord: REC('gauge') }),
      stash('pane:f'),
      { kind: 'set-focused', paneId: 'pane:b', scope: paneScope('pane:b') },
      { kind: 'close-pane', paneId: 'pane:s', scope: paneScope('pane:s') },
    ]) {
      s = applyCommand(s, cmd);
      assert.ok(!JSON.stringify(s).includes('"satellites"'), `no satellites key after ${cmd.kind}`);
    }
    assert.strictEqual(normalizeBootState(s), s, 'normalize is the SAME REFERENCE on a clean rootful state (fast path)');
  });

  test('a full detach→redock cycle returns to a satellites-free byte shape', () => {
    const s0 = boot();
    const s1 = applyCommand(s0, detach(s0, 'pane:f', CTX_A));
    assert.ok(JSON.stringify(s1).includes('"satellites"'));
    const s2 = applyCommand(s1, redockFloat('pane:f'));
    assert.ok(!JSON.stringify(s2).includes('"satellites"'), 'field dropped with the last window');
  });
});

// ── Inverses & undo×rebase ────────────────────────────────────────────────────────────────────

describe('S4-2 — inverses (exact where promised, coarse where compound) & undo×rebase', () => {
  const roundTrip = (state, cmd, label) => {
    const inverse = invertCommand(state, cmd);
    const after = applyCommand(state, cmd);
    assert.deepStrictEqual(lintLayout(after), [], `${label}: lint after`);
    const back = applyCommand(after, inverse);
    assert.deepStrictEqual(back, state, `${label}: inverse restores the exact state`);
    return inverse;
  };

  test('detach from a root float → EXACT redock inverse (kind, rect, z, pinned, array index)', () => {
    let s = boot();
    s = applyCommand(s, floatCmd('pane:f2', R(200, 10, 100, 90), 4, { paneRecord: REC('w2') }));
    // detach the FIRST float: index restore matters (pane:f sits at 0 of [f, f2])
    const inv = roundTrip(s, detach(s, 'pane:f', CTX_A), 'root float detach');
    assert.strictEqual(inv.kind, 'redock-pane');
    assert.deepStrictEqual(inv.to, { kind: 'float', rect: { x: 10, y: 20, w: 200, h: 150 }, z: 1, pinned: false, index: 0 });
  });

  test('detach from a surviving cell → EXACT redock inverse (positional wasActive round-trip, both crowns)', () => {
    let s = boot();
    s = applyCommand(s, { kind: 'set-active-tab', cellId: 'cell:b', paneId: 'pane:b', scope: STRUCTURAL });
    const invActive = roundTrip(s, detach(s, 'pane:b', CTX_A), 'active tab detach');
    assert.strictEqual(invActive.kind, 'redock-pane');
    assert.deepStrictEqual(invActive.to, { kind: 'cell', toCellId: 'cell:b', index: 0, makeActive: true });
    roundTrip(s, detach(s, 'pane:c2', CTX_A), 'inactive tab detach (makeActive false path)');
  });

  test('compound origins fall back to replace-layout and STILL round-trip: mono cell, spatial, satellite source', () => {
    let s = boot();
    s = applyCommand(s, { kind: 'move-tab', paneId: 'pane:c2', toCellId: DEFAULT_CHART_CELL_ID, index: null, makeActive: false, scope: STRUCTURAL });
    const invMono = roundTrip(s, detach(s, 'pane:b', CTX_A), 'mono-member cell detach');
    assert.strictEqual(invMono.kind, 'replace-layout', 'tree reshape is compound');
    const invSpatial = roundTrip(s, detach(s, 'pane:s', CTX_A), 'spatial detach');
    assert.strictEqual(invSpatial.kind, 'replace-layout', 'no spatial redock arm in v1');
    // satellite → satellite
    let s2 = applyCommand(s, detach(s, 'pane:f', CTX_A));
    const invXfer = roundTrip(s2, detach(s2, 'pane:f', CTX_B), 'satellite transfer');
    assert.strictEqual(invXfer.kind, 'replace-layout', 'cross-surface is compound');
  });

  test('redock inverses: float origin → EXACT re-detach (from materialized from cmd.to, no post-state read)', () => {
    const s0 = boot();
    const s1 = applyCommand(s0, detach(s0, 'pane:f', CTX_A, { rect: R(33, 44, 120, 100), z: 6 }));
    // float → float redock
    const invF = roundTrip(s1, redockFloat('pane:f', { rect: R(1, 2, 50, 40), z: 8, pinned: false, index: null }), 'redock to float');
    assert.strictEqual(invF.kind, 'detach-pane');
    assert.strictEqual(invF.toWindow, CTX_A);
    assert.deepStrictEqual(invF.from, { kind: 'float', rect: { x: 1, y: 2, w: 50, h: 40 }, z: 8, pinned: false }, 'from = the root spot the redock lands on');
    assert.deepStrictEqual({ x: invF.rect.x, y: invF.rect.y, z: invF.z, index: invF.index }, { x: 33, y: 44, z: 6, index: 0 }, 'returns to the origin window spot');
    // float → targeted dock with makeActive: prior crown restored via batch
    const s1b = applyCommand(s1, { kind: 'set-active-tab', cellId: 'cell:b', paneId: 'pane:b', scope: STRUCTURAL });
    const invD = roundTrip(s1b, redockCell('pane:f', 'cell:b', { index: 1, makeActive: true }), 'redock to cell (crown overwrite)');
    assert.strictEqual(invD.kind, 'batch', 'granular + prior-crown restore');
    assert.strictEqual(invD.commands[0].kind, 'detach-pane');
    assert.deepStrictEqual(invD.commands[0].from, { kind: 'cell', cellId: 'cell:b', index: 1, wasActive: true });
    assert.deepStrictEqual(invD.commands[1], { kind: 'set-active-tab', cellId: 'cell:b', paneId: 'pane:b', scope: STRUCTURAL });
  });

  test('seal p7: redock of a PINNED satellite float — coarse inverse restores the pin (a granular re-detach always lands unpinned)', () => {
    // Native v1 sequence: detach (arrives unpinned) → pin-float routes to the satellite
    // float → redock. The inverse MUST be replace-layout: detach-pane re-arrival is
    // pinned:false by contract, so only the coarse path round-trips pinned:true.
    const s0 = boot();
    let s = applyCommand(s0, detach(s0, 'pane:f', CTX_A, { rect: R(30, 40, 150, 120), z: 2 }));
    s = applyCommand(s, detach(s, 'pane:s', CTX_A));   // keeps the window alive after the redock
    s = applyCommand(s, { kind: 'pin-float', paneId: 'pane:f', pinned: true, scope: paneScope('pane:f') });
    assert.strictEqual(ws(s).satellites[CTX_A].floats.find((f) => f.id === 'pane:f').pinned, true, 'the satellite float is pinned');
    const inv = roundTrip(s, redockFloat('pane:f', { rect: R(9, 9, 100, 90), z: 5 }), 'redock of the pinned satellite float');
    assert.strictEqual(inv.kind, 'replace-layout', 'pinned origin makes the inverse compound (granular re-arrival is always unpinned)');
  });

  test('close-window inverts to replace-layout and round-trips (both policies)', () => {
    const s0 = boot();
    let s = applyCommand(s0, detach(s0, 'pane:f', CTX_A));
    s = applyCommand(s, detach(s, 'pane:s', CTX_A));
    for (const policy of ['refloat', 'stash']) {
      const inv = roundTrip(s, closeWin(s, CTX_A, policy), `close-window ${policy}`);
      assert.strictEqual(inv.kind, 'replace-layout');
    }
  });

  test('seal p2 HIGH: one-step undo restores focus/maximize riding the detached/redocked pane (coarse where the forward clearRefs)', () => {
    // detach of the FOCUSED root float: inverse goes coarse and round-trips the view-state
    let s = boot();
    s = applyCommand(s, { kind: 'set-focused', paneId: 'pane:f', scope: paneScope('pane:f') });
    const invF = roundTrip(s, detach(s, 'pane:f', CTX_A), 'detach of the focused float');
    assert.strictEqual(invF.kind, 'replace-layout', 'focused rider makes the inverse compound');
    // detach of the MAXIMIZED root float
    let sm = boot();
    sm = applyCommand(sm, { kind: 'set-maximized', paneId: 'pane:f', scope: STRUCTURAL });
    const invM = roundTrip(sm, detach(sm, 'pane:f', CTX_A), 'detach of the maximized float');
    assert.strictEqual(invM.kind, 'replace-layout');
    // redock of the pane HOLDING its window's focus
    const s0 = boot();
    let s2 = applyCommand(s0, detach(s0, 'pane:f', CTX_A));
    s2 = applyCommand(s2, detach(s2, 'pane:s', CTX_A));
    s2 = applyCommand(s2, { kind: 'set-focused', paneId: 'pane:f', scope: paneScope('pane:f') });
    const invR = roundTrip(s2, redockFloat('pane:f'), 'redock of the window-focused pane');
    assert.strictEqual(invR.kind, 'replace-layout');
    // CONTROL: no ref involvement → the granular exact inverses stay granular
    const s3 = applyCommand(s2, { kind: 'set-focused', paneId: 'pane:s', scope: paneScope('pane:s') });
    assert.strictEqual(invertCommand(s3, redockFloat('pane:f')).kind, 'detach-pane', 'unfocused redock stays exact-granular');
    const sc = boot();
    assert.strictEqual(invertCommand(sc, detach(sc, 'pane:f', CTX_A)).kind, 'redock-pane', 'unfocused detach stays exact-granular');
  });

  test('seal p3: dock/move-tab TO A SATELLITE CELL of the focused/maximized pane — one-step undo restores the view-state (stash too)', () => {
    // seed a satellite tree (replace-layout, the blessed v1 seeder)
    const s0 = boot();
    const base = ws(s0);
    const satTree = { root: { kind: 'leaf', id: 'cell:sat1', group: { members: ['pane:f'], active: 'pane:f' } }, rootOrientation: 'row' };
    const seeded = applyCommand(s0, { kind: 'replace-layout', layout: { ...base, floats: [], satellites: { [CTX_A]: { splitTree: satTree, floats: [], spatial: [], focused: null } } }, scope: STRUCTURAL });
    const mks = [
      ['dock-as-tab', (paneId) => dock(paneId, 'cell:sat1', {})],
      ['move-tab', (paneId) => ({ kind: 'move-tab', paneId, toCellId: 'cell:sat1', index: null, makeActive: true, scope: STRUCTURAL })],
    ];
    for (const [label, mk] of mks) {
      for (const ref of ['set-focused', 'set-maximized']) {
        const s = applyCommand(seeded, { kind: ref, paneId: 'pane:b', scope: STRUCTURAL });
        const inv = roundTrip(s, mk('pane:b'), `${label}×${ref} satellite landing`);
        assert.strictEqual(inv.kind, 'replace-layout', `${label}×${ref}: ref rider makes the inverse compound`);
      }
    }
    // stash of the focused/maximized pane (the forward always clearRefs — W5-P6)
    for (const ref of ['set-focused', 'set-maximized']) {
      const s = applyCommand(seeded, { kind: ref, paneId: 'pane:b', scope: STRUCTURAL });
      const inv = roundTrip(s, stash('pane:b'), `stash×${ref}`);
      assert.strictEqual(inv.kind, 'replace-layout');
    }
    // CONTROLS: unfocused cross-surface dock stays granular; focused ROOT-to-root dock stays granular
    assert.notStrictEqual(invertCommand(seeded, dock('pane:b', 'cell:sat1', {})).kind, 'replace-layout', 'unfocused satellite dock stays granular');
    const sRoot = applyCommand(seeded, { kind: 'set-focused', paneId: 'pane:b', scope: STRUCTURAL });
    assert.notStrictEqual(invertCommand(sRoot, { kind: 'move-tab', paneId: 'pane:b', toCellId: DEFAULT_CHART_CELL_ID, index: null, makeActive: false, scope: STRUCTURAL }).kind, 'replace-layout', 'focused root-to-root move stays granular (no clearRefs forward)');
    roundTrip(sRoot, { kind: 'move-tab', paneId: 'pane:b', toCellId: DEFAULT_CHART_CELL_ID, index: null, makeActive: false, scope: STRUCTURAL }, 'granular root move still round-trips with focus held');
  });

  test('seal p8: the SATELLITE arm of the prior-crown restore is real — non-queue landing in a 3-tab satellite cell whose active sits in the MIDDLE', () => {
    // The blind spot the directed fuzz masked: it only ever landed at the QUEUE (index null),
    // where the inverse's POSITIONAL re-crown happens to coincide with the prior active — so
    // the batched set-active-tab was a no-op and the satellite arm of withPriorActiveRestore
    // could be deleted with everything staying green. Land at index 0 in a 3-member cell whose
    // active is the MIDDLE one and the coincidence breaks: without the restore the undo
    // converges on a state that is WRONG (the p2/p3 « convergé-mais-faux » class, satellite side).
    let s = boot();
    s = applyCommand(s, floatCmd('pane:f2', R(200, 10, 100, 90), 4, { paneRecord: REC('w2') }));
    const base = ws(s);
    const satTree = { root: { kind: 'leaf', id: 'cell:sat1', group: { members: ['pane:f', 'pane:f2', 'pane:s'], active: 'pane:f2' } }, rootOrientation: 'row' };
    const seeded = applyCommand(s, { kind: 'replace-layout', layout: { ...base, floats: [], spatial: [], satellites: { [CTX_A]: { splitTree: satTree, floats: [], spatial: [], focused: null } } }, scope: STRUCTURAL });
    assert.deepStrictEqual(lintLayout(seeded), []);
    const mks = [
      ['dock-as-tab', dock('pane:b', 'cell:sat1', { index: 0, makeActive: true })],
      ['move-tab', { kind: 'move-tab', paneId: 'pane:b', toCellId: 'cell:sat1', index: 0, makeActive: true, scope: STRUCTURAL }],
    ];
    for (const [label, cmd] of mks) {
      const after = applyCommand(seeded, cmd);
      assert.deepStrictEqual(findLeaf(ws(after).satellites[CTX_A].splitTree, 'cell:sat1').leaf.group.members,
        ['pane:b', 'pane:f', 'pane:f2', 'pane:s'], `${label}: landed at index 0`);
      const inv = roundTrip(seeded, cmd, `${label} → satellite cell, non-queue index, crown overwrite`);
      assert.strictEqual(inv.kind, 'batch', `${label}: granular inverse + explicit prior-crown restore`);
      assert.deepStrictEqual(inv.commands[1], { kind: 'set-active-tab', cellId: 'cell:sat1', paneId: 'pane:f2', scope: STRUCTURAL },
        `${label}: the MIDDLE prior active is restored (the positional re-crown would pick pane:f)`);
    }
  });

  test('undo history chain across a detach (record → undo → redo lands identically)', () => {
    const s0 = boot();
    const h = createUndoHistory();
    const cmd = detach(s0, 'pane:f', CTX_A);
    h.record(s0, cmd);
    const s1 = applyCommand(s0, cmd);
    const undoCmd = h.undo();
    const s2 = applyCommand(s1, undoCmd);
    assert.deepStrictEqual(s2, s0, 'undo lands on the initial state');
    const redoCmd = h.redo();
    assert.deepStrictEqual(applyCommand(s2, redoCmd), s1, 'redo lands on the detached state');
  });

  test('rebase: a stale-from detach DROPS (the world moved) — a drifted-rect detach applies', () => {
    const s0 = boot();
    const inFlight = detach(s0, 'pane:f', CTX_A);        // from says float
    // canonical advanced: pane:f got DOCKED by another actor → kind moved
    const canonical = applyCommand(s0, dock('pane:f', 'cell:b', {}));
    const r = rebase(canonical, [inFlight]);
    assert.deepStrictEqual(r.dropped, [inFlight], 'stale from drops, never applies sideways');
    assert.deepStrictEqual(lintLayout(r.state), []);
    // canonical advanced: pane:f merely MOVED (same kind) → applies
    const canonical2 = applyCommand(s0, { kind: 'move-float', paneId: 'pane:f', rect: R(300, 300, 100, 90), scope: paneScope('pane:f') });
    const r2 = rebase(canonical2, [inFlight]);
    assert.deepStrictEqual(r2.dropped, [], 'continuous drift tolerated');
    assert.deepStrictEqual(lintLayout(r2.state), []);
    assert.strictEqual(Object.keys(ws(r2.state).satellites).length, 1);
  });
});

// ── Routed per-pane commands on satellite panes ───────────────────────────────────────────────

describe('S4-2 — existing commands route to the pane\'s surface (zero riders)', () => {
  const detached = () => {
    const s0 = boot();
    return applyCommand(s0, detach(s0, 'pane:f', CTX_A, { rect: R(10, 20, 200, 150), z: 1 }));
  };

  test('move-float / set-float-z / pin-float mutate THE satellite float (root untouched) and invert exactly', () => {
    let s = detached();
    const before = ws(s).floats;
    for (const [cmd, probe] of [
      [{ kind: 'move-float', paneId: 'pane:f', rect: R(99, 88, 77, 66), scope: paneScope('pane:f') }, (f) => [f.x, f.y, f.w, f.h].join(',') === '99,88,77,66'],
      [{ kind: 'set-float-z', paneId: 'pane:f', z: 41, scope: paneScope('pane:f') }, (f) => f.z === 41],
      [{ kind: 'pin-float', paneId: 'pane:f', pinned: true, scope: paneScope('pane:f') }, (f) => f.pinned === true],
    ]) {
      const inv = invertCommand(s, cmd);
      assert.notStrictEqual(inv.kind, 'replace-layout', 'satellite float ops keep their EXACT granular inverses');
      const after = applyCommand(s, cmd);
      assert.deepStrictEqual(lintLayout(after), []);
      assert.ok(probe(after.workspaces[0].layout.satellites[CTX_A].floats[0]), `${cmd.kind} mutated the satellite float`);
      assert.strictEqual(after.workspaces[0].layout.floats, before, 'root floats lane untouched (same reference)');
      assert.deepStrictEqual(applyCommand(after, inv), s, `${cmd.kind} round-trips`);
      s = after;
    }
  });

  test('set-focused routes to the window; its inverse restores THAT window\'s prior (null prior → CLEAR homé)', () => {
    // ⚠ ATTENTE MISE À JOUR AU SCEAU p7, et c'est un CHANGEMENT DE CONTRAT assumé. Ce témoin
    // épinglait « null prior has no pane-addressed restore ⇒ replace-layout » — c'est-à-dire qu'il
    // scellait la DÉGRADATION elle-même. Mesuré depuis : `focused: null` est l'état de NAISSANCE de
    // toute fenêtre, donc cette branche était le PREMIER CLIC de chaque fenêtre détachée, et son
    // undo écrasait le workspace ENTIER — un Ctrl+Z local détruisait le travail des autres fenêtres.
    // Le rider `home` sur `set-focused` rend le prior null EXPRIMABLE, donc l'inverse granulaire.
    let s = detached();
    const s2 = applyCommand(s, detach(s, 'pane:s', CTX_A));
    const first = { kind: 'set-focused', paneId: 'pane:f', scope: paneScope('pane:f') };
    assert.deepStrictEqual(invertCommand(s2, first), { kind: 'set-focused', paneId: null, home: CTX_A, scope: first.scope },
      'un prior null se dit désormais « efface le focus DE CETTE FENÊTRE », plus « réécris tout »');
    const s3 = applyCommand(s2, first);
    assert.strictEqual(ws(s3).satellites[CTX_A].focused, 'pane:f');
    assert.strictEqual(ws(s3).focused, null, 'root focus untouched');
    const second = { kind: 'set-focused', paneId: 'pane:s', scope: paneScope('pane:s') };
    const inv = invertCommand(s3, second);
    assert.deepStrictEqual(inv, { kind: 'set-focused', paneId: 'pane:f', scope: second.scope }, 'non-null prior restores exactly');
    const s4 = applyCommand(s3, second);
    assert.strictEqual(ws(s4).satellites[CTX_A].focused, 'pane:s');
    assert.deepStrictEqual(applyCommand(s4, inv), s3, 'round-trip');
    // and lint stays clean throughout
    assert.deepStrictEqual(lintLayout(s4), []);
  });

  test('set-maximized refuses a satellite pane (root-only v1)', () => {
    const s = detached();
    assert.strictEqual(tryApplyCommand(s, { kind: 'set-maximized', paneId: 'pane:f', scope: STRUCTURAL }).applied, false);
  });

  test('seal p13: the SPATIAL arm of the satellite departure — a satellite pane LEAVING its spatial lane', () => {
    // Measured before paying: this arm had ZERO hits across the repo's batteries, and a
    // no-op mutant survived 444 tests (its ROOT twin is killed by 22). Without it, moving a
    // SPATIAL satellite pane anywhere leaves it in the satellite lane too — « placed twice ».
    // No net catches it: none of these kinds carries a verbatim payload, so the hub does not
    // lint them; the dirt commits, rebroadcasts and persists.
    const s0 = boot();
    const base = ws(s0);
    const seeded = applyCommand(s0, {
      kind: 'replace-layout',
      layout: { ...base, spatial: [], satellites: { [CTX_A]: { splitTree: null, floats: [], spatial: [{ id: 'pane:s', ...SPATIAL_POSE }], focused: null } } },
      scope: STRUCTURAL,
    });
    assert.deepStrictEqual(lintLayout(seeded), []);
    for (const cmd of [
      floatCmd('pane:s', R(3, 4, 100, 90), 2),
      lift('pane:s'),
      stash('pane:s'),
      dock('pane:s', 'cell:b', {}),
      { kind: 'close-pane', paneId: 'pane:s', scope: paneScope('pane:s') },
      detach(seeded, 'pane:s', CTX_B),
    ]) {
      const after = applyCommand(seeded, cmd);
      assert.deepStrictEqual(lintLayout(after), [], `${cmd.kind}: the pane left the satellite spatial lane (no double placement)`);
      const sat = ws(after).satellites?.[CTX_A];
      assert.ok(sat === undefined || !sat.spatial.some((p) => p.id === 'pane:s'), `${cmd.kind}: the spatial lane no longer names it`);
    }
  });

  test('float-pane / lift-spatial / stash-pane / dock-as-tab REPATRIATE a satellite pane to the root (coarse inverses round-trip)', () => {
    const s = detached();
    for (const cmd of [
      floatCmd('pane:f', R(3, 4, 100, 90), 2),
      lift('pane:f'),
      stash('pane:f'),
      dock('pane:f', 'cell:b', {}),
    ]) {
      const inv = invertCommand(s, cmd);
      assert.strictEqual(inv.kind, 'replace-layout', `${cmd.kind}: cross-surface move is compound`);
      const after = applyCommand(s, cmd);
      assert.deepStrictEqual(lintLayout(after), [], `${cmd.kind}: lint`);
      assert.strictEqual(ws(after).satellites, undefined, `${cmd.kind}: satellite emptied and vanished`);
      assert.deepStrictEqual(applyCommand(after, inv), s, `${cmd.kind}: round-trip`);
    }
  });

  test('seal p2 HIGH: cell-addressed cross-surface moves CLEAR root focus/maximize (6 variants) — root landings keep them', () => {
    // seed a satellite tree legally, keep a root float + the 2-tab root cell available
    const s0 = boot();
    const base = ws(s0);
    const satTree = { root: { kind: 'leaf', id: 'cell:sat1', group: { members: ['pane:f'], active: 'pane:f' } }, rootOrientation: 'row' };
    const seeded = applyCommand(s0, { kind: 'replace-layout', layout: { ...base, floats: [], satellites: { [CTX_A]: { splitTree: satTree, floats: [], spatial: [], focused: null } } }, scope: STRUCTURAL });
    const moves = [
      ['move-tab', (paneId) => ({ kind: 'move-tab', paneId, toCellId: 'cell:sat1', index: null, makeActive: true, scope: STRUCTURAL })],
      ['dock-as-tab', (paneId) => dock(paneId, 'cell:sat1', {})],
      ['split-with-pane', (paneId) => split('cell:sat1', 'south', 'cell:satN', paneId, null)],
    ];
    for (const [label, mk] of moves) {
      for (const ref of ['set-focused', 'set-maximized']) {
        let s = applyCommand(seeded, { kind: ref, paneId: 'pane:b', scope: STRUCTURAL });
        s = applyCommand(s, mk('pane:b'));
        const w = ws(s);
        assert.strictEqual(ref === 'set-focused' ? w.focused : w.maximized, null, `${label}×${ref}: root ref cleared on satellite landing`);
        assert.deepStrictEqual(lintLayout(s), [], `${label}×${ref}: state stays lint-clean`);
      }
    }
    // control: the same dock onto a ROOT cell keeps the held focus (#8 estate pin)
    let s = applyCommand(seeded, { kind: 'set-focused', paneId: 'pane:b', scope: STRUCTURAL });
    s = applyCommand(s, { kind: 'move-tab', paneId: 'pane:b', toCellId: DEFAULT_CHART_CELL_ID, index: null, makeActive: false, scope: STRUCTURAL });
    assert.strictEqual(ws(s).focused, 'pane:b', 'root-to-root move keeps focus');
  });

  test('seal p5: detaching the ACTIVE middle tab of a 3-member SATELLITE cell re-crowns the POSITIONAL neighbour (not members[0])', () => {
    // 3-member satellite cell, active at index 1 — the re-crown formula
    // members[min(index, len-1)] must pick the positional survivor, not the head.
    const s0 = boot();
    const base = ws(s0);
    const satTree = { root: { kind: 'leaf', id: 'cell:sat1', group: { members: ['pane:f', 'pane:m2', 'pane:m3'], active: 'pane:m2' } }, rootOrientation: 'row' };
    const seeded = applyCommand(s0, { kind: 'replace-layout', layout: {
      ...base, floats: [],
      panes: { ...base.panes, 'pane:m2': REC('m2'), 'pane:m3': REC('m3') },
      satellites: { [CTX_A]: { splitTree: satTree, floats: [], spatial: [], focused: null } },
    }, scope: STRUCTURAL });
    assert.deepStrictEqual(lintLayout(seeded), []);
    const s1 = applyCommand(seeded, detach(seeded, 'pane:m2', CTX_B));
    assert.deepStrictEqual(lintLayout(s1), []);
    const leaf = findLeaf(ws(s1).satellites[CTX_A].splitTree, 'cell:sat1');
    assert.deepStrictEqual(leaf.leaf.group.members, ['pane:f', 'pane:m3']);
    assert.strictEqual(leaf.leaf.group.active, 'pane:m3', 'the positional neighbour at the vacated index is crowned');
  });

  test('seal p5: close-window of a MULTI-LEAF satellite tree lands tree panes in leaves() order (the graved replay-safe order)', () => {
    const s0 = boot();
    const base = ws(s0);
    const twoLeaf = {
      root: { kind: 'branch', children: [
        { weight: 1, node: { kind: 'leaf', id: 'cell:wA', group: { members: ['pane:b'], active: 'pane:b' } } },
        { weight: 1, node: { kind: 'leaf', id: 'cell:wB', group: { members: ['pane:t2', 'pane:t3'], active: 'pane:t2' } } },
      ] },
      rootOrientation: 'row',
    };
    const seeded = applyCommand(s0, { kind: 'replace-layout', layout: {
      ...base,
      panes: { ...base.panes, 'pane:t2': REC('t2'), 'pane:t3': REC('t3') },
      splitTree: (() => { const t = structuredClone(base.splitTree); const lb = findLeaf(t, 'cell:b'); lb.leaf.group.members = ['pane:c2']; lb.leaf.group.active = 'pane:c2'; return t; })(),
      satellites: { [CTX_A]: { splitTree: twoLeaf, floats: [], spatial: [], focused: null } },
    }, scope: STRUCTURAL });
    assert.deepStrictEqual(lintLayout(seeded), []);
    for (const [policy, project] of [
      ['refloat', (st) => ws(st).floats.filter((f) => ['pane:b', 'pane:t2', 'pane:t3'].includes(f.id)).map((f) => f.id)],
      ['stash', (st) => ws(st).stash.slice(0, 3).map((e) => e.id)],
    ]) {
      const out = applyCommand(seeded, closeWin(seeded, CTX_A, policy));
      assert.deepStrictEqual(lintLayout(out), []);
      assert.deepStrictEqual(project(out), ['pane:b', 'pane:t2', 'pane:t3'], `${policy}: leaves() order (cell:wA before cell:wB, tab order inside)`);
    }
  });

  test('close-pane on the last satellite pane: record gone, entry gone', () => {
    const s = detached();
    const after = applyCommand(s, { kind: 'close-pane', paneId: 'pane:f', scope: paneScope('pane:f') });
    assert.deepStrictEqual(lintLayout(after), []);
    assert.strictEqual(ws(after).panes['pane:f'], undefined);
    assert.strictEqual(ws(after).satellites, undefined);
  });

  test('cell commands on a satellite TREE: split into it, set-active-tab, close-cell (last → null tree), fresh-mint collision', () => {
    // seed a satellite tree legally via replace-layout
    const s0 = boot();
    const base = ws(s0);
    const satTree = { root: { kind: 'leaf', id: 'cell:sat1', group: { members: ['pane:f'], active: 'pane:f' } }, rootOrientation: 'row' };
    const s1 = applyCommand(s0, { kind: 'replace-layout', layout: { ...base, floats: [], satellites: { [CTX_A]: { splitTree: satTree, floats: [], spatial: [], focused: null } } }, scope: STRUCTURAL });
    assert.deepStrictEqual(lintLayout(s1), []);
    // split INSIDE the satellite tree (target = satellite cell)
    const s2 = applyCommand(s1, split('cell:sat1', 'south', 'cell:sat2', 'pane:new', REC('n')));
    assert.deepStrictEqual(lintLayout(s2), []);
    const tree2 = ws(s2).satellites[CTX_A].splitTree;
    assert.deepStrictEqual(leaves(tree2).map((l) => l.id), ['cell:sat1', 'cell:sat2'], 'satellite tree grew');
    assert.strictEqual(leaves(ws(s2).splitTree).length, 2, 'root tree untouched');
    // fresh-cell uniqueness is GLOBAL: minting an existing satellite cell id refuses
    assert.strictEqual(tryApplyCommand(s2, split(DEFAULT_CHART_CELL_ID, 'east', 'cell:sat2', 'pane:x', REC('x'))).applied, false);
    // set-active-tab in the satellite (dock a second tab there first)
    const s3 = applyCommand(s2, dock('pane:t2', 'cell:sat1', { paneRecord: REC('t2'), makeActive: true }));
    const s4b = applyCommand(s3, { kind: 'set-active-tab', cellId: 'cell:sat1', paneId: 'pane:f', scope: STRUCTURAL });
    assert.strictEqual(findLeaf(ws(s4b).satellites[CTX_A].splitTree, 'cell:sat1').leaf.group.active, 'pane:f');
    // close-cell inside the satellite — with a LIVE window focus on a member (seal p5 LOW:
    // the focus-clear guard must be witnessed armed, not with focused:null throughout)
    const s4 = applyCommand(s4b, { kind: 'set-focused', paneId: 'pane:f', scope: paneScope('pane:f') });
    assert.strictEqual(ws(s4).satellites[CTX_A].focused, 'pane:f', 'window focus armed before the close');
    const s5 = applyCommand(s4, { kind: 'close-cell', cellId: 'cell:sat1', scope: STRUCTURAL });
    assert.deepStrictEqual(lintLayout(s5), []);
    assert.strictEqual(ws(s5).satellites[CTX_A].focused, null, 'closing the cell of the focused member clears the window focus (no ghost ref)');
    assert.deepStrictEqual(leaves(ws(s5).satellites[CTX_A].splitTree).map((l) => l.id), ['cell:sat2'], 'tree canonicalized');
    // close the LAST satellite cell: tree → null? entry vanishes (no floats/spatial left)
    const s6 = applyCommand(s5, { kind: 'close-cell', cellId: 'cell:sat2', scope: STRUCTURAL });
    assert.deepStrictEqual(lintLayout(s6), []);
    assert.strictEqual(ws(s6).satellites, undefined, 'last cell closed → empty entry vanished (no floor on satellites)');
  });
});

// ── Lint & normalize matrices ─────────────────────────────────────────────────────────────────

describe('S4-2 — lint matrix (satellites)', () => {
  const mk = (satellites, patch = {}) => {
    const s = migrateFromLegacy(null, () => 'u');
    const layout = { ...ws(s), ...patch, satellites };
    return { ...s, workspaces: [{ ...s.workspaces[0], layout }] };
  };
  const FLOAT = { id: 'pane:x', x: 1, y: 2, w: 30, h: 40, z: 1, pinned: false };

  test('seal p24: THE SECOND WINDOW IS ADDRESSED — lens, routed cases, focus and normalize on window B', () => {
    // The satellites record is a KEYED collection, yet no witness ever addressed the SECOND
    // treed window: first-key mutants on locateCell / withHostTree / set-focused /
    // update-spatial survived the FULL CHECK (measured: 6 413 applied commands in the
    // committed batteries, 0.37 % on a 2-satellite state, the lens loop always at key 0).
    // Under those mutants: cell commands on B are REFUSED (« cell unknown »), a split on a
    // taken id becomes blind, withHostTree RAW-THROWS outside tryApplyCommand (the p8 class),
    // set-focused writes A's entry instead of B's. The code is CORRECT — this pins it.
    const s0 = boot();
    const base = ws(s0);
    const treeA = { root: { kind: 'leaf', id: 'cell:winA', group: { members: ['pane:f'], active: 'pane:f' } }, rootOrientation: 'row' };
    const treeB = { root: { kind: 'leaf', id: 'cell:winB', group: { members: ['pane:s', 'pane:w1'], active: 'pane:s' } }, rootOrientation: 'row' };
    const seeded = applyCommand(s0, {
      kind: 'replace-layout',
      layout: { ...base, floats: [], spatial: [],
        panes: { ...base.panes, 'pane:w1': REC('w1'), 'pane:sp2': REC('sp2') },
        satellites: {
          // BOTH windows carry a non-null, DISTINCT focus: with A's prior null, a first-key
          // mutant on the set-focused INVERSE degrades into the always-correct coarse fallback
          // and survives — the priors must differ for the address to be discriminant.
          'ctx-win-a': { splitTree: treeA, floats: [], spatial: [], focused: 'pane:f' },
          'ctx-win-b': { splitTree: treeB, floats: [], spatial: [{ id: 'pane:sp2', ...SPATIAL_POSE }], focused: 'pane:s' },
        } },
      scope: STRUCTURAL,
    });
    assert.deepStrictEqual(lintLayout(seeded), []);
    const A = (st) => ws(st).satellites['ctx-win-a'];
    const B = (st) => ws(st).satellites['ctx-win-b'];

    // 1. LENS + withHostTree: cell commands ADDRESS window B (a first-key lens refuses or raw-throws)
    const act = applyCommand(seeded, { kind: 'set-active-tab', cellId: 'cell:winB', paneId: 'pane:w1', scope: STRUCTURAL });
    assert.strictEqual(findLeaf(B(act).splitTree, 'cell:winB').leaf.group.active, 'pane:w1', 'set-active-tab reached B');
    assert.deepStrictEqual(A(act), A(seeded), 'window A untouched, byte for byte');
    const spl = applyCommand(seeded, { kind: 'split-with-pane', targetCellId: 'cell:winB', direction: 'east', newCellId: 'cell:winB2', paneId: 'pane:n1', paneRecord: REC('n1'), scope: STRUCTURAL });
    assert.strictEqual(locatePane(ws(spl), 'pane:n1').home, 'ctx-win-b', 'split landed INSIDE window B');
    assert.deepStrictEqual(lintLayout(spl), []);
    // MINT freshness sees window B's cells (a blind lens would accept the duplicate)
    assert.strictEqual(tryApplyCommand(seeded, { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:winB', paneId: 'pane:n2', paneRecord: REC('n2'), scope: STRUCTURAL }).applied, false,
      'minting a cellId already living in window B refuses');

    // 2. ROUTED WRITES: set-focused and update-spatial write B's entry, never A's
    const focCmd = { kind: 'set-focused', paneId: 'pane:w1', scope: paneScope('pane:w1') };
    const foc = applyCommand(seeded, focCmd);
    assert.strictEqual(B(foc).focused, 'pane:w1', 'set-focused wrote WINDOW B');
    assert.deepStrictEqual(A(foc), A(seeded), 'window A untouched');
    // and its INVERSE reads WINDOW B's prior (a first-key mutant would read A's — with two
    // distinct non-null priors, the round-trip catches it byte-exactly)
    const invFoc = invertCommand(seeded, focCmd);
    assert.deepStrictEqual(invFoc, { kind: 'set-focused', paneId: 'pane:s', scope: focCmd.scope }, 'the inverse restores B\'s OWN prior');
    assert.deepStrictEqual(applyCommand(foc, invFoc), seeded, 'set-focused round-trip through window B is byte-exact');
    const upd = applyCommand(seeded, { kind: 'update-spatial', paneId: 'pane:sp2', placement: { ...SPATIAL_POSE, zNorm: 0.7 }, scope: paneScope('pane:sp2') });
    assert.strictEqual(B(upd).spatial[0].zNorm, 0.7, 'update-spatial wrote B\'s lane');
    assert.deepStrictEqual(A(upd), A(seeded), 'window A untouched');
    assert.deepStrictEqual(lintLayout(upd), []);

    // 3. p21 ON WINDOW B, asserted DIRECTLY (the undo probe cannot see it — coarse inverses):
    // an intra-B landing keeps B's focus; A keeps its own state byte-for-byte.
    const mv = applyCommand(foc, { kind: 'move-tab', paneId: 'pane:w1', toCellId: 'cell:winB', index: 0, makeActive: true, scope: STRUCTURAL });
    assert.strictEqual(B(mv).focused, 'pane:w1', 'intra-B landing keeps B\'s focus (heldWindowFocus addressed B)');
    assert.deepStrictEqual(A(mv), A(seeded), 'window A untouched');

    // 4. INVERSES on window B: redock round-trip returns the pane to B (a first-key toWindow
    // would send it to A), and the makeActive crown restore names B's cell.
    let s2 = applyCommand(seeded, detach(seeded, 'pane:f', 'ctx-win-b', { rect: R(40, 40), z: 3 }));
    assert.strictEqual(locatePane(ws(s2), 'pane:f').home, 'ctx-win-b', 'fixture: pane:f floats in B');
    const rd = redockFloat('pane:f', { rect: R(2, 2, 80, 60), z: 4 });
    const inv = invertCommand(s2, rd);
    assert.strictEqual(inv.kind, 'detach-pane');
    assert.strictEqual(inv.toWindow, 'ctx-win-b', 'the inverse returns the pane to WINDOW B, not the first key');
    const back = applyCommand(applyCommand(s2, rd), inv);
    assert.deepStrictEqual(back, s2, 'redock round-trip through window B is byte-exact');
    // a ROOT pane docked makeActive into B's cell (satellite movers invert COARSE — the p2
    // bail — so the granular crown-restore path is the ROOT-pane one): the batched restore
    // must name WINDOW B's cell and ITS middle prior, not the first window's.
    const s3 = applyCommand(seeded, { kind: 'set-active-tab', cellId: 'cell:winB', paneId: 'pane:w1', scope: STRUCTURAL });
    // pane:b IS a root pane here (pane:f lives in window A's tree in this seed) — and its
    // origin cell:b keeps a sibling, so moveInverse stays granular.
    const dockB = { kind: 'dock-as-tab', paneId: 'pane:b', toCellId: 'cell:winB', index: 0, makeActive: true, paneRecord: null, scope: STRUCTURAL };
    const invD = invertCommand(s3, dockB);
    assert.strictEqual(invD.kind, 'batch', 'granular + prior-crown restore (root pane, no root refs)');
    assert.deepStrictEqual(invD.commands[1], { kind: 'set-active-tab', cellId: 'cell:winB', paneId: 'pane:w1', scope: STRUCTURAL },
      'the crown restore names WINDOW B\'s cell and its middle prior');
    assert.deepStrictEqual(applyCommand(applyCommand(s3, dockB), invD), s3, 'one-step undo exact on window B');
  });

  test('seal p24: normalize repairs the SECOND workspace too (the p8 bomb in workspaces[1])', () => {
    // The satellite pass of normalizeBootState was only ever witnessed on workspaces[0] —
    // a first-workspace mutant survived the full check, and the p8 lens bomb (ABSENT
    // splitTree container) in a BACKGROUND workspace would ride through boot, raw-throwing
    // at the first routed command after a switch-workspace.
    const s0 = boot();
    const w2 = { ...ws(s0), satellites: { 'ctx-bg': { floats: [{ id: 'pane:bgx', x: 1, y: 1, w: 50, h: 40, z: 1, pinned: false }], spatial: [], focused: null } },
      panes: { ...ws(s0).panes, 'pane:bgx': REC('bgx') } };
    const st = { ...s0, workspaces: [...s0.workspaces, { name: 'BG', thumbRef: null, layout: w2 }] };
    const out = normalizeBootState(st);
    const bg = out.workspaces.find((w) => w.name === 'BG').layout;
    assert.strictEqual(bg.satellites, undefined, 'the bomb entry in workspaces[1] DROPS at boot');
    assert.ok(bg.floats.some((f) => f.id === 'pane:bgx'), 'its pane is rescued in ITS workspace');
    assert.deepStrictEqual(lintLayout(out), []);
  });

  test('seal p23: the routed float cases select BY INDEX on a ≥2-float satellite — the second float is addressable', () => {
    // The satellite arm of move-float/set-float-z/pin-float shares one selection line; an
    // `i === 0` mutant survived every battery because no witness ever addressed a satellite
    // float at index ≥ 1. Under the mutant, moving the SECOND float overwrote the first:
    // lane [b, b], « placed twice » + a recordless pane — and none of these kinds is
    // lint-gated at the hub, so the dirt commits, rebroadcasts and persists.
    const s0 = boot();
    let s = applyCommand(s0, detach(s0, 'pane:f', CTX_A, { rect: R(10, 10), z: 1 }));
    s = applyCommand(s, detach(s, 'pane:s', CTX_A, { rect: R(30, 30), z: 2 }));
    assert.deepStrictEqual(ws(s).satellites[CTX_A].floats.map((f) => f.id), ['pane:f', 'pane:s'], 'fixture: TWO satellite floats');
    const before = ws(s).satellites[CTX_A].floats;
    for (const [label, cmd, probe] of [
      ['move-float', { kind: 'move-float', paneId: 'pane:s', rect: R(99, 88, 120, 100), scope: paneScope('pane:s') }, (f) => f.x === 99],
      ['set-float-z', { kind: 'set-float-z', paneId: 'pane:s', z: 9, scope: paneScope('pane:s') }, (f) => f.z === 9],
      ['pin-float', { kind: 'pin-float', paneId: 'pane:s', pinned: true, scope: paneScope('pane:s') }, (f) => f.pinned === true],
    ]) {
      const after = applyCommand(s, cmd);
      const lane = ws(after).satellites[CTX_A].floats;
      assert.deepStrictEqual(lane.map((f) => f.id), ['pane:f', 'pane:s'], `${label}: identities intact (no [b,b] overwrite)`);
      assert.ok(probe(lane[1]), `${label}: the SECOND float is the one that changed`);
      assert.deepStrictEqual(lane[0], before[0], `${label}: the first float is untouched, byte for byte`);
      assert.deepStrictEqual(lintLayout(after), [], `${label}: clean`);
    }
  });

  test('seal p21 MED: an INTRA-satellite landing keeps the window focus — the mirror of the root #8 estate pin', () => {
    // detachPane's satellite arm clears `sat.focused` unconditionally (right for a departure —
    // the entry may even vanish), but the four landing sites never re-crowned when the pane
    // came back to the SAME surface. The root twin keeps focus through the caller's clearRefs
    // discipline (« dock preserves the held focus »). Measured before the fix: move-tab
    // between two cells of one satellite window ⇒ focused null, lint blind (null is legal),
    // undo coarse (so the one-step probe passed) — a canonical, persisted view-state loss that
    // only the user's eye could see. The mirror oracle that found it had a 4/4 positive
    // control. Four kinds land intra-surface; each is pinned here, plus the S4-4 T2 gesture.
    const seed = () => {
      const s0 = boot();
      const base = ws(s0);
      const satTree = { root: { kind: 'branch', children: [
        { weight: 0.5, node: { kind: 'leaf', id: 'cell:s1', group: { members: ['pane:f', 'pane:s'], active: 'pane:f' } } },
        { weight: 0.5, node: { kind: 'leaf', id: 'cell:s2', group: { members: ['pane:w1'], active: 'pane:w1' } } },
      ] }, rootOrientation: 'row' };
      return applyCommand(s0, {
        kind: 'replace-layout',
        layout: { ...base, floats: [], spatial: [],
          panes: { ...base.panes, 'pane:w1': REC('w1') },
          satellites: { [CTX_A]: { splitTree: satTree, floats: [], spatial: [], focused: 'pane:f' } } },
        scope: STRUCTURAL,
      });
    };
    const focusedOf = (st) => ws(st).satellites[CTX_A].focused;
    const s0 = seed();
    assert.deepStrictEqual(lintLayout(s0), []);
    // 1. move-tab between two cells of the SAME window
    const mv = applyCommand(s0, { kind: 'move-tab', paneId: 'pane:f', toCellId: 'cell:s2', index: null, makeActive: true, scope: STRUCTURAL });
    assert.strictEqual(focusedOf(mv), 'pane:f', 'move-tab intra-satellite keeps the window focus');
    // 2. dock-as-tab (MOVE) within the window
    const dk = applyCommand(s0, dock('pane:f', 'cell:s2', {}));
    assert.strictEqual(focusedOf(dk), 'pane:f', 'dock-as-tab intra-satellite keeps it');
    // 3. split-with-pane (MOVE) targeting a cell of the same window
    const sp = applyCommand(s0, { kind: 'split-with-pane', targetCellId: 'cell:s2', direction: 'east', newCellId: 'cell:s3', paneId: 'pane:f', paneRecord: null, scope: STRUCTURAL });
    assert.strictEqual(focusedOf(sp), 'pane:f', 'split-with-pane intra-satellite keeps it');
    // 4. detach-pane to MY OWN window — the very gesture S4-4 (T2) graves
    const dt = applyCommand(s0, { kind: 'detach-pane', paneId: 'pane:f', toWindow: CTX_A, rect: R(5, 5, 200, 150), z: 1, index: null,
      from: { kind: 'cell', cellId: 'cell:s1', index: 0, wasActive: true }, scope: STRUCTURAL });
    assert.strictEqual(focusedOf(dt), 'pane:f', 'detach to my own window keeps it (T2)');
    for (const [label, st] of [['move-tab', mv], ['dock', dk], ['split', sp], ['detach-self', dt]]) {
      assert.deepStrictEqual(lintLayout(st), [], `${label}: clean`);
    }
    // CONTROLS — the clear still stands where it must:
    // a CROSS-surface departure loses the origin window's focus (the pane left it)
    const cross = applyCommand(s0, { kind: 'detach-pane', paneId: 'pane:f', toWindow: CTX_B, rect: R(5, 5, 200, 150), z: 1, index: null,
      from: { kind: 'cell', cellId: 'cell:s1', index: 0, wasActive: true }, scope: STRUCTURAL });
    assert.strictEqual(focusedOf(cross), null, 'a cross-surface departure clears the origin focus');
    // a NON-focused pane moving intra-surface does not steal the crown
    const other = applyCommand(s0, { kind: 'move-tab', paneId: 'pane:s', toCellId: 'cell:s2', index: null, makeActive: true, scope: STRUCTURAL });
    assert.strictEqual(focusedOf(other), 'pane:f', 'an unfocused mover never gains the focus');
  });

  test('seal p18: close-cell on a satellite keeps a focus that lives ELSEWHERE in the same window', () => {
    // Found by mechanical mutation, not by hand: `focused !== null && members.includes(focused)`
    // with `&&` → `||` survived every battery. Case analysis: focus null ⇒ same; focus IN the
    // closed cell ⇒ same; focus OUTSIDE it ⇒ the mutant CLEARS the window's focus although the
    // focused pane was never touched. Invisible to the lint (a null focus is legal) and to the
    // undo (the inverse is coarse) — visible only to the user, whose focus ring vanishes.
    const s0 = boot();
    const base = ws(s0);
    const satTree = { root: { kind: 'branch', children: [
      { weight: 0.5, node: { kind: 'leaf', id: 'cell:sA', group: { members: ['pane:f'], active: 'pane:f' } } },
      { weight: 0.5, node: { kind: 'leaf', id: 'cell:sB', group: { members: ['pane:s'], active: 'pane:s' } } },
    ] }, rootOrientation: 'row' };
    const seeded = applyCommand(s0, {
      kind: 'replace-layout',
      layout: { ...base, floats: [], spatial: [], satellites: { [CTX_A]: { splitTree: satTree, floats: [], spatial: [], focused: 'pane:f' } } },
      scope: STRUCTURAL,
    });
    assert.deepStrictEqual(lintLayout(seeded), []);
    // close the cell that does NOT hold the focus
    const after = applyCommand(seeded, { kind: 'close-cell', cellId: 'cell:sB', scope: STRUCTURAL });
    assert.deepStrictEqual(lintLayout(after), []);
    assert.strictEqual(ws(after).satellites[CTX_A].focused, 'pane:f', 'the focus stays on the untouched pane');
    // CONTROL: closing the cell that DOES hold it clears the focus (the guard is not vacuous)
    const cleared = applyCommand(seeded, { kind: 'close-cell', cellId: 'cell:sA', scope: STRUCTURAL });
    assert.strictEqual(cleared.workspaces.find((w) => w.name === cleared.activeWorkspace).layout.satellites[CTX_A].focused, null,
      'closing the cell that HOLDS the focus clears it');
  });

  test('seal p19 HIGH: a wire-supplied `id` inside the pose payload CANNOT overwrite the pane identity', () => {
    // `sanitizeSpatialPose` spreads the WIRE payload whole, and the door validates the declared
    // members while TOLERATING extra keys (correct — forward-compat). But `id` is an OMITTED
    // member of the payload type, so it is never validated: with the spread AFTER the id, a
    // peer's frame REPLACED the pane's identity in the lane. Measured on the real hub before
    // the fix: the frame passes the door, COMMITS, is rebroadcast and journaled — an id of
    // '__proto__' then makes the lint blind (the seal-p3 lie) and the hydration door refuse
    // the welcome in EVERY window, surviving a reboot; a real id puts the SAME pane on two
    // surfaces and makes the gesture non-undoable. The identity now goes LAST, everywhere.
    const s0 = boot();
    const base = ws(s0);
    const seeded = applyCommand(s0, {
      kind: 'replace-layout',
      layout: { ...base, satellites: { [CTX_A]: { splitTree: null, floats: [], spatial: [{ id: 'pane:s', ...SPATIAL_POSE }], focused: null } }, spatial: [] },
      scope: STRUCTURAL,
    });
    assert.deepStrictEqual(lintLayout(seeded), []);
    for (const injected of ['__proto__', 'pane:b', 'constructor', 'pane:brand-new']) {
      // update-spatial on a SATELLITE pane
      const sat = applyCommand(seeded, { kind: 'update-spatial', paneId: 'pane:s', placement: { id: injected, ...SPATIAL_POSE, zNorm: 0.7 }, scope: paneScope('pane:s') });
      assert.deepStrictEqual(ws(sat).satellites[CTX_A].spatial.map((p) => p.id), ['pane:s'], `satellite: '${injected}' must not become the identity`);
      assert.strictEqual(ws(sat).satellites[CTX_A].spatial[0].zNorm, 0.7, 'the POSE still applies');
      assert.deepStrictEqual(lintLayout(sat), [], `satellite '${injected}': no orphan, no double placement`);
      // lift-spatial MINT (the same literal order, and the record is created here)
      const mint = applyCommand(seeded, { kind: 'lift-spatial', paneId: 'pane:fresh', placement: { id: injected, ...SPATIAL_POSE }, paneRecord: REC('fr'), index: null, scope: paneScope('pane:fresh') });
      assert.deepStrictEqual(ws(mint).spatial.map((p) => p.id), ['pane:fresh'], `mint: '${injected}' must not become the identity`);
      assert.deepStrictEqual(lintLayout(mint), [], `mint '${injected}': clean`);
    }
    // update-spatial on a ROOT pane (the third site)
    const root = applyCommand(boot(), { kind: 'update-spatial', paneId: 'pane:s', placement: { id: '__proto__', ...SPATIAL_POSE, zNorm: -0.3 }, scope: paneScope('pane:s') });
    assert.deepStrictEqual(ws(root).spatial.map((p) => p.id), ['pane:s'], 'root: the identity is authoritative');
    assert.deepStrictEqual(lintLayout(root), []);
  });

  test('seal p18: the inverse of update-spatial is GRANULAR (it restores the prior pose, not the whole layout)', () => {
    // The three mutations of this arm's guard survived, because they all force the coarse
    // replace-layout fallback — which is always CORRECT, so nothing proved the inverse is
    // exact. The graved contract enumerates which inverses are exact; this one was unpinned.
    const s0 = boot();
    const inv = invertCommand(s0, { kind: 'update-spatial', paneId: 'pane:s', placement: { ...SPATIAL_POSE, zNorm: 0.8 }, scope: paneScope('pane:s') });
    assert.strictEqual(inv.kind, 'update-spatial', 'granular, not replace-layout');
    assert.strictEqual(inv.placement.zNorm, SPATIAL_POSE.zNorm, 'it carries the pose from BEFORE');
    const after = applyCommand(s0, { kind: 'update-spatial', paneId: 'pane:s', placement: { ...SPATIAL_POSE, zNorm: 0.8 }, scope: paneScope('pane:s') });
    assert.deepStrictEqual(applyCommand(after, inv), s0, 'one-step undo is exact');
    // an UNKNOWN or non-spatial pane falls back to coarse (the guard's other arm)
    assert.strictEqual(invertCommand(s0, { kind: 'update-spatial', paneId: 'pane:nope', placement: SPATIAL_POSE, scope: paneScope('pane:nope') }).kind, 'replace-layout');
    assert.strictEqual(invertCommand(s0, { kind: 'update-spatial', paneId: 'pane:b', placement: SPATIAL_POSE, scope: paneScope('pane:b') }).kind, 'replace-layout',
      'a DOCKED pane is not spatial — coarse');
  });

  test('seal p18: the inverse of set-focused on an UNKNOWN pane never throws', () => {
    // `loc !== null && loc.home !== 'root'` with `&&` → `||` survived: no witness computed
    // this inverse for a pane that does not exist, so the null dereference was never reached.
    // Real path: a peer closed the pane between the dispatch and the inverse computation.
    const s0 = boot();
    let inv = null;
    assert.doesNotThrow(() => { inv = invertCommand(s0, { kind: 'set-focused', paneId: 'pane:vanished', scope: paneScope('pane:vanished') }); });
    assert.ok(inv !== null && typeof inv.kind === 'string', 'an inverse is produced');
  });

  test('seal p12: the MINT freshness guard sees satellite residents (records are GLOBAL to the workspace)', () => {
    // The guard reads `ws.panes` — GLOBAL to the workspace — so an id living in a satellite is
    // NOT fresh. Reverting it to the pre-S4-2 truth (`placementOf`, i.e. the ROOT surface only)
    // survived 751 tests. It is load-bearing: none of the five mint kinds is lint-gated at the
    // hub, so a peer minting an id resident in a satellite would place it a SECOND time at the
    // root — « placed twice » — while OVERWRITING its pane record, with no door in the way.
    const s0 = boot();
    const base = ws(s0);
    const seeded = applyCommand(s0, {
      kind: 'replace-layout',
      layout: {
        ...base, floats: [], spatial: [],
        satellites: { [CTX_A]: {
          splitTree: { root: { kind: 'leaf', id: 'cell:sat1', group: { members: ['pane:f'], active: 'pane:f' } }, rootOrientation: 'row' },
          floats: [{ id: 'pane:f2', x: 1, y: 1, w: 90, h: 70, z: 1, pinned: false }],
          spatial: [{ id: 'pane:s', ...SPATIAL_POSE }],
          focused: null,
        } },
        panes: { ...base.panes, 'pane:f2': REC('w2') },
      },
      scope: STRUCTURAL,
    });
    assert.deepStrictEqual(lintLayout(seeded), []);
    // one resident per satellite lane × every kind that MINTS
    for (const resident of ['pane:f', 'pane:f2', 'pane:s']) {
      const mints = [
        ['split-with-pane', split(DEFAULT_CHART_CELL_ID, 'east', `cell:new-${resident}`, resident)],
        ['dock-as-tab', dock(resident, DEFAULT_CHART_CELL_ID, { paneRecord: REC('x') })],
        ['float-pane', floatCmd(resident, R(1, 1, 50, 50), 9, { paneRecord: REC('x') })],
        ['lift-spatial', lift(resident, { paneRecord: REC('x') })],
        ['wrap-root-with-pane', { kind: 'wrap-root-with-pane', side: 'start', newCellId: `cell:wrap-${resident}`, paneId: resident, paneRecord: REC('x'), scope: STRUCTURAL }],
      ];
      for (const [label, cmd] of mints) {
        const r = tryApplyCommand(seeded, cmd);
        assert.strictEqual(r.applied, false, `${label} minting '${resident}': a satellite resident is NOT a fresh id`);
        assert.strictEqual(r.state, seeded, `${label} minting '${resident}': refused means untouched`);
      }
    }
  });

  test('seal p12: satellite SUBTREES are linted by the SAME laws as the root tree', () => {
    // The satellite `lintTree` pass had no witness (replacing it by a no-op survived 751
    // tests) while its ROOT twin was red. It matters because the wire doors are purely
    // STRUCTURAL — isSplitNode accepts an empty `members` and an `active` that is NOT a
    // member — and lintLayout is the hub's ONLY net for verbatim-payload kinds. Without this
    // pass, a peer's replace-layout carrying a malformed satellite tree becomes canonical,
    // is broadcast and journaled.
    const leaf = (id, members, active) => ({ kind: 'leaf', id, group: { members, active } });
    const sat = (root) => ({ [CTX_A]: { splitTree: { root, rootOrientation: 'row' }, floats: [], spatial: [], focused: null } });
    const REC1 = { 'pane:m1': REC(), 'pane:m2': REC() };
    const cases = [
      ['active hors members', leaf('cell:s1', ['pane:m1'], 'pane:m2')],
      ['members vide', leaf('cell:s1', [], 'pane:m1')],
      ['membre dupliqué', leaf('cell:s1', ['pane:m1', 'pane:m1'], 'pane:m1')],
      ['branche mono-enfant', { kind: 'branch', children: [{ weight: 1, node: leaf('cell:s1', ['pane:m1'], 'pane:m1') }] }],
      ['poids total nul', { kind: 'branch', children: [
        { weight: 0, node: leaf('cell:s1', ['pane:m1'], 'pane:m1') },
        { weight: 0, node: leaf('cell:s2', ['pane:m2'], 'pane:m2') }] }],
      ['cellId dupliqué INTERNE', { kind: 'branch', children: [
        { weight: 0.5, node: leaf('cell:dup', ['pane:m1'], 'pane:m1') },
        { weight: 0.5, node: leaf('cell:dup', ['pane:m2'], 'pane:m2') }] }],
    ];
    for (const [label, root] of cases) {
      const violations = lintLayout(mk(sat(root), { panes: { ...REC1, [DEFAULT_CHART_PANE_ID]: REC('chartView') } }));
      assert.ok(violations.some((v) => v.includes(`satellite '${CTX_A}'`)), `${label}: reported under the satellite tag — got ${JSON.stringify(violations)}`);
    }
  });

  test('global uniqueness: a pane on root AND a satellite reports placed twice', () => {
    const s = mk({ [CTX_A]: { splitTree: null, floats: [{ ...FLOAT, id: DEFAULT_CHART_PANE_ID }], spatial: [], focused: null } });
    assert.ok(lintLayout(s).some((v) => v.includes('placed twice')), lintLayout(s).join(' | '));
  });

  test('ghost entry, reserved key, malformed lanes, off-window focus, recordless satellite pane', () => {
    const ghost = mk({ [CTX_A]: { splitTree: null, floats: [], spatial: [], focused: null } });
    assert.ok(lintLayout(ghost).some((v) => v.includes('ghost window')));
    const rootKey = mk({ root: { splitTree: null, floats: [FLOAT], spatial: [], focused: null } }, { panes: { [DEFAULT_CHART_PANE_ID]: REC(), 'pane:x': REC() } });
    assert.ok(lintLayout(rootKey).some((v) => v.includes('reserved key')));
    const badLanes = mk({ [CTX_A]: { splitTree: null, floats: {}, spatial: [], focused: null } });
    assert.ok(lintLayout(badLanes).some((v) => v.includes('malformed lanes')));
    const offFocus = mk({ [CTX_A]: { splitTree: null, floats: [FLOAT], spatial: [], focused: 'pane:elsewhere' } }, { panes: { [DEFAULT_CHART_PANE_ID]: REC(), 'pane:x': REC() } });
    assert.ok(lintLayout(offFocus).some((v) => v.includes('not placed in this window')));
    const noRecord = mk({ [CTX_A]: { splitTree: null, floats: [FLOAT], spatial: [], focused: null } });
    assert.ok(lintLayout(noRecord).some((v) => v.includes("pane 'pane:x' placed") && v.includes('no record')));
  });

  test('seal p1 LOW: a cellId duplicated across surfaces is a lint violation (root+satellite AND satellite+satellite)', () => {
    const TREE = (cellId, paneId) => ({ root: { kind: 'leaf', id: cellId, group: { members: [paneId], active: paneId } }, rootOrientation: 'row' });
    const panes = { [DEFAULT_CHART_PANE_ID]: REC(), 'pane:a': REC(), 'pane:b2': REC() };
    // root owns 'cell:main' (migrated default) — forge a satellite tree reusing it
    const vsRoot = mk({ [CTX_A]: { splitTree: TREE('cell:main', 'pane:a'), floats: [], spatial: [], focused: null } }, { panes: { [DEFAULT_CHART_PANE_ID]: REC(), 'pane:a': REC() } });
    assert.ok(lintLayout(vsRoot).some((v) => v.includes("cell 'cell:main' duplicated across surfaces")), lintLayout(vsRoot).join(' | '));
    const vsSat = mk({
      [CTX_A]: { splitTree: TREE('cell:dup', 'pane:a'), floats: [], spatial: [], focused: null },
      [CTX_B]: { splitTree: TREE('cell:dup', 'pane:b2'), floats: [], spatial: [], focused: null },
    }, { panes });
    assert.ok(lintLayout(vsSat).some((v) => v.includes("cell 'cell:dup' duplicated across surfaces")), lintLayout(vsSat).join(' | '));
  });

  test('root refs must not name satellite panes; satellite spatial poses run the same oracle', () => {
    const base = { splitTree: null, floats: [FLOAT], spatial: [], focused: null };
    const panes = { [DEFAULT_CHART_PANE_ID]: REC(), 'pane:x': REC() };
    const focusedBad = mk({ [CTX_A]: base }, { panes, focused: 'pane:x' });
    assert.ok(lintLayout(focusedBad).some((v) => v.includes('names a satellite pane')));
    const maxBad = mk({ [CTX_A]: base }, { panes, maximized: 'pane:x' });
    assert.ok(lintLayout(maxBad).some((v) => v.includes('names a satellite pane')));
    const badPose = mk({ [CTX_A]: { splitTree: null, floats: [], spatial: [{ id: 'pane:x', ...SPATIAL_POSE, zNorm: Number.NaN }], focused: null } }, { panes });
    assert.ok(lintLayout(badPose).some((v) => v.includes('non-finite or incoherent pose')));
    // seal p13: the pose oracle has THREE arms and only the first was witnessed — the two
    // RANGE arms were removable without a single test reddening. They are the ONLY filter for
    // these values: both doors accept them (measured), and normalize v1 is containers-only by
    // the graved (g) decision — and it is this lint that gates verbatim-payload kinds at the hub.
    const outOfRange = mk({ [CTX_A]: { splitTree: null, floats: [], spatial: [{ id: 'pane:x', ...SPATIAL_POSE, zNorm: 5 }], focused: null } }, { panes });
    assert.ok(lintLayout(outOfRange).some((v) => v.includes('zNorm 5 out of')), `zNorm hors bornes rapporté — got ${JSON.stringify(lintLayout(outOfRange))}`);
    const fracOut = mk({ [CTX_A]: { splitTree: null, floats: [], spatial: [{ id: 'pane:x', ...SPATIAL_POSE, anchor: { kind: 'viewport', cellFracX: 42, cellFracY: 0.5 } }], focused: null } }, { panes });
    assert.ok(lintLayout(fracOut).some((v) => v.includes('cellFrac out of')), `cellFrac hors bornes rapporté — got ${JSON.stringify(lintLayout(fracOut))}`);
  });
});

describe('S4-2 — normalizeSatelliteContainers (drop + rescue, never throw)', () => {
  const mk = (satellites, patch = {}) => {
    const s = migrateFromLegacy(null, () => 'u');
    const layout = { ...ws(s), ...patch, ...(satellites === undefined ? {} : { satellites }) };
    return { ...s, workspaces: [{ ...s.workspaces[0], layout }] };
  };

  test('same reference when clean (absent field, or a sound populated record)', () => {
    const clean = mk(undefined);
    assert.strictEqual(normalizeSatelliteContainers(clean), clean);
    const sound = mk({ [CTX_A]: { splitTree: null, floats: [{ id: 'pane:x', x: 1, y: 2, w: 3, h: 4, z: 1, pinned: false }], spatial: [], focused: null } }, { panes: { [DEFAULT_CHART_PANE_ID]: { type: 'chartView', contentRef: 'main', linkGroup: null, alwaysSolid: false }, 'pane:x': REC() } });
    assert.strictEqual(normalizeSatelliteContainers(sound), sound);
  });

  test('garbage field drops; unsound/reserved/ghost entries drop with readable ids RESCUED to a root cascade', () => {
    const noRec = normalizeSatelliteContainers(mk([1, 2, 3]));
    assert.strictEqual(ws(noRec).satellites, undefined, 'array-as-record dropped whole');
    const mixed = mk({
      [CTX_A]: { splitTree: null, floats: [{ id: 'pane:ok', x: 1, y: 2, w: 3, h: 4, z: 2, pinned: false }], spatial: [], focused: null },
      [CTX_B]: { splitTree: 'garbage', floats: [{ id: 'pane:r1', x: 0, y: 0, w: 1, h: 1, z: 1, pinned: false }], spatial: [{ id: 'pane:r2', ...SPATIAL_POSE }], focused: null },
      root: { splitTree: null, floats: [{ id: 'pane:r3', x: 0, y: 0, w: 1, h: 1, z: 9, pinned: false }], spatial: [], focused: null },
      ghost: { splitTree: null, floats: [], spatial: [], focused: null },
    }, { floats: [{ id: 'pane:base', x: 0, y: 0, w: 5, h: 5, z: 10, pinned: false }] });
    const out = normalizeSatelliteContainers(mixed);
    assert.deepStrictEqual(Object.keys(ws(out).satellites), [CTX_A], 'only the sound non-reserved entry survives');
    const ids = ws(out).floats.map((f) => f.id);
    assert.deepStrictEqual(ids.slice(0, 1), ['pane:base'], 'existing root floats untouched');
    assert.deepStrictEqual([...ids.slice(1)].sort(), ['pane:r1', 'pane:r2', 'pane:r3'], 'every readable id rescued (ghost had none)');
    const zs = ws(out).floats.map((f) => f.z);
    assert.ok(zs.slice(1).every((z) => z > 10), 'cascade stacks above the root topZ');
    assert.ok(!ids.includes('pane:ok'), 'surviving satellite panes are NOT duplicated');
    // idempotent
    assert.strictEqual(normalizeSatelliteContainers(out), out);
  });

  test("seal S4-3 pass-1 HIGH: the repair is AT LEAST AS WIDE as the door's refusal — the '' key is repaired like 'root', or hydration deadlocks forever", () => {
    // MEASURED before the fix (the one gap between the twins): satellites[''] — mintable
    // pre-S8 and re-minted at each boot by the journal replay (tryApplyCommand has no wire
    // door) — rode the same-reference path through normalize, the welcome carried it, and
    // isLayoutStateShaped (the S8 accord) made EVERY window refuse hydration: silent return
    // at the client, local gestures buffered for life, on every reload. The repair list must
    // mirror isWindowCtxId: whatever the door refuses, the repair drops (+ rescue).
    const SAT_X = { splitTree: null, floats: [{ id: 'pane:x', x: 1, y: 2, w: 30, h: 40, z: 1, pinned: false }], spatial: [], focused: null };
    const table = [
      [CTX_A, 1, true],          // positive control: a sound non-reserved entry survives
      ['root', 0, true],         // lens-reserved: dropped + rescued
      ['toString', 0, true],     // prototype name: dropped + rescued
      ['', 0, true],             // THE S8 KEY: dropped + rescued (was KEPT before the fix)
    ];
    for (const [key, keptCount, doorAfter] of table) {
      const st = mk({ [key]: SAT_X }, { panes: { [DEFAULT_CHART_PANE_ID]: REC('chartView'), 'pane:x': REC() } });
      const out = normalizeBootState(st);
      const kept = Object.keys(ws(out).satellites ?? {});
      assert.strictEqual(kept.length, keptCount, `key ${JSON.stringify(key)}: kept ${JSON.stringify(kept)}`);
      assert.strictEqual(isLayoutStateShaped(out), doorAfter, `key ${JSON.stringify(key)}: the post-normalize state passes the STATE door — the hub never serves what every window refuses`);
      if (keptCount === 0) {
        assert.ok(ws(out).floats.some((f) => f.id === 'pane:x'), `key ${JSON.stringify(key)}: the pane is RESCUED to a root float, never lost`);
      }
      assert.strictEqual(normalizeBootState(out), out, `key ${JSON.stringify(key)}: idempotent`);
    }
  });

  test('seal p6 MED: the sound-gate is witnessed PER LANE — every malformed container lane drops (ids rescued) and the boot seam never throws', () => {
    // Each lane exercises ONE discriminant of the gate (splitTree.root, floats array,
    // spatial array, focused string). A mutant accepting the lane either KEEPS the entry
    // (drop assert reds) or reintroduces the p1-HIGH throw at the kept-occupied scan
    // (doesNotThrow reds) — the exact boundary the gate guarantees: kept ⇒ iterable lanes.
    const goodFloat = (id) => ({ id, x: 1, y: 1, w: 2, h: 2, z: 1, pinned: false });
    const lanes = [
      ['tree-without-root', { splitTree: {}, floats: [goodFloat('pane:x1')], spatial: [], focused: null }, 'pane:x1'],
      ['floats-non-array', { splitTree: null, floats: 5, spatial: [{ id: 'pane:x2', ...SPATIAL_POSE }], focused: null }, 'pane:x2'],
      ['spatial-non-array', { splitTree: null, floats: [goodFloat('pane:x3')], spatial: 5, focused: null }, 'pane:x3'],
      ['focused-non-string', { splitTree: null, floats: [goodFloat('pane:x4')], spatial: [], focused: 42 }, 'pane:x4'],
      // seal p8: the splitTree KEY ABSENT — the 5th discriminant, and the only one whose
      // survival is silent (see the dedicated witness below).
      ['splitTree-container-ABSENT', { floats: [goodFloat('pane:x5')], spatial: [], focused: null }, 'pane:x5'],
    ];
    for (const [label, entry, rescueId] of lanes) {
      const s = mk({
        [CTX_A]: entry,
        [CTX_B]: { splitTree: 'garbage', floats: [], spatial: [], focused: null },   // dropping sibling forces `changed`
      });
      let out = null;
      assert.doesNotThrow(() => { out = normalizeSatelliteContainers(s); }, `${label}: total means total`);
      assert.strictEqual(ws(out).satellites, undefined, `${label}: the malformed-lane entry DROPS`);
      assert.ok(ws(out).floats.some((f) => f.id === rescueId), `${label}: its readable ids rescued to the root cascade`);
      assert.doesNotThrow(() => normalizeBootState(s), `${label}: the REAL boot seam swallows it (no writer-lock leak)`);
    }
  });

  test('seal p8 MED: an ABSENT splitTree container is a LENS BOMB — dropped by the gate, SEEN by the lint, never a silent freeze', () => {
    // The one unsound container that used to ride through (a `?? null` coerced it to a
    // "sound null"): EVERY consumer tests `splitTree !== null`, so `undefined` reached the
    // tree walk and RAW-THREW — outside tryApplyCommand, so the hub answered `reject` to
    // every submit forever (a frozen space whose snapshot re-persists the poison) and no
    // client could hydrate. Disk bytes only: the wire door refuses the shape upstream.
    const bomb = { floats: [{ id: 'pane:x', x: 10, y: 10, w: 320, h: 240, z: 1, pinned: false }], spatial: [], focused: null };
    const s = mk({ [CTX_A]: bomb }, { panes: { [DEFAULT_CHART_PANE_ID]: { type: 'chartView', contentRef: 'main', linkGroup: null, alwaysSolid: false }, 'pane:x': REC() } });
    // 1. THE ORACLE SEES IT — a blind lint would bless a state whose every routed command throws.
    assert.ok(lintLayout(s).some((v) => v.includes('missing splitTree container')), 'the lint reports the missing container');
    // 2. THE BOOT GATE DROPS IT, the pane is rescued (never orphaned — the FancyZones law).
    const out = normalizeBootState(s);
    assert.strictEqual(ws(out).satellites, undefined, 'the bomb entry DROPS (not kept as an undefined riding every `!== null` test)');
    assert.ok(ws(out).floats.some((f) => f.id === 'pane:x'), 'its pane is rescued to the root cascade');
    assert.deepStrictEqual(lintLayout(out), [], 'the repaired state is clean');
    // 3. THE CONSEQUENCE — routed commands no longer raw-throw past the reducer's refusal path.
    for (const cmd of [
      { kind: 'set-focused', paneId: 'pane:x', scope: paneScope('pane:x') },
      { kind: 'move-float', paneId: 'pane:x', rect: R(50, 50, 100, 90), scope: paneScope('pane:x') },
      { kind: 'close-pane', paneId: 'pane:x', scope: paneScope('pane:x') },
    ]) assert.doesNotThrow(() => tryApplyCommand(out, cmd), `${cmd.kind}: the lens has no undefined tree left to walk`);
  });

  test('rescue never duplicates an id already placed elsewhere (occupied discipline)', () => {
    const dup = mk({
      [CTX_B]: { splitTree: 'garbage', floats: [{ id: 'pane:already', x: 0, y: 0, w: 1, h: 1, z: 1, pinned: false }], spatial: [], focused: null },
    }, { floats: [{ id: 'pane:already', x: 7, y: 7, w: 7, h: 7, z: 7, pinned: false }] });
    const out = normalizeSatelliteContainers(dup);
    assert.deepStrictEqual(ws(out).floats.map((f) => f.id), ['pane:already'], 'no duplicate minted');
    assert.strictEqual(ws(out).floats[0].x, 7, 'the real placement is the survivor');
  });

  test('seal p1 S1: a rescued id colliding with a KEPT satellite pane is not duplicated (kept occupancy counts)', () => {
    // CTX_A survives (sound containers) and OWNS pane:dup; CTX_B is unsound but its float
    // lane names the SAME id — the rescue must see the kept satellite as occupancy.
    const s = mk({
      [CTX_A]: { splitTree: null, floats: [{ id: 'pane:dup', x: 1, y: 1, w: 2, h: 2, z: 1, pinned: false }], spatial: [], focused: null },
      [CTX_B]: { splitTree: 'garbage', floats: [{ id: 'pane:dup', x: 9, y: 9, w: 9, h: 9, z: 9, pinned: false }], spatial: [], focused: null },
    });
    const out = normalizeSatelliteContainers(s);
    assert.deepStrictEqual(Object.keys(ws(out).satellites), [CTX_A], 'sound entry kept');
    assert.deepStrictEqual(ws(out).floats, ws(mk(undefined)).floats, 'NOTHING refloated: the kept satellite already places the id');
  });

  test('seal S4-3 p6 LOW: a rescued id already living in a ROOT CELL is NOT refloated (the root-tree occupied arm, twin of the kept-satellite witness)', () => {
    // Control-positive measured: without the root-tree arm of `occupied`, the id rode into
    // the float lane ⇒ a door-OK output carrying « pane placed twice (cell and float) » —
    // permanent lint dirt minted by the REPAIR itself. The default root cell already owns
    // DEFAULT_CHART_PANE_ID; the unsound entry names the same id in its float lane.
    const s = mk({
      [CTX_B]: { splitTree: 'garbage', floats: [{ id: DEFAULT_CHART_PANE_ID, x: 9, y: 9, w: 9, h: 9, z: 9, pinned: false }], spatial: [], focused: null },
    });
    const out = normalizeSatelliteContainers(s);
    assert.strictEqual(ws(out).satellites, undefined, 'the unsound entry dropped (record left empty ⇒ absent)');
    assert.ok(!ws(out).floats.some((f) => f.id === DEFAULT_CHART_PANE_ID), 'NOT refloated: the root cell already places the id');
  });

  test('seal p18: the COMPOSITION of normalizeBootState is pinned (spatial-root THEN satellite-containers)', () => {
    // Named « non-witnessed » by p10 and re-classed « observable, not inobservable » by p12,
    // then re-named by p17 — a ruling that keeps coming back because nothing pins it. On a
    // state carrying BOTH an unsound satellite (rescue) and a non-finite root pose (demotion),
    // the two passes see each other: the composition order decides the floats array order and
    // the z values. Pinning it stops the re-litigation and freezes a deterministic repair.
    const st = mk({ ctxRot: { splitTree: 'garbage', floats: [{ id: 'pane:resc', x: 0, y: 0, w: 1, h: 1, z: 1, pinned: false }], spatial: [], focused: null } },
      { panes: { [DEFAULT_CHART_PANE_ID]: { type: 'chartView', contentRef: 'main', linkGroup: null, alwaysSolid: false }, 'pane:resc': REC(), 'pane:bad': REC() },
        spatial: [{ id: 'pane:bad', ...SPATIAL_POSE, zNorm: Number.NaN }] });
    const out = normalizeBootState(st);
    const floats = ws(out).floats.map((f) => f.id);
    assert.deepStrictEqual(floats, ['pane:resc', 'pane:bad'],
      'rescue first (satellite containers), then the demoted root pose — the graved composition');
    assert.deepStrictEqual(lintLayout(out), [], 'the repaired state is clean either way');
  });

  test('seal p18: a satellites field that is NOT a record is reported by the lint', () => {
    // Named removable-without-reddening by p13. Reachable from disk bytes, and the lint is the
    // hub's only net for verbatim-payload kinds — so the message must exist and be produced.
    for (const bad of [[1, 2, 3], 'garbage', 42, null]) {
      const violations = lintLayout(mk(bad));
      assert.ok(violations.some((v) => v.includes('malformed container')), `${JSON.stringify(bad)} → ${JSON.stringify(violations)}`);
    }
  });

  test('seal p1 S2 (totality) × R29-F2: rotten-ELEMENT entries DROP + rescue — never throws, and the output passes the door', () => {
    // R29-F2 (ruling owner 2026-07-26): the « containers-only, kept rides byte-identical »
    // law this witness pinned is SUPERSEDED — the S8 accord made isLayoutStateShaped the
    // hydration door, so a kept rotten-element entry was SERVED then refused by every
    // window, forever (fixed point). The totality intent STANDS, strengthened: never
    // throws (a throw here leaks the boot writer lock), and the repaired output is
    // door-true — safe ids rescued, unsafe/unreadable ones dropped as noise.
    const rottenFloats = { splitTree: null, floats: [null, { id: 'pane:ok2', x: 1, y: 1, w: 2, h: 2, z: 1, pinned: false }, { noId: true }], spatial: [null], focused: null };
    const rottenTree = { splitTree: { root: 42 }, floats: [], spatial: [], focused: null };
    const s = mk({
      [CTX_A]: rottenFloats,
      'ctx-rotten-tree': rottenTree,
      [CTX_B]: { splitTree: 'garbage', floats: [{ id: 'pane:r9', x: 0, y: 0, w: 1, h: 1, z: 1, pinned: false }], spatial: [], focused: null },
    });
    let out = null;
    assert.doesNotThrow(() => { out = normalizeSatelliteContainers(s); }, 'total means total (a throw here leaks the boot writer lock)');
    assert.strictEqual(ws(out).satellites, undefined, 'all three entries are door-refused — dropped, and the emptied field drops with them');
    assert.ok(ws(out).floats.some((f) => f.id === 'pane:ok2'), 'the rotten-lane sibling\'s SAFE id is rescued');
    assert.ok(ws(out).floats.some((f) => f.id === 'pane:r9'), 'the dropped sibling\'s readable id still rescued');
    const booted = normalizeBootState(s);
    assert.ok(isLayoutStateShaped(booted), 'the REAL seam (normalizeBootState) emits a door-true state');
    assert.strictEqual(normalizeBootState(booted), booted, 'fixed point');
  });
});

// ── Dedicated seeded fuzz (satellite vocabulary, full unwind) ─────────────────────────────────

describe('S4-2 — seeded fuzz (5 × 120 ops incl. window commands, invert-unwind to initial)', () => {
  test('every random valid command lints clean and the reversed inverses land on the EXACT initial state', () => {
    let detachApplied = 0, redockApplied = 0, closeApplied = 0, staleDropped = 0;
    for (let seed = 1; seed <= 5; seed++) {
      const rand = lcg(seed * 733);
      let s = boot();
      const initial = s;
      const inverses = [];
      let mint = 0;
      const pick = (arr) => arr[Math.floor(rand() * arr.length)];
      const CTXS = [`ctx-${seed}-a`, `ctx-${seed}-b`];
      for (let i = 0; i < 120; i++) {
        const w = ws(s);
        const cells = leaves(w.splitTree);
        const sats = w.satellites ?? {};
        const satIds = Object.keys(sats);
        const satPanes = satIds.flatMap((k) => [
          ...(sats[k].splitTree ? leaves(sats[k].splitTree).flatMap((l) => l.group.members) : []),
          ...sats[k].floats.map((f) => f.id),
          ...sats[k].spatial.map((x) => x.id),
        ]);
        const visibleRoot = [
          ...cells.flatMap((c) => c.group.members),
          ...w.floats.map((f) => f.id),
          ...w.spatial.map((x) => x.id),
        ];
        const candidates = [];
        candidates.push(() => split(pick(cells).id, pick(['north', 'south', 'east', 'west']), `cell:z${seed}-${mint}`, `pane:z${seed}-${mint++}`));
        candidates.push(() => floatCmd(`pane:w${seed}-${mint}`, { x: rand() * 500, y: rand() * 300, w: 100, h: 80 }, i, { paneRecord: REC(`w${mint++}`) }));
        // window commands — the S4-2 vocabulary under stress
        if (visibleRoot.length + satPanes.length > 1) {
          candidates.push(() => detach(s, pick([...visibleRoot, ...satPanes]), pick(CTXS), { rect: { x: rand() * 400, y: rand() * 250, w: 120, h: 90 }, z: Math.floor(rand() * 20) }));
        }
        if (satPanes.length > 0) {
          candidates.push(() => redockFloat(pick(satPanes), { rect: { x: rand() * 300, y: rand() * 200, w: 110, h: 85 }, z: Math.floor(rand() * 15), index: null }));
          candidates.push(() => redockCell(pick(satPanes), pick(cells).id, { index: null, makeActive: rand() < 0.5 }));
          candidates.push(() => ({ kind: 'set-focused', paneId: pick(satPanes), scope: paneScope() }));
          candidates.push(() => ({ kind: 'move-float', paneId: pick(satPanes), rect: { x: rand() * 400, y: rand() * 200, w: 120, h: 90 }, scope: paneScope() }));
          candidates.push(() => stash(pick(satPanes)));
        }
        if (satIds.length > 0) {
          candidates.push(() => closeWin(s, pick(satIds), rand() < 0.5 ? 'refloat' : 'stash'));
        }
        if (w.floats.length > 0) {
          candidates.push(() => ({ kind: 'move-float', paneId: pick(w.floats).id, rect: { x: rand() * 400, y: rand() * 200, w: 120, h: 90 }, scope: paneScope() }));
          candidates.push(() => stash(pick(w.floats).id));
        }
        candidates.push(() => ({ kind: 'set-focused', paneId: pick(Object.keys(w.panes)), scope: paneScope() }));
        const cmd = pick(candidates)();
        const r = tryApplyCommand(s, cmd);
        if (!r.applied) continue;                        // randomly-invalid picks skip (e.g. maximize-satellite)
        if (cmd.kind === 'detach-pane') detachApplied += 1;
        if (cmd.kind === 'redock-pane') redockApplied += 1;
        if (cmd.kind === 'close-window') closeApplied += 1;
        const inverse = invertCommand(s, cmd);
        s = r.state;
        const violations = lintLayout(s);
        assert.deepStrictEqual(violations, [], `seed ${seed} op ${i} (${cmd.kind}): ${violations.join(' | ')}`);
        inverses.push(inverse);
      }
      // rebase drill inline: replay the FIRST detach of this seed over a canonical where its
      // pane was re-docked — must drop, not misapply (the stale-from guard under fuzz shapes)
      const w0 = ws(initial);
      const stale = detach(initial, w0.floats[0].id, CTXS[0]);
      const moved = applyCommand(initial, dock(w0.floats[0].id, 'cell:b', {}));
      if (!rebase(moved, [stale]).dropped.includes(stale)) assert.fail(`seed ${seed}: stale detach must drop`);
      staleDropped += 1;
      for (let k = inverses.length - 1; k >= 0; k--) s = applyCommand(s, inverses[k]);
      assert.deepStrictEqual(s, initial, `seed ${seed}: the unwind lands on the exact initial state`);
      assert.ok(!JSON.stringify(s).includes('"satellites"'), `seed ${seed}: unwound state is satellites-free (byte parity)`);
    }
    assert.ok(detachApplied >= 5, `detach stressed (${detachApplied})`);
    assert.ok(redockApplied >= 2, `redock stressed (${redockApplied})`);
    assert.ok(closeApplied >= 1, `close-window stressed (${closeApplied})`);
    assert.strictEqual(staleDropped, 5, 'the stale-from drill ran on every seed');
  });

  test('seal p2 + S4-4 — directed fuzz: SATELLITE TREES, le vocabulaire `home`/seed-window-cell, et la sonde undo mono-pas à CHAQUE op', () => {
    // The general fuzz never grows a satellite tree (detach arrives float-only) — this one
    // BOOTS with one and lets split/dock/move-tab target BOTH surfaces, with a one-step
    // undo probe every 8 ops (the axis the full-unwind masks: focus/maximize riders).
    let crossMoves = 0, undoProbes = 0, homeOps = 0, seeded = 0, satSashes = 0, refusals = 0;
    for (let seed = 1; seed <= 3; seed++) {
      const rand = lcg(seed * 977);
      const s0 = boot();
      const base = ws(s0);
      // seal p24: TWO treed windows — the satellites record is a KEYED collection, and every
      // battery only ever exercised one treed window (measured: locateCell hit its satellite
      // loop 186 times, always with ONE key at position 0). A first-key mutant on the lens,
      // the routed cases or the inverses survived the full check. Two treed windows make the
      // ADDRESS discriminant for every op this fuzz draws.
      const satTree = { root: { kind: 'leaf', id: `cell:s${seed}`, group: { members: ['pane:f'], active: 'pane:f' } }, rootOrientation: 'row' };
      const satTreeB = { root: { kind: 'leaf', id: `cell:t${seed}`, group: { members: ['pane:s'], active: 'pane:s' } }, rootOrientation: 'row' };
      let s = applyCommand(s0, { kind: 'replace-layout', layout: { ...base, floats: [], spatial: [], satellites: {
        [`ctx-${seed}`]: { splitTree: satTree, floats: [], spatial: [], focused: null },
        [`ctx-b${seed}`]: { splitTree: satTreeB, floats: [], spatial: [], focused: 'pane:s' },
      } }, scope: STRUCTURAL });
      const initial = s;
      const inverses = [];
      let mint = 0;
      const pick = (arr) => arr[Math.floor(rand() * arr.length)];
      for (let i = 0; i < 80; i++) {
        const w = ws(s);
        const rootCells = leaves(w.splitTree);
        const sats = w.satellites ?? {};
        const satCells = Object.values(sats).flatMap((x) => (x.splitTree ? leaves(x.splitTree) : []));
        const allCells = [...rootCells, ...satCells];
        const allPanes = Object.keys(w.panes);
        const tabs = allCells.flatMap((c) => c.group.members);
        const candidates = [
          () => split(pick(allCells).id, pick(['north', 'south', 'east', 'west']), `cell:d${seed}-${mint}`, `pane:d${seed}-${mint++}`),
          // seal p8: NON-QUEUE indices are part of the vocabulary. Queue-only landings made the
          // inverse's positional re-crown coincide with the prior active on every op, so the
          // batched crown-restore was structurally a no-op and its satellite arm was untested.
          () => dock(`pane:k${seed}-${mint}`, pick(allCells).id, { index: rand() < 0.5 ? null : Math.floor(rand() * 3), paneRecord: REC(`k${mint++}`) }),
          () => ({ kind: 'move-tab', paneId: pick(tabs), toCellId: pick(allCells).id, index: rand() < 0.5 ? null : Math.floor(rand() * 3), makeActive: rand() < 0.5, scope: STRUCTURAL }),
          () => ({ kind: 'set-focused', paneId: pick(allPanes), scope: paneScope() }),
          () => ({ kind: 'set-maximized', paneId: rand() < 0.3 ? null : pick(allPanes), scope: paneScope() }),
          () => ({ kind: 'set-active-tab', cellId: pick(allCells).id, paneId: pick(tabs), scope: STRUCTURAL }),
        ];
        if (tabs.length > 0) candidates.push(() => detach(s, pick(tabs), pick([`ctx-${seed}`, `ctx-b${seed}`]), { rect: { x: rand() * 300, y: rand() * 200, w: 100, h: 80 }, z: i }));
        const satPanes = Object.values(sats).flatMap((x) => [
          ...(x.splitTree ? leaves(x.splitTree).flatMap((l) => l.group.members) : []),
          ...x.floats.map((f) => f.id),
        ]);
        if (satPanes.length > 0) candidates.push(() => redockFloat(pick(satPanes), { rect: { x: 1, y: 1, w: 90, h: 70 }, z: i, index: null }));
        // `pin-float` manquait au vocabulaire (sceau p3) : sans lui aucun float de FENÊTRE n'est
        // jamais épinglé, et tout inverse qui laisse tomber `pinned` reste équivalent.
        const satFloatIds = Object.values(sats).flatMap((x) => x.floats.map((f) => f.id));
        if (satFloatIds.length > 0) candidates.push(() => ({ kind: 'pin-float', paneId: pick(satFloatIds), pinned: rand() < 0.5, scope: paneScope() }));
        // ── S4-4 : le vocabulaire NEUF hérite des quatre oracles permanents de ce fuzz ──
        // (B) `home` — la surface d'ARRIVÉE. La forme LÉGALE est intra-fenêtre (la garde
        // structurelle refuse le reste) ; on tire les deux pour que le chemin de REFUS et son
        // atomicité passent aussi sous la sonde.
        const satOf = (pid) => locatePane(w, pid)?.home ?? null;
        const homedPanes = Object.keys(sats).flatMap((k) => [
          ...(sats[k].splitTree ? leaves(sats[k].splitTree).flatMap((l) => l.group.members) : []),
          ...sats[k].floats.map((f) => f.id), ...sats[k].spatial.map((x) => x.id),
        ]);
        if (homedPanes.length > 0) {
          candidates.push(() => floatCmd(pick(homedPanes), { x: rand() * 300, y: rand() * 200, w: 120, h: 90 }, i, { index: rand() < 0.5 ? null : Math.floor(rand() * 3), home: satOf(pick(homedPanes)) ?? `ctx-${seed}` }));
          candidates.push(() => lift(pick(homedPanes), { home: satOf(pick(homedPanes)) ?? `ctx-${seed}`, index: rand() < 0.5 ? null : Math.floor(rand() * 3) }));
          // (B) le MINT dans une fenêtre : le chemin qui n'avait AUCUN équivalent
          candidates.push(() => floatCmd(`pane:h${seed}-${mint}`, { x: rand() * 200, y: rand() * 150, w: 110, h: 85 }, i, { paneRecord: REC(`h${mint++}`), home: pick(Object.keys(sats)) }));
        }
        // (C) seed-window-cell : la naissance d'un arbre, sur une fenêtre qui n'en a pas encore
        const treeless = Object.keys(sats).filter((k) => sats[k].splitTree === null);
        if (treeless.length > 0) {
          const tw = pick(treeless);
          const own = [...sats[tw].floats.map((f) => f.id), ...sats[tw].spatial.map((x) => x.id)];
          if (own.length > 0) candidates.push(() => ({ kind: 'seed-window-cell', toWindow: tw, cellId: `cell:g${seed}-${mint++}`, paneId: pick(own), scope: STRUCTURAL }));
        }
        // (D) sash / set-branch-weights sur l'arbre d'une FENÊTRE (branchPath positionnel)
        const branchy = Object.keys(sats).filter((k) => sats[k].splitTree?.root.kind === 'branch');
        if (branchy.length > 0) {
          const bw = pick(branchy);
          const n = sats[bw].splitTree.root.children.length;
          candidates.push(() => ({ kind: 'sash', branchPath: [], seam: Math.floor(rand() * Math.max(1, n - 1)), deltaFraction: (rand() - 0.5) * 0.4, home: bw, scope: STRUCTURAL }));
          candidates.push(() => ({ kind: 'set-branch-weights', branchPath: [], weights: Array.from({ length: n }, () => 0.5 + rand()), home: bw, scope: STRUCTURAL }));
        }
        const cmd = pick(candidates)();
        const r = tryApplyCommand(s, cmd);
        if (!r.applied) {
          // ATOMICITÉ DU REFUS : la même RÉFÉRENCE d'état ressort — un refus ne laisse jamais
          // de mutation partielle (les formes illégales du rider `home` passent ici).
          assert.strictEqual(r.state, s, `seed ${seed} op ${i} (${cmd.kind}): un refus ne mute rien`);
          refusals += 1;
          continue;
        }
        if (cmd.home !== undefined) homeOps += 1;
        if (cmd.kind === 'seed-window-cell') seeded += 1;
        if ((cmd.kind === 'sash' || cmd.kind === 'set-branch-weights') && cmd.home !== undefined) satSashes += 1;
        const inverse = invertCommand(s, cmd);
        if ((cmd.kind === 'move-tab' || cmd.kind === 'dock-as-tab' || cmd.kind === 'split-with-pane')
            && locatePane(ws(r.state), cmd.paneId)?.home !== 'root') crossMoves += 1;
        // ONE-STEP undo probe on EVERY op (seal p8: it used to fire every 8th, and the FULL
        // unwind masks this class — a wrong inverse gets silently repaired by a later op's own
        // exact inverse, e.g. any set-active-tab. The one-step probe is the ONLY detector of
        // « converged but WRONG », the class paid three times now: p2-2, p3, p8).
        {
          const back = applyCommand(r.state, inverse);
          assert.deepStrictEqual(back, s, `seed ${seed} op ${i} (${cmd.kind}): one-step undo restores the exact state`);
          undoProbes += 1;
        }
        // seal p15 — LA PORTE EST CLOSE SOUS INVERSION. §13bis re-soumet chaque inverse comme
        // une commande ORDINAIRE sur le MÊME fil : un inverse que la porte refuse est un geste
        // non annulable à travers le hub (rejet 'malformed'), alors que le modèle local a déjà
        // basculé l'entrée en redo. La classe entière meurt ici, à chaque op des deux fuzz.
        assert.ok(isCommandShaped(cmd), `seed ${seed} op ${i} (${cmd.kind}): le forward passe la porte`);
        assert.ok(isCommandShaped(inverse), `seed ${seed} op ${i} (${cmd.kind}): son INVERSE passe la porte`);
        s = r.state;
        const violations = lintLayout(s);
        assert.deepStrictEqual(violations, [], `seed ${seed} op ${i} (${cmd.kind}): ${violations.join(' | ')}`);
        inverses.push(inverse);
      }
      for (let k = inverses.length - 1; k >= 0; k--) s = applyCommand(s, inverses[k]);
      assert.deepStrictEqual(s, initial, `seed ${seed}: full unwind lands on the enriched initial state`);
    }
    assert.ok(crossMoves >= 3, `cross-surface cell landings stressed (${crossMoves})`);
    assert.ok(undoProbes >= 150, `one-step undo probed EVERY applied op (${undoProbes})`);
    // NON-VACUITÉ du vocabulaire S4-4 : sans ces bornes, un rider jamais tiré laisserait le
    // fuzz vert en n'ayant rien exercé (le fuzz « à vide » est la classe des témoins vacueux).
    assert.ok(homeOps >= 20, `le rider \`home\` a été appliqué (${homeOps} ops)`);
    assert.ok(seeded >= 3, `des arbres de fenêtre sont NÉS sous le fuzz (${seeded})`);
    assert.ok(satSashes >= 3, `des poids de FENÊTRE ont été tirés, forward et inverse (${satSashes})`);
    assert.ok(refusals >= 10, `et des formes illégales ont été refusées ATOMIQUEMENT (${refusals})`);
  });
});

// ── seal R29-F2 (GO owner 2026-07-26) — the repair is as wide as the door on the VALUE axis ──

describe('seal R29-F2 — value-axis repair: the keep-predicate IS the door, rescue is door-safe, root lanes repair in place', () => {
  const CTX = 'ctx-0a1b2c3d-a';
  const CTX2 = 'ctx-0a1b2c3d-b';
  const REC2 = (type = 'panel') => ({ type, contentRef: `ref:${type}`, linkGroup: null, alwaysSolid: false });
  const wsOf = (state) => state.workspaces.find((w) => w.name === state.activeWorkspace).layout;
  const mk2 = (satellites, patch = {}) => {
    const s = migrateFromLegacy(null, () => 'u');
    const layout = { ...wsOf(s), ...patch, ...(satellites === undefined ? {} : { satellites }) };
    return { ...s, workspaces: [{ ...s.workspaces[0], layout }] };
  };
  const FLOAT = { id: 'pane:x', x: 1, y: 2, w: 30, h: 40, z: 1, pinned: false };
  const SAT = (over = {}) => ({ splitTree: null, floats: [{ ...FLOAT }], spatial: [], focused: null, ...over });
  const PANES = { panes: { [DEFAULT_CHART_PANE_ID]: REC2('chartView'), 'pane:x': REC2() } };
  const SPATIAL_OK = { id: 'pane:sp', anchorMode: 'viewport', zNorm: 0.4, billboard: true, keepAliveIfCulled: false, anchor: { kind: 'viewport', cellFracX: 0.5, cellFracY: 0.5 } };

  test('satellite VALUE rot drops + rescues + door true + fixed point (was: kept, SERVED, refused by every window, forever)', () => {
    const rows = [
      ["focused 'toString'", SAT({ focused: 'toString' })],
      ["focused '__proto__'", SAT({ focused: '__proto__' })],
      ['focused undefined (isNullOr refuses undefined)', SAT({ focused: undefined })],
      ['floats [null, sain]', SAT({ floats: [null, { ...FLOAT }] })],
      ['float missing z', SAT({ floats: [{ id: 'pane:x', x: 1, y: 2, w: 30, h: 40, pinned: false }] })],
      ["float.x '3' (string)", SAT({ floats: [{ ...FLOAT, x: '3' }] })],
      ['spatial [{}]', SAT({ spatial: [{}] })],
      ['splitTree {root: 42}', SAT({ splitTree: { root: 42 } })],
      ['splitTree undefined (p8 lens bomb — subsumed by the door)', SAT({ splitTree: undefined })],
    ];
    for (const [lbl, sat] of rows) {
      const out = normalizeBootState(mk2({ [CTX]: sat }, PANES));
      assert.deepStrictEqual(Object.keys(wsOf(out).satellites ?? {}), [], `${lbl}: door-refused entry dropped`);
      assert.ok(isLayoutStateShaped(out), `${lbl}: the door takes the repaired state`);
      assert.ok(wsOf(out).floats.some((f) => f.id === 'pane:x'), `${lbl}: the pane is RESCUED to a root float, never lost`);
      assert.strictEqual(normalizeBootState(out), out, `${lbl}: fixed point (idempotent, same reference)`);
    }
  });

  test('rescue is door-SAFE: a reserved id inside a dropped entry is noise — never re-minted at root', () => {
    // Before R29-F2 the rescue pushed ANY string id: a rescued {id:'toString'} float was
    // re-minted at ROOT and the repair's own OUTPUT failed the door — the same deadlock,
    // manufactured by the repair itself.
    const sat = SAT({ floats: [{ ...FLOAT, id: 'toString' }, { ...FLOAT, id: 'pane:ok', z: 2 }], focused: 'toString' });
    const out = normalizeBootState(mk2({ [CTX]: sat }, { panes: { [DEFAULT_CHART_PANE_ID]: REC2('chartView'), 'pane:ok': REC2() } }));
    assert.ok(isLayoutStateShaped(out), 'door true');
    assert.ok(wsOf(out).floats.some((f) => f.id === 'pane:ok'), 'the safe id IS rescued');
    assert.ok(!wsOf(out).floats.some((f) => f.id === 'toString'), 'the reserved id is NOT re-minted');
    assert.strictEqual(normalizeBootState(out), out, 'fixed point');
    // and the filter lives in the PASS ITSELF, not only in the downstream lane belt
    // (normalizeLaneElements would drop an unsafely-minted float): callers and witnesses use
    // normalizeSatelliteContainers ALONE — its own output must already be door-clean. Both
    // rescue sources covered: a float id and a tree-leaf member.
    const treeRot = {
      splitTree: { rootOrientation: 'row', root: { kind: 'leaf', id: 'cell:t', group: { members: ['pane:tm', 'toString'], active: 'pane:tm' } } },
      floats: 'nope', spatial: [], focused: null,
    };
    const direct = normalizeSatelliteContainers(mk2({ [CTX]: sat, [CTX2]: treeRot }, { panes: { [DEFAULT_CHART_PANE_ID]: REC2('chartView'), 'pane:ok': REC2(), 'pane:tm': REC2() } }));
    assert.ok(wsOf(direct).floats.some((f) => f.id === 'pane:ok'), 'direct pass: safe float id rescued');
    assert.ok(wsOf(direct).floats.some((f) => f.id === 'pane:tm'), 'direct pass: safe tree member rescued');
    assert.ok(!wsOf(direct).floats.some((f) => f.id === 'toString'), 'direct pass: a reserved id is never minted — by the pass ITSELF');
  });

  test('ROOT lane VALUE rot repairs in place: drop element + rescue safe id / reset pointer — door true, fixed point', () => {
    const rows = [
      ['root floats [null]', { floats: [null] }, (l) => l.floats.length === 0],
      ["root float.x '3' → dropped, id rescued as a sane cascade float", { floats: [{ ...FLOAT, x: '3' }] }, (l) => l.floats.some((f) => f.id === 'pane:x' && typeof f.x === 'number')],
      ['root float reserved id → dropped, NOT re-minted', { floats: [{ ...FLOAT, id: 'toString' }] }, (l) => !l.floats.some((f) => f.id === 'toString')],
      ['root spatial [{}]', { spatial: [{}] }, (l) => l.spatial.length === 0],
      ['root spatial rotten pose, safe id → demoted to float', { spatial: [{ id: 'pane:x', anchorMode: 'nope' }] }, (l) => l.floats.some((f) => f.id === 'pane:x')],
      ['root stash rotten entry, safe id → refloated', { stash: [{ id: 'pane:x', lastRect: 'garbage' }] }, (l) => l.floats.some((f) => f.id === 'pane:x')],
      ["root focused 'toString' → null", { focused: 'toString' }, (l) => l.focused === null],
      ["root maximized '__proto__' → null", { maximized: '__proto__' }, (l) => l.maximized === null],
      ['root activeTemplateId 42 → null', { activeTemplateId: 42 }, (l) => l.activeTemplateId === null],
      ["root floats 'garbage' (non-array) → [] (the restoredSpatial precedent)", { floats: 'garbage' }, (l) => Array.isArray(l.floats) && l.floats.length === 0],
    ];
    for (const [lbl, patch, check] of rows) {
      const out = normalizeBootState(mk2(undefined, { ...PANES, ...patch }));
      assert.ok(isLayoutStateShaped(out), `${lbl}: door true`);
      assert.ok(check(wsOf(out)), `${lbl}: lane repaired as promised`);
      assert.strictEqual(normalizeBootState(out), out, `${lbl}: fixed point`);
    }
  });

  test('clean rich state rides the fast path: SAME REFERENCE through the whole boot chain', () => {
    const st = mk2({ [CTX]: SAT() }, {
      ...PANES,
      spatial: [SPATIAL_OK],
      stash: [{ id: 'pane:st', lastRect: null, thumbRef: null }],
    });
    assert.ok(isLayoutStateShaped(st), 'the rich base is door-true to begin with');
    assert.strictEqual(normalizeBootState(st), st, 'no repair ⇒ no allocation, the SAME reference');
  });

  test('LAW (deterministic fuzz): ∀ corruption in the repaired vocabulary — door true, fixed point, no safe pane lost', () => {
    // The executable form of « THE REPAIR MUST BE AT LEAST AS WIDE AS THE DOOR'S REFUSAL »
    // on the repaired vocabulary (satellite keys+entries+elements, root lane elements,
    // pointers) + the FancyZones lesson as an invariant: every SAFE id readable in the
    // corrupted bytes is still placed somewhere after repair. Out of vocabulary (mapped,
    // journal R29): root splitTree / panes / slots rot — structure surgery.
    const readSafeIds = (st) => {
      const ids = new Set();
      const lane = (a) => { if (Array.isArray(a)) for (const it of a) { const id = it !== null && typeof it === 'object' ? it.id : null; if (isSafeId(id)) ids.add(id); } };
      const tree = (t) => { try { for (const leaf of leaves(t)) for (const m of leaf.group.members) { if (isSafeId(m)) ids.add(m); } } catch { /* garbage tree */ } };
      if (!Array.isArray(st.workspaces)) return ids;
      for (const w of st.workspaces) {
        const l = w !== null && typeof w === 'object' ? w.layout : null;
        if (l === null || typeof l !== 'object') continue;
        if (l.splitTree !== null && l.splitTree !== undefined) tree(l.splitTree);
        lane(l.floats); lane(l.spatial); lane(l.stash);
        const sats = l.satellites;
        if (sats !== null && typeof sats === 'object' && !Array.isArray(sats)) {
          for (const sat of Object.values(sats)) {
            if (sat === null || typeof sat !== 'object') continue;
            if (sat.splitTree !== null && sat.splitTree !== undefined) tree(sat.splitTree);
            lane(sat.floats); lane(sat.spatial);
          }
        }
      }
      return ids;
    };
    const CORRUPT = [
      (l) => { l.satellites[CTX].focused = 'toString'; },
      (l) => { l.satellites[CTX].floats.push(null); },
      (l, k) => { l.satellites[CTX].floats.push({ id: `pane:r${k}`, x: '3', y: 2, w: 30, h: 40, z: 1, pinned: false }); },
      (l) => { l.satellites[CTX].spatial.push({}); },
      (l) => { l.satellites[CTX].splitTree = { root: 42 }; },
      (l) => { l.satellites[CTX].splitTree = undefined; },
      (l) => { l.satellites[''] = { splitTree: null, floats: [], spatial: [{ junk: 1 }], focused: null }; },
      (l) => { l.satellites['toString'] = { splitTree: null, floats: [{ ...FLOAT }], spatial: [], focused: null }; },
      (l) => { l.satellites = 42; },
      (l) => { l.floats.push(null); },
      (l, k) => { l.floats.push({ id: `pane:k${k}`, x: 1, y: 2, w: 'x', h: 40, z: 1, pinned: false }); },
      (l) => { l.floats.push({ ...FLOAT, id: 'toString' }); },
      (l) => { l.spatial.push({ junk: 1 }); },
      (l, k) => { l.stash.push({ id: `pane:s${k}`, lastRect: 'g' }); },
      (l) => { l.focused = '__proto__'; },
      (l) => { l.maximized = 'toString'; },
      (l) => { l.activeTemplateId = 42; },
    ];
    const rnd = lcg(0x529f2);
    for (let it = 0; it < 120; it++) {
      const base = mk2({
        [CTX]: SAT(),
        [CTX2]: { splitTree: null, floats: [{ ...FLOAT, id: 'pane:y' }], spatial: [], focused: null },
      }, {
        panes: { [DEFAULT_CHART_PANE_ID]: REC2('chartView'), 'pane:x': REC2(), 'pane:y': REC2(), 'pane:rf': REC2() },
        floats: [{ ...FLOAT, id: 'pane:rf', z: 3 }],
        spatial: [{ ...SPATIAL_OK }],
        stash: [{ id: 'pane:st', lastRect: null, thumbRef: null }],
      });
      // draft deep enough to mutate freely (structuredClone: plain JSON state)
      const st = structuredClone(base);
      const l = st.workspaces[0].layout;
      const n = 1 + Math.floor(rnd() * 3);
      for (let c = 0; c < n; c++) {
        const f = CORRUPT[Math.floor(rnd() * CORRUPT.length)];
        try { f(l, it * 8 + c); } catch { /* a prior corruption removed the target lane — the draw stands */ }
      }
      const before = readSafeIds(st);
      const out = normalizeBootState(st);
      assert.ok(isLayoutStateShaped(out), `it ${it}: door true after repair`);
      assert.strictEqual(normalizeBootState(out), out, `it ${it}: fixed point`);
      const after = readSafeIds(out);
      for (const id of before) assert.ok(after.has(id), `it ${it}: safe pane '${id}' survived the repair`);
    }
  });

  test('ROOT-lane repair runs on EVERY workspace — the p24 sibling for normalizeLaneElements (R31-F4: a workspaces[0]-only mutant shipped green without this)', () => {
    // The two sibling passes had their multi-workspace belt (seal p24 / workspace isolation);
    // the R29-F2 lane pass did not — measured: `map((w, i) => i !== 0 ? w : …)` survived the
    // FULL committed layout suite (2050/0). A background workspace restores later with the
    // same door in front of it: the repair must reach it. M-R31-LANE-WS0.
    const s = migrateFromLegacy(null, () => 'u');
    const base = wsOf(s);
    const rot = {
      ...base,
      panes: { ...base.panes, 'pane:bg': REC2() },
      floats: [{ ...FLOAT, id: 'pane:bg', x: '3' }],
      focused: 'toString',
    };
    const st = { ...s, workspaces: [s.workspaces[0], { name: 'ws-bg', thumbRef: null, layout: rot }] };
    const out = normalizeBootState(st);
    assert.ok(isLayoutStateShaped(out), 'door true — the BACKGROUND workspace was the poisoned one');
    const bg = out.workspaces[1].layout;
    assert.ok(bg.floats.some((f) => f.id === 'pane:bg' && typeof f.x === 'number'), 'ws[1]: rotten float dropped, id rescued as a sane cascade float');
    assert.strictEqual(bg.focused, null, 'ws[1]: rotten pointer reset');
    assert.strictEqual(normalizeBootState(out), out, 'fixed point');
  });

  test('every pass repairs EVERY rotten workspace — the COUNT dimension (R32-F2: first-rotten-only mutants on all 3 passes shipped green)', () => {
    // The R31-F4 witness closed the INDEX dimension (ws[1] repaired) with ONE rotten
    // workspace — so an `if (anyChanged) return w;` short-circuit in any of the three boot
    // passes still passed the whole suite (measured: 3/3 mutants survived 2052/0). With TWO
    // rotten workspaces the door goes false and the fixed point breaks under those mutants:
    // a user with several damaged workspaces would lose the WHOLE layout, not just the
    // damaged ones. M-R32-{SAT,LANE,SPATIAL}-FIRSTONLY.
    const s = migrateFromLegacy(null, () => 'u');
    const base = wsOf(s);
    const mkRot = (k) => ({
      ...base,
      panes: { ...base.panes, [`pane:f${k}`]: REC2(), [`pane:s${k}`]: REC2() },
      floats: [{ ...FLOAT, id: `pane:f${k}`, x: '3' }],                       // lane pass (element rot)
      focused: 'toString',                                                     // lane pass (pointer rot)
      spatial: [{ ...SPATIAL_OK, id: `pane:s${k}`, anchorMode: 'chart' }],     // spatial pass (door-valid pose, anchorMode/anchor INCOHERENT -> demote)
      satellites: { '': { splitTree: null, floats: [], spatial: [], focused: null } }, // satellites pass (key rot)
    });
    // [R34-F4] ALTERNANCE, pas un suffixe contigu : un ws SAIN entre les deux pourris — le
    // mutant « dégâts contigus, stopper au premier propre après un réparé » survivait au
    // suffixe [ok, rot, rot] et meurt ici (mesuré : les 3 passes partagent la forme).
    const st = { ...s, workspaces: [s.workspaces[0], { name: 'ws-a', thumbRef: null, layout: mkRot('a') }, { name: 'ws-mid', thumbRef: null, layout: { ...base } }, { name: 'ws-b', thumbRef: null, layout: mkRot('b') }] };
    const out = normalizeBootState(st);
    assert.ok(isLayoutStateShaped(out), 'door true — BOTH rotten workspaces repaired');
    for (const [i, k] of [[1, 'a'], [3, 'b']]) { // [R34-F4] ws-mid sain à l'index 2
      const l = out.workspaces[i].layout;
      assert.ok(l.floats.some((f) => f.id === `pane:f${k}` && typeof f.x === 'number'), `ws[${i}]: rotten float repaired`);
      assert.strictEqual(l.focused, null, `ws[${i}]: pointer reset`);
      assert.ok(!('satellites' in l) || l.satellites === undefined || !('' in (l.satellites ?? {})), `ws[${i}]: reserved satellite key dropped`);
      assert.strictEqual(l.spatial.length, 0, `ws[${i}]: incoherent spatial demoted`);
      assert.ok(l.floats.some((f) => f.id === `pane:s${k}`), `ws[${i}]: demoted spatial id refloated`);
    }
    assert.strictEqual(normalizeBootState(out), out, 'fixed point');
  });
});

describe('S4-3 seal p8 — the ENVELOPE axis + last-pass satellite occupancy + lane dedup witnesses', () => {
  const mkE = (patch = {}, wsPatch = {}) => {
    const s = migrateFromLegacy(null, () => 'u');
    return { ...s, ...patch, workspaces: [{ ...s.workspaces[0], ...wsPatch }] };
  };
  const mk = (satellites, patch = {}) => {
    const s = migrateFromLegacy(null, () => 'u');
    const layout = { ...ws(s), ...patch, ...(satellites === undefined ? {} : { satellites }) };
    return { ...s, workspaces: [{ ...s.workspaces[0], layout }] };
  };

  test("p8 HIGH: the envelope repairs to door-OK — thumbRef absent/rotten, name non-string, version rotten, activeWorkspace non-string, null entries; a clean state rides same-ref", () => {
    // Measured pre-fix: thumbRef ABSENT ⇒ door=false, same-ref (fixed point), lint=0 — the
    // hub served a welcome every window refused forever, with BOTH oracles mute. Every axis
    // the door judges must repair (the p1c law generalized off the layout axis).
    const clean = mkE();
    assert.strictEqual(normalizeBootState(clean), clean, 'clean envelope rides same-ref');
    const dropThumb = () => { const { thumbRef, ...rest } = mkE().workspaces[0]; return { ...mkE(), workspaces: [rest] }; };
    const table = [
      ['thumbRef ABSENT', dropThumb()],
      ['thumbRef 42', mkE({}, { thumbRef: 42 })],
      ['name 42', mkE({}, { name: 42 })],
      ['version "x"', mkE({ version: 'x' })],
      ['activeWorkspace null', mkE({ activeWorkspace: null })],
      ['workspaces entry null', { ...mkE(), workspaces: [null, mkE().workspaces[0]] }],
      ['NOTHING recoverable', { ...mkE(), workspaces: [null] }],
    ];
    for (const [label, poison] of table) {
      assert.strictEqual(isLayoutStateShaped(poison), false, `${label}: precondition — the door refuses the raw state`);
      const out = normalizeBootState(poison);
      assert.strictEqual(isLayoutStateShaped(out), true, `${label}: the REPAIRED state passes the door`);
      assert.strictEqual(normalizeBootState(out), out, `${label}: idempotent`);
    }
  });

  test('p8 MED: the LAST pass (restored-spatial demote) sees satellite occupancy — no root refloat of a satellite-placed pane, no « placed twice » minted by the repair', () => {
    // Measured pre-fix: an incoherent root spatial pose for pane:x + pane:x placed in a
    // satellite ⇒ the demote refloated it onto the root — « placed twice (float and
    // satellite float) », minted by the repair and compacted DURABLY at boot (p5). The
    // sister lane pass was already satellite-aware; the asymmetry was measured.
    const SAT = { splitTree: null, floats: [{ id: 'pane:x', x: 1, y: 2, w: 30, h: 40, z: 1, pinned: false }], spatial: [], focused: null };
    const badPose = { id: 'pane:x', anchorMode: 'chart', zNorm: 0.5, billboard: true, keepAliveIfCulled: false, anchor: { kind: 'viewport', cellFracX: 0.5, cellFracY: 0.5 } };
    const st = mk({ 'ctx-w1': SAT }, { panes: { [DEFAULT_CHART_PANE_ID]: REC('chartView'), 'pane:x': REC() }, spatial: [badPose] });
    const out = normalizeBootState(st);
    assert.ok(!ws(out).floats.some((f) => f.id === 'pane:x'), 'NOT refloated onto the root — the satellite places it');
    assert.deepStrictEqual(lintLayout(out).filter((e) => e.includes('placed twice')), [], 'no placed-twice minted by the repair');
  });

  test('p8 witnesses for the lane-pass dedup (the three unwitnessed occupied arms: satellite, root tree, stash)', () => {
    // The pass-8 mutants « lane occupied without satellites / without the root tree dedup /
    // without stash » all survived 2305/0 — the lane pass's own « never mint a duplicate
    // placement » discipline had NO witness. One rotten element per arm, its rescuable id
    // already placed there: nothing may refloat.
    const rot = (id) => ({ id, x: '3', y: 2, w: 30, h: 40, z: 1, pinned: false });   // x string ⇒ door-refused element, id safe
    // arm 1 — satellite occupancy
    const SAT = { splitTree: null, floats: [{ id: 'pane:s1', x: 1, y: 2, w: 3, h: 4, z: 1, pinned: false }], spatial: [], focused: null };
    const st1 = mk({ 'ctx-w1': SAT }, { panes: { [DEFAULT_CHART_PANE_ID]: REC('chartView'), 'pane:s1': REC() }, floats: [rot('pane:s1')] });
    const out1 = normalizeBootState(st1);
    assert.strictEqual(ws(out1).floats.filter((f) => f.id === 'pane:s1').length, 0, 'arm 1: satellite-placed id is NOT refloated');
    // arm 2 — root tree occupancy (DEFAULT_CHART_PANE_ID lives in the default root cell)
    const st2 = mk(undefined, { floats: [rot(DEFAULT_CHART_PANE_ID)] });
    const out2 = normalizeBootState(st2);
    assert.strictEqual(ws(out2).floats.filter((f) => f.id === DEFAULT_CHART_PANE_ID).length, 0, 'arm 2: root-cell id is NOT refloated');
    // arm 3 — stash occupancy
    const st3 = mk(undefined, { panes: { [DEFAULT_CHART_PANE_ID]: REC('chartView'), 'pane:st': REC() }, stash: [{ id: 'pane:st', lastRect: null, thumbRef: null }], floats: [rot('pane:st')] });
    const out3 = normalizeBootState(st3);
    assert.strictEqual(ws(out3).floats.filter((f) => f.id === 'pane:st').length, 0, 'arm 3: stashed id is NOT refloated');
    for (const o of [out1, out2, out3]) assert.deepStrictEqual(lintLayout(o).filter((e) => e.includes('placed twice')), [], 'no duplicate minted');
  });
});

describe('S4-3 seal p9 — envelope totality, closure under the door, version fence, dangling active, name dedup', () => {
  const mkE9 = (patch = {}, wsPatch = {}) => {
    const s = migrateFromLegacy(null, () => 'u');
    return { ...s, ...patch, workspaces: [{ ...s.workspaces[0], ...wsPatch }] };
  };

  test('p9 HIGH-1: the envelope is TOTAL — a JSON-representable name with toString:null never throws (the pass built to absorb rot must not die on it)', () => {
    // Measured pre-fix: String({toString:null}) threw TypeError — normalizeBootState died
    // FIRST in the composition, bootHub rejected on BOTH arms, hellos buffered for life
    // (the p6 chain re-opened by a new axis). structured-clone round-trip verified.
    const poison = mkE9({}, { name: JSON.parse('{"toString":null}') });
    let out = null;
    assert.doesNotThrow(() => { out = normalizeBootState(poison); }, 'total means total');
    assert.strictEqual(isLayoutStateShaped(out), true, 'and the repaired state passes the door');
  });

  test('p9 HIGH-2: the composed repair is CLOSED under the door — root-internals rot falls back per entry, readable pane records are refloated, never lost', () => {
    // Measured pre-fix: splitTree.root.group.members="x" (and 2524/4000 fuzz seeds through
    // root internals) rode out door-FALSE and FIXED-POINT — served, refused by every window,
    // gestures buffered for life. The closure lives at the assembler (repairBootState in
    // hub-core: layout-store cannot import the door back — layer cycle); here we exercise
    // the exported mechanics with the judge injected.
    const s = migrateFromLegacy(null, () => 'u');
    const w0 = s.workspaces[0];
    const rot = { ...s, workspaces: [{ ...w0, layout: { ...w0.layout, panes: { ...w0.layout.panes, 'pane:keep': REC() }, splitTree: { rootOrientation: 'row', root: { kind: 'leaf', id: 'cell:main', group: { members: 'x', active: 'p' } } } } }] };
    assert.strictEqual(isLayoutStateShaped(normalizeBootState(rot)), false, 'precondition: the four passes alone cannot close this');
    const closed = closeBootStateUnderDoor(normalizeBootState(rot), isLayoutStateShaped);
    assert.strictEqual(isLayoutStateShaped(closed), true, 'closed under the door');
    assert.ok(closed.workspaces[0].layout.floats.some((f) => f.id === 'pane:keep'), 'the readable pane record was refloated — never lost');
    // ultimate fallback: a state whose closure STILL fails per-entry rebuilds fresh
    const junk = closeBootStateUnderDoor({ version: 1, activeWorkspace: 'x', workspaces: 'garbage' }, isLayoutStateShaped);
    assert.strictEqual(isLayoutStateShaped(junk), true, 'the ultimate fallback always serves door-OK');
  });

  test('p9 HIGH-3 + M9/M10: the version fence twins agree — finite NON-integers repair (0.5, -3, 1.5), a true newer INTEGER build rides untouched (99)', () => {
    // Measured pre-fix: version 1.5 was « proven newer » (isFinite), fenced every pass OFF,
    // rode out door-false forever — the S8 accord shape on the version namespace.
    for (const bad of [0.5, -3, 1.5, 2.5]) {
      const out = normalizeBootState(mkE9({ version: bad }));
      assert.strictEqual(out.version, 1, `version ${bad} repaired to the schema`);
      assert.strictEqual(isLayoutStateShaped(out), true, `version ${bad}: door-OK`);
    }
    const newer = mkE9({ version: 99 });
    assert.strictEqual(normalizeBootState(newer), newer, 'a PROVEN newer integer build rides untouched (read-only elsewhere)');
  });

  test('p9 HIGH-4: the active pointer is repaired in EXISTENCE, not just type — a drop in the same pass cannot mint a dangling pointer (door-true, render-lens-killing)', () => {
    // Measured pre-fix: activeWorkspace 'B' whose entry dropped ⇒ door=TRUE + lint
    // ["active workspace 'B' missing"], compacted DURABLY at boot — the render lens
    // raw-threw on EVERY read (activeWs runs before tryApplyCommand).
    const s = migrateFromLegacy(null, () => 'u');
    const out = normalizeBootState({ ...s, activeWorkspace: 'B', workspaces: [s.workspaces[0], { name: 'B', thumbRef: null, layout: 'garbage' }] });
    assert.ok(out.workspaces.some((w) => w.name === out.activeWorkspace), 'the active pointer exists');
    assert.deepStrictEqual(lintLayout(out).filter((e) => e.includes('missing')), [], 'no dangling-active lint');
    // disk-direct variant: dangling on arrival, layouts sound
    const out2 = normalizeBootState({ ...s, activeWorkspace: 'nope' });
    assert.ok(out2.workspaces.some((w) => w.name === out2.activeWorkspace), 'repaired on arrival too');
  });

  test('p9 MED-1 + M8 + M3: name coercion DEDUPS (42 vs "42" cannot arm remove-workspace as a double destroyer); an array layout drops; empty workspaces mint a default (the door is vacuously true on [])', () => {
    const s = migrateFromLegacy(null, () => 'u');
    const out = normalizeBootState({ ...s, workspaces: [{ ...s.workspaces[0], name: 42 }, { ...s.workspaces[0], name: '42' }] });
    const names = out.workspaces.map((w) => w.name);
    assert.strictEqual(new Set(names).size, names.length, `no collisions after coercion (${JSON.stringify(names)})`);
    assert.deepStrictEqual(lintLayout(out).filter((e) => e.includes('duplicate')), [], 'no duplicate-name lint minted');
    // M3: an ARRAY layout is not an object layout — the entry drops
    const outA = normalizeBootState({ ...s, workspaces: [s.workspaces[0], { name: 'A', thumbRef: null, layout: [] }] });
    assert.ok(!outA.workspaces.some((w) => w.name === 'A'), 'array-layout entry dropped');
    assert.strictEqual(isLayoutStateShaped(outA), true);
    // M8: nothing survives ⇒ ONE default workspace — the door alone is VACUOUSLY true on []
    // (measured), so the witness must assert substance, not just the door
    const outE = normalizeBootState({ ...s, workspaces: [null] });
    assert.ok(outE.workspaces.length >= 1, 'a default workspace is minted — the model can boot');
    assert.strictEqual(isLayoutStateShaped(outE), true);
  });
});

describe('S4-3 seal p12 — the repair composite is total on NULLISH payloads', () => {
  test('p12 HIGH-3: isProvenNewerSchema and normalizeBootState never throw on null/undefined/absent state — a future schema that MOVES the payload boots all three arms', () => {
    // Measured pre-fix: isProvenNewerSchema(null) THREW — the predicate that exists to make
    // newer schemas harmless was the line that died when a newer schema moved the payload
    // ({rev, doc} instead of {rev, state}): hub writer / hub ephemeral / legacy all rejected.
    assert.strictEqual(isProvenNewerSchema(null), false);
    assert.strictEqual(isProvenNewerSchema(undefined), false);
    for (const nullish of [null, undefined]) {
      let out = null;
      assert.doesNotThrow(() => { out = normalizeBootState(nullish); }, `total on ${String(nullish)}`);
      assert.strictEqual(isLayoutStateShaped(out), true, `and door-OK from ${String(nullish)}`);
    }
  });
});

describe('S4-3 seal p39 — the ROOT positional re-crown is witnessed (twin of the satellite witness)', () => {
  test('p39 LOW: closing the ACTIVE middle tab of a 3-member ROOT cell re-crowns the POSITIONAL neighbour (not members[0])', () => {
    const s0 = boot();
    const base = ws(s0);
    const rootTree = { root: { kind: 'leaf', id: 'cell:main', group: { members: ['pane:chart-main', 'pane:m2', 'pane:m3'], active: 'pane:m2' } }, rootOrientation: 'row' };
    const seeded = applyCommand(s0, { kind: 'replace-layout', layout: {
      ...base, floats: [], spatial: [], stash: [],
      panes: { 'pane:chart-main': base.panes['pane:chart-main'], 'pane:m2': REC('m2'), 'pane:m3': REC('m3') },
      splitTree: rootTree,
    }, scope: STRUCTURAL });
    assert.deepStrictEqual(lintLayout(seeded), []);
    const s1 = applyCommand(seeded, { kind: 'close-pane', paneId: 'pane:m2', scope: { structural: false, paneIds: ['pane:m2'] } });
    const leaf = ws(s1).splitTree.root;
    assert.deepStrictEqual(leaf.group.members, ['pane:chart-main', 'pane:m3']);
    assert.strictEqual(leaf.group.active, 'pane:m3', 'the positional neighbour at the vacated index is crowned — members[0] survived the whole battery on the DEFAULT N=1 surface');
  });
});

// ── S4-4 (B) : le rider `home` — la surface d'ARRIVÉE ─────────────────────────────────────────
// MATRICE À L'ÉCRITURE : MINT {float / spatial dans la lane du satellite ; la racine intacte ;
// lint clean ; L'IDENTITÉ EN DERNIER (p19 re-mesuré sur le site NEUF)} · GARDE STRUCTURELLE
// {un pane d'ailleurs est refusé BRUYAMMENT — l'amendement au contrat (g) — état inchangé} ·
// REFUS {'root' explicite · fenêtre inconnue · '' · __proto__ — une seule ligne les ferme} ·
// ATTERRISSAGE {p21 sur les deux sites neufs ; l'entrée RE-MATÉRIALISÉE quand le départ l'a
// vidée} · INVERSES {mint → close-pane ; move intra-satellite → COARSE, round-trip exact} ·
// PORTE {absent OK · ctxId OK · 'root'/''/null/42 refusés} · N=1 {aucune clé neuve sans home}.
describe('S4-4 (B) — le rider `home` : la surface d\'ARRIVÉE du placement', () => {
  /** un satellite VIVANT (CTX_A) tenant le float `pane:f`, et la racine encore peuplée. */
  const withWindow = () => {
    const s = applyCommand(boot(), detach(boot(), 'pane:f', CTX_A));
    assert.deepStrictEqual(lintLayout(s), []);
    return s;
  };

  test('MINT float dans une fenêtre : la lane du SATELLITE reçoit, la racine ne bouge pas, lint clean', () => {
    const s0 = withWindow();
    const rootFloatsBefore = JSON.stringify(ws(s0).floats);
    const s1 = applyCommand(s0, floatCmd('pane:new', R(11, 22, 210, 160), 7, { paneRecord: REC('watch'), home: CTX_A }));
    assert.deepStrictEqual(lintLayout(s1), [], 'l\'état reste propre — le lint est le SEUL filet du hub sur les charges verbatim');
    assert.strictEqual(JSON.stringify(ws(s1).floats), rootFloatsBefore, 'la lane RACINE est intacte (sans le rider, le mint atterrissait chez la principale)');
    const sat = ws(s1).satellites[CTX_A];
    assert.deepStrictEqual(sat.floats.map((f) => f.id), ['pane:f', 'pane:new'], 'append par défaut dans la lane de la FENÊTRE');
    assert.deepStrictEqual(sat.floats[1], { id: 'pane:new', x: 11, y: 22, w: 210, h: 160, z: 7, pinned: false });
    assert.deepStrictEqual(ws(s1).panes['pane:new'], REC('watch'), 'le RECORD vit dans le registre PARTAGÉ du workspace (les surfaces partagent les records)');
    assert.strictEqual(locatePane(ws(s1), 'pane:new').home, CTX_A);
  });

  test('MINT spatial dans une fenêtre — et L\'IDENTITÉ VA EN DERNIER (seal p19 re-mesuré sur le site NEUF)', () => {
    const s0 = withWindow();
    // la charge du fil porte un `id` MENTEUR : membre OMIS du type, donc jamais validé par la
    // porte. Avec le spread APRÈS l'id, il REMPLAÇAIT l'identité dans la lane (p19 HIGH).
    const poisoned = { ...SPATIAL_POSE, id: 'pane:victime' };
    const s1 = applyCommand(s0, lift('pane:sp', { placement: poisoned, paneRecord: REC('gauge'), home: CTX_A }));
    assert.deepStrictEqual(lintLayout(s1), []);
    const sat = ws(s1).satellites[CTX_A];
    assert.deepStrictEqual(sat.spatial.map((p) => p.id), ['pane:sp'], 'l\'id du FIL perd — l\'identité est écrite en DERNIER');
    assert.strictEqual(ws(s1).spatial.length, 1, 'la lane spatiale RACINE garde son seul résident (pane:s)');
    assert.strictEqual(locatePane(ws(s1), 'pane:sp').home, CTX_A);
  });

  test('index NON-QUEUE dans les DEUX lanes de la fenêtre (le trou payé p13/p23 pour le jumeau racine)', () => {
    // p13/p23 : « aucun témoin ne donnait DEUX poses à un satellite », donc un `splice(index)`
    // dégradé en `push` restait équivalent. Il faut DEUX résidents ET un index non-queue pour
    // que la sélection par INDEX soit discriminante — sur la lane float ET sur la spatiale.
    let s = boot();
    s = applyCommand(s, detach(s, 'pane:f', CTX_A));
    s = applyCommand(s, detach(s, 'pane:s', CTX_A));
    s = applyCommand(s, detach(s, 'pane:b', CTX_A));
    assert.deepStrictEqual(ws(s).satellites[CTX_A].floats.map((f) => f.id), ['pane:f', 'pane:s', 'pane:b']);
    // lane FLOAT : un ré-atterrissage à l'index 1 se place ENTRE les deux autres
    const sF = applyCommand(s, floatCmd('pane:b', R(7, 7, 120, 90), 3, { home: CTX_A, index: 1 }));
    assert.deepStrictEqual(ws(sF).satellites[CTX_A].floats.map((f) => f.id), ['pane:f', 'pane:b', 'pane:s'], 'l\'index est HONORÉ (un `push` rendrait [f, s, b])');
    const invF = invertCommand(s, floatCmd('pane:b', R(7, 7, 120, 90), 3, { home: CTX_A, index: 1 }));
    assert.strictEqual(JSON.stringify(applyCommand(sF, invF)), JSON.stringify(s), 'et l\'inverse restaure la POSITION exacte');
    // lane SPATIALE : deux résidents, puis une arrivée à l'index 0
    let sp = applyCommand(s, lift('pane:f', { home: CTX_A }));
    sp = applyCommand(sp, lift('pane:s', { home: CTX_A }));
    assert.deepStrictEqual(ws(sp).satellites[CTX_A].spatial.map((x) => x.id), ['pane:f', 'pane:s']);
    const spHead = applyCommand(sp, lift('pane:b', { home: CTX_A, index: 0 }));
    assert.deepStrictEqual(ws(spHead).satellites[CTX_A].spatial.map((x) => x.id), ['pane:b', 'pane:f', 'pane:s'], 'l\'index 0 met la pose en TÊTE (un `push` la mettrait en queue)');
    const invSp = invertCommand(sp, lift('pane:b', { home: CTX_A, index: 0 }));
    assert.strictEqual(JSON.stringify(applyCommand(spHead, invSp)), JSON.stringify(sp), 'round-trip au byte');
    assert.deepStrictEqual(lintLayout(spHead), []);
  });

  test('LA GARDE STRUCTURELLE : un pane qui vit AILLEURS est refusé BRUYAMMENT (amendement au contrat (g))', () => {
    const s0 = withWindow();
    // `pane:b` vit dans une cellule RACINE. Avant S4-4 le contrat (g) l'aurait RAPATRIÉ en
    // silence ; désormais la traversée de surface appartient aux verbes explicites.
    const r = tryApplyCommand(s0, floatCmd('pane:b', R(), 5, { home: CTX_A }));
    assert.strictEqual(r.applied, false, 'refusé');
    assert.strictEqual(r.state, s0, 'ATOMICITÉ : la référence d\'état est la MÊME (zéro mutation partielle)');
    // …et le sens inverse : un pane du satellite ne peut pas se poser sur la racine par omission
    const r2 = tryApplyCommand(s0, floatCmd('pane:f', R(), 5));
    assert.strictEqual(r2.applied, true, 'un float-pane SANS home sur un pane satellite reste LÉGAL — c\'est le chemin scellé S4-2 (rapatriement), hors périmètre du rider');
    // ★ sceau p4 [MED] : L'AXE FENÊTRE→FENÊTRE. Les deux témoins ci-dessus n'exerçaient que
    // l'axe RACINE, donc le mutant `loc.home !== home` → `loc.home === 'root'` passait 153/153,
    // FUZZ DIRIGÉ INCLUS. Sous ce mutant, mesuré : le pane de B MIGRE vers A en silence,
    // l'entrée de B S'ÉVAPORE, `lintLayout` rend [] (zéro oracle) et l'inverse dégrade en
    // replace-layout — c'est-à-dire le rapatriement SILENCIEUX que l'amendement au contrat (g)
    // a converti en refus BRUYANT, restauré dans la direction fenêtre→fenêtre.
    let two = applyCommand(boot(), detach(boot(), 'pane:f', CTX_A));
    two = applyCommand(two, detach(two, 'pane:s', CTX_B));
    assert.strictEqual(locatePane(ws(two), 'pane:s').home, CTX_B, 'pane:s vit dans la fenêtre B');
    for (const [label, cmd] of [
      ['float-pane', floatCmd('pane:s', R(), 5, { home: CTX_A })],
      ['lift-spatial', lift('pane:s', { home: CTX_A })],
    ]) {
      const rr = tryApplyCommand(two, cmd);
      assert.strictEqual(rr.applied, false, `${label}: un pane de la fenêtre B ne se pose pas dans la fenêtre A`);
      assert.strictEqual(rr.state, two, `${label}: zéro mutation`);
      assert.throws(() => applyCommand(two, cmd), new RegExp(`lives on '${CTX_B}', not '${CTX_A}'`), `${label}: le motif NOMME les deux fenêtres`);
    }
    assert.deepStrictEqual(lintLayout(two), [], 'et l\'état de départ était propre — le lint ne peut PAS rattraper cette migration, il rend [] sous le mutant');
  });

  test('★ sceau p3 [MED] : `home` + MOVE d\'un pane INCONNU — refus propre, et AUCUN throw ne s\'échappe', () => {
    // La course de rebase ordinaire : une autre fenêtre a fermé le pane entre le dispatch et
    // l'application. La commande est door-LÉGALE. Sans le garde `loc !== null` d'arrivalHome,
    // `loc.home` déréférence null et le TypeError s'échappe de tryApplyCommand ET du fold
    // `rebase` — un throw nu dans la réconciliation §13bis tue TOUTE la réconciliation, pas
    // seulement la commande fautive. Le jumeau `seed-window-cell` portait son témoin ; ce
    // chemin-ci non (mutant mesuré survivant 2521/2521).
    const s0 = withWindow();
    const cmd = floatCmd('pane:jamais-vu', R(), 2, { home: CTX_A });   // MOVE (paneRecord null)
    assert.strictEqual(isCommandShaped(cmd), true, 'la porte du fil l\'accepte — c\'est bien le reducer qui doit juger');
    let r;
    assert.doesNotThrow(() => { r = tryApplyCommand(s0, cmd); }, 'aucun throw ne franchit tryApplyCommand');
    assert.strictEqual(r.applied, false, 'refus propre');
    assert.strictEqual(r.state, s0, 'zéro mutation');
    assert.throws(() => applyCommand(s0, cmd), /unknown \(move requires an existing pane\)/, 'et le motif vient de takePane, pas d\'un TypeError');
    // le fold §13bis le DROPPE sans se tuer (c'est là que le throw nu ferait le plus de dégâts)
    let out;
    assert.doesNotThrow(() => { out = rebase(s0, [cmd]); }, 'aucun throw ne franchit le fold rebase');
    assert.strictEqual(out.dropped.length, 1, 'la commande est droppée…');
    assert.strictEqual(JSON.stringify(out.state), JSON.stringify(s0), '…et l\'état canonique est intact');
  });

  test('REFUS d\'une arrivée impossible : `root` explicite · fenêtre inconnue · \'\' · __proto__', () => {
    const s0 = withWindow();
    // Le DIAGNOSTIC fait partie du contrat : `root` n'est pas une fenêtre INCONNUE, c'est la
    // bonne surface mal orthographiée. Dire « unknown » enverrait l'appelant chercher une
    // fenêtre absente — et sans le refus nommé, le garde suivant masque le cas (mutant mesuré).
    const refused = (home, re, why) => {
      const r = tryApplyCommand(s0, floatCmd('pane:x', R(), 1, { paneRecord: REC(), home }));
      assert.strictEqual(r.applied, false, why);
      assert.strictEqual(r.state, s0, `${why} — et sans mutation`);
      assert.throws(() => applyCommand(s0, floatCmd('pane:x', R(), 1, { paneRecord: REC(), home })), re, `${why} — et le motif le DIT`);
    };
    refused('root', /'root' is not a window id/, '`root` explicite : DEUX encodages d\'une même intention journaliseraient un geste en deux chaînes d\'octets');
    refused('ctx-jamais-vu', /unknown \(a placement never creates a window\)/, 'fenêtre inconnue : un verbe de PLACEMENT ne crée jamais de fenêtre');
    refused('', /unknown \(a placement never creates a window\)/, 'la chaîne vide — la fenêtre qu\'aucun hello ne peut adopter (ruling S4-3 S8)');
    refused('__proto__', /unknown \(a placement never creates a window\)/, 'un nom d\'Object.prototype : satelliteOf est hasOwn-gardé, donc « inconnu »');
    refused('toString', /unknown \(a placement never creates a window\)/, 'idem pour toute clé héritée');
    // le MÊME mint, sur la fenêtre VIVANTE, passe : les refus ci-dessus ne sont pas vacueux
    assert.strictEqual(tryApplyCommand(s0, floatCmd('pane:x', R(), 1, { paneRecord: REC(), home: CTX_A })).applied, true, 'contrôle positif');
  });

  test('l\'entrée est RE-MATÉRIALISÉE quand le départ l\'a vidée (le dernier pane déplacé CHEZ LUI)', () => {
    const s0 = withWindow();                                   // CTX_A = exactement un float
    assert.deepStrictEqual(ws(s0).satellites[CTX_A].floats.map((f) => f.id), ['pane:f']);
    const s1 = applyCommand(s0, floatCmd('pane:f', R(99, 88, 260, 190), 4, { home: CTX_A }));
    // sans la re-matérialisation, `withSatellite` a DÉJÀ droppé l'entrée au détachement et la
    // fenêtre s'évaporerait sous son propre occupant.
    assert.notStrictEqual(ws(s1).satellites?.[CTX_A], undefined, 'la fenêtre SURVIT à un déplacement interne');
    assert.deepStrictEqual(ws(s1).satellites[CTX_A].floats, [{ id: 'pane:f', x: 99, y: 88, w: 260, h: 190, z: 4, pinned: false }], 'un seul float, au nouveau rect');
    assert.deepStrictEqual(lintLayout(s1), []);
  });

  test('seal p21 sur les DEUX sites neufs : un atterrissage INTRA-fenêtre garde le focus de sa fenêtre', () => {
    let s = withWindow();
    s = applyCommand(s, { kind: 'set-focused', paneId: 'pane:f', scope: STRUCTURAL });
    assert.strictEqual(ws(s).satellites[CTX_A].focused, 'pane:f', 'la fenêtre couronne son pane');
    // detachPane efface `sat.focused` INCONDITIONNELLEMENT (juste pour un DÉPART, faux pour un
    // atterrissage qui revient) — le jumeau racine, lui, garde le focus (pin #8).
    const sF = applyCommand(s, floatCmd('pane:f', R(1, 2, 300, 200), 9, { home: CTX_A }));
    assert.strictEqual(ws(sF).satellites[CTX_A].focused, 'pane:f', 'float-pane intra-fenêtre : la couronne TIENT');
    const sS = applyCommand(s, lift('pane:f', { home: CTX_A }));
    assert.strictEqual(ws(sS).satellites[CTX_A].focused, 'pane:f', 'lift-spatial intra-fenêtre : idem');
    assert.deepStrictEqual(lintLayout(sF), []);
    assert.deepStrictEqual(lintLayout(sS), []);
  });

  test('inverses : le MINT s\'annule en close-pane ; le MOVE intra-fenêtre est COARSE et round-trip AU BYTE', () => {
    const s0 = withWindow();
    // (1) MINT — l'undo détruit le pane né, et l'entrée suit si c'était son dernier occupant
    const mint = floatCmd('pane:new', R(), 3, { paneRecord: REC('watch'), home: CTX_A });
    const inv1 = invertCommand(s0, mint);
    assert.strictEqual(inv1.kind, 'close-pane', 'l\'undo d\'un mint DÉTRUIT');
    assert.strictEqual(JSON.stringify(applyCommand(applyCommand(s0, mint), inv1)), JSON.stringify(s0), 'round-trip au byte');
    // (2) MOVE intra-fenêtre — moveInverse bail `home !== root` ⇒ coarse, et c'est CORRECT
    const move = floatCmd('pane:f', R(77, 66, 240, 180), 5, { home: CTX_A });
    const inv2 = invertCommand(s0, move);
    assert.strictEqual(inv2.kind, 'replace-layout', 'toute surface non-racine s\'inverse COARSE (bail scellé)');
    assert.strictEqual(JSON.stringify(applyCommand(applyCommand(s0, move), inv2)), JSON.stringify(s0), 'round-trip au byte');
    // (3) l'undo MONO-PAS de la pile réelle (la sonde permanente de la campagne)
    const h = createUndoHistory();
    h.record(s0, move);
    const s1 = applyCommand(s0, move);
    assert.strictEqual(JSON.stringify(applyCommand(s1, h.undo())), JSON.stringify(s0), 'un pas d\'undo restaure l\'octet');
    assert.strictEqual(JSON.stringify(applyCommand(s0, h.redo())), JSON.stringify(s1), 'et le redo revient exactement');
  });

  test('la PORTE du fil : `home` absent OK · ctxId OK · \'root\' / \'\' / null / 42 REFUSÉS', () => {
    const base = { kind: 'float-pane', paneId: 'pane:x', rect: R(), z: 1, pinned: false, paneRecord: null, index: null, scope: paneScope('pane:x') };
    assert.strictEqual(isCommandShaped(base), true, 'absent : toute charge pré-S4-4 passe inchangée');
    assert.strictEqual(isCommandShaped({ ...base, home: CTX_A }), true);
    assert.strictEqual(isCommandShaped({ ...base, home: 'root' }), false, 'la porte refuse le SECOND encodage de « racine »');
    assert.strictEqual(isCommandShaped({ ...base, home: '' }), false, 'chaîne vide — accord S8');
    assert.strictEqual(isCommandShaped({ ...base, home: null }), false, 'null n\'est PAS « absent » : ce serait une 2e orthographe (isOptional, pas isNullOr)');
    assert.strictEqual(isCommandShaped({ ...base, home: 42 }), false);
    assert.strictEqual(isCommandShaped({ ...base, home: '__proto__' }), false, 'nom réservé');
    const liftBase = { kind: 'lift-spatial', paneId: 'pane:x', placement: SPATIAL_POSE, paneRecord: null, index: null, scope: paneScope('pane:x') };
    assert.strictEqual(isCommandShaped(liftBase), true);
    assert.strictEqual(isCommandShaped({ ...liftBase, home: CTX_A }), true);
    assert.strictEqual(isCommandShaped({ ...liftBase, home: 'root' }), false, 'le JUMEAU porte la même porte (un site frère non gardé est la classe p18)');
    assert.strictEqual(isCommandShaped({ ...liftBase, home: 42 }), false);
  });

  test('N=1 : sans `home`, aucune clé neuve n\'apparaît nulle part (parité byte mécanique)', () => {
    let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    s = applyCommand(s, floatCmd('pane:n1', R(), 1, { paneRecord: REC('watch') }));
    s = applyCommand(s, lift('pane:n2', { paneRecord: REC('gauge') }));
    s = applyCommand(s, floatCmd('pane:n1', R(5, 5, 100, 100), 2));
    const bytes = JSON.stringify(s);
    assert.strictEqual(bytes.includes('"home"'), false, 'le rider ne fuit JAMAIS dans l\'état');
    assert.strictEqual(bytes.includes('satellites'), false, 'ni le champ fenêtre — le chemin racine est intouché');
    assert.deepStrictEqual(lintLayout(s), []);
  });
});

// ── S4-4 (D) : le rider `home` sur sash / set-branch-weights ──────────────────────────────────
// MATRICE : FORWARD {les poids de la FENÊTRE bougent, ceux de la racine PAS} · INVERSE {il LIT
// et RE-VISE la même surface — sans quoi un Ctrl+Z dans le satellite déplace les sashes de la
// fenêtre principale ; round-trip au byte + undo mono-pas de la pile réelle} · REFUS {'root'
// explicite · fenêtre inconnue · fenêtre SANS arbre — jamais de retombée `?? 'root'`} ·
// PORTE {absent OK · ctxId OK · 'root'/null/42 refusés, sur les DEUX kinds} · N=1 {inchangé}.
describe('S4-4 (D) — le rider `home` : QUEL arbre le branchPath parcourt', () => {
  /** racine à 2 cellules (poids 0.5/0.5) + une FENÊTRE portant son propre arbre à 2 cellules. */
  const withWindowTree = () => {
    let s = boot();
    s = applyCommand(s, detach(s, 'pane:f', CTX_A));
    s = applyCommand(s, detach(s, 'pane:s', CTX_A));
    const base = ws(s).layout ?? ws(s);
    s = applyCommand(s, {
      kind: 'replace-layout',
      layout: {
        ...base,
        satellites: {
          [CTX_A]: {
            splitTree: {
              root: {
                kind: 'branch', children: [
                  // poids DISCRIMINANTS (≠ ceux de la racine [1,1]) : sinon un inverse qui LIT
                  // le mauvais arbre rend la bonne réponse par coïncidence (classe seal p24).
                  { weight: 3, node: { kind: 'leaf', id: 'cell:w-1', group: { members: ['pane:f'], active: 'pane:f' } } },
                  { weight: 1, node: { kind: 'leaf', id: 'cell:w-2', group: { members: ['pane:s'], active: 'pane:s' } } },
                ],
              },
              rootOrientation: 'row',
            },
            floats: [], spatial: [], focused: null,
          },
        },
      },
      scope: STRUCTURAL,
    });
    assert.deepStrictEqual(lintLayout(s), [], 'la fixture est door-legal ET lint-clean');
    return s;
  };
  const weightsOf = (tree) => tree.root.children.map((c) => c.weight);
  const satTree = (s) => ws(s).satellites[CTX_A].splitTree;

  test('FORWARD : le sash tiré dans la FENÊTRE bouge SES poids — la racine ne bouge pas d\'un byte', () => {
    const s0 = withWindowTree();
    const rootBefore = JSON.stringify(ws(s0).splitTree);
    const s1 = applyCommand(s0, { kind: 'sash', branchPath: [], seam: 0, deltaFraction: 0.2, home: CTX_A, scope: STRUCTURAL });
    assert.deepStrictEqual(weightsOf(satTree(s1)), [3.8, 0.19999999999999996], 'les poids de la FENÊTRE ont bougé (un poids est un RATIO — le delta est mis à l\'échelle de la SOMME, lois p37-p40)');
    assert.strictEqual(JSON.stringify(ws(s1).splitTree), rootBefore, 'l\'arbre RACINE est intact');
    assert.deepStrictEqual(lintLayout(s1), []);
    // et set-branch-weights, son jumeau
    const s2 = applyCommand(s0, { kind: 'set-branch-weights', branchPath: [], weights: [0.25, 0.75], home: CTX_A, scope: STRUCTURAL });
    assert.deepStrictEqual(weightsOf(satTree(s2)), [0.25, 0.75]);
    assert.strictEqual(JSON.stringify(ws(s2).splitTree), rootBefore, 'idem : le jumeau ne touche pas la racine');
  });

  test('SANS `home`, la racine reste la cible — parité byte du chemin scellé', () => {
    const s0 = withWindowTree();
    const satBefore = JSON.stringify(satTree(s0));
    const s1 = applyCommand(s0, { kind: 'sash', branchPath: [], seam: 0, deltaFraction: 0.2, scope: STRUCTURAL });
    assert.deepStrictEqual(weightsOf(ws(s1).splitTree), [1.4, 0.6], 'la RACINE bouge');
    assert.strictEqual(JSON.stringify(satTree(s1)), satBefore, 'et la fenêtre ne bouge pas');
    assert.strictEqual(JSON.stringify(s1).includes('"home"'), false, 'aucune clé neuve dans l\'état');
  });

  test('★ INVERSE : le Ctrl+Z d\'un sash de fenêtre reste DANS la fenêtre (le trou que (D) paie)', () => {
    const s0 = withWindowTree();
    const cmd = { kind: 'sash', branchPath: [], seam: 0, deltaFraction: 0.2, home: CTX_A, scope: STRUCTURAL };
    const inv = invertCommand(s0, cmd);
    assert.strictEqual(inv.kind, 'set-branch-weights');
    assert.strictEqual(inv.home, CTX_A, 'l\'inverse PORTE la surface — sinon il s\'applique à la racine');
    assert.deepStrictEqual(inv.weights, [3, 1], 'et il a LU les poids de la FENÊTRE ([3,1]), pas ceux de la racine ([1,1])');
    const s1 = applyCommand(s0, cmd);
    const s2 = applyCommand(s1, inv);
    assert.strictEqual(JSON.stringify(s2), JSON.stringify(s0), 'round-trip AU BYTE');
    // la pile réelle, un pas (la sonde permanente de la campagne)
    const h = createUndoHistory();
    h.record(s0, cmd);
    assert.strictEqual(JSON.stringify(applyCommand(s1, h.undo())), JSON.stringify(s0), 'un pas d\'undo restaure l\'octet');
    assert.strictEqual(JSON.stringify(applyCommand(s0, h.redo())), JSON.stringify(s1), 'et le redo revient exactement');
  });

  test('INVERSE du jumeau set-branch-weights : même surface, même round-trip', () => {
    const s0 = withWindowTree();
    const cmd = { kind: 'set-branch-weights', branchPath: [], weights: [0.25, 0.75], home: CTX_A, scope: STRUCTURAL };
    const inv = invertCommand(s0, cmd);
    assert.strictEqual(inv.home, CTX_A);
    assert.deepStrictEqual(inv.weights, [3, 1], 'les poids de la FENÊTRE, discriminants');
    assert.strictEqual(JSON.stringify(applyCommand(applyCommand(s0, cmd), inv)), JSON.stringify(s0));
    // …et sans rider, l'inverse n'en porte AUCUN (parité byte de la commande émise)
    const invRoot = invertCommand(s0, { kind: 'set-branch-weights', branchPath: [], weights: [0.25, 0.75], scope: STRUCTURAL });
    assert.strictEqual(Object.hasOwn(invRoot, 'home'), false, 'aucune clé `home` sur un inverse racine');
  });

  test('REFUS : `root` explicite · fenêtre inconnue · fenêtre SANS ARBRE (jamais de retombée `?? root`)', () => {
    const s0 = withWindowTree();
    const rootWeights = JSON.stringify(weightsOf(ws(s0).splitTree));
    const refused = (home, re, why) => {
      const r = tryApplyCommand(s0, { kind: 'sash', branchPath: [], seam: 0, deltaFraction: 0.2, home, scope: STRUCTURAL });
      assert.strictEqual(r.applied, false, why);
      assert.strictEqual(r.state, s0, `${why} — zéro mutation`);
      assert.throws(() => applyCommand(s0, { kind: 'sash', branchPath: [], seam: 0, deltaFraction: 0.2, home, scope: STRUCTURAL }), re, `${why} — motif`);
    };
    refused('root', /'root' is not a window id/, '`root` explicite');
    refused('ctx-jamais-vu', /unknown \(a placement never creates a window\)/, 'fenêtre inconnue — une commande dont le `home` a disparu au rebase est REFUSÉE, jamais re-visée sur la racine');
    // une fenêtre VIVANTE mais floats-only (l'état de NAISSANCE de tout satellite) n'a pas d'arbre
    let sB = boot();
    sB = applyCommand(sB, detach(sB, 'pane:f', CTX_B));
    const rB = tryApplyCommand(sB, { kind: 'sash', branchPath: [], seam: 0, deltaFraction: 0.2, home: CTX_B, scope: STRUCTURAL });
    assert.strictEqual(rB.applied, false, 'une fenêtre floats-only n\'a pas de sash à tirer');
    assert.throws(() => applyCommand(sB, { kind: 'sash', branchPath: [], seam: 0, deltaFraction: 0.2, home: CTX_B, scope: STRUCTURAL }), /holds no tree/);
    assert.strictEqual(JSON.stringify(weightsOf(ws(s0).splitTree)), rootWeights, 'et la racine n\'a JAMAIS été touchée par ces refus');
  });

  test('la PORTE du fil porte le rider sur les DEUX kinds', () => {
    const sash = { kind: 'sash', branchPath: [], seam: 0, deltaFraction: 0.1, scope: STRUCTURAL };
    const sbw = { kind: 'set-branch-weights', branchPath: [], weights: [0.5, 0.5], scope: STRUCTURAL };
    for (const [name, base] of [['sash', sash], ['set-branch-weights', sbw]]) {
      assert.strictEqual(isCommandShaped(base), true, `${name}: absent — charge pré-S4-4 inchangée`);
      assert.strictEqual(isCommandShaped({ ...base, home: CTX_A }), true, `${name}: ctxId`);
      assert.strictEqual(isCommandShaped({ ...base, home: 'root' }), false, `${name}: pas de 2e orthographe de « racine »`);
      assert.strictEqual(isCommandShaped({ ...base, home: null }), false, `${name}: null n'est pas « absent »`);
      assert.strictEqual(isCommandShaped({ ...base, home: 42 }), false, `${name}: type`);
      assert.strictEqual(isCommandShaped({ ...base, home: '' }), false, `${name}: accord S8`);
    }
  });
});

// ── S4-4 (C) : `seed-window-cell` — la NAISSANCE de l'arbre d'une fenêtre ──────────────────────
// MATRICE : FORWARD {le float devient la 1ʳᵉ cellule, la lane quitte le pane, l'arbre naît en
// 'row' ; depuis la lane SPATIALE aussi} · ORDRE {il DÉPLACE avant de POSER — un « placed twice »
// deviendrait canonique, ce kind ne portant aucune charge verbatim il n'est PAS lint-gaté} ·
// LINT-CLEAN PAR CONSTRUCTION (la preuve que le design exige, sur toute la matrice légale) ·
// REFUS {fenêtre inconnue · 'root' · déjà un arbre · pane d'une AUTRE surface · pane STASHÉ ·
// cellId non unique GLOBALEMENT · noms de prototype} · INVERSE {exact via le rider (B), l'arbre
// se recollapse à null, round-trip au byte, undo/redo mono-pas} · PORTE du fil.
describe('S4-4 (C) — `seed-window-cell` : le premier arbre d\'une fenêtre', () => {
  const seed = (toWindow, cellId, paneId) => ({ kind: 'seed-window-cell', toWindow, cellId, paneId, scope: STRUCTURAL });
  /** une fenêtre NÉE floats-only (l'état de naissance de tout satellite). */
  const born = () => {
    const s = applyCommand(boot(), detach(boot(), 'pane:f', CTX_A));
    assert.strictEqual(ws(s).satellites[CTX_A].splitTree, null, 'tout satellite NAÎT sans arbre');
    return s;
  };

  test('FORWARD : le float devient la PREMIÈRE cellule — la lane est vidée, l\'arbre naît, lint clean', () => {
    const s0 = born();
    const s1 = applyCommand(s0, seed(CTX_A, 'cell:w-first', 'pane:f'));
    const sat = ws(s1).satellites[CTX_A];
    assert.deepStrictEqual(sat.floats, [], 'le pane a QUITTÉ la lane flottante (sinon : placed twice)');
    assert.deepStrictEqual(sat.splitTree, {
      root: { kind: 'leaf', id: 'cell:w-first', group: { members: ['pane:f'], active: 'pane:f' } },
      rootOrientation: 'row',
    }, 'un arbre à une feuille, même axe de départ que celui que defaultWorkspace donne à la racine');
    assert.deepStrictEqual(lintLayout(s1), [], 'LINT-CLEAN PAR CONSTRUCTION — la preuve exigée : ce kind ne porte aucune charge verbatim, donc le hub ne le lint PAS ; un état sale deviendrait CANONIQUE et faux-rejetterait toute commande gatée à vie');
    assert.strictEqual(locatePane(ws(s1), 'pane:f').home, CTX_A);
    assert.strictEqual(findLeaf(ws(s1).splitTree, 'cell:w-first'), null, 'la cellule n\'existe PAS dans l\'arbre racine');
  });

  test('FORWARD depuis la lane SPATIALE : même naissance, lane spatiale vidée', () => {
    let s = boot();
    s = applyCommand(s, detach(s, 'pane:s', CTX_A));            // arrive en FLOAT dans la fenêtre
    s = applyCommand(s, lift('pane:s', { home: CTX_A }));        // …puis passe en SPATIAL chez elle (rider (B))
    assert.strictEqual(ws(s).satellites[CTX_A].spatial.length, 1);
    const s1 = applyCommand(s, seed(CTX_A, 'cell:w-sp', 'pane:s'));
    assert.deepStrictEqual(ws(s1).satellites[CTX_A].spatial, [], 'la lane SPATIALE est vidée');
    assert.strictEqual(ws(s1).satellites[CTX_A].splitTree.root.id, 'cell:w-sp');
    assert.deepStrictEqual(lintLayout(s1), []);
  });

  test('REFUS : fenêtre inconnue · `root` · DÉJÀ un arbre · pane d\'une autre surface · pane STASHÉ · cellId pris · prototype', () => {
    const s0 = born();
    const refused = (cmd, re, why) => {
      const r = tryApplyCommand(s0, cmd);
      assert.strictEqual(r.applied, false, why);
      assert.strictEqual(r.state, s0, `${why} — zéro mutation`);
      assert.throws(() => applyCommand(s0, cmd), re, `${why} — motif`);
    };
    refused(seed('ctx-jamais-vu', 'cell:z', 'pane:f'), /unknown \(a placement never creates a window\)/, 'fenêtre inconnue');
    refused(seed('root', 'cell:z', 'pane:f'), /'root' is not a window id \(the root surface always holds a tree\)/, '`root` : le motif DIT pourquoi (pas « omettez le champ » — il n\'est pas optionnel ici)');
    refused(seed('__proto__', 'cell:z', 'pane:f'), /unknown \(a placement never creates a window\)/, 'nom de prototype — satelliteOf est hasOwn-gardé');
    refused(seed(CTX_A, 'cell:b', 'pane:f'), /already exists \(dispatch mints fresh ids\)/, 'cellId déjà pris DANS L\'ARBRE RACINE (les ids de cellule sont des mints GLOBAUX)');
    refused(seed(CTX_A, 'cell:z', 'pane:b'), /lives on 'root', not in window/, 'un pane de la RACINE : un seed n\'est pas un déménageur (detach-pane l\'amène d\'abord)');
    refused(seed(CTX_A, 'cell:z', 'pane:c'), /lives on 'root', not in window/, 'un pane STASHÉ : la lane stash est RACINE, donc la même ligne l\'attrape — aucun garde séparé à écrire');
    // ★ sceau p4 [MED] : l'axe FENÊTRE→FENÊTRE ici aussi (le mutant `=== 'root'` passait tout —
    // sous lui, le pane de B devient la PREMIÈRE CELLULE de A, lint []).
    let ab = applyCommand(born(), detach(born(), 'pane:s', CTX_B));
    const crossSeed = seed(CTX_A, 'cell:z', 'pane:s');
    const rc = tryApplyCommand(ab, crossSeed);
    assert.strictEqual(rc.applied, false, 'un pane de la fenêtre B ne peut pas semer l\'arbre de la fenêtre A');
    assert.strictEqual(rc.state, ab, 'zéro mutation');
    assert.throws(() => applyCommand(ab, crossSeed), new RegExp(`lives on '${CTX_B}', not in window '${CTX_A}'`), 'le motif NOMME les deux fenêtres');
    refused(seed(CTX_A, 'cell:z', 'pane:absent'), /pane 'pane:absent' unknown/, 'pane inexistant');
    // …et une DEUXIÈME naissance sur la même fenêtre
    const s1 = applyCommand(s0, seed(CTX_A, 'cell:w-first', 'pane:f'));
    const r2 = tryApplyCommand(s1, seed(CTX_A, 'cell:w-second', 'pane:f'));
    assert.strictEqual(r2.applied, false, 'une fenêtre n\'a qu\'UNE naissance d\'arbre');
    assert.throws(() => applyCommand(s1, seed(CTX_A, 'cell:w-second', 'pane:f')), /already holds a tree/);
    // contrôle positif : le seed légal passe
    assert.strictEqual(tryApplyCommand(s0, seed(CTX_A, 'cell:z', 'pane:f')).applied, true);
  });

  test('l\'ordre MOVE-puis-POSE est load-bearing : un seed ne produit JAMAIS « placed twice »', () => {
    // Le kind ne porte aucune charge verbatim ⇒ hors carriesVerbatimPayload ⇒ le hub ne le lint
    // pas. C'est donc au reducer d'être propre PAR CONSTRUCTION, sur toute la matrice légale.
    for (const [name, mk] of [
      ['float seul', () => born()],
      ['float parmi deux', () => { let s = boot(); s = applyCommand(s, detach(s, 'pane:f', CTX_A)); return applyCommand(s, detach(s, 'pane:s', CTX_A)); }],
      ['pane focusé de la fenêtre', () => applyCommand(born(), { kind: 'set-focused', paneId: 'pane:f', scope: STRUCTURAL })],
    ]) {
      const s1 = applyCommand(mk(), seed(CTX_A, 'cell:w-x', 'pane:f'));
      assert.deepStrictEqual(lintLayout(s1), [], `${name}: lint clean`);
      const placed = JSON.stringify(s1).split('"pane:f"').length - 1;
      assert.ok(placed >= 1, `${name}: le pane est placé`);
      assert.strictEqual(ws(s1).satellites[CTX_A].floats.some((f) => f.id === 'pane:f'), false, `${name}: et PLUS dans la lane de départ`);
    }
  });

  test('seal p21 : le pane qui portait le focus de sa fenêtre le GARDE en devenant sa première cellule', () => {
    const s0 = applyCommand(born(), { kind: 'set-focused', paneId: 'pane:f', scope: STRUCTURAL });
    assert.strictEqual(ws(s0).satellites[CTX_A].focused, 'pane:f');
    const s1 = applyCommand(s0, seed(CTX_A, 'cell:w-first', 'pane:f'));
    assert.strictEqual(ws(s1).satellites[CTX_A].focused, 'pane:f', 'detachPane efface `sat.focused` au départ — un atterrissage chez soi le rend');
    assert.deepStrictEqual(lintLayout(s1), []);
  });

  test('INVERSE exact via le rider (B) : l\'arbre se recollapse à null, round-trip AU BYTE', () => {
    let s0 = born();
    // ★ sceau p3 [MED] : `pinned: f.pinned` de l'inverse n'était couvert par RIEN — le mutant
    // `pinned → false` passait 2521/2521 alors que son jumeau `z → 0` mourait. Aucune fixture
    // n'épinglait un float de fenêtre, et `pin-float` était absent du vocabulaire du fuzz.
    s0 = applyCommand(s0, { kind: 'pin-float', paneId: 'pane:f', pinned: true, scope: paneScope('pane:f') });
    assert.strictEqual(ws(s0).satellites[CTX_A].floats[0].pinned, true, 'le float de la fenêtre est ÉPINGLÉ');
    const before = JSON.stringify(ws(s0).satellites[CTX_A].floats);   // capturé APRÈS l'épinglage
    const cmd = seed(CTX_A, 'cell:w-first', 'pane:f');
    const inv = invertCommand(s0, cmd);
    assert.strictEqual(inv.kind, 'float-pane', 'le retour exact est un float-pane… porté par la surface');
    assert.strictEqual(inv.pinned, true, 'et il RESTITUE l\'épinglage (un `false` en dur laisse le float dé-épinglé après undo)');
    assert.strictEqual(inv.home, CTX_A, '…et c\'est le rider (B) qui le permet — sans lui, l\'undo rapatrierait le pane dans la fenêtre PRINCIPALE');
    const s1 = applyCommand(s0, cmd);
    const s2 = applyCommand(s1, inv);
    assert.strictEqual(ws(s2).satellites[CTX_A].splitTree, null, 'l\'arbre se recollapse à null (le bras satellite de detachPane n\'a pas de plancher)');
    assert.strictEqual(JSON.stringify(ws(s2).satellites[CTX_A].floats), before, 'rect/z/pinned/index restaurés à l\'identique');
    assert.strictEqual(JSON.stringify(s2), JSON.stringify(s0), 'round-trip AU BYTE');
    const h = createUndoHistory();
    h.record(s0, cmd);
    assert.strictEqual(JSON.stringify(applyCommand(s1, h.undo())), JSON.stringify(s0), 'un pas d\'undo');
    assert.strictEqual(JSON.stringify(applyCommand(s0, h.redo())), JSON.stringify(s1), 'un pas de redo');
    // depuis la lane SPATIALE, l'inverse est un lift-spatial porté de la même façon
    let sp = boot();
    sp = applyCommand(sp, detach(sp, 'pane:s', CTX_A));
    sp = applyCommand(sp, lift('pane:s', { home: CTX_A }));
    const invSp = invertCommand(sp, seed(CTX_A, 'cell:w-sp', 'pane:s'));
    assert.strictEqual(invSp.kind, 'lift-spatial');
    assert.strictEqual(invSp.home, CTX_A);
    assert.strictEqual(JSON.stringify(applyCommand(applyCommand(sp, seed(CTX_A, 'cell:w-sp', 'pane:s')), invSp)), JSON.stringify(sp), 'round-trip au byte depuis le spatial');
  });

  test('★ passe 1 [MED] : DEUX fenêtres, la cible NON-PREMIÈRE, DEUX résidents spatiaux, index NON-QUEUE', () => {
    // Trois trous d'une même famille — la dimension COLLECTION-PAR-CLÉ (loi p24) croisée avec la
    // dimension POSITION-DANS-LA-LANE (loi p13/p23) — sur les sites neufs de S4-4 :
    //  · l'inverse SPATIAL de seed-window-cell rendait `index: null` sans rougir (mesuré
    //    SURVIVANT : une seule pose par fenêtre partout, donc null ≡ 0) ;
    //  · le bras lift-spatial résolvant la PREMIÈRE clé au lieu de `home` ne mourait que par le
    //    FUZZ (mesuré : les deux variantes tuées par lui SEUL) — un tueur dépendant de la graine
    //    n'est pas un témoin. Ici il devient déterministe.
    let s = boot();
    s = applyCommand(s, detach(s, 'pane:f', CTX_A));              // CTX_A entre PREMIER dans le record…
    s = applyCommand(s, detach(s, 'pane:s', CTX_B));              // …la CIBLE est CTX_B, non-première
    s = applyCommand(s, detach(s, 'pane:b', CTX_B));
    s = applyCommand(s, detach(s, 'pane:c2', CTX_B));
    assert.deepStrictEqual(Object.keys(ws(s).satellites), [CTX_A, CTX_B], 'l\'ordre d\'insertion fait de CTX_B la NON-PREMIÈRE clé');
    // trois résidents SPATIAUX dans la cible (deux suffisent à discriminer, trois discriminent
    // aussi « tête » de « queue » d'un cran)
    s = applyCommand(s, lift('pane:s', { home: CTX_B }));
    s = applyCommand(s, lift('pane:b', { home: CTX_B }));
    s = applyCommand(s, lift('pane:c2', { home: CTX_B }));
    const lanes = (st, k) => ({ floats: ws(st).satellites[k]?.floats.map((f) => f.id) ?? [], spatial: ws(st).satellites[k]?.spatial.map((x) => x.id) ?? [] });
    assert.deepStrictEqual(lanes(s, CTX_B).spatial, ['pane:s', 'pane:b', 'pane:c2']);
    const aBefore = JSON.stringify(lanes(s, CTX_A));

    // (1) ADRESSE : un lift dans la NON-PREMIÈRE fenêtre n'atterrit QUE là
    const sL = applyCommand(s, lift('pane:c2', { home: CTX_B, index: 0 }));
    assert.deepStrictEqual(lanes(sL, CTX_B).spatial, ['pane:c2', 'pane:s', 'pane:b'], 'index 0 dans la BONNE fenêtre (une résolution par 1ʳᵉ clé poserait la pose chez CTX_A)');
    assert.strictEqual(JSON.stringify(lanes(sL, CTX_A)), aBefore, 'CTX_A n\'a pas bougé d\'un byte');
    assert.deepStrictEqual(lintLayout(sL), []);
    // (2) ADRESSE, jumeau float : même loi
    const sF = applyCommand(s, floatCmd('pane:c2', R(3, 4, 130, 95), 6, { home: CTX_B, index: 0 }));
    assert.deepStrictEqual(lanes(sF, CTX_B).floats, ['pane:c2'], 'le float atterrit dans CTX_B');
    assert.strictEqual(JSON.stringify(lanes(sF, CTX_A)), aBefore, 'et CTX_A reste intacte');

    // (3) INVERSE du seed depuis une pose NON-QUEUE : l'index doit être RESTAURÉ
    const cmd = { kind: 'seed-window-cell', toWindow: CTX_B, cellId: 'cell:w-seeded', paneId: 'pane:s', scope: STRUCTURAL };
    const inv = invertCommand(s, cmd);
    assert.strictEqual(inv.kind, 'lift-spatial');
    assert.strictEqual(inv.home, CTX_B, 'l\'inverse vise la NON-PREMIÈRE fenêtre');
    assert.strictEqual(inv.index, 0, 'et il porte l\'index EXACT (un `null` ferait ré-atterrir la pose en QUEUE)');
    const s1 = applyCommand(s, cmd);
    assert.strictEqual(ws(s1).satellites[CTX_B].splitTree.root.id, 'cell:w-seeded');
    assert.deepStrictEqual(lanes(s1, CTX_B).spatial, ['pane:b', 'pane:c2'], 'la pose a quitté la lane');
    const s2 = applyCommand(s1, inv);
    assert.deepStrictEqual(lanes(s2, CTX_B).spatial, ['pane:s', 'pane:b', 'pane:c2'], 'l\'undo la remet À SA PLACE, pas en queue');
    // ★ Le byte tient ICI parce que la cible est la DERNIÈRE clé : `withSatellite` RÉ-APPEND la
    // clé écrite, donc viser une fenêtre du MILIEU réordonnerait `satellites` et seul le
    // deepEqual tiendrait. Ce réordre est un RULÉ NON PAYABLE de la campagne (handoff:1018,
    // « réordre clés satellites undo 2+ fenêtres — deepEqual tient ») : la conséquence mesurée
    // est nulle, et c'est pourquoi la sonde du fuzz compare en deepStrictEqual. On l'ÉCRIT ici
    // pour qu'un futur témoin visant une clé médiane ne prenne pas le rulé pour une régression.
    assert.strictEqual(JSON.stringify(s2), JSON.stringify(s), 'round-trip AU BYTE (cible = dernière clé)');
    assert.deepStrictEqual(s2, s, 'et au deepEqual — la garantie qui vaut pour une cible MÉDIANE aussi');
    const h = createUndoHistory();
    h.record(s, cmd);
    assert.deepStrictEqual(applyCommand(s1, h.undo()), s, 'un pas d\'undo de la pile réelle');
  });

  test('★ sceau p4 [MED] : l\'index FLOAT de l\'inverse du seed — trois floats, cible MÉDIANE', () => {
    // La passe 1 avait payé la moitié SPATIALE (trois poses, cible médiane) et laissé la moitié
    // FLOAT dépendante de la graine : le témoin (C) n'a qu'UN float, donc `index: null ≡ 0` et
    // seuls les deux fuzz rougissaient. Par le corollaire de la passe 1, un tueur-fuzz n'est pas
    // une couverture — voici le témoin déterministe.
    let s = boot();
    s = applyCommand(s, detach(s, 'pane:f', CTX_A));
    s = applyCommand(s, detach(s, 'pane:s', CTX_A));
    s = applyCommand(s, detach(s, 'pane:b', CTX_A));
    const ids = (st) => ws(st).satellites[CTX_A].floats.map((f) => f.id);
    assert.deepStrictEqual(ids(s), ['pane:f', 'pane:s', 'pane:b'], 'trois floats dans la fenêtre');
    const cmd = seed(CTX_A, 'cell:w-mid', 'pane:s');            // la cible est le float MÉDIAN
    const inv = invertCommand(s, cmd);
    assert.strictEqual(inv.kind, 'float-pane');
    assert.strictEqual(inv.index, 1, 'l\'inverse porte l\'index EXACT (un `null` le ferait ré-atterrir en QUEUE)');
    const s1 = applyCommand(s, cmd);
    assert.deepStrictEqual(ids(s1), ['pane:f', 'pane:b'], 'le médian a quitté la lane');
    const s2 = applyCommand(s1, inv);
    assert.deepStrictEqual(ids(s2), ['pane:f', 'pane:s', 'pane:b'], 'l\'undo le remet AU MILIEU, pas en queue');
    assert.deepStrictEqual(s2, s, 'round-trip exact');
  });

  test('la PORTE du fil : trois ids, la fenêtre par le gate de namespace partagé', () => {
    const base = seed(CTX_A, 'cell:z', 'pane:f');
    assert.strictEqual(isCommandShaped(base), true);
    assert.strictEqual(isCommandShaped({ ...base, toWindow: 'root' }), false, 'accord S8 : `root` n\'est pas un ctxId');
    assert.strictEqual(isCommandShaped({ ...base, toWindow: '' }), false, 'ni la chaîne vide');
    assert.strictEqual(isCommandShaped({ ...base, toWindow: '__proto__' }), false, 'ni un nom réservé');
    assert.strictEqual(isCommandShaped({ ...base, toWindow: 42 }), false);
    assert.strictEqual(isCommandShaped({ ...base, cellId: 42 }), false);
    // ★ `isSafeId('')` est VRAI (seul RESERVED_IDS le borne) : la porte du fil LAISSE PASSER un
    // paneId vide, et c'est le REDUCER qui le refuse (« pane '' unknown »). C'est la division du
    // travail scellée — et exactement la raison d'être d'`isWindowCtxId` pour l'axe FENÊTRE, où
    // la même tolérance aurait minté un satellites[''] qu'aucun hello n'adopte (accord S8).
    assert.strictEqual(isCommandShaped({ ...base, paneId: '' }), true, 'la porte tolère (isSafeId), …');
    assert.strictEqual(tryApplyCommand(born(), { ...base, paneId: '' }).applied, false, '… le reducer refuse');
    const { cellId: _drop, ...noCell } = base;
    void _drop;
    assert.strictEqual(isCommandShaped(noCell), false, 'un membre ABSENT n\'est pas toléré (le rider optionnel, c\'est `home`, pas ceux-ci)');
  });
});

// ── S4-4 : LA MATRICE DES AXES (fermeture systématique, sceau p1→p4) ──────────────────────────
// Quatre passes de sceau ont trouvé quatre trous, TOUS de la même méta-classe : un témoin
// n'exerçait qu'UNE cellule d'un espace à plusieurs axes (une seule fenêtre · un seul résident de
// lane · l'axe racine seul · l'index de queue seul). Plutôt que de découvrir la cinquième cellule
// à la passe suivante, on énumère les axes et on asserte les invariants à CHAQUE cellule :
//   axe 1  POSITION DE LA FENÊTRE dans le registre par clé : première · MÉDIANE · dernière
//   axe 2  POSITION DANS LA LANE                           : tête · MILIEU · queue (index null)
//   axe 3  SURFACE SOURCE du pane                          : la fenêtre CIBLE · une AUTRE fenêtre
//   axe 4  LANE                                            : float · spatial
// Invariants assertés partout : l'atterrissage est dans la fenêtre CIBLE et sa position est celle
// demandée · les AUTRES fenêtres ne bougent pas d'un byte · lint clean · l'inverse porte `home` ET
// la position, et round-trip · une source d'une AUTRE fenêtre est REFUSÉE sans muter, avec un
// motif qui nomme les deux fenêtres.
describe('S4-4 — la MATRICE des axes (fenêtre × position × source × lane)', () => {
  const W = ['ctx-mx-a', 'ctx-mx-b', 'ctx-mx-c'];      // l'ordre d'INSERTION fait first/middle/last
  /** trois fenêtres, chacune avec trois floats — la base de toutes les cellules. */
  const three = () => {
    let s = boot();
    for (const [i, w] of W.entries()) {
      for (const p of ['x', 'y', 'z']) {
        const pane = `pane:m${i}${p}`;
        s = applyCommand(s, floatCmd(pane, R(10 + i, 20, 120, 90), 1, { paneRecord: REC('watch') }));
        s = applyCommand(s, detach(s, pane, w));
      }
    }
    assert.deepStrictEqual(Object.keys(ws(s).satellites), W, 'l\'ordre d\'insertion est celui attendu');
    assert.deepStrictEqual(lintLayout(s), []);
    return s;
  };
  const lanesOf = (st, k) => JSON.stringify({ f: ws(st).satellites[k]?.floats ?? [], s: ws(st).satellites[k]?.spatial ?? [] });
  const idsIn = (st, k, lane) => (lane === 'float' ? ws(st).satellites[k].floats : ws(st).satellites[k].spatial).map((e) => e.id);

  test('ATTERRISSAGE : chaque (fenêtre × position × lane) atterrit chez la CIBLE, à la position demandée, sans toucher les autres', () => {
    let cells = 0;
    for (const [wi, target] of W.entries()) {
      for (const lane of ['float', 'spatial']) {
        // trois résidents de CETTE lane dans la fenêtre cible (la lane float les a déjà)
        let base = three();
        if (lane === 'spatial') for (const p of ['x', 'y', 'z']) base = applyCommand(base, lift(`pane:m${wi}${p}`, { home: target }));
        assert.strictEqual(idsIn(base, target, lane).length, 3, `${target}/${lane}: trois résidents`);
        const others = W.filter((k) => k !== target).map((k) => [k, lanesOf(base, k)]);
        const mover = `pane:m${wi}z`;                   // un résident de la CIBLE (source légale)
        for (const index of [0, 1, null]) {
          const cmd = lane === 'float'
            ? floatCmd(mover, R(7, 8, 130, 95), 9, { home: target, index })
            : lift(mover, { home: target, index });
          const out = applyCommand(base, cmd);
          const got = idsIn(out, target, lane);
          const expected = index === null ? ['pane:m' + wi + 'x', 'pane:m' + wi + 'y', mover]
            : index === 0 ? [mover, 'pane:m' + wi + 'x', 'pane:m' + wi + 'y']
              : ['pane:m' + wi + 'x', mover, 'pane:m' + wi + 'y'];
          assert.deepStrictEqual(got, expected, `${target}/${lane}/index=${index}: la position demandée`);
          for (const [k, before] of others) assert.strictEqual(lanesOf(out, k), before, `${target}/${lane}/index=${index}: la fenêtre ${k} n'a pas bougé d'un byte`);
          assert.deepStrictEqual(lintLayout(out), [], `${target}/${lane}/index=${index}: lint`);
          // l'inverse porte la surface ET la position, et round-trip
          const inv = invertCommand(base, cmd);
          assert.strictEqual(inv.kind, 'replace-layout', `${target}/${lane}/index=${index}: un MOVE intra-fenêtre s'inverse coarse (bail scellé)`);
          assert.deepStrictEqual(applyCommand(out, inv), base, `${target}/${lane}/index=${index}: round-trip`);
          cells += 1;
        }
      }
    }
    assert.strictEqual(cells, 18, 'les 18 cellules (3 fenêtres × 2 lanes × 3 positions) sont exercées');
  });

  test('SOURCE ÉTRANGÈRE : un pane d\'une AUTRE fenêtre est refusé sur les trois verbes, à chaque position de clé', () => {
    const base = three();
    let refusals = 0;
    for (const [wi, target] of W.entries()) {
      for (const source of W.filter((k) => k !== target)) {
        const si = W.indexOf(source);
        const alien = `pane:m${si}x`;                   // vit dans `source`, PAS dans `target`
        void wi;
        for (const [label, cmd] of [
          ['float-pane', floatCmd(alien, R(), 4, { home: target })],
          ['lift-spatial', lift(alien, { home: target })],
          ['seed-window-cell', { kind: 'seed-window-cell', toWindow: target, cellId: `cell:mx-${refusals}`, paneId: alien, scope: STRUCTURAL }],
        ]) {
          const r = tryApplyCommand(base, cmd);
          assert.strictEqual(r.applied, false, `${label}: ${source} → ${target} refusé`);
          assert.strictEqual(r.state, base, `${label}: ${source} → ${target} sans mutation`);
          assert.throws(() => applyCommand(base, cmd), new RegExp(`lives on '${source}'`), `${label}: le motif nomme la fenêtre SOURCE`);
          refusals += 1;
        }
      }
    }
    assert.strictEqual(refusals, 18, 'les 18 refus (3 cibles × 2 sources × 3 verbes) sont exercés');
  });

  test('SEED : la naissance d\'arbre à chaque position de clé, depuis chaque lane, avec l\'inverse EXACT', () => {
    let cells = 0;
    for (const [wi, target] of W.entries()) {
      for (const lane of ['float', 'spatial']) {
        let base = three();
        if (lane === 'spatial') for (const p of ['x', 'y', 'z']) base = applyCommand(base, lift(`pane:m${wi}${p}`, { home: target }));
        const others = W.filter((k) => k !== target).map((k) => [k, lanesOf(base, k)]);
        const mid = `pane:m${wi}y`;                     // le résident MÉDIAN (index 1)
        const cmd = { kind: 'seed-window-cell', toWindow: target, cellId: `cell:seed-${wi}-${lane}`, paneId: mid, scope: STRUCTURAL };
        const inv = invertCommand(base, cmd);
        assert.strictEqual(inv.kind, lane === 'float' ? 'float-pane' : 'lift-spatial', `${target}/${lane}: l'inverse rend la lane d'origine`);
        assert.strictEqual(inv.home, target, `${target}/${lane}: l'inverse porte la surface`);
        assert.strictEqual(inv.index, 1, `${target}/${lane}: l'inverse porte l'index MÉDIAN`);
        const out = applyCommand(base, cmd);
        assert.strictEqual(ws(out).satellites[target].splitTree.root.id, `cell:seed-${wi}-${lane}`, `${target}/${lane}: l'arbre est né`);
        assert.strictEqual(ws(out).satellites[target].splitTree.rootOrientation, 'row', `${target}/${lane}: né sur le MÊME axe que celui que defaultWorkspace donne à la racine`);
        assert.deepStrictEqual(idsIn(out, target, lane), [`pane:m${wi}x`, `pane:m${wi}z`], `${target}/${lane}: le médian a quitté la lane`);
        for (const [k, before] of others) assert.strictEqual(lanesOf(out, k), before, `${target}/${lane}: la fenêtre ${k} n'a pas bougé d'un byte`);
        assert.deepStrictEqual(lintLayout(out), [], `${target}/${lane}: lint-clean PAR CONSTRUCTION`);
        assert.deepStrictEqual(applyCommand(out, inv), base, `${target}/${lane}: round-trip exact`);
        cells += 1;
      }
    }
    assert.strictEqual(cells, 6, 'les 6 cellules de naissance (3 fenêtres × 2 lanes) sont exercées');
  });

  test('SASH : les poids de chaque fenêtre, à chaque position de clé, sans jamais toucher une voisine', () => {
    let cells = 0;
    for (const [wi, target] of W.entries()) {
      // deux cellules dans la cible ⇒ un arbre à branche (seed puis split intra-fenêtre)
      let base = three();
      base = applyCommand(base, { kind: 'seed-window-cell', toWindow: target, cellId: `cell:sa-${wi}`, paneId: `pane:m${wi}x`, scope: STRUCTURAL });
      base = applyCommand(base, split(`cell:sa-${wi}`, 'east', `cell:sb-${wi}`, `pane:m${wi}y`, null));
      // poids DISCRIMINANTS : un split frais rend [1,1] — exactement les poids de la RACINE, donc
      // un inverse qui lit le MAUVAIS arbre coïnciderait (la classe p24, ici dans MA matrice).
      base = applyCommand(base, { kind: 'set-branch-weights', branchPath: [], weights: [3, 1], home: target, scope: STRUCTURAL });
      const tree = ws(base).satellites[target].splitTree;
      assert.strictEqual(tree.root.kind, 'branch', `${target}: la fenêtre porte une BRANCHE`);
      assert.deepStrictEqual(tree.root.children.map((c) => c.weight), [3, 1], `${target}: ses poids DIFFÈRENT de ceux de la racine`);
      assert.deepStrictEqual(ws(base).splitTree.root.children.map((c) => c.weight), [1, 1], 'et la racine garde les siens');
      const others = W.filter((k) => k !== target).map((k) => [k, JSON.stringify(ws(base).satellites[k])]);
      const rootBefore = JSON.stringify(ws(base).splitTree);
      const cmd = { kind: 'sash', branchPath: [], seam: 0, deltaFraction: 0.25, home: target, scope: STRUCTURAL };
      const inv = invertCommand(base, cmd);
      assert.strictEqual(inv.home, target, `${target}: l'inverse porte la surface`);
      const out = applyCommand(base, cmd);
      assert.notStrictEqual(JSON.stringify(ws(out).satellites[target].splitTree), JSON.stringify(tree), `${target}: les poids ont bougé`);
      assert.strictEqual(JSON.stringify(ws(out).splitTree), rootBefore, `${target}: la RACINE est intacte`);
      for (const [k, before] of others) assert.strictEqual(JSON.stringify(ws(out).satellites[k]), before, `${target}: la fenêtre ${k} est intacte`);
      assert.deepStrictEqual(applyCommand(out, inv), base, `${target}: round-trip`);
      cells += 1;
    }
    assert.strictEqual(cells, 3, 'les 3 positions de clé sont exercées pour le sash');
  });
});

// ── S4-4b (T1)/(A) : LA PROJECTION — ce que CETTE fenêtre rend ─────────────────────────────────
// MATRICE : ROOT {la MÊME RÉFÉRENCE — la parité N=1 et le zéro-alloc par CONSTRUCTION, pas par
// soin} · SATELLITE {lanes substituées · `panes` PARTAGÉ · slots {} · stash [] · maximized null ·
// activeTemplateId qui TRAVERSE} · ABSENT ≡ VIDE {une entrée disparue rend exactement une entrée
// vide — le choix entre les deux MONDES vides (T6) se lit dans l'ÉTAT, jamais dans la projection}
// · TOTALITÉ {aucune clé `satellites` : une projection n'est pas un lieu où résoudre un home} ·
// SANS ARBRE {les primitives totales : leavesOf · solveLayout · treeMinSize · wouldFit ·
// ghostTreeForDrop · commandForDrop · sashDragPx}.
describe('S4-4b — la PROJECTION de surface (surfaceOf)', () => {
  test('ROOT rend la MÊME RÉFÉRENCE — la parité N=1 est une propriété de construction', () => {
    const s = boot();
    const w = ws(s);
    assert.strictEqual(surfaceOf(w, 'root'), w, 'MÊME référence : zéro alloc, zéro divergence possible');
    // et rien n'est copié : muter la référence rendue muterait l'original (on ne le fait pas,
    // on le CONSTATE — c'est ce qui interdit à la projection de dériver du modèle sur ce chemin)
    assert.strictEqual(surfaceOf(w, 'root').splitTree, w.splitTree);
  });

  test('SATELLITE : les lanes de la fenêtre, les records PARTAGÉS, et les trois champs neutralisés', () => {
    let s = applyCommand(boot(), detach(boot(), 'pane:f', CTX_A));
    s = applyCommand(s, { kind: 'set-focused', paneId: 'pane:f', scope: STRUCTURAL });
    // ★ FIXTURE DISCRIMINANTE : l'état de boot a `slots: {}` et `maximized: null`, donc « ne pas
    // les neutraliser » y serait INDISCERNABLE de les neutraliser (deux mutants mesurés
    // survivants). La racine doit donc porter des slots PEUPLÉS et un pane MAXIMISÉ.
    s = applyCommand(s, { kind: 'set-slot-entries', slotId: 'toolbar.primary', entries: [{ uid: 'w-0', item: 'i:x', options: null }], scope: STRUCTURAL });
    s = applyCommand(s, { kind: 'set-maximized', paneId: 'pane:b', scope: STRUCTURAL });
    const w = ws(s);
    assert.ok(Object.keys(w.slots).length > 0 && w.maximized !== null, 'la RACINE porte bien des slots et un maximisé');
    const surf = surfaceOf(w, CTX_A);
    assert.deepStrictEqual(surf.floats.map((f) => f.id), ['pane:f'], 'la lane flottante est CELLE de la fenêtre');
    assert.strictEqual(surf.splitTree, null, 'née floats-only : PAS d\'arbre (le chemin « surface sans arbre »)');
    assert.strictEqual(surf.focused, 'pane:f', 'la fenêtre porte SON focus');
    assert.strictEqual(surf.panes, w.panes, 'les RECORDS sont PARTAGÉS (même référence) — seuls les PLACEMENTS sont par surface');
    assert.deepStrictEqual(surf.slots, {}, 'aucun slot MALGRÉ une racine peuplée : sinon le seed de toolbar RÉÉCRIRAIT la barre de la principale');
    assert.deepStrictEqual(surf.stash, [], 'le stash est une lane RACINE — une fenêtre ne rend pas des panes qu\'elle ne tient pas');
    assert.strictEqual(surf.maximized, null, 'maximize est root-only MALGRÉ un maximisé racine (scellé S4-2)');
    // ★ sceau p10 (LOW) — FIXTURE RENDUE DISCRIMINANTE. `activeTemplateId` est null dans le boot,
    // donc l'assertion `surf.activeTemplateId === w.activeTemplateId` passait À VIDE (null === null)
    // et un mutant qui projette `null` en dur y survivait. Ses deux voisines de ce même bloc ont
    // été rendues discriminantes EXPRÈS (slots peuplés, pane maximisé) ; celle-ci — la SEULE que le
    // design (H) qualifie de « happy but accidental, hence the non-regression witness » — ne
    // l'était pas. On projette donc depuis un workspace au template NON NUL.
    assert.strictEqual(surfaceOf({ ...w, activeTemplateId: 'tpl:grid' }, CTX_A).activeTemplateId, 'tpl:grid',
      'le template TRAVERSE (design (H) — vrai par un spread, donc témoigné ici)');
    assert.strictEqual(Object.hasOwn(surf, 'satellites'), false, 'AUCUNE clé satellites : une projection n\'est pas un lieu où résoudre un home');
    // la racine n'est pas ce que la fenêtre voit — le discriminant de toute la tranche
    assert.notStrictEqual(surf.floats.length, w.floats.length, 'la lane de la fenêtre DIFFÈRE de celle de la racine');
  });

  test('ABSENTE ≡ VIDE : une entrée disparue projette exactement une entrée vide', () => {
    const s = boot();
    const w = ws(s);
    const jamais = surfaceOf(w, 'ctx-inexistante');
    assert.deepStrictEqual({ ...jamais }, { ...surfaceOf(w, 'ctx-autre-inexistante') }, 'deux fenêtres inconnues projettent la même chose');
    assert.strictEqual(jamais.splitTree, null);
    assert.deepStrictEqual(jamais.floats, []);
    assert.deepStrictEqual(jamais.spatial, []);
    assert.strictEqual(jamais.focused, null);
    // …et c'est identique à une entrée VIVANTE mais vide de placements : le choix entre les deux
    // MONDES vides (« l'espace a bougé » vs « mort de fenêtre », T6) se lit dans l'ÉTAT.
    assert.strictEqual(jamais.panes, w.panes, 'même dans le vide, les records restent partagés');
  });

  test('SANS ARBRE : les primitives sont TOTALES, pas gardées au cas par cas', () => {
    assert.deepStrictEqual(leavesOf(null), [], 'une surface sans arbre n\'a pas de cellule');
    const solved = solveLayout({ tree: null, containerCss: { w: 800, h: 600 }, dpr: 2, gutterCss: 8 });
    assert.deepStrictEqual(solved.cells, [], 'zéro cellule');
    assert.deepStrictEqual(solved.gutters, [], 'zéro gouttière');
    assert.deepStrictEqual(solved.canvasDev, { w: 1600, h: 1200 }, 'mais le CANVAS existe (le conteneur est réel même vide)');
    assert.throws(() => solveLayout({ tree: null, containerCss: { w: 8, h: 6 }, dpr: 0, gutterCss: 8 }), /invalid dpr/, 'les juges de dpr/gutter passent AVANT le court-circuit');
    assert.deepStrictEqual(treeMinSize({ tree: null, containerCss: { w: 8, h: 6 }, dpr: 1, gutterCss: 8 }), { minW: 0, minH: 0 }, 'une surface vide ne contraint rien');
    const fit = { tree: null, containerCss: { w: 800, h: 600 }, gutterCss: 8, minsOf: () => ({ minW: 0, minH: 0 }), paneMins: { minW: 0, minH: 0 } };
    assert.strictEqual(wouldFit({ kind: 'tab', cellId: 'cell:main' }, fit), false, 'aucune cible de dock');
    assert.strictEqual(ghostTreeForDrop({ kind: 'tab', cellId: 'cell:main' }, null, '__g__'), null, 'aucun fantôme à prévisualiser');
    assert.strictEqual(commandForDrop({ kind: 'tab', cellId: 'cell:main' }, { paneId: 'pane:x', paneRecord: null, newCellId: 'cell:n', tree: null }), null, 'aucune commande de dock');
    assert.throws(() => sashDragPx({ tree: null, containerCss: { w: 8, h: 6 }, dpr: 1, gutterCss: 8 }, [], 0, 5), /treeless surface/, 'et un sash sur une surface sans arbre est une entrée IMPOSSIBLE, pas une identité silencieuse');
  });
});

// ── S4-4b (E)/(T6) : LE GESTE ET LES DEUX MONDES VIDES ────────────────────────────────────────
// MATRICE : URL {le rider `pane=` est une INTENTION · un id illisible dégrade en null, il ne
// MALFORME pas l'identité · absent ⇒ pas de clé} · ENFANT {la commande matérialise `from` depuis
// l'état AUTORITAIRE ; null — jamais un throw — pour chaque cas légitimement muet : pas de rider,
// pane disparu, pane DÉJÀ ici (le F5 rejoue tout ce chemin), pane STASHÉ} · MONDES {active ·
// other (l'espace a bougé sans moi) · nowhere (mort de fenêtre)}.
describe('S4-4b (E)/(T6) — le geste de l\'enfant et les deux mondes vides', () => {
  const R0 = { x: 7, y: 8, w: 300, h: 200 };

  test('l\'URL porte `pane=` comme une INTENTION, et un rider illisible ne malforme pas l\'identité', () => {
    const url = satelliteUrl('https://x.test/chart.html?zap=1#frag', { wsName: 'Défaut', parentCtxId: 'ctx-p', ctxId: CTX_A, pane: 'pane:f' });
    assert.ok(url.includes('pane=pane%3Af') || url.includes('pane=pane:f'), `le rider est posé (${url})`);
    const claim = parseWindowClaim(url);
    assert.strictEqual(claim.t, 'satellite');
    assert.strictEqual(claim.ctxId, CTX_A);
    assert.strictEqual(claim.pane, 'pane:f', 'et relu');
    // sans rider : aucune clé, et `pane` est null (« ouverte sans rien à prendre » — une dormante
    // ré-ouverte, dont le placement est DÉJÀ dans l'état)
    const bare = satelliteUrl('https://x.test/chart.html', { wsName: 'Défaut', parentCtxId: 'ctx-p', ctxId: CTX_A });
    assert.strictEqual(bare.includes('pane='), false, 'aucune clé quand il n\'y a rien à prendre');
    assert.strictEqual(parseWindowClaim(bare).pane, null);
    // un rider illisible DÉGRADE en null : l'IDENTITÉ de la fenêtre ne peut pas dépendre d'un
    // rider décoratif (sinon un `pane` hostile empêcherait la fenêtre d'exister du tout).
    for (const bad of ['', '__proto__', 'toString']) {
      const u = new URL(bare); u.searchParams.set('pane', bad);
      const c = parseWindowClaim(u.toString());
      assert.strictEqual(c.t, 'satellite', `« ${bad} » ne malforme PAS la revendication`);
      assert.strictEqual(c.pane, null, `« ${bad} » dégrade en null`);
    }
  });

  test('L\'ENFANT COMMET : `from` matérialisé depuis l\'état AUTORITAIRE, et le silence là où il faut', () => {
    const s = boot();
    const w = ws(s);
    // depuis un FLOAT racine : le `from` reprend rect/z/pinned exacts
    const cmd = detachOnArrivalCommand(w, { paneId: 'pane:f', ctxId: CTX_A, rect: R0, z: 3 });
    assert.strictEqual(cmd.kind, 'detach-pane');
    assert.strictEqual(cmd.toWindow, CTX_A);
    assert.deepStrictEqual(cmd.rect, R0, 'le rect vient du VIEWPORT DE L\'ENFANT');
    assert.deepStrictEqual(cmd.from, { kind: 'float', rect: { x: 10, y: 20, w: 200, h: 150 }, z: 1, pinned: false }, 'le `from` est MATÉRIALISÉ depuis l\'état, pas deviné');
    const applied = applyCommand(s, cmd);
    assert.strictEqual(locatePane(ws(applied), 'pane:f').home, CTX_A, 'et il atterrit');
    assert.deepStrictEqual(lintLayout(applied), []);
    // depuis une CELLULE : le `from` positionnel (le garde anti-rebase du reducer s'appuie dessus)
    const fromCell = detachOnArrivalCommand(w, { paneId: 'pane:b', ctxId: CTX_A, rect: R0, z: 1 });
    assert.strictEqual(fromCell.from.kind, 'cell');
    assert.strictEqual(fromCell.from.cellId, 'cell:b');
    // LE SILENCE : quatre cas légitimement muets, aucun throw
    assert.strictEqual(detachOnArrivalCommand(w, { paneId: null, ctxId: CTX_A, rect: R0, z: 1 }), null, 'pas de rider ⇒ rien à faire');
    assert.strictEqual(detachOnArrivalCommand(w, { paneId: 'pane:jamais', ctxId: CTX_A, rect: R0, z: 1 }), null, 'pane disparu entre l\'ouverture et le boot');
    assert.strictEqual(detachOnArrivalCommand(w, { paneId: 'pane:c', ctxId: CTX_A, rect: R0, z: 1 }), null, 'pane STASHÉ : le detach vit sur les panes VISIBLES');
    // ★ L'IDEMPOTENCE DU F5 : au rechargement, l'enfant rejoue TOUT ce chemin. Le pane est déjà
    // chez lui ⇒ silence, sinon chaque F5 brûlerait une rev et déplacerait le pane pour rien.
    assert.strictEqual(detachOnArrivalCommand(ws(applied), { paneId: 'pane:f', ctxId: CTX_A, rect: R0, z: 9 }), null, 'DÉJÀ ici ⇒ le F5 est idempotent');
    // …et un pane d'une AUTRE fenêtre n'est pas muet : c'est un vrai transfert, le reducer juge
    assert.notStrictEqual(detachOnArrivalCommand(ws(applied), { paneId: 'pane:f', ctxId: CTX_B, rect: R0, z: 1 }), null, 'vers une AUTRE fenêtre, le geste est réel');
  });

  test('LES DEUX MONDES VIDES : active · other (l\'espace a bougé sans moi) · nowhere (mort de fenêtre)', () => {
    let s = applyCommand(boot(), detach(boot(), 'pane:f', CTX_A));
    assert.deepStrictEqual(locateWindow(s, CTX_A), { where: 'active' }, 'mon entrée est dans l\'espace rendu');
    assert.deepStrictEqual(locateWindow(s, CTX_B), { where: 'nowhere' }, 'une fenêtre sans entrée nulle part');
    // la racine change d'espace : mon entrée est AILLEURS (la question léguée par S4-3 (S5))
    const other = JSON.parse(JSON.stringify(ws(s)).replaceAll('cell:main', 'cell:w2').replaceAll('"pane:', '"pane:w2-'));
    delete other.satellites;
    s = applyCommand(s, { kind: 'add-workspace', name: 'W2', layout: other, makeActive: true, index: null, scope: STRUCTURAL });
    assert.deepStrictEqual(locateWindow(s, CTX_A), { where: 'other', workspace: 'Défaut' }, 'l\'espace a bougé SANS moi — la fenêtre le NOMME au lieu de rester inerte');
    // …et la MORT DE FENÊTRE arrive par le chemin ORDINAIRE : le dernier pane part
    s = applyCommand(s, { kind: 'switch-workspace', name: 'Défaut', scope: STRUCTURAL });
    s = applyCommand(s, redockFloat('pane:f'));
    assert.strictEqual(ws(s).satellites, undefined, 'l\'entrée a disparu avec son dernier occupant');
    assert.deepStrictEqual(locateWindow(s, CTX_A), { where: 'nowhere' }, 'MORT DE FENÊTRE — et c\'est bien un monde DISTINCT de « ailleurs » : confondre les deux afficherait « cet espace n\'ouvre pas cette fenêtre » à qui vient de fermer son seul pane');
  });
});

// ── ★ sceau S4-4b p7 — LE RIDER `home` SUR `set-focused` ──────────────────────────────────────
// La révision que le reducer v1 avait NOMMÉE dans son propre commentaire (« a satellite clears its
// own on departure/close; S4-4 revisits if the view needs an explicit clear ») : 4b en a créé le
// besoin, puisqu'une fenêtre secondaire rend enfin quelque chose à cliquer. Une commande de focus
// se ROUTE par son pane — sauf le CLEAR, qui n'en nomme aucun. D'où DEUX défauts mesurés, pas un.
describe('★ sceau S4-4b p7 — set-focused nomme sa surface (le CLEAR, et l\'inverse du premier clic)', () => {
  const withWin = () => {
    let s = boot();
    s = applyCommand(s, detach(s, 'pane:f', CTX_A));
    s = applyCommand(s, { kind: 'set-focused', paneId: 'pane:b', scope: paneScope('pane:b') });   // la PRINCIPALE a son focus
    assert.deepStrictEqual(lintLayout(s), []);
    assert.strictEqual(ws(s).focused, 'pane:b');
    assert.strictEqual(ws(s).satellites[CTX_A].focused, null, 'l\'état de NAISSANCE de toute fenêtre');
    return s;
  };
  // ★ PAS de `??` ici : `null ?? x` rendrait x, donc « focus vide » et « pas d'entrée » seraient
  // confondus — la bombe `?? null` scellée en P7-S4-2 p8, retournée. On teste la PRÉSENCE.
  const satFocus = (s) => { const sat = ws(s).satellites?.[CTX_A]; return sat === undefined ? 'PAS-D-ENTRÉE' : sat.focused; };

  test('LE CLEAR : sans rider il efface le focus de la RACINE ; avec, il efface le MIEN', () => {
    const s0 = applyCommand(withWin(), { kind: 'set-focused', paneId: 'pane:f', scope: paneScope('pane:f') });
    assert.strictEqual(satFocus(s0), 'pane:f', 'le focus routé par le pane atterrit chez moi');
    // le chemin RACINE, inchangé (parité byte : absent ≡ racine)
    const bare = applyCommand(s0, { kind: 'set-focused', paneId: null, scope: paneScope() });
    assert.strictEqual(ws(bare).focused, null, 'un clear NU efface la racine — contrat v1 préservé');
    assert.strictEqual(satFocus(bare), 'pane:f', '… et ne touche pas ma fenêtre');
    // le clear HOMÉ — ce que la vue d'un satellite émet désormais
    const mine = applyCommand(s0, { kind: 'set-focused', paneId: null, home: CTX_A, scope: paneScope() });
    assert.strictEqual(ws(mine).focused, 'pane:b', 'la RACINE est intacte — c\'était le défaut');
    assert.strictEqual(satFocus(mine), null, 'et MON focus est effacé');
    assert.ok(Object.hasOwn(ws(mine).satellites, CTX_A), 'effacer un focus ne tue pas la fenêtre (isEmptySatellite ne lit que les lanes)');
    assert.deepStrictEqual(lintLayout(mine), []);
  });

  test('L\'INVERSE DU PREMIER CLIC est granulaire — il dégradait en replace-layout du workspace ENTIER', () => {
    const s0 = withWin();
    const first = { kind: 'set-focused', paneId: 'pane:f', scope: paneScope('pane:f') };
    const inv = invertCommand(s0, first);
    assert.strictEqual(inv.kind, 'set-focused', 'PLUS de replace-layout : un Ctrl+Z dans une fenêtre détruisait le travail des AUTRES');
    assert.strictEqual(inv.paneId, null);
    assert.strictEqual(inv.home, CTX_A, 'et il nomme MA surface, sinon il effacerait le focus de la racine');
    // round-trip exact
    const applied = applyCommand(s0, first);
    const back = applyCommand(applied, inv);
    assert.deepStrictEqual(ws(back), ws(s0), 'aller-retour byte-exact');
  });

  test('L\'INVERSE DU CLEAR HOMÉ restaure MON focus antérieur, jamais celui de la racine', () => {
    const s0 = applyCommand(withWin(), { kind: 'set-focused', paneId: 'pane:f', scope: paneScope('pane:f') });
    const clear = { kind: 'set-focused', paneId: null, home: CTX_A, scope: paneScope() };
    const inv = invertCommand(s0, clear);
    assert.deepStrictEqual(inv, { kind: 'set-focused', paneId: 'pane:f', scope: paneScope() });
    assert.deepStrictEqual(ws(applyCommand(applyCommand(s0, clear), inv)), ws(s0), 'aller-retour byte-exact');
  });

  test('quand un PANE est nommé, le rider est un GARDE STRUCTUREL — jamais un déplaceur', () => {
    const s0 = withWin();
    assert.throws(() => applyCommand(s0, { kind: 'set-focused', paneId: 'pane:b', home: CTX_A, scope: paneScope('pane:b') }),
      /lives on 'root', not 'ctx-0a1b2c3d-a'/, 'refus BRUYANT plutôt qu\'écrire le focus d\'une AUTRE fenêtre');
    assert.throws(() => applyCommand(s0, { kind: 'set-focused', paneId: null, home: 'root', scope: paneScope() }),
      /'root' is not a window id/, '\'root\' explicite refusé, comme sur toute la famille');
    assert.throws(() => applyCommand(s0, { kind: 'set-focused', paneId: null, home: 'ctx-0a1b2c3d-z', scope: paneScope() }),
      /unknown/, 'une fenêtre inconnue aussi');
  });

  test('LA PORTE : `home` optionnel et jamais null (une seule encodage de « la racine »)', () => {
    const base = { kind: 'set-focused', paneId: null, scope: STRUCTURAL };
    assert.strictEqual(isCommandShaped({ ...base }), true, 'absent ⇒ légal (parité byte des trames pré-4b)');
    assert.strictEqual(isCommandShaped({ ...base, home: CTX_A }), true);
    assert.strictEqual(isCommandShaped({ ...base, home: null }), false, '`home: null` serait une SECONDE encodage de la racine');
    assert.strictEqual(isCommandShaped({ ...base, home: '' }), false);
    // ★ SYMÉTRIE VÉRIFIÉE, pas supposée : `isWindowCtxId` n'impose AUCUN préfixe — mesuré, et
    // `float-pane` répond exactement pareil. La porte juge la FORME ; c'est `resolveHome` qui
    // refuse une fenêtre inconnue, et il est témoigné plus haut. Ne pas « durcir » ici sans
    // durcir les frères, sinon deux kinds de la même famille divergeraient.
    assert.strictEqual(isCommandShaped({ ...base, home: 'ctx-libre' }), true, 'la porte juge la FORME, pas l’existence');
  });
});
