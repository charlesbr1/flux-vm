// src/layout/spatial-live.ts — P5 S6: live re-capture for spatial panes (DESIGN-p5-spatial
// §9; mother spec §7.1 « live = dirty-rect sub-writes under the display-§14 D4 contract »).
//
// The engine between the dirty SOURCES (reconciler commit / port.notifyPaint — the glue
// forwards both into notifyDirty) and the resident texture lane (`comp/spatial-in` full |
// dirty — the S3 compositor path, reached through the injected tx port):
//
//  · ACCUMULATE — advisory rects clamp into the pane (station clampToSnapshot); overlapping
//    rects merge (station unionRect); a rect-less / degenerate / fully-outside signal
//    POISONS the window to FULL — wrong or missing advice must never under-paint (the
//    sealed station discipline, multi-rect D4 flavour, ≤ MAX_DIRTY_RECTS kept).
//  · COALESCE — one trailing-edge launch per pane, ≥ minRecaptureMs apart (30 Hz cap
//    ratified) AND CaptureBudget.shouldRecapture() (the 0.6×budget sealed gate — a false
//    DEFERS, never drops).
//  · D4 DECISION at launch — < 50 % dirty area in < 10 rects ⇒ one cropped raster + one
//    `tx.dirty` per rect; else ONE full raster + `tx.full`.
//  · GOVERNOR (§16.1) — quality() === 'badge' (rung 2 flips `liveTexturePanes`, this is the
//    published knob's FIRST consumer): re-capture STOPS, the last frame stands as a
//    snapshot, onBadge(paneId, true) — VISIBLE, never silent. Restoration is MANDATORY when
//    the rung lifts: onQualityChanged() force-refreshes every badged pane FULL.
//  · PROXY cadence (§8) — while a pane sits AT the proxy rung (setProxyLive), the existing
//    `ensureProxy` re-rasters at a slow bar-close-class cadence, governor-gated; a title
//    change re-rasters immediately (deferred to restore while badged).
//
// Unit-agnostic: rects flow through in whatever consistent space the glue chooses (css or
// device px) — the area/count math and the crop pass-through never convert. Tier-clean:
// zero chart-3d imports; every effect goes through an injected port.

import { unionRect, clampToSnapshot, type CaptureBudget } from './capture-replay.ts';
import { DEFAULT_MIN_RECAPTURE_MS } from './capture-geometry.ts';
import type { TimerHost } from './effect-runtime.ts';

export interface LiveRect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

/** D4 thresholds (§9 graved): STRICT « < 50 % dirty in < 10 rects ⇒ sub-writes ». */
export const MAX_DIRTY_RECTS = 10;
export const DIRTY_AREA_FRAC = 0.5;
/** proxy re-raster cadence while AT the rung — bar-close class (§8), never per-frame. */
export const PROXY_CADENCE_MS = 1000;

export interface SpatialLiveDeps {
  /** raster the pane's mounted-hidden DOM through the capture half; crop = null ⇒ full.
   *  Resolves null on failure (engine poisons + retries — the station self-heal stance). */
  rasterPane(paneId: string, crop: LiveRect | null): Promise<{ bitmap: unknown; w: number; h: number } | null>;
  /** the comp/spatial-in posts (glue owns the socket — full ⇒ L0+L1, dirty ⇒ sub-write). */
  tx: {
    full(paneId: string, bitmap: unknown, w: number, h: number): void;
    dirty(paneId: string, bitmap: unknown, rect: LiveRect): void;
  };
  budget: CaptureBudget;
  /** the governor knob (quality-manager `liveTexturePanes`) read at every gate. */
  quality(): 'live' | 'badge';
  /** §8 proxy re-raster — the SAME ensure the session fires at rung entry. */
  ensureProxy?(paneId: string): void;
  /** chrome-entry badge signal (S7 renders it « live » struck/amber). */
  onBadge?(paneId: string, badged: boolean): void;
  timers: TimerHost;
  now(): number;
  minRecaptureMs?: number;
  proxyCadenceMs?: number;
  onError(err: unknown, where: string): void;
}

export interface SpatialLive {
  /** a full-rung textured pane joins the live set (upsert — a resize re-registers). */
  register(paneId: string, w: number, h: number): void;
  unregister(paneId: string): void;
  /** advisory damage; absent/degenerate/outside ⇒ poison to FULL. */
  notifyDirty(paneId: string, rect?: LiveRect): void;
  /** §8: the pane entered (true) / left (false) the proxy rung — slow re-ensure while on. */
  setProxyLive(paneId: string, on: boolean): void;
  /** title changed ⇒ immediate proxy re-raster (deferred to restore while badged). */
  notifyTitle(paneId: string): void;
  /** the governor rung moved — badge stops are lazy (next fire), restores are MANDATORY now. */
  onQualityChanged(): void;
  badgedCount(): number;
  dispose(): void;
}

interface PaneLive {
  w: number;
  h: number;
  /** null = clean · 'full' = poisoned · rects = disjoint-ish accumulated damage. */
  dirty: LiveRect[] | 'full' | null;
  timer: unknown | null;
  lastLaunchAt: number;
  inFlight: boolean;
  badged: boolean;
  proxyOn: boolean;
  proxyTimer: unknown | null;
  pendingTitle: boolean;
}

export function createSpatialLive(deps: SpatialLiveDeps): SpatialLive {
  const minMs = deps.minRecaptureMs ?? DEFAULT_MIN_RECAPTURE_MS;
  const proxyMs = deps.proxyCadenceMs ?? PROXY_CADENCE_MS;
  const panes = new Map<string, PaneLive>();
  let disposed = false;

  const clearTimer = (e: PaneLive): void => {
    if (e.timer !== null) { deps.timers.clearTimeout(e.timer as never); e.timer = null; }
  };
  const clearProxyTimer = (e: PaneLive): void => {
    if (e.proxyTimer !== null) { deps.timers.clearTimeout(e.proxyTimer as never); e.proxyTimer = null; }
  };

  // ── accumulate (station discipline, multi-rect) ────────────────────────────────────────────
  const accumulate = (e: PaneLive, rect?: LiveRect): void => {
    if (e.dirty === 'full') return;
    if (rect === undefined
      || !Number.isFinite(rect.x) || !Number.isFinite(rect.y)
      || !Number.isFinite(rect.w) || !Number.isFinite(rect.h)
      || !(rect.w > 0) || !(rect.h > 0)) {
      e.dirty = 'full';                              // poison — never under-paint
      return;
    }
    const clamped = clampToSnapshot(rect, e.w, e.h);
    if (clamped === null) { e.dirty = 'full'; return; }   // fully outside ⇒ suspicious advice
    const rects = e.dirty === null ? [] : e.dirty;
    // merge into any overlapping/touching rect (cascade until stable — keeps the list
    // pairwise-disjoint so the area sum is exact)
    let merged: LiveRect = clamped;
    for (let again = true; again;) {
      again = false;
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i]!;
        if (merged.x <= r.x + r.w && r.x <= merged.x + merged.w
          && merged.y <= r.y + r.h && r.y <= merged.y + merged.h) {
          merged = unionRect(r, merged);
          rects.splice(i, 1);
          again = true;
          break;
        }
      }
    }
    rects.push(merged);
    e.dirty = rects.length >= MAX_DIRTY_RECTS ? 'full' : rects;   // ≥10 rects ⇒ the full path anyway — collapse early
  };

  // ── coalesced trailing launch ──────────────────────────────────────────────────────────────
  const schedule = (paneId: string, e: PaneLive, immediate = false): void => {
    if (disposed || e.timer !== null || e.inFlight) return;
    const wait = immediate ? 0 : Math.max(0, minMs - (deps.now() - e.lastLaunchAt));
    e.timer = deps.timers.setTimeout(() => { e.timer = null; void fire(paneId, e); }, wait);
  };

  const fire = async (paneId: string, e: PaneLive): Promise<void> => {
    if (disposed || !panes.has(paneId) || e.dirty === null) return;
    if (deps.quality() === 'badge') {
      // §16.1: recapture stops, the last frame STANDS as a snapshot — visibly badged.
      if (!e.badged) { e.badged = true; deps.onBadge?.(paneId, true); }
      return;                                        // dirt kept; restore forces FULL anyway
    }
    if (!deps.budget.shouldRecapture()) {            // defer, never drop
      e.timer = deps.timers.setTimeout(() => { e.timer = null; void fire(paneId, e); }, minMs);
      return;
    }
    const dirt = e.dirty;
    e.dirty = null;
    e.lastLaunchAt = deps.now();
    e.inFlight = true;
    const w0 = e.w, h0 = e.h;                          // geometry EPOCH (seal p3 MED): a resize-
    // upsert mid-flight keeps the SAME entry object — the identity guard cannot see it, and
    // the resize-poison cannot either (this batch already left e.dirty). Stale-geometry
    // crops must never post (an old rect can be OUT OF BOUNDS in the resized texture).
    try {
      const area = dirt === 'full' ? Infinity : dirt.reduce((a, r) => a + r.w * r.h, 0);
      const useFull = dirt === 'full' || area >= DIRTY_AREA_FRAC * e.w * e.h;
      const geomChanged = (): boolean => {
        if (e.w === w0 && e.h === h0) return false;
        e.dirty = 'full';                              // repaint the NEW geometry entirely
        return true;
      };
      if (useFull) {
        const shot = await deps.rasterPane(paneId, null);
        // S6 seal p1+p2: IDENTITY re-check after EVERY await — a raster resolving after
        // unregister/dispose would re-CREATE the destroyed resident texture through
        // comp/spatial-in (a ~9.6 MB zombie); and after unregister→register of the SAME id,
        // a stale raster would post old-geometry bytes (even out-of-bounds crops) into the
        // FRESH registration. `get !== e` covers both (station slot-dead mirror, sharpened).
        if (disposed || panes.get(paneId) !== e) return;
        // seal p3 (MED): a resize-UPSERT keeps the SAME entry — the identity guard cannot
        // see it. FALL THROUGH (never early-return): the tail reschedule must see the
        // poisoned dirt and repaint the new geometry.
        if (!geomChanged()) {
          // NOT-READY (null shot — e.g. a SUSPENDED display:none DOM measures empty): silent
          // re-poison, the tail reschedule retries at the cadence. onError is reserved for
          // REAL exceptions (paint/createBitmap throws) — a suspended pane would otherwise
          // spam ~30 Hz errors until resume (re-seal A). The retry itself is LOAD-BEARING:
          // it restores the texture promptly at resume (settleRungPorts resumes the DOM but
          // never re-captures). FALL THROUGH — never early-return past the tail.
          if (shot === null) e.dirty = 'full';
          else deps.tx.full(paneId, shot.bitmap, shot.w, shot.h);
        }
      } else {
        for (const rect of dirt as LiveRect[]) {
          const shot = await deps.rasterPane(paneId, rect);
          if (disposed || panes.get(paneId) !== e) return;
          if (geomChanged()) break;                    // stale-geometry crops NEVER post; tail reschedules
          if (shot === null) { e.dirty = 'full'; break; }    // not-ready: silent poison-full, tail retries
          deps.tx.dirty(paneId, shot.bitmap, rect);
        }
      }
    } catch (err) {
      deps.onError(err, `spatial-live:${paneId}`);
      // S6 seal p1 (MED): poison UNCONDITIONALLY — concurrent dirt that landed mid-flight
      // must not narrow the retry to its own sub-rect (the failed area would stay stale
      // everywhere else). FULL is always safe and subsumes it (§9 gravure).
      if (panes.has(paneId)) e.dirty = 'full';
    } finally {
      e.inFlight = false;
    }
    if (!disposed && panes.has(paneId) && e.dirty !== null) schedule(paneId, e);   // re-dirtied mid-flight
  };

  // ── proxy slow cadence (§8) ────────────────────────────────────────────────────────────────
  const armProxy = (paneId: string, e: PaneLive): void => {
    if (disposed || !e.proxyOn || e.proxyTimer !== null) return;
    e.proxyTimer = deps.timers.setTimeout(() => {
      e.proxyTimer = null;
      if (disposed || !e.proxyOn || !panes.has(paneId)) return;
      if (deps.quality() === 'live' && deps.budget.shouldRecapture()) deps.ensureProxy?.(paneId);
      armProxy(paneId, e);                           // keep ticking while AT the rung
    }, proxyMs);
  };

  return {
    register(paneId, w, h) {
      if (disposed || !(w > 0) || !(h > 0)) return;
      const prev = panes.get(paneId);
      if (prev !== undefined) {
        // upsert: a DIMS change re-bases the 50 % rule AND poisons pending dirt — rects
        // clamped against the old geometry must never sub-write the resized pane (the
        // station repaints FULL on geometry change; same stance).
        if ((prev.w !== w || prev.h !== h) && prev.dirty !== null) prev.dirty = 'full';
        prev.w = w;
        prev.h = h;
        return;
      }
      panes.set(paneId, {
        w, h, dirty: null, timer: null, lastLaunchAt: -Infinity, inFlight: false,
        badged: false, proxyOn: false, proxyTimer: null, pendingTitle: false,
      });
    },

    unregister(paneId) {
      const e = panes.get(paneId);
      if (e === undefined) return;
      clearTimer(e);
      clearProxyTimer(e);
      if (e.badged) deps.onBadge?.(paneId, false);   // the chrome entry never shows a stale badge
      panes.delete(paneId);
    },

    notifyDirty(paneId, rect) {
      const e = panes.get(paneId);
      if (e === undefined || disposed) return;
      accumulate(e, rect);
      schedule(paneId, e);
    },

    setProxyLive(paneId, on) {
      const e = panes.get(paneId);
      if (e === undefined || disposed) return;
      if (e.proxyOn === on) return;
      e.proxyOn = on;
      if (on) armProxy(paneId, e);
      else clearProxyTimer(e);
    },

    notifyTitle(paneId) {
      const e = panes.get(paneId);
      if (e === undefined || disposed) return;
      if (deps.quality() === 'badge') { e.pendingTitle = true; return }   // snapshot stands; restore refreshes
      deps.ensureProxy?.(paneId);
    },

    onQualityChanged() {
      if (disposed || deps.quality() !== 'live') return;   // badge stops are LAZY (next fire)
      for (const [paneId, e] of panes) {
        if (e.badged) {
          // §16.1 MANDATORY restoration — the standing snapshot may be arbitrarily stale.
          e.badged = false;
          deps.onBadge?.(paneId, false);
          e.dirty = 'full';
          schedule(paneId, e, true);
        }
        if (e.pendingTitle) {
          e.pendingTitle = false;
          deps.ensureProxy?.(paneId);
        }
      }
    },

    badgedCount() {
      let n = 0;
      for (const e of panes.values()) if (e.badged) n++;
      return n;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      for (const e of panes.values()) { clearTimer(e); clearProxyTimer(e); }
      panes.clear();
    },
  };
}
