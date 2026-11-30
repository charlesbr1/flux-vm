// src/layout/context-bus.test.mjs — P-LM wave-1 gate for the ambient-context bus: well-known
// key golden · get/set/subscribe semantics (IDENTITY change detection: Object.is, never
// deep-equality) · FIFO queued delivery (publish order for every subscriber, never
// stale-after-fresh; store commits before delivery; feedback-loop guard) · copy-stable
// subscriber walk (mid-batch (un)subscribe) · snapshot frozen/detached · ownership-transfer
// deep-freeze (shape matrix + cycles + constructor path).
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { createContextBus, WELL_KNOWN_CONTEXT_KEYS } from './context-bus.ts';

describe('context-bus — well-known keys', () => {
  test('golden list, frozen', () => {
    assert.deepStrictEqual([...WELL_KNOWN_CONTEXT_KEYS], [
      'asset', 'tf', 'focusedPane', 'hostChartCell', 'reducedMotion', 'linkGroup', 'visibility',
    ]);
    assert.ok(Object.isFrozen(WELL_KNOWN_CONTEXT_KEYS));
  });
});

describe('context-bus — get/set/subscribe (identity change detection)', () => {
  test('subscribe fires on actual change only (Object.is: ref-stable, NaN-stable)', () => {
    const bus = createContextBus({ asset: 'btc' });
    assert.strictEqual(bus.get('asset'), 'btc');
    const got = [];
    const unsub = bus.subscribe('asset', (v) => got.push(v));
    bus.set('asset', 'eth');
    bus.set('asset', 'eth');                       // unchanged (Object.is) → no fire
    bus.set('asset', NaN);
    bus.set('asset', NaN);                         // Object.is(NaN, NaN) → no fire
    assert.deepStrictEqual(got, ['eth', NaN]);
    unsub();
    bus.set('asset', 'sol');
    assert.deepStrictEqual(got, ['eth', NaN], 'unsubscribed');
  });

  test('an equal-but-FRESH object fires (identity, never deep-equality)', () => {
    const first = { a: 1 };
    const bus = createContextBus();
    bus.set('k', first);
    const got = [];
    bus.subscribe('k', (v) => got.push(v));
    const fresh = { a: 1 };
    bus.set('k', fresh);                           // deep-equal but a new reference → fires
    assert.strictEqual(got.length, 1);
    assert.strictEqual(got[0], fresh);
    bus.set('k', fresh);                           // same reference → silent
    assert.strictEqual(got.length, 1);
  });

  test('absent key reads undefined; distinct keys are isolated', () => {
    const bus = createContextBus();
    assert.strictEqual(bus.get('nope'), undefined);
    const a = [], b = [];
    bus.subscribe('ka', (v) => a.push(v));
    bus.subscribe('kb', (v) => b.push(v));
    bus.set('ka', 1);
    assert.deepStrictEqual(a, [1]);
    assert.deepStrictEqual(b, []);
  });

  test('unsubscribe is idempotent; sibling subscribers unaffected', () => {
    const bus = createContextBus();
    const a = [], b = [];
    const unsubA = bus.subscribe('k', (v) => a.push(v));
    bus.subscribe('k', (v) => b.push(v));
    unsubA();
    unsubA();                                      // second call: no-op
    bus.set('k', 7);
    assert.deepStrictEqual(a, []);
    assert.deepStrictEqual(b, [7]);
  });

  test('primitive value matrix round-trips through the store', () => {
    const cases = [1, 'x', true, null, NaN, 0, ''];
    const bus = createContextBus();
    cases.forEach((v, i) => {
      const key = `k${i}`;
      bus.set(key, v);
      assert.ok(Object.is(bus.get(key), v), `case ${i}`);
    });
  });
});

describe('context-bus — delivery: FIFO publish order, copy-stable walk', () => {
  test('insertion-ordered delivery within a batch', () => {
    const bus = createContextBus();
    const log = [];
    bus.subscribe('k', (v) => log.push(`A:${v}`));
    bus.subscribe('k', (v) => log.push(`B:${v}`));
    bus.set('k', 1);
    assert.deepStrictEqual(log, ['A:1', 'B:1']);
  });

  test('re-entrant set() is QUEUED: every subscriber sees publish order, never stale-after-fresh', () => {
    const bus = createContextBus();
    const log = [];
    bus.subscribe('k', (v) => { log.push(`A:${v}`); if (v === 1) bus.set('k', 2); });
    bus.subscribe('k', (v) => log.push(`B:${v}`));
    bus.set('k', 1);
    assert.deepStrictEqual(log, ['A:1', 'B:1', 'A:2', 'B:2'], 'batch 1 completes before the nested publish delivers');
    assert.strictEqual(bus.get('k'), 2);
  });

  test('the store commits BEFORE delivery: get() inside a callback reads the latest value', () => {
    const bus = createContextBus();
    const seen = [];
    bus.subscribe('k', (v) => { if (v === 1) { bus.set('other', 9); seen.push(bus.get('other')); } });
    bus.set('k', 1);
    assert.deepStrictEqual(seen, [9], 'the queued delivery lags, the store does not');
  });

  test('cross-key re-entrancy keeps global publish order', () => {
    const bus = createContextBus();
    const log = [];
    bus.subscribe('a', (v) => { log.push(`a:${v}`); bus.set('b', v * 10); });
    bus.subscribe('b', (v) => log.push(`b:${v}`));
    bus.set('a', 1);
    bus.set('a', 2);
    assert.deepStrictEqual(log, ['a:1', 'b:10', 'a:2', 'b:20']);
  });

  test('mid-batch unsubscribe: the walk is over a COPY (the in-flight batch still delivers)', () => {
    const bus = createContextBus();
    const log = [];
    let unsubB = () => {};
    bus.subscribe('k', (v) => { log.push(`A:${v}`); unsubB(); });
    unsubB = bus.subscribe('k', (v) => log.push(`B:${v}`));
    bus.set('k', 1);
    bus.set('k', 2);
    assert.deepStrictEqual(log, ['A:1', 'B:1', 'A:2'], 'B received the in-flight batch, then never again');
  });

  test('mid-batch subscribe: the newcomer joins from the NEXT batch', () => {
    const bus = createContextBus();
    const log = [];
    let armed = false;
    bus.subscribe('k', (v) => {
      log.push(`A:${v}`);
      if (!armed) { armed = true; bus.subscribe('k', (w) => log.push(`C:${w}`)); }
    });
    bus.set('k', 1);
    bus.set('k', 2);
    assert.deepStrictEqual(log, ['A:1', 'A:2', 'C:2'], 'C missed the batch it was born in');
  });

  test('a throwing subscriber propagates to set(), skips the batch siblings and sheds the queued tail (store keeps commits)', () => {
    const bus = createContextBus();
    const log = [];
    bus.subscribe('k', (v) => { log.push(`A:${v}`); if (v === 1) bus.set('tail', 'queued'); });
    bus.subscribe('k', (v) => { if (v === 1) throw new Error('boom'); log.push(`B:${v}`); });
    bus.subscribe('k', (v) => log.push(`C:${v}`));
    const tailLog = [];
    bus.subscribe('tail', (v) => tailLog.push(v));
    assert.throws(() => bus.set('k', 1), /boom/, 'the throw reaches the publishing caller');
    assert.deepStrictEqual(log, ['A:1'], 'the batch siblings after the throw were skipped');
    assert.deepStrictEqual(tailLog, [], 'the queued re-entrant tail was shed');
    assert.strictEqual(bus.get('k'), 1, 'the failing publish COMMITTED (only delivery is lost)');
    assert.strictEqual(bus.get('tail'), 'queued', 'the shed tail COMMITTED too');
    bus.set('k', 2);
    assert.deepStrictEqual(log, ['A:1', 'A:2', 'B:2', 'C:2'], 'the bus stays usable');
  });

  test('head-of-batch throw: every sibling is skipped; later publishes deliver normally', () => {
    const bus = createContextBus();
    const log = [];
    bus.subscribe('k', (v) => { if (v === 1) throw new Error('head'); log.push(`A:${v}`); });
    bus.subscribe('k', (v) => log.push(`B:${v}`));
    assert.throws(() => bus.set('k', 1), /head/);
    assert.deepStrictEqual(log, [], 'nothing delivered past the head throw');
    bus.set('k', 2);
    assert.deepStrictEqual(log, ['A:2', 'B:2']);
  });

  test('feedback loop throws MAX_DRAIN instead of hanging; the bus stays usable', () => {
    const bus = createContextBus();
    let n = 0;
    bus.subscribe('k', () => bus.set('k', (n += 1)));
    assert.throws(() => bus.set('k', -1), /feedback loop/);
    const got = [];
    bus.subscribe('j', (v) => got.push(v));
    bus.set('j', 'alive');
    assert.deepStrictEqual(got, ['alive'], 'the queue tail was shed, the bus survived');
  });
});

describe('context-bus — snapshot: frozen, detached', () => {
  test('snapshot() is frozen and DETACHED (later sets never mutate an issued snapshot)', () => {
    const bus = createContextBus({ tf: '1d' });
    const snap = bus.snapshot();
    assert.ok(Object.isFrozen(snap));
    bus.set('tf', '1h');
    assert.strictEqual(snap.tf, '1d', 'the pass input is immutable');
    assert.strictEqual(bus.snapshot().tf, '1h');
  });

  test('snapshot reflects well-known and open keys alike', () => {
    const bus = createContextBus({ asset: 'btc' });
    bus.set('app.custom', 42);
    const snap = bus.snapshot();
    assert.strictEqual(snap.asset, 'btc');
    assert.strictEqual(snap['app.custom'], 42);
    assert.deepStrictEqual(bus.snapshot(), { asset: 'btc', 'app.custom': 42 });
  });

  test('empty bus snapshots to a frozen empty record', () => {
    const snap = createContextBus().snapshot();
    assert.deepStrictEqual(snap, {});
    assert.ok(Object.isFrozen(snap));
  });
});

describe('context-bus — ownership transfer (deep-freeze)', () => {
  test('shape matrix: published values are frozen at every depth', () => {
    const cases = [
      ['object', { a: { b: { c: 1 } } }, (v) => [v, v.a, v.a.b]],
      ['array', [1, [2, [3]]], (v) => [v, v[1], v[1][1]]],
      ['mixed', { list: [{ x: 1 }] }, (v) => [v, v.list, v.list[0]]],
    ];
    for (const [name, value, nodes] of cases) {
      const bus = createContextBus();
      bus.set('k', value);
      for (const node of nodes(bus.get('k'))) assert.ok(Object.isFrozen(node), `${name}: frozen at depth`);
    }
  });

  test('constructor path freezes initial values too', () => {
    const bus = createContextBus({ 'app.cfg': { nested: { deep: true } } });
    const v = bus.get('app.cfg');
    assert.ok(Object.isFrozen(v) && Object.isFrozen(v.nested));
  });

  test('a caller-pre-frozen SHELL still gets its children frozen (ownership transfer is unconditional)', () => {
    const bus = createContextBus();
    bus.set('k', Object.freeze({ rect: { w: 100 } }));
    const v = bus.get('k');
    assert.ok(Object.isFrozen(v.rect), 'the child of a pre-frozen shell is frozen too');
    assert.throws(() => { v.rect.w = 999; }, TypeError, 'no mutable smuggling past the bus');
    assert.strictEqual(bus.get('k').rect.w, 100);
  });

  test('cycle-safe: a self-referential value freezes without recursing forever', () => {
    const bus = createContextBus();
    const o = { name: 'cyc' };
    o.self = o;
    bus.set('k', o);
    assert.ok(Object.isFrozen(bus.get('k')));
    assert.strictEqual(bus.get('k').self, o, 'structure intact');
  });

  test('subscribers receive the FROZEN value (the same committed reference)', () => {
    const bus = createContextBus();
    let seen = null;
    bus.subscribe('k', (v) => { seen = v; });
    const raw = { m: 1 };
    bus.set('k', raw);
    assert.strictEqual(seen, raw, 'frozen in place — same reference');
    assert.ok(Object.isFrozen(seen));
    assert.throws(() => { seen.m = 2; }, TypeError, 'strict-mode mutation of a frozen value throws');
  });
});
