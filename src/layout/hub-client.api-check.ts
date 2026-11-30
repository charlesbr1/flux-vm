// src/layout/hub-client.api-check.ts — compile-only consumer PINNING the P7 S2 client.
// Never bundled or run. Freezes: the options (ctxId/buildSeq/buildId/initial + the single
// onChange sink, optional onEvent), the client surface (local-first dispatch, the single
// handleMessage intake, connect/disconnected transport pair, optimistic state + the four
// watermark/introspection reads), the render-contract change shape, and the event union.

import { createHubClient } from './hub-client.ts';
import type { HubClient, HubClientOptions, HubClientChange, HubClientEvent } from './hub-client.ts';
import type { ClientMsg } from './hub-protocol.ts';
import type { LayoutCommand, LayoutState } from './layout-store.ts';

declare const cmd: LayoutCommand;
declare const initial: () => LayoutState;

// ── Pin: the options — onChange is REQUIRED (the render sink), onEvent optional.
const opts: HubClientOptions = {
  ctxId: 'ctx:a', buildSeq: 1, buildId: 'b1', initial,
  onChange: (c: HubClientChange) => {
    const s: LayoutState = c.state;
    const st: boolean = c.structural;
    const scope: readonly string[] | null = c.scopePaneIds;
    const dropped: readonly LayoutCommand[] = c.droppedCmds;
    const anim: boolean = c.animate;
    void s; void st; void scope; void dropped; void anim;
  },
  onEvent: (e: HubClientEvent) => {
    if (e.type === 'stale-build') { const n: number = e.hubBuildSeq; void n; }
    if (e.type === 'reject') { const r: string = e.reason; const q: number = e.seq; void r; void q; }
    if (e.type === 'desync') { const d: string = e.detail; void d; }
    if (e.type === 'needs-reconnect') { /* no payload */ }
  },
};
// @ts-expect-error — onChange is required: a client without a render sink is a bug
const noSink: HubClientOptions = { ctxId: 'ctx:a', buildSeq: 1, buildId: 'b1', initial };
void noSink;

// ── Pin: the client surface.
const client: HubClient = createHubClient(opts);
const r: { applied: boolean; reason?: string } = client.dispatch(cmd);
void r;
client.handleMessage({ anything: true } as unknown);
client.connect((msg: ClientMsg) => { void msg; });
client.disconnected();
const st2: LayoutState = client.state();
const a: number = client.canonicalRev();
const b: number = client.durableRev();
const c2: number = client.pendingCount();
const d2: number = client.retainedCount();
const e2: boolean = client.staleBuild();
const f2: number = client.rebaseCount();
client.dispose();
void st2; void a; void b; void c2; void d2; void e2; void f2;
