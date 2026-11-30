// src/layout/template-switch.api-check.ts — compile-only consumer PINNING the W5 contract.
// Never bundled or run. Freezes: the plan input/output shapes, the pure helpers, and the
// one-command surface.

import {
  iouOf, normalizedRect, templateIdOfCell, planTemplateSwitch, switchTemplateCommand,
} from './template-switch.ts';
import type { RectCss, SwitchPlan, SwitchPlanInput } from './template-switch.ts';
import type { LayoutCommand, PaneRecord, WorkspaceState } from './layout-store.ts';
import type { TemplateSpec } from './split-tree.ts';

declare const ws: WorkspaceState;
declare const spec: TemplateSpec;
declare const record: PaneRecord;

const input: SwitchPlanInput = {
  ws, spec,
  currentRects: [{ cellId: 'c', rect: { x: 0, y: 0, w: 1, h: 1 } }],
  containerCss: { w: 800, h: 600 },
  mintPane: (cellId: string) => ({ paneId: `pane:${cellId}`, record }),
};
const plan: SwitchPlan = planTemplateSwitch(input);
const group = plan.assignments.get('t2:c0');
const restored: readonly string[] = plan.restoredFromStash;
const stashed: readonly string[] = plan.stashed;
void group; void restored; void stashed;

const cmd: LayoutCommand = switchTemplateCommand(input);
void cmd;

const r: RectCss = normalizedRect({ x: 1, y: 2, w: 3, h: 4 }, { w: 10, h: 10 });
const i: number = iouOf(r, r);
const tid: string | null = templateIdOfCell('t4:c1');
void i; void tid;

// @ts-expect-error — mintPane is required (§12bis: the policy runs at plan time, no default)
planTemplateSwitch({ ws, spec, currentRects: [], containerCss: { w: 1, h: 1 } });
// @ts-expect-error — the plan is read-only (assignments cannot be mutated by consumers)
plan.assignments.set('x', { members: [], active: null });
// @ts-expect-error — currentRects entries need BOTH cellId and rect
planTemplateSwitch({ ...input, currentRects: [{ cellId: 'c' }] });
