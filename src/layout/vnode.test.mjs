// src/layout/vnode.test.mjs — F5 · the UiTree vnode contract: h()/hIsland() builders, the
// CLOSED delegated-event list (focusin/focusout — never focus/blur), key semantics (0 and ''
// are valid), and the SlotEntryUid brand threading.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { h, hIsland, isVElement, isVIsland, slotEntryUid, DELEGATED_EVENTS } from './vnode.ts';

describe('F5 — vnode builders', () => {
  test('h() builds an element; children flatten; null/undefined/false drop; strings stay text', () => {
    const el = h('div', { attrs: { class: 'a' } },
      'txt',
      null,
      undefined,
      false,
      [h('span', null), ['nested', h('b', null)]],
    );
    assert.strictEqual(el.kind, 'element');
    assert.strictEqual(el.tag, 'div');
    assert.deepStrictEqual(el.props.attrs, { class: 'a' });
    assert.strictEqual(el.children.length, 4, 'txt + span + nested + b (droppables gone)');
    assert.strictEqual(el.children[0], 'txt');
    assert.ok(isVElement(el.children[1]));
    assert.strictEqual(el.children[2], 'nested');
    assert.ok(isVElement(el.children[3]));
  });

  test('h() key rides props and is NOT forwarded into props (0 and "" are valid keys)', () => {
    const k0 = h('li', { key: 0 });
    const kEmpty = h('li', { key: '' });
    const unkeyed = h('li', null);
    assert.strictEqual(k0.key, 0);
    assert.strictEqual(kEmpty.key, '');
    assert.strictEqual(unkeyed.key, undefined);
    assert.ok(!('key' in k0.props), 'key stripped from props');
  });

  test('hIsland() builds a keyed island leaf; guards narrow', () => {
    const mount = () => {};
    const unmount = () => {};
    const isl = hIsland('side-panel', mount, unmount);
    assert.deepStrictEqual(isl, { kind: 'island', key: 'side-panel', mount, unmount });
    assert.ok(isVIsland(isl));
    assert.ok(!isVElement(isl));
    assert.ok(!isVIsland('text'));
    assert.ok(!isVElement('text'));
  });

  test('slotEntryUid brands a string usable as a vnode key (the repeatable-entry identity)', () => {
    const uid = slotEntryUid('entry-42');
    assert.strictEqual(uid, 'entry-42');
    const row = h('div', { key: uid });
    assert.strictEqual(row.key, 'entry-42');
  });
});

describe('F5 — the closed delegated-event list (§3)', () => {
  test('golden: the exact closed list — bubbling-safe focusin/focusout, NEVER focus/blur', () => {
    assert.deepStrictEqual([...DELEGATED_EVENTS], [
      'click', 'dblclick', 'contextmenu',
      'pointerdown', 'pointermove', 'pointerup', 'pointercancel',
      'wheel',
      'keydown', 'keyup',
      'input', 'change',
      'focusin', 'focusout',
    ]);
    assert.ok(Object.isFrozen(DELEGATED_EVENTS), 'closed = frozen');
    assert.ok(!DELEGATED_EVENTS.includes('focus'), 'focus does not bubble — banned');
    assert.ok(!DELEGATED_EVENTS.includes('blur'), 'blur does not bubble — banned');
  });
});
