// src/layout/soft-body.api-check.ts — compile-only consumer PINNING the ring contract.
// Never bundled or run. Freezes: the ω/ζ-only param surface (no k/c/m triplet anywhere), the
// preset map's readonly-ness, the injected-time discipline (every method that needs a clock
// takes tMs — nothing reads one), the caller-buffer render output (f64 OR the display-sink
// f32), and the pure helper signatures (tracker, glide landing, geometry).

import {
  createSoftBody, SOFT_BODY_PRESETS, FIXED_STEP_MS, FIXED_STEP_S, stabilityMargin,
  ringRestPositions, cornerArcIndices, createVelocityTracker, glideLanding,
} from './soft-body.ts';
import type {
  SoftBodyParams, SoftBodyRing, SoftBodyMode, SoftBodyOptions, Corner, VelocityTracker,
} from './soft-body.ts';
import type { Rect } from './port.ts';

declare const rect: Rect;

// ── Pin: ω/ζ params only — a k/c/m triplet is not expressible.
const params: SoftBodyParams = { omega: 18, zeta: 0.55, neighborOmega: 24, radialPhaseMs: 90 };
void params;
// @ts-expect-error — no stiffness/mass surface exists (ω/ζ only, §5.1)
const kcm: SoftBodyParams = { k: 300, c: 20, m: 1 };
void kcm;
// @ts-expect-error — params are readonly
params.omega = 99;
// @ts-expect-error — the preset map is closed and readonly
SOFT_BODY_PRESETS.custom = params;

// ── Pin: construction + the ring surface.
const opts: SoftBodyOptions = { rect, cornerRadius: 16, pointCount: 32, params };
const ring: SoftBodyRing = createSoftBody(opts);
const n: number = ring.pointCount;
const mode: SoftBodyMode = ring.mode();
void mode;
ring.grab([0, 1], 0, 10, 20, 1000);
ring.movePointer(11, 21, 1010);
ring.step(16.7);
const dur: number = ring.release(1100);
const dur2: number = ring.excite(new Float64Array(n), new Float64Array(n), 1200);
ring.setRest(rect, 12, 1300);
ring.capLag(48);
const settled: boolean = ring.isSettled(2000);
const d3: number = ring.settleDurationMs();
const pins: number[] = ring.pinnedIndices();
void dur; void dur2; void settled; void d3; void pins;

// ── Pin: injected time everywhere — a no-arg clock read does not exist.
// @ts-expect-error — isSettled requires the caller's timestamp
ring.isSettled();
// @ts-expect-error — setRest requires the caller's timestamp
ring.setRest(rect, 12);

// ── Pin: render writes into the CALLER's buffer, f64 or the display sink's f32.
ring.writeRenderPositions(new Float64Array(2 * n), 2000);
ring.writeRenderPositions(new Float32Array(2 * n), 2000);
// @ts-expect-error — a plain array is not a render sink (zero-alloc discipline)
ring.writeRenderPositions(new Array(2 * n), 2000);

// ── Pin: pure helpers.
const margin: number = stabilityMargin(SOFT_BODY_PRESETS.default, FIXED_STEP_S);
void margin;
const step: number = FIXED_STEP_MS;
void step;
ringRestPositions(rect, 16, 32, new Float64Array(32), new Float64Array(32));
const corner: Corner = 'se';
const arc: number[] = cornerArcIndices(rect, 16, 32, corner);
void arc;
// @ts-expect-error — corners are the four compass diagonals
cornerArcIndices(rect, 16, 32, 'center');

const tracker: VelocityTracker = createVelocityTracker(100);
tracker.addSample(0, 0, 0);
const v: { vx: number; vy: number } = tracker.velocityAt(50);
const p: { x: number; y: number } = tracker.positionAt(50);
const latest: { x: number; y: number; tMs: number } | null = tracker.latest();
tracker.reset();
void v; void p; void latest;

const land: { x: number; y: number } = glideLanding({ x: 0, y: 0 }, { vx: 100, vy: 0 }, 2, 300);
void land;
