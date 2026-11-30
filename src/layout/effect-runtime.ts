// src/layout/effect-runtime.ts — declared-effect execution, abort discipline, resource
// hysteresis, reactive guards (P-LM wave 1 · T1).
//
// DESIGN-liquid-layout-engine §2bis: the statechart DECLARES effects (entry/exit data on
// states); this runtime EXECUTES them. It is the machine's `executor` — and the consumer layer
// the context-bus throw contract points at (« the effect-runtime's per-guard try »). Everything
// ambient is INJECTED (bus, frame scheduler, timers, error sink) — the module is node-testable
// with fakes and never touches rAF/DOM/clock itself.
//
// Contract decisions this module pins:
//  · ONE AbortController per ENTRY (§2bis): recreated at entry, aborted at exit, at most one
//    live per machine instance. Step order (SCXML-faithful): exit effects run UNDER THE DYING
//    entry's still-live signal (synchronous teardown — anything they queue dies with the abort
//    that immediately follows), then abort, then a fresh controller, then entry effects.
//  · io.frame(cb) queues through the injected scheduler and checks `signal.aborted` AT FIRE
//    TIME — an aborted entry's queued frames become no-ops (§2bis « tout callback rAF en file
//    vérifie signal.aborted en première ligne »).
//  · io.send(ev) is SIGNAL-GATED: a completion from an aborted entry never fires (the
//    double-fire kill). Before the service is bound (the initial step fires during
//    createMachine — T2's documented late-bind), sends are BUFFERED and flushed at bind().
//  · Reactive guards (§2bis « guards réactifs + éviction ») : at entry of a state with
//    `requires`, subscribe its context-bus keys, evaluate the pred IMMEDIATELY (entering
//    LIQUIDE under « Calme » must settle at once — entry-time violations count) and on every
//    key change; a false pred auto-sends `onViolate`. Unsubscribe at exit. Each evaluation is
//    wrapped in the PER-GUARD TRY: a throwing pred routes to `onError` and never sheds the
//    bus batch for sibling subscribers.
//  · Resource sets with RELEASE HYSTERESIS (§2bis / display §7.3): `hold` returns the existing
//    instance and cancels any pending release — re-grabbing mid-settle REUSES texture and
//    springs (no pop, no re-capture); `release(key, afterMs)` disposes only after the window
//    elapses un-re-held. Effects own only what they hold; the pool owns lifetime.
//  · Effect-HANDLER throws propagate (the machine's executor-throw contract applies: committed
//    state holds, machine queue sheds, everything stays usable). Guard-pred throws are the
//    isolated ones (bus health) — two deliberate regimes, not an accident.
//  · dispose(): abort the live entry, unsubscribe guards, flush the pool (synchronous
//    disposal), drop buffered sends; the executor becomes inert (a disposed runtime attached
//    to a still-live service is a caller bug that must not corrupt — steps are ignored).

import type { ContextBus } from './context-bus.ts';
import type { MachineDef, MachineEvent, MachineService, TransitionStep } from './statechart.ts';
import { createMachine } from './statechart.ts';

// ── Injected schedulers (fakes in node tests, rAF/setTimeout in the browser glue) ────────────

export interface FrameScheduler {
  /** queue a frame callback; returns a cancel (unused by the runtime — abort gates at fire). */
  queue(cb: (t: number) => void): () => void;
}

export interface TimerHost {
  setTimeout(cb: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

// ── Resource pool (release hysteresis — §2bis resource continuity) ───────────────────────────

export interface ResourcePool {
  /** return the live instance for `key` (cancelling any pending release) or make a fresh one. */
  hold<R>(key: string, make: () => R, dispose: (r: R) => void): R;
  /** schedule disposal after `afterMs` un-re-held; a re-hold inside the window cancels it. */
  release(key: string, afterMs: number): void;
  /** is a live instance present (held or pending release)? Introspection for tests/telemetry. */
  has(key: string): boolean;
  /** dispose everything NOW (synchronous) and cancel pending releases. */
  flush(): void;
}

interface PoolEntry {
  value: unknown;
  dispose: (r: unknown) => void;
  timer: unknown | null;
}

/** Exported for standalone consumers of the hysteresis pool (the L4 glue feeds one to the
 *  sealed capture controller); the runtime keeps building its own internally. */
export function createResourcePool(timers: TimerHost): ResourcePool {
  const entries = new Map<string, PoolEntry>();
  return {
    hold<R>(key: string, make: () => R, dispose: (r: R) => void): R {
      const existing = entries.get(key);
      if (existing) {
        if (existing.timer !== null) { timers.clearTimeout(existing.timer); existing.timer = null; }
        // One string key = one resource kind by contract; the pool stores type-erased (the one
        // cast point of the module — a key collision across types is a caller bug).
        return existing.value as R;
      }
      const value = make();
      entries.set(key, { value, dispose: dispose as (r: unknown) => void, timer: null });
      return value;
    },
    release(key, afterMs) {
      const entry = entries.get(key);
      if (!entry) return;
      if (entry.timer !== null) timers.clearTimeout(entry.timer);
      entry.timer = timers.setTimeout(() => {
        entries.delete(key);
        entry.dispose(entry.value);
      }, afterMs);
    },
    has: (key) => entries.has(key),
    flush() {
      for (const [key, entry] of entries) {
        if (entry.timer !== null) timers.clearTimeout(entry.timer);
        entries.delete(key);
        entry.dispose(entry.value);
      }
    },
  };
}

// ── The effect surface handlers program against ──────────────────────────────────────────────

export interface EffectIO<E extends MachineEvent> {
  /** the CURRENT entry's abort signal — first-line check for anything queued. */
  readonly signal: AbortSignal;
  /** signal-gated send: a stale completion (aborted entry) is dropped, never delivered. */
  send(ev: E): void;
  /** queue a frame callback, checked against the signal AT FIRE TIME. */
  frame(cb: (t: number) => void): void;
  readonly resources: ResourcePool;
}

/** One handler per effect kind — the fx payload narrows per key (api-check-pinned). */
export type EffectHandlers<E extends MachineEvent, Fx extends { readonly kind: string }> = {
  readonly [K in Fx['kind']]: (fx: Extract<Fx, { readonly kind: K }>, io: EffectIO<E>) => void;
};

export interface EffectRuntimeOptions<E extends MachineEvent, Fx extends { readonly kind: string }> {
  readonly bus: ContextBus;
  readonly frames: FrameScheduler;
  readonly timers: TimerHost;
  readonly handlers: EffectHandlers<E, Fx>;
  /** the per-guard error sink (a throwing pred lands here; the bus batch survives). */
  readonly onError: (err: unknown, where: string) => void;
}

export interface EffectRuntime<S extends string, E extends MachineEvent, C, Fx extends { readonly kind: string }> {
  /** plug into createMachine({ executor }) — runMachine does it for you. */
  readonly executor: (step: TransitionStep<S, E, Fx>) => void;
  /** bind the service (flushes sends buffered before it existed — the late-bind seam). */
  bind(service: MachineService<S, E, C>): void;
  readonly resources: ResourcePool;
  /** buffered (pre-bind) send count — diagnostics/tests. */
  pendingSends(): number;
  dispose(): void;
}

// ── The runtime ───────────────────────────────────────────────────────────────────────────────

export function createEffectRuntime<S extends string, E extends MachineEvent, C, Fx extends { readonly kind: string }>(
  def: MachineDef<S, E, C, Fx>,
  opts: EffectRuntimeOptions<E, Fx>,
): EffectRuntime<S, E, C, Fx> {
  // `frames` stays on opts: a bare local named `frames` shadows the DOM global (window.frames)
  // and trips the purity linter's ambient-reach check — the SCHEDULER is injected, keep it named.
  const { bus, timers, handlers, onError } = opts;
  const frameScheduler = opts.frames;
  const resources = createResourcePool(timers);

  let service: MachineService<S, E, C> | null = null;
  const preBind: E[] = [];
  let entryAbort: AbortController | null = null;
  let guardUnsubs: (() => void)[] = [];
  let disposed = false;

  const sendBound = (ev: E): void => {
    if (service) service.send(ev);
    else preBind.push(ev);
  };

  const makeIO = (signal: AbortSignal): EffectIO<E> => ({
    signal,
    send(ev) {
      if (signal.aborted) return;                  // stale completion — dropped (double-fire kill)
      sendBound(ev);
    },
    frame(cb) {
      frameScheduler.queue((t) => {
        if (signal.aborted) return;                // §2bis first-line abort check
        cb(t);
      });
    },
    resources,
  });

  const runEffects = (effects: readonly Fx[], io: EffectIO<E>): void => {
    for (const fx of effects) {
      // A disposing SIBLING stops the phase: running the rest would refill the pool AFTER the
      // dispose() flush (the idempotent dispose never re-flushes) — the costliest leak class.
      if (disposed) return;
      // The handler map is TOTAL over Fx['kind'] at compile time; this widening view (through
      // unknown — the per-key narrowing is contravariant) lets the runtime walk it as data.
      // Own-property gated: a dynamic kind colliding with Object.prototype ('toString'…) must
      // fail loud, never resolve the inherited method as a phantom handler.
      const table = handlers as unknown as Readonly<Record<string, ((fx: Fx, io: EffectIO<E>) => void) | undefined>>;
      const handler = Object.hasOwn(table, fx.kind) ? table[fx.kind] : undefined;
      if (handler === undefined) throw new Error(`effect-runtime(${def.id}): no handler for effect kind '${fx.kind}'`);
      handler(fx, io);                             // a handler throw PROPAGATES (machine contract)
    }
  };

  const disarmGuards = (): void => {
    for (const unsub of guardUnsubs) unsub();
    guardUnsubs = [];
  };

  const armGuards = (stateId: S): void => {
    const req = def.states[stateId].requires;
    if (!req) return;
    const evaluate = (): void => {
      try {
        if (!req.pred(bus.snapshot())) sendBound(req.onViolate);
      } catch (err) {
        onError(err, `requires:${def.id}:${stateId}`);   // per-guard try — the bus batch survives
      }
    };
    for (const key of req.keys) guardUnsubs.push(bus.subscribe(key, () => evaluate()));
    evaluate();                                    // entry-time check (« settle immédiat » counts)
  };

  const executor = (step: TransitionStep<S, E, Fx>): void => {
    if (disposed) return;                          // inert after dispose — never corrupt
    // 1. exit effects under the DYING entry's still-live signal (synchronous teardown). The
    //    abort lives in a finally: a throwing exit handler must STILL kill its lifetime —
    //    otherwise the dying entry's queued frames stay live and can double-fire later.
    if (step.kind === 'external' && entryAbort !== null) {
      disarmGuards();
      const dying = entryAbort;
      try {
        runEffects(step.exit, makeIO(dying.signal));
      } finally {
        dying.abort();
      }
    }
    // 2. fresh entry lifetime: controller + entry effects + reactive guards. A handler may
    //    dispose() the runtime MID-STEP (teardown paths) — re-check before each phase so a
    //    disposed runtime never mints a fresh controller nor arms a guard it can no longer
    //    disarm (a post-dispose subscription would leak forever).
    if (disposed) return;
    entryAbort = new AbortController();
    runEffects(step.entry, makeIO(entryAbort.signal));
    if (disposed) return;
    armGuards(step.to);
  };

  return {
    executor,
    resources,
    pendingSends: () => preBind.length,
    bind(svc) {
      if (service !== null) throw new Error(`effect-runtime(${def.id}): bind() called twice`);
      service = svc;
      while (preBind.length > 0) {
        const ev = preBind.shift();
        if (ev !== undefined) svc.send(ev);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      disarmGuards();
      if (entryAbort !== null) { entryAbort.abort(); entryAbort = null; }
      preBind.length = 0;
      resources.flush();
    },
  };
}

// ── The composition seam (machine + runtime, late-bind solved) ────────────────────────────────

/**
 * Create the machine WITH its effect runtime wired: ambient = the bus snapshot, executor = the
 * runtime, and the pre-bind buffer flushed — so a zero-duration effect or an entry-time guard
 * violation on the INITIAL state lands before this returns. The one composition every LM
 * machine uses (§2bis).
 */
export function runMachine<S extends string, E extends MachineEvent, C, Fx extends { readonly kind: string }>(
  def: MachineDef<S, E, C, Fx>,
  opts: EffectRuntimeOptions<E, Fx>,
): { service: MachineService<S, E, C>; runtime: EffectRuntime<S, E, C, Fx> } {
  const runtime = createEffectRuntime(def, opts);
  const service = createMachine(def, {
    ambient: () => opts.bus.snapshot(),
    executor: runtime.executor,
  });
  runtime.bind(service);
  return { service, runtime };
}
