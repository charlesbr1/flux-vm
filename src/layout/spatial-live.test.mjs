// src/layout/spatial-live.test.mjs — P5 S6 live re-capture gates (DESIGN-p5-spatial §9):
// trailing 30 Hz coalescing · poison-to-full (absent/degenerate/outside/overflow) · D4
// STRICT boundaries (< 50 % area, < 10 rects) · overlap merge (disjoint list, exact area) ·
// budget DEFERS never drops · governor badge stop + §16.1 mandatory restore · in-flight
// re-dirty · raster-failure self-heal · proxy slow cadence + title triggers · exits total.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createSpatialLive, MAX_DIRTY_RECTS, DIRTY_AREA_FRAC, PROXY_CADENCE_MS } from './spatial-live.ts';

function harness({ quality = 'live', should = true, raster = null } = {}) {
  let clock = 0;
  const timerQ = [];
  const timers = {
    setTimeout: (cb, ms) => { const t = { cb, at: clock + ms, dead: false }; timerQ.push(t); return t; },
    clearTimeout: (t) => { if (t) t.dead = true; },
  };
  const fire = async (adv) => {
    clock += adv;
    for (const t of timerQ.splice(0).filter((x) => !x.dead)) {
      if (t.at <= clock) t.cb(); else timerQ.push(t);
    }
    for (let i = 0; i < 30; i++) await Promise.resolve();   // sequential crop awaits need turns
  };
  const calls = { raster: [], full: [], dirty: [], ensure: [], badge: [], errors: [] };
  const q = { v: quality };
  const b = { v: should };
  const live = createSpatialLive({
    rasterPane: raster ?? (async (paneId, crop) => { calls.raster.push([paneId, crop === null ? null : { ...crop }]); return { bitmap: { of: paneId }, w: 400, h: 280 }; }),
    tx: {
      full: (p, bm, w, h) => calls.full.push([p, w, h]),
      dirty: (p, bm, r) => calls.dirty.push([p, { ...r }]),
    },
    budget: { shouldRecapture: () => b.v },
    quality: () => q.v,
    ensureProxy: (p) => calls.ensure.push(p),
    onBadge: (p, on) => calls.badge.push([p, on]),
    timers, now: () => clock,
    onError: (e, w) => calls.errors.push([String(e), w]),
  });
  return { live, calls, q, b, fire, timerCount: () => timerQ.filter((t) => !t.dead).length };
}

describe('spatial-live — coalescing (§9: trailing ≥ minRecaptureMs, 30 Hz cap)', () => {
  test('N notifies in one window ⇒ ONE launch (metamorphic: invariant in N); a second wave ⇒ one more, ≥ min apart', async () => {
    const h = harness();
    h.live.register('p', 200, 140);
    for (let i = 0; i < 7; i++) h.live.notifyDirty('p', { x: i * 3, y: 0, w: 4, h: 4 });   // overlapping ⇒ ONE merged rect
    assert.strictEqual(h.timerCount(), 1, 'ONE trailing timer for the whole burst (never timer-spam)');
    assert.strictEqual(h.calls.raster.length, 0, 'nothing before the trailing edge');
    await h.fire(40);
    assert.strictEqual(h.calls.raster.length, 1, 'EXACTLY one launch, one merged crop — 7 notifies, 1 raster');
    assert.strictEqual(h.calls.dirty.length, 1);
    h.live.notifyDirty('p', { x: 0, y: 0, w: 4, h: 4 });
    await h.fire(40);
    assert.strictEqual(h.calls.raster.length, 2, 'the second wave = exactly one more, after the gap');
  });

  test('REST-ZERO: a registered pane with no dirt arms NOTHING', () => {
    const h = harness();
    h.live.register('p', 200, 140);
    assert.strictEqual(h.timerCount(), 0, 'zero timers at rest');
  });
});

describe('spatial-live — poison-to-full (station discipline: wrong advice never under-paints)', () => {
  for (const [name, rect] of [
    ['absent rect', undefined],
    ['zero-width', { x: 0, y: 0, w: 0, h: 5 }],
    ['negative height', { x: 0, y: 0, w: 5, h: -1 }],
    ['NaN', { x: NaN, y: 0, w: 5, h: 5 }],
    ['fractional-negative width', { x: 0.5, y: 0, w: -0.3, h: 10 }],
    ['fully outside', { x: 999, y: 999, w: 5, h: 5 }],
  ]) {
    test(`${name} ⇒ FULL raster (crop null) + tx.full`, async () => {
      const h = harness();
      h.live.register('p', 200, 140);
      h.live.notifyDirty('p', rect);
      await h.fire(40);
      assert.deepStrictEqual(h.calls.raster, [['p', null]], 'full crop');
      assert.strictEqual(h.calls.full.length, 1);
      assert.strictEqual(h.calls.dirty.length, 0);
    });
  }

  test('a poison ANYWHERE in the window poisons the whole window (small rect + degenerate ⇒ full)', async () => {
    const h = harness();
    h.live.register('p', 200, 140);
    h.live.notifyDirty('p', { x: 0, y: 0, w: 4, h: 4 });
    h.live.notifyDirty('p');                         // poison
    h.live.notifyDirty('p', { x: 50, y: 50, w: 4, h: 4 });
    await h.fire(40);
    assert.deepStrictEqual(h.calls.raster, [['p', null]]);
    assert.strictEqual(h.calls.full.length, 1);
  });
});

describe('spatial-live — D4 decision (§9 STRICT: < 50 % area in < 10 rects ⇒ sub-writes)', () => {
  test('two small rects ⇒ TWO cropped rasters + TWO tx.dirty, zero tx.full', async () => {
    const h = harness();
    h.live.register('p', 200, 140);
    h.live.notifyDirty('p', { x: 0, y: 0, w: 10, h: 10 });
    h.live.notifyDirty('p', { x: 100, y: 100, w: 10, h: 10 });
    await h.fire(40);
    assert.strictEqual(h.calls.dirty.length, 2);
    assert.strictEqual(h.calls.full.length, 0);
    assert.deepStrictEqual(h.calls.raster.map((c) => c[1]?.x), [0, 100], 'each crop rastered');
  });

  test('AREA boundary: exactly 50 % ⇒ FULL (≥); just under ⇒ sub-write', async () => {
    const h = harness();
    h.live.register('p', 100, 100);                  // area 10 000
    h.live.notifyDirty('p', { x: 0, y: 0, w: 100, h: 50 });   // exactly 5 000 = 50 %
    await h.fire(40);
    assert.strictEqual(h.calls.full.length, 1, '50 % is NOT < 50 % — full');
    const h2 = harness();
    h2.live.register('p', 100, 100);
    h2.live.notifyDirty('p', { x: 0, y: 0, w: 100, h: 49 });  // 4 900 < 5 000
    await h2.fire(40);
    assert.strictEqual(h2.calls.dirty.length, 1, 'just under stays a sub-write');
    assert.strictEqual(DIRTY_AREA_FRAC, 0.5, 'the graved fraction');
  });

  test('COUNT boundary: 9 disjoint rects ⇒ 9 sub-writes; a 10th collapses to FULL (< 10 strict)', async () => {
    const h = harness();
    h.live.register('p', 1000, 1000);
    for (let i = 0; i < 9; i++) h.live.notifyDirty('p', { x: i * 100, y: 0, w: 10, h: 10 });
    await h.fire(40);
    assert.strictEqual(h.calls.dirty.length, 9, '9 rects ride the sub-write path');
    const h2 = harness();
    h2.live.register('p', 1000, 1000);
    for (let i = 0; i < 10; i++) h2.live.notifyDirty('p', { x: i * 100, y: 0, w: 10, h: 10 });
    await h2.fire(40);
    assert.strictEqual(h2.calls.full.length, 1, '10 rects = the full path');
    assert.strictEqual(h2.calls.dirty.length, 0);
    assert.strictEqual(MAX_DIRTY_RECTS, 10, 'the graved cap');
  });

  test('OVERLAP merges (cascade) — the list stays disjoint, the area sum exact', async () => {
    const h = harness();
    h.live.register('p', 200, 140);
    h.live.notifyDirty('p', { x: 0, y: 0, w: 10, h: 10 });
    h.live.notifyDirty('p', { x: 30, y: 0, w: 10, h: 10 });
    h.live.notifyDirty('p', { x: 5, y: 0, w: 30, h: 10 });   // bridges BOTH ⇒ cascade to ONE
    await h.fire(40);
    assert.strictEqual(h.calls.dirty.length, 1, 'three overlapping signals → one merged sub-write');
    assert.deepStrictEqual(h.calls.dirty[0][1], { x: 0, y: 0, w: 40, h: 10 }, 'the exact bounding union');
  });
});

describe('spatial-live — budget + governor (§9/§16.1)', () => {
  test('budget false DEFERS (nothing lost); flipping true launches the accumulated dirt', async () => {
    const h = harness({ should: false });
    h.live.register('p', 200, 140);
    h.live.notifyDirty('p', { x: 0, y: 0, w: 10, h: 10 });
    await h.fire(40);
    await h.fire(40);
    assert.strictEqual(h.calls.raster.length, 0, 'deferred while the budget refuses');
    assert.ok(h.timerCount() >= 1, 're-armed, not dropped');
    h.b.v = true;
    await h.fire(40);
    assert.strictEqual(h.calls.dirty.length, 1, 'the dirt survived the deferral');
  });

  test('BADGE: recapture stops (snapshot stands), onBadge once; §16.1 restore = mandatory FULL + badge cleared', async () => {
    const h = harness();
    h.live.register('p', 200, 140);
    h.live.notifyDirty('p', { x: 0, y: 0, w: 10, h: 10 });
    h.q.v = 'badge';                                 // governor rung 2 flips mid-window
    await h.fire(40);
    assert.strictEqual(h.calls.raster.length, 0, 'no recapture under the badge');
    assert.deepStrictEqual(h.calls.badge, [['p', true]], 'visible, never silent');
    assert.strictEqual(h.live.badgedCount(), 1);
    h.live.notifyDirty('p', { x: 5, y: 5, w: 4, h: 4 });
    await h.fire(40);
    assert.deepStrictEqual(h.calls.badge, [['p', true]], 'badged ONCE — no churn');
    h.q.v = 'live';
    h.live.onQualityChanged();
    await h.fire(1);
    assert.deepStrictEqual(h.calls.badge, [['p', true], ['p', false]]);
    assert.deepStrictEqual(h.calls.raster.at(-1), ['p', null], 'MANDATORY full restore — the snapshot may be stale');
    assert.strictEqual(h.calls.full.length, 1);
    assert.strictEqual(h.live.badgedCount(), 0);
  });

  test('restore refreshes ONLY badged panes; an un-badged clean pane is untouched', async () => {
    const h = harness();
    h.live.register('a', 200, 140);
    h.live.register('b', 200, 140);
    h.live.notifyDirty('a', { x: 0, y: 0, w: 4, h: 4 });
    h.q.v = 'badge';
    await h.fire(40);
    h.q.v = 'live';
    h.live.onQualityChanged();
    await h.fire(1);
    assert.ok(h.calls.raster.every((c) => c[0] === 'a'), 'b never rastered');
  });
});

describe('spatial-live — in-flight + failure (self-heal)', () => {
  test('a notify DURING the raster re-schedules — no lost dirt', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const h = harness({
      raster: async (paneId, crop) => { await gate; return { bitmap: {}, w: 400, h: 280 }; },
    });
    h.live.register('p', 200, 140);
    h.live.notifyDirty('p', { x: 0, y: 0, w: 4, h: 4 });
    await h.fire(40);                                // launch, awaiting the gate
    h.live.notifyDirty('p', { x: 50, y: 50, w: 4, h: 4 });   // dirt lands mid-flight
    release();
    await h.fire(1);
    assert.ok(h.timerCount() >= 1 || h.calls.dirty.length >= 2, 'the mid-flight dirt re-armed');
    await h.fire(40);
    assert.strictEqual(h.calls.dirty.length, 2, 'both windows delivered');
  });

  test('S6 seal p1 MED: a failure WITH mid-flight dirt still retries FULL — the failed area never stays stale', async () => {
    let fails = 1, resolveGate;
    const gate = new Promise((r) => { resolveGate = r; });
    let h;
    h = harness({
      raster: async (paneId, crop) => {
        h.calls.raster.push([paneId, crop === null ? null : { ...crop }]);
        if (fails > 0) { fails--; await gate; return null; }
        return { bitmap: {}, w: 400, h: 280 };
      },
    });
    h.live.register('p', 200, 140);
    h.live.notifyDirty('p');                           // poison ⇒ FULL launch
    await h.fire(40);                                  // in flight, gated
    h.live.notifyDirty('p', { x: 0, y: 0, w: 4, h: 4 });   // concurrent dirt mid-flight
    resolveGate();
    await h.fire(1);
    await h.fire(40);                                  // the retry
    assert.deepStrictEqual(h.calls.raster.at(-1), ['p', null], 'the retry is FULL — never narrowed to the concurrent sub-rect');
    assert.strictEqual(h.calls.full.length, 1, 'the full write landed');
    assert.strictEqual(h.calls.dirty.length, 0, 'no stale-partial sub-write');
  });

  test('S6 seal p1 MED: a raster resolving AFTER unregister/dispose posts NOTHING (no resident-texture zombie)', async () => {
    let resolveGate;
    const gate = new Promise((r) => { resolveGate = r; });
    const h = harness({ raster: async () => { await gate; return { bitmap: {}, w: 400, h: 280 }; } });
    h.live.register('p', 200, 140);
    h.live.notifyDirty('p');
    await h.fire(40);                                  // FULL in flight
    h.live.unregister('p');                            // exit races the raster
    resolveGate();
    await h.fire(1);
    assert.strictEqual(h.calls.full.length + h.calls.dirty.length, 0, 'zero posts after unregister — comp/spatial-in never resurrects the dropped texture');
    let resolve2;
    const gate2 = new Promise((r) => { resolve2 = r; });
    const h2 = harness({ raster: async () => { await gate2; return { bitmap: {}, w: 400, h: 280 }; } });
    h2.live.register('p', 200, 140);
    h2.live.notifyDirty('p');
    await h2.fire(40);
    h2.live.dispose();
    resolve2();
    await h2.fire(1);
    assert.strictEqual(h2.calls.full.length + h2.calls.dirty.length, 0, 'zero posts after dispose');
  });

  test('S6 seal p2 LOW: unregister→REGISTER of the SAME id mid-flight — the stale raster never posts into the fresh entry', async () => {
    let resolveGate;
    const gate = new Promise((r) => { resolveGate = r; });
    let gated = true;
    const h = harness({
      raster: async (paneId, crop) => {
        if (gated) { gated = false; await gate; return { bitmap: { stale: true }, w: 400, h: 280 }; }
        return { bitmap: { fresh: true }, w: 100, h: 100 };
      },
    });
    h.live.register('p', 1000, 1000);
    h.live.notifyDirty('p', { x: 800, y: 800, w: 20, h: 20 });
    await h.fire(40);                                  // stale crop in flight (gated)
    h.live.unregister('p');
    h.live.register('p', 100, 100);                    // SAME id, fresh geometry
    resolveGate();
    await h.fire(1);
    assert.strictEqual(h.calls.full.length + h.calls.dirty.length, 0,
      'the stale raster is DROPPED — an 800,800 crop into a 100×100 texture would be an out-of-bounds sub-write');
    h.live.notifyDirty('p', { x: 0, y: 0, w: 4, h: 4 });
    await h.fire(40);
    assert.strictEqual(h.calls.dirty.length, 1, 'the fresh entry works normally');
  });

  test('S6 seal p3 MED: a resize-UPSERT during an in-flight CROP drops the stale post and repaints the NEW geometry FULL', async () => {
    let resolveGate;
    const gate = new Promise((r) => { resolveGate = r; });
    let gated = true;
    const h = harness({
      raster: async (paneId, crop) => {
        h.calls.raster.push([paneId, crop === null ? null : { ...crop }]);
        if (gated) { gated = false; await gate; }
        return { bitmap: {}, w: 400, h: 280 };
      },
    });
    h.live.register('p', 1000, 1000);
    h.live.notifyDirty('p', { x: 200, y: 200, w: 50, h: 50 });
    await h.fire(40);                                  // crop in flight (gated)
    h.live.register('p', 100, 100);                    // SAME entry object — resize mid-flight
    resolveGate();
    await h.fire(1);
    assert.strictEqual(h.calls.dirty.length, 0, 'the stale crop NEVER posts — (200,200) would be out of bounds in 100×100');
    await h.fire(40);                                  // the re-scheduled repaint
    assert.deepStrictEqual(h.calls.raster.at(-1), ['p', null], 'the new geometry repaints FULL');
    assert.strictEqual(h.calls.full.length, 1);
  });

  test('S6 seal p1 LOW: a RESIZE with pending dirt poisons to FULL — old-geometry rects never sub-write the new pane', async () => {
    const h = harness();
    h.live.register('p', 1000, 1000);
    h.live.notifyDirty('p', { x: 200, y: 200, w: 50, h: 50 });
    h.live.register('p', 100, 100);                    // resize while dirt pends
    await h.fire(40);
    assert.deepStrictEqual(h.calls.raster, [['p', null]], 'FULL against the new geometry');
    assert.strictEqual(h.calls.dirty.length, 0, 'the stale rect never lands');
    const h2 = harness();                              // SAME dims upsert keeps the sub-write path
    h2.live.register('p', 200, 140);
    h2.live.notifyDirty('p', { x: 0, y: 0, w: 4, h: 4 });
    h2.live.register('p', 200, 140);
    await h2.fire(40);
    assert.strictEqual(h2.calls.dirty.length, 1, 'same-dims upsert does NOT poison');
  });

  test('raster null (not-ready, e.g. suspended DOM) ⇒ SILENT poison + retry FULL — zero onError spam (re-seal A)', async () => {
    let fails = 1;
    const h = harness({
      raster: async (paneId, crop) => {
        if (fails > 0) { fails--; return null; }
        return { bitmap: {}, w: 400, h: 280 };
      },
    });
    h.live.register('p', 200, 140);
    h.live.notifyDirty('p');                           // POISON ⇒ the FULL branch's null path
    await h.fire(40);
    assert.strictEqual(h.calls.errors.length, 0, 'not-ready is SILENT — a suspended pane would otherwise spam ~30 Hz until resume');
    await h.fire(40);
    assert.strictEqual(h.calls.full.length, 1, 'the retry went FULL (self-heal — the resume restorer)');
    // the CROP branch's null path is silent too (both branches pinned)
    let cropFails = 1;
    const h2 = harness({
      raster: async (paneId, crop) => {
        if (crop !== null && cropFails > 0) { cropFails--; return null; }
        return { bitmap: {}, w: 400, h: 280 };
      },
    });
    h2.live.register('p', 200, 140);
    h2.live.notifyDirty('p', { x: 0, y: 0, w: 4, h: 4 });   // small rect ⇒ CROP path, null once
    await h2.fire(40);
    assert.strictEqual(h2.calls.errors.length, 0, 'crop not-ready silent too');
    await h2.fire(40);
    assert.strictEqual(h2.calls.full.length, 1, 'the crop-null poison retries FULL');
  });

  test('a raster that THROWS (real exception) still reaches onError + poison + retry', async () => {
    let fails = 1;
    const h = harness({
      raster: async () => {
        if (fails > 0) { fails--; throw new Error('paint exploded'); }
        return { bitmap: {}, w: 400, h: 280 };
      },
    });
    h.live.register('p', 200, 140);
    h.live.notifyDirty('p', { x: 0, y: 0, w: 4, h: 4 });
    await h.fire(40);
    assert.strictEqual(h.calls.errors.length, 1, 'REAL exceptions surface');
    await h.fire(40);
    assert.strictEqual(h.calls.full.length, 1, 'and self-heal FULL');
  });
});

describe('spatial-live — proxy cadence + title (§8 triggers on the SAME ensure)', () => {
  test('setProxyLive ticks ensure at the slow cadence while live; badge skips the tick; off stops', async () => {
    const h = harness();
    h.live.register('p', 200, 140);
    h.live.setProxyLive('p', true);
    await h.fire(PROXY_CADENCE_MS);
    assert.deepStrictEqual(h.calls.ensure, ['p'], 'one tick, one ensure');
    h.q.v = 'badge';
    await h.fire(PROXY_CADENCE_MS);
    assert.deepStrictEqual(h.calls.ensure, ['p'], 'badged tick SKIPS (snapshot stands) but keeps ticking');
    h.q.v = 'live';
    h.b.v = false;                                     // budget refuses this tick
    await h.fire(PROXY_CADENCE_MS);
    assert.deepStrictEqual(h.calls.ensure, ['p'], 'budget-refused tick SKIPS too (§9: governor- AND budget-gated) but keeps ticking');
    h.b.v = true;
    await h.fire(PROXY_CADENCE_MS);
    assert.deepStrictEqual(h.calls.ensure, ['p', 'p']);
    h.live.setProxyLive('p', false);
    await h.fire(PROXY_CADENCE_MS * 3);
    assert.deepStrictEqual(h.calls.ensure, ['p', 'p'], 'off = no more ticks');
  });

  test('notifyTitle re-rasters NOW when live; while badged it DEFERS to the mandatory restore', async () => {
    const h = harness();
    h.live.register('p', 200, 140);
    h.live.notifyTitle('p');
    assert.deepStrictEqual(h.calls.ensure, ['p'], 'immediate');
    h.q.v = 'badge';
    h.live.notifyTitle('p');
    assert.deepStrictEqual(h.calls.ensure, ['p'], 'deferred under the badge');
    h.q.v = 'live';
    h.live.onQualityChanged();
    assert.deepStrictEqual(h.calls.ensure, ['p', 'p'], 'the deferred title rode the restore');
  });
});

describe('spatial-live — exits + upsert (total)', () => {
  test('unregister clears timers, clears a live badge (never stale chrome), drops the pane', async () => {
    const h = harness();
    h.live.register('p', 200, 140);
    h.live.notifyDirty('p', { x: 0, y: 0, w: 4, h: 4 });
    h.q.v = 'badge';
    await h.fire(40);
    assert.strictEqual(h.live.badgedCount(), 1);
    h.live.setProxyLive('p', true);
    h.live.unregister('p');
    assert.deepStrictEqual(h.calls.badge.at(-1), ['p', false], 'badge cleared at exit');
    assert.strictEqual(h.timerCount(), 0, 'all timers gone');
    h.live.notifyDirty('p', { x: 0, y: 0, w: 4, h: 4 });
    await h.fire(40);
    assert.strictEqual(h.calls.raster.length, 0, 'unregistered pane is inert');
  });

  test('register is an UPSERT: a resize re-bases the 50 % rule without dropping state', async () => {
    const h = harness();
    h.live.register('p', 100, 100);
    h.live.register('p', 1000, 1000);                // resize: 100×50 is now only 0.5 %
    h.live.notifyDirty('p', { x: 0, y: 0, w: 100, h: 50 });
    await h.fire(40);
    assert.strictEqual(h.calls.dirty.length, 1, 'sub-write against the NEW base');
    assert.strictEqual(h.calls.full.length, 0);
  });

  test('dispose is total: every timer dies, every entry drops, later calls are inert', async () => {
    const h = harness();
    h.live.register('p', 200, 140);
    h.live.notifyDirty('p', { x: 0, y: 0, w: 4, h: 4 });
    h.live.setProxyLive('p', true);
    h.live.dispose();
    assert.strictEqual(h.timerCount(), 0);
    h.live.notifyDirty('p', { x: 0, y: 0, w: 4, h: 4 });
    h.live.onQualityChanged();
    await h.fire(2000);
    assert.strictEqual(h.calls.raster.length + h.calls.ensure.length, 0, 'inert after dispose');
  });

  test('degenerate register refuses (never a 0-area 50 % base)', async () => {
    const h = harness();
    h.live.register('p', 0, 140);
    h.live.notifyDirty('p', { x: 0, y: 0, w: 4, h: 4 });
    await h.fire(40);
    assert.strictEqual(h.calls.raster.length, 0);
  });
});
