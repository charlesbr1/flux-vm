// src/layout/pointer-adapter.api-check.ts — compile-only consumer PINNING the T-D contracts.
// Never bundled or run. Freezes: hitTargetOf's pure signature, the two adapter option shapes
// (injected root / gesture sink / key host; injected element / RO factory / media seam), and
// the returned surfaces. A real Element / PointerEvent / ResizeObserver / MediaQueryList
// satisfies the structural seams at the T-E page entry.

import { createPointerAdapter, hitTargetOf } from './pointer-adapter.ts';
import type { PointerAdapter, GesturePointerSink, PointerRoot, KeyBlurHost, HitEl } from './pointer-adapter.ts';
import { createContainerAdapter } from './container-adapter.ts';
import type { ContainerAdapter, ResizeObserverFactory, MediaQueryLike, ContainerElLike } from './container-adapter.ts';
import type { GestureTarget } from './gesture.ts';

declare const el: HitEl;
declare const root: PointerRoot;
declare const sink: GesturePointerSink;
declare const keyHost: KeyBlurHost;

const target: GestureTarget | null = hitTargetOf(el);
void target;

const pa: PointerAdapter = createPointerAdapter({ root, gesture: sink, keyHost });
pa.refreshRect();
pa.dispose();

declare const containerEl: ContainerElLike;
declare const makeRO: ResizeObserverFactory;
declare const matchMedia: (q: string) => MediaQueryLike;

const ca: ContainerAdapter = createContainerAdapter({
  el: containerEl, makeResizeObserver: makeRO, onSize: (s: { w: number; h: number }) => void s,
  matchMedia, getDpr: () => 2, onDpr: (d: number) => void d,
});
ca.dispose();
// dpr watch is optional (size-only mode):
createContainerAdapter({ el: containerEl, makeResizeObserver: makeRO, onSize: () => {} });

// @ts-expect-error — the gesture sink is required (the adapter drives it; no default)
createPointerAdapter({ root, keyHost });
// @ts-expect-error — onSize is required (the whole point of the container adapter)
createContainerAdapter({ el: containerEl, makeResizeObserver: makeRO });
