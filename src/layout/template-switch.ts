// src/layout/template-switch.ts — grid-template switching (P-LM wave 2 · W5, spec §12bis).
//
// « Persistance du contenu sous changement de nombre (le point dur). » Layout ⟂ contenu: the
// template declares cells with DECLARED identity (t8:c0…), panes/groups have stable identity,
// the ASSIGNMENT relates them. This module is the pure reconciliation ladder + the ONE
// self-contained command that commits a switch.
//
// Contract decisions this module pins:
//  · THE LADDER, IN SPEC ORDER: (1) cellId equality — live leaves whose id is declared by the
//    TARGET spec keep their group; stash entries whose lastCellByTemplate[target] names a
//    still-free target cell come back to it (the 8→2→8 return-cycle memory). (2) Greedy IoU
//    (SORT pattern, n ≤ 8): remaining live GROUPS × free target cells, on NORMALIZED rects
//    (current = solved/container; target = ghost solve of the template on the SAME container),
//    eligibility IoU > 0 strict, ties → target declaration order (row-major) then source
//    order. (3) MRU: remaining free cells refill from the stash HEAD (the array order IS the
//    MRU and the sealed store HEAD-inserts — index 0 = newest). (4) DEFAULT: mintPane(cellId) runs AT PLAN
//    TIME (§12bis policy-at-dispatch) and its record rides the command.
//  · GROUPS TRAVEL WHOLE: a tab group is assigned or stashed as a unit; a losing group stashes
//    every member (each its own entry, member order, PREPENDED = newest at the head).
//  · THE CELL-ID PREFIX IS THE TEMPLATE KEY: stashing a pane that lived in 't8:c3' writes
//    lastCellByTemplate['t8'] = 't8:c3' (tidOf = prefix before ':'); freeform cells (minted
//    uids without a declared prefix in TEMPLATE_SPECS) write nothing.
//  · ONE UNDO ENTRY: switchTemplateCommand mints a single replace-layout whose WorkspaceState
//    is built purely from the plan — T9's capture inverse makes undo exact for free.
//  · FOCUS SAFETY: a focused pane that got stashed clears `focused` (never a hidden focus).
//  · normalizedRect CLAMPS to the unit square (the §22 reduced-viewport constraint pass).

import type { SplitTree, TabGroup, TemplateSpec } from './split-tree.ts';
import { leaves, treeFromTemplate } from './split-tree.ts';
import { solveLayout } from './layout-solver.ts';
import type { LayoutCommand, PaneRecord, StashEntry, WorkspaceState } from './layout-store.ts';

// ── Geometry (normalized to the container, clamped — reduced-viewport safe) ──────────────────

export interface RectCss { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

export function normalizedRect(rect: RectCss, container: { readonly w: number; readonly h: number }): RectCss {
  const W = container.w > 0 ? container.w : 1;
  const H = container.h > 0 ? container.h : 1;
  const x0 = Math.min(1, Math.max(0, rect.x / W));
  const y0 = Math.min(1, Math.max(0, rect.y / H));
  const x1 = Math.min(1, Math.max(0, (rect.x + rect.w) / W));
  const y1 = Math.min(1, Math.max(0, (rect.y + rect.h) / H));
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

/** Intersection-over-union of two normalized rects — 0 when disjoint or degenerate. */
export function iouOf(a: RectCss, b: RectCss): number {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const inter = ix * iy;
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

/** 't8:c3' → 't8'; a minted freeform uid (no ':' prefix declared by a template) → null. */
export function templateIdOfCell(cellId: string): string | null {
  const at = cellId.indexOf(':');
  return at > 0 ? cellId.slice(0, at) : null;
}

// ── The plan ──────────────────────────────────────────────────────────────────────────────────

export interface SwitchPlanInput {
  readonly ws: WorkspaceState;
  readonly spec: TemplateSpec;
  /** the CURRENT solved cell rects (css) — the settled geometry, W2 doctrine. */
  readonly currentRects: readonly { readonly cellId: string; readonly rect: RectCss }[];
  readonly containerCss: { readonly w: number; readonly h: number };
  /** §12bis paneFactoryPolicy seam — runs NOW (plan time = dispatch time), seeds ride the plan. */
  readonly mintPane: (cellId: string) => { readonly paneId: string; readonly record: PaneRecord };
  /** gutter thickness for the rung-2 ghost solve — pass the live layout's (default 8). */
  readonly gutterCss?: number;
}

export interface SwitchPlan {
  /** per TARGET cell, in declaration order: the tab group that will live there. */
  readonly assignments: ReadonlyMap<string, TabGroup>;
  readonly restoredFromStash: readonly string[];
  /** losing panes, in stash-append order (group by group, member order). */
  readonly stashed: readonly string[];
  readonly minted: readonly { readonly cellId: string; readonly paneId: string; readonly record: PaneRecord }[];
}

const targetCellIds = (spec: TemplateSpec): string[] => {
  const out: string[] = [];
  const walk = (n: TemplateSpec['root']): void => {
    if (n.kind === 'leaf') out.push(n.id);
    else for (const c of n.children) walk(c.node);
  };
  walk(spec.root);
  return out;                                        // declaration order = row-major (§12bis)
};

/** IoU bucket width: IoUs are QUANTIZED to 1%-buckets before ranking — a pairwise epsilon
 *  comparator would be non-transitive (a~b, b~c, a≁c ⇒ Array.sort undefined behaviour and
 *  cross-window non-determinism, §10.1); quantization keeps the order total AND absorbs the
 *  FP/device-rounding asymmetries that defeated the declaration-order tie-break. */
export const IOU_TIE_EPS = 0.01;

/** The quantizer itself — exported so its boundary is directly testable. */
export const iouBucket = (iou: number): number => Math.round(iou / IOU_TIE_EPS);

export function planTemplateSwitch(input: SwitchPlanInput): SwitchPlan {
  const { ws, spec } = input;
  const targets = targetCellIds(spec);
  const free = new Set(targets);
  const assignments = new Map<string, TabGroup>();
  const liveLeaves = leaves(ws.splitTree);
  const unassigned = new Map(liveLeaves.map((l) => [l.id, l.group] as const));
  const restoredFromStash: string[] = [];

  // (1a) cellId equality — live leaves already named like the target's cells.
  for (const leaf of liveLeaves) {
    if (free.has(leaf.id)) {
      assignments.set(leaf.id, leaf.group);
      free.delete(leaf.id);
      unassigned.delete(leaf.id);
    }
  }
  // (1b) stash return-cycle memory: lastCellByTemplate[target tid] → its old cell, if free.
  const stashLeft: StashEntry[] = [];
  for (const entry of ws.stash) {
    const back = entry.lastCellByTemplate?.[spec.id];
    if (back !== undefined && free.has(back)) {
      assignments.set(back, { members: [entry.id], active: entry.id });
      free.delete(back);
      restoredFromStash.push(entry.id);
    } else {
      stashLeft.push(entry);
    }
  }

  // (2) Greedy IoU over remaining live groups × free target cells (normalized, ghost-solved).
  if (unassigned.size > 0 && free.size > 0) {
    const ghost = solveLayout({
      tree: treeFromTemplate(spec, (id) => ({ members: [id], active: id })),
      containerCss: input.containerCss, dpr: 1, gutterCss: input.gutterCss ?? 8,
    });
    const targetRectN = new Map(ghost.cells.map((c) => [c.id, normalizedRect(c.rectCss, input.containerCss)] as const));
    const currentRectN = new Map(input.currentRects.map((c) => [c.cellId, normalizedRect(c.rect, input.containerCss)] as const));
    const sourceOrder = [...unassigned.keys()];
    const pairs: { src: string; dst: string; iou: number; dstIdx: number; srcIdx: number }[] = [];
    for (const [srcIdx, src] of sourceOrder.entries()) {
      const a = currentRectN.get(src);
      if (!a) continue;                              // no settled rect (fresh cell): geometric pass skips it
      for (const [dstIdx, dst] of targets.entries()) {
        if (!free.has(dst)) continue;
        const b = targetRectN.get(dst);
        if (!b) continue;
        const iou = iouOf(a, b);
        if (iou > 0) pairs.push({ src, dst, iou: iouBucket(iou), dstIdx, srcIdx });
      }
    }
    // The tie-break keys exist for DETERMINISM only (a stable total order under equal IoU) —
    // swapping their order is provably outcome-equivalent: both sorts give every source the
    // same dstIdx-ascending preference list, and greedy bipartite matching with common
    // intra-source preferences yields the same assignment regardless of inter-source order.
    // QUANTIZED primary key (wave-review finding): geometric ties were FP-unequal (ULP +
    // device rounding: 261/261/262px cells on a 3-up at 800px) so the declaration-order
    // tie-break never engaged — a maximized chart jumped to the WIDEST cell on a 1→N-up
    // switch instead of staying leftmost. iou is bucket-quantized at push time (see
    // IOU_TIE_EPS), so this comparator stays TOTAL and transitive — deterministic sort.
    // The dstIdx/srcIdx keys are PROVABLY redundant with the stable-sort insertion order
    // (generation is srcIdx-major, and W5-P3 proved both orders outcome-equivalent) — they
    // stay as explicit documentation of the determinism contract, immune to a hypothetical
    // unstable sort.
    pairs.sort((p, q) => q.iou - p.iou || p.dstIdx - q.dstIdx || p.srcIdx - q.srcIdx);
    for (const p of pairs) {
      if (!unassigned.has(p.src) || !free.has(p.dst)) continue;
      assignments.set(p.dst, unassigned.get(p.src)!);
      unassigned.delete(p.src);
      free.delete(p.dst);
    }
  }

  // (3) MRU refill from the stash HEAD (array order IS the MRU; the sealed store HEAD-inserts
  // — index 0 = most recent, pinned by its own tests — so restore from the front).
  const freeInOrder = targets.filter((t) => free.has(t));
  const mruStash = [...stashLeft];
  for (const cell of freeInOrder) {
    const entry = mruStash.shift();
    if (!entry) break;
    assignments.set(cell, { members: [entry.id], active: entry.id });
    free.delete(cell);
    restoredFromStash.push(entry.id);
  }

  // (4) DEFAULT mint for whatever is still free (§12bis policy runs NOW, seeds ride the plan).
  const minted: { cellId: string; paneId: string; record: PaneRecord }[] = [];
  for (const cell of targets.filter((t) => free.has(t))) {
    const m = input.mintPane(cell);
    assignments.set(cell, { members: [m.paneId], active: m.paneId });
    minted.push({ cellId: cell, paneId: m.paneId, record: m.record });
  }

  // Losers: every member of every unassigned live group, group order then member order.
  const stashed: string[] = [];
  for (const leaf of liveLeaves) {
    if (unassigned.has(leaf.id)) stashed.push(...leaf.group.members);
  }

  return { assignments, restoredFromStash, stashed, minted };
}

// ── The command (ONE undo entry — replace-layout built purely from the plan) ─────────────────

export function switchTemplateCommand(input: SwitchPlanInput): LayoutCommand {
  const plan = planTemplateSwitch(input);
  const { ws, spec } = input;
  const currentRect = new Map(input.currentRects.map((c) => [c.cellId, c.rect] as const));

  const splitTree: SplitTree = treeFromTemplate(spec, (cellId) => {
    const group = plan.assignments.get(cellId);
    if (!group) throw new Error(`template-switch: cell '${cellId}' left unassigned by the plan`);
    return group;
  });

  const panes: Record<string, PaneRecord> = { ...ws.panes };
  for (const m of plan.minted) panes[m.paneId] = m.record;

  const restored = new Set(plan.restoredFromStash);
  const stashKept = ws.stash.filter((e) => !restored.has(e.id));
  const cellOfPane = new Map<string, string>();
  for (const leaf of leaves(ws.splitTree)) for (const id of leaf.group.members) cellOfPane.set(id, leaf.id);
  // Losers are LIVE panes (stash ∩ live = ∅ by store invariant), so there is never a prior
  // stash entry to merge from — memory/thumb start fresh; entries that STAY stashed keep
  // theirs untouched through stashKept above. Cross-template memory intentionally follows
  // the spec's promise: it records the cell the pane occupied when it LEFT that template.
  const newEntries: StashEntry[] = plan.stashed.map((paneId) => {
    const cell = cellOfPane.get(paneId);
    const rect = cell !== undefined ? currentRect.get(cell) : undefined;
    const tid = cell !== undefined ? templateIdOfCell(cell) : null;
    return {
      id: paneId,
      lastRect: rect !== undefined ? normalizedRect(rect, input.containerCss) : null,
      thumbRef: null,
      ...(tid !== null && cell !== undefined ? { lastCellByTemplate: { [tid]: cell } } : {}),
    };
  });

  const stashedSet = new Set(plan.stashed);
  const layout: WorkspaceState = {
    ...ws,
    activeTemplateId: spec.id,                     // the schema field must tell the truth
    splitTree,
    panes,
    stash: [...newEntries, ...stashKept],
    // clearRefs pair (store convention): a stashed pane can hold NEITHER focus NOR maximize
    // — a ghost maximized would full-screen a pane whose DOM suspend() released.
    focused: ws.focused !== null && stashedSet.has(ws.focused) ? null : ws.focused,
    maximized: ws.maximized !== null && stashedSet.has(ws.maximized) ? null : ws.maximized,
  };
  return { kind: 'replace-layout', layout, scope: { paneIds: [], structural: true } };
}
