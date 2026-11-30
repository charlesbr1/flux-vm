// src/layout/hub-core.api-check.ts — compile-only consumer PINNING the P7 S1 hub engine.
// Never bundled or run. Freezes: the injected seams (structural port, idle host, nullable
// writer), the transport triple attach/receive/detach, the introspection surface, and the two
// boot entries (bootHub's nullable-lock ephemeral stance, readDurableState's read-only fold).

import { createHubCore, bootHub, readDurableState } from './hub-core.ts';
import type { HubCore, HubCoreOptions, HubPortLike, IdleHost, HubClientInfo, BootHubOptions, BootedHub } from './hub-core.ts';
import type { HubMsg } from './hub-protocol.ts';
import type { DurableStore, WriterLockHost, DbWriter, LogRecord } from './db-writer.ts';
import type { LayoutState } from './layout-store.ts';

declare const state: LayoutState;
declare const writer: DbWriter;
declare const store: DurableStore;
declare const lockHost: WriterLockHost;
declare const initial: () => LayoutState;

// ── Pin: the seams are structural (a plain object satisfies them).
const port: HubPortLike = { postMessage: (m: HubMsg) => { void m; } };
const idle: IdleHost = { schedule: (fn: () => void) => { void fn; return () => {}; } };

// ── Pin: the core surface — writer is NULLABLE (the ephemeral stance is typed, not implied).
const opts: HubCoreOptions = { state, rev: 0, writer: null, line: 1, buildSeq: 1, buildId: 'b1', idle };
const opts2: HubCoreOptions = { state, rev: 3, writer, line: 2, buildSeq: 1, buildId: 'b1', idle, compactAfter: 8 };
void opts2;
const core: HubCore = createHubCore(opts);
core.noticeNewerBuild(9);                               // S3bis: the bus-learned skew trigger
core.attach(port);
core.receive(port, { anything: true } as unknown);
core.detach(port);
const s: LayoutState = core.state();
const r: number = core.rev();
const d: number = core.durableRev();
const sup: boolean = core.superseded();
const roster: readonly HubClientInfo[] = core.clients();
core.dispose();
void s; void r; void d; void sup; void roster;
// @ts-expect-error — the writer field is required (absent ≠ null: the ephemeral stance is explicit)
const missingWriter: HubCoreOptions = { state, rev: 0, buildSeq: 1, buildId: 'b1', idle };
void missingWriter;

// ── Pin: the boot entries.
async function pinBoot(): Promise<void> {
  const bOpts: BootHubOptions = { store, lockHost, initial, buildSeq: 1, buildId: 'b1', idle, lockName: 'lock:test' };
  const booted: BootedHub = await bootHub(bOpts);
  const c: HubCore = booted.core;
  const dropped: readonly LogRecord[] = booted.dropped;
  const eph: boolean = booted.ephemeral;
  void c; void dropped; void eph;
  const view: { state: LayoutState; rev: number } = await readDurableState(store, initial);
  void view;
}
void pinBoot;
