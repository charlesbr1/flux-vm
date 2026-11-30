// src/layout/spatial-session.ts — P5 S4: the SPATIAL conductor (T1; DESIGN-p5-spatial §6/§7).
// The skin-session sibling for the fourth matter state: it OWNS the lifted panes' runtime
// (preview pose, matter machines, the « remonter » ride, depth scrub, re-grab) and EMITS the
// plain quad list the chart producer draws (glue: mode3d.setSpatialQuads).
//
// Contract decisions this module pins:
//  · TIER LAW BY CONSTRUCTION: the camera rides as an OPAQUE token (`CamToken`) and every
//    camera consumption happens inside the INJECTED math surface (chart-3d/spatial-pose —
//    the WGSL-injection precedent). This module never imports chart-3d.
//  · COMMIT-AT-RELEASE (§12): the lift drag is a PREVIEW (store untouched, no machine);
//    ONE `lift-spatial` at drop (one undo entry), machine minted THEN (initial 'spatial').
//    Escape/cancel restores with ZERO store traffic. kbd lift commits IMMEDIATELY (§7).
//  · THE CAPTURE HAND-OFF (the S2 port contract, obligations a/b/c graved design §7):
//    a HEADER lift arrives with the §5.4 pre-armed capture — beginLift TAKES the pairing
//    (confirmDrag now, adopt at commit, release always terminal); a TAB lift arrives with
//    NONE — the port arms itself (deps.capture.arm + snapshotOf) and rides material-mode
//    until the adopt lands (§5.4 not-ready is NORMAL).
//  · REST-ZERO IS STRUCTURAL: emission happens ON CHANGE ONLY (drag ticks, anim frames,
//    commits, camera-change notifications for chart-anchored panes). No rAF at rest — the
//    ride loop exists only while a « remonter » animates; a parked pane costs nothing here.
//  · « Calme » (§10): rides become INSTANT (duration 0 — placement is not an effect, the
//    preview still previews); the machine's own reducedMotion semantics are the sealed
//    matter rows' concern.
//  · EVICTION (§2bis): the machine's requires(hostChartCell) fires SURFACE_LOST → the pane
//    surfaces INSTANTLY at its current projected rect (never a dangling quad).

import type { ContextBus } from './context-bus.ts';
import type { FrameScheduler, TimerHost } from './effect-runtime.ts';
import { runMachine } from './effect-runtime.ts';
import { matterMachineDef, type MatterService } from './matter-state.ts';
import type { LayoutCommand, SpatialAnchor } from './layout-store.ts';
import { paneScope } from './layout-store.ts';
import type { Rect } from './port.ts';

/** The opaque camera token — produced by the glue (mode3d.cameraParams()), consumed ONLY by
 *  the injected math. This module never reads a field off it (tier law). */
export type CamToken = unknown;

/** The injected chart-3d math surface (spatial-pose.ts — the WGSL-injection precedent). */
export interface SpatialPoseMath {
  depthMap(dragPx: number, zLim: number): number;
  zLimOf(cam: CamToken): number;
  zRofNorm(cam: CamToken, zNorm: number): number;
  normOfZR(cam: CamToken, zR: number): number;
  surfaceZR(zR0: number, tau: number): number;
  viewportAnchorToChart(cam: CamToken, anchorPx: { x: number; y: number }, zR: number, dataFromWorld: (x: number, y: number) => { bar: number; price: number } | null): { bar: number; price: number } | null;
  chartAnchorToViewport(cam: CamToken, world: { x: number; y: number }, zR: number): { x: number; y: number; zR: number } | null;   // zR (camera space) — BOTH converters speak zR (seal p3)
  // ── S5 (LOD ladder + depth whisper) ──
  worldZforZR(cam: CamToken, x: number, y: number, zR: number): number | null;
  lodInput(cam: CamToken, world: { x: number; y: number }, zR: number, restW: number, restH: number, billboard: boolean): { ratio: number; w: number; frustumOut: boolean } | null;
  makeLodLadder(): { rung(ratio: number, frustumOut: boolean): 'full' | 'proxy' | 'point' | 'culled'; current(): 'full' | 'proxy' | 'point' | 'culled' };
  dofBias(zR: number, zLim: number): number;
  farAtten(zR: number, zLim: number): number;
}

type LodRung = 'full' | 'proxy' | 'point' | 'culled';

/** The quad record the emission hands the producer — structurally the chart-3d SpatialDraw
 *  (plain data). The REAL structural pin is the S7 glue seam (onQuads is wired VERBATIM to
 *  mode3d.setSpatialQuads(readonly SpatialDraw[]) — tsc proves the twin there); this side
 *  keeps a field-presence test as the fast-feedback lock. */
export interface SpatialQuadOut {
  paneId: string;
  anchorMode: 'viewport' | 'chart';
  anchorX: number; anchorY: number;
  halfW: number; halfH: number;
  depth: number;
  zR: number;
  billboard: boolean;
  flat: boolean;
  mipBias: number;
  opacity: number;
  radiusPx: number;
  bandPx: number;
  accent: number[];
}

/** The capture surface the session drives (the sealed controller, port-shaped). */
export interface SpatialCapturePort {
  arm(paneId: string, snapshotFn: () => unknown): void;
  confirmDrag(paneId: string): void;
  getView(paneId: string): { handle: { texId: number }; texW: number; texH: number } | null;
  onReady(paneId: string, cb: () => void): () => void;
  release(paneId: string): void;
}

/** P6 S7 U5 — one HOST's projection port (camera + cell box + data affine). The stack
 *  resolves it per pane (the T5 geometric host) so a PARKED pane projects through the chart
 *  it visually lives in — the focused-camera skew class dies. Absent members degrade like
 *  the global deps' optionals. */
export interface SpatialHostPort {
  camera(): CamToken | null;
  cellRect(): Rect | null;
  dataFromWorld?(x: number, y: number): { bar: number; price: number } | null;
  worldFromData?(bar: number, price: number): { x: number; y: number } | null;
}

export interface SpatialSessionDeps {
  dispatch(cmd: LayoutCommand): boolean;
  topZ(): number;
  /** §13 S4-4b — LA SURFACE DE CETTE SESSION ('root' ou un ctxId de fenêtre). REQUIS, et non
   *  optionnel-avec-défaut : c'est la loi scellée en S4-4a (« un mint nomme son namespace ; le
   *  paramètre est REQUIS, l'omission ne compile plus »), parce qu'un défaut rend la faute
   *  exprimable AU SITE D'APPEL — exactement ce qui a laissé passer le défaut que ceci répare.
   *  Les deux verbes de PLACEMENT ci-dessous en dérivent leur rider `home`. Les `update-spatial`,
   *  eux, sont ROUTÉS par pane (le reducer les résout via `locatePane`/`loc.home`) : ils n'en ont
   *  pas besoin, et leur en donner un serait une divergence. */
  home: string;
  /** the pane's CURRENT css rect (float or cell content box) — the lift's rest size. */
  paneRectOf(paneId: string): Rect | null;
  /** the host cell css rect (viewport cellFrac base — v0: the chart canvas box). */
  cellRect(): Rect | null;
  camera(): CamToken | null;
  /** P6 S7 U5 — the PARKED pane's host port (null/absent ⇒ the global voice above, the P5
   *  byte-path). Resolved per call — the T5 re-stamp cadence keeps it fresh. */
  hostPortOf?(paneId: string): SpatialHostPort | null;
  /** P6 S7 U5 — the port of the cell AT a css point: lift COMMITS (dropLift/kbdLift) anchor
   *  their cellFrac into the LANDING cell (else the T5 host projection would jump at park).
   *  The transient lift PREVIEW deliberately keeps the global voice (graved boundary). */
  portAtPoint?(x: number, y: number): SpatialHostPort | null;
  math: SpatialPoseMath;
  capture: SpatialCapturePort;
  /** obligation (c): the TAB-lift self-arm snapshot (the workspace measure). */
  snapshotOf(paneId: string): unknown;
  /** the comp-channel spatial posts (glue owns the socket). */
  spatialTx: { adopt(paneId: string, texId: number, w: number, h: number): void; drop(paneId: string): void };
  /** §6 anchor toggle — the DATA affine pair (S7 glue provides it off the chart snapshot);
   *  absent ⇒ toggleAnchor refuses (inert, explicit — never a wrong-position commit). */
  dataFromWorld?(x: number, y: number): { bar: number; price: number } | null;
  worldFromData?(bar: number, price: number): { x: number; y: number } | null;
  /** §8 culled lifecycle — suspend frees the heavy DOM/live feed (the PORT cycle), resume
   *  restores it; the session guarantees strict pairing (never two suspends in a row) and
   *  ALWAYS resumes at pane exit. Absent ⇒ the ladder still runs (representation only). */
  lifecycle?: { suspend(paneId: string): void; resume(paneId: string): void };
  /** §8 proxy texture port — ensure() rasters title+sparkline into the store entry
   *  `paneId#proxy` (the S7 glue: proxy node through the pure capture half + strokeSparkline
   *  post-paint); drop() releases it. The session calls ensure at rung ENTRY (title-change
   *  and slow-cadence re-rasters are S6/S7 triggers calling ensure again — idempotent). */
  proxyTex?: { ensure(paneId: string, sparkline: Float32Array | null): void; drop(paneId: string): void };
  /** §8 proxy data — ~50 downsampled visible closes (glue); null/absent ⇒ title-only proxy. */
  sparklineOf?(paneId: string): Float32Array | null;
  /** S6 live re-capture engine (spatial-live) — DORMANT until injected (S2 precedent). The
   *  session drives its LIFECYCLE only: register at texture adopt (D4 base = capture dims),
   *  unregister at every pane exit, proxy cadence on/off at rung transitions. The dirty
   *  SOURCES (reconciler/notifyPaint) and the governor wiring are the S7 glue's. */
  live?: {
    register(paneId: string, w: number, h: number): void;
    unregister(paneId: string): void;
    setProxyLive(paneId: string, on: boolean): void;
  };
  /** → mode3d.setSpatialQuads (glue). null clears. */
  onQuads(quads: readonly SpatialQuadOut[] | null): void;
  /** glue lifecycle: hide the pane's DOM at lift (visibility — AT survives), restore at
   *  cancel; the SURFACE restore rides the float placement's own mount path. */
  onLift?(paneId: string): void;
  onLiftCancel?(paneId: string): void;
  frames: FrameScheduler;
  timers: TimerHost;
  now(): number;
  bus: ContextBus;
  onError(err: unknown, where: string): void;
}

/** default kbd-lift depth (§7 route table: zNorm −0.35 — comfortably into the scene). */
export const KBD_LIFT_ZNORM = -0.35;
/** wheel-scrub coalescing window (§6: ONE update-spatial per scrub — one undo entry). */
export const SCRUB_IDLE_MS = 200;
/** zNorm per wheel notch (deltaY 100 ≈ one notch). */
export const SCRUB_ZNORM_PER_PX = 0.002;
/** the « remonter » ride duration (ms) — « Calme » ⇒ 0 (snap). */
export const SURFACE_RIDE_MS = 250;
/** the default quad chrome (the §5.5 frame look; S5 re-anchors at the LOD rungs). */
export const QUAD_RADIUS_PX = 8;
export const QUAD_BAND_PX = 2;
export const QUAD_ACCENT: readonly number[] = Object.freeze([0.45, 0.62, 0.68, 0.9]);
/** §8 proxy quad css size (title strip + sparkline; fixed SCREEN size at settled cadence). */
export const PROXY_W = 160;
export const PROXY_H = 44;
/** §8 point-rung dot radius (css px — a fully-rounded accent dot, mode bit2). */
export const DOT_R = 6;
/** the emitted paneId of a proxy quad = its resident-store texture key (§8 « own store
 *  entry paneId#proxy ») — the hit-test glue strips the suffix via paneIdOfQuad. */
export const PROXY_TEX_SUFFIX = '#proxy';
export function paneIdOfQuad(quadId: string): string {
  const i = quadId.indexOf('#');
  return i === -1 ? quadId : quadId.slice(0, i);
}

interface PaneEntry {
  anchorMode: 'viewport' | 'chart';
  anchor: SpatialAnchor;
  zNorm: number;
  billboard: boolean;
  restW: number;
  restH: number;
  machine: { service: MatterService; dispose(): void } | null;
  /** a riding « remonter » (frames loop alive only while ≥1 ride runs). */
  ride: { zR0: number; t0: number; durMs: number } | null;
  /** a riding in-plane re-grab (preview — commit at drop; prev = the pre-grab anchor,
   *  restored when the drop's dispatch refuses — seal p2: the runtime never diverges).
   *  rearmScrub: a scrub flush was PENDING when the grab took over (voidScrub killed its
   *  timer) — the exits with NO carrier left re-arm it, else the scrubbed zNorm is silently
   *  lost. The seal-p5 law is « the scrubbed zNorm is NEVER lost »: an APPLIED drop and
   *  toggle COMMIT it, surface/eviction RIDE from it, onPlacementChanged adopts the store —
   *  cancel AND a REFUSED drop (the seal-p2 veto race) are the carrier-less exits, both
   *  re-arming (r5/r7/r10 refinements). */
  grab: { anchor: SpatialAnchor; prev: SpatialAnchor; rearmScrub: boolean } | null;
  scrubTimer: unknown | null;
  /** deferred-adopt settle (seal p4): off(onReady) + release the CONFIRMED (LRU-exempt)
   *  capture. Non-null only while an adopt waits for the raster; forget/dispose call it —
   *  the capture is the one armed resource those paths would otherwise leak (DOM unmounted
   *  at close ⇒ onReady never fires ⇒ confirmed slot held to pool-flush). */
  pendingAdopt: (() => void) | null;
  // ── S5 LOD (chart-anchored only; viewport = fixed size, NO ladder — §8) ──
  /** the per-pane chained-Schmitt ladder — minted when anchorMode is 'chart', null otherwise. */
  lod: { rung(ratio: number, frustumOut: boolean): LodRung; current(): LodRung } | null;
  rung: LodRung;
  /** the anchor's w at the last LOD refresh — the fixed-screen-size pre-scale for
   *  proxy/point quads (settled cadence: exact at each snapshot, second-order drift between). */
  lodW: number;
  /** §8: culled panes suspend UNLESS the placement opts in to stay alive. */
  keepAliveIfCulled: boolean;
  suspended: boolean;
  proxyEnsured: boolean;
}

export interface SpatialSession {
  // ── the S2 SpatialRoutePort ──
  beginLift(paneId: string, x0: number, y0: number): void;
  moveLift(x: number, y: number): void;
  dropLift(x: number, y: number, landX: number, landY: number): void;
  cancelLift(): void;
  kbdLift(paneId: string): void;
  // ── parked-pane interactions (§7 table; wired by the S7 chrome/hit-test) ──
  grabParked(paneId: string, x: number, y: number): boolean;
  /** the NON-MUTATING twin of grabParked's guards — the boot press-consumption gate reads it
   *  BEFORE eating a pointerdown (a press over a chart-anchored/riding quad must fall through
   *  to the chart's own gestures, never be swallowed then abandoned). */
  canGrabParked(paneId: string): boolean;
  moveParked(x: number, y: number): void;
  dropParked(x: number, y: number): void;
  /** §7 « Escape mid-re-grab → abort » — drops the preview WITHOUT any store dispatch (the
   *  cancelLift doctrine: zero store traffic on abort; the anchor was never mutated, only
   *  e.grab rode the preview, so clearing it and re-emitting restores the parked pose). */
  cancelParked(): void;
  /** false = refused (in-flight grab/ride, non-finite delta) — the routes must NOT consume
   *  the wheel then (r7-LOW-2: consume-then-abandon starves the legitimate ctrl+wheel owner). */
  scrubDepth(paneId: string, deltaY: number): boolean;
  /** §6 anchor toggle (viewport ⇄ chart) — event-time conversion at the CURRENT camera,
   *  ONE update-spatial. Refuses (false) without the data affine or a provable conversion. */
  toggleAnchor(paneId: string): boolean;
  /** false = refused (« remonter » during a grab/ride, seal p3) — the dblclick route must
   *  neither consume nor ANNOUNCE then (a spoken « remonte à la surface » on a refusal is
   *  an AT lie — r7-LOW-2). */
  surface(paneId: string): boolean;
  // ── lifecycle ──
  /** hydrate a persisted spatial pane (§12 restore — machine + quad, material-mode). */
  restore(paneId: string, placement: { anchorMode: 'viewport' | 'chart'; anchor: SpatialAnchor; zNorm: number; billboard: boolean; keepAliveIfCulled?: boolean }, restSize: { w: number; h: number }): void;
  /** the model told us the pane LEFT spatial[] (undo of a lift, close, surface elsewhere,
   *  foreign structural commit) — drop runtime. NB an undo of an update-spatial does NOT
   *  leave the lane: that path is onPlacementChanged (the resync hook), never forget. */
  forget(paneId: string): void;
  /** the SSOT resync (seal p1 MED): the pane's spatial placement CHANGED in the store
   *  without this session driving it (undo/redo of a scrub/re-grab/toggle, a foreign or
   *  multi-window commit). The S7 glue wires model.subscribe → diff spatial[] → this hook
   *  (changed) / forget (left) / restore (appeared). In-place: grab/ride runtimes survive;
   *  the NEXT scrub starts from the synced value (no ghost-redo overwrite). */
  onPlacementChanged(paneId: string, placement: { anchorMode: 'viewport' | 'chart'; anchor: SpatialAnchor; zNorm: number; billboard: boolean; keepAliveIfCulled?: boolean }): void;
  /** chart-anchored poses depend on the camera/data affine — the glue calls this at the
   *  chart's rendered fan-out (settled cadence; §6). Re-emits when spatial panes exist. */
  onCameraChanged(): void;
  /** device loss (§5): every resident texture died with the device. The LIVE full re-capture
   *  is the stack's lane (notifyDirty poison); THIS side re-rasters the #proxy entries it
   *  knows it ensured (proxyEnsured) — material-mode rides the gap, never a dead sample. */
  onDeviceLost(): void;
  paneCount(): number;
  liftActive(): boolean;
  dispose(): void;
}

export function createSpatialSession(deps: SpatialSessionDeps): SpatialSession {
  // ★ §13 S4-4b — LE RIDER `home`, CALCULÉ UNE FOIS, ET UNE FAUTE IMPOSSIBLE À MOITIÉ.
  // Deux raisons de ne pas écrire `...(deps.home !== 'root' ? … : {})` sur chaque site :
  //  · une seule encodage pour les DEUX verbes de placement (les sites frères ne peuvent plus
  //    divergerP), et zéro branche par dispatch (loi des trois zéros sur un chemin de geste) ;
  //  · surtout : `home` est REQUIS pour tsc, mais les harnais de test sont en `.mjs` — donc NON
  //    typés. Un `deps.home` absent y rendrait `deps.home !== 'root'` VRAI et poserait un
  //    `home: undefined` sur la commande, c'est-à-dire une clé de plus sur un chemin qui doit
  //    rester byte-identique à la racine. Le refus BRUYANT ci-dessous rend ce demi-état
  //    inatteignable, au lieu de le rattraper.
  if (typeof deps.home !== 'string' || deps.home === '') {
    throw new Error("spatial-session: `home` is required ('root' or a window ctxId)");
  }
  const homeRider: { readonly home?: string } = deps.home === 'root' ? {} : { home: deps.home };
  const panes = new Map<string, PaneEntry>();
  let preview: {
    paneId: string; x0: number; y0: number;
    anchorPx: { x: number; y: number }; zR: number;
    restW: number; restH: number;
    // rider #2, seal r1 LOW: the HOVERED-cell port, resolved ONCE per move (portAt walks the
    // tree and allocates closures — twice per coalesced move broke the 3-zeros law). A port
    // is an object of LIVE closures, so caching it never stales the camera; the cell under
    // the pointer only changes on a move — exactly when this refreshes.
    hostPort: SpatialHostPort;
  } | null = null;
  let disposed = false;
  let rideFrame: (() => void) | null = null;           // cancel of the queued ride frame
  let grabbedPane: string | null = null;               // seal p1: the single-driver re-grab latch (O(1) move/drop too)

  const calm = (): boolean => deps.bus.get('reducedMotion') === true;

  // ── U5 host routing: parked panes read THEIR host's port; everything else = global ─────────
  const globalPort: SpatialHostPort = {
    camera: () => deps.camera(),
    cellRect: () => deps.cellRect(),
    ...(deps.dataFromWorld !== undefined ? { dataFromWorld: (x: number, y: number) => deps.dataFromWorld!(x, y) } : {}),
    ...(deps.worldFromData !== undefined ? { worldFromData: (b: number, pr: number) => deps.worldFromData!(b, pr) } : {}),
  };
  const portFor = (paneId: string): SpatialHostPort => deps.hostPortOf?.(paneId) ?? globalPort;
  const portAt = (x: number, y: number): SpatialHostPort => deps.portAtPoint?.(x, y) ?? globalPort;

  // ── emission (ON CHANGE only — rest-zero structural) ──────────────────────────────────────
  const emit = (): void => {
    if (disposed) return;
    const out: SpatialQuadOut[] = [];
    {
      const t = deps.now();
      const isCalm = calm();                           // §10: Calme cuts the whisper, never the placement
      for (const [paneId, e] of panes) {
        // U5: the parked pane projects through ITS host (fallback = the P5 global voice)
        const hp = portFor(paneId);
        const cam = hp.camera();
        const cell = hp.cellRect();
        if (cam === null || cell === null) continue;
        const zLim = deps.math.zLimOf(cam);
        const zRPose = deps.math.zRofNorm(cam, e.zNorm);
        let zR = zRPose;
        if (e.ride !== null) {
          const tau = e.ride.durMs <= 0 ? 1 : (t - e.ride.t0) / e.ride.durMs;
          zR = deps.math.surfaceZR(e.ride.zR0, tau);
        }
        const bias = isCalm ? 0 : deps.math.dofBias(zR, zLim);
        const atten = isCalm ? 1 : deps.math.farAtten(zR, zLim);
        const anchor = e.grab !== null ? e.grab.anchor : e.anchor;
        if (anchor.kind === 'viewport') {
          out.push({
            paneId, anchorMode: 'viewport',
            anchorX: cell.x + anchor.cellFracX * cell.w,
            anchorY: cell.y + anchor.cellFracY * cell.h,
            halfW: e.restW / 2, halfH: e.restH / 2,
            depth: zR, zR,
            billboard: true, flat: false, mipBias: bias, opacity: atten,
            radiusPx: QUAD_RADIUS_PX, bandPx: QUAD_BAND_PX, accent: [...QUAD_ACCENT],
          });
        } else if (hp.worldFromData !== undefined && e.rung !== 'culled') {
          // chart-anchored (§8 ladder): WORLD anchor + WORLD depth (§3.3 chart slots) — the
          // shader projects through M per frame (parallax exact between snapshots).
          const wpt = hp.worldFromData(anchor.bar, anchor.price);
          const zW = wpt !== null ? deps.math.worldZforZR(cam, wpt.x, wpt.y, zR) : null;
          if (wpt !== null && zW !== null) {
            if (e.rung === 'full') {
              out.push({
                paneId, anchorMode: 'chart', anchorX: wpt.x, anchorY: wpt.y,
                halfW: e.restW / 2, halfH: e.restH / 2, depth: zW, zR,
                billboard: e.billboard, flat: false, mipBias: bias, opacity: atten,
                radiusPx: QUAD_RADIUS_PX, bandPx: QUAD_BAND_PX, accent: [...QUAD_ACCENT],
              });
            } else if (e.rung === 'proxy') {
              // fixed SCREEN size (§8): halves pre-scaled by the snapshot w — the shader's
              // 1/w cancels it (exact at settled cadence). Emitted id = the store tex key.
              out.push({
                paneId: paneId + PROXY_TEX_SUFFIX, anchorMode: 'chart', anchorX: wpt.x, anchorY: wpt.y,
                halfW: (PROXY_W / 2) * e.lodW, halfH: (PROXY_H / 2) * e.lodW, depth: zW, zR,
                billboard: true, flat: false, mipBias: 0, opacity: 1,
                radiusPx: QUAD_RADIUS_PX * e.lodW, bandPx: QUAD_BAND_PX * e.lodW, accent: [...QUAD_ACCENT],
              });
            } else {
              // point rung: flat accent dot (mode bit2, no texture), fully rounded
              out.push({
                paneId, anchorMode: 'chart', anchorX: wpt.x, anchorY: wpt.y,
                halfW: DOT_R * e.lodW, halfH: DOT_R * e.lodW, depth: zW, zR,
                billboard: true, flat: true, mipBias: 0, opacity: 1,
                radiusPx: DOT_R * e.lodW, bandPx: 0, accent: [...QUAD_ACCENT],
              });
            }
          }
        }
        // chart-anchored WITHOUT the affine (pre-S7 glue): no quad — never a wrong-position
        // draw; the placement stays complete in the store and paneCount stays honest.
      }
      if (preview !== null) {
        // rider #2 — the preview projects (dof bias / far atten) through the HOVERED cell's
        // camera: the same port the commit will use; the global voice is the fallback. The
        // S7 p1 GUARD holds in its WIDENED form: no camera ANYWHERE ⇒ NO preview quad (never
        // a phantom billboard — the invariant chart-boot leans on at boot-rehydrate).
        const pCam = preview.hostPort.camera() ?? deps.camera();
        if (pCam !== null) {
        const pZLim = deps.math.zLimOf(pCam);
        const pBias = isCalm ? 0 : deps.math.dofBias(preview.zR, pZLim);
        const pAtten = isCalm ? 1 : deps.math.farAtten(preview.zR, pZLim);
        out.push({
          paneId: preview.paneId, anchorMode: 'viewport',
          anchorX: preview.anchorPx.x, anchorY: preview.anchorPx.y,
          halfW: preview.restW / 2, halfH: preview.restH / 2,
          depth: preview.zR, zR: preview.zR,
          billboard: true, flat: false, mipBias: pBias, opacity: pAtten,
          radiusPx: QUAD_RADIUS_PX, bandPx: QUAD_BAND_PX, accent: [...QUAD_ACCENT],
        });
        }
      }
    }
    deps.onQuads(out.length > 0 ? out : null);
  };

  // ── the « remonter » ride loop (alive ONLY while ≥1 ride runs) ─────────────────────────────
  const tickRides = (): void => {
    rideFrame = null;
    if (disposed) return;
    const t = deps.now();
    let alive = false;
    for (const [paneId, e] of [...panes]) {
      if (e.ride === null) continue;
      const tau = e.ride.durMs <= 0 ? 1 : (t - e.ride.t0) / e.ride.durMs;
      if (tau >= 1) finishSurface(paneId, e);
      else alive = true;
    }
    emit();
    if (alive && rideFrame === null) rideFrame = deps.frames.queue(tickRides);
  };

  const ensureRideLoop = (): void => {
    if (rideFrame === null) rideFrame = deps.frames.queue(tickRides);
  };

  // ── machines (minted at COMMIT; eviction surfaces instantly) ───────────────────────────────
  const mintMachine = (paneId: string): PaneEntry['machine'] => {
    try {
      const run = runMachine(matterMachineDef({ id: `spatial:${paneId}`, initial: 'spatial' }), {
        bus: deps.bus,
        frames: deps.frames,
        timers: deps.timers,
        onError: (err) => deps.onError(err, `spatial-machine:${paneId}`),
        // the liquid entry/exit skin effects are UNREACHABLE from 'spatial' (GRAB:'ignore',
        // sealed row) — typed no-ops keep the handler table total without inventing behavior.
        handlers: { 'skin-grab': () => {}, 'skin-settle': () => {} },
      });
      const made = { service: run.service, dispose: () => run.runtime.dispose() };
      made.service.subscribe(() => {
        // SURFACE_LOST / SURFACE both land 'floating' — the session's runtime must follow.
        // SURFACE is sent by finishSurface itself (already cleaned); an EVICTION arrives
        // here first: surface INSTANTLY (placement preserved as a float — §2bis).
        if (made.service.is('floating') && panes.has(paneId)) {
          const e = panes.get(paneId)!;
          if (e.ride === null) {
            // seal p10 (MED): the eviction is the 5th takeover — void the pending flush NOW.
            // finishSurface voids too (p7) but only at the NEXT rAF; a scrub timer due in the
            // setTimeout-before-rAF window would commit a phantom update-spatial in between.
            voidScrub(e);
            // seal p12 (MED): same window, same law for the GRAB driver — the store-side
            // takeover wins (the onPlacementChanged mirror). A grab left alive lets a
            // pointerup racing the rAF commit a phantom update-spatial and float the pane
            // at the drop anchor instead of the pre-grab one (non-deterministic landing).
            if (e.grab !== null) {
              e.grab = null;
              if (grabbedPane === paneId) grabbedPane = null;
            }
            e.ride = { zR0: currentZR(paneId, e), t0: deps.now(), durMs: 0 };
            ensureRideLoop();
          }
        }
      });
      return made;
    } catch (err) {
      deps.onError(err, `spatial-machine-mint:${paneId}`);
      return null;
    }
  };

  const currentZR = (paneId: string, e: PaneEntry): number => {
    const cam = portFor(paneId).camera();              // U5: the ride's zR speaks the HOST's camera
    return cam !== null ? deps.math.zRofNorm(cam, e.zNorm) : 0;
  };

  // seal p7 (MED): the machine steps its entry guards INSIDE runMachine — a hostChartCell
  // already dead at mint lands 'floating' BEFORE the subscribe attaches (birth eviction),
  // so the callback never sees it and the pane would STRAND (store 'spatial', machine
  // 'floating', zero frames scheduled). Poll ONCE after the entry exists: the standard
  // subscribe-then-poll-current discipline; the pane surfaces instantly instead.
  const settleBirthEviction = (paneId: string): void => {
    const e = panes.get(paneId);
    if (e === undefined || e.machine === null) return;
    if (e.machine.service.is('floating') && e.ride === null) {
      e.ride = { zR0: currentZR(paneId, e), t0: deps.now(), durMs: 0 };
      ensureRideLoop();
    }
  };

  // ── S5 LOD (§8): transitions ONLY at camera-snapshot/pose events — NEVER per frame ──────
  const refreshLod = (paneId: string): void => {
    const e = panes.get(paneId);
    const hp = e !== undefined ? portFor(paneId) : null;   // U5: LOD ratios through the HOST camera
    const cam = hp !== null ? hp.camera() : null;
    if (e === undefined || cam === null || e.lod === null || hp!.worldFromData === undefined) return;
    if (e.ride !== null) return;                       // rung FROZEN during a ride (the pane is leaving)
    if (e.anchor.kind !== 'chart') return;
    const w = hp!.worldFromData(e.anchor.bar, e.anchor.price);
    if (w === null) return;
    const input = deps.math.lodInput(cam, w, deps.math.zRofNorm(cam, e.zNorm), e.restW, e.restH, e.billboard);
    if (input === null) return;                        // degenerate camera: keep the rung — a glitch never suspends
    e.lodW = input.w;
    const prev = e.rung;
    e.rung = e.lod.rung(input.ratio, input.frustumOut);
    if (e.rung !== prev) settleRungPorts(paneId, e, prev);
  };

  const settleRungPorts = (paneId: string, e: PaneEntry, prev: LodRung): void => {
    if (e.rung === 'proxy' && deps.proxyTex !== undefined) {
      deps.proxyTex.ensure(paneId, deps.sparklineOf?.(paneId) ?? null);   // rung ENTRY raster (§8)
      e.proxyEnsured = true;
    }
    if (e.rung === 'proxy') deps.live?.setProxyLive(paneId, true);        // S6: slow re-ensure cadence ON
    else if (prev === 'proxy') deps.live?.setProxyLive(paneId, false);
    if (e.rung === 'culled' && prev !== 'culled' && !e.keepAliveIfCulled && !e.suspended) {
      e.suspended = true;
      deps.lifecycle?.suspend(paneId);                 // frees heavy DOM/live feed (the PORT cycle)
    }
    if (e.rung !== 'culled' && e.suspended) {
      e.suspended = false;
      deps.lifecycle?.resume(paneId);                  // auto resume on re-entry (§8)
    }
  };

  /** pane-exit balance (§8): a suspended pane RESUMES (its DOM returns to normal life) and
   *  the proxy store entry drops — called by forget/finishSurface/dispose. */
  const dropLodSideEffects = (paneId: string, e: PaneEntry): void => {
    if (e.suspended) { e.suspended = false; deps.lifecycle?.resume(paneId); }
    if (e.proxyEnsured) { e.proxyEnsured = false; deps.proxyTex?.drop(paneId); }
    if (e.rung === 'proxy') deps.live?.setProxyLive(paneId, false);   // S6: the cadence never outlives the rung
  };

  const refreshAllLod = (): void => { for (const paneId of panes.keys()) refreshLod(paneId); };

  /** anchorMode flip: chart mints a fresh ladder (rung state is per-anchor-life); viewport
   *  drops it — and settles any live LOD side effects (suspend/proxy) first. */
  const remintLadder = (paneId: string, e: PaneEntry): void => {
    if (e.anchorMode === 'chart') {
      if (e.lod === null) { e.lod = deps.math.makeLodLadder(); e.rung = 'full'; e.lodW = 1; }
    } else if (e.lod !== null) {
      dropLodSideEffects(paneId, e);
      e.lod = null;
      e.rung = 'full';
      e.lodW = 1;
    }
  };

  // seal p5: ANY takeover voids a pending scrub flush — the law onPlacementChanged already
  // applied, owed at every gestural takeover too (a timer armed BEFORE the takeover would
  // fire mid-ride/mid-grab = phantom commit, or post-toggle = redundant undo entry). The
  // scrubbed zNorm is NEVER lost: surface rides from it, drop/toggle commit e.zNorm anyway.
  const voidScrub = (e: PaneEntry): void => {
    if (e.scrubTimer !== null) { deps.timers.clearTimeout(e.scrubTimer as never); e.scrubTimer = null; }
  };

  // ── commit + adopt ─────────────────────────────────────────────────────────────────────────
  const adoptCapture = (paneId: string): void => {
    const view = deps.capture.getView(paneId);
    if (view !== null) {
      deps.spatialTx.adopt(paneId, view.handle.texId, view.texW, view.texH);
      deps.live?.register(paneId, view.texW, view.texH);   // S6: the texture is resident — live set joins
      deps.capture.release(paneId);                    // the transient parks; the resident copy is independent
      return;
    }
    // §5.4 not-ready is NORMAL — material-mode rides until the capture lands.
    const off = deps.capture.onReady(paneId, () => {
      off();
      const owner = panes.get(paneId);
      if (owner !== undefined) owner.pendingAdopt = null;   // settled naturally
      if (disposed || owner === undefined) { deps.capture.release(paneId); return; }
      const v = deps.capture.getView(paneId);
      if (v !== null) {
        deps.spatialTx.adopt(paneId, v.handle.texId, v.texW, v.texH);
        deps.live?.register(paneId, v.texW, v.texH);
      }
      deps.capture.release(paneId);
    });
    const owner = panes.get(paneId);
    if (owner !== undefined) owner.pendingAdopt = () => { off(); deps.capture.release(paneId); };
  };

  const commitLift = (paneId: string, anchor: SpatialAnchor, zNorm: number, restW: number, restH: number): boolean => {
    // S7 seal p3 (MED): the entry EXISTS BEFORE the dispatch — the store notifies its
    // subscribers SYNCHRONOUSLY inside dispatch, and the S7 glue re-enters through
    // syncModel → session.restore mid-commit. With the entry present, restore no-ops on
    // panes.has (the documented invariant); the old order let restore mint machine A which
    // the post-dispatch panes.set then overwrote with B — A leaked its bus subscription
    // FOREVER (one zombie machine per lift, silent). Refusal rolls the local mint back.
    panes.set(paneId, {
      anchorMode: anchor.kind, anchor, zNorm, billboard: true,
      restW, restH, machine: mintMachine(paneId), ride: null, grab: null, scrubTimer: null, pendingAdopt: null,
      lod: null, rung: 'full', lodW: 1, keepAliveIfCulled: false, suspended: false, proxyEnsured: false,
    });
    // ★ sceau p4 (HIGH) — LE RIDER `home`. `lift-spatial` est un verbe de PLACEMENT : sans rider,
    // `arrivalHome` retombe sur la RACINE et le pane quitte ma surface. Mesuré depuis un satellite
    // floats-only : `pane:f` passe de `home ctx-w1` (float) à `home root` (spatial), `sat.floats`
    // devient vide, l'ENTRÉE SATELLITE DISPARAÎT (« jamais de fenêtre fantôme ») et `locateWindow`
    // rend 'nowhere' ⇒ (T6) MORT DE FENÊTRE. Autrement dit : lever un pane dans une fenêtre
    // secondaire la TUAIT. Le rider est OMIS pour la racine — obligation, pas seulement parité :
    // `resolveHome` REFUSE `home: 'root'` avec son motif (« 'root' is not a window id »).
    const applied = deps.dispatch({
      kind: 'lift-spatial', paneId,
      placement: { anchorMode: anchor.kind, zNorm, billboard: true, anchor, keepAliveIfCulled: false },
      paneRecord: null, index: null,
      ...homeRider,
      scope: paneScope(paneId),
    });
    if (!applied) {
      const e = panes.get(paneId);
      e?.machine?.dispose();
      panes.delete(paneId);
      return false;
    }
    settleBirthEviction(paneId);
    adoptCapture(paneId);
    return true;
  };

  // seal p3 MED: cellFrac CLAMPED at the source — the store clamps at sanitize, and an
  // unclamped runtime would render off-cell while the store holds the edge (silent desync,
  // the success-path sibling of the p2 refusal fix). Clamping here also pins the PREVIEW to
  // the edge = faithful to what the drop will commit.
  const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
  const cellFracIn = (cell: Rect | null, px: number, py: number): SpatialAnchor | null => {
    if (cell === null || !(cell.w > 0) || !(cell.h > 0)) return null;
    return { kind: 'viewport', cellFracX: clamp01((px - cell.x) / cell.w), cellFracY: clamp01((py - cell.y) / cell.h) };
  };
  // (rider #2 closed the last global-voice preview boundary: depth, dof and atten all read
  // portAt — the dead cellFracOf vestige left with it; every anchor maps per-host above.)

  // ── surface (« remonter ») ─────────────────────────────────────────────────────────────────
  const finishSurface = (paneId: string, e: PaneEntry): void => {
    // seal p7→p10: forward-defensive belt — since p10 EVERY ride creator voids at takeover
    // (surface, eviction subscribe), so this is a no-op today; it stays so a FUTURE creator
    // that forgets the takeover void can never carry a live timer through panes.delete
    // (phantom fire on a re-lifted same id). Idempotent by construction.
    voidScrub(e);
    // seal p9: an eviction can land mid-grab (the machine subscribe only checks e.ride) —
    // this exit deletes the pane, so it releases the single-driver latch too (forget/dispose
    // symmetry; a stale latch would refuse every grab until the next move/drop auto-heal).
    if (grabbedPane === paneId) grabbedPane = null;
    // seal p6 (LOW): the 4th pane-exit settles a deferred adopt too (forget/dispose symmetry) —
    // surface→close-the-float-before-raster would otherwise strand the confirmed capture.
    if (e.pendingAdopt !== null) { e.pendingAdopt(); e.pendingAdopt = null; }
    dropLodSideEffects(paneId, e);                     // §8 exit balance (surface = the pane leaves the lane)
    const hp = portFor(paneId);                        // U5: the surfaced float lands where the HOST shows it
    const cell = hp.cellRect();
    let rect: Rect = { x: 24, y: 24, w: e.restW, h: e.restH };
    if (cell !== null && e.anchor.kind === 'viewport') {
      // zR = 0 ⇒ the screen rect IS the float rect (w = 1 — the §11 entry symmetry).
      rect = {
        x: cell.x + e.anchor.cellFracX * cell.w - e.restW / 2,
        y: cell.y + e.anchor.cellFracY * cell.h - e.restH / 2,
        w: e.restW, h: e.restH,
      };
    } else if (cell !== null && e.anchor.kind === 'chart' && hp.worldFromData !== undefined) {
      // S5 seal p5 (MED): the CHART mirror of the same symmetry — the ride lands at zR = 0,
      // where the pane's screen rect IS the projection of its data anchor (w = 1). Without
      // this branch a chart pane surfaced/evicted TELEPORTS to the (24,24) corner (~455 px).
      const cam = hp.camera();
      const wpt = cam !== null ? hp.worldFromData(e.anchor.bar, e.anchor.price) : null;
      const v = cam !== null && wpt !== null ? deps.math.chartAnchorToViewport(cam, wpt, 0) : null;
      if (v !== null) rect = { x: v.x - e.restW / 2, y: v.y - e.restH / 2, w: e.restW, h: e.restH };
      // v === null (dead camera / degenerate projection / no affine): the corner fallback
      // stands — the true degenerate case only.
    }
    // S7 seal p3 (LOW — the commitLift re-entrance class, destruction side): tear down
    // LOCALLY before the dispatch — the synchronous re-entrant syncModel « left » branch
    // then finds the pane already gone (forget no-ops) instead of double-disposing and
    // double-posting the spatial drops (measured: 4 comp/spatial-drop for one surface).
    e.machine?.service.send({ type: 'SURFACE' });
    e.machine?.dispose();
    deps.spatialTx.drop(paneId);
    deps.live?.unregister(paneId);
    panes.delete(paneId);
    // ★ sceau p4 (HIGH) — le rider `home`, chemin de RETOUR (voir `beginLift`). Mesuré : sans lui,
    // reposer un pane spatial d'un satellite le renvoie dans la lane flottante de la RACINE et tue
    // l'entrée satellite. Le sens du geste est « repose-le CHEZ MOI », jamais « rends-le à la
    // principale » — ce dernier a son propre verbe, `redock-pane`, et c'est l'utilisateur qui le
    // demande. Omis pour la racine (resolveHome refuse `home: 'root'`).
    const applied = deps.dispatch({
      kind: 'float-pane', paneId, rect, z: deps.topZ() + 1, pinned: false,
      paneRecord: null, index: null,
      ...homeRider,
      scope: paneScope(paneId),
    });
    if (!applied) deps.onError(new Error(`surface refused for '${paneId}'`), 'spatial-surface');
  };

  // ── the scrub coalescer (§6: ONE update-spatial per scrub) ─────────────────────────────────
  const flushScrub = (paneId: string): void => {
    const e = panes.get(paneId);
    if (e === undefined || disposed) return;
    e.scrubTimer = null;
    deps.dispatch({
      kind: 'update-spatial', paneId,
      // S5 seal p1 (MED): PRESERVE the stored keepAlive — update-spatial REPLACES the whole
      // pose in the store; a hardcoded false would silently clobber the user's opt-in.
      placement: { anchorMode: e.anchorMode, zNorm: e.zNorm, billboard: e.billboard, anchor: e.anchor, keepAliveIfCulled: e.keepAliveIfCulled },
      scope: paneScope(paneId),
    });
  };

  return {
    beginLift(paneId, x0, y0) {
      // panes.has: a pane ALREADY spatial refuses a 2nd lift (kbdLift symmetry, seal p3 —
      // else commitLift's panes.set would orphan the old machine/timer/residency).
      if (disposed || preview !== null || panes.has(paneId)) return;
      const rect = deps.paneRectOf(paneId);
      const restW = rect !== null ? rect.w : 320;
      const restH = rect !== null ? rect.h : 240;
      // header lifts arrive PRE-ARMED (§5.4); tab lifts arm THEMSELVES (obligation c).
      // header lifts arrive PRE-ARMED (§5.4); a null view means tab-lift OR an in-flight
      // header raster — the real controller's arm is IDEMPOTENT on an in-flight pane
      // (LRU/snapshotFn refresh, no double rasterize — capture-replay contract), so the
      // self-arm is safe on both (obligation c).
      if (deps.capture.getView(paneId) === null) {
        try { deps.capture.arm(paneId, () => deps.snapshotOf(paneId)); }
        catch (err) { deps.onError(err, 'spatial-tab-arm'); }
      }
      try { deps.capture.confirmDrag(paneId); } catch { /* not-armed race: material-mode rides */ }
      preview = { paneId, x0, y0, anchorPx: { x: x0, y: y0 }, zR: -0, restW, restH, hostPort: portAt(x0, y0) };
      deps.onLift?.(paneId);
      emit();
    },

    moveLift(x, y) {
      if (disposed || preview === null) return;
      // rider #2 (P5-ratified) — the preview depth maps in the HOVERED cell's camera: the
      // SAME port the drop will commit through (portAt), so the depth never pops at release.
      // Fallback = the P5 global voice (an off-cell hover keeps the preview stable).
      // Resolved ONCE here; emit() reuses the cached LIVE port (seal r1 LOW — 3-zeros law).
      preview.hostPort = portAt(x, y);
      const cam = preview.hostPort.camera() ?? deps.camera();
      if (cam !== null) {
        const drag = Math.hypot(x - preview.x0, y - preview.y0);
        preview.zR = deps.math.depthMap(drag, deps.math.zLimOf(cam));
      }
      preview.anchorPx = { x, y };
      emit();
    },

    dropLift(x, y, landX, landY) {
      if (disposed || preview === null) return;
      const p = preview;
      preview = null;
      const lp = portAt(landX, landY);                 // U5: the anchor COMMITS into the LANDING cell
      const cam = lp.camera();
      const anchor = cellFracIn(lp.cellRect(), landX, landY);
      if (cam === null || anchor === null) {           // no scene to land in — clean cancel
        deps.capture.release(p.paneId);
        deps.onLiftCancel?.(p.paneId);
        emit();
        return;
      }
      const drag = Math.hypot(x - p.x0, y - p.y0);
      const zR = deps.math.depthMap(drag, deps.math.zLimOf(cam));
      const zNorm = deps.math.normOfZR(cam, zR);
      if (!commitLift(p.paneId, anchor, zNorm, p.restW, p.restH)) {
        deps.capture.release(p.paneId);
        deps.onLiftCancel?.(p.paneId);
      }
      emit();
    },

    cancelLift() {
      if (disposed || preview === null) return;
      const p = preview;
      preview = null;
      deps.capture.release(p.paneId);                  // terminal — the port owns the pairing
      deps.onLiftCancel?.(p.paneId);
      emit();
    },

    kbdLift(paneId) {
      if (disposed || preview !== null || panes.has(paneId)) return;
      const rect = deps.paneRectOf(paneId);
      if (rect === null) return;
      const lp = portAt(rect.x + rect.w / 2, rect.y + rect.h / 2);   // U5: commit into the cell under the float
      const cell = lp.cellRect();
      if (cell === null) return;
      const anchor = cellFracIn(cell, rect.x + rect.w / 2, rect.y + rect.h / 2);
      if (anchor === null) return;
      try { deps.capture.arm(paneId, () => deps.snapshotOf(paneId)); }
      catch (err) { deps.onError(err, 'spatial-kbd-arm'); }
      try { deps.capture.confirmDrag(paneId); } catch { /* material-mode rides */ }
      if (commitLift(paneId, anchor, KBD_LIFT_ZNORM, rect.w, rect.h)) {
        deps.onLift?.(paneId);
        emit();
      } else {
        deps.capture.release(paneId);
      }
    },

    grabParked(paneId, x, y) {
      const e = panes.get(paneId);
      if (e === undefined || disposed || e.ride !== null) return false;
      if (grabbedPane !== null) return false;          // seal p1: single-driver — a 2nd grab refuses (the matter GRAB:'ignore' analogue)
      // seal p2 MED: an in-plane cellFrac re-grab only MEANS something for a viewport pane —
      // a chart-anchored one needs the data affine (S7). Refusing here also kills the
      // cross-anchorMode foreign-toggle window structurally (the desync repro).
      if (e.anchorMode !== 'viewport') return false;
      const anchor = cellFracIn(portFor(paneId).cellRect(), x, y);   // U5: re-grab maps in the HOST cell
      if (anchor === null) return false;
      const rearmScrub = e.scrubTimer !== null;        // read BEFORE voidScrub — a cancel owes this flush
      voidScrub(e);                                    // seal p5: the drop will commit e.zNorm
      e.grab = { anchor, prev: e.anchor, rearmScrub };
      grabbedPane = paneId;
      emit();
      return true;
    },

    canGrabParked(paneId) {
      const e = panes.get(paneId);
      if (e === undefined || disposed || e.ride !== null || grabbedPane !== null || e.anchorMode !== 'viewport') return false;
      // the COMPLETE mirror (round-3 LOW-b): grabParked also refuses when the host cell rect
      // cannot map a cellFrac — hitAt may still hit through the global/other camera, and a
      // consumed-then-abandoned press would swallow the chart's gesture for nothing.
      const cell = portFor(paneId).cellRect();
      return cell !== null && cell.w > 0 && cell.h > 0;
    },

    moveParked(x, y) {
      if (disposed || grabbedPane === null) return;
      const e = panes.get(grabbedPane);
      if (e === undefined || e.grab === null) { grabbedPane = null; return; }
      const anchor = cellFracIn(portFor(grabbedPane).cellRect(), x, y);
      if (anchor !== null) { e.grab.anchor = anchor; emit(); }
    },

    dropParked(x, y) {
      if (disposed || grabbedPane === null) return;
      const paneId = grabbedPane;
      grabbedPane = null;
      const e = panes.get(paneId);
      if (e === undefined || e.grab === null) return;
      const anchor = cellFracIn(portFor(paneId).cellRect(), x, y) ?? e.grab.anchor;
      const prev = e.grab.prev;
      const rearmScrub = e.grab.rearmScrub;
      e.grab = null;
      const applied = deps.dispatch({
        kind: 'update-spatial', paneId,
        placement: { anchorMode: e.anchorMode, zNorm: e.zNorm, billboard: e.billboard, anchor, keepAliveIfCulled: e.keepAliveIfCulled },
        scope: paneScope(paneId),
      });
      // seal p2 MED: a refused drop (foreign commit raced the gesture) restores the
      // PRE-GRAB anchor — the runtime never renders a pose the store refused. r10-LOW-1:
      // that refusal also dropped this commit's zNorm carrier — a scrub voided by the grab
      // re-arms its flush (the cancelParked law: the depth is NEVER lost), retrying against
      // the post-race store in SCRUB_IDLE_MS.
      e.anchor = applied ? anchor : prev;
      if (!applied && rearmScrub && e.scrubTimer === null) e.scrubTimer = deps.timers.setTimeout(() => flushScrub(paneId), SCRUB_IDLE_MS);
      emit();
    },

    cancelParked() {
      if (disposed || grabbedPane === null) return;
      const paneId = grabbedPane;
      const e = panes.get(paneId);
      grabbedPane = null;
      if (e === undefined || e.grab === null) return;
      const rearm = e.grab.rearmScrub;
      e.grab = null;                                   // e.anchor was never touched — the preview dies, the parked pose re-emits
      // the abort cancels the ANCHOR, never the depth: a scrub flush voided by this grab is
      // re-armed (round-2 MED-1 — cancel was the ONE voidScrub exit that committed nothing,
      // leaving the store at the pre-scrub depth while the runtime rendered the scrubbed one).
      if (rearm && e.scrubTimer === null) e.scrubTimer = deps.timers.setTimeout(() => flushScrub(paneId), SCRUB_IDLE_MS);
      emit();
    },

    scrubDepth(paneId, deltaY) {
      const e = panes.get(paneId);
      // e.grab/e.ride: wheel during an in-flight re-grab OR « remonter » refuses (seal p3+p4 —
      // one driver per pane; under a ride emit() shows surfaceZR, so a scrub would mutate
      // zNorm INVISIBLY and its idle flush (200 ms < ride 250 ms) would commit a phantom
      // depth — undo would then resurrect the pane at a never-displayed pose).
      if (e === undefined || disposed || e.grab !== null || e.ride !== null || !Number.isFinite(deltaY)) return false;
      const next = e.zNorm - deltaY * SCRUB_ZNORM_PER_PX;   // wheel up (deltaY<0) pulls TOWARD the viewer (zR grows — front of glass); wheel down pushes INTO the scene
      e.zNorm = next < -1 ? -1 : next > 1 ? 1 : next;
      if (e.scrubTimer !== null) deps.timers.clearTimeout(e.scrubTimer as never);
      e.scrubTimer = deps.timers.setTimeout(() => flushScrub(paneId), SCRUB_IDLE_MS);
      refreshLod(paneId);                              // §8: a depth change moves the projected ratio (event, not frame)
      emit();
      return true;
    },

    toggleAnchor(paneId) {
      const e = panes.get(paneId);
      const hp = portFor(paneId);                      // U5: the toggle converts through the HOST
      const cam = hp.camera();
      const cell = hp.cellRect();
      // e.grab/e.ride (seal p4): a toggle mid-grab would flip the STORE to chart while the
      // grab preview stays viewport — the drop then builds anchorMode='chart'+anchor viewport,
      // breaking the anchorMode≡anchor.kind invariant the store treats as a hard error.
      if (e === undefined || disposed || e.grab !== null || e.ride !== null) return false;
      if (cam === null || cell === null || !(cell.w > 0) || !(cell.h > 0)) return false;
      let next: { anchorMode: 'viewport' | 'chart'; anchor: SpatialAnchor } | null = null;
      if (e.anchor.kind === 'viewport') {
        if (hp.dataFromWorld === undefined) return false;
        const px = cell.x + e.anchor.cellFracX * cell.w;
        const py = cell.y + e.anchor.cellFracY * cell.h;
        const d = deps.math.viewportAnchorToChart(cam, { x: px, y: py }, deps.math.zRofNorm(cam, e.zNorm), hp.dataFromWorld);
        if (d === null) return false;
        next = { anchorMode: 'chart', anchor: { kind: 'chart', bar: d.bar, price: d.price } };
      } else {
        if (hp.worldFromData === undefined) return false;
        const w = hp.worldFromData(e.anchor.bar, e.anchor.price);
        if (w === null) return false;
        const v = deps.math.chartAnchorToViewport(cam, w, deps.math.zRofNorm(cam, e.zNorm));
        if (v === null) return false;
        next = { anchorMode: 'viewport', anchor: { kind: 'viewport', cellFracX: clamp01((v.x - cell.x) / cell.w), cellFracY: clamp01((v.y - cell.y) / cell.h) } };
      }
      const applied = deps.dispatch({
        kind: 'update-spatial', paneId,
        placement: { anchorMode: next.anchorMode, zNorm: e.zNorm, billboard: e.billboard, anchor: next.anchor, keepAliveIfCulled: e.keepAliveIfCulled },
        scope: paneScope(paneId),
      });
      if (!applied) return false;
      // seal p6 (MED): voidScrub on the SUCCESS path only — this commit carried e.zNorm, a
      // later flush would re-commit it. A REFUSED toggle (no affine / degenerate conversion /
      // refused dispatch) must leave the pending flush ALIVE: it is the only carrier left for
      // the scrubbed depth (killing it would silently desync runtime z from the store).
      voidScrub(e);
      e.anchorMode = next.anchorMode;
      e.anchor = next.anchor;
      remintLadder(paneId, e);                         // §8: the ladder exists exactly for chart anchors
      refreshLod(paneId);
      emit();
      return true;
    },

    surface(paneId) {
      const e = panes.get(paneId);
      // e.grab: « remonter » during an in-flight re-grab refuses (seal p3 — the ride and the
      // grab would race the same anchor; grabParked already refuses a riding pane).
      if (e === undefined || disposed || e.ride !== null || e.grab !== null) return false;
      voidScrub(e);                                    // seal p5: the pane leaves the lane — the ride departs FROM the scrubbed pose
      e.ride = { zR0: currentZR(paneId, e), t0: deps.now(), durMs: calm() ? 0 : SURFACE_RIDE_MS };
      ensureRideLoop();
      return true;
    },

    restore(paneId, placement, restSize) {
      if (disposed || panes.has(paneId)) return;
      panes.set(paneId, {
        anchorMode: placement.anchorMode, anchor: placement.anchor,
        zNorm: placement.zNorm, billboard: placement.billboard,
        restW: restSize.w, restH: restSize.h,
        machine: mintMachine(paneId), ride: null, grab: null, scrubTimer: null, pendingAdopt: null,
        lod: placement.anchorMode === 'chart' ? deps.math.makeLodLadder() : null,
        rung: 'full', lodW: 1, keepAliveIfCulled: placement.keepAliveIfCulled === true, suspended: false, proxyEnsured: false,
      });
      settleBirthEviction(paneId);
      refreshLod(paneId);
      emit();                                          // material-mode until the first capture lands (§12)
    },

    forget(paneId) {
      const e = panes.get(paneId);
      if (e === undefined) return;
      if (grabbedPane === paneId) grabbedPane = null;
      if (e.scrubTimer !== null) deps.timers.clearTimeout(e.scrubTimer as never);
      if (e.pendingAdopt !== null) { e.pendingAdopt(); e.pendingAdopt = null; }   // seal p4: settle the armed capture
      dropLodSideEffects(paneId, e);                   // §8: resume + drop the proxy entry
      e.machine?.dispose();
      deps.spatialTx.drop(paneId);
      deps.live?.unregister(paneId);
      panes.delete(paneId);
      emit();
    },

    onPlacementChanged(paneId, placement) {
      const e = panes.get(paneId);
      if (e === undefined || disposed) return;
      // a pending scrub flush would RE-COMMIT the stale runtime pose over the foreign/undo
      // value (the ghost-redo trap) — the store just spoke, the timer is void.
      voidScrub(e);
      // seal p2 MED: a foreign commit racing an in-flight re-grab WINS — the grab preview is
      // cancelled (drop becomes a no-op) so the runtime adopts the store verbatim. Keeping the
      // grab would rebuild a placement from a possibly-foreign anchorMode at drop (desync).
      if (e.grab !== null) {
        e.grab = null;
        if (grabbedPane === paneId) grabbedPane = null;
      }
      const modeFlipped = e.anchorMode !== placement.anchorMode;
      e.anchorMode = placement.anchorMode;
      e.anchor = placement.anchor;
      e.zNorm = placement.zNorm;
      e.billboard = placement.billboard;
      e.keepAliveIfCulled = placement.keepAliveIfCulled === true;
      if (e.keepAliveIfCulled && e.suspended) {        // §8: the owner just asked it to stay alive
        e.suspended = false;
        deps.lifecycle?.resume(paneId);
      } else if (!e.keepAliveIfCulled && e.rung === 'culled' && !e.suspended) {
        // S5 seal p1 (LOW): the SYMMETRIC flip — keepAlive turned OFF while already culled;
        // the rung has no transition to fire settleRungPorts, so suspend here or the live
        // feed leaks until the next camera/pose event (rest-zero means: possibly forever).
        e.suspended = true;
        deps.lifecycle?.suspend(paneId);
      }
      if (modeFlipped) remintLadder(paneId, e);
      refreshLod(paneId);
      emit();
    },

    onCameraChanged() {
      if (disposed || panes.size === 0) return;
      refreshAllLod();                                 // §8: ladder transitions at camera-SNAPSHOT cadence
      emit();
    },

    onDeviceLost() {
      if (disposed) return;
      for (const [paneId, e] of panes) {
        if (e.proxyEnsured && deps.proxyTex !== undefined) {
          deps.proxyTex.ensure(paneId, deps.sparklineOf?.(paneId) ?? null);
        }
      }
    },

    paneCount: () => panes.size,
    liftActive: () => preview !== null,

    dispose() {
      if (disposed) return;
      disposed = true;
      if (preview !== null) { deps.capture.release(preview.paneId); deps.onLiftCancel?.(preview.paneId); preview = null; }
      if (rideFrame !== null) { rideFrame(); rideFrame = null; }
      grabbedPane = null;
      for (const [paneId, e] of panes) {
        if (e.scrubTimer !== null) deps.timers.clearTimeout(e.scrubTimer as never);
        if (e.pendingAdopt !== null) { e.pendingAdopt(); e.pendingAdopt = null; }
        dropLodSideEffects(paneId, e);
        e.machine?.dispose();
        deps.spatialTx.drop(paneId);
        deps.live?.unregister(paneId);
      }
      panes.clear();
      deps.onQuads(null);
    },
  };
}
