// src/layout/pointer-adapter.ts — PointerEvents → gesture samples (palier 2b · T-D).
//
// The DOM event translator for the interaction machine. AMBIENT-PURE BY INJECTION: the root
// element, the gesture sink and the key/blur host all arrive injected; node tests drive
// structural fakes, the T-E page entry passes the real DOM.
//
// Contract decisions:
//  · HIT-TEST IS A PURE DOM-WALK (hitTargetOf): T-A made every chrome anchor DOM-addressable
//    (data-handle / .lm-tab / .lm-cell-header / data-gutter), so no coordinates are needed.
//    A press that resolves to NULL (cell content — the chart) is IGNORED: the layout grabs
//    only its own chrome; content presses pass through to the content's own handlers.
//  · SINGLE-POINTER CAPTURE: the first recognized pointerdown latches its pointerId and
//    setPointerCapture; every later pointerdown (a 2nd finger) is ignored until release. Move/
//    up/cancel of a non-latched pointerId are ignored.
//  · COALESCED MOVES: pointermove replays getCoalescedEvents in order (fallback = the event
//    itself) — no sample is dropped between frames.
//  · Escape (key host) and window blur cancel an active session; pointercancel /
//    lostpointercapture cancel too. The container rect is cached at DOWN and refreshed via
//    refreshRect() (called by the container adapter on resize) — never re-read per move.

import type { GestureTarget, PointerSample, GesturePointerType, ResizeHandleId } from './gesture.ts';

// ── Structural DOM seams ──────────────────────────────────────────────────────────────────────
export interface HitEl { closest(selector: string): HitEl | null; getAttribute(name: string): string | null; }
export interface PointerLike {
  readonly clientX: number; readonly clientY: number; readonly pointerId: number; readonly pointerType: string;
  readonly timeStamp: number; readonly shiftKey: boolean; readonly ctrlKey: boolean; readonly altKey: boolean; readonly metaKey: boolean;
  readonly target: HitEl | null;
  getCoalescedEvents?(): readonly PointerLike[];
}
export interface KeyLike {
  readonly key: string;
  /** P5 S2 kbd-lift: real KeyboardEvents carry both; older structural fakes omit them. */
  readonly ctrlKey?: boolean;
  readonly target?: unknown;
}
/** contextmenu carries less than PointerLike — and must be REFUSABLE (seal p4). */
export interface CtxMenuLike { readonly ctrlKey: boolean; readonly target: HitEl | null; preventDefault(): void; }
export interface PointerRoot {
  addEventListener(type: string, fn: (ev: PointerLike) => void): void;
  removeEventListener(type: string, fn: (ev: PointerLike) => void): void;
  setPointerCapture(pointerId: number): void;
  releasePointerCapture(pointerId: number): void;
  getBoundingClientRect(): { readonly left: number; readonly top: number };
}
export interface KeyBlurHost {
  addEventListener(type: string, fn: (ev: KeyLike) => void): void;
  removeEventListener(type: string, fn: (ev: KeyLike) => void): void;
}
/** what the adapter calls — createGestureController satisfies it structurally. */
export interface GesturePointerSink {
  down(target: GestureTarget, s: PointerSample): void;
  move(s: PointerSample): void;
  up(s: PointerSample): void;
  cancel(reason: 'pointer-cancel' | 'blur'): void;
  key(keyName: string): boolean;
}

const HANDLE_IDS = new Set<string>(['n', 's', 'e', 'w', 'nw', 'ne', 'se', 'sw']);

/** PURE hit-test: DOM element → the chrome GestureTarget, or null for content (pass-through). */
export function hitTargetOf(el: HitEl | null): GestureTarget | null {
  if (el === null) return null;
  const handle = el.closest('[data-handle]');
  if (handle !== null) {
    const h = handle.getAttribute('data-handle');
    const floatEl = handle.closest('[data-float]');
    const paneId = floatEl?.getAttribute('data-float') ?? null;
    if (h !== null && HANDLE_IDS.has(h) && paneId !== null) return { kind: 'handle', paneId, handle: h as ResizeHandleId };
  }
  const tab = el.closest('.lm-tab');
  if (tab !== null) {
    const paneId = tab.getAttribute('data-pane');
    const cellId = tab.closest('[data-cell]')?.getAttribute('data-cell') ?? null;
    // closeHit (I3 reachability seal): the × stays INSIDE its anchor (the sealed tab-close
    // precedent — a grab starting on it still drags the tab), but the TAP policy needs to
    // know the press started on the close affordance: with the root pointer-capture the
    // browser's synthesized click retargets to the root, so the delegated onClose route
    // never fires on real input — the composer's tap handler closes through this rider.
    if (paneId !== null && cellId !== null) {
      // rider #1 (the header linkHit precedent): the chip stays INSIDE its tab anchor — a
      // grab from it still drags the tab; the TAP policy cycles the group instead.
      if (el.closest('.lm-link-chip') !== null) return { kind: 'tab', paneId, cellId, linkHit: true };
      // menuHit (§13 S4-4b, le précédent closeHit/linkHit à la lettre) : le ⋯ reste DANS son
      // ancre — une prise qui part de lui traîne encore l'onglet — mais la politique de TAP doit
      // savoir que la pression a commencé sur l'affordance de menu. Sans ce rider le geste (E)
      // est INATTEIGNABLE À LA SOURIS (mesuré au sceau p2) : le pointerdown prend le
      // pointer-capture de la racine, donc le clic synthétisé RECIBLE sur elle et la route
      // déléguée est morte — exactement le mécanisme que I3 a gravé pour le ×.
      if (el.closest('[data-pane-menu]') !== null) return { kind: 'tab', paneId, cellId, menuHit: true };
      return el.closest('.lm-tab-close') !== null
        ? { kind: 'tab', paneId, cellId, closeHit: true }
        : { kind: 'tab', paneId, cellId };
    }
  }
  const header = el.closest('.lm-cell-header');
  if (header !== null) {
    const paneId = header.getAttribute('data-pane');
    if (paneId !== null) {
      // linkHit (P6 S7 U1, the closeHit precedent): the link-group chip stays INSIDE its
      // header anchor (a grab starting on it still drags the pane), but the TAP policy must
      // know the press started on the chip — the delegated click route is dead on real
      // input (root pointer-capture retargets the synthesized click).
      if (el.closest('.lm-link-chip') !== null) return { kind: 'pane-header', paneId, linkHit: true };
      if (el.closest('[data-pane-menu]') !== null) return { kind: 'pane-header', paneId, menuHit: true };
      // rider #2 (SV4, the closeHit precedent): the ⧉ float affordance stays INSIDE its
      // header anchor — a grab from it still drags the pane; the TAP policy floats it.
      if (el.closest('.lm-header-float') !== null) return { kind: 'pane-header', paneId, floatHit: true };
      return el.closest('.lm-header-close') !== null
        ? { kind: 'pane-header', paneId, closeHit: true }
        : { kind: 'pane-header', paneId };
    }
  }
  const gutter = el.closest('[data-gutter]');
  if (gutter !== null) {
    const key = gutter.getAttribute('data-gutter');
    if (key !== null) return { kind: 'sash', gutterKey: key };
  }
  return null;
}

const pointerTypeOf = (t: string): GesturePointerType => (t === 'touch' || t === 'pen' ? t : 'mouse');

export interface PointerAdapter { dispose(): void; refreshRect(): void; }

export function createPointerAdapter(opts: {
  readonly root: PointerRoot;
  readonly gesture: GesturePointerSink;
  readonly keyHost: KeyBlurHost;
  /** P5 S2 — the kbd-lift route (§7 table: Ctrl+Enter on a focused header/tab lifts the
   *  pane to spatial). Optional: absent ⇒ the keyboard path stays Escape-only (unchanged). */
  readonly onKbdLift?: (paneId: string) => void;
}): PointerAdapter {
  const { root, gesture, keyHost } = opts;
  let activeId: number | null = null;
  let rect = root.getBoundingClientRect();          // cached at construction; refreshed on resize

  const sampleOf = (ev: PointerLike): PointerSample => ({
    x: ev.clientX - rect.left, y: ev.clientY - rect.top, tMs: ev.timeStamp,
    pointerId: ev.pointerId, pointerType: pointerTypeOf(ev.pointerType),
    modifiers: { shift: ev.shiftKey, ctrl: ev.ctrlKey, alt: ev.altKey, meta: ev.metaKey },
  });

  const onDown = (ev: PointerLike): void => {
    if (activeId !== null) return;                  // a 2nd pointer is ignored until release
    const target = hitTargetOf(ev.target);
    if (target === null) return;                    // content press → pass through (no capture)
    rect = root.getBoundingClientRect();            // fresh at the grab (scroll/resize since ctor)
    activeId = ev.pointerId;
    root.setPointerCapture(ev.pointerId);
    gesture.down(target, sampleOf(ev));
  };
  const onMove = (ev: PointerLike): void => {
    if (ev.pointerId !== activeId) return;
    const coalesced = ev.getCoalescedEvents?.();
    if (coalesced !== undefined && coalesced.length > 0) for (const c of coalesced) gesture.move(sampleOf(c));
    else gesture.move(sampleOf(ev));
  };
  const onUp = (ev: PointerLike): void => {
    if (ev.pointerId !== activeId) return;
    gesture.up(sampleOf(ev));
    endSession(ev.pointerId);
  };
  const onCancel = (ev: PointerLike): void => {
    if (ev.pointerId !== activeId) return;
    gesture.cancel('pointer-cancel');
    endSession(ev.pointerId);
  };
  const endSession = (pointerId: number): void => {
    activeId = null;
    root.releasePointerCapture(pointerId);
  };
  const onKey = (ev: KeyLike): void => {
    if (ev.key === 'Escape' && activeId !== null) { gesture.key('Escape'); return; }
    // P5 S2 kbd-lift (§7): Ctrl+Enter on the FOCUSED header/tab — the keydown target IS the
    // focused element, resolved through the SAME hitTargetOf the pointer path uses (one
    // resolution, no drift). The close AND link affordances stay taps/clicks (closeHit never
    // lifts; linkHit neither — the chip is a native button whose Enter click cycles, and one
    // chord must never fire lift+cycle together [seal r1 LOW]); a mid-pointer-session key is
    // ignored (single-driver discipline).
    if (ev.key === 'Enter' && ev.ctrlKey === true && opts.onKbdLift !== undefined && activeId === null) {
      const t = hitTargetOf((ev.target ?? null) as HitEl | null);
      if (t !== null && (t.kind === 'pane-header' || t.kind === 'tab') && t.closeHit !== true && t.linkHit !== true && t.menuHit !== true) opts.onKbdLift(t.paneId);
    }
  };
  const onBlur = (): void => { if (activeId !== null) { const id = activeId; gesture.cancel('blur'); endSession(id); } };
  // macOS: Ctrl+press IS a right-click — the browser pops its NATIVE context menu unless the
  // page refuses it, which kills the Ctrl-chord mid-gesture (headed, the NSMenu modal loop
  // even wedges the browser process). The chord is a WORKSPACE-level gesture language and the
  // menu may fire at the RELEASE point (over content, not the grabbed chrome), so the refusal
  // covers every ctrl-flavoured contextmenu inside the root — a bare right-click keeps the
  // browser menu everywhere.
  const onCtxMenu = (ev: CtxMenuLike): void => {
    if (ev.ctrlKey !== true) return;
    ev.preventDefault();
  };

  root.addEventListener('pointerdown', onDown);
  root.addEventListener('pointermove', onMove);
  root.addEventListener('pointerup', onUp);
  root.addEventListener('pointercancel', onCancel);
  root.addEventListener('lostpointercapture', onCancel);
  root.addEventListener('contextmenu', onCtxMenu as unknown as (ev: PointerLike) => void);
  keyHost.addEventListener('keydown', onKey);
  keyHost.addEventListener('blur', onBlur as (ev: KeyLike) => void);

  return {
    refreshRect() { rect = root.getBoundingClientRect(); },
    dispose() {
      root.removeEventListener('pointerdown', onDown);
      root.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerup', onUp);
      root.removeEventListener('pointercancel', onCancel);
      root.removeEventListener('lostpointercapture', onCancel);
      root.removeEventListener('contextmenu', onCtxMenu as unknown as (ev: PointerLike) => void);
      keyHost.removeEventListener('keydown', onKey);
      keyHost.removeEventListener('blur', onBlur as (ev: KeyLike) => void);
      if (activeId !== null) endSession(activeId);
    },
  };
}
