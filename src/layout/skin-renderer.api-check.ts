// src/layout/skin-renderer.api-check.ts — compile-only consumer that PINS the skin CPU-half
// contract (palier-3 L1). Never bundled or run. Load-bearing negatives: CompFrame is total
// (lookup/dpr/panes/merges required), Rgba is a 4-tuple, ring lookup is a closed union, and
// the plan's draw list is a closed discriminated union.

import {
  RING_N, PANE_F32, SHELL_F32, BOX_F32, PANE_OFF,
  ringRestNormals, packRingDeltas, shadowParams, planFrame, DEFAULT_SKIN_COLORS,
} from './skin-renderer.ts';
import type { CompFrame, CompPane, CompMerge, CompPlan, DrawCmd, PlanTexEntry, Rgba, ShadowParams } from './skin-renderer.ts';

declare const ring: Float32Array;

const pane: CompPane = {
  paneId: 'p', rect: { x: 0, y: 0, w: 100, h: 80 }, radius: 8, band: 16,
  ring, mode: 'band',
};
const merge: CompMerge = { a: 0, b: 1, k: 20 };
const frame: CompFrame = { cw: 800, ch: 600, dpr: 2, lookup: 'catmull', panes: [pane], merges: [merge] };
const plan: CompPlan = planFrame(frame, (_texId: number): PlanTexEntry | null => null);

const draws: readonly DrawCmd[] = plan.draws;
for (const d of draws) {
  if (d.kind === 'skin' || d.kind === 'glass2b') { const p: number = d.pane; void p; }
  else if (d.kind === 'boxes') { const b: number = d.boxes; void b; }
  else { const s: number = d.shell; void s; }
}

const sp: ShadowParams = shadowParams(0.5);
void sp.offX; void sp.offY; void sp.sigma; void sp.alpha;

const n: number = RING_N + PANE_F32 + SHELL_F32 + BOX_F32 + PANE_OFF.center;
void n;
const rim: Rgba = DEFAULT_SKIN_COLORS.rim;
void rim;
declare const f64: Float64Array;
ringRestNormals({ x: 0, y: 0, w: 10, h: 10 }, 2, 32, f64, f64);
packRingDeltas(f64, f64, f64, f64, f64, f64, 100, ring);

// ── Pin: lookup is a closed union.
// @ts-expect-error — 'smoothstep' was measured as a trap (H1) and DOES NOT EXIST
const badLookup: CompFrame['lookup'] = 'smoothstep';
void badLookup;

// ── Pin: CompFrame is total — dpr required.
// @ts-expect-error — missing dpr
const noDpr: CompFrame = { cw: 1, ch: 1, lookup: 'linear', panes: [], merges: [] };
void noDpr;

// ── Pin: Rgba is a 4-tuple.
// @ts-expect-error — 3 components is not a color here
const badRgba: Rgba = [1, 0, 0];
void badRgba;

// ── Pin: mode is closed.
// @ts-expect-error — 'spatial' is a placement, not a skin mode
const badMode: CompPane = { ...pane, mode: 'spatial' };
void badMode;
