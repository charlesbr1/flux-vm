// src/flux/lang/workers.ts — MW-2 (design §10.4) : la FLOTTE worker_threads. Compile sur le
// MAIN (binaryen), expédie bytes+meta aux workers, colonnes hôtes dans UN
// SharedArrayBuffer (écrit une fois, bit-exact — zéro sérialisation postMessage de
// données), résultats par TRANSFERT, barrière = la collecte des done (v1 : un niveau,
// tâches indépendantes — MW-0). L'assignation est PILOTÉE par le plan (LPT) : le 1≡N
// tient par construction (§10.3), le harnais le re-prouve sur les threads RÉELS.
//
// BROWSER-SAFE par construction : node:worker_threads n'est importé que DYNAMIQUEMENT
// dans spawnFleet() — ce module se charge partout, la flotte ne s'instancie qu'en node
// (le port Web Worker browser = câblage service, derrière crossOriginIsolated,
// fallback N=1 automatique — §10.4).

import type { CompiledMeta } from './wasm-run.ts';
import type { BarData } from './interp.ts';
import { hostColumnsToSab, type DoneMsg, type RunMsg } from './mw-core.ts'; // cœur partagé : protocole RunMsg/DoneMsg + builder SAB

export interface FleetTask {
  taskId: number;
  bytes: Uint8Array;
  meta: CompiledMeta;
  /** P2.12 : Module gaté de la tâche — clone structuré vers le worker (NativeModule
   * partagé, zéro recompile par worker) ; absent = le worker compile depuis bytes. */
  module?: WebAssembly.Module;
  /** réglages de knobs (ids LOCAUX au module de la tâche) — appliqués à CHAQUE run
   * (contrat pool/M3 : les cellules portent les résidus, jamais de valeur implicite). */
  knobs?: Array<[number, number]>;
  /** jitter de TEST seedé (≤ 50 ms, borné par le worker) — varie les complétions. */
  delayMs?: number;
}

export interface FleetResult {
  taskId: number;
  /** colonnes par sink (ordre des sinks du module), bit-exactes. */
  columns: Float64Array[][];
}

export interface Fleet {
  readonly size: number;
  /** exécute le lot : chaque tâche part au worker de `assignment[i]` (clampé) ; rend
   * les résultats indexés par tâche. UNE tâche en erreur rejette avec son taskId —
   * les autres finissent, la flotte reste utilisable. CONTRAT : UN lot à la fois (un
   * 2e runBatch en vol rejette immédiatement) ; taskIds uniques et assignment finie
   * exigés ; un worker mort ou un dispose() en vol REJETTENT le lot (jamais un hang).
   * MW-3 : `opts.retries` rejoue le LOT ENTIER après une mort de worker (les tâches
   * sont PURES — le rejeu est byte-identique par construction), en re-spawnant les
   * workers morts d'abord ; le protocole ignore les done DUPLIQUÉS et INCONNUS. */
  runBatch(tasks: readonly FleetTask[], assignment: readonly number[], data: BarData, opts?: { retries?: number }): Promise<FleetResult[]>;
  /** instrumentation Atomics {claimed, done} du DERNIER lot (base MW-4). */
  progress(): { claimed: number; done: number };
  /** MW-3 : tue le worker i et le RE-SPAWN aussitôt (self-healing — rotation/test).
   * Un lot en vol rejettera par son onExit ; un retry le rejouera sur la flotte saine. */
  killWorker(i: number): Promise<void>;
  /** compteurs de résilience MW-3 (cumulés sur la vie de la flotte). */
  resilience(): { respawns: number; retriedBatches: number };
  dispose(): Promise<void>;
}

/** surface Worker MINIMALE utilisée par la flotte node (audit E2 — seam d'injection symétrique au
 *  browser SpawnBrowserOpts.WorkerCtor). Un WorkerCtor de TEST peut forger le protocole (stale
 *  batchId / done inconnu / dupliqué / mis-route) sur de VRAIS threads (postMessage + SAB + transfert
 *  réels), là où le jumeau browser est un mock même-process (ni clone ni transfert cross-thread). */
export interface NodeFleetWorkerLike {
  on(event: 'message', fn: (m: DoneMsg) => void): void;
  on(event: 'error', fn: (e: Error) => void): void;
  on(event: 'exit', fn: (code: number) => void): void;
  off(event: 'message', fn: (m: DoneMsg) => void): void;
  off(event: 'error', fn: (e: Error) => void): void;
  off(event: 'exit', fn: (code: number) => void): void;
  postMessage(msg: unknown, transfer?: readonly unknown[]): void;
  terminate(): Promise<number> | void;
  readonly threadId: number;
}
export interface SpawnFleetOpts {
  /** injection de constructeur Worker (défaut : node Worker) — symétrie avec le browser, pour forger
   *  le protocole sur de vrais threads dans les tests. Prod : jamais passé ⇒ comportement inchangé. */
  WorkerCtor?: new (url: URL) => NodeFleetWorkerLike;
}

export async function spawnFleet(workers: number, opts?: SpawnFleetOpts): Promise<Fleet> {
  const { Worker } = await import('node:worker_threads');
  const N = Math.max(1, Math.floor(Number.isFinite(workers) ? workers : 1));
  const url = new URL('./mw-worker.ts', import.meta.url);
  const Ctor: new (url: URL) => NodeFleetWorkerLike = opts?.WorkerCtor ?? (Worker as unknown as new (url: URL) => NodeFleetWorkerLike);
  const fleet: NodeFleetWorkerLike[] = Array.from({ length: N }, () => new Ctor(url));
  let respawns = 0;
  let retriedBatches = 0;
  let lastProgress: Int32Array | null = null;
  // findings pass-1 (2 HIGH) : UN lot à la fois (contrat gardé — un 2e runBatch en vol
  // REJETTE) + époque de lot dans chaque message (défense : un done tardif d'un lot
  // mort est ignoré) + un worker qui MEURT ('error'/'exit') ou un dispose() en vol
  // REJETTENT le lot au lieu de le suspendre à jamais.
  let batchSeq = 0;
  let inFlightAbort: ((reason: string) => void) | null = null;
  let disposed = false; // finding pass-2 (MED) : un runBatch post-dispose HANGAIT à jamais
  // (postMessage sur worker terminé = ignoré en silence, pending jamais décrémenté)

  const runOnce = (tasks: readonly FleetTask[], assignment: readonly number[], data: BarData): Promise<FleetResult[]> => {
    if (disposed) {
      return Promise.reject(new Error('runBatch : flotte disposée — spawnFleet une nouvelle'));
    }
    if (inFlightAbort !== null) {
      return Promise.reject(new Error('runBatch : un lot est déjà en vol — la flotte exécute UN lot à la fois (contrat)'));
    }
    // préconditions publiques (finding pass-1 LOW) : taskIds uniques, assignment finie
    const seen = new Set<number>();
    for (const t of tasks) {
      if (seen.has(t.taskId)) return Promise.reject(new Error(`runBatch : taskId ${t.taskId} dupliqué`));
      seen.add(t.taskId);
    }
    for (let i = 0; i < tasks.length; i++) {
      if (!Number.isFinite(assignment[i] ?? 0)) return Promise.reject(new Error(`runBatch : assignment[${i}] non fini`));
    }
    const { sab, bars, assetKeys } = hostColumnsToSab(data); // T7-SAB : colonnes d'actifs comprises
    const progress = new SharedArrayBuffer(8);
    lastProgress = new Int32Array(progress);
    if (tasks.length === 0) return Promise.resolve([]);
    const batchId = ++batchSeq;
    return new Promise<FleetResult[]>((resolve, reject) => {
      const out: FleetResult[] = [];
      let pending = tasks.length;
      let settled = false;
      const offAll = (): void => {
        for (let wIdx = 0; wIdx < fleet.length; wIdx++) {
          const w = fleet[wIdx];
          w.off('message', msgListeners[wIdx] as (m: DoneMsg) => void); // MÊME réf que .on (par-worker)
          w.off('error', onErr);
          w.off('exit', onExit);
        }
        inFlightAbort = null;
      };
      const settle = (err: string | null): void => {
        if (settled) return;
        settled = true;
        offAll();
        if (err !== null) reject(new Error(err));
        else resolve(out.sort((x, y) => x.taskId - y.taskId));
      };
      let failed: string | null = null;
      const doneIds = new Set<number>(); // MW-3 : un done DUPLIQUÉ forgé décrémentait pending 2× (settle prématuré)
      const validIds = new Set(tasks.map((t) => t.taskId));
      const taskWorker = new Map<number, number>(); // taskId → worker ASSIGNÉ (rempli à l'envoi ci-dessous)
      const onDone = (m: DoneMsg, firingWorker: number): void => {
        if (!m || m.kind !== 'done' || m.batchId !== batchId) return; // époque : jamais un done d'un autre lot
        if (!validIds.has(m.taskId) || doneIds.has(m.taskId)) return; // MW-3 : inconnu/dupliqué ignorés
        // done d'un worker NON assigné à cette tâche (mislabel/mis-route par un WorkerCtor forgé) : ignoré →
        // le lot EXPIRE bruyamment au lieu de mélanger silencieusement les colonnes. INERTE pour les vrais
        // workers (mw-core echo le taskId reçu sur canal privé) — même famille de gardes que dup/inconnu/stale.
        if (taskWorker.get(m.taskId) !== firingWorker) return;
        doneIds.add(m.taskId);
        if (m.error !== undefined) {
          failed = failed ?? `tâche ${m.taskId} : ${m.error}`;
        } else {
          out.push({
            taskId: m.taskId,
            columns: (m.columns as ArrayBuffer[][]).map((sink) => sink.map((b) => new Float64Array(b))),
          });
        }
        pending--;
        if (pending === 0) settle(failed);
      };
      const onErr = (e: Error): void => settle(`worker mort (error) pendant le lot : ${e.message}`);
      // TOUT exit pendant un lot est anormal, code 0 COMPRIS (finding : terminate() d'un
      // worker encore en CHARGEMENT de module — fenêtre ~10-60 ms — sort avec code 0 ;
      // le filtre code!==0 laissait le lot pendre à jamais, ~50% des kills). Nos workers
      // ne quittent JAMAIS d'eux-mêmes ; dispose() settle « disposée » AVANT ses
      // terminate, donc ce chemin ne concerne que les morts non-sollicitées et killWorker.
      const onExit = (code: number): void => settle(`worker mort (exit ${code}) pendant le lot`);
      inFlightAbort = (reason: string) => settle(reason);
      const msgListeners = fleet.map((_, wIdx) => (m: DoneMsg) => onDone(m, wIdx)); // 1 listener/worker (ref stable pour .off)
      for (let wIdx = 0; wIdx < fleet.length; wIdx++) {
        const w = fleet[wIdx];
        w.on('message', msgListeners[wIdx] as (m: DoneMsg) => void);
        w.on('error', onErr);
        w.on('exit', onExit);
      }
      for (let i = 0; i < tasks.length; i++) {
        const t = tasks[i] as FleetTask;
        const wi = Math.min(N - 1, Math.max(0, Math.floor(assignment[i] ?? 0)));
        taskWorker.set(t.taskId, wi); // lie la tâche à SON worker (garde de mis-route dans onDone)
        const runMsg: RunMsg = { // typé contre le protocole du cœur : tout drift attrapé par tsc
          kind: 'run',
          batchId,
          taskId: t.taskId,
          bytes: t.bytes,
          meta: t.meta,
          module: t.module ?? null, // P2.12
          knobs: t.knobs ?? null,
          sab,
          bars,
          assetKeys,
          progress,
          delayMs: t.delayMs ?? 0,
        };
        (fleet[wi]).postMessage(runMsg);
      }
    });
  };

  // MW-3 : TOUTE opération de maintenance (respawn/kill/dispose) passe par un MUTEX
  // série — deux respawns concurrents du même slot (killWorker × retry) créaient un
  // worker ORPHELIN jamais terminé (le process node ne quitte plus : hang de la suite).
  let maintenance: Promise<void> = Promise.resolve();
  const serialized = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = maintenance.then(fn, fn);
    maintenance = run.then(() => undefined, () => undefined);
    return run;
  };

  const respawnDeadLocked = async (): Promise<void> => {
    if (disposed) return; // dispose enfilé avant nous (mutex FIFO) : ne PAS re-spawner (sinon N orphelins) — miroir du garde browser (revue S1 passe-2)
    for (let i = 0; i < fleet.length; i++) {
      const w = fleet[i];
      if (w.threadId === -1) { // mort (exit) — les vivants ne sont JAMAIS recyclés ici
        fleet[i] = new Ctor(url);
        respawns++;
      }
    }
  };

  const runBatch = async (tasks: readonly FleetTask[], assignment: readonly number[], data: BarData, opts?: { retries?: number }): Promise<FleetResult[]> => {
    // `retries` DÉFENSIF (revue S1 passe-5) : non-fini (NaN/∞) ⇒ `attempt >= NaN/∞` false à jamais →
    // rejeu non-borné = HANG (contrat « jamais un hang »). Number.isFinite ⇒ 0 (miroir de N l.57).
    const r = opts?.retries;
    const max = Number.isFinite(r) ? Math.max(0, Math.floor(r as number)) : 0;
    for (let attempt = 0; ; attempt++) {
      try {
        return await runOnce(tasks, assignment, data);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        // seul le crash de WORKER se rejoue (pureté ⇒ byte-identique) — les erreurs de
        // TÂCHE (compile/run) et de contrat (préconditions, dispose) sont déterministes
        if (attempt >= max || disposed || !/worker mort/.test(msg)) throw e;
        retriedBatches++;
        await serialized(respawnDeadLocked); // self-healing : seuls les morts renaissent
      }
    }
  };

  return {
    size: N,
    runBatch,
    killWorker: (i: number) => serialized(async () => {
      if (disposed) throw new Error('killWorker : flotte disposée — spawnFleet une nouvelle'); // sinon worker ORPHELIN (revue S1 passe-2, miroir du browser)
      const idx = Math.min(N - 1, Math.max(0, Math.floor(Number.isFinite(i) ? i : 0)));
      const old = fleet[idx];
      await old.terminate();
      fleet[idx] = new Ctor(url);
      respawns++;
    }),
    resilience: () => ({ respawns, retriedBatches }),
    progress: () => ({
      claimed: lastProgress ? Atomics.load(lastProgress, 0) : 0,
      done: lastProgress ? Atomics.load(lastProgress, 1) : 0,
    }),
    dispose: () => serialized(async () => {
      disposed = true;
      if (inFlightAbort !== null) inFlightAbort('flotte disposée pendant le lot');
      await Promise.all(fleet.map((w) => w.terminate()));
    }),
  };
}
