// src/layout/chrome.test.mjs — W6 (spec §12, §10.1, §3 reconciler de-risk). MATRIX AT WRITE
// TIME (§1.3): renderTabBar {≤1 member → null, 2+, active×focused classes, keys=paneIds,
// close handlers} · renderCompass {5 zone kinds × fits/rejected, missing-rect null,
// determinism} · island {mounts once, survives re-renders, unmounts on removal} · KEYED
// REORDER through the real reconciler on the reference host (tabs MOVE, never recreated) ·
// validateTree on every render · end-to-end cell chrome cycle.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { renderTabBar, renderCompass, renderCell, renderGutters, renderFloat, grownGutterRect, GUTTER_HIT_PAD } from './chrome.ts';
import { reconcile, applyOps, createApplyState, validateTree } from './reconciler.ts';
import { createReferenceHost } from './reference-host.ts';

// ── Harness ───────────────────────────────────────────────────────────────────────────────────

const TITLES = { 'p:a': 'Alpha', 'p:b': 'Beta', 'p:c': 'Gamma', 'p:f': 'Floaty' };
const titleOf = (id) => TITLES[id] ?? id;
const noop = () => {};
const seams = { onSelect: () => noop, onClose: () => noop };

const BAR = (members, active, focused = null) =>
  renderTabBar({ cellId: 'cell:x', group: { members, active }, titleOf, focusedPane: focused, ...seams });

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

// ── Tab bar matrix ────────────────────────────────────────────────────────────────────────────

describe('chrome — renderTabBar (§10.1)', () => {
  test('a group of 1 renders NO bar; 2+ renders one tab per member, keyed by paneId', () => {
    assert.strictEqual(BAR(['p:a'], 'p:a'), null, 'single member = no bar');
    const bar = BAR(['p:a', 'p:b', 'p:c'], 'p:b');
    validateTree(bar);
    assert.strictEqual(bar.children.length, 3);
    assert.deepStrictEqual(bar.children.map((t) => t.key), ['p:a', 'p:b', 'p:c'], 'keys are paneIds');
  });

  test('active × focused classes are per-tab and independent', () => {
    const bar = BAR(['p:a', 'p:b'], 'p:a', 'p:b');
    const cls = bar.children.map((t) => t.props.attrs.class);
    assert.strictEqual(cls[0], 'lm-tab active', 'active from group.active');
    assert.strictEqual(cls[1], 'lm-tab focused', 'focused from focusedPane');
  });

  test('every tab is a KBD target — tabindex/aria/data-pane/touch-action (the Ctrl+Enter tab route must be REACHABLE, seal p4)', () => {
    const bar = BAR(['p:a', 'p:b'], 'p:a');
    for (const tab of bar.children) {
      assert.strictEqual(tab.props.attrs.tabindex, '0', 'focusable — the adapter resolves ev.target of the FOCUSED tab');
      assert.strictEqual(tab.props.attrs['data-pane'], tab.key, 'hitTargetOf pairing');
      assert.strictEqual(tab.props.attrs['aria-label'], titleOf(tab.key));
      assert.strictEqual(tab.props.attrs.style, 'touch-action:none');
    }
  });

  test('rider #1 — each tab carries its member\'s OWN link chip when linkChipOf provides one; null = byte-identical tab', () => {
    const chips = { 'p:a': { group: 'g3', onCycle: () => null }, 'p:b': null };
    const bar = renderTabBar({
      cellId: 'cell:x', group: { members: ['p:a', 'p:b'], active: 'p:a' }, titleOf, focusedPane: null,
      onSelect: () => () => null, onClose: () => () => null,
      linkChipOf: (id) => chips[id],
    });
    const [ta, tb] = bar.children;
    assert.strictEqual(ta.children.length, 3, 'chip + title + close (headerOf order: chip FIRST)');
    assert.strictEqual(ta.children[0].tag, 'button');
    assert.ok(ta.children[0].props.attrs.class.includes('lm-link-chip--g3'), 'the member\'s OWN group hue');
    assert.strictEqual(typeof ta.children[0].props.on.click, 'function', 'cycle handler wired');
    assert.strictEqual(tb.children.length, 2, 'null chip = byte-identical tab (title + close)');
  });

  test('titles come from records (fallback = paneId) and every tab has a close button', () => {
    const bar = BAR(['p:a', 'p:ghost'], 'p:a');
    const titles = bar.children.map((t) => t.children[0].children[0]);
    assert.deepStrictEqual(titles, ['Alpha', 'p:ghost']);
    for (const tab of bar.children) {
      const btn = tab.children[1];
      assert.strictEqual(btn.tag, 'button');
      assert.strictEqual(typeof btn.props.on.click, 'function', 'close handler wired');
    }
  });

  test('intent seams receive the right paneId (closures minted per tab)', () => {
    const calls = [];
    const bar = renderTabBar({
      cellId: 'cell:x', group: { members: ['p:a', 'p:b'], active: 'p:a' }, titleOf, focusedPane: null,
      onSelect: (id) => () => calls.push(`select:${id}`),
      onClose: (id) => () => calls.push(`close:${id}`),
    });
    bar.children[1].props.on.click();
    bar.children[0].children[1].props.on.click();
    assert.deepStrictEqual(calls, ['select:p:b', 'close:p:a']);
  });
});

// ── Compass matrix ────────────────────────────────────────────────────────────────────────────

describe('chrome — renderCompass (§12, 5 kinds × fits)', () => {
  const CELL = { x: 100, y: 50, w: 400, h: 300 };
  const BASE = { containerCss: { w: 800, h: 600 }, cellRect: CELL, gutterRect: { x: 396, y: 0, w: 8, h: 600 } };

  test('cell zones: the diamond has 5 keyed sectors; exactly the hot one is active', () => {
    for (const [zone, hot] of [
      [{ kind: 'tab', cellId: 'c' }, 'tab'],
      [{ kind: 'split', cellId: 'c', edge: 'n' }, 'n'],
      [{ kind: 'split', cellId: 'c', edge: 'w' }, 'w'],
    ]) {
      const v = renderCompass({ ...BASE, zone, fits: true });
      validateTree(v);
      assert.strictEqual(v.children.length, 5, 'five sectors');
      const activeKeys = v.children.filter((s) => s.props.attrs.class.includes('active')).map((s) => s.key);
      assert.deepStrictEqual(activeKeys, [hot], `only ${hot} is hot`);
      assert.ok(!v.children.find((s) => s.key === hot).props.attrs.class.includes('rejected'),
        'REVIEW LOCK (P3): fits=true is NEVER greyed (an always-rejected gate blocks all docking)');
      assert.strictEqual(v.props.attrs.style, 'position:absolute;left:100px;top:50px;width:400px;height:300px', 'exact settled cell rect');
    }
  });

  test('ghost gate: fits=false marks the hot sector rejected (§10.1 greying) — every kind', () => {
    const cellV = renderCompass({ ...BASE, zone: { kind: 'split', cellId: 'c', edge: 'e' }, fits: false });
    const hot = cellV.children.find((s) => s.key === 'e');
    assert.ok(hot.props.attrs.class.includes('rejected'), 'cell sector greyed');
    const seamV = renderCompass({ ...BASE, zone: { kind: 'gutter', branchPath: [], seam: 0 }, fits: false });
    assert.ok(seamV.props.attrs.class.includes('rejected'), 'seam greyed');
    const edgeV = renderCompass({ ...BASE, zone: { kind: 'container-edge', edge: 'n' }, fits: false });
    assert.ok(edgeV.props.attrs.class.includes('rejected'), 'edge band greyed');
  });

  test('gutter zone renders the seam bar on the grab band, tagged with its identity', () => {
    const v = renderCompass({ ...BASE, zone: { kind: 'gutter', branchPath: [1], seam: 2 }, fits: true });
    validateTree(v);
    assert.strictEqual(v.props.attrs['data-seam'], '1@2');
    const deep = renderCompass({ ...BASE, zone: { kind: 'gutter', branchPath: [1, 0], seam: 2 }, fits: true });
    assert.strictEqual(deep.props.attrs['data-seam'], '1/0@2', 'deep path: separator + order locked (matches the controller)');
    assert.ok(!v.props.attrs.class.includes('rejected'), 'fits=true seam is not greyed');
    assert.strictEqual(v.props.attrs.style, 'position:absolute;left:396px;top:0px;width:8px;height:600px', 'exact seam rect');
  });

  test('container-edge bands: EXACT full rects on all 4 edges (anchor AND extent)', () => {
    // REVIEW LOCK (P4): exact style strings — a w↔h transposition or zeroed extent shipped
    // the §12 full-height dock affordance as an invisible/rotated bar with a green suite.
    const RECTS = {
      w: 'position:absolute;left:0px;top:0px;width:12px;height:600px',
      e: 'position:absolute;left:788px;top:0px;width:12px;height:600px',
      n: 'position:absolute;left:0px;top:0px;width:800px;height:12px',
      s: 'position:absolute;left:0px;top:588px;width:800px;height:12px',
    };
    for (const edge of ['w', 'e', 'n', 's']) {
      const v = renderCompass({ ...BASE, zone: { kind: 'container-edge', edge }, fits: true });
      assert.strictEqual(v.props.attrs['data-edge'], edge);
      assert.ok(!v.props.attrs.class.includes('rejected'), 'fits=true band is not greyed');
      assert.strictEqual(v.props.attrs.style, RECTS[edge], `${edge}: exact rect`);
    }
  });

  test('none → null; missing rects → null (never a mispositioned overlay); deterministic', () => {
    assert.strictEqual(renderCompass({ ...BASE, zone: { kind: 'none' }, fits: true }), null);
    assert.strictEqual(renderCompass({ containerCss: BASE.containerCss, zone: { kind: 'tab', cellId: 'c' }, fits: true }), null);
    assert.strictEqual(renderCompass({ containerCss: BASE.containerCss, zone: { kind: 'gutter', branchPath: [], seam: 0 }, fits: true }), null);
    const a = renderCompass({ ...BASE, zone: { kind: 'split', cellId: 'c', edge: 's' }, fits: true });
    const b = renderCompass({ ...BASE, zone: { kind: 'split', cellId: 'c', edge: 's' }, fits: true });
    assert.deepStrictEqual(a, b, 'pure: same props ⇒ deepEqual vnode');
  });
});

// ── The §3 de-risk: keyed reorder + islands through the REAL reconciler ──────────────────────

describe('chrome — reconciler de-risk (keyed moves + island identity)', () => {
  test('tab reorder MOVES nodes — node identity follows the key, zero inserts (§3)', () => {
    const host = mountFresh(BAR(['p:a', 'p:b', 'p:c'], 'p:a'));
    // Capture the LIVE node objects by their data-pane BEFORE the reorder.
    const tabsOf = () => new Map(host.root.children[0].children.map((n) => [n.attrs.get('data-pane'), n]));
    const before = tabsOf();
    assert.strictEqual(before.size, 3, 'fixture sanity: 3 live tab nodes');
    const ops = patchInto(host, BAR(['p:c', 'p:a', 'p:b'], 'p:a'));
    // REVIEW LOCK (P1): the real PatchOp field is .op and inserts are op:'insert' — the
    // previous assertion read a nonexistent .kind and was vacuous (reviewer-caught).
    assert.ok(!ops.some((o) => o.op === 'insert'), `reorder emits no insert: ${ops.map((o) => o.op).join(',')}`);
    const after = tabsOf();
    for (const [pane, node] of before) {
      assert.strictEqual(after.get(pane), node, `${pane}: the SAME node object moved (never recreated/relabelled)`);
    }
    const order = [...host.root.children[0].children].map((n) => n.attrs.get('data-pane'));
    assert.deepStrictEqual(order, ['p:c', 'p:a', 'p:b'], 'host order follows the keys');
  });

  test('the content island mounts ONCE and survives chrome re-renders; unmounts on removal', () => {
    let mounts = 0, unmounts = 0;
    const cell = (rect, members, active) => renderCell({
      cellId: 'cell:x', rect, group: { members, active }, titleOf, focusedPane: null,
      ...seams,
      mountContent: () => { mounts += 1; },
      unmountContent: () => { unmounts += 1; },
    });
    const host = mountFresh(cell({ x: 0, y: 0, w: 400, h: 300 }, ['p:a', 'p:b'], 'p:a'));
    assert.deepStrictEqual([mounts, unmounts], [1, 0], 'mounted exactly once');
    // REVIEW LOCK (P5): the CELL's own rect — the primary geometry (§10.1 the solver owns
    // the pixel). absolute→relative makes left/top inert and stacks every pane at the flow
    // origin with a green suite (biggest blast radius of the P4 class).
    assert.strictEqual(host.root.children[0].attrs.get('style'),
      'position:absolute;left:0px;top:0px;width:400px;height:300px', 'exact cell rect');
    assert.strictEqual(host.root.children[0].attrs.get('data-cell'), 'cell:x');
    patchInto(host, cell({ x: 0, y: 0, w: 500, h: 300 }, ['p:b', 'p:a'], 'p:b'));   // resize + reorder
    patchInto(host, cell({ x: 0, y: 0, w: 500, h: 300 }, ['p:a'], 'p:a'));          // bar collapses to null
    assert.deepStrictEqual([mounts, unmounts], [1, 0], 'island IDENTITY held through every re-render');
    patchInto(host, null);
    assert.deepStrictEqual([mounts, unmounts], [1, 1], 'unmounted exactly once on removal');
  });

  test('T-A: dock→undock chrome band swap (bar→header) keeps the island mounted', () => {
    let mounts = 0, unmounts = 0;
    const cell = (members, active) => renderCell({
      cellId: 'cell:x', rect: { x: 0, y: 0, w: 400, h: 300 }, group: { members, active },
      titleOf, focusedPane: null, ...seams,
      mountContent: () => { mounts += 1; }, unmountContent: () => { unmounts += 1; },
    });
    const host = mountFresh(cell(['p:a', 'p:b'], 'p:a'));       // bar band
    patchInto(host, cell(['p:a'], 'p:a'));                      // → header band
    assert.strictEqual(host.root.children[0].children[0].attrs.get('class'), 'lm-cell-header', 'band swapped to header');
    patchInto(host, cell(['p:a', 'p:c'], 'p:c'));               // → back to bar
    assert.ok(host.root.children[0].children[0].attrs.get('class').includes('lm-tabbar'), 'band swapped back to bar');
    assert.deepStrictEqual([mounts, unmounts], [1, 0], 'island survived BOTH band swaps');
  });

  test('end-to-end cell chrome: fresh mount → active flip → the bar reflects, content untouched', () => {
    let mounts = 0;
    const cell = (active) => renderCell({
      cellId: 'cell:x', rect: { x: 0, y: 0, w: 400, h: 300 }, group: { members: ['p:a', 'p:b'], active },
      titleOf, focusedPane: active, ...seams,
      mountContent: () => { mounts += 1; }, unmountContent: noop,
    });
    const host = mountFresh(cell('p:a'));
    patchInto(host, cell('p:b'));
    // REVIEW LOCK (P2): assert the SPECIFIC tab — the old fallback ||includes('active')
    // was satisfied by any active tab (an active=members[0] mutant survived).
    const tabs = host.root.children[0].children[0].children;
    const clsOf = (pane) => [...tabs].find((n) => n.attrs.get('data-pane') === pane).attrs.get('class');
    assert.ok(clsOf('p:b').includes('active'), 'p:b became active');
    assert.ok(!clsOf('p:a').includes('active'), 'p:a lost active');
    assert.strictEqual(mounts, 1, 'content never remounted by a chrome-only change');
    validateTree(cell('p:b'));
  });
});

// ── T-A riders: header / gutters / float chrome (palier 2b) ──────────────────────────────────
// MATRIX: header {mono → band present with data-pane/tabindex/aria/touch-action/close-wired,
// multi → NO header (exactly one band either way), focused class} · gutters {row → grow±pad
// on X + col-resize, column → grow on Y + row-resize, key = controller gutterKey format,
// hitPadPx default 2 and override} · float {key/data-float/z/rect inline, header present,
// EXACTLY the 8 §9 handles with the gesture vocabulary, focused class, island keyed
// content:<paneId> mounts once through geometry churn}.

describe('chrome — T-A riders (header / gutters / float)', () => {
  const CELL_PROPS = (members, active, focused = null, over = {}) => ({
    cellId: 'cell:x', group: { members, active }, titleOf, focusedPane: focused, ...seams,
    rect: { x: 0, y: 0, w: 400, h: 300 }, mountContent: noop, unmountContent: noop, ...over,
  });
  const bandOf = (cell) => cell.children[0];

  test('single-member cell renders the header band: data-pane, tabindex, aria, touch-action, close wired', () => {
    const calls = [];
    const cell = renderCell(CELL_PROPS(['p:a'], 'p:a', null, { onClose: (id) => () => calls.push(`close:${id}`) }));
    validateTree(cell);
    const header = bandOf(cell);
    assert.strictEqual(header.props.attrs.class, 'lm-cell-header');
    assert.strictEqual(header.props.attrs['data-pane'], 'p:a');
    assert.strictEqual(header.props.attrs.tabindex, '0');
    assert.strictEqual(header.props.attrs['aria-label'], 'Alpha');
    assert.strictEqual(header.props.attrs.style, 'touch-action:none', 'declarative touch-action (exact — the whole header style)');
    assert.strictEqual(header.children[0].children[0], 'Alpha', 'title span');
    header.children[1].props.on.click();
    assert.deepStrictEqual(calls, ['close:p:a'], 'close seam wired to THE pane');
  });

  test('exactly ONE chrome band per cell: multi → bar and NO header; mono → header and NO bar', () => {
    const hasClass = (cell, cls) => cell.children.some((c) => typeof c === 'object' && c.props?.attrs?.class?.split(' ').includes(cls));
    const multi = renderCell(CELL_PROPS(['p:a', 'p:b'], 'p:a'));
    assert.ok(hasClass(multi, 'lm-tabbar') && !hasClass(multi, 'lm-cell-header'), 'multi: bar only');
    const mono = renderCell(CELL_PROPS(['p:a'], 'p:a'));
    assert.ok(hasClass(mono, 'lm-cell-header') && !hasClass(mono, 'lm-tabbar'), 'mono: header only');
  });

  test('header focused class rides focusedPane', () => {
    assert.strictEqual(bandOf(renderCell(CELL_PROPS(['p:a'], 'p:a', 'p:a'))).props.attrs.class, 'lm-cell-header focused');
    assert.strictEqual(bandOf(renderCell(CELL_PROPS(['p:a'], 'p:a', 'p:other'))).props.attrs.class, 'lm-cell-header');
  });

  const GUTTERS = [
    { branchPath: [], seam: 0, axis: 'row', rect: { x: 396, y: 0, w: 8, h: 600 } },
    { branchPath: [1], seam: 1, axis: 'column', rect: { x: 404, y: 296, w: 396, h: 8 } },
    // DEEP path (≥2 elements): locks the '/' separator AND the component order — a join
    // separator drift ('/'→'~' or ',') passes with ≤1-element fixtures but breaks the sash
    // of nested gutters silently (the controller re-matches by string equality).
    { branchPath: [1, 0], seam: 2, axis: 'row', rect: { x: 200, y: 0, w: 8, h: 300 } },
  ];

  test('gutters: row grows ±pad on X with col-resize; column grows on Y with row-resize; keys = gutterKey format', () => {
    const g = renderGutters({ gutters: GUTTERS });
    validateTree(g);
    assert.strictEqual(g.children.length, 3);
    const [row, col, deep] = g.children;
    assert.strictEqual(row.key, '@0');
    assert.strictEqual(row.props.attrs['data-gutter'], '@0', 'root gutter key matches the controller format');
    // REVIEW LOCK (T-A seal): full style incl. position:absolute — a static gutter collapses
    // to the flow origin (left/top inert), killing DOM-walk sash hit-testing, with a green suite.
    assert.strictEqual(row.props.attrs.style, 'position:absolute;left:394px;top:0px;width:12px;height:600px;cursor:col-resize;touch-action:none', 'row: exact style, absolute-positioned');
    assert.strictEqual(col.key, '1@1');
    assert.strictEqual(col.props.attrs.style, 'position:absolute;left:404px;top:294px;width:396px;height:12px;cursor:row-resize;touch-action:none', 'column: exact style, absolute-positioned');
    assert.strictEqual(deep.key, '1/0@2', 'deep branchPath key: separator + component order locked');
    assert.strictEqual(deep.props.attrs['data-gutter'], '1/0@2');
    assert.ok(g.children.every((c) => c.props.attrs.style.includes('touch-action:none')));
  });

  test('gutters: hitPadPx overrides the default', () => {
    const g = renderGutters({ gutters: [GUTTERS[0]], hitPadPx: 6 });
    assert.ok(g.children[0].props.attrs.style.includes('left:390px;top:0px;width:20px'), 'pad 6 → 8+12 wide');
  });

  test('grownGutterRect: the exported growth IS the painted rect (row grows X, column grows Y), and the render default matches GUTTER_HIT_PAD (§5.5 I1)', () => {
    // the frost decision judges grownGutterRect(g, GUTTER_HIT_PAD); the element paints the
    // same rect — a drift between the two silently mis-frosts every gutter.
    assert.deepStrictEqual(grownGutterRect(GUTTERS[0], 2), { x: 394, y: 0, w: 12, h: 600 }, 'row: ±2 along x');
    assert.deepStrictEqual(grownGutterRect(GUTTERS[1], 2), { x: 404, y: 294, w: 396, h: 12 }, 'column: ±2 along y');
    assert.strictEqual(GUTTER_HIT_PAD, 2, 'the shared default');
    const rendered = renderGutters({ gutters: [GUTTERS[0]] }).children[0].props.attrs.style;
    const r = grownGutterRect(GUTTERS[0], GUTTER_HIT_PAD);
    assert.ok(rendered.includes(`left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`), 'renderGutters paints exactly the exported growth');
  });

  test('gutters: frostOf stamps the class per gutter key; undefined/absent ⇒ bare lm-gutter byte-identical (§5.5 I1)', () => {
    const g = renderGutters({ gutters: GUTTERS, frostOf: (key) => (key === '1@1' ? 'lm-frost-baked' : key === '@0' ? 'lm-frost-backdrop' : undefined) });
    const cls = Object.fromEntries(g.children.map((c) => [c.props.attrs['data-gutter'], c.props.attrs.class]));
    assert.strictEqual(cls['@0'], 'lm-gutter lm-frost-backdrop', 'per-key class, not a global one');
    assert.strictEqual(cls['1@1'], 'lm-gutter lm-frost-baked');
    assert.strictEqual(cls['1/0@2'], 'lm-gutter', 'undefined from frostOf ⇒ bare class');
    assert.strictEqual(renderGutters({ gutters: [GUTTERS[0]] }).children[0].props.attrs.class, 'lm-gutter', 'no frostOf ⇒ pre-frost chrome unchanged');
  });

  const FLOAT = (over = {}) => renderFloat({
    paneId: 'p:f', rect: { x: 50, y: 60, w: 200, h: 120 }, z: 7, focused: false,
    titleOf, onClose: seams.onClose, mountContent: noop, unmountContent: noop, ...over,
  });

  test('float: key/data-float/rect/z inline, header present, EXACTLY the 8 §9 handles in the gesture vocabulary', () => {
    const f = FLOAT();
    validateTree(f);
    assert.strictEqual(f.key, 'p:f');
    assert.strictEqual(f.props.attrs['data-float'], 'p:f');
    // REVIEW LOCK (T-A seal): full style incl. position:absolute — a static float ignores
    // left/top/z-index (design mandates ".lm-float absolute, z-indexed"), green suite otherwise.
    assert.strictEqual(f.props.attrs.style, 'position:absolute;left:50px;top:60px;width:200px;height:120px;z-index:7', 'float root: exact style, absolute + z-indexed');
    const header = f.children[0];
    assert.strictEqual(header.props.attrs.class, 'lm-cell-header');
    assert.strictEqual(header.props.attrs['data-pane'], 'p:f', 'the float header is the drag anchor');
    // REVIEW LOCK (T-A seal): the float header close is wired to THE float pane (the 3rd close
    // call-site — parity with tab-close :75 and mono-header-close :255; a dead/wrong-pane button survives otherwise).
    const closeCalls = [];
    const fc = FLOAT({ onClose: (id) => () => closeCalls.push(`close:${id}`) });
    fc.children[0].children[1].props.on.click();
    assert.deepStrictEqual(closeCalls, ['close:p:f'], 'float header close → onClose(the float pane)');
    assert.strictEqual(header.children[0].children[0], titleOf('p:f'), 'the float header title comes from titleOf (not the raw paneId)');
    const handles = f.children.filter((c) => typeof c === 'object' && c.props?.attrs?.class === 'lm-handle');
    const styleOf = (id) => handles.find((h2) => h2.props.attrs['data-handle'] === id).props.attrs.style;
    assert.deepStrictEqual(
      handles.map((h2) => h2.props.attrs['data-handle']).sort(),
      ['e', 'n', 'ne', 'nw', 's', 'se', 'sw', 'w'],
      'the full ResizeHandleId set, nothing missing, nothing invented',
    );
    // REVIEW LOCK (T-A seal): every handle's EXACT geometry + axis cursor — the module locks
    // all other geometry by exact string (P4/P5); a zero-extent (height:6→0) or transposed
    // (right:-3→40) or swapped-cursor mutant must NOT ship green (a dead resize edge/corner).
    const EXPECT = {
      n: 'position:absolute;top:-3px;left:8px;right:8px;height:6px;cursor:ns-resize;touch-action:none',
      s: 'position:absolute;bottom:-3px;left:8px;right:8px;height:6px;cursor:ns-resize;touch-action:none',
      e: 'position:absolute;right:-3px;top:8px;bottom:8px;width:6px;cursor:ew-resize;touch-action:none',
      w: 'position:absolute;left:-3px;top:8px;bottom:8px;width:6px;cursor:ew-resize;touch-action:none',
      nw: 'position:absolute;top:-3px;left:-3px;width:10px;height:10px;cursor:nwse-resize;touch-action:none',
      ne: 'position:absolute;top:-3px;right:-3px;width:10px;height:10px;cursor:nesw-resize;touch-action:none',
      se: 'position:absolute;bottom:-3px;right:-3px;width:10px;height:10px;cursor:nwse-resize;touch-action:none',
      sw: 'position:absolute;bottom:-3px;left:-3px;width:10px;height:10px;cursor:nesw-resize;touch-action:none',
    };
    for (const id of Object.keys(EXPECT)) assert.strictEqual(styleOf(id), EXPECT[id], `handle ${id} exact geometry+cursor`);
    assert.ok(handles.every((h2) => h2.props.attrs['aria-hidden'] === 'true'), 'handles are decorative to AT');
  });

  test('float focused class rides', () => {
    assert.ok(FLOAT({ focused: true }).props.attrs.class.includes('focused'));
    assert.strictEqual(FLOAT().props.attrs.class, 'lm-float');
  });

  test('float frost class: full focused × frost matrix, exact strings (§5.5 I1)', () => {
    assert.strictEqual(FLOAT({ frostClass: 'lm-frost-baked' }).props.attrs.class, 'lm-float lm-frost-baked');
    assert.strictEqual(FLOAT({ frostClass: 'lm-frost-backdrop' }).props.attrs.class, 'lm-float lm-frost-backdrop');
    assert.strictEqual(FLOAT({ focused: true, frostClass: 'lm-frost-backdrop' }).props.attrs.class, 'lm-float focused lm-frost-backdrop');
    // absent prop = byte-identical pre-frost chrome (pages without the wiring unchanged)
    assert.strictEqual(FLOAT({ focused: true }).props.attrs.class, 'lm-float focused');
  });

  test('float island keyed content:<paneId> mounts ONCE through geometry/z/focus churn', () => {
    let mounts = 0, unmounts = 0;
    const spies = { mountContent: () => { mounts += 1; }, unmountContent: () => { unmounts += 1; } };
    const host = mountFresh(FLOAT(spies));
    patchInto(host, FLOAT({ ...spies, rect: { x: 80, y: 90, w: 260, h: 160 }, z: 9, focused: true }));
    patchInto(host, FLOAT(spies));
    assert.deepStrictEqual([mounts, unmounts], [1, 0], 'island identity held');
    patchInto(host, null);
    assert.deepStrictEqual([mounts, unmounts], [1, 1], 'unmounts on removal');
  });

  test('float island key follows the PANE IDENTITY: swapping the pane remounts (a constant key would leak content)', () => {
    let mounts = 0, unmounts = 0;
    const spies = { mountContent: () => { mounts += 1; }, unmountContent: () => { unmounts += 1; } };
    const host = mountFresh(FLOAT(spies));
    patchInto(host, FLOAT({ ...spies, paneId: 'p:g' }));
    assert.deepStrictEqual([mounts, unmounts], [2, 1], 'new pane identity ⇒ fresh island (never pane A content in pane B chrome)');
  });
});

describe('chrome — CHROME_BAND_CSS ↔ chrome.css anti-drift (P6 S5 seal p1 LOW)', () => {
  test('the SSOT band height matches BOTH css band rules (a css-only edit would silently re-open the 24px shear)', async () => {
    const { CHROME_BAND_CSS } = await import('./chrome.ts');
    const { readFileSync } = await import('node:fs');
    const css = readFileSync(new URL('./chrome.css', import.meta.url), 'utf8');
    const heightOf = (selector) => {
      // (?<![\w-]) pins the BARE property: a future `min-height:` inserted before `height:`
      // must not satisfy the guard with the wrong declaration (seal p2 DOC hardening).
      const m = css.match(new RegExp(`\\.${selector}\\s*\\{[^}]*?(?<![\\w-])height:\\s*(\\d+)px`));
      assert.ok(m, `.${selector} has an explicit px height in chrome.css`);
      return Number(m[1]);
    };
    // syncRegion insets the chart-cell rect by CHROME_BAND_CSS to hit the ISLAND — the real
    // island top is whatever the css band paints. A drift here stretches the scene canvas
    // over/under the header by the delta (the C6 « VRAI BUG 1 » class), and the live witness
    // hardcodes the same TS constant, so ONLY this guard sees a css-side edit.
    assert.strictEqual(heightOf('lm-cell-header'), CHROME_BAND_CSS, 'header band = SSOT');
    assert.strictEqual(heightOf('lm-tabbar'), CHROME_BAND_CSS, 'tab band = SSOT');
  });
});

// ── S4-4b (E)/§17 : LE BOUTON DE MENU, SUR LES TROIS PORTEURS ─────────────────────────────────
// ★ La passe 1 du sceau a mesuré le trou : `renderFloat` appelait `headerOf` SANS le 6ᵉ argument,
// donc le FLOTTANT — le troisième porteur de chrome — n'avait pas de bouton. Conséquence composée :
// un satellite naît floats-only et aucune vue ne lui sème d'arbre, donc il n'avait AUCUN accès au
// geste, exactement le trou que le paiement prétendait fermer pour les onglets. Trois porteurs,
// trois cellules — et l'affordance entière n'avait aucun témoin, ni node ni headed.
describe('chrome — S4-4b (E) : le bouton de menu de pane, sur les TROIS porteurs', () => {
  const menusIn = (el) => {
    const out = [];
    const walk = (n) => {
      if (n === null || typeof n !== 'object') return;
      if (n.props?.attrs?.['data-pane-menu'] !== undefined) out.push(n.props.attrs['data-pane-menu']);
      for (const k of n.children ?? []) walk(k);
    };
    walk(el);
    return out;
  };
  const onPaneMenu = (paneId) => () => { void paneId; };
  const cellProps = (members, extra = {}) => ({
    cellId: 'c1', group: { members, active: members[0] }, titleOf, focusedPane: null,
    rect: { x: 0, y: 0, w: 100, h: 80 }, onSelect: () => noop, onClose: () => noop,
    mountContent: noop, unmountContent: noop, ...extra,
  });
  const floatProps = (extra = {}) => ({
    paneId: 'p:f', rect: { x: 0, y: 0, w: 100, h: 80 }, z: 3, focused: false, titleOf,
    onClose: () => noop, mountContent: noop, unmountContent: noop, ...extra,
  });

  test('les TROIS porteurs rendent le bouton : en-tête (mono-membre) · onglet (chaque membre) · FLOTTANT', () => {
    assert.deepStrictEqual(menusIn(renderCell(cellProps(['p:a'], { onPaneMenu }))), ['p:a'], 'en-tête : un bouton');
    assert.deepStrictEqual(menusIn(renderCell(cellProps(['p:a', 'p:b'], { onPaneMenu }))), ['p:a', 'p:b'], 'barre d\'onglets : un par MEMBRE (sinon un utilisateur à 2 onglets n\'a aucun accès au geste)');
    assert.deepStrictEqual(menusIn(renderFloat(floatProps({ onPaneMenu }))), ['p:f'], '★ FLOTTANT : le porteur qui manquait — et le SEUL qu\'un satellite floats-only possède');
  });

  test('ABSENT ⇒ aucun bouton sur AUCUN porteur : le chrome reste byte-identique (contrat linkChipOf)', () => {
    assert.deepStrictEqual(menusIn(renderCell(cellProps(['p:a']))), []);
    assert.deepStrictEqual(menusIn(renderCell(cellProps(['p:a', 'p:b']))), []);
    assert.deepStrictEqual(menusIn(renderFloat(floatProps())), [], 'le flottant aussi — l\'absence doit être TOTALE, pas partielle');
  });

  test('§17 : c\'est un vrai <button> annoncé comme menu, JAMAIS un contextmenu ctrl-flavoré', () => {
    const find = (n) => {
      if (n === null || typeof n !== 'object') return null;
      if (n.props?.attrs?.['data-pane-menu'] !== undefined) return n;
      for (const k of n.children ?? []) { const hit = find(k); if (hit !== null) return hit; }
      return null;
    };
    const btn = find(renderFloat(floatProps({ onPaneMenu })));
    assert.strictEqual(btn.tag, 'button', 'un vrai bouton : focusable dans l\'ordre roving, activable au clavier');
    assert.strictEqual(btn.props.attrs['aria-haspopup'], 'menu', 'annoncé aux technologies d\'assistance');
    assert.ok(String(btn.props.attrs['aria-label']).length > 0, 'et nommé');
    // leçon P6 (mémoire macos-ctrl-chord-native-contextmenu) : sur macOS Ctrl+clic EST le clic
    // droit ; détourner `contextmenu` tue le chord et wedge les teardowns headed 300 s sur la
    // NSMenu. Le seul handler du bouton doit être un CLIC.
    assert.deepStrictEqual(Object.keys(btn.props?.on ?? {}), ['click'], 'un seul handler, et c\'est `click`');
  });
});
