// src/layout/effect-runtime.test.mjs — P-LM wave-1 gate for the effect runtime (§22 statechart
// family, abort/resource/guard half): one AbortController per ENTRY (arms==aborts+1 live,
// fuzzed) · exit-under-dying-signal order · frame queue signal-checked at fire ·
// io.send double-fire kill · pre-bind buffering (zero-duration effects + entry-time guard
// violations on the INITIAL state) · reactive guards (subscribe at entry / unsubscribe at
// exit / entry-time evaluation / per-guard try isolating the bus batch) · resource pool
// hysteresis (re-hold continuity, timed disposal, flush) · dispose() inertness ·
// zéro-pending-après-idle.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { createEffectRuntime, runMachine } from './effect-runtime.ts';
import { createMachine } from './statechart.ts';
import { createContextBus } from './context-bus.ts';

// ── Fakes (injected schedulers) ───────────────────────────────────────────────────────────────

const fakeFrames = () => {
  const queued = [];
  return {
    queue(cb) { queued.push(cb); return () => { const i = queued.indexOf(cb); if (i !== -1) queued.splice(i, 1); }; },
    fire(t = 0) { const batch = queued.splice(0); for (const cb of batch) cb(t); },
    pending: () => queued.length,
  };
};

const fakeTimers = () => {
  let now = 0;
  let seq = 0;
  const scheduled = new Map();
  return {
    setTimeout(cb, ms) { const h = ++seq; scheduled.set(h, { cb, at: now + ms }); return h; },
    clearTimeout(h) { scheduled.delete(h); },
    advance(ms) {
      now += ms;
      const due = [...scheduled.entries()].filter(([, s]) => s.at <= now).sort((a, b) => a[1].at - b[1].at);
      for (const [h, s] of due) { scheduled.delete(h); s.cb(); }
    },
    pending: () => scheduled.size,
  };
};

// A 3-state machine with entry/exit effect declarations driving the runtime.
const fxDef = () => ({
  id: 'fx',
  initial: 'rest',
  context: {},
  events: { GRAB: true, DROP: true, EVICT: true },
  states: {
    rest: { on: { GRAB: { target: 'held' }, EVICT: 'ignore', '*': 'ignore' } },
    held: {
      entry: [{ kind: 'arm' }],
      exit: [{ kind: 'disarm' }],
      on: { DROP: { target: 'rest' }, EVICT: { target: 'rest' }, '*': 'ignore' },
    },
  },
});

const harness = (def, handlerOverrides = {}, busInit = undefined) => {
  const bus = createContextBus(busInit);
  const frames = fakeFrames();
  const timers = fakeTimers();
  const errors = [];
  const calls = [];
  const ios = {};
  const handlers = {
    arm(fx, io) { calls.push('arm'); ios.arm = io; },
    disarm(fx, io) { calls.push('disarm'); ios.disarm = io; },
    ...handlerOverrides,
  };
  const { service, runtime } = runMachine(def, {
    bus, frames, timers, handlers,
    onError: (err, where) => errors.push([String(err && err.message ? err.message : err), where]),
  });
  return { bus, frames, timers, errors, calls, ios, service, runtime };
};

// ── Entry lifetime: one controller per entry ──────────────────────────────────────────────────

describe('effect-runtime — abort discipline (one controller per entry)', () => {
  test('entry effects run with a LIVE signal; leaving the state aborts it', () => {
    const h = harness(fxDef());
    h.service.send({ type: 'GRAB' });
    assert.deepStrictEqual(h.calls, ['arm']);
    assert.strictEqual(h.ios.arm.signal.aborted, false, 'live at entry');
    h.service.send({ type: 'DROP' });
    assert.strictEqual(h.ios.arm.signal.aborted, true, 'aborted at exit');
  });

  test('exit effects run UNDER THE DYING signal (still live), then the abort follows', () => {
    const seen = [];
    const h = harness(fxDef(), {
      disarm(fx, io) { seen.push(['disarm', io.signal.aborted]); },
    });
    h.service.send({ type: 'GRAB' });
    const armIO = h.ios.arm;
    h.service.send({ type: 'DROP' });
    assert.deepStrictEqual(seen, [['disarm', false]], 'exit handler saw a still-live signal');
    assert.strictEqual(armIO.signal.aborted, true, 'the abort followed immediately');
  });

  test('exit and entry effects share the step order: exit(from) then entry(to)', () => {
    const def = fxDef();
    def.states.rest.entry = [{ kind: 'calm' }];
    const order = [];
    const h = harness(def, {
      arm() { order.push('arm'); },
      disarm() { order.push('disarm'); },
      calm() { order.push('calm'); },
    });
    order.length = 0;                              // drop the initial-entry 'calm'
    h.service.send({ type: 'GRAB' });
    h.service.send({ type: 'DROP' });
    assert.deepStrictEqual(order, ['arm', 'disarm', 'calm']);
  });

  test('a queued frame from an aborted entry is a no-op at fire time (abort-après-rAF-en-file)', () => {
    let ran = 0;
    const h = harness(fxDef(), {
      arm(fx, io) { io.frame(() => { ran += 1; }); },
    });
    h.service.send({ type: 'GRAB' });
    h.service.send({ type: 'DROP' });              // abort before the frame fires
    h.frames.fire();
    assert.strictEqual(ran, 0, 'the callback checked the signal first');
    h.service.send({ type: 'GRAB' });              // fresh entry queues a LIVE frame
    h.frames.fire();
    assert.strictEqual(ran, 1, "the fresh entry's frame runs; the old wrapper stayed dead");
  });

  test('io.send is signal-gated: a stale completion never double-fires', () => {
    const h = harness(fxDef());
    h.service.send({ type: 'GRAB' });
    const staleIO = h.ios.arm;
    staleIO.send({ type: 'DROP' });                // live: taken
    assert.strictEqual(h.service.state(), 'rest');
    h.service.send({ type: 'GRAB' });
    staleIO.send({ type: 'DROP' });                // stale (aborted io): dropped
    assert.strictEqual(h.service.state(), 'held', 'the stale completion was not delivered');
  });
});

// ── Pre-bind buffering (the T2 late-bind seam) ────────────────────────────────────────────────

describe('effect-runtime — pre-bind buffering', () => {
  test('a zero-duration effect on the INITIAL state lands before runMachine returns', () => {
    const def = {
      id: 'boot',
      initial: 'settling',
      context: {},
      events: { SETTLED: true },
      states: {
        settling: { entry: [{ kind: 'settle' }], on: { SETTLED: { target: 'done' }, '*': 'ignore' } },
        done: { on: { SETTLED: 'ignore', '*': 'ignore' } },
      },
    };
    const h = harness(def, {
      settle(fx, io) { io.send({ type: 'SETTLED' }); },   // fires DURING createMachine → buffered
    });
    assert.strictEqual(h.service.state(), 'done', 'the buffered send flushed at bind');
    assert.strictEqual(h.runtime.pendingSends(), 0);
  });

  test('pre-bind flush preserves FIFO across MULTIPLE buffered sends (zero-duration effect + entry-time violation)', () => {
    // The initial step buffers TWO sends in order: the settle completion (A, from the entry
    // effect) then the guard violation (B, from the entry-time evaluate). FIFO lands on
    // settling --A--> mid --B--> done; a LIFO regression would land on wrongA.
    const def = {
      id: 'multi',
      initial: 'settling',
      context: {},
      events: { A: true, B: true },
      states: {
        settling: {
          entry: [{ kind: 'boot' }],
          requires: { keys: ['flag'], pred: (s) => s.flag !== true, onViolate: { type: 'B' } },
          on: { A: { target: 'mid' }, B: { target: 'wrongA' }, '*': 'ignore' },
        },
        mid: { on: { B: { target: 'done' }, A: 'ignore', '*': 'ignore' } },
        wrongA: { on: { '*': 'ignore' } },
        done: { on: { '*': 'ignore' } },
      },
    };
    const h = harness(def, { boot(fx, io) { io.send({ type: 'A' }); } }, { flag: true });
    assert.strictEqual(h.service.state(), 'done', 'A drained before B — publish order held');
    assert.strictEqual(h.runtime.pendingSends(), 0);
  });

  test('bind() twice throws (single service per runtime)', () => {
    const def = fxDef();
    const h = harness(def);
    assert.throws(() => h.runtime.bind(h.service), /bind\(\) called twice/);
  });
});

// ── Reactive guards (§2bis guards réactifs + éviction) ────────────────────────────────────────

const guardedDef = () => {
  const def = fxDef();
  def.states.held.requires = {
    keys: ['ok'],
    pred: (snap) => snap.ok !== false,
    onViolate: { type: 'EVICT' },
  };
  return def;
};

describe('effect-runtime — reactive guards', () => {
  test('subscribed at entry: a key change violating the pred auto-sends onViolate', () => {
    const h = harness(guardedDef());
    h.service.send({ type: 'GRAB' });
    assert.strictEqual(h.service.state(), 'held');
    h.bus.set('ok', false);
    assert.strictEqual(h.service.state(), 'rest', 'evicted on violation');
  });

  test('unsubscribed at exit: the pred spy proves the DETACH (no leak, no accumulation)', () => {
    let evals = 0;
    const def = fxDef();
    def.states.held.requires = {
      keys: ['ok'],
      pred: (snap) => { evals += 1; return snap.ok !== false; },
      onViolate: { type: 'EVICT' },
    };
    const h = harness(def);
    h.service.send({ type: 'GRAB' });
    assert.strictEqual(evals, 1, 'entry-time evaluation');
    h.bus.set('ok', true);
    assert.strictEqual(evals, 2, 'key change re-evaluates while in-state');
    h.service.send({ type: 'DROP' });
    h.bus.set('ok', false);
    h.bus.set('ok', 42);
    assert.strictEqual(evals, 2, 'NOT re-evaluated after exit — the subscription is detached');
    assert.strictEqual(h.service.state(), 'rest', 'and no ghost eviction was injected');
    h.service.send({ type: 'GRAB' });
    assert.strictEqual(evals, 3, 're-entry re-arms');
    h.bus.set('ok', 'x');
    assert.strictEqual(evals, 4, 'exactly ONE live subscription after re-entry (no accumulation)');
  });

  test('ENTRY-TIME violation evicts immediately (« settle immédiat » under Calme)', () => {
    const h = harness(guardedDef(), {}, { ok: false });
    h.service.send({ type: 'GRAB' });
    assert.strictEqual(h.service.state(), 'rest', 'entered and evicted inside the same drain');
  });

  test('guards on the INITIAL state arm through the initial step (buffered violation lands at bind)', () => {
    const def = guardedDef();
    def.initial = 'held';
    const h = harness(def, {}, { ok: false });
    assert.strictEqual(h.service.state(), 'rest', 'hydrating into a violated state evicts at bind');
  });

  test('a THROWING pred routes to onError; the bus batch survives for sibling subscribers', () => {
    const def = guardedDef();
    def.states.held.requires.pred = () => { throw new Error('pred boom'); };
    const h = harness(def);
    const sibling = [];
    h.bus.subscribe('ok', (v) => sibling.push(v));
    h.service.send({ type: 'GRAB' });              // entry-time evaluate throws → isolated
    assert.strictEqual(h.errors.length, 1);
    assert.match(h.errors[0][0], /pred boom/);
    assert.match(h.errors[0][1], /requires:fx:held/);
    h.bus.set('ok', 123);                          // key-change evaluate throws → isolated
    assert.deepStrictEqual(sibling, [123], 'the sibling bus subscriber still got the batch');
    assert.strictEqual(h.errors.length, 2);
    assert.strictEqual(h.service.state(), 'held', 'the machine is untouched by a broken pred');
  });

  test('multi-key requires: every key re-evaluates', () => {
    const def = fxDef();
    def.states.held.requires = {
      keys: ['a', 'b'],
      pred: (snap) => snap.a !== false && snap.b !== false,
      onViolate: { type: 'EVICT' },
    };
    const h = harness(def);
    h.service.send({ type: 'GRAB' });
    h.bus.set('b', false);
    assert.strictEqual(h.service.state(), 'rest', 'the second key evicts too');
  });
});

// ── Resource pool (hysteresis) ────────────────────────────────────────────────────────────────

describe('effect-runtime — resource pool (release hysteresis)', () => {
  const poolHarness = () => {
    const h = harness(fxDef());
    const log = [];
    const mk = (tag) => () => { log.push(`make:${tag}`); return { tag }; };
    const dp = (r) => log.push(`dispose:${r.tag}`);
    return { ...h, pool: h.runtime.resources, log, mk, dp };
  };

  test('re-hold inside the hysteresis window reuses the instance (no pop, no re-make)', () => {
    const { pool, timers, log, mk, dp } = poolHarness();
    const first = pool.hold('p1:tex', mk('a'), dp);
    pool.release('p1:tex', 300);
    timers.advance(200);
    const again = pool.hold('p1:tex', mk('b'), dp);
    assert.strictEqual(again, first, 'same instance — the pending release was cancelled');
    assert.deepStrictEqual(log, ['make:a'], 'no dispose, no second make');
    timers.advance(1000);
    assert.deepStrictEqual(log, ['make:a'], 'the cancelled release never fires');
  });

  test('an un-re-held release disposes exactly once after the window', () => {
    const { pool, timers, log, mk, dp } = poolHarness();
    pool.hold('p1:tex', mk('a'), dp);
    pool.release('p1:tex', 300);
    timers.advance(299);
    assert.ok(pool.has('p1:tex'), 'still alive inside the window');
    timers.advance(1);
    assert.deepStrictEqual(log, ['make:a', 'dispose:a']);
    assert.ok(!pool.has('p1:tex'));
    const fresh = pool.hold('p1:tex', mk('b'), dp);
    assert.strictEqual(fresh.tag, 'b', 'a post-disposal hold makes anew');
  });

  test('re-release replaces the pending timer (latest window wins)', () => {
    const { pool, timers, log, mk, dp } = poolHarness();
    pool.hold('p1:tex', mk('a'), dp);
    pool.release('p1:tex', 100);
    pool.release('p1:tex', 500);
    timers.advance(200);
    assert.ok(pool.has('p1:tex'), 'the 100ms timer was replaced');
    timers.advance(300);
    assert.deepStrictEqual(log, ['make:a', 'dispose:a']);
  });

  test('flush disposes everything now and cancels pending releases', () => {
    const { pool, timers, log, mk, dp } = poolHarness();
    pool.hold('a', mk('a'), dp);
    pool.hold('b', mk('b'), dp);
    pool.release('a', 300);
    pool.flush();
    assert.deepStrictEqual(log.sort(), ['dispose:a', 'dispose:b', 'make:a', 'make:b']);
    timers.advance(1000);
    assert.strictEqual(log.length, 4, 'no double-dispose from the cancelled timer');
  });

  test('release of an unknown key is a no-op', () => {
    const { pool, timers } = poolHarness();
    pool.release('ghost', 100);
    timers.advance(200);
    assert.ok(!pool.has('ghost'));
  });

  test('integration: grab → drop → re-grab continuity through effects (make called once)', () => {
    const log = [];
    const h = harness(fxDef(), {
      arm(fx, io) { io.resources.hold('pane:ring', () => { log.push('make'); return {}; }, () => log.push('dispose')); },
      disarm(fx, io) { io.resources.release('pane:ring', 300); },
    });
    h.service.send({ type: 'GRAB' });
    h.service.send({ type: 'DROP' });
    h.timers.advance(200);
    h.service.send({ type: 'GRAB' });              // re-grab inside the window
    assert.deepStrictEqual(log, ['make'], 'continuity: texture/springs survive the re-grab');
    h.service.send({ type: 'DROP' });
    h.timers.advance(300);
    assert.deepStrictEqual(log, ['make', 'dispose'], 'final release disposes after hysteresis');
  });
});

// ── dispose() & idle hygiene ──────────────────────────────────────────────────────────────────

describe('effect-runtime — dispose and idle hygiene', () => {
  test('dispose aborts the live entry, flushes the pool, and the executor goes FULLY inert (entry effects, controllers, guards)', () => {
    const disposed = [];
    const seen = [];
    const signals = [];
    let evals = 0;
    const def = fxDef();
    def.states.held.requires = { keys: ['ok'], pred: () => { evals += 1; return true; }, onViolate: { type: 'EVICT' } };
    const h = harness(def, {
      arm(fx, io) { seen.push('arm'); signals.push(io.signal); io.resources.hold('r', () => 'res', () => disposed.push('r')); },
      disarm() { seen.push('disarm'); },
    });
    h.service.send({ type: 'GRAB' });
    assert.strictEqual(evals, 1, 'guard armed while live');
    h.runtime.dispose();
    assert.strictEqual(signals[0].aborted, true);
    assert.deepStrictEqual(disposed, ['r']);
    h.service.send({ type: 'DROP' });              // machine still pure-transitions…
    assert.strictEqual(h.service.state(), 'rest');
    h.service.send({ type: 'GRAB' });              // …even INTO a state with entry effects + guard
    assert.strictEqual(h.service.state(), 'held');
    assert.deepStrictEqual(seen, ['arm'], 'no effect ran post-dispose');
    assert.strictEqual(signals.length, 1, 'no controller was created post-dispose');
    assert.strictEqual(evals, 1, 'no guard was re-armed post-dispose');
    h.bus.set('ok', false);
    assert.strictEqual(evals, 1, 'no live bus subscription post-dispose');
    h.runtime.dispose();                           // idempotent
  });

  test('a THROWING exit handler still kills its entry lifetime (abort in finally)', () => {
    let ran = 0;
    const h = harness(fxDef(), {
      arm(fx, io) { io.frame(() => { ran += 1; }); },
      disarm() { throw new Error('exit boom'); },
    });
    h.service.send({ type: 'GRAB' });
    assert.throws(() => h.service.send({ type: 'DROP' }), /exit boom/);
    assert.strictEqual(h.service.state(), 'rest', 'the transition committed (executor post-commit)');
    h.frames.fire();
    assert.strictEqual(ran, 0, 'the queued frame died with the abort DESPITE the exit throw');
  });

  test('a THROWING effect handler PROPAGATES — the deliberate opposite of pred isolation', () => {
    const h = harness(fxDef(), {
      arm() { throw new Error('handler boom'); },
    });
    assert.throws(() => h.service.send({ type: 'GRAB' }), /handler boom/);
    assert.strictEqual(h.service.state(), 'held', 'the transition committed before the executor ran');
    assert.strictEqual(h.errors.length, 0, 'NOT routed to onError — propagation is the contract');
    h.service.send({ type: 'DROP' });
    assert.strictEqual(h.service.state(), 'rest', 'machine and runtime stay usable');
  });

  test('zéro-pending-après-idle: settle, fire frames, drain timers — nothing runs, nothing left', () => {
    let effectRuns = 0;
    const h = harness(fxDef(), {
      arm(fx, io) {
        io.frame(() => { effectRuns += 1; io.frame(() => { effectRuns += 1; }); });
        io.resources.hold('r', () => 'x', () => {});
      },
      disarm(fx, io) { io.resources.release('r', 100); },
    });
    h.service.send({ type: 'GRAB' });
    h.frames.fire();                               // live: first frame runs, re-queues
    assert.strictEqual(effectRuns, 1);
    h.service.send({ type: 'DROP' });              // abort → the re-queued frame dies
    h.frames.fire();
    h.timers.advance(1000);
    assert.strictEqual(effectRuns, 1, 'no effect ran after settle');
    assert.strictEqual(h.frames.pending(), 0);
    assert.strictEqual(h.timers.pending(), 0);
    assert.ok(!h.runtime.resources.has('r'), 'pool drained');
  });

  test('an unknown effect kind fails loud (no silent drop)', () => {
    const def = fxDef();
    def.states.held.entry = [{ kind: 'ghost' }];
    const { service } = runMachine(def, {
      bus: createContextBus(), frames: fakeFrames(), timers: fakeTimers(),
      handlers: { arm() {}, disarm() {} },
      onError: () => {},
    });
    assert.throws(() => service.send({ type: 'GRAB' }), /effect-runtime\(fx\): no handler for effect kind 'ghost'/);
  });

  test("an effect kind colliding with Object.prototype ('toString') still fails loud", () => {
    const def = fxDef();
    def.states.held.entry = [{ kind: 'toString' }];
    const { service } = runMachine(def, {
      bus: createContextBus(), frames: fakeFrames(), timers: fakeTimers(),
      handlers: { arm() {}, disarm() {} },
      onError: () => {},
    });
    assert.throws(() => service.send({ type: 'GRAB' }), /no handler for effect kind 'toString'/,
      'the inherited prototype method is never a phantom handler');
  });

  test('dispose() from INSIDE an entry handler halts the step: no guard armed, no leaked subscription', () => {
    let evals = 0;
    const def = fxDef();
    def.states.held.requires = { keys: ['ok'], pred: () => { evals += 1; return true; }, onViolate: { type: 'EVICT' } };
    const h = harness(def, {
      arm() { h.runtime.dispose(); },
      disarm() {},
    });
    h.service.send({ type: 'GRAB' });
    assert.strictEqual(h.service.state(), 'held', 'the machine transition itself committed');
    assert.strictEqual(evals, 0, 'no guard armed post-dispose');
    h.bus.set('ok', false);
    assert.strictEqual(evals, 0, 'no leaked subscription evaluates');
    assert.strictEqual(h.service.state(), 'held', 'no ghost eviction');
  });

  test('a sibling effect AFTER a disposing one is skipped (no post-flush pool refill)', () => {
    const made = [];
    const def = fxDef();
    def.states.held.entry = [{ kind: 'kill' }, { kind: 'grab' }];
    const h = harness(def, {
      kill() { h.runtime.dispose(); },
      grab(fx, io) { io.resources.hold('tex', () => { made.push(1); return {}; }, () => {}); },
    });
    h.service.send({ type: 'GRAB' });
    assert.deepStrictEqual(made, [], 'the sibling effect never ran');
    assert.ok(!h.runtime.resources.has('tex'), 'nothing refilled the pool after its flush');
  });

  test('dispose() from an EXIT handler skips the fresh entry lifetime entirely', () => {
    const seen = [];
    const def = fxDef();
    def.states.rest.entry = [{ kind: 'calm' }];
    const h = harness(def, {
      arm() { seen.push('arm'); },
      disarm() { seen.push('disarm'); h.runtime.dispose(); },
      calm() { seen.push('calm'); },
    });
    assert.deepStrictEqual(seen, ['calm'], 'initial entry ran at create');
    h.service.send({ type: 'GRAB' });
    h.service.send({ type: 'DROP' });              // exit disposes mid-step
    assert.strictEqual(h.service.state(), 'rest');
    assert.deepStrictEqual(seen, ['calm', 'arm', 'disarm'], "rest's entry did NOT re-run post-dispose");
  });
});

// ── Fuzz: arms == aborts + (1 live | 0 after dispose) ─────────────────────────────────────────

describe('effect-runtime — abort accounting fuzz (seeded)', () => {
  test('20 seeds × 100 events: created === aborted + live; dispose zeroes the balance', () => {
    const lcg = (seed) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const EVENTS = ['GRAB', 'DROP', 'EVICT'];
    for (let seed = 1; seed <= 20; seed++) {
      const signals = [];
      const h = harness(fxDef(), {
        arm(fx, io) { signals.push(io.signal); },
        disarm() {},
      });
      const rand = lcg(seed);
      for (let i = 0; i < 100; i++) {
        h.service.send({ type: EVENTS[Math.floor(rand() * EVENTS.length)] });
        if (rand() < 0.2) h.frames.fire();
      }
      const live = signals.filter((s) => !s.aborted).length;
      assert.ok(live <= 1, `seed ${seed}: at most one live entry (got ${live})`);
      h.runtime.dispose();
      assert.strictEqual(signals.filter((s) => !s.aborted).length, 0, `seed ${seed}: dispose aborts the last`);
    }
  });
});
