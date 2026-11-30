// src/layout/tab-gel.ts — the §12 tab depth-swap gel RECIPE (P-LM palier 4 DEPTH · S2 · T1
// pure; DESIGN-p4-depth.md §2). The committed DEFAULT animation of a tab switch (user decision
// 2026-07-06): the OUTGOING tab's captured sheet sinks, shrinks 4 % and fades over ~250 ms ON
// TOP of the live incoming DOM (which mounted immediately — it is the real content, never
// captured). No new GPU code: one capture + one 'filled' CompPane riding the S2 riders
// (opacity + contentScale) per frame.
//
// This module is the pure TIMELINE + capture pairing. It deliberately knows nothing about
// CompPane construction (band, colors, rings — the conductor's look), nothing about « Calme »
// (the conductor owns ALL reduced-motion policy: it gates begin() and snaps via snapAll()),
// and nothing about the frame loop (the conductor polls sheetsAt(t) once per tick — the
// GelPort seam in skin-session.ts). What it OWNS is the §2 recipe:
//  1. begin(fromPaneId, …) at TAB_SWITCH event time — the DOM is STILL MOUNTED there, so
//     controller.arm() measures the outgoing content now; confirmDrag() makes the capture
//     load-bearing (LRU-exempt, rasterize kicked). A parked texture from a recent gel of the
//     same pane is reused instantly behind the arm (§2bis continuity).
//  2. sheetsAt(t): each live sheet's channels from ONE closed-form eased progress
//     (gelProgress — the D6 doctrine: closed form, deterministic, no integration):
//     rect = cellRect center-shrunk by 4 %·u · contentScale = the same shrink (the capture
//     draws scaled WITH the sheet) · opacity = 1 − u · shadowZ = 1 − u (the sheet starts
//     LIFTED and lands as it fades — « sombre », §12).
//  3. At τ ≥ 1 the sheet is PRUNED and its capture released — the station's hysteresis parks
//     the texture, so an immediate tab-back replays it with zero re-rasterize (§2bis). The
//     residual channel values at the prune are sub-perceptual by construction (see
//     TAB_GEL_EASE_C), the same clamp-at-duration pattern as the sealed soft-body settle.
//
// Not-ready is NORMAL (§5.4): texIdOf() resolves per tick — frames before the rasterize lands
// draw the sheet material-only, the glyph boxes melt in when the station has them.

import type { CaptureSnapshot } from './capture-replay.ts';
import type { CompRect } from './skin-renderer.ts';

// ── Tunables (exported: the tests pin them; §12 committed values) ─────────────────────────────

/** Sheet lifetime, ms (§12 « ~250 ms »). */
export const TAB_GEL_MS = 250;
/** Total rect shrink at u = 1 (§12 « rétrécit 4 % »). */
export const TAB_GEL_SHRINK = 0.04;
/** Closed-form ease sharpness: u(x) = 1 − (1 + Cx)·e^(−Cx) — the critically-damped step
 *  response (C ≡ ω·T). C = 7 leaves a residual of (1 + 7)·e⁻⁷ ≈ 0.0073 at the prune: the
 *  sheet's last visible frame is < 1 % alpha — an invisible landing, exactly the sealed
 *  soft-body's clamp-at-duration pattern. */
export const TAB_GEL_EASE_C = 7;

/** The D6-style closed-form ease, x ∈ [0, 1] (clamped): monotone, u(0) = 0, C¹ at 0 with zero
 *  initial velocity (the sheet UNSTICKS rather than jumps), saturating toward 1. */
export function gelProgress(x: number): number {
  const cx = TAB_GEL_EASE_C * Math.max(0, Math.min(1, x));
  return 1 - (1 + cx) * Math.exp(-cx);
}

// ── Ports (structural subsets — same seams as skin-session) ───────────────────────────────────

export interface GelCapturePort {
  arm(paneId: string, snapshotFn: () => CaptureSnapshot): void;
  confirmDrag(paneId: string): void;
  release(paneId: string, afterMs?: number): void;
}

export interface TabGelDeps {
  readonly capture: GelCapturePort;
  now(): number;
  /** measure the OUTGOING pane's DOM (still mounted at begin() time — the event-time law). */
  snapshotOf(paneId: string): CaptureSnapshot;
  /** the pane's ready capture in the station, or null while rasterizing (§5.4 not-ready). */
  texIdOf(paneId: string): number | null;
}

/** One live sheet's per-tick channels — the conductor turns this into a CompPane with ITS
 *  look (band, colors, zero ring). */
export interface GelSheetView {
  readonly paneId: string;
  readonly rect: CompRect;
  readonly radius: number;
  /** (0, 1] — rides CompPane.opacity. */
  readonly opacity: number;
  readonly shadowZ: number;
  /** (0, 1] — rides CompPane.contentScale (the capture scales WITH the sheet). */
  readonly contentScale: number;
  readonly texId: number | null;
  /** OPAQUE passthrough (I2b): « the incoming pane under this sheet is live » — minted by the
   *  caller (who knows pane types), consumed by the session (backdrop:'chart' on the sheet's
   *  CompPane). This module never interprets it (T1: zero chart knowledge). */
  readonly overLive: boolean;
}

/** The seam skin-session consumes (deps.gel — see GelPort there; this is its implementation). */
export interface TabGel {
  /** TAB_SWITCH fact, at EVENT TIME (outgoing DOM still mounted). True = a sheet was minted
   *  (the caller wakes the frame loop); false = refused (degenerate/non-finite geometry — a
   *  producer bug must not mint a pane the sealed planFrame will refuse every tick). A begin
   *  for an ALREADY-LIVE sheet restarts its timeline in place (rapid tab flips): the capture
   *  is still held — no re-arm, the fresher rect/radius win. */
  begin(paneId: string, cellRect: CompRect, radius: number, overLive?: boolean): boolean;
  /** Prune finished sheets (releasing their captures), then snapshot the live ones at t.
   *  Insertion order = paint order (an older sheet sits under a newer one). */
  sheetsAt(t: number): readonly GelSheetView[];
  liveCount(): number;
  /** The pane is GONE (close-pane → session.forget): drop ITS sheet now, release its capture —
   *  the ghost of a closed tab must not keep fading over whatever replaced the cell (the same
   *  reasoning forget() applies to the gesture band). No-op for unknown panes. */
  snap(paneId: string): void;
  /** « Calme » flip / teardown: release every capture, drop every sheet (zero-frame snap). */
  snapAll(): void;
}

interface Sheet {
  readonly paneId: string;
  rect: CompRect;
  radius: number;
  overLive: boolean;
  t0: number;
}

export function createTabGel(deps: TabGelDeps): TabGel {
  const sheets = new Map<string, Sheet>();
  const validRect = (r: CompRect): boolean =>
    Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h)
    && r.w > 0 && r.h > 0;

  return {
    begin(paneId, cellRect, radius, overLive = false) {
      if (!validRect(cellRect) || !Number.isFinite(radius)) return false;
      const prior = sheets.get(paneId);
      if (prior !== undefined) {
        // restart in place — the capture is still held (released only at prune/snap)
        prior.rect = cellRect;
        prior.radius = radius;
        prior.overLive = overLive;                 // the fresher swap's truth wins, like rect
        prior.t0 = deps.now();
        return true;
      }
      deps.capture.arm(paneId, () => deps.snapshotOf(paneId));   // measures NOW (DOM mounted)
      deps.capture.confirmDrag(paneId);                          // load-bearing: rasterize + LRU-exempt
      sheets.set(paneId, { paneId, rect: cellRect, radius, overLive, t0: deps.now() });
      return true;
    },

    sheetsAt(t) {
      const out: GelSheetView[] = [];
      for (const s of [...sheets.values()]) {
        const tau = (t - s.t0) / TAB_GEL_MS;
        if (tau >= 1) {
          sheets.delete(s.paneId);
          deps.capture.release(s.paneId);          // hysteresis parks the texture (§2bis)
          continue;
        }
        const u = gelProgress(tau);                // gelProgress clamps τ < 0 (clock skew) to 0
        const scale = 1 - TAB_GEL_SHRINK * u;
        out.push({
          paneId: s.paneId,
          rect: {
            x: s.rect.x + (s.rect.w * (1 - scale)) / 2,
            y: s.rect.y + (s.rect.h * (1 - scale)) / 2,
            w: s.rect.w * scale,
            h: s.rect.h * scale,
          },
          radius: s.radius,
          opacity: 1 - u,
          shadowZ: 1 - u,
          contentScale: scale,
          texId: deps.texIdOf(s.paneId),
          overLive: s.overLive,
        });
      }
      return out;
    },

    liveCount: () => sheets.size,

    snap(paneId) {
      if (!sheets.delete(paneId)) return;
      deps.capture.release(paneId);
    },

    snapAll() {
      for (const paneId of sheets.keys()) deps.capture.release(paneId);
      sheets.clear();
    },
  };
}
