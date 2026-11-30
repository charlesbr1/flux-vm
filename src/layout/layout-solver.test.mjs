// src/layout/layout-solver.test.mjs — P-LM wave-1 gate for the device-px solver (§22
// split-tree/solver family, px half): EXACT TILING property at DPR {1, 1.25, 1.5, 2, 2.6, 3}
// on seeded random trees (Σ areas = canvas, zero overlap, containment, integers, shared
// edges) · pinned-fold determinism · 1-cell golden == container · min cascade (water-filling
// oracle, bottom-up aggregation, zero-weight rescue, overconstrained proportional-to-mins,
// all-zero-weight equal fill) · gutters (geometry, ±1px breathing, addressing) · sashDragPx
// push chain (goldens, chain across mins, rebase-to-spans, no-yield identity, metamorphic
// edge move) · withBranchWeights rider validation · degenerate containers.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { solveLayout, allocateWithMins, sashDragPx } from './layout-solver.ts';
import { splitLeaf, closeLeaf, transferWeight, withBranchWeights, lintTree, leaves } from './split-tree.ts';

const L = (id) => ({ kind: 'leaf', id, group: { members: [`p-${id}`], active: `p-${id}` } });
const single = () => ({ root: L('a'), rootOrientation: 'row' });
const rowAB = () => splitLeaf(single(), 'a', 'east', L('b'));
const B = (children) => ({ kind: 'branch', children });
const W = (weight, node) => ({ weight, node });

const DPRS = [1, 1.25, 1.5, 2, 2.6, 3];

const input = (tree, over = {}) => ({
  tree, containerCss: { w: 800, h: 600 }, dpr: 2, gutterCss: 6, ...over,
});

const intersects = (a, b) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const assertExactTiling = (solved, label) => {
  const rects = [...solved.cells.map((c) => c.rectDev), ...solved.gutters.map((g) => g.rectDev)];
  let area = 0;
  for (const r of rects) {
    assert.ok(Number.isInteger(r.x) && Number.isInteger(r.y) && Number.isInteger(r.w) && Number.isInteger(r.h), `${label}: integer rects`);
    assert.ok(r.w >= 0 && r.h >= 0, `${label}: non-negative spans`);
    assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= solved.canvasDev.w && r.y + r.h <= solved.canvasDev.h, `${label}: containment`);
    area += r.w * r.h;
  }
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      if (rects[i].w > 0 && rects[i].h > 0 && rects[j].w > 0 && rects[j].h > 0) {
        assert.ok(!intersects(rects[i], rects[j]), `${label}: rects ${i}/${j} overlap`);
      }
    }
  }
  assert.strictEqual(area, solved.canvasDev.w * solved.canvasDev.h, `${label}: Σ areas == canvas (no hole)`);
};

// ── 1-cell golden ─────────────────────────────────────────────────────────────────────────────

describe('layout-solver — 1-cell golden', () => {
  test('a single leaf IS the container (device-rounded once, css derived)', () => {
    const solved = solveLayout(input(single(), { containerCss: { w: 355.5, h: 241.3 }, dpr: 1.5 }));
    assert.deepStrictEqual(solved.canvasDev, { w: 533, h: 362 });
    assert.deepStrictEqual(solved.cells, [{
      id: 'a',
      rectDev: { x: 0, y: 0, w: 533, h: 362 },
      rectCss: { x: 0, y: 0, w: 533 / 1.5, h: 362 / 1.5 },
    }]);
    assert.deepStrictEqual(solved.gutters, []);
  });
});

// ── Exact tiling property ─────────────────────────────────────────────────────────────────────

describe('layout-solver — exact tiling at every DPR (seeded random trees)', () => {
  const lcg = (seed) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const DIRS = ['north', 'south', 'east', 'west'];

  const randomTree = (seed, ops) => {
    const rand = lcg(seed);
    let t = single();
    let minted = 0;
    for (let i = 0; i < ops; i++) {
      const ls = leaves(t);
      const r = rand();
      if (ls.length <= 2 || r < 0.6) {
        t = splitLeaf(t, ls[Math.floor(rand() * ls.length)].id, DIRS[Math.floor(rand() * 4)], L(`r${seed}-${minted++}`));
      } else if (r < 0.8) {
        t = closeLeaf(t, ls[Math.floor(rand() * ls.length)].id);
      } else {
        t = transferWeight(t, [], 0, rand() - 0.5);
      }
    }
    assert.deepStrictEqual(lintTree(t), []);
    return t;
  };

  for (const dpr of DPRS) {
    test(`dpr ${dpr}: 6 seeded trees × fractional containers tile exactly`, () => {
      for (let seed = 1; seed <= 6; seed++) {
        const t = randomTree(seed * 11, 12);
        const solved = solveLayout(input(t, {
          dpr,
          containerCss: { w: 700 + seed * 13.7, h: 480 + seed * 7.3 },
          gutterCss: seed % 3 === 0 ? 0 : 6,
        }));
        assertExactTiling(solved, `dpr=${dpr} seed=${seed}`);
        assert.strictEqual(solved.cells.length, leaves(t).length, 'every leaf solved');
        for (const c of solved.cells) {
          assert.deepStrictEqual(c.rectCss, {
            x: c.rectDev.x / dpr, y: c.rectDev.y / dpr, w: c.rectDev.w / dpr, h: c.rectDev.h / dpr,
          }, 'css strictly derived');
        }
      }
    });
  }

  test('adjacent cells SHARE the integer edge across a zero-width gutter', () => {
    const solved = solveLayout(input(rowAB(), { gutterCss: 0, dpr: 1.25, containerCss: { w: 333, h: 200 } }));
    const [a, b] = solved.cells;
    assert.strictEqual(a.rectDev.x + a.rectDev.w, b.rectDev.x, 'shared edge, no seam pixel lost');
  });

  test('determinism: identical inputs solve bit-identically', () => {
    const t = randomTree(42, 14);
    const i1 = input(t, { dpr: 2.6 });
    assert.deepStrictEqual(solveLayout(i1), solveLayout(i1));
  });
});

// ── Water-filling allocation (the oracle) ─────────────────────────────────────────────────────

describe('layout-solver — allocateWithMins (deterministic water-filling)', () => {
  test('golden: deficit taken proportionally from the cells above their min', () => {
    // pool 220, weights [1,1,2], mins [100,0,0]: naive shares [55,55,110] → a fixed at 100,
    // remainder 120 re-split over [1,2] → [40,80].
    assert.deepStrictEqual(allocateWithMins([1, 1, 2], [100, 0, 0], 220), [100, 40, 80]);
  });

  test('zero-weight child with a min is rescued AT its min (the sash-stop story)', () => {
    assert.deepStrictEqual(allocateWithMins([2, 0], [0, 40], 200), [160, 40]);
  });

  test('overconstrained: proportional-to-mins scaling (a workspace never breaks)', () => {
    assert.deepStrictEqual(allocateWithMins([1, 1], [100, 300], 200), [50, 150]);
    assert.deepStrictEqual(allocateWithMins([1, 1], [0, 0], -50), [0, 0], 'Σmins=0 + negative pool ⇒ zeros');
  });

  test('all-zero weights: the pool distributes EQUALLY (never vanishes into the forced edge)', () => {
    assert.deepStrictEqual(allocateWithMins([0, 0], [10, 10], 100), [50, 50]);
    assert.deepStrictEqual(allocateWithMins([0, 0, 0], [0, 90, 0], 120), [15, 90, 15]);
  });

  test('property (seeded): Σ == pool when feasible; every child ≥ its min', () => {
    const lcg = (seed) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    for (let seed = 1; seed <= 30; seed++) {
      const rand = lcg(seed * 7);
      const n = 2 + Math.floor(rand() * 5);
      const weights = Array.from({ length: n }, () => (rand() < 0.2 ? 0 : rand() * 4));
      const mins = Array.from({ length: n }, () => (rand() < 0.5 ? 0 : rand() * 120));
      const minSum = mins.reduce((s, m) => s + m, 0);
      const pool = minSum + rand() * 500;          // feasible by construction
      const out = allocateWithMins(weights, mins, pool);
      const sum = out.reduce((s, v) => s + v, 0);
      assert.ok(Math.abs(sum - pool) < 1e-9, `seed ${seed}: Σ=${sum} pool=${pool}`);
      out.forEach((v, i) => assert.ok(v >= mins[i] - 1e-9, `seed ${seed}: child ${i} above min`));
    }
  });
});

// ── Min aggregation through the tree ──────────────────────────────────────────────────────────

describe('layout-solver — min cascade (bottom-up aggregation)', () => {
  test('a nested branch aggregates: along = Σ + gutters, across = max', () => {
    // row [ a, column[b, c] ]: the column child's minW = max(minW b, minW c);
    // overconstrained row of 130 min in a 100 container ⇒ proportional-to-mins.
    const t = { root: B([W(1, L('a')), W(1, B([W(1, L('b')), W(1, L('c'))]))]), rootOrientation: 'row' };
    const mins = { a: { minW: 50, minH: 0 }, b: { minW: 80, minH: 0 }, c: { minW: 30, minH: 0 } };
    const solved = solveLayout(input(t, {
      containerCss: { w: 100, h: 100 }, dpr: 1, gutterCss: 0,
      minsOf: (id) => mins[id],
    }));
    const a = solved.cells.find((c) => c.id === 'a');
    const b = solved.cells.find((c) => c.id === 'b');
    assert.strictEqual(a.rectDev.w, Math.round(100 * (50 / 130)), 'a scaled to its min share');
    assert.strictEqual(b.rectDev.w, 100 - a.rectDev.w, 'the column took the rest — edge-difference exact');
    assertExactTiling(solved, 'nested mins');
  });

  test('a min-height on a row child constrains the CROSS axis of a column split', () => {
    const t = { root: B([W(1, L('top')), W(1, L('bottom'))]), rootOrientation: 'column' };
    const solved = solveLayout(input(t, {
      containerCss: { w: 300, h: 200 }, dpr: 1, gutterCss: 0,
      minsOf: (id) => (id === 'top' ? { minW: 0, minH: 150 } : { minW: 0, minH: 0 }),
    }));
    assert.strictEqual(solved.cells[0].rectDev.h, 150, 'the min held against the 100/100 split');
    assert.strictEqual(solved.cells[1].rectDev.h, 50);
  });
});

// ── Gutters ───────────────────────────────────────────────────────────────────────────────────

describe('layout-solver — gutters', () => {
  test('geometry: between the cells, ~round(dpr·gutterCss) wide (±1 breathing), addressed', () => {
    const t = splitLeaf(rowAB(), 'b', 'south', L('c'));   // row [a, column[b, c]]
    const solved = solveLayout(input(t, { dpr: 2.6, gutterCss: 6, containerCss: { w: 777.7, h: 555.5 } }));
    assert.strictEqual(solved.gutters.length, 2);
    const [g0, g1] = solved.gutters;
    assert.deepStrictEqual([g0.branchPath, g0.seam, g0.axis], [[], 0, 'row']);
    assert.deepStrictEqual([g1.branchPath, g1.seam, g1.axis], [[1], 0, 'column']);
    const ideal = 2.6 * 6;
    for (const g of solved.gutters) {
      const span = g.axis === 'row' ? g.rectDev.w : g.rectDev.h;
      assert.ok(Math.abs(span - ideal) <= 1, `gutter span ${span} ≈ ${ideal}`);
    }
    assertExactTiling(solved, 'gutters');
  });

  test('zero gutter: no width, still emitted for addressing', () => {
    const solved = solveLayout(input(rowAB(), { gutterCss: 0 }));
    assert.strictEqual(solved.gutters.length, 1);
    assert.strictEqual(solved.gutters[0].rectDev.w, 0);
  });
});

// ── sashDragPx (push chain) ───────────────────────────────────────────────────────────────────

describe('layout-solver — sashDragPx (min-aware push chain)', () => {
  const rowABC = (weights) => ({
    root: B([W(weights[0], L('a')), W(weights[1], L('b')), W(weights[2], L('c'))]),
    rootOrientation: 'row',
  });
  const flatInput = (tree, minsMap = {}, over = {}) => input(tree, {
    containerCss: { w: 350, h: 100 }, dpr: 1, gutterCss: 0,
    minsOf: (id) => minsMap[id] ?? { minW: 0, minH: 0 },
    ...over,
  });

  test('basic drag rebases the branch weights to the resolved spans', () => {
    const t = rowAB();
    const out = sashDragPx(flatInput(t, {}, { containerCss: { w: 400, h: 100 } }), [], 0, 50);
    assert.deepStrictEqual(out.root.children.map((c) => c.weight), [250, 150], 'weights ≡ spans (gridview)');
    const solved = solveLayout(flatInput(out, {}, { containerCss: { w: 400, h: 100 } }));
    assert.strictEqual(solved.cells[0].rectDev.w, 250);
  });

  test('the chain pushes through a neighbour at its min into the next one', () => {
    const mins = { a: { minW: 50, minH: 0 }, b: { minW: 50, minH: 0 }, c: { minW: 50, minH: 0 } };
    const out = sashDragPx(flatInput(rowABC([200, 100, 50]), mins), [], 0, 120);
    assert.deepStrictEqual(out.root.children.map((c) => c.weight), [250, 50, 50],
      'b yielded down to its min, c had nothing — the seam moved by the achievable 50');
  });

  test('negative delta mirrors the chain leftward', () => {
    const mins = { a: { minW: 50, minH: 0 } };
    const out = sashDragPx(flatInput(rowABC([200, 100, 50]), mins), [], 1, -180);
    assert.deepStrictEqual(out.root.children.map((c) => c.weight), [120, 0, 230],
      'b drained fully (100), then a yielded 80 more above its min — the full 180 achieved by c');
  });

  test('no achievable yield returns the SAME tree reference', () => {
    const mins = { a: { minW: 200, minH: 0 }, b: { minW: 100, minH: 0 }, c: { minW: 50, minH: 0 } };
    const t = rowABC([200, 100, 50]);
    assert.strictEqual(sashDragPx(flatInput(t, mins), [], 0, 80), t, 'everyone already at min');
  });

  test('nested branch drag addresses by path', () => {
    const t = splitLeaf(rowAB(), 'b', 'south', L('c'));   // row [a, column[b, c]]
    const out = sashDragPx(input(t, { containerCss: { w: 400, h: 300 }, dpr: 1, gutterCss: 0 }), [1], 0, 30);
    const col = out.root.children[1].node;
    assert.deepStrictEqual(col.children.map((c) => c.weight), [180, 120], 'the column seam moved 30 of its 300');
  });

  test('deep drag (depth 2, axis swapped twice) addresses and moves the right seam', () => {
    let t = rowAB();
    t = splitLeaf(t, 'b', 'south', L('c'));               // row [a, column[b, c]]
    t = splitLeaf(t, 'c', 'east', L('d'));                // row [a, column[b, row[c, d]]]
    const inp = input(t, { containerCss: { w: 400, h: 300 }, dpr: 1, gutterCss: 0 });
    const out = sashDragPx(inp, [1, 1], 0, 40);
    const deepRow = out.root.children[1].node.children[1].node;
    assert.deepStrictEqual(deepRow.children.map((c) => c.weight), [140, 60],
      'the depth-2 row (along = 200 via two axis swaps) yielded 40 from d to c');
    const solved = solveLayout({ ...inp, tree: out });
    const c = solved.cells.find((x) => x.id === 'c');
    assert.strictEqual(c.rectDev.w, 140, 're-solved to the dragged span exactly');
  });

  test('metamorphic: after an achievable drag, the re-solved seam edge moved by ≈dpr·δ', () => {
    const t = rowAB();
    const inp = input(t, { containerCss: { w: 400, h: 100 }, dpr: 2.6, gutterCss: 6 });
    const before = solveLayout(inp);
    const edgeBefore = before.cells[0].rectDev.x + before.cells[0].rectDev.w;
    const out = sashDragPx(inp, [], 0, 40);
    const after = solveLayout({ ...inp, tree: out });
    const edgeAfter = after.cells[0].rectDev.x + after.cells[0].rectDev.w;
    assert.ok(Math.abs(edgeAfter - edgeBefore - Math.round(2.6 * 40)) <= 1, `moved ${edgeAfter - edgeBefore}`);
  });

  test('errors: seam out of range / non-finite delta / path through a leaf', () => {
    assert.throws(() => sashDragPx(flatInput(rowAB()), [], 1, 10), /seam 1 out of range/);
    assert.throws(() => sashDragPx(flatInput(rowAB()), [], 0, NaN), /non-finite sash delta/);
    assert.throws(() => sashDragPx(flatInput(single()), [], 0, 10), /does not address a branch/);
  });
});

// ── withBranchWeights rider (split-tree addition) ─────────────────────────────────────────────

describe('layout-solver — withBranchWeights rider (validated wholesale rebase)', () => {
  test('golden + structural sharing + immutability', () => {
    const t = splitLeaf(rowAB(), 'b', 'south', L('c'));
    const snapshot = JSON.stringify(t);
    const out = withBranchWeights(t, [], [3, 7]);
    assert.deepStrictEqual(out.root.children.map((c) => c.weight), [3, 7]);
    assert.strictEqual(out.root.children[1].node, t.root.children[1].node, 'subtree shared');
    assert.strictEqual(JSON.stringify(t), snapshot, 'input untouched');
    assert.deepStrictEqual(lintTree(out), []);
  });

  test('validation matrix: length, negative, NaN, zero-total', () => {
    const t = rowAB();
    assert.throws(() => withBranchWeights(t, [], [1]), /expects 2 weights \(got 1\)/);
    assert.throws(() => withBranchWeights(t, [], [1, -1]), /invalid weight -1/);
    assert.throws(() => withBranchWeights(t, [], [1, NaN]), /invalid weight NaN/);
    assert.throws(() => withBranchWeights(t, [], [0, 0]), /would zero the branch total/);
    assert.throws(() => withBranchWeights(single(), [], [1]), /does not address a branch/);
  });
});

// ── Degenerate containers & input validation ──────────────────────────────────────────────────

describe('layout-solver — degenerate inputs', () => {
  test('zero-size container: all-zero rects, exact (empty) tiling, no throw', () => {
    const solved = solveLayout(input(rowAB(), { containerCss: { w: 0, h: 0 } }));
    assertExactTiling(solved, 'zero container');
    for (const c of solved.cells) assert.strictEqual(c.rectDev.w * c.rectDev.h, 0);
  });

  test('container smaller than its gutters: cells clamp to zero width, never negative', () => {
    const t = { root: B([W(1, L('a')), W(1, L('b')), W(1, L('c'))]), rootOrientation: 'row' };
    const solved = solveLayout(input(t, { containerCss: { w: 8, h: 100 }, dpr: 1, gutterCss: 10 }));
    for (const c of solved.cells) assert.ok(c.rectDev.w >= 0);
    assertExactTiling(solved, 'gutter-starved');
  });

  test('invalid dpr / gutter throw', () => {
    assert.throws(() => solveLayout(input(rowAB(), { dpr: 0 })), /invalid dpr/);
    assert.throws(() => solveLayout(input(rowAB(), { dpr: NaN })), /invalid dpr/);
    assert.throws(() => solveLayout(input(rowAB(), { gutterCss: -1 })), /invalid gutterCss/);
  });
});
