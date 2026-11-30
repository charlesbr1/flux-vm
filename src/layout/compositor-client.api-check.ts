// src/layout/compositor-client.api-check.ts — compile-only consumer that PINS the client
// contract (palier-3 L3 — THE L4 boundary). Never bundled or run. Load-bearing negatives:
// the raster host satisfies the SEALED capture-replay RasterHost<CompTexHandle> exactly (the
// controller plugs in with zero adaptation), and attach demands the post seam.

import { attachCompositor, texelDirty } from './compositor-client.ts';
import type { CompositorClient, CompTexHandle, CompositorCanvasEl, PostToWorker, RasterEnv } from './compositor-client.ts';
import type { RasterHost } from './capture-replay.ts';
import type { CaptureRect } from './capture-geometry.ts';

declare const el: CompositorCanvasEl;
declare const post: PostToWorker;
declare const env: RasterEnv;

const client: CompositorClient = attachCompositor(el, post, { cw: 800, ch: 600, dpr: 2 });
client.arm(); client.disarm(); client.resize(1, 1, 1); client.dispose();
client.onLost(() => {});
client.onWarn((code: string, detail: string) => { void code; void detail; });

// ── Pin: the host IS the sealed controller's RasterHost — no adapter needed.
const host: RasterHost<CompTexHandle> = client.makeRasterHost(env);
void host;

const d: CaptureRect | null = texelDirty({ x: 0, y: 0, w: 1, h: 1 }, 0.5, 10, 10);
void d;

// ── Pin: attach demands its three arguments.
// @ts-expect-error — size is required
attachCompositor(el, post);

// ── Pin: the handle is opaque but keyed.
declare const h: CompTexHandle;
const id: number = h.texId;
void id;
// @ts-expect-error — texId is readonly
h.texId = 3;
