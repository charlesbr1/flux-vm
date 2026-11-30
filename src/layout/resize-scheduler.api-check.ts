// src/layout/resize-scheduler.api-check.ts — compile-only consumer PINNING the W4 contract.
// Never bundled or run. Freezes: the three lanes, the subscribe payload (solved + composed),
// and the lifecycle surface.

import { createResizeScheduler } from './resize-scheduler.ts';
import type { ResizeScheduler } from './resize-scheduler.ts';
import type { SolveInput, SolvedLayout } from './layout-solver.ts';
import type { FrameScheduler } from './effect-runtime.ts';
import type { SplitTree } from './split-tree.ts';

declare const frames: FrameScheduler;
declare const input: SolveInput;
declare const tree: SplitTree;
declare const solve: (i: SolveInput) => SolvedLayout;

const sched: ResizeScheduler = createResizeScheduler({ frames, solve });
sched.setInput(input);
sched.setContainer({ w: 800, h: 600 });
sched.setSashPreview(tree);
sched.setSashPreview(null);
const off: () => void = sched.subscribe((solved: SolvedLayout, composed: SolveInput) => { void solved; void composed; });
off();
sched.flush();
const armed: boolean = sched.pending();
sched.dispose();
void armed;

// @ts-expect-error — the solver is required (no default: the scheduler never imports T6 itself)
createResizeScheduler({ frames });
// @ts-expect-error — setContainer takes a size, not a full rect (lanes stay narrow)
sched.setContainer({ x: 0, y: 0, w: 800, h: 600 });
// @ts-expect-error — the preview lane takes a tree or null, never undefined
sched.setSashPreview(undefined);
