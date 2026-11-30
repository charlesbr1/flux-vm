// src/layout/split-tree.ts — the N-ARY split tree: pure structure + weights (P-LM wave 1 · T1).
//
// DESIGN-liquid-layout-engine §10.1 (SerializableGrid model): every shipped docking product is
// n-ary — a binary tree degenerates into chains, variable-depth gutters and bad sash feel at
// N ≥ 3. A branch is an ORDERED list of `{weight, node}`; a leaf is a CELL — a tab group
// `{members: paneId[], active}` (a lone pane is a group of 1). This module is pure data + pure
// ops (I-LM2): no pixels, no mins, no DOM — device-px edges, min cascades and push chains are
// the SOLVER's (layout-solver.ts); geometric adjacency/hit-testing runs on SETTLED SOLVER RECTS
// (§12), so only STRUCTURAL queries live here.
//
// Contract decisions this module pins:
//  · Orientation is NOT stored per node: it alternates by DEPTH PARITY from `rootOrientation`
//    (`orientationAt`) — same-axis nesting is INEXPRESSIBLE, the canonical form is by
//    construction. Structural edits preserve parity: the single-child collapse of closeLeaf
//    grafts GRANDCHILDREN into the GRANDPARENT (a 2-depth jump — parity-safe), never a child
//    into its parent's slot (a 1-depth jump would flip every axis below).
//  · `splitLeaf` takes a GEOMETRIC direction (north/south/east/west) and derives parallel vs
//    perpendicular from the parent branch's axis. Parallel = splice a sibling (west/north
//    before, east/south after); the TARGET's weight halves and the newcomer takes the other
//    half — the branch sum is preserved, so every other sibling keeps its exact share.
//    Perpendicular = wrap `[new, target]` (order by side) with fresh local weights [1, 1] —
//    the ONLY operation that creates a branch. A ROOT-LEAF split wraps at the root and SETS
//    `rootOrientation` to the direction's axis (the only place orientation is ever written).
//  · `closeLeaf` removes and canonicalizes; surviving siblings' RAW weights are untouched —
//    their shares grow proportionally through normalize-at-solve (« renormalisation
//    proportionnelle », never neighbour absorption). ONE degenerate exception: removing the
//    only positive-weight sibling would leave an all-zero branch (0:0 has no proportions) —
//    the survivors are EQUALIZED, deterministically. Root collapse: a single leaf becomes the
//    root; a single branch HOISTS and FLIPS `rootOrientation` (visuals preserved exactly).
//    Closing the sole remaining cell THROWS — « toujours ≥ 1 ChartView » is a store rule this
//    layer refuses to violate silently.
//  · `insertAtGutter` gives the newcomer the share `s = min(1/(n+1), 1/3)` of the seam's
//    branch; existing children scale by (1−s), keeping their mutual ratios EXACT. Indices 0
//    and n are the container-edge insertions (§12's additive 6th drop class).
//  · `transferWeight` (the sash primitive) moves `clamp(δ·Σ, −w_k, w_{k+1})` between the two
//    ADJACENT siblings only; the min-aware push chain composes transfers in the solver.
//  · Identity: cell ids are minted AT DISPATCH (§12bis — template ids `t8:c0…` or opaque
//    counters); the tree never mints. `lintTree` is the data gate (house pattern): unique cell
//    ids, unique pane membership, active ∈ members, non-empty groups, finite positive weights,
//    no empty or single-child branches.
//  · Templates are STRUCTURE-ONLY specs (registry constants referenced by id, never persisted
//    per workspace — §14): `treeFromTemplate(spec, assign)` materializes a real tree by
//    assigning a tab group per declared cell. Application mechanics (IoU/MRU) are palier 2.
//    (Lint weight rule, exact: finite AND ≥ 0 per child — zero is a legitimate sash stop —
//    with Σ > 0 per branch; see the lint section.)
//  · Everything is plain JSON data built with stable key order — serialization round-trips
//    byte-identically (golden-pinned in tests).

// ── Types ─────────────────────────────────────────────────────────────────────────────────────

export type Orientation = 'row' | 'column';

/** A leaf cell's tab group — a lone pane is a group of 1 (§10.1). */
export interface TabGroup {
  readonly members: readonly string[];
  readonly active: string;
}

export interface SplitLeaf {
  readonly kind: 'leaf';
  /** the cell id — template-declared or dispatch-minted (§12bis), never minted here. */
  readonly id: string;
  readonly group: TabGroup;
}

export interface SplitChild {
  readonly weight: number;
  readonly node: SplitNode;
}

export interface SplitBranch {
  readonly kind: 'branch';
  readonly children: readonly SplitChild[];
}

export type SplitNode = SplitLeaf | SplitBranch;

export interface SplitTree {
  readonly root: SplitNode;
  readonly rootOrientation: Orientation;
}

export type SplitDirection = 'north' | 'south' | 'east' | 'west';

/** Child-index path from the root branch to a node ([] = the root itself). */
export type BranchPath = readonly number[];

// ── Orientation (derived, never stored) ───────────────────────────────────────────────────────

export function flipOrientation(o: Orientation): Orientation {
  return o === 'row' ? 'column' : 'row';
}

/** The axis of a branch at `depth` (root branch = depth 0) — parity alternation (§10.1). */
export function orientationAt(rootOrientation: Orientation, depth: number): Orientation {
  return depth % 2 === 0 ? rootOrientation : flipOrientation(rootOrientation);
}

/** The axis a direction splits ALONG ('row' lays children horizontally → east/west are parallel). */
const axisOf = (dir: SplitDirection): Orientation => (dir === 'east' || dir === 'west' ? 'row' : 'column');
const isBefore = (dir: SplitDirection): boolean => dir === 'west' || dir === 'north';

// ── Queries (pure, structural) ────────────────────────────────────────────────────────────────

export interface LeafHit {
  readonly leaf: SplitLeaf;
  /** child-index path from the root to the leaf ([] when the root IS the leaf). */
  readonly path: BranchPath;
}

/** Find a leaf by cell id — null when absent. One shared path stack, copied only on the hit
 *  (no per-node spread — the walk allocates exactly once, on success). */
export function findLeaf(tree: SplitTree, cellId: string): LeafHit | null {
  const stack: number[] = [];
  const walk = (node: SplitNode): LeafHit | null => {
    if (node.kind === 'leaf') return node.id === cellId ? { leaf: node, path: [...stack] } : null;
    for (let i = 0; i < node.children.length; i++) {
      stack.push(i);
      const hit = walk(node.children[i].node);
      if (hit !== null) return hit;
      stack.pop();
    }
    return null;
  };
  return walk(tree.root);
}

/** All leaves in reading order (depth-first, child order — row-major on template grids). */
/** §13 S4-4b — THE TOTAL READER: a SURFACE may hold no tree at all (every satellite is BORN
 *  floats-only, and a `SplitTree` cannot represent « zero cells »), so « which cells does this
 *  surface have? » must have an answer for the treeless case. It is `[]` — not a guard scattered
 *  at each of the seven call sites in `layout-dom`, but the ARITHMETIC of an empty surface: every
 *  `leavesOf(t).find(…)` then misses, every loop runs zero times, and the render is empty because
 *  the data says so. `leaves` itself stays non-null so a WORKSPACE tree is never optional. */
export function leavesOf(tree: SplitTree | null): SplitLeaf[] {
  return tree === null ? [] : leaves(tree);
}

export function leaves(tree: SplitTree): SplitLeaf[] {
  const out: SplitLeaf[] = [];
  const walk = (node: SplitNode): void => {
    if (node.kind === 'leaf') { out.push(node); return; }
    for (const c of node.children) walk(c.node);
  };
  walk(tree.root);
  return out;
}

/** Replace ONE leaf's GROUP through a pure mapping (the store's tab-edit seam). The mapped
 *  leaf must keep its id — an id swap would silently corrupt every id-addressed flow. */
export function mapLeaf(tree: SplitTree, cellId: string, f: (leaf: SplitLeaf) => SplitLeaf): SplitTree {
  const hit = findLeaf(tree, cellId);
  if (hit === null) throw new Error(`split-tree: unknown cell '${cellId}'`);
  return {
    root: replaceAt(tree.root, hit.path, 0, (n) => {
      const mapped = f(n as SplitLeaf);
      if (mapped.id !== cellId) throw new Error(`split-tree: mapLeaf must not change the cell id ('${cellId}' → '${mapped.id}')`);
      return mapped;
    }),
    rootOrientation: tree.rootOrientation,
  };
}

// Immutable path rebuild — index-cursor recursion (zero slice allocs), identity-preserving on
// no-op, STRUCTURAL SHARING everywhere else (untouched subtrees keep their references — the
// render diff upstairs memoizes on identity).
function replaceAt(node: SplitNode, path: BranchPath, at: number, f: (n: SplitNode) => SplitNode): SplitNode {
  if (at === path.length) return f(node);
  if (node.kind !== 'branch') throw new Error('split-tree: path walks through a leaf');
  const head = path[at];
  const child = node.children[head];
  if (child === undefined) throw new Error(`split-tree: path index ${head} out of range`);
  const next = replaceAt(child.node, path, at + 1, f);
  if (next === child.node) return node;
  return { kind: 'branch', children: node.children.map((c, i) => (i === head ? { weight: c.weight, node: next } : c)) };
}

/** Resolve a branch by path (the sash/gutter ops' addressing). */
function branchAt(tree: SplitTree, path: BranchPath): SplitBranch {
  let node: SplitNode = tree.root;
  for (const i of path) {
    if (node.kind !== 'branch') throw new Error('split-tree: path walks through a leaf');
    const child: SplitChild | undefined = node.children[i];
    if (child === undefined) throw new Error(`split-tree: path index ${i} out of range`);
    node = child.node;
  }
  if (node.kind !== 'branch') throw new Error('split-tree: path does not address a branch');
  return node;
}

// ── splitLeaf ─────────────────────────────────────────────────────────────────────────────────

/**
 * Split `targetCellId` toward `dir`, inserting `newLeaf` (fully formed, id minted by the
 * dispatcher). Parallel → sibling splice with the target's weight halved; perpendicular →
 * wrap (the only branch creation). A root-leaf split sets the root orientation.
 */
export function splitLeaf(tree: SplitTree, targetCellId: string, dir: SplitDirection, newLeaf: SplitLeaf): SplitTree {
  if (findLeaf(tree, newLeaf.id) !== null) throw new Error(`split-tree: cell id '${newLeaf.id}' already exists`);
  const hit = findLeaf(tree, targetCellId);
  if (hit === null) throw new Error(`split-tree: unknown cell '${targetCellId}'`);

  const wrap = (target: SplitNode): SplitBranch => ({
    kind: 'branch',
    children: isBefore(dir)
      ? [{ weight: 1, node: newLeaf }, { weight: 1, node: target }]
      : [{ weight: 1, node: target }, { weight: 1, node: newLeaf }],
  });

  if (hit.path.length === 0) {
    // Root leaf: wrap at the root; the direction's axis BECOMES the root orientation.
    return { root: wrap(tree.root), rootOrientation: axisOf(dir) };
  }

  const parentPath = hit.path.slice(0, -1);
  const index = hit.path[hit.path.length - 1];
  const parentDepth = hit.path.length - 1;
  const parallel = axisOf(dir) === orientationAt(tree.rootOrientation, parentDepth);

  const root = replaceAt(tree.root, parentPath, 0, (n) => {
    const parent = n as SplitBranch;
    const target = parent.children[index];
    if (parallel) {
      const half = target.weight / 2;
      const splitPair: SplitChild[] = isBefore(dir)
        ? [{ weight: half, node: newLeaf }, { weight: half, node: target.node }]
        : [{ weight: half, node: target.node }, { weight: half, node: newLeaf }];
      return {
        kind: 'branch',
        children: [...parent.children.slice(0, index), ...splitPair, ...parent.children.slice(index + 1)],
      };
    }
    return {
      kind: 'branch',
      children: parent.children.map((c, i) => (i === index ? { weight: c.weight, node: wrap(c.node) } : c)),
    };
  });
  return { root, rootOrientation: tree.rootOrientation };
}

// ── closeLeaf ─────────────────────────────────────────────────────────────────────────────────

/**
 * Close a cell: remove the leaf, keep every surviving sibling's RAW weight (proportional
 * regrowth happens at normalize/solve), and canonicalize single-child branches parity-safely
 * (see the header). Closing the sole remaining cell throws.
 */
export function closeLeaf(tree: SplitTree, cellId: string): SplitTree {
  const hit = findLeaf(tree, cellId);
  if (hit === null) throw new Error(`split-tree: unknown cell '${cellId}'`);
  if (hit.path.length === 0) throw new Error('split-tree: cannot close the last remaining cell');

  const rebuilt = rebuildWithout(tree.root as SplitBranch, hit.path, 0);
  if (rebuilt.kind === 'branch' && rebuilt.children.length === 1) {
    const only = rebuilt.children[0].node;
    if (only.kind === 'leaf') return { root: only, rootOrientation: tree.rootOrientation };
    // Hoisting a branch one level flips every axis below — flip the STORED orientation
    // instead: visuals are preserved exactly (§10.1 canonicalisation).
    return { root: only, rootOrientation: flipOrientation(tree.rootOrientation) };
  }
  return { root: rebuilt, rootOrientation: tree.rootOrientation };
}

// Rebuild along the path, removing the leaf; a child branch collapsing to ONE child is
// resolved HERE, at the grandparent (leaf → replaces the branch; branch → its children graft
// into THIS level, a 2-depth jump that preserves parity, scaled to the dissolved slot's weight).
function rebuildWithout(node: SplitBranch, path: BranchPath, at: number): SplitNode {
  const head = path[at];
  if (at === path.length - 1) {
    if (node.children.length <= 1) throw new Error('split-tree: non-canonical single-child branch');
    const kept = node.children.filter((_, i) => i !== head);
    const sum = kept.reduce((s, c) => s + c.weight, 0);
    // Removing the only positive-weight sibling leaves an all-zero branch (sash stops make 0s
    // legitimate): 0:0 proportional redistribution is undefined — EQUALIZE, deterministically.
    const children = sum > 0 ? kept : kept.map((c) => ({ weight: 1, node: c.node }));
    return { kind: 'branch', children };
  }
  const child = node.children[head];
  if (child === undefined || child.node.kind !== 'branch') throw new Error('split-tree: corrupt path');
  const replaced = rebuildWithout(child.node, path, at + 1);

  if (replaced.kind === 'branch' && replaced.children.length === 1) {
    const only = replaced.children[0].node;
    if (only.kind === 'leaf') {
      return {
        kind: 'branch',
        children: node.children.map((c, i) => (i === head ? { weight: c.weight, node: only } : c)),
      };
    }
    const sum = only.children.reduce((s, c) => s + c.weight, 0);
    // seal p38 MED (measured): the graft division lacked the sum>0 belt its twin 18 lines up
    // owns AND witnesses — an all-zero subtree (sash stops make 0s legitimate) + an ORDINARY
    // close-cell grafted NaN weights into the AUTHORITATIVE state (door-false: hydration
    // deadlock for every fresh window, the p37 damage class). Same deterministic equalization.
    const grafted = sum > 0
      ? only.children.map((g) => ({ weight: child.weight * (g.weight / sum), node: g.node }))
      : only.children.map((g) => ({ weight: child.weight / only.children.length, node: g.node }));
    return {
      kind: 'branch',
      children: [...node.children.slice(0, head), ...grafted, ...node.children.slice(head + 1)],
    };
  }
  return {
    kind: 'branch',
    children: node.children.map((c, i) => (i === head ? { weight: c.weight, node: replaced } : c)),
  };
}

// ── Gutter insertion & sash transfer ──────────────────────────────────────────────────────────

/**
 * Insert `newLeaf` at a seam of the branch at `branchPath` — `index` ∈ [0, n] (0 and n are the
 * container-edge insertions, §12). The newcomer takes `s = min(1/(n+1), 1/3)` of the branch;
 * existing children scale by (1−s), mutual ratios exact.
 */
export function insertAtGutter(tree: SplitTree, branchPath: BranchPath, index: number, newLeaf: SplitLeaf): SplitTree {
  if (findLeaf(tree, newLeaf.id) !== null) throw new Error(`split-tree: cell id '${newLeaf.id}' already exists`);
  const branch = branchAt(tree, branchPath);
  const n = branch.children.length;
  if (!Number.isInteger(index) || index < 0 || index > n) throw new Error(`split-tree: gutter index ${index} out of [0, ${n}]`);
  const s = Math.min(1 / (n + 1), 1 / 3);
  const sum = branch.children.reduce((acc, c) => acc + c.weight, 0);
  const scaled = branch.children.map((c) => ({ weight: c.weight * (1 - s), node: c.node }));
  const inserted: SplitChild = { weight: s * sum, node: newLeaf };
  const children = [...scaled.slice(0, index), inserted, ...scaled.slice(index)];
  const root = replaceAt(tree.root, branchPath, 0, () => ({ kind: 'branch', children }));
  return { root, rootOrientation: tree.rootOrientation };
}

/**
 * ADDITIVE RIDER for the palier-2 container-edge drop (§12 « bords du conteneur », W2): wrap
 * the whole tree in a NEW root branch whose axis is PERPENDICULAR to the current root axis —
 * the only way to dock a full-width row onto a 'row' root (a full-height column on a 'row'
 * root is plain root-level insertAtGutter, no wrap needed). Parity is preserved by FLIPPING
 * rootOrientation: every existing node gains one depth, and orientationAt(flip(o), d+1) ===
 * orientationAt(o, d) — the subtree renders identically. The new leaf takes the §10.1 share
 * s = 1/3 (weights [1, 2]). Same-axis nesting stays unrepresentable by construction.
 */
export function wrapRootWithLeaf(tree: SplitTree, side: 'start' | 'end', newLeaf: SplitLeaf): SplitTree {
  if (findLeaf(tree, newLeaf.id) !== null) throw new Error(`split-tree: cell id '${newLeaf.id}' already exists`);
  const fresh: SplitChild = { weight: 1, node: newLeaf };
  const rest: SplitChild = { weight: 2, node: tree.root };
  const children = side === 'start' ? [fresh, rest] : [rest, fresh];
  return normalizeTree({ rootOrientation: flipOrientation(tree.rootOrientation), root: { kind: 'branch', children } });
}

/**
 * The sash primitive: transfer `deltaFraction` of the branch's total weight from child
 * `seam+1` to child `seam` (negative = the other way), clamped so no weight goes below 0.
 * The min-aware PUSH CHAIN composes these in the solver (§10.1).
 */
export function transferWeight(tree: SplitTree, branchPath: BranchPath, seam: number, deltaFraction: number): SplitTree {
  const branch = branchAt(tree, branchPath);
  if (!Number.isInteger(seam) || seam < 0 || seam >= branch.children.length - 1) {
    throw new Error(`split-tree: seam ${seam} out of range`);
  }
  if (!Number.isFinite(deltaFraction)) throw new Error('split-tree: non-finite sash delta');
  const sum = branch.children.reduce((acc, c) => acc + c.weight, 0);
  const a = branch.children[seam];
  const b = branch.children[seam + 1];
  const moved = Math.max(-a.weight, Math.min(deltaFraction * sum, b.weight));
  if (moved === 0) return tree;
  const children = branch.children.map((c, i) =>
    i === seam ? { weight: a.weight + moved, node: c.node }
      : i === seam + 1 ? { weight: b.weight - moved, node: c.node }
        : c);
  const root = replaceAt(tree.root, branchPath, 0, () => ({ kind: 'branch', children }));
  return { root, rootOrientation: tree.rootOrientation };
}

/**
 * Rebase a branch's weights wholesale — the solver's push-chain rider (T6): a chain cannot be
 * expressed as adjacent transfers without corrupting clamped intermediates. Validated: length
 * match, finite ≥ 0 each, Σ > 0. Structure and groups untouched (references shared).
 */
export function withBranchWeights(tree: SplitTree, branchPath: BranchPath, weights: readonly number[]): SplitTree {
  const branch = branchAt(tree, branchPath);
  if (weights.length !== branch.children.length) {
    throw new Error(`split-tree: withBranchWeights expects ${branch.children.length} weights (got ${weights.length})`);
  }
  let sum = 0;
  for (const w of weights) {
    if (!Number.isFinite(w) || w < 0) throw new Error(`split-tree: invalid weight ${w}`);
    sum += w;
  }
  if (!(sum > 0)) throw new Error('split-tree: withBranchWeights would zero the branch total');
  const children = branch.children.map((c, i) => ({ weight: weights[i], node: c.node }));
  const root = replaceAt(tree.root, branchPath, 0, () => ({ kind: 'branch', children }));
  return { root, rootOrientation: tree.rootOrientation };
}

/** Scale every branch to Σweights = 1 (hygiene — ratios untouched; drift stays bounded). */
export function normalizeTree(tree: SplitTree): SplitTree {
  const walk = (node: SplitNode): SplitNode => {
    if (node.kind === 'leaf') return node;
    const sum = node.children.reduce((s, c) => s + c.weight, 0);
    if (!(sum > 0)) throw new Error('split-tree: branch with zero total weight cannot normalize');
    return { kind: 'branch', children: node.children.map((c) => ({ weight: c.weight / sum, node: walk(c.node) })) };
  };
  return { root: walk(tree.root), rootOrientation: tree.rootOrientation };
}

// ── Lint (the data gate — house pattern) ──────────────────────────────────────────────────────

/** Structural validation; empty = canonical and sound. The store lints after every command. */
export function lintTree(tree: SplitTree): string[] {
  const out: string[] = [];
  const cellIds = new Set<string>();
  const paneOwner = new Map<string, string>();
  const walk = (node: SplitNode, depth: number): void => {
    if (node.kind === 'leaf') {
      if (cellIds.has(node.id)) out.push(`duplicate cell id '${node.id}'`);
      cellIds.add(node.id);
      if (node.group.members.length === 0) out.push(`cell '${node.id}' has an empty tab group`);
      if (node.group.members.length > 0 && !node.group.members.includes(node.group.active)) {
        out.push(`cell '${node.id}': active '${node.group.active}' is not a member`);
      }
      const seen = new Set<string>();
      for (const pane of node.group.members) {
        if (seen.has(pane)) out.push(`cell '${node.id}': duplicate member '${pane}'`);
        seen.add(pane);
        const owner = paneOwner.get(pane);
        if (owner !== undefined && owner !== node.id) out.push(`pane '${pane}' appears in cells '${owner}' and '${node.id}'`);
        paneOwner.set(pane, node.id);
      }
      return;
    }
    if (node.children.length === 0) out.push(`empty branch at depth ${depth}`);
    if (node.children.length === 1) out.push(`non-canonical single-child branch at depth ${depth}`);
    // A ZERO weight is legitimate (a sash dragged to its stop — the solver's min cascade still
    // grants the cell its min px); what cannot stand is a negative/non-finite weight or a
    // branch whose TOTAL is zero (normalize would divide by zero).
    let sum = 0;
    for (const c of node.children) {
      if (!Number.isFinite(c.weight) || c.weight < 0) out.push(`negative or non-finite weight ${c.weight} at depth ${depth}`);
      else sum += c.weight;
      walk(c.node, depth + 1);
    }
    if (node.children.length > 0 && !(sum > 0)) out.push(`branch with zero total weight at depth ${depth}`);
  };
  walk(tree.root, 0);
  return out;
}

// ── Templates (structure-only registry — §12bis) ──────────────────────────────────────────────

export interface TemplateLeafSpec { readonly kind: 'leaf'; readonly id: string }
export interface TemplateBranchSpec { readonly kind: 'branch'; readonly children: readonly { readonly weight: number; readonly node: TemplateNodeSpec }[] }
export type TemplateNodeSpec = TemplateLeafSpec | TemplateBranchSpec;

export interface TemplateSpec {
  readonly id: string;
  readonly rootOrientation: Orientation;
  readonly root: TemplateNodeSpec;
}

const tLeaf = (id: string): TemplateLeafSpec => ({ kind: 'leaf', id });
const tRow = (...ids: string[]): TemplateBranchSpec => ({ kind: 'branch', children: ids.map((id) => ({ weight: 1, node: tLeaf(id) })) });
const grid = (tid: string, rows: number, cols: number): TemplateSpec => ({
  id: tid,
  rootOrientation: 'column',
  root: {
    kind: 'branch',
    children: Array.from({ length: rows }, (_, r) => ({
      weight: 1,
      node: tRow(...Array.from({ length: cols }, (_, c) => `${tid}:c${r * cols + c}`)),
    })),
  },
});

/** The factory templates (§12bis — registry constants, cell ids row-major, never persisted). */
export const TEMPLATE_SPECS: Readonly<Record<string, TemplateSpec>> = Object.freeze({
  t1: { id: 't1', rootOrientation: 'row', root: tLeaf('t1:c0') },
  t2: { id: 't2', rootOrientation: 'row', root: tRow('t2:c0', 't2:c1') },
  t3: { id: 't3', rootOrientation: 'row', root: tRow('t3:c0', 't3:c1', 't3:c2') },
  t4: grid('t4', 2, 2),
  t6: grid('t6', 2, 3),
  t8: grid('t8', 2, 4),
  // P6 S5 (owner ruling #3) — the VERTICAL stacks: a 'column' root over ONE branch of equal
  // leaves (orientation alternates by depth parity, so the branch children STACK). Registry-by-id
  // like every template: the §12bis ladder + lastCellByTemplate memory work unchanged.
  t2v: { id: 't2v', rootOrientation: 'column', root: tRow('t2v:c0', 't2v:c1') },
  t3v: { id: 't3v', rootOrientation: 'column', root: tRow('t3v:c0', 't3v:c1', 't3v:c2') },
});

/** Materialize a template: assign a tab group per declared cell (the store's application seam). */
export function treeFromTemplate(spec: TemplateSpec, assign: (cellId: string) => TabGroup): SplitTree {
  const walk = (node: TemplateNodeSpec): SplitNode =>
    node.kind === 'leaf'
      ? { kind: 'leaf', id: node.id, group: assign(node.id) }
      : { kind: 'branch', children: node.children.map((c) => ({ weight: c.weight, node: walk(c.node) })) };
  return { root: walk(spec.root), rootOrientation: spec.rootOrientation };
}
