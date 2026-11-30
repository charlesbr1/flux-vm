// src/layout/slots.test.mjs — F5 · the slot-API gate: the versioned region SSOT · capability
// gating at mount (default-deny diagnostic) · contribute/revoke idempotence · deterministic
// ordering · when:-predicate visibility · per-contribution ERROR ISOLATION (the zone-host
// contract: an entry's failure yields a pane-local error card, neighbours + layout intact,
// recovery on the next pass) · I-LM3 zero-cost-if-empty · uid-keyed identity through the WS-2
// diff (handles preserved across re-render/reorder). The ambient bus's own gate lives in
// context-bus.test.mjs (wave-1 split); here it only feeds frozen snapshots to the registry.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import {
  createSlotRegistry,
  SLOT_CONTRACT_VERSION, STATIC_SLOT_IDS, CONTRIBUTION_KINDS, isSlotId,
} from './slots.ts';
import { createContextBus } from './context-bus.ts';
import { h } from './vnode.ts';
import { applyOps, createApplyState } from './reconciler.ts';
import { createReferenceHost, snapshot } from './reference-host.ts';

const allowAll = { can: () => true };
const mkRegistry = (opts = allowAll) => createSlotRegistry(opts);
const CTX = Object.freeze({});

// mount/patch one slot on a reference host through the registry's renderSlot driver
function mkSlotHost(registry, slotId) {
  const { root, adapter } = createReferenceHost();
  const state = createApplyState(root);
  let mounted = null;
  return {
    root,
    render(ctx) {
      const r = registry.renderSlot(slotId, ctx, mounted);
      applyOps(r.ops, adapter, state);
      mounted = r.mounted;
      return r.ops;
    },
  };
}

describe('F5 — the versioned region registry (SSOT)', () => {
  test('golden: the §4 named-region set, frozen, contract v1', () => {
    assert.strictEqual(SLOT_CONTRACT_VERSION, 1);
    assert.deepStrictEqual([...STATIC_SLOT_IDS], [
      'chart.main',
      'chart.overlay.top', 'chart.overlay.bottom', 'chart.overlay.left', 'chart.overlay.right',
      'pane.below',
      'left.rail', 'right.panel',
      'toolbar.primary', 'toolbar.secondary',
      'status.left', 'status.right',
      'overlay', 'modal',
    ]);
    assert.ok(Object.isFrozen(STATIC_SLOT_IDS));
    assert.deepStrictEqual([...CONTRIBUTION_KINDS], ['panes', 'panels', 'controls', 'menus', 'tools', 'statusItems', 'commands']);
  });

  test('isSlotId: statics + the open menu.* family; junk and the empty menu name refuse', () => {
    assert.ok(isSlotId('chart.main'));
    assert.ok(isSlotId('menu.file'));
    assert.ok(isSlotId('menu.view.zoom'));
    assert.ok(!isSlotId('menu.'), 'an empty menu name is not a slot');
    assert.ok(!isSlotId('bogus.slot'));
    assert.ok(!isSlotId(''));
  });

  test('contribute to an unknown region throws a diagnostic naming the contract version', () => {
    const reg = mkRegistry();
    assert.throws(
      () => reg.contribute('bogus.slot', { kind: 'panels', render: () => null }),
      new RegExp(`unknown slot 'bogus\\.slot' \\(contract v${SLOT_CONTRACT_VERSION}\\)`),
    );
  });
});

describe('F5 — capability gating at mount (§4 item 7, default-deny)', () => {
  test('denied capability → contribute throws the diagnostic naming ui:contribute:<kind>', () => {
    const asked = [];
    const reg = mkRegistry({ can: (c) => { asked.push(c); return false; } });
    assert.throws(
      () => reg.contribute('left.rail', { kind: 'tools', render: () => null }),
      /capability 'ui:contribute:tools' denied for slot 'left\.rail'/,
    );
    assert.deepStrictEqual(asked, ['ui:contribute:tools'], 'the gate receives exactly the kind-derived capability');
    assert.deepStrictEqual(reg.contributions('left.rail'), [], 'nothing registered on denial');
  });

  test('granted capability → registered; the gate is consulted per contribute', () => {
    const asked = [];
    const reg = mkRegistry({ can: (c) => { asked.push(c); return true; } });
    reg.contribute('status.left', { kind: 'statusItems', render: () => h('span', null, 'ok') });
    reg.contribute('menu.file', { kind: 'menus', render: () => null });
    assert.deepStrictEqual(asked, ['ui:contribute:statusItems', 'ui:contribute:menus']);
  });
});

describe('F5 — contribute / revoke (idempotent, revocable)', () => {
  test('handle shape + dispose() ≡ revoke(); double-revoke is a no-op', () => {
    const reg = mkRegistry();
    const handle = reg.contribute('right.panel', { kind: 'panels', render: () => h('div', null, 'p') });
    assert.strictEqual(handle.slotId, 'right.panel');
    assert.strictEqual(typeof handle.uid, 'string');
    assert.strictEqual(reg.contributions('right.panel').length, 1);
    handle.dispose();
    assert.strictEqual(reg.contributions('right.panel').length, 0);
    assert.doesNotThrow(() => { reg.revoke(handle); handle.dispose(); }, 'idempotent');
    assert.strictEqual(reg.slotTree('right.panel', CTX), null, 'revoked ⇒ empty slot');
  });

  test('deterministic ordering: order asc; equal orders keep insertion seniority (spec-stable sort over an insertion-ordered list)', () => {
    const reg = mkRegistry();
    const label = (t) => ({ kind: 'controls', render: () => h('span', null, t) });
    reg.contribute('toolbar.primary', { ...label('c'), order: 5 });
    reg.contribute('toolbar.primary', label('a'));            // order 0, senior among the 0s
    reg.contribute('toolbar.primary', { ...label('b'), order: 0 });  // order 0, junior — after 'a'
    const tree = reg.slotTree('toolbar.primary', CTX);
    const texts = tree.children.map((c) => c.children[0].children[0]);
    assert.deepStrictEqual(texts, ['a', 'b', 'c']);
    assert.deepStrictEqual(reg.contributions('toolbar.primary').map((r) => r.order), [0, 0, 5]);
  });
});

describe('F5 — when: visibility + slot-tree composition', () => {
  test('when(ctx) gates an entry per pass; render receives the SAME snapshot', () => {
    const reg = mkRegistry();
    const seen = [];
    reg.contribute('status.right', {
      kind: 'statusItems',
      when: (ctx) => ctx.visibility === true,
      render: (ctx) => { seen.push(ctx); return h('span', null, String(ctx.asset)); },
    });
    const hidden = Object.freeze({ visibility: false, asset: 'btc' });
    assert.strictEqual(reg.slotTree('status.right', hidden), null, 'hidden ⇒ empty slot');
    const shown = Object.freeze({ visibility: true, asset: 'btc' });
    const tree = reg.slotTree('status.right', shown);
    assert.ok(tree, 'visible ⇒ rendered');
    assert.strictEqual(seen[0], shown, 'render consumed the exact snapshot');
  });

  test('the slot tree shape: lm-slot container > uid-keyed lm-contribution wrappers', () => {
    const reg = mkRegistry();
    const handle = reg.contribute('pane.below', { kind: 'panes', render: () => h('em', null, 'x') });
    const tree = reg.slotTree('pane.below', CTX);
    assert.strictEqual(tree.props.attrs['data-slot'], 'pane.below');
    assert.strictEqual(tree.children.length, 1);
    const wrap = tree.children[0];
    assert.strictEqual(wrap.key, handle.uid, 'the wrapper is keyed by the contribution uid');
    assert.strictEqual(wrap.props.attrs['data-kind'], 'panes');
    assert.strictEqual(wrap.children[0].tag, 'em');
  });
});

describe('F5 — per-contribution error isolation (the zone-host contract)', () => {
  test('a throwing render yields a pane-local error card; NEIGHBOURS render intact', () => {
    const reg = mkRegistry();
    reg.contribute('left.rail', { kind: 'tools', render: () => h('b', null, 'first') });
    reg.contribute('left.rail', { kind: 'tools', render: () => { throw new Error('boom'); } });
    reg.contribute('left.rail', { kind: 'tools', render: () => h('b', null, 'third') });
    const tree = reg.slotTree('left.rail', CTX);
    assert.strictEqual(tree.children.length, 3, 'the failing entry does not evict itself');
    const card = tree.children[1];
    assert.strictEqual(card.props.attrs.class, 'lm-error-card');
    assert.strictEqual(card.props.attrs.role, 'alert');
    assert.deepStrictEqual(card.children, ['contribution failed: boom'], 'message only — never a stack');
    assert.strictEqual(tree.children[0].children[0].children[0], 'first');
    assert.strictEqual(tree.children[2].children[0].children[0], 'third');
  });

  test('a throwing when: is isolated the same way (diagnostic beats a silent hide)', () => {
    const reg = mkRegistry();
    reg.contribute('overlay', { kind: 'panels', when: () => { throw new Error('bad when'); }, render: () => h('div', null) });
    const tree = reg.slotTree('overlay', CTX);
    assert.strictEqual(tree.children[0].props.attrs.class, 'lm-error-card');
    assert.match(tree.children[0].children[0], /bad when/);
  });

  test('STRUCTURAL errors are isolated too — a malformed subtree (dup keys) never blanks the slot', () => {
    // The reconciler fails loud on duplicate sibling keys; without per-entry validation that
    // throw would escape to the outer reconcile and take the WHOLE slot down with it.
    const reg = mkRegistry();
    reg.contribute('left.rail', { kind: 'tools', render: () => h('b', null, 'good-neighbour') });
    reg.contribute('left.rail', {
      kind: 'tools',
      render: () => h('ul', null, [h('li', { key: 'x' }), h('li', { key: 'x' })]),   // author bug
    });
    const host = mkSlotHost(reg, 'left.rail');
    assert.doesNotThrow(() => host.render(CTX), 'renderSlot survives the malformed entry');
    const slot = snapshot(host.root).children[0];
    assert.strictEqual(slot.children.length, 2);
    assert.strictEqual(slot.children[0].children[0].tag, 'b', 'the neighbour mounted');
    assert.strictEqual(slot.children[1].attrs.class, 'lm-error-card', 'the offender became ITS error card');
    assert.match(slot.children[1].children[0].text, /duplicate sibling key 'x'/);
  });

  test('recovery: the card is REPLACED by content on the next pass (diffed, same uid key)', () => {
    const reg = mkRegistry();
    let fail = true;
    reg.contribute('modal', { kind: 'panels', render: () => { if (fail) throw new Error('flaky'); return h('p', null, 'recovered'); } });
    const host = mkSlotHost(reg, 'modal');
    host.render(CTX);
    assert.strictEqual(snapshot(host.root).children[0].children[0].attrs.class, 'lm-error-card');
    fail = false;
    host.render(CTX);
    const slot = snapshot(host.root).children[0];
    assert.strictEqual(slot.children[0].children[0].tag, 'p');
    assert.deepStrictEqual(slot.children[0].children[0].children[0].text, 'recovered');
  });
});

describe('F5 — I-LM3: zero cost if empty', () => {
  test('no contributions ⇒ slotTree null ⇒ renderSlot mounts NOTHING and emits 0 ops', () => {
    const reg = mkRegistry();
    const host = mkSlotHost(reg, 'chart.overlay.top');
    const ops = host.render(CTX);
    assert.deepStrictEqual(ops, [], 'empty slot: zero ops');
    assert.strictEqual(host.root.children.length, 0, 'empty slot: zero DOM');
  });

  test('contribute → revoke returns the slot to zero DOM (full teardown through the diff)', () => {
    const reg = mkRegistry();
    const host = mkSlotHost(reg, 'chart.overlay.bottom');
    const handle = reg.contribute('chart.overlay.bottom', { kind: 'controls', render: () => h('nav', null, 'w') });
    host.render(CTX);
    assert.strictEqual(host.root.children.length, 1);
    handle.dispose();
    host.render(CTX);
    assert.strictEqual(host.root.children.length, 0, 'revocation reaches the DOM as a full teardown');
  });
});

describe('F5 — uid-keyed identity through the WS-2 diff', () => {
  test('re-render with changed content PATCHES the same nodes (handles preserved)', () => {
    const reg = mkRegistry();
    const bus = createContextBus({ label: 'v1' });
    reg.contribute('right.panel', { kind: 'panels', render: (ctx) => h('div', { attrs: { 'data-v': String(ctx.label) } }, 'stable') });
    const host = mkSlotHost(reg, 'right.panel');
    host.render(bus.snapshot());
    const before = host.root.children[0].children[0];
    bus.set('label', 'v2');
    const ops = host.render(bus.snapshot());
    assert.strictEqual(host.root.children[0].children[0], before, 'wrapper node identity preserved (uid key)');
    assert.ok(ops.every((o) => o.op === 'set-attr'), `only attr patches, got ${ops.map((o) => o.op)}`);
  });

  test('order flip MOVES the uid-keyed wrappers (never re-creates them)', () => {
    const reg = mkRegistry();
    let flip = false;
    reg.contribute('toolbar.secondary', { get order() { return flip ? 2 : 1; }, kind: 'controls', render: () => h('i', null, 'one') });
    reg.contribute('toolbar.secondary', { get order() { return flip ? 1 : 2; }, kind: 'controls', render: () => h('i', null, 'two') });
    const host = mkSlotHost(reg, 'toolbar.secondary');
    host.render(CTX);
    const [a, b] = host.root.children[0].children;
    flip = true;
    const ops = host.render(CTX);
    assert.ok(ops.some((o) => o.op === 'move'), 'reorder is a move');
    assert.ok(!ops.some((o) => o.op === 'insert' || o.op === 'remove'), 'no churn');
    assert.deepStrictEqual(host.root.children[0].children, [b, a], 'same handles, swapped');
  });
});

describe('F5 — frozen context × registry isolation', () => {
  test('published values are DEEPLY frozen — a contribution cannot leak a nested mutation to its neighbour or the bus', () => {
    const bus = createContextBus({ 'app.cellCfg': { rect: { w: 100 }, id: 'c1' } });
    const cell = bus.get('app.cellCfg');
    assert.ok(Object.isFrozen(cell) && Object.isFrozen(cell.rect), 'publish transfers ownership — deep-frozen');
    const reg = mkRegistry();
    const seen = [];
    reg.contribute('overlay', {
      kind: 'panels',
      order: 1,
      render: (ctx) => { ctx['app.cellCfg'].rect.w = 999; return h('div', null); },   // hostile/buggy mutation
    });
    reg.contribute('overlay', {
      kind: 'panels',
      order: 2,
      render: (ctx) => { seen.push(ctx['app.cellCfg'].rect.w); return h('div', null); },
    });
    const tree = reg.slotTree('overlay', bus.snapshot());
    assert.strictEqual(tree.children[0].props.attrs.class, 'lm-error-card', 'the mutation THROWS (strict mode on frozen) → isolated');
    assert.deepStrictEqual(seen, [100], 'the neighbour saw the pristine value — render order cannot matter');
    assert.strictEqual(bus.get('app.cellCfg').rect.w, 100, 'the live bus value is uncorrupted');
  });

  test('two registries are fully independent', () => {
    const a = mkRegistry(), b = mkRegistry();
    a.contribute('overlay', { kind: 'panels', render: () => h('div', null) });
    assert.strictEqual(b.slotTree('overlay', CTX), null);
  });
});
