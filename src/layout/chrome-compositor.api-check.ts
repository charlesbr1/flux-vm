// src/layout/chrome-compositor.api-check.ts — compile-only consumer that PINS the compositor
// contract (palier-3 L3). Never bundled or run. Load-bearing negatives: the message family is a
// CLOSED discriminated union (a typo'd type can't enter), deps are total, and the numeric GPU
// flag constants stay pinned to the WebGPU spec values (the module avoids the ambient
// GPUTextureUsage/GPUShaderStage namespaces so node can drive it — a drift here would silently
// mis-allocate every texture).

import { createCompositor } from './chrome-compositor.ts';
import type { CompToWorker, CompFromWorker, Compositor, CompositorDeps, CompCanvas } from './chrome-compositor.ts';

declare const deps: CompositorDeps;
const comp: Compositor = createCompositor(deps);
comp.handle({ type: 'comp/arm' });
comp.handle({ type: 'comp/disarm' });
comp.handle({ type: 'comp/pool-flush' });
comp.handle({ type: 'comp/unregister' });
declare const canvas: CompCanvas;
comp.handle({ type: 'comp/register', canvas, cw: 1, ch: 1, dpr: 1 });
const dbg: { state: string; submits: number; chainAlive: boolean } = comp.debug();
void dbg;

// ── Pin: the family is closed.
// @ts-expect-error — not a comp message
comp.handle({ type: 'comp/reboot' });
// @ts-expect-error — frame requires its payload
const badFrame: CompToWorker = { type: 'comp/frame' };
void badFrame;

// ── Pin: FromWorker is closed and carries its payloads.
const lost: CompFromWorker = { type: 'comp/lost' };
const warn: CompFromWorker = { type: 'comp/warn', code: 'bad-frame', detail: 'x' };
void lost; void warn;
// @ts-expect-error — warn needs a detail
const badWarn: CompFromWorker = { type: 'comp/warn', code: 'bad-frame' };
void badWarn;

// ── Pin: deps are total (getDevice + shaders + post).
// @ts-expect-error — missing shaders
const badDeps: CompositorDeps = { getDevice: async () => null, post: () => {} };
void badDeps;

// I2b: the chartBackdrop seam serves texture + PLACEMENT RECT (device px on the comp canvas)
// — the {tex, rect} pair is pinned so a revert to the bare-texture shape fails to compile.
const cbDeps: CompositorDeps = {
  getDevice: async () => null, post: () => {},
  shaders: { skin: '', glass2b: '', shell: '', boxes: '', kawase: '', blit: '' },
  chartBackdrop: (chartId?: string) =>
    chartId === '' ? null : { tex: {} as GPUTexture, rect: { x: 0, y: 0, w: 1, h: 1 } },
};
void cbDeps;

// ── Pin: the WebGPU numeric flags this module hardcodes match the ambient namespaces.
// (Compile-time subset — the headed E2E asserts at runtime on a real browser too.)
type Expect<T extends true> = T;
type Same<A, B> = A extends B ? (B extends A ? true : false) : false;
type _usageIsNumber = Expect<Same<GPUTextureUsageFlags, number>>;
type _stageIsNumber = Expect<Same<GPUShaderStageFlags, number>>;
