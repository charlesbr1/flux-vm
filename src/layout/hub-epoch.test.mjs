// src/layout/hub-epoch.test.mjs — P7 S3bis gate for the §13bis history-line epoch + the
// bus-learned skew trigger. THE HOLE this closes: rev alone is blind when a respawned line
// RACES PAST a client's lastSeen — its acked-not-durable ring entries were lost with the old
// tail, yet `rev ≥ lastSeen` reads as « no regression » and the new line's watermark later
// purges them. The line compare sees the fork; the sealed S2 full-ring re-submission does the
// rest. Also: bump-per-writer-boot persisted BEFORE serving · ephemeral serves the persisted
// line AS-IS (safe unbumped: frozen durable ⇒ no purge) · noticeNewerBuild drains on strictly
// newer only · first welcome is NEVER a regression (lastLine 0 wildcard).
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { bootHub } from './hub-core.ts';
import { createHubClient } from './hub-client.ts';
import { createMemoryDurableStore, createMemoryLockHost, openDbWriter } from './db-writer.ts';
import { migrateFromLegacy, STRUCTURAL, paneScope, DEFAULT_CHART_CELL_ID } from './layout-store.ts';

const initial = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
const REC = (type = 'watch') => ({ type, contentRef: `ref:${type}`, linkGroup: null, alwaysSolid: false });
const SPLIT_B = { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:b', paneId: 'pane:b', paneRecord: REC('panel'), scope: STRUCTURAL };
const FLOAT = (id, x = 10) => ({ kind: 'float-pane', paneId: id, rect: { x, y: 20, w: 200, h: 150 }, z: 1, pinned: false, paneRecord: REC(), index: null, scope: paneScope(id) });
const mkIdle = () => ({ schedule() { return () => {}; } });
const settle = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

/** manual client<->core wire over a clone-at-post structural port (hub-client.test pattern). */
const wire = (core, ctxId) => {
  const inbox = [];
  const port = { postMessage: (m) => inbox.push(structuredClone(m)) };
  const changes = [];
  const events = [];
  const client = createHubClient({
    ctxId, buildSeq: 1, buildId: 'cb', initial,
    onChange: (c) => changes.push(c), onEvent: (e) => events.push(e),
  });
  core.attach(port);
  return {
    client, port, changes, events,
    connect: () => client.connect((msg) => core.receive(port, structuredClone(msg))),
    /** reconnect the SAME client (same ring, same lastSeen/lastLine) onto a successor hub. */
    rewire: (core2) => { core2.attach(port); client.connect((msg) => core2.receive(port, structuredClone(msg))); },
    deliver: () => { for (const m of inbox.splice(0)) client.handleMessage(m); },
  };
};

describe('hub-epoch — the line lifecycle', () => {
  test('every writer boot bumps AND persists the line before serving; welcome carries it', async () => {
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const h1 = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b', idle: mkIdle() });
    assert.strictEqual(store.peek().meta.line, 1, 'bump persisted at open, before any welcome');
    assert.strictEqual(store.peek().meta.writes, 0, 'et writes reporté');
    assert.strictEqual(store.peek().meta.fence, 1, '[FENCE] et le jeton assigné DANS la même écriture STRICT — jamais un writer servi sans jeton durable');
    const a = wire(h1.core, 'ctx:a');
    a.connect(); a.deliver();
    assert.strictEqual(a.changes.length >= 1, true);
    h1.core.dispose();
    const h2 = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b', idle: mkIdle() });
    assert.strictEqual(store.peek().meta.line, 2, 'a NEW writer is a NEW line — every boot');
    assert.strictEqual(store.peek().meta.writes, 0, 'writes reporté');
    assert.strictEqual(store.peek().meta.fence, 2, '[FENCE] et un NOUVEAU JETON — la ligne dit « quelle histoire », le jeton dit « qui écrit MAINTENANT »');
    h2.core.dispose();
  });

  test('ephemeral stance: serves the persisted line AS-IS — no bump without the writer lock', async () => {
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const holder = await openDbWriter({ store, lockHost: locks });   // line 1, lock held
    assert.strictEqual(holder.line(), 1);
    const metaBefore = { ...store.peek().meta };     // écrite par le HOLDER (un vrai open), pas par l'éphémère
    const eph = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b', idle: mkIdle() });
    assert.strictEqual(eph.ephemeral, true);
    assert.deepStrictEqual(store.peek().meta, metaBefore,
      'the ephemeral hub never writes the meta — line, writes AND [FENCE] the token (only a ROLE ACQUISITION bumps it, and the ephemeral holds no lock)');
    const a = wire(eph.core, 'ctx:a');
    a.connect(); a.deliver();
    // frozen durable (bootRev) is what keeps an unbumped ephemeral line safe: no purge ever
    assert.strictEqual(eph.core.durableRev(), 0);
    // seal p1 LOW: pin the line the ephemeral SERVES (not just the meta) — a phantom bump
    // here would collide with the next real writer's computed line (false non-regression)
    const raw = [];
    const probe = { postMessage: (m) => raw.push(structuredClone(m)) };
    eph.core.attach(probe);
    eph.core.receive(probe, { t: 'hello', v: 1, ctxId: 'probe', buildSeq: 1, buildId: 'b', lastSeenRev: 0 });
    assert.strictEqual(raw[0].t, 'welcome');
    assert.strictEqual(raw[0].line, 1, 'the SERVED line is the persisted one');
    eph.core.dispose(); holder.dispose();
  });
});

describe('hub-epoch — THE HOLE (§13bis S3bis)', () => {
  test('a divergent line that RACED PAST lastSeen still regresses — acked work survives the fork', async () => {
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const gate = store.gate();                       // journal writes held — durable frozen at 0
    const h1 = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b', idle: mkIdle() });
    const a = wire(h1.core, 'ctx:a');
    a.connect(); a.deliver();                        // welcomed: line 1, rev 0
    a.client.dispatch(FLOAT('pane:mine'));           // submit → commit rev 1 (applied, NOT durable)
    a.deliver();                                     // ack folds: acked-not-durable, retained
    assert.strictEqual(a.client.canonicalRev(), 1);
    assert.strictEqual(a.client.retainedCount(), 1, 'ring holds the acked-not-durable command');
    gate.drop();                                     // CRASH: the pending append is LOST (OS loss)
    await settle();
    h1.core.dispose();                               // the old hub dies; lock releases
    const h2 = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b', idle: mkIdle() });
    assert.strictEqual(store.peek().meta.line, 2);
    const b = wire(h2.core, 'ctx:b');                // another window OUTRACES A's lastSeen
    b.connect(); b.deliver();
    b.client.dispatch(SPLIT_B);
    b.client.dispatch(FLOAT('pane:other', 50));
    b.deliver();
    assert.strictEqual(h2.core.rev(), 2, 'the new line raced past lastSeen=1');
    // A reconnects: rev 2 ≥ lastSeen 1 — the OLD compare would see NO regression and the
    // ring entry would silently die at the next durable purge. The LINE compare sees it.
    a.deliver();                                     // drain h1's dying superseded frame
    a.rewire(h2.core); a.deliver();                  // hello + welcome {line:2, rev:2}
    a.deliver();                                     // fold the re-submission round-trip
    await settle(); a.deliver();
    const hubJson = JSON.stringify(h2.core.state());
    assert.ok(hubJson.includes('pane:mine'), 'the acked command RE-SUBMITTED onto the new line');
    assert.strictEqual(JSON.stringify(a.client.state()), hubJson, 'A converged on the new line');
    h2.core.dispose();
  });

  test('same line, rev advanced: NO regression (no spurious full re-submission churn)', async () => {
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const h1 = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b', idle: mkIdle() });
    const a = wire(h1.core, 'ctx:a');
    a.connect(); a.deliver();
    a.client.dispatch(FLOAT('pane:f'));
    a.deliver();
    await settle();                                  // durable catches up (ungated)
    a.deliver();
    assert.strictEqual(a.client.retainedCount(), 0, 'purged — durability arrived');
    const rebases0 = a.client.rebaseCount();
    a.client.disconnected();
    a.connect(); a.deliver();                        // same line, same rev — plain reconnect
    assert.strictEqual(a.client.rebaseCount(), rebases0, 'no regression rebase on a same-line reconnect');
    assert.strictEqual(h1.core.rev(), 1, 'nothing re-submitted');
    h1.core.dispose();
  });

  test('first welcome is NEVER a regression (lastLine wildcard) — hydration animates nothing', async () => {
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const h = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b', idle: mkIdle() });
    const a = wire(h.core, 'ctx:a');
    a.connect(); a.deliver();
    assert.strictEqual(a.changes[0].animate, false, 'first hydration: no regression flag, no settle');
    h.core.dispose();
  });

  test('seal p2 LOW: hydrating FROM line 0 keeps the line key ARMED — a 0→N fork past lastSeen regresses', async () => {
    // line 0 is a LEGIT served line (ephemeral hub, meta-less store) — a 0-valued sentinel
    // would read « never hydrated » and DISARM the line half of the bi-key: a 0→N fork that
    // also raced past lastSeen would silently purge the ring (and S3ter's line++ would not
    // trigger this client's regression). The sentinel lives at -1, outside the served domain.
    const changes = [];
    const client = createHubClient({ ctxId: 'c', buildSeq: 1, buildId: 'b', initial, onChange: (ch) => changes.push(ch) });
    const sent = [];
    client.connect((m) => sent.push(structuredClone(m)));
    client.handleMessage({ t: 'welcome', v: 1, line: 0, rev: 0, durableRev: 0, buildSeq: 1, state: initial() });
    assert.ok(changes.length >= 1, 'line 0 hydrates — it is a legit served line');
    client.dispatch(FLOAT('pane:mine'));
    const submit = sent.find((m) => m.t === 'submit');
    client.handleMessage({ t: 'commit', rev: 1, cmd: submit.cmd, srcCtxId: 'c', seq: submit.seq });
    assert.strictEqual(client.retainedCount(), 1, 'acked-not-durable retained on line 0');
    client.disconnected();
    const sent2 = [];
    client.connect((m) => sent2.push(structuredClone(m)));
    client.handleMessage({ t: 'welcome', v: 1, line: 1, rev: 5, durableRev: 5, buildSeq: 1, state: initial() });
    assert.ok(sent2.some((m) => m.t === 'submit'), 'the 0→N fork past lastSeen RE-SUBMITTED the ring');
    client.dispose();
  });

  test('door: a welcome without a valid line is refused (client stays unhydrated, offline-first)', async () => {
    const events = [];
    const client = createHubClient({ ctxId: 'c', buildSeq: 1, buildId: 'b', initial, onChange: () => {}, onEvent: (e) => events.push(e) });
    let out = 0;
    client.connect(() => { out += 1; });             // hello counted
    for (const line of [undefined, -1, 1.5, '1', null]) {
      client.handleMessage({ t: 'welcome', v: 1, line, rev: 0, durableRev: 0, buildSeq: 1, state: initial() });
    }
    assert.strictEqual(client.dispatch(FLOAT('pane:x')).applied, true, 'still offline-first');
    assert.strictEqual(out, 1, 'no eager submit — never hydrated by a line-less welcome');
    client.dispose();
  });
});

describe('hub-epoch — the IDB adapter carries the line (seal p3)', () => {
  test('writeMeta uses STRICT durability — the bump must survive an OS rollback of the relaxed journal', async () => {
    const { createIdbDurableStore } = await import('./idb-durable-store.ts');
    const { indexedDB, IDBKeyRange } = await import('fake-indexeddb');
    const seen = [];                                 // [storeNames, durability] per write tx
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
    const spyDb = (d) => ({
      objectStoreNames: d.objectStoreNames,
      createObjectStore: (n, o) => d.createObjectStore(n, o),
      transaction: (stores, mode, opts) => {
        if (mode === 'readwrite') seen.push([stores.join('+'), opts?.durability ?? 'default']);
        return d.transaction(stores, mode, opts);
      },
    });
    const store = createIdbDurableStore(env, `wos-strict-${Math.trunc(1e6 * 0.421)}`);
    await store.writeMeta({ line: 7 });
    await store.appendLog({ rev: 1, cmd: { kind: 'noop' } });
    assert.deepStrictEqual(seen, [['meta+snapshot', 'strict'], ['log', 'relaxed']],
      'meta = strict (survives rollback) et la tx CONSULTE le snapshot ([R46] : la loi lit les DEUX records, atomiquement) ; journal = relaxed (§13bis two-level durability)');
    assert.deepStrictEqual(await store.readMeta(), { line: 7 });
  });

  test('a v1 database (snapshot+log only) upgrades to v2 in place — data preserved, meta added', async () => {
    const { createIdbDurableStore } = await import('./idb-durable-store.ts');
    const { indexedDB, IDBKeyRange } = await import('fake-indexeddb');
    const name = 'wos-v1-migration';
    await new Promise((resolve, reject) => {         // seed a REAL v1 schema, pre-S3bis
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        d.createObjectStore('snapshot');
        d.createObjectStore('log', { keyPath: 'rev' });
      };
      req.onsuccess = () => {
        const tx = req.result.transaction(['snapshot', 'log'], 'readwrite');
        tx.objectStore('snapshot').put({ rev: 3, state: { v1: true } }, 0);
        tx.objectStore('log').put({ rev: 4, cmd: { kind: 'noop' } });
        tx.oncomplete = () => { req.result.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
    const env = { open: (n, v) => indexedDB.open(n, v), upperBound: (x) => IDBKeyRange.upperBound(x) };
    const store = createIdbDurableStore(env, name);  // opens v2 — the idempotent-guard path
    assert.deepStrictEqual(await store.readSnapshot(), { rev: 3, state: { v1: true } }, 'v1 snapshot preserved');
    assert.deepStrictEqual(await store.readLog(), [{ rev: 4, cmd: { kind: 'noop' } }], 'v1 log preserved');
    assert.strictEqual(await store.readMeta(), null, 'meta store added, empty');
    await store.writeMeta({ line: 1, writes: 0 });
    assert.deepStrictEqual(await store.readMeta(), { line: 1, writes: 0 }, 'meta round-trips post-upgrade');
  });
});

describe('hub-epoch — normalize au boot hub (ancre étape 5, parité stricte)', () => {
  const REC2 = (ref) => ({ type: 'watch', contentRef: ref, linkGroup: null, alwaysSolid: false });
  const poisonedState = () => {
    // même graine que le témoin boot-layout : une pose hors-borne (clamp) + une incohérente
    // (démote) — le reducer les refuse, seul le disque peut les porter.
    let st = initial();
    st = { ...st };
    const wsEntry = st.workspaces.find((e) => e.name === st.activeWorkspace);
    const w = wsEntry.layout;
    const spatial = [
      { id: 'pane:zc', anchorMode: 'viewport', zNorm: 9, billboard: true, anchor: { kind: 'viewport', cellFracX: 0.5, cellFracY: 0.5 }, keepAliveIfCulled: false },
      { id: 'pane:zd', anchorMode: 'chart', zNorm: 0.2, billboard: true, anchor: { kind: 'viewport', cellFracX: 0.5, cellFracY: 0.5 }, keepAliveIfCulled: false },
    ];
    const panes = { ...w.panes, 'pane:zc': REC2('zc'), 'pane:zd': REC2('zd') };
    return { ...st, workspaces: st.workspaces.map((e) => (e === wsEntry ? { ...e, layout: { ...w, spatial, panes } } : e)) };
  };

  test('graine empoisonnée : bootHub normalise IDENTIQUEMENT au boot legacy (une seule vérité)', async () => {
    const { bootLayout } = await import('./boot-layout.ts');
    const seed = poisonedState();
    const s1 = createMemoryDurableStore();
    await s1.writeSnapshot({ rev: 7, state: structuredClone(seed) });
    const legacy = await bootLayout({ store: s1, lockHost: createMemoryLockHost(), lockName: 'n1' });
    const s2 = createMemoryDurableStore();
    await s2.writeSnapshot({ rev: 7, state: structuredClone(seed) });
    const hub = await bootHub({ store: s2, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b', idle: mkIdle() });
    assert.strictEqual(JSON.stringify(hub.core.state()), JSON.stringify(legacy.model.state()),
      'BYTE-PARITY : le hub applique la même passe fencée que le legacy');
    const w = hub.core.state().workspaces.find((e) => e.name === hub.core.state().activeWorkspace).layout;
    assert.strictEqual(w.spatial.length, 1, 'incohérent démoté hors de la lane');
    assert.strictEqual(w.spatial[0].zNorm, 1, 'zNorm 9 clampé');
    legacy.dispose(); hub.core.dispose();
  });

  test('seal p17 : la stance ÉPHÉMÈRE normalise AUSSI — le jumeau non témoigné du seam writer', async () => {
    // bootHub a DEUX seams d'hydratation ; seul celui du writer était témoigné (au-dessus).
    // Mesuré avant paiement : retirer normalizeBootState du bras ÉPHÉMÈRE survivait à 498
    // tests. Or la stance éphémère (verrou wos-db-writer tenu AILLEURS) sert welcome.state à
    // TOUTES les fenêtres : sans la passe, la bombe-lentille du sceau p8 (conteneur splitTree
    // ABSENT sur un satellite) traverserait intacte — et la porte d'hydratation CLIENT la
    // REFUSE, donc zéro hydratation dans chaque fenêtre tant que le writer est tenu ailleurs.
    const locks = createMemoryLockHost();
    const held = await locks.acquire('wos-db-writer');            // un AUTRE realm tient le writer
    assert.notStrictEqual(held, null, 'fixture : le verrou est bien pris');
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 7, state: structuredClone(poisonedState()) });
    const hub = await bootHub({ store, lockHost: locks, initial, buildSeq: 1, buildId: 'b', idle: mkIdle() });
    assert.strictEqual(hub.ephemeral, true, 'fixture : la stance EST éphémère');
    const w = hub.core.state().workspaces.find((e) => e.name === hub.core.state().activeWorkspace).layout;
    assert.strictEqual(w.spatial.length, 1, 'incohérent démoté hors de la lane, comme au bras writer');
    assert.strictEqual(w.spatial[0].zNorm, 1, 'zNorm 9 clampé');
    hub.core.dispose(); held.release();
  });

  test('version-fence : un snapshot PROUVÉ plus neuf traverse le boot hub INTACT', async () => {
    const seed = { ...poisonedState(), version: 999 };
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 7, state: structuredClone(seed) });
    const hub = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b', idle: mkIdle() });
    assert.strictEqual(JSON.stringify(hub.core.state()), JSON.stringify(seed),
      'des formes plus neuves ne sont JAMAIS mutilées');
    hub.core.dispose();
  });
});

describe('hub-epoch — consumer interactions (seal p5)', () => {
  test('MED: our connection YIELDS to a newer schema open — no wedged boot at the next version bump', async () => {
    const { createIdbDurableStore } = await import('./idb-durable-store.ts');
    const { indexedDB, IDBKeyRange } = await import('fake-indexeddb');
    const name = 'wos-versionchange-yield';
    const env = { open: (n, v) => indexedDB.open(n, v), upperBound: (x) => IDBKeyRange.upperBound(x) };
    const store = createIdbDurableStore(env, name);
    await store.writeMeta({ line: 1, writes: 0 });              // our v2 connection is now open and idle
    let blocked = false;
    let opened = false;
    const req = indexedDB.open(name, 3);             // the NEXT deploy's schema bump
    req.onblocked = () => { blocked = true; };
    req.onupgradeneeded = () => {};
    req.onsuccess = () => { opened = true; req.result.close(); };
    req.onerror = () => {};
    try {
      for (let i = 0; i < 60 && !opened; i++) await new Promise((r) => setImmediate(r));
      assert.strictEqual(opened, true, 'the v3 open completed — our connection yielded (versionchange → close)');
      assert.strictEqual(blocked, false, 'never even blocked');
    } finally {
      store.close();                                 // hermetic exit BOTH branches: a wedged v3
      await new Promise((r) => setImmediate(r));     // open would otherwise hold the event loop
    }
  });

  test('LOW: a WRITES-broken store degrades the boot to READER — never a white-screen regression', async () => {
    const { bootLayout } = await import('./boot-layout.ts');
    const mem = createMemoryDurableStore();
    const broken = {
      readMeta: () => mem.readMeta(), readSnapshot: () => mem.readSnapshot(), readLog: () => mem.readLog(),
      writeMeta: async () => { throw new Error('QuotaExceededError'); },
      appendLog: async () => { throw new Error('QuotaExceededError'); },
      writeSnapshot: async () => { throw new Error('QuotaExceededError'); },
      acquireEpoch: async () => { throw new Error('QuotaExceededError'); },   // [SEAM] le bump d'époque est une ÉCRITURE : un store mort l'est là aussi
      truncateLog: async () => { throw new Error('QuotaExceededError'); },
    };
    const locks = createMemoryLockHost();
    const b = await bootLayout({ store: broken, lockHost: locks, lockName: 'wq' });
    assert.strictEqual(b.readOnly, true, 'reads work, writes broken ⇒ reader stance (pre-S3bis behaviour preserved)');
    b.dispose();
    const b2 = await bootLayout({ store: createMemoryDurableStore(), lockHost: locks, lockName: 'wq' });
    assert.strictEqual(b2.readOnly, false, 'the failed bump released the lease — no zombie');
    b2.dispose();
  });
});

describe('hub-epoch — noticeNewerBuild (the bus-learned skew trigger)', () => {
  test('strictly newer drains ONCE (superseded broadcast, writer released); ≤ mine is a no-op', async () => {
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const h = await bootHub({ store, lockHost: locks, initial, buildSeq: 3, buildId: 'b', idle: mkIdle() });
    const a = wire(h.core, 'ctx:a');
    a.connect(); a.deliver();
    h.core.noticeNewerBuild(2);                      // older
    h.core.noticeNewerBuild(3);                      // equal
    h.core.noticeNewerBuild(3.5);                    // non-integer ABOVE the threshold — only
    h.core.noticeNewerBuild(Infinity);               // isInteger refuses these (seal p4 LOW)
    assert.strictEqual(h.core.superseded(), false, 'only STRICTLY newer drains');
    h.core.noticeNewerBuild(4);
    assert.strictEqual(h.core.superseded(), true);
    h.core.noticeNewerBuild(5);                      // idempotent past supersession
    await settle();
    a.deliver();
    assert.strictEqual(a.events.filter((e) => e.type === 'needs-reconnect').length, 1, 'ONE superseded broadcast');
    const second = await openDbWriter({ store, lockHost: locks });
    assert.ok(second, 'the drained hub released the writer lock');
    second.dispose();
    h.core.dispose();
  });
});
