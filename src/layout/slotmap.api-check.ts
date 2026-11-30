// src/layout/slotmap.api-check.ts — compile-only consumer that PINS the slotmap contract (F5).
// Never bundled or run. The load-bearing negative: an entry type WITHOUT `gen` cannot enter a
// slotmap (the handle's ABA safety rests on entries carrying their generation).

import { emptySlotmap, slotmapAdd, slotmapRemove, slotmapGet, slotmapMask, slotmapForEachLive } from './slotmap.ts';
import type { Slotmap, SlotHandle, SlotEntry } from './slotmap.ts';

interface Level extends SlotEntry { readonly price: number; readonly gen: number }

const empty: Slotmap<Level> = emptySlotmap<Level>(8);
const added = slotmapAdd(empty, (gen): Level => ({ price: 100, gen }));
if (added !== null) {
  const map: Slotmap<Level> = added.map;
  const handle: SlotHandle = added.handle;
  const read: Level | null = slotmapGet(map, handle);
  const removed: Slotmap<Level> = slotmapRemove(map, handle);
  const mask: readonly (Level | null)[] = slotmapMask(map);
  slotmapForEachLive(map, (entry: Level, slot: number) => { void entry.price; void slot; });
  void read; void removed; void mask;
}

// ── Pin: the record shape is plain readonly data (a Model field).
declare const m: Slotmap<Level>;
const slots: readonly (Level | null)[] = m.slots;
const live: readonly (0 | 1)[] = m.live;
const count: number = m.count;
const nextGen: number = m.nextGen;
void slots; void live; void count; void nextGen;

// ── Pin: gen is mandatory on the entry type.
interface NoGen { readonly price: number }
// @ts-expect-error — an entry without `gen` cannot form a slotmap (ABA safety)
const bad: Slotmap<NoGen> = emptySlotmap<NoGen>(4);
void bad;
// @ts-expect-error — nor be added
slotmapAdd(empty, (): NoGen => ({ price: 1 }));
