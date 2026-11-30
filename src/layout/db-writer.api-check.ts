// src/layout/db-writer.api-check.ts — compile-only consumer PINNING the Palier-0 contract.
// Never bundled or run. Freezes: the injected seams (DurableStore async surface, WriterLockHost
// lease with a LOST promise), the writer surface (nullable open, promise-typed ops), the
// FencedError class, and the reference implementations' extra drills (peek/gate/steal).

import {
  openDbWriter, createMemoryDurableStore, createMemoryLockHost, FencedError, WRITER_LOCK_NAME,
} from './db-writer.ts';
import type { MetaRecord as _MetaPin,
  DurableStore, WriterLockHost, WriterLease, DbWriter, DbWriterOptions, BootResult, LogRecord, SnapshotRecord,
} from './db-writer.ts';
import type { LayoutCommand, LayoutState } from './layout-store.ts';

declare const store: DurableStore;
declare const lockHost: WriterLockHost;
declare const cmd: LayoutCommand;
declare const state: LayoutState;
declare const initial: () => LayoutState;

// ── Pin: the lock name constant + the nullable role acquisition.
const name: 'wos-db-writer' = WRITER_LOCK_NAME;
void name;
const opts: DbWriterOptions = { store, lockHost };
async function pinOpen(): Promise<void> {
  const writer: DbWriter | null = await openDbWriter(opts);
  if (writer === null) return;                       // reader role — the null MUST be handled
  const boot: BootResult = await writer.boot(initial);
  const st: LayoutState = boot.state;
  const dropped: readonly LogRecord[] = boot.dropped;
  void st; void dropped;
  await writer.persist(cmd, boot.rev + 1);
  await writer.compact(state, boot.rev);
  const durable: number = writer.lastDurableRev();
  const size: number = writer.logSizeSinceSnapshot();
  const fenced: boolean = writer.fenced();
  writer.dispose();
  void durable; void size; void fenced;
}
void pinOpen;
// @ts-expect-error — persist requires the caller's rev (the hub stamps them)
async function badPersist(w: DbWriter): Promise<void> { await w.persist(cmd); }
void badPersist;

// ── Pin: the injected store is the FULL async quintet.
const full: DurableStore = {
  readMeta: async () => null,
  writeMeta: async (m) => { void m; },
  readSnapshot: async () => null,
  readLog: async () => [],
  appendLog: async (r: LogRecord) => { void r; },
  writeSnapshot: async (s: SnapshotRecord) => { void s; },
  acquireEpoch: async (b: boolean) => ({ line: b ? 1 : 0, writes: 0, fence: 1, snapshot: null }),
  truncateLog: async (rev: number) => { void rev; },
};
void full;
// @ts-expect-error — a store without truncateLog cannot honour the compaction protocol
const partial: DurableStore = {
  readSnapshot: async () => null,
  readLog: async () => [],
  appendLog: async () => {},
  writeSnapshot: async () => {},
  acquireEpoch: async () => ({ line: 1, writes: 0, fence: 1, snapshot: null }),
};
void partial;

// ── Pin: the lease carries the LOST promise (the fencing signal).
async function pinLease(): Promise<void> {
  const lease: WriterLease | null = await lockHost.acquire('lock:x');
  if (lease === null) return;
  const lost: Promise<void> = lease.lost;
  void lost;
  lease.release();
}
void pinLease;

// ── Pin: FencedError is a typed class; reference impls expose their drills.
const err = new FencedError('persist');
const op: string = err.op;
void op;
const memory = createMemoryDurableStore();
const peeked: { snapshot: SnapshotRecord | null; log: readonly LogRecord[] } = memory.peek();
const gate: { open(): void } = memory.gate();
void peeked; void gate;
const locks = createMemoryLockHost();
locks.steal('wos-db-writer');

// ── Pin (S3bis): the meta record + the writer's line epoch.
const _meta: _MetaPin = { line: 1 };
void _meta;
