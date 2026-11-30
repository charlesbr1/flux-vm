// src/layout/template-switch.test.mjs — W5 (spec §12bis, §22 row « templates / stash »).
// MATRIX AT WRITE TIME (§1.3): ladder rungs {cellId-live, cellId-stash-memory, IoU greedy
// (+ties, +zero-IoU), MRU head order (store convention), default mint} each discriminant · group-travels-whole ·
// losers → stash (lastRect normalized+clamped, prefix-keyed template memory, thumb preserved)
// · ONE undo entry (dispatch→undo deepEqual) · focus safety · pane-count multiset invariant ·
// 8→2→8 return-cycle golden · reduced-viewport clamp · seeded fuzz over random switch chains.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  iouOf, normalizedRect, templateIdOfCell, planTemplateSwitch, switchTemplateCommand,
  IOU_TIE_EPS, iouBucket,
} from './template-switch.ts';
import { TEMPLATE_SPECS, leaves } from './split-tree.ts';
import { solveLayout } from './layout-solver.ts';
import {
  applyCommand, tryApplyCommand, invertCommand, lintLayout, migrateFromLegacy,
  STRUCTURAL, DEFAULT_CHART_CELL_ID,
} from './layout-store.ts';

// ── Harness ───────────────────────────────────────────────────────────────────────────────────

const CONTAINER = { w: 800, h: 600 };
const REC = (title = 'X') => ({ type: 'panel', title, asset: null, tf: null, linkGroup: null, minW: 40, minH: 40 });
const wsOf = (s) => s.workspaces.find((w) => w.name === s.activeWorkspace).layout;

let mintCounter = 0;
const minter = () => (cellId) => ({ paneId: `pane:mint${mintCounter++}`, record: REC(`mint for ${cellId}`) });

const rectsOf = (ws) => solveLayout({ tree: ws.splitTree, containerCss: CONTAINER, dpr: 1, gutterCss: 8 })
  .cells.map((c) => ({ cellId: c.id, rect: c.rectCss }));

const INPUT = (ws, tid) => ({ ws, spec: TEMPLATE_SPECS[tid], currentRects: rectsOf(ws), containerCss: CONTAINER, mintPane: minter() });

const switchTo = (state, tid) => {
  const cmd = switchTemplateCommand(INPUT(wsOf(state), tid));
  const r = tryApplyCommand(state, cmd);
  assert.strictEqual(r.applied, true, `switch to ${tid} applies`);
  assert.deepStrictEqual(lintLayout(r.state), [], `lint-clean after ${tid}`);
  return r.state;
};

const allPaneIds = (ws) => new Set(Object.keys(ws.panes));
const livePaneIds = (ws) => leaves(ws.splitTree).flatMap((l) => l.group.members);

const boot = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);

// ── Geometry primitives ───────────────────────────────────────────────────────────────────────

describe('template-switch — geometry primitives', () => {
  test('iouOf: disjoint 0, identical 1, exact partial, degenerate 0', () => {
    const a = { x: 0, y: 0, w: 0.5, h: 0.5 };
    assert.strictEqual(iouOf(a, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }), 0, 'corner-touching = 0');
    assert.strictEqual(iouOf(a, a), 1);
    // overlap 0.25×0.5 = 0.125; union 0.25+0.25−0.125 = 0.375 → 1/3
    assert.ok(Math.abs(iouOf(a, { x: 0.25, y: 0, w: 0.5, h: 0.5 }) - 1 / 3) < 1e-12);
    assert.strictEqual(iouOf({ x: 0, y: 0, w: 0, h: 0 }, a), 0, 'degenerate = 0, never NaN');
  });

  test('normalizedRect clamps to the unit square (reduced-viewport constraint pass §22)', () => {
    assert.deepStrictEqual(normalizedRect({ x: 400, y: 300, w: 400, h: 300 }, CONTAINER), { x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
    const over = normalizedRect({ x: 600, y: 450, w: 800, h: 600 }, CONTAINER);   // spills out
    assert.deepStrictEqual(over, { x: 0.75, y: 0.75, w: 0.25, h: 0.25 }, 'clamped at the container edge');
    assert.deepStrictEqual(normalizedRect({ x: -100, y: 0, w: 50, h: 600 }, CONTAINER), { x: 0, y: 0, w: 0, h: 1 }, 'fully-left rect collapses to 0-width');
  });

  test('WAVE-REVIEW LOCK: the quantizer boundary — 1% buckets, exact edges, pinned width', () => {
    assert.strictEqual(IOU_TIE_EPS, 0.01, 'bucket width is a pinned contract (cross-window determinism)');
    assert.strictEqual(iouBucket(0.500), iouBucket(0.5049999), 'sub-half-bucket deltas are a TIE');
    assert.notStrictEqual(iouBucket(0.500), iouBucket(0.5051), 'past the bucket edge: a REAL difference');
    assert.strictEqual(iouBucket(0), 0);
    assert.strictEqual(iouBucket(1), 100, 'full IoU = bucket 100');
    assert.notStrictEqual(iouBucket(2 / 3), iouBucket(1 / 6), 'the rung-2 real gap spans buckets');
  });

  test('templateIdOfCell: declared prefix vs freeform uid', () => {
    assert.strictEqual(templateIdOfCell('t8:c3'), 't8');
    assert.strictEqual(templateIdOfCell('uid-chart-0'), null, 'no colon = freeform');
    assert.strictEqual(templateIdOfCell(':weird'), null, 'empty prefix rejected');
  });
});

// ── The ladder ────────────────────────────────────────────────────────────────────────────────

describe('template-switch — the reconciliation ladder (§12bis order)', () => {
  test('rung 4 (default mint): a fresh 1-cell ws → t2 mints exactly one pane, seeds ride the command', () => {
    const s0 = boot();
    const cmd = switchTemplateCommand(INPUT(wsOf(s0), 't2'));
    const s1 = applyCommand(s0, cmd);
    const ws = wsOf(s1);
    assert.strictEqual(ws.activeTemplateId, 't2', 'POST-SEAL LOCK: the schema field tells the truth');
    assert.deepStrictEqual(leaves(ws.splitTree).map((l) => l.id), ['t2:c0', 't2:c1']);
    const minted = livePaneIds(ws).filter((id) => id.startsWith('pane:mint'));
    assert.strictEqual(minted.length, 1, 'ONE default mint (the chart group took a cell by IoU)');
    assert.strictEqual(ws.panes[minted[0]].type, 'panel', 'the minted record rides the command');
    assert.deepStrictEqual(lintLayout(s1), []);
  });

  test('WAVE-REVIEW LOCK: geometric ties resolve by declaration order — 1→N-up keeps the incumbent LEFTMOST', () => {
    // normalizedRect has a 1-ULP asymmetry, so a single full-width cell has FP-unequal but
    // geometrically-equal IoU with every N-up target: without the epsilon the incumbent
    // jumped to the RIGHTMOST cell (measured on t2/t3/t4/t6).
    for (const tid of ['t2', 't3', 't4', 't6']) {
      const s0 = boot();
      const incumbent = livePaneIds(wsOf(s0))[0];
      const s1 = applyCommand(s0, switchTemplateCommand(INPUT(wsOf(s0), tid)));
      const first = leaves(wsOf(s1).splitTree)[0];
      assert.ok(first.group.members.includes(incumbent),
        `${tid}: the incumbent stays in the FIRST declared cell (${first.id})`);
    }
  });

  test('WAVE-REVIEW LOCK: tie matrix — t8 included; REAL differences still win; bucket boundary', () => {
    // (a) 1→t8: same perceptual-tie path at 8 cells — incumbent stays in the first declared cell.
    const s8 = applyCommand(boot(), switchTemplateCommand(INPUT(wsOf(boot()), 't8')));
    void s8; // constructed via a fresh boot below to keep mint counters isolated
    const s0 = boot();
    const incumbent = livePaneIds(wsOf(s0))[0];
    const s1 = applyCommand(s0, switchTemplateCommand(INPUT(wsOf(s0), 't8')));
    assert.ok(leaves(wsOf(s1).splitTree)[0].group.members.includes(incumbent), 't8: leftmost kept');
    // (b) REAL geometric differences (>> 1 bucket) still beat declaration order: a group
    // sitting clearly over the THIRD cell of t3 must land there, never dragged to c0.
    const st = switchTo(boot(), 't2');
    const [leftLeaf, rightLeaf] = leaves(wsOf(st).splitTree);
    const forged = [
      { cellId: leftLeaf.id, rect: { x: 0, y: 0, w: 300, h: 600 } },        // over c0
      { cellId: rightLeaf.id, rect: { x: 560, y: 0, w: 240, h: 600 } },     // squarely over c2
    ];
    const plan = planTemplateSwitch({ ws: wsOf(st), spec: TEMPLATE_SPECS.t3, currentRects: forged, containerCss: CONTAINER, mintPane: minter() });
    assert.deepStrictEqual(plan.assignments.get('t3:c2'), rightLeaf.group, 'real max-IoU wins (no over-tieing)');
    assert.deepStrictEqual(plan.assignments.get('t3:c0'), leftLeaf.group);
    // (c) symmetric multi-source ties (t2 → t4): each half has EQUAL IoU with its two
    // stacked quarters — declaration order gives left→first-declared-left-quarter and
    // right→first-declared-right-quarter, deterministically, neither displaced.
    const plan4 = planTemplateSwitch(INPUT(wsOf(st), 't4'));
    const cellsOf = (group) => [...plan4.assignments.entries()].filter(([, g]) => g === group).map(([c]) => c);
    const leftCell = cellsOf(leftLeaf.group)[0];
    const rightCell = cellsOf(rightLeaf.group)[0];
    const order = ['t4:c0', 't4:c1', 't4:c2', 't4:c3'];
    assert.ok(order.indexOf(leftCell) < order.indexOf(rightCell), `left group declared before right (${leftCell} < ${rightCell})`);
    assert.strictEqual(leftCell, 't4:c0', 'left half takes the FIRST declared quarter');
  });

  test('WAVE-REVIEW LOCK: plan is invariant under currentRects permutation (total order, no input-order leak)', () => {
    const st = switchTo(boot(), 't2');
    const rects = rectsOf(wsOf(st));
    const reversed = [...rects].reverse();
    let n = 0;
    const mint = () => ({ paneId: `pane:q${n++}`, record: REC('q') });
    const a = planTemplateSwitch({ ws: wsOf(st), spec: TEMPLATE_SPECS.t6, currentRects: rects, containerCss: CONTAINER, mintPane: mint });
    n = 0;
    const b = planTemplateSwitch({ ws: wsOf(st), spec: TEMPLATE_SPECS.t6, currentRects: reversed, containerCss: CONTAINER, mintPane: mint });
    assert.deepStrictEqual([...a.assignments], [...b.assignments], 'same plan under permuted input');
    assert.deepStrictEqual(a.stashed, b.stashed);
  });

  test('rung 2 (greedy IoU): the wide-left group lands in the left target cell, not by luck', () => {
    // Build t2 (two half-width cells), then switch to t3 (three thirds): left group best-matches
    // t3:c0 (IoU 2/3 vs 1/6 for c1), right group best-matches t3:c2.
    let s = switchTo(boot(), 't2');
    const beforeLeft = leaves(wsOf(s).splitTree)[0].group;
    const beforeRight = leaves(wsOf(s).splitTree)[1].group;
    s = switchTo(s, 't3');
    const ws = wsOf(s);
    const byCell = new Map(leaves(ws.splitTree).map((l) => [l.id, l.group]));
    assert.deepStrictEqual(byCell.get('t3:c0'), beforeLeft, 'left → leftmost third (max IoU)');
    assert.deepStrictEqual(byCell.get('t3:c2'), beforeRight, 'right → rightmost third');
    assert.ok(byCell.get('t3:c1').members[0].startsWith('pane:mint'), 'middle third = default mint');
  });

  test('rung 1b + 8→2→8 return cycle: stashed panes reclaim THEIR OLD CELLS (template memory)', () => {
    let s = switchTo(boot(), 't8');                 // 8 cells (7 minted + chart)
    const cellsBefore = new Map(leaves(wsOf(s).splitTree).map((l) => [l.id, l.group.members[0]]));
    s = switchTo(s, 't2');                           // 6 groups lose their cells → stash
    assert.strictEqual(wsOf(s).stash.length, 6, 'six losers stashed');
    const entry = wsOf(s).stash[0];
    assert.ok(entry.lastCellByTemplate?.t8?.startsWith('t8:c'), 'prefix-keyed template memory written');
    s = switchTo(s, 't8');                           // return cycle
    const ws = wsOf(s);
    assert.strictEqual(ws.stash.length, 0, 'every stashed pane came back');
    const cellsAfter = new Map(leaves(ws.splitTree).map((l) => [l.id, l.group.members[0]]));
    for (const [cell, pane] of cellsBefore) {
      assert.strictEqual(cellsAfter.get(cell), pane, `pane ${pane} reclaimed ${cell} (stability §22)`);
    }
  });

  test('rung 3 (MRU): with no template memory, free cells refill from the stash HEAD (newest first)', () => {
    // Craft a ws with 2 v1-style entries in STORE order: head = most recent (stash-pane
    // head-inserts, pinned by the sealed store tests) — new first, old last.
    const s0 = switchTo(boot(), 't1');
    const ws0 = wsOf(s0);
    const crafted = {
      ...ws0,
      panes: { ...ws0.panes, 'pane:old': REC('old'), 'pane:new': REC('new') },
      stash: [
        { id: 'pane:new', lastRect: null, thumbRef: 'thumb:n' },
        { id: 'pane:old', lastRect: null, thumbRef: null },
      ],
    };
    const cmd = switchTemplateCommand({ ws: crafted, spec: TEMPLATE_SPECS.t2, currentRects: rectsOf(crafted), containerCss: CONTAINER, mintPane: minter() });
    const s1 = applyCommand({ ...s0, workspaces: s0.workspaces.map((w) => (w.name === s0.activeWorkspace ? { ...w, layout: crafted } : w)) }, cmd);
    const ws = wsOf(s1);
    const byCell = new Map(leaves(ws.splitTree).map((l) => [l.id, l.group.members[0]]));
    assert.strictEqual(byCell.get('t2:c1'), 'pane:new', 'the NEWEST stash entry (HEAD) restored first');
    assert.deepStrictEqual(ws.stash.map((e) => e.id), ['pane:old'], 'the older one stays stashed');
    assert.strictEqual(livePaneIds(ws).filter((id) => id.startsWith('pane:mint')).length, 0, 'no default mint needed');
  });

  test('REVIEW LOCK (P2): zero-IoU groups are NEVER teleported — strict > 0 eligibility at plan level', () => {
    // A live group whose settled rect is geometrically DISJOINT from every free target must
    // go to the stash (and the free cell mints a default) — the >= 0 mutant would silently
    // teleport it into a cell it never overlapped (lint-clean, zero stash, spec-violating).
    const s = switchTo(boot(), 't2');
    const ws = wsOf(s);
    const [leafA, leafB] = leaves(ws.splitTree);
    const forgedRects = [
      { cellId: leafA.id, rect: { x: 0, y: 0, w: 800, h: 600 } },          // overlaps everything
      { cellId: leafB.id, rect: { x: -200, y: 0, w: 100, h: 600 } },       // clamps to w=0 → IoU 0
    ];
    const plan = planTemplateSwitch({ ws, spec: TEMPLATE_SPECS.t3, currentRects: forgedRects, containerCss: CONTAINER, mintPane: minter() });
    assert.deepStrictEqual(plan.stashed, leafB.group.members, 'the disjoint group is stashed');
    assert.strictEqual(plan.minted.length, 2, 'the two remaining cells mint defaults');
    for (const [, group] of plan.assignments) {
      assert.notDeepStrictEqual(group, leafB.group, 'the disjoint group is assigned NOWHERE');
    }
  });

  test('losers PREPEND to the stash head (newest first, store convention) — and restore first', () => {
    // An older manual stash entry exists; a switch then stashes fresh losers. They must land
    // AT THE HEAD (they are newer), and the next refill must pick a fresh loser, not the
    // old manual entry (an append mutant inverts both).
    let s = switchTo(boot(), 't4');
    const manualPane = leaves(wsOf(s).splitTree).find((l) => l.id === 't4:c3').group.members[0];
    s = applyCommand(s, { kind: 'stash-pane', paneId: manualPane, lastRect: null, index: null, scope: STRUCTURAL });
    assert.deepStrictEqual(wsOf(s).stash.map((e) => e.id), [manualPane], 'manual entry at head (store)');
    s = switchTo(s, 't1');                           // remaining groups lose their cells
    const ids = wsOf(s).stash.map((e) => e.id);
    assert.strictEqual(ids[ids.length - 1], manualPane, 'the OLD manual entry sank to the tail — losers prepended');
    const freshLoserAtHead = ids[0];
    s = switchTo(s, 't2');                           // one free cell → MRU refill
    const restored = leaves(wsOf(s).splitTree).flatMap((l) => l.group.members);
    assert.ok(restored.includes(freshLoserAtHead), 'the freshest loser (head) restored first');
    assert.ok(wsOf(s).stash.some((e) => e.id === manualPane), 'the old manual entry stays stashed');
  });

  test('rung 1b guard: stash memory pointing at a LIVE cell never evicts the living group', () => {
    // Same-template re-switch (t2→t2) with a forged v1-style stash entry whose memory names
    // the OCCUPIED cell t2:c0 — the living group keeps it, the stashed pane stays stashed
    // (a guard-less mutant overwrites the assignment AND duplicates the pane).
    const s0 = switchTo(boot(), 't2');
    const ws0 = wsOf(s0);
    const liveGroup = leaves(ws0.splitTree).find((l) => l.id === 't2:c0').group;
    const crafted = {
      ...ws0,
      panes: { ...ws0.panes, 'pane:ghost': REC('ghost') },
      stash: [{ id: 'pane:ghost', lastRect: null, thumbRef: null, lastCellByTemplate: { t2: 't2:c0' } }],
    };
    const cmd = switchTemplateCommand({ ws: crafted, spec: TEMPLATE_SPECS.t2, currentRects: rectsOf(crafted), containerCss: CONTAINER, mintPane: minter() });
    const s1 = applyCommand({ ...s0, workspaces: s0.workspaces.map((w) => (w.name === s0.activeWorkspace ? { ...w, layout: crafted } : w)) }, cmd);
    const ws = wsOf(s1);
    assert.deepStrictEqual(leaves(ws.splitTree).find((l) => l.id === 't2:c0').group, liveGroup,
      'the living group keeps its cell — memory only claims FREE cells');
    assert.deepStrictEqual(ws.stash.map((e) => e.id), ['pane:ghost'], 'the ghost stays stashed');
    assert.deepStrictEqual(lintLayout(s1), []);
  });

  test('groups travel WHOLE: a 3-tab group is assigned as a unit, never split', () => {
    let s = switchTo(boot(), 't2');
    const target = leaves(wsOf(s).splitTree)[1].id;
    s = applyCommand(s, { kind: 'dock-as-tab', paneId: 'pane:x1', toCellId: target, index: null, makeActive: false, paneRecord: REC(), scope: STRUCTURAL });
    s = applyCommand(s, { kind: 'dock-as-tab', paneId: 'pane:x2', toCellId: target, index: null, makeActive: true, paneRecord: REC(), scope: STRUCTURAL });
    const groupBefore = leaves(wsOf(s).splitTree)[1].group;
    assert.strictEqual(groupBefore.members.length, 3);
    s = switchTo(s, 't3');
    const groups = leaves(wsOf(s).splitTree).map((l) => l.group);
    const moved = groups.find((g) => g.members.length === 3);
    assert.deepStrictEqual(moved, groupBefore, 'the whole group (members + active) moved together');
  });
});

// ── Losers, stash payloads, focus, undo ───────────────────────────────────────────────────────

describe('template-switch — losers, payloads, undo (§22)', () => {
  test('losers stash with clamped-normalized lastRect + template memory; thumb preserved on re-stash', () => {
    let s = switchTo(boot(), 't2');
    const rightCell = leaves(wsOf(s).splitTree)[1].id;
    const rightPane = leaves(wsOf(s).splitTree)[1].group.members[0];
    s = switchTo(s, 't1');                           // right group loses (single cell target)
    const ws = wsOf(s);
    assert.deepStrictEqual(ws.stash.map((e) => e.id), [rightPane]);
    const e = ws.stash[0];
    assert.ok(e.lastRect.x > 0.4 && e.lastRect.x <= 0.55, `normalized x ${e.lastRect.x}`);
    assert.ok(e.lastRect.w > 0.4 && e.lastRect.w <= 0.5, 'right half width');
    assert.strictEqual(e.lastCellByTemplate?.t2, rightCell, 'memory keyed by SOURCE template prefix');
  });

  test('REVIEW LOCK (P3): a losing MULTI-TAB group stashes EVERY member — no silent pane loss', () => {
    // dock 2 extra tabs into the right cell, then shrink to t1: the whole 3-tab group loses
    // its cell and each member gets its own stash entry (an active-only mutant silently
    // drops the background tabs — neither live, nor stashed, nor closed).
    let s = switchTo(boot(), 't2');
    const cellB = leaves(wsOf(s).splitTree)[1].id;
    s = applyCommand(s, { kind: 'dock-as-tab', paneId: 'pane:x1', toCellId: cellB, index: null, makeActive: false, paneRecord: REC(), scope: STRUCTURAL });
    s = applyCommand(s, { kind: 'dock-as-tab', paneId: 'pane:x2', toCellId: cellB, index: null, makeActive: true, paneRecord: REC(), scope: STRUCTURAL });
    const beforeAll = new Set([...livePaneIds(wsOf(s))]);
    assert.strictEqual(beforeAll.size, 4, 'fixture: 4 live panes (1 + 3-tab group)');
    s = switchTo(s, 't1');
    const ws = wsOf(s);
    assert.strictEqual(ws.stash.length, 3, 'EVERY member of the losing group stashed');
    const after = new Set([...livePaneIds(ws), ...ws.stash.map((e) => e.id)]);
    for (const id of beforeAll) assert.ok(after.has(id), `${id} conserved (multiset invariant)`);
  });

  test('a stashed pane holds NEITHER focus NOR maximize (the store clearRefs pair)', () => {
    let s = switchTo(boot(), 't2');
    const rightPane = leaves(wsOf(s).splitTree)[1].group.members[0];
    s = applyCommand(s, { kind: 'set-focused', paneId: rightPane, scope: STRUCTURAL });
    s = applyCommand(s, { kind: 'set-maximized', paneId: rightPane, scope: STRUCTURAL });
    s = switchTo(s, 't1');
    assert.strictEqual(wsOf(s).focused, null, 'stashed pane cannot keep focus');
    assert.strictEqual(wsOf(s).maximized, null,
      'REVIEW LOCK (P4): no ghost maximize on a suspended pane');
    assert.deepStrictEqual(lintLayout(s), []);
    // control: an untouched maximize on a SURVIVING pane rides through the switch
    let s2 = switchTo(boot(), 't2');
    const survivor = leaves(wsOf(s2).splitTree)[0].group.members[0];
    s2 = applyCommand(s2, { kind: 'set-maximized', paneId: survivor, scope: STRUCTURAL });
    s2 = switchTo(s2, 't3');
    assert.strictEqual(wsOf(s2).maximized, survivor, 'surviving pane keeps its maximize');
  });

  test('ONE undo entry: dispatch → invert → deepEqual initial (the §22 switch-undo exactness)', () => {
    const s0 = switchTo(boot(), 't4');
    const cmd = switchTemplateCommand(INPUT(wsOf(s0), 't2'));
    const inverse = invertCommand(s0, cmd);
    const s1 = applyCommand(s0, cmd);
    const back = applyCommand(s1, inverse);
    assert.deepStrictEqual(back, s0, 'one inverse restores byte-exact');
  });

  test('pane multiset invariant: live + stash preserves every pane through any switch', () => {
    let s = switchTo(boot(), 't8');
    const before = allPaneIds(wsOf(s));
    s = switchTo(s, 't2');
    const ws = wsOf(s);
    const after = new Set([...livePaneIds(ws), ...ws.stash.map((e) => e.id)]);
    for (const id of before) assert.ok(after.has(id), `pane ${id} never lost`);
    assert.strictEqual(allPaneIds(ws).size >= before.size, true, 'records all kept');
  });
});

// ── Plan purity + fuzz ────────────────────────────────────────────────────────────────────────

describe('template-switch — purity and fuzz', () => {
  test('planTemplateSwitch is pure: same input twice → identical plan (metamorphic)', () => {
    const s = switchTo(boot(), 't4');
    let n = 0;
    const mint = (cellId) => ({ paneId: `pane:p${n++}`, record: REC(cellId) });
    const args = { ws: wsOf(s), spec: TEMPLATE_SPECS.t6, currentRects: rectsOf(wsOf(s)), containerCss: CONTAINER, mintPane: mint };
    const a = planTemplateSwitch(args);
    n = 0;
    const b = planTemplateSwitch(args);
    assert.deepStrictEqual(
      { as: [...a.assignments], r: a.restoredFromStash, st: a.stashed, m: a.minted },
      { as: [...b.assignments], r: b.restoredFromStash, st: b.stashed, m: b.minted },
    );
  });

  test('seeded fuzz: 60 random switch chains — lint-clean, multiset-safe, undo chain exact', () => {
    let seed = 5;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 2 ** 32);
    const tids = ['t1', 't2', 't3', 't4', 't6', 't8'];
    for (let iter = 0; iter < 6; iter++) {
      let s = boot();
      const history = [];
      for (let k = 0; k < 10; k++) {
        const tid = tids[Math.floor(rnd() * tids.length)];
        const cmd = switchTemplateCommand(INPUT(wsOf(s), tid));
        history.push({ before: s, inverse: invertCommand(s, cmd) });
        s = applyCommand(s, cmd);
        assert.deepStrictEqual(lintLayout(s), [], `iter ${iter} step ${k} (${tid}) lint`);
        const ws = wsOf(s);
        const visible = new Set([...livePaneIds(ws), ...ws.stash.map((e) => e.id)]);
        for (const id of visible) assert.ok(ws.panes[id], `record exists for ${id}`);
      }
      for (let k = history.length - 1; k >= 0; k--) {
        s = applyCommand(s, history[k].inverse);
        assert.deepStrictEqual(s, history[k].before, `iter ${iter}: undo ${k} exact`);
      }
    }
  });
});

// ── P6 S5 (owner ruling #3) — the VERTICAL stack templates t2v/t3v ────────────────────────────
describe('P6 S5 — t2v/t3v vertical stacks (registry-by-id, §12bis unchanged)', () => {
  test('t3v: three cells STACKED (same x, increasing y — a column root), lint-clean', () => {
    const s = switchTo(boot(), 't3v');
    const rects = rectsOf(wsOf(s));
    assert.strictEqual(rects.length, 3, 'three cells');
    assert.deepStrictEqual(rects.map((r) => r.cellId), ['t3v:c0', 't3v:c1', 't3v:c2'], 'declared order');
    for (const r of rects) assert.strictEqual(r.rect.x, rects[0].rect.x, 'one column — every cell at the same x');
    assert.ok(rects[0].rect.y < rects[1].rect.y && rects[1].rect.y < rects[2].rect.y, 'stacked top→down');
    for (const r of rects) assert.ok(Math.abs(r.rect.w - CONTAINER.w) < 1e-9, 'full-width rows');
  });

  test('t2v: two stacked cells, lint-clean', () => {
    const s = switchTo(boot(), 't2v');
    const rects = rectsOf(wsOf(s));
    assert.strictEqual(rects.length, 2);
    assert.strictEqual(rects[0].rect.x, rects[1].rect.x);
    assert.ok(rects[0].rect.y < rects[1].rect.y, 'stacked');
  });

  test('8→2v→8 return cycle: template memory works for the NEW ids exactly like the shipped set', () => {
    let s = switchTo(boot(), 't8');
    const cellsBefore = new Map(leaves(wsOf(s).splitTree).map((l) => [l.id, l.group.members[0]]));
    s = switchTo(s, 't2v');                          // 6 losers stash with t8 memory
    assert.strictEqual(wsOf(s).stash.length, 6, 'six stashed through the vertical template');
    assert.ok(wsOf(s).stash[0].lastCellByTemplate?.t8?.startsWith('t8:c'), 'prefix-keyed memory written');
    s = switchTo(s, 't8');                           // return
    const ws = wsOf(s);
    assert.strictEqual(ws.stash.length, 0, 'every pane came back');
    const cellsAfter = new Map(leaves(ws.splitTree).map((l) => [l.id, l.group.members[0]]));
    for (const [cell, pane] of cellsBefore) assert.strictEqual(cellsAfter.get(cell), pane, `${pane} reclaimed ${cell}`);
  });
});

// ── §13bis multi-fenêtre : le champ satellites traverse le seul minteur applicatif ────────────

describe('template-switch — S4-2 satellites (seal p11)', () => {
  test('seal p11 MED: a template switch PRESERVES detached windows byte-for-byte', () => {
    // switchTemplateCommand is the repo's ONLY applicative minter of a hand-rebuilt
    // WorkspaceState: it carries `satellites` through the `...ws` spread alone, and nothing
    // pinned it. Dropping the field (the refactor this file's own docstring invites —
    // « built purely from the plan ») is accepted by the wire door (absent ≡ {}) and applied
    // by the reducer, producing « pane has a record but no placement ». At the hub,
    // replace-layout IS lint-gated, so every template switch is REJECTED — silently, and for
    // as long as a window stays detached; in local/legacy mode there is no gate at all and the
    // detached window's content becomes an unrecoverable orphan (live record, no placement).
    const s0 = switchTo(boot(), 't2');
    const CTX = 'ctx-w1';
    const detached = applyCommand(s0, {
      kind: 'detach-pane', paneId: leaves(wsOf(s0).splitTree)[1].group.members[0], toWindow: CTX,
      rect: { x: 20, y: 20, w: 300, h: 200 }, z: 1, index: null,
      from: { kind: 'cell', cellId: leaves(wsOf(s0).splitTree)[1].id, index: 0, wasActive: true },
      scope: STRUCTURAL,
    });
    const satBefore = wsOf(detached).satellites[CTX];
    assert.ok(satBefore !== undefined, 'fixture: a window is detached before the switch');

    const cmd = switchTemplateCommand(INPUT(wsOf(detached), 't8'));
    const after = applyCommand(detached, cmd);
    assert.deepStrictEqual(lintLayout(after), [], 'no orphaned record: the detached pane keeps its placement');
    assert.deepStrictEqual(wsOf(after).satellites, wsOf(detached).satellites, 'the detached window rides byte-identical');
    // and the ONE undo entry still restores everything in a single step
    assert.deepStrictEqual(applyCommand(after, invertCommand(detached, cmd)), detached, 'one-step undo exact');
  });
});
