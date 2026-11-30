// src/flux/editor/script-store.test.mjs — M-shell : la persistance (KV mémoire + fake-idb).

import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryKV, idbKV, createScriptStore } from './script-store.ts';

/** horloge manuelle injectée */
const clock = (t0 = 1000) => { let t = t0; return { now: () => t, tick: (ms) => { t += ms; } }; };

test('M-shell store — create/list/load/save/rename/remove : cycle complet', async () => {
  const c = clock();
  const s = createScriptStore(memoryKV(), { now: c.now });
  const a = await s.create();
  assert.equal(a.name, 'Script 1');
  assert.equal(a.source, 'plot ema(close, 20)');
  const b = await s.create('Mon RSI', 'plot rsi(close, 14)');
  assert.equal(b.name, 'Mon RSI');
  c.tick(1000);
  await s.save(a.id, 'plot close');
  const list = await s.list();
  assert.deepEqual(list.map((x) => x.id), [a.id, b.id], 'tri par updatedAt desc');
  assert.equal((await s.load(a.id)).source, 'plot close');
  await s.rename(b.id, 'RSI 14');
  assert.equal((await s.load(b.id)).name, 'RSI 14');
  await s.remove(a.id);
  assert.equal(await s.load(a.id), null);
  assert.equal((await s.list()).length, 1);
});

test('M-shell store — create CONCURRENTS : ids distincts, zéro script perdu (R-A)', async () => {
  const s = createScriptStore(memoryKV(), { now: () => 1 });
  const [a, b, c] = await Promise.all([s.create(), s.create(), s.create()]);
  assert.equal(new Set([a.id, b.id, c.id]).size, 3, 'ids tous distincts');
  assert.equal((await s.list()).length, 3, 'aucun écrasement');
});

test('M-shell store — ids UNIQUES même après suppression (compteur persistant)', async () => {
  const s = createScriptStore(memoryKV(), { now: () => 1 });
  const a = await s.create();
  await s.remove(a.id);
  const b = await s.create();
  assert.notEqual(a.id, b.id, 'jamais de réutilisation d’id');
});

test('M-shell store — HISTORIQUE : coalescé < 30 s (une rafale = 1 version), ring ≤ max', async () => {
  const c = clock();
  const s = createScriptStore(memoryKV(), { now: c.now, ringMax: 3, coalesceMs: 30_000 });
  const r = await s.create('x', 'v0');
  c.tick(60_000); await s.save(r.id, 'v1');                  // nouvelle époque : pousse v0
  c.tick(1_000); await s.save(r.id, 'v2');                   // rafale : ring INTOUCHÉ (v0 déjà retenu)
  c.tick(1_000); await s.save(r.id, 'v3');                   // rafale : intouché
  let h = await s.history(r.id);
  assert.deepEqual(h.map((x) => x.source), ['v0'], 'la rafale = UNE version (la pré-rafale)');
  c.tick(60_000); await s.save(r.id, 'v4');                  // nouvelle époque : pousse v3 (fin d’époque)
  c.tick(60_000); await s.save(r.id, 'v5');                  // pousse v4 → ring plein (3)
  c.tick(60_000); await s.save(r.id, 'v6');                  // pousse v5 → v0 éjecté
  h = await s.history(r.id);
  assert.deepEqual(h.map((x) => x.source), ['v5', 'v4', 'v3'], 'ring borné, plus récent d’abord');
});

test('M-shell store — save sans changement = no-op ; save sur id supprimé = no-op ; record corrompu = absent', async () => {
  const kv = memoryKV();
  const s = createScriptStore(kv, { now: () => 1 });
  const r = await s.create('x', 'src');
  await s.save(r.id, 'src');                                 // identique
  assert.deepEqual(await s.history(r.id), [], 'aucune version poussée');
  await s.save('fantome', 'y');                              // jamais un throw
  await kv.put('s:bad', '{pas du json');
  assert.equal(await s.load('bad'), null);
  assert.ok((await s.list()).every((x) => x.id !== 'bad'), 'corrompu exclu du list');
});

test('M-shell store — current/setCurrent persistés ; remove nettoie current', async () => {
  const s = createScriptStore(memoryKV(), { now: () => 1 });
  assert.equal(await s.current(), null);
  const r = await s.create();
  await s.setCurrent(r.id);
  assert.equal(await s.current(), r.id);
  await s.remove(r.id);
  assert.equal(await s.current(), null);
});

test('P3 store — préférences : absentes = null, persistées, écrasables ; KV fautif absorbé', async () => {
  const s = createScriptStore(memoryKV(), { now: () => 1 });
  assert.equal(await s.getPref('formatOnAdd'), null, 'absente = null');
  await s.setPref('formatOnAdd', '1');
  assert.equal(await s.getPref('formatOnAdd'), '1');
  await s.setPref('formatOnAdd', '0');
  assert.equal(await s.getPref('formatOnAdd'), '0');
  // KV fautif : jamais un throw
  const bad = createScriptStore({ get: () => { throw new Error('boom'); }, put: () => { throw new Error('boom'); }, delete: () => {}, list: () => [] }, { now: () => 1 });
  assert.equal(await bad.getPref('x'), null);
  await bad.setPref('x', '1');                               // absorbé
});

test('M-shell store — adaptateur IDB réel (fake-indexeddb) : mêmes lois', async () => {
  const { indexedDB: fakeIDB } = await import('fake-indexeddb');
  const kv = await idbKV(`t-${Math.random().toString(36).slice(2)}`, fakeIDB);
  await kv.put('a:1', 'x');
  await kv.put('a:2', 'y');
  await kv.put('b:1', 'z');
  assert.equal(await kv.get('a:1'), 'x');
  assert.deepEqual(await kv.list('a:'), ['a:1', 'a:2']);
  await kv.delete('a:1');
  assert.equal(await kv.get('a:1'), null);
  // le store complet par-dessus
  const s = createScriptStore(kv, { now: () => 7 });
  const r = await s.create('idb', 'plot close');
  assert.equal((await s.load(r.id)).source, 'plot close');
});

test('P7 store — remove(id) nettoie le pref par-script novice:<id> (jamais d’orphelin)', async () => {
  const store = createScriptStore(memoryKV(), { now: () => 1000 });
  const rec = await store.create();
  await store.setPref(`novice:${rec.id}`, '1');
  assert.equal(await store.getPref(`novice:${rec.id}`), '1');
  await store.remove(rec.id);
  assert.equal(await store.getPref(`novice:${rec.id}`), null, 'pref supprimée avec le script');
});
