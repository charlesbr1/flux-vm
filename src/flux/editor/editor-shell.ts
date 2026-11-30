// src/flux/editor/editor-shell.ts — le DOCK de l'éditeur Flux (M-shell, D8 / §10.3-10.4).
//
// Un dock BAS NON-MODAL sur la page chart (précédent Pine — le chart reste LE scrubber
// §10.2.1) : poignée de redimension (pointer → --fxe-dock-h), maximize, Échap ferme,
// region ARIA, clavier-first. Gestionnaire de scripts §10.3 : <select> + nouveau/renommer/
// supprimer/exporter/importer, autosave débouncé (400 ms) vers le ScriptStore (IDB,
// dégradé mémoire), historique coalescé côté store. Le chip d'état + « Ajouter au chart »
// = le PreviewController H4 branché au BRIDGE RÉEL (service flux + ChartPage — le chemin
// du panel remplacé, wasm-upgrade I7 invisible). Remplace flux-panel.ts (même entrée
// toolbar, surface §10) — window.FluxEditor.{open,close}.

import { createFluxEditorCore } from './editor-core.ts';
import type { FluxEditorCore } from './editor-core.ts';
import { createPreviewController } from './preview.ts';
import type { PreviewBridge, PreviewController, InputParam } from './preview.ts';
import { createParamsOverlay } from './params-overlay.ts';
import type { ParamsOverlay } from './params-overlay.ts';
import { createProbeController, createProbeStrip } from './probe.ts';
import type { ProbeBridge, ProbeController } from './probe.ts';
import { createScriptStore, idbKV, memoryKV } from './script-store.ts';
import type { ScriptRecord, ScriptStore } from './script-store.ts';
import { createPalette } from './palette.ts';
import type { Palette, PaletteAction } from './palette.ts';
import { createTokenBar } from './token-bar.ts';
import type { TokenBar } from './token-bar.ts';
import { completionsAt } from './completions.ts';
import { signatureAt } from './signature-help.ts';
import { EditorView } from '@codemirror/view';
import { StateEffect } from '@codemirror/state';
import { LESSONS, judgeLesson } from './lessons.ts';
import { lessonFigure } from './lesson-figures.ts';
import type { Lesson, LessonState } from './lessons.ts';
import { wordAt, hoverDataAt, renderHover } from './ide-extensions.ts';
import { BUILTIN_DOCS, NAMESPACE_DOCS, HOST_REF_DOCS, KEYWORD_DOCS } from './doc-data.ts';
import type { DocRecord } from './doc-data.ts';
import { createFluxService, } from '../display/flux-service.ts';
import type { FluxService } from '../display/flux-service.ts';
import { wireFluxToChart, chartRepaintOf, windowAssetSource } from '../display/flux-chart-wiring.ts';
import { getIndicators } from '../../chart/indicators-registry.ts';
import { mountFluxSceneOverlay } from '../display/scene-mount.ts';
import type { FluxSceneMount } from '../display/scene-mount.ts';
import type { SceneRunHook } from '../display/indicator.ts';

// ── surface chart minimale (le contrat du panel, élargi P1 : cfg + updateInstance) ──
interface ChartHost {
  addInstance(type: string, cfg?: Record<string, unknown>): string;
  removeInstance?(key: string): void;
  updateInstance?(key: string, patch: Record<string, unknown>): void;
  invalidate?(): void;
  resize?(): void;
}

/** la part du def registre que lisent l'overlay P1 (defaults/params posés par indicator.ts,
 * fluxMeta.inputIds ↔ clés `'k'+id`, spans = les nœuds DAG) et la sonde P2 (seriesNames) —
 * ceintures partout. */
interface FluxRegDef {
  defaults?: Record<string, number>;
  params?: Record<string, { min: number; max: number; step: number }>;
  fluxMeta?: {
    inputIds: number[]; sinkIdx?: number; seriesNames?: string[];
    dag: { nodes: Array<{ from: number; to: number } | undefined>; sinks?: Array<{ from: number; to: number } | undefined> };
  };
}

/** le bridge RÉEL : service flux (register) + ChartPage (instances) + lectures sonde P2.
 * Fabriqué paresseusement à la 1re preview — binaryen ne se charge JAMAIS au boot du chart
 * (contrat panel). `onSceneRun` = le hook overlay scène P3-T3.c (porté du panel remplacé).
 * Exportée pour le test (délégation PURE — r8 A-2 : « contrat compile-time TS » était un
 * gardien RÉFUTÉ, casser les deux délégations passait tsc ET la suite ; le test de
 * délégation + 2 mutants GUARB-fwd-* sont les gardiens réels). */
export function realBridge(getChart: () => ChartHost | undefined, ensureService: () => FluxService, onSceneRun: SceneRunHook): PreviewBridge & ProbeBridge {
  return {
    register(source, id) {
      const reg = getIndicators()?.INDICATOR_REGISTRY;
      if (!reg) return { ok: false, diagnostics: [{ code: 'ErrHost', severity: 'error', message: 'chart indisponible (indicateurs non chargés)', from: 0, to: 0 }] };
      return ensureService().register(reg, source, { id, onSceneRun });
    },
    // item #2/B — la 5ᵉ ligne du panneau (fait de gate I7). Les deux appels n'arrivent
    // qu'APRÈS un register ok (byteLine est gardée par status==='ok' ; l'abonnement du
    // contrôleur est paresseux au 1er ok) ⇒ ensureService() rend l'instance mémoïsée,
    // le contrat « rien ne se charge au boot » tient.
    gateFact(id) { return ensureService().gateFactOf(id); },
    onCompileSettled(cb) { return ensureService().onCompileSettled(cb); },
    addInstance(type, cfg) {
      const chart = getChart();
      if (!chart) throw new Error('ChartPage absent');
      return chart.addInstance(type, cfg);
    },
    removeInstance(key) { getChart()?.removeInstance?.(key); },
    updateInstance(key, patch) { getChart()?.updateInstance?.(key, patch); },
    inputParamsOf(type) {
      // knobs = le def REGISTRE (bornes moteur EFFECTIVES — implicitLenHi, step entier/flottant)
      // + spans source des nœuds DAG (le join éditeur par span). Entrée incohérente = ignorée.
      const def = (getIndicators()?.INDICATOR_REGISTRY as Record<string, FluxRegDef | undefined> | undefined)?.[type];
      const meta = def?.fluxMeta;
      if (!def || !meta || !Array.isArray(meta.inputIds)) return null;
      const out: InputParam[] = [];
      for (const id of meta.inputIds) {
        const key = 'k' + id;
        const p = def.params?.[key];
        const d = def.defaults?.[key];
        const node = meta.dag?.nodes?.[id];
        if (!p || typeof d !== 'number' || !node) continue;
        out.push({ key, def: d, min: p.min, max: p.max, step: p.step, from: node.from, to: node.to });
      }
      return out;
    },
    invalidate() {
      // invalidate() seul DROP le cache de frame SANS planifier de render — sur une page
      // inerte (aucun mousemove/tick), le def hot-swappé n'atteignait JAMAIS le miroir
      // moteur. MÊME recette que chartRepaintOf (le repaint du service) : invalidate + resize.
      const chart = getChart();
      chart?.invalidate?.();
      chart?.resize?.();
    },
    // ── P2 sonde : lectures chart-side (byte-identiques au rendu — jamais un second compute) ──
    sinkInfoOf(type) {
      const def = (getIndicators()?.INDICATOR_REGISTRY as Record<string, FluxRegDef | undefined> | undefined)?.[type];
      const meta = def?.fluxMeta;
      const sink = meta?.sinkIdx !== undefined ? meta.dag?.sinks?.[meta.sinkIdx] : undefined;
      const names = meta?.seriesNames;
      if (!sink || !Array.isArray(names)) return null;
      return { from: sink.from, to: sink.to, seriesNames: [...names] };
    },
    readSeries(instanceId, names, a, b) {
      const internal = window.ChartPageInternal;
      const I = getIndicators();
      if (!internal?.instanceSeriesWindow || !I?.instSeriesKey || names.length === 0) return null;
      const keys = names.map((nm) => String(I.instSeriesKey(instanceId, nm)));
      const w = internal.instanceSeriesWindow(keys, a, b);
      if (!w || !w.ok) return null;                          // instance pas (encore) calculée / clé absente
      const cols: Record<string, ArrayLike<number>> = {};
      names.forEach((nm, i) => { cols[nm] = w.cols[keys[i]]; });
      return { n: w.n, a: w.a, cols };
    },
    onCrosshair(cb) {
      const api = getChart() as (ChartHost & { subscribe?(e: string, f: (p?: unknown) => void): () => void }) | undefined;
      if (!api?.subscribe) return () => { /* chart absent : sonde inerte */ };
      return api.subscribe('crosshairMove', (p) => {
        const bar = (p as { bar?: unknown } | undefined)?.bar;
        if (typeof bar === 'number' && Number.isFinite(bar)) cb(bar);
      });
    },
    onRendered(cb) {
      const api = getChart() as (ChartHost & { subscribe?(e: string, f: (p?: unknown) => void): () => void }) | undefined;
      if (!api?.subscribe) return () => { /* chart absent : sonde inerte */ };
      return api.subscribe('rendered', () => cb());
    },
  };
}

// ── le shell ────────────────────────────────────────────────────────────────

const TEMPLATE = `
<div class="fxe-head">
  <span class="fxe-title">Éditeur Flux</span>
  <select class="fxe-scripts" aria-label="Scripts"></select>
  <button type="button" class="fxe-btn fxe-new" title="Nouveau script">＋</button>
  <button type="button" class="fxe-btn fxe-rename" title="Renommer">✎</button>
  <button type="button" class="fxe-btn fxe-delete" title="Supprimer">🗑</button>
  <span class="fxe-spacer"></span>
  <span class="fxe-probe" hidden role="group" aria-label="Sonde de valeurs"></span>
  <span class="fxe-chip fxe-chip-idle" role="status" aria-live="polite">—</span>
  <button type="button" class="fxe-btn fxe-add" title="Ajouter l’indicateur au graphique">Ajouter au chart</button>
  <button type="button" class="fxe-btn fxe-fmt" title="Formater le script (Ctrl/⌘⇧F)">fmt</button>
  <button type="button" class="fxe-btn fxe-fmt-auto" aria-pressed="false" title="Formater automatiquement à l’ajout au chart">fmt+</button>
  <button type="button" class="fxe-btn fxe-inlays" aria-pressed="true" title="Afficher les kinds inférés">⟦κ⟧</button>
  <button type="button" class="fxe-btn fxe-novice" aria-pressed="false" title="Tout montrer — sinon les avertissements restent masqués tant que le script n’a pas compilé vert une fois">⚠</button>
  <button type="button" class="fxe-btn fxe-cmd" title="Commandes (Ctrl/⌘ K)">⌘K</button>
  <button type="button" class="fxe-btn fxe-export" title="Exporter .flux">↧</button>
  <button type="button" class="fxe-btn fxe-max" aria-pressed="false" title="Agrandir">⤢</button>
  <button type="button" class="fxe-btn fxe-close" aria-label="Fermer l’éditeur">✕</button>
</div>
<div class="fxe-remote" hidden>
  <span class="fxe-remote-msg" role="status" aria-live="polite">Ce script a été modifié dans un autre onglet.</span>
  <button type="button" class="fxe-btn fxe-remote-reload">Recharger</button>
  <button type="button" class="fxe-btn fxe-remote-keep" title="Dernier-écrit-gagne : votre version est committée immédiatement et écrase l’autre">Garder ma version</button>
</div>
<div class="fxe-body">
  <div class="fxe-edhost"></div>
  <aside class="fxe-params" hidden aria-label="Paramètres du script"></aside>
  <aside class="fxe-lesson" hidden aria-label="Leçon guidée">
    <div class="fxe-lesson-head">
      <span class="fxe-lesson-title"></span>
      <button type="button" class="fxe-btn fxe-lesson-close" aria-label="Fermer la leçon">✕</button>
    </div>
    <p class="fxe-lesson-brief"></p>
    <div class="fxe-lesson-fig" hidden></div>
    <div class="fxe-lesson-status" role="status" aria-live="polite"></div>
    <div class="fxe-lesson-actions">
      <button type="button" class="fxe-btn fxe-lesson-solution">Montrer la solution</button>
      <button type="button" class="fxe-btn fxe-lesson-load">Repartir du début (nouveau script)</button>
    </div>
  </aside>
</div>
<div class="fxe-resize" role="separator" aria-orientation="horizontal" aria-label="Redimensionner l’éditeur" tabindex="0"></div>
`;

export interface FluxEditorShell {
  open(): void;
  close(): void;
  el: HTMLElement;
  /** internals de test (jamais l'UI publique). */
  _test: {
    core: FluxEditorCore; preview: PreviewController; store: ScriptStore; overlay: ParamsOverlay; probe: ProbeController;
    opened: () => Promise<void>;
    palette: Palette;
    tokenBar: () => TokenBar | null;
    lesson: { open(id: string): boolean; activeId(): string | null; state(): LessonState | null };
  };
  dispose(): Promise<void>;
}

export async function createFluxEditorShell(deps: {
  host: HTMLElement;
  getChart: () => ChartHost | undefined;
  /** service injectable (tests) — défaut : createFluxService paresseux + câblage chart. */
  service?: FluxService;
  bridge?: PreviewBridge;
  store?: ScriptStore;
  /** P9 : force la barre de tokens mobile (tests jsdom/e2e) — défaut : pointer:coarse. */
  forceTokenBar?: boolean;
}): Promise<FluxEditorShell> {
  const host = deps.host;
  host.classList.add('fxe-dock');
  host.setAttribute('role', 'region');
  host.setAttribute('aria-label', 'Éditeur Flux');
  host.hidden = true;
  host.innerHTML = TEMPLATE;

  const q = <T extends Element>(sel: string): T => host.querySelector(sel) as T;
  const body = q<HTMLElement>('.fxe-edhost');
  const chip = q<HTMLElement>('.fxe-chip');
  const select = q<HTMLSelectElement>('.fxe-scripts');

  // store : IDB, dégradé mémoire (jamais un throw vers l'éditeur)
  const store = deps.store ?? createScriptStore(await idbKV().catch(() => memoryKV()));

  // service + câblage chart PARESSEUX (binaryen jamais au boot — contrat panel)
  let service: FluxService | null = deps.service ?? null;
  let unwire: (() => void) | null = null;
  let assetSrc: (ReturnType<typeof windowAssetSource>) | null = null; // O1 : la source d'actifs de `series("id")` — même cycle de vie que le service
  const ensureService = (): FluxService => {
    if (!service) {
      assetSrc = windowAssetSource(() => window.ChartPage);
      service = createFluxService({ repaint: chartRepaintOf(() => window.ChartPage), assetSource: assetSrc });
    }
    unwire ??= wireFluxToChart(service, window.ChartPage);
    return service;
  };

  // P3-T3.c — l'overlay scène (porté du panel remplacé, sémantique IDENTIQUE) : monté LAZY
  // au premier run d'un def porteur de scenePlan ; WebGPU absent ⇒ null une fois, plus
  // jamais retenté ; + dispose PROPRE (le shell a un cycle de vie, le panel n'en avait pas).
  let sceneMount: FluxSceneMount | null | undefined;         // undefined = jamais tenté
  let mountInFlight: Promise<void> | null = null;
  const onSceneRun: SceneRunHook = (plan, feeds, n) => {
    if (sceneMount) { sceneMount.feed(plan, feeds, n); return; }
    if (sceneMount === null || mountInFlight) return;        // WebGPU indisponible / montage en cours
    const chartApi = window.ChartPage;
    if (!chartApi) return;
    mountInFlight = mountFluxSceneOverlay({ chartApi, events: chartApi as { subscribe?(e: string, cb: () => void): () => void } as never })
      .then((m) => { sceneMount = m; if (m) m.feed(plan, feeds, n); })
      .catch(() => { sceneMount = null; })
      .finally(() => { mountInFlight = null; });
  };

  // ── P7 : registre NOVICE (§10.1/D7 — « le jour 1 ne montre jamais un mur de nags ») ──
  // Les warnings sont MASQUÉS tant que le script n'a pas atteint UNE analyse verte d'une
  // source ÉDITÉE (le seed pristine « plot ema(close, 20) » analyserait vert à l'ouverture et
  // tuerait le masque 120 ms après le jour 1 — le flip exige source ≠ loadedSource). Flag
  // PAR SCRIPT persistant (`novice:<id>`) + pref GLOBALE « tout montrer ». Les ERREURS
  // passent TOUJOURS (pure politique de présentation, classification §3.2.5 inchangée).
  let noviceShowAll = (await store.getPref('noviceShowAll')) === '1';
  let currentGreen = false;                                  // le script COURANT a-t-il déjà réussi ?
  let loadedSource = '';                                     // la source AU CHARGEMENT (flip = vert ET édité)
  const warnsOn = (): boolean => noviceShowAll || currentGreen;

  // P2 : la sonde alimente inlays+hover via getAmbient — créée APRÈS core/preview (late-bind)
  let probeRef: ProbeController | null = null;
  const core = createFluxEditorCore(body, { getAmbient: () => probeRef?.ambient() ?? null, warningsVisible: warnsOn });
  const bridge: PreviewBridge & ProbeBridge = deps.bridge ?? realBridge(deps.getChart, ensureService, onSceneRun);
  const preview = createPreviewController(bridge);
  // P1 : l'overlay params (panneau + marqueurs inline + Bake) — se rebuild sur chaque
  // preview 'ok', gère lui-même le hidden de l'<aside>
  const overlay = createParamsOverlay({ view: core.view, preview, host: q<HTMLElement>('.fxe-params') });
  // P2 : sonde (crosshair → barre B ; ◂/▸/live/saut) + bande de navigation dans la tête
  const probe = createProbeController({ bridge, preview });
  probeRef = probe;
  const probeStrip = createProbeStrip(q<HTMLElement>('.fxe-probe'), probe);
  probe.onChange(() => core.refreshInlays());                // valeurs fraîches → re-pose des ⟦kind · v⟧

  // ── P6 : leçons guidées — panneau ✓/✗ jugé à chaque analyse fraîche (asserts cachés) ──
  const lessonEl = q<HTMLElement>('.fxe-lesson');
  const lessonTitle = q<HTMLElement>('.fxe-lesson-title');
  const lessonBrief = q<HTMLElement>('.fxe-lesson-brief');
  const lessonStatus = q<HTMLElement>('.fxe-lesson-status');
  let lesson: Lesson | null = null;
  let lessonState: LessonState | null = null;
  const lessonFig = q<HTMLElement>('.fxe-lesson-fig');
  let lastFigId: string | null = null;                       // P12 : figure injectée UNE fois par leçon
  const renderLesson = (): void => {
    lessonEl.hidden = lesson === null;
    if (!lesson) {
      lessonState = null;
      lastFigId = null;                                      // ré-ouverture = ré-injection (animations re-jouées)
      lessonFig.hidden = true;                               // P12 passe 2 : jamais un role="img" périmé dans le DOM
      lessonFig.innerHTML = '';
      lessonFig.removeAttribute('role');
      lessonFig.removeAttribute('aria-label');
      return;
    }
    lessonTitle.textContent = lesson.title;
    lessonBrief.textContent = lesson.brief;
    if (lesson.id !== lastFigId) {                           // P12 : renderLesson tourne à CHAQUE analyse —
      lastFigId = lesson.id;                                 // ne jamais re-créer le SVG (animations CSS re-jouées)
      const fig = lessonFigure(lesson.id);
      lessonFig.hidden = !fig;
      if (fig) {
        lessonFig.innerHTML = fig.svg;                       // source INTERNE de confiance (jamais du contenu user)
        lessonFig.setAttribute('role', 'img');               // a11y PAR figure — le SVG est aria-hidden
        lessonFig.setAttribute('aria-label', fig.label);
      } else {
        lessonFig.innerHTML = '';
        lessonFig.removeAttribute('role');
        lessonFig.removeAttribute('aria-label');
      }
    }
    const a = core.getAnalysis();
    lessonState = a ? judgeLesson(lesson, a) : null;
    const st = lessonState?.status ?? 'todo';
    lessonStatus.className = `fxe-lesson-status fxe-lesson-${st}`;
    lessonStatus.textContent = lessonState
      ? `${st === 'done' ? '✓' : st === 'errors' ? '✗' : '…'} ${lessonState.detail}`
      : '';
  };
  const openLesson = (l: Lesson): void => { lesson = l; renderLesson(); };
  q<HTMLButtonElement>('.fxe-lesson-close').addEventListener('click', () => { lesson = null; renderLesson(); });
  // « Montrer la solution » = révélation À LA DEMANDE du golden dans le doc courant (défi par
  // défaut, jamais bloqué). UNE transaction ⇒ un seul undo restaure la tentative. La révélation
  // est un chargement PROGRAMMATIQUE (loadedSource = golden) : elle ne crédite PAS le flip
  // novice (P7) — voir la solution n'est pas la réussite de l'apprenant ; le panneau montre
  // néanmoins ✓ (le CODE est correct, c'est l'état jugé, pas l'auteur).
  q<HTMLButtonElement>('.fxe-lesson-solution').addEventListener('click', () => {
    const l = lesson;
    if (!l) return;
    core.setSource(l.golden, true);                          // isolate : un seul undo restaure la tentative
    loadedSource = l.golden;
    core.view.focus();
  });
  // « Repartir du début » = un NOUVEAU script (jamais écraser le doc courant — il est autosavé)
  q<HTMLButtonElement>('.fxe-lesson-load').addEventListener('click', () => {
    const l = lesson;
    if (!l) return;
    void store.create().then(async (rec) => {
      await store.rename(rec.id, `Leçon : ${l.title}`);
      await openScript(rec.id);
      core.setSource(l.start);
      loadedSource = l.start;                                // P7 : chargement PROGRAMMATIQUE ≠ édition (le départ commenté ne flippe pas)
      core.view.focus();
    }).catch(() => undefined);                               // KV fautif : rien à ouvrir, jamais une rejection non gérée (même classe que [＋])
  });

  // ── P6 : documentation du symbole sous le curseur (popover — MÊME résolveur/renderer que
  // le hover M-ide : hoverDataAt + renderHover, anti-seconde-vérité) ──
  let docPop: HTMLElement | null = null;
  const closeDocPop = (): void => { docPop?.remove(); docPop = null; };
  const onPopDismiss = (e: Event): void => {
    if (!docPop) return;
    if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return;
    if (e.type === 'keydown') { e.preventDefault(); e.stopPropagation(); }  // le dock reste ouvert
    closeDocPop();
  };
  host.addEventListener('keydown', onPopDismiss, true);      // capture : AVANT l'Échap-ferme du dock
  host.addEventListener('mousedown', onPopDismiss, true);
  const openDocAtCursor = (): void => {
    closeDocPop();
    const a = core.getAnalysis();
    if (!a) return;
    const pos = core.view.state.selection.main.head;
    const data = hoverDataAt(a, core.view.state.doc.toString(), pos);
    if (!data) return;
    const w = wordAt(core.view.state.doc.toString(), pos);
    const ambient = w ? probeRef?.ambient()?.get(w.word) : undefined;
    docPop = document.createElement('div');
    docPop.className = 'fxe-doc-pop';
    docPop.appendChild(renderHover(data, ambient));
    // ancré au curseur ; jsdom (pas de layout) → coords nulles, coin du dock (testable)
    const c = core.view.coordsAtPos(pos);
    const hr = host.getBoundingClientRect();
    docPop.style.left = `${Math.max(0, (c?.left ?? hr.left) - hr.left)}px`;
    docPop.style.top = `${Math.max(0, (c?.bottom ?? hr.top) - hr.top + 4)}px`;
    host.appendChild(docPop);
  };

  // ── P6 : aller à la définition (binding top-level sous le curseur) ──
  const goToDef = (): void => {
    const a = core.getAnalysis();
    if (!a) return;
    const w = wordAt(core.view.state.doc.toString(), core.view.state.selection.main.head);
    const b = w ? a.bindings.find((x) => x.name === w.word) : undefined;
    if (!b) return;
    core.view.dispatch({ selection: { anchor: b.nameSpan.from, head: b.nameSpan.to }, scrollIntoView: true });
    core.view.focus();
  };

  // ── P6 : la PALETTE (⌘K) — actions fraîches à chaque ouverture ; celles qui ont un bouton
  // font .click() (zéro seconde logique) ; les exemples viennent des 4 tables doc-data ──
  const insertExample = (ex: string): void => {
    const end = core.view.state.doc.length;
    const sep = end === 0 || core.view.state.doc.sliceString(end - 1, end) === '\n' ? '' : '\n';
    core.view.dispatch({
      changes: { from: end, insert: `${sep}${ex}\n` },
      selection: { anchor: end + sep.length + ex.length + 1 },
      scrollIntoView: true, userEvent: 'input.insert-example',
    });
    core.view.focus();
  };
  const EXAMPLE_TABLES: ReadonlyArray<readonly [string, Readonly<Record<string, DocRecord>>]> =
    [['fonction', BUILTIN_DOCS], ['namespace', NAMESPACE_DOCS], ['host', HOST_REF_DOCS], ['mot-clé', KEYWORD_DOCS]];
  const getActions = (): PaletteAction[] => {
    const btn = (sel: string): (() => void) => () => { q<HTMLButtonElement>(sel).click(); };
    const out: PaletteAction[] = [
      { id: 'fmt', label: 'Formater le document', hint: 'Ctrl/⌘ ⇧ F', run: btn('.fxe-fmt') },
      { id: 'add', label: 'Ajouter l’indicateur au chart', run: btn('.fxe-add') },
      { id: 'godef', label: 'Aller à la définition', hint: 'symbole sous le curseur', run: goToDef },
      { id: 'doc', label: 'Documentation du symbole', hint: 'sous le curseur', run: openDocAtCursor },
      { id: 'inlays', label: 'Basculer les inlays de kind ⟦κ⟧', run: btn('.fxe-inlays') },
      { id: 'novice', label: `Avertissements : ${noviceShowAll ? 'revenir au masque novice' : 'tout montrer'}`, run: btn('.fxe-novice') },
      { id: 'fmtauto', label: `Formater à l’ajout : ${q<HTMLButtonElement>('.fxe-fmt-auto').getAttribute('aria-pressed') === 'true' ? 'désactiver' : 'activer'}`, run: btn('.fxe-fmt-auto') },
      { id: 'worker', label: `Service de langage : ${core.langMode() === 'worker' ? 'worker → sync' : 'sync → worker'}`, run: () => { core.setLangWorker(core.langMode() !== 'worker'); } },
      { id: 'new', label: 'Nouveau script', run: btn('.fxe-new') },
      { id: 'rename', label: 'Renommer le script…', run: btn('.fxe-rename') },
      { id: 'export', label: 'Exporter le script (.flux)', run: btn('.fxe-export') },
      ...LESSONS.map((l): PaletteAction => ({ id: `lesson:${l.id}`, label: `Leçon : ${l.title}`, hint: l.brief, run: () => openLesson(l) })),
    ];
    for (const [cat, table] of EXAMPLE_TABLES) {
      for (const name of Object.keys(table)) {
        const rec = table[name];
        if (!rec.example) continue;
        const ex = rec.example;
        out.push({ id: `ex:${name}`, label: `Exemple (${cat}) : ${name}`, hint: rec.summary.fr, run: () => insertExample(ex) });
      }
    }
    return out;
  };
  const palette: Palette = createPalette({ host, getActions });
  q<HTMLButtonElement>('.fxe-cmd').addEventListener('click', () => { closeDocPop(); palette.open(); }); // même règle R-D que ⌘K

  // ── P9 : barre de tokens MOBILE — montée UNIQUEMENT sous pointer:coarse (ou forcée en
  // test). Les vérités branchées = les MÊMES cœurs que la complétion/signature desktop
  // (completionsAt/signatureAt — zéro seconde liste) ; un pick remplace [from, curseur)
  // comme un accept CM6 et NE VOLE PAS le focus (le clavier virtuel reste ouvert). ──
  // matchMedia lu UNE fois au montage (v1 assumé, R-B NIT documenté) : pas de re-montage à
  // chaud sur souris-branchée/rotation — le prochain open() d'une session re-évalue
  const coarse = deps.forceTokenBar ?? (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);
  let tokenBar: TokenBar | null = null;
  if (coarse) {
    host.classList.add('fxe-coarse');                        // jumeau CLASSE du média pointer:coarse (44px/wrap — testable jsdom)
    tokenBar = createTokenBar({
      host,
      getCandidates: () => {
        const a = core.getAnalysis();
        if (!a) return null;
        const doc = core.view.state.doc.toString();
        const head = core.view.state.selection.main.head;
        const r = completionsAt(a, doc, head);
        if (!r) return null;
        // filtre par le MOT PARTIEL (miroir du filtre CM6 — sans lui, taper « pl » laissait
        // 19 keywords à boost égal devant `plot`, hors-champ du strip au pouce)
        const word = doc.slice(r.from, head).toLowerCase();
        return word ? { from: r.from, options: r.options.filter((o) => o.label.toLowerCase().startsWith(word)) } : r;
      },
      getSignature: () => {
        const a = core.getAnalysis();
        if (!a) return null;
        const sel = core.view.state.selection.main;
        if (!sel.empty) return null;                         // parité desktop (computeTooltip) : pas de signature sur une sélection-plage
        return signatureAt(a, core.view.state.doc.toString(), sel.head);
      },
      onPick: (from, label) => {
        const head = core.view.state.selection.main.head;
        if (from < 0 || from > head) return;                 // ceinture : candidats périmés (doc raccourci)
        // R-B : doc ALLONGÉ sous un from périmé — le span remplacé doit être un mot en cours
        // (vide admis : tap sur doc vierge) — l'équivalent du validFor CM6
        const w = core.view.state.doc.sliceString(from, head);
        if (w !== '' && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(w)) return;
        core.view.dispatch({
          changes: { from, to: head, insert: label },
          selection: { anchor: from + label.length },
          scrollIntoView: true, userEvent: 'input.complete',
        });
        core.view.focus();
        tokenBar?.schedule();
      },
    });
    // curseur + doc → re-planifier (appendConfig : ZÉRO touche au core scellé)
    core.view.dispatch({ effects: StateEffect.appendConfig.of(EditorView.updateListener.of((u) => {
      if (u.selectionSet || u.docChanged) tokenBar?.schedule();
    })) });
    core.onAnalysis(() => tokenBar?.schedule());
  }

  // chip d'état (§10.2) — status + comptes + garanties au title
  const renderChip = (): void => {
    const st = preview.state();
    chip.className = `fxe-chip fxe-chip-${st.status}`;
    const warn = warnsOn() && st.warningCount ? ` ⚠${st.warningCount}` : ''; // P7 : le chip suit le masque novice
    chip.textContent =
      st.status === 'checking' ? '…'
      : st.status === 'error' ? `✗ ${st.errorCount || '?'}${st.cone ? ' · cône' : ''}`  // le compte de la PREVIEW (R-A) ; P4 : cône partiel affiché
      : st.status === 'ok' ? (st.skippedCount ? `✓${warn} (${st.skippedCount} ignoré${st.skippedCount > 1 ? 's' : ''})` : `✓${warn}`)
      : '—';
    chip.title = st.status === 'ok' ? `Garanties : ${st.guarantees.join(' · ')}`
      : st.cone ? 'Erreurs — les statements encore valides restent affichés (cône typable)'
      : st.lastValidStale ? 'La preview affiche la dernière version valide' : '';
  };
  preview.onChange(renderChip);

  // analyse fraîche → preview + autosave (400 ms, coalescé côté store)
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let currentId: string | null = null;
  // P10 : la dernière source PERSISTÉE/CHARGÉE par CE shell — le tampon est « propre » ssi
  // doc ≡ lastPersisted (recharge silencieuse possible sur changement distant)
  let lastPersisted = '';
  /** P10 : n'écrit JAMAIS un tampon ≡ lastPersisted — un non-édit n'a rien à dire. Le no-op
   * du store compare à SON contenu courant, pas à ce que CE shell a synchronisé : si un autre
   * onglet a écrit entre-temps, l'écriture-fantôme (autosave d'init, flush d'un tampon propre)
   * clobberait la version distante ET empoisonnerait lastPersisted (prouvé par sonde : l'autosave
   * d'init ré-écrivait le seed par-dessus le choc distant, [Recharger] relisait alors le seed). */
  const persist = async (id: string, source: string): Promise<void> => {
    if (source === lastPersisted) return;
    try {
      await store.save(id, source);
      lastPersisted = source;
    } catch { /* KV fautif (quota IDB…) : lastPersisted inchangé → le prochain autosave/flush
                 RETENTERA (source ≠ lastPersisted) ; jamais une rejection non gérée (R-B) */ }
  };
  core.onAnalysis((a) => {
    const source = core.getSource();
    preview.setSource(source);
    if (saveTimer) clearTimeout(saveTimer);
    // P10 : conflit pendant (bandeau) ⇒ autosave SUSPENDU — écrire pendant un conflit connu
    // détruirait silencieusement la version distante avant le choix de l'utilisateur
    if (!conflict) saveTimer = setTimeout(() => { saveTimer = null; if (currentId) void persist(currentId, source); }, 400);
    // P7 : 1re réussite du script = analyse VERTE d'une source ÉDITÉE → flag persistant + révélation
    if (a.ok && !currentGreen && currentId && a.source !== loadedSource) {
      currentGreen = true;
      void store.setPref(`novice:${currentId}`, '1');
      core.relint();                                         // ceinture : la passe de lint re-lit warnsOn frais
    }
    renderChip();
    if (lesson) renderLesson();                              // P6 : juge la leçon sur l'analyse fraîche
  });

  // gestionnaire de scripts
  const refreshList = async (): Promise<void> => {
    const items = await store.list();
    select.innerHTML = '';
    for (const it of items) {
      const opt = document.createElement('option');
      opt.value = it.id;
      opt.textContent = it.name;
      opt.selected = it.id === currentId;
      select.appendChild(opt);
    }
  };
  const openScript = async (id: string): Promise<void> => {
    // ★ P10 revue 2 (MAJOR) : quitter le script conflité (switch <select>, [＋] Nouveau) vaut
    // [GARDER] IMPLICITE — le doc CM6 va être REMPLACÉ, ne pas flusher PERDRAIT les frappes
    // (invariant n°1) ; le flush committe donc la version locale (dernier-écrit-gagne, même
    // politique ratifiée que close/dispose-pendant-conflit). Solder le conflit AVANT le flush :
    // la sémantique est un CHOIX assumé, pas un accident d'ordre.
    remoteBanner(false);
    // ★ R-C (MAJOR) : flusher le script SORTANT AVANT de réassigner currentId — le timer
    // d'autosave lit currentId EN LIVE au tir : sans ce flush, éditer A puis basculer vers B
    // dans la fenêtre 400 ms écrivait le texte d'A DANS B (et la bascule rapide perdait
    // l'édition d'A). flushSave capture currentId+source synchrones et désarme le timer.
    await flushSave();
    const rec = await store.load(id);
    if (!rec) return;
    currentId = rec.id;
    await store.setCurrent(rec.id);
    currentGreen = (await store.getPref(`novice:${rec.id}`)) === '1'; // P7 : flag AVANT la 1re analyse du script
    core.setSource(rec.source);
    loadedSource = rec.source;                               // P7 : le flip exige une source ÉDITÉE depuis ce point
    lastPersisted = rec.source;                              // P10 : le tampon repart « propre »
    remoteBanner(false);                                     // P10 : ceinture (déjà soldé en tête)
    await refreshList();
  };

  // ── P10 : réactions aux changements DISTANTS (autres onglets) ──────────────
  // Machine à états du CONFLIT : bandeau visible ≡ conflit pendant. Pendant un conflit,
  // l'autosave est SUSPENDU (e2e réel : le timer du tampon sale tirait entre le choc et le
  // clic, écrasait la version distante dans le store — [Recharger] relisait alors la version
  // locale) et la version distante OFFERTE est mémorisée (pendingRemote) : [Recharger]
  // restaure exactement ce que le bandeau a proposé, sous n'importe quel entrelacement.
  // Le conflit se solde par un CHOIX : [Recharger], [Garder], — ou tout geste qui QUITTE le
  // script (switch <select>, [＋] Nouveau, close, dispose), qui vaut [Garder] IMPLICITE : le
  // doc CM6 va être remplacé, ne pas écrire perdrait les frappes (invariant n°1).
  const remoteEl = q<HTMLElement>('.fxe-remote');
  let conflict = false;
  let pendingRemote: ScriptRecord | null = null;
  const remoteBanner = (on: boolean): void => {
    // le bouton cliqué va disparaître avec le bandeau : rendre le focus à l'éditeur (R-B a11y)
    if (!on && !remoteEl.hidden && remoteEl.contains(document.activeElement)) core.view.focus();
    remoteEl.hidden = !on;
    conflict = on;
    if (on && saveTimer) { clearTimeout(saveTimer); saveTimer = null; } // capture pré-choc : jamais écrite
    if (!on) pendingRemote = null;
  };
  /** recharge la version DISTANTE du script courant — JAMAIS via openScript : son flushSave
   * ré-écrirait la version LOCALE par-dessus la distante (classe hijack-par-flush). */
  const reloadCurrent = async (): Promise<void> => {
    // désarme l'autosave EN AMONT (sync avec le clic) : sa capture est pré-reload par définition.
    // Le re-débounce d'analyse ne le clearerait qu'à la PROCHAINE analyse (120 ms) — un timer
    // armé avant le clic peut tirer DANS cette fenêtre et ré-écrire la version locale
    // par-dessus la distante fraîchement rechargée.
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    // Choix anti-staleness BIDIRECTIONNEL entre l'OFFRE mémorisée et le store FRAIS
    // (revues 2 et 6 — deux menaces opposées, discriminées par le CONTENU) :
    // – store ≡ doc local ⇒ le store a été clobbé par NOTRE écriture partie avant la
    //   suspension (micro-fenêtre) : l'offre gelée est la bonne version distante ;
    // – sinon ⇒ le store porte une écriture DISTANTE au moins aussi fraîche que l'offre.
    //   Les connexions IDB sont PAR ONGLET : au moment de l'annonce, la lecture de
    //   handleRemote peut retarder d'un commit — l'offre gelée serait alors PLUS VIEILLE
    //   que le commit annoncé ([Recharger] restaurerait un état périmé, prouvé en vrai
    //   navigateur). Le store frais gagne. (Ultra-bord assumé : un doc TAPÉ à l'identique
    //   du distant reprend l'offre — les annonces suivantes reconvergent.)
    const pr = pendingRemote;
    const fresh = currentId ? await store.load(currentId) : null;
    const rec = pr && fresh && fresh.source === core.getSource() ? pr : fresh;
    if (!rec) return;                                        // cible disparue : la branche delete soldera
    currentGreen = (await store.getPref(`novice:${rec.id}`)) === '1';
    core.setSource(rec.source);
    loadedSource = rec.source;
    // ré-ancre le store SEULEMENT quand l'OFFRE a gagné (store clobbé) : la restauration
    // écrit ET annonce — tous les onglets convergent sur ce que l'utilisateur a choisi.
    // Quand le store frais a gagné, il n'y a rien à écrire (il porte déjà la version).
    if (pr && rec === pr && currentId) {
      try { await store.save(currentId, rec.source); }
      catch { /* KV fautif : best-effort — le doc montre la version offerte, le flux continue
                 (bandeau soldé) ; une édition future retentera l'écriture (R-B) */ }
    }
    lastPersisted = rec.source;
    remoteBanner(false);
    await refreshList();
  };
  q<HTMLButtonElement>('.fxe-remote-reload').addEventListener('click', () => { void reloadCurrent(); });
  q<HTMLButtonElement>('.fxe-remote-keep').addEventListener('click', () => {
    // [Garder] = commit IMMÉDIAT de la version locale (écriture directe, PAS persist : si
    // l'utilisateur a ramené son tampon ≡ lastPersisted, « ma version » gagne quand même) ;
    // l'annonce fait converger les autres onglets ; l'autosave reprend (conflit soldé).
    remoteBanner(false);
    if (currentId) {
      const id = currentId, src = core.getSource();
      // KV fautif : lastPersisted reste inchangé → le prochain autosave RETENTERA (src ≠ lastPersisted)
      void store.save(id, src).then(() => { lastPersisted = src; }, () => undefined);
    }
  });
  const handleRemote = async (m: { id: string | null }): Promise<void> => {
    await refreshList();                                     // noms/ordre toujours rafraîchis
    if (!currentId || (m.id !== null && m.id !== currentId)) return;
    const rec = await store.load(currentId);
    if (!rec) {                                              // le script COURANT supprimé ailleurs
      remoteBanner(false);
      currentId = null;
      const rest = await store.list();
      await (rest.length ? openScript(rest[0].id) : store.create().then((r) => openScript(r.id)));
      return;
    }
    if (rec.source === core.getSource()) {                   // écho d'un état convergent : le doc
      lastPersisted = rec.source;                            // est DÉJÀ persisté (par l'autre onglet)
      remoteBanner(false);                                   // → tampon propre, conflit éventuel soldé
      return;
    }
    if (core.getSource() === lastPersisted) { await reloadCurrent(); return; } // tampon PROPRE : silencieux
    pendingRemote = rec;                                     // tampon SALE : mémorise l'OFFRE puis informe
    remoteBanner(true);
  };
  const unRemote = store.onRemote((m) => { void handleRemote(m); });

  select.addEventListener('change', () => { void openScript(select.value); });
  q<HTMLButtonElement>('.fxe-new').addEventListener('click', () => {
    // KV fautif : create() peut rejeter — rien à ouvrir, jamais une rejection non gérée (revue 2)
    void store.create().then((rec) => openScript(rec.id), () => undefined);
  });
  q<HTMLButtonElement>('.fxe-rename').addEventListener('click', () => {
    if (!currentId) return;
    const name = prompt('Nom du script :', select.selectedOptions[0]?.textContent ?? '');
    if (name?.trim()) void store.rename(currentId, name.trim()).then(refreshList);
  });
  q<HTMLButtonElement>('.fxe-delete').addEventListener('click', () => {
    if (!currentId) return;
    if (!confirm('Supprimer ce script ?')) return;
    void store.remove(currentId).then(async () => {
      currentId = null;
      const rest = await store.list();
      await (rest.length ? openScript(rest[0].id) : store.create().then((r) => openScript(r.id)));
    });
  });
  q<HTMLButtonElement>('.fxe-export').addEventListener('click', () => {
    const blob = new Blob([core.getSource()], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${select.selectedOptions[0]?.textContent ?? 'script'}.flux`;
    a.click();
    URL.revokeObjectURL(a.href);
  });
  // P3 : formater — bouton + préférence « à l'ajout » (persistée). Le format-avant-commit
  // pousse la source formatée SYNCHRONEMENT dans la preview (setSource+flush) : le commit
  // porte la forme canonique, jamais le texte d'avant (le debounce core n'a pas re-tourné).
  const fmtAutoBtn = q<HTMLButtonElement>('.fxe-fmt-auto');
  let fmtOnAdd = (await store.getPref('formatOnAdd')) === '1'; // AWAIT (R-A) : un clic « Ajouter » immédiat doit voir la préférence
  fmtAutoBtn.setAttribute('aria-pressed', String(fmtOnAdd));
  q<HTMLButtonElement>('.fxe-fmt').addEventListener('click', () => { core.format(); core.view.focus(); });
  fmtAutoBtn.addEventListener('click', () => {
    fmtOnAdd = !fmtOnAdd;
    fmtAutoBtn.setAttribute('aria-pressed', String(fmtOnAdd));
    void store.setPref('formatOnAdd', fmtOnAdd ? '1' : '0');
  });

  q<HTMLButtonElement>('.fxe-add').addEventListener('click', () => {
    if (!currentId) return;
    if (fmtOnAdd && core.format()) {
      preview.setSource(core.getSource());                   // push SYNCHRONE de la forme canonique
      preview.flush();
    }
    overlay.flush();                                         // un drag en cours de debounce compte pour le commit
    const r = preview.addToChart(`fxe-${currentId}-${Date.now().toString(36)}`, overlay.tunedCfg());
    if (!r.ok) { chip.className = 'fxe-chip fxe-chip-error'; chip.textContent = `✗ ${r.diagnostics[0]?.message ?? 'échec'}`; }
  });
  const inlaysBtn = q<HTMLButtonElement>('.fxe-inlays');
  inlaysBtn.addEventListener('click', () => {
    const on = inlaysBtn.getAttribute('aria-pressed') !== 'true';
    inlaysBtn.setAttribute('aria-pressed', String(on));
    core.setInlays(on);
  });
  // P7 : « tout montrer » — pref GLOBALE (profil), persistée ; re-pousse le lint + le chip
  const noviceBtn = q<HTMLButtonElement>('.fxe-novice');
  noviceBtn.setAttribute('aria-pressed', String(noviceShowAll));
  noviceBtn.addEventListener('click', () => {
    noviceShowAll = !noviceShowAll;
    noviceBtn.setAttribute('aria-pressed', String(noviceShowAll));
    void store.setPref('noviceShowAll', noviceShowAll ? '1' : '0');
    core.relint();
    renderChip();
  });
  const maxBtn = q<HTMLButtonElement>('.fxe-max');
  maxBtn.addEventListener('click', () => {
    const on = maxBtn.getAttribute('aria-pressed') !== 'true';
    maxBtn.setAttribute('aria-pressed', String(on));
    host.classList.toggle('fxe-maxed', on);
  });
  q<HTMLButtonElement>('.fxe-close').addEventListener('click', () => close());

  // Échap ferme quand le focus est DANS le dock (sans voler l'Échap de la signature CM6 :
  // keydown en phase BULLE — CM6 a déjà consommé le sien via preventDefault). P6 : Ctrl/⌘ K
  // ouvre la palette (bulle depuis CM6 aussi — le defaultKeymap ne lie pas Mod-k).
  const onKey = (e: KeyboardEvent): void => {
    if ((e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey) && !e.altKey && !e.defaultPrevented) {
      e.preventDefault();
      e.stopPropagation();                                   // le chart lie DÉJÀ ⌘K (ind-picker, handler document) : DANS le dock, la palette gagne
      closeDocPop();                                         // R-D : un doc-pop ouvert peindrait par-dessus l'overlay
      palette.open();
      return;
    }
    if (e.key === 'Escape' && !e.defaultPrevented) close();
  };
  host.addEventListener('keydown', onKey);

  // poignée de redimension : pointer → --fxe-dock-h (clavier : flèches ±24 px)
  const resize = q<HTMLElement>('.fxe-resize');
  const setH = (px: number): void => { host.style.setProperty('--fxe-dock-h', `${Math.max(160, Math.min(px, window.innerHeight - 80))}px`); };
  resize.addEventListener('pointerdown', (e: PointerEvent) => {
    e.preventDefault();
    resize.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const startH = host.getBoundingClientRect().height;
    const onMove = (ev: PointerEvent): void => setH(startH + (startY - ev.clientY));
    const onUp = (): void => { resize.removeEventListener('pointermove', onMove); resize.removeEventListener('pointerup', onUp); };
    resize.addEventListener('pointermove', onMove);
    resize.addEventListener('pointerup', onUp);
  });
  resize.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    setH(host.getBoundingClientRect().height + (e.key === 'ArrowUp' ? 24 : -24));
  });

  /** flush du tampon — close ET dispose. Ne pas gater sur saveTimer : une ANALYSE encore
   * en vol (debounce 120 ms) n'a pas encore armé l'autosave, et les dernières frappes seraient
   * PERDUES sur fermeture immédiate (attrapé par le smoke jsdom). Un tampon NON édité, lui,
   * est skippé par le garde de persist (≡ lastPersisted) — jamais d'écriture-fantôme qui
   * clobberait une écriture distante concurrente. */
  const flushSave = async (): Promise<void> => {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    if (currentId) await persist(currentId, core.getSource());   // P10 : lastPersisted suit TOUT flush
  };

  let opener: HTMLElement | null = null;
  let opening: Promise<void> = Promise.resolve();            // le chargement async du DERNIER open (testable)
  const open = (): void => {
    if (!host.hidden) return;
    opener = document.activeElement as HTMLElement | null;
    host.hidden = false;
    opening = (async () => {
      const cur = (await store.current()) ?? (await store.list())[0]?.id ?? (await store.create()).id;
      await openScript(cur);
      core.view.focus();
    })();
  };
  const close = (): void => {
    if (host.hidden) return;
    host.hidden = true;
    void flushSave();
    if (opener?.isConnected) { try { opener.focus(); } catch { /* détaché */ } }
    opener = null;
  };

  return {
    open, close, el: host,
    _test: {
      core, preview, store, overlay, probe, opened: () => opening,
      palette,
      tokenBar: () => tokenBar,
      lesson: {
        open(id) { const l = LESSONS.find((x) => x.id === id); if (l) openLesson(l); return !!l; },
        activeId: () => lesson?.id ?? null,
        state: () => lessonState,
      },
    },
    async dispose() {
      await flushSave();
      unRemote();                                            // P10 : plus aucun handler distant
      closeDocPop();
      host.removeEventListener('keydown', onPopDismiss, true);
      host.removeEventListener('mousedown', onPopDismiss, true);
      tokenBar?.dispose();
      palette.dispose();
      probeStrip.dispose();
      probe.dispose();                                       // désabonne preview + crosshair AVANT la vue
      overlay.dispose();                                     // avant core (la vue doit vivre pour vider les marqueurs)
      preview.dispose();
      core.dispose();
      try { sceneMount?.dispose(); } catch { /* mount fautif */ } finally { sceneMount = undefined; }
      host.removeEventListener('keydown', onKey);
      if (unwire) { unwire(); unwire = null; }               // décâbler AVANT le dispose du service (contrat panel)
      if (!deps.service && service) service.dispose();
      try { assetSrc?.dispose(); } catch { /* source fautive */ } finally { assetSrc = null; } // O1 : APRÈS le service (il s'est déjà désabonné d'elle)
      if (!deps.store) store.dispose();                      // P10 : le canal ne se ferme que si CE shell a créé le store
      host.innerHTML = '';
      host.hidden = true;
    },
  };
}

// ── enveloppe window.FluxEditor (page chart ; absente sous node-test) ────────
declare global {
  interface Window { FluxEditor?: { open(): void; close(): void; _shell(): FluxEditorShell | null } }
}

if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
  window.FluxEditor = (() => {
    let shell: FluxEditorShell | null = null;
    let building: Promise<FluxEditorShell> | null = null;
    const ensure = (): Promise<FluxEditorShell> => {
      if (shell) return Promise.resolve(shell);
      building ??= (async () => {
        const host = document.createElement('section');
        document.body.appendChild(host);
        shell = await createFluxEditorShell({ host, getChart: () => window.ChartPage as unknown as ChartHost | undefined });
        return shell;
      })();
      return building;
    };
    return {
      open() { void ensure().then((s) => s.open()); },
      close() { shell?.close(); },
      // e2e : accès au handle _test (langMode P5, palette P6…) — null tant que le dock
      // n'a pas fini de se construire (les specs attendent open() d'abord)
      _shell: () => shell,
    };
  })();
}
