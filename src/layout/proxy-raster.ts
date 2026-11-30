// src/layout/proxy-raster.ts — P5 S5: the proxy rung's sparkline stroke (DESIGN-p5-spatial
// §8, owner-ratified « title + sparkline »).
//
// PURE Canvas2D: a polyline stroked straight onto the SAME raster ctx the capture half
// already painted the proxy node into (post-`paint()` — no DOM/SVG capture regime, no lint
// extension). Node-tested on an op-log ctx; the S7 glue calls it inside the proxy raster
// flow with the pane's accent and ~50 downsampled visible closes.

/** The 2D-context surface this module touches — structural (op-log testable). */
export interface SparkCtx {
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineJoin: CanvasLineJoin;
  lineCap: CanvasLineCap;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  stroke(): void;
}

/** Stroke `data` as ONE polyline inside (x, y, w, h) — min→bottom, max→top, index→left-to-
 *  right. Non-finite entries are dropped (the polyline bridges the gap — a proxy whisper,
 *  not a data plot); < 2 finite points ⇒ zero ops (nothing to say); min == max ⇒ the flat
 *  midline. Style is set HERE (one place): callers pass the pane accent. Total — never
 *  throws on garbage geometry (non-finite rect ⇒ zero ops). */
export function strokeSparkline(
  ctx: SparkCtx, data: ArrayLike<number>,
  x: number, y: number, w: number, h: number,
  color: string, lineWidth = 1.5,
): void {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h) || !(w > 0) || !(h > 0)) return;
  const pts: number[] = [];
  for (let i = 0; i < data.length; i++) {
    const v = data[i] as number;
    if (Number.isFinite(v)) pts.push(v);
  }
  if (pts.length < 2) return;
  let min = pts[0]!, max = pts[0]!;
  for (const v of pts) { if (v < min) min = v; if (v > max) max = v; }
  const span = max - min;
  const dx = w / (pts.length - 1);
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const ty = span > 0 ? (pts[i]! - min) / span : 0.5;   // flat series ⇒ midline
    const px = x + i * dx;
    const py = y + (1 - ty) * h;                          // min → bottom, max → top
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.stroke();
}
