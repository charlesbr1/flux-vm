// src/layout/drag-controller.ts — the PURE drag assembler (P-LM palier 2b · I1, spec §12).
//
// The one place gesture intents become layout commands. Consumes W1 GestureIntents and
// drives W2 compass / W3 resize / W5-style minting / the T11 model — still ZERO DOM: every
// coordinate is CSS px, every dependency injected, fully node-testable. The DOM adapter (I2)
// only translates events and renders previews.
//
// Contract decisions this module pins:
//  · COMMIT-AT-RELEASE, ONE UNDO ENTRY PER GESTURE (§12): moves/resizes/sash-drags stream
//    PREVIEWS through injected callbacks and dispatch exactly ONE command at drop. A refused
//    dispatch (stale geometry, self-drop) is a clean cancel — layout-model.dispatch() returns
//    false, never throws (the graved wiring note).
//  · THE THROW LANDING RESOLVES PURE (graved note): drop.landX/landY go through
//    resolveDropZone — NEVER compass.update — hysteresis must not apply to a discontinuous
//    landing point; the hovered preview and the committed target can legitimately differ.
//  · SESSION KINDS: 'move'/'tab' → compass session (dock/undock; drop on 'none' = float at
//    the pointer, §12 freeform); 'sash' → latched W3 SashSession streaming
//    scheduler-preview trees (axis-projected delta); 'resize' → latched float rect +
//    applyHandleDrag previews, one move-float at drop.
//  · GHOST GATING RIDES EVERY PREVIEW: onDockPreview(zone, ghostTree|null, fits) — the
//    chrome greys via fits (§10.1); a drop on a !fits zone cancels (never commits).
//  · The controller owns ZERO geometry: providers return the SETTLED CompassLayout and the
//    FitInput (single source: the solved store state, W2 doctrine). KNOWN CONSERVATIVE
//    APPROXIMATION (P2 review, LOW): for a DOCKED pane's move, fit.tree still contains the
//    single-member source cell that the commit will close — wouldFit can over-grey (refuse a
//    drop that would fit post-close), never the reverse. ⚠ Exact fit is an I2 DESIGN item,
//    NOT a naive pre-detach: closeLeaf on fit.tree desaligns gutter-zone branchPaths (they
//    reference the CURRENT tree) — it needs post-commit simulation or a W2 wouldFit
//    extension closing the source AFTER zone mapping (see the handoff).
//  · UNDOCK RECT: dropping a docked pane on 'none' floats it CENTERED on the pointer with
//    the size injected by opts.undockSize (policy, not geometry — default 320×240), and it is
//    BORN ON TOP: z = topZ() + 1 (§6 bring-to-front — the reducer takes z verbatim, so the
//    controller must mint above; a hardcoded floor buries the new float under existing ones).
//  · ZERO GESTURE = ZERO UNDO ENTRY: a release that changes nothing (resize back to the start
//    rect, sash delta 0, float dropped exactly where it was) commits NOTHING — §12's "one
//    undo entry per gesture" is an upper bound, not a quota.

import type { DropZone, CompassLayout, FitInput } from './drop-compass.ts';
import {
  createDropCompass, resolveDropZone, wouldFit, ghostTreeForDrop, commandForDrop,
} from './drop-compass.ts';
import type { GestureIntent, GesturePointerType, ResizeHandleId } from './gesture.ts';
import { CHROME_BAND_CSS } from './chrome.ts';
import type { SashSession } from './resize-controller.ts';
import { applyHandleDrag, branchWeightsAt, createSashSession } from './resize-controller.ts';
import type { SolveInput } from './layout-solver.ts';
import type { LayoutCommand } from './layout-store.ts';
import type { SplitTree } from './split-tree.ts';

export interface Rect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

export interface DragControllerOptions {
  /** dispatch seam — layout-model.dispatch (returns applied, never throws). */
  readonly dispatch: (cmd: LayoutCommand) => boolean;
  /** SETTLED geometry (solved store state) — re-read at every step, never cached here. */
  readonly layout: () => CompassLayout;
  /** ghost-gate input for the CURRENT tree (gutterCss/minsOf/containerCss included). */
  readonly fitInput: (paneId: string) => FitInput;
  /** the §12bis dispatch-time mint. */
  readonly mintCellId: () => string;
  /** §13 S4-4b — the SURFACE this controller drives ('root' or a ctxId). The undock mints a
   *  `float-pane`, and WITHOUT the rider that command is the sealed S4-2 REPATRIATION path: a
   *  cell-to-float drag inside a satellite would send the pane back to the MAIN window. The dock
   *  verbs need no rider — they address a CELL, which already names its surface. */
  readonly home?: string;
  /** current top float z (model.topZ) — an undock is born at topZ()+1 (§6). */
  readonly topZ: () => number;
  /** §6 bring-to-front at grab — invoked BEFORE a move/resize session opens on a FLOAT, so
   *  the grabbed pane paints above its siblings for the whole gesture (the layout-model
   *  header's « the grab path dispatches it before the drag starts »). The callback carries
   *  the WHOLE policy (mint + record decision) at the model side — the controller never
   *  learns z rules (anti-drift, layout-model §12bis), and §12's « one undo entry per
   *  gesture » stays intact because a raise is PRESENTATION, not structure (dispatched
   *  record:false by the wiring — no undo entry, matching §13bis's undoable list). */
  readonly bringToFront?: (paneId: string) => void;
  /** current placement lookups (from the model). */
  readonly floatRectOf: (paneId: string) => Rect | null;
  readonly solveInput: () => SolveInput;
  /** float resize constraints (mins from the pane's contribution, bounds = container). */
  readonly resizeConstraintsOf: (paneId: string) => { minW: number; minH: number; bounds: Rect };
  /** previews (chrome/scheduler seams) — called with null/none to CLEAR. */
  readonly onDockPreview: (zone: DropZone, ghost: SplitTree | null, fits: boolean) => void;
  readonly onFloatPreview: (paneId: string, rect: Rect | null) => void;
  readonly onSashPreview: (tree: SplitTree | null) => void;
  readonly undockSize?: { readonly w: number; readonly h: number };
  /** SV4 §13bis — a REFUSED drop dispatch (last-pane rule, stale geometry) answers the hand:
   *  the model contract is zero-mutation/zero-notification on refusal, so without this seam
   *  the gesture ends in silence (the exact « aucun retour visuel » symptom). */
  readonly onRefused?: (paneId: string) => void;
}

type Session =
  | { readonly kind: 'dock'; readonly paneId: string; readonly pointerType: GesturePointerType;
      readonly compass: ReturnType<typeof createDropCompass>; readonly fromFloat: Rect | null;
      /** grip offset inside the ORIGINAL float rect (pointer₀ − rect₀.pos) — the float-move
       *  preview AND its zone-none commit are OFFSET-PRESERVING: the pane stays held where it
       *  was gripped (a pointer-CENTERED rect teleports the float by up to w/2 on the first
       *  move and re-centers it on a 5 px micro-drag — and the L4 skin pins its ring at the
       *  grip, so a centered rect would bend the band by the same gap for the whole drag).
       *  0/0 when fromFloat is null (an undock BIRTH has no original grip — it centers). */
      readonly grabDx: number; readonly grabDy: number }
  | { readonly kind: 'sash'; readonly session: SashSession; readonly axis: 'row' | 'column';
      readonly x0: number; readonly y0: number }
  | { readonly kind: 'resize'; readonly paneId: string; readonly handle: ResizeHandleId;
      readonly startRect: Rect; last: Rect };

const NONE: DropZone = { kind: 'none' };

const sameRect = (a: Rect, b: Rect): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

const sameWeights = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((v, k) => v === b[k]);

export interface DragController {
  /** feed W1 intents; returns true when the intent was consumed by an active session. */
  intent(i: GestureIntent): boolean;
  active(): boolean;
  dispose(): void;
}

export function createDragController(opts: DragControllerOptions): DragController {
  let session: Session | null = null;

  const clearPreviews = (): void => {
    if (session === null) return;
    if (session.kind === 'dock') {
      opts.onDockPreview(NONE, null, true);
      if (session.fromFloat !== null) opts.onFloatPreview(session.paneId, null);
    } else if (session.kind === 'sash') opts.onSashPreview(null);
    else opts.onFloatPreview(session.paneId, null);
  };

  const end = (): void => { clearPreviews(); session = null; };

  const startDock = (paneId: string, pointerType: GesturePointerType, x0: number, y0: number): void => {
    const fromFloat = opts.floatRectOf(paneId);
    if (fromFloat !== null) opts.bringToFront?.(paneId);   // §6 — raise before the session opens
    session = {
      kind: 'dock', paneId, pointerType,
      compass: createDropCompass({ pointerType }),
      fromFloat,
      grabDx: fromFloat !== null ? x0 - fromFloat.x : 0,
      grabDy: fromFloat !== null ? y0 - fromFloat.y : 0,
    };
  };

  const dockPreview = (x: number, y: number): void => {
    if (session === null || session.kind !== 'dock') return;
    const layout = opts.layout();
    const zone = session.compass.update({ x, y }, layout);
    const fit = opts.fitInput(session.paneId);
    const fits = zone.kind === 'none' ? true : wouldFit(zone, fit);
    const ghost = ghostTreeForDrop(zone, fit.tree, '__preview__');
    opts.onDockPreview(zone, ghost, fits);
    if (session.fromFloat !== null) {
      // freeform follow, OFFSET-PRESERVING: the float stays held where it was gripped.
      const { w, h } = session.fromFloat;
      opts.onFloatPreview(session.paneId, { x: x - session.grabDx, y: y - session.grabDy, w, h });
    }
  };

  const dropDock = (landX: number, landY: number): void => {
    if (session === null || session.kind !== 'dock') return;
    const { paneId, fromFloat } = session;
    const layout = opts.layout();
    // GRAVED NOTE: pure resolution at the landing point — no hysteresis on a throw.
    const zone = resolveDropZone({ x: landX, y: landY }, layout, { pointerType: session.pointerType });
    const fit = opts.fitInput(paneId);
    if (zone.kind === 'none') {
      const size = fromFloat ?? { w: opts.undockSize?.w ?? 320, h: opts.undockSize?.h ?? 240, x: 0, y: 0 };
      // The commit mirrors the preview's convention: offset-preserving for a MOVED float
      // (land − grip — a centered commit would re-center the pane on a 5 px micro-drag),
      // pointer-centered for an undock BIRTH (no original grip exists).
      // P6 S6 T6 — the R-C BIRTH-CLAMP (owner ruling): a pointer-centered birth near a root
      // edge can put the header out of reach ((−147,−107) in the S5 probe — the float is then
      // ungrabbable). ONLY the birth clamps — its header band must sit fully inside the root;
      // moved-float drops keep their offset verbatim (the ruling's exact boundary).
      const clampBirth = (r: Rect): Rect => ({
        x: Math.min(Math.max(0, r.x), Math.max(0, fit.containerCss.w - r.w)),
        y: Math.min(Math.max(0, r.y), Math.max(0, fit.containerCss.h - CHROME_BAND_CSS)),
        w: r.w, h: r.h,
      });
      // R-C AMENDED (owner ruling 2026-07-30): a MOVED float keeps its offset verbatim
      // EXCEPT where the header band would leave the root — then ONLY the offending axis
      // clamps, to the MINIMAL reachable pose (a CHROME_BAND_CSS-square grabbable corner —
      // the one constant already naming the band; no new magic number). The original
      // boundary (« ONLY the birth clamps ») left one escape open: a drop past the
      // TOP/LEFT edge under the root's overflow:hidden buried the header — the float was
      // unrecoverable (keyboard undo is not wired). Interior drops stay byte-identical.
      const clampMoveReach = (r: Rect): Rect => ({
        x: Math.min(Math.max(r.x, CHROME_BAND_CSS - r.w), Math.max(CHROME_BAND_CSS - r.w, fit.containerCss.w - CHROME_BAND_CSS)),
        y: Math.min(Math.max(0, r.y), Math.max(0, fit.containerCss.h - CHROME_BAND_CSS)),
        w: r.w, h: r.h,
      });
      const rect: Rect = fromFloat !== null
        ? clampMoveReach({ x: landX - session.grabDx, y: landY - session.grabDy, w: size.w, h: size.h })
        : clampBirth({ x: landX - size.w / 2, y: landY - size.h / 2, w: size.w, h: size.h });
      if (fromFloat !== null && sameRect(rect, fromFloat)) { end(); return; }   // zero-move drop
      const cmd: LayoutCommand = fromFloat !== null
        ? { kind: 'move-float', paneId, rect, scope: { paneIds: [paneId], structural: false } }
        : { kind: 'float-pane', paneId, rect, z: opts.topZ() + 1, pinned: false, paneRecord: null, index: null, ...(opts.home !== undefined && opts.home !== 'root' ? { home: opts.home } : {}), scope: { paneIds: [paneId], structural: true } };
      if (!opts.dispatch(cmd)) opts.onRefused?.(paneId);   // refused = clean no-op (model contract) + the §13bis answer
      end();
      return;
    }
    if (!wouldFit(zone, fit)) { end(); return; }     // §10.1: a greyed zone never commits
    const cmd = commandForDrop(zone, { paneId, paneRecord: null, newCellId: opts.mintCellId(), tree: fit.tree });
    // dock refusals stay SILENT (sealed law: self-drop §8 is a benign no-op — the T5
    // blur-commit routes through here too, and a shake on a window blur would be noise);
    // the §13bis answer speaks only for the zone-none branch above, where the refusal
    // contradicts an intentional gesture (the last-pane rule).
    if (cmd !== null) opts.dispatch(cmd);
    end();
  };

  return {
    intent(i) {
      switch (i.kind) {
        case 'drag-start': {
          if (session !== null) end();               // defensive: a new gesture supersedes
          if (i.session === 'move' || i.session === 'tab') {
            const paneId = i.target.kind === 'pane-header' || i.target.kind === 'tab' ? i.target.paneId : null;
            if (paneId === null) return false;
            startDock(paneId, i.pointerType, i.x0, i.y0);
            dockPreview(i.x0, i.y0);
            return true;
          }
          if (i.session === 'sash') {
            const gutter = opts.layout().gutters.find((g) => i.target.kind === 'sash' && `${g.branchPath.join('/')}@${g.seam}` === i.target.gutterKey)
              ?? null;
            if (gutter === null) return false;
            session = {
              kind: 'sash', axis: gutter.axis, x0: i.x0, y0: i.y0,
              // ★ sceau p5 — LA SURFACE, comme à l'undock (:176). Ce contrôleur POSSÉDAIT déjà
              // `opts.home` depuis 4a et le threadait au `float-pane` de l'undock, mais pas ici :
              // l'asymétrie tenait dans un SEUL fichier, entre deux sites du même geste. Sans lui,
              // tirer un sash dans une fenêtre secondaire redimensionnait la PRINCIPALE.
              session: createSashSession({ input: opts.solveInput(), branchPath: gutter.branchPath, seam: gutter.seam, home: opts.home ?? 'root' }),
            };
            return true;
          }
          if (i.session === 'resize' && i.target.kind === 'handle') {
            const startRect = opts.floatRectOf(i.target.paneId);
            if (startRect === null) return false;
            opts.bringToFront?.(i.target.paneId);    // §6 — a handle grab raises like a header grab
            session = { kind: 'resize', paneId: i.target.paneId, handle: i.target.handle, startRect, last: startRect };
            return true;
          }
          return false;
        }
        case 'drag-move': {
          if (session === null) return false;
          if (session.kind === 'dock') { dockPreview(i.x, i.y); return true; }
          if (session.kind === 'sash') {
            const delta = session.axis === 'row' ? i.dx : i.dy;   // row branch ⇒ vertical bar ⇒ horizontal drag
            opts.onSashPreview(session.session.previewTree(delta));
            return true;
          }
          const rect = applyHandleDrag(session.startRect, session.handle, i.dx, i.dy, opts.resizeConstraintsOf(session.paneId));
          session.last = rect;
          opts.onFloatPreview(session.paneId, rect);
          return true;
        }
        case 'drop': {
          if (session === null) return false;
          if (session.kind === 'dock') { dropDock(i.landX, i.landY); return true; }
          if (session.kind === 'sash') {
            // The commit uses the CUMULATIVE pointer delta (release − anchor), never the
            // throw landing — a splitter is a constrained 1-D control, inertia is off (§9).
            // Guard on the RESULT, not the input: a CLAMPED drag (delta≠0 against a min
            // butée) yields the latched weights unchanged — set-branch-weights always
            // applies, so an input guard would mint a ghost undo entry (P2 finding).
            const delta = session.axis === 'row' ? i.x - session.x0 : i.y - session.y0;
            const s = session.session;
            const changed = !sameWeights(
              branchWeightsAt(s.previewTree(delta), s.branchPath),
              branchWeightsAt(s.previewTree(0), s.branchPath),
            );
            if (changed) opts.dispatch(s.commitCommand(delta));
            end();
            return true;
          }
          const { paneId, startRect, last } = session;
          if (!sameRect(last, startRect)) {
            opts.dispatch({ kind: 'move-float', paneId, rect: last, scope: { paneIds: [paneId], structural: false } });
          }
          end();
          return true;
        }
        case 'cancel': {
          if (session === null) return false;
          end();
          return true;
        }
        default:
          return false;                              // tap / long-press / drag kinds unused here
      }
    },
    active: () => session !== null,
    dispose() { end(); },
  };
}
