// src/layout/statechart.test.mjs — P-LM wave-1 gate for the statechart (§22 statechart family,
// the table/RTC half — the abort/resource/reactive-guard half gates effect-runtime.ts):
// lint matrix (every violation class, data-driven) · RTC drain (zero-duration « Calme » chain,
// subscriber sends, feedback-loop guard, shed-tail-on-throw with commit-order pinned) · can()
// matrix (ignore/wildcard/guard) · internal vs external self-transitions · wildcard-transition
// vs exact-ignore precedence · dynamic targets (resolution + out-of-declaration throw) · guard
// signature · initial entry step · seeded determinism fuzz (identical streams ⇒ identical step
// traces; can()=false ⇒ no-op).
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { createMachine, lintMachine } from './statechart.ts';

// ── Fixtures ──────────────────────────────────────────────────────────────────────────────────

// The base fixture: 2 states, 3 events, a guard, entry/exit effects, an internal self-line.
const baseDef = () => ({
  id: 'fix',
  initial: 'idle',
  context: { n: 0 },
  events: { GO: true, STOP: true, NUDGE: true },
  guards: { ready: (_ctx, _ev, ambient) => ambient.ok !== false },
  states: {
    idle: {
      on: {
        GO: { target: 'run', cond: 'ready' },
        NUDGE: { target: 'idle', assign: (c) => ({ n: c.n + 1 }) },   // internal self-line
        '*': 'ignore',
      },
    },
    run: {
      entry: [{ kind: 'arm' }],
      exit: [{ kind: 'disarm' }],
      on: { STOP: { target: 'idle' }, '*': 'ignore' },
    },
  },
});

const spySteps = () => {
  const steps = [];
  return { steps, executor: (step) => steps.push(step) };
};

// ── Lint matrix ───────────────────────────────────────────────────────────────────────────────

describe('statechart — lint matrix (every violation class)', () => {
  const cases = [
    ['unknown static target', (d) => { d.states.idle.on.GO = { target: 'nope' }; }, /unknown target 'nope'/],
    ['missing wildcard line', (d) => { delete d.states.run.on['*']; }, /missing its explicit wildcard/],
    ['event never mentioned', (d) => { d.events.PHANTOM = true; }, /'PHANTOM' never appears in a non-wildcard line/],
    ['unknown event key', (d) => { d.states.idle.on.JUMP = { target: 'run' }; }, /unknown event 'JUMP'/],
    ['unknown guard', (d) => { d.states.idle.on.GO = { target: 'run', cond: 'nope' }; }, /unknown guard 'nope'/],
    ['unreachable state', (d) => { d.states.island = { on: { '*': 'ignore' } }; }, /state 'island' is unreachable/],
    ['initial not in states', (d) => { d.initial = 'nope'; }, /initial state 'nope' is not in states/],
    ['dynamic line without targets', (d) => { d.states.idle.on.GO = { targetOf: () => 'run', targets: [] }; }, /declares no targets/],
    ['dynamic line with unknown declared target', (d) => { d.states.idle.on.GO = { targetOf: () => 'run', targets: ['run', 'nope'] }; }, /unknown declared target 'nope'/],
    ['requires with empty keys', (d) => { d.states.run.requires = { keys: [], pred: () => true, onViolate: { type: 'STOP' } }; }, /empty keys never re-evaluates/],
    ['onViolate outside the catalogue', (d) => { d.states.run.requires = { keys: ['k'], pred: () => true, onViolate: { type: 'GHOST' } }; }, /'GHOST' is not in the events catalogue/],
    ['onViolate ignored by its own state', (d) => { d.states.run.requires = { keys: ['k'], pred: () => true, onViolate: { type: 'GO' } }; }, /'GO' is ignored by this state/],
    ["reserved '*' event type", (d) => { d.events['*'] = true; }, /reserved for the wildcard/],
    ['undefined-valued event line (conditional-line residue)', (d) => { d.states.idle.on.STOP = undefined; }, /line is undefined/],
    ['undefined-valued line does not count as a mention', (d) => { d.states.run.on.STOP = undefined; }, /'STOP' never appears in a non-wildcard line/],
    ['mixed static/dynamic line (dynamically-built tables)', (d) => { d.states.idle.on.GO = { target: 'run', targetOf: () => 'run', targets: ['run'] }; }, /mixes 'target' with 'targetOf'/],
    ['mixed line still validates its DECLARED targets (runtime arm)', (d) => { d.states.idle.on.GO = { target: 'run', targetOf: () => 'run', targets: ['run', 'ghost'] }; }, /unknown declared target 'ghost'/],
    ['line with neither target nor targetOf', (d) => { d.states.idle.on.GO = { cond: 'ready' }; }, /neither 'target' nor 'targetOf'/],
  ];
  for (const [name, mutate, pattern] of cases) {
    test(`lint: ${name}`, () => {
      const def = baseDef();
      mutate(def);
      const violations = lintMachine(def);
      assert.ok(violations.some((v) => pattern.test(v)), `expected ${pattern} in:\n  ${violations.join('\n  ')}`);
      assert.throws(() => createMachine(def), pattern, 'createMachine fails loud on the same violation');
    });
  }

  test('a valid table lints clean and constructs', () => {
    assert.deepStrictEqual(lintMachine(baseDef()), []);
    const svc = createMachine(baseDef());
    assert.strictEqual(svc.state(), 'idle');
  });

  test('a CLEAN requires lints clean — onViolate resolved by an exact line AND by a wildcard transition', () => {
    // Exact-line resolution: run handles STOP directly.
    const viaExact = baseDef();
    viaExact.states.run.requires = { keys: ['visibility'], pred: () => true, onViolate: { type: 'STOP' } };
    assert.deepStrictEqual(lintMachine(viaExact), []);
    assert.strictEqual(createMachine(viaExact).state(), 'idle');
    // Wildcard-TRANSITION resolution — the canonical gesture pattern (§2bis: every gesture
    // state's '*' routes cancel/eviction): GO has no exact line in run, the '*' transition
    // handles it ⇒ the eviction is NOT « ignored ».
    const viaWildcard = baseDef();
    viaWildcard.states.run.on = { STOP: { target: 'idle' }, '*': { target: 'idle' } };
    viaWildcard.states.run.requires = { keys: ['visibility'], pred: () => true, onViolate: { type: 'GO' } };
    assert.deepStrictEqual(lintMachine(viaWildcard), []);
    createMachine(viaWildcard);
  });
});

// ── Initial entry step ────────────────────────────────────────────────────────────────────────

describe('statechart — initial entry step', () => {
  test('fires once at create: {kind: initial, event: null, entry of the initial state}', () => {
    const def = baseDef();
    def.states.idle.entry = [{ kind: 'boot' }];
    const { steps, executor } = spySteps();
    createMachine(def, { executor });
    assert.strictEqual(steps.length, 1);
    assert.deepStrictEqual(steps[0], {
      from: 'idle', to: 'idle', event: null, exit: [], entry: [{ kind: 'boot' }], kind: 'initial',
    });
  });

  test('a rest initial state with no effects costs an empty step (I-LM3)', () => {
    const { steps, executor } = spySteps();
    createMachine(baseDef(), { executor });
    assert.deepStrictEqual(steps[0].entry, []);
    assert.deepStrictEqual(steps[0].exit, []);
  });
});

// ── Transitions & the executor seam ───────────────────────────────────────────────────────────

describe('statechart — transitions through the executor seam', () => {
  test('external transition: exit of from + entry of to, in one ordered step', () => {
    const { steps, executor } = spySteps();
    const svc = createMachine(baseDef(), { executor });
    svc.send({ type: 'GO' });
    svc.send({ type: 'STOP' });
    assert.deepStrictEqual(steps.map((s) => s.kind), ['initial', 'external', 'external']);
    assert.deepStrictEqual(steps[1], {
      from: 'idle', to: 'run', event: { type: 'GO' }, exit: [], entry: [{ kind: 'arm' }], kind: 'external',
    });
    assert.deepStrictEqual(steps[2], {
      from: 'run', to: 'idle', event: { type: 'STOP' }, exit: [{ kind: 'disarm' }], entry: [], kind: 'external',
    });
  });

  test('exact-ignore does NOT fall through to a wildcard transition', () => {
    const def = baseDef();
    def.states.run.on = { STOP: 'ignore', '*': { target: 'idle' } };
    const svc = createMachine(def);
    svc.send({ type: 'GO' });
    assert.strictEqual(svc.state(), 'run');
    svc.send({ type: 'STOP' });                     // exact 'ignore' wins over '*'
    assert.strictEqual(svc.state(), 'run');
    assert.strictEqual(svc.can({ type: 'STOP' }), false);
    svc.send({ type: 'NUDGE' });                    // unlisted here → wildcard transition
    assert.strictEqual(svc.state(), 'idle');
  });

  test('dynamic target resolves by context; resolving outside the declaration throws', () => {
    const def = baseDef();
    def.states.idle.on.GO = {
      targetOf: (ctx) => (ctx.n > 0 ? 'run' : 'idle'),
      targets: ['run', 'idle'],
    };
    const svc = createMachine(def);
    svc.send({ type: 'GO' });                       // n=0 → self (internal)
    assert.strictEqual(svc.state(), 'idle');
    svc.send({ type: 'NUDGE' });                    // n=1
    svc.send({ type: 'GO' });
    assert.strictEqual(svc.state(), 'run');

    // The liar declares a lint-clean range (run stays reachable) but RESOLVES outside it.
    const bad = baseDef();
    bad.states.idle.on.GO = { targetOf: () => 'idle', targets: ['run'] };
    const svc2 = createMachine(bad);
    assert.throws(() => svc2.send({ type: 'GO' }), /outside the declared targets/);
    assert.strictEqual(svc2.state(), 'idle', 'nothing committed on a resolution throw');
  });

  test('a FAILED guard does not fall through to a wildcard TRANSITION (not taken means not taken)', () => {
    const def = baseDef();
    def.guards.never = () => false;
    def.states.idle.on.GO = { target: 'run', cond: 'never' };
    def.states.idle.on['*'] = { target: 'run' };
    const svc = createMachine(def);
    svc.send({ type: 'GO' });
    assert.strictEqual(svc.state(), 'idle', 'guard-fail ⇒ NOT taken — never the wildcard line');
    assert.strictEqual(svc.can({ type: 'GO' }), false);
    svc.send({ type: 'STOP' });                     // unlisted in idle → the wildcard transition fires
    assert.strictEqual(svc.state(), 'run');
  });

  test('guards receive (context, event, ambient) — and gate the line', () => {
    const seen = [];
    const def = baseDef();
    def.guards.ready = (ctx, ev, ambient) => { seen.push([ctx, ev, ambient]); return ambient.ok === true; };
    let ok = false;
    const svc = createMachine(def, { ambient: () => Object.freeze({ ok }) });
    svc.send({ type: 'GO' });
    assert.strictEqual(svc.state(), 'idle', 'guard false → not taken');
    ok = true;
    svc.send({ type: 'GO' });
    assert.strictEqual(svc.state(), 'run');
    assert.deepStrictEqual(seen[0][1], { type: 'GO' });
    assert.deepStrictEqual(seen[0][2], { ok: false });
    assert.deepStrictEqual(seen[1][2], { ok: true });
    assert.deepStrictEqual(seen[0][0], { n: 0 }, 'guard reads the transient machine context');
  });
});

// ── Internal vs external self-transitions ─────────────────────────────────────────────────────

describe('statechart — self-transitions', () => {
  test('internal (default): assign applies, executor NOT called, subscriber notified on ctx change', () => {
    const { steps, executor } = spySteps();
    const svc = createMachine(baseDef(), { executor });
    const notified = [];
    svc.subscribe((s, c) => notified.push([s, c.n]));
    svc.send({ type: 'NUDGE' });
    assert.strictEqual(svc.context().n, 1);
    assert.strictEqual(steps.length, 1, 'initial step only — internal never reaches the executor');
    assert.deepStrictEqual(notified, [['idle', 1]]);
  });

  test('internal assign returning the SAME context reference does not notify (taken but unchanged)', () => {
    const def = baseDef();
    def.states.idle.on.NUDGE = { target: 'idle', assign: (c) => c };
    const svc = createMachine(def);
    let count = 0;
    svc.subscribe(() => { count += 1; });
    svc.send({ type: 'NUDGE' });
    assert.strictEqual(count, 0, 'no observable change ⇒ no notification');
  });

  test('reenter: true forces the full external self-transition (exit + entry re-fire)', () => {
    const def = baseDef();
    def.states.run.on.STOP = { target: 'run', reenter: true };
    const { steps, executor } = spySteps();
    const svc = createMachine(def, { executor });
    svc.send({ type: 'GO' });
    svc.send({ type: 'STOP' });
    const last = steps[steps.length - 1];
    assert.deepStrictEqual(
      { from: last.from, to: last.to, exit: last.exit, entry: last.entry, kind: last.kind },
      { from: 'run', to: 'run', exit: [{ kind: 'disarm' }], entry: [{ kind: 'arm' }], kind: 'external' },
    );
  });
});

// ── can() matrix ──────────────────────────────────────────────────────────────────────────────

describe('statechart — can() (§2bis affordances)', () => {
  test('matrix: exact / exact-ignore / wildcard-ignore / wildcard-transition / guard', () => {
    let ok = true;
    const def = baseDef();
    def.states.run.on = { STOP: 'ignore', '*': { target: 'idle' } };
    const svc = createMachine(def, { ambient: () => Object.freeze({ ok }) });

    assert.strictEqual(svc.can({ type: 'GO' }), true, 'exact line, guard passing');
    ok = false;
    assert.strictEqual(svc.can({ type: 'GO' }), false, 'exact line, guard failing');
    ok = true;
    assert.strictEqual(svc.can({ type: 'STOP' }), false, 'wildcard-ignore on an unlisted... exact? no: idle has no STOP line → falls to "*" which is ignore');
    svc.send({ type: 'GO' });
    assert.strictEqual(svc.state(), 'run');
    assert.strictEqual(svc.can({ type: 'STOP' }), false, 'exact explicit ignore');
    assert.strictEqual(svc.can({ type: 'GO' }), true, 'unlisted → wildcard TRANSITION is can-true');
  });

  test('can() never mutates: state, context and notifications are untouched', () => {
    const svc = createMachine(baseDef());
    let count = 0;
    svc.subscribe(() => { count += 1; });
    const before = svc.context();
    svc.can({ type: 'GO' });
    svc.can({ type: 'NUDGE' });
    assert.strictEqual(svc.state(), 'idle');
    assert.strictEqual(svc.context(), before);
    assert.strictEqual(count, 0);
  });
});

// ── RTC drain ─────────────────────────────────────────────────────────────────────────────────

describe('statechart — RTC (run-to-completion)', () => {
  test('zero-duration chain (« Calme » settle): executor sends synchronously, ONE notification with the FINAL state', () => {
    // idle --PRESS--> settling (entry: settle effect completes instantly) --SETTLED--> done
    const def = {
      id: 'calm',
      initial: 'idle',
      context: {},
      events: { PRESS: true, SETTLED: true },
      states: {
        idle: { on: { PRESS: { target: 'settling' }, SETTLED: 'ignore', '*': 'ignore' } },
        settling: { entry: [{ kind: 'settle' }], on: { SETTLED: { target: 'done' }, '*': 'ignore' } },
        done: { on: { PRESS: 'ignore', '*': 'ignore' } },
      },
    };
    let svc = null;
    const steps = [];
    const executor = (step) => {
      steps.push(step);
      if (step.entry.some((fx) => fx.kind === 'settle')) svc.send({ type: 'SETTLED' });   // duration-0 settle
    };
    svc = createMachine(def, { executor });
    const notified = [];
    svc.subscribe((s) => notified.push(s));
    svc.send({ type: 'PRESS' });
    assert.strictEqual(svc.state(), 'done', 'the whole cascade ran inside one send');
    assert.deepStrictEqual(notified, ['done'], 'ONE notification, with the FINAL state — never the intermediate');
    assert.deepStrictEqual(steps.map((s) => `${s.kind}:${s.from}->${s.to}`), [
      'initial:idle->idle', 'external:idle->settling', 'external:settling->done',
    ], 'executor steps stay ordered through the drain');
  });

  test('a NET-ZERO cascade (lands back where it started, same context) does not notify — subscribers are views', () => {
    // idle --PRESS--> settling --SETTLED--> idle : both transitions run (the executor sees
    // them), but (state, context) ends identical ⇒ a pure view has nothing to re-render.
    const def = {
      id: 'netzero',
      initial: 'idle',
      context: {},
      events: { PRESS: true, SETTLED: true },
      states: {
        idle: { on: { PRESS: { target: 'settling' }, SETTLED: 'ignore', '*': 'ignore' } },
        settling: { entry: [{ kind: 'settle' }], on: { SETTLED: { target: 'idle' }, '*': 'ignore' } },
      },
    };
    let svc = null;
    const steps = [];
    const executor = (step) => {
      steps.push(step);
      if (step.entry.some((fx) => fx.kind === 'settle')) svc.send({ type: 'SETTLED' });
    };
    svc = createMachine(def, { executor });
    const notified = [];
    svc.subscribe((s) => notified.push(s));
    svc.send({ type: 'PRESS' });
    assert.strictEqual(svc.state(), 'idle');
    assert.strictEqual(steps.filter((s) => s.kind === 'external').length, 2, 'both transitions really ran');
    assert.deepStrictEqual(notified, [], 'net-zero (state, context) ⇒ zero notifications');
  });

  test('a subscriber send() re-enters the same drain and re-notifies', () => {
    const svc = createMachine(baseDef());
    const notified = [];
    svc.subscribe((s) => {
      notified.push(s);
      if (s === 'run') svc.send({ type: 'STOP' });
    });
    svc.send({ type: 'GO' });
    assert.deepStrictEqual(notified, ['run', 'idle']);
    assert.strictEqual(svc.state(), 'idle');
  });

  test('event feedback loop throws MAX_STEPS; the machine keeps its committed state and stays usable', () => {
    const def = {
      id: 'pp',
      initial: 'a',
      context: {},
      events: { PING: true },
      states: {
        a: { on: { PING: { target: 'b' }, '*': 'ignore' } },
        b: { on: { PING: { target: 'a' }, '*': 'ignore' } },
      },
    };
    const svc = createMachine(def);
    const unsub = svc.subscribe(() => svc.send({ type: 'PING' }));
    assert.throws(() => svc.send({ type: 'PING' }), /feedback loop/);
    unsub();
    assert.ok(svc.state() === 'a' || svc.state() === 'b', 'committed state survives the shed');
    const before = svc.state();
    svc.send({ type: 'PING' });
    assert.notStrictEqual(svc.state(), before, 'usable after the throw');
  });

  test('a throwing assign aborts BEFORE commit: state and context unchanged, machine usable', () => {
    const def = baseDef();
    def.states.idle.on.GO = { target: 'run', assign: () => { throw new Error('assign boom'); } };
    const svc = createMachine(def);
    assert.throws(() => svc.send({ type: 'GO' }), /assign boom/);
    assert.strictEqual(svc.state(), 'idle');
    assert.strictEqual(svc.context().n, 0);
    svc.send({ type: 'NUDGE' });
    assert.strictEqual(svc.context().n, 1, 'usable after');
  });

  test('a throwing executor propagates AFTER commit: the transition holds, the tail is shed', () => {
    const def = baseDef();
    let boom = true;
    let svc = null;
    const executor = (step) => {
      if (step.kind !== 'external') return;
      svc.send({ type: 'STOP' });                   // queue a tail…
      if (boom) throw new Error('executor boom');   // …then die before it drains
    };
    svc = createMachine(def, { executor });
    assert.throws(() => svc.send({ type: 'GO' }), /executor boom/);
    assert.strictEqual(svc.state(), 'run', 'the transition committed before the executor ran');
    boom = false;
    svc.send({ type: 'STOP' });
    assert.strictEqual(svc.state(), 'idle', 'the queued STOP tail was shed; a fresh send works');
  });

  test('mid-notify unsubscribe: the walk is over a copy (the in-flight round still delivers)', () => {
    const svc = createMachine(baseDef());
    const log = [];
    let unsubB = () => {};
    svc.subscribe((s) => { log.push(`A:${s}`); unsubB(); });
    unsubB = svc.subscribe((s) => log.push(`B:${s}`));
    svc.send({ type: 'GO' });
    svc.send({ type: 'STOP' });
    assert.deepStrictEqual(log, ['A:run', 'B:run', 'A:idle']);
  });
});

// ── Seeded determinism fuzz (metamorphic) ─────────────────────────────────────────────────────

describe('statechart — determinism fuzz (seeded, metamorphic)', () => {
  // 4-state machine where every taken line has an OBSERVABLE effect (fuzz invariant 3).
  const fuzzDef = () => ({
    id: 'fuzz',
    initial: 'a',
    context: { hops: 0 },
    events: { E1: true, E2: true, E3: true, BUMP: true },
    guards: { evenHops: (ctx) => ctx.hops % 2 === 0 },
    states: {
      a: { on: { E1: { target: 'b', assign: (c) => ({ hops: c.hops + 1 }) }, E2: 'ignore', BUMP: { target: 'a', assign: (c) => ({ hops: c.hops + 1 }) }, '*': 'ignore' } },
      b: { on: { E2: { target: 'c', cond: 'evenHops', assign: (c) => ({ hops: c.hops + 1 }) }, E3: { target: 'a', assign: (c) => ({ hops: c.hops + 1 }) }, '*': 'ignore' } },
      c: { on: { E3: { targetOf: (ctx) => (ctx.hops > 3 ? 'd' : 'a'), targets: ['d', 'a'], assign: (c) => ({ hops: c.hops + 1 }) }, '*': 'ignore' } },
      d: { on: { E1: { target: 'a', assign: (c) => ({ hops: c.hops + 1 }) }, '*': 'ignore' } },
    },
  });
  const EVENTS = ['E1', 'E2', 'E3', 'BUMP'];
  const lcg = (seed) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

  const run = (seed, len) => {
    const { steps, executor } = spySteps();
    const svc = createMachine(fuzzDef(), { executor });
    const rand = lcg(seed);
    const trace = [];
    for (let i = 0; i < len; i++) {
      const ev = { type: EVENTS[Math.floor(rand() * EVENTS.length)] };
      const could = svc.can(ev);
      const beforeState = svc.state();
      const beforeCtx = svc.context();
      svc.send(ev);
      trace.push(`${ev.type}:${svc.state()}:${svc.context().hops}`);
      if (!could) {
        assert.strictEqual(svc.state(), beforeState, `can()=false ⇒ state no-op (seed ${seed} @${i})`);
        assert.strictEqual(svc.context(), beforeCtx, `can()=false ⇒ context no-op (seed ${seed} @${i})`);
      } else {
        assert.ok(svc.state() !== beforeState || svc.context() !== beforeCtx, `can()=true ⇒ observable change (seed ${seed} @${i})`);
      }
    }
    return { trace, steps, final: [svc.state(), svc.context().hops] };
  };

  test('20 seeds × 200 events: replay-identical traces + chained executor steps + can() honesty', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const first = run(seed, 200);
      const second = run(seed, 200);
      assert.deepStrictEqual(second.trace, first.trace, `seed ${seed}: identical streams ⇒ identical traces`);
      assert.deepStrictEqual(second.final, first.final);
      // executor chain: consecutive external steps link from → to.
      const ext = first.steps.filter((s) => s.kind === 'external');
      for (let i = 1; i < ext.length; i++) {
        assert.strictEqual(ext[i].from, ext[i - 1].to, `seed ${seed}: step chain unbroken`);
      }
      const states = new Set(['a', 'b', 'c', 'd']);
      for (const s of ext) assert.ok(states.has(s.to), 'targets stay in S');
    }
  });
});
