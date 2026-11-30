// src/layout/hub-leader.test.mjs — P7 S3 gate for the §13bis leader election.
// Latch over the presence seam's twin: FIFO election · resign hands over · recandidate =
// queue BACK (visible preference) · steal at k caller-counted misses (never before, never
// self) · eviction-as-resignation (no steal war) · epoch-guarded grants (resign/dispose
// racing a grant fire NOTHING) · dispose silent. Zero timers anywhere.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { createMemoryTombstoneHost } from './hub-presence.ts';
import { createLeaderElect, DEFAULT_STEAL_AFTER, WOS_LEADER_NAME } from './hub-leader.ts';

const tick = async (n = 3) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const mk = (host, extra = {}) => {
  const els = [];
  const deps = [];
  const le = createLeaderElect({
    host, name: 'wos-leader-test',
    onElected: () => els.push(1), onDeposed: () => deps.push(1),
    ...extra,
  });
  return { le, els, deps };
};

describe('hub-leader — election & handover', () => {
  test('single candidate elected; candidate() idempotent while reigning', async () => {
    const host = createMemoryTombstoneHost();
    const a = mk(host);
    a.le.candidate();
    await tick();
    assert.strictEqual(a.le.isLeader(), true);
    assert.deepStrictEqual([a.els.length, a.deps.length], [1, 0]);
    a.le.candidate();                                // reigning — no second request
    await tick();
    assert.strictEqual(a.els.length, 1, 'no double election');
    // seal p2 LOW: resign (NOT dispose — dispose's retract masked a phantom) must be final:
    // a redundant queued request would be granted by resign's release and RE-elect A here.
    a.le.resign();
    await tick();
    assert.deepStrictEqual([a.le.isLeader(), a.els.length, a.deps.length], [false, 1, 1], 'resign final — no phantom re-election');
    a.le.dispose();
  });

  test('seal p2 LOW: double-candidate while PENDING queues no phantom waiter (resign stays final)', async () => {
    const host = createMemoryTombstoneHost();
    const a = mk(host);
    const b = mk(host);
    a.le.candidate(); await tick();
    b.le.candidate();
    b.le.candidate();                                // pending — must NOT queue a second waiter
    await tick();
    a.le.resign(); await tick();
    assert.deepStrictEqual([b.le.isLeader(), b.els.length], [true, 1]);
    b.le.resign(); await tick();
    assert.deepStrictEqual([b.le.isLeader(), b.els.length, b.deps.length], [false, 1, 1], 'no phantom waiter re-elected B');
    a.le.dispose(); b.le.dispose();
  });

  test('seal p2 LOW: steal racing resign in the SAME tick — onDeposed exactly once (lost identity guard)', async () => {
    // the previous stale-lost witness consumed lost1 during reign 1 (steal-only ending), so
    // the guard's protective return never ran. Here resign lands first: lease=null + deposed;
    // the in-flight lost1 handler must then stay SILENT (else double singleton unmount).
    const host = createMemoryTombstoneHost();
    const a = mk(host, { stealAfter: 1 });
    const b = mk(host, { stealAfter: 1 });
    a.le.candidate(); await tick();                  // A reigns (lease1)
    b.le.candidate(); await tick();
    b.le.reportMissed('A');                          // steal fires — lost1 settles, handler in flight…
    a.le.resign();                                   // …and A's freeze resign lands the SAME tick
    await tick(6);
    assert.strictEqual(a.deps.length, 1, 'one reign, ONE deposition — the raced lost stayed silent');
    assert.strictEqual(b.le.isLeader(), true);
    a.le.dispose(); b.le.dispose();
  });

  test('FIFO handover: resign fires onDeposed and the next candidate reigns', async () => {
    const host = createMemoryTombstoneHost();
    const a = mk(host);
    const b = mk(host);
    a.le.candidate(); b.le.candidate();
    await tick();
    assert.deepStrictEqual([a.le.isLeader(), b.le.isLeader()], [true, false]);
    a.le.resign();
    await tick();
    assert.deepStrictEqual([a.deps.length, b.els.length], [1, 1], 'handover complete');
    assert.deepStrictEqual([a.le.isLeader(), b.le.isLeader()], [false, true]);
    a.le.dispose(); b.le.dispose();
  });

  test('recandidate = queue BACK: a hidden candidate yields to the one behind it', async () => {
    const host = createMemoryTombstoneHost();
    const a = mk(host);
    const b = mk(host);
    const c = mk(host);
    a.le.candidate(); await tick();                  // A reigns
    b.le.candidate(); c.le.candidate(); await tick();   // queue [B, C]
    b.le.recandidate();                              // B went hidden → back of the queue [C, B]
    await tick();
    a.le.resign();
    await tick();
    assert.deepStrictEqual([c.le.isLeader(), b.le.isLeader()], [true, false], 'C (visible) beat B (hidden)');
    a.le.dispose(); b.le.dispose(); c.le.dispose();
  });

  test('freeze/resume verbs: resign then candidate re-enters at the back and reigns again', async () => {
    const host = createMemoryTombstoneHost();
    const a = mk(host);
    const b = mk(host);
    a.le.candidate(); await tick();
    b.le.candidate(); await tick();
    a.le.resign();                                   // freeze handler
    await tick();
    assert.strictEqual(b.le.isLeader(), true);
    a.le.candidate();                                // resume handler
    await tick();
    b.le.resign();
    await tick();
    assert.strictEqual(a.le.isLeader(), true, 'the resumed window reigns again after B hands over');
    assert.strictEqual(a.els.length, 2);
    a.le.dispose(); b.le.dispose();
  });
});

describe('hub-leader — the §13bis hard takeover (k caller-counted misses)', () => {
  test('steal fires AT k, never before; the wedged holder is deposed and does NOT re-race', async () => {
    const host = createMemoryTombstoneHost();
    const a = mk(host, { stealAfter: 3 });
    const b = mk(host, { stealAfter: 3 });
    a.le.candidate(); await tick();                  // A reigns (and wedges)
    b.le.candidate(); await tick();
    b.le.reportMissed(); b.le.reportMissed();        // k-1 — polite wait continues
    await tick();
    assert.deepStrictEqual([a.le.isLeader(), b.le.isLeader()], [true, false], 'no early steal');
    b.le.reportMissed();                             // k — hard takeover
    await tick();
    assert.deepStrictEqual([a.le.isLeader(), b.le.isLeader()], [false, true], 'B stole the reign');
    assert.strictEqual(a.deps.length, 1, 'the stolen party sees eviction-as-resignation');
    await tick();
    assert.strictEqual(a.le.isLeader(), false, 'no steal war — A stays out until policy re-candidates');
    a.le.dispose(); b.le.dispose();
  });

  test('missed counter: candidate-only standing (leader and bystander are no-ops), reset per reign', async () => {
    const host = createMemoryTombstoneHost();
    const a = mk(host, { stealAfter: 2 });
    const b = mk(host, { stealAfter: 2 });
    b.le.reportMissed(); b.le.reportMissed();        // bystander — no standing, nothing counted
    a.le.candidate(); await tick();
    a.le.reportMissed(); a.le.reportMissed();        // leader — never steals from itself
    await tick();
    assert.deepStrictEqual([a.le.isLeader(), a.els.length, a.deps.length], [true, 1, 0]);
    b.le.candidate(); await tick();
    b.le.reportMissed();                             // pre-candidacy reports were NOT banked
    await tick();
    assert.strictEqual(b.le.isLeader(), false, 'one in-race report < k — the early ones had no standing');
    b.le.reportMissed(); await tick();
    assert.strictEqual(b.le.isLeader(), true, 'k in-race reports steal');
    a.le.dispose(); b.le.dispose();
  });

  test('standing: neither a bystander nor the leader itself can steal via reportMissed (k=1)', async () => {
    // k=1 makes ANY counted report steal at once — so a report that is rightly IGNORED is
    // directly discriminated (the k=2 flows masked this: cascading steals cancelled out).
    const host = createMemoryTombstoneHost();
    const a = mk(host, { stealAfter: 1 });
    const b = mk(host, { stealAfter: 1 });
    a.le.candidate(); await tick();                  // A reigns
    b.le.reportMissed();                             // bystander — never entered the race
    await tick();
    assert.deepStrictEqual([a.le.isLeader(), b.le.isLeader(), b.els.length], [true, false, 0], 'bystander cannot steal');
    a.le.reportMissed();                             // the leader itself — never self-steals
    await tick();
    assert.deepStrictEqual([a.le.isLeader(), a.els.length, a.deps.length], [true, 1, 0], 'no self-steal churn');
    a.le.dispose(); b.le.dispose();
  });

  test('seal p1 LOW: the missed count is SCOPED to the accused — a leader change restarts it', async () => {
    // control-proved scenario: grievances banked against a dead reign must never depose its
    // fresh successor. Keyed reports (the reigning ctxId) restart the count on key change.
    const host = createMemoryTombstoneHost();
    const a = mk(host, { stealAfter: 3 });
    const x = mk(host, { stealAfter: 3 });
    const b = mk(host, { stealAfter: 3 });
    a.le.candidate(); await tick();                  // A reigns
    x.le.candidate(); b.le.candidate(); await tick();   // queue [X, B]
    b.le.reportMissed('A'); b.le.reportMissed('A');  // 2 griefs against A (k=3 — no steal)
    a.le.resign(); await tick();                     // clean handover → X reigns
    assert.strictEqual(x.le.isLeader(), true);
    b.le.reportMissed('X');                          // FIRST grief against X — restart, not 3rd
    await tick();
    assert.deepStrictEqual([x.le.isLeader(), x.deps.length, b.le.isLeader()], [true, 0, false],
      'the fresh leader survives — stale grievances did not transfer');
    b.le.reportMissed('X'); b.le.reportMissed('X');  // now k against X itself
    await tick();
    assert.deepStrictEqual([x.le.isLeader(), x.deps.length, b.le.isLeader()], [false, 1, true],
      'k misses against ONE reign steal it');
    a.le.dispose(); x.le.dispose(); b.le.dispose();
  });

  test('missed bank RESETS at each reign — a politely-elected candidate does not carry old misses', async () => {
    const host = createMemoryTombstoneHost();
    const a = mk(host, { stealAfter: 2 });
    const b = mk(host, { stealAfter: 2 });
    a.le.candidate(); await tick();                  // A reigns
    b.le.candidate();
    b.le.reportMissed();                             // bank 1 (k=2) — then A hands over POLITELY
    a.le.resign(); await tick();
    assert.strictEqual(b.le.isLeader(), true, 'polite election, banked miss pending reset');
    b.le.resign(); await tick();
    a.le.candidate(); await tick();                  // A reigns again
    b.le.candidate();
    b.le.reportMissed();                             // fresh 1 — an unreset bank would hit k here
    await tick();
    assert.deepStrictEqual([a.le.isLeader(), b.le.isLeader()], [true, false], 'no steal — the reign reset the bank');
    a.le.dispose(); b.le.dispose();
  });
});

describe('hub-leader — epoch-guarded races & dispose', () => {
  test('resign racing the grant: NOTHING fires, the lock is not retained, a later candidacy works', async () => {
    const host = createMemoryTombstoneHost();
    const a = mk(host);
    a.le.candidate();                                // grant is in flight (microtask)
    a.le.resign();                                   // …and resign races it
    await tick();
    assert.deepStrictEqual([a.els.length, a.deps.length], [0, 0], 'phantom election suppressed');
    assert.strictEqual(a.le.isLeader(), false);
    const probe = await host.waitAcquire('wos-leader-test');   // free ⇒ granted at call
    assert.ok(probe, 'the raced grant did not retain the lock');
    probe.release();
    a.le.candidate(); await tick();
    assert.strictEqual(a.le.isLeader(), true, 'clean re-candidacy after the race');
    a.le.dispose();
  });

  test('dispose: reigning → silent release (no onDeposed), pending → retracted; nothing ever after', async () => {
    const host = createMemoryTombstoneHost();
    const a = mk(host);
    const b = mk(host);
    a.le.candidate(); await tick();
    b.le.candidate();                                // pending behind A
    a.le.dispose();                                  // silent: no deposed callback
    await tick();
    assert.deepStrictEqual([a.deps.length, b.le.isLeader()], [0, true], 'dispose released; B reigns');
    b.le.dispose();
    await tick();
    const probe = await host.waitAcquire('wos-leader-test');
    assert.ok(probe, 'both gone — the name is free');
    probe.release();
    a.le.candidate();                                // disposed — must stay inert
    await tick();
    assert.deepStrictEqual([a.le.isLeader(), a.els.length], [false, 1], 'no NEW election after dispose (the pre-dispose reign stays counted)');
  });

  test('stale lost does not depose a NEW reign (lease identity guard across reigns)', async () => {
    const host = createMemoryTombstoneHost();
    const a = mk(host, { stealAfter: 1 });
    const b = mk(host, { stealAfter: 1 });
    a.le.candidate(); await tick();                  // reign 1 (lease1)
    b.le.candidate(); b.le.reportMissed(); await tick();   // B steals — lost1 deposes A
    assert.deepStrictEqual([a.deps.length, b.le.isLeader()], [1, true]);
    b.le.resign(); await tick();                     // name free again
    a.le.candidate(); await tick();                  // reign 2 (lease2)
    assert.strictEqual(a.le.isLeader(), true);
    await tick(6);                                   // any stale lost settlement drains
    assert.deepStrictEqual([a.els.length, a.deps.length], [2, 1], 'reign 2 undisturbed by lease1 history');
    a.le.dispose(); b.le.dispose();
  });
});

describe('hub-leader — surface', () => {
  test('defaults exported; recandidate is pending-only', async () => {
    assert.strictEqual(WOS_LEADER_NAME, 'wos-leader');
    assert.strictEqual(DEFAULT_STEAL_AFTER, 3);
    const host = createMemoryTombstoneHost();
    const a = mk(host);
    a.le.recandidate();                              // idle — no-op, no request
    await tick();
    assert.strictEqual(a.le.isLeader(), false);
    a.le.candidate(); await tick();
    a.le.recandidate();                              // reigning — no-op (never drops the crown)
    await tick();
    assert.deepStrictEqual([a.le.isLeader(), a.els.length], [true, 1]);
    a.le.dispose();
  });
});
