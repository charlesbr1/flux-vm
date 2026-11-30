// tests/perf-guard.mjs — opt-in gate for WALL-CLOCK performance guards.
//
// Perf guards assert an absolute timing budget (`performance.now()` delta < Nms,
// "mean tick < Xms", "O(log n) scaling", …). That makes them NON-HERMETIC: on a
// busy/oversubscribed machine (parallel CI, a laptop running a build, several
// `node --test` processes competing for cores) the measured time blows past the
// budget and the test FALSE-fails — observed: a 1500ms budget clocking 5932ms
// under 4× core oversubscription. They therefore do not belong in the
// deterministic predeploy gate (`npm run check` / run-tests.mjs --unit), the same
// reason that gate already excludes the Playwright-backed specs.
//
// So perf guards are OPT-IN: skipped by default (incl. the gate AND a plain
// `npm test`), and run only with RUN_PERF=1 in a quiet environment:
//     RUN_PERF=1 node --test <file>     (or `npm run test:perf`)
// This keeps them as a deliberate perf-regression check without ever flaking the
// gate. Use perfTest(name, fn) exactly like test(name, fn) for any wall-clock guard.
//
// NOTE: this skips the *timing* assertion tests only. Deterministic "perf-adjacent"
// tests in the same files — bundle-size budgets, no-per-tick-alloc, cache-null,
// no-NaN-over-a-long-run — stay on plain `test()`: they don't measure wall-clock,
// so they're hermetic and keep running in the gate.

import { test } from 'node:test';

export const RUN_PERF = !!process.env.RUN_PERF;

const SKIP_REASON = 'wall-clock perf guard — non-hermetic; opt-in via RUN_PERF=1';

// Drop-in for test(): runs the timing guard only when RUN_PERF=1, else reports it
// as skipped (never as a pass or a false fail). Mirrors the node:test signature.
export function perfTest(name, fn) {
  return test(name, { skip: RUN_PERF ? false : SKIP_REASON }, fn);
}
