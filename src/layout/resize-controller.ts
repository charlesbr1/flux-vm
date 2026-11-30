// src/layout/resize-controller.ts — palier-2 resize geometry (P-LM wave 2 · W3, spec §9).
//
// Pure geometry for the crisp-snap resize paths: float handle hit-testing + drag application,
// cursor mapping, and the LATCHED sash session over the sealed T6 push-chain. The soft-body
// ring pinning (§5.1) is palier 3 — this module never animates, it computes target rects.
//
// Contract decisions this module pins:
//  · HANDLE BANDS STRADDLE the edge (±half in/out, OS-style) and CORNERS WIN over edges —
//    a corner square of handlePx per side sits on each corner; edges take the remaining
//    straddle band; the header is an INSIDE band under the north edge (a `pane-header`
//    gesture target = a MOVE, never a resize). Outside every band → null.
//  · DRAG ANCHORING: the edge(s) OPPOSITE the handle never move — applyHandleDrag clamps the
//    dragged edge(s) against minW/minH first, then against the container bounds; corners
//    compose the two axes independently. Non-finite deltas return startRect (fail-soft, the
//    W1 corrupt-sample doctrine).
//  · SASH SESSION IS LATCHED (bindSplitter donor rule, editor.ts:3909): the SolveInput is
//    captured at grab; previewTree(deltaCss) = sealed T6 sashDragPx on the LATCHED input —
//    the anchor can never drift under concurrent solves; a structural commit under the drag
//    INVALIDATES the session (caller policy — the session itself is pure and stateless).
//  · COMMIT = set-branch-weights CAPTURED from the previewed tree (T9's sash inverse rule):
//    the min-aware push-chain result is committed exactly as previewed — preview and commit
//    can never diverge (asserted by solve equality in tests).
//  · Gutter GRAB hit-testing is W2's nearestGutter (one implementation of the T-junction
//    tie-break) — this module deliberately does not re-export it.

import type { BranchPath, SplitNode, SplitTree } from './split-tree.ts';
import type { SolveInput } from './layout-solver.ts';
import { sashDragPx } from './layout-solver.ts';
import type { LayoutCommand } from './layout-store.ts';
import type { GesturePointerType, ResizeHandleId } from './gesture.ts';

// ── Constants (§9 — spec names no px; flagged to reviewers, overridable per call) ────────────

/** Straddle band thickness per pointerType (total: half inside + half outside the edge). */
export const RESIZE_HANDLE_PX: Readonly<Record<GesturePointerType, number>> =
  Object.freeze({ mouse: 8, touch: 16, pen: 8 });

/** Default header (title-bar) height — an inside MOVE band under the north edge. */
export const HEADER_PX = 28;

// ── Vocabulary ────────────────────────────────────────────────────────────────────────────────

export interface Rect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export interface Point { readonly x: number; readonly y: number }

export type FloatHit = ResizeHandleId | 'header' | 'inside' | null;

export interface HitOptions {
  readonly pointerType: GesturePointerType;
  readonly handlePx?: number;
  readonly headerPx?: number;
}

// ── Handle hit-testing (corners > edges > header > inside > null) ─────────────────────────────

export function hitTestHandle(p: Point, rect: Rect, opts: HitOptions): FloatHit {
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
  const band = opts.handlePx ?? RESIZE_HANDLE_PX[opts.pointerType];
  const half = band / 2;
  const { x, y, w, h } = rect;
  const inX = p.x >= x - half && p.x <= x + w + half;
  const inY = p.y >= y - half && p.y <= y + h + half;
  if (!inX || !inY) return null;
  const nearW = Math.abs(p.x - x) <= half;
  const nearE = Math.abs(p.x - (x + w)) <= half;
  const nearN = Math.abs(p.y - y) <= half;
  const nearS = Math.abs(p.y - (y + h)) <= half;
  // Corner squares (band × band, centered on the corner) win over edges.
  if (nearN && nearW) return 'nw';
  if (nearN && nearE) return 'ne';
  if (nearS && nearW) return 'sw';
  if (nearS && nearE) return 'se';
  if (nearN) return 'n';
  if (nearS) return 's';
  if (nearW) return 'w';
  if (nearE) return 'e';
  // Inside the rect proper from here on (the straddle outside is fully claimed above).
  if (p.x < x || p.x > x + w || p.y < y || p.y > y + h) return null;
  const headerPx = opts.headerPx ?? HEADER_PX;
  if (p.y <= y + headerPx) return 'header';
  return 'inside';
}

/** Standard cursor per hit — total over the FloatHit domain (null → 'default'). */
export function cursorFor(hit: FloatHit): string {
  switch (hit) {
    case 'n': case 's': return 'ns-resize';
    case 'e': case 'w': return 'ew-resize';
    case 'nw': case 'se': return 'nwse-resize';
    case 'ne': case 'sw': return 'nesw-resize';
    case 'header': return 'grab';
    default: return 'default';
  }
}

// ── Drag application (anchored, min- and bounds-clamped) ──────────────────────────────────────

export interface DragConstraints {
  readonly minW: number;
  readonly minH: number;
  /** the containing rect the float may not escape. When mins and bounds CONFLICT (a float
   *  whose min exceeds the container), MINS WIN — content never crushes (§10.1 doctrine);
   *  the clamp order below encodes it (the min clamp is applied last on each axis). */
  readonly bounds: Rect;
}

export function applyHandleDrag(start: Rect, handle: ResizeHandleId, dx: number, dy: number, c: DragConstraints): Rect {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return start;   // corrupt delta = no-op
  const west = handle === 'w' || handle === 'nw' || handle === 'sw';
  const east = handle === 'e' || handle === 'ne' || handle === 'se';
  const north = handle === 'n' || handle === 'nw' || handle === 'ne';
  const south = handle === 's' || handle === 'sw' || handle === 'se';
  let { x, y, w, h } = start;
  const right = start.x + start.w;
  const bottom = start.y + start.h;
  if (west) {
    // anchor = right edge; new left clamped to [bounds.x, right − minW]
    const nx = Math.min(Math.max(start.x + dx, c.bounds.x), right - c.minW);
    x = nx; w = right - nx;
  } else if (east) {
    const nr = Math.max(Math.min(right + dx, c.bounds.x + c.bounds.w), start.x + c.minW);
    w = nr - start.x;
  }
  if (north) {
    const ny = Math.min(Math.max(start.y + dy, c.bounds.y), bottom - c.minH);
    y = ny; h = bottom - ny;
  } else if (south) {
    const nb = Math.max(Math.min(bottom + dy, c.bounds.y + c.bounds.h), start.y + c.minH);
    h = nb - start.y;
  }
  return { x, y, w, h };
}

// ── Latched sash session (§9 + §10.1 push-chain via sealed T6) ────────────────────────────────

/** exported rider (I1): the drag-controller compares commit weights vs latch to skip
 *  clamped no-op sash drops — the RESULT guard, mirroring the resize sameRect guard. */
export function branchWeightsAt(tree: SplitTree, path: BranchPath): readonly number[] {
  let node: SplitNode = tree.root;
  for (const idx of path) {
    if (node.kind !== 'branch') throw new Error(`resize: path ${path.join('/')} leaves the tree`);
    const child = node.children[idx];
    if (!child) throw new Error(`resize: path ${path.join('/')} index ${idx} out of range`);
    node = child.node;
  }
  if (node.kind !== 'branch') throw new Error(`resize: path ${path.join('/')} is not a branch`);
  return node.children.map((ch) => ch.weight);
}

export interface SashSession {
  /** the min-aware previewed tree for the CUMULATIVE css delta since grab — pure, latched. */
  previewTree(deltaCss: number): SplitTree;
  /** the T9 commit for that delta: set-branch-weights captured from the previewed tree. */
  commitCommand(deltaCss: number): LayoutCommand;
  readonly branchPath: BranchPath;
  readonly seam: number;
}

export function createSashSession(opts: {
  readonly input: SolveInput;
  readonly branchPath: BranchPath;
  readonly seam: number;
  /** ★ §13 S4-4b (D) — LA SURFACE QUI TIRE CE SASH ('root' ou un ctxId de fenêtre). REQUIS, et non
   *  optionnel-avec-défaut : c'est le seul producteur FORWARD de `set-branch-weights` en
   *  production, et il n'a JAMAIS porté le rider — si bien que le rider (D), scellé en S4-4a avec
   *  son reducer, son inverse et son fuzz, n'avait AUCUN producteur. Mesuré sur la ligne de
   *  production, satellite à deux cellules : la commande émise vaut
   *  `{weights:[616,376]}` sans `home`, et son application fait bouger la RACINE ([1,1]→[616,376])
   *  pendant que la fenêtre que l'utilisateur TIRE reste à [1,1]. Contrôle positif avec le rider :
   *  l'inverse exact.
   *  Requis parce que la faute est précisément une OMISSION : un défaut la rendrait de nouveau
   *  exprimable au site d'appel (loi scellée en S4-4a), et le refus bruyant ci-dessous la ferme
   *  aussi pour les harnais `.mjs`, que tsc ne regarde pas. */
  readonly home: string;
}): SashSession {
  if (typeof opts.home !== 'string' || opts.home === '') {
    throw new Error("resize-controller: `home` is required ('root' or a window ctxId)");
  }
  // DEFENSIVE SNAPSHOT of the grab state (the bindSplitter anti-stale rule, made unbreakable):
  // readonly is TS-only — a caller that mutates its own SolveInput mid-drag would silently
  // drift the anchor. The tree is immutable store data (shared by reference); the outer
  // shell and containerCss are copied so no caller-side write can reach the latch.
  const { branchPath, seam } = opts;
  const input: SolveInput = {
    tree: opts.input.tree,
    containerCss: { w: opts.input.containerCss.w, h: opts.input.containerCss.h },
    dpr: opts.input.dpr,
    gutterCss: opts.input.gutterCss,
    ...(opts.input.minsOf ? { minsOf: opts.input.minsOf } : {}),
  };
  // le rider, calculé UNE fois : OMIS à la racine — obligation et pas seulement parité byte, car
  // `resolveHome` REFUSE `home: 'root'` avec son motif (« 'root' is not a window id »).
  const homeRider: { readonly home?: string } = opts.home === 'root' ? {} : { home: opts.home };
  const previewTree = (deltaCss: number): SplitTree => sashDragPx(input, branchPath, seam, deltaCss);
  return {
    previewTree,
    commitCommand(deltaCss) {
      return {
        kind: 'set-branch-weights',
        branchPath,
        weights: branchWeightsAt(previewTree(deltaCss), branchPath),
        ...homeRider,
        scope: { paneIds: [], structural: true },
      };
    },
    branchPath,
    seam,
  };
}
