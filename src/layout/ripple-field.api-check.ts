// src/layout/ripple-field.api-check.ts — compile-only consumer PINNING the ripple contract.
// Never bundled or run. Freezes: the pure-data surfaces (typed-array outputs, out-param
// depression), the readonly closed preset map, and the params record shape.

import { sweepImpulse, depressionAt, depressionEndMs, RIPPLE_PRESETS } from './ripple-field.ts';
import type { RippleParams, SweepInput } from './ripple-field.ts';

// ── Pin: the params record (readonly, closed presets).
const params: RippleParams = RIPPLE_PRESETS.subtle;
// @ts-expect-error — params are readonly
params.amp = 999;
// @ts-expect-error — the preset map is closed
RIPPLE_PRESETS.wild = params;

// ── Pin: sweep input/output shapes (typed arrays only — zero-alloc discipline).
declare const restX: Float64Array;
declare const restY: Float64Array;
const input: SweepInput = {
  restX, restY, crossingX: 0, crossingY: 0, vx: 100, vy: -50, paneW: 300, paneH: 200, params,
};
const origin: { originIndex: number } = sweepImpulse(input, new Float64Array(32), new Float64Array(32));
void origin;
// @ts-expect-error — plain arrays are not impulse sinks
sweepImpulse(input, new Array(32), new Float64Array(32));

// ── Pin: the depression writes into the caller's object (out-param).
const out = { x: 0, y: 0 };
depressionAt(100, 0, 50, params, out);
const end: number = depressionEndMs(params);
void end;
// @ts-expect-error — the out-param is required (no allocating overload)
depressionAt(100, 0, 50, params);
