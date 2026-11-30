// src/layout/hub-presence.test.mjs — P7 S3 gate for the §13bis presence net (b) + roster.
// Twin lock host (FIFO/abort/steal) · hold (steal-acquire) · watch (grant=death, cancel-safe,
// grant-races-cancel) · hub-core riders (roster on attach/detach/flip, change-only frames,
// BOTH nets funneling into ONE detach) · wire doors BOTH ends (memory checklist: reserved
// ids, arrays-as-Records, bounds) · client riders (setVisible, welcome republish, roster
// event) · one e2e over the SEALED transport on a real MessageChannel.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { MessageChannel } from 'node:worker_threads';
import {
  createMemoryTombstoneHost, holdWindowTombstone, watchWindowTombstone,
  createTombstoneWatcher, winTombstoneName,
} from './hub-presence.ts';
import { isClientLeaderClaim, isClientPresence, isHubRoster, ROSTER_CAP } from './hub-protocol.ts';
import { createHubCore } from './hub-core.ts';
import { createHubClient } from './hub-client.ts';
import { connectClient, createHubServer } from './hub-transport.ts';
import { migrateFromLegacy } from './layout-store.ts';

const initial = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
const mkIdle = () => ({ schedule() { return () => {}; } });
const mkCore = (tombstones) => createHubCore({
  state: initial(), rev: 0, writer: null, line: 1, buildSeq: 1, buildId: 'hb', idle: mkIdle(), tombstones,
});
/** structural HubPortLike capturing frames — CLONED at capture (the real port structured-clones,
 *  and the core reuses scratch messages). */
const fakeHubPort = () => { const sent = []; return { sent, postMessage: (m) => sent.push(structuredClone(m)) }; };
const HELLO = (ctxId) => ({ t: 'hello', v: 1, ctxId, buildSeq: 1, buildId: 'cb', lastSeenRev: 0 });
const rosters = (port) => port.sent.filter((m) => m.t === 'roster');
const lastRoster = (port) => rosters(port).at(-1);

describe('tombstone twin — FIFO grants, abort, steal', () => {
  test('seal S4-3 p6 LOW: SIGNAL-FIRST is witnessed — a pre-aborted request on a FREE name yields null and the name stays takeable', async () => {
    // The law was paid at seal presence-p5 but never witnessed. Control-positive measured:
    // without the signal-first guard the pre-aborted request was GRANTED — an aborted holder
    // nobody can release wedged the name FOR LIFE (tryAcquire → null forever), and the
    // abort-heavy leader slice would false-green on it.
    const host = createMemoryTombstoneHost();
    const ctl = new AbortController();
    ctl.abort();
    const lease = await host.waitAcquire('wos-win:free', { signal: ctl.signal });
    assert.strictEqual(lease, null, 'pre-aborted ⇒ refused even on a FREE name');
    const probe = await host.tryAcquire('wos-win:free');
    assert.notStrictEqual(probe, null, 'the name stayed takeable — no aborted holder was installed');
    probe.release();
  });

  test('exclusive per name: second waiter pends; release grants FIFO; release idempotent', async () => {
    const host = createMemoryTombstoneHost();
    const a = await host.waitAcquire('n');
    assert.ok(a);
    let b = null;
    let c = null;
    void host.waitAcquire('n').then((l) => { b = l; });
    void host.waitAcquire('n').then((l) => { c = l; });
    await Promise.resolve();
    assert.strictEqual(b, null, 'held — the waiter pends');
    a.release();
    a.release();                                     // idempotent — must not double-grant
    await Promise.resolve();
    assert.ok(b, 'FIFO head granted');
    assert.strictEqual(c, null, 'exactly one grant per release');
    b.release();
    await Promise.resolve();
    assert.ok(c, 'queue drains in order');
  });

  test('abort retracts a queued waiter (null) and an already-aborted request never queues', async () => {
    const host = createMemoryTombstoneHost();
    const a = await host.waitAcquire('n');
    const ctl = new AbortController();
    const p = host.waitAcquire('n', { signal: ctl.signal });
    ctl.abort();
    assert.strictEqual(await p, null, 'aborted waiter resolves null');
    const dead = new AbortController();
    dead.abort();
    assert.strictEqual(await host.waitAcquire('n', { signal: dead.signal }), null);
    // seal p5 LOW — signal-FIRST like navigator.locks: pre-aborted on a FREE name refuses
    // too, and must NOT capture the name (a granted-aborted holder would wedge it forever)
    const dead2 = new AbortController();
    dead2.abort();
    assert.strictEqual(await host.waitAcquire('m', { signal: dead2.signal }), null, 'pre-aborted refuses even when free');
    assert.ok(await host.waitAcquire('m'), 'the free name was not captured');
    a.release();
    await Promise.resolve();                         // a retracted waiter must NOT be granted later
    const fresh = await host.waitAcquire('n');
    assert.ok(fresh, 'the name is free — nothing stale holds it');
  });

  test('steal fences the holder (lost resolves) and jumps the queue', async () => {
    const host = createMemoryTombstoneHost();
    const a = await host.waitAcquire('n');
    let lostFired = false;
    void a.lost.then(() => { lostFired = true; });
    let queued = null;
    void host.waitAcquire('n').then((l) => { queued = l; });
    const thief = await host.waitAcquire('n', { steal: true });
    assert.ok(thief, 'steal grants immediately');
    await Promise.resolve();
    assert.strictEqual(lostFired, true, 'the stolen party sees lost (resignation §13bis)');
    assert.strictEqual(queued, null, 'steal jumped the queue');
    a.release();                                     // stale lease release…
    await Promise.resolve();
    assert.strictEqual(queued, null, '…granted NOTHING — the identity guard kept the thief as holder');
    thief.release();
    await Promise.resolve();
    assert.ok(queued, 'the queued waiter gets the lock after the thief releases');
  });
});

describe('hold + watch — the ephemeral-node pattern', () => {
  test('hold is steal-acquire: a stale claimant of MY ctxId is evicted, holding never blocks', async () => {
    const host = createMemoryTombstoneHost();
    const stale = await host.waitAcquire(winTombstoneName('w1'));
    const live = await holdWindowTombstone(host, 'w1');
    assert.ok(live, 'the live window owns its name immediately');
    let staleLost = false;
    await stale.lost.then(() => { staleLost = true; });
    assert.strictEqual(staleLost, true);
  });

  test('watch: release (death) → onDeath once, lock NOT retained (rebirth re-claims free)', async () => {
    const host = createMemoryTombstoneHost();
    const lease = await holdWindowTombstone(host, 'w1');
    let deaths = 0;
    watchWindowTombstone(host, 'w1', () => { deaths += 1; });
    await Promise.resolve();
    assert.strictEqual(deaths, 0, 'no death while held');
    lease.release();                                 // crash twin: auto-release at context death
    await Promise.resolve();
    await Promise.resolve();
    assert.strictEqual(deaths, 1, 'grant IS the death signal');
    // rebirth probe — non-steal, abortable: FREE ⇒ granted at call (lease); RETAINED ⇒ queued
    // ⇒ abort ⇒ null. (A steal-hold would succeed either way and discriminate nothing.)
    const ctl = new AbortController();
    const probe = host.waitAcquire(winTombstoneName('w1'), { signal: ctl.signal });
    ctl.abort();
    assert.ok((await probe) !== null, 'the watcher released the name — a rebirth re-claims it free');
  });

  test('cancel pre-grant → no phantom onDeath, waiter retracted; cancel RACING grant → silent release', async () => {
    const host = createMemoryTombstoneHost();
    const lease = await holdWindowTombstone(host, 'w1');
    let deaths = 0;
    const w = watchWindowTombstone(host, 'w1', () => { deaths += 1; });
    w.cancel();                                      // net (a) won: transport close arrived first
    lease.release();
    await Promise.resolve(); await Promise.resolve();
    assert.strictEqual(deaths, 0, 'cancelled watcher never fires');
    // race: grant resolves, cancel lands before the then-callback runs
    const lease2 = await holdWindowTombstone(host, 'w2');
    const w2 = watchWindowTombstone(host, 'w2', () => { deaths += 1; });
    lease2.release();                                // grant is now in flight (microtask)
    w2.cancel();                                     // …and cancel races it
    await Promise.resolve(); await Promise.resolve();
    assert.strictEqual(deaths, 0, 'grant racing cancel: released silently, no onDeath');
    const ctl = new AbortController();
    const probe = host.waitAcquire(winTombstoneName('w2'), { signal: ctl.signal });
    ctl.abort();
    assert.ok((await probe) !== null, 'the raced grant did not retain the lock (free ⇒ granted at call)');
  });
});

describe('hub-core riders — roster + both nets, ONE detach funnel', () => {
  test('roster on hello (welcome first), grows per client, flips on presence, CHANGE-ONLY frames', () => {
    const core = mkCore();
    const a = fakeHubPort();
    const b = fakeHubPort();
    core.attach(a); core.receive(a, HELLO('wA'));
    assert.strictEqual(a.sent[0].t, 'welcome', 'welcome precedes the first roster');
    assert.deepStrictEqual(lastRoster(a).wins, [{ ctxId: 'wA', visible: true }]);
    core.attach(b); core.receive(b, HELLO('wB'));
    assert.deepStrictEqual(lastRoster(a).wins, [{ ctxId: 'wA', visible: true }, { ctxId: 'wB', visible: true }]);
    const framesBefore = rosters(a).length;
    core.receive(b, { t: 'presence', visible: false });
    assert.deepStrictEqual(lastRoster(a).wins[1], { ctxId: 'wB', visible: false });
    core.receive(b, { t: 'presence', visible: false });   // no change → NO frame
    assert.strictEqual(rosters(a).length, framesBefore + 1, 'unchanged presence emits nothing');
    assert.deepStrictEqual(core.clients().map((c) => c.visible), [true, false]);
    core.dispose();
  });

  test('net (b): tombstone death detaches a WEDGED port (no transport close) + roster shrinks', async () => {
    const host = createMemoryTombstoneHost();
    const core = mkCore(createTombstoneWatcher(host));
    const a = fakeHubPort();
    const b = fakeHubPort();
    const leaseA = await holdWindowTombstone(host, 'wA');
    const leaseB = await holdWindowTombstone(host, 'wB');   // the assembly law: hold BEFORE hello
    core.attach(a); core.receive(a, HELLO('wA'));
    core.attach(b); core.receive(b, HELLO('wB'));
    assert.strictEqual(core.clients().length, 2);
    void leaseB;
    leaseA.release();                                // wA crashes; its port never fires close
    await Promise.resolve(); await Promise.resolve();
    assert.deepStrictEqual(core.clients().map((c) => c.ctxId), ['wB'], 'net (b) detached the wedged window');
    assert.deepStrictEqual(lastRoster(b).wins, [{ ctxId: 'wB', visible: true }]);
    core.dispose();
  });

  test('seal p3 LOW: transport detach FIRST retracts the waiter (spy) — a later tombstone release is a no-op', async () => {
    // frame-count idempotency alone is provided by ports.delete whether or not the waiter is
    // retracted — count the seam cancels too, else each reconnect would LEAK one pending
    // lock-request on the name (accumulating over transport blips until true death).
    const host = createMemoryTombstoneHost();
    const inner = createTombstoneWatcher(host);
    let cancels = 0;
    const spy = { watch: (ctxId, onDeath) => { const w = inner.watch(ctxId, onDeath); return { cancel: () => { cancels += 1; w.cancel(); } }; } };
    const core = mkCore(spy);
    const a = fakeHubPort();
    const b = fakeHubPort();
    const leaseA = await holdWindowTombstone(host, 'wA');
    const leaseB = await holdWindowTombstone(host, 'wB');   // the assembly law: hold BEFORE hello
    core.attach(a); core.receive(a, HELLO('wA'));
    core.attach(b); core.receive(b, HELLO('wB'));
    void leaseB;
    core.detach(a);                                  // net (a) wins
    assert.strictEqual(cancels, 1, 'the funnel RETRACTED wA\'s waiter (wB\'s still pending)');
    const shrunk = rosters(b).length;
    core.detach(a);                                  // direct double detach — must be inert
    assert.strictEqual(rosters(b).length, shrunk, 'second detach: no ghost roster frame');
    leaseA.release();                                // net (b) arrives second
    await Promise.resolve(); await Promise.resolve();
    assert.strictEqual(rosters(b).length, shrunk, 'ONE detach, ONE roster shrink — no double');
    assert.strictEqual(core.clients().length, 1);
    core.dispose();
    // seal p4 LOW: detach must also DROP the Map entry — dispose then cancels only wB's
    // watcher (2 total, not 3): N hello→detach cycles must not grow `tombs` until teardown.
    assert.strictEqual(cancels, 2, 'the funnel removed wA\'s handle — dispose cancelled only the survivor');
  });

  test('seal p2 LOW: dispose cancels EVERY waiter — instrumented, zero phantom deaths post-teardown', async () => {
    // a steal-hold « probe » is vacuous (steal always succeeds, leaked waiter or not) — count
    // the seam calls instead: dispose must retract each watch, and a REAL death landing after
    // teardown must fire nothing (the phantom would be masked by ports being already cleared).
    const host = createMemoryTombstoneHost();
    const inner = createTombstoneWatcher(host);
    let watches = 0; let cancels = 0; let deaths = 0;
    const spy = {
      watch: (ctxId, onDeath) => {
        watches += 1;
        const w = inner.watch(ctxId, () => { deaths += 1; onDeath(); });
        return { cancel: () => { cancels += 1; w.cancel(); } };
      },
    };
    const core = mkCore(spy);
    const a = fakeHubPort();
    const leaseA = await holdWindowTombstone(host, 'wA');
    core.attach(a);
    core.receive(a, { t: 'presence', visible: false });   // before hello — silent drop
    core.receive(a, HELLO('wA'));
    assert.deepStrictEqual(lastRoster(a).wins, [{ ctxId: 'wA', visible: true }], 'pre-hello presence ignored');
    assert.strictEqual(watches, 1);
    core.dispose();
    assert.strictEqual(cancels, 1, 'dispose retracted the waiter');
    leaseA.release();                                // the window dies AFTER teardown
    await Promise.resolve(); await Promise.resolve();
    assert.strictEqual(deaths, 0, 'no phantom net-(b) death post-teardown');
  });
});

describe('seal presence-p1 — twin-door symmetry + snapshot + silent-port detach', () => {
  test('MED: a reserved-name ctxId dies at the HELLO ingress — it can never poison the roster', async () => {
    const { isClientHello } = await import('./hub-protocol.ts');
    for (const id of Object.getOwnPropertyNames(Object.prototype)) {
      assert.strictEqual(isClientHello(HELLO(id)), false, `reserved ctxId ${id} refused at ingress`);
    }
    assert.ok(isClientHello(HELLO('ctx:a')));
    // end-to-end: the hub never rosters it, so no client ever drops a poisoned frame
    const core = mkCore();
    const evil = fakeHubPort();
    const b = fakeHubPort();
    core.attach(b); core.receive(b, HELLO('wB'));
    core.attach(evil); core.receive(evil, HELLO('toString'));
    assert.strictEqual(evil.sent.length, 0, 'no welcome for a reserved ctxId');
    assert.deepStrictEqual(core.clients().map((c) => c.ctxId), ['wB']);
    assert.deepStrictEqual(lastRoster(b).wins, [{ ctxId: 'wB', visible: true }], 'roster stays clean and deliverable');
    core.dispose();
  });

  test('LOW: clients() is a SNAPSHOT — a later visibility flip must not rewrite a retained array', () => {
    const core = mkCore();
    const a = fakeHubPort();
    core.attach(a); core.receive(a, HELLO('wA'));
    const snap = core.clients();
    core.receive(a, { t: 'presence', visible: false });
    assert.strictEqual(snap[0].visible, true, 'the retained snapshot kept its value');
    assert.strictEqual(core.clients()[0].visible, false, 'the live view moved');
    core.dispose();
  });

  test('seal p6 LOW: a rebroadcast while a MUTE port sits attached EXCLUDES it (frame delivered, not swallowed)', () => {
    // the null filter inside broadcastRoster: unfiltered, a connecting window (attach done,
    // hello in flight) would make null.ctxId THROW into receive's catch — the roster frame
    // silently swallowed for everyone until the mute port hellos.
    const core = mkCore();
    const a = fakeHubPort();
    const mute = fakeHubPort();
    core.attach(a); core.receive(a, HELLO('wA'));
    core.attach(mute);                               // hello still in flight
    core.receive(a, { t: 'presence', visible: false });   // rebroadcast NOW, mute present
    assert.deepStrictEqual(lastRoster(a).wins, [{ ctxId: 'wA', visible: false }], 'mute excluded, frame out');
    core.dispose();
  });

  test('LOW: detaching an attached-but-never-helloed port emits NO ghost roster frame', () => {
    const core = mkCore();
    const a = fakeHubPort();
    const mute = fakeHubPort();
    core.attach(a); core.receive(a, HELLO('wA'));
    const frames = rosters(a).length;
    core.attach(mute);                               // a window that closes before its hello
    assert.strictEqual(rosters(a).length, frames, 'attach of a mute port emits nothing (hello is the trigger)');
    core.detach(mute);
    assert.strictEqual(rosters(a).length, frames, 'silent-port detach: the roster never changed');
    core.dispose();
  });
});

describe('wire doors — the 7-trap checklist on both new kinds', () => {
  test('presence door: strict boolean only', () => {
    assert.ok(isClientPresence({ t: 'presence', visible: true }));
    assert.ok(isClientPresence({ t: 'presence', visible: false }));
    for (const bad of [{ t: 'presence', visible: 'true' }, { t: 'presence', visible: 1 }, { t: 'presence' }, { t: 'presence', visible: null }, null, 'presence']) {
      assert.strictEqual(isClientPresence(bad), false);
    }
  });

  test('roster door: reserved ids, arrays-as-Records, cap, strict bools; extra fields ride', () => {
    assert.ok(isHubRoster({ t: 'roster', wins: [] }));
    assert.ok(isHubRoster({ t: 'roster', wins: [{ ctxId: 'w1', visible: true, extra: 1 }] }), 'extra fields are structural');
    for (const id of Object.getOwnPropertyNames(Object.prototype)) {
      assert.strictEqual(isHubRoster({ t: 'roster', wins: [{ ctxId: id, visible: true }] }), false, `reserved id ${id}`);
    }
    assert.strictEqual(isHubRoster({ t: 'roster', wins: { 0: { ctxId: 'w', visible: true }, length: 1 } }), false, 'array-like object refused');
    assert.strictEqual(isHubRoster({ t: 'roster', wins: [{ ctxId: 'w', visible: 'true' }] }), false);
    assert.strictEqual(isHubRoster({ t: 'roster', wins: [['w', true]] }), false, 'entry-as-array refused (isObj admits arrays; field shape refuses)');
    const over = Array.from({ length: ROSTER_CAP + 1 }, (_, i) => ({ ctxId: `w${i}`, visible: true }));
    assert.strictEqual(isHubRoster({ t: 'roster', wins: over }), false, 'cap is a hard bound');
    assert.ok(isHubRoster({ t: 'roster', wins: over.slice(0, ROSTER_CAP) }));
  });

  test('client roster intake: forged frames drop at the door; valid frames emit typed events', () => {
    const events = [];
    const client = createHubClient({ ctxId: 'c', buildSeq: 1, buildId: 'b', initial, onChange: () => {}, onEvent: (e) => events.push(e) });
    client.handleMessage({ t: 'roster', wins: [{ ctxId: '__proto__', visible: true }] });
    client.handleMessage({ t: 'roster', wins: [{ ctxId: 'wA', visible: true }] });   // pre-welcome: tolerated (ephemeral)
    assert.strictEqual(events.filter((e) => e.type === 'roster').length, 1, 'forged dropped, valid emitted');
    assert.deepStrictEqual(events.at(-1).wins, [{ ctxId: 'wA', visible: true }]);
    client.dispose();
  });
});

describe('S4-1 — le leader s\'annonce : portes + intake client', () => {
  test('porte claim : la frame nue {t} passe (extra structural) ; le reste refuse', () => {
    assert.ok(isClientLeaderClaim({ t: 'leader-claim' }));
    assert.ok(isClientLeaderClaim({ t: 'leader-claim', extra: 1 }), 'extra fields ride');
    for (const bad of [null, undefined, 'leader-claim', { t: 'leader' }, { t: 'claim' }, {}, 42, ['leader-claim']]) {
      assert.strictEqual(isClientLeaderClaim(bad), false);
    }
  });

  test('porte roster.leader : absent (down-level) / null / safeId passent ; garbage et ids réservés refusent la FRAME entière', () => {
    assert.ok(isHubRoster({ t: 'roster', wins: [] }), 'down-level sans champ leader');
    assert.ok(isHubRoster({ t: 'roster', wins: [], leader: null }));
    assert.ok(isHubRoster({ t: 'roster', wins: [], leader: 'wA' }));
    for (const bad of [42, true, {}, ['wA'], NaN]) {
      assert.strictEqual(isHubRoster({ t: 'roster', wins: [], leader: bad }), false, `garbage ${String(bad)}`);
    }
    for (const id of Object.getOwnPropertyNames(Object.prototype)) {
      assert.strictEqual(isHubRoster({ t: 'roster', wins: [], leader: id }), false, `reserved id ${id}`);
    }
  });

  test('intake client : safeId → string ; null → null ; absent (down-level) → null ; frame au leader-garbage droppée ENTIÈRE', () => {
    const events = [];
    const client = createHubClient({ ctxId: 'c', buildSeq: 1, buildId: 'b', initial, onChange: () => {}, onEvent: (e) => events.push(e) });
    client.handleMessage({ t: 'roster', wins: [], leader: 'wA' });
    client.handleMessage({ t: 'roster', wins: [], leader: null });
    client.handleMessage({ t: 'roster', wins: [] });
    client.handleMessage({ t: 'roster', wins: [], leader: 42 });   // la porte refuse TOUT (pas d'événement)
    const rosters = events.filter((e) => e.type === 'roster');
    assert.deepStrictEqual(rosters.map((r) => r.leader), ['wA', null, null], 'trois émis, le garbage droppé');
    client.dispose();
  });
});

describe('client riders — setVisible + welcome republish', () => {
  test('seal p4 LOW: a DEFAULT-visible client emits NO presence frame at welcome', () => {
    // the unwitnessed direction: an unconditional presence:false here would mark a visible
    // window HIDDEN in every peer's roster, never self-corrected (persistent roster lie).
    const sent = [];
    const client = createHubClient({ ctxId: 'c', buildSeq: 1, buildId: 'b', initial, onChange: () => {} });
    client.connect((m) => sent.push(structuredClone(m)));
    client.handleMessage({ t: 'welcome', v: 1, line: 1, rev: 0, durableRev: 0, buildSeq: 1, state: initial() });
    assert.deepStrictEqual(sent.filter((m) => m.t === 'presence'), [], 'the hub default already matches — silence');
    client.dispose();
  });

  test('setVisible publishes flips only; welcome republishes a non-default truth (reconnect-safe)', () => {
    const sent = [];
    const client = createHubClient({ ctxId: 'c', buildSeq: 1, buildId: 'b', initial, onChange: () => {}, visible: false });
    client.connect((m) => sent.push(structuredClone(m)));
    client.handleMessage({ t: 'welcome', v: 1, line: 1, rev: 0, durableRev: 0, buildSeq: 1, state: initial() });
    assert.deepStrictEqual(sent.filter((m) => m.t === 'presence'), [{ t: 'presence', visible: false }], 'non-default truth published at welcome');
    client.setVisible(false);                        // no change → no frame
    client.setVisible(true);
    client.setVisible(true);
    const frames = sent.filter((m) => m.t === 'presence');
    assert.deepStrictEqual(frames.at(-1), { t: 'presence', visible: true });
    assert.strictEqual(frames.length, 2, 'change-only publication');
    client.dispose();
  });
});

describe('seal p7 — offline flip persistence', () => {
  test('a visibility flip made OFFLINE persists — the reconnect welcome republishes it', () => {
    // the unexercised path: setVisible with send===null must still UPDATE `visible`, else a
    // window hidden while disconnected reconnects rostered visible:true forever (it believes
    // itself at the hub default — a persistent roster lie).
    const sent = [];
    const client = createHubClient({ ctxId: 'c', buildSeq: 1, buildId: 'b', initial, onChange: () => {} });
    client.connect((m) => sent.push(structuredClone(m)));
    client.handleMessage({ t: 'welcome', v: 1, line: 1, rev: 0, durableRev: 0, buildSeq: 1, state: initial() });
    client.disconnected();
    client.setVisible(false);                        // the user hides the window while offline
    client.connect((m) => sent.push(structuredClone(m)));
    client.handleMessage({ t: 'welcome', v: 1, line: 1, rev: 0, durableRev: 0, buildSeq: 1, state: initial() });
    assert.deepStrictEqual(sent.filter((m) => m.t === 'presence'), [{ t: 'presence', visible: false }],
      'the offline flip survived disconnection and republished at the fresh welcome');
    client.dispose();
  });
});

describe('e2e over the sealed transport — real MessageChannel', () => {
  const settle = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
  const until = async (cond, n = 300) => {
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

  test('two windows: close of one → roster shrinks at the other; visibility flip crosses the wire', async () => {
    const host = createMemoryTombstoneHost();
    const core = mkCore(createTombstoneWatcher(host));
    const server = createHubServer();
    server.bind(core);
    const mk = async (ctxId) => {
      await holdWindowTombstone(host, ctxId);        // the assembly law: hold BEFORE hello
      const { port1, port2 } = channel();
      server.addConnection(wrapNodePort(port2));
      const rostersSeen = [];
      const client = createHubClient({
        ctxId, buildSeq: 1, buildId: 'cb', initial,
        onChange: () => {}, onEvent: (e) => { if (e.type === 'roster') rostersSeen.push(e.wins); },
      });
      connectClient(client, wrapNodePort(port1));
      return { client, port1, port2, rostersSeen };
    };
    const a = await mk('wA');
    const b = await mk('wB');
    await until(() => a.rostersSeen.some((w) => w.length === 2));
    b.client.setVisible(false);
    await until(() => a.rostersSeen.some((w) => w.length === 2 && w[1].visible === false), 400);
    b.port1.close();                                 // window B dies (net a over the real wire)
    await until(() => a.rostersSeen.some((w) => w.length === 1 && w[0].ctxId === 'wA'), 400);
    await settle();
    a.port1.close(); a.port2.close(); b.port2.close();
    server.dispose(); core.dispose();
  });
});

// ── §13 S4-3 : tryAcquire — le probe qui ne s'enfile jamais et ne vole jamais ────────────────

describe('S4-3 — tryAcquire (twin): probe semantics, grant plumbing shared with waitAcquire', () => {
  const tick = () => new Promise((r) => setImmediate(r));

  test('free ⇒ lease now; held ⇒ null now — and the probe is NEVER enqueued', async () => {
    const host = createMemoryTombstoneHost();
    const first = await host.tryAcquire('wos-win:w1');
    assert.notStrictEqual(first, null, 'free ⇒ granted at once');
    let resolutions = 0;
    const probe = host.tryAcquire('wos-win:w1').then((l) => { resolutions += 1; return l; });
    assert.strictEqual(await probe, null, 'held ⇒ null at once');
    // THE DISCRIMINANT (kills the enqueue mutant): when the holder releases, no phantom
    // grant fires for the already-answered probe — the resolution count stays at one.
    first.release();
    await tick();
    assert.strictEqual(resolutions, 1, 'the probe was never queued: release grants NOBODY retroactively');
  });

  test('the probe NEVER steals — the living holder keeps its lease AND the hub death-waiter stays queued', async () => {
    // The anti-false-gate drill graved at the design (S3): asserting « the original keeps
    // its lease » is NOT enough — a steal leaves the hub's death-waiter queued too, so the
    // witness must pin BOTH: the holder is not fenced, and the death-waiter is not granted.
    const host = createMemoryTombstoneHost();
    const original = await holdWindowTombstone(host, 'w1');   // steal-acquire, the ROOT path
    let originalLost = false;
    original.lost.then(() => { originalLost = true; });
    let deaths = 0;
    const watch = watchWindowTombstone(host, 'w1', () => { deaths += 1; });
    await tick();
    const probe = await host.tryAcquire(winTombstoneName('w1'));
    await tick();
    assert.strictEqual(probe, null, 'held ⇒ null');
    assert.strictEqual(originalLost, false, 'the LIVING original was not evicted');
    assert.strictEqual(deaths, 0, 'the hub death-waiter was NOT granted (no phantom detach)');
    watch.cancel();
    original.release();
  });

  test('a tried lease shares the grant plumbing: a waiter queues BEHIND it, and a steal fences it', async () => {
    const host = createMemoryTombstoneHost();
    const tried = await host.tryAcquire('wos-win:w1');
    let waited = null;
    const waiting = host.waitAcquire('wos-win:w1').then((l) => { waited = l; return l; });
    await tick();
    assert.strictEqual(waited, null, 'the waiter queues behind the tried lease');
    tried.release();
    await waiting;
    assert.notStrictEqual(waited, null, 'release grants the queued waiter — same plumbing as a waited lease');
    let lost = false;
    waited.lost.then(() => { lost = true; });
    const thief = await host.waitAcquire('wos-win:w1', { steal: true });
    await tick();
    assert.strictEqual(lost, true, 'a steal fences the lease exactly like a waited one');
    thief.release();
  });
});

