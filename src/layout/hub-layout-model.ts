// src/layout/hub-layout-model.ts — P7 ancre (étape 4) : le LayoutModel servi par hub-client.
//
// La SUBSTITUTION de l'ancre : même surface LayoutModel que le modèle local (createLayoutModel),
// mais l'apply passe par hub-client (optimiste, offline-first, rebase §13bis) au lieu du
// tryApplyCommand local. BYTE-PARITY PAR CONSTRUCTION :
//  · les dérivations (floatsByZ, topZ, mints, focus-memory) sont LES MÊMES fonctions pures
//    exportées par layout-model — jamais deux vérités ;
//  · l'undo est LE MÊME patron que le local (createUndoHistory + inverse-après-apply,
//    re-dispatch ordinaire avec record:false) — qui est déjà littéralement le §13bis
//    (« piles par ctxId de commandes INVERSES re-soumises comme commandes ordinaires ») ;
//  · undo × rebase : comme le local, undo() POPPE puis dispatch — un inverse invalidé par un
//    commit étranger (le pane a disparu sous un close distant) est REFUSÉ localement → undo()
//    rend false, l'entrée est consommée. Jamais silencieux : le refus est observable, l'état
//    reste convergé (doctrine §13bis dropped-visible).
//
// LIAISON EN DEUX TEMPS (seam circulaire) : le client veut onChange à sa CRÉATION, le modèle
// veut le client pour dispatch — createHubLayoutModel() rend {model, onClientChange, bind} ;
// l'assemblage passe onClientChange à bootHubWindow puis bind(win.client). Pré-bind, dispatch
// rend false (l'assemblage lie avant de monter l'UI — ordre du boot, pas une course).

import type { FloatPlacement, LayoutCommand, LayoutState, WorkspaceState, WindowSurface } from './layout-store.ts';
import { createUndoHistory, surfaceOf } from './layout-store.ts';
import type { HubClient, HubClientChange } from './hub-client.ts';
import type { LayoutModel } from './layout-model.ts';
import {
  bringToFrontCommandOf, closeWithFocusReturnCommandOf, createFocusMemory, floatsByZOf,
  focusCommandOf, topZOf,
} from './layout-model.ts';

export interface HubLayoutModel {
  readonly model: LayoutModel;
  /** feed this as bootHubWindow's onChange — the ONE door all reactivity flows through
   *  (local optimistic applies, foreign commits, rebases, hydration). */
  onClientChange(change: HubClientChange): void;
  /** late-bind the booted client (dispatch needs it; the client needed onChange first). */
  bind(client: HubClient): void;
}

export function createHubLayoutModel(initial: () => LayoutState, home = 'root'): HubLayoutModel {
  let client: HubClient | null = null;
  let state = initial();                             // the pre-hydration offline view (S2 twin)
  const subs = new Set<(s: LayoutState) => void>();
  const undoHistory = createUndoHistory();
  const focusMemory = createFocusMemory();

  // S4-4b (T1): the EXACT twin of the local model's gate — the two factories are jumeaux and a
  // projection on one only would make the hub mode render the root while legacy renders the
  // window (or the reverse). Same one-entry memo keyed by the WORKSPACE reference, same
  // same-reference root path (so N=1 byte parity is a property of BOTH modes by construction).
  const activeEntry = (): WorkspaceState => {
    const entry = state.workspaces.find((w) => w.name === state.activeWorkspace);
    if (!entry) throw new Error(`hub-layout-model: active workspace '${state.activeWorkspace}' missing`);
    return entry.layout;
  };
  let memo: { readonly src: WorkspaceState; readonly out: WindowSurface } | null = null;
  const activeWs = (): WindowSurface => {
    const src = activeEntry();
    if (home === 'root') return src;
    if (memo !== null && memo.src === src) return memo.out;
    const out = surfaceOf(src, home);
    memo = { src, out };
    return out;
  };

  const applyVia = (cmd: LayoutCommand, record: boolean): boolean => {
    if (client === null) return false;               // pre-bind: the boot binds before the UI mounts
    const beforeState = state;
    const beforeFocus = activeWs().focused;
    const r = client.dispatch(cmd);                  // optimistic apply → onClientChange fired SYNCHRONOUSLY
    if (!r.applied) return false;                    // refused: zero mutation, zero history (local twin)
    if (record) undoHistory.record(beforeState, cmd);   // inverse against the true before-state
    const after = activeWs().focused;
    if (after !== beforeFocus) focusMemory.remember(beforeFocus);
    return true;
  };

  const focusReturnTarget = (closingPaneId: string): string | null =>
    focusMemory.returnTarget(activeEntry(), closingPaneId, home);

  const model: LayoutModel = {
    state: () => state,
    activeWorkspace: activeWs,
    home,
    dispatch: (cmd, opts) => applyVia(cmd, opts?.record !== false),
    undo() {
      const inverse = undoHistory.undo();
      if (inverse === null) return false;
      return applyVia(inverse, false);
    },
    redo() {
      const forward = undoHistory.redo();
      if (forward === null) return false;
      return applyVia(forward, false);
    },
    canUndo: () => undoHistory.depth().undo > 0,
    canRedo: () => undoHistory.depth().redo > 0,
    subscribe(cb) {
      subs.add(cb);
      return () => { subs.delete(cb); };
    },
    floatsByZ: (): readonly FloatPlacement[] => floatsByZOf(activeWs()),
    topZ: () => topZOf(activeWs()),
    bringToFrontCommand: (paneId) => bringToFrontCommandOf(activeWs(), paneId),
    focusCommand: (paneId) => focusCommandOf(activeEntry(), activeWs(), paneId, home),
    focusReturnTarget,
    closeWithFocusReturnCommand: (paneId) => closeWithFocusReturnCommandOf(activeWs(), paneId, focusReturnTarget(paneId)),
  };

  return {
    model,
    onClientChange(change) {
      state = change.state;
      for (const cb of [...subs]) cb(state);
    },
    bind(c) { client = c; },
  };
}
