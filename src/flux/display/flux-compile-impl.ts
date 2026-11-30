// src/flux/display/flux-compile-impl.ts — P2 étape 8 : le CORPS de compilation Flux (binaryen).
//
// Séparé du wrapper worker (flux-compiler-worker.ts) : les imports STATIQUES ici tirent
// binaryen, dont le module fait un TOP-LEVEL AWAIT (instanciation de son propre wasm). Si le
// worker importait ça statiquement, son `self.onmessage` (posé APRÈS les imports) ne serait
// enregistré qu'une fois le TLA binaryen résolu — et un message posté PENDANT le TLA serait
// PERDU (suspension du module). Le wrapper importe donc CE module DYNAMIQUEMENT, après avoir
// posé son handler. Ce fichier reste importable en NODE (les tests appellent handleCompile
// directement, sync, compile+gate I7 RÉELLES en-process).

import { sourceToDag } from './indicator.ts';
import { compileDagWasm, compileMergedDagWasm } from '../lang/wasm.ts';
import { mergeDags, optimizeDag } from '../lang/opt.ts';
import { partitionTasks } from '../lang/scheduler.ts';
import type { Dag } from '../lang/dag.ts';
import type { Diagnostic } from '../lang/infer.ts';
import type { CompiledMeta } from '../lang/wasm-run.ts';

/** membre d'une requête de SET (M2b-2) — l'ORDRE est l'ordre CANONIQUE du service. */
export interface FluxCompileSetMember {
  source: string;
  inputs: Array<[number, number]>;
}

export interface FluxCompileRequest {
  reqId: number;
  source: string;
  /** overrides de knobs (id de nœud input → valeur), entrées sérialisées. */
  inputs: Array<[number, number]>;
  capacity: number;
  /** requête de SET co-actif (M2b-2) : présence = dispatch compileMergedDagWasm — un
   * module pour N scripts, gaté PAR SCRIPT ; `source`/`inputs` racine ignorés. */
  set?: FluxCompileSetMember[];
  /** mode PARTITIONNÉ (S1e, design §10.5) : avec `set`, répond en TÂCHES ordonnançables
   * (une par composante connexe du dag mergé) au lieu d'un module unique — le service
   * les distribue à la flotte browser (planSchedule + spawnFleetBrowser). */
  partition?: boolean;
}

/** une tâche du mode PARTITIONNÉ (S1e) : un module wasm gaté I7 pour UNE composante
 * connexe du dag mergé, prêt pour la flotte (FleetTask = {taskId, bytes, meta, knobs}). */
export interface FluxCompiledTask {
  /** octets du module de la tâche — ArrayBuffer TRANSFÉRABLE (même détachement que le
   * mode set : le wrapper worker les liste dans le transfer du postMessage). */
  bytes: ArrayBuffer;
  /** P2.12 : Module gaté de la tâche (clone structuré — la flotte MW instancie sans
   * recompiler ; optionnel, mêmes règles de fallback que la réponse single/set). */
  module?: WebAssembly.Module;
  meta: CompiledMeta;
  /** indices des sinks du dag MERGÉ portés par cette tâche (croissants — l'ordre des
   * sinks du module) : la recomposition par sink du service s'appuie dessus. */
  sinkIdxs: number[];
  /** coût M3a par barre du sous-dag (cu) — l'entrée du plan LPT côté service. */
  cost: number;
  /** knobs threadés (ids LOCAUX au module de la tâche) : input membre → id mergé (remap
   * M2) → id optimisé → id local (task.remap). Déjà FOLDÉS dans les octets (mode const,
   * même sémantique que le mergé) ; repartent dans FleetTask.knobs pour le contrat
   * setParams-à-chaque-run (no-op sur module const, prêt pour un futur chemin pack). */
  knobs: Array<[number, number]>;
}

export type FluxCompileResponse =
  | { reqId: number; ok: true; bytes: ArrayBuffer; meta: CompiledMeta; gate: { bars: number; mixedBars: number; sinkColumns: number; liveChecked: boolean; realDataChecked: boolean };
      /** P2.12 (Slice F) : LE Module de l'instance gatée — clone STRUCTURÉ au postMessage
       * (partage le NativeModule V8, code TurboFan de la gate compris) : le main attache
       * sans recompiler. Les BYTES restent la provenance (sha, IDB, ré-attaches). Absent
       * d'une réponse d'un worker ANTÉRIEUR : les consommateurs retombent sur les octets. */
      module?: WebAssembly.Module;
      /** optimiseur §7.1 écarté (fallback O0 servi) — module byte-VALIDE ; la CI le traite
       *  en échec (design optimiseur §2 « loud in CI »), le produit reste silencieux-correct. */
      optDiag?: string;
      /** réponse de SET (M2b-2) : la tranche de sinks de CHAQUE membre (ordre de la requête)
       *  dans meta.sinks — le démux du service (runnerFor) découpe sur ces bornes. */
      slices?: Array<{ sinkStart: number; sinkCount: number }> }
  /** réponse PARTITIONNÉE (S1e) : une tâche par composante du dag mergé, chacune gatée
   * I7 (jamais d'octets sous gate échouée) ; `slices` = les MÊMES tranches par membre
   * que le mode set (l'optimiseur et la partition ne réordonnent jamais les sinks). */
  | { reqId: number; ok: true; tasks: FluxCompiledTask[]; slices: Array<{ sinkStart: number; sinkCount: number }>; optDiag?: string }
  /** `transient` : panne de TRANSPORT (worker mort/arrêté), PAS un rejet déterministe de
   *  gate — le service ne la mémoïse jamais (re-kickable), voir flux-service kickCompile. */
  | { reqId: number; ok: false; error: string; diagnostics?: Diagnostic[]; transient?: boolean };

/** octets d'un module → ArrayBuffer transférable : le buffer TEL QUEL s'il est exactement
 * la vue (zero-copy), sinon une copie compacte (jamais expédier un buffer sur-large). */
function toTransferable(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.byteLength === bytes.byteLength && bytes.byteOffset === 0
    ? (bytes.buffer as ArrayBuffer)
    : (bytes.slice().buffer as ArrayBuffer);
}

/** le corps du worker, pur et testable hors-worker (le service node-test l'appelle direct). */
export function handleCompile(req: FluxCompileRequest): FluxCompileResponse {
  // reqId calculé AVANT toute déstructuration (pass-1) — sinon handleCompile(null) jette un
  // TypeError et court-circuite la garde même qui existe pour l'attraper (classe étape-5 6/7)
  const reqId = (req && typeof req === 'object' && typeof req.reqId === 'number') ? req.reqId : 0;
  if (req && typeof req === 'object' && Array.isArray(req.set)) {
    // dispatch SET (M2b-2) — le flag partition (S1e) choisit tâches vs module unique
    return req.partition === true ? handleCompileSetPartitioned(reqId, req) : handleCompileSet(reqId, req);
  }
  if (!req || typeof req !== 'object' || typeof req.source !== 'string' || !Array.isArray(req.inputs)) {
    return { reqId, ok: false, error: 'requête forgée : {source, inputs[], capacity} attendu' };
  }
  const lowered = sourceToDag(req.source);
  if (!lowered.ok) {
    return { reqId, ok: false, error: lowered.diagnostics[0]?.message ?? 'compilation refusée', diagnostics: lowered.diagnostics };
  }
  const c = compileDagWasm(lowered.dag, {
    inputs: new Map(req.inputs),
    capacity: Number.isInteger(req.capacity) && req.capacity > 0 ? req.capacity : undefined,
  });
  if (!c.ok) return { reqId, ok: false, error: c.error }; // gate BLOQUANTE comprise : jamais d'octets divergents expédiés
  return { reqId, ok: true, bytes: toTransferable(c.mod.bytes), module: c.mod.wasmModule, meta: c.mod.meta, gate: c.mod.gate, ...(c.optDiag !== undefined ? { optDiag: c.optDiag } : {}) }; // P2.12 : le Module de la gate voyage
}

/** validation + parsing des membres d'une requête de set (partagé M2b-2/S1e) : dags par
 * membre + réglages en Map. Un membre invalide nomme son index (totalité). */
function parseSetMembers(reqId: number, req: FluxCompileRequest):
  | { ok: true; dags: Dag[]; inputsPerScript: Array<ReadonlyMap<number, number>> }
  | { reqId: number; ok: false; error: string; diagnostics?: Diagnostic[] } {
  const members = req.set as FluxCompileSetMember[];
  if (members.length === 0) return { reqId, ok: false, error: 'requête de set forgée : au moins un membre' };
  const dags: Dag[] = [];
  const inputsPerScript: Array<ReadonlyMap<number, number>> = [];
  for (let i = 0; i < members.length; i++) {
    const m = members[i];
    if (!m || typeof m !== 'object' || typeof m.source !== 'string' || !Array.isArray(m.inputs)) {
      return { reqId, ok: false, error: `requête de set forgée : membre ${i} — {source, inputs[]} attendu` };
    }
    const lowered = sourceToDag(m.source);
    if (!lowered.ok) {
      return { reqId, ok: false, error: `set membre ${i} : ${lowered.diagnostics[0]?.message ?? 'compilation refusée'}`, diagnostics: lowered.diagnostics };
    }
    dags.push(lowered.dag);
    inputsPerScript.push(new Map(m.inputs));
  }
  return { ok: true, dags, inputsPerScript };
}

/** chemin SET (M2b-2) : N sources → N dags → compileMergedDagWasm (gate PAR SCRIPT). Un
 * membre qui ne compile pas nomme son index ; les octets/meta/slices repartent ensemble. */
function handleCompileSet(reqId: number, req: FluxCompileRequest): FluxCompileResponse {
  const parsed = parseSetMembers(reqId, req);
  if (!parsed.ok) return parsed;
  const c = compileMergedDagWasm(parsed.dags, {
    inputsPerScript: parsed.inputsPerScript,
    capacity: Number.isInteger(req.capacity) && req.capacity > 0 ? req.capacity : undefined,
  });
  if (!c.ok) return { reqId, ok: false, error: c.error };
  return {
    reqId, ok: true, bytes: toTransferable(c.mod.bytes), module: c.mod.wasmModule, meta: c.mod.meta, gate: c.mod.gate, // P2.12
    slices: c.scripts.map((sc) => ({ sinkStart: sc.sinkStart, sinkCount: sc.sinkCount })),
    ...(c.optDiag !== undefined ? { optDiag: c.optDiag } : {}),
  };
}

/** chemin SET PARTITIONNÉ (S1e, design §10.5) : merge → optimise (O0 gardé si écarté/
 * inchangé — même politique que le harnais S1c) → partitionTasks → UNE compile gatée I7
 * par tâche (BLOQUANTE : jamais d'octets sous gate échouée). Les knobs de chaque membre
 * sont THREADÉS jusqu'aux ids locaux de chaque tâche ICI (le worker possède les remaps) :
 * id source → id mergé (MergedScript.remap) → id optimisé (OptResult.remap) → id local
 * (task.remap). Un input est une feuille DUPLIQUABLE (jamais CSE-é, dag.ts) : sweepDag le
 * re-matérialise dans CHAQUE tâche qui le lit — l'override s'applique à toutes. Les
 * valeurs sont FOLDÉES à la compile (mode const, sémantique identique au mergé) ET
 * renvoyées en `knobs` (contrat FleetTask/pool : setParams à chaque run). */
function handleCompileSetPartitioned(reqId: number, req: FluxCompileRequest): FluxCompileResponse {
  const parsed = parseSetMembers(reqId, req);
  if (!parsed.ok) return parsed;
  const { dags, inputsPerScript } = parsed;
  const m = mergeDags(dags);
  if (!m.ok) return { reqId, ok: false, error: `set partitionné : ${m.error}` };
  // tranches par MEMBRE sur les sinks du dag mergé — l'optimiseur réécrit des NŒUDS et la
  // partition regroupe des composantes : ni l'un ni l'autre ne réordonne/supprime un sink.
  const slices = m.scripts.map((sc) => ({ sinkStart: sc.sinkStart, sinkCount: sc.sinkCount }));
  const r = optimizeDag(m.dag);
  const useOpt = r.stats.failed === undefined && r.changed;
  const dag = useOpt ? r.dag : m.dag;
  // contrat « loud in CI » (design optimiseur §2) : un écart au niveau mergé OU dans une
  // tâche remonte en optDiag (le premier rencontré) — module servi byte-valide quand même.
  let optDiag: string | undefined = r.stats.failed !== undefined ? `optimiseur écarté (${r.stats.failed})` : undefined;
  const tasks = partitionTasks(dag);
  if (tasks.length === 0) return { reqId, ok: false, error: 'set partitionné : partition vide (dag mergé malformé)' };
  // knobs au niveau du dag PARTITIONNÉ : (id optimisé, valeur) — remaps M2 puis optimiseur.
  // Un id absent d'un remap = nœud hors dag/mort (réglage sans effet, comme au mergé).
  const mergedKnobs: Array<[number, number]> = [];
  for (let i = 0; i < dags.length; i++) {
    for (const [idSrc, v] of inputsPerScript[i] as ReadonlyMap<number, number>) {
      const idMerged = (m.scripts[i] as { remap: ReadonlyMap<number, number> }).remap.get(idSrc);
      if (idMerged === undefined) continue;
      const idOpt = useOpt ? r.remap.get(idMerged) : idMerged;
      if (idOpt === undefined) continue;
      mergedKnobs.push([idOpt, v]);
    }
  }
  const capacity = Number.isInteger(req.capacity) && req.capacity > 0 ? req.capacity : undefined;
  const out: FluxCompiledTask[] = [];
  for (let t = 0; t < tasks.length; t++) {
    const task = tasks[t] as (typeof tasks)[number];
    const knobs: Array<[number, number]> = [];
    for (const [idOpt, v] of mergedKnobs) {
      const idLocal = task.remap.get(idOpt);
      if (idLocal !== undefined) knobs.push([idLocal, v]);
    }
    const c = compileDagWasm(task.dag, { inputs: new Map(knobs), capacity });
    if (!c.ok) return { reqId, ok: false, error: `set partitionné, tâche ${t} (sinks ${task.sinkIdxs.join(',')}) : ${c.error}` };
    if (optDiag === undefined && c.optDiag !== undefined) optDiag = `tâche ${t} : ${c.optDiag}`;
    out.push({ bytes: toTransferable(c.mod.bytes), module: c.mod.wasmModule, meta: c.mod.meta, sinkIdxs: task.sinkIdxs, cost: task.cost, knobs }); // P2.12
  }
  return { reqId, ok: true, tasks: out, slices, ...(optDiag !== undefined ? { optDiag } : {}) };
}
