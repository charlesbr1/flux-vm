// src/flux/lang/mw-core.ts — S1a (design §10.5) : le CŒUR PARTAGÉ du worker MW, entre l'entrée
// NODE (mw-worker.ts, parentPort) et l'entrée BROWSER (display/mw-worker-browser.ts, self.onmessage).
// Handler PUR RunMsg→DoneMsg : instancie via LE MÊME attachCompiledFlux que partout (binaryen ne
// vit QUE sur le main — jamais ici : le worker reçoit des octets DÉJÀ compilés), lit les colonnes
// hôtes DIRECTEMENT dans le SharedArrayBuffer (les vues SAB sont des Float64Array légales pour
// run() ; la copie de sortie est BigUint64Array, bit-exacte, payloads NaN compris), renvoie les
// colonnes de sinks par TRANSFERT (zero-copy). Les Atomics ne touchent QUE les compteurs
// {claimed, done} de l'instrumentation d'ordonnanceur (lang §7.3 : jamais sur la donnée).
//
// BROWSER-SAFE par construction : aucun import node:* ni binaryen — attachCompiledFlux (wasm-run)
// est le runtime déjà servi au chart. Le cœur ne poste RIEN lui-même : il rend {msg, transfer} pour
// que node (port.postMessage) et browser (self.postMessage) l'appellent à l'identique. Le TRANSPORT
// (filtrage des messages, postMessage) vit dans les deux entrées minces.

import { attachCompiledFlux } from './wasm-run.ts';
import type { CompiledMeta } from './wasm-run.ts';
import type { BarData } from './interp.ts';

/** Message de tâche envoyé au worker (node ou browser). Ids de knobs LOCAUX au module de la tâche. */
export interface RunMsg {
  kind: 'run';
  /** époque de LOT (finding MW-2 pass-1 HIGH : sans elle, deux lots en vol croisaient leurs done —
   * corruption silencieuse déterministe) ; renvoyée dans chaque done. */
  batchId: number;
  taskId: number;
  bytes: Uint8Array;
  meta: CompiledMeta;
  /** P2.12 : Module gaté transporté (clone structuré) — null = compiler depuis bytes. */
  module: WebAssembly.Module | null;
  knobs: Array<[number, number]> | null;
  sab: SharedArrayBuffer;
  bars: number;
  /** T7-SAB : l'annuaire du layout des colonnes d'ACTIFS embarquées dans `sab` (clés triées,
   * 6 colonnes par clé après les 6 primaires) ; [] = aucune. REQUIS (pas optionnel) : tsc
   * force les deux flottes à threader la valeur rendue par hostColumnsToSab. */
  assetKeys: string[];
  progress: SharedArrayBuffer;
  /** jitter de TEST (adversarial seedé — varie les ordres de complétion) ; jamais en prod. */
  delayMs: number;
}

/** Message de complétion renvoyé par le worker : `columns` par sink (ordre des sinks du module),
 * bit-exactes ; ou `error` sur échec de compile/run. */
export interface DoneMsg {
  kind: 'done';
  batchId: number;
  taskId: number;
  columns?: ArrayBuffer[][];
  error?: string;
}

/** Le done + sa liste de transfert (les buffers de colonnes, zero-copy) ; l'entrée fait le
 * postMessage avec CE transfer (vide sur erreur — rien à transférer). */
export interface RunResult {
  msg: DoneMsg;
  transfer: ArrayBuffer[];
}

/** Handler PUR RunMsg→DoneMsg. Ne poste rien : rend {msg, transfer} à l'entrée. TOTAL sur tout
 * message 'run' (msg objet valide) : attach/compile/run en échec ⇒ done{error}, jamais un throw qui
 * échapperait à l'entrée. PRÉCONDITION : msg est un RunMsg — les 2 entrées (mw-worker.ts,
 * mw-worker-browser.ts) gardent `!msg || msg.kind !== 'run'` AVANT l'appel (un non-objet n'atteint
 * jamais fail(), qui déréférencerait msg.batchId/taskId). */
export function runTask(msg: RunMsg): RunResult {
  const fail = (error: string): RunResult => ({
    msg: { kind: 'done', batchId: msg.batchId, taskId: msg.taskId, error },
    transfer: [],
  });
  try {
    const prog = new Int32Array(msg.progress);
    Atomics.add(prog, 0, 1); // claimed
    const a = attachCompiledFlux(new Uint8Array(msg.bytes), msg.meta, undefined, undefined, msg.module ?? undefined); // P2.12 : zéro recompile si le Module a voyagé
    if (!a.ok) return fail(a.error);
    const mod = a.mod;
    const n = msg.bars;
    const col = (i: number): Float64Array => new Float64Array(msg.sab, i * n * 8, n);
    const data: BarData = { time: col(0), open: col(1), high: col(2), low: col(3), close: col(4), volume: col(5) };
    // T7-SAB : rebuild data.assets en VUES SAB (légales pour run(), comme les primaires) —
    // record NULL-PROTO (miroir R65 : une clé '__proto__' reste une own-key inerte) ; chaque
    // module upload selon SA méta (clé surnuméraire ignorée, absente = na CANON). Un msg forgé
    // (annuaire au-delà du SAB) fait JETER le constructeur de vue ⇒ le try TOTAL rend done{error}.
    if (msg.assetKeys.length > 0) {
      const assets: NonNullable<BarData['assets']> = Object.create(null);
      for (let a = 0; a < msg.assetKeys.length; a++) {
        const b = 6 + 6 * a;
        assets[msg.assetKeys[a] as string] = { time: col(b), open: col(b + 1), high: col(b + 2), low: col(b + 3), close: col(b + 4), volume: col(b + 5) };
      }
      data.assets = assets;
    }
    if (msg.delayMs > 0) {
      const end = performance.now() + Math.min(50, msg.delayMs); // borné : test-only
      while (performance.now() < end) { /* busy-wait volontaire (jitter) */ }
    }
    mod.reset();
    if (msg.knobs && msg.knobs.length) mod.setParams(new Map(msg.knobs)); // contrat pool/M3 : régler à CHAQUE session
    const st = mod.run(data);
    if ((st as { ok?: boolean }).ok === false) return fail((st as { error: string }).error);
    const sinks = mod.sinkColumns();
    const columns: ArrayBuffer[][] = sinks.map((s) => s.columns.map((c) => {
      const buf = new ArrayBuffer(c.length * 8);
      new BigUint64Array(buf).set(new BigUint64Array(c.buffer, c.byteOffset, c.length)); // bit-exact
      return buf;
    }));
    Atomics.add(prog, 1, 1); // done
    return { msg: { kind: 'done', batchId: msg.batchId, taskId: msg.taskId, columns }, transfer: columns.flat() };
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}

/** l'ordre des champs d'un bloc d'actif — LE layout méta (wasm-run : « 6 par clé, champs
 * time/open/high/low/close/volume ») ; partagé builder (écriture) / runTask (vues). */
const ASSET_FIELDS = ['time', 'open', 'high', 'low', 'close', 'volume'] as const;

/** SAB des colonnes hôtes — copie BIT-EXACTE (BigUint64Array : payloads NaN compris). Dans le
 * cœur (pas dans workers.ts) car les DEUX flottes l'appellent (node ET browser) et il est
 * browser-safe (SharedArrayBuffer + BigUint64Array, aucun node:*) — le sortir de workers.ts évite
 * de tirer son import DYNAMIQUE node:worker_threads dans le bundle browser via la flotte browser.
 *
 * T7-SAB : les colonnes d'ACTIFS de `data.assets` voyagent AUSSI — clés TRIÉES (annuaire
 * `assetKeys` déterministe quel que soit l'ordre d'insertion), 6 colonnes par clé APRÈS les 6
 * primaires, champs dans l'ordre du layout méta. N'embarque qu'une entrée de forme alignFor
 * (6 Float64Array de longueur n — le SEUL producteur du chemin service, asofAlignBars) ; une
 * entrée difforme est DROPPÉE (clé absente ⇒ na CANON au worker via uploadAssets — ceinture de
 * totalité, inatteignable depuis enrichAssets). */
export function hostColumnsToSab(data: BarData): { sab: SharedArrayBuffer; bars: number; assetKeys: string[] } {
  const n = data.close.length;
  const assetKeys: string[] = [];
  const cols = [data.time, data.open, data.high, data.low, data.close, data.volume];
  if (data.assets) {
    for (const key of Object.keys(data.assets).sort()) {
      const ab = data.assets[key];
      if (ab && ASSET_FIELDS.every((f) => ab[f] instanceof Float64Array && ab[f].length === n)) {
        assetKeys.push(key);
        for (const f of ASSET_FIELDS) cols.push(ab[f]);
      }
    }
  }
  const sab = new SharedArrayBuffer(cols.length * n * 8);
  for (let k = 0; k < cols.length; k++) {
    new BigUint64Array(sab, k * n * 8, n).set(new BigUint64Array(cols[k]!.buffer, cols[k]!.byteOffset, n));
  }
  return { sab, bars: n, assetKeys };
}
