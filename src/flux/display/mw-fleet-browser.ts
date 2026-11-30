// src/flux/display/mw-fleet-browser.ts — S1c (design §10.5) : la FLOTTE Web Worker (browser) du
// multi-worker Flux. MÊME interface `Fleet` que la flotte node (lang/workers.ts) — ses types sont
// importés en `import type` (effacés au build : ZÉRO couplage runtime à workers.ts, donc à son
// import dynamique node:worker_threads). Le protocole (RunMsg/DoneMsg) et le builder SAB des
// colonnes hôtes viennent du cœur partagé mw-core (browser-safe).
//
// Deltas node → browser (possédés ICI, design §10.5) :
//   · new Worker(url, { type: 'module' }) — requis (module worker) ; peut JETER (précédent
//     flux-service:174) : au spawn initial l'exception REMONTE (le service retombe sur
//     mergé-mono) ; au respawn (callback de timer) elle est CONTENUE → flotte marquée MORTE ;
//   · PAS d'événement 'exit', PAS de threadId — un Web Worker ne meurt jamais en silence : un
//     throw non-catché déclenche `onerror` → reject nommé du lot ; un trap wasm est attrapé
//     in-worker (runTask est TOTAL) → done{error}. Le SEUL hazard restant = tâche PENDUE (ni
//     throw ni réponse) → TIMEOUT de lot (`batchTimeoutMs`, fourni par l'appelant — le service
//     le dérive de costOfDag×bars avec une marge généreuse, S1e) ;
//   · à CHAQUE échec d'infrastructure (timeout OU onerror) : reject nommé PUIS terminate+respawn
//     de TOUS les workers (pas de threadId pour cibler les morts — le reset est GLOBAL ; l'état
//     est perdu, c'est OK : les tâches sont PURES, `{retries}` rejoue byte-identique — même loi
//     que MW-3). L'époque `batchId` avale tout done tardif d'un worker remplacé ; un kill PENDANT
//     un lot se résout par le timeout du lot (pas d'exit à écouter) ;
//   · terminate() est SYNC (void) — kill/respawn/dispose sont entièrement synchrones : AUCUN
//     await ⇒ aucune interleave possible, le mutex de maintenance du node est superflu.
// Hérité VERBATIM de workers.ts : UN lot à la fois (un 2e runBatch en vol rejette), préconditions
// (taskIds uniques, assignment finie), gardes done DUPLIQUÉ/INCONNU (doneIds/validIds), dispose()
// pose `disposed` et rejette le lot en vol (SYNCHRONEMENT — les tests attachent leur
// assert.rejects AVANT l'appel), retry SEULEMENT sur échec d'infrastructure (les erreurs de
// tâche/contrat sont déterministes — les rejouer ne changerait rien).
//
// SEAM de test : le constructeur de Worker est INJECTABLE (`WorkerCtor`, défaut = le `Worker`
// global du navigateur) — les tests node passent un mock déterministe qui exécute le VRAI
// runTask ; le transport Web Worker réel (crossOriginIsolated) se prouve en S1f (Playwright).

import type { Fleet, FleetTask, FleetResult } from '../lang/workers.ts';
import type { BarData } from '../lang/interp.ts';
import { hostColumnsToSab } from '../lang/mw-core.ts';
import type { DoneMsg, RunMsg } from '../lang/mw-core.ts';

/** Le sous-ensemble de l'API DOM `Worker` que la flotte consomme — la surface du seam de test. */
export interface BrowserWorkerLike {
  onmessage: ((e: { data: DoneMsg }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  postMessage(msg: RunMsg, transfer?: Transferable[]): void;
  terminate(): void;
}

export interface SpawnBrowserOpts {
  /** délai maximal d'UN lot (ms, fini > 0) — la SEULE détection de mort browser-side. */
  batchTimeoutMs: number;
  /** seam de test : constructeur de Worker injecté (défaut = le `Worker` global du navigateur). */
  WorkerCtor?: new (url: URL | string, o?: { type: 'module' }) => BrowserWorkerLike;
  /** URL du worker (défaut : l'entrée S1b — réécrite par le build S1d, WORKER_IMPORTERS). */
  workerUrl?: URL | string;
}

/** message d'une exception/ErrorEvent de provenance inconnue (onerror reçoit un ErrorEvent DOM). */
const errMessage = (e: unknown): string =>
  (e !== null && typeof e === 'object' && 'message' in e) ? String((e as { message: unknown }).message) : String(e);

/** La flotte browser — SYNCHRONE (aucun import dynamique à attendre, contrairement à spawnFleet). */
export function spawnFleetBrowser(workers: number, opts: SpawnBrowserOpts): Fleet {
  const { batchTimeoutMs } = opts;
  if (!Number.isFinite(batchTimeoutMs) || batchTimeoutMs <= 0) {
    throw new Error('spawnFleetBrowser : batchTimeoutMs doit être un nombre fini > 0 (le service le dérive de costOfDag×bars — S1e)');
  }
  const Ctor = opts.WorkerCtor
    ?? (globalThis as { Worker?: new (url: URL | string, o?: { type: 'module' }) => BrowserWorkerLike }).Worker;
  if (Ctor === undefined) {
    throw new Error('spawnFleetBrowser : aucun constructeur Worker (ni WorkerCtor injecté, ni Worker global)');
  }
  const url = opts.workerUrl ?? new URL('./mw-worker-browser.ts', import.meta.url);
  const N = Math.max(1, Math.floor(Number.isFinite(workers) ? workers : 1));
  const mkWorker = (): BrowserWorkerLike => new Ctor(url, { type: 'module' }); // ⚠ peut JETER — chaque site d'appel le possède
  const fleet: BrowserWorkerLike[] = Array.from({ length: N }, () => mkWorker());
  let respawns = 0;
  let retriedBatches = 0;
  let lastProgress: Int32Array | null = null;
  let batchSeq = 0;
  let inFlightAbort: ((reason: string) => void) | null = null;
  let disposed = false; // même finding que le node : un runBatch post-dispose HANGAIT à jamais
  // flotte POISON : un respawn dont `new Worker` a JETÉ laisse un slot irremplaçable — tout
  // runBatch suivant rejette IMMÉDIATEMENT nommé (jamais un hang) ; le service retombe mergé-mono.
  let broken: string | null = null;

  // reset GLOBAL (échec d'infrastructure : timeout ou onerror) — détache, terminate (SYNC),
  // re-spawn TOUS les slots. Un done tardif d'un ancien worker est doublement neutralisé :
  // handlers détachés ici + époque batchId côté runOnce. Appelé depuis des callbacks de
  // timer/onerror : ne laisse JAMAIS fuir une exception (new Worker peut jeter → poison nommé).
  const respawnAll = (): void => {
    for (let i = 0; i < fleet.length; i++) {
      const w = fleet[i] as BrowserWorkerLike;
      w.onmessage = null;
      w.onerror = null;
      w.terminate();
      try {
        fleet[i] = mkWorker();
        respawns++;
      } catch (e) {
        broken = broken ?? `flotte morte (respawn échoué : ${errMessage(e)}) — spawnFleetBrowser une nouvelle`;
      }
    }
  };

  const runOnce = (tasks: readonly FleetTask[], assignment: readonly number[], data: BarData): Promise<FleetResult[]> => {
    if (broken !== null) {
      return Promise.reject(new Error(`runBatch : ${broken}`));
    }
    if (disposed) {
      return Promise.reject(new Error('runBatch : flotte disposée — spawnFleetBrowser une nouvelle'));
    }
    if (inFlightAbort !== null) {
      return Promise.reject(new Error('runBatch : un lot est déjà en vol — la flotte exécute UN lot à la fois (contrat)'));
    }
    // préconditions publiques (héritées du node) : taskIds uniques, assignment finie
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
      let timer: ReturnType<typeof setTimeout> | undefined;
      const offAll = (): void => {
        for (const w of fleet) {
          w.onmessage = null;
          w.onerror = null;
        }
        if (timer !== undefined) { clearTimeout(timer); timer = undefined; } // annulé au settle (expiré = no-op)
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
      const doneIds = new Set<number>(); // un done DUPLIQUÉ forgé décrémentait pending 2× (settle prématuré)
      const validIds = new Set(tasks.map((t) => t.taskId));
      const taskWorker = new Map<number, number>(); // taskId → worker ASSIGNÉ (rempli à l'envoi ci-dessous)
      const onDone = (e: { data: DoneMsg }, firingWorker: number): void => {
        const m = e.data;
        if (!m || m.kind !== 'done' || m.batchId !== batchId) return; // époque : jamais un done d'un autre lot
        if (!validIds.has(m.taskId) || doneIds.has(m.taskId)) return; // inconnu/dupliqué ignorés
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
      // la SEULE mort observable d'un Web Worker (throw non-catché in-worker) : reject nommé
      // PUIS reset global — l'état du worker fautif est inconnaissable (il peut survivre à son
      // throw), on ne garde jamais une flotte suspecte.
      const onErr = (e: unknown): void => {
        settle(`worker mort (error) pendant le lot : ${errMessage(e)}`);
        respawnAll();
      };
      // le détecteur de TÂCHE PENDUE (design §10.5) : reject nommé puis reset global ; les done
      // tardifs du lot expiré sont avalés (handlers détachés + époque batchId au lot suivant).
      const onTimeout = (): void => {
        settle(`lot expiré après ${batchTimeoutMs} ms`);
        respawnAll();
      };
      inFlightAbort = (reason: string) => settle(reason);
      fleet.forEach((w, wIdx) => {
        w.onmessage = (e: { data: DoneMsg }) => onDone(e, wIdx);
        w.onerror = onErr;
      });
      timer = setTimeout(onTimeout, batchTimeoutMs);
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
        // PAS de liste de transfert : bytes est structurellement CLONÉ (le rejeu {retries}
        // reposte les MÊMES bytes — un transfert les détacherait), le SAB est partagé par nature.
        (fleet[wi] as BrowserWorkerLike).postMessage(runMsg);
      }
    });
  };

  const runBatch = async (tasks: readonly FleetTask[], assignment: readonly number[], data: BarData, opts2?: { retries?: number }): Promise<FleetResult[]> => {
    // `retries` DÉFENSIF (revue S1 passe-5) : un opts.retries non-fini (NaN/∞ — appelant JS type-violant,
    // ou futur seam S4) rendrait `attempt >= NaN/∞` false À JAMAIS ⇒ rejeu non-borné = HANG, violant le
    // contrat-cœur « jamais un hang ». Number.isFinite ⇒ 0 (miroir de la coercion de `workers` l.71 et
    // d'assignment l.120 ; undefined restait déjà 0 via `?? 0`).
    const r = opts2?.retries;
    const max = Number.isFinite(r) ? Math.max(0, Math.floor(r as number)) : 0;
    for (let attempt = 0; ; attempt++) {
      try {
        return await runOnce(tasks, assignment, data);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        // seuls les échecs d'INFRASTRUCTURE se rejouent (pureté ⇒ byte-identique) : worker mort
        // (onerror) ou lot expiré (timeout). runOnce a DÉJÀ re-spawné la flotte ENTIÈRE (reset
        // global) — le rejeu part sur flotte saine, sans re-spawn ici (contrairement au node qui
        // cible les morts au retry). Erreurs de TÂCHE et de CONTRAT : déterministes, jamais.
        if (attempt >= max || disposed || broken !== null || !/worker mort|lot expiré/.test(msg)) throw e;
        retriedBatches++;
      }
    }
  };

  return {
    size: N,
    runBatch,
    // kill + respawn SYNCHRONES (deltas browser) — pas de mutex de maintenance (aucun await ⇒
    // aucune interleave). Un kill PENDANT un lot se résout par le TIMEOUT du lot (pas d'exit).
    killWorker: (i: number): Promise<void> => {
      if (disposed) return Promise.reject(new Error('killWorker : flotte disposée — spawnFleetBrowser une nouvelle'));
      const idx = Math.min(N - 1, Math.max(0, Math.floor(Number.isFinite(i) ? i : 0)));
      const old = fleet[idx] as BrowserWorkerLike;
      old.onmessage = null;
      old.onerror = null;
      old.terminate();
      try {
        fleet[idx] = mkWorker();
        respawns++;
      } catch (e) {
        broken = broken ?? `flotte morte (respawn échoué : ${errMessage(e)}) — spawnFleetBrowser une nouvelle`;
        return Promise.reject(new Error(`killWorker : ${broken}`));
      }
      return Promise.resolve();
    },
    resilience: () => ({ respawns, retriedBatches }),
    progress: () => ({
      claimed: lastProgress ? Atomics.load(lastProgress, 0) : 0,
      done: lastProgress ? Atomics.load(lastProgress, 1) : 0,
    }),
    // dispose SYNCHRONE de bout en bout : le reject du lot en vol part PENDANT l'appel (attacher
    // son assert.rejects AVANT) ; double dispose idempotent (terminate re-appelé = no-op DOM).
    dispose: (): Promise<void> => {
      disposed = true;
      if (inFlightAbort !== null) inFlightAbort('flotte disposée pendant le lot');
      for (const w of fleet) {
        w.onmessage = null;
        w.onerror = null;
        w.terminate();
      }
      return Promise.resolve();
    },
  };
}
