// src/layout/matter-state.test.mjs — P-LM wave-1 gate for the Matter FSM (§22 statechart
// family, the éviction rows + §2bis hydration): both tables lint clean · initialMatterState
// matrix (total, structural) · full lifecycle walk (grab/settle/lift/surface) · the three
// matter-side evictions LIVE on the bus (SURFACE_LOST, SETTLE_NOW dynamic-to-rest, floating
// internal no-op) · entry-time « Calme » settle · hydrate-into-violated-spatial (the T3
// buffered path) · LIFT_SPATIAL affordance guard (can()) · rest threading through CANCEL ·
// alwaysSolid inertness · seeded determinism storm.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { matterMachineDef, alwaysSolidMachineDef, initialMatterState } from './matter-state.ts';
import { lintMachine } from './statechart.ts';
import { runMachine } from './effect-runtime.ts';
import { createContextBus } from './context-bus.ts';

const fakeFrames = () => ({ queue() { return () => {}; } });
const fakeTimers = () => ({ setTimeout() { return 0; }, clearTimeout() {} });

const boot = (busInit, initial = 'solid') => {
  const bus = createContextBus(busInit);
  const errors = [];
  const fx = [];                                   // the palier-3 declared-effect log (order matters)
  const { service, runtime } = runMachine(matterMachineDef({ id: 'pane-1', initial }), {
    bus, frames: fakeFrames(), timers: fakeTimers(),
    handlers: { 'skin-grab': () => fx.push('grab'), 'skin-settle': () => fx.push('settle') },
    onError: (err, where) => errors.push([String(err), where]),
  });
  return { bus, service, runtime, errors, fx };
};

describe('matter-state — tables lint clean', () => {
  test('the four-state def and the alwaysSolid def both pass every table lint', () => {
    assert.deepStrictEqual(lintMachine(matterMachineDef({ id: 'p', initial: 'solid' })), []);
    assert.deepStrictEqual(lintMachine(matterMachineDef({ id: 'p', initial: 'floating' })), []);
    assert.deepStrictEqual(lintMachine(matterMachineDef({ id: 'p', initial: 'spatial' })), []);
    assert.deepStrictEqual(lintMachine(alwaysSolidMachineDef({ id: 'p' })), []);
  });
});

describe('matter-state — palier-3 declared skin effects (the §2bis additive edit)', () => {
  test('LIQUID declares skin-grab at entry and skin-settle at exit — and ONLY liquid declares', () => {
    const def = matterMachineDef({ id: 'p', initial: 'solid' });
    assert.deepStrictEqual(def.states.liquid.entry, [{ kind: 'skin-grab' }]);
    assert.deepStrictEqual(def.states.liquid.exit, [{ kind: 'skin-settle' }]);
    for (const s of ['solid', 'floating', 'spatial']) {
      assert.strictEqual(def.states[s].entry, undefined, `${s}: a rest state costs nothing (I-LM3)`);
      assert.strictEqual(def.states[s].exit, undefined, `${s}: no exit effect either`);
    }
  });

  test('a grab→settle round trip fires grab THEN settle, exactly once each', () => {
    const { service, fx } = boot({ reducedMotion: false });
    service.send({ type: 'GRAB', rest: 'floating' });
    assert.deepStrictEqual(fx, ['grab'], 'entry fired at GRAB');
    service.send({ type: 'SETTLE_FLOAT' });
    assert.deepStrictEqual(fx, ['grab', 'settle'], 'exit fired at settle — no double-fire');
    service.send({ type: 'SETTLE_FLOAT' });        // noise in floating: explicit ignore
    assert.deepStrictEqual(fx, ['grab', 'settle'], 'ignored events fire nothing');
  });

  test('ENTRY-TIME « Calme » violation still runs the full grab→settle pair (same drain)', () => {
    const { service, fx } = boot({ reducedMotion: true });
    service.send({ type: 'GRAB', rest: 'solid' });
    assert.strictEqual(service.state(), 'solid', 'evicted back to the carried rest');
    assert.deepStrictEqual(fx, ['grab', 'settle'],
      'the conductor sees BOTH edges even for a zero-duration liquid — its snap path keys on this');
  });
});

describe('matter-state — initialMatterState (§2bis hydration)', () => {
  test('matrix: every placement kind maps to its settled state (LIQUID never hydrates)', () => {
    const cases = [
      [{ kind: 'cell' }, 'solid'],
      [{ kind: 'float' }, 'floating'],
      [{ kind: 'spatial' }, 'spatial'],
      [{ kind: 'stash' }, 'solid'],
    ];
    for (const [placement, expected] of cases) {
      assert.strictEqual(initialMatterState(placement), expected, placement.kind);
    }
  });

  test('structural: richer store placements assign (extra fields ride along)', () => {
    assert.strictEqual(initialMatterState({ kind: 'float', pinned: true, x: 10, y: 20, z: 3 }), 'floating');
    assert.strictEqual(initialMatterState({ kind: 'spatial', anchorMode: 'chart', zNorm: 0.5 }), 'spatial');
  });
});

describe('matter-state — lifecycle walk', () => {
  test('solid → grab → liquid → settle-float → floating → grab → liquid → settle-dock → solid', () => {
    const h = boot();
    assert.strictEqual(h.service.state(), 'solid');
    h.service.send({ type: 'GRAB', rest: 'solid' });
    assert.strictEqual(h.service.state(), 'liquid');
    h.service.send({ type: 'SETTLE_FLOAT' });
    assert.strictEqual(h.service.state(), 'floating');
    h.service.send({ type: 'GRAB', rest: 'floating' });
    assert.strictEqual(h.service.state(), 'liquid');
    assert.strictEqual(h.service.context().rest, 'floating', 'GRAB carried its rest');
    h.service.send({ type: 'SETTLE_DOCK' });
    assert.strictEqual(h.service.state(), 'solid');
  });

  test('lift to spatial from liquid AND from floating (cell present); surface returns floating', () => {
    const h = boot({ hostChartCell: 'cell-a' });
    h.service.send({ type: 'GRAB', rest: 'solid' });
    h.service.send({ type: 'LIFT_SPATIAL' });
    assert.strictEqual(h.service.state(), 'spatial', 'liquid lifts');
    h.service.send({ type: 'SURFACE' });
    assert.strictEqual(h.service.state(), 'floating', '« remonter » lands floating');
    h.service.send({ type: 'LIFT_SPATIAL' });
    assert.strictEqual(h.service.state(), 'spatial', 'floating lifts too');
  });

  test('CANCEL returns to the GRAB-carried rest (both kinds)', () => {
    for (const rest of ['solid', 'floating']) {
      const h = boot(undefined, rest === 'floating' ? 'floating' : 'solid');
      h.service.send({ type: 'GRAB', rest });
      h.service.send({ type: 'CANCEL' });
      assert.strictEqual(h.service.state(), rest, `rest=${rest}`);
    }
  });

  test('noise events are deliberately ignored (GRAB mid-liquid, GRAB in spatial, unknown-state routing)', () => {
    const h = boot({ hostChartCell: 'c' });
    h.service.send({ type: 'GRAB', rest: 'solid' });
    h.service.send({ type: 'GRAB', rest: 'floating' });
    assert.strictEqual(h.service.context().rest, 'solid', 'second grab ignored (single driver)');
    h.service.send({ type: 'LIFT_SPATIAL' });
    h.service.send({ type: 'GRAB', rest: 'solid' });
    assert.strictEqual(h.service.state(), 'spatial', 'spatial drags move the quad, not the matter');
  });
});

describe('matter-state — the three matter-side evictions (live on the bus)', () => {
  test('SPATIAL: hostChartCell dying resurfaces the pane FLOATING (SURFACE_LOST)', () => {
    const h = boot({ hostChartCell: 'cell-a' });
    h.service.send({ type: 'GRAB', rest: 'solid' });
    h.service.send({ type: 'LIFT_SPATIAL' });
    assert.strictEqual(h.service.state(), 'spatial');
    h.bus.set('hostChartCell', null);
    assert.strictEqual(h.service.state(), 'floating', 'evicted by the reactive guard');
  });

  test('LIQUID: « Calme » flipping on settles IMMEDIATELY to the carried rest (dynamic line)', () => {
    for (const rest of ['solid', 'floating']) {
      const h = boot(undefined, rest === 'floating' ? 'floating' : 'solid');
      h.service.send({ type: 'GRAB', rest });
      assert.strictEqual(h.service.state(), 'liquid');
      h.bus.set('reducedMotion', true);
      assert.strictEqual(h.service.state(), rest, `settled to rest=${rest}`);
    }
  });

  test('FLOATING under « Calme » STAYS floating (placement is not an effect) — silent no-op', () => {
    const h = boot(undefined, 'floating');
    const notified = [];
    h.service.subscribe((s) => notified.push(s));
    h.bus.set('reducedMotion', true);
    assert.strictEqual(h.service.state(), 'floating');
    assert.deepStrictEqual(notified, [], 'internal self-line with no context change: zero notifications');
    assert.deepStrictEqual(h.errors, [], 'and no feedback loop swallowed by the per-guard try — a reenter:true mutant would MAX_STEPS here');
  });

  test('ENTRY-TIME « Calme »: grabbing under reduced motion settles back within the same drain', () => {
    const h = boot({ reducedMotion: true });
    h.service.send({ type: 'GRAB', rest: 'solid' });
    assert.strictEqual(h.service.state(), 'solid', 'entered liquid, evicted immediately');
  });

  test('hydrating INTO a violated spatial evicts at bind (the T3 buffered path)', () => {
    const h = boot({ hostChartCell: null }, 'spatial');
    assert.strictEqual(h.service.state(), 'floating', 'no host cell at hydration → resurfaced');
  });

  test('hydrating into a HEALTHY spatial stays spatial', () => {
    const h = boot({ hostChartCell: 'cell-a' }, 'spatial');
    assert.strictEqual(h.service.state(), 'spatial');
  });

  test('« Calme » never blocks a PLACEMENT: a docked pane still lifts to spatial (solid line)', () => {
    const h = boot({ reducedMotion: true, hostChartCell: 'cell-a' });
    h.service.send({ type: 'GRAB', rest: 'solid' });
    assert.strictEqual(h.service.state(), 'solid', 'liquid was instantly evicted by Calme');
    assert.strictEqual(h.service.can({ type: 'LIFT_SPATIAL' }), true, 'the placement affordance survives');
    h.service.send({ type: 'LIFT_SPATIAL' });
    assert.strictEqual(h.service.state(), 'spatial', 'placement is not an effect — spatial stays reachable');
    h.bus.set('reducedMotion', false);
    assert.strictEqual(h.service.state(), 'spatial', 'and parked spatial never cares about Calme');
  });
});

describe('matter-state — LIFT_SPATIAL affordance (can())', () => {
  test('matrix: can(LIFT_SPATIAL) tracks the host cell, per state', () => {
    const h = boot();
    assert.strictEqual(h.service.can({ type: 'LIFT_SPATIAL' }), false, 'solid never lifts');
    h.service.send({ type: 'GRAB', rest: 'solid' });
    assert.strictEqual(h.service.can({ type: 'LIFT_SPATIAL' }), false, 'no cell → greyed');
    h.bus.set('hostChartCell', 'cell-a');
    assert.strictEqual(h.service.can({ type: 'LIFT_SPATIAL' }), true, 'cell present → afforded');
    h.bus.set('hostChartCell', null);
    assert.strictEqual(h.service.can({ type: 'LIFT_SPATIAL' }), false);
    h.service.send({ type: 'LIFT_SPATIAL' });
    assert.strictEqual(h.service.state(), 'liquid', 'a greyed affordance is also a dead event');
  });
});

describe('matter-state — alwaysSolid variant', () => {
  test('every event is inert; no guard, no bus coupling', () => {
    const bus = createContextBus({ reducedMotion: true, hostChartCell: 'c' });
    const { service } = runMachine(alwaysSolidMachineDef({ id: 'orderbook' }), {
      bus, frames: fakeFrames(), timers: fakeTimers(), handlers: {},
      onError: () => { throw new Error('unreachable'); },
    });
    const notified = [];
    service.subscribe((s) => notified.push(s));
    for (const ev of [
      { type: 'GRAB', rest: 'floating' }, { type: 'SETTLE_FLOAT' }, { type: 'LIFT_SPATIAL' },
      { type: 'SURFACE' }, { type: 'SURFACE_LOST' }, { type: 'SETTLE_NOW' }, { type: 'CANCEL' },
      { type: 'SETTLE_DOCK' },
    ]) {
      assert.strictEqual(service.can(ev), false, `${ev.type} is greyed`);
      service.send(ev);
      assert.strictEqual(service.state(), 'solid');
    }
    bus.set('reducedMotion', false);
    bus.set('hostChartCell', null);
    assert.strictEqual(service.state(), 'solid');
    assert.deepStrictEqual(notified, [], 'stone-deaf by design');
  });
});

describe('matter-state — seeded determinism storm', () => {
  test('10 seeds × 300 events: state stays in the 4-set, replay-identical, liquid only mid-gesture', () => {
    const lcg = (seed) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const EVENTS = [
      () => ({ type: 'GRAB', rest: 'solid' }), () => ({ type: 'GRAB', rest: 'floating' }),
      () => ({ type: 'SETTLE_DOCK' }), () => ({ type: 'SETTLE_FLOAT' }),
      () => ({ type: 'LIFT_SPATIAL' }), () => ({ type: 'SURFACE' }),
      () => ({ type: 'SETTLE_NOW' }), () => ({ type: 'CANCEL' }),
    ];
    const STATES = new Set(['solid', 'liquid', 'floating', 'spatial']);
    const run = (seed) => {
      const h = boot({ hostChartCell: 'c' });
      const rand = lcg(seed);
      const trace = [];
      for (let i = 0; i < 300; i++) {
        const ev = EVENTS[Math.floor(rand() * EVENTS.length)]();
        h.service.send(ev);
        const s = h.service.state();
        assert.ok(STATES.has(s), `seed ${seed}: state in the 4-set`);
        if (ev.type === 'CANCEL' || ev.type === 'SETTLE_NOW') {
          assert.notStrictEqual(s, 'liquid', `seed ${seed}: a settle/cancel never leaves liquid behind`);
        }
        trace.push(`${ev.type}:${s}`);
      }
      return trace;
    };
    for (let seed = 1; seed <= 10; seed++) {
      assert.deepStrictEqual(run(seed), run(seed), `seed ${seed}: deterministic replay`);
    }
  });
});
