// src/layout/layout-dom.api-check.ts — compile-only consumer PINNING the T-B composer contract.
// Never bundled or run. Freezes: the injected-seam options shape (model/scheduler/frames/
// adapter/renderer + the per-pane policy callbacks), the nullable rendererHost, and the
// minimal LayoutDom surface (controller + invalidate/refresh/dispose).

import { createLayoutDom } from './layout-dom.ts';
import type { LayoutDom, LayoutDomOptions, PaneMount } from './layout-dom.ts';

declare const opts: LayoutDomOptions;

const dom: LayoutDom = createLayoutDom(opts);
dom.invalidate();
dom.refresh();
dom.dispose();
const consumed: boolean = dom.controller.intent({ kind: 'cancel', reason: 'escape' });
void consumed;

declare const mount: PaneMount;
void mount.mount;
void mount.unmount;

// @ts-expect-error — the model seam is required (no default hub)
createLayoutDom({ ...opts, model: undefined });
// @ts-expect-error — rendererHost is REQUIRED (explicitly nullable, never omitted — the
// null case is the pure-chrome mode, a deliberate choice the caller must make)
createLayoutDom({ ...opts, rendererHost: undefined });
// @ts-expect-error — the LayoutDom surface is closed (no direct uiState/render access)
dom.render;
