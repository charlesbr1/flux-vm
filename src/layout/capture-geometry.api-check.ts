// src/layout/capture-geometry.api-check.ts — compile pins for the worker-clean capture floor
// (type-only, never run). Each @ts-expect-error is ALIVE: tsc flags it as unused if the pinned
// error disappears. The module must stay ZERO-import / ZERO-ambient (webworker-clean floor).
import { poolBucket, poolKey, uvRect, captureScale, bucketBytes } from './capture-geometry.ts';
import type { CaptureRect, MeasuredBox } from './capture-geometry.ts';

// numeric surfaces stay numeric — a string px must not compile.
// @ts-expect-error — poolBucket takes a number
poolBucket('128');
const b: number = poolBucket(100);
void b;

// poolKey is (paneId, bw, bh) — swapping pane and width must not compile.
// @ts-expect-error — the first arg is the paneId string
poolKey(128, 'p1', 64);
const k: string = poolKey('p1', 128, 64);
void k;

// uvRect's return is a READONLY uv quad.
const uv = uvRect(100, 40, 128, 64);
// @ts-expect-error — u1 is readonly
uv.u1 = 2;

const s: number = captureScale(4096, 100, 2048);
void s;
const bytes: number = bucketBytes(128, 64);
void bytes;

// the geometry types carry readonly device-px fields.
declare const rect: CaptureRect;
// @ts-expect-error — CaptureRect.w is readonly
rect.w = 10;
declare const box: MeasuredBox;
const anchorX: number = box.anchorDev.x;
void anchorX;
