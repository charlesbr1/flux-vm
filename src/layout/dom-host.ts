// src/layout/dom-host.ts — the REAL-DOM HostAdapter (palier 2b · T-B): the "substrate-dom"
// the reconciler doc anticipates (reconciler.ts §applyOps seam).
//
// AMBIENT-PURE BY INJECTION: no runtime global is read — the root element and a structural
// document seam come in as parameters (the purity law holds with no exclude entry; node
// tests inject fakes, the T-E page entry injects the real document/root).
//
// Contract decisions (parity with reference-host.ts, the executable spec):
//  · H = Node. setAttribute/removeAttribute are only ever routed to elements and setText to
//    text nodes BY THE APPLIER's invariants — the internal casts mirror reference-host's
//    kind asserts, and the assertive throws are kept (removeAttribute on an absent attr,
//    remove of a detached node, setText on a non-text node): a malformed op script must
//    stay LOUD, never corrupt the tree.
//  · DELEGATION (the reconciler doc's "root delegation"): ONE root listener per
//    DelegatedEvent type, armed lazily at the first setHandler of that type, disarmed only
//    at dispose (arm/disarm churn costs more than an idle listener). Dispatch walks
//    ev.target → root through parentNode calling every routed handler on the path UNLESS
//    ev.cancelBubble is set (stopPropagation) — NATIVE DOM semantics; intent-level
//    stop-propagation policy belongs to the composer's minted closures (T-B doctrine).
//  · Island slots render as `div.lm-island` (html) / `g.lm-island` (svg) — the slot node
//    the island's mount() receives.

import type { DelegatedEvent } from './vnode.ts';
import type { ApplyState, HostAdapter } from './reconciler.ts';
import { createApplyState } from './reconciler.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';
const TEXT_NODE = 3;

/** Structural document seam — the real Document satisfies it; node tests fake it. */
export interface DocLike {
  createElement(tag: string): Element;
  createElementNS(ns: string, tag: string): Element;
  createTextNode(text: string): Text;
}

export interface DomHost {
  readonly adapter: HostAdapter<Node>;
  readonly applyState: ApplyState<Node>;
  /** route one delegated event through the handler tree (the root listeners call this;
   *  exposed so node tests drive it without synthetic DOM events). */
  dispatch(type: DelegatedEvent, ev: Event): void;
  dispose(): void;
}

export function createDomHost(root: Element, doc: DocLike): DomHost {
  const routes = new WeakMap<Node, Map<DelegatedEvent, (ev: unknown) => void>>();
  const live = new Map<DelegatedEvent, (ev: Event) => void>();

  const routeOf = (n: Node): Map<DelegatedEvent, (ev: unknown) => void> => {
    let m = routes.get(n);
    if (m === undefined) { m = new Map(); routes.set(n, m); }
    return m;
  };

  const dispatch = (type: DelegatedEvent, ev: Event): void => {
    let n = ev.target as Node | null;
    while (n !== null) {
      const h = routes.get(n)?.get(type);
      if (h !== undefined) {
        h(ev);
        if ((ev as { cancelBubble?: boolean }).cancelBubble === true) return;
      }
      if (n === (root as Node)) return;
      n = n.parentNode;
    }
  };

  const arm = (type: DelegatedEvent): void => {
    if (live.has(type)) return;
    const listener = (ev: Event): void => dispatch(type, ev);
    live.set(type, listener);
    root.addEventListener(type, listener);
  };

  const adapter: HostAdapter<Node> = {
    createElement: (ns, tag) => (ns === 'svg' ? doc.createElementNS(SVG_NS, tag) : doc.createElement(tag)),
    createText: (text) => doc.createTextNode(text),
    createIslandSlot(ns) {
      const el = ns === 'svg' ? doc.createElementNS(SVG_NS, 'g') : doc.createElement('div');
      el.setAttribute('class', 'lm-island');
      return el;
    },
    insertBefore(parent, node, before) {
      (parent as Element).insertBefore(node, before);   // native DOM already asserts anchors
    },
    remove(node) {
      const p = node.parentNode;
      if (p === null) throw new Error('dom-host: removing a detached node');
      p.removeChild(node);
    },
    setAttribute(node, name, value) { (node as Element).setAttribute(name, value); },
    removeAttribute(node, name) {
      const el = node as Element;
      if (!el.hasAttribute(name)) throw new Error(`dom-host: removing absent attr '${name}'`);
      el.removeAttribute(name);
    },
    setText(node, text) {
      if (node.nodeType !== TEXT_NODE) throw new Error('dom-host: setText on a non-text node');
      node.nodeValue = text;
    },
    setHandler(node, event, handler) { routeOf(node).set(event, handler); arm(event); },
    removeHandler(node, event) {
      const m = routes.get(node);
      if (m === undefined || !m.delete(event)) throw new Error(`dom-host: removing absent handler '${event}'`);
    },
  };

  return {
    adapter,
    applyState: createApplyState<Node>(root),
    dispatch,
    dispose() {
      for (const [type, listener] of live) root.removeEventListener(type, listener);
      live.clear();
    },
  };
}
