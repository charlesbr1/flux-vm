// src/layout/split-tree.api-check.ts — compile-only consumer PINNING the split-tree contract.
// Never bundled or run. Freezes: the kind-discriminated node union, DEEP readonly-ness of the
// tree data, the closed SplitDirection/Orientation unions, the structure-only nature of
// TemplateSpec (a template leaf carries NO group), and the op signatures.

import {
  orientationAt, flipOrientation, findLeaf, leaves, mapLeaf,
  splitLeaf, closeLeaf, insertAtGutter, transferWeight, normalizeTree, lintTree,
  TEMPLATE_SPECS, treeFromTemplate,
} from './split-tree.ts';
import type {
  Orientation, SplitDirection, SplitTree, SplitNode, SplitLeaf, SplitBranch, SplitChild,
  BranchPath, TabGroup, TemplateSpec, TemplateNodeSpec, LeafHit,
} from './split-tree.ts';

// ── Pin: the discriminated union narrows on kind.
declare const node: SplitNode;
if (node.kind === 'leaf') {
  const g: TabGroup = node.group;
  void g;
} else {
  const cs: readonly SplitChild[] = node.children;
  void cs;
}
// @ts-expect-error — a leaf has no children
const badLeaf = (l: SplitLeaf): unknown => l.children;
void badLeaf;
// @ts-expect-error — a branch has no group
const badBranch = (b: SplitBranch): unknown => b.group;
void badBranch;

// ── Pin: deep readonly-ness (the tree is immutable data).
declare const tree: SplitTree;
// @ts-expect-error — rootOrientation is readonly
tree.rootOrientation = 'column';
declare const child: SplitChild;
// @ts-expect-error — weight is readonly
child.weight = 2;
declare const group: TabGroup;
// @ts-expect-error — members is a readonly array
group.members.push('x');

// ── Pin: closed unions.
const o: Orientation = 'row';
void o;
// @ts-expect-error — orientations are row|column only
const badO: Orientation = 'horizontal';
void badO;
const d: SplitDirection = 'north';
void d;
// @ts-expect-error — directions are the four compass points
const badD: SplitDirection = 'up';
void badD;

// ── Pin: BranchPath is readonly.
declare const path: BranchPath;
// @ts-expect-error — a path is never mutated in place
path.push(0);

// ── Pin: templates are STRUCTURE-ONLY (no groups before materialization).
const spec: TemplateSpec = TEMPLATE_SPECS.t4;
declare const tnode: TemplateNodeSpec;
if (tnode.kind === 'leaf') {
  const id: string = tnode.id;
  void id;
  // @ts-expect-error — a template leaf carries no tab group (assignment happens at treeFromTemplate)
  const g2: TabGroup = tnode.group;
  void g2;
}
const materialized: SplitTree = treeFromTemplate(spec, (cellId: string): TabGroup => ({ members: [cellId], active: cellId }));
void materialized;

// ── Pin: op signatures (inputs and outputs typed end to end).
const t2: SplitTree = splitLeaf(tree, 'a', 'west', { kind: 'leaf', id: 'n', group: { members: ['p'], active: 'p' } });
const t3: SplitTree = closeLeaf(t2, 'n');
const t4: SplitTree = insertAtGutter(t3, [0], 1, { kind: 'leaf', id: 'm', group: { members: ['q'], active: 'q' } });
const t5: SplitTree = transferWeight(t4, [], 0, 0.25);
const t6: SplitTree = normalizeTree(t5);
const t7: SplitTree = mapLeaf(t6, 'm', (leaf: SplitLeaf): SplitLeaf => leaf);
const hit: LeafHit | null = findLeaf(t7, 'm');
const ls: SplitLeaf[] = leaves(t7);
const violations: string[] = lintTree(t7);
const at: Orientation = orientationAt('row', 3);
const flipped: Orientation = flipOrientation(at);
void hit; void ls; void violations; void flipped;
