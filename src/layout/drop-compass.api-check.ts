// src/layout/drop-compass.api-check.ts — compile-only consumer PINNING the W2 contract.
// Never bundled or run. Freezes: the DropZone union (exhaustive switch), the pure resolver,
// the Schmitt latch surface, ghost gating and command minting signatures.

import {
  HIT_TARGET_PX, CENTER_BAND, DEGRADE_FACTOR, HYSTERESIS_SLOP_FACTOR,
  resolveDropZone, createDropCompass, nearestGutter, wouldFit, commandForDrop, compassLayoutOf,
  ghostTreeForDrop,
} from './drop-compass.ts';
import type { CompassLayout, DropCompass, DropZone, FitInput, MintOptions, Point, ResolveOptions } from './drop-compass.ts';
import type { SolvedLayout } from './layout-solver.ts';
import type { LayoutCommand } from './layout-store.ts';

declare const layout: CompassLayout;
declare const solved: SolvedLayout;
declare const fit: FitInput;
declare const mint: MintOptions;

const n1: number = HIT_TARGET_PX.touch + CENTER_BAND + DEGRADE_FACTOR + HYSTERESIS_SLOP_FACTOR;
void n1;

const p: Point = { x: 1, y: 2 };
const opts: ResolveOptions = { pointerType: 'mouse' };
const zone: DropZone = resolveDropZone(p, layout, opts);
const compass: DropCompass = createDropCompass({ pointerType: 'touch' });
const stable: DropZone = compass.update(p, layout);
compass.reset();
const g = nearestGutter(p, layout, opts);
const fits: boolean = wouldFit(zone, fit);
const cmd: LayoutCommand | null = commandForDrop(zone, mint);
const derived: CompassLayout = compassLayoutOf(solved, 2);
const ghost: import('./split-tree.ts').SplitTree | null = ghostTreeForDrop(zone, fit.tree, 'cell:preview');
void ghost;
void stable; void g; void fits; void cmd; void derived;

// Exhaustive switch — a new zone kind must be handled here first.
function route(z: DropZone): string {
  switch (z.kind) {
    case 'tab': return z.cellId;
    case 'split': return `${z.cellId}:${z.edge}`;
    case 'gutter': return `${z.branchPath.join('/')}@${z.seam}`;
    case 'container-edge': return z.edge;
    case 'none': return '';
    default: { const never: never = z; return never; }
  }
}
void route;

// @ts-expect-error — the zone union is CLOSED: unknown kinds are rejected
const badZone: DropZone = { kind: 'ribbon' };
void badZone;
// @ts-expect-error — pointerType is required (per-type bands are load-bearing)
resolveDropZone(p, layout, {});
// @ts-expect-error — FitInput.paneMins is required (the ghost cell must have mins)
const badFit: FitInput = { tree: fit.tree, containerCss: fit.containerCss, gutterCss: 8, minsOf: fit.minsOf };
void badFit;
