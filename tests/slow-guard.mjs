// tests/slow-guard.mjs — opt-in gate for SLOW but HERMETIC correctness tests.
//
// Sibling of perf-guard.mjs, but for the opposite reason. A perf guard is skipped
// because it is NON-HERMETIC (wall-clock, false-fails under load). A slow guard is
// fully hermetic and deterministic (seeded RNG, exact thresholds) — it never
// false-fails — it is just EXPENSIVE. The volcone §10 Monte-Carlo coverage gate,
// for instance, runs ~44 bootstrap bands over 2000-bar paths (~12s) to pin the
// sup-t band's simultaneous coverage. Correct to keep, too costly to pay on every
// edit of the fast dev loop.
//
// So slow guards are OPT-IN: skipped by default (a plain `npm test` and the fast
// `test:unit` loop), and run with RUN_SLOW=1:
//     RUN_SLOW=1 node --test <file>     (or `npm run test:slow`)
// The predeploy gate sets RUN_SLOW=1 (see package.json `predeploy`), so a real
// deploy STILL enforces the guard — unlike perf guards, this is a correctness
// check, not a timing check, so it belongs in the release gate; it is dropped only
// from the inner-loop run. Use slowTest(name, fn) exactly like test(name, fn).

import { test } from 'node:test';

export const RUN_SLOW = !!process.env.RUN_SLOW;

const SKIP_REASON = 'slow hermetic guard — opt-in via RUN_SLOW=1 (runs in the predeploy gate)';

// Drop-in for test(): runs the heavy guard only when RUN_SLOW=1, else reports it
// as skipped (never as a pass or a false fail). Mirrors the node:test signature.
export function slowTest(name, fn) {
  return test(name, { skip: RUN_SLOW ? false : SKIP_REASON }, fn);
}
