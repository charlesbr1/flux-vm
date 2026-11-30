// src/layout/reference-host.ts — the reconciler seam's REFERENCE host (F5 · foundation, T1).
//
// The executable spec of the `HostAdapter` contract: a headless node tree with the exact
// attach/move/remove semantics `substrate-dom` must reproduce over the real DOM (P-layout).
// This is what the §22 property gates diff against — every reconciler test mounts/patches into
// THIS tree and deep-equals `snapshot()`s, so the pure core is validated with zero DOM.
//
// Deliberately ASSERTIVE: a malformed op script (moving a detached node before a foreign anchor,
// removing an unattached node, an anchor that is not a child of the target parent) THROWS
// instead of silently producing a plausible tree — the adversarial teeth of the property suite.

import type { DelegatedEvent, HandlerRef } from './vnode.ts';
import type { HostAdapter, VNs } from './reconciler.ts';

/** One reference node. `root` containers and island slots are element-shaped ('island-slot'). */
export interface RefNode {
  readonly kind: 'element' | 'text' | 'island-slot' | 'root';
  readonly ns: VNs;
  readonly tag: string;              // '' for text/root; adapter-chosen constant for island slots
  text: string;                      // text nodes only ('' elsewhere)
  readonly attrs: Map<string, string>;
  readonly handlers: Map<DelegatedEvent, HandlerRef>;
  readonly children: RefNode[];
  parent: RefNode | null;
}

const mkNode = (kind: RefNode['kind'], ns: VNs, tag: string, text = ''): RefNode =>
  ({ kind, ns, tag, text, attrs: new Map(), handlers: new Map(), children: [], parent: null });

function detach(node: RefNode): void {
  const p = node.parent;
  if (!p) return;
  const i = p.children.indexOf(node);
  if (i === -1) throw new Error('reference-host: corrupt tree (child not in parent list)');
  p.children.splice(i, 1);
  node.parent = null;
}

/** Plain-data snapshot for deep-equality (handlers kept as refs — identity IS the comparison). */
export interface RefSnapshot {
  kind: RefNode['kind'];
  ns: VNs;
  tag: string;
  text: string;
  attrs: Record<string, string>;
  on: Partial<Record<DelegatedEvent, HandlerRef>>;
  children: RefSnapshot[];
}

/** Snapshot a subtree (attr keys sorted → order-insensitive deep-equal). */
export function snapshot(node: RefNode): RefSnapshot {
  const attrs: Record<string, string> = {};
  for (const k of [...node.attrs.keys()].sort()) attrs[k] = node.attrs.get(k) as string;
  const on: Partial<Record<DelegatedEvent, HandlerRef>> = {};
  for (const k of [...node.handlers.keys()].sort()) on[k] = node.handlers.get(k);
  return { kind: node.kind, ns: node.ns, tag: node.tag, text: node.text, attrs, on, children: node.children.map(snapshot) };
}

/**
 * Create a reference host: the root container + the adapter over it. One instance per mounted
 * tree (pair it with one `createApplyState(root)`).
 */
export function createReferenceHost(): { root: RefNode; adapter: HostAdapter<RefNode> } {
  const root = mkNode('root', 'html', '');
  const adapter: HostAdapter<RefNode> = {
    createElement: (ns, tag) => mkNode('element', ns, tag),
    createText: (text) => mkNode('text', 'html', '', text),
    createIslandSlot: (ns) => mkNode('island-slot', ns, 'island-slot'),
    insertBefore(parent, node, before) {
      if (node === parent) throw new Error('reference-host: cannot insert a node into itself');
      if (before !== null && before.parent !== parent) throw new Error('reference-host: anchor is not a child of parent');
      detach(node);                                   // attach-or-move (DOM insertBefore semantics)
      const at = before === null ? parent.children.length : parent.children.indexOf(before);
      parent.children.splice(at, 0, node);
      node.parent = parent;
    },
    remove(node) {
      if (!node.parent) throw new Error('reference-host: removing a detached node');
      detach(node);
    },
    setAttribute(node, name, value) { node.attrs.set(name, value); },
    removeAttribute(node, name) {
      if (!node.attrs.delete(name)) throw new Error(`reference-host: removing absent attr '${name}'`);
    },
    setText(node, text) {
      if (node.kind !== 'text') throw new Error('reference-host: setText on a non-text node');
      node.text = text;
    },
    setHandler(node, event, handler) { node.handlers.set(event, handler); },
    removeHandler(node, event) {
      if (!node.handlers.delete(event)) throw new Error(`reference-host: removing absent handler '${event}'`);
    },
  };
  return { root, adapter };
}
