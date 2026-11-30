// src/layout/slotmap.test.mjs — F5 · the bounded slotmap gate: tombstone-not-compaction,
// ABA-safe handles ({slot,gen} — recreation bumps gen, stale reads null), totality (stale/OOB
// = unchanged, full = explicit null), functional purity (inputs never mutated), the na-aware
// mask/iteration, and the count==popcount(live) invariant under a seeded op fuzz.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { emptySlotmap, slotmapAdd, slotmapRemove, slotmapGet, slotmapMask, slotmapForEachLive } from './slotmap.ts';

const mkLevel = (price) => (gen) => ({ price, gen });
const popcount = (live) => live.reduce((a, b) => a + b, 0);

describe('F5 — slotmap construction + add', () => {
  test('emptySlotmap: all-tombstone, count 0, gen source 0', () => {
    const m = emptySlotmap(3);
    assert.deepStrictEqual(m, { slots: [null, null, null], live: [0, 0, 0], count: 0, nextGen: 0 });
    assert.throws(() => emptySlotmap(-1), /non-negative integer/);
    assert.throws(() => emptySlotmap(2.5), /non-negative integer/);
  });

  test('add fills the FIRST free slot, stamps the given gen, bumps count + nextGen', () => {
    const m0 = emptySlotmap(3);
    const a = slotmapAdd(m0, mkLevel(100));
    assert.deepStrictEqual(a.handle, { slot: 0, gen: 0 });
    assert.deepStrictEqual(a.map.slots, [{ price: 100, gen: 0 }, null, null]);
    assert.deepStrictEqual(a.map.live, [1, 0, 0]);
    assert.strictEqual(a.map.count, 1);
    assert.strictEqual(a.map.nextGen, 1);
    // purity: the input map is untouched
    assert.deepStrictEqual(m0, emptySlotmap(3));
  });

  test('add REFUSES an entry that does not carry the given gen (the handle law)', () => {
    assert.throws(() => slotmapAdd(emptySlotmap(2), () => ({ price: 1, gen: 99 })), /must carry the given generation/);
  });

  test('full map → null (capacity overflow is an explicit app state, never a throw)', () => {
    let m = emptySlotmap(2);
    m = slotmapAdd(m, mkLevel(1)).map;
    m = slotmapAdd(m, mkLevel(2)).map;
    assert.strictEqual(slotmapAdd(m, mkLevel(3)), null);
    assert.strictEqual(m.count, 2, 'the map is unchanged');
  });
});

describe('F5 — remove (tombstone), get (gen-checked), ABA safety', () => {
  test('remove posts a tombstone — neighbours NEVER move (stable handles)', () => {
    let m = emptySlotmap(3);
    const a = slotmapAdd(m, mkLevel(10)); m = a.map;
    const b = slotmapAdd(m, mkLevel(20)); m = b.map;
    const c = slotmapAdd(m, mkLevel(30)); m = c.map;
    m = slotmapRemove(m, b.handle);
    assert.deepStrictEqual(m.slots.map((e) => e && e.price), [10, null, 30], 'no compaction');
    assert.strictEqual(m.count, 2);
    assert.deepStrictEqual(slotmapGet(m, a.handle), { price: 10, gen: 0 }, 'a survives untouched');
    assert.deepStrictEqual(slotmapGet(m, c.handle), { price: 30, gen: 2 }, 'c survives untouched');
    assert.strictEqual(slotmapGet(m, b.handle), null, 'the removed handle reads the tombstone');
  });

  test('totality: stale / double-remove / OOB / NEGATIVE handles leave the map UNCHANGED (same reference)', () => {
    let m = emptySlotmap(2);
    const a = slotmapAdd(m, mkLevel(10)); m = a.map;
    const removed = slotmapRemove(m, a.handle);
    assert.strictEqual(slotmapRemove(removed, a.handle), removed, 'double-remove: same reference back');
    assert.strictEqual(slotmapRemove(m, { slot: 7, gen: 0 }), m, 'OOB slot: same reference back');
    assert.strictEqual(slotmapRemove(m, { slot: 0.5, gen: 0 }), m, 'fractional slot: same reference back');
    assert.strictEqual(slotmapGet(m, { slot: 7, gen: 0 }), null, 'OOB read is null, never a throw');
    // negative slots: arr[-1] is undefined (not null) in JS — the lower-bound guard is what keeps
    // these TOTAL instead of a TypeError deep in resolves()
    assert.strictEqual(slotmapRemove(m, { slot: -1, gen: 0 }), m, 'negative slot: same reference back');
    assert.strictEqual(slotmapGet(m, { slot: -1, gen: 0 }), null, 'negative read is null, never a throw');
  });

  test('degenerate capacity: emptySlotmap(0) is coherent and permanently full', () => {
    const m = emptySlotmap(0);
    assert.deepStrictEqual(m, { slots: [], live: [], count: 0, nextGen: 0 });
    assert.strictEqual(slotmapAdd(m, mkLevel(1)), null, 'zero capacity: always full');
    assert.deepStrictEqual(slotmapMask(m), []);
  });

  test('ABA: recreating a slot bumps gen — the old handle reads null, NEVER the newcomer', () => {
    let m = emptySlotmap(1);
    const first = slotmapAdd(m, mkLevel(10)); m = first.map;
    m = slotmapRemove(m, first.handle);
    const second = slotmapAdd(m, mkLevel(99)); m = second.map;
    assert.strictEqual(second.handle.slot, first.handle.slot, 'same physical slot reused');
    assert.ok(second.handle.gen > first.handle.gen, 'recreation bumped the generation');
    assert.strictEqual(slotmapGet(m, first.handle), null, 'the stale handle cannot see the newcomer');
    assert.deepStrictEqual(slotmapGet(m, second.handle), { price: 99, gen: second.handle.gen });
  });
});

describe('F5 — na-aware iteration', () => {
  test('slotmapMask: SAME length, null where dead; forEachLive skips tombstones', () => {
    let m = emptySlotmap(3);
    const a = slotmapAdd(m, mkLevel(1)); m = a.map;
    const b = slotmapAdd(m, mkLevel(2)); m = b.map;
    m = slotmapRemove(m, a.handle);
    const mask = slotmapMask(m);
    assert.strictEqual(mask.length, 3, 'mask preserves length (na-aware, never compacts)');
    assert.deepStrictEqual(mask.map((e) => e && e.price), [null, 2, null]);
    const seen = [];
    slotmapForEachLive(m, (e, slot) => seen.push([slot, e.price]));
    assert.deepStrictEqual(seen, [[1, 2]]);
  });
});

describe('F5 — invariants under a seeded op fuzz', () => {
  test('count === popcount(live) ∧ live[i] ⟺ slots[i]≠null ∧ gens strictly monotonic — 500 ops', () => {
    let s = 42;
    const rnd = () => { s = (s * 1103515245 + 12345) >>> 0; return s / 4294967296; };
    let m = emptySlotmap(6);
    const handles = [];
    let lastGen = -1;
    for (let i = 0; i < 500; i++) {
      const roll = rnd();
      if (roll < 0.5) {
        const r = slotmapAdd(m, mkLevel(Math.floor(rnd() * 1000)));
        if (r) {
          m = r.map;
          handles.push(r.handle);
          assert.ok(r.handle.gen > lastGen, 'generations strictly increase across adds');
          lastGen = r.handle.gen;
        }
      } else if (roll < 0.85 && handles.length) {
        m = slotmapRemove(m, handles[Math.floor(rnd() * handles.length)]);   // possibly stale — total
      } else {
        m = slotmapRemove(m, { slot: Math.floor(rnd() * 8), gen: Math.floor(rnd() * 4) });  // synthetic junk
      }
      assert.strictEqual(m.count, popcount(m.live), `op ${i}: count == popcount(live)`);
      m.slots.forEach((e, j) => assert.strictEqual(m.live[j], e === null ? 0 : 1, `op ${i}: live[${j}] mirrors slots`));
      assert.ok(m.count >= 0 && m.count <= 6, `op ${i}: bounded`);
    }
  });
});
