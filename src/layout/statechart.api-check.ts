// src/layout/statechart.api-check.ts — compile-only consumer PINNING the statechart contract.
// Never bundled or run; mirrors the other api-check files. Freezes the compile-time half of the
// table guarantees (the runtime half is lintMachine, gated in statechart.test.mjs): `states`
// TOTAL over S · `events` TOTAL over E['type'] · the explicit '*' line required · unknown event
// keys refused · per-key event-payload NARROWING in assign · dynamic lines must declare targets
// · the service/executor surfaces.

import { createMachine, lintMachine, assertNever } from './statechart.ts';
import type {
  MachineDef, MachineService, MachineIO, TransitionStep, TransitionLine, RequiresDecl,
} from './statechart.ts';

type PinState = 'idle' | 'active';
type PinEvent = { readonly type: 'GO'; readonly x: number } | { readonly type: 'STOP' };
interface PinCtx { readonly n: number }
type PinFx = { readonly kind: 'beep' } | { readonly kind: 'fade'; readonly ms: number };

// ── Pin: a fully-typed valid def (payload narrowing in assign is POSITIVE here).
const def: MachineDef<PinState, PinEvent, PinCtx, PinFx> = {
  id: 'pin',
  initial: 'idle',
  context: { n: 0 },
  events: { GO: true, STOP: true },
  guards: { ready: (ctx, ev, ambient) => ctx.n >= 0 && ev.type.length > 0 && ambient.reducedMotion !== true },
  states: {
    idle: {
      entry: [{ kind: 'beep' }],
      on: {
        GO: { target: 'active', cond: 'ready', assign: (ctx, ev) => ({ n: ctx.n + ev.x }) },   // ev is the GO arm
        '*': 'ignore',
      },
    },
    active: {
      exit: [{ kind: 'fade', ms: 100 }],
      requires: { keys: ['visibility'], pred: (a) => a.visibility !== 'hidden', onViolate: { type: 'STOP' } },
      on: {
        STOP: { target: 'idle' },
        GO: 'ignore',
        '*': 'ignore',
      },
    },
  },
};

// ── Pin: `states` is TOTAL over S.
// @ts-expect-error — missing the 'active' row
const missingState: MachineDef<PinState, PinEvent, PinCtx, PinFx> = { ...def, states: { idle: def.states.idle } };
void missingState;

// ── Pin: `events` is TOTAL over E['type'].
// @ts-expect-error — missing the STOP row
const missingEvent: MachineDef<PinState, PinEvent, PinCtx, PinFx> = { ...def, events: { GO: true } };
void missingEvent;

// ── Pin: the explicit '*' line is REQUIRED.
const noWildcard: MachineDef<PinState, PinEvent, PinCtx, PinFx> = {
  ...def,
  // @ts-expect-error — a state table without its '*' line must not compile
  states: { ...def.states, idle: { on: { GO: { target: 'active' } } } },
};
void noWildcard;

// ── Pin: unknown event keys refuse (excess property on the mapped table).
const unknownKey: MachineDef<PinState, PinEvent, PinCtx, PinFx> = {
  ...def,
  states: {
    ...def.states,
    idle: {
      on: {
        // @ts-expect-error — 'JUMP' is not an event type of PinEvent
        JUMP: { target: 'active' },
        '*': 'ignore',
      },
    },
  },
};
void unknownKey;

// ── Pin: per-key payload narrowing (negative — STOP carries no `x`).
const wrongPayload: MachineDef<PinState, PinEvent, PinCtx, PinFx> = {
  ...def,
  states: {
    ...def.states,
    idle: {
      on: {
        // @ts-expect-error — the STOP arm has no `x` payload
        STOP: { target: 'active', assign: (ctx: PinCtx, ev: { readonly type: 'STOP' }) => ({ n: ev.x }) },
        '*': 'ignore',
      },
    },
  },
};
void wrongPayload;

// ── Pin: dynamic lines must declare their closed target list.
const dyn: TransitionLine<PinState, PinEvent, PinCtx> = {
  targetOf: (ctx) => (ctx.n > 0 ? 'active' : 'idle'),
  targets: ['active', 'idle'],
};
void dyn;
// @ts-expect-error — targetOf without `targets` is not a transition line
const dynNoTargets: TransitionLine<PinState, PinEvent, PinCtx> = { targetOf: () => 'active' };
void dynNoTargets;
// @ts-expect-error — the Static/Dynamic union is EXCLUSIVE: mixing target with targetOf refuses
const mixedLine: TransitionLine<PinState, PinEvent, PinCtx> = { target: 'active', targetOf: () => 'idle', targets: ['idle'] };
void mixedLine;

// ── Pin: the service surface.
const svc: MachineService<PinState, PinEvent, PinCtx> = createMachine(def);
const st: PinState = svc.state();
const cx: Readonly<PinCtx> = svc.context();
const canGo: boolean = svc.can({ type: 'GO', x: 1 });
const flat: boolean = svc.is('idle');
svc.send({ type: 'STOP' });
// @ts-expect-error — an event outside the union refuses at send
svc.send({ type: 'JUMP' });
const unsub = svc.subscribe((s: PinState, c: Readonly<PinCtx>) => { void s; void c; });
unsub();
void st; void cx; void canGo; void flat;

// ── Pin: the executor seam.
const io: MachineIO<PinState, PinEvent, PinCtx, PinFx> = {
  ambient: () => Object.freeze({}),
  executor: (step: TransitionStep<PinState, PinEvent, PinFx>) => {
    const from: PinState = step.from;
    const kind: 'initial' | 'external' = step.kind;
    const entry: readonly PinFx[] = step.entry;
    const ev: PinEvent | null = step.event;
    void from; void kind; void entry; void ev;
  },
};
createMachine(def, io);

// ── Pin: requires carries a concrete event VALUE; lint returns plain violations.
const req: RequiresDecl<PinEvent> = {
  keys: ['visibility'],
  pred: (a) => a.visibility === 'visible',
  onViolate: { type: 'STOP' },
};
void req;
const violations: string[] = lintMachine(def);
void violations;

// ── Pin: assertNever closes exhaustive reducers over the flat states.
function pinExhaustive(s: PinState): number {
  switch (s) {
    case 'idle': return 0;
    case 'active': return 1;
    default: return assertNever(s);
  }
}
void pinExhaustive;
