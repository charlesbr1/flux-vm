// src/layout/boot-layout.test.mjs — T-C real boot (palier 2b). MATRIX AT WRITE TIME (§1.3):
// IDB-STORE PARITY {db-writer boot/persist/compact over createIdbDurableStore(fake-idb) ≡ over
// createMemoryDurableStore — deep-equal BootResults; raw op round-trips: snapshot get/put,
// log append/getAll order, truncate upperBound range} · WEB-LOCKS {acquire holds; a 2nd
// acquire on the same name → null (reader); release lets the next acquire win; lost fires on
// release} · MIGRATION {fresh (no snapshot) → migrate wos-zones; existing → hydrate, no
// migrate; determinism: two boots of the same legacy → deep-equal; readLegacyZones absent/
// garbage/array → null} · SNAPSHOT-ON-CHANGE {a dispatch AND an undo both persist (undo
// bypasses dispatch — the reason for snapshot-on-change); reader reads the snapshot; version
// fence → read-only, never persists} · ELECTION {writer persists; a concurrent reader boot
// does not}.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB, IDBKeyRange } from 'fake-indexeddb';

import { createIdbDurableStore } from './idb-durable-store.ts';
import { createWebLocksHost } from './weblocks-writer-lock.ts';
import { bootLayout, readLegacyZones } from './boot-layout.ts';
import { openDbWriter, createMemoryDurableStore, createMemoryLockHost, FencedError } from './db-writer.ts';   // [R42] F2
import { applyCommand, migrateFromLegacy, STRUCTURAL, DEFAULT_CHART_CELL_ID, LAYOUT_SCHEMA_VERSION } from './layout-store.ts';

const REC = (type = 'panel') => ({ type, contentRef: `ref:${type}`, linkGroup: null, alwaysSolid: false });
const SPLIT = (cell, dir, newCell, pane) => ({ kind: 'split-with-pane', targetCellId: cell, direction: dir, newCellId: newCell, paneId: pane, paneRecord: REC(), scope: STRUCTURAL });
const idbEnv = () => ({ open: (n, v) => indexedDB.open(n, v), upperBound: (x) => IDBKeyRange.upperBound(x) });
let dbN = 0;
const freshIdbStore = () => createIdbDurableStore(idbEnv(), `wos-test-${dbN++}`);
const initial = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);

// ── IDB DurableStore raw round-trips ──────────────────────────────────────────────────────────

describe('idb-durable-store — raw op round-trips', () => {
  test('snapshot put/get; log append/getAll preserves order; truncate is an upperBound range', async () => {
    const s = freshIdbStore();
    assert.strictEqual(await s.readSnapshot(), null, 'empty → null');
    assert.deepStrictEqual(await s.readLog(), [], 'empty log');
    await s.writeSnapshot({ rev: 3, state: initial() });
    assert.strictEqual((await s.readSnapshot()).rev, 3);
    for (const rev of [1, 2, 3, 4]) await s.appendLog({ rev, cmd: { kind: 'noop' } });
    assert.deepStrictEqual((await s.readLog()).map((r) => r.rev), [1, 2, 3, 4], 'rev order');
    await s.truncateLog(2);
    assert.deepStrictEqual((await s.readLog()).map((r) => r.rev), [3, 4], 'truncate ≤ 2 removes 1,2');
    await s.writeSnapshot({ rev: 5, state: initial() });
    assert.strictEqual((await s.readSnapshot()).rev, 5, 'snapshot overwrites in place (key 0)');
  });

  test('[R39] append is insert-only BY REV on BOTH stores — a late duplicate REFUSES, the acked record survives (op-for-op parity restored)', async () => {
    // Measured pre-fix: IDB `put` (keyPath 'rev') replaced an acked record LAST-WRITE-WINS
    // (a fenced writer's late append = the silent rollback §13bis forbids) while the
    // reference memory store STACKED the duplicate ([1,1,2] vs [1,2]) — the "executable
    // spec" and the real store answered differently on the same op sequence.
    for (const [label, s] of [['idb', freshIdbStore()], ['memory', createMemoryDurableStore()]]) {
      await s.appendLog({ rev: 1, cmd: { kind: 'first-acked' } });
      await assert.rejects(() => s.appendLog({ rev: 1, cmd: { kind: 'late-usurper' } }), undefined,
        `${label}: the duplicate rev REFUSES`);
      const log = await s.readLog();
      assert.strictEqual(log.length, 1, `${label}: one record, never two`);
      assert.strictEqual(log[0].cmd.kind, 'first-acked', `${label}: the ACKED record survives — never last-write-wins`);
      await s.appendLog({ rev: 2, cmd: { kind: 'next' } });
      assert.deepStrictEqual((await s.readLog()).map((r) => r.rev), [1, 2], `${label}: the journal continues past the refusal`);
    }
  });

  test('[R38] truncate burns TORN rows too — a string rev sorts ABOVE every number, no upperBound ever reaches it', async () => {
    // Measured: keyPath 'rev' accepts '3' (a string is a legal IDB key) and 1e21; the
    // rev-only range left both on disk FOREVER — the boot repair re-tore on them at every
    // boot and each writer started fenced (supersede at the first gesture, a soft brick).
    const s = freshIdbStore();
    await s.appendLog({ rev: 1, cmd: { kind: 'noop' } });
    await s.appendLog({ rev: '3', cmd: { kind: 'noop' } });
    await s.appendLog({ rev: 1e21, cmd: { kind: 'noop' } });
    await s.appendLog({ rev: 2, cmd: { kind: 'noop' } });
    await s.truncateLog(1);
    assert.deepStrictEqual((await s.readLog()).map((r) => r.rev), [2],
      'the shaped survivor stays; the rot (string rev, unsafe rev) is GONE with the ≤ range');
  });
});

// ── Parity: the db-writer folds identically over IDB and memory ───────────────────────────────

describe('boot-layout — db-writer parity IDB ≡ memory', () => {
  const run = async (store) => {
    const w = await openDbWriter({ store, lockHost: createMemoryLockHost(), lockName: `L${dbN++}` });
    const b1 = await w.boot(initial);
    // a real command through the log, then a compaction, then a reboot.
    let s = applyCommand(b1.state, SPLIT(DEFAULT_CHART_CELL_ID, 'east', 'cell:b', 'pane:b'));
    await w.persist(SPLIT(DEFAULT_CHART_CELL_ID, 'east', 'cell:b', 'pane:b'), b1.rev + 1);
    await w.compact(s, b1.rev + 1);
    w.dispose();
    const w2 = await openDbWriter({ store, lockHost: createMemoryLockHost(), lockName: `M${dbN++}` });
    const b2 = await w2.boot(initial);
    w2.dispose();
    return { b1, b2, s };
  };

  test('boot → persist → compact → reboot yields the SAME state on both stores', async () => {
    const mem = await run(createMemoryDurableStore());
    const idb = await run(freshIdbStore());
    assert.deepStrictEqual(idb.b2.state, mem.b2.state, 'reboot state identical across stores');
    assert.deepStrictEqual(idb.b2.state, idb.s, 'reboot reproduces the compacted state');
    assert.strictEqual(idb.b2.dropped.length, 0, 'no torn tail');
  });
});

// ── Web Locks host ────────────────────────────────────────────────────────────────────────────

describe('weblocks-writer-lock — election semantics', () => {
  // minimal navigator.locks fake: one holder per name, ifAvailable non-blocking.
  function fakeLocks() {
    const held = new Set();
    return {
      request(name, options, cb) {
        if (held.has(name)) return Promise.resolve(cb(null));   // unavailable → null
        held.add(name);
        return Promise.resolve()
          .then(() => cb({ name }))            // hand the lock to the callback
          .finally(() => held.delete(name));   // released when the callback promise settles
      },
    };
  }

  // [R42] F2 : le fake ci-dessus ne peut PAS rejeter APRÈS le grant — or c'est la SEULE
  // branche que la plateforme fournit et que nous ne fournissons pas (release volontaire).
  // Ce fake-ci la modélise : `evict(name)` = la plateforme nous force-release (un autre
  // contexte a volé le nom, ou l'agent évince) ⇒ la promesse de request REJETTE post-grant.
  function evictableLocks() {
    const held = new Map();
    return {
      request(name, options, cb) {
        if (held.has(name)) return Promise.resolve(cb(null));
        let rejectReq = () => {};
        const evicted = new Promise((_r, rej) => { rejectReq = rej; });
        held.set(name, rejectReq);
        return Promise.race([Promise.resolve().then(() => cb({ name })), evicted])
          .finally(() => held.delete(name));
      },
      evict(name) { const rej = held.get(name); if (rej) { held.delete(name); rej(new Error('AbortError: lock stolen by another context')); } },
    };
  }

  test('[R42] F2 — force-release PLATEFORME (rejet POST-grant) : `lost` FEU et le writer est FENCÉ (M-R42-WEBLOCKS-FENCE)', async () => {
    // Mesuré avant : le `.catch` n'armait le fence que si `!settled` ⇒ un rejet post-grant
    // était AVALÉ, `lost` ne feu jamais, `writer.fenced()` restait false et un writer évincé
    // continuait d'écrire (appendLog + writeMeta + writeSnapshot + truncateLog acceptés sur
    // un disque qui ne lui appartient plus). Toute la clôture §13bis de db-writer — les trois
    // gardes collées [R41] F2 et les deux stolen-checks d'openDbWriter incluses — n'est
    // atteignable QUE par ce signal : non armé, c'est du CODE MORT sur la plateforme, et
    // `createMemoryLockHost.steal` (« the executable spec ») témoignait d'un chemin que
    // l'adaptateur expédié ne pouvait pas prendre. Le jumeau tombstone énonce ET applique la
    // même loi depuis toujours ; les deux adaptateurs répondent enfin d'une seule voix.
    const locks = evictableLocks();
    const host = createWebLocksHost(locks);
    const lease = await host.acquire('wos-db-writer');
    assert.ok(lease !== null, 'précondition : le lease est accordé');
    let lostFired = false;
    void lease.lost.then(() => { lostFired = true; });
    locks.evict('wos-db-writer');                    // la plateforme nous évince
    await new Promise((r) => setTimeout(r));
    assert.ok(lostFired, '`lost` a FEU sur le rejet post-grant — avant : avalé en silence');
    // le dommage refermé, bout en bout : un writer sous CE host cesse d'écrire
    const store = createMemoryDurableStore();
    const w = await openDbWriter({ store, lockHost: createWebLocksHost(locks) });
    assert.ok(w, 'précondition : le writer ouvre');
    await w.boot(() => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`));
    locks.evict('wos-db-writer');
    await new Promise((r) => setTimeout(r));
    assert.strictEqual(w.fenced(), true, 'le writer se sait FENCÉ (avant : false, et il écrivait)');
    await assert.rejects(() => w.compact(migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`), 0), FencedError,
      'et la compaction est refusée — la discipline §13bis est enfin VRAIE sur la plateforme');
    // CONTRÔLE de non-régression : un rejet AVANT le grant reste un LECTEUR, pas un fence
    const dead = { request: () => Promise.reject(new Error('SecurityError: locks unavailable')) };
    assert.strictEqual(await createWebLocksHost(dead).acquire('wos-db-writer'), null,
      'contrôle : requête morte AVANT grant ⇒ null (lecteur), comportement antérieur intact');
  });

  test('acquire holds; a 2nd acquire on the same name is a READER (null); release frees it', async () => {
    const host = createWebLocksHost(fakeLocks());
    const a = await host.acquire('wos-db-writer');
    assert.ok(a !== null, 'first acquire wins');
    // Drain a macrotask BEFORE the 2nd acquire: this makes the HOLD contract bite. A correct
    // adapter returns `held` (never resolves while held) so the lock stays taken and b is a
    // reader; a mutant that returns an already-resolved promise (releasing on acquire →
    // split-brain, every tab a writer) frees the lock during this drain → b would win.
    await new Promise((r) => setTimeout(r));
    const b = await host.acquire('wos-db-writer');
    assert.strictEqual(b, null, 'the lock is HELD until release → a concurrent acquire is a READER');
    let lostFired = false;
    void a.lost.then(() => { lostFired = true; });
    a.release();
    await new Promise((r) => setTimeout(r));            // drain the release chain (held.finally)
    assert.ok(lostFired, 'lost fires on release');
    const c = await host.acquire('wos-db-writer');
    assert.ok(c !== null, 'after release the next acquire wins');
    c.release();
  });
});

// ── readLegacyZones parsing ───────────────────────────────────────────────────────────────────

describe('boot-layout — readLegacyZones', () => {
  const store = (raw) => ({ getItem: (k) => (k === 'wos-zones' ? raw : null) });
  test('absent / unparseable / non-object(array) → null; a valid object parses', () => {
    assert.strictEqual(readLegacyZones(null), null);
    assert.strictEqual(readLegacyZones(store(null)), null, 'absent key');
    assert.strictEqual(readLegacyZones(store('{bad json')), null, 'unparseable');
    assert.strictEqual(readLegacyZones(store('[1,2]')), null, 'array is not LegacyZones');
    assert.deepStrictEqual(readLegacyZones(store('{"topOuter":[{"item":"x"}]}')), { topOuter: [{ item: 'x' }] });
  });

  test('a throwing getItem (SecurityError / disabled storage) degrades to null, never crashes', () => {
    const throwing = { getItem: () => { throw new Error('SecurityError: storage disabled'); } };
    assert.strictEqual(readLegacyZones(throwing), null, 'getItem is inside the try — coerce, never throw');
  });

  test('corrupt zones are coerced at BOTH layers (must never crash the once-per-user migration)', () => {
    // zone level: non-array value dropped. element level: null / non-object / missing string item dropped
    // (fully mirrors normalizeZones — migrateFromLegacy does entries.map(e => e.item) and would throw).
    assert.deepStrictEqual(
      readLegacyZones(store('{"topOuter":42,"leftOuter":[{"item":"x"},null,42,{"nope":1},{"item":7}],"bad":"str"}')),
      { leftOuter: [{ item: 'x' }] },
      'non-array zones + malformed elements (null, primitive, no item, non-string item) all coerced away',
    );
  });

  test('the PRE-8-zone 4-key format folds to the *Outer lanes (the retired zones.ts LEGACY table)', () => {
    // The very FIRST wos-zones format keyed bare edges. Post-E5 it fell through ZONE_TO_SLOT
    // and the user's layout was silently defaulted (chart-3d.spec:1064 caught it live).
    assert.deepStrictEqual(
      readLegacyZones(store(JSON.stringify({
        top: [{ item: 'asset' }, { item: 'rotate-3d', options: { style: 'roulette' } }],
        bottom: [], left: [{ item: 'drawing-tools' }], right: [],
      }))),
      {
        topOuter: [{ item: 'asset' }, { item: 'rotate-3d', options: { style: 'roulette' } }],
        bottomOuter: [], leftOuter: [{ item: 'drawing-tools' }], rightOuter: [],
      },
      'each bare edge lands on its Outer lane, options riding along',
    );
  });

  test('a MIXED blob keeps the modern key over its folded twin — both orders', () => {
    for (const blob of [
      '{"top":[{"item":"old"}],"topOuter":[{"item":"new"}]}',
      '{"topOuter":[{"item":"new"}],"top":[{"item":"old"}]}',
    ]) {
      assert.deepStrictEqual(readLegacyZones(store(blob)), { topOuter: [{ item: 'new' }] },
        `the modern write wins (${blob})`);
    }
    // a bare key whose modern twin is PRESENT BUT INVALID (non-array) still folds
    assert.deepStrictEqual(
      readLegacyZones(store('{"top":[{"item":"old"}],"topOuter":42}')),
      { topOuter: [{ item: 'old' }] },
      'an invalid modern twin does not shadow the fold',
    );
  });
});

// ── boot-layout end-to-end ────────────────────────────────────────────────────────────────────

describe('boot-layout — migration, persistence, election, fencing', () => {
  const idbBoot = (over = {}) => bootLayout({ store: freshIdbStore(), lockHost: createMemoryLockHost(), lockName: `B${dbN++}`, ...over });

  test('fresh boot migrates the legacy wos-zones and persists it durably', async () => {
    const store = freshIdbStore();
    const lockName = `B${dbN++}`;
    // topOuter is a REAL ZONE_TO_SLOT key (→ toolbar.primary) so the migration actually
    // produces a slot contribution — 'top' is NOT a zone and would migrate to nothing (tautology).
    const legacyStorage = { getItem: (k) => (k === 'wos-zones' ? '{"topOuter":[{"item":"clock"}]}' : null) };
    const booted = await bootLayout({ store, lockHost: createMemoryLockHost(), lockName, legacyStorage });
    assert.strictEqual(booted.readOnly, false, 'the writer persists');
    await booted.flush();                                           // the initial compact is durable
    const snap = await store.readSnapshot();
    assert.ok(snap !== null, 'boot state was snapshotted at once');
    const expected = migrateFromLegacy({ topOuter: [{ item: 'clock' }] }, (z, i) => `uid-${z}-${i}`);
    assert.ok(JSON.stringify(expected).includes('clock'), 'fixture sanity: the item reaches a real slot');
    assert.deepStrictEqual(snap.state, expected, 'migrated state is durable');
    booted.dispose();
  });

  test('SNAPSHOT-ON-CHANGE captures an UNDO (which bypasses dispatch) — the strategy rationale', async () => {
    const store = freshIdbStore();
    const lockName = `B${dbN++}`;
    const b = await bootLayout({ store, lockHost: createMemoryLockHost(), lockName });
    b.model.dispatch(SPLIT(DEFAULT_CHART_CELL_ID, 'east', 'cell:b', 'pane:b'));
    await b.flush();
    assert.ok(JSON.stringify((await store.readSnapshot()).state).includes('cell:b'), 'dispatch persisted');
    b.model.undo();                                                 // undo() goes through applyAndNotify, NOT dispatch
    await b.flush();
    assert.ok(!JSON.stringify((await store.readSnapshot()).state).includes('cell:b'), 'the UNDO was persisted too');
    b.dispose();
  });

  test('a reader (lock held elsewhere) hydrates from the snapshot and never persists', async () => {
    const store = freshIdbStore();
    const lockHost = createMemoryLockHost();
    const lockName = `B${dbN++}`;
    const writer = await bootLayout({ store, lockHost, lockName });
    writer.model.dispatch(SPLIT(DEFAULT_CHART_CELL_ID, 'east', 'cell:b', 'pane:b'));
    await writer.flush();
    const reader = await bootLayout({ store, lockHost, lockName });   // lock still held by writer
    assert.strictEqual(reader.readOnly, true, 'reader mode');
    assert.ok(JSON.stringify(reader.model.state()).includes('cell:b'), 'reader hydrated the writer state');
    const before = JSON.stringify((await store.readSnapshot()).state);
    reader.model.dispatch(SPLIT('cell:b', 'south', 'cell:c', 'pane:c'));   // a reader dispatch mutates memory…
    await reader.flush();
    assert.strictEqual(JSON.stringify((await store.readSnapshot()).state), before, '…but never touches durable storage');
    reader.dispose(); writer.dispose();
  });

  test('two tabs racing the FRESH migration produce byte-identical state (deterministic minter)', async () => {
    const legacyStorage = { getItem: (k) => (k === 'wos-zones' ? '{"topOuter":[{"item":"a"}],"leftOuter":[{"item":"b"}]}' : null) };
    const a = migrateFromLegacy({ topOuter: [{ item: 'a' }], leftOuter: [{ item: 'b' }] }, (z, i) => `uid-${z}-${i}`);
    const b = await bootLayout({ store: freshIdbStore(), lockHost: createMemoryLockHost(), lockName: `B${dbN++}`, legacyStorage });
    assert.deepStrictEqual(b.model.state(), a, 'independent boot reproduces the same bytes');
    b.dispose();
  });

  test('version fence: a FUTURE-schema snapshot forces read-only, never overwritten', async () => {
    const store = freshIdbStore();
    // an older code build meets a newer tab's data: seed a snapshot one schema ahead.
    const future = { ...migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`), version: LAYOUT_SCHEMA_VERSION + 1 };
    await store.writeSnapshot({ rev: 0, state: future });
    const b = await bootLayout({ store, lockHost: createMemoryLockHost(), lockName: `B${dbN++}` });
    assert.strictEqual(b.readOnly, true, 'newer schema → read-only even though we hold the lock');
    b.model.dispatch(SPLIT(DEFAULT_CHART_CELL_ID, 'east', 'cell:b', 'pane:b'));   // a local edit
    await b.flush();
    // Assert the durable snapshot is BYTE-IDENTICAL to the seeded future (not just its version):
    // a same-schema overwrite would keep .version but clobber the CONTENT (cell:b appears). This
    // pins the actual fence — dropping the !readOnly persist guard must be caught.
    assert.deepStrictEqual((await store.readSnapshot()).state, future, 'the newer tab data is untouched — no illegitimate persist');
    assert.ok(!JSON.stringify((await store.readSnapshot()).state).includes('cell:b'), 'the read-only writer never wrote its local edit');
    b.dispose();
  });

  test('a boot() failure RELEASES the writer lock (no zombie holder degrading later boots)', async () => {
    const lockHost = createMemoryLockHost();
    const lockName = `B${dbN++}`;
    const failing = {
      readMeta: async () => { throw new Error('idb open blocked'); },
      writeMeta: async () => { throw new Error('idb open blocked'); },
      readSnapshot: async () => { throw new Error('idb open blocked'); },
      readLog: async () => [], appendLog: async () => {}, writeSnapshot: async () => {}, truncateLog: async () => {},
      acquireEpoch: async () => { throw new Error('idb open blocked'); },   // [SEAM] l'open acquiert PAR LÀ : le store bloqué doit y répondre pareil
    };
    await assert.rejects(bootLayout({ store: failing, lockHost, lockName }), /idb open blocked/);
    const second = await bootLayout({ store: createMemoryDurableStore(), lockHost, lockName });
    assert.strictEqual(second.readOnly, false, 'the lock was released → the next boot is the writer, not a silent reader');
    second.dispose();
  });

  test('a corrupt legacy blob (bad zone AND a null element) boots without throwing', async () => {
    const legacyStorage = { getItem: (k) => (k === 'wos-zones' ? '{"topOuter":42,"leftOuter":[null]}' : null) };
    // must RESOLVE (not reject) — the once-per-user migration coerces, never crashes. The
    // coerced input is {leftOuter:[]} (bad zone + null element dropped), so the state equals
    // that migration (an emptied-but-present zone), NOT the null default.
    const b = await bootLayout({ store: freshIdbStore(), lockHost: createMemoryLockHost(), lockName: `B${dbN++}`, legacyStorage });
    assert.deepStrictEqual(b.model.state(), migrateFromLegacy({ leftOuter: [] }, (z, i) => `uid-${z}-${i}`), 'coerced, no crash');
    b.dispose();
  });

  test('a throwing localStorage.getItem boots to the fresh default (no reject) — SecurityError path', async () => {
    const legacyStorage = { getItem: () => { throw new Error('SecurityError'); } };
    const b = await bootLayout({ store: freshIdbStore(), lockHost: createMemoryLockHost(), lockName: `B${dbN++}`, legacyStorage });
    assert.deepStrictEqual(b.model.state(), migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`), 'degrades to default, layout still boots');
    b.dispose();
  });

  test('dispose releases the lock so a later boot becomes the writer', async () => {
    const store = freshIdbStore();
    const lockHost = createMemoryLockHost();
    const lockName = `B${dbN++}`;
    const first = await bootLayout({ store, lockHost, lockName });
    assert.strictEqual(first.readOnly, false);
    first.dispose();
    const second = await bootLayout({ store, lockHost, lockName });
    assert.strictEqual(second.readOnly, false, 'the lock was freed → second is the writer');
    second.dispose();
  });
});

// ── P5 S1 — restore normalization of the spatial lane at boot ─────────────────────────────────

describe('boot-layout — P5 S1 spatial restore normalization', () => {
  const poisonedState = () => {
    // A persisted snapshot carrying one out-of-range pose (clamps) and one incoherent pose
    // (demotes): built by hand — the reducer refuses these, so only disk can carry them.
    let s = initial();
    s = applyCommand(s, SPLIT(DEFAULT_CHART_CELL_ID, 'east', 'cell:x', 'pane:x'));
    const w = s.workspaces.find((e) => e.name === s.activeWorkspace).layout;
    const spatial = [
      { id: 'pane:zc', anchorMode: 'viewport', zNorm: 9, billboard: true, anchor: { kind: 'viewport', cellFracX: 0.5, cellFracY: 0.5 }, keepAliveIfCulled: false },
      { id: 'pane:zd', anchorMode: 'chart', zNorm: 0.2, billboard: true, anchor: { kind: 'viewport', cellFracX: 0.5, cellFracY: 0.5 }, keepAliveIfCulled: false },
    ];
    const panes = { ...w.panes, 'pane:zc': REC('zc'), 'pane:zd': REC('zd') };
    return { ...s, workspaces: s.workspaces.map((e) => (e.name === s.activeWorkspace ? { ...e, layout: { ...w, spatial, panes } } : e)) };
  };

  test('writer path: a poisoned snapshot boots NORMALIZED (clamp + demote) and the normalized state is re-persisted', async () => {
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 7, state: poisonedState() });
    const b = await bootLayout({ store, lockHost: createMemoryLockHost(), lockName: `LN${dbN++}` });
    const w = b.model.state().workspaces.find((e) => e.name === b.model.state().activeWorkspace).layout;
    assert.strictEqual(w.spatial.length, 1, 'the incoherent entry left the lane');
    assert.strictEqual(w.spatial[0].id, 'pane:zc');
    assert.strictEqual(w.spatial[0].zNorm, 1, 'zNorm 9 clamped to 1');
    const demoted = w.floats.find((f) => f.id === 'pane:zd');
    assert.ok(demoted, 'incoherent pose demoted to a float');
    await b.flush();
    const snap = await store.readSnapshot();
    const pw = snap.state.workspaces.find((e) => e.name === snap.state.activeWorkspace).layout;
    assert.strictEqual(pw.spatial.length, 1, 'disk converged to the normalized lane');
    assert.strictEqual(pw.spatial[0].zNorm, 1);
    b.dispose();
  });

  test('writer path: an anchor-null snapshot BOOTS (no crash, no lock leak) and repairs (seal p2 HIGH)', async () => {
    const store = createMemoryDurableStore();
    const base = poisonedState();
    const w0 = base.workspaces.find((e) => e.name === base.activeWorkspace).layout;
    const crash = { ...base, workspaces: base.workspaces.map((e) => (e.name === base.activeWorkspace ? { ...e, layout: { ...w0, spatial: [{ ...w0.spatial[0], anchor: null }, null] } } : e)) };
    await store.writeSnapshot({ rev: 2, state: crash });
    const lockHost = createMemoryLockHost();
    const b = await bootLayout({ store, lockHost, lockName: 'LHIGH' });            // MUST NOT THROW
    assert.strictEqual(b.readOnly, false, 'the writer lock was NOT leaked by a crash');
    const w = b.model.state().workspaces.find((e) => e.name === b.model.state().activeWorkspace).layout;
    assert.deepStrictEqual(w.spatial, [], 'lane repaired at boot');
    b.dispose();
    const b2 = await bootLayout({ store, lockHost, lockName: 'LHIGH' });           // relock proves clean release
    assert.strictEqual(b2.readOnly, false);
    b2.dispose();
  });

  test('version fence: a NEWER-schema snapshot is NOT normalized (untouched, read-only) — seal p2 LOW', async () => {
    const store = createMemoryDurableStore();
    const newer = { ...poisonedState(), version: LAYOUT_SCHEMA_VERSION + 1 };
    await store.writeSnapshot({ rev: 1, state: newer });
    const lockHost = createMemoryLockHost();
    const lockName = `LVF${dbN++}`;
    const b = await bootLayout({ store, lockHost, lockName });
    assert.strictEqual(b.readOnly, true, 'newer schema ⇒ read-only');
    const w = b.model.state().workspaces.find((e) => e.name === b.model.state().activeWorkspace).layout;
    assert.strictEqual(w.spatial.length, 2, 'the unknown-schema lane rides UNTOUCHED (no clamp, no demote)');
    assert.strictEqual(w.spatial[0].zNorm, 9, 'zNorm 9 NOT clamped on a schema we do not understand');
    // seal S4-3 p12 MED (measured): the read-only twin used to RETAIN the wos-db-writer
    // lease for the document's life — an old-build tab that swore never to write CONFISCATED
    // the writer role from the NEW build that owns the schema (its hub could only boot
    // ephemeral: frozen watermark, zero persistence, until the stale tab closed). The lease
    // is released WHILE the read-only model still lives, byte-aligned with hub-core (p11).
    const reacq = await lockHost.acquire(lockName);
    assert.notStrictEqual(reacq, null, 'the writer role is available WHILE the read-only tab lives');
    reacq.release();
    b.dispose();
  });

  test('writer path: a snapshot whose spatial FIELD is missing boots (no crash, no lock leak) — seal p3 HIGH', async () => {
    const store = createMemoryDurableStore();
    const base = poisonedState();
    const w0 = base.workspaces.find((e) => e.name === base.activeWorkspace).layout;
    const { spatial, ...rest } = w0;
    const crash = { ...base, workspaces: base.workspaces.map((e) => (e.name === base.activeWorkspace ? { ...e, layout: rest } : e)) };
    await store.writeSnapshot({ rev: 4, state: crash });
    const lockHost = createMemoryLockHost();
    const b = await bootLayout({ store, lockHost, lockName: 'LP3' });              // MUST NOT THROW
    assert.strictEqual(b.readOnly, false, 'no lock leak');
    const w = b.model.state().workspaces.find((e) => e.name === b.model.state().activeWorkspace).layout;
    assert.deepStrictEqual(w.spatial, [], 'missing spatial field repaired to []');
    b.dispose();
    const b2 = await bootLayout({ store, lockHost, lockName: 'LP3' });
    assert.strictEqual(b2.readOnly, false, 'relock proves clean release');
    b2.dispose();
  });

  test('version fence is FAIL-SAFE: a snapshot with a MISSING version field still normalizes — seal p3 LOW', async () => {
    const store = createMemoryDurableStore();
    const { version, ...noVersion } = poisonedState();
    await store.writeSnapshot({ rev: 1, state: noVersion });
    const b = await bootLayout({ store, lockHost: createMemoryLockHost(), lockName: `LFS${dbN++}` });
    const w = b.model.state().workspaces.find((e) => e.name === b.model.state().activeWorkspace).layout;
    assert.strictEqual(w.spatial.length, 1, 'normalized (missing version is NOT proof of a newer schema)');
    assert.strictEqual(w.spatial[0].zNorm, 1, 'zNorm 9 clamped');
    b.dispose();
  });

  test('version fence coherence: a STRING-coercible version ("2") normalizes AND stays writable, disk converges — seal p5 LOW', async () => {
    const store = createMemoryDurableStore();
    const garbage = { ...poisonedState(), version: '2' };
    await store.writeSnapshot({ rev: 1, state: garbage });
    const b = await bootLayout({ store, lockHost: createMemoryLockHost(), lockName: `LSC${dbN++}` });
    assert.strictEqual(b.readOnly, false, 'a string is NOT proof of a newer schema — writable (both fences agree)');
    const w = b.model.state().workspaces.find((e) => e.name === b.model.state().activeWorkspace).layout;
    assert.strictEqual(w.spatial.length, 1, 'normalized');
    await b.flush();
    const snap = await store.readSnapshot();
    const pw = snap.state.workspaces.find((e) => e.name === snap.state.activeWorkspace).layout;
    assert.strictEqual(pw.spatial[0].zNorm, 1, 'disk CONVERGED to the normalized lane');
    b.dispose();
  });

  test('reader path (writer lock lost): the read-only model is normalized too', async () => {
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 3, state: poisonedState() });
    const lockHost = createMemoryLockHost();
    const holder = await openDbWriter({ store, lockHost, lockName: 'LRO' });   // takes the writer lock first
    const b = await bootLayout({ store, lockHost, lockName: 'LRO' });
    assert.strictEqual(b.readOnly, true);
    const w = b.model.state().workspaces.find((e) => e.name === b.model.state().activeWorkspace).layout;
    assert.strictEqual(w.spatial.length, 1);
    assert.strictEqual(w.spatial[0].zNorm, 1);
    assert.ok(w.floats.some((f) => f.id === 'pane:zd'));
    b.dispose(); holder.dispose();
  });
});

describe('S4-3 seal p13 — fenced boots degrade to READER; the drain never erases in-flight schedules', () => {
  test('p13 MED: a writer FENCED by the boot repair hands the role over — readOnly true, lease re-acquirable, the origin never write-deadened', async () => {
    // Measured pre-fix: one transient writeSnapshot failure DURING the boot repair fenced
    // the writer WITHOUT releasing the lease — readOnly lied (false), nothing ever
    // persisted, a second tab booted read-only too, and only closing the first tab freed
    // the role. The same one-shot failure one compaction later self-heals; only the
    // boot-repair window turned permanent.
    const mem = createMemoryDurableStore();
    await mem.appendLog({ rev: 1, cmd: { kind: 'set-focused', paneId: null, scope: STRUCTURAL } });
    await mem.appendLog({ rev: 5, cmd: { kind: 'set-focused', paneId: null, scope: STRUCTURAL } });   // gap ⇒ repair
    let failOnce = true;
    const store = { ...mem, writeSnapshot: (s) => (failOnce ? (failOnce = false, Promise.reject(new Error('QuotaExceededError'))) : mem.writeSnapshot(s)) };
    const lockHost = createMemoryLockHost();
    const b = await bootLayout({ store, lockHost, lockName: 'LP13F' });
    assert.strictEqual(b.readOnly, true, 'fenced-at-boot ⇒ READER (the graved invariant holds)');
    const reacq = await lockHost.acquire('LP13F');
    assert.notStrictEqual(reacq, null, 'the writer role is available while this tab lives');
    reacq.release();
    b.dispose();
  });

  test('p13 MED: a compact failure never erases a state scheduled DURING the failed write — flush() keeps its persist-before-unload promise', async () => {
    // Measured pre-fix: `pending = null` in the catch only ever erased a FRESH legitimate
    // state scheduled during the in-flight failed write — its queued drain found null and
    // nobody re-scheduled: flush() resolved while the disk had NEITHER gesture.
    const mem = createMemoryDurableStore();
    let parked = null;
    let park = true;
    const store = { ...mem, writeSnapshot: (s) => (park ? new Promise((_, rej) => { parked = () => rej(new Error('quota')); }) : mem.writeSnapshot(s)) };
    const b = await bootLayout({ store, lockHost: createMemoryLockHost(), lockName: 'LP13D' });
    assert.strictEqual(b.readOnly, false);
    // the boot-state persist is PARKED in flight; dispatch schedules a fresh state NOW
    b.model.dispatch({ kind: 'set-focused', paneId: null, scope: STRUCTURAL });
    // p19: the compact bumps writeMeta FIRST — settle until the in-flight snapshot write
    // is actually PARKED, then open the gate for later writes, then fail the parked one
    for (let i = 0; i < 50 && parked === null; i++) await new Promise((r) => setImmediate(r));
    park = false;                                    // later writes succeed
    parked();                                        // the in-flight write FAILS — the old catch erased pending here
    await b.flush();
    assert.notStrictEqual(mem.peek().snapshot, null, 'the retained state WAS written by the next drain — nothing lost at unload');
    b.dispose();
  });
});

describe('S4-3 seal p14 — the legacy twin is CLOSED under the door', () => {
  test('p14 HIGH: root-internals rot boots the DEFAULT path — door-OK state served, no white screen, no lease leak, disk repaired', async () => {
    // Measured pre-fix: splitTree {} (and root:null / absent / children:null — 13.5% of a
    // 4000-seed corpus) made the first consumer (seedMintCounter → leaves) raw-throw:
    // white screen on every reload, the wos-db-writer lease LEAKED, the disk re-cemented.
    // The hub twin was closed since p9; the legacy twin IS the default production path.
    const base = initial();
    const rot = { ...base, workspaces: [{ ...base.workspaces[0], layout: { ...base.workspaces[0].layout, splitTree: {} } }] };
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 1, state: rot });
    const lockHost = createMemoryLockHost();
    const b = await bootLayout({ store, lockHost, lockName: 'LP14' });   // MUST NOT THROW
    assert.strictEqual(b.readOnly, false, 'writer path, no leak');
    const ws = b.model.state().workspaces.find((e) => e.name === b.model.state().activeWorkspace).layout;
    assert.ok(ws.splitTree !== null && typeof ws.splitTree === 'object' && ws.splitTree.root !== undefined, 'the served tree is REAL (closure fallback)');
    b.dispose();
    const reacq = await lockHost.acquire('LP14');
    assert.notStrictEqual(reacq, null, 'no lease leak after dispose');
    reacq.release();
  });
});

describe('S4-3 seal p16 — the LEGACY version fence is witnessed (the p10 twin, bootLayout side)', () => {
  test('p16: a proven-newer disk with future-shaped internals boots READ-ONLY and the disk stays INTACT — an unfenced normalize would let a v1 window OVERWRITE the v2 disk', async () => {
    // Measured on the mutant (fence removed): the closure's ultimate fallback rewrote
    // version:1, readOnly — computed on the POST-repair state — flipped to false, and the
    // v1 window became a WRITER over the v2 disk (« disk OVERWRITTEN version 1 »). The
    // one-predicate/two-fences coupling (seal p5) only holds because the fence makes
    // normalizeBoot the identity; this witness guards it.
    const v2 = { version: 2, activeWorkspace: 'x', workspaces: { byName: {} } };
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 3, state: v2 });
    const lockHost = createMemoryLockHost();
    const b = await bootLayout({ store, lockHost, lockName: 'LP16' });
    assert.strictEqual(b.readOnly, true, 'proven-newer ⇒ READ-ONLY, whatever the internals look like');
    await b.flush();                                 // the boot-state schedule is the only writer — readOnly means it never armed
    const snap = store.peek().snapshot;
    assert.strictEqual(snap.state.version, 2, 'the v2 disk was NEVER overwritten');
    assert.strictEqual(snap.rev, 3, 'not even re-revved');
    b.dispose();
  });
});

describe('S4-3 seal p20 — the legacy reader folds the JOURNAL', () => {
  const FLOATP = (id) => ({ kind: 'float-pane', paneId: id, rect: { x: 1, y: 2, w: 200, h: 150 }, z: 1, pinned: false, paneRecord: { type: 'panel', contentRef: 'r', linkGroup: null, alwaysSolid: false }, index: null, scope: { structural: false, paneIds: [id] } });
  test('p20 HIGH: a default window beside a LIVE hub writer serves snapshot+journal — never the snapshot alone (measured 3/3 gestures lost)', async () => {
    const { readDurableState } = await import('./db-writer.ts');
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const initial = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    // the exact disk of a live hub writer: journal per command, no compaction below 64
    const w = await openDbWriter({ store, lockHost: locks });
    await w.boot(initial);
    await w.persist(FLOATP('pane:a'), 1); await w.persist(FLOATP('pane:b'), 2); await w.persist(FLOATP('pane:c'), 3);
    const bl = await bootLayout({ store, lockHost: locks });
    const disk = await readDurableState(store, initial);
    assert.strictEqual(bl.readOnly, true, 'lock held by the hub ⇒ reader');
    assert.deepStrictEqual(
      Object.keys(bl.model.state().workspaces[0].layout.panes).sort(),
      Object.keys(disk.state.workspaces[0].layout.panes).sort(),
      'the reader serves the FOLDED disk — snapshot alone amputated every journal-only gesture',
    );
    bl.dispose(); w.dispose();
  });
});

describe('S4-3 seal p30 — the legacy twin never leaks the lease on a boot throw', () => {
  test('p30 MED (twin): bootLayout whose writer.boot() dies mid-read REJECTS, the lock is re-acquirable, and the NEXT boot writes', async () => {
    const mem = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    let armed = false;
    const store = Object.create(mem);
    store.readLog = async () => {
      if (armed) { armed = false; throw new Error('InvalidStateError: connection closed (onversionchange)'); }
      return mem.readLog();
    };
    // [SEAM] fixture : le bump d'époque a quitté `writeMeta` pour `acquireEpoch` (une op
    // atomique du store) — c'est donc là qu'on arme. Loi et assertions inchangées.
    store.acquireEpoch = async (b) => { const r = await mem.acquireEpoch(b); armed = true; return r; };
    await assert.rejects(
      () => bootLayout({ store, lockHost: locks }),
      /InvalidStateError/, 'fails loud, as graved');
    const bl2 = await bootLayout({ store: mem, lockHost: locks });
    assert.strictEqual(bl2.readOnly, false, 'the lease was released by the throw path — the next boot is the WRITER, the origin is never write-deadened');
    bl2.dispose();
  });
});

describe('S4-3 seal p32 — the two version doors AGREE on SafeInteger', () => {
  test('p32 HIGH: version=2^53 is ROT (repairable), never a « proven newer » with a door-false state — the permanent origin brick is dead', async () => {
    const { isProvenNewerSchema } = await import('./layout-store.ts');
    const { isLayoutStateShaped } = await import('./hub-protocol.ts');
    const b = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    for (const rot of [2 ** 53, 2 ** 53 + 2, 1e21]) {
      const v = { ...b, version: rot };
      assert.strictEqual(isProvenNewerSchema(v), false, `version=${rot}: NOT a future build — the state door would refuse it and NOBODY could ever repair (fixed point: both arms read-only forever)`);
    }
    const future = { ...b, version: 99 };
    assert.strictEqual(isProvenNewerSchema(future) && isLayoutStateShaped(future), true, 'a REAL newer build still traverses intact (both doors true)');
    // the repair end-to-end on the DEFAULT production path
    const store = createMemoryDurableStore();
    const ws0 = b.workspaces[0];
    const withFloat = { ...b, version: 2 ** 53, workspaces: [{ ...ws0, layout: { ...ws0.layout, floats: [{ id: 'pane:USER', x: 5, y: 5, w: 100, h: 80, z: 1, pinned: false }] } }] };
    await store.writeMeta({ line: 1, writes: 0 });   // [R48] : le disque réaliste porte la meta du writer qui a posé ce record (le plafond refuse un record au-dessus de la meta)
    await store.writeSnapshot({ rev: 1, state: withFloat, line: 1 });
    const bl = await bootLayout({ store, lockHost: createMemoryLockHost() });
    assert.strictEqual(bl.readOnly, false, 'rot ⇒ REPAIRED, hydrated, WRITER');
    assert.strictEqual(bl.model.state().version, 1, 'the served version is clean — normalizeBootState (twin site) did its half');
    assert.ok(JSON.stringify(bl.model.state()).includes('pane:USER'),
      'the USER layout SURVIVES the repair — with the twin site alone on isInteger, normalizeBootState kept the unsafe version, every entry stayed door-false, and the last-resort fallback DESTROYED the layout (0/3 floats measured)');
    bl.dispose();
  });
});

describe('S4-3 seal p33 — the repair closure on the ROOT-INTERNALS vocabulary is witnessed', () => {
  test('p33 MED: a prototype-name key planted in panes never re-strikes NOR triggers the last-resort fallback — the user workspace survives', async () => {
    const { normalizeBootState, closeBootStateUnderDoor } = await import('./layout-store.ts');
    const { isLayoutStateShaped } = await import('./hub-protocol.ts');
    const b = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    const ws0 = b.workspaces[0];
    const REC33 = { type: 'panel', contentRef: 'r33', linkGroup: null, alwaysSolid: false };
    const rotten = { ...b, workspaces: [{ ...ws0, name: 'Trading', layout: { ...ws0.layout, panes: { ...ws0.layout.panes, ['toString']: REC33 } } }] };
    assert.ok(Object.hasOwn(rotten.workspaces[0].layout.panes, 'toString'), 'precondition: the reserved key is an OWN key on disk');
    const out = closeBootStateUnderDoor(normalizeBootState(rotten), isLayoutStateShaped);
    assert.strictEqual(isLayoutStateShaped(out), true, 'door-OK out');
    assert.strictEqual(out.workspaces[0].name, 'Trading', 'the USER workspace survives — never the last-resort « Défaut » wipe (296/1500 corpus draws lost EVERYTHING under the mutant, compacted durably)');
    assert.ok(!Object.hasOwn(out.workspaces[0].layout.panes, 'toString'), 'the reserved id is never re-struck into panes');
    assert.ok(JSON.stringify(out).includes('chart-main') || Object.keys(out.workspaces[0].layout.panes).length >= 1, 'door-safe records keep a placement');
  });
});

describe('S4-3 seal p33b — the three rescue-trigger doors are witnessed (the debt paid)', () => {
  const REC33b = { type: 'panel', contentRef: 'r33b', linkGroup: null, alwaysSolid: false };
  const leaf33 = (id, pane, active) => ({ kind: 'leaf', id, group: { members: [pane], active: active ?? pane } });
  for (const [label, mkTree] of [
    ['group.active non-safe (42)', () => ({ rootOrientation: 'row', root: leaf33('cell:r', 'pane:r', 42) })],
    ["child.weight non-num ('2')", () => ({ rootOrientation: 'row', root: { kind: 'branch', children: [{ weight: '2', node: leaf33('cell:r', 'pane:r') }] } })],
    ['root splitTree null', () => null],
  ]) {
    test(`p33b MED-rider (${label}): the rot TRIGGERS the rescue — the closed state's lint is CLEAN, never served dirty and pardoned for life`, async () => {
      const { normalizeBootState, closeBootStateUnderDoor, lintLayout } = await import('./layout-store.ts');
      const { isLayoutStateShaped } = await import('./hub-protocol.ts');
      const b = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
      const ws0 = b.workspaces[0];
      const rotten = { ...b, workspaces: [{ ...ws0, layout: { ...ws0.layout, splitTree: mkTree(), panes: { ...ws0.layout.panes, 'pane:r': REC33b } } }] };
      const out = closeBootStateUnderDoor(normalizeBootState(rotten), isLayoutStateShaped);
      assert.strictEqual(isLayoutStateShaped(out), true, 'door-OK out');
      assert.deepStrictEqual(lintLayout(out), [], 'the closed state lints CLEAN — with the door term removed the rot passed, was SERVED dirty, and the bootDirt floor pardoned it for life');
    });
  }
});
