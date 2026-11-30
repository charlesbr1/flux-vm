// src/layout/capture-replay.ts — measured-box capture → paint-op replay for rasterize-on-
// interaction (P-LM palier 3 · T1; spec §3/§5.2/§5.4/§16 + SKIN-LAB-REPORT freeze riders).
//
// A pane entering a LIQUIDE/FLOTTANT interaction swaps its live DOM for a texture of itself.
// This module is the PURE half of that swap: it measures a subtree into a replayable snapshot
// (device-px paint ops + the §5.2 rigid content boxes), lints that the content only uses the
// reproducible style surface, replays the snapshot onto any 2D context, ports the lab-sealed
// pairwise translation clamp, and runs the per-pane capture lifecycle (arm → rasterize →
// ready → release) against injected hosts.
//
// Contract decisions this module pins:
//  · T1 PURITY SEAM: every ambient dependency is INJECTED — computed styles + ranges via
//    CaptureEnv, rasterization via RasterHost, time via now()/TimerHost, texture lifetime via
//    the sealed effect-runtime ResourcePool. DOM objects arrive as structural interfaces
//    (ElementLike…) the real DOM satisfies; node tests use plain-object fakes.
//  · DEVICE-SNAP DISCIPLINE (H3 seal): box rects round PER-EDGE to whole device px (butting
//    edges stay butting through rounding); text pen positions stay fractional (glyph AA is
//    the rasterizer's job). Replay translations are snapped and pairwise-clamped by
//    clampBoxTranslationsPairwise — the exact port of the lab reference that held the H3
//    zero-diff bar (snap-aware bisection, lo only advances to evaluated-disjoint λ).
//  · CAPTURABLE_STYLES IS A CLOSED SET: measure lints every visited element against neutral
//    probes (transform:none, box-shadow:none…) and either throws (default — LM chrome owns
//    its style surface) or collects violations onto the snapshot. A violation means replay
//    cannot be pixel-faithful; silence would be a lie (§16 doctrine).
//  · PAINT ORDER = DOM ORDER (z-index/stacking re-orders are probed away): own box →
//    clip-push (overflow ≠ visible, radius-aware) → text runs + children → clip-pop.
//    visibility:hidden occupies but paints nothing (children may re-show); display:none and
//    [data-capture-exempt] prune whole subtrees (§5.4 portals/floating chrome).
//  · TEXT = PER-LINE RUNS measured through the injected Range (greedy offset walk, O(chars)
//    remeasures — LM chrome text, bound documented): each line becomes one fillText at its
//    measured left edge, baseline = line top + ascent (env.fontMetrics when provided, else
//    the 0.8-em heuristic — B2 SSIM goldens judge the end result). Whitespace collapses per
//    css-text 'normal'/'nowrap' (NBSP survives); other white-space values are probed.
//  · POOL POLICY (§16): texture buckets ceil to 64-px multiples (NEVER pow2 — a 1025-px pane
//    must not double its footprint); captures cap at 2048 device px on the long side (scaled
//    down at capture, stretched at replay — soft-in-motion is the accepted trade); ~6
//    entries / 64 MB LRU alive during interaction only. The controller enforces both; panes
//    with a CONFIRMED drag are never evicted.
//  · CONTROLLER FSM (§5.4): arm() is SPECULATIVE (pointer-down, before slop) — it measures
//    SYNCHRONOUSLY (layout is coherent at event time) and rasterizes in the background;
//    cancel() aborts (tap); confirmDrag() marks the capture load-bearing; capture-not-ready
//    at confirm is NORMAL (the consumer follows DOM until onReady). Re-grab-mid-settle
//    re-holds the SAME pool slot: a live texture is reused with ZERO re-rasterize (§2bis
//    continuity); a stale one (content changed while parked) shows instantly AND re-captures
//    behind the reuse, swapping atomically.
//  · RECAPTURE (§5.4): notifyContentChanged is the ONLY refresh signal (reconciler commit /
//    notifyPaint — never MutationObserver, never getImageData), coalesced per pane to
//    ≤ 1/minRecaptureMs (30 Hz default — B2-ratified, b2-cadence.json) with a trailing edge,
//    gated by the injected frame
//    budget, and GENERATION-COUNTED: a snapshot raced by a newer change re-captures exactly
//    once more. The swap disposes the old handle only after the new one resolves, and a
//    BUCKET MIGRATION keeps the outgoing texture addressable until the incoming one lands —
//    a ready pane never gapes. On an idle pane with no texture (failed rasterize, external
//    pool flush) the signal RETRIES under the same discipline — self-heal, never a dead pane.
//  · DAMAGE ADVISORY (dirtyDev): notify rects union per coalescing window and ride the
//    RasterRequest (dirty + previous) when the live texture's geometry is unchanged — the
//    host may then patch a subrect (fresh copy or queue-atomic IN PLACE returning the same
//    handle; the controller never disposes an in-place result, live or late). Wrong, missing
//    or lost advice (abort consumes it) degrades to a FULL repaint — never to under-painting.
//  · TOTAL METHODS: every controller method accepts any paneId — unknown or LRU-evicted panes
//    no-op (the gesture layer can race an eviction legitimately; §5.4 not-ready-is-normal
//    makes silence safe). Real caller bugs surface through isReady/getView, not throws.
//  · ABORT DISCIPLINE (effect-runtime house rule): one AbortController per in-flight
//    rasterize, ≤ 1 in-flight per pane. A rasterize resolving AFTER its abort disposes its
//    result and mutates nothing; a live rasterize rejecting routes to onError and the pane
//    stays not-ready (consumer keeps following DOM); aborted rejections are expected silence.
//  · PREMULTIPLIED sRGB-CARRYING BYTES (§16): premultiply/unpremultiply/compositeOver are
//    the integer byte-exact reference the B2 goldens judge GPU output against.

import type { ResourcePool, TimerHost } from './effect-runtime.ts';
// Geometry types + §16 pool arithmetic live in the DOM-free capture-geometry.ts (palier-3 L2
// rider — the render-worker program consumes them without this file's DOM-typed graph); the
// full surface is re-exported here so every pre-rider consumer is untouched.
import { POOL_GRAIN, poolBucket, poolKey, uvRect, captureScale, bucketBytes, DEFAULT_MAX_CAPTURE_SIDE, DEFAULT_MAX_ENTRIES, DEFAULT_MAX_BYTES, DEFAULT_MIN_RECAPTURE_MS, DEFAULT_RELEASE_AFTER_MS } from './capture-geometry.ts';
import type { CaptureRect, MeasuredBox } from './capture-geometry.ts';
export { POOL_GRAIN, DEFAULT_MAX_CAPTURE_SIDE, DEFAULT_MAX_ENTRIES, DEFAULT_MAX_BYTES, DEFAULT_MIN_RECAPTURE_MS, DEFAULT_RELEASE_AFTER_MS, poolBucket, poolKey, uvRect, captureScale, bucketBytes } from './capture-geometry.ts';
export type { CaptureRect, MeasuredBox } from './capture-geometry.ts';

// ── Injected DOM seam (structural — the real DOM satisfies these) ────────────────────────────

export interface RectLike {
  readonly left: number; readonly top: number;
  readonly width: number; readonly height: number;
}

export interface NodeLike { readonly nodeType: number }

export interface TextLike extends NodeLike { readonly data: string }

export interface ElementLike extends NodeLike {
  readonly tagName: string;
  readonly childNodes: ArrayLike<NodeLike>;
  getBoundingClientRect(): RectLike;
  getAttribute(name: string): string | null;
}

export interface StyleLike { getPropertyValue(prop: string): string }

export interface RangeLike {
  // NodeLike (not TextLike) so the REAL Range satisfies this seam bivariantly — the measurer
  // only ever passes Text nodes.
  setStart(node: NodeLike, offset: number): void;
  setEnd(node: NodeLike, offset: number): void;
  getClientRects(): ArrayLike<RectLike>;
}

export interface CaptureEnv {
  getComputedStyle(el: ElementLike): StyleLike;
  createRange(): RangeLike;
  readonly dpr: number;
  /** Optional real font metrics for a resolved canvas font string (browser adapter: offscreen
   *  measureText). The font string carries its CSS-px size — the ascent answers in CSS px
   *  (device scaling is the module's job). Absent or null → the 0.8-em ascent heuristic. */
  fontMetrics?(font: string): { readonly ascent: number } | null;
}

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const isElementNode = (n: NodeLike): n is ElementLike => n.nodeType === ELEMENT_NODE;
const isTextNode = (n: NodeLike): n is TextLike => n.nodeType === TEXT_NODE;

// ── Snapshot vocabulary ───────────────────────────────────────────────────────────────────────

/** Corner radii tl/tr/br/bl, device px (fractional allowed — arcs are AA'd anyway). */
export type Radius4 = readonly [number, number, number, number];

/** One border side; w = 0 means none (color then irrelevant). Device px, ≥ 1 when present. */
export interface BorderSide { readonly w: number; readonly color: string }

/** top / right / bottom / left. */
export type Borders4 = readonly [BorderSide, BorderSide, BorderSide, BorderSide];

/** One painted line of a Text node. Pen position is fractional device px. */
export interface TextRun {
  readonly text: string;
  readonly xDev: number;
  readonly yBaselineDev: number;
}

export type PaintOp =
  | {
    readonly kind: 'box';
    readonly rect: CaptureRect;
    /** CSS color, or null when the background is fully transparent (nothing to fill). */
    readonly fill: string | null;
    readonly radius: Radius4;
    readonly borders: Borders4 | null;
    readonly alpha: number;
  }
  | {
    readonly kind: 'text';
    /** Canvas font string with its CSS-px size — the painter scales by snapshot.dpr around
     *  text ops so the DOM's exact optically-sized glyph instances are used (B2). */
    readonly font: string;
    readonly color: string;
    readonly alpha: number;
    readonly runs: readonly TextRun[];
  }
  | {
    readonly kind: 'image';
    readonly rect: CaptureRect;
    /** Opaque replaced-content handle (the measured element) — the raster host interprets it
     *  (drawImage for img/canvas, serialize-then-draw for inline svg). */
    readonly source: unknown;
    readonly srcRect?: CaptureRect;
    readonly alpha: number;
  }
  | { readonly kind: 'clip-push'; readonly rect: CaptureRect; readonly radius: Radius4 }
  | { readonly kind: 'clip-pop' };

/** A §5.2 capturable-style contract breach found at snapshot time (tag + the offending
 *  property/value) — surfaced so the capture pipeline can report WHAT the replay will not
 *  reproduce faithfully instead of silently diverging. */
export interface StyleViolation {
  readonly tag: string;
  readonly prop: string;
  readonly value: string;
}

export interface CaptureSnapshot {
  readonly wDev: number;
  readonly hDev: number;
  readonly dpr: number;
  readonly ops: readonly PaintOp[];
  readonly boxes: readonly MeasuredBox[];
  /** Non-empty only under lint:'collect' — 'throw' raises CaptureStyleError instead. */
  readonly violations: readonly StyleViolation[];
}

// ── CAPTURABLE_STYLES — the closed reproducible surface + its lint ────────────────────────────

/** The style surface the replay painter reproduces. Everything paint-relevant OUTSIDE this set
 *  is probed by lintCapturableStyles below; layout-relevant properties (padding, flex, grid…)
 *  are free — geometry is MEASURED, not recomputed. */
export const CAPTURABLE_STYLES: ReadonlySet<string> = new Set([
  'background-color', 'color', 'opacity', 'visibility', 'display',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-top-left-radius', 'border-top-right-radius',
  'border-bottom-right-radius', 'border-bottom-left-radius',
  'font-family', 'font-size', 'font-weight', 'font-style', 'line-height',
  'overflow-x', 'overflow-y', 'text-align',
]);

/** Paint-relevant properties the painter CANNOT reproduce, with their neutral computed values
 *  ('' — unset on a fake — always passes). Any other value = violation. */
const RISK_PROBES: readonly (readonly [string, ReadonlySet<string>])[] = [
  ['transform', new Set(['none'])],
  ['filter', new Set(['none'])],
  ['backdrop-filter', new Set(['none'])],
  ['box-shadow', new Set(['none'])],
  ['text-shadow', new Set(['none'])],
  ['background-image', new Set(['none'])],
  ['clip-path', new Set(['none'])],
  ['mask-image', new Set(['none'])],
  ['mix-blend-mode', new Set(['normal'])],
  ['text-decoration-line', new Set(['none'])],
  ['text-transform', new Set(['none'])],
  ['letter-spacing', new Set(['normal'])],
  // Same class as letter-spacing: fillText applies none of these, and composeFont drops them
  // (canvas font shorthand carries style/weight/size/family only) — P9.
  ['word-spacing', new Set(['normal', '0px'])],
  ['font-stretch', new Set(['normal', '100%'])],
  ['font-variant', new Set(['normal'])],
  ['writing-mode', new Set(['horizontal-tb'])],
  ['direction', new Set(['ltr'])],
  ['outline-style', new Set(['none'])],
  ['z-index', new Set(['auto'])],
  // CSS Painting order steps 4/6: floats and POSITIONED elements (even z-index:auto) paint
  // AFTER static in-flow siblings — DOM-order replay cannot reproduce that re-ordering (P7).
  ['position', new Set(['static'])],
  ['float', new Set(['none'])],
  // Replaced content replays as object-fit:fill into the content box (drawImage stretch) —
  // cover/contain/none crops or letterboxes the live DOM instead (P9). Initial values are
  // 'fill'/'50% 50%' on every element, so these probes stay quiet on normal chrome.
  ['object-fit', new Set(['fill'])],
  ['object-position', new Set(['50% 50%'])],
  // The painter fills backgrounds at the BORDER box with a flat color — padding/content-box
  // clipped backgrounds and image borders cannot be reproduced (P13).
  ['background-clip', new Set(['border-box'])],
  ['border-image-source', new Set(['none'])],
  // Borders replay as SOLID bands/rings — dashed/dotted/double/groove… would silently paint
  // solid. Only the reproducible VALUES are neutral (the properties stay in CAPTURABLE_STYLES
  // for those values). Conservative: flags a styled zero-width border too — owned chrome
  // fixes that in seconds; silence would not (user-ratified post-seal).
  ['border-top-style', new Set(['none', 'hidden', 'solid'])],
  ['border-right-style', new Set(['none', 'hidden', 'solid'])],
  ['border-bottom-style', new Set(['none', 'hidden', 'solid'])],
  ['border-left-style', new Set(['none', 'hidden', 'solid'])],
  // normal + nowrap both collapse whitespace the way the text measurer assumes; pre* do not.
  ['white-space', new Set(['normal', 'nowrap'])],
  ['text-overflow', new Set(['clip'])],
];

export class CaptureStyleError extends Error {
  readonly violations: readonly StyleViolation[];
  constructor(violations: readonly StyleViolation[]) {
    const head = violations.slice(0, 3)
      .map((v) => `<${v.tag}> ${v.prop}: ${v.value}`).join(' · ');
    super(`capture-replay: ${violations.length} non-capturable style(s) — ${head}`);
    this.violations = violations;
  }
}

/** Probe ONE element's computed style against the closed-surface risks. */
export function lintCapturableStyles(el: ElementLike, env: CaptureEnv): StyleViolation[] {
  const st = env.getComputedStyle(el);
  const out: StyleViolation[] = [];
  for (const [prop, neutral] of RISK_PROBES) {
    const value = st.getPropertyValue(prop);
    if (value !== '' && !neutral.has(value)) out.push({ tag: el.tagName, prop, value });
  }
  return out;
}

// ── measure — subtree → CaptureSnapshot ───────────────────────────────────────────────────────

export type LintMode = 'throw' | 'collect';

export interface MeasureOptions { readonly lint?: LintMode }

const REPLACED_TAGS: ReadonlySet<string> = new Set(['IMG', 'CANVAS', 'VIDEO', 'SVG']);

/** Per-edge device rounding: left/top and right/bottom round INDEPENDENTLY so boxes that butt
 *  in CSS px still butt in device px (the H3 seam discipline). */
const toDevRect = (r: RectLike, ox: number, oy: number, dpr: number): CaptureRect => {
  const x = Math.round((r.left - ox) * dpr);
  const y = Math.round((r.top - oy) * dpr);
  return {
    x, y,
    w: Math.round((r.left - ox + r.width) * dpr) - x,
    h: Math.round((r.top - oy + r.height) * dpr) - y,
  };
};

const parseAlpha = (v: string): number => {
  if (v === '') return 1;
  const a = Number.parseFloat(v);
  return Number.isFinite(a) ? Math.min(1, Math.max(0, a)) : 1;
};

/** Computed lengths are always px; '' (unset fake) reads 0. Percent radii approximate as a
 *  fraction of the box's min side (circular approximation of CSS's elliptical %, fine for the
 *  pill/circle chrome cases); elliptical two-value corners keep their first (horizontal) radius. */
const parseRadiusPx = (v: string, boxMin: number): number => {
  if (v === '') return 0;
  const first = v.trim().split(/\s+/)[0];          // elliptical "H V": the FIRST token is kept,
  const n = Number.parseFloat(first);              // so its OWN unit decides (never V's — P4)
  if (!Number.isFinite(n) || n <= 0) return 0;
  return first.endsWith('%') ? (n / 100) * boxMin : n;
};

const isTransparent = (color: string): boolean =>
  color === '' || color === 'transparent' || /^rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0\s*\)$/.test(color);

interface WalkInherited { readonly alpha: number; readonly visible: boolean }

interface MeasureAcc {
  readonly env: CaptureEnv;
  readonly ox: number; readonly oy: number; readonly dpr: number;
  readonly ops: PaintOp[];
  readonly boxes: MeasuredBox[];
  readonly violations: StyleViolation[];
}

const borderSide = (st: StyleLike, side: 'top' | 'right' | 'bottom' | 'left', dpr: number): BorderSide => {
  const styleV = st.getPropertyValue(`border-${side}-style`);
  if (styleV === '' || styleV === 'none' || styleV === 'hidden') return { w: 0, color: '' };
  const w = Number.parseFloat(st.getPropertyValue(`border-${side}-width`));
  if (!Number.isFinite(w) || w <= 0) return { w: 0, color: '' };
  // Hairline discipline: a sub-device-px border must not vanish through rounding.
  return { w: Math.max(1, Math.round(w * dpr)), color: st.getPropertyValue(`border-${side}-color`) };
};

const cornerRadii = (st: StyleLike, rect: CaptureRect, dpr: number): Radius4 => {
  const boxMinCss = Math.min(rect.w, rect.h) / dpr;
  const r = (corner: string): number =>
    parseRadiusPx(st.getPropertyValue(`border-${corner}-radius`), boxMinCss) * dpr;
  return [r('top-left'), r('top-right'), r('bottom-right'), r('bottom-left')];
};

/** CSS inner-curve rule: an inner radius is the outer one minus the adjacent border widths
 *  (floored at 0) — shared by the painter's border ring, the replaced-content clip and the
 *  overflow clip. */
const insetRadii = (rad: Radius4, t: number, r: number, b: number, l: number): Radius4 => [
  Math.max(0, rad[0] - Math.max(t, l)), Math.max(0, rad[1] - Math.max(t, r)),
  Math.max(0, rad[2] - Math.max(b, r)), Math.max(0, rad[3] - Math.max(b, l)),
];

/** Border-box → padding-box: inset a device rect by the four border widths (floored at 0). */
const insetBySides = (rect: CaptureRect, sides: Borders4): CaptureRect => ({
  x: rect.x + sides[3].w, y: rect.y + sides[0].w,
  w: Math.max(0, rect.w - sides[3].w - sides[1].w),
  h: Math.max(0, rect.h - sides[0].w - sides[2].w),
});

/** Canvas font string in CSS px — NEVER device px: optically-sized system fonts (macOS
 *  SF Pro via system-ui) select a DIFFERENT instance per size, so a css×dpr font string
 *  renders every glyph ~2-3% wider than the DOM (B2, measured +0.365px/glyph at 13px→26px);
 *  the painter instead applies ctx.scale(dpr) around text ops — identical geometry through
 *  the transform, EXACT glyph instances. (line-height is layout-side; canvas ignores it.)
 *  Returns [font, fontSizeCss]. */
const composeFont = (st: StyleLike): readonly [string, number] => {
  const parsed = Number.parseFloat(st.getPropertyValue('font-size'));
  const sizeCss = Number.isFinite(parsed) && parsed > 0 ? parsed : 16;
  const styleV = st.getPropertyValue('font-style');
  const weight = st.getPropertyValue('font-weight');
  const family = st.getPropertyValue('font-family') || 'sans-serif';
  const parts: string[] = [];
  if (styleV !== '' && styleV !== 'normal') parts.push(styleV);
  if (weight !== '' && weight !== 'normal' && weight !== '400') parts.push(weight);
  parts.push(`${sizeCss}px`, family);
  return [parts.join(' '), sizeCss];
};

/** INTERIOR whitespace collapse per css-text 'normal'/'nowrap' (runs → one space). NBSP
 *  (U+00A0/U+202F) is a real glyph and survives — hence the explicit ASCII class. EDGES are
 *  NOT trimmed here: css-text only drops spaces at LINE boundaries, not at text-NODE
 *  boundaries (a trailing space before an inline sibling renders — trimming it shifted the
 *  sibling left, B2 finding). Leading spaces resolve against MEASURED evidence in
 *  measureTextRuns; trailing spaces paint as blank glyphs (zero ink, exact advance).
 *  (String.trim() would ALSO eat Zs such as NBSP — never reintroduce it.) */
const collapseWs = (s: string): string => s.replace(/[\t\n\r ]+/g, ' ');

/** Does the string contain anything css-text 'normal' would INK (non-ASCII-ws, incl. NBSP)? */
const hasInk = (s: string): boolean => /[^\t\n\r ]/.test(s);

const ASCENT_RATIO = 0.8;   // alphabetic ascent ≈ 0.77–0.82 em across common UI faces

/** Split a Text node into per-line runs via the injected Range: greedy offset walk detecting
 *  when the non-degenerate client-rect count grows (char i-1 opened a new line). O(chars)
 *  range re-measures — LM chrome text is short; the bound is documented in the header. */
function measureTextRuns(node: TextLike, st: StyleLike, acc: MeasureAcc, alpha: number): void {
  const data = node.data;
  if (data.length === 0 || !hasInk(data)) return;
  const range = acc.env.createRange();
  const nonDegenerate = (rects: ArrayLike<RectLike>): RectLike[] => {
    const out: RectLike[] = [];
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      if (r.width > 0 && r.height > 0) out.push(r);
    }
    return out;
  };
  const rectsUpTo = (end: number): RectLike[] => {
    range.setStart(node, 0);
    range.setEnd(node, end);
    return nonDegenerate(range.getClientRects());
  };
  // Line-break offsets: count increments at i ⇒ a new line began at char i-1.
  const breaks: number[] = [];
  let prev = rectsUpTo(1).length;
  for (let i = 2; i <= data.length; i++) {
    const c = rectsUpTo(i).length;
    if (c > prev) { breaks.push(i - 1); prev = c; }
  }
  const starts = [0, ...breaks];
  const [font, sizeCss] = composeFont(st);
  // fontMetrics receives the CSS-px font and answers in CSS px (same optical instance the
  // DOM uses); the device baseline scales by dpr afterwards.
  const metrics = acc.env.fontMetrics ? acc.env.fontMetrics(font) : null;
  const ascentDev = (metrics ? metrics.ascent : sizeCss * ASCENT_RATIO) * acc.dpr;
  const runs: TextRun[] = [];
  for (let li = 0; li < starts.length; li++) {
    const a = starts[li];
    const b = li + 1 < starts.length ? starts[li + 1] : data.length;
    let text = collapseWs(data.slice(a, b));
    if (!hasInk(text)) continue;                   // pure-blank segment — nothing inked
    // A LEADING ASCII space paints only if the browser gave it WIDTH (mid-line position);
    // at a LINE start it collapses to zero width — painting it would shift every glyph
    // right by one advance (B2 finding). One extra range measure settles it exactly.
    if (text.startsWith(' ')) {
      let k = a;
      while (k < b && /[\t\n\r ]/.test(data[k])) k++;
      range.setStart(node, a);
      range.setEnd(node, k);
      if (nonDegenerate(range.getClientRects()).length === 0) text = text.slice(1);
    }
    range.setStart(node, a);
    range.setEnd(node, b);
    const lineRects = nonDegenerate(range.getClientRects());
    if (lineRects.length === 0) continue;
    const r = lineRects[0];
    runs.push({
      text,
      xDev: (r.left - acc.ox) * acc.dpr,
      yBaselineDev: (r.top - acc.oy) * acc.dpr + ascentDev,
    });
  }
  if (runs.length === 0) return;
  acc.ops.push({ kind: 'text', font, color: st.getPropertyValue('color') || '#000', alpha, runs });
}

function walkElement(el: ElementLike, acc: MeasureAcc, inh: WalkInherited): void {
  const st = acc.env.getComputedStyle(el);
  if (st.getPropertyValue('display') === 'none') return;
  if (el.getAttribute('data-capture-exempt') !== null) return;
  for (const v of lintCapturableStyles(el, acc.env)) acc.violations.push(v);

  const visV = st.getPropertyValue('visibility');
  const visible = visV === '' ? inh.visible : visV === 'visible';
  const alpha = inh.alpha * parseAlpha(st.getPropertyValue('opacity'));
  const rect = toDevRect(el.getBoundingClientRect(), acc.ox, acc.oy, acc.dpr);
  const radius = cornerRadii(st, rect, acc.dpr);

  const boxId = el.getAttribute('data-capture-box');
  if (boxId !== null) {
    acc.boxes.push({
      id: boxId, rectDev: rect,
      anchorDev: { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 },
    });
  }

  const sides: Borders4 = [
    borderSide(st, 'top', acc.dpr), borderSide(st, 'right', acc.dpr),
    borderSide(st, 'bottom', acc.dpr), borderSide(st, 'left', acc.dpr),
  ];
  const hasBorder = sides.some((s) => s.w > 0);
  const bg = st.getPropertyValue('background-color');
  const fill = isTransparent(bg) ? null : bg;
  if (visible && rect.w > 0 && rect.h > 0 && (fill !== null || hasBorder)) {
    // A ROUNDED ring is painted with ONE color (double-path evenodd) — mixed WIDTHS stay exact
    // (the inner path insets per side), but mixed COLORS among painted sides cannot be
    // reproduced: violation, and the paint falls back to the first painted side's color.
    const paintedColors = new Set(sides.filter((s) => s.w > 0).map((s) => s.color));
    if (paintedColors.size > 1 && radius.some((r) => r > 0)) {
      acc.violations.push({ tag: el.tagName, prop: 'border-color(mixed)+radius', value: [...paintedColors].join(' / ') });
    }
    acc.ops.push({ kind: 'box', rect, fill, radius, borders: hasBorder ? sides : null, alpha });
  }

  const tag = el.tagName.toUpperCase();
  if (REPLACED_TAGS.has(tag)) {
    // Replaced content: the element handle is the paint source; its content box is the
    // border-box inset by borders. Padding on replaced elements is NOT modeled — probed here
    // (quiet on normal elements, where padding is pure layout and already measured).
    for (const side of ['top', 'right', 'bottom', 'left'] as const) {
      const pad = st.getPropertyValue(`padding-${side}`);
      if (pad !== '' && Number.parseFloat(pad) > 0) {
        acc.violations.push({ tag: el.tagName, prop: `padding-${side}(replaced)`, value: pad });
      }
    }
    if (visible && rect.w > 0 && rect.h > 0) {
      const inner = insetBySides(rect, sides);
      // CSS Backgrounds §5.3: replaced content always clips to the border-radius inner curve
      // — without this a circular avatar (<img border-radius:50%>) replays SQUARE (P10).
      const roundedClip = radius.some((rr) => rr > 0);
      if (roundedClip) {
        acc.ops.push({
          kind: 'clip-push', rect: inner,
          radius: insetRadii(radius, sides[0].w, sides[1].w, sides[2].w, sides[3].w),
        });
      }
      acc.ops.push({ kind: 'image', rect: inner, source: el, alpha });
      if (roundedClip) acc.ops.push({ kind: 'clip-pop' });
    }
    return;                                        // self-contained — never walk into replaced
  }

  const clips = (v: string): boolean => v !== '' && v !== 'visible';
  const clipped = clips(st.getPropertyValue('overflow-x')) || clips(st.getPropertyValue('overflow-y'));
  // CSS overflow clips at the PADDING box (border-box inset by borders) with INNER radii —
  // clipping at the outer curve would let overflowing children paint across the border band
  // (P12; Chrome pixel-probed). Border-less elements are unaffected (inset of 0).
  if (clipped) {
    acc.ops.push({
      kind: 'clip-push', rect: insetBySides(rect, sides),
      radius: insetRadii(radius, sides[0].w, sides[1].w, sides[2].w, sides[3].w),
    });
  }
  for (let i = 0; i < el.childNodes.length; i++) {
    const child = el.childNodes[i];
    if (isTextNode(child)) {
      if (visible) measureTextRuns(child, st, acc, alpha);
    } else if (isElementNode(child)) {
      walkElement(child, acc, { alpha, visible });
    }
  }
  if (clipped) acc.ops.push({ kind: 'clip-pop' });
}

/**
 * Measure `root`'s subtree into a replayable snapshot. SYNCHRONOUS — call it at interaction
 * time, while layout is coherent (§5.4: arm on pointer-down). Throws on a zero-area root
 * (capture requires a laid-out pane) and, under lint:'throw' (default), on any non-capturable
 * style (CaptureStyleError carrying the full list).
 */
export function measure(root: ElementLike, env: CaptureEnv, opts: MeasureOptions = {}): CaptureSnapshot {
  if (!Number.isFinite(env.dpr) || env.dpr <= 0) {
    throw new Error(`capture-replay: invalid dpr ${env.dpr}`);
  }
  const rootRect = root.getBoundingClientRect();
  if (!(rootRect.width > 0) || !(rootRect.height > 0)) {
    throw new Error('capture-replay: measure() on a zero-area root (pane not laid out)');
  }
  const acc: MeasureAcc = {
    env, ox: rootRect.left, oy: rootRect.top, dpr: env.dpr,
    ops: [], boxes: [], violations: [],
  };
  walkElement(root, acc, { alpha: 1, visible: true });
  const lint: LintMode = opts.lint ?? 'throw';
  if (lint === 'throw' && acc.violations.length > 0) throw new CaptureStyleError(acc.violations);
  const size = toDevRect(rootRect, rootRect.left, rootRect.top, env.dpr);
  return {
    wDev: size.w, hDev: size.h, dpr: env.dpr,
    ops: acc.ops, boxes: acc.boxes, violations: acc.violations,
  };
}

// ── paint — snapshot → any 2D context ─────────────────────────────────────────────────────────

/** The painter's context surface — the real CanvasRenderingContext2D satisfies it (api-check
 *  pinned); node tests use a logging fake. */
export type Ctx2DLike = Pick<CanvasRenderingContext2D,
  'save' | 'restore' | 'beginPath' | 'moveTo' | 'arcTo' | 'closePath' | 'rect' | 'clip'
  | 'scale' | 'fill' | 'fillRect' | 'fillText' | 'drawImage'
  | 'fillStyle' | 'font' | 'globalAlpha' | 'textBaseline'>;

/** CSS corner-overlap rule: scale all radii so adjacent pairs never exceed the side length. */
const clampRadii = (r: Radius4, w: number, h: number): Radius4 => {
  const [tl, tr, br, bl] = r;
  const f = Math.min(1,
    w / Math.max(1e-9, tl + tr), w / Math.max(1e-9, bl + br),
    h / Math.max(1e-9, tl + bl), h / Math.max(1e-9, tr + br));
  return f >= 1 ? r : [tl * f, tr * f, br * f, bl * f];
};

const traceRoundedRect = (ctx: Ctx2DLike, rect: CaptureRect, radius: Radius4): void => {
  const { x, y, w, h } = rect;
  const [tl, tr, br, bl] = clampRadii(radius, w, h);
  ctx.moveTo(x + tl, y);
  ctx.arcTo(x + w, y, x + w, y + h, tr);
  ctx.arcTo(x + w, y + h, x, y + h, br);
  ctx.arcTo(x, y + h, x, y, bl);
  ctx.arcTo(x, y, x + w, y, tl);
  ctx.closePath();
};

const paintBox = (ctx: Ctx2DLike, op: Extract<PaintOp, { kind: 'box' }>): void => {
  const { rect, radius, borders } = op;
  const rounded = radius.some((r) => r > 0);
  ctx.globalAlpha = op.alpha;
  if (op.fill !== null) {
    ctx.fillStyle = op.fill;
    if (!rounded) {
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    } else {
      ctx.beginPath();
      traceRoundedRect(ctx, rect, radius);
      ctx.fill();
    }
  }
  if (borders !== null) {
    const [t, r, b, l] = borders;
    if (!rounded) {
      // Per-side bands, exact for square corners (top/bottom own the corner cells — the
      // mixed-color 45° miter is not modeled; uniform LM chrome never shows the difference).
      if (t.w > 0) { ctx.fillStyle = t.color; ctx.fillRect(rect.x, rect.y, rect.w, t.w); }
      if (b.w > 0) { ctx.fillStyle = b.color; ctx.fillRect(rect.x, rect.y + rect.h - b.w, rect.w, b.w); }
      const midY = rect.y + t.w;
      const midH = Math.max(0, rect.h - t.w - b.w);
      if (l.w > 0) { ctx.fillStyle = l.color; ctx.fillRect(rect.x, midY, l.w, midH); }
      if (r.w > 0) { ctx.fillStyle = r.color; ctx.fillRect(rect.x + rect.w - r.w, midY, r.w, midH); }
    } else {
      // Rounded ring: outer path + inner path, evenodd fill. Uniform borders are exact;
      // mixed ones collapsed to side[0] (measure flagged the violation).
      const inner = insetBySides(rect, borders);
      const innerRadius = insetRadii(radius, t.w, r.w, b.w, l.w);
      ctx.fillStyle = t.w > 0 ? t.color : (r.w > 0 ? r.color : (b.w > 0 ? b.color : l.color));
      ctx.beginPath();
      traceRoundedRect(ctx, rect, radius);
      if (inner.w > 0 && inner.h > 0) traceRoundedRect(ctx, inner, innerRadius);
      ctx.fill('evenodd');
    }
  }
};

/**
 * Replay a snapshot IN ORDER onto a 2D context. Zero measurement here — every op is fully
 * pre-resolved, so the paint is pure and fake-loggable. Unbalanced clip ops throw (measure
 * guarantees balance; a hand-built snapshot that lies fails loud), with the context restored.
 */
export function paint(snapshot: CaptureSnapshot, ctx: Ctx2DLike): void {
  ctx.save();
  let depth = 0;
  try {
    ctx.textBaseline = 'alphabetic';
    for (const op of snapshot.ops) {
      switch (op.kind) {
        case 'box':
          paintBox(ctx, op);
          break;
        case 'text': {
          ctx.globalAlpha = op.alpha;
          ctx.fillStyle = op.color;
          // css-px font under a dpr transform — the DOM's optical size instance, exactly
          ctx.save();
          ctx.scale(snapshot.dpr, snapshot.dpr);
          ctx.font = op.font;
          for (const run of op.runs) ctx.fillText(run.text, run.xDev / snapshot.dpr, run.yBaselineDev / snapshot.dpr);
          ctx.restore();
          break;
        }
        case 'image': {
          ctx.globalAlpha = op.alpha;
          const src = op.source as CanvasImageSource;   // opaque-handle contract (header)
          const { rect } = op;
          if (op.srcRect) {
            const s = op.srcRect;
            ctx.drawImage(src, s.x, s.y, s.w, s.h, rect.x, rect.y, rect.w, rect.h);
          } else {
            ctx.drawImage(src, rect.x, rect.y, rect.w, rect.h);
          }
          break;
        }
        case 'clip-push': {
          ctx.save();
          depth++;
          ctx.beginPath();
          if (op.radius.some((r) => r > 0)) traceRoundedRect(ctx, op.rect, op.radius);
          else ctx.rect(op.rect.x, op.rect.y, op.rect.w, op.rect.h);
          ctx.clip();
          break;
        }
        case 'clip-pop': {
          if (depth <= 0) throw new Error('capture-replay: clip-pop without matching clip-push');
          ctx.restore();
          depth--;
          break;
        }
        default: {
          const never: never = op;
          throw new Error(`capture-replay: unknown op ${String(never)}`);
        }
      }
    }
    if (depth !== 0) throw new Error('capture-replay: unbalanced clip-push at end of snapshot');
  } finally {
    for (; depth > 0; depth--) ctx.restore();
    ctx.restore();
  }
}

// ── Pool policy (§16) — EXTRACTED to capture-geometry.ts (palier-3 L2 rider: the render-worker
//    side of the pipeline needs this arithmetic without this file's DOM-typed graph; the whole
//    surface is re-exported below so every existing consumer is byte-untouched) ──────────────

// ── Premultiplied-alpha byte reference (§16 — B2 goldens judge GPU output against these) ─────

type Bytes = Uint8Array | Uint8ClampedArray;

const assertRgba = (b: Bytes, who: string): void => {
  if (b.length % 4 !== 0) throw new Error(`capture-replay: ${who} needs RGBA (length % 4 === 0)`);
};

/** In-place straight → premultiplied (integer rounding — the byte-exact reference). */
export function premultiply(rgba: Bytes): void {
  assertRgba(rgba, 'premultiply');
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3];
    if (a === 255) continue;
    rgba[i] = Math.round((rgba[i] * a) / 255);
    rgba[i + 1] = Math.round((rgba[i + 1] * a) / 255);
    rgba[i + 2] = Math.round((rgba[i + 2] * a) / 255);
  }
}

/** In-place premultiplied → straight. a = 0 zeroes the channels (no color survives void). */
export function unpremultiply(rgba: Bytes): void {
  assertRgba(rgba, 'unpremultiply');
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3];
    if (a === 255) continue;
    if (a === 0) { rgba[i] = 0; rgba[i + 1] = 0; rgba[i + 2] = 0; continue; }
    rgba[i] = Math.min(255, Math.round((rgba[i] * 255) / a));
    rgba[i + 1] = Math.min(255, Math.round((rgba[i + 1] * 255) / a));
    rgba[i + 2] = Math.min(255, Math.round((rgba[i + 2] * 255) / a));
  }
}

/** dst ← src OVER dst, both PREMULTIPLIED, in place on dst (out = src + dst·(1 − srcA/255)). */
export function compositeOver(dst: Bytes, src: Bytes): void {
  if (dst.length !== src.length) throw new Error('capture-replay: compositeOver size mismatch');
  assertRgba(dst, 'compositeOver');
  for (let i = 0; i < dst.length; i += 4) {
    const ia = 255 - src[i + 3];
    dst[i] = Math.min(255, src[i] + Math.round((dst[i] * ia) / 255));
    dst[i + 1] = Math.min(255, src[i + 1] + Math.round((dst[i + 1] * ia) / 255));
    dst[i + 2] = Math.min(255, src[i + 2] + Math.round((dst[i + 2] * ia) / 255));
    dst[i + 3] = Math.min(255, src[i + 3] + Math.round((dst[i + 3] * ia) / 255));
  }
}

// ── Pairwise translation clamp — production port of the SEALED lab reference ─────────────────
// (tests/gpu-oracle/skin-lab/rigid-metrics.mjs, H3 sealed 2-CLEAN: snap-aware uniform-λ
// bisection whose loop invariant is that lo only advances to an EVALUATED-disjoint λ, so the
// returned amplitude is always disjoint given a disjoint rest layout.)

export interface BoxDelta { readonly dx: number; readonly dy: number }

const overlap1D = (a0: number, a1: number, b0: number, b1: number): number =>
  Math.min(a1, b1) - Math.max(a0, b0);

const anyPairOverlaps = (
  rects: readonly CaptureRect[], deltas: readonly BoxDelta[], s: number,
): boolean => {
  const n = rects.length;
  for (let i = 0; i < n; i++) {
    const ri = rects[i];
    const xi = ri.x + Math.round(deltas[i].dx * s);
    const yi = ri.y + Math.round(deltas[i].dy * s);
    for (let j = i + 1; j < n; j++) {
      const rj = rects[j];
      const xj = rj.x + Math.round(deltas[j].dx * s);
      const yj = rj.y + Math.round(deltas[j].dy * s);
      if (overlap1D(xi, xi + ri.w, xj, xj + rj.w) > 0
        && overlap1D(yi, yi + ri.h, yj, yj + rj.h) > 0) return true;
    }
  }
  return false;
};

/**
 * Largest λ ∈ [0, 1] such that every box translated by the DEVICE-SNAPPED λ·δᵢ stays pairwise
 * disjoint, plus those snapped translations. Uniform scaling preserves the field's shape (no
 * per-box order dependence); judging the SNAPPED translations is what makes the result safe
 * for what is actually drawn (a continuous-only clamp green-lights up to ~1 px of overlap per
 * side — lab-proven 8.1 px²). λ = 0 always qualifies: an overlapping REST layout returns 0.
 * Non-finite deltas are a caller bug (field samples are finite by construction) — throw.
 */
export function clampBoxTranslationsPairwise(
  rects: readonly CaptureRect[],
  deltas: readonly BoxDelta[],
  opts: { readonly iterations?: number } = {},
): { readonly lambda: number; readonly snapped: readonly BoxDelta[] } {
  if (rects.length !== deltas.length) {
    throw new Error(`capture-replay: clamp arity mismatch (${rects.length} rects, ${deltas.length} deltas)`);
  }
  for (const d of deltas) {
    if (!Number.isFinite(d.dx) || !Number.isFinite(d.dy)) {
      throw new Error('capture-replay: non-finite translation delta');
    }
  }
  const iterations = opts.iterations ?? 12;
  const snappedAt = (s: number): BoxDelta[] =>
    deltas.map((d) => ({ dx: Math.round(d.dx * s), dy: Math.round(d.dy * s) }));
  if (!anyPairOverlaps(rects, deltas, 1)) return { lambda: 1, snapped: snappedAt(1) };
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < iterations; i++) {
    const mid = (lo + hi) / 2;
    if (!anyPairOverlaps(rects, deltas, mid)) lo = mid;
    else hi = mid;
  }
  return { lambda: lo, snapped: snappedAt(lo) };
}

// ── Capture controller — rasterize-on-interaction FSM per pane (§5.4) ─────────────────────────

export interface RasterRequest<H> {
  /** The pane this capture belongs to — hosts label GPU resources with it (profiler-readable
   *  `capture:pane:…` textures; owner rule: identity always rides the request). */
  readonly paneId: string;
  readonly snapshot: CaptureSnapshot;
  /** §16 long-side cap, ≤ 1 — the host paints snapshot ops under this uniform scale. */
  readonly scale: number;
  /** Payload texels (ceil(dev·scale), ≥ 1). */
  readonly texW: number;
  readonly texH: number;
  /** 64-grain alloc dims — the host's texture pool granularity (§16). */
  readonly bucketW: number;
  readonly bucketH: number;
  /** DAMAGE ADVISORY (device px, snapshot space; integer, clamped inside the snapshot), or
   *  null = full repaint. Non-null ONLY when `previous` is the pane's LIVE texture with
   *  IDENTICAL geometry: everything outside this rect is pixel-identical between `previous`
   *  and this snapshot, so the host MAY restrict its raster fill + upload to the subrect —
   *  either into a FRESH texture (copy `previous`, patch the rect, return the new handle) or
   *  IN PLACE (single queue-atomic subrect write, return `previous` itself). An in-place host
   *  MUST NOT submit its write after `signal.aborted` (a stale write could regress a newer
   *  generation). Always safe to ignore — full repaint is always correct. */
  readonly dirty: CaptureRect | null;
  /** The live handle `dirty` is relative to; null whenever `dirty` is null. */
  readonly previous: H | null;
}

export interface RasterHost<H> {
  /** Rasterize + upload; resolve with the texture handle (a fresh one, or `req.previous` for
   *  an in-place partial update). MUST reject or resolve eventually; should observe `signal`
   *  to stop early (the controller disposes late winners regardless). */
  rasterize(req: RasterRequest<H>, signal: AbortSignal): Promise<H>;
  dispose(handle: H): void;
}

export interface CaptureBudget { shouldRecapture(): boolean }

export interface CaptureView<H> {
  readonly handle: H;
  readonly wDev: number;
  readonly hDev: number;
  readonly scale: number;
  readonly texW: number;
  readonly texH: number;
  readonly bucketW: number;
  readonly bucketH: number;
  readonly uv: { readonly u0: number; readonly v0: number; readonly u1: number; readonly v1: number };
  readonly boxes: readonly MeasuredBox[];
}

export interface CaptureControllerDeps<H> {
  readonly pool: ResourcePool;
  readonly raster: RasterHost<H>;
  readonly timers: TimerHost;
  /** Injected clock (fake in tests — the module never reads wall time). */
  now(): number;
  onError(err: unknown, where: string): void;
  readonly budget?: CaptureBudget;
  readonly minRecaptureMs?: number;
  readonly maxCaptureSide?: number;
  readonly maxEntries?: number;
  readonly maxBytes?: number;
  readonly releaseAfterMs?: number;
}

export interface CaptureController<H> {
  /** Speculative grab (pointer-down): measures NOW via snapshotFn, rasterizes in background.
   *  Re-arming an active or parked pane reuses its live texture with zero re-rasterize
   *  (§2bis continuity); a stale one also re-captures behind the reuse. */
  arm(paneId: string, snapshotFn: () => CaptureSnapshot): void;
  /** Tap / slop never crossed: abort in-flight work and park (hysteresis) or drop the slot. */
  cancel(paneId: string): void;
  /** Slop crossed — the capture is load-bearing: exempt from LRU eviction. Not-ready here is
   *  NORMAL (§5.4): the consumer follows DOM until onReady fires. No-op on unknown panes. */
  confirmDrag(paneId: string): void;
  isReady(paneId: string): boolean;
  getView(paneId: string): CaptureView<H> | null;
  /** One-shot ready callback (fires immediately if already ready). Returns unregister.
   *  Callbacks of aborted arms never fire; unknown/evicted panes return an inert unregister. */
  onReady(paneId: string, cb: (view: CaptureView<H>) => void): () => void;
  /** §5.4 refresh signal (reconciler commit / notifyPaint). Coalesced ≤ 1/minRecaptureMs,
   *  budget-gated, generation-counted. Always bumps the pane's content generation — LOAD-
   *  BEARING for released/parked panes, whose later re-grab refreshes on the gen gap; no
   *  capture WORK happens for panes not currently armed. `dirtyDev` (device px, snapshot
   *  space) is a damage ADVISORY: rects union across the coalescing window and ride the
   *  RasterRequest when the live texture's geometry is unchanged; a rect-less or degenerate
   *  signal falls back to a FULL repaint — the advisory optimizes, never gates refresh. */
  notifyContentChanged(paneId: string, dirtyDev?: CaptureRect): void;
  /** End of interaction: abort in-flight, park the texture under release hysteresis. */
  release(paneId: string, afterMs?: number): void;
  /** Live capture bytes (held + parked-pending-release), by bucket arithmetic. */
  heldBytes(): number;
  dispose(): void;
}

interface Slot<H> {
  handle: H | null;
  view: CaptureView<H> | null;
  /** The pane content GENERATION this texture covers (the paneGen latched when its rasterize
   *  launched; −1 before any capture). Staleness is DERIVED — coversGen < paneGen — never a
   *  stored boolean, so it survives parking, aborts, and re-grabs by construction. */
  coversGen: number;
  /** Set by the pool's dispose callback: this slot left the pool (external flush mid-flight
   *  keeps state.slot pointing at it with NO abort and NO identity change — the resolve guard
   *  needs this to refuse attaching a handle nothing could ever reclaim). */
  dead: boolean;
}

interface PaneState<H> {
  readonly paneId: string;
  key: string;
  slot: Slot<H>;
  /** The PREVIOUS slot (+ its pool key) during a bucket migration: stays addressable
   *  (getView/isReady) AND its key stays eviction-protected until the new capture resolves —
   *  a ready pane never gapes. Already parked in the pool (it dies by its own release timer);
   *  this reference extends addressability and protection, not lifetime. */
  prevSlot: Slot<H> | null;
  prevKey: string | null;
  snapshotFn: () => CaptureSnapshot;
  abort: AbortController | null;
  readyCbs: ((view: CaptureView<H>) => void)[];
  dragConfirmed: boolean;
  lastRasterAt: number;
  notifyTimer: unknown | null;
  /** Damage accumulated since the last LAUNCH: null = none pending, a rect = the union of
   *  advisory dirty rects, 'full' = at least one rect-less/degenerate signal poisoned the
   *  window (wrong advice must never under-paint). Consumed (reset to null) at launch. */
  dirty: CaptureRect | 'full' | null;
}

/** Union of two device rects (bounding box). Exported for the S6 spatial-live accumulator
 *  (same poison-to-full discipline, multi-rect D4 flavour) — pure, zero behavior change. */
export const unionRect = (a: CaptureRect, b: CaptureRect): CaptureRect => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/** Conservative integer clamp of a damage rect into the snapshot: floors/ceils OUTWARD, then
 *  intersects [0,w]×[0,h]; null when nothing visible remains (⇒ caller falls back to full).
 *  Exported for spatial-live (S6) — pure. */
export const clampToSnapshot = (r: CaptureRect, wDev: number, hDev: number): CaptureRect | null => {
  const x0 = Math.max(0, Math.floor(r.x));
  const y0 = Math.max(0, Math.floor(r.y));
  const x1 = Math.min(wDev, Math.ceil(r.x + r.w));
  const y1 = Math.min(hDev, Math.ceil(r.y + r.h));
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
};

export function createCaptureController<H extends {}>(deps: CaptureControllerDeps<H>): CaptureController<H> {
  const { pool, raster, timers, budget, onError } = deps;
  const now = deps.now;
  const minRecaptureMs = deps.minRecaptureMs ?? DEFAULT_MIN_RECAPTURE_MS;
  const maxCaptureSide = deps.maxCaptureSide ?? DEFAULT_MAX_CAPTURE_SIDE;
  const maxEntries = deps.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const maxBytes = deps.maxBytes ?? DEFAULT_MAX_BYTES;
  const releaseAfterMs = deps.releaseAfterMs ?? DEFAULT_RELEASE_AFTER_MS;
  if (!(minRecaptureMs > 0) || !(maxCaptureSide >= POOL_GRAIN) || !(maxEntries >= 1)
    || !(maxBytes > 0) || !(releaseAfterMs >= 0)) {
    throw new Error('capture-replay: invalid controller limits');
  }

  /** Insertion-ordered = LRU-ordered (arm and re-arm both re-insert). */
  const panes = new Map<string, PaneState<H>>();
  /** Byte ledger per pool key — a row dies exactly when the pool disposes the slot. */
  const ledger = new Map<string, number>();
  /** Keys already evicted (release 0) whose pool timer has not fired yet: excluded from limit
   *  math (they are as good as gone) but still counted by heldBytes (they ARE still alive). */
  const dying = new Set<string>();
  /** Content generation per paneId — bumped by EVERY notifyContentChanged, INCLUDING while
   *  the pane is parked (released, hysteresis window): a re-grab compares slot.coversGen
   *  against it, so a mutation during the parked window still refreshes behind the reuse.
   *  Bounded by the pane universe; cleared at dispose. */
  const paneGen = new Map<string, number>();
  let disposed = false;

  const genOf = (paneId: string): number => paneGen.get(paneId) ?? 0;
  const isStale = (paneId: string, slot: Slot<H>): boolean => slot.coversGen < genOf(paneId);

  const disposeSlot = (key: string) => (slot: Slot<H>): void => {
    ledger.delete(key);
    dying.delete(key);
    slot.dead = true;                              // zombie marker for in-flight resolves (P2 HIGH)
    if (slot.handle !== null) {
      const h = slot.handle;
      slot.handle = null;
      slot.view = null;
      raster.dispose(h);
    }
  };

  const buildRequest = (snap: CaptureSnapshot): Omit<RasterRequest<H>, 'paneId' | 'dirty' | 'previous'> => {
    const scale = captureScale(snap.wDev, snap.hDev, maxCaptureSide);
    const texW = Math.max(1, Math.ceil(snap.wDev * scale));
    const texH = Math.max(1, Math.ceil(snap.hDev * scale));
    return { snapshot: snap, scale, texW, texH, bucketW: poolBucket(texW), bucketH: poolBucket(texH) };
  };

  /** The pane's currently drawable view: the live capture, or — during a bucket migration —
   *  the outgoing one (addressability without a gap). */
  const viewOf = (state: PaneState<H>): CaptureView<H> | null =>
    state.slot.view ?? (state.prevSlot ? state.prevSlot.view : null);

  const fireReady = (state: PaneState<H>, view: CaptureView<H>): void => {
    if (state.readyCbs.length === 0) return;
    const cbs = state.readyCbs;
    state.readyCbs = [];                           // one-shot; state settled before firing (re-entrancy safe)
    for (const cb of cbs) cb(view);
  };

  const startRasterize = (state: PaneState<H>, snap: CaptureSnapshot): void => {
    // A pending trailing timer was scheduled against the PREVIOUS lastRasterAt: left alive it
    // would fire inside the fresh window (early recapture — a minRecaptureMs-bound break, P5). Clearing
    // here — the one place lastRasterAt moves — loses no signal: the resolve re-derives
    // staleness from paneGen and re-schedules.
    clearNotify(state);
    state.abort?.abort();                          // ≤ 1 in-flight per pane
    const ac = new AbortController();
    state.abort = ac;
    const genAt = genOf(state.paneId);             // this capture covers every change ≤ genAt
    state.lastRasterAt = now();
    const slot = state.slot;                       // latch — the resolve guards on slot identity
    const prevAtLaunch = slot.handle;              // latch — in-place results must never be disposed
    // Damage advisory rides ONLY when the live texture has IDENTICAL geometry (a resize or
    // migration always repaints fully). CONSUMED at launch: an aborted flight redoes FULL via
    // the gen machinery — the rect is gone, correctness over thrift (documented).
    const pending = state.dirty;
    state.dirty = null;
    let dirty: CaptureRect | null = null;
    let previous: H | null = null;
    if (pending !== null && pending !== 'full' && slot.handle !== null && slot.view !== null
      && slot.view.wDev === snap.wDev && slot.view.hDev === snap.hDev) {
      dirty = clampToSnapshot(pending, snap.wDev, snap.hDev);
      previous = dirty !== null ? slot.handle : null;
    }
    const req: RasterRequest<H> = { ...buildRequest(snap), paneId: state.paneId, dirty, previous };
    raster.rasterize(req, ac.signal).then((h) => {
      // Late winners never mutate: aborted (cancel/release/superseded), the pane's slot moved
      // on (bucket change, post-flush re-hold), or the slot LEFT THE POOL under us (external
      // flush mid-flight neither aborts nor swaps identity — the dead marker is the only
      // signal; attaching would leak a handle nothing could ever reclaim). Dispose & drop.
      if (ac.signal.aborted || slot.dead || panes.get(state.paneId)?.slot !== slot) {
        // If this flight is still the pane's CURRENT one (flush-mid-flight: nothing aborted
        // it), the pane must read idle again or self-heal would see it in-flight forever. A
        // SUPERSEDED flight's abort belongs to its successor — never cleared here.
        if (state.abort === ac) state.abort = null;
        // An IN-PLACE result IS the live/parked texture (or an already-flushed one) — never
        // disposed here: the pool owns its lifetime, and a stale in-place write is content-
        // harmless (the gen machinery re-captures if a newer change exists).
        if (h !== prevAtLaunch) raster.dispose(h);
        // A signal DEFERRED to this resolve (notifyContentChanged returned early on
        // abort!==null, trusting "resolve will see the gen gap") must not die with a dead
        // slot — honor it now so the pane heals without waiting for an unrelated signal
        // (P13). Aborted flights stay silent (cancel/release intent); maybeRecapture's own
        // guards cover records replaced by a re-arm.
        if (!ac.signal.aborted && panes.get(state.paneId) === state && isStale(state.paneId, state.slot)) {
          maybeRecapture(state);
        }
        return;
      }
      state.abort = null;
      const prev = slot.handle;
      if (h === prev && prev !== null && slot.view !== null) {
        // IN-PLACE partial update: same handle, same geometry — no swap, no dispose. The
        // §5.2 boxes STILL refresh: the full re-measure may have MOVED them even when pixels
        // only changed inside the dirty rect (internal reflow — P16-R1); the rigid clamp must
        // never consume stale rest geometry. Generation coverage advances. (readyCbs are
        // provably empty here: a live view flushes onReady immediately at registration.)
        slot.view = { ...slot.view, boxes: snap.boxes };
        slot.coversGen = genAt;
      } else {
        slot.handle = h;
        slot.view = {
          handle: h,
          wDev: snap.wDev, hDev: snap.hDev, scale: req.scale,
          texW: req.texW, texH: req.texH, bucketW: req.bucketW, bucketH: req.bucketH,
          uv: uvRect(req.texW, req.texH, req.bucketW, req.bucketH),
          boxes: snap.boxes,
        };
        slot.coversGen = genAt;
        state.prevSlot = null;                     // migration over — the new texture is addressable
        if (state.prevKey !== null) {
          pool.release(state.prevKey, releaseAfterMs);   // the outgoing key parks only NOW (P3 HIGH)
          state.prevKey = null;
        }
        if (prev !== null) raster.dispose(prev);   // atomic swap — the old handle dies only now
        fireReady(state, slot.view);
      }
      if (isStale(state.paneId, slot)) maybeRecapture(state);   // raced by a newer change → once more
    }, (err) => {
      if (ac.signal.aborted) return;               // aborted rejection — expected silence
      state.abort = null;
      onError(err, `capture:${state.paneId}`);     // pane stays not-ready; consumer follows DOM
    });
  };

  /** Fresh-snapshot capture for an ACTIVE pane: migrate the pool key across a bucket change
   *  (the old slot parks under its own timer), re-hold — even same-key: it self-heals after an
   *  external pool.flush() and is a pure no-op on a live slot — then rasterize. */
  const startCapture = (state: PaneState<H>, snap: CaptureSnapshot): void => {
    const req = buildRequest(snap);
    const newKey = poolKey(state.paneId, req.bucketW, req.bucketH);
    if (newKey !== state.key) {
      if (state.slot.view !== null) {
        // The outgoing texture stays HELD — not parked — until the incoming capture resolves:
        // a release timer armed at migration START would race a slow rasterize and dispose a
        // texture the consumer still samples (P3 HIGH). It parks at SWAP time (resolve), or
        // when the pane itself cancels/releases. A second migration mid-flight keeps the
        // OLDER viewable slot; the middle one never resolved — nothing addressable to lose.
        state.prevSlot = state.slot;
        state.prevKey = state.key;
      } else {
        pool.release(state.key, releaseAfterMs);
      }
      state.key = newKey;
    }
    // Staleness is derived (coversGen < paneGen), so an ABORTED recapture leaves the slot
    // stale by construction — a re-grab can never trust outdated pixels.
    state.slot = holdSlot(state.key, req);
    if (state.prevKey === state.key) {
      // Content returned to its ORIGINAL bucket mid-migration: the held outgoing slot IS the
      // incoming one again — releasing "prevKey" would start a timer on the CURRENT key.
      state.prevSlot = null;
      state.prevKey = null;
    }
    startRasterize(state, snap);
  };

  const recaptureNow = (state: PaneState<H>): void => {
    if (budget && !budget.shouldRecapture()) return;   // dropped — slot stays stale, next signal retries
    let snap: CaptureSnapshot;
    try {
      snap = state.snapshotFn();
    } catch (err) {
      onError(err, `capture:${state.paneId}:measure`);  // keep the old texture (stale but whole)
      return;
    }
    startCapture(state, snap);
  };

  /** Recapture under the coalescing window: immediately while the window is open, else one
   *  trailing timer at the window's close. Budget-gated at FIRE time. */
  const maybeRecapture = (state: PaneState<H>): void => {
    // Record-identity guard: a ready callback may release/cancel re-entrantly (the record is
    // gone, or replaced by a re-arm) — recapturing a dead record would re-hold its freshly
    // released key and leak an orphan capture.
    if (disposed || panes.get(state.paneId) !== state || state.abort !== null) return;
    const elapsed = now() - state.lastRasterAt;
    if (elapsed >= minRecaptureMs) { recaptureNow(state); return; }
    if (state.notifyTimer !== null) return;        // trailing edge already scheduled
    state.notifyTimer = timers.setTimeout(() => {
      state.notifyTimer = null;
      // Same identity guard at FIRE time (release/re-arm may have happened since scheduling).
      if (disposed || panes.get(state.paneId) !== state || state.abort !== null) return;
      if (isStale(state.paneId, state.slot)) recaptureNow(state);
    }, minRecaptureMs - elapsed);
  };

  const clearNotify = (state: PaneState<H>): void => {
    if (state.notifyTimer !== null) {
      timers.clearTimeout(state.notifyTimer);
      state.notifyTimer = null;
    }
  };

  const holdSlot = (key: string, req: Pick<RasterRequest<H>, 'bucketW' | 'bucketH'>): Slot<H> => {
    const slot = pool.hold<Slot<H>>(key, () => {
      ledger.set(key, bucketBytes(req.bucketW, req.bucketH));
      return { handle: null, view: null, coversGen: -1, dead: false };
    }, disposeSlot(key));
    dying.delete(key);                             // a re-held key is live again (hold cancelled its timer)
    enforceLimits(key);
    return slot;
  };

  /** §16 LRU enforcement: never the key just held, never a confirmed drag. Parked or dying
   *  keys leave first; then least-recently-armed panes. Local accounting (not `ledger` re-reads)
   *  because release(key, 0) frees only when its 0-ms timer fires. */
  const enforceLimits = (protectedKey: string): void => {
    let bytes = 0;
    let entries = 0;
    for (const [key, b] of ledger) {
      if (dying.has(key)) continue;                // already condemned — not part of the live set
      bytes += b;
      entries += 1;
    }
    const over = (): boolean => entries > maxEntries || bytes > maxBytes;
    if (!over()) return;
    // Every call site guarantees a LIVE ledger row (the parked loop iterates ledger keys and
    // filters dying; the active loop skips zombie records before evicting key + prevKey).
    const evict = (key: string): void => {
      bytes -= ledger.get(key) ?? 0;
      entries -= 1;
      dying.add(key);
      pool.release(key, 0);
    };
    // Protected: every pane's CURRENT key and, during a migration, its outgoing prevKey —
    // evicting the outgoing texture before the incoming one lands would gape the pane and
    // dispose a handle the consumer is still sampling (P1 HIGH).
    const activeKeys = new Set<string>();
    for (const st of panes.values()) {
      activeKeys.add(st.key);
      if (st.prevKey !== null) activeKeys.add(st.prevKey);
    }
    for (const key of ledger.keys()) {             // parked keys first (insertion = oldest)
      if (!over()) return;
      if (key === protectedKey || activeKeys.has(key) || dying.has(key)) continue;
      evict(key);
    }
    for (const [paneId, st] of panes) {            // then LRU active panes
      if (!over()) return;
      if (st.key === protectedKey || st.dragConfirmed) continue;
      // A zombie record (externally flushed — dead slot, no ledger row) frees nothing:
      // skipping it keeps it healable AND stops it absorbing a real eviction (P3 MED).
      if (!ledger.has(st.key) || dying.has(st.key)) continue;
      st.abort?.abort();
      st.abort = null;
      clearNotify(st);
      evict(st.key);
      if (st.prevKey !== null) evict(st.prevKey);  // its held migration remnant dies too
      panes.delete(paneId);
    }
  };

  return {
    arm(paneId, snapshotFn) {
      if (disposed) return;
      const existing = panes.get(paneId);
      if (existing) {                              // double-arm / re-grab of an ACTIVE pane
        existing.snapshotFn = snapshotFn;
        panes.delete(paneId);                      // refresh LRU recency
        panes.set(paneId, existing);
        if (existing.slot.handle !== null) {
          if (isStale(paneId, existing.slot)) maybeRecapture(existing);
        } else if (existing.abort === null) {
          startCapture(existing, snapshotFn());    // earlier rasterize FAILED — the re-grab retries
        }
        return;
      }
      const snap = snapshotFn();                   // sync measure at event time (§5.4)
      const req = buildRequest(snap);
      const key = poolKey(paneId, req.bucketW, req.bucketH);
      const slot = holdSlot(key, req);             // re-hold cancels a pending release (§2bis)
      const state: PaneState<H> = {
        paneId, key, slot, snapshotFn, prevSlot: null, prevKey: null,
        abort: null, readyCbs: [], dragConfirmed: false,
        lastRasterAt: Number.NEGATIVE_INFINITY, notifyTimer: null, dirty: null,
      };
      panes.set(paneId, state);
      if (slot.handle !== null) {                  // §2bis continuity: parked texture, zero re-raster
        // …unless content changed while parked (paneGen moved past coversGen — the derived
        // staleness survives the release window): show the old texture instantly AND refresh.
        if (isStale(paneId, slot)) startRasterize(state, snap);
        return;
      }
      startRasterize(state, snap);
    },

    cancel(paneId) {
      if (disposed) return;
      const state = panes.get(paneId);
      if (!state) return;
      state.abort?.abort();
      state.abort = null;
      clearNotify(state);
      // A finished texture parks under hysteresis (a real drag may follow the tap); a
      // never-finished slot holds nothing worth keeping. A held migration remnant parks too.
      pool.release(state.key, state.slot.handle !== null ? releaseAfterMs : 0);
      if (state.prevKey !== null) pool.release(state.prevKey, releaseAfterMs);
      panes.delete(paneId);
    },

    // Controller methods are TOTAL over paneId: an unknown pane (never armed, or evicted by
    // the §16 LRU behind the gesture layer's back — a legitimate race) no-ops. §5.4 makes
    // that safe by construction: not-ready is normal, the consumer follows DOM.
    confirmDrag(paneId) {
      if (disposed) return;
      const state = panes.get(paneId);
      if (state) state.dragConfirmed = true;
    },

    isReady(paneId) {
      const state = panes.get(paneId);
      return state !== undefined && viewOf(state) !== null;
    },

    getView(paneId) {
      const state = panes.get(paneId);
      return state ? viewOf(state) : null;
    },

    onReady(paneId, cb) {
      if (disposed) return () => {};
      const state = panes.get(paneId);
      if (!state) return () => {};                 // evicted/unknown: the cb never fires (§5.4)
      const view = viewOf(state);
      if (view !== null) { cb(view); return () => {}; }
      state.readyCbs.push(cb);
      return () => {
        const i = state.readyCbs.indexOf(cb);
        if (i >= 0) state.readyCbs.splice(i, 1);
      };
    },

    notifyContentChanged(paneId, dirtyDev) {
      if (disposed) return;
      // The generation bumps even for panes NOT in interaction: a parked slot re-grabbed
      // later compares its coversGen against this — a mutation during the release-hysteresis
      // window still refreshes behind the reuse (P1 finding).
      paneGen.set(paneId, genOf(paneId) + 1);
      const state = panes.get(paneId);
      if (!state) return;                          // not in interaction — DOM is live
      // Damage accumulation (ADVISORY): union the window's rects; a rect-less signal, a
      // degenerate rect, or any earlier full-signal poisons the window to FULL — wrong or
      // missing advice must never under-paint (the advisory optimizes, never gates refresh).
      if (dirtyDev !== undefined
        && Number.isFinite(dirtyDev.x) && Number.isFinite(dirtyDev.y)
        && Number.isFinite(dirtyDev.w) && Number.isFinite(dirtyDev.h)
        && dirtyDev.w > 0 && dirtyDev.h > 0) {
        state.dirty = state.dirty === 'full' ? 'full'
          : state.dirty === null ? { x: dirtyDev.x, y: dirtyDev.y, w: dirtyDev.w, h: dirtyDev.h }
            : unionRect(state.dirty, dirtyDev);
      } else {
        state.dirty = 'full';
      }
      if (state.abort !== null) return;            // resolve will see the gen gap → once more
      // Idle without a texture (earlier rasterize failed, or an external pool flush killed the
      // slot): the signal RETRIES under the same window/budget discipline — self-heal.
      maybeRecapture(state);
    },

    release(paneId, afterMs) {
      if (disposed) return;
      const state = panes.get(paneId);
      if (!state) return;
      state.abort?.abort();
      state.abort = null;
      clearNotify(state);
      pool.release(state.key, afterMs ?? releaseAfterMs);
      if (state.prevKey !== null) pool.release(state.prevKey, afterMs ?? releaseAfterMs);
      panes.delete(paneId);
    },

    heldBytes() {
      let bytes = 0;
      for (const b of ledger.values()) bytes += b;
      return bytes;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      for (const state of panes.values()) {
        state.abort?.abort();
        state.abort = null;
        clearNotify(state);
      }
      panes.clear();
      paneGen.clear();
      pool.flush();                                // synchronous slot disposal → ledger empties
    },
  };
}
