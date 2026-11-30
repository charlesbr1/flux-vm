// src/layout/hub-leader.ts — P7 S3: the §13bis window-leader election over Web Locks.
//
// ONE window per origin carries the document-scoped singletons (Window-Management placement,
// badge, alarm relay). The lock IS the election: granted = elected, held = reigning, released
// (or auto-released at death) = the next candidate reigns. ZooKeeper leader-latch over the
// same blocking seam presence hardened (waitAcquire signal-first / steal / lost).
//
// Contract decisions this module pins:
//  · MECHANISM, NOT POLICY. No DOM listeners here. The assembly wires Page Lifecycle to the
//    verbs: visibilitychange(hidden, while pending) → recandidate() — abort + re-request puts
//    this window at the queue BACK, so visible candidates drift to the front (the §13bis
//    « préfère une fenêtre visible ») ; freeze → resign() ; resume → candidate().
//  · ZERO timers, ZERO heartbeat. The §13bis « steal après k signaux manqués » counts WORK
//    the caller observed going unanswered (an alarm relay never acked, a placement request
//    ignored) — reportMissed(accused?) is that count's intake; at k, the candidate STEALS.
//    THE COUNT IS SCOPED TO THE ACCUSED (seal leader-p1): pass the reigning leader's key
//    (ctxId) and a key CHANGE restarts the count at 1 — k misses must indict ONE leader, so
//    grievances banked against a dead reign can never depose its fresh successor. Unkeyed
//    reports fall back to coarse total-tallying (documented, weaker). The stolen party's
//    lease.lost fires → onDeposed — eviction-as-resignation: it does NOT re-enter the race
//    by itself (no steal war); policy decides when to candidate() again.
//  · EPOCH-GUARDED GRANTS. retract() — reached by pending-resign, dispose, recandidate and
//    the steal fire — bumps an epoch (a reigning resign has no in-flight grant to guard;
//    its stale lost is identity-guarded instead); a grant landing from a superseded epoch
//    releases silently and fires NOTHING (the cancel-racing-grant pattern the presence
//    watch sealed, generalized to repeated cycles).
//  · REPORTMISSED IS CANDIDATE-ONLY. A leader never steals from itself; a bystander (never
//    candidate()d) has no standing — both are silent no-ops.

import type { TombstoneHost, TombstoneLease } from './hub-presence.ts';

export const WOS_LEADER_NAME = 'wos-leader';
export const DEFAULT_STEAL_AFTER = 3;

export interface LeaderElectOptions {
  readonly host: TombstoneHost;
  /** override only in tests. */
  readonly name?: string;
  /** missed-signal count that triggers the hard takeover (§13bis k). */
  readonly stealAfter?: number;
  /** elected — mount the document-scoped singletons. */
  readonly onElected: () => void;
  /** reign over — resigned, frozen, stolen-from, or disposed while leader. Unmount. */
  readonly onDeposed: () => void;
}

export interface LeaderElect {
  /** enter the race (idempotent while pending or reigning). */
  candidate(): void;
  /** pending-only: abort + re-request → queue BACK (the visible-preference verb). */
  recandidate(): void;
  /** leader: release the lock (freeze handler); pending: retract. Fires onDeposed if reigning. */
  resign(): void;
  /** a leader-directed signal went unanswered (caller-observed). At k, a PENDING candidate
   *  steals. `accused` scopes the count to ONE reign (pass the leader's ctxId — a change
   *  restarts at 1); omitted = coarse total-tallying across reigns (weaker, documented). */
  reportMissed(accused?: string): void;
  isLeader(): boolean;
  /** terminal: retract/release, no callbacks ever after. */
  dispose(): void;
}

export function createLeaderElect(opts: LeaderElectOptions): LeaderElect {
  const name = opts.name ?? WOS_LEADER_NAME;
  const stealAfter = opts.stealAfter ?? DEFAULT_STEAL_AFTER;

  let epoch = 0;                                     // bumps invalidate in-flight grants
  let pending = false;                               // a request is queued (not yet granted)
  let lease: TombstoneLease | null = null;           // reigning iff non-null
  let missed = 0;
  let accused: string | undefined;                   // whose reign the missed count indicts
  let disposed = false;
  let ctl: AbortController | null = null;

  const reign = (l: TombstoneLease): void => {
    lease = l;
    pending = false;
    missed = 0;                                      // a fresh reign starts clean
    accused = undefined;
    const myLease = l;
    void l.lost.then(() => {
      // identity-guarded: a stale lost (an old reign's lease) must not depose the new one
      if (disposed || lease !== myLease) return;
      lease = null;
      opts.onDeposed();                              // eviction-as-resignation — no auto re-race
    });
    opts.onElected();
  };

  const request = (steal: boolean): void => {
    const myEpoch = epoch;
    pending = true;
    const myCtl = new AbortController();
    ctl = myCtl;
    void opts.host.waitAcquire(name, steal ? { steal: true } : { signal: myCtl.signal }).then((l) => {
      if (l === null) return;                        // retracted (epoch already bumped by the aborter)
      if (disposed || epoch !== myEpoch) { l.release(); return; }   // superseded grant — silence
      reign(l);
    });
  };

  const retract = (): void => {
    epoch += 1;
    pending = false;
    if (ctl !== null) { ctl.abort(); ctl = null; }
  };

  return {
    candidate() {
      if (disposed || pending || lease !== null) return;
      request(false);
    },
    recandidate() {
      if (disposed || !pending || lease !== null) return;
      retract();                                     // abort the queued request…
      request(false);                                // …and rejoin at the BACK of the queue
    },
    resign() {
      if (disposed) return;
      if (lease !== null) {
        const l = lease;
        lease = null;
        l.release();                                 // the next candidate reigns
        opts.onDeposed();
        return;
      }
      if (pending) retract();
    },
    reportMissed(who) {
      if (disposed || lease !== null || !pending) return;   // candidate-only standing
      if (who !== accused) {
        // a NEW accused (leader changed under this pending candidate): grievances against
        // the previous reign never indict this one — the count restarts at this report
        accused = who;
        missed = 1;
      } else {
        missed += 1;
      }
      if (missed < stealAfter) return;
      missed = 0;
      accused = undefined;
      retract();                                     // drop the polite request…
      request(true);                                 // …hard takeover (the wedged holder sees lost)
    },
    isLeader: () => lease !== null,
    dispose() {
      if (disposed) return;
      disposed = true;
      const l = lease;
      lease = null;
      retract();
      if (l !== null) l.release();                   // silent — no onDeposed after dispose
    },
  };
}
