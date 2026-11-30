// src/layout/idb-durable-store.ts — DurableStore over IndexedDB (palier 2b · T-C).
//
// The browser glue behind db-writer's injected DurableStore seam; the in-memory
// createMemoryDurableStore is the executable spec this must match op-for-op (the T-C parity
// suite diffs db-writer BootResults across the two). AMBIENT-PURE BY INJECTION: the
// IndexedDB factory + IDBKeyRange.upperBound arrive as an injected `IdbEnv` (the pure tier
// never reads the `indexedDB` global; the T-E page entry passes the real one).
//
// Schema: DB `wos-layout` v2, three object stores — `snapshot` (out-of-line key 0 → one
// SnapshotRecord) + `log` (keyPath `rev` → LogRecord) + `meta` (out-of-line key 0 → one
// MetaRecord, v2/S3bis : the §13bis line epoch). Each DurableStore method is ONE atomic
// transaction (the seam's "each op is atomic"); writes use `{durability:'relaxed'}` and
// resolve on `tx.oncomplete` (the db-writer's applied/durable + resubmission protocol is the
// safety net). readLog returns insertion/rev order (db-writer sorts before folding).

import type { DurableStore, LogRecord, MetaRecord, SnapshotRecord } from './db-writer.ts';
import { UnauthorizedAcquisitionError, computeEpoch, isLogRecordShaped, metaRegresses, metaPreservingFence, metaVetoMessage, snapshotVeto, snapshotVetoMessage, nextSnapshotSeq } from './db-writer.ts';   // [R46] : les lois lisent les DEUX records — les tx s'ouvrent sur les deux stores   // [R42] F4 / [R43] F1 / [R44] / [SPEC-ATK F6/F7] : prédicats, seq-producteur et VOIX uns (SSOT partagés par les deux stores — leçon 35)

// ── Minimal structural IndexedDB subset (the real API is a superset) ──────────────────────────
export interface IdbRequestLike<T> { result: T; error: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null; }
export interface IdbStoreLike {
  put(value: unknown, key?: number): IdbRequestLike<unknown>;
  /** insert-only (ConstraintError sur clé existante) — le journal n'écrase JAMAIS un rev [R39]. */
  add(value: unknown): IdbRequestLike<unknown>;
  get(key: number): IdbRequestLike<unknown>;
  getAll(): IdbRequestLike<unknown>;
  delete(range: unknown): IdbRequestLike<unknown>;
}
export interface IdbTxLike { objectStore(name: string): IdbStoreLike; error: unknown; oncomplete: (() => void) | null; onerror: (() => void) | null; onabort: (() => void) | null; abort(): void; }   // [R42] F4 : abort() — la garde de monotonie de writeMeta rejette la tx ENTIÈRE (IDBTransaction le porte ; txDone traduit onabort en rejet)
export interface IdbDbLike {
  transaction(stores: readonly string[], mode: 'readonly' | 'readwrite', opts?: { durability?: 'relaxed' | 'strict' | 'default' }): IdbTxLike;
  objectStoreNames: { contains(name: string): boolean };
  createObjectStore(name: string, opts?: { keyPath?: string }): unknown;
  /** fired when a NEWER version wants to open elsewhere — we close to yield (s3bis-p5). */
  onversionchange: (() => void) | null;
  close(): void;
}
export interface IdbOpenRequestLike extends IdbRequestLike<IdbDbLike> { onupgradeneeded: (() => void) | null; }
/** The injected environment: `open` = indexedDB.open, `upperBound` = IDBKeyRange.upperBound. */
export interface IdbEnv {
  open(name: string, version: number): IdbOpenRequestLike;
  upperBound(x: number): unknown;
}

export const LAYOUT_DB_NAME = 'wos-layout';
const SNAP = 'snapshot';
const LOG = 'log';
const META = 'meta';                                 // v2 (S3bis): the §13bis line epoch
const SNAP_KEY = 0;
const META_KEY = 0;

const reqDone = <T>(req: IdbRequestLike<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('idb: request failed'));
  });

const txDone = (tx: IdbTxLike): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('idb: transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('idb: transaction aborted'));
  });

export function createIdbDurableStore(env: IdbEnv, dbName: string = LAYOUT_DB_NAME): DurableStore & { close(): void } {
  let dbP: Promise<IdbDbLike> | null = null;
  let liveDb: IdbDbLike | null = null;
  const db = (): Promise<IdbDbLike> => {
    if (dbP === null) {
      dbP = new Promise<IdbDbLike>((resolve, reject) => {
        const req = env.open(dbName, 2);          // v2 adds `meta` (S3bis) — guards make
        req.onupgradeneeded = () => {              // the upgrade idempotent for v1 databases
          const d = req.result;
          if (!d.objectStoreNames.contains(SNAP)) d.createObjectStore(SNAP);
          if (!d.objectStoreNames.contains(LOG)) d.createObjectStore(LOG, { keyPath: 'rev' });
          if (!d.objectStoreNames.contains(META)) d.createObjectStore(META);
        };
        req.onsuccess = () => {
          const d = req.result;
          // YIELD to a newer schema (seal s3bis-p5 MED): without this, OUR connection is
          // the one that wedges the NEXT version bump's open — every deploy with an old
          // tab alive would hang the new tab's boot on its first store op. Closing makes
          // later ops fail FAST (InvalidStateError) instead of hanging; the §13bis
          // stale-build banner is the product path that reloads this stale context.
          d.onversionchange = () => { d.close(); };
          liveDb = d;
          resolve(d);
        };
        req.onerror = () => reject(req.error ?? new Error('idb: open failed'));
      });
    }
    return dbP;
  };

  const writeWith = async (stores: readonly string[], durability: 'relaxed' | 'strict', run: (tx: IdbTxLike) => void): Promise<void> => {
    const tx = (await db()).transaction(stores, 'readwrite', { durability });
    run(tx);
    await txDone(tx);                                 // resolve when durable (per-durability flush)
  };
  const write = (stores: readonly string[], run: (tx: IdbTxLike) => void): Promise<void> =>
    writeWith(stores, 'relaxed', run);

  return {
    async readMeta(): Promise<MetaRecord | null> {
      const tx = (await db()).transaction([META], 'readonly');
      const v = await reqDone(tx.objectStore(META).get(META_KEY));
      return (v ?? null) as MetaRecord | null;
    },
    writeMeta(meta: MetaRecord): Promise<void> {
      // STRICT durability (seal s3bis-p3): the line bump must survive an OS rollback of the
      // relaxed journal — a rolled-back bump would let the next writer REGENERATE the same
      // line and blind the client bi-key (served reuse = the very hole the epoch closes).
      // [R42] F4 : et MONOTONE — read-then-write DANS LA MÊME TRANSACTION (readwrite), la
      // seule forme atomique ici : un get/put en deux tx laisserait la fenêtre même que la
      // loi ferme. Le miroir mémoire refuse d'une seule voix (metaRegresses, SSOT partagé).
      // [R43] p1-HELD : le refus PARLE LA VOIX DE LA LOI — un abort() nu rejetait
      // « transaction aborted » (tx.error est null sur un abort volontaire), indiscernable
      // d'un quota/versionchange pour tout diagnostic ; la promesse rendue porte le veto.
      let veto: Error | null = null;
      return writeWith([META, SNAP], 'strict', (tx) => {   // [R46] F1 : la loi consulte le record snapshot DANS la même tx (atomique)
        const store = tx.objectStore(META);
        const snapReq = tx.objectStore(SNAP).get(SNAP_KEY);
        const cur = store.get(META_KEY);
        cur.onsuccess = () => {
          const prev = (cur.result ?? null) as MetaRecord | null;
          if (metaRegresses(prev, meta, (snapReq.result ?? null) as SnapshotRecord | null)) {
            veto = new Error(`idb ${metaVetoMessage(prev, meta)}`);   // [RV3] F1 : LA voix partagée (INV-10.5)
            tx.abort();                                // rejette la tx entière : rien n'atterrit
            return;
          }
          // [RV3] F1 : parité op-for-op avec le miroir — une écriture SANS jeton ne peut
          // pas EFFACER celui du disque (vieux build) ; le jeton appartient au disque,
          // pas à l'écrivain qui passe. La loi (metaRegresses) refuse déjà un RECUL.
          store.put(metaPreservingFence(prev, meta), META_KEY);   // [RV3] F1 : LA porte partagée (leçon 35)
        };
      }).catch((err: unknown) => { throw veto ?? err; });
    },
    /** [SEAM] l'acquisition ATOMIQUE : UNE transaction readwrite STRICT sur [META, SNAP] —
     *  lire les deux records, produire époque+jeton par la routine PARTAGÉE, écrire la
     *  meta. Aucun writer ne calcule ; aucun intervalle où deux acquéreurs coexistent.
     *  STRICT comme tout bump d'époque (s3bis-p3 : un rollback régénérerait la ligne). */
    acquireEpoch(bumpLine: boolean, stillAuthorized?: () => boolean): Promise<{ line: number; writes: number; fence: number; snapshot: SnapshotRecord | null }> {
      let out: { line: number; writes: number; fence: number; snapshot: SnapshotRecord | null } | null = null;
      let veto: Error | null = null;
      return writeWith([META, SNAP], 'strict', (tx) => {
        const store = tx.objectStore(META);
        const snapReq = tx.objectStore(SNAP).get(SNAP_KEY);
        const cur = store.get(META_KEY);
        cur.onsuccess = () => {
          // [RV8] F1 — L'AUTORISATION SE LIT ICI, à l'instant de COMMETTRE. Le check du
          // WRITER (avant l'appel) ne pouvait pas suffire : `acquireEpoch` commence par
          // `await db()`, et sur la PREMIÈRE opération d'un contexte c'est un
          // `indexedDB.open()` — le chemin de boot de production. Le demandeur est donc garé
          // APRÈS son check et AVANT d'avoir créé sa transaction : un vol + l'acquisition
          // COMPLÈTE du successeur tiennent dans cette fenêtre (mesuré : 8 tours à froid),
          // et la tx du perdant, créée après celle du vainqueur, commet APRÈS et PÉRIME le
          // jeton d'un writer VIVANT (0/4 compacts, fenced()=false, zéro signal). « le store
          // sérialise les acquisitions » était vrai des TRANSACTIONS, pas des ACQUISITIONS.
          // C'est le veto-dans-onsuccess, l'idiome déjà établi par writeMeta/writeSnapshot.
          if (stillAuthorized !== undefined && !stillAuthorized()) {
            veto = new UnauthorizedAcquisitionError('idb acquireEpoch');
            tx.abort();                                // rien n'atterrit : le perdant n'écrit pas
            return;
          }
          const prev = (cur.result ?? null) as MetaRecord | null;
          const snap = (snapReq.result ?? null) as SnapshotRecord | null;
          const e = computeEpoch(prev, snap, bumpLine);
          out = { ...e, snapshot: snap };
          store.put({ line: e.line, writes: e.writes, fence: e.fence }, META_KEY);
        };
      }).then(() => {
        if (out === null) throw new Error('idb acquireEpoch: la transaction n\'a produit aucune époque');
        return out;
      }, (err: unknown) => { throw veto ?? err; });    // le veto parle sa propre voix ([R43] p1-HELD)
    },
    async readSnapshot(): Promise<SnapshotRecord | null> {
      const tx = (await db()).transaction([SNAP], 'readonly');
      const v = await reqDone(tx.objectStore(SNAP).get(SNAP_KEY));
      return (v ?? null) as SnapshotRecord | null;
    },
    async readLog(): Promise<readonly LogRecord[]> {
      const tx = (await db()).transaction([LOG], 'readonly');
      const v = await reqDone(tx.objectStore(LOG).getAll());
      return (v ?? []) as readonly LogRecord[];
    },
    appendLog(record: LogRecord): Promise<void> {
      // [R39] add(), jamais put() : `put` remplaçait en DERNIER-GAGNE un record déjà acké au
      // même rev (l'append tardif d'un writer fencé = rollback silencieux, §13bis l'interdit)
      // pendant que le store de référence empilait — la parité « op-for-op » était fausse.
      // ConstraintError ⇒ la tx échoue ⇒ persist() voit le refus et fail-stop (fenced).
      return write([LOG], (tx) => { tx.objectStore(LOG).add(record); });   // keyPath 'rev'
    },
    writeSnapshot(snapshot: SnapshotRecord): Promise<void> {
      // [R43] F1 : MONOTONE par rev — read-then-write DANS UNE tx + abort(), la même forme
      // atomique que writeMeta [R42] : l'écriture tardive d'un writer volé (compact ou
      // réparation de boot garés sur un await) restaurerait l'image d'AVANT les gestes
      // durables du successeur, et la clôture [R41] F2 ne rattrape pas un octet émis (44e
      // leçon — mesuré : rev 8 → 5, boot suivant « propre » avec dropped=0). Égal passe
      // (re-tentative same-rev du drain p23). Le refus parle la voix de la loi (veto).
      let veto: Error | null = null;
      return write([SNAP, META], (tx) => {   // [R46] F1+F3 : la signature de wrap/rot se lit sur la META, même tx
        const store = tx.objectStore(SNAP);
        const metaReq = tx.objectStore(META).get(META_KEY);
        const cur = store.get(SNAP_KEY);
        cur.onsuccess = () => {
          const prev = (cur.result ?? null) as SnapshotRecord | null;
          const m = (metaReq.result ?? null) as MetaRecord | null;
          // [SPEC-ATK F6/F7] la MÊME voix que le miroir, par le composeur partagé (l'axe
          // nommé, jamais un record fantôme sur le plafond) — la paire est toujours
          // « atterrissage » : la portée IDB SÉRIALISE (mesuré R48, INV-9.1), une tx
          // retardée juge l'état COURANT à son exécution.
          const axis = snapshotVeto(prev, snapshot, m);
          if (axis !== null) {
            veto = new Error(`idb ${snapshotVetoMessage(axis, prev, snapshot, m, 'atterrissage')}`);
            tx.abort();                                // rien n'atterrit
            return;
          }
          // [R44] F2 : le seq d'atterrissage est ASSIGNÉ ICI, dans la MÊME tx que l'état
          // (design (b) de p25) — fenced-proof : tout snapshot posé le bouge, même quand
          // l'éviction tue le writeMeta d'atterrissage juste après. L'ATTENTE fournie
          // ([SPEC-ATK F1]) ne s'écrit jamais — le store assigne.
          store.put({ ...snapshot, seq: nextSnapshotSeq(prev) }, SNAP_KEY);
        };
      }).catch((err: unknown) => { throw veto ?? err; });
    },
    truncateLog(upToRev: number): Promise<void> {
      return write([LOG], (tx) => {
        const s = tx.objectStore(LOG);
        s.delete(env.upperBound(upToRev));
        // [R38] the torn clause of the DurableStore contract: a row whose key is not a legal
        // rev — a STRING like '3' (a valid IDB key that sorts ABOVE every number, so no
        // upperBound ever reaches it) or an unsafe number like 1e21 — is rot to EVERY build.
        // Left on disk it re-tears each future boot into a fenced writer. keyPath is 'rev',
        // so the key is readable off the stored value; requests queued inside onsuccess stay
        // inside this transaction.
        const all = s.getAll();
        all.onsuccess = () => {
          for (const v of (all.result as readonly unknown[] | null) ?? []) {
            // the row EXISTS ⇒ its key was valid at put() ⇒ `v.rev` is readable and IS the key
            if (!isLogRecordShaped(v)) s.delete((v as { rev: unknown }).rev as never);
          }
        };
      });
    },
    /** close the underlying connection (stale-context teardown — s3bis-p5). Idempotent. */
    close() { liveDb?.close(); },
  };
}
