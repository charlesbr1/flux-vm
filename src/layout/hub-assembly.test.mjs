// src/layout/hub-assembly.test.mjs — P7 ancre (étapes 2+3) : worker-main × window-boot sur
// de VRAIS MessageChannels — le jumeau node de l'ancre headed. Course de boot bout-en-bout ·
// la LOI hold-avant-hello STRUCTURELLE (ordre espionné) · filet (b) e2e (mort sale → roster) ·
// LE SCÉNARIO ROI : mort du worker → respawn → ligne+1 → régression bi-clé → ring convergé ·
// stale ne suit pas son successeur · skew par bus (vieux hub drainé par l'annonce du neuf) ·
// verbes Page-Lifecycle câblés (visibilité → roster ; freeze/resume → couronne).
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { MessageChannel } from 'node:worker_threads';
import { startHubWorker } from './hub-worker-main.ts';
import { bootHubWindow } from './hub-window-boot.ts';
import { createMemoryDurableStore, createMemoryLockHost } from './db-writer.ts';
import { createMemoryTombstoneHost, winTombstoneName } from './hub-presence.ts';
import { resolveWindowIdentity } from './window-identity.ts';
import { migrateFromLegacy, STRUCTURAL, paneScope, DEFAULT_CHART_CELL_ID } from './layout-store.ts';

const initial = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
const REC = (type = 'watch') => ({ type, contentRef: `ref:${type}`, linkGroup: null, alwaysSolid: false });
const FLOAT = (id, x = 10) => ({ kind: 'float-pane', paneId: id, rect: { x, y: 20, w: 200, h: 150 }, z: 1, pinned: false, paneRecord: REC(), index: null, scope: paneScope(id) });
const SPLIT_B = { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:b', paneId: 'pane:b', paneRecord: REC('panel'), scope: STRUCTURAL };
const mkIdle = () => ({ schedule() { return () => {}; } });
const settle = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const until = async (cond, n = 400) => {
  for (let i = 0; i < n; i++) { if (cond()) return; await new Promise((r) => setImmediate(r)); }
  assert.ok(cond(), 'until: condition never held');
};

const wrapNodePort = (mp) => ({
  postMessage: (data) => mp.postMessage(data),
  onMessage: (cb) => { const l = (d) => cb(d); mp.on('message', l); mp.unref(); return () => mp.off('message', l); },
  onClose: (cb) => { const l = () => cb(); mp.on('close', l); mp.unref(); return () => mp.off('close', l); },
  start: () => mp.start?.(),
});
const channel = () => { const { port1, port2 } = new MessageChannel(); port1.unref(); port2.unref(); return { port1, port2 }; };
/** node MessagePort satisfies BrowserPortLike structurally?— no (EventEmitter). The worker env
 *  seam takes BrowserPortLike; here we bypass wrapBrowserPort by feeding the SERVER directly
 *  through onConnectPort with an addEventListener-shim over the node port. */
const asBrowserPort = (mp) => ({
  postMessage: (d) => mp.postMessage(d),
  start: () => mp.start?.(),
  addEventListener: (ty, l) => { mp.on(ty, ty === 'message' ? (d) => l({ data: d }) : () => l({})); mp.unref(); },
  removeEventListener: () => {},                     // teardown via close (witness scope)
});

const mkBus = () => {
  const subs = new Set();
  return {
    announce(seq) { for (const cb of [...subs]) cb(seq); },
    onAnnounce(cb) { subs.add(cb); return () => subs.delete(cb); },
  };
};

/** a full worker over twins + a connect-factory the windows call (fresh channel per call).
 *  dispose() = LA MORT DU REALM, fidèle à la plateforme (sceau p3) : un SharedWorker qui
 *  meurt FERME ses MessagePorts (net (a) — l'event close côté fenêtre) ; le twin doit le
 *  faire aussi, sinon la mort est un silence que rien ne signale (et le KING ne récupérait
 *  que par la boucle needs-reconnect infinie — le défaut payé p3 — au lieu du close). */
const mkWorkerHost = ({ store, locks, tombs, bus, buildSeq = 1, terminate }) => {
  let onPort = () => {};
  const serverPorts = [];
  const worker = startHubWorker({
    onConnectPort: (cb) => { onPort = cb; },
    store, lockHost: locks, tombstoneHost: tombs,
    buildSeq, buildId: `b${buildSeq}`, initial, idle: mkIdle(), bus,
    ...(terminate !== undefined ? { terminate } : {}),
  });
  return {
    worker,
    connect() {
      const { port1, port2 } = channel();
      serverPorts.push(port2);
      onPort(asBrowserPort(port2));
      return wrapNodePort(port1);
    },
    dispose() {
      worker.dispose();
      for (const p of serverPorts.splice(0)) p.close();
    },
  };
};

const winEnv = (host, tombs, bus, ctxId, over = {}) => {
  const changes = [];
  const events = [];
  const fired = { vis: [], freeze: [], resume: [] };
  const env = {
    ctxId, buildSeq: 1, buildId: 'b1', initial,
    tombstoneHost: tombs,
    connectWorker: () => host.connect(),
    visible: () => env._visible,
    _visible: true,
    onVisibilityChange: (cb) => { fired.vis.push(cb); return () => {}; },
    onFreeze: (cb) => { fired.freeze.push(cb); return () => {}; },
    onResume: (cb) => { fired.resume.push(cb); return () => {}; },
    bus,
    onChange: (c) => changes.push(c),
    onEvent: (e) => events.push(e),
    ...over,
  };
  return { env, changes, events, fired };
};

describe('hub-assembly — the node twin of the headed anchor', () => {
  test('boot race e2e: window boots WHILE the worker boots — hydrated, round-trip converges', async () => {
    const store = createMemoryDurableStore();
    const gate = store.gate();                       // hold the boot open a moment (race window)
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    const host = mkWorkerHost({ store, locks: createMemoryLockHost(), tombs, bus });
    const a = winEnv(host, tombs, bus, 'wA');
    const win = await bootHubWindow(a.env);          // hello lands while IDB is still opening
    gate.open();
    const booted = await host.worker.ready;
    await until(() => a.changes.length >= 1);        // welcome crossed (buffered → flushed)
    win.client.dispatch(FLOAT('pane:f'));
    await until(() => booted.core.rev() === 1);
    await until(() => JSON.stringify(win.client.state()) === JSON.stringify(booted.core.state()));
    assert.strictEqual(win.reconnects(), 0);
    win.dispose(); host.dispose();
  });

  test('THE LAW is structural: the tombstone GRANT lands before connectWorker is ever called — call order is NOT enough (seal S4-3 pass-1)', async () => {
    // HARDENED (measured): the previous spy logged the waitAcquire CALL, so an UN-AWAITED
    // hold kept the call order [lock, port] intact and stayed GREEN — while on a platform
    // whose grant lags one task the hello outruns the hold and the hub's death-waiter lands
    // on a FREE name: phantom death of a LIVING window (deaths=1 from d≥2 on the probe).
    // The spy now DELAYS every grant two tasks and logs at RESOLUTION — the law must hold
    // on GRANT order, which is what «held before hello» means.
    const order = [];
    const tombs = createMemoryTombstoneHost();
    const spyTombs = {
      waitAcquire: (name, opts) =>
        new Promise((r) => setImmediate(() => setImmediate(r)))
          .then(() => tombs.waitAcquire(name, opts))
          .then((l) => { order.push(`granted:${name}`); return l; }),
    };
    const bus = mkBus();
    const host = mkWorkerHost({ store: createMemoryDurableStore(), locks: createMemoryLockHost(), tombs: spyTombs, bus });
    const a = winEnv(host, spyTombs, bus, 'wA', {
      connectWorker: () => { order.push('port'); return host.connect(); },
    });
    const win = await bootHubWindow(a.env);
    await host.worker.ready;
    const iGrant = order.indexOf('granted:wos-win:wA');
    const iPort = order.indexOf('port');
    assert.ok(iGrant >= 0 && iPort >= 0, `both events observed (${JSON.stringify(order)})`);
    assert.ok(iGrant < iPort, `the GRANT lands before the port exists (${JSON.stringify(order)})`);
    win.dispose(); host.dispose();
  });

  test('S4-3 URL chain e2e: resolve (tryAcquire, zero steal) → boot with the PROVIDED lease (zero internal hold) → hello under the URL ctxId → dispose releases the transferred lease', async () => {
    const tombs = createMemoryTombstoneHost();
    // the spy separates the WINDOW's steal-acquire (the internal hold this chain must skip)
    // from the HUB's death-waiter (signal, no steal — expected, that is net (b) arming)
    const steals = [];
    const spyTombs = {
      tryAcquire: (name) => tombs.tryAcquire(name),
      waitAcquire: (name, opts) => {
        if (opts?.steal === true) steals.push(name);
        return tombs.waitAcquire(name, opts);
      },
    };
    const bus = mkBus();
    const host = mkWorkerHost({ store: createMemoryDurableStore(), locks: createMemoryLockHost(), tombs: spyTombs, bus });
    const id = await resolveWindowIdentity('https://app.test/chart.html?hub=1&role=satellite&ws=W&parent=ctx-p&handoff=ctx-sat', spyTombs);
    assert.strictEqual(id.kind, 'satellite', 'free name ⇒ satellite');
    const a = winEnv(host, spyTombs, bus, id.ctxId, { tombstone: id.tombstone });
    const win = await bootHubWindow(a.env);
    await host.worker.ready;
    await until(() => a.events.some((e) => e.type === 'roster' && e.wins.some((w) => w.ctxId === 'ctx-sat')));
    assert.deepStrictEqual(steals, [], 'NO steal-acquire anywhere: the resolver tryAcquired, boot skipped the internal hold');
    win.dispose();
    // ownership transferred: dispose released the PROVIDED lease. MEASURED here (design (S4),
    // the F5 transient): the hub's death-waiter is granted on our release and holds the name
    // for ONE task (release inside a .then) — a same-tick probe reads null. Tick past it.
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    const probe = await tombs.tryAcquire(winTombstoneName('ctx-sat'));
    assert.notStrictEqual(probe, null, 'dispose released the transferred lease (post-transient)');
    probe.release();
    host.dispose();
  });

  test('seal S4-3 p4 MED: a FAILED internal hold (null) NEVER wires — offline-first; the hello cannot outrun a hold that never happened', async () => {
    // Measured pre-fix: holdWindowTombstone can resolve null (web adapter — request rejected
    // pre-grant: prerendering document, opaque origin) and the boot let it through silently;
    // the window helloed WITHOUT holding wos-win:<ctxId>, the hub's death-waiter landed on a
    // never-held name and was granted AT ONCE — phantom detach at roster time, then the same
    // silent write-dead hole as the desync HIGH (hydrated-looking, clients()=[], dispatch
    // landed=false, zero events). « Hold before hello » means NO hold ⇒ NO hello at all: the
    // local model lives offline-first, a reload retries. No re-wire can fire either — every
    // reconnection trigger is transport-born, and no port ever exists.
    const tombs = createMemoryTombstoneHost();
    // the WINDOW's host fails its steal-acquire; the hub keeps the real one
    const nullTombs = {
      tryAcquire: (n) => tombs.tryAcquire(n),
      waitAcquire: (n, o) => (o?.steal === true ? Promise.resolve(null) : tombs.waitAcquire(n, o)),
    };
    const bus = mkBus();
    const host = mkWorkerHost({ store: createMemoryDurableStore(), locks: createMemoryLockHost(), tombs, bus });
    let portsMade = 0;
    const a = winEnv(host, nullTombs, bus, 'wA', {
      connectWorker: () => { portsMade += 1; return host.connect(); },
    });
    const win = await bootHubWindow(a.env);
    await host.worker.ready;
    for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
    assert.strictEqual(portsMade, 0, 'NEVER wired: no port, no hello, no phantom roster entry');
    const r = win.client.dispatch(FLOAT('pane:off'));
    assert.strictEqual(r.applied, true, 'offline-first: the local model lives');
    win.dispose(); host.dispose();
  });

  test('S4-3 INVARIANT (h): NO lifecycle verb releases the tombstone — freeze/resume/visibility leave it HELD and the window rostered; ONLY dispose frees it', async () => {
    // The law S4-5 is chartered to stand on (design (h)): the tombstone releases at document
    // DEATH (or dispose) only, never at pagehide/freeze. A bfcached page that released would
    // be detached ALIVE — its pageshow postMessage lands on a port hub-core silently drops
    // (a perfect zombie) — and a true twin's contended waiter would be granted WRONGLY.
    // Measured today: no runtime path wires pagehide to dispose (chart-boot carries only
    // beforeunload→flush), so this witness pins the seam truth BEFORE S4-5 adds its goodbye
    // FRAME on pagehide — the frame must never morph into a release.
    const tombs = createMemoryTombstoneHost();
    const bus = mkBus();
    const host = mkWorkerHost({ store: createMemoryDurableStore(), locks: createMemoryLockHost(), tombs, bus });
    const a = winEnv(host, tombs, bus, 'wA');
    const win = await bootHubWindow(a.env);
    await host.worker.ready;
    await until(() => a.events.some((e) => e.type === 'roster'));
    // fire EVERY lifecycle verb the boot seam knows, both directions
    a.env._visible = false;
    for (const cb of a.fired.vis) cb();
    for (const cb of a.fired.freeze) cb();
    for (const cb of a.fired.resume) cb();
    a.env._visible = true;
    for (const cb of a.fired.vis) cb();
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(await tombs.tryAcquire(winTombstoneName('wA')), null, 'the tombstone is STILL HELD after every lifecycle verb');
    const lastRoster = [...a.events].reverse().find((e) => e.type === 'roster');
    assert.ok(lastRoster.wins.some((w) => w.ctxId === 'wA'), 'never death-detached: still rostered');
    // the CONTRAST that completes the invariant: dispose alone frees the name
    win.dispose();
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    const probe = await tombs.tryAcquire(winTombstoneName('wA'));
    assert.notStrictEqual(probe, null, 'ONLY dispose released it (post-transient probe)');
    probe.release();
    host.dispose();
  });

  test('S4-3 LAW (S3) re-adjudged (seal p3 MED): a same-ctxId hello EVICTS the rostered twin — theft yields ONE truthful entry, the original is zombied at once, and nothing is deferred', async () => {
    // HISTORY (the measurements this fix answers): pre-eviction, a steal gave roster [W,W]
    // with ZERO detach, the original's crash was invisible FOR LIFE (its waiter stayed queued
    // behind the thief's lease), and the phantom detach fired only at the thief's death. Then
    // seal pass-3 measured the SAME three damages with ZERO steal — pure FIFO: the net-(b)
    // waiter is posed at hello, AFTER the tombstone grant, so a second same-handoff document
    // resolving inside the grant→hello window queues ahead of it. The cure (hub-core onHello)
    // evicts the rostered twin: the helloer provably OWNS wos-win:<ctxId> (hold-before-hello),
    // so the earlier port is dead or dispossessed — accepted-newcomer, never a refuse-gate.
    const tombs = createMemoryTombstoneHost();
    const bus = mkBus();
    const host = mkWorkerHost({ store: createMemoryDurableStore(), locks: createMemoryLockHost(), tombs, bus });
    const lastRoster = (evts) => [...evts].reverse().find((e) => e.type === 'roster');
    const obs = winEnv(host, tombs, bus, 'wObs');
    const winObs = await bootHubWindow(obs.env);
    await host.worker.ready;
    const a = winEnv(host, tombs, bus, 'wDup');
    const winA = await bootHubWindow(a.env);
    await until(() => { const r = lastRoster(obs.events); return r !== undefined && r.wins.filter((w) => w.ctxId === 'wDup').length === 1; });
    // the thief boots the SAME ctxId: its internal steal takes the name, its hello EVICTS
    const b = winEnv(host, tombs, bus, 'wDup');
    const winB = await bootHubWindow(b.env);
    for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
    assert.strictEqual(lastRoster(obs.events).wins.filter((w) => w.ctxId === 'wDup').length, 1,
      'ONE truthful entry — the dispossessed original was evicted at the hello, not deferred');
    // the zombied original dies — its entry is already gone, nothing moves
    const rostersBefore = obs.events.filter((e) => e.type === 'roster').length;
    winA.dispose();
    for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
    assert.strictEqual(lastRoster(obs.events).wins.filter((w) => w.ctxId === 'wDup').length, 1,
      "the evicted original's death is a no-op — the surviving entry is the thief's");
    assert.strictEqual(obs.events.filter((e) => e.type === 'roster').length, rostersBefore,
      'not a single roster frame moved for an already-evicted port');
    winB.dispose();
    await until(() => { const r = lastRoster(obs.events); return r !== undefined && r.wins.every((w) => w.ctxId !== 'wDup'); });
    winObs.dispose(); host.dispose();
  });

  test('S4-3 seal p3 MED, the FIFO ghost measure: a successor adopting through the grant→hello window CLEARS the crashed twin at its hello — no ghost outlives the eviction, its stale waiter is canceled', async () => {
    // The zero-steal reproduction (measured on the bare locks: deathsAfterCrash=0 in this
    // order): the original holds its tombstone but has NOT helloed yet; a second same-handoff
    // document (tab restore, bookmark double-click) posts its NON-stealing adoption FIRST;
    // the original hellos (hub waiter queued SECOND); the original crashes dirty (platform
    // auto-release, port wedged silent) — FIFO grants the SUCCESSOR, the hub's waiter stays
    // queued behind its lease, and pre-fix the ghost stayed rostered until the successor
    // died. Post-fix: the successor's hello evicts the ghost (and detachPort CANCELS the
    // stale death-waiter — no phantom grant later).
    const tombs = createMemoryTombstoneHost();
    // waiter-liveness spy (seal p4 LOW — E4): the design ★★ AND this witness's title promise
    // « the stale waiter is canceled », but nothing asserted it — an eviction that merely
    // un-rostered (ports.delete instead of detachPort) LEAKED one death-waiter per eviction
    // (aliveW 1→2, 3 on a batch) and the whole suite stayed green. Live = posted non-steal
    // waiters minus settled ones (a canceled watch settles null, a granted one settles lease).
    const alive = new Map();
    const spyTombs = {
      tryAcquire: (n) => tombs.tryAcquire(n),
      waitAcquire: (n, o) => {
        if (o?.steal === true) return tombs.waitAcquire(n, o);
        alive.set(n, (alive.get(n) ?? 0) + 1);
        return tombs.waitAcquire(n, o).then((l) => { alive.set(n, alive.get(n) - 1); return l; });
      },
    };
    const bus = mkBus();
    const host = mkWorkerHost({ store: createMemoryDurableStore(), locks: createMemoryLockHost(), tombs: spyTombs, bus });
    const lastRoster = (evts) => [...evts].reverse().find((e) => e.type === 'roster');
    const obs = winEnv(host, spyTombs, bus, 'wObs');
    const winObs = await bootHubWindow(obs.env);
    await host.worker.ready;
    // the original's GRANT, before any hello (we hold the lease ourselves = the boot's hold)
    const origLease = await spyTombs.waitAcquire(winTombstoneName('wSat'));
    // the second document resolves NOW — its adoption waiter queues FIRST (the race window)
    const id2 = await resolveWindowIdentity('https://app.test/chart.html?hub=1&role=satellite&handoff=wSat', spyTombs);
    assert.strictEqual(id2.kind, 'contended', 'precondition: the successor is queued');
    // the original hellos (provided lease — the boot chain), hub waiter queues SECOND
    const a = winEnv(host, spyTombs, bus, 'wSat', { tombstone: origLease });
    const winA = await bootHubWindow(a.env);
    await until(() => { const r = lastRoster(obs.events); return r !== undefined && r.wins.some((w) => w.ctxId === 'wSat'); });
    // DIRTY crash: platform auto-releases the tombstone; the port stays wedged (no dispose).
    // FIFO grants the successor — the hub's death-waiter does NOT fire (measured: deaths=0).
    origLease.release();
    const adopted = await id2.adopt;                 // resolution guaranteed — the release happened
    assert.notStrictEqual(adopted, null);
    for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
    assert.strictEqual(lastRoster(obs.events).wins.filter((w) => w.ctxId === 'wSat').length, 1,
      'pre-hello: the ghost entry is still rostered (net (b) stayed queued — the measured hole)');
    // the successor boots under the adopted lease: its hello EVICTS the ghost
    const b = winEnv(host, spyTombs, bus, 'wSat', { tombstone: adopted });
    const winB = await bootHubWindow(b.env);
    for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
    assert.strictEqual(lastRoster(obs.events).wins.filter((w) => w.ctxId === 'wSat').length, 1,
      'post-hello: EXACTLY one truthful entry — the ghost was evicted, the successor is rostered');
    assert.strictEqual(alive.get(winTombstoneName('wSat')) ?? 0, 1,
      "the ghost's stale death-waiter was CANCELED — exactly one live waiter remains (the successor's watch)");
    // and the ghost's stale waiter was CANCELED: the successor's death produces ONE clean detach
    winB.dispose();
    await until(() => { const r = lastRoster(obs.events); return r !== undefined && r.wins.every((w) => w.ctxId !== 'wSat'); });
    winA.dispose();                                  // wedged-port teardown, already evicted — no-op
    winObs.dispose(); host.dispose();
  });

  test('net (b) e2e: a DIRTY death (tombstone released, port wedged) shrinks the roster at the peer', async () => {
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    const host = mkWorkerHost({ store: createMemoryDurableStore(), locks: createMemoryLockHost(), tombs, bus });
    const a = winEnv(host, tombs, bus, 'wA');
    const b = winEnv(host, tombs, bus, 'wB');
    const winA = await bootHubWindow(a.env);
    const winB = await bootHubWindow(b.env);
    await host.worker.ready;
    await until(() => a.events.some((e) => e.type === 'roster' && e.wins.length === 2));
    // dirty crash twin for B: the platform auto-releases its tombstone; the PORT never closes
    const staleB = await tombs.waitAcquire('wos-win:wB', { steal: true });   // evict = crash sim
    staleB.release();
    await until(() => a.events.some((e) => e.type === 'roster' && e.wins.length === 1 && e.wins[0].ctxId === 'wA'));
    winA.dispose(); winB.dispose(); host.dispose();
  });

  test('LE SCÉNARIO ROI: worker dies → auto-reconnect respawns → line+1 → bi-key regression converges the ring', async () => {
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const tombs = createMemoryTombstoneHost();
    const bus = mkBus();
    let host = mkWorkerHost({ store, locks, tombs, bus });
    const gate = store.gate();                       // durability held → the ring RETAINS
    const a = winEnv(host, tombs, bus, 'wA', {
      connectWorker: () => host.connect(),           // late-bound: reconnections hit the CURRENT host
    });
    const win = await bootHubWindow(a.env);
    const b1 = await host.worker.ready;
    await until(() => a.changes.length >= 1);
    win.client.dispatch(FLOAT('pane:mine'));
    await until(() => b1.core.rev() === 1);          // acked, NOT durable (gated)
    await until(() => win.client.retainedCount() === 1);
    gate.drop();                                     // OS loss: the append never lands
    await settle();
    host.dispose();                           // the worker dies; ports close
    // the close-driven policy reconnects to the RESPAWNED worker (fresh host, same store)
    host = mkWorkerHost({ store, locks, tombs, bus });
    const b2 = await host.worker.ready;
    await until(() => win.reconnects() >= 1, 600);
    await until(() => b2.core.rev() >= 1, 600);      // the ring re-submitted onto line 2
    await until(() => JSON.stringify(win.client.state()) === JSON.stringify(b2.core.state()), 600);
    assert.ok(JSON.stringify(b2.core.state()).includes('pane:mine'), 'acked work survived the fork');
    assert.strictEqual(store.peek().meta.line, 2, 'the respawn IS a new line');
    win.dispose(); host.dispose();
  });

  test('stale build does NOT follow its successor: superseded → no reconnect, banner path', async () => {
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    const host = mkWorkerHost({ store: createMemoryDurableStore(), locks: createMemoryLockHost(), tombs, bus, buildSeq: 2 });
    const a = winEnv(host, tombs, bus, 'wA');        // window buildSeq 1 < hub 2 → stale
    const win = await bootHubWindow(a.env);
    const booted = await host.worker.ready;
    await until(() => a.events.some((e) => e.type === 'stale-build'));
    booted.core.noticeNewerBuild(3);                 // the hub itself is then drained
    await until(() => a.events.some((e) => e.type === 'needs-reconnect'));
    await settle();
    assert.strictEqual(win.reconnects(), 0, 'a stale window sits behind its banner — no follow');
    win.dispose(); host.dispose();
  });

  test('bus skew: the NEW window boot announce drains the OLD hub (both triggers wired)', async () => {
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    const host = mkWorkerHost({ store: createMemoryDurableStore(), locks: createMemoryLockHost(), tombs, bus, buildSeq: 1 });
    const a = winEnv(host, tombs, bus, 'wA');
    const win = await bootHubWindow(a.env);
    const booted = await host.worker.ready;
    await until(() => a.changes.length >= 1);
    assert.strictEqual(booted.core.superseded(), false);
    bus.announce(2);                                 // a NEW build's window/worker boots somewhere
    assert.strictEqual(booted.core.superseded(), true, 'the old hub heard the bus and drained');
    win.dispose(); host.dispose();
  });

  test('sceau p1 — BOUCLE MORTE : fenêtre same-build d\'un hub drainé devient STALE (byBuildSeq), zéro re-wire, port fermé au dispose', async () => {
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    const host = mkWorkerHost({ store: createMemoryDurableStore(), locks: createMemoryLockHost(), tombs, bus, buildSeq: 1 });
    let wires = 0; let closed = 0;
    const a = winEnv(host, tombs, bus, 'wA', {
      connectWorker: () => { wires += 1; const p = host.connect(); return { ...p, close: () => { closed += 1; } }; },
    });
    const win = await bootHubWindow(a.env);
    await until(() => a.events.some((e) => e.type === 'roster'));   // welcomée + rosterée
    bus.announce(9);                                 // un build 9 boote quelque part → le hub draine
    await until(() => a.events.some((e) => e.type === 'stale-build' && e.hubBuildSeq === 9));
    await settle(20);                                // toute boucle éventuelle aurait tourné ici
    assert.strictEqual(win.client.staleBuild(), true, 'drainée par PLUS NEUF ⇒ périmée (bannière)');
    assert.strictEqual(win.reconnects(), 0, 'stale ne re-wire JAMAIS — la boucle re-wire→re-superseded est morte');
    assert.strictEqual(wires, 1, 'un seul connectWorker : celui du boot');
    win.dispose(); host.dispose();
    assert.strictEqual(closed, 1, 'dispose ferme le port tenu (rider close — dispose du transport ne le fait pas)');
  });

  test('sceau p3/s3ter — FENCING : le fence COUPE le serveur (onSuperseded) — plus de zombie répondeur ; la fenêtre borne et vit offline', async () => {
    // p3 avait payé la boucle nr→zombie-répondeur ; S3ter la tue STRUCTURELLEMENT :
    // supersede() → onSuperseded → server.dispose() (+ terminate en prod — le realm meurt).
    // Sans terminate (dégradé twin), le zombie ne RÉPOND plus jamais : un seul
    // needs-reconnect (le broadcast du fence), un seul re-wire (muet), puis silence —
    // les compteurs de la fenêtre restent la défense de dernier ressort.
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    const store = createMemoryDurableStore();
    const gate = store.gate();
    let terminated = 0;
    const host = mkWorkerHost({ store, locks: createMemoryLockHost(), tombs, bus, buildSeq: 1, terminate: () => { terminated += 1; } });
    let wires = 0;
    const a = winEnv(host, tombs, bus, 'wA', {
      connectWorker: () => { wires += 1; return host.connect(); },
    });
    const win = await bootHubWindow(a.env);
    try {
      await until(() => a.events.some((e) => e.type === 'roster'));   // welcomée — compteurs ré-armés
      win.client.dispatch(FLOAT('pane:f'));
      await until(() => win.client.retainedCount() === 1);            // acked, pas durable (gaté)
      gate.drop();                                   // l'append échoue → persist reject → FENCE : supersede(0) + serveur coupé
      await until(() => a.events.some((e) => e.type === 'needs-reconnect'));
      await settle(30);                              // toute boucle tournerait ici
      assert.strictEqual(win.client.staleBuild(), false, 'byBuildSeq=0 (fail-stop) ne périme personne');
      assert.strictEqual(a.events.filter((e) => e.type === 'needs-reconnect').length, 1, 'UN seul nr : le serveur coupé ne répond plus aux late-hellos');
      assert.strictEqual(wires, 2, 'boot + le re-wire du nr (muet) — plus jamais de cycle');
      assert.strictEqual(win.reconnects(), 1);
      assert.strictEqual(terminated, 1, 'la TERMINAISON (ruling p3→S3ter) : le realm est tué exactement une fois');
      assert.strictEqual(win.client.dispatch(FLOAT('pane:g')).applied, true, 'offline-first derrière');
    } finally {
      win.dispose(); host.dispose();
    }
  });

  test('s3ter-sceau p1 — BOUCLE WELCOME-THEN-FENCE MORTE : respawns PROD-FIDÈLES à l\'append cassé ⇒ borné, line ne grimpe plus', async () => {
    // le paiement p1 du sceau S3ter : la terminaison rend chaque re-wire gagnant (respawn
    // frais qui welcome) — un append IDB cassé de façon PERSISTANTE (writeMeta passe,
    // appendLog échoue) faisait welcome (compteurs remis) → re-submit → fence → terminate
    // → respawn → … sans borne (sonde : line 18→101/300 ticks, régression bi-clé de toutes
    // les fenêtres par cycle). fruitlessFences (reset au SEUL progrès durable) borne le
    // cycle ; ce témoin modélise le respawn PROD (terminate → host frais, même store).
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    const locks = createMemoryLockHost();
    const raw = createMemoryDurableStore();
    const store = {                                   // append cassé PERSISTANT ; tout le reste passe
      readMeta: () => raw.readMeta(),
      writeMeta: (m) => raw.writeMeta(m),
      readSnapshot: () => raw.readSnapshot(),
      readLog: () => raw.readLog(),
      appendLog: async () => { throw new Error('quota'); },
      writeSnapshot: (x) => raw.writeSnapshot(x),
      acquireEpoch: (b, autorise) => raw.acquireEpoch(b, autorise),      // [SEAM] l'acquisition est une op du store
      truncateLog: (r) => raw.truncateLog(r),
      peek: () => raw.peek(),
    };
    let host = null;
    let spawns = 0;
    const spawn = () => {
      spawns += 1;
      host = mkWorkerHost({ store, locks, tombs, bus, terminate: () => { queueMicrotask(() => { host.dispose(); spawn(); }); } });
    };
    spawn();                                          // la plateforme : terminate ⇒ mort + respawn frais à la demande
    let wires = 0;
    const a = winEnv({ connect: () => host.connect() }, tombs, bus, 'wA', {
      connectWorker: () => { wires += 1; return host.connect(); },
    });
    const win = await bootHubWindow(a.env);
    try {
      await until(() => a.events.some((e) => e.type === 'roster'));   // welcome du 1er spawn
      win.client.dispatch(FLOAT('pane:f'));           // le pending qui re-submit à chaque welcome → fence
      await until(() => a.events.filter((e) => e.type === 'needs-reconnect').length >= 3, 1200);
      await settle(60);                               // la boucle non-bornée tournerait ici (machine-rate)
      assert.ok(wires <= 4, `wires borné (${wires}) — 1 boot + FRUITLESS_MAX retries + marge close`);
      assert.ok(spawns <= 5, `respawns bornés (${spawns})`);
      const line = raw.peek().meta?.line ?? 0;
      assert.ok(line <= 5, `meta.line borné (${line}) — plus de line++ par cycle sans fin`);
      assert.strictEqual(win.client.staleBuild(), false);
      assert.strictEqual(win.client.dispatch(FLOAT('pane:g')).applied, true, 'offline-first derrière la borne');
    } finally {
      win.dispose(); host.dispose();
    }
  });

  test('s3ter-sceau p1 — le PROGRÈS DURABLE ré-arme la borne : des fences ESPACÉS-RÉCUPÉRÉS reconnectent sans limite', async () => {
    // le twin du refus : sans le reset au progrès durable, les fences s\'accumuleraient à
    // vie et le 3e fence — même des heures après recovery — serait refusé à tort. Deux
    // phases de panne (2 échecs d\'append chacune) séparées par des recoveries : chacune
    // doit converger.
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    const locks = createMemoryLockHost();
    const raw = createMemoryDurableStore();
    let failsLeft = 2;
    const store = {
      readMeta: () => raw.readMeta(),
      writeMeta: (m) => raw.writeMeta(m),
      readSnapshot: () => raw.readSnapshot(),
      readLog: () => raw.readLog(),
      appendLog: (r) => { if (failsLeft > 0) { failsLeft -= 1; return Promise.reject(new Error('quota')); } return raw.appendLog(r); },
      writeSnapshot: (x) => raw.writeSnapshot(x),
      acquireEpoch: (b, autorise) => raw.acquireEpoch(b, autorise),      // [SEAM] l'acquisition est une op du store
      truncateLog: (r) => raw.truncateLog(r),
      peek: () => raw.peek(),
    };
    let host = null;
    const spawn = () => {
      host = mkWorkerHost({ store, locks, tombs, bus, terminate: () => { queueMicrotask(() => { host.dispose(); spawn(); }); } });
    };
    spawn();
    const a = winEnv({ connect: () => host.connect() }, tombs, bus, 'wA', {
      connectWorker: () => host.connect(),
    });
    const win = await bootHubWindow(a.env);
    try {
      await until(() => a.events.some((e) => e.type === 'roster'));
      win.client.dispatch(FLOAT('pane:a'));           // phase A : 2 fences puis recovery
      await until(() => win.client.durableRev() >= 1, 1600);
      failsLeft = 2;                                  // phase B : la panne revient
      win.client.dispatch(FLOAT('pane:b', 30));
      await until(() => win.client.durableRev() >= 2, 1600);
      assert.ok(win.client.durableRev() >= 2, 'les deux phases ont convergé — le reset au progrès durable ré-arme la borne');
    } finally {
      win.dispose(); host.dispose();
    }
  });

  test('s3ter-sceau p2 — DURABLE-REWIND : après éviction IDB, la ligne BASSE progresse sous l\'ancien plafond — jamais strandée', async () => {
    // le faux-positif payé p2 : lastDurableSeen était un plafond MONOTONE-VIE — après un
    // rewind légitime (éviction IDB, §13bis ligne-epoch), les avances RÉELLES de la ligne
    // basse (1→2→3, toutes < 100) ne ré-armaient JAMAIS : les fences espacés s\'accumulaient
    // et la fenêtre finissait STRANDÉE hors d\'un hub SAIN. Le plafond est désormais
    // PAR-LIGNE-SERVIE (un welcome plus bas l\'abaisse — sans ré-armer). Ici : monde riche
    // durable 100 → fence → éviction ; ligne basse en alternance append-OK/append-FAIL
    // (progrès intercalé entre les fences — chaque re-submit converge, chaque dispatch
    // suivant fence) : les 4 jalons durables doivent TOUS être atteints.
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    const locks = createMemoryLockHost();
    const rich = createMemoryDurableStore();
    await rich.writeMeta({ line: 3 });
    await rich.writeSnapshot({ rev: 100, state: initial() });
    const fresh = createMemoryDurableStore();
    let phase = 'riche';
    let lowAppends = 0;
    const store = {
      readMeta: () => (phase === 'riche' ? rich : fresh).readMeta(),
      writeMeta: (m) => (phase === 'riche' ? rich : fresh).writeMeta(m),
      readSnapshot: () => (phase === 'riche' ? rich : fresh).readSnapshot(),
      readLog: () => (phase === 'riche' ? rich : fresh).readLog(),
      appendLog: (r) => {
        if (phase === 'riche') return Promise.reject(new Error('quota'));   // le fence déclencheur
        lowAppends += 1;
        return lowAppends % 2 === 1 ? fresh.appendLog(r) : Promise.reject(new Error('quota'));
      },
      writeSnapshot: (x) => (phase === 'riche' ? rich : fresh).writeSnapshot(x),
      acquireEpoch: (b, autorise) => (phase === 'riche' ? rich : fresh).acquireEpoch(b, autorise),   // [SEAM]
      truncateLog: (r) => (phase === 'riche' ? rich : fresh).truncateLog(r),
    };
    let host = null;
    const spawn = () => {
      host = mkWorkerHost({ store, locks, tombs, bus, terminate: () => { queueMicrotask(() => { host.dispose(); phase = 'évincé'; spawn(); }); } });
    };
    spawn();
    const a = winEnv({ connect: () => host.connect() }, tombs, bus, 'wA', {
      connectWorker: () => host.connect(),
    });
    const win = await bootHubWindow(a.env);
    try {
      await until(() => a.events.some((e) => e.type === 'roster'));   // welcome riche : plafond 100
      win.client.dispatch(FLOAT('pane:a'));           // fence riche → éviction → respawns bas
      await until(() => win.client.durableRev() === 1, 1600);   // A re-journalisé sur la ligne basse (1 < 100 !)
      win.client.dispatch(FLOAT('pane:b1', 30));      // append FAIL → fence espacé nº2
      await until(() => win.client.durableRev() === 2, 1600);
      win.client.dispatch(FLOAT('pane:b2', 50));      // fence espacé nº3 — sous plafond monotone, REFUS ici
      await until(() => win.client.durableRev() === 3, 1600);
      win.client.dispatch(FLOAT('pane:b3', 70));
      await until(() => win.client.durableRev() === 4, 1600);
      assert.strictEqual(win.client.staleBuild(), false);
      assert.strictEqual(win.client.durableRev(), 4, 'les 4 jalons atteints — le rewind ré-arme, la fenêtre n\'est jamais strandée');
    } finally {
      win.dispose(); host.dispose();
    }
  });

  test('s3ter-sceau p1 — le PROGRÈS DURABLE ré-arme la borne : des fences ESPACÉS-RÉCUPÉRÉS reconnectent sans limite', async () => {
    // le twin du refus : sans le reset au progrès durable, les fences s\'accumuleraient à
    // vie et le 3e fence — même des heures après recovery — serait refusé à tort. Deux
    // phases de panne (2 échecs d\'append chacune) séparées par des recoveries : chacune
    // doit converger.
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    const locks = createMemoryLockHost();
    const raw = createMemoryDurableStore();
    let failsLeft = 2;
    const store = {
      readMeta: () => raw.readMeta(),
      writeMeta: (m) => raw.writeMeta(m),
      readSnapshot: () => raw.readSnapshot(),
      readLog: () => raw.readLog(),
      appendLog: (r) => { if (failsLeft > 0) { failsLeft -= 1; return Promise.reject(new Error('quota')); } return raw.appendLog(r); },
      writeSnapshot: (x) => raw.writeSnapshot(x),
      acquireEpoch: (b, autorise) => raw.acquireEpoch(b, autorise),      // [SEAM] l'acquisition est une op du store
      truncateLog: (r) => raw.truncateLog(r),
      peek: () => raw.peek(),
    };
    let host = null;
    const spawn = () => {
      host = mkWorkerHost({ store, locks, tombs, bus, terminate: () => { queueMicrotask(() => { host.dispose(); spawn(); }); } });
    };
    spawn();
    const a = winEnv({ connect: () => host.connect() }, tombs, bus, 'wA', {
      connectWorker: () => host.connect(),
    });
    const win = await bootHubWindow(a.env);
    try {
      await until(() => a.events.some((e) => e.type === 'roster'));
      win.client.dispatch(FLOAT('pane:a'));           // phase A : 2 fences puis recovery
      await until(() => win.client.durableRev() >= 1, 1600);
      failsLeft = 2;                                  // phase B : la panne revient
      win.client.dispatch(FLOAT('pane:b', 30));
      await until(() => win.client.durableRev() >= 2, 1600);
      assert.ok(win.client.durableRev() >= 2, 'les deux phases ont convergé — le reset au progrès durable ré-arme la borne');
    } finally {
      win.dispose(); host.dispose();
    }
  });

  test('s3ter-sceau p2 — DURABLE-REWIND : après éviction IDB (ligne basse), le progrès RÉEL ré-arme — la fenêtre n\'est pas strandée', async () => {
    // le faux-positif payé p2 : lastDurableSeen était un plafond MONOTONE-VIE — après un
    // rewind légitime (éviction IDB, §13bis ligne-epoch), un progrès réel sous l\'ancien
    // plafond ne ré-armait jamais : fenêtre STRANDÉE hors d\'un hub SAIN qui welcome.
    // Le plafond est désormais PAR-LIGNE-SERVIE (un welcome plus bas l\'abaisse, sans
    // ré-armer). Phase 1 : durable 100. Éviction : respawns sur store FRAIS, 2 fences
    // puis guérison — la ligne basse converge (sans l\'abaissement : refus au 3e nr, rouge).
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    const locks = createMemoryLockHost();
    const rich = createMemoryDurableStore();          // le monde d\'avant l\'éviction
    await rich.writeMeta({ line: 3 });
    await rich.writeSnapshot({ rev: 100, state: initial() });
    const fresh = createMemoryDurableStore();         // le monde d\'après (évincé)
    let phase = 'riche';
    let failsLeft = 1;                                // 1 fence sur le riche (déclenche l\'« éviction »)…
    const store = {
      readMeta: () => (phase === 'riche' ? rich : fresh).readMeta(),
      writeMeta: (m) => (phase === 'riche' ? rich : fresh).writeMeta(m),
      readSnapshot: () => (phase === 'riche' ? rich : fresh).readSnapshot(),
      readLog: () => (phase === 'riche' ? rich : fresh).readLog(),
      appendLog: (r) => {
        if (failsLeft > 0) { failsLeft -= 1; return Promise.reject(new Error('quota')); }
        return (phase === 'riche' ? rich : fresh).appendLog(r);
      },
      writeSnapshot: (x) => (phase === 'riche' ? rich : fresh).writeSnapshot(x),
      acquireEpoch: (b, autorise) => (phase === 'riche' ? rich : fresh).acquireEpoch(b, autorise),   // [SEAM]
      truncateLog: (r) => (phase === 'riche' ? rich : fresh).truncateLog(r),
    };
    let host = null;
    const spawn = () => {
      host = mkWorkerHost({ store, locks, tombs, bus, terminate: () => { queueMicrotask(() => { host.dispose(); phase = 'évincé'; failsLeft = 1; spawn(); }); } });
      // …au respawn : monde évincé + ENCORE 1 fence sur la ligne basse avant guérison
    };
    spawn();
    const a = winEnv({ connect: () => host.connect() }, tombs, bus, 'wA', {
      connectWorker: () => host.connect(),
    });
    const win = await bootHubWindow(a.env);
    try {
      await until(() => a.events.some((e) => e.type === 'roster'));   // welcome riche : plafond 100
      win.client.dispatch(FLOAT('pane:x'));           // fence sur le riche → éviction → respawns bas
      await until(() => win.client.durableRev() >= 1, 2000);   // la ligne BASSE converge (1 < 100 !)
      assert.ok(win.client.durableRev() >= 1, 'progrès réel sous l\'ancien plafond — ré-armé, pas strandée');
      assert.strictEqual(win.client.staleBuild(), false);
    } finally {
      win.dispose(); host.dispose();
    }
  });

  test('s3ter — PROMOTION INVISIBLE e2e : le tenant meurt, l\'éphémère adopte MÊME LIGNE — durable rejoint rev, ZÉRO événement fenêtre', async () => {
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    // le « vieux writer » tenu DES DEUX CÔTÉS — l'unification navigator.locks (un seul
    // espace de noms en prod) simulée par le harnais.
    const holdL = await locks.acquire('wos-db-writer');
    const holdT = await tombs.waitAcquire('wos-db-writer');
    const host = mkWorkerHost({ store, locks, tombs, bus });
    const a = winEnv(host, tombs, bus, 'wA');
    const win = await bootHubWindow(a.env);
    const booted = await host.worker.ready;
    try {
      assert.strictEqual(booted.ephemeral, true, 'lock tenu ailleurs ⇒ stance éphémère');
      await until(() => a.events.some((e) => e.type === 'roster'));
      win.client.dispatch(FLOAT('pane:e1'));
      win.client.dispatch(FLOAT('pane:e2', 30));
      await until(() => booted.core.rev() === 2);
      assert.strictEqual(booted.core.durableRev(), 0, 'durable GELÉ en stance éphémère');
      const eventsBefore = a.events.length;
      const changesBefore = a.changes.length;
      holdT.release(); holdL.release();              // LA MORT DU TENANT (les deux espaces d\'un coup)
      await until(() => booted.core.durableRev() === 2, 800);   // adoption + journal-forward du tail
      await settle(10);
      assert.deepStrictEqual(store.peek().log.map((r) => r.rev), [1, 2], 'le tail éphémère journal-forwardé');
      // RÉ-ADJUGÉ p19 : la promotion écrit désormais le FINGERPRINT (writes) au compact —
      // l'invariant qui compte est que la LIGNE n'est jamais bumpée (même ligne, 0 implicite)
      assert.strictEqual(store.peek().meta?.line ?? 0, 0, 'la LIGNE n est jamais bumpée par une promotion (0 implicite)');
      assert.strictEqual(a.events.length, eventsBefore, 'ZÉRO événement fenêtre — la promotion est invisible');
      assert.strictEqual(a.changes.length, changesBefore, 'zéro re-render : les frames durable ne touchent pas l\'état');
      win.client.dispatch(FLOAT('pane:e3', 60));     // post-promotion : le flux persiste normalement
      await until(() => booted.core.durableRev() === 3);
    } finally {
      win.dispose(); host.dispose();
    }
  });

  test('s3ter — FOURCHE : l\'IDB a avancé pendant la stance ⇒ superseded(0) + terminaison, lease relâché pour le respawn', async () => {
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const holdL = await locks.acquire('wos-db-writer');
    const holdT = await tombs.waitAcquire('wos-db-writer');
    let terminated = 0;
    const host = mkWorkerHost({ store, locks, tombs, bus, terminate: () => { terminated += 1; } });
    const a = winEnv(host, tombs, bus, 'wA');
    const win = await bootHubWindow(a.env);
    const booted = await host.worker.ready;
    try {
      await until(() => a.events.some((e) => e.type === 'roster'));
      win.client.dispatch(FLOAT('pane:mien'));
      await until(() => booted.core.rev() === 1);
      // un AUTRE contexte durable a écrit pendant notre stance : la base a bougé
      await store.appendLog({ rev: 1, cmd: FLOAT('pane:etranger') });
      holdT.release(); holdL.release();
      await until(() => a.events.some((e) => e.type === 'needs-reconnect'), 800);
      assert.strictEqual(win.client.staleBuild(), false, 'fourche = fail-stop 0 — personne n\'est périmé');
      assert.strictEqual(booted.core.superseded(), true);
      assert.strictEqual(terminated, 1, 'le realm fourché est tué — le respawn frais fera line++ → régression bi-clé');
      assert.ok(await locks.acquire('wos-db-writer'), 'lease relâché par adoptDbWriter — le respawn pourra écrire');
    } finally {
      win.dispose(); host.dispose();
    }
  });

  test('sceau p4 — CRASH-LOOP MORT : des respawns qui meurent AVANT de welcomer ⇒ borné (boot + UN crédit close), offline-first derrière', async () => {
    // le trou payé p4 : le ré-arme-close p3 était INCONDITIONNEL — un worker qui crashe au
    // boot (close avant tout welcome) re-crédittait la borne à chaque cycle : storm de
    // new SharedWorker sans fin (sonde p4 : 51 spawns/50 ticks) et gate de boot pendu.
    const tombs = createMemoryTombstoneHost();
    const bus = mkBus();
    let wires = 0;
    const a = winEnv({ connect: () => { throw new Error('unused'); } }, tombs, bus, 'wA', {
      connectWorker: () => {
        wires += 1;
        const { port1, port2 } = channel();
        setImmediate(() => port2.close());           // la mort au boot : close AVANT tout welcome
        return wrapNodePort(port1);
      },
    });
    const win = await bootHubWindow(a.env);
    try {
      await settle(40);                              // le storm tournerait ici
      assert.strictEqual(wires, 2, 'le wire du boot + UN crédit close — le churn muet s\'arrête');
      assert.strictEqual(win.reconnects(), 1);
      assert.strictEqual(win.client.staleBuild(), false);
      assert.strictEqual(win.client.dispatch(FLOAT('pane:f')).applied, true, 'offline-first derrière la borne');
    } finally {
      win.dispose();                                 // hermétique en ÉCHEC : sous mutant, la boucle wire/close ne survit pas à l'assert (piège nº3 — les setImmediate tiendraient le runner)
    }
  });

  test('sceau p4 — churn POST-welcome : un cycle sain puis des respawns muets ⇒ un seul retry (le crédit d\'époque), pas de storm', async () => {
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    const host = mkWorkerHost({ store: createMemoryDurableStore(), locks: createMemoryLockHost(), tombs, bus });
    let wires = 0;
    let phase = 'sain';
    const a = winEnv(host, tombs, bus, 'wA', {
      connectWorker: () => {
        wires += 1;
        if (phase === 'sain') return host.connect();
        const { port1, port2 } = channel();
        setImmediate(() => port2.close());           // les respawns d'après meurent muets
        return wrapNodePort(port1);
      },
    });
    const win = await bootHubWindow(a.env);
    try {
      await until(() => a.events.some((e) => e.type === 'roster'));   // époque welcomée (crédit plein)
      phase = 'muet';
      host.dispose();                                // mort du realm sain → close → crédit consommé
      await settle(40);
      assert.strictEqual(wires, 2, '1 boot sain + 1 retry muet — le 2e close muet est refusé');
      assert.strictEqual(win.reconnects(), 1);
      assert.strictEqual(win.client.dispatch(FLOAT('pane:g')).applied, true, 'offline-first derrière');
    } finally {
      win.dispose();                                 // hermétique en ÉCHEC (même raison que le crash-loop)
    }
  });

  test('S4-1 e2e — le premier ÉLU s\'annonce : tous voient roster.leader ; sa MORT efface PUIS le successeur s\'annonce', async () => {
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    const host = mkWorkerHost({ store: createMemoryDurableStore(), locks: createMemoryLockHost(), tombs, bus });
    const a = winEnv(host, tombs, bus, 'wA');
    const b = winEnv(host, tombs, bus, 'wB');
    const winA = await bootHubWindow(a.env);
    const winB = await bootHubWindow(b.env);
    try {
      const leadersSeen = (w) => w.events.filter((e) => e.type === 'roster').map((r) => r.leader);
      // A a booté d\'abord : l\'élection Web Locks (FIFO du twin) le couronne → claim → reflet
      await until(() => leadersSeen(a).at(-1) === 'wA' && leadersSeen(b).at(-1) === 'wA');
      // LA MORT DU LEADER : dispose = transport close + tombstone release → funnel detach
      // (clé effacée) → le lock leader se libère → B élu → claim → nouveau reflet.
      winA.dispose();
      await until(() => leadersSeen(b).at(-1) === 'wB', 800);
      const seq = leadersSeen(b);
      const lastA = seq.lastIndexOf('wA');
      assert.ok(seq.slice(lastA + 1).includes(null), 'la frame d\'effacement (detach) précède l\'annonce du successeur');
      assert.strictEqual(seq.at(-1), 'wB');
    } finally {
      winB.dispose(); host.dispose();
    }
  });

  test('S4-1 e2e — respawn du hub : le welcome frais déclenche le RE-claim — le leader est réappris sans action', async () => {
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    let host = mkWorkerHost({ store, locks, tombs, bus });
    const a = winEnv(host, tombs, bus, 'wA', {
      connectWorker: () => host.connect(),
    });
    const win = await bootHubWindow(a.env);
    try {
      const leaders = () => a.events.filter((e) => e.type === 'roster').map((r) => r.leader);
      await until(() => leaders().at(-1) === 'wA');   // élu + claimé + reflété
      host.dispose();                                 // mort du realm — ports fermés (net a)
      host = mkWorkerHost({ store, locks, tombs, bus });   // respawn : il ne sait RIEN du leader
      await until(() => win.reconnects() >= 1, 600);
      await until(() => leaders().at(-1) === 'wA', 800);   // le re-claim du welcome a réappris
      assert.strictEqual(win.client.staleBuild(), false);
    } finally {
      win.dispose(); host.dispose();
    }
  });

  test('sceau p3 — le welcome RÉ-ARME la borne : deux morts/respawns successifs re-welcomés reconnectent les deux fois', async () => {
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    let host = mkWorkerHost({ store, locks, tombs, bus });
    const a = winEnv(host, tombs, bus, 'wA', {
      connectWorker: () => host.connect(),           // host est ré-assigné au respawn — closure vive
    });
    const win = await bootHubWindow(a.env);
    for (let cycle = 1; cycle <= 2; cycle++) {
      await until(() => a.events.filter((e) => e.type === 'roster').length >= cycle);   // welcome vu (borne ré-armée)
      host.dispose();                         // mort du worker : les ports server-side ferment
      host = mkWorkerHost({ store, locks, tombs, bus });
      await until(() => win.reconnects() >= cycle, 600);
    }
    await until(() => a.events.filter((e) => e.type === 'roster').length >= 3);
    assert.strictEqual(win.reconnects(), 2, 'deux reconnexions GAGNANTES — les cycles welcomés ne consomment jamais la borne');
    win.dispose(); host.dispose();
  });

  test('sceau p1 — SUIVI LÉGITIME : fenêtre PLUS NEUVE draine le vieux hub (byBuildSeq = le sien ⇒ pas stale), re-wire vers le frais, ancien port FERMÉ', async () => {
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    // le vieux worker (build 1) vit encore ; la nouvelle page (build 2) arrive. L'URL
    // versionnée ?b=2 keye le respawn : le 2e connect atteint un worker FRAIS build 2.
    const oldHost = mkWorkerHost({ store: createMemoryDurableStore(), locks: createMemoryLockHost(), tombs, bus, buildSeq: 1 });
    let freshHost = null;
    let wires = 0; const closes = [];
    const a = winEnv(oldHost, tombs, bus, 'wNEW', {
      buildSeq: 2, buildId: 'b2',
      connectWorker: () => {
        wires += 1;
        const mine = wires;
        const raw = mine === 1
          ? oldHost.connect()
          : (freshHost ??= mkWorkerHost({ store: createMemoryDurableStore(), locks: createMemoryLockHost(), tombs, bus, buildSeq: 2 })).connect();
        return { ...raw, close: () => { closes.push(mine); } };
      },
    });
    const win = await bootHubWindow(a.env);
    // hello b2 (ou l'annonce bus du boot) draine le vieux hub → superseded byBuildSeq=2
    // (== mien ⇒ PAS stale) → needs-reconnect → re-wire → welcome du frais → roster.
    await until(() => a.events.some((e) => e.type === 'roster'), 800);
    assert.strictEqual(win.client.staleBuild(), false, 'drainé par MOI ⇒ je ne suis pas périmée');
    assert.strictEqual(win.reconnects(), 1, 'exactement un re-wire : vers le respawn de MA version');
    assert.strictEqual(wires, 2);
    assert.deepStrictEqual(closes, [1], 'le re-wire a fermé l\'ANCIEN port (le fuyard du sceau p1)');
    win.dispose();
    assert.deepStrictEqual(closes, [1, 2], 'dispose ferme le port courant');
    freshHost?.dispose(); oldHost.dispose();
  });

  test('S4-2 e2e — un DÉTACHEMENT commité chez A converge chez B (satellite au canonique), le redock de B reconverge — bytes finaux SANS satellites', async () => {
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    const host = mkWorkerHost({ store: createMemoryDurableStore(), locks: createMemoryLockHost(), tombs, bus });
    const a = winEnv(host, tombs, bus, 'wA');
    const b = winEnv(host, tombs, bus, 'wB');
    let winA = null, winB = null;
    try {
      winA = await bootHubWindow(a.env);
      winB = await bootHubWindow(b.env);
      const booted = await host.worker.ready;
      await until(() => a.changes.length >= 1 && b.changes.length >= 1);
      // A structure (une 2e cellule) puis DÉTACHE pane:b vers la fenêtre de B — from matérialisé
      // au dispatch comme le vrai dispatcher (§12bis)
      winA.client.dispatch(SPLIT_B);
      await until(() => booted.core.rev() === 1);
      winA.client.dispatch({
        kind: 'detach-pane', paneId: 'pane:b', toWindow: 'wB',
        rect: { x: 40, y: 30, w: 300, h: 220 }, z: 1, index: null,
        from: { kind: 'cell', cellId: 'cell:b', index: 0, wasActive: true }, scope: STRUCTURAL,
      });
      await until(() => booted.core.rev() === 2);
      // convergence : l'ÉTRANGER (B) voit le satellite wB au canonique, bit-identique partout
      await until(() => JSON.stringify(winB.client.state()) === JSON.stringify(booted.core.state()));
      await until(() => JSON.stringify(winA.client.state()) === JSON.stringify(booted.core.state()));
      const wsB = winB.client.state().workspaces[0].layout;
      assert.deepStrictEqual(Object.keys(wsB.satellites), ['wB'], 'the detach landed in the canonical satellites');
      assert.deepStrictEqual(wsB.satellites.wB.floats.map((f) => f.id), ['pane:b'], 'B sees the arriving float');
      assert.strictEqual(wsB.satellites.wB.splitTree, null, 'fresh window: floats-only');
      // B REDOCKE (le retour explicite) : l'entrée disparaît, le CHAMP disparaît — parité bytes
      winB.client.dispatch({
        kind: 'redock-pane', paneId: 'pane:b',
        to: { kind: 'float', rect: { x: 5, y: 6, w: 200, h: 150 }, z: 3, pinned: false, index: null }, scope: STRUCTURAL,
      });
      await until(() => booted.core.rev() === 3);
      await until(() => JSON.stringify(winA.client.state()) === JSON.stringify(booted.core.state()));
      const finalBytes = JSON.stringify(booted.core.state());
      assert.ok(!finalBytes.includes('"satellites"'), 'the emptied field vanished from the canonical bytes');
      assert.deepStrictEqual(winA.client.state().workspaces[0].layout.floats.map((f) => f.id), ['pane:b'], 'A sees the returned root float');
      assert.strictEqual(winA.reconnects(), 0);
      assert.strictEqual(winB.reconnects(), 0);
    } finally {
      winA?.dispose(); winB?.dispose(); host.dispose();
    }
  });

  test('Page-Lifecycle verbs: visibility reaches the roster; freeze/resume cycle the crown', async () => {
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    const host = mkWorkerHost({ store: createMemoryDurableStore(), locks: createMemoryLockHost(), tombs, bus });
    const mounts = [];
    const a = winEnv(host, tombs, bus, 'wA', {
      onElected: () => mounts.push('up'),
      onDeposed: () => mounts.push('down'),
    });
    const b = winEnv(host, tombs, bus, 'wB');
    const winA = await bootHubWindow(a.env);
    const winB = await bootHubWindow(b.env);
    await host.worker.ready;
    await until(() => mounts.length === 1);          // A won the crown (first candidate)
    await until(() => b.events.some((e) => e.type === 'roster' && e.wins.length === 2));
    a.env._visible = false;
    for (const cb of a.fired.vis) cb();              // visibilitychange → setVisible(false)
    await until(() => b.events.some((e) => e.type === 'roster' && e.wins.some((w) => w.ctxId === 'wA' && w.visible === false)));
    for (const cb of a.fired.freeze) cb();           // freeze → resign
    await until(() => mounts.length === 2 && mounts[1] === 'down');
    for (const cb of a.fired.resume) cb();           // resume → candidate (B never candidated? it did — B holds now)
    await settle();
    winB.leader.resign();                            // B hands back
    await until(() => mounts.length === 3 && mounts[2] === 'up');
    winA.dispose(); winB.dispose(); host.dispose();
  });
});

describe('S4-3 sceau p22 — le waiter S3ter : jamais armé à base nulle ; fail-stop témoigné sur relecture morte', () => {
  const mkBus22 = () => {
    const subs = new Set();
    return { announce(seq) { for (const cb of [...subs]) cb(seq); }, onAnnounce(cb) { subs.add(cb); return () => subs.delete(cb); } };
  };
  test('p22 MED : un boot éphémère à base NULLE n\'arme JAMAIS le waiter — ni fourche artificielle, ni mort de realm, ni lease confisqué', async () => {
    const b0 = initial();
    const futur = { ...b0, version: 2, workspaces: [{ ...b0.workspaces[0], layout: { ...b0.workspaces[0].layout, futureExtra: { v2: true } } }] };
    const store = createMemoryDurableStore();
    await store.writeSnapshot({ rev: 11, state: futur });                // proven-newer ⇒ base null (p21)
    let terminated = 0;
    const locks = createMemoryLockHost();
    const tombs = createMemoryTombstoneHost();
    const worker = startHubWorker({
      onConnectPort: () => {}, store, lockHost: locks, tombstoneHost: tombs,
      buildSeq: 1, buildId: 'b1', initial, idle: mkIdle(), bus: mkBus22(),
      terminate: () => { terminated += 1; },
    });
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    assert.strictEqual(terminated, 0, 'le realm read-only VIT — armé, le waiter jetait sur base.line, noticeForked, mort du realm + lease fuité');
    worker.dispose();
  });
  test('p22 LOW : la relecture d\'adoption MORTE draine fail-stop — superseded, terminate ×1, le lease relâché avant le throw', async () => {
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const tombs = createMemoryTombstoneHost();
    const { WRITER_LOCK_NAME } = await import('./db-writer.ts');
    const held = await locks.acquire(WRITER_LOCK_NAME);                  // tenant : stance éphémère, base non-nulle
    const tHeld = await tombs.waitAcquire(WRITER_LOCK_NAME, {});         // retient le grant du waiter
    let broken = false;
    const store2 = Object.create(store);
    store2.readMeta = async () => { if (broken) throw new Error('idb closed (onversionchange)'); return store.readMeta(); };
    let terminated = 0;
    const worker = startHubWorker({
      onConnectPort: () => {}, store: store2, lockHost: locks, tombstoneHost: tombs,
      buildSeq: 1, buildId: 'b1', initial, idle: mkIdle(), bus: mkBus22(),
      terminate: () => { terminated += 1; },
    });
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    broken = true;                                                       // la connexion IDB meurt APRÈS le boot
    tHeld.release();                                                     // mort du tenant ⇒ grant du waiter ⇒ adoptDbWriter jette
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    assert.strictEqual(terminated, 1, 'fail-stop : le realm est tué exactement une fois (le respawn retentera l\'IDB)');
    worker.dispose();
  });
});

describe('S4-3 sceau p25 — la promotion invisible sur un disque NON VIERGE (les quatre axes ≠ 0)', () => {
  const settle25 = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
  const until25 = async (cond, ms = 800) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > ms) throw new Error('until25 timeout'); await settle25(2); } };
  test('p25 MED : le prédicat d\'adoption est témoigné sur des axes RÉELS — line 1 · writes 1 · snapRev 2 · durableMax 4 (un disque tout-zéro rendait les quatre expect* indiscernables de constantes)', async () => {
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const { openDbWriter } = await import('./db-writer.ts');
    const { applyCommand } = await import('./layout-store.ts');
    // une session writer ANTÉRIEURE : compaction + tail — les quatre axes quittent zéro
    const w0 = await openDbWriter({ store, lockHost: locks });
    await w0.boot(initial);
    await w0.persist(FLOAT('pane:d1'), 1);
    await w0.persist(FLOAT('pane:d2', 20), 2);
    await w0.compact(applyCommand(applyCommand(initial(), FLOAT('pane:d1')), FLOAT('pane:d2', 20)), 2);
    await w0.compact(applyCommand(applyCommand(initial(), FLOAT('pane:d1')), FLOAT('pane:d2', 20)), 2);   // p35: a SECOND landing — writes 2: a zero-seeded adoption grain now REGRESSES at the store law (0+1===1 was the one arithmetically invisible value)
    await w0.persist(FLOAT('pane:d3', 40), 3);
    await w0.persist(FLOAT('pane:d4', 50), 4);
    w0.dispose();
    assert.strictEqual(store.peek().meta.line, 1); assert.strictEqual(store.peek().meta.writes, 2);
    assert.strictEqual(store.peek().snapshot.rev, 2); assert.deepStrictEqual(store.peek().log.map((r) => r.rev), [3, 4]);
    const holdL = await locks.acquire('wos-db-writer');
    const holdT = await tombs.waitAcquire('wos-db-writer');
    const host = mkWorkerHost({ store, locks, tombs, bus });
    const a = winEnv(host, tombs, bus, 'wA');
    const win = await bootHubWindow(a.env);
    const booted = await host.worker.ready;
    try {
      assert.strictEqual(booted.ephemeral, true, 'lock tenu ⇒ stance éphémère');
      assert.deepStrictEqual(booted.ephemeralBase, { line: 1, durableRev: 4, writes: 2, snapRev: 2, snapSeq: 2 }, 'la base porte les CINQ axes réels — writes 2 : la graine d\'adoption zéro-forgée régresse désormais au store ([R44] F1) au lieu d\'être invisible');
      await until25(() => a.events.some((e) => e.type === 'roster'));
      win.client.dispatch(FLOAT('pane:e1'));
      win.client.dispatch(FLOAT('pane:e2', 30));
      await until25(() => booted.core.rev() === 6);
      const eventsBefore = a.events.length;
      holdT.release(); holdL.release();              // la mort du tenant
      await until25(() => booted.core.durableRev() === 6);
      await settle25(10);
      assert.strictEqual(booted.core.superseded(), false, 'promotion INVISIBLE — les quatre expect* câblés juste');
      assert.strictEqual(store.peek().meta.line, 1, 'la LIGNE n\'est jamais bumpée par une promotion');
      assert.deepStrictEqual(store.peek().log.map((r) => r.rev), [5, 6], 'tail éphémère journal-forwardé par-dessus la compaction à 4');
      assert.strictEqual(a.events.length, eventsBefore, 'zéro événement fenêtre');
    } finally {
      win.dispose(); host.dispose();
    }
  });
});

describe('S4-3 sceau p27 — brûler des revs n\'est légal que sur une LIGNE NEUVE', () => {
  const settle27 = async (n = 12) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
  test('p27 MED : le waiter S3ter FOURCHE sur un fold TROUÉ — l\'adoption même-ligne ne brûle jamais le disque ; le respawn réparera sur ligne neuve et les rings re-pendront', async () => {
    const bus = mkBus();
    const tombs = createMemoryTombstoneHost();
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    for (const r of [1, 2, 3, 5, 6]) await store.appendLog({ rev: r, cmd: FLOAT(`pane:g${r}`) });   // trou au 4
    const holdL = await locks.acquire('wos-db-writer');
    const holdT = await tombs.waitAcquire('wos-db-writer');
    let terminated = 0;
    const host = mkWorkerHost({ store, locks, tombs, bus, terminate: () => { terminated += 1; } });
    const booted = await host.worker.ready;
    try {
      assert.strictEqual(booted.ephemeral, true);
      assert.strictEqual(booted.core.durableRev(), 3, 'le point APPLIQUÉ (p26)');
      assert.strictEqual(booted.ephemeralBase.durableRev, 6, 'le max de disque (p19) — l\'écart signe le fold troué');
      holdT.release(); holdL.release();              // mort du locataire ⇒ grant du waiter
      await settle27(20);
      assert.strictEqual(booted.core.superseded(), true, 'FOURCHE fail-stop — jamais une adoption même-ligne qui brûle');
      assert.strictEqual(terminated, 1, 'le realm est tué : le respawn ouvrira une LIGNE NEUVE et réparera légalement');
      assert.strictEqual(store.peek().snapshot, null, 'le disque n\'a PAS été compacté par la promotion');
      assert.deepStrictEqual(store.peek().log.map((r) => r.rev), [1, 2, 3, 5, 6], 'les revs 5,6 INTACTS — rien n\'a brûlé même-ligne');
    } finally {
      host.dispose();
    }
  });
});

describe('S4-3 sceau p35 — la jambe ÉMETTRICE du bus de skew est témoignée', () => {
  const settle35 = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
  test('p35 MED (worker :106) : un worker build 2 qui boote ANNONCE — le vieux hub draine sans aucun announce manuel (la seule jambe vivante du drain depuis p34)', async () => {
    const bus = mkBus();
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const tombs = createMemoryTombstoneHost();
    const host1 = mkWorkerHost({ store, locks, tombs, bus, buildSeq: 1 });
    const b1 = await host1.worker.ready;
    assert.strictEqual(b1.ephemeral, false, 'build 1 est writer');
    const host2 = mkWorkerHost({ store, locks, tombs, bus, buildSeq: 2 });
    const b2 = await host2.worker.ready;
    await settle35();
    assert.strictEqual(b1.core.superseded(), true, 'le boot du build 2 a ALLUMÉ le drain par le bus — sans cette jambe le vieux hub garde wos-db-writer à vie et tout geste du build neuf est acké jamais durable');
    void b2;
    host2.dispose(); host1.dispose();
  });
  test('p35 MED (fenêtre :236) : une FENÊTRE build 2 qui boote annonce aussi — le vieux worker entend', async () => {
    const bus = mkBus();
    const store = createMemoryDurableStore();
    const locks = createMemoryLockHost();
    const tombs = createMemoryTombstoneHost();
    const host1 = mkWorkerHost({ store, locks, tombs, bus, buildSeq: 1 });
    const b1 = await host1.worker.ready;
    const a = winEnv(host1, tombs, bus, 'wNEUF', { buildSeq: 2, buildId: 'b2' });
    const win = await bootHubWindow(a.env);
    await settle35();
    assert.strictEqual(b1.core.superseded(), true, 'l\'annonce de la fenêtre du build neuf draine le vieux worker');
    win.dispose(); host1.dispose();
  });
});
