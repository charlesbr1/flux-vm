// src/layout/layout-store.ts — the pure workspace reducer: schema §14, self-contained
// commands, total inverses (P-LM wave 1 · T1).
//
// DESIGN-liquid-layout-engine §14 (the versioned schema replacing `wos-zones` — one SSOT) +
// §12bis (« commandes AUTO-CONTENUES ») + §13bis (per-actor undo of INVERSE commands, optimistic
// rebase, structural-vs-pane-local op scopes). The reducer is a PURE function of
// (state, command): no policy, no clock, no minting — `paneFactoryPolicy` and every id run AT
// DISPATCH and arrive materialized inside the command, so replay/rebase/undo can never diverge.
//
// Contract decisions this module pins:
//  · COMMANDS ARE GESTURE-LEVEL and self-contained. Each carries `scope {paneIds, structural}`
//    (§13bis: pane-local ops commute on disjoint pane sets; STRUCTURAL ops — anything touching
//    the split tree or the workspace list — serialize). `batch` is the atomic multi-command
//    (all-or-nothing: one failing sub-command rolls the whole batch back) — a multi-pane drop
//    is ONE command.
//  · A `*-with-pane` command either MINTS (paneRecord present — the id must be fresh) or MOVES
//    (record absent — the pane detaches from wherever it lives; a detach that empties a cell
//    closes it through the sealed split-tree canonicalization; emptying the LAST cell fails —
//    « toujours ≥ 1 ChartView » stays a store rule).
//  · NATURAL IDEMPOTENCE: minted ids make structural commands self-deduplicating — replaying
//    a split whose `newCellId` already exists FAILS and is dropped by the rebase fold; the
//    §13bis resubmission drill converges without tracking applied-command ids.
//  · `tryApplyCommand` (→ {state, applied}) is the core; `applyCommand` throws on a refused
//    command (local dispatch is validated — fail loud); `rebase` folds in-flight commands over
//    a fresh canonical, DROPPING the refused ones (a real hub rejection animates a settle, it
//    never crashes a window).
//  · `invertCommand(state, cmd)` is TOTAL and computed BEFORE application: exact inverses for
//    pane-local / sash / tab / workspace ops; destructive or structurally-compound ops invert
//    to `replace-layout { the old workspace }` — coarse, but correct by construction (§13bis
//    undo re-submits inverses as ordinary commands; the hub's log+snapshot makes the payload
//    cost normal). `batch` inverts to the REVERSED batch of inverses.
//  · Per-actor undo (§13bis, Figma model): `createUndoHistory` keeps {forward, inverse} pairs;
//    undo/redo RETURN commands for the caller to dispatch ordinarily — the history never
//    touches state itself. A fresh record clears the redo lane.
//  · `placementOf` is the matter-state hydration seam (§2bis initialMatterState consumes the
//    structural kind); every pane lives in EXACTLY ONE placement (cell tab, float, spatial,
//    stash) — `lintLayout` is the invariant oracle tests run after every command.
//  · MIGRATION (§14): `migrateFromLegacy` consumes an ALREADY-LOADED legacy zones record
//    (structural `LegacyZones` type — the caller runs chart-ui's loadZones; importing it here
//    would be an upward layer import) + an injected uid minter (§12bis: dispatch mints, the
//    store never does). « Défaut » = the current single-chart look, golden-pinned byte-exact.
//    The zone→slot mapping is an explicit table. The legacy save path dies at the integration
//    palier — this module only ever READS the legacy shape.

import type { Rect } from './port.ts';
import { isFloatPlacement, isSafeId, isSatelliteState, isSpatialPlacement, isStashEntry } from './hub-protocol.ts';
import type { BranchPath, SplitChild, SplitDirection, SplitNode, SplitTree, TabGroup } from './split-tree.ts';
import {
  closeLeaf, findLeaf, insertAtGutter, leaves, lintTree, mapLeaf, splitLeaf, transferWeight, withBranchWeights, wrapRootWithLeaf,
} from './split-tree.ts';

// ── Schema (§14) ──────────────────────────────────────────────────────────────────────────────

export const LAYOUT_SCHEMA_VERSION = 1;

export interface SlotContribution {
  readonly uid: string;
  readonly item: string;
  readonly options: Readonly<Record<string, unknown>> | null;
}

export interface PaneRecord {
  readonly type: string;
  readonly contentRef: string;
  readonly linkGroup: string | null;
  readonly alwaysSolid: boolean;
}

export interface FloatPlacement {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly z: number;
  readonly pinned: boolean;
}

export type SpatialAnchor =
  | { readonly kind: 'viewport'; readonly cellFracX: number; readonly cellFracY: number }
  | { readonly kind: 'chart'; readonly bar: number; readonly price: number };

export interface SpatialPlacement {
  readonly id: string;
  readonly anchorMode: 'viewport' | 'chart';
  readonly zNorm: number;
  readonly billboard: boolean;
  readonly anchor: SpatialAnchor;
  readonly keepAliveIfCulled: boolean;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const clampSigned1 = (v: number): number => (v < -1 ? -1 : v > 1 ? 1 : v);

/**
 * Validate + clamp a spatial pose's VALUES (P5 S1 — the reducer defense AND the §14.1
 * restore constraints-pass share it): a non-finite field or an `anchorMode`≠`anchor.kind`
 * incoherence is UNPROVABLE ⇒ null (the reducer refuses, the restore pass demotes to a
 * float); a finite out-of-range zNorm/cellFrac CLAMPS (a depth scrub computing 1.02 must
 * not throw the gesture away — zNorm ∈ [−1,1] is the §14 contract, z = zNorm·zLim at
 * render). Shapes are the versioned schema's concern (tsc), not runtime's.
 */
export function sanitizeSpatialPose(p: Omit<SpatialPlacement, 'id'>): Omit<SpatialPlacement, 'id'> | null {
  // STRUCTURAL guard first (seal p2 HIGH): this function sits at the RESTORE seam where the
  // input is DISK BYTES — readSnapshot casts structured-clone output with zero validation, so
  // `p` or `p.anchor` can be null/undefined/non-object (partial IDB write, serializer bug).
  // TOTAL means total: never dereference before proving the shape (else boot throws AND the
  // writer lock leaks — every later boot degrades read-only).
  if (p === null || typeof p !== 'object' || (p as { anchor?: unknown }).anchor === null
      || typeof (p as { anchor?: unknown }).anchor !== 'object') return null;
  // The kind ENUM is re-proven at runtime too (seal p1): a foreign self-coherent kind
  // ('weird'/'weird') would otherwise fall through the chart arm.
  if (p.anchor.kind !== 'viewport' && p.anchor.kind !== 'chart') return null;
  if (!Number.isFinite(p.zNorm) || p.anchorMode !== p.anchor.kind) return null;
  const zNorm = clampSigned1(p.zNorm);
  // S7 (ledger note): pre-S5 disk bytes carry no keepAliveIfCulled — coerce to the DECLARED
  // boolean (=== true: absent/garbage ⇒ false, the graved default). The spread alone would
  // let `undefined` ride under a `boolean` type.
  const keepAliveIfCulled = (p as { keepAliveIfCulled?: unknown }).keepAliveIfCulled === true;
  if (p.anchor.kind === 'viewport') {
    if (!Number.isFinite(p.anchor.cellFracX) || !Number.isFinite(p.anchor.cellFracY)) return null;
    return { ...p, zNorm, keepAliveIfCulled, anchor: { kind: 'viewport', cellFracX: clamp01(p.anchor.cellFracX), cellFracY: clamp01(p.anchor.cellFracY) } };
  }
  if (!Number.isFinite(p.anchor.bar) || !Number.isFinite(p.anchor.price)) return null;
  return { ...p, zNorm, keepAliveIfCulled };
}

export interface StashEntry {
  readonly id: string;
  /** normalized to the container (§12bis) — null when unknown. */
  readonly lastRect: Rect | null;
  readonly thumbRef: string | null;
  /** ADDITIVE RIDER (W5, §12bis « lastCellByTemplate »): the template cell this pane last
   *  occupied, keyed by template id — the return-cycle memory (8→2→8 stability). Optional:
   *  absent ≡ {} (v1 entries and the stash-pane reducer never write it; the W5 switch does). */
  readonly lastCellByTemplate?: Readonly<Record<string, string>>;
}

/** A detached window's OWN surface (§13/§13bis S4-2): a satellite is a COMPLETE window —
 *  it docks, floats and spatialises locally — but `panes{}`/`slots`/`stash` stay on the
 *  WORKSPACE (shared records; satellite toolbars are a future need, not v1). Contrary to the
 *  root, `splitTree: null` is legal: a floats-only window has no tree at all. */
export interface SatelliteState {
  readonly splitTree: SplitTree | null;
  readonly floats: readonly FloatPlacement[];
  readonly spatial: readonly SpatialPlacement[];
  readonly focused: string | null;
}

export interface WorkspaceState {
  readonly slots: Readonly<Record<string, readonly SlotContribution[]>>;
  /** per-slot overflow policy OVERRIDES ('grow' | 'scroll'); absent key = the geometry default
   *  (Half A: reparents chart-ui's zone-flow store — ONE SSOT). absent ≡ {} (I-LM3 spirit:
   *  v1 states and defaultWorkspace never write it; only set-slot-flow does). */
  readonly slotFlow?: Readonly<Record<string, 'grow' | 'scroll'>>;
  readonly panes: Readonly<Record<string, PaneRecord>>;
  readonly floats: readonly FloatPlacement[];
  readonly spatial: readonly SpatialPlacement[];
  readonly splitTree: SplitTree;
  readonly activeTemplateId: string | null;
  /** array order IS the MRU (§12bis — index 0 = most recent; no second encoding). */
  readonly stash: readonly StashEntry[];
  readonly maximized: string | null;
  readonly focused: string | null;
  /** §13 detached windows: ctxId → that window's own surface. absent ≡ {} (the slotFlow
   *  discipline: never written empty — N=1 snapshots stay BYTE-IDENTICAL to pre-S4-2, no
   *  schema bump). The key 'root' is RESERVED (it names the main window in the lens). */
  readonly satellites?: Readonly<Record<string, SatelliteState>>;
}

/** §13 S4-4b (T6)/(F) — WHERE DOES THIS WINDOW LIVE? The discriminant of the TWO EMPTY WORLDS,
 *  and the answer to the question S4-3 (S5) left explicitly to this slice (« what does a satellite
 *  see when the root switches workspace? » — until now: every command refused, a live inert
 *  window with no way to say so).
 *
 *  DERIVED, NEVER STORED (the sealed (S5) ruling): a per-window `ws` field would be a SECOND
 *  truth — the reducer lenses on `activeWorkspace`, which is SHARED, and `rename-workspace`
 *  mutates names under it. So the window's space is the one whose `satellites` OWNS its key.
 *
 *  · 'active'  — my entry is in the workspace being rendered: I have a surface, business as usual.
 *  · 'other'   — my entry is in ANOTHER workspace: the space moved without me. Ruling « l'espace
 *                est la vérité, les fenêtres suivent » (which AMENDS S4-3 (S5)): the window shows
 *                a banner naming that space, never a silent inert frame. Pinning the window to
 *                its own space would be the second truth again.
 *  · 'nowhere'  — no workspace holds my key: WINDOW DEATH. Reached by the ordinary path, not by
 *                corruption — the last pane leaving (redock/close/stash/close-cell) drops the
 *                entry, because `withSatellite` refuses to keep a ghost. Conflating this with
 *                'other' is what made a first design show « this space does not open this window »
 *                to someone who had just closed their only pane: absurd, and two clicks away.
 *  `hasOwn`-guarded (the P7-S1 lesson: a wire key never indexes bare). */
export type WindowWhereabouts =
  | { readonly where: 'active' }
  | { readonly where: 'other'; readonly workspace: string }
  | { readonly where: 'nowhere' };

export function locateWindow(state: LayoutState, ctxId: string): WindowWhereabouts {
  for (const w of state.workspaces) {
    const sats = w.layout.satellites;
    if (sats === undefined || !Object.hasOwn(sats, ctxId)) continue;
    return w.name === state.activeWorkspace ? { where: 'active' } : { where: 'other', workspace: w.name };
  }
  return { where: 'nowhere' };
}

/** §13 S4-4b (E) — THE COMMAND THE CHILD COMMITS AT ITS OWN BOOT.
 *
 *  The pop-out gesture is INVERTED on purpose (design (T5)/(E)): the parent only OPENS the
 *  window, and the child detaches the pane to ITSELF once it has been served the authoritative
 *  state. Three defects die from that inversion, and none of them is cosmetic:
 *  · a BLOCKED popup produces no child, hence no dispatch — there is nothing to detect and
 *    nothing to undo, and no orphaned `satellites` entry can ever exist. That is what makes
 *    `noopener` usable, which is what ACQUIRES PROCESS ISOLATION: without it two same-origin
 *    documents stay in one browsing-context group, i.e. one renderer process, i.e. the satellite
 *    shares the main window's main thread and frame budget — the opposite of « a satellite is a
 *    full rendering client ».
 *  · `from` is materialized from the state the CHILD has just received, never from a parent read
 *    that may already be stale by the time the window exists.
 *  · the arrival `rect` is computed in the CHILD's viewport, which is the only coordinate space
 *    where it means anything.
 *
 *  Returns null — « nothing to do », never a throw — for every legitimately quiet case: no rider
 *  on the URL, a pane that no longer exists, a pane ALREADY here (the F5 of a satellite re-runs
 *  this whole path: the entry is in the state, the pane is home, and re-detaching would be a
 *  spurious rev), and a STASHED pane (the detach verb lives on VISIBLE panes). The reducer stays
 *  the judge of everything else: this builder only refuses to speak when it has nothing to say. */
export function detachOnArrivalCommand(
  ws: WorkspaceState,
  o: { readonly paneId: string | null; readonly ctxId: string; readonly rect: Rect; readonly z: number },
): LayoutCommand | null {
  if (o.paneId === null) return null;                     // opened with nothing to take
  const loc = locatePane(ws, o.paneId);
  if (loc === null) return null;                          // vanished between the open and the boot
  if (loc.home === o.ctxId) return null;                  // ALREADY mine — the F5 path, idempotent
  const p = loc.placement;
  if (p.kind === 'stash') return null;                    // the detach gesture lives on VISIBLE panes
  // `from` is the MATERIALIZED origin the reducer re-validates (its stale-`from` guard drops a
  // command replayed over a world where the pane moved) — the same shape the drag dispatcher
  // builds, read here from the child's own authoritative view.
  const from: DetachedFrom = p.kind === 'cell'
    ? { kind: 'cell', cellId: p.cellId, index: p.index, wasActive: p.active }
    : p.kind === 'float'
      ? { kind: 'float', rect: { x: p.placement.x, y: p.placement.y, w: p.placement.w, h: p.placement.h }, z: p.placement.z, pinned: p.placement.pinned }
      : (() => { const { id, ...rest } = p.placement; void id; return { kind: 'spatial', placement: rest } as DetachedFrom; })();
  return { kind: 'detach-pane', paneId: o.paneId, toWindow: o.ctxId, rect: o.rect, z: o.z, index: null, from, scope: STRUCTURAL };
}

/** §13 S4-4b (T1)/(A) — WHAT THIS WINDOW RENDERS. The main window renders the workspace itself;
 *  a satellite renders ITS OWN lanes over the SHARED pane records.
 *
 *  TWO TYPE DECISIONS carry the whole slice, and both make the COMPILER do the policing:
 *  · `splitTree` is NULLABLE. Every satellite is BORN floats-only and a `SplitTree` cannot
 *    represent « zero cells » (`layout-solver` demands a non-nullable one), so the treeless
 *    surface must be REPRESENTABLE — and its nullability forces every consumer to handle it
 *    instead of discovering it at runtime. It also blocks passing a surface where a whole
 *    `WorkspaceState` is required.
 *  · `satellites` is OMITTED. A projection is NOT a place to resolve homes: `locatePane` and
 *    friends need the WHOLE workspace, and omitting the field turns « resolve a home from what
 *    I render » into a COMPILE ERROR rather than a silent mis-report.
 *  Built with `Omit` rather than re-declared, so a member RENAMED or RETYPED breaks the build here.
 *  ⚠ MAIS LA COUVERTURE N'EST PAS TOTALE PAR CE SEUL MOYEN, et le commentaire précédent
 *  l'affirmait à tort (sceau p1 [LOW], mesuré) : un membre OPTIONNEL ajouté à `WorkspaceState`
 *  compile SANS ÊTRE PROJETÉ — `slotFlow?` l'était déjà, silencieusement perdu. Le filet réel est
 *  le pin exhaustif `SURFACE_MEMBER_COVERAGE` de `layout-model.api-check.ts`, total sur
 *  `keyof WorkspaceState` : c'est LÀ que le build casse, et c'est là qu'on déclare, membre par
 *  membre, s'il est projeté ou DÉLIBÉRÉMENT omis. */
export type WindowSurface = Omit<WorkspaceState, 'splitTree' | 'satellites'> & { readonly splitTree: SplitTree | null };

/** Project `ws` onto the surface `home` renders. ROOT RETURNS THE SAME REFERENCE — that is the
 *  N=1 byte parity and the zero-alloc property, by CONSTRUCTION rather than by care.
 *
 *  A satellite's substitutions, each one a sealed ruling:
 *  · `slots: {}` — a satellite mounts NO slot (T1). This alone is not the guard: the toolbar seed
 *    fires precisely WHEN the slots are empty, so the boot must also not instantiate the controls,
 *    or the satellite would REWRITE the main window's bar through a STRUCTURAL set-slot-entries.
 *  · `stash: []` — the stash is a ROOT lane (no `SatelliteState.stash` exists); a satellite must
 *    not render panes it does not hold.
 *  · `maximized: null` — maximize is root-only (graved S4-2, enforced by the reducer and the lint).
 *  · `panes` SHARED — records live at the workspace; only PLACEMENTS are per-surface.
 *  · `activeTemplateId` traverses (design (H): true today by a spread in template-switch, and
 *    HAPPY BUT ACCIDENTAL — hence the non-regression witness).
 *  An ABSENT entry projects exactly like an EMPTY one: nothing to render. Which of the two empty
 *  WORLDS the window is in (« the space moved » vs « window death », T6) is read from the STATE by
 *  the view, never from this projection — a projection that guessed would be a second truth. */
export function surfaceOf(ws: WorkspaceState, home: string): WindowSurface {
  if (home === 'root') return ws;
  const sat = satelliteOf(ws, home);
  return {
    // `slotFlow` est DÉLIBÉRÉMENT omis : ce sont des overrides de débordement PAR SLOT, et un
    // satellite n'a pas de slot (`slots: {}`). Absent ≡ « le défaut géométrique », ce qui est
    // exactement juste ici. Déclaré au pin de couverture, plus perdu en silence.
    slots: {},
    panes: ws.panes,
    floats: sat?.floats ?? [],
    spatial: sat?.spatial ?? [],
    splitTree: sat?.splitTree ?? null,
    activeTemplateId: ws.activeTemplateId,
    stash: [],
    maximized: null,
    focused: sat?.focused ?? null,
  };
}

export interface LayoutState {
  readonly version: typeof LAYOUT_SCHEMA_VERSION;
  readonly workspaces: readonly { readonly name: string; readonly thumbRef: string | null; readonly layout: WorkspaceState }[];
  readonly activeWorkspace: string;
}

// ── Placements (the hydration seam) ───────────────────────────────────────────────────────────

export type PanePlacementInfo =
  | { readonly kind: 'cell'; readonly cellId: string; readonly index: number; readonly active: boolean }
  | { readonly kind: 'float'; readonly placement: FloatPlacement; readonly index: number }
  | { readonly kind: 'spatial'; readonly placement: SpatialPlacement; readonly index: number }
  | { readonly kind: 'stash'; readonly entry: StashEntry; readonly index: number };

/** Where does `paneId` live on the ROOT surface (incl. the workspace-global stash)? EXACTLY
 *  one placement per pane (linted) — null when absent (it may live on a satellite: use
 *  `locatePane` for the whole-workspace view). The `kind` matches matter-state's
 *  PanePlacement structurally (§2bis hydration). */
export function placementOf(ws: WorkspaceState, paneId: string): PanePlacementInfo | null {
  for (const leaf of leaves(ws.splitTree)) {
    const index = leaf.group.members.indexOf(paneId);
    if (index !== -1) return { kind: 'cell', cellId: leaf.id, index, active: leaf.group.active === paneId };
  }
  const floatAt = ws.floats.findIndex((f) => f.id === paneId);
  if (floatAt !== -1) return { kind: 'float', placement: ws.floats[floatAt], index: floatAt };
  const spatialAt = ws.spatial.findIndex((s) => s.id === paneId);
  if (spatialAt !== -1) return { kind: 'spatial', placement: ws.spatial[spatialAt], index: spatialAt };
  const stashAt = ws.stash.findIndex((s) => s.id === paneId);
  if (stashAt !== -1) return { kind: 'stash', entry: ws.stash[stashAt], index: stashAt };
  return null;
}

// ── The window lens (§13 S4-2) ────────────────────────────────────────────────────────────────
// A pane lives on exactly ONE surface: the root workspace or a satellite window; `home` names
// it ('root' is reserved — a ctxId is a crypto UUID, and the doors refuse the literal). Every
// pane-addressed reducer case routes through the lens — zero logic forks — and `withSatellite`
// structurally enforces « jamais de fenêtre fantôme »: an emptied satellite entry vanishes,
// an emptied record drops the FIELD (byte parity with pre-S4-2 snapshots).

/** cell/float/spatial placement inside ONE satellite surface (no stash lane there). */
const placementInSatellite = (sat: SatelliteState, paneId: string): PanePlacementInfo | null => {
  if (sat.splitTree !== null) {
    for (const leaf of leaves(sat.splitTree)) {
      const index = leaf.group.members.indexOf(paneId);
      if (index !== -1) return { kind: 'cell', cellId: leaf.id, index, active: leaf.group.active === paneId };
    }
  }
  const floatAt = sat.floats.findIndex((f) => f.id === paneId);
  if (floatAt !== -1) return { kind: 'float', placement: sat.floats[floatAt], index: floatAt };
  const spatialAt = sat.spatial.findIndex((s) => s.id === paneId);
  if (spatialAt !== -1) return { kind: 'spatial', placement: sat.spatial[spatialAt], index: spatialAt };
  return null;
};

export interface PaneLocation {
  /** 'root' or the owning satellite's ctxId. */
  readonly home: string;
  readonly placement: PanePlacementInfo;
}

/** The whole-workspace pane locator: root surface (incl. stash) first, then each satellite.
 *  N=1 pays nothing (no `satellites` field ⇒ the root probe is the only work). */
export function locatePane(ws: WorkspaceState, paneId: string): PaneLocation | null {
  const rootHit = placementOf(ws, paneId);
  if (rootHit !== null) return { home: 'root', placement: rootHit };
  const sats = ws.satellites;
  if (sats === undefined) return null;
  for (const ctxId of Object.keys(sats)) {
    const hit = placementInSatellite(sats[ctxId], paneId);
    if (hit !== null) return { home: ctxId, placement: hit };
  }
  return null;
}

// ── Commands (§12bis — self-contained, gesture-level) ─────────────────────────────────────────

export interface CommandScope {
  readonly paneIds: readonly string[];
  readonly structural: boolean;
}

/** detach-pane's MATERIALIZED origin (§13 S4-2, dispatch-time): self-containment for the
 *  journal reader AND the structural rebase guard — a detach replayed over a world where the
 *  pane moved (kind/cell changed) REFUSES cleanly instead of detaching from the new spot.
 *  Continuous drift (rect/z/index) is NOT compared: the inverse reads the BEFORE state. */
export type DetachedFrom =
  | { readonly kind: 'cell'; readonly cellId: string; readonly index: number; readonly wasActive: boolean }
  | { readonly kind: 'float'; readonly rect: Rect; readonly z: number; readonly pinned: boolean }
  | { readonly kind: 'spatial'; readonly placement: Omit<SpatialPlacement, 'id'> };

/** redock-pane's ROOT arrival (« → fenêtre principale »): float (rect fourni) or a targeted
 *  dock into an EXISTING root cell. `index` (null = append/default) makes the inverse's
 *  array-order restore EXACT — the stash-restore doctrine. */
export type RedockTarget =
  | { readonly kind: 'float'; readonly rect: Rect; readonly z: number; readonly pinned: boolean; readonly index: number | null }
  | { readonly kind: 'cell'; readonly toCellId: string; readonly index: number | null; readonly makeActive: boolean };

export type LayoutCommand =
  | { readonly kind: 'batch'; readonly commands: readonly LayoutCommand[]; readonly scope: CommandScope }
  | { readonly kind: 'split-with-pane'; readonly targetCellId: string; readonly direction: SplitDirection; readonly newCellId: string; readonly paneId: string; readonly paneRecord: PaneRecord | null; readonly scope: CommandScope }
  | { readonly kind: 'gutter-with-pane'; readonly branchPath: BranchPath; readonly index: number; readonly newCellId: string; readonly paneId: string; readonly paneRecord: PaneRecord | null; readonly scope: CommandScope }
  /** §12 container-edge PERPENDICULAR to the root axis (full-width row on a 'row' root): wraps
   *  the root via the T5 rider. The parallel edges are plain root-level gutter-with-pane. */
  | { readonly kind: 'wrap-root-with-pane'; readonly side: 'start' | 'end'; readonly newCellId: string; readonly paneId: string; readonly paneRecord: PaneRecord | null; readonly scope: CommandScope }
  | { readonly kind: 'dock-as-tab'; readonly paneId: string; readonly toCellId: string; readonly index: number | null; readonly makeActive: boolean; readonly paneRecord: PaneRecord | null; readonly scope: CommandScope }
  /** `home` (§13 S4-4 T2/(B)) — the ARRIVAL SURFACE. ABSENT ≡ the root surface, so every
   *  pre-S4-4 payload keeps its bytes MECHANICALLY (patron `satellites?`); a satellite ctxId
   *  lands the placement in that window's lane. An EXPLICIT 'root' is REFUSED, at the door and
   *  on local dispatch alike: two encodings of one intent would journal one gesture as two
   *  different byte strings (the `detach-pane` precedent, :788). For an EXISTING pane the field
   *  is a STRUCTURAL GUARD, never a mover — see the reducer. */
  | { readonly kind: 'float-pane'; readonly paneId: string; readonly rect: Rect; readonly z: number; readonly pinned: boolean; readonly paneRecord: PaneRecord | null; readonly index: number | null; readonly home?: string; readonly scope: CommandScope }
  | { readonly kind: 'lift-spatial'; readonly paneId: string; readonly placement: Omit<SpatialPlacement, 'id'>; readonly paneRecord: PaneRecord | null; readonly index: number | null; readonly home?: string; readonly scope: CommandScope }
  | { readonly kind: 'stash-pane'; readonly paneId: string; readonly lastRect: Rect | null; readonly index: number | null; readonly scope: CommandScope }
  | { readonly kind: 'close-pane'; readonly paneId: string; readonly scope: CommandScope }
  | { readonly kind: 'close-cell'; readonly cellId: string; readonly scope: CommandScope }
  | { readonly kind: 'move-tab'; readonly paneId: string; readonly toCellId: string; readonly index: number | null; readonly makeActive: boolean; readonly scope: CommandScope }
  | { readonly kind: 'set-active-tab'; readonly cellId: string; readonly paneId: string; readonly scope: CommandScope }
  | { readonly kind: 'move-float'; readonly paneId: string; readonly rect: Rect; readonly scope: CommandScope }
  | { readonly kind: 'set-float-z'; readonly paneId: string; readonly z: number; readonly scope: CommandScope }
  | { readonly kind: 'pin-float'; readonly paneId: string; readonly pinned: boolean; readonly scope: CommandScope }
  | { readonly kind: 'update-spatial'; readonly paneId: string; readonly placement: Omit<SpatialPlacement, 'id'>; readonly scope: CommandScope }
  /** `home` (§13 S4-4 (D)) — WHICH TREE the positional branchPath walks. Absent ≡ root (byte
   *  parity); carried by the forward AND by its inverse, or an undo lands on another window. */
  | { readonly kind: 'sash'; readonly branchPath: BranchPath; readonly seam: number; readonly deltaFraction: number; readonly home?: string; readonly scope: CommandScope }
  | { readonly kind: 'set-branch-weights'; readonly branchPath: BranchPath; readonly weights: readonly number[]; readonly home?: string; readonly scope: CommandScope }
  | { readonly kind: 'set-pane-meta'; readonly paneId: string; readonly linkGroup: string | null; readonly alwaysSolid: boolean; readonly contentRef?: string; readonly scope: CommandScope }
  | { readonly kind: 'set-maximized'; readonly paneId: string | null; readonly scope: CommandScope }
  /** `home` (§13 S4-4b, la révision que le reducer v1 avait NOMMÉE : « a satellite clears its own
   *  on departure/close; S4-4 revisits if the view needs an explicit clear » — 4b en a créé le
   *  besoin, puisqu'une fenêtre secondaire rend enfin quelque chose à cliquer). Une commande de
   *  focus se ROUTE par son pane… sauf le CLEAR, qui n'en nomme aucun : sans rider, `paneId: null`
   *  effaçait le focus de la RACINE depuis un satellite (mesuré), et l'inverse d'un PREMIER clic
   *  dans une fenêtre neuve — focus antérieur `null`, l'état de naissance de toute fenêtre —
   *  dégradait en `replace-layout` du workspace ENTIER. Absent ≡ racine (parité byte) ; 'root'
   *  explicite REFUSÉ comme partout ; porté par le forward ET par l'inverse. */
  | { readonly kind: 'set-focused'; readonly paneId: string | null; readonly home?: string; readonly scope: CommandScope }
  | { readonly kind: 'set-slot-entries'; readonly slotId: string; readonly entries: readonly SlotContribution[]; readonly scope: CommandScope }
  | { readonly kind: 'set-slot-flow'; readonly slotId: string; readonly mode: 'grow' | 'scroll' | null; readonly scope: CommandScope }
  /** §13 S4-2 — detach a pane to window `toWindow` (v1 arrival = FLOAT there; the satellite
   *  re-docks locally later). Creates the satellite entry on first arrival. `from` is the
   *  materialized origin (see DetachedFrom); `index` (null = append) is the arrival position
   *  in the window's floats array (inverse exactness). Source cell/float/spatial only — a
   *  stashed pane un-stashes first (the detach gesture lives on VISIBLE panes). */
  | { readonly kind: 'detach-pane'; readonly paneId: string; readonly toWindow: string; readonly rect: Rect; readonly z: number; readonly index: number | null; readonly from: DetachedFrom; readonly scope: CommandScope }
  /** §13 S4-2 — return a satellite pane to the MAIN window (explicit re-dock ruling). The
   *  emptied satellite entry vanishes (never a ghost window in the state). */
  | { readonly kind: 'redock-pane'; readonly paneId: string; readonly to: RedockTarget; readonly scope: CommandScope }
  /** §13 S4-2 — clean/orphan window close: its panes come back to the root as floats
   *  (preserved rects, deterministic cascade) or go to the stash (opt-in). `closed` is the
   *  materialized window (self-containment; the inverse is replace-layout).
   *  LAW (seal p8): the reducer reads the LIVE entry, NEVER `closed` — the payload is
   *  form-checked at the door but never semantically, and close-window is not lint-gated at
   *  the hub, so a lying `closed` would inject placements straight into the canonical state.
   *  Pinned by a witness with a mendacious payload; do not "simplify" to `cmd.closed`. */
  /** §13 S4-4 (C) — THE FIRST TREE of a window. Every satellite is BORN floats-only and no
   *  sealed verb can dock inside one, so this is the ONE birth of a satellite's tree: it MOVES
   *  one of that window's own panes into a fresh single-leaf cell. It moves BEFORE it places —
   *  seeding the tree first would place the pane TWICE (a lint-dirty state which, for a kind
   *  that carries no verbatim payload and is therefore not hub-lint-gated, would become
   *  CANONICAL and false-reject every gated command for the life of the line). */
  | { readonly kind: 'seed-window-cell'; readonly toWindow: string; readonly cellId: string; readonly paneId: string; readonly scope: CommandScope }
  | { readonly kind: 'close-window'; readonly ctxId: string; readonly panes: 'refloat' | 'stash'; readonly closed: SatelliteState; readonly scope: CommandScope }
  | { readonly kind: 'add-workspace'; readonly name: string; readonly layout: WorkspaceState; readonly makeActive: boolean; readonly index: number | null; readonly scope: CommandScope }
  | { readonly kind: 'remove-workspace'; readonly name: string; readonly scope: CommandScope }
  | { readonly kind: 'rename-workspace'; readonly from: string; readonly to: string; readonly scope: CommandScope }
  | { readonly kind: 'switch-workspace'; readonly name: string; readonly scope: CommandScope }
  | { readonly kind: 'set-thumb'; readonly name: string; readonly thumbRef: string | null; readonly scope: CommandScope }
  | { readonly kind: 'replace-layout'; readonly layout: WorkspaceState; readonly scope: CommandScope };

export const STRUCTURAL: CommandScope = Object.freeze({ paneIds: Object.freeze([]) as readonly string[], structural: true });
export const paneScope = (...paneIds: string[]): CommandScope => ({ paneIds, structural: false });

// ── Internal helpers (pure) ───────────────────────────────────────────────────────────────────

class CommandRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CommandRefused';
  }
}
const refuse = (msg: string): never => { throw new CommandRefused(`layout-store: ${msg}`); };

const activeWs = (state: LayoutState): WorkspaceState => {
  const entry = state.workspaces.find((w) => w.name === state.activeWorkspace);
  if (!entry) return refuse(`active workspace '${state.activeWorkspace}' missing`);
  return entry.layout;
};

const withActiveWs = (state: LayoutState, next: WorkspaceState): LayoutState => ({
  ...state,
  workspaces: state.workspaces.map((w) => (w.name === state.activeWorkspace ? { ...w, layout: next } : w)),
});

const withoutPaneRecord = (panes: WorkspaceState['panes'], paneId: string): WorkspaceState['panes'] => {
  const next: Record<string, PaneRecord> = {};
  for (const key of Object.keys(panes)) if (key !== paneId) next[key] = panes[key];
  return next;
};

/** Clear maximized/focused when they reference `paneId` (destroy-path invariant upkeep). */
const clearRefs = (ws: WorkspaceState, paneId: string): WorkspaceState => ({
  ...ws,
  maximized: ws.maximized === paneId ? null : ws.maximized,
  focused: ws.focused === paneId ? null : ws.focused,
});

/** hasOwn-guarded satellite read (P7-S1 lesson: wire keys never index bare). */
const satelliteOf = (ws: WorkspaceState, ctxId: string): SatelliteState | null =>
  ws.satellites !== undefined && Object.hasOwn(ws.satellites, ctxId) ? ws.satellites[ctxId] : null;

const isEmptySatellite = (sat: SatelliteState): boolean =>
  sat.splitTree === null && sat.floats.length === 0 && sat.spatial.length === 0;

/** A window surface with nothing on it — what an ARRIVAL materializes when the departure it
 *  follows emptied (and therefore DROPPED) the entry. ONE encoding: `withSatellite` re-drops it
 *  unchanged, so this can never leak a ghost entry. */
const EMPTY_SATELLITE: SatelliteState = { splitTree: null, floats: [], spatial: [], focused: null };

/** Write ONE satellite entry back — `null` (or an emptied surface) DROPS the entry, and an
 *  emptied record drops the whole field: « jamais de fenêtre fantôme », enforced structurally
 *  so no reducer case can forget it. */
const withSatellite = (ws: WorkspaceState, ctxId: string, sat: SatelliteState | null): WorkspaceState => {
  const sats: Record<string, SatelliteState> = {};
  for (const key of Object.keys(ws.satellites ?? {})) if (key !== ctxId) sats[key] = (ws.satellites as Record<string, SatelliteState>)[key];
  if (sat !== null && !isEmptySatellite(sat)) sats[ctxId] = sat;
  const { satellites: _drop, ...rest } = ws;
  void _drop;
  return Object.keys(sats).length > 0 ? { ...rest, satellites: sats } : rest;
};

/** Which surface hosts cell `cellId`? Cell ids are GLOBAL mints — at most one tree owns it. */
const locateCell = (ws: WorkspaceState, cellId: string): string | null => {
  if (findLeaf(ws.splitTree, cellId) !== null) return 'root';
  const sats = ws.satellites;
  if (sats === undefined) return null;
  for (const ctxId of Object.keys(sats)) {
    const t = sats[ctxId].splitTree;
    if (t !== null && findLeaf(t, cellId) !== null) return ctxId;
  }
  return null;
};

/** Detach `paneId` from its placement on WHICHEVER surface hosts it (root: tree tab / float /
 *  spatial / stash; satellite: tree tab / float / spatial). Emptying a root cell closes it
 *  through the sealed canonicalization; emptying the LAST root cell refuses (« toujours ≥ 1
 *  ChartView » is a ROOT rule). A satellite has no such floor: its last cell collapses the
 *  tree to null (floats-only window), and a fully-emptied satellite entry VANISHES. */
const detachPane = (ws: WorkspaceState, paneId: string): WorkspaceState => {
  const loc = locatePane(ws, paneId);
  if (loc === null) return refuse(`pane '${paneId}' has no placement to detach`);
  const placement = loc.placement;
  if (loc.home === 'root') {
    switch (placement.kind) {
      case 'cell': {
        const leaf = findLeaf(ws.splitTree, placement.cellId);
        if (!leaf) return refuse(`cell '${placement.cellId}' vanished`);
        const members = leaf.leaf.group.members.filter((m) => m !== paneId);
        if (members.length === 0) {
          if (leaves(ws.splitTree).length <= 1) return refuse('detaching the last pane of the last cell');
          return { ...ws, splitTree: closeLeaf(ws.splitTree, placement.cellId) };
        }
        const active = leaf.leaf.group.active === paneId ? members[Math.min(placement.index, members.length - 1)] : leaf.leaf.group.active;
        return { ...ws, splitTree: mapLeaf(ws.splitTree, placement.cellId, (l) => ({ ...l, group: { members, active } })) };
      }
      case 'float': return { ...ws, floats: ws.floats.filter((f) => f.id !== paneId) };
      case 'spatial': return { ...ws, spatial: ws.spatial.filter((s) => s.id !== paneId) };
      case 'stash': return { ...ws, stash: ws.stash.filter((s) => s.id !== paneId) };
      default: {
        const never: never = placement;
        return never;
      }
    }
  }
  const sat = satelliteOf(ws, loc.home);
  if (sat === null) return refuse(`satellite '${loc.home}' vanished`);   // unreachable: locatePane just found it
  const focused = sat.focused === paneId ? null : sat.focused;
  switch (placement.kind) {
    case 'cell': {
      const tree = sat.splitTree;
      const leaf = tree !== null ? findLeaf(tree, placement.cellId) : null;
      if (tree === null || !leaf) return refuse(`cell '${placement.cellId}' vanished`);
      const members = leaf.leaf.group.members.filter((m) => m !== paneId);
      if (members.length === 0) {
        // last cell of a SATELLITE tree: no floor here — the tree collapses to null.
        if (leaves(tree).length <= 1) return withSatellite(ws, loc.home, { ...sat, splitTree: null, focused });
        return withSatellite(ws, loc.home, { ...sat, splitTree: closeLeaf(tree, placement.cellId), focused });
      }
      const active = leaf.leaf.group.active === paneId ? members[Math.min(placement.index, members.length - 1)] : leaf.leaf.group.active;
      return withSatellite(ws, loc.home, { ...sat, splitTree: mapLeaf(tree, placement.cellId, (l) => ({ ...l, group: { members, active } })), focused });
    }
    case 'float': return withSatellite(ws, loc.home, { ...sat, floats: sat.floats.filter((f) => f.id !== paneId), focused });
    case 'spatial': return withSatellite(ws, loc.home, { ...sat, spatial: sat.spatial.filter((s) => s.id !== paneId), focused });
    case 'stash': return refuse(`pane '${paneId}' cannot be stashed on a satellite`);   // unreachable: no satellite stash lane
    default: {
      const never: never = placement;
      return never;
    }
  }
};

/** The window-focus a move must PRESERVE when it lands back on ITS OWN surface (seal p21).
 *  detachPane's satellite arm clears `sat.focused` unconditionally — right for a CROSS-surface
 *  departure (the pane leaves; the entry may even vanish), wrong for an INTRA-surface landing:
 *  the ROOT twin keeps the focus through the caller's clearRefs discipline (the #8 estate pin
 *  « dock preserves the held focus »), and the mirror law makes the satellite equal. Read on
 *  the BEFORE state; null for root panes and mints, so the N=1 path neither allocates nor
 *  writes (same reference out of restoreHeldFocus). */
const heldWindowFocus = (ws0: WorkspaceState, paneId: string): string | null => {
  const loc = locatePane(ws0, paneId);
  return loc !== null && loc.home !== 'root' && satelliteOf(ws0, loc.home)?.focused === paneId ? loc.home : null;
};

/** Re-crown after a landing, iff the pane RETURNED to the very satellite it left. */
const restoreHeldFocus = (ws2: WorkspaceState, held: string | null, paneId: string): WorkspaceState => {
  if (held === null) return ws2;
  if (locatePane(ws2, paneId)?.home !== held) return ws2;   // cross-surface: the departure clear stands
  const sat = satelliteOf(ws2, held);
  if (sat === null) return ws2;                              // unreachable: locatePane just found it
  return withSatellite(ws2, held, { ...sat, focused: paneId });
};

/** §13 S4-4 (B) — resolve a placement command's ARRIVAL SURFACE and run its guards.
 *  `home` ABSENT ≡ 'root': every pre-S4-4 payload takes the untouched root path, so byte parity
 *  is MECHANICAL, not asserted. Present ⇒ that window's lane.
 *
 *  THREE refusals, and the second one closes three holes at once:
 *  · an EXPLICIT 'root' — two encodings of one intent would journal the same gesture as two
 *    different byte strings (the `detach-pane` precedent, and the door repeats it);
 *  · an UNKNOWN window — this verb never BIRTHS an entry, unlike detach-pane (which owns the
 *    pop-out gesture). A placement verb that could create one would hand back exactly the ghost
 *    « fenêtre qu'aucun hello ne peut adopter » that the S4-3 (S8) ruling outlawed. Because the
 *    entry must ALREADY exist, the same line also refuses the unadoptable '' namespace (the
 *    state door lets no such key exist) and every Object.prototype name (`satelliteOf` is
 *    hasOwn-guarded) — which is why, unlike detach-pane, no separate reserved-name check is
 *    needed here;
 *  · a pane THAT LIVES SOMEWHERE ELSE (existing pane only) — the STRUCTURAL GUARD. This amends
 *    contract (g): the silent repatriation becomes a LOUD refusal, and crossing a surface stays
 *    the business of the explicit verbs (`detach-pane`/`redock-pane`), whose materialized `from`
 *    makes them rebase-safe. It is also why these two sites carry NO `clearRefs` where their
 *    *-with-pane brothers do: a landing that cannot cross a surface can never strand a root ref
 *    (and the lint reports both stranded forms anyway — `focused unknown`, `focused names a
 *    satellite pane`). A pane with NO placement falls through to `takePane`'s own refusal, so
 *    each condition speaks exactly once. Continuous drift (rect/z/index) stays tolerated — the
 *    inverse reads the BEFORE state. */
const resolveHome = (ws0: WorkspaceState, home: string | undefined, hint = 'omit `home` for the root surface'): string => {
  if (home === undefined) return 'root';
  if (home === 'root') return refuse(`'root' is not a window id (${hint})`);
  if (satelliteOf(ws0, home) === null) return refuse(`satellite '${home}' unknown (a placement never creates a window)`);
  return home;
};

const arrivalHome = (ws0: WorkspaceState, cmd: { readonly paneId: string; readonly paneRecord: PaneRecord | null; readonly home?: string }): string => {
  const home = resolveHome(ws0, cmd.home);
  if (home !== 'root' && cmd.paneRecord === null) {
    const loc = locatePane(ws0, cmd.paneId);
    if (loc !== null && loc.home !== home) {
      return refuse(`pane '${cmd.paneId}' lives on '${loc.home}', not '${home}' (detach-pane/redock-pane cross surfaces)`);
    }
  }
  return home;
};

/** Resolve the source workspace for a *-with-pane command: MINT (record) or MOVE (detach). */
const takePane = (ws: WorkspaceState, paneId: string, paneRecord: PaneRecord | null): WorkspaceState => {
  if (paneRecord !== null) {
    if (ws.panes[paneId] !== undefined) return refuse(`pane '${paneId}' already exists (mint requires a fresh id)`);
    return { ...ws, panes: { ...ws.panes, [paneId]: paneRecord } };
  }
  if (ws.panes[paneId] === undefined) return refuse(`pane '${paneId}' unknown (move requires an existing pane)`);
  return detachPane(ws, paneId);
};

const newLeafFor = (cellId: string, paneId: string): { kind: 'leaf'; id: string; group: TabGroup } =>
  ({ kind: 'leaf', id: cellId, group: { members: [paneId], active: paneId } });

/** Insertion index: null → the collection's default; out-of-range clamps (deterministic). */
const clampIndex = (index: number | null, length: number, fallback: number): number => {
  if (index === null) return fallback;
  if (!Number.isInteger(index)) return refuse(`non-integer insertion index ${index}`);
  return Math.max(0, Math.min(index, length));
};

const requireFreshCell = (ws: WorkspaceState, cellId: string): void => {
  if (locateCell(ws, cellId) !== null) refuse(`cell '${cellId}' already exists (dispatch mints fresh ids)`);
};

/** The tree of a surface — root or satellite. `null` when that window holds none (a satellite
 *  is BORN floats-only: `splitTree: null` is a legal, common shape). */
const homeTree = (ws: WorkspaceState, home: string): SplitTree | null =>
  home === 'root' ? ws.splitTree : satelliteOf(ws, home)?.splitTree ?? null;

/** Map a SURFACE's tree through `f`, refusing with `absent` when that surface holds none. */
const withHomeTree = (ws: WorkspaceState, home: string, f: (tree: SplitTree) => SplitTree, absent: string): WorkspaceState => {
  if (home === 'root') return { ...ws, splitTree: f(ws.splitTree) };
  const sat = satelliteOf(ws, home);
  if (sat === null || sat.splitTree === null) return refuse(absent);
  return withSatellite(ws, home, { ...sat, splitTree: f(sat.splitTree) });
};

/** Map the tree that hosts `cellId` — root or satellite — through `f` (cell ids are global). */
const withHostTree = (ws: WorkspaceState, cellId: string, f: (tree: SplitTree) => SplitTree): WorkspaceState => {
  const home = locateCell(ws, cellId);
  if (home === null) return refuse(`cell '${cellId}' unknown`);
  return withHomeTree(ws, home, f, `cell '${cellId}' unknown`);   // unreachable: locateCell just found it
};

const insertTab = (ws: WorkspaceState, cellId: string, paneId: string, index: number | null, makeActive: boolean): WorkspaceState =>
  withHostTree(ws, cellId, (tree) => mapLeaf(tree, cellId, (leaf) => {
    const members = [...leaf.group.members];
    const at = index === null ? members.length : Math.max(0, Math.min(index, members.length));
    members.splice(at, 0, paneId);
    return { ...leaf, group: { members, active: makeActive ? paneId : leaf.group.active } };
  }));

// ── gutter-with-pane §13bis re-validation (P7 fix) ────────────────────────────────────────────
// The command's (branchPath, index) is a POSITIONAL reference resolved on the pre-drop tree;
// takePane may close the pane's source cell and restructure the tree before insertAtGutter
// runs. Without re-validation this either RAW-THROWS through the never-throw dispatch seam
// (2-pane root collapsing to a leaf) or SILENTLY MISPLACES the insertion (a sibling slot
// vanishing shifts the indices). Immutable trees make the re-validation exact — an untouched
// child keeps its node reference:
//  · all slots ref-identical, or exactly ONE slot replaced 1-for-1 (a deep collapse hoisting
//    a survivor into the same slot) → indices unshifted, insert as commanded;
//  · exactly ONE slot removed (the detached pane's own single-member leaf) → indices past it
//    shift left by one;
//  · anything else (target collapsed, root hoist with axis flip, grandchildren graft) →
//    refuse — never a silent misplacement, never a raw throw (§8 controller contract).

const nodeAtPath = (root: SplitNode, path: BranchPath): SplitNode | null => {
  let node: SplitNode = root;
  for (const i of path) {
    if (node.kind !== 'branch') return null;
    const child = node.children[i];
    if (!child) return null;
    node = child.node;
  }
  return node;
};

const remapGutterIndex = (before: readonly SplitChild[], after: readonly SplitChild[], index: number): number | null => {
  if (after.length === before.length) {
    let diffs = 0;
    for (let i = 0; i < before.length; i++) if (before[i].node !== after[i].node) diffs += 1;
    return diffs <= 1 ? index : null;              // intact, or one slot replaced 1-for-1
  }
  if (after.length === before.length - 1) {
    let removed = -1;                              // the vanished slot (unique: one close per command)
    for (let i = 0, j = 0; i < before.length; i++) {
      if (j < after.length && before[i].node === after[j].node) { j += 1; continue; }
      if (removed !== -1) return null;             // a removal PLUS another divergence — restructured
      removed = i;
    }
    if (removed === -1) return null;
    return index <= removed ? index : index - 1;
  }
  return null;
};

// ── The reducer core ──────────────────────────────────────────────────────────────────────────

const applyToWs = (state: LayoutState, cmd: LayoutCommand): LayoutState => {
  switch (cmd.kind) {
    case 'batch': {
      let next = state;
      for (const sub of cmd.commands) next = applyToWs(next, sub);   // one refusal aborts the whole batch
      return next;
    }
    case 'split-with-pane': {
      const ws0 = activeWs(state);
      requireFreshCell(ws0, cmd.newCellId);
      const held = heldWindowFocus(ws0, cmd.paneId);          // seal p21: intra-surface landings keep the window focus
      const ws1 = takePane(ws0, cmd.paneId, cmd.paneRecord);
      // withHostTree re-locates AFTER the detach (the target may have vanished with its host).
      const ws2 = withHostTree(ws1, cmd.targetCellId, (tree) => splitLeaf(tree, cmd.targetCellId, cmd.direction, newLeafFor(cmd.newCellId, cmd.paneId)));
      // a pane landing on a SATELLITE cell must not keep root focus/maximize (seal p2 HIGH:
      // these kinds are not hub-lint-gated — dirty refs would become canonical).
      return withActiveWs(state, restoreHeldFocus(locateCell(ws2, cmd.newCellId) !== 'root' ? clearRefs(ws2, cmd.paneId) : ws2, held, cmd.paneId));
    }
    case 'gutter-with-pane': {
      const ws0 = activeWs(state);
      requireFreshCell(ws0, cmd.newCellId);
      const b0 = nodeAtPath(ws0.splitTree.root, cmd.branchPath);
      if (b0 === null || b0.kind !== 'branch') return refuse('gutter-with-pane: stale branchPath');
      if (!Number.isInteger(cmd.index) || cmd.index < 0 || cmd.index > b0.children.length) {
        return refuse(`gutter-with-pane: index ${cmd.index} out of [0, ${b0.children.length}]`);
      }
      const ws1 = takePane(ws0, cmd.paneId, cmd.paneRecord);
      const b1 = nodeAtPath(ws1.splitTree.root, cmd.branchPath);
      const index = b1 !== null && b1.kind === 'branch' ? remapGutterIndex(b0.children, b1.children, cmd.index) : null;
      if (index === null) return refuse('gutter-with-pane: the detach restructured the target branch');
      return withActiveWs(state, { ...ws1, splitTree: insertAtGutter(ws1.splitTree, cmd.branchPath, index, newLeafFor(cmd.newCellId, cmd.paneId)) });
    }
    case 'wrap-root-with-pane': {
      const ws0 = activeWs(state);
      requireFreshCell(ws0, cmd.newCellId);
      const ws1 = takePane(ws0, cmd.paneId, cmd.paneRecord);
      // §13bis re-validation (mirror of gutter-with-pane): commandForDrop chose the wrap AXIS
      // as perpendicular to the PRE-detach root. If takePane collapsed a 2-child root by
      // HOISTING a branch survivor, the root orientation FLIPS and the same wrap would dock to
      // the WRONG edge (perpendicular to the new axis — e.g. a north drop landing west). Refuse
      // cleanly (§8, like a self-target drop) rather than mis-dock. The two correct collapse
      // shapes are untouched: a multi-child detach doesn't collapse, and a leaf-promotion
      // collapse keeps the orientation (wrapping the promoted leaf yields the intended split).
      if (ws0.splitTree.rootOrientation !== ws1.splitTree.rootOrientation) {
        return refuse('wrap-root-with-pane: the detach flipped the root axis');
      }
      return withActiveWs(state, { ...ws1, splitTree: wrapRootWithLeaf(ws1.splitTree, cmd.side, newLeafFor(cmd.newCellId, cmd.paneId)) });
    }
    case 'dock-as-tab': {
      const ws0 = activeWs(state);
      const held = heldWindowFocus(ws0, cmd.paneId);          // seal p21: intra-surface landings keep the window focus
      const ws1 = takePane(ws0, cmd.paneId, cmd.paneRecord);
      const ws2 = insertTab(ws1, cmd.toCellId, cmd.paneId, cmd.index, cmd.makeActive);
      // satellite-cell landing clears root refs (seal p2 HIGH); a root landing keeps them
      // (the #8 estate witness pins « dock preserves the held focus »).
      return withActiveWs(state, restoreHeldFocus(locateCell(ws2, cmd.toCellId) !== 'root' ? clearRefs(ws2, cmd.paneId) : ws2, held, cmd.paneId));
    }
    case 'float-pane': {
      const home = arrivalHome(activeWs(state), cmd);
      const float: FloatPlacement = { id: cmd.paneId, x: cmd.rect.x, y: cmd.rect.y, w: cmd.rect.w, h: cmd.rect.h, z: cmd.z, pinned: cmd.pinned };
      if (home !== 'root') {
        // seal p21, EXTENDED: with `home` this becomes a landing site, so it owes the same held
        // focus discipline as the four *-with-pane/detach sites — detachPane clears the
        // satellite's `focused` unconditionally (right for a departure, wrong for a landing
        // that comes straight back). The structural guard makes EVERY move here intra-surface.
        const held = heldWindowFocus(activeWs(state), cmd.paneId);
        const wsS = takePane(activeWs(state), cmd.paneId, cmd.paneRecord);
        const sat = satelliteOf(wsS, home) ?? EMPTY_SATELLITE;   // the departure may have dropped it
        const satFloats = [...sat.floats];
        satFloats.splice(clampIndex(cmd.index, satFloats.length, satFloats.length), 0, float);
        return withActiveWs(state, restoreHeldFocus(withSatellite(wsS, home, { ...sat, floats: satFloats }), held, cmd.paneId));
      }
      const ws1 = takePane(activeWs(state), cmd.paneId, cmd.paneRecord);
      const floats = [...ws1.floats];
      floats.splice(clampIndex(cmd.index, floats.length, floats.length), 0, float);   // default: append
      return withActiveWs(state, { ...ws1, floats });
    }
    case 'lift-spatial': {
      const pose = sanitizeSpatialPose(cmd.placement);
      if (pose === null) return refuse('lift-spatial: non-finite or incoherent placement');
      const home = arrivalHome(activeWs(state), cmd);
      if (home !== 'root') {
        // « lift-spatial en place dans un satellite » — no verb covered it (design (B)); the
        // identity still goes LAST (seal p19) and p21's held focus applies as above.
        const held = heldWindowFocus(activeWs(state), cmd.paneId);
        const wsS = takePane(activeWs(state), cmd.paneId, cmd.paneRecord);
        const sat = satelliteOf(wsS, home) ?? EMPTY_SATELLITE;
        const satSpatial = [...sat.spatial];
        satSpatial.splice(clampIndex(cmd.index, satSpatial.length, satSpatial.length), 0, { ...pose, id: cmd.paneId });
        return withActiveWs(state, restoreHeldFocus(withSatellite(wsS, home, { ...sat, spatial: satSpatial }), held, cmd.paneId));
      }
      const ws1 = takePane(activeWs(state), cmd.paneId, cmd.paneRecord);
      const spatial = [...ws1.spatial];
      // THE IDENTITY GOES LAST (seal p19 HIGH). `sanitizeSpatialPose` spreads the WIRE payload
      // whole, and the door validates the declared members while TOLERATING extra keys
      // (correct, that is forward-compat) — but `id` is an OMITTED member of the payload type,
      // so it is never validated. With the spread AFTER the id, a wire-supplied `id` REPLACED
      // the pane's identity in the lane. Measured on the real hub: the frame passes the door,
      // COMMITS, is rebroadcast and journaled; an id of `'__proto__'` then makes the lint blind
      // (the seal-p3 lie) and the hydration door refuse the welcome in EVERY window — surviving
      // a hub reboot, since normalize does not repair it. A real id puts the SAME pane on two
      // surfaces and makes the gesture non-undoable. One character of order is the whole fix.
      spatial.splice(clampIndex(cmd.index, spatial.length, spatial.length), 0, { ...pose, id: cmd.paneId });
      return withActiveWs(state, { ...ws1, spatial });
    }
    case 'stash-pane': {
      // clearRefs like close-pane: a suspended pane can hold neither focus nor maximize
      // (W5-P6 root cause — a manual stash left ghost refs, persistable inconsistent state).
      const ws1 = clearRefs(detachPane(activeWs(state), cmd.paneId), cmd.paneId);
      const entry: StashEntry = { id: cmd.paneId, lastRect: cmd.lastRect, thumbRef: null };
      const stash = [...ws1.stash];
      stash.splice(clampIndex(cmd.index, stash.length, 0), 0, entry);                 // default: MRU head
      return withActiveWs(state, { ...ws1, stash });
    }
    case 'close-pane': {
      const ws1 = clearRefs(detachPane(activeWs(state), cmd.paneId), cmd.paneId);
      return withActiveWs(state, { ...ws1, panes: withoutPaneRecord(ws1.panes, cmd.paneId) });
    }
    case 'close-cell': {
      const ws0 = activeWs(state);
      const home = locateCell(ws0, cmd.cellId);
      if (home === null) return refuse(`cell '${cmd.cellId}' unknown`);
      let ws1: WorkspaceState;
      let members: readonly string[];
      if (home === 'root') {
        const leaf = findLeaf(ws0.splitTree, cmd.cellId);
        if (!leaf) return refuse(`cell '${cmd.cellId}' unknown`);
        if (leaves(ws0.splitTree).length <= 1) return refuse('closing the last cell');
        members = leaf.leaf.group.members;
        ws1 = { ...ws0, splitTree: closeLeaf(ws0.splitTree, cmd.cellId) };
      } else {
        const sat = satelliteOf(ws0, home);
        const tree = sat === null ? null : sat.splitTree;
        const leaf = tree === null ? null : findLeaf(tree, cmd.cellId);
        if (sat === null || tree === null || leaf === null) return refuse(`cell '${cmd.cellId}' unknown`);
        members = leaf.leaf.group.members;
        // no last-cell floor on a satellite: its tree collapses to null (floats-only window),
        // and an entry emptied whole VANISHES through withSatellite.
        const focused = sat.focused !== null && members.includes(sat.focused) ? null : sat.focused;
        const nextTree = leaves(tree).length <= 1 ? null : closeLeaf(tree, cmd.cellId);
        ws1 = withSatellite(ws0, home, { ...sat, splitTree: nextTree, focused });
      }
      for (const paneId of members) {
        ws1 = clearRefs(ws1, paneId);
        ws1 = { ...ws1, panes: withoutPaneRecord(ws1.panes, paneId) };
      }
      return withActiveWs(state, ws1);
    }
    case 'move-tab': {
      const ws0 = activeWs(state);
      const from = locatePane(ws0, cmd.paneId);
      if (from === null || from.placement.kind !== 'cell') return refuse(`pane '${cmd.paneId}' is not a tab`);
      const held = heldWindowFocus(ws0, cmd.paneId);          // seal p21: intra-surface landings keep the window focus
      const ws1 = detachPane(ws0, cmd.paneId);
      const ws2 = insertTab(ws1, cmd.toCellId, cmd.paneId, cmd.index, cmd.makeActive);
      // satellite-cell landing clears root refs (seal p2 HIGH — same law as dock-as-tab).
      return withActiveWs(state, restoreHeldFocus(locateCell(ws2, cmd.toCellId) !== 'root' ? clearRefs(ws2, cmd.paneId) : ws2, held, cmd.paneId));
    }
    case 'set-active-tab': {
      const ws0 = activeWs(state);
      return withActiveWs(state, withHostTree(ws0, cmd.cellId, (tree) => {
        const leaf = findLeaf(tree, cmd.cellId);
        if (!leaf || !leaf.leaf.group.members.includes(cmd.paneId)) return refuse(`pane '${cmd.paneId}' is not a member of '${cmd.cellId}'`);
        return mapLeaf(tree, cmd.cellId, (l) => ({ ...l, group: { ...l.group, active: cmd.paneId } }));
      }));
    }
    case 'move-float':
    case 'set-float-z':
    case 'pin-float': {
      const ws0 = activeWs(state);
      const loc = locatePane(ws0, cmd.paneId);
      if (loc === null || loc.placement.kind !== 'float') return refuse(`pane '${cmd.paneId}' is not floating`);
      const { placement: prev, index: at } = loc.placement;
      const next: FloatPlacement = cmd.kind === 'move-float'
        ? { ...prev, x: cmd.rect.x, y: cmd.rect.y, w: cmd.rect.w, h: cmd.rect.h }
        : cmd.kind === 'set-float-z' ? { ...prev, z: cmd.z } : { ...prev, pinned: cmd.pinned };
      if (loc.home === 'root') return withActiveWs(state, { ...ws0, floats: ws0.floats.map((f, i) => (i === at ? next : f)) });
      const sat = satelliteOf(ws0, loc.home);
      if (sat === null) return refuse(`satellite '${loc.home}' vanished`);   // unreachable: locatePane just found it
      return withActiveWs(state, withSatellite(ws0, loc.home, { ...sat, floats: sat.floats.map((f, i) => (i === at ? next : f)) }));
    }
    case 'update-spatial': {
      const pose = sanitizeSpatialPose(cmd.placement);
      if (pose === null) return refuse('update-spatial: non-finite or incoherent placement');
      const ws0 = activeWs(state);
      const loc = locatePane(ws0, cmd.paneId);
      if (loc === null || loc.placement.kind !== 'spatial') return refuse(`pane '${cmd.paneId}' is not spatial`);
      const at = loc.placement.index;
      if (loc.home === 'root') return withActiveWs(state, { ...ws0, spatial: ws0.spatial.map((s, i) => (i === at ? { ...pose, id: cmd.paneId } : s)) });
      const sat = satelliteOf(ws0, loc.home);
      if (sat === null) return refuse(`satellite '${loc.home}' vanished`);   // unreachable: locatePane just found it
      return withActiveWs(state, withSatellite(ws0, loc.home, { ...sat, spatial: sat.spatial.map((s, i) => (i === at ? { ...pose, id: cmd.paneId } : s)) }));
    }
    // §13 S4-4 (D): the branchPath is POSITIONAL — it means nothing without the tree it walks.
    // `home` ABSENT ≡ root (byte parity); present ⇒ that window's tree, and a window that no
    // longer holds one REFUSES. NEVER a `?? 'root'` fallback: a `home` that vanished at the
    // rebase would silently re-aim the gesture at the MAIN window's sashes.
    case 'sash': {
      const ws0 = activeWs(state);
      const home = resolveHome(ws0, cmd.home);
      return withActiveWs(state, withHomeTree(ws0, home, (tree) => transferWeight(tree, cmd.branchPath, cmd.seam, cmd.deltaFraction), `satellite '${home}' holds no tree`));
    }
    case 'set-branch-weights': {
      const ws0 = activeWs(state);
      const home = resolveHome(ws0, cmd.home);
      return withActiveWs(state, withHomeTree(ws0, home, (tree) => withBranchWeights(tree, cmd.branchPath, cmd.weights), `satellite '${home}' holds no tree`));
    }
    case 'set-pane-meta': {
      const ws0 = activeWs(state);
      const record = ws0.panes[cmd.paneId];
      if (record === undefined) return refuse(`pane '${cmd.paneId}' unknown`);
      // P6 S6: contentRef is an OPTIONAL member of the meta family (absent = unchanged — every
      // pre-S6 caller stays byte-identical). The toolbar write-back (asset/tf change on a
      // chart pane) rides this so a reload restores EVERY cell's asset:tf (owner ruling R-B).
      return withActiveWs(state, { ...ws0, panes: { ...ws0.panes, [cmd.paneId]: { ...record, linkGroup: cmd.linkGroup, alwaysSolid: cmd.alwaysSolid, contentRef: cmd.contentRef ?? record.contentRef } } });
    }
    case 'set-maximized': {
      const ws0 = activeWs(state);
      if (cmd.paneId !== null && ws0.panes[cmd.paneId] === undefined) return refuse(`pane '${cmd.paneId}' unknown`);
      if (cmd.paneId !== null) {
        // maximize is a ROOT-VIEW notion (SatelliteState carries none in v1) — a root
        // `maximized` naming an off-surface pane would maximize an absent pane in the view.
        const loc = locatePane(ws0, cmd.paneId);
        if (loc !== null && loc.home !== 'root') return refuse(`pane '${cmd.paneId}' lives on a satellite (maximize is root-only)`);
      }
      return withActiveWs(state, { ...ws0, maximized: cmd.paneId });
    }
    case 'set-focused': {
      const ws0 = activeWs(state);
      if (cmd.paneId !== null && ws0.panes[cmd.paneId] === undefined) return refuse(`pane '${cmd.paneId}' unknown`);
      // Routed by the pane's HOME: a satellite pane holds ITS window's focus (the root field
      // never names an off-surface pane). `null` clears the ROOT focus (v1 — a satellite
      // clears its own on departure/close; S4-4 revisits if the view needs an explicit clear).
      if (cmd.paneId !== null) {
        const loc = locatePane(ws0, cmd.paneId);
        const at = loc === null ? 'root' : loc.home;
        // ★ S4-4b — quand un pane EST nommé, le rider n'est PAS un déplaceur : c'est un GARDE
        // STRUCTUREL (« je crois que ce pane est chez moi »). S'il se trompe, refus BRUYANT plutôt
        // qu'écrire le focus d'une AUTRE fenêtre — le précédent `arrivalHome` de (B), à la lettre.
        if (cmd.home !== undefined) {
          const named = resolveHome(ws0, cmd.home, 'omit `home` when a pane names the surface');
          if (named !== at) return refuse(`pane '${cmd.paneId}' lives on '${at}', not '${named}'`);
        }
        if (loc !== null && at !== 'root') {
          const sat = satelliteOf(ws0, at);
          if (sat === null) return refuse(`satellite '${at}' vanished`);   // unreachable: locatePane just found it
          return withActiveWs(state, withSatellite(ws0, at, { ...sat, focused: cmd.paneId }));
        }
        return withActiveWs(state, { ...ws0, focused: cmd.paneId });
      }
      // ★ LE CLEAR — le SEUL cas qui ne nomme aucun pane, donc le seul qui ait besoin du rider pour
      // se router. C'est la révision que la v1 avait nommée ici même (« S4-4 revisits if the view
      // needs an explicit clear ») : 4b en a créé le besoin, puisqu'une fenêtre secondaire rend
      // enfin quelque chose à cliquer, et son clic dans le vide effaçait le focus DE LA RACINE.
      const clearAt = resolveHome(ws0, cmd.home);
      if (clearAt !== 'root') {
        const sat = satelliteOf(ws0, clearAt);
        if (sat === null) return refuse(`satellite '${clearAt}' vanished`);   // unreachable: resolveHome checked
        return withActiveWs(state, withSatellite(ws0, clearAt, { ...sat, focused: null }));
      }
      return withActiveWs(state, { ...ws0, focused: null });
    }
    case 'set-slot-entries': {
      const ws0 = activeWs(state);
      // An EMPTY slot is an ABSENT key (I-LM3: empty ⇒ zero), which also makes the inverse of
      // « set on a previously-absent slot » land back on the exact original shape.
      const slots: Record<string, readonly SlotContribution[]> = {};
      for (const key of Object.keys(ws0.slots)) if (key !== cmd.slotId) slots[key] = ws0.slots[key];
      if (cmd.entries.length > 0) slots[cmd.slotId] = cmd.entries;
      return withActiveWs(state, { ...ws0, slots });
    }
    case 'set-slot-flow': {
      const ws0 = activeWs(state);
      // Same absent-key discipline as slots: a null mode returns the slot to its geometry
      // default, and an all-default map is an ABSENT field (byte-exact inverse round-trips).
      const flow: Record<string, 'grow' | 'scroll'> = {};
      for (const [key, v] of Object.entries(ws0.slotFlow ?? {})) if (key !== cmd.slotId) flow[key] = v;
      if (cmd.mode !== null) flow[cmd.slotId] = cmd.mode;
      const { slotFlow: _drop, ...rest } = ws0;
      void _drop;
      return withActiveWs(state, Object.keys(flow).length > 0 ? { ...rest, slotFlow: flow } : rest);
    }
    case 'detach-pane': {
      const ws0 = activeWs(state);
      if (cmd.toWindow === 'root') return refuse(`detach-pane: 'root' is not a window (redock-pane is the return path)`);
      // Object.prototype member names refuse as window keys even on LOCAL dispatch (the wire
      // door repeats this): '__proto__' assignment would silently swap the record's prototype
      // and the landing would evaporate — an orphaned pane record.
      if (Object.hasOwn(Object.prototype, cmd.toWindow)) return refuse(`detach-pane: reserved window id '${cmd.toWindow}'`);
      const loc = locatePane(ws0, cmd.paneId);
      if (loc === null) return refuse(`pane '${cmd.paneId}' unknown`);
      const p = loc.placement;
      if (p.kind === 'stash') return refuse(`pane '${cmd.paneId}' is stashed (detach lives on visible panes)`);
      // Structural rebase guard: a detach replayed over a world where the pane MOVED
      // (kind or cell changed) refuses — dropped by the fold, never applied sideways.
      // Continuous drift (rect/z/index) is tolerated: the inverse reads the before state.
      if (cmd.from.kind !== p.kind || (cmd.from.kind === 'cell' && p.kind === 'cell' && cmd.from.cellId !== p.cellId)) {
        return refuse(`detach-pane: stale 'from' (pane '${cmd.paneId}' moved since dispatch)`);
      }
      const held = heldWindowFocus(ws0, cmd.paneId);          // seal p21: detach to MY OWN window keeps its focus (the S4-4 T2 gesture)
      const ws1 = clearRefs(detachPane(ws0, cmd.paneId), cmd.paneId);
      const sat0 = satelliteOf(ws1, cmd.toWindow) ?? EMPTY_SATELLITE;   // first arrival BIRTHS the entry
      const float: FloatPlacement = { id: cmd.paneId, x: cmd.rect.x, y: cmd.rect.y, w: cmd.rect.w, h: cmd.rect.h, z: cmd.z, pinned: false };
      const floats = [...sat0.floats];
      floats.splice(clampIndex(cmd.index, floats.length, floats.length), 0, float);   // default: append
      return withActiveWs(state, restoreHeldFocus(withSatellite(ws1, cmd.toWindow, { ...sat0, floats }), held, cmd.paneId));
    }
    case 'redock-pane': {
      const ws0 = activeWs(state);
      const loc = locatePane(ws0, cmd.paneId);
      if (loc === null) return refuse(`pane '${cmd.paneId}' unknown`);
      if (loc.home === 'root') return refuse(`pane '${cmd.paneId}' is not detached (redock is the return path)`);
      const ws1 = detachPane(ws0, cmd.paneId);         // leaves the satellite (entry vanishes when emptied)
      if (cmd.to.kind === 'float') {
        const float: FloatPlacement = { id: cmd.paneId, x: cmd.to.rect.x, y: cmd.to.rect.y, w: cmd.to.rect.w, h: cmd.to.rect.h, z: cmd.to.z, pinned: cmd.to.pinned };
        const floats = [...ws1.floats];
        floats.splice(clampIndex(cmd.to.index, floats.length, floats.length), 0, float);
        return withActiveWs(state, { ...ws1, floats });
      }
      // targeted dock: the cell must be a ROOT cell (insertTab alone would also find a
      // satellite cell — redock is the return-to-main path by definition).
      if (findLeaf(ws1.splitTree, cmd.to.toCellId) === null) return refuse(`cell '${cmd.to.toCellId}' is not a root cell`);
      return withActiveWs(state, insertTab(ws1, cmd.to.toCellId, cmd.paneId, cmd.to.index, cmd.to.makeActive));
    }
    case 'seed-window-cell': {
      const ws0 = activeWs(state);
      const home = resolveHome(ws0, cmd.toWindow, 'the root surface always holds a tree');
      if (homeTree(ws0, home) !== null) return refuse(`window '${home}' already holds a tree (seed-window-cell births the FIRST one)`);
      requireFreshCell(ws0, cmd.cellId);                     // cell ids are GLOBAL mints
      const loc = locatePane(ws0, cmd.paneId);
      if (loc === null) return refuse(`pane '${cmd.paneId}' unknown`);
      // The pane must ALREADY be in this window — a seed is not a mover. A STASHED pane is
      // caught by this very line (the stash lane is ROOT-level: `locatePane` homes it to 'root',
      // and no satellite has one), so it needs no separate refusal.
      if (loc.home !== home) return refuse(`pane '${cmd.paneId}' lives on '${loc.home}', not in window '${home}' (detach-pane brings it over first)`);
      const held = heldWindowFocus(ws0, cmd.paneId);          // seal p21: an intra-window landing
      const ws1 = detachPane(ws0, cmd.paneId);                // MOVE FIRST (see the type comment)
      const sat = satelliteOf(ws1, home) ?? EMPTY_SATELLITE;  // the departure may have dropped it
      // 'row' — the same first-tree axis `defaultWorkspace()` gives the root surface; the first
      // split then chooses its own direction, exactly as on root.
      const seeded = { ...sat, splitTree: { root: newLeafFor(cmd.cellId, cmd.paneId), rootOrientation: 'row' as const } };
      return withActiveWs(state, restoreHeldFocus(withSatellite(ws1, home, seeded), held, cmd.paneId));
    }
    case 'close-window': {
      const ws0 = activeWs(state);
      const sat = satelliteOf(ws0, cmd.ctxId);
      if (sat === null) return refuse(`window '${cmd.ctxId}' unknown`);
      // Deterministic order (replay-safe): floats by satellite z ascending (stable sort),
      // then tree panes in leaves() order, then spatial in array order.
      const floatsSorted = [...sat.floats].sort((a, b) => a.z - b.z);
      const treePanes: string[] = [];
      if (sat.splitTree !== null) for (const leaf of leaves(sat.splitTree)) treePanes.push(...leaf.group.members);
      const spatialIds = sat.spatial.map((s) => s.id);
      const ws1 = withSatellite(ws0, cmd.ctxId, null);
      if (cmd.panes === 'refloat') {
        // floats keep their rects and RE-STACK above the root's top z (relative order kept);
        // tree/spatial panes have no root rect — deterministic cascade (the demote pattern).
        const topZ = ws1.floats.reduce((m, f) => (f.z > m ? f.z : m), 0);
        let z = topZ;
        let cascade = 0;
        const landed: FloatPlacement[] = [];
        for (const f of floatsSorted) landed.push({ ...f, z: ++z });
        for (const id of [...treePanes, ...spatialIds]) {
          landed.push({ id, x: 24 + 16 * cascade, y: 24 + 16 * cascade, w: 320, h: 240, z: ++z, pinned: false });
          cascade += 1;
        }
        return withActiveWs(state, { ...ws1, floats: [...ws1.floats, ...landed] });
      }
      // 'stash' (opt-in): entries land at the MRU head as one block, same deterministic order.
      const entries: StashEntry[] = [
        ...floatsSorted.map((f): StashEntry => ({ id: f.id, lastRect: { x: f.x, y: f.y, w: f.w, h: f.h }, thumbRef: null })),
        ...[...treePanes, ...spatialIds].map((id): StashEntry => ({ id, lastRect: null, thumbRef: null })),
      ];
      return withActiveWs(state, { ...ws1, stash: [...entries, ...ws1.stash] });
    }
    case 'add-workspace': {
      if (state.workspaces.some((w) => w.name === cmd.name)) return refuse(`workspace '${cmd.name}' already exists`);
      const workspaces = [...state.workspaces];
      workspaces.splice(clampIndex(cmd.index, workspaces.length, workspaces.length), 0, { name: cmd.name, thumbRef: null, layout: cmd.layout });
      return { ...state, workspaces, activeWorkspace: cmd.makeActive ? cmd.name : state.activeWorkspace };
    }
    case 'remove-workspace': {
      if (state.workspaces.length <= 1) return refuse('removing the last workspace');
      if (!state.workspaces.some((w) => w.name === cmd.name)) return refuse(`workspace '${cmd.name}' unknown`);
      const workspaces = state.workspaces.filter((w) => w.name !== cmd.name);
      const activeWorkspace = state.activeWorkspace === cmd.name ? workspaces[0].name : state.activeWorkspace;
      return { ...state, workspaces, activeWorkspace };
    }
    case 'rename-workspace': {
      if (!state.workspaces.some((w) => w.name === cmd.from)) return refuse(`workspace '${cmd.from}' unknown`);
      if (state.workspaces.some((w) => w.name === cmd.to)) return refuse(`workspace '${cmd.to}' already exists`);
      return {
        ...state,
        workspaces: state.workspaces.map((w) => (w.name === cmd.from ? { ...w, name: cmd.to } : w)),
        activeWorkspace: state.activeWorkspace === cmd.from ? cmd.to : state.activeWorkspace,
      };
    }
    case 'switch-workspace': {
      if (!state.workspaces.some((w) => w.name === cmd.name)) return refuse(`workspace '${cmd.name}' unknown`);
      return { ...state, activeWorkspace: cmd.name };
    }
    case 'set-thumb': {
      if (!state.workspaces.some((w) => w.name === cmd.name)) return refuse(`workspace '${cmd.name}' unknown`);
      return { ...state, workspaces: state.workspaces.map((w) => (w.name === cmd.name ? { ...w, thumbRef: cmd.thumbRef } : w)) };
    }
    case 'replace-layout':
      return withActiveWs(state, cmd.layout);
    default: {
      // seal S4-3 p11 HIGH (measured): this exhaustiveness arm made an unknown kind BECOME
      // the state — the command object replaced the LayoutState (served 3 panes → 1,
      // COMPACTED with dropped=0; a later record then raw-threw and the hub never booted;
      // and the fold erased `version` BEFORE the p10 fence read it, compacting the wreck
      // OVER a provably-newer snapshot). The journal replay is the ONE intake with no door
      // (graved below at the repair pass) — a rolled-back build folding a newer build's
      // kind (S4-4's seed-window-cell is the dated producer) hits all four arms; the IDB
      // survives the rollback and the buildSeq drain only protects against LIVE hubs.
      // Compile-time exhaustiveness stays (the never binding); the runtime becomes total:
      // refuse → applied:false. [R37] measured: routed through the refusal channel, an
      // unknown kind was a contiguous NO-OP — the healthy tail applied over the skipped
      // effect and the fold COMPACTED as canonical (dropped=[3], a pane created by rev 5
      // kept, x=777 served) while three texts promised torn-tail truncation. The truncation
      // now lives where the record ENTERS: both replay folds door each record on
      // INTERPRETABILITY — isKnownCommandKind (the closed union) + a throw-belt around
      // apply — BEFORE folding (uninterpretable = a hole, ends the valid prefix; the full
      // wire shape would burn acked history behind every door-tightening).
      // This arm remains the LIVE-path belt, where refuse → a loud reject is the law.
      const never: never = cmd;
      void never;
      // [R37] describe by typeof, never by evaluation: String(kind) on a hostile kind (a
      // Symbol.toPrimitive that throws) turned this REFUSAL into a raw throw — a refusal
      // path must be total over the very values it refuses.
      const k = (cmd as { kind?: unknown }).kind;
      return refuse(`unknown command kind '${typeof k === 'string' ? k : `a ${typeof k}`}'`);
    }
  }
};

/** The rebase-facing core: applies or REFUSES (never throws for a refused command). */
export function tryApplyCommand(state: LayoutState, cmd: LayoutCommand): { state: LayoutState; applied: boolean; reason?: string } {
  try {
    return { state: applyToWs(state, cmd), applied: true };
  } catch (err) {
    if (err instanceof CommandRefused) return { state, applied: false, reason: err.message };
    throw err;                                         // real bugs stay loud
  }
}

/** The local-dispatch facing reducer: a refused command is a dispatcher bug — fail loud. */
export function applyCommand(state: LayoutState, cmd: LayoutCommand): LayoutState {
  return applyToWs(state, cmd);
}

/** §13bis optimistic rebase: fold the in-flight commands over a fresh canonical, dropping the
 *  refused ones (minted-id collisions make structural replays naturally idempotent). */
export function rebase(canonical: LayoutState, inFlight: readonly LayoutCommand[]): { state: LayoutState; dropped: readonly LayoutCommand[] } {
  let state = canonical;
  const dropped: LayoutCommand[] = [];
  for (const cmd of inFlight) {
    const r = tryApplyCommand(state, cmd);
    state = r.state;
    if (!r.applied) dropped.push(cmd);
  }
  return { state, dropped };
}

// ── Inverses (§13bis — computed from the BEFORE state, total) ─────────────────────────────────

const replaceInverse = (state: LayoutState): LayoutCommand =>
  ({ kind: 'replace-layout', layout: activeWs(state), scope: STRUCTURAL });

/** A tab landing with makeActive OVERWRITES the destination cell's active tab, and the
 *  inverse's detach re-activates a POSITIONAL neighbour — the prior active must be restored
 *  explicitly (batch a set-active-tab after the granular inverse). No-ops when the pane was
 *  already the active one, or when the granular inverse is a replace-layout (already exact). */
const withPriorActiveRestore = (state: LayoutState, toCellId: string, makeActive: boolean, paneId: string, granular: LayoutCommand): LayoutCommand => {
  if (!makeActive || granular.kind === 'replace-layout') return granular;
  const ws0 = activeWs(state);
  const home = locateCell(ws0, toCellId);              // the target may be a SATELLITE cell
  const tree = home === null ? null : home === 'root' ? ws0.splitTree : satelliteOf(ws0, home)?.splitTree ?? null;
  const leaf = tree === null ? null : findLeaf(tree, toCellId);
  if (leaf === null) return granular;                  // fresh-cell targets have no prior active
  const prior = leaf.leaf.group.active;
  if (prior === paneId) return granular;
  return {
    kind: 'batch',
    commands: [granular, { kind: 'set-active-tab', cellId: toCellId, paneId: prior, scope: STRUCTURAL }],
    scope: STRUCTURAL,
  };
};

/** Inverse of MOVING `paneId` away: exact placement restore — UNLESS the source is a
 *  single-member cell (the detach will CLOSE it; docking back into a vanished cell would
 *  refuse) or a SATELLITE surface (cross-surface restores are structurally compound in v1)
 *  → the replace-layout fallback carries the exact shape. */
const moveInverse = (state: LayoutState, paneId: string): LayoutCommand => {
  const ws = activeWs(state);
  const loc = locatePane(ws, paneId);
  if (loc !== null && loc.home !== 'root') return replaceInverse(state);
  const placement = loc === null ? null : loc.placement;
  if (placement !== null && placement.kind === 'cell') {
    const leaf = findLeaf(ws.splitTree, placement.cellId);
    if (leaf !== null && leaf.leaf.group.members.length === 1) return replaceInverse(state);
  }
  // THE DUAL of the (g) law (seal p9): the law reads « every clearRefs FORWARD has its coarse
  // inverse guard » — but a command EMITTED AS AN INVERSE is a forward when it applies. The
  // only restore command whose forward clearRefs UNCONDITIONALLY is stash-pane (W5-P6), so
  // un-stashing a pane that legally holds the root focus/maximize (a stashed pane passes the
  // focus-return target test, and lints clean) would undo into a state that DESTROYS it —
  // and the redo never brings it back. Coarse here, exactly as the stash-pane forward arm.
  if (placement !== null && placement.kind === 'stash' && (ws.focused === paneId || ws.maximized === paneId)) {
    return replaceInverse(state);
  }
  return restorePlacementCommand(ws, paneId);
};

/** The command that re-places `paneId` exactly where it lives in `ws` (the *-with-pane undo). */
const restorePlacementCommand = (ws: WorkspaceState, paneId: string): LayoutCommand => {
  const placement = placementOf(ws, paneId);
  if (placement === null) return refuse(`pane '${paneId}' has no placement to restore`);
  switch (placement.kind) {
    case 'cell':
      return { kind: 'dock-as-tab', paneId, toCellId: placement.cellId, index: placement.index, makeActive: placement.active, paneRecord: null, scope: paneScope(paneId) };
    case 'float': {
      const f = placement.placement;
      return { kind: 'float-pane', paneId, rect: { x: f.x, y: f.y, w: f.w, h: f.h }, z: f.z, pinned: f.pinned, paneRecord: null, index: placement.index, scope: paneScope(paneId) };
    }
    case 'spatial': {
      const { id, ...rest } = placement.placement;
      void id;
      return { kind: 'lift-spatial', paneId, placement: rest, paneRecord: null, index: placement.index, scope: paneScope(paneId) };
    }
    case 'stash':
      // v1 stash thumbRefs are always null (their setter arrives with the palier-2 vignette
      // command) — the index makes the restore array-order EXACT.
      return { kind: 'stash-pane', paneId, lastRect: placement.entry.lastRect, index: placement.index, scope: paneScope(paneId) };
    default: {
      const never: never = placement;
      return never;
    }
  }
};

/**
 * The exact-or-correct inverse of `cmd` against the state it is ABOUT to be applied to.
 * Pane-local / tab / sash / workspace ops invert exactly; destructive or compound-structural
 * ops fall back to `replace-layout { old workspace }` — coarse, correct by construction.
 */
export function invertCommand(state: LayoutState, cmd: LayoutCommand): LayoutCommand {
  const ws = (): WorkspaceState => activeWs(state);
  switch (cmd.kind) {
    case 'batch': {
      let cursor = state;
      const inverses: LayoutCommand[] = [];
      for (const sub of cmd.commands) {
        inverses.push(invertCommand(cursor, sub));
        cursor = applyToWs(cursor, sub);
      }
      inverses.reverse();
      return { kind: 'batch', commands: inverses, scope: cmd.scope };
    }
    case 'split-with-pane':
    case 'gutter-with-pane':
    case 'wrap-root-with-pane':
      // Minted pane: closing the fresh cell destroys it (undo of a mint destroys). Moved pane:
      // the whole tree edit + prior placement is compound — replace-layout is the honest exact
      // inverse for the structural class.
      return replaceInverse(state);
    case 'dock-as-tab': {
      const wsD = ws();
      // satellite landing clearRefs the departing pane (seal p2-1) — the granular inverse
      // would not rematerialize root focus/maximize (seal p3 HIGH, mirror of detach/redock).
      if ((wsD.focused === cmd.paneId || wsD.maximized === cmd.paneId) && locateCell(wsD, cmd.toCellId) !== 'root') return replaceInverse(state);
      const granular = cmd.paneRecord !== null
        ? { kind: 'close-pane', paneId: cmd.paneId, scope: paneScope(cmd.paneId) } as LayoutCommand
        : moveInverse(state, cmd.paneId);
      return withPriorActiveRestore(state, cmd.toCellId, cmd.makeActive, cmd.paneId, granular);
    }
    case 'float-pane':
    case 'lift-spatial': {
      if (cmd.paneRecord !== null) return { kind: 'close-pane', paneId: cmd.paneId, scope: paneScope(cmd.paneId) };
      return moveInverse(state, cmd.paneId);
    }
    case 'stash-pane': {
      // the forward always clearRefs (W5-P6) — a granular unstash would not restore a
      // focus/maximize riding the pane (seal p3 LOW, the same one-step-undo law).
      const wsS = ws();
      if (wsS.focused === cmd.paneId || wsS.maximized === cmd.paneId) return replaceInverse(state);
      return moveInverse(state, cmd.paneId);
    }
    case 'detach-pane': {
      // Exact when the pane leaves the ROOT as a float or a SURVIVING cell tab (redock-pane
      // is the exact return); single-member cells (the tree reshapes), spatial origins
      // (RedockTarget has no spatial arm) and satellite origins (cross-surface compound)
      // fall back to replace-layout — coarse, correct by construction.
      const ws0 = ws();
      const loc = locatePane(ws0, cmd.paneId);
      if (loc === null || loc.home !== 'root') return replaceInverse(state);
      // the forward clearRefs the departing pane's root focus/maximize — a granular redock
      // would not rematerialize them (seal p2 HIGH: one-step undo must restore view-state).
      if (ws0.focused === cmd.paneId || ws0.maximized === cmd.paneId) return replaceInverse(state);
      const p = loc.placement;
      if (p.kind === 'float') {
        const f = p.placement;
        return { kind: 'redock-pane', paneId: cmd.paneId, to: { kind: 'float', rect: { x: f.x, y: f.y, w: f.w, h: f.h }, z: f.z, pinned: f.pinned, index: p.index }, scope: cmd.scope };
      }
      if (p.kind === 'cell') {
        const leaf = findLeaf(ws0.splitTree, p.cellId);
        if (leaf === null || leaf.leaf.group.members.length === 1) return replaceInverse(state);
        // wasActive round-trips positionally: makeActive true re-crowns the pane, false
        // leaves the post-detach active (the positional neighbour) crowned — both exact.
        return { kind: 'redock-pane', paneId: cmd.paneId, to: { kind: 'cell', toCellId: p.cellId, index: p.index, makeActive: p.active }, scope: cmd.scope };
      }
      return replaceInverse(state);
    }
    case 'redock-pane': {
      // The inverse RE-DETACHES from the root spot the redock lands on (= cmd.to,
      // materialized as `from` with no post-state read) back to the origin window at the
      // origin float position. Only a NON-PINNED float origin round-trips exactly (v1
      // arrival is always float+unpinned); docked/spatial/pinned origins are compound.
      const ws0 = ws();
      const loc = locatePane(ws0, cmd.paneId);
      if (loc === null || loc.home === 'root') return replaceInverse(state);   // forward will refuse
      // the forward's detachPane clears the satellite's focus when it names this pane —
      // a granular re-detach would not restore it (seal p2 HIGH, mirror of the detach guard).
      if (satelliteOf(ws0, loc.home)?.focused === cmd.paneId) return replaceInverse(state);
      const p = loc.placement;
      if (p.kind !== 'float' || p.placement.pinned) return replaceInverse(state);
      const f = p.placement;
      let from: DetachedFrom;
      if (cmd.to.kind === 'float') {
        from = { kind: 'float', rect: cmd.to.rect, z: cmd.to.z, pinned: cmd.to.pinned };
      } else {
        const leaf = findLeaf(ws0.splitTree, cmd.to.toCellId);
        if (leaf === null) return replaceInverse(state);                       // forward will refuse
        const len = leaf.leaf.group.members.length;
        const at = cmd.to.index === null ? len : Math.max(0, Math.min(cmd.to.index, len));
        from = { kind: 'cell', cellId: cmd.to.toCellId, index: at, wasActive: cmd.to.makeActive };
      }
      const granular: LayoutCommand = {
        kind: 'detach-pane', paneId: cmd.paneId, toWindow: loc.home,
        rect: { x: f.x, y: f.y, w: f.w, h: f.h }, z: f.z, index: p.index, from, scope: cmd.scope,
      };
      // a makeActive dock overwrites the target cell's crown — restore the prior explicitly
      // (the dock-as-tab doctrine; the detach inverse re-activates only a positional neighbour).
      return cmd.to.kind === 'cell'
        ? withPriorActiveRestore(state, cmd.to.toCellId, cmd.to.makeActive, cmd.paneId, granular)
        : granular;
    }
    case 'seed-window-cell': {
      // The pane came from THIS window's float or spatial lane (a tree cannot pre-exist), and
      // the EXACT restore is precisely what (B)'s `home` rider expresses: re-floating it empties
      // the sole cell, and detachPane's satellite arm collapses that tree back to null — no
      // floor there, so the round-trip is byte-exact. Nothing is cleared by the forward (an
      // intra-window landing keeps the window focus, and no root ref may name a satellite pane),
      // so the granular inverse owes law (g) nothing.
      const loc = locatePane(ws(), cmd.paneId);
      if (loc === null || loc.home !== cmd.toWindow) return replaceInverse(state);
      const p = loc.placement;
      if (p.kind === 'float') {
        const f = p.placement;
        return { kind: 'float-pane', paneId: cmd.paneId, rect: { x: f.x, y: f.y, w: f.w, h: f.h }, z: f.z, pinned: f.pinned, paneRecord: null, index: p.index, home: cmd.toWindow, scope: paneScope(cmd.paneId) };
      }
      if (p.kind === 'spatial') {
        const { id, ...rest } = p.placement;
        void id;
        return { kind: 'lift-spatial', paneId: cmd.paneId, placement: rest, paneRecord: null, index: p.index, home: cmd.toWindow, scope: paneScope(cmd.paneId) };
      }
      return replaceInverse(state);
    }
    case 'close-window':
      return replaceInverse(state);
    case 'move-tab': {
      const wsM = ws();
      // same satellite-landing coarse guard as dock-as-tab (seal p3 HIGH).
      if ((wsM.focused === cmd.paneId || wsM.maximized === cmd.paneId) && locateCell(wsM, cmd.toCellId) !== 'root') return replaceInverse(state);
      // moveInverse carries the mono-member-cell guard: moving the LAST tab out closes its
      // cell, so docking back would refuse — the replace-layout fallback carries the tree.
      const granular = moveInverse(state, cmd.paneId);
      return withPriorActiveRestore(state, cmd.toCellId, cmd.makeActive, cmd.paneId, granular);
    }
    case 'close-pane':
    case 'close-cell':
    case 'replace-layout':
      return replaceInverse(state);
    case 'set-active-tab': {
      const ws0 = ws();
      const home = locateCell(ws0, cmd.cellId);        // the cell may live on a satellite
      const tree = home === null ? null : homeTree(ws0, home);
      const leaf = tree === null ? null : findLeaf(tree, cmd.cellId);
      if (!leaf) return replaceInverse(state);
      return { kind: 'set-active-tab', cellId: cmd.cellId, paneId: leaf.leaf.group.active, scope: cmd.scope };
    }
    case 'move-float':
    case 'set-float-z':
    case 'pin-float': {
      // the lens finds the float on WHICHEVER surface hosts it — the inverse command is
      // pane-addressed, so its re-apply routes back to the same surface by itself.
      const loc = locatePane(ws(), cmd.paneId);
      if (loc === null || loc.placement.kind !== 'float') return replaceInverse(state);
      const f = loc.placement.placement;
      if (cmd.kind === 'move-float') return { kind: 'move-float', paneId: cmd.paneId, rect: { x: f.x, y: f.y, w: f.w, h: f.h }, scope: cmd.scope };
      if (cmd.kind === 'set-float-z') return { kind: 'set-float-z', paneId: cmd.paneId, z: f.z, scope: cmd.scope };
      return { kind: 'pin-float', paneId: cmd.paneId, pinned: f.pinned, scope: cmd.scope };
    }
    case 'update-spatial': {
      const loc = locatePane(ws(), cmd.paneId);
      if (loc === null || loc.placement.kind !== 'spatial') return replaceInverse(state);
      const { id, ...rest } = loc.placement.placement;
      void id;
      return { kind: 'update-spatial', paneId: cmd.paneId, placement: rest, scope: cmd.scope };
    }
    // §13 S4-4 (D): the inverse READS and RE-AIMS on the SAME surface as its forward — without
    // the rider, dragging a sash inside a satellite and pressing Ctrl+Z would move the MAIN
    // window's weights (measured trou: these two lines read `ws().splitTree`). The surface is
    // resolved from the COMMAND, never re-derived, and carried on the emitted inverse.
    case 'sash':
    case 'set-branch-weights': {
      const home = resolveHome(ws(), cmd.home);
      const tree = homeTree(ws(), home);
      if (tree === null) return replaceInverse(state);          // no tree to read: the forward will refuse anyway
      // −δ would NOT round-trip bitwise ((a+m)−m′ drifts); the exact inverse restores the
      // captured weights wholesale — for BOTH kinds (a set-branch-weights inverts to itself).
      return { kind: 'set-branch-weights', branchPath: cmd.branchPath, weights: branchWeightsAt(tree, cmd.branchPath), ...(cmd.home !== undefined ? { home: cmd.home } : {}), scope: cmd.scope };
    }
    case 'set-pane-meta': {
      const r = ws().panes[cmd.paneId];
      if (r === undefined) return replaceInverse(state);
      // the inverse ALWAYS carries contentRef (restores it whether or not the forward patched
      // it — a no-op restore is identity, an actual patch is undone).
      return { kind: 'set-pane-meta', paneId: cmd.paneId, linkGroup: r.linkGroup, alwaysSolid: r.alwaysSolid, contentRef: r.contentRef, scope: cmd.scope };
    }
    case 'set-maximized':
      return { kind: 'set-maximized', paneId: ws().maximized, scope: cmd.scope };
    case 'set-focused': {
      // A satellite-pane target focuses ITS window: the exact inverse restores THAT window's
      // prior focus. A prior of null has no pane-addressed restore (set-focused null is the
      // ROOT clear) — replace-layout carries it.
      // ★ S4-4b — un prior `null` est désormais EXPRIMABLE : c'est le CLEAR homé. Avant, il
      // dégradait en `replace-layout` du workspace ENTIER, si bien qu'un Ctrl+Z dans une fenêtre
      // secondaire DÉTRUISAIT le travail commis par les autres (mesuré sur deux vrais clients hub :
      // un seul undo dans le satellite a effacé un flottant et un record de la principale, les
      // trois vues convergeant et le lint restant vide). Et ce n'était pas un cas de bord :
      // `focused: null` est l'état de NAISSANCE de toute fenêtre (`EMPTY_SATELLITE`, et
      // `detach-pane` ne pose aucun focus), donc c'était le PREMIER CLIC de chaque fenêtre détachée.
      const priorOf = (home: string): LayoutCommand => {
        const prior = satelliteOf(ws(), home)?.focused ?? null;
        return prior !== null
          ? { kind: 'set-focused', paneId: prior, scope: cmd.scope }
          : { kind: 'set-focused', paneId: null, home, scope: cmd.scope };
      };
      if (cmd.paneId !== null) {
        const loc = locatePane(ws(), cmd.paneId);
        if (loc !== null && loc.home !== 'root') return priorOf(loc.home);
      } else if (cmd.home !== undefined) {
        // l'inverse d'un CLEAR homé restaure le focus de CETTE fenêtre, jamais celui de la racine.
        return priorOf(cmd.home);
      }
      return { kind: 'set-focused', paneId: ws().focused, scope: cmd.scope };
    }
    case 'set-slot-entries':
      return { kind: 'set-slot-entries', slotId: cmd.slotId, entries: ws().slots[cmd.slotId] ?? [], scope: cmd.scope };
    case 'set-slot-flow':
      return { kind: 'set-slot-flow', slotId: cmd.slotId, mode: ws().slotFlow?.[cmd.slotId] ?? null, scope: cmd.scope };
    case 'add-workspace': {
      // Removing falls back to workspaces[0] as active — when the add ACTIVATED itself, the
      // inverse must restore the PRIOR active explicitly (it may not be workspaces[0]).
      const remove: LayoutCommand = { kind: 'remove-workspace', name: cmd.name, scope: STRUCTURAL };
      if (!cmd.makeActive || state.activeWorkspace === cmd.name) return remove;
      return { kind: 'batch', commands: [
        remove,
        { kind: 'switch-workspace', name: state.activeWorkspace, scope: STRUCTURAL },
      ], scope: STRUCTURAL };
    }
    case 'remove-workspace': {
      const at = state.workspaces.findIndex((w) => w.name === cmd.name);
      if (at === -1) return replaceInverse(state);
      const entry = state.workspaces[at];
      return { kind: 'batch', commands: [
        { kind: 'add-workspace', name: entry.name, layout: entry.layout, makeActive: state.activeWorkspace === cmd.name, index: at, scope: STRUCTURAL },
        { kind: 'set-thumb', name: entry.name, thumbRef: entry.thumbRef, scope: STRUCTURAL },
      ], scope: STRUCTURAL };
    }
    case 'rename-workspace':
      return { kind: 'rename-workspace', from: cmd.to, to: cmd.from, scope: STRUCTURAL };
    case 'switch-workspace':
      return { kind: 'switch-workspace', name: state.activeWorkspace, scope: STRUCTURAL };
    case 'set-thumb': {
      const entry = state.workspaces.find((w) => w.name === cmd.name);
      return { kind: 'set-thumb', name: cmd.name, thumbRef: entry ? entry.thumbRef : null, scope: STRUCTURAL };
    }
    default: {
      const never: never = cmd;
      return never;
    }
  }
}

const branchWeightsAt = (tree: SplitTree, path: BranchPath): number[] => {
  let node = tree.root;
  for (const i of path) {
    if (node.kind !== 'branch') return refuse('path walks through a leaf');
    const child = node.children[i];
    if (child === undefined) return refuse(`path index ${i} out of range`);
    node = child.node;
  }
  if (node.kind !== 'branch') return refuse('path does not address a branch');
  return node.children.map((c) => c.weight);
};

// ── Per-actor undo (§13bis Figma model) ───────────────────────────────────────────────────────

export interface UndoHistory {
  /** record BEFORE dispatching `cmd` on `state`; returns the inverse it stored. */
  record(state: LayoutState, cmd: LayoutCommand): LayoutCommand;
  /** the inverse command to dispatch (ordinarily) — null when nothing to undo. */
  undo(): LayoutCommand | null;
  /** the original command to re-dispatch — null when nothing to redo. */
  redo(): LayoutCommand | null;
  depth(): { undo: number; redo: number };
}

// Deep-undo bound (Half A rider): EVERY command source now records here (composer drags AND the
// widget funnel) — an unbounded stack is a slow leak over a long trading session. Oldest entries
// shift out (the S7 pattern); 512 ≫ any realistic undo reach (~1-2 MB typical: entries are
// per-slot command payloads; only replace-layout fallbacks carry a whole workspace).
const UNDO_HISTORY_CAP = 512;

export function createUndoHistory(): UndoHistory {
  const undoStack: { forward: LayoutCommand; inverse: LayoutCommand }[] = [];
  const redoStack: { forward: LayoutCommand; inverse: LayoutCommand }[] = [];
  return {
    record(state, cmd) {
      const inverse = invertCommand(state, cmd);
      undoStack.push({ forward: cmd, inverse });
      if (undoStack.length > UNDO_HISTORY_CAP) undoStack.shift();
      redoStack.length = 0;
      return inverse;
    },
    undo() {
      const entry = undoStack.pop();
      if (!entry) return null;
      redoStack.push(entry);
      return entry.inverse;
    },
    redo() {
      const entry = redoStack.pop();
      if (!entry) return null;
      undoStack.push(entry);
      return entry.forward;
    },
    depth: () => ({ undo: undoStack.length, redo: redoStack.length }),
  };
}

// ── Lint (the invariant oracle) ───────────────────────────────────────────────────────────────

export function lintLayout(state: LayoutState): string[] {
  const out: string[] = [];
  if (state.version !== LAYOUT_SCHEMA_VERSION) out.push(`unknown schema version ${state.version}`);
  const names = new Set<string>();
  for (const w of state.workspaces) {
    if (names.has(w.name)) out.push(`duplicate workspace name '${w.name}'`);
    names.add(w.name);
  }
  if (!names.has(state.activeWorkspace)) out.push(`active workspace '${state.activeWorkspace}' missing`);
  for (const { name, layout: ws } of state.workspaces) {
    const where = (msg: string): void => { out.push(`[${name}] ${msg}`); };
    // The oracle is TOTAL BY CONSTRUCTION (seal p3, the p2 stance finished): a workspace
    // whose CONTAINERS are disk-garbage (spatial/floats/stash/splitTree not arrays/objects)
    // must be REPORTED, never crash the lint — a throwing oracle is blind past the first
    // corruption. Field-specific guards keep the precise messages; the catch is the belt.
    try {
    for (const v of lintTree(ws.splitTree)) where(`splitTree: ${v}`);
    const placed = new Map<string, string>();
    const place = (paneId: string, kind: string): void => {
      const prev = placed.get(paneId);
      if (prev !== undefined) where(`pane '${paneId}' placed twice (${prev} and ${kind})`);
      placed.set(paneId, kind);
      if (ws.panes[paneId] === undefined) where(`pane '${paneId}' placed (${kind}) but has no record`);
    };
    // cellIds are GLOBAL mints (locateCell resolves root-first): a duplicate across surfaces
    // would silently shadow the satellite copy — the oracle must see it (seal p1 LOW).
    const cellIds = new Set<string>();
    const cellSeen = (id: string, where2: string): void => {
      if (cellIds.has(id)) where(`cell '${id}' duplicated across surfaces (${where2})`);
      cellIds.add(id);
    };
    for (const leaf of leaves(ws.splitTree)) { cellSeen(leaf.id, 'root'); for (const m of leaf.group.members) place(m, `cell ${leaf.id}`); }
    for (const f of ws.floats) place(f.id, 'float');
    // Disk bytes can carry a null/id-less spatial entry (seal p2 HIGH) — the ORACLE must
    // report it, never throw on it (a throwing lint is blind past the first corruption).
    for (const s of ws.spatial) {
      if (s === null || typeof s !== 'object' || typeof (s as { id?: unknown }).id !== 'string') { where('spatial: malformed entry (null/id-less)'); continue; }
      place(s.id, 'spatial');
    }
    for (const s of ws.stash) place(s.id, 'stash');
    // §13 S4-2 satellite surfaces: same laws per window (uniqueness is GLOBAL — the shared
    // `placed` map spans root ∪ satellites), ghost entries and off-window focus are violations.
    const satsRaw = (ws as { satellites?: unknown }).satellites;
    if (satsRaw !== undefined) {
      if (satsRaw === null || typeof satsRaw !== 'object' || Array.isArray(satsRaw)) {
        where('satellites: malformed container (not a record)');
      } else {
        for (const ctxId of Object.keys(satsRaw)) {
          const tag = `satellite '${ctxId}'`;
          if (ctxId === 'root') where(`${tag}: reserved key (aliases the main window)`);
          const raw = (satsRaw as Record<string, unknown>)[ctxId];
          if (raw === null || typeof raw !== 'object') { where(`${tag}: malformed entry`); continue; }
          const sat = raw as Partial<SatelliteState>;
          // the splitTree CONTAINER must exist (null = a legal floats-only window). Absent is
          // a violation the oracle must SEE (seal p8): normalize drops such an entry, but the
          // lint gates wire-carried layouts too, and a blind oracle would bless a state whose
          // every routed command throws.
          if (sat.splitTree === undefined) where(`${tag}: missing splitTree container (null = floats-only window)`);
          const tree = sat.splitTree ?? null;
          const floats = Array.isArray(sat.floats) ? sat.floats : [];
          const spatial = Array.isArray(sat.spatial) ? sat.spatial : [];
          if (!Array.isArray(sat.floats) || !Array.isArray(sat.spatial)) where(`${tag}: malformed lanes`);
          if (tree !== null) for (const v of lintTree(tree)) where(`${tag} splitTree: ${v}`);
          const inWindow = new Set<string>();
          if (tree !== null) {
            for (const leaf of leaves(tree)) { cellSeen(leaf.id, tag); for (const m of leaf.group.members) { place(m, `${tag} cell ${leaf.id}`); inWindow.add(m); } }
          }
          for (const f of floats) { place(f.id, `${tag} float`); inWindow.add(f.id); }
          for (const s of spatial) {
            if (s === null || typeof s !== 'object' || typeof (s as { id?: unknown }).id !== 'string') { where(`${tag} spatial: malformed entry (null/id-less)`); continue; }
            place(s.id, `${tag} spatial`); inWindow.add(s.id);
            const pose = sanitizeSpatialPose(s);
            if (pose === null) where(`${tag} spatial '${s.id}': non-finite or incoherent pose`);
            else if (pose.zNorm !== s.zNorm) where(`${tag} spatial '${s.id}': zNorm ${s.zNorm} out of [−1,1]`);
            else if (pose.anchor.kind === 'viewport' && s.anchor.kind === 'viewport'
                     && (pose.anchor.cellFracX !== s.anchor.cellFracX || pose.anchor.cellFracY !== s.anchor.cellFracY)) {
              where(`${tag} spatial '${s.id}': cellFrac out of [0,1]`);
            }
          }
          if (tree === null && floats.length === 0 && spatial.length === 0) where(`${tag}: empty entry (ghost window)`);
          const focused = typeof sat.focused === 'string' ? sat.focused : null;
          if (focused !== null && !inWindow.has(focused)) where(`${tag}: focused '${focused}' not placed in this window`);
        }
      }
    }
    for (const paneId of Object.keys(ws.panes)) {
      if (!placed.has(paneId)) where(`pane '${paneId}' has a record but no placement`);
    }
    for (const s of ws.spatial) {
      if (s === null || typeof s !== 'object' || typeof (s as { id?: unknown }).id !== 'string') continue;   // already reported above
      // P5 S1 — the spatial VALUE invariants (the reducer refuses them at the gate; the lint
      // is the oracle that no other path can smuggle them in): pose sanitize must be identity.
      const pose = sanitizeSpatialPose(s);
      if (pose === null) where(`spatial '${s.id}': non-finite or incoherent pose (anchorMode '${String(s.anchorMode)}' vs anchor '${String((s.anchor as { kind?: unknown } | null)?.kind)}')`);
      else if (pose.zNorm !== s.zNorm) where(`spatial '${s.id}': zNorm ${s.zNorm} out of [−1,1]`);
      else if (pose.anchor.kind === 'viewport' && s.anchor.kind === 'viewport'
               && (pose.anchor.cellFracX !== s.anchor.cellFracX || pose.anchor.cellFracY !== s.anchor.cellFracY)) {
        where(`spatial '${s.id}': cellFrac out of [0,1]`);
      }
    }
    if (ws.maximized !== null && ws.panes[ws.maximized] === undefined) where(`maximized '${ws.maximized}' unknown`);
    if (ws.focused !== null && ws.panes[ws.focused] === undefined) where(`focused '${ws.focused}' unknown`);
    // root refs never name an off-surface pane (set-maximized refuses; set-focused routes).
    if (ws.maximized !== null && (placed.get(ws.maximized) ?? '').startsWith('satellite ')) where(`maximized '${ws.maximized}' names a satellite pane (root-only)`);
    if (ws.focused !== null && (placed.get(ws.focused) ?? '').startsWith('satellite ')) where(`focused '${ws.focused}' names a satellite pane (its window holds it)`);
    for (const [slotId, entries] of Object.entries(ws.slots)) {
      const uids = new Set<string>();
      for (const e of entries) {
        if (uids.has(e.uid)) where(`slot '${slotId}': duplicate uid '${e.uid}'`);
        uids.add(e.uid);
      }
    }
    for (const [slotId, mode] of Object.entries(ws.slotFlow ?? {})) {
      if (mode !== 'grow' && mode !== 'scroll') where(`slotFlow '${slotId}': invalid mode '${String(mode)}'`);
    }
    } catch (e) { where(`lint threw on corrupt containers: ${e instanceof Error ? e.message : String(e)}`); }
  }
  return out;
}

// ── Restore normalization (P5 S1 — the §14.1 constraints-pass for the spatial lane) ──────────

/**
 * Normalize a RESTORED state's spatial lane: clamp what clamps (zNorm, cellFrac), DEMOTE what
 * cannot be proven (non-finite / anchorMode-incoherent entries become floats at a
 * deterministic cascade — a workspace is never broken by bad depth data; the FancyZones
 * lesson). Pure; returns the SAME reference when nothing needed fixing (boot fast path).
 * Runs over EVERY workspace (a background workspace restores later — same guarantee).
 */
/** The ONE newer-schema predicate (boot-layout seal p5, hoisted for the P7 anchor): only an
 *  INTEGER strictly above the schema version is PROOF of newer. seal S4-3 p9 HIGH: the twin
 *  doors of the `version` namespace must agree — the state door requires a uint
 *  (Number.isInteger), so a FINITE non-integer above 1 (1.5) was « proven newer », fenced
 *  every repair pass OFF, and rode out door-FALSE forever (the S8 accord shape, on the
 *  version axis; a true newer build — 99 — still rides untouched). */
export const isProvenNewerSchema = (s: LayoutState): boolean => {
  // seal p12 HIGH: TOTAL on raw bytes — a future schema that MOVES the payload ({rev, doc}
  // instead of {rev, state}) hands this predicate null/undefined, and the very line that
  // exists to make newer schemas harmless was the line that died (all three boot arms).
  const v: unknown = (s as { version?: unknown } | null | undefined)?.version;
  // seal p32 HIGH (measured): SAFE integer — the isInteger/isSafeInteger split the seal
  // paid three times on rev/line/seq ([R39]/[R41] F5) lived on here: version = 2^53 was
  // « proven newer » (this fence) yet STATE-DOOR-FALSE (isLayoutStateShaped judges with
  // isUint ≡ isDurableRev): both arms booted read-only serving a door-false state, nobody
  // ever rewrote the byte — a silent PERMANENT brick of the whole origin (fixed point
  // measured over 3 reloads: canonicalRev 0, pending grows, zero banner). SafeInteger IS
  // the SSOT judge law expressed with the primitive available at this layer (importing
  // hub-protocol here would cycle); v > LAYOUT_SCHEMA_VERSION already implies v >= 0.
  return typeof v === 'number' && Number.isSafeInteger(v) && v > LAYOUT_SCHEMA_VERSION;
};

/** seal S4-3 p9 HIGH — CLOSURE of the boot repair under the door. The four passes repair the
 *  axes they know (envelope, satellites, root lanes, spatial); ROOT-internals rot
 *  (splitTree/panes/slots/slotFlow) has NO repair pass (structure surgery, never invented —
 *  the R29 mapping), so the composed output could still be door-false: served in the
 *  welcome, refused by EVERY window, gestures buffered for life, a FIXED POINT (64% of a
 *  4000-seed byte fuzz). The door is injected (hub-protocol imports this module — importing
 *  it back would cycle the layer graph): the caller passes isLayoutStateShaped. FancyZones
 *  fallback PER ENTRY — an entry whose layout still fails the door restarts as a default
 *  workspace carrying its readable pane RECORDS refloated at the cascade (a readable id is
 *  never lost); ultimate fallback: one fresh default state (a boot always serves door-OK). */
export function closeBootStateUnderDoor(state: LayoutState, doorOk: (s: LayoutState) => boolean): LayoutState {
  if (doorOk(state)) return state;
  if (!Array.isArray(state.workspaces)) {            // total on raw bytes: nothing to probe per entry
    return { version: LAYOUT_SCHEMA_VERSION, activeWorkspace: 'Défaut', workspaces: [{ name: 'Défaut', thumbRef: null, layout: defaultWorkspace() }] } as LayoutState;
  }
  const rescued = state.workspaces.map((w) => {
    const probe = { version: state.version, activeWorkspace: w.name, workspaces: [w] } as LayoutState;
    if (doorOk(probe)) return w;
    const fresh = defaultWorkspace();
    const panes: Record<string, PaneRecord> = { ...fresh.panes };
    const ids: string[] = [];
    const rawPanes = (w.layout as { panes?: unknown }).panes;
    if (rawPanes !== null && typeof rawPanes === 'object' && !Array.isArray(rawPanes)) {
      for (const [id, rec] of Object.entries(rawPanes as Record<string, unknown>)) {
        if (id === DEFAULT_CHART_PANE_ID || Object.hasOwn(Object.prototype, id)) continue;
        const r = rec as { type?: unknown; contentRef?: unknown; linkGroup?: unknown; alwaysSolid?: unknown };
        if (rec !== null && typeof rec === 'object' && typeof r.type === 'string' && typeof r.contentRef === 'string') {
          panes[id] = { type: r.type, contentRef: r.contentRef, linkGroup: typeof r.linkGroup === 'string' ? r.linkGroup : null, alwaysSolid: r.alwaysSolid === true };
          ids.push(id);
        }
      }
    }
    const layout: WorkspaceState = {
      ...fresh,
      panes,
      floats: ids.map((id, i): FloatPlacement => ({ id, x: 24 + 16 * i, y: 24 + 16 * i, w: 320, h: 240, z: 1 + i, pinned: false })),
    };
    return { ...w, layout };
  });
  const out = { ...state, workspaces: rescued } as LayoutState;
  if (doorOk(out)) return out;
  return { version: LAYOUT_SCHEMA_VERSION, activeWorkspace: 'Défaut', workspaces: [{ name: 'Défaut', thumbRef: null, layout: defaultWorkspace() }] } as LayoutState;
}

/** seal S4-3 p8 HIGH — the ENVELOPE axis of the boot repair. The three layout passes repair
 *  what the door judges INSIDE `layout`, while isLayoutStateShaped ALSO judges the envelope
 *  (workspaces entry object-ness, `name` string-ness, `thumbRef` null|string, `version`
 *  uint, `activeWorkspace` string). Measured: a snapshot whose producer merely OMITTED
 *  thumbRef was door-refused, repaired by NOTHING, LINT-MUTE, and a fixed point of
 *  normalize — the hub booted « sain », served the welcome, and every window refused
 *  hydration forever (the p1c chain on a never-audited axis). The repair must be at least
 *  as wide as the door's refusal on EVERY axis the door judges. Total, never throws, same
 *  reference when clean; if no workspace entry survives, one fresh default workspace (the
 *  FancyZones lesson at envelope scale: a boot always serves something door-OK). */
const normalizeStateEnvelope = (s: LayoutState): LayoutState => {
  // p12: total on nullish too — the envelope absorbs EVERY other rot, so it absorbs this one
  const anyS = (s ?? {}) as unknown as { version?: unknown; activeWorkspace?: unknown; workspaces?: unknown };
  let changed = false;
  const rawWs = Array.isArray(anyS.workspaces) ? anyS.workspaces as readonly unknown[] : [];
  if (!Array.isArray(anyS.workspaces)) changed = true;
  const entries: { name: string; thumbRef: string | null; layout: WorkspaceState }[] = [];
  const seen = new Set<string>();
  for (const e of rawWs) {
    if (e === null || typeof e !== 'object') { changed = true; continue; }
    const w = e as { name?: unknown; thumbRef?: unknown; layout?: unknown };
    if (w.layout === null || typeof w.layout !== 'object' || Array.isArray(w.layout)) { changed = true; continue; }
    // seal p9 HIGH-1: TOTAL coercion — String() THROWS on a JSON-representable object with
    // toString:null (structured-clone-stable disk bytes: valueOf returns the object) and
    // the pass built to absorb rot died FIRST in the composition, re-opening the p6 chain
    // (bootHub rejected on BOTH arms, hellos buffered for life). seal p9 MED-1: DEDUP at
    // mint — coercion can collide (42 vs '42'), a state the reducer can NEVER produce
    // (add/rename refuse duplicates) whose by-name lensing armed remove-workspace as a
    // double destroyer with a single-restore inverse (measured: one gesture, two layouts
    // gone, undo restores one).
    let name: string;
    if (typeof w.name === 'string') { name = w.name; } else { changed = true; try { name = String(w.name); } catch { name = 'ws'; } }
    if (seen.has(name)) { changed = true; let i = 2; while (seen.has(`${name}~${i}`)) i += 1; name = `${name}~${i}`; }
    seen.add(name);
    const thumbRef = w.thumbRef === null || typeof w.thumbRef === 'string' ? w.thumbRef : null;
    if (name !== w.name || thumbRef !== w.thumbRef) changed = true;
    entries.push({ name, thumbRef, layout: w.layout as WorkspaceState });
  }
  if (entries.length === 0) { entries.push({ name: 'Défaut', thumbRef: null, layout: defaultWorkspace() }); changed = true; }
  const version = typeof anyS.version === 'number' && Number.isSafeInteger(anyS.version)   /* p32: the twin — kept alone, normalizeBootState preserved the unsafe version and the door stayed false (0/3 floats survived; both sites are the fix) */ && anyS.version >= 0 ? anyS.version : LAYOUT_SCHEMA_VERSION;
  if (version !== anyS.version) changed = true;
  let activeWorkspace = typeof anyS.activeWorkspace === 'string' ? anyS.activeWorkspace : entries[0].name;
  // seal p9 HIGH-4: EXISTENCE, not just type — this very pass DROPS entries, so it minted a
  // dangling active pointer that the door ACCEPTS, the boot compacts DURABLY, and the render
  // lens raw-throws on (activeWs runs before tryApplyCommand: even a refused gesture threw).
  if (!entries.some((en) => en.name === activeWorkspace)) { activeWorkspace = entries[0].name; }
  if (activeWorkspace !== anyS.activeWorkspace) changed = true;
  return changed ? { version, activeWorkspace, workspaces: entries } as LayoutState : s;
};

/** The boot-time constraints pass, version-fenced — THE shared truth for the legacy boot AND
 *  the hub boot (P7 ancre étape 5): a provably-newer snapshot rides untouched (read-only
 *  elsewhere); anything else normalizes (total, idempotent — recompaction persists it).
 *  ENVELOPE first (p8), then satellite CONTAINERS (drop + rescue), then the root lanes. */
export const normalizeBootState = (s: LayoutState): LayoutState =>
  (isProvenNewerSchema(s) ? s : normalizeRestoredSpatial(normalizeLaneElements(normalizeSatelliteContainers(normalizeStateEnvelope(s)))));

/**
 * §13 S4-2 disk-bytes repair for the `satellites` field — container AND ELEMENTS (R29-F2,
 * ruling owner 2026-07-26 ; the v1 « CONTAINERS only » line is SUPERSEDED) : the
 * keep-predicate is the door's own isSatelliteState (hub-protocol), one shared truth, so
 * « THE REPAIR MUST BE AT LEAST AS WIDE AS THE DOOR'S REFUSAL » holds by construction on
 * BOTH axes. Measured before this: element rot in a kept entry (focused 'toString',
 * floats [null], a z-less float, float.x '3', spatial [{}], a garbage-rooted tree — 8
 * routes) rode through, the welcome SERVED it, every window refused hydration forever, and
 * the state was a FIXED POINT of normalize (never self-healed) — the exact p1c chain on
 * the VALUE axis. A non-record field drops; a reserved/unadoptable key ('', 'root',
 * prototype names), a door-refused or ghost-empty entry drops, and every RESCUABLE pane id
 * from a dropped entry refloats onto the root at the deterministic cascade (the FancyZones
 * lesson: a workspace is never broken by bad window data — panes are rescued, not
 * orphaned). RESCUABLE = door-SAFE (isSafeId): an id the door refuses is noise, never a
 * pane — re-minting it would poison the ROOT lane and the repair's own output would fail
 * the door (measured). Total, never throws, same reference when nothing needed fixing.
 */
export function normalizeSatelliteContainers(state: LayoutState): LayoutState {
  if (!Array.isArray(state.workspaces)) return state;
  let anyChanged = false;
  const workspaces = state.workspaces.map((w) => {
    const ws = w !== null && typeof w === 'object' ? (w as { layout?: unknown }).layout as WorkspaceState | null | undefined : null;
    if (ws === null || ws === undefined || typeof ws !== 'object') return w;
    const raw = (ws as { satellites?: unknown }).satellites;
    if (raw === undefined) return w;
    const kept: Record<string, SatelliteState> = {};
    const rescue: string[] = [];
    let changed = false;
    const rescueIds = (e: unknown): void => {
      if (e === null || typeof e !== 'object') return;
      const anyE = e as { splitTree?: unknown; floats?: unknown; spatial?: unknown };
      try { if (anyE.splitTree !== null && anyE.splitTree !== undefined) for (const leaf of leaves(anyE.splitTree as SplitTree)) for (const m of leaf.group.members) { if (isSafeId(m)) rescue.push(m); } } catch { /* garbage tree — the readable lanes still rescue */ }
      for (const lane of [anyE.floats, anyE.spatial]) {
        if (Array.isArray(lane)) for (const it of lane) { const id = it !== null && typeof it === 'object' ? (it as { id?: unknown }).id : null; if (isSafeId(id)) rescue.push(id); }
      }
    };
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      changed = true;                                    // whole field garbage: nothing provably ours to rescue
    } else {
      for (const ctxId of Object.keys(raw)) {
        const e = (raw as Record<string, unknown>)[ctxId];
        // ONE keep-predicate — the door's own isSatelliteState (R29-F2, ruling owner
        // 2026-07-26 ; supersedes the graved « element rot stays the lint's lane (g) »,
        // which predated the S8 accord that made isLayoutStateShaped the hydration door):
        // the repair can never KEEP what a window will refuse. It subsumes the p8 MED lens
        // bomb (splitTree undefined refuses — the door tests null-or-tree) and every
        // element route (floats/spatial per-placement, focused door-safe).
        const sound = isSatelliteState(e);
        // THE REPAIR MUST BE AT LEAST AS WIDE AS THE DOOR'S REFUSAL (seal S4-3 pass-1 HIGH):
        // this list mirrors isWindowCtxId (hub-protocol) — '' was missing while the S8 accord
        // made it the one key the STATE door now refuses. Measured: a persisted satellites['']
        // (mintable pre-S8, and re-minted at every boot by the journal replay, which goes
        // through tryApplyCommand with NO wire door) rode the same-reference path here, the
        // welcome carried it, and EVERY window refused hydration forever — silent return at
        // the client, gestures buffered for life. Repair = drop + rescue, like 'root'.
        if (ctxId === '' || ctxId === 'root' || Object.hasOwn(Object.prototype, ctxId) || !sound) { rescueIds(e); changed = true; continue; }
        const sat = e as SatelliteState;
        if (isEmptySatellite(sat)) { changed = true; continue; }   // ghost entry: drop, nothing inside
        kept[ctxId] = sat;
      }
    }
    if (!changed) return w;
    anyChanged = true;
    // refloat the rescued ids that are not already placed anywhere (root lanes, stash, or a
    // surviving satellite) — the demote-pass discipline: never mint a duplicate placement.
    const occupied = new Set<string>();
    try { for (const leaf of leaves(ws.splitTree)) for (const m of leaf.group.members) occupied.add(m); } catch { /* garbage tree: the other lanes still dedup */ }
    if (Array.isArray(ws.floats)) for (const f of ws.floats) { if (f !== null && typeof f === 'object' && typeof (f as { id?: unknown }).id === 'string') occupied.add((f as { id: string }).id); }
    if (Array.isArray(ws.spatial)) for (const sp of ws.spatial) { if (sp !== null && typeof sp === 'object' && typeof (sp as { id?: unknown }).id === 'string') occupied.add((sp as { id: string }).id); }
    if (Array.isArray(ws.stash)) for (const st of ws.stash) { if (st !== null && typeof st === 'object' && typeof (st as { id?: unknown }).id === 'string') occupied.add((st as { id: string }).id); }
    for (const k of Object.keys(kept)) {
      // KEPT ⊨ isSatelliteState (R29-F2): elements are PROVEN shapes — the tree is valid by
      // the door, leaves() is total on it, every placement carries a safe id. The defensive
      // reads of the « container only » era are gone WITH their reason.
      const sat = kept[k];
      if (sat.splitTree !== null) for (const leaf of leaves(sat.splitTree)) for (const m of leaf.group.members) occupied.add(m);
      for (const f of sat.floats) occupied.add(f.id);
      for (const sp of sat.spatial) occupied.add(sp.id);
    }
    const toAdd = [...new Set(rescue)].filter((id) => !occupied.has(id));
    const base = Array.isArray(ws.floats) ? ws.floats.filter((f) => f !== null && typeof f === 'object') : [];
    const topZ = base.reduce((m, f) => (typeof f.z === 'number' && f.z > m ? f.z : m), 0);
    const floats = toAdd.length > 0
      ? [...base, ...toAdd.map((id, i): FloatPlacement => ({ id, x: 24 + 16 * i, y: 24 + 16 * i, w: 320, h: 240, z: topZ + 1 + i, pinned: false }))]
      : ws.floats;
    const { satellites: _drop, ...rest } = ws;
    void _drop;
    const layout: WorkspaceState = Object.keys(kept).length > 0 ? { ...rest, floats, satellites: kept } : { ...rest, floats };
    return { ...w, layout };
  });
  return anyChanged ? { ...state, workspaces } : state;
}

/** [R29-F2, ruling owner 2026-07-26] Root-lane ELEMENT repair — the door (isWorkspace)
 *  validates every element of floats/spatial/stash and the focused/maximized/
 *  activeTemplateId pointers; element rot in those lanes rode through boot untouched, was
 *  SERVED in the welcome, and every window refused hydration forever (measured: focused
 *  'toString', floats [null], float.x '3', maximized 'toString' — door false, and
 *  normalize(out) === out : a FIXED POINT, never self-healed — the p1c chain on the VALUE
 *  axis of the ROOT lanes). Policy, uniform with the satellite pass: DROP the door-refused
 *  element, rescue its id when the id itself is door-safe (an unsafe id is noise, never a
 *  pane), refloat at the deterministic cascade, dedup against every occupied lane;
 *  focused/maximized reset to null when door-refused (pointers, never panes);
 *  activeTemplateId to null; a non-array lane repairs to [] (the restoredSpatial
 *  precedent). splitTree/panes/slots rot stays OUT of this pass — structure surgery, never
 *  invented here (mapped, journal R29). Total, never throws, same reference when nothing
 *  needed fixing. */
export function normalizeLaneElements(state: LayoutState): LayoutState {
  if (!Array.isArray(state.workspaces)) return state;
  let anyChanged = false;
  const workspaces = state.workspaces.map((w) => {
    const ws = w !== null && typeof w === 'object' ? (w as { layout?: unknown }).layout as WorkspaceState | null | undefined : null;
    if (ws === null || ws === undefined || typeof ws !== 'object') return w;
    const laneBad = (lane: unknown, ok: (x: unknown) => boolean): boolean => !Array.isArray(lane) || lane.some((x) => !ok(x));
    const ptrBad = (p: unknown): boolean => !(p === null || isSafeId(p));
    const changed = laneBad(ws.floats, isFloatPlacement) || laneBad(ws.spatial, isSpatialPlacement) || laneBad(ws.stash, isStashEntry)
      || ptrBad(ws.focused) || ptrBad(ws.maximized)
      || !(ws.activeTemplateId === null || typeof ws.activeTemplateId === 'string');
    if (!changed) return w;
    anyChanged = true;
    const rescue: string[] = [];
    const idOf = (x: unknown): string | null => {
      const id = x !== null && typeof x === 'object' ? (x as { id?: unknown }).id : null;
      return isSafeId(id) ? id : null;
    };
    const split = <T,>(lane: unknown, ok: (x: unknown) => boolean): T[] => {
      if (!Array.isArray(lane)) return [];
      const keep: T[] = [];
      for (const x of lane) {
        if (ok(x)) keep.push(x as T);
        else { const id = idOf(x); if (id !== null) rescue.push(id); }
      }
      return keep;
    };
    const floats0 = split<FloatPlacement>(ws.floats, isFloatPlacement);
    const spatial = split<SpatialPlacement>(ws.spatial, isSpatialPlacement);
    const stash = split<StashEntry>(ws.stash, isStashEntry);
    const focused = ptrBad(ws.focused) ? null : ws.focused;
    const maximized = ptrBad(ws.maximized) ? null : ws.maximized;
    const activeTemplateId = ws.activeTemplateId === null || typeof ws.activeTemplateId === 'string' ? ws.activeTemplateId : null;
    // never mint a duplicate placement (the demote-pass discipline) — a rescued id already
    // living in ANY lane (tree, kept elements, stash, a satellite entry) just leaves its
    // rotten placement; the real placement is the survivor.
    const occupied = new Set<string>();
    try { for (const leaf of leaves(ws.splitTree)) for (const m of leaf.group.members) occupied.add(m); } catch { /* garbage tree: the other lanes still dedup */ }
    for (const f of floats0) occupied.add(f.id);
    for (const sp of spatial) occupied.add(sp.id);
    for (const st of stash) occupied.add(st.id);
    const sats = (ws as { satellites?: unknown }).satellites;
    if (sats !== null && typeof sats === 'object' && !Array.isArray(sats)) {
      for (const sat of Object.values(sats as Record<string, unknown>)) {
        if (sat === null || typeof sat !== 'object') continue;
        const anyS = sat as { splitTree?: unknown; floats?: unknown; spatial?: unknown };
        try { if (anyS.splitTree !== null && anyS.splitTree !== undefined) for (const leaf of leaves(anyS.splitTree as SplitTree)) for (const m of leaf.group.members) { if (typeof m === 'string') occupied.add(m); } } catch { /* garbage tree */ }
        for (const lane of [anyS.floats, anyS.spatial]) {
          if (Array.isArray(lane)) for (const it of lane) { const id = idOf(it); if (id !== null) occupied.add(id); }
        }
      }
    }
    const toAdd = [...new Set(rescue)].filter((id) => !occupied.has(id));
    const topZ = floats0.reduce((m, f) => (f.z > m ? f.z : m), 0);
    const floats = toAdd.length > 0
      ? [...floats0, ...toAdd.map((id, i): FloatPlacement => ({ id, x: 24 + 16 * i, y: 24 + 16 * i, w: 320, h: 240, z: topZ + 1 + i, pinned: false }))]
      : floats0;
    const layout: WorkspaceState = { ...ws, floats, spatial, stash, focused, maximized, activeTemplateId };
    return { ...w, layout };
  });
  return anyChanged ? { ...state, workspaces } : state;
}

export function normalizeRestoredSpatial(state: LayoutState): LayoutState {
  // CONTAINER totality (seal p3 HIGH): the same disk-bytes threat model as the entry guard —
  // `workspaces`, a workspace's `layout` or its `spatial` FIELD can itself be missing/garbage
  // (partial write). This pass must NEVER throw: unrepairable containers ride through
  // untouched (not our lane to invent structure); a non-array `spatial` on an otherwise
  // sound workspace IS our lane — repaired to [].
  if (!Array.isArray(state.workspaces)) return state;
  let anyChanged = false;
  const workspaces = state.workspaces.map((w) => {
    const ws = w !== null && typeof w === 'object' ? (w as { layout?: unknown }).layout as WorkspaceState | null | undefined : null;
    if (ws === null || ws === undefined || typeof ws !== 'object') return w;
    if (!Array.isArray(ws.spatial)) { anyChanged = true; return { ...w, layout: { ...ws, spatial: [] } }; }
    if (ws.spatial.length === 0) return w;
    let wsChanged = false;
    const keep: SpatialPlacement[] = [];
    const demote: string[] = [];
    for (const s of ws.spatial) {
      // Disk bytes (seal p2 HIGH): an entry can itself be null/id-less — DROP it (no id ⇒
      // nothing to demote; the lane repair never throws). sanitize handles the rest.
      const hasId = s !== null && typeof s === 'object' && typeof (s as { id?: unknown }).id === 'string';
      const pose = hasId ? sanitizeSpatialPose(s) : null;
      if (pose === null) { if (hasId) demote.push(s.id); wsChanged = true; continue; }
      const next: SpatialPlacement = { ...pose, id: s.id };   // seal p19 : l identite EN DERNIER, jamais ecrasable par un spread
      if (next.zNorm !== s.zNorm
          || (next.anchor.kind === 'viewport' && s.anchor.kind === 'viewport'
              && (next.anchor.cellFracX !== s.anchor.cellFracX || next.anchor.cellFracY !== s.anchor.cellFracY))) {
        wsChanged = true;
      }
      keep.push(next);
    }
    if (!wsChanged) return w;
    anyChanged = true;
    let floats = ws.floats;
    if (demote.length > 0) {
      // Seal p2 MED + p3/p6 LOW: never mint a DUPLICATE placement — an id that already lives
      // in ANY lane (cell tab, float, stash, OR the surviving spatial entries themselves —
      // a sane+poisoned same-id pair) just leaves the spatial lane; the real placement is
      // the survivor. Demote list de-duped too. The tree walk is disk bytes as well — a
      // throwing splitTree falls back to the other lanes' occupancy (never throw here).
      // Seal p4 MED + p6 MED: `floats`/`stash` are disk bytes down to their ELEMENTS — every
      // read proves the shape first, and the demote WRITE cleans the base it touches
      // (repair-on-touch: an untouched garbage floats lane elsewhere still rides through).
      const soundFloat = (f: unknown): f is FloatPlacement =>
        f !== null && typeof f === 'object' && typeof (f as { id?: unknown }).id === 'string';
      const occupied = new Set<string>();
      try { for (const leaf of leaves(ws.splitTree)) for (const m of leaf.group.members) occupied.add(m); } catch { /* garbage tree: the other lanes still dedup */ }
      if (Array.isArray(ws.floats)) for (const f of ws.floats) { if (soundFloat(f)) occupied.add(f.id); }
      if (Array.isArray(ws.stash)) for (const st of ws.stash) { if (st !== null && typeof st === 'object' && typeof (st as { id?: unknown }).id === 'string') occupied.add((st as { id: string }).id); }
      // seal S4-3 p8 MED: the satellites are occupancy too — this pass runs LAST and used to
      // refloat onto the root a pane already placed in a satellite window (« placed twice »
      // minted by the REPAIR itself, then compacted durably at boot by p5). Same defensive
      // reads as the lane pass above; the asymmetry between the three passes was measured.
      const satsSp = (ws as { satellites?: unknown }).satellites;
      if (satsSp !== null && typeof satsSp === 'object' && !Array.isArray(satsSp)) {
        for (const sat of Object.values(satsSp as Record<string, unknown>)) {
          if (sat === null || typeof sat !== 'object') continue;
          const anyS = sat as { splitTree?: unknown; floats?: unknown; spatial?: unknown };
          try { if (anyS.splitTree !== null && anyS.splitTree !== undefined) for (const leaf of leaves(anyS.splitTree as SplitTree)) for (const m of leaf.group.members) { if (typeof m === 'string') occupied.add(m); } } catch { /* garbage tree */ }
          for (const lane of [anyS.floats, anyS.spatial]) {
            if (Array.isArray(lane)) for (const it of lane) { if (it !== null && typeof it === 'object' && typeof (it as { id?: unknown }).id === 'string') occupied.add((it as { id: string }).id); }
          }
        }
      }
      for (const k of keep) occupied.add(k.id);
      // [R35] la 5e voie MANQUAIT (« ANY lane » disait le commentaire, 4 voies lisait le
      // code) : un pane vivant dans un SATELLITE se refloatait AUSSI à la racine quand sa
      // pose spatiale racine était irréparable — doublon de placement, porte VRAIE, point
      // fixe. Jambe recopiée de normalizeLaneElements. M-R35-SPATIAL-DEDUP-NOSAT.
      const sats3 = (ws as { satellites?: unknown }).satellites;
      if (sats3 !== null && typeof sats3 === 'object' && !Array.isArray(sats3)) {
        for (const sat of Object.values(sats3 as Record<string, unknown>)) {
          if (sat === null || typeof sat !== 'object') continue;
          const anyS = sat as { splitTree?: unknown; floats?: unknown; spatial?: unknown };
          try { if (anyS.splitTree !== null && anyS.splitTree !== undefined) for (const leaf of leaves(anyS.splitTree as SplitTree)) for (const m of leaf.group.members) { if (typeof m === 'string') occupied.add(m); } } catch { /* garbage tree */ }
          for (const lane of [anyS.floats, anyS.spatial]) {
            if (Array.isArray(lane)) for (const it of lane) { const id = it !== null && typeof it === 'object' ? (it as { id?: unknown }).id : null; if (typeof id === 'string') occupied.add(id); }
          }
        }
      }
      const toAdd = [...new Set(demote)].filter((id) => !occupied.has(id));
      const base = (Array.isArray(floats) ? floats : []).filter(soundFloat);
      const topZ = base.reduce((m, f) => (typeof f.z === 'number' && f.z > m ? f.z : m), 0);
      floats = [...base, ...toAdd.map((id, i): FloatPlacement => (
        { id, x: 24 + 16 * i, y: 24 + 16 * i, w: 320, h: 240, z: topZ + 1 + i, pinned: false }))];
    }
    return { ...w, layout: { ...ws, spatial: keep, floats } };
  });
  return anyChanged ? { ...state, workspaces } : state;
}

// ── Migration (§14 — legacy wos-zones → « Défaut ») ───────────────────────────────────────────

/** The already-LOADED legacy zones record (chart-ui loadZones output, structurally typed —
 *  the caller loads; importing chart-ui here would be an upward layer import). */
export type LegacyZones = Readonly<Record<string, readonly { readonly item: string; readonly options?: Readonly<Record<string, unknown>> }[]>>;

/** The explicit zone→slot table (§14 « mappage zone→slot explicite »). */
export const ZONE_TO_SLOT: Readonly<Record<string, string>> = Object.freeze({
  topOuter: 'toolbar.primary',
  topInner: 'toolbar.secondary',
  leftOuter: 'left.rail',
  leftInner: 'chart.overlay.left',
  rightInner: 'chart.overlay.right',
  rightOuter: 'right.panel',
  bottomInner: 'chart.overlay.bottom',
  bottomOuter: 'status.left',
});

export const DEFAULT_CHART_PANE_ID = 'pane:chart-main';
export const DEFAULT_CHART_CELL_ID = 'cell:main';

/** The single-chart workspace every migration/boot starts from (« Défaut » = the current look). */
export function defaultWorkspace(): WorkspaceState {
  return {
    slots: {},
    panes: { [DEFAULT_CHART_PANE_ID]: { type: 'chartView', contentRef: 'main', linkGroup: null, alwaysSolid: false } },
    floats: [],
    spatial: [],
    splitTree: { root: { kind: 'leaf', id: DEFAULT_CHART_CELL_ID, group: { members: [DEFAULT_CHART_PANE_ID], active: DEFAULT_CHART_PANE_ID } }, rootOrientation: 'row' },
    activeTemplateId: null,
    stash: [],
    maximized: null,
    focused: null,
  };
}

/**
 * One-way §14 migration: legacy zones (already loaded) → the versioned schema. Uids are minted
 * by the INJECTED minter (§12bis — dispatch mints, deterministic in tests). Unknown zones are
 * dropped (the legacy normalizer already constrained the set); order inside a zone is kept.
 */
export function migrateFromLegacy(zones: LegacyZones | null, mintUid: (zone: string, index: number) => string): LayoutState {
  const ws = defaultWorkspace();
  const slots: Record<string, SlotContribution[]> = {};
  if (zones !== null) {
    for (const [zone, entries] of Object.entries(zones)) {
      const slotId = ZONE_TO_SLOT[zone];
      if (slotId === undefined) continue;
      slots[slotId] = entries.map((e, i) => ({ uid: mintUid(zone, i), item: e.item, options: e.options ?? null }));
    }
  }
  return {
    version: LAYOUT_SCHEMA_VERSION,
    workspaces: [{ name: 'Défaut', thumbRef: null, layout: { ...ws, slots } }],
    activeWorkspace: 'Défaut',
  };
}
