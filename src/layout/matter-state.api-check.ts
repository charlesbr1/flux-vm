// src/layout/matter-state.api-check.ts — compile-only consumer PINNING the Matter FSM contract.
// Never bundled or run. Freezes: the GRAB payload (rest is REQUIRED — self-contained events),
// the settled-state hydration domain (LIQUID is not hydratable), the structural placement
// projection (richer store placements assign), and the UNIFORM MatterService both table
// variants (four-state + alwaysSolid) assign to.

import { matterMachineDef, alwaysSolidMachineDef, initialMatterState } from './matter-state.ts';
import type { MatterEvent, MatterContext, MatterFx, MatterService, PanePlacement, RestKind, SettledMatterState } from './matter-state.ts';
import { createMachine } from './statechart.ts';
import type { MachineDef } from './statechart.ts';
import type { PaneKind } from './port.ts';

// ── Pin: GRAB is self-contained (rest required); the union is closed.
const grab: MatterEvent = { type: 'GRAB', rest: 'floating' };
void grab;
// @ts-expect-error — a GRAB without its rest payload must not compile
const bareGrab: MatterEvent = { type: 'GRAB' };
void bareGrab;
// @ts-expect-error — rest is the RestKind union, never a free string
const wrongRest: MatterEvent = { type: 'GRAB', rest: 'spatial' };
void wrongRest;
// @ts-expect-error — evaporation is a PLACEMENT (palier 7), not a matter event
const evaporate: MatterEvent = { type: 'EVAPORATE' };
void evaporate;

// ── Pin: the hydration domain excludes LIQUID.
const settled: SettledMatterState = 'spatial';
void settled;
// @ts-expect-error — a mid-gesture state never hydrates
const liquidHydration: SettledMatterState = 'liquid';
void liquidHydration;
// @ts-expect-error — matterMachineDef only accepts a settled initial
matterMachineDef({ id: 'p', initial: 'liquid' });

// ── Pin: the placement projection is structural (richer store shapes assign).
const richFloat: PanePlacement = { kind: 'float', pinned: true, x: 1 } as { kind: 'float'; pinned: boolean; x: number };
const state: SettledMatterState = initialMatterState(richFloat);
void state;
// @ts-expect-error — an unknown placement kind refuses
initialMatterState({ kind: 'window' });

// ── Pin: both defs type against the shared event/context vocabulary. The four-state def
// carries the palier-3 MatterFx (skin-grab entry / skin-settle exit on LIQUID); alwaysSolid
// stays effect-FREE (never) — an order-book pane can never cost a handler.
const fourState: MachineDef<PaneKind, MatterEvent, MatterContext, MatterFx> = matterMachineDef({ id: 'p', initial: 'solid' });
const oneState: MachineDef<'solid', MatterEvent, MatterContext, never> = alwaysSolidMachineDef({ id: 'p' });
void fourState; void oneState;
// @ts-expect-error — the four-state def is no longer effect-free (palier 3 landed its Fx)
const stale: MachineDef<PaneKind, MatterEvent, MatterContext, never> = matterMachineDef({ id: 'p', initial: 'solid' });
void stale;

// ── Pin: BOTH services assign to the uniform MatterService (the LM holds panes uniformly).
const std: MatterService = createMachine(matterMachineDef({ id: 'p', initial: 'solid' }));
const solidOnly: MatterService = createMachine(alwaysSolidMachineDef({ id: 'p' }));
void std; void solidOnly;

// ── Pin: rest kinds are exactly the two settled NON-spatial states.
const restA: RestKind = 'solid';
const restB: RestKind = 'floating';
void restA; void restB;
// @ts-expect-error — spatial is never a gesture rest
const restC: RestKind = 'spatial';
void restC;
