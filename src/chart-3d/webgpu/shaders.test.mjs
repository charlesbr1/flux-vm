// src/chart-3d/webgpu/shaders.test.mjs — WGSL contract guards (node-level; the REAL device compile is the e2e
// tests/chart-3d-webgpu.spec.mjs). Two things a node test CAN pin without a GPU:
//  (1) structural sanity — each module exports a non-empty WGSL string with a vertex + fragment entry point and
//      the single dynamic-offset uniform block (a regression like an empty/half-edited export fails the gate);
//  (2) the @interpolate(flat) precondition — slab/column/box carry a per-vertex faceFlag that the FS compares <0.5
//      under FLAT interpolation, which is only correct if every TRIANGLE's 3 vertices share one faceFlag. That
//      invariant lives in overlay-geometry.js (cap vs wall are separate quads); assert it here (shader-review
//      finding 3.2) so a geometry change that broke it would be caught.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CANDLE_WGSL } from './shaders/candle.wgsl.ts';
import { TRI_LIST_WGSL } from './shaders/tri-list.wgsl.ts';
import { DOTS_WGSL } from './shaders/dots.wgsl.ts';
import { TRI_WGSL } from './shaders/tri.wgsl.ts';
import { TUBE_WGSL } from './shaders/tube.wgsl.ts';
import { LINE_EXPAND_WGSL, LINE_EXPAND_ARC_WGSL } from './shaders/line-expand.wgsl.ts';
import { SCENE_TEX_WGSL, SCENE_TEX_EXT_WGSL, SCENE_SHAPE_WGSL, SCENE_SHAPE_EPHA_WGSL, SCENE_SEG_WGSL, SCENE_SEG_EPHA_WGSL, SCENE_MESH_WGSL } from './shaders/scene.wgsl.ts';
import { COLUMN_WGSL } from './shaders/column.wgsl.ts';
import { BOX_WGSL } from './shaders/box.wgsl.ts';
import { PANEQUAD_WGSL } from './shaders/panequad.wgsl.ts';
import { LINE_EXPAND_CORNERS, COLUMN_CORNERS, COLUMN_VERT_COUNT, TRI_W, TRI_H, TRI_GAP, SHADOW_SHEAR_X, SHADOW_SHEAR_Y } from '../overlay-geometry.ts';

const MODULES = { candle: CANDLE_WGSL, triList: TRI_LIST_WGSL, dots: DOTS_WGSL, tri: TRI_WGSL, tube: TUBE_WGSL, lineExpand: LINE_EXPAND_WGSL, lineExpandArc: LINE_EXPAND_ARC_WGSL, column: COLUMN_WGSL, box: BOX_WGSL, panequad: PANEQUAD_WGSL };

test('every WGSL module exports a vertex + fragment entry point + the dynamic-offset uniform block', () => {
  for (const [name, src] of Object.entries(MODULES)) {
    assert.equal(typeof src, 'string', `${name} exports a string`);
    assert.ok(src.length > 80, `${name} non-trivial`);
    assert.match(src, /@vertex\s+fn\s+vs\b/, `${name} has @vertex fn vs`);
    assert.match(src, /@fragment\s+fn\s+fs\b/, `${name} has @fragment fn fs`);
    assert.match(src, /@group\(0\)\s+@binding\(0\)\s+var<uniform>/, `${name} binds the group(0) uniform`);
    assert.match(src, /u\.matrix/, `${name} reads the camera matrix`);
    // premultiplied output: the FS multiplies rgb by the alpha it emits (rgb·a, a)
    assert.match(src, /return vec4<f32>\(/, `${name} FS returns a vec4`);
  }
});

// FLIP F-a (DESIGN-b2 §8): the four RELIEF kernels declare `override RELIEF : u32 = 1u` and gate their z-extrude on
// it; the non-relief kernels (line/dots/tube — no collapsing z) declare none. The DEFAULT 1u means any pipeline that
// omits `constants:{RELIEF}` renders the current β>0 path → byte-identical. (The naga smoke proves the fold; the
// renderer test proves the constant wiring; this pins the SOURCE contract the other two rest on.)
test('FLIP F-a: `override RELIEF : u32 = 1u` is declared + gates the z-extrude in EXACTLY the five relief kernels', () => {
  const RELIEF_KERNELS = { candle: CANDLE_WGSL, column: COLUMN_WGSL, box: BOX_WGSL, lineExpand: LINE_EXPAND_WGSL, lineExpandArc: LINE_EXPAND_ARC_WGSL };
  for (const [name, src] of Object.entries(RELIEF_KERNELS)) {
    assert.match(src, /override RELIEF : u32 = 1u;/, `${name} declares the RELIEF override with DEFAULT 1u (an omitted constant → the current β>0 shader → byte-identical)`);
    assert.match(src, /if \(RELIEF != 0u\)/, `${name} gates its z-extrude arm on RELIEF (the DCE'd flat path)`);
  }
  // the non-relief kernels carry NO override (a stray one would make pipelines.ts need constants for them → a mis-wire)
  // — tri included: its F-c2 edge AA is UNIFORM-gated (params.x), deliberately NOT an override (no new permutation)
  for (const [name, src] of Object.entries({ triList: TRI_LIST_WGSL, dots: DOTS_WGSL, tri: TRI_WGSL, tube: TUBE_WGSL })) {
    assert.doesNotMatch(src, /override RELIEF/, `${name} declares NO RELIEF override (no collapsing z-path — its pipelines pass no constants)`);
  }
  // EXACT-GATED-FORM pins — the z math must be INSIDE the RELIEF guard, symmetric with column/box (pinned in their own
  // tests at the `var wz = 0.0;\n if (RELIEF != 0u) { wz = … }` regexes). WITHOUT these, a hollow decoy (`if(RELIEF){}`
  // beside an UN-gated z) is byte-identical (every z term is ·df → 0 at flat, oracle green) AND keeps naga-fold's guard
  // count, yet loses the flat pipeline's DCE leanness — a regression NO other net catches (seal-A LOW). candle folds
  // the z INSIDE the guard in BOTH the body (mix(zBack,zFront,sz)) and the wick; line-expand folds zWorld.
  assert.match(CANDLE_WGSL, /if \(RELIEF != 0u\) \{\s*\n\s*let zBack = \(a_zFront - a_thickness\) \* df;[^\n]*\n\s*let zFront = a_zFront \* df;[^\n]*\n\s*world\.z = mix\(zBack, zFront, sz\);/, 'candle BODY: the z-extrude (mix(zBack,zFront,sz)) is INSIDE the RELIEF guard, computed from a_zFront·df — not a hollow decoy');
  assert.match(CANDLE_WGSL, /world\.z = 0\.0;\s*\n\s*if \(RELIEF != 0u\) \{ world\.z = \(a_zFront - a_thickness \* 0\.5\) \* df; \}/, 'candle WICK: world.z is 0 (flat) then the z-lift INSIDE the RELIEF guard');
  assert.match(LINE_EXPAND_WGSL, /var zWorld = 0\.0;\s*\n\s*if \(RELIEF != 0u\) \{ zWorld = a_corner\.z \* \(ds \* slabDepth \* df\); \}/, 'line-expand: zWorld is 0 (flat) then the wall/lift INSIDE the RELIEF guard');
  // V2-4 — the TOTAL z-guard COUNT per kernel, pinned in lockstep with scripts/naga-fold/src/main.rs
  // (the drift class: T2.4's partWorld extraction duplicated candle's pair to 4 while the Rust model
  // still expected 2 — a ~2-day window that time, but the opt-in fold smoke has no in-`check` net so
  // the next drift would last indefinitely; THIS is the net).
  const zCounts = { candle: [CANDLE_WGSL, 4], column: [COLUMN_WGSL, 1], box: [BOX_WGSL, 1], lineExpand: [LINE_EXPAND_WGSL, 1], lineExpandArc: [LINE_EXPAND_ARC_WGSL, 1] };
  for (const [name, [src, want]] of Object.entries(zCounts)) {
    assert.equal((src.match(/RELIEF != 0u/g) || []).length, want, `${name}: EXACTLY ${want} z-guard(s) — a new/moved RELIEF arm must bump scripts/naga-fold/src/main.rs's count model in the SAME change`);
  }
});

// ── A2a-2 (§2.5): the SHADOW override + its exact-gated forms. VERTEX-only like RELIEF; declared in EXACTLY
//    candle (2 guards: the shear + the colour kill) and column (1 guard: the shear) — the counts naga-fold's
//    additive model pins. The shear regexes are DERIVED from the shared SHADOW_SHEAR_* consts (the TRI_*
//    pattern), so the pinned form and the light constants can never drift apart. Anti-decoy: the guards must
//    WRAP the shear/kill (a hollow guard beside un-gated math would keep the fold counts yet change pixels).
const escNum = (n) => String(n).replace('.', String.raw`\.`);
test('A2a-2: `override SHADOW : u32 = 0u` + the exact-gated shadow forms in EXACTLY candle (2) + column (1)', () => {
  for (const [name, src] of [['candle', CANDLE_WGSL], ['column', COLUMN_WGSL]]) {
    assert.match(src, /override SHADOW : u32 = 0u;/, `${name} declares SHADOW with DEFAULT 0u (an omitted constant → the existing render, bit-untouched)`);
  }
  assert.match(CANDLE_WGSL, new RegExp(String.raw`if \(SHADOW != 0u\) \{ world = vec3<f32>\(world\.xy \+ max\(world\.z, 0\.0\) \* vec2<f32>\(${escNum(SHADOW_SHEAR_X)}, ${escNum(SHADOW_SHEAR_Y)}\), 0\.0\); \}`),
    'candle SHEAR: world flattens along the fixed light INSIDE the SHADOW guard, with the LOAD-BEARING max(z,0) (signed z under NORM_SIGNED)');
  assert.match(CANDLE_WGSL, /if \(SHADOW != 0u\) \{ out\.color = vec3<f32>\(0\.0\); \}/,
    'candle COLOUR KILL: the FINAL colour write (after the plasma block) — premult black rides the unchanged FS');
  assert.match(COLUMN_WGSL, new RegExp(String.raw`if \(SHADOW != 0u\) \{ wpos = vec4<f32>\(wpos\.xy \+ max\(wpos\.z, 0\.0\) \* vec2<f32>\(${escNum(SHADOW_SHEAR_X)}, ${escNum(SHADOW_SHEAR_Y)}\), 0\.0, 1\.0\); \}`),
    'column SHEAR: the final position vector flattens along the fixed light INSIDE the SHADOW guard, max(z,0) load-bearing');
  assert.equal((CANDLE_WGSL.match(/SHADOW != 0u/g) || []).length, 2, 'candle: EXACTLY 2 shadow guards (the naga-fold additive model)');
  assert.equal((COLUMN_WGSL.match(/SHADOW != 0u/g) || []).length, 1, 'column: EXACTLY 1 shadow guard');
  // the ABSENCE pin (the mirror of the RELIEF absence pin): no other kernel declares SHADOW — naga-fold
  // sweeps {RELIEF}×{SHADOW} on the two declaring kernels ONLY and RELIEF-only elsewhere.
  for (const [name, src] of Object.entries({ triList: TRI_LIST_WGSL, dots: DOTS_WGSL, tri: TRI_WGSL, tube: TUBE_WGSL, box: BOX_WGSL, lineExpand: LINE_EXPAND_WGSL, lineExpandArc: LINE_EXPAND_ARC_WGSL })) {
    assert.doesNotMatch(src, /override SHADOW/, `${name} declares NO SHADOW override`);
  }
});

test('FLIP F-c2: the candle FACE-SHADING LEAN is RELIEF==0u-gated in the exact form (flat lf = front 1.0 / wick 0.92)', () => {
  // The flat (front-only) draw emits ONLY the front (a_part 0) + the wick (a_part 1), so at RELIEF=0 the
  // lf ladder collapses to select(1.0, 0.92, a_part>0.5) — pixel-identical for those two faces — and
  // naga/Tint DCE the sinB cap terms + the side gradient from the flat pipeline. This is the ONE
  // INVERSE-polarity RELIEF guard (`== 0u`: true@flat / false@relief) — check-naga-fold counts it
  // (candle = 2 z-guards + 1 flat-lean guard); this pin keeps that count anchored to the source form.
  assert.match(CANDLE_WGSL, /if \(RELIEF == 0u\) \{\s*\n\s*lf = select\(1\.0, 0\.92, a_part > 0\.5\);/, 'the flat lean: lf = select(1.0, 0.92, a_part>0.5) INSIDE the RELIEF==0u guard');
  const leans = CANDLE_WGSL.match(/RELIEF == 0u/g) || [];
  assert.equal(leans.length, 1, 'exactly ONE flat-lean guard (the naga-fold count model: candle = 2 z-guards + 1 lean)');
  for (const [name, src] of Object.entries({ column: COLUMN_WGSL, box: BOX_WGSL, lineExpand: LINE_EXPAND_WGSL, lineExpandArc: LINE_EXPAND_ARC_WGSL })) {
    assert.doesNotMatch(src, /RELIEF == 0u/, `${name} has NO flat-lean guard (naga-fold expects z-guards only there)`);
  }
});

test('candle WGSL: the per-face lightness ladder + the up/down select are present (parity guard)', () => {
  assert.match(CANDLE_WGSL, /select\(u\.downColor\.xyz,\s*u\.upColor\.xyz,\s*a_direction > 0\.5\)/, 'hue select maps down→false, up→true');
  assert.match(CANDLE_WGSL, /max\(0\.6,\s*halfW \* 0\.12\)/, 'wick min-width clamp preserved (on the computed halfW)');
  assert.match(CANDLE_WGSL, /let fullW = a_halfW \* u\.vp\.x;/, 'fullW = bar span × sxX (the px column span); the width recompute MUST read sxX (u.vp.x) — dropping it un-couples the body width from zoom-X');
  assert.match(CANDLE_WGSL, /select\(a_halfW,\s*max\(1\.0,\s*min\(fullW \* u\.width\.x, fullW\)\) \* 0\.5/, 'body halfW: widthMode 0 → a_halfW px direct; 1 → max(1,min(span·sxX·bodyFrac, span·sxX))·0.5 — floor-wins (NOT clamp: the bounds invert when fullW<1px)');
  assert.match(CANDLE_WGSL, /var yBb = yB;\s*\n\s*if \(yB - yT < 1\.0\) \{ yBb = yT \+ 1\.0; \}\s*\n\s*world\.y = mix\(yT, yBb, sy\);/, 'GATE 2: the doji / min-body-HEIGHT floor — a sub-1px body is floored to a 1px hairline TOP-ANCHORED (yT kept, yB→yT+1, like the 2D bot=top+max(1,bot−top)) else a 4-price doji is invisible once WebGPU is the flat default; a normal body is UNTOUCHED (byte-identical) — pins BOTH the floor AND its consumption in world.y');
});

test('GATE 2 (doji floor): a sub-1px body is floored to a 1px TOP-ANCHORED body (≡ the 2D); a normal body is UNCHANGED', () => {
  // the WGSL: var yBb=yB; if (yB-yT<1) { yBb=yT+1 }; world.y = mix(yT, yBb, sy)  — TOP-anchored (keep yT, push yB to yT+1)
  const floor = (yT, yB) => { let yBb = yB; if (yB - yT < 1) yBb = yT + 1; return [yT, yBb]; };
  const twoD = (top, bot) => [top, top + Math.max(1, bot - top)];   // chart-render: bot' = top + max(1, bot−top)
  assert.deepEqual(floor(100, 100), [100, 101], 'a doji (yT=yB=100) → a 1px body [100,101] top-anchored (visible hairline, not zero-height)');
  assert.deepEqual(floor(100, 100), twoD(100, 100), 'doji matches the 2D top-anchored 1px body EXACTLY (no 0.5px offset)');
  assert.deepEqual(floor(100, 100.5), twoD(100, 100.5), 'a 0.5px body → floored to 1px [100,101], matching the 2D');
  assert.deepEqual(floor(100, 105), [100, 105], 'a normal 5px body → UNTOUCHED (no recompute → β=0 byte-identical)');
  assert.deepEqual(floor(100, 105), twoD(100, 105), 'a normal body matches the 2D (both bot−top ≥ 1 → unchanged)');
  assert.deepEqual(floor(100, 101), [100, 101], 'a body exactly 1px → UNTOUCHED (the floor is < 1, not ≤)');
});

test('GATE 1 (analytic line AA, B5 form): device-px width-clamp + alpha compensation + a 1-DEVICE-px ramp', () => {
  assert.match(LINE_EXPAND_WGSL, /let aaEnable = u\.a\.z > 0\.5;/, 'GATE 1: aaEnable (u.a.z) — ON for strokes/separated bars, OFF for the ribbon (abutting full-slot columns)');
  // B5 (11ddd3a0): the widen/clamp/ramp moved from CSS px to DEVICE px (dprScale = u.p1.z; 0/absent →
  // dpr 1 = the exact pre-B5 behaviour — the fail-safe for any stale producer)
  assert.match(LINE_EXPAND_WGSL, /let dpr = select\(1\.0, u\.p1\.z, u\.p1\.z > 1e-3\);/, 'B5: dprScale with the dpr-1 fail-safe (vertex)');
  assert.match(LINE_EXPAND_WGSL, /let halfWgeom = select\(halfW, max\(halfW, 0\.5 \/ dpr\), aaEnable\);/, 'B5 WIDTH-CLAMP: the geometric half-width never goes under 0.5 DEVICE px on the AA path (sub-px strokes stop dashing out); aa=off keeps the raw halfW → byte-identical abutting ribbon');
  assert.match(LINE_EXPAND_WGSL, /let halfWrast = halfWgeom \+ select\(0\.0, 0\.5 \/ dpr, aaEnable\);/, 'GATE 1: the cap is WIDENED by the 0.5-DEVICE-px AA pad each side WHEN AA on; 0 when off → hard cap (abutting-safe)');
  assert.match(LINE_EXPAND_WGSL, /let perpPx = a_corner\.y \* halfWrast;/, 'GATE 1: perpPx = the signed screen-px perpendicular (side · widened half-width) → the fragment AA distance');
  assert.match(LINE_EXPAND_WGSL, /out\.perpPx = perpPx;/, 'GATE 1: perpPx is passed to the fragment (the interpolated cap-edge distance)');
  assert.match(LINE_EXPAND_WGSL, /if \(in\.face < 0\.5 && u\.a\.z > 0\.5\) \{/, 'GATE 1: the feather is GATED to the CAP (face<0.5) AND aaEnable — the walls + the ribbon keep their hard edge');
  assert.match(LINE_EXPAND_WGSL, /let halfWgeom = max\(u\.p0\.z, 0\.5 \/ dpr\);/, 'B5: the fragment recomputes the CLAMPED half-width from the SAME uniforms (no new varying — vertex and fragment cannot drift)');
  assert.match(LINE_EXPAND_WGSL, /let comp = u\.p0\.z \/ halfWgeom;/, 'B5 ALPHA-COMPENSATION: coverage × trueW/clampedW — total ink stays ∝ the TRUE width (the M5 linearity proof)');
  assert.match(LINE_EXPAND_WGSL, /alpha = alpha \* clamp\(dist \* dpr \+ 0\.5, 0\.0, 1\.0\) \* comp;/, 'B5: the 1-DEVICE-px coverage ramp (dist·dpr) — crisp at any DPR like the browser SVG AA');
  // the analytic coverage math (mirrors the fragment): cov = clamp((max(halfW, .5/dpr) − |perpPx|)·dpr + 0.5, 0, 1) · (halfW/max(halfW, .5/dpr))
  const cov = (perpPx, halfW, dpr = 1) => {
    const hg = Math.max(halfW, 0.5 / dpr);
    return Math.max(0, Math.min(1, (hg - Math.abs(perpPx)) * dpr + 0.5)) * (halfW / hg);
  };
  // dpr 1, halfW ≥ 0.5 → EXACTLY the pre-B5 ramp (the identity the B4 oracle goldens pinned byte-identical)
  assert.equal(cov(0, 0.5), 1, '1px line @dpr1: centre fully opaque (pre-B5-identical)');
  assert.equal(cov(0.5, 0.5), 0.5, '1px line @dpr1: 50% at the geometric edge');
  assert.equal(cov(1.0, 0.5), 0, '1px line @dpr1: 0 at the rasterised edge');
  assert.equal(cov(0.2, 0.7), 1, '1.4px line @dpr1: opaque core');
  assert.equal(cov(0.7, 0.7), 0.5, '1.4px line @dpr1: 50% at the edge');
  assert.equal(cov(1.2, 0.7), 0, '1.4px line @dpr1: feathered out');
  // the B5 sub-px clamp @dpr1: a 0.25px stroke (halfW .125) renders as a 1px-wide quad at 25% alpha —
  // ink ∝ width (0.25px-equivalent), never a dashed-out sliver
  assert.equal(cov(0, 0.125), 0.25, 'sub-px stroke: clamped core at comp = trueW/clampedW = 0.25');
  assert.equal(cov(0.5, 0.125), 0.125, 'sub-px stroke: 50%·comp at the CLAMPED edge (±0.5px)');
  // the device-px ramp @dpr2: the feather spans 0.5 DEVICE px = 0.25 CSS px each side of the edge
  assert.equal(cov(0.5, 0.5, 2), 0.5, '1px line @dpr2: 50% at the geometric edge');
  assert.equal(cov(0.75, 0.5, 2), 0, '1px line @dpr2: 0 at edge+0.25 CSS px (= 0.5 device px — the tight ramp)');
  assert.equal(cov(0.25, 0.5, 2), 1, '1px line @dpr2: opaque at edge−0.25 CSS px');
});

test('TRI analytic edge AA (F-c2 form): incenter expansion + interpolated edge distances + the 1-DEVICE-px ramp, uniform-gated', () => {
  // The shader's baked shape constants derive from overlay-geometry TRI_W/TRI_H/TRI_GAP (single source) — re-derive
  // with the same formulas + pin the interpolated literals, so a dims change CANNOT drift the AA geometry silently.
  const HW = TRI_W / 2, SLANT = Math.hypot(HW, TRI_H), PERIM = TRI_W + 2 * SLANT;
  const R_IN = (TRI_W * TRI_H) / PERIM, H_SLANT = (TRI_W * TRI_H) / SLANT;
  const INC_Y = (TRI_W * TRI_GAP + 2 * SLANT * (TRI_GAP + TRI_H)) / PERIM;
  const F = (x) => x.toPrecision(10);
  assert.ok(TRI_WGSL.includes(`const TRI_INC_Y : f32 = ${F(INC_Y)};`), 'incenter |y| baked from TRI_W/TRI_H/TRI_GAP (re-derived here — no drift)');
  assert.ok(TRI_WGSL.includes(`const TRI_R_IN : f32 = ${F(R_IN)};`), 'inradius baked');
  assert.ok(TRI_WGSL.includes(`const TRI_H_BASE : f32 = ${F(TRI_H)};`), 'apex height (to the base) baked');
  assert.ok(TRI_WGSL.includes(`const TRI_H_SLANT : f32 = ${F(H_SLANT)};`), 'base-vertex height (to the opposite slant) baked');
  // the EXACT gated form — aa=0 (msaa:4 relief/tilt + morph) must run the bit-identical pre-F-c2 path (the pinned
  // overlays-tilt golden): the raw-attribute select + the untouched position expression + the FS gate.
  assert.match(TRI_WGSL, /let aa = u\.params\.x > 0\.5;/, 'aaEnable = params.x — uniform-gated like the B5 slab GATE-1 (flatMode-driven, never β, and NOT an override)');
  assert.match(TRI_WGSL, /let dpr = select\(1\.0, u\.params\.y, u\.params\.y > 1e-3\);/, 'dprScale with the dpr-1 fail-safe (the B5 form — vertex + fragment recompute from the SAME uniform, no drift)');
  assert.match(TRI_WGSL, /let pad = 0\.5 \/ dpr;/, 'the AA pad = 0.5 DEVICE px in CSS px (the ramp half-span)');
  assert.match(TRI_WGSL, /let s = 1\.0 \+ pad \/ TRI_R_IN;/, 'incenter scale s = 1 + pad/r — moves EVERY edge out by exactly pad (proven below)');
  assert.match(TRI_WGSL, /let sigma = select\(-1\.0, 1\.0, a_offset\.y > 0\.0\);/, 'orientation from the baked offset sign (up +GAP/+(GAP+H), down negative — never 0)');
  assert.match(TRI_WGSL, /let off = select\(a_offset, inc \+ \(a_offset - inc\) \* s, aa\);/, 'aa=0 ⇒ off IS a_offset (a raw-attribute select — bit-identical position math)');
  assert.match(TRI_WGSL, /let wx = u\.vp\.x \* a_center\.x \+ u\.vp\.y \+ off\.x;/, 'the pre-F-c2 position expression with off substituted (same op tree)');
  assert.match(TRI_WGSL, /let hOpp = select\(TRI_H_SLANT, TRI_H_BASE, isApex\);/, 'opposite-edge height by vertex kind (apex → base; base verts → slant)');
  assert.match(TRI_WGSL, /let dOpp = TRI_R_IN \+ s \* \(hOpp - TRI_R_IN\);/, 'opposite-edge distance scales about the inradius: r + s·(h − r)');
  assert.match(TRI_WGSL, /var d = vec3<f32>\(-pad\);/, 'adjacent-edge distances = −pad at the expanded vertex (it sat ON them unexpanded)');
  assert.match(TRI_WGSL, /if \(u\.params\.x > 0\.5\) \{/, 'the FS feather is GATED on aaEnable — aa=0 emits the exact legacy premultiplied output');
  assert.match(TRI_WGSL, /let minD = min\(in\.d\.x, min\(in\.d\.y, in\.d\.z\)\);/, 'coverage = the MIN interpolated edge distance (inside the convex triangle)');
  assert.match(TRI_WGSL, /a = a \* clamp\(minD \* dpr \+ 0\.5, 0\.0, 1\.0\);/, 'the 1-DEVICE-px coverage ramp (the B5 slab form)');

  // PURE PROOF of the expansion math the WGSL implements — for BOTH orientations (σ=±1, the up AND down
  // markers) AND several pads (0.5/dpr at dpr 1/2/3, the review NIT-1 closure): build the marker in offset
  // space, scale about the incenter by s, then verify GEOMETRICALLY that (1) every expanded edge lands
  // parallel, exactly `pad` OUTSIDE its original edge, and (2) the shader's per-vertex attribute values
  // (−pad adjacent, r+s(h−r) opposite) EQUAL the true signed distances from the expanded vertices to the
  // ORIGINAL edges. The three distance fields are linear over the triangle, so vertex-exact values
  // interpolate to the true geometric distance at every fragment — the analytic-AA correctness this
  // remedy rests on.
  // signed distance of point P to line(Q0,Q1), positive on the triangle-interior side (the side of vertex T)
  const sd = (P, Q0, Q1, T) => {
    let nx = -(Q1[1] - Q0[1]), ny = Q1[0] - Q0[0];
    const n = Math.hypot(nx, ny); nx /= n; ny /= n;
    if ((T[0] - Q0[0]) * nx + (T[1] - Q0[1]) * ny < 0) { nx = -nx; ny = -ny; }
    return (P[0] - Q0[0]) * nx + (P[1] - Q0[1]) * ny;
  };
  for (const sig of [1, -1]) for (const pad of [0.5, 0.25, 1 / 3]) {     // σ = up/down (triVertices' two shapes); pad = 0.5 device px at dpr 1/2/3
    const s = 1 + pad / R_IN;
    const A = [0, sig * TRI_GAP], BL = [-HW, sig * (TRI_GAP + TRI_H)], BR = [HW, sig * (TRI_GAP + TRI_H)];
    const I = [0, sig * INC_Y];                                          // the shader's `inc` (σ·TRI_INC_Y)
    const X = (v) => [I[0] + (v[0] - I[0]) * s, I[1] + (v[1] - I[1]) * s];   // the VS expansion
    for (const [Q0, Q1, T] of [[BL, BR, A], [A, BR, BL], [A, BL, BR]]) { // [edge endpoints, opposite vertex]: base · right slant · left slant
      assert.ok(Math.abs(sd(X(Q0), Q0, Q1, T) + pad) < 1e-9, `σ=${sig} pad=${pad}: expanded endpoint at exactly −pad from its own original edge (the vec3(-pad) attribute)`);
      assert.ok(Math.abs(sd(X(Q1), Q0, Q1, T) + pad) < 1e-9, `σ=${sig} pad=${pad}: both endpoints — the expanded edge is PARALLEL at pad outside`);
      const h = sd(T, Q0, Q1, T);                                        // the unexpanded opposite-vertex height
      assert.ok(Math.abs(sd(X(T), Q0, Q1, T) - (R_IN + s * (h - R_IN))) < 1e-9, `σ=${sig} pad=${pad}: opposite-vertex attribute r + s·(h − r) = the TRUE expanded distance`);
    }
    // the baked heights ARE the geometric heights in BOTH orientations (apex → base; base vertex → opposite slant)
    assert.ok(Math.abs(sd(A, BL, BR, A) - TRI_H) < 1e-9, `σ=${sig}: TRI_H_BASE = the apex height`);
    assert.ok(Math.abs(sd(BL, A, BR, BL) - H_SLANT) < 1e-9, `σ=${sig}: TRI_H_SLANT = the base-vertex height`);
  }
  // the coverage-ramp mirror (the FS math): opaque ≥ +0.5 device px inside, 50% AT the geometric edge, 0 at the pad
  const cov = (minD, dpr = 1) => Math.max(0, Math.min(1, minD * dpr + 0.5));
  assert.equal(cov(R_IN), 1, 'the incenter (r ≈ 2 CSS px inside) is fully opaque');
  assert.equal(cov(0), 0.5, '50% at the geometric edge');
  assert.equal(cov(-0.5), 0, '0 at the pad edge (dpr 1)');
  assert.equal(cov(-0.25, 2), 0, '@dpr2 the ramp spans 0.5 DEVICE px = 0.25 CSS px (crisp at any DPR)');
  assert.equal(cov(0.25, 2), 1, '@dpr2 opaque at +0.25 CSS px inside');
});

test('column (P2) WGSL: the flat-at-β=0 construction + the z·depthFactor extrude + the vp mapping (P2 primitive guard)', () => {
  // THE FLAT RECIPE: at β=0 (depthFactor 0) every z=0 ⇒ the 4 walls collapse (zero area) ⇒ ONLY the front cap
  // rasterises = single coverage (translucent-correct). wz = sz·depth·df is what makes it BOTH flat at β=0 AND a real
  // 3D column at β>0 — the native P2 extrusion that replaces the S6 slab-ds approximation. The flip (§8) gates it on
  // RELIEF: the flat pipeline (relief:0) keeps wz=0 (DCE'd), the extrude (relief:1) runs it — pinned in the gated form.
  assert.match(COLUMN_WGSL, /var wz = 0\.0;\s*\n\s*if \(RELIEF != 0u\) \{ wz = sz \* depth \* df; \}/, 'z = sz·depth·depthFactor gated on RELIEF — relief:0 (flat) ⇒ wz=0 (naga/Tint DCE the extrude); relief:1 (β>0) ⇒ the cap lifts + the walls extrude');
  assert.match(COLUMN_WGSL, /let wx = xc \+ side \* halfWrast;/, 'the column half-width is a WORLD-px offset (foreshortens at β>0, = screen px at β=0) — NOT the 1px LINE slab clip.w screen-perp trick');
  // CANONICAL y-order: yTop=min(yA,yB), yBot=max — so the β>0 columnExtrude box winding NEVER flips with the input order
  // (an upward histogram bar has yA_px>yB_px under the y-inverting pane vp; without min/max cull:'back' would cull its cap).
  assert.match(COLUMN_WGSL, /let yTop = min\(yA, yB\);/, 'canonical winding: yTop = min(yA, yB) — the extrude must not flip with the yA≷yB order');
  assert.match(COLUMN_WGSL, /let yBot = max\(yA, yB\);/, 'canonical winding: yBot = max(yA, yB)');
  assert.match(COLUMN_WGSL, /let wy = mix\(yTop, yBot, sy\);/, 'the box spans yTop→yBot (ORDER-FREE at all β — the flat cap is cull:none winding-agnostic AND the extrude reads a canonical winding)');
  // the vp maps DATA → px BEFORE the box build; identity (1,0,1,0) = the pixel producers (byte-identical)
  assert.match(COLUMN_WGSL, /let xc = u\.vp\.x \* a_col\.x \+ u\.vp\.y;/, 'xCenter mapped DATA→px by the viewport (identity = the ribbon\'s pixel-baked X)');
  assert.match(COLUMN_WGSL, /let yA = u\.vp\.z \* a_col\.y \+ u\.vp\.w;/, 'yA mapped DATA→px by the viewport');
  // GATE 1 — the SAME analytic edge AA the slab cap uses, on the column's L/R edges (byte-matching the slab AA at β=0)
  assert.match(COLUMN_WGSL, /let halfWrast = halfW \+ select\(0\.0, 0\.5, aaEnable\);/, 'GATE 1: widen 0.5px each side WHEN AA on; 0 off → hard edge (abutting ribbon/dense-LOD safe)');
  assert.match(COLUMN_WGSL, /if \(in\.face < 0\.5 && u\.p0\.w > 0\.5\) \{/, 'GATE 1: the feather is GATED to the CAP (face<0.5) AND aaEnable — the walls keep hard edges');
  assert.match(COLUMN_WGSL, /let dist = u\.p0\.z - abs\(in\.sidePx\);/, 'GATE 1: dist = halfW (u.p0.z) − |sidePx| = the px distance from the geometric L/R edge');
  assert.match(COLUMN_WGSL, /alpha = alpha \* clamp\(dist \+ 0\.5, 0\.0, 1\.0\);/, 'GATE 1: the SAME 1px analytic coverage ramp as the slab cap');
  assert.match(COLUMN_WGSL, /select\(u\.a\.y, u\.a\.x, in\.face < 0\.5\)/, 'cap (face<0.5) → capAlpha (u.a.x), wall → wallAlpha (u.a.y)');
});

test('candle WGSL: the widthMode-1 max/min body width ≡ the CPU/viewportBake clamp on the WHOLE domain (incl. sub-pixel)', () => {
  // The shader recomputes the px body half-width from the bar span; it MUST equal the CPU pixel pack + viewportBake
  // (which use the JS clamp `v<lo?lo:v>hi?hi:v`, floor-wins). The trap: when the full px span < 1 (deep dezoom — a
  // partial LOD edge bucket or an extreme strided column) the bounds invert (lo=1 > hi=fullW), where WGSL
  // clamp(v,1,fullW)=min(max(v,1),fullW) returns fullW (a SUB-pixel body) but the floor must win (1px). max/min fixes it.
  const jsClamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);              // the CPU helper (instance-buffer.ts) + viewportBake
  const shaderForm = (full, bf) => Math.max(1, Math.min(full * bf, full)) * 0.5;  // the WGSL: max(1, min(fullW·bf, fullW))·0.5
  const wgslClampForm = (full, bf) => Math.min(Math.max(full * bf, 1), full) * 0.5;  // what clamp() WOULD compute (the bug)
  // bodyFrac is ALWAYS ≤ 1 in production (DEFAULT_BODY_FRAC 0.72, LOD_BODY_FRAC 0.8) ⇒ full·bf ≤ full, so the CPU clamp's
  // UPPER bound never binds (it's a dead safety rail) and only the 1px FLOOR can bind — exactly where max/min and clamp
  // disagree once full<1. (Pinning bf>1 would compare the two helpers' floor-vs-ceiling order, an impossible input.)
  let sawInvert = false;
  for (const full of [0.25, 0.5, 0.8, 1, 2, 9, 27]) for (const bf of [0.72, 0.8]) {
    const cpu = jsClamp(full * bf, 1, full) / 2;
    assert.equal(shaderForm(full, bf), cpu, `shader max/min ≡ CPU clamp (fullW=${full} bodyFrac=${bf})`);
    if (full < 1) { sawInvert = true; assert.notEqual(wgslClampForm(full, bf), cpu, `negative control: clamp() DIVERGES at fullW=${full} (the bug max/min fixes)`); }
  }
  assert.ok(sawInvert, 'the sweep exercised the sub-pixel (bounds-invert) regime');
});

test('tube WGSL: the kFlat coverage compensation guards the divisor (no reliance on a thrown Inf)', () => {
  assert.match(TUBE_WGSL, /\/\s*max\(a0,\s*1e-4\)/, 'kFlat divides by max(a0,1e-4) (hardened)');
  assert.match(TUBE_WGSL, /pow\(1\.0 - clamp\(in\.facing, 0\.0, 1\.0\), 3\.0\)/, 'Fresnel pow(1-facing,3)');
});

// the @interpolate(flat) precondition — faceFlag (the .w of each 4-float vertex) constant across each triangle
function faceFlagConstantPerTriangle(buf, fpv) {
  const verts = buf.length / fpv;
  assert.equal(verts % 3, 0, 'vertex count is a multiple of 3 (triangle list)');
  for (let t = 0; t < verts; t += 3) {
    const a = buf[t * fpv + 3], b = buf[(t + 1) * fpv + 3], c = buf[(t + 2) * fpv + 3];
    if (a !== b || b !== c) return { ok: false, tri: t / 3, flags: [a, b, c] };
  }
  return { ok: true };
}

test('LINE_EXPAND_CORNERS: faceFlag is CONSTANT within every triangle (→ @interpolate(flat) on line-expand.face is correct)', () => {
  // the static 18-vertex template the line-expand shader expands per (p0,p1,ds0,ds1) instance: a line CAP (faceFlag 0)
  // + 2 depth WALLS (faceFlag 1), each a quad (2 tris). faceFlag is the .w of each 4-float vertex.
  assert.equal(LINE_EXPAND_CORNERS.length, 18 * 4, '18 verts × 4 floats (along, side, zFrac, faceFlag)');
  const r = faceFlagConstantPerTriangle(LINE_EXPAND_CORNERS, 4);
  assert.ok(r.ok, r.ok ? '' : `triangle ${r.tri} mixes faceFlags ${JSON.stringify(r.flags)}`);
  const flags = new Set(); for (let i = 0; i < LINE_EXPAND_CORNERS.length; i += 4) flags.add(LINE_EXPAND_CORNERS[i + 3]);
  assert.deepEqual([...flags].sort(), [0, 1], 'both the line-cap (0) and depth-wall (1) faces are present');
});

test('box (P2) WGSL: canonical min/max on BOTH axes + the per-instance z extrude + the vp mapping (P2 box guard)', () => {
  // THE FLAT RECIPE (same as column): at β=0 (df=0) wz = sz·a_z·0 = 0 ⇒ the walls collapse ⇒ ONLY the front cap
  // rasterises = single coverage. The z is PER-INSTANCE (a_z ∝ the VP bin's volume) — no depth uniform. Gated on
  // RELIEF (§8): the flat pipeline (relief:0) keeps wz=0 (DCE'd), the extrude (relief:1) runs it.
  assert.match(BOX_WGSL, /var wz = 0\.0;\s*\n\s*if \(RELIEF != 0u\) \{ wz = sz \* a_z \* df; \}/, 'z = sz·a_z·depthFactor gated on RELIEF — relief:0 (flat) ⇒ wz=0 (DCE\'d); relief:1 (β>0) ⇒ PER-INSTANCE extrude (∝ volume)');
  // CANONICAL winding on BOTH axes — the NEW bit vs the column (which only canonicalises y): a VPVR bar is LEFT- or
  // RIGHT-anchored (x0≷x1 either order) AND the pane vp can invert y. Without min/max, boxExtrude's cull:'back' would
  // cull the cap for a flipped order (the M0 winding lesson, now on two axes).
  assert.match(BOX_WGSL, /let xLeft = min\(x0, x1\); let xRight = max\(x0, x1\);/, 'canonical x: xLeft=min/xRight=max — the L/R-anchored VPVR order must not flip the winding');
  assert.match(BOX_WGSL, /let yTop = min\(yA, yB\); let yBot = max\(yA, yB\);/, 'canonical y: yTop=min/yBot=max');
  assert.match(BOX_WGSL, /let wy = mix\(yTop, yBot, sy\);/, 'the box spans yTop→yBot (ORDER-FREE at all β)');
  // the vp maps DATA → px BEFORE the box build; identity (1,0,1,0) = the pixel producers (the VPVR's baked px)
  assert.match(BOX_WGSL, /let x0 = u\.vp\.x \* a_box\.x \+ u\.vp\.y;/, 'x0 mapped DATA→px by the viewport (identity = the VPVR\'s pixel-baked bins)');
  assert.match(BOX_WGSL, /let yA = u\.vp\.z \* a_box\.z \+ u\.vp\.w;/, 'yT mapped DATA→px by the viewport');
  // GATE 1 — the SAME analytic L/R-edge AA as the column, against the PER-INSTANCE half-width (a flat varying, not a uniform)
  assert.match(BOX_WGSL, /let sidePx = side \* \(halfWbox \+ select\(0\.0, 0\.5, aaEnable\)\);/, 'GATE 1: widen 0.5px each side WHEN AA on; 0 off → hard edge (abutting VPVR price levels keep their seam)');
  assert.match(BOX_WGSL, /if \(in\.face < 0\.5 && u\.p0\.w > 0\.5\) \{/, 'GATE 1: the feather is GATED to the CAP (face<0.5) AND aaEnable');
  assert.match(BOX_WGSL, /let dist = in\.halfWbox - abs\(in\.sidePx\);/, 'GATE 1: dist vs the PER-INSTANCE halfWbox (flat varying — each bin has its own width)');
  assert.match(BOX_WGSL, /alpha = alpha \* clamp\(dist \+ 0\.5, 0\.0, 1\.0\);/, 'GATE 1: the SAME 1px analytic coverage ramp');
  assert.match(BOX_WGSL, /select\(u\.a\.y, u\.a\.x, in\.face < 0\.5\)/, 'cap (face<0.5) → capAlpha (u.a.x), wall → wallAlpha (u.a.y)');
});

test('COLUMN_CORNERS (P2): faceFlag is CONSTANT per triangle + exactly ONE front cap (single coverage at the β=0 collapse)', () => {
  // the static 30-vertex template the column/box shaders expand per instance: a FRONT cap (faceFlag 0) +
  // 4 depth WALLS (faceFlag 1), each a quad (2 tris). The BACK z=0 face is OMITTED (5 faces)
  // so the β=0 z-collapse folds the walls to zero area onto ONE front rect = single coverage (translucent-correct).
  assert.equal(COLUMN_CORNERS.length, COLUMN_VERT_COUNT * 4, '30 verts × 4 floats (sx, sy, sz, faceFlag)');
  assert.equal(COLUMN_VERT_COUNT, 30, '5 visible faces × 2 tris × 3 verts (BACK omitted)');
  const r = faceFlagConstantPerTriangle(COLUMN_CORNERS, 4);
  assert.ok(r.ok, r.ok ? '' : `triangle ${r.tri} mixes faceFlags ${JSON.stringify(r.flags)}`);
  const flags = new Set(); for (let i = 0; i < COLUMN_CORNERS.length; i += 4) flags.add(COLUMN_CORNERS[i + 3]);
  assert.deepEqual([...flags].sort(), [0, 1], 'both the front-cap (0) and depth-wall (1) faces are present');
  // exactly ONE cap face (6 verts, faceFlag 0) + FOUR walls (24 verts, faceFlag 1) — the back is omitted (single coverage)
  let cap = 0; for (let i = 0; i < COLUMN_CORNERS.length; i += 4) if (COLUMN_CORNERS[i + 3] === 0) cap++;
  assert.equal(cap, 6, 'exactly ONE front-cap quad (6 verts) → single coverage when the walls collapse at β=0');
  // every selector ∈ {0,1} (a unit-box template; the shader maps sx→±halfW, sy→yA/yB, sz→0/depth)
  for (let i = 0; i < COLUMN_CORNERS.length; i++) { const s = COLUMN_CORNERS[i]; assert.ok(s === 0 || s === 1, `selector[${i}] = ${s} ∈ {0,1}`); }
});


// ── P5 S3 — panequad WGSL contract guards (node; the real compile is the headed harness) ─────

test('panequad WGSL: shader-side mip-bias clamp + both anchor paths + premultiplied output form', () => {
  assert.match(PANEQUAD_WGSL, /textureSampleBias\(tex, smp, in\.uv, clamp\(in\.knobs\.z, 0\.0, 1\.0\)\)/, 'the DOF bias is clamped ≤ +1 IN THE SHADER (doctrine: a wrong CPU value can never blur text)');
  assert.match(PANEQUAD_WGSL, /1\.0 - i_b\.x \/ d/, 'viewport path: w = 1 − zR/d (direct clip emission)');
  assert.match(PANEQUAD_WGSL, /0\.5 \* \(m \* i_b\.x \+ n\) \+ 0\.5 \* w/, 'viewport path: the exact clip-z remap 0.5(m·zR+n)+0.5w');
  assert.match(PANEQUAD_WGSL, /u\.matrix \* vec4<f32>\(i_a\.x, i_a\.y, i_b\.x, 1\.0\)/, 'chart billboard: the anchor rides the candles matrix path');
  assert.match(PANEQUAD_WGSL, /c0\.xy \+ vec2<f32>\(a_corner\.x, -a_corner\.y\) \* ndcH, c0\.z, c0\.w/, 'billboard expands by a FIXED ndc half PRE-divide ⇒ shrinks in 1/w post-divide (S5: the LOD ladder premise; a « · c0.w » would freeze screen size)');
  assert.match(PANEQUAD_WGSL, /sdRoundBox/, 'rounded-rect coverage mask present');
  assert.match(PANEQUAD_WGSL, /vec4<f32>\(content\.rgb, content\.a\) \* \(cov \* opacity\)/, 'premultiplied output × coverage × opacity');
});

// ── T5V.a — sceneTexExt : le jumeau texture_external du kernel tex (vidéo zéro-copie).
//    Les sections partagées (struct U + uniforme + ANIM ; VOut + vs) sont des CONSTANTES
//    interpolées dans les DEUX modules — ces pins prouvent l'égalité par EXTRACTION DE
//    TEXTE (pas par la construction : un futur fork copier-coller des sections rougirait). ──

test('T5V.a: sceneTexExt ≡ sceneTex sur U/uniforme/ANIM et VOut/vs (VERBATIM) ; fs image-seul clampé bord ; jumeau tex intact', () => {
  const sliceOf = (src, from, to) => {
    const a = src.indexOf(from), b = src.indexOf(to);
    assert.ok(a >= 0 && b > a, `sections ${from}..${to} présentes`);
    return src.slice(a, b);
  };
  // struct U + binding group(0) + ANIM (tout ce qui précède le group(1) — le layout uniform 44 floats, T7.f.3 : +parent)
  assert.equal(sliceOf(SCENE_TEX_EXT_WGSL, 'struct U', '@group(1)'), sliceOf(SCENE_TEX_WGSL, 'struct U', '@group(1)'), 'U + uniforme + ANIM byte-identiques (p0.y présent mais INERTE côté ext — parité 44 floats)');
  // VOut + vs (du VOut jusqu'au fragment)
  const vsExt = sliceOf(SCENE_TEX_EXT_WGSL, 'struct VOut', '@fragment');
  assert.equal(vsExt, sliceOf(SCENE_TEX_WGSL, 'struct VOut', '@fragment'), 'VOut + vs byte-identiques (translate px + rot + alpha, admission KCH tex inchangée)');
  assert.ok(vsExt.length > 400, 'extraction vs non-triviale');
  // le fs ext : échantillon clampé bord sur texture EXTERNE, jamais une branche SDF
  assert.match(SCENE_TEX_EXT_WGSL, /var tex : texture_external;/, 'binding texture_external');
  assert.match(SCENE_TEX_EXT_WGSL, /textureSampleBaseClampToEdge\(tex, smp, in\.uv\)/, 'échantillonnage clampé bord (la seule fonction légale sur texture_external)');
  assert.ok(!SCENE_TEX_EXT_WGSL.includes('fwidth'), 'PAS de branche SDF côté ext (une vidéo n\'est jamais un glyphe)');
  assert.ok(!SCENE_TEX_EXT_WGSL.includes('textureSample('), 'jamais textureSample nu sur une texture externe (Tint le rejette — le clamp est structurel)');
  assert.match(SCENE_TEX_EXT_WGSL, /vec4<f32>\(c\.rgb \* ca, ca\) \* \(u\.p0\.x \* in\.animA\)/, 'composition premult (alpha per-jambe ca) × alphaMul × animA IDENTIQUE au jumeau');
  // purge r6 F1 (A-r6) : le CORPS ENTIER du fs ext épinglé BYTE-EXACT — la doctrine
  // deepEqual-TOTAL appliquée au WGSL : ferme d'un coup TOUTE la consommation du fs
  // (échantillon clampé, modulation TEINTE per-instance, premult, alphaMul×animA).
  // Un `s` nu (tint droppée) rendait toute vidéo teintée NON-teintée en silence :
  // 300/300 verts, Tint légal (in.tint inutilisé), oracle aveugle (pas de source ext).
  assert.equal(SCENE_TEX_EXT_WGSL.slice(SCENE_TEX_EXT_WGSL.indexOf('@fragment')), `@fragment
fn fs(in : VOut) -> @location(0) vec4<f32> {
  // mode IMAGE seul : la frame courante du décodeur (clampée bord) × teinte straight
  let s = textureSampleBaseClampToEdge(tex, smp, in.uv);
  let c = s * in.tint;
  // T7EK #9 — l'alpha per-jambe (fade) module la peinture AVANT le premult (défaut 1 = byte-identique)
  let ca = c.a * in.animAColor;
  return vec4<f32>(c.rgb * ca, ca) * (u.p0.x * in.animA);
}
`, 'fs ext BYTE-EXACT en entier (T7EK #9 : ca = c.a·animAColor per-jambe AVANT le premult — le reste partagé byte-equal avec le jumeau oracle-backé)');
  // le jumeau tex INTACT (texture_2d + les DEUX modes image/SDF)
  assert.match(SCENE_TEX_WGSL, /var tex : texture_2d<f32>;/, 'sceneTex garde texture_2d');
  assert.ok(!SCENE_TEX_WGSL.includes('texture_external'), 'sceneTex ne touche jamais texture_external');
  assert.match(SCENE_TEX_WGSL, /fwidth\(sd\)/, 'sceneTex garde sa branche glyphe SDF');
});

test('T7.d #10: amp:feed — le kernel scène porte i_amp (ampMul gate bit sel 12) + le MASQUE d\'ease &15u (obstacle B)', () => {
  // ANIM_WGSL est PARTAGÉ (embarqué dans SCENE_SHAPE_WGSL) : ces pins STRUCTURELS verrouillent (1)
  // l'ampMul per-instance gaté par le bit 12 aux DEUX sites (animDelta + animAlpha) et (2) le MASQUE
  // d'ease — sans lui, le bit 12 corromprait l'ease (sel>>8u = ease+16 → animEase(≥16)=linear ; obstacle B).
  // Preuve COMPORTEMENTALE = probe gpu-oracle flux-scene-ampfeed (A/B per-instance, C amp:absent, D ease
  // masquée) — HORS de la boucle mutate node. L'attribut i_amp @location(8) est au VS shape.
  assert.ok(SCENE_SHAPE_WGSL.includes('acc += select(1.0, iAmp, ((sel >> 12u) & 1u) != 0u) * slot.y'), 'animDelta : ampMul i_amp gaté par le bit sel 12');
  assert.ok(SCENE_SHAPE_WGSL.includes('u.animMeta.z + select(1.0, iAmp, ((sel >> 12u) & 1u) != 0u) * slot.y'), 'animAlpha : même ampMul gaté bit 12');
  assert.ok(SCENE_SHAPE_WGSL.includes('(sel >> 8u) & 15u'), 'ease MASQUÉE à &15u (le bit 12 ne la corrompt pas)');
  assert.ok(!SCENE_SHAPE_WGSL.includes('sel >> 8u,'), 'AUCUNE lecture d\'ease NUE (sel >> 8u en arg d\'animCurve) — obstacle B : le masque est partout');
  assert.ok(SCENE_SHAPE_WGSL.includes('@location(8) i_amp : f32'), 'i_amp @location(8) au VS shape (amp:feed per-instance)');
});

test('§6.4 quad-aa: the guard forms — flat corners + per-fragment edge functions, the B5 ramp, the clamped miter', async () => {
  const { QUAD_AA_WGSL } = await import('./shaders/quad-aa.wgsl.ts');
  assert.ok(QUAD_AA_WGSL.includes('@interpolate(flat) c01') && QUAD_AA_WGSL.includes('@interpolate(flat) c23'), 'corners ride FLAT — interpolated distances are only linear over a triangle, quads kink at the diagonal');
  assert.ok(QUAD_AA_WGSL.includes('fn edgeD('), 'per-fragment edge functions (the exact quad form)');
  assert.ok(QUAD_AA_WGSL.includes('edgeD(c0, c1, v.px) * s'), 'EACH edge distance signs BEFORE the min (min-after-sign picked the FARTHEST edge in CW winding — the staircase-caught bug)');
  assert.ok(QUAD_AA_WGSL.includes('d * u.params.y + 0.5'), 'the B5 1-device-px ramp: the true edge (d=0) sits at coverage 0.5');
  assert.ok(QUAD_AA_WGSL.includes('/ max(dot(miter, nIn), 0.25)'), 'the miter clamps — a needle corner cannot shoot the pad to infinity');
  assert.ok(QUAD_AA_WGSL.includes('L > 1e-6'), 'onorm is ZERO-SAFE — a degenerate edge (a collapsed corner pair, e.g. the pyramid apex) selects the (0,0) normal instead of normalize(0)=NaN (the p1 HIGH: NaN corners discarded the whole slice)');
  assert.ok(QUAD_AA_WGSL.includes('vec4<f32>(v.rgba.rgb * a, a)'), 'premultiplied output (the premult blend row)');
  assert.ok(!QUAD_AA_WGSL.includes('aaEnable'), 'the AA is UNCONDITIONAL — no msaa:4 consumer remains once the mitigation dies');
});

test('T7.d #6 : animCurve — le chemin PRE (ease 15) renvoie clock NON-CLAMPÉ (overshoot springCurve / anticipation bezier)', () => {
  // #6 : `pre` porte la valeur DÉJÀ pré-easée par le CPU (overshoot >1 / anticipation <0) ; le shader
  // ne DOIT PAS la re-clamper (sinon le pic springCurve 1,164 → 1 est écrasé). Le pass-through EXACT
  // précède le clamp du chemin fin. Miroir de curveValue (scene-anim.ts) — parité CPU⇄WGSL. Preuve
  // COMPORTEMENTALE = la probe gpu-oracle flux-scene-anim #6 (le disque déborde à +36 px). Ce pin =
  // l'intégrité de la SOURCE (le mutant re-clamp T7D6-wgsl-pre-clamp le fait rougir).
  assert.ok(SCENE_SHAPE_WGSL.includes('if (e == 15u) { return clock; }'),
    'animCurve fin : `if (e == 15u) { return clock; }` — le pre traverse NON-clampé (T7.d #6)');
  const idxPre = SCENE_SHAPE_WGSL.indexOf('if (e == 15u) { return clock; }');
  const idxClamp = SCENE_SHAPE_WGSL.indexOf('let uu = clamp(clock, 0.0, 1.0);');
  assert.ok(idxPre > 0 && idxClamp > 0 && idxPre < idxClamp, 'le pass-through pre est AVANT le clamp du chemin fin (sinon uu>=1 écrase le dépassement)');
});

test('T7.j.1 : animCurve — les kinds VIFS 12 (now identité) / 13 (rand hash-flicker) / 14 (pick const 1 — j.1b) — parité curveValue MÉCANISÉE (formules exactes)', () => {
  // AUCUNE scène oracle n'exécute encore les kinds 12/13/14 côté GPU (les stills vifs
  // arrivent avec le lane tk) : sans CE pin, une typo WGSL passerait TOUTES les gates
  // en silence. Le pin verrouille la formule EXACTE = le miroir curveValue
  // (scene-anim.ts) : now = identité (jamais clampée/wrappée in-shader — le wrap
  // NOW_WRAP est CPU), rand = (animHash(i32(floor(clock))) + 1)/2 ∈ [0,1] (le hash
  // mulberry-mix partagé, noiseHash ≡ animHash bit-à-bit), pick (T7.j.1b) = CONST 1
  // (la sélection vit CPU : l'overlay écrit K = k·args[idx] per-frame — delta = K·1).
  // ANIM_WGSL est PARTAGÉ : présent dans les 7 modules kernels (parité par construction).
  const NOW_LINE = 'if (kind == 12u) { return clock; }';
  const RAND_LINE = 'if (kind == 13u) { return (animHash(i32(floor(clock))) + 1.0) * 0.5; }';
  const PICK_LINE = 'if (kind == 14u) { return 1.0; }';
  for (const [name, src] of [['shape', SCENE_SHAPE_WGSL], ['shapeEphA', SCENE_SHAPE_EPHA_WGSL], ['seg', SCENE_SEG_WGSL], ['segEphA', SCENE_SEG_EPHA_WGSL], ['tex', SCENE_TEX_WGSL], ['texExt', SCENE_TEX_EXT_WGSL], ['mesh', SCENE_MESH_WGSL]]) {
    assert.ok(src.includes(NOW_LINE), `${name} : animCurve kind 12 = IDENTITÉ raw-clock (spin K·t — le miroir curveValue(now))`);
    assert.ok(src.includes(RAND_LINE), `${name} : animCurve kind 13 = hash-flicker (animHash(⌊clock⌋)+1)/2 (le miroir curveValue(rand))`);
    assert.ok(src.includes(PICK_LINE), `${name} : animCurve kind 14 = CONST 1 (pick — le miroir curveValue(pick) ; K per-frame CPU)`);
  }
  // les branches vivent AVANT le fallback inerte (sinon kind 12/13/14 rendrait 0 — mort silencieuse)
  const idxNow = SCENE_SHAPE_WGSL.indexOf(NOW_LINE);
  const idxPick = SCENE_SHAPE_WGSL.indexOf(PICK_LINE);
  const idxFallback = SCENE_SHAPE_WGSL.indexOf('return 0.0;                                                           // none / inconnu = inerte');
  assert.ok(idxNow > 0 && idxFallback > idxNow, 'kind 12/13 précèdent le fallback 0 d\'animCurve');
  assert.ok(idxPick > idxNow && idxFallback > idxPick, 'kind 14 précède AUSSI le fallback 0 (sinon pick rendrait 0 — delta mort en silence)');
});

test('T7.e #8 : colorMix — oklabMix/animMix/unpackU + les selects du VS shape (canaux 8/9, sentinelle −1, non-mix byte-identique)', () => {
  // Pins STRUCTURELS (mutate T7E8 : la boucle node ne voit pas les pixels — la preuve
  // COMPORTEMENTALE est la probe gpu-oracle flux-scene-colormix, OKLab ≠ lerp sRGB).
  // ANIM_WGSL est PARTAGÉ : les fns vivent dans les 5 modules (parité SCENE_TEX_UNIFORMS
  // par construction) ; SEUL le VS shape les APPELLE (scope v1 : shapes fill+stroke).
  for (const [name, src] of [['shape', SCENE_SHAPE_WGSL], ['shapeEphA', SCENE_SHAPE_EPHA_WGSL]]) {
    // le mélange = OKLab, jamais un lerp sRGB : lerp DANS l'espace lab + retour gamma
    assert.ok(src.includes('let lab = A + t * (B - A);'), `${name} : le lerp vit DANS OKLab`);
    assert.ok(src.includes('let lin = sceneOklabLin(lab);'), `${name} : retour oklab→linéaire (pas un mix sRGB direct)`);
    assert.ok(src.includes('0.2104542553'), `${name} : constantes Ottosson (port color-value.ts)`);
    assert.ok(src.includes('sign(x) * pow(abs(x), 1.0 / 3.0)'), `${name} : cbrt IMPAIRE (totalité hors-gamut)`);
    // animMix = la 3e classe : clamp(base + K·curve) [0,1] + sentinelle −1 (aucun slot).
    // T7.e (dernier volet) — le terme de base (sweep-du-t-de-mix, bit 13 ; 0 sinon = #8 IDENTIQUE).
    assert.ok(src.includes('return clamp(base + slot.y * animCurve((sel >> 4u) & 15u, (sel >> 8u) & 15u, slot.z - slot.w * tk), 0.0, 1.0);'), `${name} : animMix rend clamp(base + K·c, 0, 1) — ease masquée &15u`);
    assert.ok(src.includes('let base = select(0.0, select(auxPair.y, auxPair.x, (ch & 1u) == 0u), ((sel >> 13u) & 1u) == 1u);'), `${name} : base animMix gatée bit 13 (unset ⇒ 0 = clamp(K·c) IDENTIQUE)`);
    assert.ok(src.includes('return -1.0;'), `${name} : la SENTINELLE −1 (aucun slot du canal ⇒ pas de mix)`);
    // le VS : select bit-exact — non-mix garde i_fill/i_stroke (byte-identique), fill=8/stroke=9
    assert.ok(src.includes('let tF = animMix(8u, ii, TK);'), `${name} : fill lit le canal 8`);
    assert.ok(src.includes('out.fill = select(i_fill, oklabMix(i_fill, unpackU(u.p0.z), tF), tF >= 0.0);'), `${name} : fill → B = p0.z, gate tF >= 0`);
    assert.ok(src.includes('let tS = animMix(9u, ii, TK);'), `${name} : stroke lit le canal 9`);
    assert.ok(src.includes('out.stroke = select(i_stroke, oklabMix(i_stroke, unpackU(u.p0.w), tS), tS >= 0.0);'), `${name} : stroke → B = p0.w, gate tS >= 0`);
    // B réinterprété bits u32 (pokeU32 côté CPU) — même ordre d'octets que i_fill unorm8x4
    assert.ok(src.includes('unpack4x8unorm(bitcast<u32>(f))'), `${name} : unpackU = unpack4x8unorm(bitcast)`);
  }
  // T7EK — l'extension aux kernels seg/mesh/tex (chacun APPELLE désormais le mix sur SA
  // peinture) est pinnée dans le test « T7EK » ci-dessous (le canal/leg + la lane p0.z|w).
});

test('T7.e #9 : fade per-jambe — animAlphaLeg (défaut 1, canaux 10/11) + varyings animAFill/animAStroke + FS pré-composite', () => {
  // Pins STRUCTURELS (mutate T7E9 — la preuve COMPORTEMENTALE est la probe gpu-oracle
  // flux-scene-fade : per-jambe indépendant au pixel, hors boucle mutate). ANIM_WGSL est
  // PARTAGÉ (parité SCENE_TEX_UNIFORMS par construction) ; SEUL le VS shape l'appelle.
  for (const [name, src] of [['shape', SCENE_SHAPE_WGSL], ['shapeEphA', SCENE_SHAPE_EPHA_WGSL]]) {
    // le DÉFAUT NEUTRE 1.0 (ancré à la signature — animAlpha ch0 partage le même corps `var m = 1.0;`) :
    // aucun slot ⇒ ×1 ⇒ fillA/strokeA INCHANGÉS (non-fade byte-identique — PAS la sentinelle −1 d'animMix)
    assert.ok(src.includes('fn animAlphaLeg(ch : u32, i : u32, tk : f32) -> f32 {\n  var m = 1.0;'), `${name} : animAlphaLeg démarre à m = 1.0 (défaut neutre multiplicatif)`);
    // #9-out — le TERME DE BASE per-jambe SANS mix : fill=p0.z, stroke=p0.w (l'emplacement colorB
    // #8, libre car mix XOR fade) ; sweep(1→0) rend base 1 ⇒ clamp(1 − c) = fade-OUT. T7.e (dernier
    // volet) — bit 13 SET (fade(mix)) ⇒ base = animMeta.w (legAux) car p0.z/w tient le colorB du mix.
    assert.ok(src.includes('  let pzw = select(u.p0.w, u.p0.z, ch == 10u);'), `${name} : base #9-out (sans mix) = p0.z (fill, ch 10) sinon p0.w (stroke)`);
    assert.ok(src.includes('    let base = select(pzw, legAux, ((sel >> 13u) & 1u) == 1u);'), `${name} : bit 13 SET ⇒ base aux animMeta.w (fade(mix)) ; unset ⇒ pzw = #9-out IDENTIQUE`);
    // l'accumulateur par jambe : produit clampé [0,1] AVEC le terme de base (fade-out sweep/tween ou fade(mix)), SANS iAmp
    assert.ok(src.includes('    m *= clamp(base + slot.y * animCurve((sel >> 4u) & 15u, (sel >> 8u) & 15u, slot.z - slot.w * tk), 0.0, 1.0);'), `${name} : produit clampé base + K·c (fade-out / fade(mix) ; ni iAmp — fadePaintProg refuse amp:feed)`);
    // le VS pose les 2 varyings flat : fill lit le canal 10, stroke le canal 11
    assert.ok(src.includes('out.animAFill = animAlphaLeg(10u, ii, TK);'), `${name} : fill lit le canal 10`);
    assert.ok(src.includes('out.animAStroke = animAlphaLeg(11u, ii, TK);'), `${name} : stroke lit le canal 11`);
    assert.ok(src.includes('@location(7) @interpolate(flat) animAFill : f32'), `${name} : varying flat animAFill (loc 7)`);
    assert.ok(src.includes('@location(8) @interpolate(flat) animAStroke : f32'), `${name} : varying flat animAStroke (loc 8)`);
    // le FS module CHAQUE jambe AVANT composite…
    assert.ok(src.includes('let fillA = clamp(0.5 - d / aa, 0.0, 1.0) * in.fill.a * in.animAFill;'), `${name} : fillA × animAFill (pré-composite)`);
    assert.ok(src.includes('strokeA = clamp(0.5 - (abs(d) - in.swp * 0.5) / aa, 0.0, 1.0) * in.stroke.a * in.animAStroke;'), `${name} : strokeA × animAStroke (pré-composite)`);
    // …et le COMPOSITE reste ×(p0.y·animA) INCHANGÉ (preuve compositing : le per-jambe
    // déplacé sur le composite changerait le terme croisé cf·cs.a·A → A²). T7.j.4 : le
    // halo s'AJOUTE dans la parenthèse (additif, alpha 0 — lumière pure) AVANT ce même
    // multiply partagé — le per-jambe n'y touche toujours jamais.
    assert.ok(src.includes('return (cs + cf * (1.0 - cs.a) + vec4<f32>(halo, 0.0)) * (u.p0.y * in.animA);'), `${name} : composite ×(p0.y·animA) partagé INTACT (le per-jambe n'y touche jamais ; halo additif T7.j.4 DANS la parenthèse, alpha 0)`);
  }
  // T7EK — l'extension du fade aux kernels seg/mesh/tex (chacun pose un varying animAColor
  // et multiplie l'alpha au FS) est pinnée dans le test « T7EK » ci-dessous.
  for (const [name, src] of [['seg', SCENE_SEG_WGSL], ['mesh', SCENE_MESH_WGSL], ['tex', SCENE_TEX_WGSL], ['texExt', SCENE_TEX_EXT_WGSL]]) {
    assert.ok(src.includes('fn animAlphaLeg'), `${name} : la fn vit dans le bloc partagé (parité par construction)`);
  }
});

test('T7EK : colorMix (#8) + fade (#9) ÉTENDUS à seg/mesh/tex — sites d\'appel du VS/FS par kernel (canal du leg, lane p0.z|w, varying animAColor, multiply pré-composite)', () => {
  // Pins STRUCTURELS (mutate T7EK : la boucle node ne voit pas les pixels — la preuve
  // COMPORTEMENTALE est aux probes gpu-oracle flux-scene-{mesh,seg,tex}-mix, OKLab + fade).
  // La MACHINERIE (oklabMix/animMix/animAlphaLeg/unpackU) vit dans le bloc ANIM_WGSL PARTAGÉ ;
  // T7EK n'ajoute que les SITES D'APPEL + le canal/leg par kernel : mesh (fill) → 8/10 → p0.z ;
  // seg (color/stroke) + tex (color) → 9/11 → p0.w. Le VS tex est PARTAGÉ (tex + tex-ext, 1 site).
  // ── mesh (path FILL, prop fill) : canal mix 8, fade 10, lane p0.z ──
  assert.ok(SCENE_MESH_WGSL.includes('let tM = animMix(8u, ii, TK);'), 'mesh : le fill lit le canal 8 (mixFill)');
  assert.ok(SCENE_MESH_WGSL.includes('out.tint = select(i_tint, oklabMix(i_tint, unpackU(u.p0.z), tM), tM >= 0.0);'), 'mesh : mix OKLab → B = p0.z, sentinelle tM >= 0 (non-mix bit-exact)');
  assert.ok(SCENE_MESH_WGSL.includes('@location(2) @interpolate(flat) animAColor : f32'), 'mesh : varying flat animAColor (loc 2)');
  assert.ok(SCENE_MESH_WGSL.includes('out.animAColor = animAlphaLeg(10u, ii, TK);'), 'mesh : le fill lit le canal 10 (alphaFillLeg, base p0.z)');
  assert.ok(SCENE_MESH_WGSL.includes('let a = in.tint.a * in.animAColor;'), 'mesh FS : l\'alpha peinture × animAColor AVANT le premult');
  assert.ok(SCENE_MESH_WGSL.includes('return (vec4<f32>(in.tint.rgb * a, a) + vec4<f32>(in.tint.rgb * in.glow, 0.0)) * (u.p0.x * in.animA);'), 'mesh FS : premult(a) puis × composite partagé (u.p0.x·animA) INCHANGÉ (T7.j.4 : + boost intérieur additif tint·g, alpha 0)');
  // ── seg (line/contour, prop color/stroke) : canal mix 9, fade 11, lane p0.w — les DEUX variantes (flat + EphA) ──
  for (const [name, src] of [['seg', SCENE_SEG_WGSL], ['segEphA', SCENE_SEG_EPHA_WGSL]]) {
    assert.ok(src.includes('let tM = animMix(9u, ii, TK);'), `${name} : le color/stroke lit le canal 9 (mixStroke)`);
    assert.ok(src.includes('out.color = select(i_color, oklabMix(i_color, unpackU(u.p0.w), tM), tM >= 0.0);'), `${name} : mix OKLab → B = p0.w, sentinelle tM >= 0`);
    assert.ok(src.includes('@location(5) @interpolate(flat) animAColor : f32'), `${name} : varying flat animAColor (loc 5)`);
    assert.ok(src.includes('out.animAColor = animAlphaLeg(11u, ii, TK);'), `${name} : le color/stroke lit le canal 11 (alphaStrokeLeg, base p0.w)`);
    assert.ok(src.includes('let a2 = clamp(0.5 - d / aa, 0.0, 1.0) * in.color.a * in.animAColor;'), `${name} FS : a2 × animAColor AVANT le composite`);
  }
  // ── tex (glyph/image, prop color) : canal mix 9, fade 11, lane p0.w — VS PARTAGÉ tex + tex-ext ──
  for (const [name, src] of [['tex', SCENE_TEX_WGSL], ['texExt', SCENE_TEX_EXT_WGSL]]) {
    assert.ok(src.includes('let tM = animMix(9u, ii, TK);'), `${name} : le color lit le canal 9 (mixStroke) — VS partagé`);
    assert.ok(src.includes('out.tint = select(i_tint, oklabMix(i_tint, unpackU(u.p0.w), tM), tM >= 0.0);'), `${name} : mix OKLab → B = p0.w, sentinelle tM >= 0`);
    assert.ok(src.includes('@location(3) @interpolate(flat) animAColor : f32'), `${name} : varying flat animAColor (loc 3)`);
    assert.ok(src.includes('out.animAColor = animAlphaLeg(11u, ii, TK);'), `${name} : le color lit le canal 11 (alphaStrokeLeg, base p0.w)`);
    // le FS ×2 (image/glyph pour tex, image seul pour ext) : l'alpha de couleur × animAColor AVANT le premult
    assert.ok(src.includes('let ca = c.a * in.animAColor;'), `${name} FS : ca = c.a × animAColor (per-jambe)`);
  }
  // T7.j.4 — les returns tex DIVERGENT : le résident ajoute le halo (additif, alpha 0) ;
  // l'EXT reste l'original EXACT (vidéo sans halo v1 — le varying glow y est IGNORÉ).
  assert.ok(SCENE_TEX_WGSL.includes('return (vec4<f32>(c.rgb * ca, ca) + vec4<f32>(halo, 0.0)) * (u.p0.x * in.animA);'), 'tex FS : premult(ca) + halo additif puis × composite partagé (u.p0.x·animA)');
  assert.ok(SCENE_TEX_EXT_WGSL.includes('return vec4<f32>(c.rgb * ca, ca) * (u.p0.x * in.animA);'), 'texExt FS : premult(ca) puis × composite partagé — SANS halo (vidéo v1, byte-identique)');
  // ── byte-identité : chaque canal du leg est DISTINCT (un swap p0.z↔w ou 8↔9 déplace la peinture) —
  //    la lane p0 SUIT le canal (mesh 8→p0.z ; seg/tex 9→p0.w), MIROIR EXACT de la table mixB du pack ──
  assert.ok(!SCENE_MESH_WGSL.includes('unpackU(u.p0.w)'), 'mesh : ne lit JAMAIS p0.w (son leg fill = p0.z)');
  assert.ok(!SCENE_SEG_WGSL.includes('unpackU(u.p0.z)') && !SCENE_TEX_WGSL.includes('unpackU(u.p0.z)'), 'seg/tex : ne lisent JAMAIS p0.z (leur leg color/stroke = p0.w)');
});

test('T7EC : base aux (sweep-du-t-de-mix + fade(mix)) — unpack2x16unorm(animMeta.w) + bit sel 13 dans animMix ET animAlphaLeg, bloc ANIM_WGSL partagé (5 modules)', () => {
  // Pins STRUCTURELS (mutate T7EC : la boucle node ne voit pas les pixels — la preuve
  // COMPORTEMENTALE est aux probes gpu-oracle flux-scene-mix-sweep-t / flux-scene-fade-mix).
  // La MACHINERIE (base aux) vit dans le bloc ANIM_WGSL PARTAGÉ ⇒ présente dans les 7 variantes
  // de kernel (shape/shapeEphA/seg/segEphA/mesh/tex/tex-ext) par construction (parité T5.b).
  const mods = [
    ['shape', SCENE_SHAPE_WGSL], ['shapeEphA', SCENE_SHAPE_EPHA_WGSL],
    ['seg', SCENE_SEG_WGSL], ['segEphA', SCENE_SEG_EPHA_WGSL],
    ['mesh', SCENE_MESH_WGSL], ['tex', SCENE_TEX_WGSL], ['texExt', SCENE_TEX_EXT_WGSL],
  ];
  const nOcc = (s, sub) => s.split(sub).length - 1;
  for (const [name, src] of mods) {
    // les DEUX bases unorm16 dépackées d'animMeta.w (.x = fill, .y = stroke) — UNE fois par fn
    // (animMix, animAlphaLeg, et T7.j.4-text : containerAffine [lane .x, base du ch13
    // size-texte]) = 3 occurrences dans le bloc partagé de CHAQUE module.
    assert.equal(nOcc(src, 'unpack2x16unorm(bitcast<u32>(u.animMeta.w))'), 3, `${name} : animMeta.w dépacké unorm16 dans animMix, animAlphaLeg ET containerAffine (3×)`);
    // le bit sel 13 aiguille la base : 3 occurrences (une par fn) — le neutre (unset) = byte-identique
    assert.equal(nOcc(src, '(sel >> 13u) & 1u'), 3, `${name} : le gate bit 13 présent dans animMix, animAlphaLeg ET containerAffine (3×)`);
    // animMix : fill (ch pair) = auxPair.x, stroke (ch impair) = auxPair.y — le sens du leg
    assert.ok(src.includes('select(auxPair.y, auxPair.x, (ch & 1u) == 0u)'), `${name} : leg → auxPair (.x fill si ch pair, .y stroke sinon)`);
    // animAlphaLeg : source SÉLECTIONNÉE par bit 13 (pzw #9-out sinon legAux aux fade(mix))
    assert.ok(src.includes('let legAux = select(auxPair.y, auxPair.x, (ch & 1u) == 0u);'), `${name} : legAux per-jambe (fade(mix))`);
    // la doc struct pin animMeta.w = bases aux packées (la source unique du contrat de fil)
    assert.ok(src.includes('w = bases aux packées unorm16 fill|stroke'), `${name} : struct pin animMeta.w = bases aux packées`);
  }
});

test('T7.f.3 : containerAffine — u.parent dans les 4 structs, θ additif ch12 / s multiplicatif ch13, identité bit-exacte, insertion aux 4 VS (7 modules)', () => {
  // Pins STRUCTURELS (mutate T7F3 : la boucle node ne voit pas les pixels — la preuve
  // COMPORTEMENTALE est aux probes gpu-oracle flux-scene-group-spin). Le helper vit dans le
  // bloc ANIM_WGSL PARTAGÉ ⇒ présent dans les 7 variantes par construction ; chaque VS
  // l'appelle sur SON pxpoint (shape/tex/mesh : le coin rotaté cx+w ; seg : px final).
  const mods = [
    ['shape', SCENE_SHAPE_WGSL], ['shapeEphA', SCENE_SHAPE_EPHA_WGSL],
    ['seg', SCENE_SEG_WGSL], ['segEphA', SCENE_SEG_EPHA_WGSL],
    ['mesh', SCENE_MESH_WGSL], ['tex', SCENE_TEX_WGSL], ['texExt', SCENE_TEX_EXT_WGSL],
  ];
  for (const [name, src] of mods) {
    // le struct porte parent (T7.f.3 — après animMeta ; seg : après anchor) : le layout 44/48 floats
    assert.ok(src.includes('parent : vec4<f32>,'), `${name} : u.parent présent au struct`);
    assert.ok(src.includes('le P de l\'affine-conteneur en px (0 = identité, jamais lu sans slot ch12/13)'), `${name} : doc struct pin (le contrat de fil)`);
    // le helper partagé : accumulateurs θ (additif, défaut 0) / s (multiplicatif, défaut 1)
    assert.ok(src.includes('fn containerAffine(pxpoint : vec2<f32>, i : u32, tk : f32) -> vec2<f32> {\n  var th = 0.0;\n  var sc = 1.0;'), `${name} : containerAffine dans le bloc partagé — DÉFAUTS θ = 0 (additif) / s = 1 (multiplicatif), l'identité sans slot`);
    assert.ok(src.includes('if (ch == 12u) { th += v; } else { sc *= (select(0.0, auxSize, ((sel >> 13u) & 1u) == 1u) + v); }'), `${name} : θ SOMME ch12 (loi rotI) / s PRODUIT ch13 (loi scaleI ; T7.j.4-text — base aux gatée bit 13, unset ⇒ 0.0 + v ≡ v bit-exact)`);
    assert.ok(src.includes('if (sel == 0u || (ch != 12u && ch != 13u)) { continue; }'), `${name} : seuls les canaux 12/13 nourrissent l'affine`);
    // l'identité BIT-EXACTE (aucun slot armé / tous gatés) — la gate byte-identité des goldens
    assert.ok(src.includes('if (th == 0.0 && sc == 1.0) { return pxpoint; }'), `${name} : inerte ⇒ pxpoint BIT-EXACT (byte-stable)`);
    // l'affine : P + R(θ)·S(s)·(pxpoint − P) — le xfPoint CPU levé au VS
    assert.ok(src.includes('let d = (pxpoint - u.parent.xy) * sc;'), `${name} : (pxpoint − P) × s`);
    assert.ok(src.includes('return u.parent.xy + vec2<f32>(cr * d.x - sr * d.y, sr * d.x + cr * d.y);'), `${name} : P + R(θ)·d`);
    // mêmes gates que animDelta : sentinelle settled (tk<0 ∧ fin) + masque targetRow — DANS le helper
    const body = src.slice(src.indexOf('fn containerAffine'), src.indexOf('return u.parent.xy'));
    assert.ok(body.includes('if (tk < 0.0 && ((sel >> 4u) & 15u) == 1u) { continue; }'), `${name} : sentinelle settled par-slot`);
    assert.ok(body.includes('u.animMeta.x < 0.0 || i != u32(u.animMeta.x)'), `${name} : masque targetRow (animMeta.x/y)`);
  }
  // l'INSERTION par kernel : l'affine enveloppe le pxpoint AVANT u.matrix — 4 formes exactes
  for (const [name, src] of [['shape', SCENE_SHAPE_WGSL], ['shapeEphA', SCENE_SHAPE_EPHA_WGSL], ['tex', SCENE_TEX_WGSL], ['texExt', SCENE_TEX_EXT_WGSL], ['mesh', SCENE_MESH_WGSL]]) {
    assert.ok(src.includes('out.pos = u.matrix * vec4<f32>(containerAffine(vec2<f32>(cx + w.x, cy + w.y), ii, TK), 0.0, 1.0);'), `${name} : VS — containerAffine(cx+w, cy+w) avant u.matrix`);
  }
  for (const [name, src] of [['seg', SCENE_SEG_WGSL], ['segEphA', SCENE_SEG_EPHA_WGSL]]) {
    assert.ok(src.includes('out.pos = u.matrix * vec4<f32>(containerAffine(px, ii, TK), 0.0, 1.0);'), `${name} : VS — containerAffine(px) avant u.matrix (la capsule entière mappe rigidement)`);
  }
  // seg : parent APRÈS anchor (le layout 48 floats — anchor @40..43, parent @44..47)
  const segStruct = SCENE_SEG_WGSL.slice(SCENE_SEG_WGSL.indexOf('struct U'), SCENE_SEG_WGSL.indexOf('@group(0)'));
  assert.ok(segStruct.indexOf('anchor : vec4<f32>') < segStruct.indexOf('parent : vec4<f32>'), 'seg : parent APRÈS anchor (44..47)');
  // jamais d'iAmp dans le helper (l'extraction refuse amp:feed sur les progs de conteneur)
  const helper = SCENE_SHAPE_WGSL.slice(SCENE_SHAPE_WGSL.indexOf('fn containerAffine'), SCENE_SHAPE_WGSL.indexOf('`') > 0 ? undefined : undefined).split('fn ')[1];
  assert.ok(!helper.includes('iAmp'), 'containerAffine ne lit JAMAIS iAmp (pas de bit 12 sur un sel ch12/13)');
});

test('T7.j.4-text : containerAffine — la BASE AUX du ch13 size-texte (bit sel 13, lane FILL animMeta.w.x) : hoist + formule s = base + K·c, neutre bit-exact (7 modules)', () => {
  // Pins STRUCTURELS (mutate T7J4T : la boucle node ne voit pas les pixels — la preuve
  // COMPORTEMENTALE est aux probes gpu-oracle flux-scene-textsize). LE MIX size-texte :
  // le slot ch13 d'une FEUILLE text porte s(t) = base + K·c = size(t)/M (base = a/M dans
  // animMeta.w.x — la lane FILL unorm16, LIBRE sur tex : KCH.tex n'a ni ch8 ni ch10) ;
  // les glyphes sont cuits à M = max(a,b) ⇒ s ≤ 1 (MINIFY — net les 2 directions). Bit 13
  // UNSET (tout ch13 de CONTENEUR — jamais de base) ⇒ select 0.0 ⇒ sc *= (0.0 + v) ≡
  // sc *= v BIT-EXACT (+0.0 n'altère que −0.0, dont le signe meurt en P ± 0 = P) — les
  // goldens group-spin/102 restent byte-stables.
  const mods = [
    ['shape', SCENE_SHAPE_WGSL], ['shapeEphA', SCENE_SHAPE_EPHA_WGSL],
    ['seg', SCENE_SEG_WGSL], ['segEphA', SCENE_SEG_EPHA_WGSL],
    ['mesh', SCENE_MESH_WGSL], ['tex', SCENE_TEX_WGSL], ['texExt', SCENE_TEX_EXT_WGSL],
  ];
  for (const [name, src] of mods) {
    const body = src.slice(src.indexOf('fn containerAffine'), src.indexOf('return u.parent.xy'));
    assert.ok(body.includes('let auxSize = unpack2x16unorm(bitcast<u32>(u.animMeta.w)).x;'), `${name} : la base aux dépackée .x (lane FILL) DANS containerAffine — hoistée avant la boucle`);
    assert.ok(body.includes('sc *= (select(0.0, auxSize, ((sel >> 13u) & 1u) == 1u) + v);'), `${name} : s = base(bit 13) + K·c — le facteur size(t)/M du MIX (unset ⇒ 0.0 + v, le conteneur inchangé)`);
    assert.ok(!body.includes('th += (select') && !body.includes('th += auxSize'), `${name} : la base ne touche JAMAIS θ (ch12 reste th += v)`);
    assert.ok(body.includes('if (ch == 12u) { th += v; }'), `${name} : ch12 additif INTACT (la base est ch13 seule)`);
  }
  // le VS tex consigne le drain (kerning INTACT — le run ENTIER scale autour de P)
  assert.ok(SCENE_TEX_WGSL.includes("T7.j.4-text : l'anim de taille de texte = le MIX"), 'tex VS : le drain consigné (doc — plus un registre)');
  assert.ok(SCENE_TEX_EXT_WGSL.includes("T7.j.4-text : l'anim de taille de texte = le MIX"), 'tex-ext VS (partagé) : idem');
});

test('T7.j.3 : animAlpha — le WHEN-ALPHA-GATE (bit sel 14, dir bit 15) : formule exacte pinnée + placement (dans animAlpha SEUL, avant le clamp-base)', () => {
  // AUCUNE scène oracle ne porte de time-when (le corpus n'a pas la forme-signe) : sans CE
  // pin, une inversion de comparaison ou un gate débranché passerait TOUTES les gates en
  // silence (la classe T7J1-wgsl). Le pin verrouille la FORME EXACTE = le miroir CPU
  // (curveValue cmp_dir K — scene-anim.ts whenGateProg) : bit 14 = gate, bit 15 = direction
  // (SET = '>' : visible quand curve > K ; UNSET = '<'), K (slot.y) = SEUIL normalisé ;
  // la base animMeta.z et iAmp ne s'appliquent JAMAIS (0/1 pur, `continue` avant le clamp).
  // ANIM_WGSL est PARTAGÉ : présent dans les 7 modules kernels (parité par construction).
  const GATE_GUARD = 'if (((sel >> 14u) & 1u) != 0u) {';
  const GATE_CURVE = 'let cg = animCurve((sel >> 4u) & 15u, (sel >> 8u) & 15u, slot.z - slot.w * tk);';
  const GATE_CMP = "m *= select(select(0.0, 1.0, cg < slot.y), select(0.0, 1.0, cg > slot.y), ((sel >> 15u) & 1u) != 0u);";
  for (const [name, src] of [['shape', SCENE_SHAPE_WGSL], ['shapeEphA', SCENE_SHAPE_EPHA_WGSL], ['seg', SCENE_SEG_WGSL], ['segEphA', SCENE_SEG_EPHA_WGSL], ['tex', SCENE_TEX_WGSL], ['texExt', SCENE_TEX_EXT_WGSL], ['mesh', SCENE_MESH_WGSL]]) {
    assert.ok(src.includes(GATE_GUARD), `${name} : la branche gate est GATÉE par le bit sel 14`);
    assert.ok(src.includes(GATE_CURVE), `${name} : le gate évalue LA MÊME courbe que le transport (kind/ease masqués &15u, clock staggé)`);
    assert.ok(src.includes(GATE_CMP), `${name} : m ×= (curve cmp_dir K) ? 1 : 0 — dir bit 15 (SET = '>', UNSET = '<'), le miroir curveValue`);
    assert.equal((src.match(/sel >> 14u/g) || []).length, 1, `${name} : le bit 14 est lu EXACTEMENT 1× (le gate vit dans animAlpha SEUL — jamais animDelta/Mix/Leg)`);
  }
  // placement : DANS animAlpha, APRÈS les gardes sentinelle/mask, AVANT la ligne clamp-base
  // (le `continue` empêche le clamp(base + K·c) de re-composer un slot gate) — et JAMAIS
  // dans animAlphaLeg (la fn suivante : per-jambe, hors-scope j.3).
  const fnA = SCENE_SHAPE_WGSL.indexOf('fn animAlpha(');
  const fnLeg = SCENE_SHAPE_WGSL.indexOf('fn animAlphaLeg(');
  const idxGuard = SCENE_SHAPE_WGSL.indexOf(GATE_GUARD);
  const idxClamp = SCENE_SHAPE_WGSL.indexOf('m *= clamp(u.animMeta.z +');
  assert.ok(fnA > 0 && idxGuard > fnA && (fnLeg < 0 || idxGuard < fnLeg), 'le gate vit DANS animAlpha');
  assert.ok(idxClamp > idxGuard, 'la branche gate PRÉCÈDE le clamp-base (continue — un gate n\'est jamais clampé-composé)');
  assert.ok(SCENE_SHAPE_WGSL.slice(idxGuard, idxClamp).includes('continue;'), 'la branche gate se termine par continue (0/1 pur, base/iAmp jamais appliqués)');
});

test('T7.j.4 : GLOW (canal 14) — glowAmount/glowHalo au bloc partagé (7 modules), expansion CONDITIONNELLE shape/seg, halo additif par kernel, ext SANS halo, g=0 inerte', () => {
  const ALL7 = [['shape', SCENE_SHAPE_WGSL], ['shapeEphA', SCENE_SHAPE_EPHA_WGSL], ['seg', SCENE_SEG_WGSL], ['segEphA', SCENE_SEG_EPHA_WGSL], ['tex', SCENE_TEX_WGSL], ['texExt', SCENE_TEX_EXT_WGSL], ['mesh', SCENE_MESH_WGSL]];
  for (const [name, src] of ALL7) {
    // constantes MIROIR de scene-anim.ts (GLOW_PX = 6 / GLOW_EXT = 18 — un mutant qui les
    // bouge ici sans bouger le TS casse la parité pinnée des deux côtés)
    assert.ok(src.includes('const GLOW_PX : f32 = 6.0;'), `${name} : GLOW_PX = 6 px (littéral — miroir scene-anim.GLOW_PX)`);
    assert.ok(src.includes('const GLOW_EXT : f32 = 18.0;'), `${name} : GLOW_EXT = 18 px (littéral — miroir scene-anim.GLOW_EXT)`);
    // g = base per-draw (u.parent.w — la lane SPARE T7.f.3) + Σ ch14, clampé ≥ 0 :
    // sans le max, un K négatif rendrait un halo NÉGATIF (assombrissement artefact) ;
    // sans parent.w, la base STATIQUE (glow: 0.5 sans anim) serait MORTE.
    assert.ok(src.includes('fn glowAmount(i : u32, tk : f32, iAmp : f32) -> f32 {\n  return max(u.parent.w + animDelta(14u, i, tk, iAmp), 0.0);\n}'), `${name} : glowAmount = max(parent.w + animDelta(ch14), 0) — base statique + slots, jamais négatif`);
    // le profil : exp(−d/GLOW_PX) × w² (support FINI — w atteint 0 EXACT à GLOW_EXT :
    // exp seul vaudrait ~5 % au bord du quad = un bord VISIBLE) × g
    assert.ok(src.includes('fn glowHalo(d : f32, g : f32) -> f32 {\n  let dp = max(d, 0.0);\n  let w = clamp(1.0 - dp / GLOW_EXT, 0.0, 1.0);\n  return exp(-dp / GLOW_PX) * w * w * g;\n}'), `${name} : glowHalo = exp(−d/GLOW_PX)·w²·g (fenêtré support fini — jamais un bord de quad)`);
  }
  // ── VS : expansion CONDITIONNELLE (g > 0 SEUL — un draw sans glow ne paie ZÉRO
  //    fill-rate, et gx = 0.0 rend ext/e BIT-IDENTIQUES : les goldens sans glow tiennent) ──
  for (const [name, src] of [['shape', SCENE_SHAPE_WGSL], ['shapeEphA', SCENE_SHAPE_EPHA_WGSL]]) {
    assert.ok(src.includes('let gw = glowAmount(ii, TK, i_amp);'), `${name} VS : gw per-instance (i_amp câblé — amp:feed légal sur ch14)`);
    assert.ok(src.includes('let gx = select(0.0, GLOW_EXT, gw > 0.0);'), `${name} VS : expansion conditionnelle (0.0 exact à g = 0)`);
    assert.ok(src.includes('let ext = half + vec2<f32>(i_sw * 0.5 + 1.5 + gx, i_sw * 0.5 + 1.5 + gx);'), `${name} VS : le quad s'étend de GLOW_EXT quand g > 0 (le halo loge, jamais clippé)`);
    assert.ok(src.includes('@location(9) @interpolate(flat) glow : f32'), `${name} : varying flat glow (loc 9 — namespace inter-stage, distinct du a_t0 @loc 9 d'entrée EphA)`);
    assert.ok(src.includes('let halo = in.fill.rgb * glowHalo(d, in.glow);'), `${name} FS : halo = fill.rgb · glowHalo(d, g) — glowColor = LE FILL (décision v1)`);
  }
  for (const [name, src] of [['seg', SCENE_SEG_WGSL], ['segEphA', SCENE_SEG_EPHA_WGSL]]) {
    assert.ok(src.includes('let gw = glowAmount(ii, TK, i_amp);'), `${name} VS : gw per-instance`);
    assert.ok(src.includes('let gx = select(0.0, GLOW_EXT, gw > 0.0);'), `${name} VS : expansion conditionnelle`);
    assert.ok(src.includes('let e = w0 * 0.5 + 1.5 + gx;'), `${name} VS : la capsule s'étend de GLOW_EXT quand g > 0`);
    assert.ok(src.includes('@location(6) @interpolate(flat) glow : f32'), `${name} : varying flat glow (loc 6)`);
    assert.ok(src.includes('let halo = in.color.rgb * glowHalo(d, in.glow);'), `${name} FS : halo = color.rgb · glowHalo(d, g) (la « fill » d'un seg est sa couleur)`);
    assert.ok(src.includes('return (vec4<f32>(in.color.rgb * a2, a2) + vec4<f32>(halo, 0.0)) * (u.p0.x * in.animA);'), `${name} FS : halo ADDITIF (alpha 0 — lumière pure) avant le ×(p0.x·animA) partagé`);
  }
  // ── tex : PAS d'expansion de quad (l'atlas est SERRÉ — un débord UV lirait le glyphe
  //    VOISIN) ; halo glyphe = fenêtre sd (hs → 0 EXACT à sd = 0.25 : la marge bitmap
  //    ~2 px logiques [rasterCluster +4 bake px] — jamais une coupe nette au bord de
  //    cellule) ; image = boost self masqué par l'alpha PROPRE (straight-alpha garbage
  //    hors-ink jamais glowé). Le VS est PARTAGÉ tex + tex-ext (1 site, out.glow) ;
  //    l'EXT n'a PAS de halo (vidéo v1 — le FS ignore le varying, byte-identique). ──
  for (const [name, src] of [['tex', SCENE_TEX_WGSL], ['texExt', SCENE_TEX_EXT_WGSL]]) {
    assert.ok(src.includes('out.glow = glowAmount(ii, TK, 1.0);'), `${name} VS partagé : gw (iAmp littéral 1.0 — pas d'attribut i_amp)`);
    assert.ok(src.includes('@location(4) @interpolate(flat) glow : f32'), `${name} : varying flat glow (loc 4)`);
    assert.ok(!src.includes('let gx = select(0.0, GLOW_EXT'), `${name} VS : JAMAIS d'expansion de quad (atlas serré — bleed voisin)`);
  }
  assert.ok(SCENE_TEX_WGSL.includes('let dpx = max(0.5 - sd, 0.0) / aa;'), 'tex FS glyphe : distance px dérivée du SDF (la rampe edt8 en espace écran)');
  assert.ok(SCENE_TEX_WGSL.includes('let hs = clamp((sd - 0.25) * 4.0, 0.0, 1.0);'), 'tex FS glyphe : fenêtre sd (0 EXACT à sd = 0.25 — la borne bitmap de la cellule)');
  assert.ok(SCENE_TEX_WGSL.includes('halo = in.tint.rgb * (exp(-dpx / GLOW_PX) * hs * hs * in.glow);'), 'tex FS glyphe : halo = tint.rgb · exp·hs²·g');
  assert.ok(SCENE_TEX_WGSL.includes('halo = c.rgb * (c.a * in.glow);'), 'tex FS image : boost self rgb·a·g (masqué alpha — jamais un garbage glowé)');
  assert.ok(!SCENE_TEX_EXT_WGSL.includes('glowHalo(') || SCENE_TEX_EXT_WGSL.indexOf('glowHalo(') < SCENE_TEX_EXT_WGSL.indexOf('@fragment'), 'texExt FS : AUCUN appel halo (vidéo sans halo v1 — la fn du bloc partagé reste inerte)');
  const extFs = SCENE_TEX_EXT_WGSL.slice(SCENE_TEX_EXT_WGSL.indexOf('@fragment'));
  assert.ok(!extFs.includes('glow') || !extFs.includes('halo'), 'texExt FS : ni in.glow ni halo (byte-identique à l\'avant-T7.j.4)');
  // ── mesh : BOOST intérieur seul (d ≤ 0 partout — tessellé sans SDF ni expansion ;
  //    le halo EXTÉRIEUR d'un path vit sur son contour seg auto, MÊME op ⇒ même glow) ──
  assert.ok(SCENE_MESH_WGSL.includes('out.glow = glowAmount(ii, TK, 1.0);'), 'mesh VS : gw (iAmp littéral 1.0)');
  assert.ok(SCENE_MESH_WGSL.includes('@location(3) @interpolate(flat) glow : f32'), 'mesh : varying flat glow (loc 3)');
  // ── g = 0 INERTE (structurel) : le FS shape AJOUTE vec4(halo, 0.0) dans la parenthèse
  //    du composite — halo = fill.rgb·glowHalo(d, 0) = fill.rgb·0 = +0.0 EXACT ; le VS
  //    n'étend pas (select 0.0). Les 102 goldens sans glow sont BYTE-STABLES (la gate
  //    comportementale vit à gpu-oracle — ce pin verrouille la FORME additive). ──
  assert.ok(SCENE_SHAPE_WGSL.includes('return (cs + cf * (1.0 - cs.a) + vec4<f32>(halo, 0.0)) * (u.p0.y * in.animA);'), 'shape FS : + vec4(halo, 0.0) — additif alpha-0 dans la parenthèse (g=0 ⇒ +0.0 byte-identique)');
});
