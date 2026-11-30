// src/layout/weblocks-tombstone-lock.ts — TombstoneHost over navigator.locks (P7 S3 ancre).
//
// The BLOCKING sibling of weblocks-writer-lock (try-acquire): the presence/leader seam's
// real adapter. createMemoryTombstoneHost is the executable spec — SEALED under the presence
// and leader passes — and this adapter must match it EXACTLY where the platform diverges:
//
//  · SIGNAL-FIRST: a pre-aborted signal resolves null WITHOUT touching the platform (the
//    sealed twin refuses even on a free name; calling request() first would also grant).
//  · ABORT-AFTER-GRANT IS A NO-OP: the Web Locks spec releases a granted lock when its
//    request's signal aborts — the sealed twin does NOT (abort only retracts a WAITER).
//    The adapter therefore never hands the caller's signal to the platform: it arms an
//    INNER controller that mirrors the outer abort only while ungranted, and disarms at
//    grant. (S4-3's contended cancel() DOES abort post-grant — unconditionally, before its
//    grant-safe hand-back — so the disarm is load-bearing, not defensive.)
//  · SIGNAL+STEAL NEVER COMBINED: the platform throws NotSupportedError on the combination;
//    the sealed consumers never produce it (hold = steal-only, watch = signal-only) and the
//    adapter keeps the exclusion structural (steal wins, signal ignored — matching the twin
//    where a steal request never consults the signal).
//  · LOST = the platform force-releasing US (another context stole the name): the request
//    promise rejects AFTER grant → fence `lost`. A clean release() resolves the hold latch
//    and never fires lost (same as the twin — lost is theft, not release).
//
// AMBIENT-PURE BY INJECTION: the LockManager arrives as BlockingLocksEnv (navigator.locks
// satisfies it structurally); node witnesses drive a spec-shaped fake.

import type { TombstoneHost, TombstoneLease, TombstoneHostOptions } from './hub-presence.ts';

/** The injected LockManager subset for the blocking flavor. The callback's returned promise
 *  keeps the lock held until it settles; the request promise rejects on abort (pre-grant)
 *  and on steal-eviction (post-grant). */
export interface BlockingLocksEnv {
  request(
    name: string,
    options: { mode: 'exclusive'; signal?: AbortSignal; steal?: boolean; ifAvailable?: boolean },
    callback: (lock: unknown) => Promise<unknown>,
  ): Promise<unknown>;
}

export function createWebTombstoneHost(env: BlockingLocksEnv): TombstoneHost {
  return {
    tryAcquire(name: string): Promise<TombstoneLease | null> {
      // navigator.locks ifAvailable (the weblocks-writer-lock pattern): the callback receives
      // null when the name is held elsewhere — the twin's null, never enqueued, never stolen.
      return new Promise<TombstoneLease | null>((resolveAcquire) => {
        let releaseHeld: () => void = () => {};
        let fenceLost: () => void = () => {};
        const lost = new Promise<void>((r) => { fenceLost = r; });
        let perdu = false;                             // [RV8] F4 : la perte, LUE SYNCHRONEMENT (le jumeau de weblocks-writer-lock)
        const marquerPerdu = (): void => { perdu = true; fenceLost(); };
        let granted = false;
        void env.request(name, { mode: 'exclusive', ifAvailable: true }, (lock) => {
          if (lock === null || lock === undefined) {
            resolveAcquire(null);
            return Promise.resolve();
          }
          granted = true;
          const held = new Promise<void>((r) => { releaseHeld = r; });
          resolveAcquire({ lost, isLost: () => perdu, release: () => releaseHeld() });
          return held;
        }).catch(() => {
          if (!granted) resolveAcquire(null);
          else marquerPerdu();                            // force-released post-grant = STOLEN
        });
      });
    },
    waitAcquire(name: string, opts?: TombstoneHostOptions): Promise<TombstoneLease | null> {
      const steal = opts?.steal === true;
      const signal = steal ? undefined : opts?.signal;   // exclusion structural (twin law)
      if (signal?.aborted) return Promise.resolve(null); // SIGNAL-FIRST, platform untouched
      return new Promise<TombstoneLease | null>((resolveAcquire) => {
        let releaseHeld: () => void = () => {};
        let fenceLost: () => void = () => {};
        const lost = new Promise<void>((r) => { fenceLost = r; });
        let perdu = false;                             // [RV8] F4 : la perte, LUE SYNCHRONEMENT (le jumeau de weblocks-writer-lock)
        const marquerPerdu = (): void => { perdu = true; fenceLost(); };
        let granted = false;
        const options: { mode: 'exclusive'; signal?: AbortSignal; steal?: boolean } = { mode: 'exclusive' };
        let disarm: () => void = () => {};
        if (steal) {
          options.steal = true;
        } else if (signal !== undefined) {
          // inner mirror: aborts the platform request only while UNGRANTED — a post-grant
          // outer abort must be a no-op (twin contract), not a platform release.
          const inner = new AbortController();
          const onAbort = (): void => { if (!granted) inner.abort(); };
          signal.addEventListener('abort', onAbort, { once: true });
          disarm = () => signal.removeEventListener('abort', onAbort);
          options.signal = inner.signal;
        }
        void env.request(name, options, (lock) => {
          void lock;
          granted = true;
          disarm();                                    // grant disarms the mirror — abort is moot
          const held = new Promise<void>((r) => { releaseHeld = r; });
          resolveAcquire({ lost, isLost: () => perdu, release: () => releaseHeld() });
          return held;
        }).catch(() => {
          disarm();
          if (!granted) resolveAcquire(null);          // retracted while queued → the twin's null
          else marquerPerdu();                            // force-released post-grant = STOLEN
        });
      });
    },
  };
}
