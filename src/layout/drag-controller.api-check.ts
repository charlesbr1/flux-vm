// src/layout/drag-controller.api-check.ts — compile-only consumer PINNING the I1 contract.
// Never bundled or run. Freezes: the injected-seams options shape, the intent feed, and the
// minimal controller surface.

import { createDragController } from './drag-controller.ts';
import type { DragController, DragControllerOptions, Rect } from './drag-controller.ts';
import type { GestureIntent } from './gesture.ts';

declare const opts: DragControllerOptions;
declare const intent: GestureIntent;

const ctl: DragController = createDragController(opts);
const consumed: boolean = ctl.intent(intent);
const on: boolean = ctl.active();
ctl.dispose();
void consumed; void on;

const r: Rect = { x: 0, y: 0, w: 1, h: 1 };
void r;

// @ts-expect-error — dispatch is required (the model seam has no default)
createDragController({ ...opts, dispatch: undefined });
// @ts-expect-error — topZ is required (§6 bring-to-front seam; a default would rebury undocks)
createDragController({ ...opts, topZ: undefined });
// @ts-expect-error — previews are required, ISOLATED omission (topZ present so the error
// can only come from the missing preview callbacks — the pin above owns the topZ clause)
createDragController({ dispatch: opts.dispatch, layout: opts.layout, fitInput: opts.fitInput, mintCellId: opts.mintCellId, topZ: opts.topZ, floatRectOf: opts.floatRectOf, solveInput: opts.solveInput, resizeConstraintsOf: opts.resizeConstraintsOf });
// @ts-expect-error — the controller surface is closed (no direct session access)
ctl.session;
