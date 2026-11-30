// src/flux/display/flux-service.ts — P2 étape 6 : le service de compilation navigateur.
//
// DESIGN-flux-wasm-runtime §1 : le main thread ORCHESTRE — il n'importe JAMAIS binaryen.
// Un script enregistré sert IMMÉDIATEMENT via l'interpréteur (le chemin étape-4, citoyen
// prouvé) ; le service lance la compilation en Worker (compile + gate I7 atomiques) et
// UPGRADE silencieusement : le wasmRunner injecté dans indicator.ts sert le module gaté
// dès qu'il existe — mêmes octets par I7, l'upgrade est INVISIBLE (aucun re-render requis).
//
// CACHES ÉTAGÉS (mémoïsation owner) :
//   mem     : Map par (script, cfg, bucket) — instances attachées, hit synchrone (runner) ;
//             la toolchain y est INVARIANTE (durée de vie = process) ⇒ pas dans la clé mem.
//   modules : Q2 (P1.4) — LRU par service, clé canonique L2 → {WebAssembly.Module, bytes,
//             meta, gate} ; ré-instancier le MÊME Module = NativeModule partagé (TurboFan
//             retenu, instance CHAUDE, zéro recompile) — servi AVANT l'IDB.
//   IDB     : toolchainCacheKey(programme·cfg, mode, bucket, nMax) → {bytes, meta, gate,
//             bytesSha} — survit aux sessions ; SEULS des artefacts gate-passés y entrent
//             (écrits après un transport ok). La clé CANONIQUE (verrou L2, limits.ts) porte
//             la toolchain ENTIÈRE : tout upgrade invalide naturellement. Intégrité sha
//             vérifiée EN TÂCHE DE FOND au hit (mismatch/record pré-Q2 ⇒ éviction).
//   run     : le cache de run partagé vit dans indicator.ts (runFor, opt-in cols.rev).
// Un échec de compile/gate est mémoïsé aussi (déterministe : même clé ⇒ même refus) —
// l'interpréteur continue de servir, c'est I7 qui fait son travail.
//
// def.live (descripteur 'recursive' engine-core) : make(cfg) = instance LIVE DÉDIÉE par
// cfg (jamais l'instance batch — run() RESET l'état) ou null ⇒ engine-core retombe en
// batch PAR INSTANCE ; le checkpoint = snapshot/restore de la région d'état (memcpy,
// prouvé portable à l'étape 5) — le restore INTÉGRAL rend le partage d'une instance live
// entre plusieurs pulls/instances de chart SÛR par construction.

import { registerFluxIndicator, sourceToDag } from './indicator.ts';
import type { WasmRunner, WasmRunnerTick, FluxDefMeta, AssetsHook } from './indicator.ts';
import type { Bar } from '../lang/interp-live.ts'; // T7.h/i : le bar de l'ABI advance (assets per-barre compris)
import { requiredAssets } from '../lang/dag.ts'; // O1 : skip du live REC pour un def à actifs (D8)
import { asofAlignBars } from '../lang/asof.ts'; // O1 : LE contrat d'alignement moteur (§8.5(b) close-gaté — PAS l'alignAsOf du compare, sémantique distincte)
import type { AssetBars } from '../lang/interp.ts';
import { probeFleetCapability } from './fleet-probe.ts';
import type { Diagnostic } from '../lang/infer.ts';
import { attachCompiledFlux } from '../lang/wasm-run.ts';
import type { CompiledFlux, CompiledMeta, WasmSink } from '../lang/wasm-run.ts';
import { toDisplaySinks } from '../lang/sink-f32.ts';
import { COLOR_RGB, COLOR_A, colorRgbOf, colorAlphaOf } from '../../indicators/color-split.ts'; // S11 : le transport SANS PERTE de la couleur par les colonnes f32 du moteur
import { N_ACTIVE_MAX, THRESHOLD_CU, N_MAX, toolchainCacheKey } from '../lang/limits.ts';
import type { DisplaySink } from '../lang/sink-f32.ts';
import type { FluxCompileRequest, FluxCompileResponse } from './flux-compiler-worker.ts';
// ── pipeline DAG main-thread de la FLOTTE (S1e, design §10.5) : TOUS binaryen-free —
// seul compileDagWasm tire binaryen et il reste au worker (mode {set, partition:true}).
import { mergeDags } from '../lang/opt.ts';
import { costOfDag } from '../lang/cost.ts';
import { planSchedule } from '../lang/scheduler.ts';
import { spawnFleetBrowser } from './mw-fleet-browser.ts';
import type { BrowserWorkerLike } from './mw-fleet-browser.ts';
import type { Fleet, FleetTask } from '../lang/workers.ts'; // import TYPE : effacé au build (aucun couplage runtime à node:worker_threads)
import type { BarData } from '../lang/interp.ts';

export type CompileTransport = (req: Omit<FluxCompileRequest, 'reqId'>) => Promise<FluxCompileResponse>;

/** Capacité FLOTTE multi-worker (S1e, design §10.5) — INJECTABLE : node-test n'a ni
 * `crossOriginIsolated` ni Worker DOM, les tests forcent `{enabled, workers, WorkerCtor}`
 * pour prouver le 1≡N sans navigateur. Le défaut est la sonde RÉELLE du navigateur. */
export interface FluxFleetCapability {
  /** flotte autorisée — sonde réelle : crossOriginIsolated === true && hardwareConcurrency > 1. */
  enabled: boolean;
  /** workers de la flotte — défaut réel : hardwareConcurrency−1 (le main reste servi), clampé 1..8. */
  workers: number;
  /** seuil d'activation en cu TOTAUX (coût M3a mergé × barres) — défaut THRESHOLD_CU ;
   * les tests le forcent à 0 pour exercer la flotte sur de petits corpus. */
  thresholdCu?: number;
  /** timeout de lot FIXE (tests) — défaut : dérivé du coût (marge ×20, plancher 500 ms). */
  batchTimeoutMs?: number;
  /** seam de test : constructeur de Worker injecté (transmis à spawnFleetBrowser). */
  WorkerCtor?: new (url: URL | string, o?: { type: 'module' }) => BrowserWorkerLike;
  /** URL du worker MW (défaut : l'entrée S1b — réécrite par le build, WORKER_IMPORTERS). */
  workerUrl?: URL | string;
}

/** O1 multi-actifs : série BRUTE d'un actif (colonnes NON alignées, longueur libre) + son pas
 * de barre — l'aligneur du service en dérive les colonnes as-of (asofAlignBars, contrat moteur
 * §8.5(b) close-gaté). La FORME est re-validée à la frontière (source hôte = non fiable). */
export interface FluxAssetBundle {
  time: Float64Array; open: Float64Array; high: Float64Array; low: Float64Array; close: Float64Array; volume: Float64Array;
  /** pas de barre (secondes) de la série CHARGÉE — définit ses clôtures `open + step`. */
  stepSec: number;
}

/** O1 : la SOURCE de données d'actifs injectée par l'hôte (duck-typée, patron bridge —
 * l'impl prod vit dans flux-chart-wiring sur le data-layer AssetSeries ; les tests injectent
 * une fake). TOUTES les frontières sont traitées non-fiables (try/catch + re-validation). */
export interface FluxAssetSource {
  /** série d'un actif au tf courant du chart — null = pas (encore) disponible : la source
   * lance/poursuit son fetch et NOTIFIE via onSettle à chaque règlement. */
  seriesOf(key: string): FluxAssetBundle | null;
  /** pas de barre (secondes) du CHART courant — la grille des clôtures d'alignement. */
  chartStepSec(): number;
  /** abonnement aux règlements/invalidations (fetch abouti, tf-switch) ; rend le désabonnement.
   * Le service bump alors sa génération d'actifs (invalidation par clé de cache) + repaint. */
  onSettle(cb: () => void): () => void;
}

export interface FluxServiceOpts {
  /** transport de compilation — défaut : worker lazy (navigateur). Les tests injectent
   * un appel direct à handleCompile (compile+gate réels, en-process). */
  transport?: CompileTransport;
  /** fabrique IndexedDB — défaut : globalThis.indexedDB ; null = cache mémoire seul. */
  idb?: IDBFactory | null;
  /** URL du worker (défaut : ./flux-compiler-worker.ts relatif à ce module). */
  workerUrl?: URL;
  /** terminaison du POOL de workers après inactivité (binaryen retient ~10-20 Mo chacun). */
  workerIdleMs?: number;
  /** délai par-requête worker (défaut 90 s ; hook de test — un worker muet ⇒ transitoire). */
  workerReqTimeoutMs?: number;
  /** P3.5 : taille du pool de compile-workers — défaut AUTO (4 si hardwareConcurrency ≥ 8,
   * sinon 2 : le cap mobile du ruling owner). Le pool est lazy à croissance sur contention
   * (charge séquentielle = 1 worker vivant). */
  compileWorkers?: number;
  /** seam de test P3.5 : constructeur de Worker du transport de compilation. */
  compileWorkerCtor?: CompileWorkerCtor;
  /** capacité flotte (S1e) : objet ou sonde paresseuse — défaut : la sonde réelle. */
  fleet?: FluxFleetCapability | (() => FluxFleetCapability);
  /** S4 (contrat push+repaint de la flotte) : callback hôte appelé quand un résultat ASYNC
   * devient servable — au lot flotte RÉSOLU, après invalidation des caches de run des membres.
   * L'hôte doit re-puller (invalider son frame + re-render) : le re-pull re-traverse
   * compute → runFor et le memo flotte sert alors (fleetServes). Jamais appelé sur un lot
   * échoué (le mono en cache reste le bon service) ni après dispose. */
  repaint?: () => void;
  /** Q2 : borne LRU du cache de MODULES in-process (défaut 32, catalogue P1.4 : +0.5-2 Mo
   * par entrée retenue) — seam de test (les tests d'éviction forcent une petite borne). */
  moduleCacheCap?: number;
  /** O1 multi-actifs : source de séries d'actifs de l'hôte (`series("id")` du DSL). Absente,
   * un def à actifs sert du na partout (contrat moteur « pas de donnée ») — jamais un throw. */
  assetSource?: FluxAssetSource;
}

export interface FluxServiceStats {
  compiles: number;
  memHits: number;
  idbHits: number;
  runnerServes: number;
  runnerMisses: number;
  failed: number;
  liveMakes: number;
  liveNulls: number;
  /** runs RÉELS du module de set (M2b-2) — N runnerFor au même (rev, n) = 1 run. */
  setRuns: number;
  /** lots FLOTTE aboutis (S1e) — un lot = toutes les tâches du set à un tick. */
  fleetRuns: number;
  /** tranches servies depuis le MEMO flotte (S1e) — le témoin que le chemin flotte a
   * réellement servi (les octets seuls ne le prouvent pas : mono ≡ flotte par 1≡N). */
  fleetServes: number;
  /** retombées mergé-mono d'un tick flotte (erreur de lot, spawn impossible, réponse
   * incohérente) — bruyant ICI, silencieux pour l'utilisateur (design §10.5). */
  fleetFallbacks: number;
  /** SetEntry retenues à l'instant T (S4) — le témoin de la borne LRU MAX_SET_ENTRIES
   * (setActive pilote acquireSet depuis les éditions user : sans borne, croissance à vie). */
  setEntries: number;
  /** CfgSlots solo retenus à l'instant T (Σ scripts) — le témoin de MAX_CFG_SLOTS (même
   * classe : un drag de knob kickait une compile retenue à vie PAR VALEUR transitoire). */
  cfgSlots: number;
  /** Q2 : attaches servies depuis le cache de MODULES in-process (Module réutilisé —
   * zéro recompile, instance chaude). */
  moduleCacheHits: number;
  /** Q2 : records IDB ÉVINCÉS par la vérification d'intégrité différée (sha mismatch
   * ou record d'avant Q2 sans sha). */
  integrityEvictions: number;
  /** Q1 (P1.5, retrofit vague-2) : runs invoqués AVEC un jeton dataRev (le skip effectif du
   * bitCopy vit dans le handle — même jeton + même n ; ce compteur trace le CÂBLAGE). */
  dataRevRuns: number;
  /** Télémétrie de VISIBILITÉ step-0 (catalogue item 18 « Step 0 is free » + Decision record
   * « now » — décide si le partial-run [÷2-4 mergé multi-pane] mérite son ruling owner).
   * Instantané du dernier setActive : instances FLUX déclarées / cachées (visible === false). */
  visActiveTotal: number;
  visActiveHidden: number;
  /** Cumulés (ratio caché = visHiddenAccum / visTotalAccum sur la session). */
  visSamples: number;
  visTotalAccum: number;
  visHiddenAccum: number;
  /** O1 : alignements as-of RÉELS (un par (cols, rev, gen, clé) — les hits du memo n'y comptent pas). */
  assetAligns: number;
  /** O1 : clés d'actif demandées NON résolues au moment du calcul (source vide/bundle malformé) —
   * comptées au premier calcul par (cols, rev, gen), na servi (contrat « pas de donnée »). */
  assetMisses: number;
  /** O1 : règlements de la source (onSettle) — chaque bump invalide par CLÉ de cache neuve + repaint. */
  assetSettles: number;
  /** O1 (D8) : defs à actifs SANS live REC attaché (v1 : le batch memoïsé sert les mêmes octets ;
   * l'as-of live par curseur = différé T7). */
  assetLiveSkips: number;
}

interface CfgSlot {
  state: 'pending' | 'ready' | 'failed';
  mod?: CompiledFlux;     // instance BATCH (runner)
  liveMod?: CompiledFlux; // instance LIVE dédiée (REC) — jamais la même que batch
  error?: string;
  bucket: number;
  /** Q2 : clé canonique de l'artefact (L2) — l'attache LIVE ré-instancie depuis le cache
   * de modules via cette clé (Module chaud) au lieu de recompiler les octets. */
  key?: string;
  /** item #2/B : diagnostic d'optimiseur écarté (wasm.ts fallback O0 — les octets SERVIS
   * restent gatés) — posé au SEUL chemin transport-frais, JAMAIS persisté (IDB/modCache :
   * un diagnostic par-compile ; l'artefact caché a été gaté O0 à sa production, son
   * optDiag éventuel a été rapporté par la session qui a compilé). Avant B il était PERDU
   * (mesuré `grep -c optDiag` = 0 dans ce fichier — GUAR-i7-mesure §2.3). */
  optDiag?: string;
}

interface ScriptEntry {
  source: string;
  hash: Promise<string>;
  byCfg: Map<string, CfgSlot>;
  lastBars: number;
}

const te = new TextEncoder();
async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', te.encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function bucketOf(n: number): number {
  let b = 2048;
  while (b < n) b *= 2;
  return b;
}

/** S4-P2 : la borne de KICK du chemin live fenêtré — une fenêtre K=1 réelle tient dans 4096
 * (visible + 2·overscan ≤ ~3600 sur écran large) ; au-delà (fullSpan, lodK>1) c'est le régime
 * BATCH qui sert (son runner size par n) — le live ne kicke JAMAIS une compile géante. */
const WINDOW_BUCKET_MAX = 4096;

function inputsKeyOf(overrides: ReadonlyMap<number, number>): string {
  return [...overrides.entries()].sort((a, b) => a[0] - b[0]).map(([id, v]) => `${id}:${v}`).join('|');
}

/** attache TOTALE : `new Uint8Array(bytes)` jette sur un `bytes` non-coercible (bigint/symbol
 * — un transport injecté ou un enregistrement IDB altéré qui VIOLE `bytes: ArrayBuffer`,
 * 4e frère de la lignée transport pass-4). Rendre null au lieu de jeter ⇒ jamais un rejet
 * non-géré dans la promesse trackée de kickCompile ; le caller retombe en transitoire/miss.
 * `precompiled` (Q2) : Module déjà compilé de CES octets (même entrée de cache) — un Module
 * forgé/incohérent jette à l'instanciation ⇒ null, même dégradation propre. */
function safeAttach(bytes: unknown, meta: CompiledMeta, precompiled?: WebAssembly.Module): ReturnType<typeof attachCompiledFlux> | null {
  try { return attachCompiledFlux(new Uint8Array(bytes as ArrayBuffer), meta, undefined, undefined, precompiled); } catch { return null; }
}

/** compile un WebAssembly.Module TOTAL (octets forgés/invalides ⇒ null, jamais un throw). */
/** P3.4 (Slice F, no-sync-compile) : compile ASYNC hors main-thread-freeze — le chemin
 * IDB (layout restore, duplication de pane) compilait via le CONSTRUCTEUR sync (5-30 ms
 * de gel sur un mergé). WebAssembly.compile rend la main pendant la compilation ; les
 * échecs restent des miss propres (null), jamais un throw. */
async function safeModuleAsync(bytes: unknown): Promise<WebAssembly.Module | null> {
  try { return await WebAssembly.compile(new Uint8Array(bytes as ArrayBuffer)); } catch { return null; }
}

/** sha-256 hex d'un buffer d'octets (intégrité IDB — Q2). */
async function shaOfBytes(bytes: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function overridesOf(cfg: Record<string, number> | undefined, inputIds: number[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const id of inputIds) {
    const v = cfg && cfg['k' + id];
    if (typeof v === 'number' && Number.isFinite(v)) m.set(id, v);
  }
  return m;
}

// ── flotte (S1e) : timeout de lot + recomposition par sink ──────────────────

/** timeout d'UN lot flotte dérivé du travail estimé (cu totaux, modèle M3a 1 cu ≡ 0.22 ns) :
 * l'estimation mono en ms × marge ×20 (couvre l'instanciation wasm par tâche, la copie SAB,
 * le postMessage et un CPU chargé), plancher 500 ms (le dispatch seul sous charge). Un lot
 * qui dépasse ÇA est bien PENDU (design §10.5) — reject nommé puis reset global. */
function timeoutForWork(totalCu: number): number {
  const monoMs = totalCu * 0.22e-6; // cu → ns → ms
  return Math.max(500, Math.ceil(monoMs * 20));
}

/** une tâche du slot PARTITIONNÉ (S1e) — la forme VALIDÉE de FluxCompiledTask, bytes en vue. */
interface PartTask { bytes: Uint8Array; module?: WebAssembly.Module; meta: CompiledMeta; sinkIdxs: number[]; cost: number; knobs: Array<[number, number]> } // P2.12 : module transporté

interface PartSlot {
  state: 'pending' | 'ready' | 'failed';
  bucket: number;
  tasks?: PartTask[];
  slices?: Array<{ sinkStart: number; sinkCount: number }>;
  /** sink du dag mergé → [tâche, position locale] (précalculé au ready) — la recomposition. */
  ownerOf?: Array<[number, number]>;
  /** plan LPT figé au ready (workers de la capacité — stables pour la session). */
  assignment?: number[];
  /** Σ coûts M3a par barre des tâches (cu/barre) — dérive le timeout du lot (× n). */
  totalCost?: number;
  /** T7-SAB : union TRIÉE des meta.assetKeys des tâches (calculée au ready) — pilote
   * l'enrichissement du lot (enrichAssets au kick) et le conditionnement agen du memo. */
  assetUnion?: string[];
  error?: string;
}

/** colonnes par TÂCHE → sinks du dag MERGÉ (mécanique du harnais MW-0, assertByteExact) :
 * chaque sink appartient à EXACTEMENT une tâche ; sa méta (s/label/kinds/names) vient de la
 * tâche propriétaire. Toute incohérence d'arité rend null — un résultat de flotte forgé ne
 * démuxe JAMAIS de travers (le mergé-mono sert le tick, fleetFallbacks compte). */
function recomposeFleet(slot: PartSlot, results: ReadonlyArray<{ taskId: number; columns: Float64Array[][] }>, n: number): WasmSink[] | null {
  const tasks = slot.tasks as PartTask[];
  const ownerOf = slot.ownerOf as Array<[number, number]>;
  const byId = new Map(results.map((r) => [r.taskId, r]));
  const out: WasmSink[] = [];
  for (let s = 0; s < ownerOf.length; s++) {
    const [t, local] = ownerOf[s] as [number, number];
    const meta = tasks[t]?.meta.sinks[local];
    const columns = byId.get(t)?.columns[local];
    if (!meta || !columns || columns.length !== meta.colOffsets.length || columns.some((c) => c.length !== n)) return null;
    out.push({ s: meta.s, label: meta.label, kinds: meta.kinds, names: meta.names, columns });
  }
  return out;
}

// ── cache IndexedDB (best-effort : toute erreur = miss, jamais un throw) ────

interface IdbRecord {
  bytes: ArrayBuffer; meta: CompiledMeta; gate: CompiledFlux['gate']; slices?: Array<{ sinkStart: number; sinkCount: number }>;
  /** Q2 : sha-256 hex des octets, posé à l'écriture — vérifié EN TÂCHE DE FOND au hit
   * (hors chemin critique) ; mismatch OU champ absent (record d'avant Q2) ⇒ ÉVICTION
   * (la session suivante recompile — un octet flippé qui validerait encore ne peut pas
   * servir en silence). */
  bytesSha?: string;
}

function openIdb(factory: IDBFactory): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = factory.open('flux-wasm', 1);
      req.onupgradeneeded = () => { req.result.createObjectStore('modules'); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}
function idbGet(db: IDBDatabase, key: string): Promise<IdbRecord | null> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('modules', 'readonly').objectStore('modules').get(key);
      tx.onsuccess = () => resolve((tx.result as IdbRecord) ?? null);
      tx.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}
function idbPut(db: IDBDatabase, key: string, value: IdbRecord): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('modules', 'readwrite').objectStore('modules').put(value, key);
      tx.onsuccess = () => resolve();
      tx.onerror = () => resolve();
    } catch { resolve(); }
  });
}
function idbDelete(db: IDBDatabase, key: string): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('modules', 'readwrite').objectStore('modules').delete(key);
      tx.onsuccess = () => resolve();
      tx.onerror = () => resolve();
    } catch { resolve(); }
  });
}

// ── transport worker par défaut (POOL lazy + idle-terminate) — P3.5 ─────────

const WORKER_REQ_TIMEOUT = 90_000; // par-requête : un worker qui charge mais ne répond JAMAIS
// (impl/binaryen qui n'instancie pas — le .catch du wrapper couvre l'échec explicite, ce timeout
// couvre TOUT autre hang silencieux) ⇒ réponse transitoire, jamais une promesse pending éternelle

/** forme minimale d'un Worker consommée par le transport (seam de test P3.5). */
export interface CompileWorkerLike {
  postMessage(msg: unknown): void;
  terminate(): void;
  onmessage: ((e: { data: FluxCompileResponse }) => void) | null;
  onerror: ((e?: unknown) => void) | null;
}
export type CompileWorkerCtor = new (url: URL, o?: { type: 'module' }) => CompileWorkerLike;

/** taille AUTO du pool (P3.5, ruling owner « 2-4, cap 2 mobile ») : la classe mobile est
 * approchée par hardwareConcurrency < 8 — chaque worker binaryen retient ~10-20 Mo, on ne
 * paie 4 que sur les machines qui ont les cœurs. Indéfini (vieux UA, node sans navigator)
 * ⇒ 2, le plancher sûr. */
export function compilePoolSize(hardwareConcurrency: number | undefined): number {
  return typeof hardwareConcurrency === 'number' && hardwareConcurrency >= 8 ? 4 : 2;
}

/** P3.5 : POOL de compile-workers (2-4) — les modules INDÉPENDANTS (solos du chargement de
 * session, set + solos, buckets distincts) compilent en PARALLÈLE ; un module mergé reste
 * UN job (l'unité de compilation). Politique : LAZY à CROISSANCE SUR CONTENTION — un worker
 * vivant AU REPOS sert d'abord (charge séquentielle ⇒ 1 seul worker, zéro heap binaryen
 * gratuit) ; on ne spawne un slot froid que si tous les vivants sont occupés. Déterminisme :
 * les octets émis sont identiques quel que soit le worker (det-math épinglée, gate
 * embarquée — le cas de test cross-process du programme). L'erreur d'UN worker n'échoue que
 * SES requêtes en vol (transitoire, re-kickable) — les autres slots continuent ; l'idle
 * termine le pool ENTIER (binaryen retient ~10-20 Mo par worker). */
export function workerTransport(url: URL, idleMs: number, reqTimeoutMs = WORKER_REQ_TIMEOUT, poolSize = 1, Ctor?: CompileWorkerCtor): CompileTransport & { dispose(): void } {
  interface Slot { w: CompileWorkerLike; inflight: Set<number> }
  const size = Math.max(1, poolSize | 0);
  const slots: Array<Slot | null> = new Array(size).fill(null);
  let disposed = false;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let nextId = 1;
  const pending = new Map<number, { resolve: (res: FluxCompileResponse) => void; timer: ReturnType<typeof setTimeout>; si: number }>();
  const settle = (reqId: number, res: FluxCompileResponse) => {
    const e = pending.get(reqId);
    if (!e) return; // déjà réglé (timeout puis réponse tardive, ou inconnu) : no-op
    clearTimeout(e.timer);
    pending.delete(reqId);
    slots[e.si]?.inflight.delete(reqId);
    e.resolve(res);
    armIdle();
  };
  const armIdle = () => {
    if (idle !== undefined) clearTimeout(idle);
    if (pending.size === 0) {
      idle = setTimeout(() => { for (let i = 0; i < size; i++) { slots[i]?.w.terminate(); slots[i] = null; } }, idleMs);
    }
  };
  const spawn = (i: number): Slot => {
    const W = Ctor ?? (Worker as unknown as CompileWorkerCtor);
    const w = new W(url, { type: 'module' });
    const slot: Slot = { w, inflight: new Set() };
    w.onmessage = (e) => settle(e.data.reqId, e.data);
    w.onerror = () => {
      // CE worker est mort : SES requêtes en vol répondent en erreur TRANSITOIRE
      // (l'interpréteur sert — la compile est re-kickable, jamais mémoïsée comme un rejet
      // de gate) ; les AUTRES slots du pool continuent, le slot mort respawne à la demande.
      for (const id of [...slot.inflight]) settle(id, { reqId: id, ok: false, error: 'worker de compilation indisponible', transient: true });
      slot.w.terminate();
      if (slots[i] === slot) slots[i] = null;
    };
    slots[i] = slot;
    return slot;
  };
  /** le slot du prochain job : vivant au repos > slot froid (si contention) > vivant le
   * moins chargé. Renvoie l'INDEX (les settles/erreurs s'y raccrochent par identité). */
  const pick = (): number => {
    let bestLive = -1;
    let cold = -1;
    for (let i = 0; i < size; i++) {
      const s = slots[i];
      if (!s) { if (cold < 0) cold = i; continue; }
      if (bestLive < 0 || s.inflight.size < (slots[bestLive] as Slot).inflight.size) bestLive = i;
    }
    if (bestLive >= 0 && (slots[bestLive] as Slot).inflight.size === 0) return bestLive;
    if (cold >= 0) { spawn(cold); return cold; }
    return bestLive >= 0 ? bestLive : (spawn(0), 0);
  };
  const t: CompileTransport & { dispose(): void } = (req) =>
    new Promise((resolve) => {
      // après dispose : jamais re-spawner un worker (le finally d'un sha256 en vol pourrait
      // appeler transport() post-dispose — worker orphelin) → réponse transitoire immédiate
      if (disposed) { resolve({ reqId: 0, ok: false, error: 'service arrêté', transient: true }); return; }
      if (idle !== undefined) { clearTimeout(idle); idle = undefined; }
      const si = pick(); // AVANT l'enregistrement : un `new Worker` qui jette (CSP/absent) rejette la promesse sans entrée pending orpheline
      const slot = slots[si] as Slot;
      const reqId = nextId++;
      const timer = setTimeout(() => settle(reqId, { reqId, ok: false, error: 'worker de compilation : délai dépassé', transient: true }), reqTimeoutMs);
      pending.set(reqId, { resolve, timer, si });
      slot.inflight.add(reqId);
      slot.w.postMessage({ ...req, reqId });
    });
  t.dispose = () => {
    disposed = true;
    if (idle !== undefined) clearTimeout(idle);
    for (const [id, e] of pending) { clearTimeout(e.timer); e.resolve({ reqId: id, ok: false, error: 'service arrêté', transient: true }); }
    pending.clear();
    for (let i = 0; i < size; i++) { slots[i]?.w.terminate(); slots[i] = null; }
  };
  return t;
}

// ── l'adaptateur REC (descripteur 'recursive' engine-core) ──────────────────

interface EngineBundle {
  cols: { open: Float64Array; timeAt: ((i: number) => number) | null };
  high: Float64Array;
  low: Float64Array;
  closeF32: Float32Array;
  volume: Float64Array | null;
}
interface RecState { [name: string]: number }

/** T7.h/i #2 — fabrique du staging AS-OF d'un stepper live à actifs : réutilise les colonnes
 * alignées MEMOÏSÉES du batch (assetsHook.alignFor, clé (cols, rev, gen) — mêmes octets par
 * construction, zéro alignement neuf) et les indexe par barre dans un record RÉUTILISÉ
 * (zéro alloc en régime établi — stageAssets lit synchrone). time[] reconstruit au
 * changement d'identité cols/gen seulement (O(n) par règlement, comme le batch). */
function mkAssetStaging(keys: readonly string[], hook: AssetsHook) {
  let colsRef: object | null = null;
  let alignedGen = -1;
  let aligned: Record<string, { time: Float64Array; open: Float64Array; high: Float64Array; low: Float64Array; close: Float64Array; volume: Float64Array }> | null = null;
  let timeArr = new Float64Array(0);
  const out: Record<string, { time: number; open: number; high: number; low: number; close: number; volume: number }> = Object.create(null);
  for (const k of keys) out[k] = { time: NaN, open: NaN, high: NaN, low: NaN, close: NaN, volume: NaN };
  // T7-CHK : la fraîcheur (identité cols × gen) est UNIQUE — partagée par l'index per-barre
  // (at, recAdvance) ET les colonnes de PLAGE (cols, recFeedRange) : un règlement re-aligne
  // pour les DEUX chemins, aucun ne peut diverger de l'autre.
  const ensure = (b: EngineBundle): typeof aligned => {
    const g = hook.gen();
    if (b.cols !== colsRef || g !== alignedGen) {
      const n = b.cols.open.length;
      if (timeArr.length < n) timeArr = new Float64Array(n);
      for (let k = 0; k < n; k++) timeArr[k] = b.cols.timeAt ? b.cols.timeAt(k) : NaN;
      aligned = hook.alignFor(b.cols, timeArr.subarray(0, n), keys);
      colsRef = b.cols; alignedGen = g;
    }
    return aligned;
  };
  return {
    gen: hook.gen(),
    hookGen: () => hook.gen(),
    /** T7-CHK : les colonnes ALIGNÉES pleines (gen-fraîches) — le chunk-path les tranche en
     * subarrays de plage ; null = aucun actif résolu (le chunk OMET data.assets ⇒ na CANON
     * moteur ≡ le NaN-staging per-barre — même loi batch-miss). */
    cols: ensure,
    at(b: EngineBundle, i: number): typeof out | undefined {
      const al = ensure(b);
      if (al === null) return undefined; // aucun actif résolu : bar.assets omis = na (loi batch-miss)
      for (const k of keys) {
        const A = al[k];
        const r = out[k];
        if (A === undefined) { r.time = NaN; r.open = NaN; r.high = NaN; r.low = NaN; r.close = NaN; r.volume = NaN; continue; }
        r.time = A.time[i]; r.open = A.open[i]; r.high = A.high[i]; r.low = A.low[i]; r.close = A.close[i]; r.volume = A.volume[i];
      }
      return out;
    },
  };
}

function recStepper(mod: CompiledFlux, meta: FluxDefMeta) {
  // S11 : les DEUX colonnes couleur font partie de l'état dès la construction — forme d'objet
  // STABLE (une classe cachée V8 unique pour tous les steppers), et le moteur lit `state[name]`
  // pour chaque sortie déclarée : une clé absente donnerait `undefined` → NaN en colonne.
  const hasColor = meta.colorIdx != null;
  const mkState = (): RecState => {
    const st: RecState = {};
    for (const nm of meta.seriesNames) st[nm] = NaN;
    if (hasColor) { st[COLOR_RGB] = 0; st[COLOR_A] = 0; } // 0/0 = transparent (jamais une couleur inventée)
    return st;
  };
  return {
    stateWidth: mod.stateWidth + 2, // SNAP-VER : le blob = [magic, identité, …état] — le slot du store le porte entier
    // _win : la fenêtre d'émission de CE replay est-elle ouverte ? Porté par le STEPPER
    // (jamais par le RecState : son namespace string est celui des noms de séries — revue
    // P2 passe-1) ; remis à faux par seed0/restore, qui ouvrent chaque replay.
    _win: false,
    // T7.h/i #2 (live-asof) : staging d'actifs OPTIONNEL — posé par attachLive quand le def
    // requiert des actifs ET que le hook existe. gen = la génération d'alignement sous
    // laquelle l'ÉTAT COURANT a été semé (isWarm la compare — un règlement invalide les
    // checkpoints : l'engine re-seed à froid avec l'alignement FRAIS, zéro état mixte).
    _assets: null as null | { gen: number; hookGen: () => number; cols: (b: EngineBundle) => Record<string, AssetBars> | null; at: (b: EngineBundle, i: number) => Record<string, { time: number; open: number; high: number; low: number; close: number; volume: number }> | undefined },
    seed0(): RecState { mod.reset(); this._win = false; if (this._assets) this._assets.gen = this._assets.hookGen(); return mkState(); },
    snapshot(_st: RecState, scratch: Float64Array, o: number): void { mod.snapshotInto(scratch, o); }, // P3.13 : écrit direct dans le tampon du store — zéro alloc + zéro double-copie
    restore(scratch: Float64Array, o: number): RecState { mod.restore(scratch.slice(o, o + mod.stateWidth + 2)); this._win = false; return mkState(); },
    isWarm(): boolean { return this._assets === null || this._assets.hookGen() === this._assets.gen; }, // checkpoint = état INTÉGRAL ⇒ reprise exacte — SAUF règlement d'actifs (T7.h/i : l'alignement a changé sous les checkpoints ⇒ froid)
    _mod: mod,
    _meta: meta,
  };
}
type RecStepper = ReturnType<typeof recStepper>;

// ── #12(d) câblage warmupRange (É6) : NOURRISSAGE PAR PLAGE pour les marches engine-core
//    (coldCompute + replay hors-fenêtre). Un chunk = UN passage wasm au lieu d'un aller-
//    retour JS→wasm par barre (~30-60 ns/barre × historique × instances). Coercitions
//    f32→f64 IDENTIQUES à recAdvance (mêmes lectures bundle, même élargissement — la
//    byte-parité warmupRange ≡ warmup×n est la loi É6, verrouillée côté handle). Scratch
//    f64 RÉUTILISÉ grow-only (zéro alloc par chunk en régime établi). Retourne l'index
//    ATTEINT : i1 = succès ; i0 = non-applicable (discontiguïté, capacité, n=0) ⇒ le
//    moteur retombe sur le chemin PAR-BARRE (recAdvance), même sémantique observable
//    (les noms de séries ne sont jamais LUS pendant le nourrissage — emit=false).
const feedScratch: { cap: number; time: Float64Array; open: Float64Array; high: Float64Array; low: Float64Array; close: Float64Array; volume: Float64Array } =
  { cap: 0, time: new Float64Array(0), open: new Float64Array(0), high: new Float64Array(0), low: new Float64Array(0), close: new Float64Array(0), volume: new Float64Array(0) };
function ensureFeedScratch(n: number): void {
  if (n <= feedScratch.cap) return;
  feedScratch.cap = n;
  feedScratch.time = new Float64Array(n); feedScratch.open = new Float64Array(n);
  feedScratch.high = new Float64Array(n); feedScratch.low = new Float64Array(n);
  feedScratch.close = new Float64Array(n); feedScratch.volume = new Float64Array(n);
}
/** T7-CHK : les 6 colonnes d'un actif TRANCHÉES à la plage [i0, i1) — vues zéro-copie. */
const sliceBars = (A: AssetBars, i0: number, i1: number): AssetBars => ({ time: A.time.subarray(i0, i1), open: A.open.subarray(i0, i1), high: A.high.subarray(i0, i1), low: A.low.subarray(i0, i1), close: A.close.subarray(i0, i1), volume: A.volume.subarray(i0, i1) });
function recFeedRange(sp: RecStepper, _st: RecState, b: EngineBundle, i0: number, i1: number): number {
  const mod = sp._mod;
  if (i1 <= i0) return i0;
  if (i0 !== mod.bars()) return i0; // même garde de CONTIGUÏTÉ que recAdvance — le par-barre posera les na
  // rev-r1 LOW-1 (ceinture — inatteignable des chemins engine, contrat « a/b in-bounds ») :
  // une plage au-delà du bundle JETTERAIT à l'upload d'actifs (length ≠ n) là où le chemin
  // sans-actifs NaN-irait en silence — bail UNIFORME : le par-barre relaie avec SA sémantique na.
  if (i1 > b.cols.open.length) return i0;
  const n = i1 - i0;
  // T7-CHK (lève le bail T7.h/i « chunk-ABI+actifs », suivi O1) : le chunk d'un def à ACTIFS
  // embarque les colonnes alignées de la PLAGE — subarrays ZÉRO-COPIE des colonnes MEMOÏSÉES
  // du staging (fraîcheur cols×gen PARTAGÉE avec le per-barre : ensure). L'ABI moteur
  // validait/uploadait DÉJÀ au chunk (wasm-run uploadAssets, longueur === n exigée — nos
  // tranches font exactement n par construction) ; clé absente/aligned-null ⇒ data.assets
  // omis ⇒ na CANON moteur ≡ le NaN-staging per-barre (asof ne produit que du CANON : les
  // deux chemins écrivent les MÊMES bits). Alloc : K×6 vues + 1 record par CHUNK (pas par
  // barre ni par frame) — contre n allers-retours JS→wasm évités (~77 ns/barre mesurés).
  // rev-r2 C3 (invariant d'ENGAGEMENT) : l'optimisation ne sert que parce que K moteur
  // (1024) ≤ min-bucket (2048) — un K > capacité ferait bailer CHAQUE chunk (n > cap) en
  // retombée per-barre SILENCIEUSE (correcte, mais le gain ×7 disparaît). Si K monte, ce
  // couplage doit monter avec lui.
  let assets: Record<string, AssetBars> | undefined;
  if (sp._assets !== null) {
    const al = sp._assets.cols(b);
    if (al !== null) {
      assets = Object.create(null) as Record<string, AssetBars>;
      for (const k in al) assets[k] = sliceBars(al[k] as AssetBars, i0, i1);
    }
  }
  ensureFeedScratch(n);
  const c = feedScratch;
  for (let k = 0; k < n; k++) {
    const i = i0 + k;
    c.time[k] = b.cols.timeAt ? b.cols.timeAt(i) : NaN;
    c.open[k] = b.cols.open[i];
    c.high[k] = b.high[i];
    c.low[k] = b.low[i];
    c.close[k] = b.closeF32[i];
    c.volume[k] = b.volume ? b.volume[i] : NaN;
  }
  const ok = mod.warmupRange({
    time: c.time.subarray(0, n), open: c.open.subarray(0, n), high: c.high.subarray(0, n),
    low: c.low.subarray(0, n), close: c.close.subarray(0, n), volume: c.volume.subarray(0, n),
    ...(assets !== undefined ? { assets } : {}),
  });
  if (!ok) return i0; // n > capacité du slot : le par-barre (warmup, sans borne) prend le relais
  sp._win = false; // même effet que le nourrissage par-barre : la fenêtre re-ouvrira à la 1re émission
  return i1;
}

function recAdvance(sp: RecStepper, st: RecState, b: EngineBundle, i: number, emit = true): number {
  const mod = sp._mod;
  // contiguïté : le replay engine-core repart TOUJOURS du barCount du checkpoint restauré
  // (snapshot pris à i%K==0 AVANT d'avancer i) — un désync = données incohérentes ⇒ na,
  // jamais un throw dans la boucle chaude
  if (i !== mod.bars()) { blankRec(sp, st); return st[sp._meta.seriesNames[0]]; }
  const bar: Bar = {
    time: b.cols.timeAt ? b.cols.timeAt(i) : NaN,
    open: b.cols.open[i],
    high: b.high[i],
    low: b.low[i],
    close: b.closeF32[i],
    volume: b.volume ? b.volume[i] : NaN,
  };
  // T7.h/i #2 : staging AS-OF per-barre — les colonnes alignées PARTAGÉES du batch
  // (alignFor memoïsé (cols, rev, gen)) indexées à i ; le « curseur monotone » du registre
  // EST cet index (l'as-of a déjà eu lieu à l'alignement). Absentes ⇒ bar.assets omis = na.
  if (sp._assets !== null) {
    const a = sp._assets.at(b, i);
    if (a !== undefined) bar.assets = a;
  }
  // S4-P2 (design windowed-pull §2) : NOURRIR vs ÉMETTRE. Les barres < a du replay moteur
  // avancent l'ÉTAT SEUL — warmup : aucune écriture colonne, aucune borne de capacité (le
  // petit bucket sert n'importe quel historique en O(fenêtre) mémoire) et aucune lecture
  // current (le moteur ne lit les sorties que pour i ≥ a). La fenêtre émet : beginWindow
  // UNE fois à la transition (writeIdx ← 0 — sp._win, remis par seed0/restore qui ouvrent
  // chaque replay), puis advance+current comme toujours.
  if (!emit) {
    if (!mod.warmup(bar)) blankRec(sp, st);
    sp._win = false;
    return NaN;
  }
  if (!sp._win) { mod.beginWindow(); sp._win = true; }
  const ok = mod.advance(bar);
  if (!ok) { blankRec(sp, st); return st[sp._meta.seriesNames[0]]; } // fenêtre > capacité (ne devrait pas arriver : make garde par le besoin) : na, jamais un throw
  const names = sp._meta.seriesNames;
  for (let j = 0; j < names.length; j++) st[names[j]] = mod.current(sp._meta.sinkIdx, j);
  // S11 (§10) : LA tranche. Le canal couleur est la colonne du sink JUSTE APRÈS les séries
  // (`colorIdx === seriesNames.length` par construction du lowering) — un `current()` de plus,
  // sur le MÊME état, dans le MÊME replay. La couleur cesse d'être une chose à re-synchroniser
  // avec les séries : elle est une autre sortie du même calcul, et ne PEUT donc pas se
  // désynchroniser de la géométrie qu'elle peint. Le découpage 24/8 la fait passer sans perte
  // par le transport f32 du moteur (color-split.ts). `na` → NaN → 0/0 = transparent, sans garde.
  const ci = sp._meta.colorIdx;
  if (ci != null) {
    const c = mod.current(sp._meta.sinkIdx, ci);
    st[COLOR_RGB] = colorRgbOf(c);
    st[COLOR_A] = colorAlphaOf(c);
  }
  return st[names[0]];
}

/** S11 : « rien de connu à cette barre » — na sur les séries, TRANSPARENT sur la couleur.
 *  Un seul site pour les trois branches d'échec de recAdvance : sans lui, une branche oubliée
 *  laisserait la couleur de la barre PRÉCÉDENTE peinte sur une barre dont les séries sont na. */
function blankRec(sp: RecStepper, st: RecState): void {
  for (const nm of sp._meta.seriesNames) st[nm] = NaN;
  if (sp._meta.colorIdx != null) { st[COLOR_RGB] = 0; st[COLOR_A] = 0; }
}

// ── le service ──────────────────────────────────────────────────────────────

/** membre d'un SET co-actif (M2b-2) : source + réglages en IDS DE NŒUDS input (le host
 * qui a enregistré le script possède fluxMeta.inputIds pour construire la Map). */
export interface FluxSetMember { source: string; inputs?: ReadonlyMap<number, number> }

export interface FluxSetHandle {
  /** résolue quand le module de SET du premier bucket est gaté (true) ou définitivement
   * refusé (false — les membres restent servis par leurs chemins solo/interp). */
  whenReady(): Promise<boolean>;
  /** runner du membre i (ordre d'ACQUISITION) — sert SA tranche du module de set ; null =
   * fallback (module absent, réglages ≠ ceux déclarés, capacité insuffisante). Le run est
   * MUTUALISÉ entre membres au même (rev, n) quand le host fournit cols.rev. */
  runnerFor(i: number): WasmRunner;
  /** largeur d'état du module de set prêt (diagnostic partage inter-scripts) ; null si absent. */
  stateWidth(): number | null;
}

/** item #2/B — le FAIT de gate I7 tel que le service le connaît : le `handle.gate` d'un
 * artefact CONCLU (wasm.ts:3783 — dérivé du type, jamais recopié) + l'optDiag éventuel de
 * SA compile. VÉRITÉ BRUTE : une gate VIDE (sinkColumns 0) est rendue telle quelle — la
 * politique d'affichage (« vide ⇒ rien de prouvé ⇒ pas de ligne ») appartient au panneau. */
export type GateFact = CompiledFlux['gate'] & { optDiag?: string };

export interface FluxService {
  /** compile la source (sync, interpréteur) + enregistre les defs UPGRADABLES (runner
   * wasm + def.live) + lance la compile par défaut. Même retour que registerFluxIndicator. */
  register(
    registry: Record<string, unknown>,
    source: string,
    opts: { id: string; label?: string; onSceneRun?: import('./indicator.ts').SceneRunHook },
  ): { ok: true; types: string[]; skipped: string[]; hasLive: boolean; liveSeries: string[] } | { ok: false; diagnostics: Diagnostic[] }; // T7-PSL rev-r2 LOW-A : le contrat compile-time du forwarding (l'impl fait `return r` — un refactor reconstruisant le retour SANS liveSeries doit rougir ICI, pas tuer la ligne du panneau en silence)
  /** SET co-actif (M2b-2) : compile N scripts en UN module (worker, gate PAR SCRIPT via
   * compileMergedDagWasm), cache mem+IDB par CLÉ CANONIQUE (tri hash|cfg — l'ordre
   * d'acquisition est inobservable), démux par tranches. Le chemin LIVE du set n'est PAS
   * câblé (engine-core avance par-def : un module partagé serait avancé N fois par barre —
   * les membres gardent leur live SOLO) ; le gain M2b-2 = batch partagé + état mutualisé.
   * ⚠ P3.2 : runShared.lastRun (:1285) RETIENT des VUES flyweight dans la mémoire de slot.mod.
   * SÛR PAR CONSTRUCTION : slot.mod est BATCH-ONLY (reset à CHAQUE run ⇒ inapte à porter un état
   * live) — son SEUL écrivain est runShared.run, et le live du set passe par l'instance DÉDIÉE
   * slot.liveMod (mémoire SÉPARÉE, :957). Router le live via slot.mod lui-même corromprait les
   * vues retenues, mais slot.mod étant reset par run, l'y router serait déjà cassé. */
  acquireSet(members: readonly FluxSetMember[]): FluxSetHandle;
  /** S4 (activation flotte, task #8) : déclarer l'ensemble CO-ACTIF d'instances du chart —
   * LE branchement prod d'acquireSet. Le service filtre SES defs flux (register), déduplique
   * par (script, réglages) et (ré)acquiert le set M2b-2 quand l'ensemble change ; les runners
   * des defs routent alors leur batch par le module de set — et sa branche flotte (§10.5)
   * sous capacité réelle. < 2 membres = pas de set (le solo suffit — un set mono-membre ne
   * ferait que doubler la compile du même script : M2b-2 est un partage ENTRE scripts).
   * Entrée PUBLIQUE totale : une forme inattendue dégrade en « pas de set », jamais un throw.
   * L'appelant canonique est la glue chart (flux-chart-wiring, à CHAQUE 'instancesChanged'). */
  setActive(instances: ReadonlyArray<{ type: string; cfg?: unknown; visible?: boolean }>): void;
  /** attend la fin de toutes les compiles en vol (tests/UX). */
  whenIdle(): Promise<void>;
  /** item #2/B : le fait de gate du script enregistré sous `id` — la slot des DÉFAUTS du
   * register, sur l'entrée COURANTE de l'id (un re-register même id/source neuve pointe une
   * entrée neuve : un règlement tardif d'une vieille compile ne peut pas ressortir — la
   * course d'identité meurt ici ; et l'épinglage aux défauts empêche la ligne de DÉRIVER
   * vers la cfg d'un drag de knob sous l'éviction LRU, r1 A-F5). null : id inconnu, compile
   * en vol, échec, ou artefact sans fait. */
  gateFactOf(id: string): GateFact | null;
  /** item #2/B : s'abonner aux règlements de compile (« le fait a PU changer — re-puller »).
   * Rend le désabonnement. Tiré à CHAQUE règlement tracké, pertinent ou non — et les lots de
   * FLOTTE règlent potentiellement par tick : l'abonné DOIT filtrer (re-pull + delta) avant
   * tout travail de rendu (voir le bus dans track). */
  onCompileSettled(cb: () => void): () => void;
  stats(): FluxServiceStats;
  dispose(): void;
}

export function createFluxService(opts?: FluxServiceOpts): FluxService {
  const idbFactory = opts?.idb === undefined ? (globalThis.indexedDB ?? null) : opts.idb;
  const dbPromise: Promise<IDBDatabase | null> = idbFactory ? openIdb(idbFactory) : Promise.resolve(null);
  const ownTransport = opts?.transport
    ? null
    : workerTransport(
        opts?.workerUrl ?? new URL('./flux-compiler-worker.ts', import.meta.url),
        opts?.workerIdleMs ?? 30_000,
        opts?.workerReqTimeoutMs,
        opts?.compileWorkers ?? compilePoolSize((globalThis as { navigator?: { hardwareConcurrency?: number } }).navigator?.hardwareConcurrency),
        opts?.compileWorkerCtor,
      );
  const transport: CompileTransport = opts?.transport ?? (ownTransport as CompileTransport);

  const scripts = new Map<string, ScriptEntry>();
  // item #2/B : id de register → { entrée COURANTE, clé cfg des DÉFAUTS } (écrasée au
  // re-register — même vie que registeredTypes, une réf de plus vers des entrées que
  // `scripts` retient déjà). `ik` ÉPINGLE le fait aux défauts du 1er def à méta (r1 A-F5 :
  // en « première slot prête », l'éviction LRU sous un drag de knob faisait DÉRIVER la
  // ligne — 2009 → 2193 barres mesuré — vers la cfg d'un autre réglage) ; null = script
  // sans def à méta, fait libre (aucun kick n'existe pour le contraindre).
  const idEntries = new Map<string, { entry: ScriptEntry; ik: string | null }>();
  const inflight = new Set<Promise<void>>();
  const stats: FluxServiceStats = { compiles: 0, memHits: 0, idbHits: 0, runnerServes: 0, runnerMisses: 0, failed: 0, liveMakes: 0, liveNulls: 0, setRuns: 0, fleetRuns: 0, fleetServes: 0, fleetFallbacks: 0, setEntries: 0, cfgSlots: 0, moduleCacheHits: 0, integrityEvictions: 0, dataRevRuns: 0, visActiveTotal: 0, visActiveHidden: 0, visSamples: 0, visTotalAccum: 0, visHiddenAccum: 0, assetAligns: 0, assetMisses: 0, assetSettles: 0, assetLiveSkips: 0 }; // setEntries/cfgSlots : DÉRIVÉS à la lecture (stats()), jamais incrémentés ici

  // ── Q2 : cache de MODULES in-process (catalogue P1.4) ──────────────────────
  // LRU par SERVICE : clé canonique L2 → {Module, bytes, meta, gate[, slices]}. Ré-instancier
  // depuis le MÊME WebAssembly.Module partage le NativeModule (code TurboFan retenu ⇒
  // instance CHAUDE — mesuré : run#1 14 vs 95 ns/barre depuis octets froids) et supprime la
  // recompilation (<1 ms vs 10-60+). Les entrées portent bytes+meta+gate ENSEMBLE (jamais
  // assemblées de sources différentes — la garantie du param precompiled). dispose() vide.
  interface ModCacheEntry { module: WebAssembly.Module; bytes: ArrayBuffer; meta: CompiledMeta; gate: CompiledFlux['gate']; slices?: Array<{ sinkStart: number; sinkCount: number }> }
  // garde NON-FINI (observation scellage F S4-A) : Math.max(1, NaN) = NaN désarmait
  // l'éviction LRU en silence. Seam de test de confiance, mais la totalité ne coûte rien.
  const modCacheCap = Number.isFinite(opts?.moduleCacheCap) ? Math.max(1, opts?.moduleCacheCap as number) : 32;
  const modCache = new Map<string, ModCacheEntry>();
  const modCacheGet = (key: string): ModCacheEntry | undefined => {
    const e = modCache.get(key);
    if (e) { modCache.delete(key); modCache.set(key, e); } // récence LRU
    return e;
  };
  const modCachePut = (key: string, e: ModCacheEntry): void => {
    modCache.delete(key);
    modCache.set(key, e);
    while (modCache.size > modCacheCap) modCache.delete(modCache.keys().next().value as string);
  };
  /** intégrité IDB DIFFÉRÉE (hors chemin critique) : sha(bytes) ≡ bytesSha stocké, sinon
   * ÉVICTION record + cache (un record d'avant Q2, sans sha, est évincé aussi — la session
   * suivante recompile UNE fois). Trackée : whenIdle() attend le verdict (tests déterministes). */
  const verifyRecBg = (db: IDBDatabase, key: string, rec: IdbRecord): void => {
    track((async () => {
      try {
        if (rec.bytesSha && (await shaOfBytes(rec.bytes)) === rec.bytesSha) return;
      } catch { /* digest indisponible = on évince (défense) */ }
      await idbDelete(db, key);
      modCache.delete(key);
      stats.integrityEvictions++;
    })());
  };

  // ── capacité + flotte browser (S1e, design §10.5) ─────────────────────────
  // Sonde RÉELLE par défaut (résolue UNE fois, paresseusement — crossOriginIsolated ne
  // change jamais dans une page) ; les tests injectent opts.fleet pour forcer/interdire.
  let fleetCap: FluxFleetCapability | null = null;
  const capOf = (): FluxFleetCapability => {
    if (fleetCap) return fleetCap;
    const o = opts?.fleet;
    // Défaut prod = la sonde RÉELLE (fleet-probe : crossOriginIsolated && cœurs > 1) — ACTIVÉE
    // en S4. Le runner de service est SYNCHRONE et ne peut pas consommer le résultat de flotte
    // ASYNC en direct ; la boucle est fermée par le contrat PUSH+REPAINT : au lot résolu,
    // kickFleetRun invalide le cache de run des membres servis mono pendant le vol (tick.drop)
    // puis appelle opts.repaint — le re-pull de l'hôte re-traverse compute → runFor et le memo
    // flotte sert (fleetServes, le témoin). Sans ce contrat, activer serait un double-calcul
    // (mono + lot gaspillé) : c'était la neutralisation S1 passe-1, levée ici.
    fleetCap = o !== undefined ? (typeof o === 'function' ? o() : o) : probeFleetCapability();
    return fleetCap;
  };
  let fleet: Fleet | null = null;
  let fleetTimeoutMs = 0;
  let fleetBroken = false; // new Worker a JETÉ (CSP/Worker absent) : plus de flotte cette session
  let fleetBusy = false;   // UN lot service à la fois (la flotte elle-même l'exige — contrat). ⚠ INVARIANT :
  // fleetBusy est SERVICE-WIDE quand fleetPending est PER-HANDLE (closure d'acquireSet) — un setActive
  // qui remplace le handle pendant un vol laisse le nouveau voir fleetPending=null, c'est fleetBusy qui
  // empêche alors deux lots concurrents sur le `fleet` partagé. Ne pas déplacer l'un sans l'autre.
  let fleetDisposed = false; // dispose() → plus AUCUN (re)spawn : sinon un pull post-dispose crée des workers jamais nettoyés (finding revue passe-1 LOW)
  /** la flotte du service, (re)spawnée si le timeout requis dépasse celui en place — jamais
   * pendant un lot (les appels sont gardés par fleetBusy). null = environnement sans flotte. */
  const ensureFleet = (requiredMs: number): Fleet | null => {
    if (fleetBroken || fleetDisposed) return null;
    const cap = capOf();
    const wanted = cap.batchTimeoutMs ?? requiredMs;
    if (fleet && fleetTimeoutMs >= wanted) return fleet;
    try {
      const next = spawnFleetBrowser(cap.workers, {
        batchTimeoutMs: wanted,
        ...(cap.WorkerCtor !== undefined ? { WorkerCtor: cap.WorkerCtor } : {}),
        ...(cap.workerUrl !== undefined ? { workerUrl: cap.workerUrl } : {}),
      });
      void fleet?.dispose(); // l'ancienne au timeout trop court : idle par construction (fleetBusy)
      fleet = next;
      fleetTimeoutMs = wanted;
      return fleet;
    } catch {
      // design §10.5 : le spawn qui jette = environnement dégradé — le mergé-mono EST le
      // fallback N=1, zéro nouveau mode d'échec. Marqué pour la session (déterministe).
      fleetBroken = true;
      void fleet?.dispose();
      fleet = null;
      return null;
    }
  };

  const entryOf = (source: string): ScriptEntry => {
    let e = scripts.get(source);
    if (!e) {
      e = { source, hash: sha256Hex(source), byCfg: new Map(), lastBars: 0 };
      scripts.set(source, e);
    }
    return e;
  };

  // ── S4 : l'ensemble CO-ACTIF (chart) → set M2b-2 routé par les runners des defs ──────────
  // register mémorise (type → script + knobs) ; setActive traduit les instances du chart en
  // membres, et makeRunner route chaque pull batch vers le runner de set du membre — clé
  // (réglages, script) IDENTIQUE des deux côtés, donc un pull à d'autres réglages (édition de
  // knob pas encore re-déclarée) manque le set et retombe solo : toujours servi, mêmes octets.
  const registeredTypes = new Map<string, { entry: ScriptEntry; inputIds: number[] }>();
  /** set ACTIF : runner de set par clé de membre — consulté par makeRunner à chaque pull. */
  let activeRunners: Map<string, WasmRunner> | null = null;
  /** clé canonique de l'ensemble courant (tri) : même ensemble ⇒ ré-déclaration no-op. */
  let activeKey = '';
  /** clé de membre : réglages d'abord (inputsKeyOf ne produit jamais un '@') — non-ambiguë. */
  const memberKeyOf = (source: string, overrides: ReadonlyMap<number, number>): string =>
    inputsKeyOf(overrides) + '@' + source;

  function setActive(instances: ReadonlyArray<{ type: string; cfg?: unknown; visible?: boolean }>): void {
    const members: FluxSetMember[] = [];
    const keys: string[] = [];
    const seen = new Set<string>();
    let visTotal = 0, visHidden = 0; // télémétrie step-0 : instances FLUX seules (les natifs ne comptent pas)
    if (Array.isArray(instances)) {
      for (const inst of instances) {
        if (!inst || typeof inst !== 'object' || typeof inst.type !== 'string') continue;
        const info = registeredTypes.get(inst.type);
        if (!info) continue; // pas un def flux de CE service (natif, autre service) : ignoré
        visTotal++;
        if (inst.visible === false) { visHidden++; continue; } // ordre inchangé pour les MEMBRES : caché ⇒ jamais membre
        const cfg = inst.cfg && typeof inst.cfg === 'object' ? (inst.cfg as Record<string, number>) : undefined;
        const overrides = overridesOf(cfg, info.inputIds);
        const key = memberKeyOf(info.entry.source, overrides);
        // dédup : N instances au même (script, réglages) = UN membre (le run de set est déjà
        // mutualisé par tick) ; les defs multi-sinks d'un même script tombent aussi ici.
        if (seen.has(key)) continue;
        seen.add(key);
        members.push({ source: info.entry.source, inputs: overrides });
        keys.push(key);
      }
    }
    // télémétrie VISIBILITÉ versée AVANT l'early-return « même ensemble » (elle enregistre
    // CHAQUE setActive — un toggle de visibilité peut laisser l'ensemble de membres intact)
    stats.visActiveTotal = visTotal;
    stats.visActiveHidden = visHidden;
    if (visTotal > 0) { stats.visSamples++; stats.visTotalAccum += visTotal; stats.visHiddenAccum += visHidden; }
    // encodage INJECTIF (longueur-préfixée) : une clé de membre porte la source, qui peut
    // contenir n'importe quel séparateur (littéraux de chaîne) — un join naïf laisserait deux
    // ensembles DIFFÉRENTS coïncider et un routage périmé s'installer (octets corrects par le
    // fallback solo, mais mutualisation silencieusement perdue).
    const nextKey = [...keys].sort().map((k) => k.length + ':' + k).join('');
    if (nextKey === activeKey) return; // même ensemble : garder le set courant (slots memoïsés)
    activeKey = nextKey;
    if (members.length < 2) { activeRunners = null; return; }
    const handle = acquireSet(members);
    activeRunners = new Map(keys.map((k, i) => [k, handle.runnerFor(i)]));
  }

  // item #2/B — le bus de RÈGLEMENT : TOUT travail tracké passe par track ⇒ UN point
  // d'étranglement au lieu d'un par sortie terminale (le site futur qu'on oublierait
  // n'existe pas). Sources réelles (6 sites track) : kickCompile, kickSet, kickPart,
  // kickFleetRun — le PLUS FRÉQUENT : un règlement par LOT de flotte, potentiellement par
  // tick de chart dès 2 flux co-actifs —, intégrité IDB, keyP. L'abonné DOIT donc filtrer :
  // le cb du contrôleur de preview ne re-rend que si SA ligne affichée change (delta-guard,
  // r1 A-F1 — un notify() par règlement démolissait le panneau de params). Tiré après
  // inflight.delete — ordre choisi par prudence ; les deux ordres rendent la main à un
  // whenIdle() appelé du cb (mesuré r1-B), la promesse étant déjà réglée au finally.
  const settleCbs = new Set<() => void>();
  let svcDisposed = false; // r5 A-F1 : la moitié OUVERTE du bus — s'abonner APRÈS dispose() notifiait encore (clear() est ponctuel, le finally de track itère au règlement)
  const track = (p: Promise<void>): void => {
    inflight.add(p);
    void p.finally(() => {
      inflight.delete(p);
      for (const cb of settleCbs) { try { cb(); } catch { /* abonné fautif : jamais un throw */ } }
    });
  };

  /** compile (ou récupère) l'artefact pour (script, cfg, bucket) — étages mem → IDB → worker. */
  function kickCompile(entry: ScriptEntry, overrides: ReadonlyMap<number, number>, bucket: number): void {
    const ck = inputsKeyOf(overrides) + '@' + bucket;
    const existing = entry.byCfg.get(ck);
    if (existing) return; // pending/ready/failed : déterministe, jamais re-tenté sur la même clé
    const slot: CfgSlot = { state: 'pending', bucket };
    entry.byCfg.set(ck, slot);
    // Borne LRU par script (même classe que MAX_SET_ENTRIES, PRÉ-EXISTANT au delta S4 mais
    // même vecteur : un drag de knob kicke une compile PAR VALEUR transitoire — chaque CfgSlot
    // (module wasm bucketé, Memory min=max) restait retenu à vie). readySlot rafraîchit la
    // récence de la cfg SERVIE à chaque pull ⇒ la cfg active (et son live) n'est jamais
    // évincée ; une évincée re-pullée se re-kicke (IDB post-gate couvre le gros du coût).
    while (entry.byCfg.size > MAX_CFG_SLOTS) {
      const oldest = entry.byCfg.keys().next().value as string; // jamais celui qu'on vient d'insérer
      entry.byCfg.delete(oldest);
    }
    track((async () => {
      // clé CANONIQUE (verrou L2) : programme = sha(source)·cfg ; le worker compile en mode
      // const (défauts emitDagWasm), nMax navigateur — les composantes toolchain sont DANS la clé.
      const idbKey = await toolchainCacheKey({ programId: `${await entry.hash}|${inputsKeyOf(overrides)}`, mode: 'const', capacity: bucket, nMax: N_MAX });
      // Q2 étage MODULES (avant l'IDB) : artefact connu du process ⇒ ré-instanciation
      // depuis le Module retenu (chaud, zéro recompile). Une entrée pourrie (théorique :
      // instanciation qui jette) est évincée et on retombe sur IDB/transport.
      const mc = modCacheGet(idbKey);
      if (mc) {
        const a = safeAttach(mc.bytes, mc.meta, mc.module);
        if (a && a.ok) {
          a.mod.gate = mc.gate;
          slot.mod = a.mod;
          slot.key = idbKey;
          slot.state = 'ready';
          stats.moduleCacheHits++;
          return;
        }
        modCache.delete(idbKey);
      }
      const db = await dbPromise;
      if (db) {
        const rec = await idbGet(db, idbKey);
        if (rec) {
          // les artefacts persistés sont gate-passés PAR CONSTRUCTION (écrits post-gate,
          // clé toolchain) — l'attache re-vérifie méta/mémoire (validateMeta) ; un enregistrement
          // IDB altéré (bytes non-coercible/invalide) = miss propre, jamais un throw (pass-4).
          // Q2 : le Module est compilé UNE fois ici puis retenu ; intégrité sha en tâche de fond.
          // P3.4 : compile ASYNC (zéro gel main au layout restore).
          const wm = await safeModuleAsync(rec.bytes);
          const a = wm && safeAttach(rec.bytes, rec.meta, wm);
          if (wm && a && a.ok) {
            a.mod.gate = rec.gate;
            slot.mod = a.mod;
            slot.key = idbKey;
            slot.state = 'ready';
            stats.idbHits++;
            modCachePut(idbKey, { module: wm, bytes: rec.bytes, meta: rec.meta, gate: rec.gate });
            verifyRecBg(db, idbKey, rec);
            return;
          }
        }
      }
      stats.compiles++;
      // règlements transitoires ci-dessous : retirer PAR IDENTITÉ, jamais par clé (revue S4
      // passe-3) — la LRU peut avoir évincé CE slot pendant sa compile et un slot NEUF (sain,
      // servi) occuper la même clé ; un delete par clé l'effacerait. kickSet/kickPart sont
      // immunisés par construction (l'éviction orpheline leur SetEntry ENTIÈRE — le delete
      // frappe un objet mort) mais portent la même garde : « un règlement ne retire que SON slot ».
      // le transport peut JETER, pas seulement rendre {ok:false} (pass-2) : `new Worker`
      // jette SYNCHRONEMENT sous CSP worker-src bloqué / Worker indéfini / URL malformée —
      // les environnements dégradés que le design (§1.1) veut faire retomber sur
      // l'interpréteur. Un throw = TRANSITOIRE (comme une mort de worker) : slot retiré,
      // re-kickable, jamais un rejet non-géré ni un whenIdle qui jette.
      let res: Awaited<ReturnType<CompileTransport>>;
      try {
        res = await transport({ source: entry.source, inputs: [...overrides.entries()], capacity: bucket });
      } catch { if (entry.byCfg.get(ck) === slot) entry.byCfg.delete(ck); return; }
      // 3e frère de la lignée transport (pass-3) : un transport injecté peut VIOLER son type
      // et RÉSOUDRE null/undefined (ni throw, ni {ok:false}) → le déréf res.ok jetterait hors
      // du try. Une résolution malformée = transitoire (re-kickable), jamais un rejet non-géré.
      if (!res || typeof res !== 'object') { if (entry.byCfg.get(ck) === slot) entry.byCfg.delete(ck); return; }
      // une réponse PARTITIONNÉE (S1e) à une requête single = transport qui viole le
      // protocole (jamais le worker réel) : transitoire, comme toute forme inattendue
      if (res.ok && 'tasks' in res) { if (entry.byCfg.get(ck) === slot) entry.byCfg.delete(ck); return; }
      if (!res.ok) {
        // panne de TRANSPORT (worker mort/arrêté) : JAMAIS mémoïsée — le slot est retiré
        // pour qu'un prochain readySlot la re-kicke (l'interpréteur sert entre-temps, I7).
        // Un rejet de GATE (déterministe : même clé ⇒ même refus) reste mémoïsé.
        if (res.transient) { if (entry.byCfg.get(ck) === slot) entry.byCfg.delete(ck); return; }
        slot.state = 'failed';
        slot.error = res.error;
        stats.failed++;
        return;
      }
      // 4e frère (pass-4) : `{ok:true, bytes: <bigint|symbol>}` viole `bytes: ArrayBuffer` —
      // new Uint8Array/Module jetteraient hors garde. null = transitoire (re-kickable).
      // Q2 : le Module est compilé UNE fois ici, l'attache le réutilise, le cache le retient.
      // P2.12 : si le worker a transporté le Module de la gate (clone structuré, NativeModule
      // partagé, code TurboFan de la gate compris), ZÉRO compile ici — bytes = provenance.
      const wm = res.module ?? await safeModuleAsync(res.bytes); // P2.12 transporté, sinon P3.4 async
      const a = wm && safeAttach(res.bytes, res.meta, wm);
      if (wm === null || a === null) { if (entry.byCfg.get(ck) === slot) entry.byCfg.delete(ck); return; }
      if (!a.ok) {
        slot.state = 'failed';
        slot.error = a.error;
        stats.failed++;
        return;
      }
      a.mod.gate = res.gate;
      slot.mod = a.mod;
      slot.key = idbKey;
      // item #2/B : l'optimiseur écarté remonte enfin (avant : le worker l'expédiait,
      // le service le laissait tomber — mesuré GUAR-i7-mesure §2.3). Slot seulement,
      // jamais l'IDB/modCache (diagnostic par-compile). Le chemin SET le laisse encore
      // tomber : AUCUN consommateur là (le panneau de garanties est SOLO) — consigné.
      if (res.optDiag !== undefined) slot.optDiag = res.optDiag;
      slot.state = 'ready';
      modCachePut(idbKey, { module: wm, bytes: res.bytes, meta: res.meta, gate: res.gate });
      if (db) await idbPut(db, idbKey, { bytes: res.bytes, meta: res.meta, gate: res.gate, bytesSha: await shaOfBytes(res.bytes) });
    })());
  }

  /** slot prêt pour (cfg, n barres) — cherche le bucket suffisant le plus petit, sinon kick. */
  function readySlot(entry: ScriptEntry, overrides: ReadonlyMap<number, number>, n: number): CfgSlot | null {
    const ik = inputsKeyOf(overrides);
    let best: CfgSlot | null = null;
    let bestKey = '';
    for (const [key, slot] of entry.byCfg) {
      if (!key.startsWith(ik + '@')) continue;
      if (slot.state === 'ready' && slot.mod && slot.mod.capacity >= n && (!best || slot.bucket < best.bucket)) { best = slot; bestKey = key; }
    }
    if (best) {
      entry.byCfg.delete(bestKey);
      entry.byCfg.set(bestKey, best); // récence LRU : la cfg SERVIE reste au chaud (jamais évincée sous les pulls)
      return best;
    }
    kickCompile(entry, overrides, bucketOf(n));
    return null;
  }

  // ── Q1 (P1.5) câblage : jeton NUMÉRIQUE du COUPLE (identité de l'objet cols, rev) —
  //    JAMAIS rev seul (piège documenté au run mutualisé : un bundle NEUF repart à rev=1 ⇒
  //    rev seul ferait sauter le bitCopy sur les colonnes STALE du bundle PRÉCÉDENT dans la
  //    mémoire du module — sorties fausses que la gate ne voit pas, la classe interdite par
  //    le catalogue « never auto-detect »). WeakMap cols → (rev → jeton frais) ; même
  //    (cols, rev) ⇒ même jeton ⇒ le handle saute la copie 6-colonnes ; tout autre couple ⇒
  //    jeton neuf ⇒ copie. Borne mémoire : 4 revs retenues par bundle (drag = même rev). ──
  let nextDataRev = 1;
  const colsRevTokens = new WeakMap<object, Map<number | string, number>>();
  // O1 : `agen` COMPOSE la clé du jeton pour un module à ACTIFS — le contrat du handle exige un
  // jeton « unique par dataset, actifs COMPRIS » (wasm-run:547) : un règlement d'actifs laisse
  // (cols, rev) INTACTS côté chart ; sans composition, le re-run post-settle servirait le
  // bitCopy-skip sur des colonnes d'ACTIF périmées dans la mémoire du module (sortie fausse
  // silencieuse). Modules mono : agen=0 ⇒ clé numérique inchangée. ⚠ ÉVICTION CROISÉE ACCEPTÉE
  // (A-r2 O1.b, LOW) : les clés number (mono) et string (actifs) partagent le cap-4 par cols —
  // sur un pane MIXTE en streaming d'actifs, le churn de gen peut évincer le jeton d'un def
  // mono ⇒ une re-copie SÛRE des 6 primaires (~1 bitCopy par 4 settles, ~µs amortis ; jamais
  // un stale — un jeton neuf force la copie). Caps séparés = registre T7 si mesuré utile.
  const dataRevOf = (tick?: { cols?: object; rev?: number }, agen = 0): number | undefined => {
    if (!tick || !tick.cols || typeof tick.cols !== 'object' || typeof tick.rev !== 'number' || !Number.isFinite(tick.rev)) return undefined;
    let m = colsRevTokens.get(tick.cols);
    if (!m) { m = new Map(); colsRevTokens.set(tick.cols, m); }
    const k = agen ? `${tick.rev}@${agen}` : tick.rev;
    let t = m.get(k);
    if (t === undefined) {
      t = nextDataRev++;
      m.set(k, t);
      if (m.size > 4) m.delete(m.keys().next().value as number | string);
    }
    return t;
  };

  // ── O1 multi-actifs : l'ALIGNEUR du service (colonnes as-of par actif, memoïsées) ─────
  // LE contrat moteur (§8.5(d) « l'hôte fetch + aligne ») : les colonnes d'actif livrées à
  // run()/runDag sont PRÉ-ALIGNÉES par asofAlignBars (close-gaté §8.5(b) — PAS l'alignAsOf
  // LOCF du compare, sémantique distincte par design). Memo par IDENTITÉ de cols (WeakMap,
  // le patron dataRevOf) × (rev duck-lu, assetsGen) ; byKey retient null pour une clé non
  // résolue — pas de re-tentative intra-génération (la source kick son fetch, le règlement
  // bump la génération). `assetsGen` ENTRE DANS LA CLÉ du cache de run des defs à actifs
  // (AssetsHook.gen) : un règlement invalide par clé NEUVE — on ne purge rien à la main.
  let assetsGen = 0;
  const assetSrc = opts?.assetSource;
  const alignCache = new WeakMap<object, { rev: number; gen: number; byKey: Map<string, AssetBars | null> }>();
  /** frontière NON FIABLE (source hôte) : bundle re-validé en forme — 6 Float64Array + stepSec
   * fini > 0 ; malformé ⇒ null (na, jamais un throw). */
  const saneBundle = (b: FluxAssetBundle | null): FluxAssetBundle | null => {
    if (!b || typeof b !== 'object') return null;
    for (const k of ['time', 'open', 'high', 'low', 'close', 'volume'] as const) if (!(b[k] instanceof Float64Array)) return null;
    return Number.isFinite(b.stepSec) && b.stepSec > 0 ? b : null;
  };
  const alignFor = (cols: object, time: Float64Array, keys: readonly string[]): Record<string, AssetBars> | null => {
    if (!assetSrc || keys.length === 0 || !(time instanceof Float64Array)) return null;
    const rev = (cols as { rev?: unknown }).rev;
    const revN = typeof rev === 'number' && Number.isFinite(rev) ? rev : NaN;
    let e = cols && typeof cols === 'object' ? alignCache.get(cols) : undefined;
    // NaN ≠ NaN ⇒ un cols sans rev ré-aligne à chaque pull (correct, non memoïsé — les hosts réels ont rev)
    if (!e || e.rev !== revN || e.gen !== assetsGen) {
      e = { rev: revN, gen: assetsGen, byKey: new Map() };
      if (cols && typeof cols === 'object') alignCache.set(cols, e);
    }
    const out: Record<string, AssetBars> = Object.create(null); // null-proto : une clé DSL '__proto__' reste une own-key inerte (R65)
    let any = false;
    for (const key of keys) {
      let v = e.byKey.get(key);
      if (v === undefined) {
        let b: FluxAssetBundle | null = null;
        let cs = NaN;
        try { b = saneBundle(assetSrc.seriesOf(key)); cs = Number(assetSrc.chartStepSec()); } catch { b = null; } // source hôte défaillante = na (totalité bridge)
        if (b && Number.isFinite(cs) && cs > 0) { stats.assetAligns++; v = asofAlignBars(b, time, b.stepSec, cs); }
        else { stats.assetMisses++; v = null; }
        e.byKey.set(key, v);
      }
      if (v) { out[key] = v; any = true; }
    }
    return any ? out : null;
  };
  const assetsHook: AssetsHook | undefined = assetSrc ? { gen: () => assetsGen, alignFor } : undefined;
  // T7.h/i r1-A/r2-A : les defs ASSET-LIVE enregistrés — au règlement, leur __regSeq est
  // bumpé NUMÉRIQUE FRACTIONNAIRE « base + 1 − 1/(2+gen) » (REG_SEQ_OF n'accepte QUE les
  // numbers [engine-core:95, la leçon r2 : un string collapse à 0 et fige la clé] ; jamais
  // entier ⇒ zéro collision avec les ++regSeq du re-register ; strictement croissant par
  // gen ⇒ CHAQUE règlement dérive ; base préservée au floor ⇒ un re-register repart propre)
  // ⇒ la cfgKey engine (type:REG_SEQ:cfg) DÉRIVE À CHAQUE settle ⇒ le sync post-repaint
  // REBUILD l'instance À FROID (nouveau stepper, alignement frais, checkpoints orphelins).
  // C'est le gen-fence EXISTANT de l'engine — isWarm/seed0-gen restent des CEINTURES.
  // Fenêtre consignée : un pull entre le settle et le sync suivant peut encore restaurer un
  // checkpoint de l'ancienne gen (1 frame, display-only, auto-guéri au sync — le batch,
  // lui, est immédiat par sa clé agen). Bornes consignées (r3) : le drift fractionnaire
  // tient jusqu'à g ≈ √(2^(52−⌊log2(base+1)⌋)) settles (~3M à base 1e3 — au-delà, gens
  // consécutives fusionnent à l'ulp, dégradation GRACIEUSE, jamais un collapse) ; le Set
  // assetLiveDefs n'évince pas les defs re-registrés (rétention bornée aux registrations,
  // le bump d'un orphelin est une écriture morte — REG_SEQ_OF lit registry[type]).
  const assetLiveDefs = new Set<Record<string, unknown>>();
  let offSettle: (() => void) | undefined;
  try {
    offSettle = assetSrc?.onSettle(() => {
      stats.assetSettles++; assetsGen++;
      for (const d of assetLiveDefs) d.__regSeq = Math.floor(Number(d.__regSeq)) + 1 - 1 / (2 + assetsGen);
      try { opts?.repaint?.(); } catch { /* repaint hôte défaillant : le re-pull naturel servira */ }
    });
  } catch { /* source sans bus d'événements : génération figée, na stable — dégradation propre */ }
  /** O1 (D6) : complète data.assets pour les clés de l'UNION du module MERGÉ absentes du data
   * du membre pullé — sans quoi le run PARTAGÉ du tick servirait na aux membres à actifs quand
   * un membre sans actifs pull en premier (la classe « data fonction PURE de cols », revue S4).
   * Muter data est local au pull (objet frais par run frais de runFor) ; un module SOLO ignore
   * les clés surnuméraires (uploadAssets lit SA méta). */
  const enrichAssets = (data: BarData, unionKeys: readonly string[] | undefined, tick?: { cols: object }): void => {
    if (!unionKeys?.length || !assetSrc) return;
    const missing = unionKeys.filter((k) => !data.assets || !(k in data.assets));
    if (!missing.length) return;
    const rec = alignFor(tick?.cols ?? data, data.time, missing);
    if (!rec) return;
    if (!data.assets) data.assets = Object.create(null) as Record<string, AssetBars>;
    for (const k of missing) { const v = rec[k]; if (v) data.assets[k] = v; }
  };

  function makeRunner(entry: ScriptEntry): WasmRunner {
    return (dag, data, overrides, cfgKey, tick) => {
      const n = data.close.length;
      entry.lastBars = n;
      // ── S4 : route par le SET co-actif d'abord (batch partagé M2b-2 + branche flotte §10.5).
      // Un retour null (module de set pas prêt, tick absent…) retombe sur le solo ci-dessous —
      // le service SERT toujours, mêmes octets quel que soit le chemin (I7 / 1≡N). NB stats :
      // un miss de set servi ensuite en solo compte 1 runnerMisses (du set) + 1 runnerServes.
      if (activeRunners !== null) {
        const viaSet = activeRunners.get(memberKeyOf(entry.source, overrides));
        if (viaSet !== undefined) {
          const ds = viaSet(dag, data, overrides, cfgKey, tick);
          if (ds !== null) return ds;
        }
      }
      const slot = readySlot(entry, overrides, n);
      if (!slot?.mod) { stats.runnerMisses++; return null; }
      stats.memHits++;
      const rev = dataRevOf(tick, slot.mod.meta.assetKeys?.length ? assetsGen : 0); // O1 : jeton composite pour un module à actifs (mêmes (cols,rev) mais gen neuf ⇒ re-upload — jamais de colonnes d'actif périmées)
      if (rev !== undefined) stats.dataRevRuns++;
      const r = slot.mod.run(data, rev); // Q1 : même (cols, rev) + même n ⇒ le handle saute le bitCopy
      if (!r.ok) { stats.runnerMisses++; return null; } // dégradation propre : l'interpréteur sert
      stats.runnerServes++;
      return toDisplaySinks(r) as DisplaySink[];
    };
  }

  function attachLive(def: Record<string, unknown>, entry: ScriptEntry): void {
    const meta = def.fluxMeta as FluxDefMeta | undefined;
    if (!meta) return;
    // O1 (D8, v1) : un def à ACTIFS n'attache pas de live REC — le stepper avance barre à
    // barre sans colonnes d'actifs (stageAssets servirait na : live-na ≠ batch-données,
    // divergence visible). Le batch memoïsé sert les MÊMES octets ; l'as-of live par
    // curseur monotone = différé T7 (registre O1).
    // T7.h/i #2 (live-asof — LÈVE le skip D8) : le stepper REC des defs à actifs stage
    // désormais bar.assets per-barre depuis les colonnes alignées MEMOÏSÉES du batch (mêmes
    // octets par construction) ; un règlement (gen) invalide les checkpoints via isWarm ⇒
    // re-seed FROID à l'alignement frais (jamais un état mixte). La bordure #8.4
    // « batch-seul » du foreign-HTF-live SE REFERME : `series(K).x @ live(tf(…))` est
    // rafraîchi per-frame par le live REC (forming clkaggfm sur colonnes as-of).
    // SANS hook (headless/hôte sans source d'actifs) : skip D8 INCHANGÉ, compté.
    const assetKeys = requiredAssets(meta.dag);
    if (assetKeys.length && !assetsHook) { stats.assetLiveSkips++; return; }
    if (assetKeys.length) assetLiveDefs.add(def); // r1-A : ce def sera gen-fencé au règlement (bump __regSeq)
    def.live = {
      kind: 'recursive',
      // S11 (§10) : les deux colonnes couleur SONT des sorties du descripteur — c'est ce qui les
      // fait allouer, rejouer et REBASER par le moteur exactement comme les séries, gratuitement
      // (checkpoints, fenêtre, persistance : rien de neuf). Elles ne sont PAS dans `def.series`,
      // donc le rendu ne les trace jamais : « sortie du moteur » et « série tracée » sont deux
      // listes distinctes, et c'est cette distinction qui rend le transport possible.
      // ABSENTES quand il n'y a pas de canal ⇒ descripteur byte-identique pour tout def existant.
      outputs: meta.colorIdx != null ? [...meta.seriesNames, COLOR_RGB, COLOR_A] : meta.seriesNames,
      make: (cfg: Record<string, number>, _bars?: number, need?: number) => {
        const overrides = overridesOf(cfg, meta.inputIds);
        // S4-P2 : dimensionner par le BESOIN D'ÉMISSION (la fenêtre du moteur, 3e arg),
        // JAMAIS par l'historique — warmup n'a pas de borne de capacité, le petit bucket
        // sert tout l'historique. Sans besoin (coldCompute, arité historique) : le plus
        // petit slot prêt. Au-delà de WINDOW_BUCKET_MAX on ne kicke RIEN (un fullSpan
        // géant appartient au régime BATCH, qui size par n) : null ⇒ fallback batch —
        // la compile géante a disparu du chemin live.
        const winNeed = typeof need === 'number' && Number.isFinite(need) && need > 1 ? Math.ceil(need) : 1;
        if (winNeed > WINDOW_BUCKET_MAX) { stats.liveNulls++; return null; }
        const slot = readySlot(entry, overrides, winNeed);
        if (!slot?.mod) { stats.liveNulls++; return null; } // engine-core retombe en batch PAR INSTANCE
        if (!slot.liveMod) {
          // instance LIVE DÉDIÉE : l'instance batch est reset par CHAQUE run() — le stepper
          // REC exige un état qui ne bouge qu'à advance/restore. Le restore INTÉGRAL rend
          // son partage entre pulls/instances de chart sûr par construction (étape 5).
          // Q2 : ré-instanciation depuis le cache de modules quand l'artefact y est (Module
          // chaud, zéro recompile). ÉVICTION (revue F1-A) : le Module retenu par le handle
          // du slot (P2.12) couvre le miss — le fallback octets recompilait en SYNC au main
          // (gel, contredit P3.4) alors que slot.mod.wasmModule est là par construction.
          const mc = slot.key ? modCacheGet(slot.key) : undefined;
          if (mc) stats.moduleCacheHits++;
          const a = attachCompiledFlux(slot.mod.bytes, slot.mod.meta, undefined, undefined, mc?.module ?? slot.mod.wasmModule);
          if (!a.ok) { stats.liveNulls++; return null; }
          slot.liveMod = a.mod;
        }
        stats.liveMakes++;
        const sp = recStepper(slot.liveMod, meta);
        if (assetKeys.length && assetsHook) {
          // r1-C : le staging vit AU SLOT (persiste entre pulls — timeArr/alignement ne se
          // reconstruisent qu'au changement cols/gen, O(n) par RÈGLEMENT comme le batch)
          const s = slot as { liveStaging?: ReturnType<typeof mkAssetStaging> };
          s.liveStaging ??= mkAssetStaging(assetKeys, assetsHook);
          // gen PER-STEPPER (le belt isWarm) — at/cols/hookGen PARTAGÉS au slot : le seed0
          // d'un stepper ne doit jamais « réchauffer » l'état d'un autre
          sp._assets = { gen: s.liveStaging.hookGen(), hookGen: s.liveStaging.hookGen, cols: s.liveStaging.cols, at: s.liveStaging.at };
        }
        return sp;
      },
      advance: recAdvance,
      feedRange: recFeedRange, // #12(d) : nourrissage par plage (chunks K du moteur) — natifs sans ce champ = chemin par-barre
    };
  }

  // ── SET co-actif (M2b-2) ──────────────────────────────────────────────────
  interface SetSlot { state: 'pending' | 'ready' | 'failed'; bucket: number; mod?: CompiledFlux; slices?: Array<{ sinkStart: number; sinkCount: number }>; error?: string }
  interface SetEntry { byBucket: Map<number, SetSlot>; partByBucket: Map<number, PartSlot> }
  const sets = new Map<string, SetEntry>();
  // Borne LRU (S4, revue passe-1 MED) : setActive pilote acquireSet depuis les ÉDITIONS de
  // l'utilisateur — un drag de knob déclare une clé canonique PAR VALEUR transitoire ; sans
  // éviction, chaque SetEntry (modules wasm mergés + tâches partition) resterait retenue à
  // vie. Ordre d'insertion de la Map = récence (setEntryOf ré-insère à l'accès, et les
  // ready*Slot passent par lui à CHAQUE pull) ⇒ l'ensemble ACTIF n'est jamais évincé ; un
  // set évincé puis re-déclaré se re-kicke (IDB couvre le gros du coût) — self-healing,
  // mêmes octets. 8 = large pour des ensembles co-actifs réels, petit pour la mémoire.
  const MAX_SET_ENTRIES = 8;
  /** même borne côté SOLO : CfgSlots par script (cfg × bucket) — voir kickCompile. */
  const MAX_CFG_SLOTS = 8;
  const setEntryOf = (base: string): SetEntry => {
    let entry = sets.get(base);
    if (entry) {
      sets.delete(base);
      sets.set(base, entry); // rafraîchit la récence (l'ordre d'insertion EST la file LRU)
      return entry;
    }
    entry = { byBucket: new Map(), partByBucket: new Map() };
    sets.set(base, entry);
    while (sets.size > MAX_SET_ENTRIES) {
      const oldest = sets.keys().next().value as string; // jamais celui qu'on vient d'insérer
      sets.delete(oldest);
    }
    return entry;
  };

  function acquireSet(members: readonly FluxSetMember[]): FluxSetHandle {
    // Totalité (revue S1 passe-4, LOW) : le garde valide la FORME (array borné, source string) PUIS
    // construit les overrides DÉFENSIVEMENT — `new Map(m.inputs ?? [])` JETTE sur un `inputs` présent
    // non-itérable-en-paires (appelant JS type-violant : 5, {}, 'ab', [1,2,3]…) ; une entrée publique
    // DOIT dégrader en handle no-op (même doctrine que source non-string, handleCompile null…), jamais
    // jeter — même en prod neutralisée (cette construction précède la garde capOf). Tout échec ⇒ bad.
    let bad = !Array.isArray(members) || members.length === 0 || members.length > N_ACTIVE_MAX
      || members.some((m) => !m || typeof m.source !== 'string');
    let mems: Array<{ source: string; overrides: Map<number, number> }> = [];
    if (!bad) {
      try {
        mems = members.map((m) => ({ source: m.source, overrides: new Map<number, number>(m.inputs ?? []) }));
      } catch {
        bad = true; // inputs non-itérable-en-paires : handle no-op, jamais un throw synchrone
      }
    }
    // ── décision FLOTTE (S1e) : coût M3a du set mergé, calculé MAIN-THREAD (pipeline
    // binaryen-free : sourceToDag → mergeDags → costOfDag). Coût du dag O0 = borne HAUTE
    // du coût optimisé réel (l'optimiseur ne fait que réduire) — un seuil sur O0 active
    // la flotte au plus tôt, jamais à tort d'un ordre de grandeur. Un membre qui ne parse
    // pas ⇒ pas de flotte (le chemin normal nomme l'erreur de compile). SKIP total quand
    // la capacité est absente : zéro travail ajouté aux environnements sans flotte.
    let costPerBar: number | null = null;
    if (!bad && capOf().enabled) {
      const dags = [];
      for (const mm of mems) {
        const l = sourceToDag(mm.source);
        if (!l.ok) break;
        dags.push(l.dag);
      }
      if (dags.length === mems.length) {
        const merged = mergeDags(dags);
        if (merged.ok) costPerBar = costOfDag(merged.dag);
      }
    }
    /** la flotte est-elle voulue pour CE tick (n barres) ? — le seuil du design §10.5. */
    const fleetWanted = (n: number): boolean => {
      if (costPerBar === null || fleetBroken) return false;
      const cap = capOf();
      return cap.enabled && costPerBar * n > (cap.thresholdCu ?? THRESHOLD_CU);
    };
    // clé CANONIQUE : tri par (sha(source), inputsKey) — même ensemble ⇒ même clé/module
    // quel que soit l'ordre d'acquisition (la value-invariance par script est prouvée M2a).
    const keyP: Promise<{ base: string; order: number[]; sliceIdxOf: number[] } | null> = bad
      ? Promise.resolve(null)
      : (async () => {
          const hs = await Promise.all(mems.map((m) => sha256Hex(m.source)));
          const tagged = mems.map((m, i) => ({ i, k: hs[i] + '|' + inputsKeyOf(m.overrides) }));
          const sorted = [...tagged].sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
          const order = sorted.map((t) => t.i); // position canonique j → index d'acquisition
          const sliceIdxOf = new Array(order.length).fill(0);
          for (let j = 0; j < order.length; j++) sliceIdxOf[order[j]] = j;
          return { base: 'set|' + sorted.map((t) => t.k).join('+'), order, sliceIdxOf };
        })();

    function kickSet(base: string, order: number[], bucket: number): SetSlot {
      const entry = setEntryOf(base);
      const existing = entry.byBucket.get(bucket);
      if (existing) return existing;
      const slot: SetSlot = { state: 'pending', bucket };
      entry.byBucket.set(bucket, slot);
      track((async () => {
        // même clé CANONIQUE que le solo (verrou L2) — programme = la base triée du set
        // (mergeDags + émission const-mode dans le worker, nMax navigateur)
        const idbKey = await toolchainCacheKey({ programId: base, mode: 'const', capacity: bucket, nMax: N_MAX });
        // Q2 étage MODULES : le set connu du process se ré-instancie chaud (les slices
        // vivent DANS l'entrée — validées à l'écriture du cache, jamais re-forgées)
        const mc = modCacheGet(idbKey);
        if (mc && mc.slices) {
          const a = safeAttach(mc.bytes, mc.meta, mc.module);
          if (a && a.ok) {
            a.mod.gate = mc.gate;
            slot.mod = a.mod;
            slot.slices = mc.slices;
            slot.state = 'ready';
            stats.moduleCacheHits++;
            return;
          }
          modCache.delete(idbKey);
        }
        const db = await dbPromise;
        if (db) {
          const rec = await idbGet(db, idbKey);
          if (rec && Array.isArray(rec.slices)) {
            const wm = await safeModuleAsync(rec.bytes); // P3.4 : async, zéro gel main
            const a = wm && safeAttach(rec.bytes, rec.meta, wm);
            // tranches = l'invariante EXACTE du merge : contiguës depuis 0 et couvrant tous
            // les sinks — des bornes seules laissaient un record corrompu à tranches
            // permutées/chevauchantes servir les colonnes du MAUVAIS membre (finding pass-1
            // LOW, même doctrine que validateMeta : un record IDB est non-fiable).
            let cursor = 0;
            const sane = wm && a && a.ok && rec.slices.length === order.length
              && rec.slices.every((sl) => {
                if (!sl || !Number.isInteger(sl.sinkStart) || !Number.isInteger(sl.sinkCount) || sl.sinkCount < 0 || sl.sinkStart !== cursor) return false;
                cursor += sl.sinkCount;
                return true;
              })
              && cursor === a.mod.meta.sinks.length;
            if (sane) {
              a.mod.gate = rec.gate;
              slot.mod = a.mod;
              slot.slices = rec.slices;
              slot.state = 'ready';
              stats.idbHits++;
              modCachePut(idbKey, { module: wm as WebAssembly.Module, bytes: rec.bytes, meta: rec.meta, gate: rec.gate, slices: rec.slices });
              verifyRecBg(db, idbKey, rec);
              return;
            }
          }
        }
        stats.compiles++;
        let res: Awaited<ReturnType<CompileTransport>>;
        try {
          res = await transport({
            source: '', inputs: [], capacity: bucket,
            set: order.map((i) => ({ source: mems[i].source, inputs: [...mems[i].overrides.entries()] })),
          });
        } catch { if (entry.byBucket.get(bucket) === slot) entry.byBucket.delete(bucket); return; }
        if (!res || typeof res !== 'object') { if (entry.byBucket.get(bucket) === slot) entry.byBucket.delete(bucket); return; }
        // réponse PARTITIONNÉE inattendue (la requête set mono n'a pas partition:true) :
        // transport violant le protocole ⇒ transitoire, re-kickable
        if (res.ok && 'tasks' in res) { if (entry.byBucket.get(bucket) === slot) entry.byBucket.delete(bucket); return; }
        if (!res.ok) {
          if (res.transient) { if (entry.byBucket.get(bucket) === slot) entry.byBucket.delete(bucket); return; }
          slot.state = 'failed';
          slot.error = res.error;
          stats.failed++;
          return;
        }
        const slices = (res as { slices?: SetSlot['slices'] }).slices;
        const wm = res.module ?? await safeModuleAsync(res.bytes); // P2.12 transporté, sinon P3.4 async
        const a = wm && safeAttach(res.bytes, res.meta, wm);
        if (wm === null || a === null) { if (entry.byBucket.get(bucket) === slot) entry.byBucket.delete(bucket); return; }
        if (!a.ok || !Array.isArray(slices) || slices.length !== order.length) {
          slot.state = 'failed';
          slot.error = a.ok ? 'réponse de set malformée (slices)' : a.error;
          stats.failed++;
          return;
        }
        a.mod.gate = res.gate;
        slot.mod = a.mod;
        slot.slices = slices;
        slot.state = 'ready';
        modCachePut(idbKey, { module: wm, bytes: res.bytes, meta: res.meta, gate: res.gate, slices });
        if (db) await idbPut(db, idbKey, { bytes: res.bytes, meta: res.meta, gate: res.gate, slices, bytesSha: await shaOfBytes(res.bytes) });
      })());
      return slot;
    }

    function readySetSlot(base: string, order: number[], n: number): SetSlot | null {
      const entry = setEntryOf(base); // via setEntryOf : chaque pull rafraîchit la récence LRU
      let best: SetSlot | null = null;
      for (const slot of entry.byBucket.values()) {
        if (slot.state === 'ready' && slot.mod && slot.mod.capacity >= n && (!best || slot.bucket < best.bucket)) best = slot;
      }
      if (best) return best;
      kickSet(base, order, bucketOf(n));
      return null;
    }

    /** compile PARTITIONNÉE (S1e) : {set, partition:true} → tâches gatées I7 + slices.
     * Miroir de kickSet SANS étage IDB (le mono couvre le cold start ; persister des
     * tâches = follow-up nommé). La réponse d'un transport est NON-FIABLE — la forme et
     * l'invariante d'ownership (chaque sink dans EXACTEMENT une tâche, tranches contiguës
     * depuis 0) sont validées AVANT le ready, même doctrine que le record IDB de set. */
    function kickPart(base: string, order: number[], bucket: number): PartSlot {
      const entry = setEntryOf(base);
      const existing = entry.partByBucket.get(bucket);
      if (existing) return existing;
      const slot: PartSlot = { state: 'pending', bucket };
      entry.partByBucket.set(bucket, slot);
      track((async () => {
        stats.compiles++;
        let res: Awaited<ReturnType<CompileTransport>>;
        try {
          res = await transport({
            source: '', inputs: [], capacity: bucket, partition: true,
            set: order.map((i) => ({ source: (mems[i] as (typeof mems)[number]).source, inputs: [...(mems[i] as (typeof mems)[number]).overrides.entries()] })),
          });
        } catch { if (entry.partByBucket.get(bucket) === slot) entry.partByBucket.delete(bucket); return; } // throw transport = transitoire (lignée pass-2)
        if (!res || typeof res !== 'object') { if (entry.partByBucket.get(bucket) === slot) entry.partByBucket.delete(bucket); return; } // résolution malformée (pass-3)
        if (!res.ok) {
          if (res.transient) { if (entry.partByBucket.get(bucket) === slot) entry.partByBucket.delete(bucket); return; }
          slot.state = 'failed';
          slot.error = res.error;
          stats.failed++;
          return;
        }
        // un transport qui répond en module UNIQUE à une requête partition:true (vieux
        // worker/injection) : la flotte ne peut pas servir — refus déterministe mémoïsé,
        // le mergé-mono (chemin normal) reste le service.
        if (!('tasks' in res)) {
          slot.state = 'failed';
          slot.error = 'réponse non partitionnée (transport sans mode partition)';
          stats.failed++;
          return;
        }
        const { tasks, slices } = res;
        // tranches par membre : la MÊME invariante que le record IDB de set (contiguës
        // depuis 0) — et l'ownership des sinks par tâche : couverture EXACTE, croissante.
        let cursor = 0;
        const slicesSane = Array.isArray(slices) && slices.length === order.length
          && slices.every((sl) => {
            if (!sl || !Number.isInteger(sl.sinkStart) || !Number.isInteger(sl.sinkCount) || sl.sinkCount < 0 || sl.sinkStart !== cursor) return false;
            cursor += sl.sinkCount;
            return true;
          });
        const totalSinks = cursor;
        const partTasks: PartTask[] = [];
        const ownerOf = new Array<[number, number] | undefined>(totalSinks).fill(undefined);
        let sane = slicesSane && Array.isArray(tasks) && tasks.length > 0;
        if (sane) {
          for (let t = 0; t < tasks.length && sane; t++) {
            const raw = tasks[t] as unknown as { bytes?: unknown; module?: unknown; meta?: CompiledMeta; sinkIdxs?: unknown; cost?: unknown; knobs?: unknown };
            let bytes: Uint8Array | null = null;
            try { bytes = new Uint8Array(raw.bytes as ArrayBuffer); } catch { /* non-coercible : 4e frère */ }
            const sinkIdxs = raw.sinkIdxs;
            const knobs = raw.knobs;
            if (!bytes || !raw.meta || !Array.isArray(sinkIdxs) || !Number.isFinite(raw.cost) || !Array.isArray(knobs)
              || !knobs.every((kn) => Array.isArray(kn) && kn.length === 2 && Number.isFinite(kn[0]) && Number.isFinite(kn[1]))) {
              sane = false;
              break;
            }
            for (let j = 0; j < sinkIdxs.length; j++) {
              const s = sinkIdxs[j] as number;
              if (!Number.isInteger(s) || s < 0 || s >= totalSinks || ownerOf[s] !== undefined
                || (j > 0 && s <= (sinkIdxs[j - 1] as number))) { sane = false; break; }
              ownerOf[s] = [t, j];
            }
            // P2.12 (finding scellage S1-A) : porter le Module transporté — sans lui,
            // PartTask.module restait undefined et le forward flotte (kickFleetRun) était
            // du code MORT : chaque worker MW recompilait les octets. Gardé instanceof :
            // une réponse forgée sans/avec faux module reste servable (fallback octets).
            if (sane) partTasks.push({ bytes, ...(raw.module instanceof WebAssembly.Module ? { module: raw.module } : {}), meta: raw.meta, sinkIdxs: sinkIdxs as number[], cost: Math.max(0, raw.cost as number), knobs: knobs as Array<[number, number]> });
          }
        }
        if (!sane || ownerOf.some((o) => o === undefined)) {
          slot.state = 'failed';
          slot.error = 'réponse partitionnée malformée (tâches/tranches incohérentes)';
          stats.failed++;
          return;
        }
        slot.tasks = partTasks;
        slot.slices = slices;
        slot.ownerOf = ownerOf as Array<[number, number]>;
        slot.assignment = planSchedule(partTasks.map((t) => t.cost), capOf().workers).assignment;
        slot.totalCost = partTasks.reduce((sum, t) => sum + t.cost, 0);
        // T7-SAB : l'union des actifs du lot — défensif (meta de transport NON-FIABLE : filter
        // Array/string ; la vraie porte reste validateMeta worker-side R54/R55/R56). Triée
        // (déterministe) ; l'ordre du LAYOUT SAB, lui, vient du tri de hostColumnsToSab.
        const au = new Set<string>();
        for (const t of partTasks) if (Array.isArray(t.meta.assetKeys)) for (const k of t.meta.assetKeys) if (typeof k === 'string') au.add(k);
        slot.assetUnion = [...au].sort();
        slot.state = 'ready';
      })());
      return slot;
    }

    function readyPartSlot(base: string, order: number[], n: number): PartSlot | null {
      const entry = setEntryOf(base); // via setEntryOf : récence LRU au pull, comme le mono
      let best: PartSlot | null = null;
      for (const slot of entry.partByBucket.values()) {
        // les tâches sont compilées à capacity = bucket : un n au-delà déborderait
        if (slot.state === 'ready' && slot.bucket >= n && (!best || slot.bucket < best.bucket)) best = slot;
      }
      if (best) return best;
      kickPart(base, order, bucketOf(n));
      return null;
    }

    // run MUTUALISÉ : un seul mod.run par (slot, TICK, n) — les N membres du même tick
    // lisent leurs tranches du même résultat. La clé du tick = l'OBJET cols du host
    // (identité STABLE par bundle — la même clé que le runCache solo, WeakMap-équivalente)
    // + rev : (a) rev seul servait des colonnes STALE quand un bundle NEUF repart à rev=1
    // (switch d'actif — finding pass-1 MED) ; (b) l'identité de data.close dérivé ne
    // matche JAMAIS entre membres (le contrat host close est f32 ⇒ runFor copie en f64
    // par membre — finding pass-2 MED, la mutualisation était défaite). Sans tick : pas
    // de partage (re-run par membre, correct mais non mutualisé).
    let lastRun: { slot: SetSlot; cols: object; rev: number; n: number; agen: number; sinks: ReturnType<CompiledFlux['run']> } | null = null;
    const runShared = (slot: SetSlot, data: Parameters<CompiledFlux['run']>[0], tick: { rev: number; cols: object } | undefined) => {
      const n = data.close.length;
      // O1 : un module de set à ACTIFS conditionne son memo à la génération d'actifs — un
      // règlement (fetch abouti/tf-switch) laisse (cols, rev) INTACTS côté chart : sans le
      // gen-check, le re-pull du repaint servirait le run PRÉ-règlement (na figé). Un set
      // SANS actifs (meta.assetKeys vide) garde le hit inconditionnel — zéro re-run au
      // settle, qui arrive à chaque tf-switch. [formulation amendée au sceau O1.b r3-A :
      // « mono-actif » était ambigu — un set à UN actif est bien gen-conditionné]
      if (tick && lastRun && lastRun.slot === slot && lastRun.cols === tick.cols && lastRun.rev === tick.rev && lastRun.n === n
        && (!(slot.mod as CompiledFlux).meta.assetKeys?.length || lastRun.agen === assetsGen)) return lastRun.sinks;
      const rev = dataRevOf(tick, (slot.mod as CompiledFlux).meta.assetKeys?.length ? assetsGen : 0); // O1 : jeton composite (cols, rev, gen) — cf. dataRevOf
      if (rev !== undefined) stats.dataRevRuns++;
      const r = (slot.mod as CompiledFlux).run(data, rev); // Q1 (même jeton que le solo — un couple (cols, rev) = UN jeton service-wide)
      stats.setRuns++;
      // ⚠ P3.2 : r.sinks porte des VUES flyweight dans la mémoire de slot.mod (plus des copies).
      // SÛR par l'invariant single-writer : SEUL runShared run slot.mod (live du set NON câblé,
      // cf. acquireSet §562-567) ⇒ ce memo taille-1 est remplacé à CHAQUE run, ses vues restent
      // courantes, et tout lecteur COPIE synchrone (runnerFor→toDisplaySinks→sink-f32.ts:42).
      // Si on câble le live du set : ce store DOIT copier (.slice) ou garder gen — sinon vue périmée.
      if (tick) lastRun = { slot, cols: tick.cols, rev: tick.rev, n, agen: assetsGen, sinks: r };
      return r;
    };

    // ── run FLOTTE (S1e) : memoïsé par TICK, même clé que runShared — l'OBJET cols du
    // host + rev + n (jamais data.close : copié f64 par membre, l'identité ne matche pas).
    // Le lot est ASYNCHRONE (postMessage) quand le runner est SYNCHRONE : le PREMIER hit
    // du tick lance le lot et sert le mergé-mono (LE fallback N=1, byte-identique par
    // 1≡N) ; les hits une fois le lot abouti — même tick re-pullé, ou membres servis
    // après le règlement — lisent leurs tranches du memo. UN runBatch par tick.
    //
    // PUSH+REPAINT (S4, task #8) : pendant le vol, chaque pull du MÊME tick servi mono
    // enregistre son tick.drop (l'invalidation chirurgicale de (cols, rev, cfg) dans le
    // cache de run de runFor). Au lot RÉSOLU : memo posé → drops appelés → opts.repaint —
    // le re-pull de l'hôte re-traverse compute → runFor (le cache est vide pour cette clé)
    // et le memo sert (fleetServes). Un lot ÉCHOUÉ n'invalide rien et ne repaint pas : le
    // mono en cache reste le bon service (mêmes octets par 1≡N).
    let lastFleet: { slot: PartSlot; cols: object; rev: number; n: number; agen: number; sinks: WasmSink[] } | null = null;
    let fleetPending: { cols: object; rev: number; n: number; drops: Array<() => void> } | null = null;
    const kickFleetRun = (slot: PartSlot, data: BarData, tick: WasmRunnerTick, n: number): void => {
      if (fleetPending !== null) {
        // lot déjà EN VOL : un pull du même tick s'inscrit pour l'invalidation du règlement ;
        // un pull d'un AUTRE tick (rev/cols/n différents) ne s'inscrit pas — le lot en vol ne
        // pourra pas le servir (le memo est clé par tick), son mono en cache reste juste.
        if (tick.drop && fleetPending.cols === tick.cols && fleetPending.rev === tick.rev && fleetPending.n === n) fleetPending.drops.push(tick.drop);
        return;
      }
      if (fleetBusy) return; // un lot à la fois — contention ≠ erreur
      const f = ensureFleet(timeoutForWork((slot.totalCost ?? 0) * n));
      if (f === null) { stats.fleetFallbacks++; return; } // spawn impossible : mono sert (bruyant en stats)
      // T7-SAB (D7 levé) : le lot embarque les colonnes d'ACTIFS alignées — les MÊMES octets
      // memoïsés que le mono/batch (enrichAssets → alignFor, identité de cache) : la parité
      // 1≡N s'étend aux actifs PAR CONSTRUCTION. Hook absent ⇒ no-op ⇒ data.assets absent des
      // DEUX côtés (na ≡ na). La génération du KICK est capturée : la donnée du lot est celle
      // de CE moment — au résolu, elle cle le memo et décide le push (staleAgen ci-dessous).
      enrichAssets(data, slot.assetUnion, tick);
      const agenAtKick = assetsGen;
      const tasks: FleetTask[] = (slot.tasks as PartTask[]).map((t, i) => ({ taskId: i, bytes: t.bytes, meta: t.meta, module: t.module, knobs: t.knobs })); // P2.12
      fleetPending = { cols: tick.cols, rev: tick.rev, n, drops: tick.drop ? [tick.drop] : [] };
      fleetBusy = true;
      track((async () => {
        try {
          const results = await f.runBatch(tasks, slot.assignment as number[], data);
          const sinks = recomposeFleet(slot, results, n);
          if (sinks !== null) {
            lastFleet = { slot, cols: tick.cols, rev: tick.rev, n, agen: agenAtKick, sinks };
            stats.fleetRuns++;
            // PUSH seulement si le tick réglé est ENCORE le tick courant du host : cols.rev
            // a pu tourner pendant le vol (tick live) — ce memo ne servira jamais un rev
            // périmé (clé stricte), les drops seraient des no-ops (garde e.rev) et le repaint
            // un full-render GASPILLÉ (revue passe-1). cols.rev absent (harnais runnerFor
            // direct, cols opaque) ⇒ indécidable ⇒ on pousse (défaut sûr : au pire un render).
            const liveRev = (tick.cols as { rev?: unknown }).rev;
            // T7-SAB : un RÈGLEMENT d'actifs pendant le vol rend le lot périmé au même titre
            // qu'un rev tourné — pas de push (le memo, clé agen, ne servira jamais ; les drops
            // ne partent pas : le mono en cache est le service JUSTE) ; le repaint du settle
            // (offSettle) ou le pull naturel suivant re-kicke à génération fraîche.
            const stale = (typeof liveRev === 'number' && liveRev !== tick.rev)
              || (((slot.assetUnion?.length ?? 0) > 0) && agenAtKick !== assetsGen);
            if (!stale) {
              // le memo est posé AVANT le push : un repaint synchrone qui re-pull immédiatement
              // est servi. Drops d'abord (sinon le re-pull lirait encore le mono en cache) ;
              // chaque drop est gardé — un échec n'interrompt ni les suivants ni le règlement.
              const drops = fleetPending !== null ? fleetPending.drops : [];
              for (const drop of drops) { try { drop(); } catch { /* drop hôte défaillant : les autres membres restent invalidés */ } }
              if (!fleetDisposed) { try { opts?.repaint?.(); } catch { /* repaint hôte défaillant : le memo servira au prochain pull naturel */ } }
            }
          } else {
            stats.fleetFallbacks++; // arité forgée : résultat écarté, jamais un démux faux
          }
        } catch {
          // timeout / worker mort / flotte poison / dispose en vol : le mergé-mono a servi
          // (ou servira) ce tick — bruyant en stats, silencieux pour l'utilisateur (§10.5)
          stats.fleetFallbacks++;
        } finally {
          fleetBusy = false;
          fleetPending = null;
        }
      })());
    };

    let resolved: { base: string; order: number[]; sliceIdxOf: number[] } | null = null;
    void keyP.then((k) => {
      resolved = k;
      if (!k) return;
      kickSet(k.base, k.order, 2048);
      // compile PARTITIONNÉE anticipée (S1e) : même bucket par défaut que le mono — le
      // premier lot flotte ne paie pas un tick de latence de compile en plus
      if (fleetWanted(2048)) kickPart(k.base, k.order, 2048);
    });
    // SYMÉTRIE avec register (kickCompile track SYNCHRONE) : la kickSet différée derrière keyP
    // (sha256 async) n'entre dans inflight qu'à SA résolution — un « acquireSet(m); await
    // whenIdle() » sans autre compile en vol retournait AVANT le démarrage du set (revue S1
    // passe-3, LOW). On track keyP lui-même, enregistré APRÈS le kick ci-dessus : l'ordre des
    // .then garantit qu'au retrait de ce tracker, kickSet a DÉJÀ peuplé inflight ; whenIdle
    // BOUCLE ⇒ il capte ensuite les compiles. keyP résout par construction (bad→null) ; le bras
    // reject (no-op) préserve le contrat « whenIdle ne jette jamais » même si keyP venait à rejeter.
    track(keyP.then(() => {}, () => {}));

    return {
      async whenReady() {
        const k = await keyP;
        if (!k) return false;
        // attend le slot du premier bucket kické (ou tout slot déjà prêt). Chaque itération
        // RÉ-ANCRE la récence LRU de la base attendue (setEntryOf) — sous une tempête
        // d'acquisitions, la base en attente n'est pas évincée entre deux réveils. Si elle
        // l'est QUAND MÊME (rafale extrême entre deux awaits, compile en vol sur l'entrée
        // orpheline) : false — ce qui RESPECTE le contrat (« false ⇒ les membres restent
        // servis par leurs chemins solo/interp ») ; un pull ultérieur re-kicke et re-sert.
        for (;;) {
          const entry = setEntryOf(k.base);
          const anyReady = [...entry.byBucket.values()].some((sl) => sl.state === 'ready');
          const allSettled = entry.byBucket.size > 0 && [...entry.byBucket.values()].every((sl) => sl.state !== 'pending');
          if (anyReady) return true;
          if (allSettled) return false;
          if (inflight.size === 0) return false;
          await Promise.all([...inflight]);
        }
      },
      runnerFor(i: number): WasmRunner {
        return (_dag, data, overrides, _cfgKey, tick) => {
          const k = resolved;
          if (!k || i < 0 || i >= mems.length) { stats.runnerMisses++; return null; }
          // garde de RÉGLAGES : le module de set est compilé aux cfg DÉCLARÉS (mode const)
          // — un pull à d'autres réglages retombe sur le chemin solo/interp du membre.
          if (inputsKeyOf(overrides) !== inputsKeyOf(mems[i].overrides)) { stats.runnerMisses++; return null; }
          const n = data.close.length;
          // ── branche FLOTTE (S1e, activée S4) : gardée par la sonde réelle (capOf : COI + cœurs)
          // et le seuil de coût M3a. Memo prêt pour ce tick → il sert (fleetServes, le témoin) ;
          // sinon le lot part en ASYNC (kickFleetRun) et le mergé-mono ci-dessous sert ce pull —
          // au règlement, push+repaint (drop du runCache des membres + opts.repaint) fait re-pull
          // l'hôte et le memo sert alors. Byte-identique dans tous les cas (1≡N).
          if (fleetWanted(n)) {
            const part = readyPartSlot(k.base, k.order, n);
            // T7-SAB (la garde D7 LEVÉE) : le SAB embarque AUSSI les colonnes d'actifs
            // alignées (hostColumnsToSab lit data.assets, enrichi au kick depuis alignFor
            // MEMOÏSÉ — mêmes octets que le mono par identité de cache : 1≡N-actifs par
            // construction ; hook absent = na des DEUX côtés, aucune garde requise). Le memo
            // d'un lot à actifs est conditionné à assetsGen (miroir lastRun) — jamais de
            // colonnes d'actif périmées servies après un règlement.
            if (part !== null && part.state === 'ready' && tick) {
              if (lastFleet && lastFleet.slot === part && lastFleet.cols === tick.cols && lastFleet.rev === tick.rev && lastFleet.n === n
                && (!(part.assetUnion?.length) || lastFleet.agen === assetsGen)) {
                const sl = (part.slices as Array<{ sinkStart: number; sinkCount: number }>)[k.sliceIdxOf[i]] as { sinkStart: number; sinkCount: number };
                stats.runnerServes++;
                stats.fleetServes++; // le témoin observable du chemin flotte (les octets seuls ≡ mono par 1≡N)
                return toDisplaySinks({ sinks: lastFleet.sinks.slice(sl.sinkStart, sl.sinkStart + sl.sinkCount) }) as DisplaySink[];
              }
              kickFleetRun(part, data, tick, n);
            }
          }
          // ── mergé-mono : LE chemin de service (et le fallback N=1 de la flotte) ──
          const slot = readySetSlot(k.base, k.order, n);
          if (!slot?.mod || !slot.slices) { stats.runnerMisses++; return null; }
          enrichAssets(data, (slot.mod as CompiledFlux).meta.assetKeys, tick); // O1 (D6) : l'UNION du module mergé — le run PARTAGÉ sert TOUS les membres, actifs compris, quel que soit l'ordre des pulls
          const r = runShared(slot, data, tick);
          if (!r.ok) { stats.runnerMisses++; return null; }
          const sl = slot.slices[k.sliceIdxOf[i]];
          stats.runnerServes++;
          return toDisplaySinks({ sinks: r.sinks.slice(sl.sinkStart, sl.sinkStart + sl.sinkCount) }) as DisplaySink[];
        };
      },
      stateWidth() {
        const k = resolved;
        if (!k) return null;
        const entry = sets.get(k.base);
        if (!entry) return null;
        for (const sl of entry.byBucket.values()) if (sl.state === 'ready' && sl.mod) return sl.mod.stateWidth;
        return null;
      },
    };
  }

  return {
    register(registry, source, regOpts) {
      // source non-string (pass-5) : entryOf calculerait sha256Hex(source) AVANT la garde
      // non-string de sourceToDag — un Symbol/toString-qui-jette rendrait une entry.hash
      // rejetée jamais awaitée (rejet non-géré). Déléguer d'abord au chemin gardé (ErrParse
      // propre, aucune promesse de hash créée) — cohérent avec la défense de sourceToDag.
      if (typeof source !== 'string') return registerFluxIndicator(registry, source, regOpts);
      const entry = entryOf(source);
      const r = registerFluxIndicator(registry, source, { ...regOpts, wasmRunner: makeRunner(entry), ...(assetsHook ? { assetsHook } : {}) });
      if (!r.ok) return r;
      // item #2/B : mappé au SEUL chemin ok — un refus laisse l'id sur sa dernière entrée
      // SERVIE (le panneau est masqué là, status error). Le fait est épinglé (`ik`) aux
      // DÉFAUTS du 1er def à méta, posés ci-dessous dans la boucle.
      let pinned = false;
      for (const type of r.types) {
        const def = registry[type] as Record<string, unknown>;
        attachLive(def, entry);
        const meta = def.fluxMeta as FluxDefMeta | undefined;
        if (meta) {
          // S4 : la matière de setActive — un type ré-enregistré (même id, source neuve)
          // POINTE désormais la nouvelle entry ; les instances du vieux def manqueront le
          // set (clé au vieux source) et serviront solo jusqu'au prochain setActive.
          registeredTypes.set(type, { entry, inputIds: meta.inputIds });
          const ov = overridesOf(def.defaults as Record<string, number>, meta.inputIds);
          if (!pinned) { idEntries.set(regOpts.id, { entry, ik: inputsKeyOf(ov) }); pinned = true; }
          kickCompile(entry, ov, bucketOf(Math.max(entry.lastBars, 1)));
        }
      }
      if (!pinned) idEntries.set(regOpts.id, { entry, ik: null });
      return r;
    },
    acquireSet,
    setActive,
    async whenIdle() {
      while (inflight.size > 0) await Promise.all([...inflight]);
    },
    gateFactOf(id) {
      if (svcDisposed) return null; // r5 A-F1 : la surface B entière est MORTE post-dispose (un register post-dispose re-peuplait idEntries et le fait ressortait)
      const m = idEntries.get(id);
      if (!m) return null;
      // slot des DÉFAUTS du register (r1 A-F5 : « première prête » dérivait sous l'éviction
      // LRU d'un drag de knob — la ligne changeait de cfg sans que la source change) ; les
      // buckets d'une même cfg portent le MÊME corpus (bars dépend du programme+cfg, pas de
      // la capacité). mod.gate absent (record IDB d'avant-schéma) ⇒ pas de fait — fail-closed.
      for (const [key, slot] of m.entry.byCfg) {
        if (m.ik !== null && !key.startsWith(m.ik + '@')) continue; // épinglé aux DÉFAUTS
        if (slot.state === 'ready' && slot.mod?.gate) return { ...slot.mod.gate, ...(slot.optDiag !== undefined ? { optDiag: slot.optDiag } : {}) };
      }
      return null;
    },
    onCompileSettled(cb) {
      if (svcDisposed) return () => {}; // r5 A-F1 : un abonnement post-dispose est MORT-NÉ — les DEUX moitiés du bus sont fermées (clear() couvre l'avant, cette garde couvre l'après)
      settleCbs.add(cb);
      return () => { settleCbs.delete(cb); };
    },
    stats: () => ({ ...stats, setEntries: sets.size, cfgSlots: [...scripts.values()].reduce((n, e) => n + e.byCfg.size, 0) }),
    dispose() {
      fleetDisposed = true; // AVANT le dispose flotte : un pull post-dispose ne re-spawne plus (finding revue passe-1 LOW)
      svcDisposed = true; // r5 A-F1 : la surface item #2/B (bus + fait) meurt au dispose — position dans dispose() INDIFFÉRENTE (mesuré r6-B), placée tôt par lisibilité
      activeRunners = null; // le routage set s'éteint — un pull post-dispose retombe solo/interp
      try { offSettle?.(); } catch { /* bus hôte défaillant : plus rien à désabonner */ } // O1 : le service ne réagit plus aux règlements d'actifs
      settleCbs.clear(); // item #2/B : plus d'abonnés notifiés (un règlement en vol post-dispose tire dans le vide)
      idEntries.clear();
      modCache.clear(); // Q2 : les Modules retenus (0.5-2 Mo/entrée) partent avec le service
      ownTransport?.dispose();
      // le reject d'un lot en vol part SYNCHRONEMENT pendant cet appel — il est attrapé
      // par le try/catch du run flotte (compté en fallback), jamais un rejet non-géré
      void fleet?.dispose();
      fleet = null;
    },
  };
}
