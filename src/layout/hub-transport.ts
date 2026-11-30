// src/layout/hub-transport.ts — P7 S3: the transport wiring between the sealed cores and
// real MessagePorts (SharedWorker in prod; a real MessageChannel in the node witness).
//
// hub-core (S1) and hub-client (S2) are transport-agnostic: the hub speaks attach/receive/
// detach over a HubPortLike, the client speaks connect/handleMessage/disconnected over a
// send function. This module is the thin, injected glue that drives those seams from a
// MessagePort's event API — and NOTHING more: the reducer, the ring, the §13bis watermarks
// all live in the sealed cores. The real SharedWorker construction and the byte-parity N=1
// witness are the headed capstone on top of this.
//
// Contract decisions this module pins:
//  · THE PORT IS THE IDENTITY. hub-core keys its roster by the HubPortLike object; a WirePort
//    is one per connection, held for the connection's life, so attach/receive/detach all
//    carry the SAME reference — identity is stable by construction.
//  · WirePort IS THE NORMALIZED SEAM. Browser MessagePort (addEventListener) and node
//    MessagePort (EventEmitter) have different event APIs but identical semantics (FIFO
//    delivery, structured-clone on postMessage, a `close` event on the peer). Each wraps to
//    WirePort; the adapters are pure over it, so the node witness drives REAL MessageChannel
//    ports — a higher-fidelity gate than S1/S2's structural fakes (it exercises the actual
//    async wire + structuredClone the cores' scratch-reuse rests on).
//  · THE SERVER BUFFERS ACROSS THE ASYNC-BOOT RACE. A SharedWorker's onconnect fires while
//    bootHub is still opening IndexedDB, so a window's `hello` can land BEFORE the core
//    exists. addConnection subscribes + starts the port immediately and BUFFERS inbound
//    messages; bind(core) attaches every live connection and flushes its buffer in order —
//    no hello, no window, is ever lost to the boot window. A connection that dies before
//    bind is dropped (never attached to a core that would then hold a dead roster entry).
//  · CLOSE IS THE LIVENESS SIGNAL (§13bis), NOT A HEARTBEAT. The peer's `close` event drives
//    detach (hub side) / disconnected (client side) in BOTH directions — window death seen
//    by the hub, hub death seen by the window. Idempotent with dispose: whichever fires
//    first wins, the other is a no-op.
//  · MECHANISM, NOT POLICY. The client transport exposes close via an onClose callback; WHEN
//    and HOW to reconnect (re-instantiate the SharedWorker, re-hello with lastSeenRev so the
//    §13bis regression path converges) is the caller's policy, never the transport's.

import type { HubClient } from './hub-client.ts';
import type { HubCore } from './hub-core.ts';

// ── The normalized MessagePort seam ─────────────────────────────────────────────────────────────

/** A MessagePort, normalized: postMessage (structured-clones at call time), message/close
 *  subscriptions returning an unsubscribe, and start() (a port buffers inbound until started).
 *  postMessage takes `unknown` — assignable wherever a HubPortLike/HubMsg sink is expected. */
export interface WirePort {
  postMessage(data: unknown): void;
  /** subscribe to inbound messages; returns an unsubscribe. */
  onMessage(cb: (data: unknown) => void): () => void;
  /** subscribe to the peer's close (the §13bis death signal); returns an unsubscribe. */
  onClose(cb: () => void): () => void;
  /** begin delivering buffered + future inbound messages. */
  start(): void;
  /** ferme le canal sous-jacent (rider ancre p1) : l'assemblage fenêtre le tient et
   *  l'appelle à chaque re-wire + au dispose — sans lui, chaque reconnexion FUYAIT un
   *  MessagePort ouvert (Conn zombie au worker jusqu'au GC). Optionnel : les twins des
   *  témoins qui ne modélisent pas la fermeture restent valides ; wrapBrowserPort
   *  l'implémente toujours. */
  close?(): void;
}

// The exact seams the adapters drive — the method subsets of the sealed cores, so the
// api-check pins transport ↔ core/client alignment without importing their whole surface.
type ClientSeam = Pick<HubClient, 'connect' | 'handleMessage' | 'disconnected'>;
type CoreSeam = Pick<HubCore, 'attach' | 'receive' | 'detach'>;

// ── Client side ─────────────────────────────────────────────────────────────────────────────────

export interface ClientTransport {
  /** unwire (idempotent). Does NOT close the port — the caller owns the port's lifetime. */
  dispose(): void;
}

/** Wire a hub-client onto one connected WirePort: inbound → handleMessage, outbound send →
 *  postMessage, peer close → disconnected + the caller's reconnect hook. Subscribes and starts
 *  BEFORE sending hello, so the welcome round-trip can never be missed. */
export function connectClient(client: ClientSeam, port: WirePort, opts?: { readonly onClose?: () => void }): ClientTransport {
  let done = false;
  const offMsg = port.onMessage((data) => client.handleMessage(data));
  const offClose = port.onClose(() => {
    if (done) return;
    done = true;
    offMsg();
    client.disconnected();
    opts?.onClose?.();                                 // reconnection policy lives with the caller
  });
  port.start();
  client.connect((msg) => port.postMessage(msg));      // hello out; welcome already subscribed+started
  return {
    dispose() {
      if (done) return;
      done = true;
      offMsg();
      offClose();
      client.disconnected();
    },
  };
}

// ── Hub side ──────────────────────────────────────────────────────────────────────────────────────

interface Conn {
  readonly port: WirePort;
  readonly buffer: unknown[];                          // inbound held until bind()
  readonly offMsg: () => void;
  readonly offClose: () => void;
  attached: boolean;
}

export interface HubServer {
  /** a new transport connection opened (SharedWorker onconnect). Safe before bind(). */
  addConnection(port: WirePort): void;
  /** bind the (post-boot) core: attach every live connection and flush its buffered inbound. */
  bind(core: CoreSeam): void;
  readonly connectionCount: number;
  /** host teardown: unwire every connection. No detach broadcast — core.dispose() handles the
   *  authoritative side; this just drops the transport listeners. */
  dispose(): void;
}

/** The worker-side multiplexer: fans N MessagePort connections onto one hub-core, surviving
 *  the async-boot race by buffering pre-bind inbound (see the contract note). */
export function createHubServer(): HubServer {
  let core: CoreSeam | null = null;
  let disposed = false;
  const conns = new Map<WirePort, Conn>();

  const flush = (c: Conn): void => {
    for (const data of c.buffer) core!.receive(c.port, data);
    c.buffer.length = 0;
  };

  // REMOVAL is the drop mechanism (seal-ready): a closed connection leaves `conns` at once,
  // so a pre-bind death is simply gone before bind() ever iterates — never attached to a core
  // that would then hold a dead roster entry. Post-bind, the same removal carries a detach.
  const teardown = (c: Conn, detach: boolean): void => {
    if (!conns.has(c.port)) return;
    conns.delete(c.port);
    c.offMsg();
    c.offClose();
    if (detach && c.attached && core !== null) core.detach(c.port);
  };

  return {
    addConnection(port) {
      if (disposed || conns.has(port)) return;
      const c: Conn = { port, buffer: [], offMsg: () => {}, offClose: () => {}, attached: false };
      // subscribe close FIRST so a death during the boot window is caught even pre-bind
      const offClose = port.onClose(() => teardown(c, true));
      const offMsg = port.onMessage((data) => {
        if (core === null) c.buffer.push(data);        // pre-bind: hold until the core exists
        else core.receive(c.port, data);
      });
      (c as { offMsg: () => void }).offMsg = offMsg;
      (c as { offClose: () => void }).offClose = offClose;
      conns.set(port, c);
      port.start();
      if (core !== null) { core.attach(port); c.attached = true; flush(c); }
    },
    bind(nextCore) {
      if (disposed || core !== null) return;
      core = nextCore;
      for (const c of conns.values()) {                // drain the boot-window backlog, in order
        core.attach(c.port);                           // every conn here is live (teardown removed the dead)
        c.attached = true;
        flush(c);
      }
    },
    get connectionCount() { return conns.size; },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const c of [...conns.values()]) teardown(c, false);
      core = null;
    },
  };
}

// ── Browser entry (the T-E glue — DOM-free by structural typing) ─────────────────────────────────

/** The structural subset of a browser MessagePort the wrapper drives (kept out of the DOM lib
 *  so this module stays T3-pure and node-typecheckable; a real MessagePort satisfies it). */
export interface BrowserPortLike {
  postMessage(data: unknown): void;
  start(): void;
  addEventListener(type: string, listener: (ev: unknown) => void): void;
  removeEventListener(type: string, listener: (ev: unknown) => void): void;
  /** un vrai MessagePort l'a toujours ; optionnel pour les fakes structurels des témoins. */
  close?(): void;
}

/** Normalize a browser MessagePort to a WirePort. The `message` event carries `.data`; the
 *  `close` event (HTML 2024 / Chromium 126+ — re-verify baselines at wiring) carries nothing.
 *  Node witnesses use a sibling EventEmitter wrapper; this path the byte-parity witness covers. */
export function wrapBrowserPort(port: BrowserPortLike): WirePort {
  return {
    postMessage: (data) => port.postMessage(data),
    onMessage: (cb) => {
      const l = (ev: unknown): void => cb((ev as { data: unknown }).data);
      port.addEventListener('message', l);
      return () => port.removeEventListener('message', l);
    },
    onClose: (cb) => {
      const l = (): void => cb();
      port.addEventListener('close', l);
      return () => port.removeEventListener('close', l);
    },
    start: () => port.start(),
    close: () => { port.close?.(); },
  };
}
