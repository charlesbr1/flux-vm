// src/layout/layout-model.api-check.ts — compile-only consumer PINNING the model contract.
// Never bundled or run. Freezes: the reactive surface (state/dispatch/subscribe), the
// command-MINTING helpers returning LayoutCommand | null (never dispatching themselves),
// the undo/redo booleans, and the render-order query types.

import { createLayoutModel } from './layout-model.ts';
import type { SplitTree } from './split-tree.ts';
import type { LayoutModel, DispatchOptions } from './layout-model.ts';
import type { FloatPlacement, LayoutCommand, LayoutState, WorkspaceState, WindowSurface } from './layout-store.ts';

declare const initial: LayoutState;
declare const cmd: LayoutCommand;

const model: LayoutModel = createLayoutModel(initial);
// ── Pin (S4-4b): the SECOND parameter is the surface this window renders, and it DEFAULTS to
// 'root' — so every pre-S4-4b construction site keeps its exact behaviour (byte parity of the
// model's own construction, not just of its output).
const satModel: LayoutModel = createLayoutModel(initial, 'ctx-w1');
const home: string = satModel.home;
void home;

// ── Pin (sceau S4-4b p1 [LOW]): LA COUVERTURE DE LA PROJECTION, TOTALE. `Omit` seul ne l'assure
// PAS — un membre OPTIONNEL ajouté à `WorkspaceState` compile sans être projeté (mesuré : un
// `probeLane?` passait tsc, et `slotFlow?` était déjà perdu en silence). Cette table est totale sur
// `keyof WorkspaceState`, donc AJOUTER un membre — optionnel ou non — casse le BUILD ICI, au
// fichier de la porte, jusqu'à ce qu'on déclare ce qu'il devient : PROJETÉ, ou DÉLIBÉRÉMENT OMIS.
const SURFACE_MEMBER_COVERAGE: Readonly<Record<keyof WorkspaceState, 'projected' | 'omitted'>> = {
  splitTree: 'projected',        // la surface de la fenêtre (nullable : née floats-only)
  floats: 'projected',
  spatial: 'projected',
  focused: 'projected',          // chaque fenêtre porte SON focus
  panes: 'projected',            // PARTAGÉ : les records vivent au workspace
  activeTemplateId: 'projected', // traverse (design (H))
  slots: 'omitted',              // un satellite ne monte AUCUN slot (T1)
  slotFlow: 'omitted',           // overrides PAR SLOT — sans slot, sans objet
  stash: 'omitted',              // lane RACINE : aucun SatelliteState n'en a
  maximized: 'omitted',          // root-only (scellé S4-2)
  satellites: 'omitted',         // une projection n'est PAS un lieu où résoudre un home
};
void SURFACE_MEMBER_COVERAGE;

// ── Pin: the reactive surface.
const s: LayoutState = model.state();
// ── Pin (S4-4b T1): `activeWorkspace()` yields the PROJECTION, not the workspace. The two type
// decisions are pinned HERE, at the door's own file:
//  · a `WindowSurface` must NOT be assignable to `WorkspaceState` — resolving a home from what a
//    window renders is a COMPILE ERROR (the projection omits `satellites`, and its `splitTree` is
//    nullable), which is what stops a consumer from calling `locatePane` on it;
//  · a `WorkspaceState` MUST be assignable to `WindowSurface` — that is what lets the root path
//    return the SAME REFERENCE (N=1 parity and zero alloc by construction).
const ws: WindowSurface = model.activeWorkspace();
declare const realWs: WorkspaceState;
const widened: WindowSurface = realWs;              // covariant: root projects to itself
void widened;
// @ts-expect-error — a projection is not a workspace (nullable tree, no `satellites`)
const narrowed: WorkspaceState = model.activeWorkspace();
void narrowed;
// the nullable tree is the « surface sans arbre » of a floats-only satellite, and it must be
// HANDLED, never assumed: this is the line that made tsc enumerate the 13 consumer sites.
const tree: SplitTree | null = ws.splitTree;
void tree;
const applied: boolean = model.dispatch(cmd);
const opts: DispatchOptions = { record: false };
model.dispatch(cmd, opts);
const off: () => void = model.subscribe((next: LayoutState) => void next);
off();
void s; void ws; void applied;

// ── Pin: undo/redo report booleans, never throw-on-empty.
const u: boolean = model.undo();
const r: boolean = model.redo();
const cu: boolean = model.canUndo();
const cr: boolean = model.canRedo();
void u; void r; void cu; void cr;

// ── Pin: z-order queries + minting helpers (commands OUT, never auto-dispatched).
const floats: readonly FloatPlacement[] = model.floatsByZ();
const top: number = model.topZ();
const bring: LayoutCommand | null = model.bringToFrontCommand('pane:x');
const foc: LayoutCommand | null = model.focusCommand('pane:x');
const target: string | null = model.focusReturnTarget('pane:x');
const close: LayoutCommand = model.closeWithFocusReturnCommand('pane:x');
void floats; void top; void bring; void foc; void target; void close;

// @ts-expect-error — dispatch takes a LayoutCommand, not a raw kind string
model.dispatch('set-focused');
// @ts-expect-error — subscribe callbacks receive the state (typed), not unknown
model.subscribe((x: number) => void x);
