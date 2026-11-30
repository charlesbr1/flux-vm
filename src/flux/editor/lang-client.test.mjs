// src/flux/editor/lang-client.test.mjs — P5 : la machine d'états du client (matrice + fuzz).
// FakeWorker + horloge manuelle : chaque transition est déterministe, zéro thread réel ici
// (la fidélité de clone est la LOI-CLONE de lang-worker.test.mjs — séparation des oracles).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLangClient } from './lang-client.ts';

// ── harnais ──────────────────────────────────────────────────────────────────
const makeClock = () => {
  let now = 0, seq = 0;
  const timers = new Map();
  return {
    set: (fn, ms) => { const id = ++seq; timers.set(id, { at: now + ms, fn }); return id; },
    clear: (id) => { timers.delete(id); },
    advance(ms) {
      now += ms;
      for (const [id, t] of [...timers.entries()].sort((a, b) => a[1].at - b[1].at)) {
        if (t.at <= now) { timers.delete(id); t.fn(); }
      }
    },
    pending: () => timers.size,
  };
};

class FakeWorker {
  posted = []; terminated = false;
  onmessage = null; onerror = null; onmessageerror = null;
  throwOnPost = false;
  postMessage(m) { if (this.throwOnPost) throw new Error('boom'); this.posted.push(m); }
  terminate() { this.terminated = true; }
  reply(m) { this.onmessage?.({ data: m }); }
  fail() { this.onerror?.(new Error('crash')); }
  failDeser() { this.onmessageerror?.(new Error('deser')); }
  okFor(gen) { return { gen, analysis: { source: `s${gen}` } }; }
}

const harness = (opts = {}) => {
  const clock = makeClock();
  const w = new FakeWorker();
  const results = [], deaths = [];
  const client = createLangClient({
    makeWorker: () => w,
    onResult: (gen, analysis) => results.push({ gen, analysis }),
    onDead: (reason) => deaths.push(reason),
    setTimer: clock.set, clearTimer: clock.clear,
    ...opts,
  });
  return { clock, w, results, deaths, client };
};

// ── matrice ──────────────────────────────────────────────────────────────────

test('P5 client — chemin heureux : requête → réponse → livraison, état soldé', () => {
  const { w, results, deaths, client } = harness();
  client.request(1, 'a');
  assert.deepStrictEqual(w.posted, [{ gen: 1, source: 'a' }]);
  w.reply(w.okFor(1));
  assert.equal(results.length, 1);
  assert.equal(results[0].gen, 1);
  assert.equal(results[0].analysis.source, 's1');
  assert.equal(deaths.length, 0);
  assert.ok(client.alive());
  client.request(2, 'b');                                    // l'état est bien redevenu idle
  assert.equal(w.posted.length, 2);
});

test('P5 client — latest-wins : 3 requêtes pendant le vol → seule la DERNIÈRE part ensuite', () => {
  const { w, results, client } = harness();
  client.request(1, 'a');
  client.request(2, 'b');
  client.request(3, 'c');
  assert.equal(w.posted.length, 1, 'une seule en vol');
  w.reply(w.okFor(1));
  assert.deepStrictEqual(w.posted.map((p) => p.gen), [1, 3], 'gen 2 abandonnée à jamais');
  assert.equal(results.length, 1, 'la réponse 1 est LIVRÉE (péremption = affaire de l’appelant)');
  w.reply(w.okFor(3));
  assert.deepStrictEqual(results.map((r) => r.gen), [1, 3]);
});

test('P5 client — échéance : pas de réponse → terminate + onDead UNE fois ; requêtes post-mortem no-op', () => {
  const { clock, w, results, deaths, client } = harness({ deadlineMs: 500 });
  client.request(1, 'a');
  clock.advance(499);
  assert.equal(deaths.length, 0);
  assert.ok(client.alive());
  clock.advance(1);
  assert.equal(deaths.length, 1);
  assert.match(deaths[0], /échéance/);
  assert.ok(w.terminated);
  assert.ok(!client.alive());
  client.request(2, 'b');                                    // post-mortem : silencieux
  assert.equal(w.posted.length, 1);
  assert.equal(results.length, 0);
  clock.advance(10_000);                                     // aucun timer fantôme
  assert.equal(deaths.length, 1, 'onDead jamais rejoué');
});

test('P5 client — réponse à temps : l’échéance est désarmée (pas de mort différée)', () => {
  const { clock, w, deaths, client } = harness({ deadlineMs: 500 });
  client.request(1, 'a');
  clock.advance(400);
  w.reply(w.okFor(1));
  clock.advance(10_000);
  assert.equal(deaths.length, 0);
  assert.equal(clock.pending(), 0, 'zéro timer résiduel');
});

test('P5 client — ré-armement : la requête en file repart avec SA propre échéance', () => {
  const { clock, w, deaths, client } = harness({ deadlineMs: 500 });
  client.request(1, 'a');
  client.request(2, 'b');
  clock.advance(400);
  w.reply(w.okFor(1));                                       // gen 2 part ici, échéance neuve
  assert.deepStrictEqual(w.posted.map((p) => p.gen), [1, 2]);
  clock.advance(499);
  assert.equal(deaths.length, 0, 'la nouvelle échéance court depuis l’envoi de 2');
  clock.advance(1);
  assert.equal(deaths.length, 1, 'gen 2 sans réponse → mort à SON échéance');
});

test("P5 client — 'error' du worker : mort immédiate, file abandonnée, échéance nettoyée", () => {
  const { clock, w, results, deaths, client } = harness();
  client.request(1, 'a');
  client.request(2, 'b');
  w.fail();
  assert.equal(deaths.length, 1);
  assert.match(deaths[0], /error/);
  assert.ok(w.terminated);
  assert.equal(w.posted.length, 1, 'la file (gen 2) n’est jamais envoyée');
  clock.advance(60_000);
  assert.equal(deaths.length, 1, 'l’échéance nettoyée ne double pas la mort');
  assert.equal(results.length, 0);
});

test('P5 client — messageerror : mort (désérialisation impossible)', () => {
  const { w, deaths } = harness();
  w.failDeser();
  assert.equal(deaths.length, 1);
  assert.match(deaths[0], /messageerror|désérialisation/);
  assert.ok(w.terminated);
});

test('P5 client — postMessage qui jette : mort propre (worker déjà GC/terminé)', () => {
  const { w, deaths, client } = harness();
  w.throwOnPost = true;
  client.request(1, 'a');
  assert.equal(deaths.length, 1);
  assert.match(deaths[0], /postMessage/);
});

test('P5 client — bruit ignoré : malformé, gen étranger, non-sollicité — l’échéance reste juge', () => {
  const { clock, w, results, deaths, client } = harness({ deadlineMs: 500 });
  w.reply(w.okFor(9));                                       // non sollicité (rien en vol)
  assert.equal(results.length, 0);
  client.request(1, 'a');
  for (const junk of [null, undefined, {}, { gen: 2, analysis: { source: 'x' } }, { gen: 1 },
    { gen: 1, analysis: null }, { gen: 1, analysis: { source: 5 } }, { gen: '1', analysis: { source: 'x' } }, 'zut']) {
    w.reply(junk);
  }
  assert.equal(results.length, 0, 'aucun bruit livré');
  assert.ok(client.alive(), 'le bruit ne tue pas');
  w.reply(w.okFor(1));                                       // la VRAIE réponse passe toujours
  assert.equal(results.length, 1);
  // variante : un worker qui NE parle QUE du bruit finit tué par l'échéance
  client.request(2, 'b');
  w.reply({ gen: 99, analysis: { source: 'x' } });
  clock.advance(500);
  assert.equal(deaths.length, 1);
});

test('P5 client — dispose : terminate, timers nettoyés, JAMAIS onDead, tout est sourd ensuite', () => {
  const { clock, w, results, deaths, client } = harness();
  client.request(1, 'a');
  client.dispose();
  assert.ok(w.terminated);
  assert.equal(deaths.length, 0, 'teardown délibéré ≠ mort');
  assert.ok(!client.alive());
  w.reply(w.okFor(1));                                       // réponse posthume (handlers déposés)
  assert.equal(results.length, 0);
  clock.advance(60_000);
  assert.equal(deaths.length, 0);
  client.dispose();                                          // idempotent
});

test('P5 client — makeWorker qui jette ou rend un non-worker → null (repli sync à la source)', () => {
  const dead = [];
  assert.equal(createLangClient({ makeWorker: () => { throw new Error('CSP'); }, onResult: () => {}, onDead: (r) => dead.push(r) }), null);
  assert.equal(createLangClient({ makeWorker: () => null, onResult: () => {}, onDead: (r) => dead.push(r) }), null);
  assert.equal(createLangClient({ makeWorker: () => ({}), onResult: () => {}, onDead: (r) => dead.push(r) }), null);
  assert.equal(dead.length, 0, 'null ≠ mort (jamais onDead à la construction)');
});

test('P5 client — gen 0 et gens extrêmes : la correspondance stricte fonctionne aux bornes', () => {
  const { w, results, client } = harness();
  client.request(0, 'a');
  w.reply(w.okFor(0));
  assert.equal(results.length, 1);
  assert.equal(results[0].gen, 0);
  client.request(Number.MAX_SAFE_INTEGER, 'b');
  w.reply(w.okFor(Number.MAX_SAFE_INTEGER));
  assert.equal(results[1].gen, Number.MAX_SAFE_INTEGER);
});

test('P5 client — réentrance : request() depuis onResult voit un état soldé', () => {
  const clock = makeClock();
  const w = new FakeWorker();
  const results = [];
  let client;
  client = createLangClient({
    makeWorker: () => w,
    onResult: (gen) => { results.push(gen); if (gen === 1) client.request(5, 'e'); },
    onDead: () => {},
    setTimer: clock.set, clearTimer: clock.clear,
  });
  client.request(1, 'a');
  w.reply(w.okFor(1));
  assert.deepStrictEqual(w.posted.map((p) => p.gen), [1, 5], 'la requête réentrante part immédiatement (idle au callback)');
  w.reply(w.okFor(5));
  assert.deepStrictEqual(results, [1, 5]);
});

// ── fuzz d'entrelacements (RNG SEMÉ — zéro flaky) ────────────────────────────
// invariants, quel que soit l'ordre {request, reply-ok, reply-bruit, tick, fail} :
//   I1  au plus une requête en vol (posted croît d'au plus 1 entre deux réponses)
//   I2  les gens postés sont strictement croissants (sous-suite des demandés)
//   I3  onDead au plus 1 ; plus aucun post après la mort
//   I4  tout gen livré a été demandé ; les livraisons suivent l'ordre des posts
test('P5 client — fuzz semé (4 graines × 400 pas) : I1..I4 tiennent sous tout entrelacement', () => {
  const mulberry = (a) => () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (const seed of [7, 1234, 987654, 42424242]) {
    const rnd = mulberry(seed);
    const clock = makeClock();
    const w = new FakeWorker();
    const results = [], deaths = [];
    const client = createLangClient({
      makeWorker: () => w,
      onResult: (gen) => results.push(gen),
      onDead: (r) => deaths.push(r),
      deadlineMs: 800,
      setTimer: clock.set, clearTimer: clock.clear,
    });
    let nextGen = 0;
    const requested = new Set();
    let postedBefore = 0;
    for (let step = 0; step < 400; step++) {
      const wasDead = !client.alive();
      const r = rnd();
      if (r < 0.45) { const g = nextGen++; requested.add(g); client.request(g, `s${g}`); }
      else if (r < 0.75) { const last = w.posted[w.posted.length - 1]; if (last) w.reply(w.okFor(last.gen)); }
      else if (r < 0.85) { w.reply({ gen: -5, analysis: { source: 'bruit' } }); }
      else if (r < 0.98) { clock.advance(Math.floor(rnd() * 300)); }
      else { w.fail(); }
      // I3 : plus aucun post après la mort
      if (wasDead) assert.equal(w.posted.length, postedBefore, `seed ${seed} pas ${step} : post post-mortem`);
      postedBefore = w.posted.length;
      // I1 DIRECT (R-B NIT) : au plus une requête en vol — chaque livraison solde exactement
      // un vol ; un vol abandonné (mort, bruit non soldé) n'autorise JAMAIS un 2e envoi
      assert.ok(w.posted.length - results.length <= 1, `seed ${seed} pas ${step} : ${w.posted.length} posts / ${results.length} livrées`);
    }
    // I2 : gens postés strictement croissants et tous demandés
    for (let i = 1; i < w.posted.length; i++) assert.ok(w.posted[i].gen > w.posted[i - 1].gen, `seed ${seed} : posts croissants`);
    for (const p of w.posted) assert.ok(requested.has(p.gen), `seed ${seed} : post ${p.gen} demandé`);
    // I3
    assert.ok(deaths.length <= 1, `seed ${seed} : onDead ≤ 1`);
    // I4 : livraisons ⊆ posts, dans l'ordre
    const postedGens = w.posted.map((p) => p.gen);
    let cursor = -1;
    for (const g of results) {
      const at = postedGens.indexOf(g, cursor + 1);
      assert.ok(at > cursor, `seed ${seed} : livraison ${g} suit l'ordre des posts`);
      cursor = at;
    }
  }
});
