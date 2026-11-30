// src/layout/compositor-client.ts — the MAIN-THREAD side of the chrome compositor (P-LM
// palier 3 GPU flank · L3 · T1). **THE L4 BOUNDARY**: the 2b integration agent wires gesture
// intents to exactly this surface — nothing else reaches the worker's comp family.
//
//   attach → arm at gesture-intent → postFrame per rAF while armed → disarm after
//   settle+hysteresis (effect-runtime owns the timing) → capture lifetime rides the SEALED
//   capture controller through makeRasterHost.
//
// Contract decisions this module pins:
//  · POINTER-EVENTS:NONE IS UNCONDITIONAL (§5.6 Z40): attachCompositor styles the canvas
//    display-only (pointer-events none + aria-hidden) BEFORE transferring control — there is
//    deliberately NO opt-out parameter. Hit-testing belongs to the settled store rects
//    (§5.6 rule 1 — never elementFromPoint, never this canvas).
//  · THE CLIENT NEVER GATES ON armed: a postFrame racing a disarm is the normal §5.4 world —
//    the worker drops it silently. The client only tracks what IT ordered (for L4 debugging).
//  · RASTER HOST (sealed capture-replay RasterHost<CompTexHandle>): paint the snapshot at the
//    §16 scale onto an injected canvas (setTransform(scale)), full or dirty-CROPPED bitmap
//    (device→texel dirty resolved HERE: floor/ceil outward, clamped; degenerate ⇒ full — the
//    station does zero scale math), post 'comp/capture-in' with the bitmap TRANSFERRED,
//    resolve {texId} immediately (postMessage FIFO: the station ingests before any frame that
//    references the id). Fresh texId per rasterize (the sealed torn-texture kill); in-place =
//    same texId + dirty; NOTHING is posted after signal.aborted (the in-place contract).
//  · dispose(handle) → 'comp/capture-drop' — the sealed controller's LRU/hysteresis is the ONE
//    lifetime policy; this client is its transport.
//  · CompFrame posts are structured-cloned (2-4 KB/frame — no transfer: the producer keeps its
//    buffers; only capture bitmaps ride transfer lists).
//  · handleFromWorker: the L4 wiring routes worker.onmessage 'comp/*' here → onLost (device
//    loss: every capture handle is stale — typical reaction: release all panes + re-arm the
//    current interaction) and onWarn (telemetry).

import type { CompFrame } from './skin-renderer.ts';
import type { CompFromWorker, CompToWorker } from './chrome-compositor.ts';
import type { CaptureRect } from './capture-geometry.ts';
import type { CaptureSnapshot, Ctx2DLike, RasterHost, RasterRequest } from './capture-replay.ts';
import { paint } from './capture-replay.ts';

// ── injected seams (structural — the real DOM satisfies these) ────────────────────────────────

export interface CompositorCanvasEl {
  readonly style: { pointerEvents: string };
  setAttribute(name: string, value: string): void;
  transferControlToOffscreen(): unknown;               // OffscreenCanvas — opaque here, typed at the wire
}

export type PostToWorker = (msg: CompToWorker, transfer?: unknown[]) => void;

/** The paint surface + bitmap factory the raster host needs (real: OffscreenCanvas + createImageBitmap). */
export interface RasterEnv {
  makeCanvas(w: number, h: number): { getContext(id: '2d'): (Ctx2DLike & { setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void; clearRect(x: number, y: number, w: number, h: number): void }) | null };
  /** Crop-capable bitmap factory (real: createImageBitmap(canvas, x, y, w, h)). */
  createBitmap(canvas: unknown, x: number, y: number, w: number, h: number): Promise<ImageBitmap>;
}

/** The opaque capture handle the sealed controller holds. */
export interface CompTexHandle { readonly texId: number }

export interface CompositorClient {
  arm(): void;
  disarm(): void;
  resize(cw: number, ch: number, dpr: number): void;
  postFrame(frame: CompFrame): void;
  /** Destroy the station's PARKED free-list VRAM (review L2-F2 — the I-LM3 rest-zero lever).
   *  The L4 wiring calls this at settle+hysteresis, alongside disarm: capture-drop only PARKS
   *  under the cap (that is what makes steady recapture alloc-free), so without this call the
   *  free-list retains up to freeBytesCap of VRAM indefinitely at rest. Live captures the
   *  controller still holds are flushed too — their handles become stale, so the controller's
   *  own release path must have run first (it has: hysteresis fires after release). */
  poolFlush(): void;
  /** Build the RasterHost for the SEALED capture controller (one per client). */
  makeRasterHost(env: RasterEnv): RasterHost<CompTexHandle>;
  /** Route worker.onmessage 'comp/*' payloads here (the L4 wiring owns the socket). */
  handleFromWorker(msg: CompFromWorker): void;
  onLost(cb: () => void): void;
  onWarn(cb: (code: string, detail: string) => void): void;
  /** Full teardown: unregisters worker-side + neutralizes onLost/onWarn (a late worker message
   *  routed by a sloppy socket can never fire a callback on a dead client). */
  dispose(): void;
}

/** Device-px dirty → texel-space dirty under `scale`: floor/ceil OUTWARD then clamp into the
 *  payload; null = does not resolve to a visible texel rect (⇒ caller falls back to FULL). */
export function texelDirty(d: CaptureRect, scale: number, texW: number, texH: number): CaptureRect | null {
  const x0 = Math.max(0, Math.floor(d.x * scale));
  const y0 = Math.max(0, Math.floor(d.y * scale));
  const x1 = Math.min(texW, Math.ceil((d.x + d.w) * scale));
  const y1 = Math.min(texH, Math.ceil((d.y + d.h) * scale));
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

export function attachCompositor(canvasEl: CompositorCanvasEl, post: PostToWorker, size: { cw: number; ch: number; dpr: number }): CompositorClient {
  // display-only BEFORE the transfer — unconditional, no opt-out (§5.6 Z40)
  canvasEl.style.pointerEvents = 'none';
  canvasEl.setAttribute('aria-hidden', 'true');
  const off = canvasEl.transferControlToOffscreen();
  post({ type: 'comp/register', canvas: off as import('./chrome-compositor.ts').CompCanvas, cw: size.cw, ch: size.ch, dpr: size.dpr }, [off]);

  let nextTexId = 1;
  let lostCb: (() => void) | null = null;
  let warnCb: ((code: string, detail: string) => void) | null = null;

  return {
    arm: () => post({ type: 'comp/arm' }),
    disarm: () => post({ type: 'comp/disarm' }),
    resize: (cw, ch, dpr) => post({ type: 'comp/resize', cw, ch, dpr }),
    postFrame: (frame) => post({ type: 'comp/frame', frame }),
    poolFlush: () => post({ type: 'comp/pool-flush' }),

    makeRasterHost(env) {
      return {
        async rasterize(req: RasterRequest<CompTexHandle>, signal: AbortSignal): Promise<CompTexHandle> {
          if (signal.aborted) throw new Error('compositor-client: rasterize aborted');
          const snap: CaptureSnapshot = req.snapshot;
          const canvas = env.makeCanvas(req.texW, req.texH);
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('compositor-client: no 2d context');
          ctx.clearRect(0, 0, req.texW, req.texH);
          ctx.setTransform(req.scale, 0, 0, req.scale, 0, 0);
          paint(snap, ctx);                            // the SEALED replay painter
          ctx.setTransform(1, 0, 0, 1, 0, 0);

          // in-place partial: SAME texId + texel dirty + cropped bitmap; anything unresolvable
          // degrades to FULL (the advisory optimizes, never gates — §5.4)
          const dirty = req.dirty && req.previous ? texelDirty(req.dirty, req.scale, req.texW, req.texH) : null;
          const texId = dirty && req.previous ? req.previous.texId : nextTexId++;
          const rect = dirty ?? { x: 0, y: 0, w: req.texW, h: req.texH };
          const bitmap = await env.createBitmap(canvas, rect.x, rect.y, rect.w, rect.h);
          if (signal.aborted) { bitmap.close(); throw new Error('compositor-client: rasterize aborted'); }   // never post after abort (in-place contract)
          post({
            type: 'comp/capture-in',
            capture: {
              paneId: req.paneId,                      // real identity — profiler-readable `capture:pane:…` GPU labels
              texId, texW: req.texW, texH: req.texH,
              bucketW: req.bucketW, bucketH: req.bucketH,
              scale: req.scale, wDev: snap.wDev, hDev: snap.hDev,
              boxes: snap.boxes, dirty, bitmap,
            },
          }, [bitmap]);
          // in-place MUST return the SAME handle OBJECT (review L3-P1 HIGH): the sealed
          // controller detects in-place by IDENTITY (h === previous) — a fresh object with the
          // same texId reads as a swap, disposes `previous`, and the drop kills the LIVE texture
          return dirty && req.previous ? req.previous : { texId };
        },
        dispose(handle) {
          post({ type: 'comp/capture-drop', texId: handle.texId });
        },
      };
    },

    handleFromWorker(msg) {
      if (msg.type === 'comp/lost') lostCb?.();
      else if (msg.type === 'comp/warn') warnCb?.(msg.code, msg.detail);
    },
    onLost(cb) { lostCb = cb; },
    onWarn(cb) { warnCb = cb; },
    dispose() {
      lostCb = null; warnCb = null;                    // a dead client never fires a callback
      post({ type: 'comp/unregister' });
    },
  };
}
