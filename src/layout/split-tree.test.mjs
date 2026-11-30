// src/layout/split-tree.test.mjs — P-LM wave-1 gate for the n-ary split tree (§22 split-tree
// family, tree half — px math gates the solver): orientation parity · the FULL 12-case split
// matrix ({row parent, column parent, root leaf} × {N,S,E,W}) · sum preservation + untouched
// neighbours + structural sharing · canonicalization (leaf replace, PARITY-SAFE grandchildren
// graft, root hoist + orientation flip, single-pass invariant) · closure proportionality ·
// gutter share s = min(1/(n+1), 1/3) + exact ratios + inverse property · sash clamp (zero-weight
// legitimate) · lint matrix (10 violation classes) · normalize idempotence · templates registry
// goldens + reading order · byte-golden serialization · immutability under deep-freeze ·
// seeded 10k-op fuzz (lint clean after EVERY op, leaf-count tracking, deterministic replay).
import { test, describe } from 'node:test';
import assert from 'node:assert';
import {
  orientationAt, flipOrientation, findLeaf, leaves, mapLeaf,
  splitLeaf, closeLeaf, insertAtGutter, transferWeight, normalizeTree, lintTree,
  TEMPLATE_SPECS, treeFromTemplate,
} from './split-tree.ts';

// ── Fixtures ──────────────────────────────────────────────────────────────────────────────────

const L = (id) => ({ kind: 'leaf', id, group: { members: [`p-${id}`], active: `p-${id}` } });
const single = () => ({ root: L('a'), rootOrientation: 'row' });
const rowAB = () => splitLeaf(single(), 'a', 'east', L('b'));       // row | (a*1 b*1)
const colAB = () => splitLeaf(single(), 'a', 'south', L('b'));      // column | (a*1 b*1)

// Compact structural signature: leaves by id, branches parenthesized with weights.
const sig = (tree) => {
  const walk = (node) => (node.kind === 'leaf' ? node.id : `(${node.children.map((c) => `${walk(c.node)}*${c.weight}`).join(' ')})`);
  return `${tree.rootOrientation}|${walk(tree.root)}`;
};

const deepFreeze = (v) => {
  if (typeof v === 'object' && v !== null && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze(v[k]);
  }
  return v;
};

// ── Orientation parity ────────────────────────────────────────────────────────────────────────

describe('split-tree — orientation by depth parity', () => {
  test('matrix: parity alternation from both roots + flip involution', () => {
    for (const [root, depth, expected] of [
      ['row', 0, 'row'], ['row', 1, 'column'], ['row', 2, 'row'], ['row', 5, 'column'],
      ['column', 0, 'column'], ['column', 1, 'row'], ['column', 4, 'column'],
    ]) {
      assert.strictEqual(orientationAt(root, depth), expected, `${root}@${depth}`);
    }
    assert.strictEqual(flipOrientation(flipOrientation('row')), 'row');
  });
});

// ── The 12-case split matrix ──────────────────────────────────────────────────────────────────

describe('split-tree — splitLeaf matrix (parent axis × direction)', () => {
  const cases = [
    // row parent (rowAB, split b): east/west parallel, north/south wrap
    ['row parent, west', rowAB, 'west', 'row|(a*1 c*0.5 b*0.5)'],
    ['row parent, east', rowAB, 'east', 'row|(a*1 b*0.5 c*0.5)'],
    ['row parent, north', rowAB, 'north', 'row|(a*1 (c*1 b*1)*1)'],
    ['row parent, south', rowAB, 'south', 'row|(a*1 (b*1 c*1)*1)'],
    // column parent (colAB, split b): north/south parallel, east/west wrap
    ['column parent, north', colAB, 'north', 'column|(a*1 c*0.5 b*0.5)'],
    ['column parent, south', colAB, 'south', 'column|(a*1 b*0.5 c*0.5)'],
    ['column parent, east', colAB, 'east', 'column|(a*1 (b*1 c*1)*1)'],
    ['column parent, west', colAB, 'west', 'column|(a*1 (c*1 b*1)*1)'],
    // root leaf: wrap at root, orientation SET by the direction's axis
    ['root leaf, west', single, 'west', 'row|(c*1 a*1)'],
    ['root leaf, east', single, 'east', 'row|(a*1 c*1)'],
    ['root leaf, north', single, 'north', 'column|(c*1 a*1)'],
    ['root leaf, south', single, 'south', 'column|(a*1 c*1)'],
  ];
  for (const [name, mk, dir, expected] of cases) {
    test(name, () => {
      const base = mk();
      const target = base.root.kind === 'leaf' ? 'a' : 'b';
      const out = splitLeaf(base, target, dir, L('c'));
      assert.strictEqual(sig(out), expected);
      assert.deepStrictEqual(lintTree(out), []);
    });
  }

  test('parallel split preserves the branch SUM and every other sibling exactly', () => {
    let t = rowAB();
    t = transferWeight(t, [], 0, 0.15);            // uneven weights: [1.3, 0.7]
    const before = t.root.children.map((c) => c.weight);
    const out = splitLeaf(t, 'b', 'east', L('c'));
    const w = out.root.children.map((c) => c.weight);
    assert.strictEqual(w[0], before[0], 'sibling a untouched');
    assert.strictEqual(w[1], before[1] / 2, 'target halves');
    assert.strictEqual(w[2], before[1] / 2, 'newcomer takes the other half');
  });

  test('splitting a ZERO-weight cell yields two zero halves — legitimate, min-cascade rescues at solve', () => {
    let t = rowAB();
    t = transferWeight(t, [], 0, 1);               // sash to the stop: [2, 0]
    const out = splitLeaf(t, 'b', 'east', L('c'));
    assert.strictEqual(sig(out), 'row|(a*2 b*0 c*0)');
    assert.deepStrictEqual(lintTree(out), []);
  });

  test('structural sharing: an untouched sibling SUBTREE keeps its reference', () => {
    const t = splitLeaf(rowAB(), 'b', 'north', L('c'));   // row | (a, (c b))
    const wrapped = t.root.children[1].node;
    const out = splitLeaf(t, 'a', 'west', L('d'));
    assert.strictEqual(out.root.children[2].node, wrapped, 'the (c b) subtree is the same object');
  });

  test('errors: duplicate new id / unknown target', () => {
    assert.throws(() => splitLeaf(rowAB(), 'a', 'east', L('b')), /already exists/);
    assert.throws(() => splitLeaf(rowAB(), 'zz', 'east', L('c')), /unknown cell 'zz'/);
  });
});

// ── closeLeaf: canonicalization ───────────────────────────────────────────────────────────────

describe('split-tree — closeLeaf and canonicalization', () => {
  test('plain removal: sibling RAW weights untouched (proportional regrowth at normalize)', () => {
    const t = {
      root: { kind: 'branch', children: [{ weight: 2, node: L('a') }, { weight: 3, node: L('b') }, { weight: 5, node: L('c') }] },
      rootOrientation: 'row',
    };
    const out = closeLeaf(t, 'b');
    assert.strictEqual(sig(out), 'row|(a*2 c*5)');
    const n = normalizeTree(out);
    assert.strictEqual(n.root.children[0].weight, 2 / 7, 'a:c ratio 2:5 preserved');
    assert.strictEqual(n.root.children[1].weight, 5 / 7);
  });

  test('survivor LEAF replaces its parent branch (at the grandparent)', () => {
    const t = splitLeaf(rowAB(), 'b', 'north', L('c'));   // row | (a*1, (c*1 b*1)*1)
    const out = closeLeaf(t, 'c');
    assert.strictEqual(sig(out), 'row|(a*1 b*1)', 'the wrap dissolved into its leaf');
    assert.deepStrictEqual(lintTree(out), []);
  });

  test('survivor BRANCH grafts its children into the GRANDPARENT (2-depth jump, parity-safe)', () => {
    let t = single();
    t = splitLeaf(t, 'a', 'east', L('b'));               // row | (a b)
    t = splitLeaf(t, 'b', 'south', L('c'));              // row | (a (b c))
    t = splitLeaf(t, 'c', 'east', L('d'));               // row | (a (b (c d)))
    assert.strictEqual(sig(t), 'row|(a*1 (b*1 (c*1 d*1)*1)*1)');
    const out = closeLeaf(t, 'b');
    assert.strictEqual(sig(out), 'row|(a*1 c*0.5 d*0.5)', 'grandchildren scaled to the dissolved slot');
    assert.deepStrictEqual(lintTree(out), []);
  });

  test('graft carries a BRANCH grandchild with its axis preserved (depth −2 = same parity)', () => {
    let t = single();
    t = splitLeaf(t, 'a', 'east', L('b'));
    t = splitLeaf(t, 'b', 'south', L('c'));
    t = splitLeaf(t, 'c', 'east', L('d'));
    t = splitLeaf(t, 'd', 'south', L('e'));              // row | (a (b (c (d e))))
    assert.strictEqual(sig(t), 'row|(a*1 (b*1 (c*1 (d*1 e*1)*1)*1)*1)');
    const out = closeLeaf(t, 'b');
    assert.strictEqual(sig(out), 'row|(a*1 c*0.5 (d*1 e*1)*0.5)',
      'the (d e) column moved from depth 3 to depth 1 — still a column, internals untouched');
    assert.deepStrictEqual(lintTree(out), []);
  });

  test('root collapse to a single LEAF: the leaf becomes the root, orientation unchanged', () => {
    const out = closeLeaf(rowAB(), 'b');
    assert.strictEqual(sig(out), 'row|a');
  });

  test('root collapse to a single BRANCH: hoist + FLIP rootOrientation (visuals exact)', () => {
    let t = rowAB();
    t = splitLeaf(t, 'a', 'south', L('c'));              // row | ((a c)*1 b*1)
    const out = closeLeaf(t, 'b');
    assert.strictEqual(sig(out), 'column|(a*1 c*1)', 'the hoisted column now reads as the root axis');
    assert.deepStrictEqual(lintTree(out), []);
  });

  test('single-pass invariant: no canonicalization ever leaves a single-child branch behind', () => {
    // Exhaustive: close EVERY cell of a 3-deep mixed tree, lint must be clean each time.
    let t = single();
    t = splitLeaf(t, 'a', 'east', L('b'));
    t = splitLeaf(t, 'b', 'south', L('c'));
    t = splitLeaf(t, 'c', 'east', L('d'));
    t = splitLeaf(t, 'a', 'north', L('e'));
    for (const leaf of leaves(t)) {
      const out = closeLeaf(t, leaf.id);
      assert.deepStrictEqual(lintTree(out), [], `closing ${leaf.id}`);
    }
  });

  test('degenerate 0:0: closing the only positive-weight sibling EQUALIZES the zero survivors', () => {
    const t = {
      root: { kind: 'branch', children: [{ weight: 2, node: L('a') }, { weight: 0, node: L('b') }, { weight: 0, node: L('c') }] },
      rootOrientation: 'row',
    };
    const out = closeLeaf(t, 'a');
    assert.strictEqual(sig(out), 'row|(b*1 c*1)', '0:0 has no proportions — equalized deterministically');
    assert.deepStrictEqual(lintTree(out), []);
    // and the non-degenerate path stays strictly untouched
    const out2 = closeLeaf(t, 'b');
    assert.strictEqual(sig(out2), 'row|(a*2 c*0)');
  });

  test('errors: sole remaining cell / unknown id', () => {
    assert.throws(() => closeLeaf(single(), 'a'), /cannot close the last remaining cell/);
    assert.throws(() => closeLeaf(rowAB(), 'zz'), /unknown cell 'zz'/);
  });
});

// ── Gutter insertion ──────────────────────────────────────────────────────────────────────────

describe('split-tree — insertAtGutter (s = min(1/(n+1), 1/3))', () => {
  test('n=2: newcomer takes 1/3; existing scale by 2/3 with EXACT mutual ratios', () => {
    const t = {
      root: { kind: 'branch', children: [{ weight: 2, node: L('a') }, { weight: 1, node: L('b') }] },
      rootOrientation: 'row',
    };
    const out = insertAtGutter(t, [], 1, L('n'));
    const w = out.root.children.map((c) => c.weight);
    assert.deepStrictEqual(out.root.children.map((c) => c.node.id), ['a', 'n', 'b']);
    assert.strictEqual(w[0], 2 * (1 - 1 / 3));
    assert.strictEqual(w[2], 1 * (1 - 1 / 3));
    assert.strictEqual(w[1], (1 / 3) * 3, 'the newcomer holds s·Σ');
    assert.ok(Math.abs(w[0] / w[2] - 2) < 1e-15, 'a:b stays exactly 2:1');
    assert.ok(Math.abs(w[0] + w[1] + w[2] - 3) < 1e-12, 'branch sum preserved');
  });

  test('n=3: the equal share 1/4 wins over the 1/3 cap', () => {
    const t = { root: { kind: 'branch', children: ['a', 'b', 'c'].map((id) => ({ weight: 1, node: L(id) })) }, rootOrientation: 'row' };
    const out = insertAtGutter(t, [], 2, L('n'));
    assert.strictEqual(out.root.children[2].weight, (1 / 4) * 3);
    assert.strictEqual(out.root.children[0].weight, 1 - 1 / 4);
  });

  test('container edges: index 0 and n are the §12 sixth drop class', () => {
    const before = insertAtGutter(rowAB(), [], 0, L('w'));
    assert.deepStrictEqual(before.root.children.map((c) => c.node.id), ['w', 'a', 'b']);
    const after = insertAtGutter(rowAB(), [], 2, L('e'));
    assert.deepStrictEqual(after.root.children.map((c) => c.node.id), ['a', 'b', 'e']);
  });

  test('inverse property: insert then close restores every fraction (≤1e-15)', () => {
    const t = {
      root: { kind: 'branch', children: [{ weight: 5, node: L('a') }, { weight: 2, node: L('b') }, { weight: 3, node: L('c') }] },
      rootOrientation: 'row',
    };
    const sum0 = 10;
    const frac0 = t.root.children.map((c) => c.weight / sum0);
    const round = closeLeaf(insertAtGutter(t, [], 1, L('n')), 'n');
    const sum1 = round.root.children.reduce((s, c) => s + c.weight, 0);
    round.root.children.forEach((c, i) => {
      assert.ok(Math.abs(c.weight / sum1 - frac0[i]) <= 1e-15, `fraction ${i} restored`);
    });
  });

  test('nested branch addressing by path', () => {
    const t = splitLeaf(rowAB(), 'b', 'north', L('c'));   // row | (a, (c b))
    const out = insertAtGutter(t, [1], 1, L('n'));
    assert.strictEqual(sig(out).startsWith('row|(a*1 (c*'), true);
    assert.deepStrictEqual(out.root.children[1].node.children.map((c) => c.node.id), ['c', 'n', 'b']);
  });

  test('errors: out-of-range index / duplicate id / leaf root has no gutters', () => {
    assert.throws(() => insertAtGutter(rowAB(), [], 3, L('n')), /out of \[0, 2\]/);
    assert.throws(() => insertAtGutter(rowAB(), [], -1, L('n')), /out of \[0, 2\]/);
    assert.throws(() => insertAtGutter(rowAB(), [], 1.5, L('n')), /out of/);
    assert.throws(() => insertAtGutter(rowAB(), [], 1, L('a')), /already exists/);
    assert.throws(() => insertAtGutter(single(), [], 0, L('n')), /does not address a branch/);
  });
});

// ── Sash transfer ─────────────────────────────────────────────────────────────────────────────

describe('split-tree — transferWeight (the sash primitive)', () => {
  test('moves δ·Σ between the two adjacent siblings only', () => {
    const t = { root: { kind: 'branch', children: ['a', 'b', 'c'].map((id) => ({ weight: 1, node: L(id) })) }, rootOrientation: 'row' };
    const out = transferWeight(t, [], 0, 0.1);
    const w = out.root.children.map((c) => c.weight);
    assert.ok(Math.abs(w[0] - 1.3) < 1e-12 && Math.abs(w[1] - 0.7) < 1e-12);
    assert.strictEqual(w[2], 1, 'third sibling untouched');
    assert.strictEqual(out.root.children[2].node, t.root.children[2].node, 'and shares structure');
    assert.ok(Math.abs(w[0] + w[1] + w[2] - 3) < 1e-12, 'sum preserved');
  });

  test('clamps at the stop: the donor can reach exactly ZERO (legitimate; solver mins rescue)', () => {
    const out = transferWeight(rowAB(), [], 0, 5);
    assert.strictEqual(sig(out), 'row|(a*2 b*0)');
    assert.deepStrictEqual(lintTree(out), []);
    const back = transferWeight(out, [], 0, -0.25);
    assert.strictEqual(sig(back), 'row|(a*1.5 b*0.5)');
  });

  test('negative delta moves the other way; zero/clamped-to-zero returns the SAME tree reference', () => {
    const t = rowAB();
    assert.strictEqual(transferWeight(t, [], 0, 0), t);
    const stopped = transferWeight(t, [], 0, 1);          // b at 0
    assert.strictEqual(transferWeight(stopped, [], 0, 0.5), stopped, 'nothing left to take');
  });

  test('errors: seam out of range / non-finite delta', () => {
    assert.throws(() => transferWeight(rowAB(), [], 1, 0.1), /seam 1 out of range/);
    assert.throws(() => transferWeight(rowAB(), [], -1, 0.1), /out of range/);
    assert.throws(() => transferWeight(rowAB(), [], 0, NaN), /non-finite sash delta/);
  });
});

// ── normalize ─────────────────────────────────────────────────────────────────────────────────

describe('split-tree — normalizeTree', () => {
  test('every branch sums to 1; ratios preserved; idempotent; leaf root untouched', () => {
    let t = rowAB();
    t = transferWeight(t, [], 0, 0.2);                    // [1.4, 0.6]
    t = splitLeaf(t, 'b', 'south', L('c'));
    const n = normalizeTree(t);
    const sum = n.root.children.reduce((s, c) => s + c.weight, 0);
    assert.ok(Math.abs(sum - 1) < 1e-15);
    assert.ok(Math.abs(n.root.children[0].weight - 0.7) < 1e-15, 'ratio kept');
    const n2 = normalizeTree(n);                          // float-honest idempotence: still canonical, Σ≈1
    assert.deepStrictEqual(lintTree(n2), []);
    assert.ok(Math.abs(n2.root.children.reduce((s, c) => s + c.weight, 0) - 1) < 1e-15);
    assert.strictEqual(sig(normalizeTree(single())), 'row|a', 'a leaf root passes through untouched');
  });

  test('a zero-total branch cannot normalize (throws — lint catches it first)', () => {
    const t = { root: { kind: 'branch', children: [{ weight: 0, node: L('a') }, { weight: 0, node: L('b') }] }, rootOrientation: 'row' };
    assert.throws(() => normalizeTree(t), /zero total weight/);
    assert.ok(lintTree(t).some((v) => /zero total weight/.test(v)));
  });
});

// ── Lint matrix ───────────────────────────────────────────────────────────────────────────────

describe('split-tree — lintTree (the data gate)', () => {
  const B = (children) => ({ kind: 'branch', children });
  const W = (weight, node) => ({ weight, node });
  const cases = [
    ['duplicate cell id', { root: B([W(1, L('a')), W(1, L('a'))]), rootOrientation: 'row' }, /duplicate cell id 'a'/],
    ['pane in two cells', { root: B([W(1, L('a')), W(1, { kind: 'leaf', id: 'b', group: { members: ['p-a'], active: 'p-a' } })]), rootOrientation: 'row' }, /pane 'p-a' appears in cells 'a' and 'b'/],
    ['duplicate member in one cell', { root: { kind: 'leaf', id: 'a', group: { members: ['x', 'x'], active: 'x' } }, rootOrientation: 'row' }, /duplicate member 'x'/],
    ['active not a member', { root: { kind: 'leaf', id: 'a', group: { members: ['x'], active: 'y' } }, rootOrientation: 'row' }, /active 'y' is not a member/],
    ['empty tab group', { root: { kind: 'leaf', id: 'a', group: { members: [], active: '' } }, rootOrientation: 'row' }, /empty tab group/],
    ['empty branch', { root: B([]), rootOrientation: 'row' }, /empty branch at depth 0/],
    ['single-child branch', { root: B([W(1, L('a'))]), rootOrientation: 'row' }, /single-child branch at depth 0/],
    ['negative weight', { root: B([W(-1, L('a')), W(1, L('b'))]), rootOrientation: 'row' }, /negative or non-finite weight -1/],
    ['NaN weight', { root: B([W(NaN, L('a')), W(1, L('b'))]), rootOrientation: 'row' }, /negative or non-finite weight NaN/],
    ['zero-total branch', { root: B([W(0, L('a')), W(0, L('b'))]), rootOrientation: 'row' }, /zero total weight at depth 0/],
  ];
  for (const [name, tree, pattern] of cases) {
    test(`lint: ${name}`, () => {
      assert.ok(lintTree(tree).some((v) => pattern.test(v)), `${pattern} in ${lintTree(tree).join(' | ')}`);
    });
  }
  test('a canonical tree lints clean (deep fixture)', () => {
    let t = single();
    t = splitLeaf(t, 'a', 'east', L('b'));
    t = splitLeaf(t, 'b', 'south', L('c'));
    t = insertAtGutter(t, [], 1, L('d'));
    assert.deepStrictEqual(lintTree(t), []);
  });
});

// ── Queries ───────────────────────────────────────────────────────────────────────────────────

describe('split-tree — structural queries', () => {
  test('findLeaf: root-leaf empty path, nested paths, absent null', () => {
    assert.deepStrictEqual(findLeaf(single(), 'a').path, []);
    const t = splitLeaf(rowAB(), 'b', 'north', L('c'));
    assert.deepStrictEqual(findLeaf(t, 'a').path, [0]);
    assert.deepStrictEqual(findLeaf(t, 'c').path, [1, 0]);
    assert.deepStrictEqual(findLeaf(t, 'b').path, [1, 1]);
    assert.strictEqual(findLeaf(t, 'zz'), null);
  });

  test('leaves(): reading order (depth-first, child order)', () => {
    const t = splitLeaf(splitLeaf(rowAB(), 'b', 'north', L('c')), 'a', 'west', L('d'));
    assert.deepStrictEqual(leaves(t).map((l) => l.id), ['d', 'a', 'c', 'b']);
  });

  test('mapLeaf: pure group edit; id change refused; unknown refused; sharing preserved', () => {
    const t = rowAB();
    const out = mapLeaf(t, 'b', (leaf) => ({ ...leaf, group: { members: ['p-b', 'p-x'], active: 'p-x' } }));
    assert.deepStrictEqual(out.root.children[1].node.group, { members: ['p-b', 'p-x'], active: 'p-x' });
    assert.strictEqual(out.root.children[0].node, t.root.children[0].node, 'sibling shared');
    assert.throws(() => mapLeaf(t, 'b', (leaf) => ({ ...leaf, id: 'zz' })), /must not change the cell id/);
    assert.throws(() => mapLeaf(t, 'zz', (l) => l), /unknown cell 'zz'/);
  });
});

// ── Templates ─────────────────────────────────────────────────────────────────────────────────

describe('split-tree — templates (structure-only registry)', () => {
  test('registry golden: ids, frozen, grid shapes', () => {
    assert.deepStrictEqual(Object.keys(TEMPLATE_SPECS), ['t1', 't2', 't3', 't4', 't6', 't8', 't2v', 't3v']);   // P6 S5 (owner ruling #3): +t2v/+t3v vertical stacks
    assert.ok(Object.isFrozen(TEMPLATE_SPECS));
    assert.strictEqual(TEMPLATE_SPECS.t4.rootOrientation, 'column');
    assert.strictEqual(TEMPLATE_SPECS.t4.root.children.length, 2, '2 rows');
    assert.strictEqual(TEMPLATE_SPECS.t8.root.children[0].node.children.length, 4, '4 cols');
    assert.strictEqual(TEMPLATE_SPECS.t2v.rootOrientation, 'column');
    assert.strictEqual(TEMPLATE_SPECS.t2v.root.children.length, 2, 'ONE branch of 2 stacked leaves');
    assert.strictEqual(TEMPLATE_SPECS.t3v.root.children.length, 3, 'ONE branch of 3 stacked leaves');
  });

  test('treeFromTemplate materializes row-major cells with assigned groups; lint clean', () => {
    const t = treeFromTemplate(TEMPLATE_SPECS.t6, (cellId) => ({ members: [`pane-${cellId}`], active: `pane-${cellId}` }));
    assert.deepStrictEqual(leaves(t).map((l) => l.id), ['t6:c0', 't6:c1', 't6:c2', 't6:c3', 't6:c4', 't6:c5']);
    assert.deepStrictEqual(lintTree(t), []);
    assert.strictEqual(leaves(t)[3].group.active, 'pane-t6:c3');
  });

  test('t1 is a single-leaf tree', () => {
    const t = treeFromTemplate(TEMPLATE_SPECS.t1, () => ({ members: ['p'], active: 'p' }));
    assert.strictEqual(sig(t), 'row|t1:c0');
  });
});

// ── Serialization ─────────────────────────────────────────────────────────────────────────────

describe('split-tree — byte-golden serialization', () => {
  test('stable key order: exact JSON golden + parse/re-stringify identity', () => {
    const golden = '{"root":{"kind":"branch","children":[{"weight":1,"node":{"kind":"leaf","id":"a","group":{"members":["p-a"],"active":"p-a"}}},{"weight":1,"node":{"kind":"leaf","id":"b","group":{"members":["p-b"],"active":"p-b"}}}]},"rootOrientation":"row"}';
    const t = rowAB();
    assert.strictEqual(JSON.stringify(t), golden);
    const parsed = JSON.parse(golden);
    assert.deepStrictEqual(parsed, t);
    assert.strictEqual(JSON.stringify(parsed), golden, 'round-trip byte-identical');
  });
});

// ── Immutability ──────────────────────────────────────────────────────────────────────────────

describe('split-tree — immutability (deep-frozen inputs)', () => {
  test('every op works on a deep-frozen tree and never mutates it', () => {
    const t = deepFreeze(splitLeaf(rowAB(), 'b', 'north', L('c')));
    const snapshot = JSON.stringify(t);
    splitLeaf(t, 'a', 'east', L('x'));
    closeLeaf(t, 'c');
    insertAtGutter(t, [], 1, L('y'));
    transferWeight(t, [], 0, 0.2);
    mapLeaf(t, 'a', (l) => ({ ...l, group: { members: ['z'], active: 'z' } }));
    normalizeTree(t);
    assert.strictEqual(JSON.stringify(t), snapshot, 'input untouched by six ops');
  });
});

// ── Seeded fuzz — 10k ops ─────────────────────────────────────────────────────────────────────

describe('split-tree — seeded fuzz (10k ops, lint after every op)', () => {
  test('5 seeds × 2000 ops: canonical after each op, leaf count tracked, deterministic replay', () => {
    const lcg = (seed) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const DIRS = ['north', 'south', 'east', 'west'];

    const branchPaths = (tree) => {
      const out = [];
      const walk = (node, path) => {
        if (node.kind !== 'branch') return;
        out.push([...path]);
        node.children.forEach((c, i) => { path.push(i); walk(c.node, path); path.pop(); });
      };
      walk(tree.root, []);
      return out;
    };

    const run = (seed) => {
      const rand = lcg(seed);
      let t = single();
      let minted = 0;
      let expectedLeaves = 1;
      for (let i = 0; i < 2000; i++) {
        const ls = leaves(t);
        const pick = () => ls[Math.floor(rand() * ls.length)].id;
        const r = rand();
        const mustSplit = ls.length <= 1;
        const mustClose = ls.length > 40;
        if (mustSplit || (!mustClose && r < 0.4)) {
          t = splitLeaf(deepFreeze(t), pick(), DIRS[Math.floor(rand() * 4)], L(`f${seed}-${minted++}`));
          expectedLeaves += 1;
        } else if (!mustClose && r < 0.55) {
          const paths = branchPaths(t);
          const p = paths[Math.floor(rand() * paths.length)];
          const branch = p.reduce((n, idx) => n.children[idx].node, t.root);
          t = insertAtGutter(deepFreeze(t), p, Math.floor(rand() * (branch.children.length + 1)), L(`f${seed}-${minted++}`));
          expectedLeaves += 1;
        } else if (mustClose || r < 0.8) {
          t = closeLeaf(deepFreeze(t), pick());
          expectedLeaves -= 1;
        } else {
          const paths = branchPaths(t);
          const p = paths[Math.floor(rand() * paths.length)];
          const branch = p.reduce((n, idx) => n.children[idx].node, t.root);
          if (branch.children.length >= 2) {
            t = transferWeight(deepFreeze(t), p, Math.floor(rand() * (branch.children.length - 1)), (rand() - 0.5));
          }
        }
        const violations = lintTree(t);
        assert.deepStrictEqual(violations, [], `seed ${seed} op ${i}: ${violations.join(' | ')}`);
        assert.strictEqual(leaves(t).length, expectedLeaves, `seed ${seed} op ${i}: leaf count`);
        if (i % 250 === 249) {
          t = normalizeTree(t);
          assert.deepStrictEqual(lintTree(t), [], `seed ${seed}: normalize keeps canonical`);
        }
      }
      return sig(t);
    };

    for (let seed = 1; seed <= 5; seed++) {
      assert.strictEqual(run(seed), run(seed), `seed ${seed}: deterministic`);
    }
  });
});
