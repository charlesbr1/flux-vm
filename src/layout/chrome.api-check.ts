// src/layout/chrome.api-check.ts — compile-only consumer PINNING the W6 contract.
// Never bundled or run. Freezes: pure renderers returning VElement|null, injected title/intent
// seams, the island lifecycle pair, and the DropZone coupling.

import { renderTabBar, renderCompass, renderCell, renderGutters, renderFloat } from './chrome.ts';
import type { CellChromeProps, CompassProps, TabBarProps, RectCss, GutterChromeProps, FloatChromeProps } from './chrome.ts';
import type { VElement } from './vnode.ts';
import type { DropZone } from './drop-compass.ts';

declare const zone: DropZone;
declare const rect: RectCss;

const barProps: TabBarProps = {
  cellId: 'c', group: { members: ['a', 'b'], active: 'a' },
  titleOf: (id: string) => id, focusedPane: null,
  onSelect: (id: string) => () => void id,
  onClose: (id: string) => () => void id,
};
const bar: VElement | null = renderTabBar(barProps);
void bar;

const compassProps: CompassProps = { zone, containerCss: { w: 800, h: 600 }, cellRect: rect, fits: true };
const compass: VElement | null = renderCompass(compassProps);
void compass;

const cellProps: CellChromeProps = {
  ...barProps, rect,
  mountContent: (slot: unknown) => void slot,
  unmountContent: (slot: unknown) => void slot,
};
const cell: VElement = renderCell(cellProps);
void cell;

// ── T-A rider pins ──
const gutterProps: GutterChromeProps = {
  gutters: [{ branchPath: [0], seam: 1, axis: 'row', rect }],
  hitPadPx: 4,
};
const gutters: VElement = renderGutters(gutterProps);
void gutters;

const floatProps: FloatChromeProps = {
  paneId: 'p', rect, z: 3, focused: false,
  titleOf: (id: string) => id,
  onClose: (id: string) => () => void id,
  mountContent: (slot: unknown) => void slot,
  unmountContent: (slot: unknown) => void slot,
};
const float: VElement = renderFloat(floatProps);
void float;

// @ts-expect-error — z is required (stacking belongs to the model, no silent default)
renderFloat({ paneId: 'p', rect, focused: false, titleOf: (id: string) => id, onClose: (id: string) => () => void id, mountContent: (s: unknown) => void s, unmountContent: (s: unknown) => void s });

// @ts-expect-error — titleOf is required (PaneRecord has no title; display policy is injected)
renderTabBar({ cellId: 'c', group: { members: ['a'], active: 'a' }, focusedPane: null, onSelect: (i: string) => () => void i, onClose: (i: string) => () => void i });
// @ts-expect-error — fits is required (§10.1 ghost gate is load-bearing, no silent default)
renderCompass({ zone, containerCss: { w: 1, h: 1 } });
// @ts-expect-error — the island pair is required (content lifecycle is the consumer's)
renderCell({ ...barProps, rect, mountContent: (s: unknown) => void s });
