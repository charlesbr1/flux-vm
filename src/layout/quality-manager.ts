// src/layout/quality-manager.ts — the adaptive quality governor (P-LM palier 3 · L5 · T1).
// A PURE decision machine (§16.1, DESIGN-l5-governor-impl.md): fed measured frame costs,
// publishing an immutable effects snapshot producers READ when building the next frame. It
// never touches a producer, never reads a clock — `pushFrame` carries the measured
// production COST of one composited frame (E1: cost, NOT the vsync period — a 60 Hz rAF
// delta is 16.7 ms by construction and would sit permanently over the 8 ms median).
//
// Decision cadence: one evaluation per TUMBLING framesPerWindow window, one rung step max
// per window. Schmitt band (restore threshold strictly under degrade) + dwell-in-windows
// (E2) make oscillation impossible under any stationary input; restoration is MANDATORY
// under quiet input (a ratchet is a bug by definition — §16.1). Rung 8 is terminal-only:
// double terminal-spike windows at rung 7, always telemetered (the CI reference-scene gate
// fails on any terminalEngagements ≠ 0 — recurring degradation escalates, never ships).

export interface GovernorEffects {
  readonly lookup: 'catmull' | 'linear';
  readonly allowGrade2b: boolean;
  readonly recaptureMinMs: number;
  readonly liveTexturePanes: 'live' | 'badge';
  readonly veins: 'flow' | 'static';
  readonly ripple: boolean;
  readonly shadowInGesture: boolean;
}

export interface GovernorTelemetry {
  readonly rung: number;
  readonly degradations: number;
  readonly restorations: number;
  /** Rung-8 entries — the CI reference gate fails on any non-zero value. */
  readonly terminalEngagements: number;
  /** Closed windows spent per rung [0..8] (a window counts where it CLOSES, pre-step). */
  readonly rungWindows: readonly number[];
  /** Σ pushed frame costs per rung [0..8] — discarded partials stay counted (Σ oracle). */
  readonly rungWorkMs: readonly number[];
}

export interface GovernorOptions {
  readonly framesPerWindow?: number;
  readonly degradeMedianMs?: number;
  readonly restoreMedianMs?: number;
  readonly spikeMs?: number;
  readonly spikesToDegrade?: number;
  readonly degradeWindows?: number;
  readonly restoreWindows?: number;
  readonly minDwellWindows?: number;
  readonly longTaskMs?: number;
  readonly terminalSpikes?: number;
  readonly terminalWindows?: number;
}

export interface Governor {
  /** ONE call per composited frame: the measured production cost, ms (E1). Non-finite or
   *  negative samples do not exist (skin-session:465 discipline). */
  pushFrame(totalMs: number): void;
  /** PerformanceObserver coarse signal. Ignored under longTaskMs, and ignored entirely
   *  while the current window has ZERO frames — rest jank belongs to the page, not the
   *  skin (nothing composited, nothing to attribute). */
  pushLongTask(ms: number): void;
  /** Session boundary: drop the PARTIAL window (samples + attributed long tasks). Closed
   *  windows, streaks, dwell, rung and telemetry counters are untouched — stale partial
   *  samples must never contaminate the first window of the NEXT session. */
  discardPartialWindow(): void;
  /** Immutable snapshot, replaced on rung change only — read per frame, zero alloc. */
  effects(): GovernorEffects;
  rung(): number;
  telemetry(): GovernorTelemetry;
  /** Fires on rung CHANGE only, after the state committed. All callbacks run; one thrower
   *  rethrows as-is, two-plus rethrow as a single AggregateError, to the pusher. A
   *  re-entrant pushFrame from a callback lands in the next window. */
  subscribe(cb: (rung: number) => void): () => void;
}

export const RUNG_TERMINAL = 8;

/** The §16.1 ladder — rung N applies effects 1..N cumulatively (ordered by effect-per-ms).
 *  Rung 8 publishes rung 7's knobs: "flat opaque" is the CONSUMER's reading of rung()===8;
 *  nothing further exists to cut in the effects union. */
function buildLadder(): readonly GovernorEffects[] {
  const rung0: GovernorEffects = {
    lookup: 'catmull',
    allowGrade2b: true,
    recaptureMinMs: 1000 / 30,
    liveTexturePanes: 'live',
    veins: 'flow',
    ripple: true,
    shadowInGesture: true,
  };
  const steps: readonly Partial<GovernorEffects>[] = [
    { allowGrade2b: false },                       // rung 1  (~0.5-0.8 ms)
    { liveTexturePanes: 'badge' },                 // rung 2  (recapture bandwidth)
    { recaptureMinMs: 1000 / 15 },                 // rung 3  (capture CPU halves)
    { veins: 'static' },                           // rung 4
    { ripple: false },                             // rung 5
    { shadowInGesture: false },                    // rung 6  (one field eval less)
    { lookup: 'linear' },                          // rung 7  (H1 governed fallback — never below)
  ];
  const out: GovernorEffects[] = [Object.freeze(rung0) as GovernorEffects];
  for (const step of steps) out.push(Object.freeze({ ...out[out.length - 1]!, ...step }));
  out.push(out[out.length - 1]!);                  // rung 8 = rung 7's snapshot (same reference)
  return out;
}

const LADDER = buildLadder();

export function createGovernor(opts: GovernorOptions = {}): Governor {
  const fpw = opts.framesPerWindow ?? 30;
  const degradeMedianMs = opts.degradeMedianMs ?? 8;
  const restoreMedianMs = opts.restoreMedianMs ?? 6;
  const spikeMs = opts.spikeMs ?? 16;
  const spikesToDegrade = opts.spikesToDegrade ?? 2;
  const degradeWindows = opts.degradeWindows ?? 2;
  const restoreWindows = opts.restoreWindows ?? 4;
  const minDwellWindows = opts.minDwellWindows ?? 4;
  const longTaskMs = opts.longTaskMs ?? 50;
  const terminalSpikes = opts.terminalSpikes ?? 4;
  const terminalWindows = opts.terminalWindows ?? 2;

  // a misconfigured governor must not exist — every knob finite and > 0, the Schmitt band
  // a construction invariant, and framesPerWindow an integer (a fractional count would
  // never equal the fill index: the window never closes, the machine dies silently)
  const all = [fpw, degradeMedianMs, restoreMedianMs, spikeMs, spikesToDegrade,
    degradeWindows, restoreWindows, minDwellWindows, longTaskMs, terminalSpikes, terminalWindows];
  if (all.some((v) => !Number.isFinite(v) || v <= 0)) throw new Error('quality-manager: every option must be finite and > 0');
  if (!Number.isInteger(fpw)) throw new Error('quality-manager: framesPerWindow must be an integer');
  if (!(restoreMedianMs < degradeMedianMs)) throw new Error('quality-manager: restoreMedianMs must be < degradeMedianMs (Schmitt band)');

  // ── state ───────────────────────────────────────────────────────────────────────────────────
  const samples = new Float64Array(fpw);
  let fill = 0;                                    // current tumbling window fill
  let longSpikes = 0;                              // long tasks attributed to the CURRENT window
  let overCount = 0;                               // consecutive closed over-windows
  let underCount = 0;                              // consecutive closed under-windows
  let dwellWindows = 0;                            // closed windows at the current rung
  let terminalOverCount = 0;                       // consecutive terminal-spike windows AT rung 7
  let rung = 0;
  let degradations = 0;
  let restorations = 0;
  let terminalEngagements = 0;
  const rungWindows = new Array<number>(9).fill(0);
  const rungWorkMs = new Array<number>(9).fill(0);
  const subscribers = new Set<(rung: number) => void>();

  const notify = (next: number): void => {
    const errs: unknown[] = [];
    for (const cb of [...subscribers]) {           // copy: unsubscribe-during-dispatch is safe
      try { cb(next); } catch (err) { errs.push(err); }
    }
    if (errs.length === 1) throw errs[0];
    if (errs.length > 1) throw new AggregateError(errs, 'quality-manager: subscribers threw');
  };

  const closeWindow = (): void => {
    const sorted = [...samples.subarray(0, fill)].sort((a, b) => a - b);
    const median = sorted[Math.floor(fill / 2)]!;  // upper median
    let spikes = longSpikes;
    for (let i = 0; i < fill; i++) if (samples[i]! > spikeMs) spikes++;
    fill = 0;
    longSpikes = 0;

    rungWindows[rung]!++;                          // a window counts where it CLOSES, pre-step
    dwellWindows++;

    const over = median > degradeMedianMs;
    const under = median < restoreMedianMs;
    overCount = over ? overCount + 1 : 0;
    underCount = under ? underCount + 1 : 0;
    // the window that ENTERS rung 7 never counts toward terminal ("while already at 7"):
    // this updates from the pre-step rung, and a rung-7 window under terminalSpikes resets
    terminalOverCount = rung === 7 && spikes >= terminalSpikes ? terminalOverCount + 1 : 0;

    // ONE decision per window, degrade evaluated first (§1.3)
    if (rung === 7 && terminalOverCount >= terminalWindows) {
      rung = 8;                                    // terminal — reachable ONLY here, never silently
      degradations++;                              // a downward step: the deg−rest ≡ rung oracle holds
      terminalEngagements++;
      overCount = 0; underCount = 0; dwellWindows = 0; terminalOverCount = 0;
      notify(rung);
    } else if (rung < 7 && (overCount >= degradeWindows || spikes >= spikesToDegrade)) {
      rung++;                                      // overCount survives: sustained load ⇒ one rung/window
      degradations++;
      underCount = 0; dwellWindows = 0;
      notify(rung);
    } else if (rung > 0 && underCount >= restoreWindows && dwellWindows >= minDwellWindows) {
      rung--;                                      // underCount survives: quiet walks home, dwell-paced
      restorations++;
      overCount = 0; dwellWindows = 0; terminalOverCount = 0;
      notify(rung);
    }
  };

  return {
    pushFrame(totalMs) {
      if (!Number.isFinite(totalMs) || totalMs < 0) return;   // corrupt samples do not exist
      rungWorkMs[rung]! += totalMs;
      samples[fill++] = totalMs;
      if (fill === fpw) closeWindow();
    },
    pushLongTask(ms) {
      if (!Number.isFinite(ms) || ms < longTaskMs) return;
      if (fill === 0) return;                      // no window in flight: rest jank is the page's
      longSpikes++;
    },
    discardPartialWindow() {
      fill = 0;
      longSpikes = 0;
    },
    effects: () => LADDER[rung]!,
    rung: () => rung,
    telemetry: () => ({
      rung, degradations, restorations, terminalEngagements,
      rungWindows: [...rungWindows],
      rungWorkMs: [...rungWorkMs],
    }),
    subscribe(cb) {
      subscribers.add(cb);
      return () => { subscribers.delete(cb); };
    },
  };
}
