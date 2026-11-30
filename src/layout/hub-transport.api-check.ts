// src/layout/hub-transport.api-check.ts — compile-only consumer PINNING the P7 S3 transport
// seam. Never bundled or run. Freezes: the WirePort seam, the client/server adapters over the
// sealed cores' method subsets, and the DOM-free browser wrapper.

import { connectClient, createHubServer, wrapBrowserPort } from './hub-transport.ts';
import type { WirePort, ClientTransport, HubServer, BrowserPortLike } from './hub-transport.ts';
import { createHubClient } from './hub-client.ts';
import type { HubClient } from './hub-client.ts';
import type { HubCore } from './hub-core.ts';

declare const port: WirePort;
declare const core: HubCore;
declare const client: HubClient;

// ── Pin: WirePort is a structural seam (a plain object satisfies it).
const wp: WirePort = {
  postMessage: (d: unknown) => { void d; },
  onMessage: (cb: (d: unknown) => void) => { void cb; return () => {}; },
  onClose: (cb: () => void) => { void cb; return () => {}; },
  start: () => {},
};
void wp;

// ── Pin: the client transport drives a hub-client over a WirePort; onClose is the reconnect hook.
const t: ClientTransport = connectClient(client, port, { onClose: () => {} });
t.dispose();
const t2: ClientTransport = connectClient(createHubClient({ ctxId: 'a', buildSeq: 1, buildId: 'b', initial: (() => { throw new Error(); }), onChange: () => {} }), port);
void t2;

// ── Pin: the server multiplexes connections onto a (post-boot) core; the boot race is typed.
const server: HubServer = createHubServer();
server.addConnection(port);
server.bind(core);                                     // a full HubCore satisfies the CoreSeam
const n: number = server.connectionCount;
server.dispose();
void n;

// ── Pin: WirePort is a valid HubPortLike sink (postMessage accepts HubMsg) — the server can
// attach it as the roster identity. (Structural: no assertion needed beyond bind() compiling.)
type _AssertClientSeam = Pick<HubClient, 'connect' | 'handleMessage' | 'disconnected'>;
type _AssertCoreSeam = Pick<HubCore, 'attach' | 'receive' | 'detach'>;

// ── Pin: the browser wrapper is DOM-free (a structural BrowserPortLike, real MessagePort fits).
const bpl: BrowserPortLike = {
  postMessage: (d: unknown) => { void d; },
  start: () => {},
  addEventListener: (ty: string, l: (ev: unknown) => void) => { void ty; void l; },
  removeEventListener: (ty: string, l: (ev: unknown) => void) => { void ty; void l; },
};
const wrapped: WirePort = wrapBrowserPort(bpl);
void wrapped;
