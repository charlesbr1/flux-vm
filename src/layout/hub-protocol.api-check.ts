// src/layout/hub-protocol.api-check.ts — compile-only consumer PINNING the P7 S1 wire contract.
// Never bundled or run. Freezes: the seven-message set (hello/submit · welcome/commit/durable/
// reject/superseded), the door-guard signatures, and that every payload is plain data (readonly
// fields, no functions).

import { HUB_PROTOCOL_VERSION, isClientHello, isClientSubmit, isClientMsg, isCommandShaped, isLayoutStateShaped } from './hub-protocol.ts';
import type {
  ClientHello, ClientSubmit, ClientMsg, HubWelcome, HubCommit, HubDurable, HubReject, HubSuperseded, HubMsg,
} from './hub-protocol.ts';
import type { LayoutCommand, LayoutState } from './layout-store.ts';

declare const cmd: LayoutCommand;
declare const state: LayoutState;

// ── Pin: the protocol version is a number constant.
const v: number = HUB_PROTOCOL_VERSION;
void v;

// ── Pin: the client pair.
const hello: ClientHello = { t: 'hello', v: HUB_PROTOCOL_VERSION, ctxId: 'ctx:a', buildSeq: 3, buildId: 'b3', lastSeenRev: 0 };
const submit: ClientSubmit = { t: 'submit', seq: 1, cmd };
const client: ClientMsg = hello;
const client2: ClientMsg = submit;
void client; void client2;
// @ts-expect-error — hello without lastSeenRev cannot drive the §13bis regression compare
const badHello: ClientHello = { t: 'hello', v: 1, ctxId: 'ctx:a', buildSeq: 3, buildId: 'b3' };
void badHello;

// ── Pin: the hub quintet — the commit carries the ack pair {srcCtxId, seq}.
const welcome: HubWelcome = { t: 'welcome', line: 1, v: 1, rev: 4, durableRev: 3, buildSeq: 3, state };
const commit: HubCommit = { t: 'commit', rev: 5, cmd, srcCtxId: 'ctx:a', seq: 1 };
const durable: HubDurable = { t: 'durable', revD: 5 };
const rejectMsg: HubReject = { t: 'reject', seq: 1, rev: 5, reason: 'refused' };
const superseded: HubSuperseded = { t: 'superseded', byBuildSeq: 4 };   // rider p1 : le drainé dit QUI draine
const hub: HubMsg = welcome;
void commit; void durable; void rejectMsg; void superseded; void hub;
// @ts-expect-error — a commit without srcCtxId cannot serve as the submitter's ack
const badCommit: HubCommit = { t: 'commit', rev: 5, cmd, seq: 1 };
void badCommit;

// ── Pin: the door guards narrow unknown.
declare const wire: unknown;
if (isClientMsg(wire)) { const m: ClientMsg = wire; void m; }
if (isClientHello(wire)) { const c: string = wire.ctxId; void c; }
if (isClientSubmit(wire)) { const s: number = wire.seq; void s; }
if (isCommandShaped(wire)) { const k: string = wire.kind; void k; }
if (isLayoutStateShaped(wire)) { const v2: number = wire.version; void v2; }

// ── Pin (seal p18): the VALID table's « covers the whole closed union » claim was a HARD-CODED
// COUNT (32) in the battery — a claim the compiler can carry instead. This record is total over
// the union's discriminant, so ADDING a member to LayoutCommand breaks the BUILD here, at the
// door's own file, instead of silently leaving the new kind unexercised.
const KIND_COVERAGE: Readonly<Record<LayoutCommand['kind'], true>> = {
  'batch': true, 'split-with-pane': true, 'gutter-with-pane': true, 'wrap-root-with-pane': true,
  'dock-as-tab': true, 'float-pane': true, 'lift-spatial': true, 'stash-pane': true,
  'close-pane': true, 'close-cell': true, 'move-tab': true, 'set-active-tab': true,
  'move-float': true, 'set-float-z': true, 'pin-float': true, 'update-spatial': true,
  'set-focused': true, 'set-maximized': true, 'sash': true, 'set-branch-weights': true,
  'replace-layout': true, 'set-slot-entries': true, 'set-slot-flow': true, 'set-pane-meta': true,
  'detach-pane': true, 'redock-pane': true, 'close-window': true, 'seed-window-cell': true,
  'add-workspace': true, 'remove-workspace': true, 'rename-workspace': true,
  'switch-workspace': true, 'set-thumb': true,
};
void KIND_COVERAGE;

// ── Pin (S4-3, latent S4-1 №2): isClientMsg's arm list is HAND-DERIVED from the union and had
// silently dropped 'leader-claim' — a public door lying about a legal ClientMsg. Same cure as
// KIND_COVERAGE: total over the discriminant, so EXTENDING ClientMsg breaks the build here,
// next to the door, instead of leaving the new arm silently refused.
const CLIENT_MSG_COVERAGE: Readonly<Record<ClientMsg['t'], true>> = {
  'hello': true, 'submit': true, 'presence': true, 'leader-claim': true,
};
void CLIENT_MSG_COVERAGE;
