// src/layout/resize-scheduler.test.mjs — W4 (spec §9 « le LM possède le tick »). MATRIX AT
// WRITE TIME (§1.3): sources {input, container, sashPreview} × {coalescing→1 solve,
// last-value-wins, composition order} · lifecycle {rest=0 frames, arm, re-arm, dispose ×2,
// dispose-while-armed} · flush {armed→sync, idle→no-op} · re-entrancy {setter inside a notify
// arms the NEXT frame} · oracle fuzz {every notify == solve(composed state)} · solve-throw
// {propagates, stays re-armable} · no-input guard {container/preview alone never solve}.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createResizeScheduler } from './resize-scheduler.ts';
import { solveLayout } from './layout-solver.ts';
import { applyCommand, migrateFromLegacy, STRUCTURAL, DEFAULT_CHART_CELL_ID } from './layout-store.ts';
import { sashDragPx } from './layout-solver.ts';

// ── Harness ───────────────────────────────────────────────────────────────────────────────────

function fakeFrames() {
  const q = [];
  let cancels = 0;
  return {
    queue(cb) { q.push(cb); return () => { const i = q.indexOf(cb); if (i !== -1) { q.splice(i, 1); cancels += 1; } }; },
    fire() { const batch = q.splice(0); for (const cb of batch) cb(0); },
    depth: () => q.length,
    cancelled: () => cancels,
  };
}

const REC = () => ({ type: 'panel', title: 'X', asset: null, tf: null, linkGroup: null, minW: 40, minH: 40 });
const wsOf = (s) => s.workspaces.find((w) => w.name === s.activeWorkspace).layout;
const boot2 = () => {
  let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  s = applyCommand(s, { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:b', paneId: 'pane:b', paneRecord: REC(), scope: STRUCTURAL });
  return s;
};
const INPUT = (over = {}) => ({
  tree: wsOf(boot2()).splitTree, containerCss: { w: 800, h: 600 }, dpr: 1, gutterCss: 8, ...over,
});

function harness() {
  const frames = fakeFrames();
  let solveCount = 0;
  const solve = (input) => { solveCount += 1; return solveLayout(input); };
  const sched = createResizeScheduler({ frames, solve });
  const seen = [];
  sched.subscribe((solved, composed) => seen.push({ solved, composed }));
  return { frames, sched, seen, solves: () => solveCount };
}

// ── Coalescing + last-value-wins + composition order ──────────────────────────────────────────

describe('resize-scheduler — coalescing and composition (§9 one tick)', () => {
  test('N setter calls across ALL 3 lanes in one frame window → exactly ONE solve', () => {
    const { frames, sched, seen, solves } = harness();
    const input = INPUT();
    sched.setInput(input);
    sched.setContainer({ w: 500, h: 400 });
    sched.setContainer({ w: 640, h: 480 });          // last value wins
    sched.setSashPreview(null);
    sched.setInput(input);
    assert.strictEqual(frames.depth(), 1, 'one armed frame despite 5 dirties');
    assert.strictEqual(sched.pending(), true);
    frames.fire();
    assert.strictEqual(solves(), 1, 'ONE solve');
    assert.strictEqual(seen.length, 1, 'ONE notification');
    assert.deepStrictEqual(seen[0].composed.containerCss, { w: 640, h: 480 }, 'last container won');
  });

  test('composition order: container overrides input.containerCss; preview overrides input.tree', () => {
    const { frames, sched, seen } = harness();
    const input = INPUT();
    const previewTree = sashDragPx(input, [], 0, 60);
    sched.setInput(input);
    sched.setContainer({ w: 1000, h: 700 });
    sched.setSashPreview(previewTree);
    frames.fire();
    const { composed } = seen[0];
    assert.deepStrictEqual(composed.containerCss, { w: 1000, h: 700 }, 'observer lane wins the container');
    assert.strictEqual(composed.tree, previewTree, 'drag lane wins the tree');
    assert.strictEqual(composed.dpr, input.dpr, 'the rest rides the model input');
    // clearing the preview drops back to the committed tree
    sched.setSashPreview(null);
    frames.fire();
    assert.strictEqual(seen[1].composed.tree, input.tree, 'null preview = committed tree');
  });

  test('the notified layout IS solve(composed) — oracle equality', () => {
    const { frames, sched, seen } = harness();
    sched.setInput(INPUT());
    sched.setContainer({ w: 512, h: 384 });
    frames.fire();
    const { solved, composed } = seen[0];
    assert.deepStrictEqual(solved, solveLayout(composed), 'byte-equal to a direct solve');
  });

  test('container/preview alone (no input yet) NEVER solve — the model lane gates the tick', () => {
    const { frames, sched, seen, solves } = harness();
    sched.setContainer({ w: 300, h: 200 });
    sched.setSashPreview(null);
    frames.fire();
    assert.strictEqual(solves(), 0, 'nothing to solve without a SolveInput');
    assert.strictEqual(seen.length, 0);
    sched.setInput(INPUT());
    frames.fire();
    assert.strictEqual(solves(), 1, 'the container survived and composes once input arrives');
    assert.deepStrictEqual(seen[0].composed.containerCss, { w: 300, h: 200 });
  });
});

// ── Lifecycle (I-LM3) ─────────────────────────────────────────────────────────────────────────

describe('resize-scheduler — lifecycle (I-LM3 inert at rest)', () => {
  test('at rest: zero armed frames; arm on first dirty; disarmed after the tick; re-armable', () => {
    const { frames, sched } = harness();
    assert.strictEqual(frames.depth(), 0, 'REST: no queue call at construction');
    assert.strictEqual(sched.pending(), false);
    sched.setInput(INPUT());
    assert.strictEqual(frames.depth(), 1);
    frames.fire();
    assert.strictEqual(sched.pending(), false, 'disarmed after the tick');
    assert.strictEqual(frames.depth(), 0, 'REST again: no lingering frame');
    sched.setContainer({ w: 100, h: 100 });
    assert.strictEqual(frames.depth(), 1, 're-armable');
  });

  test('dispose while armed cancels the frame; every later entry point is a dead no-op', () => {
    const { frames, sched, seen, solves } = harness();
    sched.setInput(INPUT());
    assert.strictEqual(sched.pending(), true);
    sched.dispose();
    assert.strictEqual(frames.cancelled(), 1, 'the armed frame was CANCELLED via its handle');
    assert.strictEqual(sched.pending(), false);
    frames.fire();                                   // even if the host fires, tick is gone
    assert.strictEqual(solves(), 0);
    sched.setInput(INPUT());
    sched.setContainer({ w: 1, h: 1 });
    sched.setSashPreview(null);
    sched.flush();
    sched.dispose();                                 // idempotent
    assert.strictEqual(solves(), 0, 'disposed scheduler never solves again');
    assert.strictEqual(seen.length, 0);
  });

  test('flush: armed → synchronous solve (and disarm); idle → strict no-op', () => {
    const { frames, sched, seen, solves } = harness();
    sched.flush();
    assert.strictEqual(solves(), 0, 'idle flush is a no-op');
    sched.setInput(INPUT());
    sched.flush();
    assert.strictEqual(solves(), 1, 'armed flush solves synchronously');
    assert.strictEqual(sched.pending(), false);
    frames.fire();                                   // the stale queued frame must not double-solve
    assert.strictEqual(solves(), 1, 'the drained tick does not fire twice');
    assert.strictEqual(seen.length, 1);
  });
});

// ── Re-entrancy + errors ──────────────────────────────────────────────────────────────────────

describe('resize-scheduler — re-entrancy and failure', () => {
  test('a subscriber that re-dirties arms the NEXT frame — never two solves in one tick', () => {
    const frames = fakeFrames();
    let solveCount = 0;
    const sched = createResizeScheduler({ frames, solve: (i) => { solveCount += 1; return solveLayout(i); } });
    let reentered = false;
    sched.subscribe(() => {
      if (!reentered) { reentered = true; sched.setContainer({ w: 999, h: 111 }); }
    });
    sched.setInput(INPUT());
    frames.fire();
    assert.strictEqual(solveCount, 1, 'one solve this tick');
    assert.strictEqual(sched.pending(), true, 'the re-dirty armed the NEXT frame');
    frames.fire();
    assert.strictEqual(solveCount, 2, 'and it solves on the next tick with the new container');
  });

  test('a throwing subscriber propagates (pure-view doctrine) but the scheduler stays re-armable', () => {
    const frames = fakeFrames();
    const sched = createResizeScheduler({ frames, solve: solveLayout });
    sched.subscribe(() => { throw new Error('bad view'); });
    sched.setInput(INPUT());
    assert.throws(() => sched.flush(), /bad view/);
    assert.strictEqual(sched.pending(), false, 'disarmed before notify — not wedged');
    sched.setContainer({ w: 50, h: 50 });
    assert.strictEqual(sched.pending(), true, 're-armable after the throw');
  });

  test('unsubscribe mid-notify is safe (snapshot iteration)', () => {
    const frames = fakeFrames();
    const sched = createResizeScheduler({ frames, solve: solveLayout });
    const calls = [];
    const off1 = sched.subscribe(() => { calls.push('a'); off2(); });
    const off2 = sched.subscribe(() => calls.push('b'));
    sched.setInput(INPUT());
    frames.fire();
    assert.deepStrictEqual(calls, ['a', 'b'], 'the snapshot still delivers this tick');
    sched.setContainer({ w: 9, h: 9 });
    frames.fire();
    assert.deepStrictEqual(calls, ['a', 'b', 'a'], 'b is gone next tick');
    void off1;
  });
});

describe('resize-scheduler — no-cancel host (the T3 contract allows a no-op cancel)', () => {
  test('flush then host-fire of the UNCANCELLED stale frame: the armed guard keeps it inert', () => {
    // T3 FrameScheduler contract: « returns a cancel (unused by the runtime — abort gates at
    // fire) » — a raw rAF wrapper may ignore cancels entirely. The tick's armed guard is the
    // REAL defense; the flush/dispose cancels are hygiene for hosts that do honor them.
    const q = [];
    const frames = { queue(cb) { q.push(cb); return () => {}; } };   // cancel is a NO-OP
    let solves = 0;
    const sched = createResizeScheduler({ frames, solve: (i) => { solves += 1; return solveLayout(i); } });
    sched.setInput(INPUT());
    sched.flush();
    assert.strictEqual(solves, 1);
    sched.setContainer({ w: 320, h: 240 });          // re-arm queues a SECOND callback
    for (const cb of q.splice(0)) cb(0);             // host fires BOTH (stale first)
    assert.strictEqual(solves, 2, 'stale frame inert + fresh frame solves once — never 3');
    sched.dispose();
    sched.setInput(INPUT());
    for (const cb of q.splice(0)) cb(0);
    assert.strictEqual(solves, 2, 'post-dispose stale frames are inert too');
  });
});

// ── Oracle fuzz ───────────────────────────────────────────────────────────────────────────────

describe('resize-scheduler — seeded interleaving fuzz', () => {
  test('200 random interleavings: every notification equals solve(composed), ≤1 solve per fire', () => {
    let s = 11;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0), s / 2 ** 32);
    const frames = fakeFrames();
    let solveCount = 0;
    const sched = createResizeScheduler({ frames, solve: (i) => { solveCount += 1; return solveLayout(i); } });
    const notifications = [];
    sched.subscribe((solved, composed) => notifications.push({ solved, composed }));
    const base = INPUT();
    const preview = sashDragPx(base, [], 0, 40);
    for (let step = 0; step < 200; step++) {
      const r = rnd();
      const before = solveCount;
      if (r < 0.25) sched.setInput(INPUT({ gutterCss: 4 + Math.floor(rnd() * 8) }));
      else if (r < 0.5) sched.setContainer({ w: 200 + Math.floor(rnd() * 800), h: 150 + Math.floor(rnd() * 600) });
      else if (r < 0.65) sched.setSashPreview(rnd() < 0.5 ? preview : null);
      else if (r < 0.85) { frames.fire(); assert.ok(solveCount - before <= 1, `≤1 solve per fire (step ${step})`); }
      else sched.flush();
    }
    for (const n of notifications) {
      assert.deepStrictEqual(n.solved, solveLayout(n.composed), 'oracle: notified == direct solve');
    }
    assert.ok(notifications.length > 20, `fuzz actually exercised ticks (${notifications.length})`);
  });
});
