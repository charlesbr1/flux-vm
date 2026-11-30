// src/layout/hub-client.ts — P7 S2: the per-window optimistic client (§13bis).
//
// The window-side twin of hub-core: keeps a CANONICAL copy folded from the hub's totally-
// ordered commit stream, an OPTIMISTIC view the renderer consumes, and the §13bis in-flight
// ring. Transport-agnostic (a send function + handleMessage), zero DOM; S3 wires the real
// SharedWorker port and substitutes this under BootedLayout.model.
//
// Contract decisions this module pins:
//  · ONE INVARIANT: optimistic ≡ fold(canonical, pending-in-seq-order) — canonical itself is
//    welcome.state + the commit stream folded in rev order, bit-identical to the hub by
//    reducer purity. Never a third truth.
//  · THE ACK IS O(1) AND IDENTITY-STABLE. My ack (the commit echoing {srcCtxId, seq}) is by
//    FIFO the head of the pending queue and its fold basis IS my canonical at that stream
//    position, so by associativity fold(apply(canonical, head), rest) === current optimistic:
//    the boundary moves, the state reference does NOT, no onChange fires — a solo session
//    never recomputes and never re-renders on ack.
//  · COMMUTATION FAST-PATH IS A FIELD-LEVEL WHITELIST, not scope disjointness alone (the naive
//    predicate is WRONG twice: set-focused writes a SHARED field under a pane-local scope, and
//    creations APPEND to shared arrays so fold order changes array order). A foreign commit
//    applies directly onto the optimistic view iff its kind only writes fields OF ITS OWN
//    pane's record/placement (COMMUTE_KINDS) AND every pending command is non-structural with
//    a disjoint pane-set. Everything else takes the full rebase.
//  · THE PENDING FOLD IS THROW-TOLERANT. The sealed rebase() re-throws non-refusal errors,
//    but a pending command can LEGITIMATELY throw on replay after a foreign structural change
//    (a sash whose branchPath now walks through a leaf — the hub's own door precedent): here
//    refused OR thrown ⇒ dropped locally (hidden from the optimistic view, ANIMATED away);
//    the hub's verdict stays authoritative. Corollary (by the whitelist): a locally-dropped
//    command's verdict is always a reject — the ack-side branch is defense-in-depth for
//    whitelist evolution, not a reachable path.
//  · VERDICTS ARE FIFO. The hub processes one port in order and answers every submit with
//    exactly one commit-echo or reject, so verdicts consume the pending queue head; a seq
//    mismatch means transport corruption → a 'desync' event (S3 reconnects), never a guess.
//  · THE RING IS TWO QUEUES: pending (submitted, no verdict — replayed over canonical) and
//    acked-not-durable (§13bis: retained until durable ≥ rev, NOT replayed — they are in
//    canonical already). Purge is head-advance only; regression re-pends BOTH segments in
//    original order under FRESH seqs (re-submission is ordinary submits — hub-protocol).
//    Duplicate convergence is by construction: minted ids make structural replays refuse
//    (dropped on reject), positional replays are idempotent by value (§12bis).
//  · OFFLINE-FIRST. dispatch() applies locally and queues; the connection is a durability
//    optimization, never a gate on interaction. welcome DRIVES the flush: every pending entry
//    is (re)sent under fresh seqs on every welcome — one path serves first-connect flush,
//    normal reconnect, and regression alike.
//  · ZERO ENTROPY, gesture-rate zeros: no Date/random/timers; queues are head-indexed arrays
//    (no splice; compaction amortized); the only per-dispatch allocation is the retained
//    entry itself; notify payloads reuse the command's own scope arrays.

import type { LayoutCommand, LayoutState } from './layout-store.ts';
import { tryApplyCommand } from './layout-store.ts';
import type { ClientHello, ClientMsg, HubCommit, HubMsg, HubReject, HubWelcome, RosterEntry } from './hub-protocol.ts';
import { HUB_PROTOCOL_VERSION, isCommandShaped, isDurableRev, isHubRoster, isLayoutStateShaped } from './hub-protocol.ts';

// ── Events out ────────────────────────────────────────────────────────────────────────────────

/** the render contract: what changed and how the view should take it. */
export interface HubClientChange {
  readonly state: LayoutState;
  /** true ⇒ full layout pass; false ⇒ only scopePaneIds' panes changed. */
  readonly structural: boolean;
  readonly scopePaneIds: readonly string[] | null;
  /** commands the rebase dropped or the hub rejected — their effects just vanished. */
  readonly droppedCmds: readonly LayoutCommand[];
  /** true ⇒ the view must SETTLE to the new state (never teleport — §13bis). */
  readonly animate: boolean;
}

export type HubClientEvent =
  | { readonly type: 'stale-build'; readonly hubBuildSeq: number }
  | { readonly type: 'needs-reconnect' }
  | { readonly type: 'reject'; readonly seq: number; readonly reason: string }
  | { readonly type: 'desync'; readonly detail: string }
  /** §13bis authoritative roster (S3 rider) — ephemeral display data, door-validated. */
  | { readonly type: 'roster'; readonly wins: readonly RosterEntry[]; readonly leader: string | null };

export interface HubClientOptions {
  readonly ctxId: string;
  readonly buildSeq: number;
  readonly buildId: string;
  /** the pre-welcome base (offline-first) — the same migration seam the hub boots from. */
  readonly initial: () => LayoutState;
  readonly onChange: (change: HubClientChange) => void;
  readonly onEvent?: (ev: HubClientEvent) => void;
  /** initial §13bis visibility (document.visibilityState at assembly). Default true. */
  readonly visible?: boolean;
}

export interface HubClient {
  /** local-first: applies over the optimistic view, queues, submits when connected. */
  dispatch(cmd: LayoutCommand): { applied: boolean; reason?: string };
  /** THE single intake for hub→client messages (structural drop on garbage — never throws). */
  handleMessage(msg: unknown): void;
  /** transport up: sends hello; the welcome answer drives the pending flush. */
  connect(send: (msg: ClientMsg) => void): void;
  /** transport down (port closed/dead) — the ring is retained for the next connect. */
  disconnected(): void;
  /** §13bis presence: publish a visibility flip (visibilitychange at assembly). Local echo is
   *  immediate; the hub folds it into the roster it rebroadcasts. */
  setVisible(v: boolean): void;
  /** S4-1 : la fenêtre ÉLUE s'annonce (frame leader-claim) — latch reconnect-safe : le
   *  claim est ré-émis à chaque welcome tant que resignLeader() n'a pas déposé. Offline :
   *  le latch attend le prochain welcome (aucune frame perdue). */
  claimLeader(): void;
  /** dépose le latch — AUCUNE frame (le successeur claimera ; le detach efface de toute
   *  façon). Idempotent. */
  resignLeader(): void;
  /** the OPTIMISTIC view (what renders). */
  state(): LayoutState;
  canonicalRev(): number;
  durableRev(): number;
  pendingCount(): number;
  /** acked-not-durable retention (§13bis ring introspection — S3 badge, tests). */
  retainedCount(): number;
  staleBuild(): boolean;
  /** rebases taken (introspection: the fast-path proof counter — deterministic). */
  rebaseCount(): number;
  dispose(): void;
}

// ── Internals ─────────────────────────────────────────────────────────────────────────────────

interface PendingEntry {
  seq: number;
  readonly cmd: LayoutCommand;
  /** the last fold refused/threw on this entry — hidden from the optimistic view. */
  droppedLocally: boolean;
}
interface AckedEntry { readonly cmd: LayoutCommand; readonly rev: number; }

/** foreign commits that may apply DIRECTLY onto the optimistic view: kinds that only write
 *  fields of their own pane's record/placement (no shared fields, no array inserts/removals,
 *  no tree edits). set-focused/set-maximized write SHARED fields; creations append. */
const COMMUTE_KINDS: ReadonlySet<string> = new Set([
  'move-float', 'set-float-z', 'pin-float', 'update-spatial', 'set-pane-meta',
]);

const EMPTY_CMDS: readonly LayoutCommand[] = Object.freeze([]);

const isObjMsg = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;

export function createHubClient(opts: HubClientOptions): HubClient {
  const { ctxId, buildSeq, onChange, onEvent } = opts;
  let visible = opts.visible ?? true;                // §13bis presence truth (published on diff)
  let leading = false;                              // S4-1 : je suis le leader annoncé (latch reconnect-safe)

  let canonical = opts.initial();
  let canonicalRev = 0;
  let optimistic = canonical;
  let lastSeen = 0;                                  // max hub rev ever seen (hello.lastSeenRev)
  let lastLine = -1;                                 // §13bis line epoch last hydrated from. -1 = NEVER hydrated (first welcome is never a regression) — 0 is a LEGIT served line (ephemeral, meta-less store), so the sentinel must live OUTSIDE the served domain (≥0), seal s3bis-p2
  let durable = 0;
  let stale = false;
  let disposed = false;
  let send: ((msg: ClientMsg) => void) | null = null;
  let welcomed = false;                              // hydrated on THIS port (seal p1 HIGH): until
                                                     // the welcome lands, its flush is the SOLE
                                                     // submitter — an eager submit would get its
                                                     // seq re-stamped by that same flush and the
                                                     // live ack would desync against the new head
  let seqCounter = 1;
  let rebases = 0;

  // two head-indexed queues (no splice; compaction amortized past the halfway mark)
  let pending: PendingEntry[] = [];
  let pendingHead = 0;
  let acked: AckedEntry[] = [];
  let ackedHead = 0;

  const pendingLive = (): PendingEntry[] => {
    if (pendingHead > 32 && pendingHead * 2 > pending.length) { pending = pending.slice(pendingHead); pendingHead = 0; }
    return pending;
  };
  const compactAcked = (): void => {
    if (ackedHead > 32 && ackedHead * 2 > acked.length) { acked = acked.slice(ackedHead); ackedHead = 0; }
  };

  const emit = (ev: HubClientEvent): void => { onEvent?.(ev); };

  const notify = (structural: boolean, scopePaneIds: readonly string[] | null, droppedCmds: readonly LayoutCommand[], animate: boolean): void => {
    if (disposed) return;
    onChange({ state: optimistic, structural, scopePaneIds, droppedCmds, animate });
  };

  /** the throw-tolerant fold: optimistic = fold(canonical, pending), marking local drops.
   *  Returns the commands NEWLY dropped by this pass (for the animate contract). */
  const foldPending = (): readonly LayoutCommand[] => {
    let s = canonical;
    let newlyDropped: LayoutCommand[] | null = null;
    for (let i = pendingHead; i < pending.length; i++) {
      const entry = pending[i];
      let applied = false;
      try {
        const r = tryApplyCommand(s, entry.cmd);
        applied = r.applied;
        if (r.applied) s = r.state;
      } catch { applied = false; }                   // a stale replay throwing is §13bis routine
      if (!applied && !entry.droppedLocally) (newlyDropped ??= []).push(entry.cmd);
      entry.droppedLocally = !applied;
    }
    optimistic = s;
    return newlyDropped ?? EMPTY_CMDS;
  };

  const desync = (detail: string): void => {
    // NULL FIRST — before the emits (seal S4-3 p4 HIGH, measured): the reconnection policy
    // re-wires SYNCHRONOUSLY from the needs-reconnect emit (hub-window-boot), so a trailing
    // `send = null` erased the FRESH port's send — the window came back rostered, welcomed,
    // hydrated, and WRITE-DEAD for the rest of the session (submits buffered forever, zero
    // events, journal losing every local gesture). The superseded twin below always nulled
    // before anything else; this is the same discipline.
    send = null;                                     // stop submitting into the broken stream
    emit({ type: 'desync', detail });
    emit({ type: 'needs-reconnect' });
  };

  /** fold one authoritative commit into canonical — a refusal/throw here means my canonical
   *  diverged from the hub's fold basis (impossible under bit-identity) → desync. */
  const foldCanonical = (cmd: LayoutCommand): boolean => {
    try {
      const r = tryApplyCommand(canonical, cmd);
      if (!r.applied) { desync(`commit refused locally: ${r.reason ?? ''}`); return false; }
      canonical = r.state;
      return true;
    } catch (err) {
      desync(`commit threw locally: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  };

  const purgeAcked = (): void => {
    while (ackedHead < acked.length && acked[ackedHead].rev <= durable) ackedHead += 1;
    compactAcked();
  };

  const onWelcome = (msg: HubWelcome): void => {
    // a welcome while ALREADY hydrated is a protocol anomaly (a legit reconnect goes
    // through connect(), which resets `welcomed`) — processing it would re-stamp seqs and
    // re-adopt watermarks outside any handshake (seal p6 MED: the duplicated-welcome vector)
    if (welcomed) return;
    if (msg.buildSeq > buildSeq && !stale) { stale = true; emit({ type: 'stale-build', hubBuildSeq: msg.buildSeq }); }
    // §13bis S3bis: rev is meaningless ACROSS lines — a respawned hub that RACED PAST our
    // lastSeen on a NEW line (welcome.rev ≥ lastSeen) still lost our acked-not-durable tail;
    // the line compare is what sees it. First welcome (lastLine 0) is never a regression.
    const regression = (lastLine >= 0 && msg.line !== lastLine) || msg.rev < lastSeen;
    canonical = msg.state;
    canonicalRev = msg.rev;
    // hydration REDEFINES the current rev line (seal p11 LOW): after a reconciled
    // regression, keeping the dead line's top (which counted FOREIGN commits this client
    // never re-submits) would make every later loss-free reconnect look like a regression
    // — spurious full re-submission churn. Unconditional, AFTER the regression compare.
    lastSeen = msg.rev;
    lastLine = msg.line;
    durable = msg.durableRev;
    if (regression) {
      // re-pend the WHOLE retained ring (§13bis literal: « re-soumettent leurs commandes
      // retenues+non-ackées ») — seals p4+p7: across a respawn, a REV COMPARISON cannot
      // distinguish « my command survived in the snapshot » (same rev line) from « my
      // command is lost » (a DIVERGENT line: another window recovered first and repopulated
      // the low revs with ITS commands). Filtering by rev traded resurrection for SILENT
      // LOSS — the worse harm; both are cured by the same doctrine: never silent. So:
      // everything re-submits, structural dups refuse by minted id (dropped, animated),
      // and a superseded positional RE-ASSERTS VISIBLY (a broadcast commit every window
      // sees and can redo) instead of anything vanishing. Telling the two cases apart for
      // real needs a rev-line EPOCH in the welcome (Raft-term fencing) — an S3+ protocol
      // hardening, noted in the design doc.
      const repend: PendingEntry[] = [];
      for (let i = ackedHead; i < acked.length; i++) repend.push({ seq: 0, cmd: acked[i].cmd, droppedLocally: false });
      for (let i = pendingHead; i < pending.length; i++) repend.push(pending[i]);
      acked = []; ackedHead = 0;
      pending = repend; pendingHead = 0;
    } else {
      purgeAcked();
    }
    // welcome DRIVES the flush: (re)submit every pending entry under fresh seqs, in order
    for (let i = pendingHead; i < pending.length; i++) {
      const entry = pending[i];
      entry.seq = seqCounter++;
      send?.({ t: 'submit', seq: entry.seq, cmd: entry.cmd });
    }
    const dropped = foldPending();
    welcomed = true;                                 // eager submits are legal from here on
    // §13bis presence: the hub attach-defaulted us to visible:true — correct it when our
    // truth differs (covers reconnect too: every welcome re-runs this against a fresh default).
    if (!visible) send?.({ t: 'presence', visible: false });
    if (leading) send?.({ t: 'leader-claim' });      // S4-1 : le leader se ré-annonce à chaque welcome (reconnect/respawn-safe)
    notify(true, null, dropped, regression || dropped.length > 0);
  };

  const onCommit = (msg: HubCommit): void => {
    if (msg.rev !== canonicalRev + 1) { desync(`commit rev ${msg.rev} over canonical ${canonicalRev}`); return; }
    if (msg.srcCtxId === ctxId) {
      // MY ack — FIFO: it consumes the pending head, and its fold basis is exactly my
      // canonical at this stream position
      const head = pendingHead < pending.length ? pending[pendingHead] : null;
      if (head === null || head.seq !== msg.seq) { desync(`ack seq ${msg.seq} vs head ${head?.seq ?? 'none'}`); return; }
      if (!foldCanonical(msg.cmd)) return;
      canonicalRev = msg.rev;
      if (msg.rev > lastSeen) lastSeen = msg.rev;
      pendingHead += 1;
      pendingLive();
      acked.push({ cmd: msg.cmd, rev: msg.rev });
      if (head.droppedLocally) {
        // defense-in-depth: by the whitelist a locally-dropped entry always gets a REJECT
        // (fast-path commits never change applicability; every other commit rebases) — if
        // the whitelist ever grows wrong, this keeps the invariant true instead of silent
        const dropped = foldPending();
        notify(true, null, dropped, true);
        return;
      }
      // identity-stable O(1): optimistic already ≡ fold(apply(canonical, head), rest) — no
      // state change, no notify, zero render churn
      return;
    }
    // foreign commit
    if (!foldCanonical(msg.cmd)) return;
    canonicalRev = msg.rev;
    if (msg.rev > lastSeen) lastSeen = msg.rev;
    const scope = msg.cmd.scope;
    let fast = !scope.structural && COMMUTE_KINDS.has(msg.cmd.kind);
    if (fast) {
      // the disjointness keys on the pane the reducer ACTUALLY mutates (every whitelisted
      // kind carries paneId), not the self-declared scope.paneIds — a peer whose scope
      // contradicts its payload must not slip an overwrite past a pending on that pane
      // (seal p3 LOW); the notify below still reports scope.paneIds (0-alloc, honest peers
      // coincide).
      const foreignPane = (msg.cmd as { readonly paneId: string }).paneId;
      for (let i = pendingHead; i < pending.length && fast; i++) {
        const p = pending[i].cmd.scope;
        if (p.structural || p.paneIds.includes(foreignPane)) fast = false;
      }
    }
    if (fast) {
      try {
        const r = tryApplyCommand(optimistic, msg.cmd);
        if (r.applied) {
          optimistic = r.state;
          // report the pane the reducer ACTUALLY mutated, not the self-declared scope — a
          // lying frame must not stale the render of the real pane (seal p6 LOW); honest
          // peers coincide, and one 1-slot array per foreign gesture is the honest cost
          notify(false, [(msg.cmd as unknown as { readonly paneId: string }).paneId], EMPTY_CMDS, false);
          return;
        }
      } catch { /* fall through to the full rebase */ }
    }
    rebases += 1;
    const dropped = foldPending();
    notify(true, null, dropped, dropped.length > 0);
  };

  const onReject = (msg: HubReject): void => {
    const head = pendingHead < pending.length ? pending[pendingHead] : null;
    if (head === null || head.seq !== msg.seq) { desync(`reject seq ${msg.seq} vs head ${head?.seq ?? 'none'}`); return; }
    pendingHead += 1;
    pendingLive();
    emit({ type: 'reject', seq: msg.seq, reason: msg.reason });
    rebases += 1;
    const dropped = foldPending();                   // the head's effects vanish (if still shown)
    const gone = head.droppedLocally ? dropped : [head.cmd, ...dropped];
    notify(true, null, gone, true);
  };

  return {
    dispatch(cmd) {
      if (disposed) return { applied: false, reason: 'disposed' };
      let r: { state: LayoutState; applied: boolean; reason?: string };
      try {
        r = tryApplyCommand(optimistic, cmd);
      } catch (err) {
        return { applied: false, reason: `error: ${err instanceof Error ? err.message : String(err)}` };
      }
      if (!r.applied) return { applied: false, reason: r.reason ?? 'refused' };
      optimistic = r.state;
      const entry: PendingEntry = { seq: seqCounter++, cmd, droppedLocally: false };
      pending.push(entry);
      if (welcomed) send?.({ t: 'submit', seq: entry.seq, cmd });   // pre-welcome, the flush submits
      notify(cmd.scope.structural, cmd.scope.structural ? null : cmd.scope.paneIds, EMPTY_CMDS, false);
      return { applied: true };
    },

    handleMessage(msg) {
      if (disposed || !isObjMsg(msg)) return;
      const m = msg as unknown as HubMsg;            // routed by t; every branch re-checks its fields
      switch (m.t) {
        case 'welcome':
          // the FULL state door (seal p3 HIGH): a garbage welcome.state would BECOME the
          // canonical (and the render) — hydration is the one moment state crosses the wire.
          // The watermark pair must be COHERENT (seal p6 MED, the p5 attack through the
          // sister frame): an honest hub never emits durableRev > rev (nor negatives) — a
          // forged pair would over-purge and poison the §13bis ring's trust hypothesis.
          // [R40] F6 : le MÊME juge que le disque (isDurableRev — SAFE integer) : la porte
          // fil disait encore isInteger, la divergence exacte payée au R39 côté disque
          // ({rev:1e21} ⇒ rev+1===rev, un curseur client gelé).
          if (isLayoutStateShaped(m.state) && isDurableRev(m.rev) && isDurableRev(m.durableRev)
            && m.durableRev <= m.rev
            && isDurableRev(m.line)
            && isDurableRev(m.buildSeq)) onWelcome(m);   // stale-build compares AND re-emits it typed number (seal p9 LOW) ; [R41] F5 : même juge que rev/line — un buildSeq à 2^53 latchait stale à vie (by > buildSeq plus jamais vrai)
          return;
        case 'commit': {
          // [R41] F5 : le MÊME juge que la porte welcome durcie au R40 — la porte commit
          // disait encore isInteger. Mesuré (P8b) : welcome{rev: 2^53-1} passe la porte
          // durcie (SAFE), puis commit{rev: 2^53} passait ICI et rev+1===rev gelait le
          // curseur SANS desync (3 commits de plus acceptés au même rev, ring §13bis
          // empoisonné). Un gel silencieux est pire qu'un desync : le desync se répare.
          if (!isDurableRev(m.rev) || typeof m.srcCtxId !== 'string' || !isDurableRev(m.seq)) return;
          // the FULL command door (seals p2 MED + p3 HIGH): the sealed reducer's
          // exhaustiveness default passes an unknown kind THROUGH as state, so a foreign
          // commit must be shape-TRUE before it folds — a newer build's added kind (§13bis
          // version-skew: an old client keeps folding a newer hub's commits) or a forged
          // frame DROPS here; the rev gap turns into desync → needs-reconnect at the next
          // legit commit (the coherent recovery — never garbage rendered, never a dead pump;
          // the stale-build banner is already up in the skew case).
          if (!isCommandShaped(m.cmd)) return;
          onCommit(m);
          return;
        }
        case 'durable':
          // BOUNDED to canonicalRev (seal p5 MED): the hub never emits a watermark beyond
          // its applied rev, so a forged/stale frame above it would OVER-PURGE the §13bis
          // ring — the safety net itself — and a later regression would silently re-submit
          // nothing. The bound also refuses a dead port's stale watermark leaking in after
          // a regression lowered canonicalRev. At/below canonicalRev the watermark is the
          // ring's fundamental trust hypothesis — indistinguishable from the real one.
          if (isDurableRev(m.revD) && m.revD > durable && m.revD <= canonicalRev) { durable = m.revD; purgeAcked(); }   // [R41] F5 : même juge (la borne ≤ canonicalRev ne protège plus si le curseur a été empoisonné en amont)
          return;
        case 'reject':
          if (isDurableRev(m.seq) && typeof m.reason === 'string') onReject(m);   // [R41] F5 : même juge que commit.seq — les deux moitiés du verdict FIFO jugent pareil
          return;
        case 'superseded': {
          send = null;
          // rider ancre (sceau p1) : le drainé dit QUI draine — j'applique MA règle stale
          // (le même prédicat que le welcome:224). byBuildSeq > mien ⇒ je suis périmé ⇒
          // bannière + no-follow (le garde !staleBuild() de l'assemblage coupe la boucle de
          // reconnexion vers le hub drainé). Lecture DÉFENSIVE : un hub down-level n'émet
          // pas le champ ⇒ needs-reconnect nu (comportement antérieur) ; byBuildSeq ≤ mien
          // = c'est MON hello qui a drainé un vieux hub ⇒ pas stale, je peux suivre.
          const by = (m as { byBuildSeq?: unknown }).byBuildSeq;
          if (isDurableRev(by) && by > buildSeq && !stale) {   // [R41] F5 : même juge — un byBuildSeq forgé à 2^53 latchait stale (bannière + no-follow) à VIE sur une fenêtre saine
            stale = true;
            emit({ type: 'stale-build', hubBuildSeq: by });
          }
          emit({ type: 'needs-reconnect' });
          return;
        }
        case 'roster':
          // ephemeral display data — no state fold, no seq, so no welcomed gate; the door
          // still refuses garbage (bounded array, safe ids, strict booleans).
          if (isHubRoster(m)) emit({ type: 'roster', wins: m.wins, leader: typeof m.leader === 'string' ? m.leader : null });   // S4-1 : down-level (absent) ⇒ null ; la porte a déjà refusé le garbage
          return;
        default:
          return;                                    // unknown hub message — transport garbage, dropped
      }
    },

    connect(sendFn) {
      if (disposed) return;
      send = sendFn;
      welcomed = false;                              // a fresh port must hydrate before eager submits
      const hello: ClientHello = { t: 'hello', v: HUB_PROTOCOL_VERSION, ctxId, buildSeq, buildId: opts.buildId, lastSeenRev: lastSeen };
      sendFn(hello);
    },

    disconnected() { send = null; welcomed = false; },
    claimLeader() {
      if (leading) return;
      leading = true;
      if (welcomed) send?.({ t: 'leader-claim' });   // sinon : le re-claim du prochain welcome l'émettra
    },
    resignLeader() { leading = false; },
    setVisible(v) {
      if (disposed || visible === v) return;         // no change, no frame
      visible = v;
      send?.({ t: 'presence', visible: v });         // offline: the next welcome republishes
    },
    state: () => optimistic,
    canonicalRev: () => canonicalRev,
    durableRev: () => durable,
    pendingCount: () => pending.length - pendingHead,
    retainedCount: () => acked.length - ackedHead,
    staleBuild: () => stale,
    rebaseCount: () => rebases,
    dispose() { disposed = true; send = null; },
  };
}
