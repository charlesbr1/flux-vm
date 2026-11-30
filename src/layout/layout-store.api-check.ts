// src/layout/layout-store.api-check.ts — compile-only consumer PINNING the store contract.
// Never bundled or run. Freezes: the closed LayoutCommand union (scope REQUIRED on every arm),
// the deep-readonly §14 schema, the version literal, the structural LegacyZones injection (no
// chart-ui import), and the placementOf → matter-state hydration seam typing.

import {
  LAYOUT_SCHEMA_VERSION, STRUCTURAL, paneScope,
  applyCommand, tryApplyCommand, rebase, invertCommand, createUndoHistory,
  lintLayout, placementOf, migrateFromLegacy, defaultWorkspace, ZONE_TO_SLOT,
  sanitizeSpatialPose, normalizeRestoredSpatial,
} from './layout-store.ts';
import type {
  LayoutState, WorkspaceState, LayoutCommand, CommandScope, PaneRecord, FloatPlacement,
  SpatialPlacement, StashEntry, SlotContribution, LegacyZones, PanePlacementInfo, UndoHistory,
} from './layout-store.ts';
import { initialMatterState } from './matter-state.ts';
import type { SettledMatterState } from './matter-state.ts';

declare const state: LayoutState;
declare const ws: WorkspaceState;

// ── Pin: the version is the literal 1.
const v: 1 = LAYOUT_SCHEMA_VERSION;
void v;

// ── Pin: the command union is CLOSED and every arm carries its scope.
const scope: CommandScope = paneScope('p1');
const ok: LayoutCommand = { kind: 'set-focused', paneId: 'p1', scope };
void ok;
// @ts-expect-error — an unknown command kind refuses
const bogus: LayoutCommand = { kind: 'teleport-pane', paneId: 'p1', scope };
void bogus;
// @ts-expect-error — scope is REQUIRED (§13bis routing depends on it)
const noScope: LayoutCommand = { kind: 'set-focused', paneId: 'p1' };
void noScope;

// ── Pin: deep readonly-ness of the schema.
// @ts-expect-error — the workspace list is immutable
state.workspaces.push({ name: 'x', thumbRef: null, layout: ws });
declare const float: FloatPlacement;
// @ts-expect-error — placements are immutable
float.z = 3;
declare const record: PaneRecord;
// @ts-expect-error — pane records are immutable
record.linkGroup = 'g';
declare const entry: StashEntry;
// @ts-expect-error — stash entries are immutable
entry.thumbRef = 't';
declare const contribution: SlotContribution;
// @ts-expect-error — slot entries are immutable
contribution.item = 'x';
declare const spatial: SpatialPlacement;
// @ts-expect-error — spatial placements are immutable
spatial.zNorm = 0;

// ── Pin: reducer surfaces.
const s2: LayoutState = applyCommand(state, ok);
const tried: { state: LayoutState; applied: boolean; reason?: string } = tryApplyCommand(state, ok);
const rebased: { state: LayoutState; dropped: readonly LayoutCommand[] } = rebase(state, [ok]);
const inverse: LayoutCommand = invertCommand(state, ok);
// (named to avoid shadowing the DOM global `history` — the purity linter's ambient-reach check)
const undoHistory: UndoHistory = createUndoHistory();
const recorded: LayoutCommand = undoHistory.record(state, ok);
const maybeUndo: LayoutCommand | null = undoHistory.undo();
const violations: string[] = lintLayout(state);
void s2; void tried; void rebased; void inverse; void recorded; void maybeUndo; void violations;

// ── Pin: LegacyZones is STRUCTURAL (the caller loads; no chart-ui import here).
const legacy: LegacyZones = { topOuter: [{ item: 'tf-slider', options: { a: 1 } }, { item: 'asset' }] };
const migrated: LayoutState = migrateFromLegacy(legacy, (zone: string, i: number) => `${zone}:${i}`);
const fresh: WorkspaceState = defaultWorkspace();
const slotName: string | undefined = ZONE_TO_SLOT.topOuter;
void migrated; void fresh; void slotName;

// ── Pin: placementOf IS the matter hydration seam (structural kind compatibility).
declare const placement: PanePlacementInfo;
const settled: SettledMatterState = initialMatterState(placement);
void settled;
const info: PanePlacementInfo | null = placementOf(ws, 'p1');
void info;

// ── Pin (P5 S1): the spatial hardening pair — pose sanitize is TOTAL over the id-less
// placement (null = unprovable), restore normalization is LayoutState → LayoutState.
const pose: Omit<SpatialPlacement, 'id'> | null = sanitizeSpatialPose(spatial);
const normalized: LayoutState = normalizeRestoredSpatial(state);
void pose; void normalized;

// ── Pin (§13 S4-2): the window lens & the three window commands.
import type { SatelliteState, DetachedFrom, RedockTarget, PaneLocation } from './layout-store.ts';
import { locatePane } from './layout-store.ts';

declare const sat: SatelliteState;
// a satellite may be floats-only: splitTree is NULL-able there (contrary to the root's).
const noTree: SatelliteState = { splitTree: null, floats: [], spatial: [], focused: null };
void noTree;
// @ts-expect-error — satellite surfaces are immutable
sat.floats.push(float);
// satellites is OPTIONAL on the workspace (absent ≡ {} — byte parity), and deep-readonly.
const sats: Readonly<Record<string, SatelliteState>> | undefined = ws.satellites;
void sats;
// seal p13: the cast is LOAD-BEARING. `satellites` is OPTIONAL, so `ws.satellites[...]` also
// raises TS18048 (possibly undefined) — and the directive consumed THAT one, leaving the
// readonly-ness unpinned (measured: dropping `Readonly<>` from the declaration left the whole
// tsc program green). Narrowing to NonNullable makes TS2542 the only remaining error, so the
// pin fails loudly the day the deep-readonly §14 is relaxed. That matters: replaceInverse
// captures activeWs(state) BY REFERENCE, so an in-place write would retro-corrupt inverses
// already journaled.
// @ts-expect-error — the satellites record is immutable
(ws.satellites as NonNullable<typeof ws.satellites>)['ctx-1'] = sat;

const loc: PaneLocation | null = locatePane(ws, 'p1');
void loc;

const fromCell: DetachedFrom = { kind: 'cell', cellId: 'c1', index: 0, wasActive: true };
const toFloat: RedockTarget = { kind: 'float', rect: { x: 0, y: 0, w: 1, h: 1 }, z: 1, pinned: false, index: null };
const detach: LayoutCommand = { kind: 'detach-pane', paneId: 'p1', toWindow: 'ctx-1', rect: { x: 0, y: 0, w: 1, h: 1 }, z: 1, index: null, from: fromCell, scope };
const redock: LayoutCommand = { kind: 'redock-pane', paneId: 'p1', to: toFloat, scope };
const closeWin: LayoutCommand = { kind: 'close-window', ctxId: 'ctx-1', panes: 'refloat', closed: sat, scope };
void detach; void redock; void closeWin;
// @ts-expect-error — close-window panes policy is the closed 'refloat' | 'stash' enum
const badPolicy: LayoutCommand = { kind: 'close-window', ctxId: 'ctx-1', panes: 'discard', closed: sat, scope };
void badPolicy;
// @ts-expect-error — detach-pane requires the materialized `from`
const noFrom: LayoutCommand = { kind: 'detach-pane', paneId: 'p1', toWindow: 'ctx-1', rect: { x: 0, y: 0, w: 1, h: 1 }, z: 1, index: null, scope };
void noFrom;
