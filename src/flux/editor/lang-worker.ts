// src/flux/editor/lang-worker.ts — P5 : LE wrapper Worker du service de langage (§10.4).
//
// Jumeau MINCE de flux-compiler-worker.ts, en plus simple : le graphe lang (parse → lower →
// infer) n'a AUCUN top-level await — l'évaluation du module est atomique et la file de
// messages du port n'est délivrée qu'après ; des imports STATIQUES suffisent (pas de
// bufferisation TLA). analyze ne jette jamais (contrat H1) et handleLangRequest ceinture la
// requête : chaque message reçoit exactement une réponse.
//
// Bundle AUTO-CONTENU (build.mjs TIER_A_WORKERS, es2020 — zéro binaryen/node:*) : le graphe
// embarque le parser Lezer, donc le bare specifier `@lezer/lr`, qu'un realm Worker ne peut PAS
// résoudre par importmap — en dev/e2e, serve-sources.mjs le bundle à la volée
// (WORKER_BUNDLE_SOURCES). Éditeur-only ⇒ exclu du precache offline (PRECACHE_EXCLUDED_WORKERS).

import { handleLangRequest } from './lang-worker-impl.ts';
import type { LangRequest, LangResponse } from './lang-worker-impl.ts';
export type { LangRequest, LangResponse, AnalysisRest } from './lang-worker-impl.ts';

// enveloppe worker (absente sous node --test : pas de `self`). Le garde `document` distingue
// un vrai realm worker d'un main-thread jsdom/navigateur où `self` ≡ window (postMessage y
// existe aussi — sans le garde, un import de ce module y accrocherait window.onmessage).
declare const self: { onmessage: ((e: MessageEvent<LangRequest>) => void) | null; postMessage(msg: LangResponse): void } | undefined;
if (typeof self !== 'undefined' && typeof (self as { postMessage?: unknown }).postMessage === 'function' && typeof document === 'undefined') {
  const S = self as NonNullable<typeof self>;
  S.onmessage = (e) => { S.postMessage(handleLangRequest(e.data)); };
}
