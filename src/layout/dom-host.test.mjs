// src/layout/dom-host.test.mjs — T-B (palier 2b). MATRIX AT WRITE TIME (§1.3):
// PARITY {the same real chrome renders (tab bar, cell, float) applied through dom-host on a
// fake DOM deep-equal the reference-host shape} · DELEGATION {inner→outer bubbling order,
// cancelBubble stops the walk, unrouted nodes are transparent, one root listener per type
// (arm-once), dispose disarms all} · ASSERTIVE teeth parity {remove detached, removeAttribute
// absent, setText on non-text, removeHandler absent → throw} · KEYED reorder through the real
// reconciler on the fake DOM {node identities move, never recreated} · island slot {mount gets
// the div.lm-island slot node}.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createDomHost } from './dom-host.ts';
import { reconcile, applyOps, validateTree } from './reconciler.ts';
import { createReferenceHost, snapshot } from './reference-host.ts';
import { createApplyState } from './reconciler.ts';
import { renderTabBar, renderCell, renderFloat } from './chrome.ts';

// ── Minimal fake DOM (structural — cast once at the seam) ────────────────────────────────────

function mkEl(tagName, ns = 'html') {
  return {
    nodeType: 1, tagName, ns, attrs: new Map(), children: [], parentNode: null, nodeValue: null,
    listeners: new Map(),                                  // type -> [fn]
    insertBefore(node, before) {
      if (node === this) throw new Error('fake-dom: cannot insert into itself');
      if (before !== null && before.parentNode !== this) throw new Error('fake-dom: anchor not a child');
      if (node.parentNode !== null) {                      // attach-or-move (native semantics)
        const i = node.parentNode.children.indexOf(node);
        node.parentNode.children.splice(i, 1);
      }
      const at = before === null ? this.children.length : this.children.indexOf(before);
      this.children.splice(at, 0, node);
      node.parentNode = this;
      return node;
    },
    removeChild(node) {
      const i = this.children.indexOf(node);
      if (i === -1) throw new Error('fake-dom: removeChild of a non-child');
      this.children.splice(i, 1);
      node.parentNode = null;
      return node;
    },
    setAttribute(name, value) { this.attrs.set(name, String(value)); },
    hasAttribute(name) { return this.attrs.has(name); },
    removeAttribute(name) { this.attrs.delete(name); },
    addEventListener(type, fn) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); },
    removeEventListener(type, fn) {
      this.listeners.set(type, (this.listeners.get(type) ?? []).filter((f) => f !== fn));
    },
  };
}
const mkText = (text) => ({ nodeType: 3, nodeValue: text, parentNode: null });

const fakeDoc = {
  createElement: (tag) => mkEl(tag),
  createElementNS: (_ns, tag) => mkEl(tag, 'svg'),
  createTextNode: (text) => mkText(text),
};

function domHostHarness() {
  const root = mkEl('root');
  const host = createDomHost(root, fakeDoc);
  return { root, host };
}

// Normalize both hosts to one comparable shape {tag, attrs, text, children}.
const normFake = (n) => (n.nodeType === 3
  ? { tag: '', attrs: {}, text: n.nodeValue, children: [] }
  : {
    tag: n.tagName, attrs: Object.fromEntries([...n.attrs.entries()].sort()), text: '',
    children: n.children.map(normFake),
  });
const normRef = (s) => (s.kind === 'text'
  ? { tag: '', attrs: {}, text: s.text, children: [] }
  : {
    tag: s.kind === 'island-slot' ? 'div' : s.tag,
    attrs: s.kind === 'island-slot' ? { class: 'lm-island' } : s.attrs,
    text: '',
    children: s.children.map(normRef),
  });

const TITLES = { 'p:a': 'Alpha', 'p:b': 'Beta' };
const titleOf = (id) => TITLES[id] ?? id;
const noop = () => {};
const seams = { onSelect: () => noop, onClose: () => noop };

// ── Parity with the reference host ───────────────────────────────────────────────────────────

describe('dom-host — parity with reference-host on real chrome renders', () => {
  const RENDERS = [
    ['tab bar', () => renderTabBar({ cellId: 'c', group: { members: ['p:a', 'p:b'], active: 'p:a' }, titleOf, focusedPane: 'p:b', ...seams })],
    ['mono cell (header + island)', () => renderCell({
      cellId: 'c', rect: { x: 0, y: 0, w: 400, h: 300 }, group: { members: ['p:a'], active: 'p:a' },
      titleOf, focusedPane: null, ...seams, mountContent: noop, unmountContent: noop,
    })],
    ['float (header + island + 8 handles)', () => renderFloat({
      paneId: 'p:f', rect: { x: 50, y: 60, w: 200, h: 120 }, z: 3, focused: true,
      titleOf, onClose: seams.onClose, mountContent: noop, unmountContent: noop,
    })],
  ];

  for (const [name, render] of RENDERS) {
    test(`${name}: dom-host tree ≡ reference-host tree`, () => {
      const vnode = render();
      validateTree(vnode);
      const ref = createReferenceHost();
      const refState = createApplyState(ref.root);
      const r1 = reconcile(null, vnode);
      applyOps(r1.ops, ref.adapter, refState);

      const { root, host } = domHostHarness();
      const r2 = reconcile(null, vnode);
      applyOps(r2.ops, host.adapter, host.applyState);

      assert.deepStrictEqual(root.children.map(normFake), snapshot(ref.root).children.map(normRef));
    });
  }
});

// ── Delegation ────────────────────────────────────────────────────────────────────────────────

describe('dom-host — root delegation', () => {
  const mountBar = (onSelect, onClose) => {
    const { root, host } = domHostHarness();
    const bar = renderTabBar({
      cellId: 'c', group: { members: ['p:a', 'p:b'], active: 'p:a' }, titleOf, focusedPane: null,
      onSelect, onClose,
    });
    const r = reconcile(null, bar);
    applyOps(r.ops, host.adapter, host.applyState);
    const tabA = root.children[0].children[0];
    const closeA = tabA.children[1];
    return { root, host, tabA, closeA };
  };

  test('bubbling is inner→outer; every routed handler on the path runs', () => {
    const calls = [];
    const { host, closeA } = mountBar((id) => () => calls.push(`select:${id}`), (id) => () => calls.push(`close:${id}`));
    host.dispatch('click', { target: closeA });
    assert.deepStrictEqual(calls, ['close:p:a', 'select:p:a'], 'native semantics: close (inner) then select (outer)');
  });

  test('cancelBubble (stopPropagation) stops the walk — the composer intent pattern', () => {
    const calls = [];
    const { host, closeA } = mountBar(
      (id) => () => calls.push(`select:${id}`),
      (id) => (ev) => { ev.cancelBubble = true; calls.push(`close:${id}`); },
    );
    host.dispatch('click', { target: closeA });
    assert.deepStrictEqual(calls, ['close:p:a'], 'the outer select never fires');
  });

  test('unrouted targets are transparent; dispatch beyond the root never escapes', () => {
    const calls = [];
    const { root, host, tabA } = mountBar((id) => () => calls.push(id), () => noop);
    host.dispatch('click', { target: root });                 // root itself: no route → no call
    assert.deepStrictEqual(calls, []);
    host.dispatch('click', { target: tabA.children[0] });     // the title span → bubbles to the tab
    assert.deepStrictEqual(calls, ['p:a']);
  });

  test('arm-once: N handlers of one type = ONE root listener; dispose disarms them all', () => {
    const { root, host } = domHostHarness();
    const el1 = mkEl('div'); const el2 = mkEl('div');
    host.adapter.setHandler(el1, 'click', noop);
    host.adapter.setHandler(el2, 'click', noop);
    host.adapter.setHandler(el1, 'pointerdown', noop);
    assert.strictEqual((root.listeners.get('click') ?? []).length, 1, 'one delegated click listener');
    assert.strictEqual((root.listeners.get('pointerdown') ?? []).length, 1);
    host.dispose();
    assert.strictEqual((root.listeners.get('click') ?? []).length, 0, 'disposed');
    assert.strictEqual((root.listeners.get('pointerdown') ?? []).length, 0);
  });
});

// ── Assertive teeth (parity with reference-host) ─────────────────────────────────────────────

describe('dom-host — assertive teeth', () => {
  test('remove detached / removeAttribute absent / setText on non-text / removeHandler absent all THROW', () => {
    const { host } = domHostHarness();
    const el = mkEl('div');
    assert.throws(() => host.adapter.remove(el), /detached/);
    assert.throws(() => host.adapter.removeAttribute(el, 'nope'), /absent attr/);
    assert.throws(() => host.adapter.setText(el, 'x'), /non-text/);
    assert.throws(() => host.adapter.removeHandler(el, 'click'), /absent handler/);
  });
});

// ── Keyed reorder through the real reconciler on the fake DOM ────────────────────────────────

describe('dom-host — keyed identity', () => {
  test('tab reorder MOVES fake nodes (same object identity), zero inserts', () => {
    const { root, host } = domHostHarness();
    const BAR = (members) => renderTabBar({ cellId: 'c', group: { members, active: members[0] }, titleOf, focusedPane: null, ...seams });
    let mounted = null;
    const r1 = reconcile(null, BAR(['p:a', 'p:b']));
    applyOps(r1.ops, host.adapter, host.applyState);
    mounted = r1.mounted;
    const tabsOf = () => new Map(root.children[0].children.map((n) => [n.attrs.get('data-pane'), n]));
    const before = tabsOf();
    const r2 = reconcile(mounted, BAR(['p:b', 'p:a']));
    assert.ok(!r2.ops.some((o) => o.op === 'insert'), 'reorder is moves, not inserts');
    applyOps(r2.ops, host.adapter, host.applyState);
    const after = tabsOf();
    for (const [pane, node] of before) assert.strictEqual(after.get(pane), node, `${pane} moved, not recreated`);
    assert.deepStrictEqual([...root.children[0].children].map((n) => n.attrs.get('data-pane')), ['p:b', 'p:a']);
  });

  test('island mount receives THE div.lm-island slot node', () => {
    const { host } = domHostHarness();
    let got = null;
    const cell = renderCell({
      cellId: 'c', rect: { x: 0, y: 0, w: 100, h: 100 }, group: { members: ['p:a'], active: 'p:a' },
      titleOf, focusedPane: null, ...seams,
      mountContent: (slot) => { got = slot; }, unmountContent: noop,
    });
    const r = reconcile(null, cell);
    applyOps(r.ops, host.adapter, host.applyState);
    assert.ok(got !== null, 'mount called');
    assert.strictEqual(got.attrs.get('class'), 'lm-island', 'the slot is the adapter-minted island div');
  });
});
