// src/layout/context-bus.ts — the observable ambient-context bus (P-LM wave 1 · T1).
//
// Split out of slots.ts into the module DESIGN-liquid-layout-engine §4 names (`context-bus.ts`):
// the observable key→value context that generalizes chart-controls.ts's dataChanged/rendered
// fan-out (2 hardcoded events → an open, typed key set). Consumers: `when:` predicates and
// `render` passes read the frozen SNAPSHOT (slots.ts); the machines' reactive guards subscribe
// LIVE keys at state entry and auto-send their violation event on change (effect-runtime);
// conditional contributions re-evaluate on key change (the LM's single reactive loop, P-layout).
//
// Contract decisions this module pins:
//  · The SNAPSHOT is the TYPED surface: well-known keys read with their domain types (each
//    `| undefined` — a key may not be published yet), open keys read `unknown`. The live
//    channel (get/set/subscribe) stays string→unknown — the key set is OPEN by design (apps
//    publish their own keys through the capability-gated host side, P-flux).
//  · Publishing TRANSFERS OWNERSHIP: set() deep-freezes the value — a subscriber or a later
//    render pass can never mutate a nested context object into its neighbours (render order
//    must not matter) nor corrupt the bus's live value. Values are plain JSON-ish data by
//    contract (objects + arrays are walked; Map/Set/typed arrays are not — don't publish them).
//  · Change detection is IDENTITY (Object.is), never deep-equality: republishing an equal but
//    FRESH object fires (coalescing belongs to the publisher); the same reference — or NaN
//    over NaN — does not.
//  · Delivery is synchronous, insertion-ordered, over a COPY of the subscriber set (a callback
//    may (un)subscribe mid-batch without corrupting the walk; a cb unsubscribed mid-batch still
//    receives the in-flight batch). A re-entrant set() is QUEUED FIFO and delivered after the
//    current batch — every subscriber observes values in publish order, never a stale value
//    after a fresher one. get()/snapshot() always read the LATEST store (the store commits
//    before delivery). Full run-to-completion buffering stays the statechart's job (§2bis
//    RTC) — the bus only guarantees ordered delivery.
//  · A THROWING subscriber propagates to the publishing set() caller: the remaining deliveries
//    of that batch AND the queued tail are SHED (the store keeps every commit — only delivery
//    is lost) and the bus stays usable. Error isolation belongs to the consumer layer (the slot
//    registry's per-contribution try, the effect-runtime's per-guard try), never to the bus —
//    swallowing here would hide real bugs behind silent half-delivered batches.

import type { Unsubscribe } from './port.ts';

// ── The typed ambient keys ────────────────────────────────────────────────────────────────────

/**
 * The well-known ambient keys (§2bis « domiciles de données »: AMBIENT → context-bus). Typed
 * for the snapshot's compile-time reads; the runtime list below is satisfies-pinned against
 * this interface (and the api-check pins the exhaustive converse).
 */
export interface WellKnownContext {
  /** the focused chart's asset key (e.g. 'btc'). */
  readonly asset: string;
  /** the focused chart's timeframe key (e.g. '1d'). */
  readonly tf: string;
  /** the pane holding focus — null when none. */
  readonly focusedPane: string | null;
  /** the chart cell hosting the 3D scene — SPATIAL's presence guard (§2bis eviction 1). */
  readonly hostChartCell: string | null;
  /** prefers-reduced-motion OR « Calme » — the max of the two, per window (§2). */
  readonly reducedMotion: boolean;
  /** the focused pane's link group — null when unlinked (§11bis). */
  readonly linkGroup: string | null;
  /** document visibility — gesture states require 'visible' (§2bis eviction 4). */
  readonly visibility: 'visible' | 'hidden';
}

/** The runtime key list (introspection + tests) — kept inside the interface by `satisfies`. */
export const WELL_KNOWN_CONTEXT_KEYS = Object.freeze([
  'asset', 'tf', 'focusedPane', 'hostChartCell', 'reducedMotion', 'linkGroup', 'visibility',
] as const) satisfies readonly (keyof WellKnownContext)[];

/**
 * The frozen key→value view `when:`/`render`/guards consume — pure data, detached from the
 * live bus BY IMMUTABILITY (later sets replace map entries, they never mutate issued values).
 * Well-known keys read typed (`| undefined` until published); open keys read `unknown`.
 */
export type ContextSnapshot = Readonly<Partial<WellKnownContext>> & Readonly<Record<string, unknown>>;

/** Initial values — literal-checked on the well-known keys, open on the rest. */
export type ContextInit = Readonly<Partial<WellKnownContext> & Record<string, unknown>>;

// ── The bus ───────────────────────────────────────────────────────────────────────────────────

export interface ContextBus {
  get(key: string): unknown;
  /** publish a value (ownership transfers — deep-frozen); no-op when Object.is-unchanged. */
  set(key: string, value: unknown): void;
  subscribe(key: string, cb: (value: unknown) => void): Unsubscribe;
  /** a FROZEN, detached snapshot — the pure, TYPED input for a `when:`/`render`/guard pass. */
  snapshot(): ContextSnapshot;
}

// Deep-freeze a published value (plain-data walk: objects + arrays, own enumerable props).
// Cycle-safe via the per-walk `seen` set — deliberately NOT via isFrozen, so a caller-pre-frozen
// SHELL still gets its children frozen: the ownership transfer is unconditional (an isFrozen
// short-circuit would let `Object.freeze({ rect: {…} })` smuggle a mutable `rect` past the bus).
function deepFreeze<T>(v: T, seen?: WeakSet<object>): T {
  if (typeof v === 'object' && v !== null) {
    const walked = seen ?? new WeakSet<object>();
    if (walked.has(v)) return v;
    walked.add(v);
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k], walked);
  }
  return v;
}

// A synchronous cascade longer than this is a subscriber feedback loop, not a fan-out — throw
// instead of hanging the tab (the shed-tail semantics of the header's throw contract apply).
const MAX_DRAIN = 10_000;

/** The in-memory bus core (host-mediated capability rediffusion wraps this at P-flux). */
export function createContextBus(initial?: ContextInit): ContextBus {
  const values = new Map<string, unknown>(initial ? Object.entries(initial).map(([k, v]) => [k, deepFreeze(v)] as const) : []);
  const subs = new Map<string, Set<(v: unknown) => void>>();
  const queue: Array<readonly [string, unknown]> = [];
  let delivering = false;

  const drain = (): void => {
    delivering = true;
    let i = 0;
    try {
      while (i < queue.length) {
        if (i >= MAX_DRAIN) throw new Error('context-bus: delivery cascade exceeded MAX_DRAIN — subscriber feedback loop');
        const [key, value] = queue[i];
        i += 1;
        const set = subs.get(key);
        if (set) for (const cb of [...set]) cb(value);
      }
    } finally {
      queue.length = 0;
      delivering = false;
    }
  };

  return {
    get: (key) => values.get(key),
    set(key, value) {
      if (Object.is(values.get(key), value)) return;
      const frozen = deepFreeze(value);
      values.set(key, frozen);                       // commit BEFORE delivery — get() reads latest
      queue.push([key, frozen] as const);
      if (!delivering) drain();
    },
    subscribe(key, cb) {
      let set = subs.get(key);
      if (!set) { set = new Set(); subs.set(key, set); }
      set.add(cb);
      return () => { set.delete(cb); };
    },
    // The runtime store is string→unknown; the typed view is a compile-time convenience over
    // the well-known keys — the ONE cast point (same class as slotEntryUid's).
    snapshot: () => Object.freeze(Object.fromEntries(values)) as ContextSnapshot,
  };
}
