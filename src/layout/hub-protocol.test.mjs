// src/layout/hub-protocol.test.mjs — P7 S1 gate for the hub wire contract: the door guards
// accept exactly the seven-message shapes and refuse every malformed variant (table-driven —
// the hub must never crash on garbage), and the command shape check stays STRUCTURAL (kind +
// well-formed scope; semantics are tryApplyCommand's alone).
import { test, describe } from 'node:test';
import assert from 'node:assert';
import {
  HUB_PROTOCOL_VERSION, isClientHello, isClientSubmit, isClientMsg, isCommandShaped, isLayoutStateShaped,
} from './hub-protocol.ts';
import { STRUCTURAL, paneScope, DEFAULT_CHART_CELL_ID, defaultWorkspace } from './layout-store.ts';

const REC = (type = 'panel') => ({ type, contentRef: `ref:${type}`, linkGroup: null, alwaysSolid: false });
const CMDS = [
  { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:b', paneId: 'pane:b', paneRecord: REC(), scope: STRUCTURAL },
  { kind: 'move-float', paneId: 'pane:f', rect: { x: 30, y: 40, w: 200, h: 150 }, scope: paneScope('pane:f') },
  { kind: 'set-focused', paneId: null, scope: paneScope() },
  { kind: 'batch', commands: [], scope: STRUCTURAL },
];
const HELLO = { t: 'hello', v: HUB_PROTOCOL_VERSION, ctxId: 'ctx:a', buildSeq: 3, buildId: 'b3', lastSeenRev: 7 };
const SUBMIT = { t: 'submit', seq: 4, cmd: CMDS[0] };

describe('hub-protocol — the door accepts the wire shapes', () => {
  test('hello and submit round through every guard', () => {
    assert.strictEqual(isClientHello(HELLO), true);
    assert.strictEqual(isClientSubmit(SUBMIT), true);
    assert.strictEqual(isClientMsg(HELLO), true);
    assert.strictEqual(isClientMsg(SUBMIT), true);
    assert.strictEqual(isClientHello(SUBMIT), false);
    assert.strictEqual(isClientSubmit(HELLO), false);
  });

  test('every real command KIND passes the structural shape check', () => {
    for (const cmd of CMDS) assert.strictEqual(isCommandShaped(cmd), true, cmd.kind);
  });

  test('zero-valued fields are legal (fresh client: lastSeenRev 0, seq 0, buildSeq 0)', () => {
    assert.strictEqual(isClientHello({ ...HELLO, lastSeenRev: 0, buildSeq: 0 }), true);
    assert.strictEqual(isClientSubmit({ ...SUBMIT, seq: 0 }), true);
  });

  test('S4-3 (latent S4-1 №2): isClientMsg covers the WHOLE union — leader-claim and presence included', () => {
    // Measured on HEAD before the fix: isClientMsg({t:'leader-claim'}) was FALSE — a public
    // door lying about a legal ClientMsg. The hub dispatches by the INDIVIDUAL guards
    // (hub-core:379) so nothing broke yet; any future consumer using the union door as a wire
    // gate would silently drop every election. Compile-time twin: CLIENT_MSG_COVERAGE in
    // hub-protocol.api-check.ts (the KIND_COVERAGE pattern — adding a member breaks the build).
    assert.strictEqual(isClientMsg({ t: 'presence', visible: true }), true);
    assert.strictEqual(isClientMsg({ t: 'leader-claim' }), true);
    assert.strictEqual(isClientMsg({ t: 'leader-claim', extra: 1 }), true, 'structural: extra fields ride');
  });
});

describe('hub-protocol — the door refuses every malformed variant (the worker never crashes)', () => {
  const REFUSED = [
    ['null', null],
    ['number', 42],
    ['string', 'hello'],
    ['array', [HELLO]],
    ['empty object', {}],
    ['unknown t', { ...HELLO, t: 'nope' }],
    ['hello missing v', (() => { const { v, ...rest } = HELLO; return rest; })()],
    ['hello v fractional', { ...HELLO, v: 1.5 }],
    ['hello v negative', { ...HELLO, v: -1 }],
    ['hello missing ctxId', (() => { const { ctxId, ...rest } = HELLO; return rest; })()],
    ['hello ctxId empty', { ...HELLO, ctxId: '' }],
    ['hello ctxId non-string', { ...HELLO, ctxId: 9 }],
    ['hello buildSeq negative', { ...HELLO, buildSeq: -1 }],
    ['hello buildSeq fractional', { ...HELLO, buildSeq: 2.5 }],
    ['hello buildId non-string', { ...HELLO, buildId: 7 }],
    ['hello lastSeenRev missing', (() => { const { lastSeenRev, ...rest } = HELLO; return rest; })()],
    ['hello lastSeenRev negative', { ...HELLO, lastSeenRev: -3 }],
    ['submit missing seq', { t: 'submit', cmd: CMDS[0] }],
    ['submit seq negative', { ...SUBMIT, seq: -1 }],
    ['submit seq fractional', { ...SUBMIT, seq: 0.5 }],
    ['submit seq string', { ...SUBMIT, seq: '4' }],
    ['submit cmd missing', { t: 'submit', seq: 4 }],
    ['submit cmd null', { ...SUBMIT, cmd: null }],
    ['submit cmd unshaped', { ...SUBMIT, cmd: { seq: 1 } }],
  ];
  for (const [name, msg] of REFUSED) {
    test(`refused: ${name}`, () => {
      assert.strictEqual(isClientMsg(msg), false);
    });
  }
});

describe('hub-protocol — the command door refuses shells the closed union rejects', () => {
  const BAD = [
    ['null', null],
    ['primitive', 3],
    ['kind missing', { scope: STRUCTURAL }],
    ['kind non-string', { kind: 4, scope: STRUCTURAL }],
    ['scope missing', { kind: 'move-float' }],
    ['scope null', { kind: 'move-float', scope: null }],
    ['scope.structural missing', { kind: 'move-float', scope: { paneIds: [] } }],
    ['scope.structural non-bool', { kind: 'move-float', scope: { paneIds: [], structural: 1 } }],
    ['scope.paneIds missing', { kind: 'move-float', scope: { structural: false } }],
    ['scope.paneIds non-array', { kind: 'move-float', scope: { paneIds: 'pane:f', structural: false } }],
    ['scope.paneIds non-string entry', { kind: 'move-float', scope: { paneIds: [42], structural: false } }],
  ];
  for (const [name, cmd] of BAD) {
    test(`unshaped: ${name}`, () => {
      assert.strictEqual(isCommandShaped(cmd), false);
      assert.strictEqual(isClientSubmit({ t: 'submit', seq: 1, cmd }), false);
    });
  }

  test('an UNKNOWN kind is REFUSED even with a valid scope (seal p2 CRITICAL: the reducer’s exhaustiveness default passes it through as state)', () => {
    assert.strictEqual(isCommandShaped({ kind: 'not-a-real-command', scope: STRUCTURAL }), false);
    assert.strictEqual(isCommandShaped({ kind: 'not-a-real-command', paneId: 'pane:x', scope: STRUCTURAL }), false);
  });
});

// ── the TOTAL per-kind door (seal p2 CRITICAL) ────────────────────────────────────────────────

const WS = defaultWorkspace();
const POSE = { anchorMode: 'viewport', zNorm: 0.5, billboard: true, keepAliveIfCulled: false, anchor: { kind: 'viewport', cellFracX: 0.5, cellFracY: 0.25 } };
const CHART_POSE = { anchorMode: 'chart', zNorm: -0.25, billboard: false, keepAliveIfCulled: true, anchor: { kind: 'chart', bar: 120, price: 45000.5 } };
const RECT = { x: 10, y: 20, w: 200, h: 150 };
const PR = { type: 'watch', contentRef: 'ref:watch', linkGroup: null, alwaysSolid: false };
/** one VALID exemplar per member of the closed union (completeness asserted below). */
const VALID = {
  'batch': { kind: 'batch', commands: [{ kind: 'close-pane', paneId: 'pane:x', scope: paneScope('pane:x') }], scope: STRUCTURAL },
  'split-with-pane': { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:b', paneId: 'pane:b', paneRecord: PR, scope: STRUCTURAL },
  'gutter-with-pane': { kind: 'gutter-with-pane', branchPath: [0], index: 1, newCellId: 'cell:g', paneId: 'pane:g', paneRecord: null, scope: STRUCTURAL },
  'wrap-root-with-pane': { kind: 'wrap-root-with-pane', side: 'start', newCellId: 'cell:w', paneId: 'pane:w', paneRecord: PR, scope: STRUCTURAL },
  'dock-as-tab': { kind: 'dock-as-tab', paneId: 'pane:d', toCellId: 'cell:main', index: null, makeActive: true, paneRecord: null, scope: STRUCTURAL },
  'float-pane': { kind: 'float-pane', paneId: 'pane:f', rect: RECT, z: 3, pinned: false, paneRecord: PR, index: null, scope: paneScope('pane:f') },
  'lift-spatial': { kind: 'lift-spatial', paneId: 'pane:s', placement: POSE, paneRecord: null, index: 0, scope: paneScope('pane:s') },
  'stash-pane': { kind: 'stash-pane', paneId: 'pane:x', lastRect: RECT, index: null, scope: STRUCTURAL },
  'close-pane': { kind: 'close-pane', paneId: 'pane:x', scope: STRUCTURAL },
  'close-cell': { kind: 'close-cell', cellId: 'cell:b', scope: STRUCTURAL },
  'move-tab': { kind: 'move-tab', paneId: 'pane:x', toCellId: 'cell:b', index: 2, makeActive: false, scope: STRUCTURAL },
  'set-active-tab': { kind: 'set-active-tab', cellId: 'cell:b', paneId: 'pane:x', scope: paneScope('pane:x') },
  'move-float': { kind: 'move-float', paneId: 'pane:f', rect: RECT, scope: paneScope('pane:f') },
  'set-float-z': { kind: 'set-float-z', paneId: 'pane:f', z: 7, scope: paneScope('pane:f') },
  'pin-float': { kind: 'pin-float', paneId: 'pane:f', pinned: true, scope: paneScope('pane:f') },
  'update-spatial': { kind: 'update-spatial', paneId: 'pane:s', placement: CHART_POSE, scope: paneScope('pane:s') },
  'sash': { kind: 'sash', branchPath: [], seam: 0, deltaFraction: -0.25, scope: STRUCTURAL },
  'set-branch-weights': { kind: 'set-branch-weights', branchPath: [0], weights: [1, 2.5], scope: STRUCTURAL },
  'set-pane-meta': { kind: 'set-pane-meta', paneId: 'pane:x', linkGroup: 'g2', alwaysSolid: true, contentRef: 'ref:x', scope: paneScope('pane:x') },
  'set-maximized': { kind: 'set-maximized', paneId: null, scope: STRUCTURAL },
  'set-focused': { kind: 'set-focused', paneId: 'pane:x', scope: paneScope('pane:x') },
  'set-slot-entries': { kind: 'set-slot-entries', slotId: 'top', entries: [{ uid: 'u1', item: 'it', options: null }], scope: STRUCTURAL },
  'set-slot-flow': { kind: 'set-slot-flow', slotId: 'top', mode: 'scroll', scope: STRUCTURAL },
  'add-workspace': { kind: 'add-workspace', name: 'W2', layout: WS, makeActive: false, index: null, scope: STRUCTURAL },
  'remove-workspace': { kind: 'remove-workspace', name: 'W2', scope: STRUCTURAL },
  'rename-workspace': { kind: 'rename-workspace', from: 'W2', to: 'W3', scope: STRUCTURAL },
  'switch-workspace': { kind: 'switch-workspace', name: 'W2', scope: STRUCTURAL },
  'set-thumb': { kind: 'set-thumb', name: 'W2', thumbRef: null, scope: STRUCTURAL },
  'replace-layout': { kind: 'replace-layout', layout: WS, scope: STRUCTURAL },
  // §13 S4-2 window commands
  'detach-pane': { kind: 'detach-pane', paneId: 'pane:f', toWindow: 'ctx-w1', rect: RECT, z: 2, index: null, from: { kind: 'float', rect: RECT, z: 1, pinned: false }, scope: STRUCTURAL },
  'redock-pane': { kind: 'redock-pane', paneId: 'pane:f', to: { kind: 'float', rect: RECT, z: 2, pinned: false, index: null }, scope: STRUCTURAL },
  'close-window': { kind: 'close-window', ctxId: 'ctx-w1', panes: 'refloat', closed: { splitTree: null, floats: [{ id: 'pane:f', x: 1, y: 2, w: 30, h: 40, z: 1, pinned: false }], spatial: [], focused: null }, scope: STRUCTURAL },
};
/** command fields the union declares OPTIONAL — exempt from the deletion matrix. */
const OPTIONAL = { 'set-pane-meta': ['contentRef'] };

describe('hub-protocol — per-kind VALID exemplars (union completeness)', () => {
  test('the exemplar table covers the whole closed union', () => {
    assert.strictEqual(Object.keys(VALID).length, 32);
  });
  for (const [kind, cmd] of Object.entries(VALID)) {
    test(`accepted: ${kind}`, () => {
      assert.strictEqual(isCommandShaped(cmd), true);
    });
  }
});

describe('hub-protocol — the deletion matrix (every required field is load-bearing)', () => {
  for (const [kind, cmd] of Object.entries(VALID)) {
    const optional = OPTIONAL[kind] ?? [];
    for (const field of Object.keys(cmd)) {
      if (optional.includes(field)) continue;
      test(`refused: ${kind} without ${field}`, () => {
        const { [field]: _dropped, ...rest } = cmd;
        assert.strictEqual(isCommandShaped(rest), false);
      });
    }
  }
  test('the declared-optional field really is optional (set-pane-meta.contentRef)', () => {
    const { contentRef: _c, ...rest } = VALID['set-pane-meta'];
    assert.strictEqual(isCommandShaped(rest), true);
  });

  // ── seal p18: ONE LEVEL DEEPER, into the NESTED discriminated unions ─────────────────────
  // The matrix above locks every FIRST-LEVEL field of every kind — which is why every
  // pre-S4-2 value guard is armed. But the S4-2 kinds are the ONLY members of the closed
  // union carrying a nested discriminated payload (`from`, `to`): the matrix deletes them
  // WHOLESALE and never reaches their MEMBERS, so 9 of the 14 inner guards had no witness.
  // The consequence is not theoretical: a `to.z` that is not a number passes the door,
  // APPLIES, and the lint is blind (redock-pane carries no verbatim payload) — so the poison
  // commits, rebroadcasts, journals and persists, while every window's hydration door then
  // REFUSES the welcome. That is the seal-p8 bomb class, entering by the wire this time.
  // Extending the MECHANISM (not patching the instances) is what keeps the class closed.
  const NESTED = {
    'detach-pane.from(cell)': [VALID['detach-pane'], 'from', { kind: 'cell', cellId: 'cell:b', index: 0, wasActive: true }],
    'detach-pane.from(float)': [VALID['detach-pane'], 'from', { kind: 'float', rect: RECT, z: 2, pinned: true }],
    'detach-pane.from(spatial)': [VALID['detach-pane'], 'from', { kind: 'spatial', placement: POSE }],
    'redock-pane.to(float)': [VALID['redock-pane'], 'to', { kind: 'float', rect: RECT, z: 2, pinned: false, index: null }],
    'redock-pane.to(cell)': [VALID['redock-pane'], 'to', { kind: 'cell', toCellId: 'cell:b', index: 0, makeActive: true }],
    'close-window.closed': [VALID['close-window'], 'closed', { splitTree: null, floats: [], spatial: [], focused: null }],
  };
  for (const [label, [base, field, payload]] of Object.entries(NESTED)) {
    test(`nested arm is sound: ${label}`, () => {
      assert.strictEqual(isCommandShaped({ ...base, [field]: payload }), true, `${label}: the exemplar itself must pass`);
    });
    for (const inner of Object.keys(payload)) {
      if (inner === 'kind') continue;                       // the discriminant: dropping it selects no arm (covered)
      test(`refused: ${label} without ${inner}`, () => {
        const { [inner]: _d, ...pruned } = payload;
        assert.strictEqual(isCommandShaped({ ...base, [field]: pruned }), false, `${label}.${inner} must be load-bearing`);
      });
      test(`refused: ${label} with a WRONG-TYPED ${inner}`, () => {
        // a value of the wrong PRIMITIVE type — the guard must reject the type, not just the
        // absence (a `z: 'boom'` is what actually reaches the canonical lane otherwise).
        // Nullable fields need an EXPLICIT wrong value: their union decides what is wrong
        // (`index` is null|uint so a STRING is wrong; `focused` is null|safeId so a NUMBER is).
        const WRONG_NULLABLE = { focused: 42, index: 'boom', splitTree: 'boom' };
        const wrong = payload[inner] === null ? (WRONG_NULLABLE[inner] ?? 'boom')
          : typeof payload[inner] === 'boolean' ? 'yes'
            : typeof payload[inner] === 'number' ? 'boom'
              : typeof payload[inner] === 'string' ? 42
                : 'boom';
        assert.strictEqual(isCommandShaped({ ...base, [field]: { ...payload, [inner]: wrong } }), false,
          `${label}.${inner} must reject a ${typeof wrong}`);
      });
    }
  }
  test('seal p18: non-finite numbers inside a nested payload refuse (the lane would carry Infinity)', () => {
    const RD2 = VALID['redock-pane'];
    assert.strictEqual(isCommandShaped({ ...RD2, to: { kind: 'float', rect: { ...RECT, w: Infinity }, z: 1, pinned: false, index: null } }), false);
    assert.strictEqual(isCommandShaped({ ...RD2, to: { kind: 'float', rect: RECT, z: Number.NaN, pinned: false, index: null } }), false);
    const D2 = VALID['detach-pane'];
    assert.strictEqual(isCommandShaped({ ...D2, from: { kind: 'spatial', placement: { ...POSE, zNorm: Number.NaN } } }), false);
    assert.strictEqual(isCommandShaped({ ...D2, from: { kind: 'cell', cellId: '__proto__', index: 0, wasActive: true } }), false,
      'a RESERVED id inside a nested payload refuses like everywhere else');
  });
});

describe('hub-protocol — targeted type breaks (finite numbers, literal enums, deep payloads)', () => {
  const BROKEN = [
    ['NaN rect coordinate', { ...VALID['float-pane'], rect: { ...RECT, x: NaN } }],
    ['Infinity z', { ...VALID['set-float-z'], z: Infinity }],
    ['weights with a string', { ...VALID['set-branch-weights'], weights: [1, 'x'] }],
    ['direction outside the enum', { ...VALID['split-with-pane'], direction: 'up' }],
    ['side outside the enum', { ...VALID['wrap-root-with-pane'], side: 'middle' }],
    ['slot-flow mode outside the enum', { ...VALID['set-slot-flow'], mode: 'shrink' }],
    ['pose anchorMode outside the enum', { ...VALID['lift-spatial'], placement: { ...POSE, anchorMode: 'weird' } }],
    ['pose anchor fields mismatching its kind', { ...VALID['update-spatial'], placement: { ...CHART_POSE, anchor: { kind: 'chart', cellFracX: 0.5, cellFracY: 0.5 } } }],
    ['paneRecord missing alwaysSolid', { ...VALID['float-pane'], paneRecord: { type: 'watch', contentRef: 'r', linkGroup: null } }],
    ['layout null', { ...VALID['replace-layout'], layout: null }],
    ['layout primitive', { ...VALID['replace-layout'], layout: 'garbage' }],
    ['layout empty object', { ...VALID['replace-layout'], layout: {} }],
    ['layout without panes', { ...VALID['replace-layout'], layout: (() => { const { panes: _p, ...r } = WS; return r; })() }],
    ['layout splitTree node of unknown kind', { ...VALID['add-workspace'], layout: { ...WS, splitTree: { root: { kind: 'weird' }, rootOrientation: 'row' } } }],
    ['layout float with boolean z', { ...VALID['replace-layout'], layout: { ...WS, floats: [{ id: 'pane:f', x: 1, y: 2, w: 3, h: 4, z: true, pinned: false }] } }],
    ['layout stash lastCellByTemplate with non-string value', { ...VALID['replace-layout'], layout: { ...WS, stash: [{ id: 'pane:x', lastRect: null, thumbRef: null, lastCellByTemplate: { a: 5 } }] } }],
    ['layout.slots as ARRAY (a Record surface — seal p7)', { ...VALID['replace-layout'], layout: { ...WS, slots: [[{ uid: 'u1', item: 'it', options: null }]] } }],
    ['layout.panes as ARRAY (with a numeric tree member id)', { ...VALID['replace-layout'], layout: { ...WS, panes: [PR], splitTree: { rootOrientation: 'row', root: { kind: 'leaf', id: 'cell:main', group: { members: ['0'], active: '0' } } } } }],
    ['layout.slotFlow as ARRAY', { ...VALID['replace-layout'], layout: { ...WS, slotFlow: ['grow'] } }],
    ['entry options as ARRAY', { ...VALID['set-slot-entries'], entries: [{ uid: 'u1', item: 'it', options: ['x'] }] }],
    ['stash lastCellByTemplate as ARRAY', { ...VALID['replace-layout'], layout: { ...WS, stash: [{ id: 'pane:x', lastRect: null, thumbRef: null, lastCellByTemplate: ['cell:a'] }] } }],
    ['batch smuggling an unknown kind', { kind: 'batch', commands: [{ kind: 'nope', scope: STRUCTURAL }], scope: STRUCTURAL }],
    ['batch with non-array commands', { kind: 'batch', commands: 'x', scope: STRUCTURAL }],
    ['batch member missing its scope', { kind: 'batch', commands: [{ kind: 'close-pane', paneId: 'pane:x' }], scope: STRUCTURAL }],
  ];
  for (const [name, cmd] of BROKEN) {
    test(`refused: ${name}`, () => {
      assert.strictEqual(isCommandShaped(cmd), false);
      assert.strictEqual(isClientSubmit({ t: 'submit', seq: 1, cmd }), false);
    });
  }

  test('batch nesting: 8 layers pass, 9 refuse (the door’s stack is capped, not the reducer’s)', () => {
    const wrap = (cmd, layers) => (layers === 0 ? cmd : wrap({ kind: 'batch', commands: [cmd], scope: STRUCTURAL }, layers - 1));
    const leaf = { kind: 'close-pane', paneId: 'pane:x', scope: STRUCTURAL };
    assert.strictEqual(isCommandShaped(wrap(leaf, 8)), true);
    assert.strictEqual(isCommandShaped(wrap(leaf, 9)), false);
  });
});

describe('hub-protocol — the door is prototype-proof (seal p3)', () => {
  // EVERY Object.prototype member name as a kind: the bare CMD_DOOR index would resolve
  // 'constructor'/'toString' into truthy garbage and make 'valueOf' THROW on the bare call —
  // hasOwn refuses them all, without throwing (the assert executing IS the no-throw proof).
  for (const kind of Object.getOwnPropertyNames(Object.prototype)) {
    test(`refused kind (inherited, never resolved): ${kind}`, () => {
      assert.strictEqual(isCommandShaped({ kind, scope: STRUCTURAL }), false);
      assert.strictEqual(isCommandShaped({ kind, paneId: 'pane:x', scope: STRUCTURAL }), false);
    });
  }

  // reserved ENTITY IDS: `rec[id] === undefined` existence guards in the sealed reducer lie
  // for absent-but-inherited keys — the door refuses them wherever an id names an entity.
  const PROTO_IDS = [
    ['set-maximized paneId', { ...VALID['set-maximized'], paneId: '__proto__' }],
    ['set-focused paneId', { ...VALID['set-focused'], paneId: 'toString' }],
    ['set-pane-meta paneId', { ...VALID['set-pane-meta'], paneId: 'constructor' }],
    ['float-pane paneId', { ...VALID['float-pane'], paneId: 'valueOf' }],
    ['close-cell cellId', { ...VALID['close-cell'], cellId: 'hasOwnProperty' }],
    ['set-slot-entries slotId', { ...VALID['set-slot-entries'], slotId: '__proto__' }],
    ['scope.paneIds entry', { ...VALID['move-float'], scope: { paneIds: ['__proto__'], structural: false } }],
    ['splitTree leaf id', { ...VALID['replace-layout'], layout: { ...WS, splitTree: { rootOrientation: 'row', root: { kind: 'leaf', id: 'constructor', group: { members: ['pane:x'], active: 'pane:x' } } } } }],
    ['tab group member', { ...VALID['replace-layout'], layout: { ...WS, splitTree: { rootOrientation: 'row', root: { kind: 'leaf', id: 'cell:main', group: { members: ['toString'], active: 'toString' } } } } }],
    ['panes record OWN __proto__ key', { ...VALID['replace-layout'], layout: { ...WS, panes: JSON.parse('{"__proto__":{"type":"p","contentRef":"r","linkGroup":null,"alwaysSolid":false}}') } }],
  ];
  for (const [name, cmd] of PROTO_IDS) {
    test(`refused reserved id: ${name}`, () => {
      assert.strictEqual(isCommandShaped(cmd), false);
    });
  }

  test('legitimate dispatch-minted ids stay accepted (the reserved set never collides)', () => {
    assert.strictEqual(isCommandShaped({ ...VALID['set-maximized'], paneId: 'pane:chart-main' }), true);
    assert.strictEqual(isCommandShaped({ ...VALID['close-cell'], cellId: 'cell:main' }), true);
  });

  test('workspace NAMES are plain strings (seal p4): array-values compared by ===, never Record keys — the reserved set does not apply', () => {
    assert.strictEqual(isCommandShaped({ ...VALID['rename-workspace'], to: 'constructor' }), true);
    assert.strictEqual(isCommandShaped({ ...VALID['add-workspace'], name: 'toString' }), true);
    assert.strictEqual(isCommandShaped({ ...VALID['switch-workspace'], name: '__proto__' }), true);
  });
});

describe('hub-protocol — isLayoutStateShaped (S2 rider) & the ONE budgeted tree walk (both doors)', () => {
  const ST = (layout) => ({ version: 1, activeWorkspace: 'Défaut', workspaces: [{ name: 'Défaut', thumbRef: null, layout }] });
  const deepWs = (depth) => {
    let node = { kind: 'leaf', id: 'cell:deep', group: { members: ['pane:x'], active: 'pane:x' } };
    for (let i = 0; i < depth; i++) node = { kind: 'branch', children: [{ weight: 1, node }] };
    return { ...WS, splitTree: { rootOrientation: 'row', root: node } };
  };

  test('the real default state passes; garbage shells refuse', () => {
    assert.strictEqual(isLayoutStateShaped(ST(WS)), true);
    for (const [name, bad] of [
      ['null', null],
      ['primitive', 7],
      ['empty object', {}],
      ['pwned shell', { pwned: true }],
      ['version missing', { activeWorkspace: 'x', workspaces: [] }],
      ['workspaces non-array', { version: 1, activeWorkspace: 'x', workspaces: {} }],
      ['workspace without layout', { version: 1, activeWorkspace: 'x', workspaces: [{ name: 'x', thumbRef: null }] }],
      ['layout as array', { version: 1, activeWorkspace: 'x', workspaces: [{ name: 'x', thumbRef: null, layout: [] }] }],
    ]) {
      assert.strictEqual(isLayoutStateShaped(bad), false, name);
    }
  });

  test('ONE budgeted walk for BOTH doors: a deep GROWN workspace hydrates AND rides a command at any depth (seal p13 — no depth cap, the reducer never emits cycles/DAGs)', () => {
    assert.strictEqual(isLayoutStateShaped(ST(deepWs(40))), true, 'incremental growth must hydrate new windows');
    assert.strictEqual(isLayoutStateShaped(ST(deepWs(2000))), true, 'the iterative walk is stack-safe at any depth');
    // seal p13: the command door is the SAME budgeted walk now — a legitimately deep tree
    // an undo could replace-layout is accepted (the depth cap was semantically wrong, p7)
    assert.strictEqual(isCommandShaped({ kind: 'replace-layout', layout: deepWs(40), scope: STRUCTURAL }), true, 'a deep command-carried tree is legitimate (undo → replace-layout)');
    assert.strictEqual(isCommandShaped({ kind: 'replace-layout', layout: deepWs(2000), scope: STRUCTURAL }), true, 'and stack-safe at any depth');
    assert.strictEqual(isLayoutStateShaped(ST({ ...WS, splitTree: { rootOrientation: 'row', root: { kind: 'weird' } } })), false, 'the walk still refuses junk nodes');
  });

  test('seal p13 HIGH: a shared-node diamond DAG carried by a COMMAND refuses at the budget — never the 2^height blow-up of a recursive depth-cap walk', () => {
    // a VALID diamond of height 20: every node valid (no short-circuit), each shared child
    // visited 2× per parent ⇒ 2^20 ≈ 1M paths. The recursive depth-cap walk (cap 32 > 20)
    // returns TRUE after ~1M calls; the budgeted iterative walk hits the 100k POP budget and
    // returns FALSE. The RESULT differs, so asserting FALSE kills a recursive-walk mutant on
    // VALUE — no wall-clock assertion (the house timing lint forbids one in a hermetic test).
    const diamond = (h) => {
      let node = { kind: 'leaf', id: 'cell:d', group: { members: ['pane:x'], active: 'pane:x' } };
      for (let i = 0; i < h; i++) { const shared = { weight: 1, node }; node = { kind: 'branch', children: [shared, shared] }; }
      return node;
    };
    const cmd = { kind: 'replace-layout', layout: { ...WS, splitTree: { rootOrientation: 'row', root: diamond(20) } }, scope: STRUCTURAL };
    assert.strictEqual(isCommandShaped(cmd), false, 'the diamond DAG refuses at the node budget (a recursive walk would return true)');
    // the SUBMIT door (S1 hub) shares isCommandShaped — same protection, no wedged SharedWorker
    assert.strictEqual(isClientSubmit({ t: 'submit', seq: 1, cmd }), false);
  });

  test('seal p10 MED: the state walk TERMINATES on everything — diamond DAGs and cyclic roots refuse at the node budget', () => {
    // a shared-node diamond DAG FIRST (mutant-friendly ordering: without the budget this
    // one still RETURNS — as a wrong `true` — so the kill-check reds fast instead of
    // wedging the battery on the cycle below)
    let node = { kind: 'leaf', id: 'cell:d', group: { members: ['pane:x'], active: 'pane:x' } };
    for (let i = 0; i < 22; i++) {
      const shared = { weight: 1, node };
      node = { kind: 'branch', children: [shared, shared] };
    }
    assert.strictEqual(isLayoutStateShaped(ST({ ...WS, splitTree: { rootOrientation: 'row', root: node } })), false, 'diamond blow-up refused at the budget');
    // a forged CYCLIC root: the un-budgeted walk would never return (a wedged trading window)
    const cyc = { kind: 'branch', children: [] };
    cyc.children.push({ weight: 1, node: cyc });
    assert.strictEqual(isLayoutStateShaped(ST({ ...WS, splitTree: { rootOrientation: 'row', root: cyc } })), false, 'cycle refused (the assert returning IS the termination proof)');
    // a HIGH-FANOUT cycle (seal p12): the pop budget alone would OOM the frontier
    // (~fanout pushes per pop) before ever firing — the frontier bound refuses in ms
    const wide = { kind: 'branch', children: [] };
    wide.children.length = 0;
    for (let i = 0; i < 50000; i++) wide.children.push({ weight: 1, node: wide });
    assert.strictEqual(isLayoutStateShaped(ST({ ...WS, splitTree: { rootOrientation: 'row', root: wide } })), false, 'wide cycle refused at the frontier bound');
    // the pure reducer can only emit true trees — those stay under the budget at any depth
    assert.strictEqual(isLayoutStateShaped(ST(deepWs(2000))), true, 'legitimate deep chains still hydrate');
  });
});

// ── §13 S4-2 — window-command doors & the satellites state rider ──────────────────────────────

describe('hub-protocol — S4-2 window doors (reserved ids, closed enums, union arms, satellites rider)', () => {
  const D = VALID['detach-pane'];
  const RD = VALID['redock-pane'];
  const CW = VALID['close-window'];
  const SAT = { splitTree: null, floats: [], spatial: [{ id: 'pane:s', ...POSE }], focused: 'pane:s' };

  test("reserved window ids refuse: 'root' and every Object.prototype member", () => {
    assert.strictEqual(isCommandShaped({ ...D, toWindow: 'root' }), false);
    assert.strictEqual(isCommandShaped({ ...D, toWindow: '__proto__' }), false);
    assert.strictEqual(isCommandShaped({ ...D, toWindow: 'constructor' }), false);
    assert.strictEqual(isCommandShaped({ ...CW, ctxId: 'root' }), false);
    assert.strictEqual(isCommandShaped({ ...CW, ctxId: 'valueOf' }), false);
  });

  test('detach-pane: from arms validate exactly (cell uint index, float finite, spatial pose); foreign kind refuses', () => {
    assert.strictEqual(isCommandShaped({ ...D, from: { kind: 'cell', cellId: 'cell:b', index: 0, wasActive: true } }), true);
    assert.strictEqual(isCommandShaped({ ...D, from: { kind: 'spatial', placement: POSE } }), true);
    assert.strictEqual(isCommandShaped({ ...D, from: { kind: 'cell', cellId: 'cell:b', index: -1, wasActive: true } }), false, 'negative index');
    assert.strictEqual(isCommandShaped({ ...D, from: { kind: 'cell', cellId: 'cell:b', index: 1.5, wasActive: true } }), false, 'fractional index');
    assert.strictEqual(isCommandShaped({ ...D, from: { kind: 'float', rect: { ...RECT, w: Infinity }, z: 1, pinned: false } }), false, 'non-finite rect');
    assert.strictEqual(isCommandShaped({ ...D, from: { kind: 'stash' } }), false, 'no stash arm');
    assert.strictEqual(isCommandShaped({ ...D, rect: { ...RECT, x: NaN } }), false, 'NaN arrival rect');
  });

  test('redock-pane: both to arms validate; foreign kind and half-shapes refuse', () => {
    assert.strictEqual(isCommandShaped({ ...RD, to: { kind: 'cell', toCellId: 'cell:b', index: null, makeActive: true } }), true);
    assert.strictEqual(isCommandShaped({ ...RD, to: { kind: 'cell', toCellId: '__proto__', index: null, makeActive: true } }), false, 'reserved cell id');
    assert.strictEqual(isCommandShaped({ ...RD, to: { kind: 'spatial', placement: POSE } }), false, 'no spatial arm');
    assert.strictEqual(isCommandShaped({ ...RD, to: { kind: 'float', rect: RECT, z: 1, pinned: false } }), false, 'float arm requires index (null = append, but PRESENT)');
  });

  test("close-window: the panes policy is the closed enum; closed must be a sound SatelliteState", () => {
    assert.strictEqual(isCommandShaped({ ...CW, panes: 'stash', closed: SAT }), true);
    assert.strictEqual(isCommandShaped({ ...CW, panes: 'discard' }), false, 'foreign policy');
    assert.strictEqual(isCommandShaped({ ...CW, closed: { ...SAT, splitTree: 'garbage' } }), false);
    assert.strictEqual(isCommandShaped({ ...CW, closed: { ...SAT, floats: {} } }), false, 'lanes are arrays');
    assert.strictEqual(isCommandShaped({ ...CW, closed: { ...SAT, focused: 42 } }), false);
    // seal p9: the splitTree KEY must be PRESENT (null = a legal floats-only window). Absent is
    // the exact shape seal p8 proved to be a lens bomb on the disk path — the wire door is what
    // keeps it off the wire, and close-window's payload is NOT lint-gated at the hub.
    const { splitTree: _dropTree, ...noTree } = SAT;
    assert.strictEqual(isCommandShaped({ ...CW, closed: noTree }), false, 'an ABSENT splitTree container refuses');
  });

  test('seal p18: EVERY insertion index is a uint at the door — the twins are all aligned', () => {
    // Measured: before this, the door accepted `index: 0.5` for float-pane/lift-spatial/
    // stash-pane/dock-as-tab/move-tab/add-workspace while the REDUCER refused it
    // (« non-integer insertion index »). p15 closed detach/redock for a closure reason; the
    // rest stayed loose, which is the twin-asymmetry gisement. An index is an array position:
    // one law everywhere, and the wire refuses what the reducer would refuse anyway.
    // seal p19: `gutter-with-pane` is the SEVENTH insertion index — the previous list said
    // « EVERY » while missing it, which is exactly the twin-asymmetry this witness exists to
    // close. Its only producer feeds a loop index (a uint), so nothing legitimate shrinks.
    const withIndex = ['float-pane', 'lift-spatial', 'stash-pane', 'dock-as-tab', 'move-tab', 'add-workspace', 'gutter-with-pane'];
    // `gutter-with-pane` is the one whose index is REQUIRED: a gutter insertion names a seam,
    // there is no « append » semantic — so `null` is refused there and accepted everywhere else.
    const APPENDABLE = new Set(['float-pane', 'lift-spatial', 'stash-pane', 'dock-as-tab', 'move-tab', 'add-workspace']);
    for (const kind of withIndex) {
      const cmd = VALID[kind];
      for (const bad of [0.5, -1, Number.NaN, Infinity, '0']) {
        assert.strictEqual(isCommandShaped({ ...cmd, index: bad }), false, `${kind} index ${String(bad)}`);
      }
      for (const ok of [0, 4]) assert.strictEqual(isCommandShaped({ ...cmd, index: ok }), true, `${kind} index ${String(ok)}`);
      assert.strictEqual(isCommandShaped({ ...cmd, index: null }), APPENDABLE.has(kind), `${kind} index null (append allowed: ${APPENDABLE.has(kind)})`);
    }
  });

  test('seal p15: the index doors are TWINS — the door is CLOSED UNDER INVERSION', () => {
    // §13bis re-submits every inverse as an ORDINARY command over the same wire, so a command
    // the door accepts must never produce an inverse the door refuses. redock's inverse is the
    // only one that materializes its `from` from the COMMAND (graved (g): zero post-state
    // read), so the loose twin let a fractional index ride into isDetachedFrom's uint field.
    // Measured before the fix: forward accepted + applied + lint-clean, inverse rejected as
    // 'malformed' at the hub — an ungdoable gesture, with the local model already in redo.
    for (const bad of [0.5, -1, Number.NaN, Infinity, '0']) {
      assert.strictEqual(isCommandShaped({ ...RD, to: { kind: 'cell', toCellId: 'cell:b', index: bad, makeActive: true } }), false, `redock cell index ${String(bad)}`);
      assert.strictEqual(isCommandShaped({ ...RD, to: { kind: 'float', rect: RECT, z: 1, pinned: false, index: bad } }), false, `redock float index ${String(bad)}`);
      assert.strictEqual(isCommandShaped({ ...D, index: bad }), false, `detach arrival index ${String(bad)}`);
      assert.strictEqual(isCommandShaped({ ...D, from: { kind: 'cell', cellId: 'cell:b', index: bad, wasActive: true } }), false, `detach from.index ${String(bad)}`);
    }
    // the legal set is unchanged: null (append) and any non-negative integer
    for (const ok of [null, 0, 3]) {
      assert.strictEqual(isCommandShaped({ ...RD, to: { kind: 'cell', toCellId: 'cell:b', index: ok, makeActive: true } }), true, `redock cell index ${String(ok)}`);
      assert.strictEqual(isCommandShaped({ ...D, index: ok }), true, `detach arrival index ${String(ok)}`);
    }
  });

  test('isWorkspace satellites rider: absent/empty/sound pass; array, reserved keys, unsound entries refuse (both doors)', () => {
    const withSats = (satellites) => ({ kind: 'replace-layout', layout: { ...WS, satellites }, scope: STRUCTURAL });
    assert.strictEqual(isCommandShaped(withSats(undefined)), true, 'absent (the N=1 shape)');
    assert.strictEqual(isCommandShaped(withSats({})), true, 'empty record tolerated at the wire (absent ≡ {})');
    assert.strictEqual(isCommandShaped(withSats({ 'ctx-w1': SAT })), true, 'sound satellite');
    assert.strictEqual(isCommandShaped(withSats([SAT])), false, 'array-as-record refuses (seal p7 lesson)');
    assert.strictEqual(isCommandShaped(withSats({ root: SAT })), false, "the key 'root' aliases the main window");
    // the OWN-'__proto__' shape only JSON.parse/structuredClone can mint (an object LITERAL
    // '__proto__' key sets the prototype instead — zero own keys, a vacuous probe)
    const protoSats = JSON.parse(`{"__proto__": ${JSON.stringify(SAT)}}`);
    assert.deepStrictEqual(Object.keys(protoSats), ['__proto__'], 'the probe really carries an OWN reserved key');
    assert.strictEqual(isCommandShaped(withSats(protoSats)), false, 'reserved key refuses');
    assert.strictEqual(isCommandShaped(withSats({ 'ctx-w1': { ...SAT, spatial: [{ id: 'pane:s', ...POSE, zNorm: NaN }] } })), false, 'non-finite pose refuses');
    const { splitTree: _noTree, ...treeless } = SAT;
    assert.strictEqual(isCommandShaped(withSats({ 'ctx-w1': treeless })), false, 'seal p9: an ABSENT splitTree container refuses (the p8 lens-bomb shape, kept off the wire)');
    // the STATE door shares the workspace judge — a welcome carrying satellites hydrates,
    // and the S2 tree budget covers satellite trees too (shared isSplitNode walk)
    const ST2 = (layout) => ({ version: 1, activeWorkspace: 'W', workspaces: [{ name: 'W', thumbRef: null, layout }] });
    assert.strictEqual(isLayoutStateShaped(ST2({ ...WS, satellites: { 'ctx-w1': SAT } })), true);
    const cyc = { kind: 'branch', children: [] };
    cyc.children.push({ weight: 1, node: cyc });
    assert.strictEqual(isLayoutStateShaped(ST2({ ...WS, satellites: { 'ctx-w1': { ...SAT, splitTree: { rootOrientation: 'row', root: cyc } } } })), false, 'a forged cyclic SATELLITE tree refuses at the shared budget');
    // seal p12: the satellite `floats` lane is validated ELEMENT BY ELEMENT — its ROOT twin
    // and its own `spatial` sibling were witnessed, it was not (an Array.isArray-only mutant
    // survived 751 tests). It is load-bearing: the welcome is hydrated WITHOUT a client-side
    // lint, so this door is the last net — a reserved id turns every `rec[id] === undefined`
    // guard into a lie (the P7-S1 class), and a null element raw-throws in the lens.
    for (const [label, bad] of [
      ['null element', null],
      ['id-less', { x: 1, y: 2, w: 3, h: 4, z: 1, pinned: false }],
      ['RESERVED id', { id: '__proto__', x: 1, y: 2, w: 3, h: 4, z: 1, pinned: false }],
      ['non-finite rect', { id: 'pane:x', x: Infinity, y: 2, w: 3, h: 4, z: 1, pinned: false }],
      ['non-finite z', { id: 'pane:x', x: 1, y: 2, w: 3, h: 4, z: NaN, pinned: false }],
      ['pinned not boolean', { id: 'pane:x', x: 1, y: 2, w: 3, h: 4, z: 1, pinned: 1 }],
    ]) {
      const rotten = { ...SAT, floats: [bad] };
      assert.strictEqual(isCommandShaped(withSats({ 'ctx-w1': rotten })), false, `${label}: refused by the replace-layout door`);
      assert.strictEqual(isCommandShaped({ ...CW, closed: rotten }), false, `${label}: refused by close-window.closed`);
      assert.strictEqual(isLayoutStateShaped(ST2({ ...WS, satellites: { 'ctx-w1': rotten } })), false, `${label}: refused by the STATE door (the welcome's last net)`);
    }
  });

  test("S8 (seal p25): the ctxId namespace agrees on the EMPTY STRING — '' refuses at every twin door", () => {
    // Measured on HEAD before the fix: the command door ACCEPTED toWindow '', the reducer
    // applied it, lint was blind, hydration passed — a satellites[''] entry is a window NO
    // client can EVER adopt (isClientHello requires length > 0), recoverable only by
    // redock/close-window from another window. S4-3 is the slice that mints and consumes the
    // ctxId from the URL (?handoff= EMPTY would yield exactly ''), so the twin doors must
    // agree before that producer exists. One shared predicate (isWindowCtxId) closes all four
    // entries at once — the twin asymmetry becomes impossible by construction.
    assert.strictEqual(isCommandShaped({ ...D, toWindow: '' }), false, 'detach-pane.toWindow empty');
    assert.strictEqual(isCommandShaped({ ...CW, ctxId: '' }), false, 'close-window.ctxId empty');
    const withSats = (satellites) => ({ kind: 'replace-layout', layout: { ...WS, satellites }, scope: STRUCTURAL });
    assert.strictEqual(isCommandShaped(withSats({ '': SAT })), false, "satellites key '' (command door)");
    const ST2 = (layout) => ({ version: 1, activeWorkspace: 'W', workspaces: [{ name: 'W', thumbRef: null, layout }] });
    assert.strictEqual(isLayoutStateShaped(ST2({ ...WS, satellites: { '': SAT } })), false, "satellites key '' (state door)");
    // positive controls: the shapes are otherwise sound — a real ctx key passes every door
    assert.strictEqual(isCommandShaped({ ...D, toWindow: 'ctx-w1' }), true, 'positive control (detach)');
    assert.strictEqual(isCommandShaped({ ...CW, ctxId: 'ctx-w1' }), true, 'positive control (close-window)');
    assert.strictEqual(isCommandShaped(withSats({ 'ctx-w1': SAT })), true, 'positive control (satellites command door)');
    assert.strictEqual(isLayoutStateShaped(ST2({ ...WS, satellites: { 'ctx-w1': SAT } })), true, 'positive control (state door)');
  });
});

describe('S4-3 seal p37 — a branch weight is MAGNITUDE-bounded at both judges', () => {
  test('p37 HIGH: [MAX_VALUE, MAX_VALUE] weights are refused at the wire AND in the tree — the served state can never go door-false (silent hydration deadlock + layout destroyed at reboot)', async () => {
    const { isCommandShaped, isLayoutStateShaped } = await import('./hub-protocol.ts');
    const MAX = Number.MAX_VALUE;
    assert.strictEqual(isCommandShaped({ kind: 'set-branch-weights', branchPath: [], weights: [MAX, MAX], scope: { structural: true, paneIds: [] } }), false,
      'the wire judge bounds MAGNITUDE — type-only, ONE frame made the authoritative state serve [Infinity, 0]');
    assert.strictEqual(isCommandShaped({ kind: 'set-branch-weights', branchPath: [], weights: [1, 2.5], scope: { structural: true, paneIds: [] } }), true, 'ordinary weights pass');
    const { migrateFromLegacy } = await import('./layout-store.ts');
    const b = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    const ws0 = b.workspaces[0];
    const leaf = (id, pane) => ({ kind: 'leaf', id, group: { members: [pane], active: pane } });
    const REC = { type: 'panel', contentRef: 'r37', linkGroup: null, alwaysSolid: false };
    const rotten = { ...b, workspaces: [{ ...ws0, layout: { ...ws0.layout, splitTree: { rootOrientation: 'row', root: { kind: 'branch', children: [{ weight: 1e13, node: leaf('cell:x', 'pane:x') }] } }, panes: { ...ws0.layout.panes, 'pane:x': REC } } }] };
    assert.strictEqual(isLayoutStateShaped(rotten), false, 'the tree judge is the same law — an over-magnitude weight on disk triggers the rescue instead of being served');
  });
});

describe('S4-3 seal p38 — the weight law is a SUM law (survives the reducer arithmetic)', () => {
  test('p38 HIGH: the wire installs only CAP/2 and the tree judges the branch SUM — concentration by sash can never serve a door-false state', async () => {
    const { isCommandShaped, isLayoutStateShaped } = await import('./hub-protocol.ts');
    const { migrateFromLegacy, applyCommand, DEFAULT_CHART_CELL_ID } = await import('./layout-store.ts');
    assert.strictEqual(isCommandShaped({ kind: 'set-branch-weights', branchPath: [], weights: [1e12, 1e12], scope: { structural: true, paneIds: [] } }), false,
      'two at-the-bound weights refused at the WIRE — served, ONE ordinary drag concentrated 2×bound and every fresh window deadlocked silently');
    assert.strictEqual(isCommandShaped({ kind: 'set-branch-weights', branchPath: [], weights: [2e11, 2e11], scope: { structural: true, paneIds: [] } }), true, 'legitimate magnitudes pass');
    const b = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    const REC = { type: 'panel', contentRef: 'r38', linkGroup: null, alwaysSolid: false };
    const split = applyCommand(b, { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:b', paneId: 'pane:b', paneRecord: REC, scope: { structural: true, paneIds: [] } });
    const w = applyCommand(split, { kind: 'set-branch-weights', branchPath: [], weights: [2e11, 2e11], scope: { structural: true, paneIds: [] } });
    const s2 = applyCommand(w, { kind: 'sash', branchPath: [], seam: 0, deltaFraction: 1, scope: { structural: true, paneIds: [] } });
    assert.strictEqual(isLayoutStateShaped(s2), true, 'FULL concentration of an admitted sum stays door-TRUE — sash is sum-invariant, the tree cap can never be outrun');
    // and the TREE judge enforces the same sum law on raw disk bytes
    const ws2 = s2.workspaces[0];
    const overSum = { ...s2, workspaces: [{ ...ws2, layout: { ...ws2.layout, splitTree: { rootOrientation: 'row', root: { kind: 'branch', children: [{ weight: 8e11, node: ws2.layout.splitTree.root.children[0].node }, { weight: 8e11, node: ws2.layout.splitTree.root.children[1].node }] } } } }] };
    assert.strictEqual(isLayoutStateShaped(overSum), false, 'a branch whose SUM exceeds the cap is rot at the tree judge too — per-value alone, concentration re-opened p37');
  });
  test('p38 MED: closeLeaf grafting over an all-zero subtree EQUALIZES deterministically — never NaN into the authoritative state', async () => {
    const { isLayoutStateShaped } = await import('./hub-protocol.ts');
    const { migrateFromLegacy, applyCommand } = await import('./layout-store.ts');
    const b = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    const REC = { type: 'panel', contentRef: 'r38', linkGroup: null, alwaysSolid: false };
    const leaf = (id, pane) => ({ kind: 'leaf', id, group: { members: [pane], active: pane } });
    const tree = { rootOrientation: 'row', root: { kind: 'branch', children: [
      { weight: 1, node: leaf('cell:main', 'pane:main') },
      { weight: 1, node: { kind: 'branch', children: [{ weight: 1, node: leaf('cell:x', 'pane:x') }, { weight: 1, node: { kind: 'branch', children: [{ weight: 0, node: leaf('cell:h1', 'pane:h1') }, { weight: 0, node: leaf('cell:h2', 'pane:h2') }] } }] } },
    ] } };
    const ws0 = b.workspaces[0];
    const poison = { ...b, workspaces: [{ ...ws0, layout: { ...ws0.layout, splitTree: tree, panes: { 'pane:main': REC, 'pane:x': REC, 'pane:h1': REC, 'pane:h2': REC } } }] };
    assert.strictEqual(isLayoutStateShaped(poison), true, 'precondition: all-zero subtree is door-TRUE (sash stops make 0s legitimate, dirt pardoned by the bootDirt floor)');
    const closed = applyCommand(poison, { kind: 'close-cell', cellId: 'cell:x', scope: { structural: true, paneIds: [] } });
    assert.strictEqual(isLayoutStateShaped(closed), true, 'the graft division is belted like its twin — an ORDINARY close-cell used to graft NaN weights (door-false, hydration deadlock)');
  });
});

describe('S4-3 seal p39 — ADMISSION vs SERVICE, and the inversion slack', () => {
  test('p39 HIGH: every tree-INSTALLING path admits at most ADMIT_CAP — a Σ=CAP-exact replace-layout is refused (float sash is not sum-invariant: one ordinary drag served door-false)', async () => {
    const { isCommandShaped, isLayoutStateShaped } = await import('./hub-protocol.ts');
    const { migrateFromLegacy, applyCommand, DEFAULT_CHART_CELL_ID } = await import('./layout-store.ts');
    const b = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    const REC = { type: 'panel', contentRef: 'r39', linkGroup: null, alwaysSolid: false };
    const s = applyCommand(b, { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:b', paneId: 'pane:b', paneRecord: REC, scope: { structural: true, paneIds: [] } });
    const ws0 = s.workspaces[0];
    const kids = ws0.layout.splitTree.root.children;
    const mk = (w1, w2) => ({ kind: 'replace-layout', layout: { ...ws0.layout, splitTree: { rootOrientation: 'row', root: { kind: 'branch', children: [{ weight: w1, node: kids[0].node }, { weight: w2, node: kids[1].node }] } } }, scope: { structural: true, paneIds: [] } });
    assert.strictEqual(isCommandShaped(mk(6e11, 4e11)), false, 'Σ=CAP exact refused at the 3rd install site — admitted, one drag (1 ulp of Σ) served door-false: hydration deadlock + layout destroyed at reboot');
    assert.strictEqual(isCommandShaped(mk(2e11, 2e11)), true, 'legitimate sums pass');
    const applied = applyCommand(s, mk(2.5e11, 2.5e11));
    const sashed = applyCommand(applied, { kind: 'sash', branchPath: [], seam: 0, deltaFraction: -0.25, scope: { structural: true, paneIds: [] } });
    assert.strictEqual(isLayoutStateShaped(sashed), true, 'an ADMITTED state stays door-true under drift — the service cap keeps half the headroom');
    const aw = (w1, w2) => ({ kind: 'add-workspace', name: 'W39', layout: { ...ws0.layout, splitTree: { rootOrientation: 'row', root: { kind: 'branch', children: [{ weight: w1, node: kids[0].node }, { weight: w2, node: kids[1].node }] } } }, makeActive: false, index: null, scope: { structural: true, paneIds: [] } });
    assert.strictEqual(isCommandShaped(aw(6e11, 4e11)), false, 'the 2nd install site enforces the same admission');
    assert.strictEqual(isCommandShaped(aw(2e11, 2e11)), true);
  });
  test('p39 MED: the door is closed under INVERSION — the slack admits state drift, bounded (the recorded UNDO of a sash never rejects malformed)', async () => {
    const { isCommandShaped } = await import('./hub-protocol.ts');
    const HALF = 5e11;
    assert.strictEqual(isCommandShaped({ kind: 'set-branch-weights', branchPath: [], weights: [HALF / 2, HALF / 2 + 1], scope: { structural: true, paneIds: [] } }), true,
      'Σ = CAP/2 + 1 (state drift) passes — strict CAP/2 rejected the recorded undo after one ulp of drift (the p15 damage one storey lower)');
    assert.strictEqual(isCommandShaped({ kind: 'set-branch-weights', branchPath: [], weights: [HALF / 2, HALF / 2 + 2e6], scope: { structural: true, paneIds: [] } }), false,
      'the slack is BOUNDED (1e6 ≈ 1e10 drift gestures) — unbounded, the admission law dissolves');
  });
});

describe('S4-3 seal p40 — the admission walks EVERY axis (root AND satellites)', () => {
  test('p40 HIGH: a Σ=CAP-exact SATELLITE install is refused at both install sites — admitted, one ordinary close-cell served door-false and the detached window was DESTROYED at reboot', async () => {
    const { isCommandShaped } = await import('./hub-protocol.ts');
    const { migrateFromLegacy } = await import('./layout-store.ts');
    const b = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    const ws0 = b.workspaces[0];
    const REC = { type: 'panel', contentRef: 'r40', linkGroup: null, alwaysSolid: false };
    const leaf = (id, pane) => ({ kind: 'leaf', id, group: { members: [pane], active: pane } });
    const mkSat = (w1, w2) => ({ rootOrientation: 'row', root: { kind: 'branch', children: [{ weight: w1, node: leaf('cell:sa', 'pane:sa') }, { weight: w2, node: leaf('cell:sb', 'pane:sb') }] } });
    const layoutWith = (w1, w2) => ({ ...ws0.layout, panes: { ...ws0.layout.panes, 'pane:sa': REC, 'pane:sb': REC }, satellites: { 'win:sat1': { splitTree: mkSat(w1, w2), floats: [], spatial: [], focused: null } } });
    assert.strictEqual(isCommandShaped({ kind: 'replace-layout', layout: layoutWith(6e11, 4e11), scope: { structural: true, paneIds: [] } }), false,
      'the satellite axis has the SAME admission — p39 only walked the root tree (the p15 law: as wide on EVERY axis)');
    assert.strictEqual(isCommandShaped({ kind: 'replace-layout', layout: layoutWith(2e11, 2e11), scope: { structural: true, paneIds: [] } }), true, 'legitimate satellite sums pass');
    assert.strictEqual(isCommandShaped({ kind: 'add-workspace', name: 'W40', layout: layoutWith(6e11, 4e11), makeActive: false, index: null, scope: { structural: true, paneIds: [] } }), false, 'the 2nd install site too');
  });
});
