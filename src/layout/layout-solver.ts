// src/layout/layout-solver.ts — weights → INTEGER device-px rects (P-LM wave 1 · T1).
//
// DESIGN-liquid-layout-engine §10.1 « propriété du pixel » : the solver OWNS rounding, in
// DEVICE pixels. Per branch, the interleaved sequence [cell, gutter, cell, …] is laid out by
// SERIAL cumulative rounding — `edge_k = base + round(dpr · cumCss_k)` with a PINNED
// left→right fold order (two windows must solve bit-identically, §13bis rebase) and the LAST
// edge FORCED to the parent's device bound: spans are EDGE DIFFERENCES, so a branch tiles its
// parent exactly (Σ spans = parent span, no hole, no overlap, at every DPR — 1.25/1.5/2.6
// included). Adjacent cells SHARE the same integer edge. CSS rects derive (/dpr) from device
// rects, never the other way — D1 wants JS-authoritative rects pre-paint, and `region()`
// consumes integers it never re-rounds.
//
// Contract decisions this module pins:
//  · The OUTER container is rounded ONCE (`canvasDev = round(dpr·css)`); every recursion level
//    partitions its parent's INTEGER interval — rounding never compounds.
//  · Min constraints are DATA (`minsOf(cellId) → {minW, minH}` in CSS px — declared in
//    contribution descriptors, never read from the DOM). Aggregation is bottom-up: along a
//    branch's axis = Σ children mins + gutters; across = max (§10.1). Allocation is the
//    deterministic WATER-FILLING: distribute the pool proportionally by weights; any share
//    under its min is FIXED at the min and the round repeats on the remainder (index order,
//    ≤ n rounds — « déficit prélevé proportionnellement sur les cellules au-dessus de leur
//    min »). A zero-weight cell with a min is rescued AT its min (the sash-stop story, T5).
//  · OVERCONSTRAINED (avail < Σ mins): every child scales proportionally TO ITS MIN (the §14.1
//    restore-renormalize lesson — a workspace is never « broken » by a smaller screen);
//    Σ mins = 0 ⇒ all zero. The pool is clamped ≥ 0 (a container smaller than its gutters
//    yields zero-width cells, never negative).
//  · Gutters are emitted with their {branchPath, seam, axis} — the palier-2 splitters and the
//    §11bis veins address them; their device width is the cumulative-rounded share of
//    `gutterCss` (may breathe ±1px across seams — the price of exact tiling).
//  · `sashDragPx` is the min-aware PUSH CHAIN (§10.1, VS Code gridview): the dragged seam's
//    near child grows by exactly what the chain of far children can yield above their mins;
//    the branch's weights are then REBASED to the resolved spans (gridview semantics — after
//    a sash interaction, weights ≡ spans) through split-tree's `withBranchWeights`.
//  · Everything is PURE (I-LM2): a ghost solve for drop previews (§12) is just solveLayout on
//    a hypothetical tree — this module has no state, no DOM, no cache.

import type { Rect } from './port.ts';
import type { BranchPath, Orientation, SplitBranch, SplitNode, SplitTree } from './split-tree.ts';
import { orientationAt, withBranchWeights } from './split-tree.ts';

// ── Inputs / outputs ──────────────────────────────────────────────────────────────────────────

export interface CellMins { readonly minW: number; readonly minH: number }

export interface SolveInput {
  /** §13 S4-4b — NULLABLE: a satellite surface is born floats-only. A null tree solves to ZERO
   *  cells and ZERO gutters (`canvasDev` is still computed — the container is real either way),
   *  which is what makes « surface sans arbre » flow through the ONE scheduler path instead of
   *  being special-cased in the view. The goldens are untouched: they all pass real trees. */
  readonly tree: SplitTree | null;
  /** container size in CSS px (fractional allowed — rounded ONCE into canvasDev). */
  readonly containerCss: { readonly w: number; readonly h: number };
  readonly dpr: number;
  /** gutter thickness in CSS px (device share rounds cumulatively per seam). */
  readonly gutterCss: number;
  /** per-cell min sizes in CSS px; omitted cells default to {0, 0}. */
  readonly minsOf?: (cellId: string) => CellMins;
}

export interface SolvedCell {
  readonly id: string;
  /** INTEGER device px — authoritative (D1); region() consumes these verbatim. */
  readonly rectDev: Rect;
  /** derived = rectDev / dpr. */
  readonly rectCss: Rect;
}

export interface SolvedGutter {
  readonly branchPath: BranchPath;
  readonly seam: number;
  /** the OWNING branch's axis ('row' ⇒ the splitter bar is vertical). */
  readonly axis: Orientation;
  readonly rectDev: Rect;
  readonly rectCss: Rect;
}

export interface SolvedLayout {
  readonly cells: readonly SolvedCell[];
  readonly gutters: readonly SolvedGutter[];
  readonly canvasDev: { readonly w: number; readonly h: number };
}

const ZERO_MINS: CellMins = Object.freeze({ minW: 0, minH: 0 });

/** ADDITIVE RIDER (W2 ghost min-gating, §10.1 « drop refusé si les mins ne passent pas »):
 *  the aggregated bottom-up min of the WHOLE tree in CSS px — the one fold the solver already
 *  runs internally, exported so the drop compass never re-implements the rule. */
export function treeMinSize(input: SolveInput): CellMins {
  if (input.tree === null) return ZERO_MINS;         // an empty surface constrains nothing
  return minSizeOf(input.tree.root, 0, input.tree.rootOrientation, input.gutterCss, input.minsOf ?? (() => ZERO_MINS));
}

// ── Min aggregation (bottom-up, §10.1) ────────────────────────────────────────────────────────

function minSizeOf(node: SplitNode, depth: number, rootOrientation: Orientation, gutterCss: number, minsOf: (id: string) => CellMins): CellMins {
  if (node.kind === 'leaf') {
    const m = minsOf(node.id);
    return { minW: Math.max(0, m.minW), minH: Math.max(0, m.minH) };
  }
  const axis = orientationAt(rootOrientation, depth);
  let along = (node.children.length - 1) * gutterCss;
  let across = 0;
  for (const c of node.children) {
    const m = minSizeOf(c.node, depth + 1, rootOrientation, gutterCss, minsOf);
    const mAlong = axis === 'row' ? m.minW : m.minH;
    const mAcross = axis === 'row' ? m.minH : m.minW;
    along += mAlong;
    if (mAcross > across) across = mAcross;
  }
  return axis === 'row' ? { minW: along, minH: across } : { minW: across, minH: along };
}

// ── Deterministic water-filling allocation ────────────────────────────────────────────────────

/**
 * Distribute `avail` (CSS px, clamped ≥ 0) over children by weight, honouring per-child mins.
 * Deterministic: rounds fix below-min children in INDEX order and re-distribute the remainder;
 * overconstrained falls back to proportional-to-mins (Σmins = 0 ⇒ all zeros). Exported for the
 * solver tests' oracle duty — it is the ONE place shares are decided.
 */
export function allocateWithMins(weights: readonly number[], mins: readonly number[], avail: number): number[] {
  const n = weights.length;
  const pool = avail > 0 ? avail : 0;
  let minSum = 0;
  for (let i = 0; i < n; i++) minSum += mins[i];
  if (pool <= minSum) {
    if (minSum <= 0) return new Array<number>(n).fill(0);
    const scale = pool / minSum;
    return mins.map((m) => m * scale);
  }
  const out = new Array<number>(n).fill(0);
  const fixed = new Array<boolean>(n).fill(false);
  let remaining = pool;
  for (let round = 0; round < n; round++) {
    let weightSum = 0;
    for (let i = 0; i < n; i++) if (!fixed[i]) weightSum += weights[i];
    let anyFixed = false;
    if (weightSum <= 0) {
      // Only zero-weight children remain: no proportional preference exists — the remaining
      // pool distributes EQUALLY among them (still min-honouring), never silently vanishes
      // into the forced last edge.
      const idxs: number[] = [];
      for (let i = 0; i < n; i++) if (!fixed[i]) idxs.push(i);
      const sub = allocateWithMins(idxs.map(() => 1), idxs.map((i) => mins[i]), remaining);
      idxs.forEach((i, j) => { out[i] = sub[j]; });
      return out;
    }
    for (let i = 0; i < n; i++) {
      if (fixed[i]) continue;
      const share = (remaining * weights[i]) / weightSum;
      if (share < mins[i]) { out[i] = mins[i]; fixed[i] = true; anyFixed = true; }
    }
    if (!anyFixed) {
      for (let i = 0; i < n; i++) {
        if (!fixed[i]) out[i] = (remaining * weights[i]) / weightSum;
      }
      return out;
    }
    remaining = pool;
    for (let i = 0; i < n; i++) if (fixed[i]) remaining -= out[i];
  }
  return out;
}

// ── The solve ─────────────────────────────────────────────────────────────────────────────────

/** Solve the tree into integer device rects (+ derived CSS) — pure, deterministic, ghostable. */
export function solveLayout(input: SolveInput): SolvedLayout {
  const { tree, dpr, gutterCss } = input;
  if (!(dpr > 0) || !Number.isFinite(dpr)) throw new Error(`layout-solver: invalid dpr ${dpr}`);
  if (!(gutterCss >= 0) || !Number.isFinite(gutterCss)) throw new Error(`layout-solver: invalid gutterCss ${gutterCss}`);
  const minsOf = input.minsOf ?? ((): CellMins => ZERO_MINS);
  const canvasDev = {
    w: Math.max(0, Math.round(dpr * input.containerCss.w)),
    h: Math.max(0, Math.round(dpr * input.containerCss.h)),
  };
  const cells: SolvedCell[] = [];
  const gutters: SolvedGutter[] = [];
  // the treeless surface: zero cells, zero gutters — AFTER the dpr/gutter judges (a bad dpr is a
  // bug whatever the tree) and AFTER canvasDev (the canvas exists even with nothing on it).
  if (tree === null) return { cells, gutters, canvasDev };

  const toCss = (r: Rect): Rect => ({ x: r.x / dpr, y: r.y / dpr, w: r.w / dpr, h: r.h / dpr });

  const layout = (node: SplitNode, rectDev: Rect, depth: number, path: number[]): void => {
    if (node.kind === 'leaf') {
      cells.push({ id: node.id, rectDev, rectCss: toCss(rectDev) });
      return;
    }
    const axis = orientationAt(tree.rootOrientation, depth);
    const alongDev = axis === 'row' ? rectDev.w : rectDev.h;
    const baseDev = axis === 'row' ? rectDev.x : rectDev.y;
    const n = node.children.length;
    const availCss = alongDev / dpr - (n - 1) * gutterCss;

    const weights = node.children.map((c) => c.weight);
    const mins = node.children.map((c, i) => {
      const m = minSizeOf(node.children[i].node, depth + 1, tree.rootOrientation, gutterCss, minsOf);
      void c;
      return axis === 'row' ? m.minW : m.minH;
    });
    const spans = allocateWithMins(weights, mins, availCss);

    // Serial cumulative rounding over the interleaved [cell, gutter, …] sequence; the LAST
    // edge is FORCED to the parent bound — exact tiling by construction (§10.1). Every edge is
    // CLAMPED to that bound too: when the gutters themselves do not fit (degenerate container),
    // the trailing rects collapse to zero width instead of escaping the canvas.
    const endBound = baseDev + alongDev;
    let cumCss = 0;
    let prevEdge = baseDev;
    for (let i = 0; i < n; i++) {
      cumCss += spans[i];
      const cellEnd = i === n - 1 ? endBound : Math.min(baseDev + Math.round(dpr * cumCss), endBound);
      const child = node.children[i];
      const childRect: Rect = axis === 'row'
        ? { x: prevEdge, y: rectDev.y, w: cellEnd - prevEdge, h: rectDev.h }
        : { x: rectDev.x, y: prevEdge, w: rectDev.w, h: cellEnd - prevEdge };
      path.push(i);
      layout(child.node, childRect, depth + 1, path);
      path.pop();
      if (i < n - 1) {
        cumCss += gutterCss;
        const gutterEnd = Math.min(baseDev + Math.round(dpr * cumCss), endBound);
        const gutterRect: Rect = axis === 'row'
          ? { x: cellEnd, y: rectDev.y, w: gutterEnd - cellEnd, h: rectDev.h }
          : { x: rectDev.x, y: cellEnd, w: rectDev.w, h: gutterEnd - cellEnd };
        gutters.push({ branchPath: [...path], seam: i, axis, rectDev: gutterRect, rectCss: toCss(gutterRect) });
        prevEdge = gutterEnd;
      }
    }
  };

  layout(tree.root, { x: 0, y: 0, w: canvasDev.w, h: canvasDev.h }, 0, []);
  return { cells, gutters, canvasDev };
}

// ── Sash drag (min-aware push chain — §10.1) ──────────────────────────────────────────────────

/**
 * Drag the seam between children `seam` and `seam+1` of the branch at `branchPath` by
 * `deltaCss` (positive = toward higher indices). The near child grows by exactly what the FAR
 * chain can yield above its mins (push chain); the branch weights are REBASED to the resolved
 * spans (gridview semantics). Returns the new tree — a no-yield drag returns the input tree.
 */
export function sashDragPx(input: SolveInput, branchPath: BranchPath, seam: number, deltaCss: number): SplitTree {
  if (!Number.isFinite(deltaCss)) throw new Error('layout-solver: non-finite sash delta');
  // S4-4b: a treeless surface has no seam to drag — the affordance cannot exist (a sash is
  // rendered from a SOLVED gutter, and a null tree solves to zero gutters). Same stance as the
  // two judges above: an impossible input is a programmer error, not a silent identity.
  if (input.tree === null) throw new Error('layout-solver: sash drag on a treeless surface');
  const tree = input.tree;
  const { gutterCss } = input;
  const minsOf = input.minsOf ?? ((): CellMins => ZERO_MINS);

  // Walk down from the root re-running the allocation at each level — the branch's children
  // spans in CSS, exactly as solveLayout would see them (pure, O(depth·n)).
  let node: SplitNode = tree.root;
  let availCss = 0;
  {
    let alongCss = 0;
    let acrossCss = 0;
    // Outer container in CSS derived from the SAME rounded device canvas the solver uses.
    const dev = solveLayoutBounds(input);
    alongCss = (orientationAt(tree.rootOrientation, 0) === 'row' ? dev.w : dev.h) / input.dpr;
    acrossCss = (orientationAt(tree.rootOrientation, 0) === 'row' ? dev.h : dev.w) / input.dpr;
    let depth = 0;
    let along = alongCss;
    let across = acrossCss;
    for (let k = 0; k <= branchPath.length; k++) {
      if (node.kind !== 'branch') {
        throw new Error(k === branchPath.length
          ? 'layout-solver: path does not address a branch'
          : 'layout-solver: path walks through a leaf');
      }
      const axis = orientationAt(tree.rootOrientation, depth);
      const n = node.children.length;
      const avail = along - (n - 1) * gutterCss;
      if (k === branchPath.length) { availCss = avail; break; }
      const weights = node.children.map((c) => c.weight);
      const mins = node.children.map((c) => {
        const m = minSizeOf(c.node, depth + 1, tree.rootOrientation, gutterCss, minsOf);
        return axis === 'row' ? m.minW : m.minH;
      });
      const spans = allocateWithMins(weights, mins, avail);
      const idx = branchPath[k];
      const child = node.children[idx];
      if (child === undefined) throw new Error(`layout-solver: path index ${idx} out of range`);
      // Descend: the child's ALONG (its own axis = perpendicular) is our ACROSS; its across is our span.
      const nextAlong = across;
      const nextAcross = spans[idx];
      along = nextAlong;
      across = nextAcross;
      node = child.node;
      depth += 1;
    }
  }
  if (node.kind !== 'branch') throw new Error('layout-solver: path does not address a branch');
  const branch: SplitBranch = node;
  const n = branch.children.length;
  if (!Number.isInteger(seam) || seam < 0 || seam >= n - 1) throw new Error(`layout-solver: seam ${seam} out of range`);

  const depthOfBranch = branchPath.length;
  const axis = orientationAt(tree.rootOrientation, depthOfBranch);
  const weights = branch.children.map((c) => c.weight);
  const mins = branch.children.map((c) => {
    const m = minSizeOf(c.node, depthOfBranch + 1, tree.rootOrientation, gutterCss, minsOf);
    return axis === 'row' ? m.minW : m.minH;
  });
  const spans = allocateWithMins(weights, mins, availCss);

  // Push chain: positive delta shrinks the far RIGHT chain (seam+1, seam+2, …), the near LEFT
  // child (seam) grows; negative delta mirrors.
  const next = spans.slice();
  const want = Math.abs(deltaCss);
  let yielded = 0;
  if (deltaCss > 0) {
    for (let j = seam + 1; j < n && yielded < want; j++) {
      const give = Math.min(want - yielded, Math.max(0, next[j] - mins[j]));
      next[j] -= give;
      yielded += give;
    }
    next[seam] += yielded;
  } else if (deltaCss < 0) {
    for (let j = seam; j >= 0 && yielded < want; j--) {
      const give = Math.min(want - yielded, Math.max(0, next[j] - mins[j]));
      next[j] -= give;
      yielded += give;
    }
    next[seam + 1] += yielded;
  }
  if (yielded === 0) return tree;
  return withBranchWeights(tree, branchPath, next);
}

// The one shared rounding of the outer container (kept private — solveLayout inlines the same).
function solveLayoutBounds(input: SolveInput): { w: number; h: number } {
  return {
    w: Math.max(0, Math.round(input.dpr * input.containerCss.w)),
    h: Math.max(0, Math.round(input.dpr * input.containerCss.h)),
  };
}
