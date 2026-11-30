// src/layout/reconciler.test.mjs — F5 · the reconciler gate (DESIGN-liquid-layout-engine §22
// L724): PROPERTY suite (seeded random bounded tree pairs → keyed mutations → patch →
// deep-equal against a fresh mount) · zero-mutation idempotence (0 ops, headless analog of the
// MutationObserver check) · keyed reorder (move-ops only, node handles preserved) · island
// leaves (mount/unmount NEVER re-run on reorder; pair-bound fns) · repeatable-uid keying.
// Everything runs against the reference host (the seam's executable spec) — zero DOM.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { h, hIsland, slotEntryUid } from './vnode.ts';
import { reconcile, validateTree, applyOps, createApplyState, HOST_ID } from './reconciler.ts';
import { createReferenceHost, snapshot } from './reference-host.ts';

// ── harness ───────────────────────────────────────────────────────────────────────────────────

function mountFresh(vnode) {
  const { root, adapter } = createReferenceHost();
  const state = createApplyState(root);
  const r = reconcile(null, vnode);
  applyOps(r.ops, adapter, state);
  return { root, adapter, state, mounted: r.mounted };
}
function patchInto(host, next) {
  const r = reconcile(host.mounted, next);
  applyOps(r.ops, host.adapter, host.state);
  host.mounted = r.mounted;
  return r.ops;
}

// Seeded PRNG — the suite is 100% deterministic (repo rule: zero flaky tests).
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
const shuffled = (rng, arr) => {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};

// ── generator: bounded random trees (elements + text + keyed islands, svg subtrees included) ──

const TAGS = ['div', 'span', 'ul', 'svg', 'g', 'foreignObject'];
const ATTRS = ['class', 'data-x', 'title', 'role'];
const VALS = ['a', 'b', 'c', '1'];
const EVENTS = ['click', 'pointerdown', 'focusin'];
const HANDLERS = [() => {}, () => {}, () => {}];

// Islands tag their slot on mount (RefNode handles are direct — mount can write attrs), so the
// deep-equal equivalence ALSO checks island placement; a ledger records lifecycle + handles.
function mkIsland(key, ledger) {
  const rec = { mounts: 0, unmounts: 0, slots: [] };
  ledger.set(key, rec);
  return hIsland(
    key,
    (slot) => { rec.mounts++; rec.slots.push(slot); slot.attrs.set('data-island', String(key)); },
    (slot) => { rec.unmounts++; assert.ok(rec.slots.includes(slot), 'unmount sees the mount-time slot'); },
  );
}

function genChildren(rng, depth, ledger) {
  const n = Math.floor(rng() * 5);
  const keys = shuffled(rng, ['k0', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7']);
  const kids = [];
  for (let i = 0; i < n; i++) {
    const roll = rng();
    if (roll < 0.25) kids.push(pick(rng, VALS) + pick(rng, VALS));
    else if (roll < 0.35 && depth > 0) kids.push(mkIsland(`i-${keys.pop()}-${Math.floor(rng() * 1e6)}`, ledger));
    else kids.push(genElement(rng, depth - 1, rng() < 0.5 ? { key: keys.pop() } : {}, ledger));
  }
  return kids;
}
function genElement(rng, depth, extra, ledger) {
  const attrs = {};
  for (let i = Math.floor(rng() * 4); i > 0; i--) attrs[pick(rng, ATTRS)] = pick(rng, VALS);
  const on = {};
  for (let i = Math.floor(rng() * 3); i > 0; i--) on[pick(rng, EVENTS)] = pick(rng, HANDLERS);
  return h(pick(rng, TAGS), { attrs, on, ...extra }, depth > 0 ? genChildren(rng, depth, ledger) : []);
}
const genTree = (rng, ledger) => genElement(rng, 3, {}, ledger);

// Deep-clone preserving fn refs (structuredClone rejects functions) — proves the diff never
// relies on object identity of vnodes, only structure + keys.
function cloneTree(node) {
  if (typeof node === 'string') return node;
  if (node.kind === 'island') return { ...node };
  return { kind: 'element', tag: node.tag, key: node.key, props: { attrs: { ...node.props.attrs }, on: { ...node.props.on } }, children: node.children.map(cloneTree) };
}

// Keyed mutations over a clone: reorder/drop/insert children, churn attrs/handlers/text,
// occasional retag (replace) and island fn-pair swap (must be IGNORED for a surviving key).
function mutateTree(rng, node, ledger) {
  if (typeof node === 'string') return rng() < 0.4 ? pick(rng, VALS) + pick(rng, VALS) : node;
  if (node.kind === 'island') {
    if (rng() < 0.2) {  // fresh closure pair, SAME key — pair-bound semantics keep the mounted pair
      const rec = ledger.get(node.key);
      return hIsland(node.key, (slot) => { rec.mounts++; rec.slots.push(slot); slot.attrs.set('data-island', String(node.key)); }, () => { rec.unmounts++; });
    }
    return { ...node };
  }
  const tag = rng() < 0.1 ? pick(rng, TAGS) : node.tag;
  const attrs = { ...node.props.attrs };
  if (rng() < 0.5) attrs[pick(rng, ATTRS)] = pick(rng, VALS);
  if (rng() < 0.3) delete attrs[pick(rng, ATTRS)];
  const on = { ...node.props.on };
  if (rng() < 0.3) on[pick(rng, EVENTS)] = pick(rng, HANDLERS);
  if (rng() < 0.2) delete on[pick(rng, EVENTS)];
  let children = node.children.map((c) => mutateTree(rng, c, ledger));
  if (rng() < 0.4) children = shuffled(rng, children);
  if (children.length && rng() < 0.2) children.splice(Math.floor(rng() * children.length), 1);
  if (rng() < 0.3) children.splice(Math.floor(rng() * (children.length + 1)), 0, genElement(rng, 1, {}, ledger));
  return h(tag, { attrs, on, key: node.key }, children);
}

// ── the property gates (§22) ──────────────────────────────────────────────────────────────────

describe('F5 — reconciler property suite (seeded, bounded)', () => {
  test('patch ≡ fresh mount — 60 mutated pairs (keyed mutations, islands, svg subtrees)', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const rng = mulberry32(seed);
      const ledger = new Map();
      const t1 = genTree(rng, ledger);
      const t2 = mutateTree(rng, t1, ledger);
      const host = mountFresh(t1);
      patchInto(host, t2);
      // island-lifecycle invariant (kills missing-emission classes IN the property loop, not just
      // the directed tests): a live island (its tagged slot is in the tree) is mounted exactly
      // once more than unmounted; a dead one is fully balanced. Checked BEFORE the fresh
      // comparison mount below (which increments the same ledger).
      const liveKeys = new Set();
      (function walk(n) { const k = n.attrs.get('data-island'); if (k) liveKeys.add(k); for (const c of n.children) walk(c); })(host.root);
      for (const [key, rec] of ledger) {
        if (liveKeys.has(String(key))) assert.strictEqual(rec.mounts, rec.unmounts + 1, `seed ${seed}: live island '${key}' lifecycle drifted`);
        else assert.strictEqual(rec.mounts, rec.unmounts, `seed ${seed}: dead island '${key}' lifecycle drifted`);
      }
      const fresh = mountFresh(cloneTree(t2));
      assert.deepStrictEqual(snapshot(host.root), snapshot(fresh.root), `seed ${seed}: patched ≢ fresh`);
      // second-order: the returned shadow tree matches the host — re-diffing the SAME tree is 0 ops.
      const again = reconcile(host.mounted, cloneTree(t2));
      assert.strictEqual(again.ops.length, 0, `seed ${seed}: post-patch shadow tree drifted`);
    }
  });

  test('patch ≡ fresh mount — 40 independent pairs (replace-heavy paths)', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const ledger = new Map();
      const t1 = genTree(mulberry32(seed), ledger);
      const t2 = genTree(mulberry32(seed + 5000), ledger);
      const host = mountFresh(t1);
      patchInto(host, t2);
      const fresh = mountFresh(cloneTree(t2));
      assert.deepStrictEqual(snapshot(host.root), snapshot(fresh.root), `seed ${seed}: patched ≢ fresh`);
    }
  });

  test('zero-mutation idempotence — diff(T, clone(T)) emits ZERO ops (40 seeds)', () => {
    for (let seed = 100; seed < 140; seed++) {
      const ledger = new Map();
      const t = genTree(mulberry32(seed), ledger);
      const host = mountFresh(t);
      const before = snapshot(host.root);
      const ops = patchInto(host, cloneTree(t));
      assert.strictEqual(ops.length, 0, `seed ${seed}: identical tree emitted ${ops.length} ops`);
      assert.deepStrictEqual(snapshot(host.root), before, `seed ${seed}: host mutated`);
    }
  });
});

// ── directed gates ────────────────────────────────────────────────────────────────────────────

describe('F5 — keyed reorder (key-map + insertBefore; LIS rejected by design)', () => {
  test('permutation of keyed children → ONLY move ops; node handles preserved; attrs untouched', () => {
    const li = (k) => h('li', { key: k, attrs: { class: `c${k}` } }, `item${k}`);
    const host = mountFresh(h('ul', null, ['a', 'b', 'c', 'd', 'e'].map(li)));
    const ul = host.root.children[0];
    const handlesBefore = new Map(ul.children.map((c) => [c.attrs.get('class'), c]));
    const ops = patchInto(host, h('ul', null, ['d', 'a', 'e', 'c', 'b'].map(li)));
    assert.ok(ops.length > 0, 'a permutation emits ops');
    assert.ok(ops.every((o) => o.op === 'move'), `only moves, got: ${ops.map((o) => o.op)}`);
    assert.deepStrictEqual(ul.children.map((c) => c.text || c.children[0].text), ['itemd', 'itema', 'iteme', 'itemc', 'itemb']);
    for (const c of ul.children) {
      assert.strictEqual(handlesBefore.get(c.attrs.get('class')), c, 'reorder reuses the SAME node handle');
    }
  });

  test('reverse of N keyed children emits N−1 moves (the written non-LIS bound)', () => {
    const li = (k) => h('li', { key: k });
    const host = mountFresh(h('ul', null, [0, 1, 2, 3, 4, 5].map(li)));
    const ops = patchInto(host, h('ul', null, [5, 4, 3, 2, 1, 0].map(li)));
    assert.strictEqual(ops.filter((o) => o.op === 'move').length, 5);
    assert.strictEqual(ops.length, 5);
  });

  test('key 0 and key "" are distinct valid keys (presence is !== undefined, not truthiness)', () => {
    const host = mountFresh(h('ul', null, [h('li', { key: 0 }, 'zero'), h('li', { key: '' }, 'empty')]));
    const ops = patchInto(host, h('ul', null, [h('li', { key: '' }, 'empty'), h('li', { key: 0 }, 'zero')]));
    assert.ok(ops.every((o) => o.op === 'move'), 'both matched by key → pure reorder');
    const ul = host.root.children[0];
    assert.deepStrictEqual(ul.children.map((c) => c.children[0].text), ['empty', 'zero']);
  });

  test("key 0 (number) and key '0' (string) are DISTINCT siblings (SameValueZero map, no coercion)", () => {
    // guards a future Map→plain-object refactor: an object key would coerce 0 and '0' into ONE
    // property and either false-dup-throw or cross-patch the two entries.
    const host = mountFresh(h('ul', null, [h('li', { key: 0 }, 'num'), h('li', { key: '0' }, 'str')]));
    const [n0, s0] = host.root.children[0].children;
    const ops = patchInto(host, h('ul', null, [h('li', { key: '0' }, 'str'), h('li', { key: 0 }, 'num')]));
    assert.ok(ops.every((o) => o.op === 'move'), 'distinct keyed matches → pure reorder, no replace');
    assert.deepStrictEqual(host.root.children[0].children, [s0, n0], 'each entry kept ITS node handle');
    assert.throws(
      () => reconcile(null, h('ul', null, [h('li', { key: 0 }), h('li', { key: 0 })])),
      /duplicate sibling key '0'/,
      'two NUMBER zeros are a real duplicate',
    );
  });

  test('duplicate sibling keys THROW at diff time (uniqueness is LOAD-BEARING) — tree untouched', () => {
    // A silent "first wins" would forfeit idempotence AND island stability (two islands sharing
    // a key would churn mount/unmount on every stable re-render) — so normalize fails loud, on
    // mount and patch alike, before ANY op is emitted.
    const dup = h('ul', null, [h('li', { key: 'k' }, 'one'), h('li', { key: 'k' }, 'two')]);
    assert.throws(() => reconcile(null, dup), /duplicate sibling key 'k'/, 'mount path throws');
    const host = mountFresh(h('ul', null, [h('li', { key: 'k' }, 'one')]));
    const before = snapshot(host.root);
    assert.throws(() => reconcile(host.mounted, dup), /duplicate sibling key 'k'/, 'patch path throws');
    assert.deepStrictEqual(snapshot(host.root), before, 'nothing applied — the throw precedes all ops');
  });
});

describe('F5 — island leaves (identity = key; pair-bound lifecycle)', () => {
  test('reorder NEVER re-creates or re-mounts an island (same slot handle, move op only)', () => {
    const ledger = new Map();
    const isl = mkIsland('panel', ledger);
    const host = mountFresh(h('div', null, [h('span', { key: 'a' }), isl, h('span', { key: 'b' })]));
    const rec = ledger.get('panel');
    assert.strictEqual(rec.mounts, 1, 'mounted once on insert');
    const slotBefore = rec.slots[0];
    const ops = patchInto(host, h('div', null, [{ ...isl }, h('span', { key: 'b' }), h('span', { key: 'a' })]));
    assert.strictEqual(rec.mounts, 1, 'reorder does NOT re-mount');
    assert.strictEqual(rec.unmounts, 0, 'reorder does NOT unmount');
    assert.ok(!ops.some((o) => o.op === 'mount-island' || o.op === 'unmount-island'), 'no island lifecycle ops on reorder');
    assert.strictEqual(host.root.children[0].children[0], slotBefore, 'slot node MOVED, not re-created');
  });

  test('a surviving key with FRESH closures is a no-op (the pair is bound at mount time)', () => {
    const ledger = new Map();
    const host = mountFresh(h('div', null, [mkIsland('p', ledger)]));
    const unmountCalls = [];
    const fresh = hIsland('p', () => { throw new Error('must not re-mount'); }, () => unmountCalls.push('fresh'));
    assert.strictEqual(patchInto(host, h('div', null, [fresh])).length, 0, 'fn churn on a surviving key = zero ops');
    // ...and the REMOVE runs the MOUNT-TIME unmount, not the fresh one:
    patchInto(host, h('div', null, []));
    assert.strictEqual(ledger.get('p').unmounts, 1, 'mount-time unmount ran');
    assert.deepStrictEqual(unmountCalls, [], 'the later closure pair was never adopted');
  });

  test('key change = full island turnover (unmount old → remove → insert → mount new), in that op order', () => {
    const ledger = new Map();
    const host = mountFresh(h('div', null, [mkIsland('old', ledger)]));
    const ops = patchInto(host, h('div', null, [mkIsland('new', ledger)]));
    assert.deepStrictEqual(ops.map((o) => o.op), ['unmount-island', 'remove', 'insert', 'mount-island']);
    assert.strictEqual(ledger.get('old').unmounts, 1);
    assert.strictEqual(ledger.get('new').mounts, 1);
  });

  test('removing a subtree unmounts every island inside it BEFORE the detach', () => {
    const ledger = new Map();
    const order = [];
    const spy = (k) => { const isl = mkIsland(k, ledger); return hIsland(k, isl.mount, (s) => { order.push(k); isl.unmount(s); }); };
    const host = mountFresh(h('div', null, [h('section', null, [spy('one'), h('p', null, [spy('two')])])]));
    const ops = patchInto(host, h('div', null, []));
    assert.deepStrictEqual(order, ['one', 'two'], 'pre-order unmounts');
    const kinds = ops.map((o) => o.op);
    assert.deepStrictEqual(kinds, ['unmount-island', 'unmount-island', 'remove']);
  });
});

describe('F5 — repeatable slot entries keyed by persistent uid', () => {
  test('uid-keyed rows patch by IDENTITY across reorder + content change (the drawing-group case)', () => {
    const row = (uid, label) => h('div', { key: uid, attrs: { 'data-label': label } });
    const u1 = slotEntryUid('uid-1'), u2 = slotEntryUid('uid-2');
    const host = mountFresh(h('div', null, [row(u1, 'alpha'), row(u2, 'beta')]));
    const wrap = host.root.children[0];
    const [n1, n2] = wrap.children;
    // same CONTENT swapped between entries + reordered: uid keying must route each patch to its entry
    const ops = patchInto(host, h('div', null, [row(u2, 'alpha'), row(u1, 'beta')]));
    assert.strictEqual(wrap.children[0], n2, 'uid-2 node moved to front (identity kept)');
    assert.strictEqual(wrap.children[1], n1, 'uid-1 node kept (identity kept)');
    assert.strictEqual(n2.attrs.get('data-label'), 'alpha', 'uid-2 patched to its NEW content');
    assert.strictEqual(n1.attrs.get('data-label'), 'beta', 'uid-1 patched to its NEW content');
    assert.ok(ops.every((o) => o.op === 'move' || o.op === 'set-attr'), 'reorder+patch only — no churn');
  });
});

describe('F5 — text nodes, namespaces, props', () => {
  test('text patch reuses the node: ["a"]→["b"] is exactly one set-text (same id, same handle)', () => {
    const host = mountFresh(h('p', null, 'a'));
    const textNode = host.root.children[0].children[0];
    const ops = patchInto(host, h('p', null, 'b'));
    assert.strictEqual(ops.length, 1);
    assert.strictEqual(ops[0].op, 'set-text');
    assert.strictEqual(host.root.children[0].children[0], textNode, 'same text node handle');
    assert.strictEqual(textNode.text, 'b');
  });

  test('svg namespace per subtree; foreignObject flips its children back to html', () => {
    const host = mountFresh(
      h('div', null, h('svg', null, h('g', null), h('foreignObject', null, h('div', null)))),
    );
    const div = host.root.children[0];
    const svg = div.children[0];
    const [g, fo] = svg.children;
    assert.strictEqual(div.ns, 'html');
    assert.strictEqual(svg.ns, 'svg', '<svg> itself lives in the svg ns');
    assert.strictEqual(g.ns, 'svg');
    assert.strictEqual(fo.ns, 'svg', 'foreignObject is an svg element');
    assert.strictEqual(fo.children[0].ns, 'html', '…but its children are html again');
  });

  test('attr normalization: true→"", false/absent→dropped, number→string; patch toggles exactly', () => {
    const host = mountFresh(h('div', { attrs: { hidden: true, 'data-n': 5, gone: false } }));
    const el = host.root.children[0];
    assert.deepStrictEqual([...el.attrs.entries()].sort(), [['data-n', '5'], ['hidden', '']]);
    const ops = patchInto(host, h('div', { attrs: { 'data-n': 6, gone: true } }));
    assert.deepStrictEqual(ops.map((o) => o.op).sort(), ['remove-attr', 'set-attr', 'set-attr']);
    assert.deepStrictEqual([...el.attrs.entries()].sort(), [['data-n', '6'], ['gone', '']]);
  });

  test('delegated handlers diff by REFERENCE; set/change/remove emit exact handler ops', () => {
    const f1 = () => {}, f2 = () => {};
    const host = mountFresh(h('button', { on: { click: f1 } }));
    const btn = host.root.children[0];
    assert.strictEqual(btn.handlers.get('click'), f1);
    assert.strictEqual(patchInto(host, h('button', { on: { click: f1 } })).length, 0, 'same ref = no op');
    const ops = patchInto(host, h('button', { on: { focusin: f2 } }));
    assert.deepStrictEqual(ops.map((o) => o.op).sort(), ['remove-handler', 'set-handler']);
    assert.strictEqual(btn.handlers.get('focusin'), f2);
    assert.ok(!btn.handlers.has('click'));
  });

  test('unkeyed children align positionally among unkeyed; incompatible pair = replace', () => {
    const host = mountFresh(h('div', null, [h('span', null, 'x'), h('em', null, 'y')]));
    const ops = patchInto(host, h('div', null, [h('em', null, 'y'), h('span', null, 'x')]));
    // positional pairs: span↔em (replace) + em↔span (replace) — the documented strict rule
    assert.strictEqual(ops.filter((o) => o.op === 'remove').length, 2);
    assert.strictEqual(ops.filter((o) => o.op === 'insert').length, 2);
    const div = host.root.children[0];
    assert.deepStrictEqual(div.children.map((c) => c.tag), ['em', 'span']);
  });
});

describe('F5 — root lifecycle + op-script contract', () => {
  test('mount → patch → unmount round-trip at the host root', () => {
    const host = mountFresh(h('main', null, 'hello'));
    assert.strictEqual(host.root.children.length, 1);
    patchInto(host, h('main', null, 'bye'));
    assert.strictEqual(host.root.children[0].children[0].text, 'bye');
    const ops = patchInto(host, null);
    assert.deepStrictEqual(ops.map((o) => o.op), ['remove']);
    assert.strictEqual(host.root.children.length, 0);
    assert.strictEqual(host.mounted.root, null);
    // remount on the SAME threaded state — ids keep advancing, never collide
    patchInto(host, h('main', null, 'again'));
    assert.strictEqual(host.root.children[0].children[0].text, 'again');
  });

  test('root replace on tag or key change (identity break)', () => {
    const host = mountFresh(h('main', { key: 'a' }));
    const ops = patchInto(host, h('main', { key: 'b' }));
    assert.deepStrictEqual(ops.map((o) => o.op), ['remove', 'insert']);
    const ops2 = patchInto(host, h('section', { key: 'b' }));
    assert.deepStrictEqual(ops2.map((o) => o.op), ['remove', 'insert']);
  });

  test('op-script GOLDEN — a small transition pins the id-addressed op shapes', () => {
    const host = mountFresh(h('ul', null, [h('li', { key: 'a' }, 'A')]));
    // mount ids (pre-order): ul=0, li=1, text=2 — HOST_ID is the container
    const ops = reconcile(host.mounted, h('ul', null, [h('li', { key: 'b' }, 'B'), h('li', { key: 'a' }, 'A')]));
    assert.deepStrictEqual(ops.ops, [
      {
        op: 'insert', parentId: 0, beforeId: 1,
        node: {
          kind: 'element', id: 3, ns: 'html', tag: 'li', key: 'b', attrs: {}, on: {},
          children: [{ kind: 'text', id: 4, text: 'B' }],
        },
      },
    ]);
    assert.strictEqual(host.mounted.root.id, 0);
    assert.strictEqual(HOST_ID, -1);
  });

  test('a malformed script throws in apply (unknown id) instead of corrupting the tree', () => {
    const host = mountFresh(h('div', null));
    assert.throws(
      () => applyOps([{ op: 'move', id: 999, parentId: HOST_ID, beforeId: null }], host.adapter, host.state),
      /unknown node id 999/,
    );
  });

  test('validateTree — the isolation-boundary seam: no-throw on a valid tree, the diff dup-key law on a malformed one, ns-aware', () => {
    assert.doesNotThrow(() => validateTree(h('div', null, [h('span', { key: 'a' }), 'txt', hIsland('i', () => {}, () => {})])));
    assert.throws(
      () => validateTree(h('div', null, [h('i', { key: 'x' }), h('i', { key: 'x' })])),
      /duplicate sibling key 'x'/,
    );
    // it runs the SAME normalize the diff uses — ns resolution included (a deep svg dup throws too)
    assert.throws(
      () => validateTree(h('svg', null, h('g', null, [h('rect', { key: 'r' }), h('rect', { key: 'r' })]))),
      /duplicate sibling key 'r'/,
    );
  });
});
