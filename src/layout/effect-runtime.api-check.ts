// src/layout/effect-runtime.api-check.ts — compile-only consumer PINNING the effect-runtime
// contract. Never bundled or run. Freezes: the per-kind PAYLOAD NARROWING of EffectHandlers
// (a handler map is TOTAL over Fx['kind'] and each handler sees its own arm), the EffectIO
// surface, the injected-scheduler shapes, and the runMachine composition types.

import { createEffectRuntime, runMachine } from './effect-runtime.ts';
import type {
  EffectHandlers, EffectIO, EffectRuntime, EffectRuntimeOptions, FrameScheduler, ResourcePool, TimerHost,
} from './effect-runtime.ts';
import type { MachineDef, MachineService } from './statechart.ts';
import { createContextBus } from './context-bus.ts';

type S = 'rest' | 'held';
type E = { readonly type: 'GRAB' } | { readonly type: 'DROP' };
interface C { readonly n: number }
type Fx = { readonly kind: 'arm'; readonly stiffness: number } | { readonly kind: 'fade'; readonly ms: number };

declare const def: MachineDef<S, E, C, Fx>;
declare const frames: FrameScheduler;
declare const timers: TimerHost;

// ── Pin: handlers are TOTAL over Fx['kind'] and each sees its NARROWED arm.
const handlers: EffectHandlers<E, Fx> = {
  arm: (fx, io) => {
    const k: 'arm' = fx.kind;
    const s: number = fx.stiffness;                // the arm payload — narrowed
    void k; void s; void io;
  },
  fade: (fx) => {
    const ms: number = fx.ms;
    void ms;
  },
};
// @ts-expect-error — a handler map missing a kind must not compile
const partial: EffectHandlers<E, Fx> = { arm: () => {} };
void partial;
const wrongArm: EffectHandlers<E, Fx> = {
  // @ts-expect-error — the arm handler cannot read the fade payload
  arm: (fx) => fx.ms,
  fade: () => {},
};
void wrongArm;

// ── Pin: the EffectIO surface (signal-gated send, frame, resources).
declare const io: EffectIO<E>;
const sig: AbortSignal = io.signal;
io.send({ type: 'DROP' });
// @ts-expect-error — io.send takes the machine's event union only
io.send({ type: 'JUMP' });
io.frame((t: number) => void t);
const pool: ResourcePool = io.resources;
const held: { readonly id: number } = pool.hold('k', () => ({ id: 1 } as const), (r) => void r.id);
pool.release('k', 300);
const present: boolean = pool.has('k');
pool.flush();
void sig; void held; void present;

// ── Pin: the options record + the runtime surface.
const opts: EffectRuntimeOptions<E, Fx> = {
  bus: createContextBus(),
  frames, timers, handlers,
  onError: (err: unknown, where: string) => { void err; void where; },
};
const runtime: EffectRuntime<S, E, C, Fx> = createEffectRuntime(def, opts);
const exec: (step: Parameters<typeof runtime.executor>[0]) => void = runtime.executor;
declare const svc: MachineService<S, E, C>;
runtime.bind(svc);
const pend: number = runtime.pendingSends();
runtime.dispose();
void exec; void pend;

// ── Pin: the composition seam returns the typed pair.
const composed: { service: MachineService<S, E, C>; runtime: EffectRuntime<S, E, C, Fx> } = runMachine(def, opts);
void composed;
