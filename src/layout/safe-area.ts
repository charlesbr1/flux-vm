// src/layout/safe-area.ts — §15.1 PURE core: per-cell obstacles + per-edge safe-area insets.
//
// The LM is the « OS » announcing the safe zone (the shipped 1-D seed is chart-ui/bottom-inset.ts
// `computeSafeBottom`, generalized ×4 here). Boundary contract (I-LM4, §15.1):
//   · obstacles(): the overlapping float/pinned rects CLIPPED to the pane, PANE-LOCAL CSS px, in
//     CANONICAL order (z DESCENDING, then x, then y) — same coordinate space as the pane rect;
//   · safeArea(): per-edge insets {top,right,bottom,left}, CSS px, INTEGER-rounded (« le plus
//     grand sous-rect libre » was rejected as ambiguous at ≥2 obstacles);
//   · recomputed on layout change, NEVER per frame (mid-drag the float rides ABOVE in z — the
//     transient overlap is the intended stacking model; dodging waits for the settle);
//   · getters O(1) — the crosshair polls per pointermove, so the LM hands back retained results.
//
// EDGE-CROSSING inset rule (the ×4 generalization of computeSafeBottom's « bottom-anchored »
// band): an obstacle insets edge E iff its CLIPPED rect touches the pane's E border — i.e. the
// float genuinely crosses (or hugs) that edge, the safe-area-inset semantic (screen-edge-attached
// chrome, iOS env(safe-area-inset-*)). Its inset is the penetration depth from that border. A
// float entirely INSIDE the pane (touching no border) insets NOTHING — it still rides
// `obstacles[]`, where the label candidate-chain consumer (§15.1) dodges it; the plot padT-fold
// consumer reads inset.top (a top-crossing float clips to y=0 by construction). No breathing
// `gap` here — the 1-D seed's gap was the toast consumer's clearance policy; the LM announces raw
// geometry and each consumer adds its own margin (I-LM4: policy stays consumer-side).
//
// T1-pure: types + math, zero DOM, zero chart imports. The S5 split-controller feeds it the
// solver cell rects + the store's float placements and retains the results per cell.

import type { Rect, SafeArea } from './port.ts';

/** One overlapping element as the LM sees it: a workspace-space CSS rect + its z rank. */
export interface ObstacleInput {
  readonly rect: Rect;
  readonly z: number;
}

/** Clamp helper — the empty intersection collapses to w/h 0 and is dropped by the caller. */
const intersect = (a: Rect, b: Rect): Rect => {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.w, b.x + b.w);
  const btm = Math.min(a.y + a.h, b.y + b.h);
  return { x, y, w: r - x, h: btm - y };
};

/**
 * The pane's obstacle list (§15.1): every input whose rect genuinely OVERLAPS the pane, clipped
 * to it and re-expressed PANE-LOCAL (origin = the pane's top-left), in canonical order — z
 * DESCENDING (the topmost float first), ties by x then y. Zero-area overlaps (edge-kissing
 * neighbours) are NOT obstacles. Pure; the caller retains the result (O(1) getters).
 */
export function computeObstacles(paneRect: Rect, inputs: readonly ObstacleInput[]): Rect[] {
  const out: { rect: Rect; z: number }[] = [];
  for (const o of inputs) {
    const c = intersect(paneRect, o.rect);
    if (!(c.w > 0) || !(c.h > 0)) continue;            // outside / edge-kissing → not an obstacle
    out.push({ rect: { x: c.x - paneRect.x, y: c.y - paneRect.y, w: c.w, h: c.h }, z: o.z });
  }
  out.sort((a, b) => (b.z - a.z) || (a.rect.x - b.rect.x) || (a.rect.y - b.rect.y));
  return out.map((o) => o.rect);
}

/**
 * Per-edge safe-area insets from PANE-LOCAL obstacles (the computeObstacles output — already
 * clipped, so touching a border means the float CROSSES or hugs that edge). For each edge, the
 * inset is the MAX penetration among the obstacles touching it; edges nobody touches stay 0.
 * Integer-rounded per §15.1. Pure.
 */
export function computeSafeArea(paneW: number, paneH: number, obstacles: readonly Rect[]): SafeArea {
  // Seal p4 (MED) — the RIGHT/BOTTOM hug gates are FLOAT-TOLERANT: a clipped obstacle's far edge
  // is reconstructed as `(pane.x + pane.w) − pane.x`, which at FRACTIONAL pane dims (rectCss from
  // odd device ints — 801/2 = 400.5 — or dpr 1.25/2.6) lands at `paneW − ~1e-13` in IEEE754, so a
  // strict `>=` silently missed the hug (inset 0 for a genuinely crossing float). TOP/LEFT stay
  // exact: a clipped near edge is `max(a,b) − pane` = 0 by exact subtraction. The 1e-6 tolerance
  // cannot mint a false hug — a real sub-pixel GAP is ≥ 1 device px / dpr ≫ 1e-6, and the output
  // rounds to integers anyway.
  const EPS = 1e-6;
  let top = 0, right = 0, bottom = 0, left = 0;
  for (const r of obstacles) {
    if (r.y <= 0 && r.y + r.h > top) top = r.y + r.h;                             // crosses/hugs the TOP border → penetration = its bottom edge
    if (r.x <= 0 && r.x + r.w > left) left = r.x + r.w;
    if (r.y + r.h >= paneH - EPS && paneH - r.y > bottom) bottom = paneH - r.y;   // crosses/hugs the BOTTOM border → penetration = paneH − its top edge
    if (r.x + r.w >= paneW - EPS && paneW - r.x > right) right = paneW - r.x;
  }
  return { top: Math.round(top), right: Math.round(right), bottom: Math.round(bottom), left: Math.round(left) };
}
