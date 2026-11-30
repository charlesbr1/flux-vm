// src/layout/resize-scheduler.ts — THE one resize tick (P-LM wave 2 · W4, spec §9).
//
// « Un seul ordonnanceur de resize : le LM possède le tick. » Multiple concurrent
// ResizeObservers fire in nondeterministic order (the documented editor.ts:3955 bug) — the LM
// observes once, orders, projects. This module is that single funnel: every geometry source
// pushes its LAST value here; ONE frame later exactly ONE solve runs and subscribers see the
// solved layout.
//
// Contract decisions this module pins:
//  · THREE SOURCES, LAST-VALUE-WINS EACH: setContainer (the ResizeObserver lane),
//    setInput (the model lane: tree/dpr/gutter/mins — a whole SolveInput), setSashPreview
//    (the W3 drag lane: an override tree or null). N setter calls inside one frame window
//    coalesce into ONE solve (counter-asserted in tests).
//  · PINNED COMPOSITION ORDER (deterministic): base input ← model, then container override,
//    then sash-preview tree override — solve({...input, containerCss: container ?? input's,
//    tree: previewTree ?? input's}). The preview rides ON TOP of the committed structure.
//  · ONE FRAME, ARMED ON DEMAND (I-LM3): at rest the scheduler holds ZERO armed frames and
//    costs nothing; the first dirty setter arms exactly one frames.queue callback; the tick
//    disarms BEFORE notifying, so a subscriber that re-dirties arms the NEXT frame (never a
//    synchronous cascade, never two solves per tick).
//  · THROWING SUBSCRIBERS PROPAGATE (the context-bus doctrine: views are pure; isolation
//    belongs to the consumer layer). The armed flag is already reset — the scheduler stays
//    re-armable after a throw.
//  · dispose() cancels the armed frame via the scheduler-returned cancel and goes inert;
//    every later setter/flush is a dead no-op. flush() drains synchronously IF armed (test
//    determinism + the integration « solve now » seam).

import type { SolveInput, SolvedLayout } from './layout-solver.ts';
import type { FrameScheduler } from './effect-runtime.ts';
import type { SplitTree } from './split-tree.ts';

export interface ResizeScheduler {
  /** the model lane: the full SolveInput (tree, dpr, gutterCss, mins, container fallback). */
  setInput(input: SolveInput): void;
  /** the ResizeObserver lane: live container CSS size (overrides the input's). */
  setContainer(containerCss: { readonly w: number; readonly h: number }): void;
  /** the W3 sash-drag lane: preview tree override, or null to drop back to the committed tree. */
  setSashPreview(tree: SplitTree | null): void;
  /** notified once per tick with the solved layout (and the composed input that produced it). */
  subscribe(cb: (solved: SolvedLayout, composed: SolveInput) => void): () => void;
  /** synchronously run the pending tick — no-op when nothing is armed. */
  flush(): void;
  /** is a frame armed right now? (introspection for tests/telemetry — I-LM3 probe). */
  pending(): boolean;
  dispose(): void;
}

export function createResizeScheduler(opts: {
  readonly frames: FrameScheduler;
  /** injected solver — the sealed T6 solveLayout in production (pure, sub-ms). */
  readonly solve: (input: SolveInput) => SolvedLayout;
}): ResizeScheduler {
  const subs = new Set<(solved: SolvedLayout, composed: SolveInput) => void>();
  let input: SolveInput | null = null;
  let container: { readonly w: number; readonly h: number } | null = null;
  let preview: SplitTree | null = null;
  let armed = false;
  let cancelFrame: (() => void) | null = null;
  let disposed = false;

  const tick = (): void => {
    // The armed guard makes a STALE queued frame inert: flush() drains synchronously and a
    // later re-arm queues a second callback — without this guard one host fire could run
    // both and double-solve (fuzz-caught at write time).
    if (!armed || disposed) return;
    armed = false;
    cancelFrame = null;
    if (input === null) return;                      // container/preview alone cannot solve
    const composed: SolveInput = {
      ...input,
      containerCss: container ?? input.containerCss,
      tree: preview ?? input.tree,
    };
    const solved = opts.solve(composed);
    for (const cb of [...subs]) cb(solved, composed);
  };

  const arm = (): void => {
    if (disposed || armed) return;
    armed = true;
    cancelFrame = opts.frames.queue(() => tick());
  };

  return {
    setInput(next) { if (disposed) return; input = next; arm(); },
    setContainer(css) { if (disposed) return; container = css; arm(); },
    setSashPreview(tree) { if (disposed) return; preview = tree; arm(); },
    subscribe(cb) {
      subs.add(cb);
      return () => { subs.delete(cb); };
    },
    flush() {
      if (!armed) return;
      if (cancelFrame !== null) { cancelFrame(); cancelFrame = null; }   // retire the queued frame
      tick();
    },
    pending: () => armed,
    dispose() {
      if (disposed) return;
      disposed = true;
      armed = false;
      if (cancelFrame !== null) { cancelFrame(); cancelFrame = null; }
      subs.clear();
    },
  };
}
