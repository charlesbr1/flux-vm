// src/layout/capture-replay.api-check.ts — compile-only consumer PINNING the volet-B contract.
// Never bundled or run. Freezes: the REAL-DOM satisfiability of every injected seam (Element/
// Text/Range/CSSStyleDeclaration/CanvasRenderingContext2D), the PaintOp discriminated union
// (exhaustive switch), the snapshot surface, the pool-policy arithmetic, the sealed-lab clamp
// port signature, and the generic capture-controller wiring over the effect-runtime pool.

import {
  CAPTURABLE_STYLES, CaptureStyleError, lintCapturableStyles, measure, paint,
  POOL_GRAIN, DEFAULT_MAX_CAPTURE_SIDE, DEFAULT_MAX_ENTRIES, DEFAULT_MAX_BYTES,
  DEFAULT_MIN_RECAPTURE_MS, DEFAULT_RELEASE_AFTER_MS,
  poolBucket, poolKey, uvRect, captureScale, bucketBytes,
  premultiply, unpremultiply, compositeOver,
  clampBoxTranslationsPairwise, createCaptureController,
} from './capture-replay.ts';
import type {
  BorderSide, Borders4, BoxDelta, CaptureBudget, CaptureController, CaptureControllerDeps,
  CaptureEnv, CaptureRect, CaptureSnapshot, CaptureView, Ctx2DLike, ElementLike, LintMode,
  MeasureOptions, MeasuredBox, NodeLike, PaintOp, Radius4, RangeLike, RasterHost,
  RasterRequest, RectLike, StyleLike, StyleViolation, TextLike, TextRun,
} from './capture-replay.ts';
import type { ResourcePool, TimerHost } from './effect-runtime.ts';

// ── The REAL DOM satisfies every injected seam (structural, no adapters needed) ───────────────

declare const domElement: Element;
declare const domText: Text;
declare const domRange: Range;
declare const domStyle: CSSStyleDeclaration;
declare const dom2d: CanvasRenderingContext2D;
declare const domRect: DOMRect;

const elOk: ElementLike = domElement;
const textOk: TextLike = domText;
const nodeOk: NodeLike = domText;
const rangeOk: RangeLike = domRange;
const styleOk: StyleLike = domStyle;
const ctxOk: Ctx2DLike = dom2d;
const rectOk: RectLike = domRect;
void elOk; void textOk; void nodeOk; void rangeOk; void styleOk; void ctxOk; void rectOk;

// ── measure / lint / paint surfaces ───────────────────────────────────────────────────────────

declare const env: CaptureEnv;
declare const root: ElementLike;

const hasBg: boolean = CAPTURABLE_STYLES.has('background-color');
void hasBg;

const mode: LintMode = 'collect';
const opts: MeasureOptions = { lint: mode };
const snap: CaptureSnapshot = measure(root, env, opts);
const violations: readonly StyleViolation[] = lintCapturableStyles(root, env);
void violations;

const err = new CaptureStyleError(snap.violations);
const errList: readonly StyleViolation[] = err.violations;
void errList;

paint(snap, dom2d);

// Exhaustive PaintOp routing — a new op kind must be handled here first.
function route(op: PaintOp): string {
  switch (op.kind) {
    case 'box': { const b: Borders4 | null = op.borders; const r: Radius4 = op.radius; void b; void r; return op.fill ?? 'none'; }
    case 'text': { const runs: readonly TextRun[] = op.runs; return `${op.font}:${runs.length}`; }
    case 'image': { const s: CaptureRect | undefined = op.srcRect; void s; return typeof op.source; }
    case 'clip-push': return `${op.rect.w}`;
    case 'clip-pop': return 'pop';
    default: { const never: never = op; return never; }
  }
}
void route;

const box: MeasuredBox = { id: 'b', rectDev: { x: 0, y: 0, w: 1, h: 1 }, anchorDev: { x: 0.5, y: 0.5 } };
const side: BorderSide = { w: 1, color: '#000' };
void box; void side;

// ── Pool policy + premultiply reference ───────────────────────────────────────────────────────

const grain: number = POOL_GRAIN + DEFAULT_MAX_CAPTURE_SIDE + DEFAULT_MAX_ENTRIES
  + DEFAULT_MAX_BYTES + DEFAULT_MIN_RECAPTURE_MS + DEFAULT_RELEASE_AFTER_MS;
void grain;
const bw: number = poolBucket(130);
const key: string = poolKey('pane:a', bw, 64);
const uv: { readonly u0: number; readonly v0: number; readonly u1: number; readonly v1: number } = uvRect(100, 50, 128, 64);
const sc: number = captureScale(4096, 100, 2048);
const by: number = bucketBytes(128, 64);
void key; void uv; void sc; void by;

premultiply(new Uint8Array(8));
unpremultiply(new Uint8ClampedArray(8));
compositeOver(new Uint8Array(8), new Uint8Array(8));

// ── Clamp port (sealed-lab reference) ─────────────────────────────────────────────────────────

declare const rects: readonly CaptureRect[];
declare const deltas: readonly BoxDelta[];
const clamped: { readonly lambda: number; readonly snapped: readonly BoxDelta[] } =
  clampBoxTranslationsPairwise(rects, deltas, { iterations: 16 });
void clamped;

// ── Controller generic wiring (H flows from RasterHost to CaptureView) ────────────────────────

interface GpuTex { readonly id: number }
declare const pool: ResourcePool;
declare const timers: TimerHost;
declare const raster: RasterHost<GpuTex>;
declare const budget: CaptureBudget;

const deps: CaptureControllerDeps<GpuTex> = {
  pool, raster, timers, budget,
  now: () => 0,
  onError: (_err: unknown, _where: string) => {},
  minRecaptureMs: 50, maxCaptureSide: 2048, maxEntries: 6, maxBytes: 64 << 20, releaseAfterMs: 250,
};
const ctl: CaptureController<GpuTex> = createCaptureController(deps);

ctl.arm('pane:a', () => snap);
const ready: boolean = ctl.isReady('pane:a');
const view: CaptureView<GpuTex> | null = ctl.getView('pane:a');
const tex: GpuTex | undefined = view?.handle;
const off: () => void = ctl.onReady('pane:a', (v) => { const g: GpuTex = v.handle; void g; });
ctl.notifyContentChanged('pane:a', { x: 0, y: 0, w: 10, h: 10 });
ctl.confirmDrag('pane:a');
ctl.cancel('pane:a');
ctl.release('pane:a', 100);
const bytes: number = ctl.heldBytes();
ctl.dispose();
void ready; void tex; void off; void bytes;

declare const req: RasterRequest<GpuTex>;
const reqSnap: CaptureSnapshot = req.snapshot;
const reqDirty: CaptureRect | null = req.dirty;         // damage advisory (P16 dirtyDev)
const reqPrev: GpuTex | null = req.previous;            // in-place base handle
void reqSnap; void reqDirty; void reqPrev;

// ── Negatives (LIVE @ts-expect-error — each line must keep failing to compile) ───────────────

// @ts-expect-error — snapshots are deeply readonly: ops cannot be pushed
snap.ops.push({ kind: 'clip-pop' });
// @ts-expect-error — arm's snapshotFn returns a CaptureSnapshot, not void
ctl.arm('pane:a', () => {});
// @ts-expect-error — getView returns a view, never the bare handle
const bare: GpuTex = ctl.getView('pane:a');
void bare;
// @ts-expect-error — rasterize must be async (Promise<H>), a sync H is a contract break
const badHost: RasterHost<GpuTex> = { rasterize: (_r: RasterRequest<GpuTex>, _s: AbortSignal): GpuTex => ({ id: 1 }), dispose: () => {} };
void badHost;
// @ts-expect-error — the handle type is pinned by the host: a string is not a GpuTex
const wrongView: CaptureView<GpuTex> = { ...view!, handle: 'nope' };
void wrongView;
// @ts-expect-error — lint mode is a closed union
measure(root, env, { lint: 'ignore' });
// @ts-expect-error — a PaintOp kind outside the union is rejected
route({ kind: 'gradient' });
// @ts-expect-error — null handles are banned (H extends {}): readiness is the null discriminant
createCaptureController<GpuTex | null>(deps);
