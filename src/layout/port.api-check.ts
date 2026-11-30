// src/layout/port.api-check.ts — compile-only consumer that PINS the PORT contract (F5),
// mirroring chart-api.api-check.ts / representation.api-check.ts. Never bundled or run.
//
// Pins the §2bis claims AT THE TYPE LEVEL, negatives included (@ts-expect-error lines fail the
// build if the restriction ever loosens): `setDepth` exists ONLY on SpatialPane, `pin` ONLY on
// FloatingPane; `match` arms are exhaustive; the builder's `build` is uncallable until BOTH
// required steps ran. Runtime behaviour (the revocation matrix) lives in port.test.mjs.

import { PortStateError, createPort, portBuilder } from './port.ts';
import type {
  Port, PortGeometry, PortProviders, PortController, PortHarness, PortState, PortDenial,
  PaneHandle, PaneKind, PaneState, MatchArms,
  SolidPane, LiquidPane, FloatingPane, SpatialPane,
  Rect, SafeArea, SubstrateKind, Unsubscribe,
} from './port.ts';

declare const providers: PortProviders;
declare const paneState: PaneState;

// ── Pin: the harness + the full canonical Port member set (types exact, not just presence).
const harness: PortHarness = createPort(providers, paneState);
const port: Port = harness.port;
const rect: Rect = port.rect();
const geom: PortGeometry = port.geometry();
const safe: SafeArea = port.safeArea();
const obstacles: readonly Rect[] = port.obstacles();
const unsubResize: Unsubscribe = port.onResize((r: Rect) => void r);
const unsubVisible: Unsubscribe = port.onVisible((v: boolean) => void v);
const unsubLayout: Unsubscribe = port.onLayoutChange(() => {});
const unsubState: Unsubscribe = port.onStateChange((s: PortState) => void s);
port.requestFocus();
port.notifyPaint();
port.serialize({ any: 'payload' });
const hydrated: unknown = port.hydrate();
port.migrateSubstrate('texture' satisfies SubstrateKind);
void rect; void safe; void obstacles; void hydrated;
void unsubResize; void unsubVisible; void unsubLayout; void unsubState;

// ── Pin: PortGeometry = Required<CHART_GEOMETRY_FIELDS shape> ⊕ paneH ⊕ scaleMode.
const padX: number = geom.padX;
const lodK: number = geom.lodK;
const cw: number = geom.cw;
const paneH: number = geom.paneH;
const scaleMode: 'log' | 'linear' | 'percent' = geom.scaleMode;
void padX; void lodK; void cw; void paneH; void scaleMode;

// ── Pin: facade ops are kind-exclusive (§2bis — the negatives are the contract).
declare const solid: SolidPane;
declare const liquid: LiquidPane;
declare const floating: FloatingPane;
declare const spatial: SpatialPane;
floating.pin();
spatial.setDepth(2);
// @ts-expect-error — pin() exists ONLY on FloatingPane
solid.pin();
// @ts-expect-error — setDepth() exists ONLY on SpatialPane
solid.setDepth(1);
// @ts-expect-error — pin() exists ONLY on FloatingPane
liquid.pin();
// @ts-expect-error — setDepth() exists ONLY on SpatialPane
floating.setDepth(1);
// @ts-expect-error — pin() exists ONLY on FloatingPane
spatial.pin();

// ── Pin: match() is the UNIQUE bridge and its arms are EXHAUSTIVE.
const matched: string = harness.match<string>({
  solid: (p) => p.kind,
  liquid: (p) => p.kind,
  floating: (p) => (p.pin(), p.kind),
  spatial: (p) => (p.setDepth(0), p.kind),
});
void matched;
// @ts-expect-error — a missing arm (spatial) must not compile
harness.match<string>({ solid: () => '', liquid: () => '', floating: () => '' });
const arms: MatchArms<number> = { solid: () => 0, liquid: () => 1, floating: () => 2, spatial: () => 3 };
void arms;

// ── Pin: the pane handle + the plain-data union stay closed (exhaustive switch, never sink).
const pane: PaneHandle = harness.pane;
const kind: PaneKind = pane.paneKind();
const gen: number = pane.generation();
void gen;
function pinPaneState(s: PaneState): number {
  switch (s.kind) {
    case 'solid': return 0;
    case 'liquid': return 1;
    case 'floating': return s.pinned ? 2 : 3;
    case 'spatial': return s.depth;
    default: { const never: never = s; return never; }
  }
}
void pinPaneState; void kind;

// ── Pin: the controller (LM-internal single-writer) surface.
const controller: PortController = harness.controller;
controller.mount();
controller.suspend();
controller.resume();
controller.setPaneState({ kind: 'floating', pinned: false });
controller.migrateSubstrate('quad-3d');
controller.emitResize({ x: 0, y: 0, w: 1, h: 1 });
controller.emitVisible(true);
controller.emitLayoutChange();
const st: PortState | 'created' = controller.state();
const cgen: number = controller.generation();
const ps: PaneState = controller.paneState();
controller.dispose();
void st; void cgen; void ps;

// ── Pin: PortStateError carries the op + the closed denial union.
const err = new PortStateError('rect', 'stale-facade');
const denial: PortDenial = err.denial;
const opName: string = err.op;
void denial; void opName;
// @ts-expect-error — a denial outside the closed union must not compile
new PortStateError('rect', 'weird');

// ── Pin: the builder's compile-time type-state (§2bis: type-state reserved for builders).
const built: PortHarness = portBuilder().withProviders(providers).withPane(paneState).build();
const builtOtherOrder: PortHarness = portBuilder().withPane(paneState).withProviders(providers).build();
void built; void builtOtherOrder;
// @ts-expect-error — build is `never` before any step
portBuilder().build();
// @ts-expect-error — build is `never` with providers only
portBuilder().withProviders(providers).build();
// @ts-expect-error — build is `never` with the pane only
portBuilder().withPane(paneState).build();
