// src/layout/hub-core.test.mjs — P7 S1 gate for the authoritative hub engine (§13bis): the
// welcome contract · commit fan-out = the ack (srcCtxId/seq echo) + client-fold BIT-IDENTITY ·
// refuse/adversarial door (the shared worker never dies) · applied-vs-durable EMISSION over a
// gated store · fail-stop → superseded (release + broadcast once) · steal fencing · soft-drain
// (flush → release → broadcast, the §13bis pinned order) · no drain for older builds ·
// idle compaction at quiescence only · malformed intake · the EPHEMERAL stance (frozen durable
// rev, untouched journal, read-only fold) · detach · crash-reboot convergence · a zero-entropy
// golden trace (two identical runs, byte-identical per-port transcripts).
//
// The port fakes structuredClone AT postMessage time — the HTML-spec synchronous clone — which
// is precisely what makes the hub's scratch-message reuse legal; the distinct-rev assertions
// below PIN that legality.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { createHubCore, bootHub, readDurableState } from './hub-core.ts';
import { isLayoutStateShaped } from './hub-protocol.ts';
import { adoptDbWriter, openDbWriter, createMemoryDurableStore, createMemoryLockHost, WRITER_LOCK_NAME } from './db-writer.ts';
import {
  applyCommand, migrateFromLegacy, STRUCTURAL, paneScope, DEFAULT_CHART_CELL_ID, defaultWorkspace, invertCommand, DEFAULT_CHART_PANE_ID,
} from './layout-store.ts';

// Le kind d'un build PLUS NEUF que celui-ci — le stand-in de « record ininterprétable » des
// portes de replay [R37]/[R38]. ★ Il doit rester HORS de la closed union POUR TOUJOURS : la
// version précédente de ce sentinelle était 'seed-window-cell', un nom de kind FUTUR… que
// S4-4 (C) a rendu RÉEL, ce qui a vidé ces trois témoins d'un coup. Ne jamais y remettre le
// nom d'un kind planifié.
const FUTURE_KIND = 'kind-from-a-build-that-does-not-exist-yet';


const initial = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
const REC = (type = 'panel') => ({ type, contentRef: `ref:${type}`, linkGroup: null, alwaysSolid: false });
const SCRIPT = [
  { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:b', paneId: 'pane:b', paneRecord: REC(), scope: STRUCTURAL },
  { kind: 'float-pane', paneId: 'pane:f', rect: { x: 10, y: 20, w: 200, h: 150 }, z: 1, pinned: false, paneRecord: REC('watch'), index: null, scope: paneScope('pane:f') },
  { kind: 'move-float', paneId: 'pane:f', rect: { x: 30, y: 40, w: 200, h: 150 }, scope: paneScope('pane:f') },
  { kind: 'set-focused', paneId: 'pane:b', scope: paneScope('pane:b') },
];
const liveFold = (n = SCRIPT.length) => {
  let s = initial();
  for (let i = 0; i < n; i++) s = applyCommand(s, SCRIPT[i]);
  return s;
};

/** port fake: clones at postMessage time (the HTML-spec behaviour the scratch reuse rests on). */
const mkPort = () => {
  const received = [];
  return { received, postMessage(m) { received.push(structuredClone(m)); } };
};
const ofType = (port, t) => port.received.filter((m) => m.t === t);

/** manual idle host: schedules queue, fire() runs them, cancellers remove. */
const mkIdle = () => {
  const q = [];
  return {
    schedule(fn) { q.push(fn); return () => { const i = q.indexOf(fn); if (i >= 0) q.splice(i, 1); }; },
    fire() { for (const fn of q.splice(0)) fn(); },
    pending: () => q.length,
  };
};

const HELLO = (ctxId, over = {}) => ({ t: 'hello', v: 1, ctxId, buildSeq: 1, buildId: 'b1', lastSeenRev: 0, ...over });
const SUB = (seq, cmd) => ({ t: 'submit', seq, cmd });

const boot = async (over = {}, seed = {}) => {
  const store = seed.store ?? createMemoryDurableStore();
  const locks = seed.locks ?? createMemoryLockHost();
  const idle = mkIdle();
  const booted = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle, ...over });
  return { store, locks, idle, ...booted };
};

const join = (core, ctxId, over = {}) => {
  const port = mkPort();
  core.attach(port);
  core.receive(port, HELLO(ctxId, over));
  return port;
};

/** poll the microtask/immediate queue until cond() (pipelined persists settle). */
const settleUntil = async (cond) => {
  for (let i = 0; i < 200; i++) {
    if (cond()) return;
    await new Promise((r) => setImmediate(r));
  }
  assert.ok(cond(), 'settleUntil: condition never held');
};

describe('hub-core — welcome contract & the door', () => {
  test('hello → welcome {v, rev, durableRev, buildSeq, state}; submit-before-hello rejects; double hello drops; unknown port is silent', async () => {
    const h = await boot();
    const a = join(h.core, 'ctx:a');
    assert.deepStrictEqual(ofType(a, 'welcome').length, 1);
    const w = a.received[0];
    assert.strictEqual(w.t, 'welcome');
    assert.strictEqual(w.v, 1);
    assert.strictEqual(w.rev, 0);
    assert.strictEqual(w.durableRev, 0);
    assert.strictEqual(w.buildSeq, 1);
    assert.strictEqual(JSON.stringify(w.state), JSON.stringify(initial()));

    const mute = mkPort();
    h.core.attach(mute);
    h.core.receive(mute, SUB(3, SCRIPT[0]));
    assert.deepStrictEqual(ofType(mute, 'reject').map((m) => [m.seq, m.reason]), [[3, 'no-hello']]);

    h.core.receive(a, HELLO('ctx:a2'));              // double hello — dropped
    // S3 presence rider: hello now also broadcasts the roster — welcome FIRST (pinned order)
    assert.deepStrictEqual(a.received.map((m) => m.t), ['welcome', 'roster']);
    assert.deepStrictEqual(h.core.clients(), [{ ctxId: 'ctx:a', buildSeq: 1, visible: true }]);

    const ghost = mkPort();                           // never attached
    h.core.receive(ghost, HELLO('ctx:g'));
    assert.strictEqual(ghost.received.length, 0);
    h.core.dispose();
  });

  test('a v-mismatched hello gets silence (same-build pairs cannot hit it; skew is buildSeq)', async () => {
    const h = await boot();
    const p = mkPort();
    h.core.attach(p);
    h.core.receive(p, HELLO('ctx:v9', { v: 9 }));
    assert.strictEqual(p.received.length, 0);
    assert.strictEqual(h.core.clients().length, 0);
    h.core.dispose();
  });
});

describe('hub-core — commit fan-out is the ack; both sides fold bit-identical (§13bis)', () => {
  test('every helloed port gets each commit with {srcCtxId, seq}; folding welcome.state + commits ≡ hub state, byte-for-byte', async () => {
    const h = await boot();
    const a = join(h.core, 'ctx:a');
    const b = join(h.core, 'ctx:b');
    const silent = mkPort();                          // attached, never helloed: no base state to fold on
    h.core.attach(silent);
    h.core.receive(a, SUB(7, SCRIPT[0]));
    h.core.receive(b, SUB(1, SCRIPT[1]));
    h.core.receive(a, SUB(8, SCRIPT[2]));
    assert.strictEqual(h.core.rev(), 3);

    for (const port of [a, b]) {
      const commits = ofType(port, 'commit');
      assert.deepStrictEqual(commits.map((c) => [c.rev, c.srcCtxId, c.seq]), [[1, 'ctx:a', 7], [2, 'ctx:b', 1], [3, 'ctx:a', 8]]);
      // client-side fold: welcome.state + the commit stream ≡ the hub's live state (the
      // §13bis bit-identity the optimistic copies rest on)
      let s = ofType(port, 'welcome')[0].state;
      for (const c of commits) s = applyCommand(s, c.cmd);
      assert.strictEqual(JSON.stringify(s), JSON.stringify(h.core.state()));
    }
    // the scratch-reuse pin: the clones taken at postMessage time kept their per-send values
    assert.deepStrictEqual(ofType(a, 'commit').map((c) => c.rev), [1, 2, 3]);
    await settleUntil(() => h.core.durableRev() === 3);
    // broadcasts reach HELLOED ports ONLY (§13bis: a silent port has no base state — a
    // commit/durable leaking to it would fold on nothing client-side)
    assert.strictEqual(silent.received.length, 0);
    h.core.dispose();
  });
});

describe('hub-core — refusal & adversarial input (the worker carrying N windows never dies)', () => {
  test('a semantic refusal rejects the submitter only — no broadcast, rev unchanged, journal untouched', async () => {
    const h = await boot();
    const a = join(h.core, 'ctx:a');
    const b = join(h.core, 'ctx:b');
    h.core.receive(a, SUB(1, { kind: 'move-float', paneId: 'pane:ghost', rect: { x: 0, y: 0, w: 10, h: 10 }, scope: paneScope('pane:ghost') }));
    const rej = ofType(a, 'reject');
    assert.strictEqual(rej.length, 1);
    assert.strictEqual(rej[0].seq, 1);
    assert.strictEqual(rej[0].rev, 0);
    assert.ok(rej[0].reason.length > 0);
    assert.strictEqual(ofType(b, 'commit').length, 0);
    assert.strictEqual(h.core.rev(), 0);
    assert.deepStrictEqual(h.store.peek().log, []);
    h.core.dispose();
  });

  test('a DOOR-PASSING command that makes the reducer THROW is caught: loud reject, hub alive (a stale client racing a structural change is the §13bis reality)', async () => {
    const h = await boot();
    const a = join(h.core, 'ctx:a');
    // shape-valid, semantics-impossible: a branchPath that walks through a leaf makes
    // split-tree throw a PLAIN Error (not CommandRefused) — tryApplyCommand re-throws it
    h.core.receive(a, SUB(2, { kind: 'sash', branchPath: [99, 99], seam: 5, deltaFraction: 0.1, scope: STRUCTURAL }));
    const rej = ofType(a, 'reject');
    assert.strictEqual(rej.length, 1);
    assert.match(rej[0].reason, /^error: /);
    assert.strictEqual(h.core.rev(), 0);
    h.core.receive(a, SUB(3, SCRIPT[0]));            // the hub still works
    assert.strictEqual(h.core.rev(), 1);
    await settleUntil(() => h.core.durableRev() === 1);
    h.core.dispose();
  });

  test('seal p2 CRITICAL: unknown-kind / payload-blind / smuggled commands die AT THE DOOR — reject malformed, rev unchanged, journal intact', async () => {
    const h = await boot();
    const a = join(h.core, 'ctx:a');
    const b = join(h.core, 'ctx:b');
    h.core.receive(a, SUB(1, { kind: 'not-a-command', scope: STRUCTURAL }));
    h.core.receive(a, SUB(2, { kind: 'replace-layout', scope: STRUCTURAL }));                       // layout missing
    h.core.receive(a, SUB(3, { kind: 'batch', commands: [{ kind: 'nope', scope: STRUCTURAL }], scope: STRUCTURAL }));
    assert.deepStrictEqual(ofType(a, 'reject').map((m) => [m.seq, m.reason]),
      [[1, 'malformed'], [2, 'malformed'], [3, 'malformed']]);
    assert.strictEqual(h.core.rev(), 0);
    assert.deepStrictEqual(h.store.peek().log, []);
    assert.strictEqual(ofType(b, 'commit').length, 0, 'nothing garbage ever broadcasts');
    h.core.receive(a, SUB(4, SCRIPT[0]));            // the origin-wide worker keeps serving
    assert.strictEqual(h.core.rev(), 1);
    assert.strictEqual(JSON.stringify(h.core.state()), JSON.stringify(liveFold(1)));
    await settleUntil(() => h.core.durableRev() === 1);
    h.core.dispose();
  });

  test('seal p3 CRITICAL: Object.prototype member names as kinds die at the door — no garbage state, no worker death', async () => {
    const h = await boot();
    const a = join(h.core, 'ctx:a');
    h.core.receive(a, SUB(1, { kind: 'constructor', scope: STRUCTURAL }));   // truthy-garbage class
    h.core.receive(a, SUB(2, { kind: 'valueOf', scope: STRUCTURAL }));       // bare-call-throw class
    h.core.receive(a, SUB(3, { kind: 'toString', scope: STRUCTURAL }));
    assert.deepStrictEqual(ofType(a, 'reject').map((m) => [m.seq, m.reason]),
      [[1, 'malformed'], [2, 'malformed'], [3, 'malformed']]);
    assert.strictEqual(h.core.rev(), 0);
    assert.deepStrictEqual(h.store.peek().log, []);
    assert.strictEqual(JSON.stringify(h.core.state()), JSON.stringify(initial()), 'the state never became a command object');
    h.core.receive(a, SUB(4, SCRIPT[0]));            // alive
    assert.strictEqual(h.core.rev(), 1);
    await settleUntil(() => h.core.durableRev() === 1);
    h.core.dispose();
  });

  test('seal p3 MED: a reserved entity id ("__proto__") dies at the door — the sealed existence guards are never consulted', async () => {
    const h = await boot();
    const a = join(h.core, 'ctx:a');
    h.core.receive(a, SUB(1, { kind: 'set-maximized', paneId: '__proto__', scope: STRUCTURAL }));
    assert.deepStrictEqual(ofType(a, 'reject').map((m) => [m.seq, m.reason]), [[1, 'malformed']]);
    assert.strictEqual(h.core.state().workspaces[0].layout.maximized, null);
    assert.strictEqual(h.core.rev(), 0);
    h.core.dispose();
  });

  test('seal p3 HIGH: a door-passing WorkspaceState with broken topology is LINTED out — valid ones still apply', async () => {
    const h = await boot();
    const a = join(h.core, 'ctx:a');
    const b = join(h.core, 'ctx:b');
    // outer types pass (children: [] IS an array of children) — topology is garbage
    const BAD_WS = { slots: {}, panes: {}, floats: [], spatial: [], stash: [], activeTemplateId: null, maximized: null, focused: null, splitTree: { rootOrientation: 'row', root: { kind: 'branch', children: [] } } };
    h.core.receive(a, SUB(1, { kind: 'replace-layout', layout: BAD_WS, scope: STRUCTURAL }));
    const rej1 = ofType(a, 'reject');
    assert.strictEqual(rej1.length, 1);
    assert.match(rej1[0].reason, /^layout-lint: /);
    // batch-smuggled variant hits the same gate
    h.core.receive(a, SUB(2, { kind: 'batch', commands: [{ kind: 'add-workspace', name: 'W2', layout: BAD_WS, makeActive: false, index: null, scope: STRUCTURAL }], scope: STRUCTURAL }));
    assert.match(ofType(a, 'reject')[1].reason, /^layout-lint: /);
    assert.strictEqual(h.core.rev(), 0);
    assert.deepStrictEqual(h.store.peek().log, []);
    assert.strictEqual(ofType(b, 'commit').length, 0, 'garbage topology never broadcasts');
    // a VALID replace-layout still applies (the gate never over-refuses)
    h.core.receive(a, SUB(3, { kind: 'replace-layout', layout: defaultWorkspace(), scope: STRUCTURAL }));
    assert.strictEqual(h.core.rev(), 1);
    assert.strictEqual(ofType(b, 'commit').length, 1);
    await settleUntil(() => h.core.durableRev() === 1);
    h.core.dispose();
  });

  test('seal p4 MED: set-slot-entries is a verbatim payload too — duplicate uids are gated, the state STAYS lint-clean, no downstream false-reject', async () => {
    const h = await boot();
    const a = join(h.core, 'ctx:a');
    // the DoS vehicle: dup uids would dirty the state and false-reject every later gated command
    h.core.receive(a, SUB(1, { kind: 'set-slot-entries', slotId: 'top', entries: [{ uid: 'u1', item: 'a', options: null }, { uid: 'u1', item: 'b', options: null }], scope: STRUCTURAL }));
    const rej = ofType(a, 'reject');
    assert.strictEqual(rej.length, 1);
    assert.match(rej[0].reason, /^layout-lint: /);
    assert.strictEqual(h.core.rev(), 0);
    // a VALID set-slot-entries applies…
    h.core.receive(a, SUB(2, { kind: 'set-slot-entries', slotId: 'top', entries: [{ uid: 'u1', item: 'a', options: null }, { uid: 'u2', item: 'b', options: null }], scope: STRUCTURAL }));
    assert.strictEqual(h.core.rev(), 1);
    // …and add-workspace keeps working right after (the premise « lint-clean state » held)
    h.core.receive(a, SUB(3, { kind: 'add-workspace', name: 'W2', layout: defaultWorkspace(), makeActive: false, index: null, scope: STRUCTURAL }));
    assert.strictEqual(h.core.rev(), 2, 'no false-reject from pre-existing dirt');
    await settleUntil(() => h.core.durableRev() === 2);
    h.core.dispose();
  });
});

describe('hub-core — applied vs durable emission (§13bis two levels)', () => {
  test('commits broadcast while the store is gated (applied immediate); durable emits only on real advance, monotonic', async () => {
    const h = await boot();
    const gate = h.store.gate();
    const a = join(h.core, 'ctx:a');
    h.core.receive(a, SUB(1, SCRIPT[0]));
    h.core.receive(a, SUB(2, SCRIPT[1]));
    assert.strictEqual(ofType(a, 'commit').length, 2);   // applied broadcast BEFORE durability
    assert.strictEqual(h.core.durableRev(), 0);
    assert.strictEqual(ofType(a, 'durable').length, 0);
    gate.open();
    await settleUntil(() => h.core.durableRev() === 2);
    const ds = ofType(a, 'durable').map((m) => m.revD);
    assert.ok(ds.length >= 1 && ds[ds.length - 1] === 2, `last durable is 2 (got ${JSON.stringify(ds)})`);
    for (let i = 1; i < ds.length; i++) assert.ok(ds[i] > ds[i - 1], 'durable watermarks strictly ascend');
    const late = join(h.core, 'ctx:late');
    assert.strictEqual(ofType(late, 'welcome')[0].durableRev, 2);
    h.core.dispose();
  });
});

describe('hub-core — fail-stop and fencing supersede the hub', () => {
  test('an appendLog failure: commit already broadcast, then superseded ONCE; lock released; later submits reject', async () => {
    const mem = createMemoryDurableStore();
    let fail = false;
    const store = {
      readMeta: () => mem.readMeta(),
      writeMeta: (m) => mem.writeMeta(m),
      readSnapshot: () => mem.readSnapshot(),
      readLog: () => mem.readLog(),
      appendLog: (r) => (fail ? Promise.reject(new Error('quota')) : mem.appendLog(r)),
      writeSnapshot: (s) => mem.writeSnapshot(s),
      acquireEpoch: (b, autorise) => mem.acquireEpoch(b, autorise),      // [SEAM] l'acquisition est une op du store
      truncateLog: (rev) => mem.truncateLog(rev),
      peek: () => mem.peek(),
    };
    const h = await boot({}, { store });
    const a = join(h.core, 'ctx:a');
    fail = true;
    h.core.receive(a, SUB(1, SCRIPT[0]));
    await settleUntil(() => h.core.superseded());
    assert.deepStrictEqual(a.received.map((m) => m.t), ['welcome', 'roster', 'commit', 'superseded']);
    h.core.receive(a, SUB(2, SCRIPT[1]));
    assert.deepStrictEqual(ofType(a, 'reject').map((m) => m.reason), ['superseded']);
    const lease = await h.locks.acquire(WRITER_LOCK_NAME);
    assert.ok(lease, 'the dead writer released wos-db-writer');
    lease.release();
    h.core.dispose();
  });

  test('a steal (§13bis supersession) fences the next persist → superseded broadcast to every window', async () => {
    const h = await boot();
    const a = join(h.core, 'ctx:a');
    const b = join(h.core, 'ctx:b');
    h.core.receive(a, SUB(1, SCRIPT[0]));
    await settleUntil(() => h.core.durableRev() === 1);
    h.locks.steal(WRITER_LOCK_NAME);
    h.core.receive(b, SUB(1, SCRIPT[1]));            // applied + broadcast, then the persist fences
    await settleUntil(() => h.core.superseded());
    assert.strictEqual(ofType(a, 'superseded').length, 1);
    assert.strictEqual(ofType(b, 'superseded').length, 1);
    h.core.dispose();
  });
});

describe('hub-core — §13bis soft-drain (a newer build exists)', () => {
  test('pinned order: flush pending persists → release the lock → broadcast; the trigger is answered, never rostered', async () => {
    const h = await boot();
    const gate = h.store.gate();
    const a = join(h.core, 'ctx:a');
    h.core.receive(a, SUB(1, SCRIPT[0]));            // pending persist (gated)
    const newer = mkPort();
    h.core.attach(newer);
    h.core.receive(newer, HELLO('ctx:new', { buildSeq: 2 }));
    assert.deepStrictEqual(newer.received.map((m) => m.t), ['superseded']);
    assert.deepStrictEqual(h.core.clients(), [{ ctxId: 'ctx:a', buildSeq: 1, visible: true }], 'the trigger belongs to its successor');
    assert.strictEqual(h.core.superseded(), true);
    h.core.receive(a, SUB(2, SCRIPT[1]));
    assert.deepStrictEqual(ofType(a, 'reject').map((m) => m.reason), ['superseded']);
    assert.strictEqual(ofType(a, 'superseded').length, 0, 'no broadcast before the flush');
    assert.strictEqual(await h.locks.acquire(WRITER_LOCK_NAME), null, 'lock still held during the flush');
    gate.open();
    await settleUntil(() => ofType(a, 'superseded').length === 1);
    // the un-rostered trigger got its direct answer and NOTHING from the flush broadcasts
    assert.deepStrictEqual(newer.received.map((m) => m.t), ['superseded']);
    const types = a.received.map((m) => m.t);
    assert.ok(types.indexOf('durable') !== -1 && types.indexOf('durable') < types.indexOf('superseded'),
      `the flushed durable precedes superseded (${JSON.stringify(types)})`);
    assert.strictEqual(types[types.length - 1], 'superseded');
    const lease = await h.locks.acquire(WRITER_LOCK_NAME);
    assert.ok(lease, 'the drained hub released wos-db-writer');
    lease.release();
    h.core.dispose();
  });

  test('an OLDER build hellos: normal welcome (carrying the hub buildSeq — the S2 banner source), no drain', async () => {
    const h = await boot();
    const old = join(h.core, 'ctx:old', { buildSeq: 0 });
    const w = ofType(old, 'welcome');
    assert.strictEqual(w.length, 1);
    assert.strictEqual(w[0].buildSeq, 1);
    assert.strictEqual(h.core.superseded(), false);
    h.core.dispose();
  });
});

describe('hub-core — compaction is an idle policy at quiescence', () => {
  test('threshold schedules on durable advance; fires only at rev === durableRev; re-schedules after the storm', async () => {
    const h = await boot({ compactAfter: 2 });
    const a = join(h.core, 'ctx:a');
    h.core.receive(a, SUB(1, SCRIPT[0]));
    h.core.receive(a, SUB(2, SCRIPT[1]));
    await settleUntil(() => h.core.durableRev() === 2);
    assert.strictEqual(h.idle.pending(), 1, 'threshold reached → scheduled');
    h.idle.fire();                                    // quiescent → compacts
    await settleUntil(() => h.store.peek().snapshot !== null && h.store.peek().log.length === 0);
    assert.strictEqual(h.store.peek().snapshot.rev, 2);

    const gate = h.store.gate();                      // now a storm: durable lags
    h.core.receive(a, SUB(3, SCRIPT[2]));
    h.core.receive(a, SUB(4, SCRIPT[3]));
    assert.strictEqual(h.idle.pending(), 1, 'threshold re-crossed → scheduled');
    h.idle.fire();                                    // NOT quiescent (rev 4, durable 2) → dropped
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(h.store.peek().snapshot.rev, 2, 'no compact outside quiescence');
    // the (state, rev) COHERENCE invariant: whatever snapshot exists must hold the state AT
    // its rev — a snapshot labelled rev 2 carrying state@4 would double-apply on reboot
    assert.strictEqual(JSON.stringify(h.store.peek().snapshot.state), JSON.stringify(liveFold(2)));
    gate.open();
    await settleUntil(() => h.core.durableRev() === 4);
    assert.strictEqual(h.idle.pending(), 1, 'the durable advance re-scheduled');
    // still the PRE-storm snapshot, coherent: the dropped mid-storm fire must have written
    // NOTHING (a gated poisoned write would surface exactly here, after the gate opened)
    assert.strictEqual(h.store.peek().snapshot.rev, 2);
    assert.strictEqual(JSON.stringify(h.store.peek().snapshot.state), JSON.stringify(liveFold(2)));
    h.idle.fire();
    await settleUntil(() => h.store.peek().snapshot.rev === 4 && h.store.peek().log.length === 0);
    assert.strictEqual(JSON.stringify(h.store.peek().snapshot.state), JSON.stringify(liveFold(4)));
    h.core.dispose();
  });

  test('seal p2 MED: two compactions never overlap — the in-flight compact blocks scheduling until it settles', async () => {
    const mem = createMemoryDurableStore();
    const snapQ = [];
    const store = {
      readMeta: () => mem.readMeta(),
      writeMeta: (m) => mem.writeMeta(m),
      readSnapshot: () => mem.readSnapshot(),
      readLog: () => mem.readLog(),
      appendLog: (r) => mem.appendLog(r),
      acquireEpoch: (b, autorise) => mem.acquireEpoch(b, autorise),      // [SEAM] l'acquisition est une op du store
      truncateLog: (rev) => mem.truncateLog(rev),
      writeSnapshot: (s) => new Promise((res) => { snapQ.push({ s, res }); }),   // park snapshots
      peek: () => mem.peek(),
    };
    const flushSnap = async () => { const e = snapQ.shift(); await mem.writeSnapshot(e.s); e.res(); };
    const h = await boot({ compactAfter: 2 }, { store });
    const a = join(h.core, 'ctx:a');
    h.core.receive(a, SUB(1, SCRIPT[0]));
    h.core.receive(a, SUB(2, SCRIPT[1]));
    await settleUntil(() => h.core.durableRev() === 2);
    assert.strictEqual(h.idle.pending(), 1);
    h.idle.fire();                                    // compact#1 in flight — its snapshot is parked
    await settleUntil(() => snapQ.length === 1);
    h.core.receive(a, SUB(3, SCRIPT[2]));
    h.core.receive(a, SUB(4, SCRIPT[3]));
    await settleUntil(() => h.core.durableRev() === 4);   // quiescent again, threshold re-crossed
    assert.strictEqual(h.idle.pending(), 0, 'an in-flight compact blocks any second scheduling');
    await flushSnap();                                // compact#1 completes (truncate ≤ 2)
    await settleUntil(() => h.idle.pending() === 1);  // the settle re-armed the policy
    h.idle.fire();                                    // compact#2, quiescent at rev 4
    await settleUntil(() => snapQ.length === 1);
    await flushSnap();
    await settleUntil(() => h.store.peek().snapshot !== null && h.store.peek().snapshot.rev === 4 && h.store.peek().log.length === 0);
    assert.strictEqual(JSON.stringify(h.store.peek().snapshot.state), JSON.stringify(liveFold(4)));
    h.core.dispose();
  });

  test('seal p5 MED: fencing DURING an in-flight compact supersedes — one broadcast, the destructive truncate never runs', async () => {
    const mem = createMemoryDurableStore();
    const snapQ = [];
    const store = {
      readMeta: () => mem.readMeta(),
      writeMeta: (m) => mem.writeMeta(m),
      readSnapshot: () => mem.readSnapshot(),
      readLog: () => mem.readLog(),
      appendLog: (r) => mem.appendLog(r),
      acquireEpoch: (b, autorise) => mem.acquireEpoch(b, autorise),      // [SEAM] l'acquisition est une op du store
      truncateLog: (rev) => mem.truncateLog(rev),
      writeSnapshot: (s) => new Promise((res) => { snapQ.push({ s, res }); }),
      peek: () => mem.peek(),
    };
    const h = await boot({ compactAfter: 2 }, { store });
    const a = join(h.core, 'ctx:a');
    h.core.receive(a, SUB(1, SCRIPT[0]));
    h.core.receive(a, SUB(2, SCRIPT[1]));
    await settleUntil(() => h.core.durableRev() === 2);
    h.idle.fire();                                    // compact in flight — snapshot parked
    await settleUntil(() => snapQ.length === 1);
    h.locks.steal(WRITER_LOCK_NAME);                  // §13bis supersession mid-snapshot
    const e = snapQ.shift();
    await mem.writeSnapshot(e.s);
    e.res();                                          // the write resolves, but the writer is fenced
    await settleUntil(() => h.core.superseded());     // → the post-snapshot guard fences → supersede
    assert.strictEqual(ofType(a, 'superseded').length, 1, 'exactly one superseded broadcast');
    assert.strictEqual(mem.peek().log.length, 2, 'the destructive truncate never ran after the fence');
    h.core.receive(a, SUB(3, SCRIPT[2]));             // the fenced hub stopped being authoritative
    assert.deepStrictEqual(ofType(a, 'reject').map((m) => m.reason), ['superseded']);
    h.core.dispose();
  });

  test('seal p5 MED: a NON-fencing compact failure retries at the next pass — never a supersession', async () => {
    const mem = createMemoryDurableStore();
    let failOnce = true;
    const store = {
      readMeta: () => mem.readMeta(),
      writeMeta: (m) => mem.writeMeta(m),
      readSnapshot: () => mem.readSnapshot(),
      readLog: () => mem.readLog(),
      appendLog: (r) => mem.appendLog(r),
      acquireEpoch: (b, autorise) => mem.acquireEpoch(b, autorise),      // [SEAM] l'acquisition est une op du store
      truncateLog: (rev) => mem.truncateLog(rev),
      writeSnapshot: (s) => {
        if (failOnce) { failOnce = false; return Promise.reject(new Error('io')); }
        return mem.writeSnapshot(s);
      },
      peek: () => mem.peek(),
    };
    const h = await boot({ compactAfter: 2 }, { store });
    const a = join(h.core, 'ctx:a');
    h.core.receive(a, SUB(1, SCRIPT[0]));
    h.core.receive(a, SUB(2, SCRIPT[1]));
    await settleUntil(() => h.core.durableRev() === 2);
    h.idle.fire();                                    // compact fails (io) — log intact, no fence
    await settleUntil(() => h.idle.pending() === 1);  // .finally re-armed the policy (threshold still crossed)
    assert.strictEqual(h.core.superseded(), false, 'a plain store failure never supersedes');
    h.idle.fire();                                    // retry with the healed store
    await settleUntil(() => mem.peek().snapshot !== null && mem.peek().snapshot.rev === 2 && mem.peek().log.length === 0);
    assert.strictEqual(h.core.superseded(), false);
    h.core.receive(a, SUB(3, SCRIPT[2]));             // the hub served throughout
    assert.strictEqual(h.core.rev(), 3);
    await settleUntil(() => h.core.durableRev() === 3);
    h.core.dispose();
  });

  test('a drain cancels the pending idle compaction', async () => {
    const h = await boot({ compactAfter: 1 });
    const a = join(h.core, 'ctx:a');
    h.core.receive(a, SUB(1, SCRIPT[0]));
    await settleUntil(() => h.core.durableRev() === 1);
    assert.strictEqual(h.idle.pending(), 1);
    const newer = mkPort();
    h.core.attach(newer);
    h.core.receive(newer, HELLO('ctx:new', { buildSeq: 2 }));
    assert.strictEqual(h.idle.pending(), 0, 'supersede cancelled the idle compaction');
    assert.strictEqual(h.store.peek().snapshot, null);
    h.core.dispose();
  });
});

describe('hub-core — malformed intake never kills the hub', () => {
  test('garbage drops; a correlatable malformed submit rejects; the hub keeps serving', async () => {
    const h = await boot();
    const a = join(h.core, 'ctx:a');
    h.core.receive(a, 42);
    h.core.receive(a, null);
    h.core.receive(a, { t: 'submit', seq: -1, cmd: {} });        // uncorrelatable — dropped
    assert.strictEqual(ofType(a, 'reject').length, 0);
    h.core.receive(a, { t: 'submit', seq: 3, cmd: { nope: 1 } }); // correlatable — loud
    assert.deepStrictEqual(ofType(a, 'reject').map((m) => [m.seq, m.reason]), [[3, 'malformed']]);
    h.core.receive(a, SUB(4, SCRIPT[0]));
    assert.strictEqual(h.core.rev(), 1);
    await settleUntil(() => h.core.durableRev() === 1);
    h.core.dispose();
  });
});

describe('hub-core — the boot repair is durable (seal S4-3 p5)', () => {
  test('a committed gesture on a repair-rescued pane SURVIVES the reboot — the repaired state is compacted AT BOOT (fold∘repair ≠ repair∘fold, closed)', async () => {
    // Measured pre-fix over 3 reboot cycles: journal [float-pane f, detach-pane{toWindow:''}]
    // (mintable by any pre-S8 build; the replay goes through tryApplyCommand with NO wire
    // door). The hub served repair(fold(journal)) — pane rescued to a root float — while
    // journaling ON TOP of the poisoned log: the user's move-float committed at rev 3, went
    // DURABLE, and the next boot replayed it INTO satellites[''] where the repair destroyed
    // it — (500,400) reverted to (24,24) at every reload until the first idle compaction
    // (≥64 records + quiescence: whole sessions). The fix compacts the repaired state at
    // boot — same primitive and pinned order as the torn-tail path — so the poison never
    // survives its first read.
    const store = createMemoryDurableStore();
    const RECZ = { type: 'panel', contentRef: 'ref:p', linkGroup: null, alwaysSolid: false };
    const R0 = { x: 24, y: 24, w: 320, h: 240 };
    await store.appendLog({ rev: 1, cmd: { kind: 'float-pane', paneId: 'pane:pz', rect: R0, z: 1, pinned: false, paneRecord: RECZ, index: null, scope: paneScope('pane:pz') } });
    await store.appendLog({ rev: 2, cmd: { kind: 'detach-pane', paneId: 'pane:pz', toWindow: '', rect: R0, z: 1, index: null, from: { kind: 'float', rect: R0, z: 1, pinned: false }, scope: STRUCTURAL } });
    const h1 = await boot({}, { store });
    assert.strictEqual(h1.ephemeral, false, 'precondition: the writer path (the repair-compaction path)');
    const ws1 = h1.core.state().workspaces.find((w) => w.name === h1.core.state().activeWorkspace).layout;
    assert.ok(ws1.floats.some((f) => f.id === 'pane:pz'), 'boot1: the poisoned-lane pane is rescued to a root float');
    const snap = store.peek().snapshot;
    assert.ok(snap !== null && snap.rev === 2, 'the REPAIRED state was compacted at boot (snapshot rev 2)');
    // the user moves the rescued pane — committed, journaled, durable
    const a = join(h1.core, 'ctx:a');
    h1.core.receive(a, SUB(1, { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 500, y: 400 }, scope: paneScope('pane:pz') }));
    assert.strictEqual(h1.core.rev(), 3);
    await new Promise((r) => setImmediate(r));
    h1.core.dispose();
    // REBOOT on the same store: the gesture survives (pre-fix: reverted to 24,24)
    const h2 = await boot({}, { store });
    assert.strictEqual(h2.ephemeral, false);
    const ws2 = h2.core.state().workspaces.find((w) => w.name === h2.core.state().activeWorkspace).layout;
    const f2 = ws2.floats.find((f) => f.id === 'pane:pz');
    assert.ok(f2 !== undefined, 'still a root float after reboot');
    assert.deepStrictEqual([f2.x, f2.y], [500, 400], 'the committed-and-durable gesture SURVIVED the reboot');
    h2.core.dispose();
  });
});

describe('hub-core — seal S4-3 p6 (repair-compaction adversity, promote chain, lint baseline)', () => {
  const RECZ = { type: 'panel', contentRef: 'ref:p', linkGroup: null, alwaysSolid: false };
  const R0 = { x: 24, y: 24, w: 320, h: 240 };
  const seedPoisonJournal = async (store) => {
    await store.appendLog({ rev: 1, cmd: { kind: 'float-pane', paneId: 'pane:pz', rect: R0, z: 1, pinned: false, paneRecord: RECZ, index: null, scope: paneScope('pane:pz') } });
    await store.appendLog({ rev: 2, cmd: { kind: 'detach-pane', paneId: 'pane:pz', toWindow: '', rect: R0, z: 1, index: null, from: { kind: 'float', rect: R0, z: 1, pinned: false }, scope: STRUCTURAL } });
  };
  const wsOf = (core) => core.state().workspaces.find((w) => w.name === core.state().activeWorkspace).layout;

  test('HIGH: the repair-compaction is BEST-EFFORT — a broken store never kills the hub, and NO boot throw leaks the writer lease', async () => {
    // Measured pre-fix: a QuotaExceededError from writeSnapshot made bootHub REJECT — no
    // core, server never bound, every window's hello buffered FOREVER (zero close, zero
    // error), the wos-db-writer lease LEAKED (re-boot could only go ephemeral read-only) —
    // while the pre-p5 hub SERVED the repaired state on the same broken store.
    const mem = createMemoryDurableStore();
    await seedPoisonJournal(mem);
    const broken = { ...mem, writeSnapshot: () => Promise.reject(new Error('QuotaExceededError')) };
    const locks = createMemoryLockHost();
    const h = await bootHub({ store: broken, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    // RE-ADJUDGED at seal p15: a failed repair-compaction now degrades to the SEALED
    // ephemeral stance — staying a live writer over a disk that does not carry the served
    // fold re-opened the p5 chain (durable lied, the client ring purged, the acked gesture
    // died at reload). The two substance assertions below are unchanged: the repaired state
    // is SERVED and no lease leaks.
    assert.strictEqual(h.ephemeral, true, 'a failed repair degrades to the ephemeral stance (p15) — never a lying writer');
    assert.ok(wsOf(h.core).floats.some((f) => f.id === 'pane:pz'), 'the repaired state is SERVED (in memory)');
    h.core.dispose();
    const reacq = await locks.acquire(WRITER_LOCK_NAME);
    assert.notStrictEqual(reacq, null, 'no lease leak: the writer lock is re-acquirable after dispose');
    reacq.release();
    // the leak arm: a boot() that THROWS must release the lease before rethrowing
    const explosive = { ...mem, readSnapshot: () => Promise.reject(new Error('io-dead')) };
    let threw = false;
    try { await bootHub({ store: explosive, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() }); } catch { threw = true; }
    assert.strictEqual(threw, true, 'a dead store still rethrows (fail-stop)');
    // the release's lock effect can land a task late (the transient lesson) — settle first
    let reacq2 = null;
    await settleUntil(() => { void (async () => { reacq2 ??= await locks.acquire(WRITER_LOCK_NAME); })(); return reacq2 !== null; });
    assert.notStrictEqual(reacq2, null, 'and the lease was RELEASED on the throw path');
    reacq2.release();
  });

  test('MED: the p5 chain holds through the NOMINAL S3ter path — promote compacts the boot repair BEFORE the tail lands, so an acked-durable gesture SURVIVES the reboot', async () => {
    // Measured pre-fix (full cycle): ephemeral boot on the poisoned journal → move-float on
    // the rescued pane (rev 3) → adoptDbWriter + promote → durable frame revD=3 EMITTED (the
    // client purges its ring) — and the reboot replayed the tail ON TOP of the unrepaired
    // log: (500,400) reverted to (24,24). The repair goes durable AT promote now.
    const store = createMemoryDurableStore();
    await seedPoisonJournal(store);
    const locks = createMemoryLockHost();
    const held = await locks.acquire(WRITER_LOCK_NAME);
    const h1 = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    assert.strictEqual(h1.ephemeral, true);
    const p = join(h1.core, 'ctx:w');
    h1.core.receive(p, SUB(1, { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 500, y: 400 }, scope: paneScope('pane:pz') }));
    // seal p7 (mutant M5): the tail carries a RELATIVE command too — a promote compact that
    // wrote the CURRENT state at bootRev would make the reboot re-apply the tail ON TOP
    // (sash 0.25 folded twice: weights [1.5,0.5] → [2,0]); byte-equality below catches any
    // double-fold, absolute commands cannot.
    h1.core.receive(p, SUB(2, { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:s3t', paneId: 'pane:s3t', paneRecord: RECZ, scope: STRUCTURAL }));
    h1.core.receive(p, SUB(3, { kind: 'sash', branchPath: [], seam: 0, deltaFraction: 0.25, scope: STRUCTURAL }));
    assert.strictEqual(h1.core.rev(), 5);
    const sessionBytes = JSON.stringify(h1.core.state());
    held.release();                                  // the previous writer dies
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const adopted = await adoptDbWriter({ store, lease, expectLine: h1.ephemeralBase.line, expectDurableRev: h1.ephemeralBase.durableRev, expectWrites: h1.ephemeralBase.writes, expectSnapRev: h1.ephemeralBase.snapRev, expectSnapSeq: h1.ephemeralBase.snapSeq });
    assert.ok(!('forked' in adopted), 'same line — the nominal promotion');
    h1.core.promote(adopted.writer);
    await settleUntil(() => store.peek().snapshot !== null && ofType(p, 'durable').length > 0);
    assert.strictEqual(store.peek().snapshot.rev, 2, 'the boot repair was compacted at promote (snapshot rev 2, the BOOT state — never the current one)');
    h1.core.dispose();
    const h2 = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    const f2 = wsOf(h2.core).floats.find((f) => f.id === 'pane:pz');
    assert.deepStrictEqual([f2.x, f2.y], [500, 400], 'the ACKED-DURABLE gesture survived the reboot');
    assert.strictEqual(JSON.stringify(h2.core.state()), sessionBytes, 'BYTE-EQUAL after reboot — no tail double-fold (M5)');
    h2.core.dispose();
  });

  test('seal p7 MED: the promote compact goes through the `compacting` serializer — never two in-flight compactions (stale snapshot would win before the truncate: silent journal rewind under acked-durables)', async () => {
    // Measured on the pass: promote at logSizeSinceSnapshot=64 scheduled an idle compact
    // WHILE the promote compact flew — two concurrent compactions, and under the documented
    // store ordering the STALE snapshot landed right before the truncate: reboot rev=64,
    // the acked rev-65 gesture gone. The witness parks writeSnapshot to hold the promote
    // compact in flight, fires the idle, and counts concurrent compactions.
    const mem = createMemoryDurableStore();
    await seedPoisonJournal(mem);
    let inFlight = 0; let maxInFlight = 0;
    const snapQ = [];
    const store = {
      ...mem,
      writeSnapshot: (s) => new Promise((res) => { inFlight += 1; maxInFlight = Math.max(maxInFlight, inFlight); snapQ.push({ s, res }); }),
    };
    const flushSnap = async () => { const e = snapQ.shift(); await mem.writeSnapshot(e.s); inFlight -= 1; e.res(); };
    const locks = createMemoryLockHost();
    const held = await locks.acquire(WRITER_LOCK_NAME);
    const idle = mkIdle();
    const h1 = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle, compactAfter: 1 });
    const p = join(h1.core, 'ctx:w');
    h1.core.receive(p, SUB(1, { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 500, y: 400 }, scope: paneScope('pane:pz') }));
    held.release();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const adopted = await adoptDbWriter({ store, lease, expectLine: h1.ephemeralBase.line, expectDurableRev: h1.ephemeralBase.durableRev, expectWrites: h1.ephemeralBase.writes, expectSnapRev: h1.ephemeralBase.snapRev, expectSnapSeq: h1.ephemeralBase.snapSeq });
    h1.core.promote(adopted.writer);                 // the promote compact PARKS in writeSnapshot
    await settleUntil(() => snapQ.length >= 1);      // it is in flight
    // fire the idle at EVERY tick — the tail persist schedules the idle compact a few tasks
    // later (advanceDurable → maybeScheduleCompact), and compactAfter=1 makes it eager
    for (let i = 0; i < 8; i++) { idle.fire(); await new Promise((r) => setImmediate(r)); }
    assert.strictEqual(maxInFlight, 1, 'the serializer held: the idle compact WAITED for the in-flight promote compact');
    while (snapQ.length > 0) await flushSnap();      // drain: promote compact settles, then (maybe) the idle one
    for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
    while (snapQ.length > 0) await flushSnap();
    assert.strictEqual(maxInFlight, 1, 'never two compactions in flight, even after the drain');
    h1.core.dispose();
  });

  test('seal p8 MED: the gate subtracts MULTISETS — one prior dirt of a text never forgives N new occurrences of the same text; equal-count moves still pass', async () => {
    // Measured pre-fix: a boot state holding ONE single-child branch (door-OK; lintTree
    // encodes only the DEPTH) let a replace-layout carrying SIX fresh single-child branches
    // at the same depth ride through the gate (lint 2→6, committed). Each prior occurrence
    // forgives exactly one now.
    const RECM = { type: 'panel', contentRef: 'r', linkGroup: null, alwaysSolid: false };
    const leaf = (id, pane) => ({ kind: 'leaf', id, group: { members: [pane], active: pane } });
    const mono = (id, pane) => ({ kind: 'branch', children: [{ weight: 1, node: leaf(id, pane) }] });
    const mkTree = (n) => ({ rootOrientation: 'row', root: { kind: 'branch', children: Array.from({ length: n }, (_, i) => ({ weight: 1, node: mono(`cell:m${i}`, `pane:m${i}`) })) } });
    const base = initial();
    const mkLayout = (n) => ({ ...base.workspaces[0].layout, splitTree: mkTree(n), panes: Object.fromEntries(Array.from({ length: n }, (_, i) => [`pane:m${i}`, RECM])) });
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 1, state: { ...base, workspaces: [{ ...base.workspaces[0], layout: mkLayout(1) }] } });
    const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    const p = join(h.core, 'ctx:w');
    h.core.receive(p, SUB(1, { kind: 'replace-layout', layout: mkLayout(6), scope: STRUCTURAL }));
    const rej = ofType(p, 'reject');
    assert.strictEqual(rej.length, 1, 'SIX same-text dirts do not hide behind ONE prior');
    assert.ok(String(rej[0].reason).includes('single-child'), rej[0].reason);
    // equal count still passes: re-submitting the SAME one-mono layout moves nothing new
    h.core.receive(p, SUB(2, { kind: 'replace-layout', layout: mkLayout(1), scope: STRUCTURAL }));
    assert.strictEqual(ofType(p, 'reject').length, 1, 'an equal-count layout (same texts, same counts) commits');
    assert.strictEqual(ofType(p, 'commit').length, 1);
    h.core.dispose();
  });

  test('seal p8 → RE-ADJUDGED p17: a NON-fencing promote-compact failure DEGRADES to ephemeral — no realm death, ZERO durable frames, the ring retains', async () => {
    // The p6-HIGH twin on the promote path had no witness: nothing ever made THIS compact
    // fail, so removing its .catch survived the whole suite — an unhandled rejection there
    // would kill the SharedWorker realm in production.
    const mem = createMemoryDurableStore();
    await seedPoisonJournal(mem);
    const store = { ...mem, writeSnapshot: () => Promise.reject(new Error('QuotaExceededError')) };
    const locks = createMemoryLockHost();
    const held = await locks.acquire(WRITER_LOCK_NAME);
    const h1 = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    const p = join(h1.core, 'ctx:w');
    h1.core.receive(p, SUB(1, { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 500, y: 400 }, scope: paneScope('pane:pz') }));
    held.release();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const adopted = await adoptDbWriter({ store, lease, expectLine: h1.ephemeralBase.line, expectDurableRev: h1.ephemeralBase.durableRev, expectWrites: h1.ephemeralBase.writes, expectSnapRev: h1.ephemeralBase.snapRev, expectSnapSeq: h1.ephemeralBase.snapSeq });
    h1.core.promote(adopted.writer);                 // its compact REJECTS — degradation, never a lying writer
    // RE-ADJUDGED at p17 (the p15 pattern): the old assertion (« the tail still goes
    // durable ») PINNED the defect — the tail went durable ON TOP of a disk that does not
    // carry the served fold, 'durable' broadcast, the client ring purged, the acked
    // gesture destroyed at reboot. The realm-alive goal stays; the durable lie goes.
    for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
    assert.strictEqual(ofType(p, 'durable').length, 0, 'ZERO durable frames — the watermark never lies');
    assert.strictEqual(ofType(p, 'commit').length, 1, 'the realm is alive (the commit was served)');
    h1.core.dispose();
  });

  test("p11 HIGH: the journal replay is DOORED by the reducer's total default — an unknown kind DROPS like a torn tail (state preserved, hub boots), never BECOMES the state", async () => {
    // Measured pre-fix (all four arms): an unknown-kind record made the reducer RETURN THE
    // COMMAND OBJECT as the state — served 3 panes → 1, COMPACTED with dropped=0; a later
    // record raw-threw and the hub never booted; the fold erased `version` BEFORE the p10
    // fence read it, compacting the wreck OVER a provably-newer snapshot. The dated
    // producer: a NEWER build's kind folded by a rolled-back build (IDB survives the
    // rollback; the buildSeq drain only protects against LIVE hubs).
    const store = createMemoryDurableStore();
    await seedPoisonJournal(store);                  // rev 1 float, rev 2 detach-'' (repaired lane)
    await store.appendLog({ rev: 3, cmd: { kind: FUTURE_KIND, toWindow: 'ctx-w', cellId: 'cell:z', paneId: 'pane:z', scope: STRUCTURAL } });
    await store.appendLog({ rev: 4, cmd: { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 777, y: 400 }, scope: paneScope('pane:pz') } });
    const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    assert.strictEqual(h.ephemeral, false, 'the hub BOOTS');
    // [R37] the shipped assertions (`dropped.length >= 1`, `the pane SURVIVED`) were
    // byte-identical under drop-one and under truncation — measured by running this very
    // journal with and without rev 4. As shipped, the fold DROPPED ONE and applied the
    // tail over the skipped effect, then COMPACTED it canonical, while this test's own
    // title promised torn-tail semantics. The witness now varies the dimension it closes:
    // the exact burned revs, and the VALUE the burned record would have written.
    assert.deepEqual(h.dropped.map((r) => r.rev), [3, 4],
      'torn-tail TRUNCATION: the unknown kind ends the valid prefix — rev 4 burns WITH it');
    const f = wsOf(h.core).floats.find((x) => x.id === 'pane:pz');
    assert.ok(f !== undefined, 'the rescued pane SURVIVED the foreign record — the state was never annihilated');
    assert.notStrictEqual(f.x, 777, 'the burned move-float NEVER applied — the discriminating read');
    assert.strictEqual(isLayoutStateShaped(h.core.state()), true, 'and the served state passes the door');
    assert.strictEqual(store.peek().snapshot.rev, 4, 'repaired: snapshot at maxSeen — burned revs never come back');
    assert.strictEqual(store.peek().log.length, 0, 'repaired: journal truncated');
    const h2 = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    assert.deepEqual(h2.dropped, [], 'second boot: clean — idempotent, no resurrection');
    h2.core.dispose();
    h.core.dispose();
  });

  test('[R37] the OTHER half of the door: a KNOWN kind that REFUSES stays a contiguous no-op — only the uninterpretable truncates', async () => {
    // The sealed semantics has two halves and the door must not over-truncate: a shaped
    // command whose apply refuses (unknown workspace) left the state ALONE — successors
    // fold on solid ground, so the tail applies. Truncating here would burn acked-durable
    // gestures behind every benign refusal.
    const store = createMemoryDurableStore();
    await store.appendLog({ rev: 1, cmd: { kind: 'float-pane', paneId: 'pane:pz', rect: R0, z: 1, pinned: false, paneRecord: RECZ, index: null, scope: paneScope('pane:pz') } });
    await store.appendLog({ rev: 2, cmd: { kind: 'set-thumb', name: 'ws:nope', thumbRef: 'thumb:x', scope: STRUCTURAL } });
    await store.appendLog({ rev: 3, cmd: { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 777 }, scope: paneScope('pane:pz') } });
    const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    assert.deepEqual(h.dropped.map((r) => r.rev), [2], 'the refusal drops ALONE — rev consumed, monotonicity continues');
    assert.strictEqual(wsOf(h.core).floats.find((x) => x.id === 'pane:pz')?.x, 777, 'the tail after a mere refusal APPLIES');
    h.core.dispose();
  });

  test('[R37] the PAYLOAD axis goes through the SAME door — a malformed record is a hole, never a raw throw, never a BRICK', async () => {
    // Measured pre-fix: cmd=null at rev 2 threw the same TypeError out of bootHub on EVERY
    // boot (snap:null, log intact — a PERMANENT brick, "the door never crashes the worker"
    // broken at the one intake with no door). p11's own threat model — a newer build's
    // journal read by a rolled-back build — applied to a PAYLOAD (rect → frame rename)
    // bricked where the kind axis was cured. The replay door judges INTERPRETABILITY
    // (isKnownCommandKind + a throw-belt around apply), NOT the full wire shape — the wire
    // door tightens across builds and would burn acked history (the detach-'' seed) — so
    // every vector here is a HOLE: the prefix serves, the repair burns the tail, the next
    // boot is clean.
    const poisons = [
      ['cmd is null', null],
      ['kind is hostile (Symbol.toPrimitive throws)', { kind: { [Symbol.toPrimitive]() { throw new TypeError('kind toPrimitive'); } }, scope: STRUCTURAL }],
      ['known kind, payload renamed by a newer build (rect → frame)', { kind: 'move-float', paneId: 'pane:pz', frame: { ...R0, x: 900 }, scope: paneScope('pane:pz') }],
      ['batch whose commands is not iterable', { kind: 'batch', commands: 5, scope: STRUCTURAL }],
    ];
    for (const [label, cmd] of poisons) {
      const store = createMemoryDurableStore();
      await store.appendLog({ rev: 1, cmd: { kind: 'float-pane', paneId: 'pane:pz', rect: R0, z: 1, pinned: false, paneRecord: RECZ, index: null, scope: paneScope('pane:pz') } });
      await store.appendLog({ rev: 2, cmd });
      await store.appendLog({ rev: 3, cmd: { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 777 }, scope: paneScope('pane:pz') } });
      const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
      assert.deepEqual(h.dropped.map((r) => r.rev), [2, 3], `${label}: hole semantics — the healthy tail burns with it`);
      assert.notStrictEqual(wsOf(h.core).floats.find((x) => x.id === 'pane:pz')?.x, 777, `${label}: the burned tail never applied`);
      assert.strictEqual(store.peek().log.length, 0, `${label}: repaired — the poison is GONE from disk`);
      const h2 = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
      assert.deepEqual(h2.dropped, [], `${label}: second boot clean — the brick class is dead`);
      h2.core.dispose();
      h.core.dispose();
    }
  });

  test('[R37] readDurableState shares the door — reader parity with db-writer, and no reader brick', async () => {
    // The reader fold (boot-layout / a non-writer tab) threw the same TypeErrors on the
    // same vectors — a brick with no repair possible (readers do not write). It now stops
    // BEFORE the poison, exactly like a rev hole.
    const mkJournal = async (poison) => {
      const store = createMemoryDurableStore();
      await store.appendLog({ rev: 1, cmd: { kind: 'float-pane', paneId: 'pane:pz', rect: R0, z: 1, pinned: false, paneRecord: RECZ, index: null, scope: paneScope('pane:pz') } });
      await store.appendLog({ rev: 2, cmd: { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 30 }, scope: paneScope('pane:pz') } });
      await store.appendLog({ rev: 3, cmd: poison });
      await store.appendLog({ rev: 4, cmd: { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 777 }, scope: paneScope('pane:pz') } });
      return store;
    };
    for (const [label, poison] of [
      ['unknown kind', { kind: FUTURE_KIND, toWindow: 'ctx-w', cellId: 'cell:z', paneId: 'pane:z', scope: STRUCTURAL }],
      ['cmd is null', null],
      ['known kind, rect is null', { kind: 'move-float', paneId: 'pane:pz', rect: null, scope: paneScope('pane:pz') }],
    ]) {
      const v = await readDurableState(await mkJournal(poison), initial);
      assert.strictEqual(v.rev, 2, `${label}: the reader stops BEFORE the poison`);
      const lay = v.state.workspaces.find((w) => w.name === v.state.activeWorkspace).layout;
      assert.strictEqual(lay.floats.find((x) => x.id === 'pane:pz')?.x, 30, `${label}: prefix state — the tail never applied`);
    }
  });

  test('[R37] promote: a FENCED compact failure supersedes — the mirror of the idle arm, never an ack that cannot become durable', async () => {
    // Measured pre-fix: `.catch(() => {})` swallowed the fencing signal on the promote
    // arm — superseded() stayed false, a commit ACK was granted (granted=1, durable=0),
    // and the client only learned when a LATER persist happened to settle. The idle arm
    // (maybeScheduleCompact) fail-stopped on the very same failure: `if (w.fenced())
    // supersede()`. Same failure, same law, both arms.
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const held = await locks.acquire(WRITER_LOCK_NAME);          // force the ephemeral stance
    const h = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    assert.strictEqual(h.ephemeral, true, 'precondition: ephemeral (the lock is held elsewhere)');
    const p = join(h.core, 'ctx:w');
    const fenced = {
      line: () => h.ephemeralBase.line,
      boot: async () => ({ state: initial(), rev: 0, dropped: [] }),
      persist: async () => { throw new Error('fenced-persist'); },
      compact: async () => { throw new Error('fenced-compact'); },
      truncate: async () => {},
      fenced: () => true,
      lastDurableRev: () => 0,
      logSizeSinceSnapshot: () => 0,
      dispose: () => {},
    };
    h.core.promote(fenced);
    await settleUntil(() => h.core.superseded());
    assert.strictEqual(h.core.superseded(), true, 'the fenced compact failure SUPERSEDES at the promote arm');
    assert.ok(ofType(p, 'superseded').length >= 1, 'and the client was told');
    held.release();
    h.core.dispose();
  });

  test('[R38] the replay door judges the WHOLE record — batch[foreign-kind] is a hole at every level, a batch is ATOMIC, and the depth cap closes the door', async () => {
    // Measured pre-fix (both folds): the door read only the SUMMIT kind, so a batch whose
    // MEMBER is foreign passed as interpretable — the batch arm recurses applyToWs, whose
    // total default REFUSES, so the fold saw a contiguous no-op, the healthy tail applied
    // over an effect that never happened, and the wreck was COMPACTED canonical (rev=3,
    // log=0): the second boot read "clean", the lie cemented. The p11 defect intact one
    // nesting level down. M-R38-BATCH-DOOR.
    const UNKNOWN = { kind: FUTURE_KIND, toWindow: 'ctx-w', cellId: 'cell:z', paneId: 'pane:z', scope: STRUCTURAL };
    const nest = (n, innermost) => n === 0 ? innermost : { kind: 'batch', commands: [nest(n - 1, innermost)], scope: STRUCTURAL };
    const poisons = [
      ['batch[unknown-kind]', { kind: 'batch', commands: [UNKNOWN], scope: STRUCTURAL }],
      ['batch[known(x=111), unknown]', { kind: 'batch', commands: [{ kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 111 }, scope: paneScope('pane:pz') }, UNKNOWN], scope: STRUCTURAL }],
      ['batch[batch[unknown-kind]]', nest(2, UNKNOWN)],
      ["batch[{kind:'toString'}]", { kind: 'batch', commands: [{ kind: 'toString', scope: STRUCTURAL }], scope: STRUCTURAL }],
      ['batch nested past the depth cap, LEGAL innermost', nest(9, { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 555 }, scope: paneScope('pane:pz') })],
    ];
    for (const [label, cmd] of poisons) {
      const store = createMemoryDurableStore();
      await store.appendLog({ rev: 1, cmd: { kind: 'float-pane', paneId: 'pane:pz', rect: R0, z: 1, pinned: false, paneRecord: RECZ, index: null, scope: paneScope('pane:pz') } });
      await store.appendLog({ rev: 2, cmd });
      await store.appendLog({ rev: 3, cmd: { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 777 }, scope: paneScope('pane:pz') } });
      const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
      assert.deepEqual(h.dropped.map((r) => r.rev), [2, 3], `${label}: hole semantics — the healthy tail burns with it`);
      const x = wsOf(h.core).floats.find((f) => f.id === 'pane:pz')?.x;
      assert.notStrictEqual(x, 777, `${label}: the burned tail never applied`);
      assert.notStrictEqual(x, 111, `${label}: NO member of a poisoned batch applied — atomic`);
      assert.strictEqual(store.peek().log.length, 0, `${label}: repaired — the poison is GONE from disk`);
      const h2 = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
      assert.deepEqual(h2.dropped, [], `${label}: second boot clean — no resurrection`);
      h2.core.dispose();
      h.core.dispose();
    }
    // the other half — no over-truncation: a batch WITHIN the cap, all members known, applies
    const store = createMemoryDurableStore();
    await store.appendLog({ rev: 1, cmd: { kind: 'float-pane', paneId: 'pane:pz', rect: R0, z: 1, pinned: false, paneRecord: RECZ, index: null, scope: paneScope('pane:pz') } });
    await store.appendLog({ rev: 2, cmd: nest(8, { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 555 }, scope: paneScope('pane:pz') }) });
    const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    assert.deepEqual(h.dropped, [], 'a legal batch at the cap is NOT a hole');
    assert.strictEqual(wsOf(h.core).floats.find((f) => f.id === 'pane:pz')?.x, 555, 'and it APPLIES through the door');
    h.core.dispose();
    // reader parity: the same door recurses in readDurableState
    const rstore = createMemoryDurableStore();
    await rstore.appendLog({ rev: 1, cmd: { kind: 'float-pane', paneId: 'pane:pz', rect: R0, z: 1, pinned: false, paneRecord: RECZ, index: null, scope: paneScope('pane:pz') } });
    await rstore.appendLog({ rev: 2, cmd: { kind: 'batch', commands: [UNKNOWN], scope: STRUCTURAL } });
    await rstore.appendLog({ rev: 3, cmd: { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 777 }, scope: paneScope('pane:pz') } });
    const v = await readDurableState(rstore, initial);
    assert.strictEqual(v.rev, 1, 'the reader stops BEFORE the poisoned batch — parity');
  });

  test('[R38] the log RECORD rev goes through the door too — a string or unsafe rev is a TORN ENVELOPE: never core.rev(), never a frozen cursor, never total loss', async () => {
    // Measured pre-fix with rev '3' (a string is a legal IDB key): boot.rev='3' →
    // welcome.rev='3' → the first legal gesture committed rev '31' (string concat) →
    // persist threw monotonicity → superseded; the p12 repair then CEMENTED {rev:'3'}
    // back to disk, and the SECOND boot served initial() over an emptied journal —
    // TOTAL silent state loss reported as a clean boot (rev=0, dropped=[]). And
    // rev=1e21 froze the commit cursor forever (1e21 + 1 === 1e21). p13 doored the
    // SNAPSHOT rev; the record rev is the same axis one record deeper. M-R38-RECORD-REV.
    for (const [label, rotten] of [['a string rev', '3'], ['an unsafe-integer rev', 1e21]]) {
      const store = createMemoryDurableStore();
      await store.appendLog({ rev: 1, cmd: { kind: 'float-pane', paneId: 'pane:pz', rect: R0, z: 1, pinned: false, paneRecord: RECZ, index: null, scope: paneScope('pane:pz') } });
      await store.appendLog({ rev: rotten, cmd: { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 222 }, scope: paneScope('pane:pz') } });
      await store.appendLog({ rev: 2, cmd: { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 777 }, scope: paneScope('pane:pz') } });
      const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
      assert.deepStrictEqual(h.dropped.map((r) => r.rev), [rotten], `${label}: reported as ONE torn record — type-strict`);
      assert.strictEqual(wsOf(h.core).floats.find((f) => f.id === 'pane:pz')?.x, 777, `${label}: the healthy series [1,2] SURVIVES — a torn envelope is not a gap`);
      const p = join(h.core, 'ctx:w');
      h.core.receive(p, SUB(1, { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 888 }, scope: paneScope('pane:pz') }));
      await settleUntil(() => store.peek().log.some((r) => r?.rev === 3));
      assert.ok(store.peek().log.every((r) => typeof r?.rev === 'number' && Number.isSafeInteger(r.rev)),
        `${label}: the commit cursor is a NUMBER that advances (2 + 1 = 3) — the rot never came back to disk`);
      h.core.dispose();
      const h2 = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
      assert.deepEqual(h2.dropped, [], `${label}: second boot clean — NEVER the p12 cement-then-initial() total loss`);
      assert.strictEqual(wsOf(h2.core).floats.find((f) => f.id === 'pane:pz')?.x, 888, `${label}: the committed gesture survived the reboot`);
      h2.core.dispose();
    }
    // reader parity on the same rot
    const rstore = createMemoryDurableStore();
    await rstore.appendLog({ rev: 1, cmd: { kind: 'float-pane', paneId: 'pane:pz', rect: R0, z: 1, pinned: false, paneRecord: RECZ, index: null, scope: paneScope('pane:pz') } });
    await rstore.appendLog({ rev: '3', cmd: { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 222 }, scope: paneScope('pane:pz') } });
    await rstore.appendLog({ rev: 2, cmd: { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 777 }, scope: paneScope('pane:pz') } });
    const v = await readDurableState(rstore, initial);
    assert.strictEqual(v.rev, 2, 'the reader folds the healthy series and skips the torn envelope — parity');
  });

  test('[R39] ONE judge for a disk rev — the SNAPSHOT door is isDurableRev too: {rev:1e21} is ABSENT, never a frozen cursor, and the gesture SURVIVES reboots', async () => {
    // Measured pre-fix: the snapshot door said Number.isInteger while the record door said
    // isSafeInteger — {rev:1e21} passed the first, boot served rev=1e21, every commit wrote
    // AT THE SAME rev (1e21+1===1e21), and the writer's own record door classed that record
    // TORN at the next boot: the gesture was silently lost at EVERY reload (dropped=1
    // reported as someone else's dirt — boots #1/#2/#3 byte-identical, a permanent brick).
    // M-R39-SNAPREV-DOOR.
    for (const [label, rotten] of [['rev 1e21 (unsafe)', 1e21], ['rev 2.5 (float)', 2.5], ["rev '3' (string)", '3']]) {
      const store = createMemoryDurableStore();
      await store.writeSnapshot({ rev: rotten, state: initial() });
      const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
      const p = join(h.core, 'ctx:w');
      h.core.receive(p, SUB(1, { kind: 'float-pane', paneId: 'pane:pz', rect: R0, z: 1, pinned: false, paneRecord: RECZ, index: null, scope: paneScope('pane:pz') }));
      await settleUntil(() => store.peek().log.some((r) => r?.rev === 1));
      assert.ok(store.peek().log.every((r) => typeof r?.rev === 'number' && Number.isSafeInteger(r.rev)),
        `${label}: the rotten snapshot is ABSENT — the fold restarts at 0 and the commit cursor is a real number`);
      h.core.dispose();
      const h2 = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
      assert.ok(wsOf(h2.core).floats.find((f) => f.id === 'pane:pz') !== undefined,
        `${label}: the gesture SURVIVED the reboot — pre-fix it died at every reload`);
      h2.core.dispose();
      // reader parity: the same judge on the same bytes
      const rstore = createMemoryDurableStore();
      await rstore.writeSnapshot({ rev: rotten, state: initial() });
      const v = await readDurableState(rstore, initial);
      assert.strictEqual(v.rev, 0, `${label}: the reader treats the rotten snapshot as ABSENT too`);
    }
  });

  test('[R38] a NULL/UNDEFINED envelope is a torn record at ALL THREE intakes — reported and repaired, never a brick, and reader/writer PARITY holds', async () => {
    // Measured pre-fix: record=null threw in the SORT COMPARATOR itself — bootHub,
    // readDurableState AND adoptDbWriter all brick, on EVERY boot (the [R37] belts sat
    // downstream of the sort). record=undefined DIVERGED: Array#sort hoists undefined
    // to the end WITHOUT calling the comparator, so the writer threw while the reader
    // answered rev=1 — a reader/writer parity break on the same bytes. The envelope is
    // the [R37] record.cmd axis one level OUT. M-R38-ENVELOPE.
    for (const [label, envelope] of [['null', null], ['undefined', undefined]]) {
      const seed = async () => {
        const store = createMemoryDurableStore();
        await store.appendLog({ rev: 1, cmd: { kind: 'float-pane', paneId: 'pane:pz', rect: R0, z: 1, pinned: false, paneRecord: RECZ, index: null, scope: paneScope('pane:pz') } });
        await store.appendLog(envelope);
        await store.appendLog({ rev: 3, cmd: { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 777 }, scope: paneScope('pane:pz') } });
        return store;
      };
      // WRITER: boots; the torn envelope is REPORTED, not gap-forced — its rev is
      // unknowable, and if it did carry rev 2 the sorted series has a REV HOLE the gap
      // belt already concludes on (finer: the proven prefix SURVIVES, rev 3 burns as the gap)
      const store = await seed();
      const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
      assert.strictEqual(h.ephemeral, false, `${label}: the hub BOOTS — the brick class is dead`);
      assert.deepStrictEqual(h.dropped.map((r) => (r === null || r === undefined ? 'torn' : r.rev)), ['torn', 3],
        `${label}: torn envelope + the gapped tail, BOTH reported`);
      assert.strictEqual(wsOf(h.core).floats.find((f) => f.id === 'pane:pz')?.x, R0.x, `${label}: the prefix state survives, the tail never applied`);
      assert.strictEqual(store.peek().log.length, 0, `${label}: repaired — the rot is GONE from disk`);
      const h2 = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
      assert.deepEqual(h2.dropped, [], `${label}: second boot clean`);
      // READER: parity — stops at rev 1, never throws (undefined diverged pre-fix)
      const v = await readDurableState(await seed(), initial);
      assert.strictEqual(v.rev, 1, `${label}: reader parity on the same bytes`);
      // ADOPT: the durable-max read goes through the SAME shape door (pre-fix: threw)
      const astore = await seed();
      const locks = createMemoryLockHost();
      const lease = await locks.acquire(WRITER_LOCK_NAME);
      const adopted = await adoptDbWriter({ store: astore, lease, expectLine: 0, expectDurableRev: 3, expectWrites: (await store.readMeta())?.writes ?? 0, expectSnapRev: 0, expectSnapSeq: (await astore.readSnapshot())?.seq ?? 0 });
      assert.ok('writer' in adopted, `${label}: adoptDbWriter reads THROUGH the rot — durable max is 3, the adoption succeeds`);
      adopted.writer.dispose();
      h2.core.dispose();
      h.core.dispose();
    }
  });

  test('[R39⇄p19, union] the ephemeral hub serves the DISK max like the writer twin — a holey journal ADOPTS, promotes, and the gesture goes DURABLE (never a commit-then-superseded)', async () => {
    // Three same-day resolutions of one seam, reconciled: [R38] put durableMaxOf in the
    // S3ter base while rev stayed the fold stop — R39 MEASURED the bomb (adopt seeds
    // issuedRev=durableMax, promote forwards from bootRev+1 ⇒ a COMMIT ack THEN a
    // superseded + orphans looping) and reverted to honest-FORKED; p19 measured the SAME
    // hole and closed it the complete way: rev = durableMax (byte parity with the writer
    // twin {state: prefix, rev: maxSeen}), and with the p17 compaction-precondition the
    // promote BURNS the orphans then forwards from durableMax+1. The bomb is dead AND the
    // realm lives. M-R39-ADOPT-HONEST pins the alignment.
    for (const [label, poison] of [
      ['uninterpretable record (the [R37] truncation)', { kind: FUTURE_KIND, toWindow: 'ctx-w', cellId: 'cell:z', paneId: 'pane:z', scope: STRUCTURAL }],
      ['a plain rev hole', null],
    ]) {
      const store = createMemoryDurableStore();
      await store.appendLog({ rev: 1, cmd: { kind: 'float-pane', paneId: 'pane:pz', rect: R0, z: 1, pinned: false, paneRecord: RECZ, index: null, scope: paneScope('pane:pz') } });
      if (poison !== null) await store.appendLog({ rev: 2, cmd: poison });
      await store.appendLog({ rev: 3, cmd: { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 777 }, scope: paneScope('pane:pz') } });
      const locks = createMemoryLockHost();
      const held = await locks.acquire(WRITER_LOCK_NAME);
      const h = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
      assert.strictEqual(h.ephemeral, true, `${label}: precondition — the lock is held, the stance is ephemeral`);
      assert.strictEqual(h.ephemeralBase.durableRev, 3, `${label}: the base records the DISK max — the same quantity the core serves (writer-twin parity)`);
      const p = join(h.core, 'ctx:w');
      h.core.receive(p, SUB(1, { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 888 }, scope: paneScope('pane:pz') }));
      assert.strictEqual(ofType(p, 'commit').length, 1, `${label}: the ephemeral tail commits in memory`);
      held.release();
      const lease = await locks.acquire(WRITER_LOCK_NAME);
      const adopted = await adoptDbWriter({ store, lease, expectLine: h.ephemeralBase.line, expectDurableRev: h.ephemeralBase.durableRev, expectWrites: h.ephemeralBase.writes, expectSnapRev: h.ephemeralBase.snapRev, expectSnapSeq: h.ephemeralBase.snapSeq });
      assert.ok('writer' in adopted, `${label}: ADOPTED — the store did not move under the base`);
      h.core.promote(adopted.writer);
      await settleUntil(() => ofType(p, 'durable').length > 0);
      assert.strictEqual(h.core.superseded(), false, `${label}: the promoted gesture went DURABLE — never the R39-measured commit-then-superseded`);
      assert.strictEqual(store.peek().snapshot.rev, 3, `${label}: the promote compaction landed AT durableMax — the orphans are burned`);
      assert.deepEqual(store.peek().log.map((r) => r.rev), [4], `${label}: the journal-forward starts past every rev the disk ever carried`);
      h.core.dispose();
    }
  });

  test('p11 MED: a PROVEN-newer door-OK snapshot boots the EPHEMERAL stance — hydrates and pilots in memory, never journals, never compacts, and promote() refuses', async () => {
    // Measured pre-fix: a v2 snapshot that PASSES the door (forward-compatible bump — the
    // structural door tolerates added fields) hydrated windows AND took the writer path:
    // move-float → durable frame → idle compaction rewrote the newer snapshot with the v1
    // fold (rev 11→12), on the idle arm AND the promote arm. boot-layout's twin boots
    // read-only on the same bytes; bootHub now does too (the sealed ephemeral stance).
    const base = initial();
    const futur = { ...base, version: 2, workspaces: [{ ...base.workspaces[0], layout: { ...base.workspaces[0].layout, futureExtra: { v2: true } } }] };
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 11, state: futur });
    const locks = createMemoryLockHost();
    const h = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle(), compactAfter: 1 });
    assert.strictEqual(h.ephemeral, true, 'proven-newer boots EPHEMERAL even with the lock free');
    const p = join(h.core, 'ctx:w');
    h.core.receive(p, SUB(1, { kind: 'set-focused', paneId: null, scope: STRUCTURAL }));
    assert.strictEqual(ofType(p, 'commit').length, 1, 'pilots in memory');
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(ofType(p, 'durable').length, 0, 'nothing NEW is durable');
    assert.strictEqual(store.peek().snapshot.rev, 11, 'the newer snapshot was NEVER rewritten');
    // p21 MED: the proven-newer stance never ARMS the waiter — version is reducer-invariant,
    // promote() refuses forever; a non-null base could only confiscate the writer lock from
    // the schema owner (p12 damage) or fork a healthy read-only realm to death.
    assert.strictEqual(h.ephemeralBase, null, 'proven-newer ⇒ base null (no waiter ever armed)');
    // and even a HAND-FORGED adoption cannot re-open the write path: promote() refuses
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const meta21 = await store.readMeta();
    const adopted = await adoptDbWriter({ store, lease, expectLine: meta21.line, expectDurableRev: 11, expectWrites: meta21.writes ?? 0, expectSnapRev: 11, expectSnapSeq: (await store.readSnapshot())?.seq ?? 0 });
    assert.ok(!('forked' in adopted), 'precondition: the adoption itself succeeds');
    h.core.promote(adopted.writer);
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(store.peek().snapshot.rev, 11, 'promote REFUSED under proven-newer — still no write');
    const reacq = await locks.acquire(WRITER_LOCK_NAME);
    assert.notStrictEqual(reacq, null, 'the offered lease was disposed, not leaked');
    reacq.release();
    h.core.dispose();
  });

  test("p11 MED: canonDirt strips the SURFACE tag — close-window (the spec's explicit re-dock) repatriates by design, and its recorded undo of a served dirty state commits", async () => {
    // Measured pre-fix: boot dirt « placed twice (float and satellite 'ctx:s' float) » —
    // door-OK, lint-dirty, KEPT by the repair (placement uniqueness is the lint's lane).
    // close-window committed and the text became « (float and float) »; the recorded
    // replaceInverse was then REJECTED forever. A location is not a dirt identity — surface
    // axis, after depth (p9) and workspace prefix (p10).
    const RECS = { type: 'panel', contentRef: 'r', linkGroup: null, alwaysSolid: false };
    const base = initial();
    const SATD = { splitTree: null, floats: [{ id: 'pane:d', x: 5, y: 6, w: 30, h: 40, z: 2, pinned: false }], spatial: [], focused: null };
    const poison = { ...base, workspaces: [{ ...base.workspaces[0], layout: { ...base.workspaces[0].layout, panes: { ...base.workspaces[0].layout.panes, 'pane:d': RECS }, floats: [{ id: 'pane:d', x: 1, y: 2, w: 30, h: 40, z: 1, pinned: false }], satellites: { 'ctx:s': SATD } } }] };
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 1, state: poison });
    const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    const served = h.core.state();
    const p = join(h.core, 'ctx:w');
    const closeCmd = { kind: 'close-window', ctxId: 'ctx:s', panes: 'refloat', closed: SATD, scope: STRUCTURAL };
    h.core.receive(p, SUB(1, closeCmd));
    assert.strictEqual(ofType(p, 'commit').length, 1, 'close-window commits (non-verbatim)');
    const inverse = invertCommand(served, closeCmd);
    assert.strictEqual(inverse.kind, 'replace-layout', 'precondition: the recorded inverse is the coarse replace');
    h.core.receive(p, SUB(2, inverse));
    assert.strictEqual(ofType(p, 'reject').length, 0, 'the UNDO of the served state commits — surface moves are forgiven');
    h.core.dispose();
  });

  test('p13: READER PARITY — the EPHEMERAL arm survives a rotten snapshot state + a known-kind record (fold throw = refusal; the downstream repair closes)', async () => {
    // readDurableState folds the RAW bytes (throw = refusal, never a dead read); the
    // downstream repairBootState then closes the served state under the door — same
    // pipeline as the writer arm, witnessed end-to-end on the ephemeral boot.
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 2, state: null });
    await store.appendLog({ rev: 3, cmd: { kind: 'set-focused', paneId: null, scope: STRUCTURAL } });
    const locks = createMemoryLockHost();
    const held = await locks.acquire(WRITER_LOCK_NAME);          // force the ephemeral arm
    let h = null;
    await assert.doesNotReject(async () => { h = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() }); });
    assert.strictEqual(h.ephemeral, true);
    assert.strictEqual(isLayoutStateShaped(h.core.state()), true, 'the served ephemeral state passes the door');
    h.core.dispose(); held.release();
  });

  test("p13 MED: the [workspace] strip survives a ']' IN THE NAME — a batched rename to « Setup [A] » plus replace of the served state commits", async () => {
    // Measured pre-fix: the greedy-safe prefix `[^\]]*` cannot cross a ']' — legal names
    // (« Setup [A] », « EU]US ») re-absoluted the gate for every rename+verbatim flow, in
    // BOTH directions. Lazy prefix now.
    const RECX = { type: 'panel', contentRef: 'r', linkGroup: null, alwaysSolid: false };
    const base = initial();
    const poison = { ...base, workspaces: [{ ...base.workspaces[0], layout: { ...base.workspaces[0].layout, panes: { ...base.workspaces[0].layout.panes, 'pane:orph': RECX } } }] };
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 1, state: poison });
    const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    const p = join(h.core, 'ctx:w');
    const served = h.core.state();
    const lay = served.workspaces.find((w) => w.name === served.activeWorkspace).layout;
    h.core.receive(p, SUB(1, { kind: 'batch', commands: [
      { kind: 'rename-workspace', from: served.activeWorkspace, to: 'Setup [A]', scope: STRUCTURAL },
      { kind: 'replace-layout', layout: lay, scope: STRUCTURAL },
    ], scope: STRUCTURAL }));
    assert.strictEqual(ofType(p, 'reject').length, 0, "a ']' in the name no longer re-absolutes the gate");
    assert.strictEqual(ofType(p, 'commit').length, 1);
    h.core.dispose();
  });

  test('p10 HIGH: the closure is FENCED — a PROVEN-newer snapshot rides untouched IN DEPTH (served AND disk), never compacted over', async () => {
    // Measured pre-fix: a v2 snapshot whose future-shaped layouts fail TODAY's door was
    // MUTILATED per entry by the (unfenced) closure — panes 4→1, floats gone, and the boot
    // compact WROTE the mutilation over the newer snapshot: the version fence's read-only
    // promise, broken by the very pass added to protect serving. Depth probe, not names —
    // the envelope (names/version) survived while the layouts were gutted.
    const base = initial();
    const futur = { ...base, version: 2, workspaces: [
      { ...base.workspaces[0] },
      { name: 'Trading', thumbRef: null, layout: { ...base.workspaces[0].layout, futureField: { unknown: true }, splitTree: { rootOrientation: 'hex', root: { kind: 'futureleaf' } } } },
    ] };
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 11, state: futur });
    const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    const deepIntact = (w) => w !== undefined && w.layout.futureField !== undefined && w.layout.splitTree.rootOrientation === 'hex';
    assert.ok(deepIntact(h.core.state().workspaces.find((w) => w.name === 'Trading')), 'SERVED intact in depth');
    const snap = store.peek().snapshot;
    assert.ok(deepIntact(snap.state.workspaces.find((w) => w.name === 'Trading')), 'DISK intact in depth — no compact over the newer snapshot');
    assert.strictEqual(snap.rev, 11, 'the newer snapshot was never rewritten');
    h.core.dispose();
  });

  test('p10 MED: canonDirt strips the [workspace] prefix too — a BATCHED rename+replace of a served dirty state commits; fresh dirt inside the same batch still dies', async () => {
    // Measured pre-fix: inside ONE batch, rename moved the boot dirt's prefix ([Défaut] →
    // [Trading]) before the replace was judged — text mismatch, REJECT — while rename-then-
    // replace as two submits passed (the prior recomputes per submit). A location is not a
    // dirt identity, on the prefix axis like on the depth axis.
    const RECB = { type: 'panel', contentRef: 'r', linkGroup: null, alwaysSolid: false };
    const base = initial();
    const poison = { ...base, workspaces: [{ ...base.workspaces[0], layout: { ...base.workspaces[0].layout, panes: { ...base.workspaces[0].layout.panes, 'pane:orph': RECB } } }] };
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 1, state: poison });
    const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    const p = join(h.core, 'ctx:w');
    const served = h.core.state();
    const lay = served.workspaces.find((w) => w.name === served.activeWorkspace).layout;
    h.core.receive(p, SUB(1, { kind: 'batch', commands: [
      { kind: 'rename-workspace', from: served.activeWorkspace, to: 'Trading', scope: STRUCTURAL },
      { kind: 'replace-layout', layout: lay, scope: STRUCTURAL },
    ], scope: STRUCTURAL }));
    assert.strictEqual(ofType(p, 'reject').length, 0, 'the batched rename+replace of the SERVED state commits');
    assert.strictEqual(ofType(p, 'commit').length, 1);
    // the tooth: fresh dirt smuggled in the same batch shape still dies
    const dirty = structuredClone(h.core.state().workspaces.find((w) => w.name === h.core.state().activeWorkspace).layout);
    dirty.splitTree.root.group.active = 'pane:ghost';
    h.core.receive(p, SUB(2, { kind: 'batch', commands: [
      { kind: 'rename-workspace', from: 'Trading', to: 'Alpha', scope: STRUCTURAL },
      { kind: 'replace-layout', layout: dirty, scope: STRUCTURAL },
    ], scope: STRUCTURAL }));
    assert.strictEqual(ofType(p, 'reject').length, 1, 'FRESH dirt inside a rename batch still dies');
    h.core.dispose();
  });

  test('p9 HIGH-2 wiring: bootHub CLOSES the repair under the door — root-internals rot NEVER serves door-false (both arms feed repairBootState)', async () => {
    // The closure mechanics are witnessed in the layout battery; THIS pins the hub wiring —
    // a bootHub that fed normalizeBootState alone would serve the fuzz-measured 64% of
    // door-false states (welcome refused by every window, gestures buffered for life).
    const base = initial();
    const w0 = base.workspaces[0];
    const rot = { ...base, workspaces: [{ ...w0, layout: { ...w0.layout, splitTree: { rootOrientation: 'row', root: { kind: 'leaf', id: 'cell:main', group: { members: 'x', active: 'p' } } } } }] };
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 1, state: rot });
    const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    assert.strictEqual(isLayoutStateShaped(h.core.state()), true, 'the served boot state passes the STATE door');
    h.core.dispose();
  });

  test('seal p9 MED: the gate is DEPTH-CANONICAL — the recorded UNDO of a state the hub itself served is never rejectable after a depth-shifting gesture; M19: a prior of count 2 forgives exactly 2', async () => {
    // Measured pre-fix: boot dirt = two single-child branches (depths 0 and 1, command-door
    // VALID); wrap-root-with-pane (non-verbatim) shifted them to depths 1 and 2; the REAL
    // invertCommand output (replaceInverse — the recorded inverse of ~19 structural arms)
    // was then REJECTED « single-child branch at depth 0 » forever: Ctrl+Z dead after any
    // depth-changing gesture, the hub refusing to return to a state IT SERVED. Depth is a
    // position, not a dirt identity.
    const RECD = { type: 'panel', contentRef: 'r', linkGroup: null, alwaysSolid: false };
    const leafD = (id, pane) => ({ kind: 'leaf', id, group: { members: [pane], active: pane } });
    const monoD = (id, pane) => ({ kind: 'branch', children: [{ weight: 1, node: leafD(id, pane) }] });
    const base = initial();
    const dirtyTree = { rootOrientation: 'row', root: monoD('cell:d', 'pane:d') };   // mono at 0 AND 1
    const poison = { ...base, workspaces: [{ ...base.workspaces[0], layout: { ...base.workspaces[0].layout, splitTree: dirtyTree, panes: { 'pane:d': RECD } } }] };
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 1, state: poison });
    const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    const served = h.core.state();
    const p = join(h.core, 'ctx:w');
    const wrap = { kind: 'wrap-root-with-pane', side: 'start', newCellId: 'cell:wr', paneId: 'pane:wr', paneRecord: RECD, scope: STRUCTURAL };
    h.core.receive(p, SUB(1, wrap));
    assert.strictEqual(ofType(p, 'commit').length, 1, 'the depth-shifting gesture commits');
    const inverse = invertCommand(served, wrap);
    assert.strictEqual(inverse.kind, 'replace-layout', 'precondition: the recorded inverse is the coarse replace');
    h.core.receive(p, SUB(2, inverse));
    assert.strictEqual(ofType(p, 'reject').length, 0, 'the UNDO of a served state is NEVER rejectable (depth-canonical forgiveness)');
    assert.strictEqual(ofType(p, 'commit').length, 2);
    h.core.dispose();
    // M19 — multiset count ≥ 2: TWO identical dirts at the SAME depth forgive exactly two
    const twin = { rootOrientation: 'row', root: { kind: 'branch', children: [{ weight: 1, node: monoD('cell:a', 'pane:a') }, { weight: 1, node: monoD('cell:b', 'pane:b') }] } };
    const poison2 = { ...base, workspaces: [{ ...base.workspaces[0], layout: { ...base.workspaces[0].layout, splitTree: twin, panes: { 'pane:a': RECD, 'pane:b': RECD } } }] };
    const store2 = createMemoryDurableStore();
    await store2.writeSnapshot({ rev: 1, state: poison2 });
    const h2 = await bootHub({ store: store2, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    const served2 = h2.core.state().workspaces.find((w) => w.name === h2.core.state().activeWorkspace).layout;
    const p2 = join(h2.core, 'ctx:w');
    h2.core.receive(p2, SUB(1, { kind: 'replace-layout', layout: served2, scope: STRUCTURAL }));
    assert.strictEqual(ofType(p2, 'reject').length, 0, 'a count-2 prior forgives both occurrences (set-collapse would too — the NEXT assert splits them)');
    const tripled = { rootOrientation: 'row', root: { kind: 'branch', children: ['a', 'b', 'c'].map((k) => ({ weight: 1, node: monoD(`cell:3${k}`, `pane:3${k}`) })) } };
    h2.core.receive(p2, SUB(2, { kind: 'replace-layout', layout: { ...served2, splitTree: tripled, panes: { 'pane:3a': RECD, 'pane:3b': RECD, 'pane:3c': RECD } }, scope: STRUCTURAL }));
    assert.strictEqual(ofType(p2, 'reject').length, 1, 'THREE same-text dirts do not hide behind a count-2 prior');
    h2.core.dispose();
  });

  test('MED: the verbatim lint gate judges NEW dirt only — a lint-dirty REPAIRED boot state no longer false-rejects the toolbar seed, and fresh dirt still dies', async () => {
    // Measured pre-fix: a door-OK snapshot whose repair leaves « pane record but no
    // placement » (313/630 disk-rot corpus) made the ABSOLUTE gate reject every verbatim
    // command for life — replace-layout (the coarse undo) and set-slot-entries (the
    // first-boot toolbar seed, chart-controls). The gate now filters the boot baseline.
    const store = createMemoryDurableStore();
    const base = initial();
    // TWO boot-dirt flavors: a record with no placement (pane:orph — no location in the
    // message) AND a rescued float with no record (pane:resc — the message carries the LANE)
    const poison = { ...base, workspaces: base.workspaces.map((wk, i) => (i === 0 ? { ...wk, layout: { ...wk.layout, panes: { ...wk.layout.panes, 'pane:orph': RECZ }, satellites: { w1: { splitTree: null, floats: { 0: { id: 'pane:orph', ...R0, z: 1, pinned: false } }, spatial: [], focused: null }, w2: { splitTree: 'garbage', floats: [{ id: 'pane:resc', ...R0, z: 1, pinned: false }], spatial: [], focused: null } } } } : wk)) };
    await store.writeSnapshot({ rev: 1, state: poison });
    const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    const p = join(h.core, 'ctx:w');
    h.core.receive(p, SUB(1, { kind: 'set-slot-entries', slotId: 'slot:tb', entries: [], scope: STRUCTURAL }));
    assert.strictEqual(ofType(p, 'reject').length, 0, 'the toolbar seed COMMITS on a repaired-but-lint-dirty boot state');
    assert.strictEqual(ofType(p, 'commit').length, 1);
    // seal p7 MED: lint messages encode the dirt's LOCATION — a LEGAL gesture that merely
    // MOVES unchanged boot dirt (stash-pane: « placed (float) » → « placed (stash) ») pushed
    // the message out of a FROZEN baseline and the gate went absolute again. Judged against
    // the CURRENT state, the moved dirt stays prior — the seed still commits.
    h.core.receive(p, SUB(11, { kind: 'stash-pane', paneId: 'pane:resc', lastRect: null, index: null, scope: STRUCTURAL }));
    assert.strictEqual(ofType(p, 'commit').length, 2, 'the dirt-moving gesture itself commits (non-verbatim)');
    h.core.receive(p, SUB(12, { kind: 'set-slot-entries', slotId: 'slot:tb2', entries: [], scope: STRUCTURAL }));
    assert.strictEqual(ofType(p, 'reject').length, 0, 're-seed STILL commits after the boot dirt moved lanes (frozen-baseline regression)');
    assert.strictEqual(ofType(p, 'commit').length, 3);
    // the gate keeps its teeth: NEW dirt (a forged workspace with a dangling active tab) still dies
    const dirty = structuredClone(h.core.state().workspaces.find((w) => w.name === h.core.state().activeWorkspace).layout);
    dirty.splitTree.root.group.active = 'pane:ghost';
    h.core.receive(p, SUB(2, { kind: 'replace-layout', layout: dirty, scope: STRUCTURAL }));
    const rej = ofType(p, 'reject');
    assert.strictEqual(rej.length, 1, 'NEW dirt is still rejected');
    assert.ok(String(rej[0].reason).startsWith('layout-lint:'), `lint named it (${rej[0].reason})`);
    h.core.dispose();
  });
});

describe('hub-core — the ephemeral stance (wos-db-writer held elsewhere)', () => {
  test('boots the read-only fold; applies in memory; durable FROZEN at boot rev, journal untouched, no durable emission', async () => {
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 3, state: liveFold(3) });
    await store.appendLog({ rev: 4, cmd: SCRIPT[3] });
    const locks = createMemoryLockHost();
    const held = await locks.acquire(WRITER_LOCK_NAME);          // someone else is the writer
    assert.ok(held);
    const h = await boot({}, { store, locks });
    assert.strictEqual(h.ephemeral, true);
    assert.strictEqual(h.core.rev(), 4);
    assert.strictEqual(JSON.stringify(h.core.state()), JSON.stringify(liveFold(4)));
    assert.strictEqual(h.core.durableRev(), 4);

    const a = join(h.core, 'ctx:a');
    h.core.receive(a, SUB(1, { kind: 'move-float', paneId: 'pane:f', rect: { x: 1, y: 2, w: 200, h: 150 }, scope: paneScope('pane:f') }));
    assert.strictEqual(h.core.rev(), 5);
    assert.strictEqual(ofType(a, 'commit').length, 1);
    assert.strictEqual(h.core.durableRev(), 4, 'frozen at the boot rev — nothing new IS durable');
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(ofType(a, 'durable').length, 0);
    assert.strictEqual(store.peek().log.length, 1, 'the journal belongs to the real writer');
    h.core.dispose();
    held.release();
  });

  test('readDurableState: a gap ends the valid prefix (reader parity with db-writer boot)', async () => {
    const store = createMemoryDurableStore();
    await store.appendLog({ rev: 1, cmd: SCRIPT[0] });
    await store.appendLog({ rev: 2, cmd: SCRIPT[1] });
    await store.appendLog({ rev: 4, cmd: SCRIPT[3] });           // hole at 3
    const view = await readDurableState(store, initial);
    assert.strictEqual(view.rev, 2);
    assert.strictEqual(JSON.stringify(view.state), JSON.stringify(liveFold(2)));
  });
});

describe('hub-core — roster & lifecycle', () => {
  test('a detached port stops receiving; clients() reflects the roster', async () => {
    const h = await boot();
    const a = join(h.core, 'ctx:a');
    const b = join(h.core, 'ctx:b');
    assert.strictEqual(h.core.clients().length, 2);
    h.core.detach(b);
    assert.deepStrictEqual(h.core.clients(), [{ ctxId: 'ctx:a', buildSeq: 1, visible: true }]);
    h.core.receive(a, SUB(1, SCRIPT[0]));
    assert.strictEqual(ofType(a, 'commit').length, 1);
    assert.strictEqual(ofType(b, 'commit').length, 0);
    await settleUntil(() => h.core.durableRev() === 1);
    h.core.dispose();
  });

  test('kill + reboot from the same store converges byte-for-byte (rev preserved)', async () => {
    const h = await boot();
    const a = join(h.core, 'ctx:a');
    for (let i = 0; i < SCRIPT.length; i++) h.core.receive(a, SUB(i, SCRIPT[i]));
    await settleUntil(() => h.core.durableRev() === SCRIPT.length);
    h.core.dispose();                                            // releases the writer role

    const h2 = await boot({}, { store: h.store, locks: h.locks });
    assert.strictEqual(h2.ephemeral, false);
    assert.strictEqual(h2.core.rev(), SCRIPT.length);
    assert.strictEqual(JSON.stringify(h2.core.state()), JSON.stringify(liveFold()));
    assert.strictEqual(JSON.stringify(h2.core.state()), JSON.stringify(h.core.state()), 'successor ≡ predecessor');
    h2.core.dispose();
  });
});

describe('hub-core — zero entropy (the golden trace)', () => {
  test('two identical sessions produce byte-identical per-port transcripts', async () => {
    const run = async () => {
      const h = await boot({ compactAfter: 3 });
      const a = join(h.core, 'ctx:a');
      const b = join(h.core, 'ctx:b');
      h.core.receive(a, SUB(1, SCRIPT[0]));
      h.core.receive(b, SUB(1, SCRIPT[1]));
      h.core.receive(a, SUB(2, { kind: 'move-float', paneId: 'pane:ghost', rect: { x: 0, y: 0, w: 9, h: 9 }, scope: paneScope('pane:ghost') }));  // refused
      h.core.receive(b, SUB(2, SCRIPT[2]));
      h.core.receive(a, SUB(3, SCRIPT[3]));
      await settleUntil(() => h.core.durableRev() === 4);
      h.idle.fire();
      await settleUntil(() => h.store.peek().log.length === 0);
      const transcript = JSON.stringify({ a: a.received, b: b.received, state: h.core.state(), rev: h.core.rev(), snap: h.store.peek().snapshot.rev });
      h.core.dispose();
      return transcript;
    };
    const t1 = await run();
    const t2 = await run();
    assert.strictEqual(t1, t2, 'the hub is entropy-free: rev is the only order');
  });
});

// ── P7 S3ter : tail éphémère, cap, promotion, onSuperseded ────────────────────────────────────
describe('hub-core — S3ter : le tail éphémère et la promotion', () => {
  test('cap du tail : le submit qui DÉPASSERAIT draine PRÉVENTIVEMENT (superseded byBuildSeq=0, onSuperseded 1×)', async () => {
    const locks = createMemoryLockHost();
    const hold = await locks.acquire(WRITER_LOCK_NAME);   // stance éphémère : lock tenu ailleurs
    const supers = [];
    const b = await boot({ ephemeralTailCap: 2, onSuperseded: () => supers.push(1) }, { locks });
    assert.strictEqual(b.ephemeral, true);
    assert.deepStrictEqual(b.ephemeralBase, { line: 0, durableRev: 0, writes: 0, snapRev: 0, snapSeq: 0 });   // [R41] F4 : la base retient le 4e axe · [R44] F2 : et le 5e
    const a = join(b.core, 'ctx:a');
    b.core.receive(a, SUB(1, SCRIPT[0]));
    b.core.receive(a, SUB(2, SCRIPT[1]));
    b.core.receive(a, SUB(3, SCRIPT[2]));            // dépasserait le cap 2 → drain préventif
    assert.strictEqual(b.core.rev(), 2, 'le 3e n\'est PAS appliqué');
    assert.strictEqual(b.core.superseded(), true);
    const sup = ofType(a, 'superseded');
    assert.strictEqual(sup.length, 1);
    assert.strictEqual(sup[0].byBuildSeq, 0, 'fail-stop — personne n\'est périmé');
    assert.deepStrictEqual(ofType(a, 'reject').map((m) => m.reason), ['superseded'], 'le 3e rejeté');
    assert.strictEqual(supers.length, 1, 'onSuperseded exactement une fois');
    hold.release();
  });

  test('PROMOTION au niveau core : journal-forward même-ligne — les seules frames nouvelles sont des durable', async () => {
    const locks = createMemoryLockHost();
    const hold = await locks.acquire(WRITER_LOCK_NAME);
    const store = createMemoryDurableStore();
    await store.writeMeta({ line: 4 });               // un défunt servait la ligne 4
    const b = await boot({}, { locks, store });
    assert.deepStrictEqual(b.ephemeralBase, { line: 4, durableRev: 0, writes: 0, snapRev: 0, snapSeq: 0 });   // [R41] F4 : la base retient le 4e axe · [R44] F2 : et le 5e
    const a = join(b.core, 'ctx:a');
    b.core.receive(a, SUB(1, SCRIPT[0]));
    b.core.receive(a, SUB(2, SCRIPT[1]));
    assert.strictEqual(b.core.durableRev(), 0, 'gelé');
    const framesBefore = a.received.length;
    hold.release();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const r = await adoptDbWriter({ store, lease, expectLine: 4, expectDurableRev: 0, expectWrites: (await store.readMeta())?.writes ?? 0, expectSnapRev: 0, expectSnapSeq: (await store.readSnapshot())?.seq ?? 0 });
    assert.ok('writer' in r);
    b.core.promote(r.writer);
    await settleUntil(() => b.core.durableRev() === 2);
    const fresh = a.received.slice(framesBefore);
    assert.ok(fresh.length > 0 && fresh.every((m) => m.t === 'durable'), 'zéro welcome/commit/superseded — invisible');
    assert.deepStrictEqual(store.peek().log.map((x) => x.rev), [1, 2], 'tail journal-forwardé');
    assert.strictEqual(store.peek().meta.line, 4, 'MÊME ligne — jamais bumpée');
    b.core.receive(a, SUB(3, SCRIPT[2]));            // post-promotion : persiste normalement
    await settleUntil(() => b.core.durableRev() === 3);
    b.core.dispose();
  });

  test('promote REFUSÉ (core déjà writer) ⇒ le writer offert est DISPOSÉ (son lease serait relâché)', async () => {
    const b = await boot();                           // writer réel — pas éphémère
    let disposedCount = 0;
    b.core.promote({ dispose: () => { disposedCount += 1; } });
    assert.strictEqual(disposedCount, 1, 'refus ⇒ dispose (jamais de zombie holder)');
    b.core.dispose();
  });

  test('noticeForked : drain fail-stop idempotent (une seule frame superseded, byBuildSeq 0)', async () => {
    const locks = createMemoryLockHost();
    const hold = await locks.acquire(WRITER_LOCK_NAME);
    const b = await boot({}, { locks });
    const a = join(b.core, 'ctx:a');
    b.core.noticeForked();
    b.core.noticeForked();                            // idempotent
    assert.strictEqual(b.core.superseded(), true);
    const sup = ofType(a, 'superseded');
    assert.strictEqual(sup.length, 1);
    assert.strictEqual(sup[0].byBuildSeq, 0);
    hold.release();
    b.core.dispose();
  });
});

// ── S4-1 : leader-claim — le hub REFLÈTE l'élection, il n'arbitre pas ─────────────────────────
describe('hub-core — S4-1 : leader-claim, reflet sans arbitrage', () => {
  test('claim d\'un helloed → roster {leader} ; re-claim MÊME ctx → change-only, AUCUNE frame', async () => {
    const b = await boot();
    const a = join(b.core, 'ctx:a');
    const before = ofType(a, 'roster').length;
    b.core.receive(a, { t: 'leader-claim' });
    assert.strictEqual(ofType(a, 'roster').length, before + 1, 'une frame');
    assert.strictEqual(ofType(a, 'roster').at(-1).leader, 'ctx:a');
    b.core.receive(a, { t: 'leader-claim' });
    assert.strictEqual(ofType(a, 'roster').length, before + 1, 're-claim du même ctx : change-only');
    b.core.dispose();
  });

  test('claim d\'un AUTRE ctx ÉCRASE (l\'élection a changé de main — le hub suit, dernier claim gagne)', async () => {
    const b = await boot();
    const a = join(b.core, 'ctx:a');
    const c = join(b.core, 'ctx:c');
    b.core.receive(a, { t: 'leader-claim' });
    b.core.receive(c, { t: 'leader-claim' });
    assert.strictEqual(ofType(a, 'roster').at(-1).leader, 'ctx:c', 'écrasé chez A');
    assert.strictEqual(ofType(c, 'roster').at(-1).leader, 'ctx:c');
    b.core.dispose();
  });

  test('claim pré-hello : dropé silencieux ; claim sur hub DRAINÉ : dropé', async () => {
    const b = await boot();
    const bare = mkPort();
    b.core.attach(bare);
    b.core.receive(bare, { t: 'leader-claim' });     // pré-hello — misuse
    assert.strictEqual(ofType(bare, 'roster').length, 0);
    const h = join(b.core, 'ctx:h');
    b.core.noticeNewerBuild(9);                      // drainé
    const n = ofType(h, 'roster').length;
    b.core.receive(h, { t: 'leader-claim' });
    assert.strictEqual(ofType(h, 'roster').length, n, 'drained : le roster est au successeur');
    b.core.dispose();
  });

  test('detach du LEADER (funnel) → clé effacée DANS LA MÊME frame que le shrink', async () => {
    const b = await boot();
    const a = join(b.core, 'ctx:a');
    const c = join(b.core, 'ctx:c');
    b.core.receive(a, { t: 'leader-claim' });
    const before = ofType(c, 'roster').length;
    b.core.detach(a);                                // le leader part
    const rosters = ofType(c, 'roster');
    assert.strictEqual(rosters.length, before + 1, 'UNE frame — effacement et shrink ensemble');
    assert.strictEqual(rosters.at(-1).leader, null);
    assert.deepStrictEqual(rosters.at(-1).wins.map((w) => w.ctxId), ['ctx:c']);
    b.core.dispose();
  });

  test('detach d\'un NON-leader → la clé est conservée', async () => {
    const b = await boot();
    const a = join(b.core, 'ctx:a');
    const c = join(b.core, 'ctx:c');
    b.core.receive(a, { t: 'leader-claim' });
    b.core.detach(c);
    assert.strictEqual(ofType(a, 'roster').at(-1).leader, 'ctx:a', 'conservé');
    b.core.dispose();
  });
});

describe('S4-3 seal p14 — boot dirt is a FLOOR; name-exact prefix strip; reader rev door', () => {
  const RECY = { type: 'panel', contentRef: 'r', linkGroup: null, alwaysSolid: false };
  const dirtyBoot = async () => {
    const base = initial();
    const w0 = base.workspaces[0];
    const tree = { rootOrientation: 'row', root: { kind: 'branch', children: [
      { weight: 1, node: { kind: 'leaf', id: 'cell:main', group: { members: [DEFAULT_CHART_PANE_ID], active: DEFAULT_CHART_PANE_ID } } },
      { weight: 1, node: { kind: 'leaf', id: 'cell:b', group: { members: ['pane:b'], active: 'pane:b' } } },
    ] } };
    const poison = { ...base, workspaces: [{ ...w0, layout: { ...w0.layout, splitTree: tree } }] };
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 1, state: poison });
    return bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
  };

  test('p14 MED: dirt a LEGAL gesture made DISAPPEAR is still forgiven — the recorded UNDO of a served state commits; fresh same-text dirt above the boot floor still dies', async () => {
    const h = await dirtyBoot();
    const served = h.core.state();
    const p = join(h.core, 'ctx:w');
    const close = { kind: 'close-cell', cellId: 'cell:b', scope: STRUCTURAL };
    h.core.receive(p, SUB(1, close));
    assert.strictEqual(ofType(p, 'commit').length, 1, 'the dirt-removing gesture commits');
    const inverse = invertCommand(served, close);
    assert.strictEqual(inverse.kind, 'replace-layout');
    h.core.receive(p, SUB(2, inverse));
    assert.strictEqual(ofType(p, 'reject').length, 0, 'the UNDO of the served state commits — the boot floor forgives');
    const cur = h.core.state().workspaces.find((w) => w.name === h.core.state().activeWorkspace).layout;
    const tri = { rootOrientation: 'row', root: { kind: 'branch', children: [
      { weight: 1, node: { kind: 'leaf', id: 'cell:main', group: { members: [DEFAULT_CHART_PANE_ID], active: DEFAULT_CHART_PANE_ID } } },
      { weight: 1, node: { kind: 'leaf', id: 'cell:x1', group: { members: ['pane:b'], active: 'pane:b' } } },
      { weight: 1, node: { kind: 'leaf', id: 'cell:x2', group: { members: ['pane:c'], active: 'pane:c' } } },
    ] } };
    h.core.receive(p, SUB(3, { kind: 'replace-layout', layout: { ...cur, splitTree: tri }, scope: STRUCTURAL }));
    assert.strictEqual(ofType(p, 'reject').length, 1, 'above the floor, fresh dirt still dies (MAX, never the sum)');
    h.core.dispose();
  });

  test("p14 LOW: the [workspace] strip is NAME-EXACT — « EU] US » (bracket + space inside the name) no longer re-absolutes the gate", async () => {
    const base = initial();
    const poison = { ...base, workspaces: [{ ...base.workspaces[0], layout: { ...base.workspaces[0].layout, panes: { ...base.workspaces[0].layout.panes, 'pane:orph': RECY } } }] };
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 1, state: poison });
    const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    const p = join(h.core, 'ctx:w');
    const served = h.core.state();
    const lay = served.workspaces.find((w) => w.name === served.activeWorkspace).layout;
    h.core.receive(p, SUB(1, { kind: 'batch', commands: [
      { kind: 'rename-workspace', from: served.activeWorkspace, to: 'EU] US', scope: STRUCTURAL },
      { kind: 'replace-layout', layout: lay, scope: STRUCTURAL },
    ], scope: STRUCTURAL }));
    assert.strictEqual(ofType(p, 'reject').length, 0, "a '] ' inside the name is stripped exactly");
    h.core.dispose();
  });

  test('p14 (M6): the READER rev door is witnessed — a non-uint snapshot rev boots ephemeral with a UINT durable base (the S3ter adoption never sees rot)', async () => {
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 1.5, state: initial() });
    const locks = createMemoryLockHost();
    const held = await locks.acquire(WRITER_LOCK_NAME);
    const h = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    assert.strictEqual(h.ephemeral, true);
    assert.ok(Number.isInteger(h.ephemeralBase.durableRev), `the ephemeral base is a UINT (${h.ephemeralBase.durableRev})`);
    h.core.dispose(); held.release();
  });
});

describe('S4-3 seal p15 — a failed repair-compaction never leaves a LYING writer', () => {
  const R0 = { x: 24, y: 24, w: 320, h: 240 };
  const RECP = { type: 'panel', contentRef: 'ref:p', linkGroup: null, alwaysSolid: false };
  const seedPoisonJournal = async (store) => {
    await store.appendLog({ rev: 1, cmd: { kind: 'float-pane', paneId: 'pane:pz', rect: R0, z: 1, pinned: false, paneRecord: RECP, index: null, scope: paneScope('pane:pz') } });
    await store.appendLog({ rev: 2, cmd: { kind: 'detach-pane', paneId: 'pane:pz', toWindow: '', rect: R0, z: 1, index: null, from: { kind: 'float', rect: R0, z: 1, pinned: false }, scope: STRUCTURAL } });
  };
  test('p15 MED: non-fencing write failure + CLEAN journal ⇒ ephemeral stance — zero durable frames, the client ring RETAINS (§13bis re-submission converges)', async () => {
    // Measured pre-fix on p6's own fixture pushed one step: the hub stayed writer=true,
    // acked-and-DURABLE'd a move-float whose record replays onto the UNREPAIRED disk at the
    // next boot — the ring purged (retained=0), (500,400) reverted to (24,24) at reload,
    // and a dead satellite window resurrected. The promised fail-stop (« fenced at the
    // first persist ») only existed when dropped>0 — a clean journal never fenced.
    const mem = createMemoryDurableStore();
    await seedPoisonJournal(mem);                    // repair needed ⇒ the compact will be attempted
    const store = { ...mem, writeSnapshot: () => Promise.reject(new Error('QuotaExceededError')) };
    const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    assert.strictEqual(h.ephemeral, true, 'degraded to the sealed ephemeral stance');
    assert.strictEqual(h.ephemeralBase, null, 'no S3ter adoption base over a store that refused the repair');
    const p = join(h.core, 'ctx:w');
    h.core.receive(p, SUB(1, { kind: 'move-float', paneId: 'pane:pz', rect: { ...R0, x: 500, y: 400 }, scope: paneScope('pane:pz') }));
    assert.strictEqual(ofType(p, 'commit').length, 1, 'still pilots in memory');
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(ofType(p, 'durable').length, 0, 'ZERO durable frames — the watermark never lies, the ring retains');
    h.core.dispose();
  });
});

describe('S4-3 seal p16 — the boot-dirt floor is fenced; proven-newer with a rotten envelope stays ALIVE', () => {
  test('p16 MED: a proven-newer state with an unwalkable envelope boots BOTH arms ephemeral — the floor seed never touches the one class the closure serves unrepaired', async () => {
    // Measured pre-fix: {version:2, workspaces:[null]} made the floor's lintLayout call
    // throw AT CONSTRUCTION — bootHub rejected on writer AND reader arms, server.bind never
    // ran, both windows got ZERO frames and the newer-build bus announce could not drain
    // (terminate=0): a mute, undrainable realm — while the legacy twin booted read-only on
    // the same bytes. 3.8% of a 2000-seed v2 rot corpus.
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 3, state: { version: 2, activeWorkspace: 'x', workspaces: [null] } });
    const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    assert.strictEqual(h.ephemeral, true, 'proven-newer boots the ephemeral stance, alive');
    h.core.dispose();
  });
});

describe('S4-3 seal p17 — twin symmetry on write-broken stores; the three witness holes', () => {
  const RECQ = { type: 'panel', contentRef: 'r', linkGroup: null, alwaysSolid: false };

  test('p17 HIGH: an epoch-bump failure (the store\'s acquireEpoch refused) degrades bootHub to the READER stance — hydrated from disk, never a dead realm', async () => {
    // Measured pre-fix: openDbWriter was NOT in a try — bootHub REJECTED, server.bind never
    // ran, zero frames/close/reconnect: the window showed the DEFAULT workspace while its
    // layout sat intact on disk, on every reload. The legacy twin catches this class.
    const mem = createMemoryDurableStore();
    await mem.writeSnapshot({ rev: 4, state: initial() });
    const store = { ...mem, acquireEpoch: () => Promise.reject(new Error('NotAllowedError')) };   // [SEAM] fixture : le bump d'époque est `acquireEpoch`
    const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    assert.strictEqual(h.ephemeral, true, 'degraded to the reader/ephemeral stance');
    assert.strictEqual(h.core.rev(), 4, 'hydrated from the DISK state, not the default');
    h.core.dispose();
  });

  test('p17 MED: a writer FENCED by its own boot repair with a CLEAN normalized state still degrades (the p15 branch is reached via fenced-at-boot)', async () => {
    // Measured pre-fix: normalized === b.state skipped the compact, so the p15 catch never
    // ran — ephemeral:false with a FENCED writer: no promotion waiter, a watermark it could
    // never advance, one gesture looping terminate/respawn (line 1→4) into an island.
    const mem = createMemoryDurableStore();
    await mem.writeSnapshot({ rev: 3, state: initial() });
    await mem.appendLog({ rev: 5, cmd: { kind: 'set-focused', paneId: null, scope: STRUCTURAL } });   // gap ⇒ repair ⇒ fence
    const store = { ...mem, writeSnapshot: () => Promise.reject(new Error('QuotaExceededError')) };
    const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    assert.strictEqual(h.ephemeral, true, 'fenced-at-boot ⇒ the ephemeral stance, never a fenced live writer');
    h.core.dispose();
  });

  test('p17 hole 1: the WRITER snapshot rev door refuses NEGATIVE revs too (p14 only witnessed the reader non-uint arm)', async () => {
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: -1, state: initial() });
    const w = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    const b = await w.boot(initial);
    assert.ok(Number.isInteger(b.rev) && b.rev >= 0, `a negative snapshot rev is ABSENT — boot rev is a uint (${b.rev})`);
    w.dispose();
  });

  test('p17 hole 2: readDurableState SORTS the physical journal (reader parity with the witnessed writer sort)', async () => {
    const store = createMemoryDurableStore();
    await store.appendLog({ rev: 2, cmd: { kind: 'float-pane', paneId: 'pane:b', rect: { x: 1, y: 2, w: 30, h: 40 }, z: 1, pinned: false, paneRecord: RECQ, index: null, scope: paneScope('pane:b') } });
    await store.appendLog({ rev: 1, cmd: { kind: 'float-pane', paneId: 'pane:a', rect: { x: 1, y: 2, w: 30, h: 40 }, z: 1, pinned: false, paneRecord: RECQ, index: null, scope: paneScope('pane:a') } });
    const view = await readDurableState(store, initial);
    assert.strictEqual(view.rev, 2, 'physical [2,1] reads as [1,2] — both gestures served');
    h0: { const ws = view.state.workspaces.find((w) => w.name === view.state.activeWorkspace).layout; assert.ok(ws.floats.some((f) => f.id === 'pane:a') && ws.floats.some((f) => f.id === 'pane:b'), 'both acked-durable gestures visible'); break h0; }
  });

  test('p17 hole 3: the drain flushes EVERY pipelined persist before superseded broadcasts (≥2 in flight, resolved separately)', async () => {
    // Measured on the mutant: append(1), BROADCAST superseded, append(2) with the lease NO
    // LONGER HELD — a successor could already be appending. The pinned order is
    // flush → release → broadcast.
    const mem = createMemoryDurableStore();
    const parked = [];
    const store = { ...mem, appendLog: (r) => new Promise((res) => { parked.push({ r, res: () => mem.appendLog(r).then(res) }); }) };
    const h = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    const p = join(h.core, 'ctx:w');
    h.core.receive(p, SUB(1, { kind: 'set-focused', paneId: null, scope: STRUCTURAL }));
    h.core.receive(p, SUB(2, { kind: 'set-focused', paneId: DEFAULT_CHART_PANE_ID, scope: paneScope(DEFAULT_CHART_PANE_ID) }));
    assert.strictEqual(parked.length, 2, 'two persists in flight');
    const p2 = mkPort();
    h.core.attach(p2);
    h.core.receive(p2, { t: 'hello', v: 1, ctxId: 'ctx:newer', buildSeq: 9, buildId: 'b9', lastSeenRev: 0 });
    // the drain must WAIT: superseded is not broadcast while persists are pending
    for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
    assert.strictEqual(ofType(p, 'superseded').length, 0, 'no superseded while persists are in flight');
    parked[0].res();
    for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
    assert.strictEqual(ofType(p, 'superseded').length, 0, 'still waiting on the second persist');
    parked[1].res();
    await settleUntil(() => ofType(p, 'superseded').length > 0);
    assert.ok(true, 'superseded broadcast only after the LAST persist settled');
    h.core.dispose();
  });
});

describe('S4-3 seal p18 — the promote role is taken on SUCCESS only; SAFE-integer rev doors', () => {
  test('p18 HIGH: a LIVE submit inside the promote-compaction window joins the retained tail — no « second writer » supersede, no early durable', async () => {
    // Measured pre-fix (both arms): writer=w was taken SYNCHRONOUSLY, so a live submit in
    // the compaction window skipped the tail and persistPipelined directly — with a
    // non-fencing failure the durable lie escaped before the p17 degradation; with NO
    // failure the live rev outran the adopted cursors (« a second writer? ») and the realm
    // TERMINATED on the invisible-promotion path.
    const mem = createMemoryDurableStore();
    await mem.appendLog({ rev: 1, cmd: { kind: 'set-focused', paneId: null, scope: STRUCTURAL } });
    await mem.appendLog({ rev: 2, cmd: { kind: 'set-focused', paneId: null, scope: STRUCTURAL } });
    let park = null;
    const store = { ...mem, writeSnapshot: (s) => new Promise((res) => { park = () => mem.writeSnapshot(s).then(res); }) };
    const locks = createMemoryLockHost();
    const held = await locks.acquire(WRITER_LOCK_NAME);
    let sup = 0;
    const h = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle(), onSuperseded: () => { sup += 1; } });
    const p = join(h.core, 'ctx:w');
    h.core.receive(p, SUB(1, { kind: 'set-focused', paneId: null, scope: STRUCTURAL }));           // retained tail (rev 3)
    held.release();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const adopted = await adoptDbWriter({ store, lease, expectLine: h.ephemeralBase.line, expectDurableRev: h.ephemeralBase.durableRev, expectWrites: h.ephemeralBase.writes, expectSnapRev: h.ephemeralBase.snapRev, expectSnapSeq: h.ephemeralBase.snapSeq });
    h.core.promote(adopted.writer);                  // compaction PARKED in flight
    for (let i = 0; i < 50 && park === null; i++) await new Promise((r) => setImmediate(r));   // p19: writeMeta bumps first
    h.core.receive(p, SUB(2, { kind: 'set-focused', paneId: DEFAULT_CHART_PANE_ID, scope: paneScope(DEFAULT_CHART_PANE_ID) }));   // LIVE gesture (rev 4)
    assert.strictEqual(ofType(p, 'durable').length, 0, 'no durable can escape before the precondition settles');
    park();                                          // the compaction settles AFTER
    await settleUntil(() => ofType(p, 'durable').some((m) => m.revD >= 4));
    assert.strictEqual(sup, 0, 'NO supersede — the live gesture joined the retained tail');
    assert.strictEqual(ofType(p, 'commit').length, 2, 'both gestures committed');
    h.core.dispose();
  });

  test('p18 MED + hole: the snapshot rev doors are SAFE-integer on BOTH twins — 1e21 (rev+1===rev, frozen forever) and 3.5 (the writer leg) read as ABSENT', async () => {
    // Measured pre-fix: {rev:1e21} passed isInteger — welcome rev 1e21, three legal commits
    // ALL at rev 1e21 (§13bis lost its order), durable frames NEVER again, the whole
    // session torn at reboot, and the idle compaction re-cemented {rev:1e21} each session.
    for (const rot of [1e21, 2 ** 53, 3.5]) {
      const store = createMemoryDurableStore();
      await store.writeSnapshot({ rev: rot, state: initial() });
      const w = await openDbWriter({ store, lockHost: createMemoryLockHost() });
      const b = await w.boot(initial);
      assert.ok(Number.isSafeInteger(b.rev), `writer twin: rev ${rot} reads as ABSENT (boot rev ${b.rev})`);
      w.dispose();
      const view = await readDurableState(store, initial);
      assert.ok(Number.isSafeInteger(view.rev), `reader twin: rev ${rot} reads as ABSENT (view rev ${view.rev})`);
    }
  });
});

describe('S4-3 seal p19 — one rev quantity; the LINE door; the writes fingerprint; the double-offer guard', () => {
  test('p19 HIGH-1: the ephemeral core serves the SAME rev as its S3ter base on a NON-contiguous journal — the promotion survives, welcome is coherent', async () => {
    const store = createMemoryDurableStore();
    await store.appendLog({ rev: 1, cmd: { kind: 'set-focused', paneId: null, scope: STRUCTURAL } });
    await store.appendLog({ rev: 2, cmd: { kind: 'future-kind' } });                       // uninterpretable ⇒ hole
    await store.appendLog({ rev: 3, cmd: { kind: 'set-focused', paneId: null, scope: STRUCTURAL } });
    const locks = createMemoryLockHost();
    const held = await locks.acquire(WRITER_LOCK_NAME);
    const h = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    assert.strictEqual(h.core.rev(), h.ephemeralBase.durableRev, 'ONE quantity — rev === base.durableRev');
    const p = join(h.core, 'ctx:w');
    held.release();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const adopted = await adoptDbWriter({ store, lease, expectLine: h.ephemeralBase.line, expectDurableRev: h.ephemeralBase.durableRev, expectWrites: h.ephemeralBase.writes, expectSnapRev: h.ephemeralBase.snapRev, expectSnapSeq: h.ephemeralBase.snapSeq });
    assert.ok(!('forked' in adopted), 'the adoption succeeds');
    h.core.promote(adopted.writer);
    for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
    h.core.receive(p, SUB(1, { kind: 'set-focused', paneId: null, scope: STRUCTURAL }));   // first live gesture
    await settleUntil(() => ofType(p, 'durable').length > 0);
    assert.strictEqual(h.core.superseded(), false, 'NO « second writer » supersede — the promotion held');
    h.core.dispose();
  });

  test("p19 HIGH-2: the LINE axis is doored — line '5' and 1e21 read as ABSENT (fresh epochs, never concat, never frozen)", async () => {
    for (const rot of ['5', 1e21, {}]) {
      const store = createMemoryDurableStore();
      await store.writeMeta({ line: rot });
      const w = await openDbWriter({ store, lockHost: createMemoryLockHost() });
      assert.strictEqual(w.line(), 1, `line ${JSON.stringify(rot)} reads as ABSENT ⇒ epoch 1`);
      w.dispose();
      assert.strictEqual(store.peek().meta.line, 1, 'the CEMENTED meta is now a clean uint');
    }
  });

  test('p19 HIGH-3: the writes FINGERPRINT sees the legacy twin — an adoption after a frozen-rev compact FORKS instead of erasing the legacy gestures', async () => {
    // The REAL couple (measured): the legacy twin boots FIRST (owns the lock), the hub boots
    // ephemeral DURING its reign, the legacy keeps compacting at its FROZEN bootRev — line and
    // durableMax move NOTHING the {line, durableMax} predicate reads. Only writes sees it.
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const wLegacy = await openDbWriter({ store, lockHost: locks });      // legacy reign: line bumped BEFORE the hub reads it
    const h = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    assert.strictEqual(h.ephemeral, true, 'lock held by legacy ⇒ ephemeral stance');
    const base = h.ephemeralBase;
    await wLegacy.compact(initial(), 0);             // legacy gesture AFTER the hub boot: state moved, rev frozen
    wLegacy.dispose();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const adopted = await adoptDbWriter({ store, lease, expectLine: base.line, expectDurableRev: base.durableRev, expectWrites: base.writes, expectSnapRev: base.snapRev, expectSnapSeq: base.snapSeq });
    assert.ok('forked' in adopted, 'the fingerprint moved ⇒ FORK — never an « unchanged » adoption erasing legacy work');
    h.core.dispose();
  });

  test('p19 MED ⇄ [R44] F2 ⇄ [SPEC-ATK F2] : un rev POURRI reste dooré — il ne fourche NI par le rev NI par son atterrissage (le rot n\'est un mouvement pour PERSONNE)', async () => {
    // RE-ADJUGÉ une DEUXIÈME fois, sous INV-2.2 étendu (SPEC-ATK F2 : la porte-par-rev vit
    // aussi dans l'adoption ET la capture). [R44] comptait l'atterrissage d'un rot comme un
    // mouvement de disque (fourche « wrongly once ») — au prix que [R45] F2-LOW a mesuré
    // honnêtement : la base S3ter n'est capturée qu'UNE fois, donc chaque atterrissage
    // hostile coûtait un respawn ENTIER (6 fourches / 0 adoptions sur 6 laps). Depuis la
    // trust boundary UNIFORME : un record à rev pourri ne témoigne sur AUCUN axe — il
    // n'est pas un mouvement non plus. L'adoption capturée AVANT son atterrissage ADOPTE :
    // le disque UTILE n'a pas bougé (le rot est illisible, jamais servi, aucun juge ne
    // l'écoute — INV-2.2), et le premier compact du promu l'ÉCRASE. L'hostile-qui-écrit-
    // du-rot ne force plus AUCUN respawn ; un hostile qui écrit du SAIN bouge les axes et
    // fourche comme avant. Ce que p19 protégeait tient PLUS FORT : jamais une fourche
    // fabriquée par un rev pourri — ni permanente, ni « une fois ».
    const store = createMemoryDurableStore();
    await store.appendLog({ rev: 1, cmd: { kind: 'set-focused', paneId: null, scope: STRUCTURAL } });
    const locks = createMemoryLockHost();
    const held = await locks.acquire(WRITER_LOCK_NAME);
    const h = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    await store.writeSnapshot({ rev: 3.5, state: initial() });   // rot lands AFTER the ephemeral boot
    assert.strictEqual((await store.readSnapshot()).rev, 3.5, 'le rot a bien atterri (plafond 0 ≤ 0, pas d\'attente fournie)');
    held.release();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const adopted = await adoptDbWriter({ store, lease, expectLine: h.ephemeralBase.line, expectDurableRev: h.ephemeralBase.durableRev, expectWrites: h.ephemeralBase.writes, expectSnapRev: h.ephemeralBase.snapRev, expectSnapSeq: h.ephemeralBase.snapSeq });
    assert.ok(!('forked' in adopted), '[SPEC-ATK F2] : le rot n\'est un mouvement pour personne — l\'adoption capturée avant lui ADOPTE (avant : un respawn par atterrissage hostile)');
    const w = adopted.writer;
    await w.compact(initial(), 1);
    const after = await store.readSnapshot();
    assert.strictEqual(after.rev, 1, 'le premier compact du promu ÉCRASE le rot — la convergence ne coûte plus un respawn');
    assert.strictEqual(after.seq, 1, 'le seq repart de l\'espace du disque UTILE (landedSeqOf : le rot n\'a jamais compté)');
    w.dispose();
    h.core.dispose();
  });

  test('p19 LOW: the double-offer guard is witnessed — the second offer is DISPOSED, no lease leaks even through core.dispose()', async () => {
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const held = await locks.acquire(WRITER_LOCK_NAME);
    const h = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    held.release();
    const l1 = await locks.acquire(WRITER_LOCK_NAME);
    const a1 = await adoptDbWriter({ store, lease: l1, expectLine: h.ephemeralBase.line, expectDurableRev: h.ephemeralBase.durableRev, expectWrites: h.ephemeralBase.writes, expectSnapRev: h.ephemeralBase.snapRev, expectSnapSeq: h.ephemeralBase.snapSeq });
    h.core.promote(a1.writer);                       // offer 1 in flight
    let disposed2 = false;
    const w2 = { boot: async () => ({}), persist: async () => {}, compact: async () => {}, lastDurableRev: () => 0, logSizeSinceSnapshot: () => 0, line: () => 0, fenced: () => false, dispose: () => { disposed2 = true; } };
    h.core.promote(w2);                              // offer 2 — must be refused AND disposed
    assert.strictEqual(disposed2, true, 'the double offer was disposed on refusal');
    for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
    h.core.dispose();
  });
});

describe('S4-3 seal p20 — the S3ter base is a FENCED capture; the proven-newer base reads the REAL fingerprint', () => {
  const FLOATP = (id) => ({ kind: 'float-pane', paneId: id, rect: { x: 1, y: 2, w: 200, h: 150 }, z: 1, pinned: false, paneRecord: { type: 'panel', contentRef: 'r', linkGroup: null, alwaysSolid: false }, index: null, scope: { structural: false, paneIds: [id] } });
  test('p20 HIGH: a legacy gesture landing inside the boot read window is never laundered — the adoption sees a COHERENT base and the promotion keeps the victim', async () => {
    const { bootLayout } = await import('./boot-layout.ts');
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const bl = await bootLayout({ store, lockHost: locks, lockName: WRITER_LOCK_NAME });
    bl.model.dispatch(FLOATP('pane:vieux')); await bl.flush();
    let injected = false;
    const store2 = Object.create(store);
    store2.readMeta = async () => {
      if (!injected) { injected = true; bl.model.dispatch(FLOATP('pane:VICTIME')); await bl.flush(); }
      return store.readMeta();
    };
    const h = await bootHub({ store: store2, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    assert.ok(injected, 'the gesture landed inside the read window');
    bl.dispose();
    const base = h.ephemeralBase;
    if (base !== null) {
      const lease = await locks.acquire(WRITER_LOCK_NAME);
      const adopted = await adoptDbWriter({ store, lease, expectLine: base.line, expectDurableRev: base.durableRev, expectWrites: base.writes, expectSnapRev: base.snapRev, expectSnapSeq: base.snapSeq });
      if (!('forked' in adopted)) {
        h.core.promote(adopted.writer);
        for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
        const after = await readDurableState(store, initial);
        assert.ok(JSON.stringify(after.state).includes('pane:VICTIME'),
          'ADOPTED ⇒ the served state already contained the victim — the promotion must never erase it');
      }
    }
    // whichever arm ran (coherent adoption, fork, or base null): the victim is on disk
    const finalDisk = await readDurableState(store, initial);
    assert.ok(JSON.stringify(finalDisk.state).includes('pane:VICTIME'), 'the victim survives the whole S3ter path');
    h.core.dispose();
  });
  test('p20 HIGH: a mutation between the fold and the POST-fingerprint forces a RE-FOLD — the second lap converges and serves the mutation', async () => {
    const { bootLayout } = await import('./boot-layout.ts');
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const bl = await bootLayout({ store, lockHost: locks, lockName: WRITER_LOCK_NAME });
    bl.model.dispatch(FLOATP('pane:vieux')); await bl.flush();
    let reads = 0; let injected = false;
    const store2 = Object.create(store);
    store2.readMeta = async () => {
      reads += 1;
      if (reads === 2 && !injected) { injected = true; bl.model.dispatch(FLOATP('pane:VICTIME')); await bl.flush(); }
      return store.readMeta();
    };
    const h = await bootHub({ store: store2, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    assert.ok(injected, 'the fenced capture reads the fingerprint at least twice (pre + post)');
    assert.ok(JSON.stringify(h.core.state()).includes('pane:VICTIME'),
      'the disagreement re-folded: the SERVED state contains the mid-window mutation');
    assert.ok(h.ephemeralBase !== null, 'the second lap was stable — the base survives');
    bl.dispose(); h.core.dispose();
  });
  test('p21 MED: the proven-newer stance NEVER arms the S3ter promotion — base null (armed, its only possible effects were confiscating the writer lock from the schema owner, or realm death by artificial fork)', async () => {
    const base0 = initial();
    const futur = { ...base0, version: 2, workspaces: [{ ...base0.workspaces[0], layout: { ...base0.workspaces[0].layout, futureExtra: { v2: true } } }] };
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 11, state: futur });
    await store.writeMeta({ line: 4, writes: 7 });
    const locks = createMemoryLockHost();
    const h = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    assert.strictEqual(h.ephemeral, true, 'proven-newer ⇒ ephemeral');
    assert.strictEqual(h.ephemeralBase, null, 'base NULL — hub-worker-main never arms the waiter on this stance');
    h.core.dispose();
  });
});

describe('S4-3 seal p21 — the repair is visible to the fenced capture; exhaustion serves an honest pair', () => {
  const FLOATP21 = (id) => ({ kind: 'float-pane', paneId: id, rect: { x: 1, y: 2, w: 200, h: 150 }, z: 1, pinned: false, paneRecord: { type: 'panel', contentRef: 'r', linkGroup: null, alwaysSolid: false }, index: null, scope: { structural: false, paneIds: [id] } });
  const panesOf21 = (st) => Object.keys(st.workspaces[0].layout.panes).length;
  test("p21 HIGH: the tenant's torn-tail repair inside the fold window forces a RE-FOLD — the promotion never compacts the pre-repair state (2 durable gestures used to be erased)", async () => {
    const { readDurableState } = await import('./db-writer.ts');
    const { applyCommand } = await import('./layout-store.ts');
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    await store.writeSnapshot({ rev: 2, state: applyCommand(initial(), FLOATP21('pane:a')) });
    await store.appendLog({ rev: 3, cmd: FLOATP21('pane:b') });
    await store.appendLog({ rev: 4, cmd: FLOATP21('pane:c') });
    await store.appendLog({ rev: 6, cmd: FLOATP21('pane:d') });          // hole at 5 → torn tail
    const W = await openDbWriter({ store, lockHost: locks });            // tenant: lock held, line bumped
    let logReads = 0;
    const store2 = Object.create(store);
    store2.readLog = async () => {
      logReads += 1;
      if (logReads === 2) await W.boot(initial);                         // the repair lands INSIDE the fold window
      return store.readLog();
    };
    const h = await bootHub({ store: store2, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    const truth = await readDurableState(store, initial);
    assert.strictEqual(panesOf21(h.core.state()), panesOf21(truth.state),
      'the capture re-folded — the served state IS the post-repair disk (snapRev is in the compared print)');
    W.dispose();
    if (h.ephemeralBase !== null) {
      const lease = await locks.acquire(WRITER_LOCK_NAME);
      const adopted = await adoptDbWriter({ store, lease, expectLine: h.ephemeralBase.line, expectDurableRev: h.ephemeralBase.durableRev, expectWrites: h.ephemeralBase.writes, expectSnapRev: h.ephemeralBase.snapRev, expectSnapSeq: h.ephemeralBase.snapSeq });
      if (!('forked' in adopted)) {
        h.core.promote(adopted.writer);
        for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
      }
    }
    const after = await readDurableState(store, initial);
    assert.strictEqual(panesOf21(after.state), panesOf21(truth.state), 'no durable gesture erased through the whole S3ter path');
    h.core.dispose();
  });
  test('p21 LOW: under capture EXHAUSTION the served pair is one that existed on disk — the fold stop point, never last-state × later-rev', async () => {
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    for (let r = 1; r <= 4; r++) await store.appendLog({ rev: r, cmd: FLOATP21(`pane:${r}`) });
    const held = await locks.acquire(WRITER_LOCK_NAME);
    let metaReads = 0; let w = 0;
    const store2 = Object.create(store);
    store2.readMeta = async () => {
      metaReads += 1;
      await store.writeMeta({ line: 1, writes: ++w });                   // forced instability, every lap
      if (metaReads === 4) for (let r = 5; r <= 7; r++) await store.appendLog({ rev: r, cmd: FLOATP21(`pane:${r}`) });
      return store.readMeta();
    };
    const h = await bootHub({ store: store2, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    assert.strictEqual(h.ephemeralBase, null, 'exhaustion degrades the base (p20)');
    assert.strictEqual(h.core.rev(), 4, 'the served rev is the FOLD stop point — welcome never promises gestures the state does not carry');
    h.core.dispose(); held.release();
  });
});

// ── [R41] F5 — la porte PRIMALE du fil juge en uint SÛR (isUint ≡ isDurableRev) ───────────────
describe('[R41] F5 — un scalaire de fil NON-SÛR meurt à l\'entrée du hub, il ne se propage à personne', () => {
  test('submit{seq: 2^53, cmd VALIDE} : ni commit broadcast, ni persist, ni écho reject — le troupeau ne desync jamais sur une frame forgée', async () => {
    // Avant : isUint (hub-protocol) re-formulait le juge SANS isSafeInteger ⇒ isClientSubmit
    // répondait VRAI ⇒ le hub commitait et BROADCASTAIT {seq: 2^53} — que la porte commit
    // durcie des clients refuse : chaque pair prenait le trou de rev ⇒ desync ⇒ reconnexion
    // EN MASSE, forcée par UNE frame. Après : le seq non-sûr meurt à la porte primale, et le
    // filet « reject corrélable » (hub-core) juge PAREIL — un écho au seq pourri serait
    // lui-même droppé par la porte reject du client (deux moitiés, un juge). M-R41-WIRE-UNSAFE.
    const store = createMemoryDurableStore();
    const b = await boot({}, { store });
    const a = join(b.core, 'ctx:a');
    const spy = join(b.core, 'ctx:spy');
    const commitsBefore = ofType(spy, 'commit').length;
    const rejectsBefore = ofType(a, 'reject').length;
    b.core.receive(a, SUB(2 ** 53, SCRIPT[0]));
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(ofType(spy, 'commit').length, commitsBefore, 'aucun fan-out du seq non-sûr');
    assert.strictEqual(ofType(a, 'reject').length, rejectsBefore, 'aucun écho reject au seq 2^53 (le filet corrélable juge pareil)');
    assert.strictEqual(b.core.rev(), 0, 'rien commité');
    assert.deepStrictEqual(store.peek().log, [], 'rien persisté');
    // CONTRÔLE (non-surrejet) : le même cmd au seq LÉGAL commit et fan-out
    b.core.receive(a, SUB(1, SCRIPT[0]));
    assert.strictEqual(ofType(spy, 'commit').length, commitsBefore + 1, 'contrôle : la voie légale vit');
    assert.strictEqual(b.core.rev(), 1);
    b.core.dispose();
  });

  test('hello{buildSeq/lastSeenRev: 2^53} : refusé à la porte hello — jamais un welcome bâti sur un scalaire non-sûr', async () => {
    const b = await boot();
    for (const [label, over] of [
      ['buildSeq 2^53', { buildSeq: 2 ** 53 }],
      ['lastSeenRev 2^53', { lastSeenRev: 2 ** 53 }],
      ['buildSeq -1', { buildSeq: -1 }],
    ]) {
      const p = join(b.core, 'ctx:h-' + label, over);
      assert.strictEqual(ofType(p, 'welcome').length, 0, `${label} : pas de welcome — la porte hello refuse`);
    }
    const ok = join(b.core, 'ctx:ok');
    assert.strictEqual(ofType(ok, 'welcome').length, 1, 'contrôle : un hello sain est accueilli');
    b.core.dispose();
  });
});

describe('S4-3 seal p22 — a dying hub never leaks the in-flight promotion offer', () => {
  const flightMontage = async () => {
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const held = await locks.acquire(WRITER_LOCK_NAME);
    const h = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    held.release();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const adopted = await adoptDbWriter({ store, lease, expectLine: h.ephemeralBase.line, expectDurableRev: h.ephemeralBase.durableRev, expectWrites: h.ephemeralBase.writes, expectSnapRev: h.ephemeralBase.snapRev, expectSnapSeq: h.ephemeralBase.snapSeq });   // [R41] F4 : le 4e axe (site arrivé du trunk pendant le round)
    assert.ok(!('forked' in adopted), 'precondition: adopted');
    const gate = store.gate();                       // the promotion compaction PENDS mid-flight
    h.core.promote(adopted.writer);
    for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
    return { h, locks, gate };
  };
  const lockReacquirable = async (locks) => {
    let re = null;
    void locks.acquire(WRITER_LOCK_NAME).then((l) => { re = l; });
    for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
    if (re !== null) re.release();
    return re !== null;
  };
  test('p22 MED: supersede DURING the promotion flight disposes the offer — wos-db-writer is re-acquirable, never confiscated by a dead offer', async () => {
    const { h, locks, gate } = await flightMontage();
    h.core.noticeNewerBuild(999);                    // supersede IN FLIGHT
    assert.strictEqual(h.core.superseded(), true);
    gate.open();
    for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
    assert.strictEqual(await lockReacquirable(locks), true, 'the in-flight offer was disposed by supersede() — no lease leaked for the document\'s life');
    h.core.dispose();
  });
  test('p22 MED (twin): core.dispose() DURING the promotion flight disposes the offer too', async () => {
    const { h, locks, gate } = await flightMontage();
    h.core.dispose();                                // realm teardown IN FLIGHT
    gate.open();
    for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
    assert.strictEqual(await lockReacquirable(locks), true, 'dispose() never leaks the in-flight offer\'s lease');
  });
});

describe('S4-3 seal p25 — the failure arm of promote() never leaks the offer', () => {
  test('p25 MED: a NON-fencing promotion-compaction failure DISPOSES the writer — degradation, and wos-db-writer stays re-acquirable (3rd leak site witnessed)', async () => {
    const mem = createMemoryDurableStore();
    let failOnce = true;
    const store = Object.create(mem);
    store.writeSnapshot = async (snap) => {
      if (failOnce) { failOnce = false; throw new Error('QuotaExceededError'); }
      return mem.writeSnapshot(snap);
    };
    const locks = createMemoryLockHost();
    const held = await locks.acquire(WRITER_LOCK_NAME);
    const h = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    held.release();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const adopted = await adoptDbWriter({ store, lease, expectLine: h.ephemeralBase.line, expectDurableRev: h.ephemeralBase.durableRev, expectWrites: h.ephemeralBase.writes, expectSnapRev: h.ephemeralBase.snapRev, expectSnapSeq: h.ephemeralBase.snapSeq });
    assert.ok(!('forked' in adopted), 'precondition: adopted');
    h.core.promote(adopted.writer);                  // the promotion compaction FAILS (ordinary store trouble)
    for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
    assert.strictEqual(h.core.superseded(), false, 'NON-fencing failure ⇒ degradation (p15/p17), never realm death');
    let re = null;
    void locks.acquire(WRITER_LOCK_NAME).then((l) => { re = l; });
    for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
    assert.ok(re !== null, 'the failed offer was DISPOSED — the lease is re-acquirable, never confiscated for the document\'s life');
    re.release();
    h.core.dispose();
  });
});

describe('S4-3 seal p26 — the frozen durable mark is the APPLIED point', () => {
  test('p26 MED: on a torn journal the ephemeral welcome carries durableRev = the fold stop point — the §13bis ring (the ONE recovery channel) is never purged past the applied state', async () => {
    const store = createMemoryDurableStore();
    for (const r of [1, 2, 3, 5]) await store.appendLog({ rev: r, cmd: { kind: 'set-focused', paneId: null, scope: STRUCTURAL } });
    const locks = createMemoryLockHost();
    const held = await locks.acquire(WRITER_LOCK_NAME);
    const h = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    assert.strictEqual(h.core.rev(), 5, 'rev stays the p19 disk quantity (durableMax — the promotion needs it)');
    assert.strictEqual(h.core.durableRev(), 3, 'the durable mark is the APPLIED point — welcome durableRev=5 purged acked revs 4,5 from every ring, erased for good at the next writer');
    const p = join(h.core, 'ctx:w');
    const w = ofType(p, 'welcome')[0];
    assert.strictEqual(w.durableRev, 3, 'the welcome carries the honest mark');
    assert.strictEqual(w.rev, 5, 'and the p19 rev untouched');
    // the promotion still works and durable advances PAST the frozen mark on live gestures
    held.release();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const adopted = await adoptDbWriter({ store, lease, expectLine: h.ephemeralBase.line, expectDurableRev: h.ephemeralBase.durableRev, expectWrites: h.ephemeralBase.writes, expectSnapRev: h.ephemeralBase.snapRev, expectSnapSeq: h.ephemeralBase.snapSeq });
    assert.ok(!('forked' in adopted));
    h.core.promote(adopted.writer);
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    h.core.receive(p, SUB(1, { kind: 'set-focused', paneId: null, scope: STRUCTURAL }));
    await settleUntil(() => ofType(p, 'durable').length > 0);
    assert.ok(ofType(p, 'durable').at(-1).revD >= 6, 'post-promotion the durable mark advances past the disk max');
    h.core.dispose();
  });
});

describe('S4-3 seal p29 — the FIFTH axis (snapSeq) of the fenced capture is witnessed', () => {
  test('p29 MED: a same-image landing inside the fold window whose landing-writeMeta is mowed down moves ONLY the seq — the capture re-folds and the promotion keeps the gesture', async () => {
    const FLOATP = (id) => ({ kind: 'float-pane', paneId: id, rect: { x: 1, y: 2, w: 200, h: 150 }, z: 1, pinned: false, paneRecord: { type: 'panel', contentRef: 'r', linkGroup: null, alwaysSolid: false }, index: null, scope: { structural: false, paneIds: [id] } });
    const { applyCommand } = await import('./layout-store.ts');
    const { readDurableState } = await import('./db-writer.ts');
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const imageA = applyCommand(initial(), FLOATP('pane:GESTE'));
    let snapFails = 1; let metaFailsAfterLanding = false;
    const storeW = Object.create(mem);
    storeW.writeSnapshot = async (s) => {
      if (snapFails > 0) { snapFails -= 1; throw new Error('QuotaExceededError'); }
      const r = await mem.writeSnapshot(s);
      metaFailsAfterLanding = true;                  // the NEXT writeMeta is the landing bump — mow it down
      return r;
    };
    storeW.writeMeta = async (m) => {
      if (metaFailsAfterLanding) { metaFailsAfterLanding = false; throw new Error('evicted mid-landing'); }
      return mem.writeMeta(m);
    };
    const W = await openDbWriter({ store: storeW, lockHost: locks });    // tenant: lock held
    await W.boot(initial);
    await assert.rejects(() => W.compact(imageA, 0), /Quota/, 'announce paid (writes=1), landing lost');
    let logReads = 0;
    const storeHub = Object.create(mem);
    storeHub.readLog = async () => {
      logReads += 1;
      if (logReads === 2) await assert.rejects(() => W.compact(imageA, 0), /evicted/, 'the SAME image LANDS inside the fold window, its landing bump mowed — only the seq moves');
      return mem.readLog();
    };
    const h = await bootHub({ store: storeHub, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    assert.ok(JSON.stringify(h.core.state()).includes('pane:GESTE'),
      'the seq disagreement re-folded — the SERVED state carries the landed image (without the 5th axis the capture is « stable » on a torn fold)');
    W.dispose();
    if (h.ephemeralBase !== null) {
      const lease = await locks.acquire(WRITER_LOCK_NAME);
      const adopted = await adoptDbWriter({ store: mem, lease, expectLine: h.ephemeralBase.line, expectDurableRev: h.ephemeralBase.durableRev, expectWrites: h.ephemeralBase.writes, expectSnapRev: h.ephemeralBase.snapRev, expectSnapSeq: h.ephemeralBase.snapSeq });
      if (!('forked' in adopted)) {
        h.core.promote(adopted.writer);
        for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
      }
    }
    const after = await readDurableState(mem, initial);
    assert.ok(JSON.stringify(after.state).includes('pane:GESTE'), 'the durable gesture survives the whole S3ter path — never erased by an « unchanged » adoption');
    h.core.dispose();
  });
});

describe('S4-3 seal p30 — a boot throw never leaks the wos-db-writer lease', () => {
  test('p30 MED: bootHub whose writer.boot() dies mid-read REJECTS and the lock is RE-ACQUIRABLE — the next window writes (an unreleased lease write-deadened the whole origin)', async () => {
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    let opened = false;
    const store = Object.create(mem);
    store.readLog = async () => {
      if (opened) throw new Error('InvalidStateError: connection closed (onversionchange — a build-skew deploy between open and boot)');
      return mem.readLog();
    };
    // arm on openDbWriter's bump: the lease is taken, the meta written, THEN the connection dies
    // [SEAM] fixture : ce bump a quitté `writeMeta` pour `acquireEpoch` (op atomique du store)
    store.acquireEpoch = async (b) => { const r = await mem.acquireEpoch(b); opened = true; return r; };
    await assert.rejects(
      () => bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() }),
      /InvalidStateError/, 'the boot fails loud (the ruled black-hole stays as graved)');
    let re = null;
    void locks.acquire(WRITER_LOCK_NAME).then((l) => { re = l; });
    for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
    assert.ok(re !== null, 'the lease was DISPOSED on the throw — never held by an unreachable object for the realm\'s life');
    re.release();
  });
});

describe('S4-3 seal p33b — the DEPTH clause of the canonDirt strip is witnessed (the debt paid)', () => {
  test('p33b LOW: same single dirt at a DIFFERENT depth commits — depth is a position, not a dirt identity (unstripped: false-reject for life on the axis the strip exists to heal)', async () => {
    const RECZ = { type: 'panel', contentRef: 'rz', linkGroup: null, alwaysSolid: false };
    const leafZ = (id, pane) => ({ kind: 'leaf', id, group: { members: [pane], active: pane } });
    const monoZ = (id, pane) => ({ kind: 'branch', children: [{ weight: 1, node: leafZ(id, pane) }] });
    const base = initial();
    const ws0 = base.workspaces[0];
    // ONE single-child branch at depth 1 (root has two children — itself canonical)
    const poisonTree = { rootOrientation: 'row', root: { kind: 'branch', children: [{ weight: 1, node: leafZ('cell:a', 'pane:a') }, { weight: 1, node: monoZ('cell:b', 'pane:b') }] } };
    const poison = { ...base, workspaces: [{ ...ws0, layout: { ...ws0.layout, splitTree: poisonTree, panes: { 'pane:a': RECZ, 'pane:b': RECZ } } }] };
    const store = createMemoryDurableStore();
    await store.writeMeta({ line: 1, writes: 0 });   // [R48] : la meta réaliste (le plafond)
    await store.writeSnapshot({ rev: 1, state: poison, line: 1 });
    const locks = createMemoryLockHost();
    const h = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    const p = join(h.core, 'ctx:w');
    const served = h.core.state().workspaces[0].layout;
    // the SAME single dirt, now at depth 0 (a verbatim replace-layout — the recorded-undo form)
    const layout2 = { ...served, splitTree: { rootOrientation: 'row', root: monoZ('cell:z', 'pane:z') }, panes: { 'pane:z': RECZ } };
    h.core.receive(p, SUB(1, { kind: 'replace-layout', layout: layout2, scope: STRUCTURAL }));
    const rej = ofType(p, 'reject');
    assert.deepStrictEqual(rej, [], `same COUNT, different DEPTH ⇒ commit (got reject: ${JSON.stringify(rej.map((r) => r.reason))})`);
    assert.strictEqual(ofType(p, 'commit').length, 1, 'committed');
    h.core.dispose();
  });
});

describe('S4-3 seal p34 — the LATE-HELLO superseded frame is witnessed', () => {
  test('p34 MED: a window helloing a DRAINED hub receives exactly ONE superseded{byBuildSeq} frame — the one carrier of the anti-dead-loop architecture on the LIVE drain path', async () => {
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    let supersededFired = 0;
    const h = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle(), onSuperseded: () => { supersededFired += 1; } });
    const a = join(h.core, 'ctx:a');
    const gate = store.gate();                       // journal writes PEND — the flush has no bound
    h.core.receive(a, SUB(1, { kind: 'set-focused', paneId: null, scope: STRUCTURAL }));   // persist IN FLIGHT
    h.core.noticeNewerBuild(2);                      // bus-learned drain — supersede DEFERRED behind the flush
    assert.strictEqual(supersededFired, 0, 'the realm is ALIVE (drain deferred behind the in-flight persist) — it still accepts connections');
    const b = join(h.core, 'ctx:b');                 // the LATE HELLO
    const frames = b.received.map((m) => m.t);
    assert.deepStrictEqual(frames, ['superseded'], `exactly ONE frame, no welcome (got ${JSON.stringify(frames)}) — without it the window is never rostered, no broadcast ever reaches it, staleBuild never trips, and the p1-anchor dead reconnect loop returns (30 reconnects/60 ticks, a port leaked per cycle)`);
    assert.strictEqual(b.received[0].byBuildSeq, 2, 'the frame CARRIES who superseded us — the successor identity the guard needs');
    gate.open();
    h.core.dispose();
  });
});

describe('S4-3 seal p41 — the rev gate on the CAPTURED seq is witnessed', () => {
  test('p41 MED: a rot-rev snapshot bearing a seq never leaks into the capture — base.snapSeq matches the adoption re-read (unported: artificial fork at EVERY hand-off while the rot sits on disk)', async () => {
    const store = createMemoryDurableStore();
    const raw = Object.create(store);
    raw.readSnapshot = async () => ({ rev: 3.5, line: 2, seq: 4, state: initial() });   // the INERT rot (INV-8.5) — nothing on the legacy path ever rewrites it
    const locks = createMemoryLockHost();
    const held = await locks.acquire(WRITER_LOCK_NAME);
    const h = await bootHub({ store: raw, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle: mkIdle() });
    assert.strictEqual(h.ephemeralBase.snapSeq, 0, 'the rot-rev record witnesses on NO axis (INV-2.2) — the capture reads seq 0, same judge as the adoption re-read');
    held.release();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const adopted = await adoptDbWriter({ store: raw, lease, expectLine: h.ephemeralBase.line, expectDurableRev: h.ephemeralBase.durableRev, expectWrites: h.ephemeralBase.writes, expectSnapRev: h.ephemeralBase.snapRev, expectSnapSeq: h.ephemeralBase.snapSeq });
    assert.ok(!('forked' in adopted), 'capture and re-read agree over the rot — unported, 4 vs 0 forked the realm at every hand-off for life');
    adopted.writer.dispose();
    h.core.dispose();
  });
});

// ── [RV2] F1 — le contrat PRODUIT : promote() survit à l'octet tardif d'un mort ─────────────
describe('[RV2] F1 — promote() survit au refus-CAS : la ré-émission vit DANS compact', () => {
  test('l\'octet du mort atterrit dans [adoption ; compact du promote] : la promotion RÉUSSIT — durable émis, journal tronqué, lock tenu', async () => {
    // Mesuré avant (RV2 p1/p3, cap de production 4096) : le bras d'échec de promote()
    // DISPOSE au premier refus-CAS — durable=0, lock LIBRE (rôle abandonné), disque ≡
    // l'image du mort, 40 gestes d'une session effacés au rechargement (realm TERMINÉ
    // sous cap serré) ; et AUCUN témoin de cette suite n'exerçait un refus-CAS. La
    // boucle est désormais INTERNE à compact (SSOT — leçon 35) ; ce témoin fige le
    // contrat au niveau produit, sur le bras SANS re-tentative (le chemin pauvre).
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const dead = await openDbWriter({ store, lockHost: locks });
    await dead.boot(initial);
    await dead.persist(SCRIPT[0], 1);
    await dead.compact(liveFold(1), 1);
    await dead.persist(SCRIPT[1], 2);
    const g1 = store.gate();
    const parked = dead.compact(liveFold(2), 2).then(() => 'resolved', (e) => `rejected:${e.name}`);
    await new Promise((r) => setImmediate(r));
    const g2 = store.gate(); g2.open();              // le reste écrit sans retard ; g1 tient l'octet du mort
    const idle = mkIdle();
    const h = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b1', idle });
    const port = join(h.core, 'ctx:w');
    h.core.receive(port, SUB(1, SCRIPT[2]));         // le geste vivant, retenu dans le tail éphémère
    await settleUntil(() => ofType(port, 'commit').length >= 1);
    dead.dispose();                                  // éviction — le lease part au repreneur
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const b = h.ephemeralBase;
    const adopted = await adoptDbWriter({ store, lease, expectLine: b.line, expectDurableRev: b.durableRev, expectWrites: b.writes, expectSnapRev: b.snapRev, expectSnapSeq: b.snapSeq });
    assert.ok('writer' in adopted, 'adoption légitime (l\'octet n\'a pas encore atterri)');
    g1.open();
    // [FENCE] le mort est arrêté AU STORE (jeton d'avant l'adoption) — avant : accepté
    // puis FencedError au guard APRÈS l'écriture, l'octet ayant déjà atterri.
    assert.strictEqual(await parked, 'rejected:Error', 'l\'octet du mort meurt à la porte');
    h.core.promote(adopted.writer);
    await settleUntil(() => ofType(port, 'durable').length >= 1);   // avant : durable=0 pour toujours
    assert.ok(!h.core.superseded(), 'jamais un supersede fabriqué par l\'octet tardif');
    assert.deepStrictEqual(store.peek().log.map((r) => r.rev), [3], 'le journal ne porte QUE le tail du vivant — le compact du promote a tronqué ≤ 2 (avant : [2] du mort, jamais tronqué)');
    assert.strictEqual(await locks.acquire(WRITER_LOCK_NAME), null, 'le lock est TENU (avant : rôle abandonné, lock libre)');
    h.core.dispose();
  });
});
