// src/flux/display/mw-worker-browser.ts — S1b (design §10.5) : l'ENTRÉE BROWSER du worker MW.
// Miroir de src/flux/lang/mw-worker.ts (node) sur le transport Web Worker. Handler self.onmessage
// posé SYNC (avant le dynamic import du cœur), buffer jusqu'au chargement, puis délègue au cœur
// PARTAGÉ mw-core.runTask (le MÊME que node). Buffer = défense contre la classe « premier message
// perdu » (le dynamic import est asynchrone — un 'run' posté avant sa résolution serait sinon
// perdu ; pattern PROUVÉ par flux-compiler-worker). Bundle AUTO-CONTENU (TIER_A_WORKERS, S1d) :
// es2020, graphe SANS binaryen ni node:* — chargé par new Worker(url, { type: 'module' }) depuis
// la flotte browser (mw-fleet-browser), derrière crossOriginIsolated.

import type { RunMsg, DoneMsg } from '../lang/mw-core.ts';

// enveloppe worker (absente sous node --test : self.onmessage n'existe pas)
declare const self: { onmessage: ((e: MessageEvent<RunMsg>) => void) | null;
  postMessage(msg: DoneMsg, transfer?: Transferable[]): void } | undefined;
if (typeof self !== 'undefined' && typeof (self as { postMessage?: unknown }).postMessage === 'function') {
  const S = self as NonNullable<typeof self>;
  const pending: RunMsg[] = [];
  let dispatch: ((msg: RunMsg) => void) | null = null;
  // handler posé IMMÉDIATEMENT (sync) — bufferise jusqu'au chargement du cœur
  S.onmessage = (e) => { const msg = e.data; if (!msg || msg.kind !== 'run') return;
    if (dispatch) dispatch(msg); else pending.push(msg); };
  const drain = () => { for (const msg of pending) dispatch!(msg); pending.length = 0; };
  void import('../lang/mw-core.ts').then((m) => {
    dispatch = (msg) => { const r = m.runTask(msg); S.postMessage(r.msg, r.transfer); };
    drain();
  }).catch(() => {
    // cœur introuvable / instanciation impossible : DÉGRADATION SILENCIEUSE — done{error} (la
    // flotte rejette → le service retombe sur mergé-mono, l'utilisateur ne voit rien) au lieu d'un
    // rejet non-géré ou d'un HANG (buffer jamais drainé). dispatch posé ⇒ les futurs run répondent.
    dispatch = (msg) => S.postMessage({ kind: 'done', batchId: msg.batchId, taskId: msg.taskId,
      error: 'cœur MW indisponible (chargement échoué)' });
    drain();
  });
}
