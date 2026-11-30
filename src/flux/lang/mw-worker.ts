// src/flux/lang/mw-worker.ts — S1a (design §10.5) : l'ENTRÉE NODE du worker MW (worker_threads,
// parentPort). Wrapper MINCE : filtre les messages 'run', délègue au cœur partagé mw-core.runTask,
// poste le done avec sa liste de transfert. Tout le travail (attach, vues SAB, reset→setParams→run,
// copie bit-exacte, Atomics {claimed, done}) vit dans mw-core.ts — partagé mot pour mot avec
// l'entrée browser (display/mw-worker-browser.ts).
//
// NODE-ONLY par TRANSPORT (worker_threads) — jamais dans le graphe d'import browser : chargé
// exclusivement par new Worker(url) depuis spawnFleet (import dynamique de node:worker_threads).

import { parentPort } from 'node:worker_threads';
import { runTask } from './mw-core.ts';
import type { RunMsg } from './mw-core.ts';

const port = parentPort;
if (!port) throw new Error('mw-worker : hors worker_threads');

port.on('message', (msg: RunMsg) => {
  if (!msg || msg.kind !== 'run') return;
  const { msg: done, transfer } = runTask(msg);
  port.postMessage(done, transfer); // transfer vide sur erreur = équivalent à sans transfert
});
