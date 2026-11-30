// src/layout/renderer-host.api-check.ts — compile-only consumer that PINS the RendererHost
// PORT contract (B3 · D5 test a/h), mirroring port.api-check.ts. Never bundled or run: any
// accidental change to the port surface, the provider shape, the error class, or a member
// growing a GPU-derived return type fails `npm run typecheck`.

import { makeRendererHostGuard, RendererHostStateError } from './renderer-host.ts';
import type { RendererHost, RendererHostProviders, RendererRegionCell } from './renderer-host.ts';
import type { Rect } from './port.ts';

// ── Pin: the provider shape (exact members, exact signatures) builds a RendererHost.
declare const rect: Rect;
const cell: RendererRegionCell = { id: 'main', rect };
const providers: RendererHostProviders = {
  invalidate: (): void => {},
  region: (list: readonly RendererRegionCell[] | null): void => { void list; },
  resize: (): void => {},
  destroy: (): void => {},
};
const host: RendererHost = makeRendererHostGuard(providers);

// ── Pin: every member's exact call shape + return type (commands/assignment → void; introspection → boolean).
const rInvalidate: void = host.invalidate();
const rRegion: void = host.region([cell]);
const rRegionNull: void = host.region(null);
const rResize: void = host.resize();
const rDestroy: void = host.destroy();
const rDestroyed: boolean = host.destroyed();
void rInvalidate; void rRegion; void rRegionNull; void rResize; void rDestroy; void rDestroyed;

// ── Pin: the contract is CLOSED — no rich-engine members on the port (the D5 anti-god-handle stance).
// @ts-expect-error — the port never exposes the engine handle
host.engine;
// @ts-expect-error — no draw entry on the port (drawing is the engine's own loop)
host.draw();
// @ts-expect-error — region takes the F4 cell list, not a bare id (the primitive is an ASSIGNMENT)
host.region('main');

// ── Pin (D5 test h): NO member returns GPU-derived values — every return is void|boolean.
//    A future member returning a texture/buffer/pixel promise flips this alias to `never`
//    and the assignment below stops compiling (the `_solveEntityUnderCursor` anti-pattern guard).
type MemberReturns<T> = { [K in keyof T]: T[K] extends (...a: never[]) => infer R ? R : never }[keyof T];
type NoGpuDerivedReturns = MemberReturns<RendererHost> extends void | boolean ? true : never;
const noGpuDerivedReturns: NoGpuDerivedReturns = true;
void noGpuDerivedReturns;

// ── Pin: the deterministic error carries the op; only the state assignment throws it.
const err = new RendererHostStateError('region');
const errOp: string = err.op;
const errIsError: Error = err;
void errOp; void errIsError;

// ── Pin: the cell is readonly data (integer device-px rect keyed by pane id).
const cellId: string = cell.id;
const cellRect: Rect = cell.rect;
void cellId; void cellRect;
// @ts-expect-error — cells are immutable (the renderer treats the assignment as authoritative)
cell.id = 'other';
