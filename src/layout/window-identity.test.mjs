// src/layout/window-identity.test.mjs — P7 S4-3 gate for the URL-borne identity (parse +
// resolve + opener URL). Role-first precedence (a stray handoff NEVER infects a root — the
// storage-first anti-regression) · S8 accord (empty handoff IS absent ⇒ malformed, never
// satellite) · degraded parent (never blocks a healthy identity) · strict-whitelist
// satelliteUrl (b= structurally impossible, hub=1 required, nothing inherited) · locks
// discipline (root/malformed touch NO lock — spy; contended is non-stealing — the original's
// lost stays unresolved AND the hub's death-waiter sees deaths=0, the anti-false-gate probe;
// adoption resolves only on the REAL death; cancel retracts the waiter, name stays takeable).
// Trap #4 discipline: adopt is only ever awaited AFTER the event that guarantees resolution.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { setImmediate as tick } from 'node:timers/promises';
import {
  parseWindowClaim, resolveWindowClaim, resolveWindowIdentity, resolveBootIdentity, satelliteUrl,
  withoutPaneRider,
} from './window-identity.ts';
import {
  createMemoryTombstoneHost, watchWindowTombstone, winTombstoneName,
} from './hub-presence.ts';

const BASE = 'https://app.test/chart.html';

describe('S4-3 — parseWindowClaim (role-first precedence, S8, degraded parent)', () => {
  test('no role ⇒ root — even when handoff/ws/parent are ALL present (precedence law)', () => {
    assert.deepStrictEqual(parseWindowClaim(BASE), { t: 'root' });
    assert.deepStrictEqual(parseWindowClaim(`${BASE}?hub=1`), { t: 'root' });
    // the storage-first anti-regression, URL edition: identity params without the role
    // assertion must NEVER leak into a root boot (root mints fresh — the steal premise)
    assert.deepStrictEqual(parseWindowClaim(`${BASE}?hub=1&ws=W&parent=ctx-p&handoff=ctx-c`), { t: 'root' });
  });

  test("role must be exactly 'satellite' — any other value is no claim at all", () => {
    for (const role of ['SATELLITE', 'Satellite', 'x', '', 'satellite%20']) {
      assert.deepStrictEqual(parseWindowClaim(`${BASE}?role=${role}&handoff=ctx-c`), { t: 'root' }, `role=${role}`);
    }
  });

  test('a full satellite claim parses exactly', () => {
    assert.deepStrictEqual(
      parseWindowClaim(`${BASE}?role=satellite&ws=Wyckoff&parent=ctx-p&handoff=ctx-c`),
      { t: 'satellite', ctxId: 'ctx-c', parentCtxId: 'ctx-p', pane: null },
    );
  });

  test('S8: an EMPTY handoff is ABSENT (⇒ malformed, never satellite) — same reason as missing', () => {
    assert.deepStrictEqual(parseWindowClaim(`${BASE}?role=satellite`), { t: 'malformed', reason: 'handoff-absent' });
    assert.deepStrictEqual(parseWindowClaim(`${BASE}?role=satellite&handoff=`), { t: 'malformed', reason: 'handoff-absent' });
    assert.deepStrictEqual(parseWindowClaim(`${BASE}?role=satellite&handoff=&ws=W&parent=ctx-p`), { t: 'malformed', reason: 'handoff-absent' });
  });

  test("handoff outside the ctx namespace ('root', prototype names) ⇒ malformed 'handoff-unsafe'", () => {
    for (const bad of ['root', '__proto__', 'toString', 'constructor', 'valueOf']) {
      assert.deepStrictEqual(
        parseWindowClaim(`${BASE}?role=satellite&handoff=${bad}`),
        { t: 'malformed', reason: 'handoff-unsafe' },
        `handoff=${bad}`,
      );
    }
  });

  test('parent DEGRADES to null (absent/empty/root/prototype) — the satellite identity stays intact', () => {
    for (const q of ['', '&parent=', '&parent=root', '&parent=__proto__']) {
      assert.deepStrictEqual(
        parseWindowClaim(`${BASE}?role=satellite&handoff=ctx-c${q}`),
        { t: 'satellite', ctxId: 'ctx-c', parentCtxId: null, pane: null },
        `parent variant '${q}'`,
      );
    }
  });

  test('an unreadable URL asserts no role ⇒ root (total function, today-parity)', () => {
    assert.deepStrictEqual(parseWindowClaim('not a url'), { t: 'root' });
    assert.deepStrictEqual(parseWindowClaim('chart.html?role=satellite&handoff=ctx-c'), { t: 'root' }, 'relative URL is unreadable without a base');
    assert.deepStrictEqual(parseWindowClaim(''), { t: 'root' });
  });

  test("ws is decorative and NEVER validated — a workspace legitimately named 'constructor' traverses (seal p4)", () => {
    assert.deepStrictEqual(
      parseWindowClaim(`${BASE}?role=satellite&ws=constructor&handoff=ctx-c`),
      { t: 'satellite', ctxId: 'ctx-c', parentCtxId: null, pane: null },
    );
  });
});

describe('S4-3 — satelliteUrl (strict whitelist — nothing inherited)', () => {
  test('the child URL carries EXACTLY {hub, role, ws, parent, handoff} — b= and every parent param dropped, fragment dropped', () => {
    const out = satelliteUrl(`${BASE}?b=7&theme=dark&hub=1&foo=1#frag`, { wsName: 'Wyckoff', parentCtxId: 'ctx-p', ctxId: 'ctx-c' });
    const u = new URL(out);
    assert.strictEqual(u.origin + u.pathname, BASE, 'same document');
    assert.strictEqual(u.hash, '');
    assert.deepStrictEqual([...u.searchParams.keys()].sort(), ['handoff', 'hub', 'parent', 'role', 'ws']);
    assert.strictEqual(u.searchParams.get('b'), null, 'b= NEVER rides along (zombie-realm law)');
    assert.strictEqual(u.searchParams.get('hub'), '1', 'hub mode is opt-in — without this the child boots legacy');
  });

  test('round-trip: parseWindowClaim(satelliteUrl(…)) is the exact claim', () => {
    const out = satelliteUrl(BASE, { wsName: 'Wyckoff', parentCtxId: 'ctx-p', ctxId: 'ctx-c' });
    assert.deepStrictEqual(parseWindowClaim(out), { t: 'satellite', ctxId: 'ctx-c', parentCtxId: 'ctx-p', pane: null }, 'S4-4b : le rider `pane` fait partie de la revendication — absent ⇒ null (« ouverte sans rien à prendre »)');
  });

  test("ws round-trips as an OPAQUE name — 'constructor', spaces, UTF-8 (names are never ids)", () => {
    for (const wsName of ['constructor', 'mon espace été', 'a&b=c']) {
      const out = satelliteUrl(BASE, { wsName, parentCtxId: 'ctx-p', ctxId: 'ctx-c' });
      assert.strictEqual(new URL(out).searchParams.get('ws'), wsName, `ws '${wsName}'`);
      assert.deepStrictEqual(parseWindowClaim(out), { t: 'satellite', ctxId: 'ctx-c', parentCtxId: 'ctx-p', pane: null }, `claim under ws '${wsName}'`);
    }
  });
});

describe('S4-4b — withoutPaneRider (le rider `pane` est une INTENTION : il se CONSOMME)', () => {
  // Sans consommation le rider vit dans l'URL et re-tire à CHAQUE boot : détacher P vers cette
  // fenêtre, le REDOCKER délibérément vers la principale, recharger — et P est RE-VOLÉ. Le garde
  // d'idempotence du F5 ne couvre que la cellule voisine (« P est DÉJÀ à moi »).
  test('retire `pane` et PRÉSERVE tout le reste — hub, identité, params reflétés par le chart, fragment', () => {
    const href = `${BASE}?hub=1&role=satellite&ws=Wyckoff&parent=ctx-p&handoff=ctx-c&pane=pane%3AP&asset=btc&tf=1d#frag`;
    const u = new URL(withoutPaneRider(href));
    assert.strictEqual(u.searchParams.get('pane'), null, 'consommé');
    // ★ FIXTURE DISCRIMINANTE : chacune de ces clés casse un mécanisme DIFFÉRENT si elle tombe.
    assert.strictEqual(u.searchParams.get('hub'), '1', 'sans hub=1 un rechargement booterait en LEGACY');
    assert.strictEqual(u.searchParams.get('handoff'), 'ctx-c', 'handoff EST l’identité — le perdre la détruit');
    assert.strictEqual(u.searchParams.get('role'), 'satellite', 'sans role la fenêtre rendrait la RACINE (précédence S4-3 (S4))');
    assert.strictEqual(u.searchParams.get('parent'), 'ctx-p');
    assert.strictEqual(u.searchParams.get('ws'), 'Wyckoff');
    assert.strictEqual(u.searchParams.get('asset'), 'btc', 'ce que le chart a reflété survit (chart-boot:523)');
    assert.strictEqual(u.searchParams.get('tf'), '1d');
    assert.strictEqual(u.hash, '#frag', 'une ÉDITION garde le fragment — `satelliteUrl`, qui CONSTRUIT, le jette');
    // et la revendication reste lisible, désormais SANS intention
    assert.deepStrictEqual(parseWindowClaim(u.toString()), { t: 'satellite', ctxId: 'ctx-c', parentCtxId: 'ctx-p', pane: null });
  });

  test('sans rider : rend `href` INCHANGÉ — c’est ce qui autorise l’appelant à ne pas écrire du tout', () => {
    // ★ `asset=btc%2fusd` N'EST PAS DÉCORATIF, ne pas « nettoyer » cette fixture : sans une
    // séquence d'échappement de casse non canonique, ce témoin passerait À VIDE. Mesuré — un
    // `searchParams.delete()` même NO-OP re-sérialise la query (`%2f` → `%2F`), donc un mutant qui
    // supprime le retour anticipé et rend `u.toString()` inconditionnellement serait
    // INDISCERNABLE sur une query canonique. Et la valeur est réaliste : une paire d'actifs porte
    // un `/` encodé.
    const href = `${BASE}?hub=1&role=satellite&ws=W&parent=ctx-p&handoff=ctx-c&asset=btc%2fusd`;
    assert.strictEqual(withoutPaneRider(href), href, 'identité de CHAÎNE, pas seulement équivalence de query');
  });
});

describe('S4-3 — resolveWindowClaim (locks discipline)', () => {
  const spyHost = () => {
    const h = createMemoryTombstoneHost();
    let calls = 0;
    return {
      host: {
        tryAcquire: (n) => { calls += 1; return h.tryAcquire(n); },
        waitAcquire: (n, o) => { calls += 1; return h.waitAcquire(n, o); },
      },
      count: () => calls,
    };
  };

  test('root and malformed NEVER touch the lock host (N=1 parity, spy-measured)', async () => {
    const s = spyHost();
    assert.deepStrictEqual(await resolveWindowClaim({ t: 'root' }, s.host), { kind: 'root' });
    assert.deepStrictEqual(await resolveWindowIdentity(BASE, s.host), { kind: 'root' });
    assert.deepStrictEqual(
      await resolveWindowIdentity(`${BASE}?role=satellite&handoff=`, s.host),
      { kind: 'malformed', reason: 'handoff-absent' },
    );
    assert.strictEqual(s.count(), 0, 'zero lock calls across all three');
  });

  test('free name ⇒ satellite with the lease HELD; release frees the name (real plumbing)', async () => {
    const host = createMemoryTombstoneHost();
    const id = await resolveWindowIdentity(`${BASE}?role=satellite&parent=ctx-p&handoff=ctx-sat`, host);
    assert.strictEqual(id.kind, 'satellite');
    assert.strictEqual(id.ctxId, 'ctx-sat');
    assert.strictEqual(id.parentCtxId, 'ctx-p');
    assert.strictEqual(await host.tryAcquire(winTombstoneName('ctx-sat')), null, 'the tombstone is really held');
    id.tombstone.release();
    const probe = await host.tryAcquire(winTombstoneName('ctx-sat'));
    assert.notStrictEqual(probe, null, 'release frees the name');
    probe.release();
  });

  test('held name ⇒ contended, NON-STEALING: original.lost unresolved AND the hub death-waiter sees deaths=0; adoption resolves on the REAL death, and the hub sees it FIRST', async () => {
    const host = createMemoryTombstoneHost();
    const name = winTombstoneName('ctx-sat');
    const original = await host.waitAcquire(name);
    let origLost = false;
    void original.lost.then(() => { origLost = true; });
    let deaths = 0;
    const watch = watchWindowTombstone(host, 'ctx-sat', () => { deaths += 1; });
    const id = await resolveWindowClaim({ t: 'satellite', ctxId: 'ctx-sat', parentCtxId: null }, host);
    assert.strictEqual(id.kind, 'contended');
    assert.strictEqual(id.ctxId, 'ctx-sat');
    let adopted = false;
    void id.adopt.then(() => { adopted = true; });
    await tick(); await tick();
    // the anti-false-gate probe (S3, measured on the twin): our claim killed NOTHING
    assert.strictEqual(origLost, false, 'the original was NOT stolen');
    assert.strictEqual(deaths, 0, "the hub's death-waiter was NOT granted by our claim");
    assert.strictEqual(adopted, false, 'adoption is pending while the original lives');
    // the REAL death — the F5 chain: original dies → hub sees it (FIFO: its waiter is ahead
    // of ours) → the name pumps to the adoption
    original.release();
    await tick(); await tick(); await tick();
    assert.strictEqual(deaths, 1, 'the hub saw the real death (its net was never disarmed)');
    const lease = await id.adopt;                    // resolution guaranteed: release happened
    assert.notStrictEqual(lease, null);
    assert.strictEqual(await host.tryAcquire(name), null, 'the adopted lease really holds');
    lease.release();
    watch.cancel();
  });

  test('S4-3 pass-1: cancel is GRANT-SAFE — release→cancel in EVERY interleaving leaves the name takeable (the measured wedge: a granted-then-canceled lease owned by NOBODY held W forever)', async () => {
    // Measured on the pre-fix tree: release → cancel gave adopt=LEASE + re-acquirable=FALSE —
    // abort() is ignored post-grant, so the granted lease belonged to nobody and window W was
    // PERMANENTLY unadoptable. The cure is watchWindowTombstone's: a grant racing the cancel
    // is handed straight back. adopt may still read LEASE when it resolved before the cancel
    // (a promise is immutable) — the CONTRACT is that after cancel() that lease is DEAD.
    for (const [label, run] of [
      ['release, 2 ticks, cancel (the wedge)', async (id, orig) => { orig.release(); await tick(); await tick(); id.cancel(); await tick(); }],
      ['release + cancel same turn', async (id, orig) => { orig.release(); id.cancel(); await tick(); }],
      ['release, cancel twice (post-grant idempotence)', async (id, orig) => { orig.release(); await tick(); await tick(); id.cancel(); id.cancel(); await tick(); }],
    ]) {
      const host = createMemoryTombstoneHost();
      const name = winTombstoneName('ctx-sat');
      const original = await host.waitAcquire(name);
      const id = await resolveWindowClaim({ t: 'satellite', ctxId: 'ctx-sat', parentCtxId: null }, host);
      assert.strictEqual(id.kind, 'contended', label);
      await run(id, original);
      const probe = await host.tryAcquire(name);
      assert.notStrictEqual(probe, null, `${label}: the name is takeable — no ownerless lease wedge`);
      probe.release();
      await id.adopt;                                // resolution guaranteed (release happened) — no naked await
    }
  });

  test('cancel() retracts the adoption: the name stays TAKEABLE after the original dies, adopt resolves null, cancel is idempotent', async () => {
    const host = createMemoryTombstoneHost();
    const name = winTombstoneName('ctx-sat');
    const original = await host.waitAcquire(name);
    const id = await resolveWindowClaim({ t: 'satellite', ctxId: 'ctx-sat', parentCtxId: null }, host);
    assert.strictEqual(id.kind, 'contended');
    id.cancel();
    id.cancel();                                     // idempotent — no throw
    // seal S4-3 pass-1 LOW: the settle probe must run BEFORE the release — the documented
    // « definitive renunciation » (adopt yields null) is only gated here. Without ctl.abort()
    // the waiter stays QUEUED and adopt hangs for the twin's whole life (measured: the m06
    // mutant survived every witness because they all released first, which resolves adopt
    // through the grant-hand-back branch instead). State probe, no naked await (trap #4).
    let settled = 'pending';
    void id.adopt.then((v) => { settled = v === null ? 'null' : 'LEASE'; });
    await tick();
    assert.strictEqual(settled, 'null', 'cancel PRE-grant settles adopt(null) while the original STILL LIVES — abort retracts the queued waiter');
    original.release();
    await tick();
    // state probe BEFORE any adopt await (trap #4: under a broken cancel the waiter would be
    // granted and this fresh probe returns null — red WITHOUT wedging the runner)
    const probe = await host.tryAcquire(name);
    assert.notStrictEqual(probe, null, 'the canceled waiter was NOT granted — the name stayed free');
    assert.strictEqual(await id.adopt, null, 'a canceled adoption resolves null');
    probe.release();
  });
});

describe('S4-3 — resolveBootIdentity (the PRODUCTION boot chain, node-attested — seal pass-2)', () => {
  // Measured before this lift: chart-boot carried the whole chain with NO executable gate —
  // dropping the lease hand-off AND ignoring the URL ctxId survived 2284 tests and tsc.
  const factorySpy = (host) => {
    let calls = 0;
    return { factory: () => { calls += 1; return host; }, count: () => calls };
  };

  test('no satellite claim ⇒ LITERAL sync null (zero awaits added to the root path) and the host factory is NEVER called', () => {
    const s = factorySpy(createMemoryTombstoneHost());
    for (const [label, url] of [
      ['bare', BASE],
      ['hub only', `${BASE}?hub=1`],
      ['identity params without role', `${BASE}?hub=1&ws=W&parent=ctx-p&handoff=ctx-c`],
      ['malformed (empty handoff) degrades to fresh root', `${BASE}?hub=1&role=satellite&handoff=`],
      ['unreadable URL', 'not a url'],
    ]) {
      assert.strictEqual(resolveBootIdentity(url, s.factory), null, `${label}: literal null, not a promise`);
    }
    assert.strictEqual(s.count(), 0, 'the lock host was never even constructed');
  });

  test('satellite claim, free name ⇒ {ctxId, tombstone} with the lease HELD (ownership ready for boot)', async () => {
    const host = createMemoryTombstoneHost();
    const s = factorySpy(host);
    const pending = resolveBootIdentity(`${BASE}?hub=1&role=satellite&ws=W&parent=ctx-p&handoff=ctx-sat`, s.factory);
    assert.notStrictEqual(pending, null, 'a claim returns the async arbitration');
    const id = await pending;
    assert.strictEqual(id.ctxId, 'ctx-sat');
    assert.strictEqual(s.count(), 1);
    assert.strictEqual(await host.tryAcquire(winTombstoneName('ctx-sat')), null, 'the tombstone is really held');
    id.tombstone.release();
  });

  test('contended ⇒ the chain WAITS on the non-stealing adoption and lands the identity at the real death (the F5 chain)', async () => {
    const host = createMemoryTombstoneHost();
    const name = winTombstoneName('ctx-sat');
    const original = await host.waitAcquire(name);
    let origLost = false;
    void original.lost.then(() => { origLost = true; });
    const pending = resolveBootIdentity(`${BASE}?hub=1&role=satellite&handoff=ctx-sat`, () => host);
    let settled = false;
    void pending.then(() => { settled = true; });
    await tick(); await tick();
    assert.strictEqual(settled, false, 'the boot chain is WAITING while the original lives');
    assert.strictEqual(origLost, false, 'and it never stole');
    original.release();                              // the real death — resolution guaranteed
    const id = await pending;
    assert.notStrictEqual(id, null);
    assert.strictEqual(id.ctxId, 'ctx-sat');
    assert.strictEqual(await host.tryAcquire(name), null, 'the adopted lease really holds');
    id.tombstone.release();
  });

  test('a null adoption (canceled underneath — no producer in S4-3) degrades to fresh root: null, defensively', async () => {
    const stub = {
      tryAcquire: () => Promise.resolve(null),       // held elsewhere
      waitAcquire: () => Promise.resolve(null),      // adoption aborted underneath
    };
    assert.strictEqual(await resolveBootIdentity(`${BASE}?hub=1&role=satellite&handoff=ctx-sat`, () => stub), null);
  });
});
