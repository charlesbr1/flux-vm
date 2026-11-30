// src/layout/vnode.ts — the UiTree vnode CONTRACT (F5 · foundation, T1).
//
// The declarative tree the slot API renders and the reconciler diffs (DESIGN-liquid-layout-engine
// §3 L118-124 · HANDOFF-liquid-layout-build §3.3): `{tag, props, children, key}` + TEXT leaves
// (plain strings) + ISLAND leaves `{kind:'island', mount, unmount}`. Pure data — no DOM types
// anywhere; the reconciler emits PatchOps against an injected host adapter (reconciler.ts), so
// everything here is zero-dep node-testable. The impure appliers (substrate-dom delegation,
// capture-replay, chrome-compositor) are the P-layout pillar, NOT F5.
//
// Contract decisions this module pins (from the design):
//  · `props.on` is a CLOSED delegated-event list — the LM substrate listens at the pane root and
//    routes; `focusin`/`focusout` (they bubble), never `focus`/`blur`. Growing the list is a
//    deliberate contract edit (the union type makes an unknown event a compile error).
//  · Islands are ALWAYS keyed — the LM creates the keyed slot, the island mounts into it; island
//    events/portals stay direct (exempt from delegation, excluded from capture).
//  · Repeatable slot entries (drawing-group…) key their vnodes by a persistent per-entry uid —
//    THE one new identity concept (`SlotEntryUid`); without it a repeatable's keyed diff is
//    undefined. F5 threads the TYPE; uid MINTING-on-migration is the pillar's store job.

/** A sibling-unique diff key. `0` and `''` are valid keys — presence tests use `!== undefined`. */
export type VKey = string | number;

declare const SlotEntryUidBrand: unique symbol;
/**
 * The persistent identity of ONE slot-contribution entry (a repeatable's row, a toolbar item…):
 * survives reorders, re-renders and substrate migrations, so a repeatable's keyed diff is
 * well-defined. Branded — a raw string cannot silently pose as an uid.
 */
export type SlotEntryUid = string & { readonly [SlotEntryUidBrand]: true };

/**
 * Brand a string as a SlotEntryUid — the ONE cast point. The P-layout store is the real minter
 * (mint-on-migration lives there); the slot API + tests thread values through this.
 */
export function slotEntryUid(raw: string): SlotEntryUid {
  return raw as SlotEntryUid;
}

/**
 * The CLOSED delegated-event list (§3: the substrate's pane-root listener set). Bubbling-safe
 * types only — focusin/focusout stand in for focus/blur. Islands and portals are exempt (their
 * events stay direct).
 */
export const DELEGATED_EVENTS = Object.freeze([
  'click', 'dblclick', 'contextmenu',
  'pointerdown', 'pointermove', 'pointerup', 'pointercancel',
  'wheel',
  'keydown', 'keyup',
  'input', 'change',
  'focusin', 'focusout',
] as const);
export type DelegatedEvent = (typeof DELEGATED_EVENTS)[number];

/** A delegated handler reference. The diff compares by REFERENCE; the substrate invokes it. */
export type HandlerRef = (ev: unknown) => void;

/** Attribute values a vnode may declare; normalization stringifies (`true`→`''`, `false` drops). */
export type AttrValue = string | number | boolean;

/**
 * Element props: `attrs` (plain attributes) + `on` (the closed delegated-event map). Kept as two
 * explicit namespaces — a flat bag would need an index signature that collides with `on`'s type.
 */
export interface VProps {
  readonly attrs?: Readonly<Record<string, AttrValue>>;
  readonly on?: Readonly<Partial<Record<DelegatedEvent, HandlerRef>>>;
}

/** An element vnode. `key` is optional (unkeyed children align positionally among unkeyed). */
export interface VElement {
  readonly kind: 'element';
  readonly tag: string;
  readonly props: VProps;
  readonly children: readonly VChild[];
  readonly key?: VKey;
}

/**
 * An island leaf: the reconciler creates/keeps/moves a keyed SLOT node; the island instance
 * mounts into it and owns everything inside. Identity = the KEY — the mount/unmount PAIR is
 * bound at mount time and survives re-renders that pass fresh closures (an island is never
 * re-created on reorder or prop churn; only key removal/change unmounts it).
 */
export interface VIsland {
  readonly kind: 'island';
  readonly key: VKey;
  /** called once, right after the slot is attached (`slot` = the host adapter's node handle). */
  readonly mount: (slot: unknown) => void;
  /** called once, right before the slot is removed — the MOUNT-TIME pair, see above. */
  readonly unmount: (slot: unknown) => void;
}

export type VNode = VElement | VIsland;
/** A child position: an element, an island, or a TEXT leaf (plain string). */
export type VChild = VNode | string;

/** Narrow a child to an element vnode. */
export function isVElement(c: VChild): c is VElement {
  return typeof c !== 'string' && c.kind === 'element';
}
/** Narrow a child to an island leaf. */
export function isVIsland(c: VChild): c is VIsland {
  return typeof c !== 'string' && c.kind === 'island';
}

/** h()'s child argument: nesting + `null`/`undefined`/`false` for ergonomic conditionals. */
export type HChild = VChild | null | undefined | false | readonly HChild[];

/**
 * Build an element vnode. Children flatten one uniform rule: arrays recurse, `null`/`undefined`/
 * `false` drop (conditional rendering), strings stay text leaves. `key` rides props.
 */
export function h(tag: string, props?: (VProps & { key?: VKey }) | null, ...children: HChild[]): VElement {
  const flat: VChild[] = [];
  // Array.isArray's lib predicate (`arg is any[]`) does not narrow READONLY arrays out of the
  // false branch — a user-defined guard does, cast-free.
  const isChildArray = (c: HChild): c is readonly HChild[] => Array.isArray(c);
  const push = (c: HChild): void => {
    if (c === null || c === undefined || c === false) return;
    if (isChildArray(c)) { for (const cc of c) push(cc); return; }
    flat.push(c);
  };
  for (const c of children) push(c);
  const { key, ...rest } = props ?? {};
  const node: VElement = key === undefined
    ? { kind: 'element', tag, props: rest, children: flat }
    : { kind: 'element', tag, props: rest, children: flat, key };
  return node;
}

/** Build an island leaf (always keyed — see VIsland). */
export function hIsland(key: VKey, mount: (slot: unknown) => void, unmount: (slot: unknown) => void): VIsland {
  return { kind: 'island', key, mount, unmount };
}
