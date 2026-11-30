// src/layout/container-adapter.ts — ResizeObserver + dpr → size/dpr callbacks (palier 2b · T-D).
//
// The container size + device-pixel-ratio translator. AMBIENT-PURE BY INJECTION: the element,
// a ResizeObserver factory, and (optionally) matchMedia + a dpr reader all arrive injected.
// Feeds the composer's scheduler.setContainer and the pointer adapter's refreshRect().
//
//  · Initial size is emitted SYNCHRONOUSLY from getBoundingClientRect (no first-frame gap).
//  · ResizeObserver → onSize from contentBoxSize (inline/block), with a contentRect fallback
//    for engines that don't populate contentBoxSize.
//  · dpr is watched with the matchMedia `(resolution: <dpr>dppx)` trick and RE-ARMED on every
//    change (a media query list is one-shot at a fixed threshold — forgetting to re-arm is
//    the classic bug that silences dpr changes after the first).

export interface RectLike { readonly width: number; readonly height: number }
export interface ResizeEntryLike {
  readonly contentBoxSize?: readonly { readonly inlineSize: number; readonly blockSize: number }[];
  readonly contentRect: RectLike;
}
export interface ResizeObserverLike { observe(el: unknown): void; disconnect(): void; }
export type ResizeObserverFactory = (cb: (entries: readonly ResizeEntryLike[]) => void) => ResizeObserverLike;
export interface MediaQueryLike {
  addEventListener(type: 'change', fn: () => void): void;
  removeEventListener(type: 'change', fn: () => void): void;
}
export interface ContainerElLike { getBoundingClientRect(): RectLike; }

export interface CssSize { readonly w: number; readonly h: number }

export interface ContainerAdapterOptions {
  readonly el: ContainerElLike;
  readonly makeResizeObserver: ResizeObserverFactory;
  readonly onSize: (size: CssSize) => void;
  /** dpr watch (optional — omit in size-only contexts). All three required together. */
  readonly matchMedia?: (query: string) => MediaQueryLike;
  readonly getDpr?: () => number;
  readonly onDpr?: (dpr: number) => void;
}

export interface ContainerAdapter { dispose(): void; }

const sizeOf = (e: ResizeEntryLike): CssSize => {
  const box = e.contentBoxSize?.[0];
  return box !== undefined ? { w: box.inlineSize, h: box.blockSize } : { w: e.contentRect.width, h: e.contentRect.height };
};

export function createContainerAdapter(opts: ContainerAdapterOptions): ContainerAdapter {
  const r0 = opts.el.getBoundingClientRect();
  opts.onSize({ w: r0.width, h: r0.height });        // synchronous initial emit

  const ro = opts.makeResizeObserver((entries) => {
    if (entries.length > 0) opts.onSize(sizeOf(entries[entries.length - 1]));
  });
  ro.observe(opts.el);

  let mql: MediaQueryLike | null = null;
  const dprOn = opts.matchMedia !== undefined && opts.getDpr !== undefined && opts.onDpr !== undefined;
  const onDprChange = (): void => {
    mql?.removeEventListener('change', onDprChange);
    opts.onDpr?.(opts.getDpr?.() ?? 1);
    armDpr();                                        // re-arm at the NEW dpr threshold (one-shot trap)
  };
  const armDpr = (): void => {
    if (!dprOn) return;
    mql = (opts.matchMedia as (q: string) => MediaQueryLike)(`(resolution: ${opts.getDpr?.() ?? 1}dppx)`);
    mql.addEventListener('change', onDprChange);
  };
  armDpr();

  return {
    dispose() {
      ro.disconnect();
      mql?.removeEventListener('change', onDprChange);
      mql = null;
    },
  };
}
