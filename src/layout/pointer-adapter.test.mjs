// src/layout/pointer-adapter.test.mjs — T-D (palier 2b). MATRIX AT WRITE TIME (§1.3):
// hitTargetOf {handle/tab/pane-header(cell+float)/sash → typed; content → null; close-in-header
// → pane-header; invalid data-handle → skip; priority handle>tab>header>sash} · pointer-adapter
// {down on chrome → capture + down w/ translated sample; down on content → NO capture; 2nd
// pointer ignored; coalesced replayed in order; no-coalesced → 1; foreign pointerId ignored on
// move/up; up → up + release; cancel/lostpointercapture → cancel; Escape → key; blur → cancel;
// pointerType mapping; modifiers threaded; refreshRect; dispose removes every listener}.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createPointerAdapter, hitTargetOf } from './pointer-adapter.ts';

// ── Structural DOM fakes ──────────────────────────────────────────────────────────────────────
function el({ classes = [], attrs = {}, parent = null } = {}) {
  return {
    classes: new Set(classes), attrs: new Map(Object.entries(attrs)), parent,
    getAttribute(n) { return this.attrs.has(n) ? this.attrs.get(n) : null; },
    closest(sel) {
      const m = (node) => sel.startsWith('.') ? node.classes.has(sel.slice(1))
        : (sel.startsWith('[') && sel.endsWith(']')) ? node.attrs.has(sel.slice(1, -1)) : false;
      for (let c = this; c !== null; c = c.parent) if (m(c)) return c;
      return null;
    },
  };
}
function makeRoot(rect = { left: 0, top: 0 }) {
  const listeners = new Map(), captured = new Set();
  let phantom = 0;   // faithful DOM: releasePointerCapture on a non-captured id throws NotFoundError
  return {
    rect, captured,
    phantomReleases: () => phantom,
    addEventListener(t, fn) { listeners.set(t, [...(listeners.get(t) ?? []), fn]); },
    removeEventListener(t, fn) { listeners.set(t, (listeners.get(t) ?? []).filter((f) => f !== fn)); },
    setPointerCapture(id) { captured.add(id); },
    releasePointerCapture(id) { if (!captured.has(id)) phantom += 1; captured.delete(id); },
    getBoundingClientRect() { return this.rect; },
    fire(t, ev) { for (const fn of [...(listeners.get(t) ?? [])]) fn(ev); },
    count(t) { return (listeners.get(t) ?? []).length; },
  };
}
function makeSink() {
  const log = [];
  return {
    log,
    down: (target, s) => log.push({ k: 'down', target, s }),
    move: (s) => log.push({ k: 'move', s }),
    up: (s) => log.push({ k: 'up', s }),
    cancel: (r) => log.push({ k: 'cancel', r }),
    key: (n) => { log.push({ k: 'key', n }); return true; },
  };
}
const PE = (over = {}) => ({
  clientX: 100, clientY: 50, pointerId: 1, pointerType: 'mouse', timeStamp: 5,
  shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, target: null, ...over,
});

// ── hitTargetOf (pure) ────────────────────────────────────────────────────────────────────────
describe('hitTargetOf — DOM-walk over the T-A anchors', () => {
  const floatEl = el({ attrs: { 'data-float': 'p:f' } });
  const handleEl = el({ attrs: { 'data-handle': 'se' }, parent: floatEl });
  const cellEl = el({ attrs: { 'data-cell': 'c:1' } });
  const tabbarEl = el({ classes: ['lm-tabbar'], attrs: { 'data-cell': 'c:1' }, parent: cellEl });
  const tabEl = el({ classes: ['lm-tab'], attrs: { 'data-pane': 'p:b' }, parent: tabbarEl });
  const headerEl = el({ classes: ['lm-cell-header'], attrs: { 'data-pane': 'p:a' }, parent: cellEl });
  const closeBtn = el({ classes: ['lm-header-close'], parent: headerEl });
  const gutterEl = el({ attrs: { 'data-gutter': '1/2@0' } });
  const content = el({ classes: ['some-chart'] });

  test('each anchor resolves to its target; content → null; close button → its header', () => {
    assert.deepStrictEqual(hitTargetOf(handleEl), { kind: 'handle', paneId: 'p:f', handle: 'se' });
    assert.deepStrictEqual(hitTargetOf(tabEl), { kind: 'tab', paneId: 'p:b', cellId: 'c:1' });
    assert.deepStrictEqual(hitTargetOf(headerEl), { kind: 'pane-header', paneId: 'p:a' });
    assert.deepStrictEqual(hitTargetOf(closeBtn), { kind: 'pane-header', paneId: 'p:a', closeHit: true }, 'close resolves to its header ANCHOR (sealed tab-close precedent) + the I3 closeHit rider (the tap policy closes through it)');
    assert.deepStrictEqual(hitTargetOf(gutterEl), { kind: 'sash', gutterKey: '1/2@0' });
    assert.strictEqual(hitTargetOf(content), null, 'content press passes through');
    assert.strictEqual(hitTargetOf(null), null);
  });

  test('P6 S7 U1 linkHit rider: the chip resolves to its header ANCHOR with linkHit (a grab from it still drags)', () => {
    const chipEl = el({ classes: ['lm-link-chip'], parent: headerEl });
    assert.deepStrictEqual(hitTargetOf(chipEl), { kind: 'pane-header', paneId: 'p:a', linkHit: true },
      'the anchor stays the header (drag-from-chip drags the pane) — the rider informs the tap policy only');
    assert.deepStrictEqual(hitTargetOf(headerEl), { kind: 'pane-header', paneId: 'p:a' },
      'no phantom rider on a plain header press');
  });

  test('SV4 floatHit rider #2: the ⧉ resolves to its header ANCHOR with floatHit (a grab from it still drags the pane)', () => {
    const floatBtn = el({ classes: ['lm-header-float'], parent: headerEl });
    assert.deepStrictEqual(hitTargetOf(floatBtn), { kind: 'pane-header', paneId: 'p:a', floatHit: true },
      'the anchor stays the header — the rider only informs the tap policy (float the pane)');
    assert.deepStrictEqual(hitTargetOf(headerEl), { kind: 'pane-header', paneId: 'p:a' },
      'no phantom rider on a plain header press');
  });

  test('I3 closeHit rider: the tab × resolves to ITS TAB anchor with closeHit; the plain tab stays rider-free', () => {
    const closeInTab = el({ classes: ['lm-tab-close'], parent: tabEl });
    assert.deepStrictEqual(hitTargetOf(closeInTab), { kind: 'tab', paneId: 'p:b', cellId: 'c:1', closeHit: true },
      'the anchor is still the tab (a grab from the × drags it) — the rider only informs the tap policy');
    assert.deepStrictEqual(hitTargetOf(tabEl), { kind: 'tab', paneId: 'p:b', cellId: 'c:1' },
      'no phantom rider on a plain tab press (deepStrictEqual pins the ABSENCE)');
  });

  test('rider #1: the TAB chip resolves to ITS TAB anchor with linkHit (a grab from it still drags the tab)', () => {
    const bar = el({ classes: ['lm-tabbar'], attrs: { 'data-cell': 'c:1' } });
    const tab = el({ classes: ['lm-tab'], attrs: { 'data-pane': 'p:a' }, parent: bar });
    const chip = el({ classes: ['lm-link-chip'], parent: tab });
    assert.deepStrictEqual(hitTargetOf(chip), { kind: 'tab', paneId: 'p:a', cellId: 'c:1', linkHit: true });
  });

  test('an invalid data-handle value is not accepted as a handle', () => {
    const bad = el({ attrs: { 'data-handle': 'middle' }, parent: el({ attrs: { 'data-float': 'p:f' } }) });
    assert.strictEqual(hitTargetOf(bad), null, 'only the 8 §9 ids are handles');
  });

  test('priority: a handle inside a float beats the float header', () => {
    const f = el({ attrs: { 'data-float': 'p:f' } });
    const hdr = el({ classes: ['lm-cell-header'], attrs: { 'data-pane': 'p:f' }, parent: f });
    const hnd = el({ attrs: { 'data-handle': 'n' }, parent: hdr });   // handle nested under header
    assert.deepStrictEqual(hitTargetOf(hnd), { kind: 'handle', paneId: 'p:f', handle: 'n' }, 'handle wins over the enclosing header, full value');
  });

  test('EVERY one of the 8 handle ids resolves to its EXACT handle (closed enum — full value-pin)', () => {
    // applyHandleDrag resizes a DISTINCT edge per id, so a passthrough (handle:h → "se") or a
    // dropped HANDLE_IDS entry must not ship: each id maps to itself, or the wrong edge resizes.
    const fl = el({ attrs: { 'data-float': 'p:f' } });
    for (const id of ['n', 's', 'e', 'w', 'nw', 'ne', 'se', 'sw']) {
      const hnd = el({ attrs: { 'data-handle': id }, parent: fl });
      assert.deepStrictEqual(hitTargetOf(hnd), { kind: 'handle', paneId: 'p:f', handle: id }, `handle ${id}`);
    }
  });
});

// ── pointer-adapter ───────────────────────────────────────────────────────────────────────────
describe('pointer-adapter — capture, coalescing, cancel', () => {
  function harness(rect = { left: 10, top: 20 }) {
    const root = makeRoot(rect), keyHost = makeRoot(), gesture = makeSink();
    const adapter = createPointerAdapter({ root, gesture, keyHost });
    const header = el({ classes: ['lm-cell-header'], attrs: { 'data-pane': 'p:a' } });
    const content = el({ classes: ['chart'] });
    return { root, keyHost, gesture, adapter, header, content };
  }

  test('down on chrome captures and emits a translated sample; content down does neither', () => {
    const h = harness({ left: 10, top: 20 });
    h.root.fire('pointerdown', PE({ target: h.content }));
    assert.strictEqual(h.gesture.log.length, 0, 'content → pass-through');
    assert.strictEqual(h.root.captured.size, 0);
    h.root.fire('pointerdown', PE({ target: h.header, clientX: 100, clientY: 50 }));
    assert.strictEqual(h.gesture.log[0].k, 'down');
    assert.deepStrictEqual(h.gesture.log[0].target, { kind: 'pane-header', paneId: 'p:a' });
    assert.deepStrictEqual({ x: h.gesture.log[0].s.x, y: h.gesture.log[0].s.y }, { x: 90, y: 30 }, 'clientXY − rect origin');
    assert.ok(h.root.captured.has(1), 'pointer captured');
  });

  test('a 2nd pointerdown while active is ignored', () => {
    const h = harness();
    h.root.fire('pointerdown', PE({ target: h.header, pointerId: 1 }));
    h.root.fire('pointerdown', PE({ target: h.header, pointerId: 2 }));
    assert.strictEqual(h.gesture.log.filter((e) => e.k === 'down').length, 1, 'only the first pointer');
    assert.ok(!h.root.captured.has(2));
  });

  test('pointerId 0 (FALSY) latches correctly: a truthy-check regression would re-latch it', () => {
    const h = harness();
    h.root.fire('pointerdown', PE({ target: h.header, pointerId: 0 }));
    assert.ok(h.root.captured.has(0), 'pointer 0 captured (activeId !== null, not a truthy test)');
    h.root.fire('pointerdown', PE({ target: h.header, pointerId: 0 }));   // 2nd down(0) must be ignored
    assert.strictEqual(h.gesture.log.filter((e) => e.k === 'down').length, 1, 'a `if (activeId)` mutant would re-latch id 0');
    h.gesture.log.length = 0;
    h.root.fire('pointermove', PE({ pointerId: 0 }));
    assert.strictEqual(h.gesture.log.filter((e) => e.k === 'move').length, 1, 'move(0) drives the session');
    h.keyHost.fire('blur', {});
    assert.deepStrictEqual(h.gesture.log.at(-1), { k: 'cancel', r: 'blur' });
    assert.ok(!h.root.captured.has(0), 'blur released pointer 0');
  });

  test('tMs threads verbatim from event.timeStamp on down AND move (drives v0 / long-press / drop timing)', () => {
    const h = harness();
    h.root.fire('pointerdown', PE({ target: h.header, timeStamp: 111 }));
    assert.strictEqual(h.gesture.log[0].s.tMs, 111, 'down tMs = event.timeStamp');
    h.gesture.log.length = 0;
    h.root.fire('pointermove', PE({ pointerId: 1, timeStamp: 222 }));
    assert.strictEqual(h.gesture.log[0].s.tMs, 222, 'move tMs = event.timeStamp (a tMs:0 mutant breaks velocity downstream)');
  });

  test('coalesced moves replay in order; without getCoalescedEvents a single move fires', () => {
    const h = harness();
    h.root.fire('pointerdown', PE({ target: h.header }));
    h.root.fire('pointermove', PE({ pointerId: 1, getCoalescedEvents: () => [PE({ clientX: 40 }), PE({ clientX: 50 }), PE({ clientX: 60 })] }));
    assert.deepStrictEqual(h.gesture.log.filter((e) => e.k === 'move').map((e) => e.s.x), [30, 40, 50], 'three coalesced samples, in order, rect-translated');
    h.gesture.log.length = 0;
    h.root.fire('pointermove', PE({ pointerId: 1, clientX: 7 }));   // no coalesced
    assert.strictEqual(h.gesture.log.filter((e) => e.k === 'move').length, 1);
  });

  test('move/up with NO active session (before any down) are ignored', () => {
    const h = harness();
    h.root.fire('pointermove', PE({ pointerId: 1 }));
    h.root.fire('pointerup', PE({ pointerId: 1 }));
    assert.strictEqual(h.gesture.log.length, 0, 'no session → activeId is null → early return');
    assert.strictEqual(h.root.phantomReleases(), 0, 'and no phantom release');
  });

  test('move/up of a foreign pointerId are ignored', () => {
    const h = harness();
    h.root.fire('pointerdown', PE({ target: h.header, pointerId: 1 }));
    h.gesture.log.length = 0;
    h.root.fire('pointermove', PE({ pointerId: 99 }));
    h.root.fire('pointerup', PE({ pointerId: 99 }));
    assert.strictEqual(h.gesture.log.length, 0, 'foreign pointer does not drive the session');
  });

  test('up emits up + releases capture; pointercancel emits cancel + releases', () => {
    const h = harness();
    h.root.fire('pointerdown', PE({ target: h.header, pointerId: 1 }));
    h.root.fire('pointerup', PE({ pointerId: 1 }));
    assert.strictEqual(h.gesture.log.at(-1).k, 'up');
    assert.ok(!h.root.captured.has(1), 'released');
    h.root.fire('pointerdown', PE({ target: h.header, pointerId: 2 }));
    h.root.fire('pointercancel', PE({ pointerId: 2 }));
    assert.deepStrictEqual(h.gesture.log.at(-1), { k: 'cancel', r: 'pointer-cancel' });
    assert.ok(!h.root.captured.has(2));
  });

  test('lostpointercapture DURING a drag → cancel + release (the browser steals the capture)', () => {
    const h = harness();
    h.root.fire('pointerdown', PE({ target: h.header, pointerId: 1 }));
    h.root.fire('lostpointercapture', PE({ pointerId: 1 }));       // ancestor scroll / DOM removal / OS gesture
    assert.deepStrictEqual(h.gesture.log.at(-1), { k: 'cancel', r: 'pointer-cancel' }, 'a stolen capture cancels the session');
    assert.ok(!h.root.captured.has(1), 'released');
  });

  test('the rect is refreshed AT the grab: a page scroll BEFORE the first press still translates correctly', () => {
    const h = harness({ left: 0, top: 0 });   // ctor caches {0,0}
    h.root.rect = { left: 100, top: 100 };     // page scrolled / layout-shifted between ctor and the press
    h.root.fire('pointerdown', PE({ target: h.header, clientX: 150, clientY: 130 }));
    assert.deepStrictEqual({ x: h.gesture.log[0].s.x, y: h.gesture.log[0].s.y }, { x: 50, y: 30 },
      'down uses the rect fresh at the grab (line 106), not the stale ctor rect');
  });

  test('a non-Escape key during a session is ignored (only Escape cancels)', () => {
    const h = harness();
    h.root.fire('pointerdown', PE({ target: h.header, pointerId: 1 }));
    h.gesture.log.length = 0;
    h.keyHost.fire('keydown', { key: 'a' });
    assert.strictEqual(h.gesture.log.length, 0, 'a letter/modifier key does not cancel the drag');
  });

  test('Escape while active → key(Escape); blur while active → cancel(blur) + release', () => {
    const h = harness();
    h.keyHost.fire('keydown', { key: 'Escape' });                    // idle → ignored
    assert.strictEqual(h.gesture.log.length, 0);
    h.root.fire('pointerdown', PE({ target: h.header, pointerId: 1 }));
    h.keyHost.fire('keydown', { key: 'Escape' });
    assert.deepStrictEqual(h.gesture.log.at(-1), { k: 'key', n: 'Escape' });
    h.keyHost.fire('blur', {});
    assert.deepStrictEqual(h.gesture.log.at(-1), { k: 'cancel', r: 'blur' });
    assert.ok(!h.root.captured.has(1), 'blur released the capture');
  });

  test('pointerType maps touch AND pen through, unknown → mouse; ALL four modifiers thread', () => {
    const h = harness();
    h.root.fire('pointerdown', PE({ target: h.header, pointerType: 'touch', shiftKey: true, altKey: true }));
    assert.strictEqual(h.gesture.log[0].s.pointerType, 'touch');
    assert.deepStrictEqual(h.gesture.log[0].s.modifiers, { shift: true, ctrl: false, alt: true, meta: false });
    const h2 = harness();   // pen + ctrl/meta — a pen→mouse or ctrl/meta→false mutant must fall
    h2.root.fire('pointerdown', PE({ target: h2.header, pointerType: 'pen', ctrlKey: true, metaKey: true }));
    assert.strictEqual(h2.gesture.log[0].s.pointerType, 'pen', 'pen stays pen (drives the 4px pen slop downstream)');
    assert.deepStrictEqual(h2.gesture.log[0].s.modifiers, { shift: false, ctrl: true, alt: false, meta: true });
    const h3 = harness();
    h3.root.fire('pointerdown', PE({ target: h3.header, pointerType: '' }));
    assert.strictEqual(h3.gesture.log[0].s.pointerType, 'mouse', 'unknown pointerType → mouse');
  });

  test('refreshRect updates the translation origin for a MOVE mid-drag (a resize during a drag)', () => {
    const h = harness({ left: 0, top: 0 });
    h.root.fire('pointerdown', PE({ target: h.header, clientX: 0, clientY: 0 }));   // caches rect {0,0}
    h.root.rect = { left: 100, top: 100 };                                          // container moved
    h.adapter.refreshRect();                                                        // refresh the cache
    h.gesture.log.length = 0;
    h.root.fire('pointermove', PE({ pointerId: 1, clientX: 150, clientY: 130 }));
    assert.deepStrictEqual({ x: h.gesture.log[0].s.x, y: h.gesture.log[0].s.y }, { x: 50, y: 30 },
      'the move uses the REFRESHED rect (a no-op refreshRect would give 150,30)');
  });

  test('idle blur and idle dispose do NOTHING (guard) — no phantom cancel, no phantom release', () => {
    const h = harness();
    h.keyHost.fire('blur', {});                          // blur with no active session (alt-tab outside a drag)
    assert.strictEqual(h.gesture.log.length, 0, 'idle blur emits no cancel (activeId !== null guard)');
    assert.strictEqual(h.root.phantomReleases(), 0, 'idle blur never releases an uncaptured pointer (NotFoundError on real DOM)');
    h.adapter.dispose();                                 // the NORMAL idle teardown path
    assert.strictEqual(h.root.phantomReleases(), 0, 'idle dispose never releases either');
  });

  test('dispose removes every listener and releases an active capture', () => {
    const h = harness();
    h.root.fire('pointerdown', PE({ target: h.header, pointerId: 1 }));
    h.adapter.dispose();
    assert.strictEqual(h.root.count('pointerdown'), 0);
    assert.strictEqual(h.root.count('pointermove'), 0);
    assert.strictEqual(h.root.count('pointerup'), 0);
    assert.strictEqual(h.root.count('pointercancel'), 0);
    assert.strictEqual(h.root.count('lostpointercapture'), 0);
    assert.strictEqual(h.root.count('contextmenu'), 0);
    assert.strictEqual(h.keyHost.count('keydown'), 0);
    assert.strictEqual(h.keyHost.count('blur'), 0);
    assert.ok(!h.root.captured.has(1), 'active capture released on dispose');
  });
});


// ── seal p4 — the mac Ctrl-chord vs the NATIVE context menu ──────────────────────────────────
// macOS turns Ctrl+press into a right-click: without refusal the browser menu opens AT THE
// GRAB and kills the lift chord (headed, its NSMenu modal loop even wedges the process).

describe('pointer-adapter — contextmenu refusal (the Ctrl-chord survives macOS)', () => {
  test('Ctrl+contextmenu on grab surfaces is REFUSED; bare right-click and content keep the native menu', () => {
    const root = makeRoot(), keyHost = makeRoot(), gesture = makeSink();
    createPointerAdapter({ root, gesture, keyHost });
    const header = el({ classes: ['lm-cell-header'], attrs: { 'data-pane': 'p:a' } });
    const bar = el({ classes: ['lm-tabbar'], attrs: { 'data-cell': 'c:1' } });
    const tab = el({ classes: ['lm-tab'], attrs: { 'data-pane': 'p:b' }, parent: bar });
    const content = el({ classes: ['chart'] });
    const refused = (target, ctrlKey) => {
      let prevented = false;
      root.fire('contextmenu', { ctrlKey, target, preventDefault: () => { prevented = true; } });
      return prevented;
    };
    assert.strictEqual(refused(header, true), true, 'chord on a header → menu refused');
    assert.strictEqual(refused(tab, true), true, 'chord on a tab → menu refused');
    assert.strictEqual(refused(content, true), true, 'ctrl over CONTENT → refused too (the chord may RELEASE over content — the menu fires at the release point)');
    assert.strictEqual(refused(header, false), false, 'bare right-click on a header → native menu kept');
    assert.strictEqual(refused(content, false), false, 'bare right-click on content → native menu kept');
  });
});

// ── P5 S2 — the kbd-lift route (Ctrl+Enter on the focused header/tab, §7) ────────────────────

describe('pointer-adapter — P5 S2 kbd-lift', () => {
  function kbdHarness() {
    const root = makeRoot(), keyHost = makeRoot(), gesture = makeSink();
    const lifts = [];
    const adapter = createPointerAdapter({ root, gesture, keyHost, onKbdLift: (p) => lifts.push(p) });
    const cellEl = el({ attrs: { 'data-cell': 'c:1' } });
    const header = el({ classes: ['lm-cell-header'], attrs: { 'data-pane': 'p:a' }, parent: cellEl });
    const tabbar = el({ classes: ['lm-tabbar'], attrs: { 'data-cell': 'c:1' }, parent: cellEl });
    const tab = el({ classes: ['lm-tab'], attrs: { 'data-pane': 'p:b' }, parent: tabbar });
    const headerClose = el({ classes: ['lm-header-close'], parent: header });
    const content = el({ classes: ['chart'] });
    return { root, keyHost, gesture, adapter, lifts, header, tab, headerClose, content };
  }

  test('Ctrl+Enter on a focused header/tab lifts; plain Enter, content, close ×, and no-callback stay inert', () => {
    const h = kbdHarness();
    h.keyHost.fire('keydown', { key: 'Enter', ctrlKey: true, target: h.header });
    assert.deepStrictEqual(h.lifts, ['p:a'], 'header lifts its pane');
    h.keyHost.fire('keydown', { key: 'Enter', ctrlKey: true, target: h.tab });
    assert.deepStrictEqual(h.lifts, ['p:a', 'p:b'], 'tab lifts its pane');
    h.keyHost.fire('keydown', { key: 'Enter', ctrlKey: false, target: h.header });
    h.keyHost.fire('keydown', { key: 'Enter', ctrlKey: true, target: h.content });
    h.keyHost.fire('keydown', { key: 'Enter', ctrlKey: true, target: null });
    h.keyHost.fire('keydown', { key: 'Enter', ctrlKey: true, target: h.headerClose });
    assert.deepStrictEqual(h.lifts, ['p:a', 'p:b'], 'plain Enter / content / null / close × never lift (closeHit stays a tap affordance)');
    assert.deepStrictEqual(h.gesture.log, [], 'the kbd route never touches the gesture FSM');
  });

  test('seal r1 LOW — Ctrl+Enter on a FOCUSED chip never lifts (header AND tab): one chord, one action — the native button click cycles alone', () => {
    const h = kbdHarness();
    const headerChip = el({ classes: ['lm-link-chip'], parent: h.header });
    const tabChip = el({ classes: ['lm-link-chip'], parent: h.tab });
    h.keyHost.fire('keydown', { key: 'Enter', ctrlKey: true, target: headerChip });
    h.keyHost.fire('keydown', { key: 'Enter', ctrlKey: true, target: tabChip });
    assert.deepStrictEqual(h.lifts, [], 'linkHit stays a click affordance — the chord must never fire lift+cycle together');
    h.keyHost.fire('keydown', { key: 'Enter', ctrlKey: true, target: h.tab });
    assert.deepStrictEqual(h.lifts, ['p:b'], 'the bare tab anchor still lifts (guard is chip-scoped)');
  });

  test('a MID-POINTER-SESSION Ctrl+Enter is ignored (single-driver); Escape routing unchanged', () => {
    const h = kbdHarness();
    h.root.fire('pointerdown', PE({ target: h.header }));         // opens a session (activeId set)
    h.keyHost.fire('keydown', { key: 'Enter', ctrlKey: true, target: h.header });
    assert.deepStrictEqual(h.lifts, [], 'no lift while a pointer session rides');
    h.keyHost.fire('keydown', { key: 'Escape' });
    assert.deepStrictEqual(h.gesture.log.filter((e) => e.k === 'key').map((e) => e.n), ['Escape'], 'Escape still routes');
  });

  test('without onKbdLift the keydown path is byte-identical (Escape-only)', () => {
    const root = makeRoot(), keyHost = makeRoot(), gesture = makeSink();
    createPointerAdapter({ root, gesture, keyHost });
    const header = el({ classes: ['lm-cell-header'], attrs: { 'data-pane': 'p:a' } });
    keyHost.fire('keydown', { key: 'Enter', ctrlKey: true, target: header });   // MUST NOT THROW
    assert.deepStrictEqual(gesture.log, []);
  });
});

// ── S4-4b : le rider menuHit — LA ROUTE DE VRAIE ENTRÉE DU GESTE ──────────────────────────────
// ★ Le sceau p2 a mesuré que le ⋯ était INATTEIGNABLE À LA SOURIS : le × a son rider `closeHit`
// (scellé I3), le ⋯ n'en avait aucun. Mécanisme gravé par I3 : un `pointerdown` sur une ancre de
// chrome prend le pointer-capture de la RACINE, donc le clic synthétisé par le navigateur RECIBLE
// sur elle et la route déléguée est morte. Sans rider, la seule voie restante était le clavier.
describe('pointer-adapter — S4-4b : le rider menuHit (précédent closeHit/linkHit)', () => {
  const el = (attrs, parent = null) => {
    const node = {
      attrs: new Map(Object.entries(attrs)), parent,
      getAttribute: (k) => node.attrs.get(k) ?? null,
      closest(sel) {
        for (let c = node; c !== null; c = c.parent) {
          if (sel.startsWith('.') && (c.attrs.get('class') ?? '').split(' ').includes(sel.slice(1))) return c;
          if (sel.startsWith('[') && c.attrs.has(sel.slice(1, -1))) return c;
        }
        return null;
      },
    };
    return node;
  };

  test('le ⋯ d\'un ONGLET rend menuHit — et il PRIME sur la sélection (un onglet de fond ne s\'active pas)', () => {
    const cell = el({ 'data-cell': 'c1' });
    const tab = el({ class: 'lm-tab', 'data-pane': 'p:b' }, cell);
    const menu = el({ class: 'lm-tab-menu', 'data-pane-menu': 'p:b' }, tab);
    assert.deepStrictEqual(hitTargetOf(menu), { kind: 'tab', paneId: 'p:b', cellId: 'c1', menuHit: true });
    // contrôle : l'onglet NU reste un onglet, et le × reste un ×
    assert.deepStrictEqual(hitTargetOf(tab), { kind: 'tab', paneId: 'p:b', cellId: 'c1' });
    const close = el({ class: 'lm-tab-close' }, tab);
    assert.deepStrictEqual(hitTargetOf(close), { kind: 'tab', paneId: 'p:b', cellId: 'c1', closeHit: true });
  });

  test('le ⋯ d\'un EN-TÊTE rend menuHit, et le ⋯ d\'un FLOTTANT aussi (les trois porteurs)', () => {
    const header = el({ class: 'lm-cell-header', 'data-pane': 'p:a' });
    assert.deepStrictEqual(hitTargetOf(el({ class: 'lm-header-menu', 'data-pane-menu': 'p:a' }, header)), { kind: 'pane-header', paneId: 'p:a', menuHit: true });
    // un flottant porte le MÊME en-tête : c'est le porteur que le sceau p1 avait trouvé nu
    const float = el({ class: 'lm-float', 'data-float': 'p:f' });
    const fHeader = el({ class: 'lm-cell-header', 'data-pane': 'p:f' }, float);
    assert.deepStrictEqual(hitTargetOf(el({ class: 'lm-header-menu', 'data-pane-menu': 'p:f' }, fHeader)), { kind: 'pane-header', paneId: 'p:f', menuHit: true });
  });
});
