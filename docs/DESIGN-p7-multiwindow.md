# DESIGN — Palier 7: multi-window (the hub · optimistic windows · presence · leadership)

> Implementation design for §13/§13bis of `DESIGN-liquid-layout-engine.md`. The HARD core is
> already sealed: `layout-store.ts` (pure reducer, self-contained commands, `scope{paneIds,
> structural}`, exact inverses, rev-ready) and `db-writer.ts` (Web-Lock fencing, append-log +
> pinned compaction, issued/durable watermarks, boot repair-burn, crash drills). This palier
> is TRANSPORT + CHOREOGRAPHY around them — every new module is a pure DI core with a thin
> platform entry, node-testable to the §22 « hub / multi-fenêtre » bar without a browser.

## 1. Module map

```
src/layout/hub-core.ts        T1  the authoritative loop: commands → tryApply → rev++ → broadcast
src/layout/window-session.ts  T1  per-window optimistic mirror + rebase + regression re-submit
src/layout/presence.ts        T1  roster + liveness over injected lock/port seams (no heartbeat)
src/layout/leader.ts          T1  leader election + freeze/steal + visible-preference
src/layout/hub-protocol.ts    T1  the typed message unions (Hub⇄Client), version handshake
src/pages-boot/wos-hub.ts     T4  SharedWorker ENTRY: wires hub-core + db-writer + real locks
(window side wiring: 2b/integration palier — connect, bus, UX banners)
```

## 2. `hub-core.ts` — the single writer

```ts
createHub({ reduce: tryApplyCommand, journal: DbWriter, buildId, post: (port, msg) => void })
→ { connect(port, hello): void, handle(port, msg): void, close(port): void }
```

- State: `{ state: LayoutState, rev: number }`. On `submit{cmd, clientSeq}`:
  `tryApplyCommand` → applied ⇒ `rev++`, journal.append (async durability), broadcast
  `{applied: rev, clientSeq}` + incremental `{cmd, rev}` to every OTHER port; refused ⇒
  `{refused, clientSeq, reason}` to the submitter only (it settles-back, §12 animated reject).
- **Broadcast = the COMMAND, not the state** (windows re-apply the pure reducer — cheap,
  deterministic, and what the optimistic mirror needs anyway). Full-state sync ONLY on
  connect and on rev-gap detection (`{snapshot, rev}`).
- **Durability watermarks** (§13bis): journal callbacks re-broadcast `durable(revD)`;
  clients trim their retained ring to ≤ revD. On (re)connect where `hub.rev < client.lastSeenRev`
  (respawn on an older snapshot — OS lost the tail): the hub answers `{snapshot, rev}` and the
  client RE-SUBMITS its retained applied-not-durable commands in order (idempotence via minted
  ids — the sealed store's natural-collision design absorbs replays).
- **Version skew**: `hello{buildId}`; a NEWER client triggers the soft drain — flush journal,
  release `wos-db-writer`, broadcast `hub-superseded`, stop accepting; old windows banner
  (never force-reload a trading window).
- The hub NEVER runs interaction: only settled commit-at-release commands arrive (the §13bis
  invariant is enforced client-side and asserted by the « 0 hub messages between pointerdown
  and pointerup » integration probe).

## 3. `window-session.ts` — optimistic mirror (Gambetta, exactly)

```ts
createSession({ reduce: tryApplyCommand, send, actorId })
→ { dispatch(cmd): void,            // local: optimistic apply + queue in-flight + send
    onHub(msg): void,               // applied/refused/incremental/snapshot/durable
    state(): LayoutState,           // what the window renders
    undo(): void, redo(): void }    // per-actor stacks of INVERSE commands (§13bis Figma)
```

- `dispatch`: `tryApply` on the local mirror (instant UI); push `{cmd, clientSeq}` to the
  in-flight ring; send. A solo session never waits (the hub echo is idempotent by clientSeq).
- `onHub(incremental {cmd, rev})` from another window: rebase = reset mirror to the canonical
  fold (kept incrementally: canonical = canonical ⊕ cmd), then REPLAY the in-flight ring with
  drop-on-refuse. Scoped ops commute (pane-local sets disjoint ⇒ zero visible jump); structural
  ops serialize against the tree — both properties are the sealed store's contract, the
  session just replays.
- Undo: per-actor stack of exact inverses (`invertCommand` is sealed & total); an undo is an
  ORDINARY dispatch (ordered, rebased, durable, animated).
- Determinism requirement (already pinned §10.1): the solve fold order makes two windows'
  mirrors bit-identical for the same rev — golden cross-checked in tests.

## 4. `presence.ts` + `leader.ts` — deterministic liveness, no heartbeat

- Each window holds `wos-win:<ctxId>` for life (injected `locks.hold(name)`); the hub posts a
  waiter per known window: lock RELEASE ⇒ death signal (crash included) ⇒ roster update
  broadcast. MessagePort `close` (where implemented) is the fast path; the lock tombstone is
  the UNIVERSAL net — both are seams so node tests script arbitrary death orders.
- Leader = `locks.request('wos-leader', …)` holder; re-candidacy on `visibilitychange`
  (prefer visible); `freeze` handler releases, `resume` re-requests; hard takeover
  `{steal: true}` after k missed liveness signals — the stolen holder treats eviction as
  resignation (a seam callback). The leader carries document-scoped singletons: window
  placement restore, badge, alert relay via `registration.showNotification(tag=alertId)`
  (platform dedup = single-fire — the hub never calls registration directly, §13bis).
- Orphan promotion: parent dies ⇒ satellite flips `role → root` (same workspaceId), toast —
  a session-level rule on roster change, pure.

## 5. Transports & boot

- **Hub entry** (`wos-hub.ts`, SharedWorker): owns db-writer under the `wos-db-writer` lock
  (fencing sealed), rehydrates on spawn (snapshot + tail replay — the sealed boot repair-burn),
  then serves ports. Platform is the keeper: any client's `new SharedWorker(url, name)`
  respawns it — no keeper role exists (§13bis).
- **Degraded mode** (no SharedWorker): dedicated worker per tab, SAME hub-core, single-writer
  via the same lock; the leaderless full-parity re-host is DISMISSED to contingency (locked).
- **Bus**: `BroadcastChannel('wos-bus:link:<group>')` for crosshair/highlight — bucketized,
  rAF-coalesced, per-group channel, `srcCtxId` anti-echo; NEVER through the hub (ephemeral).
- **Satellite bootstrap**: `?role=satellite&ws=…&parent=…&handoff=<nonce>` — identity in the
  URL, state from the hub by nonce; nothing reads `opener` (COOP/COEP-insensitive).
- **Feed migration**: the shipped 5m SharedWorker feed (`chart/live.ts`) moves INTO the hub
  process (same worker — one socket per origin), and the `window.LiveCandles/LiveReconcile`
  bridges retire (fondation invariant 5) — a named, separable sub-slice.

## 6. Test matrix (maps §22 « hub / multi-fenêtre » — all node, fake transports)

- **Convergence property**: N sessions × random command interleavings × random ack/durable
  delays ⇒ final state ≡ the sequential reference fold (the flagship §22 row; LCG-seeded);
- crash-replay around append/compaction ⇒ prefix state + idempotent tail (REUSES the sealed
  db-writer drills, now driven through hub-core);
- two-writer fencing ⇒ exactly one writes (sealed T10, re-asserted at hub level);
- **rev-regression drill**: respawn hub on an older snapshot ⇒ sessions re-submit retained
  commands ⇒ convergence, no silent rollback;
- rebase properties: pane-local ops on disjoint sets commute (state equal under both orders);
  structural op vs in-flight local ⇒ deterministic winner + animated-reject path (refused
  surfaces once);
- undo per-actor: cross-session scenario — A's Ctrl+Z never undoes B (two sessions, scripted);
- leader: freeze/steal drill (scripted lock seams), visible-preference, orphan promotion;
- presence: death orders fuzz (lock release × port close × both) ⇒ roster always converges;
- version skew: newer hello ⇒ drain broadcast, old sessions banner state, writer lock released;
- « interaction never crosses »: a scripted drag emits 0 hub messages between down and up
  (session-level assert — the L4 wiring inherits the invariant).
- Playwright (2 pages, headed): one smoke — real SharedWorker, drag in A visible in B settled,
  undo isolation. Everything else stays node (zero flake budget).

## 7. Traps & notes

- IDB « relaxed durability » is the Chromium default — the applied/durable split is
  load-bearing, never collapse it (sealed watermarks exist for this).
- MessagePort `close` support must be re-verified per platform at implementation (the design
  note in §13bis) — the lock tombstone path must stay sufficient alone.
- Commands must stay SELF-CONTAINED (policy at dispatch — §12bis); any new command added for
  multi-window (adopt/promote) follows the sealed store's minted-ids discipline.
- Do not let the bus grow durable semantics: crosshair state is fire-and-forget; ordering
  authority is the hub's rev alone.

## 8. Sequencing

1. `hub-protocol.ts` + `hub-core.ts` + node convergence battery (against sealed store+writer).
2. `window-session.ts` (rebase/undo/regression) + cross-session properties.
3. `presence.ts` + `leader.ts` (seamed locks/ports) + drills.
4. Entries (SharedWorker + degraded) + the 2-page Playwright smoke.
5. Feed migration into the hub (separable; retires the window.* bridges).
6. UX choreography (banners, restore flow, re-dock action) — integration palier with 2b.
