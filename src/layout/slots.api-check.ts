// src/layout/slots.api-check.ts — compile-only consumer that PINS the slot-API contract (F5).
// Never bundled or run; mirrors the other api-check files. Negatives (@ts-expect-error) freeze
// the closed unions: the SlotId name-space (static set + the one open `menu.*` family), the
// contribution kinds, and the capability template.

import { createSlotRegistry, SLOT_CONTRACT_VERSION, STATIC_SLOT_IDS, CONTRIBUTION_KINDS, isSlotId } from './slots.ts';
import type {
  SlotId, StaticSlotId, ContributionKind, ContributeCapability,
  Contribution, ContributionHandle, ActiveContribution,
  SlotRegistry, SlotRegistryOptions,
} from './slots.ts';
import type { ContextSnapshot } from './context-bus.ts';
import { h } from './vnode.ts';
import type { VNode, SlotEntryUid } from './vnode.ts';
import type { Mounted, PatchOp } from './reconciler.ts';

// ── Pin: the SlotId name-space — statics + the open menu.* family; anything else refuses.
const main: SlotId = 'chart.main';
const overlayTop: SlotId = 'chart.overlay.top';
const paneBelow: SlotId = 'pane.below';
const rail: SlotId = 'left.rail';
const menuFamily: SlotId = 'menu.file';
void main; void overlayTop; void paneBelow; void rail; void menuFamily;
// @ts-expect-error — an unregistered region name is not a SlotId
const bogus: SlotId = 'bogus.slot';
void bogus;
// DELIBERATE compile/runtime gap pin: a template literal cannot exclude the empty suffix, so
// 'menu.' compiles — isSlotId rejects it at runtime (see the SlotId doc comment).
const menuEmptyCompiles: SlotId = 'menu.';
void menuEmptyCompiles;
// @ts-expect-error — coordinates are not slots (an app targets a NAME)
const coords: SlotId = 'x.120';
void coords;
const staticHead: StaticSlotId = STATIC_SLOT_IDS[0];
void staticHead;
const version: 1 = SLOT_CONTRACT_VERSION;
void version;

// ── Pin: the capability template follows the kind union.
const capPanels: ContributeCapability = 'ui:contribute:panels';
void capPanels;
// @ts-expect-error — a capability outside ui:contribute:<kind> must not compile
const capOther: ContributeCapability = 'net:fetch';
void capOther;
// @ts-expect-error — an invented kind must not compile
const capBad: ContributeCapability = 'ui:contribute:widgets';
void capBad;

// ── Pin: the closed contribution-kind union (exhaustive switch, never sink).
function pinKind(k: ContributionKind): number {
  switch (k) {
    case 'panes': return 0;
    case 'panels': return 1;
    case 'controls': return 2;
    case 'menus': return 3;
    case 'tools': return 4;
    case 'statusItems': return 5;
    case 'commands': return 6;
    default: { const never: never = k; return never; }
  }
}
void pinKind;
const kindsHead: 'panes' = CONTRIBUTION_KINDS[0];
void kindsHead;

// ── Pin: the registry surface end to end.
const options: SlotRegistryOptions = { can: (c: ContributeCapability) => c.startsWith('ui:contribute:') };
const registry: SlotRegistry = createSlotRegistry(options);
const contribution: Contribution = {
  kind: 'statusItems',
  when: (ctx: ContextSnapshot) => ctx.visibility === 'visible',
  render: (ctx: ContextSnapshot): VNode | null => h('span', null, String(ctx.asset ?? '')),
  order: 2,
};
const handle: ContributionHandle = registry.contribute('status.left', contribution);
const uid: SlotEntryUid = handle.uid;
void uid;
registry.revoke(handle);
handle.dispose();
const rows: readonly ActiveContribution[] = registry.contributions('status.left');
void rows;
const tree: VNode | null = registry.slotTree('status.left', Object.freeze({}));
void tree;
declare const prevMounted: Mounted | null;
const rendered: { ops: PatchOp[]; mounted: Mounted } = registry.renderSlot('status.left', Object.freeze({}), prevMounted);
void rendered;
const validated: boolean = isSlotId('menu.anything');
void validated;
