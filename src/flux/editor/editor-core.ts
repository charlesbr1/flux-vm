// src/flux/editor/editor-core.ts — l'ASSEMBLAGE CM6 de l'éditeur Flux (M-shell).
//
// Un seul endroit compose les extensions : langage M1 (syntaxe/indent/fold) + overlay
// sémantique H3 + complétion/signature H2 + hover/lint/inlays M-ide + basics CM6 (numéros,
// historique, brackets, recherche). Le cœur = la FAÇADE D'ANALYSE (D3) : un listener de
// doc débouncé (~120 ms idle, generation-checked) fait tourner analyze() puis pousse le
// résultat à TOUS les consommateurs via `getAnalysis` + pousse setDiagnostics DIRECT
// (producteur unique lintDiagnostics, P7) et le rebuild des inlays. L'hôte Worker (P5)
// remplace LA FAÇADE, pas l'API.

import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection, rectangularSelection } from '@codemirror/view';
import { EditorState, Compartment } from '@codemirror/state';
import type { Extension } from '@codemirror/state';
import { history, defaultKeymap, historyKeymap, indentWithTab, isolateHistory } from '@codemirror/commands';
import { indentOnInput, bracketMatching, foldGutter } from '@codemirror/language';
import { closeBrackets, closeBracketsKeymap, autocompletion, completionKeymap, completionStatus } from '@codemirror/autocomplete';
import { lintGutter, lintKeymap, setDiagnostics } from '@codemirror/lint';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { fluxLanguageSupport } from './flux-language.ts';
import { fluxSemanticTokens } from './semantic-tokens.ts';
import { fluxCompletionSource } from './completions.ts';
import { fluxSignatureHelp } from './signature-help.ts';
import { fluxHover, fluxLinter, fluxInlays, lintDiagnostics } from './ide-extensions.ts';
import { analyze } from './lang-service.ts';
import type { Analysis } from './lang-service.ts';
import { formatFlux } from './formatter.ts';
import { createLangClient } from './lang-client.ts';
import type { LangClient, LangWorkerLike } from './lang-client.ts';
import { rehydrateAnalysis } from './lang-worker-impl.ts';

export interface FluxEditorCore {
  view: EditorView;
  /** la DERNIÈRE analyse (fraîche ssi source ≡ doc) — la source de vérité des plugins. */
  getAnalysis(): Analysis | null;
  /** remplace tout le doc. `isolate` (P12) = frontière de groupe d'undo AVANT le changement :
   * la révélation d'une solution devient sa PROPRE étape d'undo (un seul undo la défait,
   * quel que soit le regroupement temporel avec les frappes précédentes). */
  setSource(source: string, isolate?: boolean): void;
  getSource(): string;
  /** bascule l'affichage des inlays de kind (§10.1, toggleable). */
  setInlays(on: boolean): void;
  /** re-pose les inlays SANS nouvelle analyse (P2 : la sonde a bougé — valeurs fraîches). */
  refreshInlays(): void;
  /** P3 : formate le doc (canonique, diff MINIMAL — le curseur survit) ; false si no-op. */
  format(): boolean;
  /** P7 : re-pousse lint+inlays SANS nouvelle analyse (la politique d'affichage a changé —
   * flip novice, toggle). Même machinerie gardée que la publication (complétion-pending). */
  relint(): void;
  /** notifié à CHAQUE analyse fraîche (le shell branche preview + autosave + chip). */
  onAnalysis(cb: (a: Analysis) => void): () => void;
  /** P5 : où tourne l'analyse — 'worker' tant que le service hors-thread vit, 'sync' sinon
   * (repli définitif après une mort, ou environnement sans Worker). */
  langMode(): 'worker' | 'sync';
  /** P6 : bascule worker ↔ sync (action palette). Rend le mode RÉSULTANT — demander 'worker'
   * sans Worker constructible reste 'sync'. Re-analyse immédiate dans les deux sens (SANS
   * PERTE : couper un worker en vol perdrait sa réponse sinon ; monter un worker le chauffe). */
  setLangWorker(on: boolean): 'worker' | 'sync';
  dispose(): void;
}

export function createFluxEditorCore(parent: HTMLElement, opts: {
  initialSource?: string;
  analyzeDelayMs?: number;
  /** P2 : valeurs sondées (name → formaté) — lues à chaque build d'inlays + à l'ouverture du hover. */
  getAmbient?: () => ReadonlyMap<string, string> | null;
  /** P7 : les warnings sont-ils AFFICHÉS ? (registre novice — la politique vit chez le shell,
   * lue à chaque passe de lint ; les erreurs passent toujours). */
  warningsVisible?: () => boolean;
  /** P5 : fabrique du Worker de langage — undefined = auto (Worker global s'il existe),
   * null = sync forcé, fonction = injectée (tests). */
  makeLangWorker?: (() => LangWorkerLike) | null;
  /** horloge injectable (tests) */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
} = {}): FluxEditorCore {
  const delay = opts.analyzeDelayMs ?? 120;
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));

  // ★ e2e : initialisée SYNCHRONEMENT — en frappe continue, chaque touche repousse le debounce
  // (gen++) et l'analyse initiale n'aurait JAMAIS tourné ⇒ la complétion recevait null à chaque
  // requête (aucun popup). analyze est sync et bon marché (H1) ; la staleness est déjà gérée
  // (lookups par nom + gates source-fraîche).
  let analysis: Analysis | null = analyze(opts.initialSource ?? '');
  let gen = 0;
  let timer: unknown = null;
  let inlayKick: unknown = null;                             // defer refreshInlays (P2) pendant une complétion en vol
  let relintKick: unknown = null;                            // defer relint (P7) pendant une complétion en vol
  const listeners = new Set<(a: Analysis) => void>();
  const getAnalysis = (): Analysis | null => analysis;

  const inlays = fluxInlays(getAnalysis, opts.getAmbient);
  let inlaysOn = true;

  // ★ e2e : une requête de complétion EN VOL (activateOnTyping ≈ 100 ms) est TUÉE par un
  // dispatch concurrent — en frappe continue, le popup de « close. » ne s'ouvrait jamais
  // (l'analyse débounce 120 ms atterrissait pile dessus). Le push lint/inlays ATTEND que la
  // complétion ne soit plus `pending` ; l'analyse elle-même reste immédiate (la requête en
  // vol lit getAnalysis() FRAIS — c'est le but).
  // P7 : la poussée lint est DIRECTE (setDiagnostics sync) — forceLinting exécutait le run
  // PENDING en avance avec la politique du moment et son dispatch ASYNC écrasait toute
  // poussée postérieure de la même tick (le flip novice posait [warning], la microtask du
  // run forcé re-posait [] pré-flip). Producteur unique = lintDiagnostics ; la passe
  // changement-de-doc du plugin linter() reste (délai 150 > debounce 120) et re-produit
  // la MÊME liste — idempotent.
  const pushLint = (view: EditorView): void => {
    const a = analysis;
    if (!a || a.source !== view.state.doc.toString()) return; // jamais des spans périmés
    view.dispatch(setDiagnostics(view.state, lintDiagnostics(a, opts.warningsVisible?.() ?? true)));
  };
  const pushToView = (view: EditorView, myGen: number): void => {
    if (myGen !== gen) return;
    if (completionStatus(view.state) === 'pending') { setTimer(() => pushToView(view, myGen), 60); return; }
    pushLint(view);                                          // le lint re-lit l'analyse fraîche
    if (inlaysOn) inlays.build(view);                        // widgets ⟦kind⟧ (dispatch hors update)
  };
  const publish = (view: EditorView, myGen: number, a: Analysis): void => {
    analysis = a;
    pushToView(view, myGen);
    for (const cb of listeners) { try { cb(a); } catch { /* listener fautif */ } }
  };
  const runAnalysis = (view: EditorView, myGen: number): void => {
    if (myGen !== gen) return;
    const source = view.state.doc.toString();
    if (client) { client.request(myGen, source); return; }   // P5 : hors-thread — la réponse repasse par onResult
    publish(view, myGen, analyze(source));                   // sync (H1) — jamais un throw
  };
  const schedule = (view: EditorView): void => {
    gen++;
    const myGen = gen;
    if (timer !== null) clearTimer(timer);
    timer = setTimer(() => { timer = null; runAnalysis(view, myGen); }, delay);
  };

  const docListener = EditorView.updateListener.of((u) => { if (u.docChanged) schedule(u.view); });

  // P3 : formatage canonique en place — DIFF MINIMAL (préfixe/suffixe communs trimmés) : UNE
  // transaction (1 undo), et le curseur HORS du span réécrit survit tel quel. Un curseur À
  // L'INTÉRIEUR du span est mappé à sa frontière (limite assumée du mono-hunk — le cas
  // dominant « formater après avoir tapé » a le curseur en fin, hors span).
  const format = (): boolean => {
    const src = view.state.doc.toString();
    const out = formatFlux(src);
    if (out === src) return false;
    let a = 0;
    while (a < src.length && a < out.length && src[a] === out[a]) a++;
    let b = src.length, d = out.length;
    while (b > a && d > a && src[b - 1] === out[d - 1]) { b--; d--; }
    view.dispatch({ changes: { from: a, to: b, insert: out.slice(a, d) }, userEvent: 'format' });
    return true;
  };

  const extensions: Extension = [
    lineNumbers(), foldGutter(), lintGutter(),
    history(), drawSelection(), rectangularSelection(), highlightActiveLine(), highlightSelectionMatches(),
    indentOnInput(), bracketMatching(), closeBrackets(),
    fluxLanguageSupport(),
    fluxSemanticTokens(getAnalysis),
    autocompletion({ override: [fluxCompletionSource(getAnalysis)] }),
    fluxSignatureHelp(getAnalysis),
    fluxHover(getAnalysis, opts.getAmbient),
    fluxLinter(getAnalysis, opts.warningsVisible),
    inlays.extension,
    docListener,
    keymap.of([
      { key: 'Mod-Shift-f', run: () => { format(); return true; } },   // P3 : formater (avant defaultKeymap)
      ...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...completionKeymap, ...lintKeymap, ...searchKeymap, indentWithTab,
    ]),
    EditorView.theme({}, { dark: true }),                    // palette : chart.css (tokens du site)
  ];

  const view = new EditorView({ state: EditorState.create({ doc: opts.initialSource ?? '', extensions }), parent });

  // P5 : le service de langage HORS main-thread (§10.4). La façade D3 est LE point de swap —
  // l'API getAnalysis ne change pas, les consommateurs sont staleness-tolérants (gates
  // source ≡ doc). L'analyse INITIALE (plus haut) reste SYNC — e2e-porteuse. Spawn EAGER :
  // le cold-start du bundle s'absorbe pendant que l'utilisateur lit, pas à la 1re frappe.
  // Mort du worker (bundle 404, échéance, error) → repli sync DÉFINITIF, SANS PERTE : on
  // re-analyse immédiatement le doc courant (republication idempotente au pire).
  const makeWorker = opts.makeLangWorker !== undefined ? opts.makeLangWorker
    : (typeof Worker === 'undefined' ? null
      : () => new Worker(new URL('./lang-worker.ts', import.meta.url), { type: 'module' }) as unknown as LangWorkerLike);
  const buildClient = (): LangClient | null => makeWorker === null ? null : createLangClient({
    makeWorker,
    onResult: (myGen, rest) => {
      if (myGen !== gen) return;                             // génération croisée : réponse périmée, jetée
      publish(view, myGen, rehydrateAnalysis(rest));
    },
    onDead: () => {
      client = null;                                         // langMode() lit 'sync' dès ici
      gen++;
      runAnalysis(view, gen);
    },
    setTimer, clearTimer,
  });
  let client: LangClient | null = buildClient();

  // analyse INITIALE (pas de docChanged au boot)
  schedule(view);

  return {
    view,
    getAnalysis,
    getSource: () => view.state.doc.toString(),
    setSource(source, isolate = false) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: source },
        ...(isolate ? { annotations: isolateHistory.of('before') } : {}),
      });
    },
    setInlays(on) {
      inlaysOn = on;
      view.dispatch({ effects: inlays.compartment.reconfigure(on ? inlays.field : []) }); // le FIELD brut, jamais `extension` (auto-imbrication)
      if (on) inlays.build(view);
    },
    refreshInlays() {
      // MÊME garde que pushToView (leçon v1) : un dispatch pendant une requête de complétion
      // EN VOL la tue (Enter n'accepte plus) — et la sonde P2 notifie EN CONTINU (crosshair).
      if (!inlaysOn || inlayKick !== null) return;
      if (completionStatus(view.state) !== 'pending') { inlays.build(view); return; }
      const retry = (): void => {
        inlayKick = null;
        if (!inlaysOn) return;
        if (completionStatus(view.state) === 'pending') { inlayKick = setTimer(retry, 60); return; }
        inlays.build(view);
      };
      inlayKick = setTimer(retry, 60);
    },
    format,
    // P7 : changement de POLITIQUE d'affichage sans édition (flip novice, toggle) — pousse
    // setDiagnostics via pushLint (producteur unique), defer si complétion en vol (classe
    // tueur-de-requête) ; pushLint garde la fraîcheur au moment du dispatch.
    relint() {
      const push = (): void => {
        relintKick = null;
        if (completionStatus(view.state) === 'pending') { relintKick = setTimer(push, 60); return; }
        pushLint(view);
      };
      if (relintKick !== null) clearTimer(relintKick);
      relintKick = null;
      push();
    },
    onAnalysis(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    langMode: () => (client ? 'worker' : 'sync'),
    setLangWorker(on) {
      if (on !== (client !== null)) {
        if (client) { client.dispose(); client = null; }     // OFF : tue aussi une réponse en vol…
        else client = buildClient();                         // ON : peut rester null (pas de Worker)
        gen++;
        runAnalysis(view, gen);                              // …d'où la re-analyse immédiate (sans perte)
      }
      return client ? 'worker' : 'sync';
    },
    dispose() {
      gen++;
      if (timer !== null) { clearTimer(timer); timer = null; }
      if (inlayKick !== null) { clearTimer(inlayKick); inlayKick = null; }
      if (relintKick !== null) { clearTimer(relintKick); relintKick = null; }
      if (client) { client.dispose(); client = null; }
      listeners.clear();
      view.destroy();
    },
  };
}
