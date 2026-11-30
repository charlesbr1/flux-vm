// src/layout/ripple-field.ts — frame-only ripple on traversed panes (P-LM wave 1 · T1).
//
// DESIGN-liquid-layout-engine §6 (« Creux/onde sur les panes traversés » — ON, subtle, LOCKED;
// user decision 2026-07-06: ALL traversed panes, frame-only): while a pane is dragged across
// its neighbours, each traversed pane's FRAME RING receives a radial impulse (the same
// soft-body solver rides it — rim band waving in the already-armed compositor pass) plus a
// SUBTLE RIGID DEPRESSION (1-2 px, CSS transform on the whole pane, never a content warp).
// The pane below NEVER migrates substrate — zero capture, zero cost when nothing traverses.
//
// Contract decisions this module pins:
//  · PURE COMPUTATION ONLY. This module mints impulse vectors and depression offsets as data;
//    it owns no ring, no DOM, no schedule. The effect layer owns the per-pane ring (pool,
//    §2bis resource continuity), feeds `sweepImpulse` into `ring.excite(…, originIndex)`, and
//    applies `depressionAt` as a CSS transform. Traversal DETECTION is the drag-controller's
//    (hit-test on settled rects, §12 — palier 2); rate policy (coalescing sweeps) is the
//    effect layer's; « Calme » cuts by simply not calling (the effect-set swap, §2).
//  · The impulse is RADIAL from the crossing point: vertex i gets
//    `amp · speedScale · exp(−dist_i/σ) · dir_i` with σ = sigmaFrac · min(paneW, paneH) —
//    an outward push, strongest at the nearest rim, exponentially localized. `speedScale`
//    saturates with drag speed (tanh(speed/speedRef)) so a flick never mints an unbounded
//    impulse. The wave ORIGIN is the nearest ring vertex (feeds excite's waveOriginIndex).
//  · The depression is a CLOSED-FORM pulse (D6 — never a dt-blend): the canonical smooth bump
//    `A · (t/τ) · e^(1 − t/τ)` — 0 at t=0, peak exactly A at t=τ, →0 — aimed along the drag
//    direction, magnitude capped by `depressionPx` (1-2 px by design). Pure function of
//    (velocity, elapsed) — rendering while it decays costs one expression, no state.
//  · Presets only (the §6 look is locked « subtil »): amplitude/σ/τ live in a frozen map, the
//    caller picks — no free-floating magic numbers at call sites.

// ── Params & presets ──────────────────────────────────────────────────────────────────────────

export interface RippleParams {
  /** impulse amplitude at zero distance, px/s of ring velocity. */
  readonly amp: number;
  /** falloff radius as a fraction of the traversed pane's min dimension. */
  readonly sigmaFrac: number;
  /** drag speed (px/s) at which the impulse reaches ~76% of its cap (tanh knee). */
  readonly speedRef: number;
  /** rigid depression peak, px (1-2 by design — §6). */
  readonly depressionPx: number;
  /** depression pulse time-to-peak, ms. */
  readonly depressionTauMs: number;
}

/** The locked « subtil » look (§6) + a calibration-lab variant. */
export const RIPPLE_PRESETS: Readonly<Record<'subtle' | 'lab', RippleParams>> = Object.freeze({
  subtle: Object.freeze({ amp: 220, sigmaFrac: 0.3, speedRef: 900, depressionPx: 1.5, depressionTauMs: 140 }),
  lab: Object.freeze({ amp: 420, sigmaFrac: 0.45, speedRef: 700, depressionPx: 2, depressionTauMs: 180 }),
});

// ── The radial sweep impulse ──────────────────────────────────────────────────────────────────

export interface SweepInput {
  /** the traversed pane's ring REST positions (readRest output — the ring stays the SSOT). */
  readonly restX: Float64Array;
  readonly restY: Float64Array;
  /** where the dragged pane crosses (css px, same space as the ring). */
  readonly crossingX: number;
  readonly crossingY: number;
  /** the drag velocity (px/s) — scales the impulse, aims the depression. */
  readonly vx: number;
  readonly vy: number;
  /** the traversed pane's dimensions (σ = sigmaFrac · min(w, h)). */
  readonly paneW: number;
  readonly paneH: number;
  readonly params: RippleParams;
}

/**
 * Mint the per-vertex radial impulse into the caller's arrays (zero alloc — sized to the
 * ring). Returns the wave origin (nearest vertex to the crossing) for `excite`. A zero-speed
 * sweep mints zero impulse (origin still resolved).
 */
export function sweepImpulse(input: SweepInput, outVx: Float64Array, outVy: Float64Array): { originIndex: number } {
  const { restX, restY, crossingX, crossingY, params } = input;
  const n = restX.length;
  if (restY.length !== n || outVx.length !== n || outVy.length !== n) {
    throw new Error(`ripple-field: array length mismatch (ring ${n})`);
  }
  if (!(n > 0)) throw new Error('ripple-field: empty ring');
  const minDim = Math.min(input.paneW, input.paneH);
  const sigma = Math.max(1e-6, params.sigmaFrac * Math.max(0, minDim));
  const speed = Math.hypot(input.vx, input.vy);
  const scale = params.amp * Math.tanh(speed / params.speedRef);

  let originIndex = 0;
  let bestD = Infinity;
  for (let i = 0; i < n; i++) {
    const dx = restX[i] - crossingX;
    const dy = restY[i] - crossingY;
    const d = Math.hypot(dx, dy);
    if (d < bestD) { bestD = d; originIndex = i; }
    if (scale === 0) { outVx[i] = 0; outVy[i] = 0; continue; }
    const mag = scale * Math.exp(-d / sigma);
    if (d > 1e-9) {
      outVx[i] = (dx / d) * mag;                       // outward radial push
      outVy[i] = (dy / d) * mag;
    } else {
      // The crossing sits ON a vertex: push along the drag direction (radial is undefined).
      const inv = speed > 0 ? 1 / speed : 0;
      outVx[i] = input.vx * inv * mag;
      outVy[i] = input.vy * inv * mag;
    }
  }
  return { originIndex };
}

// ── The rigid depression pulse (closed form — D6) ─────────────────────────────────────────────

/**
 * The whole-pane rigid offset `sinceMs` after a sweep: the canonical smooth bump
 * `A·(t/τ)·e^(1−t/τ)` aimed along the drag direction — 0 at t=0, peak = depressionPx at τ,
 * asymptotically 0 (≤ 1% past ~7τ). Writes {x, y} into the caller's object (zero alloc).
 * Zero velocity ⇒ zero offset (no direction to aim).
 */
export function depressionAt(
  vx: number, vy: number, sinceMs: number, params: RippleParams, out: { x: number; y: number },
): void {
  const speed = Math.hypot(vx, vy);
  if (speed <= 0 || sinceMs <= 0 || !Number.isFinite(sinceMs)) {
    out.x = 0;
    out.y = 0;
    return;
  }
  const r = sinceMs / params.depressionTauMs;
  const mag = params.depressionPx * r * Math.exp(1 - r);
  out.x = (vx / speed) * mag;
  out.y = (vy / speed) * mag;
}

/** The instant past which the depression is visually dead (< 1% of its peak) — the effect
 *  layer stops applying the transform there (frame-only: nothing persists). */
export function depressionEndMs(params: RippleParams): number {
  return params.depressionTauMs * 7.7;
}
