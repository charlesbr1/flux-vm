// src/chart-3d/spatial-pose.ts — P5 S4: the PURE spatial-pose math (camera-adjacent, node-
// tested; DESIGN-p5-spatial §6). It lives BESIDE the sealed camera (tier law: layout never
// imports chart-3d — the T1 spatial-session receives these functions INJECTED, the WGSL
// precedent). EVENT-TIME + SETTLED-CADENCE only — nothing here runs per frame (the
// per-frame world is the producer lane, already CPU-resolved).
//
// Contract decisions this module pins:
//  · ZERO new trigonometry: every camera-space read rides the SEALED camera module —
//    `zRofWorld` uses the DOCUMENTED identity zR = d·(1 − project(x,y,zW).w) (camera.ts
//    unproject header), `unproject`/`zLimOf` are imported. The pose math and the render
//    path can never disagree (one `d` rule, one clamp ratio).
//  · depthMap (§6, owner ruling 3): the LIFT drag pushes INTO the scene only —
//    zR = −clamp(dragPx·k, 0, zLim), k = zLim/LIFT_FULL_PX (~300 px reaches full depth).
//    Non-finite dragPx ⇒ 0 (the gesture guards upstream; total here — the S1 stance).
//  · The « remonter » ride is CLOSED-FORM (D6): zR(τ) = zR₀·(1 − ease(τ)) with the
//    REUSED critically-damped gel ease (tab-gel.gelProgress) — never a dt-blend. τ=0 is
//    the exact parked pose, τ=1 is exactly 0 (the identity plane: the screen rect IS the
//    float rect — the §11 entry symmetry).
//  · The legibility floor (§7 mother spec) is a SCHMITT trigger class (enter < 0.5×rest,
//    exit > 0.6×rest — no full↔proxy flutter, §22 row); the same class serves the S5 rungs.
//  · The hit-test walks FRONT-TO-BACK (descending zR) on SETTLED poses (§5.6 rule 1 —
//    never preview rects): viewport/billboard quads are fixed screen rects BY CONSTRUCTION
//    (the §7.1 direct emission), in-plane quads test the 4 projected corners.

import type { CameraConfig } from './camera.ts';
import { makeCamera, unproject, zLimOf } from './camera.ts';

// Re-exported: the T1 spatial-session receives THIS module as its whole injected math
// surface (one module, one seam — the session never imports camera.ts directly).
export { zLimOf };
import { gelProgress } from '../layout/tab-gel.ts';
import type { SpatialDraw } from './webgpu/draw-frame.ts';

/** ~300 px of drag reach the full depth clamp (§6/§7.2 — the spec's k). */
export const LIFT_FULL_PX = 300;

/** §6 owner ruling 3 — the lift law: INTO the scene only, zR ∈ [−zLim, 0]. Total. */
export function depthMap(dragPx: number, zLim: number): number {
  if (!Number.isFinite(dragPx) || !(zLim > 0)) return 0;
  const k = zLim / LIFT_FULL_PX;
  const z = dragPx * k;
  return -(z < 0 ? 0 : z > zLim ? zLim : z);
}

/** Camera-space depth of a WORLD point — the DOCUMENTED identity d·(1 − w), zero new trig.
 *  EVENT-TIME / frame-build only (N ≤ 8 · 16 flops). Non-finite anywhere ⇒ 0 (a parked
 *  quad must keep a sortable key — the store sanitize makes real poses finite). */
export function zRofWorld(f: CameraConfig, x: number, y: number, zW: number): number {
  const cam = makeCamera(f);
  const w = cam.project(x, y, zW).w;
  const zR = cam.d * (1 - w);
  return Number.isFinite(zR) ? zR : 0;
}

/** The « remonter » closed-form ride (§6): τ ∈ [0,1] → zR. τ≥1 lands EXACTLY 0. */
export function surfaceZR(zR0: number, tau: number): number {
  if (!(tau > 0)) return zR0;
  if (tau >= 1) return 0;
  return zR0 * (1 - gelProgress(tau));
}

/** §6 floor signal — the projected minor axis of a pose, in CSS px:
 *  viewport-anchored / billboard: FIXED screen size (the §7.1 construction) ⇒ min side as-is;
 *  chart-anchored billboard: min side ÷ w at the anchor (perspective);
 *  chart in-plane: the tilt compresses each axis — |cosYaw| on x, |cosBeta| on y — then ÷ w.
 *  A DECLARED first-order approximation: the Schmitt hysteresis absorbs its error band. */
export function projectedMinorAxis(f: CameraConfig, q: Pick<SpatialDraw, 'anchorMode' | 'anchorX' | 'anchorY' | 'halfW' | 'halfH' | 'depth' | 'billboard'>): number {
  if (q.anchorMode === 'viewport') return 2 * Math.min(q.halfW, q.halfH);
  const cam = makeCamera(f);
  const w = cam.project(q.anchorX, q.anchorY, q.depth).w;
  if (!(w > 0)) return 0;
  if (q.billboard) return (2 * Math.min(q.halfW, q.halfH)) / w;
  const wx = 2 * q.halfW * Math.abs(cam.cosYaw);
  const wy = 2 * q.halfH * Math.abs(cam.cosBeta);
  return Math.min(wx, wy) / w;
}

/** A Schmitt trigger (enter below `enter`, release above `exit`) — the floor + the S5 rungs.
 *  `enter < exit` REQUIRED (throws — a crossed pair would flutter, the §22 row's whole point). */
export function makeSchmitt(enter: number, exit: number): { below(v: number): boolean; readonly state: boolean } {
  if (!(enter < exit)) throw new RangeError(`spatial-pose: schmitt enter ${enter} must be < exit ${exit}`);
  let below = false;
  return {
    below(v: number): boolean {
      if (below) { if (v > exit) below = false; }
      else if (v < enter) below = true;
      return below;
    },
    get state() { return below; },
  };
}

/** The §7 mother-spec floor pair: proxy when the projected minor axis < 0.5×rest, back > 0.6. */
export const FLOOR_ENTER = 0.5;
export const FLOOR_EXIT = 0.6;

/** Front-to-back hit-test on SETTLED poses (§5.6 rule 1; event-time). Returns the hit
 *  paneId or null. Viewport/billboard quads are fixed screen rects (§7.1 construction);
 *  chart in-plane quads test the point against their 4 PROJECTED corners (two triangles). */
export function hitSpatial(f: CameraConfig, quads: readonly SpatialDraw[], px: number, py: number): string | null {
  if (!Number.isFinite(px) || !Number.isFinite(py) || quads.length === 0) return null;
  const cam = makeCamera(f);
  const byFront = [...quads].sort((a, b) => b.zR - a.zR);        // descending zR = front first
  for (const q of byFront) {
    if (q.anchorMode === 'viewport') {
      if (Math.abs(px - q.anchorX) <= q.halfW && Math.abs(py - q.anchorY) <= q.halfH) return q.paneId;
      continue;
    }
    const a = cam.project(q.anchorX, q.anchorY, q.depth);
    if (!(a.w > 0)) continue;
    if (q.billboard) {
      // S5 seal p12 (MED): the RENDERED billboard shrinks in 1/w (the S5 shader law) — the
      // hit region must divide by the anchor's w too (projectedMinorAxis mirror). Raw halves
      // would leave a ~48 % dead zone on a front-of-glass pane and phantom margins behind it.
      if (Math.abs(px - a.px) <= q.halfW / a.w && Math.abs(py - a.py) <= q.halfH / a.w) return q.paneId;
      continue;
    }
    const c = [
      cam.project(q.anchorX - q.halfW, q.anchorY - q.halfH, q.depth),
      cam.project(q.anchorX + q.halfW, q.anchorY - q.halfH, q.depth),
      cam.project(q.anchorX + q.halfW, q.anchorY + q.halfH, q.depth),
      cam.project(q.anchorX - q.halfW, q.anchorY + q.halfH, q.depth),
    ];
    if (pointInQuad(px, py, c)) return q.paneId;
  }
  return null;
}

/** Point-in-convex-quad via consistent cross-product signs (the two-triangle fold). */
function pointInQuad(px: number, py: number, c: readonly { px: number; py: number }[]): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = c[i], b = c[(i + 1) % 4];
    const cross = (b.px - a.px) * (py - a.py) - (b.py - a.py) * (px - a.px);
    if (cross === 0) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/** §6 anchor toggle, viewport → chart: the SCREEN anchor unprojects at the pose depth to a
 *  WORLD point, then the injected inverse data affine maps it to (bar, price). Event-time.
 *  Null when the mapping cannot prove itself (no coords / non-finite). */
export function viewportAnchorToChart(
  f: CameraConfig, anchorPx: { x: number; y: number }, zR: number,
  dataFromWorld: (x: number, y: number) => { bar: number; price: number } | null,
): { bar: number; price: number } | null {
  const wpt = unproject(f, anchorPx.x, anchorPx.y, zR);
  if (!Number.isFinite(wpt.x) || !Number.isFinite(wpt.y)) return null;
  const d = dataFromWorld(wpt.x, wpt.y);
  return d !== null && Number.isFinite(d.bar) && Number.isFinite(d.price) ? d : null;
}

/** §6 anchor toggle, chart → viewport: the WORLD anchor projects to the screen at the pose
 *  depth **zR** (camera space — the SAME currency viewportAnchorToChart speaks, so the two
 *  are exact inverses at ANY tilt, seal p3 MED). project()'s 3rd slot wants a WORLD z; zR is
 *  resolved to it via the affine identity zR(zW) (rotation is linear ⇒ two samples invert
 *  it — the zRofWorld doc identity). The caller normalizes to cellFrac against the host cell
 *  rect. Null on a degenerate projection (slope ≈ 0: the camera axis lies in the plane). */
export function chartAnchorToViewport(
  f: CameraConfig, world: { x: number; y: number }, zR: number,
): { x: number; y: number; zR: number } | null {
  const zW = worldZforZR(f, world.x, world.y, zR);
  if (zW === null) return null;
  const cam = makeCamera(f);
  const p = cam.project(world.x, world.y, zW);
  if (!(p.w > 0) || !Number.isFinite(p.px) || !Number.isFinite(p.py)) return null;
  return { x: p.px, y: p.py, zR: cam.d * (1 - p.w) };
}

/** WORLD z whose camera-space depth is `zR` at world (x,y) — the affine identity zR(zW)
 *  inverted from two samples (rotation is linear). Null on a degenerate slope (camera axis
 *  in the plane) or non-finite zR. Shared by the anchor toggle and the S5 chart emission
 *  (SpatialDraw's chart `depth` slot is WORLD z — §3.3). */
export function worldZforZR(f: CameraConfig, x: number, y: number, zR: number): number | null {
  const a = zRofWorld(f, x, y, 0);
  const slope = zRofWorld(f, x, y, 1) - a;
  if (!(Math.abs(slope) > 1e-12) || !Number.isFinite(zR)) return null;
  return (zR - a) / slope;
}

// ── §8 depth whisper laws (S5) — Calme zeroes both at the CALLER (§10) ─────────────────────
/** DOF mip-bias whisper: 0 at the glass and in FRONT of it, → +1 at −zLim (shader re-clamps —
 *  doctrine: a wrong CPU value can never blur text). Total. */
export function dofBias(zR: number, zLim: number): number {
  if (!(zLim > 0) || !Number.isFinite(zR) || zR >= 0) return 0;
  const t = -zR / zLim;
  return t > 1 ? 1 : t;
}
/** Far attenuation: ×1 at/in front of the glass → ×FAR_ATTEN_MIN at −zLim (a whisper — the
 *  proxy rung handles real distance; §8). Total. */
export const FAR_ATTEN_MIN = 0.85;
export function farAtten(zR: number, zLim: number): number {
  if (!(zLim > 0) || !Number.isFinite(zR) || zR >= 0) return 1;
  const t = -zR / zLim;
  return 1 - (1 - FAR_ATTEN_MIN) * (t > 1 ? 1 : t);
}

// ── §8 LOD ladder (S5) — chart-anchored panes only; viewport = fixed size, NO LOD ──────────
export type LodRung = 'full' | 'proxy' | 'point' | 'culled';
/** Boundary pairs (enter/exit, projected-minor ÷ rest) — each its own hysteresis (§8 table).
 *  full↔proxy REUSES the floor pair (0.5/0.6 — the §22 floor row IS this boundary). The
 *  culled exit (0.065) completes the graved 0.05 enter in the same ~×1.3 family. */
export const POINT_ENTER = 0.15;
export const POINT_EXIT = 0.2;
export const CULL_ENTER = 0.05;
export const CULL_EXIT = 0.065;
const LOD_ENTERS = [FLOOR_ENTER, POINT_ENTER, CULL_ENTER] as const;
const LOD_EXITS = [FLOOR_EXIT, POINT_EXIT, CULL_EXIT] as const;
const LOD_RUNGS: readonly LodRung[] = ['full', 'proxy', 'point', 'culled'];

/** Stateful 4-rung ladder — a chained Schmitt: one call may cross SEVERAL boundaries (a big
 *  camera jump lands directly), each boundary pair never flutters. frustum-out forces culled;
 *  re-entry climbs from the ratio. Non-finite ratio ⇒ culled (fewest draws is the safe side).
 *  Transitions fire ONLY at camera-snapshot/pose events (the caller's law) — never per frame. */
export function makeLodLadder(): { rung(ratio: number, frustumOut: boolean): LodRung; current(): LodRung } {
  let i = 0;
  return {
    rung(ratio, frustumOut) {
      if (frustumOut) { i = 3; return 'culled'; }
      const r = Number.isFinite(ratio) ? ratio : 0;
      while (i < 3 && r < LOD_ENTERS[i]!) i++;
      while (i > 0 && r > LOD_EXITS[i - 1]!) i--;
      return LOD_RUNGS[i]!;
    },
    current: () => LOD_RUNGS[i]!,
  };
}

/** Event-time LOD input for a chart-anchored quad at (world.x, world.y, zR): the projected-
 *  size ratio (minor axis ÷ rest minor — the SEALED projectedMinorAxis serves both faces:
 *  billboard = 1/w, in-plane = corner projection with the tilt cosines — under the graved
 *  zLim = 0.6·d a billboard's ratio floors at ~0.625, so the deep rungs are DRIVEN by the
 *  in-plane face under tilt, plus frustum-out for both), the anchor's w (the S5 fixed-
 *  screen-size pre-scale for proxy/point quads), and the frustum test (the FULL-rung
 *  billboard-equivalent screen AABB vs the canvas — conservative for in-plane; partially
 *  visible is NOT out). Null on a degenerate camera or a behind-camera anchor (caller
 *  keeps its current rung — a glitch never suspends). */
export function lodInput(
  f: CameraConfig, world: { x: number; y: number }, zR: number, restW: number, restH: number,
  billboard = true,
): { ratio: number; w: number; frustumOut: boolean } | null {
  const v = chartAnchorToViewport(f, world, zR);
  if (v === null) return null;
  const zW = worldZforZR(f, world.x, world.y, zR);
  if (zW === null) return null;
  const cam = makeCamera(f);
  const w = 1 - zR / cam.d;
  if (!(w > 0) || !Number.isFinite(w)) return null;
  const restMinor = Math.min(restW, restH);
  if (!(restMinor > 0)) return null;
  const minor = projectedMinorAxis(f, {
    anchorMode: 'chart', anchorX: world.x, anchorY: world.y,
    halfW: restW / 2, halfH: restH / 2, depth: zW, billboard,
  });
  if (!Number.isFinite(minor)) return null;
  const halfW = restW / (2 * w);
  const halfH = restH / (2 * w);
  const frustumOut = v.x + halfW < 0 || v.x - halfW > f.cw || v.y + halfH < 0 || v.y - halfH > f.ch;
  return { ratio: minor / restMinor, w, frustumOut };
}

/** zNorm ⇄ zR (the §14 storage rule, both total): zR = zNorm·zLimOf(f), re-clamped. */
export function zRofNorm(f: CameraConfig, zNorm: number): number {
  const zLim = zLimOf(f);
  const n = Number.isFinite(zNorm) ? (zNorm < -1 ? -1 : zNorm > 1 ? 1 : zNorm) : 0;
  return n * zLim;
}
export function normOfZR(f: CameraConfig, zR: number): number {
  const zLim = zLimOf(f);
  if (!(zLim > 0) || !Number.isFinite(zR)) return 0;
  const n = zR / zLim;
  return n < -1 ? -1 : n > 1 ? 1 : n;
}
