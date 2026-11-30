// src/layout/substrate-texture.api-check.ts — compile-only consumer that PINS the station
// contract (palier-3 L2). Never bundled or run. Load-bearing negatives: the GPU seam is
// GENERIC over the handle (a station typed on one handle never accepts another), payloads are
// total records (a capture-in without its bitmap/dirty cannot enter), and reads are null-safe.

import { createTextureStation, DEFAULT_FREE_BYTES_CAP } from './substrate-texture.ts';
import type { BitmapLike, CaptureIn, StationEntry, StationGpu, StationWarn, TextureStation } from './substrate-texture.ts';
import type { MeasuredBox } from './capture-geometry.ts';

interface FakeTex { readonly id: number }

declare const gpu: StationGpu<FakeTex>;
declare const bitmap: BitmapLike;
declare const boxes: readonly MeasuredBox[];

const st: TextureStation<FakeTex> = createTextureStation(gpu, {
  freeBytesCap: DEFAULT_FREE_BYTES_CAP,
  onWarn: (code: StationWarn, texId: number) => { void code; void texId; },
});

const full: CaptureIn = {
  paneId: 'p', texId: 1, texW: 50, texH: 30, bucketW: 64, bucketH: 64,
  scale: 1, wDev: 50, hDev: 30, boxes, dirty: null, bitmap,
};
const accepted: boolean = st.captureIn(full);
void accepted;

// ── Pin: reads are null-safe — the entry union carries null.
const e: StationEntry<FakeTex> | null = st.get(1);
// @ts-expect-error — cannot reach .texture without the null check
void st.get(1).texture;
if (e) {
  const t: FakeTex = e.texture;
  const b: readonly MeasuredBox[] = e.boxes;
  void t; void b;
}

// ── Pin: the handle is generic — a station on FakeTex never accepts another handle type.
interface OtherTex { readonly ptr: string }
declare const otherGpu: StationGpu<OtherTex>;
// @ts-expect-error — handle types don't cross stations
const wrong: TextureStation<FakeTex> = createTextureStation(otherGpu);
void wrong;

// ── Pin: the payload is a total record — dirty and bitmap are REQUIRED (dirty: null is the
//    explicit full-frame marker, absence is not).
// @ts-expect-error — missing `dirty`
const noDirty: CaptureIn = { paneId: 'p', texId: 1, texW: 1, texH: 1, bucketW: 64, bucketH: 64, scale: 1, wDev: 1, hDev: 1, boxes, bitmap };
void noDirty;
// @ts-expect-error — missing `bitmap`
const noBitmap: CaptureIn = { paneId: 'p', texId: 1, texW: 1, texH: 1, bucketW: 64, bucketH: 64, scale: 1, wDev: 1, hDev: 1, boxes, dirty: null };
void noBitmap;

// ── Pin: warn codes are a closed union.
// @ts-expect-error — not a StationWarn
const badCode: StationWarn = 'gpu-on-fire';
void badCode;

void st.drop; void st.flush; void st.heldBytes; void st.freeBytes; void st.count;
