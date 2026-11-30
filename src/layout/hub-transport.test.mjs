// src/layout/hub-transport.test.mjs — P7 S3 gate for the transport wiring, driven over REAL
// node MessageChannel ports (higher fidelity than S1/S2's structural fakes: it exercises the
// actual async wire + structured-clone on postMessage). End-to-end client ↔ WirePort ↔
// hub-server ↔ hub-core: round-trip · the ASYNC-BOOT RACE (a hello before bind is buffered,
// flushed in order, nothing lost) · window death (peer close → detach, roster drops) · hub
// death (peer close → disconnected + reconnect hook, offline-first survives) · N-client
// fan-out over the wire · the scratch-reuse proven across the REAL clone boundary · dispose
// idempotence · a connection dying before bind is never attached (no dead roster entry).
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { MessageChannel } from 'node:worker_threads';
import { connectClient, createHubServer, wrapBrowserPort } from './hub-transport.ts';
import { createHubClient } from './hub-client.ts';
import { bootHub } from './hub-core.ts';
import { createMemoryDurableStore, createMemoryLockHost, WRITER_LOCK_NAME } from './db-writer.ts';
import { migrateFromLegacy, STRUCTURAL, paneScope, DEFAULT_CHART_CELL_ID } from './layout-store.ts';

const initial = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
const REC = (type = 'watch') => ({ type, contentRef: `ref:${type}`, linkGroup: null, alwaysSolid: false });
const SPLIT_B = { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:b', paneId: 'pane:b', paneRecord: REC('panel'), scope: STRUCTURAL };
const FLOAT = (id, x = 10) => ({ kind: 'float-pane', paneId: id, rect: { x, y: 20, w: 200, h: 150 }, z: 1, pinned: false, paneRecord: REC(), index: null, scope: paneScope(id) });
const MOVE = (id, x) => ({ kind: 'move-float', paneId: id, rect: { x, y: 40, w: 200, h: 150 }, scope: paneScope(id) });

const mkIdle = () => ({ schedule() { return () => {}; } });
const bootCore = async (seed = {}) => (await bootHub({
  store: seed.store ?? createMemoryDurableStore(),
  lockHost: seed.locks ?? createMemoryLockHost(),
  initial, buildSeq: 1, buildId: 'hb', idle: mkIdle(),
})).core;

/** wrap a node worker_threads MessagePort to the WirePort seam (the node witness twin of
 *  wrapBrowserPort; node delivers the data directly to the 'message' listener). */
const wrapNodePort = (mp) => ({
  postMessage: (data) => mp.postMessage(data),
  // node re-refs the port when a 'message'/'close' listener attaches → unref AFTER, so an
  // open port never keeps the event loop alive on exit (the runner has no --test-force-exit)
  onMessage: (cb) => { const l = (d) => cb(d); mp.on('message', l); mp.unref(); return () => mp.off('message', l); },
  onClose: (cb) => { const l = () => cb(); mp.on('close', l); mp.unref(); return () => mp.off('close', l); },
  start: () => mp.start?.(),
});

/** a hand-driven WirePort — feed inbound frames directly (no hub-client, no async), to exercise
 *  the SERVER's own buffer/flush rather than the S2 ring's FIFO (seal p1 LOW). */
const fakePort = () => {
  let msgCb = null;
  let closeCb = null;
  const sent = [];
  return {
    sent,
    postMessage: (d) => sent.push(d),
    onMessage: (cb) => { msgCb = cb; return () => { msgCb = null; }; },
    onClose: (cb) => { closeCb = cb; return () => { closeCb = null; }; },
    start: () => {},
    _inbound: (d) => { if (msgCb) msgCb(d); },
    _close: () => { if (closeCb) closeCb(); },
  };
};

const settle = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const until = async (cond, n = 300) => {
  for (let i = 0; i < n; i++) { if (cond()) return; await new Promise((r) => setImmediate(r)); }
  assert.ok(cond(), 'until: condition never held');
};

/** open a client<->server connection over a real MessageChannel. */
/** the runner spawns plain `node --test` (no --test-force-exit), so every port MUST unref at
 *  creation — else open MessagePorts keep the event loop alive and hang the whole battery
 *  (unref survives an early assertion throw that would skip a manual close()). */
const channel = () => { const { port1, port2 } = new MessageChannel(); port1.unref(); port2.unref(); return { port1, port2 }; };

const wire = (server, ctxId) => {
  const { port1, port2 } = channel();
  server.addConnection(wrapNodePort(port2));
  const changes = [];
  const events = [];
  const closes = [];
  const client = createHubClient({
    ctxId, buildSeq: 1, buildId: 'cb', initial,
    onChange: (c) => changes.push(c), onEvent: (e) => events.push(e),
  });
  const transport = connectClient(client, wrapNodePort(port1), { onClose: () => closes.push(1) });
  return { client, port1, port2, changes, events, closes, transport, close: () => { port1.close(); port2.close(); } };
};

describe('hub-transport — end-to-end over real MessageChannel', () => {
  test('bound-first: a dispatch round-trips client → wire → hub → commit → client, states converge', async () => {
    const core = await bootCore();
    const server = createHubServer();
    server.bind(core);
    const a = wire(server, 'ctx:a');
    await until(() => a.changes.length >= 1);                 // welcome hydrated the client
    a.client.dispatch(FLOAT('pane:f'));
    await until(() => core.rev() === 1);                      // the submit crossed the real wire
    assert.strictEqual(JSON.stringify(a.client.state()), JSON.stringify(core.state()));
    assert.strictEqual(server.connectionCount, 1);
    a.close(); server.dispose(); core.dispose();
  });

  test('ASYNC-BOOT RACE: a hello arriving BEFORE bind is buffered, then flushed in order — nothing lost', async () => {
    const server = createHubServer();
    const a = wire(server, 'ctx:a');                          // hello sent NOW, server has no core
    await settle();
    assert.strictEqual(a.changes.length, 0, 'not hydrated — the hello is buffered, not dropped');
    const core = await bootCore();
    server.bind(core);                                        // flush → hello processed → welcome
    await until(() => a.changes.length >= 1);
    a.client.dispatch(FLOAT('pane:f'));
    await until(() => core.rev() === 1, 300);                 // proves the buffered hello was honoured (else no submit)
    assert.strictEqual(JSON.stringify(a.client.state()), JSON.stringify(core.state()));
    a.close(); server.dispose(); core.dispose();
  });

  test('a burst of pre-bind messages flushes in submission order (FIFO across the boot window)', async () => {
    const server = createHubServer();
    const a = wire(server, 'ctx:a');
    a.client.dispatch(SPLIT_B);                               // 3 submits queued behind the un-acked hello
    a.client.dispatch(FLOAT('pane:f'));
    a.client.dispatch(MOVE('pane:f', 99));
    await settle();
    assert.strictEqual(a.changes.length, 3, 'local dispatches applied optimistically; none submitted yet');
    const core = await bootCore();
    server.bind(core);
    await until(() => core.rev() === 3);
    assert.strictEqual(JSON.stringify(a.client.state()), JSON.stringify(core.state()), 'FIFO flush ≡ hub');
    a.close(); server.dispose(); core.dispose();
  });
});

describe('hub-transport — presence via peer close (§13bis, both directions)', () => {
  test('WINDOW death: the client port closing detaches it at the hub — a later commit never reaches the dead port', async () => {
    const core = await bootCore();
    const server = createHubServer();
    server.bind(core);
    const a = wire(server, 'ctx:a');
    const b = wire(server, 'ctx:b');
    await until(() => a.changes.length >= 1 && b.changes.length >= 1);
    assert.strictEqual(server.connectionCount, 2);
    a.port1.close();                                          // window A dies — the peer (server) sees close
    await until(() => server.connectionCount === 1);
    assert.strictEqual(core.clients().length, 1, 'the hub roster dropped A');
    const bChangesBefore = b.changes.length;
    b.client.dispatch(FLOAT('pane:z'));                       // B's commit fans out to the LIVE roster only
    await until(() => core.rev() === 1);
    await settle();
    assert.ok(b.changes.length > bChangesBefore, 'B still live');
    a.port2.close(); server.dispose(); core.dispose();
  });

  test('HUB death: the server port closing disconnects the client + fires the reconnect hook; dispatch stays offline-first', async () => {
    const core = await bootCore();
    const server = createHubServer();
    server.bind(core);
    const a = wire(server, 'ctx:a');
    await until(() => a.changes.length >= 1);
    a.port2.close();                                          // the hub/worker goes away — the client peer sees close
    await until(() => a.closes.length === 1, 300);
    assert.strictEqual(a.client.dispatch(FLOAT('pane:f')).applied, true, 'offline-first after the hub vanished');
    assert.strictEqual(a.client.pendingCount(), 1, 'queued for the reconnect the hook will drive');
    a.port1.close(); server.dispose(); core.dispose();
  });
});

describe('hub-transport — fan-out & scratch-reuse across the real clone boundary', () => {
  test('two clients over the wire: one dispatches, the other receives distinct-rev commits INTACT (S1 scratch-reuse holds over real structuredClone)', async () => {
    const core = await bootCore();
    const server = createHubServer();
    server.bind(core);
    const a = wire(server, 'ctx:a');
    const b = wire(server, 'ctx:b');
    await until(() => a.changes.length >= 1 && b.changes.length >= 1);
    a.client.dispatch(SPLIT_B);
    a.client.dispatch(FLOAT('pane:f'));
    a.client.dispatch(MOVE('pane:f', 77));
    await until(() => core.rev() === 3);
    await until(() => JSON.stringify(b.client.state()) === JSON.stringify(core.state()));
    // B folded three DISTINCT commits: had the hub's reused scratch message not been cloned
    // at each postMessage, B would have folded three copies of the last rev and diverged.
    assert.strictEqual(JSON.stringify(a.client.state()), JSON.stringify(core.state()));
    assert.strictEqual(JSON.stringify(b.client.state()), JSON.stringify(core.state()));
    a.close(); b.close(); server.dispose(); core.dispose();
  });
});

describe('hub-transport — lifecycle edges', () => {
  test('sceau p1 — wrapBrowserPort.close ferme le canal sous-jacent ; no-op sans throw si le port n\'en a pas', () => {
    let closed = 0;
    const stub = { postMessage() {}, start() {}, addEventListener() {}, removeEventListener() {} };
    const wired = wrapBrowserPort({ ...stub, close() { closed += 1; } });
    wired.close();
    assert.strictEqual(closed, 1, 'close propagé au MessagePort (le fuyard de la reconnexion meurt ici)');
    wrapBrowserPort(stub).close();                   // fake structurel sans close → no-op
  });

  test('a connection that dies BEFORE bind is never attached (no dead roster entry)', async () => {
    const server = createHubServer();
    const a = wire(server, 'ctx:a');
    await settle();
    a.port1.close();                                          // dies during the boot window
    await settle();
    const core = await bootCore();
    server.bind(core);
    await settle();
    assert.strictEqual(core.clients().length, 0, 'the dead pre-bind connection was not attached');
    assert.strictEqual(server.connectionCount, 0);
    a.port2.close(); server.dispose(); core.dispose();
  });

  test('seal p5 LOW: client transport dispose is idempotent AND severs the send path', async () => {
    const core = await bootCore();
    const server = createHubServer();
    server.bind(core);
    const a = wire(server, 'ctx:a');
    await until(() => a.changes.length >= 1);
    a.transport.dispose();
    a.transport.dispose();                                    // idempotent
    assert.strictEqual(a.closes.length, 0, 'dispose is not a peer-close — the reconnect hook stays silent');
    // dispose does NOT close the port (the caller owns it) — ONLY disconnected() severs the
    // send path. Leaked, a post-dispose dispatch reaches the LIVE hub (rev advances) with no
    // ack path back (offMsg already gone) → stuck pending, double-apply at the next reconnect.
    const r0 = core.rev();
    a.client.dispatch(FLOAT('pane:x'));                       // must apply offline-first, never hit the hub
    await settle();
    assert.strictEqual(core.rev(), r0, 'dispose severed the send path — nothing leaked to the hub');
    a.close(); server.dispose(); core.dispose();
  });

  test('server dispose drops transport listeners without a detach storm; the core owns its own teardown', async () => {
    const core = await bootCore();
    const server = createHubServer();
    server.bind(core);
    const a = wire(server, 'ctx:a');
    await until(() => a.changes.length >= 1);
    assert.strictEqual(server.connectionCount, 1);
    server.dispose();
    assert.strictEqual(server.connectionCount, 0);
    a.close(); core.dispose();
  });

  test('seal p2 LOW: double addConnection of the same port is ignored — ONE peer frame reaches the core ONCE', async () => {
    // connectionCount alone is NOT discriminant (the Map overwrite keeps size 1 either way);
    // the real hazard of a second wiring is a SECOND 'message' listener on the same node port
    // (mp.on appends) doubling every receive → doubled rev, silent divergence. Count receives.
    const server = createHubServer();
    const got = [];
    const spyCore = { attach: () => {}, receive: (_p, d) => got.push(d.n), detach: () => {} };
    server.bind(spyCore);
    const { port1, port2 } = channel();
    const wp = wrapNodePort(port2);
    server.addConnection(wp);
    server.addConnection(wp);                                 // ignored — a duplicate wiring would double-deliver
    assert.strictEqual(server.connectionCount, 1);
    port1.postMessage({ n: 1 });                              // one frame on the real wire
    await until(() => got.length >= 1);
    await settle();                                           // room for a duplicate delivery to surface
    assert.deepStrictEqual(got, [1], 'exactly one receive — a second listener would deliver the frame twice');
    port1.close(); port2.close(); server.dispose();
  });
});

describe('hub-transport — the server buffer FIFO (its own, not the S2 ring) + edge guards', () => {
  test('seal p1 LOW: ≥2 pre-bind frames flush to the core in submission order (a reversed flush would fail)', () => {
    const server = createHubServer();
    const fp = fakePort();
    server.addConnection(fp);
    fp._inbound({ n: 1 });                                    // three frames buffered BEFORE the core exists
    fp._inbound({ n: 2 });
    fp._inbound({ n: 3 });
    const got = [];
    const spyCore = { attach: () => {}, receive: (_port, data) => got.push(data.n), detach: () => {} };
    server.bind(spyCore);
    assert.deepStrictEqual(got, [1, 2, 3], 'the transport buffer is FIFO across the boot window');
    // and post-bind a frame goes straight through (no buffering once bound)
    fp._inbound({ n: 4 });
    assert.deepStrictEqual(got, [1, 2, 3, 4]);
    server.dispose();
  });

  test('seal p1 LOW: reconnect round-trip — a fresh port re-hydrates the SAME client and flushes its retained pending', async () => {
    const core = await bootCore();
    const server = createHubServer();
    server.bind(core);
    const a = wire(server, 'ctx:a');
    await until(() => a.changes.length >= 1);
    a.port2.close();                                          // the transport blips — client sees close + hook
    await until(() => a.closes.length === 1);
    a.client.dispatch(FLOAT('pane:f'));                       // queued offline-first
    assert.strictEqual(a.client.pendingCount(), 1);
    // the reconnect the hook would drive: a fresh channel, same client, hello(lastSeenRev)
    const { port1, port2 } = channel();
    server.addConnection(wrapNodePort(port2));
    connectClient(a.client, wrapNodePort(port1));
    await until(() => a.client.pendingCount() === 0, 300);    // re-submitted AND acked over the fresh wire (full round-trip)
    assert.strictEqual(core.rev(), 1, 'the retained pending reached the hub');
    assert.strictEqual(JSON.stringify(a.client.state()), JSON.stringify(core.state()));
    port1.close(); port2.close(); server.dispose(); core.dispose();
  });

  test('seal p3 LOW: a BOOT-WINDOW connection (added pre-bind) detaches on close after bind', () => {
    // bind()'s loop has its OWN `c.attached = true` (distinct from addConnection's post-bind
    // one, which window-death covers): if it falls, a boot-window connection closing later
    // skips core.detach → dead roster entry, commits broadcast to a closed port, and
    // « origine vide → le hub s'éteint » (§13bis) never fires. Drive that exact path.
    const server = createHubServer();
    const fp = fakePort();
    server.addConnection(fp);                                 // pre-bind: buffering, not attached yet
    const detached = [];
    const spyCore = { attach: () => {}, receive: () => {}, detach: (p) => detached.push(p) };
    server.bind(spyCore);                                     // the bind() path must mark it attached
    fp._close();                                              // dies AFTER bind
    assert.strictEqual(detached.length, 1, 'the boot-window connection detached at the core');
    assert.strictEqual(server.connectionCount, 0);
    server.dispose();
  });

  test('seal p1 LOW: bind twice keeps the FIRST core authoritative; addConnection after dispose is ignored', async () => {
    const server = createHubServer();
    const got1 = [];
    const core1 = { attach: () => {}, receive: (_p, d) => got1.push(d.n), detach: () => {} };
    const core2 = { attach: () => { throw new Error('core2 must never bind'); }, receive: () => {}, detach: () => {} };
    const fp = fakePort();
    server.addConnection(fp);
    server.bind(core1);
    server.bind(core2);                                       // ignored — core1 stays authoritative
    fp._inbound({ n: 7 });
    assert.deepStrictEqual(got1, [7], 'routes to the first-bound core only');
    server.dispose();
    server.addConnection(fakePort());                         // ignored post-dispose
    assert.strictEqual(server.connectionCount, 0);
  });
});
