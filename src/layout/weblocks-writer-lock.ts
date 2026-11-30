// src/layout/weblocks-writer-lock.ts — WriterLockHost over navigator.locks (palier 2b · T-C).
//
// The browser glue behind db-writer's injected WriterLockHost seam; createMemoryLockHost is
// the executable spec. AMBIENT-PURE BY INJECTION: the LockManager arrives as an injected
// `LocksEnv` (the T-E page entry passes navigator.locks).
//
// Semantics mapped onto the seam:
//  · acquire = NON-BLOCKING (`ifAvailable: true`): the callback fires with `null` when another
//    context holds the lock → we resolve `null` (stay a READER); with a lock handle → we
//    resolve a WriterLease and HOLD (return a promise that settles only on release()).
//  · LOST = our OWN release, **OR the platform force-releasing US** — [R42] F2: the request
//    promise REJECTS after grant when another context steals the name (`steal: true`) or the
//    agent evicts the lock, and this adapter USED TO SWALLOW that rejection: `lost` never
//    fired, `writer.fenced()` stayed false, and a writer that no longer owns the disk kept
//    appending/compacting (measured on the same fake LockManager where the tombstone twin
//    fences: appendLog + writeMeta + writeSnapshot + truncateLog all accepted post-eviction).
//    The whole §13bis fencing discipline — this module's three [R41] glued guards included —
//    is only reachable through this signal: unfired, it is DEAD CODE on the platform and the
//    executable spec (createMemoryLockHost.steal) tests a path the shipped adapter cannot
//    take. The twin `weblocks-tombstone-lock` states and implements the same law (« LOST =
//    the platform force-releasing US … fence `lost` »); the two adapters now answer alike.
//    Cross-tab fencing ALSO works by exclusion (a second tab's acquire returns null until we
//    release/die); v1 election is boot-time (§13bis live cross-tab hand-off is a later
//    palier) — but the signal must be TRUE before that palier arms it, not after.

import type { WriterLockHost, WriterLease } from './db-writer.ts';

/** The injected LockManager subset: navigator.locks satisfies it structurally. The callback's
 *  returned promise keeps the lock held until it settles. `lock === null` ⇒ unavailable. */
export interface LocksEnv {
  request(
    name: string,
    options: { mode: 'exclusive' | 'shared'; ifAvailable: boolean },
    callback: (lock: unknown) => Promise<unknown>,
  ): Promise<unknown>;
}

export function createWebLocksHost(env: LocksEnv): WriterLockHost {
  return {
    acquire(name: string): Promise<WriterLease | null> {
      return new Promise<WriterLease | null>((resolveAcquire) => {
        let releaseHeld: () => void = () => {};
        let resolveLost: () => void = () => {};
        const lost = new Promise<void>((r) => { resolveLost = r; });
        // [RV8] F4 : la perte, LISIBLE SYNCHRONEMENT. `lost` est une promesse NEUVE résolue
        // depuis le `.catch()` ci-dessous — donc à DEUX sauts de promesse du signal
        // plateforme, quand le tracker `stolen` d'un acquéreur en est à UN. Mesuré : le
        // check d'acquisition ne tirait à AUCUNE profondeur d'attente (0→10) contre cet
        // adaptateur, alors qu'il tirait contre le host mémoire (signal synchrone). Un
        // drapeau posé dans le MÊME job que le signal est la seule vérité qu'une
        // transaction de store puisse consulter (voir `acquireEpoch(…, stillAuthorized)`).
        let perdu = false;
        const marquerPerdu = (): void => { perdu = true; resolveLost(); };
        let settled = false;
        let granted = false;                           // [R42] F2 : GRANTED, pas « settled » — un rejet POST-grant est un vol, pas une erreur de requête
        env.request(name, { mode: 'exclusive', ifAvailable: true }, (lock) => {
          if (lock === null || lock === undefined) {   // held elsewhere → reader
            settled = true;
            resolveAcquire(null);
            return Promise.resolve();
          }
          const held = new Promise<void>((r) => { releaseHeld = r; });
          settled = true;
          granted = true;
          resolveAcquire({
            lost,
            isLost: () => perdu,
            release: () => { marquerPerdu(); releaseHeld(); },  // frees the lock + fires fencing
          });
          return held;                                 // hold until release()
        }).catch(() => {
          // [R42] F2 : la MÊME loi que le jumeau tombstone. AVANT le grant, un rejet est une
          // requête morte ⇒ lecteur (comportement antérieur, intact). APRÈS le grant, c'est
          // la plateforme qui nous a ÉVINCÉS ⇒ FENCE — sans quoi la clôture de db-writer ne
          // s'arme jamais en vrai navigateur et un writer évincé continue d'écrire.
          if (granted) { marquerPerdu(); releaseHeld(); return; }
          if (!settled) { settled = true; resolveAcquire(null); }
        });
      });
    },
  };
}
