// src/layout/layout-dom.ts — THE COMPOSER (palier 2b · T-B): the integration hub that turns
// {model + solver-scheduler + chrome renderers + reconciler + drag-controller} into a live
// DOM layout. Ambient-pure BY INJECTION (frames/adapter/rendererHost/policies all injected;
// the T-E page entry materializes the real globals).
//
// Contract decisions (docs/DESIGN-liquid-layout-palier2b.md §T-B):
//  · ONE RENDER SOURCE: every input (model change, solve tick, preview write) funnels into
//    invalidate() → a single queued frame renders once from {latest solved, uiState}.
//    Preview spam (coalesced pointermoves) collapses to one DOM write per frame.
//  · uiState is LOCAL, never in the store (§12 commit-at-release: previews are not
//    undoable state). The sash preview is NOT ui state — it rides the scheduler's
//    dedicated W4 lane (setSashPreview → re-solve → subscribe → render).
//  · ISLANDS ARE SLOT BROKERS (W6 doctrine): the chrome island only yields a slot node;
//    THIS module owns the pane-content lifecycle — it mounts the cell's ACTIVE pane into
//    the slot and swaps content on tab change (unmount old → mount new), never remounting
//    the slot itself.
//  · region(): this module is the SOLE caller (§10.2) — chart cells' DEVICE-px rects,
//    pushed only when the set/geometry actually changed.
//  · The I1 drag-controller is assembled HERE with real providers — fitInput carries
//    doomedCellId (the exact-fit rider), layout()/solveInput() read the LATEST solve
//    (never re-solving), intents minted for the chrome stopPropagation themselves.
//  · §5.5 FROST (P4-integration I1): floats and gutters carry a frost-policy class computed
//    from SETTLED rects only, cached at the layout-change seams (never per preview frame) —
//    see recomputeFrost. The classes are inert until a page injects FROST_CSS at boot.

import type { LayoutModel } from './layout-model.ts';
import type { LayoutState, PaneRecord, LayoutCommand } from './layout-store.ts';
import type { ResizeScheduler } from './resize-scheduler.ts';
import type { SolvedLayout, SolveInput, CellMins } from './layout-solver.ts';
import type { FrameScheduler } from './effect-runtime.ts';
import type { HostAdapter, ApplyState, Mounted } from './reconciler.ts';
import { reconcile, applyOps } from './reconciler.ts';
import type { VChild, VElement, HandlerRef } from './vnode.ts';
import { h } from './vnode.ts';
import { renderCell, renderCompass, renderFloat, renderGutters, grownGutterRect, GUTTER_HIT_PAD, CHROME_BAND_CSS, type LinkChip } from './chrome.ts';
import type { RectCss } from './chrome.ts';
import { frostClassFor, frostModeFor } from './frost-policy.ts';
import type { CompassLayout, DropZone, FitInput } from './drop-compass.ts';
import { compassLayoutOf } from './drop-compass.ts';
import type { DragController } from './drag-controller.ts';
import { createDragController } from './drag-controller.ts';
import type { GestureIntent } from './gesture.ts';
import type { RendererHost } from './renderer-host.ts';
import { leaves, leavesOf } from './split-tree.ts';

export interface PaneMount {
  mount(slot: Element, paneId: string, record: PaneRecord): void;
  unmount(slot: Element, paneId: string): void;
}

/** The L4 preview tee: the SAME controller previews the composer paints, re-published for the
 *  skin wiring (the soft-body rest target follows 'float' rects; 'dock' is informative). A
 *  null rect / a 'none' zone IS the clear — no separate event. Observer-only by contract:
 *  the tee must never dispatch nor mutate layout (it runs mid-preview). */
export type UiPreviewEvent =
  | { readonly kind: 'float'; readonly paneId: string; readonly rect: RectCss | null }
  | { readonly kind: 'dock'; readonly zone: DropZone; readonly fits: boolean };

/** I3: a chrome tab click about to switch panes — emitted at EVENT TIME, BEFORE the
 *  set-active-tab dispatch (the outgoing pane's DOM is still mounted, the §12 gel law).
 *  fromPaneId = the covered (outgoing) pane; cellRect = the cell's SETTLED solved rect;
 *  overLive = isChartPane(incoming) — the sheet may frost the live chart beneath (§5.3). */
export interface TabSwitchEvent {
  readonly cellId: string;
  readonly fromPaneId: string;
  readonly toPaneId: string;
  readonly cellRect: RectCss;
  readonly overLive: boolean;
}

export interface LayoutDomOptions {
  readonly model: LayoutModel;
  readonly scheduler: ResizeScheduler;
  readonly frames: FrameScheduler;
  readonly adapter: HostAdapter<Node>;
  readonly applyState: ApplyState<Node>;
  /** the chart port — null in pure-chrome tests. */
  readonly rendererHost: RendererHost | null;
  readonly dpr: () => number;
  /** initial/fallback container CSS size (the live size rides scheduler.setContainer, T-D). */
  readonly containerCss: { readonly w: number; readonly h: number };
  readonly gutterCss?: number;
  /** per-pane policies (records are content-agnostic — policy is injected). */
  readonly mounts: (record: PaneRecord) => PaneMount;
  readonly titleOf: (paneId: string, record: PaneRecord | null) => string;
  readonly minsOfCell: (cellId: string, state: LayoutState) => CellMins;
  readonly paneMinsOf: (record: PaneRecord | null) => CellMins;
  readonly isChartPane: (record: PaneRecord | null) => boolean;
  readonly mintCellId: () => string;
  /** §13 S4-4b (E) — the pane menu intent, forwarded to the page with the ANCHOR element it was
   *  clicked on (the flyout needs a real node). Absent ⇒ no button, byte-identical chrome. */
  readonly onPaneMenu?: (paneId: string) => void;
  /** §16.2 — largeur de conteneur MINIMALE sous laquelle l'item de menu DISPARAÎT (0 = jamais).
   *  Policy de page : la couche ne connaît pas les breakpoints du produit. */
  readonly paneMenuMinWidth?: number;
  readonly undockSize?: { readonly w: number; readonly h: number };
  /** L4 skin tee — see UiPreviewEvent. Optional: pure-chrome pages omit it. */
  readonly onUiPreview?: (ev: UiPreviewEvent) => void;
  /** I3 tab-gel tee — see TabSwitchEvent (fires BEFORE the dispatch; the dispatch itself is
   *  never withheld). Optional: pure-chrome pages omit it. */
  readonly onTabSwitch?: (e: TabSwitchEvent) => void;
  /** SV4 §13bis « animate-the-rejection » — a REFUSED drop/float answers the hand here (the
   *  model contract stays zero-mutation/zero-notification; the composer is DOM-agnostic, so
   *  the page layer owns the flash). paneId = the pane whose gesture was refused. */
  readonly onRefusal?: (paneId: string) => void;
  /** §5.5/§1 UPGRADE (P4-integration I2b — grade 2a), WIDENED by owner ruling 2026-07-30
   *  (supersedes « sampled only at focus »): may floats sample live content right now? Read
   *  at frost-recompute time (the settled cadence — a governor rung change applies at the
   *  NEXT layout change, by design): true swaps EVERY over-live float's 'baked' verdict to
   *  'backdrop' (CSS sampled glass over the live chart — H4 measured it holds cadence; the
   *  governor is the only gate left, rung ≥ 1 re-bakes them all). The boot wires it to the
   *  skin governor's allowGrade2b; absent ⇒ no upgrade ever. */
  readonly frostUpgrade?: () => boolean;
  /** P5 S2 — the SPATIAL route consult (DESIGN-p5-spatial §7): asked FIRST on every intent
   *  (after the tap policy, whose kinds are disjoint); true CONSUMES it — the sealed
   *  drag-controller never sees the gesture (no dock session mints under a lift). The boot
   *  wires it to the skin's route latch, which runs in the onIntent tee BEFORE this wrap,
   *  so the answer is always fresh. Absent ⇒ byte-identical routing. */
  readonly spatialRoute?: (i: GestureIntent) => boolean;
}

export interface LayoutDom {
  readonly controller: DragController;
  invalidate(): void;
  /** re-push the solve input (call after a dpr change or a container-policy change). */
  refresh(): void;
  /** P6 S5 (§3.8) — the sash band's seam read: the LATEST APPLIED solve's gutter rect (css,
   *  container space — the SOLVER rect, not the ±pad grown hit div) by its stable key
   *  `branchPath.join('/')@seam`, the same key the gesture target carries. During a sash
   *  drag every preview solve updates it, so the skin's per-tick poll rides what the screen
   *  itself is painted from. Null pre-first-solve or for a dead key. */
  gutterRectOf(key: string): RectCss | null;
  /** P6 S6 T5 — the CHART cell whose ISLAND contains the css point (container space):
   *  the spatial host resolver's geometric read (gutterRectOf's sibling off lastSolved).
   *  null = gutter, header band, non-chart cell or empty space. */
  chartCellAtPoint(x: number, y: number): string | null;
  dispose(): void;
}

/** P6 S7 U1 — the link-group CYCLE order (S7-R1): none→g1→g2→g3→g4→none; any LEGACY
 *  non-canonical value (e.g. the S6 asset-string stamps) migrates to g1 on its first cycle
 *  (one-way, by user touch — the legacy value stays a valid sync key until then). Pure. */
export function nextLinkGroup(cur: string | null): string | null {
  if (cur === null) return 'g1';
  if (!/^g[1-4]$/.test(cur)) return 'g1';
  return cur === 'g4' ? null : `g${Number(cur[1]) + 1}`;
}

/** P6 S6 T5 — the PURE point→cell core (chartCellAtPoint's math, node-tested directly):
 *  island = cell rectCss minus the top CHROME band (the same inset syncRegion ships
 *  device-side — a point in the header band belongs to NO island). Solver cells tile
 *  without overlap: first hit wins. Half-open bounds [x, x+w) × [y+band, y+h) so a point
 *  ON a shared edge resolves to exactly one cell. */
export function cellAtPointIn(cells: readonly { id: string; rect: RectCss }[], x: number, y: number): string | null {
  for (const c of cells) {
    if (x >= c.rect.x && x < c.rect.x + c.rect.w && y >= c.rect.y + CHROME_BAND_CSS && y < c.rect.y + c.rect.h) return c.id;
  }
  return null;
}

interface UiState {
  zone: DropZone;
  fits: boolean;
  floatPreview: { paneId: string; rect: RectCss } | null;
}

const NONE: DropZone = { kind: 'none' };

export function createLayoutDom(opts: LayoutDomOptions): LayoutDom {
  const gutterCss = opts.gutterCss ?? 8;
  // ONE pad for the painted gutter band AND its frost judgement (seal I1 p4): a future
  // coarse-pointer widening flows to both by construction — the judged rect can never
  // undershoot the painted backdrop-filter surface (§16 cliff).
  const gutterPad = GUTTER_HIT_PAD;
  let disposed = false;
  let lastSolved: SolvedLayout | null = null;
  let lastComposed: SolveInput | null = null;
  let prev: Mounted | null = null;
  let armed = false;
  let cancelFrame: (() => void) | null = null;
  let lastRegionKey = '';
  const ui: UiState = { zone: NONE, fits: true, floatPreview: null };
  // §5.5 frost classes, cached per SETTLED layout (§5.6 rule 1): recomputed at the two
  // layout-change seams below (solve tick / model commit), NEVER inside render() — the
  // preview frames a drag paints must read the pre-drag decision until commit-at-release.
  let frostFloats: ReadonlyMap<string, string> = new Map();
  let frostGutters: ReadonlyMap<string, string> = new Map();
  // The captured PaneMount (`api`) is the ONLY unmount handle: the pane's record is gone from
  // the store by the time a close triggers unmount (close-pane/close-cell → withoutPaneRecord),
  // so re-resolving recordOf at unmount returns null. Capture at mount, unmount via the capture.
  const cellIslands = new Map<string, { slot: Element; mounted: string | null; api: PaneMount | null }>();
  const floatIslands = new Map<string, { slot: Element; mounted: boolean; api: PaneMount | null }>();

  const ws = () => opts.model.activeWorkspace();
  const state = () => opts.model.state();
  const recordOf = (paneId: string): PaneRecord | null => ws().panes[paneId] ?? null;

  const solveInputOf = (): SolveInput => {
    const s = state();
    return {
      tree: ws().splitTree, containerCss: opts.containerCss, dpr: opts.dpr(), gutterCss,
      minsOf: (cellId) => opts.minsOfCell(cellId, s),
    };
  };

  const invalidate = (): void => {
    if (armed || disposed) return;
    armed = true;
    cancelFrame = opts.frames.queue(() => { cancelFrame = null; render(); });
  };

  // ── §5.5 frost decision (P4-integration I1) ─────────────────────────────────────────────────
  // « live pixels here » = the docked chart cells (solved rects) + the chart-typed floats
  // (store rects) — both feed the sealed frost-policy geometry rule. A float judges every
  // live rect EXCEPT ITSELF (backdrop-filter samples what paints BELOW the element; its own
  // canvas is a child, never its backdrop). Gutters judge their PAINTED rect — the grown hit
  // band overlaps the neighbour cells by GUTTER_HIT_PAD px, and backdrop-filter costs wherever
  // the element paints, covered or not (conservative, geometry-only: paint order is not
  // consulted). Inputs are SETTLED only: a mid-drag float keeps its pre-drag class until the
  // release commits the store rect (§5.6 rule 1).
  const recomputeFrost = (): void => {
    if (lastSolved === null) return;                          // pre-first-solve: keep the empty maps
    const w = ws();
    // STALE-TREE GUARD (seal I1 p2): when the last solve belongs to ANOTHER tree — e.g. right
    // after switch-workspace, before its re-solve lands — matching old cells against the new
    // leaves would collapse chartCells to [] and grant 'backdrop' over live for a frame. Skip:
    // the maps stay consistent with what is still painted; unknown floats resolve to NO frost
    // class for that frame (bare chrome, never the wrong material); the scheduler seam
    // recomputes with the fresh solve immediately after.
    if (lastComposed !== null && lastComposed.tree !== w.splitTree) return;
    const chartCells: RectCss[] = [];
    for (const cell of lastSolved.cells) {
      const leaf = leavesOf(w.splitTree).find((l) => l.id === cell.id);
      if (leaf !== undefined && opts.isChartPane(recordOf(leaf.group.active))) chartCells.push(cell.rectCss);
    }
    const chartFloats = w.floats.filter((f) => opts.isChartPane(recordOf(f.id)));
    const floatMap = new Map<string, string>();
    for (const f of w.floats) {
      const others = chartFloats.filter((c) => c.id !== f.id).map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h }));
      let mode = frostModeFor({ x: f.x, y: f.y, w: f.w, h: f.h }, chartCells, others);
      // §1 upgrade, WIDENED (owner ruling 2026-07-30, supersedes §5.5's « sampled only at
      // focus »): EVERY float over live samples (2a) while the governor allows — the owner
      // wants the glass everywhere, H4 measured backdrop-filter holding cadence over live
      // canvas (single-glass harness; N simultaneous glasses unmeasured — the governor is
      // the guard: rung ≥ 1 re-bakes them all at the next settled recompute). Governor-read
      // at this settled cadence, never per frame.
      // §3.9 N-cell law (S6 seal p4): the overlap test is the UNION of chart cells —
      // frostModeFor's chartCells[] already IS that union, so `baked` here means « over live ».
      // A narrower focused-chart-cell gate was tried in T6 and REGRESSED the minted
      // chart-float — the frozen design's union stands; sampling cost is one backdrop-filter
      // per float regardless of which chart is beneath, and the governor gates globally.
      if (mode === 'baked' && opts.frostUpgrade?.() === true) mode = 'backdrop';
      floatMap.set(f.id, frostClassFor(mode));
    }
    const allChartFloats = chartFloats.map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h }));
    const gutterMap = new Map<string, string>();
    for (const g of compassLayoutOf(lastSolved, opts.dpr()).gutters) {
      const key = `${g.branchPath.join('/')}@${g.seam}`;
      gutterMap.set(key, frostClassFor(frostModeFor(grownGutterRect(g, gutterPad), chartCells, allChartFloats)));
    }
    frostFloats = floatMap;
    frostGutters = gutterMap;
  };

  // ── vtree ───────────────────────────────────────────────────────────────────────────────────
  const stopThen = (cmd: () => LayoutCommand | null): HandlerRef => (ev) => {
    (ev as { cancelBubble?: boolean }).cancelBubble = true;   // intent-level stopPropagation
    const c = cmd();
    if (c !== null) opts.model.dispatch(c);
  };
  // ONE source of truth for the two chrome commands — the delegated CLICK route (reference
  // host, node) and the TAP route (real input, below) must dispatch the same literals.
  const selectCmd = (cellId: string, paneId: string): LayoutCommand =>
    ({ kind: 'set-active-tab', cellId, paneId, scope: { paneIds: [paneId], structural: false } });
  const closeCmd = (paneId: string): LayoutCommand =>
    ({ kind: 'close-pane', paneId, scope: { paneIds: [paneId], structural: true } });

  // P6 S7 U1 — the ONE link-group cycle policy, shared by BOTH routes (delegated click +
  // real-input tap, the I3 close precedent). set-pane-meta is total on linkGroup/alwaysSolid
  // (re-carry) and OMITS contentRef (keeps the record's — the T1 law); RECORDED: a group
  // change is user intent, undo restores it.
  const cycleLinkCmd = (paneId: string): LayoutCommand | null => {
    const rec = recordOf(paneId);
    if (rec === null || !opts.isChartPane(rec)) return null;
    return { kind: 'set-pane-meta', paneId, linkGroup: nextLinkGroup(rec.linkGroup), alwaysSolid: rec.alwaysSolid, scope: { paneIds: [paneId], structural: false } };
  };
  // §13 S4-4b (E) — le seam d'INTENTION du menu de pane. layout-dom ne fait que FORWARDER :
  // la page possède le flyout (elle possède déjà `makeFlyout`), et le chrome reste VDOM-pur.
  // Absent ⇒ aucun bouton rendu, chrome byte-identique.
  // §16.2 (mother spec :643) — SOUS LE BREAKPOINT L'ITEM DISPARAÎT. Le gate est ICI, sur le
  // CÂBLAGE, et non dans le handler : un bouton rendu qui ne fait rien serait focusable,
  // annoncerait `aria-haspopup=menu`… et AVALERAIT le clic d'onglet (il pose `cancelBubble`, et
  // dom-host arrête la remontée ⇒ `onSelect` jamais appelé). Mesuré. Le seuil est une policy de
  // PAGE, pas une constante de la couche ; `containerCss` est LIVE (partagé par référence avec le
  // boot), donc le gate se ré-évalue à chaque rendu, y compris après un resize.
  const paneMenuAllowed = (): boolean => opts.containerCss.w >= (opts.paneMenuMinWidth ?? 0);
  // L'INTENTION NE PORTE QUE L'IDENTITÉ. Ni `currentTarget` (sceau p2, mesuré : dom-host délègue
  // avec UN listener sur la racine, donc `currentTarget` EST la racine — le panneau s'ancrait à
  // (50,753) pour un bouton à (370,212), `#chart-root` portait `aria-haspopup`/`aria-expanded`
  // que le bouton n'annonçait pas, et la fermeture au clic extérieur mourait puisque tout le
  // layout était « dans l'ancre »), ni l'élément touché — la route de TAP n'a AUCUN nœud DOM à
  // offrir. La PAGE résout l'ancre depuis `[data-pane-menu="<paneId>"]` : c'est à cela que
  // l'attribut sert, c'est UNE seule encodage, et cela marche pour les DEUX routes.
  const onPaneMenu = opts.onPaneMenu === undefined ? undefined
    : (paneId: string): HandlerRef => (ev) => {
      (ev as { cancelBubble?: boolean }).cancelBubble = true;   // l'ouverture n'est pas un clic de cellule
      opts.onPaneMenu?.(paneId);
    };

  const linkChipOf = (paneId: string): LinkChip | null => {
    const rec = recordOf(paneId);
    if (rec === null || !opts.isChartPane(rec)) return null;
    return { group: rec.linkGroup, onCycle: stopThen(() => cycleLinkCmd(paneId)) };
  };

  // I3: the ONE tab-select policy, shared by BOTH routes (click + tap). A select of the
  // ALREADY-ACTIVE pane (or of a cell no longer in the tree) is a STRICT no-op — dispatching
  // it anyway would APPLY (the reducer does not short-circuit the same-active case), so
  // undoHistory.record pushed a phantom entry AND wiped the redo stack: a same-tab tap
  // silently destroyed the user's redo (seal I3 p1). Inside: the tab-gel TEE — EVENT TIME,
  // BEFORE the dispatch (the OUTGOING pane's DOM is still mounted: the gel measures it
  // through the sealed capture path; one drain later it is gone). The tee's OWN guards
  // mirror recomputeFrost (no solve yet / stale tree) and never withhold the dispatch.
  // cellRect = the cell's SETTLED solved rect (§5.6 r1); overLive = isChartPane(INCOMING) —
  // the sinking sheet then frosts the redirected live chart beneath it (§5.3).
  const selectPane = (cellId: string, paneId: string): void => {
    const w = ws();
    const leaf = leavesOf(w.splitTree).find((l) => l.id === cellId);
    if (leaf === undefined || leaf.group.active === paneId) return;
    if (opts.onTabSwitch !== undefined && lastSolved !== null
      && (lastComposed === null || lastComposed.tree === w.splitTree)) {
      const cell = lastSolved.cells.find((c) => c.id === cellId);
      if (cell !== undefined) {
        opts.onTabSwitch({ cellId, fromPaneId: leaf.group.active, toPaneId: paneId, cellRect: cell.rectCss, overLive: opts.isChartPane(recordOf(paneId)) });
      }
    }
    opts.model.dispatch(selectCmd(cellId, paneId));
  };
  const onSelect = (cellId: string) => (paneId: string): HandlerRef =>
    stopThen(() => { selectPane(cellId, paneId); return null; });
  const onClose = (paneId: string): HandlerRef =>
    stopThen(() => closeCmd(paneId));

  // SV4 — the ONE float-mint policy, shared by BOTH routes (delegated click + real-input tap,
  // the I3 close precedent): the ⧉ affordance floats a DOCKED single pane, CENTERED on its
  // SETTLED cell at the undock size policy, clamped into the container (the R-C birth law —
  // a small cell must not birth an off-root header), born on top (§6). A REFUSED dispatch
  // (the last-pane rule) answers through onRefusal — §13bis « animate-the-rejection »: the
  // model contract stays zero-mutation/zero-notification, the presentation layer speaks.
  const floatCmd = (paneId: string): LayoutCommand | null => {
    const w = ws();
    const leaf = leavesOf(w.splitTree).find((l) => l.group.active === paneId);
    const cell = leaf === undefined ? undefined : lastSolved?.cells.find((c) => c.id === leaf.id);
    if (cell === undefined) return null;
    const size = opts.undockSize ?? { w: 320, h: 240 };
    const r = cell.rectCss;
    const rect = {
      x: Math.min(Math.max(0, r.x + (r.w - size.w) / 2), Math.max(0, opts.containerCss.w - size.w)),
      y: Math.min(Math.max(0, r.y + (r.h - size.h) / 2), Math.max(0, opts.containerCss.h - CHROME_BAND_CSS)),
      w: size.w, h: size.h,
    };
    return {
      kind: 'float-pane', paneId, rect, z: opts.model.topZ() + 1, pinned: false, paneRecord: null, index: null,
      ...(opts.model.home === 'root' ? {} : { home: opts.model.home }),
      scope: { paneIds: [paneId], structural: true },
    };
  };
  const floatPane = (paneId: string): void => {
    const c = floatCmd(paneId);
    if (c === null || !opts.model.dispatch(c)) opts.onRefusal?.(paneId);
  };
  const onFloat = (paneId: string): HandlerRef =>
    stopThen(() => { floatPane(paneId); return null; });

  // I3 (reachability seal): on REAL input the pointer-adapter CAPTURES chrome pointerdowns on
  // the root, so the browser's synthesized click retargets to #chart-root and the delegated
  // click routes above are DEAD for gesture anchors — the TAP intent is the pointer truth
  // (down + sub-slop up, target from hitTargetOf). Route it through the SAME policy the click
  // handlers mint: a × press (closeHit rider) closes its pane; a tab tap selects — tee at
  // EVENT TIME (outgoing DOM still mounted), then the dispatch. Header taps without closeHit
  // stay inert (focus is the page's pointer-down concern, chart-boot's click-to-focus).
  const tapIntent = (i: GestureIntent): void => {
    if (i.kind !== 'tap') return;
    const t = i.target;
    if ((t.kind === 'pane-header' || t.kind === 'tab') && t.linkHit === true) {
      const c = cycleLinkCmd(t.paneId);               // U1 + rider #1: the chip tap cycles (non-chart → null → inert);
      if (c !== null) opts.model.dispatch(c);        // a TAB chip tap never selects — the return cuts the select route
      return;
    }
    if ((t.kind === 'tab' || t.kind === 'pane-header') && t.closeHit === true) {
      opts.model.dispatch(closeCmd(t.paneId));
      return;
    }
    // §13 S4-4b : le bras de TAP du menu (le précédent closeHit/linkHit). C'est LUI la route de
    // VRAIE ENTRÉE : la route déléguée par clic est morte sous le pointer-capture de la racine
    // (I3). Le `return` coupe la sélection — un tap sur le ⋯ d'un onglet de FOND ne doit pas
    // l'ACTIVER au passage (mesuré au sceau p2). L'ancre est résolue depuis l'élément TOUCHÉ.
    if ((t.kind === 'tab' || t.kind === 'pane-header') && t.menuHit === true) {
      if (onPaneMenu !== undefined && paneMenuAllowed()) opts.onPaneMenu?.(t.paneId);
      return;
    }
    if (t.kind === 'pane-header' && t.floatHit === true) {   // SV4 rider #2 — ⧉ floats the pane
      floatPane(t.paneId);
      return;
    }
    if (t.kind === 'tab') selectPane(t.cellId, t.paneId);
  };

  const buildTree = (solved: SolvedLayout, layout: CompassLayout): VElement => {
    const w = ws();
    const children: VChild[] = [renderGutters({ gutters: layout.gutters, hitPadPx: gutterPad, frostOf: (key) => frostGutters.get(key) })];
    for (const cell of solved.cells) {
      const leaf = leavesOf(w.splitTree).find((l) => l.id === cell.id);
      if (leaf === undefined) continue;                       // solved of a stale tree tick
      children.push(renderCell({
        cellId: cell.id, rect: cell.rectCss, group: leaf.group,
        titleOf: (id) => opts.titleOf(id, recordOf(id)),
        // P6 S5 C6 (§3.2): the ACTIVE pane decides — a chartView cell goes transparent so the
        // scene canvas below shows through; a tab switch re-renders and re-judges (syncIslands
        // remounts on the same commit, so the class and the content flip together).
        chart: opts.isChartPane(recordOf(leaf.group.active)),
        focusedPane: w.focused,
        onSelect: onSelect(cell.id), onClose, linkChipOf, onFloat,
        ...(onPaneMenu !== undefined && paneMenuAllowed() ? { onPaneMenu } : {}),
        mountContent: (slot) => { cellIslands.set(cell.id, { slot: slot as Element, mounted: null, api: null }); },
        unmountContent: () => {
          const e = cellIslands.get(cell.id);
          if (e !== undefined && e.mounted !== null && e.api !== null) e.api.unmount(e.slot, e.mounted);
          cellIslands.delete(cell.id);
        },
      }));
    }
    // Floats paint at their §5.6 BAND RANK, never the raw store z: `set-float-z` mints
    // topZ()+1 forever upward, and a raw z would eventually climb past the compass/skin
    // bands (Z40+) in this ONE stacking context. The sort order IS the truth; the inline
    // z-index encodes it bounded: 30 + rank ≤ 39 for any sane float count.
    const sortedFloats = [...w.floats].sort((a, b) => a.z - b.z);
    for (let fi = 0; fi < sortedFloats.length; fi++) {
      const f = sortedFloats[fi]!;
      const rect = ui.floatPreview !== null && ui.floatPreview.paneId === f.id
        ? ui.floatPreview.rect
        : { x: f.x, y: f.y, w: f.w, h: f.h };
      const frostClass = frostFloats.get(f.id);
      children.push(renderFloat({
        paneId: f.id, rect, z: 30 + fi, focused: w.focused === f.id,
        ...(frostClass !== undefined ? { frostClass } : {}),
        titleOf: (id) => opts.titleOf(id, recordOf(id)), onClose, linkChipOf,
        ...(onPaneMenu !== undefined && paneMenuAllowed() ? { onPaneMenu } : {}),
        mountContent: (slot) => { floatIslands.set(f.id, { slot: slot as Element, mounted: false, api: null }); },
        unmountContent: () => {
          const e = floatIslands.get(f.id);
          if (e !== undefined && e.mounted && e.api !== null) e.api.unmount(e.slot, f.id);
          floatIslands.delete(f.id);
        },
      }));
    }
    if (ui.zone.kind !== 'none') {
      const cellRect = ui.zone.kind === 'split' || ui.zone.kind === 'tab'
        ? layout.cells.find((c) => c.id === (ui.zone as { cellId: string }).cellId)?.rect
        : undefined;
      const gutterRect = ui.zone.kind === 'gutter'
        ? layout.gutters.find((g) => `${g.branchPath.join('/')}@${g.seam}` === `${(ui.zone as { branchPath: readonly number[] }).branchPath.join('/')}@${(ui.zone as { seam: number }).seam}`)?.rect
        : undefined;
      const compass = renderCompass({ zone: ui.zone, containerCss: layout.containerCss, fits: ui.fits, ...(cellRect !== undefined ? { cellRect } : {}), ...(gutterRect !== undefined ? { gutterRect } : {}) });
      if (compass !== null) children.push(compass);
    }
    return h('div', { attrs: { class: 'lm-root', style: 'position:relative;width:100%;height:100%;overflow:hidden' } }, ...children);
  };

  // ── content lifecycle (the slot-broker doctrine) ────────────────────────────────────────────
  const syncIslands = (): void => {
    const w = ws();
    for (const [cellId, entry] of cellIslands) {
      const leaf = leavesOf(w.splitTree).find((l) => l.id === cellId);
      const active = leaf?.group.active ?? null;
      if (entry.mounted === active) continue;
      if (entry.mounted !== null && entry.api !== null) { entry.api.unmount(entry.slot, entry.mounted); entry.api = null; }
      if (active !== null) {
        const rec = recordOf(active);
        if (rec !== null) { const api = opts.mounts(rec); api.mount(entry.slot, active, rec); entry.api = api; }
      }
      entry.mounted = active;
    }
    for (const [paneId, entry] of floatIslands) {
      if (entry.mounted) continue;
      const rec = recordOf(paneId);
      if (rec !== null) { const api = opts.mounts(rec); api.mount(entry.slot, paneId, rec); entry.api = api; entry.mounted = true; }
    }
  };

  const syncRegion = (solved: SolvedLayout): void => {
    if (opts.rendererHost === null) return;
    const w = ws();
    // P6 S5 C6: the region rect is the ISLAND (cell minus the 24-css chrome band — header and
    // tabbar are the same height), NOT the full cell: the chart app sizes its frames to the
    // island, so the scene canvas box and the per-cell worker regions must be island-exact —
    // at N=1 the elevated canvas is then the LEGACY in-island canvas box to the pixel (no
    // stretch, no 24 px candle/SVG shear). Rounded once, still solver-int law.
    const band = Math.round(CHROME_BAND_CSS * opts.dpr());
    const cells = solved.cells
      .filter((c) => {
        const leaf = leavesOf(w.splitTree).find((l) => l.id === c.id);
        return leaf !== undefined && opts.isChartPane(recordOf(leaf.group.active));
      })
      .map((c) => ({ id: c.id, rect: { x: c.rectDev.x, y: c.rectDev.y + band, w: c.rectDev.w, h: Math.max(1, c.rectDev.h - band) } }));
    const key = JSON.stringify(cells);
    if (key === lastRegionKey) return;
    lastRegionKey = key;
    opts.rendererHost.region(cells.length > 0 ? cells : null);
  };

  const render = (): void => {
    armed = false;
    if (disposed || lastSolved === null) return;
    const layout = compassLayoutOf(lastSolved, opts.dpr());
    const tree = buildTree(lastSolved, layout);
    const r = reconcile(prev, tree);
    applyOps(r.ops, opts.adapter, opts.applyState);
    prev = r.mounted;
    syncIslands();
    syncRegion(lastSolved);
  };

  // ── providers → the I1 controller ───────────────────────────────────────────────────────────
  const doomedOf = (paneId: string): string | null => {
    const leaf = leavesOf(ws().splitTree).find((l) => l.group.members.includes(paneId));
    return leaf !== undefined && leaf.group.members.length === 1 ? leaf.id : null;
  };

  const controller = createDragController({
    dispatch: (cmd) => opts.model.dispatch(cmd),
    layout: () => compassLayoutOf(mustSolved(), opts.dpr()),
    fitInput: (paneId): FitInput => {
      const s = state();
      return {
        tree: ws().splitTree, containerCss: opts.containerCss, gutterCss,
        minsOf: (cellId) => opts.minsOfCell(cellId, s),
        paneMins: opts.paneMinsOf(recordOf(paneId)),
        doomedCellId: doomedOf(paneId),
      };
    },
    mintCellId: opts.mintCellId,
    topZ: () => opts.model.topZ(),
    home: opts.model.home,      // S4-4b : l'undock reste dans la surface qui le porte
    // §6 raise-at-grab: model-minted, record:false — a raise is presentation, not structure
    // (§12 one-undo-per-gesture stays intact; §13bis's undoable list never had z-raises).
    bringToFront: (paneId) => {
      const c = opts.model.bringToFrontCommand(paneId);
      if (c !== null) opts.model.dispatch(c, { record: false });
    },

    floatRectOf: (paneId) => {
      const f = ws().floats.find((x) => x.id === paneId);
      return f !== undefined ? { x: f.x, y: f.y, w: f.w, h: f.h } : null;
    },
    solveInput: () => lastComposed ?? solveInputOf(),
    resizeConstraintsOf: (paneId) => ({
      minW: opts.paneMinsOf(recordOf(paneId)).minW,
      minH: opts.paneMinsOf(recordOf(paneId)).minH,
      bounds: { x: 0, y: 0, w: opts.containerCss.w, h: opts.containerCss.h },
    }),
    onDockPreview: (zone, _ghost, fits) => { ui.zone = zone; ui.fits = fits; invalidate(); opts.onUiPreview?.({ kind: 'dock', zone, fits }); },
    onFloatPreview: (paneId, rect) => { ui.floatPreview = rect === null ? null : { paneId, rect }; invalidate(); opts.onUiPreview?.({ kind: 'float', paneId, rect }); },
    onSashPreview: (tree) => opts.scheduler.setSashPreview(tree),
    ...(opts.undockSize !== undefined ? { undockSize: opts.undockSize } : {}),
    onRefused: (paneId) => opts.onRefusal?.(paneId),   // SV4 — same §13bis channel as the ⧉ refusal
  });

  const mustSolved = (): SolvedLayout => {
    if (lastSolved === null) throw new Error('layout-dom: no solve yet (boot must flush the scheduler first)');
    return lastSolved;
  };

  // ── wiring ──────────────────────────────────────────────────────────────────────────────────
  const unsubSched = opts.scheduler.subscribe((solved, composed) => {
    lastSolved = solved; lastComposed = composed;
    recomputeFrost();                                         // fresh cells (dock/undock/sash settle)
    invalidate();
  });
  const unsubModel = opts.model.subscribe(() => {
    opts.scheduler.setInput(solveInputOf());
    recomputeFrost();                                         // fresh floats (move/close commit) over the last solve
    invalidate();                                             // floats/z/focus change without a re-solve
  });
  opts.scheduler.setInput(solveInputOf());

  return {
    // the tap policy tees BEFORE the sealed controller consumes the intent (which ignores
    // taps — drag kinds only); the P5 spatial consult runs NEXT (disjoint kinds: taps never
    // lift) and a true CONSUMES the intent; every other intent passes through untouched.
    controller: { ...controller, intent: (i) => { tapIntent(i); if (opts.spatialRoute !== undefined && opts.spatialRoute(i)) return true; return controller.intent(i); } },
    invalidate,
    refresh() { opts.scheduler.setInput(solveInputOf()); },
    gutterRectOf(key) {
      if (lastSolved === null) return null;
      const g = lastSolved.gutters.find((x) => `${x.branchPath.join('/')}@${x.seam}` === key);
      return g !== undefined ? g.rectCss : null;
    },
    chartCellAtPoint(x, y) {
      if (lastSolved === null) return null;
      const w = ws();
      const list: { id: string; rect: RectCss }[] = [];
      for (const cell of lastSolved.cells) {
        const leaf = leavesOf(w.splitTree).find((l) => l.id === cell.id);
        if (leaf !== undefined && opts.isChartPane(recordOf(leaf.group.active))) list.push({ id: cell.id, rect: cell.rectCss });
      }
      return cellAtPointIn(list, x, y);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubModel(); unsubSched();
      if (cancelFrame !== null) cancelFrame();
      controller.dispose();
      const r = reconcile(prev, null);                        // unmounts every island → content unmounts
      applyOps(r.ops, opts.adapter, opts.applyState);
      prev = null;
      if (opts.rendererHost !== null) opts.rendererHost.region(null);
    },
  };
}
