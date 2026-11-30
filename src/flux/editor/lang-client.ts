// src/flux/editor/lang-client.ts — P5 : le CLIENT main-thread du service de langage.
//
// Machine d'états MINIMALE au plus-un-en-vol : pendant qu'une requête vole, seule la DERNIÈRE
// suivante est retenue (latest-wins — les intermédiaires n'intéressent personne : l'éditeur ne
// veut que l'analyse du doc COURANT ; le worker ne bâtit donc jamais de backlog). Le client
// livre TOUTE réponse bien formée : l'autorité de péremption est UNIQUE et vit dans editor-core
// (myGen ≡ gen) — un client qui trierait aussi serait une seconde vérité.
//
// Vie et mort : 'error'/'messageerror' OU l'échéance (ceinture anti-worker-injoignable —
// analyze ne jette jamais, mais un bundle 404/coincé ne répondra jamais) ⇒ terminate + onDead
// UNE fois ; l'appelant bascule en repli sync DÉFINITIF (patron indicator-engine : le sync est
// toujours présent). Pas de teardown d'inactivité (≠ flux-compiler-worker/binaryen) : ce
// service est sur le chemin CHAUD de la frappe — un respawn coûterait sa latence à chaque
// rafale, et le graphe lang est léger.

import type { LangRequest, AnalysisRest } from './lang-worker-impl.ts';

/** la surface Worker consommée (structurelle : un vrai Worker OU un fake de test). */
export interface LangWorkerLike {
  postMessage(msg: LangRequest): void;
  terminate(): void;
  onmessage: ((e: { data: unknown }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  onmessageerror: ((e: unknown) => void) | null;
}

export interface LangClientOpts {
  makeWorker: () => LangWorkerLike;
  /** livré pour TOUTE réponse bien formée — l'appelant juge la fraîcheur (gen). */
  onResult(gen: number, analysis: AnalysisRest): void;
  /** appelé UNE fois, jamais après dispose() — l'appelant bascule en sync. */
  onDead(reason: string): void;
  /** échéance par requête (défaut 8000 ms — couvre le cold-start fetch+compile du bundle
   * sous charge ; une valeur basse rebasculerait en sync des sessions saines). */
  deadlineMs?: number;
  /** horloge injectable (tests) */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

export interface LangClient {
  request(gen: number, source: string): void;
  alive(): boolean;
  dispose(): void;
}

/** null si le Worker n'est pas constructible (CSP, environnement node/jsdom) —
 * l'appelant reste alors en sync, silencieusement. */
export function createLangClient(opts: LangClientOpts): LangClient | null {
  let w: LangWorkerLike;
  try { w = opts.makeWorker(); } catch { return null; }
  if (!w || typeof w.postMessage !== 'function') return null;

  const deadlineMs = opts.deadlineMs ?? 8000;
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));

  let alive = true;
  let inflight: number | null = null;                        // gen de la requête en vol
  let queued: { gen: number; source: string } | null = null; // latest-wins : la SEULE retenue
  let deadline: unknown = null;

  const disarm = (): void => { if (deadline !== null) { clearTimer(deadline); deadline = null; } };
  const kill = (reason: string, notify: boolean): void => {
    if (!alive) return;
    alive = false;
    disarm();
    inflight = null; queued = null;
    w.onmessage = null; w.onerror = null; w.onmessageerror = null;
    try { w.terminate(); } catch { /* déjà mort */ }
    if (notify) opts.onDead(reason);
  };
  const send = (gen: number, source: string): void => {
    inflight = gen;
    disarm();
    deadline = setTimer(() => { deadline = null; kill('échéance dépassée (worker injoignable ou coincé)', true); }, deadlineMs);
    try { w.postMessage({ gen, source }); } catch { kill('postMessage a jeté', true); }
  };

  w.onmessage = (e) => {
    if (!alive || inflight === null) return;                 // non sollicité → ignoré
    const m = e?.data as { gen?: unknown; analysis?: unknown } | null | undefined;
    // correspondance STRICTE : notre worker répond dans l'ordre, une réponse par requête —
    // un gen ≠ en-vol ou une forme invalide = message étranger/corrompu, ignoré (l'échéance
    // gouverne toujours la vraie requête : un worker qui ne parle que du bruit finit tué).
    if (!m || m.gen !== inflight || !m.analysis || typeof m.analysis !== 'object'
      || typeof (m.analysis as { source?: unknown }).source !== 'string') return;
    disarm();
    inflight = null;
    const next = queued;
    queued = null;
    if (next) send(next.gen, next.source);                   // état SOLDÉ avant la livraison (réentrance sûre)
    opts.onResult(m.gen as number, m.analysis as AnalysisRest);
  };
  w.onerror = () => kill("événement 'error' du worker (bundle introuvable ou crash)", true);
  w.onmessageerror = () => kill('désérialisation impossible (messageerror)', true);

  return {
    request(gen, source) {
      if (!alive) return;
      if (inflight !== null) { queued = { gen, source }; return; }
      send(gen, source);
    },
    alive: () => alive,
    dispose() { kill('dispose', false); },
  };
}
