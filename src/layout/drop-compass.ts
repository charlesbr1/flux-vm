// src/layout/drop-compass.ts — the 5-zone drop compass (P-LM wave 2 · W2, spec §12 + §10.1).
//
// DETERMINISTIC drop geometry: every pixel of the container resolves to EXACTLY one zone, on
// the SETTLED geometry only (§12 anti-feedback rule — never the animated preview rects).
//
// Contract decisions this module pins:
//  · RESOLUTION ORDER (the semantics): container-edge band → gutter band → cell (5-zone or
//    3-zone degraded) → none. A border cell's split zone loses to the container band on
//    purpose — « sans elle, une watchlist pleine-hauteur ne se crée pas au drag » (§12).
//  · 5-ZONE PARTITION (§12): normalized u,v on the hovered cell; CENTER (tab) iff
//    min(u,1−u,v,1−v) ≥ 0.25; otherwise the DIAGONAL partition — the edge whose normalized
//    distance is smallest (corners resolved by construction); EXACT ties (measure-zero) break
//    by the fixed order w,e,n,s (§22 determinism).
//  · 3-ZONE DEGRADATION (§12): iff min(w,h) < 4 × hit target (STRICT; 96 mouse/pen, 176 touch
//    — px per pointerType, never a fraction): along the DOMINANT axis, outer quarters = split
//    (same 25 % band as the 5-zone), middle half = tab.
//  · SCHMITT HYSTERESIS (§12): every zone is an intersection of LINEAR half-planes in CSS px
//    (diagonals h·x ± w·y ≤ c are linear too). The active zone flips only once the pointer's
//    max signed distance to the CURRENT zone's planes exceeds 2 × DRAG_SLOP[pointerType] — a
//    lower bound of the true exit distance (under-estimates only at corners ⇒ hysteresis
//    slightly LARGER there ⇒ conservative, zero flicker). 'none' has no planes: entering a
//    zone from none adopts immediately; leaving toward none obeys the current zone's planes.
//    A current zone that no longer resolves in the new layout resets the latch (structural
//    change = no hysteresis across it).
//  · GHOST MIN-GATING (§10.1): wouldFit() builds the hypothetical tree through the sealed T5
//    ops (splitLeaf / insertAtGutter / wrapRootWithLeaf rider) and compares the T6 rider
//    treeMinSize against the container — the compass GREYS the zone, it never mutates.
//  · COMMAND MINTING (policy-at-dispatch, §12bis): commandForDrop maps zones onto EXISTING T9
//    self-contained commands — dock-as-tab, split-with-pane, gutter-with-pane (root-parallel
//    container edges included), wrap-root-with-pane (root-perpendicular edges). newCellId is
//    minted BY THE CALLER (opts.newCellId) — the compass is pure and mints nothing.
//  · Zero state beyond the hysteresis latch; resolveDropZone itself is a pure function.

import type { BranchPath, Orientation, SplitDirection, SplitTree } from './split-tree.ts';
import { closeLeaf, findLeaf, insertAtGutter, splitLeaf, wrapRootWithLeaf } from './split-tree.ts';
import type { CellMins, SolveInput, SolvedLayout } from './layout-solver.ts';
import { treeMinSize } from './layout-solver.ts';
import type { LayoutCommand, PaneRecord } from './layout-store.ts';
import type { GesturePointerType } from './gesture.ts';
import { GESTURE_SLOP_PX } from './gesture.ts';

// ── Constants (§12) ───────────────────────────────────────────────────────────────────────────

/** Interactive hit target per pointerType (44 px touch = platform standard, 24 px pointer). */
export const HIT_TARGET_PX: Readonly<Record<GesturePointerType, number>> =
  Object.freeze({ mouse: 24, touch: 44, pen: 24 });

/** Outer band fraction of the 5-zone partition (center iff every edge distance ≥ this). */
export const CENTER_BAND = 0.25;

/** 3-zone degradation threshold factor: min(w,h) < factor × hit target (STRICT). */
export const DEGRADE_FACTOR = 4;

/** Schmitt band = factor × DRAG_SLOP[pointerType] (§12 « bande gonflée de 2× le slop »). */
export const HYSTERESIS_SLOP_FACTOR = 2;

// ── Vocabulary ────────────────────────────────────────────────────────────────────────────────

export interface Point { readonly x: number; readonly y: number }
export interface RectCss { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

export type CompassEdge = 'n' | 's' | 'e' | 'w';

export type DropZone =
  | { readonly kind: 'tab'; readonly cellId: string }
  | { readonly kind: 'split'; readonly cellId: string; readonly edge: CompassEdge }
  | { readonly kind: 'gutter'; readonly branchPath: BranchPath; readonly seam: number }
  | { readonly kind: 'container-edge'; readonly edge: CompassEdge }
  | { readonly kind: 'none' };

/** The settled geometry the compass reads — derive it from a T6 solve via compassLayoutOf. */
export interface CompassLayout {
  readonly containerCss: { readonly w: number; readonly h: number };
  readonly cells: readonly { readonly id: string; readonly rect: RectCss }[];
  readonly gutters: readonly {
    readonly branchPath: BranchPath; readonly seam: number;
    readonly axis: Orientation; readonly rect: RectCss;
  }[];
}

export function compassLayoutOf(solved: SolvedLayout, dpr: number): CompassLayout {
  return {
    containerCss: { w: solved.canvasDev.w / dpr, h: solved.canvasDev.h / dpr },
    cells: solved.cells.map((c) => ({ id: c.id, rect: c.rectCss })),
    gutters: solved.gutters.map((g) => ({ branchPath: g.branchPath, seam: g.seam, axis: g.axis, rect: g.rectCss })),
  };
}

export interface ResolveOptions {
  readonly pointerType: GesturePointerType;
  /** container-edge band thickness override (default hitTarget/2: 12 mouse, 22 touch). */
  readonly edgeBandPx?: number;
  /** gutter grab band override (default max(gutter thickness, hitTarget/2)). */
  readonly gutterBandPx?: number;
}

// ── Half-planes (a·x + b·y ≤ c, CSS px) — the Schmitt substrate ───────────────────────────────

interface HalfPlane { readonly a: number; readonly b: number; readonly c: number }

const hp = (a: number, b: number, c: number): HalfPlane => ({ a, b, c });
const inside = (p: Point, planes: readonly HalfPlane[]): boolean =>
  planes.every((h) => h.a * p.x + h.b * p.y <= h.c + 1e-9);
const exitDistance = (p: Point, planes: readonly HalfPlane[]): number => {
  let worst = -Infinity;
  for (const h of planes) {
    const d = (h.a * p.x + h.b * p.y - h.c) / Math.hypot(h.a, h.b);
    if (d > worst) worst = d;
  }
  return worst;                                    // ≤ 0 inside; > 0 = at least this far out
};

const rectPlanes = (r: RectCss): HalfPlane[] => [
  hp(-1, 0, -r.x), hp(1, 0, r.x + r.w), hp(0, -1, -r.y), hp(0, 1, r.y + r.h),
];

/** The four §12 zones of a cell as half-plane sets. Diagonals: u ≤ v ⟺ h·x − w·y ≤ h·rx − w·ry. */
function cellZonePlanes(rect: RectCss, zone: 'tab' | CompassEdge, degradedAxis: 'x' | 'y' | null): HalfPlane[] {
  const { x, y, w, h } = rect;
  const bounds = rectPlanes(rect);
  if (degradedAxis !== null) {
    if (zone === 'tab') {
      return degradedAxis === 'x'
        ? [...bounds, hp(-1, 0, -(x + CENTER_BAND * w)), hp(1, 0, x + (1 - CENTER_BAND) * w)]
        : [...bounds, hp(0, -1, -(y + CENTER_BAND * h)), hp(0, 1, y + (1 - CENTER_BAND) * h)];
    }
    if (zone === 'w') return [...bounds, hp(1, 0, x + CENTER_BAND * w)];
    if (zone === 'e') return [...bounds, hp(-1, 0, -(x + (1 - CENTER_BAND) * w))];
    if (zone === 'n') return [...bounds, hp(0, 1, y + CENTER_BAND * h)];
    return [...bounds, hp(0, -1, -(y + (1 - CENTER_BAND) * h))];
  }
  if (zone === 'tab') {
    return [...bounds,
      hp(-1, 0, -(x + CENTER_BAND * w)), hp(1, 0, x + (1 - CENTER_BAND) * w),
      hp(0, -1, -(y + CENTER_BAND * h)), hp(0, 1, y + (1 - CENTER_BAND) * h)];
  }
  // Edge zones: outside the center band on THEIR side + the two diagonals of the partition.
  // u = (px−x)/w, v = (py−y)/h; u ≤ v ⟺ h·px − w·py ≤ h·x − w·y, etc. (all linear in px).
  const uLEv = hp(h, -w, h * x - w * y);           // u ≤ v      (west/… vs north)
  const vLEu = hp(-h, w, -(h * x - w * y));        // v ≤ u
  const uLE1v = hp(h, w, h * x + w * y + w * h);   // u ≤ 1−v    (west vs south)
  const oneVLEu = hp(-h, -w, -(h * x + w * y + w * h));
  switch (zone) {
    case 'w': return [...bounds, hp(1, 0, x + CENTER_BAND * w), uLEv, uLE1v];
    case 'e': return [...bounds, hp(-1, 0, -(x + (1 - CENTER_BAND) * w)), vLEu, oneVLEu];
    case 'n': return [...bounds, hp(0, 1, y + CENTER_BAND * h), vLEu, uLE1v];
    case 's': return [...bounds, hp(0, -1, -(y + (1 - CENTER_BAND) * h)), uLEv, oneVLEu];
  }
}

// ── Pure resolution ───────────────────────────────────────────────────────────────────────────

const EDGE_ORDER: readonly CompassEdge[] = Object.freeze(['w', 'e', 'n', 's']);

function edgeBandOf(opts: ResolveOptions): number {
  return opts.edgeBandPx ?? HIT_TARGET_PX[opts.pointerType] / 2;
}

function containerEdgeAt(p: Point, layout: CompassLayout, band: number): CompassEdge | null {
  const { w, h } = layout.containerCss;
  if (p.x < 0 || p.y < 0 || p.x > w || p.y > h) return null;
  const dist: Record<CompassEdge, number> = { w: p.x, e: w - p.x, n: p.y, s: h - p.y };
  let best: CompassEdge | null = null;
  for (const edge of EDGE_ORDER) {
    if (dist[edge] <= band && (best === null || dist[edge] < dist[best])) best = edge;
  }
  return best;
}

function containerEdgePlanes(layout: CompassLayout, edge: CompassEdge, band: number): HalfPlane[] {
  const { w, h } = layout.containerCss;
  const outer = rectPlanes({ x: 0, y: 0, w, h });
  switch (edge) {
    case 'w': return [...outer, hp(1, 0, band)];
    case 'e': return [...outer, hp(-1, 0, -(w - band))];
    case 'n': return [...outer, hp(0, 1, band)];
    case 's': return [...outer, hp(0, -1, -(h - band))];
  }
}

/** The gutter's grab band grown to max(thickness, hitTarget/2), centered on the seam. */
function grownGutterRect(g: CompassLayout['gutters'][number], opts: ResolveOptions): RectCss {
  const thickness = g.axis === 'row' ? g.rect.w : g.rect.h;
  const band = Math.max(opts.gutterBandPx ?? Math.max(thickness, HIT_TARGET_PX[opts.pointerType] / 2), thickness);
  const grow = Math.max(0, (band - thickness) / 2);
  return g.axis === 'row'
    ? { x: g.rect.x - grow, y: g.rect.y, w: g.rect.w + 2 * grow, h: g.rect.h }
    : { x: g.rect.x, y: g.rect.y - grow, w: g.rect.w, h: g.rect.h + 2 * grow };
}

/** Nearest gutter whose grab band contains p — T-junction tie-break: smallest perpendicular
 *  distance → deepest branch → 'row' before 'column' → (path, seam) lexicographic. Exported
 *  for W3 (sash grab reuses the SAME tiers — one implementation). */
export function nearestGutter(
  p: Point, layout: CompassLayout, opts: ResolveOptions,
): CompassLayout['gutters'][number] | null {
  let best: CompassLayout['gutters'][number] | null = null;
  let bestPerp = Infinity;
  for (const g of layout.gutters) {
    const grown = grownGutterRect(g, opts);
    if (!inside(p, rectPlanes(grown))) continue;
    const center = g.axis === 'row' ? g.rect.x + g.rect.w / 2 : g.rect.y + g.rect.h / 2;
    const perp = Math.abs((g.axis === 'row' ? p.x : p.y) - center);
    if (best === null || perp < bestPerp - 1e-9) { best = g; bestPerp = perp; continue; }
    if (Math.abs(perp - bestPerp) <= 1e-9) {
      const depth = g.branchPath.length - best.branchPath.length;
      const axis = g.axis === best.axis ? 0 : (g.axis === 'row' ? -1 : 1);
      const lex = g.branchPath.join(',') < best.branchPath.join(',') ? -1
        : g.branchPath.join(',') > best.branchPath.join(',') ? 1 : g.seam - best.seam;
      if (depth > 0 || (depth === 0 && (axis < 0 || (axis === 0 && lex < 0)))) { best = g; bestPerp = perp; }
    }
  }
  return best;
}

function cellAt(p: Point, layout: CompassLayout): CompassLayout['cells'][number] | null {
  for (const c of layout.cells) if (inside(p, rectPlanes(c.rect))) return c;
  return null;
}

function degradedAxisOf(rect: RectCss, opts: ResolveOptions): 'x' | 'y' | null {
  if (Math.min(rect.w, rect.h) < DEGRADE_FACTOR * HIT_TARGET_PX[opts.pointerType]) {
    return rect.w >= rect.h ? 'x' : 'y';
  }
  return null;
}

function cellZoneAt(p: Point, cell: { id: string; rect: RectCss }, opts: ResolveOptions): DropZone {
  const { x, y, w, h } = cell.rect;
  const u = w > 0 ? (p.x - x) / w : 0.5;
  const v = h > 0 ? (p.y - y) / h : 0.5;
  const axis = degradedAxisOf(cell.rect, opts);
  if (axis !== null) {
    const t = axis === 'x' ? u : v;
    if (t < CENTER_BAND) return { kind: 'split', cellId: cell.id, edge: axis === 'x' ? 'w' : 'n' };
    if (t > 1 - CENTER_BAND) return { kind: 'split', cellId: cell.id, edge: axis === 'x' ? 'e' : 's' };
    return { kind: 'tab', cellId: cell.id };
  }
  const d: Record<CompassEdge, number> = { w: u, e: 1 - u, n: v, s: 1 - v };
  let min = Infinity;
  for (const e of EDGE_ORDER) if (d[e] < min) min = d[e];
  if (min >= CENTER_BAND) return { kind: 'tab', cellId: cell.id };
  for (const e of EDGE_ORDER) if (d[e] === min) return { kind: 'split', cellId: cell.id, edge: e };
  return { kind: 'tab', cellId: cell.id };         // unreachable (min came from d)
}

/** TOTAL resolution: every point maps to exactly one zone ('none' outside the container). */
export function resolveDropZone(p: Point, layout: CompassLayout, opts: ResolveOptions): DropZone {
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return { kind: 'none' };
  const edge = containerEdgeAt(p, layout, edgeBandOf(opts));
  if (edge !== null) return { kind: 'container-edge', edge };
  const g = nearestGutter(p, layout, opts);
  if (g !== null) return { kind: 'gutter', branchPath: g.branchPath, seam: g.seam };
  const cell = cellAt(p, layout);
  if (cell !== null) return cellZoneAt(p, cell, opts);
  return { kind: 'none' };
}

// ── Schmitt latch (stateful wrapper) ──────────────────────────────────────────────────────────

function sameZone(a: DropZone, b: DropZone): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'tab': return a.cellId === (b as Extract<DropZone, { kind: 'tab' }>).cellId;
    case 'split': { const bb = b as Extract<DropZone, { kind: 'split' }>; return a.cellId === bb.cellId && a.edge === bb.edge; }
    case 'gutter': { const bb = b as Extract<DropZone, { kind: 'gutter' }>; return a.seam === bb.seam && a.branchPath.join(',') === bb.branchPath.join(','); }
    case 'container-edge': return a.edge === (b as Extract<DropZone, { kind: 'container-edge' }>).edge;
    case 'none': return true;
  }
}

/**
 * HIGHER-PRIORITY BAND EXCLUSIONS for a cell zone's latch planes (review-caught): the
 * resolver carves container-edge and gutter bands out FIRST, so a latched cell zone must not
 * claim them — otherwise a drag toward the wall stays glued to the border cell's split
 * forever and the §12 full-height dock is unreachable. Each overlapping band contributes ONE
 * half-plane (its cell-side face), so the region stays CONVEX and the P1 self-consistency
 * theorem holds (the adoption point always satisfies the exclusions — the resolver would
 * have returned the band zone otherwise). Non-overlapping bands MUST be skipped — their
 * cell-side face is NOT slack for this cell (a lower-branch gutter's face would cut a
 * full-width top cell it never touches) — the overlap guard is load-bearing.
 */
/** The four container-band faces — shared by cell AND gutter latches (both lose to the
 *  container edge, §12 resolution order). */
function containerBandExclusions(layout: CompassLayout, opts: ResolveOptions): HalfPlane[] {
  const band = edgeBandOf(opts);
  const { w: W, h: H } = layout.containerCss;
  return [hp(-1, 0, -band), hp(1, 0, W - band), hp(0, -1, -band), hp(0, 1, H - band)];
}

function priorityExclusions(cellRect: RectCss, layout: CompassLayout, opts: ResolveOptions): HalfPlane[] {
  const out: HalfPlane[] = [...containerBandExclusions(layout, opts)];
  for (const g of layout.gutters) {
    const grown = grownGutterRect(g, opts);
    const overlaps = grown.x < cellRect.x + cellRect.w && grown.x + grown.w > cellRect.x
      && grown.y < cellRect.y + cellRect.h && grown.y + grown.h > cellRect.y;
    if (!overlaps) continue;                       // a far band's face could WRONGLY cut the cell
    if (g.axis === 'row') {
      if (cellRect.x + cellRect.w / 2 <= grown.x + grown.w / 2) out.push(hp(1, 0, grown.x));
      else out.push(hp(-1, 0, -(grown.x + grown.w)));
    } else if (cellRect.y + cellRect.h / 2 <= grown.y + grown.h / 2) out.push(hp(0, 1, grown.y));
    else out.push(hp(0, -1, -(grown.y + grown.h)));
  }
  return out;
}

/** Planes of a RESOLVED zone against the CURRENT layout — null when it no longer exists. */
function planesFor(zone: DropZone, layout: CompassLayout, opts: ResolveOptions): HalfPlane[] | null {
  switch (zone.kind) {
    case 'none': return null;
    case 'container-edge': return containerEdgePlanes(layout, zone.edge, edgeBandOf(opts));
    case 'gutter': {
      const g = layout.gutters.find((x) => x.seam === zone.seam && x.branchPath.join(',') === zone.branchPath.join(','));
      if (!g) return null;
      // A full-span gutter's band overlaps the container bands at both ends — without the
      // shared container exclusions the latch never releases toward the wall and the §12
      // full-width dock is unreachable in that corridor (P8's twin, review-caught). Other
      // gutters are NOT excluded: same priority tier, the T-junction tie-break arbitrates.
      return [...rectPlanes(grownGutterRect(g, opts)), ...containerBandExclusions(layout, opts)];
    }
    case 'tab': case 'split': {
      const cell = layout.cells.find((c) => c.id === zone.cellId);
      if (!cell) return null;
      const axis = degradedAxisOf(cell.rect, opts);
      // A MINOR-AXIS split zone is no longer producible once the cell degrades (a degraded
      // x-cell only offers w/e/tab) — the latch must RESET like any vanished zone, or the
      // compass would keep advertising (and minting!) a split the fresh resolution cannot
      // emit (review-caught: container-resize-under-drag shrank the cell mid-latch).
      if (zone.kind === 'split' && axis !== null) {
        const minor = axis === 'x' ? zone.edge === 'n' || zone.edge === 's' : zone.edge === 'w' || zone.edge === 'e';
        if (minor) return null;
      }
      return [
        ...cellZonePlanes(cell.rect, zone.kind === 'tab' ? 'tab' : zone.edge, axis),
        ...priorityExclusions(cell.rect, layout, opts),
      ];
    }
  }
}

export interface DropCompass {
  /** feed the live pointer; returns the STABLE zone (Schmitt-latched). */
  update(p: Point, layout: CompassLayout): DropZone;
  current(): DropZone;
  reset(): void;
}

export function createDropCompass(opts: ResolveOptions & { readonly slopPx?: Readonly<Record<GesturePointerType, number>> }): DropCompass {
  const hyst = HYSTERESIS_SLOP_FACTOR * (opts.slopPx ?? GESTURE_SLOP_PX)[opts.pointerType];
  let current: DropZone = { kind: 'none' };
  return {
    update(p, layout) {
      const fresh = resolveDropZone(p, layout, opts);
      if (sameZone(fresh, current)) return current;
      const planes = planesFor(current, layout, opts);
      if (planes === null) { current = fresh; return current; }   // none / vanished: no latch
      if (exitDistance(p, planes) > hyst) current = fresh;
      return current;
    },
    current: () => current,
    reset() { current = { kind: 'none' }; },
  };
}

// ── Ghost min-gating (§10.1) ──────────────────────────────────────────────────────────────────

const DIR_OF: Readonly<Record<CompassEdge, SplitDirection>> =
  Object.freeze({ n: 'north', s: 'south', e: 'east', w: 'west' });

export interface FitInput {
  /** §13 S4-4b — NULLABLE: a treeless surface offers NO dock target (see `wouldFit`). */
  readonly tree: SplitTree | null;
  readonly containerCss: { readonly w: number; readonly h: number };
  readonly gutterCss: number;
  readonly minsOf: (cellId: string) => CellMins;
  /** the dragged pane's own declared mins (the ghost cell's mins). */
  readonly paneMins: CellMins;
  /** T-B EXACT-FIT rider (palier 2b): the dragged pane's SINGLE-MEMBER source cell — the
   *  commit will close it, so the fit simulation closes it too (unless the zone targets
   *  it, where the model refuses anyway §8 and conservative fit is correct). Omitted or
   *  null = the historical conservative behavior. Correctness: close-after-ghost ≡ the
   *  real take-then-insert for FIT purposes — same leaf SET, same mins, whenever the zone
   *  does not target the doomed cell (weights differ; treeMinSize ignores weights). */
  readonly doomedCellId?: string | null;
}

const GHOST_ID = '__compass-ghost__';

/**
 * The HYPOTHETICAL tree a structural drop would commit (§12 « aperçu + settle »: the preview
 * is a GHOST SOLVE — solver on this tree, never a store mutation). Returns null when the zone
 * causes no structural change ('none', 'tab' — the preview is a plain highlight). The ONE
 * zone→tree-op mapping, shared by wouldFit and the W6 preview chrome (a re-derivation there
 * would silently diverge from what commandForDrop commits).
 */
export function ghostTreeForDrop(zone: DropZone, tree: SplitTree | null, ghostCellId: string): SplitTree | null {
  if (tree === null) return null;                     // S4-4b: no tree ⇒ no ghost to preview
  const leaf = { kind: 'leaf' as const, id: ghostCellId, group: { members: [ghostCellId], active: ghostCellId } };
  switch (zone.kind) {
    case 'none': case 'tab': return null;
    case 'split':
      if (findLeaf(tree, zone.cellId) === null) return null;
      return splitLeaf(tree, zone.cellId, DIR_OF[zone.edge], leaf);
    case 'gutter':
      return insertAtGutter(tree, zone.branchPath, zone.seam + 1, leaf);
    case 'container-edge': {
      if (tree.root.kind === 'leaf') {
        // Single-cell layout: a full-width/height edge dock IS a plain split of that cell
        // (splitLeaf wraps perpendicular edges itself — wrapping here would flip the axis
        // the wrong way for parallel edges).
        return splitLeaf(tree, tree.root.id, DIR_OF[zone.edge], leaf);
      }
      const rootAxis = tree.rootOrientation;
      const parallel = (rootAxis === 'row' && (zone.edge === 'w' || zone.edge === 'e'))
        || (rootAxis === 'column' && (zone.edge === 'n' || zone.edge === 's'));
      const atStart = zone.edge === 'w' || zone.edge === 'n';
      return parallel
        ? insertAtGutter(tree, [], atStart ? 0 : tree.root.children.length, leaf)
        : wrapRootWithLeaf(tree, atStart ? 'start' : 'end', leaf);
    }
  }
}

/** T-B rider: simulate the doomed source cell's closure in the fit tree — see FitInput.
 *  Defensive on staleness (doomed already gone = no-op) and on the self-target case. */
const withDoomedClosed = (tree: SplitTree, doomed: string | null | undefined, targetCellId: string | null): SplitTree => {
  if (doomed === null || doomed === undefined || doomed === targetCellId) return tree;
  return findLeaf(tree, doomed) !== null ? closeLeaf(tree, doomed) : tree;
};

/** Would committing this zone still satisfy every min (§10.1)? Pure — the compass never
 *  mutates; a false return means the chrome greys the zone. 'none' never fits. */
export function wouldFit(zone: DropZone, input: FitInput): boolean {
  if (zone.kind === 'none') return false;
  // S4-4b: a surface with no tree has no cell to dock INTO — the total form of the predicate,
  // not a defensive guard (with zero solved cells the compass yields no cell zone anyway).
  if (input.tree === null) return false;
  if (zone.kind === 'tab') {
    // No structural change — but the incoming pane's mins now bind the target cell.
    const bound = (id: string): CellMins => {
      const m = input.minsOf(id);
      return id === zone.cellId
        ? { minW: Math.max(m.minW, input.paneMins.minW), minH: Math.max(m.minH, input.paneMins.minH) }
        : m;
    };
    const evalTree = withDoomedClosed(input.tree, input.doomedCellId, zone.cellId);
    const need = treeMinSize({ tree: evalTree, containerCss: input.containerCss, dpr: 1, gutterCss: input.gutterCss, minsOf: bound });
    return need.minW <= input.containerCss.w && need.minH <= input.containerCss.h;
  }
  const tree = ghostTreeForDrop(zone, input.tree, GHOST_ID);
  if (tree === null) return false;                 // split target vanished mid-drag
  const evalTree = withDoomedClosed(tree, input.doomedCellId, zone.kind === 'split' ? zone.cellId : null);
  const ghostMins = (id: string): CellMins => (id === GHOST_ID ? input.paneMins : input.minsOf(id));
  const need = treeMinSize({ tree: evalTree, containerCss: input.containerCss, dpr: 1, gutterCss: input.gutterCss, minsOf: ghostMins });
  return need.minW <= input.containerCss.w && need.minH <= input.containerCss.h;
}

// ── Command minting (§12bis — caller mints ids, compass maps zones onto T9) ──────────────────

export interface MintOptions {
  readonly paneId: string;
  readonly paneRecord: PaneRecord | null;
  /** fresh cell id minted BY THE DISPATCHER (§12bis « ids mintés au dispatch »). */
  readonly newCellId: string;
  /** §13 S4-4b — NULLABLE: a treeless surface yields NO dock command. */
  readonly tree: SplitTree | null;
}

/** Map a resolved zone onto the ONE T9 command that commits it — null for 'none'. */
export function commandForDrop(zone: DropZone, opts: MintOptions): LayoutCommand | null {
  if (opts.tree === null) return null;                // S4-4b: no tree ⇒ no cell to dock into
  const scope = { paneIds: [opts.paneId] as readonly string[], structural: true };
  switch (zone.kind) {
    case 'none': return null;
    case 'tab':
      return { kind: 'dock-as-tab', paneId: opts.paneId, toCellId: zone.cellId, index: null, makeActive: true, paneRecord: opts.paneRecord, scope };
    case 'split':
      return { kind: 'split-with-pane', targetCellId: zone.cellId, direction: DIR_OF[zone.edge], newCellId: opts.newCellId, paneId: opts.paneId, paneRecord: opts.paneRecord, scope };
    case 'gutter':
      return { kind: 'gutter-with-pane', branchPath: zone.branchPath, index: zone.seam + 1, newCellId: opts.newCellId, paneId: opts.paneId, paneRecord: opts.paneRecord, scope };
    case 'container-edge': {
      if (opts.tree.root.kind === 'leaf') {
        // Single-cell layout: the edge dock is a plain split of the sole cell (see wouldFit).
        return { kind: 'split-with-pane', targetCellId: opts.tree.root.id, direction: DIR_OF[zone.edge], newCellId: opts.newCellId, paneId: opts.paneId, paneRecord: opts.paneRecord, scope };
      }
      const rootAxis = opts.tree.rootOrientation;
      const parallel = (rootAxis === 'row' && (zone.edge === 'w' || zone.edge === 'e'))
        || (rootAxis === 'column' && (zone.edge === 'n' || zone.edge === 's'));
      const atStart = zone.edge === 'w' || zone.edge === 'n';
      if (parallel) {
        const index = atStart ? 0 : opts.tree.root.children.length;
        return { kind: 'gutter-with-pane', branchPath: [], index, newCellId: opts.newCellId, paneId: opts.paneId, paneRecord: opts.paneRecord, scope };
      }
      return { kind: 'wrap-root-with-pane', side: atStart ? 'start' : 'end', newCellId: opts.newCellId, paneId: opts.paneId, paneRecord: opts.paneRecord, scope };
    }
  }
}
