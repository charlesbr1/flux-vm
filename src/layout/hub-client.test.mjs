// src/layout/hub-client.test.mjs — P7 S2 gate for the optimistic client (§13bis), driven
// against the REAL sealed hub-core as oracle (full-stack node pairing, controlled delivery
// queues on both directions): hydration + offline-first flush-at-welcome · O(1) identity-
// stable ack (no recompute, no notify) · the field-level commutation fast-path (proof by
// rebase counter) and its adversarial edges (same-pane, shared-field set-focused) · local
// drop → reject; resurrection → ack · REGRESSION re-submission of the whole ring · duplicate
// convergence on reconnect (structural refuses, positional idempotent) · purge ≤ revD ·
// stale-build · superseded → needs-reconnect · desync defense · throw-tolerant pending fold
// (the stale-sash §13bis reality) · acked entries are NEVER replayed · golden 2-runs · the
// onChange render contract.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { createHubClient } from './hub-client.ts';
import { bootHub } from './hub-core.ts';
import { createMemoryDurableStore, createMemoryLockHost, WRITER_LOCK_NAME } from './db-writer.ts';
import { applyCommand, migrateFromLegacy, STRUCTURAL, paneScope, DEFAULT_CHART_CELL_ID } from './layout-store.ts';

const initial = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
const foldCmds = (cmds) => { let s = initial(); for (const c of cmds) s = applyCommand(s, c); return s; };
const REC = (type = 'panel') => ({ type, contentRef: `ref:${type}`, linkGroup: null, alwaysSolid: false });
const SPLIT_B = { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:b', paneId: 'pane:b', paneRecord: REC(), scope: STRUCTURAL };
const FLOAT = (id, x = 10) => ({ kind: 'float-pane', paneId: id, rect: { x, y: 20, w: 200, h: 150 }, z: 1, pinned: false, paneRecord: REC('watch'), index: null, scope: paneScope(id) });
const MOVE = (id, x) => ({ kind: 'move-float', paneId: id, rect: { x, y: 40, w: 200, h: 150 }, scope: paneScope(id) });
const ZSET = (id, z) => ({ kind: 'set-float-z', paneId: id, z, scope: paneScope(id) });
const FOCUS = (id) => ({ kind: 'set-focused', paneId: id, scope: paneScope(id) });
const CLOSE = (id) => ({ kind: 'close-pane', paneId: id, scope: STRUCTURAL });
const POSE = { anchorMode: 'viewport', zNorm: 0.5, billboard: true, keepAliveIfCulled: false, anchor: { kind: 'viewport', cellFracX: 0.5, cellFracY: 0.25 } };
const POSE2 = { ...POSE, zNorm: -0.5 };

const mkIdle = () => {
  const q = [];
  return { schedule(fn) { q.push(fn); return () => { const i = q.indexOf(fn); if (i >= 0) q.splice(i, 1); }; }, fire() { for (const fn of q.splice(0)) fn(); }, pending: () => q.length };
};
const mkHub = async (over = {}, seed = {}) => {
  const store = seed.store ?? createMemoryDurableStore();
  const locks = seed.locks ?? createMemoryLockHost();
  const idle = mkIdle();
  const booted = await bootHub({ store, lockHost: locks, initial, buildSeq: over.buildSeq ?? 1, buildId: 'hb', idle });
  return { store, locks, idle, core: booted.core };
};

/** wire a client onto a hub with CONTROLLED queues both ways. holdOut ⇒ client→hub messages
 *  (hello included) park in outQ until flushOut(). Delivery hub→client is always manual. */
const wireClient = (core, ctxId, over = {}) => {
  const changes = [];
  const events = [];
  const client = createHubClient({
    ctxId, buildSeq: over.buildSeq ?? 1, buildId: 'cb', initial,
    onChange: (c) => changes.push({ structural: c.structural, scopePaneIds: c.scopePaneIds, dropped: c.droppedCmds.length, animate: c.animate, json: JSON.stringify(c.state) }),
    onEvent: (e) => events.push(e),
  });
  const inQ = [];
  const outQ = [];
  const port = { postMessage(m) { inQ.push(structuredClone(m)); } };
  core.attach(port);
  const rawSend = (msg) => core.receive(port, structuredClone(msg));
  const sendFn = over.holdOut ? (msg) => outQ.push(structuredClone(msg)) : rawSend;
  return {
    client, port, inQ, outQ, changes, events,
    connect: () => client.connect(sendFn),
    deliver: (n = Infinity) => { let k = 0; while (inQ.length && k < n) { client.handleMessage(inQ.shift()); k += 1; } },
    flushOut: (n = Infinity) => { let k = 0; while (outQ.length && k < n) { core.receive(port, outQ.shift()); k += 1; } },
    kill: () => { core.detach(port); inQ.length = 0; client.disconnected(); },
  };
};
/** S4-1 : reconnexion du MÊME client sur un core frais (respawn) — nouveau port ; les
 *  événements continuent d'arriver dans le w.events d'origine (même onEvent). */
const rewire = (core, client) => {
  const inQ = [];
  const port = { postMessage(m) { inQ.push(structuredClone(m)); } };
  core.attach(port);
  client.connect((msg) => core.receive(port, structuredClone(msg)));
  return { deliver: (n = Infinity) => { let k = 0; while (inQ.length && k < n) { client.handleMessage(inQ.shift()); k += 1; } } };
};
const sameState = (w, core, label = 'client ≡ hub') => assert.strictEqual(JSON.stringify(w.client.state()), JSON.stringify(core.state()), label);
const settle = () => new Promise((r) => setImmediate(r));
const settleDurable = async (core, rev) => { for (let i = 0; i < 200 && core.durableRev() < rev; i++) await settle(); assert.strictEqual(core.durableRev(), rev); };

describe('hub-client — hydration, offline-first, the welcome-driven flush', () => {
  test('offline dispatches apply locally; connect+welcome flushes them in order; everything converges and purges', async () => {
    const h = await mkHub();
    const w = wireClient(h.core, 'ctx:a');
    assert.strictEqual(w.client.dispatch(SPLIT_B).applied, true);
    assert.strictEqual(w.client.dispatch(FLOAT('pane:f')).applied, true);
    assert.strictEqual(w.client.pendingCount(), 2);
    assert.strictEqual(w.client.canonicalRev(), 0);

    w.connect();                                     // hello → welcome → flush (fresh seqs)
    w.deliver();                                     // welcome + both commits (acks)
    assert.strictEqual(w.client.pendingCount(), 0);
    assert.strictEqual(w.client.canonicalRev(), 2);
    sameState(w, h.core);
    await settleDurable(h.core, 2);
    w.deliver();                                     // durable watermarks
    assert.strictEqual(w.client.retainedCount(), 0);
    assert.strictEqual(w.client.durableRev(), 2);
  });

  test('seal p1 HIGH: a dispatch DURING the connect→welcome window never eager-submits — the welcome flush is the sole submitter until hydration', async () => {
    const h = await mkHub();
    const w = wireClient(h.core, 'ctx:a');           // LIVE send (submits reach the hub instantly)
    w.connect();                                     // hello processed, welcome QUEUED (not yet delivered)
    assert.strictEqual(w.client.dispatch(FLOAT('pane:f')).applied, true);   // mid-handshake gesture
    assert.strictEqual(h.core.rev(), 0, 'no eager submit before hydration');
    w.deliver();                                     // welcome → flush submits → commit → ack
    assert.strictEqual(w.client.pendingCount(), 0);
    assert.strictEqual(w.events.filter((e) => e.type === 'desync').length, 0, 'no self-inflicted desync');
    assert.strictEqual(w.events.filter((e) => e.type === 'reject').length, 0, 'no duplicate mint reject');
    sameState(w, h.core);
    assert.strictEqual(h.core.state().workspaces[0].layout.floats.length, 1, 'exactly one float');
  });

  test('a refused local dispatch never enters the ring (local-first refusal)', async () => {
    const h = await mkHub();
    const w = wireClient(h.core, 'ctx:a');
    const r = w.client.dispatch(MOVE('pane:ghost', 50));
    assert.strictEqual(r.applied, false);
    assert.ok((r.reason ?? '').length > 0);
    assert.strictEqual(w.client.pendingCount(), 0);
    assert.strictEqual(w.changes.length, 0, 'no change event for a refused dispatch');
  });
});

describe('hub-client — the O(1) identity-stable ack', () => {
  test('my ack moves the canonical boundary WITHOUT recompute: same state reference, no onChange', async () => {
    const h = await mkHub();
    const w = wireClient(h.core, 'ctx:a');
    w.connect();
    w.deliver();
    w.client.dispatch(FLOAT('pane:f'));
    w.deliver();                                     // ack float
    w.client.dispatch(MOVE('pane:f', 77));
    const ref = w.client.state();
    const changesBefore = w.changes.length;
    const rebasesBefore = w.client.rebaseCount();
    w.deliver();                                     // ack move
    assert.strictEqual(w.client.state(), ref, 'IDENTITY-stable: the very same reference');
    assert.strictEqual(w.changes.length, changesBefore, 'no onChange on a clean ack');
    assert.strictEqual(w.client.rebaseCount(), rebasesBefore, 'no rebase on a clean ack');
    assert.strictEqual(w.client.canonicalRev(), 2);
    assert.strictEqual(w.client.pendingCount(), 0);
    sameState(w, h.core);
  });
});

describe('hub-client — the commutation fast-path (field-level whitelist)', () => {
  test('a whitelisted disjoint foreign commit applies in place (zero rebase, pane-scoped change); a shared-field kind rebases', async () => {
    const h = await mkHub();
    const a = wireClient(h.core, 'ctx:a', { holdOut: true });
    const b = wireClient(h.core, 'ctx:b');
    b.connect(); b.deliver();
    b.client.dispatch(FLOAT('pane:f1', 10));
    b.client.dispatch(FLOAT('pane:f2', 300));
    b.deliver();
    a.connect(); a.flushOut(1);                      // hello only
    a.deliver();                                     // welcome (rev 2)
    a.client.dispatch(MOVE('pane:f2', 555));         // pending, HELD from the hub
    assert.strictEqual(a.client.pendingCount(), 1);

    b.client.dispatch(ZSET('pane:f1', 9));           // foreign, whitelisted, disjoint
    a.deliver();
    assert.strictEqual(a.client.rebaseCount(), 0, 'fast-path: zero rebase');
    const last = a.changes[a.changes.length - 1];
    assert.deepStrictEqual({ structural: last.structural, scope: last.scopePaneIds }, { structural: false, scope: ['pane:f1'] });
    const st = a.client.state();
    const ws = st.workspaces[0].layout;
    assert.strictEqual(ws.floats.find((f) => f.id === 'pane:f1').z, 9, 'foreign z landed');
    assert.strictEqual(ws.floats.find((f) => f.id === 'pane:f2').x, 555, 'my optimistic move survived');

    b.client.dispatch(FOCUS('pane:f1'));             // shared-field kind — NEVER fast
    a.deliver();
    assert.strictEqual(a.client.rebaseCount(), 1, 'set-focused forces the rebase');
    a.flushOut();                                    // my move reaches the hub
    a.deliver();                                     // my ack
    b.deliver();                                     // B catches up on its acks + my commit
    sameState(a, h.core, 'A ≡ hub');
    sameState(b, h.core, 'B ≡ hub');
  });

  test('same-pane foreign commit is NOT fast — the rebase keeps MY pending last, matching the hub verdict order', async () => {
    const h = await mkHub();
    const a = wireClient(h.core, 'ctx:a', { holdOut: true });
    const b = wireClient(h.core, 'ctx:b');
    b.connect(); b.deliver();
    b.client.dispatch(FLOAT('pane:f1', 10));
    b.deliver();
    a.connect(); a.flushOut(1); a.deliver();
    a.client.dispatch(MOVE('pane:f1', 111));         // pending on the SAME pane, held
    b.client.dispatch(MOVE('pane:f1', 999));         // foreign move, same pane
    a.deliver();
    assert.strictEqual(a.client.rebaseCount(), 1, 'same pane ⇒ full rebase');
    assert.strictEqual(a.client.state().workspaces[0].layout.floats[0].x, 111, 'my pending replays LAST locally');
    a.flushOut();                                    // hub processes my move after the foreign one
    a.deliver();                                     // ack
    sameState(a, h.core, 'mine-last on both sides');
    assert.strictEqual(h.core.state().workspaces[0].layout.floats[0].x, 111);
  });
});

describe('hub-client — local drop, reject, resurrection', () => {
  test('a foreign structural close drops my pending locally (animated); the hub reject then converges', async () => {
    const h = await mkHub();
    const a = wireClient(h.core, 'ctx:a', { holdOut: true });
    const b = wireClient(h.core, 'ctx:b');
    b.connect(); b.deliver();
    b.client.dispatch(FLOAT('pane:f1', 10));
    b.deliver();
    a.connect(); a.flushOut(1); a.deliver();
    a.client.dispatch(MOVE('pane:f1', 200));         // held
    b.client.dispatch(CLOSE('pane:f1'));
    a.deliver();                                     // rebase: my move's target is gone
    const drop = a.changes[a.changes.length - 1];
    assert.deepStrictEqual({ structural: drop.structural, dropped: drop.dropped, animate: drop.animate }, { structural: true, dropped: 1, animate: true });
    a.flushOut();                                    // hub refuses the stale move
    a.deliver();                                     // reject
    assert.deepStrictEqual(a.events.filter((e) => e.type === 'reject').length, 1);
    assert.strictEqual(a.client.pendingCount(), 0);
    sameState(a, h.core);
  });

  test('resurrection: close then re-create makes my dropped pending REAPPEAR at rebase, then ack lands clean O(1)', async () => {
    const h = await mkHub();
    const a = wireClient(h.core, 'ctx:a', { holdOut: true });
    const b = wireClient(h.core, 'ctx:b');
    b.connect(); b.deliver();
    b.client.dispatch(FLOAT('pane:fX', 10));
    b.deliver();
    a.connect(); a.flushOut(1); a.deliver();
    a.client.dispatch(MOVE('pane:fX', 321));         // held
    b.client.dispatch(CLOSE('pane:fX'));
    a.deliver();                                     // dropped locally
    assert.strictEqual(a.client.state().workspaces[0].layout.floats.length, 0);
    b.client.dispatch(FLOAT('pane:fX', 50));         // re-created
    a.deliver();                                     // rebase → my move RESURRECTS
    assert.strictEqual(a.client.state().workspaces[0].layout.floats[0].x, 321, 'the pending re-applied');
    const changesBefore = a.changes.length;
    a.flushOut();                                    // hub applies my move over the re-created pane
    a.deliver();                                     // ACK — clean O(1) (not locally dropped anymore)
    assert.strictEqual(a.changes.length, changesBefore, 'clean ack after resurrection: no notify');
    sameState(a, h.core);
    assert.strictEqual(h.core.state().workspaces[0].layout.floats[0].x, 321);
  });

  test('throw-tolerance: a pending sash gone stale (§13bis) survives the fold, drops, and the hub reject converges', async () => {
    const h = await mkHub();
    const a = wireClient(h.core, 'ctx:a', { holdOut: true });
    const b = wireClient(h.core, 'ctx:b');
    b.connect(); b.deliver();
    a.connect(); a.flushOut(1); a.deliver();
    a.client.dispatch(SPLIT_B);                      // makes the root a 2-child branch — held
    a.flushOut(); a.deliver();                       // committed + acked (canonical has the branch)
    b.deliver();                                     // B learns cell:b exists (else its close refuses locally)
    a.client.dispatch({ kind: 'sash', branchPath: [], seam: 0, deltaFraction: 0.1, scope: STRUCTURAL });  // valid NOW, held
    b.client.dispatch({ kind: 'close-cell', cellId: 'cell:b', scope: STRUCTURAL });   // root collapses to a leaf
    a.deliver();                                     // rebase: the sash replay THROWS (path walks a leaf) — must not kill the client
    const drop = a.changes[a.changes.length - 1];
    assert.deepStrictEqual({ dropped: drop.dropped, animate: drop.animate }, { dropped: 1, animate: true });
    a.flushOut();                                    // hub answers 'error: …' reject
    a.deliver();
    assert.match(a.events.find((e) => e.type === 'reject').reason, /^error: /);
    sameState(a, h.core);
  });
});

describe('hub-client — the §13bis ring: purge, regression, duplicates, no acked replay', () => {
  test('acked-not-durable entries are retained until durable ≥ rev, then purged (≤, not <)', async () => {
    const store = createMemoryDurableStore();
    const gate = store.gate();
    const h = await mkHub({}, { store });
    const w = wireClient(h.core, 'ctx:a');
    w.connect(); w.deliver();
    w.client.dispatch(SPLIT_B);
    w.client.dispatch(FLOAT('pane:f'));
    w.deliver();                                     // both acked (applied), durability gated
    assert.strictEqual(w.client.retainedCount(), 2);
    assert.strictEqual(w.client.durableRev(), 0);
    gate.open();
    await settleDurable(h.core, 2);
    w.deliver();                                     // durable{...2}
    assert.strictEqual(w.client.durableRev(), 2);
    assert.strictEqual(w.client.retainedCount(), 0, 'purged exactly at rev == revD');
  });

  test('REGRESSION: the hub respawns empty — the whole retained ring re-submits in order and converges', async () => {
    const store = createMemoryDurableStore();
    store.gate();                                    // durability never advances — ring fully retained
    const h1 = await mkHub({}, { store });
    const w = wireClient(h1.core, 'ctx:a');
    w.connect(); w.deliver();
    w.client.dispatch(SPLIT_B);
    w.client.dispatch(FLOAT('pane:f'));
    w.client.dispatch(MOVE('pane:f', 88));
    w.deliver();                                     // 3 acks — retained 3 (nothing durable)
    assert.strictEqual(w.client.retainedCount(), 3);
    const wanted = JSON.stringify(w.client.state());
    h1.core.dispose();
    w.kill();

    const h2 = await mkHub();                        // fresh empty hub — rev 0 < lastSeen 3
    const w2c = w.client;
    const inQ2 = [];
    const port2 = { postMessage(m) { inQ2.push(structuredClone(m)); } };
    h2.core.attach(port2);
    w2c.connect((msg) => h2.core.receive(port2, structuredClone(msg)));
    while (inQ2.length) w2c.handleMessage(inQ2.shift());
    assert.strictEqual(w2c.pendingCount(), 0, 'everything re-acked');
    assert.strictEqual(JSON.stringify(w2c.state()), wanted, 'the session SURVIVED the hub loss via the ring');
    assert.strictEqual(JSON.stringify(h2.core.state()), wanted);
  });

  test('seal p6 MED: welcome watermarks must cohere (durableRev ≤ rev) and a post-hydration welcome DROPS — the ring survives to the regression', async () => {
    const store = createMemoryDurableStore();
    store.gate();                                    // real durables never arrive
    const h1 = await mkHub({}, { store });
    const w = wireClient(h1.core, 'ctx:a');
    w.connect(); w.deliver();                        // hydrated at rev 0
    w.client.dispatch(SPLIT_B);
    w.client.dispatch(FLOAT('pane:f'));
    w.deliver();                                     // acked ×2, retained, durable 0
    const wanted = JSON.stringify(w.client.state());
    // the duplicated-welcome vector: real-looking state and a COHERENT watermark pair
    // (durableRev == rev passes the door) that would still purge acked-NOT-durable entries
    w.client.handleMessage({ t: 'welcome', v: 1, line: 1, rev: 2, durableRev: 2, buildSeq: 1, state: structuredClone(w.client.state()) });
    assert.strictEqual(w.client.retainedCount(), 2, 'a post-hydration welcome never re-adopts watermarks');
    assert.strictEqual(w.client.durableRev(), 0, 'watermark not poisoned');
    h1.core.dispose(); w.kill();

    // the forged FIRST-welcome vector: incoherent pair refused at the gate
    const h2 = await mkHub();
    const fresh = wireClient(h2.core, 'ctx:x', { holdOut: true });
    fresh.connect();
    fresh.client.handleMessage({ t: 'welcome', v: 1, line: 1, rev: 2, durableRev: 999, buildSeq: 1, state: initial() });
    assert.strictEqual(fresh.client.canonicalRev(), 0, 'durableRev > rev is forged by construction — refused');
    // seal p9 LOW: a non-integer buildSeq drops the frame — stale-build compares it and
    // re-emits it into an event field TYPED number (the S3 banner contract)
    fresh.client.handleMessage({ t: 'welcome', v: 1, line: 1, rev: 0, durableRev: 0, buildSeq: '999', state: initial() });
    assert.strictEqual(fresh.client.canonicalRev(), 0, 'string buildSeq refused');
    assert.strictEqual(fresh.client.staleBuild(), false, 'no stale flip from a forged type');
    assert.strictEqual(fresh.events.filter((e) => e.type === 'stale-build').length, 0);
    // [R40] F6: the WIRE door shares the DISK judge (isDurableRev — SAFE integer, uint).
    // Pre-fix it said Number.isInteger without >= 0 on rev/durableRev: the exact divergence
    // R39 paid on the disk side ({rev:1e21} ⇒ rev+1 === rev ⇒ a frozen client cursor;
    // a NEGATIVE rev would sit below every retained seq and stop the ring purging).
    for (const [label, over] of [
      ['rev 1e21 (unsafe)', { rev: 1e21, durableRev: 1e21 }],
      ['rev négatif', { rev: -1, durableRev: -1 }],
      ['durableRev négatif', { rev: 0, durableRev: -1 }],
      ['line 1e21 (unsafe)', { line: 1e21 }],
      ['line négative', { line: -1 }],
    ]) {
      fresh.client.handleMessage({ t: 'welcome', v: 1, line: 1, rev: 0, durableRev: 0, buildSeq: 1, state: initial(), ...over });
      assert.strictEqual(fresh.client.canonicalRev(), 0, `${label} : welcome REFUSÉ au portillon`);
      assert.strictEqual(fresh.client.durableRev(), 0, `${label} : le curseur du client n'est jamais empoisonné`);
    }
    // CONTRÔLE : le même welcome, scalaires LÉGAUX, hydrate (la porte ne sur-rejette pas)
    fresh.client.handleMessage({ t: 'welcome', v: 1, line: 1, rev: 3, durableRev: 2, buildSeq: 1, state: initial() });
    assert.strictEqual(fresh.client.canonicalRev(), 3, 'contrôle : un welcome sain hydrate');

    // and the phase-1 ring still saves the session on the empty respawn
    const inQ2 = [];
    const port2 = { postMessage(m) { inQ2.push(structuredClone(m)); } };
    h2.core.attach(port2);
    w.client.connect((msg) => h2.core.receive(port2, structuredClone(msg)));
    while (inQ2.length) w.client.handleMessage(inQ2.shift());
    assert.strictEqual(JSON.stringify(h2.core.state()), wanted, 'zero silent loss');
  });

  test('[R41] F5 — TOUTES les portes de fil partagent le juge SÛR : le gel silencieux du curseur (commit 2^53) et ses sœurs (reject/superseded/buildSeq) sont morts', async () => {
    // La chaîne P8b mesurée : welcome{rev: 2^53-1} passe la porte durcie [R40] (elle est
    // SAFE), puis commit{rev: 2^53} passait la porte commit (restée isInteger) et
    // rev+1===rev GELAIT le curseur SANS desync — commits suivants acceptés au MÊME rev,
    // ring §13bis empoisonné, zéro signal. Un desync se répare ; un gel silencieux ment
    // pour toujours. Le juge est UN (isUint ≡ isDurableRev, hub-protocol) — plus jamais
    // une re-formulation qui omet isSafeInteger (leçons 35/37). M-R41-COMMIT-DOOR.
    const h = await mkHub();
    const w = wireClient(h.core, 'ctx:frz', { holdOut: true });
    w.connect();
    const MAXS = Number.MAX_SAFE_INTEGER;            // 2^53-1 : LÉGAL au portillon (SAFE)
    w.client.handleMessage({ t: 'welcome', v: 1, line: 1, rev: MAXS, durableRev: 0, buildSeq: 1, state: initial() });
    assert.strictEqual(w.client.canonicalRev(), MAXS, 'précondition : hydraté au bord du domaine sûr');
    const FRZ = { kind: 'set-focused', paneId: null, scope: STRUCTURAL };
    for (let i = 0; i < 4; i++) w.client.handleMessage({ t: 'commit', rev: 2 ** 53, cmd: structuredClone(FRZ), srcCtxId: 'x', seq: 7 + i });
    assert.strictEqual(w.client.canonicalRev(), MAXS, 'commit{2^53} REFUSÉ au portillon — avant : 4 commits acceptés au même rev, le curseur gelé');
    assert.strictEqual(w.events.filter((e) => e.type === 'desync').length, 0, 'refus = drop, jamais un desync fantôme');
    // …reject.seq — avant : head.seq(1) !== 2^53 ⇒ desync + needs-reconnect forcés par du garbage pur
    const h2 = await mkHub();
    const c = wireClient(h2.core, 'ctx:rj');
    c.connect(); c.deliver();
    c.client.dispatch(SPLIT_B);                      // un pending réel en tête de ring
    c.client.handleMessage({ t: 'reject', seq: 2 ** 53, rev: 0, reason: 'forgé' });
    assert.strictEqual(c.events.filter((e) => e.type === 'desync').length, 0, 'reject{seq 2^53} : drop silencieux, jamais un desync');
    assert.strictEqual(c.client.pendingCount(), 1, 'le ring est intact');
    // …superseded.byBuildSeq — avant : stale latché À VIE (bannière + no-follow structurel)
    c.client.handleMessage({ t: 'superseded', byBuildSeq: 2 ** 53 });
    assert.strictEqual(c.client.staleBuild(), false, 'byBuildSeq 2^53 : JAMAIS stale — la fenêtre reste re-connectable');
    assert.strictEqual(c.events.filter((e) => e.type === 'needs-reconnect').length, 1, 'le needs-reconnect nu survit (lecture défensive intacte)');
    // …welcome.buildSeq — avant : hydraté ET stale-briqué d'un coup par un premier welcome forgé
    const f2 = wireClient(h2.core, 'ctx:bs', { holdOut: true });
    f2.connect();
    f2.client.handleMessage({ t: 'welcome', v: 1, line: 1, rev: 0, durableRev: 0, buildSeq: 2 ** 53, state: initial() });
    assert.strictEqual(f2.client.canonicalRev(), 0, 'welcome{buildSeq 2^53} refusé ENTIER (le juge couvre le 4e scalaire du welcome)');
    assert.strictEqual(f2.client.staleBuild(), false, 'pas de bannière stale sur un scalaire forgé');
    // CONTRÔLES (non-surrejet) : les mêmes frames aux scalaires légaux gardent leur effet
    f2.client.handleMessage({ t: 'welcome', v: 1, line: 1, rev: 0, durableRev: 0, buildSeq: 2, state: initial() });
    assert.strictEqual(f2.client.staleBuild(), true, 'contrôle : un buildSeq légal plus neuf déclenche la bannière');
    c.client.handleMessage({ t: 'superseded', byBuildSeq: 2 });
    assert.strictEqual(c.client.staleBuild(), true, 'contrôle : un byBuildSeq légal latche stale');
  });

  test('seal p6 LOW: the fast-path change event reports the REAL mutated pane, never the self-declared scope', async () => {
    const h = await mkHub();
    const a = wireClient(h.core, 'ctx:a');
    const b = wireClient(h.core, 'ctx:b');
    a.connect(); a.deliver();
    b.connect(); b.deliver();
    b.client.dispatch(FLOAT('pane:Y', 10));
    a.deliver();
    // lying frame: mutates Y, declares Z — no pendings so the fast path runs
    a.client.handleMessage({ t: 'commit', rev: 2, cmd: { kind: 'move-float', paneId: 'pane:Y', rect: { x: 999, y: 40, w: 200, h: 150 }, scope: { structural: false, paneIds: ['pane:Z'] } }, srcCtxId: 'x', seq: 9 });
    const last = a.changes[a.changes.length - 1];
    assert.deepStrictEqual({ structural: last.structural, scope: last.scopePaneIds }, { structural: false, scope: ['pane:Y'] }, 'the render is pointed at the pane that MOVED');
    assert.strictEqual(a.client.state().workspaces[0].layout.floats[0].x, 999);
  });

  test('fast-path completeness: pin-float / update-spatial / set-pane-meta as foreign disjoint commits stay fast (and lift-spatial rebases)', async () => {
    const h = await mkHub();
    const a = wireClient(h.core, 'ctx:a', { holdOut: true });
    const b = wireClient(h.core, 'ctx:b');
    b.connect(); b.deliver();
    b.client.dispatch(FLOAT('pane:f1', 10));
    b.client.dispatch(FLOAT('pane:f2', 300));
    b.deliver();
    a.connect(); a.flushOut(1); a.deliver();
    a.client.dispatch(MOVE('pane:f2', 555));         // pending on f2, held — all foreign traffic targets f1
    const r0 = a.client.rebaseCount();

    b.client.dispatch({ kind: 'pin-float', paneId: 'pane:f1', pinned: true, scope: paneScope('pane:f1') });
    a.deliver();
    assert.strictEqual(a.client.rebaseCount(), r0, 'pin-float rides the fast path');
    assert.deepStrictEqual(a.changes[a.changes.length - 1].scopePaneIds, ['pane:f1']);

    b.client.dispatch({ kind: 'lift-spatial', paneId: 'pane:f1', placement: POSE, paneRecord: null, index: null, scope: paneScope('pane:f1') });
    a.deliver();
    assert.strictEqual(a.client.rebaseCount(), r0 + 1, 'lift-spatial (a placement change) is NOT whitelisted');

    b.client.dispatch({ kind: 'update-spatial', paneId: 'pane:f1', placement: POSE2, scope: paneScope('pane:f1') });
    a.deliver();
    assert.strictEqual(a.client.rebaseCount(), r0 + 1, 'update-spatial rides the fast path');

    b.client.dispatch({ kind: 'set-pane-meta', paneId: 'pane:f1', linkGroup: 'g2', alwaysSolid: false, scope: paneScope('pane:f1') });
    a.deliver();
    assert.strictEqual(a.client.rebaseCount(), r0 + 1, 'set-pane-meta rides the fast path');

    a.flushOut(); a.deliver(); b.deliver();
    sameState(a, h.core, 'A ≡ hub');
    sameState(b, h.core, 'B ≡ hub');
  });

  test('seal p5 MED: a forged durable watermark BEYOND canonicalRev never purges the ring — the §13bis net survives to the regression', async () => {
    const store = createMemoryDurableStore();
    store.gate();                                    // real durables never arrive
    const h1 = await mkHub({}, { store });
    const w = wireClient(h1.core, 'ctx:a');
    w.connect(); w.deliver();
    w.client.dispatch(SPLIT_B);                      // rev 1
    w.client.dispatch(FLOAT('pane:f'));              // rev 2
    w.deliver();                                     // both acked, retained
    assert.strictEqual(w.client.retainedCount(), 2);
    const wanted = JSON.stringify(w.client.state());
    w.client.handleMessage({ t: 'durable', revD: 999 });          // the over-purge forge
    assert.strictEqual(w.client.retainedCount(), 2, 'the forged watermark never purged the net');
    assert.strictEqual(w.client.durableRev(), 0);
    h1.core.dispose(); w.kill();

    const h2 = await mkHub();                        // respawn empty — the ring must save the session
    const inQ2 = [];
    const port2 = { postMessage(m) { inQ2.push(structuredClone(m)); } };
    h2.core.attach(port2);
    w.client.connect((msg) => h2.core.receive(port2, structuredClone(msg)));
    while (inQ2.length) w.client.handleMessage(inQ2.shift());
    assert.strictEqual(JSON.stringify(w.client.state()), wanted, 'everything re-submitted — zero silent loss');
    assert.strictEqual(JSON.stringify(h2.core.state()), wanted);
  });

  test('seal p7 HIGH: a DIVERGENT-line regression loses NOTHING — the whole ring re-submits even when another window recovered first', async () => {
    const store = createMemoryDurableStore();
    store.gate();                                    // nothing ever durable — the §13bis worst case
    const h1 = await mkHub({}, { store });
    const a = wireClient(h1.core, 'ctx:a');
    const b = wireClient(h1.core, 'ctx:b');
    a.connect(); a.deliver();
    b.connect(); b.deliver();
    a.client.dispatch(FLOAT('pane:a1', 10));         // revs 1,2 — A's work
    a.client.dispatch(FLOAT('pane:a2', 20));
    b.client.dispatch(FLOAT('pane:b1', 30));         // revs 3,4,5 — B's work
    b.client.dispatch(FLOAT('pane:b2', 40));
    b.client.dispatch(FLOAT('pane:b3', 50));
    a.deliver(); b.deliver();                        // both see rev 5; retained a:2, b:3
    assert.strictEqual(a.client.retainedCount(), 2);
    assert.strictEqual(b.client.retainedCount(), 3);
    h1.core.dispose(); a.kill(); b.kill();

    const h2 = await mkHub();                        // respawn EMPTY (rev 0)
    // B reconnects FIRST: its ring repopulates the LOW revs with B's commands (divergent line)
    const wireTo = (client) => {
      const q = [];
      const port = { postMessage(m) { q.push(structuredClone(m)); } };
      h2.core.attach(port);
      client.connect((msg) => h2.core.receive(port, structuredClone(msg)));
      return { q, drain: () => { while (q.length) client.handleMessage(q.shift()); } };
    };
    const wb = wireTo(b.client); wb.drain();
    assert.strictEqual(h2.core.rev(), 3, 'B recovered first — revs 1-3 are now B commands');
    // A reconnects: welcome.rev 3 < lastSeen 5 — a rev filter would DROP a1/a2 (≤ 3) as
    // « covered » though the divergent snapshot does NOT contain them: silent loss
    const wa = wireTo(a.client); wa.drain(); wb.drain();
    const floats = h2.core.state().workspaces[0].layout.floats.map((f) => f.id).sort();
    assert.deepStrictEqual(floats, ['pane:a1', 'pane:a2', 'pane:b1', 'pane:b2', 'pane:b3'], 'ZERO loss — A re-asserted its ring');
    assert.strictEqual(JSON.stringify(a.client.state()), JSON.stringify(h2.core.state()));
    assert.strictEqual(JSON.stringify(b.client.state()), JSON.stringify(h2.core.state()));
  });

  test('seal p11 LOW: hydration redefines the rev line — a loss-free SECOND reconnect after a reconciled regression never re-submits', async () => {
    const store = createMemoryDurableStore();
    store.gate();
    const h1 = await mkHub({}, { store });
    const a = wireClient(h1.core, 'ctx:a');
    const b = wireClient(h1.core, 'ctx:b');
    a.connect(); a.deliver();
    b.connect(); b.deliver();
    a.client.dispatch(FLOAT('pane:a1', 10));         // rev 1 — A's only work
    b.client.dispatch(FLOAT('pane:b1', 30));         // revs 2,3 — foreign traffic raising A.lastSeen
    b.client.dispatch(FLOAT('pane:b2', 40));
    a.deliver();                                     // A sees rev 3 (the doomed line's top)
    h1.core.dispose(); a.kill(); b.kill();

    const h2 = await mkHub();                        // respawn empty
    const wireTo = (client) => {
      const q = [];
      const port = { postMessage(m) { q.push(structuredClone(m)); } };
      h2.core.attach(port);
      client.connect((msg) => h2.core.receive(port, structuredClone(msg)));
      return { q, port, drain: () => { while (q.length) client.handleMessage(q.shift()); } };
    };
    const w1 = wireTo(a.client); w1.drain();         // TRUE regression: A re-submits its ring
    assert.strictEqual(h2.core.rev(), 1, 'A alone recovered its single float');
    const rejectsAfterFirst = a.events.filter((e) => e.type === 'reject').length;

    h2.core.detach(w1.port); a.client.disconnected();
    const w2 = wireTo(a.client); w2.drain();         // loss-free SECOND reconnect to the SAME hub
    assert.strictEqual(h2.core.rev(), 1, 'no spurious re-submission — the hub never re-heard anything');
    assert.strictEqual(a.events.filter((e) => e.type === 'reject').length, rejectsAfterFirst, 'zero dup rejects (the dead line\'s ghost is gone)');
    assert.strictEqual(JSON.stringify(a.client.state()), JSON.stringify(h2.core.state()));
  });

  test('seals p4/p7 tradeoff pinned: a SAME-line regression re-asserts a superseded positional VISIBLY (commit broadcast, animated) — never silently either way', async () => {
    const store = createMemoryDurableStore();
    store.gate();                                    // A never learns its commands became durable
    const h1 = await mkHub({}, { store });
    const a = wireClient(h1.core, 'ctx:a');
    const b = wireClient(h1.core, 'ctx:b');
    a.connect(); a.deliver();
    b.connect(); b.deliver();
    a.client.dispatch(FLOAT('pane:f', 10));          // rev 1 (A)
    a.client.dispatch(MOVE('pane:f', 88));           // rev 2 (A) — the stale value
    a.deliver(); b.deliver();
    b.client.dispatch(MOVE('pane:f', 100));          // rev 3 (B) supersedes A's move
    b.client.dispatch(FLOAT('pane:g', 40));          // rev 4 (B) — will be lost in the crash
    a.deliver();                                     // A folds 3,4 → lastSeen 4
    assert.strictEqual(a.client.retainedCount(), 2, 'ring holds A rev1+rev2 (durables never arrived)');
    h1.core.dispose(); a.kill();

    // the hub respawns on a snapshot at rev 3: x=100 is INSIDE it, rev 4 is lost
    const store2 = createMemoryDurableStore();
    await store2.writeSnapshot({ rev: 3, state: foldCmds([FLOAT('pane:f', 10), MOVE('pane:f', 88), MOVE('pane:f', 100)]) });
    const h2 = await mkHub({}, { store: store2 });
    assert.strictEqual(h2.core.rev(), 3);
    const inQ2 = [];
    const port2 = { postMessage(m) { inQ2.push(structuredClone(m)); } };
    h2.core.attach(port2);
    a.client.connect((msg) => h2.core.receive(port2, structuredClone(msg)));
    while (inQ2.length) a.client.handleMessage(inQ2.shift());
    assert.strictEqual(a.client.pendingCount(), 0);
    // the pinned TRADEOFF: the whole ring re-submitted — the FLOAT dup refused by mint
    // (loud reject), and A's stale MOVE re-asserted OVER the superseded x=100 as a NEW
    // broadcast commit (visible, animated, redoable) — the §13bis-literal behaviour. The
    // silent alternative (rev filtering) loses work on divergent lines — worse. A rev-line
    // EPOCH in the welcome (S3+ protocol hardening) is what separates the two cases for real.
    assert.strictEqual(a.events.filter((e) => e.type === 'reject').length, 1, 'the structural dup refused loudly');
    const x = h2.core.state().workspaces[0].layout.floats.find((f) => f.id === 'pane:f').x;
    assert.strictEqual(x, 88, 'the retained gesture re-asserted VISIBLY (a new commit, not a silent anything)');
    assert.strictEqual(JSON.stringify(a.client.state()), JSON.stringify(h2.core.state()));
  });

  test('duplicates on a normal reconnect: a committed-but-unacked structural REFUSES (minted id), a positional one is idempotent', async () => {
    const h = await mkHub();
    const w = wireClient(h.core, 'ctx:a');
    w.connect(); w.deliver();
    w.client.dispatch(FLOAT('pane:Z'));              // hub commits it…
    w.client.dispatch(MOVE('pane:Z', 424));          // …and this one too
    assert.strictEqual(h.core.rev(), 2);
    w.kill();                                        // …but BOTH acks die with the port

    const inQ2 = [];
    const port2 = { postMessage(m) { inQ2.push(structuredClone(m)); } };
    h.core.attach(port2);
    w.client.connect((msg) => h.core.receive(port2, structuredClone(msg)));
    while (inQ2.length) w.client.handleMessage(inQ2.shift());
    assert.strictEqual(w.client.pendingCount(), 0);
    const floats = h.core.state().workspaces[0].layout.floats;
    assert.strictEqual(floats.length, 1, 'exactly ONE pane:Z (the structural dup refused)');
    assert.strictEqual(floats[0].x, 424, 'the positional dup was idempotent');
    assert.strictEqual(JSON.stringify(w.client.state()), JSON.stringify(h.core.state()));
  });

  test('acked entries are NEVER replayed into the optimistic fold (a replay would visibly resurrect the OLD value)', async () => {
    const store = createMemoryDurableStore();
    store.gate();                                    // keep the acked segment retained
    const h = await mkHub({}, { store });
    const a = wireClient(h.core, 'ctx:a');
    const b = wireClient(h.core, 'ctx:b');
    a.connect(); a.deliver();
    b.connect(); b.deliver();
    a.client.dispatch(FLOAT('pane:f', 5));
    a.client.dispatch(MOVE('pane:f', 88));           // the retained value a replay would resurrect
    a.deliver();                                     // both acked, retained (durability gated)
    assert.strictEqual(a.client.retainedCount(), 2);
    b.deliver();
    b.client.dispatch(MOVE('pane:f', 10));           // foreign newer position (same pane — fast for A: no pendings)
    a.deliver();
    b.client.dispatch(FOCUS('pane:f'));              // NOT whitelisted → forces the full rebase in A
    a.deliver();
    assert.ok(a.client.rebaseCount() >= 1);
    const x = a.client.state().workspaces[0].layout.floats.find((f) => f.id === 'pane:f').x;
    assert.strictEqual(x, 10, 'a fold replaying the retained acked MOVE would resurrect x=88');
    sameState(a, h.core, 'no double-apply while retained');
  });

  test('seal p2 MED: a forged commit without a shaped scope DROPS at the door — no throw, canonical untouched, desync on the next legit commit', async () => {
    const h = await mkHub();
    const a = wireClient(h.core, 'ctx:a');
    const b = wireClient(h.core, 'ctx:b');
    a.connect(); a.deliver();
    b.connect(); b.deliver();
    b.client.dispatch(FLOAT('pane:f', 5));
    a.deliver();                                     // rev 1 legit
    a.client.handleMessage({ t: 'commit', rev: 2, cmd: { kind: 'set-float-z', paneId: 'pane:f', z: 5 }, srcCtxId: 'x', seq: 1 });          // scope missing
    a.client.dispatch(MOVE('pane:f', 60));           // one pending, then the paneIds-missing variant
    a.client.handleMessage({ t: 'commit', rev: 2, cmd: { kind: 'set-float-z', paneId: 'pane:f', z: 7, scope: { structural: false } }, srcCtxId: 'x', seq: 2 });
    assert.strictEqual(a.client.canonicalRev(), 1, 'forged frames never folded');
    assert.strictEqual(a.events.filter((e) => e.type === 'desync').length, 0, 'dropped silently at the door');
    b.client.dispatch(ZSET('pane:f', 3));            // legit stream continues — no gap, life goes on
    a.deliver();                                     // my move's ack (rev 2) + the zset (rev 3)
    assert.strictEqual(a.client.canonicalRev(), 3);
    assert.strictEqual(a.client.pendingCount(), 0);
    const f = a.client.state().workspaces[0].layout.floats[0];
    assert.deepStrictEqual({ x: f.x, z: f.z }, { x: 60, z: 3 });
    sameState(a, h.core);
  });
});

describe('hub-client — skew, supersession, desync defense', () => {
  test('seal S4-3 p4 HIGH: desync nulls send BEFORE the emits — the synchronous re-wire from needs-reconnect keeps the FRESH port alive in write', () => {
    // Measured pre-fix on the full funnel: the reconnection policy (hub-window-boot) calls
    // wire() synchronously FROM the needs-reconnect emit; the trailing `send = null` then
    // erased the fresh port's send — the window came back rostered, welcomed, hydrated, and
    // WRITE-DEAD for the whole session (20 dispatches: hub rev 0→0, pending=20, zero events,
    // 0/20 in the durable journal; flush at unload is a no-op by contract ⇒ tab close =
    // loss). The superseded arm always nulled first; this pins desync to the same
    // discipline. Both behaviors passed the whole suite before this witness (zero gate).
    const sent2 = [];
    const client = createHubClient({
      ctxId: 'W', buildSeq: 1, buildId: 'cb', initial, visible: true,
      onChange: () => {},
      onEvent: (ev) => {
        if (ev.type === 'needs-reconnect') client.connect((m) => sent2.push(m));   // the policy, synchronous
      },
    });
    client.connect(() => {});                        // port 1 — its frames are irrelevant here
    client.handleMessage({ t: 'welcome', v: 1, line: 0, rev: 0, durableRev: 0, buildSeq: 1, state: initial() });
    // a rev gap (commit rev 5 on a rev-0 client) enters the desync recovery
    client.handleMessage({ t: 'commit', rev: 5, srcCtxId: 'peer', seq: 1, cmd: FOCUS('pane:zz') });
    assert.strictEqual(sent2.length, 1, 'the fresh port helloed through the synchronous re-wire');
    client.handleMessage({ t: 'welcome', v: 1, line: 0, rev: 5, durableRev: 5, buildSeq: 1, state: initial() });
    client.dispatch({ kind: 'set-focused', paneId: null, scope: STRUCTURAL });
    assert.strictEqual(sent2.length, 2, 'the dispatch SUBMITS on the fresh port — send survived the recovery');
    assert.strictEqual(sent2[1].t, 'submit');
    client.dispose();
  });

  test('a newer hub flags stale-build (banner source), never blocks', async () => {
    const h = await mkHub({ buildSeq: 5 });
    const w = wireClient(h.core, 'ctx:a');
    w.connect(); w.deliver();
    assert.strictEqual(w.client.staleBuild(), true);
    assert.deepStrictEqual(w.events[0], { type: 'stale-build', hubBuildSeq: 5 });
    assert.strictEqual(w.client.dispatch(FLOAT('pane:f')).applied, true, 'stale ≠ blocked');
  });

  test('sceau p1 — superseded byBuildSeq PLUS NEUF ⇒ latch stale + stale-build AVANT needs-reconnect', async () => {
    const h = await mkHub();                         // hub et client same-build
    const w = wireClient(h.core, 'ctx:a');
    w.connect(); w.deliver();
    assert.strictEqual(w.client.staleBuild(), false, 'welcomée same-build : pas stale');
    w.client.handleMessage({ t: 'superseded', byBuildSeq: 7 });
    assert.strictEqual(w.client.staleBuild(), true, 'drainée par 7 > mien ⇒ périmée (bannière)');
    const types = w.events.map((e) => e.type);
    const iStale = types.indexOf('stale-build');
    const iRec = types.indexOf('needs-reconnect');
    assert.ok(iStale !== -1 && iRec !== -1 && iStale < iRec,
      'stale-build ÉMIS AVANT needs-reconnect — le garde de reconnexion lit le latch à jour, la boucle meurt');
    assert.deepStrictEqual(w.events[iStale], { type: 'stale-build', hubBuildSeq: 7 });
  });

  test('sceau p1 — portes byBuildSeq : ==mien (MON drain) / absent (down-level) / garbage / 0 (fail-stop) ⇒ jamais stale', async () => {
    for (const frame of [
      { t: 'superseded', byBuildSeq: 1 },            // le drain que MON hello a causé
      { t: 'superseded' },                           // hub down-level (champ absent)
      { t: 'superseded', byBuildSeq: '9' },          // fil menteur
      { t: 'superseded', byBuildSeq: 0 },            // fail-stop (steal writer) — personne n'est périmé
    ]) {
      const h = await mkHub();
      const w = wireClient(h.core, 'ctx:a');
      w.connect(); w.deliver();
      w.client.handleMessage(structuredClone(frame));
      assert.strictEqual(w.client.staleBuild(), false, `pas stale pour ${JSON.stringify(frame)}`);
      assert.ok(w.events.some((e) => e.type === 'needs-reconnect'), 'needs-reconnect nu (comportement antérieur)');
      assert.ok(!w.events.some((e) => e.type === 'stale-build'));
    }
  });

  test('hub superseded → needs-reconnect; dispatch keeps working offline-first', async () => {
    const h = await mkHub();
    const w = wireClient(h.core, 'ctx:a');
    w.connect(); w.deliver();
    h.locks.steal(WRITER_LOCK_NAME);
    w.client.dispatch(SPLIT_B);                      // applied+broadcast, then the persist fences the hub
    for (let i = 0; i < 200 && !h.core.superseded(); i++) await settle();
    w.deliver();                                     // ack + superseded
    assert.ok(w.events.some((e) => e.type === 'needs-reconnect'));
    assert.strictEqual(w.client.dispatch(FLOAT('pane:f')).applied, true, 'offline-first after supersession');
    assert.strictEqual(w.client.pendingCount(), 1);
  });

  test('seal p3 HIGH: an unknown-kind commit DROPS at the full door — canonical never becomes garbage; the rev gap desyncs at the next legit commit', async () => {
    const h = await mkHub();
    const a = wireClient(h.core, 'ctx:a');
    const b = wireClient(h.core, 'ctx:b');
    a.connect(); a.deliver();
    b.connect(); b.deliver();
    b.client.dispatch(FLOAT('pane:f', 5));
    a.deliver();                                     // rev 1 legit
    // the poison vector: a kind the reducer's exhaustiveness default would return AS state
    a.client.handleMessage({ t: 'commit', rev: 2, cmd: { kind: 'pwned', scope: { structural: false, paneIds: [] } }, srcCtxId: 'x', seq: 1 });
    assert.strictEqual(a.client.canonicalRev(), 1, 'the poison never folded');
    assert.ok(Array.isArray(a.client.state().workspaces), 'the rendered state is still a LayoutState');
    // the drop did NOT advance canonical, so the next LEGIT rev-2 commit is contiguous:
    // the forged frame is shrugged off entirely (a real skew hub whose rev 2 IS the unknown
    // kind makes the next commit rev 3 → the gap desyncs — pinned by the rev-gap witness)
    b.client.dispatch(ZSET('pane:f', 3));
    a.deliver();
    assert.strictEqual(a.client.canonicalRev(), 2, 'legit stream folds right through');
    assert.strictEqual(a.events.filter((e) => e.type === 'desync').length, 0);
    sameState(a, h.core);
  });

  test('seal p3 HIGH: a garbage welcome.state DROPS — the client stays unhydrated (offline-first) instead of rendering junk', async () => {
    const h = await mkHub();
    const w = wireClient(h.core, 'ctx:a', { holdOut: true });
    w.connect();                                     // hello held — no real welcome yet
    w.client.handleMessage({ t: 'welcome', v: 1, line: 1, rev: 3, durableRev: 3, buildSeq: 1, state: { pwned: true } });
    assert.strictEqual(w.client.canonicalRev(), 0, 'garbage hydration refused');
    assert.strictEqual(w.client.dispatch(FLOAT('pane:f')).applied, true);
    assert.strictEqual(h.core.rev(), 0, 'still pre-welcome: no eager submit');
    w.flushOut(); w.deliver();                       // the REAL hello → welcome (flush parks in outQ)
    w.flushOut(); w.deliver();                       // …the flushed submit reaches the hub → ack
    assert.strictEqual(w.client.pendingCount(), 0);
    sameState(w, h.core);
  });

  test('seal p3 LOW: a commit whose scope LIES about its pane cannot slip the fast-path past a pending on that pane', async () => {
    const h = await mkHub();
    const a = wireClient(h.core, 'ctx:a', { holdOut: true });
    const b = wireClient(h.core, 'ctx:b');
    b.connect(); b.deliver();
    b.client.dispatch(FLOAT('pane:Y', 10));
    b.deliver();
    a.connect(); a.flushOut(1); a.deliver();         // welcome @1
    a.client.dispatch(MOVE('pane:Y', 111));          // pending on Y, held
    const rebasesBefore = a.client.rebaseCount();
    // door-valid but scope-lying frame: mutates Y while declaring Z
    a.client.handleMessage({ t: 'commit', rev: 2, cmd: { kind: 'move-float', paneId: 'pane:Y', rect: { x: 999, y: 40, w: 200, h: 150 }, scope: { structural: false, paneIds: ['pane:Z'] } }, srcCtxId: 'x', seq: 9 });
    assert.strictEqual(a.client.rebaseCount(), rebasesBefore + 1, 'keyed on cmd.paneId — NOT fast');
    assert.strictEqual(a.client.state().workspaces[0].layout.floats[0].x, 111, 'my pending replays LAST — no silent overwrite');
  });

  test('a rev-gapped commit is a transport corruption → desync event, client survives', async () => {
    const h = await mkHub();
    const w = wireClient(h.core, 'ctx:a');
    w.connect(); w.deliver();
    w.client.handleMessage({ t: 'commit', rev: 99, cmd: FLOAT('pane:f'), srcCtxId: 'ctx:x', seq: 1 });
    assert.ok(w.events.some((e) => e.type === 'desync'));
    assert.strictEqual(w.client.canonicalRev(), 0, 'the forged commit never folded');
  });
});

describe('hub-client — exhaustive interleavings (the convergence matrix)', () => {
  test('2 local dispatches × 2 foreign commits × all delivery/dispatch orders converge byte-golden', async () => {
    // schedule = when A dispatches L1/L2 relative to the delivery of F1/F2 (B's commits).
    // Deliveries happen in stream order; dispatch points vary over 0..2 (before F1, between,
    // after F2) — 6 ordered pairs × held-submit flush at the end. Every run must end with
    // client ≡ hub byte-equal.
    for (let p1 = 0; p1 <= 2; p1++) for (let p2 = p1; p2 <= 2; p2++) {
      const h = await mkHub();
      const a = wireClient(h.core, 'ctx:a', { holdOut: true });
      const b = wireClient(h.core, 'ctx:b');
      b.connect(); b.deliver();
      b.client.dispatch(FLOAT('pane:bf', 5));        // pre-state so foreign commands have a target
      b.deliver();
      a.connect(); a.flushOut(1); a.deliver();       // welcome @rev1

      const L = [() => a.client.dispatch(FLOAT('pane:af', 40)), () => a.client.dispatch(MOVE('pane:af', 41))];
      const F = [() => { b.client.dispatch(ZSET('pane:bf', 7)); a.deliver(); }, () => { b.client.dispatch(MOVE('pane:bf', 60)); a.deliver(); }];
      let li = 0;
      for (let slot = 0; slot <= 2; slot++) {
        while (li < 2 && (li === 0 ? p1 : p2) === slot) { L[li](); li += 1; }
        if (slot < 2) F[slot]();
      }
      a.flushOut();                                  // A's submits reach the hub in order
      a.deliver();                                   // acks (+ any durable)
      b.deliver();                                   // B catches up on A's commits
      sameState(a, h.core, `schedule p1=${p1} p2=${p2}`);
      sameState(b, h.core, `B too (p1=${p1} p2=${p2})`);
      assert.strictEqual(a.client.pendingCount(), 0);
      h.core.dispose();
    }
  });
});

describe('hub-client — zero entropy & the render contract', () => {
  test('two identical sessions: byte-identical change/event transcripts and final state', async () => {
    const run = async () => {
      const h = await mkHub();
      const a = wireClient(h.core, 'ctx:a', { holdOut: true });
      const b = wireClient(h.core, 'ctx:b');
      b.connect(); b.deliver();
      b.client.dispatch(FLOAT('pane:f1', 10));
      b.deliver();
      a.connect(); a.flushOut(1); a.deliver();
      a.client.dispatch(MOVE('pane:f1', 111));
      b.client.dispatch(ZSET('pane:f1', 3));
      a.deliver();
      a.flushOut(); a.deliver();
      await settleDurable(h.core, 3);
      a.deliver(); b.deliver();
      const t = JSON.stringify({ ac: a.changes, ae: a.events, bc: b.changes, s: a.client.state(), r: a.client.canonicalRev() });
      h.core.dispose();
      return t;
    };
    assert.strictEqual(await run(), await run());
  });

  test('the onChange contract: local pane-scoped, foreign fast pane-scoped, rebase structural, ack SILENT', async () => {
    const h = await mkHub();
    const a = wireClient(h.core, 'ctx:a', { holdOut: true });
    const b = wireClient(h.core, 'ctx:b');
    b.connect(); b.deliver();
    b.client.dispatch(FLOAT('pane:f1', 10));
    b.client.dispatch(FLOAT('pane:f2', 200));
    b.deliver();
    a.connect(); a.flushOut(1); a.deliver();
    a.changes.length = 0;

    a.client.dispatch(MOVE('pane:f2', 500));         // local, pane-scoped
    b.client.dispatch(ZSET('pane:f1', 4));           // foreign fast
    a.deliver();
    b.client.dispatch(CLOSE('pane:f1'));             // foreign structural → rebase
    a.deliver();
    a.flushOut();
    a.deliver();                                     // ack — silent
    assert.deepStrictEqual(a.changes.map((c) => [c.structural, c.scopePaneIds, c.animate]), [
      [false, ['pane:f2'], false],                   // my dispatch
      [false, ['pane:f1'], false],                   // foreign fast-path
      [true, null, false],                           // rebase (nothing dropped: disjoint)
    ]);
    sameState(a, h.core);
  });
});

// ── S4-1 : claimLeader/resignLeader — le latch reconnect-safe ─────────────────────────────────
describe('hub-client — S4-1 : le latch leader et son re-claim', () => {
  test('claim WELCOMED → le hub reflète (roster.leader = moi) ; claim idempotent (change-only au core)', async () => {
    const h = await mkHub();
    const w = wireClient(h.core, 'ctx:a');
    w.connect(); w.deliver();
    w.client.claimLeader();
    w.deliver();
    const rosters = w.events.filter((e) => e.type === 'roster');
    assert.strictEqual(rosters.at(-1).leader, 'ctx:a');
    const n = rosters.length;
    w.client.claimLeader();                          // latch déjà posé — aucune frame
    w.deliver();
    assert.strictEqual(w.events.filter((e) => e.type === 'roster').length, n, 'idempotent');
  });

  test('claim OFFLINE (avant tout welcome) : le latch attend — la frame part AU welcome', async () => {
    const h = await mkHub();
    const w = wireClient(h.core, 'ctx:a');
    w.client.claimLeader();                          // pas connecté : rien ne part, rien ne casse
    w.connect(); w.deliver();                        // welcome → le re-claim du flush l'émet
    w.deliver();                                     // le roster du claim revient
    assert.strictEqual(w.events.filter((e) => e.type === 'roster').at(-1).leader, 'ctx:a');
  });

  test('RE-claim à chaque welcome : un hub FRAIS (respawn) réapprend le leader sans aucune action', async () => {
    const h1 = await mkHub();
    const w = wireClient(h1.core, 'ctx:a');
    w.connect(); w.deliver();
    w.client.claimLeader(); w.deliver();
    assert.strictEqual(w.events.filter((e) => e.type === 'roster').at(-1).leader, 'ctx:a');
    const h2 = await mkHub();                        // le respawn — il ne sait RIEN
    const w2 = rewire(h2.core, w.client);
    w2.deliver();                                    // welcome frais → re-claim automatique
    w2.deliver();
    assert.strictEqual(w.events.filter((e) => e.type === 'roster').at(-1).leader, 'ctx:a', 'réappris par le re-claim du welcome');
  });

  test('resignLeader : plus AUCUN re-claim au welcome suivant (le successeur claimera)', async () => {
    const h1 = await mkHub();
    const w = wireClient(h1.core, 'ctx:a');
    w.connect(); w.deliver();
    w.client.claimLeader(); w.deliver();
    w.client.resignLeader();
    const h2 = await mkHub();
    const w2 = rewire(h2.core, w.client);
    w2.deliver(); w2.deliver();
    const rosters = w.events.filter((e) => e.type === 'roster');
    assert.strictEqual(rosters.at(-1).leader, null, 'le hub frais ne voit aucun claim');
  });
});

describe('S4-3 seal p36 — the ring is MOVED to pending on regression, never copied', () => {
  test('p36 MED: after a divergent-line regression the acked ring is EMPTY (moved, not copied) — and a second barren regression re-submits N, never 2N', async () => {
    const store = createMemoryDurableStore();
    store.gate();                                    // nothing ever durable — the §13bis worst case
    const h1 = await mkHub({}, { store });
    const a = wireClient(h1.core, 'ctx:a');
    a.connect(); a.deliver();
    a.client.dispatch(FLOAT('pane:a1', 10));
    a.client.dispatch(FLOAT('pane:a2', 20));
    a.deliver();
    assert.strictEqual(a.client.retainedCount(), 2, 'precondition: 2 acked');
    h1.core.dispose(); a.kill();
    const wireCounting = async (client) => {
      const q = []; let submits = 0;
      const h = await mkHub();
      const port = { postMessage(m) { q.push(structuredClone(m)); } };
      h.core.attach(port);
      client.connect((msg) => { if (msg && msg.t === 'submit') submits += 1; h.core.receive(port, structuredClone(msg)); });
      return { h, q, submitsSent: () => submits, drainOne: (t) => { const i = q.findIndex((m) => m.t === t); if (i >= 0) client.handleMessage(q.splice(i, 1)[0]); }, drain: () => { while (q.length) client.handleMessage(q.shift()); } };
    };
    // FIRST regression: fresh empty hub — deliver ONLY the welcome, then read the ring
    const w1 = await wireCounting(a.client);
    w1.drainOne('welcome');
    assert.strictEqual(a.client.retainedCount(), 0, 'the ring was MOVED to pending — copied, a stale head entry FREEZES purgeAcked forever (retained measured monotone 3,4,5… unbounded)');
    assert.strictEqual(a.client.pendingCount(), 2, 'both gestures re-pend');
    assert.strictEqual(w1.submitsSent(), 2, 'the whole ring re-submits once');
    w1.h.core.dispose();
    // SECOND barren regression (no durable progress in between): N again, never 2N
    const w2 = await wireCounting(a.client);
    w2.drainOne('welcome');
    assert.strictEqual(w2.submitsSent(), 2, 'N re-submits at the second lap — copied, the cumulative ring re-emits 2N, 3N… swelling every respawn');
    assert.strictEqual(a.client.pendingCount(), 2, 'the ring holds exactly the 2 live gestures');
    w2.h.core.dispose();
  });
});
