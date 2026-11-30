// src/layout/layout-model.ts — the reactive in-memory model over the pure store (P-LM
// wave 1 · T1).
//
// DESIGN-liquid-layout-engine §4 (« layout-model vs layout-store — frontière nette ») + §6
// (z-order pile, focus-follows-click, bring-to-front au grab, RETOUR de focus à la fermeture —
// the zone-editor returnFocus generalized): the STORE is the pure reducer; the MODEL is the
// single live state the reactive loop reads, the notifier, and the DISPATCH-SIDE POLICY desk
// (z minting, focus memory, undo wiring). « Une transition d'UI = une commande sur le store →
// modèle muté → rendu » — this module is that arrow.
//
// Contract decisions this module pins:
//  · ONE LayoutState reference, never a copy: dispatch() runs tryApplyCommand — APPLIED ⇒ the
//    reference swaps and subscribers are notified ONCE with the final state; REFUSED ⇒ zero
//    mutation, zero notification (the §13bis animate-the-rejection UX belongs to the gesture
//    layer). Subscribers are pure views (the statechart notification doctrine).
//  · Z-ORDER IS DERIVED, MINTED AT DISPATCH: floats render in ascending-z order (stable —
//    array order breaks ties); `bringToFrontCommand` mints `set-float-z(maxZ + 1)` (§12bis:
//    policy at dispatch, the reducer stays pure) and returns null when the pane already sits
//    on top — the grab path dispatches it before the drag starts (§6).
//  · FOCUS MEMORY lives HERE, not in the schema: `focused` (durable, §14) is the store's; the
//    RETURN pile (who gets focus back when the focused pane closes) is transient UI memory —
//    a capped stack updated on every applied dispatch, filtered against still-existing panes
//    at read time. `closeWithFocusReturnCommand` mints the atomic batch
//    [close-pane, set-focused(return target)] so undo restores BOTH in one step.
//  · UNDO IS WIRED, NOT REIMPLEMENTED: the model owns a per-actor UndoHistory (§13bis);
//    a user-gesture dispatch records its inverse ONLY AFTER the apply succeeds (computed on
//    the pre-mutation reference) — a refused dispatch touches neither stack, so no phantom
//    ever reaches the redo lane and dispatch() never throws on a §13bis-style stale command.
//    undo()/redo() re-dispatch the returned command WITHOUT recording.
//  · I-LM3: the model is inert between dispatches — no timer, no rAF, no polling; it costs
//    exactly its one state reference at rest.

import type { FloatPlacement, LayoutCommand, LayoutState, WorkspaceState, WindowSurface } from './layout-store.ts';
import { createUndoHistory, locatePane, paneScope, tryApplyCommand, surfaceOf } from './layout-store.ts';

const FOCUS_MEMORY_CAP = 32;

// ── Dérivations PURES sur WorkspaceState (P7 ancre, étape 4) ────────────────────────────────
// Extraites pour que le hub-model (createHubLayoutModel) consomme EXACTEMENT la même vérité
// que le modèle local — jamais deux implémentations de bringToFront/topZ (anti-dérive).
// Le modèle local ci-dessous DÉLÈGUE à ces fonctions ; comportement byte-identique.

/** floats in RENDER order: ascending z, stable (array order breaks ties, sort spec-stable). */
export const floatsByZOf = (ws: WindowSurface): readonly FloatPlacement[] =>
  [...ws.floats].sort((a, b) => a.z - b.z);

export const topZOf = (ws: WindowSurface): number => {
  let top = 0;
  for (const f of ws.floats) if (f.z > top) top = f.z;
  return top;
};

/** mint the §6 bring-to-front — null when not a float or already top (stable-order aware). */
export const bringToFrontCommandOf = (ws: WindowSurface, paneId: string): LayoutCommand | null => {
  const floats = ws.floats;
  const me = floats.find((f) => f.id === paneId);
  if (!me) return null;
  let top = me;
  for (const f of floats) {
    if (f.z > top.z || (f.z === top.z && f !== me && floats.indexOf(f) > floats.indexOf(top))) top = f;
  }
  if (top === me) return null;
  return { kind: 'set-float-z', paneId, z: topZOf(ws) + 1, scope: paneScope(paneId) };
};

export const focusCommandOf = (ws: WorkspaceState, surface: WindowSurface, paneId: string, home: string): LayoutCommand | null => {
  // THE SURFACE, not the record (seal p11) — the twin of returnTarget's p10 payment, in this
  // same file: a record test accepts a pane living in ANOTHER window, and `set-focused` routes
  // by the pane's home since S4-2, so the minted command would move THAT window's focus. No
  // applicative caller reaches this today (click-to-focus mints its literal in chart-boot), so
  // this fixes no live bug — it removes the asymmetry that would make the next reader trust
  // the record. S4-4b: GENERALIZED to the DISPATCHING window's home, exactly as this note asked
  // — the projection cannot repair it (`panes` stays shared at the workspace), so the parameter
  // must. It takes the WHOLE workspace, never a projection: resolving a home needs `satellites`,
  // and `WindowSurface` omits it precisely so this call cannot be fed the wrong thing.
  if (locatePane(ws, paneId)?.home !== home || surface.focused === paneId) return null;
  return { kind: 'set-focused', paneId, scope: paneScope(paneId) };
};

/** the atomic [close, refocus] batch — `returnTarget` is the caller's focus-memory read
 *  (per-window UX state), applied ONLY when the closing pane holds the focus. */
export const closeWithFocusReturnCommandOf = (ws: WindowSurface, paneId: string, returnTarget: string | null): LayoutCommand => {
  const target = ws.focused === paneId ? returnTarget : null;
  const commands: LayoutCommand[] = [{ kind: 'close-pane', paneId, scope: paneScope(paneId) }];
  if (target !== null) commands.push({ kind: 'set-focused', paneId: target, scope: paneScope(target) });
  return { kind: 'batch', commands, scope: { paneIds: [paneId], structural: true } };
};

/** the per-window §6 focus-return memory (LOCAL UX state — never hub state: each window
 *  remembers its own focus history). */
export const createFocusMemory = (): {
  remember(previous: string | null): void;
  returnTarget(ws: WorkspaceState, closingPaneId: string, home: string): string | null;
} => {
  const mem: string[] = [];
  return {
    remember(previous) {
      if (previous === null) return;
      const at = mem.indexOf(previous);
      if (at !== -1) mem.splice(at, 1);
      mem.push(previous);
      if (mem.length > FOCUS_MEMORY_CAP) mem.shift();
    },
    returnTarget(ws, closingPaneId, home) {
      for (let i = mem.length - 1; i >= 0; i--) {
        const candidate = mem[i];
        if (candidate === closingPaneId) continue;
        // THE SURFACE, not the record (seal p10): S4-2 made `set-focused` ROUTE by the pane's
        // home, and a pane detached to another window KEEPS its record on the shared
        // workspace. A record test would hand this window's focus-return to a pane living in
        // ANOTHER window: the emitted set-focused would then overwrite THAT window's focus
        // (a committed, rebroadcast, persisted command) while leaving ours null — a purely
        // local gesture reaching across the window boundary. The stash lane stays eligible
        // (home 'root'): focus on a stashed pane is the legal state seal p9 graved.
        // S4-4b: GENERALIZED to the DISPATCHING window's own home (v1 pinned 'root' because it
        // was the only surface that rendered). A satellite's focus-return must stay inside its
        // own window, or a purely local gesture reaches across the window boundary.
        const loc = locatePane(ws, candidate);
        if (loc !== null && loc.home === home) return candidate;
      }
      return null;
    },
  };
};

export interface DispatchOptions {
  /** record the inverse for undo (default true — turn off for undo/redo & programmatic sync). */
  readonly record?: boolean;
}

export interface LayoutModel {
  state(): LayoutState;
  /** §13 S4-4b (T1) — THE ONE GATE. What THIS window renders, not the workspace: the view reads
   *  this in FIFTEEN places (14 in chart-boot, 1 in layout-dom, measured), so projecting « in the
   *  derivations » instead would leave fifteen reads comparing their click to the ROOT `focused`
   *  and stacking their floats on the ROOT `topZ`. Every other derivation below is expressed as
   *  `f(activeWorkspace())`, so they all follow from this one substitution. */
  activeWorkspace(): WindowSurface;
  /** The surface this window renders: 'root' or its own ctxId. FIXED at boot. Distinct from the
   *  mint tag on purpose (G-R1): a hub ROOT window renders 'root' yet needs a NON-EMPTY tag,
   *  because two root windows of the same hub must not mint the same id. */
  readonly home: string;
  /** apply through the pure store; true = applied (+ one notification), false = refused. */
  dispatch(cmd: LayoutCommand, opts?: DispatchOptions): boolean;
  undo(): boolean;
  redo(): boolean;
  canUndo(): boolean;
  canRedo(): boolean;
  /** notified once per APPLIED dispatch with the final state. */
  subscribe(cb: (state: LayoutState) => void): () => void;
  /** floats in RENDER order: ascending z, stable (array order breaks ties). */
  floatsByZ(): readonly FloatPlacement[];
  topZ(): number;
  /** mint the §6 bring-to-front (set-float-z maxZ+1) — null when not a float or already top. */
  bringToFrontCommand(paneId: string): LayoutCommand | null;
  /** mint set-focused — null when already focused or unknown. */
  focusCommand(paneId: string): LayoutCommand | null;
  /** the §6 focus-return target for closing `paneId` — newest surviving focus-memory entry. */
  focusReturnTarget(closingPaneId: string): string | null;
  /** mint the atomic [close-pane, set-focused(return)] batch — undo restores both at once. */
  closeWithFocusReturnCommand(paneId: string): LayoutCommand;
}

export function createLayoutModel(initial: LayoutState, home = 'root'): LayoutModel {
  let state = initial;
  const subs = new Set<(s: LayoutState) => void>();
  const undoHistory = createUndoHistory();
  const focusMemory = createFocusMemory();

  /** the WHOLE active workspace — what the home-RESOLVING helpers need (`locatePane` walks
   *  root ∪ satellites, which a projection cannot answer: `WindowSurface` omits `satellites`). */
  const activeEntry = (): WorkspaceState => {
    const entry = state.workspaces.find((w) => w.name === state.activeWorkspace);
    if (!entry) throw new Error(`layout-model: active workspace '${state.activeWorkspace}' missing`);
    return entry.layout;
  };
  // ONE-ENTRY memo keyed by the source WORKSPACE reference — not the LayoutState, because
  // `rename-workspace`/`set-thumb` swap the outer entry without touching the layout. The honest
  // justification is « once per RENDER PASS » (layout-dom reads the surface ~15× per render), not
  // « zero alloc in steady state »: any foreign commit swaps the reference. The ROOT path never
  // consults it — it returns the SAME REFERENCE, so N=1 allocates and compares nothing.
  let memo: { readonly src: WorkspaceState; readonly out: WindowSurface } | null = null;
  const activeWs = (): WindowSurface => {
    const src = activeEntry();
    if (home === 'root') return src;
    if (memo !== null && memo.src === src) return memo.out;
    const out = surfaceOf(src, home);
    memo = { src, out };
    return out;
  };

  const rememberFocus = (previous: string | null): void => { focusMemory.remember(previous); };

  // Closures, not `this`-methods: the model must survive destructuring (a reactive loop that
  // grabs `const { dispatch, floatsByZ } = model` is normal consumption).
  const topZ = (): number => topZOf(activeWs());

  const focusReturnTarget = (closingPaneId: string): string | null =>
    focusMemory.returnTarget(activeEntry(), closingPaneId, home);

  const applyAndNotify = (cmd: LayoutCommand, record: boolean): boolean => {
    const before = activeWs().focused;
    const r = tryApplyCommand(state, cmd);
    if (!r.applied) return false;                    // refused: zero mutation, zero history
    // Record ONLY after a successful apply — `state` still holds the pre-mutation reference,
    // so the inverse computes against the correct before-state. Recording first and
    // « unwinding » a refusal through undoHistory.undo() would push a PHANTOM entry onto the
    // redo lane (and a refused command's inverse may not even be computable) — review-caught.
    if (record) undoHistory.record(state, cmd);
    state = r.state;
    const after = activeWs().focused;
    if (after !== before) rememberFocus(before);
    for (const cb of [...subs]) cb(state);
    return true;
  };

  return {
    state: () => state,
    activeWorkspace: activeWs,
    home,

    dispatch: (cmd, opts) => applyAndNotify(cmd, opts?.record !== false),

    undo() {
      const inverse = undoHistory.undo();
      if (inverse === null) return false;
      return applyAndNotify(inverse, false);
    },
    redo() {
      const forward = undoHistory.redo();
      if (forward === null) return false;
      return applyAndNotify(forward, false);
    },
    canUndo: () => undoHistory.depth().undo > 0,
    canRedo: () => undoHistory.depth().redo > 0,

    subscribe(cb) {
      subs.add(cb);
      return () => { subs.delete(cb); };
    },

    floatsByZ: () => floatsByZOf(activeWs()),
    topZ,
    bringToFrontCommand: (paneId) => bringToFrontCommandOf(activeWs(), paneId),
    focusCommand: (paneId) => focusCommandOf(activeEntry(), activeWs(), paneId, home),
    focusReturnTarget,
    closeWithFocusReturnCommand: (paneId) => closeWithFocusReturnCommandOf(activeWs(), paneId, focusReturnTarget(paneId)),
  };
}
