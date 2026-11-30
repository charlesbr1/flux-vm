// src/layout/hub-core.ts — P7 S1: the authoritative workspace hub engine (§13bis).
//
// The transport-agnostic heart of the SharedWorkerHub: hosts the EXISTING layout-store reducer
// (zero fork), stamps the monotone `rev`, broadcasts commits, pipelines persistence through the
// palier-0 db-writer, and emits the two §13bis watermarks (applied via 'commit', durable via
// 'durable'). S3 wires real SharedWorker ports onto attach/receive/detach; node tests drive
// structural fakes.
//
// Contract decisions this module pins:
//  · ZERO ENTROPY. No Date, no random, no timers — `rev` is the only order (§13bis: the
//    deterministic rebase foundation). The golden trace test holds this byte-identical.
//  · APPLIED IS SYNCHRONOUS, DURABILITY IS PIPELINED. A submit folds through tryApplyCommand,
//    stamps rev+1 and broadcasts 'commit' BEFORE its persist resolves (§13bis: applied(rev)
//    immediately); writer.persist is fired un-awaited. The durable watermark advances on
//    resolution (db-writer keeps it contiguous through holes) and is re-broadcast only when it
//    actually moved.
//  · THE COMMIT BROADCAST IS THE ACK (hub-protocol): submitter included, {srcCtxId, seq}
//    echoed. Broadcasts reach HELLOED ports only — a port that has not helloed has no base
//    state to fold a commit onto (its welcome will carry a rev past those commits).
//  · THE DOOR NEVER CRASHES THE WORKER. Malformed messages are dropped (or rejected when a
//    seq is correlatable); a shaped-but-adversarial command that makes the reducer THROW is
//    caught and rejected — tryApplyCommand's "real bugs stay loud" becomes a loud reject in
//    the hub, never a dead worker carrying N windows.
//  · FAIL-STOP → SUPERSEDED. A persist/compact failure that fences the writer (db-writer
//    fail-stop) supersedes the hub: release the lease, broadcast 'superseded' once, reject
//    every later submit. Pending EARLIER persists may still advance the durable watermark
//    afterwards — those commands ARE durable and clients may purge them.
//  · SOFT-DRAIN (§13bis version-skew): a hello with a NEWER buildSeq flips the hub to
//    superseded (new submits reject), FLUSHES (waits until every pipelined persist resolved),
//    then releases `wos-db-writer`, then broadcasts 'superseded' — the pinned order. The
//    drain-triggering client gets 'superseded' too (its own build's hub is its home; the
//    trigger topology — stable URL vs steal — is re-verified at S3 wiring).
//  · COMPACTION IS AN IDLE POLICY AT QUIESCENCE. When the log since snapshot reaches
//    `compactAfter`, the injected idle host schedules a compact that only fires while
//    rev === durableRev — the live state reference IS the state at revD (zero copies
//    retained). Not quiescent at fire ⇒ drop; the next durable advance re-schedules. A
//    sustained submit storm therefore starves compaction by design (« sur idle »); the log
//    just grows until the storm ends. A non-fencing compact failure is retried at the next
//    threshold pass.
//  · EPHEMERAL HUB (writer null — the lock is held elsewhere): serves the read-only boot
//    state, applies in memory, but its durable watermark stays FROZEN at the boot rev and it
//    never emits 'durable' nor compacts: nothing new IS durable, so clients retain their full
//    in-flight rings and converge by §13bis re-submission once a real writer hub succeeds it.
//  · THE THREE ZEROS on the hot path: the 'commit'/'durable' broadcasts reuse scratch
//    messages — postMessage structured-clones synchronously at call time (HTML spec), pinned
//    by a test whose fake port clones on receipt; the only lock is `wos-db-writer`, taken
//    once at boot; state never crosses per commit (hub-protocol).

import type { LayoutCommand, LayoutState } from './layout-store.ts';
import { tryApplyCommand, lintLayout, normalizeBootState, closeBootStateUnderDoor, isProvenNewerSchema } from './layout-store.ts';
import type { DbWriter, DurableStore, WriterLockHost, LogRecord } from './db-writer.ts';
import { openDbWriter, isDurableRev, durableMaxOf, landedSeqOf, readDurableState, FencedError } from './db-writer.ts';
import type { ClientHello, ClientPresence, ClientSubmit, HubMsg, RosterEntry } from './hub-protocol.ts';
import { HUB_PROTOCOL_VERSION, isClientHello, isClientLeaderClaim, isClientPresence, isClientSubmit, isInterpretableCommand, isLayoutStateShaped } from './hub-protocol.ts';

/** seal S4-3 p9 HIGH: the boot repair, CLOSED under the door — the assembler owns the judge
 *  (layout-store cannot import hub-protocol back: layer cycle). Every served boot state
 *  passes isLayoutStateShaped, or the FancyZones per-entry fallback rebuilds it.
 *  seal p10 HIGH (measured): the closure is FENCED like the passes — a PROVEN-newer snapshot
 *  rides untouched. Unfenced, a v2 state whose future-shaped layouts fail today's door was
 *  MUTILATED per entry (panes 4→1, floats gone) and the boot compact WROTE the mutilation
 *  over the newer snapshot: the read-only promise of the version fence, broken by the very
 *  pass added to protect serving. */
const repairBootState = (s: LayoutState): LayoutState =>
  (isProvenNewerSchema(s) ? s : closeBootStateUnderDoor(normalizeBootState(s), isLayoutStateShaped));

// ── Injected seams ────────────────────────────────────────────────────────────────────────────

/** Structural port: postMessage clones synchronously (HTML spec) — fakes model that. */
export interface HubPortLike { postMessage(msg: HubMsg): void; }

/** The idle seam (requestIdleCallback in S3; manual firing in tests). Returns a canceller. */
export interface IdleHost { schedule(fn: () => void): () => void; }

/** The §13bis net-(b) seam (S3 presence rider): watch a window's tombstone lock; onDeath
 *  fires when it releases (crash included). hub-presence.createTombstoneWatcher implements
 *  it structurally — no import either way, the pure core stays lock-free. */
export interface TombstoneWatcher { watch(ctxId: string, onDeath: () => void): { cancel(): void }; }

export interface HubCoreOptions {
  /** seal p26 MED — the durable mark WHEN it differs from `rev` (the ephemeral stance on a
   *  torn journal serves rev = durableMax — the p19 disk quantity the promotion needs —
   *  while only view.rev is APPLIED; welcome carried durableRev=durableMax and the §13bis
   *  ring — the ONE recovery channel — purged acked gestures the state never carried:
   *  2 acked gestures measured erased for good once a fresh writer took over). Defaults to
   *  `rev` (every writer arm, and any fold that reaches durableMax). */
  readonly durableRev?: number;
  readonly state: LayoutState;
  readonly rev: number;
  readonly writer: DbWriter | null;      // null = ephemeral (see the contract note)
  /** the §13bis history-line epoch this core serves (writer.line(); persisted meta as-is
   *  for the ephemeral stance — safe unbumped IN THE ABSENCE of a concurrent durable
   *  writer advancing the same line: its own durable watermark never advances, so ITS
   *  clients never purge. The ephemeral-successor fork (a durable writer advanced the
   *  store, then a fresh ephemeral serves the higher frozen watermark on the SAME line)
   *  is closed by the S3ter auto-supersede, ruled at DESIGN-p7 §S3). */
  readonly line: number;
  readonly buildSeq: number;
  readonly buildId: string;
  readonly idle: IdleHost;
  /** log records since snapshot that trigger an idle compaction (default 64). */
  readonly compactAfter?: number;
  /** §13bis net (b) — omitted = transport close only (net (a)), e.g. pure node witnesses. */
  readonly tombstones?: TombstoneWatcher;
  /** S3ter : borne du tail éphémère retenu pour la promotion (défaut 4096) — un submit qui
   *  la DÉPASSERAIT est rejeté 'superseded' et déclenche l'auto-supersede préventif (le cap
   *  borne ce qu'on promet de re-journaliser ; les fenêtres re-bootent sur le respawn). */
  readonly ephemeralTailCap?: number;
  /** S3ter/terminaison (ruling sceau-ancre p3) : tiré EXACTEMENT une fois quand le hub se
   *  supersède (drain, fence, fourche, cap) — l'assemblage worker y adosse la TERMINAISON
   *  du realm (self.close() : la dédupe d'URL re-connecterait un zombie vivant ; la mort
   *  ferme les ports (net a), les fenêtres re-wire sur crédit-close, le respawn frais
   *  retente l'IDB avec line++). */
  readonly onSuperseded?: () => void;
}

export interface HubClientInfo { readonly ctxId: string; readonly buildSeq: number; readonly visible: boolean; }

/** internal mutable twin of HubClientInfo (visibility flips in place — identity stable). */
interface PortInfo { readonly ctxId: string; readonly buildSeq: number; visible: boolean; }

export interface HubCore {
  /** a transport connection opened (SharedWorker onconnect) — no reply until its hello. */
  attach(port: HubPortLike): void;
  /** a transport connection closed — the port leaves the roster. */
  detach(port: HubPortLike): void;
  /** THE single intake: validates at the door, routes hello/submit. */
  receive(port: HubPortLike, msg: unknown): void;
  state(): LayoutState;
  rev(): number;
  durableRev(): number;
  superseded(): boolean;
  clients(): readonly HubClientInfo[];
  /** §13bis version-skew, bus-learned (S3bis): drain when a strictly newer buildSeq is
   *  announced (`wos-bus:build`). No-op for ≤ mine, idempotent past supersession. */
  noticeNewerBuild(buildSeq: number): void;
  /** S3ter — la PROMOTION éphémère→durable : adopte un writer MÊME-LIGNE (adoptDbWriter,
   *  prédicat inchangé validé sous lease) et re-journalise le tail retenu via le pipeline
   *  existant — les clients ne voient que des frames 'durable' avancer (zéro welcome, zéro
   *  régression, même port, même ligne). Refusé (disposed/superseded/déjà writer) ⇒ le
   *  writer offert est disposé (son lease est relâché — jamais de zombie holder). */
  promote(writer: DbWriter): void;
  /** S3ter — la relecture d'adoption a vu une VRAIE fourche (l'IDB a avancé pendant la
   *  stance) : auto-supersede fail-stop (byBuildSeq=0 — personne n'est périmé ; les
   *  fenêtres re-wire vers le respawn, qui bumpe line++ → régression bi-clé S2). */
  noticeForked(): void;
  /** host teardown: cancel idle, release the writer, forget ports. No broadcast. */
  dispose(): void;
}

const DEFAULT_COMPACT_AFTER = 64;

/** does this command carry a VERBATIM-STORED payload (directly or smuggled in a batch)?
 *  replace-layout / add-workspace (a whole WorkspaceState) and set-slot-entries (a raw
 *  entries array — duplicate uids would dirty the state and false-reject every later gated
 *  command, seal p4 MED) are the ONLY kinds the sealed reducer stores without semantic
 *  checks — the hub lints their candidate state, which KEEPS the premise « the
 *  authoritative state is lint-clean » true for every kind. */
const carriesVerbatimPayload = (cmd: LayoutCommand): boolean => {
  if (cmd.kind === 'replace-layout' || cmd.kind === 'add-workspace' || cmd.kind === 'set-slot-entries') return true;
  if (cmd.kind === 'batch') return cmd.commands.some(carriesVerbatimPayload);
  return false;
};

export function createHubCore(opts: HubCoreOptions): HubCore {
  const { buildSeq, idle, line } = opts;
  let writer = opts.writer;              // mutable : la promotion S3ter adopte un writer même-ligne
  let promoting: DbWriter | null = null;   // p18: in-flight promotion offer -- the role is taken only when its compaction settles OK
  const compactAfter = opts.compactAfter ?? DEFAULT_COMPACT_AFTER;
  const bootRev = opts.rev;

  let state = opts.state;
  let rev = opts.rev;
  // seal p14 MED: the boot dirt is a FLOOR, not a snapshot — the p7 « judged against the
  // CURRENT state » cure forgave dirt that MOVED but not dirt a LEGAL gesture made
  // DISAPPEAR: the recorded UNDO of that very gesture (a replace-layout restoring the state
  // the hub itself SERVED) was rejected forever (measured: 12 false-rejects / 842 gestures
  // on a rotted corpus). The gate takes the MAX per canonical message between the boot
  // multiset and the current one — never the sum, the teeth stay. seal p14 LOW: the
  // [workspace] prefix is stripped by EXACT NAME (both states' names), not by regex — a
  // lazy regex still broke on '] ' inside a name (« EU] US »).
  const canonDirt = (e: string, names: readonly string[]): string => {
    let out = e;
    for (const n of names) { const pfx = `[${n}] `; if (out.startsWith(pfx)) { out = out.slice(pfx.length); break; } }
    return out.replace(/ at depth \d+$/, '').replace(/satellite '[^']*' /g, '');
  };
  const namesOf = (s: LayoutState): string[] => (Array.isArray(s.workspaces) ? s.workspaces.map((w) => w.name) : []);
  const bootDirt = new Map<string, number>();
  // seal p16 MED (measured): FENCED like everything else that reads opts.state — a
  // proven-newer state is the ONE class the fenced closure serves UNREPAIRED, and
  // lintLayout's envelope walk throws before its try on workspaces:[null]/non-iterable:
  // the floor seed was the single naked call site (3.8% of a 2000-seed v2 rot corpus
  // killed BOTH boot arms; the real assembly never bound — mute AND undrainable realm,
  // while the legacy twin booted read-only on the same bytes). A proven-newer state
  // needs no floor: its gate is never consulted (submits die at the last-resort net).
  if (!isProvenNewerSchema(opts.state)) {
    const bn = namesOf(opts.state);
    for (const e of lintLayout(opts.state)) { const c = canonDirt(e, bn); bootDirt.set(c, (bootDirt.get(c) ?? 0) + 1); }
  }
  let superseded = false;                // no new submits past this point
  let sentSuperseded = false;            // the broadcast fires exactly once
  let disposed = false;
  let pendingPersists = 0;               // pipelined persists in flight (drain flushes on 0)
  let drainWaiting = false;
  // p26: the frozen durable mark of a writerless core is the APPLIED point (durableRev
  // option), never the raw disk max — see HubCoreOptions.durableRev.
  const bootDurable = opts.durableRev ?? opts.rev;
  let lastSentDurable = writer !== null ? writer.lastDurableRev() : bootDurable;
  let cancelIdle: (() => void) | null = null;
  // S3ter : le tail éphémère — chaque commande appliquée sans writer, retenue AVEC son rev
  // pour le journal-forward de la promotion (contiguïté bootRev+1.. garantie par rev+=1).
  const ephemeralTail: { cmd: LayoutCommand; rev: number }[] = [];
  const ephemeralTailCap = opts.ephemeralTailCap ?? 4096;
  let compacting = false;                            // an in-flight compact serializes the next one

  /** helloed ports carry their client info; attached-but-silent ports carry null. */
  const ports = new Map<HubPortLike, PortInfo | null>();
  /** §13bis net (b): one tombstone waiter per HELLOED port (cancelled at detach/dispose). */
  const tombs = new Map<HubPortLike, { cancel(): void }>();

  // scratch broadcasts (0 alloc on the hot path — postMessage clones at call time; the cmd
  // placeholder is overwritten before every send)
  const commitScratch = { t: 'commit' as const, rev: 0, cmd: null as unknown as LayoutCommand, srcCtxId: '', seq: 0 };
  const durableScratch = { t: 'durable' as const, revD: 0 };
  const rejectScratch = { t: 'reject' as const, seq: 0, rev: 0, reason: '' };

  const broadcast = (msg: HubMsg): void => {
    for (const [port, info] of ports) if (info !== null) port.postMessage(msg);
  };

  const reject = (port: HubPortLike, seq: number, reason: string): void => {
    rejectScratch.seq = seq;
    rejectScratch.rev = rev;
    rejectScratch.reason = reason;
    port.postMessage(rejectScratch);
  };

  const durableNow = (): number => (writer !== null ? writer.lastDurableRev() : bootDurable);

  // roster changes are human-rate (attach/close/visibility) — the fresh wins array is a
  // justified cold-path alloc, not hot-path churn; the outer scratch is still reused.
  const rosterScratch = { t: 'roster' as const, wins: [] as RosterEntry[], leader: null as string | null };
  /** S4-1 : le ctxId du leader annoncé (claim) — null tant qu'aucun claim, effacé au detach
   *  du claimant (le funnel), écrasé par le claim suivant. Le hub REFLÈTE l'élection Web
   *  Locks des fenêtres, il n'arbitre jamais. */
  let leaderCtx: string | null = null;
  const broadcastRoster = (): void => {
    if (superseded) return;                          // a drained hub's roster is the successor's
    const wins: RosterEntry[] = [];
    for (const info of ports.values()) if (info !== null) wins.push({ ctxId: info.ctxId, visible: info.visible });
    rosterScratch.wins = wins;
    rosterScratch.leader = leaderCtx;
    broadcast(rosterScratch);
  };

  /** S4-1 : un claim d'un port HELLOED — change-only (le re-claim au welcome du MÊME leader
   *  après reconnexion ne re-diffuse pas) ; un claim d'un AUTRE ctx écrase (l'élection a
   *  changé de main — le hub suit). Pré-hello / drainé : dropé (misuse / successor's). */
  const onLeaderClaim = (port: HubPortLike): void => {
    const info = ports.get(port);
    if (info === null || info === undefined || superseded) return;
    if (leaderCtx === info.ctxId) return;            // change-only
    leaderCtx = info.ctxId;
    broadcastRoster();
  };

  /** the ONE detach funnel — transport close (net a) and tombstone death (net b) both land
   *  here; the Map removal makes the second arrival a no-op (§13bis: first wins, one detach,
   *  one roster rebroadcast). */
  const detachPort = (port: HubPortLike): void => {
    const info = ports.get(port);
    if (info === undefined) return;                  // unknown or already detached
    ports.delete(port);
    const w = tombs.get(port);
    if (w !== undefined) { tombs.delete(port); w.cancel(); }
    if (info !== null && info.ctxId === leaderCtx) leaderCtx = null;   // S4-1 : crash/départ du leader ⇒ clé effacée, MÊME frame que le shrink
    if (info !== null && !disposed) broadcastRoster();   // helloed ⇒ the roster shrank
  };

  const onPresence = (port: HubPortLike, msg: ClientPresence): void => {
    const info = ports.get(port);
    if (info === null || info === undefined || superseded) return;   // presence before hello = misuse, dropped
    if (info.visible === msg.visible) return;        // no change, no frame
    info.visible = msg.visible;
    broadcastRoster();
  };

  /** le seq du build DRAINANT (max connu) — porté par chaque frame 'superseded' pour que le
   *  client applique sa règle stale (rider ancre p1 : sans lui, une fenêtre same-build d'un
   *  hub drainé re-connectait en boucle vers l'URL fixe). 0 = jamais drainé (jamais émis). */
  let supersededBy = 0;
  const supersededMsg = (): HubMsg => ({ t: 'superseded', byBuildSeq: supersededBy });

  /** release the lease and broadcast 'superseded' exactly once (pinned order: release first). */
  const supersede = (): void => {
    promoting?.dispose(); promoting = null;      // p18: an in-flight offer dies with the hub
    superseded = true;
    if (sentSuperseded) return;
    sentSuperseded = true;
    if (cancelIdle !== null) { cancelIdle(); cancelIdle = null; }
    writer?.dispose();
    broadcast(supersededMsg());
    opts.onSuperseded?.();                           // S3ter : l'assemblage y adosse la terminaison du realm
  };

  const advanceDurable = (): void => {
    if (writer === null) return;
    const d = writer.lastDurableRev();
    if (d <= lastSentDurable) return;
    lastSentDurable = d;
    durableScratch.revD = d;
    broadcast(durableScratch);
    maybeScheduleCompact();
  };

  const maybeScheduleCompact = (): void => {
    if (writer === null || superseded || disposed || compacting || cancelIdle !== null) return;
    if (writer.logSizeSinceSnapshot() < compactAfter) return;
    cancelIdle = idle.schedule(() => {
      cancelIdle = null;
      if (writer === null || superseded || disposed || compacting) return;
      if (rev !== writer.lastDurableRev()) return;   // not quiescent — the next durable advance re-schedules
      // SERIALIZED (seal p2 MED): `compacting` holds until the compact SETTLES — the
      // DurableStore contract leaves cross-call ordering to the caller, so two overlapping
      // compacts could commit their snapshots out of order and the stale one would win
      // right before the truncate (a silent rollback §13bis forbids).
      compacting = true;
      const w = writer;                              // capture : `let writer` (promotion S3ter) ne narrowe pas à travers l'async
      w.compact(state, rev).then(undefined, () => {
        // a fencing failure supersedes; a plain store failure leaves the log intact — the
        // next threshold pass retries
        if (w.fenced()) supersede();
      }).finally(() => {
        compacting = false;
        maybeScheduleCompact();                      // the threshold may have re-crossed mid-flight
      });
    });
  };

  const persistPipelined = (cmd: LayoutCommand, atRev: number): void => {
    if (writer === null) return;
    pendingPersists += 1;
    writer.persist(cmd, atRev).then(advanceDurable, () => { supersede(); }).finally(() => {
      pendingPersists -= 1;
      if (drainWaiting && pendingPersists === 0) { drainWaiting = false; supersede(); }
    });
  };

  const onHello = (port: HubPortLike, hello: ClientHello): void => {
    if (ports.get(port) !== null) return;            // double hello — protocol misuse, dropped
    if (hello.v !== HUB_PROTOCOL_VERSION) return;    // a foreign protocol gets silence (same-build pairs can't hit this; skew is buildSeq)
    if (hello.buildSeq > buildSeq && !superseded) {  // §13bis soft-drain: a newer build exists
      drainForNewerBuild(hello.buildSeq);            // note WHO first — the frame below carries it
      port.postMessage(supersededMsg());             // the trigger belongs to its successor — never rostered here (byBuildSeq = SON seq ⇒ pas stale chez lui)
      return;
    }
    if (superseded) { port.postMessage(supersededMsg()); return; }   // late hello on a drained hub — un-rostered
    // §13 S4-3 (seal p3 MED): EVICT the rostered twin BEFORE rostering the newcomer. The
    // hold-before-hello law proves the helloer OWNS wos-win:<ctxId> RIGHT NOW — so any
    // earlier port under the same ctxId is dead or dispossessed. Measured (zero steal): the
    // net-(b) waiter is only posed here, AFTER the tombstone grant — a second same-handoff
    // document (tab restore, bookmark double-click) resolving inside that grant→hello window
    // queues its adoption AHEAD of our death-waiter, so a dirty crash grants the SUCCESSOR
    // first and the waiter stays queued behind ITS lease: the ghost stayed rostered until
    // the successor died. Evicting the twin also CANCELS its stale death-waiter (detachPort
    // → watch.cancel), so no phantom grant survives. This is NOT the refuse-gate rejected in
    // design (S6): the newcomer is ACCEPTED — a legit reconnection evicts its own dead port,
    // nothing is ever refused.
    for (const [other, info] of ports) {
      if (other !== port && info !== null && info.ctxId === hello.ctxId) detachPort(other);
    }
    ports.set(port, { ctxId: hello.ctxId, buildSeq: hello.buildSeq, visible: true });
    port.postMessage({ t: 'welcome', v: HUB_PROTOCOL_VERSION, line, rev, durableRev: durableNow(), buildSeq, state });
    // §13bis net (b): pose the death-waiter the moment the window is rostered; net (a) —
    // transport close → detach — races it into the same detachPort funnel, first wins.
    if (opts.tombstones !== undefined) tombs.set(port, opts.tombstones.watch(hello.ctxId, () => detachPort(port)));
    broadcastRoster();                               // welcome FIRST (state), then presence
  };

  /** §13bis soft-drain entry — shared by the in-band hello trigger and the bus-learned
   *  noticeNewerBuild (S3bis): flush pipelined persists, release the writer, broadcast
   *  'superseded' once. `bySeq` = le build drainant (porté par les frames superseded). */
  const drainForNewerBuild = (bySeq: number): void => {
    supersededBy = Math.max(supersededBy, bySeq);
    superseded = true;
    if (pendingPersists > 0) drainWaiting = true;
    else supersede();
  };

  const onSubmit = (port: HubPortLike, submit: ClientSubmit): void => {
    const info = ports.get(port);
    if (info === null || info === undefined) { reject(port, submit.seq, 'no-hello'); return; }
    if (superseded) { reject(port, submit.seq, 'superseded'); return; }
    // S3ter — le cap du tail éphémère : un submit qui DÉPASSERAIT la promesse de
    // re-journalisation draine PRÉVENTIVEMENT (auto-supersede fail-stop : personne n'est
    // périmé, les fenêtres re-bootent sur le respawn) et est rejeté comme les suivants.
    if (writer === null && ephemeralTail.length >= ephemeralTailCap) {
      drainForNewerBuild(0);
      reject(port, submit.seq, 'superseded');
      return;
    }
    let r: { state: LayoutState; applied: boolean; reason?: string };
    try {
      r = tryApplyCommand(state, submit.cmd);
    } catch (err) {                                  // adversarial-but-shaped input must never kill the worker
      reject(port, submit.seq, `error: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    if (!r.applied) { reject(port, submit.seq, r.reason ?? 'refused'); return; }
    // verbatim-payload kinds (replace-layout / add-workspace / set-slot-entries, batch-
    // smuggled included) are the only ones the sealed reducer stores without semantic
    // checks — outer types passed the door, but topology (≥1 cell, branch arity, weights,
    // tab groups, placement uniqueness, poses, per-slot uid uniqueness) must hold before
    // the state becomes authoritative, broadcasts, and journals (seals p3 HIGH + p4 MED).
    // lintLayout is the existing oracle. seal S4-3 p6 MED (measured): « the boot states are
    // lint-clean by construction » was FALSE for a REPAIRED boot state — the repair
    // guarantees the DOOR, never the lint (313/630 disk-rot corpus outputs were door-OK yet
    // lint-dirty, e.g. a pane record whose only placement lived in a dropped entry). An
    // absolute gate then false-rejected EVERY verbatim command FOR LIFE — replace-layout is
    // the coarse inverse of every structural gesture (the UNDO), set-slot-entries is the
    // first-boot toolbar seed. seal p7 MED: judged against the CURRENT state, not a frozen
    // boot set — lint messages encode the dirt's LOCATION ([workspace], cell, lane), so any
    // LEGAL gesture that merely MOVES unchanged boot dirt (dock-as-tab — the wired
    // drag&drop —, stash-pane, rename-workspace, which (S5) relies on) pushed the message
    // out of a frozen baseline and the gate went absolute again (measured, 3 producers).
    // One extra lint, verbatim commands only, which already paid one.
    if (carriesVerbatimPayload(submit.cmd)) {
      // seal p8 MED: MULTISET subtraction, not set subtraction — lint messages carry no
      // instance identity (lintTree encodes only the DEPTH), so ONE prior dirt of a given
      // text used to mask N NEW occurrences of the same text (measured: six fresh
      // single-child branches rode through a gate holding one). Each prior occurrence
      // forgives exactly one.
      const gateNames = [...new Set([...namesOf(state), ...namesOf(r.state)])];
      const prior = new Map<string, number>();
      for (const e of lintLayout(state)) { const c = canonDirt(e, gateNames); prior.set(c, (prior.get(c) ?? 0) + 1); }
      for (const [c, n] of bootDirt) { if ((prior.get(c) ?? 0) < n) prior.set(c, n); }   // p14: MAX — the served boot state always forgives its own dirt
      const errs: string[] = [];
      for (const e of lintLayout(r.state)) {
        const c = canonDirt(e, gateNames);
        const n = prior.get(c) ?? 0;
        if (n > 0) prior.set(c, n - 1);
        else errs.push(e);
      }
      if (errs.length > 0) { reject(port, submit.seq, `layout-lint: ${errs[0]}`); return; }
    }
    state = r.state;
    rev += 1;
    if (writer === null) ephemeralTail.push({ cmd: submit.cmd, rev });   // S3ter : retenu pour la promotion
    commitScratch.rev = rev;
    commitScratch.cmd = submit.cmd;
    commitScratch.srcCtxId = info.ctxId;
    commitScratch.seq = submit.seq;
    broadcast(commitScratch);
    persistPipelined(submit.cmd, rev);
    maybeScheduleCompact();
  };

  return {
    attach(port) { if (!disposed && !ports.has(port)) ports.set(port, null); },
    detach(port) { detachPort(port); },
    receive(port, msg) {
      if (disposed || !ports.has(port)) return;      // unknown port — defensive drop
      try {
        if (isClientHello(msg)) { onHello(port, msg); return; }
        if (isClientSubmit(msg)) { onSubmit(port, msg); return; }
        if (isClientPresence(msg)) { onPresence(port, msg); return; }
        if (isClientLeaderClaim(msg)) { onLeaderClaim(port); return; }
        // malformed: reject when a seq is correlatable, drop otherwise
        if (typeof msg === 'object' && msg !== null) {
          const seq = (msg as Record<string, unknown>)['seq'];
          if ((msg as Record<string, unknown>)['t'] === 'submit' && isDurableRev(seq)) {   // [R41] F5 : même juge que les portes du fil — un écho de seq NON-SÛR (2^53) serait refusé par la porte reject durcie du client, re-formulation inline interdite (leçons 35/37)
            reject(port, seq, 'malformed');
          }
        }
      } catch (err) {
        // LAST-RESORT worker-survival net (seal p3): the guards are TOTAL by contract, so
        // this only fires on a guard/routing BUG — the worker carrying N windows drops the
        // message (best-effort correlated reject) instead of dying. onSubmit's own catch
        // already handles reducer throws with a proper reject; this never masks it.
        try {
          const seq = (msg as Record<string, unknown> | null)?.['seq'];
          if (isDurableRev(seq)) {                   // [R41] F5 : même juge (jumeau du filet ci-dessus)
            reject(port, seq, `error: ${err instanceof Error ? err.message : String(err)}`);
          }
        } catch { /* a dead port must not kill the net */ }
      }
    },
    state: () => state,
    rev: () => rev,
    durableRev: durableNow,
    superseded: () => superseded,
    noticeNewerBuild(seq) {
      // the bus-learned §13bis skew trigger (S3bis): a newer build announced on
      // `wos-bus:build` — no port to answer, just drain. Belt-and-braces with the
      // in-band hello trigger (which also tells the newcomer to follow the successor).
      if (disposed || superseded || !(isDurableRev(seq) && seq > buildSeq)) return;   // [R41] F5 : même juge — un seq de bus à 2^53 drainait le hub et byBuildSeq re-latchait stale chez tous les clients
      drainForNewerBuild(seq);
    },
    promote(w) {
      // seal p11 MED: a proven-newer state never re-opens the write path — the S3ter adoption
      // is refused like a held writer (the ephemeral stance stays read-only for its life).
      if (disposed || superseded || writer !== null || promoting !== null || isProvenNewerSchema(state)) { w.dispose(); return; }   // refus ⇒ relâcher le lease offert
      // seal p18 HIGH (measured): the role is taken in the SUCCESS arm ONLY -- taking it
      // synchronously let any LIVE submit landing inside the compaction window see
      // writer !== null, skip the retained tail, and persistPipelined DIRECTLY: (1) with a
      // non-fencing store failure the durable lie escaped BEFORE the p17 degradation fired
      // (ring purged, acked gesture destroyed at reboot); (2) with NO failure at all, the
      // live rev outran the adopted cursors -- "a second writer?" -> supersede -> realm
      // terminated on the very path whose whole promise is invisible promotion. While the
      // compaction flies, writer stays null: live submits keep piling into the ephemeral
      // tail and forward with it on success.
      promoting = w;
      // seal S4-3 p6 MED (measured): the p5 chain RE-OPENED on this NOMINAL path — the tail
      // replays ON TOP of the unrepaired log while revD advances and the client PURGES its
      // ring: an ACKED-durable gesture on a repair-rescued pane died at the next boot. The
      // boot repair must go durable HERE too, before the tail lands — same primitive and
      // pinned order as the boot-time compaction (snapshot(bootRev) + truncate ≤ bootRev
      // never touches the tail's revs > bootRev), best-effort like it.
      // seal S4-3 p7 MED: through the SAME `compacting` serializer as the idle path (seal
      // p2: two in-flight compactions let a STALE snapshot win right before the truncate —
      // silent journal rewind under ACKED-durable commands; measured: promote at
      // logSizeSinceSnapshot=64 scheduled an idle compact WHILE this one flew, reboot came
      // back at rev 64 with the acked rev-65 gesture gone). maybeScheduleCompact lives in
      // the finally — the idle compact waits its turn.
      compacting = true;
      // [R37] miroir du bras idle (mesuré) : `.catch(() => {})` avalait aussi l'échec de
      // FENCING — un writer fencé restait autoritaire, accordait un ack qui ne pouvait
      // JAMAIS devenir durable (commit granted=1, durable=0), et ne se supersédait que si
      // un persist ultérieur settlait par hasard. Une panne de fencing supersède ICI
      // aussi ; une panne de store ordinaire continue de simplement réessayer (seal p8).
      // seal p17 MED (measured): the repair compaction is the PRECONDITION of the
      // journal-forward — promote had p6/p7/[R37] but NOT p15: a NON-fencing failure was
      // swallowed while the tail went durable ON TOP of a disk that does not carry the
      // served fold ('durable' broadcast, the client ring PURGED, the acked gesture
      // destroyed at reboot — the exact p15 damage on the promote arm). Failure ⇒ degrade
      // back to the ephemeral stance (writer=null, the ring retains); a FENCING failure
      // still supersedes ([R37] mirror preserved). Measured: « supersede on any failure »
      // still leaked durable(5) before the needs-reconnect — degradation is the only shape
      // that never lies.
      void w.compact(opts.state, bootRev).then(
        () => {
          if (promoting !== w) return;               // superseded/disposed during the flight
          promoting = null;
          writer = w;                                // p18: the role, taken HERE only
          // journal-forward du tail : le pipeline EXISTANT (pendingPersists/advanceDurable)
          // -- revs contigus bootRev+1.. ; curseurs adoptes semes au point durable relu.
          for (const e of ephemeralTail) persistPipelined(e.cmd, e.rev);
          ephemeralTail.length = 0;
        },
        () => {
          if (promoting === w) promoting = null;
          if (w.fenced()) { supersede(); return; }
          w.dispose();
        },
      ).finally(() => {
        compacting = false;
        maybeScheduleCompact();
      });
    },
    noticeForked() {
      if (disposed || superseded) return;
      drainForNewerBuild(0);                         // fail-stop : personne n'est périmé
    },
    clients() {
      const out: HubClientInfo[] = [];
      // COPIES, not the internal mutable PortInfo (seal presence-p1 LOW): a retained
      // clients() array must be a snapshot — visibility flips must not rewrite it (same
      // discipline as broadcastRoster's entries).
      for (const info of ports.values()) if (info !== null) out.push({ ctxId: info.ctxId, buildSeq: info.buildSeq, visible: info.visible });
      return out;
    },
    dispose() {
      promoting?.dispose(); promoting = null;   // p18: never leak an in-flight offer's lease
      if (disposed) return;
      disposed = true;
      superseded = true;
      sentSuperseded = true;                         // never broadcast from a torn-down host
      if (cancelIdle !== null) { cancelIdle(); cancelIdle = null; }
      writer?.dispose();
      for (const w of tombs.values()) w.cancel();    // no phantom net-(b) deaths post-teardown
      tombs.clear();
      ports.clear();
    },
  };
}

// ── Boot assembly ─────────────────────────────────────────────────────────────────────────────

// p20 HIGH: readDurableState now lives in db-writer.ts — the disk module OWNS the disk
// reads; BOTH twins (hub ephemeral arm, boot-layout reader arm) fold the same bytes the
// same way. Re-exported here for every existing consumer.
export { readDurableState } from './db-writer.ts';

export interface BootHubOptions {
  readonly store: DurableStore;
  readonly lockHost: WriterLockHost;
  readonly initial: () => LayoutState;
  readonly buildSeq: number;
  readonly buildId: string;
  readonly idle: IdleHost;
  readonly compactAfter?: number;
  /** override only in tests (db-writer's WRITER_LOCK_NAME otherwise). */
  readonly lockName?: string;
  /** §13bis net (b) — see HubCoreOptions.tombstones. */
  readonly tombstones?: TombstoneWatcher;
  /** S3ter — see HubCoreOptions.ephemeralTailCap / onSuperseded. */
  readonly ephemeralTailCap?: number;
  readonly onSuperseded?: () => void;
}

export interface BootedHub {
  readonly core: HubCore;
  /** torn/refused tail records db-writer's boot dropped (empty for an ephemeral boot). */
  readonly dropped: readonly LogRecord[];
  /** true ⇒ the wos-db-writer lock was held elsewhere: read-only view, frozen durable rev. */
  readonly ephemeral: boolean;
  /** S3ter — la BASE de la stance éphémère (null quand writer) : le prédicat d'inchangé de
   *  adoptDbWriter (`meta.line`/`durableMax` relus sous lease doivent y être égaux). */
  readonly ephemeralBase: { readonly line: number; readonly durableRev: number; readonly writes: number; readonly snapRev: number; readonly snapSeq: number } | null;  // [R41] F4 : le 4e axe (la réparation d'un locataire ne bouge QUE celui-là) · [R44] F2 : le 5e (le seq d'atterrissage compté PAR le store — vivant même quand writes est fauché dans la fenêtre)
}

/** Acquire the writer role, replay the journal, host the reducer. Lock held elsewhere ⇒ an
 *  EPHEMERAL hub over the read-only fold (v1 real wiring re-tries/redecides at S3). */
export async function bootHub(opts: BootHubOptions): Promise<BootedHub> {
  // seal S4-3 p17 HIGH (measured): NOT in a try, an epoch-bump failure (writeMeta —
  // read-only storage, quota) REJECTED bootHub: server.bind never ran, zero frames, zero
  // close, zero reconnect trigger — the window showed the DEFAULT workspace while its
  // layout sat intact on disk, on every reload. The legacy twin catches exactly this class
  // (« a writes-broken store must degrade this boot to READER »). openDbWriter has already
  // released its lease on this path — zero zombie holder; a READ-broken store still fails
  // loud below, like the twin.
  let writer: Awaited<ReturnType<typeof openDbWriter>> = null;
  try { writer = await openDbWriter({ store: opts.store, lockHost: opts.lockHost, lockName: opts.lockName }); } catch { writer = null; }
  const shared = { buildSeq: opts.buildSeq, buildId: opts.buildId, idle: opts.idle, compactAfter: opts.compactAfter, tombstones: opts.tombstones, ephemeralTailCap: opts.ephemeralTailCap, onSuperseded: opts.onSuperseded };
  if (writer !== null) {
    try {
      const b = await writer.boot(opts.initial);
      // P7 ancre (5): the SAME version-fenced constraints pass as the legacy boot — one truth
      // (byte-parity condition).
      const normalized = repairBootState(b.state);
      // seal S4-3 p5 MED (measured): the repair must be DURABLE the moment it is taken.
      // « idempotent, the next compaction persists it » was NOT enough — the hub served
      // repair(fold(journal)) while journaling ON TOP of the unrepaired log, and
      // fold∘repair ≠ repair∘fold: a committed-AND-durable gesture on a repair-rescued pane
      // replayed into the poisoned lane at the next boot and the repair then destroyed it —
      // silently, at every reload until the first idle compaction (≥64 records + quiescence:
      // whole sessions). Same primitive and pinned order as boot()'s torn-tail path:
      // snapshot(rev) then truncate ≤ rev.
      // seal S4-3 p11 MED (measured): the version fence is a WRITE fence, not just a repair
      // fence — boot-layout's twin says of the SAME predicate « BOTH fences — normalization
      // AND read-only — share it » and boots read-only, while bootHub took the writer lease,
      // let a door-OK v2 (a forward-compatible bump that only ADDS fields — the structural
      // door tolerates extras) hydrate windows, journal, and COMPACT the v1 fold over the
      // newer snapshot (rev 11→12 measured, both the idle and the promote arms). A proven-
      // newer state boots the SEALED ephemeral stance instead: serves read-only, applies in
      // memory, never emits 'durable', never compacts; promote() refuses under the same
      // predicate (or the S3ter adoption re-opens the write path).
      if (isProvenNewerSchema(normalized)) {
        const line = writer.line();                  // the epoch bump already happened at open — the one tolerated write
        writer.dispose();
        // seal p21 MED (measured): ephemeralBase is NULL here — `version` is reducer-
        // invariant, so promote() refuses proven-newer FOREVER (p11): a non-null base armed
        // (hub-worker-main) a promotion whose ONLY possible effects were confiscating the
        // writer lock from the build that OWNS the schema (openDbWriter → null → reader for
        // the document's life, the p12 damage) or a {forked} → noticeForked → realm death
        // on a perfectly healthy read-only server. This stance never becomes a writer.
        return { core: createHubCore({ state: normalized, rev: b.rev, writer: null, line, ...shared }), dropped: b.dropped, ephemeral: true, ephemeralBase: null };
      }
      try {
        // seal p17 MED (measured): a writer FENCED by boot()'s own torn-tail repair (p12
        // best-effort) with an otherwise-CLEAN state skipped the compact (normalized ===
        // b.state) and thus the p15 degradation — bootHub returned ephemeral:false with a
        // fenced writer: no promotion waiter ever armed, a durable watermark it could never
        // advance, and ONE user gesture looped terminate/respawn (line 1→4) until the
        // window burned its fruitless cap and became an island, the lease still held.
        if (writer.fenced()) throw new Error('fenced-at-boot');
        if (normalized !== b.state) await writer.compact(normalized, b.rev);
      } catch {
        // seal S4-3 p6 HIGH (measured): the repair-compaction is BEST-EFFORT — a store
        // write failure must never kill the hub (the bare await was a silent hub death).
        // seal p15 MED (measured on p6's own fixture, one step further): staying a LIVE
        // WRITER over a disk that does NOT carry the served fold re-opened the p5 chain for
        // the NON-fencing failure class (quota passes the small writeMeta, refuses the BIG
        // writeSnapshot; a CLEAN journal — the normal state of a compacted disk — never
        // runs the torn-tail repair, so nothing ever fences): the hub acked-and-DURABLE'd
        // gestures whose records replay onto the UNREPAIRED disk at the next boot — the
        // client's §13bis ring PURGED, the gesture died at reload, a dead satellite window
        // resurrected. Degrade to the SEALED ephemeral stance: serve, apply in memory,
        // never emit 'durable' — the ring RETAINS and §13bis re-submission converges once
        // a real writer succeeds. ephemeralBase null: no S3ter adoption over a store that
        // just refused the repair.
        // [RV10] F1 — DEUX CAUSES, DEUX RÉPONSES. `fenced()` ne dit pas POURQUOI, et la
        // dégradation ci-dessous (scellée p15) suppose « le store a refusé » : elle coupe le
        // waiter de promotion, ce qui est juste au-dessus d'un store cassé et FAUX au-dessus
        // d'un disque SAIN dont un successeur tient le rôle. Depuis le fail-stop du périmage,
        // ce second cas EXISTE — et mesuré sans la distinction : `ephemeral=true`,
        // `ephemeralBase=null`, `superseded()=false`, zéro bannière, zéro respawn, LECTEUR
        // PERMANENT pour la vie du document, alors que le signal était produit.
        // Périmé ⇒ on relit l'empreinte et on ARME le waiter : il y a quelqu'un à qui la main
        // peut revenir, et l'adoption S3ter re-jugera elle-même (elle FOURCHE si le disque a
        // bougé — c'est son contrat, pas notre pari).
        const line = writer.line();
        const perime = writer.perime();
        writer.dispose();
        let base: BootedHub['ephemeralBase'] = null;
        if (perime) {
          try {
            const meta = await opts.store.readMeta();
            const snap = await opts.store.readSnapshot();
            const snapRev = snap !== null && isDurableRev(snap.rev) ? snap.rev : 0;
            base = {
              line: meta !== null && isDurableRev(meta.line) ? meta.line : 0,
              durableRev: await durableMaxOf(opts.store, snapRev),
              writes: meta !== null && isDurableRev(meta.writes) ? meta.writes : 0,
              snapRev,
              snapSeq: landedSeqOf(snap),
            };
          } catch { base = null; }                   // store devenu illisible : on retombe sur la stance p15
        }
        return { core: createHubCore({ state: normalized, rev: b.rev, writer: null, line, ...shared }), dropped: b.dropped, ephemeral: true, ephemeralBase: base };
      }
      return { core: createHubCore({ state: normalized, rev: b.rev, writer, line: writer.line(), ...shared }), dropped: b.dropped, ephemeral: false, ephemeralBase: null };
    } catch (err) {
      // ⚠ [RV11] F2 — LE REALM MUET. Depuis que le guard du writer lit la vérité synchrone,
      // `boot()` peut lever un `FencedError` là où il rendait un état — et ce throw
      // remontait ICI, donc `bootHub` REJETAIT : `server.bind` jamais appelé, le backlog de
      // hellos jamais vidé, ZÉRO frame, ZÉRO bannière, `terminate` jamais appelé donc AUCUN
      // respawn, et la dédupe d'URL reconnecte au même realm mort. Mesuré sur le cas
      // NOMINAL (disque propre) : le pin rejetait dès µ1 là où l'ancien guard ne rejetait à
      // aucun des dix instants balayés. C'est une régression de production introduite par le
      // correctif du round précédent.
      // Un writer FENCÉ n'est pas une panne de boot : c'est un rôle perdu, et le module a
      // déjà une réponse pour ça — la stance ÉPHÉMÈRE. Périmé (un successeur tient le rôle)
      // ⇒ waiter ARMÉ ; sinon ⇒ stance p15 sans waiter. Le reste des erreurs remonte comme
      // avant (une vraie panne de store doit rester bruyante).
      const fence = err instanceof FencedError || writer.fenced();
      const perime = fence && writer.perime();
      const line = writer.line();
      writer.dispose();                              // seal p6: never leak the wos-db-writer lease on a boot throw
      if (!fence) throw err;
      let base: BootedHub['ephemeralBase'] = null;
      if (perime) {
        try {
          const meta = await opts.store.readMeta();
          const snap = await opts.store.readSnapshot();
          const snapRev = snap !== null && isDurableRev(snap.rev) ? snap.rev : 0;
          base = {
            line: meta !== null && isDurableRev(meta.line) ? meta.line : 0,
            durableRev: await durableMaxOf(opts.store, snapRev),
            writes: meta !== null && isDurableRev(meta.writes) ? meta.writes : 0,
            snapRev,
            snapSeq: landedSeqOf(snap),
          };
        } catch { base = null; }
      }
      const vue = await readDurableState(opts.store, opts.initial).catch(() => null);
      const etat = repairBootState(vue?.state ?? opts.initial());
      return { core: createHubCore({ state: etat, rev: vue?.rev ?? 0, writer: null, line, ...shared }), dropped: [], ephemeral: true, ephemeralBase: base };
    }
  }
  // [R39]⇄[p19]⇄[p20] TROIS résolutions du même seam, réconciliées ICI : [R38] avait mis
  // durableMaxOf dans la base S3ter (tuer le « FORKED fantôme ») en laissant rev = point
  // d'arrêt du fold — R39 a MESURÉ la bombe (adopt sème issuedRev=durableMax, promote
  // forwarde depuis bootRev+1 ⇒ un COMMIT acké PUIS superseded + orphelins en boucle) et l'a
  // revertée en FORKED honnête (le remède conservateur). p19 ferme le même trou par l'autre
  // bout, COMPLET : le core sert la MÊME quantité que sa base (rev = durableMax, parité byte
  // avec le jumeau writer {state: préfixe, rev: maxSeen}) ; avec la compaction-précondition
  // p17, promote compacte à durableMax (brûle les orphelins) puis forwarde depuis
  // durableMax+1 : plus de fourche, plus de mauvais ack, plus de boucle — et le realm VIT
  // (le FORKED conservateur le tuait). Le témoin R39 est re-adjugé sur cette sémantique
  // d'union. p20 fence la CAPTURE de cette base :
  // seal p20 HIGH (measured): the S3ter base used to be a TORN read — state first (the
  // fold), fingerprint after (readMeta, durableMaxOf): three IDB transactions, zero
  // isolation. A live writer's mutation landing in that window was recorded in the
  // fingerprint but ABSENT from the state: adoptDbWriter then proved « nothing moved since
  // the FINGERPRINT » while the served state was older — the mutation was laundered into an
  // « unchanged » adoption and the promotion compacted the stale state over it (the exact
  // p19 erasure, resurrected by READ ORDER instead of the missing axis; measured both ways:
  // legacy snapshot-on-change victim erased, and a hub persist between fold and durableMaxOf
  // burned by the truncate). The capture is FENCED: the fingerprint — the EXACT
  // adoption-predicate triple {line, writes, durableMax}, behind the ONE SSOT judge
  // isDurableRev ([R39] leçons 35/37) — is read BEFORE and AFTER the fold; a disagreement
  // re-folds (bounded); exhaustion degrades to ephemeralBase null (the p15 stance: serve in
  // memory, never promote). Whatever moves AFTER a stable capture is the adoption
  // predicate's own job — the fence only guards the fold window.
  const fingerprintOf = async (): Promise<{ line: number; writes: number; snapRev: number; snapSeq: number; durableMax: number }> => {
    const m = await opts.store.readMeta();
    const line = m !== null && isDurableRev(m.line) ? m.line : 0;
    const writes = m !== null && isDurableRev(m.writes) ? m.writes : 0;
    const s = await opts.store.readSnapshot();
    // [SPEC-ATK F2 sibling] la MÊME trust boundary que l'adoption (INV-2.2) : un record à
    // rev POURRI ne témoigne pas ICI NON PLUS — sans la porte, la capture lirait le seq
    // du rot (ex. 4) pendant que la relecture d'adoption le lit ABSENT (0) : fourche à
    // tort à CHAQUE hand-off tant que le rot est sur le disque.
    const st = s !== null && isDurableRev(s.rev) ? s : null;
    const snapRev = st !== null ? st.rev : 0;
    const snapSeq = landedSeqOf(s);   // [R44] F2 : même juge, 5e axe — [RV1 obs-3] par LA porte partagée (INV-2.1)
    // seal p21 HIGH (measured): snapRev is IN the compared print — the tenant's torn-tail
    // repair (db-writer boot: writeSnapshot(maxSeen) + truncateLog, NO writeMeta) is the one
    // store mutation that moves NO other axis (line bumped before, writes untouched,
    // durableMax invariant by construction). Unported, the capture declared a torn fold
    // « stable » and the promotion compacted the pre-repair state: 2 durable gestures
    // ERASED from disk, realm alive, superseded=false.
    return { line, writes, snapRev, snapSeq, durableMax: await durableMaxOf(opts.store, snapRev) };
  };
  let view!: { state: LayoutState; rev: number };   // p21: assigned on every path — the loop always runs (stable starts false); the old initializer burned a full opts.initial() (legacy: getItem+parse+migration) per boot
  let fp = await fingerprintOf();
  let stable = false;
  for (let attempt = 0; attempt < 3 && !stable; attempt++) {
    view = await readDurableState(opts.store, opts.initial);
    const post = await fingerprintOf();
    stable = post.line === fp.line && post.writes === fp.writes && post.snapRev === fp.snapRev && post.snapSeq === fp.snapSeq && post.durableMax === fp.durableMax;
    fp = post;                                       // le pré du tour N+1 = le post du tour N
  }
  // [R38]+p19 : `view.rev` est le point d'arrêt du FOLD ; le core sert le fait de DISQUE
  // (durableMax — byte parity avec le jumeau writer {state: prefix, rev: maxSeen}) : les
  // confondre faisait FOURCHER toute promotion dont le préfixe s'arrête tôt (trou de rev,
  // troncature [R37]) alors qu'aucun autre writer n'avait touché le store.
  // p21 LOW (measured): under EXHAUSTION the pair {state, rev} must be a pair that existed
  // on disk — serving the last fold's state at the last print's durableMax promised gestures
  // the state does not carry (welcome rev 7 over a rev-4 state: client rings purge against
  // that mark). Unstable ⇒ serve the fold's own stop point; stable ⇒ the p19 disk quantity.
  return { core: createHubCore({ state: repairBootState(view.state), rev: stable ? fp.durableMax : view.rev, durableRev: view.rev, writer: null, line: fp.line, ...shared }), dropped: [], ephemeral: true, ephemeralBase: stable ? { line: fp.line, durableRev: fp.durableMax, writes: fp.writes, snapRev: fp.snapRev, snapSeq: fp.snapSeq } : null };  // [R41] F4 : snapRev était DANS le print comparé de la capture (p21) et PAS dans la base retenue — la porte d'adoption restait aveugle à la seule mutation qui ne bouge que lui
}
