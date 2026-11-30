// src/layout/skin-session.test.mjs — the L4 conductor. MATRIX AT WRITE TIME:
// CAPTURE PAIRING {press→arm · tap→cancel · grab→confirmDrag · settle→release(hysteresis) ·
// calm-grab→release (paired, never armed) · dispose→release} · CLIENT ORDER {arm at first
// mint → frames → (last leaves) empty frame → REST_DISARM_MS → disarm THEN poolFlush; re-grab
// inside the window cancels (no flush, no double-arm); re-grab AFTER it re-arms} · FRAMES
// {band-only, NEVER tex, ring = Float32Array 2·RING_N, merges [], lookup catmull, dpr from
// viewport(), colors alpha fade-in, lens scales with fade, shadowZ ramps, δ≠0 under pointer
// lag} · REST FOLLOW {trackedRect → setRest (grabbed only); null ignored; cancel → restRectOf;
// settleCommitted mid-settle retargets} · DROP {refused drop (no commit) still settles} ·
// « CALME » {entry-time: zero frames, zero arm; mid-drag flip: snap-drop, next frame empty} ·
// LIFECYCLE {full ride grabbed→settling→fading→gone; re-grab mid-settle resumes (no new
// entry); machine reused across grabs; multi-entry back-to-front = insertion order} ·
// {contentChanged forwards dirty; onDeviceLost bumps every known pane} · {dispose mid-drag:
// loop dead, timers clean, captures released}.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createSkinSession, REST_DISARM_MS, BAND_CSS, TRACK_LAG_MAX_CSS, SASH_KEY_PREFIX } from './skin-session.ts';
import { createTabGel } from './tab-gel.ts';
import { RING_N, DEFAULT_LENS_PX, planFrame } from './skin-renderer.ts';
import { createCaptureController } from './capture-replay.ts';
import { createContextBus } from './context-bus.ts';

/** THE well-formedness oracle: every frame the session emits must be ACCEPTED by the real
 *  sealed planFrame (the compositor executes exactly this — a refused frame is dropped WHOLE
 *  worker-side). The seal pass-1 finding: a fake client validates nothing; the sealed consumer
 *  is the only truth. */
const assertPlanFrameAccepts = (frame, label) => {
  try {
    planFrame(frame, () => null);                  // no station textures in band-only v0
  } catch (err) {
    assert.fail(`${label}: the sealed planFrame REFUSED an emitted frame — ${err.message}`);
  }
};

// ── fakes (local per-file, repo style) ────────────────────────────────────────────────────────

function fakeTimers() {
  let now = 1000;
  let seq = 0;
  const live = new Map();
  return {
    now: () => now,
    setTimeout(cb, ms) { const id = ++seq; live.set(id, { at: now + ms, cb }); return id; },
    clearTimeout(id) { live.delete(id); },
    advance(ms) {
      const target = now + ms;
      for (;;) {
        let next = null;
        for (const [id, t] of live) if (t.at <= target && (next === null || t.at < next.t.at)) next = { id, t };
        if (next === null) break;
        now = next.t.at; live.delete(next.id); next.t.cb();
      }
      now = target;
    },
    liveCount: () => live.size,
  };
}

function fakeFrames() {
  let cb = null;
  return {
    frames: { queue(fn) { cb = fn; return () => { cb = null; }; } },
    flush() { const f = cb; cb = null; if (f !== null) f(0); },
    pending: () => cb !== null,
  };
}

function fakeClient() {
  const log = [];
  const frames = [];
  return {
    log, frames,
    arm() { log.push('arm'); },
    disarm() { log.push('disarm'); },
    poolFlush() { log.push('poolFlush'); },
    postFrame(f) { frames.push(f); },
  };
}

function fakePool(timers) {
  const entries = new Map();
  return {
    hold(key, make, dispose) {
      const e = entries.get(key);
      if (e) { if (e.timer !== null) { timers.clearTimeout(e.timer); e.timer = null; } return e.value; }
      const value = make();
      entries.set(key, { value, dispose, timer: null });
      return value;
    },
    release(key, afterMs) {
      const e = entries.get(key);
      if (!e) return;
      if (e.timer !== null) timers.clearTimeout(e.timer);
      e.timer = timers.setTimeout(() => { entries.delete(key); e.dispose(e.value); }, afterMs);
    },
    has: (key) => entries.has(key),
    flush() { for (const [k, e] of entries) { if (e.timer !== null) timers.clearTimeout(e.timer); entries.delete(k); e.dispose(e.value); } },
  };
}

/** auto-resolving raster host (the controller behaviors under test are pairing, not flights). */
function autoRaster() {
  let n = 0;
  return {
    rasterize: (_req, _signal) => Promise.resolve({ texId: ++n }),
    dispose() {},
  };
}

/** spy AROUND the real sealed controller: real behavior + call observability. */
function spyCapture(real, calls) {
  return {
    arm(p, fn) { calls.push(['arm', p]); real.arm(p, fn); },
    cancel(p) { calls.push(['cancel', p]); real.cancel(p); },
    confirmDrag(p) { calls.push(['confirm', p]); real.confirmDrag(p); },
    notifyContentChanged(p, d) { calls.push(['notify', p, d ?? null]); real.notifyContentChanged(p, d); },
    release(p, after) { calls.push(['release', p]); real.release(p, after); },
  };
}

const snapOf = (wDev, hDev) => ({ wDev, hDev, dpr: 1, ops: [], boxes: [], violations: [] });
const R = (x, y, w, h) => ({ x, y, w, h });

function harness({ busInit = { reducedMotion: false }, quality, gel, seamRectOf } = {}) {
  const timers = fakeTimers();
  const fr = fakeFrames();
  const client = fakeClient();
  const capCalls = [];
  const errors = [];
  const real = createCaptureController({
    pool: fakePool(timers), raster: autoRaster(), timers, now: timers.now,
    onError: (e, w) => errors.push([String(e), w]),
  });
  const bus = createContextBus(busInit);
  const rests = new Map();
  const vp = { cw: 800, ch: 600, dpr: 2 };
  const capture = spyCapture(real, capCalls);
  const gelPort = typeof gel === 'function' ? gel({ capture, real, timers }) : gel;
  const session = createSkinSession({
    client, capture, frames: fr.frames, timers, bus,
    now: timers.now, onError: (e, w) => errors.push([String(e), w]),
    snapshotOf: () => snapOf(400, 240),
    restRectOf: (id) => rests.get(id) ?? null,
    viewport: () => vp,
    quality,
    ...(gelPort !== undefined ? { gel: gelPort } : {}),
    ...(seamRectOf !== undefined ? { seamRectOf } : {}),
  });
  // one animation step: advance the clock, then run the queued tick
  const step = (ms = 16) => { timers.advance(ms); fr.flush(); };
  const rideOut = (maxSteps = 400) => { let k = 0; while (fr.pending() && k++ < maxSteps) step(); return k; };
  return { session, client, capCalls, errors, bus, timers, fr, rests, vp, step, rideOut, gel: gelPort };
}

const FLOAT = R(500, 400, 200, 120);

describe('skin-session — capture pairing (§5.4 cycle, real sealed controller)', () => {
  test('press arms; tap aborts (cancel); grab confirms; the settle releases', () => {
    const h = harness();
    h.session.press('p1');
    h.session.pressAbort('p1');
    assert.deepStrictEqual(h.capCalls, [['arm', 'p1'], ['cancel', 'p1']], 'the tap edge pairs the arm');

    h.session.press('p1');
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    assert.deepStrictEqual(h.capCalls.slice(2), [['arm', 'p1'], ['confirm', 'p1']], 'grab = confirmDrag (load-bearing)');
    h.session.drop('p1');
    h.rideOut();
    assert.ok(h.capCalls.some(([k, p]) => k === 'release' && p === 'p1'), 'the finished pane released its capture');
    assert.deepStrictEqual(h.errors, []);
  });

  test('« Calme » at grab: capture PAIRED (release), compositor never armed, zero frames', () => {
    const h = harness({ busInit: { reducedMotion: true } });
    h.session.press('p1');
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    assert.deepStrictEqual(h.capCalls, [['arm', 'p1'], ['release', 'p1']], 'the calm grab pairs the speculative arm');
    assert.strictEqual(h.session.liveCount(), 0, 'no live entry minted');
    assert.deepStrictEqual(h.client.log, [], 'compositor untouched');
    assert.strictEqual(h.fr.pending(), false, 'no loop');
  });
});

describe('skin-session — client order (arm → frames → empty → disarm+poolFlush, I-LM3 rest-zero)', () => {
  test('the full ride pins the message order and the rest-zero tail', () => {
    const h = harness();
    h.session.press('p1');
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    assert.deepStrictEqual(h.client.log, ['arm'], 'armed at the first mint');
    h.step(); h.step();
    assert.ok(h.client.frames.length >= 2, 'frames flow while grabbed');
    h.session.drop('p1');
    h.rideOut();
    const last = h.client.frames.at(-1);
    assert.deepStrictEqual(last.panes, [], 'the LAST frame is the eraser (the band never freezes on screen)');
    assert.deepStrictEqual(h.client.log, ['arm'], 'no disarm yet — the hysteresis window is open');
    h.timers.advance(REST_DISARM_MS + 1);
    assert.deepStrictEqual(h.client.log, ['arm', 'disarm', 'poolFlush'], 'disarm THEN poolFlush at rest');
  });

  test('re-grab INSIDE the disarm window cancels it: no flush, no double-arm', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.drop('p1');
    h.rideOut();
    h.timers.advance(REST_DISARM_MS / 2);
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.timers.advance(REST_DISARM_MS * 2);
    assert.deepStrictEqual(h.client.log, ['arm'], 'ONE arm, zero disarm/flush — the window died');
    assert.strictEqual(h.session.isArmed(), true);
  });

  test('a STALE rest-timer never double-disarms: re-grab cancels it, the snap re-arms cleanly', () => {
    // The killing interleave: timer T1 armed at rest → re-grab 100 ms before it fires (T1 MUST
    // die here) → calm-flip snap-drops instantly → timer T2 armed. A surviving T1 fires into
    // the now-empty session (disarm+flush #1), then T2 fires (disarm+flush #2) — the log would
    // read [arm, disarm, poolFlush, disarm, poolFlush].
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.drop('p1');
    h.rideOut();                                   // T1 armed
    h.timers.advance(REST_DISARM_MS - 100);
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);   // must CANCEL T1
    h.bus.set('reducedMotion', true);              // snap → empty → T2 armed
    h.timers.advance(REST_DISARM_MS * 3);
    assert.deepStrictEqual(h.client.log, ['arm', 'disarm', 'poolFlush'],
      'exactly ONE disarm+flush — a stale timer must never fire into a later rest window');
    h.bus.set('reducedMotion', false);
  });

  test('re-grab AFTER the window re-arms (configure is cheap §16)', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.drop('p1');
    h.rideOut();
    h.timers.advance(REST_DISARM_MS + 1);
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    assert.deepStrictEqual(h.client.log, ['arm', 'disarm', 'poolFlush', 'arm'], 'a fresh arm after rest');
  });
});

describe('skin-session — frame well-formedness (band-only v0)', () => {
  test('frames are band-mode, NEVER tex, ring 2·RING_N, catmull, merges [], viewport dpr', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.step();
    const f = h.client.frames.at(-1);
    assert.deepStrictEqual([f.cw, f.ch, f.dpr, f.lookup], [800, 600, 2, 'catmull']);
    assert.deepStrictEqual(f.merges, []);
    assert.strictEqual(f.panes.length, 1);
    const p = f.panes[0];
    assert.strictEqual(p.mode, 'band');
    assert.strictEqual(p.tex, undefined, 'band NEVER carries tex (double-paint forbidden by type)');
    assert.ok(p.ring instanceof Float32Array && p.ring.length === 2 * RING_N);
    assert.strictEqual(p.band, BAND_CSS);
    assert.deepStrictEqual(p.rect, FLOAT);
  });

  test('fade-in: colors alpha and lens SCALE UP over the first frames; shadowZ ramps', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.step(16);
    const early = h.client.frames.at(-1).panes[0];
    h.step(160);                                   // past FADE_IN_MS and SHADOW_RAMP_MS
    const late = h.client.frames.at(-1).panes[0];
    assert.ok(early.colors.rim[3] < late.colors.rim[3], 'rim alpha ramps in');
    assert.ok(early.lens < late.lens && late.lens === DEFAULT_LENS_PX, 'lens rides the fade to its default');
    assert.ok(early.shadowZ < late.shadowZ && late.shadowZ === 1, 'shadow lifts to full while grabbed');
  });

  test('§5.4 frame 1: a grab WITHOUT movement leaves the ring UNDISTORTED (δ ≈ 0 everywhere)', () => {
    // The pin law: pinned verts sit at pointer + (rest[g] − rest[anchor]) — with the anchor at
    // the grip's nearest vertex and zero motion, every pin lands ON its rest. A shifted anchor
    // (off-by-one) or a wrong offset base bends the band the instant you touch a pane.
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.step(1);
    const ring = h.client.frames.at(-1).panes[0].ring;
    for (let i = 0; i < RING_N; i++) {
      assert.ok(Math.abs(ring[2 * i]) < 1e-6, `δ[${i}] = ${ring[2 * i]} — the untouched grab must not deform`);
    }
  });

  test('pointer lag bends the ring: δ ≠ 0 while the rest chases the pointer', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.pointer(660, 445);
    h.session.trackedRect('p1', R(560, 440, 200, 120));
    h.step(); h.step();
    const p = h.client.frames.at(-1).panes[0];
    assert.ok([...p.ring].some((v) => v !== 0), 'free vertices lag the moving rest = the jelly');
    assert.deepStrictEqual(p.rect, R(560, 440, 200, 120), 'the pane rect IS the tracked rest');
  });
});

describe('skin-session — rest follow / settle targets', () => {
  test('trackedRect(null) is ignored (the post-session clear must not disturb the settle)', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.trackedRect('p1', R(560, 440, 200, 120));
    h.session.drop('p1');                          // settling toward 560,440
    h.session.trackedRect('p1', null);             // the tee clear (lands after drop)
    h.step();
    assert.deepStrictEqual(h.client.frames.at(-1).panes[0].rect, R(560, 440, 200, 120), 'rest unchanged');
  });

  test('cancel retargets the ring HOME (restRectOf) before the settle', () => {
    const h = harness();
    h.rests.set('p1', { rect: FLOAT, radius: 10 });
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.trackedRect('p1', R(100, 100, 200, 120));
    h.session.cancel('p1');
    h.step();
    assert.deepStrictEqual(h.client.frames.at(-1).panes[0].rect, FLOAT, 'the band settles toward the STORE rect');
  });

  test('settleCommitted retargets MID-SETTLE (drop first, commit one drain later)', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.trackedRect('p1', R(560, 440, 200, 120));
    h.session.drop('p1');
    h.session.settleCommitted('p1', R(564, 444, 200, 120), 10);
    h.step();
    assert.deepStrictEqual(h.client.frames.at(-1).panes[0].rect, R(564, 444, 200, 120), 'the commit rect wins');
    h.rideOut();
    assert.strictEqual(h.session.liveCount(), 0, 'the retargeted settle still completes');
  });

  test('a REFUSED drop (no commit ever) still settles and reaches rest-zero', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.drop('p1');
    h.rideOut();
    h.timers.advance(REST_DISARM_MS + 1);
    assert.deepStrictEqual(h.client.log, ['arm', 'disarm', 'poolFlush']);
  });
});

describe('skin-session — « Calme » mid-drag + lifecycle', () => {
  test('reducedMotion flip mid-drag snap-drops: the next frame is empty, zero settle animation', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.step();
    assert.strictEqual(h.client.frames.at(-1).panes.length, 1);
    h.bus.set('reducedMotion', true);              // the machine's requires line evicts liquid
    assert.strictEqual(h.session.liveCount(), 0, 'snap-dropped in the same drain');
    h.step();
    assert.deepStrictEqual(h.client.frames.at(-1).panes, [], 'eraser frame, no closed-form ride');
    assert.ok(h.capCalls.some(([k, p]) => k === 'release' && p === 'p1'), 'capture paired');
  });

  test('re-grab mid-settle resumes the SAME entry (no pop): still one pane, phase back to grabbed', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.drop('p1');
    h.step(); h.step();
    assert.strictEqual(h.session.liveCount(), 1, 'mid-settle');
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.step();
    assert.strictEqual(h.session.liveCount(), 1, 're-grab reuses the entry');
    h.session.pointer(700, 500);
    h.session.trackedRect('p1', R(600, 460, 200, 120));
    h.step();
    assert.deepStrictEqual(h.client.frames.at(-1).panes[0].rect, R(600, 460, 200, 120), 'live again');
  });

  test('re-grab mid-FADE resumes from the FADED alpha — no pop back to full (§5.4 continuity)', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.step(200);                                   // fade-in complete → alpha at full
    const full = h.client.frames.at(-1).panes[0].colors.rim[3];
    h.session.drop('p1');
    // ride INTO the fading phase and catch a genuinely faded alpha
    let faded = null;
    for (let k = 0; k < 400 && h.fr.pending(); k++) {
      h.step();
      const panes = h.client.frames.at(-1).panes;
      if (panes.length === 1 && panes[0].colors.rim[3] < 0.6 * full) { faded = panes[0].colors.rim[3]; break; }
    }
    assert.ok(faded !== null && faded > 0, `caught a mid-fade alpha (${faded})`);
    const shadowBefore = h.client.frames.at(-1).panes[0].shadowZ;   // ~0: the settle decayed it
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.step(1);
    const pane = h.client.frames.at(-1).panes[0];
    assert.ok(pane.colors.rim[3] < faded + 0.05 * full,
      `alpha resumed near ${faded}, got ${pane.colors.rim[3]} — a jump to full (${full}) is the pop`);
    // the SHADOW must resume from ITS on-screen value too (separate anchor, separate scale):
    // a grabbedAt-shared anchor slams shadowZ 0 → ~0.47 in one frame — the whole drop shadow
    // (α/offset/σ) pops past the SHADOW_FADE_IN_Z ramp that exists to prevent exactly that.
    assert.ok(pane.shadowZ < shadowBefore + 0.08,
      `shadowZ resumed near ${shadowBefore}, got ${pane.shadowZ} — the shadow pop`);
  });

  test('multi-entry: a grab DURING another settle paints both, back-to-front = insertion order', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.drop('p1');                          // p1 settling
    h.session.grab('p2', 100, 105, 'floating', R(50, 80, 180, 100), 8);
    h.step();
    const panes = h.client.frames.at(-1).panes;
    assert.deepStrictEqual(panes.map((p) => p.paneId), ['p1', 'p2'], 'the settling pane paints under the grabbed one');
    h.session.drop('p2');
    h.rideOut();
    h.timers.advance(REST_DISARM_MS + 1);
    assert.deepStrictEqual(h.client.log, ['arm', 'disarm', 'poolFlush'], 'ONE arm across both — rest-zero after the last');
  });

  test('the full ride ends: grabbed → settling → fading (band alpha → 0) → gone', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.step(200);                                   // fade-in complete
    h.session.drop('p1');
    let sawFading = false;
    for (let k = 0; k < 400 && h.fr.pending(); k++) {
      h.step();
      const panes = h.client.frames.at(-1).panes;
      if (panes.length === 1 && panes[0].colors.rim[3] > 0 && panes[0].colors.rim[3] < 0.999 * 0.85) sawFading = true;
    }
    assert.strictEqual(h.session.liveCount(), 0, 'the entry left');
    assert.ok(sawFading, 'the band FADED (alpha strictly between 0 and full) before leaving');
    assert.deepStrictEqual(h.client.frames.at(-1).panes, [], 'eraser frame closed the ride');
  });
});

describe('skin-session — seams and teardown', () => {
  test('contentChanged forwards (dirty and dirtyless); onDeviceLost bumps EVERY known pane', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.contentChanged('p1', { x: 0, y: 0, w: 10, h: 10 });
    h.session.contentChanged('p1');
    assert.deepStrictEqual(h.capCalls.filter(([k]) => k === 'notify').map(([, p, d]) => [p, d === null ? null : 'rect']),
      [['p1', 'rect'], ['p1', null]]);
    h.session.grab('p2', 100, 105, 'floating', R(50, 80, 180, 100), 8);
    h.session.onDeviceLost();
    const bumped = h.capCalls.filter(([k, , d]) => k === 'notify' && d === null).map(([, p]) => p);
    assert.deepStrictEqual(bumped.sort(), ['p1', 'p1', 'p2'], 'both panes bumped (p1 once from earlier)');
  });

  test('dispose mid-drag: loop dead, rest timer cleared, captures released, all no-ops after', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.step();
    h.session.dispose();
    assert.ok(h.capCalls.some(([k, p]) => k === 'release' && p === 'p1'), 'the live capture was released');
    const frameCount = h.client.frames.length;
    h.step(); h.step();
    assert.strictEqual(h.client.frames.length, frameCount, 'the loop is dead');
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    assert.strictEqual(h.session.liveCount(), 0, 'a disposed session mints nothing');
    h.session.dispose();                           // idempotent
    h.timers.advance(REST_DISARM_MS * 3);
    assert.ok(!h.client.log.includes('disarm'), 'no zombie disarm from a cleared timer');
    assert.deepStrictEqual(h.errors, []);
  });

  test('machines are REUSED across grabs of the same pane (state carries: floating)', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.drop('p1');
    h.rideOut();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    assert.strictEqual(h.session.liveCount(), 1, 'the second grab lives (GRAB legal from floating)');
    assert.deepStrictEqual(h.errors, []);
  });
});

// ── Edge / corner matrix (rock-solid pass) ────────────────────────────────────────────────────

describe('skin-session — edge/corner matrix', () => {
  test('single-driver defense: a grab landing while ANOTHER pane is grabbed settles the old one', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.grab('p2', 100, 105, 'floating', R(50, 80, 180, 100), 8);   // no drop for p1
    h.step();
    const panes = h.client.frames.at(-1).panes.map((p) => p.paneId);
    assert.deepStrictEqual(panes, ['p1', 'p2'], 'p1 still paints (settling), p2 on top');
    h.session.drop('p2');
    h.rideOut();
    assert.strictEqual(h.session.liveCount(), 0, 'NO orphan frozen band — p1 settled through its machine');
    assert.deepStrictEqual(h.errors, []);
  });

  test('non-finite inputs are refused at the boundary (the worker gates would reject NaN frames)', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', R(NaN, 400, 200, 120), 10);
    assert.strictEqual(h.session.liveCount(), 0, 'NaN rect refuses the mint');
    assert.deepStrictEqual(h.capCalls.at(-1), ['cancel', 'p1'], 'the speculative capture is PAIRED on refusal');

    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.trackedRect('p1', R(100, Infinity, 200, 120));
    h.session.pointer(NaN, 300);
    h.session.settleCommitted('p1', R(0, 0, NaN, 120), 10);
    h.step();
    const p = h.client.frames.at(-1).panes[0];
    assert.deepStrictEqual(p.rect, FLOAT, 'corrupt rects never displaced the rest');
    assert.ok([...p.ring].every(Number.isFinite), 'the packed ring stays finite');
    assert.deepStrictEqual(h.errors, []);
  });

  test('degenerate geometry: zero-area rects are REFUSED at every ingress (the sealed planFrame rejects them)', () => {
    const h = harness();
    // grab: refused + the speculative capture paired
    h.session.press('pz');
    h.session.grab('pz', 0, 0, 'floating', R(10, 10, 0, 0), 10);
    assert.strictEqual(h.session.liveCount(), 0, 'a zero-area grab never mints');
    assert.deepStrictEqual(h.capCalls.at(-1), ['cancel', 'pz'], 'the press arm is paired on refusal');
    // oversized radius stays LEGAL (clamped by the shared formula — a valid stadium)
    h.session.grab('pr', 100, 100, 'floating', R(50, 50, 200, 120), 500);
    // trackedRect / settleCommitted: a collapse to w=0 mid-drag never displaces the rest
    h.session.trackedRect('pr', R(60, 60, 0, 120));
    h.session.settleCommitted('pr', R(60, 60, 200, 0), 10);
    h.step();
    const p = h.client.frames.at(-1).panes[0];
    assert.deepStrictEqual(p.rect, R(50, 50, 200, 120), 'the last VALID rect holds');
    assertPlanFrameAccepts(h.client.frames.at(-1), 'degenerate-ingress frame');
    // cancel with a degenerate HOME rect: the guard skips the retarget, the settle still runs
    h.rests.set('pr', { rect: R(0, 0, 0, 0), radius: 10 });
    h.session.cancel('pr');
    h.rideOut();
    assert.strictEqual(h.session.liveCount(), 0);
    assert.deepStrictEqual(h.errors, []);
  });

  test('« Calme » flipping ON mid-SETTLE and mid-FADE silences the leftover animation too', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.drop('p1');
    h.step(); h.step();                            // settling (liquid already exited — no requires covers it)
    assert.strictEqual(h.session.liveCount(), 1);
    h.bus.set('reducedMotion', true);
    assert.strictEqual(h.session.liveCount(), 0, 'the session-level subscription snapped the settler');
    h.step();
    assert.deepStrictEqual(h.client.frames.at(-1).panes, [], 'eraser frame');
    assert.deepStrictEqual(h.errors, []);
  });

  test('a HUGE frame gap (background tab) converges without NaN and still reaches rest-zero', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.pointer(700, 500);
    h.step(5000);                                  // rAF starvation: one 5-second tick
    assert.ok([...h.client.frames.at(-1).panes[0].ring].every(Number.isFinite), 'anti-death-spiral holds');
    h.session.drop('p1');
    h.step(5000);                                  // the closed form is a time FUNCTION — instantly settled+faded
    h.rideOut();
    h.timers.advance(REST_DISARM_MS + 1);
    assert.deepStrictEqual(h.client.log, ['arm', 'disarm', 'poolFlush']);
    assert.deepStrictEqual(h.errors, []);
  });

  test('viewport changes mid-drag ride the NEXT frame (resize/dpr-flip during a gesture)', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.step();
    h.vp.cw = 1200; h.vp.dpr = 1;
    h.step();
    const f = h.client.frames.at(-1);
    assert.deepStrictEqual([f.cw, f.dpr], [1200, 1], 'the frame reads the live viewport');
  });

  test('re-grab of a SETTLING pane repaints it ON TOP (insertion-order z)', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.drop('p1');                          // p1 settling
    h.session.grab('p2', 100, 105, 'floating', R(50, 80, 180, 100), 8);
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);   // re-grab p1 (defense settles p2)
    h.step();
    const ids = h.client.frames.at(-1).panes.map((p) => p.paneId);
    assert.deepStrictEqual(ids, ['p2', 'p1'], 'p1 re-inserted at the tail = painted last = on top');
  });

  test('cancel with NO home rect (restRectOf null) settles toward the current rest, no throw', () => {
    const h = harness();                           // rests map deliberately empty
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.trackedRect('p1', R(300, 300, 200, 120));
    h.session.cancel('p1');
    h.step();
    assert.deepStrictEqual(h.client.frames.at(-1).panes[0].rect, R(300, 300, 200, 120));
    h.rideOut();
    assert.strictEqual(h.session.liveCount(), 0);
  });

  test("grab with rest 'solid' (the future dock-move) lives and settles like a float grab", () => {
    const h = harness();
    h.rests.set('d1', { rect: R(0, 0, 400, 300), radius: 0 });
    h.session.grab('d1', 200, 5, 'solid', R(0, 0, 400, 300), 0);
    assert.strictEqual(h.session.liveCount(), 1);
    h.session.cancel('d1');
    h.rideOut();
    assert.strictEqual(h.session.liveCount(), 0);
    assert.deepStrictEqual(h.errors, []);
  });

  test('unknown-pane drop / cancel / settleCommitted / pointer are inert no-ops', () => {
    const h = harness();
    h.session.drop('ghost');
    h.session.cancel('ghost');
    h.session.settleCommitted('ghost', FLOAT, 10);
    h.session.pointer(10, 10);
    assert.strictEqual(h.session.liveCount(), 0);
    assert.deepStrictEqual(h.client.log, []);
    assert.deepStrictEqual(h.errors, []);
  });
});

// ── Arrival jelly (§7 — settleIn at an undock birth) ──────────────────────────────────────────

describe('skin-session — settleIn (the undock arrival jelly)', () => {
  test('a born pane settles IN: settling from frame 1, ring excited, fades in, reaches rest-zero', () => {
    const h = harness();
    h.session.settleIn('born', FLOAT, 10, 800, -300);
    assert.strictEqual(h.session.liveCount(), 1);
    assert.deepStrictEqual(h.client.log, ['arm'], 'the birth arms the compositor');
    h.step(); h.step();
    const p = h.client.frames.at(-1).panes[0];
    assert.deepStrictEqual(p.rect, FLOAT, 'the ring rests AT the committed rect');
    assert.ok([...p.ring].some((v) => v !== 0), 'the impulse deformed the ring — the jelly is alive');
    assert.ok(p.shadowZ < 0.5, `a landing never reads as a LIFT (shadowZ ${p.shadowZ} stays low)`);
    h.rideOut();
    assert.strictEqual(h.session.liveCount(), 0, 'the jelly dies out on its own');
    h.timers.advance(REST_DISARM_MS + 1);
    assert.deepStrictEqual(h.client.log, ['arm', 'disarm', 'poolFlush'], 'rest-zero holds for births too');
    assert.deepStrictEqual(h.errors, []);
  });

  test('a GLIDELESS birth (button click, stale drop) is zero-frame: the pane just appears, posed', () => {
    const h = harness();
    h.session.settleIn('b', FLOAT, 10, 0, 0);      // no energy: excite of zeros never leaves rest
    assert.strictEqual(h.session.liveCount(), 0, 'no entry minted — §7 reserves the jelly for a real glide');
    assert.deepStrictEqual(h.client.log, [], 'no GPU arm/halo cycle per « + panneau » click');
    assert.strictEqual(h.fr.pending(), false, 'no loop');
    assert.deepStrictEqual(h.errors, []);
  });

  test('« Calme » birth is zero-frame; degenerate/duplicate/non-finite births are inert', () => {
    const calm = harness({ busInit: { reducedMotion: true } });
    calm.session.settleIn('b', FLOAT, 10, 500, 0);
    assert.strictEqual(calm.session.liveCount(), 0, 'the pane just appears, posed');
    assert.deepStrictEqual(calm.client.log, []);

    const h = harness();
    h.session.settleIn('b', R(0, 0, 0, 0), 10, 100, 0);       // degenerate rect
    h.session.settleIn('b', FLOAT, NaN, 100, 0);              // NaN radius
    h.session.settleIn('b', FLOAT, 10, Infinity, 0);          // non-finite velocity
    assert.strictEqual(h.session.liveCount(), 0, 'every invalid birth refused');
    h.session.grab('b', 600, 405, 'floating', FLOAT, 10);
    h.session.settleIn('b', FLOAT, 10, 100, 0);               // duplicate of a LIVE pane
    assert.strictEqual(h.session.liveCount(), 1, 're-entrant birth is noise, the live entry holds');
    const grabbedRing = h.client.frames.length;               // still driveable as a grab
    h.session.pointer(700, 500);
    h.step();
    assert.ok(h.client.frames.length > grabbedRing, 'the original grab session was not disturbed');
  });

  test('a violent throw is capped: the ring stays finite and the frame passes the sealed planFrame', () => {
    const h = harness();
    h.session.settleIn('b', FLOAT, 10, 1e9, -1e9);            // absurd glide velocity
    h.step(); h.step();
    const f = h.client.frames.at(-1);
    assert.ok([...f.panes[0].ring].every(Number.isFinite), 'the cap + substep clamp hold');
    assertPlanFrameAccepts(f, 'violent-birth frame');
    h.rideOut(800);
    assert.strictEqual(h.session.liveCount(), 0);
  });
});

// ── forget (close-pane: the ghost band + the machine-leak class) ──────────────────────────────

describe('skin-session — forget (a closed pane is GONE)', () => {
  test('forget mid-settle: eraser frame next tick, capture released, machine disposed', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.drop('p1');
    h.step();
    assert.strictEqual(h.session.liveCount(), 1, 'settling');
    assert.strictEqual(h.session.machineCount(), 1);
    h.session.forget('p1');
    assert.strictEqual(h.session.liveCount(), 0, 'no ghost band fading over the bare chart');
    assert.strictEqual(h.session.machineCount(), 0, 'the machine (and its bus subscription) died');
    h.step();
    assert.deepStrictEqual(h.client.frames.at(-1).panes, [], 'eraser frame');
    assert.ok(h.capCalls.some(([k, p]) => k === 'release' && p === 'p1'), 'capture paired');
    h.bus.set('reducedMotion', true);              // the leaked-subscription class: nothing to violate
    h.bus.set('reducedMotion', false);
    assert.deepStrictEqual(h.errors, []);
  });

  test('a forgotten pane can be REBORN: the next grab mints a fresh machine and lives', () => {
    const h = harness();
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.forget('p1');                        // closed mid-grab
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    assert.strictEqual(h.session.liveCount(), 1, 'a fresh machine accepted the GRAB');
    assert.strictEqual(h.session.machineCount(), 1);
    h.session.drop('p1');
    h.rideOut();
    assert.deepStrictEqual(h.errors, []);
  });

  test('forget of an unknown pane is inert; grab-close cycles never accumulate machines', () => {
    const h = harness();
    h.session.forget('ghost');
    assert.strictEqual(h.session.machineCount(), 0);
    for (let k = 0; k < 5; k++) {
      h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
      h.session.forget('p1');                      // the pass-2 leak scenario, ×5
    }
    assert.strictEqual(h.session.machineCount(), 0, 'zero machines after 5 grab-close cycles');
    assert.strictEqual(h.session.liveCount(), 0);
    assert.deepStrictEqual(h.errors, []);
  });
});

// ── Seeded fuzz — structural invariants under arbitrary interleaving ──────────────────────────

describe('skin-session — seeded fuzz', () => {
  test('40 seeds × 80 actions: no throw, finite frames, arm/disarm strict alternation, zero leaks', () => {
    for (let seed = 1; seed <= 40; seed++) {
      let s = seed >>> 0;
      const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0), s / 2 ** 32);
      const h = harness();
      const panes = ['a', 'b', 'c'];
      // ~12% DEGENERATE rects (zero/negative extents) ride the stream: the ingress gates must
      // hold and the sealed-planFrame oracle below must never see one leak into a frame.
      const rectOf = () => (rnd() < 0.12
        ? R(rnd() * 600, rnd() * 400, rnd() < 0.5 ? 0 : -20, rnd() < 0.5 ? 0 : 90)
        : R(rnd() * 600, rnd() * 400, 120 + rnd() * 200, 90 + rnd() * 140));
      for (let step = 0; step < 80; step++) {
        const p = panes[Math.floor(rnd() * panes.length)];
        const r = rnd();
        if (r < 0.12) h.session.press(p);
        else if (r < 0.2) h.session.pressAbort(p);
        else if (r < 0.38) h.session.grab(p, rnd() * 800, rnd() * 600, rnd() < 0.8 ? 'floating' : 'solid', rectOf(), rnd() * 20);
        else if (r < 0.5) h.session.pointer(rnd() * 800, rnd() * 600);
        else if (r < 0.6) h.session.trackedRect(p, rnd() < 0.15 ? null : rectOf());
        else if (r < 0.7) h.session.drop(p);
        else if (r < 0.76) h.session.cancel(p);
        else if (r < 0.8) h.session.settleCommitted(p, rectOf(), rnd() * 15);
        else if (r < 0.84) h.session.settleIn(p, rectOf(), rnd() * 15, (rnd() - 0.5) * 3000, (rnd() - 0.5) * 3000);
        else if (r < 0.9) h.step(1 + rnd() * 60);
        else if (r < 0.96) h.timers.advance(rnd() * 300);
        else h.bus.set('reducedMotion', rnd() < 0.5);
        for (const f of h.client.frames.splice(0)) {
          assert.ok(f.panes.length <= 3, `seed ${seed}: pane overflow`);
          for (const pane of f.panes) {
            assert.ok([...pane.ring].every(Number.isFinite), `seed ${seed}: NaN escaped into a ring`);
            assert.strictEqual(pane.tex, undefined, `seed ${seed}: band frame grew a tex`);
          }
          assertPlanFrameAccepts(f, `seed ${seed}`);   // THE oracle: the sealed consumer accepts every frame
        }
      }
      h.bus.set('reducedMotion', false);
      for (const p of panes) h.session.drop(p);
      h.rideOut(800);
      h.timers.advance(REST_DISARM_MS + 2000);     // rest window + station hysteresis drain
      assert.strictEqual(h.session.liveCount(), 0, `seed ${seed}: entries leaked`);
      assert.strictEqual(h.timers.liveCount(), 0, `seed ${seed}: timers leaked`);
      const log = h.client.log;
      let armedNow = false;
      for (const ev of log) {
        if (ev === 'arm') { assert.strictEqual(armedNow, false, `seed ${seed}: double arm`); armedNow = true; }
        else if (ev === 'disarm') { assert.strictEqual(armedNow, true, `seed ${seed}: orphan disarm`); armedNow = false; }
      }
      assert.strictEqual(armedNow, false, `seed ${seed}: left armed at rest`);
      assert.deepStrictEqual(h.errors, [], `seed ${seed}: sink errors`);
      h.session.dispose();
    }
  });
});

// ── L5-G2: the governed knobs (SkinQualityPort — §16.1 producers READ per built frame) ────────
describe('quality port (L5-G2)', () => {
  test('port ABSENT: frames carry the locked full-liquid defaults (catmull + live shadow)', () => {
    const h = harness();
    h.session.grab('a', 550, 460, 'floating', FLOAT, 10);
    for (let i = 0; i < 12; i++) h.step();         // deep into fade + shadow ramps
    const f = h.client.frames.at(-1);
    assert.equal(f.lookup, 'catmull');
    assert.ok(f.panes[0].shadowZ > 0);
    assertPlanFrameAccepts(f, 'defaults');
  });

  test('governed lookup lands on every posted frame', () => {
    const h = harness({ quality: { effects: () => ({ lookup: 'linear', shadowInGesture: true, allowGrade2b: true }) } });
    h.session.grab('a', 550, 460, 'floating', FLOAT, 10);
    h.step();
    assert.equal(h.client.frames.at(-1).lookup, 'linear');
    assertPlanFrameAccepts(h.client.frames.at(-1), 'linear lookup');
  });

  test('shadowInGesture=false masks shadowZ to 0 — and ONLY the shadow (lens/colors live)', () => {
    const h = harness({ quality: { effects: () => ({ lookup: 'catmull', shadowInGesture: false, allowGrade2b: true }) } });
    h.session.grab('a', 550, 460, 'floating', FLOAT, 10);
    for (let i = 0; i < 12; i++) h.step();
    const f = h.client.frames.at(-1);
    assert.equal(f.panes[0].shadowZ, 0);
    assert.ok(f.panes[0].lens > 0);
    assert.ok(f.panes[0].colors.rim[3] > 0);
    assertPlanFrameAccepts(f, 'masked shadow');
  });

  test('the port is read per TICK: flipping the governor flips the very next frame', () => {
    let fx = { lookup: 'catmull', shadowInGesture: true, allowGrade2b: true };
    const h = harness({ quality: { effects: () => fx } });
    h.session.grab('a', 550, 460, 'floating', FLOAT, 10);
    h.step();
    assert.equal(h.client.frames.at(-1).lookup, 'catmull');
    fx = { lookup: 'linear', shadowInGesture: true, allowGrade2b: true };
    h.step();
    assert.equal(h.client.frames.at(-1).lookup, 'linear');   // no caching between ticks
  });

  test('S3: allowGrade2b=false runs the maskGrade2b sweep on every posted frame (identity today — no session pane carries backdrop; the exported helper owns the strip matrix)', () => {
    const h = harness({ quality: { effects: () => ({ lookup: 'catmull', shadowInGesture: true, allowGrade2b: false }) } });
    h.session.grab('a', 550, 460, 'floating', FLOAT, 10);
    h.step();
    const f = h.client.frames.at(-1);
    assert.ok(f.panes.length > 0, 'rung-1 frames still post');
    assert.ok(f.panes.every((p2) => p2.backdrop === undefined), 'nothing 2b survives the sweep');
    assertPlanFrameAccepts(f, 'rung-1 masked frame');
  });
});

// ── P4 tab depth-swap gel rider (S2) — session-side contract + REAL recipe integration ────────

const fakeGelPort = () => {
  const calls = [];
  let sheets = [];
  return {
    calls,
    setSheets(s) { sheets = s; },
    begin(paneId, rect, radius, overLive) { calls.push(['begin', paneId, rect, radius, overLive]); return true; },
    sheetsAt(t) { calls.push(['sheetsAt', t]); return sheets; },
    liveCount: () => sheets.length,
    snap(paneId) { calls.push(['snap', paneId]); sheets = sheets.filter((x) => x.paneId !== paneId); },
    snapAll() { calls.push(['snapAll']); sheets = []; },
  };
};

const SHEET = Object.freeze({
  paneId: 'tab-out', rect: R(96, 52, 576, 384), radius: 8,
  opacity: 0.5, shadowZ: 0.5, contentScale: 0.98, texId: null, overLive: false,
});

describe('skin-session — tab depth-swap gel rider (S2)', () => {
  test('tabSwap mints through the port and arms + loops; the sheet rides the frame FIRST as filled', () => {
    const h = harness({ gel: fakeGelPort() });
    h.gel.setSheets([SHEET]);
    h.session.tabSwap('tab-out', R(100, 50, 600, 400), 8);
    assert.deepStrictEqual(h.gel.calls[0], ['begin', 'tab-out', R(100, 50, 600, 400), 8, false], 'overLive defaults false through the port');
    assert.deepStrictEqual(h.client.log, ['arm'], 'afterMint armed the client');
    h.step();
    const frame = h.client.frames.at(-1);
    assert.equal(frame.panes.length, 1);
    const p = frame.panes[0];
    assert.equal(p.paneId, 'tab-out');
    assert.equal(p.mode, 'filled');
    assert.equal(p.band, BAND_CSS);
    assert.equal(p.opacity, 0.5);
    assert.equal(p.contentScale, 0.98);
    assert.equal(p.shadowZ, 0.5);
    assert.equal(p.tex, undefined, 'texId null ⇒ no tex (material-only, §5.4 not-ready)');
    assert.equal(p.ring.length, 2 * RING_N);
    assert.ok([...p.ring].every((v) => v === 0), 'a rigid sheet rides the zero rest ring');
    assertPlanFrameAccepts(frame, 'gel sheet frame');
  });

  test('a ready texId rides CompPane.tex; gesture entries paint AFTER the sheet (back-to-front)', () => {
    const h = harness({ gel: fakeGelPort() });
    h.gel.setSheets([{ ...SHEET, texId: 7 }]);
    h.session.tabSwap('tab-out', R(100, 50, 600, 400), 8);
    h.session.press('p1');
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.step();
    const frame = h.client.frames.at(-1);
    assert.deepStrictEqual(frame.panes.map((p) => p.paneId), ['tab-out', 'p1'], 'sheet first, gesture above');
    assert.equal(frame.panes[0].tex, 7);
    assert.equal(frame.panes[1].mode, 'band');
    assertPlanFrameAccepts(frame, 'gel + gesture frame');
  });

  test("I2b: tabSwap overLive rides the port and the sheet's pane carries backdrop:'chart' (the first real 2b producer)", () => {
    const h = harness({ gel: fakeGelPort(), quality: { effects: () => ({ lookup: 'catmull', shadowInGesture: true, allowGrade2b: true }) } });
    h.gel.setSheets([{ ...SHEET, overLive: true }]);
    h.session.tabSwap('tab-out', R(100, 50, 600, 400), 8, true);
    assert.deepStrictEqual(h.gel.calls[0], ['begin', 'tab-out', R(100, 50, 600, 400), 8, true], 'the flag reaches the gel verbatim');
    h.step();
    const p = h.client.frames.at(-1).panes[0];
    assert.equal(p.backdrop, 'chart', 'the sinking sheet frosts the redirected chart (§5.3)');
    assertPlanFrameAccepts(h.client.frames.at(-1), 'a chart-backdrop sheet frame');
    assert.equal(h.session.backdropFrames(), 1, 'the reachability probe counts the 2b frame (post-mask truth)');
  });

  test('I2b: rung 1 (allowGrade2b=false) STRIPS the sheet backdrop at frame-build — the governor owns 2b, the producer never checks it', () => {
    const h = harness({ gel: fakeGelPort(), quality: { effects: () => ({ lookup: 'catmull', shadowInGesture: true, allowGrade2b: false }) } });
    h.gel.setSheets([{ ...SHEET, overLive: true }]);
    h.session.tabSwap('tab-out', R(100, 50, 600, 400), 8, true);
    h.step();
    const p = h.client.frames.at(-1).panes[0];
    assert.equal(p.backdrop, undefined, 'maskGrade2b swept the produced backdrop');
    assert.equal(h.session.backdropFrames(), 0, 'the probe reports the MASKED truth, never producer intent');
  });

  test('I2b: overLive false (or absent) ⇒ a plain sheet, no backdrop even with the governor open', () => {
    const h = harness({ gel: fakeGelPort(), quality: { effects: () => ({ lookup: 'catmull', shadowInGesture: true, allowGrade2b: true }) } });
    h.gel.setSheets([SHEET]);
    h.session.tabSwap('tab-out', R(100, 50, 600, 400), 8);
    h.step();
    assert.equal(h.client.frames.at(-1).panes[0].backdrop, undefined);
  });

  test('« Calme » at tabSwap: no begin, no arm, no loop (the swap just happens, §12)', () => {
    const h = harness({ busInit: { reducedMotion: true }, gel: fakeGelPort() });
    h.session.tabSwap('tab-out', R(100, 50, 600, 400), 8);
    assert.deepStrictEqual(h.gel.calls, []);
    assert.deepStrictEqual(h.client.log, []);
    assert.strictEqual(h.fr.pending(), false);
  });

  test('« Calme » flip MID-gel snaps the sheets (snapAll) and the erase frame lands', () => {
    const h = harness({ gel: fakeGelPort() });
    h.gel.setSheets([SHEET]);
    h.session.tabSwap('tab-out', R(100, 50, 600, 400), 8);
    h.step();
    assert.equal(h.client.frames.at(-1).panes.length, 1);
    h.bus.set('reducedMotion', true);
    assert.ok(h.gel.calls.some(([op]) => op === 'snapAll'), 'the flip snapped the gel');
    h.step();
    assert.equal(h.client.frames.at(-1).panes.length, 0, 'erase frame');
    h.timers.advance(REST_DISARM_MS + 1);
    assert.deepStrictEqual(h.client.log, ['arm', 'disarm', 'poolFlush'], 'rest-zero tail');
  });

  test('a riding gel keeps the client ARMED past a finished gesture (no premature disarm)', () => {
    const h = harness({ gel: fakeGelPort() });
    h.gel.setSheets([SHEET]);                      // the gel stays alive for this whole test
    h.session.tabSwap('tab-out', R(100, 50, 600, 400), 8);
    h.session.press('p1');
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.drop('p1');
    let k = 0;
    while (h.session.liveCount() > 0 && k++ < 400) h.step();   // ride the gesture out fully
    assert.equal(h.session.liveCount(), 0, 'the gesture entry finished');
    h.timers.advance(REST_DISARM_MS + 50);
    assert.ok(!h.client.log.includes('disarm'), 'gel alive ⇒ still armed');
  });

  test('gel-only ride ends: empty frame, then REST_DISARM_MS later disarm + poolFlush', () => {
    const h = harness({ gel: fakeGelPort() });
    h.gel.setSheets([SHEET]);
    h.session.tabSwap('tab-out', R(100, 50, 600, 400), 8);
    h.step();
    h.gel.setSheets([]);                           // the recipe pruned its last sheet
    h.step();
    assert.equal(h.client.frames.at(-1).panes.length, 0, 'erase frame posted');
    assert.strictEqual(h.fr.pending(), false, 'loop stopped');
    h.timers.advance(REST_DISARM_MS + 1);
    assert.deepStrictEqual(h.client.log, ['arm', 'disarm', 'poolFlush']);
  });

  test('forget(paneId) snaps the pane sheet too (close-pane: no ghost over the replacement)', () => {
    const h = harness({ gel: fakeGelPort() });
    h.gel.setSheets([SHEET]);
    h.session.tabSwap('tab-out', R(100, 50, 600, 400), 8);
    h.step();
    h.session.forget('tab-out');
    assert.ok(h.gel.calls.some(([op, id]) => op === 'snap' && id === 'tab-out'), 'the sheet snapped');
    h.step();
    assert.equal(h.client.frames.at(-1).panes.length, 0, 'eraser frame');
    h.timers.advance(REST_DISARM_MS + 1);
    assert.deepStrictEqual(h.client.log, ['arm', 'disarm', 'poolFlush'], 'rest-zero tail still lands');
  });

  test('dispose snaps the gel (captures released through the port)', () => {
    const h = harness({ gel: fakeGelPort() });
    h.gel.setSheets([SHEET]);
    h.session.tabSwap('tab-out', R(100, 50, 600, 400), 8);
    h.session.dispose();
    assert.ok(h.gel.calls.some(([op]) => op === 'snapAll'));
  });

  test('REAL recipe integration: createTabGel + sealed controller — capture pairs, sheet shrinks/fades, release at prune, rest-zero tail', async () => {
    const h = harness({
      gel: ({ capture, real, timers }) => createTabGel({
        capture,
        now: timers.now,
        snapshotOf: () => snapOf(1200, 800),       // the cell's device dims (600×400 css @dpr 2)
        texIdOf: (paneId) => real.getView(paneId)?.handle.texId ?? null,
      }),
    });
    h.session.tabSwap('tab-out', R(100, 50, 600, 400), 8);
    assert.deepStrictEqual(h.capCalls, [['arm', 'tab-out'], ['confirm', 'tab-out']], 'event-time capture pairing');
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();   // let the rasterize land
    h.step();
    const first = h.client.frames.at(-1);
    assert.equal(first.panes.length, 1);
    assert.equal(first.panes[0].mode, 'filled');
    assert.equal(first.panes[0].tex, 1, 'the station texture rides the sheet');
    assertPlanFrameAccepts(first, 'real gel frame');
    // fixed-step replay: channels strictly monotone (shrinking, fading, landing)
    let prev = first.panes[0];
    for (let k = 0; k < 5; k++) {
      h.step(40);
      const f = h.client.frames.at(-1);
      if (f.panes.length === 0) break;
      const s = f.panes[0];
      assert.ok(s.opacity < prev.opacity, `opacity falls @${k}`);
      assert.ok(s.contentScale < prev.contentScale, `sheet shrinks @${k}`);
      assert.ok(s.shadowZ < prev.shadowZ, `sheet lands @${k}`);
      assert.ok(s.rect.w < prev.rect.w && s.rect.x > prev.rect.x, `centered shrink @${k}`);
      assertPlanFrameAccepts(f, `real gel frame @${k}`);
      prev = s;
    }
    h.rideOut();
    assert.equal(h.client.frames.at(-1).panes.length, 0, 'the ride ends on the erase frame');
    assert.ok(h.capCalls.some(([op, p]) => op === 'release' && p === 'tab-out'), 'prune released the capture');
    h.timers.advance(REST_DISARM_MS + 1);
    assert.deepStrictEqual(h.client.log, ['arm', 'disarm', 'poolFlush'], 'I-LM3 rest-zero tail');
    assert.deepStrictEqual(h.errors, []);
  });
});

describe('skin-session — tracked-drag lag budget (P6 S1, the live-taffy fix)', () => {
  const maxAbsDelta = (pane) => {
    let mx = 0;
    for (let i = 0; i < pane.ring.length; i += 2) mx = Math.max(mx, Math.abs(pane.ring[i]));
    return mx;
  };

  test('a violent tracked jump packs |δ| ≤ TRACK_LAG_MAX_CSS STRICT — never the drag length', () => {
    const h = harness();
    h.session.press('p1');
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.step();                                          // first frame at the birth rect
    const far = R(FLOAT.x + 600, FLOAT.y + 300, FLOAT.w, FLOAT.h);
    h.session.pointer(1200, 705);                      // the hand rides with the rect
    h.session.trackedRect('p1', far);
    h.step();
    const pane = h.client.frames.at(-1).panes.find((p) => p.paneId === 'p1');
    const mx = maxAbsDelta(pane);
    assert.ok(mx <= TRACK_LAG_MAX_CSS + 1e-3, `packed |δ| ≤ the budget STRICT — the cap sits post-step pre-pack (mx=${mx.toFixed(3)})`);
    assert.ok(mx > 0, 'the ring still breathes under the cap (springs alive)');
    assert.deepStrictEqual(h.errors, []);
  });

  test('the fixture regime (slow tracking) never grazes the budget — the cap is structurally dormant there', () => {
    const h = harness();
    h.session.press('p1');
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    let mx = 0;
    for (let k = 1; k <= 20; k++) {
      h.session.pointer(600 + 2 * k, 405 + k);
      h.session.trackedRect('p1', R(FLOAT.x + 2 * k, FLOAT.y + k, FLOAT.w, FLOAT.h));
      h.step();
      const pane = h.client.frames.at(-1).panes.find((p) => p.paneId === 'p1');
      mx = Math.max(mx, maxAbsDelta(pane));
    }
    assert.ok(mx < TRACK_LAG_MAX_CSS / 2, `slow drags sit far under the budget (mx=${mx.toFixed(1)})`);
    assert.deepStrictEqual(h.errors, []);
  });

  test('CONTINUOUS violent tracking: 40 frames of 200 px moves — every packed frame ≤ the budget STRICT', () => {
    const h = harness();
    h.session.press('p1');
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    for (let k = 1; k <= 40; k++) {
      h.session.pointer(600 + 200 * k, 405 + 60 * k);
      h.session.trackedRect('p1', R(FLOAT.x + 200 * k, FLOAT.y + 60 * k, FLOAT.w, FLOAT.h));
      h.step();
      const pane = h.client.frames.at(-1).panes.find((p) => p.paneId === 'p1');
      const mx = maxAbsDelta(pane);
      assert.ok(mx <= TRACK_LAG_MAX_CSS + 1e-3, `frame ${k}: packed |δ| ≤ budget (mx=${mx.toFixed(3)})`);
    }
    assert.deepStrictEqual(h.errors, []);
  });

  test('re-grab GENUINELY mid-settle with a DIVERGENT rect: the settling-resample re-sync honors the budget (seal p2, hardened p4)', () => {
    // seal p4: a no-motion grab+drop yields release() duration 0 (ring snaps to rest mode) —
    // the settling `setRest` resample path was never reached. Drive a REAL settle: motion +
    // velocity before the drop, then PROVE mid-settle at re-grab time (rim alpha still FULL —
    // the fade only scales colors in phase 'fading').
    const h = harness();
    h.session.press('p1');
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    for (let k = 1; k <= 8; k++) {                   // 50 px/frame THROUGH the 120 ms fade-in: at drop time the
      h.session.pointer(600 + 50 * k, 405 + 20 * k); // ramp-in is COMPLETE (8×16 = 128 ms) AND the sim carries real
      h.session.trackedRect('p1', R(FLOAT.x + 50 * k, FLOAT.y + 20 * k, FLOAT.w, FLOAT.h));   // velocity/displacement (holding still would zero both and release() would return 0 again)
      h.step();
    }
    const fullRim = h.client.frames.at(-1).panes.find((p) => p.paneId === 'p1').colors.rim;
    h.session.drop('p1');                            // zone none — a GENUINE settle (hundreds of ms) toward the tracked rest
    h.step();
    const preRegrab = h.client.frames.at(-1).panes.find((p) => p.paneId === 'p1');
    assert.deepStrictEqual(preRegrab.colors.rim, fullRim, 'PROOF the ring is mid-settle, not fading (alpha still full — fading would decay it)');
    const far = R(FLOAT.x + 900, FLOAT.y + 500, FLOAT.w, FLOAT.h);   // divergent from the settle target (FLOAT+400/160) by ~(500,340)
    h.session.press('p1');
    h.session.grab('p1', far.x + 100, far.y + 5, 'floating', far, 10);
    h.step();
    const pane = h.client.frames.at(-1).panes.find((p) => p.paneId === 'p1');
    const mx = maxAbsDelta(pane);
    assert.ok(mx <= TRACK_LAG_MAX_CSS + 1e-3, `first re-grab frame packed |δ| ≤ budget (mx=${mx.toFixed(3)})`);
    assert.strictEqual(h.session.liveCount(), 1, 'the entry was reused (no-pop re-grab, not a new mint)');
    assert.deepStrictEqual(h.errors, []);
  });

  test('re-grab of a FADING duration-0 entry (rest-snap setRest branch) with a DIVERGENT rect: same budget (seal p3, relabeled p4)', () => {
    const h = harness();
    h.session.press('p1');
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);   // no move: the ring sits AT rest
    h.step();
    h.session.drop('p1');                            // settle duration ≈ 0 (p=rest, v=0) ⇒ next ticks are the FADE window
    h.step(); h.step();                              // isSettled flips the phase to 'fading' (FADE_OUT_MS = 150 remains)
    const far = R(FLOAT.x + 500, FLOAT.y + 260, FLOAT.w, FLOAT.h);
    h.session.press('p1');
    h.session.grab('p1', far.x + 100, far.y + 5, 'floating', far, 10);
    h.step();
    const pane = h.client.frames.at(-1).panes.find((p) => p.paneId === 'p1');
    const mx = maxAbsDelta(pane);
    assert.ok(mx <= TRACK_LAG_MAX_CSS + 1e-3, `first re-grab frame packed |δ| ≤ budget (mx=${mx.toFixed(3)})`);
    assert.strictEqual(h.session.liveCount(), 1, 'the fading entry was reused');
    assert.deepStrictEqual(h.errors, []);
  });
});

describe('skin-session — sash band (P6 S5 §3.8: machineless, seam-riding, single)', () => {
  const maxAbsDelta = (pane) => {
    let mx = 0;
    for (let i = 0; i < pane.ring.length; i += 2) mx = Math.max(mx, Math.abs(pane.ring[i]));
    return mx;
  };
  /** a vertical seam: 8 css wide, 300 tall (the solver's own gutter shape). */
  const SEAM = R(396, 0, 8, 300);
  const KEY = '0@0';
  const sashPaneOf = (h) => h.client.frames.at(-1)?.panes.find((p) => p.paneId === SASH_KEY_PREFIX + KEY);

  test('mint: band-mode capsule at the seam — radius min(w,h)/2, shadow FORCED 0, sealed planFrame accepts the slim pane', () => {
    const seam = { rect: SEAM };
    const h = harness({ seamRectOf: () => seam.rect });
    h.session.sashGrab(KEY, SEAM, 400, 150);
    assert.deepStrictEqual(h.client.log, ['arm'], 'armed at the sash mint');
    h.step();                                      // 16 ms in: the shadow ramp WOULD read ~0.11 if it ran
    const pane = sashPaneOf(h);
    assert.notStrictEqual(pane, undefined, 'the sash band is in the frame');
    assert.strictEqual(pane.mode, 'band', 'band-only (live DOM below)');
    assert.strictEqual(pane.tex, undefined, 'never a texture');
    assert.deepStrictEqual(pane.rect, SEAM, 'the band sits ON the seam');
    assert.strictEqual(pane.radius, 4, 'capsule radius = min(w,h)/2 of the slim seam');
    assert.strictEqual(pane.shadowZ, 0, 'a seam never lifts — the §6 shadow is the float language');
    assert.ok(pane.colors.rim[3] > 0, 'the fade-in is riding');
    assertPlanFrameAccepts(h.client.frames.at(-1), 'sash mint frame');
    assert.deepStrictEqual(h.errors, []);
  });

  test('machineless law: a FULL ride never touches the capture station and mints no matter machine', () => {
    const seam = { rect: SEAM };
    const h = harness({ seamRectOf: () => seam.rect });
    h.session.sashGrab(KEY, SEAM, 400, 150);
    h.session.pointer(430, 160);
    h.step(); h.step();
    h.session.sashEnd();
    h.rideOut();
    h.timers.advance(REST_DISARM_MS + 1);
    assert.deepStrictEqual(h.capCalls, [], 'ZERO station calls — no arm/confirm/release for a sash key');
    assert.strictEqual(h.session.machineCount(), 0, 'no matter machine minted');
    assert.deepStrictEqual(h.client.log, ['arm', 'disarm', 'poolFlush'], 'the I-LM3 rest-zero tail still runs');
    assert.deepStrictEqual(h.errors, []);
  });

  test('pointer pin: drag-moves bulge the band at the grip (δ ≠ 0), frame 1 is undistorted (§5.4)', () => {
    const seam = { rect: SEAM };
    const h = harness({ seamRectOf: () => seam.rect });
    h.session.sashGrab(KEY, SEAM, 400, 150);
    h.step();
    assert.ok(maxAbsDelta(sashPaneOf(h)) < 1e-6, 'frame 1: the pin sits exactly at rest — no instant bend');
    h.session.pointer(440, 150);                   // 40 px perpendicular pull
    h.step();
    assert.ok(maxAbsDelta(sashPaneOf(h)) > 0.5, 'the grip pulls the ring — the band is alive');
    assert.deepStrictEqual(h.errors, []);
  });

  test('seam follow: the applied solve moves the gutter → the band rest RIDES it (poll per tick)', () => {
    const seam = { rect: SEAM };
    const h = harness({ seamRectOf: () => seam.rect });
    h.session.sashGrab(KEY, SEAM, 400, 150);
    h.step();
    seam.rect = R(444, 0, 8, 300);                 // the ghost solve landed 48 px right
    h.step();
    const pane = sashPaneOf(h);
    assert.deepStrictEqual(pane.rect, R(444, 0, 8, 300), 'the band rect IS the applied seam');
    assert.ok(maxAbsDelta(pane) > 0.5, 'the ring lags liquidly behind the retarget');
    assertPlanFrameAccepts(h.client.frames.at(-1), 'seam-follow frame');
    assert.deepStrictEqual(h.errors, []);
  });

  test('clamp honesty: the seam STOPS at a min while the pointer keeps pulling — rest holds, |δ| ≤ budget STRICT', () => {
    const seam = { rect: SEAM };
    const h = harness({ seamRectOf: () => seam.rect });
    h.session.sashGrab(KEY, SEAM, 400, 150);
    h.step();
    for (let k = 1; k <= 12; k++) {                // the solver refuses: the seam never moves
      h.session.pointer(400 + 120 * k, 150);
      h.step();
      const pane = sashPaneOf(h);
      assert.deepStrictEqual(pane.rect, SEAM, `frame ${k}: a clamped seam pins the rest`);
      assert.ok(maxAbsDelta(pane) <= TRACK_LAG_MAX_CSS + 1e-3, `frame ${k}: elastic tension bounded (mx=${maxAbsDelta(pane).toFixed(2)})`);
    }
    assert.deepStrictEqual(h.errors, []);
  });

  test('rest-zero ride: sashEnd → settle → fade → eraser frame → disarm+poolFlush (I-LM3)', () => {
    const seam = { rect: SEAM };
    const h = harness({ seamRectOf: () => seam.rect });
    h.session.sashGrab(KEY, SEAM, 400, 150);
    h.session.pointer(420, 200);
    h.step();
    h.session.sashEnd();
    h.rideOut();
    assert.deepStrictEqual(h.client.frames.at(-1).panes, [], 'the LAST frame erases the band');
    assert.strictEqual(h.session.liveCount(), 0);
    h.timers.advance(REST_DISARM_MS + 1);
    assert.deepStrictEqual(h.client.log, ['arm', 'disarm', 'poolFlush']);
    assert.deepStrictEqual(h.errors, []);
  });

  test('cancel glide-home: the revert lands AFTER sashEnd — the poll keeps riding, the band glides home before dying', () => {
    const seam = { rect: R(500, 0, 8, 300) };      // the preview left the seam far right
    const h = harness({ seamRectOf: () => seam.rect });
    h.session.sashGrab(KEY, seam.rect, 504, 150);
    h.step();
    h.session.sashEnd();                           // cancel intent: the session end fires FIRST
    seam.rect = SEAM;                              // …the controller's revert solve lands a frame later
    h.step();
    const pane = sashPaneOf(h);
    assert.notStrictEqual(pane, undefined, 'the band is still alive (settling)');
    assert.deepStrictEqual(pane.rect, SEAM, 'the settle target snapped HOME — the band glides, never fades in place');
    h.rideOut();
    assert.deepStrictEqual(h.client.frames.at(-1).panes, [], 'and dies clean at home');
    assert.deepStrictEqual(h.errors, []);
  });

  test('« Calme » at grab: no band, no arm, zero frames — the sash itself stays functional (bare)', () => {
    const h = harness({ busInit: { reducedMotion: true }, seamRectOf: () => SEAM });
    h.session.sashGrab(KEY, SEAM, 400, 150);
    assert.strictEqual(h.session.liveCount(), 0);
    assert.deepStrictEqual(h.client.log, []);
    assert.strictEqual(h.fr.pending(), false);
    h.session.sashEnd();                           // safe on nothing
    assert.deepStrictEqual(h.errors, []);
  });

  test('« Calme » flip MID-sash: instant snap — next frame is the eraser, then rest-disarm', () => {
    const seam = { rect: SEAM };
    const h = harness({ seamRectOf: () => seam.rect });
    h.session.sashGrab(KEY, SEAM, 400, 150);
    h.step();
    h.bus.set('reducedMotion', true);
    assert.strictEqual(h.session.liveCount(), 0, 'snapped in the flip drain');
    h.fr.flush();
    assert.deepStrictEqual(h.client.frames.at(-1).panes, [], 'the queued tick posts the erase');
    h.timers.advance(REST_DISARM_MS + 1);
    assert.deepStrictEqual(h.client.log, ['arm', 'disarm', 'poolFlush']);
    h.bus.set('reducedMotion', false);
    assert.deepStrictEqual(h.errors, []);
  });

  test('single sash: a NEW seam supersedes a fading band (snap); a SAME-key re-grab resumes (no pop, one entry)', () => {
    const seams = { '0@0': R(396, 0, 8, 300), '1@0': R(0, 146, 800, 8) };
    const h = harness({ seamRectOf: (k) => seams[k] ?? null });
    h.session.sashGrab('0@0', seams['0@0'], 400, 150);
    h.step();
    h.session.sashEnd();
    h.step();                                      // fading (the ring was near rest — the fade opened)
    h.session.sashGrab('1@0', seams['1@0'], 400, 150);   // the horizontal seam takes over
    h.step();
    const panes = h.client.frames.at(-1).panes;
    assert.strictEqual(panes.length, 1, 'ONE band — the old seam snapped, never a fade-over');
    assert.strictEqual(panes[0].paneId, SASH_KEY_PREFIX + '1@0');
    assert.strictEqual(panes[0].radius, 4, 'horizontal capsule too');
    // same-key re-grab mid-fade: resumed, not re-minted
    h.session.sashEnd();
    h.step();
    h.session.sashGrab('1@0', seams['1@0'], 410, 150);
    assert.strictEqual(h.session.liveCount(), 1, 'the fading entry was reused (resume law)');
    for (let k = 0; k < 20; k++) h.step();
    assert.strictEqual(h.client.frames.at(-1).panes.length, 1, 'still riding — a resumed grab does not fade out');
    h.session.sashEnd(); h.rideOut();
    assert.deepStrictEqual(h.errors, []);
  });

  test('single-driver: a sash grab landing over a grabbed FLOAT settles the float through its machine', () => {
    const seam = { rect: SEAM };
    const h = harness({ seamRectOf: () => seam.rect });
    h.session.press('p1');
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    h.session.sashGrab(KEY, SEAM, 400, 150);
    assert.strictEqual(h.session.liveCount(), 2, 'both entries alive (float settling, sash grabbed)');
    h.step();                                      // first frame after the takeover
    let guard = 0;                                 // the float settles+fades OUT from under the live sash
    while (guard++ < 400 && h.client.frames.at(-1).panes.some((p) => p.paneId === 'p1')) h.step();
    assert.ok(guard < 400, 'the float left the frame (its machine settled it)');
    assert.ok(h.capCalls.some(([k, p]) => k === 'release' && p === 'p1'), 'the float paired its capture');
    assert.strictEqual(h.client.frames.at(-1).panes.length, 1, 'the sash band rides on alone');
    h.session.sashEnd(); h.rideOut();
    assert.deepStrictEqual(h.errors, []);
  });

  test('single-driver mirror: a float grab landing over a grabbed SASH settles the machineless band directly', () => {
    const seam = { rect: SEAM };
    const h = harness({ seamRectOf: () => seam.rect });
    h.session.sashGrab(KEY, SEAM, 400, 150);
    h.step();
    h.session.press('p1');
    h.session.grab('p1', 600, 405, 'floating', FLOAT, 10);
    let guard = 0;                                 // the band settles+fades OUT from under the live float
    while (guard++ < 400 && h.client.frames.at(-1)?.panes.some((p) => p.paneId === SASH_KEY_PREFIX + KEY)) h.step();
    assert.ok(guard < 400, 'the sash band settled out (the defense reached the machineless entry)');
    assert.strictEqual(h.client.frames.at(-1).panes.length, 1, 'the float band rides on alone');
    assert.strictEqual(h.session.machineCount(), 1, 'only the FLOAT ever minted a machine');
    h.session.drop('p1'); h.rideOut();
    assert.deepStrictEqual(h.errors, []);
  });

  test('degenerate refusals: a collapsed seam or a non-finite grip never mints', () => {
    const h = harness({ seamRectOf: () => SEAM });
    h.session.sashGrab(KEY, R(396, 0, 0, 300), 400, 150);
    h.session.sashGrab(KEY, SEAM, NaN, 150);
    assert.strictEqual(h.session.liveCount(), 0);
    assert.deepStrictEqual(h.client.log, [], 'nothing armed');
    assert.deepStrictEqual(h.errors, []);
  });

  test('a dead seam read (null) mid-ride holds the last rest — no throw, no drift', () => {
    const seam = { rect: SEAM };
    const h = harness({ seamRectOf: () => seam.rect });
    h.session.sashGrab(KEY, SEAM, 400, 150);
    h.step();
    seam.rect = null;                              // pre-solve/dead key window
    h.step(); h.step();
    assert.deepStrictEqual(sashPaneOf(h).rect, SEAM, 'the band holds its seam');
    h.session.sashEnd(); h.rideOut();
    assert.deepStrictEqual(h.errors, []);
  });

  test('double sashEnd + dispose mid-sash: idempotent, timers clean, zero station calls', () => {
    const seam = { rect: SEAM };
    const h = harness({ seamRectOf: () => seam.rect });
    h.session.sashGrab(KEY, SEAM, 400, 150);
    h.step();
    h.session.sashEnd();
    h.session.sashEnd();                           // idempotent (settle already riding)
    h.session.dispose();
    assert.strictEqual(h.timers.liveCount(), 0, 'no timer survives dispose');
    assert.deepStrictEqual(h.capCalls, [], 'the station never heard of the sash');
    assert.deepStrictEqual(h.errors, []);
  });
});
