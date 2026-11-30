// src/layout/skin-session.api-check.ts — compile-only pins for the L4 conductor. Never run.
// Freezes: the injected PORTS are structural subsets the SEALED surfaces satisfy verbatim
// (compositor-client / capture-replay — the S3 glue plugs the real ones with zero adaptation),
// the RestKind-typed grab, and the tunables' literal types.

import type { SkinClientPort, SkinCapturePort, SkinQualityPort, SkinGelPort, SkinSession } from './skin-session.ts';
import { REST_DISARM_MS, BAND_CSS, FADE_IN_MS, FADE_OUT_MS, SHADOW_RAMP_MS, GRAB_PIN_SPAN } from './skin-session.ts';
import type { CompositorClient, CompTexHandle } from './compositor-client.ts';
import type { CaptureController } from './capture-replay.ts';
import type { Governor } from './quality-manager.ts';
import type { TabGel, GelCapturePort } from './tab-gel.ts';

// ── Pin: the SEALED compositor client IS the client port (no adapter at the S3 seam).
declare const realClient: CompositorClient;
const clientPort: SkinClientPort = realClient;
void clientPort;

// ── Pin: the SEALED capture controller (CompTexHandle instantiation) IS the capture port.
declare const realCapture: CaptureController<CompTexHandle>;
const capturePort: SkinCapturePort = realCapture;
void capturePort;

// ── Pin: the SEALED governor IS the quality port (L5-G2 — the wiring plugs it verbatim).
declare const realGovernor: Governor;
const qualityPort: SkinQualityPort = realGovernor;
void qualityPort;

// ── Pin: the P4 tab-gel IS the gel port (S2 — the wiring plugs createTabGel verbatim), and
//    the session's capture port SATISFIES the gel's own capture subset (one controller serves
//    both consumers).
declare const realGel: TabGel;
const gelPort: SkinGelPort = realGel;
void gelPort;
declare const capForGel: CaptureController<CompTexHandle>;
const gelCapture: GelCapturePort = capForGel;
void gelCapture;

// ── Pin: grab's rest is the RestKind union — a free string must not compile.
declare const session: SkinSession;
session.grab('p', 0, 0, 'floating', { x: 0, y: 0, w: 10, h: 10 }, 4);
// @ts-expect-error — 'spatial' is never a gesture rest (matter-state RestKind)
session.grab('p', 0, 0, 'spatial', { x: 0, y: 0, w: 10, h: 10 }, 4);
// @ts-expect-error — trackedRect takes a rect or null, never undefined
session.trackedRect('p', undefined);

// ── Pin: the tunables stay plain numbers with their design values in reach of the tests.
const disarm: number = REST_DISARM_MS;
const band: number = BAND_CSS;
const fades: readonly number[] = [FADE_IN_MS, FADE_OUT_MS, SHADOW_RAMP_MS, GRAB_PIN_SPAN];
void disarm; void band; void fades;
