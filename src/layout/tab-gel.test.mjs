// src/layout/tab-gel.test.mjs — P4-depth S2 gate for the tab depth-swap gel recipe. MATRIX AT
// WRITE TIME: gelProgress law (endpoints, monotonicity, clamps, hardcoded numeric goldens —
// NOT recomputed from the same formula) · begin {mint + capture arm/confirmDrag pairing ·
// snapshotFn wiring · degenerate/non-finite refusals · re-begin restarts in place without
// re-arm} · sheetsAt {fixed-step channel goldens over the 250 ms · centered shrink geometry ·
// prune-at-τ≥1 releases the capture · texId polling · negative τ clamps · multi-sheet
// insertion order + independent pruning} · snapAll {releases every capture, empties} ·
// metamorphic {time-translation invariance · determinism across identical runs}.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createTabGel, gelProgress, TAB_GEL_MS, TAB_GEL_SHRINK, TAB_GEL_EASE_C } from './tab-gel.ts';

// ── fakes ─────────────────────────────────────────────────────────────────────────────────────

function fakeCapture() {
  const log = [];
  return {
    log,
    arm(paneId, snapshotFn) { log.push(['arm', paneId]); this.lastSnapshotFn = snapshotFn; },
    confirmDrag(paneId) { log.push(['confirmDrag', paneId]); },
    release(paneId) { log.push(['release', paneId]); },
    lastSnapshotFn: null,
  };
}

function makeGel(over = {}) {
  const capture = fakeCapture();
  let now = 1000;
  const snapshots = [];
  const gel = createTabGel({
    capture,
    now: () => now,
    snapshotOf(paneId) { snapshots.push(paneId); return { fake: 'snapshot', paneId }; },
    texIdOf: () => null,
    ...over,
  });
  return { gel, capture, snapshots, setNow: (t) => { now = t; } };
}

const CELL = { x: 100, y: 50, w: 600, h: 400 };

// ── the ease law ──────────────────────────────────────────────────────────────────────────────

describe('gelProgress — the D6-style closed-form ease', () => {
  test('endpoints and clamps: u(0) = 0; u(1) < 1 by the documented residual; x outside [0,1] clamps', () => {
    assert.equal(gelProgress(0), 0);
    const residual = (1 + TAB_GEL_EASE_C) * Math.exp(-TAB_GEL_EASE_C);
    assert.ok(Math.abs((1 - gelProgress(1)) - residual) < 1e-12, 'u(1) = 1 − (1+C)e^−C exactly');
    assert.ok(residual < 0.01, 'the prune residual is sub-perceptual (< 1 %)');
    assert.equal(gelProgress(-0.5), 0, 'negative x clamps to 0 (clock skew)');
    assert.equal(gelProgress(2), gelProgress(1), 'x > 1 clamps to the τ=1 value');
  });

  test('numeric goldens (hardcoded — a formula/constant change breaks these, not a recompute)', () => {
    // u(x) = 1 − (1 + 7x)·e^(−7x), evaluated independently
    assert.ok(Math.abs(gelProgress(0.25) - 0.5221216555) < 1e-7);
    assert.ok(Math.abs(gelProgress(0.5) - 0.8641117746) < 1e-7);
    assert.ok(Math.abs(gelProgress(0.75) - 0.9672030100) < 1e-7);
  });

  test('monotone non-decreasing over a dense sweep; starts with zero velocity (C¹ unstick)', () => {
    let prev = -Infinity;
    for (let i = 0; i <= 1000; i++) {
      const u = gelProgress(i / 1000);
      assert.ok(u >= prev, `monotone @${i}`);
      prev = u;
    }
    // zero initial velocity: u(ε)/ε → 0 (the sheet unsticks smoothly, never jumps)
    assert.ok(gelProgress(0.001) / 0.001 < 0.03, 'no first-frame jump');
  });
});

// ── begin ─────────────────────────────────────────────────────────────────────────────────────

describe('tab-gel begin — mint + capture pairing', () => {
  test('happy path: arm(paneId, snapshotFn) THEN confirmDrag; snapshotFn measures through deps', () => {
    const { gel, capture, snapshots } = makeGel();
    assert.equal(gel.begin('tab-a', CELL, 8), true);
    assert.deepEqual(capture.log, [['arm', 'tab-a'], ['confirmDrag', 'tab-a']]);
    assert.equal(gel.liveCount(), 1);
    // the armed snapshotFn is wired to deps.snapshotOf — the controller measures NOW through it
    const snap = capture.lastSnapshotFn();
    assert.deepEqual(snap, { fake: 'snapshot', paneId: 'tab-a' });
    assert.deepEqual(snapshots, ['tab-a']);
  });

  test('degenerate/non-finite geometry refuses (no capture calls, no sheet)', () => {
    const { gel, capture } = makeGel();
    for (const [rect, radius] of [
      [{ x: 0, y: 0, w: 0, h: 100 }, 8],
      [{ x: 0, y: 0, w: 100, h: -5 }, 8],
      [{ x: NaN, y: 0, w: 100, h: 100 }, 8],
      [{ x: 0, y: Infinity, w: 100, h: 100 }, 8],
      [{ x: 0, y: 0, w: 100, h: 100 }, NaN],
    ]) {
      assert.equal(gel.begin('bad', rect, radius), false, JSON.stringify(rect));
    }
    assert.equal(capture.log.length, 0);
    assert.equal(gel.liveCount(), 0);
  });

  test("I2b: overLive is an OPAQUE passthrough — rides begin → sheetsAt verbatim, defaults false, restart updates it", () => {
    const { gel, setNow } = makeGel();
    gel.begin('tab-a', CELL, 8, true);
    assert.equal(gel.sheetsAt(1000)[0].overLive, true, 'flag emitted on the view');
    setNow(1100);
    gel.begin('tab-a', CELL, 8);                   // restart WITHOUT the flag — the fresher swap wins
    assert.equal(gel.sheetsAt(1100)[0].overLive, false, 'restart-in-place updates the flag like rect/radius');
    gel.begin('tab-b', CELL, 8);
    assert.equal(gel.sheetsAt(1100).find((s) => s.paneId === 'tab-b').overLive, false, 'default false');
  });

  test('re-begin of a LIVE sheet restarts in place: fresh t0/rect, NO second arm', () => {
    const { gel, capture, setNow } = makeGel();
    gel.begin('tab-a', CELL, 8);
    setNow(1100);                                  // 100 ms in
    const cell2 = { x: 0, y: 0, w: 500, h: 300 };
    assert.equal(gel.begin('tab-a', cell2, 6), true);
    assert.deepEqual(capture.log, [['arm', 'tab-a'], ['confirmDrag', 'tab-a']], 'no re-arm');
    assert.equal(gel.liveCount(), 1);
    // timeline restarted at 1100: at t = 1100 the sheet is at τ = 0 (full opacity, no shrink)
    const [s] = gel.sheetsAt(1100);
    assert.equal(s.opacity, 1);
    assert.equal(s.contentScale, 1);
    assert.deepEqual(s.rect, cell2);
    assert.equal(s.radius, 6);
  });
});

// ── sheetsAt — the recipe timeline ────────────────────────────────────────────────────────────

describe('tab-gel sheetsAt — fixed-step channel replay (the §2 recipe goldens)', () => {
  test('channels at τ ∈ {0, ¼, ½, ¾}: centered shrink, opacity/shadow = 1−u, contentScale = 1−0.04u', () => {
    const { gel } = makeGel();
    gel.begin('tab-a', CELL, 8);
    for (const [tau, uGold] of [[0, 0], [0.25, 0.5221216555], [0.5, 0.8641117746], [0.75, 0.9672030100]]) {
      const [s] = gel.sheetsAt(1000 + tau * TAB_GEL_MS);
      const scale = 1 - TAB_GEL_SHRINK * uGold;
      assert.ok(Math.abs(s.opacity - (1 - uGold)) < 1e-7, `opacity @τ=${tau}`);
      assert.ok(Math.abs(s.shadowZ - (1 - uGold)) < 1e-7, `shadowZ @τ=${tau}`);
      assert.ok(Math.abs(s.contentScale - scale) < 1e-7, `contentScale @τ=${tau}`);
      // centered shrink: the rect keeps its center invariant
      assert.ok(Math.abs((s.rect.x + s.rect.w / 2) - (CELL.x + CELL.w / 2)) < 1e-9, `center x @τ=${tau}`);
      assert.ok(Math.abs((s.rect.y + s.rect.h / 2) - (CELL.y + CELL.h / 2)) < 1e-9, `center y @τ=${tau}`);
      assert.ok(Math.abs(s.rect.w - CELL.w * scale) < 1e-9, `w @τ=${tau}`);
      assert.ok(Math.abs(s.rect.h - CELL.h * scale) < 1e-9, `h @τ=${tau}`);
      assert.equal(s.radius, 8);
      assert.equal(s.paneId, 'tab-a');
    }
  });

  test('τ ≥ 1 prunes the sheet AND releases its capture (hysteresis parks the texture)', () => {
    const { gel, capture } = makeGel();
    gel.begin('tab-a', CELL, 8);
    assert.deepEqual(gel.sheetsAt(1000 + TAB_GEL_MS), [], 'exactly at duration: pruned');
    assert.deepEqual(capture.log.at(-1), ['release', 'tab-a']);
    assert.equal(gel.liveCount(), 0);
    assert.deepEqual(gel.sheetsAt(2000), [], 'stays empty; no double release');
    assert.equal(capture.log.filter(([op]) => op === 'release').length, 1);
  });

  test('negative τ (clock skew / same-ms begin) clamps to the τ=0 channels', () => {
    const { gel } = makeGel();
    gel.begin('tab-a', CELL, 8);
    const [s] = gel.sheetsAt(990);                 // t < t0
    assert.equal(s.opacity, 1);
    assert.equal(s.contentScale, 1);
    assert.deepEqual(s.rect, CELL);
  });

  test('texId polls per tick: null while rasterizing, the station id once ready', () => {
    let tex = null;
    const { gel } = makeGel({ texIdOf: () => tex });
    gel.begin('tab-a', CELL, 8);
    assert.equal(gel.sheetsAt(1010)[0].texId, null);
    tex = 42;                                      // the rasterize landed
    assert.equal(gel.sheetsAt(1020)[0].texId, 42);
  });

  test('multi-sheet: insertion order = paint order; each prunes on ITS own clock', () => {
    const { gel, capture, setNow } = makeGel();
    gel.begin('tab-a', CELL, 8);
    setNow(1100);
    gel.begin('tab-b', { x: 700, y: 50, w: 300, h: 200 }, 4);
    const both = gel.sheetsAt(1150);
    assert.deepEqual(both.map((s) => s.paneId), ['tab-a', 'tab-b'], 'older first (paints under)');
    const after = gel.sheetsAt(1000 + TAB_GEL_MS);   // a expires, b (born 1100) still rides
    assert.deepEqual(after.map((s) => s.paneId), ['tab-b']);
    assert.deepEqual(capture.log.at(-1), ['release', 'tab-a']);
    assert.deepEqual(gel.sheetsAt(1100 + TAB_GEL_MS), []);
    assert.deepEqual(capture.log.at(-1), ['release', 'tab-b']);
  });
});

// ── snapAll + metamorphic ─────────────────────────────────────────────────────────────────────

describe('tab-gel snapAll + metamorphic properties', () => {
  test('snap(paneId) drops ONE sheet (forget path): its capture releases, others keep riding', () => {
    const { gel, capture, setNow } = makeGel();
    gel.begin('tab-a', CELL, 8);
    setNow(1050);
    gel.begin('tab-b', CELL, 8);
    gel.snap('tab-a');
    assert.equal(gel.liveCount(), 1);
    assert.deepEqual(capture.log.at(-1), ['release', 'tab-a']);
    assert.deepEqual(gel.sheetsAt(1060).map((x) => x.paneId), ['tab-b']);
    gel.snap('unknown');                           // no-op: no spurious release
    assert.equal(capture.log.filter(([op]) => op === 'release').length, 1);
  });

  test('snapAll releases every riding capture and empties (« Calme » flip / dispose path)', () => {
    const { gel, capture, setNow } = makeGel();
    gel.begin('tab-a', CELL, 8);
    setNow(1050);
    gel.begin('tab-b', CELL, 8);
    gel.snapAll();
    assert.equal(gel.liveCount(), 0);
    const releases = capture.log.filter(([op]) => op === 'release').map(([, id]) => id).sort();
    assert.deepEqual(releases, ['tab-a', 'tab-b']);
    assert.deepEqual(gel.sheetsAt(1060), []);
  });

  test('time-translation invariance: a sheet begun at t0+Δ replays the SAME channels at equal τ', () => {
    const runAt = (t0) => {
      const { gel, setNow } = makeGel();
      setNow(t0);
      gel.begin('tab-a', CELL, 8);
      return [0.1, 0.4, 0.8].map((tau) => {
        const [s] = gel.sheetsAt(t0 + tau * TAB_GEL_MS);
        return [s.opacity, s.shadowZ, s.contentScale, s.rect.x, s.rect.y, s.rect.w, s.rect.h];
      });
    };
    assert.deepEqual(runAt(1000), runAt(987654.25));
  });

  test('determinism: two identical runs produce identical channel streams', () => {
    const run = () => {
      const { gel } = makeGel();
      gel.begin('tab-a', CELL, 8);
      const out = [];
      for (let k = 0; k <= 10; k++) out.push(gel.sheetsAt(1000 + (k * TAB_GEL_MS) / 10));
      return JSON.stringify(out);
    };
    assert.equal(run(), run());
  });
});
