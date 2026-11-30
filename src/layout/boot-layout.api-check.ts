// src/layout/boot-layout.api-check.ts — compile-only consumer PINNING the T-C boot contract.
// Never bundled or run. Freezes: the two platform-adapter factory shapes (IdbEnv → DurableStore,
// LocksEnv → WriterLockHost) and the bootLayout options/result (nullable legacy, injected
// seams, the flush()/dispose() surface). A real DOM Document/LockManager/localStorage
// satisfies the injected env types structurally at the T-E page entry.

import { createIdbDurableStore } from './idb-durable-store.ts';
import type { IdbEnv } from './idb-durable-store.ts';
import { createWebLocksHost } from './weblocks-writer-lock.ts';
import type { LocksEnv } from './weblocks-writer-lock.ts';
import { bootLayout, readLegacyZones } from './boot-layout.ts';
import type { BootLayoutOptions, BootedLayout, StorageReader } from './boot-layout.ts';
import type { DurableStore, WriterLockHost } from './db-writer.ts';

declare const idbEnv: IdbEnv;
declare const locksEnv: LocksEnv;
declare const storage: StorageReader;

const store: DurableStore = createIdbDurableStore(idbEnv);
const store2: DurableStore = createIdbDurableStore(idbEnv, 'custom-db');
const locks: WriterLockHost = createWebLocksHost(locksEnv);
void store2;

const opts: BootLayoutOptions = { store, lockHost: locks, legacyStorage: storage, mintUid: (z, i) => `${z}${i}` };
const booted: Promise<BootedLayout> = bootLayout(opts);
void booted.then((b: BootedLayout) => { void b.model; void b.readOnly; void b.flush(); b.dispose(); });

const zones = readLegacyZones(storage);
void zones;

// @ts-expect-error — store is required (the durable seam is injected, no default)
bootLayout({ lockHost: locks });
// @ts-expect-error — a real Document is NOT an IdbEnv (open returns IDBOpenDBRequest, not our
// structural request; the env is a deliberate thin seam, not the raw factory)
createIdbDurableStore({ open: () => ({}) as unknown as never });
