// src/layout/gesture.test.mjs — W1 gesture FSM (spec §12, §2bis, §22 « double-fire », landing
// determinism). Families: slop matrix per pointerType · tap/drag-start intents · drop with LSQ
// v₀ oracle + closed-form landing (clamped / neutral / windowed) · long-press arm/abort ·
// cancel semantics from every state · double-fire defense · metamorphic replay + timer jitter ·
// seeded fuzz over event sequences (structural invariants, never a model re-implementation).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  GESTURE_SLOP_PX, LONG_PRESS_MS, THROW_PRESET, NO_MODIFIERS,
  createGestureController, gestureMachineDef,
} from './gesture.ts';
import { lintMachine } from './statechart.ts';

// ── Harness ───────────────────────────────────────────────────────────────────────────────────

function fakeTimers() {
  let now = 0;
  let nextId = 1;
  const pending = new Map();                     // id → {cb, at}
  let armed = 0, cleared = 0, fired = 0;
  return {
    setTimeout(cb, ms) { const id = nextId++; pending.set(id, { cb, at: now + ms }); armed += 1; return id; },
    clearTimeout(id) { if (pending.delete(id)) cleared += 1; },
    advance(ms) {
      now += ms;
      for (const [id, entry] of [...pending].sort((a, b) => a[1].at - b[1].at)) {
        if (entry.at <= now) { pending.delete(id); fired += 1; entry.cb(); }
      }
    },
    stats: () => ({ armed, cleared, fired, live: pending.size }),
  };
}

const S = (x, y, tMs, over = {}) => ({
  x, y, tMs, pointerId: over.pointerId ?? 1,
  pointerType: over.pointerType ?? 'mouse',
  modifiers: over.modifiers ?? NO_MODIFIERS,
});

function harness(opts = {}) {
  const timers = fakeTimers();
  const intents = [];
  const c = createGestureController({ onIntent: (i) => intents.push(i), timers, ...opts });
  return { c, intents, timers };
}

const HEADER = { kind: 'pane-header', paneId: 'pane:a' };
const TAB = { kind: 'tab', paneId: 'pane:a', cellId: 'cell:x' };
const SASH = { kind: 'sash', gutterKey: 'g:0/1' };
const HANDLE = { kind: 'handle', paneId: 'pane:a', handle: 'se' };
const SURFACE = { kind: 'surface' };

// ── Machine table sanity ──────────────────────────────────────────────────────────────────────

describe('gesture — machine table', () => {
  test('the def passes the T2 lint (no dead events, reachable states, honest dynamic targets)', () => {
    assert.deepStrictEqual(lintMachine(gestureMachineDef()), []);
  });
});

// ── Slop matrix ───────────────────────────────────────────────────────────────────────────────

describe('gesture — tap vs drag slop (strictly MORE than slop drags)', () => {
  for (const pointerType of ['mouse', 'touch', 'pen']) {
    const slop = GESTURE_SLOP_PX[pointerType];
    for (const [label, dist, expectDrag] of [
      ['under', slop - 0.5, false],
      ['exactly at', slop, false],
      ['just over', slop + 0.01, true],
      ['diagonal under', Math.SQRT1_2 * (slop - 0.1), false],   // per-axis < slop, hypot < slop
    ]) {
      test(`${pointerType}: move ${label} the ${slop}px slop → ${expectDrag ? 'drag' : 'tap'}`, () => {
        const { c, intents } = harness();
        const d = typeof dist === 'number' ? dist : 0;
        c.down(HEADER, S(100, 100, 0, { pointerType }));
        const isDiag = String(label).startsWith('diagonal');
        const nx = isDiag ? 100 + d : 100 + d, ny = isDiag ? 100 + d : 100;
        c.move(S(nx, ny, 16, { pointerType }));
        assert.strictEqual(c.state(), expectDrag ? 'dragging' : 'pressed');
        c.up(S(nx, ny, 32, { pointerType }));
        assert.strictEqual(c.state(), 'idle');
        const kinds = intents.map((i) => i.kind);
        if (expectDrag) assert.deepStrictEqual(kinds, ['press', 'drag-start', 'drag-move', 'drop']);
        else assert.deepStrictEqual(kinds, ['press', 'tap']);
      });
    }
  }

  test('diagonal crossing: per-axis under slop but hypot over → drag (mouse 3,3 → 4.24 > 4)', () => {
    const { c, intents } = harness();
    c.down(HEADER, S(0, 0, 0));
    c.move(S(3, 3, 16));
    assert.strictEqual(c.state(), 'dragging');
    assert.deepStrictEqual(intents.map((i) => i.kind).slice(0, 2), ['press', 'drag-start']);
  });
});

// ── Press (the §5.4 speculative-capture seam) ─────────────────────────────────────────────────

describe('gesture — press intent (§5.4 speculative capture)', () => {
  // MATRIX: target × emitted? — exactly the move/resize targets press; sash/tab/surface never.
  for (const [target, expected] of [[HEADER, true], [HANDLE, true], [TAB, false], [SASH, false], [SURFACE, false]]) {
    test(`down on ${target.kind} → ${expected ? 'press emitted' : 'NO press'}`, () => {
      const { c, intents } = harness();
      c.down(target, S(100, 200, 5));
      assert.deepStrictEqual(intents.map((i) => i.kind), expected ? ['press'] : []);
      if (expected) {
        assert.strictEqual(intents[0].target, target, 'press carries the DOWN target (identity)');
        assert.deepStrictEqual([intents[0].x, intents[0].y, intents[0].tMs], [100, 200, 5],
          'press is stamped at the DOWN sample');
      }
    });
  }

  test('every press is terminally paired: tap, drag-start and cancel are the edges', () => {
    const tap = harness();
    tap.c.down(HEADER, S(0, 0, 0));
    tap.c.up(S(1, 1, 16));
    assert.deepStrictEqual(tap.intents.map((i) => i.kind), ['press', 'tap'], 'abort edge: tap');

    const drag = harness();
    drag.c.down(HANDLE, S(0, 0, 0));
    drag.c.move(S(30, 0, 16));
    assert.deepStrictEqual(drag.intents.map((i) => i.kind), ['press', 'drag-start', 'drag-move'],
      'confirm edge: drag-start (a resize handle presses too)');

    const cancel = harness();
    cancel.c.down(HEADER, S(0, 0, 0));
    cancel.c.cancel('blur');
    assert.deepStrictEqual(cancel.intents.map((i) => ('reason' in i ? [i.kind, i.reason] : i.kind)),
      ['press', ['cancel', 'blur']], 'abort edge: cancel WITH its reason, even before any drag');

    const dispose = harness();
    dispose.c.down(HEADER, S(0, 0, 0));
    dispose.c.dispose();
    assert.deepStrictEqual(dispose.intents.map((i) => i.kind), ['press', 'cancel'],
      'dispose while pressed pairs the open press (reason disposed)');
    assert.strictEqual(dispose.intents.at(-1).reason, 'disposed');
  });

  test('a corrupt down never presses (finite guard runs first)', () => {
    const { c, intents } = harness();
    c.down(HEADER, S(Number.NaN, 0, 0));
    assert.deepStrictEqual(intents, [], 'no session, no press');
    assert.strictEqual(c.state(), 'idle');
  });
});

// ── Intent payloads ───────────────────────────────────────────────────────────────────────────

describe('gesture — intent payloads', () => {
  test('tap carries the target, the RELEASE position and the RELEASE modifiers', () => {
    const { c, intents } = harness();
    const shifted = { shift: true, ctrl: false, alt: false, meta: false };
    c.down(TAB, S(10, 20, 0));
    c.move(S(12, 21, 5));                          // under slop
    c.up(S(12, 21, 9, { modifiers: shifted }));
    assert.deepStrictEqual(intents, [
      { kind: 'tap', target: TAB, x: 12, y: 21, tMs: 9, modifiers: shifted },
    ]);
  });

  test('drag-start: session kind per target — matrix over the 4 draggable targets', () => {
    const expected = [[HEADER, 'move'], [TAB, 'tab'], [SASH, 'sash'], [HANDLE, 'resize']];
    const ctrled = { shift: false, ctrl: true, alt: false, meta: false };
    for (const [target, session] of expected) {
      const { c, intents } = harness();
      c.down(target, S(0, 0, 0, { pointerType: 'pen', modifiers: ctrled }));
      c.move(S(10, 0, 16, { pointerType: 'pen' }));
      // §5.4 press seam: exactly the move/resize targets press; tab/sash never do.
      assert.strictEqual(intents.filter((i) => i.kind === 'press').length,
        session === 'move' || session === 'resize' ? 1 : 0, `press emission for ${target.kind}`);
      const start = intents.find((i) => i.kind === 'drag-start');
      assert.strictEqual(start.kind, 'drag-start');
      assert.strictEqual(start.session, session);
      assert.deepStrictEqual(start.target, target);
      assert.strictEqual(start.x0, 0);
      assert.strictEqual(start.tMs, 0, 'drag-start is stamped at the DOWN time (the anchor)');
      assert.strictEqual(start.pointerType, 'pen',
        'the session pointerType rides drag-start (W2 per-type hysteresis needs it)');
      // REVIEW LOCK (P9): drag-start carries the ANCHOR modifiers (Ctrl+drag → spatial §7).
      assert.deepStrictEqual(start.modifiers, ctrled,
        'the grab-time modifiers ride drag-start (a NO_MODIFIERS refactor kills Ctrl+drag)');
    }
  });

  test('surface: tap under slop works, crossing the slop dies silently (no drag session)', () => {
    const { c, intents } = harness();
    c.down(SURFACE, S(0, 0, 0));
    c.up(S(1, 0, 8));
    assert.deepStrictEqual(intents.map((i) => i.kind), ['tap']);
    c.down(SURFACE, S(0, 0, 20));
    c.move(S(50, 50, 36));                         // way past slop
    assert.strictEqual(c.state(), 'idle', 'no lasso: the session died');
    c.up(S(50, 50, 40));
    assert.deepStrictEqual(intents.map((i) => i.kind), ['tap'], 'no drag/drop/cancel leaked');
  });

  test('drag-move: dx/dy are measured from the DOWN anchor; the crossing sample is move #1', () => {
    const { c, intents } = harness();
    const shifted = { shift: true, ctrl: false, alt: false, meta: false };
    c.down(HEADER, S(100, 200, 0));                 // grabbed WITHOUT a modifier…
    c.move(S(110, 205, 16));
    c.move(S(130, 190, 32, { modifiers: shifted }));   // …Shift pressed MID-drag (§12bis)
    const start = intents.find((i) => i.kind === 'drag-start');
    assert.deepStrictEqual([start.x0, start.y0], [100, 200],
      'anchor on a non-degenerate down (x0≠y0 kills axis-swap mutants)');
    const moves = intents.filter((i) => i.kind === 'drag-move');
    assert.deepStrictEqual(moves.map((m) => [m.x, m.y]), [[110, 205], [130, 190]],
      'absolute live position rides drag-move (the W2 hit-test input)');
    assert.deepStrictEqual(moves.map((m) => [m.dx, m.dy]), [[10, 5], [30, -10]]);
    // REVIEW LOCK (P9): drag-move carries the LIVE sample modifiers, never the anchor's —
    // Shift-mid-drag is THE §12bis zones-overlay signal and gesture is its only channel.
    assert.deepStrictEqual(moves.map((m) => m.modifiers.shift), [false, true],
      'modifiers follow the live sample (an anchor-frozen refactor kills the zones overlay)');
  });
});

// ── Drop: v₀ oracle + landing ─────────────────────────────────────────────────────────────────

describe('gesture — drop (LSQ v₀ + closed-form landing)', () => {
  const dragTo = (c, vxPxPerS, n = 11) => {
    // Constant-velocity stream along +x: sample every 10 ms, |v| = vxPxPerS.
    c.down(HEADER, S(0, 0, 0));
    for (let i = 1; i < n; i++) c.move(S((vxPxPerS * i * 10) / 1000, 0, i * 10));
    return (n - 1) * 10;
  };

  test('constant-velocity stream → v₀ = the true velocity (LSQ exact on linear data)', () => {
    const { c, intents } = harness();
    const tEnd = dragTo(c, 1000);
    c.up(S(1000 * tEnd / 1000, 0, tEnd));
    const drop = intents.at(-1);
    assert.strictEqual(drop.kind, 'drop');
    assert.ok(Math.abs(drop.vx - 1000) < 1e-6, `vx ${drop.vx} ≈ 1000`);
    assert.ok(Math.abs(drop.vy) < 1e-6);
  });

  test('neutral throw by default: no setThrowBounds → landing == release point', () => {
    const { c, intents } = harness();
    const tEnd = dragTo(c, 1000);
    c.up(S(10, 0, tEnd));
    const drop = intents.at(-1);
    assert.strictEqual(drop.landX, drop.x);
    assert.strictEqual(drop.landY, drop.y);
  });

  test('landing = p + v/λ when under the cap; clamped to maxGlideFrac × diag when over', () => {
    const { c, intents } = harness();
    c.setThrowBounds({ diagPx: 2000 });            // cap = 0.4 × 2000 = 800 px
    const tEnd = dragTo(c, 1000);
    const xEnd = 1000 * tEnd / 1000;
    c.up(S(xEnd, 0, tEnd));
    let drop = intents.at(-1);
    assert.ok(Math.abs(drop.landX - (xEnd + 1000 / THROW_PRESET.lambdaPerS)) < 1e-6, 'glide = v/λ = 500px');

    const h2 = harness();
    h2.c.setThrowBounds({ diagPx: 250 });          // cap = 100 px < 500 px glide
    const t2 = dragTo(h2.c, 1000);
    const x2 = 1000 * t2 / 1000;
    h2.c.up(S(x2, 0, t2));
    drop = h2.intents.at(-1);
    assert.ok(Math.abs(drop.landX - (x2 + 100)) < 1e-6, `clamped to 100px, got ${drop.landX - x2}`);
  });

  test('REVIEW LOCK (P7): the RELEASE sample joins the LSQ window — non-collinear up is the pivot', () => {
    // Every earlier drop fixture had the up confounded/collinear with the last move, so
    // dropping `tracker.addSample` from up() survived 44/44 while a real lift-flick diverged
    // 6× (reviewer repro). Oracle: a local LSQ over the EXACT sample set incl. the release;
    // discriminance asserted in-test against the same oracle WITHOUT the release.
    const lsqVx = (pts, tEnd, win = 100) => {
      const inW = pts.filter((p) => p[2] <= tEnd && p[2] >= tEnd - win);
      let n = 0, st = 0, sx = 0, stt = 0, stx = 0;
      for (const [x, , t] of inW) { const tt = (t - tEnd) / 1000; n += 1; st += tt; sx += x; stt += tt * tt; stx += tt * x; }
      const den = n * stt - st * st;
      return n < 2 || Math.abs(den) < 1e-12 ? 0 : (n * stx - st * sx) / den;
    };
    const pts = [[0, 0, 0]];
    for (let i = 1; i <= 5; i++) pts.push([i * 10, 0, i * 10]);
    const release = [80, 30, 60];                   // non-collinear jump: the lift-flick
    const { c, intents } = harness();
    c.down(HEADER, S(...pts[0]));
    for (let i = 1; i <= 5; i++) c.move(S(...pts[i]));
    c.up(S(...release));
    const drop = intents.at(-1);
    const withRelease = lsqVx([...pts, release], 60);
    const withoutRelease = lsqVx(pts, 60);
    assert.ok(Math.abs(withRelease - withoutRelease) > 100,
      'fixture sanity: the release sample IS the pivot (oracles differ by >100 px/s)');
    assert.ok(Math.abs(drop.vx - withRelease) < 1e-9,
      `v₀ ${drop.vx} matches the LSQ INCLUDING the release (${withRelease}), not ${withoutRelease}`);
    assert.deepStrictEqual([drop.x, drop.y, drop.tMs], [80, 30, 60],
      'the drop is stamped at the release sample (position AND time)');
  });

  test('the 100ms window: ancient samples are excluded (drag, PAUSE, slow finish → small v₀)', () => {
    const { c, intents } = harness();
    c.down(HEADER, S(0, 0, 0));
    for (let i = 1; i <= 10; i++) c.move(S(i * 10, 0, i * 10));     // fast burst (1000 px/s)
    c.move(S(101, 0, 500));                        // long pause, then a crawl
    c.move(S(102, 0, 550));
    c.up(S(103, 0, 600));                          // window [500,600] sees only the crawl
    const drop = intents.at(-1);
    assert.ok(Math.abs(drop.vx - 20) < 1e-6, `vx ${drop.vx} ≈ 20 px/s (the crawl, not the burst)`);
  });

  test('REVIEW LOCK (P1): back-to-back re-flick < 100ms apart — the second v₀ is CLEAN', () => {
    // Without tracker.reset() between sessions, the first throw's tail (moving +x) pollutes
    // the second's LSQ window and can FLIP the landing sign (reviewer repro: +100 → −150 px/s).
    const { c, intents } = harness();
    c.setThrowBounds({ diagPx: 2000 });
    c.down(HEADER, S(0, 0, 0));
    for (let i = 1; i <= 5; i++) c.move(S(i * 10, 0, i * 10));      // fast +x, 1000 px/s
    c.up(S(50, 0, 50));
    // Second session starts 20ms later, crawling +x at 100 px/s — inside the first's window.
    c.down(HEADER, S(50, 0, 70));
    for (let i = 1; i <= 5; i++) c.move(S(50 + i * 1, 0, 70 + i * 10));
    c.up(S(55, 0, 120));
    const drop = intents.at(-1);
    assert.strictEqual(drop.kind, 'drop');
    assert.ok(Math.abs(drop.vx - 100) < 1e-6, `second v₀ ${drop.vx} ≈ 100 (unpolluted)`);
    assert.ok(drop.landX > drop.x, 'landing goes WITH the second flick, never flipped');
  });

  test('REVIEW LOCK (P2): surface-died session resets the tracker too — the next throw is CLEAN', () => {
    // Mirror of the P1 lock through the OTHER session-end door. The surface dies at its FIRST
    // crossing move, so its tracker tail is exactly {down, killer-move} — the fixture keeps
    // that pair INSIDE the next throw's 100ms LSQ window (t=40,50 vs window [20,120]), where
    // an un-reset tracker reads a 3000 px/s ghost and inflates v₀ (mutant-killing).
    const { c, intents } = harness();
    c.setThrowBounds({ diagPx: 2000 });
    c.down(SURFACE, S(0, 0, 40));
    c.move(S(30, 0, 50));                          // crosses slop instantly → dies silently
    assert.strictEqual(c.state(), 'idle');
    c.down(HEADER, S(50, 0, 70));
    for (let i = 1; i <= 5; i++) c.move(S(50 + i, 0, 70 + i * 10)); // crawl 100 px/s
    c.up(S(55, 0, 120));
    const drop = intents.at(-1);
    assert.strictEqual(drop.kind, 'drop');
    assert.ok(Math.abs(drop.vx - 100) < 1e-6, `v₀ ${drop.vx} ≈ 100 (surface tail evicted)`);
  });

  test('REVIEW LOCK (P2): non-finite samples do not exist — never false-engage, never pollute', () => {
    const bad = [Number.NaN, Infinity, -Infinity];
    // (a) NaN move during pressed: stays a tap (negated slop compare), no drag-start.
    for (const v of bad) {
      const { c, intents } = harness();
      c.down(HEADER, S(0, 0, 0));
      c.move(S(v, 0, 16));
      c.move(S(0, v, 17));
      assert.strictEqual(c.state(), 'pressed', `corrupt move (${v}) never engages a drag`);
      c.up(S(1, 0, 32));
      assert.deepStrictEqual(intents.map((i) => i.kind), ['press', 'tap']);
    }
    // (b) corrupt down / up are dropped whole (no session, no phantom end) — the tMs channel
    // is exercised too (P7: the third leg of the finite() guard was unverified; an up at a
    // non-finite timestamp poisoned the whole drop payload to NaN).
    const { c, intents } = harness();
    c.down(HEADER, S(Number.NaN, 0, 0));
    assert.strictEqual(c.state(), 'idle');
    c.down(HEADER, S(0, 0, Number.NaN));            // corrupt tMs on down: no session either
    assert.strictEqual(c.state(), 'idle');
    c.down(HEADER, S(0, 0, 0));
    c.move(S(15, 0, Number.NaN));                   // corrupt tMs on move: dropped whole
    assert.strictEqual(c.state(), 'pressed', 'a NaN-timestamped move never engages');
    c.move(S(20, 0, 16));
    c.up(S(Number.NaN, 0, 32));                     // corrupt up (x): session stays open…
    assert.strictEqual(c.state(), 'dragging');
    c.up(S(21, 0, Infinity));                       // corrupt up (tMs): still open…
    assert.strictEqual(c.state(), 'dragging');
    c.up(S(20, 0, 48));                             // …until a sane one lands
    assert.strictEqual(intents.at(-1).kind, 'drop');
    assert.ok(Number.isFinite(intents.at(-1).vx) && Number.isFinite(intents.at(-1).landX),
      'the tracker was never polluted — drop payload is fully finite');
  });

  test('REVIEW LOCK (P3): the CANCEL door resets the tracker — an aborted flick never drives a throw', () => {
    const { c, intents } = harness();
    c.setThrowBounds({ diagPx: 2000 });
    c.down(HEADER, S(0, 0, 0));
    for (let i = 1; i <= 5; i++) c.move(S(i * 10, 0, i * 10));      // fast +x flick…
    assert.strictEqual(c.key('Escape'), true);                      // …ABORTED at t=50
    c.down(HEADER, S(50, 0, 70));
    for (let i = 1; i <= 5; i++) c.move(S(50 + i, 0, 70 + i * 10)); // crawl 100 px/s
    c.up(S(55, 0, 120));
    const drop = intents.at(-1);
    assert.strictEqual(drop.kind, 'drop');
    assert.ok(Math.abs(drop.vx - 100) < 1e-6, `v₀ ${drop.vx} ≈ 100 (aborted flick evicted)`);
  });

  test('REVIEW LOCK (P3): the TAP door resets the tracker — sub-slop jitter never leaks into a throw', () => {
    const { c, intents } = harness();
    c.setThrowBounds({ diagPx: 2000 });
    c.down(HEADER, S(0, 0, 40));
    c.move(S(3, 0, 50));                            // sub-slop twitch (300 px/s ghost pair)
    c.up(S(3, 0, 55));                              // tap
    c.down(HEADER, S(50, 0, 70));
    for (let i = 1; i <= 5; i++) c.move(S(50 + i, 0, 70 + i * 10)); // crawl 100 px/s
    c.up(S(55, 0, 120));
    const drop = intents.at(-1);
    assert.strictEqual(drop.kind, 'drop');
    assert.ok(Math.abs(drop.vx - 100) < 1e-6, `v₀ ${drop.vx} ≈ 100 (tap jitter evicted)`);
  });

  test('REVIEW LOCK (P8): re-entrant teardown INSIDE drop never appends a phantom cancel', () => {
    // Twin of the P3 lock on the DROP door: the machine commits (UP + endSession) BEFORE the
    // drop intent is announced, so a consumer that disposes/Escapes inside the drop callback
    // (§13 pop-to-window — drop IS the moment a pane leaves for a new window) sees the session
    // already closed. An emit-then-commit reorder would log […, drop, cancel] — a completed
    // drag falsely reported as aborted.
    for (const teardown of ['dispose', 'escape']) {
      const timers = fakeTimers();
      const intents = [];
      const c = createGestureController({
        onIntent: (i) => {
          intents.push(i);
          if (i.kind === 'drop') (teardown === 'dispose' ? c.dispose() : c.key('Escape'));
        },
        timers,
      });
      c.down(HEADER, S(0, 0, 0));
      c.move(S(20, 0, 16));
      c.up(S(20, 0, 32));
      assert.deepStrictEqual(intents.map((i) => i.kind), ['press', 'drag-start', 'drag-move', 'drop'],
        `${teardown}: the log ends at drop — no trailing cancel`);
    }
  });

  test('REVIEW LOCK (P3): re-entrant teardown INSIDE drag-start kills the paired first move', () => {
    for (const teardown of ['dispose', 'escape']) {
      const timers = fakeTimers();
      const intents = [];
      const c = createGestureController({
        onIntent: (i) => {
          intents.push(i);
          if (i.kind === 'drag-start') (teardown === 'dispose' ? c.dispose() : c.key('Escape'));
        },
        timers,
      });
      c.down(HEADER, S(0, 0, 0));
      c.move(S(20, 0, 16));                          // crossing move fires drag-start → teardown
      assert.deepStrictEqual(intents.map((i) => i.kind), ['press', 'drag-start', 'cancel'],
        `${teardown}: no orphan drag-move after the session died mid-callback`);
      assert.strictEqual(intents.at(-1).reason, teardown === 'dispose' ? 'disposed' : 'escape');
      c.up(S(20, 0, 32));
      assert.strictEqual(intents.length, 3, `${teardown}: the stray up emits nothing`);
    }
  });

  test('setThrowBounds rejects non-finite / negative diagonals (fail-loud)', () => {
    const { c } = harness();
    assert.throws(() => c.setThrowBounds({ diagPx: -1 }), RangeError);
    assert.throws(() => c.setThrowBounds({ diagPx: Number.NaN }), RangeError);
    assert.throws(() => c.setThrowBounds({ diagPx: Infinity }), RangeError);
  });
});

// ── Long-press ────────────────────────────────────────────────────────────────────────────────

describe('gesture — long-press (§12bis: touch/pen only, dies with pressed)', () => {
  for (const pointerType of ['touch', 'pen']) {
    test(`${pointerType}: fires at longPressMs, anchored at the DOWN position, tMs derived (t0+400)`, () => {
      const { c, intents, timers } = harness();
      c.down(HEADER, S(40, 50, 1000, { pointerType }));
      c.move(S(42, 50, 1100, { pointerType }));          // under slop for both types
      timers.advance(LONG_PRESS_MS);
      assert.deepStrictEqual(intents, [
        { kind: 'press', target: HEADER, x: 40, y: 50, tMs: 1000 },
        { kind: 'long-press', target: HEADER, x: 40, y: 50, tMs: 1000 + LONG_PRESS_MS },
      ], `${pointerType} arms and fires (a mouse-only allowlist regression loses stylus §7/§12bis)`);
      assert.strictEqual(c.state(), 'pressed', 'long-press does not change the state');
      c.up(S(42, 50, 1600, { pointerType }));
      assert.strictEqual(intents.at(-1).kind, 'tap', 'the press still resolves normally');
    });
  }

  test('slop crossing BEFORE the deadline kills the timer (T3 abort at exit)', () => {
    const { c, intents, timers } = harness();
    c.down(HEADER, S(0, 0, 0, { pointerType: 'touch' }));
    c.move(S(20, 0, 100, { pointerType: 'touch' }));     // crosses → pressed exits
    timers.advance(LONG_PRESS_MS * 2);
    assert.ok(!intents.some((i) => i.kind === 'long-press'));
    assert.strictEqual(timers.stats().live, 0, 'timer cleared, not leaked');
  });

  test('release / cancel before the deadline: never fires; mouse: never armed', () => {
    const a = harness();
    a.c.down(HEADER, S(0, 0, 0, { pointerType: 'touch' }));
    a.c.up(S(0, 0, 100, { pointerType: 'touch' }));
    a.timers.advance(LONG_PRESS_MS * 2);
    assert.ok(!a.intents.some((i) => i.kind === 'long-press'));

    const b = harness();
    b.c.down(HEADER, S(0, 0, 0, { pointerType: 'touch' }));
    b.c.cancel('blur');
    b.timers.advance(LONG_PRESS_MS * 2);
    assert.ok(!b.intents.some((i) => i.kind === 'long-press'));

    const m = harness();
    m.c.down(HEADER, S(0, 0, 0));                  // mouse
    m.timers.advance(LONG_PRESS_MS * 2);
    assert.strictEqual(m.timers.stats().armed, 0, 'mouse never arms the timer');
    assert.ok(!m.intents.some((i) => i.kind === 'long-press'));
  });
});

// ── Cancel semantics ──────────────────────────────────────────────────────────────────────────

describe('gesture — cancel', () => {
  test('escape during dragging: cancel intent (reason escape), idle, NO drop', () => {
    const { c, intents } = harness();
    c.down(HEADER, S(0, 0, 0));
    c.move(S(20, 0, 16));
    assert.strictEqual(c.key('Escape'), true);
    assert.strictEqual(c.state(), 'idle');
    assert.deepStrictEqual(intents.map((i) => i.kind), ['press', 'drag-start', 'drag-move', 'cancel']);
    assert.strictEqual(intents.at(-1).reason, 'escape');
    c.up(S(20, 0, 32));
    assert.deepStrictEqual(intents.map((i) => i.kind), ['press', 'drag-start', 'drag-move', 'cancel'],
      'the up after a cancel is a stranger — no tap, no drop');
  });

  test('escape during pressed: an OPEN press gets its cancel edge; a pressless press stays silent', () => {
    // §5.4 press pairing: the speculative capture armed at 'press' must always see a terminal
    // edge — Escape while merely pressed included. A press that never emitted (tab/sash/surface
    // targets) has nothing to pair, so the old silence holds THERE.
    const a = harness();
    a.c.down(HEADER, S(0, 0, 0));
    assert.strictEqual(a.c.key('Escape'), true);
    assert.strictEqual(a.c.state(), 'idle');
    assert.deepStrictEqual(a.intents.map((i) => i.kind), ['press', 'cancel'], 'press → its abort edge');
    assert.strictEqual(a.intents.at(-1).reason, 'escape');

    const b = harness();
    b.c.down(TAB, S(0, 0, 0));                     // tab presses never emit 'press'
    assert.strictEqual(b.c.key('Escape'), true);
    assert.strictEqual(b.c.state(), 'idle');
    assert.deepStrictEqual(b.intents, [], 'no press → nothing to pair → silent');
  });

  test('escape when idle / non-escape keys: not consumed', () => {
    const { c } = harness();
    assert.strictEqual(c.key('Escape'), false);
    c.down(HEADER, S(0, 0, 0));
    assert.strictEqual(c.key('a'), false);
    assert.strictEqual(c.state(), 'pressed', 'a stranger key never cancels');
  });

  test('pointer-cancel aborts a drag with its reason; no-op when idle', () => {
    const { c, intents } = harness();
    c.cancel('pointer-cancel');                    // idle no-op
    assert.deepStrictEqual(intents, []);
    c.down(HEADER, S(0, 0, 0));
    c.move(S(20, 0, 16));
    c.cancel('pointer-cancel');
    assert.strictEqual(intents.at(-1).kind, 'cancel');
    assert.strictEqual(intents.at(-1).reason, 'pointer-cancel');
    assert.strictEqual(c.state(), 'idle');
  });

  test('blur mid-drag COMMITS at the last position, throwless (T5 — the focus-steal product bug) [kill: blur-still-aborts]', () => {
    // A confirmed drag ended by an EXTERNAL focus steal keeps the user's work: drop at the
    // last drag sample, vx=vy=0 (no ballistic glide from a blur), land == position.
    const { c, intents } = harness();
    c.down(HEADER, S(0, 0, 0));
    c.move(S(20, 0, 16));
    c.move(S(140, 60, 48));
    c.cancel('blur');
    const drop = intents.at(-1);
    assert.strictEqual(drop.kind, 'drop');
    assert.strictEqual(drop.x, 140);
    assert.strictEqual(drop.y, 60);
    assert.strictEqual(drop.vx, 0);
    assert.strictEqual(drop.vy, 0);
    assert.strictEqual(drop.landX, 140);
    assert.strictEqual(drop.landY, 60);
    assert.strictEqual(c.state(), 'idle');
    // blur BEFORE slop stays an abort (no intent shape change pre-confirmation)
    const b = harness();
    b.c.down(HEADER, S(0, 0, 0));
    b.c.cancel('blur');
    assert.strictEqual(b.intents.at(-1).kind, 'cancel');
    assert.strictEqual(b.intents.at(-1).reason, 'blur');
    // Escape mid-drag stays the DELIBERATE abort
    const e = harness();
    e.c.down(HEADER, S(0, 0, 0));
    e.c.move(S(20, 0, 16));
    e.c.key('Escape');
    assert.strictEqual(e.intents.at(-1).kind, 'cancel');
    assert.strictEqual(e.intents.at(-1).reason, 'escape');
  });

  test('dispose mid-drag: cancel(disposed), then every entry point is a dead no-op', () => {
    const { c, intents, timers } = harness();
    c.down(HEADER, S(0, 0, 0, { pointerType: 'touch' }));
    c.move(S(20, 0, 16, { pointerType: 'touch' }));
    c.dispose();
    assert.deepStrictEqual(intents.at(-1), { kind: 'cancel', reason: 'disposed' });
    assert.strictEqual(timers.stats().live, 0);
    const before = intents.length;
    c.down(HEADER, S(0, 0, 100));
    c.move(S(50, 0, 116));
    c.up(S(50, 0, 132));
    assert.strictEqual(c.key('Escape'), false);
    c.dispose();                                   // idempotent
    assert.strictEqual(intents.length, before, 'disposed controller emits nothing');
  });
});

// ── Double-fire defense (§22) ─────────────────────────────────────────────────────────────────

describe('gesture — double-fire / foreign pointers', () => {
  test('the first pointerId owns the session: a second down/move/up is structurally ignored', () => {
    const { c, intents } = harness();
    c.setThrowBounds({ diagPx: 2000 });
    c.down(HEADER, S(0, 0, 0, { pointerId: 1 }));
    c.down(TAB, S(500, 500, 5, { pointerId: 2 }));         // second finger: ignored
    assert.strictEqual(c.state(), 'pressed');
    c.move(S(600, 500, 10, { pointerId: 2 }));             // stranger move: ignored
    assert.strictEqual(c.state(), 'pressed', 'stranger movement never crosses OUR slop');
    c.up(S(600, 500, 15, { pointerId: 2 }));               // stranger up: ignored
    assert.strictEqual(c.state(), 'pressed');
    c.move(S(20, 0, 20, { pointerId: 1 }));
    c.up(S(20, 0, 25, { pointerId: 1 }));
    assert.deepStrictEqual(intents.map((i) => i.kind), ['press', 'drag-start', 'drag-move', 'drop'],
      'the owner completed untouched — and the stranger down (idle-guarded) never pressed');
    // REVIEW LOCK (P4): the CONCURRENT door of the tracker-isolation series — the stranger
    // down at (500,500) must never enter the LSQ window. The state table ignores the DOWN but
    // only the down() idle-guard keeps it out of the tracker: without it, v₀ reads a ghost
    // toward (500,500) and the throw lands off-screen (reviewer repro: vy −2040 px/s).
    const drop = intents.at(-1);
    assert.ok(Math.abs(drop.vy) < 1e-6, `v₀.y ${drop.vy} ≈ 0 — stranger down never polluted the window`);
    assert.ok(drop.landY === drop.y, 'landing rides the owner flick axis only');
  });

  test('re-down of the SAME id without an up (capture glitch) is ignored by the table', () => {
    const { c } = harness();
    c.down(HEADER, S(0, 0, 0));
    c.move(S(20, 0, 16));
    c.down(TAB, S(300, 300, 20));                  // same pointerId 1, mid-drag
    assert.strictEqual(c.state(), 'dragging', 'session untouched');
  });
});

// ── Metamorphic: replay determinism + timer jitter invariance ─────────────────────────────────

describe('gesture — metamorphic', () => {
  const script = (c, timers) => {
    c.down(HEADER, S(0, 0, 0, { pointerType: 'touch' }));
    for (let i = 1; i <= 12; i++) {
      c.move(S(i * 7, i * 3, i * 16, { pointerType: 'touch' }));
      if (timers) timers.advance(1);               // jitter: interleaved sub-threshold ticks
    }
    c.up(S(84, 36, 200, { pointerType: 'touch' }));
  };

  test('same recorded stream twice → byte-identical intent logs (landing determinism §22)', () => {
    const a = harness(); const b = harness();
    a.c.setThrowBounds({ diagPx: 1000 }); b.c.setThrowBounds({ diagPx: 1000 });
    script(a.c, null); script(b.c, null);
    assert.deepStrictEqual(a.intents, b.intents);
  });

  test('timer-host jitter between moves changes NOTHING (v₀/landing are timeline functions)', () => {
    const a = harness(); const b = harness();
    a.c.setThrowBounds({ diagPx: 1000 }); b.c.setThrowBounds({ diagPx: 1000 });
    script(a.c, null); script(b.c, b.timers);      // b advances its timers between moves
    assert.deepStrictEqual(a.intents, b.intents);
  });
});

// ── Seeded fuzz — structural invariants ───────────────────────────────────────────────────────

describe('gesture — seeded fuzz', () => {
  test('300 seeds × 60 actions: no throw, session discipline, timers never leak', () => {
    for (let seed = 1; seed <= 300; seed++) {
      let s = seed >>> 0;
      const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0), s / 2 ** 32);
      const { c, intents, timers } = harness();
      let t = 0;
      let open = false;                            // a drag session the CONSUMER knows about
      let pressOpen = false;                       // §5.4 pairing: an emitted press awaiting its edge
      let processed = 0;
      const check = () => {
        for (; processed < intents.length; processed++) {
          const i = intents[processed];
          if (i.kind === 'press') { assert.strictEqual(pressOpen || open, false, `seed ${seed}: nested press`); pressOpen = true; }
          else if (i.kind === 'tap') pressOpen = false;                        // the abort edge
          else if (i.kind === 'drag-start') { assert.strictEqual(open, false, `seed ${seed}: nested drag-start`); open = true; pressOpen = false; }
          else if (i.kind === 'drag-move') assert.strictEqual(open, true, `seed ${seed}: orphan drag-move`);
          else if (i.kind === 'drop') { assert.strictEqual(open, true, `seed ${seed}: orphan drop`); open = false; }
          else if (i.kind === 'cancel') { assert.strictEqual(open || pressOpen, true, `seed ${seed}: orphan cancel`); open = false; pressOpen = false; }
        }
      };
      const targets = [HEADER, TAB, SASH, HANDLE, SURFACE];
      for (let step = 0; step < 60; step++) {
        const r = rnd();
        t += 1 + Math.floor(rnd() * 30);
        const id = 1 + Math.floor(rnd() * 3);
        const type = ['mouse', 'touch', 'pen'][Math.floor(rnd() * 3)];
        const sample = S(rnd() * 500, rnd() * 500, t, { pointerId: id, pointerType: type });
        if (r < 0.25) c.down(targets[Math.floor(rnd() * targets.length)], sample);
        else if (r < 0.55) c.move(sample);
        else if (r < 0.75) c.up(sample);
        else if (r < 0.82) c.cancel(rnd() < 0.5 ? 'blur' : 'pointer-cancel');
        else if (r < 0.88) c.key(rnd() < 0.5 ? 'Escape' : 'x');
        else if (r < 0.95) timers.advance(Math.floor(rnd() * 300));
        else c.setThrowBounds({ diagPx: rnd() * 2000 });
        check();
        if (open) assert.strictEqual(c.state(), 'dragging', `seed ${seed}: open session but state ${c.state()}`);
        else assert.notStrictEqual(c.state(), 'dragging', `seed ${seed}: dragging with no open session`);
      }
      c.dispose();
      check();
      assert.strictEqual(open, false, `seed ${seed}: dispose left a session open`);
      assert.strictEqual(pressOpen, false, `seed ${seed}: dispose left a press unpaired`);
      assert.strictEqual(timers.stats().live, 0, `seed ${seed}: leaked timer`);
    }
  });
});

// ── Source-level bans (I-LM3 + purity) ────────────────────────────────────────────────────────

describe('gesture — source discipline', () => {
  test('no rAF / Date.now / performance / setTimeout globals in the module source', async () => {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const src = readFileSync(fileURLToPath(new URL('./gesture.ts', import.meta.url)), 'utf8');
    for (const banned of ['requestAnimationFrame', 'Date.now', 'performance.', 'window.', 'document.']) {
      assert.ok(!src.includes(banned), `source reaches ${banned}`);
    }
    assert.ok(!/(?<![.\w])setTimeout\(/.test(src), 'raw setTimeout — timers must be injected');
  });
});
