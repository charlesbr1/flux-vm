// src/flux/editor/store-multitab.test.mjs — P10 : verrous d'écriture + BroadcastChannel.
// FakeLocks = file FIFO par nom (miroir navigator.locks exclusif) ; FakeHub = canaux
// partagés qui ne se reçoivent JAMAIS eux-mêmes (miroir spec BroadcastChannel). Le kv
// INSTRUMENTÉ journalise l'ordre des opérations — l'oracle de sérialisation est l'absence
// d'ENTRELACEMENT, et son contrôle (sans locks, l'entrelacement EXISTE) prouve qu'il mord.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createScriptStore, memoryKV } from './script-store.ts';

// ── fakes ───────────────────────────────────────────────────────────────────
const makeLocks = () => {
  const queues = new Map();
  const log = [];
  return {
    log,
    request(name, _opts, cb) {
      const prev = queues.get(name) ?? Promise.resolve();
      const run = prev.then(async () => { log.push('acquire'); try { return await cb(); } finally { log.push('release'); } });
      queues.set(name, run.catch(() => undefined));
      return run;
    },
  };
};
const makeHub = () => {
  const channels = new Set();
  return {
    channel() {
      const ch = {
        onmessage: null,
        postMessage(msg) {
          for (const other of channels) if (other !== ch) other.onmessage?.({ data: msg });
        },
        close() { channels.delete(ch); },
      };
      channels.add(ch);
      return ch;
    },
  };
};
/** kv instrumenté : journalise chaque op taguée + cède DEUX microtasks par op — sans verrou,
 * deux écritures composites concurrentes s'ENTRELACENT de façon déterministe. */
const taggedKV = (log) => {
  const base = memoryKV();
  const yield2 = async () => { await Promise.resolve(); await Promise.resolve(); };
  let tag = '';
  return {
    setTag: (t) => { tag = t; },
    kv: {
      async get(k) { log.push(`${tag}get:${k}`); await yield2(); return base.get(k); },
      async put(k, v) { log.push(`${tag}put:${k}`); await yield2(); return base.put(k, v); },
      async delete(k) { log.push(`${tag}del:${k}`); await yield2(); return base.delete(k); },
      async list(p) { return base.list(p); },
    },
  };
};

const pair = (opts = {}) => {
  const kv = memoryKV();
  const locks = makeLocks();
  const hub = makeHub();
  const A = createScriptStore(kv, { now: () => 1000, locks, channel: hub.channel(), ...opts });
  const B = createScriptStore(kv, { now: () => 2000, locks, channel: hub.channel(), ...opts });
  return { kv, locks, hub, A, B };
};

// ── verrous : sérialisation prouvée + contrôle non-vacueux ──────────────────

test('P10 locks — deux CREATE concurrents cross-onglets : ids DISTINCTS, zéro entrelacement d’ops', async () => {
  const log = [];
  const t = taggedKV(log);
  const locks = makeLocks();
  const A = createScriptStore(t.kv, { now: () => 1, locks, channel: null });
  const B = createScriptStore(t.kv, { now: () => 2, locks, channel: null });
  // même tick — sans verrou inter-stores, les deux liraient le même meta:seq
  t.setTag('');
  const [ra, rb] = await Promise.all([A.create('a'), B.create('b')]);
  assert.notEqual(ra.id, rb.id, 'jamais de collision d’id cross-onglets');
  assert.deepStrictEqual([ra.id, rb.id].sort(), ['fx1', 'fx2']);
  // zéro entrelacement : entre chaque acquire/release, AUCUNE op d'un autre cycle
  const cycles = locks.log.join(',');
  assert.match(cycles, /^acquire,release,acquire,release$/, `cycles propres (${cycles})`);
});

test('P10 locks — CONTRÔLE : sans verrou inter-onglets, les créations concurrentes COLLISIONNENT (l’oracle mord)', async () => {
  const kv = memoryKV();
  // locks: null = repli mono-onglet ; les DEUX stores croient être seuls → même seq lu
  const A = createScriptStore(kv, { now: () => 1, locks: null, channel: null });
  const B = createScriptStore(kv, { now: () => 2, locks: null, channel: null });
  const [ra, rb] = await Promise.all([A.create('a'), B.create('b')]);
  assert.equal(ra.id, rb.id, 'PRÉCONDITION du test précédent : sans locks, la collision existe');
});

test('P10 locks — save/rename/remove/setCurrent/setPref passent TOUS sous le verrou', async () => {
  const locks = makeLocks();
  const kv = memoryKV();
  const S = createScriptStore(kv, { now: () => 1, locks, channel: null });
  const rec = await S.create();
  const before = locks.log.length;
  await S.save(rec.id, 'plot close');
  await S.rename(rec.id, 'n');
  await S.setCurrent(rec.id);
  await S.setPref('k', 'v');
  await S.remove(rec.id);
  assert.equal(locks.log.filter((x) => x === 'acquire').length - before / 2, 5, 'cinq acquisitions de plus');
});

// ── broadcast : annonces exactes, jamais d'écho, hygiène ────────────────────

test('P10 canal — chaque écriture RÉELLE annonce {changed, id} aux AUTRES onglets seulement', async () => {
  const { A, B } = pair();
  const got = [];
  B.onRemote((m) => got.push(m));
  const gotA = [];
  A.onRemote((m) => gotA.push(m));
  const rec = await A.create('x');
  await A.save(rec.id, 'plot close');
  await A.rename(rec.id, 'y');
  await A.remove(rec.id);
  assert.deepStrictEqual(got, [
    { type: 'changed', id: rec.id },
    { type: 'changed', id: rec.id },
    { type: 'changed', id: rec.id },
    { type: 'changed', id: rec.id },
  ], 'create+save+rename+remove annoncés à B');
  assert.deepStrictEqual(gotA, [], 'A ne reçoit JAMAIS ses propres messages');
});

test('P10 canal — les NO-OP n’annoncent pas : save identique, save sur id absent, rename absent', async () => {
  const { A, B } = pair();
  const got = [];
  B.onRemote((m) => got.push(m));
  const rec = await A.create('x');
  await A.save(rec.id, rec.source);                          // source identique
  await A.save('fx999', 'plot close');                       // id absent
  await A.rename('fx999', 'z');                              // id absent
  assert.deepStrictEqual(got, [{ type: 'changed', id: rec.id }], 'seul le create a annoncé');
});

test('P10 canal — setCurrent/setPref : verrouillés mais JAMAIS annoncés (session par onglet)', async () => {
  const { A, B } = pair();
  const got = [];
  B.onRemote((m) => got.push(m));
  const rec = await A.create('x');
  got.length = 0;
  await A.setCurrent(rec.id);
  await A.setPref('noviceShowAll', '1');
  assert.deepStrictEqual(got, [], 'aucune annonce');
});

test('P10 canal — désabonnement, dispose (canal fermé : plus de réception, post sans throw), malformés ignorés', async () => {
  const { A, B, hub } = pair();
  const got = [];
  const un = B.onRemote((m) => got.push(m));
  const rec = await A.create('x');
  assert.equal(got.length, 1);
  un();
  await A.save(rec.id, 'plot close');
  assert.equal(got.length, 1, 'désabonné : plus rien');
  const again = [];
  B.onRemote((m) => again.push(m));
  B.dispose();                                               // ferme le canal de B
  await A.rename(rec.id, 'w');
  assert.equal(again.length, 0, 'canal fermé : plus de réception');
  await assert.doesNotReject(() => A.remove(rec.id), 'A poste vers un hub sans B : jamais un throw');
  // messages malformés injectés directement : ignorés sans throw
  const raw = hub.channel();
  const C = createScriptStore(memoryKV(), { now: () => 1, locks: null, channel: hub.channel() });
  const gotC = [];
  C.onRemote((m) => gotC.push(m));
  for (const junk of [null, 42, 'zut', { type: 'autre' }, { type: 'changed' }, { type: 'changed', id: 7 }]) raw.postMessage(junk);
  raw.postMessage({ type: 'changed', id: null });
  assert.deepStrictEqual(gotC, [{ type: 'changed', id: null }], 'seul le message bien formé passe (id null admis)');
});

test('P10 repli — sans locks NI canal (node/vieux navigateurs) : tout marche en mono-onglet', async () => {
  const S = createScriptStore(memoryKV(), { now: () => 1, locks: null, channel: null });
  const rec = await S.create('seul');
  await S.save(rec.id, 'plot close');
  assert.equal((await S.load(rec.id)).source, 'plot close');
  const un = S.onRemote(() => { throw new Error('jamais'); });
  un();
  S.dispose();                                               // sans canal : no-op sûr
});
