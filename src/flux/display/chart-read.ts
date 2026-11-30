// src/flux/display/chart-read.ts — ⑦(2) `chart:read`: the OBSERVE half of the membrane, and the
// live end of the stream binding. Where `chart-ctl.ts` turns a `Chart(…)` command into a door call,
// this turns a chart event into a delivery — the two directions of the flagship loop:
//
//     chart emits `barsAppended`  →  a flux message  →  update recomputes the indicator
//                                                    →  cmds: [ Chart(SetDataLabels(points: pts)) ]
//                                                    →  the chart renders it, live.
//
// ── WHICH VOCABULARY THIS SPEAKS, AND WHY ────────────────────────────────────────────────────
//
// The engine's OWN vocabulary: the 24 events of `CHART_EVENTS`, derived from `chart-api.d.ts`. It
// does NOT speak the sealed subscription constructors (`OnSeries(key, C)`, `OnChartClick(C)`,
// `OnHover(C)`, `OnDrawingChange(C)`, `OnReveal(C)`, `OnRevealProgress(C)`), and the reason is a
// measurement rather than a preference:
//
//   · the sealed catalogue names SIX chart subscriptions; the engine emits TWENTY-FOUR events;
//   · the names do not correspond — `OnDrawingChange` against `drawingsChanged`;
//   · and `OnChartClick` has NO backing event: the chart bus emits no click at all (grep says zero
//     `emit('click'…)` sites across src/chart and src/chart-3d — the crosshair pair is what exists).
//
// So the sealed→engine mapping is a CLASSIFICATION, and it cannot be derived from either side. It
// therefore belongs in exactly one place — the app-plane runtime that owns the sealed catalogue —
// and writing it here would be the hand-written twin this whole lane exists to forbid. This tier
// gives that runtime a source it cannot get wrong: an event name checked against the derived
// manifest, a tempo that says whether rate-shaping is lossless, and a delivery that stops when it
// is told to.
//
// ── A SUBSCRIPTION CANNOT LEARN ITS CHART DIED ───────────────────────────────────────────────
//
// Measured in review pass 3, and the second hole of the same kind as the missing click: the
// twenty-four-event vocabulary has NO lifecycle end — nothing named `destroyed`, `disposed`,
// `teardown`, `unmount` or `closed`. A chart can therefore be destroyed while the flux island lives
// on (a pane unmounts, the program does not), and every open subscription stays in `live`,
// reporting itself healthy, delivering nothing, forever.
//
// This is NOT patched with a heartbeat or a liveness poll: inventing a signal the engine does not
// emit is the hand-written twin all over again, and a poll would put a clock back on a path the
// firewall keeps clock-free. The embedder is the ONLY party that knows, so `closeAll()` is the
// contract — call it when the PANE goes, not only when the island does. Commands answer `no-chart`
// from the moment the chart is gone; subscriptions simply go quiet, which is exactly why the
// asymmetry is written down here instead of being discovered in the field.
//
// ── THE CLOCK IS INJECTED ────────────────────────────────────────────────────────────────────
//
// Nothing here reads `Date.now()` or calls `setTimeout`. Rate shaping is the one place a membrane
// is tempted to reach for ambient time, and two invariants forbid it: the determinism firewall (no
// authoritative outcome may depend on something a machine happens to do) and replay (`.throttle()`
// is journaled on its DELIVERED edges, so the host's clock is the only clock that may decide them).
// A test gets the same benefit for free — the throttle battery runs on a fake clock and never
// sleeps, which is also how it stays out of the flaky bucket.
//
// ── THROTTLE: LEADING, TRAILING, AND REFUSED ON AN EDGE ──────────────────────────────────────
//
// `.throttle(ms)` delivers at most one message per window:
//   · the first delivery after a quiet period goes through IMMEDIATELY — a rate-shaped subscription
//     that made the first change wait would be a latency bug wearing a rate's clothes;
//   · deliveries inside the window coalesce to the LATEST payload and go out when the window
//     closes. Dropping the trailing one instead would leave a model permanently one value stale,
//     which is the failure mode a "throttle" is least expected to have.
//
// And it is REFUSED outright on an `@edge` event. Coalescing is lossless only when the latest
// payload reconstructs what a consumer needs; `barsAppended` carries an index RANGE, so coalescing
// two of them silently eats bars. The tempo is declared in `chart-api.d.ts` and carried by the
// generator, so this refusal is derived, not a list kept in step by hand.
//
// KNOWN, AND INHERENT: rate shaping is per-subscription, so two throttled subscriptions can deliver
// in an order that does not match the order the engine fired them (a slow `crosshairMove` window
// can close after a `crosshairHide` that came later). That is a property of `.throttle()` as the
// sealed model defines it — per-source, not per-bus — and no per-source shaper can avoid it. Named
// here because it is the kind of thing that is obvious in the design and baffling in the field.
//
// ── TIER ─────────────────────────────────────────────────────────────────────────────────────
//
// flux is T4 and never ESM-imports chart (T3). The vocabulary comes from T0; the runtime handle
// arrives as an injected target. No event name is typed in this file, and a test reads the source
// to keep it that way — the same law that guards the command half.

import { CHART_EVENTS, CHART_EVENT_BY_NAME } from '../../core/chart-doors.generated.ts';
import { type ChartRefusal, type ChartTarget, refuseWith, nearest, describeForRefusal, thrownText } from './chart-membrane.ts';

export type { ChartRefusal, ChartTarget };

/**
 * The host's clock, injected. `after` returns its own canceller rather than an opaque handle so
 * this module never has to know whether the host schedules with a timer, a frame, or a replay
 * cursor — which is the point: under replay there is no timer at all.
 */
export interface ChartClock {
  now(): number;
  after(ms: number, fn: () => void): () => void;
}

/** Every refusal THIS half can produce. The command half has its own list for the same reason the
 *  two `describe` functions are separate: a caller holding one capability should not have to read
 *  the other's vocabulary to understand its own failures. */
export const CHART_READ_ERROR_CODES = Object.freeze([
  'unknown-event',     // no event by that name — the mistyped subscription that used to buy silence
  'throttle-on-edge',  // rate-shaping an event whose deliveries cannot be coalesced without loss
  'bad-throttle',      // a throttle that is not a finite, non-negative count of milliseconds
  'bad-deliver',       // a deliver that is not a function — gated at observe, never deferred to the first fire
  'no-chart',          // no chart is mounted to observe
  'subscribe-threw',   // the engine's own subscribe broke; surfaced as a refusal, never an exception
] as const);
export type ChartReadErrorCode = (typeof CHART_READ_ERROR_CODES)[number];

/** What `observe` answers. A live subscription carries the one thing a caller can do with it. */
export type ChartSubscription =
  | { ok: true; close: () => void }
  | { ok: false; errors: readonly ChartRefusal[] };

const refuse = (code: ChartReadErrorCode, message: string): ChartSubscription => refuseWith(code, message);

/** what a caller may shape a delivery with. One option today; a record so adding a second is not a
 *  signature change at every call site. */
export interface ObserveOptions { readonly throttleMs?: number }

export interface ChartRead {
  /** Observe one chart event. The returned handle is the ONLY way to stop it. */
  observe(event: string, deliver: (payload: unknown) => void, opts?: ObserveOptions): ChartSubscription;
  /** Release every live subscription — what an embedder calls when the flux island goes away. A
   *  callback that outlives its island is a use-after-free wearing a subscription's clothes. */
  closeAll(): void;
  /** how many subscriptions are live. The leak witness: a battery asserts it returns to zero. */
  readonly openCount: number;
}

/**
 * Build the `chart:read` source over a chart the embedder resolves lazily.
 *
 * @param resolve  the live chart, or null between mount and unmount
 * @param clock    the host's clock — see the header; nothing here reads ambient time
 */
export function createChartRead(resolve: () => ChartTarget, clock: ChartClock): ChartRead {
  const live = new Set<() => void>();

  function observe(event: string, deliver: (payload: unknown) => void, opts?: ObserveOptions): ChartSubscription {
    // [R35] the fourth entry was the only UNGUARDED one: a non-function deliver bought `ok:true`
    // and then threw at the first fire. ⚠ AMENDED in the ⑦ review — the original note said that
    // throw would smother every subscriber registered after it; measured, it does not:
    // `createEmitter` in state.ts wraps each `cb(payload)` in its own try/catch, so the bus is not
    // poisoned. The guard is right on the simpler ground, which is the one this half exists for —
    // a subscription with no sink can only ever look like an event that never fires. Checked FIRST,
    // in argument order, so it does not depend on the event name being valid.
    if (typeof deliver !== 'function') {
      return refuse('bad-deliver', `chart:read: observing needs a function to deliver to — got ${deliver === null ? 'null' : typeof deliver}`);
    }
    const spec = typeof event === 'string' ? CHART_EVENT_BY_NAME.get(event) : undefined;
    if (spec === undefined) {
      const hint = typeof event === 'string' ? nearest(event, CHART_EVENTS.map((e) => e.name)) : null;
      // [R37] describe, never stringify: String(event) on a hostile name (toPrimitive that
      // throws, Object.create(null)) threw SYNCHRONOUSLY out of observe() — a refusal path
      // must be total over the very values it refuses. Same law at every message below.
      return refuse('unknown-event', `chart:read: no event named ${describeForRefusal(event)}${hint !== null ? ` — did you mean ${hint}?` : ''}`);
    }
    // [R34] la lecture d'opts est DANS un try (la ligne-suivante du fix R33, côté READ —
    // observe() est SYNCHRONE, un accesseur jetant tuait le câblage de l'îlot sur place)
    let throttleMs: unknown;
    try {
      throttleMs = opts?.throttleMs ?? 0;
    } catch (e) {
      return refuse('bad-throttle', `chart:read: reading the options for ${spec.name} threw — ${thrownText(e)}`);
    }
    if (typeof throttleMs !== 'number' || !Number.isFinite(throttleMs) || throttleMs < 0) {
      return refuse('bad-throttle', `chart:read: ${spec.name} was given a throttle of ${describeForRefusal(throttleMs)} — it takes a finite count of milliseconds, or none`);
    }
    if (throttleMs > 0 && spec.tempo === 'edge') {
      return refuse('throttle-on-edge',
        `chart:read: ${spec.name} cannot be throttled — each delivery carries a distinct occurrence (${spec.doc}), so coalescing two of them loses what the earlier one carried`);
    }

    // REACHING the embedder's object is fallible, and the [R32] note found the first case: a
    // resolver answering `undefined` threw on property access. That is one instance of a wider
    // class — ANY access can throw, and a destroyed chart is commonly a REVOKED PROXY, on which
    // every access does. Resolver call and bus probe therefore share ONE guard, closing the class:
    // outside it, `observe` threw synchronously exactly when a pane was being torn down.
    // [R32] `== null` stays: `undefined` is the commonest "not mounted yet" and refuses like null.
    // [R33] the bus READ is inside the guard too (mirror of chart-ctl), and it matters MORE here:
    // `observe` is SYNCHRONOUS, so a throwing getter had no promise boundary to be absorbed by —
    // the island's wiring died on the spot. `subscribe` is captured ONCE rather than re-read.
    let target: ChartTarget = null;
    let sub: unknown;
    try {
      target = resolve();
      sub = target == null ? undefined : target['subscribe'];
    } catch (e) {
      return refuse('no-chart', `chart:read: reaching the chart to observe ${spec.name} threw — ${thrownText(e)}`);
    }
    if (typeof sub !== 'function') {
      return refuse('no-chart', `chart:read: no chart is mounted to observe ${spec.name}`);
    }

    // ── the shaped delivery ──
    // `closed` is checked at every exit, not only at subscribe time: the engine may fire between our
    // unsubscribe and its own bookkeeping, and a pending window may close after the island is gone.
    let closed = false;
    let lastAt = Number.NEGATIVE_INFINITY;
    let cancelTimer: (() => void) | null = null;
    let holding = false;
    let held: unknown;

    const push = (payload: unknown): void => {
      if (closed) return;
      // the payload crosses BY IDENTITY — a live producer's typed array is adopted, never copied.
      deliver(payload);
    };

    // hoisted before onEvent: a `const` arrow is not usable before its own initialiser runs.
    // `eventName` capturé en const : le narrowing de `spec` ne traverse pas une closure (piège
    // TS re-payé au [R34], où un pipe avait masqué le tsc rouge).
    const eventName = spec.name;
    function armTrailing(delay: number): () => void {
      return clock.after(delay, () => {
        cancelTimer = null;
        if (closed || !holding) return;
        holding = false;
        const payloadOut = held;
        held = undefined;        // do not retain a payload past its delivery
        // [R37] the TRAILING delivery runs in the CLOCK's callback — outside the emitter's
        // per-listener try that contains the LEADING edge (state.ts wraps each cb; measured:
        // leading contained, trailing THREW out of the timer). Same sink, same containment —
        // a throwing deliver must not explode into the host's timer plumbing; the emitter's
        // channel (console.error) is mirrored so the sink's bug stays visible.
        // [R38] `lastAt = clock.now()` a rejoint le try : c'était la DERNIÈRE lecture d'hôte
        // laissée nue dans ce callback (même classe, même ligne suivante — leçon 25).
        try {
          lastAt = clock.now();
          push(payloadOut);
        } catch (e) {
          console.error('[chart:read] the trailing edge of', eventName, 'threw —', e);
        }
      });
    }

    const onEvent = throttleMs === 0 ? push : (payload: unknown): void => {
      if (closed) return;
      // [R38] `clock` est une couture INJECTÉE : ses deux lectures (now, after) sont aussi
      // faillibles que `deliver`. Le bord leading est absorbé par l'émetteur du chart, mais le
      // callback du timer n'a personne derrière lui — un clock jetant s'échappait dans la
      // plomberie de timer de l'hôte (la moitié restante de la classe fermée au [R37]). Ne
      // dépendre de la discipline d'un module voisin pour NOTRE couture : le corps façonné est
      // total ici. Un clock cassé fait taire le façonnage, jamais exploser l'îlot.
      try {
        const t = clock.now();
        if (t - lastAt >= throttleMs) { lastAt = t; push(payload); return; }
        held = payload;          // coalesce to the LATEST — see the header
        holding = true;
        if (cancelTimer !== null) return;
        cancelTimer = armTrailing(throttleMs - (t - lastAt));
      } catch (e) {
        console.error('[chart:read] the shaped delivery of', eventName, 'threw —', e);
      }
    };

    let unsubscribe: unknown;
    try {
      unsubscribe = (sub as (e: string, cb: (p?: unknown) => void) => unknown).call(target, spec.name, onEvent);
    } catch (e) {
      return refuse('subscribe-threw', `chart:read: subscribing to ${spec.name} threw — ${thrownText(e)}`);
    }

    const close = (): void => {
      if (closed) return;
      closed = true;
      holding = false;
      held = undefined;
      if (cancelTimer !== null) { const c = cancelTimer; cancelTimer = null; try { c(); } catch { /* a dead timer is already what we wanted */ } }
      live.delete(close);
      // the chart may already be destroyed, taking its bus with it — a close that throws would
      // strand the rest of a closeAll(), so it is contained here.
      if (typeof unsubscribe === 'function') { try { (unsubscribe as () => void)(); } catch { /* already gone */ } }
    };
    live.add(close);
    return { ok: true, close };
  }

  return {
    observe,
    closeAll(): void { for (const close of [...live]) close(); },
    get openCount(): number { return live.size; },
  };
}
