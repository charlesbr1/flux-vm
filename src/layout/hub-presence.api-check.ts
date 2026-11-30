// src/layout/hub-presence.api-check.ts — compile-only consumer PINNING the P7 S3 presence
// seam. Never bundled or run. Freezes: the blocking lock seam (waitAcquire/steal/lost), the
// hold/watch pair, structural compatibility with hub-core's TombstoneWatcher, the protocol
// riders (presence/roster) and the client's setVisible/roster-event surface.

import { createMemoryTombstoneHost, holdWindowTombstone, watchWindowTombstone, createTombstoneWatcher, winTombstoneName, WIN_TOMBSTONE_PREFIX } from './hub-presence.ts';
import type { TombstoneHost, TombstoneLease, TombstoneWatch } from './hub-presence.ts';
import type { TombstoneWatcher } from './hub-core.ts';
import { createHubClient } from './hub-client.ts';
import type { HubClientEvent } from './hub-client.ts';
import { isClientPresence, isHubRoster, ROSTER_CAP } from './hub-protocol.ts';
import type { ClientPresence, HubRoster, RosterEntry, ClientMsg, HubMsg } from './hub-protocol.ts';

declare const host: TombstoneHost;

// ── Pin: the seam is structural; the twin satisfies it.
const h: TombstoneHost = createMemoryTombstoneHost();
void h;
const p: Promise<TombstoneLease | null> = host.waitAcquire('n', { signal: new AbortController().signal, steal: true });
void p;

// ── Pin: hold/watch + name scheme.
const held: Promise<TombstoneLease | null> = holdWindowTombstone(host, 'ctx');
void held;
const w: TombstoneWatch = watchWindowTombstone(host, 'ctx', () => {});
w.cancel();
const name: string = winTombstoneName('ctx');
void name; void WIN_TOMBSTONE_PREFIX;

// ── Pin: the presence binder satisfies hub-core's seam (structural, no runtime import).
const watcher: TombstoneWatcher = createTombstoneWatcher(host);
void watcher;

// ── Pin: protocol riders — kinds in the unions, doors typed, cap exported.
const pres: ClientPresence = { t: 'presence', visible: true };
const asClientMsg: ClientMsg = pres;
void asClientMsg;
const entry: RosterEntry = { ctxId: 'a', visible: false };
const roster: HubRoster = { t: 'roster', wins: [entry], leader: 'a' };   // S4-1 : la clé d'accusation
const asHubMsg: HubMsg = roster;
void asHubMsg;
const cap: number = ROSTER_CAP;
void cap;
declare const u: unknown;
if (isClientPresence(u)) { const b: boolean = u.visible; void b; }
if (isHubRoster(u)) { const ws: readonly RosterEntry[] = u.wins; void ws; }

// ── Pin: client riders — visible option, setVisible, typed roster event.
const client = createHubClient({
  ctxId: 'c', buildSeq: 1, buildId: 'b',
  initial: (() => { throw new Error(); }),
  onChange: () => {},
  onEvent: (ev: HubClientEvent) => { if (ev.type === 'roster') { const ws: readonly RosterEntry[] = ev.wins; void ws; } },
  visible: false,
});
client.setVisible(true);
client.dispose();
