// src/flux/display/flux-chart-wiring.ts — S4 : la glue chart ⇄ service flux (activation flotte).
//
// Les deux fils du câblage prod, SANS import chart (flux est T4, chart T3 — on parle au
// bridge window.ChartPage, jamais par un edge ESM montant) :
//   1. INSTANCES CO-ACTIVES → service.setActive : à chaque 'instancesChanged' (add/remove/
//      update/applyLayout), l'ensemble des instances est re-déclaré ; le service filtre ses
//      defs flux et (ré)acquiert le set M2b-2 — les runners batch routent alors par le module
//      de set, et sa branche flotte (§10.5) sous capacité réelle (COI + cœurs).
//   2. REPAINT (le côté pull du contrat push+repaint) : au lot flotte résolu, le service a
//      invalidé les caches de run puis appelle ce callback — invalidate() + resize(), la MÊME
//      paire que le port.reRender du host indicateurs (frame invalidé + render planifié) ; le
//      chart re-pull et le memo flotte sert. Précédent in-repo : le host MTF (compute async →
//      reRender → re-pull du once-cache), exactement ce patron.
//
// Les rafales d'événements sont DÉBOUNCÉES en trailing (défaut 150 ms, injectable) : un
// applyLayout émet N fois et un drag de knob émet une valeur PAR PAS — chaque valeur
// transitoire déclarerait un ensemble distinct (clé canonique différente) et acquerrait un
// set (compiles worker gâchées). Le debounce ne retarde que l'OPTIMISATION (le set/flotte) —
// jamais le rendu : le chemin solo/interp sert pendant ce temps, et setActive reste no-op à
// ensemble inchangé. Toute la surface est TOTALE : un bridge partiel (page sans chart,
// harnais de test) dégrade en no-op, jamais un throw.

import type { FluxService, FluxAssetSource, FluxAssetBundle } from './flux-service.ts';
import { internalOf } from '../../chart/internal-registry.ts';   // B3-c: listInstances lives on the privileged surface
import { getAssetSeries } from '../../chart-ui/data-layer-registry.ts'; // O1 : LE seam data-layer (T2 sans-import — importable légalement de partout, doctrine du registre)

/** La surface ChartPage minimale consommée (bridge window — contrat public de chart/index.ts).
 * Tout est optionnel : la glue se dégrade proprement sur un bridge partiel. */
export interface FluxChartBridge {
  /** instantané des instances vivantes ({ type, cfg, visible }, ordre de rendu). */
  listInstances?(): ReadonlyArray<{ type: string; cfg?: unknown; visible?: boolean }>;
  /** bus d'événements d'instance — 'instancesChanged' est émis SYNCHRONEMENT sur add/remove/update/applyLayout. */
  subscribe?(event: string, cb: () => void): () => void;
  /** jette le frame snapshot : le PROCHAIN render est un full renderInto (re-pull indicateurs). */
  invalidate?(): void;
  /** planifie un render à la taille courante. */
  resize?(): void;
}

/** Câble un service flux au chart : sync initial + re-déclaration à chaque 'instancesChanged',
 * débouncée trailing (opts.debounceMs, défaut 150 — chaque émission REPOUSSE le timer : une
 * rafale/un drag ne déclare qu'une fois, à l'accalmie). Rend le décâblage (idempotent) —
 * annule le timer, désabonne ET relâche le set actif (setActive([])) — ou NULL si rien n'a
 * pu être câblé (bridge inutilisable) : l'appelant peut re-tenter plus tard
 * (`unwire ??= wireFluxToChart(...)` re-évalue tant que c'est null). */
export function wireFluxToChart(service: FluxService, chart: FluxChartBridge | undefined, opts?: { debounceMs?: number }): (() => void) | null {
  if (!chart || typeof chart.subscribe !== 'function') return null;
  // B3-c: listInstances lives on the PRIVILEGED surface of a live createChart api (internalOf);
  // a raw listInstances-bearing source (the S4 test fakes / a BYO adapter) still wires directly.
  let list;
  if (typeof chart.listInstances === 'function') list = chart.listInstances.bind(chart);
  else { try { const internal = internalOf(chart); list = () => internal.listInstances(); } catch { return null; } }
  const delay = opts?.debounceMs ?? 150;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const sync = () => {
    timer = undefined;
    if (disposed) return;
    // un listInstances hôte qui jette ne casse ni le bus d'événements ni la glue — l'ensemble
    // courant reste en place, la prochaine émission retentera
    try { service.setActive(list()); } catch { /* dégradation : re-sync à l'émission suivante */ }
  };
  const schedule = () => {
    if (disposed) return;
    if (timer !== undefined) clearTimeout(timer); // trailing : la rafale repousse, l'accalmie déclare
    timer = setTimeout(sync, delay);
  };
  let off: (() => void) | undefined;
  try { off = chart.subscribe('instancesChanged', schedule); } catch { return null; }
  schedule(); // l'état initial : des instances flux peuvent précéder le câblage (layout persisté)
  return () => {
    if (disposed) return;
    disposed = true;
    if (timer !== undefined) { clearTimeout(timer); timer = undefined; }
    try { off?.(); } catch { /* désabonnement hôte défaillant : plus rien à faire */ }
    try { service.setActive([]); } catch { /* service déjà disposé : le routage est déjà éteint */ }
  };
}

/** O1 : la SOURCE D'ACTIFS PROD de `series("id")` — le data-layer AssetSeries (la MÊME LRU
 * session que le chart et compare-series, `ensure(asset, tf)`) au TF COURANT du chart. Les
 * ids DSL vivent dans le namespace provider (celui de setAsset/addCompare). Duck-TOTAL
 * (patron bridge) : page sans data-layer / bridge partiel / série malformée = source vide
 * (na côté moteur), jamais un throw. `ensure` est ASYNC : seriesOf rend null et KICK le
 * fetch ; au règlement → cbs (le service bump sa génération + repaint, le re-pull sert).
 * Une clé en échec reste 'failed' (AUCUNE re-tentative par pull — une typo user ne martèle
 * pas le réseau) jusqu'au `dataChanged` du chart (tf-switch, live-append, switch d'actif :
 * patron reloadCompares), qui PURGE le cache et notifie. Le tf courant et le pas du chart
 * viennent de la série PRINCIPALE (liveSeries() duck {tf, st} — hybride B3-c : duck-first,
 * puis la surface privilégiée internalOf). */
export function windowAssetSource(getChart: () => FluxChartBridge | undefined): FluxAssetSource & { dispose(): void } {
  const cache = new Map<string, FluxAssetBundle | 'pending' | 'failed'>();
  const cbs = new Set<() => void>();
  const fire = (): void => { for (const cb of cbs) { try { cb(); } catch { /* abonné défaillant : les autres notifient */ } } };
  const mainSeries = (): { tf: string; st: number } | null => {
    try {
      const chart = getChart();
      if (!chart) return null;
      const raw = (chart as { liveSeries?: () => unknown }).liveSeries;
      const s = (typeof raw === 'function' ? raw.call(chart) : internalOf(chart).liveSeries()) as { tf?: unknown; st?: unknown } | null;
      const tf = s && typeof s.tf === 'string' && s.tf ? s.tf : null;
      const st = s && typeof s.st === 'number' && Number.isFinite(s.st) && s.st > 0 ? s.st : NaN;
      return tf ? { tf, st } : null;
    } catch { return null; } // bridge partiel / internal non lié : pas de tf ⇒ source muette
  };
  /** ChartSeries (data-layer) → bundle BRUT du service — duck re-validé champ à champ ;
   * time MATÉRIALISÉ (instantané STABLE : un live-append du data-layer RÉALLOUE la série,
   * nos colonnes référencées restent figées — le refresh passe par dataChanged→purge). */
  const toBundle = (s: unknown): FluxAssetBundle | null => {
    const x = s as { bars?: { o?: unknown; h?: unknown; l?: unknown; c?: unknown }; vol?: unknown; timeAt?: unknown; st?: unknown } | null;
    if (!x || typeof x !== 'object' || !x.bars) return null;
    const b = x.bars;
    if (!(b.o instanceof Float64Array) || !(b.h instanceof Float64Array) || !(b.l instanceof Float64Array) || !(b.c instanceof Float64Array)) return null;
    const st = typeof x.st === 'number' && Number.isFinite(x.st) && x.st > 0 ? x.st : NaN;
    if (!Number.isFinite(st)) return null;
    const n = b.c.length;
    const time = new Float64Array(n);
    if (typeof x.timeAt === 'function') { try { for (let i = 0; i < n; i++) time[i] = (x.timeAt as (i: number) => number)(i); } catch { return null; } }
    else time.fill(NaN); // pas de temps = pas d'as-of décidable (asofAlign rend na — Total)
    const volume = x.vol instanceof Float64Array ? x.vol : new Float64Array(n).fill(NaN);
    return { time, open: b.o, high: b.h, low: b.l, close: b.c, volume, stepSec: st };
  };
  // dataChanged du chart (tf-switch / live-append / switch d'actif) : les séries chargées
  // sont potentiellement périmées — purge + notification (le service ré-alignera au re-pull ;
  // ensure() re-sert du LRU session chaud, coût ~µs par clé).
  let offData: (() => void) | undefined;
  try { offData = getChart()?.subscribe?.('dataChanged', () => { cache.clear(); fire(); }); } catch { /* bus absent : cache figé jusqu'au dispose (dégradation) */ }
  return {
    seriesOf(key: string): FluxAssetBundle | null {
      if (typeof key !== 'string' || !key) return null;
      const main = mainSeries();
      if (!main) return null;
      const ck = key + '\u0000' + main.tf; // séparateur hors-namespace provider
      const e = cache.get(ck);
      if (e !== undefined) return typeof e === 'object' ? e : null; // bundle | pending/failed→null
      cache.set(ck, 'pending');
      try {
        const layer = getAssetSeries() as { ensure?: (a: string, tf: string) => unknown } | null;
        void Promise.resolve(layer?.ensure?.(key, main.tf)).then(
          (s) => { cache.set(ck, toBundle(s) ?? 'failed'); fire(); },
          () => { cache.set(ck, 'failed'); fire(); }, // échec de fetch : 'failed' stable jusqu'au dataChanged
        );
      } catch { cache.set(ck, 'failed'); }
      return null;
    },
    chartStepSec(): number {
      const main = mainSeries();
      return main && Number.isFinite(main.st) ? main.st : NaN;
    },
    onSettle(cb: () => void): () => void {
      cbs.add(cb);
      return () => cbs.delete(cb);
    },
    dispose(): void {
      try { offData?.(); } catch { /* bus hôte défaillant */ }
      offData = undefined;
      cbs.clear();
      cache.clear();
    },
  };
}

/** Le repaint hôte du contrat push+repaint : frame invalidé + render planifié — résolu à
 * L'APPEL (getter), le lot flotte peut se régler bien après la création du service. */
export function chartRepaintOf(getChart: () => FluxChartBridge | undefined): () => void {
  return () => {
    try {
      const chart = getChart();
      // B3-c : invalidate vit sur la surface PRIVILÉGIÉE d'une vraie api createChart ; une source
      // brute (fakes S4 / BYO) qui porte invalidate directement câble en duck-first — MÊME hybride
      // que la jambe listInstances. (L'optional-chain public seul était devenu une jambe MORTE.)
      if (chart && typeof (chart as { invalidate?: unknown }).invalidate === 'function') (chart as { invalidate: () => void }).invalidate();
      else if (chart) { try { internalOf(chart).invalidate(); } catch { /* raw source sans surface liée : resize seul (hostRelayout invalide déjà) */ } }
      chart?.resize?.();
    } catch { /* chart démonté entre-temps : le memo servira au prochain pull naturel */ }
  };
}
