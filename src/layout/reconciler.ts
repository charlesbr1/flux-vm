// src/layout/reconciler.ts — the pure keyed vnode reconciler (F5 · foundation, T1).
//
// `diff → PatchOp[]` EMISSION, not application (DESIGN-liquid-layout-engine §3 L118-124): the
// diff walks the previous MOUNTED shadow tree alongside the next UiTree and emits a flat,
// integer-id-addressed op script; `applyOps` replays it through an injected `HostAdapter` — the
// createEl/apply SEAM. The pure core therefore runs headless against a fake node tree
// (reference-host.ts); the real-DOM adapter + event delegation (`substrate-dom`), capture-replay
// and the compositor are the P-layout pillar, NOT F5.
//
// Algorithm (the design's written choices):
//  · Keyed children: key-map + `insertBefore` moves. LIS-minimal moves REJECTED by design (zones
//    hold 2-8 entries; the extra machinery buys nothing) — moves are emitted with the classic
//    "min matched-prev-index to the right" scan: walking next-children RIGHT→LEFT, a match whose
//    prev index exceeds the minimum seen so far is out of order → one `move` op before the
//    current anchor. Right→left emission makes every op's `beforeId` anchor a node that is
//    ALREADY in its final position when the op executes — the script needs no fix-ups.
//  · Unkeyed children align POSITIONALLY among unkeyed siblings (k-th unkeyed prev ↔ k-th
//    unkeyed next); an incompatible positional pair is a replace. Text leaves are unkeyed by
//    nature and PATCH in place (`set-text`) when matched.
//  · Islands: identity = KEY. The slot node is created once, MOVED on reorder (never re-created,
//    never re-mounted); the mount/unmount PAIR is captured at mount time — re-renders passing
//    fresh closures for a surviving key are a no-op (contributors re-create closures every
//    render; fn identity is NOT island identity). `mount-island`/`unmount-island` are EXPLICIT
//    ops (mount after the subtree insert, unmount before the remove), so an adapter stays dumb —
//    the diff owns all island-lifecycle knowledge.
//  · SVG namespace per subtree: `<svg>` flips the subtree to the svg namespace,
//    `<foreignObject>` flips its children back to html; every created node's ns is resolved at
//    normalize time and carried on the op, so appliers never re-derive it.
//  · Purity: inputs are never mutated; each reconcile returns a FRESH shadow tree (`Mounted`)
//    that the caller threads into the next call. No rAF, no scheduling — the diff is driven by
//    store/context-bus commits (never the frame loop, §3).
//
// Determinism: id allocation is a threaded counter, map iteration is insertion-ordered, no
// wall-clock/randomness — identical (prev, next) pairs emit identical scripts.

import type { DelegatedEvent, HandlerRef, VChild, VKey, VNode } from './vnode.ts';

/** Node namespaces the reconciler resolves (per-subtree, see header). */
export type VNs = 'html' | 'svg';

/** The id of the mount container (the adapter's root); every real node id is ≥ 0. */
export const HOST_ID = -1;

// ── The normalized shadow tree (what a Mounted holds between reconciles) ─────────────────────

/** A normalized text leaf. */
export interface NText {
  readonly kind: 'text';
  readonly id: number;
  readonly text: string;
}

/** A normalized element (attrs stringified, ns resolved, children normalized). */
export interface NElement {
  readonly kind: 'element';
  readonly id: number;
  readonly ns: VNs;
  readonly tag: string;
  readonly key: VKey | undefined;
  readonly attrs: Readonly<Record<string, string>>;
  readonly on: Readonly<Partial<Record<DelegatedEvent, HandlerRef>>>;
  readonly children: readonly NNode[];
}

/** A normalized island slot — carries the MOUNT-TIME fn pair (see header). */
export interface NIsland {
  readonly kind: 'island';
  readonly id: number;
  readonly ns: VNs;
  readonly key: VKey;
  readonly mount: (slot: unknown) => void;
  readonly unmount: (slot: unknown) => void;
}

export type NNode = NText | NElement | NIsland;

/** The reconciler's threaded state: the current shadow tree + the id high-water mark. */
export interface Mounted {
  readonly root: NNode | null;
  readonly nextId: number;
}

// ── PatchOp — the emitted script ──────────────────────────────────────────────────────────────

export type PatchOp =
  /** Create + attach the (id-stamped) subtree under `parentId`, before `beforeId` (null = append). */
  | { readonly op: 'insert'; readonly parentId: number; readonly beforeId: number | null; readonly node: NNode }
  /** Detach the node; `ids` = every id in the removed subtree (self included, pre-order) so the
   *  applier can prune its registry without walking anything. */
  | { readonly op: 'remove'; readonly id: number; readonly ids: readonly number[] }
  /** Re-attach an EXISTING node before `beforeId` under `parentId` (insertBefore-move). */
  | { readonly op: 'move'; readonly id: number; readonly parentId: number; readonly beforeId: number | null }
  | { readonly op: 'set-attr'; readonly id: number; readonly name: string; readonly value: string }
  | { readonly op: 'remove-attr'; readonly id: number; readonly name: string }
  | { readonly op: 'set-handler'; readonly id: number; readonly event: DelegatedEvent; readonly handler: HandlerRef }
  | { readonly op: 'remove-handler'; readonly id: number; readonly event: DelegatedEvent }
  | { readonly op: 'set-text'; readonly id: number; readonly text: string }
  /** Run the island's mount-time `mount(slot)` — emitted AFTER the insert that built its slot. */
  | { readonly op: 'mount-island'; readonly id: number }
  /** Run the island's mount-time `unmount(slot)` — emitted BEFORE the remove that detaches it. */
  | { readonly op: 'unmount-island'; readonly id: number };

// ── normalize ─────────────────────────────────────────────────────────────────────────────────

const normAttr = (v: string | number | boolean): string | null =>
  v === false ? null : v === true ? '' : typeof v === 'number' ? String(v) : v;

/** Resolve the ns an element itself lives in, given its parent's. */
const ownNsOf = (tag: string, parentNs: VNs): VNs => (tag === 'svg' ? 'svg' : parentNs);
/** Resolve the ns an element's CHILDREN live in. */
const childNsOf = (tag: string, ownNs: VNs): VNs => (ownNs === 'svg' && tag === 'foreignObject' ? 'html' : ownNs);

// Normalization builds id-less nodes (id −1); ids are stamped on INSERTED subtrees only —
// matched nodes inherit the previous node's id (identity), so stamping happens after matching.
function normalize(child: VChild, parentNs: VNs): NNode {
  if (typeof child === 'string') return { kind: 'text', id: -1, text: child };
  if (child.kind === 'island') {
    return { kind: 'island', id: -1, ns: parentNs, key: child.key, mount: child.mount, unmount: child.unmount };
  }
  const ns = ownNsOf(child.tag, parentNs);
  const attrs: Record<string, string> = {};
  const rawAttrs = child.props.attrs;
  if (rawAttrs) {
    for (const name of Object.keys(rawAttrs)) {
      const v = normAttr(rawAttrs[name]);
      if (v !== null) attrs[name] = v;
    }
  }
  const on: Partial<Record<DelegatedEvent, HandlerRef>> = {};
  const rawOn = child.props.on;
  if (rawOn) {
    for (const ev of Object.keys(rawOn) as DelegatedEvent[]) {
      const fn = rawOn[ev];
      if (fn !== undefined) on[ev] = fn;
    }
  }
  const kidNs = childNsOf(child.tag, ns);
  const children = child.children.map((c) => normalize(c, kidNs));
  // Sibling-unique keys are LOAD-BEARING, not advisory: a duplicate would silently forfeit BOTH
  // headline guarantees (zero-op idempotence + island never-remounted — two islands sharing a
  // key would churn mount/unmount on every stable re-render). A dup is an upstream bug (the
  // pillar's uid minter must guarantee uniqueness), so fail LOUD here — normalize is the single
  // choke point every next-tree passes through (mount AND patch), and it runs before any op is
  // emitted, so the mounted tree is untouched.
  let seen: Set<VKey> | null = null;
  for (const k of children) {
    const kk = k.kind === 'text' ? undefined : k.key;
    if (kk === undefined) continue;
    if (seen === null) seen = new Set();
    if (seen.has(kk)) throw new Error(`reconciler: duplicate sibling key '${String(kk)}' — keys/uids must be sibling-unique`);
    seen.add(kk);
  }
  return { kind: 'element', id: -1, ns, tag: child.tag, key: child.key, attrs, on, children };
}

// Stamp fresh ids over an inserted subtree (pre-order). Internal controlled mutation of nodes
// this reconcile just built — nothing external ever sees an id:−1 node.
function stampIds(node: NNode, alloc: () => number): void {
  (node as { id: number }).id = alloc();
  if (node.kind === 'element') for (const c of node.children) stampIds(c, alloc);
}

/** Pre-order id list of a subtree (the remove op's registry-prune payload). */
function subtreeIds(node: NNode, out: number[] = []): number[] {
  out.push(node.id);
  if (node.kind === 'element') for (const c of node.children) subtreeIds(c, out);
  return out;
}

/** Pre-order island ids of a subtree (mount/unmount emission). */
function islandIds(node: NNode, out: number[] = []): number[] {
  if (node.kind === 'island') out.push(node.id);
  else if (node.kind === 'element') for (const c of node.children) islandIds(c, out);
  return out;
}

// ── diff ──────────────────────────────────────────────────────────────────────────────────────

interface Ctx { ops: PatchOp[]; nextId: number }
const alloc = (ctx: Ctx) => () => ctx.nextId++;

/** Can `next` PATCH `prev` (same identity class), or is it a replace? */
function compatible(prev: NNode, next: NNode): boolean {
  if (prev.kind !== next.kind) return false;
  if (prev.kind === 'text') return true;
  if (prev.kind === 'island') return true;                       // keyed match already implies identity
  const ne = next as NElement;
  return prev.tag === ne.tag && prev.ns === ne.ns;
}

function emitInsert(node: NNode, parentId: number, beforeId: number | null, ctx: Ctx): void {
  stampIds(node, alloc(ctx));
  ctx.ops.push({ op: 'insert', parentId, beforeId, node });
  for (const id of islandIds(node)) ctx.ops.push({ op: 'mount-island', id });
}

function emitRemove(node: NNode, ctx: Ctx): void {
  for (const id of islandIds(node)) ctx.ops.push({ op: 'unmount-island', id });
  ctx.ops.push({ op: 'remove', id: node.id, ids: subtreeIds(node) });
}

/** Patch a matched (compatible) pair in place; returns the new shadow node (same id). */
function patchNode(prev: NNode, next: NNode, ctx: Ctx): NNode {
  if (prev.kind === 'text') {
    const nt = next as NText;
    if (nt.text !== prev.text) ctx.ops.push({ op: 'set-text', id: prev.id, text: nt.text });
    return nt.text === prev.text ? prev : { kind: 'text', id: prev.id, text: nt.text };
  }
  if (prev.kind === 'island') {
    // Pair-bound: keep the MOUNT-TIME fns + id — fresh closures on a surviving key are ignored.
    return prev;
  }
  const ne = next as NElement;
  // attrs — set new/changed, drop vanished (mirrors the drawings reconciler's applyPart law).
  for (const name of Object.keys(ne.attrs)) {
    if (prev.attrs[name] !== ne.attrs[name]) ctx.ops.push({ op: 'set-attr', id: prev.id, name, value: ne.attrs[name] });
  }
  for (const name of Object.keys(prev.attrs)) {
    if (!(name in ne.attrs)) ctx.ops.push({ op: 'remove-attr', id: prev.id, name });
  }
  // delegated handlers — by REFERENCE.
  for (const ev of Object.keys(ne.on) as DelegatedEvent[]) {
    const fn = ne.on[ev];
    if (fn !== undefined && prev.on[ev] !== fn) ctx.ops.push({ op: 'set-handler', id: prev.id, event: ev, handler: fn });
  }
  for (const ev of Object.keys(prev.on) as DelegatedEvent[]) {
    if (!(ev in ne.on)) ctx.ops.push({ op: 'remove-handler', id: prev.id, event: ev });
  }
  const children = diffChildren(prev.children, ne.children, prev.id, ctx);
  return {
    kind: 'element', id: prev.id, ns: prev.ns, tag: prev.tag, key: ne.key,
    attrs: ne.attrs, on: ne.on, children,
  };
}

/**
 * The keyed children diff (see header for the algorithm + written LIS rejection). `nextNorm`
 * nodes arrive id-less; matched ones inherit the prev id inside patchNode, inserted ones are
 * stamped by emitInsert. Returns the new shadow children (final order).
 */
function diffChildren(prevChildren: readonly NNode[], nextNorm: readonly NNode[], parentId: number, ctx: Ctx): NNode[] {
  // 1. index prev: keyed → key map (kind-agnostic: keys are sibling-unique across kinds);
  //    unkeyed → ordinal list (positional alignment).
  const prevKeyed = new Map<VKey, number>();
  const prevUnkeyed: number[] = [];
  prevChildren.forEach((p, i) => {
    const k = p.kind === 'text' ? undefined : p.key;
    if (k !== undefined) prevKeyed.set(k, i); else prevUnkeyed.push(i);
  });

  // 2. resolve matches L→R (consuming), so the R→L placement pass below is pure emission.
  const matchOf = new Array<number>(nextNorm.length).fill(-1);
  const consumed = new Set<number>();
  let unkeyedCursor = 0;
  nextNorm.forEach((n, i) => {
    const k = n.kind === 'text' ? undefined : n.key;
    if (k !== undefined) {
      // Keys are sibling-unique BY CONSTRUCTION here: normalize (the single choke point) threw
      // on any duplicate, and prev children are a previous normalize's output (inductively clean).
      const j = prevKeyed.get(k);
      if (j !== undefined && compatible(prevChildren[j], n)) { matchOf[i] = j; consumed.add(j); }
      // same key, incompatible node → NOT consumed here; the old node falls to the removal sweep
      // (keys are sibling-unique, so nothing later could have matched it anyway).
    } else if (unkeyedCursor < prevUnkeyed.length) {
      // strict positional pairing among unkeyed: the k-th unkeyed prev is CONSUMED by the k-th
      // unkeyed next either as a patch (compatible) or as a replace (incompatible → sweep+insert).
      const j = prevUnkeyed[unkeyedCursor++];
      if (compatible(prevChildren[j], n)) { matchOf[i] = j; consumed.add(j); }
    }
  });

  // 3. removal sweep — every unconsumed prev child leaves (islands unmount first).
  prevChildren.forEach((p, j) => { if (!consumed.has(j)) emitRemove(p, ctx); });

  // 4. placement pass RIGHT→LEFT: anchors are already-final nodes; out-of-order matches move.
  const out = new Array<NNode>(nextNorm.length);
  let anchorId: number | null = null;
  let minPrevRight = Infinity;
  for (let i = nextNorm.length - 1; i >= 0; i--) {
    const j = matchOf[i];
    if (j === -1) {
      const fresh = nextNorm[i];
      emitInsert(fresh, parentId, anchorId, ctx);
      out[i] = fresh;
    } else {
      const patched = patchNode(prevChildren[j], nextNorm[i], ctx);
      if (j > minPrevRight) {
        ctx.ops.push({ op: 'move', id: patched.id, parentId, beforeId: anchorId });
      } else {
        minPrevRight = j;
      }
      out[i] = patched;
    }
    anchorId = out[i].id;
  }
  return out;
}

/**
 * Structurally validate a UiTree WITHOUT mounting: runs the exact normalize pass the diff uses
 * (duplicate-sibling-key throws, attr/ns normalization) and discards the result. This is the
 * seam an ISOLATION BOUNDARY validates against BEFORE composing a tree into a bigger reconcile
 * (the slot API validates each contribution inside its per-entry try — a malformed entry
 * becomes ITS error card instead of blanking the whole slot at the outer reconcile).
 */
export function validateTree(next: VNode, rootNs: VNs = 'html'): void {
  normalize(next, rootNs);
}

/**
 * Reconcile the previous mounted state against the next UiTree root (`null` unmounts). Pure:
 * emits the op script + the fresh `Mounted` to thread into the next call; never mutates inputs.
 */
export function reconcile(prev: Mounted | null, next: VNode | null, rootNs: VNs = 'html'): { ops: PatchOp[]; mounted: Mounted } {
  const ctx: Ctx = { ops: [], nextId: prev ? prev.nextId : 0 };
  const prevRoot = prev ? prev.root : null;
  let root: NNode | null = null;

  if (next === null) {
    if (prevRoot) emitRemove(prevRoot, ctx);
  } else {
    const nextNorm = normalize(next, rootNs);
    if (!prevRoot) {
      emitInsert(nextNorm, HOST_ID, null, ctx);
      root = nextNorm;
    } else {
      // Root identity: compatibility (kind + tag/ns) AND key equality (compatible() guarantees
      // same kind, so the non-text key comparison is same-kind; element keys may both be
      // undefined). A broken identity is a root replace.
      const sameIdentity = compatible(prevRoot, nextNorm)
        && (prevRoot.kind === 'text' || (prevRoot as NElement | NIsland).key === (nextNorm as NElement | NIsland).key);
      if (sameIdentity) {
        root = patchNode(prevRoot, nextNorm, ctx);
      } else {
        emitRemove(prevRoot, ctx);
        emitInsert(nextNorm, HOST_ID, null, ctx);
        root = nextNorm;
      }
    }
  }
  return { ops: ctx.ops, mounted: { root, nextId: ctx.nextId } };
}

// ── applyOps — the injected-host seam ─────────────────────────────────────────────────────────

/**
 * The host the op script replays through — the createEl/apply SEAM (§3). The reference
 * implementation is reference-host.ts (headless node tree, the property gates' target);
 * `substrate-dom` (P-layout) implements it over the real DOM + root delegation.
 * `insertBefore` must ATTACH-OR-MOVE (DOM semantics); `setHandler` registers into the
 * delegation route (never an addEventListener per node). `setAttribute` is the UNPREFIXED
 * path only — namespaced attributes (xlink:*) are out of contract (SVG2 `href` is unprefixed;
 * a future genuine need adds `setAttributeNS` as a deliberate contract edit).
 */
export interface HostAdapter<H> {
  createElement(ns: VNs, tag: string): H;
  createText(text: string): H;
  /** the keyed island slot node (the island mounts INTO it; tag/shape is the adapter's choice). */
  createIslandSlot(ns: VNs): H;
  insertBefore(parent: H, node: H, before: H | null): void;
  remove(node: H): void;
  setAttribute(node: H, name: string, value: string): void;
  removeAttribute(node: H, name: string): void;
  setText(node: H, text: string): void;
  setHandler(node: H, event: DelegatedEvent, handler: HandlerRef): void;
  removeHandler(node: H, event: DelegatedEvent): void;
}

/** The applier's registries: id→handle + id→mount-time island pair. Thread ONE per host root. */
export interface ApplyState<H> {
  readonly nodes: Map<number, H>;
  readonly islands: Map<number, { mount: (slot: unknown) => void; unmount: (slot: unknown) => void }>;
}

/** Create the apply state for a host container (seeds HOST_ID). */
export function createApplyState<H>(host: H): ApplyState<H> {
  return { nodes: new Map([[HOST_ID, host]]), islands: new Map() };
}

// Build one inserted subtree: create nodes depth-first, register ids, record island pairs.
// Mounts are NOT called here — the explicit mount-island ops that follow the insert do that,
// on an already-attached slot.
function buildSubtree<H>(node: NNode, adapter: HostAdapter<H>, state: ApplyState<H>): H {
  let h: H;
  if (node.kind === 'text') {
    h = adapter.createText(node.text);
  } else if (node.kind === 'island') {
    h = adapter.createIslandSlot(node.ns);
    state.islands.set(node.id, { mount: node.mount, unmount: node.unmount });
  } else {
    h = adapter.createElement(node.ns, node.tag);
    for (const name of Object.keys(node.attrs)) adapter.setAttribute(h, name, node.attrs[name]);
    for (const ev of Object.keys(node.on) as DelegatedEvent[]) {
      const fn = node.on[ev];
      if (fn !== undefined) adapter.setHandler(h, ev, fn);
    }
    for (const c of node.children) adapter.insertBefore(h, buildSubtree(c, adapter, state), null);
  }
  state.nodes.set(node.id, h);
  return h;
}

const mustGet = <K, V>(m: Map<K, V>, k: K, what: string): V => {
  const v = m.get(k);
  if (v === undefined) throw new Error(`reconciler apply: unknown ${what} ${String(k)}`);
  return v;
};

/**
 * Replay an op script against a host. Deterministic + dumb by construction: every lifecycle
 * decision was made by the diff; the applier only routes (a malformed script — unknown id —
 * throws rather than corrupting the tree).
 */
export function applyOps<H>(ops: readonly PatchOp[], adapter: HostAdapter<H>, state: ApplyState<H>): void {
  for (const o of ops) {
    switch (o.op) {
      case 'insert': {
        const parent = mustGet(state.nodes, o.parentId, 'parent id');
        const before = o.beforeId === null ? null : mustGet(state.nodes, o.beforeId, 'anchor id');
        adapter.insertBefore(parent, buildSubtree(o.node, adapter, state), before);
        break;
      }
      case 'remove': {
        adapter.remove(mustGet(state.nodes, o.id, 'node id'));
        for (const id of o.ids) { state.nodes.delete(id); state.islands.delete(id); }
        break;
      }
      case 'move': {
        const parent = mustGet(state.nodes, o.parentId, 'parent id');
        const before = o.beforeId === null ? null : mustGet(state.nodes, o.beforeId, 'anchor id');
        adapter.insertBefore(parent, mustGet(state.nodes, o.id, 'node id'), before);
        break;
      }
      case 'set-attr': adapter.setAttribute(mustGet(state.nodes, o.id, 'node id'), o.name, o.value); break;
      case 'remove-attr': adapter.removeAttribute(mustGet(state.nodes, o.id, 'node id'), o.name); break;
      case 'set-handler': adapter.setHandler(mustGet(state.nodes, o.id, 'node id'), o.event, o.handler); break;
      case 'remove-handler': adapter.removeHandler(mustGet(state.nodes, o.id, 'node id'), o.event); break;
      case 'set-text': adapter.setText(mustGet(state.nodes, o.id, 'node id'), o.text); break;
      case 'mount-island': mustGet(state.islands, o.id, 'island id').mount(mustGet(state.nodes, o.id, 'island slot')); break;
      case 'unmount-island': mustGet(state.islands, o.id, 'island id').unmount(mustGet(state.nodes, o.id, 'island slot')); break;
      default: { const never: never = o; void never; }
    }
  }
}
