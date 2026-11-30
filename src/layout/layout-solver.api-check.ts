// src/layout/layout-solver.api-check.ts — compile-only consumer PINNING the solver contract.
// Never bundled or run. Freezes: the SolveInput record (mins injected as DATA, never DOM), the
// integer-authoritative SolvedCell/SolvedGutter shapes (readonly), the pure-function surfaces
// (solveLayout ghostable, sashDragPx returns a TREE), and the allocateWithMins oracle export.

import { solveLayout, allocateWithMins, sashDragPx } from './layout-solver.ts';
import type { CellMins, SolveInput, SolvedCell, SolvedGutter, SolvedLayout } from './layout-solver.ts';
import type { SplitTree, BranchPath, Orientation } from './split-tree.ts';
import type { Rect } from './port.ts';

declare const tree: SplitTree;

// ── Pin: the input record — mins are an injected pure lookup.
const input: SolveInput = {
  tree,
  containerCss: { w: 800, h: 600 },
  dpr: 2,
  gutterCss: 6,
  minsOf: (cellId: string): CellMins => ({ minW: cellId.length, minH: 0 }),
};
const optional: SolveInput = { tree, containerCss: { w: 1, h: 1 }, dpr: 1, gutterCss: 0 };
void optional;

// ── Pin: the solved shapes are readonly, device-authoritative.
const solved: SolvedLayout = solveLayout(input);
const cell: SolvedCell = solved.cells[0];
const dev: Rect = cell.rectDev;
const css: Rect = cell.rectCss;
void dev; void css;
// @ts-expect-error — solved cells are immutable
cell.rectDev = { x: 0, y: 0, w: 0, h: 0 };
const gutter: SolvedGutter = solved.gutters[0];
const gPath: BranchPath = gutter.branchPath;
const gAxis: Orientation = gutter.axis;
void gPath; void gAxis;
// @ts-expect-error — gutter seam is readonly
gutter.seam = 3;
// @ts-expect-error — canvasDev is readonly
solved.canvasDev.w = 10;

// ── Pin: sashDragPx returns a TREE (weights rebased), not a solved layout.
const dragged: SplitTree = sashDragPx(input, [0], 0, 12.5);
void dragged;
// @ts-expect-error — the delta is a number of CSS px
sashDragPx(input, [0], 0, '12');

// ── Pin: the allocation oracle.
const shares: number[] = allocateWithMins([1, 2, 0], [0, 10, 40], 300);
void shares;
// @ts-expect-error — weights and mins are number arrays
allocateWithMins(['1'], [0], 10);
