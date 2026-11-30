// src/layout/slots.ts — the named-slot API: the LM ↔ app-plane LOGICAL contract (F5 · T1).
//
// DESIGN-flux-app-plane §4 is the SSOT of this contract (items 1-3, 5, 7 — the numbered list
// the new layout manager MUST expose); DESIGN-liquid-layout-engine realizes it later. The model
// is VS-Code contribution points + the Figma sandbox: an app DECLARES what it adds (a slot
// NAME + a `when:` predicate + a `render → UiTree`), the host places and renders it. NEUTRALITY
// (§4 « DÉCISION »): this API mentions neither Flux nor games nor WASM — a region registry +
// UiTree reconciliation; Flux plugs in via the single `flux-layout-bridge` adapter (P-flux) and
// the native widgets consume the same surface.
//
// In F5: the versioned registry + `contribute/revoke` + the per-slot UiTree composition
// reconciled through WS-2 + capability gating at mount + per-contribution error isolation.
// (The observable ambient bus whose snapshots feed `when:`/`render` lives in context-bus.ts —
// its own §4 module since wave 1.) DEFERRED to the pillars: the ARBITRATION beyond
// deterministic ordering (drag-redock, tabs, split, the `group` hint that pairs with `order`
// — the P-layout engine), placement PERSISTENCE (§4 item 6 « Disposition = LM » — the §14
// layout store owns it; the legacy `wos-zones` flat record + its save path DIE with it),
// the real capability MONITOR (P-flux — the gate here is an injected predicate, default-deny
// at the call site), and the generic LOADING SKELETON (§4 item 3 — there is no async/pending
// state in a pure synchronous render pass; it belongs to the WASM/PORT mount path).
// The zone-host PATTERN is reused as a CONTRACT (sync/reconcile/per-contribution error
// isolation); its wipe-and-recreate `render()` dies — replaced by the WS-2 keyed diff.
//
// Purity: `slotTree(slotId, ctx)` is a pure function of the registry state + the context
// snapshot — no DOM, no clock; `renderSlot` is the thin LM driver over WS-2's reconcile.

import type { VNode } from './vnode.ts';
import { h, slotEntryUid, type SlotEntryUid } from './vnode.ts';
import { reconcile, validateTree, type Mounted, type PatchOp } from './reconciler.ts';
import type { ContextSnapshot } from './context-bus.ts';

// ── The versioned region registry (SSOT — §4 item 1) ─────────────────────────────────────────

/** Bump on any change to the named-region set — contributions target a versioned contract. */
export const SLOT_CONTRACT_VERSION = 1;

/**
 * The named regions (§4 item 1). `pane.below` is the [*] ordered-stack family (replaces the
 * legacy panes.js stack); `menu.*` is the one OPEN family (dynamic menu ids). An app targets a
 * NAME — never coordinates.
 */
export const STATIC_SLOT_IDS = Object.freeze([
  'chart.main',
  'chart.overlay.top', 'chart.overlay.bottom', 'chart.overlay.left', 'chart.overlay.right',
  'pane.below',
  'left.rail', 'right.panel',
  'toolbar.primary', 'toolbar.secondary',
  'status.left', 'status.right',
  'overlay', 'modal',
] as const);
export type StaticSlotId = (typeof STATIC_SLOT_IDS)[number];
/**
 * Compile/runtime gap (deliberate): a TS template literal cannot exclude the empty suffix, so
 * `'menu.'` COMPILES as a SlotId but `isSlotId` rejects it at runtime (an empty menu name is
 * not a region) — contribute() throws its unknown-slot diagnostic.
 */
export type SlotId = StaticSlotId | `menu.${string}`;

/** Runtime validator of the SlotId union (an unknown region name is an integration bug). */
export function isSlotId(s: string): s is SlotId {
  return (STATIC_SLOT_IDS as readonly string[]).includes(s) || (s.startsWith('menu.') && s.length > 'menu.'.length);
}

/** The manifest contribution kinds (§4 L196). */
export const CONTRIBUTION_KINDS = Object.freeze(['panes', 'panels', 'controls', 'menus', 'tools', 'statusItems', 'commands'] as const);
export type ContributionKind = (typeof CONTRIBUTION_KINDS)[number];

/** The capability a contribution of `kind` requires at mount (§4 item 7, default-deny). */
export type ContributeCapability = `ui:contribute:${ContributionKind}`;

// ── Contributions (§4 items 2-3) ──────────────────────────────────────────────────────────────

/**
 * What an app declares (§4 L196): the manifest kind, an optional PURE visibility predicate
 * (VS-Code when-clause style) and a PURE `render → UiTree` (never DOM). `render` may return
 * null — “nothing this pass” (composes with I-LM3 zero-cost-if-empty).
 */
export interface Contribution {
  readonly kind: ContributionKind;
  readonly when?: (ctx: ContextSnapshot) => boolean;
  readonly render: (ctx: ContextSnapshot) => VNode | null;
  /** deterministic stacking hint within the slot (ties break by contribution seniority). */
  readonly order?: number;
}

/** The revocable handle `contribute` returns (§4 item 2) — `dispose()` ≡ `revoke(handle)`. */
export interface ContributionHandle {
  /** the persistent entry identity — ALSO the vnode key of the entry's wrapper (WS-2 uid). */
  readonly uid: SlotEntryUid;
  readonly slotId: SlotId;
  dispose(): void;
}

export interface SlotRegistryOptions {
  /**
   * The capability gate (§4 item 7 — `contribute` fails with a diagnostic without
   * `ui:contribute:<kind>`). Injected: the real default-deny monitor is P-flux; the LM's own
   * chrome passes an allow-all.
   */
  can(capability: ContributeCapability): boolean;
}

/** Introspection row (LM chrome + tests). */
export interface ActiveContribution {
  readonly uid: SlotEntryUid;
  readonly kind: ContributionKind;
  readonly order: number;
}

export interface SlotRegistry {
  /** register a contribution under a named region — throws on unknown slot / denied capability. */
  contribute(slotId: SlotId, contribution: Contribution): ContributionHandle;
  /** idempotent revocation (also available as `handle.dispose()`). */
  revoke(handle: ContributionHandle): void;
  /** the slot's contributions in render order. */
  contributions(slotId: SlotId): readonly ActiveContribution[];
  /**
   * Compose the slot's UiTree for a context snapshot — null when the slot renders NOTHING
   * (I-LM3: an empty slot costs 0 DOM). Every entry is wrapped in an element keyed by its uid
   * (stable identity for the WS-2 keyed diff) and error-ISOLATED: a throwing `when`/`render`
   * yields a pane-local error card, neighbours intact (the zone-host contract).
   */
  slotTree(slotId: SlotId, ctx: ContextSnapshot): VNode | null;
  /** the LM driver: reconcile one slot's tree into its threaded mounted state (WS-2). */
  renderSlot(slotId: SlotId, ctx: ContextSnapshot, prev: Mounted | null): { ops: PatchOp[]; mounted: Mounted };
}

interface Entry {
  uid: SlotEntryUid;
  seq: number;
  contribution: Contribution;
}

/** Create a slot registry (one per LM instance). */
export function createSlotRegistry(opts: SlotRegistryOptions): SlotRegistry {
  const bySlot = new Map<SlotId, Entry[]>();
  let seq = 0;

  const orderedEntries = (slotId: SlotId): Entry[] => {
    const list = bySlot.get(slotId);
    if (!list) return [];
    // Deterministic order: explicit `order` ascending; equal orders keep INSERTION seniority —
    // guaranteed because Array.sort is spec-stable (ES2019) and the entry list is always in
    // insertion order by construction (push-append, splice-preserving revoke). No seq tiebreak
    // needed — it would be dead code under a stable sort.
    return [...list].sort((a, b) => (a.contribution.order ?? 0) - (b.contribution.order ?? 0));
  };

  // The pane-local error card (zone-host contract: one contribution's failure never blanks the
  // slot). Deterministic content — the message only, never a stack.
  const errorCard = (uid: SlotEntryUid, slotId: SlotId, err: unknown): VNode =>
    h('div', { key: uid, attrs: { class: 'lm-error-card', role: 'alert', 'data-slot': slotId } },
      `contribution failed: ${err instanceof Error ? err.message : String(err)}`);

  const registry: SlotRegistry = {
    contribute(slotId, contribution) {
      if (!isSlotId(slotId)) throw new Error(`slots.contribute: unknown slot '${String(slotId)}' (contract v${SLOT_CONTRACT_VERSION})`);
      const capability: ContributeCapability = `ui:contribute:${contribution.kind}`;
      if (!opts.can(capability)) throw new Error(`slots.contribute: capability '${capability}' denied for slot '${slotId}'`);
      const entry: Entry = { uid: slotEntryUid(`sc-${seq}`), seq: seq++, contribution };
      let list = bySlot.get(slotId);
      if (!list) { list = []; bySlot.set(slotId, list); }
      list.push(entry);
      const handle: ContributionHandle = {
        uid: entry.uid,
        slotId,
        dispose: () => registry.revoke(handle),
      };
      return handle;
    },

    revoke(handle) {
      const list = bySlot.get(handle.slotId);
      if (!list) return;
      const i = list.findIndex((e) => e.uid === handle.uid);
      if (i !== -1) list.splice(i, 1);           // idempotent: a second revoke finds nothing
    },

    contributions: (slotId) => orderedEntries(slotId).map((e) => ({ uid: e.uid, kind: e.contribution.kind, order: e.contribution.order ?? 0 })),

    slotTree(slotId, ctx) {
      const children: VNode[] = [];
      for (const e of orderedEntries(slotId)) {
        const { when, render, kind } = e.contribution;
        try {
          if (when && when(ctx) !== true) continue;        // hidden this pass
          const sub = render(ctx);
          if (sub == null) continue;                        // “nothing this pass” (null per contract; a loose undefined behaves the same)
          const wrapped = h('div', { key: e.uid, attrs: { class: 'lm-contribution', 'data-kind': kind } }, sub);
          // The isolation boundary covers STRUCTURAL errors too: a malformed subtree (e.g. an
          // author's repeatable with duplicate sibling keys) would otherwise throw later, inside
          // the outer reconcile, and blank the WHOLE slot. Validating here (the same normalize
          // the diff runs) converts it into THIS entry's error card — neighbours intact.
          validateTree(wrapped);
          children.push(wrapped);
        } catch (err) {
          children.push(errorCard(e.uid, slotId, err));    // isolated — neighbours keep rendering
        }
      }
      if (children.length === 0) return null;               // I-LM3: empty slot ⇒ 0 DOM
      return h('div', { attrs: { class: 'lm-slot', 'data-slot': slotId } }, children);
    },

    renderSlot: (slotId, ctx, prev) => reconcile(prev, registry.slotTree(slotId, ctx)),
  };
  return registry;
}
