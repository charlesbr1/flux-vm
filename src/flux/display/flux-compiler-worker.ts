// src/flux/display/flux-compiler-worker.ts — P2 étape 6/8 : LE wrapper Worker de compilation Flux.
//
// DESIGN-flux-wasm-runtime §1.2 : compiler+valider sont ATOMIQUES dans le worker (la gate I7
// embarquée dans compileDagWasm — jamais d'octets divergents expédiés). Ce fichier est le
// WRAPPER : il pose `self.onmessage` SYNCHRONEMENT (avant tout import lourd), bufferise les
// messages, puis charge l'impl (binaryen) en DYNAMIC IMPORT. Sans ça, le top-level await de
// binaryen suspendrait le module worker et un message posté pendant le TLA serait PERDU
// (handler enregistré trop tard) — le worker semblerait « ne jamais répondre » (étape 8).
//
// Bundle AUTO-CONTENU (TIER_A_WORKERS_BROWSER) : pass esbuild dédié (esnext + node:* external —
// la branche node de binaryen est morte en navigateur) ; lazy-fetché à l'intent éditeur, JAMAIS
// sur le chemin chart, exclu du precache offline. handleCompile + les types vivent dans
// flux-compile-impl.ts (importable en node — les tests l'appellent direct).

export type { FluxCompileRequest, FluxCompileResponse } from './flux-compile-impl.ts';
import type { FluxCompileRequest, FluxCompileResponse } from './flux-compile-impl.ts';

// enveloppe worker (absente sous node --test : self.onmessage n'existe pas)
declare const self: { onmessage: ((e: MessageEvent<FluxCompileRequest>) => void) | null; postMessage(msg: FluxCompileResponse, transfer?: Transferable[]): void } | undefined;
if (typeof self !== 'undefined' && typeof (self as { postMessage?: unknown }).postMessage === 'function') {
  const S = self as NonNullable<typeof self>;
  const pending: FluxCompileRequest[] = [];
  let compile: ((req: FluxCompileRequest) => FluxCompileResponse) | null = null;
  const respond = (req: FluxCompileRequest) => {
    const res = compile!(req);
    // liste de transfert : le module unique (single/set) OU les octets de CHAQUE tâche
    // du mode partitionné (S1e) — toujours zero-copy vers le main
    if (res.ok) S.postMessage(res, 'tasks' in res ? res.tasks.map((t) => t.bytes) : [res.bytes]);
    else S.postMessage(res);
  };
  // handler posé IMMÉDIATEMENT (sync, avant le TLA binaryen) — bufferise jusqu'à ce que
  // l'impl soit chargée, sinon les messages arrivés pendant le chargement seraient perdus
  S.onmessage = (e) => { if (compile) respond(e.data); else pending.push(e.data); };
  // charge l'impl (et binaryen, via son top-level await) APRÈS — puis draine le buffer
  const drain = () => { for (const req of pending) respond(req); pending.length = 0; };
  void import('./flux-compile-impl.ts').then((m) => {
    compile = m.handleCompile;
    drain();
  }).catch(() => {
    // impl/binaryen introuvable (dev-serveur sans bundle : @lezer/binaryen non mappés dans le
    // realm worker) ou instanciation impossible : DÉGRADATION SILENCIEUSE — on répond
    // TRANSITOIRE (re-kickable, l'interpréteur sert) au lieu (a) d'un rejet NON-GÉRÉ [régresse
    // le contrat 0-console-error du panneau] ou (b) d'un HANG [buffer jamais drainé ⇒ promesses
    // service pending éternelles]. compile posé ⇒ les messages futurs répondent aussi.
    compile = (req) => ({ reqId: (req && typeof req === 'object' && typeof req.reqId === 'number') ? req.reqId : 0, ok: false, error: 'compilateur indisponible (chargement échoué)', transient: true });
    drain();
  });
}
