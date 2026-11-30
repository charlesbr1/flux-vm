// tests/gpu-oracle/skin-lab/rigid-metrics.mjs — node-pure judges for H3 (DESIGN §5.2:
// « H3 lensing + rigidité des glyphes — pixel-diff PAR BOÎTE après recalage de sa translation
// = 0 ; 0 chevauchement ») and the reference algorithms the production capture-replay (volet B)
// will mirror: rigid content boxes translate by a device-snapped field sample at their anchor,
// with a PAIRWISE-CLAMPED amplitude so no two boxes ever overlap (§5.2 « amplitude clampée
// pairwise »).

/** Exact byte diff of two same-size RGBA crops; returns the count of differing PIXELS. */
export function diffPixels(a, b) {
  if (a.rgba.length !== b.rgba.length || a.w !== b.w || a.h !== b.h) return Number.POSITIVE_INFINITY;
  let bad = 0;
  for (let i = 0; i < a.rgba.length; i += 4) {
    if (a.rgba[i] !== b.rgba[i] || a.rgba[i + 1] !== b.rgba[i + 1]
      || a.rgba[i + 2] !== b.rgba[i + 2] || a.rgba[i + 3] !== b.rgba[i + 3]) bad++;
  }
  return bad;
}

/** Axis-aligned rect overlap area (rects as {x, y, w, h}). */
export function overlapArea(a, b) {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return ox > 0 && oy > 0 ? ox * oy : 0;
}

/** Max pairwise overlap area over a rect set (0 = fully disjoint). */
export function maxPairwiseOverlap(rects) {
  let worst = 0;
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const o = overlapArea(rects[i], rects[j]);
      if (o > worst) worst = o;
    }
  }
  return worst;
}

const translated = (rects, deltas, s, snap) => rects.map((r, i) => ({
  x: r.x + (snap ? Math.round(deltas[i].dx * s) : deltas[i].dx * s),
  y: r.y + (snap ? Math.round(deltas[i].dy * s) : deltas[i].dy * s),
  w: r.w, h: r.h,
}));

/**
 * §5.2 pairwise amplitude clamp — UNIFORM scale form: the largest λ ∈ [0, 1] such that every
 * box translated by λ·δᵢ stays pairwise disjoint (assuming the REST layout is disjoint,
 * λ = 0 always qualifies). Uniform scaling preserves the field's SHAPE (all boxes keep their
 * relative motion — no per-box order dependence), matches « amplitude clampée pairwise », and
 * is deterministic.
 * `snap` (DEFAULT true) evaluates disjointness on the DEVICE-SNAPPED translations — what is
 * actually drawn: a continuous-only clamp can green-light a λ whose rounded deltas overlap by
 * up to ~1 px each side (A3 review pass-1, proven 8.1 px²). Safety does NOT rest on the
 * predicate being globally monotone (pass-through configurations are not): the bisection's
 * loop invariant is that `lo` only ever advances to an EVALUATED-disjoint λ, so the returned
 * value is always disjoint given a disjoint rest layout (A3 pass-2 verification).
 */
export function clampPairwiseScale(rects, deltas, { iterations = 12, snap = true } = {}) {
  if (maxPairwiseOverlap(translated(rects, deltas, 1, snap)) === 0) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < iterations; i++) {
    const mid = (lo + hi) / 2;
    if (maxPairwiseOverlap(translated(rects, deltas, mid, snap)) === 0) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Device-px snap of a delta pair (§5.2: content quads snap to whole device px so glyph
 *  bytes survive translation exactly — the H3 zero-diff bar depends on it). */
export function snapDelta(dx, dy) {
  return { dx: Math.round(dx), dy: Math.round(dy) };
}
