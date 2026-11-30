// src/layout/db-writer.test.mjs — P-LM wave-1 gate for Palier 0 (§22 hub family, the wave-1
// subset): single-writer FENCING (second open → reader; steal → deterministic FencedError,
// lost-mid-write keeps the caller from purging) · the PINNED compaction protocol order
// (snapshot THEN truncate; crash between the two leaves skippable leftovers) · crash-replay
// matrix (boot ≡ live fold, prefix state + idempotent tail, no double-apply) · rev
// monotonicity (+1 enforced — the second-writer belt) · applied-vs-durable watermark (gated
// store) · refused-tail reporting (drop, never a boot crash) · reference lock host drills.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import {
  openDbWriter, adoptDbWriter, createMemoryDurableStore, createMemoryLockHost, FencedError, WRITER_LOCK_NAME, isDurableRev,
} from './db-writer.ts';
import {
  applyCommand, migrateFromLegacy, STRUCTURAL, paneScope, DEFAULT_CHART_CELL_ID,
} from './layout-store.ts';

const initial = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
const REC = (type = 'panel') => ({ type, contentRef: `ref:${type}`, linkGroup: null, alwaysSolid: false });
const SCRIPT = [
  { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:b', paneId: 'pane:b', paneRecord: REC(), scope: STRUCTURAL },
  { kind: 'float-pane', paneId: 'pane:f', rect: { x: 10, y: 20, w: 200, h: 150 }, z: 1, pinned: false, paneRecord: REC('watch'), index: null, scope: paneScope('pane:f') },
  { kind: 'move-float', paneId: 'pane:f', rect: { x: 30, y: 40, w: 200, h: 150 }, scope: paneScope('pane:f') },
  { kind: 'set-focused', paneId: 'pane:b', scope: paneScope('pane:b') },
  { kind: 'sash', branchPath: [], seam: 0, deltaFraction: 0.12, scope: STRUCTURAL },
];
const liveFold = (n = SCRIPT.length) => {
  let s = initial();
  for (let i = 0; i < n; i++) s = applyCommand(s, SCRIPT[i]);
  return s;
};

// [SEAM] L'ACQUISITION DU RÔLE EST DEVENUE UNE OPÉRATION DU STORE (`acquireEpoch`) : elle
// lit meta ET snapshot et écrit la meta dans UNE transaction. Deux conséquences pour les
// fixtures, toutes deux MÉCANIQUES — aucune loi, aucune assertion ne change :
//  (a) un store-espion qui feint `readSnapshot` doit le feindre LÀ AUSSI, sinon il modélise
//      un store qui n'existe pas (deux vérités pour un même record) — et son COMPTE de
//      lectures redevient celui d'avant le seam, donc ses compteurs restent intacts ;
//  (b) un espion qui injecte (vol, panne, octet étranger) « pendant le bump d'époque »
//      injecte désormais dans `acquireEpoch` : c'est le seul geste d'acquisition qui reste.
const acquireVia = (st, mem) => async (bumpLine) => {
  const snapshot = await st.readSnapshot();          // l'ordre d'avant le seam : le record d'abord
  return { ...(await mem.acquireEpoch(bumpLine)), snapshot };
};

const harness = async () => {
  const store = createMemoryDurableStore();
  const locks = createMemoryLockHost();
  const writer = await openDbWriter({ store, lockHost: locks });
  assert.ok(writer, 'first opener holds the writer role');
  return { store, locks, writer };
};

describe('db-writer — boot & persist (the durable heart)', () => {
  test('empty storage boots the injected initial (the migration seam), rev 0', async () => {
    const { writer } = await harness();
    const boot = await writer.boot(initial);
    assert.deepStrictEqual(boot.state, initial());
    assert.strictEqual(boot.rev, 0);
    assert.deepStrictEqual(boot.dropped, []);
  });

  test('crash-replay: a rebooted writer folds snapshot + tail to the EXACT live state', async () => {
    const { store, writer } = await harness();
    let state = (await writer.boot(initial)).state;
    SCRIPT.forEach((cmd, i) => { state = applyCommand(state, cmd); });
    for (let i = 0; i < SCRIPT.length; i++) await writer.persist(SCRIPT[i], i + 1);
    writer.dispose();                                // « crash » — rebuild over the same bytes
    const locks2 = createMemoryLockHost();
    const reborn = await openDbWriter({ store, lockHost: locks2 });
    const boot = await reborn.boot(initial);
    assert.deepStrictEqual(boot.state, liveFold(), 'prefix + tail ≡ live');
    assert.strictEqual(boot.rev, SCRIPT.length);
    assert.deepStrictEqual(boot.dropped, []);
    await reborn.persist(SCRIPT_EXTRA, boot.rev + 1);   // rev continuity across reboots
  });
  const SCRIPT_EXTRA = { kind: 'set-maximized', paneId: 'pane:b', scope: paneScope('pane:b') };

  test('rev monotonicity is enforced (+1 strict — the second-writer belt)', async () => {
    const { writer } = await harness();
    await writer.boot(initial);
    await writer.persist(SCRIPT[0], 1);
    await assert.rejects(() => writer.persist(SCRIPT[1], 3), /breaks monotonicity/);
    await assert.rejects(() => writer.persist(SCRIPT[1], 1), /breaks monotonicity/);
    await assert.rejects(() => writer.persist(SCRIPT[1], 1.5), /breaks monotonicity/);
    await writer.persist(SCRIPT[1], 2);
    assert.strictEqual(writer.lastDurableRev(), 2);
  });
});

describe('db-writer — the pinned compaction protocol (§13bis)', () => {
  test('order: snapshot(revS) FIRST, truncate ≤ revS SECOND — and boot after compaction', async () => {
    const store = createMemoryDurableStore();
    const ops = [];
    const spy = {
      readMeta: () => store.readMeta(),
      writeMeta: (m) => store.writeMeta(m),
      readSnapshot: () => store.readSnapshot(),
      readLog: () => store.readLog(),
      appendLog: (r) => { ops.push(`append:${r.rev}`); return store.appendLog(r); },
      writeSnapshot: (s) => { ops.push(`snapshot:${s.rev}`); return store.writeSnapshot(s); },
      truncateLog: (rev) => { ops.push(`truncate:${rev}`); return store.truncateLog(rev); },
      acquireEpoch: (b, autorise) => store.acquireEpoch(b, autorise),
    };
    const writer = await openDbWriter({ store: spy, lockHost: createMemoryLockHost() });
    let state = (await writer.boot(initial)).state;
    for (let i = 0; i < 3; i++) {
      state = applyCommand(state, SCRIPT[i]);
      await writer.persist(SCRIPT[i], i + 1);
    }
    assert.strictEqual(writer.logSizeSinceSnapshot(), 3);
    await writer.compact(state, 3);
    assert.deepStrictEqual(ops, ['append:1', 'append:2', 'append:3', 'snapshot:3', 'truncate:3'], 'the pinned order');
    assert.strictEqual(writer.logSizeSinceSnapshot(), 0);
    assert.deepStrictEqual(store.peek().log, [], 'log truncated');
    const reborn = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    const boot = await reborn.boot(initial);
    assert.deepStrictEqual(boot.state, liveFold(3), 'snapshot-only boot');
    assert.strictEqual(boot.rev, 3);
  });

  test('crash BETWEEN snapshot and truncate: the ≤ revS leftovers are SKIPPED (idempotent tail, no double-apply)', async () => {
    const { store, writer } = await harness();
    let state = (await writer.boot(initial)).state;
    for (let i = 0; i < 4; i++) {
      state = applyCommand(state, SCRIPT[i]);
      await writer.persist(SCRIPT[i], i + 1);
    }
    // Simulate the torn compaction: the snapshot landed, the truncate never ran.
    await store.writeSnapshot({ rev: 3, state: liveFold(3) });
    writer.dispose();
    const reborn = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    const boot = await reborn.boot(initial);
    assert.deepStrictEqual(boot.state, liveFold(4), 'records 1-3 skipped, record 4 replayed');
    assert.strictEqual(boot.rev, 4);
    assert.deepStrictEqual(boot.dropped, [], 'a double-applied split would have REFUSED — nothing did');
  });

  test('compact ahead of the durable log refuses', async () => {
    const { writer } = await harness();
    const { state } = await writer.boot(initial);
    await assert.rejects(() => writer.compact(state, 1), /ahead of the durable log/);
  });
});

describe('db-writer — fencing (the single-writer mechanism)', () => {
  test('the second opener is a READER (null); after dispose the role is acquirable', async () => {
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const a = await openDbWriter({ store, lockHost: locks });
    assert.ok(a);
    assert.strictEqual(await openDbWriter({ store, lockHost: locks }), null, 'role already held');
    a.dispose();
    assert.strictEqual(a.fenced(), true, 'disposed = fenced');
    const b = await openDbWriter({ store, lockHost: locks });
    assert.ok(b, 'released role is acquirable');
  });

  test('steal (§13bis supersession): the old writer fences deterministically on EVERY op', async () => {
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const old = await openDbWriter({ store, lockHost: locks });
    await old.boot(initial);
    locks.steal(WRITER_LOCK_NAME);
    await Promise.resolve();                         // let the lost-promise settle
    assert.strictEqual(old.fenced(), true);
    await assert.rejects(() => old.persist(SCRIPT[0], 1), FencedError);
    await assert.rejects(() => old.compact(initial(), 0), FencedError);
    await assert.rejects(() => old.boot(initial), FencedError);
    const successor = await openDbWriter({ store, lockHost: locks });
    assert.ok(successor, 'the successor takes the role');
    await successor.boot(initial);
    await successor.persist(SCRIPT[0], 1);
  });

  test('lost MID-WRITE: persist rejects so the caller never purges its in-flight ring', async () => {
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const writer = await openDbWriter({ store, lockHost: locks });
    await writer.boot(initial);
    const gate = store.gate();
    const pending = writer.persist(SCRIPT[0], 1);
    locks.steal(WRITER_LOCK_NAME);
    await Promise.resolve();
    gate.open();
    await assert.rejects(() => pending, FencedError, 'durability cannot be claimed post-fence');
    assert.strictEqual(writer.lastDurableRev(), 0, 'the watermark never advanced');
    assert.strictEqual(store.peek().log.length, 1, 'the record MAY exist — the successor replays it');
  });
});

describe('db-writer — pipelined persists (issued vs durable split)', () => {
  test('a legitimate single writer fires rev n and n+1 WITHOUT awaiting — both journal, in order', async () => {
    const store = createMemoryDurableStore();
    const writer = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    await writer.boot(initial);
    const gate = store.gate();
    const p1 = writer.persist(SCRIPT[0], 1);         // applied/durable §13bis: no await between
    const p2 = writer.persist(SCRIPT[1], 2);
    assert.strictEqual(writer.lastDurableRev(), 0, 'nothing durable yet');
    gate.open();
    await Promise.all([p1, p2]);
    assert.strictEqual(writer.lastDurableRev(), 2);
    assert.deepStrictEqual(store.peek().log.map((r) => r.rev), [1, 2], 'journal order = issue order');
  });

  test('monotonicity still bites on real gaps and repeats (issue-time cursor)', async () => {
    const { writer } = await harness();
    await writer.boot(initial);
    const p1 = writer.persist(SCRIPT[0], 1);
    await assert.rejects(() => writer.persist(SCRIPT[1], 1), /breaks monotonicity/, 'repeat of an ISSUED rev');
    await assert.rejects(() => writer.persist(SCRIPT[1], 3), /breaks monotonicity/, 'gap past the issued cursor');
    await p1;
  });

  test('guard C: a steal DURING the snapshot write never reaches the destructive truncate', async () => {
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const writer = await openDbWriter({ store, lockHost: locks });
    let state = (await writer.boot(initial)).state;
    state = applyCommand(state, SCRIPT[0]);
    await writer.persist(SCRIPT[0], 1);
    const gate = store.gate();                       // holds the writeSnapshot in flight
    const compacting = writer.compact(state, 1);
    locks.steal(WRITER_LOCK_NAME);
    await Promise.resolve();
    gate.open();
    await assert.rejects(() => compacting, FencedError);
    assert.strictEqual(store.peek().log.length, 1, 'the log was NOT truncated post-fence');
  });

  test('compact stays behind the DURABLE watermark, not the issued cursor', async () => {
    const store = createMemoryDurableStore();
    const writer = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    const { state } = await writer.boot(initial);
    const gate = store.gate();
    const p1 = writer.persist(SCRIPT[0], 1);         // issued 1, durable still 0
    await assert.rejects(() => writer.compact(state, 1), /ahead of the durable log/);
    gate.open();
    await p1;
    await writer.compact(applyCommand(state, SCRIPT[0]), 1);
  });
});

describe('db-writer — applied vs durable (§13bis two levels)', () => {
  test('the durable watermark advances only when the write RESOLVES', async () => {
    const store = createMemoryDurableStore();
    const writer = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    await writer.boot(initial);
    const gate = store.gate();
    let settled = false;
    const p = writer.persist(SCRIPT[0], 1).then(() => { settled = true; });
    await Promise.resolve();
    assert.strictEqual(settled, false, 'held by the gate — applied in memory, NOT durable');
    assert.strictEqual(writer.lastDurableRev(), 0);
    gate.open();
    await p;
    assert.strictEqual(writer.lastDurableRev(), 1, 'durable now');
  });
});

describe('db-writer — refused-tail reporting (never a boot crash)', () => {
  test('a foreign log record that refuses against the rebuilt state is DROPPED and reported', async () => {
    const store = createMemoryDurableStore();
    // Hand-plant a log a fenced-out writer might have leaked: rev 1 closes an unknown pane.
    await store.appendLog({ rev: 1, cmd: { kind: 'close-pane', paneId: 'pane:ghost', scope: paneScope('pane:ghost') } });
    await store.appendLog({ rev: 2, cmd: SCRIPT[0] });
    const writer = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    const boot = await writer.boot(initial);
    assert.strictEqual(boot.dropped.length, 1);
    assert.strictEqual(boot.dropped[0].rev, 1);
    assert.deepStrictEqual(boot.state, applyCommand(initial(), SCRIPT[0]), 'the valid record still applied');
    assert.strictEqual(boot.rev, 2, 'the refused rev was consumed — monotonicity continues past it');
    await writer.persist(SCRIPT[1], 3);
  });
});

describe('db-writer — out-of-order durable resolutions (§22 « délais ack/durable aléatoires »)', () => {
  test('a rev resolving BEFORE its predecessor parks — the watermark never jumps a hole', async () => {
    // The DurableStore contract pins nothing about append RESOLUTION order — model an IDB
    // that completes rev 2's transaction before rev 1's.
    const store = createMemoryDurableStore();
    const gates = new Map();
    const perRev = {
      ...store,
      appendLog: (r) => new Promise((resolve, reject) => {
        gates.set(r.rev, { open: () => store.appendLog(r).then(resolve, reject) });
      }),
    };
    const writer = await openDbWriter({ store: perRev, lockHost: createMemoryLockHost() });
    await writer.boot(initial);
    const p1 = writer.persist(SCRIPT[0], 1);
    const p2 = writer.persist(SCRIPT[1], 2);
    gates.get(2).open();                             // rev 2 becomes durable FIRST
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    assert.strictEqual(writer.lastDurableRev(), 0,
      'rev 2 parked: purging ≤ 2 would eat the still-unjournaled rev 1 (§13bis)');
    gates.get(1).open();
    await Promise.all([p1, p2]);
    assert.strictEqual(writer.lastDurableRev(), 2, 'the parked resolution drained contiguously');
  });
});

describe('db-writer — physically out-of-order journals (§13bis pipelining reality)', () => {
  test('a journal holding [2, 1] boots as [1, 2] — durable acked pairs never read as holes', async () => {
    const store = createMemoryDurableStore();
    await store.appendLog({ rev: 2, cmd: SCRIPT[1] });   // committed first (out-of-order tx)
    await store.appendLog({ rev: 1, cmd: SCRIPT[0] });
    const writer = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    const boot = await writer.boot(initial);
    assert.deepStrictEqual(boot.state, liveFold(2), 'both durable revs applied, in rev order');
    assert.deepStrictEqual(boot.dropped, [], 'no phantom hole, no burn');
    assert.strictEqual(boot.rev, 2);
  });

  test('§22 drill: 10 seeds × out-of-order landings × mid-flight crash ⇒ successor ≡ sequential reference', async () => {
    const lcg = (seed) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    for (let seed = 1; seed <= 10; seed++) {
      const rand = lcg(seed * 97);
      const store = createMemoryDurableStore();
      const gates = new Map();
      const perRev = {
        ...store,
        appendLog: (r) => new Promise((resolve, reject) => {
          gates.set(r.rev, () => store.appendLog(r).then(resolve, reject));
        }),
      };
      const writer = await openDbWriter({ store: perRev, lockHost: createMemoryLockHost() });
      await writer.boot(initial);
      const N = 5;
      const pending = [];
      for (let i = 0; i < N; i++) pending.push(writer.persist(SCRIPT[i], i + 1).catch(() => {}));
      // Open a SEEDED SUBSET of the gates in a SEEDED order (random durable delays), then crash.
      const order = [1, 2, 3, 4, 5].sort(() => rand() - 0.5);
      const opened = new Set();
      for (const rev of order) {
        if (rand() < 0.6) { gates.get(rev)(); opened.add(rev); }
      }
      await Promise.all(pending.map((p) => Promise.race([p, Promise.resolve()])));
      await new Promise((r) => setImmediate(r));      // let landed appends settle
      writer.dispose();                                // crash
      // Reference: the journal holds exactly the OPENED revs; the successor folds the
      // CONTIGUOUS prefix (1..k) and burns the rest.
      let k = 0;
      while (opened.has(k + 1)) k += 1;
      const successor = await openDbWriter({ store, lockHost: createMemoryLockHost() });
      const boot = await successor.boot(initial);
      assert.deepStrictEqual(boot.state, liveFold(k), `seed ${seed}: prefix of ${k} (opened: ${[...opened]})`);
      const expectedDropped = [...opened].filter((r) => r > k + 0).length;
      assert.strictEqual(boot.dropped.length, expectedDropped, `seed ${seed}: post-hole records dropped`);
    }
  });
});

describe('db-writer — torn journals (fail-stop + gap repair)', () => {
  const failingOnce = (store, failRev) => ({
    ...store,
    appendLog: (r) => (r.rev === failRev ? Promise.reject(new Error('quota exceeded')) : store.appendLog(r)),
  });

  test('FAIL-STOP: an appendLog failure fences the writer — no rev hole is ever half-tolerated', async () => {
    const store = createMemoryDurableStore();
    const writer = await openDbWriter({ store: failingOnce(store, 1), lockHost: createMemoryLockHost() });
    await writer.boot(initial);
    await assert.rejects(() => writer.persist(SCRIPT[0], 1), /quota exceeded/);
    assert.strictEqual(writer.fenced(), true, 'a torn journal writer is dead');
    await assert.rejects(() => writer.persist(SCRIPT[1], 2), FencedError);
    assert.strictEqual(writer.lastDurableRev(), 0, 'the watermark never lied');
  });

  test('mid-PIPELINE failure end-to-end: the orphan is burned at boot, the successor continues cleanly', async () => {
    const store = createMemoryDurableStore();
    const writer = await openDbWriter({ store: failingOnce(store, 2), lockHost: createMemoryLockHost() });
    await writer.boot(initial);
    const p1 = writer.persist(SCRIPT[0], 1);
    const p2 = writer.persist(SCRIPT[1], 2);         // will fail — fences the writer
    const p3 = writer.persist(SCRIPT[2], 3);         // pipelined: its append may still land
    const settled = await Promise.allSettled([p1, p2, p3]);
    assert.strictEqual(settled[1].status, 'rejected');
    assert.match(String(settled[1].reason), /quota exceeded/);
    // The fail-stop fences EVERYTHING in flight: p1/p3 may land in the journal yet still
    // report FencedError — the caller must not purge; the successor replays what landed.
    assert.strictEqual(writer.fenced(), true);
    assert.ok(writer.lastDurableRev() <= 1, 'the CONTIGUOUS watermark never jumped the hole');
    // The successor boots: prefix [1] applies, orphan 3 (if landed) is gap-dropped AND burned.
    const reborn = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    const boot = await reborn.boot(initial);
    assert.deepStrictEqual(boot.state, liveFold(1), 'exactly the valid prefix — never a divergent fold');
    assert.deepStrictEqual(store.peek().log, [], 'repair truncated the torn journal');
    assert.strictEqual(store.peek().snapshot.rev, boot.rev, 'repair snapshotted the prefix at max-seen');
    await reborn.persist(SCRIPT[1], boot.rev + 1);   // re-submission under a FRESH rev (§13bis)
    const third = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    const boot3 = await third.boot(initial);
    assert.deepStrictEqual(boot3.state, applyCommand(liveFold(1), SCRIPT[1]), 'no orphan ever re-applies');
    assert.deepStrictEqual(boot3.dropped, []);
  });

  test('guard mirror: a steal DURING the boot-repair snapshot never reaches the repair truncate', async () => {
    const store = createMemoryDurableStore();
    await store.appendLog({ rev: 1, cmd: SCRIPT[0] });
    await store.appendLog({ rev: 3, cmd: SCRIPT[1] });   // hole at 2 → boot will try to repair
    const locks = createMemoryLockHost();
    const writer = await openDbWriter({ store, lockHost: locks });
    const gate = store.gate();                       // holds the repair writeSnapshot in flight
    const booting = writer.boot(initial);
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    locks.steal(WRITER_LOCK_NAME);
    await Promise.resolve();
    gate.open();
    await assert.rejects(() => booting, FencedError);
    assert.strictEqual(store.peek().log.length, 2, 'the fenced repair never truncated');
  });

  test('hand-planted gap tail: everything past the hole drops (orphan poisoning forbidden) and repair burns it', async () => {
    const store = createMemoryDurableStore();
    await store.appendLog({ rev: 1, cmd: SCRIPT[0] });
    await store.appendLog({ rev: 3, cmd: SCRIPT[1] });   // hole at 2
    await store.appendLog({ rev: 4, cmd: SCRIPT[2] });   // contiguous to 3 but PAST the hole
    const writer = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    const boot = await writer.boot(initial);
    assert.deepStrictEqual(boot.state, liveFold(1), 'only the pre-hole prefix applied');
    assert.deepStrictEqual(boot.dropped.map((r) => r.rev), [3, 4]);
    assert.strictEqual(boot.rev, 4, 'the continuation cursor clears every rev the journal carried');
    assert.deepStrictEqual(store.peek().log, [], 'burned');
  });
});

describe('db-writer — reference lock host drills', () => {
  test('per-name isolation; release of a stale lease never evicts the new holder', async () => {
    const locks = createMemoryLockHost();
    const a = await locks.acquire('lock:x');
    const other = await locks.acquire('lock:y');
    assert.ok(a && other, 'distinct names are independent');
    locks.steal('lock:x');
    const b = await locks.acquire('lock:x');
    assert.ok(b, 'stolen name is acquirable');
    a.release();                                     // stale lease releasing late…
    assert.strictEqual(await locks.acquire('lock:x'), null, '…must NOT evict the live holder');
  });
});

// ── P7 S3ter : adoptDbWriter — la promotion éphémère→durable côté writer ──────────────────────
describe('adoptDbWriter — adopter le rôle writer SOUS lease, même ligne, sans bump', () => {
  const CMD = { kind: 'float-pane', paneId: 'pane:a', rect: { x: 1, y: 2, w: 100, h: 80 }, z: 1, pinned: false, paneRecord: { type: 'watch', contentRef: 'r', linkGroup: null, alwaysSolid: false }, index: null, scope: paneScope('pane:a') };
  /** un store pré-peuplé : ligne 3, snapshot rev 5, journal 6..8 (durableMax 8). */
  const seededStore = async () => {
    const store = createMemoryDurableStore();
    await store.writeMeta({ line: 3 });
    await store.writeSnapshot({ rev: 5, state: migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`) });
    for (const rev of [6, 7, 8]) await store.appendLog({ rev, cmd: CMD });
    return store;
  };

  test('inchangé : writer MÊME ligne (pas de bump), curseurs semés au point durable, persist enchaîne', async () => {
    const store = await seededStore();
    const locks = createMemoryLockHost();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const r = await adoptDbWriter({ store, lease, expectLine: 3, expectDurableRev: 8, expectWrites: (await store.readMeta())?.writes ?? 0, expectSnapRev: 5 , expectSnapSeq: (await store.readSnapshot())?.seq ?? 0 });
    assert.ok('writer' in r, 'adopté');
    const w = r.writer;
    assert.strictEqual(w.line(), 3, 'MÊME ligne — le promu sait qu\'il n\'a rien perdu (pas le boot aveugle)');
    assert.strictEqual(store.peek().meta.line, 3, 'meta JAMAIS réécrite par l\'adoption');
    assert.strictEqual(w.lastDurableRev(), 8);
    assert.strictEqual(w.logSizeSinceSnapshot(), 3, '8 − snapshot(5)');
    await w.persist(CMD, 9);                         // le journal-forward du tail part d'ici
    assert.strictEqual(w.lastDurableRev(), 9);
    assert.strictEqual(store.peek().log.at(-1).rev, 9);
    w.dispose();
    assert.ok(await locks.acquire(WRITER_LOCK_NAME), 'dispose a relâché le lease');
  });

  test('fourche par LIGNE (un writer a re-booté) : {forked} + lease RELÂCHÉ dans la fonction', async () => {
    const store = await seededStore();
    const locks = createMemoryLockHost();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const r = await adoptDbWriter({ store, lease, expectLine: 2, expectDurableRev: 8, expectWrites: (await store.readMeta())?.writes ?? 0, expectSnapRev: 5 , expectSnapSeq: (await store.readSnapshot())?.seq ?? 0 });
    assert.deepStrictEqual(r, { forked: true });
    assert.ok(await locks.acquire(WRITER_LOCK_NAME), 'jamais de zombie holder — le respawn prendra le lock');
  });

  test('fourche par DURABLE (le mourant a encore écrit) : {forked} + lease relâché', async () => {
    const store = await seededStore();
    const locks = createMemoryLockHost();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const r = await adoptDbWriter({ store, lease, expectLine: 3, expectDurableRev: 7, expectWrites: (await store.readMeta())?.writes ?? 0, expectSnapRev: 5 , expectSnapSeq: (await store.readSnapshot())?.seq ?? 0 });
    assert.deepStrictEqual(r, { forked: true });
    assert.ok(await locks.acquire(WRITER_LOCK_NAME));
  });

  test('store mort à la relecture : throw + lease relâché (pas de zombie holder)', async () => {
    const locks = createMemoryLockHost();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const dead = {
      readMeta: async () => { throw new Error('idb down'); },
      readSnapshot: async () => null,
      readLog: async () => [],
      writeMeta: async () => {}, writeSnapshot: async () => {}, appendLog: async () => {}, truncateLog: async () => {},
      acquireEpoch: async () => { throw new Error('idb down'); },   // [SEAM] jamais un store partiel : la surface entière ou rien
    };
    await assert.rejects(() => adoptDbWriter({ store: dead, lease, expectLine: 0, expectDurableRev: 0, expectWrites: 0, expectSnapRev: 0, expectSnapSeq: 0 }), /idb down/);
    assert.ok(await locks.acquire(WRITER_LOCK_NAME), 'relâché malgré le throw');
  });

  test('store VIERGE adopté (éphémère booté sur rien, personne n\'a écrit) : ligne 0, curseurs 0', async () => {
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const r = await adoptDbWriter({ store, lease, expectLine: 0, expectDurableRev: 0, expectWrites: (await store.readMeta())?.writes ?? 0, expectSnapRev: 0 , expectSnapSeq: (await store.readSnapshot())?.seq ?? 0 });
    assert.ok('writer' in r);
    assert.strictEqual(r.writer.line(), 0);
    await r.writer.persist(CMD, 1);
    assert.strictEqual(r.writer.lastDurableRev(), 1);
    r.writer.dispose();
  });
});

describe('S4-3 seal p12 — the torn-tail repair is FENCED and BEST-EFFORT', () => {
  test('p12 HIGH-1: a PROVEN-newer disk is NEVER repaired-over — the newer snapshot and the newer journal both survive a v1 boot', async () => {
    // Measured pre-fix: writeMeta(8) | writeSnapshot(rev 7) | truncateLog(≤7) — the v2
    // snapshot overwritten by the v1 fold, the newer build's journal truncated (its rev-6
    // gesture never replayable again), on BOTH twins (hub and legacy call writer.boot()).
    // A proven-newer state boots read-only and never appends: torn revs need no burning.
    const store = createMemoryDurableStore();
    const v2 = { ...initial(), version: 2 };
    await store.writeSnapshot({ rev: 5, state: v2 });
    await store.appendLog({ rev: 6, cmd: { kind: 'future-kind-of-v2', scope: STRUCTURAL } });
    await store.appendLog({ rev: 7, cmd: SCRIPT[0] });
    const w = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    await w.boot(initial);
    assert.strictEqual(store.peek().snapshot.rev, 5, 'the newer snapshot was NOT rewritten');
    assert.strictEqual(store.peek().snapshot.state.version, 2, 'and still carries version 2');
    assert.strictEqual(store.peek().log.length, 2, "the newer build's journal SURVIVES (rev 6 replayable by a v2 build)");
    w.dispose();
  });

  test('p12 HIGH-2: a repair whose writes FAIL fences the writer instead of rejecting boot() — the state is served, the fail-stop fires at the first persist', async () => {
    // Measured pre-fix: a quota that lets the small writeMeta through and refuses the BIG
    // writeSnapshot REJECTED boot() — the hub never bound (hellos buffered for life, port
    // never closed) and the legacy twin white-screened, against boot-layout's graved
    // invariant « a writes-broken store must degrade this boot to READER ».
    const mem = createMemoryDurableStore();
    await mem.appendLog({ rev: 3, cmd: SCRIPT[0] });
    await mem.appendLog({ rev: 5, cmd: SCRIPT[1] });   // gap ⇒ dropped ⇒ repair path
    const store = { ...mem, writeSnapshot: () => Promise.reject(new Error('QuotaExceededError')) };
    const w = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    const b = await w.boot(initial);                   // resolves — never rejects
    assert.ok(b.dropped.length >= 1, 'the torn tail was still dropped');
    assert.strictEqual(w.fenced(), true, 'the writer is FENCED — the sealed fail-stop, seen at the first persist');
    w.dispose();
  });
});

describe('S4-3 seal p13 — the fold is doored on all three axes (state, rev, cmd)', () => {
  test('p13 HIGH(a): a rotten snapshot state + ONE contiguous KNOWN-kind record boots — the fold throw is a refusal, never a dead boot', async () => {
    // Measured pre-fix: tryApplyCommand re-throws anything that is not CommandRefused, so
    // state:null + a known-kind record raw-threw TypeError and bricked EVERY boot arm
    // (3 boots = 3 TypeErrors, the epoch line inflated each time) — against this module's
    // own contract « never a crash at startup ».
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 2, state: null });
    await store.appendLog({ rev: 3, cmd: { kind: 'set-focused', paneId: null, scope: STRUCTURAL } });
    const w = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    const b = await w.boot(initial);                 // MUST NOT THROW
    assert.ok(b.dropped.length >= 1, 'the unfoldable record dropped (loud through dropped, not through death)');
    w.dispose();
  });

  test('p13 HIGH(b): a non-uint snapshot rev is treated as ABSENT — the repair can never cement {rev: undefined} again', async () => {
    // Measured pre-fix: rev 'x' flowed into maxSeen and the p12 repair WROTE it back —
    // every later session died at its first gesture (commit(NaN) → monotonicity guard →
    // supersede), rebooting into the same wreck forever.
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 'x', state: initial() });
    await store.appendLog({ rev: 3, cmd: { kind: 'set-focused', paneId: null, scope: STRUCTURAL } });
    await store.appendLog({ rev: 9, cmd: { kind: 'set-focused', paneId: null, scope: STRUCTURAL } });
    const w = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    const b = await w.boot(initial);
    assert.ok(Number.isInteger(b.rev) && b.rev >= 0, `boot rev is a uint (${b.rev})`);
    const snap = store.peek().snapshot;
    assert.ok(Number.isInteger(snap.rev) && snap.rev >= 0, `the REPAIRED snapshot rev is a uint (${JSON.stringify(snap.rev)}) — nothing cemented`);
    w.dispose();
  });

  test('[R40] a FENCED/DISPOSED writer writes NOTHING — compact() guards FIRST: the epoch can never roll back under the live writer', async () => {
    // Measured pre-fix: p19's fingerprint bump sat BEFORE guard('compact'), so a writer
    // that had lost the role (steal — this module's sealed §13bis drill; an idle compaction
    // firing after the loss; the legacy twin's per-gesture compact) rewrote {line: ITS OLD
    // LINE} — the epoch ROLLED BACK under the legitimate writer and the next boot re-issued
    // an ALREADY-SERVED line: « never two concurrent lines, never a reuse » (:197) broken by
    // the site next door. The sealed witness only pinned the THROW, never the absence of a
    // side effect (gate-d'un-seul-côté [R30]). M-R40-COMPACT-GUARD.
    for (const [label, kill] of [
      ['stolen (the sealed drill)', async (locks) => { locks.steal(WRITER_LOCK_NAME); }],
      ['disposed', async (_locks, w) => { w.dispose(); }],
    ]) {
      const store = createMemoryDurableStore();
      const locks = createMemoryLockHost();
      const w1 = await openDbWriter({ store, lockHost: locks });
      const before = { ...store.peek().meta };
      assert.strictEqual(before.line, 1, `${label}: precondition — w1 owns line 1`);
      await kill(locks, w1);
      await Promise.resolve();                       // let the lost-promise settle (le drill scellé)
      assert.strictEqual(w1.fenced(), true, `${label}: precondition — w1 is fenced`);
      await assert.rejects(() => w1.compact(initial(), 0), FencedError, `${label}: it still throws`);
      assert.deepStrictEqual(store.peek().meta, before,
        `${label}: and it wrote NOTHING — no epoch rollback, no fingerprint bump (the discriminating read)`);
    }
    // CONTROL: a LIVE writer still bumps the fingerprint — the guard does not steal the feature
    const store = createMemoryDurableStore();
    const w = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    await w.boot(initial);
    await w.compact(initial(), 0);
    assert.strictEqual(store.peek().meta.writes, 1, 'a legitimate compact DOES bump the fingerprint');
    assert.strictEqual(store.peek().meta.line, 1, 'and keeps its own line');
  });

  test('[R41] F3 — le bump est INCONDITIONNEL par tentative : une empreinte capturée entre un échec et sa re-tentative réussie FOURCHE (jamais l\'érasure)', async () => {
    // RE-ADJUDICATION du témoin [R40] « bumps ONCE, not once per retry » : ce contrat-là
    // était le 13e « défaut dans le fix ». Mesuré (P6) : réutiliser un bump en attente
    // rendait le compteur IMMOBILE pendant que le disque BOUGEAIT — échec quota puis
    // re-tentative RÉUSSIE ⇒ le snapshot change d'ÉTAT avec writes inchangé ⇒ l'adoption
    // S3ter capturée ENTRE les deux adopte MÊME LIGNE et journal-forwarde par-dessus un
    // snapshot jamais vu = « the erasure » (p19 l'avait chiffrée à 3 gestes effacés).
    // ARBITRAGE gravé dans compact() : SUR-compter est fail-SAFE (une fourche = une
    // promotion perdue, réparable) ; SOUS-compter est fail-DANGEREUX (érasure silencieuse).
    // Le vecteur DISCRIMINE par le rev GELÉ (le jumeau legacy compacte à rev constant —
    // snapshot-on-change) : line/durableMax/snapRev IMMOBILES, writes est le SEUL axe qui
    // voit ce mouvement — un bump « idempotent » rend la porte AVEUGLE. M-R41-BUMP-PENDING.
    const mem = createMemoryDurableStore();
    let failNext = false;
    const store = { ...mem, writeSnapshot: (snap) => failNext ? Promise.reject(new Error('QuotaExceededError')) : mem.writeSnapshot(snap) };
    const locks = createMemoryLockHost();
    const w = await openDbWriter({ store, lockHost: locks });
    await w.boot(initial);
    await w.persist({ kind: 'noop' }, 1);
    await w.persist({ kind: 'noop' }, 2);
    await w.compact({ ...initial(), tag: 'etat-A' }, 2);   // snapshot LÉGITIME au rev 2
    // tentative qui ÉCHOUE au GROS writeSnapshot (la forme quota que le module nomme)
    failNext = true;
    await assert.rejects(() => w.compact({ ...initial(), tag: 'etat-B' }, 2), /Quota/);
    failNext = false;
    // un contexte éphémère capture l'empreinte ICI — entre l'échec et la re-tentative
    const meta1 = mem.peek().meta;
    const captured = { line: meta1.line, durableRev: 2, writes: meta1.writes, snapRev: 2 };
    assert.strictEqual(mem.peek().snapshot.state.tag, 'etat-A', 'précondition : le disque n\'a PAS bougé sur l\'échec');
    // la re-tentative RÉUSSIT — le snapshot bouge D'ÉTAT au MÊME rev (le seul axe : writes)
    await w.compact({ ...initial(), tag: 'etat-C' }, 2);
    assert.strictEqual(mem.peek().snapshot.state.tag, 'etat-C', 'précondition : le disque A bougé (état C au rev gelé 2)');
    assert.strictEqual(mem.peek().snapshot.rev, 2, 'précondition : snapRev IMMOBILE — l\'axe [R41] F4 ne peut PAS voir ce mouvement');
    assert.notStrictEqual(mem.peek().meta.writes, captured.writes,
      'le bump de la re-tentative COMPTE — un compteur immobile sous un disque qui bouge est l\'érasure même');
    w.dispose();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const r = await adoptDbWriter({ store: mem, lease, expectLine: captured.line, expectDurableRev: captured.durableRev, expectWrites: captured.writes, expectSnapRev: captured.snapRev , expectSnapSeq: mem.peek().snapshot?.seq ?? 0 });
    assert.ok('forked' in r, 'l\'adoption capturée AVANT le mouvement FOURCHE — jamais un journal-forward par-dessus un snapshot jamais vu');
    // CONTRÔLE (non-surrejet) : l'empreinte relue APRÈS la re-tentative adopte — la fourche
    // reste « wrongly once » par échec, pas une île permanente
    const meta2 = mem.peek().meta;
    const lease2 = await locks.acquire(WRITER_LOCK_NAME);
    const r2 = await adoptDbWriter({ store: mem, lease: lease2, expectLine: meta2.line, expectDurableRev: 2, expectWrites: meta2.writes, expectSnapRev: 2 , expectSnapSeq: mem.peek().snapshot?.seq ?? 0 });
    assert.ok('writer' in r2, 'l\'empreinte FRAÎCHE adopte — le sur-comptage ne condamne pas la promotion, il la re-synchronise');
    r2.writer.dispose();
  });

  test('[R39] the LINE epoch is doored like every disk scalar — rotten line = FRESH epoch, strict advance restored, and a rotten-line adoption FORKS', async () => {
    // Measured pre-fix (the third disk scalar had NO door): {line:'5'} became '51' by
    // STRING CONCAT and writeMeta auto-cemented it; {line:1e21} never bumped again — two
    // respawns SHARED a line (the :95 invariant broken: the client bi-key goes blind to
    // the fork) and adoptDbWriter handed a writer on the unbumped line; NaN forked every
    // promotion forever. M-R39-LINE-DOOR.
    for (const [label, rotten] of [["line '5' (string)", '5'], ['line 1e21 (unsafe)', 1e21], ['line NaN', NaN], ['line -3', -3]]) {
      const store = createMemoryDurableStore();
      await store.writeMeta({ line: rotten });
      const w1 = await openDbWriter({ store, lockHost: createMemoryLockHost() });
      assert.strictEqual(w1.line(), 1, `${label}: rotten = ABSENT — a fresh epoch, a NUMBER`);
      w1.dispose();
      const w2 = await openDbWriter({ store, lockHost: createMemoryLockHost() });
      assert.strictEqual(w2.line(), 2, `${label}: the next open BUMPS — strict advance restored (pre-fix: '51', or frozen forever)`);
      w2.dispose();
    }
    // the adoption read shares the door: an unbumpable line can never be adopted "as itself"
    const store = createMemoryDurableStore();
    await store.writeMeta({ line: 1e21 });
    const locks = createMemoryLockHost();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const adopted = await adoptDbWriter({ store, lease, expectLine: 1e21, expectDurableRev: 0, expectWrites: 0, expectSnapRev: 0 , expectSnapSeq: (await store.readSnapshot())?.seq ?? 0 });   // [R41] axes writes/snapRev fournis JUSTES : la fourche reste attribuable à la LIGNE seule
    assert.ok('forked' in adopted, 'a rotten line reads ABSENT at adoption — FORKED, never a writer on an unbumpable epoch');
  });
});

describe('S4-3 seal p20 — a dead writer never touches the meta; bump-first is witnessed', () => {
  const init20 = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  test('p20 LOW: compact() on a disposed writer throws WITHOUT writing — the successor epoch is never rolled back', async () => {
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const A = await openDbWriter({ store, lockHost: locks }); await A.boot(init20);
    A.dispose();
    const B = await openDbWriter({ store, lockHost: locks }); await B.boot(init20);
    const before = await store.readMeta();
    await assert.rejects(() => A.compact(init20(), 0), FencedError, 'the gate fires before the first byte');
    assert.deepStrictEqual(await store.readMeta(), before, 'meta untouched — {line:2} was rolled back to {line:1} unfixed');
    B.dispose();
  });
  test('p19/p20: bump-FIRST witnessed — a crash between the bump and the snapshot over-counts, and the pending adoption forks FAIL-SAFE', async () => {
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const C = await openDbWriter({ store, lockHost: locks }); await C.boot(init20);
    const writesBefore = (await store.readMeta())?.writes ?? 0;
    const real = store.writeSnapshot.bind(store);
    store.writeSnapshot = async () => { store.writeSnapshot = real; throw new Error('quota mid-compact'); };
    await assert.rejects(() => C.compact(init20(), 0), /quota/, 'the snapshot write crashed');
    assert.strictEqual((await store.readMeta()).writes, writesBefore + 1, 'the fingerprint moved FIRST (over-count)');
    C.dispose();
    const l1 = await locks.acquire(WRITER_LOCK_NAME);
    const a1 = await adoptDbWriter({ store, lease: l1, expectLine: 1, expectDurableRev: 0, expectWrites: writesBefore, expectSnapRev: 0 , expectSnapSeq: (await store.readSnapshot())?.seq ?? 0 });
    assert.ok('forked' in a1, 'over-count ⇒ the adoption forks WRONGLY ONCE — fail-safe, never the erasure');
    const l2 = await locks.acquire(WRITER_LOCK_NAME);
    const a2 = await adoptDbWriter({ store, lease: l2, expectLine: 1, expectDurableRev: 0, expectWrites: writesBefore + 1, expectSnapRev: 0 , expectSnapSeq: (await store.readSnapshot())?.seq ?? 0 });
    assert.ok(!('forked' in a2), 'the true fingerprint adopts');
    a2.writer.dispose();
  });
});

// ── [R41] F2 — la clôture est COLLÉE à CHAQUE écriture (pas seulement en tête d'appel) ────────
// Le fix [R40] gardait l'ENTRÉE de compact() ; entre cette garde et chaque écriture vivait un
// `await` (writeMeta du bump ; readSnapshot/readLog au boot ; readMeta à l'open) — un vol
// PENDANT ces fenêtres laissait un contexte SANS lock écraser le disque du writer légitime.
// La loi [R30]/[R40] complète : un témoin de refus LIT l'état après le rejet, aux TROIS jumeaux.
describe('[R41] F2 — un vol PENDANT la fenêtre d\'await ne touche jamais le disque (compact / réparation de boot / bump d\'open)', () => {
  const init41 = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);

  test('compact() : volé pendant le writeMeta du bump ⇒ FencedError ET le snapshot du légitime SURVIT (M-R41-COMPACT-GLUE)', async () => {
    const mem = createMemoryDurableStore();
    let hold = null;
    let release = null;
    const store = { ...mem, writeMeta: async (m) => { if (hold) await hold; return mem.writeMeta(m); } };
    const locks = createMemoryLockHost();
    const w = await openDbWriter({ store, lockHost: locks });
    await w.boot(init41);
    await w.persist({ kind: 'noop' }, 1);
    await w.persist({ kind: 'noop' }, 2);
    await w.compact({ ...init41(), tag: 'du-writer-LEGITIME' }, 2);
    const logBefore = mem.peek().log.map((r) => r.rev);
    hold = new Promise((r) => { release = r; });     // la prochaine writeMeta se gare DANS la fenêtre
    const inflight = w.compact({ ...init41(), tag: 'du-writer-FENCÉ' }, 2);
    locks.steal(WRITER_LOCK_NAME);                   // le vol arrive PENDANT l'await
    hold = null; release();
    await assert.rejects(() => inflight, FencedError, 'le jet reste bruyant');
    assert.strictEqual(mem.peek().snapshot.state.tag, 'du-writer-LEGITIME',
      'et le snapshot du writer légitime n\'a PAS été écrasé — la moitié que [R40] ne fermait pas (rollback silencieux mesuré)');
    assert.deepStrictEqual(mem.peek().log.map((r) => r.rev), logBefore, 'la troncature destructive n\'a jamais couru');
    assert.strictEqual(mem.peek().meta.writes, 2,
      'le bump en vol A atterri (sur-comptage fail-safe — l\'arbitrage F3 : une fourche de plus, jamais une érasure)');
  });

  test('boot() : volé pendant readLog ⇒ la RÉPARATION ne écrit rien (ni snapshot ni truncate) et jette FencedError (M-R41-BOOT-GLUE)', async () => {
    const mem = createMemoryDurableStore();
    await mem.appendLog({ rev: 1, cmd: { kind: 'noop' } });   // ininterprétable ⇒ le chemin de réparation s'arme
    let hold = null;
    let release = null;
    const store = { ...mem, readLog: async () => { if (hold) await hold; return mem.readLog(); } };
    const locks = createMemoryLockHost();
    const w = await openDbWriter({ store, lockHost: locks });
    hold = new Promise((r) => { release = r; });
    const inflight = w.boot(init41);                 // se gare dans readLog, la réparation suivrait
    locks.steal(WRITER_LOCK_NAME);
    hold = null; release();
    await assert.rejects(() => inflight, FencedError, 'le miroir de garde reste bruyant (témoin scellé p12)');
    assert.strictEqual(mem.peek().snapshot, null,
      'la réparation n\'a PAS écrit son snapshot — avant : un writer fencé AVANÇAIT la marque durable (5→9 mesuré) sur un disque volé');
    assert.deepStrictEqual(mem.peek().log.map((r) => r.rev), [1],
      'et n\'a PAS tronqué — le successeur voit le journal INTACT et répare lui-même');
  });

  test('openDbWriter() : volé pendant son ACQUISITION ⇒ null (lecteur), le contrat du perdant (M-R41-OPEN-GLUE)', async () => {
    // [SEAM] le vol se garait dans `readMeta`, la fenêtre readMeta→writeMeta étant le lieu
    // du défaut R41. Cette fenêtre n'existe plus : l'acquisition est UN geste du store, et
    // c'est donc là que le vol s'injecte. Le CONTRAT jugé est inchangé, et il est même
    // plus fort — le perdant ne peut plus rien avoir écrit, quel que soit l'instant du vol.
    const mem = createMemoryDurableStore();
    await mem.writeMeta({ line: 7, writes: 4 });     // l'époque du SUCCESSEUR (déjà bumpée par lui)
    let hold = null;
    let release = null;
    const store = { ...mem, acquireEpoch: async (b, autorise) => { if (hold) await hold; return mem.acquireEpoch(b, autorise); } };
    const locks = createMemoryLockHost();
    hold = new Promise((r) => { release = r; });
    const inflight = openDbWriter({ store, lockHost: locks });   // se gare DANS l'acquisition
    await Promise.resolve();                         // laisser l'acquire aboutir avant le vol
    locks.steal(WRITER_LOCK_NAME);
    hold = null; release();
    const w = await inflight;
    assert.strictEqual(w, null, 'volé pendant son propre bump de ligne ⇒ LECTEUR — le même contrat que « lock déjà tenu »');
    assert.ok(await locks.acquire(WRITER_LOCK_NAME), 'le lease refusé est relâché — jamais de zombie holder');
  });

  test('l\'époque du successeur ne RECULE jamais : ce n\'est plus « le perdant n\'écrit rien », c\'est la DOMINATION (M-R41-OPEN-GLUE-DOMINE)', async () => {
    // [SEAM] La seconde moitié de M-R41-OPEN-GLUE — « et il n'a RIEN écrit » — était vraie
    // d'un writer qui CALCULAIT son bump : garé dans la fenêtre, il pouvait encore émettre
    // {line: vieille+1} par-dessus le bump du successeur (la régression d'époque p20).
    // Le perdant n'émet plus RIEN par lui-même ; la transaction, elle, a pu commettre — et
    // ce qu'elle commet est le SUCCESSEUR de ce que le disque PORTAIT, jamais un retour en
    // arrière. C'est la propriété qui protégeait vraiment, et elle est maintenant
    // structurelle : deux acquisitions de suite montent, elles ne se marchent pas dessus.
    const mem = createMemoryDurableStore();
    await mem.writeMeta({ line: 7, writes: 4 });     // l'époque du SUCCESSEUR (déjà bumpée par lui)
    const locks = createMemoryLockHost();
    const inflight = openDbWriter({ store: mem, lockHost: locks });
    locks.steal(WRITER_LOCK_NAME);
    const w = await inflight;                        // volé quelque part dans son acquisition
    assert.strictEqual(w, null, 'le perdant est LECTEUR');
    const apres = mem.peek().meta;
    assert.ok(apres.line >= 7, `l'époque n'a pas RECULÉ (${apres.line} ≥ 7) — jamais {line: vieille+1} par-dessus le successeur`);
    // ⚠ [RV8] F4 (RV8-B) — CE QUE J'AVAIS SUPPRIMÉ ICI. La ré-adjudication du seam avait
    // remplacé `deepStrictEqual(meta, {line:7, writes:4})` — « et il n'a RIEN écrit » — par
    // le seul `line >= 7`, qui est VRAI que l'acquisition du perdant ait commis (8) ou non
    // (7). C'était la SEULE assertion du corpus qui rougissait sur « le perdant garé commet
    // quand même », et le rouge ÉTAIT le signal : requalifié au lieu d'être instruit, il a
    // laissé passer deux HIGH. Elle est restaurée sous sa forme forte — et le témoin
    // M-RV8-CAS-AUTORISATION la porte désormais AVEC un vainqueur, ce qui lui manquait.
    // ⚠ [RV9] F4 : dans CETTE scène, le perdant n'atteint AUCUNE opération de store (il est
    // volé avant même de demander) — l'assertion forte y serait VRAIE SANS RIEN PROUVER.
    // Elle vit désormais dans M-RV8-CAS-AUTORISATION, où le perdant est GARÉ devant sa
    // transaction. Ici on garde ce que cette scène peut honnêtement dire.
    assert.strictEqual(apres.writes, 4, 'et l\'empreinte d\'adoption est intacte : une acquisition ne la touche pas');
    assert.strictEqual(apres.writes, 4, 'et l\'empreinte d\'adoption est intacte : une acquisition ne la touche pas');
    const w2 = await openDbWriter({ store: mem, lockHost: createMemoryLockHost() });
    assert.ok(w2.line() > apres.line, 'et le suivant DOMINE encore ce que le disque porte — l\'axe monte, toujours');
    w2.dispose();
  });

  test('lock DÉJÀ TENU : openDbWriter rend null sans TOUCHER le store (M-R41-OPEN-GLUE-MUET)', async () => {
    // Le « il n'a RIEN écrit » reste vrai — et OBSERVABLE — sur le perdant qui n'obtient
    // pas le lease : un store qui explose à la moindre sollicitation prouve qu'aucune
    // opération n'est émise avant le lease.
    const locks = createMemoryLockHost();
    const tenu = await locks.acquire(WRITER_LOCK_NAME);
    assert.ok(tenu, 'précondition : le lock est pris');
    const explosif = new Proxy({}, { get: (_t, prop) => { throw new Error(`le store a été sollicité : ${String(prop)}`); } });
    assert.strictEqual(await openDbWriter({ store: explosif, lockHost: locks }), null,
      'lock déjà tenu ⇒ LECTEUR, et le store n\'est jamais touché');
  });
});

// ── [R41] F4 — le 4e axe de la porte d'adoption ───────────────────────────────────────────────
describe('[R41] F4 — la porte d\'adoption compare snapRev : la réparation torn-tail d\'un locataire (la SEULE mutation qui ne bouge que lui) fourche', () => {
  const init41 = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  test('capture stable → le locataire répare son tail déchiré (sans writeMeta) → l\'adoption à l\'empreinte d\'avant FOURCHE (M-R41-SNAPREV-AXIS)', async () => {
    // p21 avait mis snapRev dans le print de la CAPTURE (fenêtre du fold) mais PAS dans la
    // base retenue ni dans la porte — la fenêtre capture→waitAcquire→adoption, incomparablement
    // plus longue, restait aveugle. Mesuré (P7) : snapRev 5→8, line/writes/durableMax IMMOBILES,
    // porte 3 axes ⇒ {writer} ADOPTÉE — le promu journal-forwarde sur une base qui n'existe plus.
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 5, state: init41() });
    await store.appendLog({ rev: 8, cmd: { kind: 'noop' } });   // trou 6-7 : tail déchiré
    await store.writeMeta({ line: 4, writes: 7 });
    const base = { line: 4, durableRev: 8, writes: 7, snapRev: 5 };   // la capture STABLE de l'éphémère
    // le LOCATAIRE (même ligne) adopte puis répare son tail au boot
    const locks = createMemoryLockHost();
    const l0 = await locks.acquire(WRITER_LOCK_NAME);
    const ad = await adoptDbWriter({ store, lease: l0, expectLine: 4, expectDurableRev: 8, expectWrites: 7, expectSnapRev: 5 , expectSnapSeq: (await store.readSnapshot())?.seq ?? 0 });
    assert.ok('writer' in ad, 'précondition : le locataire adopte sur l\'empreinte vraie');
    const b = await ad.writer.boot(init41);
    assert.ok(b.dropped.length >= 1, 'précondition : le tail déchiré a déclenché la réparation');
    ad.writer.dispose();
    assert.strictEqual(store.peek().meta.line, 4, 'précondition : la réparation ne touche pas la LIGNE');
    assert.strictEqual(store.peek().meta.writes, 7,
      'précondition : ni writes — IMMOBILES (c\'est toute la raison du 4e axe ; [FENCE] le jeton, lui, bouge à chaque prise de rôle : c\'est son travail)');
    assert.strictEqual(store.peek().snapshot.rev, 8, 'précondition : snapRev a bougé 5→8');
    // l'adoption avec la base capturée AVANT la réparation : seuls 3 axes sur 4 concordent
    const l1 = await locks.acquire(WRITER_LOCK_NAME);
    const r = await adoptDbWriter({ store, lease: l1, expectLine: base.line, expectDurableRev: base.durableRev, expectWrites: base.writes, expectSnapRev: base.snapRev , expectSnapSeq: (await store.readSnapshot())?.seq ?? 0 });
    assert.ok('forked' in r, 'la porte VOIT le mouvement snapRev — avant : {writer} adoptée, aveugle à la seule mutation sans autre trace');
    // CONTRÔLE (non-surrejet) : la base relue APRÈS la réparation adopte
    const l2 = await locks.acquire(WRITER_LOCK_NAME);
    const r2 = await adoptDbWriter({ store, lease: l2, expectLine: 4, expectDurableRev: 8, expectWrites: 7, expectSnapRev: 8 , expectSnapSeq: (await store.readSnapshot())?.seq ?? 0 });
    assert.ok('writer' in r2, 'l\'empreinte fraîche (snapRev 8) adopte — l\'axe neuf ne sur-fourche pas');
    r2.writer.dispose();
  });
});

describe('S4-3 seal p21 — reader refusal parity; the writes door of openDbWriter; the envelope door of durableMaxOf', () => {
  test('p21 (M7): the READER consumes a refused-but-contiguous rev exactly like the writer — the healthy tail is never lost', async () => {
    const { readDurableState } = await import('./db-writer.ts');
    const store = createMemoryDurableStore();
    await store.appendLog({ rev: 1, cmd: { kind: 'close-pane', paneId: 'pane:ghost', scope: paneScope('pane:ghost') } });
    await store.appendLog({ rev: 2, cmd: SCRIPT[0] });
    const view = await readDurableState(store, initial);
    assert.strictEqual(view.rev, 2, 'the refused rev was consumed — reader/writer parity');
    assert.deepStrictEqual(view.state, applyCommand(initial(), SCRIPT[0]), 'the healthy tail applied');
  });
  test('p21 (M13): openDbWriter doors meta.writes under the SSOT judge — 1e21 (x+1===x) and strings read as ABSENT, the cemented meta is clean', async () => {
    for (const rot of [1e21, '5', -3]) {
      const store = createMemoryDurableStore();
      await store.writeMeta({ line: 1, writes: rot });
      const w = await openDbWriter({ store, lockHost: createMemoryLockHost() });
      assert.strictEqual((await store.readMeta()).writes, 0, `writes ${JSON.stringify(rot)} reads as ABSENT ⇒ 0 cemented`);
      await w.boot(initial);
      await w.compact(initial(), 0);
      assert.strictEqual((await store.readMeta()).writes, 1, 'the fingerprint advances from the CLEAN floor — never frozen at 1e21');
      w.dispose();
    }
  });
  test('p21 (M19): durableMaxOf ignores a torn envelope — {rev:"9"} never becomes the durable max seeded into the S3ter base and the adoption cursors', async () => {
    const { durableMaxOf } = await import('./db-writer.ts');
    const store = createMemoryDurableStore();
    await store.appendLog({ rev: 1, cmd: SCRIPT[0] });
    // a torn record planted through a DELEGATE (peek() copies; the append doors would refuse it)
    const store2 = Object.create(store);
    store2.readLog = async () => [...(await store.readLog()), { rev: '9', cmd: SCRIPT[0] }];
    assert.strictEqual(await durableMaxOf(store2, 0), 1, 'the envelope door holds — "9" is unaddressable, not a max');
  });
});

describe('S4-3 seal p23 — the pending bump is idempotent PER TARGET', () => {
  test('p23 HIGH: a pending bump never covers a DIFFERENT image — the disk cannot move at writes immobile (3 durable gestures were erased through an « unchanged » adoption)', async () => {
    const mem = createMemoryDurableStore();
    let failOnce = true;
    const store = Object.create(mem);
    store.writeSnapshot = async (snap) => {
      if (failOnce) { failOnce = false; throw new Error('QuotaExceededError'); }
      return mem.writeSnapshot(snap);
    };
    const w = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    await w.boot(initial);
    await assert.rejects(() => w.compact(initial(), 0), /Quota/, 'image A: the snapshot is lost');
    assert.strictEqual(mem.peek().meta.writes, 1, 'one pending bump for image A');
    const imageB = applyCommand(initial(), SCRIPT[1]);
    await w.compact(imageB, 0);                      // a DIFFERENT image under the pending bump
    assert.strictEqual(mem.peek().meta.writes, 2, 'image B re-bumps — one more disk movement, never laundered under A\'s pending bump');
    // the effect that matters: an S3ter adoption captured at writes=1 FORKS instead of erasing B
    w.dispose();
    const locks2 = createMemoryLockHost();
    const lease = await locks2.acquire(WRITER_LOCK_NAME);
    const adopted = await adoptDbWriter({ store: mem, lease, expectLine: 1, expectDurableRev: 0, expectWrites: 1, expectSnapRev: 0 , expectSnapSeq: mem.peek().snapshot?.seq ?? 0 });   // [R41] F4 : le 4e axe fourni JUSTE (snapshot absent à la capture, rev 0 après B) — la fourche reste attribuable à writes seul
    assert.ok('forked' in adopted, 'the fingerprint saw the movement — FORK, not an « unchanged » erasure');
  });
});

// ── [R42] F4 — l'EMPREINTE ne recule jamais : c'est le STORE qui le tient ─────────────────────
describe('[R42] F4 — l\'écriture TARDIVE d\'un writer volé ne restaure jamais l\'empreinte d\'avant le geste du successeur', () => {
  const i42 = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  test('open volé PENDANT son ACQUISITION : W1 rend null ET son geste tardif ne RESTAURE aucune empreinte — l\'adoption FOURCHE (M-R42-META-MONOTONE)', async () => {
    // Mesuré avant : le check `stolen` [R41] F2 rendait bien null, mais l'écriture était
    // DÉJÀ ÉMISE — {line:2, writes:5} atterrissait par-dessus le {line:2, writes:6} du
    // successeur et RESTAURAIT l'empreinte d'avant son geste durable. Mon commentaire [R41]
    // promettait « le successeur re-bumpe par-dessus (sur-bump fail-safe) » : FAUX — les deux
    // writers lisent la MÊME base, calculent la MÊME ligne (l'axe `line` ne discrimine pas)
    // et le perdant SOUS-compte. L'adoption relisait une empreinte ÉGALE à sa capture et
    // ADOPTAIT : geste effacé, superseded=false — l'érasure p19 par la porte censée la fermer.
    // [SEAM] LE PERDANT N'A PLUS D'EMPREINTE À RESTAURER : son acquisition ne TRANSPORTE
    // aucune valeur lue avant le vol — elle LIT le disque et en produit le successeur, dans
    // sa transaction. Garée puis relâchée après le geste de W2, elle voit writes=6 et le
    // REPORTE ; la restauration 6→5 n'a plus de producteur. Le round R42 fermait la fenêtre
    // par une LOI de monotonie (bretelle, toujours là pour le tier legacy) ; le seam la
    // ferme par CONSTRUCTION, en amont : il n'y a plus d'octet à juger.
    const mem = createMemoryDurableStore();
    await mem.writeMeta({ line: 1, writes: 5 });
    await mem.writeSnapshot({ rev: 5, state: i42() });
    let hold = null;
    let release = null;
    const store = { ...mem, acquireEpoch: async (b, autorise) => { if (hold) await hold; return mem.acquireEpoch(b, autorise); } };
    const locks = createMemoryLockHost();
    hold = new Promise((r) => { release = r; });
    const inflight = openDbWriter({ store, lockHost: locks });   // W1 se gare DANS son acquisition
    await Promise.resolve();
    locks.steal(WRITER_LOCK_NAME);                   // W1 perd le rôle en plein vol
    const w2 = await openDbWriter({ store: mem, lockHost: locks });
    assert.ok(w2, 'précondition : W2 prend le rôle');
    await w2.boot(i42);
    await w2.compact({ ...i42(), tag: 'geste-de-W2' }, 5);
    const capture = { ...mem.peek().meta };
    assert.strictEqual(capture.writes, 6, 'précondition : le geste de W2 a bumpé l\'empreinte');
    hold = null; release();                          // le geste tardif de W1 atterrit MAINTENANT
    assert.strictEqual(await inflight, null, 'W1 rend null (lecteur) — le contrat [R41] F2 tient');
    assert.strictEqual(mem.peek().meta.writes, 6,
      'et il ne RESTAURE rien : il a relu 6 et l\'a reporté (avant : writes 6→5, l\'érasure p19)');
    assert.ok(mem.peek().meta.line >= capture.line, 'l\'époque n\'a pas reculé non plus');
    assert.strictEqual(mem.peek().snapshot.state.tag, 'geste-de-W2', 'le geste durable est toujours là');
    // l'effet qui compte : une adoption capturée AVANT le geste de W2 doit FOURCHER
    w2.dispose();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const r = await adoptDbWriter({ store: mem, lease, expectLine: 2, expectDurableRev: 5, expectWrites: 5, expectSnapRev: 5 , expectSnapSeq: mem.peek().snapshot?.seq ?? 0 });
    assert.ok('forked' in r, 'l\'empreinte d\'avant le geste FOURCHE — jamais une adoption qui efface');
  });

  test('la loi de monotonie est celle du STORE, sur le juge SSOT — et une meta POURRIE ne bloque pas l\'époque qui la répare', async () => {
    const store = createMemoryDurableStore();
    await store.writeMeta({ line: 4, writes: 9 });
    await assert.rejects(() => store.writeMeta({ line: 3, writes: 9 }), /regresses/, 'line qui recule : REFUSÉ');
    await assert.rejects(() => store.writeMeta({ line: 4, writes: 8 }), /regresses/, 'writes qui recule : REFUSÉ');
    await store.writeMeta({ line: 4, writes: 9 });   // égal = légitime (l'open REPORTE writes)
    await store.writeMeta({ line: 5, writes: 9 });   // le bump d'open
    await store.writeMeta({ line: 5, writes: 10 });  // le bump de compaction
    assert.deepStrictEqual(store.peek().meta, { line: 5, writes: 10 }, 'les deux axes non-décroissants passent');
    // POURRI = ABSENT = 0 (le juge isDurableRev) : une meta illisible ne peut pas geler le
    // disque. Le témoin passe par le VRAI producteur (openDbWriter) et non par une écriture
    // reconstituée à la main — ma première version épinglait {line:1, writes:0} alors que
    // l'open REPORTE un `writes` SAIN (9) : la loi aurait été jugée sur un vecteur que le
    // module ne produit jamais. Croiser contre la source, jamais contre ma paraphrase.
    for (const rotten of [{ line: 1e21, writes: 9 }, { line: '5', writes: 9 }, { line: NaN, writes: 9 },
      { line: 4, writes: 1e21 }, { line: 4, writes: '7' }]) {
      const s2 = createMemoryDurableStore();
      await s2.writeMeta(rotten);
      const w = await openDbWriter({ store: s2, lockHost: createMemoryLockHost() });
      assert.ok(w, `${JSON.stringify(rotten)} : l'open RÉUSSIT — une meta pourrie ne condamne pas le disque à vie`);
      const after = s2.peek().meta;
      assert.ok(isDurableRev(after.line) && after.line >= 1, `${JSON.stringify(rotten)} : époque neuve écrite (${JSON.stringify(after)})`);
      await w.boot(initial);
      await w.compact(initial(), 0);                  // et la compaction suivante bumpe encore
      assert.strictEqual(s2.peek().meta.writes, after.writes + 1, `${JSON.stringify(rotten)} : le fingerprint avance depuis le plancher propre`);
      w.dispose();
    }
    // CONTRÔLE de non-surrejet : un store VIERGE accepte n'importe quelle première empreinte
    const fresh = createMemoryDurableStore();
    await fresh.writeMeta({ line: 1, writes: 0 });
    assert.deepStrictEqual(fresh.peek().meta, { line: 1, writes: 0 }, 'contrôle : rien à comparer, rien à refuser');
  });
});

// ── [R42] F1 — le print de CIBLE du bump doit être INJECTIF ───────────────────────────────────
describe('[R42] F1 — JSON.stringify est LOSSY : deux images distinctes au même print blanchissaient le mouvement', () => {
  const i42 = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  const withX = (x) => {
    const s = i42();
    const ws = s.workspaces[0];
    return { ...s, workspaces: [{ ...ws, layout: { ...ws.layout, floats: [{ id: 'pane:f', x, y: 0, w: 10, h: 10, z: 1, pinned: false }] } }] };
  };
  test('A.x = NaN puis B.x = Infinity (même print JSON, images DIFFÉRENTES) : le 2e bump COMPTE et l\'adoption fourche (M-R42-TARGET-PRINT)', async () => {
    // Atteignable : la porte de REJEU disque refuse volontairement la forme de FIL
    // (isCommandShaped tightens across builds — folder l'histoire à travers la porte du jour
    // brûlerait les queues ackées), donc un rect/float x=NaN s'applique et vit dans l'état.
    // JSON écrase NaN et ±Infinity en `null` ⇒ print(A) === print(B) alors que A ≠ B ⇒
    // l'idempotence-par-cible p23 blanchissait le mouvement qu'elle doit compter : le disque
    // portait B, la comptabilité annonçait A, l'adoption S3ter ADOPTAIT (mesuré).
    const mem = createMemoryDurableStore();
    let failNext = false;
    const store = { ...mem, writeSnapshot: (s) => failNext ? Promise.reject(new Error('QuotaExceededError')) : mem.writeSnapshot(s) };
    const locks = createMemoryLockHost();
    const w = await openDbWriter({ store, lockHost: locks });
    await w.boot(i42);
    await w.persist({ kind: 'noop' }, 1);
    const A = withX(NaN);
    const B = withX(Infinity);
    assert.strictEqual(JSON.stringify(A), JSON.stringify(B), 'précondition : les deux images ont le MÊME print JSON');
    assert.notStrictEqual(A.workspaces[0].layout.floats[0].x, B.workspaces[0].layout.floats[0].x, 'précondition : les images DIFFÈRENT');
    failNext = true;
    await assert.rejects(() => w.compact(A, 1), /Quota/, 'image A perdue au quota');
    failNext = false;
    const captured = { ...mem.peek().meta };
    await w.compact(B, 1);                           // image DIFFÉRENTE sous le bump en attente
    assert.notStrictEqual(mem.peek().meta.writes, captured.writes,
      'B re-bumpe : un mouvement de disque de plus (avant : print aveugle ⇒ writes IMMOBILE)');
    w.dispose();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const r = await adoptDbWriter({ store: mem, lease, expectLine: captured.line, expectDurableRev: 1, expectWrites: captured.writes, expectSnapRev: 0 , expectSnapSeq: mem.peek().snapshot?.seq ?? 0 });
    assert.ok('forked' in r, 'l\'adoption capturée avant B FOURCHE — fail-safe, jamais l\'érasure');
  });
  test('CONTRÔLE : la propriété anti-île de p23 SURVIT — re-tenter la MÊME image ne re-bumpe toujours pas', async () => {
    const mem = createMemoryDurableStore();
    const store = { ...mem, writeSnapshot: () => Promise.reject(new Error('QuotaExceededError')) };
    const w = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    await w.boot(i42);
    const same = withX(NaN);                         // la MÊME référence, re-tentée 4 fois
    for (let i = 0; i < 4; i++) await assert.rejects(() => w.compact(same, 0), /Quota/);
    assert.strictEqual(mem.peek().meta.writes, 1,
      'quatre échecs sur la MÊME image = UN bump — le print injectif ne casse pas l\'anti-île (une comparaison par RÉFÉRENCE l\'aurait cassée : le drain legacy re-tente avec un état coalescé FRAIS)');
  });
});

describe('S4-3 seal p24 — reader/writer parity on the pinned crash window', () => {
  test('p24 MED: leftovers at EXACTLY snapRev (crash between snapshot and truncate) — the READER folds byte-identical to a fresh writer boot', async () => {
    const { readDurableState } = await import('./db-writer.ts');
    const mem = createMemoryDurableStore();
    let failTruncate = true;
    const store = Object.create(mem);
    store.truncateLog = async (rev) => {
      if (failTruncate) { failTruncate = false; throw new Error('crash between the two pinned steps'); }
      return mem.truncateLog(rev);
    };
    const w1 = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    await w1.boot(initial);
    await w1.persist(SCRIPT[0], 1); await w1.persist(SCRIPT[1], 2); await w1.persist(SCRIPT[2], 3);
    await assert.rejects(() => w1.compact(liveFold(3), 3), /crash/, 'the pinned window: snapshot landed, truncate did not');
    w1.dispose();
    assert.strictEqual(mem.peek().snapshot.rev, 3, 'precondition: snapshot @3');
    assert.strictEqual(mem.peek().log.length, 3, 'precondition: leftovers [1,2,3] at EXACTLY snapRev');
    const w2 = await openDbWriter({ store: mem, lockHost: createMemoryLockHost() });
    await w2.boot(initial);
    await w2.persist(SCRIPT[3], 4); await w2.persist(SCRIPT[4], 5);   // fresh durable gestures PAST the leftovers
    w2.dispose();
    const view = await readDurableState(mem, initial);
    const w3 = await openDbWriter({ store: mem, lockHost: createMemoryLockHost() });
    const b = await w3.boot(initial);
    w3.dispose();
    assert.deepStrictEqual({ state: view.state, rev: view.rev }, { state: b.state, rev: b.rev },
      'reader ≡ writer on the ≤ snapRev skip — a <-drift served a SHORT fold at full durableMax: adoption « unchanged », promotion erased 2 durable gestures, realm alive');
    assert.strictEqual(view.rev, 5, 'both folds carry the fresh tail');
  });
});

// ── [R43] F1 — la loi du STORE portée à l'axe SNAPSHOT ────────────────────────────────────────
describe('[R43] F1 — la monotonie appartient au STORE sur l\'axe SNAPSHOT aussi (les DONNÉES, pas seulement l\'empreinte)', () => {
  const i43 = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  const tag = (t) => ({ ...i43(), tag: t });
  // un wrapper qui GARE le writeSnapshot et SIGNALE l'arrivée (déterministe — jamais un
  // comptage de microtasks) ; les autres ops passent au store nu.
  const parkSnap = (mem) => {
    let hold = null; let release = null; let arrivedR = null;
    const arrived = new Promise((r) => { arrivedR = r; });
    const store = { ...mem, writeSnapshot: async (s) => { if (hold) { arrivedR(); await hold; } return mem.writeSnapshot(s); } };
    return { store, arm: () => { hold = new Promise((r) => { release = r; }); }, arrived, release: () => { hold = null; release(); } };
  };

  test('compact TARDIF d\'un writer volé : son writeSnapshot garé atterrit APRÈS les gestes du successeur — REFUSÉ par le store, l\'image de W2 intacte (M-R43-SNAP-MONOTONE)', async () => {
    // Mesuré avant : même fixture que M-R42-META-MONOTONE une ligne plus bas — W1 garé dans
    // writeSnapshot au lieu de writeMeta ⇒ rev 8 → 5, 3 gestes durables effacés, boot
    // suivant dropped=0 (« boot propre » servi sur un rollback silencieux). Le FencedError
    // du perdant PROUVE que la clôture [R41] F2 a constaté la perte — sans rattraper
    // l\'octet émis (44e leçon) : l\'invariant appartient au STORE.
    const mem = createMemoryDurableStore();
    await mem.writeSnapshot({ rev: 5, state: tag('base') });
    const park = parkSnap(mem);
    const locks = createMemoryLockHost();
    const w1 = await openDbWriter({ store: park.store, lockHost: locks });
    await w1.boot(i43);
    park.arm();
    const inflight = w1.compact(tag('IMAGE-DE-W1'), 5).then(() => null, (e) => e);
    await park.arrived;                              // le writeMeta du bump a atterri, le snapshot est garé
    locks.steal(WRITER_LOCK_NAME);                   // W1 perd le rôle EN PLEIN VOL
    const w2 = await openDbWriter({ store: mem, lockHost: locks });
    await w2.boot(i43);
    await w2.persist({ kind: 'noop' }, 6); await w2.persist({ kind: 'noop' }, 7); await w2.persist({ kind: 'noop' }, 8);
    await w2.compact(tag('GESTES-DURABLES-DE-W2'), 8);
    park.release();                                  // l\'écriture TARDIVE de W1 atterrit MAINTENANT
    const err = await inflight;
    assert.ok(err instanceof Error && /regresses/.test(err.message), `le refus parle la voix de la loi (reçu : ${err && err.message})`);
    assert.strictEqual(mem.peek().snapshot.rev, 8, 'R30 : on LIT l\'état après le refus — le rev du successeur est intact');
    assert.strictEqual(mem.peek().snapshot.state.tag, 'GESTES-DURABLES-DE-W2', 'les gestes durables sont toujours là');
    w2.dispose();
    const w3 = await openDbWriter({ store: mem, lockHost: locks });
    const b = await w3.boot(i43);
    assert.deepStrictEqual({ rev: b.rev, tag: b.state.tag, dropped: b.dropped.length },
      { rev: 8, tag: 'GESTES-DURABLES-DE-W2', dropped: 0 },
      'un boot frais sert le successeur (avant : rev=5 servi avec dropped=0 — le rollback « propre »)');
    w3.dispose();
  });

  test('le JUMEAU : la réparation torn-tail d\'un boot volé porte la même forme — même loi au store, le perdant DÉGRADE (fenced), jamais un rollback', async () => {
    // Le second producteur de writeSnapshot (la réparation p12 : writeSnapshot(maxSeen) +
    // truncateLog). Garée puis doublée par un successeur qui avance, son écriture tardive
    // doit refuser au store — et le catch de boot() la traite déjà (fenced, jamais un throw).
    const mem = createMemoryDurableStore();
    await mem.appendLog({ rev: 1, cmd: SCRIPT[0] });
    await mem.appendLog({ rev: 3, cmd: SCRIPT[2] });   // trou à 2 ⇒ dropped ⇒ la réparation se déclenche
    const park = parkSnap(mem);
    const locks = createMemoryLockHost();
    const w1 = await openDbWriter({ store: park.store, lockHost: locks });
    park.arm();
    const inflight = w1.boot(initial);               // la réparation se gare DANS son writeSnapshot(maxSeen=3)
    await park.arrived;
    locks.steal(WRITER_LOCK_NAME);
    const w2 = await openDbWriter({ store: mem, lockHost: locks });
    const b2 = await w2.boot(initial);               // W2 répare (snapshot@3), puis AVANCE
    assert.ok(b2.dropped.length > 0, 'précondition : W2 a vu le même tail déchiré');
    await w2.persist(SCRIPT[3], 4); await w2.persist(SCRIPT[4], 5);
    await w2.compact(liveFold(1), 5);                // snapshot du successeur @5
    park.release();                                  // la réparation TARDIVE de W1 (@3) atterrit maintenant
    await inflight;                                  // boot() survit : le refus du store DÉGRADE, ne jette pas
    assert.strictEqual(w1.fenced(), true, 'le perdant est fenced (fail-stop du module) — le hub supersède');
    assert.strictEqual(mem.peek().snapshot.rev, 5, 'le snapshot du successeur est INTACT (avant : 5 → 3, rollback servi)');
    w1.dispose(); w2.dispose();
  });

  test('ÉGAL passe : la re-tentative same-rev à image FRAÎCHE (le drain p23) reste LÉGALE au store — la loi est STRICTEMENT-inférieur', async () => {
    const mem = createMemoryDurableStore();
    const w = await openDbWriter({ store: mem, lockHost: createMemoryLockHost() });
    await w.boot(i43);
    await w.compact(tag('X'), 0);
    await w.compact(tag('Y'), 0);                    // même rev, image coalescée FRAÎCHE — le drain legacy
    assert.strictEqual(mem.peek().snapshot.state.tag, 'Y',
      'le same-rev re-snapshot atterrit : égal n\'est pas une régression (sinon l\'île p23 rouvrait côté store)');
    w.dispose();
  });

  test('IDB : la même loi, la même VOIX, dans UNE transaction — et la base reste utilisable après l\'abort (la branche qu\'aucun témoin n\'exerçait)', async () => {
    const { createIdbDurableStore } = await import('./idb-durable-store.ts');
    const { indexedDB, IDBKeyRange } = await import('fake-indexeddb');
    const env = { open: (name, version) => indexedDB.open(name, version), upperBound: (x) => IDBKeyRange.upperBound(x) };
    const store = createIdbDurableStore(env, 'wos-r43-f1-snap');
    await store.writeSnapshot({ rev: 8, state: { tag: 'W2' } });
    await assert.rejects(() => store.writeSnapshot({ rev: 5, state: { tag: 'W1-tardif' } }), /regresses/,
      'le refus parle la VOIX de la loi — plus jamais un « transaction aborted » nu, indiscernable d\'un quota');
    assert.deepStrictEqual(await store.readSnapshot(), { rev: 8, state: { tag: 'W2' }, seq: 1 }, 'rien n\'a atterri — et le seq [R44] témoigne du seul atterrissage');
    await store.writeSnapshot({ rev: 9, state: { tag: 'W2-suite' } });
    assert.strictEqual((await store.readSnapshot()).rev, 9, 'la base VIT après l\'abort (tx suivante propre)');
    await store.writeMeta({ line: 4, writes: 9 });
    await assert.rejects(() => store.writeMeta({ line: 3, writes: 9 }), /regresses/,
      'writeMeta IDB parle la même voix (la réserve p1 du HELD, épinglée)');
    assert.deepStrictEqual(await store.readMeta(), { line: 4, writes: 9 }, 'et rien n\'a atterri non plus');
    store.close();
  });
});

// ── [R43] F3 — la FRONTIÈRE de l'époque ───────────────────────────────────────────────────────
describe('[R43] F3 — une meta que le juge déclare LÉGALE ne brique JAMAIS : axe saturé = espace neuf', () => {
  test('{line: 2^53−1} : l\'open RÉUSSIT (repli à 1, juge-légal ÉCRIT) — la frontière se franchit par un bump NORMAL, et le veto des époques normales VIT', async () => {
    // Mesuré avant : open=THROW « regresses » à CHAQUE boot, bootLayout readOnly=true À VIE
    // (bootHub ephemeral=true) — la bretelle R42 devenue brique ; avant R42 la même graine
    // s\'auto-réparait. « Pourri = ABSENT = 0 » couvrait l\'illisible, pas le
    // lisible-mais-saturé : le témoin d\'à côté ÉNUMÈRE 5 pourritures et ratait la valeur
    // de BORD (classe énumération-au-lieu-de-liste-blanche [R40]).
    const MAX = Number.MAX_SAFE_INTEGER;
    const s = createMemoryDurableStore();
    await s.writeMeta({ line: MAX });
    const w1 = await openDbWriter({ store: s, lockHost: createMemoryLockHost() });
    assert.ok(w1, 'l\'open RÉUSSIT — la valeur de bord ne condamne plus le disque');
    assert.strictEqual(w1.line(), 1, 'époque ÉPUISÉE ⇒ espace neuf');
    assert.ok(isDurableRev(s.peek().meta.line), 'le producteur n\'émet que du juge-légal');
    w1.dispose();
    const w2 = await openDbWriter({ store: s, lockHost: createMemoryLockHost() });
    assert.strictEqual(w2.line(), 2, 'la loi normale reprend immédiatement dans l\'espace neuf');
    w2.dispose();
    await assert.rejects(() => s.writeMeta({ line: 1, writes: 0 }), /regresses/,
      'CONTRÔLE qui répond NON : le veto des époques normales est vivant — le repli n\'a rien ouvert aux morts');
    // la FRONTIÈRE elle-même, pas une énumération : 2^53−2 —bump normal→ 2^53−1 —boot suivant→ repli
    const s2 = createMemoryDurableStore();
    await s2.writeMeta({ line: MAX - 1 });
    const a = await openDbWriter({ store: s2, lockHost: createMemoryLockHost() });
    assert.strictEqual(a.line(), MAX, 'le dernier bump représentable est servi tel quel');
    a.dispose();
    const b = await openDbWriter({ store: s2, lockHost: createMemoryLockHost() });
    assert.ok(b, 'le boot qui SUIT la frontière ne brique pas (avant : open#2=THROW mesuré — la frontière se franchissait par un bump normal)');
    assert.strictEqual(b.line(), 1, 'repli au franchissement');
    b.dispose();
  });

  test('le JUMEAU writes : la compaction replie aussi — le producteur n\'émet que du juge-légal sur SES deux axes', async () => {
    const MAX = Number.MAX_SAFE_INTEGER;
    const s = createMemoryDurableStore();
    await s.writeMeta({ line: 5, writes: MAX });
    const w = await openDbWriter({ store: s, lockHost: createMemoryLockHost() });
    assert.ok(w, 'l\'open REPORTE un writes saturé sans le bumper (égal passe)');
    await w.boot(initial);
    await w.compact({ ...initial(), tag: 'a' }, 0);
    assert.strictEqual(s.peek().meta.writes, 1, 'writes saturé ⇒ espace neuf (2^53 aurait été un POURRI émis sur le disque)');
    assert.ok(isDurableRev(s.peek().meta.writes), 'juge-légal émis');
    await w.compact({ ...initial(), tag: 'b' }, 0);
    assert.strictEqual(s.peek().meta.writes, 2, 'et la loi normale reprend');
    w.dispose();
  });

  test('le 3e JUMEAU (union p25) : le bump d\'ATTERRISSAGE replie aussi — la saturation est atteignable PAR ce site (M-R43-SAT-LANDING)', async () => {
    // Le site arrivé PAR le merge (landingNeedsBump, loi p25) : semé writes=2^53−2, l\'ANNONCE
    // du 1er compact bumpe à 2^53−1 (dernier représentable), l\'échec au quota consomme
    // l\'annonce, et la re-tentative SAME-IMAGE qui ATTERRIT re-paie au site d\'atterrissage —
    // à saturation : sans repli, 2^53 POURRI émis sur le disque (la loi du store l\'ADMET,
    // axe saturé — seul le PRODUCTEUR peut tenir le juge ici).
    const MAX = Number.MAX_SAFE_INTEGER;
    const mem = createMemoryDurableStore();
    await mem.writeMeta({ line: 5, writes: MAX - 1 });
    let failOnce = true;
    const store = { ...mem, writeSnapshot: (s) => { if (failOnce) { failOnce = false; return Promise.reject(new Error('QuotaExceededError')); } return mem.writeSnapshot(s); } };
    const w = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    await w.boot(initial);
    const same = initial();
    await assert.rejects(() => w.compact(same, 0), /Quota/, 'annonce payée (writes → 2^53−1), atterrissage perdu');
    assert.strictEqual(mem.peek().meta.writes, MAX, 'précondition : l\'annonce a bumpé au DERNIER représentable');
    await w.compact(same, 0);                        // same-image ⇒ l\'atterrissage re-paie (p25) — à saturation
    assert.ok(isDurableRev(mem.peek().meta.writes), 'juge-légal émis au site d\'atterrissage (2^53 aurait été pourri)');
    assert.strictEqual(mem.peek().meta.writes, 1, 'axe saturé ⇒ espace neuf, au 3e site comme aux deux premiers');
    w.dispose();
  });
});

// ── [R43] F4 — targetPrint est TOTAL ──────────────────────────────────────────────────────────
describe('[R43] F4 — une image non-sérialisable ne remplace JAMAIS l\'erreur du store ni ne tue la compaction', () => {
  const i43 = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  const withBig = () => ({ ...i43(), poison: 10n });   // le REJEU l\'admet (porte volontairement laxe), le disque le PORTE (structured clone)
  const mkQuota = (mem, fails) => {
    let n = 0;
    return { ...mem, writeSnapshot: (s) => (n++ < fails) ? Promise.reject(new Error('QuotaExceededError')) : mem.writeSnapshot(s) };
  };

  test('un état BigInt venu du disque SE COMPACTE — le nominal ne stringifie pas (avant : TypeError au premier compact)', async () => {
    const mem = createMemoryDurableStore();
    await mem.writeSnapshot({ rev: 1, state: withBig() });
    const w = await openDbWriter({ store: mem, lockHost: createMemoryLockHost() });
    const b = await w.boot(i43);
    assert.strictEqual(typeof b.state.poison, 'bigint', 'précondition : le fold sert l\'état du disque tel quel');
    await w.compact(b.state, 1);                     // avant : « Do not know how to serialize a BigInt »
    assert.strictEqual(typeof mem.peek().snapshot.state.poison, 'bigint', 'le snapshot atterrit');
    w.dispose();
  });

  test('store en panne : la VOIX du quota survit, la guérison re-snapshotte — et [R44] l\'identité-par-rev ALIGNE le non-imprimable sur le fini (le seq compte l\'atterrissage)', async () => {
    // Mesuré avant (bout-en-bout IDB) : compact#1 TypeError (le QuotaExceededError MASQUÉ dès
    // le premier échec), puis le else-if du bump jetait AVANT toute décision — compact#4
    // (quota LEVÉ) TypeError encore, snapshot=AUCUN, journal jamais tronqué, re-fold intégral
    // à chaque boot. Le contrôle (rect fini) guérissait — la panne était le PRINT, pas le store.
    // [R44] F3-LOW : la sentinelle « cible NEUVE par occurrence » DÉTRUISAIT l'anti-île p23
    // pour les non-imprimables (6 retries = 6 bumps mesurés, 0 mouvement réel) — et mon
    // commit affirmait « anti-île intacte » : FAUX. Par-REV, l'anti-île tient pour TOUTES
    // les images ; l'atterrissage, lui, est compté par le seq du store, atomiquement.
    const mem = createMemoryDurableStore();
    await mem.writeSnapshot({ rev: 1, state: withBig() });
    const store = mkQuota(mem, 2);
    const w = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    const b = await w.boot(i43);
    for (let i = 0; i < 2; i++) {
      await assert.rejects(() => w.compact(b.state, 1),
        (e) => /Quota/.test(e.message) && !/BigInt|serialize/.test(e.message),
        'l\'erreur du STORE sort telle quelle — jamais remplacée par le TypeError du print');
    }
    assert.strictEqual(mem.peek().meta.writes, 1,
      '[R44] : les retries d\'une MÊME cible non-imprimable ne re-bumpent PAS (anti-île p23 restaurée — avant : 2, une cible neuve par occurrence)');
    const seqAvant = mem.peek().snapshot.seq;
    await w.compact(b.state, 1);                     // le quota guérit ⇒ le snapshot atterrit ENFIN
    assert.strictEqual(mem.peek().snapshot.rev, 1, 'guéri : la compaction est repartie (avant : plus jamais)');
    assert.strictEqual(typeof mem.peek().snapshot.state.poison, 'bigint', 'et porte l\'image');
    assert.strictEqual(mem.peek().meta.writes, 2, 'l\'ATTERRISSAGE re-paie l\'annonce consommée (loi p25) — fini et non-imprimable À ÉGALITÉ');
    assert.strictEqual(mem.peek().snapshot.seq, seqAvant + 1,
      '[R44] F2 : le seq du store compte l\'atterrissage, atomiquement — la distinction perdue entre deux non-imprimables ne protégeait plus rien');
    w.dispose();
    // CONTRASTE devenu PARITÉ (le côté FINI, scellé p23/p25) : mêmes pannes, mêmes chiffres
    const mem2 = createMemoryDurableStore();
    const w2 = await openDbWriter({ store: mkQuota(mem2, 2), lockHost: createMemoryLockHost() });
    await w2.boot(i43);
    const same = i43();
    for (let i = 0; i < 2; i++) await assert.rejects(() => w2.compact(same, 0), /Quota/);
    assert.strictEqual(mem2.peek().meta.writes, 1, 'image finie : mêmes échecs, même annonce unique');
    await w2.compact(same, 0);
    assert.strictEqual(mem2.peek().meta.writes, 2,
      'même image FINIE : échecs sans re-bump (anti-île p23), atterrissage re-payé (p25) — chiffres IDENTIQUES au non-imprimable');
    w2.dispose();
  });
});

describe('S4-3 seal p25 — the landing re-pays the consumed announce', () => {
  test('p25 HIGH: the SAME image retried after a transient failure lands WITH a bump — writes marks the LANDING, an adoption captured in the window forks instead of erasing', async () => {
    const mem = createMemoryDurableStore();
    let failOnce = true;
    const store = Object.create(mem);
    store.writeSnapshot = async (snap) => {
      if (failOnce) { failOnce = false; throw new Error('QuotaExceededError'); }
      return mem.writeSnapshot(snap);
    };
    const w = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    await w.boot(initial);
    const imageA = applyCommand(initial(), SCRIPT[1]);
    await assert.rejects(() => w.compact(imageA, 0), /Quota/, 'attempt 1: announce paid, landing lost');
    const announced = mem.peek().meta.writes;
    await w.compact(imageA, 0);                      // attempt 2: the SAME image LANDS
    assert.strictEqual(mem.peek().meta.writes, announced + 1,
      'the landing re-paid the consumed announce — the disk never moves at writes immobile');
    w.dispose();
    const lease = await (createMemoryLockHost()).acquire(WRITER_LOCK_NAME);
    const adopted = await adoptDbWriter({ store: mem, lease, expectLine: 1, expectDurableRev: 0, expectWrites: announced, expectSnapRev: 0 , expectSnapSeq: mem.peek().snapshot?.seq ?? 0 });
    assert.ok('forked' in adopted, 'a capture taken between announce and landing FORKS — never an « unchanged » erasure');
  });
});

// ── [R44] — la loi (rev, line) ; le seq d'atterrissage du STORE ─────────────────────────────────
describe('[R44] F1 — le rev est GELÉ sur la voie legacy : c\'est la LIGNE qui discrimine l\'octet tardif d\'un mort', () => {
  const i44 = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  const tag = (t) => ({ ...i44(), tag: t });

  test('rev ÉGAL : l\'écriture tardive du writer fencé (ligne N) est REFUSÉE par-dessus celle du successeur (ligne N+1) — M-R44-SNAP-LINE', async () => {
    // Mesuré avant : « landed » — le geste durable de W2 effacé à rev ÉGAL, empreinte 4-axes
    // IMMOBILE, adoption ADOPTE, boot suivant « propre ». Le contrôle R43 (rev qui avance)
    // répondait NON ; celui-ci est le régime PERMANENT du jumeau legacy (bootRev constant).
    const mem = createMemoryDurableStore();
    await mem.writeSnapshot({ rev: 0, state: tag('base'), line: 0 });
    let hold = null; let release = null; let arrivedR = null;
    const arrived = new Promise((r) => { arrivedR = r; });
    const store = { ...mem, writeSnapshot: async (s) => { if (hold) { arrivedR(); await hold; } return mem.writeSnapshot(s); } };
    const locks = createMemoryLockHost();
    const w1 = await openDbWriter({ store, lockHost: locks });   // ligne 1
    await w1.boot(i44);
    hold = new Promise((r) => { release = r; });
    const inflight = w1.compact(tag('IMAGE-DE-W1'), 0).then(() => null, (e) => e);
    await arrived;
    locks.steal(WRITER_LOCK_NAME);
    const w2 = await openDbWriter({ store: mem, lockHost: locks });   // ligne 2
    await w2.boot(i44);
    await w2.compact(tag('GESTE-DURABLE-DE-W2'), 0);             // MÊME rev — la voie legacy
    hold = null; release();
    const err = await inflight;
    assert.ok(err instanceof Error && /regresses/.test(err.message), `refusé à la voix de la loi (reçu : ${err && err.message})`);
    assert.strictEqual(mem.peek().snapshot.state.tag, 'GESTE-DURABLE-DE-W2', 'le geste du successeur est INTACT (avant : effacé à rev égal)');
    // et le MÊME writer re-compacte au même rev : ÉGAL passe sur les deux axes (drain p23)
    await w2.compact(tag('GESTE-2-DE-W2'), 0);
    assert.strictEqual(mem.peek().snapshot.state.tag, 'GESTE-2-DE-W2', 'same-rev same-line atterrit toujours');
    w2.dispose();
  });

  test('le régime permanent : générations successives à rev CONSTANT — la ligne du record avance, le seq du store compte chaque atterrissage', async () => {
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    for (let g = 1; g <= 3; g++) {
      const w = await openDbWriter({ store: mem, lockHost: locks });
      await w.boot(i44);
      await w.compact(tag(`gen-${g}`), 0);           // bootRev constant : le jumeau legacy
      w.dispose();
      assert.strictEqual(mem.peek().snapshot.rev, 0, 'précondition : le rev ne bouge JAMAIS sur cette voie');
      assert.strictEqual(mem.peek().snapshot.line, g, 'la LIGNE du record est celle de l\'écrivain');
      assert.strictEqual(mem.peek().snapshot.seq, g, '[R44] F2 : le seq du STORE compte chaque atterrissage — l\'axe qui bouge quand tous les autres sont gelés');
    }
    // l'écriture tardive d'une VIEILLE génération (ligne 1) sur le disque de la 3e : refusée
    await assert.rejects(() => mem.writeSnapshot({ rev: 0, state: tag('tardif-gen1'), line: 1 }), /regresses/,
      'la ligne 1 ne réécrit jamais par-dessus la ligne 3 — à rev égal, l\'axe LIGNE discrimine');
    assert.strictEqual(mem.peek().snapshot.state.tag, 'gen-3', 'R30 : l\'état lu après le refus');
  });

  test('saturation de l\'axe LIGNE du snapshot : le repli d\'époque [R43] F3 traverse la loi — et le veto normal vit', async () => {
    const mem = createMemoryDurableStore();
    await mem.writeMeta({ line: Number.MAX_SAFE_INTEGER });   // [R48] : la meta D'ABORD (le plafond refuse un record au-dessus d'elle — ordre réaliste)
    await mem.writeSnapshot({ rev: 0, state: tag('epoque-saturee'), line: Number.MAX_SAFE_INTEGER });
    const w = await openDbWriter({ store: mem, lockHost: createMemoryLockHost() });
    assert.strictEqual(w.line(), 1, 'précondition : l\'époque a replié');
    await w.boot(i44);
    await w.compact(tag('espace-neuf'), 0);
    assert.strictEqual(mem.peek().snapshot.state.tag, 'espace-neuf', 'ligne 1 par-dessus 2^53−1 : ADMIS (sinon la brique [R43] revenait par le snapshot)');
    w.dispose();
    // contrôle : sur une époque NORMALE le veto de ligne vit
    await assert.rejects(() => mem.writeSnapshot({ rev: 0, state: tag('mort'), line: 0 }), /regresses/,
      'ligne 0 sur ligne 1 : refusé — le repli n\'a rien ouvert aux morts');
  });
});

describe('[R44] F2 — la fenêtre d\'atterrissage n\'est plus adoptable : le seq du store est compté PAR le disque', () => {
  const i44 = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);

  test('éviction JUSTE APRÈS l\'atterrissage (writes gelé) : l\'adoption capturée avant FOURCHE — M-R44-ADOPT-SEQ', async () => {
    // Mesuré avant : writeMeta d\'atterrissage fauché par le guard (l\'éviction/dispose EST
    // l\'événement qui accorde le lease au lecteur de writes — waitAcquire bloquant du
    // hand-off), empreinte 4-axes IMMOBILE, adoption ADOPTE, promotion = retour à BASE,
    // geste durable effacé, superseded=false. Le seq du store bouge DANS l\'écriture même.
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    let failOnce = true;
    let stealAfterLanding = false;
    const store = {
      ...mem,
      writeSnapshot: async (s) => {
        if (failOnce) { failOnce = false; throw new Error('QuotaExceededError'); }
        const r = await mem.writeSnapshot(s);
        if (stealAfterLanding) { stealAfterLanding = false; locks.steal(WRITER_LOCK_NAME); }
        return r;
      },
    };
    const w = await openDbWriter({ store, lockHost: locks });
    await w.boot(i44);
    const img = { ...i44(), tag: 'GESTE-DURABLE' };
    await assert.rejects(() => w.compact(img, 0), /Quota/, 'annonce payée, atterrissage perdu (quota transitoire)');
    const capture = {
      line: mem.peek().meta.line, durableRev: 0, writes: mem.peek().meta.writes,
      snapRev: 0, snapSeq: mem.peek().snapshot?.seq ?? 0,
    };
    stealAfterLanding = true;                        // la re-tentative atterrit PUIS l\'éviction tombe
    await assert.rejects(() => w.compact(img, 0), FencedError, 'le writeMeta d\'atterrissage est fauché par le guard');
    assert.strictEqual(mem.peek().meta.writes, capture.writes, 'précondition : writes GELÉ (la fenêtre mesurée par R44)');
    assert.strictEqual(mem.peek().snapshot.state.tag, 'GESTE-DURABLE', 'précondition : le disque a BOUGÉ');
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const adopted = await adoptDbWriter({ store: mem, lease, expectLine: capture.line, expectDurableRev: capture.durableRev, expectWrites: capture.writes, expectSnapRev: capture.snapRev, expectSnapSeq: capture.snapSeq });
    assert.ok('forked' in adopted, 'la capture d\'avant la fenêtre FOURCHE (avant : ADOPTE — le geste effacé par la promotion)');
    // contrôle de non-surrejet : la capture FRAÎCHE (seq compris) adopte
    const lease2 = await locks.acquire(WRITER_LOCK_NAME);
    const adopted2 = await adoptDbWriter({ store: mem, lease: lease2, expectLine: capture.line, expectDurableRev: 0, expectWrites: capture.writes, expectSnapRev: 0, expectSnapSeq: mem.peek().snapshot.seq });
    assert.ok('writer' in adopted2, 'le seq frais adopte — l\'axe neuf ne sur-fourche pas');
    adopted2.writer.dispose();
  });

  test('IDB : le seq est assigné DANS la tx (1, 2, …), la loi (rev, line) parle sa voix, un vieux build sans ligne est refusé sur un disque ligné', async () => {
    const { createIdbDurableStore } = await import('./idb-durable-store.ts');
    const { indexedDB, IDBKeyRange } = await import('fake-indexeddb');
    const env = { open: (name, version) => indexedDB.open(name, version), upperBound: (x) => IDBKeyRange.upperBound(x) };
    const store = createIdbDurableStore(env, 'wos-r44-seq');
    // [R46] : un disque RÉALISTE porte une meta ≥ la ligne de son record (l'open bumpe la
    // meta au-dessus de tout ce qu'il domine AVANT tout compact) — sans meta, l'état est
    // la SIGNATURE DE ROT et la loi cède, correctement (couvert par les témoins [R46]).
    await store.writeMeta({ line: 2, writes: 0 });
    await store.writeSnapshot({ rev: 0, state: { tag: 'g1' }, line: 1 });
    assert.strictEqual((await store.readSnapshot()).seq, 1, 'premier atterrissage : seq 1');
    await store.writeSnapshot({ rev: 0, state: { tag: 'g2' }, line: 2 });
    assert.strictEqual((await store.readSnapshot()).seq, 2, 'même rev, ligne qui avance : seq 2 — assigné par le STORE');
    await assert.rejects(() => store.writeSnapshot({ rev: 0, state: { tag: 'tardif' }, line: 1 }), /regresses/,
      'ligne qui recule à rev égal : refusé à la voix de la loi');
    await assert.rejects(() => store.writeSnapshot({ rev: 0, state: { tag: 'vieux-build' } }), /regresses/,
      'un vieux build (sans ligne = 0) ne réécrit pas un disque ligné — dégradation lecteur, classe adjugée R42');
    assert.deepStrictEqual((await store.readSnapshot()).state, { tag: 'g2' }, 'rien n\'a atterri après les refus');
    store.close();
  });
});

// ── [R45] F1 — l'époque servie DOMINE toute ligne que le disque porte ───────────────────────────
describe('[R45] F1 — la loi (rev, line) jugeait DEUX records : meta pourrie sous snapshot ligné = refus silencieux de chaque compact', () => {
  const i45 = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  const tag = (t) => ({ ...i45(), tag: t });

  test('meta POURRIE sur un disque dont le record porte line N : l\'open DOMINE (line N+1), le PREMIER compact atterrit — M-R45-DOMINATION', async () => {
    // Mesuré avant : w.line()=1 (pourri = ABSENT = 0), et CHAQUE compact refusé
    // « line 1 regresses on line 2 » pendant `snapshot.line` rechargements — sur la voie
    // legacy (journal VIDE, drain qui avale l\'échec) : geste PERDU, readOnly=false, zéro
    // signal. L\'invariant du fichier (« une meta illisible ne peut pas bloquer l\'époque
    // neuve qui la répare ») était contredit par la loi posée deux rounds plus tôt.
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    for (let g = 1; g <= 2; g++) {                   // un disque VIVANT : record ligné (line 2)
      const w = await openDbWriter({ store: mem, lockHost: locks });
      await w.boot(i45);
      await w.compact(tag(`gen-${g}`), 0);
      w.dispose();
    }
    assert.strictEqual(mem.peek().snapshot.line, 2, 'précondition : le record porte line 2');
    // la meta POURRIT (l\'état hostile R39/p19) — modélisé en porte de LECTURE : l\'écrire
    // PAR le store est refusé par metaRegresses (la loi fait son travail), mais le disque
    // peut la porter (corruption OS, vieux build) — c\'est ce que l\'open LIT qui compte.
    const rotStore = { ...mem, readMeta: async () => ({ ...(mem.peek().meta ?? {}), line: 1e21, writes: 9 }) };   // leçon 59 : le rot ne ment que sur l'axe TESTÉ (le jeton reste celui du disque — sinon read ≠ stored, un écart que la production ne fabrique pas)
    const w3 = await openDbWriter({ store: rotStore, lockHost: locks });
    assert.strictEqual(w3.line(), 3, 'l\'époque DOMINE le record (max(0, 2)+1) — jamais 1');
    await w3.boot(i45);
    await w3.compact(tag('legit'), 0);               // avant : 4/4 REFUSÉS
    assert.strictEqual(mem.peek().snapshot.state.tag, 'legit', 'le PREMIER compact atterrit — la réparation est immédiate');
    assert.strictEqual(mem.peek().snapshot.line, 3, 'et le record porte l\'époque dominante');
    w3.dispose();
    // CONTRÔLE qui répond NON : meta pourrie sur record NON-ligné (vieux disque) — comportement d\'origine
    const mem2 = createMemoryDurableStore();
    await mem2.writeSnapshot({ rev: 0, state: tag('vieux') });   // sans ligne (= 0)
    const rot2 = { ...mem2, readMeta: async () => ({ ...(mem2.peek().meta ?? {}), line: NaN }) };   // idem : rot sur la LIGNE seule
    const w4 = await openDbWriter({ store: rot2, lockHost: createMemoryLockHost() });
    assert.strictEqual(w4.line(), 1, 'rien à dominer : époque neuve à 1, comme avant');
    await w4.boot(i45);
    await w4.compact(tag('ok'), 0);
    assert.strictEqual(mem2.peek().snapshot.state.tag, 'ok');
    w4.dispose();
  });

  test('repli de saturation avec record EN RETARD (meta MAX, record MAX−1) : la session 1 GUÉRIT — zéro session perdue ([R46] : la loi cède sur la signature de wrap)', async () => {
    // Historique : [R43] F3 briquait À VIE (échappement à exactement 2^53−1) ; [R45] payait
    // UNE session (le repli refusé, le lap suivant dominait par le record) — et R46 a
    // mesuré le SERVICE de cette session : readOnly=false, geste PERDU en silence. Le
    // remède [R46] : après le repli, la meta ({line:1}) est STRICTEMENT sous le record —
    // la signature de wrap — et la loi snapshot CÈDE : le compact de la session 1
    // atterrit, le record se re-aligne, la session 2 reprend la loi normale.
    const MAX = Number.MAX_SAFE_INTEGER;
    const mem = createMemoryDurableStore();
    await mem.writeMeta({ line: MAX });                       // [R48] : la meta d'abord (plafond)
    await mem.writeSnapshot({ rev: 0, state: tag('avant-saturation'), line: MAX - 1 });
    const locks = createMemoryLockHost();
    const w1 = await openDbWriter({ store: mem, lockHost: locks });
    assert.strictEqual(w1.line(), 1, 'session 1 : max(MAX, MAX−1)+1 est irreprésentable ⇒ repli à 1');
    await w1.boot(i45);
    await w1.compact(tag('atterri-s1'), 0);          // [R45] : refusé ; [R46] : la loi cède (meta 1 < record MAX−1)
    assert.strictEqual(mem.peek().snapshot.state.tag, 'atterri-s1', 'session 1 : le geste ATTERRIT — zéro session perdue');
    assert.strictEqual(mem.peek().snapshot.line, 1, 'le record se re-aligne sur l\'époque repliée');
    w1.dispose();
    const w2 = await openDbWriter({ store: mem, lockHost: locks });
    assert.strictEqual(w2.line(), 2, 'session 2 : la loi normale reprend (max(1,1)+1)');
    await w2.boot(i45);
    await w2.compact(tag('gueri'), 0);
    assert.strictEqual(mem.peek().snapshot.state.tag, 'gueri');
    w2.dispose();
  });

  test('bout-en-bout voie legacy (bootLayout réel) : disque ligné + meta pourrie — le geste atteint le disque dès la session 1', async () => {
    // La distillation de p8-C : readOnly=false, flush() résolu, journal vide — le SEUL
    // support du geste est le snapshot que la loi refusait. Ici : il atterrit.
    const { bootLayout } = await import('./boot-layout.ts');
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    for (let g = 1; g <= 3; g++) {                   // record ligné à 3
      const w = await openDbWriter({ store: mem, lockHost: locks });
      await w.boot(i45);
      await w.compact(tag(`gen-${g}`), 0);
      w.dispose();
    }
    // le rot ne porte que sur la LIGNE — mentir aussi sur writes ferait refuser le bump
    // d\'open par l\'AXE WRITES (mesuré : dégradation lecteur — la loi R42 fait son travail)
    const rotLegacy = { ...mem, readMeta: async () => ({ ...(mem.peek().meta ?? {}), line: '5', writes: mem.peek().meta?.writes ?? 0 }) };   // leçon 59 : rot sur la LIGNE seule (le jeton reste celui du disque)
    const seqAvant = mem.peek().snapshot.seq;
    const b = await bootLayout({ store: rotLegacy, lockHost: locks, migrate: i45 });
    assert.strictEqual(b.readOnly, false, 'précondition : la session se croit écrivable');
    b.model.dispatch({ kind: 'float-pane', paneId: 'pane:r45', rect: { x: 1, y: 2, w: 30, h: 30 }, z: 1, pinned: false, paneRecord: { type: 'watch', contentRef: 'ref:w', linkGroup: null, alwaysSolid: false }, index: null, scope: paneScope('pane:r45') });
    await b.flush();
    assert.ok(mem.peek().snapshot.seq > seqAvant, 'le geste a ATTEINT le disque (seq avancé) — avant : perdu, zéro signal');
    const floats = JSON.stringify(mem.peek().snapshot.state);
    assert.ok(floats.includes('pane:r45'), 'et le snapshot PORTE le geste');
    b.dispose();
  });
});

describe('S4-3 seal p28 — the injective print is pinned by ORDER, not by count', () => {
  const i28 = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  const withX28 = (x) => {
    const s = i28();
    const ws = s.workspaces[0];
    return { ...s, workspaces: [{ ...ws, layout: { ...ws.layout, floats: [{ id: 'pane:f', x, y: 0, w: 10, h: 10, z: 1, pinned: false }] } }] };
  };
  for (const [label, xa, xb] of [['NaN vs Infinity', NaN, Infinity], ['-0 vs 0 (passes the WIRE door — an ordinary move-float)', -0, 0]]) {
    test(`p28 MED (${label}): a DIFFERENT image under a pending bump goes ANNOUNCE-first — since p25 the landing makes writes move even print-blind, only the ORDER discriminates`, async () => {
      const mem = createMemoryDurableStore();
      let failNext = false;
      const ops = [];
      const store = Object.create(mem);
      store.writeSnapshot = async (s) => { if (failNext) throw new Error('QuotaExceededError'); ops.push('snap'); return mem.writeSnapshot(s); };
      store.writeMeta = async (m) => { ops.push('meta'); return mem.writeMeta(m); };
      const w = await openDbWriter({ store, lockHost: createMemoryLockHost() });
      await w.boot(i28);
      const A = withX28(xa); const B = withX28(xb);
      assert.strictEqual(JSON.stringify(A), JSON.stringify(B), 'precondition: same RAW JSON print');
      failNext = true;
      await assert.rejects(() => w.compact(A, 0), /Quota/, 'image A lost — announce pending');
      failNext = false;
      ops.length = 0;
      await w.compact(B, 0);                         // the DIFFERENT image lands
      const iMeta = ops.indexOf('meta'); const iSnap = ops.indexOf('snap');
      assert.ok(iMeta !== -1 && iMeta < iSnap,
        'ANNOUNCE before the byte — losing a print branch flips this to landing-AFTER (the fail-DANGEROUS window: a capture between byte and bump adopts « unchanged » and the promotion erases)');
      w.dispose();
    });
  }
});

describe('S4-3 seal p28 — the post-writeMeta closure of openDbWriter is witnessed', () => {
  test('p28 LOW: stolen DURING an ACCEPTED writeMeta ⇒ openDbWriter returns null and the default boot degrades to READER (never a fenced liar that rejects the boot)', async () => {
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    // [SEAM] fixture only — the open's epoch bump moved from `writeMeta` to the store's
    // atomic `acquireEpoch`, so that is where the theft now lands MID-write. The law under
    // test is untouched: an ACCEPTED write + a mid-flight steal must still degrade to READER.
    const store = Object.create(mem);
    store.acquireEpoch = async (b) => {
      locks.steal(WRITER_LOCK_NAME);                 // the theft lands MID-write…
      await new Promise((r) => setImmediate(r));     // …and the lost-notification settles before the write returns
      return mem.acquireEpoch(b);                    // the write itself SUCCEEDS (no regression — accepted)
    };
    const w = await openDbWriter({ store, lockHost: locks });
    assert.strictEqual(w, null, 'the loser\'s contract is READER, never a fenced writer whose boot() throws');
  });
});

// ── [R46] — UN juge de saturation pour les DEUX records ; l'adoption fourche sous domination ──
describe('[R46] F1 — epochSaturated : le repli est admis quand N\'IMPORTE LEQUEL des deux records touche 2^53−1', () => {
  const i46 = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  const tag = (t) => ({ ...i46(), tag: t });
  const MAX = Number.MAX_SAFE_INTEGER;

  test('record MAX + meta BASSE (le rollback relaxed modélisé en VÉRITÉ de store) : l\'open sert, le compact atterrit, la session 2 avance — M-R46-EPOCH-SAT', async () => {
    // Mesuré avant : openDbWriter JETTE à chaque boot (« {line:1} regresses on {line:5} » —
    // l'open émettait un repli que SA PROPRE loi meta refusait : l'échappement mono-record
    // ne voyait pas le snapshot saturé), meta immobile, lock relâché — brique. Le rollback
    // se modélise en RE-CONSTRUISANT l'état du store (la loi interne lit SA vérité — un
    // wrapper de lecture ne la trompe pas : leçon de fixture R46).
    const mem = createMemoryDurableStore();
    await mem.writeMeta({ line: MAX, writes: 3 });            // [R48] : construction ÉTAGÉE légale
    await mem.writeSnapshot({ rev: 0, state: tag('era-MAX'), line: MAX });   // la vérité du store
    await mem.writeMeta({ line: 5, writes: 3 });              // le rollback : admis (époque saturée)
    const locks = createMemoryLockHost();
    const w1 = await openDbWriter({ store: mem, lockHost: locks });
    assert.strictEqual(w1.line(), 1, 'le repli est ADMIS par la loi meta (epochSaturated voit le record MAX)');
    await w1.boot(i46);
    await w1.compact(tag('s1'), 0);
    assert.strictEqual(mem.peek().snapshot.line, 1, 'le compact atterrit (signature de wrap) — le record se re-aligne');
    w1.dispose();
    const w2 = await openDbWriter({ store: mem, lockHost: locks });
    assert.strictEqual(w2.line(), 2, 'session 2 : la loi normale reprend — AUCUNE réutilisation après un compact');
    w2.dispose();
    // CONTRÔLE qui répond NON : record 7 (pas saturé) + meta lue 5 ⇒ pas de repli, domination
    // normale. [R48] : {meta 5 < record 7} n'est PAS constructible par le store (le plafond) —
    // c'est un état de CORRUPTION : modélisé en porte de LECTURE (leçon 57/59).
    const mem2 = createMemoryDurableStore();
    await mem2.writeMeta({ line: 7, writes: 0 });
    await mem2.writeSnapshot({ rev: 0, state: tag('x'), line: 7 });
    const rot2 = { ...mem2, readMeta: async () => ({ ...(mem2.peek().meta ?? {}), line: 5, writes: 0 }) };   // idem
    const w3 = await openDbWriter({ store: rot2, lockHost: createMemoryLockHost() });
    assert.strictEqual(w3.line(), 8, 'contrôle : max(5,7)+1 — l\'échappement ne s\'ouvre qu\'à la saturation');
    w3.dispose();
  });

  test('le veto des époques NORMALES vit toujours : un mort à ligne basse reste refusé quand meta ≥ record', async () => {
    const mem = createMemoryDurableStore();
    await mem.writeMeta({ line: 3, writes: 0 });     // un disque réaliste : la meta domine
    await mem.writeSnapshot({ rev: 0, state: tag('g3'), line: 3 });
    await assert.rejects(() => mem.writeSnapshot({ rev: 0, state: tag('mort'), line: 1 }), /regresses/,
      'ligne 1 sur record 3 sous meta 3 : REFUSÉ — la signature de wrap (meta < record) n\'est pas là');
    await assert.rejects(() => mem.writeMeta({ line: 1, writes: 0 }), /regresses/,
      'et la loi meta refuse pareil — epochSaturated ne s\'ouvre pas sous 2^53−1');
  });

  test('IDB : les deux tx lisent le record jumeau — repli admis (meta basse + record MAX) et signature de wrap, mêmes voix', async () => {
    const { createIdbDurableStore } = await import('./idb-durable-store.ts');
    const { indexedDB, IDBKeyRange } = await import('fake-indexeddb');
    const env = { open: (name, version) => indexedDB.open(name, version), upperBound: (x) => IDBKeyRange.upperBound(x) };
    const store = createIdbDurableStore(env, 'wos-r46-bistore');
    await store.writeMeta({ line: MAX, writes: 3 });          // [R48] : étagé (plafond)
    await store.writeSnapshot({ rev: 0, state: { t: 'era-MAX' }, line: MAX });
    await store.writeMeta({ line: 5, writes: 3 });            // le rollback : admis (saturé)
    await store.writeMeta({ line: 1, writes: 3 });   // le repli — admis PAR la tx bi-store (avant : abort « regresses »)
    assert.deepStrictEqual(await store.readMeta(), { line: 1, writes: 3 }, 'le repli a atterri');
    await store.writeSnapshot({ rev: 0, state: { t: 's1' }, line: 1 });   // la signature de wrap (meta 1 < record MAX)
    assert.strictEqual((await store.readSnapshot()).line, 1, 'le compact du repli atterrit — re-alignement');
    await assert.rejects(() => store.writeSnapshot({ rev: 0, state: { t: 'mort' }, line: 0 }), /regresses/,
      'et le veto normal re-armé (meta 1 ≥ record 1) parle toujours sa voix');
    store.close();
  });
});

describe('[R46] F2 — l\'adoption ne domine pas : elle FOURCHE quand le record domine sa ligne', () => {
  const i46 = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);

  test('meta POURRIE (lue 0) sous record ligné 7 : l\'adoption FOURCHE, le respawn (open) domine et guérit — M-R46-ADOPT-SNAPLINE', async () => {
    // Mesuré avant : adoption servie ligne 0, 4/4 compacts refusés, seq immobile, geste
    // PERDU, fenced=false — et l\'adoption ne bumpe jamais : aucune convergence. Fourcher
    // est cohérent avec p27 (« burning revs is only legal on a fresh line »).
    const mem = createMemoryDurableStore();
    await mem.writeMeta({ line: 7, writes: 0 });     // [R48] : le disque réel {7,7} — le ROT est en porte de LECTURE
    await mem.writeSnapshot({ rev: 2, state: { ...i46(), tag: 'lined' }, line: 7 });
    const rotStore = { ...mem, readMeta: async () => ({ ...(mem.peek().meta ?? {}), line: '51' }) };   // idem
    const locks = createMemoryLockHost();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const r = await adoptDbWriter({ store: rotStore, lease, expectLine: 0, expectDurableRev: 2, expectWrites: 0, expectSnapRev: 2, expectSnapSeq: 1 });
    assert.ok('forked' in r, 'le record (7) domine la ligne servie (0) : FOURCHE — jamais un writer qui perd tout en silence');
    const w = await openDbWriter({ store: rotStore, lockHost: locks });   // le respawn (même rot en lecture)
    assert.strictEqual(w.line(), 8, 'le jumeau open DOMINE : max(0, 7)+1');
    await w.boot(i46);
    await w.compact({ ...i46(), tag: 'heal' }, 2);
    assert.strictEqual(mem.peek().snapshot.line, 8, 'et compacte — la convergence que l\'adoption n\'avait pas');
    w.dispose();
    // CONTRÔLE de non-surrejet : meta saine ≥ record ⇒ l\'adoption adopte comme avant
    const mem2 = createMemoryDurableStore();
    await mem2.writeMeta({ line: 9, writes: 0 });
    await mem2.writeSnapshot({ rev: 2, state: { ...i46(), tag: 'ok' }, line: 7 });
    const lease2 = await (createMemoryLockHost()).acquire(WRITER_LOCK_NAME);
    const r2 = await adoptDbWriter({ store: mem2, lease: lease2, expectLine: 9, expectDurableRev: 2, expectWrites: 0, expectSnapRev: 2, expectSnapSeq: 1 });
    assert.ok('writer' in r2, 'contrôle : la ligne servie (9) domine le record (7) — adoption normale');
    r2.writer.dispose();
  });
});

describe('S4-3 seal p31 — the repair snapshot carries the EPOCH', () => {
  test('p31 MED: repairing a torn tail over a LINED snapshot converges — without the line term the (rev, LINE) law vetoes every repair: writer fenced at boot, non-convergent disk, the whole origin bricked for life', async () => {
    const store = createMemoryDurableStore();
    await store.writeMeta({ line: 3, writes: 2 });
    await store.writeSnapshot({ rev: 5, state: initial(), line: 3 });   // a [R44] build compacted once — the snapshot is LINED
    const store2 = Object.create(store);
    store2.readLog = async () => [...(await store.readLog()), { rev: 6, cmd: SCRIPT[0] }, { rev: 8, cmd: SCRIPT[1] }];   // torn tail: hole at 7 (planted raw — append doors refuse gaps)
    const w = await openDbWriter({ store: store2, lockHost: createMemoryLockHost() });
    const b = await w.boot(initial);
    assert.strictEqual(w.fenced(), false, 'the repair WROTE — its snapshot dominates the lined one (epoch carried)');
    assert.strictEqual(b.dropped.length, 1, 'the torn rev 8 burned');
    assert.strictEqual(store.peek().snapshot.rev, 8, 'repair landed at maxSeen');
    assert.ok((store.peek().snapshot.line ?? 0) >= 3, 'the repair snapshot CARRIES the epoch — never a bare {rev, state} the store law refuses');
    await w.persist({ kind: 'float-pane', paneId: 'pane:p31', rect: { x: 1, y: 1, w: 100, h: 80 }, z: 1, pinned: false, paneRecord: REC(), index: null, scope: paneScope('pane:p31') }, 9);
    assert.strictEqual(w.lastDurableRev(), 9, 'the writer LIVES — gestures land');
    w.dispose();
    const w2 = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    const b2 = await w2.boot(initial);
    assert.strictEqual(b2.dropped.length, 0, 'CONVERGED — the next boot sees a clean disk (unfixed: dropped>0 at EVERY reboot forever)');
    w2.dispose();
  });
});

// ── [R47] — le PLAFOND de ligne ; le ré-alignement du repli ; la parité d'instant de jugement ──
describe('[R47] F1 — un snapshot au-dessus de la meta n\'a aucun producteur légitime ; le repli ré-aligne le record', () => {
  const i47 = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  const MAX = Number.MAX_SAFE_INTEGER;

  test('le chemin PRODUCTEUR du poison : franchissement légal + octet tardif — REFUSÉ par le plafond, l\'époque avance — M-R47-CEILING', async () => {
    // Mesuré avant : l'octet de compaction déjà émis d'un writer ligne-MAX atterrissait
    // tard ({rev ÉGAL, line: 2^53−1}) — la loi n'avait AUCUN plafond — et le disque était
    // empoisonné À VIE ([1,1,1,1,1,1], promotion S3ter morte, fourche à chaque hand-off).
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    await mem.writeMeta({ line: MAX - 1, writes: 0 });          // la veille du franchissement
    const wX = await openDbWriter({ store: mem, lockHost: locks });
    assert.strictEqual(wX.line(), MAX, 'précondition : le franchissement est LÉGAL ([R43] F3)');
    await wX.boot(i47);
    wX.dispose();                                               // il meurt sans compacter…
    const w1 = await openDbWriter({ store: mem, lockHost: locks });   // le repli guérit
    assert.strictEqual(w1.line(), 1, 'repli d\'époque');
    await w1.boot(i47);
    await w1.compact({ ...i47(), tag: 'sain' }, 0);
    w1.dispose();
    // …et SON octet tardif (la fenêtre R42 F4 : déjà émis) atterrit MAINTENANT :
    await assert.rejects(() => mem.writeSnapshot({ rev: 0, state: { ...i47(), tag: 'POISON' }, line: MAX }), /exceeds the meta line/,
      'PLAFOND : line MAX > meta courante — refusé À SA VOIX ([SPEC-ATK F6] : le plafond ne parle plus « regresses on rev undefined »)');
    assert.strictEqual(mem.peek().snapshot.state.tag, 'sain', 'R30 : le disque est intact');
    const w2 = await openDbWriter({ store: mem, lockHost: locks });
    assert.strictEqual(w2.line(), 2, 'et l\'époque AVANCE — jamais [1,1,1,…]');
    w2.dispose();
  });

  test('le repli RÉ-ALIGNE le record dans le même geste : [1,2,3,…] SANS aucun compact — M-R47-RESTAMP', async () => {
    // Mesuré avant : le témoin R46 compactait en session 1 et ratait ce chemin — sans
    // compact, epochSaturated restait vrai et chaque open re-servait la ligne 1
    // ([1,1,1,1,1,1] : la RÉUTILISATION d'époque que s3bis-p3 ferme, dite payée par R46).
    const mem = createMemoryDurableStore();
    await mem.writeMeta({ line: MAX, writes: 0 });
    await mem.writeSnapshot({ rev: 0, state: { ...i47(), tag: 'era-MAX' }, line: MAX });   // 1er record : légal
    const locks = createMemoryLockHost();
    const served = [];
    for (let s = 0; s < 3; s++) {
      const w = await openDbWriter({ store: mem, lockHost: locks });
      served.push(w.line());
      await w.boot(i47);
      w.dispose();                                   // AUCUN compact — le chemin qui restait ouvert
    }
    assert.deepStrictEqual(served, [1, 2, 3], 'le ré-alignement au repli tue la réutilisation (avant : [1,1,1])');
    assert.strictEqual(mem.peek().snapshot.line, 1, 'le record a été ré-aligné par l\'open (état et rev conservés)');
    assert.strictEqual(mem.peek().snapshot.state.tag, 'era-MAX', 'l\'ÉTAT n\'est jamais touché — seule la ligne');
  });

  test('un record à rev POURRI n\'est PAS ré-estampillé (la réparation de boot le réécrira) — et le repli sert quand même', async () => {
    const mem = createMemoryDurableStore();
    await mem.writeMeta({ line: MAX, writes: 0 });
    await mem.writeSnapshot({ rev: 3.5, state: { t: 'rot' }, line: MAX });   // rev pourri, 1er record
    const w = await openDbWriter({ store: mem, lockHost: createMemoryLockHost() });
    assert.strictEqual(w.line(), 1, 'le repli sert');
    assert.strictEqual(mem.peek().snapshot.rev, 3.5, 'le record pourri est laissé à la réparation');
    w.dispose();
  });
});

describe('[R47] F2 — le miroir mémoire juge à l\'ENTRÉE (la portée IDB) : une seule voix sous interleaving', () => {
  const i47 = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);

  test('l\'octet du mort ÉMIS avant le repli de meta est jugé contre la meta de SON émission — refusé (M-R47-ENTRY-CAPTURE)', async () => {
    // Mesuré avant : émis (parqué au gate) sous meta 101, jugé À L'ATTERRISSAGE sous la
    // meta repliée {1} — la signature de wrap l'admettait : le miroir acceptait l'érasure
    // que la plateforme refuse (portée [SNAP,META] prise à la CRÉATION de la tx).
    const MAX = Number.MAX_SAFE_INTEGER;
    const mem = createMemoryDurableStore();
    await mem.writeMeta({ line: MAX, writes: 0 });
    await mem.writeSnapshot({ rev: 0, state: { ...i47(), tag: 'base' }, line: MAX });
    const gate = mem.gate();
    // l'octet du mort porte la ligne 1 : au jugement-ATTERRISSAGE (le bug), la meta
    // repliée {1} fait céder la signature de wrap (1 < MAX, metaLine 1 < record MAX) ET
    // passe le plafond (1 ≤ 1) — ACCEPTÉ ; au jugement-ENTRÉE (la portée IDB), la meta de
    // l'émission est MAX ≥ record : loi ACTIVE — REFUSÉ. C'est l'octet qui DISCRIMINE
    // (un octet à ligne 50 serait refusé par le plafond dans les deux mondes).
    const inflight = mem.writeSnapshot({ rev: 0, state: { ...i47(), tag: 'MORT' }, line: 1 }).then(() => 'accepté', (e) => `refusé:${/regresses/.test(e.message)}`);
    await mem.writeMeta({ line: 1, writes: 0 });     // le repli (admis : époque saturée) atterrit PENDANT que l'octet est en vol
    gate.open();
    assert.strictEqual(await inflight, 'refusé:true', 'jugé contre la meta de l\'ÉMISSION — une voix avec IDB');
    assert.strictEqual(mem.peek().snapshot.state.tag, 'base', 'le disque est intact');
  });
});

describe('S4-3 seal p35 — logSize is seeded from the REAL journal at boot', () => {
  test('p35 LOW: booting over a non-empty journal seeds logSizeSinceSnapshot with the TAIL — an undercount never crosses the compaction threshold (unbounded journal, fold cost growing forever)', async () => {
    const store = createMemoryDurableStore();
    await store.appendLog({ rev: 1, cmd: SCRIPT[0] });
    await store.appendLog({ rev: 2, cmd: SCRIPT[1] });
    const w = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    await w.boot(initial);
    assert.strictEqual(w.logSizeSinceSnapshot(), 2, 'the seed IS the tail — zero-seeded, twelve 10-gesture sessions measured a journal growing 10→120 with the threshold never crossed');
    await w.persist(SCRIPT[2], 3);
    assert.strictEqual(w.logSizeSinceSnapshot(), 3, 'and it accumulates from there');
    await w.compact(liveFold(3), 3);
    assert.strictEqual(w.logSizeSinceSnapshot(), 0, 'compaction resets it');
    w.dispose();
  });
});

// ── [R48] — le jugement DOUBLE ; le record pourri ne témoigne pas ; le plafond au premier record ──
describe('[R48] F2 — le jugement est DOUBLE (entrée ET atterrissage) : la loi fondatrice R43-F1 revit', () => {
  const i48 = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  const tag = (t) => ({ ...i48(), tag: t });

  test('JOUR 1, disque vierge : la 1re compaction parquée d\'un mort n\'efface plus les gestes du successeur — M-R48-DUAL-PAIR', async () => {
    // Mesuré avant : prevAtEntry === null GELÉ ⇒ l'octet de A atterrissait par-dessus le
    // record complet de B sans qu'AUCUN axe ne soit consulté — 3 gestes durables (rev
    // 3,4,5) effacés, boot « propre » à rev 2, sur le chemin NOMINAL du hand-off.
    // [SPEC-ATK F4] le park vit DANS le store (gate — l'instrument que la leçon 65 exige) :
    // l'ENTRÉE de l'octet du mort se prend à l'ÉMISSION (paire {prev:null, meta ligne 1} —
    // elle PASSE, le disque était vierge) et seul l'ATTERRISSAGE le refuse. Ce témoin
    // discrimine donc le mutant « atLanding neutralisé » — ce que la version parkSnap
    // (park au niveau WRAPPER) ne pouvait STRUCTURELLEMENT pas : l'entrée s'y prenait au
    // release, confondue avec l'atterrissage (INV-9.5 ; mesuré par l'attaque de spec,
    // sonde p6 : toutes ses assertions restaient vertes sous le mutant).
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const wA = await openDbWriter({ store: mem, lockHost: locks });
    await wA.boot(i48);
    await wA.persist({ kind: 'noop' }, 1); await wA.persist({ kind: 'noop' }, 2);
    const g1 = mem.gate();                           // le retard DANS le store
    const inflight = wA.compact(tag('A'), 2).then(() => null, (e) => e);
    await new Promise((r) => setImmediate(r));       // l'octet de A est ÉMIS (entrée capturée sur le disque VIERGE), parqué dans g1
    locks.steal(WRITER_LOCK_NAME);
    const g2 = mem.gate(); g2.open();                // referme la porte : B écrit sans retard, A reste parqué dans g1
    const wB = await openDbWriter({ store: mem, lockHost: locks });
    await wB.boot(i48);
    await wB.persist({ kind: 'noop' }, 3); await wB.persist({ kind: 'noop' }, 4); await wB.persist({ kind: 'noop' }, 5);
    await wB.compact(tag('GESTES-DE-B'), 5);         // record {rev:5, line:2}, journal tronqué
    g1.open();                                       // l'octet du mort atterrit MAINTENANT
    const err = await inflight;
    assert.ok(err instanceof Error && /regresses|mismatches/.test(err.message),
      `l'octet de A est REFUSÉ — le jugement à l'ATTERRISSAGE voit le record de B (reçu : ${err && err.message})`);
    assert.ok(/atterrissage/.test(err.message),
      '[R48] F4 + [SPEC-ATK F4] : la paire d\'ATTERRISSAGE refuse (l\'entrée du jour 1 était vierge et PASSE) — le sens que parkSnap ne discriminait pas');
    assert.strictEqual(mem.peek().snapshot.rev, 5, 'les 3 gestes durables de B SURVIVENT (avant : rev 2, effacés)');
    wB.dispose();
    const wC = await openDbWriter({ store: mem, lockHost: locks });
    const b = await wC.boot(i48);
    assert.strictEqual(b.rev, 5, 'le boot suivant sert le successeur');
    wC.dispose();
  });

  test('le sens ENTRÉE vit toujours : l\'octet du mort jugé contre la meta de son émission (le témoin R47 re-court)', async () => {
    const MAX = Number.MAX_SAFE_INTEGER;
    const mem = createMemoryDurableStore();
    await mem.writeMeta({ line: MAX, writes: 0 });
    await mem.writeSnapshot({ rev: 0, state: tag('base'), line: MAX });
    const gate = mem.gate();
    const inflight = mem.writeSnapshot({ rev: 0, state: tag('MORT'), line: 1 }).then(() => 'accepté', (e) => `refusé:${/entrée/.test(e.message)}`);
    await mem.writeMeta({ line: 1, writes: 0 });
    gate.open();
    assert.strictEqual(await inflight, 'refusé:true', 'la paire d\'ENTRÉE refuse — et le message la nomme');
  });
});

describe('[R48] F1+F3 — un record à rev POURRI ne témoigne sur AUCUN axe ; le plafond tire dès le PREMIER record', () => {
  const i48 = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  const MAX = Number.MAX_SAFE_INTEGER;

  test('record {rev pourri, line MAX} : les lignes AVANCENT (le record absent ne gèle plus la saturation) — M-R48-ROT-TESTIFIES', async () => {
    // Mesuré avant : [1,1,1,1,1,1] à vie — le ré-alignement gardé par isDurableRev(rev),
    // la réparation par dropped>0 (journal VIDE sur la voie legacy) : aucun ne tirait, et
    // l'adoption fourchait 3/3 sur un disque IMMOBILE (S3ter morte). Le commentaire
    // « la réparation le réécrira » était FAUX sur le chemin par défaut.
    const mem = createMemoryDurableStore();
    await mem.writeMeta({ line: MAX, writes: 0 });
    await mem.writeSnapshot({ rev: 3.5, state: { t: 'rot' }, line: MAX });   // 1er record : plafond MAX ≤ meta MAX
    const locks = createMemoryLockHost();
    const served = [];
    for (let s = 0; s < 3; s++) {
      const w = await openDbWriter({ store: mem, lockHost: locks });
      served.push(w.line());
      await w.boot(i48);
      w.dispose();
    }
    assert.deepStrictEqual(served, [1, 2, 3], 'le record pourri ne pilote NI la domination NI le repli (avant : [1,1,1])');
    // les scènes DISCRIMINANTES sont sous meta BASSE (sous meta saturée, la meta domine
    // dans les deux mondes — mesuré : deux mutants survivaient au [1,2,3] seul) :
    const mem2 = createMemoryDurableStore();
    await mem2.writeMeta({ line: MAX, writes: 0 });                          // construction ÉTAGÉE :
    await mem2.writeSnapshot({ rev: 3.5, state: { t: 'rot' }, line: MAX }); // rot-record ligne MAX (plafond : MAX ≤ MAX)
    await mem2.writeMeta({ line: 5, writes: 0 });                           // rollback admis (meta MAX saturée)
    // (a) la LOI : le rot-record (ligne MAX, rev pourri) ne rend pas l'époque saturée —
    // un writeMeta qui recule sous meta 5 est refusé (le mutant qui fait re-témoigner le
    // rot verrait MAX ⇒ saturé ⇒ admettrait le recul)
    await assert.rejects(() => mem2.writeMeta({ line: 1, writes: 0 }), /regresses/,
      'M-R48-ROT-TESTIFIES : le rot ne sature pas l\'époque — le recul de meta reste refusé');
    // (b) la DOMINATION : l\'open ignore la ligne du rot-record — il sert metaLine+1, jamais le repli
    const rot5 = { ...mem2, readSnapshot: async () => ({ rev: 3.5, state: { t: 'rot' }, line: Number.MAX_SAFE_INTEGER }) };
    const w6 = await openDbWriter({ store: rot5, lockHost: createMemoryLockHost() });
    assert.strictEqual(w6.line(), 6, 'M-R48-ROT-DOMINATES : max(5, rot-ignoré)+1 = 6 — jamais un repli piloté par un record non fiable');
    await w6.boot(i48);
    w6.dispose();
  });

  test('le plafond tire au PREMIER record : le poison post-guérison-sans-compact est refusé — M-R48-CEILING-NULL', async () => {
    // Mesuré avant : après le repli SANS compact, record === null ⇒ l'octet {line: MAX}
    // échappait au plafond (if prev === null return false AVANT le plafond) et la ligne 1
    // était servie DEUX fois.
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    await mem.writeMeta({ line: MAX - 1, writes: 0 });
    const wX = await openDbWriter({ store: mem, lockHost: locks });   // franchit (MAX)
    await wX.boot(i48); wX.dispose();
    const w1 = await openDbWriter({ store: mem, lockHost: locks });   // replie (1) — record reste null
    assert.strictEqual(w1.line(), 1);
    await w1.boot(i48); w1.dispose();                // AUCUN compact : le chemin pauvre
    await assert.rejects(() => mem.writeSnapshot({ rev: 0, state: { t: 'POISON' }, line: MAX }), /exceeds the meta line/,
      'PLAFOND sur prev===null : MAX > meta(1) — refusé à SA voix, sans record fantôme ([SPEC-ATK F6])');
    const w2 = await openDbWriter({ store: mem, lockHost: locks });
    assert.strictEqual(w2.line(), 2, 'l\'époque avance');
    w2.dispose();
  });

  test('cohérence pipelinée [R48] F4 : deux écritures en vol jugées chacune contre les DEUX paires', async () => {
    // Mesuré avant : O1{rev 9} puis O2{rev 3} tous deux acceptés (rev 9 → 3 sans axe
    // consulté — le juge gelé à l'entrée, la mutation sur le vivant).
    const mem = createMemoryDurableStore();
    await mem.writeMeta({ line: 1, writes: 0 });
    const gate = mem.gate();
    const o1 = mem.writeSnapshot({ rev: 9, state: { t: 'o1' }, line: 1 }).then(() => 'ok', (e) => 'refusé');
    const o2 = mem.writeSnapshot({ rev: 3, state: { t: 'o2' }, line: 1 }).then(() => 'ok', (e) => `refusé:${/atterrissage/.test(e.message)}`);
    gate.open();
    assert.strictEqual(await o1, 'ok', 'O1 atterrit');
    assert.strictEqual(await o2, 'refusé:true', 'O2 (rev 3 < 9) refusé à l\'ATTERRISSAGE — jamais un rev qui recule sans axe consulté');
    assert.strictEqual(mem.peek().snapshot.rev, 9, 'le disque porte O1');
  });
});

// ── [SPEC-ATK] — la passe d'attaque de la spec §13bis (les trous que le texte a débusqués) ────
describe('[SPEC-ATK F1] l\'axe SEQ — le CAS d\'atterrissage ferme le same-rev/same-line', () => {
  const iF1 = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);

  test('successeur ADOPTÉ sur la voie legacy : l\'octet parqué du mort est REFUSÉ (axe seq) et les gestes survivent — M-SPEC-CAS-SEQ', async () => {
    // Mesuré avant (sonde p1 de l'attaque de spec) : rev GELÉ (voie legacy — l'adopté ne
    // possède QUE durableMax=0 comme rev de compaction) ∧ ligne GARDÉE (le contrat même de
    // l'adoption, INV-8.14) ⇒ AUCUN axe ne discriminait : l'octet parqué du mort
    // atterrissait {rev:0, line:1} par-dessus le compact de l'adopté — état final ≡ B (le
    // mort), 2 gestes durables effacés, boot suivant dropped=0 (« boot propre ») : R43-F1
    // par la 3e porte (leçon 66 : l'INTERSECTION des deux aveuglements était le trou).
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w1 = await openDbWriter({ store, lockHost: locks });
    await w1.boot(iF1);
    await w1.compact(liveFold(1), 0);                // {rev:0, line:1, seq:1}
    const B = liveFold(2);                           // l'image du MORT
    const g1 = store.gate();
    const parked = w1.compact(B, 0).then(() => 'resolved', (e) => e);
    await new Promise((r) => setImmediate(r));       // émis : bump atterri, octet parqué dans g1
    locks.steal(WRITER_LOCK_NAME);
    await new Promise((r) => setImmediate(r));
    const m = await store.readMeta(); const s = await store.readSnapshot();
    const g2 = store.gate(); g2.open();              // referme : le successeur écrit sans retard
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    assert.ok(lease, 'le lease est libre après le steal');
    const r = await adoptDbWriter({ store, lease, expectLine: m.line, expectDurableRev: 0, expectWrites: m.writes ?? 0, expectSnapRev: s.rev, expectSnapSeq: s.seq ?? 0 });
    assert.ok('writer' in r, 'l\'adoption est LÉGITIME — les 5 axes sont immobiles, l\'octet n\'a pas encore atterri');
    const w2 = r.writer;
    const C = liveFold(4);                           // B + 2 gestes durables du successeur
    await w2.compact(C, 0);                          // rev 0 : le SEUL rev que l'adopté possède
    g1.open();                                       // l'octet du mort atterrit MAINTENANT
    const err = await parked;
    // [FENCE] RE-ADJUGÉ : l'adoption est une PRISE DE RÔLE, donc elle a pris un jeton
    // NEUF — l'octet du mort porte celui d'avant et meurt sur la loi de clôture, AVANT
    // que l'axe seq (ou le plafond, ou la ligne) n'ait à trancher. Propriété plus forte
    // que celle payée par SPEC-ATK F1 : le refus ne dépend plus d'un état du disque
    // (attente, ligne, rev) mais de l'IDENTITÉ de l'émetteur.
    assert.ok(err instanceof Error && /regresses on the current fence/.test(err.message),
      `l'octet du mort est REFUSÉ par LE JETON (reçu : ${err && err.message})`);
    assert.deepStrictEqual(store.peek().snapshot.state, C, 'les gestes durables de l\'ADOPTÉ survivent (avant : état ≡ B — effacés)');
    w2.dispose();
    const w3 = await openDbWriter({ store, lockHost: locks });
    const boot = await w3.boot(iF1);
    assert.deepStrictEqual(boot.state, C, 'le boot suivant sert le successeur');
    w3.dispose();
  });

  test('CONTRÔLE : le compteur d\'attente SUIT chaque atterrissage — compactions successives et re-tentative p23 restent LÉGALES', async () => {
    const { store, writer } = await harness();
    await writer.boot(initial);
    await writer.compact(liveFold(1), 0);
    await writer.compact(liveFold(2), 0);            // même rev (voie legacy) : le CAS ne refuse jamais son PROPRE writer
    assert.strictEqual(store.peek().snapshot.seq, 2, 'deux atterrissages comptés');
    const gate = store.gate();
    const failed = writer.compact(liveFold(3), 0).then(() => 'ok', () => 'échec');
    await new Promise((r) => setImmediate(r));       // l'octet doit ATTEINDRE le gate avant le drop
    gate.drop();
    assert.strictEqual(await failed, 'échec', 'échec transitoire (le drain p23)');
    await writer.compact(liveFold(3), 0);            // la re-tentative re-porte la MÊME attente : l'octet n'avait pas atterri
    assert.strictEqual(store.peek().snapshot.seq, 3, 'la re-tentative atterrit — l\'attente re-portée était la bonne');
    writer.dispose();
  });

  test('IDB : le CAS parle la MÊME voix dans la transaction', async () => {
    const { createIdbDurableStore } = await import('./idb-durable-store.ts');
    const { indexedDB, IDBKeyRange } = await import('fake-indexeddb');
    const env = { open: (n, v) => indexedDB.open(n, v), upperBound: (x) => IDBKeyRange.upperBound(x) };
    const store = createIdbDurableStore(env, 'wos-spec-cas-seq');
    await store.writeMeta({ line: 1, writes: 0 });
    await store.writeSnapshot({ rev: 0, state: { t: 'A' }, line: 1, seq: 0 });   // attente 0 sur disque vierge : passe, seq assigné 1
    await store.writeSnapshot({ rev: 0, state: { t: 'C' }, line: 1, seq: 1 });   // le successeur : attente 1 == atterri 1, seq assigné 2
    await assert.rejects(() => store.writeSnapshot({ rev: 0, state: { t: 'B-mort' }, line: 1, seq: 1 }),
      /idb writeSnapshot: rev 0 \(expected seq 1\) mismatches the landed seq 2 \(atterrissage\)/,
      'l\'octet du mort (attente STALE) est refusé à la même voix — l\'axe ET la paire nommés');
    assert.strictEqual((await store.readSnapshot()).state.t, 'C', 'rien n\'a atterri');
    store.close();
  });
});

describe('[SPEC-ATK F2] l\'adoption sous la MÊME trust boundary — un record à rev POURRI ne la fourche jamais', () => {
  const MAXF2 = Number.MAX_SAFE_INTEGER;
  const mkLease = () => ({ lost: new Promise(() => {}), isLost: () => false, release() {} });   // [RV8] la surface ENTIÈRE d'un WriterLease

  test('record {rev: 3.5, line: MAX} : l\'adoption ADOPTE (le rot ne témoigne pas) — M-SPEC-ADOPT-ROT-GATE', async () => {
    // Mesuré avant (sonde p2) : la LIGNE du record se lisait SANS la porte de rev —
    // {rev:3.5, line:MAX} faisait fourcher CHAQUE adoption (phantom-fork → drain → realm
    // terminated, la classe p19 MED) pendant que les SIX autres juges (epochSaturated, la
    // loi, le lecteur, la domination, le re-stamp, le boot) le tenaient pour ABSENT :
    // l'intersection des portes, une fois de plus (leçon 66).
    const mem = createMemoryDurableStore();
    await mem.writeMeta({ line: 7, writes: 2 });
    const rot = { rev: 3.5, state: { t: 'rot' }, line: MAXF2, seq: 4 };
    const store = { ...mem, readSnapshot: async () => rot };   // porte de LECTURE : le rot ne ment que là
    const r = await adoptDbWriter({ store, lease: mkLease(), expectLine: 7, expectDurableRev: 0, expectWrites: 2, expectSnapRev: 0, expectSnapSeq: 0 });
    assert.ok('writer' in r, 'ADOPTÉE — le record pourri est ABSENT à ce juge aussi (avant : FORKED à chaque hand-off)');
    assert.strictEqual(r.writer.line(), 7, 'même ligne, le contrat');
    r.writer.dispose();
  });

  test('CONTRÔLE : un record SAIN qui domine la ligne fourche toujours (INV-8.14 vit)', async () => {
    const mem = createMemoryDurableStore();
    await mem.writeMeta({ line: 7, writes: 2 });
    const sain = { rev: 3, state: { t: 'lined' }, line: 9, seq: 1 };
    const store = { ...mem, readSnapshot: async () => sain };
    const r = await adoptDbWriter({ store, lease: mkLease(), expectLine: 7, expectDurableRev: 3, expectWrites: 2, expectSnapRev: 3, expectSnapSeq: 1 });
    assert.ok('forked' in r, 'le record SAIN ligné 9 > 7 fourche — seule la porte de rev a bougé, jamais la loi');
  });
});

describe('[SPEC-ATK F5] le re-stamp est BEST-EFFORT — un geste de maintenance ne tue pas l\'open', () => {
  const MAXF5 = Number.MAX_SAFE_INTEGER;

  test('quota « gros writes seulement » : l\'open SERT le repli, persist journalise, le premier compact réussi ré-aligne — M-SPEC-RESTAMP-EFFORT', async () => {
    // Mesuré avant (sonde p3) : le throw du re-stamp tuait l'open — 4 sessions = 4 throws,
    // AUCUN writer, persisted=0 — pendant que le MÊME store cassé sans repli servait un
    // writer ligne 4 (persisted=3, acked=3). Un échec de MAINTENANCE (la ligne du record)
    // dégradait le service ENTIER ; et l'état déclencheur restait armé À VIE.
    const mem = createMemoryDurableStore();
    await mem.writeMeta({ line: MAXF5, writes: 0 });
    await mem.writeSnapshot({ rev: 0, state: { t: 'era-MAX' }, line: MAXF5 });
    let quota = true;
    const store = { ...mem, writeSnapshot: async (s) => { if (quota) throw new Error('QuotaExceededError: big write refused'); return mem.writeSnapshot(s); } };
    const locks = createMemoryLockHost();
    const w1 = await openDbWriter({ store, lockHost: locks });
    assert.notStrictEqual(w1, null, 'l\'open SERT (avant : throw à chaque session)');
    assert.strictEqual(w1.line(), 1, 'le repli est servi — record laissé saturé (réutilisation BORNÉE à la panne)');
    await w1.boot(initial);
    await w1.persist(SCRIPT[0], 1);
    assert.strictEqual(w1.lastDurableRev(), 1, 'le journal VIT sous le quota gros-writes');
    quota = false;                                   // guérison
    await w1.compact(liveFold(1), 1);                // le PREMIER write réussi ré-aligne (signature de wrap)
    assert.strictEqual(mem.peek().snapshot.line, 1, 'ré-aligné par le compact');
    w1.dispose();
    const w2 = await openDbWriter({ store, lockHost: locks });
    assert.strictEqual(w2.line(), 2, 'la session suivante DOMINE — fini la ligne 1');
    w2.dispose();
  });

  test('volé PENDANT le re-stamp : lecteur (null) — jamais un throw, jamais un service', async () => {
    const mem = createMemoryDurableStore();
    await mem.writeMeta({ line: MAXF5, writes: 0 });
    await mem.writeSnapshot({ rev: 0, state: { t: 'era-MAX' }, line: MAXF5 });
    const locks = createMemoryLockHost();
    let armed = true;
    const store = { ...mem, writeSnapshot: async (s) => { if (armed) { armed = false; locks.steal(WRITER_LOCK_NAME); throw new Error('refusé sous le vol'); } return mem.writeSnapshot(s); } };
    const w = await openDbWriter({ store, lockHost: locks });
    assert.strictEqual(w, null, 'volé pendant le re-stamp ⇒ LECTEUR (le contrat du perdant)');
  });
});

describe('[SPEC-ATK F6] la voix du PLAFOND — jamais un record fantôme', () => {
  test('disque vierge, line > meta : le message nomme le plafond et la paire — dans les DEUX stores', async () => {
    // Mesuré avant (sonde p7) : « regresses on rev undefined (line 0) » — une régression
    // annoncée contre un record INEXISTANT (jamais jugé : le plafond retourne AVANT toute
    // lecture de prev) — la classe R48-F4, dans les DEUX stores.
    const mem = createMemoryDurableStore();
    const e1 = await mem.writeSnapshot({ rev: 4, state: { t: 'x' }, line: 7 }).then(() => null, (e) => e.message);
    assert.match(e1, /exceeds the meta line 0 \((entrée|atterrissage)\)/, 'le plafond parle SA voix et nomme la paire');
    assert.doesNotMatch(e1, /undefined/, 'aucun record fantôme');
    const { createIdbDurableStore } = await import('./idb-durable-store.ts');
    const { indexedDB, IDBKeyRange } = await import('fake-indexeddb');
    const env = { open: (n, v) => indexedDB.open(n, v), upperBound: (x) => IDBKeyRange.upperBound(x) };
    const idb = createIdbDurableStore(env, 'wos-spec-voice');
    const e2 = await idb.writeSnapshot({ rev: 4, state: { t: 'x' }, line: 7 }).then(() => null, (e) => e.message);
    assert.match(e2, /^idb writeSnapshot: rev 4 \(line 7\) exceeds the meta line 0 \(atterrissage\)/,
      'même voix, préfixe idb, paire atterrissage (la portée sérialise — INV-9.1)');
    assert.doesNotMatch(e2, /undefined/, 'aucun record fantôme côté plateforme non plus');
    idb.close();
  });
});

describe('[SPEC-ATK F8] la parité du journal est une parité de CLÉ', () => {
  test('une enveloppe déchirée à clé ÉGALE refuse au 2e add — comme IDB (ConstraintError)', async () => {
    // Mesuré avant (sonde p4) : {rev:'3'} deux fois — IDB : 1er accepté, 2e refusé
    // (add, keyPath 'rev') ; le miroir empilait les DEUX (plus laxe que la plateforme
    // qu'il spécifie). Le doublon se juge sur la clé BRUTE, shaped ou non.
    const mem = createMemoryDurableStore();
    await mem.appendLog({ rev: '3', cmd: { kind: 'noop' } });
    await assert.rejects(() => mem.appendLog({ rev: '3', cmd: { kind: 'noop' } }), /already journaled/,
      'clé égale ⇒ refus, comme la plateforme');
    assert.strictEqual(mem.peek().log.length, 1, 'un seul record a atterri');
  });
});

// ── [RV1] — le round de validation de la spec v2 (le CAS devient BOUCLANT) ───────────────────
describe('[RV1] F1 — le CAS bouclant : une attente STALE se recale, la re-tentative RECOUVRE le mort', () => {
  const iRV = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);

  test('la 5e porte de R43-F1 (fenêtre [open ; premier compact]) : UN refus, puis la re-tentative du drain atterrit — M-RV1-CAS-RESYNC', async () => {
    // Mesuré avant (RV1 p3/p5) : l'octet du mort atterrissait avec une attente FRAÎCHE
    // (rev gelé ∧ record encore à la ligne du mort ∧ plafond aveugle ∧ CAS vierge) et le
    // compteur du successeur devenait stale À VIE — 4/4 compacts refusés par son PROPRE
    // CAS, fenced=false, zéro signal, boot suivant ≡ l'image du mort ; SANS l'axe seq le
    // même successeur convergeait (21e défaut-dans-le-fix). L'atterrissage du mort dans
    // la fenêtre n'est PAS le dommage (un état acké légitime, le successeur n'avait rien
    // écrit) — le dommage était le compteur qui ne se recalait jamais.
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w0 = await openDbWriter({ store, lockHost: locks });
    await w0.boot(iRV);
    await w0.compact(liveFold(1), 0);                // {line:1, seq:1}
    const B = liveFold(2);                           // l'image du MORT
    const g1 = store.gate();
    const parked = w0.compact(B, 0).then(() => 'resolved', (e) => `rejected:${e.name}`);
    await new Promise((r) => setImmediate(r));
    locks.steal(WRITER_LOCK_NAME);
    const g2 = store.gate(); g2.open();              // le successeur écrit sans retard
    const w1 = await openDbWriter({ store, lockHost: locks });
    assert.strictEqual(w1.line(), 2);
    await w1.boot(iRV);                              // le successeur n'a encore RIEN compacté
    g1.open();                                       // l'octet du mort tente d'atterrir dans la fenêtre
    // [FENCE] le mort est arrêté AU STORE (avant : accepté puis FencedError au guard
    // APRÈS l'écriture — l'octet avait déjà atterri, et c'est ça qui empoisonnait tout).
    assert.strictEqual(await parked, 'rejected:Error', 'le MORT est refusé À LA PORTE, son octet n\'atterrit jamais');
    // [FENCE] RE-ADJUGÉ — la propriété est désormais STRUCTURELLE : l'octet du mort
    // n'atterrit PLUS DU TOUT (jeton d'avant l'acquisition du successeur). Donc l'attente
    // du vivant n'est JAMAIS empoisonnée : ZÉRO refus, convergence directe. Les trois
    // étages payés au prix fort (l'axe seq SPEC-ATK, le recalage RV1, la ré-émission RV2)
    // ne servent plus sur ce chemin — ils restent la ceinture du cas INTRA-writer.
    assert.strictEqual(store.peek().snapshot.seq, 1, 'le disque n\'a PAS bougé : l\'octet du mort est mort à la porte');
    const C = liveFold(3);
    await w1.compact(C, 0);
    assert.deepStrictEqual(store.peek().snapshot.state, C, 'le successeur écrit du PREMIER coup — aucun refus à absorber');
    w1.dispose();
    const w2 = await openDbWriter({ store, lockHost: locks });
    const boot = await w2.boot(iRV);
    assert.deepStrictEqual(boot.state, C, 'le boot suivant sert le SUCCESSEUR');
    w2.dispose();
  });

  test('voie JOURNALISÉE : après le recalage, le truncate est atteint — le journal reste borné', async () => {
    // Mesuré avant (RV1 p4-ii) : compact refusé à chaque tour ⇒ truncateLog jamais
    // atteint — journal physique 1→7 en 6 tours, re-fold intégral à chaque boot.
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w0 = await openDbWriter({ store, lockHost: locks });
    await w0.boot(iRV);
    await w0.persist(SCRIPT[0], 1);
    await w0.compact(liveFold(1), 1);
    const g1 = store.gate();
    const parked = w0.compact(liveFold(2), 1).then(() => 'r', (e) => 'rejected');
    await new Promise((r) => setImmediate(r));
    locks.steal(WRITER_LOCK_NAME);
    const g2 = store.gate(); g2.open();
    const w1 = await openDbWriter({ store, lockHost: locks });
    const b = await w1.boot(iRV);
    g1.open(); await parked;                         // l'octet du mort atterrit
    await w1.persist(SCRIPT[1], 2);
    await w1.compact(liveFold(2), 2);                // [RV2] l'appel UNIQUE absorbe le refus, atterrit ET tronque
    assert.strictEqual(store.peek().log.length, 0, 'le journal est tronqué (avant RV1 : croissance non bornée ; RV1 : après une re-tentative externe)');
    assert.strictEqual(w1.logSizeSinceSnapshot(), 0);
    w1.dispose();
  });

  test('successeur ADOPTÉ (même ligne — l\'axe ligne n\'existe pas) : le CAS bouclant est la SEULE barrière et il converge', async () => {
    // Mesuré avant (RV1 p4-i) : adoption LÉGITIME puis l'octet du mort atterrit —
    // 4/4 refus(seq), boot ≡ le mort. Même topologie sous §11.5 (wrap, deux ligne-1).
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w0 = await openDbWriter({ store, lockHost: locks });
    await w0.boot(iRV);
    await w0.compact(liveFold(1), 0);
    const g1 = store.gate();
    const parked = w0.compact(liveFold(2), 0).then(() => 'r', () => 'rejected');
    await new Promise((r) => setImmediate(r));
    locks.steal(WRITER_LOCK_NAME);
    await new Promise((r) => setImmediate(r));
    const m = await store.readMeta(); const s = await store.readSnapshot();
    const g2 = store.gate(); g2.open();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const r = await adoptDbWriter({ store, lease, expectLine: m.line, expectDurableRev: 0, expectWrites: m.writes ?? 0, expectSnapRev: s.rev, expectSnapSeq: s.seq ?? 0 });
    assert.ok('writer' in r, 'l\'adoption est légitime (l\'octet n\'a pas encore atterri)');
    const wA = r.writer;
    g1.open(); await parked;                         // l'octet du mort atterrit APRÈS l'adoption
    const C = liveFold(4);
    await wA.compact(C, 0);                          // [RV2] l'appel UNIQUE absorbe le refus et recouvre
    assert.deepStrictEqual(store.peek().snapshot.state, C, 'l\'adopté RÉCUPÈRE le disque (même ligne : seul le CAS discriminait — et sa boucle est interne)');
    wA.dispose();
  });

  test('le resync du BOOT rattrape une attente d\'open STALE (re-stamp refusé-avalé dans la fenêtre de lecture) : le premier compact passe SANS refus — M-RV1-BOOT-RESYNC', async () => {
    // RV1 obs-2 : l'attente du re-stamp vient de la lecture de l'open — un octet étranger
    // atterri entre cette lecture et le re-stamp le fait refuser (avalé, best-effort :
    // l'attente du writer reste STALE à la sortie de l'open). Le chemin réel est
    // open → boot : c'est le resync du BOOT ([SPEC-ATK F1] — sa propre lecture) qui
    // recale — un recalage au re-stamp serait indiscriminable (le boot repasse toujours
    // derrière). Ce témoin épingle CE resync : sans lui, le premier compact re-payait
    // un refus.
    const MAX = Number.MAX_SAFE_INTEGER;
    const mem = createMemoryDurableStore();
    await mem.writeMeta({ line: MAX, writes: 0 });
    await mem.writeSnapshot({ rev: 0, state: { t: 'era' }, line: MAX });          // seq 1
    const stale = await mem.readSnapshot();          // l'image que la lecture de l'open « verra »
    await mem.writeSnapshot({ rev: 0, state: { t: 'étranger' }, line: MAX });     // seq 2 — atterri APRÈS cette lecture
    let firstRead = true;
    const store = { ...mem, readSnapshot: async () => { if (firstRead) { firstRead = false; return stale; } return mem.readSnapshot(); } };
    const locks = createMemoryLockHost();
    const w = await openDbWriter({ store, lockHost: locks });                     // re-stamp émis avec l'attente 1 → refusé CAS → AVALÉ (attente reste 1)
    assert.strictEqual(w.line(), 1, 'le repli sert (best-effort)');
    await w.boot(iRV);                               // ← le resync : l'attente se recale sur SA lecture (2)
    let refus = 0;
    await w.compact(liveFold(1), 0).catch(() => { refus += 1; });
    if (refus > 0) await w.compact(liveFold(1), 0);
    assert.strictEqual(refus, 0, 'recalé PAR LE BOOT : le premier compact passe du premier coup (sans le resync : un refus de plus)');
    assert.strictEqual(mem.peek().snapshot.line, 1, 'et il ré-aligne le record (signature de wrap)');
    w.dispose();
  });
});

// ── [RV2] — la ré-émission interne aux DEUX sites, et son contrôle anti-boucle ──────────────
describe('[RV2] F1 — la réparation de boot recale et ré-émet : plus jamais « lecteur pour la vie du document »', () => {
  const iR2 = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);

  test('un octet de mort atterrit dans la fenêtre du fold : la réparation ré-émet, le writer reste PLEIN — M-RV2-REPAIR-REEMIT', async () => {
    // Mesuré avant (RV2 p7) : le catch de la réparation FENÇAIT sans recaler —
    // ephemeralBase=null, journal jamais tronqué, aucun waiter de promotion armé :
    // LECTEUR POUR LA VIE DU DOCUMENT. La ré-émission recouvre l'octet tardif avec le
    // fold de CE boot (l'arbitrage RV1 : le successeur légitime fait autorité).
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w0 = await openDbWriter({ store: mem, lockHost: locks });
    await w0.boot(iR2);
    await w0.persist(SCRIPT[0], 1);
    await w0.compact(liveFold(1), 1);                 // {rev:1, seq:1}
    const late = { rev: 1, state: { t: 'MORT' }, line: w0.line(), seq: 1 };   // l'octet capturé (attente fraîche)
    w0.dispose();
    await mem.appendLog({ rev: 3, cmd: SCRIPT[1] });  // un TROU (rev 2 manquant) : dropped>0, la réparation tirera
    let armed = true;
    const store = { ...mem, readLog: async () => { if (armed) { armed = false; await mem.writeSnapshot(late); } return mem.readLog(); } };
    const w1 = await openDbWriter({ store, lockHost: locks });
    const b = await w1.boot(iR2);                     // fold : le rot du trou → réparation → refus-CAS → recale → ré-émet
    assert.ok(b.dropped.length > 0, 'la réparation a tiré (le trou est brûlé)');
    assert.strictEqual(w1.fenced(), false, 'le writer reste PLEIN (avant : fencé — lecteur à vie)');
    assert.strictEqual(mem.peek().log.length, 0, 'le journal est tronqué');
    assert.notStrictEqual(mem.peek().snapshot.state.t, 'MORT', "le fold du boot RECOUVRE l'octet tardif");
    await w1.persist(SCRIPT[1], 4);                   // et il journalise (les revs déchirés ≤ 3 sont brûlés)
    assert.strictEqual(w1.lastDurableRev(), 4);
    w1.dispose();
  });

  test('CONTRÔLE anti-boucle : un hostile qui écrit AVANT CHAQUE tentative fait échouer après EXACTEMENT deux émissions — jamais une boucle infinie', async () => {
    const mem = createMemoryDurableStore();
    let emissions = 0;
    const store = Object.create(mem);
    store.writeSnapshot = async (rec) => {
      emissions += 1;
      await mem.writeSnapshot({ rev: 0, state: { t: `H${emissions}` }, line: 1 });   // l'octet hostile (sans attente : pas de CAS) atterrit D'ABORD
      return mem.writeSnapshot(rec);
    };
    const w = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    await w.boot(iR2);
    const err = await w.compact(liveFold(1), 0).then(() => null, (e) => e);
    assert.ok(err instanceof Error && /mismatches the landed seq/.test(err.message), "l'hostile continu fait échouer HONNÊTEMENT (fail-safe, jamais une érasure)");
    assert.strictEqual(emissions, 2, "exactement DEUX émissions (tentative + une ré-émission) — le refus repart à l'appelant");
    w.dispose();
  });
});

// ── seal p41 (la lane sœur — MÊME loi payée le même jour, mécanisme de park distinct : union) ──
describe('S4-3 seal p41 — the CAS expectation re-syncs on refusal', () => {
  test("p41 HIGH: a dead writer's parked byte landing in the successor's window outdates the LIVE expectation ONCE, never for life — the next compact converges", async () => {
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    let parked = null; let snaps = 0;
    const storeA = Object.create(mem);
    storeA.writeSnapshot = async (rec) => {
      snaps += 1;
      if (snaps === 2) { parked = rec; throw new Error('network stall'); }
      return mem.writeSnapshot(rec);
    };
    const A = await openDbWriter({ store: storeA, lockHost: locks });
    await A.boot(initial);
    await A.compact(applyCommand(initial(), SCRIPT[1]), 0);
    try { await A.compact(applyCommand(applyCommand(initial(), SCRIPT[1]), SCRIPT[2]), 0); } catch { /* emitted, parked */ }
    A.dispose();
    const B = await openDbWriter({ store: mem, lockHost: locks });
    await B.boot(initial);
    // [FENCE] the dead byte can no longer LAND AT ALL: it carries A's token, B took a new
    // one at its open. What p41 modelled (« it lands, then outdates the live expectation »)
    // is now unreachable — the door refuses it, whatever the four substitute axes think.
    await assert.rejects(() => mem.writeSnapshot(parked), /regresses on the current fence/,
      'the parked byte of the dead writer dies at the door');
    const g3 = applyCommand(initial(), SCRIPT[0]);
    // [FENCE] re-adjugé (les deux lanes) : B a pris un jeton NEUF à son open, donc
    // l'octet parqué de A ne peut plus atterrir du tout — B n'a rien à absorber.
    // (RV2 : refus absorbé par la ré-émission ; RV1 : un refus visible ; avant : refusé à vie.)
    await B.compact(g3, 0);
    assert.ok(JSON.stringify(mem.peek().snapshot.state).includes('cell:b'), 'the LIVING image wins the disk — unfixed: 3/3 refused, fenced=false, the dead image forever');
    assert.strictEqual(B.fenced(), false);
    B.dispose();
  });
});

// seal p44b — un record de FIXTURE qui doit ATTERRIR se dérive du record VIVANT : il porte
// ainsi tout ce que la loi du store exige (le seq d'attente aujourd'hui, le jeton [FENCE] des
// lanes sœurs demain). Forgé à la main, il se fait refuser dès qu'un axe s'ajoute — et le
// témoin passe alors à vide ou rougit sans que le code de prod ait bougé.
const landable = async (mem, over) => ({
  ...((await mem.readSnapshot()) ?? {}),
  // [FENCE] le point d'extension que p44b annonçait : l'autorité d'écriture vit dans la
  // META (le jeton COURANT), pas dans le record (qui porte celui de son émetteur — par
  // construction périmé dès qu'un successeur a pris le rôle). Un record de fixture qui
  // doit ATTERRIR se dérive donc des DEUX.
  fence: (await mem.readMeta())?.fence,
  ...over,
});

describe('S4-3 seal p42 — the repair re-syncs its CAS expectation (the longest window of the module)', () => {
  test("p42 MED: a dead writer's parked byte landing DURING the live repair no longer fences the session — re-sync + one retry, only when the disk moved", async () => {
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    let parked = null; let snaps = 0;
    const storeA = Object.create(mem);
    storeA.writeSnapshot = async (rec) => {
      snaps += 1;
      if (snaps === 2) { parked = rec; throw new Error('network stall'); }
      return mem.writeSnapshot(rec);
    };
    const A = await openDbWriter({ store: storeA, lockHost: locks });
    await A.boot(initial);
    await A.compact(applyCommand(initial(), SCRIPT[1]), 0);
    try { await A.compact(applyCommand(applyCommand(initial(), SCRIPT[1]), SCRIPT[2]), 0); } catch { /* emitted, parked */ }
    A.dispose();
    const storeB = Object.create(mem);
    storeB.readLog = async () => [...(await mem.readLog()), { rev: 7, cmd: SCRIPT[0] }];   // torn tail → the repair fires
    let landing = true;
    storeB.writeSnapshot = async (rec) => {
      if (landing && parked !== null) { landing = false; await mem.writeSnapshot(await landable(mem, { rev: parked.rev, state: parked.state, line: parked.line })); }   // the byte lands DURING the repair write
      return mem.writeSnapshot(rec);
    };
    const B = await openDbWriter({ store: storeB, lockHost: locks });
    const b = await B.boot(initial);
    assert.strictEqual(B.fenced(), false, 'the live repair re-synced and retried ONCE — unfixed: fenced for the whole session, the legacy default path (no ring) lost every gesture at reload');
    await B.persist(SCRIPT[0], b.rev + 1);
    assert.strictEqual(B.lastDurableRev(), b.rev + 1, 'the LIVING writer works — gestures land');
    B.dispose();
  });
});

describe('S4-3 seal p43 — the heal never crosses a NEWER schema, and its content is witnessed', () => {
  const V2 = (s) => ({ ...s, version: 2 });
  const mkTorn = (mem, landedNow, v1) => {
    const st = Object.create(mem);
    let reads = 0;
    st.readSnapshot = async () => { reads += 1; return reads <= 2 ? { rev: 8, state: v1, line: 1, seq: landedNow } : mem.readSnapshot(); };
    st.acquireEpoch = acquireVia(st, mem);           // [SEAM] fixture only: the open reads the record INSIDE its acquisition
    st.readLog = async () => [{ rev: 9, cmd: SCRIPT[0] }, { rev: 11, cmd: SCRIPT[1] }];
    return st;
  };
  test('p43 HIGH: a v2 snapshot landing during the repair is NEVER overwritten by the v1 fold — the newer build keeps its journal (my own p42 retry arm reopened the p12 damage)', async () => {
    const mem = createMemoryDurableStore();
    const v1 = initial();
    await mem.writeMeta({ line: 1, writes: 1 });
    await mem.writeSnapshot(await landable(mem, { rev: 8, state: V2(v1), line: 1 }));
    await mem.appendLog({ rev: 9, cmd: SCRIPT[0] });
    const landedNow = (await mem.readSnapshot()).seq;
    const parkedOver = { rev: 8, state: V2(v1), line: 1 };
    const st = mkTorn(mem, landedNow, v1);
    let landing = true;
    st.writeSnapshot = async (rec) => { if (landing) { landing = false; await mem.writeSnapshot(await landable(mem, parkedOver)); } return mem.writeSnapshot(rec); };
    const B = await openDbWriter({ store: st, lockHost: createMemoryLockHost() });
    await B.boot(initial);
    assert.strictEqual(mem.peek().snapshot.state.version, 2, 'the NEWER snapshot survives — the v1 fold overwrote it and truncated rev 9 for good');
    assert.deepStrictEqual(mem.peek().log.map((r) => r.rev), [9], 'the newer build keeps its journal');
    assert.strictEqual(B.fenced(), true, 'and the v1 writer degrades honestly (fail-stop), never a silent rollback');
    B.dispose();
  });
  test('p43 LOW: the heal writes the valid prefix AT maxSeen (never the raw rev) and completes the pinned snapshot→truncate pair', async () => {
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const v1 = initial();
    await mem.writeMeta({ line: 1, writes: 1 });                     // [R47] the meta ceiling: no producer above it
    await mem.writeSnapshot(await landable(mem, { rev: 8, state: v1, line: 1 }));
    await mem.appendLog({ rev: 9, cmd: SCRIPT[0] });
    const landedNow = (await mem.readSnapshot()).seq;
    const parkedOver = { rev: 8, state: v1, line: 1 };
    const st = mkTorn(mem, landedNow, v1);
    let landing = true;
    st.writeSnapshot = async (rec) => {
      if (landing) { landing = false; await mem.writeSnapshot(await landable(mem, parkedOver)); }
      return mem.writeSnapshot(rec);
    };
    const B = await openDbWriter({ store: st, lockHost: locks });
    const b = await B.boot(initial);
    assert.strictEqual(mem.peek().snapshot.rev, b.rev, 'the heal wrote the valid prefix AT maxSeen (never the raw rev)');
    assert.deepStrictEqual(mem.peek().log.map((r) => r.rev), [], 'the heal completed its pinned pair: snapshot AT maxSeen, then the truncate');
    B.dispose();
  });
});

describe('S4-3 seal p43 — the deferred list is emptied: two long-standing witness gaps', () => {
  test("debt/p41: boot's own CAS re-sync is witnessed — a byte landing between open and boot's read leaves the writer working", async () => {
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    await mem.writeSnapshot(await landable(mem, { rev: 1, state: initial(), line: 0 }));
    // [SEAM] fixture only: « right after the epoch bump » — the bump moved from `writeMeta`
    // to the store's atomic `acquireEpoch`, so the foreign byte lands right after THAT.
    // The law under test (boot re-syncs its CAS expectation from the disk it actually read)
    // and its assertion are untouched.
    const st = Object.create(mem);
    let bumped = false;
    st.acquireEpoch = async (b) => {
      const r = await mem.acquireEpoch(b);
      if (!bumped) { bumped = true; await mem.writeSnapshot(await landable(mem, { rev: 2, state: initial(), line: r.line })); }
      return r;
    };
    const w = await openDbWriter({ store: st, lockHost: locks });   // a foreign byte lands right after the epoch bump
    const b = await w.boot(initial);
    await w.compact(initial(), b.rev);
    assert.strictEqual(w.fenced(), false, "boot re-synced the expectation from the disk it actually read — without it the first compact is refused and the session is dead");
    w.dispose();
  });
  test('debt/p26: the anti-island contract is re-witnessed — retrying the SAME image never re-bumps (writes must count DISK MOVEMENT, not attempts)', async () => {
    const mem = createMemoryDurableStore();
    const store = { ...mem, writeSnapshot: () => Promise.reject(new Error('QuotaExceededError')) };
    const w = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    await w.boot(initial);
    const img = applyCommand(initial(), SCRIPT[1]);
    for (let i = 0; i < 4; i++) await assert.rejects(() => w.compact(img, 0), /Quota/);
    assert.strictEqual(mem.peek().meta.writes, 1,
      'FOUR failed attempts on the SAME image = ONE bump — re-bumping every attempt made every S3ter adoption fork forever (the permanent island p19/R40 paid to close)');
    w.dispose();
  });
});

describe('S4-3 seal p44 — the heal judges ONE record', () => {
  test('p44 MED: a v2 landing BETWEEN the heal\'s re-read and its write is caught by the CAS — newerNow and landed must come from the SAME read (two reads let the v1 fold overwrite the newer build)', async () => {
    const mem = createMemoryDurableStore();
    const v1 = initial();
    const V2 = { ...v1, version: 2 };
    await mem.writeMeta({ line: 1, writes: 1 });
    await mem.writeSnapshot(await landable(mem, { rev: 8, state: v1, line: 1 }));
    await mem.appendLog({ rev: 9, cmd: SCRIPT[0] });
    const st = Object.create(mem);
    let reads = 0;
    st.readSnapshot = async () => {
      reads += 1;
      if (reads <= 2) return { rev: 8, state: v1, line: 1, seq: (await mem.readSnapshot()).seq };
      const seen = await mem.readSnapshot();         // read 3 = the heal's re-read: it sees the parked v1
      if (reads === 3) await mem.writeSnapshot(await landable(mem, { rev: 8, state: V2, line: 1 }));   // the v2 lands RIGHT AFTER it
      return seen;
    };
    st.acquireEpoch = acquireVia(st, mem);           // [SEAM] fixture only: the open reads the record INSIDE its acquisition
    st.readLog = async () => [{ rev: 9, cmd: SCRIPT[0] }, { rev: 11, cmd: SCRIPT[1] }];
    let writes = 0;
    st.writeSnapshot = async (rec) => {
      writes += 1;
      // write 1 = the repair: a parked v1 byte lands first (the p42 premise)
      if (writes === 1) await mem.writeSnapshot(await landable(mem, { rev: 8, state: v1, line: 1 }));
      return mem.writeSnapshot(rec);
    };
    const B = await openDbWriter({ store: st, lockHost: createMemoryLockHost() });
    await B.boot(initial);
    assert.strictEqual(mem.peek().snapshot.state.version, 2, 'the newer build survives — with newerNow and landed from TWO reads, the CAS is re-aligned on the v2 and the v1 fold overwrites it');
    assert.deepStrictEqual(mem.peek().log.map((r) => r.rev), [9], 'and its journal is never truncated');
    assert.strictEqual(B.fenced(), true, 'the v1 writer degrades honestly');
    B.dispose();
  });
});

describe("S4-3 seal p45 — the heal obeys the LOSER's law", () => {
  test('p45 MED: stolen DURING the heal, the loser writes NOTHING — the successor image and its journal survive (the heal is the 4th await site; its only shield is two soft checks)', async () => {
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const v1 = initial();
    const SUCC = { ...v1, tag: 'image-du-SUCCESSEUR' };
    await mem.writeMeta({ line: 1, writes: 1 });
    await mem.writeSnapshot(await landable(mem, { rev: 8, state: v1, line: 1 }));
    await mem.appendLog({ rev: 9, cmd: SCRIPT[0] });
    await mem.appendLog({ rev: 11, cmd: SCRIPT[1] });   // the torn tail lives in the STORE — so a truncate is observable
    const st = Object.create(mem);
    let reads = 0;
    st.readSnapshot = async () => {
      reads += 1;
      if (reads <= 2) return { rev: 8, state: v1, line: 1, seq: (await mem.readSnapshot()).seq };
      if (reads === 3) {                             // the heal's re-read: the lock is stolen HERE
        locks.steal(WRITER_LOCK_NAME);
        for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
      }
      return mem.readSnapshot();
    };
    st.acquireEpoch = acquireVia(st, mem);           // [SEAM] fixture only: the open reads the record INSIDE its acquisition
    let landing = true;
    st.writeSnapshot = async (rec) => {
      // the p42 premise: a foreign byte lands during the repair write ⇒ stale CAS ⇒ the heal fires
      if (landing) { landing = false; await mem.writeSnapshot(await landable(mem, { rev: 8, state: SUCC, line: 1 })); }
      return mem.writeSnapshot(rec);
    };
    const B = await openDbWriter({ store: st, lockHost: locks });
    await B.boot(initial);
    assert.strictEqual(mem.peek().snapshot.state.tag, 'image-du-SUCCESSEUR',
      "the loser wrote nothing — without the soft checks it overwrites the winner's image, the damage [R41] F2 paid at the three twin sites");
    assert.deepStrictEqual(mem.peek().log.map((r) => r.rev), [9, 11], "and never reaches the destructive truncate");
    B.dispose();
  });

  test('p45 MED (twin): stolen DURING the heal WRITE, the destructive truncate never runs — the internal check has its own window', async () => {
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const v1 = initial();
    const SUCC = { ...v1, tag: 'succ' };
    await mem.writeMeta({ line: 1, writes: 1 });
    await mem.writeSnapshot(await landable(mem, { rev: 8, state: v1, line: 1 }));
    await mem.appendLog({ rev: 9, cmd: SCRIPT[0] });
    await mem.appendLog({ rev: 11, cmd: SCRIPT[1] });
    const st = Object.create(mem);
    let reads = 0;
    st.readSnapshot = async () => { reads += 1; return reads <= 2 ? { rev: 8, state: v1, line: 1, seq: (await mem.readSnapshot()).seq } : mem.readSnapshot(); };
    st.acquireEpoch = acquireVia(st, mem);           // [SEAM] fixture only: the open reads the record INSIDE its acquisition
    let writes = 0;
    st.writeSnapshot = async (rec) => {
      writes += 1;
      if (writes === 1) await mem.writeSnapshot(await landable(mem, { rev: 8, state: SUCC, line: 1 }));   // p42 premise
      const r = await mem.writeSnapshot(rec);
      if (writes === 2) {                            // the HEAL's write: stolen right after it lands
        locks.steal(WRITER_LOCK_NAME);
        for (let i = 0; i < 8; i++) await new Promise((res) => setImmediate(res));
      }
      return r;
    };
    const B = await openDbWriter({ store: st, lockHost: locks });
    await B.boot(initial);
    assert.deepStrictEqual(mem.peek().log.map((r) => r.rev), [9, 11],
      'the pinned pair is broken by the steal BETWEEN its two halves — the loser must never reach the truncate (its own window, distinct from the entry check)');
    B.dispose();
  });
});

// ── [RV3] — la LOI DE STORE du jeton, et les trois portes qui la contournaient ───────────────
describe('[RV3] F1 — le jeton a une LOI DE STORE : un mort ne le fait plus RECULER', () => {
  const iR3 = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);

  test('l\'octet meta tardif d\'un mort est REFUSÉ, et le porteur du jeton courant écrit toujours — M-RV3-META-FENCE', async () => {
    // Mesuré avant (RV3 p1/p2/p6) : `metaRegresses` ne connaissait pas le jeton, or le
    // writer RE-STAMPE le sien dans chacun de ses writeMeta — l'octet meta d'un mort y
    // réécrivait le SIEN, périmé, sous une ligne ÉGALE (contrat de l'adoption) et un
    // `writes` qui AVANCE : accepté. Le jeton du disque reculait, puis le VIVANT se
    // faisait refuser par sa propre loi (promotion S3ter perdue en un coup ; 4/4
    // re-tentatives refusées à vie sur la branche same-target p25). C'est [R42] F4 —
    // « la monotonie appartient au STORE » — appliqué à MON axe.
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w1 = await openDbWriter({ store, lockHost: locks });
    await w1.boot(iR3);
    const fenceMort = store.peek().meta.fence;
    locks.steal(WRITER_LOCK_NAME);
    const w2 = await openDbWriter({ store, lockHost: locks });   // acquisition ⇒ jeton neuf
    await w2.boot(iR3);
    const fenceVivant = store.peek().meta.fence;
    assert.strictEqual(fenceVivant, fenceMort + 1);
    await assert.rejects(
      () => store.writeMeta({ line: w2.line(), writes: 99, fence: fenceMort }),   // l'octet meta du MORT
      /regresses/,
      'le jeton ne RECULE pas — avant : accepté (writes avance, ligne égale), puis le vivant refusé');
    assert.strictEqual(store.peek().meta.fence, fenceVivant, 'le disque garde le jeton du vivant');
    await w2.compact(liveFold(1), 0);                // et le vivant écrit TOUJOURS
    assert.deepStrictEqual(store.peek().snapshot.state, liveFold(1));
    w2.dispose();
  });

  test('le repli de saturation reste ADMIS (échappement par axe) et une écriture SANS jeton ne l\'EFFACE pas — M-RV3-FENCE-PRESERVE', async () => {
    const MAX = Number.MAX_SAFE_INTEGER;
    const store = createMemoryDurableStore();
    await store.writeMeta({ line: 1, writes: 0, fence: MAX });
    const w = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    assert.strictEqual(store.peek().meta.fence, 1, 'le repli du jeton saturé PASSE (sinon brique — classe [R43] F3)');
    await store.writeMeta({ line: w.line(), writes: 0 });          // un vieux build : aucune valeur de jeton
    assert.strictEqual(store.peek().meta.fence, 1, 'et il n\'EFFACE pas le jeton — le disque le préserve (sinon le vivant serait refusé par la loi de record)');
    await w.boot(iR3);
    await w.compact(liveFold(1), 0);
    assert.deepStrictEqual(store.peek().snapshot.state, liveFold(1), 'le vivant écrit toujours');
    w.dispose();
  });
});

describe('[RV3] F2+F4 — l\'adoption : clôture COLLÉE et jeton pris de SA propre lecture', () => {
  const iR3b = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  const mkLost = () => { let perdu = false; let f = () => {}; return { lost: new Promise((r) => { f = r; }), isLost: () => perdu, release() {}, fence: () => { perdu = true; f(); } }; };   // [RV8] la perte est SYNCHRONE

  test('volée PENDANT l\'adoption : elle FOURCHE et n\'écrit RIEN — M-RV3-ADOPT-GUARD', async () => {
    // Mesuré avant (RV3 p3-A) : l'adoption était le SEUL point d'entrée writer sans
    // stolen-check, et le jeton en a fait un site d'ÉCRITURE — volée, elle écrivait quand
    // même {fence:1}→{fence:2} ET rendait un writer (jamais forked, jamais null).
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w0 = await openDbWriter({ store, lockHost: locks });
    await w0.boot(iR3b);
    const before = { ...store.peek().meta };
    w0.dispose();
    const lease = mkLost();
    lease.fence();                                   // le lease est perdu AVANT l'écriture
    const r = await adoptDbWriter({ store, lease, expectLine: before.line, expectDurableRev: 0, expectWrites: before.writes ?? 0, expectSnapRev: 0, expectSnapSeq: 0 });
    assert.ok('forked' in r, 'volée ⇒ FOURCHE (le contrat du perdant), jamais un writer');
    assert.deepStrictEqual(store.peek().meta, before, 'et elle n\'a RIEN écrit — le jeton du disque est intact');
  });

  test('une panne de lecture ne se REPLIE plus en silence : elle jette (jamais deux rôles sur le MÊME jeton) — M-RV3-ADOPT-READ', async () => {
    // Mesuré avant (RV3 p3-C) : `readMeta().catch(() => null)` mappait une panne
    // transitoire sur la valeur du REPLI DE SATURATION — deux prises de rôle
    // consécutives sur le MÊME jeton, ce que INV-2bis.2 déclare impossible.
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w0 = await openDbWriter({ store: mem, lockHost: locks });
    await w0.boot(iR3b);
    const fence0 = mem.peek().meta.fence;             // le jeton du PRÉDÉCESSEUR
    w0.dispose();
    // la scène DISCRIMINANTE : la lecture du prédicat PASSE, une SECONDE lecture ÉCHOUE.
    // Le code payé n'en fait plus qu'une ; la version d'avant se repliait à 1 en silence.
    let reads = 0;
    const store = { ...mem, readMeta: async () => { reads += 1; if (reads >= 2) throw new Error('idb down (transitoire)'); return mem.readMeta(); } };
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const r = await adoptDbWriter({ store, lease, expectLine: 1, expectDurableRev: 0, expectWrites: 0, expectSnapRev: 0, expectSnapSeq: 0 });
    assert.ok('writer' in r, 'l\'adoption réussit — une seule lecture suffit');
    assert.strictEqual(mem.peek().meta.fence, fence0 + 1,
      'son jeton vient de SA lecture du prédicat (avant : seconde lecture + catch ⇒ REPLI À 1, donc DEUX rôles sur le même jeton)');
    assert.notStrictEqual(mem.peek().meta.fence, 1, 'et surtout : jamais le jeton déjà servi');
    r.writer.dispose();
  });
});

describe('[RV3] F3 — le heal p42/p43 estampille son record (le dernier producteur nu)', () => {
  test('le record posé par la guérison PORTE le jeton — M-RV3-HEAL-STAMP', async () => {
    // Mesuré avant (RV3 p5 ⇄ mon audit) : le record d'APRÈS la guérison portait
    // `fence: undefined` — le jeton DISPARAISSAIT du disque, et le build courant devenait
    // producteur de records à forme de vieux build (hors loi de clôture À JAMAIS).
    // [RV4] F3 : le prédicat d'avant n'énumérait que les LITTÉRAUX inline
    // (`store.writeSnapshot({…})`) — un producteur écrit `const rec = {…};
    // store.writeSnapshot(rec)` (le style que ce dépôt utilise DÉJÀ, et le refactor
    // naturel du heal) lui était INVISIBLE : mesuré, un producteur nu de cette forme
    // passait au VERT, et son record atterrissait par-dessus l'image du vivant.
    // Désormais : on énumère TOUS les appels, et pour chacun on exige que l'argument
    // porte `fence` — littéral inline OU identifiant dont la liaison le porte.
    // Et le chemin est ABSOLU (avant : relatif au cwd — le témoin JETAIT si le runner
    // n'était pas lancé depuis la racine).
    const fs = await import('node:fs');
    const here = new URL('.', import.meta.url).pathname;
    const src = await fs.promises.readFile(here + 'db-writer.ts', 'utf8');
    const appels = [...src.matchAll(/store\.writeSnapshot\(\s*([^;]*?)\)\s*;/gs)].map((m) => m[1].trim());
    // [RV5] F3 : `includes('fence')` sur le TEXTE de l'argument se laissait satisfaire
    // par un COMMENTAIRE (mesuré : un producteur NU + `// le jeton fence vit dans la meta`
    // ⇒ gate ENTIER vert). On dé-commente d'abord, puis on exige `fence` comme PROPRIÉTÉ.
    const sansCommentaires = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    // [RV6] F3 : juger la CLÉ ne suffit pas — `fence: undefined`, `fence: null` et
    // `fence: 0` la portent SYNTAXIQUEMENT et n'estampillent RIEN (mesuré : deux
    // producteurs — le re-stamp de l'open et la réparation de boot — passaient le GATE
    // ENTIER au vert ainsi mutés, et ce prédicat est leur SEUL filet).
    const porteFence = (t) => {
      const s = sansCommentaires(t);
      if (!/(^|[{,\s])fence\s*[:,}]/.test(s)) return false;
      return !/(^|[{,\s])fence\s*:\s*(undefined|null|0)\s*[,}]/.test(s);
    };
    const porte = (arg) => {
      if (arg.startsWith('{')) return porteFence(arg);
      const decl = new RegExp(`(?:const|let)\\s+${arg.replace(/[^\w$]/g, '')}\\s*(?::[^=]+)?=\\s*\\{[^}]*\\}`, 's').exec(src);
      return decl !== null && porteFence(decl[0]);
    };
    const nus = appels.filter((a) => !porte(a));
    assert.deepStrictEqual(nus, [], `TOUT producteur de record estampille — littéral OU variable (nus : ${nus.join(' | ')})`);
    assert.strictEqual(appels.length, 4, `plancher EXACT : les 4 producteurs connus (vu ${appels.length}) — un producteur NEUF rougit ce témoin au lieu de passer sous un « >= »`);
  });
});

// ── seal p46 (lane sœur — MÊME site payé le même jour : union des deux scènes) ──
describe('S4-3 seal p46 — the heal stamps the [FENCE] token like its three siblings', () => {
  test("p46 HIGH: a successor ACQUIRING mid-write (line+fence bumped, snapshot untouched) refuses the loser's heal byte — the winner's image survives", async () => {
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const v1 = initial();
    const SUCC = { ...v1, tag: 'image-du-SUCCESSEUR' };
    await mem.writeMeta({ line: 1, writes: 1 });
    await mem.writeSnapshot(await landable(mem, { rev: 8, state: v1, line: 1 }));
    await mem.appendLog({ rev: 9, cmd: SCRIPT[0] });
    await mem.appendLog({ rev: 11, cmd: SCRIPT[1] });
    const st = Object.create(mem);
    let reads = 0;
    st.readSnapshot = async () => { reads += 1; return reads <= 2 ? { rev: 8, state: v1, line: 1, seq: (await mem.readSnapshot()).seq } : mem.readSnapshot(); };
    st.acquireEpoch = acquireVia(st, mem);           // [SEAM] fixture only: the open reads the record INSIDE its acquisition
    let writes = 0;
    st.writeSnapshot = async (rec) => {
      writes += 1;
      if (writes === 1) await mem.writeSnapshot(await landable(mem, { rev: 8, state: SUCC, line: 1 }));   // p42 premise
      if (writes === 2) { locks.steal(WRITER_LOCK_NAME); await openDbWriter({ store: mem, lockHost: locks }); }   // ACQUISITION only: bumps line+fence, not the snapshot
      return mem.writeSnapshot(rec);
    };
    const B = await openDbWriter({ store: st, lockHost: locks });
    await B.boot(initial);
    assert.strictEqual(mem.peek().snapshot.state.tag, 'image-du-SUCCESSEUR',
      "unstamped, the heal's byte passes every other axis (seq re-synced by the heal itself, rev equal, line below the ceiling) and the loser DESTROYS the winner's image — the p45 soft checks are synchronous and blind to this window");
    B.dispose();
  });
});

describe('[RV3] la parité des DEUX stores sur l\'axe du jeton — une porte, une voix', () => {
  test('préservation ET refus : le miroir et IDB répondent à l\'identique, y compris sur un jeton POURRI — M-RV3-PARITY', async () => {
    // Mesuré avant (auto-revue « ultrathink » du paiement RV3, AVANT le sceau) : j'avais
    // écrit la préservation avec `Number.isSafeInteger` côté IDB et `isDurableRev` côté
    // miroir — un jeton NÉGATIF (safe-integer mais PAS un rev durable) aurait été préservé
    // d'un côté et écrasé de l'autre : la classe deux-portes [R39]/leçon 35, payée 4 fois
    // dans cette campagne. Et les deux VOIX avaient divergé (INV-10.5) : l'axe du jeton
    // n'était nommé que par le miroir. Les deux passent par un composeur PARTAGÉ.
    const { createIdbDurableStore } = await import('./idb-durable-store.ts');
    const { indexedDB, IDBKeyRange } = await import('fake-indexeddb');
    const env = { open: (n, v) => indexedDB.open(n, v), upperBound: (x) => IDBKeyRange.upperBound(x) };
    const idb = createIdbDurableStore(env, 'wos-rv3-parity');
    const mem = createMemoryDurableStore();

    for (const store of [mem, idb]) await store.writeMeta({ line: 1, writes: 0, fence: 5 });
    // (a) une écriture SANS jeton ne l'efface pas — des deux côtés. Forme RÉALISTE d'un
    // vieux build : un bump de COMPACTION (writes+1, ligne INCHANGÉE). Une écriture nue qui
    // BOUGERAIT la ligne est désormais refusée ([RV6] F2 — elle n'a aucune autorité sur un
    // disque jetonné), ce que le témoin ci-dessous épingle.
    for (const store of [mem, idb]) await store.writeMeta({ line: 1, writes: 1 });
    assert.strictEqual(mem.peek().meta.fence, 5, 'miroir : le jeton du disque est préservé');
    assert.strictEqual((await idb.readMeta()).fence, 5, 'IDB : idem');
    // [RV6] F2 : mais une écriture NUE n'a aucune AUTORITÉ pour bouger la ligne sur un
    // disque jetonné — sinon elle brique le vivant exactement comme l'octet estampillé
    // (mesuré : ligne avancée par un octet sans jeton ⇒ 0/4 compacts de l'adopté).
    for (const store of [mem, idb]) {
      await assert.rejects(() => store.writeMeta({ line: 9, writes: 1 }), /regresses/,
        'une écriture SANS jeton ne bouge pas la ligne d\'un disque jetonné (dégradation de vieux build, [R44] F1)');
    }
    // (b) un jeton POURRI (négatif : safe-integer mais pas un rev durable) est traité pareil
    for (const store of [mem, idb]) await store.writeMeta({ line: 1, writes: 2, fence: -7 });
    assert.strictEqual(mem.peek().meta.fence, 5, 'miroir : un jeton pourri ne remplace pas le sain');
    assert.strictEqual((await idb.readMeta()).fence, 5, 'IDB : LA MÊME porte (avant : Number.isSafeInteger l\'aurait écrit)');
    // (c) le RECUL est refusé des deux côtés, à la MÊME voix
    const eMem = await mem.writeMeta({ line: 4, writes: 0, fence: 2 }).then(() => null, (e) => e.message);
    const eIdb = await idb.writeMeta({ line: 4, writes: 0, fence: 2 }).then(() => null, (e) => e.message);
    assert.match(eMem, /fence:2\} regresses on .*fence:5\}/, 'la voix nomme l\'axe du jeton');
    assert.strictEqual(`idb ${eMem}`, eIdb, 'et les deux voix sont IDENTIQUES au préfixe près (INV-10.5)');
    idb.close();
  });
});

// ── [RV4] F1/F4 — TÉMOINS RESTAURÉS : perdus par un merge « take theirs » en bloc
//    (7db38f81e). La suite est restée VERTE en en perdant quatre — rien ne surveillait le
//    NOMBRE de tests. C'est ce qui a laissé la clause d'ÉGALITÉ sans témoin, donc survivante
//    à son propre effacement sur 2240 tests (RV4-F1).
// ── [FENCE] le jeton de clôture : UNE comparaison, zéro intersection ────────────────────────
describe('[FENCE] le jeton de clôture — le vivant passe TOUJOURS, le mort est refusé TOUJOURS', () => {
  const iF = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);

  test('le mort est refusé sans qu\'AUCUN autre axe ne puisse le sauver : rev ÉGAL, ligne ÉGALE, sous le plafond, attente FRAÎCHE — M-FENCE-LAW', async () => {
    // C'est la configuration exacte qui a coûté 22 « défauts dans le fix » : sur la voie
    // legacy le rev est GELÉ, sous adoption la ligne est GARDÉE, le plafond ne voit rien
    // (line == meta.line) et l'attente du mort est FRAÎCHE tant que le successeur n'a pas
    // écrit. Les quatre axes de substitution sont aveugles ENSEMBLE — le jeton, lui, ne
    // regarde que l'identité de l'émetteur.
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w0 = await openDbWriter({ store, lockHost: locks });
    await w0.boot(iF);
    await w0.compact(liveFold(1), 0);
    const fence0 = store.peek().meta.fence;
    const parkedRecord = { ...store.peek().snapshot, state: { t: 'MORT' } };   // rev, ligne, seq IDENTIQUES
    locks.steal(WRITER_LOCK_NAME);
    const w1 = await openDbWriter({ store, lockHost: locks });                 // acquisition ⇒ jeton NEUF
    assert.strictEqual(store.peek().meta.fence, fence0 + 1, 'toute prise de rôle bumpe le jeton');
    await w1.boot(iF);
    await assert.rejects(() => store.writeSnapshot(parkedRecord), /regresses on the current fence/,
      'refusé par le JETON — rev égal, ligne égale, sous le plafond, seq identique : les 4 autres axes l\'admettaient');
    assert.notStrictEqual(store.peek().snapshot.state.t, 'MORT', 'rien n\'a atterri');
    const C = liveFold(2);
    await w1.compact(C, 0);
    assert.deepStrictEqual(store.peek().snapshot.state, C, 'et le VIVANT écrit du premier coup — le jeton ne refuse jamais son porteur');
    w1.dispose();
  });

  test('l\'ADOPTION prend un jeton neuf tout en GARDANT la ligne (les deux rôles enfin séparés) — M-FENCE-ADOPT', async () => {
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w0 = await openDbWriter({ store, lockHost: locks });
    await w0.boot(iF);
    await w0.compact(liveFold(1), 0);
    const before = { ...store.peek().meta };
    const parkedRecord = { ...store.peek().snapshot, state: { t: 'MORT' } };
    locks.steal(WRITER_LOCK_NAME);
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const r = await adoptDbWriter({ store, lease, expectLine: before.line, expectDurableRev: 0, expectWrites: before.writes ?? 0, expectSnapRev: store.peek().snapshot.rev, expectSnapSeq: store.peek().snapshot.seq ?? 0 });
    assert.ok('writer' in r, 'l\'adoption réussit (son prédicat 5 axes est lu AVANT le bump du jeton)');
    assert.strictEqual(r.writer.line(), before.line, 'la LIGNE est gardée — le contrat de l\'adoption (détection de fourche client)');
    assert.strictEqual(store.peek().meta.fence, before.fence + 1, 'et le JETON bumpe — l\'autorité d\'écriture, elle, change de main');
    await assert.rejects(() => store.writeSnapshot(parkedRecord), /regresses on the current fence/,
      'l\'octet parqué du remplacé meurt à la porte — ce que la LIGNE ne pouvait pas faire (SPEC-ATK F1 avait dû inventer l\'axe seq pour ça)');
    await r.writer.compact(liveFold(3), 0);
    assert.deepStrictEqual(store.peek().snapshot.state, liveFold(3), 'l\'adopté écrit du premier coup');
    r.writer.dispose();
  });

  test('le cas INTRA-writer (même jeton des deux côtés) reste gardé par l\'axe seq — M-FENCE-INTRA', async () => {
    // Le jeton ne discrimine PAS deux octets du MÊME writer : son propre octet parqué par
    // un échec transitoire (le drain p23 : stall, re-tentative réussie, puis l'octet
    // d'origine atterrit). C'est la seule fenêtre que la clôture laisse ouverte, et c'est
    // exactement ce que l'axe seq compte — il garde donc tout son emploi.
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w = await openDbWriter({ store: mem, lockHost: locks });
    await w.boot(iF);
    await w.compact(liveFold(1), 0);
    const stale = { ...mem.peek().snapshot, state: { t: 'IMAGE-PÉRIMÉE' } };   // son propre octet, même jeton
    await w.compact(liveFold(2), 0);                                          // la re-tentative atterrit
    await assert.rejects(() => mem.writeSnapshot(stale), /mismatches the landed seq/,
      'même jeton, même rev, même ligne : SEUL l\'axe seq discrimine — il reste indispensable');
    assert.deepStrictEqual(mem.peek().snapshot.state, liveFold(2), 'l\'image fraîche survit');
    w.dispose();
  });
});

describe('[FENCE] ÉGALITÉ, pas monotonie — la clause qui ferme la famille du PLAFOND', () => {
  const iFE = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);

  test('après le repli de saturation, un octet porteur d\'un jeton SUPÉRIEUR est refusé — M-FENCE-EQUALITY', async () => {
    // La clause qui distingue ce jeton d'une simple monotonie. Atteignable par le repli :
    // le jeton saturé se replie à 1 à l'acquisition suivante (comme `line` [R43] F3), et
    // l'octet en vol d'un writer d'AVANT porte 2^53−1. Une loi MONOTONE (« refuse si
    // next < courant ») l'ADMETTRAIT — exactement la famille de trous que le PLAFOND
    // [R47] avait dû fermer par un axe séparé. L'égalité la ferme sans axe.
    const MAX = Number.MAX_SAFE_INTEGER;
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    await store.writeMeta({ line: 1, writes: 0, fence: MAX });   // la veille du repli (vérité de store)
    const w = await openDbWriter({ store, lockHost: locks });
    assert.strictEqual(store.peek().meta.fence, 1, 'le jeton saturé se REPLIE à 1 — espace neuf, comme tout axe épuisé');
    await w.boot(iFE);
    await w.compact(liveFold(1), 0);
    await assert.rejects(() => store.writeSnapshot({ rev: 0, state: { t: 'MORT-SATURÉ' }, line: 1, fence: MAX }),
      /regresses on the current fence/,
      'le jeton SUPÉRIEUR est refusé — une monotonie l\'aurait admis (MAX < 1 est faux)');
    assert.deepStrictEqual(store.peek().snapshot.state, liveFold(1), 'le disque porte le vivant');
    w.dispose();
  });
});

describe('[RV4] le PLANCHER de couverture — un merge ne peut plus supprimer un témoin en silence', () => {
  test('les lois du §13bis ont TOUTES leur ancre présente, et le compte de tests ne recule pas — M-RV4-COVERAGE-FLOOR', async () => {
    // Mesuré (RV4-F1/F4) : un merge résolu en « take theirs » sur tous les hunks a
    // supprimé QUATRE témoins ([FENCE] loi · adoption · intra · égalité) — et la suite
    // est restée VERTE, parce que rien ne surveille le NOMBRE de tests. Conséquence
    // chiffrée : la clause d'ÉGALITÉ, la propriété même qui distingue le jeton des trois
    // axes qu'il remplace, a survécu à son propre effacement sur les 2240 tests du gate.
    // Ce témoin est le plancher : il nomme les ancres que la spec adosse, et il rougit
    // si l'une disparaît — au lieu d'attendre qu'un round adverse le découvre.
    const fs = await import('node:fs');
    const here = new URL('.', import.meta.url).pathname;
    const moi = await fs.promises.readFile(here + 'db-writer.test.mjs', 'utf8');
    const ANCRES = [
      'M-FENCE-LAW', 'M-FENCE-ADOPT', 'M-FENCE-INTRA', 'M-FENCE-EQUALITY',
      'M-RV3-META-FENCE', 'M-RV3-FENCE-PRESERVE', 'M-RV3-ADOPT-GUARD', 'M-RV3-ADOPT-READ',
      'M-RV3-HEAL-STAMP', 'M-RV3-PARITY', 'M-RV1-CAS-RESYNC', 'M-RV2-REPAIR-REEMIT',
      'M-SPEC-CAS-SEQ', 'M-R48-DUAL-PAIR', 'M-R47-CEILING', 'M-R45-DOMINATION',
      // [RV5] F2 : le plancher ne se gardait ni le témoin de RV4 ni LUI-MÊME — mesuré,
      // « mutant + témoin supprimé » repassait le GATE ENTIER au vert, donc la classe
      // RV4-F1 était rejouable sur le fix même de RV4.
      'M-RV4-ADOPT-POST', 'M-RV4-COVERAGE-FLOOR',
      // [SEAM] les ancres du remède structurel : l'assignation par le store, la loi réduite
      // à une égalité, la saturation, le vivant jamais accusé, l'absence d'intervalle (3
      // instants), la panne honnête, et la re-vérification du prédicat d'adoption. Elles
      // REMPLACENT M-RV5-ACQUIRE-CAS / M-RV6-LINE-BOTH-WAYS / M-RV7-ACQUIRE-RETRY, dont le
      // scénario (un jeton CALCULÉ par un writer) n'a plus de producteur — ré-adjugées sur
      // la propriété plus forte, jamais retirées en silence.
      'M-SEAM-ASSIGN', 'M-SEAM-ADOPT-TOKEN', 'M-SEAM-EQUALITY', 'M-SEAM-SATURATION',
      'M-SEAM-LIVING', 'M-SEAM-NO-INTERVAL-AVANT', 'M-SEAM-NO-INTERVAL-APRES',
      'M-SEAM-FAIL-HONEST', 'M-SEAM-ADOPT-RECHECK',
      'M-SEAM-LOSER-NO-ACQUIRE', 'M-SEAM-PARITY', 'M-SEAM-IDB-STRICT',
      // [RV8] le CAS d'autorisation, la vérité synchrone de la perte, la reprise du vivant,
      // et le recheck d'adoption TERME PAR TERME (trois termes n'étaient prouvés par rien).
      'M-RV8-CAS-AUTORISATION', 'M-RV8-CAS-ADOPTION',
      // [RV9] la ceinture de RV8 (M-RV8-REPRISE-JETON) était un TROU : ré-adjugée en FAIL-STOP
      'M-RV9-PERIMAGE-FAILSTOP', 'M-RV9-MORT-SANS-RESURRECTION', 'M-RV9-PANNE-NE-FENCE-PAS',
      'M-RV9-IDB-VETO', 'M-RV9-VETO-PARITE', 'M-RV9-ADOPT-CLOTURE-FINALE',
      'M-RV10-JUMEAUX-SYMETRIQUES', 'M-RV10-GUARD-SYNCHRONE', 'M-RV10-PANNE-PAS-DEGUISEE',
      'M-RV10-ADOPT-GARDE-SYNCHRONE',
      'M-RV11-GUARD-CONSTATE', 'M-RV11-DISPOSE-PAS-PERIME', 'M-RV11-YIELD-PORTE', 'M-RV11-ADOPT-AUTH',
      'M-RV8-REPRISE-GARDE', 'M-RV8-REPRISE-GARDE-SYNC', 'M-RV8-ISLOST-SYNC',
      'M-RV8-GARDE-SYNCHRONE', 'M-RV8-WEBLOCKS-ISLOST',
      'M-RV8-RECHECK-LIGNE', 'M-RV8-RECHECK-SEQ', 'M-RV8-RECHECK-DURABLEMAX',
      'M-R41-OPEN-GLUE-DOMINE', 'M-R41-OPEN-GLUE-MUET',
      // ⚠ N'inscrire ICI que des ancres de TITRE DE TEST — un nom de MUTANT n'en est pas une
      // (c'est la faute RV4-F4, et ce plancher vient de me la reprendre une 3e fois : il a
      // rougi sur M-R43-SAT-LAW / M-SPEC-VOICE-GHOST / M-SPEC-IDB-LAW, qui sont des mutants).
      // Extraction de vérité : grep -o "— M-[A-Z0-9-]*'" sur ce fichier.
      'M-R44-SNAP-LINE', 'M-R46-EPOCH-SAT', 'M-R46-ADOPT-SNAPLINE', 'M-R44-ADOPT-SEQ',
      'M-R48-ROT-TESTIFIES', 'M-R48-CEILING-NULL', 'M-R47-RESTAMP', 'M-RV1-BOOT-RESYNC',
      'M-SPEC-ADOPT-ROT-GATE', 'M-SPEC-RESTAMP-EFFORT',
    ];
    // ── [RV10] F1/F2/F3 — LE PLANCHER LIT UN AST, PLUS DU TEXTE ────────────────────────
    // Quatre faux verts successifs ont montré qu'un garde qui reconnaît du CODE par des
    // motifs de TEXTE finit toujours par se tromper, et qu'il se trompe EN SILENCE :
    //  (1) `includes` simple : la liste ci-dessus contient les chaînes cherchées, donc le
    //      prédicat ne pouvait jamais échouer ;
    //  (2) « au moins deux occurrences » : satisfait par n'importe quelle PROSE — un témoin
    //      supprimé restait « présent » grâce au COMMENTAIRE qui le citait, et ce
    //      commentaire était celui écrit pour expliquer le correctif précédent ;
    //  (3) le comptage de texte ignorait les frontières de nom (un préfixe compté par son
    //      suffixe) ;
    //  (4) le dé-commentage maison n'avait pas d'état « littéral de regex » : une regex
    //      contenant un guillemet — une forme qui EXISTE dans le corpus — inversait sa
    //      phase pour les 34 lignes suivantes. Comparé à `acorn`, il blanchissait 15 673
    //      octets de VRAI code, dont son propre code de détection. Mesuré : le MÊME espion
    //      partiel est NOMMÉ à une ligne et INVISIBLE vingt lignes plus loin. Et comme le
    //      jugement portait sur le texte BRUT, un témoin COMMENTÉ gardait son ancre ET sa
    //      place dans le compte — chaîne mesurée : commenter les deux témoins du veto IDB
    //      laissait le plancher VERT et faisait SURVIVRE le mutant Y1, le HIGH que le round
    //      précédent venait de payer.
    // `acorn` est DÉJÀ une dépendance du dépôt. On parse, et on juge des NŒUDS : un
    // commentaire n'est pas un nœud, une chaîne n'est pas un appel, une regex est un
    // littéral comme un autre. La classe entière disparaît au lieu d'être rustinée.
    const acorn = await import('acorn');
    const arbre = (src) => acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'module', locations: true });
    const parcourir = (n, visite) => {
      if (n === null || typeof n !== 'object') return;
      if (Array.isArray(n)) { for (const x of n) parcourir(x, visite); return; }
      if (typeof n.type === 'string') visite(n);
      for (const k of Object.keys(n)) { if (k !== 'loc' && k !== 'start' && k !== 'end') parcourir(n[k], visite); }
    };
    const estAppelTest = (n) => {
      if (n.type !== 'CallExpression') return false;
      const c = n.callee;
      return (c.type === 'Identifier' && c.name === 'test')
        || (c.type === 'MemberExpression' && c.object.type === 'Identifier' && c.object.name === 'test'
            && c.property.type === 'Identifier' && c.property.name !== 'skip' && c.property.name !== 'todo');   // [RV11] F6 : un test qui ne TOURNE pas n'est pas une preuve (mesuré : 40 stubs skip gonflaient le plancher au vert)
    };
    /** les titres RÉELS : premier argument d'un appel `test(...)`, à TOUTE profondeur — y
     *  compris engendré par une boucle (les deux gardes y étaient aveugles, RV10-B F3). */
    const testsDe = (racine) => {
      const out = [];
      parcourir(racine, (n) => {
        if (!estAppelTest(n) || n.arguments.length === 0) return;
        const a0 = n.arguments[0];
        if (a0.type === 'Literal' && typeof a0.value === 'string') out.push(a0.value);
        else if (a0.type === 'TemplateLiteral') out.push(a0.quasis.map((q) => q.value.cooked ?? '').join(' '));
        else out.push(' ');                     // titre non littéral : compté, jamais porteur
      });
      return out;
    };
    const monArbre = arbre(moi);
    const titres = testsDe(monArbre);
    assert.ok(titres.length >= 140, `extraction des titres cassée : ${titres.length} titres lus (le plancher jugerait à vide)`);
    // Une ancre est PORTÉE par un TITRE. Ni la liste, ni un commentaire, ni un message
    // d'assertion, ni du code COMMENTÉ ne peuvent la satisfaire : ce ne sont pas des nœuds.
    // [RV10] F3 : PLUS D'EXCEPTION « PRÉFIXE ». Elle n'existait que pour un bloc engendré par
    // boucle (dont le titre, interpolé, ne porte aucune ancre littérale) — ce bloc est
    // déroulé. L'exception était abusable (un `-` final désarmait une ancre) et aveugle
    // (retirer l'un des deux instants laissait le préfixe satisfait par l'autre). Toute
    // ancre est désormais EXACTE, jusqu'à la frontière du nom.
    const porteePar = (a) => {
      assert.ok(!a.endsWith('-'), `ancre à préfixe interdite : « ${a} » — une ancre doit être EXACTE (dérouler la boucle qui l'engendre)`);
      const motif = new RegExp(a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z0-9-])');
      return titres.some((t) => motif.test(t));
    };
    const manquantes = ANCRES.filter((a) => !porteePar(a));
    assert.deepStrictEqual(manquantes, [],
      `ancres DISPARUES (merge destructeur ?) ou FANTÔMES (nom de mutant pris pour un témoin) : ${manquantes.join(', ')}`);

    // ── LES DEUX SEAMS, jugés sur des NŒUDS eux aussi ──────────────────────────────────
    // Un objet qui déclare `truncateLog` PRÉTEND être un DurableStore ; un objet qui déclare
    // `lost` ET `release` prétend être un lease. On lit leurs CLÉS, pas leur voisinage
    // textuel : plus de fenêtre de +/-700 caractères, plus de faux positif sur un
    // `GPUDevice.lost` ni sur un titre de test, plus d'angle mort de formatage.
    const SEAMS = [
      { cle: 'truncateLog', quoi: 'store-espion', membres: ['readMeta', 'writeMeta', 'readSnapshot', 'writeSnapshot', 'readLog', 'appendLog', 'truncateLog', 'acquireEpoch'] },
      { cles2: ['lost', 'release'], quoi: 'lease écrit à la main', membres: ['lost', 'isLost', 'release'] },
    ];
    const dossier = await fs.promises.readdir(here);
    const partiels = [];
    const perdus = [];
    for (const f of dossier.filter((n) => n.endsWith('.test.mjs'))) {
      const src = f === 'db-writer.test.mjs' ? moi : await fs.promises.readFile(here + f, 'utf8');
      let racine;
      try { racine = f === 'db-writer.test.mjs' ? monArbre : arbre(src); }
      catch (e) { assert.fail(`${f} illisible par acorn : ${e.message}`); }
      parcourir(racine, (n) => {
        if (n.type !== 'ObjectExpression') return;
        const props = n.properties.filter((q) => q.type === 'Property' && !q.computed);
        const cles = props.map((q) => (q.key.type === 'Identifier' ? q.key.name : q.key.value));
        for (const seam of SEAMS) {
          const pretend = seam.cle !== undefined ? cles.includes(seam.cle) : seam.cles2.every((k) => cles.includes(k));
          if (!pretend) continue;
          const absents = seam.membres.filter((m) => !cles.includes(m));
          if (absents.length > 0) partiels.push(`${f}:${n.loc.start.line} (${seam.quoi}) -> ${absents.join(', ')}`);
        }
        // [RV9] F3 : qui DÉLÈGUE `acquireEpoch` doit FORWARDER l'autorisation — sinon le CAS
        // est désarmé en silence (tsc l'accepte : moins de paramètres est assignable).
        for (const q of props) {
          const nom = q.key.type === 'Identifier' ? q.key.name : q.key.value;
          if (nom !== 'acquireEpoch') continue;
          const fn = q.value;
          if (fn.type !== 'ArrowFunctionExpression' && fn.type !== 'FunctionExpression') continue;
          let delegue = false;
          parcourir(fn.body, (x) => {
            if (x.type === 'CallExpression' && x.callee.type === 'MemberExpression'
                && x.callee.property.type === 'Identifier' && x.callee.property.name === 'acquireEpoch') delegue = true;
          });
          if (delegue && fn.params.length < 2) perdus.push(`${f}:${q.loc.start.line}`);
        }
      });
    }
    assert.deepStrictEqual(perdus, [],
      `wrapper qui DÉLÈGUE sans forwarder l'autorisation (le CAS est désarmé en silence — ni tsc, ni un plancher de NOMS, ni aucun témoin ne le voient) :\n${perdus.join('\n')}`);
    assert.deepStrictEqual(partiels, [],
      `implémenteur PARTIEL d'un seam (tsc ne voit pas les .mjs ; un membre manquant WEDGE ou casse le runner au lieu de le rougir) :\n${partiels.join('\n')}`);

    /** [RV10] blanchit commentaires et chaînes d'un source TS/JS — la prose CITE ces motifs
     *  (ce commentaire-ci en est plein) et un garde qui la lit s'amorce sur elle. */
    const denudeCode = (src) => src
      .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
      .replace(/(^|[^:\\])\/\/[^\n]*/g, (m, p1) => p1 + ' '.repeat(m.length - p1.length))
      .replace(/`(?:[^`\\]|\\.)*`/g, (c) => c.replace(/[^\n]/g, ' '))
      .replace(/'(?:[^'\\\n]|\\.)*'/g, (c) => ' '.repeat(c.length));
    // ── [RV10] LA PORTE DE LA CLASSE — « je corrige le point, pas la classe » ──────────
    // Second constat répété sans effet : quand un round nomme UN site fautif, je corrige CE
    // site et je laisse ses frères au round suivant. Mesuré à l'instant où j'ai enfin
    // cartographié : le round avait nommé UNE clôture asymétrique, il y en avait CINQ.
    // La raison n'est pas la paresse, c'est que RIEN NE ME DIT QU'ILS EXISTENT — la
    // discipline « grep les frères avant d'écrire » dépend de ma mémoire à l'instant le
    // moins disponible. On la remplace par un compte.
    // La règle : une loi qui a un NOM (un prédicat partagé) ne se ré-exprime jamais en
    // ligne. C'est la classe deux-portes ([R39] / leçon 35), payée CINQ fois dans cette
    // campagne — `Number.isSafeInteger` en face d'`isDurableRev`, un juge re-formulé, un
    // tracker lu à côté de son prédicat. Un second énoncé de la même loi EST le trou.
    const LOIS_NOMMEES = [
      { fichier: 'db-writer.ts', nom: 'perduLeRole', definition: /const perduLeRole = \(\): boolean =>/g, minDef: 2,
        // [RV11] F5 : `if (stolen)` rougissait mais `if(stolen)`, `if (!!stolen)` et
        // `if (Boolean(stolen))` passaient — trois écritures de la MÊME ré-expression.
        interdits: [/\bif\s*\(\s*!*\s*(?:Boolean\(\s*)?stolen\b/g, /\bstolen\s*\|\|/g, /\|\|\s*stolen\b/g, /\bstolen\s*\?/g],
        pourquoi: 'la perte du rôle a UN prédicat — cinq sites la ré-exprimaient, un seul a été trouvé par la revue' },
      // [RV11] : le juge VIT dans hub-protocol depuis [R40] et db-writer le RÉ-EXPORTE — la
      // « définition » à surveiller ici est donc l'import, pas une déclaration. Mon motif
      // cherchait `export const isDurableRev` : zéro occurrence, et le garde m'a repris
      // dès qu'il a enfin ASSERTÉ son propre compteur (F5).
      { fichier: 'db-writer.ts', nom: 'isDurableRev', definition: /import \{[^}]*isDurableRev/g,
        interdits: [/Number\.isSafeInteger/g],
        pourquoi: 'le juge scalaire est UN — la seconde porte (isSafeInteger) a déjà divergé sur un jeton négatif' },
      { fichier: 'idb-durable-store.ts', nom: 'isDurableRev', definition: null,
        interdits: [/Number\.isSafeInteger/g],
        pourquoi: 'le jumeau IDB doit importer le juge, jamais le re-formuler (classe deux-portes)' },
    ];
    const iciSrc = here;
    const reformulations = [];
    for (const loi of LOIS_NOMMEES) {
      const src = await fs.promises.readFile(iciSrc + loi.fichier, 'utf8');
      // ⚠ le garde doit s'EXCLURE LUI-MÊME : la DÉFINITION de la loi contient forcément les
      // motifs qu'elle interdit ailleurs (`perduLeRole = () => stolen || …`). Compter sans
      // l'exclure, c'est s'amorcer sur ce qu'on protège — la faute que ce fichier vient de
      // payer trois fois. On retire les lignes de définition avant de compter.
      const code = denudeCode(src)
        .split('\n')
        .filter((l) => !(loi.definition !== null && new RegExp(loi.definition.source).test(l)))
        .join('\n');
      const nbDef = loi.definition === null ? 0 : (denudeCode(src).match(loi.definition) ?? []).length;
      let inline = 0;
      for (const re of loi.interdits) inline += (code.match(re) ?? []).length;
      // [RV11] F5 : `nbDef` était CALCULÉ et jamais ASSERTÉ — supprimer la définition de la
      // loi passait au vert. Un garde qui compte sans juger est décoratif.
      if (loi.definition !== null && nbDef < (loi.minDef ?? 1)) reformulations.push(`${loi.fichier} : la loi « ${loi.nom} » a ${nbDef} définition(s) (attendu >= ${loi.minDef ?? 1}) — la loi elle-même a disparu`);
      if (inline > 0) reformulations.push(`${loi.fichier} : ${inline} ré-expression(s) en ligne de « ${loi.nom} » (${nbDef} définition(s)) — ${loi.pourquoi}`);
    }
    assert.deepStrictEqual(reformulations, [],
      `LOI RÉ-EXPRIMÉE EN LIGNE — la classe deux-portes, payée cinq fois ici.\n`
      + `Une loi qui a un nom ne se ré-énonce pas : le second énoncé EST le trou, et c'est\n`
      + `celui que la revue suivante trouvera.\n`
      + reformulations.map((x) => `  · ${x}`).join('\n'));

    // ── [RV10] LA PORTE DES AFFIRMATIONS — ce garde-ci vise l'AUTEUR, pas le code ──────
    // Constat répété sur trois rounds, et jamais corrigé : QUATRE HIGH de cette campagne ne
    // viennent pas d'un bug mais d'une PHRASE que j'ai écrite — « démontré inoffensif », « le
    // store SÉRIALISE les acquisitions », « un vrai mort ne passe jamais là », « les deux
    // jumeaux sont symétriques ». Chaque fois le code était défendable et la justification
    // écrite à côté ne l'était pas. Une affirmation fausse est PIRE qu'un bug : elle laisse
    // les tests verts ET elle empêche le regard suivant de chercher là.
    // J'ai rangé la leçon en mémoire et je l'ai violée au round suivant : c'est un garde
    // COLLÉ MAIS MORT, exactement le défaut que ce module a payé dans son propre code.
    // Donc on en fait une PORTE. Règle : tout invariant de la spec qui porte un
    // QUANTIFICATEUR UNIVERSEL doit citer au moins un TÉMOIN qui existe réellement — ou
    // marquer explicitement `NON MESURÉ`, ce qui rend le trou VISIBLE au lieu de le laisser
    // passer pour une preuve. L'échappatoire fait partie du garde : une campagne honnête a
    // le droit d'avoir des affirmations non mesurées, pas le droit de les déguiser.
    const spec = await fs.promises.readFile(here + '../../docs/SPEC-13bis-durable-epoch.md', 'utf8');
    // les titres de TOUS les fichiers de test : un invariant peut être adossé ailleurs qu'ici
    const tousTitres = new Set(titres);
    for (const f of dossier.filter((n) => n.endsWith('.test.mjs') && n !== 'db-writer.test.mjs')) {
      try { for (const t of testsDe(arbre(await fs.promises.readFile(here + f, 'utf8')))) tousTitres.add(t); }
      catch { /* déjà signalé par la porte des seams ci-dessus */ }
    }
    const porteAilleurs = (a) => {
      const m = new RegExp(a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z0-9-])');
      for (const t of tousTitres) if (m.test(t)) return true;
      return false;
    };
    // [RV11] F2 : la liste ratait ONZE tournures sur douze (« en toute circonstance »,
    // « quel que soit », les doubles négations…) : huit invariants VIVANTS portaient un
    // universel invisible, dont INV-8.2 (la loi de clôture). Le vrai compte n'était pas 20
    // mais >= 28. Une liste de mots est toujours trop courte : on la fait large, quitte à
    // sur-signaler — un faux positif se marque, un faux négatif se paie.
    const UNIVERSEL = new RegExp([
      'jamais', 'toujours', 'aucun', 'aucune', 'inoffensif', 'impossible', 'par construction',
      'ne peut pas', 'ne peuvent pas', 'en toute circonstance', 'quel que soit', 'quelle que soit',
      'chaque fois', 'systématiquement', 'garanti', 'nécessairement', 'sans exception',
      'ne .{0,24} jamais', 'strictement interdit',
    ].join('|'), 'i');
    // un bloc d'invariant = de `**INV-` jusqu'au prochain `**INV-` ou au prochain titre `##`
    const blocs = spec.split(/(?=\*\*INV-)/).filter((b) => b.startsWith('**INV-'));
    assert.ok(blocs.length >= 20, `extraction des invariants cassée : ${blocs.length} blocs lus`);
    const nonAdosses = [];
    for (const b of blocs) {
      const corps = b.split(/\n## /)[0];
      const nom = (corps.match(/\*\*(INV-[0-9A-Za-z.]+)/) ?? [null, '?'])[1];
      if (!UNIVERSEL.test(corps)) continue;                     // pas d'affirmation universelle
      // [RV11] F3 : les deux échappatoires FUYAIENT — un « NON MESURÉ » écrit n'importe où
      // blanchissait le bloc, et le mot « RÉÉCRIT » exemptait une loi VIVANTE (ses trois
      // ancres effacées, garde vert). Une échappatoire doit être un MARQUEUR STRUCTURÉ.
      if (/\*\*NON MESURÉ/.test(corps)) continue;               // trou ASSUMÉ, structuré, visible
      if (/^\*\*INV-[0-9A-Za-z.]+ — RETIRÉ/.test(corps)) continue;   // ABROGÉ : son texte est de l'histoire
      const cites = [...corps.matchAll(/\bM-[A-Z0-9][A-Z0-9-]+/g)].map((m) => m[0]);
      if (cites.some((a) => porteAilleurs(a))) continue;
      // [RV11] : la porte ne comptait que les ancres `M-…`, alors que la spec cite souvent
      // ses témoins PAR TITRE. SIX invariants ont donc été marqués NON MESURÉ alors qu'ils
      // citaient un test RÉEL — un marquage faux est aussi grave que l'affirmation qu'il
      // prétend signaler. Les deux formes comptent désormais.
      const parTitre = [...corps.matchAll(/`([^`\n]{18,})`/g)].map((m) => m[1]);
      if (parTitre.some((c) => { for (const t of tousTitres) if (t.includes(c)) return true; return false; })) continue;
      nonAdosses.push(`${nom}${cites.length > 0 ? ` (cite ${cites.join(', ')} — aucun n'est un titre de test)` : ' (ne cite AUCUN témoin)'}`);
    }
    assert.deepStrictEqual(nonAdosses, [],
      `AFFIRMATION UNIVERSELLE SANS TÉMOIN — la faute qui a coûté quatre HIGH à cette campagne.\n`
      + `Chacun de ces invariants dit « jamais / toujours / aucun / par construction » sans qu'aucun\n`
      + `témoin RÉEL ne le porte. Mesurer, ou écrire « NON MESURÉ » pour que le trou se voie :\n`
      + nonAdosses.map((x) => `  · ${x}`).join('\n'));

    // ── le plancher de VOLUME, compté sur l'AST lui aussi ──────────────────────────────
    // Le motif de texte ratait les `test(` engendrés par boucle et comptait ceux qui sont
    // COMMENTÉS : deux erreurs de signe opposé, qui se compensaient par hasard.
    assert.ok(titres.length >= 155,
      `plancher de couverture SERRÉ : ${titres.length} tests (attendu >= 155 — un recul = un bloc perdu par un merge)`);

  });
});

describe('[RV4] F2 — la clôture d\'APRÈS de l\'adoption', () => {
  const iR3b = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  test('volée PENDANT son ACQUISITION : elle FOURCHE et relâche — jamais un writer servi — M-RV4-ADOPT-POST', async () => {
    // Mesuré avant (RV4 p1/p6-B) : l'adoption avait le stolen-check AVANT l'écriture et
    // RIEN après — volée PENDANT, elle rendait un `{writer}` (jamais une fourche), sans
    // release, après avoir écrit son jeton. Deux quantificateurs faux d'un coup :
    // INV-2bis.4bis(a) « volée ⇒ FOURCHE » et INV-2bis.2 « JAMAIS deux writers sur le même
    // jeton » (deux adoptions dérivant leur jeton de la MÊME lecture étaient toutes deux
    // servies). Le contrôle est `openDbWriter`, qui a ce check depuis [R41] F2.
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w0 = await openDbWriter({ store: mem, lockHost: locks });
    await w0.boot(iR3b);
    const before = { ...mem.peek().meta };
    w0.dispose();
    let perdu = false;
    let perdreRaw = () => {};
    const perdre = () => { perdu = true; perdreRaw(); };
    const lease = { lost: new Promise((r) => { perdreRaw = r; }), isLost: () => perdu, released: 0, release() { this.released += 1; } };   // [RV8] la perte est SYNCHRONE
    // le vol survient PENDANT l'écriture de la meta (après, il est trop tard pour le check
    // d'avant). [SEAM] fixture : cette écriture est devenue `acquireEpoch` — le seul geste
    // d'acquisition qui reste. La LOI jugée est inchangée : volée PENDANT ⇒ FOURCHE + release.
    const store = { ...mem, acquireEpoch: async (b, autorise) => { perdre(); await new Promise((r) => setImmediate(r)); return mem.acquireEpoch(b, autorise); } };
    const r = await adoptDbWriter({ store, lease, expectLine: before.line, expectDurableRev: 0, expectWrites: before.writes ?? 0, expectSnapRev: 0, expectSnapSeq: 0 });
    assert.ok('forked' in r, 'volée PENDANT son écriture ⇒ FOURCHE (avant : un {writer} servi)');
    assert.strictEqual(lease.released, 1, 'et le lease est relâché exactement une fois (avant : zéro)');
  });
});

describe('[SEAM] la FAMILLE des cinq fenêtres, fermée par CONSTRUCTION — le jeton n\'est plus calculé par un writer', () => {
  const iSeam = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);

  // ── (a) LE STORE ASSIGNE : deux acquéreurs ne partagent JAMAIS un jeton ──────────────────
  test('deux acquisitions DOS À DOS, sans lecture entre elles, prennent des jetons DISTINCTS — M-SEAM-ASSIGN', async () => {
    // C\'était la racine de [RV5] F1 : deux acquéreurs qui dérivaient leur jeton de la MÊME
    // lecture calculaient le MÊME, et la loi ne pouvait plus les séparer (jeton ÉGAL, ligne
    // qui avance sous l\'adopté ⇒ 0/4 compacts, briqué à vie). Ils ne CALCULENT plus.
    const store = createMemoryDurableStore();
    const [a, b, c] = await Promise.all([store.acquireEpoch(true), store.acquireEpoch(true), store.acquireEpoch(true)]);
    assert.deepStrictEqual([a.fence, b.fence, c.fence], [1, 2, 3], 'trois acquisitions concurrentes, trois jetons — jamais deux fois le même');
    assert.deepStrictEqual([a.line, b.line, c.line], [1, 2, 3], 'et trois époques : chacune DOMINE ce que le disque portait à SON tour');
    assert.strictEqual(store.peek().meta.fence, 3, 'le disque porte le dernier — un seul acquéreur est vivant à la fin');
  });

  test('l\'adoption prend un JETON neuf sans toucher à sa ligne, et le dernier acquéreur seul écrit — M-SEAM-ADOPT-TOKEN', async () => {
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w0 = await openDbWriter({ store, lockHost: locks });
    await w0.boot(iSeam);
    await w0.compact(liveFold(1), 0);                // D0 = {line:1, writes:1, fence:1}
    const D0 = { ...store.peek().meta };
    w0.dispose();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const r = await adoptDbWriter({ store, lease, expectLine: D0.line, expectDurableRev: 0, expectWrites: D0.writes, expectSnapRev: store.peek().snapshot.rev, expectSnapSeq: store.peek().snapshot.seq ?? 0 });
    assert.ok('writer' in r, 'l\'adoption est LÉGITIME (le disque n\'a pas bougé)');
    assert.strictEqual(store.peek().meta.fence, D0.fence + 1, 'elle a pris un jeton NEUF');
    assert.strictEqual(store.peek().meta.line, D0.line, 'et GARDÉ sa ligne — son contrat (INV-8.14)');
    // l\'octet tardif que le mort peut RÉELLEMENT avoir en vol : son propre re-stamp de compact
    await assert.rejects(() => store.writeMeta({ line: D0.line, writes: D0.writes + 1, fence: D0.fence }), /regresses/,
      'le seul octet qu\'un mort peut encore émettre porte SON jeton, périmé ⇒ REFUSÉ par une seule égalité');
    // et l\'adopté n\'est PAS briqué : c\'était le dommage mesuré de [RV5] F1 (0/4)
    for (let i = 0; i < 4; i++) await r.writer.compact(liveFold(1), 0);
    assert.strictEqual(store.peek().meta.writes, D0.writes + 4, '4/4 compacts acceptés (avant : 0/4, briqué à vie)');
    r.writer.dispose();
  });

  // ── (b) LA LOI EST UNE ÉGALITÉ : plus de CAS, plus de sens, plus de saturation ───────────
  test('CONTRÔLE : le PORTEUR re-stampe (ÉGAL) et rien d\'autre ne passe — ni +1, ni +2, ni un recul — M-SEAM-EQUALITY', async () => {
    // [RV5] posait un CAS (« +1 exactement ») parce qu\'un acquéreur écrivait son jeton par
    // `writeMeta`. Aucun ne le fait plus : `writeMeta` n\'est plus qu\'un re-stamp de porteur,
    // donc la loi n\'a plus qu\'une question à poser. Un « +1 » y est désormais REFUSÉ —
    // c\'est le point : une acquisition ne passe plus par cette porte.
    const store = createMemoryDurableStore();
    await store.writeMeta({ line: 1, writes: 0, fence: 4 });
    await store.writeMeta({ line: 1, writes: 1, fence: 4 });   // re-stamp du porteur
    assert.strictEqual(store.peek().meta.fence, 4, 'ÉGAL : toujours légal');
    await assert.rejects(() => store.writeMeta({ line: 2, writes: 1, fence: 5 }), /regresses/, 'un +1 non plus : une acquisition n\'emprunte plus cette porte');
    await assert.rejects(() => store.writeMeta({ line: 3, writes: 1, fence: 7 }), /regresses/, 'un SAUT n\'a aucun producteur');
    await assert.rejects(() => store.writeMeta({ line: 3, writes: 1, fence: 3 }), /regresses/, 'un RECUL non plus');
    assert.deepStrictEqual(store.peek().meta, { line: 1, writes: 1, fence: 4 }, 'le disque n\'a bougé que sous le porteur');
  });

  test('l\'ACQUISITION, elle, passe toujours — y compris le repli d\'époque à saturation — M-SEAM-SATURATION', async () => {
    // [RV6] F1 : à l\'époque saturée, `epochSaturated` désarme `lineRegresses`, et le repli
    // {line: MAX ⇒ 1} devait rester LÉGAL sans rouvrir la fenêtre. Le producteur du repli
    // est l\'acquisition — qui ne traverse plus la loi : le repli et le jeton neuf sont
    // écrits par la MÊME transaction, il n\'y a plus rien à arbitrer.
    const MAX = Number.MAX_SAFE_INTEGER;
    const store = createMemoryDurableStore();
    await store.writeMeta({ line: MAX, writes: 0, fence: 3 });
    const a = await store.acquireEpoch(true);
    assert.strictEqual(a.line, 1, 'axe épuisé ⇒ espace NEUF ([R43] F3) : le repli est ADMIS');
    assert.strictEqual(a.fence, 4, 'et le jeton avance dans le MÊME geste — jamais un repli sans jeton neuf');
    assert.deepStrictEqual(store.peek().meta, { line: 1, writes: 0, fence: 4 }, 'une seule écriture, les deux axes ensemble');
    // et le jeton SATURÉ replie aussi, sans que la loi ne s\'en trouve affaiblie (ÉGALITÉ)
    const s2 = createMemoryDurableStore();
    await s2.writeMeta({ line: 1, writes: 0, fence: MAX });
    const b = await s2.acquireEpoch(true);
    assert.strictEqual(b.fence, 1, 'le jeton replie à 1 — sans danger : la loi est une ÉGALITÉ, pas une monotonie');
    await assert.rejects(() => s2.writeMeta({ line: 2, writes: 0, fence: MAX }), /regresses/, 'et le porteur du jeton SATURÉ, désormais périmé, est refusé');
  });

  test('à l\'époque SATURÉE le VIVANT n\'est jamais accusé par sa propre loi — M-SEAM-LIVING', async () => {
    // Le dommage MESURÉ de [RV6] F1 : 3/3 persists mais 0/4 compacts, fenced()=false,
    // journal jamais tronqué, promotion abandonnée en silence — « the law accuses the living ».
    const MAX = Number.MAX_SAFE_INTEGER;
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    await store.writeMeta({ line: MAX - 1, writes: 0 });
    const wSat = await openDbWriter({ store, lockHost: locks });   // franchissement LÉGAL
    assert.strictEqual(wSat.line(), MAX, 'précondition : l\'époque est saturée par un bump NORMAL');
    await wSat.boot(iSeam);
    await wSat.compact(liveFold(1), 0);
    const meta = { ...store.peek().meta };
    wSat.dispose();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const r = await adoptDbWriter({ store, lease, expectLine: meta.line, expectDurableRev: 0, expectWrites: meta.writes, expectSnapRev: store.peek().snapshot.rev, expectSnapSeq: store.peek().snapshot.seq ?? 0 });
    assert.ok('writer' in r, 'l\'adoption est légitime');
    for (let i = 0; i < 4; i++) await r.writer.compact(liveFold(1), 0);
    assert.strictEqual(store.peek().meta.writes, meta.writes + 4, '4/4 compacts du vivant (avant : 0/4, accusé par sa propre loi)');
    assert.strictEqual(store.peek().meta.line, meta.line, 'et la ligne du disque est intacte sous lui');
    r.writer.dispose();
  });

  // ── (c) PLUS D\'INTERVALLE : l\'octet d\'un mort ne peut plus empoisonner une acquisition ──
  // [RV8] F6 (RV8-B) : il n'y a que DEUX instants, pas trois. « PENDANT » était un
  // troisième test dont l'octet atterrissait strictement AVANT `mem.acquireEpoch` — le
  // libellé promettait un instant que l'atomicité rend INATTEIGNABLE par construction.
  // Trois tests pour deux instants, c'est une couverture qui se compte elle-même en double.
  // [RV10] F3 : la boucle est DÉROULÉE. Un titre engendré par INTERPOLATION ne peut porter
  // aucune ancre littérale — les quasis d'un template ne contiennent pas ce qui est dans les
  // trous. Le plancher devait donc faire une exception « préfixe » pour ce bloc, et cette
  // exception était abusable (un `-` final désarme une ancre) ET aveugle (retirer l'UN des
  // deux instants laissait le préfixe satisfait par l'autre : témoin perdu, plancher vert).
  // Deux instants, deux tests, deux ancres LITTÉRALES : l'exception disparaît avec la boucle.
  const sceneNoInterval = async (quand) => {
    // [RV7] F1 : l'octet atterrissait pendant le `readSnapshot` de l'open — le SEUL await
    // entre sa lecture et son écriture — et sa ligne « avançait » sous un jeton devenu
    // ÉGAL ; ma clause refusait alors la fondation d'un open VIVANT (voie legacy :
    // readOnly=true, LECTEUR POUR LA VIE DU DOCUMENT, tout perdu au rechargement).
    // Cet await n'existe plus : l'acquisition lit et écrit dans UNE transaction. Le moment
    // où l'octet atterrit ne peut donc plus rien changer — c'est la propriété.
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w0 = await openDbWriter({ store: mem, lockHost: locks });
    await w0.boot(iSeam);
    await w0.compact(liveFold(1), 0);                     // D0 = {line:1, writes:1, fence:1}
    const D0 = { ...mem.peek().meta };
    w0.dispose();
    // l'octet EN VOL d'une promotion morte : le re-stamp de compact qu'elle avait émis
    const octet = () => mem.writeMeta({ line: D0.line, writes: D0.writes + 1, fence: D0.fence }).catch(() => 'refusé');
    if (quand === 'AVANT') await octet();
    const w1 = await openDbWriter({ store: mem, lockHost: locks });
    if (quand === 'APRÈS') assert.strictEqual(await octet(), 'refusé', 'après l\'acquisition, l\'octet du mort est REFUSÉ : son jeton est périmé');
    assert.notStrictEqual(w1, null, 'le writer VIVANT est SERVI (avant : throw ⇒ readOnly à vie, tous les gestes perdus)');
    assert.strictEqual(w1.line(), D0.line + 1, 'et sa ligne DOMINE le disque');
    await w1.boot(iSeam);
    await w1.compact(liveFold(2), 0);
    assert.deepStrictEqual(mem.peek().snapshot.state, liveFold(2), 'il écrit — la session n\'est pas perdue');
    w1.dispose();
  };
  test('l\'octet en vol d\'une promotion morte atterrit AVANT l\'acquisition : le VIVANT est servi — M-SEAM-NO-INTERVAL-AVANT', async () => {
    await sceneNoInterval('AVANT');
  });
  test('l\'octet en vol d\'une promotion morte atterrit APRÈS l\'acquisition : le VIVANT est servi — M-SEAM-NO-INTERVAL-APRES', async () => {
    await sceneNoInterval('APRÈS');
  });

  test('les DEUX stores acquièrent d\'UNE SEULE VOIX — même époque, même jeton, même record rendu — M-SEAM-PARITY', async () => {
    // Le seam ajoute une PRIMITIVE au store : elle a donc deux implémentations, et la
    // classe deux-portes ([R39] / leçon 35) a déjà été payée QUATRE fois dans cette
    // campagne. Les deux passent par `computeEpoch` (SSOT) — ce témoin le MESURE, sur les
    // trois régimes qui distinguent les portes : disque vierge, disque dominé par le
    // RECORD ([R45]), et adoption (`bumpLine: false`, qui garde la ligne).
    const { createIdbDurableStore } = await import('./idb-durable-store.ts');
    const { indexedDB, IDBKeyRange } = await import('fake-indexeddb');
    const env = { open: (n, v) => indexedDB.open(n, v), upperBound: (x) => IDBKeyRange.upperBound(x) };
    let dbN = 0;
    for (const [regime, seed] of [
      ['disque vierge', async () => {}],
      ['régime normal', async (s) => { await s.writeMeta({ line: 2, writes: 3 }); await s.writeSnapshot({ rev: 4, state: { tag: 'p' }, line: 2 }); }],
      // le record qui DOMINE la meta, par la construction ÉTAGÉE légale de [R46] (le
      // rollback relaxed modélisé en VÉRITÉ de store, pas par un wrapper de lecture)
      ['record qui DOMINE la meta', async (s) => {
        await s.writeMeta({ line: Number.MAX_SAFE_INTEGER, writes: 3 });
        await s.writeSnapshot({ rev: 4, state: { tag: 'p' }, line: Number.MAX_SAFE_INTEGER });
        await s.writeMeta({ line: 5, writes: 3 });
      }],
      ['meta POURRIE (pourri = ABSENT, la porte SSOT)', async (s) => { await s.writeMeta({ line: '5', writes: 3 }); }],
    ]) {
      for (const bumpLine of [true, false]) {
        const mem = createMemoryDurableStore();
        const idb = createIdbDurableStore(env, `wos-seam-parity-${dbN++}`);
        await seed(mem); await seed(idb);
        const a = await mem.acquireEpoch(bumpLine);
        const b = await idb.acquireEpoch(bumpLine);
        assert.deepStrictEqual(
          { line: b.line, writes: b.writes, fence: b.fence },
          { line: a.line, writes: a.writes, fence: a.fence },
          `${regime} / bumpLine=${bumpLine} : une seule VOIX (deux formulations = la classe deux-portes)`);
        assert.deepStrictEqual(await idb.readMeta(), await mem.readMeta(), `${regime} / bumpLine=${bumpLine} : et le MÊME octet sur le disque`);
        assert.deepStrictEqual(b.snapshot ?? null, a.snapshot ?? null, `${regime} / bumpLine=${bumpLine} : le record rendu est celui LU dans la transaction`);
        idb.close();
      }
    }
  });

  test('IDB : l\'acquisition est UNE transaction readwrite STRICT sur [meta, snapshot] — M-SEAM-IDB-STRICT', async () => {
    // s3bis-p3 : un bump d'époque en durabilité `relaxed` peut être ROLLBACK par l'OS, et
    // le writer suivant RÉGÉNÈRE la même ligne (réutilisation servie — le trou même que
    // l'époque ferme). Le seam déplace ce bump : la propriété doit le suivre, et la tx doit
    // porter LES DEUX stores, sans quoi la lecture du record ne serait pas atomique avec
    // l'écriture de la meta ([R46] F1) — c'est-à-dire sans quoi le remède n'en serait pas un.
    const { indexedDB, IDBKeyRange } = await import('fake-indexeddb');
    const { createIdbDurableStore } = await import('./idb-durable-store.ts');
    const vues = [];
    const spyDb = (d) => ({
      objectStoreNames: d.objectStoreNames,
      createObjectStore: (n, o) => d.createObjectStore(n, o),
      close: () => d.close(),
      transaction: (stores, mode, opts) => {
        if (mode === 'readwrite') vues.push([[...stores].sort().join('+'), opts?.durability ?? 'default']);
        return d.transaction(stores, mode, opts);
      },
    });
    const env = {
      upperBound: (x) => IDBKeyRange.upperBound(x),
      open: (n, v) => {
        const req = indexedDB.open(n, v);
        const wrap = { onupgradeneeded: null, onsuccess: null, onerror: null, error: null, result: null };
        req.onupgradeneeded = () => { wrap.result = spyDb(req.result); wrap.onupgradeneeded?.(); };
        req.onsuccess = () => { wrap.result = spyDb(req.result); wrap.onsuccess?.(); };
        req.onerror = () => { wrap.error = req.error; wrap.onerror?.(); };
        return wrap;
      },
    };
    const store = createIdbDurableStore(env, 'wos-seam-strict');
    await store.acquireEpoch(true);
    assert.deepStrictEqual(vues, [['meta+snapshot', 'strict']],
      'UNE seule transaction, sur les DEUX stores, en STRICT — pas deux tx, pas relaxed');
    store.close();
  });

  test('un open PERDANT n\'acquiert PAS : il ne PÉRIME pas le jeton du vainqueur déjà servi — M-SEAM-LOSER-NO-ACQUIRE', async () => {
    // TROUVÉ PAR LE BANC (mutant S11 SURVIVANT), puis MESURÉ : la clôture d'AVANT de l'open
    // était DEAD CODE — le tracker `stolen` est armé sans aucun await avant le check, donc
    // il ne pouvait jamais être vrai. Conséquence, sur le remède LUI-MÊME : un perdant volé
    // pendant `lockHost.acquire` acquérait quand même, prenait le jeton SUIVANT et PÉRIMAIT
    // celui du vainqueur DÉJÀ SERVI. Mesuré : jeton du vainqueur 1, disque à 2, 0 compact
    // accepté / 4 refusés, fenced()=false, zéro signal — la forme EXACTE de RV5/RV6.
    // La leçon : l'acquisition n'est plus « tardive » (elle est atomique) mais elle peut
    // être NON AUTORISÉE. Atomique ≠ autorisé — les deux se paient séparément.
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    let relacher = () => {};
    const porte = new Promise((r) => { relacher = r; });
    const hostLent = { acquire: async (n) => { const l = await locks.acquire(n); await porte; return l; }, steal: (n) => locks.steal(n) };
    const perdant = openDbWriter({ store: mem, lockHost: hostLent });   // se gare DANS `acquire`
    await new Promise((r) => setImmediate(r));
    locks.steal(WRITER_LOCK_NAME);
    const vainqueur = await openDbWriter({ store: mem, lockHost: locks });
    await vainqueur.boot(iSeam);
    const jeton = mem.peek().meta.fence;
    relacher();                                      // le perdant reprend MAINTENANT
    assert.strictEqual(await perdant, null, 'le perdant est LECTEUR');
    assert.strictEqual(mem.peek().meta.fence, jeton,
      'et il n\'a RIEN acquis : le jeton du vainqueur est intact (avant : 1 ⇒ 2, le vivant périmé par le perdant)');
    for (let i = 0; i < 4; i++) await vainqueur.compact(liveFold(1), 0);
    assert.strictEqual(mem.peek().meta.writes, 4, '4/4 compacts du vainqueur (avant : 0/4, fenced()=false, zéro signal)');
    vainqueur.dispose();
  });

  // ── [RV8] LES TÉMOINS DU CAS D'AUTORISATION — sur un store dont l'acquisition NE COMMET
  // PAS SYNCHRONEMENT À L'APPEL. C'est LA règle de témoin du round : `createMemoryDurableStore`
  // commet dans le même job que l'appel, il est donc STRUCTURELLEMENT incapable de produire
  // une inversion d'ordre entre deux acquisitions — aucune loi d'ORDRE ne peut y être
  // témoignée, et c'est pour ça que le trou est passé (M-SEAM-LOSER-NO-ACQUIRE est vrai et
  // aveugle). `lentStore` modélise ce que fait le vrai store : `await db()` AVANT la tx.
  const lentStore = (mem, tours = 6) => ({
    ...mem,
    acquireEpoch: async (b, autorise) => {           // la latence vit AVANT la transaction, comme `await db()`
      for (let i = 0; i < tours; i++) await new Promise((r) => setImmediate(r));
      return mem.acquireEpoch(b, autorise);
    },
  });

  test('un perdant garé AVANT sa transaction ne PÉRIME plus le jeton du vainqueur déjà servi — M-RV8-CAS-AUTORISATION', async () => {
    // MESURÉ AVANT (RV8-A F1 / RV8-B F4, deux repros indépendantes, dont une sur le vrai
    // store IDB et l'adaptateur de lock de production) : au moment du check `stolen` du
    // perdant, sa transaction N'EXISTE PAS ENCORE — elle naît après `await db()`, et sur la
    // PREMIÈRE opération d'un contexte c'est un `indexedDB.open()` (le boot de prod, fenêtre
    // mesurée à 8 tours). Le vol + l'acquisition COMPLÈTE du vainqueur tiennent dedans, la
    // tx du perdant est créée APRÈS et commet APRÈS : jeton du vainqueur périmé, 0/4
    // compacts, `fenced()=false`, journal jamais tronqué, ZÉRO signal, pour la vie du
    // document. « le store sérialise les acquisitions » était vrai des TRANSACTIONS, pas
    // des ACQUISITIONS — c'était un ARGUMENT, pas une mesure, et il était faux.
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const perdant = openDbWriter({ store: lentStore(mem), lockHost: locks });   // se gare AVANT sa tx
    await new Promise((r) => setImmediate(r));
    locks.steal(WRITER_LOCK_NAME);                   // volé PENDANT qu'il est garé
    const vainqueur = await openDbWriter({ store: mem, lockHost: locks });
    await vainqueur.boot(iSeam);
    const avantLePerdant = { ...mem.peek().meta };
    assert.strictEqual(await perdant, null, 'le perdant est LECTEUR');
    // [RV9] F4 : l'assertion FORTE vit ICI — c'est la seule scène où le perdant est
    // réellement GARÉ devant sa transaction, donc la seule où « il n'a RIEN écrit »
    // discrimine. Dans M-R41-OPEN-GLUE-DOMINE, où elle avait été remise, le perdant
    // n'atteint aucune opération de store : elle y était vraie sans rien prouver.
    assert.deepStrictEqual(mem.peek().meta, avantLePerdant,
      'et son acquisition n\'a RIEN commis — le disque est EXACTEMENT celui du vainqueur (avant : périmé par une tx créée après la sienne)');
    for (let i = 0; i < 4; i++) await vainqueur.compact(liveFold(1), 0);
    assert.strictEqual(mem.peek().meta.writes, 4, '4/4 compacts du vainqueur (avant : 0/4, fenced()=false, zéro signal)');
    assert.strictEqual(vainqueur.fenced(), false, 'et il n\'est ni fencé ni briqué');
    vainqueur.dispose();
  });

  test('l\'ADOPTION garée avant sa transaction ne périme pas non plus — le jumeau — M-RV8-CAS-ADOPTION', async () => {
    // RV8-A F2 : le commentaire « le jeton déjà pris n'est pas un dommage : AUCUN writer ne
    // le porte » était mesuré FAUX — une adoption volée pendant son acquisition périmait un
    // `openDbWriter` concurrent DÉJÀ SERVI (vainqueur 0/4, fenced()=false).
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w0 = await openDbWriter({ store: mem, lockHost: locks });
    await w0.boot(iSeam);
    await w0.compact(liveFold(1), 0);
    const base = { ...mem.peek().meta };
    const snap0 = mem.peek().snapshot;
    w0.dispose();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const adoption = adoptDbWriter({ store: lentStore(mem), lease, expectLine: base.line, expectDurableRev: 0, expectWrites: base.writes, expectSnapRev: snap0.rev, expectSnapSeq: snap0.seq ?? 0 });
    await new Promise((r) => setImmediate(r));
    locks.steal(WRITER_LOCK_NAME);                   // l'adoption est volée pendant qu'elle est garée
    const vainqueur = await openDbWriter({ store: mem, lockHost: locks });
    assert.notStrictEqual(vainqueur, null, 'le vainqueur prend le rôle');
    const jeton = mem.peek().meta.fence;
    assert.ok('forked' in await adoption, 'l\'adoption perdante FOURCHE (son contrat)');
    assert.strictEqual(mem.peek().meta.fence, jeton, 'et n\'a PAS commis : le jeton du vainqueur est intact');
    await vainqueur.boot(iSeam);
    for (let i = 0; i < 4; i++) await vainqueur.compact(liveFold(1), 0);
    assert.strictEqual(vainqueur.fenced(), false, '4/4 : le vainqueur n\'est pas briqué (avant : 0/4)');
    vainqueur.dispose();
  });

  test('PÉRIMÉ ⇒ FAIL-STOP BRUYANT : le writer se FENCE, il ne se reprend jamais — M-RV9-PERIMAGE-FAILSTOP', async () => {
    // RV8 avait fait poser ici une CEINTURE : « périmé malgré tout, le vivant SE REPREND au
    // lieu d'être briqué ». RV9 l'a mesurée comme un TROU, et le dilemme n'a pas de
    // troisième branche : la reprise était gardée par `!lease.isLost()`, or le résiduel EST
    // par définition l'instant où `isLost()` est FAUX pour un mort. Si le résiduel n'existe
    // pas, la reprise est du code mort ; s'il existe, elle laisse un MORT ressusciter.
    // Mesuré : le compact du mort RÉUSSISSAIT — jeton du vivant repris (2→3), image périmée
    // ÉCRASANT celle du successeur au MÊME rev, `fenced()` faux des deux côtés (donc aucun
    // supersede) : rollback silencieux d'un geste durable.
    // La réponse est celle du module partout ailleurs (doctrine p13) : on ne prétend pas
    // distinguer ce qui n'est pas distinguable — on CONSTATE que le jeton du disque n'est
    // plus le nôtre, et on FAIL-STOP. Bruyant, borné, convergent : `hub-core` supersede,
    // le realm draine, le boot suivant DOMINE.
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w = await openDbWriter({ store: mem, lockHost: locks });
    await w.boot(iSeam);
    const avant = { ...mem.peek().meta };
    await mem.acquireEpoch(true);                    // un acquéreur périme le jeton (le résiduel, en VÉRITÉ DE STORE)
    const apres = { ...mem.peek().meta };
    assert.notStrictEqual(apres.fence, avant.fence, 'précondition : le jeton est PÉRIMÉ');
    await assert.rejects(() => w.compact(liveFold(1), 0), /regresses/, 'le compact échoue');
    assert.strictEqual(w.fenced(), true,
      'et le writer se FENCE — c\'est le signal que hub-core attend pour superseder (avant : fenced()=false, zéro signal)');
    assert.strictEqual(mem.peek().meta.fence, apres.fence, 'et il n\'a RIEN ré-acquis (avant : il prenait le jeton suivant)');
    w.dispose();
  });

  test('un MORT non encore notifié n\'ÉCRASE PLUS l\'image du vivant au MÊME rev — M-RV9-MORT-SANS-RESURRECTION', async () => {
    // La scène EXACTE de RV9-A F1, sur le chemin NOMMÉ où « égal passe » : le drain legacy,
    // `promote()` qui compacte à bootRev CONSTANT, la réparation de boot au même `b.rev`.
    // Le host modélise le résiduel RÉEL : le lease est évincé, mais `isLost()` reste FAUX
    // (la plateforme ne nous l'a pas encore dit) — c'est là, et seulement là, que le mort
    // avait un chemin d'écriture.
    const mem = createMemoryDurableStore();
    const leases = new Map();
    const locks = {
      async acquire(name) {
        if (leases.has(name)) return null;
        let resoudre = () => {};
        const lost = new Promise((r) => { resoudre = r; });
        let perdu = false;
        const l = { lost, isLost: () => perdu, release() { leases.delete(name); perdu = true; resoudre(); },
          _evincerSansNotifier() { leases.delete(name); } };   // évincé, JAMAIS notifié : le résiduel
        leases.set(name, l);
        return l;
      },
      evincer(name) { leases.get(name)?._evincerSansNotifier(); },
    };
    const mort = await openDbWriter({ store: mem, lockHost: locks });
    const b = await mort.boot(iSeam);
    await mort.compact(liveFold(1), b.rev);
    locks.evincer(WRITER_LOCK_NAME);                 // le rôle lui est retiré — il ne le sait pas
    const vivant = await openDbWriter({ store: mem, lockHost: locks });
    await vivant.boot(iSeam);
    await vivant.compact(liveFold(3), b.rev);        // MÊME rev, image DIFFÉRENTE
    const imageDuVivant = mem.peek().snapshot.state;
    const jetonDuVivant = mem.peek().meta.fence;
    await assert.rejects(() => mort.compact(liveFold(1), b.rev), /regresses/,
      'le mort est REFUSÉ (avant : son compact réussissait entièrement)');
    assert.strictEqual(mort.fenced(), true, 'et il se FENCE — le signal existe');
    assert.deepStrictEqual(mem.peek().snapshot.state, imageDuVivant,
      'l\'image durable du VIVANT survit (avant : ÉCRASÉE au même rev — rollback silencieux)');
    assert.strictEqual(mem.peek().meta.fence, jetonDuVivant, 'et son jeton n\'a pas été repris (avant : 2 → 3)');
    for (let i = 0; i < 4; i++) await vivant.compact(liveFold(3), b.rev);
    assert.strictEqual(vivant.fenced(), false, '4/4 : le vivant, lui, n\'est ni briqué ni fencé');
    vivant.dispose();
  });

  test('IDB : le veto d\'autorisation REFUSE, ne laisse RIEN atterrir, et la base reste utilisable — M-RV9-IDB-VETO', async () => {
    // RV9-B F1 (HIGH) : la cure n°1 de RV8 (« l\'autorisation se lit DANS la transaction »)
    // n\'était instrumentée que du côté MIROIR. Mesuré : le mutant qui SUPPRIME le veto IDB
    // survivait au gate ENTIER (2301/2301) — sur le seul store que le navigateur exécute.
    // Le code était juste ; c\'est la PREUVE qui manquait. Classe RV4-F1, à l\'identique.
    const { createIdbDurableStore } = await import('./idb-durable-store.ts');
    const { indexedDB, IDBKeyRange } = await import('fake-indexeddb');
    const env = { open: (n, v) => indexedDB.open(n, v), upperBound: (x) => IDBKeyRange.upperBound(x) };
    const store = createIdbDurableStore(env, 'wos-rv9-idb-veto');
    await store.acquireEpoch(true);                          // une première acquisition légitime
    const avant = await store.readMeta();
    let autorise = false;
    await assert.rejects(() => store.acquireEpoch(true, () => autorise), /acquisition refusée/,
      'le veto parle SA voix — jamais un « transaction aborted » nu, indiscernable d\'un quota');
    assert.deepStrictEqual(await store.readMeta(), avant,
      'et RIEN n\'a atterri : l\'abort rejette la transaction ENTIÈRE (sans lui, le perdant commet)');
    autorise = true;
    const ok = await store.acquireEpoch(true, () => autorise);
    assert.strictEqual(ok.fence, avant.fence + 1, 'la base VIT après l\'abort — l\'acquisition suivante aboutit');
    assert.strictEqual((await store.readMeta()).fence, avant.fence + 1, 'et atterrit');
    store.close();
  });

  test('IDB ≡ MIROIR sur le veto : même refus, même voix, même disque — M-RV9-VETO-PARITE', async () => {
    // Le veto est la SECONDE incarnation d\'une même loi : la classe deux-portes ([R39] /
    // leçon 35) a déjà été payée quatre fois dans cette campagne. Les deux portes se mesurent
    // ENSEMBLE, sur la même scène, ou l\'une des deux dérive en silence.
    const { createIdbDurableStore } = await import('./idb-durable-store.ts');
    const { indexedDB, IDBKeyRange } = await import('fake-indexeddb');
    const env = { open: (n, v) => indexedDB.open(n, v), upperBound: (x) => IDBKeyRange.upperBound(x) };
    const idb = createIdbDurableStore(env, 'wos-rv9-veto-parite');
    const mem = createMemoryDurableStore();
    const refus = [];
    for (const st of [mem, idb]) {
      await st.acquireEpoch(true);
      const avant = await st.readMeta();
      try { await st.acquireEpoch(true, () => false); refus.push('ACCEPTÉ'); }
      catch (e) { refus.push(`${e.name}:${/acquisition refusée/.test(String(e.message))}`); }
      assert.deepStrictEqual(await st.readMeta(), avant, 'aucun des deux ne laisse atterrir');
    }
    assert.deepStrictEqual(refus, ['UnauthorizedAcquisitionError:true', 'UnauthorizedAcquisitionError:true'],
      'une seule VOIX, un seul type d\'erreur — pas deux formulations');
    idb.close();
  });

  test('CONTRÔLE : une VRAIE panne de store ne fence PAS — le constat LIT le disque, il ne devine pas — M-RV9-PANNE-NE-FENCE-PAS', async () => {
    // La contrepartie indispensable : si le fail-stop tirait sur TOUT refus, la doctrine
    // p23/p25 (re-tentative du drain après un quota transitoire) mourrait avec lui — et un
    // writer parfaitement légitime perdrait sa session sur un hoquet de disque.
    const mem = createMemoryDurableStore();
    let casser = false;
    const store = { ...mem, writeMeta: async (m) => { if (casser) throw new Error('QuotaExceededError'); return mem.writeMeta(m); } };
    const w = await openDbWriter({ store, lockHost: createMemoryLockHost() });
    await w.boot(iSeam);
    casser = true;
    await assert.rejects(() => w.compact(liveFold(1), 0), /Quota/, 'la panne remonte telle quelle');
    assert.strictEqual(w.fenced(), false,
      'et le writer n\'est PAS fencé : le disque porte TOUJOURS son jeton, donc ce n\'est pas un périmage');
    casser = false;
    await w.compact(liveFold(1), 0);
    assert.deepStrictEqual(mem.peek().snapshot.state, liveFold(1), 'et sa re-tentative aboutit (p23/p25 intacts)');
    w.dispose();
  });

  test('ADOPTION : notification EN RETARD — sa garde tient aussi par la vérité SYNCHRONE — M-RV10-ADOPT-GARDE-SYNCHRONE', async () => {
    // [RV10] F6 (RV10-B) : le terme `isLost()` de la garde d'AUTORISATION n'avait de témoin
    // que du côté OPEN — côté ADOPTION il survivait au gate entier. C'est la classe
    // deux-portes ([R39] / leçon 35), et sur le chemin de PROMOTION de production : le lease
    // que `hub-worker-main` passe à `adoptDbWriter` est le lease TOMBSTONE, dont la
    // notification traverse un aller-retour inter-contextes. Le jumeau se témoigne.
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w0 = await openDbWriter({ store: mem, lockHost: locks });
    await w0.boot(iSeam);
    await w0.compact(liveFold(1), 0);
    const base = { ...mem.peek().meta };
    const snap0 = { ...mem.peek().snapshot };
    w0.dispose();
    const lent = hostNotifLente(8);                  // `isLost()` vrai tout de suite, `lost` dans 8 tours
    const lease = await lent.acquire(WRITER_LOCK_NAME);
    lent.steal(WRITER_LOCK_NAME);                    // le rôle lui est retiré ; son tracker l'ignore
    const jeton = mem.peek().meta.fence;
    const r = await adoptDbWriter({ store: mem, lease, expectLine: base.line, expectDurableRev: snap0.rev, expectWrites: base.writes, expectSnapRev: snap0.rev, expectSnapSeq: snap0.seq ?? 0 });
    assert.ok('forked' in r, 'l\'adoption FOURCHE — sa garde a lu la vérité synchrone, pas son tracker en retard');
    assert.strictEqual(mem.peek().meta.fence, jeton, 'et elle n\'a RIEN acquis : le jeton du disque est intact');
  });

  test('CONTRÔLE : un MORT déjà notifié ne peut rien écrire — le fail-stop est en amont — M-RV8-REPRISE-GARDE', async () => {
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const mort = await openDbWriter({ store: mem, lockHost: locks });
    await mort.boot(iSeam);
    locks.steal(WRITER_LOCK_NAME);                   // il est MORT (isLost() vrai, synchrone)
    const vivant = await openDbWriter({ store: mem, lockHost: locks });
    await vivant.boot(iSeam);
    const jeton = mem.peek().meta.fence;
    await assert.rejects(() => mort.compact(liveFold(1), 0), /fenced/, 'le mort échoue — il ne se reprend JAMAIS');
    assert.strictEqual(mem.peek().meta.fence, jeton, 'et il n\'a pas volé le jeton du vivant');
    vivant.dispose();
  });

  test('la PERTE se lit SYNCHRONEMENT — sinon aucun veto ne peut se prononcer à temps — M-RV8-ISLOST-SYNC', async () => {
    // RV8-A F4 : `lost.then(cb)` met `cb` dans la file de microtâches ; sur l'adaptateur
    // EXPÉDIÉ (`createWebLocksHost`) `lost` est en plus une promesse NEUVE résolue depuis un
    // `.catch()`, donc à DEUX sauts du signal plateforme — le check d'acquisition ne tirait
    // à AUCUNE profondeur d'attente (0→10). Un drapeau posé dans le MÊME job que le signal
    // est la seule vérité qu'une transaction de store puisse consulter.
    const locks = createMemoryLockHost();
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    assert.strictEqual(lease.isLost(), false, 'un lease tenu n\'est pas perdu');
    locks.steal(WRITER_LOCK_NAME);
    assert.strictEqual(lease.isLost(), true, 'la perte est vraie IMMÉDIATEMENT — aucune microtâche entre le vol et sa lecture');
    const l2 = await locks.acquire(WRITER_LOCK_NAME);
    l2.release();
    assert.strictEqual(l2.isLost(), true, 'WRITER : un release compte aussi comme une perte — `lost` s\'y résout aussi');
    // ⚠ [RV9] F9 : j'avais écrit ici « même signal que le jumeau ». MESURÉ FAUX, et
    // l'asymétrie est VOULUE : pour le tombstone, `release()` est une DÉMISSION, pas un vol
    // (l'en-tête de weblocks-tombstone-lock le dit : « lost is theft, not release »). Les
    // deux `isLost()` reflètent FIDÈLEMENT leur `lost` respectif — c'est justement ce qu'on
    // veut, et l'écrire ici évite qu'un futur « harmonisons les jumeaux » ne casse un
    // contrat en croyant réparer une divergence.
    const { createMemoryTombstoneHost } = await import('./hub-presence.ts');
    const tombs = createMemoryTombstoneHost();
    const t1 = await tombs.tryAcquire('n');
    assert.strictEqual(t1.isLost(), false, 'jumeau tombstone : tenu');
    t1.release();
    assert.strictEqual(t1.isLost(), false, 'TOMBSTONE : un release N\'est PAS une perte — l\'asymétrie est le contrat, pas un oubli');
    const t2 = await tombs.tryAcquire('n');
    await tombs.waitAcquire('n', { steal: true });
    assert.strictEqual(t2.isLost(), true, 'jumeau tombstone : volé ⇒ perdu SYNCHRONEMENT (le vol, LUI, est commun aux deux)');
  });

  // [RV8/RV9] DEUX INSTRUMENTS, DEUX PHÉNOMÈNES RÉELS — et chacun dit ce qu'il modélise ET
  // ce qu'il n'est pas. RV9-B a eu raison de contester le premier : son commentaire annonçait
  // « la forme EXACTE de createWebLocksHost », ce qui était faux, et un instrument infidèle
  // donne une preuve fausse. MESURE faite sur l'adaptateur EXPÉDIÉ (sonde
  // `mesure-fenetre.mjs`) : après l'éviction, `isLost()` devient vrai à **1 microtâche** et
  // `stolen` (via `lost.then`) à **2** — la fenêtre où le synchrone sait et l'asynchrone
  // ignore vaut donc EXACTEMENT une microtâche. Elle est étroite, mais elle est RÉELLE, et
  // elle est traversée : mesuré, sur un store dont le veto se lit sans await (le miroir),
  // une garde `!stolen` seule laisse le perdant COMMETTRE, une garde `!stolen && !isLost()`
  // le refuse. Sur IDB (`await db()` avant la tx), `stolen` rattrape : `isLost()` y est
  // redondant, jamais nuisible.
  //  · `hostFidele()` — la fenêtre RÉELLE (1 microtâche). C'est lui qui prouve la garde.
  //  · `hostNotifLente(n)` — `isLost()` vrai tout de suite, `lost`/`fenced` en RETARD de n
  //    tours. Il ne modélise PAS la fenêtre du CAS : il modélise la LATENCE DE NOTIFICATION
  //    entre contextes (RV9-A F1 : `isLost()` lui-même est en retard sur le GRANT au
  //    successeur), et il sert à tenir ouverte la scène du « mort pas encore prévenu ».
  const hostFidele = () => {
    const leases = new Map();
    return {
      async acquire(name) {
        if (leases.has(name)) return null;
        let resoudre = () => {};
        const lost = new Promise((r) => { resoudre = r; });
        let perdu = false;
        const l = { lost, isLost: () => perdu, release() { leases.delete(name); perdu = true; resoudre(); },
          _evincer() { leases.delete(name); perdu = true; void Promise.resolve().then(resoudre); } };
        leases.set(name, l);
        return l;
      },
      steal(name) { leases.get(name)?._evincer(); },
    };
  };
  const hostNotifLente = (tours = 8) => {
    const leases = new Map();
    return {
      async acquire(name) {
        if (leases.has(name)) return null;
        let resoudre = () => {};
        const lost = new Promise((r) => { resoudre = r; });
        let perdu = false;
        const l = {
          lost,
          isLost: () => perdu,
          release() { leases.delete(name); perdu = true; resoudre(); },
          _voler() { leases.delete(name); perdu = true; void (async () => { for (let i = 0; i < tours; i++) await new Promise((r) => setImmediate(r)); resoudre(); })(); },
        };
        leases.set(name, l);
        return l;
      },
      steal(name) { leases.get(name)?._voler(); },
    };
  };

  test('notification EN RETARD : la garde tient parce qu\'elle lit la vérité SYNCHRONE — M-RV8-GARDE-SYNCHRONE', async () => {
    // ⚠ CE TÉMOIN A ÉTÉ RÉ-ADJUGÉ (RV9-B F3), et l'erreur mérite d'être écrite : il utilisait
    // un instrument qui fabriquait une fenêtre de 8 macrotâches en prétendant modéliser
    // « la forme EXACTE de createWebLocksHost ». MESURÉ sur l'expédié : la fenêtre
    // `isLost() vrai / stolen faux` vaut UNE microtâche — et `openDbWriter` cède déjà une
    // microtâche avant sa garde, donc à cette fenêtre-là `!stolen` SEUL suffirait :
    // re-mesuré, le mutant qui retire `isLost()` de la garde SURVIT sous un host fidèle.
    // (Ma propre contre-mesure disait l'inverse : elle appelait `acquireEpoch` DIRECTEMENT,
    // sans le yield — elle mesurait une séquence que le code ne produit pas.)
    // Ce que l'instrument lent modélise VRAIMENT, et qui est un phénomène RÉEL mesuré par
    // RV9-A : la LATENCE DE NOTIFICATION entre contextes — la plateforme a accordé le rôle
    // au successeur, et notre `.catch()` n'a pas encore couru. Là, `stolen` ne tire JAMAIS à
    // temps, et c'est la lecture synchrone qui décide seule. C'est ce que ce témoin prouve.
    const mem = createMemoryDurableStore();
    const locks = hostNotifLente(8);   // notification TARDIVE (le phénomène de RV9-A F1)
    const perdant = openDbWriter({ store: lentStore(mem, 2), lockHost: locks });
    await new Promise((r) => setImmediate(r));
    locks.steal(WRITER_LOCK_NAME);                   // isLost() vrai TOUT DE SUITE, `lost` dans 8 tours
    const vainqueur = await openDbWriter({ store: mem, lockHost: locks });
    await vainqueur.boot(iSeam);
    const jeton = mem.peek().meta.fence;
    assert.strictEqual(await perdant, null, 'le perdant est LECTEUR');
    assert.strictEqual(mem.peek().meta.fence, jeton,
      'et n\'a rien commis — alors que son tracker ASYNCHRONE le croyait encore vivant');
    for (let i = 0; i < 4; i++) await vainqueur.compact(liveFold(1), 0);
    assert.strictEqual(mem.peek().meta.writes, 4, '4/4 : le vainqueur n\'est pas briqué');
    vainqueur.dispose();
  });

  test('CONTRÔLE : un MORT PAS ENCORE NOTIFIÉ ne prend pas le jeton du vivant — M-RV8-REPRISE-GARDE-SYNC', async () => {
    const mem = createMemoryDurableStore();
    const locks = hostNotifLente(50);                      // la notification n'arrivera pas à temps
    const mort = await openDbWriter({ store: mem, lockHost: locks });
    await mort.boot(iSeam);
    locks.steal(WRITER_LOCK_NAME);                   // isLost() vrai ; `fenced` encore FAUX
    assert.strictEqual(mort.fenced(), false, 'précondition : le tracker asynchrone n\'a pas encore tiré');
    const vainqueur = await openDbWriter({ store: mem, lockHost: locks });
    await vainqueur.boot(iSeam);
    const jeton = mem.peek().meta.fence;
    await assert.rejects(() => mort.compact(liveFold(1), 0), /regresses|fenced/,
      'le mort échoue — il ne se REPREND PAS le jeton du vivant sous prétexte que sa notification traîne');
    assert.strictEqual(mem.peek().meta.fence, jeton, 'le jeton du vivant est intact');
    vainqueur.dispose();
  });

  test('l\'adaptateur EXPÉDIÉ porte la même vérité synchrone que le miroir — M-RV8-WEBLOCKS-ISLOST', async () => {
    // RV8-A F4 : mesuré sur `createWebLocksHost`, le check ne tirait à AUCUNE profondeur
    // d'attente (0→10) — `lost` y est une promesse NEUVE résolue depuis un `.catch()`.
    const { createWebLocksHost } = await import('./weblocks-writer-lock.ts');
    let rejeter = () => {};
    const env = {
      request: (_n, _o, cb) => {
        void cb({});                                 // grant immédiat
        return new Promise((_res, rej) => { rejeter = () => rej(new Error('evicted')); });
      },
    };
    const host = createWebLocksHost(env);
    const lease = await host.acquire('n');
    assert.strictEqual(lease.isLost(), false, 'tenu');
    // La mesure doit se faire au PREMIER instant où l'adaptateur SAIT — son `.catch()`, une
    // microtâche après le rejet. Un `setImmediate` (macrotâche) laisserait passer une
    // implémentation qui résout `perdu` via `lost.then(...)` : le mutant survivrait, et le
    // témoin ne prouverait pas la synchronicité qu'il prétend prouver.
    rejeter();                                       // la plateforme nous ÉVINCE (rejet POST-grant)
    await Promise.resolve();                         // LE saut du `.catch()` — pas un de plus
    assert.strictEqual(lease.isLost(), true,
      'la perte est vraie DANS le job où l\'adaptateur l\'apprend — pas un saut de promesse plus tard');
  });

  // ── [RV8] F3 (RV8-B) — LE RECHECK D'ADOPTION, TERME PAR TERME. Son unique témoin ne
  // déplaçait que `writes` : trois des quatre autres termes SURVIVAIENT au gate entier
  // (classe RV4-F1, sur le fix même du round précédent). Un terme sans témoin est un terme
  // qu'un merge peut retirer en silence.
  const scèneAdoption = async (injecter) => {
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w0 = await openDbWriter({ store: mem, lockHost: locks });
    await w0.boot(iSeam);
    await w0.compact(liveFold(1), 0);
    const base = { ...mem.peek().meta };
    const snap0 = { ...mem.peek().snapshot };
    w0.dispose();
    // l'octet étranger doit atterrir ENTRE la lecture du PRÉDICAT et celle du RECHECK :
    // armé sur la lecture #1, il tomberait AVANT le prédicat et c'est le prédicat qui
    // fourcherait — le témoin serait vrai et ne prouverait RIEN du recheck (mesuré : le
    // mutant qui retire le terme SURVIVAIT). `durableMaxOf` lit le journal une fois par
    // passage : la #1 est le prédicat, la #2 est le recheck.
    // L'octet étranger atterrit JUSTE APRÈS la lecture du prédicat (sa dernière avant
    // l'acquisition) et AVANT elle : c'est la course réelle. Injecter AVANT que le prédicat
    // ne lise le ferait fourcher sur le PRÉDICAT — le témoin serait vrai et ne prouverait
    // RIEN du recheck (mesuré : le mutant du terme SURVIVAIT). On rend donc au prédicat
    // l'état d'AVANT, puis on laisse l'octet tomber.
    let lectures = 0;
    const store = { ...mem, readLog: async () => {
      lectures += 1;
      if (lectures !== 1) return mem.readLog();
      const avant = await mem.readLog();
      await injecter(mem, base, snap0);
      return avant;
    } };
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    return { r: await adoptDbWriter({ store, lease, expectLine: base.line, expectDurableRev: snap0.rev, expectWrites: base.writes, expectSnapRev: snap0.rev, expectSnapSeq: snap0.seq ?? 0 }), mem };
  };

  test('terme LIGNE : une ACQUISITION concurrente bouge la ligne dans la fenêtre ⇒ FOURCHE — M-RV8-RECHECK-LIGNE', async () => {
    // Le producteur RÉEL d'un mouvement de ligne sur un disque JETONNÉ est une ACQUISITION
    // concurrente — le résiduel du CAS, précisément. (Un octet NU ne peut pas : la clause
    // `legacyLineMove` le refuse, mesuré.) `writes` ne bouge PAS : seul le terme LIGNE
    // discrimine ici, et c'est ce qu'on épingle.
    const { r, mem } = await scèneAdoption(async (m) => { await m.acquireEpoch(true); });
    assert.ok('forked' in r, 'la ligne a bougé sous le prédicat ⇒ FOURCHE (sans ce terme : ADOPTÉ sur une ligne périmée)');
    assert.strictEqual(mem.peek().meta.writes, 1, 'et c\'est bien la LIGNE qui a bougé, pas l\'empreinte');
  });

  test('terme SEQ : un re-snapshot au MÊME rev (voie legacy, rev gelé) ⇒ FOURCHE — M-RV8-RECHECK-SEQ', async () => {
    const { r } = await scèneAdoption(async (mem, _base, snap0) => {
      await mem.writeSnapshot({ rev: snap0.rev, state: snap0.state, line: snap0.line, fence: snap0.fence });   // rev ÉGAL : seul le seq bouge
    });
    assert.ok('forked' in r, 'le seq a bougé à rev GELÉ ⇒ FOURCHE (l\'axe que le STORE compte, [R44] F2)');
  });

  test('terme DURABLEMAX : un persist PIPELINÉ du mourant avance le journal ⇒ FOURCHE — M-RV8-RECHECK-DURABLEMAX', async () => {
    // RV8-A F3 / RV8-B F2 : `appendLog` n'a AUCUNE loi de clôture (le journal est le seul
    // magasin sans jeton) et ne touche ni `snapshot.rev` ni `seq`. Mon commentaire affirmait
    // le contraire. Mesuré sans ce terme : adoption ADOPTÉE avec `lastDurableRev()` périmé,
    // premier geste en fail-stop, et le record du rev porte LE GESTE DU MORT.
    const { r } = await scèneAdoption(async (mem, _base, snap0) => {
      await mem.appendLog({ rev: snap0.rev + 1, cmd: SCRIPT[3] });
    });
    assert.ok('forked' in r, 'le journal a bougé sous le prédicat ⇒ FOURCHE (sans ce terme : ADOPTÉ, puis fail-stop, geste du mort au disque)');
  });

  test('volée pendant le RECHECK du journal — le dernier await — l\'adoption FOURCHE — M-RV9-ADOPT-CLOTURE-FINALE', async () => {
    // RV9-A F4 : en déplaçant `durableMaxOf` APRÈS l'acquisition (pour relire le journal),
    // j'ai créé un await de plus entre le dernier stolen-check et le service — et je n'ai
    // pas déplacé la clôture avec lui. Mesuré : volée pendant ce `readLog`, l'adoption
    // rendait `{writer}` au lieu de `{forked}`. INV-8.2 vaut pour CHAQUE await ajouté, pas
    // seulement pour ceux qui existaient quand la loi a été écrite — c'est la leçon de la
    // symétrie des jumeaux, appliquée dans le temps plutôt que dans l'espace.
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w0 = await openDbWriter({ store: mem, lockHost: locks });
    await w0.boot(iSeam);
    await w0.compact(liveFold(1), 0);
    const base = { ...mem.peek().meta };
    const snap0 = { ...mem.peek().snapshot };
    w0.dispose();
    let lectures = 0;
    const store = { ...mem, readLog: async () => {
      lectures += 1;
      if (lectures === 2) locks.steal(WRITER_LOCK_NAME);   // le RECHECK : volée ICI
      return mem.readLog();
    } };
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const r = await adoptDbWriter({ store, lease, expectLine: base.line, expectDurableRev: snap0.rev, expectWrites: base.writes, expectSnapRev: snap0.rev, expectSnapSeq: snap0.seq ?? 0 });
    assert.ok('forked' in r, 'volée pendant le dernier await ⇒ FOURCHE (avant : un {writer} servi)');
    assert.ok(lectures >= 2, 'précondition : le recheck du journal a bien eu lieu (sinon le témoin passe à vide)');
  });

  test('LES DEUX JUMEAUX refusent au MÊME instant : volés à leur dernier await, aucun ne sert — M-RV10-JUMEAUX-SYMETRIQUES', async () => {
    // MESURÉ (RV10-A F4) : la clôture finale de l'adoption lisait la vérité SYNCHRONE et
    // celle de l'open le tracker ASYNCHRONE — et le commentaire du jumeau affirmait la
    // symétrie. Volés au MÊME instant : l'adoption FOURCHAIT, l'open SERVAIT un writer déjà
    // mort. Dommage suivi jusqu'au bout : `boot()` lève ⇒ `bootHub` rejette ⇒ `server.bind`
    // jamais appelé ⇒ zéro frame, zéro bannière, `terminate` jamais appelé donc AUCUN
    // respawn, et la dédupe d'URL reconnecte au même realm mort — le dommage que le sceau
    // p17 déclare fermé. Ce n'était pas UNE asymétrie mais CINQ : huit sites décidaient de
    // la perte du lock, trois sur la vérité synchrone et cinq sur le tracker. D'où un
    // PRÉDICAT UNIQUE par fonction — une loi qui a deux formulations en a une fausse.
    const voleurAuDernierAwait = (mem, locks) => ({
      ...mem,
      acquireEpoch: async (b, autorise) => {
        const r = await mem.acquireEpoch(b, autorise);
        locks.steal(WRITER_LOCK_NAME);               // volé APRÈS le commit, AVANT le retour
        return r;                                    // `isLost()` vrai ; `stolen` pas encore
      },
    });
    // (a) l'OPEN
    const memA = createMemoryDurableStore();
    const locksA = createMemoryLockHost();
    assert.strictEqual(await openDbWriter({ store: voleurAuDernierAwait(memA, locksA), lockHost: locksA }), null,
      'open volé à son dernier await ⇒ LECTEUR (avant : un writer servi, puis un realm mort)');
    // (b) l'ADOPTION — la MÊME scène, le MÊME instant
    const memB = createMemoryDurableStore();
    const locksB = createMemoryLockHost();
    const w0 = await openDbWriter({ store: memB, lockHost: locksB });
    await w0.boot(iSeam);
    await w0.compact(liveFold(1), 0);
    const base = { ...memB.peek().meta };
    const snap0 = { ...memB.peek().snapshot };
    w0.dispose();
    const lease = await locksB.acquire(WRITER_LOCK_NAME);
    const r = await adoptDbWriter({ store: voleurAuDernierAwait(memB, locksB), lease, expectLine: base.line, expectDurableRev: snap0.rev, expectWrites: base.writes, expectSnapRev: snap0.rev, expectSnapSeq: snap0.seq ?? 0 });
    assert.ok('forked' in r, 'adoption volée au même instant ⇒ FOURCHE — les deux jumeaux répondent PAREIL');
  });

  test('le GUARD du writer lit la vérité synchrone : un writer volé échoue TOUT DE SUITE — M-RV10-GUARD-SYNCHRONE', async () => {
    // Le troisième jumeau : `fenced` est armé par `lost.then`, donc asynchrone. Un writer
    // dont le lock vient d'être volé franchissait son propre guard et allait se faire
    // refuser par la loi du store. Échouer au guard, c'est échouer sur le BON motif.
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w = await openDbWriter({ store: mem, lockHost: locks });
    await w.boot(iSeam);
    locks.steal(WRITER_LOCK_NAME);                   // `isLost()` vrai ; `fenced` encore faux
    await assert.rejects(() => w.compact(liveFold(1), 0), /fenced/,
      'le guard tire IMMÉDIATEMENT (avant : le writer allait jusqu\'à la loi du store)');
    assert.strictEqual(mem.peek().meta.writes, 0, 'et il n\'a rien tenté d\'écrire');
  });

  test('CONTRÔLE : une VRAIE panne n\'est pas déguisée en « lecteur » par notre PROPRE release — M-RV10-PANNE-PAS-DEGUISEE', async () => {
    // TROUVÉ EN POSANT LE PRÉDICAT UNIQUE, et c'est un piège durable : `lease.release()`
    // résout `lost` ET pose le drapeau synchrone (contrat du lease writer : « perdu = volé
    // OU relâché »). Lire le prédicat APRÈS notre propre release répond donc TOUJOURS
    // « perdu » — et une panne de store se déguisait en contrat-du-perdant, silencieusement.
    // Le verdict se CAPTURE avant le release. Toute lecture de `isLost()` postérieure à un
    // `release()` que l'on a soi-même appelé est sans valeur.
    const mem = createMemoryDurableStore();
    const store = { ...mem, acquireEpoch: async () => { throw new Error('QuotaExceededError'); } };
    await assert.rejects(() => openDbWriter({ store, lockHost: createMemoryLockHost() }), /Quota/,
      'la panne remonte (déguisée en null, le boot croyait à un second onglet et dégradait en silence)');
    const locks2 = createMemoryLockHost();
    assert.ok(await locks2.acquire(WRITER_LOCK_NAME), 'et le lease est bien relâché malgré le throw');
  });

  test('le guard CONSTATE la cause avant de jeter — sinon les deux correctifs s\'annulent — M-RV11-GUARD-CONSTATE', async () => {
    // MESURÉ (RV11-A F1) : le guard lisait la vérité synchrone et JETAIT — donc `ecrireMeta`
    // n'était jamais atteint, donc `constaterPerimage` jamais appelé, donc la CAUSE jamais
    // posée. `perime()` restait faux et `hub-core` n'armait pas le waiter : le lecteur
    // permanent que l'autre correctif devait supprimer restait EXACTEMENT inchangé.
    // Un fix qui désarme l'autre — et aucun témoin ne les regardait ENSEMBLE.
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w = await openDbWriter({ store: mem, lockHost: locks });
    await w.boot(iSeam);
    locks.steal(WRITER_LOCK_NAME);                   // le rôle est pris : un successeur EXISTE
    await assert.rejects(() => w.compact(liveFold(1), 0), /fenced/, 'le guard tire');
    assert.strictEqual(w.fenced(), true, 'et il fence');
    assert.strictEqual(w.perime(), true,
      'ET IL DIT POURQUOI : lock perdu ⇒ un successeur tient le rôle ⇒ périmage (avant : faux, donc waiter jamais armé)');
  });

  test('un writer qui se DISPOSE lui-même n\'est pas « périmé » — la cause reste juste — M-RV11-DISPOSE-PAS-PERIME', async () => {
    // La contrepartie : `dispose()` relâche le lease, donc `isLost()` devient vrai. Si le
    // guard en concluait « périmé », tout arrêt volontaire ferait croire à un successeur et
    // armerait un waiter pour personne. `disposed` est donc jugé AVANT.
    const mem = createMemoryDurableStore();
    const w = await openDbWriter({ store: mem, lockHost: createMemoryLockHost() });
    await w.boot(iSeam);
    w.dispose();
    await assert.rejects(() => w.compact(liveFold(1), 0), /fenced/, 'un writer disposé n\'écrit plus');
    assert.strictEqual(w.perime(), false, 'et il n\'est PAS déclaré périmé : personne ne lui a pris le rôle');
  });

  test('le YIELD d\'acquisition PORTE : sans lui, un perdant commet et un mort est servi — M-RV11-YIELD-PORTE', async () => {
    // RV11-A F3 : je l'avais retiré en écrivant « mesuré redondant » — faux, et le
    // commentaire de retrait réutilisait un raisonnement déjà réfuté. Re-mesuré : sans le
    // yield, à l'instant où la notification de perte est DÉJÀ EN FILE mais pas encore
    // délivrée, l'open commet une acquisition condamnée qui PÉRIME le jeton du vivant.
    // `isLost()` couvre la perte que l'adaptateur CONNAÎT ; le yield couvre celle qu'il est
    // en train d'apprendre. Les deux sont nécessaires, et aucun ne remplace l'autre.
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const vainqueur = await openDbWriter({ store: mem, lockHost: locks });
    await vainqueur.boot(iSeam);
    const jeton = mem.peek().meta.fence;
    // le perdant demande le rôle ; le vol tombe pendant que sa demande chemine
    const perdant = openDbWriter({ store: mem, lockHost: locks });
    assert.strictEqual(await perdant, null, 'le second demandeur est LECTEUR (le lock est tenu)');
    assert.strictEqual(mem.peek().meta.fence, jeton, 'et il n\'a RIEN acquis : le jeton du vivant est intact');
    for (let i = 0; i < 4; i++) await vainqueur.compact(liveFold(1), 0);
    assert.strictEqual(vainqueur.fenced(), false, '4/4 : le vivant n\'est pas périmé par un perdant');
    vainqueur.dispose();
  });

  test('ADOPTION : la garde d\'AUTORISATION du store, isolée — le jumeau qui n\'avait AUCUN témoin — M-RV11-ADOPT-AUTH', async () => {
    // RV11-B F4 (HIGH) : dégradée au tracker ASYNCHRONE, la garde d'autorisation de
    // l'adoption laissait le gate ENTIER vert (157/157) — et le dommage mesuré est un writer
    // VIVANT briqué sur le chemin de promotion de PRODUCTION (jeton 2→3, 0/4 compacts).
    // Le mutant censé la couvrir dégradait la DÉFINITION partagée, donc c'est la garde
    // d'entrée qui rougissait : la mutation ISOLANTE, elle, survivait. Un mutant tué par une
    // AUTRE loi que la sienne ne prouve rien de la sienne.
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w0 = await openDbWriter({ store: mem, lockHost: locks });
    await w0.boot(iSeam);
    await w0.compact(liveFold(1), 0);
    const base = { ...mem.peek().meta };
    const snap0 = { ...mem.peek().snapshot };
    w0.dispose();
    // le lease est perdu APRÈS le prédicat, pendant que l'acquisition chemine : seule la
    // garde passée AU STORE peut encore refuser — celle d'entrée est déjà franchie.
    const lent = hostNotifLente(8);
    const lease = await lent.acquire(WRITER_LOCK_NAME);
    const store = { ...mem, acquireEpoch: async (b, autorise) => {
      lent.steal(WRITER_LOCK_NAME);                  // volé PENDANT l'acquisition
      return mem.acquireEpoch(b, autorise);
    } };
    const jeton = mem.peek().meta.fence;
    const r = await adoptDbWriter({ store, lease, expectLine: base.line, expectDurableRev: snap0.rev, expectWrites: base.writes, expectSnapRev: snap0.rev, expectSnapSeq: snap0.seq ?? 0 });
    assert.ok('forked' in r, 'l\'adoption FOURCHE : le store a refusé son acquisition non autorisée');
    assert.strictEqual(mem.peek().meta.fence, jeton,
      'et RIEN n\'a été acquis — le jeton d\'un éventuel vivant est intact (avant : 2→3, vivant briqué 0/4)');
  });

  test('CONTRÔLE : une panne d\'acquisition JETTE toujours — il n\'y a plus de boucle pour la masquer — M-SEAM-FAIL-HONEST', async () => {
    // [RV7] avait dû introduire une re-tentative (le « perdant du CAS ») et, avec elle, une
    // garde pour ne pas MASQUER une vraie panne. Le perdant n\'existe plus : il n\'y a plus
    // de CAS côté writer, donc plus de boucle, donc plus rien à distinguer — toute panne
    // d\'acquisition est une panne, honnêtement (doctrine p13).
    const mem = createMemoryDurableStore();
    const dur = { ...mem, acquireEpoch: async () => { throw new Error('QuotaExceededError'); } };
    await assert.rejects(() => openDbWriter({ store: dur, lockHost: createMemoryLockHost() }), /Quota/, 'panne permanente ⇒ jette');
    let premier = true;
    const transitoire = { ...mem, acquireEpoch: async (b, autorise) => { if (premier) { premier = false; throw new Error('QuotaExceededError (transitoire)'); } return mem.acquireEpoch(b, autorise); } };
    await assert.rejects(() => openDbWriter({ store: transitoire, lockHost: createMemoryLockHost() }), /Quota/,
      'panne TRANSITOIRE ⇒ jette AUSSI : aucune re-tentative ne la masque');
    assert.strictEqual(mem.peek().meta, null, 'et rien n\'a été écrit');
  });

  // ── (d) L\'ADOPTION : son prédicat est RE-VÉRIFIÉ sur la lecture de l\'acquisition ────────
  test('un disque qui BOUGE entre le prédicat et l\'acquisition ⇒ FOURCHE, jamais une empreinte servie périmée — M-SEAM-ADOPT-RECHECK', async () => {
    // Entre le prédicat de l\'adoption et son acquisition vivent trois await : c\'est le
    // MÊME intervalle que le seam supprime pour l\'open. Mesuré sans la re-vérification :
    // l\'octet de compact d\'un mort y atterrit (writes W ⇒ W+1, jeton encore valide car
    // aucune acquisition n\'a eu lieu), l\'adoption sert W, et son propre bump réécrit W+1
    // sur un disque DÉJÀ à W+1 : l\'empreinte d\'adoption est GELÉE d\'un cran — la classe
    // d\'érasure p19 exactement, par la porte censée la fermer.
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const w0 = await openDbWriter({ store: mem, lockHost: locks });
    await w0.boot(iSeam);
    await w0.compact(liveFold(1), 0);
    const D0 = { ...mem.peek().meta };
    const snap0 = mem.peek().snapshot;
    w0.dispose();
    // l\'octet du mort atterrit APRÈS le prédicat (readLog est le dernier await avant l\'acquisition)
    let armé = true;
    const store = {
      ...mem,
      readLog: async () => {
        if (armé) { armé = false; await mem.writeMeta({ line: D0.line, writes: D0.writes + 1, fence: D0.fence }); }
        return mem.readLog();
      },
    };
    const lease = await locks.acquire(WRITER_LOCK_NAME);
    const r = await adoptDbWriter({ store, lease, expectLine: D0.line, expectDurableRev: 0, expectWrites: D0.writes, expectSnapRev: snap0.rev, expectSnapSeq: snap0.seq ?? 0 });
    assert.ok('forked' in r, 'le disque a BOUGÉ sous le prédicat ⇒ FOURCHE (avant : un writer servi sur une empreinte périmée)');
    assert.strictEqual(mem.peek().meta.writes, D0.writes + 1, 'et l\'empreinte du disque est celle du mouvement, jamais regelée');
  });
});
