// src/layout/hub-presence.ts — P7 S3: the §13bis presence net (b) — per-window tombstone locks.
//
// Transport close (net (a), hub-transport) sees MOST deaths; this is the UNIVERSAL net: each
// window holds the Web Lock `wos-win:<ctxId>` for its whole life, and the hub poses a WAITER
// on it. Being GRANTED the lock IS the death signal — even on a crash that never fired close
// (the ZooKeeper ephemeral-node pattern, §13bis « la libération à la mort EST le signal »).
// ZERO normative heartbeat: nothing here ticks, ever.
//
// Contract decisions this module pins:
//  · THE SEAM MIRRORS navigator.locks, minimally. waitAcquire is a BLOCKING exclusive request
//    (resolves when granted), abortable via AbortSignal (resolves null), with steal (fences
//    the current holder — its lease.lost resolves; the stolen party treats it as resignation,
//    §13bis leader). The db-writer try-acquire seam stays untouched — different verb, and the
//    real browser adapter implements both over navigator.locks.request at assembly.
//  · HOLD = STEAL-ACQUIRE. A window claiming `wos-win:<ctxId>` owns that identity by minting;
//    an existing holder can only be a STALE claimant of the same ctxId (crash artefact, or a
//    twin-bug) — the live window steals its own name and holding never blocks.
//  · WATCH IS ABORTABLE AND GRANT-SAFE. cancel() before grant retracts the waiter (no phantom
//    onDeath); a grant RACING cancel releases the lock silently — the §13bis idempotence:
//    close-first-then-tombstone and tombstone-first-then-close both converge on ONE detach.
//  · A GRANTED WATCH RELEASES IMMEDIATELY. The hub must never retain a dead window's name —
//    a rebirth of the ctxId re-claims it without contention.
//  · MECHANISM, NOT POLICY: no reconnect, no roster, no leader logic here. hub-core folds the
//    roster; the leader slice reuses this seam (waitAcquire + steal + lost).

// ── The Web-Locks seam (blocking flavor) ────────────────────────────────────────────────────────

export interface TombstoneLease {
  /** resolves when the lock is LOST (stolen) — the §13bis eviction-as-resignation signal. */
  readonly lost: Promise<void>;
  /** [RV8] F4 — la MÊME vérité SYNCHRONE que `WriterLease.isLost()`, et pour la même raison :
   *  ce lease est passé TEL QUEL à `adoptDbWriter` (hub-worker-main : la promotion S3ter),
   *  qui le consulte DANS la transaction d'acquisition du store. `lost.then(cb)` met `cb`
   *  dans la file de microtâches — trop tard pour un veto qui doit se prononcer à l'instant
   *  de commettre. Un drapeau posé dans le MÊME job que le signal ne peut pas être doublé. */
  isLost(): boolean;
  /** release at DISPOSE or document death ONLY — §13 S4-3 INVARIANT (h): NEVER wire this to
   *  pagehide/freeze. A bfcached page that released would be detached ALIVE (its pageshow
   *  postMessage lands on a port hub-core silently drops — a perfect zombie) and a true
   *  twin's contended waiter would be granted WRONGLY. The S4-5 clean goodbye is a FRAME,
   *  not a release. Idempotent. */
  release(): void;
}

export interface TombstoneHostOptions {
  /** abort the pending request — waitAcquire resolves null. Ignored once granted. */
  readonly signal?: AbortSignal;
  /** evict the current holder (its lease.lost resolves) and take the lock now. */
  readonly steal?: boolean;
}

/** The blocking Web-Locks seam: resolves when GRANTED (or null when aborted first). */
export interface TombstoneHost {
  waitAcquire(name: string, opts?: TombstoneHostOptions): Promise<TombstoneLease | null>;
  /** §13 S4-3 — NON-BLOCKING probe-acquire (navigator.locks ifAvailable): the lease when the
   *  name is FREE, null when HELD — never enqueued, never stealing. THE LAW it serves: every
   *  PERSISTED-ctxId path acquires through this (design S4-3 (S3)) — holdWindowTombstone's
   *  steal is only sound because root ctxIds are fresh per boot; a steal on a persisted
   *  identity would evict a LIVING original (measured on the twin: the hub's death-waiter
   *  stays queued, the original's net (b) is disarmed for life, and the phantom detach fires
   *  at the THIEF's death). The platform forbids combining ifAvailable with steal or signal,
   *  hence the bare signature. */
  tryAcquire(name: string): Promise<TombstoneLease | null>;
}

export const WIN_TOMBSTONE_PREFIX = 'wos-win:';
export const winTombstoneName = (ctxId: string): string => WIN_TOMBSTONE_PREFIX + ctxId;

// ── Window side: hold for life ──────────────────────────────────────────────────────────────────

/** Claim this window's tombstone and hold it until release() (dispose) or context death —
 *  NEVER released on pagehide/freeze (S4-3 invariant (h): bfcache must keep the hold).
 *  Steal-acquire: never blocks — a pre-existing holder is a stale claimant of OUR identity.
 *
 *  ASSEMBLY LAW (load-bearing): await this BEFORE the client connects. Grant-is-death has no
 *  « not yet claimed » state — the hub's waiter on a FREE tombstone resolves at once, so a
 *  hello that outruns its hold reads as an already-dead window (phantom detach). Hold-then-
 *  hello makes the free case unambiguous: held → died → released. Local program order + the
 *  FIFO wire enforce it deterministically; the headed anchor wires it this way. */
export function holdWindowTombstone(host: TombstoneHost, ctxId: string): Promise<TombstoneLease | null> {
  return host.waitAcquire(winTombstoneName(ctxId), { steal: true });
}

// ── Hub side: the waiter ────────────────────────────────────────────────────────────────────────

export interface TombstoneWatch {
  /** retract the waiter (transport close won the race). Idempotent; a grant racing the
   *  cancel is released silently — onDeath never fires after cancel(). */
  cancel(): void;
}

/** Pose the death-waiter on a window's tombstone: granted ⇒ the window died ⇒ release the
 *  lock at once and fire onDeath (exactly once, never after cancel). */
export function watchWindowTombstone(host: TombstoneHost, ctxId: string, onDeath: () => void): TombstoneWatch {
  const ctl = new AbortController();
  let cancelled = false;
  void host.waitAcquire(winTombstoneName(ctxId), { signal: ctl.signal }).then((lease) => {
    if (lease === null) return;                      // aborted before grant
    lease.release();                                 // never retain a dead window's name
    if (!cancelled) onDeath();
  });
  return {
    cancel() {
      cancelled = true;
      ctl.abort();
    },
  };
}

/** Bind a host to hub-core's TombstoneWatcher seam (structural — no import either way). */
export function createTombstoneWatcher(host: TombstoneHost): { watch(ctxId: string, onDeath: () => void): TombstoneWatch } {
  return { watch: (ctxId, onDeath) => watchWindowTombstone(host, ctxId, onDeath) };
}

// ── In-memory twin (tests — same grant order as navigator.locks: FIFO per name) ─────────────────

interface MemHolder { lease: TombstoneLease; fenceLost: () => void; }
interface MemWaiter { grant: (l: TombstoneLease | null) => void; steal: boolean; signal?: AbortSignal; }

/** In-memory TombstoneHost: exclusive per name, FIFO waiters, abort retracts, steal fences the
 *  holder and jumps the queue. release() is ALSO the crash twin — real Web Locks auto-release
 *  on context death, so « the holder released » and « the holder died » are one signal here. */
export function createMemoryTombstoneHost(): TombstoneHost {
  const holders = new Map<string, MemHolder>();
  const queues = new Map<string, MemWaiter[]>();

  const grantTo = (name: string, w: MemWaiter): void => {
    let fenceLost: () => void = () => {};
    const lost = new Promise<void>((r) => { fenceLost = r; });
    let perdu = false;                                 // [RV8] la vérité SYNCHRONE de la perte
    const marquerPerdu = (): void => { perdu = true; fenceLost(); };
    let released = false;
    const lease: TombstoneLease = {
      lost,
      isLost: () => perdu,
      release: () => {
        if (released) return;
        released = true;
        if (holders.get(name)?.lease === lease) {
          holders.delete(name);
          pump(name);
        }
      },
    };
    holders.set(name, { lease, fenceLost: marquerPerdu });   // [RV8] le vol marque le drapeau SYNCHRONE avant de résoudre `lost`
    w.grant(lease);
  };

  const pump = (name: string): void => {
    const q = queues.get(name);
    if (q === undefined) return;
    while (q.length > 0 && !holders.has(name)) {
      const w = q.shift()!;
      if (w.signal?.aborted) continue;               // retracted while queued
      grantTo(name, w);
    }
    if (q.length === 0) queues.delete(name);
  };

  return {
    tryAcquire(name) {
      // FIDELITY LAW: a try NEVER enqueues (no push into queues) and NEVER steals — free ⇒
      // grant now, held ⇒ null now. Same grant plumbing as waitAcquire (grantTo), so the
      // lost/release semantics of a tried lease are identical to a waited one.
      if (holders.has(name)) return Promise.resolve(null);
      return new Promise((resolve) => grantTo(name, { grant: resolve, steal: false }));
    },
    waitAcquire(name, opts) {
      return new Promise((resolve) => {
        const w: MemWaiter = { grant: resolve, steal: opts?.steal === true, signal: opts?.signal };
        if (w.steal) {
          const h = holders.get(name);
          if (h !== undefined) { holders.delete(name); h.fenceLost(); }
          grantTo(name, w);                          // steal jumps every queue
          return;
        }
        // SIGNAL-FIRST like navigator.locks (seal presence-p5 LOW): a pre-aborted request
        // refuses even on a FREE name — granting it would install an aborted holder that
        // wedges the name forever (the abort-heavy leader slice would false-green on it).
        if (w.signal?.aborted) { resolve(null); return; }
        if (!holders.has(name)) { grantTo(name, w); return; }
        let q = queues.get(name);
        if (q === undefined) { q = []; queues.set(name, q); }
        q.push(w);
        w.signal?.addEventListener('abort', () => {
          const i = q.indexOf(w);
          if (i >= 0) q.splice(i, 1);
          resolve(null);
        }, { once: true });
      });
    },
  };
}
