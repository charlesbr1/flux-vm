// src/layout/skin-session.ts — the L4 CONDUCTOR: gesture facts → matter machines → soft-body
// rings → CompFrames on the sealed compositor client (P-LM palier 3 wiring · T1).
//
// The §2bis composition, each piece in its lane (DESIGN-l4-wiring §4): the MATTER machine per
// pane decides WHEN (its sealed requires-lines deliver the « Calme »/host evictions free); THIS
// module is the HOW (the frame loop, capture pairing, arm/disarm, fades); the SOFT-BODY ring is
// the physics (its own rest/grabbed/settling FSM — never duplicated here); the sealed CAPTURE
// controller owns texture lifetime; the sealed compositor CLIENT is the transport.
//
// Contract decisions this module pins:
//  · BAND-ONLY GESTURE FRAMES: every gesture CompPane is mode:'band' and NEVER carries `tex`
//    (the type forbids band+tex — live DOM below would double-paint). The capture cycle
//    (press-arm → confirmDrag → release+hysteresis → poolFlush) is fully wired and proven.
//    The FIRST 'filled' consumer is the P4 tab depth-swap GEL (deps.gel — tab-gel.ts): its
//    sheets arrive as per-tick channel views and are turned into CompPanes HERE with the
//    session's look (band, colors, zero rest ring); they paint FIRST (under any live gesture
//    skin). tabSwap() is the ingress; « Calme » gates it AND snaps riding sheets (this module
//    owns ALL reduced-motion policy — the gel module knows nothing of it).
//  · THE LOOP IS SESSION-OWNED, not entry-owned: a settle OUTLIVES liquid (the machine is
//    already floating/solid while the closed form rides), so io.frame's entry-scoped signal
//    would kill it exactly when it starts. The declared effects are the WHEN hooks; the rAF
//    loop lives here and stops when the last entry leaves.
//  · DROP SETTLES IMMEDIATELY toward the CURRENT rest, the commit retargets: the drop intent
//    reaches the conductor BEFORE the controller dispatches (the boot tees intents first), so
//    a refused drop (zone none, no commit) still settles; a landed commit arrives one drain
//    later as settleCommitted → setRest mid-settle re-releases toward the final rect (the
//    sealed soft-body contract). A float→dock commit sends SETTLE_FLOAT anyway (v0): matter
//    state is not read post-settle; hydration re-syncs it — the multi-chart wave re-judges.
//  · « CALME » IS ZERO-FRAME: the machine's requires line evicts liquid in the SAME drain as
//    the grab (grab→settle pair guaranteed — matter-state test pins it); the grab handler
//    checks the bus FIRST and pairs the capture without ever arming the compositor or minting
//    a live entry. A mid-drag flip snap-drops every live entry (no settle animation).
//  · REST-ZERO (I-LM3/§16): when the LAST entry leaves, the NEXT frame posts empty (the
//    compositor repaints per frame — the ghost band dies immediately), then REST_DISARM_MS
//    later the client disarms AND poolFlushes (0 GPU bytes at rest). Any re-grab inside the
//    window cancels the timer; after it fired, the next grab re-arms (configure is cheap §16).
//  · FADES ride pane COLORS (the band is visible even at δ=0): alpha ramps in over FADE_IN_MS
//    at grab, out over FADE_OUT_MS after the ring settles bit-exact — §5.4's « fondu bande ».
//    A re-grab mid-fade resumes from the CURRENT alpha (grabbedAt back-dated — no pop).
//  · DEVICE LOSS bumps every known pane's content generation (notifyContentChanged): parked
//    textures are stale on the fresh device and MUST re-capture behind their next reuse; the
//    band frames reference no texture, so nothing else reacts.
//  · P6 S5 SASH BAND (§3.8): the gutter's liquid skin is ONE MORE ENTRY in this same loop —
//    machineless (no matter machine, no capture, shadow forced 0: a seam never lifts), at
//    most one alive, keyed under SASH_KEY_PREFIX (outside every pane-mint alphabet). Its rest
//    RIDES the applied ghost solve (deps.seamRectOf, polled once per tick through settle AND
//    fade), so min-clamp stop, drop-commit hold and cancel-revert glide-home are all honest
//    structurally — no event plumbing, one geometry source: the screen's own solve.
//  · dispose() releases session-owned state ONLY (captures cancelled, machines disposed,
//    loop/timer dead). The CLIENT belongs to the glue (workspace-skin) — it disarms/disposes
//    right after, per the L4 ownership contract.

import type { ContextBus } from './context-bus.ts';
import type { FrameScheduler, TimerHost, EffectRuntime } from './effect-runtime.ts';
import { runMachine } from './effect-runtime.ts';
import type { MachineService } from './statechart.ts';
import type { MatterContext, MatterEvent, MatterFx, RestKind } from './matter-state.ts';
import { matterMachineDef } from './matter-state.ts';
import type { PaneKind } from './port.ts';
import type { CaptureRect } from './capture-geometry.ts';
import type { CaptureSnapshot } from './capture-replay.ts';
import type { CompFrame, CompPane, CompPaneColors, CompRect, Rgba } from './skin-renderer.ts';
import { DEFAULT_LENS_PX, DEFAULT_SKIN_COLORS, RING_N, ringPerimeter, ringRestNormals, packRingDeltas, maskGrade2b } from './skin-renderer.ts';
import type { SoftBodyParams, SoftBodyRing } from './soft-body.ts';
import { createSoftBody, ringRestPositions } from './soft-body.ts';

// ── Tunables (exported: the tests pin them; the governor L5 may drive them later) ─────────────

/** Disarm+poolFlush this long after the last entry left (≥ the station's 250 ms release
 *  hysteresis — flushing earlier would destroy textures the release path still parks). */
export const REST_DISARM_MS = 400;
/** FULL rim band width, css px (the L1 production regime: uniform 16). */
export const BAND_CSS = 16;

/** P6 S1 — the tracked-drag lag budget (css px): 3 × BAND_CSS. A live drag re-targets the
 *  rest per move; free verts may trail at most this far (soft-body.capLag) so the band stays
 *  ON its pane at any drag speed while the slow-drag look (lag < budget) is bit-identical to
 *  the sealed goldens. Within the corner-2d/fold envelopes by construction. */
export const TRACK_LAG_MAX_CSS = 3 * BAND_CSS;
export const FADE_IN_MS = 120;
export const FADE_OUT_MS = 150;
/** shadowZ 0→1 ramp while grabbed (§6 lift). */
export const SHADOW_RAMP_MS = 150;
/** Pinned ring vertices each side of the grip's nearest vertex (5 pins total). */
export const GRAB_PIN_SPAN = 2;
/** P6 S5 (§3.8) — the sash band's live-map namespace. Pane ids come from the model's mint
 *  families (`pane:`/`cell:`/record keys) — none starts with this prefix, so a sash entry can
 *  never collide with (nor be forgotten as) a pane. The '!' separator sits outside every
 *  model mint alphabet on purpose. */
export const SASH_KEY_PREFIX = 'sash!';
/** Arrival-jelly (§7 design, undock birth): fraction of the drop glide velocity injected into
 *  the born ring — the float SETTLES IN instead of popping. The soft-body per-substep clamp
 *  (|Δp| ≤ r/2) bounds even a violent throw; the cap below is belt-and-braces. */
export const ARRIVAL_GAIN = 0.35;
export const ARRIVAL_MAX_V = 2000;                 // px/s after gain

// ── Injected ports (STRUCTURAL subsets of the sealed surfaces — api-check pins both) ──────────

export interface SkinClientPort {
  arm(): void;
  disarm(): void;
  postFrame(frame: CompFrame): void;
  poolFlush(): void;
}

export interface SkinCapturePort {
  arm(paneId: string, snapshotFn: () => CaptureSnapshot): void;
  cancel(paneId: string): void;
  confirmDrag(paneId: string): void;
  notifyContentChanged(paneId: string, dirtyDev?: CaptureRect): void;
  release(paneId: string, afterMs?: number): void;
}

/** The governed knobs THIS producer consumes (§16.1 · L5-G2) — a structural subset of the
 *  real Governor's effects() (api-check pins the compatibility). Read ONCE per tick when
 *  building the frame (the frozen §1.1 contract: producers READ, the governor never
 *  pushes). Absent port ⇒ the locked full-liquid defaults (catmull, shadows on). */
export interface SkinQualityPort {
  effects(): { readonly lookup: 'catmull' | 'linear'; readonly shadowInGesture: boolean; readonly allowGrade2b: boolean };
}

/** One live gel sheet's per-tick channels (tab-gel.ts GelSheetView — structural subset,
 *  api-check pins the compatibility). */
export interface GelSheet {
  readonly paneId: string;
  readonly rect: CompRect;
  readonly radius: number;
  readonly opacity: number;
  readonly shadowZ: number;
  readonly contentScale: number;
  readonly texId: number | null;
  /** I2b: « the incoming pane under this sheet is live » (caller-minted, gel-opaque) — the
   *  session turns it into backdrop:'chart' on the sheet's CompPane (governor-masked). */
  readonly overLive: boolean;
}

/** The P4 tab depth-swap gel port (tab-gel.ts implements it). The session polls sheetsAt once
 *  per tick, gates begin() behind « Calme », and snaps every riding sheet on a calm flip or
 *  dispose — the gel module itself carries zero reduced-motion knowledge. */
export interface SkinGelPort {
  begin(paneId: string, cellRect: CompRect, radius: number, overLive?: boolean): boolean;
  sheetsAt(t: number): readonly GelSheet[];
  liveCount(): number;
  /** per-pane drop (forget: the pane is GONE — its sheet must not fade over the replacement). */
  snap(paneId: string): void;
  snapAll(): void;
}

export interface SkinSessionDeps {
  readonly client: SkinClientPort;
  readonly capture: SkinCapturePort;
  readonly frames: FrameScheduler;
  readonly timers: TimerHost;
  readonly bus: ContextBus;
  now(): number;
  onError(err: unknown, where: string): void;
  /** measure the pane's DOM for the capture station (glue: measure(); tests: stub). */
  snapshotOf(paneId: string): CaptureSnapshot;
  /** the pane's SETTLED store geometry — the cancel target (null: unknown → keep current rest). */
  restRectOf(paneId: string): { rect: CompRect; radius: number } | null;
  /** P6 S5 (§3.8) — the sash seam's LIVE rect (css, container space): the latest APPLIED
   *  solve's gutter rect by the gesture target's own key. Polled ONCE per tick while a sash
   *  band lives (grab THROUGH settle+fade — a cancel's reverted solve lands a frame after the
   *  intent and the band must glide home, not fade over the abandoned preview). Null = seam
   *  unknown (pre-solve/dead key): keep the current rest. Absent ⇒ the band holds its grab
   *  rect (pointer pin only). */
  seamRectOf?(gutterKey: string): CompRect | null;
  /** the compositor canvas geometry, read per posted frame. */
  viewport(): { cw: number; ch: number; dpr: number };
  readonly colors?: CompPaneColors;
  readonly params?: SoftBodyParams;
  readonly quality?: SkinQualityPort;
  /** P4 tab depth-swap gel (absent = tab switches swap without the sheet animation). */
  readonly gel?: SkinGelPort;
}

export interface SkinSession {
  /** gesture facts (the boot tees intents here — observer order: session BEFORE controller). */
  press(paneId: string): void;
  pressAbort(paneId: string): void;
  grab(paneId: string, x: number, y: number, rest: RestKind, rect: CompRect, radius: number): void;
  pointer(x: number, y: number): void;
  /** the composer's tracked float rect (onUiPreview tee). null = ignored (drop/cancel are the
   *  authoritative session ends — the clear lands AFTER them and must not disturb the settle). */
  trackedRect(paneId: string, rect: CompRect | null): void;
  drop(paneId: string): void;
  cancel(paneId: string): void;
  /** the model committed a settled rect (boot's model.subscribe diff). */
  settleCommitted(paneId: string, rect: CompRect, radius: number): void;
  /** a pane was BORN settled (undock margin-drop): the ring starts AT rest and gets the drop
   *  glide velocity as an impulse — the arrival jelly (§7 design). vx/vy in px/s (the drop
   *  intent's values); zero-frame under « Calme » (the pane just appears, posed). */
  settleIn(paneId: string, rect: CompRect, radius: number, vx?: number, vy?: number): void;
  /** TAB_SWITCH fact, at EVENT TIME (the outgoing pane's DOM must still be mounted — the gel
   *  measures it through the sealed capture path). Gated behind « Calme » (the swap then just
   *  happens, §12 committed default); no-op without a gel port. cellRect/radius = the cell's
   *  SETTLED store geometry (§5.6 rule 1). */
  /** I2b `overLive`: the CALLER knows pane types (the wiring passes isChartPane(incoming));
   *  true ⇒ the sinking sheet frosts the REDIRECTED live chart beneath it (backdrop:'chart',
   *  §5.3 — governor-masked at frame-build like every 2b). Default false = plain sheet. */
  tabSwap(paneId: string, cellRect: CompRect, radius: number, overLive?: boolean): void;
  /** P6 S5 (§3.8) — a SASH gesture window opens: the gutter's liquid band. MACHINELESS by
   *  construction (no matter machine, no capture — the band references nothing below), at
   *  most ONE alive (single-driver, like the gesture layer). rect = the solver's css gutter
   *  rect at grab; the radius is the capsule min(w,h)/2, derived. The rest then RIDES
   *  deps.seamRectOf per tick: a min-clamped seam stops the band with it (the pointer pin
   *  stretches, capLag-bounded — the elastic « can't go further »), a drop keeps the commit,
   *  a cancel's revert glides it home through the fade. « Calme » ⇒ no band at all (the sash
   *  itself stays fully functional — zero-frame law). */
  sashGrab(gutterKey: string, rect: CompRect, x: number, y: number): void;
  /** drop AND cancel alike (commit-at-release: the seam stays where the solve left it; the
   *  seam poll keeps following through settle+fade). Safe when nothing is live. */
  sashEnd(): void;
  /** §5.4 refresh seam → capture.notifyContentChanged (coalesced/budget-gated by the station). */
  contentChanged(paneId: string, dirtyDev?: CaptureRect): void;
  /** comp/lost: every parked texture is stale — bump every known pane's generation. */
  onDeviceLost(): void;
  /** the pane is GONE from the model (close-pane): snap-drop its live entry (the ghost band
   *  must not fade over the bare chart) AND dispose its matter machine — the machine's
   *  reducedMotion requires-subscription lives on the bus and would leak per grab-then-close
   *  cycle. NOT for a float that merely DOCKED (the pane lives on; its machine serves the
   *  next grab) — the glue tells the two apart through the model's pane table. */
  forget(paneId: string): void;
  liveCount(): number;
  /** introspection (tests/telemetry): live matter machines. */
  machineCount(): number;
  /** introspection (e2e reachability probe, the machineCount doctrine): frames POSTED with at
   *  least one pane whose backdrop SURVIVED the governor mask — post-mask is the governor's
   *  truth, so a rung ≥ 1 page honestly reports 0 (never producer intent). The live page's
   *  only proof that the overLive route reached a real 2b frame (§5.3). */
  backdropFrames(): number;
  isArmed(): boolean;
  dispose(): void;
}

// ── Per-pane state ────────────────────────────────────────────────────────────────────────────

type Phase = 'grabbed' | 'settling' | 'fading';

interface LiveEntry {
  readonly paneId: string;
  readonly ring: SoftBodyRing;
  /** P6 S5 — a sash band entry: no capture to release at finish, no lift shadow, and the
   *  rest rides the seam poll. Pane entries stay exactly what they were. */
  readonly sash: boolean;
  phase: Phase;
  rect: CompRect;                                  // current REST rect (follows the preview)
  radius: number;
  /** grab offset (pointer − rest[anchor]): the pin follows pointer DELTAS, never its absolute
   *  position — one grips the header, not the perimeter, and §5.4 demands an UNDISTORTED ring
   *  on frame 1 (a raw-pointer pin would bend the band by the grip↔edge gap instantly). */
  pinOffX: number;
  pinOffY: number;
  /** the grip's anchor vertex (grabRing's argmin) — the sash grip-saturation reads its rest. */
  pinIndex: number;
  grabbedAt: number;                               // fade-in anchor (back-dated on re-grab)
  /** shadow-ramp anchor — SEPARATE from grabbedAt: the two ramps have different scales
   *  (FADE_IN_MS vs SHADOW_RAMP_MS) AND different on-screen values at a re-grab (the shadow
   *  already decayed to ~0 during the settle while the band still fades) — back-dating one
   *  anchor for the band would slam the whole shadow (α/offset/σ) in a single frame. */
  shadowAt: number;
  settleStartedAt: number;
  settleDurMs: number;
  fadeStartedAt: number;
  // zero-alloc scratch (per entry, reused every tick)
  readonly interleaved: Float64Array;
  readonly px: Float64Array;
  readonly py: Float64Array;
  readonly restX: Float64Array;
  readonly restY: Float64Array;
  readonly nx: Float64Array;
  readonly ny: Float64Array;
  readonly ringF32: Float32Array;
}

interface PaneMachine {
  readonly service: MachineService<PaneKind, MatterEvent, MatterContext>;
  readonly runtime: EffectRuntime<PaneKind, MatterEvent, MatterContext, MatterFx>;
}

const scaleAlpha = (c: Rgba, f: number): Rgba => [c[0], c[1], c[2], c[3] * f];

export function createSkinSession(deps: SkinSessionDeps): SkinSession {
  const { client, capture, timers, bus, onError } = deps;
  const live = new Map<string, LiveEntry>();       // insertion order = back-to-front paint order
  const machines = new Map<string, PaneMachine>();
  const baseColors: Required<CompPaneColors> = {
    rim: deps.colors?.rim ?? DEFAULT_SKIN_COLORS.rim,
    mat: deps.colors?.mat ?? DEFAULT_SKIN_COLORS.mat,
    matLine: deps.colors?.matLine ?? DEFAULT_SKIN_COLORS.matLine,
  };

  let disposed = false;
  let armed = false;
  let backdropFramesPosted = 0;                      // §5.3 reachability probe (post-mask truth)
  let looping = false;
  let cancelLoop: (() => void) | null = null;
  let restTimer: unknown | null = null;
  let lastTickMs: number | null = null;
  let grabbedPane: string | null = null;           // single-driver gesture: at most one
  // P6 S5 — the ONE live sash band (key = SASH_KEY_PREFIX + gutterKey; gutterKey = the poll
  // handle). Latched at sashGrab, cleared when the ENTRY dies (finishEntry) — NOT at sashEnd:
  // the seam poll must keep riding through settle+fade (the cancel-revert glide-home).
  let sash: { readonly key: string; readonly gutterKey: string } | null = null;
  const zeroRing = new Float32Array(2 * RING_N);   // the gel sheets' shared rest ring (read-only)
  // the grab handler's argument channel (send() is synchronous; consumed same-drain)
  let pendingGrab: { paneId: string; x: number; y: number; rect: CompRect; radius: number } | null = null;

  const calm = (): boolean => bus.snapshot().reducedMotion === true;
  // Finite AND positive: the sealed planFrame REFUSES w ≤ 0 ∨ h ≤ 0 (CompFrameError → the
  // compositor drops the WHOLE frame + warns). A collapsed rect (a resize under a minW=0
  // policy bottoms out at exactly 0) must never displace the rest — every geometry ingress
  // (grab / trackedRect / settleCommitted / cancel's home rect) runs through this gate, so
  // the tick can only ever emit what the sealed consumer accepts.
  const validRect = (r: CompRect): boolean =>
    Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h)
    && r.w > 0 && r.h > 0;

  const gelCount = (): number => deps.gel?.liveCount() ?? 0;

  // « Calme » flipping ON must silence EVERY live entry, not only liquid ones: a settling or
  // fading entry has already exited liquid — no requires line covers it anymore. The machines'
  // own evictions still fire for grabbed panes (their skin-settle finds the entry gone: no-op).
  // Gel sheets snap the same way (captures released; the queued tick posts the erase frame).
  const offCalm = bus.subscribe('reducedMotion', () => {
    if (disposed || !calm()) return;
    deps.gel?.snapAll();
    for (const e of [...live.values()]) snapDrop(e);
    if (armed && live.size === 0 && restTimer === null) armRestTimer();   // gel-only sessions still rest-disarm
  });

  // ── machines (one per pane, lazy, reused across grabs) ──────────────────────────────────────
  const machineOf = (paneId: string, initial: RestKind): PaneMachine => {
    const existing = machines.get(paneId);
    if (existing) return existing;
    const made = runMachine(matterMachineDef({ id: `skin:${paneId}`, initial: initial === 'floating' ? 'floating' : 'solid' }), {
      bus,
      frames: deps.frames,
      timers,
      onError,
      handlers: {
        'skin-grab': () => onSkinGrab(paneId),
        'skin-settle': () => onSkinSettle(paneId),
      },
    });
    machines.set(paneId, made);
    return made;
  };

  // ── the declared-effect handlers (the WHEN hooks) ───────────────────────────────────────────
  const onSkinGrab = (paneId: string): void => {
    const g = pendingGrab;
    pendingGrab = null;
    if (g === null || g.paneId !== paneId) return; // eviction replay/no-arg entry: nothing to begin
    if (calm()) {                                  // « Calme »: pair the capture, never arm/mint
      capture.release(paneId);
      return;
    }
    capture.confirmDrag(paneId);
    beginLive(g);
  };

  const onSkinSettle = (paneId: string): void => {
    // No calm branch HERE: the session-level `offCalm` subscription owns the zero-frame snap
    // (it subscribed FIRST — before any machine exists — so a « Calme » flip empties `live`
    // before the machines' requires lines can reach this handler; the contract test pins the
    // instant-snap behavior regardless of the path).
    const e = live.get(paneId);
    if (e === undefined) return;                   // calm grab (never minted) / snapped / finished
    settleEntry(e);
  };

  /** grabbed → settling (the ONE flip, shared by the machine settle, sashEnd, and the
   *  single-driver defense — a settle already riding is left alone). */
  const settleEntry = (e: LiveEntry): void => {
    if (e.phase !== 'grabbed') return;             // settle already riding (drop then commit)
    const t = deps.now();
    e.phase = 'settling';
    e.settleStartedAt = t;
    e.settleDurMs = e.ring.release(t);
    if (e.paneId === grabbedPane) grabbedPane = null;
  };

  // ── entry lifecycle ─────────────────────────────────────────────────────────────────────────
  const beginLive = (g: { paneId: string; x: number; y: number; rect: CompRect; radius: number; sash?: boolean }): void => {
    // single-driver defense AT THE MINT POINT (one seam for both callers): a grab landing
    // while ANOTHER entry is still grabbed (a gesture-layer bug or a synthetic dispatch) must
    // not orphan the old one as a frozen band — settle it first: a pane through its own
    // machine, a machineless sash band directly.
    if (grabbedPane !== null && grabbedPane !== g.paneId) {
      if (sash !== null && grabbedPane === sash.key) {
        const other = live.get(sash.key);
        if (other !== undefined) settleEntry(other);
      } else machines.get(grabbedPane)?.service.send({ type: 'SETTLE_FLOAT' });
    }
    const t = deps.now();
    const prior = live.get(g.paneId);
    if (prior !== undefined) {
      // re-grab mid-settle/fade: resample the ring (sealed no-pop contract), resume BOTH ramps
      // from their CURRENT on-screen values, repaint on top (re-insert at the Map tail). The
      // levels MUST be read BEFORE the phase flips: once 'grabbed' they report the ramp-IN
      // level (full when the ramp had completed) instead of what is actually on screen — the
      // band alpha AND the whole shadow (α/offset/σ) would pop.
      live.delete(g.paneId);
      prior.grabbedAt = t - fadeLevel(prior, t) * FADE_IN_MS;
      prior.shadowAt = t - shadowLevel(prior, t) * SHADOW_RAMP_MS;
      prior.phase = 'grabbed';
      prior.rect = g.rect;
      prior.radius = g.radius;
      // seal p2: re-sync the ring's INTERNAL rest to the re-grab rect BEFORE pinning — a
      // mid-settle re-grab whose rect diverges from the old settle target (drop zone-none,
      // grab again before settleCommitted) would otherwise pack ONE frame of δ ≈ that
      // divergence, un-bounded by capLag (which clamps against the ring's own rest). The
      // mid-settle setRest samples the CURRENT closed-form positions first (sealed no-pop
      // contract), so continuity is preserved and the tick-site budget is strict again.
      prior.ring.setRest(g.rect, g.radius, t);
      grabRing(prior, g.x, g.y, t);
      live.set(g.paneId, prior);
      afterMint();
      return;
    }
    const n = RING_N;
    const entry: LiveEntry = {
      paneId: g.paneId,
      ring: createSoftBody({ rect: g.rect, cornerRadius: g.radius, pointCount: n, ...(deps.params ? { params: deps.params } : {}) }),
      sash: g.sash === true,
      phase: 'grabbed',
      rect: g.rect, radius: g.radius,
      pinOffX: 0, pinOffY: 0, pinIndex: 0,
      grabbedAt: t, shadowAt: t, settleStartedAt: 0, settleDurMs: 0, fadeStartedAt: 0,
      interleaved: new Float64Array(2 * n),
      px: new Float64Array(n), py: new Float64Array(n),
      restX: new Float64Array(n), restY: new Float64Array(n),
      nx: new Float64Array(n), ny: new Float64Array(n),
      ringF32: new Float32Array(2 * n),
    };
    grabRing(entry, g.x, g.y, t);
    live.set(g.paneId, entry);
    grabbedPane = g.paneId;
    afterMint();
  };

  const afterMint = (): void => {
    if (restTimer !== null) { timers.clearTimeout(restTimer); restTimer = null; }
    if (!armed) { client.arm(); armed = true; }
    ensureLoop();
  };

  /** pin the arc of vertices nearest the grip: anchor = argmin distance², span ±GRAB_PIN_SPAN.
   *  The ring's anchor is driven at (pointer − grab offset) so the FIRST sample lands exactly
   *  on rest[anchor] (§5.4 frame-1 law) and every later sample rides the pointer's deltas. */
  const grabRing = (e: LiveEntry, x: number, y: number, t: number): void => {
    const n = e.ring.pointCount;
    ringRestPositions(e.rect, e.radius, n, e.restX, e.restY);
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < n; i++) {
      const dx = e.restX[i]! - x, dy = e.restY[i]! - y;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    }
    e.pinOffX = x - e.restX[best]!;
    e.pinOffY = y - e.restY[best]!;
    e.pinIndex = best;
    const pins: number[] = [];
    for (let k = -GRAB_PIN_SPAN; k <= GRAB_PIN_SPAN; k++) pins.push((best + k + n) % n);
    e.ring.grab(pins, best, x - e.pinOffX, y - e.pinOffY, t);
    grabbedPane = e.paneId;
  };

  const snapDrop = (e: LiveEntry): void => {
    live.delete(e.paneId);
    if (grabbedPane === e.paneId) grabbedPane = null;
    finishEntry(e);
  };

  const finishEntry = (e: LiveEntry): void => {
    if (sash !== null && sash.key === e.paneId) sash = null;     // the seam poll dies with its entry
    if (!e.sash) capture.release(e.paneId);      // a sash band never touched the station (machineless law)
    if (live.size === 0 && gelCount() === 0) armRestTimer();     // a riding gel sheet keeps the client armed
  };

  const armRestTimer = (): void => {
    if (restTimer !== null) timers.clearTimeout(restTimer);
    restTimer = timers.setTimeout(() => {
      restTimer = null;
      if (disposed || live.size > 0 || gelCount() > 0) return;
      client.disarm();
      client.poolFlush();
      armed = false;
    }, REST_DISARM_MS);
  };

  // ── fades (§5.4 « fondu bande ») ─────────────────────────────────────────────────────────────
  const fadeLevel = (e: LiveEntry, t: number): number => {
    const up = Math.min(1, (t - e.grabbedAt) / FADE_IN_MS);
    if (e.phase !== 'fading') return up;
    return Math.min(up, Math.max(0, 1 - (t - e.fadeStartedAt) / FADE_OUT_MS));
  };

  const shadowLevel = (e: LiveEntry, t: number): number => {
    const up = Math.min(1, (t - e.shadowAt) / SHADOW_RAMP_MS);
    if (e.phase === 'grabbed') return up;
    const dur = Math.max(e.settleDurMs, 1);
    return Math.min(up, Math.max(0, 1 - (t - e.settleStartedAt) / dur));
  };

  // ── the frame loop ──────────────────────────────────────────────────────────────────────────
  const ensureLoop = (): void => {
    if (looping || disposed) return;
    looping = true;
    cancelLoop = deps.frames.queue(tick);
  };

  const tick = (): void => {
    looping = false;
    cancelLoop = null;
    if (disposed) return;
    const t = deps.now();
    const dt = lastTickMs === null ? 0 : t - lastTickMs;
    lastTickMs = t;

    // advance phases; collect the leavers BEFORE building (their absence IS the erase frame)
    for (const e of [...live.values()]) {
      // P6 S5 (§3.8): the sash band's rest RIDES THE APPLIED SOLVE — polled here, once per
      // frame, through settle AND fade (the cancel-revert lands a solve AFTER the intent; the
      // ring's own setRest re-release keeps it un-settled until it ARRIVES home, so the fade
      // only starts once the glide lands — pure sealed-contract behavior). Clamp-honesty is
      // free: a min-clamped seam stops moving, the rest stops with it, and only the pointer
      // pin stretches (capLag-bounded below).
      if (sash !== null && e.paneId === sash.key) {
        const r = deps.seamRectOf?.(sash.gutterKey) ?? null;
        if (r !== null && validRect(r)
          && (r.x !== e.rect.x || r.y !== e.rect.y || r.w !== e.rect.w || r.h !== e.rect.h)) {
          e.rect = r;
          e.radius = Math.min(r.w, r.h) / 2;       // the capsule tracks thickness (css breathes ±1 across seams)
          e.ring.setRest(r, e.radius, t);
        }
      }
      e.ring.step(dt);
      if (e.phase === 'settling' && e.ring.isSettled(t)) {
        e.phase = 'fading';
        e.fadeStartedAt = t;
      }
      if (e.phase === 'fading' && t - e.fadeStartedAt >= FADE_OUT_MS) {
        live.delete(e.paneId);
        finishEntry(e);
      }
    }

    const vp = deps.viewport();
    const fx = deps.quality?.effects();            // ONE read per built frame (§16.1 governor)
    const shadows = fx === undefined || fx.shadowInGesture;
    const panes: CompPane[] = [];
    // gel sheets FIRST (they paint UNDER any live gesture skin): channel views → CompPanes
    // with the session's look. mode:'filled' — the sheet is a captured plate over the live
    // incoming DOM; its fade rides CompPane.opacity (colors stay at base alpha).
    const gelViews = deps.gel?.sheetsAt(t) ?? [];  // prunes finished sheets (their release fires inside)
    for (const s of gelViews) {
      panes.push({
        paneId: s.paneId,
        rect: s.rect,
        radius: s.radius,
        band: BAND_CSS,
        ring: zeroRing,                            // a rigid sheet: δ = 0 rest ring, shared
        mode: 'filled',
        ...(s.texId !== null ? { tex: s.texId } : {}),   // not-ready draws material-only (§5.4)
        // I2b: the sheet over a LIVE incoming pane frosts the redirected chart beneath it
        // (§5.3) — the maskGrade2b sweep below governs it like every 2b, rung 1 strips it.
        ...(s.overLive ? { backdrop: 'chart' as const } : {}),
        contentScale: s.contentScale,
        shadowZ: shadows ? s.shadowZ : 0,
        opacity: s.opacity,
        colors: baseColors,
      });
    }
    for (const e of live.values()) {
      // P6 S1 lag budget — at the ONE site the compositor consumes (post-step, pre-pack):
      // a live drag re-targets the rest per move and the free ring would chase the WHOLE
      // distance (the 362 px live taffy); the cap bounds what gets PACKED, strictly, every
      // frame — including the neighbor-spring shape-restoration overshoot a between-move
      // cap would let through (measured 61 css post-step on a 200 px/frame drag). Grabbed
      // rings only (the ring's own mode guard); dormant while the lag sits under budget.
      e.ring.capLag(TRACK_LAG_MAX_CSS);
      ringRestPositions(e.rect, e.radius, e.ring.pointCount, e.restX, e.restY);
      ringRestNormals(e.rect, e.radius, e.ring.pointCount, e.nx, e.ny);
      e.ring.writeRenderPositions(e.interleaved, t);
      for (let i = 0; i < e.ring.pointCount; i++) { e.px[i] = e.interleaved[2 * i]!; e.py[i] = e.interleaved[2 * i + 1]!; }
      packRingDeltas(e.px, e.py, e.restX, e.restY, e.nx, e.ny, ringPerimeter(e.rect, e.radius), e.ringF32);
      const f = fadeLevel(e, t);
      panes.push({
        paneId: e.paneId,
        rect: e.rect,
        radius: e.radius,
        band: BAND_CSS,
        ring: e.ringF32,
        mode: 'band',
        lens: DEFAULT_LENS_PX * f,
        // P6 S5: a sash band never lifts — the §6 shadow is the FLOAT's altitude language;
        // a shadowed seam would read as a detached object instead of a liquid gutter.
        shadowZ: shadows && !e.sash ? shadowLevel(e, t) : 0,   // rung 6 masks the analytic shadow (§1.2)
        colors: {
          rim: scaleAlpha(baseColors.rim, f),
          mat: scaleAlpha(baseColors.mat, f),
          matLine: scaleAlpha(baseColors.matLine, f),
        },
      });
    }
    // §16.1 rung 1: allowGrade2b = false strips EVERY pane's backdrop at frame-build (grade-1
    // fallback) — the sweep is TOTAL by construction, so any 2b producer in this frame is
    // governed without knowing it. The gel sheets above are the first real producer (I2b:
    // overLive ⇒ backdrop:'chart'); backdrop-free frames keep the zero-alloc fast path.
    const masked = maskGrade2b(panes, fx === undefined || fx.allowGrade2b);
    for (let i = 0; i < masked.length; i++) {
      if (masked[i]!.backdrop !== undefined) { backdropFramesPosted++; break; }
    }
    client.postFrame({ cw: vp.cw, ch: vp.ch, dpr: vp.dpr, lookup: fx?.lookup ?? 'catmull', panes: masked, merges: [] });

    if (live.size > 0 || gelViews.length > 0) ensureLoop();
    else {
      lastTickMs = null;                           // loop stops; the empty frame above erased the band
      // a gel-only ride ends INSIDE sheetsAt (no finishPane ran): arm the rest-disarm here.
      // finishPane's own arm (restTimer non-null) is left untouched — no window reset.
      if (armed && restTimer === null) armRestTimer();
    }
  };

  // ── the public surface ──────────────────────────────────────────────────────────────────────
  return {
    press(paneId) {
      if (disposed) return;
      capture.arm(paneId, () => deps.snapshotOf(paneId));
    },
    pressAbort(paneId) {
      if (disposed) return;
      capture.cancel(paneId);
    },
    grab(paneId, x, y, rest, rect, radius) {
      if (disposed) return;
      // The gesture layer guards ITS samples (§2bis) but rect/radius come from the MODEL —
      // corrupt or degenerate geometry must never mint a pane the sealed planFrame rejects.
      // Pair the speculative capture and refuse.
      if (!validRect(rect) || !Number.isFinite(radius) || !Number.isFinite(x) || !Number.isFinite(y)) {
        capture.cancel(paneId);
        return;
      }
      pendingGrab = { paneId, x, y, rect, radius };
      machineOf(paneId, rest).service.send({ type: 'GRAB', rest });
      pendingGrab = null;                          // an ignored GRAB (e.g. spatial) never leaks args
    },
    pointer(x, y) {
      if (disposed || grabbedPane === null) return;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;   // corrupt samples do not exist
      const e = live.get(grabbedPane);
      if (e === undefined) return;
      let px = x - e.pinOffX;
      let py = y - e.pinOffY;
      if (e.sash) {
        // GRIP SATURATION (P6 S5): a float's rest FOLLOWS the drag, so its pin never diverges
        // from rest — but a sash rest follows the SOLVE, and a min-CLAMPED seam lets the
        // pointer run away unboundedly (the pin would carry the whole divergence: the S1
        // live-taffy class, measured 120 css). Saturate the driven pin at the SAME S1 budget
        // the pack cap defends — the bulge reads « blocked », never a tear, and every vertex
        // (pinned or free) now sits ≤ TRACK_LAG_MAX_CSS from rest by construction.
        const ax = e.restX[e.pinIndex]!;
        const ay = e.restY[e.pinIndex]!;
        const dx = px - ax;
        const dy = py - ay;
        const d = Math.hypot(dx, dy);
        if (d > TRACK_LAG_MAX_CSS) {
          const s = TRACK_LAG_MAX_CSS / d;
          px = ax + dx * s;
          py = ay + dy * s;
        }
      }
      e.ring.movePointer(px, py, deps.now());
    },
    trackedRect(paneId, rect) {
      if (disposed || rect === null) return;       // null = post-session clear (authoritative ends: drop/cancel)
      if (!validRect(rect)) return;                // corrupt/degenerate rects never displace the rest
      const e = live.get(paneId);
      if (e === undefined || e.phase !== 'grabbed') return;
      e.rect = rect;
      e.ring.setRest(rect, e.radius, deps.now());
    },
    drop(paneId) {
      if (disposed) return;
      machines.get(paneId)?.service.send({ type: 'SETTLE_FLOAT' });
    },
    cancel(paneId) {
      if (disposed) return;
      const e = live.get(paneId);
      if (e !== undefined && e.phase === 'grabbed') {
        const home = deps.restRectOf(paneId);
        if (home !== null && validRect(home.rect) && Number.isFinite(home.radius)) {
          e.rect = home.rect; e.radius = home.radius; e.ring.setRest(home.rect, home.radius, deps.now());
        }
      }
      machines.get(paneId)?.service.send({ type: 'CANCEL' });
    },
    settleCommitted(paneId, rect, radius) {
      if (disposed) return;
      if (!validRect(rect) || !Number.isFinite(radius)) return;
      const e = live.get(paneId);
      if (e === undefined) return;
      const m = machines.get(paneId);
      if (m !== undefined && m.service.state() === 'liquid') m.service.send({ type: 'SETTLE_FLOAT' });
      e.rect = rect;
      e.radius = radius;
      e.ring.setRest(rect, radius, deps.now());    // mid-settle retarget (sealed re-release contract)
    },
    settleIn(paneId, rect, radius, vx = 0, vy = 0) {
      if (disposed || calm()) return;              // « Calme »: the born pane just appears, posed
      if (!validRect(rect) || !Number.isFinite(radius) || !Number.isFinite(vx) || !Number.isFinite(vy)) return;
      if (live.has(paneId)) return;                // already alive (a re-entrant birth is noise)
      const t = deps.now();
      const n = RING_N;
      const entry: LiveEntry = {
        paneId,
        ring: createSoftBody({ rect, cornerRadius: radius, pointCount: n, ...(deps.params ? { params: deps.params } : {}) }),
        sash: false,
        phase: 'settling',
        rect, radius,
        pinOffX: 0, pinOffY: 0, pinIndex: 0,
        grabbedAt: t, shadowAt: t, settleStartedAt: t, settleDurMs: 0, fadeStartedAt: 0,
        interleaved: new Float64Array(2 * n),
        px: new Float64Array(n), py: new Float64Array(n),
        restX: new Float64Array(n), restY: new Float64Array(n),
        nx: new Float64Array(n), ny: new Float64Array(n),
        ringF32: new Float32Array(2 * n),
      };
      // uniform arrival impulse from the drop glide (§7): the ring absorbs the motion energy.
      // shadowZ stays naturally LOW here (up-ramp × down-ramp peak ≈ ⅓) — the landing has
      // weight without ever reading as a lift.
      const gain = (v: number): number => Math.max(-ARRIVAL_MAX_V, Math.min(ARRIVAL_MAX_V, v * ARRIVAL_GAIN));
      const vxArr = new Float64Array(n).fill(gain(vx));
      const vyArr = new Float64Array(n).fill(gain(vy));
      entry.settleDurMs = entry.ring.excite(vxArr, vyArr, t);
      // A glideless birth (button click, stale drop) carries NO energy: the ring never left
      // rest (excite of zeros ⇒ duration 0) — the pane just APPEARS, posed, §7's calm twin.
      // Minting it anyway would arm the GPU and play a ~150 ms rim halo on an undistorted
      // ring: a full arm/loop/disarm cycle per « + panneau » click, for nothing.
      if (entry.settleDurMs === 0) return;
      live.set(paneId, entry);
      afterMint();                                 // arm + loop; its capture was never armed — release() at finish is a controller no-op
    },
    tabSwap(paneId, cellRect, radius, overLive = false) {
      if (disposed || deps.gel === undefined) return;
      if (calm()) return;                          // « Calme » jumps straight to the swap (§12)
      if (deps.gel.begin(paneId, cellRect, radius, overLive)) afterMint();   // arm + loop, same as any mint
    },
    sashGrab(gutterKey, rect, x, y) {
      if (disposed) return;
      if (!validRect(rect) || !Number.isFinite(x) || !Number.isFinite(y)) return;
      if (calm()) return;                          // « Calme »: the sash works bare — zero-frame law
      const key = SASH_KEY_PREFIX + gutterKey;
      if (sash !== null && sash.key !== key) {
        // a NEW seam supersedes a still-fading previous band (single sash — two live seams
        // would poll one gutterKey): snap, no fade-over.
        const prev = live.get(sash.key);
        if (prev !== undefined) snapDrop(prev);
        else sash = null;                          // stale latch without an entry: unreachable, but never poll a dead key
      }
      sash = { key, gutterKey };
      // same-key re-grab lands in beginLive's prior-entry resume (ramps resumed, no pop).
      beginLive({ paneId: key, x, y, rect, radius: Math.min(rect.w, rect.h) / 2, sash: true });
    },
    sashEnd() {
      if (disposed || sash === null) return;
      const e = live.get(sash.key);
      if (e !== undefined) settleEntry(e);
      // the latch survives until the entry dies (finishEntry): the seam poll keeps riding
      // through settle+fade — that IS the cancel-revert glide-home.
    },
    contentChanged(paneId, dirtyDev) {
      if (disposed) return;
      if (dirtyDev !== undefined) capture.notifyContentChanged(paneId, dirtyDev);
      else capture.notifyContentChanged(paneId);
    },
    onDeviceLost() {
      if (disposed) return;
      for (const paneId of machines.keys()) capture.notifyContentChanged(paneId);
      for (const e of live.values()) if (!machines.has(e.paneId) && !e.sash) capture.notifyContentChanged(e.paneId);
    },
    forget(paneId) {
      if (disposed) return;
      deps.gel?.snap(paneId);                      // a riding sheet of the GONE pane snaps too
      const e = live.get(paneId);
      if (e !== undefined) snapDrop(e);            // eraser frame next tick; capture released
      const m = machines.get(paneId);
      if (m !== undefined) { m.runtime.dispose(); machines.delete(paneId); }
    },
    liveCount: () => live.size,
    machineCount: () => machines.size,
    backdropFrames: () => backdropFramesPosted,
    isArmed: () => armed,
    dispose() {
      if (disposed) return;
      disposed = true;
      offCalm();
      if (cancelLoop !== null) { cancelLoop(); cancelLoop = null; }
      if (restTimer !== null) { timers.clearTimeout(restTimer); restTimer = null; }
      deps.gel?.snapAll();                         // riding sheets: captures released with the rest
      for (const e of live.values()) if (!e.sash) capture.release(e.paneId);
      live.clear();
      for (const m of machines.values()) m.runtime.dispose();
      machines.clear();
      grabbedPane = null;
      sash = null;
    },
  };
}
