// src/layout/slotmap.ts — the bounded slotmap: the Model collection pattern (F5 · T1).
//
// DESIGN-flux-app-plane §1 L30-32 + §5b (the canonical patron): a variable-but-BOUNDED
// collection with STABLE removal — capacity `N` fixed at creation, a freed slot becomes a
// TOMBSTONE (never compaction/re-indexing: a handle must survive its neighbours' removal), and
// a handle is the ABA-SAFE pair `{slot, gen}` (recreating a slot bumps the generation, so a
// stale handle reads the tombstone, never the newcomer). This is the native-TS analog of the
// Flux `{ slots: vec(E, N), live: vec(signal, N), count }` record — with one materialized
// delta: `nextGen`, the monotonic generation source the Flux side leaves implicit. `null` is
// the native `na`.
//
// Every operation is FUNCTIONAL (fresh record + fresh arrays; inputs never mutated — the fold
// owns the Model, the reducer re-derives it), TOTAL (a stale handle / full map is a normal
// return, never a throw — mirroring `vec.setAt` OOB ⇒ unchanged) and DETERMINISTIC. O(N)
// scans by design (the §5b free-list-in-parallel-index O(1) variant is a pillar-side
// optimization for large N — the LM's real instances are MAX_LEVELS/MAX_POS-sized).
//
// The two real instances this pattern serves (§1 L32): the editor's `vec(Level, MAX_LEVELS)`
// (a drawing anchors the HANDLE, so it survives other levels' removal) and the paper-trading
// blotter `vec(Pos, MAX_POS)` (open = add, close = tombstone, PnL folds the live mask).
// `src/training/training-state.ts`'s mutable untyped bag is the anti-pattern this replaces.

/** The stable, ABA-safe reference to one slot (`gen` mismatch ⇒ the entry is gone). */
export interface SlotHandle {
  readonly slot: number;
  readonly gen: number;
}

/** An entry must carry its generation (the handle validates against it). */
export interface SlotEntry {
  readonly gen: number;
}

/** The bounded collection record — plain serializable data (a Model field). */
export interface Slotmap<E extends SlotEntry> {
  /** fixed length N; `null` = the tombstone (`na`). */
  readonly slots: readonly (E | null)[];
  /** the presence mask (`vec(signal, N)`): `1` ⟺ `slots[i] !== null`. */
  readonly live: readonly (0 | 1)[];
  /** live-entry count — always `popcount(live)`. */
  readonly count: number;
  /** the monotonic generation source (bumped per add — recreation invalidates old handles). */
  readonly nextGen: number;
}

/** All-tombstone map of capacity `n` (the `emptySlots(N) ≡ vec.fill(N, na)` constructor). */
export function emptySlotmap<E extends SlotEntry>(n: number): Slotmap<E> {
  if (!Number.isInteger(n) || n < 0) throw new Error(`slotmap: capacity must be a non-negative integer (got ${n})`);
  return { slots: new Array<E | null>(n).fill(null), live: new Array<0 | 1>(n).fill(0), count: 0, nextGen: 0 };
}

/**
 * Add an entry into the first free slot. `make` receives the generation to stamp INTO the
 * entry (the handle validates against `entry.gen`). Returns `null` when FULL — capacity
 * overflow is an explicit app state (§5b), never a throw or a silent drop.
 */
export function slotmapAdd<E extends SlotEntry>(m: Slotmap<E>, make: (gen: number) => E): { map: Slotmap<E>; handle: SlotHandle } | null {
  const slot = m.live.indexOf(0);
  if (slot === -1) return null;
  const gen = m.nextGen;
  const entry = make(gen);
  if (entry.gen !== gen) throw new Error(`slotmap.add: the entry must carry the given generation (expected ${gen}, got ${entry.gen})`);
  const slots = m.slots.slice(); slots[slot] = entry;
  const live = m.live.slice(); live[slot] = 1;
  return { map: { slots, live, count: m.count + 1, nextGen: gen + 1 }, handle: { slot, gen } };
}

/** Is `h` a live, current reference into `m`? (bounds + tombstone + generation). */
function resolves<E extends SlotEntry>(m: Slotmap<E>, h: SlotHandle): boolean {
  if (!Number.isInteger(h.slot) || h.slot < 0 || h.slot >= m.slots.length) return false;
  const e = m.slots[h.slot];
  return e !== null && e.gen === h.gen;
}

/**
 * Remove the entry `h` references — a TOMBSTONE is posted, nothing moves. Total: a stale /
 * out-of-bounds / already-removed handle leaves the map UNCHANGED (same reference back — the
 * `vec.setAt` OOB ⇒ unchanged law).
 */
export function slotmapRemove<E extends SlotEntry>(m: Slotmap<E>, h: SlotHandle): Slotmap<E> {
  if (!resolves(m, h)) return m;
  const slots = m.slots.slice(); slots[h.slot] = null;
  const live = m.live.slice(); live[h.slot] = 0;
  return { slots, live, count: m.count - 1, nextGen: m.nextGen };
}

/** Generation-checked read: a stale handle reads the tombstone (`null`), never the newcomer. */
export function slotmapGet<E extends SlotEntry>(m: Slotmap<E>, h: SlotHandle): E | null {
  return resolves(m, h) ? m.slots[h.slot] : null;
}

/**
 * The `slots.mask(live)` analog: SAME length, `null` where dead — the na-aware iteration
 * view (`for s in slots.mask(live)`) for `update` and the view alike.
 */
export function slotmapMask<E extends SlotEntry>(m: Slotmap<E>): readonly (E | null)[] {
  return m.slots.map((e, i) => (m.live[i] === 1 ? e : null));
}

/** The na-aware comprehension analog: `f` runs on live entries only (with their slot index). */
export function slotmapForEachLive<E extends SlotEntry>(m: Slotmap<E>, f: (entry: E, slot: number) => void): void {
  m.slots.forEach((e, i) => { if (e !== null && m.live[i] === 1) f(e, i); });
}
