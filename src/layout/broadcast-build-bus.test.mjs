// src/layout/broadcast-build-bus.test.mjs — l'adaptateur BroadcastChannel → BuildBus :
// câblage announce/onAnnounce, PORTE number-only au fil, désabonnement effectif.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { createBroadcastBuildBus } from './broadcast-build-bus.ts';

/** twin structurel : un canal en mémoire (les posts ne s'auto-livrent pas, comme la plateforme). */
const mkChannel = () => {
  const listeners = new Set();
  return {
    posted: [],
    postMessage(data) { this.posted.push(data); },
    addEventListener(type, l) { if (type === 'message') listeners.add(l); },
    removeEventListener(type, l) { if (type === 'message') listeners.delete(l); },
    deliver(data) { for (const l of [...listeners]) l({ data }); },
  };
};

describe('broadcast-build-bus', () => {
  test('announce poste le buildSeq verbatim sur le canal', () => {
    const ch = mkChannel();
    createBroadcastBuildBus(ch).announce(42);
    assert.deepStrictEqual(ch.posted, [42]);
  });

  test('onAnnounce livre les payloads number, PORTE fermée au reste', () => {
    const ch = mkChannel();
    const seen = [];
    createBroadcastBuildBus(ch).onAnnounce((seq) => seen.push(seq));
    ch.deliver(7);
    ch.deliver('7');                                 // string → refusé au fil
    ch.deliver({ buildSeq: 9 });                     // objet → refusé
    ch.deliver(undefined);                           // ev.data absent → refusé
    ch.deliver(8);
    assert.deepStrictEqual(seen, [7, 8]);
  });

  test('le désabonnement détache le listener du canal (plus aucune livraison)', () => {
    const ch = mkChannel();
    const seen = [];
    const off = createBroadcastBuildBus(ch).onAnnounce((seq) => seen.push(seq));
    ch.deliver(1);
    off();
    ch.deliver(2);
    assert.deepStrictEqual(seen, [1]);
  });
});
