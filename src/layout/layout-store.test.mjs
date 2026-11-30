// src/layout/layout-store.test.mjs — P-LM wave-1 gate for the workspace store (§22
// layout-store family): command GOLDENS (byte-exact default state + per-class facts) ·
// migration golden (explicit zone→slot table, injected minter, « Défaut ») · apply/invert
// ROUND-TRIP matrix (exact inverses incl. sash-as-weights; replace-layout fallback for the
// destructive class; single-member-cell move) · undo-redo-undo (per-actor history of inverse
// commands) · rebase (natural idempotence via minted-id collisions, drop-not-crash,
// determinism) · replay bit-exact with a MOCKED dispatch policy ≡ live (« commandes
// auto-contenues ») · refusal matrix (fail-loud + batch atomicity) · lintLayout matrix ·
// placementOf as the LIVE matter-state hydration seam · seeded fuzz (120 ops × 5 seeds, lint
// after EVERY apply, full inverse UNWIND back to the initial state, deep-exact).
import { test, describe } from 'node:test';
import assert from 'node:assert';
import {
  LAYOUT_SCHEMA_VERSION, STRUCTURAL, paneScope,
  applyCommand, tryApplyCommand, rebase, invertCommand, createUndoHistory,
  lintLayout, placementOf, migrateFromLegacy, defaultWorkspace, ZONE_TO_SLOT,
  DEFAULT_CHART_PANE_ID, DEFAULT_CHART_CELL_ID,
  sanitizeSpatialPose, normalizeRestoredSpatial,
} from './layout-store.ts';
import { leaves, findLeaf } from './split-tree.ts';
import { initialMatterState } from './matter-state.ts';

const lcg = (seed) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

// ── Command builders (test-side dispatcher vocabulary) ────────────────────────────────────────

const REC = (type = 'panel') => ({ type, contentRef: `ref:${type}`, linkGroup: null, alwaysSolid: false });
const split = (targetCellId, direction, newCellId, paneId, paneRecord = REC()) =>
  ({ kind: 'split-with-pane', targetCellId, direction, newCellId, paneId, paneRecord, scope: STRUCTURAL });
const dock = (paneId, toCellId, { index = null, makeActive = true, paneRecord = null } = {}) =>
  ({ kind: 'dock-as-tab', paneId, toCellId, index, makeActive, paneRecord, scope: paneRecord ? STRUCTURAL : paneScope(paneId) });
const floatCmd = (paneId, rect, z, { pinned = false, paneRecord = null, index = null } = {}) =>
  ({ kind: 'float-pane', paneId, rect, z, pinned, paneRecord, index, scope: paneScope(paneId) });
const SPATIAL_POSE = { anchorMode: 'viewport', zNorm: 0.4, billboard: true, anchor: { kind: 'viewport', cellFracX: 0.5, cellFracY: 0.5 }, keepAliveIfCulled: false };
const lift = (paneId, { placement = SPATIAL_POSE, paneRecord = null, index = null } = {}) =>
  ({ kind: 'lift-spatial', paneId, placement, paneRecord, index, scope: paneScope(paneId) });
const stash = (paneId, { lastRect = null, index = null } = {}) =>
  ({ kind: 'stash-pane', paneId, lastRect, index, scope: paneScope(paneId) });

const ws = (state) => state.workspaces.find((w) => w.name === state.activeWorkspace).layout;

// A rich baseline: chart cell + second cell (2 tabs) + a float + a spatial + a stash entry.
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

// ── Goldens ───────────────────────────────────────────────────────────────────────────────────

describe('layout-store — goldens', () => {
  test('POST-SEAL LOCK (W5-P6 root cause): stash-pane clears focus AND maximize like close-pane', () => {
    let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    s = applyCommand(s, { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:sb', paneId: 'pane:sb', paneRecord: { type: 'panel', contentRef: 'x', linkGroup: null, alwaysSolid: false }, scope: STRUCTURAL });
    s = applyCommand(s, { kind: 'set-focused', paneId: 'pane:sb', scope: STRUCTURAL });
    s = applyCommand(s, { kind: 'set-maximized', paneId: 'pane:sb', scope: STRUCTURAL });
    s = applyCommand(s, { kind: 'stash-pane', paneId: 'pane:sb', lastRect: null, index: null, scope: STRUCTURAL });
    const ws = s.workspaces.find((w) => w.name === s.activeWorkspace).layout;
    assert.strictEqual(ws.focused, null, 'no ghost focus on a suspended pane');
    assert.strictEqual(ws.maximized, null, 'no ghost maximize on a suspended pane');
  });

  test('#8 estate (pre-S8): set-focused accepts DOCKED panes — single-header AND tab member; unknown still refuses', () => {
    let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    s = applyCommand(s, split(DEFAULT_CHART_CELL_ID, 'east', 'cell:b', 'pane:b'));
    s = applyCommand(s, { kind: 'set-focused', paneId: 'pane:b', scope: paneScope('pane:b') });
    assert.strictEqual(ws(s).focused, 'pane:b', 'a docked SINGLE-HEADER pane holds focus (cell:b has one member here — seal p1: focus BEFORE the dock, or the case is never exercised)');
    s = applyCommand(s, dock('pane:c', 'cell:b', { paneRecord: REC('tools') }));
    assert.strictEqual(ws(s).focused, 'pane:b', 'dock-as-tab of a sibling preserves the held focus');
    s = applyCommand(s, { kind: 'set-focused', paneId: 'pane:c', scope: paneScope('pane:c') });
    assert.strictEqual(ws(s).focused, 'pane:c', 'a docked TAB member holds focus (a tab click names its pane exactly)');
    const r = tryApplyCommand(s, { kind: 'set-focused', paneId: 'pane:ghost', scope: paneScope('pane:ghost') });
    assert.strictEqual(r.applied, false, 'unknown pane still refuses');
  });

  test('the migrated « Défaut » state is byte-golden (schema §14 v1)', () => {
    const golden = '{"version":1,"workspaces":[{"name":"Défaut","thumbRef":null,"layout":{"slots":{},"panes":{"pane:chart-main":{"type":"chartView","contentRef":"main","linkGroup":null,"alwaysSolid":false}},"floats":[],"spatial":[],"splitTree":{"root":{"kind":"leaf","id":"cell:main","group":{"members":["pane:chart-main"],"active":"pane:chart-main"}},"rootOrientation":"row"},"activeTemplateId":null,"stash":[],"maximized":null,"focused":null}}],"activeWorkspace":"Défaut"}';
    const s = migrateFromLegacy(null, () => 'never');
    assert.strictEqual(JSON.stringify(s), golden);
    assert.deepStrictEqual(JSON.parse(golden), s, 'round-trip');
  });

  test('migration: explicit zone→slot table, injected minter, options carried, unknown zones dropped', () => {
    const legacy = {
      topOuter: [{ item: 'tf-slider' }, { item: 'asset', options: { compact: true } }],
      rightOuter: [{ item: 'watchlist' }],
      bogusZone: [{ item: 'ghost' }],
    };
    const s = migrateFromLegacy(legacy, (zone, i) => `u:${zone}:${i}`);
    assert.deepStrictEqual(ws(s).slots, {
      'toolbar.primary': [
        { uid: 'u:topOuter:0', item: 'tf-slider', options: null },
        { uid: 'u:topOuter:1', item: 'asset', options: { compact: true } },
      ],
      'right.panel': [{ uid: 'u:rightOuter:0', item: 'watchlist', options: null }],
    });
    assert.deepStrictEqual(lintLayout(s), []);
    assert.strictEqual(Object.keys(ZONE_TO_SLOT).length, 8, 'the 8-zone table is total');
  });

  test('command classes leave exact facts (split halves, dock inserts, float stacks, stash is MRU-head)', () => {
    const s = boot();
    const tree = ws(s).splitTree;
    assert.deepStrictEqual(leaves(tree).map((l) => l.id), [DEFAULT_CHART_CELL_ID, 'cell:b']);
    assert.deepStrictEqual(findLeaf(tree, 'cell:b').leaf.group.members, ['pane:b', 'pane:c2']);
    assert.deepStrictEqual(ws(s).floats.map((f) => f.id), ['pane:f']);
    assert.deepStrictEqual(ws(s).spatial.map((x) => x.id), ['pane:s']);
    assert.deepStrictEqual(ws(s).stash.map((x) => x.id), ['pane:c'], 'stash head = most recent');
  });
});

// ── apply/invert round-trip ───────────────────────────────────────────────────────────────────

describe('layout-store — apply/invert round-trip (§22)', () => {
  const roundTrip = (state, cmd, label) => {
    const inverse = invertCommand(state, cmd);
    const after = applyCommand(state, cmd);
    assert.deepStrictEqual(lintLayout(after), [], `${label}: lint after`);
    const back = applyCommand(after, inverse);
    assert.deepStrictEqual(back, state, `${label}: inverse restores the exact state`);
  };

  test('matrix: every command class round-trips exactly', () => {
    const s = boot();
    const cases = [
      ['move-float', { kind: 'move-float', paneId: 'pane:f', rect: { x: 99, y: 88, w: 210, h: 140 }, scope: paneScope('pane:f') }],
      ['set-float-z', { kind: 'set-float-z', paneId: 'pane:f', z: 42, scope: paneScope('pane:f') }],
      ['pin-float', { kind: 'pin-float', paneId: 'pane:f', pinned: true, scope: paneScope('pane:f') }],
      ['update-spatial', { kind: 'update-spatial', paneId: 'pane:s', placement: { ...SPATIAL_POSE, zNorm: -0.7, anchorMode: 'chart', anchor: { kind: 'chart', bar: 1234, price: 42.5 } }, scope: paneScope('pane:s') }],
      ['sash (weights-exact inverse)', { kind: 'sash', branchPath: [], seam: 0, deltaFraction: 0.17, scope: STRUCTURAL }],
      ['set-branch-weights', { kind: 'set-branch-weights', branchPath: [], weights: [3, 9], scope: STRUCTURAL }],
      ['set-active-tab', { kind: 'set-active-tab', cellId: 'cell:b', paneId: 'pane:b', scope: STRUCTURAL }],
      ['move-tab', { kind: 'move-tab', paneId: 'pane:c2', toCellId: DEFAULT_CHART_CELL_ID, index: 0, makeActive: false, scope: STRUCTURAL }],
      ['set-pane-meta', { kind: 'set-pane-meta', paneId: 'pane:f', linkGroup: 'g1', alwaysSolid: true, scope: paneScope('pane:f') }],
      ['set-maximized', { kind: 'set-maximized', paneId: 'pane:f', scope: paneScope('pane:f') }],
      ['set-focused', { kind: 'set-focused', paneId: 'pane:b', scope: paneScope('pane:b') }],
      ['set-slot-entries', { kind: 'set-slot-entries', slotId: 'status.left', entries: [{ uid: 'u1', item: 'clock', options: null }], scope: STRUCTURAL }],
      ['set-slot-flow (on the absent field)', { kind: 'set-slot-flow', slotId: 'toolbar.primary', mode: 'scroll', scope: STRUCTURAL }],
      ['switch-workspace (self)', { kind: 'switch-workspace', name: 'Défaut', scope: STRUCTURAL }],
      ['set-thumb', { kind: 'set-thumb', name: 'Défaut', thumbRef: 'thumb:1', scope: STRUCTURAL }],
      ['rename-workspace', { kind: 'rename-workspace', from: 'Défaut', to: 'Main', scope: STRUCTURAL }],
      ['add-workspace', { kind: 'add-workspace', name: 'Scalping', layout: defaultWorkspace(), makeActive: true, index: null, scope: STRUCTURAL }],
      ['dock mint (inverse destroys the mint)', dock('pane:new', 'cell:b', { paneRecord: REC('fresh') })],
      ['float move from multi-member cell (exact restore)', floatCmd('pane:c2', { x: 5, y: 6, w: 70, h: 80 }, 9)],
      ['lift-spatial from float (exact restore)', lift('pane:f')],
      ['stash from float (exact restore)', stash('pane:f')],
      ['split mint (replace-layout fallback)', split('cell:b', 'south', 'cell:new', 'pane:split-new')],
      ['gutter mint (replace-layout fallback)', { kind: 'gutter-with-pane', branchPath: [], index: 1, newCellId: 'cell:g', paneId: 'pane:g', paneRecord: REC(), scope: STRUCTURAL }],
      ['close-pane (replace-layout fallback)', { kind: 'close-pane', paneId: 'pane:f', scope: paneScope('pane:f') }],
      ['close-cell (replace-layout fallback)', { kind: 'close-cell', cellId: 'cell:b', scope: STRUCTURAL }],
      ['replace-layout (self-inverse class)', { kind: 'replace-layout', layout: defaultWorkspace(), scope: STRUCTURAL }],
    ];
    for (const [label, cmd] of cases) roundTrip(s, cmd, label);
  });

  test('set-slot-flow: absent-key discipline — clear returns to the geometry default, all-default map = ABSENT field', () => {
    // Half A rider: the byte-exact round-trip depends on « empty ⇒ absent » exactly like slots.
    const s = boot();
    const set = { kind: 'set-slot-flow', slotId: 'toolbar.primary', mode: 'scroll', scope: STRUCTURAL };
    const on = applyCommand(s, set);
    assert.deepStrictEqual(ws(on).slotFlow, { 'toolbar.primary': 'scroll' }, 'override recorded');
    const two = applyCommand(on, { kind: 'set-slot-flow', slotId: 'left.rail', mode: 'grow', scope: STRUCTURAL });
    const back = applyCommand(two, { kind: 'set-slot-flow', slotId: 'left.rail', mode: null, scope: STRUCTURAL });
    assert.deepStrictEqual(ws(back).slotFlow, { 'toolbar.primary': 'scroll' }, 'null clears ONE key, keeps the rest');
    const off = applyCommand(back, { kind: 'set-slot-flow', slotId: 'toolbar.primary', mode: null, scope: STRUCTURAL });
    assert.ok(!('slotFlow' in ws(off)), 'the all-default map is an ABSENT field (byte-exact home)');
    assert.deepStrictEqual(off, s, 'full clear lands exactly on the pre-rider state');
    // invert from a CARRYING state must restore the PRIOR override (not null — the absent-field
    // round-trip alone cannot discriminate an always-null invert).
    const flip = { kind: 'set-slot-flow', slotId: 'toolbar.primary', mode: 'grow', scope: STRUCTURAL };
    const inv = invertCommand(on, flip);
    assert.deepStrictEqual(inv, { kind: 'set-slot-flow', slotId: 'toolbar.primary', mode: 'scroll', scope: STRUCTURAL }, 'invert restores the prior override');
    assert.deepStrictEqual(applyCommand(applyCommand(on, flip), inv), on, 'flip + invert lands home');
  });

  test('undo history is CAPPED — oldest entries shift out, never unbounded (Half A rider)', () => {
    // Every command source records here now (composer drags AND the widget funnel): an
    // unbounded stack is a slow leak over a long session.
    const s = boot();
    const history = createUndoHistory();
    for (let i = 0; i < 600; i++) history.record(s, { kind: 'set-slot-flow', slotId: `slot-${i}`, mode: 'grow', scope: STRUCTURAL });
    assert.strictEqual(history.depth().undo, 512, 'capped (600 recorded → 512 kept, oldest dropped)');
  });

  test('REVIEW REPRO (HIGH): undo of move-tab OUT of a mono-member cell restores through replace-layout — never a throw', () => {
    // A legitimate cell-merge gesture: the lone chart tab moves into cell:b; the source cell
    // closes. The old hand-rolled inverse docked back into the vanished cell and THREW on Ctrl+Z.
    const s = boot();
    const history = createUndoHistory();
    const cmd = { kind: 'move-tab', paneId: DEFAULT_CHART_PANE_ID, toCellId: 'cell:b', index: null, makeActive: true, scope: STRUCTURAL };
    const inverse = invertCommand(s, cmd);
    assert.strictEqual(inverse.kind, 'replace-layout', 'the mono-member guard routes to the fallback');
    history.record(s, cmd);
    const after = applyCommand(s, cmd);
    assert.strictEqual(findLeaf(ws(after).splitTree, DEFAULT_CHART_CELL_ID), null, 'the source cell closed');
    const back = applyCommand(after, history.undo());
    assert.deepStrictEqual(back, s, 'Ctrl+Z lands exactly home');
  });

  test('REVIEW REPRO (MED): restoring a NON-LAST float / NON-HEAD stash keeps the exact array order (index carried)', () => {
    let s = boot();
    s = applyCommand(s, floatCmd('pane:f2', { x: 50, y: 60, w: 120, h: 90 }, 5, { paneRecord: REC('w2') }));
    assert.deepStrictEqual(ws(s).floats.map((f) => f.id), ['pane:f', 'pane:f2']);
    // Stash the FIRST float (index 0) — the restore must come back at index 0, not appended.
    roundTripState(s, stash('pane:f'));
    // And a non-head stash restore: stash both, then round-trip a dock of the DEEPER entry.
    let s2 = applyCommand(s, stash('pane:f'));
    s2 = applyCommand(s2, stash('pane:f2'));
    assert.deepStrictEqual(ws(s2).stash.map((e) => e.id), ['pane:f2', 'pane:f', 'pane:c'], 'MRU head order');
    roundTripState(s2, dock('pane:f', 'cell:b', { makeActive: false }));
    // Spatial order too.
    let s3 = applyCommand(s, lift('pane:f'));            // spatial = [pane:s, pane:f]
    assert.deepStrictEqual(ws(s3).spatial.map((x) => x.id), ['pane:s', 'pane:f']);
    roundTripState(s3, floatCmd('pane:s', { x: 1, y: 1, w: 50, h: 50 }, 3));
  });

  test('moving the last member OUT of a cell inverts through replace-layout (the cell closed)', () => {
    let s = boot();
    s = applyCommand(s, { kind: 'move-tab', paneId: 'pane:c2', toCellId: DEFAULT_CHART_CELL_ID, index: null, makeActive: false, scope: STRUCTURAL });
    // cell:b now has the single member pane:b — floating it away closes cell:b.
    const cmd = floatCmd('pane:b', { x: 1, y: 2, w: 30, h: 40 }, 7);
    const inverse = invertCommand(s, cmd);
    assert.strictEqual(inverse.kind, 'replace-layout', 'exact-restore is impossible — the fallback carries the tree');
    const after = applyCommand(s, cmd);
    assert.strictEqual(findLeaf(ws(after).splitTree, 'cell:b'), null, 'the cell closed');
    assert.deepStrictEqual(applyCommand(after, inverse), s);
  });

  test('REVIEW REPRO (HIGH): undo of an ACTIVATING dock/move-tab restores the destination cell PRIOR active tab', () => {
    // cell:b holds [pane:b, pane:c2] — make pane:b (the FIRST member) active so the positional
    // re-activation of detachPane cannot accidentally coincide with the true prior active.
    let s = boot();
    s = applyCommand(s, { kind: 'set-active-tab', cellId: 'cell:b', paneId: 'pane:b', scope: STRUCTURAL });
    // (a) dock-MINT appended and activated — the most common gesture.
    roundTripState(s, dock('pane:new', 'cell:b', { paneRecord: REC('fresh') }));
    // (b) dock-MOVE of the float, activated.
    roundTripState(s, dock('pane:f', 'cell:b'));
    // (c) move-tab from the chart cell... chart cell is mono-member → replace fallback, exact.
    roundTripState(s, { kind: 'move-tab', paneId: DEFAULT_CHART_PANE_ID, toCellId: 'cell:b', index: 1, makeActive: true, scope: STRUCTURAL });
    // (d) DISCRIMINATING same-cell reorder: with only 2 members, the sole survivor of the
    // undo-detach is necessarily the prior active — 3 members + a HIGH index make the
    // positional re-activation diverge from the true prior unless the wrap restores it.
    let s3 = applyCommand(s, dock('pane:c3', 'cell:b', { paneRecord: REC('third'), makeActive: false }));
    s3 = applyCommand(s3, { kind: 'set-active-tab', cellId: 'cell:b', paneId: 'pane:b', scope: STRUCTURAL });
    roundTripState(s3, { kind: 'move-tab', paneId: 'pane:c2', toCellId: 'cell:b', index: 2, makeActive: true, scope: STRUCTURAL });
  });

  test('REVIEW REPRO (HIGH): undo of add-workspace(makeActive) restores the PRIOR active — not workspaces[0]', () => {
    let s = boot();
    s = applyCommand(s, { kind: 'add-workspace', name: 'Macro', layout: defaultWorkspace(), makeActive: true, index: null, scope: STRUCTURAL });
    assert.strictEqual(s.activeWorkspace, 'Macro', 'session parked on the non-first workspace');
    roundTripState(s, { kind: 'add-workspace', name: 'Scalping', layout: defaultWorkspace(), makeActive: true, index: null, scope: STRUCTURAL });
  });

  test('REVIEW REPRO (MED): undo of removing a MIDDLE workspace re-inserts at its exact position', () => {
    let s = boot();
    s = applyCommand(s, { kind: 'add-workspace', name: 'Macro', layout: defaultWorkspace(), makeActive: false, index: null, scope: STRUCTURAL });
    s = applyCommand(s, { kind: 'add-workspace', name: 'Scalping', layout: defaultWorkspace(), makeActive: false, index: null, scope: STRUCTURAL });
    assert.deepStrictEqual(s.workspaces.map((w) => w.name), ['Défaut', 'Macro', 'Scalping']);
    roundTripState(s, { kind: 'remove-workspace', name: 'Macro', scope: STRUCTURAL });
  });

  test('remove-workspace inverts to a batch restoring layout, thumb and activation', () => {
    let s = boot();
    s = applyCommand(s, { kind: 'add-workspace', name: 'Macro', layout: defaultWorkspace(), makeActive: true, index: null, scope: STRUCTURAL });
    s = applyCommand(s, { kind: 'set-thumb', name: 'Macro', thumbRef: 'thumb:m', scope: STRUCTURAL });
    const cmd = { kind: 'remove-workspace', name: 'Macro', scope: STRUCTURAL };
    roundTripState(s, cmd);
  });
  const roundTripState = (s, cmd) => {
    const inverse = invertCommand(s, cmd);
    const back = applyCommand(applyCommand(s, cmd), inverse);
    assert.deepStrictEqual(back, s);
  };

  test('batch inverts to the REVERSED batch of inverses (atomic composite)', () => {
    const s = boot();
    const cmd = {
      kind: 'batch',
      commands: [
        { kind: 'set-focused', paneId: 'pane:b', scope: paneScope('pane:b') },
        floatCmd('pane:c2', { x: 3, y: 4, w: 50, h: 60 }, 12),
        { kind: 'set-float-z', paneId: 'pane:c2', z: 13, scope: paneScope('pane:c2') },
      ],
      scope: STRUCTURAL,
    };
    roundTripState(s, cmd);
  });
});

// ── Undo history (per-actor, §13bis) ──────────────────────────────────────────────────────────

describe('layout-store — undo/redo (inverse commands re-dispatched)', () => {
  test('undo-all restores initial, redo-all restores final, undo-redo-undo is stable; record clears redo', () => {
    const history = createUndoHistory();
    let s = boot();
    const initial = s;
    const script = [
      floatCmd('pane:c2', { x: 1, y: 1, w: 40, h: 40 }, 3),
      { kind: 'move-float', paneId: 'pane:c2', rect: { x: 9, y: 9, w: 40, h: 40 }, scope: paneScope('pane:c2') },
      split('cell:b', 'north', 'cell:n', 'pane:n'),
      { kind: 'set-maximized', paneId: 'pane:n', scope: paneScope('pane:n') },
      { kind: 'sash', branchPath: [], seam: 0, deltaFraction: -0.1, scope: STRUCTURAL },
    ];
    for (const cmd of script) {
      history.record(s, cmd);
      s = applyCommand(s, cmd);
      assert.deepStrictEqual(lintLayout(s), []);
    }
    const final = s;
    while (history.depth().undo > 0) s = applyCommand(s, history.undo());
    assert.deepStrictEqual(s, initial, 'undo-all lands on the exact initial state');
    while (history.depth().redo > 0) s = applyCommand(s, history.redo());
    assert.deepStrictEqual(s, final, 'redo-all lands on the exact final state');
    s = applyCommand(s, history.undo());
    s = applyCommand(s, history.redo());
    s = applyCommand(s, history.undo());
    assert.deepStrictEqual(lintLayout(s), [], 'undo-redo-undo keeps invariants');
    assert.deepStrictEqual(history.depth(), { undo: script.length - 1, redo: 1 });
    history.record(s, { kind: 'set-focused', paneId: null, scope: paneScope() });
    assert.strictEqual(history.depth().redo, 0, 'a fresh record clears the redo lane');
  });

  test('seal p9 MED: UN-STASHING a pane that holds the root focus/maximize — the inverse goes coarse (the emitted stash-pane clearRefs)', () => {
    // THE DUAL of the (g) law. The law reads « every clearRefs FORWARD has its coarse inverse
    // guard » — but a command EMITTED AS AN INVERSE is a forward when it applies, and
    // stash-pane clearRefs UNCONDITIONALLY (W5-P6). Root focus on a STASHED pane is a legal,
    // lint-clean state reachable in production: the focus-return target only checks that the
    // pane RECORD exists, so closing the focused pane can hand the focus to a stashed one.
    // Restoring it then undoing used to DESTROY the ref — and the redo never brought it back
    // (the loss becomes canonical: the hub re-submits inverses as ordinary commands).
    for (const ref of ['set-focused', 'set-maximized']) {
      for (const [label, restore] of [
        ['float', floatCmd('pane:c', { x: 10, y: 10, w: 200, h: 150 }, 3)],
        ['dock', dock('pane:c', 'cell:b', {})],
        ['lift', lift('pane:c', {})],
      ]) {
        let s = boot();
        s = applyCommand(s, { kind: ref, paneId: 'pane:c', scope: STRUCTURAL });
        assert.deepStrictEqual(lintLayout(s), [], `${ref}×${label}: a root ref on a stashed pane is legal`);
        const inv = invertCommand(s, restore);
        assert.strictEqual(inv.kind, 'replace-layout', `${ref}×${label}: the inverse must be coarse`);
        const after = applyCommand(s, restore);
        const undone = applyCommand(after, inv);
        assert.deepStrictEqual(undone, s, `${ref}×${label}: one-step undo is EXACT (the ref survives)`);
        assert.deepStrictEqual(applyCommand(undone, restore), after, `${ref}×${label}: redo lands identically (the loss was permanent)`);
      }
    }
    // CONTROL: no ref riding the pane ⇒ the exact granular inverse stays granular
    const c = boot();
    assert.strictEqual(invertCommand(c, floatCmd('pane:c', { x: 1, y: 1, w: 10, h: 10 }, 2)).kind, 'stash-pane',
      'an unreferenced un-stash keeps its exact granular inverse');
  });
});

// ── Rebase (§13bis) ───────────────────────────────────────────────────────────────────────────

describe('layout-store — optimistic rebase', () => {
  test('minted-id collision makes structural replays NATURALLY idempotent (echo dropped)', () => {
    const s = boot();
    const cmd = split('cell:b', 'south', 'cell:x', 'pane:x');
    const canonical = applyCommand(s, cmd);              // the hub already applied our command
    const { state, dropped } = rebase(canonical, [cmd]); // our optimistic echo replays
    assert.deepStrictEqual(state, canonical, 'the echo changed nothing');
    assert.deepStrictEqual(dropped, [cmd], 'and was dropped, not crashed');
  });

  test('pane-local replays converge; refused commands drop while the rest applies', () => {
    const s = boot();
    const move = { kind: 'move-float', paneId: 'pane:f', rect: { x: 7, y: 7, w: 100, h: 100 }, scope: paneScope('pane:f') };
    const ghost = { kind: 'set-float-z', paneId: 'pane:ghost', z: 1, scope: paneScope('pane:ghost') };
    const { state, dropped } = rebase(s, [move, ghost, move]);
    assert.deepStrictEqual(ws(state).floats.find((f) => f.id === 'pane:f').x, 7);
    assert.deepStrictEqual(dropped, [ghost]);
    const again = rebase(s, [move, ghost, move]);
    assert.deepStrictEqual(again.state, state, 'rebase is deterministic');
  });
});

// ── Replay bit-exact (« commandes auto-contenues ») ───────────────────────────────────────────

describe('layout-store — the reducer never calls a policy (replay ≡ live)', () => {
  test('a mocked dispatch policy builds the log; folding the LOG ALONE reproduces the state', () => {
    // The DISPATCHER owns minting and placement policy; commands arrive materialized.
    const mkDispatcher = () => {
      let n = 0;
      return {
        log: [],
        state: migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`),
        dispatch(make) {
          const cmd = make({ mintPane: () => `pane:m${n++}`, mintCell: () => `cell:m${n++}`, pickRect: () => ({ x: n * 10, y: n * 5, w: 100 + n, h: 80 }) });
          this.log.push(cmd);
          this.state = applyCommand(this.state, cmd);
        },
      };
    };
    const d = mkDispatcher();
    d.dispatch(({ mintPane, mintCell }) => split(DEFAULT_CHART_CELL_ID, 'east', mintCell(), mintPane()));
    d.dispatch(({ mintPane, pickRect }) => floatCmd(mintPane(), pickRect(), 2, { paneRecord: REC('w') }));
    d.dispatch(({ pickRect }) => ({ kind: 'move-float', paneId: 'pane:m2', rect: pickRect(), scope: paneScope('pane:m2') }));
    d.dispatch(() => ({ kind: 'set-focused', paneId: 'pane:m1', scope: paneScope('pane:m1') }));

    let replayed = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    for (const cmd of d.log) replayed = applyCommand(replayed, cmd);
    assert.deepStrictEqual(replayed, d.state, 'the log alone IS the state — bit-exact');
  });
});

// ── Refusals & batch atomicity ────────────────────────────────────────────────────────────────

describe('layout-store — fail-loud refusals', () => {
  test('matrix: every misuse refuses deterministically', () => {
    const s = boot();
    const cases = [
      ['unknown pane move', { kind: 'move-float', paneId: 'nope', rect: { x: 0, y: 0, w: 1, h: 1 }, scope: paneScope('nope') }, /not floating/],
      ['mint collision (pane)', dock('pane:b', 'cell:b', { paneRecord: REC() }), /already exists/],
      ['mint collision (cell)', split('cell:b', 'east', 'cell:b', 'pane:zz'), /already exists/],
      ['move of unknown pane', dock('pane:zz', 'cell:b'), /unknown/],
      ['unknown target cell', dock('pane:f', 'cell:zz'), /unknown/],
      ['set-active non-member', { kind: 'set-active-tab', cellId: 'cell:b', paneId: 'pane:f', scope: STRUCTURAL }, /not a member/],
      ['close last workspace', { kind: 'remove-workspace', name: 'Défaut', scope: STRUCTURAL }, /last workspace/],
      ['duplicate workspace', { kind: 'add-workspace', name: 'Défaut', layout: defaultWorkspace(), makeActive: false, index: null, scope: STRUCTURAL }, /already exists/],
      ['unknown workspace switch', { kind: 'switch-workspace', name: 'Nope', scope: STRUCTURAL }, /unknown/],
      ['move-tab of a float', { kind: 'move-tab', paneId: 'pane:f', toCellId: 'cell:b', index: null, makeActive: true, scope: STRUCTURAL }, /not a tab/],
      ['maximize unknown pane', { kind: 'set-maximized', paneId: 'ghost', scope: paneScope('ghost') }, /unknown/],
    ];
    for (const [label, cmd, pattern] of cases) {
      assert.throws(() => applyCommand(s, cmd), pattern, label);
      const r = tryApplyCommand(s, cmd);
      assert.strictEqual(r.applied, false, `${label}: tryApply refuses`);
      assert.strictEqual(r.state, s, `${label}: state reference untouched`);
    }
  });

  test('the LAST cell cannot lose its last pane (≥ 1 ChartView) by any route', () => {
    const s = migrateFromLegacy(null, () => 'u');
    assert.throws(() => applyCommand(s, floatCmd(DEFAULT_CHART_PANE_ID, { x: 0, y: 0, w: 10, h: 10 }, 1)), /last pane of the last cell/);
    assert.throws(() => applyCommand(s, { kind: 'close-cell', cellId: DEFAULT_CHART_CELL_ID, scope: STRUCTURAL }), /last cell/);
    assert.throws(() => applyCommand(s, stash(DEFAULT_CHART_PANE_ID)), /last pane of the last cell/);
  });

  test('batch is ATOMIC: a failing sub-command leaves the state untouched', () => {
    const s = boot();
    const cmd = {
      kind: 'batch',
      commands: [
        { kind: 'set-focused', paneId: 'pane:b', scope: paneScope('pane:b') },
        { kind: 'move-float', paneId: 'nope', rect: { x: 0, y: 0, w: 1, h: 1 }, scope: paneScope('nope') },
      ],
      scope: STRUCTURAL,
    };
    const r = tryApplyCommand(s, cmd);
    assert.strictEqual(r.applied, false);
    assert.strictEqual(r.state, s, 'all-or-nothing');
    assert.throws(() => applyCommand(s, cmd), /not floating/);
  });
});

// ── POST-SEAL P7 fix: gutter-with-pane §13bis re-validation ───────────────────────────────────
// The (branchPath, index) positional reference is resolved on the PRE-drop tree; takePane may
// close the source cell and restructure before insertAtGutter. Matrix: {target collapses →
// refuse (was a RAW throw through the never-throw seam)} × {sibling slot vanishes → index
// shift (was a SILENT misplacement)} × {index ≤ removed → unshifted} × {no tree detach
// (float source) → exact} × {root hoist-flip → refuse (would insert on the wrong axis)} ×
// {deep collapse replacing a slot 1-for-1 → unshifted apply}.

describe('layout-store — gutter-with-pane re-validation (P7, §13bis)', () => {
  const gutter = (paneId, index, newCellId, paneRecord = null) =>
    ({ kind: 'gutter-with-pane', branchPath: [], index, newCellId, paneId, paneRecord, scope: STRUCTURAL });
  const leafIds = (s) => leaves(ws(s).splitTree).map((l) => l.id);

  test('M-A 2-pane root collapse: refused clean (no raw throw), state unchanged', () => {
    let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    s = applyCommand(s, split(DEFAULT_CHART_CELL_ID, 'east', 'cell:b', 'pane:b'));
    const r = tryApplyCommand(s, gutter('pane:b', 1, 'cell:m'));
    assert.strictEqual(r.applied, false, 'refused, not thrown');
    assert.match(r.reason, /restructured/);
    assert.deepStrictEqual(r.state, s, 'zero mutation');
  });

  test('M-C sibling slot vanishes BEFORE the insertion point: index shifts left (was a silent misplacement)', () => {
    let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    s = applyCommand(s, split(DEFAULT_CHART_CELL_ID, 'east', 'cell:b', 'pane:b'));
    s = applyCommand(s, split('cell:b', 'east', 'cell:c', 'pane:c'));   // root row [chart, b, c]
    s = applyCommand(s, gutter('pane:b', 2, 'cell:m'));                 // drop pane:b on the b|c gutter
    assert.deepStrictEqual(leafIds(s), [DEFAULT_CHART_CELL_ID, 'cell:m', 'cell:c'],
      'lands BETWEEN the survivors (unfixed: [chart, c, m])');
    assert.deepStrictEqual(lintLayout(s), []);
  });

  test('M-D removal AFTER the insertion point: index unshifted', () => {
    let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    s = applyCommand(s, split(DEFAULT_CHART_CELL_ID, 'east', 'cell:b', 'pane:b'));
    s = applyCommand(s, split('cell:b', 'east', 'cell:c', 'pane:c'));
    s = applyCommand(s, gutter('pane:c', 1, 'cell:m'));                 // drop pane:c on the chart|b gutter
    assert.deepStrictEqual(leafIds(s), [DEFAULT_CHART_CELL_ID, 'cell:m', 'cell:b']);
    assert.deepStrictEqual(lintLayout(s), []);
  });

  test('M-H drop on the gutter adjacent to its OWN cell (index === removed): lands in the vacated slot', () => {
    let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    s = applyCommand(s, split(DEFAULT_CHART_CELL_ID, 'east', 'cell:b', 'pane:b'));
    s = applyCommand(s, split('cell:b', 'east', 'cell:c', 'pane:c'));   // [chart, b, c]
    s = applyCommand(s, gutter('pane:b', 1, 'cell:m'));                 // chart|b gutter: index 1 === removed 1
    assert.deepStrictEqual(leafIds(s), [DEFAULT_CHART_CELL_ID, 'cell:m', 'cell:c'],
      'the <= bound holds the index — a < mutation would misplace [m, chart, c]');
    assert.deepStrictEqual(lintLayout(s), []);
  });

  test('M-E float source (no tree detach): exact insertion at the commanded index', () => {
    let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    s = applyCommand(s, split(DEFAULT_CHART_CELL_ID, 'east', 'cell:b', 'pane:b'));
    s = applyCommand(s, floatCmd('pane:f', { x: 0, y: 0, w: 100, h: 100 }, 1, { paneRecord: REC() }));
    s = applyCommand(s, gutter('pane:f', 1, 'cell:m'));
    assert.deepStrictEqual(leafIds(s), [DEFAULT_CHART_CELL_ID, 'cell:m', 'cell:b']);
    assert.strictEqual(ws(s).floats.length, 0, 'the float docked');
    assert.deepStrictEqual(lintLayout(s), []);
  });

  test('M-F root hoist-flip: refused (a naive insert would land on the WRONG AXIS)', () => {
    let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    s = applyCommand(s, split(DEFAULT_CHART_CELL_ID, 'east', 'cell:b', 'pane:b'));
    s = applyCommand(s, split(DEFAULT_CHART_CELL_ID, 'south', 'cell:y', 'pane:y'));  // root row [col[chart,y], b]
    const r = tryApplyCommand(s, gutter('pane:b', 1, 'cell:m'));        // detach b → root hoists col (axis flip)
    assert.strictEqual(r.applied, false);
    assert.deepStrictEqual(r.state, s, 'zero mutation');
  });

  test('M-G deep collapse replaces a slot 1-for-1: indices hold, applies', () => {
    let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    s = applyCommand(s, split(DEFAULT_CHART_CELL_ID, 'east', 'cell:b', 'pane:b'));
    s = applyCommand(s, split(DEFAULT_CHART_CELL_ID, 'south', 'cell:y', 'pane:y'));  // root row [col[chart,y], b]
    s = applyCommand(s, gutter('pane:y', 1, 'cell:m'));                 // detach y → col collapses → chart fills slot 0
    assert.deepStrictEqual(leafIds(s), [DEFAULT_CHART_CELL_ID, 'cell:m', 'cell:b']);
    assert.deepStrictEqual(lintLayout(s), []);
  });
});

// ── wrap-root-with-pane re-validation (T-B oracle finding, §13bis) ────────────────────────────
// commandForDrop picks the container-edge wrap AXIS as perpendicular to the PRE-detach root.
// When takePane collapses a 2-child root by HOISTING a branch survivor, the root orientation
// FLIPS and the same wrap would dock to the WRONG edge (a north drop landing west). MATRIX:
// {branch-hoist collapse → REFUSE (was a wrong-edge mis-dock)} × {multi-child detach → wrap
// proceeds} × {leaf-promotion collapse → wrap proceeds (orientation kept, split correct)}.

describe('layout-store — wrap-root-with-pane re-validation (§13bis)', () => {
  const wrap = (paneId, side, newCellId) =>
    ({ kind: 'wrap-root-with-pane', side, newCellId, paneId, paneRecord: null, scope: STRUCTURAL });
  const leafIds = (s) => leaves(ws(s).splitTree).map((l) => l.id);
  const rootAxis = (s) => ws(s).splitTree.rootOrientation;

  test('branch-hoist collapse flips the root axis → REFUSED clean (no wrong-edge mis-dock)', () => {
    // build row[ column[chart, cell:m], cell:L(mono) ] — L is a direct root child, its sibling
    // is a branch. Dragging pane:L to a perpendicular edge mints wrap{start}; takePane closes
    // cell:L → the row collapses to the hoisted column (axis FLIPS row→column).
    let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    s = applyCommand(s, split(DEFAULT_CHART_CELL_ID, 'east', 'cell:L', 'pane:L'));
    s = applyCommand(s, split(DEFAULT_CHART_CELL_ID, 'south', 'cell:m', 'pane:m'));   // row[col[chart,m], L]
    assert.strictEqual(rootAxis(s), 'row', 'fixture: row root with a column-branch sibling of L');
    const r = tryApplyCommand(s, wrap('pane:L', 'start', 'cell:new'));
    assert.strictEqual(r.applied, false, 'refused, not a wrong-edge dock');
    assert.match(r.reason, /flipped the root axis/);
    assert.deepStrictEqual(r.state, s, 'zero mutation');
  });

  test('multi-child detach does NOT collapse → wrap proceeds correctly', () => {
    // row[chart, cell:L, cell:n]: taking pane:L leaves row[chart, n] (still row) → wrap on top.
    let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    s = applyCommand(s, split(DEFAULT_CHART_CELL_ID, 'east', 'cell:L', 'pane:L'));
    s = applyCommand(s, split('cell:L', 'east', 'cell:n', 'pane:n'));                 // row[chart, L, n]
    const r = tryApplyCommand(s, wrap('pane:L', 'start', 'cell:new'));
    assert.strictEqual(r.applied, true, 'no collapse, no flip → wrap applies');
    assert.strictEqual(rootAxis(r.state), 'column', 'wrapped perpendicular to the row root');
    assert.ok(leafIds(r.state).includes('cell:new'));
    assert.deepStrictEqual(lintLayout(r.state), []);
  });

  test('leaf-promotion collapse keeps the axis → wrap proceeds (the intended split)', () => {
    // row[chart, cell:L]: taking pane:L promotes chart to a leaf root (axis KEPT 'row'); wrapping
    // the leaf flips to column → the pane docks on top. Correct, must NOT refuse.
    let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    s = applyCommand(s, split(DEFAULT_CHART_CELL_ID, 'east', 'cell:L', 'pane:L'));
    const r = tryApplyCommand(s, wrap('pane:L', 'start', 'cell:new'));
    assert.strictEqual(r.applied, true, 'leaf promotion keeps orientation → no false refuse');
    assert.deepStrictEqual(leafIds(r.state), ['cell:new', DEFAULT_CHART_CELL_ID], 'pane docked on top');
    assert.deepStrictEqual(lintLayout(r.state), []);
  });
});

// ── lintLayout matrix ─────────────────────────────────────────────────────────────────────────

describe('layout-store — lintLayout (the invariant oracle)', () => {
  const base = () => JSON.parse(JSON.stringify(boot()));
  const cases = [
    ['pane placed twice', (s) => { ws(s).floats.push({ id: 'pane:b', x: 0, y: 0, w: 1, h: 1, z: 1, pinned: false }); }, /placed twice/],
    ['placement without record', (s) => { ws(s).floats.push({ id: 'ghost', x: 0, y: 0, w: 1, h: 1, z: 1, pinned: false }); }, /no record/],
    ['record without placement', (s) => { ws(s).panes.orphan = REC(); }, /no placement/],
    ['duplicate workspace names', (s) => { s.workspaces.push({ ...s.workspaces[0] }); }, /duplicate workspace name/],
    ['active missing', (s) => { s.activeWorkspace = 'Nope'; }, /missing/],
    ['maximized unknown', (s) => { s.workspaces[0].layout = { ...ws(s), maximized: 'ghost' }; }, /maximized 'ghost' unknown/],
    ['duplicate slot uid', (s) => { s.workspaces[0].layout = { ...ws(s), slots: { x: [{ uid: 'a', item: 'i', options: null }, { uid: 'a', item: 'j', options: null }] } }; }, /duplicate uid/],
    ['invalid slotFlow mode', (s) => { s.workspaces[0].layout = { ...ws(s), slotFlow: { 'toolbar.primary': 'sideways' } }; }, /slotFlow 'toolbar\.primary': invalid mode/],
    ['bad version', (s) => { s.version = 99; }, /unknown schema version/],
    ['splitTree violation surfaces', (s) => { findLeaf(ws(s).splitTree, 'cell:b').leaf.group.members.length = 0; }, /splitTree/],
  ];
  for (const [label, mutate, pattern] of cases) {
    test(`lint: ${label}`, () => {
      const s = base();
      mutate(s);
      assert.ok(lintLayout(s).some((v) => pattern.test(v)), `${pattern} in: ${lintLayout(s).join(' | ')}`);
    });
  }
});

// ── placementOf — the LIVE matter-state hydration seam ────────────────────────────────────────

describe('layout-store — placementOf feeds initialMatterState (§2bis hydration, cross-module)', () => {
  test('all four placements hydrate to their settled matter states', () => {
    const s = boot();
    const expectations = [
      ['pane:b', 'cell', 'solid'],
      ['pane:f', 'float', 'floating'],
      ['pane:s', 'spatial', 'spatial'],
      ['pane:c', 'stash', 'solid'],
    ];
    for (const [paneId, kind, matter] of expectations) {
      const p = placementOf(ws(s), paneId);
      assert.strictEqual(p.kind, kind, paneId);
      assert.strictEqual(initialMatterState(p), matter, `${paneId} hydrates ${matter}`);
    }
    assert.strictEqual(placementOf(ws(s), 'nope'), null);
  });
});

// ── Seeded fuzz: lint every step + full inverse unwind ────────────────────────────────────────

describe('layout-store — seeded fuzz (5 × 120 ops, invert-unwind to initial)', () => {
  test('every random valid command lints clean and the reversed inverses land on the EXACT initial state', () => {
    let gutterApplied = 0, gutterRefused = 0;   // P8: the P7 re-validation path must be stressed BOTH ways
    for (let seed = 1; seed <= 5; seed++) {
      const rand = lcg(seed * 101);
      let s = boot();
      const initial = s;
      const inverses = [];
      let mint = 0;
      const pick = (arr) => arr[Math.floor(rand() * arr.length)];
      for (let i = 0; i < 120; i++) {
        const w = ws(s);
        const cells = leaves(w.splitTree);
        const floats = w.floats;
        const spatials = w.spatial;
        const paneIds = Object.keys(w.panes);
        const candidates = [];
        candidates.push(() => split(pick(cells).id, pick(['north', 'south', 'east', 'west']), `cell:z${seed}-${mint}`, `pane:z${seed}-${mint++}`));
        candidates.push(() => dock(`pane:d${seed}-${mint}`, pick(cells).id, { paneRecord: REC(`d${mint++}`) }));
        candidates.push(() => floatCmd(`pane:w${seed}-${mint}`, { x: rand() * 500, y: rand() * 300, w: 100, h: 80 }, i, { paneRecord: REC(`w${mint++}`) }));
        if (floats.length > 0) {
          candidates.push(() => ({ kind: 'move-float', paneId: pick(floats).id, rect: { x: rand() * 400, y: rand() * 200, w: 120, h: 90 }, scope: paneScope() }));
          candidates.push(() => ({ kind: 'pin-float', paneId: pick(floats).id, pinned: rand() < 0.5, scope: paneScope() }));
          candidates.push(() => lift(pick(floats).id));
          candidates.push(() => stash(pick(floats).id));
        }
        if (spatials.length > 0) {
          candidates.push(() => floatCmd(pick(spatials).id, { x: 5, y: 5, w: 90, h: 70 }, i));
        }
        const multi = cells.filter((c) => c.group.members.length >= 2);
        if (multi.length > 0) {
          const cell = pick(multi);
          candidates.push(() => ({ kind: 'set-active-tab', cellId: cell.id, paneId: pick(cell.group.members), scope: STRUCTURAL }));
          candidates.push(() => ({ kind: 'move-tab', paneId: pick(cell.group.members), toCellId: pick(cells).id, index: null, makeActive: rand() < 0.5, scope: STRUCTURAL }));
        }
        if (cells.length >= 2 && rand() < 0.3) {
          candidates.push(() => ({ kind: 'close-cell', cellId: pick(cells).id, scope: STRUCTURAL }));
        }
        if (w.splitTree.root.kind === 'branch') {
          candidates.push(() => ({ kind: 'sash', branchPath: [], seam: Math.floor(rand() * (w.splitTree.root.children.length - 1)), deltaFraction: rand() - 0.5, scope: STRUCTURAL }));
          // P8: stress the P7 gutter re-validation — mint variant AND move variant (the move
          // detaches a docked pane, exercising shift / collapse-refuse / graft-refuse on
          // random deep trees).
          const rootN = w.splitTree.root.children.length;
          candidates.push(() => ({ kind: 'gutter-with-pane', branchPath: [], index: Math.floor(rand() * (rootN + 1)), newCellId: `cell:g${seed}-${mint}`, paneId: `pane:g${seed}-${mint++}`, paneRecord: REC(`g${mint}`), scope: STRUCTURAL }));
          candidates.push(() => ({ kind: 'gutter-with-pane', branchPath: [], index: Math.floor(rand() * (rootN + 1)), newCellId: `cell:gm${seed}-${mint++}`, paneId: pick(cells.flatMap((c) => c.group.members)), paneRecord: null, scope: STRUCTURAL }));
        }
        candidates.push(() => ({ kind: 'set-focused', paneId: pick(paneIds), scope: paneScope() }));
        candidates.push(() => ({ kind: 'set-maximized', paneId: rand() < 0.3 ? null : pick(paneIds), scope: paneScope() }));

        const cmd = pick(candidates)();
        const r = tryApplyCommand(s, cmd);
        if (cmd.kind === 'gutter-with-pane') { if (r.applied) gutterApplied += 1; else gutterRefused += 1; }
        if (!r.applied) continue;                        // a randomly-invalid pick (e.g. move-tab landing on its emptied source) skips
        const inverse = invertCommand(s, cmd);
        s = r.state;
        const violations = lintLayout(s);
        assert.deepStrictEqual(violations, [], `seed ${seed} op ${i} (${cmd.kind}): ${violations.join(' | ')}`);
        inverses.push(inverse);
      }
      for (let k = inverses.length - 1; k >= 0; k--) s = applyCommand(s, inverses[k]);
      assert.deepStrictEqual(s, initial, `seed ${seed}: the unwind lands on the exact initial state`);
    }
    assert.ok(gutterApplied >= 1, 'the fuzz APPLIED gutter-with-pane at least once (P7 path stressed)');
    assert.ok(gutterRefused >= 1, 'the fuzz REFUSED gutter-with-pane at least once (re-validation stressed)');
  });
});

// ── P5 S1 — spatial hardening: pose sanitize, reducer refuse/clamp, restore normalization ─────

describe('layout-store — P5 S1 spatial hardening', () => {
  const CHART_POSE = { anchorMode: 'chart', zNorm: -0.5, billboard: false, anchor: { kind: 'chart', bar: 1234, price: 42.5 }, keepAliveIfCulled: false };
  const updateCmd = (paneId, placement) => ({ kind: 'update-spatial', paneId, placement, scope: paneScope(paneId) });

  test('sanitizeSpatialPose — identity on clean poses (both anchor kinds, boundary values incl. ±1 and 0/1 fracs)', () => {
    for (const pose of [
      SPATIAL_POSE, CHART_POSE,
      { ...SPATIAL_POSE, zNorm: 1 }, { ...SPATIAL_POSE, zNorm: -1 },
      { ...SPATIAL_POSE, anchor: { kind: 'viewport', cellFracX: 0, cellFracY: 1 } },
      { ...CHART_POSE, anchor: { kind: 'chart', bar: -1e12, price: 8.9e307 } },   // finite big values pass UNclamped (no meaningful range)
    ]) {
      assert.deepStrictEqual(sanitizeSpatialPose(pose), pose);
    }
  });

  test('sanitizeSpatialPose — REFUSE matrix: every non-finite field and the anchorMode≠anchor.kind incoherence ⇒ null', () => {
    const bad = [
      { ...SPATIAL_POSE, zNorm: NaN }, { ...SPATIAL_POSE, zNorm: Infinity }, { ...SPATIAL_POSE, zNorm: -Infinity },
      { ...SPATIAL_POSE, anchor: { kind: 'viewport', cellFracX: NaN, cellFracY: 0.5 } },
      { ...SPATIAL_POSE, anchor: { kind: 'viewport', cellFracX: 0.5, cellFracY: Infinity } },
      { ...CHART_POSE, anchor: { kind: 'chart', bar: NaN, price: 1 } },
      { ...CHART_POSE, anchor: { kind: 'chart', bar: 1, price: -Infinity } },
      { ...SPATIAL_POSE, anchorMode: 'chart' },                                    // mode says chart, anchor is viewport
      { ...CHART_POSE, anchorMode: 'viewport' },                                   // mode says viewport, anchor is chart
      { ...CHART_POSE, anchorMode: 'weird', anchor: { kind: 'weird', bar: 1, price: 2 } },   // seal p1: foreign SELF-COHERENT kind — disk bytes, not tsc's problem
      null, undefined, 42, 'pose',                                                 // seal p2 HIGH: the pose itself is disk bytes
      { ...SPATIAL_POSE, anchor: null }, { ...SPATIAL_POSE, anchor: undefined },   // anchor object missing/null
      { ...SPATIAL_POSE, anchor: 7 },                                              // anchor a non-object
    ];
    for (const pose of bad) assert.strictEqual(sanitizeSpatialPose(pose), null, JSON.stringify(pose));
  });

  test('sanitizeSpatialPose — CLAMP matrix: finite out-of-range zNorm/cellFrac clamp, −0 kept, other fields untouched', () => {
    assert.strictEqual(sanitizeSpatialPose({ ...SPATIAL_POSE, zNorm: 1e9 }).zNorm, 1);
    assert.strictEqual(sanitizeSpatialPose({ ...SPATIAL_POSE, zNorm: -1e9 }).zNorm, -1);
    assert.strictEqual(sanitizeSpatialPose({ ...SPATIAL_POSE, zNorm: 1.02 }).zNorm, 1);
    assert.ok(Object.is(sanitizeSpatialPose({ ...SPATIAL_POSE, zNorm: -0 }).zNorm, -0), '−0 is finite in-range: kept verbatim (z = −0·zLim is harmless)');
    const c = sanitizeSpatialPose({ ...SPATIAL_POSE, anchor: { kind: 'viewport', cellFracX: -0.2, cellFracY: 1.7 } });
    assert.deepStrictEqual(c.anchor, { kind: 'viewport', cellFracX: 0, cellFracY: 1 });
    assert.strictEqual(c.billboard, SPATIAL_POSE.billboard);
    assert.strictEqual(c.keepAliveIfCulled, SPATIAL_POSE.keepAliveIfCulled);
  });

  test('reducer — lift-spatial REFUSES a non-finite/incoherent pose (fail-loud; tryApply reports, state untouched)', () => {
    const s0 = boot();
    for (const placement of [
      { ...SPATIAL_POSE, zNorm: NaN },
      { ...SPATIAL_POSE, anchorMode: 'chart' },
      { ...CHART_POSE, anchor: { kind: 'chart', bar: Infinity, price: 1 } },
    ]) {
      const r = tryApplyCommand(s0, lift('pane:c', { placement }));
      assert.strictEqual(r.applied, false);
      assert.strictEqual(r.state, s0, 'refused ⇒ state reference untouched');
      assert.throws(() => applyCommand(s0, lift('pane:c', { placement })), /lift-spatial: non-finite or incoherent/);
    }
  });

  test('reducer — update-spatial REFUSES bad poses AND still refuses a non-spatial pane', () => {
    const s0 = boot();
    assert.throws(() => applyCommand(s0, updateCmd('pane:s', { ...SPATIAL_POSE, zNorm: Infinity })), /update-spatial: non-finite or incoherent/);
    assert.throws(() => applyCommand(s0, updateCmd('pane:f', SPATIAL_POSE)), /is not spatial/);
  });

  test('reducer — lift/update APPLY the CLAMPED pose (a 1.02 scrub lands at 1, lint stays clean)', () => {
    let s = boot();
    s = applyCommand(s, updateCmd('pane:s', { ...SPATIAL_POSE, zNorm: 1.02 }));
    assert.strictEqual(ws(s).spatial.find((x) => x.id === 'pane:s').zNorm, 1);
    s = applyCommand(s, lift('pane:c2', { placement: { ...SPATIAL_POSE, anchor: { kind: 'viewport', cellFracX: 1.4, cellFracY: -3 } } }));
    assert.deepStrictEqual(ws(s).spatial.find((x) => x.id === 'pane:c2').anchor, { kind: 'viewport', cellFracX: 1, cellFracY: 0 });
    assert.deepStrictEqual(lintLayout(s), []);
  });

  test('lint — a smuggled bad pose (bypassing the reducer) is CAUGHT: non-finite, incoherent, out-of-range each named', () => {
    const s0 = boot();
    const poison = (patch) => {
      const w = ws(s0);
      const spatial = w.spatial.map((x) => (x.id === 'pane:s' ? { ...x, ...patch } : x));
      return { ...s0, workspaces: s0.workspaces.map((e) => (e.name === s0.activeWorkspace ? { ...e, layout: { ...w, spatial } } : e)) };
    };
    assert.match(lintLayout(poison({ zNorm: NaN })).join('|'), /non-finite or incoherent/);
    assert.match(lintLayout(poison({ anchorMode: 'chart' })).join('|'), /anchorMode 'chart' vs anchor 'viewport'/);
    assert.match(lintLayout(poison({ zNorm: 3 })).join('|'), /zNorm 3 out of/);
    assert.match(lintLayout(poison({ anchor: { kind: 'viewport', cellFracX: 2, cellFracY: 0 } })).join('|'), /cellFrac out of/);
    assert.match(lintLayout(poison({ anchorMode: 'weird', anchor: { kind: 'weird', bar: 1, price: 2 } })).join('|'), /non-finite or incoherent/, 'seal p1: foreign self-coherent kind caught by the oracle');
  });

  test('round-trip — lift → update(depth) → surface(float-pane) → undo×2 lands EXACT, redo×2 re-lands, lint after every step', () => {
    const s0 = boot();
    const h = createUndoHistory();
    let s = s0;
    const step = (cmd) => { const inv = h.record(s, cmd); void inv; s = applyCommand(s, cmd); assert.deepStrictEqual(lintLayout(s), []); };
    step(updateCmd('pane:s', { ...SPATIAL_POSE, zNorm: -0.9 }));
    step({ kind: 'float-pane', paneId: 'pane:s', rect: { x: 5, y: 6, w: 300, h: 200 }, z: 9, pinned: false, paneRecord: null, index: null, scope: paneScope('pane:s') });
    const sAfter = s;
    for (let i = 0; i < 2; i++) { const u = h.undo(); assert.ok(u); s = applyCommand(s, u); assert.deepStrictEqual(lintLayout(s), []); }
    assert.deepStrictEqual(s, s0, 'undo unwinds to the exact pre-gesture state (surface + depth)');
    for (let i = 0; i < 2; i++) { const r = h.redo(); assert.ok(r); s = applyCommand(s, r); }
    assert.deepStrictEqual(s, sAfter, 'redo re-lands the exact post state');
  });

  test('round-trip — a CLAMPED command replays bit-exact (auto-contained commands hold under clamp)', () => {
    // seal p1 coverage lock: apply→undo→redo where the APPLY clamps (zNorm 1.02 → 1).
    const s0 = boot();
    const h = createUndoHistory();
    const cmd = updateCmd('pane:s', { ...SPATIAL_POSE, zNorm: 1.02 });
    h.record(s0, cmd);
    const s1 = applyCommand(s0, cmd);
    assert.strictEqual(ws(s1).spatial.find((x) => x.id === 'pane:s').zNorm, 1, 'applied CLAMPED');
    const u = h.undo();
    const back = applyCommand(s1, u);
    assert.deepStrictEqual(back, s0, 'undo of a clamped apply restores the EXACT prior state');
    const r = h.redo();
    const again = applyCommand(back, r);
    assert.deepStrictEqual(again, s1, 'redo re-applies the original command and re-clamps deterministically');
  });

  test('normalizeRestoredSpatial — identity (SAME reference) when clean or when no spatial lane', () => {
    const s0 = boot();
    assert.strictEqual(normalizeRestoredSpatial(s0), s0);
    const empty = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    assert.strictEqual(normalizeRestoredSpatial(empty), empty);
  });

  test('normalizeRestoredSpatial — clamps out-of-range kept entries in place (order preserved)', () => {
    const s0 = boot();
    const w = ws(s0);
    const poisoned = { ...s0, workspaces: s0.workspaces.map((e) => (e.name === s0.activeWorkspace ? { ...e, layout: { ...w, spatial: w.spatial.map((x) => ({ ...x, zNorm: 7 })) } } : e)) };
    const n = normalizeRestoredSpatial(poisoned);
    assert.notStrictEqual(n, poisoned);
    assert.strictEqual(ws(n).spatial.find((x) => x.id === 'pane:s').zNorm, 1);
    assert.deepStrictEqual(lintLayout(n), []);
  });

  test('normalizeRestoredSpatial — DEMOTES unprovable entries to cascaded floats above topZ (never a broken workspace)', () => {
    let s = boot();
    s = applyCommand(s, lift('pane:c2b', { paneRecord: REC('extra'), placement: CHART_POSE }));
    const w = ws(s);
    const spatial = w.spatial.map((x, i) => (i === 0 ? { ...x, zNorm: NaN } : { ...x, anchorMode: 'viewport' }));   // first non-finite, second incoherent
    const poisoned = { ...s, workspaces: s.workspaces.map((e) => (e.name === s.activeWorkspace ? { ...e, layout: { ...w, spatial } } : e)) };
    const n = normalizeRestoredSpatial(poisoned);
    const nw = ws(n);
    assert.deepStrictEqual(nw.spatial, [], 'both demoted');
    const demoted = nw.floats.filter((f) => spatial.some((x) => x.id === f.id));
    assert.strictEqual(demoted.length, 2);
    const topZbefore = w.floats.reduce((m, f) => Math.max(m, f.z), 0);
    assert.deepStrictEqual(demoted.map((f) => f.z), [topZbefore + 1, topZbefore + 2], 'born above topZ, deterministic cascade');
    assert.deepStrictEqual(demoted.map((f) => [f.x, f.y]), [[24, 24], [40, 40]]);
    assert.deepStrictEqual(lintLayout(n), []);
    for (const f of demoted) assert.deepStrictEqual(placementOf(nw, f.id).kind, 'float');
  });

  test('normalizeRestoredSpatial — DISK BYTES resilience: null/id-less/anchor-null entries never throw (drop or demote, lint-clean)', () => {
    const s0 = boot();
    const w = ws(s0);
    const spatial = [
      null,                                                                        // dropped (no id)
      { id: 42, anchorMode: 'viewport', zNorm: 0, billboard: true, anchor: { kind: 'viewport', cellFracX: 0, cellFracY: 0 }, keepAliveIfCulled: false },   // non-string id → dropped
      { ...w.spatial[0], anchor: null },                                           // anchor null → demoted (has id)
    ];
    const poisoned = { ...s0, workspaces: s0.workspaces.map((e) => (e.name === s0.activeWorkspace ? { ...e, layout: { ...w, spatial } } : e)) };
    const n = normalizeRestoredSpatial(poisoned);                                  // MUST NOT THROW
    const nw = ws(n);
    assert.deepStrictEqual(nw.spatial, [], 'lane fully repaired');
    assert.ok(nw.floats.some((f) => f.id === 'pane:s'), 'the id-bearing corrupt entry demoted');
    assert.strictEqual(nw.floats.length, w.floats.length + 1, 'the id-less entries DROPPED (nothing to demote)');
    assert.deepStrictEqual(lintLayout(n), [], 'output lint-clean (the dropped entries carried no pane records — no orphan)');
  });

  test('normalizeRestoredSpatial — demote onto an EXISTING float id never duplicates (seal p2 MED)', () => {
    const s0 = boot();
    const w = ws(s0);
    // pane:f floats already; a corrupt spatial entry claims the same id.
    const spatial = [...w.spatial, { id: 'pane:f', anchorMode: 'viewport', zNorm: NaN, billboard: true, anchor: { kind: 'viewport', cellFracX: 0, cellFracY: 0 }, keepAliveIfCulled: false }];
    const poisoned = { ...s0, workspaces: s0.workspaces.map((e) => (e.name === s0.activeWorkspace ? { ...e, layout: { ...w, spatial } } : e)) };
    const n = normalizeRestoredSpatial(poisoned);
    const nw = ws(n);
    assert.strictEqual(nw.floats.filter((f) => f.id === 'pane:f').length, 1, 'exactly ONE float survives — the existing one');
    assert.deepStrictEqual(nw.floats.find((f) => f.id === 'pane:f'), w.floats.find((f) => f.id === 'pane:f'), 'the existing float untouched');
    assert.deepStrictEqual(nw.spatial.map((x) => x.id), ['pane:s'], 'the corrupt claim left the spatial lane');
    assert.deepStrictEqual(lintLayout(n), []);
  });

  test('normalizeRestoredSpatial — CONTAINER totality (seal p3): garbage workspaces/layout/spatial never throw', () => {
    const s0 = boot();
    const w = ws(s0);
    // spatial field NON-ARRAY on a sound workspace → repaired to []
    const badSpatial = { ...s0, workspaces: s0.workspaces.map((e) => (e.name === s0.activeWorkspace ? { ...e, layout: { ...w, spatial: 42 } } : e)) };
    const n1 = normalizeRestoredSpatial(badSpatial);
    assert.deepStrictEqual(ws(n1).spatial, [], 'non-array spatial repaired to []');
    // layout itself garbage → rides through untouched (not our lane), NO throw
    const badLayout = { ...s0, workspaces: [{ name: 'X', thumbRef: null, layout: null }, ...s0.workspaces] };
    const n2 = normalizeRestoredSpatial(badLayout);
    assert.strictEqual(n2.workspaces[0].layout, null, 'garbage layout untouched');
    // workspaces itself garbage → same reference back, NO throw
    const badWs = { ...s0, workspaces: 'oops' };
    assert.strictEqual(normalizeRestoredSpatial(badWs), badWs);
    // demote NEEDED while floats is GARBAGE (seal p4 MED): repaired, never a throw —
    // a background workspace's corruption must not deny the whole boot.
    const demoteBadFloats = { ...s0, workspaces: s0.workspaces.map((e) => (e.name === s0.activeWorkspace ? { ...e, layout: { ...w, floats: null, spatial: w.spatial.map((x) => ({ ...x, zNorm: NaN })) } } : e)) };
    const n3 = normalizeRestoredSpatial(demoteBadFloats);   // MUST NOT THROW
    assert.deepStrictEqual(ws(n3).spatial, [], 'lane repaired');
    assert.deepStrictEqual(ws(n3).floats.map((f) => f.id), ['pane:s'], 'garbage floats repaired to a fresh array holding the demote');
    // ELEMENT-level garbage in floats/stash while a demote runs (seal p6 MED): never a
    // throw; the touched floats base is cleaned (repair-on-touch), the demote lands.
    const demoteBadElems = { ...s0, workspaces: s0.workspaces.map((e) => (e.name === s0.activeWorkspace ? { ...e, layout: { ...w, floats: [null, ...w.floats, { z: 5 }], stash: [null, ...w.stash], spatial: w.spatial.map((x) => ({ ...x, zNorm: NaN })) } } : e)) };
    const n4 = normalizeRestoredSpatial(demoteBadElems);    // MUST NOT THROW
    assert.deepStrictEqual(ws(n4).spatial, [], 'lane repaired');
    assert.ok(ws(n4).floats.every((f) => f !== null && typeof f.id === 'string'), 'touched floats base cleaned of garbage elements');
    assert.ok(ws(n4).floats.some((f) => f.id === 'pane:s'), 'demote landed');
    // spatial ABSENT (undefined) → treated as non-array, repaired to []
    const noSpatial = { ...s0, workspaces: s0.workspaces.map((e) => (e.name === s0.activeWorkspace ? { ...e, layout: (() => { const { spatial, ...rest } = w; return rest; })() } : e)) };
    assert.deepStrictEqual(ws(normalizeRestoredSpatial(noSpatial)).spatial, [], 'missing spatial field repaired to []');
  });

  test('normalizeRestoredSpatial — demote onto a CELL or STASH id never duplicates (seal p3: all-lane dedup)', () => {
    const s0 = boot();
    const w = ws(s0);
    // pane:b is a cell tab; pane:c is stashed — corrupt spatial entries claim BOTH ids, plus a same-id pair.
    const claim = (id) => ({ id, anchorMode: 'viewport', zNorm: NaN, billboard: true, anchor: { kind: 'viewport', cellFracX: 0, cellFracY: 0 }, keepAliveIfCulled: false });
    const spatial = [...w.spatial, claim('pane:b'), claim('pane:c'), claim('pane:dup2'), claim('pane:dup2')];
    const panes = { ...w.panes, 'pane:dup2': REC('dup2') };
    const poisoned = { ...s0, workspaces: s0.workspaces.map((e) => (e.name === s0.activeWorkspace ? { ...e, layout: { ...w, spatial, panes } } : e)) };
    const n = normalizeRestoredSpatial(poisoned);
    const nw = ws(n);
    assert.ok(!nw.floats.some((f) => f.id === 'pane:b'), 'docked id NOT re-minted as a float');
    assert.ok(!nw.floats.some((f) => f.id === 'pane:c'), 'stashed id NOT re-minted as a float');
    assert.strictEqual(nw.floats.filter((f) => f.id === 'pane:dup2').length, 1, 'same-id corrupt PAIR mints exactly ONE float');
    assert.deepStrictEqual(lintLayout(n), []);
  });

  test('normalizeRestoredSpatial — a SANE+POISONED same-id spatial pair never duplicates (seal p6 LOW: keep IS a lane)', () => {
    const s0 = boot();
    const w = ws(s0);
    const sane = w.spatial[0];                                                     // pane:s, valid
    const poisonedTwin = { ...sane, zNorm: NaN };
    const poisoned = { ...s0, workspaces: s0.workspaces.map((e) => (e.name === s0.activeWorkspace ? { ...e, layout: { ...w, spatial: [sane, poisonedTwin] } } : e)) };
    const n = normalizeRestoredSpatial(poisoned);
    const nw = ws(n);
    assert.deepStrictEqual(nw.spatial, [sane], 'the sane entry survives in the spatial lane');
    assert.ok(!nw.floats.some((f) => f.id === sane.id), 'NO duplicate float minted for the poisoned twin');
    assert.deepStrictEqual(lintLayout(n), []);
  });

  test('lintLayout — corrupt CONTAINERS are reported, never a throw (seal p3: total oracle)', () => {
    const s0 = boot();
    const w = ws(s0);
    const poisoned = { ...s0, workspaces: s0.workspaces.map((e) => (e.name === s0.activeWorkspace ? { ...e, layout: { ...w, spatial: undefined, floats: null } } : e)) };
    const v = lintLayout(poisoned);   // MUST NOT THROW
    assert.match(v.join('|'), /lint threw on corrupt containers/);
  });

  test('lintLayout — a null spatial entry is REPORTED (malformed), never a throw', () => {
    const s0 = boot();
    const w = ws(s0);
    const poisoned = { ...s0, workspaces: s0.workspaces.map((e) => (e.name === s0.activeWorkspace ? { ...e, layout: { ...w, spatial: [null, ...w.spatial] } } : e)) };
    const v = lintLayout(poisoned);
    assert.match(v.join('|'), /malformed entry/);
  });

  test('normalizeRestoredSpatial — workspace isolation: an untouched workspace keeps its REFERENCE', () => {
    const s0 = boot();
    const w = ws(s0);
    const cleanWs = { name: 'Clean', thumbRef: null, layout: defaultWorkspace() };
    const poisoned = {
      ...s0,
      workspaces: [
        cleanWs,
        ...s0.workspaces.map((e) => (e.name === s0.activeWorkspace ? { ...e, layout: { ...w, spatial: w.spatial.map((x) => ({ ...x, zNorm: -9 })) } } : e)),
      ],
    };
    const n = normalizeRestoredSpatial(poisoned);
    assert.strictEqual(n.workspaces[0], cleanWs, 'clean workspace: same reference (no gratuitous rebuild)');
    assert.strictEqual(ws(n).spatial.find((x) => x.id === 'pane:s').zNorm, -1);
    // seal p1: same guarantee with the clean workspace AFTER the dirty one (the wsChanged
    // flag is per-workspace — an earlier dirty ws must not force a later clean rebuild).
    const cleanAfter = { name: 'CleanAfter', thumbRef: null, layout: defaultWorkspace() };
    const poisoned2 = { ...poisoned, workspaces: [...poisoned.workspaces.slice(1), cleanAfter] };
    const n2 = normalizeRestoredSpatial(poisoned2);
    assert.strictEqual(n2.workspaces[n2.workspaces.length - 1], cleanAfter, 'clean-AFTER-dirty keeps its reference too');
  });
});

test('S7 ledger: sanitizeSpatialPose coerces keepAliveIfCulled to a REAL boolean (pre-S5 bytes lack it)', () => {
  const base = { anchorMode: 'viewport', zNorm: -0.3, billboard: true, anchor: { kind: 'viewport', cellFracX: 0.5, cellFracY: 0.5 } };
  assert.strictEqual(sanitizeSpatialPose(base).keepAliveIfCulled, false, 'absent ⇒ false (the graved default)');
  assert.strictEqual(sanitizeSpatialPose({ ...base, keepAliveIfCulled: true }).keepAliveIfCulled, true, 'a true rides');
  assert.strictEqual(sanitizeSpatialPose({ ...base, keepAliveIfCulled: 'yes' }).keepAliveIfCulled, false, 'garbage ⇒ false, never a truthy string under a boolean type');
  const chart = { anchorMode: 'chart', zNorm: 0, billboard: false, anchor: { kind: 'chart', bar: 3, price: 9 } };
  assert.strictEqual(sanitizeSpatialPose(chart).keepAliveIfCulled, false, 'chart arm too');
});

describe('layout-store — P6 S6 T1: set-pane-meta contentRef (optional member, R-B write-back)', () => {
  test('matrix: patch/omit/refuse/inverse — the optional contentRef is total-restoring', () => {
    const s0 = boot();
    const r0 = ws(s0).panes['pane:b'];
    // (a) PATCH: contentRef lands; linkGroup/alwaysSolid re-carried untouched
    const patch = { kind: 'set-pane-meta', paneId: 'pane:b', linkGroup: r0.linkGroup, alwaysSolid: r0.alwaysSolid, contentRef: 'eth:4h', scope: paneScope('pane:b') };
    const s1 = applyCommand(s0, patch);
    assert.deepStrictEqual(ws(s1).panes['pane:b'], { ...r0, contentRef: 'eth:4h' }, 'only contentRef moved');
    // (b) OMIT: absent contentRef = unchanged (every pre-S6 caller byte-identical)
    const s2 = applyCommand(s1, { kind: 'set-pane-meta', paneId: 'pane:b', linkGroup: 'g9', alwaysSolid: true, scope: paneScope('pane:b') });
    assert.strictEqual(ws(s2).panes['pane:b'].contentRef, 'eth:4h', 'omitted ⇒ kept');
    assert.strictEqual(ws(s2).panes['pane:b'].linkGroup, 'g9');
    // (c) REFUSE: unknown pane
    assert.throws(() => applyCommand(s2, { kind: 'set-pane-meta', paneId: 'pane:ghost', linkGroup: null, alwaysSolid: false, contentRef: 'x:y', scope: paneScope('pane:ghost') }), /unknown/);
    // (d) INVERSE of the patch restores the EXACT prior record (roundtrip identity)
    const inv = invertCommand(s0, patch);
    const s1b = applyCommand(s1, inv);
    assert.deepStrictEqual(ws(s1b).panes['pane:b'], r0, 'apply→inverse = the original record');
    // (e) INVERSE of an OMITTING command still carries contentRef (restores it if a later
    //     forward had changed it — the always-carry law; here it is a no-op identity)
    const omit = { kind: 'set-pane-meta', paneId: 'pane:b', linkGroup: 'g9', alwaysSolid: true, scope: paneScope('pane:b') };
    const invOmit = invertCommand(s1, omit);
    assert.strictEqual(invOmit.contentRef, 'eth:4h', 'the inverse ALWAYS carries the prior contentRef');
    const s3 = applyCommand(applyCommand(s1, omit), invOmit);
    assert.deepStrictEqual(ws(s3).panes['pane:b'], ws(s1).panes['pane:b'], 'omit→inverse roundtrip = identity');
  });
});
