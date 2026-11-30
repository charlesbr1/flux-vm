// src/layout/chrome.ts — the first LM chrome in vnodes (P-LM wave 2 · W6, spec §12 + §10.1 + §3).
//
// PURE RENDERERS: (props) → VNode | null. This module is the §20.2 reconciler DE-RISK — the
// first real consumer of the sealed F5 vnode/reconciler stack, exercising the two features it
// exists for: KEYED children (tab reorder must MOVE nodes, never recreate) and ISLAND leaves
// (a cell's content mounts once and survives every chrome re-render around it).
//
// Contract decisions this module pins:
//  · renderTabBar: « un pane seul = groupe de 1, PAS de barre rendue » (§10.1) — returns null
//    for ≤ 1 member. Tabs are KEYED BY paneId (reorder-stable); the active tab and the
//    focused-pane state are classes; each tab carries a close button whose handler ref comes
//    from props (the chrome never dispatches — consumers wire the intents).
//  · renderCompass (§12): one overlay per resolved DropZone kind — the 5-zone diamond on a
//    cell (active sector marked, .rejected when the ghost gate says the drop would not fit
//    §10.1 « la boussole grise la zone »), a seam bar on a gutter, an edge band on a
//    container edge, null for 'none'. Deterministic: same props ⇒ deepEqual vnode.
//  · renderCell: tab bar (maybe null) + ONE island keyed `content:<cellId>` whose mount/
//    unmount come from props — the pane content lifecycle belongs to the integration layer;
//    the chrome only guarantees the island's identity so re-renders never remount it.
//  · Geometry is passed IN (solved css rects) and emitted as inline style strings — the
//    chrome computes nothing (the solver owns the pixel, §10.1).
//
// T-A riders (palier 2b — see docs/DESIGN-liquid-layout-palier2b.md):
//  · renderCell: single-member cells render a `.lm-cell-header` — the EXACT complement of
//    the §10.1 bar rule (every cell has exactly ONE chrome band, minimal-chrome doctrine);
//    it is the docked pane's only drag/a11y anchor (spec §9/§2bis/§a11y). Multi-member
//    cells keep per-pane anchors (the tabs); whole-group drag = graved future extension.
//  · renderGutters: one `.lm-gutter` hit div per solved gutter (data-gutter key = the
//    controller's `${branchPath.join('/')}@${seam}` format), grown ±hitPadPx along the
//    perpendicular axis (mirror of W2's grownGutterRect), per-axis resize cursor,
//    touch-action:none — sash hit-testing becomes 100% DOM-walk.
//  · renderFloat: `.lm-float` = header + content island keyed `content:<paneId>` + the 8
//    §9 resize handles (data-handle = gesture's ResizeHandleId vocabulary, verbatim).

import type { VChild, VElement, HandlerRef } from './vnode.ts';
import { h, hIsland } from './vnode.ts';
import type { CompassLayout, DropZone } from './drop-compass.ts';
import type { ResizeHandleId } from './gesture.ts';
import type { TabGroup } from './split-tree.ts';

export interface RectCss { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

const px = (r: RectCss): string =>
  `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`;

// ── Tab bar (§10.1 — keyed by paneId, single-member groups render nothing) ───────────────────

export interface TabBarProps {
  readonly cellId: string;
  readonly group: TabGroup;
  /** display title policy — the store's PaneRecord is content-agnostic (no title field). */
  readonly titleOf: (paneId: string) => string;
  readonly focusedPane: string | null;
  /** intent seams — the chrome never dispatches; ids ride the closure the consumer builds. */
  readonly onSelect: (paneId: string) => HandlerRef;
  readonly onClose: (paneId: string) => HandlerRef;
  /** P6 rider #1 — the link-group chip resolver, PER MEMBER (chart panes only; null/absent =
   *  no chip, byte-identical tab — the exact headerOf contract). */
  readonly linkChipOf?: (paneId: string) => LinkChip | null;
  /** §13 S4-4b (E) — the pane MENU intent seam. ABSENT ⇒ no button rendered, byte-identical
   *  chrome (the `linkChipOf` contract, verbatim). The page owns the flyout: the chrome stays
   *  VDOM-pure and never touches a DOM library. */
  readonly onPaneMenu?: (paneId: string) => HandlerRef;
}

export function renderTabBar(props: TabBarProps): VElement | null {
  const { group } = props;
  if (group.members.length <= 1) return null;      // §10.1: a group of 1 renders no bar
  return h('div', { attrs: { class: 'lm-tabbar', 'data-cell': props.cellId } },
    ...group.members.map((paneId) => {
      const title = props.titleOf(paneId);
      const active = group.active === paneId;
      const focused = props.focusedPane === paneId;
      const cls = `lm-tab${active ? ' active' : ''}${focused ? ' focused' : ''}`;
      // rider #1 — the link-group chip, PER TAB (headerOf order: chip first). A background
      // member keeps its chip visible and cyclable without activation.
      const chip = props.linkChipOf?.(paneId);
      // tabindex mirrors headerOf — the pointer-adapter kbd route (Ctrl+Enter, kind 'tab')
      // was wired but UNREACHABLE: a tab could never hold focus (seal p4, witness-caught).
      return h('div', { key: paneId, attrs: { class: cls, 'data-pane': paneId, tabindex: '0', 'aria-label': title, style: 'touch-action:none' }, on: { click: props.onSelect(paneId) } },
        ...(chip != null ? [linkChipOf(chip)] : []),
        h('span', { attrs: { class: 'lm-tab-title' } }, title),
        // PAR ONGLET aussi : sans cela un utilisateur à deux onglets n'aurait aucun accès au
        // geste, et le trou serait exactement celui qu'on prétend fermer.
        ...(props.onPaneMenu !== undefined ? [menuButtonOf(paneId, title, props.onPaneMenu(paneId), 'lm-tab-menu')] : []),
        h('button', { attrs: { class: 'lm-tab-close', 'aria-label': `close ${title}` }, on: { click: props.onClose(paneId) } }, '×'),
      );
    }),
  );
}

// ── Compass overlay (§12 — one shape per zone kind, ghost-gated) ─────────────────────────────

export interface CompassProps {
  readonly zone: DropZone;
  /** the hovered cell's SETTLED rect (required for tab/split zones). */
  readonly cellRect?: RectCss;
  /** the gutter's grab-band rect (required for gutter zones). */
  readonly gutterRect?: RectCss;
  readonly containerCss: { readonly w: number; readonly h: number };
  /** §10.1 ghost gate — false greys the active zone (.rejected). */
  readonly fits: boolean;
}

const SECTORS: readonly ['n' | 's' | 'e' | 'w' | 'tab', string][] = Object.freeze([
  ['n', 'lm-compass-n'], ['s', 'lm-compass-s'], ['e', 'lm-compass-e'], ['w', 'lm-compass-w'],
  ['tab', 'lm-compass-tab'],
]);

export function renderCompass(props: CompassProps): VElement | null {
  const { zone, fits } = props;
  const stateCls = fits ? 'active' : 'active rejected';
  switch (zone.kind) {
    case 'none':
      return null;
    case 'tab': case 'split': {
      const rect = props.cellRect;
      if (!rect) return null;                       // no settled rect yet: nothing to draw
      const hot = zone.kind === 'tab' ? 'tab' : zone.edge;
      return h('div', { attrs: { class: 'lm-compass', style: `position:absolute;${px(rect)}` } },
        ...SECTORS.map(([sector, cls]) =>
          h('div', { key: sector, attrs: { class: sector === hot ? `${cls} ${stateCls}` : cls } })));
    }
    case 'gutter': {
      const rect = props.gutterRect;
      if (!rect) return null;
      return h('div', {
        attrs: {
          class: `lm-compass-seam ${stateCls}`,
          style: `position:absolute;${px(rect)}`,
          'data-seam': `${zone.branchPath.join('/')}@${zone.seam}`,
        },
      });
    }
    case 'container-edge': {
      const { w, h: hh } = props.containerCss;
      const band = 12;
      const rect: RectCss =
        zone.edge === 'w' ? { x: 0, y: 0, w: band, h: hh }
        : zone.edge === 'e' ? { x: w - band, y: 0, w: band, h: hh }
        : zone.edge === 'n' ? { x: 0, y: 0, w, h: band }
        : { x: 0, y: hh - band, w, h: band };
      return h('div', {
        attrs: {
          class: `lm-compass-edge ${stateCls}`,
          style: `position:absolute;${px(rect)}`,
          'data-edge': zone.edge,
        },
      });
    }
  }
}

// ── Cell chrome (tab bar + the content ISLAND — identity `content:<cellId>`) ─────────────────

export interface CellChromeProps {
  readonly cellId: string;
  readonly rect: RectCss;
  readonly group: TabGroup;
  readonly titleOf: (paneId: string) => string;
  readonly focusedPane: string | null;
  readonly onSelect: (paneId: string) => HandlerRef;
  readonly onClose: (paneId: string) => HandlerRef;
  /** P6 S5 C6 (§3.2) — the ACTIVE pane renders into the GPU scene canvas BELOW the pane DOM:
   *  the cell must go transparent (`lm-cell--chart`) so the canvas shows through; non-chart
   *  cells keep the opaque panel background. Absent = false (opaque), byte-identical. */
  readonly chart?: boolean;
  /** island lifecycle pair — bound at mount time (§3): the content layer owns the inside. */
  readonly mountContent: (slot: unknown) => void;
  readonly unmountContent: (slot: unknown) => void;
  /** P6 S7 U1 — the link-group chip resolver (chart panes only; null/absent = no chip). */
  readonly linkChipOf?: (paneId: string) => LinkChip | null;
  /** §13 S4-4b (E) — the pane MENU intent seam. ABSENT ⇒ no button rendered, byte-identical
   *  chrome (the `linkChipOf` contract, verbatim). The page owns the flyout: the chrome stays
   *  VDOM-pure and never touches a DOM library. */
  readonly onPaneMenu?: (paneId: string) => HandlerRef;
  /** SV4 — the ⧉ float affordance on DOCKED single-pane headers (§13bis discoverability:
   *  the drag-out gesture is invisible; this button names it). Absent = no button. */
  readonly onFloat?: (paneId: string) => HandlerRef;
}

/** The cell chrome band height, css px — SSOT for geometry consumers (P6 S5 C6: syncRegion
 *  insets the chart-cell rect by it so the scene canvas covers the ISLAND, i.e. exactly the
 *  legacy in-island canvas box). Keep in step with `.lm-cell-header`/`.lm-tabbar { height }`
 *  in chrome.css — both bands are this tall, single-pane and tabbed cells alike. */
export const CHROME_BAND_CSS = 24;

/** P6 S7 U1 — the link-group CHIP descriptor a header may carry (chart panes only; null =
 *  no chip, byte-identical header). group = the record's raw value (g1..g4 canonical; any
 *  other non-null string is a LEGACY group — its own sync key, styled neutrally, cycling
 *  from it migrates to g1). */
export type LinkChip = { readonly group: string | null; readonly onCycle: HandlerRef };

const CANON_GROUP_RE = /^g[1-4]$/;
function linkChipOf(chip: LinkChip): VElement {
  const g = chip.group;
  const mod = g === null ? 'none' : CANON_GROUP_RE.test(g) ? g : 'legacy';
  const name = g === null ? 'Groupe de lien : aucun' : `Groupe de lien : ${CANON_GROUP_RE.test(g) ? g.slice(1) : g}`;
  return h('button', {
    attrs: {
      class: `lm-link-chip lm-link-chip--${mod}`,
      'data-link-group': g ?? '',
      'aria-label': name, title: name,
      style: 'touch-action:none',
    },
    on: { click: chip.onCycle },
  });
}

// T-A: the shared header band — the grab + a11y anchor of a docked single pane or a float.
/** §13 S4-4b (E)/§17 — the pane MENU button. OPTIONAL by construction: a page that does not wire
 *  `onMenu` renders byte-identically to pre-S4-4b, so no golden moves. It is a real `<button>`
 *  (focusable in the roving order, activable at the keyboard) and NEVER a ctrl-flavoured
 *  `contextmenu` — on macOS Ctrl+click IS the right click, and hijacking it kills the chord and
 *  wedges headed teardowns for 300 s on the native NSMenu (leçon P6). `data-pane-menu` is the
 *  hook the page anchors its flyout on; `aria-haspopup` announces the menu to AT. */
const menuButtonOf = (paneId: string, title: string, onMenu: HandlerRef, cls: string): VElement =>
  h('button', {
    attrs: { class: cls, 'data-pane-menu': paneId, 'aria-haspopup': 'menu', 'aria-label': `menu ${title}`, title: `Actions — ${title}` },
    on: { click: onMenu },
  }, '⋯');

function headerOf(paneId: string, title: string, focused: boolean, onClose: HandlerRef, linkChip?: LinkChip | null, onMenu?: HandlerRef, onFloat?: HandlerRef): VElement {
  const kids: VChild[] = [];
  if (linkChip != null) kids.push(linkChipOf(linkChip));
  kids.push(h('span', { attrs: { class: 'lm-header-title' } }, title));
  if (onMenu !== undefined) kids.push(menuButtonOf(paneId, title, onMenu, 'lm-header-menu'));
  if (onFloat != null) kids.push(h('button', { attrs: { class: 'lm-header-float', 'aria-label': `détacher ${title} en flottant`, title: 'Flotter' }, on: { click: onFloat } }, '⧉'));
  kids.push(h('button', { attrs: { class: 'lm-header-close', 'aria-label': `close ${title}` }, on: { click: onClose } }, '×'));
  return h('div', {
    attrs: {
      class: `lm-cell-header${focused ? ' focused' : ''}`,
      'data-pane': paneId, tabindex: '0', 'aria-label': title,
      style: 'touch-action:none',
    },
  }, ...kids);
}

export function renderCell(props: CellChromeProps): VElement {
  const bar = renderTabBar(props);
  const children: VChild[] = [];
  if (bar !== null) children.push(bar);
  else {
    // T-A rider: single-member cell → header (the exact complement of §10.1's bar rule).
    const only = props.group.active;
    children.push(headerOf(only, props.titleOf(only), props.focusedPane === only, props.onClose(only), props.linkChipOf?.(only), props.onPaneMenu?.(only), props.onFloat?.(only)));
  }
  children.push(hIsland(`content:${props.cellId}`, props.mountContent, props.unmountContent));
  return h('div', {
    key: props.cellId,
    attrs: { class: `lm-cell${props.chart === true ? ' lm-cell--chart' : ''}`, 'data-cell': props.cellId, style: `position:absolute;${px(props.rect)}` },
  }, ...children);
}

// ── T-A riders: gutter hit divs + float chrome (§9) ──────────────────────────────────────────

export interface GutterChromeProps {
  readonly gutters: CompassLayout['gutters'];
  /** hit-band padding per side along the PERPENDICULAR axis (default GUTTER_HIT_PAD → an 8px
   *  gutter hits at 12px, the W2 mouse band; coarse pointers can widen via page CSS). */
  readonly hitPadPx?: number;
  /** §5.5 frost class per gutter key (frost-policy.frostClassFor) — absent ⇒ bare 'lm-gutter'
   *  (pages without the frost wiring render byte-identically). */
  readonly frostOf?: (key: string) => string | undefined;
}

/** The default hit-band pad — shared with the composer's frost decision (§5.5 judges the
 *  rect the element actually PAINTS, which is this grown band). */
export const GUTTER_HIT_PAD = 2;

/** The PAINTED gutter rect: the solver rect grown ±pad along the perpendicular axis.
 *  A 'row' branch lays children side by side ⇒ a VERTICAL bar dragged horizontally (same
 *  convention as the drag-controller's axis projection) — grow along x. Exported because
 *  the frost decision must use the SAME rect the element paints: the grown band overlaps
 *  the neighbour cells by pad px, and backdrop-filter costs wherever the element paints,
 *  covered or not. */
export const grownGutterRect = (g: CompassLayout['gutters'][number], pad: number): RectCss =>
  g.axis === 'row'
    ? { x: g.rect.x - pad, y: g.rect.y, w: g.rect.w + 2 * pad, h: g.rect.h }
    : { x: g.rect.x, y: g.rect.y - pad, w: g.rect.w, h: g.rect.h + 2 * pad };

export function renderGutters(props: GutterChromeProps): VElement {
  const pad = props.hitPadPx ?? GUTTER_HIT_PAD;
  return h('div', { attrs: { class: 'lm-gutters' } },
    ...props.gutters.map((g) => {
      const key = `${g.branchPath.join('/')}@${g.seam}`;
      const r = grownGutterRect(g, pad);
      const cursor = g.axis === 'row' ? 'col-resize' : 'row-resize';
      const frost = props.frostOf?.(key);
      return h('div', {
        key,
        attrs: { class: `lm-gutter${frost !== undefined ? ` ${frost}` : ''}`, 'data-gutter': key, style: `position:absolute;${px(r)};cursor:${cursor};touch-action:none` },
      });
    }),
  );
}

export interface FloatChromeProps {
  readonly paneId: string;
  readonly rect: RectCss;
  readonly z: number;
  readonly focused: boolean;
  readonly titleOf: (paneId: string) => string;
  readonly onClose: (paneId: string) => HandlerRef;
  readonly mountContent: (slot: unknown) => void;
  readonly unmountContent: (slot: unknown) => void;
  /** §5.5 frost class (frost-policy.frostClassFor over SETTLED rects) — absent ⇒ the class
   *  string is byte-identical to the pre-frost chrome (pages without the wiring unchanged). */
  readonly frostClass?: string;
  /** P6 S7 U1 — the link-group chip resolver (chart panes only; null/absent = no chip). */
  readonly linkChipOf?: (paneId: string) => LinkChip | null;
  /** §13 S4-4b (E) — the pane MENU intent seam. ABSENT ⇒ no button rendered, byte-identical
   *  chrome (the `linkChipOf` contract, verbatim). The page owns the flyout: the chrome stays
   *  VDOM-pure and never touches a DOM library. */
  readonly onPaneMenu?: (paneId: string) => HandlerRef;
}

const HANDLES: readonly ResizeHandleId[] = Object.freeze(['n', 's', 'e', 'w', 'nw', 'ne', 'se', 'sw']);

const HANDLE_STYLE: Readonly<Record<ResizeHandleId, string>> = Object.freeze({
  n: 'top:-3px;left:8px;right:8px;height:6px;cursor:ns-resize',
  s: 'bottom:-3px;left:8px;right:8px;height:6px;cursor:ns-resize',
  e: 'right:-3px;top:8px;bottom:8px;width:6px;cursor:ew-resize',
  w: 'left:-3px;top:8px;bottom:8px;width:6px;cursor:ew-resize',
  nw: 'top:-3px;left:-3px;width:10px;height:10px;cursor:nwse-resize',
  ne: 'top:-3px;right:-3px;width:10px;height:10px;cursor:nesw-resize',
  se: 'bottom:-3px;right:-3px;width:10px;height:10px;cursor:nwse-resize',
  sw: 'bottom:-3px;left:-3px;width:10px;height:10px;cursor:nesw-resize',
});

export function renderFloat(props: FloatChromeProps): VElement {
  return h('div', {
    key: props.paneId,
    attrs: {
      class: `lm-float${props.focused ? ' focused' : ''}${props.frostClass !== undefined ? ` ${props.frostClass}` : ''}`,
      'data-float': props.paneId,
      style: `position:absolute;${px(props.rect)};z-index:${props.z}`,
    },
  },
    // ★ sceau p1 [HIGH] : le FLOTTANT est le TROISIÈME porteur de chrome, et il était le seul
    // sans bouton de menu — `onPaneMenu` était déclaré ici et forwardé par layout-dom, mais
    // JAMAIS passé. Conséquence composée : un satellite naît floats-only et aucune vue ne lui
    // sème d'arbre, donc il n'avait AUCUN accès au geste — exactement le trou que le paiement
    // précédent prétendait fermer pour les onglets. Trois porteurs, trois passages.
    headerOf(props.paneId, props.titleOf(props.paneId), props.focused, props.onClose(props.paneId), props.linkChipOf?.(props.paneId), props.onPaneMenu?.(props.paneId)),
    hIsland(`content:${props.paneId}`, props.mountContent, props.unmountContent),
    ...HANDLES.map((id) => h('div', {
      key: `handle:${id}`,
      attrs: { class: 'lm-handle', 'data-handle': id, 'aria-hidden': 'true', style: `position:absolute;${HANDLE_STYLE[id]};touch-action:none` },
    })),
  );
}
