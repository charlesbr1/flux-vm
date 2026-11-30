// src/layout/gesture.ts — the interaction Gesture FSM (P-LM wave 2 · W1, spec §12 + §2bis).
//
// The ONE place tap-vs-drag is decided for the whole layout manager. DESIGN-liquid-layout-engine
// §12 (« la Gesture FSM calcule v₀ … l'atterrissage en forme close ») + §2bis (the interaction
// machine is one of the THREE never-fused machines; its transient context lives here, never in
// the store) + §22 rows « statechart » (double-fire, kbd×pointer) and « drop / boussole »
// (landing determinism on a recorded pointer stream).
//
// Contract decisions this module pins:
//  · SINGLE-POINTER BY DESIGN (§12 « Sélection : single par défaut ») — the FIRST pointerId to
//    press owns the session; downs/moves/ups of any other pointer are structurally ignored
//    (the §22 « double-fire » defense), and a second down of the SAME id (capture glitch) is
//    ignored by the machine table (pressed/dragging: DOWN → ignore).
//  · TOPOLOGY IN THE MACHINE, HOT DATA BESIDE IT: the T2 statechart owns the discrete states
//    (idle → pressed → dragging) and arms the long-press timer through the T3 entry/abort
//    protocol; pointer moves NEVER dispatch a machine event (zero transitions on the 120 Hz+
//    path) — the controller tracks samples in the T7 VelocityTracker and asks the machine only
//    at boundaries. Slop crossing sends ONE synthetic SLOP event.
//  · THE CONTROLLER IS THE ONLY INTENT EMITTER (plus the signal-gated long-press timer): after
//    each boundary send it reads the committed state and emits tap / drag-start / drag-move /
//    drop / cancel. Intents are FACTS about a finished decision — consumers (drop-compass W2,
//    resize-controller W3) never see raw pointer events.
//  · TAP vs DRAG: strictly MORE than the per-pointerType slop (mouse/pen 4 px, touch 8 px —
//    ergonomic standard, values aligned with src/arcade/constants.ts which lives in a higher
//    tier and cannot be imported from here). A press that never crosses the slop is a tap at
//    release; a `surface` target that crosses the slop dies silently (no drag session — lasso
//    selection is a declared non-goal of palier 2).
//  · THROW IS CLOSED-FORM AND FAIL-SOFT (§12): v₀ = windowed LSQ over ≤ 100 ms — never JUST
//    the last two samples (the T7 Android-model tracker), p_land = p₀ + clamp(v₀/λ, maxGlide) via the T7
//    glideLanding; maxGlide = maxGlideFrac × container diagonal, provided by setThrowBounds().
//    Until bounds are set the glide cap is 0 — the throw is NEUTRAL (p_land = release point),
//    never unbounded.
//  · CANCEL SEMANTICS: a cancel intent is emitted ONLY from `dragging` (the consumer never
//    learned about a `pressed` session, so there is nothing to announce); Escape is consumed
//    (returns true) whenever a session is active, pressed included (§17 minimal).
//  · LONG-PRESS (§12bis « au doigt : appui long ») is touch/pen-only, anchored at the DOWN
//    position, fired at t0 + longPressMs on the injected TimerHost, and killed by the T3 entry
//    abort the moment `pressed` exits (slop, up, cancel) — it never outlives its state. Its
//    timestamp is t0 + longPressMs (derived, never read from a clock — purity).
//  · I-LM3: inert between calls — no polling, no rAF; the frame scheduler handed to the effect
//    runtime THROWS (gesture declares no frame effects; a future one must be deliberate).

import type { ContextBus } from './context-bus.ts';
import { createContextBus } from './context-bus.ts';
import type { MachineDef, MachineService } from './statechart.ts';
import type { TimerHost } from './effect-runtime.ts';
import { runMachine } from './effect-runtime.ts';
import type { VelocityTracker } from './soft-body.ts';
import { createVelocityTracker, glideLanding } from './soft-body.ts';

// ── Constants (overridable per controller — the exported values are the LM defaults) ─────────

export type GesturePointerType = 'mouse' | 'touch' | 'pen';

/** Tap-vs-drag slop in px by pointerType — fingers jitter, mice don't (arcade-aligned 4/8). */
export const GESTURE_SLOP_PX: Readonly<Record<GesturePointerType, number>> =
  Object.freeze({ mouse: 4, touch: 8, pen: 4 });

/** §12bis long-press (touch/pen) — the zones-overlay affordance. 400 ms per spec §7/§22
 *  (disambiguated from scroll by the 8 px touch slop BEFORE the timer, not by a longer wait). */
export const LONG_PRESS_MS = 400;

/** §12 throw: λ ≈ 2 s⁻¹ (UIScrollView class), glide capped at 40 % of the container diagonal. */
export const THROW_PRESET = Object.freeze({ lambdaPerS: 2, maxGlideFrac: 0.4 });

// ── Input vocabulary (the DOM adapter translates PointerEvents into these — palier intégration) ─

export interface GestureModifiers {
  readonly shift: boolean;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly meta: boolean;
}

export const NO_MODIFIERS: GestureModifiers =
  Object.freeze({ shift: false, ctrl: false, alt: false, meta: false });

/** One normalized pointer sample. tMs is the event timestamp (event.timeStamp — never a clock). */
export interface PointerSample {
  readonly x: number;
  readonly y: number;
  readonly tMs: number;
  readonly pointerId: number;
  readonly pointerType: GesturePointerType;
  readonly modifiers: GestureModifiers;
}

/** §9 — 4 edges + 4 corners. The header is a `pane-header` target (a move, not a resize). */
export type ResizeHandleId = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'se' | 'sw';

/** What the press landed on. Hit-testing belongs to the layers that OWN the geometry (W2/W3) —
 *  gesture only TYPES the session from the descriptor handed in at down(). */
export type GestureTarget =
  | { readonly kind: 'pane-header'; readonly paneId: string; readonly closeHit?: true; readonly linkHit?: true; readonly menuHit?: true; readonly floatHit?: true }
  | { readonly kind: 'tab'; readonly paneId: string; readonly cellId: string; readonly closeHit?: true; readonly linkHit?: true; readonly menuHit?: true }
  | { readonly kind: 'sash'; readonly gutterKey: string }
  | { readonly kind: 'handle'; readonly paneId: string; readonly handle: ResizeHandleId }
  | { readonly kind: 'surface' };

export type DragKind = 'move' | 'tab' | 'sash' | 'resize';

export type GestureCancelReason = 'escape' | 'pointer-cancel' | 'blur' | 'disposed';

// ── Output vocabulary (facts, not events) ─────────────────────────────────────────────────────

export type GestureIntent =
  | { readonly kind: 'tap'; readonly target: GestureTarget; readonly x: number; readonly y: number;
      readonly tMs: number; readonly modifiers: GestureModifiers }
  | { readonly kind: 'long-press'; readonly target: GestureTarget; readonly x: number;
      readonly y: number; readonly tMs: number }
  /** DOWN landed on a movable/resizable target — the §5.4 speculative-capture seam (the skin
   *  arms its capture HERE, before any slop). EVERY press is terminally paired: abort edges
   *  'tap' | 'cancel' (cancelSession emits 'cancel' for an open press even before any drag),
   *  confirm edge 'drag-start'; a 'long-press' leaves the press OPEN (its own up/drag still
   *  terminates it). Never emitted for sash/tab/surface presses. */
  | { readonly kind: 'press'; readonly target: GestureTarget; readonly x: number;
      readonly y: number; readonly tMs: number }
  | { readonly kind: 'drag-start'; readonly session: DragKind; readonly target: GestureTarget;
      /** the session's pointerType — W2 latches it for per-type hysteresis/degradation (§12). */
      readonly pointerType: GesturePointerType;
      readonly x0: number; readonly y0: number; readonly tMs: number; readonly modifiers: GestureModifiers }
  | { readonly kind: 'drag-move'; readonly x: number; readonly y: number; readonly dx: number;
      readonly dy: number; readonly tMs: number; readonly modifiers: GestureModifiers }
  | { readonly kind: 'drop'; readonly x: number; readonly y: number; readonly tMs: number;
      readonly vx: number; readonly vy: number; readonly landX: number; readonly landY: number;
      readonly modifiers: GestureModifiers }
  | { readonly kind: 'cancel'; readonly reason: GestureCancelReason };

// ── The machine (topology only — §2bis interaction machine) ───────────────────────────────────

type GestureState = 'idle' | 'pressed' | 'dragging';

type GestureMachineEvent =
  | { readonly type: 'DOWN'; readonly target: GestureTarget; readonly sample: PointerSample }
  | { readonly type: 'SLOP' }
  | { readonly type: 'UP' }
  | { readonly type: 'CANCEL'; readonly reason: GestureCancelReason };

interface GestureCtx {
  readonly target: GestureTarget | null;
  readonly grabKind: DragKind | null;
  readonly pointerId: number;
  readonly pointerType: GesturePointerType;
  readonly x0: number;
  readonly y0: number;
  readonly t0: number;
  readonly modifiers: GestureModifiers;
}

type GestureFx = { readonly kind: 'arm-longpress' };

const GRAB_KIND: Readonly<Record<GestureTarget['kind'], DragKind | null>> = Object.freeze({
  'pane-header': 'move',
  tab: 'tab',
  sash: 'sash',
  handle: 'resize',
  surface: null,                       // a surface press taps but never drags (no lasso — §12)
});

export function gestureMachineDef(): MachineDef<GestureState, GestureMachineEvent, GestureCtx, GestureFx> {
  return {
    id: 'gesture',
    initial: 'idle',
    context: {
      target: null, grabKind: null, pointerId: -1, pointerType: 'mouse',
      x0: 0, y0: 0, t0: 0, modifiers: NO_MODIFIERS,
    },
    events: { DOWN: true, SLOP: true, UP: true, CANCEL: true },
    states: {
      idle: {
        on: {
          DOWN: {
            target: 'pressed',
            assign: (_c, ev) => ({
              target: ev.target,
              grabKind: GRAB_KIND[ev.target.kind],
              pointerId: ev.sample.pointerId,
              pointerType: ev.sample.pointerType,
              x0: ev.sample.x, y0: ev.sample.y, t0: ev.sample.tMs,
              modifiers: ev.sample.modifiers,
            }),
          },
          '*': 'ignore',
        },
      },
      pressed: {
        // The long-press arms at entry and dies with the state (T3 abort on exit) — it can
        // never fire after slop/up/cancel. The context is NOT reset on the way back to idle:
        // it is only ever read while a session is live (a fresh DOWN overwrites it whole).
        entry: [{ kind: 'arm-longpress' }],
        on: {
          SLOP: {
            // A surface press that crosses the slop dies silently — dynamic target (§2bis).
            targetOf: (c) => (c.grabKind === null ? 'idle' : 'dragging'),
            targets: ['idle', 'dragging'],
          },
          UP: { target: 'idle' },
          CANCEL: { target: 'idle' },
          DOWN: 'ignore',
          '*': 'ignore',
        },
      },
      dragging: {
        on: {
          UP: { target: 'idle' },
          CANCEL: { target: 'idle' },
          DOWN: 'ignore',
          SLOP: 'ignore',
          '*': 'ignore',
        },
      },
    },
  };
}

// ── The controller (the façade the DOM adapter drives) ────────────────────────────────────────

export interface GestureControllerOptions {
  readonly onIntent: (intent: GestureIntent) => void;
  readonly timers: TimerHost;
  /** ambient bus for the effect runtime — a private empty bus by default (gesture needs none). */
  readonly bus?: ContextBus;
  readonly onError?: (err: unknown, where: string) => void;
  readonly slopPx?: Readonly<Record<GesturePointerType, number>>;
  readonly longPressMs?: number;
  readonly throwParams?: { readonly lambdaPerS: number; readonly maxGlideFrac: number };
}

export interface GestureController {
  down(target: GestureTarget, s: PointerSample): void;
  move(s: PointerSample): void;
  up(s: PointerSample): void;
  /** host-level aborts (pointercancel, window blur). No-op when idle. */
  cancel(reason: 'pointer-cancel' | 'blur'): void;
  /** Escape cancels an active session — returns true when consumed (§17 minimal). */
  key(keyName: string): boolean;
  /** throw glide cap = maxGlideFrac × diagPx; unset (0) = neutral throw, never unbounded. */
  setThrowBounds(bounds: { readonly diagPx: number }): void;
  state(): GestureState;
  dispose(): void;
}

export function createGestureController(opts: GestureControllerOptions): GestureController {
  const slop = opts.slopPx ?? GESTURE_SLOP_PX;
  const longPressMs = opts.longPressMs ?? LONG_PRESS_MS;
  const throwParams = opts.throwParams ?? THROW_PRESET;
  const onIntent = opts.onIntent;
  const tracker: VelocityTracker = createVelocityTracker(100);
  let maxGlidePx = 0;
  let disposed = false;

  // Late-bound so the arm-longpress handler (created before runMachine returns) can read the
  // session context at ARM time — pressed is only enterable through a send, which happens
  // strictly after runMachine returned and `svc` was assigned.
  let svc: MachineService<GestureState, GestureMachineEvent, GestureCtx> | null = null;

  const { service, runtime } = runMachine(gestureMachineDef(), {
    bus: opts.bus ?? createContextBus(),
    frames: { queue: () => { throw new Error('gesture: no frame effects are declared'); } },
    timers: opts.timers,
    onError: opts.onError ?? ((err) => { throw err; }),
    handlers: {
      'arm-longpress': (_fx, io) => {
        const c = svc!.context();
        if (c.pointerType === 'mouse') return;       // §12bis: long-press is a touch/pen affordance
        const handle = opts.timers.setTimeout(() => {
          if (io.signal.aborted) return;
          onIntent({ kind: 'long-press', target: c.target!, x: c.x0, y: c.y0, tMs: c.t0 + longPressMs });
        }, longPressMs);
        io.signal.addEventListener('abort', () => { opts.timers.clearTimeout(handle); });
      },
    },
  });
  svc = service;

  // §2bis inherited arcade guards: a corrupt sample (NaN/±Infinity clientX from real stylus/
  // browser bugs) must never false-engage a drag NOR pollute the LSQ window — a non-finite
  // sample simply DOES NOT EXIST (uniformly dropped at every entry; pointercancel/blur remain
  // the safety nets for a session whose stream went bad).
  const finite = (s: PointerSample): boolean =>
    Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.tMs);

  const ownsSession = (s: PointerSample): boolean =>
    !service.is('idle') && service.context().pointerId === s.pointerId;

  const emitDragStart = (): void => {
    const c = service.context();
    onIntent({
      kind: 'drag-start', session: c.grabKind!, target: c.target!, pointerType: c.pointerType,
      x0: c.x0, y0: c.y0, tMs: c.t0, modifiers: c.modifiers,
    });
  };

  const emitDragMove = (s: PointerSample): void => {
    lastDrag = { x: s.x, y: s.y, tMs: s.tMs, modifiers: s.modifiers };
    const c = service.context();
    onIntent({ kind: 'drag-move', x: s.x, y: s.y, dx: s.x - c.x0, dy: s.y - c.y0, tMs: s.tMs, modifiers: s.modifiers });
  };

  // The §5.4 press-pairing flag: true while an emitted 'press' awaits its terminal edge.
  // Reset at the ONE session sink (endSession) — every terminal path funnels through it.
  let pressOpen = false;

  const endSession = (): void => { tracker.reset(); pressOpen = false; lastDrag = null; };
  // T5: the last DRAG sample — the commit anchor when an external focus steal ends the
  // gesture (see cancelSession). Null outside a confirmed drag.
  let lastDrag: { x: number; y: number; tMs: number; modifiers: GestureModifiers } | null = null;

  const cancelSession = (reason: GestureCancelReason): void => {
    const wasDragging = service.is('dragging');
    const hadOpenPress = pressOpen;                  // latch BEFORE endSession resets it
    // T5 (the l4 flake — a REAL product bug on loaded machines): a WINDOW BLUR mid-drag is an
    // EXTERNAL focus steal (a notification, another window grabbing focus) — the user already
    // showed the placement intent by crossing slop, and aborting threw their work away (the
    // float returned home). A CONFIRMED drag now COMMITS at the last known position on blur,
    // with NO throw (vx = vy = 0 — a ballistic glide from a focus steal would be absurd).
    // Escape stays the deliberate abort; 'pointer-cancel' stays an abort (on touch it means
    // the browser took the gesture — dropping there would fight the scroll).
    if (wasDragging && reason === 'blur' && lastDrag !== null) {
      const at = lastDrag;
      service.send({ type: 'UP' });
      endSession();
      onIntent({ kind: 'drop', x: at.x, y: at.y, tMs: at.tMs, vx: 0, vy: 0, landX: at.x, landY: at.y, modifiers: at.modifiers });
      return;
    }
    service.send({ type: 'CANCEL', reason });
    endSession();
    // 'cancel' pairs an open press too (not only a live drag): a speculative capture armed at
    // 'press' must always see its abort edge — Escape/blur while merely pressed included.
    if (wasDragging || hadOpenPress) onIntent({ kind: 'cancel', reason });
  };

  return {
    down(target, s) {
      if (disposed || !finite(s) || !service.is('idle')) return;   // first pointer owns it
      service.send({ type: 'DOWN', target, sample: s });
      tracker.addSample(s.x, s.y, s.tMs);
      // 'press' intent (§5.4 speculative capture): move/resize targets only, emitted AFTER the
      // machine latched the press — a re-entrant consumer observes a consistent session.
      const grab = GRAB_KIND[target.kind];
      if ((grab === 'move' || grab === 'resize') && service.is('pressed')) {
        pressOpen = true;
        onIntent({ kind: 'press', target, x: s.x, y: s.y, tMs: s.tMs });
      }
    },

    move(s) {
      if (disposed || !finite(s) || !ownsSession(s)) return;
      tracker.addSample(s.x, s.y, s.tMs);
      if (service.is('pressed')) {
        const c = service.context();
        // Negated form (arcade manager.ts pattern): NaN compares false → stays a tap, never
        // a false-engaged drag. Strictly-more-than-slop is preserved for finite input.
        if (!(Math.hypot(s.x - c.x0, s.y - c.y0) > slop[c.pointerType])) return;
        service.send({ type: 'SLOP' });
        if (!service.is('dragging')) { endSession(); return; }   // surface press died silently
        emitDragStart();
        // A re-entrant teardown INSIDE the drag-start callback (dispose/Escape from a §13
        // pop-to-window handler) closes the session — the paired first move must die with it.
        if (!service.is('dragging')) return;
        emitDragMove(s);                              // the crossing sample IS the first move
        return;
      }
      emitDragMove(s);                                // dragging hot path: zero machine dispatch
    },

    up(s) {
      if (disposed || !finite(s) || !ownsSession(s)) return;
      tracker.addSample(s.x, s.y, s.tMs);
      const c = service.context();
      if (service.is('pressed')) {
        service.send({ type: 'UP' });
        endSession();
        onIntent({ kind: 'tap', target: c.target!, x: s.x, y: s.y, tMs: s.tMs, modifiers: s.modifiers });
        return;
      }
      // dragging → drop: v₀ from the tracker (REUSED buffer — copy before it is overwritten),
      // landing closed-form; both computed BEFORE the state flips so a re-entrant consumer
      // observes the machine already idle but the intent fully formed.
      const v = tracker.velocityAt(s.tMs);
      const vx = v.vx, vy = v.vy;
      const land = glideLanding({ x: s.x, y: s.y }, { vx, vy }, throwParams.lambdaPerS, maxGlidePx);
      service.send({ type: 'UP' });
      endSession();
      onIntent({ kind: 'drop', x: s.x, y: s.y, tMs: s.tMs, vx, vy, landX: land.x, landY: land.y, modifiers: s.modifiers });
    },

    cancel(reason) {
      if (disposed || service.is('idle')) return;
      cancelSession(reason);
    },

    key(keyName) {
      if (disposed || keyName !== 'Escape' || service.is('idle')) return false;
      cancelSession('escape');
      return true;
    },

    setThrowBounds(bounds) {
      if (!Number.isFinite(bounds.diagPx) || bounds.diagPx < 0) {
        throw new RangeError(`gesture: invalid throw diagonal ${bounds.diagPx}`);
      }
      maxGlidePx = bounds.diagPx * throwParams.maxGlideFrac;
    },

    state: () => service.state(),

    dispose() {
      if (disposed) return;
      if (!service.is('idle')) cancelSession('disposed');
      disposed = true;
      runtime.dispose();
    },
  };
}
