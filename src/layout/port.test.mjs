// src/layout/port.test.mjs — F5 · the PORT revocation MATRIX (the WS-3 node gate): a generation
// counter + the discriminated union — deliberately NO statechart (§2bis drift resolution).
// Table-driven ops × states, subscription detach semantics, facade staleness (incl. the
// across-await hazard), match() dispatch, controller transition strictness, builder runtime belt,
// and the PortGeometry ⊕-contract runtime parity against CHART_GEOMETRY_FIELDS.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { createPort, portBuilder, PortStateError } from './port.ts';
import { CHART_GEOMETRY_FIELDS } from '../chart-render/geometry.ts';

// ── fake providers (spies) + a full geometry fixture ─────────────────────────────────────────

const GEOM_FIXTURE = Object.freeze({
  ...Object.fromEntries(CHART_GEOMETRY_FIELDS.map((f, i) => [f, i + 1])),
  paneH: 120,
  scaleMode: 'log',
});

function mkProviders() {
  const calls = [];
  const spy = (name, ret) => (...args) => { calls.push([name, ...args]); return ret; };
  return {
    calls,
    rect: spy('rect', { x: 1, y: 2, w: 300, h: 200 }),
    geometry: spy('geometry', GEOM_FIXTURE),
    safeArea: spy('safeArea', { top: 0, right: 8, bottom: 24, left: 0 }),
    obstacles: spy('obstacles', [{ x: 5, y: 5, w: 10, h: 10 }]),
    requestFocus: spy('requestFocus', undefined),
    notifyPaint: spy('notifyPaint', undefined),
    serialize: spy('serialize', undefined),
    hydrate: spy('hydrate', { restored: true }),
    migrateSubstrate: spy('migrateSubstrate', undefined),
    pin: spy('pin', undefined),
    setDepth: spy('setDepth', undefined),
  };
}
const mkHarness = (pane = { kind: 'solid' }) => {
  const providers = mkProviders();
  return { providers, ...createPort(providers, pane) };
};

// drive a fresh harness into a named state
const driveTo = {
  created: () => {},
  mounted: (c) => c.mount(),
  suspended: (c) => { c.mount(); c.suspend(); },
  disposed: (c) => { c.mount(); c.dispose(); },
};

describe('F5 — the PORT revocation matrix (ops × states)', () => {
  // op name → [invoke, allowed states]. Everything else must throw PortStateError with the
  // CURRENT state as the denial. This is the §22-style matrix, table-driven.
  const ARMS0 = { solid: () => 0, liquid: () => 0, floating: () => 0, spatial: () => 0 };
  const OPS = [
    ['rect', (h) => h.port.rect(), ['mounted']],
    ['geometry', (h) => h.port.geometry(), ['mounted']],
    ['safeArea', (h) => h.port.safeArea(), ['mounted']],
    ['obstacles', (h) => h.port.obstacles(), ['mounted']],
    ['requestFocus', (h) => h.port.requestFocus(), ['mounted']],
    ['notifyPaint', (h) => h.port.notifyPaint(), ['mounted']],
    ['migrateSubstrate', (h) => h.port.migrateSubstrate('texture'), ['mounted']],
    ['serialize', (h) => h.port.serialize({ s: 1 }), ['mounted', 'suspended']],
    ['hydrate', (h) => h.port.hydrate(), ['mounted', 'suspended']],
    ['onResize', (h) => h.port.onResize(() => {}), ['mounted']],
    ['onVisible', (h) => h.port.onVisible(() => {}), ['mounted']],
    ['onLayoutChange', (h) => h.port.onLayoutChange(() => {}), ['mounted']],
    ['onStateChange', (h) => h.port.onStateChange(() => {}), ['mounted', 'suspended']],
    ['match', (h) => h.match(ARMS0), ['mounted', 'suspended']],
    ['paneKind', (h) => h.pane.paneKind(), ['created', 'mounted', 'suspended']],
  ];
  for (const state of ['created', 'mounted', 'suspended', 'disposed']) {
    test(`state '${state}' — every op allows/denies exactly per the matrix`, () => {
      for (const [op, invoke, allowed] of OPS) {
        const h = mkHarness();
        driveTo[state](h.controller);
        if (allowed.includes(state)) {
          assert.doesNotThrow(() => invoke(h), `${op} must be ALLOWED in '${state}'`);
        } else {
          assert.throws(() => invoke(h), (e) => {
            assert.ok(e instanceof PortStateError, `${op} throws PortStateError`);
            assert.strictEqual(e.op, op);
            assert.strictEqual(e.denial, state, `${op} denial names the live state`);
            assert.strictEqual(e.message, `port.${op}: ${state}`);
            return true;
          }, `${op} must be DENIED in '${state}'`);
        }
      }
    });
  }

  test('allowed reads route to the providers and return their data verbatim', () => {
    const { port, providers, controller } = mkHarness();
    controller.mount();
    assert.deepStrictEqual(port.rect(), { x: 1, y: 2, w: 300, h: 200 });
    assert.deepStrictEqual(port.hydrate(), { restored: true });
    port.serialize({ stash: 42 });
    port.migrateSubstrate('quad-3d');
    assert.ok(providers.calls.some(([n, a]) => n === 'serialize' && a.stash === 42));
    assert.ok(providers.calls.some(([n, a]) => n === 'migrateSubstrate' && a === 'quad-3d'));
  });

  test('geometry() honours the ⊕ contract EXACTLY: the 17 CHART_GEOMETRY_FIELDS + paneH + scaleMode, nothing else', () => {
    const { port, controller } = mkHarness();
    controller.mount();
    const g = port.geometry();
    assert.deepStrictEqual(
      Object.keys(g).sort(),
      [...CHART_GEOMETRY_FIELDS, 'paneH', 'scaleMode'].sort(),
      'the inherited set ⊕ the two §15 extensions — exact',
    );
    assert.strictEqual(CHART_GEOMETRY_FIELDS.length, 17, 'the inherited set is the 17-field SSOT');
    assert.strictEqual(g.paneH, 120);
    assert.strictEqual(g.scaleMode, 'log');
  });

  test('LM-driven substrate migration (controller): routes + revokes; invalid outside mounted', () => {
    const h = mkHarness({ kind: 'floating', pinned: false });
    h.controller.mount();
    const genBefore = h.controller.generation();
    h.controller.migrateSubstrate('quad-3d');
    assert.ok(h.providers.calls.some(([n, k]) => n === 'migrateSubstrate' && k === 'quad-3d'), 'routed to the provider');
    assert.ok(h.controller.generation() > genBefore, 'migration revokes (generation bump)');
    // ...and it staleness-kills a facade vended before the migration:
    let leaked = null;
    h.match({ solid: () => {}, liquid: () => {}, floating: (p) => { leaked = p; }, spatial: () => {} });
    h.controller.migrateSubstrate('dom');
    assert.throws(() => leaked.pin(), (e) => e instanceof PortStateError && e.denial === 'stale-facade');
    h.controller.suspend();
    assert.throws(() => h.controller.migrateSubstrate('texture'), /invalid in 'suspended'/);
  });

  test('re-entrant transitions stop a stale emit batch (defense-in-depth — no post-revocation leak)', () => {
    // a stateChange callback disposing mid-'suspended'-batch: later subscribers never see the
    // stale 'suspended' — the re-entrant dispose's own batch takes over.
    const h1 = mkHarness();
    h1.controller.mount();
    const seen1 = [], seen2 = [];
    h1.port.onStateChange((s) => { seen1.push(s); if (s === 'suspended') h1.controller.dispose(); });
    h1.port.onStateChange((s) => seen2.push(s));
    h1.controller.suspend();
    assert.deepStrictEqual(seen1, ['suspended', 'disposed']);
    assert.deepStrictEqual(seen2, ['disposed'], 'the stale « suspended » never reached the second subscriber');
    // an onResize callback suspending mid-batch: the rest of the resize batch is dropped.
    const h2 = mkHarness();
    h2.controller.mount();
    const got = [];
    h2.port.onResize(() => { got.push('a'); h2.controller.suspend(); });
    h2.port.onResize(() => got.push('b'));
    h2.controller.emitResize({ x: 0, y: 0, w: 1, h: 1 });
    assert.deepStrictEqual(got, ['a'], 'no delivery to a revoked subscriber mid-batch');
  });
});

describe('F5 — subscriptions: revocation detaches; onStateChange is the survivor channel', () => {
  test('suspend DETACHES resize/visible/layout (no callbacks while suspended, none after resume without re-sub)', () => {
    const { port, controller } = mkHarness();
    controller.mount();
    const got = [];
    port.onResize((r) => got.push(['resize', r.w]));
    port.onVisible((v) => got.push(['visible', v]));
    port.onLayoutChange(() => got.push(['layout']));
    controller.emitResize({ x: 0, y: 0, w: 10, h: 10 });
    assert.deepStrictEqual(got, [['resize', 10]]);
    controller.suspend();
    controller.resume();
    controller.emitResize({ x: 0, y: 0, w: 20, h: 20 });
    controller.emitVisible(true);
    controller.emitLayoutChange();
    assert.deepStrictEqual(got, [['resize', 10]], 'detached at suspend — resume does NOT restore subs');
  });

  test('onStateChange survives suspend/resume ("mounted" announces the resume) and dies at dispose', () => {
    const { port, controller } = mkHarness();
    controller.mount();
    const states = [];
    port.onStateChange((s) => states.push(s));
    controller.suspend();
    controller.resume();
    controller.suspend();
    controller.resume();
    controller.dispose();
    assert.deepStrictEqual(states, ['suspended', 'mounted', 'suspended', 'mounted', 'disposed']);
  });

  test('a suspended contributor may re-subscribe onStateChange (the stash-wake channel) but nothing else', () => {
    const { port, controller } = mkHarness();
    controller.mount();
    controller.suspend();
    assert.doesNotThrow(() => port.onStateChange(() => {}));
    assert.throws(() => port.onResize(() => {}), PortStateError);
  });

  test('unsubscribe is exact (only the removed callback stops firing)', () => {
    const { port, controller } = mkHarness();
    controller.mount();
    const got = [];
    const un1 = port.onResize(() => got.push(1));
    port.onResize(() => got.push(2));
    un1();
    controller.emitResize({ x: 0, y: 0, w: 1, h: 1 });
    assert.deepStrictEqual(got, [2]);
  });
});

describe('F5 — facades: ephemeral, generation-checked; match() is the unique bridge', () => {
  test('match() dispatches each kind to its arm with the kind-typed facade', () => {
    const { controller, match } = mkHarness({ kind: 'solid' });
    controller.mount();
    assert.strictEqual(match({ solid: (p) => p.kind, liquid: () => 'x', floating: () => 'x', spatial: () => 'x' }), 'solid');
    controller.setPaneState({ kind: 'liquid' });
    assert.strictEqual(match({ solid: () => 'x', liquid: (p) => p.kind, floating: () => 'x', spatial: () => 'x' }), 'liquid');
    controller.setPaneState({ kind: 'floating', pinned: false });
    assert.strictEqual(match({ solid: () => 'x', liquid: () => 'x', floating: (p) => p.kind, spatial: () => 'x' }), 'floating');
    controller.setPaneState({ kind: 'spatial', depth: 3 });
    assert.strictEqual(match({ solid: () => 'x', liquid: () => 'x', floating: () => 'x', spatial: (p) => p.kind }), 'spatial');
  });

  test('kind-exclusive ops exist ONLY on their facade at runtime too (no pin on solid/liquid/spatial)', () => {
    const { controller, match } = mkHarness({ kind: 'solid' });
    controller.mount();
    match({
      solid: (p) => { assert.ok(!('pin' in p) && !('setDepth' in p)); return 0; },
      liquid: () => 0, floating: () => 0, spatial: () => 0,
    });
    controller.setPaneState({ kind: 'spatial', depth: 0 });
    match({
      solid: () => 0, liquid: () => 0, floating: () => 0,
      spatial: (p) => { assert.ok(!('pin' in p) && 'setDepth' in p); return 0; },
    });
  });

  test('facade ops route to the layout effect hooks while current', () => {
    const h = mkHarness({ kind: 'floating', pinned: false });
    h.controller.mount();
    h.match({ solid: () => {}, liquid: () => {}, floating: (p) => p.pin(), spatial: () => {} });
    assert.ok(h.providers.calls.some(([n]) => n === 'pin'));
    h.controller.setPaneState({ kind: 'spatial', depth: 1 });
    h.match({ solid: () => {}, liquid: () => {}, floating: () => {}, spatial: (p) => p.setDepth(7) });
    assert.ok(h.providers.calls.some(([n, z]) => n === 'setDepth' && z === 7));
  });

  test('a facade held across a TRANSITION is stale — deterministic PortStateError, effect NEVER runs', () => {
    for (const revoke of [
      (c) => c.suspend(),                                        // lifecycle transition
      (c) => c.setPaneState({ kind: 'floating', pinned: true }), // pane-kind/data commit
      (c) => { c.suspend(); c.resume(); },                       // even a round-trip revokes (gen moved)
    ]) {
      const h = mkHarness({ kind: 'floating', pinned: false });
      h.controller.mount();
      let leaked = null;
      h.match({ solid: () => {}, liquid: () => {}, floating: (p) => { leaked = p; }, spatial: () => {} });
      revoke(h.controller);
      assert.throws(() => leaked.pin(), (e) => e instanceof PortStateError && e.denial === 'stale-facade');
      assert.ok(!h.providers.calls.some(([n]) => n === 'pin'), 'the stale effect never reached the store');
    }
  });

  test('the across-await hazard: a transition during the await staleness-kills the facade', async () => {
    const h = mkHarness({ kind: 'spatial', depth: 0 });
    h.controller.mount();
    let leaked = null;
    h.match({ solid: () => {}, liquid: () => {}, floating: () => {}, spatial: (p) => { leaked = p; } });
    await Promise.resolve().then(() => h.controller.setPaneState({ kind: 'spatial', depth: 9 }));
    assert.throws(() => leaked.setDepth(1), (e) => e instanceof PortStateError && e.denial === 'stale-facade');
  });

  test('match() on suspended vends (kind readable) but facade ops hit the state gate; disposed denies match itself', () => {
    const h = mkHarness({ kind: 'floating', pinned: false });
    h.controller.mount();
    h.controller.suspend();
    const facade = h.match({ solid: () => null, liquid: () => null, floating: (p) => p, spatial: () => null });
    assert.strictEqual(facade.kind, 'floating');
    assert.throws(() => facade.pin(), (e) => e instanceof PortStateError && e.denial === 'suspended');
    h.controller.dispose();
    assert.throws(() => h.match({ solid: () => 0, liquid: () => 0, floating: () => 0, spatial: () => 0 }),
      (e) => e instanceof PortStateError && e.op === 'match' && e.denial === 'disposed');
    assert.throws(() => h.pane.paneKind(), (e) => e instanceof PortStateError && e.denial === 'disposed');
  });
});

describe('F5 — controller: single-writer strictness + generation monotonicity', () => {
  test('invalid transitions THROW (an LM bug is never smoothed over)', () => {
    const a = mkHarness(); assert.throws(() => a.controller.suspend(), /invalid transition from 'created'/);
    const b = mkHarness(); assert.throws(() => b.controller.resume(), /invalid transition from 'created'/);
    const c = mkHarness(); c.controller.mount(); assert.throws(() => c.controller.mount(), /invalid transition from 'mounted'/);
    const d = mkHarness(); d.controller.mount(); assert.throws(() => d.controller.resume(), /invalid transition from 'mounted'/);
    const e = mkHarness(); e.controller.mount(); e.controller.dispose();
    assert.throws(() => e.controller.dispose(), /invalid transition from 'disposed'/);
    assert.throws(() => e.controller.mount(), /invalid transition from 'disposed'/);
    const f = mkHarness(); assert.doesNotThrow(() => f.controller.dispose(), 'created → disposed is legal (built then discarded)');
  });

  test('generation strictly increases on every revoking event (transitions, kind change, substrate migration)', () => {
    const { port, controller } = mkHarness({ kind: 'solid' });
    const gens = [controller.generation()];
    controller.mount(); gens.push(controller.generation());
    controller.setPaneState({ kind: 'spatial', depth: 0 }); gens.push(controller.generation());
    port.migrateSubstrate('texture'); gens.push(controller.generation());
    controller.suspend(); gens.push(controller.generation());
    controller.resume(); gens.push(controller.generation());
    controller.dispose(); gens.push(controller.generation());
    for (let i = 1; i < gens.length; i++) assert.ok(gens[i] > gens[i - 1], `gen[${i}] ${gens[i]} > ${gens[i - 1]}`);
  });

  test('paneState introspection follows setPaneState', () => {
    const { controller } = mkHarness({ kind: 'floating', pinned: false });
    assert.deepStrictEqual(controller.paneState(), { kind: 'floating', pinned: false });
    controller.setPaneState({ kind: 'floating', pinned: true });
    assert.deepStrictEqual(controller.paneState(), { kind: 'floating', pinned: true });
  });
});

describe('F5 — builder: runtime belt under the compile-time type-state', () => {
  test('the full chain (either step order) builds a working harness', () => {
    const p = mkProviders();
    for (const harness of [
      portBuilder().withProviders(p).withPane({ kind: 'solid' }).build(),
      portBuilder().withPane({ kind: 'solid' }).withProviders(p).build(),
    ]) {
      harness.controller.mount();
      assert.deepStrictEqual(harness.port.rect(), { x: 1, y: 2, w: 300, h: 200 });
    }
  });

  test('build() without the required steps throws at runtime (type-state is never the only guard)', () => {
    assert.throws(() => portBuilder().build(), /providers and pane are required/);
    assert.throws(() => portBuilder().withProviders(mkProviders()).build(), /providers and pane are required/);
    assert.throws(() => portBuilder().withPane({ kind: 'solid' }).build(), /providers and pane are required/);
  });

  test('builder steps are immutable accumulators (a partial chain can fork safely)', () => {
    const partial = portBuilder().withProviders(mkProviders());
    const a = partial.withPane({ kind: 'solid' }).build();
    const b = partial.withPane({ kind: 'liquid' }).build();
    a.controller.mount(); b.controller.mount();
    assert.strictEqual(a.pane.paneKind(), 'solid');
    assert.strictEqual(b.pane.paneKind(), 'liquid');
  });
});
