// src/flux/editor/preview.ts — le LIVE-PREVIEW de l'éditeur Flux (H4, D10 / §10.2).
//
// « Live preview / hot-reload : compile en idle (~120 ms) → instance engine-core appliquée au
// chart ; en cas d'erreur, la dernière version valide reste » (§10.2). Architecture D3 : un
// CONTRÔLEUR HEADLESS à bridge INJECTÉ (fake dans les tests node ; le bridge réel — service
// flux + ChartPage — est câblé par le shell M-shell et prouvé en e2e). Décisions :
//   • même SET de types re-registré ⇒ le registre remplace le def et invalidate() re-render :
//     UPDATE IN-PLACE, zéro churn d'instances (l'état du chart est préservé — le hot-reload
//     §10.2) ; le set change ⇒ diff minimal (remove des disparus, add des nouveaux) ;
//   • erreur ⇒ status 'error' + comptes, les instances de la DERNIÈRE version valide restent ;
//   • generation-check : chaque frappe bump la génération, un tick idle périmé est ignoré ;
//   • JAMAIS un throw ne sort du contrôleur (bridge fautif ⇒ status 'error', l'éditeur vit).
//
// Le chip d'état (§10.2) lit state() : idle → checking → ok(warnings)/error(n) + les
// GARANTIES STATIQUES (no-repaint/déterminisme/mémoire bornée — vraies par construction du
// langage dès que la compilation passe, §3/§7.2).

import { analyze } from './lang-service.ts';
import type { Analysis } from './lang-service.ts';
import { coneOf } from './cone.ts';
import type { Diagnostic } from '../lang/infer.ts';
import { showForged, showForgedLong } from '../lang/show-forged.ts'; // T7-PSL rev-r1 B-1 : un label de mark (String utilisateur) ride liveSeries — échappé à LA construction de la ligne du panneau (doctrine MT-SHOW, frontière de présentation ; feuille sans import). showForgedLong (#2/B) : l'optDiag peut embarquer un nom de série dans son erreur de gate — même doctrine, texte non borné.

/** un knob `input()` du type ENREGISTRÉ, vu du chart (P1 sliders) : clé cfg (`'k'+idDag`),
 * bornes moteur EFFECTIVES (implicitLenHi, step entier/flottant) + span SOURCE du site
 * d'appel (le join éditeur se fait PAR SPAN — les ids DAG renumérotent à l'édition, et un
 * input dans un `def` instancié N fois = 1 site source pour N clés). */
export interface InputParam {
  key: string; def: number; min: number; max: number; step: number; from: number; to: number;
}

/** l'accès chart minimal du preview — le shell branche le service réel + ChartPage. */
export interface PreviewBridge {
  /** (re-)enregistre la source sous `id` — le registre REMPLACE les types existants.
   * `hasLive` (#8.4, optionnel — vieux bridges/fakes sans lui = false) : le programme
   * compilé contient un live() abaissé ⇒ le panneau de garanties ajoute le badge. */
  register(source: string, id: string): { ok: true; types: string[]; skipped: string[]; hasLive?: boolean; liveSeries?: readonly string[] } | { ok: false; diagnostics: Diagnostic[] };
  /** item #2/B : le FAIT de gate I7 du script `id` — la vérité BRUTE du service (gate vide
   * comprise : sinkColumns 0) ; null tant qu'aucune gate n'a CONCLU pour l'entrée COURANTE
   * de l'id (compile en vol, hors tranche moteur, échec). Optionnel : un bridge legacy/fake
   * sans lui ⇒ jamais de 5ᵉ ligne (fail-closed). La POLITIQUE d'affichage vit ici, dans
   * state() — le service rapporte, le panneau décide. */
  gateFact?(id: string): { bars: number; mixedBars: number; sinkColumns: number; liveChecked: boolean; realDataChecked: boolean; optDiag?: string } | null;
  /** item #2/B : s'abonner aux règlements de compile (« le fait a PU changer — re-puller »).
   * Rend le désabonnement (appelé au dispose). */
  onCompileSettled?(cb: () => void): () => void;
  /** ajoute une instance du type enregistré (cfg = patch sur les défauts registre) ; rend l'id. */
  addInstance(type: string, cfg?: Record<string, number>): string;
  /** retire une instance de preview (absent ⇒ dégradation : les instances restent). */
  removeInstance?(instanceId: string): void;
  /** patch le cfg d'une instance vivante — recompute SANS recompiler (le point du H3/P1). */
  updateInstance?(instanceId: string, patch: Record<string, number>): void;
  /** les knobs input() d'un type enregistré (null si le type est inconnu du registre). */
  inputParamsOf?(type: string): InputParam[] | null;
  /** jette le snapshot de frame (re-pull des defs re-registrés) — l'update in-place. */
  invalidate?(): void;
}

export type PreviewStatus = 'idle' | 'checking' | 'ok' | 'error';

export interface PreviewState {
  status: PreviewStatus;
  errorCount: number;
  warningCount: number;
  /** P4 : la preview affiche le CÔNE TYPABLE (les statements sains d'un source en erreur) —
   * les comptes restent ceux du source RÉEL ; false quand ok, ou repli dernière-valide. */
  cone: boolean;
  /** types actuellement PREVIEWÉS sur le chart (la dernière version valide). */
  types: readonly string[];
  /** les instances de preview vivantes (ids du bridge). */
  instances: readonly string[];
  /** sinks non présentables ignorés au register (parité panel : « N sink(s) ignoré(s) »). */
  skippedCount: number;
  /** garanties statiques à afficher quand status='ok' (§10.2 panneau de garanties). */
  guarantees: readonly string[];
  /** la preview affichée est plus VIEILLE que la source (erreur depuis) — chip « stale ». */
  lastValidStale: boolean;
}

export interface PreviewController {
  /** nouvelle source (frappe) — analyse+preview à l'IDLE (debounce trailing, generation-checked). */
  setSource(source: string): void;
  /** force le tick idle MAINTENANT (tests / action explicite). */
  flush(): void;
  state(): PreviewState;
  /** dernière analyse (pour le shell : diagnostics à afficher, etc.) — null avant le 1er tick. */
  analysis(): Analysis | null;
  /** commit : enregistre la source COURANTE sous un id UTILISATEUR + ajoute ses instances
   * (le chemin panel/§10.3) ; les instances de PREVIEW sont retirées (le commit les remplace).
   * `cfg` (P1) = les valeurs réglées de l'overlay — portées par les instances committées. */
  addToChart(userId: string, cfg?: Record<string, number>): { ok: true; types: string[]; skipped: string[]; instances: string[] } | { ok: false; diagnostics: Diagnostic[] };
  /** P1 : les knobs input() des types actuellement previewés — dédupliqués par clé (les N
   * defs d'un script partagent les MÊMES knobs), triés (from, id). [] si bridge muet. */
  inputParams(): InputParam[];
  /** P1 : patch les valeurs de knobs sur TOUTES les instances de preview vivantes —
   * JAMAIS un re-register (re-run advance seul ; le no-op guard chart absorbe les re-poses). */
  updateParams(patch: Record<string, number>): void;
  onChange(cb: () => void): () => void;
  /** retire les instances de preview et arrête le timer. */
  dispose(): void;
}

/** Les garanties STATIQUES du panneau — celles que le LANGAGE démontre par construction, donc
 *  vraies pour tout programme qui type (`status === 'ok'`), sans rien exécuter :
 *  causalité/no-repaint §3.2.5 · pas de lookahead · déterminisme (pare-feu §3.2.3) · mémoire
 *  bornée (pic-de-vivant A13 §3.2.8).
 *  ⚠ ITEM #2, RÉSOLUTION B (GO owner 2026-07-27) — LA 5ᵉ ENTRÉE N'EST PAS ICI, PAR CONTRAT.
 *  `DESIGN-flux-lang.md` (:999, :1240 + §18.9) exige `✓ Byte-identique` — mais c'est un FAIT
 *  DYNAMIQUE, pas une propriété statique (mesuré `scratchpad/GUAR-i7-mesure.md`) : I7
 *  (interpréteur ≡ WASM, bit-à-bit — gate BLOQUANTE dans `compileDagWasm`, comparaison 64 bits,
 *  payload de NaN et signe du −0 compris, corpus hostile ~2 000 barres) est établi APRÈS COUP,
 *  dans un Worker, et 17/272 programmes du corpus doc n'ont AUCUN dag, 150/272 une gate VIDE.
 *  La ligne est donc CONSTRUITE dans state() (`byteLine`) depuis `bridge.gateFact` : affichée
 *  QUAND la gate a conclu NON-VIDE pour le programme courant, jamais avant, jamais sur du vide.
 *  Ajouter `Byte-identique` à CETTE liste = ré-afficher une affirmation non tenue (la classe
 *  de faute que l'item #1 a passé quinze rounds à extirper) — le pin contenu+ORDRE le tue. */
const GUARANTEES = ['No-repaint', 'No-lookahead', 'Déterministe', 'Mémoire bornée'] as const;
/** #8.4 (§10.2 / DESIGN-flux-lang:999) : la 5ᵉ ligne CONDITIONNELLE du panneau — un programme
 * à live() peint la frontière formante (jamais committée) ⇒ son AFFICHAGE n'est pas
 * replayable ; l'analyse confirmée, elle, le reste. */
const LIVE_BADGE = '⚠ contient live() → non-replayable';

export function createPreviewController(
  bridge: PreviewBridge,
  opts: {
    idleMs?: number;
    /** id de registre du preview (stable — le re-register remplace). */
    previewId?: string;
    /** horloge injectable (tests) — défaut setTimeout/clearTimeout. */
    setTimer?: (fn: () => void, ms: number) => unknown;
    clearTimer?: (t: unknown) => void;
  } = {},
): PreviewController {
  const idleMs = opts.idleMs ?? 120;
  const previewId = opts.previewId ?? '__preview';
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));

  let gen = 0;
  let timer: unknown = null;
  let disposed = false;
  let pendingSource: string | null = null;
  /** P3 : la source COMMITTÉE — l'ECHO d'analyse tardive (debounce core armé AVANT le clic
   * « Ajouter ») re-préviewait le même script À CÔTÉ de l'instance committée (double
   * affichage, course v1 latente exposée par format-avant-commit). setSource avale UN echo
   * identique post-commit, DANS UNE FENÊTRE BORNÉE (R-D : sans borne, une vraie re-frappe
   * identique bien plus tard se faisait avaler une fois — le debounce core est ~120 ms, la
   * fenêtre 800 ms le couvre large). */
  let lastCommitted: string | null = null;
  let echoTimer: unknown = null;
  const clearEcho = (): void => {
    if (echoTimer !== null) { clearTimer(echoTimer); echoTimer = null; }
    lastCommitted = null;
  };
  let lastAnalysis: Analysis | null = null;
  let status: PreviewStatus = 'idle';
  let errorCount = 0, warningCount = 0;
  let types: string[] = [];
  let instances = new Map<string, string>();               // type → instanceId
  let lastValidStale = false;
  let liveBadge = false;                                   // #8.4 : le register ok-courant porte un live() (badge garanties)
  let liveSeriesNames: string[] = [];                      // T7-PSL : les séries du/des sinks LIVE — la ligne ADDITIVE du panneau (le badge #8.4 reste inchangé, pin stable)
  let skippedCount = 0;                                    // sinks non-présentables ignorés (chip)
  let coneActive = false;                                  // P4 : la preview affiche un cône partiel
  let lastShown: string | null = null;                     // la source REGISTRÉE affichée (skip cône inchangé)
  const listeners = new Set<() => void>();
  const notify = (): void => { for (const cb of listeners) { try { cb(); } catch { /* listener fautif : jamais un throw */ } } };

  // ── item #2/B : la 5ᵉ ligne CONDITIONNELLE — un FAIT de gate, jamais une entrée statique ──
  /** la ligne `Byte-identique` ssi la gate I7 a CONCLU NON-VIDE pour le programme courant.
   * PULL-on-read : rien n'est stocké ici — state() relit le bridge, qui mappe l'id sur son
   * entrée COURANTE (une frappe = une entrée neuve) ⇒ aucun état à invalider, aucune course.
   * Fail-closed intégral : bridge sans gateFact / throw / fait null / gate VIDE (sinkColumns
   * 0 = zéro octet comparé, rien de prouvé — 150/272 du corpus doc) / bars non-fini (bridge
   * malformé) ⇒ pas de ligne. L'optDiag (optimiseur écarté, O0 gaté servi) est APPENDU —
   * son erreur de gate peut embarquer un nom de série (texte UTILISATEUR) ⇒ showForgedLong
   * à LA construction de la ligne (doctrine MT-SHOW, précédent T7-PSL rev-r1 B-1). */
  const byteLine = (): string | null => {
    if (!bridge.gateFact) return null;
    let f: ReturnType<NonNullable<PreviewBridge['gateFact']>>;
    try { f = bridge.gateFact(previewId); } catch { return null; }
    // garde SYMÉTRIQUE (r1 A-F3 / B-B8) : les DEUX champs interpolés doivent être des nombres
    // FINIS STRICTEMENT POSITIFS — « 0 barres × 2 col » serait une preuve affichée sur zéro
    // barre (le littéral {bars:0, sinkColumns>0} EXISTE : la gate par défaut d'un handle
    // attaché, wasm-run.ts — inatteignable des 3 chemins de kickCompile aujourd'hui, mais à
    // un refactor près) ; et Number.isFinite refuse SANS coercition tout non-number — un
    // toString hostile ne peut pas atteindre le template (MT-SHOW tenu pour les 2 champs).
    if (!f || !(Number.isFinite(f.bars) && f.bars > 0) || !(Number.isFinite(f.sinkColumns) && f.sinkColumns > 0)) return null;
    const diag = typeof f.optDiag === 'string' && f.optDiag !== '' ? ` — ${showForgedLong(f.optDiag)}` : '';
    return `Byte-identique (interp ≡ WASM : ${f.bars} barres × ${f.sinkColumns} col)${diag}`;
  };
  /** un règlement de compile a PU faire naître/mourir le fait — re-render quand le panneau
   * est visible (status ok) ET que la ligne AFFICHÉE change réellement (delta-guard, r1
   * A-F1) : notify() est le canal GÉNÉRAL — params-overlay y reconstruit son panneau
   * (innerHTML='', purge du patch de knob débouncé) et la sonde y ré-arme ses relectures.
   * Un règlement non-pertinent (lot de flotte — le PLUS fréquent —, autre script, même
   * fait re-réglé) ne doit donc RIEN tirer ; le pull-on-read rend le delta trivial.
   * Abonnement PARESSEUX (posé au 1er register ok, idempotent) : le bridge réel ne crée son
   * service qu'au premier register (« binaryen ne se charge JAMAIS au boot », editor-shell) —
   * s'abonner à la création du contrôleur forcerait cette création. Aucun règlement ne peut
   * précéder l'abonnement : il est posé dans la MÊME frame synchrone que le register qui
   * kicke la compile, dont le règlement est au mieux un microtask plus tard. */
  let lastShownByteLine: string | null = null;              // la dernière ligne LUE par state() — le delta du cb settle
  let offSettle: (() => void) | null = null;
  const ensureSettleSub = (): void => {
    if (offSettle !== null || disposed) return;
    try {
      offSettle = bridge.onCompileSettled?.(() => {
        if (disposed || status !== 'ok') return;            // state() rend [] là — rien à redessiner
        if (byteLine() === lastShownByteLine) return;       // règlement NON-PERTINENT : zéro re-render (r1 A-F1)
        notify();
      }) ?? null;
    } catch { offSettle = null; /* bridge fautif : le fait n'arrivera que tiré par un autre re-render */ }
  };

  const clearPending = (): void => { if (timer !== null) { clearTimer(timer); timer = null; } };

  /** retire les instances de preview (bridge best-effort — un throw est absorbé). */
  const removeAll = (): void => {
    for (const id of instances.values()) { try { bridge.removeInstance?.(id); } catch { /* bridge fautif */ } }
    instances = new Map();
    types = [];
    lastShown = null;
  };

  /** applique un register RÉUSSI : diff minimal des types (conservés in-place, disparus
   * retirés, nouveaux ajoutés — ROLLBACK des adds partiels, R-D) + invalidate. Partagé par
   * le chemin OK et le chemin CÔNE (P4) — un throw remonte à l'appelant. */
  const applyRegistered = (r: { types: string[]; skipped: string[] }): void => {
    const next = new Map<string, string>();
    const freshlyAdded: string[] = [];
    try {
      for (const t of r.types) {
        const existing = instances.get(t);
        if (existing !== undefined) next.set(t, existing);
        else { const id = bridge.addInstance(t); next.set(t, id); freshlyAdded.push(id); }
      }
    } catch (err) {
      for (const id of freshlyAdded) { try { bridge.removeInstance?.(id); } catch { /* bridge fautif */ } }
      throw err;
    }
    for (const [t, id] of instances) if (!next.has(t)) { try { bridge.removeInstance?.(id); } catch { /* bridge fautif */ } }
    instances = next;
    types = [...r.types];
    skippedCount = r.skipped.length;
    try { bridge.invalidate?.(); } catch { /* bridge fautif */ }
  };

  const run = (source: string, myGen: number): void => {
    if (myGen !== gen) return;                              // frappe depuis : tick périmé
    try {
      if (source.trim() === '') {                          // source vide : preview nettoyée
        removeAll();
        lastAnalysis = null;
        status = 'idle'; errorCount = 0; warningCount = 0; skippedCount = 0; lastValidStale = false; coneActive = false;
        notify();
        return;
      }
      const a = analyze(source);
      lastAnalysis = a;
      errorCount = a.errorCount; warningCount = a.warningCount;
      if (!a.ok) {
        // P4 : le CÔNE TYPABLE — les statements sains restent VIVANTS pendant l'édition ;
        // la dernière-valide ne sert de repli QUE si le cône est vide/non-présentable.
        try {
          const cone = coneOf(a);
          if (cone) {
            if (cone.source === lastShown) {               // cône INCHANGÉ : instances déjà justes
              status = 'error'; coneActive = true; lastValidStale = false;
              notify();
              return;
            }
            // GATE : jamais register une source qui ré-échoue (les approximations de coneOf
            // sont rendues SÛRES ici — au pire, repli)
            if (analyze(cone.source).ok) {
              const r = bridge.register(cone.source, previewId);
              if (r.ok) {
                applyRegistered(r);                        // un throw tombe au repli ci-dessous
                lastShown = cone.source;
                status = 'error'; coneActive = true; lastValidStale = false;
                notify();
                return;
              }
            }
          }
        } catch { /* cône fautif (bridge/apply) ⇒ repli dernière-valide */ }
        status = 'error';
        coneActive = false;
        lastValidStale = instances.size > 0;
        notify();
        return;
      }
      coneActive = false;
      const r = bridge.register(source, previewId);
      if (!r.ok) {                                          // refus compile (frontière service)
        status = 'error';
        errorCount = Math.max(errorCount, r.diagnostics.filter((d) => d.severity === 'error').length);
        lastValidStale = instances.size > 0;
        notify();
        return;
      }
      // diff minimal des types (applyRegistered : conservés in-place, rollback R-D des adds
      // partiels — un throw tombe au catch externe : error, dernière valide gardée)
      applyRegistered(r);
      lastShown = source;
      ensureSettleSub(); // item #2/B : le service existe (le register vient d'aboutir) — le chemin ok suffit, seul lui affiche le panneau
      liveBadge = r.hasLive === true; // #8.4 : posé au SEUL chemin ok — les garanties ne s'affichent que là
      liveSeriesNames = liveBadge && r.liveSeries ? [...r.liveSeries] : []; // T7-PSL : les noms par série (bridge legacy sans le champ = ligne omise)
      status = 'ok';
      lastValidStale = false;
      notify();
    } catch (err) {                                         // contrat : JAMAIS un throw ne sort
      void err;
      status = 'error';
      lastValidStale = instances.size > 0;
      notify();
    }
  };

  return {
    setSource(source: string): void {
      if (disposed) return;                                 // contrôleur terminal (R-A) : jamais ré-armé
      if (source === lastCommitted) { clearEcho(); return; } // l'echo post-commit (UN seul, fenêtré)
      clearEcho();
      pendingSource = source;
      gen++;
      const myGen = gen;
      clearPending();
      status = 'checking';
      notify();
      timer = setTimer(() => { timer = null; run(source, myGen); }, idleMs);
    },
    flush(): void {
      if (disposed || pendingSource === null) return;       // R-B : terminal AUSSI sur le chemin explicite
      clearPending();
      run(pendingSource, gen);
    },
    state(): PreviewState {
      // item #2/B — l'ORDRE est celui de la spec (:999) : les ✓ statiques, PUIS le fait
      // Byte-identique quand il est établi, PUIS le ⚠ live et sa ligne per-série.
      // ⚠ le `status === 'ok' ?` devant byteLine() n'est PAS redondant : c'est le SEUL
      // gardien de la PARESSE de gateFact (realBridge.gateFact → ensureService() — un
      // state() au boot créerait le service ; r1 A-F2, mutant GUARB-lazy-drop).
      const bl = status === 'ok' ? byteLine() : null;
      lastShownByteLine = bl;                               // le delta du cb settle compare à CE qui a été servi
      return { status, errorCount, warningCount, skippedCount, cone: coneActive, types: [...types], instances: [...instances.values()], guarantees: status === 'ok' ? [...GUARANTEES, ...(bl !== null ? [bl] : []), ...(liveBadge ? [LIVE_BADGE, ...(liveSeriesNames.length ? [`séries live : ${liveSeriesNames.map(showForged).join(', ')}`] : [])] : [])] : [], lastValidStale };
    },
    analysis: () => lastAnalysis,
    inputParams(): InputParam[] {
      if (disposed) return [];
      const seen = new Set<string>();
      const out: InputParam[] = [];
      for (const t of types) {
        let ps: InputParam[] | null = null;
        try { ps = bridge.inputParamsOf?.(t) ?? null; } catch { ps = null; }   // bridge fautif ⇒ muet
        if (!Array.isArray(ps)) continue;
        for (const p of ps) if (!seen.has(p.key)) { seen.add(p.key); out.push(p); }
      }
      // tri (from, id NUMÉRIQUE) — 'k10' < 'k2' en lexicographique, jamais trier les clés en texte
      const idNum = (k: string): number => Number(k.slice(1));
      return out.sort((a, b) => a.from - b.from || idNum(a.key) - idNum(b.key));
    },
    updateParams(patch: Record<string, number>): void {
      if (disposed || !patch || Object.keys(patch).length === 0) return;
      for (const id of instances.values()) { try { bridge.updateInstance?.(id, patch); } catch { /* bridge fautif */ } }
    },
    addToChart(userId: string, cfg?: Record<string, number>) {
      if (disposed) return { ok: false as const, diagnostics: [{ code: 'ErrDisposed', severity: 'error' as const, message: 'preview disposée', from: 0, to: 0 }] }; // R-B : terminal
      const source = pendingSource ?? '';
      if (source.trim() === '') return { ok: false as const, diagnostics: [{ code: 'ErrEmpty', severity: 'error' as const, message: 'script vide', from: 0, to: 0 }] };
      const initCfg = cfg && Object.keys(cfg).length ? cfg : undefined;        // {} ⇒ défauts purs
      const added: string[] = [];
      try {
        const r = bridge.register(source, userId);
        if (!r.ok) return r;
        for (const t of r.types) added.push(bridge.addInstance(t, initCfg)); // incrémental : rollback-able (R-D)
        removeAll();                                        // le commit REMPLACE la preview
        // ★ R-A/R-B : un tick idle EN VOL — timer OU flush() explicite — re-créerait la preview
        // À CÔTÉ de l'instance committée (double affichage) : on invalide le tick ET la source
        // en attente ; la prochaine FRAPPE ré-arme normalement.
        clearPending();
        gen++;
        pendingSource = null;
        clearEcho();                                        // un commit précédent n'a plus d'echo à avaler
        lastCommitted = source;                             // P3 : l'echo d'analyse tardive sera avalé…
        echoTimer = setTimer(() => { echoTimer = null; lastCommitted = null; }, 800); // …dans la fenêtre SEULE
        status = 'idle';
        lastValidStale = false;
        notify();
        return { ok: true as const, types: r.types, skipped: r.skipped, instances: added };
      } catch {
        // ★ R-D : rollback des instances PARTIELLEMENT ajoutées (sinon orphelines au chart)
        for (const id of added) { try { bridge.removeInstance?.(id); } catch { /* bridge fautif */ } }
        return { ok: false as const, diagnostics: [{ code: 'ErrHost', severity: 'error' as const, message: 'chart indisponible (bridge fautif)', from: 0, to: 0 }] };
      }
    },
    onChange(cb: () => void): () => void {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
    dispose(): void {
      disposed = true;                                      // terminal (R-A)
      try { offSettle?.(); } catch { /* bridge fautif */ }  // item #2/B : plus de re-render sur règlement
      offSettle = null;
      clearPending();
      clearEcho();
      gen++;                                                // invalide tout tick en vol
      removeAll();
      listeners.clear();
      status = 'idle';
      coneActive = false;
    },
  };
}
