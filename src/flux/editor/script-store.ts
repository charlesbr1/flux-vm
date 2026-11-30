// src/flux/editor/script-store.ts — la PERSISTANCE locale de l'éditeur (M-shell, D9 / §10.3).
//
// Un seam KV minuscule (get/put/delete/list) + deux adaptateurs : MÉMOIRE (tests node,
// hermétique) et INDEXEDDB (navigateur — schéma versionné v1, un seul object store 'kv').
// Au-dessus : le store de scripts — records `s:<id>` (JSON {id,name,source,createdAt,
// updatedAt}) + HISTORIQUE `h:<id>` (ring ≤ 20 versions, COALESCÉ : une écriture < 30 s
// après la précédente remplace la tête — « un drag = UNE action », §10.3). L'horloge est
// INJECTABLE (les tests ne dépendent jamais de Date.now réel). Jamais un throw ne sort
// vers l'éditeur : un IDB cassé dégrade en mémoire (l'éditeur vit, la persistance non).

export interface KV {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  /** toutes les clés commençant par `prefix`, triées. */
  list(prefix: string): Promise<string[]>;
}

export function memoryKV(): KV {
  const m = new Map<string, string>();
  return {
    async get(k) { return m.get(k) ?? null; },
    async put(k, v) { m.set(k, v); },
    async delete(k) { m.delete(k); },
    async list(p) { return [...m.keys()].filter((k) => k.startsWith(p)).sort(); },
  };
}

/** IndexedDB → KV (schéma v1 : un store 'kv' clé→string). Échec d'ouverture ⇒ l'appelant
 * retombe sur memoryKV (dégradation documentée — l'éditeur ne casse jamais sur un IDB privé). */
export function idbKV(dbName = 'flux-editor', factory: IDBFactory | null = typeof indexedDB !== 'undefined' ? indexedDB : null): Promise<KV> {
  if (!factory) return Promise.reject(new Error('indexedDB indisponible'));
  return new Promise<KV>((resolve, reject) => {
    const req = factory.open(dbName, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore('kv'); };
    req.onerror = () => reject(req.error ?? new Error('idb open'));
    req.onsuccess = () => {
      const db = req.result;
      const tx = (mode: IDBTransactionMode) => db.transaction('kv', mode).objectStore('kv');
      const wrap = <T>(r: IDBRequest<T>): Promise<T> => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      resolve({
        async get(k) { const v = await wrap(tx('readonly').get(k)); return typeof v === 'string' ? v : null; },
        async put(k, v) { await wrap(tx('readwrite').put(v, k)); },
        async delete(k) { await wrap(tx('readwrite').delete(k)); },
        async list(p) {
          const keys = await wrap(tx('readonly').getAllKeys());
          return keys.filter((k): k is string => typeof k === 'string' && k.startsWith(p)).sort();
        },
      });
    };
  });
}

// ── le store de scripts ─────────────────────────────────────────────────────

export interface ScriptRecord { id: string; name: string; source: string; createdAt: number; updatedAt: number }

// ── P10 : coordination MULTI-ONGLETS ────────────────────────────────────────
// navigator.locks (exclusif, nom 'flux-editor-store') sérialise les ÉCRITURES entre onglets
// — les opérations COMPOSITES (create = seq+write ; remove = 3 deletes + current ; save =
// read-ring-write) ne s'entrelacent plus. BroadcastChannel 'flux-editor' notifie
// {type:'changed', id} APRÈS chaque commit — un onglet ne reçoit JAMAIS ses propres messages
// (spec BroadcastChannel). Politique v1 DOCUMENTÉE (§10.3) : DERNIER-ÉCRIT-GAGNE, pas d'OCC
// (multi-device OCC = post-v1) — le shell INFORME (bandeau) quand le script courant change
// ailleurs. Les LECTURES restent hors verrou (dirty-read acceptable sous writer-unique).
// setCurrent/setPref : verrouillés mais PAS annoncés (état de session par onglet / prefs).
// Environnements sans locks/canal (node, vieux navigateurs) : repli mono-onglet no-op.

export interface RemoteChange { type: 'changed'; id: string | null }
/** la surface navigator.locks consommée (structurelle — fake séquentiel dans les tests). */
export interface LocksLike { request<T>(name: string, opts: { mode: 'exclusive' }, cb: () => Promise<T>): Promise<T> }
/** la surface BroadcastChannel consommée (structurelle — hub partagé dans les tests). */
export interface ChannelLike { postMessage(msg: unknown): void; onmessage: ((e: { data: unknown }) => void) | null; close(): void }

export interface ScriptStore {
  list(): Promise<Array<Pick<ScriptRecord, 'id' | 'name' | 'updatedAt'>>>;
  load(id: string): Promise<ScriptRecord | null>;
  /** crée un script (id dérivé du compteur persistant — jamais de collision). */
  create(name?: string, source?: string): Promise<ScriptRecord>;
  /** sauve la source (autosave) — pousse l'HISTORIQUE coalescé (< coalesceMs = remplace la tête). */
  save(id: string, source: string): Promise<void>;
  rename(id: string, name: string): Promise<void>;
  remove(id: string): Promise<void>;
  /** les versions retenues, la plus récente d'abord (≤ ringMax). */
  history(id: string): Promise<Array<{ at: number; source: string }>>;
  /** id du script courant (persisté) — null si aucun. */
  current(): Promise<string | null>;
  setCurrent(id: string): Promise<void>;
  /** P3 : préférences UI persistées (clés `p:<key>`) — null si absente, jamais un throw. */
  getPref(key: string): Promise<string | null>;
  setPref(key: string, value: string): Promise<void>;
  /** P10 : messages des AUTRES onglets (jamais les siens) — rend le désabonnement. */
  onRemote(cb: (m: RemoteChange) => void): () => void;
  /** P10 : ferme le canal (le shell le fait s'il a créé le store). */
  dispose(): void;
}

export function createScriptStore(kv: KV, opts: {
  now?: () => number; ringMax?: number; coalesceMs?: number;
  /** P10 injectables (tests) — undefined = auto-détection, null = désactivé. */
  locks?: LocksLike | null; channel?: ChannelLike | null;
} = {}): ScriptStore {
  const now = opts.now ?? (() => Date.now());
  const ringMax = opts.ringMax ?? 20;
  const coalesceMs = opts.coalesceMs ?? 30_000;

  // ── P10 : verrou inter-onglets + canal ──
  // ⚠ auto-détection WINDOW-ONLY (les DEUX) : Node ≥ 25 expose navigator.locks ET
  // BroadcastChannel GLOBAUX — leurs handles gardent le process de test VIVANT (node --test
  // ne sort jamais). En navigateur, window existe ; en node/jsdom, repli mono-onglet.
  const locks: LocksLike | null = opts.locks !== undefined ? opts.locks
    : (typeof window !== 'undefined' && typeof navigator !== 'undefined' && navigator.locks ? navigator.locks as unknown as LocksLike : null);
  // ⚠ auto-détection WINDOW-ONLY : Node ≥ 15 expose un BroadcastChannel GLOBAL (worker_threads)
  // dont le handle garde le process VIVANT — un `typeof BroadcastChannel` nu ouvrait un canal
  // réel dans chaque test node (node --test ne sortait jamais + cross-talk inter-stores)
  const channel: ChannelLike | null = opts.channel !== undefined ? opts.channel
    : (typeof window !== 'undefined' && typeof (window as { BroadcastChannel?: unknown }).BroadcastChannel === 'function'
      ? new (window as unknown as { BroadcastChannel: new (name: string) => ChannelLike }).BroadcastChannel('flux-editor')
      : null);
  const remoteCbs = new Set<(m: RemoteChange) => void>();
  if (channel) {
    channel.onmessage = (e) => {
      const m = e?.data as Partial<RemoteChange> | null | undefined;
      if (!m || m.type !== 'changed' || !(typeof m.id === 'string' || m.id === null)) return; // message étranger malformé : ignoré
      for (const cb of remoteCbs) { try { cb(m as RemoteChange); } catch { /* abonné fautif */ } }
    };
  }
  const withLock = <T>(fn: () => Promise<T>): Promise<T> =>
    locks ? locks.request('flux-editor-store', { mode: 'exclusive' }, fn) : fn();
  const announce = (id: string | null): void => {
    try { channel?.postMessage({ type: 'changed', id } satisfies RemoteChange); } catch { /* canal fermé */ }
  };

  // ★ R-A : create() = read-modify-write de meta:seq sur 2 await — deux create EN VOL
  // (double-clic ＋) lisaient le même seq et le 2e ÉCRASAIT le 1er (script perdu). Le verrou
  // 1-place sérialise l'allocation INTRA-onglet ; P10 : withLock sérialise INTER-onglets
  // (les deux couches restent — le repli sans locks garde la protection locale).
  let seqLock: Promise<unknown> = Promise.resolve();

  const readRec = async (id: string): Promise<ScriptRecord | null> => {
    const raw = await kv.get(`s:${id}`);
    if (!raw) return null;
    try {
      const r = JSON.parse(raw) as ScriptRecord;
      return typeof r?.id === 'string' && typeof r.source === 'string' ? r : null;   // record corrompu ⇒ absent
    } catch { return null; }
  };
  const writeRec = (r: ScriptRecord): Promise<void> => kv.put(`s:${r.id}`, JSON.stringify(r));

  return {
    async list() {
      const keys = await kv.list('s:');
      const out: Array<Pick<ScriptRecord, 'id' | 'name' | 'updatedAt'>> = [];
      for (const k of keys) {
        const r = await readRec(k.slice(2));
        if (r) out.push({ id: r.id, name: r.name, updatedAt: r.updatedAt });
      }
      return out.sort((a, b) => b.updatedAt - a.updatedAt);
    },
    load: readRec,
    create(name, source) {
      const alloc = seqLock.then(() => withLock(async () => {
        const seq = Number((await kv.get('meta:seq')) ?? '0') + 1;
        await kv.put('meta:seq', String(seq));
        const t = now();
        const rec: ScriptRecord = { id: `fx${seq}`, name: name ?? `Script ${seq}`, source: source ?? 'plot ema(close, 20)', createdAt: t, updatedAt: t };
        await writeRec(rec);
        return rec;
      }));
      seqLock = alloc.catch(() => undefined);               // la chaîne survit à un échec KV
      return alloc.then((rec) => { announce(rec.id); return rec; });
    },
    async save(id, source) {
      const wrote = await withLock(async () => {
        const rec = await readRec(id);
        if (!rec) return false;                             // script supprimé sous l'autosave : no-op
        if (rec.source === source) return false;            // rien à écrire (et rien à ANNONCER)
        const t = now();
        // historique coalescé : une RAFALE (< coalesceMs depuis la tête) ne touche PAS le ring —
        // la version PRÉ-rafale y est déjà, les états intermédiaires sont éphémères (« un drag =
        // UNE action ») ; une nouvelle ÉPOQUE pousse l'état de fin d'époque (rec.source remplacé).
        let ring: Array<{ at: number; source: string }> = [];
        try { ring = JSON.parse((await kv.get(`h:${id}`)) ?? '[]'); } catch { ring = []; }
        if (!(ring.length && t - ring[0].at < coalesceMs)) {
          ring.unshift({ at: t, source: rec.source });
          await kv.put(`h:${id}`, JSON.stringify(ring.slice(0, ringMax)));
        }
        await writeRec({ ...rec, source, updatedAt: t });
        return true;
      });
      if (wrote) announce(id);
    },
    async rename(id, name) {
      const wrote = await withLock(async () => {
        const rec = await readRec(id);
        if (!rec) return false;
        await writeRec({ ...rec, name, updatedAt: now() });
        return true;
      });
      if (wrote) announce(id);
    },
    async remove(id) {
      await withLock(async () => {
        await kv.delete(`s:${id}`);
        await kv.delete(`h:${id}`);
        await kv.delete(`p:novice:${id}`);                   // P7 : les prefs PAR-SCRIPT suivent le script (jamais d'orphelin)
        if ((await kv.get('meta:current')) === id) await kv.delete('meta:current');
      });
      announce(id);
    },
    async history(id) {
      try { return JSON.parse((await kv.get(`h:${id}`)) ?? '[]'); } catch { return []; }
    },
    current: () => kv.get('meta:current'),
    setCurrent: (id) => withLock(() => kv.put('meta:current', id)),   // verrouillé, PAS annoncé (session par onglet)
    async getPref(key) {
      try { return await kv.get(`p:${key}`); } catch { return null; }
    },
    async setPref(key, value) {
      try { await withLock(() => kv.put(`p:${key}`, value)); } catch { /* KV fautif : préférence perdue, jamais un throw */ }
    },
    onRemote(cb) {
      remoteCbs.add(cb);
      return () => { remoteCbs.delete(cb); };
    },
    dispose() {
      remoteCbs.clear();
      try { channel?.close(); } catch { /* déjà fermé */ }
    },
  };
}
