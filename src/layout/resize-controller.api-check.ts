// src/layout/resize-controller.api-check.ts — compile-only consumer PINNING the W3 contract.
// Never bundled or run. Freezes: the FloatHit domain (exhaustive switch), drag signature,
// cursor totality, and the latched sash session surface.

import {
  RESIZE_HANDLE_PX, HEADER_PX, hitTestHandle, cursorFor, applyHandleDrag, createSashSession,
} from './resize-controller.ts';
import type { DragConstraints, FloatHit, Point, Rect, SashSession } from './resize-controller.ts';
import type { SolveInput } from './layout-solver.ts';
import type { LayoutCommand } from './layout-store.ts';
import type { SplitTree } from './split-tree.ts';

declare const input: SolveInput;
declare const rect: Rect;
declare const p: Point;

const bandTouch: number = RESIZE_HANDLE_PX.touch + HEADER_PX;
void bandTouch;

const hit: FloatHit = hitTestHandle(p, rect, { pointerType: 'mouse', handlePx: 10, headerPx: 30 });
const cursor: string = cursorFor(hit);
void cursor;

const c: DragConstraints = { minW: 80, minH: 60, bounds: rect };
const dragged: Rect = applyHandleDrag(rect, 'se', 5, 5, c);
void dragged;

const session: SashSession = createSashSession({ home: 'root', input, branchPath: [0], seam: 1 });
const preview: SplitTree = session.previewTree(42);
const cmd: LayoutCommand = session.commitCommand(42);
void preview; void cmd;

// Exhaustive FloatHit routing — a new member must be handled here first.
function route(h: FloatHit): string {
  switch (h) {
    case 'n': case 's': case 'e': case 'w': case 'nw': case 'ne': case 'se': case 'sw': return 'resize';
    case 'header': return 'move';
    case 'inside': return 'content';
    case null: return 'miss';
    default: { const never: never = h; return never; }
  }
}
void route;

// @ts-expect-error — applyHandleDrag takes a ResizeHandleId, never 'header'
applyHandleDrag(rect, 'header', 0, 0, c);
// @ts-expect-error — pointerType is required on hit options
hitTestHandle(p, rect, {});
// @ts-expect-error — the session surface is closed (no live re-anchoring)
session.rebase(input);
