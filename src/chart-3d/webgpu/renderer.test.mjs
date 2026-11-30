// src/chart-3d/webgpu/renderer.test.mjs — the WebGPU renderer wiring, asserted against a recording mock GPUDevice
// (no real GPU). Replaces the deleted WebGL mock-gl renderer test. Covers: the 23 pipeline descriptors
// (depthCompare/depthWrite/cull/frontFace/blend), draw semantics (indexed candle, drawFading front+wick at the
// ELEMENT firstIndex — NOT doubled, overlay per-range draws), the UNIFORM BLOCK float layout matches the WGSL
// struct field map, the morph-frame WRITE-ALIASING avoidance (draw vs drawFading and src vs tgt land at DISTINCT
// vertex-arena offsets), the finding-7 same-stream reroute, dispose buffer balance, and a fuzz pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLatticeStream } from '../../chart-render/lattice-stream.ts';

globalThis.GPUBufferUsage = { VERTEX: 32, COPY_DST: 8, UNIFORM: 64, INDEX: 16 };
globalThis.GPUTextureUsage = { RENDER_ATTACHMENT: 16 };
globalThis.GPUShaderStage = { VERTEX: 1, FRAGMENT: 2 };
globalThis.GPUColorWrite = { ALL: 15 };

function mockGPU() {
  const created = { buffers: [], pipelines: [], textures: [] };
  const writes = [];   // { buf, offset, data: Float32Array snapshot }
  const cmds = [];     // pass/queue command log
  let seq = 0;
  const passRec = {
    setPipeline(p) { cmds.push({ op: 'setPipeline', label: p.label }); },
    setVertexBuffer(slot, buf, offset) { cmds.push({ op: 'setVB', slot, buf, offset: offset || 0 }); },
    setIndexBuffer(buf, fmt) { cmds.push({ op: 'setIB', buf, fmt }); },
    setBindGroup(i, bg, dyn) { cmds.push({ op: 'setBG', i, bg, dyn: dyn ? dyn.slice() : null }); },   // bg rides the record (additive): the grow test asserts WHICH bind a draw recorded ; T5V.a : l'identité prouve le bind-group-par-appel ext
    setViewport(x, y, w, h, minD, maxD) { cmds.push({ op: 'setViewport', x, y, w, h, minD, maxD }); },
    setScissorRect(x, y, w, h) { cmds.push({ op: 'setScissor', x, y, w, h }); },
    draw(count, inst, first, firstInst) { cmds.push({ op: 'draw', count, inst, first: first || 0, firstInst: firstInst || 0 }); },
    drawIndexed(count, inst, firstIndex) { cmds.push({ op: 'drawIndexed', count, inst, firstIndex: firstIndex || 0 }); },
    end() { cmds.push({ op: 'endPass' }); },
  };
  const device = {
    createBuffer({ size, usage, label }) { const b = { id: seq++, size, usage, label, destroyed: false, destroy() { this.destroyed = true; } }; created.buffers.push(b); return b; },
    createTexture({ label }) { const t = { label, destroyed: false, createView() { return { __view: label }; }, destroy() { this.destroyed = true; } }; created.textures.push(t); return t; },
    createSampler(d) { return { __sampler: true, d }; },
    createShaderModule({ code, label }) { return { code, label }; },
    createBindGroupLayout(d) { return { __bgl: true, d }; },
    createPipelineLayout(d) { return { __pl: true, d }; },
    createBindGroup(d) { return { __bg: true, d }; },
    createRenderPipeline(d) { const p = { label: d.label, desc: d }; created.pipelines.push(p); return p; },
    createCommandEncoder() { return { beginRenderPass(desc) { cmds.push({ op: 'beginPass', desc }); return passRec; }, finish() { return { __cmd: true }; } }; },
    queue: {
      writeBuffer(buf, offset, data, dataOffset = 0, size) { const n = size != null ? size : data.length - dataOffset; writes.push({ buf, offset, data: data.slice(dataOffset, dataOffset + n) }); },
      writeTexture(dest, data, layout, size) { cmds.push({ op: 'writeTexture', label: dest && dest.texture && dest.texture.label, bytesPerRow: layout && layout.bytesPerRow, offset: (layout && layout.offset) || 0, x: (dest && dest.origin && dest.origin[0]) || 0, w: Array.isArray(size) ? size[0] : size && size.width, h: Array.isArray(size) ? size[1] : size && size.height }); },
      copyExternalImageToTexture(src, dst, size) { cmds.push({ op: 'copyImage', label: dst && dst.texture && dst.texture.label, w: Array.isArray(size) ? size[0] : size && size.width, h: Array.isArray(size) ? size[1] : size && size.height }); },   // DP-5 P5 image marks
      submit(a) { cmds.push({ op: 'submit', n: a.length }); },
    },
    limits: { minUniformBufferOffsetAlignment: 256 },
  };
  const surface = {
    format: 'bgra8unorm', sampleCount: 4, depthFormat: 'depth24plus',
    colorTexture: () => ({ width: 800, height: 400, createView: () => ({ v: 'c' }) }), depthTexture: () => ({ createView: () => ({ v: 'd' }) }), currentTexture: () => ({ width: 800, height: 400, createView: () => ({ v: 's' }) }),
    hasMsaa: () => true, targetSize: () => ({ width: 800, height: 400 }),   // F-c: eager MSAA-4 by default (the existing tests exercise the !flatMode path); the F-c1 flat tests override hasMsaa → the flat1x set + the swapchain-direct attachment
  };
  return { device, surface, created, writes, cmds };
}

const { createRenderer } = await import('./renderer.ts');
const { KERNELS, PIPELINE_DESCRIPTORS, FLAT1X_KEYS } = await import('./pipeline-descriptors.ts');
const { INDEX_COUNT, QUAD_INDICES, FRONT_INDEX_OFFSET, WICK_INDEX_OFFSET } = await import('../box-geometry.ts');
const { INSTANCE_FLOATS } = await import('../../chart-render/instance-buffer.ts');
const { TUBE_FLOATS, SLAB_INSTANCE_FLOATS, DOT_FLOATS, BOX_INSTANCE_FLOATS, TRI_FLOATS, COLUMN_INSTANCE_FLOATS, COLUMN_VERT_COUNT, SHADOW_ALPHA } = await import('../overlay-geometry.ts');
const { makeCamera } = await import('../camera.ts');   // A2a-1: the sort tests key off the REAL projection (w = ground truth)

const cam = { matrix: () => Array.from({ length: 16 }, (_, i) => i + 1), sinBeta: 0.5, cosBeta: 0.87, cosYaw: 0.9, cw: 800, ch: 400 };
const U = { upColor: [0.1, 0.6, 0.5], downColor: [0.9, 0.3, 0.3], depthFactor: 0.7 };
function mkPack(fpv, batches) {
  let t = 0; for (const b of batches) t += b.floats;
  const buf = new Float32Array(t); const ranges = [], batchU = []; let vf = 0;
  for (const b of batches) { const count = (b.floats / fpv) | 0; ranges.push({ first: vf, count }); vf += count; const { floats, ...u } = b; batchU.push(u); }
  return { buf, ranges, batchU, dirty: true };
}
const pipeOf = (created, label) => created.pipelines.find((p) => p.label === label);
// DP-4 staging: the arena lands ONE flush write per frame (offset 0, covering blocks [0..head)) instead of
// one writeBuffer per push. Slice each flush back into per-PUSH 64-float block views so every existing
// `uWrites(writes)[i].data` keeps reading push i's block in push order — the WGSL-layout asserts are
// unchanged (they index within the block; the tail beyond a push's floatCount is scratch residue no
// shader reads, same class as the pre-staging GPU-buffer residue).
const uWrites = (writes) => writes
  .filter((w) => w.buf.label === 'uniform-arena')
  .flatMap((w) => {
    const blocks = [];
    for (let o = 0; o < w.data.length; o += 64) blocks.push({ buf: w.buf, offset: (w.offset || 0) + o * 4, data: w.data.slice(o, o + 64) });
    return blocks;
  });
const vWrites = (writes) => writes.filter((w) => w.buf.label === 'vertex-arena');

// ── A2a-1 sort fixtures: a tube pack with CONTROLLED per-range centroids (mkPack zero-fills its buf; the
//    sort reads real a_center floats) — 3 verts per range, all at (cx, cy) so the mean IS the point. ──
function tubePackAt(centers) {
  const K = centers.length;
  const buf = new Float32Array(K * 3 * TUBE_FLOATS);
  const ranges = [], batchU = [];
  for (let i = 0; i < K; i++) {
    for (let v = 0; v < 3; v++) { const o = (i * 3 + v) * TUBE_FLOATS; buf[o] = centers[i][0]; buf[o + 1] = centers[i][1]; }
    ranges.push({ first: i * 3, count: 3 });
    batchU.push({ color: [0.3, 0.8, 0.9, 0.1], glassBase: 0.2, rim: 0.2 });
  }
  return { buf, ranges, batchU, dirty: true, sortCenters: null, sortScratch: null };
}
const RCAM_GEOM = { cw: 800, ch: 400, padX: 40, padR: 40, padT: 20, chartH: 300 };
// drawn range order: each range = 3 verts drawn twice (back+front, same first) → dedupe consecutive
const tubeDrawOrder = (cmds) => { const out = []; for (const c of cmds) if (c.op === 'draw' && c.count === 3) { const r = (c.first / 3) | 0; if (out[out.length - 1] !== r) out.push(r); } return out; };

test('createRenderer builds the 48 pipelines with the EXACT depth/blend/cull/frontFace per the design table', () => {
  const { device, surface, created } = mockGPU();
  createRenderer(device, surface);
  const labels = created.pipelines.map((p) => p.label).filter((l) => !l.endsWith('-1x')).sort();   // the MAIN set; the flat1x '-1x' twins (F-b, F-c1 un-flagged candleFadingFlat) are pinned separately below
  assert.deepEqual(labels, ['backdrop', 'box', 'boxExtrude', 'candle', 'candleFading', 'candleFadingFlat', 'candleFlat', 'candleShadow', 'column', 'columnExtrude', 'columnShadow', 'doomfire', 'dots', 'dots-3d', 'dots-sized', 'footprint', 'triList', 'line-expand', 'line-expand-arc', 'line-expand-arc-flat', 'line-expand-flat', 'particle', 'pfGlyph', 'post', 'ring', 'tri', 'trail', 'tubeBack', 'tubeFront', 'tunnel', 'heat', 'heat-flat', 'image', 'image-flat', 'surface', 'radial-partition', 'radial-partition-flat', 'wedge', 'quadAA', 'star', 'star-flat', 'polar-heat', 'polar-heat-flat', 'panequad', 'scene-mesh', 'scene-shape', 'scene-seg', 'scene-shape-epha', 'scene-seg-epha', 'scene-tex', 'scene-tex-ext', 'text'].sort(), 'exactly the 52 MAIN pipelines (the union set + the 2 T6R.c EphA rows + the §6.4 quadAA row + the TEXT-UNIFY text row)');
  // DP-5 P9 dots3d: depth LESS + WRITE (cloud self-occlusion through the depth buffer — no CPU point sort), premult, no cull
  const d3 = pipeOf(created, 'dots-3d');
  assert.equal(d3.desc.depthStencil.depthCompare, 'less');
  assert.equal(d3.desc.depthStencil.depthWriteEnabled, true, 'dots3d WRITES depth (the point-sorting trap answered structurally)');
  assert.equal(d3.desc.primitive.cullMode, 'none');
  const blendOf = (p) => p.desc.fragment.targets[0].blend;
  const premult = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' } };
  // candle: opaque (no blend), writes depth, LESS, no cull
  const c = pipeOf(created, 'candle');
  assert.equal(c.desc.depthStencil.depthCompare, 'less'); assert.equal(c.desc.depthStencil.depthWriteEnabled, true);
  assert.equal(c.desc.primitive.cullMode, 'none'); assert.equal(blendOf(c), undefined, 'candle is OPAQUE (no blend)');
  // candleFading: LESS, NO depth write, premult
  const cf = pipeOf(created, 'candleFading');
  assert.equal(cf.desc.depthStencil.depthWriteEnabled, false); assert.deepEqual(blendOf(cf), premult);
  // line LEQUAL, footprint LESS (same module, different compare)
  assert.equal(pipeOf(created, 'triList').desc.depthStencil.depthCompare, 'less-equal');
  assert.equal(pipeOf(created, 'footprint').desc.depthStencil.depthCompare, 'less');
  assert.equal(pipeOf(created, 'dots').desc.depthStencil.depthCompare, 'less-equal');
  assert.equal(pipeOf(created, 'line-expand').desc.depthStencil.depthCompare, 'less-equal');
  // tube two-pass: back culls FRONT, front culls BACK, both frontFace cw, both LESS, no depth write
  const tb = pipeOf(created, 'tubeBack'), tf = pipeOf(created, 'tubeFront');
  assert.deepEqual([tb.desc.primitive.cullMode, tb.desc.primitive.frontFace], ['front', 'cw']);
  assert.deepEqual([tf.desc.primitive.cullMode, tf.desc.primitive.frontFace], ['back', 'cw']);
  assert.equal(tb.desc.depthStencil.depthCompare, 'less'); assert.equal(tb.desc.depthStencil.depthWriteEnabled, false);
  // column (P2): cull NONE (the candle's proven-FLAT recipe — the ONLY rect that rasterizes flat at β=0; the removed
  // binbox's cull:FRONT did NOT), LEQUAL (β=0 coplanar cap wins the candle tie = 2D parity), NO depth write, premult
  const col = pipeOf(created, 'column');
  assert.equal(col.desc.primitive.cullMode, 'none', 'column is cull:none (the flat-at-β=0 property = culling + a full-XY front quad)');
  assert.equal(col.desc.depthStencil.depthCompare, 'less-equal'); assert.equal(col.desc.depthStencil.depthWriteEnabled, false);
  assert.deepEqual(blendOf(col), premult, 'column is premultiplied');
  // columnExtrude (P2 β>0): the SAME module/layout as column, but cull BACK + frontFace cw (the conventional solid-object
  // cull → single coverage of the convex box) so the far walls don't over-blend a TRANSLUCENT cap under depthWrite:false.
  // Used ONLY when depth>0 && β>0. EMPIRICAL (M0b): cull:'back' keeps the cap here (cull:'front' — binbox's setting — culled it).
  const cx = pipeOf(created, 'columnExtrude');
  assert.deepEqual([cx.desc.primitive.cullMode, cx.desc.primitive.frontFace], ['back', 'cw'], 'columnExtrude culls BACK + frontFace cw (single coverage, cap kept — M0b-proven)');
  assert.equal(cx.desc.depthStencil.depthCompare, 'less-equal'); assert.equal(cx.desc.depthStencil.depthWriteEnabled, false);
  assert.deepEqual(blendOf(cx), premult, 'columnExtrude is premultiplied');
  assert.equal(cx.desc.vertex.module, col.desc.vertex.module, 'columnExtrude reuses the SAME shader module as column');
  // box (P2, the VPVR arbitrary rect): the SAME flat/extrude cull split as column — box cull:NONE (the flat-at-β=0
  // candle recipe the binbox lacked = the β=0-invisible-VPVR fix), boxExtrude cull:BACK + frontFace cw (single
  // coverage of the convex box at β>0). Both LEQUAL, NO depth write, premult, sharing ONE box shader module.
  const bx = pipeOf(created, 'box');
  assert.equal(bx.desc.primitive.cullMode, 'none', 'box is cull:none (the flat-at-β=0 recipe — the VPVR β=0 fix)');
  assert.equal(bx.desc.depthStencil.depthCompare, 'less-equal'); assert.equal(bx.desc.depthStencil.depthWriteEnabled, false);
  assert.deepEqual(blendOf(bx), premult, 'box is premultiplied');
  const bxx = pipeOf(created, 'boxExtrude');
  assert.deepEqual([bxx.desc.primitive.cullMode, bxx.desc.primitive.frontFace], ['back', 'cw'], 'boxExtrude culls BACK + frontFace cw (single coverage, cap kept — NOT the binbox cull:front that rendered far-walls-only)');
  assert.equal(bxx.desc.depthStencil.depthCompare, 'less-equal'); assert.equal(bxx.desc.depthStencil.depthWriteEnabled, false);
  assert.deepEqual(blendOf(bxx), premult, 'boxExtrude is premultiplied');
  assert.equal(bxx.desc.vertex.module, bx.desc.vertex.module, 'boxExtrude reuses the SAME shader module as box');
  // particle: ADDITIVE (one/one), depthCompare ALWAYS, NO depth write, no cull (intro-FX billboards)
  const pt = pipeOf(created, 'particle');
  assert.deepEqual(blendOf(pt), { color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' } });
  assert.equal(pt.desc.depthStencil.depthCompare, 'always'); assert.equal(pt.desc.depthStencil.depthWriteEnabled, false);
  assert.equal(pt.desc.primitive.cullMode, 'none');
  // trail: ADDITIVE (one/one), depthCompare ALWAYS, NO depth write, no cull (intro-FX glowing polylines)
  const tr = pipeOf(created, 'trail');
  assert.deepEqual(blendOf(tr), { color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' } });
  assert.equal(tr.desc.depthStencil.depthCompare, 'always'); assert.equal(tr.desc.depthStencil.depthWriteEnabled, false);
  assert.equal(tr.desc.primitive.cullMode, 'none');
  // ring: ADDITIVE (one/one), depthCompare ALWAYS, NO depth write, no cull (intro-FX shockwave/halo)
  const rg = pipeOf(created, 'ring');
  assert.deepEqual(blendOf(rg), { color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' } });
  assert.equal(rg.desc.depthStencil.depthCompare, 'always'); assert.equal(rg.desc.depthStencil.depthWriteEnabled, false);
  assert.equal(rg.desc.primitive.cullMode, 'none');
  // every MAIN pipeline is MSAA-4 with the surface format + depth format — EXCEPT post (the single-sample, depth-less
  // swapchain composite), the F-b flat1x '-1x' twins (single-sample + no depth by design — pinned in the FLIP F-b test),
  // and the DP-5 P5 explicit flat rows heat-flat/image-flat (fx Multisample 'one/none' — the fx union can't ride the
  // geom twin derivation, so their flat halves are authored rows with the same single-sample+no-depth shape).
  for (const p of created.pipelines) { if (p.label === 'post' || p.label.endsWith('-1x') || p.label === 'heat-flat' || p.label === 'image-flat' || p.label === 'polar-heat-flat' || p.label === 'radial-partition-flat' || p.label === 'star-flat') continue; assert.equal(p.desc.multisample.count, 4); assert.equal(p.desc.depthStencil.format, 'depth24plus'); }
  // …and the P5 pairs themselves: surface rows MSAA-4 depth-always premult; flat rows 1x depth-less premult.
  for (const key of ['heat', 'polar-heat', 'image']) {
    const surf = pipeOf(created, key), flat = pipeOf(created, `${key}-flat`);
    assert.equal(surf.desc.multisample.count, 4);
    assert.equal(surf.desc.depthStencil.depthCompare, 'always'); assert.equal(surf.desc.depthStencil.depthWriteEnabled, false);
    assert.deepEqual(blendOf(surf), premult, `${key} premultiplied`);
    assert.equal(flat.desc.multisample.count, 1);
    assert.equal(flat.desc.depthStencil, undefined, `${key}-flat has no depth attachment`);
    assert.deepEqual(blendOf(flat), premult);
  }
  // doomfire: PREMULT, depthCompare ALWAYS, NO depth write (the phoenix background, drawn first)
  const df = pipeOf(created, 'doomfire');
  assert.equal(df.desc.depthStencil.depthCompare, 'always'); assert.equal(df.desc.depthStencil.depthWriteEnabled, false);
  assert.deepEqual(blendOf(df), premult, 'doomfire is premultiplied');
  // backdrop: PREMULT, depthCompare ALWAYS, NO depth write (the full-screen sky/dim, drawn first)
  const bd = pipeOf(created, 'backdrop');
  assert.equal(bd.desc.depthStencil.depthCompare, 'always'); assert.equal(bd.desc.depthStencil.depthWriteEnabled, false);
  assert.deepEqual(blendOf(bd), premult, 'backdrop is premultiplied');
  // tunnel (wormhole): PREMULT, depthCompare ALWAYS, NO depth write, MSAA-4 (the full-screen procedural tunnel, drawn first like the backdrop)
  const tn = pipeOf(created, 'tunnel');
  assert.equal(tn.desc.depthStencil.depthCompare, 'always'); assert.equal(tn.desc.depthStencil.depthWriteEnabled, false);
  assert.deepEqual(blendOf(tn), premult, 'tunnel is premultiplied');
  // post: the screen-space composite — SINGLE-sample (targets the swapchain), NO depth, NO blend (replaces; the quad covers all)
  const po = pipeOf(created, 'post');
  assert.equal(po.desc.multisample.count, 1, 'post is single-sample (swapchain target)');
  assert.equal(po.desc.depthStencil, undefined, 'post has no depth attachment');
  assert.equal(blendOf(po), undefined, 'post replaces (no blend)');
});

// ── FLIP F-a (DESIGN-b2 §8): the RELIEF override axis. The four relief kernels (candle/column/box/lineExpand) fork a
//    FLAT variant (relief:0, the z-extrude arm DCE'd) beside the RELIEF variant (relief:1, the current shader). The
//    node net pins BOTH the constants wiring (which pipeline carries RELIEF 0 vs 1) AND that a flat variant is
//    state-IDENTICAL to its relief sibling (so ONLY the override — not blend/depth/cull — differs: the byte-identity
//    contract). The oracle proves the PIXELS match; this proves the descriptor plumbing is right (falsifiable here).
test('FLIP F-a: the RELIEF override is set per variant (relief:1 vs relief:0) on the VERTEX stage; non-relief kernels carry none', () => {
  const { device, surface, created } = mockGPU();
  createRenderer(device, surface);
  const reliefOf = (label) => pipeOf(created, label).desc.vertex.constants;
  // the four relief kernels: relief:1 (the current β>0 prism) + relief:0 (the DCE'd flat) both present + correctly valued
  assert.deepEqual(reliefOf('candle'), { RELIEF: 1 }, 'candle = relief:1 (the β>0 prism)');
  assert.deepEqual(reliefOf('candleFlat'), { RELIEF: 0 }, 'candleFlat = relief:0 (the β=0 flat, z-extrude DCE\'d)');
  assert.deepEqual(reliefOf('candleFading'), { RELIEF: 1 }, 'candleFading = relief:1');
  assert.deepEqual(reliefOf('candleFadingFlat'), { RELIEF: 0 }, 'candleFadingFlat = relief:0');
  assert.deepEqual(reliefOf('line-expand'), { RELIEF: 1 }, 'line-expand = relief:1');
  assert.deepEqual(reliefOf('line-expand-flat'), { RELIEF: 0 }, 'line-expand-flat = relief:0');
  // column/box: the relief axis co-varies with the cull axis (flat cull:none = relief:0, extrude cull:back = relief:1)
  assert.deepEqual(reliefOf('column'), { RELIEF: 0 }, 'column (cull:none flat) = relief:0');
  assert.deepEqual(reliefOf('columnExtrude'), { RELIEF: 1 }, 'columnExtrude (cull:back) = relief:1');
  assert.deepEqual(reliefOf('box'), { RELIEF: 0 }, 'box (cull:none flat) = relief:0');
  assert.deepEqual(reliefOf('boxExtrude'), { RELIEF: 1 }, 'boxExtrude (cull:back) = relief:1');
  // the non-relief kernels (line/dots/tri/tube — no `override RELIEF` in their WGSL) carry NO constants → a stray
  // constants:{RELIEF} on them would be a createRenderPipeline error on the real device (an override that isn't declared)
  for (const k of ['triList', 'footprint', 'dots', 'tri', 'tubeBack', 'tubeFront', 'particle', 'trail', 'ring']) {
    assert.equal(reliefOf(k), undefined, `${k} carries no RELIEF constant (its kernel has no override)`);
  }
  // STATE PARITY: each flat variant is IDENTICAL to its relief sibling in EVERY pipeline-state field (blend/depth/cull/
  // frontFace/module/buffers/multisample) — ONLY vertex.constants differs. A drift here would move the flat golden.
  const stateOf = (label) => { const d = pipeOf(created, label).desc; return { blend: d.fragment.targets[0].blend, depthCompare: d.depthStencil.depthCompare, depthWrite: d.depthStencil.depthWriteEnabled, cull: d.primitive.cullMode, frontFace: d.primitive.frontFace, module: d.vertex.module.code, buffers: d.vertex.buffers, count: d.multisample.count }; };
  assert.deepEqual(stateOf('candleFlat'), stateOf('candle'), 'candleFlat state ≡ candle (only RELIEF differs)');
  assert.deepEqual(stateOf('candleFadingFlat'), stateOf('candleFading'), 'candleFadingFlat state ≡ candleFading');
  assert.deepEqual(stateOf('line-expand-flat'), stateOf('line-expand'), 'line-expand-flat state ≡ line-expand');
  // the flat variants are STILL MSAA-4 at F-a (the msaa:1 flip is F-b/F-c) — proven by the state-parity + the MSAA-4 loop above
  for (const k of ['candleFlat', 'candleFadingFlat', 'line-expand-flat']) assert.equal(pipeOf(created, k).desc.multisample.count, 4, `${k} is MSAA-4 at F-a (msaa flip is F-b/F-c)`);
});

test('FLIP F-a: draw/drawFading/drawSlab select the FLAT variant at depthFactor 0, the RELIEF variant at β>0', () => {
  const pipeAt = (drawFn, df) => { const m = mockGPU(); const r = createRenderer(m.device, m.surface); r.beginFrame({ transient: true }); drawFn(r, df); r.endFrame(); return m.cmds.filter((c) => c.op === 'setPipeline').map((c) => c.label); };
  // candle: draw() at depthFactor 0 → candleFlat; at β>0 → candle
  assert.ok(pipeAt((r, df) => r.draw(cam, new Float32Array(INSTANCE_FLOATS), 1, { ...U, depthFactor: df }), 0).includes('candleFlat'), 'draw df=0 → candleFlat');
  assert.ok(pipeAt((r, df) => r.draw(cam, new Float32Array(INSTANCE_FLOATS), 1, { ...U, depthFactor: df }), 0.5).includes('candle'), 'draw df>0 → candle');
  // candle DEFAULT (no depthFactor) → relief (df defaults to 1, mirroring candleUniform) — the pixel producers / intro reveal
  assert.ok(pipeAt((r) => r.draw(cam, new Float32Array(INSTANCE_FLOATS), 1, { upColor: U.upColor, downColor: U.downColor }), 0).includes('candle'), 'draw with no depthFactor → candle (relief, df default 1)');
  // drawFading: df=0 → candleFadingFlat; β>0 → candleFading
  assert.ok(pipeAt((r, df) => r.drawFading(cam, new Float32Array(INSTANCE_FLOATS), 1, { ...U, depthFactor: df }, 0.5), 0).includes('candleFadingFlat'), 'drawFading df=0 → candleFadingFlat');
  assert.ok(pipeAt((r, df) => r.drawFading(cam, new Float32Array(INSTANCE_FLOATS), 1, { ...U, depthFactor: df }, 0.5), 0.5).includes('candleFading'), 'drawFading df>0 → candleFading');
  // drawSlab: df=0 → line-expand-flat; β>0 → line-expand
  const slab = () => mkPack(SLAB_INSTANCE_FLOATS, [{ floats: 2 * SLAB_INSTANCE_FLOATS, color: [0.2, 0.4, 0.6], lineAlpha: 1, depthAlpha: 0.6 }]);
  assert.ok(pipeAt((r, df) => r.drawSlab(cam, slab(), df, 24, 0.5), 0).includes('line-expand-flat'), 'drawSlab df=0 → line-expand-flat');
  assert.ok(pipeAt((r, df) => r.drawSlab(cam, slab(), df, 24, 0.5), 0.5).includes('line-expand'), 'drawSlab df>0 → line-expand');
});

// ── FLIP F-b (DESIGN-b2 §8 / §7.3 / D2-f): the msaa:1 flat1x machinery. `buildPipelines` DERIVES a single-sample,
//    NO-depth twin of each `flat1x:true` flat-frame pipeline (the F-c flat default; the swapchain-direct target,
//    painter's order, analytic AA carries the edges — B5). The twin is DORMANT in F-b (the default stays MSAA-4 → no
//    golden moves; the oracle can't see a dormant pipeline). So the node net is the ONLY guard: pin the SET (keys ≡
//    the flat1x-flagged descriptors), the count=1, the no-depth, and byte-parity with the parent on every OTHER field.
test('FLIP F-b: buildPipelines derives an msaa:1 NO-depth flat1x twin per flat-frame pipeline, state-identical to its parent', () => {
  const { device, surface, created } = mockGPU();
  createRenderer(device, surface);
  const flatDescs = PIPELINE_DESCRIPTORS.filter((d) => d.cat === 'geom' && d.flat1x);
  assert.equal(flatDescs.length, 25, 'exactly 25 flat-frame pipelines are flagged flat1x (candleFlat/lineExpandFlat/lineExpandArcFlat/column/box/pfGlyph/sceneShape/sceneSeg/sceneShapeEphA/sceneSegEphA/sceneTex/sceneTexExt/sceneMesh/panequad/text + footprint/tubeBack/tubeFront/triList/dots/dotsSized/dots3d/tri + the DP-5 P8 wedge + the §6.4 quadAA) — candleFadingFlat is un-flagged (F-c1: the morph is always MSAA-4)');
  // FLAT1X_KEYS (the FlatKey SOURCE) ≡ the flat1x-flagged descriptors. This is the load-bearing pin the `flat1x as
  // Record<FlatKey>` cast can't give (tsc erases completeness): a FlatKey key added without a descriptor flag (or a
  // flag without the key) fails HERE, so `pipelines.flat1x.<key>` can never be undefined at the flip (F-c would else
  // tsc-pass a setPipeline(undefined) crash). Combined with the per-descriptor twin checks below (built ≡ flagged),
  // the chain FlatKey ≡ FLAT1X_KEYS ≡ flagged ≡ built holds.
  assert.deepEqual(flatDescs.map((d) => d.key).sort(), [...FLAT1X_KEYS].sort(), 'the flat1x-flagged descriptors ≡ FLAT1X_KEYS (the FlatKey source) — no type/flag drift');
  const twins = created.pipelines.filter((p) => p.label.endsWith('-1x'));
  assert.equal(twins.length, 25, 'exactly 25 flat1x twins built — one per flat1x descriptor, no more (a non-flat pipeline must NOT get a twin; + the §6.4 quadAA twin + the TEXT-UNIFY text twin)');
  for (const d of flatDescs) {
    const parent = pipeOf(created, d.gpuLabel ?? d.key);
    const twin = pipeOf(created, `${d.gpuLabel ?? d.key}-1x`);
    assert.ok(twin, `flat1x twin for ${d.key} built`);
    // the twin: single-sample + NO depth (the F-c flat default — painter's order, swapchain-direct)
    assert.equal(twin.desc.multisample.count, 1, `${d.key}-1x is single-sample (msaa:1)`);
    assert.equal(twin.desc.depthStencil, undefined, `${d.key}-1x has NO depth attachment (painter's order — the depth→painter migration)`);
    // byte-parity with the parent on EVERY other field: blend/cull/frontFace/module/buffers/RELIEF — so ONLY the
    // sample-count + depth differ at the flip (a drift here would move a pixel when F-c swaps to the flat1x set).
    assert.deepEqual(twin.desc.fragment.targets[0].blend, parent.desc.fragment.targets[0].blend, `${d.key}-1x blend ≡ parent`);
    assert.equal(twin.desc.primitive.cullMode, parent.desc.primitive.cullMode, `${d.key}-1x cull ≡ parent`);
    assert.equal(twin.desc.primitive.frontFace, parent.desc.primitive.frontFace, `${d.key}-1x frontFace ≡ parent`);
    assert.equal(twin.desc.vertex.module.code, parent.desc.vertex.module.code, `${d.key}-1x binds the SAME module as parent`);
    assert.deepEqual(twin.desc.vertex.buffers, parent.desc.vertex.buffers, `${d.key}-1x binds the same vertex layouts`);
    assert.deepEqual(twin.desc.vertex.constants, parent.desc.vertex.constants, `${d.key}-1x carries the same RELIEF constant (the flat variants stay relief:0)`);
  }
  // the parent MAIN pipelines stay MSAA-4 + depth — F-b keeps the DEFAULT (no golden moves; F-c flips)
  for (const d of flatDescs) {
    const p = pipeOf(created, d.gpuLabel ?? d.key);
    assert.equal(p.desc.multisample.count, 4, `${d.key} (main) stays MSAA-4 at F-b`);
    assert.ok(p.desc.depthStencil, `${d.key} (main) keeps its depth attachment at F-b`);
  }
  // the tilt/relief/morph-only + FX pipelines are NOT flat1x → no twin. candleFadingFlat joins them at F-c1: the morph
  // is ALWAYS MSAA-4 (the carve-out) + drawFading binds it DIRECTLY (never via pick), so its twin would be dead code.
  for (const k of ['candle', 'candleFading', 'candleFadingFlat', 'line-expand', 'columnExtrude', 'boxExtrude', 'particle', 'trail', 'ring', 'doomfire', 'post']) {
    assert.equal(pipeOf(created, `${k}-1x`), undefined, `${k} is tilt/relief/morph/FX-only → NO flat1x twin`);
  }
});

// ── FLIP F-c1 (DESIGN-b2-fc §1-2): the surface 1-sample path goes live via beginFrame's `flatMode = !surface.hasMsaa()`
//    + the `pick` helper. Byte-identical at the eager-MSAA default (hasMsaa ⇒ !flatMode ⇒ `pick` is the identity → the
//    current render); these tests DRIVE the flat path by overriding the mock surface's hasMsaa → false (as F-c2's df
//    policy will at β=0). A flat surface has NO 4× colour/depth (released) → the frame must read NEITHER (colorTexture/
//    depthTexture THROW here to prove it) and target the swapchain DIRECTLY: single-sample, no resolve, no depth. ──
function flatGPU() {
  const g = mockGPU();
  g.surface.hasMsaa = () => false;
  g.surface.colorTexture = () => { throw new Error('a flat frame must NOT read the 4× colour (it is released)'); };
  g.surface.depthTexture = () => { throw new Error('a flat frame must NOT read the depth (it is released)'); };
  return g;
}

test('FLIP F-c1: beginFrame at flatMode (!hasMsaa) → a swapchain-DIRECT single-sample NO-depth attachment', () => {
  const { device, surface, cmds } = flatGPU();
  const r = createRenderer(device, surface);
  r.beginFrame();
  assert.equal(r.isFlatFrame(), true, 'isFlatFrame() is true when !hasMsaa');
  const bp = cmds.find((c) => c.op === 'beginPass');
  const att = bp.desc.colorAttachments[0];
  assert.equal(att.view.v, 's', 'the colour attachment view = the swapchain (currentTexture), NOT the 4× colour');
  assert.equal(att.resolveTarget, undefined, 'NO resolveTarget (single-sample — nothing to resolve)');
  assert.equal(att.loadOp, 'clear', 'still a transparent clear (the 2D SVG shows through)');
  assert.equal(bp.desc.depthStencilAttachment, undefined, "NO depth attachment (painter's order at flat)");
  r.endFrame();
});

test('FLIP F-c1: beginFrame at !flatMode (hasMsaa) keeps the MSAA-4 colour+resolve+depth attachment (byte-identical)', () => {
  const { device, surface, cmds } = mockGPU();   // hasMsaa: () => true (the eager-MSAA default)
  const r = createRenderer(device, surface);
  r.beginFrame();
  assert.equal(r.isFlatFrame(), false, 'isFlatFrame() is false when hasMsaa');
  const bp = cmds.find((c) => c.op === 'beginPass');
  assert.equal(bp.desc.colorAttachments[0].view.v, 'c', 'the 4× MSAA colour');
  assert.equal(bp.desc.colorAttachments[0].resolveTarget.v, 's', 'resolves to the swapchain');
  assert.ok(bp.desc.depthStencilAttachment, 'the depth attachment is present');
  r.endFrame();
});

test('FLIP F-c1: `pick` binds the msaa:1 flat1x twin IFF flatMode — every flat-frame method (9 methods → 10 twins)', () => {
  const { device, surface, cmds } = flatGPU();
  const r = createRenderer(device, surface);
  r.beginFrame();
  r.draw(cam, new Float32Array(INSTANCE_FLOATS), 1, { ...U, depthFactor: 0 });                                       // candle → candleFlat-1x
  r.drawFootprint(cam, mkPack(3, [{ floats: 3, color: [1, 0, 0] }]), 0);                                             // footprint-1x
  r.drawTube(cam, mkPack(TUBE_FLOATS, [{ floats: TUBE_FLOATS, color: [1, 0, 0, 0.3] }]), 0);                          // tubeBack-1x + tubeFront-1x
  r.drawSlab(cam, mkPack(SLAB_INSTANCE_FLOATS, [{ floats: SLAB_INSTANCE_FLOATS, color: [1, 0, 0] }]), 0, 16, 0.5);    // line-expand-flat-1x
  r.drawBox(cam, mkPack(BOX_INSTANCE_FLOATS, [{ floats: BOX_INSTANCE_FLOATS, color: [1, 0, 0] }]), 0);                // box-1x
  r.drawColumn(cam, mkPack(COLUMN_INSTANCE_FLOATS, [{ floats: COLUMN_INSTANCE_FLOATS, color: [1, 0, 0] }]), 0, 0, 3);  // column-1x
  r.drawTriList(cam, mkPack(3, [{ floats: 3, color: [1, 0, 0] }]), 0);                                                 // line-1x
  r.drawTri(cam, mkPack(TRI_FLOATS, [{ floats: TRI_FLOATS, color: [1, 0, 0] }]), 0);                                 // tri-1x
  r.drawDots(cam, mkPack(DOT_FLOATS, [{ floats: DOT_FLOATS, color: [1, 0, 0] }]), 2);                                // dots-1x
  r.endFrame();
  const setP = new Set(cmds.filter((c) => c.op === 'setPipeline').map((c) => c.label));
  for (const k of ['candleFlat-1x', 'footprint-1x', 'tubeBack-1x', 'tubeFront-1x', 'line-expand-flat-1x', 'box-1x', 'column-1x', 'triList-1x', 'tri-1x', 'dots-1x'])
    assert.ok(setP.has(k), `${k} (the msaa:1 flat twin) is bound at flatMode`);
  for (const k of ['candleFlat', 'footprint', 'tubeBack', 'tubeFront', 'line-expand-flat', 'box', 'column', 'triList', 'tri', 'dots'])
    assert.ok(!setP.has(k), `the msaa:4 main ${k} is NOT bound at flatMode`);
});

test('FLIP F-c1: at !flatMode `pick` is the IDENTITY (df=0 binds the msaa:4 candleFlat, NOT the twin) — byte-identical', () => {
  const { device, surface, cmds } = mockGPU();   // hasMsaa: () => true
  const r = createRenderer(device, surface);
  r.beginFrame(); r.draw(cam, new Float32Array(INSTANCE_FLOATS), 1, { ...U, depthFactor: 0 }); r.endFrame();
  const setP = cmds.filter((c) => c.op === 'setPipeline').map((c) => c.label);
  assert.ok(setP.includes('candleFlat'), 'an MSAA frame at df=0 → the main candleFlat (pick identity)');
  assert.ok(!setP.includes('candleFlat-1x'), 'NOT the flat1x twin when hasMsaa');
});

test('FLIP F-c1: drawFading is NOT pick-wrapped — it binds candleFadingFlat DIRECTLY (the morph carve-out; no twin exists)', () => {
  // A transient (morph) frame is ALWAYS MSAA-4 in production (the carve-out forces ensureMsaa at both producer sites);
  // this drives it on a flat mock only to pin that drawFading binds candleFadingFlat DIRECTLY — never a flat1x lookup
  // (there is no candleFadingFlat-1x twin). Type-level FlatKey already forbids `pick(_, 'candleFadingFlat')`; this is
  // the runtime belt-and-suspenders on the un-flag.
  const { device, surface, cmds } = flatGPU();
  const r = createRenderer(device, surface);
  r.beginFrame({ transient: true });
  r.drawFading(cam, new Float32Array(INSTANCE_FLOATS), 1, { ...U, depthFactor: 0 }, 0.5);
  r.endFrame();
  const setP = cmds.filter((c) => c.op === 'setPipeline').map((c) => c.label);
  assert.ok(setP.includes('candleFadingFlat'), 'drawFading binds candleFadingFlat directly');
  assert.ok(!setP.includes('candleFadingFlat-1x'), 'there is NO candleFadingFlat-1x twin (un-flagged at F-c1)');
});

test('FLIP F-c2: the flat candle is a FRONT-ONLY draw — WICK then FRONT (body over wick), 42→12 indices; relief keeps the full prism', () => {
  // FLAT (no depth): draw the WICK quad THEN the FRONT cap quad (body paints OVER the wick — the 2D SVG order); the
  // collapsed back/side/top/bottom faces are dropped. Order matters: WICK first (else a front-then-wick paints a dim
  // wick sliver over the body without depth — §3.3, the INVERSE of drawFading).
  const flat = flatGPU();
  const rf = createRenderer(flat.device, flat.surface);
  rf.beginFrame(); rf.draw(cam, new Float32Array(INSTANCE_FLOATS), 1, { ...U, depthFactor: 0 }); rf.endFrame();
  const fdraws = flat.cmds.filter((c) => c.op === 'drawIndexed').map((d) => [d.count, d.firstIndex]);
  assert.deepEqual(fdraws, [[QUAD_INDICES, WICK_INDEX_OFFSET], [QUAD_INDICES, FRONT_INDEX_OFFSET]], 'flat: WICK (firstIndex 36) THEN FRONT (firstIndex 0), QUAD_INDICES each — 12 idx, body over wick');
  // RELIEF (MSAA, df>0): the full indexed prism, one draw (depth resolves the faces) — byte-identical to pre-F-c2.
  const { device, surface, cmds } = mockGPU();
  const rr = createRenderer(device, surface);
  rr.beginFrame(); rr.draw(cam, new Float32Array(INSTANCE_FLOATS), 1, { ...U, depthFactor: 0.7 }); rr.endFrame();
  const rdraws = cmds.filter((c) => c.op === 'drawIndexed').map((d) => [d.count, d.firstIndex]);
  assert.deepEqual(rdraws, [[INDEX_COUNT, 0]], 'relief: the full prism (INDEX_COUNT idx), a single indexed draw');
});

test('FLIP F-c2: drawTri pushes the AA params @24 — aaEnable=1 + dprScale at flatMode; aaEnable=0 at relief (byte-identical tilt)', () => {
  // The tri analytic edge AA (tri.wgsl) is uniform-gated on the renderer's flatMode (§1 — the SAME signal as the
  // attachment/pick/painter order, never β): flat msaa:1 frames feather the marker edges; msaa:4 frames pass aa=0 —
  // the exact pre-F-c2 fragment path, so the pinned overlays-tilt golden cannot move. dprScale rides params.y off
  // targetSize (device px per CSS px — 800/800 = 1 on the mock) with the B5 0→1 fail-safe in-shader.
  const flat = flatGPU();
  const rf = createRenderer(flat.device, flat.surface);
  rf.beginFrame(); rf.drawTri(cam, mkPack(TRI_FLOATS, [{ floats: 3 * TRI_FLOATS, color: [0.9, 0.5, 0.2, 1] }]), 0, 1, [2, 3, 4, 5]); rf.endFrame();
  const fb = uWrites(flat.writes)[0].data;
  assert.deepEqual(Array.from(fb.slice(16, 20)).map((x) => +x.toFixed(4)), [0.9, 0.5, 0.2, 1], 'tri color rgba @16');
  assert.deepEqual(Array.from(fb.slice(20, 24)), [2, 3, 4, 5], 'tri viewport vec4 @20 (unchanged)');
  assert.deepEqual(Array.from(fb.slice(24, 28)), [1, 1, 0, 0], 'FLAT: params @24 = (aaEnable 1, dprScale 1, 0, 0) — the analytic edge AA is ON');
  // (pre-staging this also pinned the push LENGTH 24→28; the flush write is block-granular now — the appended params themselves are pinned by the @24 slice above, the struct size by check:wgsl)
  const { device, surface, writes } = mockGPU();   // hasMsaa: () => true (relief)
  const rr = createRenderer(device, surface);
  rr.beginFrame(); rr.drawTri(cam, mkPack(TRI_FLOATS, [{ floats: 3 * TRI_FLOATS, color: [0.9, 0.5, 0.2, 1] }]), 0, 1, [2, 3, 4, 5]); rr.endFrame();
  const rb = uWrites(writes)[0].data;
  assert.deepEqual(Array.from(rb.slice(24, 28)), [0, 1, 0, 0], 'RELIEF: params @24 = (aaEnable 0, dprScale, 0, 0) — aa=0 ⇒ the exact legacy shader path (tilt golden byte-identical)');
});

// ── B2 substep-2 FX kernel pins (DESIGN-b2 §6): the table-driven fold moves the FX vertex layouts + module/bgl
//    wiring into KERNELS. Neither the state asserts above (identical across the FX) nor the oracle (draw-frame calls
//    no FX method) catch a type-valid mis-wire, so pin the kernel identity DIRECTLY here — falsifiable in the same
//    substep as the transcription. (The particle/trail/ring UNIFORM-lane pins land in substep 3, before fxInstancedPass.)
test('B2 FX pin: each instanced-FX pipeline binds its OWN kernel module + vertex layouts (particle/trail/ring)', () => {
  const { device, surface, created } = mockGPU();
  createRenderer(device, surface);
  for (const k of ['particle', 'trail', 'ring']) {
    const p = pipeOf(created, k);
    assert.equal(p.desc.vertex.module.code, KERNELS[k].module, `${k} binds the ${k} WGSL module (not a sibling's)`);
    assert.deepEqual(p.desc.vertex.buffers, [...KERNELS[k].buffers], `${k} binds its declared instance vertex layouts (stride/attributes)`);
  }
});

test('B2 FX pin: the no-VB full-screen FX bind their OWN module + bind-group layout (doomfire/backdrop/tunnel/post)', () => {
  const { device, surface, created } = mockGPU();
  createRenderer(device, surface);
  // These four are IDENTICAL in every asserted state field (premult/always/cull:none/MSAA) — only module + bgl
  // differ. Without this pin a mis-wire like {key:'doomfire', kernel:'backdrop'} builds a doomfire-LABELLED pipeline
  // running backdrop's shader+layout: it passes the state asserts and escapes the oracle. module.code catches it.
  const bglLabel = { doomfire: 'doomfire', backdrop: 'backdrop', tunnel: 'tunnel', post: 'doomfire' };   // post REUSES the fire (doomfire-labelled) layout
  for (const k of ['doomfire', 'backdrop', 'tunnel', 'post']) {
    const p = pipeOf(created, k);
    assert.equal(p.desc.vertex.module.code, KERNELS[k].module, `${k} binds the ${k} WGSL module`);
    assert.equal(p.desc.vertex.buffers, undefined, `${k} is a full-screen pass (builds from vertex_index — no vertex buffers)`);
    assert.equal(p.desc.layout.d.bindGroupLayouts[0].d.label, bglLabel[k], `${k} uses its own bind-group layout`);
  }
});

test('B2 D3-e: pipeline-count ceiling (<=80 design ceiling; 77 today = 52 main + 25 flat1x) + NO createRenderPipeline on the draw path', () => {
  const { device, surface, created } = mockGPU();
  const r = createRenderer(device, surface);
  assert.ok(created.pipelines.length <= 80, `pipeline count ${created.pipelines.length} within the <=80 design ceiling`);
  assert.equal(created.pipelines.length, 77, 'exactly 77 pipelines built at buildPipelines time (the 52 MAIN incl. the DP-5 P5/P8/P9/D13 rows, the 4 P3-T3 scene rows, panequad, sceneTexExt, the D14 polar msaa pair, the 2 T6R.c EphA rows, the §6.4 quadAA row and the TEXT-UNIFY text row + the 25 F-b flat1x msaa:1 twins) — ceiling lifted 64→80 at the dp5-catalog × scene-flank merge (union of two sealed campaigns; the same ONE-TIME warm-up batch rationale, D3-e)');
  const builtAtBoot = created.pipelines.length;
  // exercise EACH draw lane — candle (indexed), the SHADOW re-draws (A2a-2: boot-built pipelines like every
  // other), overlay vertexPass (line), template-instanced (column, hitting the columnExtrude switch at df>0),
  // fxInstancedPass (particle) — so a lazy createRenderPipeline in ANY of them trips.
  const candleData = new Float32Array(INSTANCE_FLOATS);
  const colPack = mkPack(COLUMN_INSTANCE_FLOATS, [{ floats: COLUMN_INSTANCE_FLOATS, color: [0.9, 0.5, 0.2], capAlpha: 0.9, wallAlpha: 0.5 }]);
  r.beginFrame();
  r.draw(cam, candleData, 1, U);
  r.drawCandleShadow(cam, candleData, 1, U);
  r.drawTriList(cam, mkPack(3, [{ floats: 9, color: [0.1, 0.6, 0.5] }]), 1);
  r.drawColumnShadow(cam, colPack, 1, 24, 8);
  r.drawColumn(cam, colPack, 1, 24, 8);
  r.drawParticles(cam, new Float32Array(7), 1, { globalAlpha: 1 });
  r.endFrame();
  assert.equal(created.pipelines.length, builtAtBoot, 'no createRenderPipeline between beginFrame and endFrame across the candle/shadow/overlay/template/FX draw lanes');
});

// ── B2 substep-3 PRECONDITION (DESIGN-b2 §6): pin the particle/trail/ring uniform lanes BEFORE fxInstancedPass
//    extracts them. Neither net renders the FX (draw-frame calls no FX method; the oracle runs drawFrame), so a
//    lane swap in the extraction would otherwise be invisible. Pin the full pushed [16..19] block per family — a
//    fixed oracle that must hold byte-for-byte across the refactor. cam is 800×400 → pxScale = 2/cw, 2/ch.
test('B2 FX uniform lanes: particle/trail/ring push the exact [16..19] block (falsifiable before fxInstancedPass)', () => {
  const uAt = (drawFn) => { const m = mockGPU(); const r = createRenderer(m.device, m.surface); r.beginFrame(); drawFn(r); r.endFrame(); return uWrites(m.writes)[0].data; };
  const sx = +(2 / cam.cw).toFixed(4), sy = +(2 / cam.ch).toFixed(4);
  const f4 = (b) => Array.from(b.slice(16, 20)).map((x) => +x.toFixed(4));
  assert.deepEqual(f4(uAt((r) => r.drawParticles(cam, new Float32Array(7), 1, { globalAlpha: 0.7 }))), [sx, sy, 0.7, 0], 'particle: pxScale@16-17 + globalAlpha@18 + 0@19');
  assert.deepEqual(f4(uAt((r) => r.drawTrails(cam, new Float32Array(11), 1, { globalAlpha: 0.7, drawProgress: 0.3 }))), [sx, sy, 0.7, 0.3], 'trail: pxScale@16-17 + globalAlpha@18 + drawProgress@19');
  assert.deepEqual(f4(uAt((r) => r.drawRings(cam, new Float32Array(8), 1, { globalAlpha: 0.7 }))), [0, 0, 0.7, 0], 'ring: 0,0@16-17 + globalAlpha@18 + 0@19');
  // DEFAULTS (no opts) — globalAlpha 1; trail drawProgress 1 (the WGSL draw-on); pin so a default drift is caught too.
  assert.deepEqual(f4(uAt((r) => r.drawParticles(cam, new Float32Array(7), 1, {}))), [sx, sy, 1, 0], 'particle default globalAlpha 1');
  assert.deepEqual(f4(uAt((r) => r.drawTrails(cam, new Float32Array(11), 1, {}))), [sx, sy, 1, 1], 'trail defaults globalAlpha 1 + drawProgress 1');
});

test('drawFireField: uploads the heat grid (bytesPerRow=W) + sets the doomfire pipeline; alpha 0 / 0-dim → no draw', () => {
  const { device, surface, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  const W = 96, H = 54, grid = new Uint8Array(W * H);
  r.beginFrame();
  r.drawFireField(grid, W, H, 0.8);
  r.endFrame();
  const wt = cmds.find((c) => c.op === 'writeTexture');
  assert.ok(wt, 'wrote the fire texture'); assert.equal(wt.bytesPerRow, W, 'R8 bytesPerRow = W'); assert.deepEqual([wt.w, wt.h], [W, H]);
  assert.ok(cmds.some((c) => c.op === 'setPipeline' && c.label === 'doomfire'), 'doomfire pipeline set');
  assert.equal(cmds.filter((c) => c.op === 'draw' && c.count === 6).length, 1, 'one full-screen quad (6 verts)');
  // guards: alpha 0 OR 0-dim → no draw
  cmds.length = 0;
  r.beginFrame(); r.drawFireField(grid, W, H, 0); r.drawFireField(grid, 0, H, 0.8); r.drawFireField(null, W, H, 0.8); r.endFrame();
  assert.equal(cmds.filter((c) => c.op === 'writeTexture').length, 0, 'alpha 0 / 0-dim / null grid → no upload, no draw');
});

test('drawBackdrop: sets the backdrop pipeline (one full-screen quad); alpha 0 → no draw', () => {
  const { device, surface, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  r.beginFrame();
  r.drawBackdrop([0.02, 0.05, 0.12, 1], [0, 0, 0, 0], 0.7);
  r.endFrame();
  assert.ok(cmds.some((c) => c.op === 'setPipeline' && c.label === 'backdrop'), 'backdrop pipeline set');
  assert.equal(cmds.filter((c) => c.op === 'draw' && c.count === 6).length, 1, 'one full-screen quad (6 verts)');
  // guard: alpha 0 → no draw
  cmds.length = 0;
  r.beginFrame(); r.drawBackdrop([1, 1, 1, 1], [0, 0, 0, 0], 0); r.endFrame();
  assert.equal(cmds.filter((c) => c.op === 'setPipeline' && c.label === 'backdrop').length, 0, 'alpha 0 → no backdrop draw');
});

test('drawTunnel (wormhole): sets the tunnel pipeline (one full-screen quad) + packs the params; fade 0 → no draw', () => {
  const { device, surface, cmds, writes } = mockGPU();
  const r = createRenderer(device, surface);
  r.beginFrame();
  r.drawTunnel({ centerX: 0.5, centerY: 0.42, aspect: 2, fade: 0.8, spin: 1.1, scroll: 2.6, K: 0.06, spiral: 0.3, holeR: 0.2, vignette: 0.42, brightness: 1 });
  r.endFrame();
  assert.ok(cmds.some((c) => c.op === 'setPipeline' && c.label === 'tunnel'), 'tunnel pipeline set');
  assert.equal(cmds.filter((c) => c.op === 'draw' && c.count === 6).length, 1, 'one full-screen quad (6 verts)');
  const tu = writes.filter((w) => w.data.length === 12).pop().data;   // the tunnel uniform write (12 floats)
  assert.deepEqual(Array.from(tu).map((x) => +x.toFixed(3)), [0.5, 0.42, 2, 0.8, 1.1, 2.6, 0.06, 0.3, 0.2, 0.42, 1, 0], 'p0(centre,aspect,fade) p1(spin,scroll,K,spiral) p2(holeR,vignette,brightness,_)');
  // guard: fade 0 → no draw (byte-clean handoff)
  cmds.length = 0;
  r.beginFrame(); r.drawTunnel({ centerX: 0.5, centerY: 0.5, aspect: 1, fade: 0, spin: 0, scroll: 0, K: 0.06, spiral: 0, holeR: 2, vignette: 0, brightness: 1 }); r.endFrame();
  assert.equal(cmds.filter((c) => c.op === 'setPipeline' && c.label === 'tunnel').length, 0, 'fade 0 → no tunnel draw');
});

// intro-FX instanced layers — each reads its OWN cached base vertex stream DIRECTLY (streams.particle/.trail/.ring,
// not activeStreams). If the eager base-stream build ever regressed, `streams.X` would be undefined and `s.write(...)`
// would throw HERE — this is the node net (previously only the browser intro specs exercised these).
test('drawParticles / drawTrails / drawRings: each writes its OWN base instance stream, sets its pipeline, issues one instanced draw(6 × count); count 0 → no draw', () => {
  const FX = [
    { fn: 'drawParticles', pipeline: 'particle', stream: 'particle-inst', quad: 'particle-quad', floats: 7 },
    { fn: 'drawTrails', pipeline: 'trail', stream: 'trail-inst', quad: 'trail-quad', floats: 11 },
    { fn: 'drawRings', pipeline: 'ring', stream: 'ring-inst', quad: 'particle-quad', floats: 8 },
  ];
  for (const fx of FX) {
    const { device, surface, cmds, writes } = mockGPU();
    const r = createRenderer(device, surface);
    const count = 4, data = new Float32Array(count * fx.floats);
    r.beginFrame();
    r[fx.fn](cam, data, count, { globalAlpha: 0.8 });   // a regressed base-stream build → streams[x] undefined → s.write throws here
    r.endFrame();
    assert.ok(cmds.some((c) => c.op === 'setPipeline' && c.label === fx.pipeline), `${fx.fn}: ${fx.pipeline} pipeline set`);
    const vb1 = cmds.filter((c) => c.op === 'setVB' && c.slot === 1);   // slot 1 = the per-instance stream (slot 0 = the shared unit-quad template)
    assert.equal(vb1.length, 1, `${fx.fn}: one instance VB bound`);
    assert.equal(vb1[0].buf.label, fx.stream, `${fx.fn}: bound its OWN base stream (${fx.stream}), offset 0`);
    assert.equal(vb1[0].offset, 0, `${fx.fn}: cached stream (offset 0), not the arena`);
    // slot 0 = the shared unit-quad template — pin the RIGHT quad (particle/ring reuse particle-quad, trail its own
    // trail-quad). The FX are oracle-blind (draw-frame issues none), so a quad swap escapes every other net.
    const vb0 = cmds.filter((c) => c.op === 'setVB' && c.slot === 0);
    assert.equal(vb0.length, 1, `${fx.fn}: one template VB bound (slot 0)`);
    assert.equal(vb0[0].buf.label, fx.quad, `${fx.fn}: bound the ${fx.quad} template (a quad swap is caught)`);
    const sw = writes.filter((w) => w.buf.label === fx.stream);
    assert.equal(sw.length, 1, `${fx.fn}: wrote its instance stream once (the base build exists)`);
    assert.equal(sw[0].data.length, count * fx.floats, `${fx.fn}: wrote count×${fx.floats} floats (a wrong per-instance stride is caught)`);
    const draws = cmds.filter((c) => c.op === 'draw');
    assert.equal(draws.length, 1, `${fx.fn}: exactly one draw`);
    assert.deepEqual([draws[0].count, draws[0].inst], [6, count], `${fx.fn}: instanced draw(6 template verts × ${count} instances)`);
    // guard: count 0 → no stream write, no draw
    cmds.length = 0; writes.length = 0;
    r.beginFrame(); r[fx.fn](cam, new Float32Array(0), 0, {}); r.endFrame();
    assert.equal(cmds.filter((c) => c.op === 'draw').length, 0, `${fx.fn}: count 0 → no draw`);
    assert.equal(writes.filter((w) => w.buf.label === fx.stream).length, 0, `${fx.fn}: count 0 → no stream write`);
    r.dispose();
  }
});

test('draw: clears via beginFrame loadOp, binds static+instance VBs + index, drawIndexed(INDEX_COUNT,count)', () => {
  const { device, surface, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  r.beginFrame();
  const begin = cmds.find((c) => c.op === 'beginPass');
  assert.equal(begin.desc.colorAttachments[0].loadOp, 'clear', 'transparent clear');
  assert.deepEqual(begin.desc.colorAttachments[0].clearValue, { r: 0, g: 0, b: 0, a: 0 });
  assert.equal(begin.desc.depthStencilAttachment.depthClearValue, 1.0);
  assert.ok(begin.desc.colorAttachments[0].resolveTarget, 'MSAA resolves to the swap-chain texture');
  r.draw(cam, new Float32Array(5 * INSTANCE_FLOATS), 5, U);
  r.endFrame();
  assert.ok(cmds.some((c) => c.op === 'setPipeline' && c.label === 'candle'));
  assert.equal(cmds.filter((c) => c.op === 'setVB').length, 2, 'static slot 0 + instance slot 1');
  assert.ok(cmds.some((c) => c.op === 'setIB' && c.fmt === 'uint16'));
  const di = cmds.find((c) => c.op === 'drawIndexed');
  assert.deepEqual([di.count, di.inst, di.firstIndex], [INDEX_COUNT, 5, 0]);
  assert.ok(cmds.some((c) => c.op === 'submit'), 'endFrame submits');
});

test('draw with count 0 still clears (beginFrame) but issues NO draw', () => {
  const { device, surface, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  r.beginFrame(); r.draw(cam, new Float32Array(0), 0, U); r.endFrame();
  assert.ok(cmds.some((c) => c.op === 'beginPass'));
  assert.equal(cmds.filter((c) => c.op === 'drawIndexed').length, 0, 'no draw for an empty window');
});

// S5 caching — the candle path's dirty-flag (mirrors the overlay pack.dirty reuse): a camera-only redraw
// (tilt/pan/zoom/autoscale) passes upload:'skip' and binds the cached candle stream WITHOUT re-uploading; the
// drawIndexed STILL issues (the reused buffer renders). Default / 'full' = a full write (renderFull, live tick).
test('draw upload directive: default/"full" writes the candle stream, "skip" reuses it (no re-upload)', () => {
  const { device, surface, cmds, writes } = mockGPU();
  const r = createRenderer(device, surface);
  const candleUploads = () => writes.filter((w) => w.buf.label === 'candle-inst').length;
  const data = new Float32Array(5 * INSTANCE_FLOATS);
  r.beginFrame(); r.draw(cam, data, 5, U); r.endFrame();                              // default = full
  assert.equal(candleUploads(), 1, 'a default draw uploads the candle instance stream');
  cmds.length = 0;
  r.beginFrame(); r.draw(cam, data, 5, { ...U, upload: 'skip' }); r.endFrame();        // camera-only reuse
  assert.equal(candleUploads(), 1, 'upload:"skip" binds the cached candle buffer — ZERO re-upload (item #6 for the candle)');
  assert.equal(cmds.filter((c) => c.op === 'drawIndexed').length, 1, 'the "skip" frame STILL issues the candle draw (reused buffer renders)');
  const skipVB1 = cmds.filter((c) => c.op === 'setVB' && c.slot === 1);
  assert.ok(skipVB1.length === 1 && skipVB1[0].buf.label === 'candle-inst', '"skip" binds the CACHED candle stream at slot 1 (not the empty arena) — the reused buffer is what draws');
  r.beginFrame(); r.draw(cam, data, 5, { ...U, upload: 'full' }); r.endFrame();        // live tick / fresh pack
  assert.equal(candleUploads(), 2, 'upload:"full" re-uploads the candle stream');
});

// S5c-2 — a live tick rewrites ONLY the forming (last) instance; the partial upload directive { first, len }
// re-streams just those floats to the SAME byte offset (first·4), not the whole window — O(1), not O(visible bars).
test('draw upload directive: a partial { first, len } sub-range writeBuffer streams ONLY the last instance (live tick O(1))', () => {
  const { device, surface, writes } = mockGPU();
  const r = createRenderer(device, surface);
  const data = new Float32Array(5 * INSTANCE_FLOATS);
  for (let i = 0; i < data.length; i++) data[i] = i;                                    // distinctive bytes
  r.beginFrame(); r.draw(cam, data, 5, U); r.endFrame();                                // full write sizes + fills the buffer
  const first = 4 * INSTANCE_FLOATS;                                                     // the last (5th) instance
  for (let i = first; i < data.length; i++) data[i] = 1000 + i;                          // a live tick mutates the forming bar in place
  writes.length = 0;
  r.beginFrame(); r.draw(cam, data, 5, { ...U, upload: { first, len: INSTANCE_FLOATS } }); r.endFrame();
  const cw = writes.filter((w) => w.buf.label === 'candle-inst');
  assert.equal(cw.length, 1, 'one partial writeBuffer to the candle stream (no full re-upload)');
  assert.equal(cw[0].offset, first * 4, 'partial byte offset = first·4 (the last instance, NOT byte 0)');
  assert.equal(cw[0].data.length, INSTANCE_FLOATS, 'uploads ONLY INSTANCE_FLOATS floats (O(1), not the whole window)');
  assert.equal(cw[0].data[0], 1000 + first, 'the partial carries the MUTATED forming-bar bytes');
});

test('drawFading: candleFading pipeline, TWO drawIndexed at the ELEMENT firstIndex (FRONT then WICK, NOT doubled)', () => {
  const { device, surface, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  r.beginFrame({ transient: true });
  r.drawFading(cam, new Float32Array(3 * INSTANCE_FLOATS), 3, U, 0.4);
  r.endFrame();
  assert.ok(cmds.some((c) => c.op === 'setPipeline' && c.label === 'candleFading'));
  const dis = cmds.filter((c) => c.op === 'drawIndexed');
  assert.equal(dis.length, 2, 'front face + wick only (single coverage)');
  assert.deepEqual([dis[0].count, dis[0].firstIndex], [QUAD_INDICES, FRONT_INDEX_OFFSET], 'FRONT quad at element offset (not ×2)');
  assert.deepEqual([dis[1].count, dis[1].firstIndex], [QUAD_INDICES, WICK_INDEX_OFFSET], 'WICK quad at element offset (not ×2)');
});

test('drawFading: alpha 0 or count 0 → no draw', () => {
  const { device, surface, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  r.beginFrame({ transient: true });
  r.drawFading(cam, new Float32Array(INSTANCE_FLOATS), 1, U, 0);
  r.drawFading(cam, new Float32Array(0), 0, U, 0.5);
  r.endFrame();
  assert.equal(cmds.filter((c) => c.op === 'drawIndexed').length, 0);
});

test('drawTriList: per-range draw at {first,count} with DISTINCT dynamic uniform offsets; dirty→upload once, reuse→skip', () => {
  const { device, surface, cmds, writes } = mockGPU();
  const r = createRenderer(device, surface);
  const pack = mkPack(3, [{ floats: 18, color: [0.2, 0.4, 0.6, 1] }, { floats: 9, color: [1, 0, 0] }]);   // 6 + 3 verts
  r.beginFrame(); r.draw(cam, new Float32Array(0), 0, U); r.drawTriList(cam, pack, 0.7); r.endFrame();
  const draws = cmds.filter((c) => c.op === 'draw');
  assert.equal(draws.length, 2, 'one draw per range');
  assert.deepEqual([draws[0].count, draws[0].first], [6, 0]);
  assert.deepEqual([draws[1].count, draws[1].first], [3, 6], 'cumulative first (NOT 0)');
  const offs = cmds.filter((c) => c.op === 'setBG').map((c) => c.dyn[0]);
  assert.equal(new Set(offs).size, offs.length, 'every draw/range gets a DISTINCT dynamic offset (no uniform alias)');
  // geometry uploaded once (dirty), then a tilt-reuse skips it
  const lineUploads = () => writes.filter((w) => w.buf.label === 'tri-list').length;
  const after1 = lineUploads();
  assert.equal(pack.dirty, false, 'dirty cleared after upload');
  r.beginFrame(); r.draw(cam, new Float32Array(0), 0, U); r.drawTriList(cam, pack, 0.4); r.endFrame();
  assert.equal(lineUploads(), after1, 'tilt-only reuse: NO re-upload of the line geometry (item #6)');
});

test('drawSlab (line-expand): one INSTANCED draw per batch — 18-vert template × instanceCount, firstInstance = cumulative', () => {
  const { device, surface, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  // two batches (2 then 3 segments) → batch 1 must draw from firstInstance 2, NOT 0 (the headline instanced-draw mechanic)
  const pack = mkPack(SLAB_INSTANCE_FLOATS, [
    { floats: 2 * SLAB_INSTANCE_FLOATS, color: [0.2, 0.4, 0.6], lineAlpha: 1, depthAlpha: 0.6 },
    { floats: 3 * SLAB_INSTANCE_FLOATS, color: [0.3, 0.5, 0.7], lineAlpha: 1, depthAlpha: 0.6 },
  ]);
  r.beginFrame(); r.draw(cam, new Float32Array(0), 0, U); r.drawSlab(cam, pack, 0.5, 24, 0.5); r.endFrame();
  const draws = cmds.filter((c) => c.op === 'draw' && c.count === 18);   // the 18-vertex cap+walls template
  assert.equal(draws.length, 2, 'one instanced draw per batch');
  assert.deepEqual([draws[0].inst, draws[0].first, draws[0].firstInst], [2, 0, 0], 'batch 0: 2 instances, firstVertex 0, firstInstance 0');
  assert.deepEqual([draws[1].inst, draws[1].first, draws[1].firstInst], [3, 0, 2], 'batch 1: 3 instances from firstInstance 2 (cumulative — NOT 0)');
  // the static template is bound at slot 0, the per-segment instance stream at slot 1
  const vbs = cmds.filter((c) => c.op === 'setVB');
  assert.ok(vbs.some((c) => c.slot === 0) && vbs.some((c) => c.slot === 1), 'binds the static template (slot 0) + the instance stream (slot 1)');
});

test('drawColumn (P2): one INSTANCED draw per batch — 30-vert box template × instanceCount, firstInstance = cumulative', () => {
  const { device, surface, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  // two batches (2 then 3 columns) → batch 1 draws from firstInstance 2 (the instanced-draw mechanic, like the slab)
  const pack = mkPack(COLUMN_INSTANCE_FLOATS, [
    { floats: 2 * COLUMN_INSTANCE_FLOATS, color: [0.2, 0.4, 0.6], capAlpha: 1, wallAlpha: 0.3 },
    { floats: 3 * COLUMN_INSTANCE_FLOATS, color: [0.3, 0.5, 0.7], capAlpha: 1, wallAlpha: 0.3 },
  ]);
  r.beginFrame(); r.draw(cam, new Float32Array(0), 0, U); r.drawColumn(cam, pack, 0, 0, 3, 1, null, true); r.endFrame();   // flat (df=0, depth=0) → the `column` pipeline
  const draws = cmds.filter((c) => c.op === 'draw' && c.count === COLUMN_VERT_COUNT);   // the 30-vertex front-cap + 4-walls box template
  assert.equal(COLUMN_VERT_COUNT, 30, '30-vert template (5 faces × 2 tris × 3)');
  assert.equal(draws.length, 2, 'one instanced draw per batch');
  assert.deepEqual([draws[0].inst, draws[0].first, draws[0].firstInst], [2, 0, 0], 'batch 0: 2 instances, firstVertex 0, firstInstance 0');
  assert.deepEqual([draws[1].inst, draws[1].first, draws[1].firstInst], [3, 0, 2], 'batch 1: 3 instances from firstInstance 2 (cumulative — NOT 0)');
  const vbs = cmds.filter((c) => c.op === 'setVB');
  assert.ok(vbs.some((c) => c.slot === 0) && vbs.some((c) => c.slot === 1), 'binds the static box template (slot 0) + the column instance stream (slot 1)');
  assert.ok(cmds.some((c) => c.op === 'setPipeline' && c.label === 'column'), 'the flat column pipeline is set');
});

test('drawColumn (P2): the cull-switch — flat/ribbon → column (cull:none); an EXTRUDING column (depth>0 && β>0) → columnExtrude', () => {
  const mk = () => mkPack(COLUMN_INSTANCE_FLOATS, [{ floats: 2 * COLUMN_INSTANCE_FLOATS, color: [0.2, 0.4, 0.6], capAlpha: 1, wallAlpha: 0.3 }]);
  const pipeFor = (df, depth) => {
    const { device, surface, cmds } = mockGPU();
    const r = createRenderer(device, surface);
    r.beginFrame(); r.draw(cam, new Float32Array(0), 0, U); r.drawColumn(cam, mk(), df, depth, 3, 1, null, true); r.endFrame();
    return cmds.filter((c) => c.op === 'setPipeline').map((c) => c.label).find((l) => l === 'column' || l === 'columnExtrude');
  };
  assert.equal(pipeFor(0, 16), 'column', 'β=0 (df=0), depth>0 (a histogram at flat): cull:none — the flat cap rasterizes (cull:front would KILL it, the binbox failure)');
  assert.equal(pipeFor(0.5, 0), 'column', 'depth=0 (the tilting-flat ribbon at β>0): cull:none — a flat card, no walls to over-blend');
  assert.equal(pipeFor(0, 0), 'column', 'fully flat: cull:none');
  assert.equal(pipeFor(0.5, 16), 'columnExtrude', 'β>0 (df>0) AND depth>0 (the EXTRUDING histogram): cull:back — single coverage of the convex 3D box (no far-wall over-blend on a translucent cap)');
});

test('drawColumn (P2) uniform block: p0(depthFactor@16, depth@17, halfW@18, aaEnable@19), color@20, a(capAlpha@24, wallAlpha@25), vp@28..31', () => {
  const { device, surface, writes } = mockGPU();
  const r = createRenderer(device, surface);
  const VP = [2, 10, 3, 20];   // sxX, txX, syY, tyY (a distinctive non-identity affine)
  const pack = mkPack(COLUMN_INSTANCE_FLOATS, [{ floats: 2 * COLUMN_INSTANCE_FLOATS, color: [0.2, 0.4, 0.6], capAlpha: 0.8, wallAlpha: 0.3 }]);
  r.beginFrame(); r.draw(cam, new Float32Array(0), 0, U); r.drawColumn(cam, pack, 0.5, 16, 3, 1, VP, true); r.endFrame();
  const uw = uWrites(writes); const b = uw[uw.length - 1].data;   // the column batch (candle count=0 wrote nothing)
  assert.deepEqual(Array.from(b.slice(0, 16)), cam.matrix(), 'matrix @0..15');
  assert.deepEqual(Array.from(b.slice(16, 20)).map((x) => +x.toFixed(4)), [0.5, 16, 3, 1], 'p0 = depthFactor, depth, halfW, aaEnable(1)');
  assert.deepEqual(Array.from(b.slice(20, 23)).map((x) => +x.toFixed(4)), [0.2, 0.4, 0.6], 'color rgb @20');
  assert.equal(+b[24].toFixed(4), 0.8, 'a.x = capAlpha @24');
  assert.equal(+b[25].toFixed(4), 0.3, 'a.y = wallAlpha @25');
  assert.deepEqual(Array.from(b.slice(28, 32)).map((x) => +x.toFixed(4)), VP, 'vp @28..31 (sxX, txX, syY, tyY) — the DATA→px affine');
});

test('drawColumn (P2): aaEnable is per-draw (block[19]) — OFF → 0 (the abutting ribbon/dense columns keep their hard seam)', () => {
  const { device, surface, writes } = mockGPU();
  const r = createRenderer(device, surface);
  const pack = mkPack(COLUMN_INSTANCE_FLOATS, [{ floats: 2 * COLUMN_INSTANCE_FLOATS, color: [0.2, 0.4, 0.6], capAlpha: 1, wallAlpha: 0.3 }]);
  r.beginFrame(); r.draw(cam, new Float32Array(0), 0, U); r.drawColumn(cam, pack, 0.5, 16, 3, 1, null, false); r.endFrame();   // aa=false
  const uw = uWrites(writes); const b = uw[uw.length - 1].data;
  assert.equal(b[19], 0, 'aaEnable=false → block[19]=0 (no widen, no feather; the ribbon/dense-LOD columns abut without seam-bleed)');
});

// ── ITEM C — drawMainRibbonArc: the arc-length draw (reveal + dash) over the lineExpandArc pair ──
test('drawMainRibbonArc (item C) uniform block: the drawMainRibbon 36-float layout + d @36..39 (mode, revealArcPx, periodPx, duty)', () => {
  const { device, surface, writes } = mockGPU();
  const r = createRenderer(device, surface);
  const VP = [2, 10, 3, 20];
  const seg = new Float32Array(2 * 6);          // 2 segment instances
  const arc = new Float32Array(2 * 4);          // their pen-order arc prefix sums
  r.beginFrame();
  r.drawMainRibbonArc(cam, seg, arc, 2, { viewport: VP, halfW: 1.5, color: [0.1, 0.6, 0.5], lineAlpha: 0.9, depthFactor: 0, lineDepth: 24, reveal: 123.5, dash: { periodPx: 8, duty: 0.25 } });
  r.endFrame();
  const uw = uWrites(writes); const b = uw[uw.length - 1].data;
  assert.deepEqual(Array.from(b.slice(16, 19)).map((x) => +x.toFixed(4)), [0, 24, 1.5], 'p0 = depthFactor, lineDepth, halfW (the drawMainRibbon layout verbatim)');
  assert.deepEqual(Array.from(b.slice(24, 27)).map((x) => +x.toFixed(4)), [0.1, 0.6, 0.5], 'color rgb @24');
  assert.equal(+b[28].toFixed(4), 0.9, 'a.x = lineAlpha @28');
  assert.equal(b[30], 1, 'a.z = cap-edge AA ON (a stroke)');
  assert.deepEqual(Array.from(b.slice(32, 36)).map((x) => +x.toFixed(4)), VP, 'vp @32..35');
  assert.deepEqual(Array.from(b.slice(36, 40)).map((x) => +x.toFixed(4)), [3, 123.5, 8, 0.25], 'd @36..39 = (mode 1|2=3, revealArcPx, dashPeriodPx, dashDuty)');
  assert.equal(uw[uw.length - 1].data.length >= 40 ? 40 : 36, 40, 'the arc draw pushes 40 floats (the d vec4 rides the block)');
});

test('drawMainRibbonArc: mode bits — reveal-only → 1, dash-only → 2, neither → 0 (the inert base path); duty defaults 0.5', () => {
  const one = (u) => {
    const { device, surface, writes } = mockGPU();
    const r = createRenderer(device, surface);
    r.beginFrame(); r.drawMainRibbonArc(cam, new Float32Array(6), new Float32Array(4), 1, { depthFactor: 0, ...u }); r.endFrame();
    const uw = uWrites(writes); return uw[uw.length - 1].data;
  };
  assert.deepEqual(Array.from(one({ reveal: 50 }).slice(36, 40)), [1, 50, 0, 0], 'reveal-only: mode 1');
  assert.deepEqual(Array.from(one({ dash: { periodPx: 12 } }).slice(36, 40)), [2, 0, 12, 0.5], 'dash-only: mode 2, duty defaults 0.5');
  assert.deepEqual(Array.from(one({}).slice(36, 40)), [0, 0, 0, 0], 'neither: mode 0 — the shader takes the exact base path');
});

test('drawMainRibbonArc: binds the arc pipeline pair by depthFactor and THREE vertex buffers (template + segments + arcs)', () => {
  const pipeFor = (df) => {
    const { device, surface, cmds } = mockGPU();
    const r = createRenderer(device, surface);
    r.beginFrame(); r.drawMainRibbonArc(cam, new Float32Array(6), new Float32Array(4), 1, { depthFactor: df }); r.endFrame();
    return { pipe: cmds.filter((c) => c.op === 'setPipeline').map((c) => c.label).find((l) => l.startsWith('line-expand-arc')), slots: cmds.filter((c) => c.op === 'setVB').map((c) => c.slot) };
  };
  const flat = pipeFor(0);
  assert.equal(flat.pipe, 'line-expand-arc-flat', 'df=0 → the flat arc pipeline (RELIEF=0)');
  assert.deepEqual([...new Set(flat.slots)].sort(), [0, 1, 2], 'three vertex buffers: the 18-vert template, the 6-float segments, the 4-float arcs');
  assert.equal(pipeFor(0.6).pipe, 'line-expand-arc', 'df>0 → the relief arc pipeline');
});

test('drawTube: ALWAYS two-pass per range — tubeBack then tubeFront, sharing one uniform block', () => {
  const { device, surface, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  const pack = mkPack(TUBE_FLOATS, [{ floats: 6 * TUBE_FLOATS, color: [0.3, 0.8, 0.9, 0.07], glassBase: 0.17, rim: 0.22 }]);
  r.beginFrame(); r.draw(cam, new Float32Array(0), 0, U); r.drawTube(cam, pack, 0.6); r.endFrame();
  const seq = cmds.filter((c) => c.op === 'setPipeline').map((c) => c.label);
  assert.ok(seq.includes('tubeBack') && seq.includes('tubeFront'), 'both passes');
  assert.ok(seq.indexOf('tubeBack') < seq.indexOf('tubeFront'), 'back faces FIRST');
  assert.equal(cmds.filter((c) => c.op === 'draw').length, 2, 'two draws (back + front) for one range');
});

test('A2a-1 sort: multi-range tubes draw BACK-TO-FRONT — bottom-first under pitch, right-first under yaw, w-descending', () => {
  {   // pitch: β>0 ⇒ larger screen-y = farther (ground-truthed against the REAL camera below)
    const { device, surface, cmds } = mockGPU();
    const r = createRenderer(device, surface);
    const rcam = makeCamera({ ...RCAM_GEOM, betaDeg: 42, yawDeg: 0 });
    const pack = tubePackAt([[400, 100], [400, 300], [400, 200]]);   // top, bottom, middle in buffer order
    r.beginFrame(); r.drawTube(rcam, pack, 0.6); r.endFrame();
    assert.deepEqual(tubeDrawOrder(cmds), [1, 2, 0], 'bottom (farthest) → middle → top (nearest)');
    const ws = [1, 2, 0].map((i) => rcam.project(pack.sortCenters[i * 2], pack.sortCenters[i * 2 + 1], 0).w);
    assert.ok(ws[0] > ws[1] && ws[1] > ws[2], 'drawn order is DESCENDING projected w (back-to-front)');
    const seq = cmds.filter((c) => c.op === 'setPipeline' && (c.label === 'tubeBack' || c.label === 'tubeFront')).map((c) => c.label);
    assert.deepEqual(seq, ['tubeBack', 'tubeFront', 'tubeBack', 'tubeFront', 'tubeBack', 'tubeFront'], 'the back/front pair stays ADJACENT per range under permutation');
  }
  {   // yaw-only (a real df>0 state: df = hypot of both axes): right = farther
    const { device, surface, cmds } = mockGPU();
    const r = createRenderer(device, surface);
    const rcam = makeCamera({ ...RCAM_GEOM, betaDeg: 0, yawDeg: 30 });
    const pack = tubePackAt([[100, 200], [700, 200]]);   // left, right
    r.beginFrame(); r.drawTube(rcam, pack, 0.6); r.endFrame();
    assert.deepEqual(tubeDrawOrder(cmds), [1, 0], 'right (farther under yaw) draws first');
  }
});

test('A2a-1 sort: a DATA-space pack through a production-type vp (syY<0) orders by the PIXEL truth', () => {
  const { device, surface, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  const rcam = makeCamera({ ...RCAM_GEOM, betaDeg: 42, yawDeg: 0 });
  const vp = [4, 100, -3, 350];                       // data→px: y = −3·v + 350 (syY<0 — larger VALUE = higher on screen)
  const pack = tubePackAt([[20, 10], [20, 60]]);      // values 10 (py 320, screen bottom = FARTHER at β>0) and 60 (py 170)
  const wLo = rcam.project(4 * 20 + 100, -3 * 10 + 350, 0).w, wHi = rcam.project(4 * 20 + 100, -3 * 60 + 350, 0).w;
  assert.ok(wLo > wHi, 'pixel truth: the low-value band maps to the screen bottom = farther');
  const rawLo = rcam.project(20, 10, 0).w, rawHi = rcam.project(20, 60, 0).w;
  assert.ok(rawLo < rawHi, 'the RAW data-space key INVERTS the order — the §1.3 trap this fixture falsifies (a dropped vp map turns this test red)');
  r.beginFrame(); r.drawTube(rcam, pack, 0.6, 1, vp); r.endFrame();
  assert.deepEqual(tubeDrawOrder(cmds), [0, 1], 'vp-mapped key: the low-value (screen-bottom) band draws FIRST');
});

test('A2a-1 sort: df=0 keeps buffer order (the skip) and equal keys keep buffer order (stable ties)', () => {
  {
    const { device, surface, cmds } = mockGPU();
    const r = createRenderer(device, surface);
    const rcam = makeCamera({ ...RCAM_GEOM, betaDeg: 42, yawDeg: 0 });
    r.beginFrame(); r.drawTube(rcam, tubePackAt([[400, 100], [400, 300], [400, 200]]), 0); r.endFrame();
    assert.deepEqual(tubeDrawOrder(cmds), [0, 1, 2], 'df=0 never sorts — buffer order bit-exact');
  }
  {
    const { device, surface, cmds } = mockGPU();
    const r = createRenderer(device, surface);
    const rcam = makeCamera({ ...RCAM_GEOM, betaDeg: 42, yawDeg: 0 });
    r.beginFrame(); r.drawTube(rcam, tubePackAt([[400, 200], [400, 200], [400, 200]]), 0.6); r.endFrame();
    assert.deepEqual(tubeDrawOrder(cmds), [0, 1, 2], 'equal keys: the stable tie-break preserves buffer order');
  }
});

test('A2a-1 §1.4 CONTRACT: a single-range pack at df>0 through a PROJECT-LESS camera neither throws nor reorders', () => {
  const { device, surface, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  const pack = mkPack(TUBE_FLOATS, [{ floats: 6 * TUBE_FLOATS, color: [0.3, 0.8, 0.9, 0.07], glassBase: 0.17, rim: 0.22 }]);
  assert.equal(typeof cam.project, 'undefined', 'the shared mock cam has NO .project — the very contract this pin exists for');
  r.beginFrame();
  assert.doesNotThrow(() => r.drawTube(cam, pack, 0.6), 'ranges.length ≤ 1 skips the key path ENTIRELY (no cam.project call)');
  r.endFrame();
  const dr = cmds.filter((c) => c.op === 'draw');
  assert.equal(dr.length, 2, 'the two-pass single range draws untouched');
  assert.ok(dr.every((d) => d.first === 0));
});

test('A2a-1 centroids: mean of ring centres — refreshed on dirty EVEN at df=0 (the flat-upload staleness trap), cached otherwise', () => {
  const { device, surface } = mockGPU();
  const r = createRenderer(device, surface);
  const rcam = makeCamera({ ...RCAM_GEOM, betaDeg: 42, yawDeg: 0 });
  const pack = tubePackAt([[10, 40], [30, 80]]);
  // adversarial F1 (+ seal round-1): range 0 gets an ASYMMETRIC vertex triple — (5,35),(11,41),(14,44)
  // MEANS to (10,40) and NO single vertex equals it (a symmetric spread left the middle vertex ≡ mean),
  // so ANY single-vertex mutation of the mean is caught — first, middle, last — plus missing-division.
  pack.buf[0] = 5; pack.buf[1] = 35;
  pack.buf[6] = 11; pack.buf[7] = 41;
  pack.buf[12] = 14; pack.buf[13] = 44;
  r.beginFrame(); r.drawTube(rcam, pack, 0.6); r.endFrame();
  assert.deepEqual(Array.from(pack.sortCenters), [10, 40, 30, 80], 'centroid = the MEAN of each range\'s a_center floats (≠ any single vertex of range 0)');
  pack.buf[0] = 999;   // mutate WITHOUT dirty → the cache must hold (no per-frame recompute — §1.6)
  r.beginFrame(); r.drawTube(rcam, pack, 0.6); r.endFrame();
  assert.equal(pack.sortCenters[0], 10, 'a clean pack keeps its cached centroids');
  for (const o of [0, 6, 12]) pack.buf[o] = 500;   // a real data change lands with dirty:true…
  pack.dirty = true;
  r.beginFrame(); r.drawTube(rcam, pack, 0); r.endFrame();   // …consumed by a FLAT frame (df=0: the upload happens, the sort skips)
  assert.equal(pack.dirty, false, 'the flat frame consumed the upload flag');
  assert.equal(pack.sortCenters[0], 500, 'centroids refresh on the SAME dirty lifecycle — NOT df-gated (else the first tilt frame sorts on STALE centroids)');
});

test('UNIFORM BLOCK layout matches the WGSL struct field map (the cross-check from the shader review)', () => {
  const { device, surface, writes } = mockGPU();
  const r = createRenderer(device, surface);
  // candle block: matrix[0..15], upColor[16..18], downColor[20..22], params(sinBeta@24, depthFactor@25, alpha@26, emissive@27), fold(hingeX@28, pleatW@29, enable@30), plasma(amount@32, hueStep@33, phase@34)
  r.beginFrame(); r.draw(cam, new Float32Array(2 * INSTANCE_FLOATS), 2, U); r.endFrame();
  const cb = uWrites(writes)[0].data;
  assert.deepEqual(Array.from(cb.slice(0, 16)), cam.matrix(), 'matrix at floats 0..15 (column-major, as WGSL mat4x4)');
  assert.deepEqual(Array.from(cb.slice(16, 19)).map((x) => +x.toFixed(4)), [0.1, 0.6, 0.5], 'upColor @16');
  assert.deepEqual(Array.from(cb.slice(20, 23)).map((x) => +x.toFixed(4)), [0.9, 0.3, 0.3], 'downColor @20');
  assert.equal(+cb[24].toFixed(4), 0.5, 'params.x = sinBeta @24');
  assert.equal(+cb[25].toFixed(4), 0.7, 'params.y = depthFactor @25');
  assert.equal(cb[26], 1, 'params.z = alpha (opaque main draw) @26');
  assert.deepEqual(Array.from(cb.slice(28, 32)), [0, 0, 0, 0], 'fold vec4 @28 = 0 with no fold opts → the WGSL hinge no-ops (mode3d byte-identical)');
  assert.deepEqual(Array.from(cb.slice(32, 36)), [0, 0, 0, 0], 'plasma vec4 @32 = 0 with no plasma opts → the WGSL hue rotate no-ops (mode3d byte-identical)');
  assert.deepEqual(Array.from(cb.slice(36, 40)), [1, 0, 1, 0], 'viewport vec4 @36 = identity (1,0,1,0) with no viewport opts → the WGSL maps data ≡ pixel (byte-identical)');
  assert.deepEqual(Array.from(cb.slice(40, 44)), [0, 0, 0, 0], 'width vec4 @40 = 0 with no width opts → widthMode 0 ⇒ a_halfW used as the px half-width (byte-identical)');
  // ACTIVE width path: viewport + bodyFrac + widthMode reach block[36..41] (the default-off lanes above don't prove the wiring —
  // a block[40]/[41] swap, or bodyFrac/widthMode dropped, would pass the assertions above; this draw catches it).
  const m3 = mockGPU(); const r3 = createRenderer(m3.device, m3.surface);
  r3.beginFrame(); r3.draw(cam, new Float32Array(2 * INSTANCE_FLOATS), 2, { ...U, viewport: [9, 12.5, -2.6, 305], bodyFrac: 0.72, widthMode: true }); r3.endFrame();
  const cb3 = uWrites(m3.writes)[0].data;
  assert.deepEqual(Array.from(cb3.slice(36, 40)).map((x) => +x.toFixed(4)), [9, 12.5, -2.6, 305], 'viewport vec4 @36 = the passed affine (widthMode-1 draw)');
  assert.equal(+cb3[40].toFixed(4), 0.72, 'width.x = bodyFrac @40 (active path)');
  assert.equal(cb3[41], 1, 'width.y = widthMode 1 @41 (active path — a block[40]/[41] swap fails here)');
  assert.deepEqual(Array.from(cb3.slice(42, 44)), [0, 0], 'width.zw @42 = 0 padding');
  // line block: params.x = depthFactor @16, color rgba @20..23
  const m2 = mockGPU(); const r2 = createRenderer(m2.device, m2.surface);
  r2.beginFrame(); r2.draw(cam, new Float32Array(0), 0, U); r2.drawTriList(cam, mkPack(3, [{ floats: 3, color: [0.2, 0.4, 0.6, 0.8] }]), 0.7, 0.5); r2.endFrame();
  const lb = uWrites(m2.writes)[0].data;
  assert.equal(+lb[16].toFixed(4), 0.7, 'line params.x = depthFactor @16');
  assert.deepEqual(Array.from(lb.slice(20, 24)).map((x) => +x.toFixed(4)), [0.2, 0.4, 0.6, 0.4], 'line color rgba @20 (a = 0.8·fade 0.5)');
});

// OFF-BY-ONE GUARD (step 4): every FACILE overlay draw appends the VIEWPORT vec4 at the offset its WGSL struct
// expects (line/dots/footprint @24, tube @32, tri @20). A wrong setVp(N) reads stale lanes → corrupts ONLY the
// data-space (real-vp) render — silent in CI (the WebGPU pixel parity is GPU-gated). Pass a DISTINCTIVE vp and pin
// the lane, mirroring the candle @36 pin above. (line/dots/footprint share the [sxX,txX,syY,tyY] tail.)
test('overlay VIEWPORT vec4 lands at the WGSL offset per program (setVp off-by-one guard)', () => {
  const VP = [2, 3, 4, 5];   // distinctive (≠ identity, ≠ colour/param values) so a misaligned write is unmistakable
  const at = (drawFn) => { const m = mockGPU(); const r = createRenderer(m.device, m.surface); r.beginFrame(); r.draw(cam, new Float32Array(0), 0, U); drawFn(r); r.endFrame(); return uWrites(m.writes)[0].data; };
  const line = at((r) => r.drawTriList(cam, mkPack(3, [{ floats: 3, color: [0.2, 0.4, 0.6, 1] }]), 0.7, 1, false, VP));
  assert.deepEqual(Array.from(line.slice(24, 28)), VP, 'line/footprint viewport vec4 @24');
  const foot = at((r) => r.drawFootprint(cam, mkPack(3, [{ floats: 3, color: [0.2, 0.4, 0.6, 1] }]), 0.7, 1, VP));
  assert.deepEqual(Array.from(foot.slice(24, 28)), VP, 'footprint viewport vec4 @24');
  const dots = at((r) => r.drawDots(cam, mkPack(DOT_FLOATS, [{ floats: 6 * DOT_FLOATS, color: [0.9, 0.5, 0.2, 1] }]), 2, 1, VP));
  assert.deepEqual(Array.from(dots.slice(24, 28)), VP, 'dots viewport vec4 @24');
  const tri = at((r) => r.drawTri(cam, mkPack(TRI_FLOATS, [{ floats: 3 * TRI_FLOATS, color: [0.9, 0.5, 0.2, 1] }]), 0, 1, VP));
  assert.deepEqual(Array.from(tri.slice(20, 24)), VP, 'tri viewport vec4 @20 (struct: matrix·color·vp)');
  const tube = at((r) => r.drawTube(cam, mkPack(TUBE_FLOATS, [{ floats: 6 * TUBE_FLOATS, color: [0.3, 0.8, 0.9, 0.07], rim: 0.22 }]), 0.6, 1, VP));
  assert.deepEqual(Array.from(tube.slice(32, 36)), VP, 'tube viewport vec4 @32');
  const slab = at((r) => r.drawSlab(cam, mkPack(SLAB_INSTANCE_FLOATS, [{ floats: 2 * SLAB_INSTANCE_FLOATS, color: [0.2, 0.4, 0.6], lineAlpha: 1, depthAlpha: 0.6 }]), 0.5, 24, 0.5, 1, VP));
  assert.deepEqual(Array.from(slab.slice(32, 36)), VP, 'slab (line-expand) viewport vec4 @32');
  // and the DEFAULT (no vp arg) writes IDENTITY at the same offsets → the WGSL maps data ≡ pixel (byte-identical)
  const lineId = at((r) => r.drawTriList(cam, mkPack(3, [{ floats: 3, color: [0.2, 0.4, 0.6, 1] }]), 0.7));
  assert.deepEqual(Array.from(lineId.slice(24, 28)), [1, 0, 1, 0], 'line viewport defaults to identity @24');
  const tubeId = at((r) => r.drawTube(cam, mkPack(TUBE_FLOATS, [{ floats: 6 * TUBE_FLOATS, color: [0.3, 0.8, 0.9, 0.07], rim: 0.22 }]), 0.6));
  assert.deepEqual(Array.from(tubeId.slice(32, 36)), [1, 0, 1, 0], 'tube viewport defaults to identity @32');
});

test('candle FOLD uniform: foldEnable/foldHingeX/pleatW → fold vec4 @28 (page single-hinge / accordion per-pleat); absent → 0; no stale-leak', () => {
  // page: a single hinge at the chart's left pad (pleatW 0 → the WGSL takes the constant hingeX path), enable 1
  const m1 = mockGPU(); const r1 = createRenderer(m1.device, m1.surface);
  r1.beginFrame(); r1.draw(cam, new Float32Array(INSTANCE_FLOATS), 1, { ...U, foldEnable: true, foldHingeX: 12.5, pleatW: 0 }); r1.endFrame();
  assert.deepEqual(Array.from(uWrites(m1.writes)[0].data.slice(28, 32)).map((x) => +x.toFixed(3)), [12.5, 0, 1, 0], 'page fold = (hingeX, pleatW=0, enable=1, _) @28');
  // accordion: a per-pleat hinge width (pleatW>0 → the WGSL floors a_xCenter into pleats), enable 1
  const m2 = mockGPU(); const r2 = createRenderer(m2.device, m2.surface);
  r2.beginFrame(); r2.draw(cam, new Float32Array(INSTANCE_FLOATS), 1, { ...U, foldEnable: true, foldHingeX: 4, pleatW: 130 }); r2.endFrame();
  assert.deepEqual(Array.from(uWrites(m2.writes)[0].data.slice(28, 32)).map((x) => +x.toFixed(3)), [4, 130, 1, 0], 'accordion fold = (hingeX, pleatW=130, enable=1, _) @28');
  // drawFading (reflow surplus) carries the SAME fold floats so a fold during an asset switch stays consistent
  const m3 = mockGPU(); const r3 = createRenderer(m3.device, m3.surface);
  r3.beginFrame({ transient: true }); r3.drawFading(cam, new Float32Array(INSTANCE_FLOATS), 1, { ...U, foldEnable: true, foldHingeX: 7, pleatW: 0 }, 0.5); r3.endFrame();
  assert.deepEqual(Array.from(uWrites(m3.writes)[0].data.slice(28, 32)).map((x) => +x.toFixed(3)), [7, 0, 1, 0], 'drawFading fold @28 written too');
  // STALE-LEAK GUARD: a tube draw dirties the shared `block` scratch at [28] (= rim·fade); a following candle draw with
  // NO fold opts must STILL push fold = 0 (candleUniform writes [28..31] unconditionally) — else the candle would
  // inherit the tube's rim as its hingeX. This is the REAL regression guard (a fresh-renderer first draw can't catch it).
  const m4 = mockGPU(); const r4 = createRenderer(m4.device, m4.surface);
  r4.beginFrame();
  r4.drawTube(cam, mkPack(TUBE_FLOATS, [{ floats: 6 * TUBE_FLOATS, color: [0.3, 0.8, 0.9, 0.07], rim: 0.22 }]), 0.6, 1);   // writes block[28] = 0.22 into the shared scratch
  r4.draw(cam, new Float32Array(INSTANCE_FLOATS), 1, U);                                                                     // candle, NO fold opts
  r4.endFrame();
  assert.deepEqual(Array.from(uWrites(m4.writes)[1].data.slice(28, 32)), [0, 0, 0, 0], 'candle AFTER tube → fold vec4 = 0 (no stale rim leak into hingeX)');   // [0]=tube uniform, [1]=candle
});

test('candle PLASMA uniform: plasmaAmount/Step/Phase → plasma vec4 @32 (per-candle hue); absent → 0; no stale-leak', () => {
  // plasma intro: a fade amount + a per-candle hue step + a flowing phase land at @32 (the WGSL gates the hue rotate on amount>0)
  const m1 = mockGPU(); const r1 = createRenderer(m1.device, m1.surface);
  r1.beginFrame(); r1.draw(cam, new Float32Array(INSTANCE_FLOATS), 1, { ...U, plasmaAmount: 0.6, plasmaStep: 0.42, plasmaPhase: 3.5 }); r1.endFrame();
  assert.deepEqual(Array.from(uWrites(m1.writes)[0].data.slice(32, 36)).map((x) => +x.toFixed(3)), [0.6, 0.42, 3.5, 0], 'plasma = (amount, hueStep, phase, _) @32');
  // drawFading carries the SAME plasma floats (consistency across the reflow surplus)
  const m2 = mockGPU(); const r2 = createRenderer(m2.device, m2.surface);
  r2.beginFrame({ transient: true }); r2.drawFading(cam, new Float32Array(INSTANCE_FLOATS), 1, { ...U, plasmaAmount: 0.3, plasmaStep: 0.5, plasmaPhase: 1 }, 0.5); r2.endFrame();
  assert.deepEqual(Array.from(uWrites(m2.writes)[0].data.slice(32, 36)).map((x) => +x.toFixed(3)), [0.3, 0.5, 1, 0], 'drawFading plasma @32 written too');
  // STALE-LEAK GUARD: a plasma draw dirties block[32]; a following candle draw with NO plasma opts must push amount 0
  // (candleUniform writes [32..35] unconditionally) — else mode3d / a non-plasma style would inherit a stale hue shift.
  const m3 = mockGPU(); const r3 = createRenderer(m3.device, m3.surface);
  r3.beginFrame();
  r3.draw(cam, new Float32Array(INSTANCE_FLOATS), 1, { ...U, plasmaAmount: 0.8, plasmaStep: 0.4, plasmaPhase: 2 });   // dirties block[32..34]
  r3.draw(cam, new Float32Array(INSTANCE_FLOATS), 1, U);                                                              // candle, NO plasma opts
  r3.endFrame();
  assert.deepEqual(Array.from(uWrites(m3.writes)[1].data.slice(32, 36)), [0, 0, 0, 0], 'candle AFTER plasma → plasma vec4 = 0 (no stale hue leak → mode3d byte-identical)');
});

test('candle VIEWPORT uniform: u.viewport → vp vec4 @36 (data→pixel affine); absent → identity (1,0,1,0); no stale-leak', () => {
  // the data-space mode3d pack passes viewport = [sxX, txX, syY, tyY]; the WGSL maps the per-instance centre/values data→pixel
  const m1 = mockGPU(); const r1 = createRenderer(m1.device, m1.surface);
  r1.beginFrame(); r1.draw(cam, new Float32Array(INSTANCE_FLOATS), 1, { ...U, viewport: [7.3, -120.5, -2.6, 305.2] }); r1.endFrame();
  assert.deepEqual(Array.from(uWrites(m1.writes)[0].data.slice(36, 40)).map((x) => +x.toFixed(3)), [7.3, -120.5, -2.6, 305.2], 'viewport = (sxX, txX, syY, tyY) @36');
  // drawFading (reflow surplus) carries the SAME viewport so a morph stays consistent
  const m2 = mockGPU(); const r2 = createRenderer(m2.device, m2.surface);
  r2.beginFrame({ transient: true }); r2.drawFading(cam, new Float32Array(INSTANCE_FLOATS), 1, { ...U, viewport: [5, 1, -3, 9] }, 0.5); r2.endFrame();
  assert.deepEqual(Array.from(uWrites(m2.writes)[0].data.slice(36, 40)).map((x) => +x.toFixed(3)), [5, 1, -3, 9], 'drawFading viewport @36 written too');
  // STALE-LEAK / DEFAULT GUARD: a viewport draw dirties block[36..39]; a following candle draw with NO viewport must
  // push IDENTITY (1,0,1,0) — else a pixel-space producer (intro reveal / morph) would inherit a stale data-space affine.
  const m3 = mockGPU(); const r3 = createRenderer(m3.device, m3.surface);
  r3.beginFrame();
  r3.draw(cam, new Float32Array(INSTANCE_FLOATS), 1, { ...U, viewport: [9, 9, 9, 9] });   // dirties block[36..39]
  r3.draw(cam, new Float32Array(INSTANCE_FLOATS), 1, U);                                  // candle, NO viewport → identity
  r3.endFrame();
  assert.deepEqual(Array.from(uWrites(m3.writes)[1].data.slice(36, 40)), [1, 0, 1, 0], 'candle AFTER a viewport draw → identity (no stale data-space affine leak → pixel producers byte-identical)');
});

test('UNIFORM BLOCK layout: the multi-vec4 tube / slab / box blocks match their WGSL fields (a lane swap = wrong render)', () => {
  // TUBE: matrix[0-15], p0(df,sinBeta,cosBeta,cosYaw)@16, p1(covRamp)@20, color(rgb, ramped α)@24, p2(rim)@28
  { const m = mockGPU(); const r = createRenderer(m.device, m.surface);
    r.beginFrame(); r.draw(cam, new Float32Array(0), 0, U);
    r.drawTube(cam, mkPack(TUBE_FLOATS, [{ floats: 6 * TUBE_FLOATS, color: [0.3, 0.8, 0.9, 0.07], glassBase: 0.17, rim: 0.22 }]), 0.6, 1); r.endFrame();
    const b = uWrites(m.writes)[0].data;
    assert.deepEqual(Array.from(b.slice(16, 20)).map((x) => +x.toFixed(3)), [0.6, 0.5, 0.87, 0.9], 'p0 = (depthFactor, sinBeta, cosBeta, cosYaw)');
    assert.equal(+b[20].toFixed(3), 1, 'p1.x = covRamp (→1 at df 0.6 ≥ COV_BAND 0.10)');
    assert.deepEqual(Array.from(b.slice(24, 27)).map((x) => +x.toFixed(3)), [0.3, 0.8, 0.9], 'color.rgb @24');
    assert.equal(+b[27].toFixed(3), 0.13, 'color.a = ramped base α (0.07 + (0.17−0.07)·0.6)');
    assert.equal(+b[28].toFixed(3), 0.22, 'p2.x = rim α @28'); }
  // SLAB (line-expand): params(df,slabDepth,halfW)@16, pxScale@20, color(rgb)@24, a(lineAlpha,depthAlpha)@28, vp@32
  { const m = mockGPU(); const r = createRenderer(m.device, m.surface);
    r.beginFrame(); r.draw(cam, new Float32Array(0), 0, U);
    r.drawSlab(cam, mkPack(SLAB_INSTANCE_FLOATS, [{ floats: 3 * SLAB_INSTANCE_FLOATS, color: [0.2, 0.4, 0.6], lineAlpha: 1, depthAlpha: 0.6 }]), 0.5, 24, 0.5, 1); r.endFrame();
    const b = uWrites(m.writes)[0].data;
    assert.deepEqual(Array.from(b.slice(16, 19)).map((x) => +x.toFixed(3)), [0.5, 24, 0.5], 'params = (depthFactor, slabDepth, halfW)');
    assert.deepEqual(Array.from(b.slice(20, 22)).map((x) => +x.toFixed(4)), [2 / cam.cw, 2 / cam.ch], 'pxScale = (2/cw, 2/ch) @20');
    assert.deepEqual(Array.from(b.slice(24, 27)).map((x) => +x.toFixed(3)), [0.2, 0.4, 0.6], 'color.rgb @24');
    assert.deepEqual(Array.from(b.slice(28, 30)).map((x) => +x.toFixed(3)), [1, 0.6], 'a = (lineAlpha, depthAlpha) @28');
    assert.deepEqual(Array.from(b.slice(32, 36)), [1, 0, 1, 0], 'vp identity @32 (no viewport → pixel space)'); }
  // BOX (P2): p0(df@16, _, _, aaEnable@19), color(rgb)@20, a(capAlpha@24, wallAlpha@25), vp@28..31 — MUST match box.wgsl's
  // struct (matrix, p0, color, a, vp — the drawColumn layout MINUS the depth/halfW lanes, which are per-INSTANCE here)
  { const m = mockGPU(); const r = createRenderer(m.device, m.surface);
    const VP = [2, 10, 3, 20];   // a distinctive non-identity affine
    r.beginFrame(); r.draw(cam, new Float32Array(0), 0, U);
    r.drawBox(cam, mkPack(BOX_INSTANCE_FLOATS, [{ floats: 2 * BOX_INSTANCE_FLOATS, color: [0.3, 0.6, 0.9], capAlpha: 0.16, wallAlpha: 0.09 }]), 0.5, 1, VP, false); r.endFrame();
    const b = uWrites(m.writes)[0].data;
    assert.deepEqual(Array.from(b.slice(0, 16)), cam.matrix(), 'matrix @0..15');
    assert.equal(+b[16].toFixed(3), 0.5, 'p0.x = depthFactor @16');
    assert.deepEqual(Array.from(b.slice(17, 19)), [0, 0], 'p0.yz unused (NO per-DRAW depth/halfW — both are per-instance)');
    assert.equal(b[19], 0, 'p0.w = aaEnable(false) @19 — the VPVR passes aa=false (abutting price levels keep their hard seam)');
    assert.deepEqual(Array.from(b.slice(20, 23)).map((x) => +x.toFixed(3)), [0.3, 0.6, 0.9], 'color.rgb @20');
    assert.deepEqual(Array.from(b.slice(24, 26)).map((x) => +x.toFixed(3)), [0.16, 0.09], 'a = (capAlpha, wallAlpha) @24');
    assert.deepEqual(Array.from(b.slice(28, 32)), VP, 'vp @28..31 (sxX, txX, syY, tyY) — identity when omitted (the VPVR\'s pixel-baked bins)'); }
});

test('drawBox (P2): one INSTANCED draw per batch — 30-vert box template × instanceCount, firstInstance = cumulative', () => {
  const { device, surface, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  // two batches (2 then 3 boxes) → batch 1 draws from firstInstance 2 (the instanced-draw mechanic, like column/slab)
  const pack = mkPack(BOX_INSTANCE_FLOATS, [
    { floats: 2 * BOX_INSTANCE_FLOATS, color: [0.2, 0.4, 0.6], capAlpha: 0.16, wallAlpha: 0.09 },
    { floats: 3 * BOX_INSTANCE_FLOATS, color: [0.3, 0.5, 0.7], capAlpha: 0.16, wallAlpha: 0.09 },
  ]);
  r.beginFrame(); r.draw(cam, new Float32Array(0), 0, U); r.drawBox(cam, pack, 0); r.endFrame();   // df=0 (β=0 FLAT) → the `box` pipeline
  const draws = cmds.filter((c) => c.op === 'draw' && c.count === COLUMN_VERT_COUNT);   // the SAME 30-vertex COLUMN_CORNERS box template
  assert.equal(draws.length, 2, 'one instanced draw per batch');
  assert.deepEqual([draws[0].inst, draws[0].first, draws[0].firstInst], [2, 0, 0], 'batch 0: 2 instances, firstVertex 0, firstInstance 0');
  assert.deepEqual([draws[1].inst, draws[1].first, draws[1].firstInst], [3, 0, 2], 'batch 1: 3 instances from firstInstance 2 (cumulative — NOT 0)');
  const vbs = cmds.filter((c) => c.op === 'setVB');
  assert.ok(vbs.some((c) => c.slot === 0) && vbs.some((c) => c.slot === 1), 'binds the static COLUMN_CORNERS template (slot 0) + the box instance stream (slot 1)');
  assert.ok(cmds.some((c) => c.op === 'setPipeline' && c.label === 'box'), 'the flat box pipeline is set at df=0');
});

test('drawBox (P2): the cull-switch is df>0 ALONE — β=0 → box (cull:none, the flat VPVR fix); β>0 → boxExtrude (cull:back)', () => {
  // UNLIKE drawColumn (depth>0 && df>0): the box z is PER-INSTANCE (always >0 for drawn VP bins), so there is no
  // depth uniform to gate on — β>0 alone selects the extrude pipeline.
  const mk = () => mkPack(BOX_INSTANCE_FLOATS, [{ floats: 2 * BOX_INSTANCE_FLOATS, color: [0.2, 0.4, 0.6], capAlpha: 0.16, wallAlpha: 0.09 }]);
  const pipeFor = (df) => {
    const { device, surface, cmds } = mockGPU();
    const r = createRenderer(device, surface);
    r.beginFrame(); r.draw(cam, new Float32Array(0), 0, U); r.drawBox(cam, mk(), df); r.endFrame();
    return cmds.filter((c) => c.op === 'setPipeline').map((c) => c.label).find((l) => l === 'box' || l === 'boxExtrude');
  };
  assert.equal(pipeFor(0), 'box', 'β=0 (df=0): cull:none — the flat cap rasterizes (the β=0-invisible-VPVR bug fix; any cull would kill it)');
  assert.equal(pipeFor(0.5), 'boxExtrude', 'β>0 (df>0): cull:back — single coverage of the convex 3D box (translucent bins don\'t over-blend)');
});

test('MORPH frame: draw vs drawFading and SRC vs TGT (distinct pack objects — the real morph shape) land at DISTINCT vertex-arena offsets', () => {
  // A2a-2 rewrite: the old fixture simulated src/tgt with ONE pack drawn twice — under the §2.6 seam a
  // same-source re-bind returns the recorded binding (its own pin below). The REAL morph never re-binds a
  // source: mode3d builds srcPacks/tgtPacks through two separate packFamilies calls (sp[fam] !== tp[fam]
  // always), so the never-alias property is asserted on the shape production actually has.
  const { device, surface, writes } = mockGPU();
  const r = createRenderer(device, surface);
  const srcPack = mkPack(3, [{ floats: 6, color: [1, 0, 0, 1] }]);
  const tgtPack = mkPack(3, [{ floats: 6, color: [0, 1, 0, 1] }]);
  r.beginFrame({ transient: true });
  r.draw(cam, new Float32Array(4 * INSTANCE_FLOATS), 4, U);          // matched candles → arena
  r.drawTriList(cam, srcPack, 0.5, 0.5);                               // src pack → arena
  r.drawTriList(cam, tgtPack, 0.5, 0.5);                               // tgt pack (DISTINCT object) → arena, DISTINCT offset
  r.drawFading(cam, new Float32Array(2 * INSTANCE_FLOATS), 2, U, 0.4); // surplus → arena
  r.endFrame();
  const vo = vWrites(writes).map((w) => w.offset);
  assert.ok(vo.length >= 4, 'every morph upload goes to the vertex arena');
  assert.equal(new Set(vo).size, vo.length, 'ALL vertex-arena offsets distinct → draw/drawFading/src/tgt never alias');
});

test('§2.6 seam: a same-PACK re-bind returns the RECORDED binding (zero re-upload); DIFFERENT packs on one streamKey still reroute', () => {
  // (the pre-A2a-2 finding-7 asserted the same-pack case rerouted to the arena — the seam deliberately
  // changes that: same source ⇒ the recorded binding, period. The alias-guard HALF survives just below.)
  const { device, surface, cmds, writes } = mockGPU();
  const r = createRenderer(device, surface);
  const pack = mkPack(3, [{ floats: 6, color: [1, 0, 0, 1] }]);
  r.beginFrame();
  r.draw(cam, new Float32Array(0), 0, U);
  r.drawTriList(cam, pack, 0.5);                    // 1st → cached 'tri-list' stream (dirty consumed)
  const vWr = () => writes.filter((w) => w.buf.label === 'tri-list' || w.buf.label === 'vertex-arena').length;
  const before = vWr();
  r.drawTriList(cam, pack, 0.5);                    // 2nd SAME pack → the recorded binding: no VERTEX write, no reroute (the per-range uniform push is normal)
  assert.equal(vWr(), before, 'a same-pack re-bind writes NO vertex bytes (no re-upload, no arena growth)');
  assert.ok(!writes.some((w) => w.buf.label === 'vertex-arena'), 'no arena reroute for a same-source re-bind');
  const other = mkPack(3, [{ floats: 6, color: [0, 0, 1, 1] }]);
  r.drawTriList(cam, other, 0.5);                   // a DIFFERENT pack on the same streamKey → the alias guard reroutes
  r.endFrame();
  assert.ok(writes.some((w) => w.buf.label === 'tri-list'), 'the first draw used the cached stream');
  assert.ok(writes.some((w) => w.buf.label === 'vertex-arena'), 'a different-source same-key bind still reroutes to the arena (finding-7 lives here)');
  assert.equal(cmds.filter((c) => c.op === 'draw').length, 3);
});

test('§2.6 seam: a re-bind of an ARENA-rerouted source returns the ARENA binding (dirty deliberately NOT consumed there)', () => {
  const { device, surface, writes } = mockGPU();
  const r = createRenderer(device, surface);
  const a = mkPack(3, [{ floats: 6, color: [1, 0, 0, 1] }]);
  const b = mkPack(3, [{ floats: 6, color: [0, 1, 0, 1] }]);
  r.beginFrame();
  r.draw(cam, new Float32Array(0), 0, U);
  r.drawTriList(cam, a, 0.5);                        // a → cached 'tri-list'
  r.drawTriList(cam, b, 0.5);                        // b → the alias-guard arena reroute (dirty stays true)
  assert.equal(b.dirty, true, 'the arena path does NOT consume pack.dirty (the CACHED stream is still stale)');
  const pushes = vWrites(writes).length;
  r.drawTriList(cam, b, 0.5);                        // re-bind of b → the RECORDED arena binding
  r.endFrame();
  assert.equal(vWrites(writes).length, pushes, 'zero second arena push for the same source');
});

test('§2.6 seam (transient): a same-source re-bind in a MORPH frame returns the recorded arena binding — zero second push', () => {
  const { device, surface, writes } = mockGPU();
  const r = createRenderer(device, surface);
  const data = new Float32Array(4 * INSTANCE_FLOATS);
  r.beginFrame({ transient: true });
  r.draw(cam, data, 4, U);                                        // → one arena push
  const pushes = vWrites(writes).length;
  r.drawCandleShadow(cam, data, 4, U);                            // the morph shadow: SAME source, 'skip' → the recorded slice
  r.drawFading(cam, new Float32Array(2 * INSTANCE_FLOATS), 2, U, 0.4);   // a DIFFERENT source still pushes (the surplus)
  r.endFrame();
  const after = vWrites(writes);
  assert.equal(after.length, pushes + 1, 'the shadow re-bind pushed NOTHING; the surplus (different source) pushed once');
});

test('§2.6 seam: the fast path is COUNT-BOUNDED — a GROWN same-source \'skip\' re-bind re-pushes fresh bytes (never binds a slice that never held them)', () => {
  const { device, surface, writes } = mockGPU();
  const r = createRenderer(device, surface);
  const data = new Float32Array(6 * INSTANCE_FLOATS);             // room for 6; first bound at 4
  r.beginFrame({ transient: true });
  r.draw(cam, data, 4, U);                                        // records the binding AT count 4 (arena slice of 4·IF floats)
  const pushes = vWrites(writes).length;
  r.drawCandleShadow(cam, data, 4, U);                            // same count ⇒ the recorded slice (no push — the fast path)
  assert.equal(vWrites(writes).length, pushes, 'count ≤ recorded ⇒ zero re-push (the steady-state fast path)');
  r.drawCandleShadow(cam, data, 6, U);                            // GROWN count ⇒ MISS: the 4·IF slice never held floats [4·IF..6·IF)
  r.endFrame();
  const grown = vWrites(writes);
  assert.equal(grown.length, pushes + 1, 'a grown same-source re-bind re-pushes (fresh arena slice), never the stale recorded binding');
  assert.equal(grown[grown.length - 1].data.length, 6 * INSTANCE_FLOATS, 'the re-push carries the FULL grown range');
});

test('§2.6 seam: vPack is count-bounded too — a pack whose buf GREW since the record misses the fast path and re-pushes', () => {
  const { device, surface, writes } = mockGPU();
  const r = createRenderer(device, surface);
  const a = mkPack(3, [{ floats: 6, color: [1, 0, 0, 1] }]);
  const b = mkPack(3, [{ floats: 6, color: [0, 1, 0, 1] }]);
  r.beginFrame();
  r.draw(cam, new Float32Array(0), 0, U);
  r.drawTriList(cam, a, 0.5);                        // a → cached 'tri-list'
  r.drawTriList(cam, b, 0.5);                        // b → arena reroute, recorded at buf.length 6
  const pushes = vWrites(writes).length;
  const grownBuf = new Float32Array(9); grownBuf.set(b.buf); b.buf = grownBuf;   // simulate a grow WITHOUT dirty (the hazardous shape)
  r.drawTriList(cam, b, 0.5);                        // grown buf ⇒ MISS ⇒ fresh arena push of the new bytes
  r.endFrame();
  assert.equal(vWrites(writes).length, pushes + 1, 'a grown pack.buf re-pushes fresh bytes instead of binding the shorter recorded slice');
});

test('A2a-2 drawCandleShadow: binds candleShadow with alpha = SHADOW_ALPHA·df + emissive 0; df≤0 bails BEFORE any bind', () => {
  const { device, surface, cmds, writes } = mockGPU();
  const r = createRenderer(device, surface);
  const data = new Float32Array(2 * INSTANCE_FLOATS);
  r.beginFrame();
  r.draw(cam, data, 2, U);
  const before = writes.length;
  r.drawCandleShadow(cam, data, 2, U);                            // U.depthFactor = 0.7
  r.endFrame();
  assert.ok(cmds.some((c) => c.op === 'setPipeline' && c.label === 'candleShadow'), 'the shadow pipeline is bound');
  const shadowBlock = uWrites(writes)[1].data;   // push order: [0]=the candle draw, [1]=the shadow (the staged flush lands both at endFrame — `before` only guards the vertex lanes below)
  assert.equal(+shadowBlock[26].toFixed(6), +(SHADOW_ALPHA * 0.7).toFixed(6), 'params.z = SHADOW_ALPHA·df (the umbra ×df ramp)');
  assert.equal(shadowBlock[27], 0, 'params.w (emissive) = 0 EXPLICITLY — the FS adds e·warm even at colour 0');
  assert.equal(+shadowBlock[25].toFixed(4), 0.7, 'params.y (depthFactor) rides through — the VS geometry ramp (world.z ∝ df)');
  // the same stream binding as draw() — the §2.6 seam, no second upload
  assert.equal(writes.slice(before).filter((w) => w.buf.label === 'candle-inst' || w.buf.label === 'vertex-arena').length, 0, 'zero vertex re-upload for the shadow re-draw');
  {   // df=0 → the method bails before ANY bind (byte-identical command stream in the hysteresis window)
    const { device: d2, surface: s2, cmds: c2 } = mockGPU();
    const r2 = createRenderer(d2, s2);
    r2.beginFrame();
    r2.draw(cam, data, 2, { ...U, depthFactor: 0 });
    r2.drawCandleShadow(cam, data, 2, { ...U, depthFactor: 0 });
    r2.endFrame();
    assert.ok(!c2.some((c) => c.op === 'setPipeline' && c.label === 'candleShadow'), 'df=0: no shadow pipeline bind at all');
  }
});

test('A2a-2 drawColumnShadow: GEOMETRY uniforms VERBATIM vs drawColumn (df/depth/halfW/vp), colour black, alphas SHADOW_ALPHA·df, aa 0', () => {
  const { device, surface, cmds, writes } = mockGPU();
  const r = createRenderer(device, surface);
  const pack = mkPack(COLUMN_INSTANCE_FLOATS, [{ floats: COLUMN_INSTANCE_FLOATS, color: [0.9, 0.5, 0.2], capAlpha: 0.9, wallAlpha: 0.5 }]);
  const vp = [2, 10, -3, 350];
  r.beginFrame();
  r.drawColumnShadow(cam, pack, 0.5, 16, 3, vp);                  // the shadow stage draws FIRST (consumes pack.dirty)
  const mid = writes.length;
  r.drawColumn(cam, pack, 0.5, 16, 3, 1, vp, false);              // the pane loop later — re-binds via the seam
  r.endFrame();
  assert.ok(cmds.some((c) => c.op === 'setPipeline' && c.label === 'columnShadow'), 'the columnShadow pipeline is bound');
  const sb = uWrites(writes)[0].data, cb = uWrites(writes.slice(mid))[0].data;
  for (const [k, what] of [[16, 'depthFactor'], [17, 'depth'], [18, 'halfW'], [28, 'vp.sxX'], [29, 'vp.txX'], [30, 'vp.syY'], [31, 'vp.tyY']]) {
    assert.equal(sb[k], cb[k], `block[${k}] (${what}) is byte-equal between the shadow and its column`);
  }
  assert.equal(sb[19], 0, 'aaEnable = 0 (the L/R feather is meaningless on a sheared silhouette)');
  assert.deepEqual([sb[20], sb[21], sb[22]], [0, 0, 0], 'colour = black');
  assert.equal(+sb[24].toFixed(6), +(SHADOW_ALPHA * 0.5).toFixed(6), 'cap α = SHADOW_ALPHA·df');
  assert.equal(sb[25], sb[24], 'wall α = the same umbra');
  assert.equal(writes.slice(mid).filter((w) => w.buf.label === 'column' || w.buf.label === 'vertex-arena').length, 0, 'the later drawColumn re-bound the SAME upload (the shadow consumed dirty; the seam returned its binding)');
  {   // df=0 bail
    const { device: d2, surface: s2, cmds: c2 } = mockGPU();
    const r2 = createRenderer(d2, s2);
    r2.beginFrame();
    r2.drawColumnShadow(cam, mkPack(COLUMN_INSTANCE_FLOATS, [{ floats: COLUMN_INSTANCE_FLOATS, color: [1, 1, 1] }]), 0, 16, 3, null);
    r2.endFrame();
    assert.ok(!c2.some((c) => c.op === 'setPipeline' && c.label === 'columnShadow'), 'df=0: no bind');
  }
});

test('A2a-2 shadow rows: shadowMax blend (max/one/one both channels), less-equal no-write cull:none, RELIEF=1+SHADOW=1 constants, msaa:4, NO flat1x twin', () => {
  const { device, surface, created } = mockGPU();
  createRenderer(device, surface);
  const maxBlend = { color: { srcFactor: 'one', dstFactor: 'one', operation: 'max' }, alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'max' } };
  for (const [key, host] of [['candleShadow', 'candle'], ['columnShadow', 'column']]) {
    const p = pipeOf(created, key);
    assert.ok(p, `${key} built`);
    assert.deepEqual(p.desc.fragment.targets[0].blend, maxBlend, `${key}: the UNION blend — one light's umbra never double-darkens`);
    assert.equal(p.desc.depthStencil.depthCompare, 'less-equal');
    assert.equal(p.desc.depthStencil.depthWriteEnabled, false);
    assert.equal(p.desc.primitive.cullMode, 'none', `${key}: cull:none (user-confirmed — open templates would hole under a cull mode; max makes multiplicity free)`);
    assert.deepEqual(p.desc.vertex.constants, { RELIEF: 1, SHADOW: 1 }, `${key}: vertex-stage constants — RELIEF live + SHADOW live`);
    assert.equal(p.desc.multisample.count, 4, `${key} is RELIEF-only msaa:4`);
    assert.equal(p.desc.vertex.module, pipeOf(created, host).desc.vertex.module, `${key} reuses the ${host} kernel module`);
    assert.ok(!pipeOf(created, `${key}-1x`), `${key} has NO flat1x twin (flat frames never draw shadows)`);
  }
});

test('dispose destroys EVERY buffer it created (no leak) and is idempotent', () => {
  const { device, surface, created } = mockGPU();
  const r = createRenderer(device, surface);
  // exercise a grow so a replaced buffer exists too
  r.beginFrame(); r.draw(cam, new Float32Array(0), 0, U); r.drawSlab(cam, mkPack(SLAB_INSTANCE_FLOATS, [{ floats: 100 * SLAB_INSTANCE_FLOATS, color: [0.2, 0.4, 0.6], lineAlpha: 1, depthAlpha: 0.6 }]), 0.5, 24, 0.5); r.endFrame();
  // create the LAZY post + fire textures (a POST frame allocs the offscreen postTex; drawFireField allocs fireTex) so the
  // `if (postTex)` / `if (fireTex)` dispose branches are exercised + asserted (the leak guard the draw+slab frame misses)
  r.beginFrame({ post: { chroma: 5, scan: 0.1, vignette: 0.3, amount: 0.5 } }); r.drawFireField(new Uint8Array(96 * 54), 96, 54, 0.8); r.endFrame();
  r.dispose();
  assert.ok(created.buffers.length > 0);
  assert.ok(created.buffers.every((b) => b.destroyed), 'every created buffer (incl. grown-then-replaced) is destroyed');
  assert.ok(created.textures.length >= 2 && created.textures.every((t) => t.destroyed), 'the lazy post + fire textures are destroyed too (no leak)');
  assert.doesNotThrow(() => r.dispose(), 'dispose is idempotent');
});

test('fuzz: random draw sequences keep per-frame uniform offsets distinct + never throw', () => {
  const { device, surface, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  const packs = {
    line: () => mkPack(3, [{ floats: 6, color: [0.2, 0.4, 0.6, 1] }, { floats: 9, color: [1, 0, 0] }]),
    dots: () => mkPack(DOT_FLOATS, [{ floats: 6 * DOT_FLOATS, color: [0.9, 0.5, 0.2, 1] }]),
    slab: () => mkPack(SLAB_INSTANCE_FLOATS, [{ floats: 4 * SLAB_INSTANCE_FLOATS, color: [0.2, 0.4, 0.6], lineAlpha: 1, depthAlpha: 0.6 }]),
    box: () => mkPack(BOX_INSTANCE_FLOATS, [{ floats: 30 * BOX_INSTANCE_FLOATS, color: [0.3, 0.6, 0.9], capAlpha: 0.16, wallAlpha: 0.09 }]),
    tube: () => mkPack(TUBE_FLOATS, [{ floats: 6 * TUBE_FLOATS, color: [0.3, 0.8, 0.9, 0.07], glassBase: 0.17, rim: 0.22 }]),
    foot: () => mkPack(3, [{ floats: 6, color: [0.4, 0.6, 0.5, 0.16] }]),
  };
  for (let f = 0; f < 40; f++) {
    const transient = (f & 1) === 0;
    cmds.length = 0;
    assert.doesNotThrow(() => {
      r.beginFrame(transient ? { transient: true } : undefined);
      r.draw(cam, new Float32Array(((f * 7) % 9 + 1) * INSTANCE_FLOATS), (f * 7) % 9 + 1, U);
      r.drawFootprint(cam, packs.foot(), (f % 5) / 5);
      r.drawTube(cam, packs.tube(), (f % 7) / 7);
      r.drawSlab(cam, packs.slab(), (f % 3) / 3, 24, 0.5);
      r.drawBox(cam, packs.box(), (f % 4) / 4);
      r.drawTriList(cam, packs.line(), (f % 6) / 6);
      r.drawDots(cam, packs.dots(), 2);
      if (transient) r.drawFading(cam, new Float32Array(2 * INSTANCE_FLOATS), 2, U, 0.5);
      r.endFrame();
    }, `frame ${f} threw`);
    const offs = cmds.filter((c) => c.op === 'setBG').map((c) => c.dyn[0]);
    assert.equal(new Set(offs).size, offs.length, `frame ${f}: all uniform dynamic offsets distinct`);
  }
  r.dispose();
});

// ── F4 region() + per-cell streams (the command-emission + reroute-avoidance half; the GPU pixels are in
//    tests/chart-3d-region.spec.mjs, the pure clamp/tiling in renderer-region.test.mjs) ──

test('setRegion enters a region cell: viewport + scissor TOGETHER (clamped to the attachment); null resets to full; unknown id no-ops', () => {
  const { device, surface, cmds } = mockGPU();                        // colorTexture = 800×400
  const r = createRenderer(device, surface);
  r.region([{ id: 'a', rect: { x: 100, y: 50, w: 200, h: 150 } }, { id: 'b', rect: { x: 300, y: 0, w: 5000, h: 5000 } }]);
  r.beginFrame();
  r.setRegion('a');          // in-bounds → exact
  r.setRegion('b');          // oversized → clamped to the attachment (x=300 ⇒ w≤500, h≤400)
  r.setRegion(null);         // reset → the full attachment
  r.setRegion('zzz');        // unknown id → no-op (defensive)
  r.endFrame();
  const vp = cmds.filter((c) => c.op === 'setViewport'), sc = cmds.filter((c) => c.op === 'setScissor');
  const rect = (c) => ({ x: c.x, y: c.y, w: c.w, h: c.h });
  assert.deepEqual(rect(vp[0]), { x: 100, y: 50, w: 200, h: 150 }, 'cell a viewport = its rect');
  assert.deepEqual(rect(sc[0]), { x: 100, y: 50, w: 200, h: 150 }, 'cell a scissor = its rect (viewport+scissor together, one call each)');
  assert.deepEqual(rect(vp[1]), { x: 300, y: 0, w: 500, h: 400 }, 'cell b viewport CLAMPED to the attachment');
  assert.deepEqual(rect(sc[1]), { x: 300, y: 0, w: 500, h: 400 }, 'cell b scissor CLAMPED to the attachment');
  assert.deepEqual(rect(vp[2]), { x: 0, y: 0, w: 800, h: 400 }, 'null resets the viewport to the full attachment');
  assert.deepEqual(rect(sc[2]), { x: 0, y: 0, w: 800, h: 400 }, 'null resets the scissor to the full attachment');
  assert.equal(vp.length, 3, 'unknown id emitted no viewport (no-op)');
  assert.equal(sc.length, 3, 'unknown id emitted no scissor (no-op)');
});

test('per-cell streams: N cells each write their OWN candle stream (no cross-cell reroute to the arena); the S5 skip holds per cell', () => {
  const { device, surface, writes } = mockGPU();
  const r = createRenderer(device, surface);
  r.region([{ id: 'a', rect: { x: 0, y: 0, w: 400, h: 400 } }, { id: 'b', rect: { x: 400, y: 0, w: 400, h: 400 } }]);
  const data = new Float32Array(5 * INSTANCE_FLOATS);
  // FRAME 1 — full upload per cell: each cell's OWN 'candle-inst' buffer is written; NOTHING reroutes to the arena
  r.beginFrame();
  r.setRegion('a'); r.draw(cam, data, 5, U);
  r.setRegion('b'); r.draw(cam, data, 5, U);
  r.setRegion(null); r.endFrame();
  const candle1 = writes.filter((w) => w.buf.label === 'candle-inst');
  assert.equal(candle1.length, 2, 'both cells full-wrote a candle stream');
  assert.notEqual(candle1[0].buf.id, candle1[1].buf.id, 'to TWO DISTINCT per-cell buffers (the Map<cellId, streams>)');
  assert.equal(vWrites(writes).length, 0, 'NOTHING rerouted to the vertex arena (the per-cell key avoided the shared-written collision)');
  // FRAME 2 — camera-only redraw (upload:skip) per cell: each reuses ITS cached stream → 0 candle bytes, 0 reroute
  writes.length = 0;
  r.beginFrame();
  r.setRegion('a'); r.draw(cam, data, 5, { ...U, upload: 'skip' });
  r.setRegion('b'); r.draw(cam, data, 5, { ...U, upload: 'skip' });
  r.setRegion(null); r.endFrame();
  assert.equal(writes.filter((w) => w.buf.label === 'candle-inst').length, 0, 'the skip redraw re-streamed 0 candle bytes at N cells');
  assert.equal(vWrites(writes).length, 0, 'and nothing rerouted to the arena on the skip');
  r.dispose();
});

test('dispose frees the region cells\' streams (no leak) + is idempotent', () => {
  const { device, surface, created, writes } = mockGPU();
  const r = createRenderer(device, surface);
  r.region([{ id: 'a', rect: { x: 0, y: 0, w: 400, h: 400 } }, { id: 'b', rect: { x: 400, y: 0, w: 400, h: 400 } }]);
  const data = new Float32Array(5 * INSTANCE_FLOATS);
  r.beginFrame(); r.setRegion('a'); r.draw(cam, data, 5, U); r.setRegion('b'); r.draw(cam, data, 5, U); r.setRegion(null); r.endFrame();
  const cellCandles = writes.filter((w) => w.buf.label === 'candle-inst').map((w) => w.buf);
  assert.equal(cellCandles.length, 2, 'two per-cell candle buffers were allocated');
  r.dispose();
  assert.ok(cellCandles.every((b) => b.destroyed), 'dispose destroyed every region cell candle buffer (no GPU leak)');
  assert.doesNotThrow(() => r.dispose(), 'dispose is idempotent');
});

test('region() reconcile DESTROYS a removed cell\'s streams (no leak on a live split/close) but KEEPS a surviving cell\'s', () => {
  const { device, surface, writes } = mockGPU();
  const r = createRenderer(device, surface);
  r.region([{ id: 'a', rect: { x: 0, y: 0, w: 400, h: 400 } }, { id: 'b', rect: { x: 400, y: 0, w: 400, h: 400 } }]);
  const data = new Float32Array(5 * INSTANCE_FLOATS);
  r.beginFrame(); r.setRegion('a'); r.draw(cam, data, 5, U); r.setRegion('b'); r.draw(cam, data, 5, U); r.setRegion(null); r.endFrame();
  const [bufA, bufB] = writes.filter((w) => w.buf.label === 'candle-inst').map((w) => w.buf);   // the two per-cell candle buffers (a drawn first)
  assert.ok(bufA && bufB && bufA.id !== bufB.id, 'two distinct per-cell candle buffers were allocated');
  // RECONCILE: drop 'a', keep 'b' — a's GPU buffers must be freed (else every split/close leaks ≤320 KB/cell), b's kept
  r.region([{ id: 'b', rect: { x: 0, y: 0, w: 800, h: 400 } }]);
  assert.ok(bufA.destroyed, 'the removed cell a\'s candle buffer was DESTROYED on reconcile (no GPU leak)');
  assert.ok(!bufB.destroyed, 'the surviving cell b\'s candle buffer was KEPT (its cached stream survives the re-place)');
  r.dispose();
  assert.ok(bufB.destroyed, 'dispose then frees the surviving cell buffer too');
});

// ── P5 REVIEW F6 — the stateful lattice/image-mark core (ensureLattice · drawHeatmap · drawSurface ·
//    drawImageMark/pruneImageMarks): version gating, dims recreation, the F9 LUT id keying, the F8
//    always-full upload, the F4 log-row uniforms, prune scoping. Mock-device, matrix+edge, seeded. ──

const heatSpecOf = (over = {}) => ({
  values: new Float32Array(6), W: 3, H: 2, version: 1,
  lut: new Uint8Array(16), lutId: 0,
  quad: [0, 0, 2, 1], colOff: 0.5, mode: 0, yLoPrice: 100, invPitch: 0.2, vOrigin: 0,
  smooth: false, lo: 0, hi: 1, alpha: 1, viewport: [1, 0, 1, 0], ...over,
});
const valueWrites = (cmds) => cmds.filter((c) => c.op === 'writeTexture' && c.label === 'heat-values');
const lutWrites = (cmds) => cmds.filter((c) => c.op === 'writeTexture' && c.label === 'heat-lut');
const texturesOf = (created, label) => created.textures.filter((t) => t.label === label);

test('F6 ensureLattice version gating: same version ⇒ ZERO re-upload; a version move ⇒ ONE full upload', () => {
  const { device, surface, created, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  r.beginFrame();
  r.drawHeatmap(cam, heatSpecOf());
  r.drawHeatmap(cam, heatSpecOf());                        // same version, fresh spec object — the steady frame shape
  r.endFrame();
  assert.equal(valueWrites(cmds).length, 1, 'the value texture uploads ONCE per version, never per draw');
  assert.equal(texturesOf(created, 'heat-values').length, 1, 'one value texture');
  r.beginFrame(); r.drawHeatmap(cam, heatSpecOf({ version: 2 })); r.endFrame();
  assert.equal(valueWrites(cmds).length, 2, 'a version move re-uploads');
  assert.equal(texturesOf(created, 'heat-values').length, 1, 'same dims ⇒ the texture is reused');
});

test('F6/F8 ensureLattice: a version step with a (dead) cols hint STILL full-writes W×H — the ranged seam is REMOVED', () => {
  const { device, surface, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  r.beginFrame();
  r.drawHeatmap(cam, heatSpecOf({ version: 1 }));
  r.drawHeatmap(cam, heatSpecOf({ version: 2, cols: { x0: 1, x1: 2 } }));   // the F8 trap: version+1 + cols — adjacency is meaningless across grids (one global NEXT_VERSION)
  r.endFrame();
  const vw = valueWrites(cmds);
  assert.equal(vw.length, 2);
  for (const w of vw) assert.deepEqual([w.w, w.h, w.bytesPerRow], [3, 2, 12], 'EVERY upload is the full lattice (w=W, h=H, bytesPerRow=W·4)');
});

test('F6 ensureLattice dims change: the value texture is destroyed + recreated and the version gate RESETS (the new grid uploads)', () => {
  const { device, surface, created, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  r.beginFrame(); r.drawHeatmap(cam, heatSpecOf()); r.endFrame();
  r.beginFrame(); r.drawHeatmap(cam, heatSpecOf({ values: new Float32Array(8), W: 4, H: 2, version: 1 })); r.endFrame();   // SAME version, new dims — the reset must not skip the upload
  const texes = texturesOf(created, 'heat-values');
  assert.equal(texes.length, 2, 'a dims change recreates the texture');
  assert.equal(texes[0].destroyed, true, 'the old texture is destroyed (no leak)');
  assert.equal(valueWrites(cmds).length, 2, 'the new grid uploads even at an unchanged version number (heatVersion reset on recreate)');
});

test('F9 LUT keying: same lutId across FRESH byte-array identities ⇒ ONE texture (the worker structured-clone churn killed); a lutId change recreates', () => {
  const { device, surface, created, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  r.beginFrame();
  r.drawHeatmap(cam, heatSpecOf({ lut: new Uint8Array(16), lutId: 0 }));
  r.drawHeatmap(cam, heatSpecOf({ lut: new Uint8Array(16), lutId: 0 }));  // a fresh identity per posted frame — the clone shape
  r.endFrame();
  r.beginFrame(); r.drawHeatmap(cam, heatSpecOf({ lut: new Uint8Array(16), lutId: 0 })); r.endFrame();
  assert.equal(texturesOf(created, 'heat-lut').length, 1, 'ONE LUT texture across three draws with three array identities');
  assert.equal(lutWrites(cmds).length, 1, 'ONE LUT upload (first see)');
  r.beginFrame(); r.drawHeatmap(cam, heatSpecOf({ lut: new Uint8Array(16), lutId: 1 })); r.endFrame();
  const luts = texturesOf(created, 'heat-lut');
  assert.equal(luts.length, 2, 'a REAL colormap change (the id moves) recreates');
  assert.equal(luts[0].destroyed, true, 'the old LUT is destroyed');
});

test('F6 drawHeatmap: binds the heat pipeline (relief row under MSAA) + ONE 6-vert quad; the uniform block carries quad/grid/lvl/dom', () => {
  const { device, surface, cmds, writes } = mockGPU();
  const r = createRenderer(device, surface);
  r.beginFrame(); r.drawHeatmap(cam, heatSpecOf({ mode: 1, alpha: 0.8 })); r.endFrame();
  assert.ok(cmds.some((c) => c.op === 'setPipeline' && c.label === 'heat'), 'the heat pipeline is set (MSAA surface ⇒ the relief row)');
  assert.equal(cmds.filter((c) => c.op === 'draw' && c.count === 6).length, 1, 'one data-space quad');
  const hu = writes.filter((w) => w.buf.label === 'heat-u').at(-1).data;
  assert.deepEqual([...hu.slice(20, 24)], [0, 0, 2, 1], 'quad @20');
  assert.deepEqual([...hu.slice(24, 28)], [3, 2, 0.5, 1], 'grid @24 = (W, H, colOff, mode)');
  assert.deepEqual([...hu.slice(28, 31)].map((x) => +x.toFixed(4)), [100, 0.2, 0], 'lvl @28 = (yLoPrice, invPitch, vOrigin)');
  assert.ok(Math.abs(hu[34] - 0.8) < 1e-6, 'dom.z @34 = the per-draw alpha (the crossfade hook)');
});

test('F6/F4 drawSurface: indexed mesh (6·(W−1)(H−1)), index buffer cached per dims; the log row map rides lvl (lvl0, pitch, vOrigin) + grid.z=mode', () => {
  const { device, surface, created, cmds, writes } = mockGPU();
  const r = createRenderer(device, surface);
  const spec = heatSpecOf({ mode: 1, zSpanPx: 150, depthFactor: 0.7, invPitch: 0.2, yLoPrice: 97.5, vOrigin: 4.6 });
  r.beginFrame(); r.drawSurface(cam, spec); r.drawSurface(cam, heatSpecOf({ ...spec })); r.endFrame();
  const di = cmds.filter((c) => c.op === 'drawIndexed');
  assert.equal(di.length, 2, 'both draws land');
  assert.equal(di[0].count, (3 - 1) * (2 - 1) * 6, '6 indices per mesh cell');
  const idxBufs = created.buffers.filter((b) => b.label === 'surface-indices');
  assert.equal(idxBufs.length, 1, 'the index buffer is built ONCE per dims');
  assert.equal(idxBufs[0].size, (3 - 1) * (2 - 1) * 6 * 4, 'u32 indices');
  const su = writes.filter((w) => w.buf.label === 'surface-u').at(-1).data;
  assert.deepEqual([...su.slice(24, 28)].map((x) => +x.toFixed(4)), [3, 2, 1, 150], 'grid @24 = (W, H, MODE ← F4, zSpanPx)');
  assert.deepEqual([...su.slice(28, 32)].map((x) => +x.toFixed(4)), [100, 5, 4.6, 0.7], 'lvl @28 = (lvl0 = yLo + pitch/2, pitch = 1/invPitch, vOrigin, depthFactor) — the F4 log row map');
  assert.ok(Math.abs(su[34] - 1) < 1e-6, 'dom.z @34 = the surface alpha (the same crossfade hook slot as heat)');
});

test('F6/F12 drawSurface: a 1-column or 1-row lattice draws NOTHING here (the renderer belt — mode3d routes those to the heat degrade)', () => {
  const { device, surface, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  r.beginFrame();
  r.drawSurface(cam, heatSpecOf({ values: new Float32Array(2), W: 1, H: 2 }));
  r.drawSurface(cam, heatSpecOf({ values: new Float32Array(3), W: 3, H: 1 }));
  r.endFrame();
  assert.equal(cmds.filter((c) => c.op === 'drawIndexed').length, 0, 'no mesh without at least one cell');
});

test('F6 image marks: version-keyed upload (a re-posted clone re-uploads NOTHING); prune destroys ONLY absent-from-list marks', () => {
  const { device, surface, created, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  const mark = (id, version) => ({ id, version, bitmap: { width: 8, height: 4 }, quad: [0, 0, 1, 1], opacity: 0.85, viewport: [1, 0, 1, 0] });
  r.beginFrame(); r.drawImageMark(cam, mark('logo', 1)); r.drawImageMark(cam, mark('shot', 1)); r.endFrame();
  assert.equal(created.textures.filter((t) => t.label.startsWith('image-mark-')).length, 2, 'one texture per mark');
  assert.equal(cmds.filter((c) => c.op === 'copyImage').length, 2);
  r.beginFrame(); r.drawImageMark(cam, mark('logo', 1)); r.endFrame();   // the worker clone: same id+version, fresh bitmap object
  assert.equal(cmds.filter((c) => c.op === 'copyImage').length, 2, 'an unchanged version re-uploads nothing (the clone-identity trap answered by the version key)');
  r.beginFrame(); r.drawImageMark(cam, mark('logo', 2)); r.endFrame();  // a REAL image change
  assert.equal(cmds.filter((c) => c.op === 'copyImage').length, 3, 'a version bump re-uploads');
  const logoTexes = created.textures.filter((t) => t.label === 'image-mark-logo');
  assert.equal(logoTexes[0].destroyed, true, 'the old logo texture is destroyed on the version bump');
  // prune scoping: keep 'logo' ⇒ only 'shot' dies; prune both present ⇒ no-op; empty keep ⇒ all die
  r.pruneImageMarks(['logo']);
  assert.equal(created.textures.find((t) => t.label === 'image-mark-shot').destroyed, true, 'shot (absent from keep) is released');
  assert.equal(logoTexes.at(-1).destroyed, false, 'logo (in keep) survives');
  r.pruneImageMarks(['logo']);
  assert.equal(logoTexes.at(-1).destroyed, false, 'idempotent — a second prune with the same list destroys nothing');
  r.pruneImageMarks([]);
  assert.equal(logoTexes.at(-1).destroyed, true, 'prune-to-empty (an OWNED empty/null field) releases everything');
});

test('evict (DP-4 option S): the P5/P9/P8 residents — lattice textures, surface indices, image marks, radial rings — are freed AND re-mint cleanly (P5+P9 review)', () => {
  const { device, surface, created, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  // seed every resident class the review flagged: heat lattice + LUT (up to 268 MB at the
  // 8192² ceiling), the surface index buffer (up to ~264 MB at MAX_SURFACE_CELLS), a picture
  // mark, a partition ring
  r.beginFrame();
  r.drawHeatmap(cam, heatSpecOf());
  r.drawSurface(cam, heatSpecOf({ zSpanPx: 150 }));
  r.drawImageMark(cam, { id: 'logo', version: 1, bitmap: { width: 8, height: 4 }, quad: [0, 0, 1, 1], opacity: 1, viewport: [1, 0, 1, 0] });
  r.drawRadialPartition(cam, { count: 2, bounds: new Float32Array([0, 0.5, 1]), colors: new Float32Array(8), cx: 100, cy: 100, rIn: 0, rOut: 80, startRad: -Math.PI / 2, sweepRad: Math.PI * 2 });
  // §3.4 color-by-z: the dots3d LUT resident (id-keyed like heat-lut, its own texture)
  r.drawMainMarkers3d(cam, new Float32Array(30), 1, { viewport: [1, 0, 1, 0], colorByZ: true, lut: new Uint8Array(16), lutId: 0, zSpanPx: 100 });
  r.endFrame();
  r.evict();
  assert.ok(texturesOf(created, 'heat-values').every((t) => t.destroyed), 'the value lattice is freed');
  assert.ok(texturesOf(created, 'heat-lut').every((t) => t.destroyed), 'the LUT is freed');
  assert.ok(texturesOf(created, 'dots3d-lut').every((t) => t.destroyed), 'the color-by-z LUT is freed');
  assert.ok(created.buffers.filter((b) => b.label === 'surface-indices').every((b) => b.destroyed), 'the surface index buffer is freed');
  assert.ok(created.textures.filter((t) => t.label.startsWith('image-mark-')).every((t) => t.destroyed), 'image-mark textures are freed');
  assert.ok(created.buffers.filter((b) => b.label.startsWith('radial-')).every((b) => b.destroyed), 'partition ring buffers are freed');
  // re-activation: the next FULL frame re-mints everything and RE-UPLOADS — no bind ever
  // touches a dead resource (ensureLattice resets dims/version with the texture; marks and
  // rings re-mint on Map miss)
  r.beginFrame();
  r.drawHeatmap(cam, heatSpecOf());
  r.drawSurface(cam, heatSpecOf({ zSpanPx: 150 }));
  r.drawImageMark(cam, { id: 'logo', version: 1, bitmap: { width: 8, height: 4 }, quad: [0, 0, 1, 1], opacity: 1, viewport: [1, 0, 1, 0] });
  r.drawMainMarkers3d(cam, new Float32Array(30), 1, { viewport: [1, 0, 1, 0], colorByZ: true, lut: new Uint8Array(16), lutId: 0, zSpanPx: 100 });
  r.endFrame();
  const dluts = texturesOf(created, 'dots3d-lut');
  assert.equal(dluts.length, 2, 'a fresh color-by-z LUT after evict (id-keyed re-mint on a nulled handle)');
  assert.equal(dluts.at(-1).destroyed, false);
  const vals = texturesOf(created, 'heat-values');
  assert.equal(vals.length, 2, 'a fresh value texture after evict');
  assert.equal(vals.at(-1).destroyed, false);
  assert.equal(valueWrites(cmds).length, 2, 'the SAME version re-uploads after evict (the version gate reset with the texture)');
  assert.equal(created.buffers.filter((b) => b.label === 'surface-indices').length, 2, 'a fresh index buffer (same dims, rebuilt)');
  assert.equal(created.textures.filter((t) => t.label === 'image-mark-logo' && !t.destroyed).length, 1, 'the mark re-minted');
  r.evict();
  r.evict();                                                 // idempotent — a double evict destroys nothing twice (destroy() on a dead handle would throw in the mock if re-entered on nulled state)
});


test('§3.4 color-by-z p2 MED: the dots3d uniform packs the flag and lutN EXACTLY — a flagged draw ships block[21]=1/block[22]=N, an unflagged one 0/1 (the feature-dies-silently and lutN-off-by-one mutants shipped green without this pin)', () => {
  const flagged = mockGPU();
  {
    const r = createRenderer(flagged.device, flagged.surface);
    r.beginFrame();
    r.drawMainMarkers3d(cam, new Float32Array(30), 1, { viewport: [1, 0, 1, 0], colorByZ: true, lut: new Uint8Array(16), lutId: 0, zSpanPx: 100, radiusPx: 3 });
    r.endFrame();
    const u = uWrites(flagged.writes).at(-1).data;
    assert.equal(u[21], 1, 'params2.y = the colorByZ flag (0 here = the whole feature silently dead, every gate green)');
    assert.equal(u[22], 4, 'params2.z = lutN EXACT (16 bytes / 4 texels — an off-by-one mis-maps the whole ramp)');
  }
  const plain = mockGPU();
  {
    const r = createRenderer(plain.device, plain.surface);
    r.beginFrame();
    r.drawMainMarkers3d(cam, new Float32Array(30), 1, { viewport: [1, 0, 1, 0], zSpanPx: 100, radiusPx: 3 });
    r.endFrame();
    const u = uWrites(plain.writes).at(-1).data;
    assert.equal(u[21], 0, 'unflagged = the series-colour byte-path');
    assert.equal(u[22], 1, 'the WHITE 1×1 fallback lutN');
  }
});

test('§3.4 color-by-z p2 LOW: a mid-frame arena GROW between dots3d draws re-mints the LUT bind against the GROWN buffer (the onGrow null loop is load-bearing; retire-not-destroy holds to submit)', () => {
  const { device, surface, created, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  const lut = new Uint8Array(16);
  const dots = () => r.drawMainMarkers3d(cam, new Float32Array(30), 1, { viewport: [1, 0, 1, 0], colorByZ: true, lut, lutId: 0, zSpanPx: 100 });
  r.beginFrame();
  for (let i = 0; i < 71; i++) dots();                       // 71 pushes > the 64-block cap → ONE grow mid-run
  r.endFrame();
  const arenas = created.buffers.filter((b) => b.label === 'uniform-arena');
  assert.equal(arenas.length, 2, 'the arena grew exactly once');
  const dotsBGs = cmds.filter((c) => c.op === 'setBG' && c.bg && c.bg.d && c.bg.d.label === 'dots3d-lut-bind').map((c) => c.bg);
  assert.equal(dotsBGs.length, 71, 'every draw recorded a LUT bind');
  assert.equal(new Set(dotsBGs).size, 2, 'exactly TWO bind identities — pre-grow and post-grow (the null loop re-minted ONCE, not per draw)');
  assert.equal(dotsBGs[0].d.entries[0].resource.buffer, arenas[0], 'the pre-grow bind rides the initial buffer');
  assert.equal(dotsBGs.at(-1).d.entries[0].resource.buffer, arenas[1], 'the post-grow bind rides the GROWN buffer — dropping the onGrow null loop leaves it on the retired one (stale dynamic offsets / validation error)');
  assert.equal(dotsBGs.at(-1).d.entries[1].resource.__view, 'dots3d-lut', 'the SAME resident texture rides both binds (grow re-mints the bind, never the texture)');
  assert.equal(arenas[0].destroyed, false, 'the retired buffer is ALIVE at submit (draws recorded pre-grow still reference it)');
  r.beginFrame();
  assert.equal(arenas[0].destroyed, true, 'the next frame frees the retired generation');
});

test('§3.4 color-by-z p3 LOW: a grow with TWO residents re-mints EVERY bind — the second resident drawn post-grow rides the GROWN buffer (a null-only-the-first onGrow mutant survived the single-resident grow test)', () => {
  const { device, surface, created, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  const lut = new Uint8Array(16);
  const flagged = () => r.drawMainMarkers3d(cam, new Float32Array(30), 1, { viewport: [1, 0, 1, 0], colorByZ: true, lut, lutId: 0, zSpanPx: 100 });
  const plain = () => r.drawMainMarkers3d(cam, new Float32Array(30), 1, { viewport: [1, 0, 1, 0], zSpanPx: 100 });
  r.beginFrame();
  flagged();                                                 // resident 0 minted first (values() order)
  plain();                                                   // resident −1 (WHITE) second — the mutant's null-only-first misses THIS one
  for (let i = 0; i < 65; i++) flagged();                    // 67 total pushes > the 64-block cap → grow fires mid-run
  plain();                                                   // the SECOND resident drawn POST-grow must have re-minted
  r.endFrame();
  const arenas = created.buffers.filter((b) => b.label === 'uniform-arena');
  assert.equal(arenas.length, 2, 'the arena grew exactly once');
  const dotsBGs = cmds.filter((c) => c.op === 'setBG' && c.bg && c.bg.d && c.bg.d.label === 'dots3d-lut-bind').map((c) => c.bg);
  assert.equal(dotsBGs.length, 68, 'every draw recorded a LUT bind');
  assert.notEqual(dotsBGs.at(-1), dotsBGs[1], "the −1 resident's bind RE-minted after the grow (same resident, fresh bind)");
  assert.equal(dotsBGs.at(-1).d.entries[0].resource.buffer, arenas[1], 'and it rides the GROWN buffer — nulling only the first resident leaves this one on the retired buffer with a reset-to-0 dynamic offset');
  assert.equal(dotsBGs[1].d.entries[0].resource.buffer, arenas[0], 'while its pre-grow bind rode the initial buffer');
});

test('§3.4 color-by-z (p1 F2): the dots3d LUT residents are ID-KEYED — two differing-id draws share ONE pass with zero destroys, alternation re-mints nothing, a distinct lutId gets its OWN texture', () => {
  const { device, surface, created, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  const lutA = new Uint8Array(16).fill(10);                  // 4 texels — the ramp (lutId 0)
  const lutB = new Uint8Array(32).fill(20);                  // 8 texels — a SECOND palette (lutId 1)
  const dots = (u) => r.drawMainMarkers3d(cam, new Float32Array(30), 1, { viewport: [1, 0, 1, 0], zSpanPx: 100, ...u });
  const dluts = () => created.textures.filter((t) => t.label === 'dots3d-lut');
  const dlutWrites = () => cmds.filter((c) => c.op === 'writeTexture' && c.label === 'dots3d-lut');
  // the faded morph pass: -1 WHITE (line-3D joins / an unflagged src) + the ramped tgt, ONE pass
  r.beginFrame(); dots({}); dots({ colorByZ: true, lut: lutA, lutId: 0 }); r.endFrame();
  assert.equal(dluts().length, 2, 'two residents (WHITE −1 + ramp 0)');
  assert.ok(dluts().every((t) => !t.destroyed), 'NOTHING destroyed mid-pass — the single-resident destroy-on-change freed a texture the already-recorded first bind still referenced (a submit-time validation error)');
  // the fade alternates ids every frame — zero new textures, zero re-uploads (pure cache hits;
  // the destroy pattern would thrash create/destroy/upload twice per frame for the whole fade)
  const wrote = dlutWrites().length;
  r.beginFrame(); dots({}); dots({ colorByZ: true, lut: lutA, lutId: 0 }); r.endFrame();
  assert.equal(dluts().length, 2, 'alternation re-mints nothing');
  assert.equal(dlutWrites().length, wrote, 'no re-upload on a resident hit (same id ⇒ same bytes — the heatLutFor memo contract)');
  // a DISTINCT lutId is a DISTINCT resident — kills the key-by-flag-presence-only mutant
  r.beginFrame(); dots({ colorByZ: true, lut: lutB, lutId: 1 }); r.endFrame();
  assert.equal(dluts().length, 3, 'a new lutId mints its OWN resident — the key is the ID, not the flag');
  assert.equal(dlutWrites().at(-1).w, 8, "the new resident uploaded lutB's OWN 8 texels (never lutA served under lutId 1)");
  assert.ok(dluts().every((t) => !t.destroyed), 'all three coexist until evict/dispose');
});

// ── D16 (§6.11) — the incremental lattice upload: the (gridId, writes) gate ────────────────
const polarSpec = (st) => ({
  values: st.values, W: st.W, H: st.H, gridId: st.gridId, appended: st.appended, writes: st.writes,
  headCol: st.headCol, version: st.writes, lut: new Uint8Array(16), lutId: 0,
  cx: 100, cy: 100, rIn: 0, rOut: 80, startRad: Math.PI / 2, sweepRad: -Math.PI * 2,
  lo: 0, hi: 1, alpha: 1, smooth: false, fullCircle: true,
});
const frame = (r, st) => { r.beginFrame(); r.drawPolarHeat(cam, polarSpec(st)); r.endFrame(); };

test('D16 incremental uploads: full ONCE per gridId, one strided region per append batch (live column re-shipped), TWO regions at the ring wrap, a camera frame ships ZERO bytes', () => {
  const { device, surface, created, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  const st = createLatticeStream(4, 3);
  st.appendColumn([1, 2, 3]);
  frame(r, st);
  let w = valueWrites(cmds);
  assert.equal(w.length, 1, 'first sight of the gridId = ONE full upload');
  assert.deepEqual({ w: w[0].w, h: w[0].h, x: w[0].x }, { w: 4, h: 3, x: 0 });
  frame(r, st);
  assert.equal(valueWrites(cmds).length, 1, 'an unchanged stream ships ZERO bytes on a camera frame (the writes gate)');
  st.appendColumn([4, 5, 6]);
  frame(r, st);
  w = valueWrites(cmds);
  assert.equal(w.length, 2, 'one append = one region write');
  assert.deepEqual({ x: w[1].x, w: w[1].w, h: w[1].h, offset: w[1].offset, bytesPerRow: w[1].bytesPerRow },
    { x: 0, w: 2, h: 3, offset: 0, bytesPerRow: 16 }, 'the region re-ships the then-live column 0 beside the new column 1, STRIDED straight out of the ring (offset = x0·4, bytesPerRow = W·4)');
  st.updateLastColumn([9, 9, 9]);
  frame(r, st);
  w = valueWrites(cmds);
  assert.equal(w.length, 3, 'a live tick is dirty (writes moved, appended did not)');
  assert.deepEqual({ x: w[2].x, w: w[2].w, offset: w[2].offset }, { x: 1, w: 1, offset: 4 }, 'exactly the live column re-ships');
  st.appendColumn([7, 7, 7]); st.appendColumn([8, 8, 8]);   // appended 2→4: dirty logical [1, 3], no wrap yet
  frame(r, st);
  w = valueWrites(cmds);
  assert.equal(w.length, 4, 'a contiguous batch = one region');
  assert.deepEqual({ x: w[3].x, w: w[3].w }, { x: 1, w: 3 }, 'columns [1..3] in one strided write');
  st.appendColumn([6, 6, 6]); st.appendColumn([2, 2, 2]);   // appended 4→6: dirty logical [3, 5] → physical 3 then 0..1 — the WRAP
  frame(r, st);
  w = valueWrites(cmds);
  assert.equal(w.length, 6, 'a wrapped batch = exactly TWO regions');
  assert.deepEqual({ x: w[4].x, w: w[4].w }, { x: 3, w: 1 }, 'tail region [3..3]');
  assert.deepEqual({ x: w[5].x, w: w[5].w }, { x: 0, w: 2 }, 'head region [0..1] — the wrap');
  const st2 = createLatticeStream(4, 3);
  st2.appendColumn([5, 5, 5]);
  frame(r, st2);
  w = valueWrites(cmds);
  assert.equal(w.length, 7, 'a FRESH gridId re-ships whole (per-grid identity — F8)');
  assert.deepEqual({ w: w[6].w, h: w[6].h }, { w: 4, h: 3 });
  // a batch ≥ W collapses to one full write (never W column writes; the 3-append case above
  // would ALSO have been ≥W once the live re-ship joined — full there too, by the same rule)
  for (let i = 0; i < 5; i++) st2.appendColumn([i, i, i]);
  frame(r, st2);
  w = valueWrites(cmds);
  assert.equal(w.length, 8, 'a ≥W batch is ONE full upload');
  assert.equal(w[7].w, 4);
});

// ── S3 (P4-depth): the §5.3 chart-under-glass REDIRECT riders ─────────────────────────────────
// While ON, every frame lands in post-src and reaches the swapchain through the post pass at
// AMOUNT 0 (the shader's documented pixel-identical pass-through); backdropTexture() exposes
// the scene to the compositor family. OFF = the shipped paths byte-untouched.

test('S3 redirect ON (MSAA): scene resolves to post-src; endFrame appends the AMOUNT-0 identity composite; backdropTexture = post-src', () => {
  const { device, surface, cmds, writes, created } = mockGPU();
  const r = createRenderer(device, surface);
  assert.equal(r.backdropTexture(), null, 'no texture before redirect');
  r.setRedirect(true);
  assert.equal(r.backdropTexture(), null, 'redirected but no frame yet — not-ready is NORMAL');
  r.beginFrame();
  const scene = cmds.find((c) => c.op === 'beginPass');
  assert.equal(scene.desc.colorAttachments[0].resolveTarget.__view, 'post-src', 'the scene resolves offscreen');
  assert.ok(scene.desc.depthStencilAttachment, 'the MSAA path keeps its depth attachment');
  r.endFrame();
  const passes = cmds.filter((c) => c.op === 'beginPass');
  assert.equal(passes.length, 2, 'scene pass + the identity composite');
  assert.deepEqual(passes[1].desc.colorAttachments[0].view, { v: 's' }, 'the composite lands on the swapchain');
  const draws = cmds.filter((c) => c.op === 'draw');
  assert.equal(draws.at(-1).count, 6, 'the full-screen post quad');
  const postWrite = writes.filter((w) => w.buf.label === 'post-u').at(-1);
  assert.ok(postWrite && [...postWrite.data].every((v) => v === 0), 'AMOUNT 0 — every post param zeroed (the identity contract)');
  const tex = created.textures.find((t) => t.label === 'post-src');
  assert.equal(r.backdropTexture(), tex, 'backdropTexture IS the offscreen scene');
  r.setRedirect(false);
  assert.equal(r.backdropTexture(), null, 'OFF hides it again');
});

test('S3 redirect OFF: the shipped path byte-untouched (swapchain resolve, no composite pass)', () => {
  const { device, surface, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  r.beginFrame();
  r.endFrame();
  const passes = cmds.filter((c) => c.op === 'beginPass');
  assert.equal(passes.length, 1, 'one scene pass, nothing else');
  assert.deepEqual(passes[0].desc.colorAttachments[0].resolveTarget, { v: 's' }, 'resolve straight to the swapchain');
});

test('S3 redirect ON (flat): the colour attachment IS post-src (single-sample, no depth); identity composite follows', () => {
  const { device, surface, cmds } = mockGPU();
  surface.hasMsaa = () => false;                   // the F-c2 flat default
  const r = createRenderer(device, surface);
  r.setRedirect(true);
  r.beginFrame();
  const scene = cmds.find((c) => c.op === 'beginPass');
  assert.equal(scene.desc.colorAttachments[0].view.__view, 'post-src', 'the flat scene renders INTO post-src');
  assert.equal(scene.desc.colorAttachments[0].resolveTarget, undefined, 'no resolve on the flat path');
  assert.equal(scene.desc.depthStencilAttachment, undefined, 'no depth on the flat path');
  r.endFrame();
  const passes = cmds.filter((c) => c.op === 'beginPass');
  assert.equal(passes.length, 2, 'flat scene pass + identity composite');
  assert.deepEqual(passes[1].desc.colorAttachments[0].view, { v: 's' });
});

test('S3 redirect + postParams: ONE composite with the REAL params (the redirect never doubles the post pass)', () => {
  const { device, surface, cmds, writes } = mockGPU();
  const r = createRenderer(device, surface);
  r.setRedirect(true);
  r.beginFrame({ post: { chroma: 5, scan: 0.1, vignette: 0.3, amount: 0.5 } });
  r.endFrame();
  const passes = cmds.filter((c) => c.op === 'beginPass');
  assert.equal(passes.length, 2, 'scene + ONE composite');
  const postWrite = writes.filter((w) => w.buf.label === 'post-u').at(-1);
  assert.ok(postWrite.data.some((v) => v !== 0), 'the REAL post params ride (never zeroed under an active post)');
  assert.ok(r.backdropTexture(), 'backdropTexture still exposes the scene under an active post');
});

test('S3 evict under redirect: the texture is released (backdropTexture null) until the next frame re-mints it', () => {
  const { device, surface } = mockGPU();
  const r = createRenderer(device, surface);
  r.setRedirect(true);
  r.beginFrame(); r.endFrame();
  const t0 = r.backdropTexture();
  assert.ok(t0, 'minted by the redirected frame');
  r.evict();
  assert.equal(r.backdropTexture(), null, 'deep rest freed it (the compositor falls back to acc)');
  r.beginFrame(); r.endFrame();
  const t1 = r.backdropTexture();
  assert.ok(t1 && t1 !== t0, 'the next redirected frame re-mints a FRESH texture (identity changed — the compositor cache must re-key)');
});

test('S3 freshness barrier: a STALE postTex is never served — null until a frame lands UNDER the redirect', () => {
  const { device, surface, created } = mockGPU();
  const r = createRenderer(device, surface);
  // an at-rest chart gets redirected: no frame landed in postTex yet → null (acc fallback)
  r.setRedirect(true);
  assert.equal(r.backdropTexture(), null, 'ON without a redirected frame serves NOTHING (not a stale view)');
  r.beginFrame(); r.endFrame();
  const tex = created.textures.find((t) => t.label === 'post-src');
  assert.equal(r.backdropTexture(), tex, 'the first redirected frame makes it fresh');
  // redirect OFF + a swapchain-direct frame: postTex is now STALE vs the screen
  r.setRedirect(false);
  r.beginFrame(); r.endFrame();
  r.setRedirect(true);
  assert.equal(r.backdropTexture(), null, 'a swapchain-direct frame staled postTex — the barrier hides it');
  r.beginFrame(); r.endFrame();
  assert.equal(r.backdropTexture(), tex, 'the next redirected frame re-freshens');
});

test('S3 freshness barrier: a post-FX frame COUNTS as fresh (postTex holds the latest frame either way)', () => {
  const { device, surface } = mockGPU();
  const r = createRenderer(device, surface);
  r.beginFrame({ post: { chroma: 5, amount: 0.5 } }); r.endFrame();   // the FX path landed in postTex
  r.setRedirect(true);
  assert.ok(r.backdropTexture(), 'postTex holds the latest frame — serving it is correct');
});

// ── P3-T3.b1 — flux scene primitives: pipeline states + the draw contracts ──
test('P3-T3.b1: sceneShape/sceneSeg pipeline states — premult, less-equal, NO depth write, cull none (the pfGlyph flat-mark recipe)', () => {
  const { device, surface, created } = mockGPU();
  createRenderer(device, surface);
  const premult = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' } };
  for (const label of ['scene-shape', 'scene-seg', 'scene-shape-epha', 'scene-seg-epha', 'scene-tex', 'scene-tex-ext', 'scene-mesh']) {   // purge r7 F2 : la 5e row scène (T5V.a) rejoint le loop d'état ABSOLU — le loop jumeau FLIP ne pinne que l'ÉGALITÉ twin↔parent, une dérive du parent s'y propage fidèlement (blend→opaque = halos premult sombres, gates toutes vertes sans CE pin)
    const p = created.pipelines.find((x) => x.label === label);
    assert.ok(p, `${label} built`);
    assert.equal(p.desc.depthStencil.depthCompare, 'less-equal', `${label} less-equal`);
    assert.equal(p.desc.depthStencil.depthWriteEnabled, false, `${label} never writes depth (painter's order)`);
    assert.equal(p.desc.primitive.cullMode, 'none', `${label} cull none`);
    assert.deepEqual(p.desc.fragment.targets[0].blend, premult, `${label} premultiplied`);
    const twin = created.pipelines.find((x) => x.label === `${label}-1x`);
    assert.ok(twin, `${label} has its flat1x msaa:1 twin (the scene overlay draws in β=0 flat frames)`);
    assert.equal(twin.desc.depthStencil, undefined, `${label}-1x carries NO depth (single-sample flat)`);
  }
});

test('P3-T3.b1: drawSceneShapes — uniform block 44 floats (T5.b : + anim @24..39 ; T7.f.3 : + parent @40..43) (shape @16, alphaMul @17, vp @20..23), stream 10 f32/instance (T7.d #10 +i_amp), draw(6, count)', () => {
  const { device, surface, writes } = mockGPU();
  const r = createRenderer(device, surface);
  const VP = [2, 10, 3, 20];
  const data = new Float32Array(3 * 10);
  r.beginFrame();
  r.drawSceneShapes(cam, data, 3, { shape: 4, alpha: 0.75, viewport: VP });
  r.endFrame();
  const uw = uWrites(writes); const b = uw[uw.length - 1].data;
  // (uWrites découpe l'arène coalescée en blocs de 64 floats — on asserte les SLICES, pas la longueur)
  assert.deepEqual(Array.from(b.slice(16, 20)).map((x) => +x.toFixed(4)), [4, 0.75, 0, 0], 'p0 = (shape kind, alphaMul, 0, 0)');
  assert.deepEqual(Array.from(b.slice(20, 24)).map((x) => +x.toFixed(4)), VP, 'vp @20..23 (data→px affine)');
  const up = writes.find((w) => w.buf.label === 'scene-shape-inst');
  assert.ok(up, 'the instance stream landed in the scene-shape GrowBuffer');
  assert.equal(up.data.byteLength, 3 * 10 * 4, '10 f32 per shape instance uploaded (T7.d #10 +i_amp)');
  // defaults: shape 0, alpha 1, identity vp — and count 0 = no draw, no upload
  const { device: d2, surface: s2, writes: w2 } = mockGPU();
  const r2 = createRenderer(d2, s2);
  r2.beginFrame(); r2.drawSceneShapes(cam, new Float32Array(10), 1, {}); r2.endFrame();
  const b2 = uWrites(w2).pop().data;
  assert.deepEqual(Array.from(b2.slice(16, 24)).map((x) => +x.toFixed(4)), [0, 1, 0, 0, 1, 0, 1, 0], 'defaults : disc, alpha 1, vp identity');
  const { device: d3, surface: s3, writes: w3 } = mockGPU();
  const r3 = createRenderer(d3, s3);
  r3.beginFrame(); r3.drawSceneShapes(cam, new Float32Array(0), 0, {}); r3.endFrame();
  assert.equal(w3.filter((w) => w.buf.label === 'scene-shape-inst').length, 0, 'count 0 : aucun upload, aucun draw');
});

test('P3-T3.b1: drawSceneSegs — uniform block 48 floats (T5.b anim @24..39, T6R.d anchor/mode @40..43, T7.f.3 parent @44..47) (alphaMul @16, vp @20..23), stream 9 f32/instance (T7.c #4 +i_anchor, T7.d #10 +i_amp)', () => {
  const { device, surface, writes } = mockGPU();
  const r = createRenderer(device, surface);
  r.beginFrame();
  r.drawSceneSegs(cam, new Float32Array(2 * 9), 2, { alpha: 0.5, viewport: [1, 5, 1, 7] });
  r.endFrame();
  const b = uWrites(writes).pop().data;
  assert.deepEqual(Array.from(b.slice(16, 20)).map((x) => +x.toFixed(4)), [0.5, 0, 0, 0], 'p0.x = alphaMul');
  assert.deepEqual(Array.from(b.slice(20, 24)).map((x) => +x.toFixed(4)), [1, 5, 1, 7], 'vp @20..23');
  const up = writes.find((w) => w.buf.label === 'scene-seg-inst');
  assert.ok(up && up.data.byteLength === 2 * 9 * 4, '9 f32 per segment instance uploaded (T7.c #4 +i_anchor, T7.d #10 +i_amp)');
  // défauts : alpha 1, vp IDENTITÉ (jamais l'affine nulle — un segment px s'effondrerait à l'origine)
  const { device: d2, surface: s2, writes: w2 } = mockGPU();
  const r2 = createRenderer(d2, s2);
  r2.beginFrame(); r2.drawSceneSegs(cam, new Float32Array(9), 1, {}); r2.endFrame();
  const b2 = uWrites(w2).pop().data;
  assert.deepEqual(Array.from(b2.slice(16, 24)).map((x) => +x.toFixed(4)), [1, 0, 0, 0, 1, 0, 1, 0], 'defaults segs : alpha 1, vp identite');
});

test('P3-T5.b: le COMPOSITEUR au bloc uniforme — anim @24..39 (3 slots + méta), zéros par défaut, JAMAIS d\'héritage sale', () => {
  const { device, surface, writes } = mockGPU();
  const r = createRenderer(device, surface);
  const anim = Float32Array.from({ length: 16 }, (_, k) => k + 1); // 1..16 discriminants
  r.beginFrame();
  r.drawSceneShapes(cam, new Float32Array(10), 1, { anim });
  r.drawSceneShapes(cam, new Float32Array(10), 1, {}); // SANS anim — le scratch partagé doit se re-zéroer
  r.endFrame();
  const uw = uWrites(writes);
  const withA = uw[uw.length - 2].data;
  const without = uw[uw.length - 1].data;
  assert.deepEqual(Array.from(withA.slice(24, 40)), Array.from(anim), 'les 16 floats anim @24..39 (3 slots {sel, K, clock, stag} + {targetRow, mask, 0, 0})');
  assert.deepEqual(Array.from(without.slice(24, 40)), new Array(16).fill(0), 'sans u.anim : ZÉROS écrits — le scratch est PARTAGÉ, l\'héritage du draw précédent serait un programme fantôme');
  // seg porte le même bloc (tex/mesh par le même setAnim — symétrie du contrat)
  const { device: d2, surface: s2, writes: w2 } = mockGPU();
  const r2 = createRenderer(d2, s2);
  r2.beginFrame();
  r2.drawSceneSegs(cam, new Float32Array(9), 1, { anim });
  r2.endFrame();
  assert.deepEqual(Array.from(uWrites(w2).pop().data.slice(24, 40)), Array.from(anim), 'segs : anim @24..39 aussi');
});

test('P3-T3.b2: drawSceneTex mode SDF (p0.y) + drawSceneMesh — layouts uniformes, 2 streams mesh, no-op sans texture/counts', () => {
  const { device, surface, writes } = mockGPU();
  const r = createRenderer(device, surface);
  const tex = device.createTexture({ size: [4, 4], format: 'rgba8unorm', usage: 4 | 2 });
  r.beginFrame();
  r.drawSceneTex(cam, new Float32Array(10), 1, { texture: tex, mode: 1, alpha: 0.8, viewport: [2, 1, 3, 4] });
  r.endFrame();
  const b = uWrites(writes).pop().data;
  assert.deepEqual(Array.from(b.slice(16, 24)).map((x) => +x.toFixed(4)), [0.8, 1, 0, 0, 2, 1, 3, 4], 'p0 = (alphaMul, mode SDF), vp @20');
  // mesh : 2 streams (verts + instances), draw(vertCount, instCount)
  const { device: d2, surface: s2, writes: w2 } = mockGPU();
  const r2 = createRenderer(d2, s2);
  r2.beginFrame();
  r2.drawSceneMesh(cam, new Float32Array(6 * 2), 6, new Float32Array(2 * 5), 2, { alpha: 0.5 });
  r2.endFrame();
  const b2 = uWrites(w2).pop().data;
  assert.deepEqual(Array.from(b2.slice(16, 24)).map((x) => +x.toFixed(4)), [0.5, 0, 0, 0, 1, 0, 1, 0], 'mesh : alphaMul @16, vp identité');
  assert.ok(w2.find((w) => w.buf.label === 'scene-mesh-verts')?.data.byteLength === 6 * 2 * 4, 'stream de sommets 2 f32/vert');
  assert.ok(w2.find((w) => w.buf.label === 'scene-mesh-inst')?.data.byteLength === 2 * 5 * 4, 'stream d\'instances 5 slots (T7.c #3 +i_scale)');
  // no-op sûrs : texture absente / counts 0
  const { device: d3, surface: s3, writes: w3 } = mockGPU();
  const r3 = createRenderer(d3, s3);
  r3.beginFrame();
  r3.drawSceneTex(cam, new Float32Array(10), 1, {});
  r3.drawSceneMesh(cam, new Float32Array(0), 0, new Float32Array(0), 0, {});
  r3.endFrame();
  assert.equal(w3.filter((w) => String(w.buf.label).startsWith('scene-')).length, 0, 'no-op : zéro upload');
});

test('TEXT-UNIFY S-A: drawText — p0 = (alphaMul, mode, sdfRamp, 0) + vp @20, anim ZEROED @24..39, text-inst count·10, texGroupFor bind group CACHED per texture, no-op sûrs (p1 MED-2)', () => {
  const { device, surface, writes, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  const tex = device.createTexture({ size: [4, 4], format: 'r8unorm', usage: 4 | 2 });
  r.beginFrame();
  r.drawText(new Float32Array(20), 2, { texture: tex, mode: 1, sdfRamp: 16, alpha: 0.8, viewport: [2, 1, 3, 4], pixelMatrix: Float32Array.from({ length: 16 }, (_, i) => i + 1) });
  r.drawText(new Float32Array(10), 1, { texture: tex, pixelMatrix: Float32Array.from({ length: 16 }, () => 0) });
  r.endFrame();
  const ub = uWrites(writes);
  const b = ub[0].data;
  assert.deepEqual(Array.from(b.slice(0, 16)), Array.from({ length: 16 }, (_, i) => i + 1), 'S-E: the REQUIRED pixelMatrix lands verbatim in block[0..15] (no camera fallback exists anymore)');
  assert.deepEqual(Array.from(b.slice(16, 24)).map((x) => +x.toFixed(4)), [0.8, 1, 16, 0, 2, 1, 3, 4], 'p0 = (alphaMul, mode SDF, sdfRamp, 0), vp @20 — a mode↔ramp swap or a dropped vp dies here');
  assert.deepEqual(Array.from(b.slice(24, 40)), new Array(16).fill(0), 'anim lanes ZEROED @24..39 (the kernel declares them inert — the 40-float parity block)');
  const b2 = ub[1].data;
  assert.deepEqual(Array.from(b2.slice(16, 24)).map((x) => +x.toFixed(4)), [1, 0, 0, 0, 1, 0, 1, 0], 'defaults: alpha 1, mode 0 RUN, ramp 0, identity vp');
  const w = writes.find((x) => String(x.buf.label) === 'text-inst');
  assert.ok(w, 'the text-inst stream uploaded');
  assert.equal(w.data.byteLength, 2 * 10 * 4, 'count·10 floats (TEXT_FLOATS = the sceneTexInst layout — a count·9 mutant dies here)');
  assert.deepEqual(cmds.filter((c) => c.op === 'setPipeline').map((c) => c.label), ['text', 'text'], 'the text pipeline bound');
  const bgs = cmds.filter((c) => c.op === 'setBG' && c.i === 1).map((c) => c.bg);
  assert.equal(bgs.length, 2, '2 draws ⇒ 2 setBindGroup(1) — a dropped group(1) dies here');
  assert.equal(bgs[0], bgs[1], 'texGroupFor CACHES per texture (identity WeakMap — the sceneTex sharing, NOT the per-call ext discipline)');
  // no-op safety: missing texture / zero count upload nothing
  const { device: d3, surface: s3, writes: w3 } = mockGPU();
  const r3 = createRenderer(d3, s3);
  r3.beginFrame();
  r3.drawText(new Float32Array(0), 0, { texture: { t: 1 }, pixelMatrix: new Float32Array(16) });
  r3.drawText(new Float32Array(10), 1, { pixelMatrix: new Float32Array(16) });
  r3.drawText(new Float32Array(10), 1, { texture: { t: 1 } });   // S-E: NO pixelMatrix -> defensive no-op (the required-matrix guard)
  r3.endFrame();
  assert.equal(w3.filter((x) => String(x.buf.label) === 'text-inst').length, 0, 'no-op: zero uploads without texture/count/pixelMatrix');
});

test('TEXT-UNIFY S-B.2: drawTextLabels — fonts gate (node default NOT-ready → no-op), lazy atlas+prebake, per-page draws via the text pipeline on the eager stream, evict disposes the atlas (p1 MED-2 sibling)', () => {
  // stub the browser rasterizer for the engine atlas (node has no OffscreenCanvas):
  // deterministic metrics, full-coverage alpha — the atlas/packer math is what's under test.
  const G = globalThis;
  const prevOC = G.OffscreenCanvas;
  G.OffscreenCanvas = class {
    constructor(w, h) { this.width = w; this.height = h; }
    getContext() {
      return {
        font: '', textBaseline: '', fillStyle: '',
        measureText: (t) => ({ width: [...t].length * 6, actualBoundingBoxLeft: 0, actualBoundingBoxRight: Math.max(1, [...t].length * 6), actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
        clearRect: () => {}, fillText: () => {},
        getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) }),
      };
    }
  };
  try {
    const { device, surface, created, writes, cmds } = mockGPU();
    surface.dpr = () => 2;
    const r = createRenderer(device, surface);
    const labels = [{ text: '42', x: 10, y: 20, sizePx: 11, color: 0xffffffff }];
    r.beginFrame(); r.drawTextLabels(cam, labels); r.endFrame();
    assert.equal(cmds.filter((c) => c.op === 'setPipeline' && c.label === 'text').length, 0, 'fonts NOT ready (the node/worker default) → clean no-op, zero draws');
    r.setTextFontsReady(true);
    r.beginFrame(); r.drawTextLabels(cam, labels); r.endFrame();
    assert.equal(cmds.filter((c) => c.op === 'setPipeline' && c.label === 'text').length, 1, 'ready → ONE per-page draw through the text pipeline');
    // p1 LOW-3e — the chrome-text scissor: FULL attachment precedes the text draw (labels
    // paint the gutters/strips, never plot-clipped; inside a region cell the scissor
    // stays the cell — the p1 LOW-5 bound, activeCellRect arm).
    const textPipeIdx = cmds.findIndex((c) => c.op === 'setPipeline' && c.label === 'text');
    const lastScissor = cmds.slice(0, textPipeIdx).reverse().find((c) => c.op === 'setScissor');
    assert.ok(lastScissor && lastScissor.x === 0 && lastScissor.y === 0 && lastScissor.w === 800 && lastScissor.h === 400, 'full-attachment scissor set before the text draw');
    const w = writes.find((x) => String(x.buf.label) === 'text-inst');
    assert.ok(w, 'page 0 rides the REGISTERED eager text stream (the AA-QUAD registry lesson)');
    assert.equal(w.data.byteLength, 2 * 10 * 4, 'two digit quads × TEXT_FLOATS');
    const atlasPages = created.textures.filter((t) => t.label === 'engine-text-atlas');
    assert.ok(atlasPages.length >= 1, 'the atlas page minted lazily on first ready use');
    r.evict();
    assert.ok(atlasPages.every((t) => t.destroyed), 'evict disposes the atlas pages (deep rest)');
  } finally {
    if (prevOC === undefined) delete G.OffscreenCanvas; else G.OffscreenCanvas = prevOC;
  }
});

test('TEXT-UNIFY S-C: chrome text draws through the PIXEL-ORTHO matrix (css·2d/W_backing), NEVER the flat camera — the fractional-dpr y-drift class (bake-off dpr 1.25: strip −40% edge energy) stays closed', () => {
  const G = globalThis;
  const prevOC = G.OffscreenCanvas;
  G.OffscreenCanvas = class {
    constructor(w, h) { this.width = w; this.height = h; }
    getContext() {
      return {
        font: '', textBaseline: '', fillStyle: '',
        measureText: (t) => ({ width: [...t].length * 6, actualBoundingBoxLeft: 0, actualBoundingBoxRight: Math.max(1, [...t].length * 6), actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
        clearRect: () => {}, fillText: () => {},
        getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) }),
      };
    }
  };
  try {
    const { device, surface, writes, cmds } = mockGPU();
    surface.dpr = () => 1.25;                       // the fractional-dpr regime that exposed the drift
    const r = createRenderer(device, surface);
    r.setTextFontsReady(true);
    r.beginFrame(); r.drawTextLabels(cam, [{ text: '42', x: 10, y: 20, sizePx: 11, color: 0xffffffff }]); r.endFrame();
    const textPipeIdx = cmds.findIndex((c) => c.op === 'setPipeline' && c.label === 'text');
    assert.ok(textPipeIdx >= 0, 'the text draw happened');
    const ub = uWrites(writes);
    const m = ub[ub.length - 1].data;               // the text draw's uniform block
    const ct = surface.targetSize();                // mock backing 800×400
    assert.ok(Math.abs(m[0] - (2 * 1.25) / ct.width) < 1e-7, 'matrix col0.x = 2d/W_backing (pixel-exact css→device, no camera/box rounding)');
    assert.ok(Math.abs(m[5] - (-2 * 1.25) / ct.height) < 1e-7, 'matrix col1.y = −2d/H_backing');
    assert.equal(m[12], -1, 'translate x = −1 (css origin → NDC left edge)');
    assert.equal(m[13], 1, 'translate y = +1 (css origin → NDC top edge)');
    assert.notEqual(m[0], cam.matrix()[0], 'NOT the flat camera matrix — the chrome lane is pixel-orthographic by contract');
  } finally {
    if (prevOC === undefined) delete G.OffscreenCanvas; else G.OffscreenCanvas = prevOC;
  }
});

test('TEXT-UNIFY S-D.1: inside a region cell the text pixel-ortho scales by the CELL dims — the viewport IS the cell rect (device = r.x + round(x·d)); full-attachment path unchanged; cell scissor holds', () => {
  const G = globalThis;
  const prevOC = G.OffscreenCanvas;
  G.OffscreenCanvas = class {
    constructor(w, h) { this.width = w; this.height = h; }
    getContext() {
      return {
        font: '', textBaseline: '', fillStyle: '',
        measureText: (t) => ({ width: [...t].length * 6, actualBoundingBoxLeft: 0, actualBoundingBoxRight: Math.max(1, [...t].length * 6), actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
        clearRect: () => {}, fillText: () => {},
        getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) }),
      };
    }
  };
  try {
    const { device, surface, writes, cmds } = mockGPU();
    surface.dpr = () => 2;
    const r = createRenderer(device, surface);
    r.setTextFontsReady(true);
    r.region([{ id: 'a', rect: { x: 100, y: 50, w: 200, h: 150 } }]);
    r.beginFrame();
    r.setRegion('a');
    r.drawTextLabels(cam, [{ text: '42', x: 10, y: 20, sizePx: 11, color: 0xffffffff }]);
    r.setRegion(null);
    r.drawTextLabels(cam, [{ text: '42', x: 10, y: 20, sizePx: 11, color: 0xffffffff }]);
    r.endFrame();
    const ub = uWrites(writes);
    const mCell = ub[ub.length - 2].data, mFull = ub[ub.length - 1].data;
    assert.ok(Math.abs(mCell[0] - (2 * 2) / 200) < 1e-7, 'cell draw: [0] = 2d/cellW (NDC spans the cell viewport)');
    assert.ok(Math.abs(mCell[5] - (-2 * 2) / 150) < 1e-7, 'cell draw: [5] = −2d/cellH');
    assert.ok(Math.abs(mFull[0] - (2 * 2) / 800) < 1e-7, 'full-attachment draw: [0] = 2d/W_backing (unchanged)');
    assert.ok(Math.abs(mFull[5] - (-2 * 2) / 400) < 1e-7, 'full-attachment draw: [5] = −2d/H_backing');
    const textPipes = cmds.map((c, i) => ({ c, i })).filter((x) => x.c.op === 'setPipeline' && x.c.label === 'text');
    const scBefore = (idx) => cmds.slice(0, idx).reverse().find((c) => c.op === 'setScissor');
    const s1 = scBefore(textPipes[0].i);
    assert.deepEqual({ x: s1.x, y: s1.y, w: s1.w, h: s1.h }, { x: 100, y: 50, w: 200, h: 150 }, 'cell text draw scissored to the cell rect (the S-B p1 LOW-5 arm — labels never leak across siblings)');
  } finally {
    if (prevOC === undefined) delete G.OffscreenCanvas; else G.OffscreenCanvas = prevOC;
  }
});

test('TEXT-UNIFY S-C LOW-1: dispose() frees the chrome text atlas — an ACTIVE destroy (unregister → dispose, no evict) must not leak R8 pages on the shared device', () => {
  const G = globalThis;
  const prevOC = G.OffscreenCanvas;
  G.OffscreenCanvas = class {
    constructor(w, h) { this.width = w; this.height = h; }
    getContext() {
      return {
        font: '', textBaseline: '', fillStyle: '',
        measureText: (t) => ({ width: [...t].length * 6, actualBoundingBoxLeft: 0, actualBoundingBoxRight: Math.max(1, [...t].length * 6), actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
        clearRect: () => {}, fillText: () => {},
        getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) }),
      };
    }
  };
  try {
    const { device, surface, created } = mockGPU();
    surface.dpr = () => 2;
    const r = createRenderer(device, surface);
    r.setTextFontsReady(true);
    r.beginFrame(); r.drawTextLabels(cam, [{ text: '42', x: 10, y: 20, sizePx: 11, color: 0xffffffff }]); r.endFrame();
    const atlasPages = created.textures.filter((t) => t.label === 'engine-text-atlas');
    assert.ok(atlasPages.length >= 1, 'the atlas page exists before dispose (the leak precondition)');
    r.dispose();
    assert.ok(atlasPages.every((t) => t.destroyed), 'dispose() destroys the atlas pages exactly like evict() — no per-canvas texture outlives its renderer on the shared device');
  } finally {
    if (prevOC === undefined) delete G.OffscreenCanvas; else G.OffscreenCanvas = prevOC;
  }
});

test('T7EK: drawSceneSegs/Mesh/Tex/TexExt — u.mixB → p0.z/w (word 18/19) via pokeU32 en BIT-COPY ; absent ⇒ 0 (byte-identique au monde non-mix)', () => {
  // colorMix (#8) B / fade-OUT (#9) base voyagent en u32 LE dans p0.z/w — posés APRÈS le push
  // par pokeU32 (BIT-COPY, jamais un hop f32 qui canonicaliserait un pattern NaN, p.ex. bleu
  // opaque 0xFFFF0000). Le patron EXACT de drawSceneShapes, étendu aux 4 kernels de peinture.
  const B = [0xffff0000 >>> 0, 0x3f800000];   // ⑨ pattern NaN f32 (mix) + bits f32 de 1.0 (fade-OUT base) — un round-trip f32 les casserait
  const zwOf = (b) => { const uu = new Uint32Array(b.buffer); return [uu[18], uu[19]]; };
  const draw = (fn) => { const { device, surface, writes } = mockGPU(); const r = createRenderer(device, surface); r.beginFrame(); fn(r); r.endFrame(); return uWrites(writes).pop().data; };
  // seg (push 44) — p0.z/w = mixB EXACTS ; le pattern NaN SURVIT (preuve pokeU32 bit-copy)
  assert.deepEqual(zwOf(draw((r) => r.drawSceneSegs(cam, new Float32Array(9), 1, { mixB: Uint32Array.from(B) }))), B, 'seg : p0.z/w = mixB bit-exact (NaN-pattern intact)');
  // mesh (push 40)
  assert.deepEqual(zwOf(draw((r) => r.drawSceneMesh(cam, new Float32Array(6 * 2), 6, new Float32Array(2 * 5), 2, { mixB: Uint32Array.from(B) }))), B, 'mesh : p0.z/w = mixB bit-exact');
  // tex (push 40) — mode 0, p0.z/w libres
  { const { device, surface, writes } = mockGPU(); const r = createRenderer(device, surface); const tex = device.createTexture({ size: [4, 4], format: 'rgba8unorm', usage: 4 | 2 }); r.beginFrame(); r.drawSceneTex(cam, new Float32Array(10), 1, { texture: tex, mixB: Uint32Array.from(B) }); r.endFrame(); assert.deepEqual(zwOf(uWrites(writes).pop().data), B, 'tex : p0.z/w = mixB bit-exact'); }
  // texExt (push 40) — p0.z/w libres (p0.y=0)
  { const { device, surface, writes } = mockGPU(); const r = createRenderer(device, surface); r.beginFrame(); r.drawSceneTexExt(cam, new Float32Array(10), 1, { externalTexture: { __externalTexture: true }, mixB: Uint32Array.from(B) }); r.endFrame(); assert.deepEqual(zwOf(uWrites(writes).pop().data), B, 'texExt : p0.z/w = mixB bit-exact'); }
  // BYTE-IDENTITÉ : sans mixB, p0.z/w = 0 (le pokeU32 n'est pas appelé — le monde non-mix inchangé)
  const noSeg = draw((r) => r.drawSceneSegs(cam, new Float32Array(9), 1, {}));
  assert.deepEqual(zwOf(noSeg), [0, 0], 'seg sans mixB : p0.z/w = 0 (byte-identique)');
  const noMesh = draw((r) => r.drawSceneMesh(cam, new Float32Array(6 * 2), 6, new Float32Array(2 * 5), 2, {}));
  assert.deepEqual(zwOf(noMesh), [0, 0], 'mesh sans mixB : p0.z/w = 0 (byte-identique)');
});

test('T7EC: drawSceneShapes — u.auxB → animMeta.w (word 39) via pokeU32 en BIT-COPY ; absent ⇒ 0 (byte-identique au monde non-aux)', () => {
  // T7.e (dernier volet) — la base aux d'un fade(mix) / sweep-du-t-de-mix (deux unorm16 packées,
  // .x fill / .y stroke) voyage en u32 dans animMeta.w (float 39, spare), posée APRÈS le push par
  // pokeU32 (BIT-COPY) — le patron du mixB p0.z/w [18/19] étendu à la base aux. Miroir de T7EK.
  const AUX = (13107 | (52428 << 16)) >>> 0;   // round(0.2·65535) | round(0.8·65535)<<16 — deux moitiés unorm16 distinctes
  const w39Of = (b) => new Uint32Array(b.buffer)[39];
  const draw = (fn) => { const { device, surface, writes } = mockGPU(); const r = createRenderer(device, surface); r.beginFrame(); fn(r); r.endFrame(); return uWrites(writes).pop().data; };
  // shapes (push 40) — animMeta.w[39] = auxB EXACT (round-trip bit-copy, jamais un hop f32)
  assert.equal(w39Of(draw((r) => r.drawSceneShapes(cam, new Float32Array(10), 1, { auxB: AUX }))), AUX, 'shapes : animMeta.w[39] = auxB bit-exact');
  // BYTE-IDENTITÉ : sans auxB, word 39 = 0 (le pokeU32 n'est pas appelé — le monde non-aux inchangé)
  assert.equal(w39Of(draw((r) => r.drawSceneShapes(cam, new Float32Array(10), 1, {}))), 0, 'shapes sans auxB : animMeta.w[39] = 0 (byte-identique)');
});

test('T5V.a: drawSceneTexExt — layout uniform drawSceneTex VERBATIM (p0.y=0), bind group PAR APPEL jamais caché, sampler dédié sans mipmap, no-op sûrs', () => {
  const { device, surface, writes, cmds } = mockGPU();
  const r = createRenderer(device, surface);
  const et = { __externalTexture: true };   // GPUExternalTexture NEUTRE — le renderer ne l'inspecte jamais (aveugle à flux/DOM)
  const anim16 = Float32Array.from({ length: 16 }, (_, i) => i + 1);
  r.beginFrame();
  r.drawSceneTexExt(cam, new Float32Array(10), 1, { externalTexture: et, alpha: 0.8, viewport: [2, 1, 3, 4] });
  r.drawSceneTexExt(cam, new Float32Array(10), 1, { externalTexture: et, alpha: 0.8, viewport: [2, 1, 3, 4] });
  r.drawSceneTexExt(cam, new Float32Array(10), 1, { externalTexture: et, anim: anim16 });   // purge r1 (sondes A) : défauts producteur + recopie anim
  r.endFrame();
  const ub = uWrites(writes);
  const b = ub[1].data;
  assert.deepEqual(Array.from(b.slice(16, 24)).map((x) => +x.toFixed(4)), [0.8, 0, 0, 0, 2, 1, 3, 4], 'p0 = (alphaMul, 0 — JAMAIS un mode SDF côté ext), vp @20 (le layout drawSceneTex verbatim)');
  assert.deepEqual(Array.from(b.slice(24, 40)), new Array(16).fill(0), 'anim absent ⇒ 16 zéros @24..39 (le défaut inerte T5.b)');
  const b3 = ub[2].data;   // purge r1 A-INFO-3 : les deux sondes vierges d'A fermées côté ext
  assert.equal(b3[16], 1, 'alpha ABSENT ⇒ défaut 1 (un défaut 0 rendrait la vidéo invisible en silence)');
  assert.deepEqual(Array.from(b3.slice(24, 40)), Array.from(anim16), 'anim FOURNI ⇒ recopié VERBATIM @24..39 (l\'assertion 16-zéros n\'est plus vacueuse à un drop-de-producteur)');
  assert.deepEqual(cmds.filter((c) => c.op === 'setPipeline').map((c) => c.label), ['scene-tex-ext', 'scene-tex-ext', 'scene-tex-ext'], 'pipeline scene-tex-ext (MSAA main à hasMsaa — pick route le flat1x en frame flat)');
  const bgs = cmds.filter((c) => c.op === 'setBG' && c.i === 1).map((c) => c.bg);
  assert.equal(bgs.length, 3, '3 draws ⇒ 3 setBindGroup(1)');
  assert.notEqual(bgs[0], bgs[1], 'bind group CRÉÉ PAR APPEL — jamais caché (une GPUExternalTexture EXPIRE en fin de tâche ; le « par frame borné » du brief V5)');
  assert.equal(bgs[0].d.layout.d.label, 'scene-tex-ext', 'purge r3 M-V3 : le bind group est créé sur le layout EXT (un layout texture_2d serait rejeté au bind réel — le mock ne valide pas layout⇄entries, le pin si)');
  assert.equal(bgs[0].d.entries[0].resource, et, 'entrée 0 = la GPUExternalTexture ELLE-MÊME (jamais un createView)');
  assert.equal(bgs[0].d.entries[1].resource.d.label, 'scene-tex-ext-linear', 'sampler dédié ext');
  assert.equal(bgs[0].d.entries[1].resource.d.mipmapFilter, undefined, 'sampler ext SANS mipmapFilter (une texture externe n\'a pas de mips — le trilinéaire sceneTex serait illégal au bind)');
  assert.equal(bgs[0].d.entries[1].resource.d.magFilter, 'linear', 'purge r4 M-V5 : magFilter linear ÉPINGLÉ (nearest = vidéo pixellisée au scale — contrat qualité sans backstop oracle)');
  assert.equal(bgs[0].d.entries[1].resource.d.minFilter, 'linear', 'minFilter linear épinglé');
  // purge r5 (C1/C2 — la 11e ref d'A-r5 : la GRANULARITÉ SOUS-CHAMP de ⑦) : tout champ
  // que le GPU VALIDE porte son pin — les binding des entries doivent matcher le layout
  // (@binding(0) externalTexture, @binding(1) sampler), sinon createBindGroup REJETTE au
  // réel (bind group invalide ⇒ draw tombe, zéro pixel — silencieux au mock sans ces pins).
  assert.equal(bgs[0].d.entries.length, 2, 'exactement 2 entries au bind group ext');
  assert.equal(bgs[0].d.entries[0].binding, 0, 'entry 0 @binding(0) = la texture externe (mismatch layout⇄entry = rejet au réel)');
  assert.equal(bgs[0].d.entries[1].binding, 1, 'entry 1 @binding(1) = le sampler');
  assert.deepEqual(bgs[0].d.entries[1].resource.d, { magFilter: 'linear', minFilter: 'linear', label: 'scene-tex-ext-linear' }, 'descripteur du sampler TOTAL — ferme TOUS les sous-champs (addressMode/compare/lod ABSENTS = défauts ; un compare ajouté ferait un comparison-sampler illégal sur texture externe)');
  // purge r4 M-V4 : la QUEUE D'ÉMISSION — chaque appel émet SON draw ; le slot 1 lie LE
  // stream ext (1er = le stream caché, 2e/3e = reroute arène, l'alias-guard §2.6 documenté).
  assert.deepEqual(cmds.filter((c) => c.op === 'draw').map((d) => [d.count, d.inst]), [[6, 1], [6, 1], [6, 1]], 'ÉMISSION : 3 appels ⇒ 3 draws de 6 sommets × 1 instance (un draw droppé = vidéo jamais peinte, silencieux au mock sans ce pin)');
  assert.deepEqual(cmds.filter((c) => c.op === 'setVB' && c.slot === 1).map((c) => [c.buf.label, c.offset]), [['scene-tex-ext-inst', 0], ['vertex-arena', 0], ['vertex-arena', 40]], 'slot 1 : 1er bind = le stream ext @0, 2e/3e = reroute arène @0/@40 (alias-guard §2.6 — l\'OFFSET propagé est épinglé, purge r5)');
  // anticipation post-r4 (checklist ⑦ close — énumération TOTALE des refs GPU du chemin) :
  assert.deepEqual(Array.from(b.slice(0, 16)), cam.matrix(), 'la MATRICE caméra @0..15 (un setMat droppé servirait la matrice du draw précédent)');
  assert.deepEqual(cmds.filter((c) => c.op === 'setBG' && c.i === 0).map((c) => c.dyn), [[0], [256], [512]], 'chaque draw lie SON offset d\'arène (un [0] figé servirait l\'uniforme du 1er draw aux trois)');
  assert.equal(writes.find((w) => w.buf.label === 'scene-tex-ext-inst')?.data.byteLength, 10 * 4, 'stream dédié scene-tex-ext-inst, 10 f32/instance (layout sceneTexInst PARTAGÉ)');
  assert.equal(cmds.find((c) => c.op === 'setVB' && c.slot === 0).buf.label, 'particle-quad', 'template ±1 PARTAGÉ (particleQuad — un autre quad statique dégénérerait le quad vidéo)');
  // no-op sûrs : externalTexture absente / count 0 — zéro bind, zéro upload, jamais un crash
  const { device: d3, surface: s3, writes: w3, cmds: c3 } = mockGPU();
  const r3 = createRenderer(d3, s3);
  r3.beginFrame();
  r3.drawSceneTexExt(cam, new Float32Array(10), 1, {});
  r3.drawSceneTexExt(cam, new Float32Array(0), 0, { externalTexture: et });
  r3.endFrame();
  assert.equal(w3.filter((w) => String(w.buf.label).startsWith('scene-')).length, 0, 'no-op : zéro upload');
  assert.equal(c3.filter((c) => c.op === 'setPipeline').length, 0, 'no-op : zéro pipeline lié');
  // purge r3 M-V1 : le routage FLAT devient EXERCÉ — la claim « pick route le flat1x en
  // frame flat » n'est plus vacueuse. C'est LE chemin de prod (β=0 = releaseMsaa au mount),
  // et l'oracle ne peut PAS le backstopper côté ext (aucune source fabricable en Dawn —
  // le jumeau tex, lui, est gardé par la scène flux-scene-tex-flat, prouvé A-r3).
  const { device: d5, surface: s5, cmds: c5 } = mockGPU();
  s5.hasMsaa = () => false;
  const r5 = createRenderer(d5, s5);
  r5.beginFrame();
  r5.drawSceneTexExt(cam, new Float32Array(10), 1, { externalTexture: et });
  r5.endFrame();
  assert.deepEqual(c5.filter((c) => c.op === 'setPipeline').map((c) => c.label), ['scene-tex-ext-1x'], 'frame FLAT (hasMsaa=false) ⇒ le jumeau flat1x scene-tex-ext-1x — un pick droppé lierait le pipeline msaa:4 dans l\'attachement single-sample (Invalid CommandBuffer au réel)');
  // purge r4 M-V4 (suite) : count>1 — le ×N d'instances vidéo, émission et upload exacts.
  const { device: d6, surface: s6, writes: w6, cmds: c6 } = mockGPU();
  const r6 = createRenderer(d6, s6);
  const data6 = new Float32Array(20);
  r6.beginFrame();
  r6.drawSceneTexExt(cam, data6, 2, { externalTexture: et });
  r6.endFrame();
  assert.deepEqual(c6.filter((c) => c.op === 'draw').map((d) => [d.count, d.inst, d.first, d.firstInst]), [[6, 2, 0, 0]], 'count=2 ⇒ draw(6, 2) exact (inst=0/demi-quad/sur-draw = zéro pixel ou Invalid CommandBuffer au réel)');
  assert.equal(w6.find((w) => w.buf.label === 'scene-tex-ext-inst')?.data.byteLength, 20 * 4, 'count=2 ⇒ 2×10 f32 uploadés');
  assert.equal(c6.filter((c) => c.op === 'setBG' && c.i === 0 && c.dyn).length, 1, 'l\'uniforme dynamique groupe 0 est LIÉ au pass (écrit à l\'arène ne suffit pas)');
  // purge r5 C4 : la PROPRIÉTÉ-TITRE zéro-copie — frame 2 à upload:'skip' = ZÉRO octet
  // d'instance re-streamé, le draw émet quand même, et le bind group ext se RE-CRÉE
  // (la GPUExternalTexture de la frame 2 est un objet neuf — jamais de cache sous skip).
  r6.beginFrame();
  r6.drawSceneTexExt(cam, data6, 2, { externalTexture: { __externalTexture: 2 }, upload: 'skip' });
  r6.endFrame();
  assert.equal(w6.filter((w) => w.buf.label === 'scene-tex-ext-inst').length, 1, 'frame 2 skip ⇒ AUCUN ré-upload du stream (les 10 f32 stables — le zéro-copie du contrat §2)');
  assert.deepEqual(c6.filter((c) => c.op === 'draw').map((d) => [d.count, d.inst]), [[6, 2], [6, 2]], 'le draw émet aussi sous skip');
  assert.equal(c6.filter((c) => c.op === 'setBG' && c.i === 1).length, 2, 'le bind group ext se re-crée à CHAQUE frame, skip compris');
});

test('T5V.a: la row sceneTexExt SOUDE le layout externalTexture au pipeline construit (kernel⇄BGL⇄row — un mismatch paierait un rejet Dawn à la création)', () => {
  const { device, surface, created } = mockGPU();
  createRenderer(device, surface);
  assert.equal(KERNELS.sceneTexExt.bgl, 'uniformTexExt', 'kernel soudé au BGL ext (bgl uniformTex = mismatch texture_2d⇄texture_external à la création)');
  const p = pipeOf(created, 'scene-tex-ext');
  const bgls = p.desc.layout.d.bindGroupLayouts;
  assert.equal(bgls.length, 2, 'group(0) uniforme dynamique partagé + group(1) ext');
  assert.ok(bgls[1].d.entries[0].externalTexture, 'group(1) binding 0 = externalTexture (jamais une texture float)');
  assert.equal(bgls[1].d.entries[1].sampler?.type, 'filtering', 'group(1) binding 1 = sampler filtering');
  assert.equal(bgls[1].d.label, 'scene-tex-ext', 'le BGL DÉDIÉ (jamais le sceneTexBindGroupLayout texture_2d)');
  const twin = pipeOf(created, 'scene-tex-ext-1x');
  assert.equal(twin.desc.layout, p.desc.layout, 'jumeau flat1x : MÊME pipeline layout (identité — la dérivation partage layoutFor)');
});

test('T7.f.3: u.parent → block @40..43 (seg @44..47, APRÈS anchor) en f32 direct AVANT le push ; absent ⇒ 4 zéros (scratch réutilisé — jamais l\'héritage sale)', () => {
  // Le P de l'affine-conteneur voyage en f32 px PLEINS (jamais pokeU32 — P n'est pas un motif
  // NaN) ; TOUJOURS écrit (le scratch `block` est partagé : absent = zéros, pas le P du draw
  // précédent). parent = 0 + aucun slot ch12/13 ⇒ containerAffine = identité (byte-identique).
  const P = Float32Array.of(160.5, 220.25, 0, 0);
  const draw = (fn) => { const { device, surface, writes } = mockGPU(); const r = createRenderer(device, surface); r.beginFrame(); fn(r); r.endFrame(); return uWrites(writes); };
  // shapes (push 44) — parent @40..43
  const bS = draw((r) => { r.drawSceneShapes(cam, new Float32Array(10), 1, { parent: P }); r.drawSceneShapes(cam, new Float32Array(10), 1, {}); });
  assert.deepEqual(Array.from(bS[bS.length - 2].data.slice(40, 44)), [160.5, 220.25, 0, 0], 'shapes : parent @40..43 (f32 direct)');
  assert.deepEqual(Array.from(bS[bS.length - 1].data.slice(40, 44)), [0, 0, 0, 0], 'shapes SANS parent : zéros RÉ-ÉCRITS (le scratch partagé ne fuit jamais le P précédent)');
  // seg (push 48) — anchor @40..43 INTACT, parent @44..47
  const bG = draw((r) => { r.drawSceneSegs(cam, new Float32Array(9), 1, { parent: P, segMode: 1 }); r.drawSceneSegs(cam, new Float32Array(9), 1, {}); });
  assert.deepEqual(Array.from(bG[bG.length - 2].data.slice(40, 48)), [0, 0, 0, 1, 160.5, 220.25, 0, 0], 'seg : anchor {0,0,0,mode} @40..43 + parent @44..47');
  assert.deepEqual(Array.from(bG[bG.length - 1].data.slice(44, 48)), [0, 0, 0, 0], 'seg sans parent : zéros @44..47');
  // mesh (push 44)
  const bM = draw((r) => r.drawSceneMesh(cam, new Float32Array(6 * 2), 6, new Float32Array(2 * 5), 2, { parent: P }));
  assert.deepEqual(Array.from(bM[bM.length - 1].data.slice(40, 44)), [160.5, 220.25, 0, 0], 'mesh : parent @40..43');
  // tex (push 44)
  { const { device, surface, writes } = mockGPU(); const r = createRenderer(device, surface); const tex = device.createTexture({ size: [4, 4], format: 'rgba8unorm', usage: 4 | 2 }); r.beginFrame(); r.drawSceneTex(cam, new Float32Array(10), 1, { texture: tex, parent: P }); r.endFrame(); assert.deepEqual(Array.from(uWrites(writes).pop().data.slice(40, 44)), [160.5, 220.25, 0, 0], 'tex : parent @40..43'); }
  // texExt (push 44 — parité layout tex)
  { const { device, surface, writes } = mockGPU(); const r = createRenderer(device, surface); r.beginFrame(); r.drawSceneTexExt(cam, new Float32Array(10), 1, { externalTexture: { __externalTexture: true }, parent: P }); r.endFrame(); assert.deepEqual(Array.from(uWrites(writes).pop().data.slice(40, 44)), [160.5, 220.25, 0, 0], 'texExt : parent @40..43 (parité 44 floats)'); }
});

test('T7.j.4: u.glow → parent.w (@43 ; seg @47 — après l\'anchor) APRÈS setParent ; absent/0 ⇒ la lane reste 0 ; compose avec un parent posé (P.xy intacts)', () => {
  // La BASE per-draw du halo (canal 14) ride la lane SPARE parent.w — f32 direct (jamais
  // un motif NaN), écrite APRÈS setParent (le glow gagne la lane, P.xy/flags intacts).
  const P = Float32Array.of(160.5, 220.25, 0, 0);
  const draw = (fn) => { const { device, surface, writes } = mockGPU(); const r = createRenderer(device, surface); r.beginFrame(); fn(r); r.endFrame(); return uWrites(writes); };
  // shapes : glow seul (@43) puis glow + parent (compose) puis sans glow (lane 0)
  const bS = draw((r) => {
    r.drawSceneShapes(cam, new Float32Array(10), 1, { glow: 0.5 });
    r.drawSceneShapes(cam, new Float32Array(10), 1, { glow: 0.4, parent: P });
    r.drawSceneShapes(cam, new Float32Array(10), 1, {});
  });
  assert.deepEqual(Array.from(bS[bS.length - 3].data.slice(40, 44)), [0, 0, 0, 0.5], 'shapes : glow @43 (parent.w), P.xy/flags 0');
  assert.deepEqual(Array.from(bS[bS.length - 2].data.slice(40, 44)), [160.5, 220.25, 0, Math.fround(0.4)], 'shapes : glow COMPOSE avec parent (P.xy intacts — la lane spare seule)');
  assert.deepEqual(Array.from(bS[bS.length - 1].data.slice(40, 44)), [0, 0, 0, 0], 'shapes sans glow : lane 0 (scratch ré-écrit — byte-identique)');
  // seg : glow @47 (l'anchor tient 40..43 — mode INTACT)
  const bG = draw((r) => { r.drawSceneSegs(cam, new Float32Array(9), 1, { glow: 0.7, segMode: 1 }); r.drawSceneSegs(cam, new Float32Array(9), 1, {}); });
  assert.deepEqual(Array.from(bG[bG.length - 2].data.slice(40, 48)), [0, 0, 0, 1, 0, 0, 0, Math.fround(0.7)], 'seg : anchor/mode @40..43 INTACTS + glow @47 (parent.w côté seg)');
  assert.deepEqual(Array.from(bG[bG.length - 1].data.slice(44, 48)), [0, 0, 0, 0], 'seg sans glow : lane 0');
  // mesh + tex : @43 (parité 44 floats)
  const bM = draw((r) => r.drawSceneMesh(cam, new Float32Array(6 * 2), 6, new Float32Array(2 * 5), 2, { glow: 0.3 }));
  assert.equal(bM[bM.length - 1].data[43], Math.fround(0.3), 'mesh : glow @43');
  { const { device, surface, writes } = mockGPU(); const r = createRenderer(device, surface); const tex = device.createTexture({ size: [4, 4], format: 'rgba8unorm', usage: 4 | 2 }); r.beginFrame(); r.drawSceneTex(cam, new Float32Array(10), 1, { texture: tex, mode: 1, glow: 0.6 }); r.endFrame(); assert.equal(uWrites(writes).pop().data[43], Math.fround(0.6), 'tex : glow @43'); }
});
