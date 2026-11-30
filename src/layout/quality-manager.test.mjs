// src/layout/quality-manager.test.mjs — the L5 governor decision-machine matrix
// (DESIGN-l5-governor-impl.md §3 — write-time complete).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGovernor, RUNG_TERMINAL } from './quality-manager.ts';

const FPW = 30;

/** Push one full tumbling window with the given base cost; `spikes` samples at `spikeVal`
 *  lead the window (median stays `base` while spikes < FPW/2). */
const win = (gov, base, spikes = 0, spikeVal = 20) => {
  for (let i = 0; i < FPW; i++) gov.pushFrame(i < spikes ? spikeVal : base);
};

/** Walk the governor to rung n with steady 9 ms over-windows (never via spikes). */
const driveTo = (gov, n) => {
  for (let guard = 0; gov.rung() < n && guard < n + 2; guard++) win(gov, 9);
  assert.equal(gov.rung(), n, `driveTo(${n})`);
};

/** rung 7 → 8: two consecutive terminal-spike windows (4 spikes ≥ terminalSpikes). */
const driveTo8 = (gov) => {
  driveTo(gov, 7);
  win(gov, 9, 4);
  win(gov, 9, 4);
  assert.equal(gov.rung(), RUNG_TERMINAL, 'driveTo8');
};

const mulberry32 = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// ── the ladder: 9 snapshots golden-pinned FIELD-BY-FIELD, written out independently ──────────
// (never derived by spread from rung 0 — a reordered ladder in the module must break this)
const GOLDEN_LADDER = [
  { lookup: 'catmull', allowGrade2b: true,  recaptureMinMs: 1000 / 30, liveTexturePanes: 'live',  veins: 'flow',   ripple: true,  shadowInGesture: true  },
  { lookup: 'catmull', allowGrade2b: false, recaptureMinMs: 1000 / 30, liveTexturePanes: 'live',  veins: 'flow',   ripple: true,  shadowInGesture: true  },
  { lookup: 'catmull', allowGrade2b: false, recaptureMinMs: 1000 / 30, liveTexturePanes: 'badge', veins: 'flow',   ripple: true,  shadowInGesture: true  },
  { lookup: 'catmull', allowGrade2b: false, recaptureMinMs: 1000 / 15, liveTexturePanes: 'badge', veins: 'flow',   ripple: true,  shadowInGesture: true  },
  { lookup: 'catmull', allowGrade2b: false, recaptureMinMs: 1000 / 15, liveTexturePanes: 'badge', veins: 'static', ripple: true,  shadowInGesture: true  },
  { lookup: 'catmull', allowGrade2b: false, recaptureMinMs: 1000 / 15, liveTexturePanes: 'badge', veins: 'static', ripple: false, shadowInGesture: true  },
  { lookup: 'catmull', allowGrade2b: false, recaptureMinMs: 1000 / 15, liveTexturePanes: 'badge', veins: 'static', ripple: false, shadowInGesture: false },
  { lookup: 'linear',  allowGrade2b: false, recaptureMinMs: 1000 / 15, liveTexturePanes: 'badge', veins: 'static', ripple: false, shadowInGesture: false },
  { lookup: 'linear',  allowGrade2b: false, recaptureMinMs: 1000 / 15, liveTexturePanes: 'badge', veins: 'static', ripple: false, shadowInGesture: false },
];

test('ladder: every rung snapshot matches the independent golden, field by field', () => {
  for (let n = 0; n <= 8; n++) {
    const gov = createGovernor();
    if (n === 8) driveTo8(gov); else driveTo(gov, n);
    assert.deepEqual({ ...gov.effects() }, GOLDEN_LADDER[n], `rung ${n}`);
  }
});

test('effects(): snapshot identity is stable between changes; frozen; rung 8 shares rung 7', () => {
  const gov = createGovernor();
  assert.equal(gov.effects(), gov.effects());
  const at0 = gov.effects();
  assert.ok(Object.isFrozen(at0));
  driveTo(gov, 7);
  const at7 = gov.effects();
  assert.notEqual(at7, at0);
  win(gov, 9, 4); win(gov, 9, 4);
  assert.equal(gov.rung(), 8);
  assert.equal(gov.effects(), at7);              // rung 8 publishes rung 7's knobs (same ref)
});

test('options: invalid values throw at creation (a misconfigured governor must not exist)', () => {
  const bad = [
    { framesPerWindow: 0 }, { framesPerWindow: -1 }, { framesPerWindow: NaN },
    { framesPerWindow: 2.5 },                       // fractional: the window would never close
    { degradeMedianMs: Infinity }, { restoreMedianMs: 0 }, { spikeMs: NaN },
    { spikesToDegrade: 0 }, { degradeWindows: -2 }, { restoreWindows: NaN },
    { minDwellWindows: 0 }, { longTaskMs: 0 }, { terminalSpikes: -1 }, { terminalWindows: 0 },
    { restoreMedianMs: 8 },                         // == degrade: no Schmitt band
    { restoreMedianMs: 9 },                         // inverted band
  ];
  for (const opts of bad) assert.throws(() => createGovernor(opts), undefined, JSON.stringify(opts));
  assert.equal(createGovernor({ restoreMedianMs: 7.9 }).rung(), 0);   // a valid band constructs
});

// ── Schmitt / oscillation (§22 « oscillation interdite ») ────────────────────────────────────

test('Schmitt gap: medians inside (6, 8] never move the rung, from 0 and from mid', () => {
  for (const start of [0, 3]) {
    const gov = createGovernor();
    driveTo(gov, start);
    for (let i = 0; i < 100; i++) win(gov, 7);
    assert.equal(gov.rung(), start);
    for (let i = 0; i < 10; i++) win(gov, 8);       // exactly 8 is NOT over (strict >)
    assert.equal(gov.rung(), start);
  }
});

test('exactly 6 is NOT under: a degraded rung holds on 6 ms medians', () => {
  const gov = createGovernor();
  driveTo(gov, 1);
  for (let i = 0; i < 10; i++) win(gov, 6);
  assert.equal(gov.rung(), 1);
});

test('just under the restore threshold IS under: steady 5.9 ms medians walk home', () => {
  const gov = createGovernor();
  driveTo(gov, 3);                                  // any restoreMedianMs drift below 5.9 holds here
  for (let i = 0; i < 12; i++) win(gov, 5.9);
  assert.equal(gov.rung(), 0);
});

test('decisive alternating square waves hold the rung (streaks cap at 1)', () => {
  const cases = [
    { start: 0, a: 5, b: 9 },
    { start: 3, a: 5, b: 9 },
    { start: 2, a: 4, b: 10 },
  ];
  for (const { start, a, b } of cases) {
    const gov = createGovernor();
    driveTo(gov, start);
    for (let i = 0; i < 50; i++) { win(gov, a); win(gov, b); }
    assert.equal(gov.rung(), start, `alt ${a}/${b} from ${start}`);
  }
});

// ── descent ──────────────────────────────────────────────────────────────────────────────────

test('sustained over: two windows to arm, then exactly one rung per window, saturating at 7', () => {
  const gov = createGovernor();
  const trace = [];
  gov.subscribe((r) => trace.push(r));
  for (let i = 0; i < 12; i++) win(gov, 9);
  assert.deepEqual(trace, [1, 2, 3, 4, 5, 6, 7]);   // W2..W8 step; W9..W12 saturate silently
  assert.equal(gov.rung(), 7);
});

test('spikes ≥ 2 degrade in ONE window (no two-window arming); a single spike does not', () => {
  const two = createGovernor();
  win(two, 3, 2);
  assert.equal(two.rung(), 1);
  const one = createGovernor();
  win(one, 3, 1);
  assert.equal(one.rung(), 0);
});

test('spike boundary is strict: exactly spikeMs is NOT a spike, just above is', () => {
  const at = createGovernor();
  win(at, 3, 2, 16);                                // two samples at exactly spikeMs
  assert.equal(at.rung(), 0);
  const above = createGovernor();
  win(above, 3, 2, 16.5);
  assert.equal(above.rung(), 1);
});

test('degrade evaluated first: a quiet-median window with 2 spikes degrades, never restores', () => {
  const gov = createGovernor();
  driveTo(gov, 1);
  for (let i = 0; i < 3; i++) win(gov, 3);          // underCount 3, dwell 3
  win(gov, 3, 2);                                   // median 3 (under) BUT 2 spikes
  assert.equal(gov.rung(), 2);
});

// ── restoration (mandatory) ──────────────────────────────────────────────────────────────────

test('quiet after load: walks home one rung per minDwellWindows, exact trace', () => {
  const gov = createGovernor();
  driveTo(gov, 3);
  const rungs = [];
  for (let i = 0; i < 13; i++) { win(gov, 3); rungs.push(gov.rung()); }
  assert.deepEqual(rungs, [3, 3, 3, 2, 2, 2, 2, 1, 1, 1, 1, 0, 0]);
});

test('mandatory restore from EVERY start rung, including terminal 8', () => {
  for (const start of [1, 4, 7, 8]) {
    const gov = createGovernor();
    if (start === 8) driveTo8(gov); else driveTo(gov, start);
    for (let i = 0; i < 40; i++) win(gov, 3);
    assert.equal(gov.rung(), 0, `from ${start}`);
  }
});

test('a custom dwell larger than restoreWindows delays the restore to the dwell', () => {
  const gov = createGovernor({ minDwellWindows: 6 });
  driveTo(gov, 1);
  const rungs = [];
  for (let i = 0; i < 6; i++) { win(gov, 3); rungs.push(gov.rung()); }
  assert.deepEqual(rungs, [1, 1, 1, 1, 1, 0]);      // W4 has underCount 4 but dwell 4 < 6
});

test('underCount survives the restore: the walk home is DWELL-paced, not restoreWindows-paced', () => {
  const gov = createGovernor({ minDwellWindows: 2 });   // dwell < restoreWindows separates the two
  driveTo(gov, 2);
  const rungs = [];
  for (let i = 0; i < 6; i++) { win(gov, 3); rungs.push(gov.rung()); }
  assert.deepEqual(rungs, [2, 2, 2, 1, 1, 0]);      // W4 arms the streak once; then one rung per dwell
});

test('a degrade resets underCount (§1.3): the accumulated streak dies at a spike-degrade', () => {
  const gov = createGovernor({ minDwellWindows: 2 });   // dwell < restoreWindows exposes the reset
  driveTo(gov, 2);
  win(gov, 3); win(gov, 3); win(gov, 3);            // underCount 3
  win(gov, 3, 2);                                   // calm median + 2 spikes ⇒ degrade-first
  assert.equal(gov.rung(), 3);
  win(gov, 3); win(gov, 3);                         // fresh streak 2, dwell 2 — a kept streak would restore HERE
  assert.equal(gov.rung(), 3);
  win(gov, 3); win(gov, 3);                         // streak 4, dwell 4 ⇒ the legitimate restore
  assert.equal(gov.rung(), 2);
});

test('the terminal entry resets underCount too (§1.3 full reset)', () => {
  const gov = createGovernor({ minDwellWindows: 2 });
  driveTo(gov, 7);
  win(gov, 3, 4); win(gov, 3, 4);                   // calm medians feed uc WHILE arming the terminal
  assert.equal(gov.rung(), 8);
  win(gov, 3); win(gov, 3);                         // fresh streak 2, dwell 2 — a kept streak would restore HERE
  assert.equal(gov.rung(), 8);
  win(gov, 3); win(gov, 3);
  assert.equal(gov.rung(), 7);                      // the legitimate walk out of terminal
});

test('a broken under-streak restarts the count', () => {
  const gov = createGovernor();
  driveTo(gov, 1);
  win(gov, 3); win(gov, 3); win(gov, 3);            // underCount 3
  win(gov, 7);                                      // gap window: underCount = 0
  win(gov, 3); win(gov, 3); win(gov, 3);
  assert.equal(gov.rung(), 1);                      // 3 more: still short
  win(gov, 3);
  assert.equal(gov.rung(), 0);                      // the 4th consecutive restores
});

test('an isolated spike inside a calm window does NOT block the walk home (parent-verbatim under)', () => {
  const gov = createGovernor();
  driveTo(gov, 1);
  for (let i = 0; i < 4; i++) win(gov, 3, 1);       // median 3, spikes 1 < spikesToDegrade
  assert.equal(gov.rung(), 0);
});

// ── periodic bursts (frozen parent behavior) ─────────────────────────────────────────────────

test('2-over/2-under: descends one rung per cycle, then HOLDS at the floor', () => {
  const gov = createGovernor();
  for (let c = 0; c < 7; c++) { win(gov, 9); win(gov, 9); win(gov, 3); win(gov, 3); }
  assert.equal(gov.rung(), 7);
  for (let c = 0; c < 3; c++) { win(gov, 9); win(gov, 9); win(gov, 3); win(gov, 3); }
  assert.equal(gov.rung(), 7);                      // ordinary rule saturates; no terminal spikes
  assert.equal(gov.telemetry().terminalEngagements, 0);
});

test('1-over/3-under in steady state: holds the current rung (neither streak completes)', () => {
  const gov = createGovernor();
  driveTo(gov, 3);
  win(gov, 3);                                      // cool the over-streak driveTo left hot:
  for (let c = 0; c < 10; c++) { win(gov, 9); win(gov, 3); win(gov, 3); win(gov, 3); }
  assert.equal(gov.rung(), 3);
});

test('the FIRST over of a burst pattern right after sustained load extends the hot streak (one more rung)', () => {
  const gov = createGovernor();
  driveTo(gov, 3);                                  // leaves overCount = 4 (streak survives degrades)
  win(gov, 9);                                      // consecutive with the sustained load ⇒ parent rule
  assert.equal(gov.rung(), 4);
  win(gov, 3); win(gov, 9);                         // a cooled streak: 1 over is not 2 consecutive
  assert.equal(gov.rung(), 4);
});

test('1-over/7-under: walks home despite the periodic interruption', () => {
  const gov = createGovernor();
  driveTo(gov, 3);
  for (let c = 0; c < 4; c++) { win(gov, 9); for (let i = 0; i < 7; i++) win(gov, 3); }
  assert.equal(gov.rung(), 0);
});

// ── long tasks ───────────────────────────────────────────────────────────────────────────────

test('long tasks under the threshold are ignored; at/over count as spikes in an ACTIVE window', () => {
  const under = createGovernor();
  under.pushFrame(3);
  under.pushLongTask(49); under.pushLongTask(49);   // both under 50: ignored — discriminant
  for (let i = 0; i < FPW - 1; i++) under.pushFrame(3);
  assert.equal(under.rung(), 0);                    // would degrade if sub-threshold counted
  const gov = createGovernor();
  gov.pushFrame(3);
  gov.pushLongTask(50); gov.pushLongTask(60);       // two attributed spikes (>= threshold)
  for (let i = 0; i < FPW - 1; i++) gov.pushFrame(3);
  assert.equal(gov.rung(), 1);                      // median 3, spikes 2 ⇒ degrade
});

test('rest jank: long tasks with an EMPTY current window are ignored entirely', () => {
  const gov = createGovernor();
  for (let i = 0; i < 5; i++) gov.pushLongTask(120);
  win(gov, 3);
  assert.equal(gov.rung(), 0);                      // the quiet window saw zero spikes
});

test('attributed long spikes reset at the window close (never leak into the next)', () => {
  const gov = createGovernor();
  gov.pushFrame(3);
  gov.pushLongTask(60); gov.pushLongTask(60);
  for (let i = 0; i < FPW - 1; i++) gov.pushFrame(3);
  assert.equal(gov.rung(), 1);
  win(gov, 3);
  assert.equal(gov.rung(), 1);                      // clean window: no inherited spikes
});

// ── discardPartialWindow (session boundary) ──────────────────────────────────────────────────

test('a discarded loud partial never contaminates the next session (and the control DOES)', () => {
  const discarded = createGovernor();
  for (let i = 0; i < 15; i++) discarded.pushFrame(20);
  discarded.discardPartialWindow();
  win(discarded, 3);
  assert.equal(discarded.rung(), 0);                // the review's phantom-degrade kill

  const control = createGovernor();                 // same input WITHOUT the discard
  for (let i = 0; i < 15; i++) control.pushFrame(20);
  for (let i = 0; i < 15; i++) control.pushFrame(3);
  assert.equal(control.rung(), 1);                  // 15 stale spikes fire the degrade
});

test('discard drops pending long-task attribution too', () => {
  const gov = createGovernor();
  gov.pushFrame(3);
  gov.pushLongTask(60); gov.pushLongTask(60);
  gov.discardPartialWindow();
  win(gov, 3);
  assert.equal(gov.rung(), 0);
});

test('discard is a no-op on an empty window and never touches streaks, dwell, rung, counters', () => {
  const gov = createGovernor();
  driveTo(gov, 2);
  win(gov, 3); win(gov, 3); win(gov, 3);            // underCount 3, dwell 3
  const before = gov.telemetry();
  gov.discardPartialWindow();                       // empty partial: no-op
  assert.deepEqual(gov.telemetry(), before);
  win(gov, 3);                                      // the 4th under window still restores
  assert.equal(gov.rung(), 1);
});

test('the OVER-streak survives a discard: over window, loud partial discarded, over window ⇒ degrade', () => {
  const gov = createGovernor();
  win(gov, 9);                                      // overCount 1
  for (let i = 0; i < 15; i++) gov.pushFrame(9);    // loud partial
  gov.discardPartialWindow();
  win(gov, 9);                                      // overCount 2 ⇒ the streak survived the discard
  assert.equal(gov.rung(), 1);
});

test('the TERMINAL streak survives a discard at rung 7', () => {
  const gov = createGovernor();
  driveTo(gov, 7);
  win(gov, 9, 4);                                   // terminal credit 1
  for (let i = 0; i < 10; i++) gov.pushFrame(9);    // partial
  gov.discardPartialWindow();
  win(gov, 9, 4);                                   // credit 2 ⇒ engage
  assert.equal(gov.rung(), 8);
  assert.equal(gov.telemetry().terminalEngagements, 1);
});

test('discard does not refund rungWorkMs (Σ pushed totals stays exact)', () => {
  const gov = createGovernor();
  for (let i = 0; i < 15; i++) gov.pushFrame(20);
  gov.discardPartialWindow();
  win(gov, 3);
  assert.equal(gov.telemetry().rungWorkMs[0], 15 * 20 + FPW * 3);
});

// ── rung 8 (terminal — never silently) ───────────────────────────────────────────────────────

test('median load alone NEVER reaches 8: rung 7 holds under 20 over-windows', () => {
  const gov = createGovernor();
  driveTo(gov, 7);
  for (let i = 0; i < 20; i++) win(gov, 9);
  assert.equal(gov.rung(), 7);
  assert.equal(gov.telemetry().terminalEngagements, 0);
});

test('terminal windows must be strictly consecutive (4,3,4 spikes does not engage; +4 does)', () => {
  const gov = createGovernor();
  driveTo(gov, 7);
  win(gov, 9, 4); win(gov, 9, 3); win(gov, 9, 4);
  assert.equal(gov.rung(), 7);                      // the 3-spike window reset the streak
  win(gov, 9, 4);
  assert.equal(gov.rung(), 8);
  const t = gov.telemetry();
  assert.equal(t.terminalEngagements, 1);
  assert.equal(t.degradations - t.restorations, 8); // terminal entry counts as a downward step
});

test('at rung 6 a terminal-grade spike window is an ORDINARY degrade (6→7, never a double step)', () => {
  const gov = createGovernor();
  driveTo(gov, 6);
  win(gov, 9, 4);
  assert.equal(gov.rung(), 7);
  assert.equal(gov.telemetry().terminalEngagements, 0);
});

test('the window that ENTERS rung 7 never counts toward terminal', () => {
  const gov = createGovernor();
  driveTo(gov, 6);
  win(gov, 9, 4);                                   // enters 7 (ordinary, from rung 6)
  win(gov, 9, 4);                                   // FIRST terminal-credited window
  assert.equal(gov.rung(), 7);                      // one credit < terminalWindows
  win(gov, 9, 4);
  assert.equal(gov.rung(), 8);
});

test('at rung 7 a window arming BOTH terminal and restore engages the TERMINAL (decision order)', () => {
  const gov = createGovernor();
  driveTo(gov, 7);
  win(gov, 3); win(gov, 3);                         // underCount 2, dwell 2
  win(gov, 3, 4);                                   // calm median + 4 spikes: terminal credit 1, uc 3
  win(gov, 3, 4);                                   // uc 4 ∧ dwell 4 (restore armed) ∧ credit 2 (terminal armed)
  assert.equal(gov.rung(), 8);                      // the CI signal must win the tie, never a silent 7→6
  assert.equal(gov.telemetry().terminalEngagements, 1);
});

test('re-engagement counts each terminal entry', () => {
  const gov = createGovernor();
  driveTo8(gov);
  for (let i = 0; i < 4; i++) win(gov, 3);          // restore 8→7 (ordinary rule)
  assert.equal(gov.rung(), 7);
  win(gov, 9, 4); win(gov, 9, 4);
  assert.equal(gov.rung(), 8);
  assert.equal(gov.telemetry().terminalEngagements, 2);
});

// ── subscribe ────────────────────────────────────────────────────────────────────────────────

test('fires exactly on change with the new rung; gap windows never fire; unsubscribe stops it', () => {
  const gov = createGovernor();
  const log = [];
  const off = gov.subscribe((r) => log.push(r));
  win(gov, 7);                                      // gap: no change, no fire
  driveTo(gov, 2);
  assert.deepEqual(log, [1, 2]);
  off();
  for (let i = 0; i < 4; i++) win(gov, 3);          // restores to 1
  assert.equal(gov.rung(), 1);
  assert.deepEqual(log, [1, 2]);
});

test('one throwing subscriber rethrows as-is; state committed first; healthy subscribers ran', () => {
  const gov = createGovernor();
  const boom = new Error('badge died');
  const seen = [];
  gov.subscribe(() => { throw boom; });
  gov.subscribe((r) => seen.push(r));
  win(gov, 9);
  for (let i = 0; i < FPW - 1; i++) gov.pushFrame(9);
  assert.throws(() => gov.pushFrame(9), (e) => e === boom);
  assert.equal(gov.rung(), 1);                      // committed before dispatch
  assert.deepEqual(seen, [1]);                      // the healthy one still ran
  for (let i = 0; i < FPW - 1; i++) gov.pushFrame(9);
  assert.throws(() => gov.pushFrame(9), (e) => e === boom);   // still subscribed, still throws
  assert.equal(gov.rung(), 2);                      // the machine itself never corrupted
  assert.deepEqual(seen, [1, 2]);
});

test('two throwing subscribers surface as one AggregateError', () => {
  const gov = createGovernor();
  gov.subscribe(() => { throw new Error('a'); });
  gov.subscribe(() => { throw new Error('b'); });
  for (let i = 0; i < 2 * FPW - 1; i++) gov.pushFrame(9);
  assert.throws(() => gov.pushFrame(9), (e) => e instanceof AggregateError && e.errors.length === 2);
});

test('a re-entrant pushFrame from a subscriber lands in the NEXT window, no corruption', () => {
  const gov = createGovernor();
  gov.subscribe(() => { gov.pushFrame(3); });       // re-entrant push on every change
  for (let i = 0; i < 2 * FPW; i++) gov.pushFrame(9);
  assert.equal(gov.rung(), 1);                      // the degrade happened exactly once
  for (let i = 0; i < FPW - 1; i++) gov.pushFrame(9);   // 29 + the 1 re-entrant = full window
  assert.equal(gov.rung(), 2);                      // closed by the re-entrant credit
  assert.equal(gov.telemetry().rungWindows.reduce((a, b) => a + b, 0), 3);
});

test('unsubscribe during dispatch is safe (iteration over a copy)', () => {
  const gov = createGovernor();
  const seen = [];
  const off2 = gov.subscribe(() => {});             // placeholder replaced below
  off2();
  let offB = () => {};
  gov.subscribe(() => { offB(); });                 // A unsubscribes B mid-dispatch
  offB = gov.subscribe((r) => seen.push(r));
  driveTo(gov, 1);
  assert.deepEqual(seen, [1]);                      // B was in the copied set this once
  win(gov, 9);
  assert.equal(gov.rung(), 2);
  assert.deepEqual(seen, [1]);                      // and never again
});

// ── telemetry ────────────────────────────────────────────────────────────────────────────────

test('rungWindows attribute where the window CLOSES, pre-step', () => {
  const gov = createGovernor();
  win(gov, 9); win(gov, 9);                         // both close at rung 0 (2nd steps to 1)
  win(gov, 9);                                      // closes at rung 1, steps to 2
  const t = gov.telemetry();
  assert.deepEqual(t.rungWindows, [2, 1, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(t.rung, 2);
});

test('a bimodal straddle window decides on the UPPER median (sorted[15], never sorted[14])', () => {
  const gov = createGovernor();
  const bimodal = () => {
    for (let i = 0; i < FPW / 2; i++) gov.pushFrame(7.9);   // "7.9" sorts lexicographically
    for (let i = 0; i < FPW / 2; i++) gov.pushFrame(10);    // AFTER "10" — pins the numeric sort
  };
  bimodal(); bimodal();                             // upper median 10 > 8 ⇒ over ×2 ⇒ degrade
  assert.equal(gov.rung(), 1);                      // lower median (7.9, Schmitt gap) would hold at 0
});

test('a median just above the degrade threshold IS over: steady 8.5 medians degrade', () => {
  const gov = createGovernor();                     // the mirror of the 5.9 restore boundary pin
  win(gov, 8.5); win(gov, 8.5);
  assert.equal(gov.rung(), 1);
});

test('the median index is exactly sorted[15], never sorted[16] (16-under/14-over split holds)', () => {
  const gov = createGovernor();
  for (let w = 0; w < 4; w++) {
    for (let i = 0; i < 16; i++) gov.pushFrame(5);  // sorted[15] = 5 (under)
    for (let i = 0; i < 14; i++) gov.pushFrame(9);  // sorted[16] = 9 (over) — must NOT decide
  }
  assert.equal(gov.rung(), 0);
});

test('a zero-cost frame is a LEGITIMATE sample: a full 0 ms window closes', () => {
  const gov = createGovernor();                     // coarse clocks return dt = 0 in production
  for (let i = 0; i < FPW; i++) gov.pushFrame(0);
  const t = gov.telemetry();
  assert.equal(t.rungWindows.reduce((a, b) => a + b, 0), 1);
  assert.equal(t.rungWorkMs[0], 0);
});

test('rungWorkMs attributes each pushed cost to the rung CURRENT at push time', () => {
  const gov = createGovernor();
  win(gov, 9); win(gov, 9);                         // both windows pushed at rung 0 → step to 1
  win(gov, 4);                                      // a full window pushed AT rung 1
  const t = gov.telemetry();
  assert.equal(t.rungWorkMs[0], 2 * FPW * 9);
  assert.equal(t.rungWorkMs[1], FPW * 4);
});

test('telemetry() returns defensive copies', () => {
  const gov = createGovernor();
  win(gov, 3);
  const t = gov.telemetry();
  t.rungWindows[0] = 999;
  t.rungWorkMs[0] = 999;
  assert.equal(gov.telemetry().rungWindows[0], 1);
  assert.equal(gov.telemetry().rungWorkMs[0], FPW * 3);
});

test('corrupt samples do not exist: NaN/negative/Infinity never fill the window', () => {
  const gov = createGovernor();
  for (let i = 0; i < FPW - 1; i++) gov.pushFrame(3);
  gov.pushFrame(NaN); gov.pushFrame(-1); gov.pushFrame(Infinity);
  assert.equal(gov.telemetry().rungWindows.reduce((a, b) => a + b, 0), 0);   // not closed
  gov.pushFrame(3);
  assert.equal(gov.telemetry().rungWindows.reduce((a, b) => a + b, 0), 1);   // now closed
  gov.pushFrame(3);                                 // window ACTIVE: NaN must hit the FINITE guard,
  gov.pushLongTask(NaN); gov.pushLongTask(NaN);     // not the empty-window one (NaN < 50 is false)
  for (let i = 0; i < FPW - 1; i++) gov.pushFrame(3);
  assert.equal(gov.rung(), 0);                      // two NaN "spikes" would degrade without it
});

// ── determinism + fuzz ───────────────────────────────────────────────────────────────────────

test('determinism: the same 400-frame mixed script yields identical traces and telemetry', () => {
  const script = [];
  const rnd = mulberry32(7);
  for (let i = 0; i < 400; i++) {
    const r = rnd();
    script.push(r < 0.6 ? 2 + rnd() * 3 : r < 0.9 ? 8.5 + rnd() * 6 : 17 + rnd() * 40);
  }
  const run = () => {
    const gov = createGovernor();
    const trace = [];
    gov.subscribe((r) => trace.push(r));
    for (const ms of script) gov.pushFrame(ms);
    return { trace, telemetry: gov.telemetry() };
  };
  assert.deepEqual(run(), run());
});

test('fuzz (40 seeds × 2000 frames): rung bounds, ±1 transitions, mid-window silence, Σ oracles, mandatory restore', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const rnd = mulberry32(seed * 2654435761);
    const gov = createGovernor();
    let myFill = 0;
    let pushedTotal = 0;
    let closedWindows = 0;
    let firedOnClose = true;
    let prev = 0;
    const transitions = [];
    gov.subscribe((r) => {
      transitions.push([prev, r]);
      if (myFill !== 0) firedOnClose = false;       // a fire mid-window is a machine bug
      prev = r;
    });
    for (let i = 0; i < 2000; i++) {
      const r = rnd();
      if (r < 0.01) { gov.discardPartialWindow(); myFill = 0; continue; }
      if (r < 0.06) { gov.pushLongTask(40 + rnd() * 80); continue; }
      const ms = r < 0.7 ? 1 + rnd() * 4 : r < 0.9 ? 8.5 + rnd() * 6.5 : 17 + rnd() * 43;
      myFill++;
      if (myFill === FPW) { myFill = 0; closedWindows++; }
      pushedTotal += ms;
      gov.pushFrame(ms);
      assert.ok(gov.rung() >= 0 && gov.rung() <= 8, `seed ${seed}: rung bounds`);
    }
    assert.ok(firedOnClose, `seed ${seed}: every fire happened at a window close`);
    for (const [from, to] of transitions) {
      assert.equal(Math.abs(to - from), 1, `seed ${seed}: ±1 transitions only`);
      if (to === 8) assert.equal(from, 7, `seed ${seed}: 8 only from 7`);
    }
    const t = gov.telemetry();
    assert.equal(t.degradations - t.restorations, t.rung, `seed ${seed}: deg−rest ≡ rung`);
    assert.ok(Math.abs(t.rungWorkMs.reduce((a, b) => a + b, 0) - pushedTotal) < 1e-6, `seed ${seed}: Σ workMs`);
    assert.equal(t.rungWindows.reduce((a, b) => a + b, 0), closedWindows, `seed ${seed}: Σ windows`);
    for (let i = 0; i < 40; i++) win(gov, 3);       // quiet tail
    assert.equal(gov.rung(), 0, `seed ${seed}: mandatory restore`);
  }
});
