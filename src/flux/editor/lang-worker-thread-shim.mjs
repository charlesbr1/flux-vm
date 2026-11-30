// src/flux/editor/lang-worker-thread-shim.mjs — P5, TEST-ONLY : le jumeau worker_threads du
// wrapper `self` navigateur (lang-worker.ts). Spawné par lang-worker.test.mjs (LOI-CLONE) pour
// prouver la CLONE STRUCTURÉE sur un vrai franchissement de thread : worker_threads implémente
// le même algorithme HTML que postMessage navigateur — une Analysis qui survit ici survit là.
// Hors du glob `*.test.mjs` (jamais collecté comme test) ; jamais importé par le produit.
// Le strip-types de l'import .ts est hérité : un Worker node hérite d'execArgv par défaut
// (précédent : spawnFleet → mw-worker.ts).
import { parentPort } from 'node:worker_threads';
import { handleLangRequest } from './lang-worker-impl.ts';

parentPort.on('message', (req) => { parentPort.postMessage(handleLangRequest(req)); });
