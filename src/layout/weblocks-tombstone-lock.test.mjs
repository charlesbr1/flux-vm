// src/layout/weblocks-tombstone-lock.test.mjs — P7 ancre gate for the REAL blocking locks
// adapter. The fake LockManager below is SPEC-SHAPED — including the two places the platform
// DIVERGES from the sealed twin (post-grant abort releases; signal+steal throws
// NotSupportedError) — so these witnesses prove the ADAPTER restores twin semantics on top
// of the platform, not merely that it forwards calls.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { createWebTombstoneHost } from './weblocks-tombstone-lock.ts';

/** spec-shaped LockManager fake: FIFO queue per name, steal evicts (victim request rejects
 *  post-grant), queued abort rejects AbortError, GRANTED abort force-releases (the spec
 *  behaviour the adapter must MASK), signal+steal throws NotSupportedError. */
const fakeLocks = () => {
  const held = new Map();
  const queues = new Map();
  const calls = [];
  const pump = (name) => {
    const q = queues.get(name);
    if (q !== undefined && q.length > 0 && !held.has(name)) grant(name, q.shift());
  };
  const forceRelease = (name, e, err) => {
    if (held.get(name) === e) { held.delete(name); e.rejectReq(err); pump(name); }
  };
  const grant = (name, e) => {
    held.set(name, e);
    e.options.signal?.addEventListener('abort', () => {
      // SPEC divergence #1: aborting a GRANTED request releases the lock
      forceRelease(name, e, new DOMException('aborted', 'AbortError'));
    }, { once: true });
    Promise.resolve(e.cb({})).then(
      (v) => { if (held.get(name) === e) { held.delete(name); pump(name); } e.resolveReq(v); },
      (err) => { if (held.get(name) === e) { held.delete(name); pump(name); } e.rejectReq(err); },
    );
  };
  return {
    calls,
    request(name, options, cb) {
      calls.push({ name, options });
      if (options.signal !== undefined && options.steal === true) {
        // SPEC divergence #2: the combination is a platform error
        return Promise.reject(new DOMException('signal+steal', 'NotSupportedError'));
      }
      return new Promise((resolveReq, rejectReq) => {
        const e = { options, cb, resolveReq, rejectReq };
        const holder = held.get(name);
        // SPEC: ifAvailable NEVER enqueues — the callback fires with null when held elsewhere.
        if (options.ifAvailable === true && holder !== undefined) {
          Promise.resolve(cb(null)).then((v) => resolveReq(v), (err) => rejectReq(err));
          return;
        }
        if (holder !== undefined && options.steal === true) {
          held.delete(name);
          holder.rejectReq(new DOMException('stolen', 'AbortError'));
          grant(name, e);
          return;
        }
        if (holder !== undefined) {
          let q = queues.get(name);
          if (q === undefined) { q = []; queues.set(name, q); }
          q.push(e);
          options.signal?.addEventListener('abort', () => {
            const i = q.indexOf(e);
            if (i >= 0) { q.splice(i, 1); e.rejectReq(new DOMException('aborted', 'AbortError')); }
          }, { once: true });
          return;
        }
        if (options.signal?.aborted) { rejectReq(new DOMException('aborted', 'AbortError')); return; }
        grant(name, e);
      });
    },
  };
};

const tick = async (n = 4) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

describe('weblocks-tombstone adapter — twin parity over a spec-shaped platform', () => {
  test('grant / hold / FIFO release — and a clean release never fires lost', async () => {
    const env = fakeLocks();
    const host = createWebTombstoneHost(env);
    const a = await host.waitAcquire('n');
    assert.ok(a);
    let aLost = false;
    void a.lost.then(() => { aLost = true; });
    let b = null;
    void host.waitAcquire('n').then((l) => { b = l; });
    await tick();
    assert.strictEqual(b, null, 'held — the second waiter queues');
    a.release();
    await tick();
    assert.ok(b, 'FIFO grant after release');
    assert.strictEqual(aLost, false, 'lost is THEFT, never a clean release');
  });

  test('queued abort → null; PRE-aborted → null WITHOUT touching the platform (signal-first)', async () => {
    const env = fakeLocks();
    const host = createWebTombstoneHost(env);
    const a = await host.waitAcquire('n');
    const ctl = new AbortController();
    const p = host.waitAcquire('n', { signal: ctl.signal });
    ctl.abort();
    assert.strictEqual(await p, null, 'retracted waiter resolves null');
    const before = env.calls.length;
    const dead = new AbortController();
    dead.abort();
    const probe = host.waitAcquire('n', { signal: dead.signal });
    await tick();
    assert.strictEqual(env.calls.length, before, 'pre-aborted NEVER reached the platform (fast-red: a queued call would show here)');
    assert.strictEqual(await probe, null);
    a.release();
  });

  test('steal: the thief is granted, the VICTIM sees lost (post-grant rejection mapped, not null)', async () => {
    const env = fakeLocks();
    const host = createWebTombstoneHost(env);
    const victim = await host.waitAcquire('n');
    let victimLost = false;
    void victim.lost.then(() => { victimLost = true; });
    const thief = await host.waitAcquire('n', { steal: true });
    assert.ok(thief, 'steal grants');
    await tick();
    assert.strictEqual(victimLost, true, 'eviction fenced through lost');
    thief.release();
  });

  test('TWIN LAW: abort AFTER grant is a NO-OP — the platform would release, the adapter disarms', async () => {
    const env = fakeLocks();
    const host = createWebTombstoneHost(env);
    const ctl = new AbortController();
    const a = await host.waitAcquire('n', { signal: ctl.signal });
    assert.ok(a);
    let aLost = false;
    void a.lost.then(() => { aLost = true; });
    let b = null;
    void host.waitAcquire('n').then((l) => { b = l; });
    ctl.abort();                                     // post-grant — the mirror is disarmed
    await tick();
    assert.strictEqual(aLost, false, 'not force-released (the raw platform WOULD have)');
    assert.strictEqual(b, null, 'the lock is still held — no phantom handover');
    a.release();
    await tick();
    assert.ok(b, 'clean release still hands over');
  });

  test('TWIN LAW: steal with a signal in opts — the exclusion is structural (no NotSupportedError)', async () => {
    const env = fakeLocks();
    const host = createWebTombstoneHost(env);
    const victim = await host.waitAcquire('n');
    const ctl = new AbortController();
    const thief = await host.waitAcquire('n', { steal: true, signal: ctl.signal });
    assert.ok(thief, 'steal succeeded — the signal was never handed to the platform');
    assert.ok(env.calls.every((c) => !(c.options.signal !== undefined && c.options.steal === true)),
      'no call ever combined signal+steal');
    void victim;
    thief.release();
  });
});

// ── §13 S4-3 : tryAcquire (le probe non bloquant) ────────────────────────────────────────────

describe('S4-3 — tryAcquire over the real platform shape', () => {
  test('free name: granted at once, ifAvailable forwarded, release frees the name', async () => {
    const locks = fakeLocks();
    const host = createWebTombstoneHost(locks);
    const lease = await host.tryAcquire('wos-win:w1');
    assert.notStrictEqual(lease, null, 'free ⇒ lease');
    assert.strictEqual(locks.calls.at(-1).options.ifAvailable, true, 'the platform call IS the ifAvailable flavor');
    assert.strictEqual(locks.calls.at(-1).options.steal, undefined, 'and NEVER the stealing one');
    lease.release();
    await new Promise((r) => setImmediate(r));       // platform release is ASYNC (callback promise settles in a microtask)
    const again = await host.tryAcquire('wos-win:w1');
    assert.notStrictEqual(again, null, 'released ⇒ acquirable again');
    again.release();
  });

  test('held name: null at once — never enqueued, never stealing, the holder untouched', async () => {
    const locks = fakeLocks();
    const host = createWebTombstoneHost(locks);
    let holderLost = false;
    const holder = await host.waitAcquire('wos-win:w1');
    holder.lost.then(() => { holderLost = true; });
    const probe = await host.tryAcquire('wos-win:w1');
    assert.strictEqual(probe, null, 'held ⇒ null (the dup-detection contract)');
    assert.strictEqual(holderLost, false, 'the holder was NOT evicted (a steal here would evict a LIVING original)');
    // the discriminant: when the holder releases, NO phantom grant fires for the probe
    holder.release();
    await new Promise((r) => setImmediate(r));
    const free = await host.tryAcquire('wos-win:w1');
    assert.notStrictEqual(free, null, 'the name is free for a FRESH probe — the old one was never queued');
    free.release();
  });

  test('a tried lease is stolen like a waited one: lost resolves (post-grant force-release)', async () => {
    const locks = fakeLocks();
    const host = createWebTombstoneHost(locks);
    const probe = await host.tryAcquire('wos-win:w1');
    let lost = false;
    probe.lost.then(() => { lost = true; });
    const thief = await host.waitAcquire('wos-win:w1', { steal: true });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(lost, true, 'the tried lease was fenced (parity with waitAcquire leases)');
    thief.release();
  });
});

