// src/layout/frost-policy.ts — the §5.5 conditional-frost GEOMETRY policy (P-LM palier 4
// DEPTH · S1 · T1 pure; DESIGN-p4-depth.md §1). Frost mode is a geometry DECISION, not a
// rendering feature: one pure function over the SETTLED store rects (§5.6 rule 1 — never the
// animated preview rects), recomputed on `onLayoutChange`, never per frame.
//
// The §5.5 rule this module pins:
//  · 'backdrop' — the frame rect shares pixels with NO live canvas below: CSS
//    `backdrop-filter` is free there (damage-driven compositing over a static page — H4
//    measured it holds cadence even over live canvas, but §5.5 keeps the conservative rule).
//  · 'baked' — the frame overlaps live pixels: a SELF-CONTAINED glass (no backdrop sampling —
//    a live canvas below would re-blur at chart cadence otherwise). Visually indistinguishable
//    from sampled frost on 6-16 px frames over dark themes (§5.5; the integration palier's
//    review harness pins the one-off side-by-side screenshot).
//
// Both rect lists mean the same thing — "live pixels here": chartCellRects are the store's
// chart cells (the canonical live canvas), liveCanvasRects are whatever other live substrates
// the integration layer registers (video, animated islands). The split exists because the two
// come from different sources, not because the rule differs.
//
// Conservative bias, structural: every input this function cannot PROVE static resolves to
// 'baked'. Choosing 'backdrop' wrongly is a cadence cliff (§16 re-blur at chart rate);
// choosing 'baked' wrongly costs nothing measurable. So a non-finite frame or list rect ⇒
// 'baked'; only a finite, strictly-overlap-free configuration earns 'backdrop'.
//
// The upgrade (a float over live may swap baked → sampled 2a, or a compositor 2b pane,
// reading `governor.effects().allowGrade2b`) is an L4 policy of the integration palier —
// deliberately NOT here (§1: this module is the geometry rule only). Owner ruling 2026-07-30
// WIDENED that L4 policy to every float over live (was: focused only) — the governor stays
// the cadence guard; this module's geometry verdict is unchanged.

export interface Rect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

export type FrostMode = 'backdrop' | 'baked';

const finite = (r: Rect): boolean =>
  Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h);

/** Strict positive-area overlap — touching edges/corners share ZERO pixels, so a frame that
 *  merely abuts a live canvas still has a provably static backdrop under EVERY one of its
 *  pixels ('backdrop' stays free there). Exact while x, w and x+w are representable (the
 *  additions round past 2^53 ≈ 9e15 px — no viewport lives there; 1e15 is still ULP-exact). */
const overlaps = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export function frostModeFor(
  frameRect: Rect,
  chartCellRects: readonly Rect[],
  liveCanvasRects: readonly Rect[],
): FrostMode {
  // an unknowable frame could be anywhere — conservative (see header)
  if (!finite(frameRect)) return 'baked';
  // a degenerate frame paints zero pixels: backdrop-filter over nothing is free by definition
  if (!(frameRect.w > 0) || !(frameRect.h > 0)) return 'backdrop';
  for (const list of [chartCellRects, liveCanvasRects]) {
    for (const r of list) {
      // an unknowable live rect could be anywhere UNDER the frame — conservative
      if (!finite(r)) return 'baked';
      // a degenerate live rect has no pixels — it cannot be sampled, skip it
      if (r.w > 0 && r.h > 0 && overlaps(frameRect, r)) return 'baked';
    }
  }
  return 'backdrop';
}

// ── The two frost materials (§5.5 look; the baked class is the design's pinned recipe) ────────

export const FROST_BACKDROP_CLASS = 'lm-frost-backdrop';
export const FROST_BAKED_CLASS = 'lm-frost-baked';

export function frostClassFor(mode: FrostMode): string {
  return mode === 'backdrop' ? FROST_BACKDROP_CLASS : FROST_BAKED_CLASS;
}

/** 64×64 seamlessly-tiling blue-noise dither, GA8 PNG (gray = void-and-cluster rank, constant
 *  alpha 8/255 ≈ the §5.5 « 3 % »). Kills the color-mix banding of the baked glass on dark
 *  themes — a flat 78 % mix posterizes visibly there; blur sampling (backdrop mode) does not,
 *  so the noise is baked-only. Provenance: Ulichney void-and-cluster on the 64×64 torus,
 *  σ = 1.5, mulberry32 seed 1, kernel = round(gaussian · 2^20) — an INTEGER kernel, so every
 *  energy is an exact ~32-bit sum (splat ± cancels exactly, argmax gaps are whole units, ties
 *  break by index) and the only engine-defined op, Math.exp, sits ~2^29 × its ULP away from
 *  any rounding boundary: the ranks are bit-reproducible across engines, not just on V8. The
 *  test regenerates them from those constants and pixel-compares the DECODED planes (the
 *  string is additionally hash-pinned; deflate bytes are never compared — zlib output is not
 *  stable across versions, inflate is). */
export const FROST_NOISE_PNG_URI = 'data:image/png;base64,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';

const FROST_HAIRLINE = 'inset 0 0 0 1px var(--lm-frost-line, rgba(237, 237, 242, 0.07))';

/** The two mode classes as one injectable stylesheet snippet. Shared skeleton (panel tint +
 *  1 px inner hairline) so a frostModeFor swap never jumps; the modes differ ONLY in how the
 *  glass is sampled (real backdrop blur vs baked noise). The backdrop tint sits lighter (62 %)
 *  because the blurred below shows through it — the baked 78 % stands alone (§1 recipe); the
 *  side-by-side screenshot of the integration palier is the parity proof. Custom props
 *  (--lm-panel-bg / --lm-frost-line) fall back to the lm-workspace palette, so the classes
 *  are self-contained anywhere. */
export const FROST_CSS = `.${FROST_BACKDROP_CLASS} {
  background: color-mix(in srgb, var(--lm-panel-bg, #0b0f14) 62%, transparent);
  -webkit-backdrop-filter: blur(16px) saturate(1.1); backdrop-filter: blur(16px) saturate(1.1);
  box-shadow: ${FROST_HAIRLINE};
}
.${FROST_BAKED_CLASS} {
  background: url(${FROST_NOISE_PNG_URI}) repeat, color-mix(in srgb, var(--lm-panel-bg, #0b0f14) 78%, transparent);
  box-shadow: ${FROST_HAIRLINE};
}
`;
