// src/layout/boot-layout.ts — the real boot glue (palier 2b · T-C): elect the writer, replay
// durable state (or migrate the legacy wos-zones), build the model, and persist every change.
// AMBIENT-PURE BY INJECTION: the DurableStore, WriterLockHost and a localStorage-like reader
// all arrive injected (the T-E page entry wires the real IDB / navigator.locks / localStorage).
//
// PERSISTENCE STRATEGY — SNAPSHOT-ON-CHANGE (decision, palier 2b):
//  · The model's undo()/redo() apply their inverse/forward commands through the INTERNAL
//    applyAndNotify, NOT the public dispatch — so a command LOG built by wrapping dispatch
//    would silently drop every undo/redo and desync on reload. subscribe(state) fires on
//    EVERY applied transition, so snapshotting the state there captures dispatch/undo/redo
//    uniformly. Correctness dominates here; the layout is small and user-paced, so a full
//    snapshot per change (coalesced) is cheap — the db-writer's high-frequency log machinery
//    is not needed for this workload.
//  · We snapshot via writer.compact(state, bootRev): it is FENCED (throws once the lock is
//    lost) and keeps the log empty (truncate ≤ bootRev), so READERS need only readSnapshot.
//    Safe because the writer lock guarantees a single compactor (no split-brain rev race).
//  · Version fence: a snapshot from a NEWER schema ⇒ read-only (never overwrite a newer tab).

import type { DurableStore, WriterLockHost } from './db-writer.ts';
import { openDbWriter, readDurableState } from './db-writer.ts';
import type { LayoutState, LegacyZones } from './layout-store.ts';
import { LAYOUT_SCHEMA_VERSION, isProvenNewerSchema, migrateFromLegacy, normalizeBootState, closeBootStateUnderDoor } from './layout-store.ts';
import { isLayoutStateShaped } from './hub-protocol.ts';
import type { LayoutModel } from './layout-model.ts';
import { createLayoutModel } from './layout-model.ts';

/** The one localStorage method the migration reads. window.localStorage satisfies it. */
export interface StorageReader { getItem(key: string): string | null; }

export interface BootLayoutOptions {
  readonly store: DurableStore;
  readonly lockHost: WriterLockHost;
  /** legacy wos-zones source; null/omitted ⇒ no migration (fresh default workspace). */
  readonly legacyStorage?: StorageReader | null;
  /** deterministic minter (default `uid-<zone>-<i>`) — two tabs racing the first boot mint
   *  BYTE-IDENTICAL states, so the migration race is benign by construction. */
  readonly mintUid?: (zone: string, index: number) => string;
  /** override only in tests. */
  readonly lockName?: string;
}

export interface BootedLayout {
  readonly model: LayoutModel;
  /** true ⇒ no persistence (another tab is the writer, or a newer schema is on disk). */
  readonly readOnly: boolean;
  /** resolve when every change dispatched so far is durable (persist-before-unload; tests). */
  flush(): Promise<void>;
  dispose(): void;
}

export const LEGACY_ZONES_KEY = 'wos-zones';

/** P5 S1 — the §14.1 constraints-pass on the spatial lane (clamp/demote), VERSION-FENCED
 *  (seal p2 LOW): a snapshot PROVABLY from a NEWER schema is displayed read-only and rides
 *  UNTOUCHED — normalizing shapes we do not understand could mutilate them. FAIL-SAFE
 *  direction (seal p3 LOW): a missing/garbage `version` field is NOT proof of a newer
 *  schema — such bytes normalize (the pass is total and never throws), aligning with the
 *  read-only fence which also treats them as writable. The normalized state re-persists
 *  via schedule(bootState), so disk converges too. */
// seal S4-3 p14 HIGH (measured): the legacy twin — the DEFAULT production path, ?hub=1 is
// opt-in — never received the p9 closure: ROOT-internals rot (splitTree {} / root null /
// absent / children null) has NO repair pass, normalizeBootState alone is a FIXED POINT on
// it, and the first consumer (seedMintCounter → leaves) raw-threw: white screen on EVERY
// reload, the wos-db-writer lease LEAKED (nobody can dispose a boot that threw — every
// other window degraded read-only for the document's life), the disk re-cemented
// byte-identical. 13.5% of a 4000-seed rot corpus killed this arm; 0% killed the hub arm.
// Same closure, same injected judge (no layer cycle: hub-protocol imports only a TYPE).
const normalizeBoot = (s: LayoutState): LayoutState =>
  (isProvenNewerSchema(s) ? s : closeBootStateUnderDoor(normalizeBootState(s), isLayoutStateShaped));

/** The ONE newer-schema predicate (seal p5): BOTH fences — normalization AND read-only —
 *  share it, so no garbage `version` shape (string "2", null, NaN…) can diverge them (a
 *  string-coercible ">schema" version used to normalize in memory yet boot read-only,
 *  leaving disk un-converged). Proof burden on NEWER: only a finite NUMBER strictly above
 *  the schema version counts. */
const isProvenNewer = (s: LayoutState): boolean => isProvenNewerSchema(s);

/** The PRE-8-zone key fold (the retired zones.ts `LEGACY` table, verbatim): the very first
 *  wos-zones format keyed BARE edges — those bars/rails ARE today's Outer lanes. Without this
 *  fold a 4-key blob falls through ZONE_TO_SLOT's `continue` and the user's layout is
 *  silently replaced by the defaults (found post-E5 by chart-3d.spec:1064). */
const LEGACY_4KEY: Readonly<Record<string, string>> = Object.freeze({
  top: 'topOuter', bottom: 'bottomOuter', left: 'leftOuter', right: 'rightOuter',
});

/** Read + parse the legacy wos-zones blob (the exact LegacyZones shapes chart-ui/zones.ts
 *  round-tripped — the 8-zone format AND its pre-8-zone 4-key ancestor). Absent /
 *  unparseable / non-object ⇒ null (fresh default). */
export function readLegacyZones(storage: StorageReader | null | undefined): LegacyZones | null {
  if (storage === null || storage === undefined) return null;
  try {
    // getItem is INSIDE the try (mirror loadZones): a SecurityError (storage disabled / locked
    // context) must degrade to the fresh default, never crash the once-per-user boot.
    const raw = storage.getItem(LEGACY_ZONES_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    // FULLY mirror chart-ui/zones.ts normalizeZones (both layers): this migration runs once
    // per existing user on unreliable localStorage, and migrateFromLegacy does entries.map(e
    // => e.item …). Drop non-array zone VALUES ({"topOuter":42}) AND malformed ELEMENTS
    // (null / non-object / missing string item, e.g. {"leftOuter":[null]}). Coerce, never crash.
    // A bare-edge key folds to its *Outer lane; when the blob carries BOTH the bare key and
    // its modern twin, the modern one wins (checked against the SOURCE blob — order-free).
    const src = parsed as Record<string, unknown>;
    const clean: Record<string, unknown> = {};
    for (const [zone, entries] of Object.entries(src)) {
      if (!Array.isArray(entries)) continue;
      const folded = LEGACY_4KEY[zone];
      if (folded !== undefined && Array.isArray(src[folded])) continue;   // modern twin present in the blob
      clean[folded ?? zone] = entries.filter((e): e is { item: string } =>
        e !== null && typeof e === 'object' && typeof (e as { item?: unknown }).item === 'string');
    }
    return clean as LegacyZones;
  } catch { return null; }
}

export async function bootLayout(opts: BootLayoutOptions): Promise<BootedLayout> {
  const minter = opts.mintUid ?? ((zone: string, i: number): string => `uid-${zone}-${i}`);
  const initial = (): LayoutState => migrateFromLegacy(readLegacyZones(opts.legacyStorage), minter);

  // S3bis rider: openDbWriter now WRITES at open (the line-epoch bump, strict durability).
  // A writes-broken store (quota, read-only storage) must degrade this boot to READER —
  // pre-S3bis it booted with silently-lapsed persistence; a white-screen would be a
  // regression. openDbWriter already released the lease on the way out (fenced bump), so
  // falling back to null is exactly the existing lock-held path. Reads-broken stores still
  // fail the read-only path below, loudly, as before.
  let writer: Awaited<ReturnType<typeof openDbWriter>> = null;
  try {
    writer = await openDbWriter({
      store: opts.store, lockHost: opts.lockHost,
      ...(opts.lockName !== undefined ? { lockName: opts.lockName } : {}),
    });
  } catch { writer = null; }

  let bootState: LayoutState;
  let bootRev = 0;
  if (writer !== null) {
    // boot() can reject (IDB open blocked / quota / OS error). Release the lock on the way
    // out — else the lease is held by a zombie and every later boot degrades to read-only.
    // The try covers boot + normalize + model creation (seal p3 belt): ANY throw between
    // lock acquisition and a functional model must release the lease — else the zombie
    // holder degrades every later boot to read-only (the header's warning, now class-wide).
    try {
      const r = await writer.boot(initial);
      bootState = normalizeBoot(r.state); bootRev = r.rev;
    } catch (e) { writer.dispose(); throw e; }
  } else {
    // seal p20 HIGH (measured): « the writer keeps the log empty » was true only while the
    // legacy twin WAS the writer (snapshot-on-change). The hub writer journals per command
    // and compacts at 64+quiescence: a default (?hub=1-less) window booting beside a live
    // hub served the snapshot ALONE — measured 3/3 gestures lost on screen (snapshot ABSENT,
    // log [1,2,3]), unbounded before the first compaction, up to 63 after. Fold the journal
    // exactly like the twins (readDurableState — the doored reader fold, [R37]/[R38]/p13).
    const view = await readDurableState(opts.store, initial);
    bootState = normalizeBoot(view.state);
  }

  let model: LayoutModel;
  try { model = createLayoutModel(bootState); }
  catch (e) { writer?.dispose(); throw e; }
  // seal S4-3 p12 MED (measured): under proven-newer the read-only twin used to RETAIN the
  // wos-db-writer lease for the document's life — an old-build tab that swore never to
  // write confiscated the writer role from the NEW build that owns the schema (its hub
  // could only boot ephemeral: durable watermark frozen, zero persistence, until the stale
  // tab closed). hub-core's twin disposes (p11); byte-aligned here.
  // p13 MED: fenced counts too — a transient write failure DURING the boot repair fences
  // the writer (p12 best-effort) without releasing the lease; readOnly then lied (false)
  // while nothing ever persisted, and the held lease write-deadened the whole origin until
  // the tab closed (a second tab booted read-only, a third — after closing this one —
  // wrote fine). The same one-shot failure ONE COMPACTION LATER self-heals; only the
  // boot-repair window turned it permanent. Degrade to READER, hand the role over.
  if (writer !== null && (isProvenNewer(bootState) || writer.fenced())) { writer.dispose(); writer = null; }
  const readOnly = writer === null || isProvenNewer(bootState);   // seal p5: the ONE shared newer-schema predicate (never raw coercion)

  let disposed = false;
  let unsub: () => void = () => {};
  let pending: LayoutState | null = null;
  let chain: Promise<void> = Promise.resolve();

  if (writer !== null && !readOnly) {
    // SNAPSHOT-ON-CHANGE, coalesced through a promise CHAIN (so flush() can await the tail):
    // each schedule() appends a drain; a drain writes the LATEST pending state (bursts
    // collapse). A fenced/store error stops persistence silently — the writer is stale.
    const drain = async (): Promise<void> => {
      while (pending !== null && !disposed) {
        const s = pending; pending = null;
        try { await writer.compact(s, bootRev); }     // fenced snapshot; log stays empty
        // p13 MED: NEVER clear `pending` on failure — it was already consumed at loop head,
        // so that clear only ever erased a FRESH state scheduled DURING the failed write:
        // its queued drain then found null and nobody ever re-scheduled (measured: flush()
        // resolved while the disk had neither gesture — the persist-before-unload contract
        // silently broken). The next drain writes the retained state.
        catch { return; }
      }
    };
    const schedule = (s: LayoutState): void => { pending = s; chain = chain.then(drain); };
    schedule(bootState);                              // persist the boot state at once (durable migration)
    unsub = model.subscribe(schedule);
  }

  return {
    model, readOnly,
    flush: () => chain,
    dispose() {
      if (disposed) return;
      disposed = true;
      unsub();
      writer?.dispose();
    },
  };
}
