// src/layout/matter-state.ts — the Matter FSM: one per pane, four states of matter (P-LM
// wave 1 · T1).
//
// DESIGN-liquid-layout-engine §2/§2bis: SOLIDE ↔ LIQUIDE ↔ FLOTTANT ↔ SPATIAL — the material
// state of ONE pane, expressed as a statechart TABLE (pure data on statechart.ts). Detachment
// is a PLACEMENT, never a fifth state (§13bis — the palier-7 evaporation transition lands as an
// additive table edit). This module is defs + pure functions only (I-LM2): consumers compose a
// live machine with effect-runtime's runMachine.
//
// Contract decisions this module pins:
//  · Events are SELF-CONTAINED (the §12bis command-sourcing rule applied to matter): GRAB
//    carries `rest` — the settled state this gesture falls back to on cancel/« Calme » — so the
//    machine context stays pure interaction-transient (`{ rest }`); DURABLE facts (pinned,
//    placement, alwaysSolid) live in the store, AMBIENT facts (hostChartCell, reducedMotion)
//    live on the context-bus (§2bis data domiciles). `rest` is only meaningful while LIQUID;
//    it goes stale after a settle and the next GRAB overwrites it (documented, not reset).
//  · Commit-at-release: the gesture controller RESOLVES the drop and sends the explicit
//    SETTLE_DOCK / SETTLE_FLOAT — matter never decides a target from physics (§12).
//  · The evictions (§2bis, the matter-side three of four — `!document.hidden` guards GESTURE
//    states, palier 2): SPATIAL requires `hostChartCell` → SURFACE_LOST (resurfaces FLOATING);
//    LIQUID requires `!reducedMotion` → SETTLE_NOW, a DYNAMIC line landing on the
//    context-carried rest state (« settle immédiat », the reason statechart grew declared-
//    targets dynamic lines); FLOATING requires `!reducedMotion` → SETTLE_NOW as an INTERNAL
//    self-line (placement is not an effect — a float STAYS floating under « Calme »; the
//    in-flight lift snap is the effect layer's job, a matter no-op).
//  · LIFT_SPATIAL is GUARDED by `hasHostCell` — `can('LIFT_SPATIAL')` greys the affordance
//    (§2bis) without duplicating the logic; the spatial requires-eviction covers the cell
//    dying later. It fires from LIQUID (the pointer path: Ctrl+drag rides a live grab),
//    FLOATING, and SOLID — the solid line exists because « Calme » evicts LIQUID instantly:
//    without it a docked pane could never be PLACED spatial under reduced motion, and
//    « placement is not an effect — an a11y toggle never evacuates layout » (§2, user
//    decision 5) forbids exactly that.
//  · `alwaysSolid` (§2, per-pane durable override) is a GENUINELY one-state machine — not the
//    four-state table with dead states (unreachable states are a lint violation by design).
//    Every event is an EXPLICIT 'ignore' (deliberate mentions, no implicit drop). Both defs
//    share MatterEvent/MatterContext; both services assign to MatterService.
//  · Effects: the wave-1 tables declare NONE (a rest state costs nothing — I-LM3; the skin/
//    capture/spring effects land at palier 3 WITH their handlers, as one additive edit). The
//    Fx parameter is `never` until then.
//  · `initialMatterState(placement)` is the §2bis hydration rule: machine state REBUILDS from
//    the store placement — mid-gesture states never persist. cell→solid, float→floating
//    (pinned or not — pinning is layout data, not matter), spatial→spatial, stash→solid (a
//    stashed pane has no live machine; it re-enters through a placement when restored).

import type { MachineDef, MachineService } from './statechart.ts';
import type { PaneKind } from './port.ts';

// ── Events, context, placement ────────────────────────────────────────────────────────────────

/** Where a LIQUID gesture falls back on cancel/« Calme » — carried BY the GRAB event. */
export type RestKind = 'solid' | 'floating';

export type MatterEvent =
  /** a drag/resize gesture takes hold of the pane (from solid OR floating). */
  | { readonly type: 'GRAB'; readonly rest: RestKind }
  /** commit-at-release: the resolved drop docks the pane. */
  | { readonly type: 'SETTLE_DOCK' }
  /** commit-at-release: the resolved drop floats (or keeps floating) the pane. */
  | { readonly type: 'SETTLE_FLOAT' }
  /** Ctrl+drag / long-press header — enter the host cell's 3D scene (guarded). */
  | { readonly type: 'LIFT_SPATIAL' }
  /** double-click « remonter » — leave the scene back to a float (§11). */
  | { readonly type: 'SURFACE' }
  /** eviction: the host chart cell disappeared (§2bis eviction 1). */
  | { readonly type: 'SURFACE_LOST' }
  /** eviction: « Calme »/reduced-motion — settle immediately (§2bis eviction 2/3). */
  | { readonly type: 'SETTLE_NOW' }
  /** the gesture aborted (pointer cancel, Escape…) — return to rest. */
  | { readonly type: 'CANCEL' };

/** Interaction-transient ONLY (§2bis) — everything durable/ambient lives elsewhere. */
export interface MatterContext {
  readonly rest: RestKind;
}

/**
 * The store-placement projection `initialMatterState` consumes — kind-only variants, so the
 * richer §14 store placements assign STRUCTURALLY (extra fields ride along).
 */
export type PanePlacement =
  | { readonly kind: 'cell' }
  | { readonly kind: 'float' }
  | { readonly kind: 'spatial' }
  | { readonly kind: 'stash' };

/** The states a pane can be hydrated INTO — mid-gesture LIQUID never persists (§2bis). */
export type SettledMatterState = Exclude<PaneKind, 'liquid'>;

/** The palier-3 declared skin effects (the §2bis « one additive table edit » — the L4
 *  conductor provides the handlers via runMachine). LIQUID entry/exit only: every rest state
 *  costs nothing (I-LM3). 'skin-settle' runs UNDER THE DYING entry's signal (SCXML exit
 *  order) — it STARTS the closed-form ride; the ride itself lives on the conductor's frame
 *  loop, deliberately OUTSIDE the entry lifetime (the settle outlives liquid). */
export type MatterFx =
  | { readonly kind: 'skin-grab' }
  | { readonly kind: 'skin-settle' };

/** §2bis: rebuild machine state from the store placement at hydration — pure, total. */
export function initialMatterState(placement: PanePlacement): SettledMatterState {
  switch (placement.kind) {
    case 'cell': return 'solid';
    case 'float': return 'floating';
    case 'spatial': return 'spatial';
    case 'stash': return 'solid';
    default: {
      const never: never = placement;
      return never;
    }
  }
}

// ── The tables ────────────────────────────────────────────────────────────────────────────────

/** The service type both variants assign to (the LM holds panes uniformly). */
export type MatterService = MachineService<PaneKind, MatterEvent, MatterContext>;

const EVENTS = {
  GRAB: true, SETTLE_DOCK: true, SETTLE_FLOAT: true, LIFT_SPATIAL: true,
  SURFACE: true, SURFACE_LOST: true, SETTLE_NOW: true, CANCEL: true,
} as const;

/**
 * The standard four-state Matter def. `initial` comes from `initialMatterState(placement)`;
 * `id` should carry the pane identity (error messages on an N-pane layout stay debuggable).
 */
export function matterMachineDef(opts: { readonly id: string; readonly initial: SettledMatterState }): MachineDef<PaneKind, MatterEvent, MatterContext, MatterFx> {
  return {
    id: opts.id,
    initial: opts.initial,
    context: { rest: 'solid' },
    events: EVENTS,
    guards: {
      hasHostCell: (_ctx, _ev, ambient) => ambient.hostChartCell != null,
    },
    states: {
      solid: {
        on: {
          GRAB: { target: 'liquid', assign: (_c, ev) => ({ rest: ev.rest }) },
          // « Calme » evicts LIQUID instantly — this line keeps spatial PLACEMENT reachable
          // from a docked pane under reduced motion (placement is not an effect, §2).
          LIFT_SPATIAL: { target: 'spatial', cond: 'hasHostCell' },
          '*': 'ignore',
        },
      },
      liquid: {
        entry: [{ kind: 'skin-grab' }],
        exit: [{ kind: 'skin-settle' }],
        requires: {
          keys: ['reducedMotion'],
          pred: (ambient) => ambient.reducedMotion !== true,
          onViolate: { type: 'SETTLE_NOW' },
        },
        on: {
          SETTLE_DOCK: { target: 'solid' },
          SETTLE_FLOAT: { target: 'floating' },
          LIFT_SPATIAL: { target: 'spatial', cond: 'hasHostCell' },
          SETTLE_NOW: { targetOf: (ctx) => ctx.rest, targets: ['solid', 'floating'] },
          CANCEL: { targetOf: (ctx) => ctx.rest, targets: ['solid', 'floating'] },
          GRAB: 'ignore',                          // single-driver gesture: a second grab is noise
          '*': 'ignore',
        },
      },
      floating: {
        requires: {
          keys: ['reducedMotion'],
          pred: (ambient) => ambient.reducedMotion !== true,
          onViolate: { type: 'SETTLE_NOW' },
        },
        on: {
          GRAB: { target: 'liquid', assign: (_c, ev) => ({ rest: ev.rest }) },
          LIFT_SPATIAL: { target: 'spatial', cond: 'hasHostCell' },
          // placement is not an effect: under « Calme » a float STAYS floating — the internal
          // self-line snaps any in-flight lift (effect layer's job); matter-wise a no-op.
          SETTLE_NOW: { target: 'floating' },
          '*': 'ignore',
        },
      },
      spatial: {
        requires: {
          keys: ['hostChartCell'],
          pred: (ambient) => ambient.hostChartCell != null,
          onViolate: { type: 'SURFACE_LOST' },
        },
        on: {
          SURFACE: { target: 'floating' },
          SURFACE_LOST: { target: 'floating' },
          GRAB: 'ignore',                          // spatial drags move the quad, not the matter
          '*': 'ignore',
        },
      },
    },
  };
}

/**
 * The `alwaysSolid` variant (§2 per-pane override — order book class): a genuinely ONE-state
 * machine where every event is an explicit, deliberate 'ignore'. The « Calme » switch and the
 * bus never touch it — zero requires, zero guards, zero cost.
 */
export function alwaysSolidMachineDef(opts: { readonly id: string }): MachineDef<'solid', MatterEvent, MatterContext, never> {
  return {
    id: opts.id,
    initial: 'solid',
    context: { rest: 'solid' },
    events: EVENTS,
    states: {
      solid: {
        on: {
          GRAB: 'ignore',
          SETTLE_DOCK: 'ignore',
          SETTLE_FLOAT: 'ignore',
          LIFT_SPATIAL: 'ignore',
          SURFACE: 'ignore',
          SURFACE_LOST: 'ignore',
          SETTLE_NOW: 'ignore',
          CANCEL: 'ignore',
          '*': 'ignore',
        },
      },
    },
  };
}
