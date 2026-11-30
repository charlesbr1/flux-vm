// src/layout/chrome-compositor.test.mjs — P-LM palier-3 L3 gate for the worker-side compositor
// core, driven END-TO-END on a fake GPUDevice (the encoder log IS the pass-graph golden).
// Write-time matrix: messages {register, resize, arm, disarm, capture-in/drop, pool-flush,
// frame, unregister} × states {pre-device (queue), ready, unregistered, disarmed, lost,
// failed} × frame shapes {band, boxes, merge, 2b, bad} — plus the §16 locks: configure at arm
// ONLY, unconfigure + chain-free at disarm (0 transient bytes at rest), ONE submit per frame,
// pipelines built once per device, per-pane box streams cached, device-loss recovery on the
// SAME canvas with a fresh device, per-message isolation.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { createCompositor } from './chrome-compositor.ts';
import { RING_N } from './skin-renderer.ts';

// ── fake GPU world ─────────────────────────────────────────────────────────────────────────────

function makeFakeDevice(name = 'dev') {
  const alive = new Set();
  let lostResolve;
  const lost = new Promise((r) => { lostResolve = r; });
  const dev = {
    name,
    counts: { pipelines: 0, buffers: 0, textures: 0, modules: 0, submits: 0, bindGroups: 0 },
    writes: [], texturesCreated: [],
    encoders: [],
    buffers: [],
    bindGroupLog: [],
    createShaderModule: ({ code, label }) => ({ label, code }),
    createBindGroupLayout: ({ label }) => ({ label }),
    createPipelineLayout: () => ({}),
    createRenderPipeline(desc) {
      dev.counts.pipelines++;
      return {
        module: desc.vertex.module.label,
        entry: desc.fragment.entryPoint,               // distinguishes kawase fsDown/fsUp
        lookup: desc.vertex.constants?.SMOOTH_LOOKUP ?? null,
      };
    },
    createSampler: () => ({}),
    createBuffer({ size, usage, label }) {
      dev.counts.buffers++;
      const b = { size, usage, label, destroyed: false, destroy() { b.destroyed = true; } };
      dev.buffers.push(b);
      return b;
    },
    createTexture({ size, label, mipLevelCount }) {
      dev.counts.textures++;
      dev.texturesCreated.push({ label, w: size[0], h: size[1], mips: mipLevelCount ?? 1 });
      const t = {
        label, w: size[0], h: size[1], mips: mipLevelCount ?? 1, destroyed: false,
        createView: (args) => ({ tex: t, mip: args?.baseMipLevel ?? 0 }),
        destroy() { if (t.destroyed) throw new Error(`double destroy ${label}`); t.destroyed = true; alive.delete(t); },
      };
      alive.add(t);
      return t;
    },
    createBindGroup(desc) {
      dev.counts.bindGroups++;
      // review L3-F7: log entry WIRING (which texture each group samples, which uniform slot)
      // so the kawase source chain + slot offsets are pinnable, not just targets/pipelines.
      const entries = (desc.entries ?? []).map((e) =>
        e.resource?.tex ? { tex: e.resource.tex.label, ...(e.resource.mip ? { mip: e.resource.mip } : {}) }
          : e.resource?.buffer ? { buf: e.resource.buffer.label, off: e.resource.offset ?? 0 }
            : 'sampler');
      dev.bindGroupLog.push({ layout: desc.layout?.label, entries });
      return { layout: desc.layout?.label };
    },
    createCommandEncoder() {
      const log = [];
      const enc = {
        log,
        beginRenderPass(desc) {
          const att = desc.colorAttachments[0];
          log.push({ op: 'pass', target: att.view.tex ? att.view.tex.label : 'swapchain', loadOp: att.loadOp, mip: att.view.tex ? (att.view.mip ?? 0) : 0 });
          return {
            setPipeline(p) { log.push({ op: 'pipe', module: p.module, entry: p.entry, lookup: p.lookup }); },
            setBindGroup() {},
            setViewport(x, y, w, h) { log.push({ op: 'viewport', x, y, w, h }); },
            setScissorRect(x, y, w, h) { log.push({ op: 'scissor', x, y, w, h }); },
            draw(v, i, f, fi) { log.push({ op: 'draw', verts: v, inst: i, first: fi }); },
            end() { log.push({ op: 'end' }); },
          };
        },
        copyTextureToTexture(src, dst) { log.push({ op: 'copy', from: src.texture.label, to: dst.texture.label }); },
        finish: () => ({ log }),
      };
      dev.encoders.push(enc);
      return enc;
    },
    queue: {
      writeBuffer(buf, off, data) { dev.writes.push({ label: buf.label, off, len: data.length ?? data.byteLength, data: typeof data.slice === 'function' ? data.slice(0) : null }); },
      submit(bufs) { dev.counts.submits++; dev.lastSubmit = bufs[0].log; },
      copyExternalImageToTexture(src, dst, size) { dev.writes.push({ label: dst.texture.label, copyExt: true, w: size[0], h: size[1], origin: dst.origin ? { x: dst.origin.x ?? 0, y: dst.origin.y ?? 0 } : { x: 0, y: 0 } }); },
    },
    lost,
    fireLost: () => lostResolve({ reason: 'destroyed' }),
    alive,
  };
  return dev;
}

function makeCtx() {
  const ctx = { configures: 0, unconfigures: 0, lastConfig: null, current: { createView: () => ({ tex: null }) } };
  ctx.configure = (c) => { ctx.configures++; ctx.lastConfig = c; };
  ctx.unconfigure = () => { ctx.unconfigures++; };
  ctx.getCurrentTexture = () => ({ createView: () => ({ tex: { label: 'swapchain' } }) });
  return ctx;
}

const makeCanvas = (ctx) => ({ width: 0, height: 0, getContext: (id) => (id === 'webgpu' ? ctx : null) });

const SHADERS = { skin: 's', glass2b: 'g', shell: 'h', boxes: 'b', kawase: 'k', blit: 'l' };

function world({ deviceNull = false, chartBackdrop } = {}) {
  const dev = makeFakeDevice();
  const posts = [];
  let resolveDevice;
  const gate = new Promise((r) => { resolveDevice = r; });
  let calls = 0;
  let currentDev = dev;
  const timers = [];                                   // controlled defer seam (zero-flaky)
  const comp = createCompositor({
    getDevice: async () => { calls++; await gate; return deviceNull ? null : { device: currentDev, format: 'bgra8unorm' }; },
    shaders: SHADERS,
    post: (m) => posts.push(m),
    ...(chartBackdrop !== undefined ? { chartBackdrop } : {}),
    defer: (cb, ms) => {
      const t = { cb, ms, cancelled: false };
      timers.push(t);
      return () => { t.cancelled = true; };
    },
  });
  return {
    dev, posts, comp, timers,
    fireTimers: () => { for (const t of timers.splice(0)) if (!t.cancelled) t.cb(); },
    openDevice: async () => { resolveDevice(); await new Promise((r) => setTimeout(r, 0)); },
    swapDevice: (d) => { currentDev = d; },
    deviceCalls: () => calls,
  };
}

const bitmap = (w, h) => ({ width: w, height: h, closed: 0, close() { this.closed++; } });
const flatRing = () => new Float32Array(2 * RING_N);
const pane = (over = {}) => ({
  paneId: 'p1', rect: { x: 20, y: 10, w: 300, h: 200 }, radius: 16, band: 16,
  ring: flatRing(), mode: 'band', ...over,
});
const frame = (over = {}) => ({
  type: 'comp/frame',
  frame: { cw: 1280, ch: 720, dpr: 1, lookup: 'catmull', panes: [pane()], merges: [], ...over },
});
const captureIn = (texId = 1, over = {}) => ({
  type: 'comp/capture-in',
  capture: {
    paneId: 'p1', texId, texW: 300, texH: 200, bucketW: 320, bucketH: 256, scale: 1,
    wDev: 300, hDev: 200,
    boxes: [{ id: 'b0', rectDev: { x: 8, y: 8, w: 64, h: 32 }, anchorDev: { x: 40, y: 24 } }],
    dirty: null, bitmap: bitmap(300, 200), ...over,
  },
});
const register = (ctx) => ({ type: 'comp/register', canvas: makeCanvas(ctx), cw: 1280, ch: 720, dpr: 1 });

async function armedWorld(opts = {}) {
  const w = world(opts);
  const ctx = makeCtx();
  const reg = register(ctx);
  w.comp.handle(reg);
  w.comp.handle({ type: 'comp/arm' });
  await w.openDevice();
  return { ...w, ctx, canvas: reg.canvas };
}

// ── device lifecycle ───────────────────────────────────────────────────────────────────────────

describe('device lifecycle', () => {
  test('queue-until-device: messages before resolution queue in order and drain on ready', async () => {
    const w = world();
    const ctx = makeCtx();
    w.comp.handle(register(ctx));
    w.comp.handle({ type: 'comp/arm' });
    w.comp.handle(frame());
    assert.equal(w.comp.debug().queued, 3);
    assert.equal(ctx.configures, 0);
    await w.openDevice();
    assert.equal(w.comp.debug().queued, 0);
    assert.equal(ctx.configures, 1);
    assert.equal(w.dev.counts.submits, 1, 'the queued frame executed after the drain');
  });

  test('device null (no WebGPU): terminal failed state, queue emptied, QUEUED BITMAPS CLOSED, later messages dropped', async () => {
    const w = world({ deviceNull: true });
    w.comp.handle(register(makeCtx()));
    const cap = captureIn(1);                          // a capture racing the failed acquisition
    w.comp.handle(cap);
    await w.openDevice();
    assert.equal(w.comp.debug().state, 'failed');
    // SV3: the terminal failure is no longer silent — ONE comp/warn names the death.
    const dw = w.posts.filter((p) => p.type === 'comp/warn' && p.code === 'device-unavailable');
    assert.equal(dw.length, 1, 'device-unavailable warned exactly once (the channel death has a trace)');
    assert.equal(cap.capture.bitmap.closed, 1, 'a queued transferred bitmap is closed on terminal failure (review L3-P1)');
    // AND every capture arriving AFTER the terminal failure is closed too — the client stays a
    // pure transport: it now SEES 'device-unavailable' (the SV3 trace above) but deliberately
    // does not react to it (trace, not behaviour), so it keeps relaying (review L3-seal-P1 MED).
    const afterCap = captureIn(2);
    w.comp.handle(afterCap);
    assert.equal(afterCap.capture.bitmap.closed, 1, 'a post-failure transferred bitmap is closed (no unbounded leak)');
    w.comp.handle(frame());
    assert.equal(w.comp.debug().queued, 0);
  });

  test('loss: everything released, comp/lost posted, SAME canvas re-arms against a fresh device', async () => {
    const w = await armedWorld();
    w.comp.handle(captureIn(1));
    w.comp.handle(frame({ panes: [pane({ backdrop: 'below', mode: 'filled' })] }));   // allocate the 2b chain
    assert.ok(w.comp.debug().chainAlive);

    const dev2 = makeFakeDevice('dev2');
    w.swapDevice(dev2);
    w.dev.fireLost();
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(w.posts.filter((p) => p.type === 'comp/lost').length, 1);
    assert.equal(w.comp.debug().state, 'idle');
    assert.equal(w.comp.debug().armed, false);
    assert.equal(w.comp.debug().chainAlive, false);
    assert.equal([...w.dev.alive].length, 0, 'no texture survives the loss teardown');

    w.comp.handle({ type: 'comp/arm' });               // re-acquire via the (fresh) provider
    await w.openDevice();
    assert.equal(w.ctx.configures, 2, 'the SAME context re-configures against the new device');
    w.comp.handle(frame());
    assert.equal(dev2.counts.submits, 1, 'frames flow on the new device');
    assert.equal(w.deviceCalls(), 2);
  });
});

// ── registration / arm / disarm ────────────────────────────────────────────────────────────────

describe('register / arm / disarm (§16 rest = 0 bytes)', () => {
  test('register sizes the canvas, NEVER configures; duplicate register ignored', async () => {
    const w = world();
    const ctx = makeCtx();
    const reg = register(ctx);
    w.comp.handle(reg);
    await w.openDevice();
    assert.equal(reg.canvas.width, 1280);
    assert.equal(ctx.configures, 0, 'register never configures');
    const ctx2 = makeCtx();
    w.comp.handle(register(ctx2));
    w.comp.handle({ type: 'comp/arm' });
    assert.equal(ctx2.configures, 0, 'duplicate register ignored');
    assert.equal(ctx.configures, 1);
    assert.equal(ctx.lastConfig.alphaMode, 'premultiplied');
  });

  test('arm without register is a no-op; frame while unregistered/disarmed drops silently', async () => {
    const w = world();
    await w.openDevice();
    w.comp.handle({ type: 'comp/arm' });
    w.comp.handle(frame());
    assert.equal(w.dev.counts.submits, 0);
    const ctx = makeCtx();
    w.comp.handle(register(ctx));
    w.comp.handle(frame());                            // registered but NOT armed
    assert.equal(w.dev.counts.submits, 0, 'settle-race frames drop');
  });

  test('disarm: anti-ghost clear PRESENT + chain freed NOW + unconfigure DEFERRED; re-arm inside the window cancels it', async () => {
    const w = await armedWorld();
    w.comp.handle(frame());
    const pipesAfterFirstArm = w.dev.counts.pipelines;
    assert.ok(w.comp.debug().chainAlive);
    w.comp.handle({ type: 'comp/disarm' });
    // the placeholder canvas only updates on a PRESENT (resize/unconfigure never repaint it):
    // disarm presents ONE transparent frame, frees the chain immediately, and unconfigures
    // after the grace window so the present can reach the compositor (L3 E2E find)
    assert.equal(w.dev.counts.submits, 2, 'disarm presents exactly one clear frame');
    assert.deepEqual(passOps(w.dev.lastSubmit), ['pass:swapchain:clear']);
    assert.deepEqual(drawMods(w.dev.lastSubmit), [], 'clear-only present');
    assert.equal(w.comp.debug().chainAlive, false, 'transient chain freed at disarm, not at the timer');
    assert.equal(w.ctx.unconfigures, 0, 'unconfigure is deferred');
    w.comp.handle(frame());
    assert.equal(w.dev.counts.submits, 2, 'no draw while disarmed');
    w.fireTimers();
    assert.equal(w.ctx.unconfigures, 1, 'the grace window unconfigures (0 GPU bytes at rest)');

    w.comp.handle({ type: 'comp/arm' });
    assert.equal(w.ctx.configures, 2);
    assert.equal(w.dev.counts.pipelines, pipesAfterFirstArm, 'pipelines built ONCE per device');

    // re-grab INSIDE the grace window: the deferred unconfigure is cancelled (§2bis continuity)
    w.comp.handle({ type: 'comp/disarm' });
    w.comp.handle({ type: 'comp/arm' });
    w.fireTimers();
    assert.equal(w.ctx.unconfigures, 1, 'a re-arm inside the window keeps the swapchain');
    assert.equal(w.ctx.configures, 2, 'still on the ORIGINAL configure — nothing re-configured');

    // the STALE-TIMER window: disarm → arm (cancel) → disarm again posts a FRESH full-length
    // timer; without the cancel, the first (stale, shorter) timer would unconfigure before the
    // second disarm's clear-present reaches the compositor — a ghost window. Fire ONLY the
    // first timer: it must be dead.
    w.comp.handle({ type: 'comp/disarm' });            // timer T1
    w.comp.handle({ type: 'comp/arm' });               // cancels T1
    w.comp.handle({ type: 'comp/disarm' });            // timer T2 (fresh window)
    assert.equal(w.timers.length, 2, 'T1 (cancelled) + T2 pending');
    const t1 = w.timers[0];
    if (!t1.cancelled) t1.cb();                        // a live stale T1 would unconfigure early
    assert.equal(w.ctx.unconfigures, 1, 'the STALE timer must be cancelled — never an early unconfigure');
    w.fireTimers();                                    // T2 fires normally
    assert.equal(w.ctx.unconfigures, 2);
    w.comp.handle({ type: 'comp/arm' });

    // review L3-F2: the old fixture (640×360@2) landed on the SAME device pixels as register
    // (1280×720@1) — a deleted resize handler survived. A REALLY different device size now.
    w.comp.handle({ type: 'comp/resize', cw: 800, ch: 500, dpr: 1 });
    assert.equal(w.canvas.width, 800, 'resize applies the new device width');
    assert.equal(w.canvas.height, 500, 'and height');
    w.comp.handle(frame({ cw: 800, ch: 500, dpr: 1 }));
    assert.ok([...w.dev.alive].some((t) => t.label === 'comp-acc' && t.w === 800 && t.h === 500),
      'the acc chain re-ensured at the NEW device dims (a dims-compare mutant keeps the old acc and the blit stretches)');
    assert.equal(w.dev.counts.submits, 6);             // frames ×2 + disarm presents ×4
  });

  test('device loss DURING the disarm grace window: the deferred unconfigure is cancelled, no double-teardown', async () => {
    const w = await armedWorld();
    w.comp.handle(frame());
    w.comp.handle({ type: 'comp/disarm' });            // arms the deferred unconfigure timer
    assert.equal(w.timers.length, 1);
    assert.equal(w.ctx.unconfigures, 0, 'unconfigure is still pending');
    const dev2 = makeFakeDevice('dev2');
    w.swapDevice(dev2);
    w.dev.fireLost();                                   // loss inside the grace window
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(w.comp.debug().state, 'idle', 'loss tore everything down');
    assert.equal([...w.dev.alive].length, 0);
    w.fireTimers();                                     // the stale grace timer must be a no-op now
    assert.equal(w.posts.filter((p) => p.type === 'comp/lost').length, 1, 'exactly one comp/lost');
    // re-arm on the fresh device works
    w.comp.handle({ type: 'comp/arm' });
    await w.openDevice();
    w.comp.handle(frame());
    assert.equal(dev2.counts.submits, 1);
  });

  test('unregister: full teardown (anti-ghost present, unconfigure, chain, streams, station), later frames drop', async () => {
    const w = await armedWorld();
    w.comp.handle(captureIn(1));
    w.comp.handle(frame());
    w.comp.handle({ type: 'comp/unregister' });
    assert.equal(w.dev.counts.submits, 2, 'unregister presents one best-effort clear');
    assert.equal(w.ctx.unconfigures, 1);
    assert.equal(w.comp.debug().registered, false);
    assert.equal(w.comp.debug().stationBytes, 0);
    assert.equal([...w.dev.alive].length, 0, 'every texture freed');
    w.comp.handle(frame());
    assert.equal(w.dev.counts.submits, 2);
  });
});

// ── frames: pass-graph goldens + ONE submit ────────────────────────────────────────────────────

const passOps = (log) => log.filter((e) => e.op === 'pass' || e.op === 'copy').map((e) => (e.op === 'copy' ? `copy:${e.from}->${e.to}` : `pass:${e.target}:${e.loadOp}`));
const drawMods = (log) => log.filter((e) => e.op === 'pipe').map((e) => `${e.module}${e.lookup !== null ? ':' + e.lookup : ''}`);

describe('frame execution', () => {
  test('band pane: ONE submit; acc pass then swapchain blit; catmull pipeline variant', async () => {
    const w = await armedWorld();
    w.comp.handle(frame());
    assert.equal(w.dev.counts.submits, 1, 'ONE queue.submit per frame');
    assert.deepEqual(passOps(w.dev.lastSubmit), ['pass:comp-acc:clear', 'pass:swapchain:clear']);
    assert.deepEqual(drawMods(w.dev.lastSubmit), ['comp-skin:2', 'comp-blit']);
  });

  test('linear lookup frame binds the SMOOTH_LOOKUP=0 variants', async () => {
    const w = await armedWorld();
    w.comp.handle(frame({ lookup: 'linear' }));
    assert.deepEqual(drawMods(w.dev.lastSubmit)[0], 'comp-skin:0');
  });

  test('boxes: draw follows the skin; steady-state frames allocate ZERO GPU objects (O2 caches)', async () => {
    const w = await armedWorld();
    w.comp.handle(captureIn(7));
    w.comp.handle(frame({ panes: [pane({ mode: 'filled', tex: 7 })] }));
    assert.deepEqual(drawMods(w.dev.lastSubmit), ['comp-skin:2', 'comp-boxes', 'comp-blit']);
    const bufsAfterFirst = w.dev.counts.buffers;
    const groupsAfterFirst = w.dev.counts.bindGroups;
    const texturesAfterFirst = w.dev.counts.textures;
    for (let i = 0; i < 3; i++) w.comp.handle(frame({ panes: [pane({ mode: 'filled', tex: 7 })] }));
    assert.equal(w.dev.counts.buffers, bufsAfterFirst, 'zero buffer allocations (per-pane stream cached)');
    assert.equal(w.dev.counts.bindGroups, groupsAfterFirst, 'zero bind-group allocations (group0/shell/boxes/blit all cached)');
    assert.equal(w.dev.counts.textures, texturesAfterFirst, 'zero texture allocations');
    assert.equal(w.dev.counts.submits, 4);
    // an in-place recapture (same texture identity) keeps the cached box group too
    w.comp.handle(captureIn(7, { dirty: { x: 2, y: 2, w: 8, h: 8 }, bitmap: bitmap(8, 8) }));
    w.comp.handle(frame({ panes: [pane({ mode: 'filled', tex: 7 })] }));
    assert.equal(w.dev.counts.bindGroups, groupsAfterFirst, 'in-place recapture keeps the cached group (texture identity stable)');
  });

  test('merge: shell drawn after both panes with the shell pipeline', async () => {
    const w = await armedWorld();
    w.comp.handle(frame({
      panes: [pane({ paneId: 'a' }), pane({ paneId: 'b', rect: { x: 340, y: 10, w: 300, h: 200 } })],
      merges: [{ a: 0, b: 1, k: 20 }],
    }));
    assert.deepEqual(drawMods(w.dev.lastSubmit), ['comp-skin:2', 'comp-skin:2', 'comp-shell:2', 'comp-blit']);
  });

  test('2b: the frame graph splice — copy acc→snap, kawase ½/¼ down/up, reopen acc LOAD, glass, blit — ONE submit', async () => {
    const w = await armedWorld();
    w.comp.handle(frame({
      panes: [pane({ paneId: 'below' }), pane({ paneId: 'glass', rect: { x: 200, y: 60, w: 300, h: 200 }, mode: 'filled', backdrop: 'below' })],
    }));
    assert.equal(w.dev.counts.submits, 1);
    assert.deepEqual(passOps(w.dev.lastSubmit), [
      'pass:comp-acc:clear',
      'copy:comp-acc->comp-snap',
      'pass:comp-half:clear',
      'pass:comp-quarter:clear',
      'pass:comp-half:clear',
      'pass:comp-snap:clear',
      'pass:comp-acc:load',
      'pass:swapchain:clear',
    ]);
    assert.deepEqual(drawMods(w.dev.lastSubmit), [
      'comp-skin:2',
      'comp-kawase', 'comp-kawase', 'comp-kawase', 'comp-kawase',
      'comp-glass2b:2',
      'comp-blit',
    ]);
    // the dual-Kawase DIRECTION order is load-bearing (down ½ → down ¼ → up ½ → up full):
    // a swapped chain still hits the same targets — pin the entry points
    const kawase = w.dev.lastSubmit.filter((e) => e.op === 'pipe' && e.module === 'comp-kawase').map((e) => e.entry);
    assert.deepEqual(kawase, ['fsDown', 'fsDown', 'fsUp', 'fsUp']);
    // review L3-F7: pin the SOURCE wiring + uniform slots too — a kg() slot swap (0↔1) keeps
    // targets AND directions intact but samples with the wrong half-pixel per level (blur
    // radius silently wrong). Order of creation = [snap@0, half@256, quarter@256, half@0].
    const kg = w.dev.bindGroupLog.filter((g) => g.layout === 'comp-kawase').map((g) => {
      const tex = g.entries.find((e) => e.tex)?.tex;
      const u = g.entries.find((e) => e.buf)?.off;
      return `${tex}@${u}`;
    });
    assert.deepEqual(kg, ['comp-snap@0', 'comp-half@256', 'comp-quarter@256', 'comp-half@0'],
      'each kawase pass samples the RIGHT source with the RIGHT per-level half-pixel slot');
  });

  test('TWO glass2b panes: the splice repeats per pane, still ONE submit (review L3-seal matrix)', async () => {
    const w = await armedWorld();
    w.comp.handle(frame({
      panes: [
        pane({ paneId: 'below' }),
        pane({ paneId: 'g1', rect: { x: 100, y: 60, w: 200, h: 200 }, mode: 'filled', backdrop: 'below' }),
        pane({ paneId: 'g2', rect: { x: 340, y: 60, w: 200, h: 200 }, mode: 'filled', backdrop: 'below' }),
      ],
    }));
    assert.equal(w.dev.counts.submits, 1, 'still exactly ONE submit with two 2b panes');
    // two blur-and-reopen splices, each freezing the running accumulation, then the final blit
    assert.deepEqual(passOps(w.dev.lastSubmit), [
      'pass:comp-acc:clear',
      'copy:comp-acc->comp-snap', 'pass:comp-half:clear', 'pass:comp-quarter:clear', 'pass:comp-half:clear', 'pass:comp-snap:clear', 'pass:comp-acc:load',
      'copy:comp-acc->comp-snap', 'pass:comp-half:clear', 'pass:comp-quarter:clear', 'pass:comp-half:clear', 'pass:comp-snap:clear', 'pass:comp-acc:load',
      'pass:swapchain:clear',
    ]);
    assert.equal(drawMods(w.dev.lastSubmit).filter((m) => m === 'comp-glass2b:2').length, 2);
  });

  test('bad frame (producer bug): comp/warn bad-frame posted, NO submit, the next good frame still works', async () => {
    const w = await armedWorld();
    w.comp.handle(frame({ panes: [pane({ ring: new Float32Array(4) })] }));
    assert.equal(w.dev.counts.submits, 0);
    const warns = w.posts.filter((p) => p.type === 'comp/warn');
    assert.equal(warns.length, 1);
    assert.equal(warns[0].code, 'bad-frame');
    w.comp.handle(frame());
    assert.equal(w.dev.counts.submits, 1, 'per-message isolation: the worker survives');
  });

  test('boxes raced by a capture-drop between plan and bind: the draw is skipped, frame still submits', async () => {
    const w = await armedWorld();
    w.comp.handle(captureIn(7));
    w.comp.handle({ type: 'comp/capture-drop', texId: 7 });
    w.comp.handle(frame({ panes: [pane({ mode: 'filled', tex: 7 })] }));
    assert.equal(w.dev.counts.submits, 1);
    assert.deepEqual(drawMods(w.dev.lastSubmit), ['comp-skin:2', 'comp-blit'], 'no boxes draw for a dropped texture');
  });
});

// ── station plumbing ───────────────────────────────────────────────────────────────────────────

describe('station plumbing', () => {
  test('capture-in feeds the station (premultiplied copy path), drop/flush free, warns forward with codes', async () => {
    const w = await armedWorld();
    w.comp.handle(captureIn(1));
    assert.ok(w.comp.debug().stationBytes > 0);
    const ext = w.dev.writes.filter((x) => x.copyExt);
    assert.equal(ext.length, 1);
    assert.equal(ext[0].w, 300);

    w.comp.handle(captureIn(2, { texW: 0, bitmap: bitmap(8, 8) }));   // refused → station warn forwarded
    const warns = w.posts.filter((p) => p.type === 'comp/warn');
    assert.equal(warns.length, 1);
    assert.equal(warns[0].code, 'bad-dims');

    w.comp.handle({ type: 'comp/pool-flush' });
    assert.equal(w.comp.debug().stationBytes, 0);
  });

  test('a 2b resize rewrites the kawase half-pixels (stale offsets = silently wrong blur radius)', async () => {
    // review L3-F2(c): the :354 comment promises "rewritten HERE so a resize can never sample
    // with stale offsets" — a mutant tucking the writeBuffer(kawaseU) under `if (!kawaseU)`
    // keeps the OLD half-pixels after a chain recreation. Two 2b frames at different device
    // sizes must produce two PAIRS of kawaseU writes.
    const w = await armedWorld();
    const glass = () => frame({ panes: [pane({ mode: 'filled', backdrop: 'below' })] });
    w.comp.handle(glass());
    const kwrites = () => w.dev.writes.filter((x) => x.label === 'comp-kawaseU').length;
    assert.equal(kwrites(), 2, 'first 2b chain wrote both per-level slots');
    w.comp.handle({ type: 'comp/resize', cw: 800, ch: 500, dpr: 1 });
    w.comp.handle({ ...glass(), frame: { ...glass().frame, cw: 800, ch: 500 } });
    assert.equal(kwrites(), 4, 'the resized chain rewrote BOTH slots (fresh half-pixels for the new mip dims)');
    // seal L3-P1: the COUNT alone let « silently wrong blur radius » ship — pin the mip DIMS
    // (half = >>1, quarter = >>2) and the half-pixel VALUES (0.5/dim per level, per axis).
    const mips = (label) => w.dev.texturesCreated.filter((t) => t.label === label).map((t) => `${t.w}x${t.h}`);
    assert.deepEqual(mips('comp-half'), ['640x360', '400x250'], 'half is the ½ mip at BOTH sizes');
    assert.deepEqual(mips('comp-quarter'), ['320x180', '200x125'], 'quarter is the ¼ mip at BOTH sizes');
    const f = Math.fround;                                        // the writes are Float32Array — compare in f32
    const kdata = w.dev.writes.filter((x) => x.label === 'comp-kawaseU').map((x) => [x.off, ...x.data.slice(0, 2)]);
    assert.deepEqual(kdata, [
      [0, f(0.5 / 640), f(0.5 / 360)], [256, f(0.5 / 320), f(0.5 / 180)],
      [0, f(0.5 / 400), f(0.5 / 250)], [256, f(0.5 / 200), f(0.5 / 125)],
    ], 'each slot carries ITS level half-pixel (both axes, both sizes) — never the other level, never stale');
  });

  test('capture SWAP (the controller normal flow): capture-in fresh texId → frame → drop old rebinds a FRESH box group', async () => {
    // review L3-F3: the sealed controller swaps as [capture-in NEW → frame → capture-drop OLD].
    // Dropping `cached.tex === entry.texture` from the box-group cache keeps binding the OLD
    // texture — parked ALIVE in the free-list, so no validation error ever fires: the pane
    // draws the stale snapshot forever after every full recapture.
    const w = await armedWorld();
    w.comp.handle(captureIn(7));
    w.comp.handle(frame({ panes: [pane({ mode: 'filled', tex: 7 })] }));
    const groupsAfterFirst = w.dev.counts.bindGroups;
    w.comp.handle(captureIn(8));                        // fresh recapture of the SAME pane
    w.comp.handle(frame({ panes: [pane({ mode: 'filled', tex: 8 })] }));
    assert.equal(w.dev.counts.bindGroups, groupsAfterFirst + 1,
      'the texture identity changed → the box group MUST be rebuilt (a dropped tex-compare reuses the stale group)');
    w.comp.handle({ type: 'comp/capture-drop', texId: 7 });
    w.comp.handle(frame({ panes: [pane({ mode: 'filled', tex: 8 })] }));
    assert.equal(w.dev.counts.bindGroups, groupsAfterFirst + 1, 'steady state after the swap allocates nothing new');
  });

  test('capture-in AFTER unregister closes the bitmap, never ingests (review L3-F4 — the dispose-race leak)', async () => {
    const w = await armedWorld();
    w.comp.handle({ type: 'comp/unregister' });
    const late = captureIn(9);                          // a rasterize resolving after client.dispose()
    w.comp.handle(late);
    assert.equal(late.capture.bitmap.closed, 1, 'the transferred bitmap is closed (EVERY-PAYLOAD-CLOSED)');
    assert.equal(w.comp.debug().stationBytes, 0, 'nothing ingested — no worker-lifetime pin');
  });

  test('disarm releases the frame streams too — §16 rest = 0 GPU bytes is LITERAL (review L3-F5)', async () => {
    const w = await armedWorld();
    w.comp.handle(captureIn(7));
    w.comp.handle(frame({ panes: [pane({ mode: 'filled', tex: 7 })] }));
    assert.ok(w.dev.buffers.some((b) => !b.destroyed && b.label.startsWith('comp-')), 'streams live while armed');
    w.comp.handle({ type: 'comp/disarm' });
    const survivors = w.dev.buffers.filter((b) => !b.destroyed).map((b) => b.label);
    assert.deepEqual(survivors, [], `every GPU buffer freed at disarm (rest-zero): ${survivors}`);
    // re-arm rebuilds lazily and renders identically
    w.comp.handle({ type: 'comp/arm' });
    w.comp.handle(captureIn(7));
    w.comp.handle(frame({ panes: [pane({ mode: 'filled', tex: 7 })] }));
    const mods = w.dev.lastSubmit.filter((e) => e.op === 'pipe').map((e) => e.module);
    assert.ok(mods.includes('comp-skin') && mods.includes('comp-boxes'), 'the lazily-rebuilt streams render the full frame');
  });
});

// ── S3 (P4-depth): the 'chart' splice source — chartBackdrop seam × backdrop kind ─────────────
// The §5.3 promise: a 'chart' pane frosts the REDIRECTED CHART, not the compositor's own
// below-accumulation. The splice swaps ONLY the snap source (an identity SAMPLE into snap —
// format-proof where copyTextureToTexture is not); the Kawase chain and the glass draw are
// IDENTICAL (the invariance goldens below diff the tail of the pass graph directly).

describe("S3 chart-under-glass splice ('chart' backdrop × chartBackdrop seam)", () => {
  const chartTexOf = (dev, label = 'chart-post') => {
    const t = { label, destroyed: false, createView: () => ({ tex: t }) };
    return t;
  };
  // the registered canvas is 1280×720 dpr 1 — FULL = the whole compositor canvas (the S3
  // harness shape); PART = a chart cell occupying the left half (the I2b prod shape).
  const FULL = { x: 0, y: 0, w: 1280, h: 720 };
  const PART = { x: 40, y: 24, w: 600, h: 640 };
  const glassFrame = (kind) => frame({
    panes: [pane({ paneId: 'under' }), pane({ paneId: 'glass', rect: { x: 200, y: 60, w: 300, h: 200 }, mode: 'filled', backdrop: kind })],
  });
  const viewportOps = (log) => log.filter((e) => e.op === 'viewport' || e.op === 'scissor');

  test("'chart' with a live source: acc COPY base + the chart SPLAT on its rect (viewport+scissor exact); kawase+glass byte-identical to 'below'", async () => {
    const chartTex = chartTexOf();
    const w = await armedWorld({ chartBackdrop: () => ({ tex: chartTex, rect: PART }) });
    w.comp.handle(glassFrame('chart'));
    assert.equal(w.dev.counts.submits, 1, 'still ONE submit');
    const ops = passOps(w.dev.lastSubmit);
    assert.deepEqual(ops, [
      'pass:comp-acc:clear',
      'copy:comp-acc->comp-snap',                  // the BASE, always (I2b: partly-over panes frost acc outside the rect)
      'pass:comp-snap:load',                       // the chart splat OVER the base (loadOp load, never clear)
      'pass:comp-half:clear', 'pass:comp-quarter:clear', 'pass:comp-half:clear', 'pass:comp-snap:clear',
      'pass:comp-acc:load',
      'pass:swapchain:clear',
    ]);
    // the splat is CONFINED to the chart's placement rect — viewport AND scissor, exact
    assert.deepEqual(viewportOps(w.dev.lastSubmit), [
      { op: 'viewport', x: PART.x, y: PART.y, w: PART.w, h: PART.h },
      { op: 'scissor', x: PART.x, y: PART.y, w: PART.w, h: PART.h },
    ], 'the fullscreen triangle stretches exactly onto the rect');
    // the blit really SAMPLES the injected chart texture into snap (wiring, not just targets)
    const chartGroup = w.dev.bindGroupLog.find((g) => g.layout === 'comp-blit' && g.entries.some((e) => e.tex === 'chart-post'));
    assert.ok(chartGroup, 'a blit-layout group binds the chart texture');
    // tail invariance: from the first kawase pass on, the graph is IDENTICAL to the below path
    const below = await armedWorld();
    below.comp.handle(glassFrame('below'));
    const tailOf = (log) => {
      const ops2 = passOps(log);
      return ops2.slice(ops2.findIndex((o) => o === 'pass:comp-half:clear'));
    };
    assert.deepEqual(tailOf(w.dev.lastSubmit), tailOf(below.dev.lastSubmit), 'kawase chain + glass + blit unchanged');
    const glassDraws = (log) => drawMods(log).filter((m) => m.startsWith('comp-glass2b'));
    assert.deepEqual(glassDraws(w.dev.lastSubmit), glassDraws(below.dev.lastSubmit));
  });

  test('a FULL-canvas rect (the S3 harness shape) splats edge to edge over the base copy', async () => {
    const w = await armedWorld({ chartBackdrop: () => ({ tex: chartTexOf(), rect: FULL }) });
    w.comp.handle(glassFrame('chart'));
    const ops = passOps(w.dev.lastSubmit);
    assert.ok(ops.includes('copy:comp-acc->comp-snap') && ops.includes('pass:comp-snap:load'), 'base + splat both present');
    assert.deepEqual(viewportOps(w.dev.lastSubmit)[0], { op: 'viewport', x: 0, y: 0, w: 1280, h: 720 });
  });

  test('an OUT-OF-BOUNDS rect skips the splat (WebGPU viewport validation would throw) — acc-only degrade, no viewport op', async () => {
    for (const rect of [
      { x: 700, y: 0, w: 600, h: 720 },            // x+w > canvas w
      { x: 0, y: -2, w: 1280, h: 720 },            // negative origin
      { x: 0, y: 0, w: 0, h: 720 },                // degenerate
    ]) {
      const w = await armedWorld({ chartBackdrop: () => ({ tex: chartTexOf(), rect }) });
      w.comp.handle(glassFrame('chart'));
      const ops = passOps(w.dev.lastSubmit);
      assert.ok(ops.includes('copy:comp-acc->comp-snap'), 'the base copy stands');
      assert.ok(!ops.includes('pass:comp-snap:load'), `no splat pass for ${JSON.stringify(rect)}`);
      assert.deepEqual(viewportOps(w.dev.lastSubmit), [], 'no viewport/scissor emitted');
    }
  });

  test("'chart' with a NULL source falls back to the below copy (§5.4 not-ready is NORMAL)", async () => {
    const w = await armedWorld({ chartBackdrop: () => null });
    w.comp.handle(glassFrame('chart'));
    const ops = passOps(w.dev.lastSubmit);
    assert.ok(ops.includes('copy:comp-acc->comp-snap'), 'fallback = the shipped acc path');
    assert.ok(!ops.includes('pass:comp-snap:load'), 'and no splat');
  });

  test("'chart' without the seam wired at all falls back the same way", async () => {
    const w = await armedWorld();
    w.comp.handle(glassFrame('chart'));
    assert.ok(passOps(w.dev.lastSubmit).includes('copy:comp-acc->comp-snap'));
  });

  test("'below' NEVER consults the seam (the shipped path is byte-unmoved)", async () => {
    let calls = 0;
    const w = await armedWorld({ chartBackdrop: () => { calls++; return chartTexOf(w.dev); } });
    w.comp.handle(glassFrame('below'));
    assert.equal(calls, 0, "a 'below' pane never touches the chart seam");
    assert.ok(passOps(w.dev.lastSubmit).includes('copy:comp-acc->comp-snap'));
  });

  test('chart source group is cached by TEXTURE IDENTITY: same tex → one group; a fresh tex re-keys (a rect move alone never re-keys)', async () => {
    let tex = chartTexOf();
    let rect = PART;
    const w = await armedWorld({ chartBackdrop: () => ({ tex, rect }) });
    const groupsOf = () => w.dev.bindGroupLog.filter((g) => g.layout === 'comp-blit' && g.entries.some((e) => e.tex === 'chart-post')).length;
    w.comp.handle(glassFrame('chart'));
    w.comp.handle(glassFrame('chart'));
    assert.equal(groupsOf(), 1, 'steady state allocates ZERO new groups (O2)');
    rect = { ...PART, x: PART.x + 30 };            // a LAYOUT move: same texture, new placement
    w.comp.handle(glassFrame('chart'));
    assert.equal(groupsOf(), 1, 'a rect move alone allocates nothing (the viewport is per-draw state)');
    assert.deepEqual(viewportOps(w.dev.lastSubmit)[0], { op: 'viewport', x: PART.x + 30, y: PART.y, w: PART.w, h: PART.h }, 'and the splat follows the fresh rect');
    tex = chartTexOf(w.dev);                       // the chart resized/evicted — a fresh texture identity
    w.comp.handle(glassFrame('chart'));
    assert.equal(groupsOf(), 2, 'a fresh texture identity re-keys the group (never samples a stale view)');
  });

  test('mixed frame: a chart-glass AND a below-glass each splice from THEIR source, one submit', async () => {
    const chartTex = chartTexOf();
    const w = await armedWorld({ chartBackdrop: () => ({ tex: chartTex, rect: PART }) });
    w.comp.handle(frame({
      panes: [
        pane({ paneId: 'under' }),
        pane({ paneId: 'gBelow', rect: { x: 100, y: 60, w: 200, h: 200 }, mode: 'filled', backdrop: 'below' }),
        pane({ paneId: 'gChart', rect: { x: 340, y: 60, w: 200, h: 200 }, mode: 'filled', backdrop: 'chart' }),
      ],
    }));
    assert.equal(w.dev.counts.submits, 1);
    const ops = passOps(w.dev.lastSubmit);
    assert.equal(ops.filter((o) => o === 'copy:comp-acc->comp-snap').length, 2, 'BOTH panes copy the acc base (I2b)');
    assert.equal(ops.filter((o) => o === 'pass:comp-snap:load').length, 1, 'only the chart pane splats over its base');
    assert.equal(ops.filter((o) => o === 'pass:comp-snap:clear').length, 2, 'the 2 kawase-final passes into snap (one per glass)');
  });
});

// ── P5 S3 — the RESIDENT spatial-texture store (§5: adopt/in/drop, L1 mip, lifetime class) ───

describe('chrome-compositor — P5 spatial store', () => {
  const spatialIn = (paneId = 'sp1', w = 300, h = 200, over = {}) =>
    ({ type: 'comp/spatial-in', paneId, bitmap: bitmap(w, h), w, h, ...over });

  test('spatial-in FULL: exact-size mipLevelCount-2 texture + premult copy at origin(0,0) + ONE clear L1 pass (mip-1 target, mip-0 sampled), bitmap closed', async () => {
    const w = await armedWorld();
    const bmp = bitmap(300, 200);
    w.comp.handle({ type: 'comp/spatial-in', paneId: 'sp1', bitmap: bmp, w: 300, h: 200 });
    const created = w.dev.texturesCreated.find((t) => t.label === 'spatial:sp1');
    assert.deepEqual(created, { label: 'spatial:sp1', w: 300, h: 200, mips: 2 }, 'EXACT size (never bucket-rounded) + 2 mips');
    const copy = w.dev.writes.find((x) => x.label === 'spatial:sp1' && x.copyExt);
    assert.deepEqual({ w: copy.w, h: copy.h, origin: copy.origin }, { w: 300, h: 200, origin: { x: 0, y: 0 } });
    const mipPass = w.dev.lastSubmit;
    assert.deepEqual(mipPass.filter((o) => o.op === 'pass').map((o) => ({ target: o.target, mip: o.mip, loadOp: o.loadOp })), [{ target: 'spatial:sp1', mip: 1, loadOp: 'clear' }], 'the L1 pass targets MIP 1');
    assert.ok(!mipPass.some((o) => o.op === 'scissor'), 'full refresh — no scissor');
    assert.deepEqual(mipPass.filter((o) => o.op === 'draw'), [{ op: 'draw', verts: 3, inst: undefined, first: undefined }], 'one fullscreen triangle');
    const srcBind = w.dev.bindGroupLog.find((g) => g.label === undefined && g.entries?.some?.((e) => e.tex === 'spatial:sp1')) ?? w.dev.bindGroupLog.find((g) => (g.entries ?? []).some((e) => e.tex === 'spatial:sp1'));
    assert.ok(srcBind && srcBind.entries.some((e) => e.tex === 'spatial:sp1' && (e.mip === undefined || e.mip === 0)), 'the sampled source is the mip-0 view');
    assert.equal(bmp.closed, true, 'EVERY-PAYLOAD-CLOSED');
  });

  test('spatial-in on a 1×1: mipLevelCount 1, NO mip pass (the log2 guard)', async () => {
    const w = await armedWorld();
    const before = w.dev.counts.submits;
    w.comp.handle(spatialIn('tiny', 1, 1));
    assert.deepEqual(w.dev.texturesCreated.find((t) => t.label === 'spatial:tiny').mips, 1);
    assert.equal(w.dev.counts.submits, before, 'no L1 blit submit for a 1-level texture');
  });

  test('spatial-in DIRTY: sub-write at origin + L1 pass loadOp LOAD scissored to the half-res rect (+1 guard, clamped)', async () => {
    const w = await armedWorld();
    w.comp.handle(spatialIn('sp1', 300, 200));
    const bmp = bitmap(40, 30);
    w.comp.handle({ type: 'comp/spatial-in', paneId: 'sp1', bitmap: bmp, w: 300, h: 200, dirty: { x: 100, y: 60, w: 40, h: 30 } });
    assert.equal(w.dev.texturesCreated.filter((t) => t.label === 'spatial:sp1').length, 1, 'the resident texture is KEPT (no recreate)');
    const copies = w.dev.writes.filter((x) => x.label === 'spatial:sp1' && x.copyExt);
    assert.deepEqual(copies.at(-1).origin, { x: 100, y: 60 }, 'sub-write at the dirty origin');
    assert.deepEqual([copies.at(-1).w, copies.at(-1).h], [40, 30]);
    const mip = w.dev.lastSubmit;
    assert.deepEqual(mip.filter((o) => o.op === 'pass').map((o) => ({ mip: o.mip, loadOp: o.loadOp })), [{ mip: 1, loadOp: 'load' }], 'dirty refresh LOADS (never clears the rest of L1)');
    assert.deepEqual(mip.filter((o) => o.op === 'scissor'), [{ op: 'scissor', x: 49, y: 29, w: 22, h: 17 }], 'half-res rect ±1 texel guard');
    assert.equal(bmp.closed, true);
  });

  test('spatial-in DIRTY against a missing/resized target is STALE advice: dropped, bitmap closed, zero GPU ops', async () => {
    const w = await armedWorld();
    const b1 = bitmap(10, 10);
    const submits = w.dev.counts.submits;
    w.comp.handle({ type: 'comp/spatial-in', paneId: 'ghost', bitmap: b1, w: 300, h: 200, dirty: { x: 0, y: 0, w: 10, h: 10 } });
    assert.equal(b1.closed, true);
    assert.equal(w.dev.counts.submits, submits, 'no ops for a dirty write with no base');
    w.comp.handle(spatialIn('sp1', 300, 200));
    const b2 = bitmap(10, 10);
    w.comp.handle({ type: 'comp/spatial-in', paneId: 'sp1', bitmap: b2, w: 640, h: 480, dirty: { x: 0, y: 0, w: 10, h: 10 } });   // resized since
    assert.equal(b2.closed, true);
    assert.equal(w.dev.texturesCreated.filter((t) => t.label === 'spatial:sp1').length, 1, 'the mismatched dirty NEVER resizes (a full write re-seeds)');
  });

  test('spatial-adopt: DMA copy station→resident (content sub-rect) + L1 pass; unknown texId warns and creates NOTHING', async () => {
    const w = await armedWorld();
    w.comp.handle(captureIn(7));                       // station texture (bucket 320×256)
    const stationLabel = w.dev.texturesCreated.at(-1).label;
    w.comp.handle({ type: 'comp/spatial-adopt', paneId: 'sp1', texId: 7, w: 300, h: 200 });
    const adopted = w.dev.texturesCreated.find((t) => t.label === 'spatial:sp1');
    assert.deepEqual({ w: adopted.w, h: adopted.h, mips: adopted.mips }, { w: 300, h: 200, mips: 2 }, 'exact CONTENT size, not the bucket');
    const enc = w.dev.encoders.find((e) => e.log.some((o) => o.op === 'copy' && o.to === 'spatial:sp1'));
    assert.deepEqual(enc.log.find((o) => o.op === 'copy'), { op: 'copy', from: stationLabel, to: 'spatial:sp1' }, 'copyTextureToTexture from the station texture (zero re-raster)');
    assert.ok(w.dev.lastSubmit.some((o) => o.op === 'pass' && o.target === 'spatial:sp1' && o.mip === 1), 'the adopt refreshes L1');
    const before = w.dev.counts.textures;
    w.comp.handle({ type: 'comp/spatial-adopt', paneId: 'sp2', texId: 99, w: 10, h: 10 });
    assert.equal(w.dev.counts.textures, before, 'unknown texId creates nothing');
    assert.ok(w.posts.some((p) => p.type === 'comp/warn' && /spatial-adopt/.test(p.detail)), 'warned (§5.4 not-ready is NORMAL — material-mode rides)');
  });

  test('LIFETIME CLASS (the design refutation pin): pool-flush AND disarm leave residency INTACT; unregister and device-loss end it', async () => {
    const w = await armedWorld();
    w.comp.handle(spatialIn('sp1'));
    const tex = w.comp.spatialTexOf('sp1');
    assert.ok(tex !== null, 'resident');
    w.comp.handle({ type: 'comp/pool-flush' });
    assert.equal(w.comp.spatialTexOf('sp1'), tex, 'pool-flush (the skin rest-disarm) NEVER touches the spatial store');
    assert.equal(tex.destroyed, false);
    w.comp.handle({ type: 'comp/disarm' });
    w.fireTimers();
    assert.equal(w.comp.spatialTexOf('sp1'), tex, 'disarm+unconfigure leave the parked pane textured');
    assert.equal(tex.destroyed, false);
    w.comp.handle({ type: 'comp/unregister' });
    assert.equal(tex.destroyed, true, 'unregister ends residency');
    assert.equal(w.comp.spatialTexOf('sp1'), null);
  });

  test('device-loss clears the store (comp/lost = every handle stale; the glue re-captures)', async () => {
    const w = await armedWorld();
    w.comp.handle(spatialIn('sp1'));
    assert.ok(w.comp.spatialTexOf('sp1') !== null);
    w.dev.fireLost();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(w.comp.spatialTexOf('sp1'), null);
    assert.ok(w.posts.some((p) => p.type === 'comp/lost'));
  });

  test('spatial-drop destroys and forgets; spatialTexOf identity is the FAKE texture object (the seam the entry injects)', async () => {
    const w = await armedWorld();
    w.comp.handle(spatialIn('sp1'));
    const tex = w.comp.spatialTexOf('sp1');
    assert.equal(tex.label, 'spatial:sp1');
    w.comp.handle({ type: 'comp/spatial-drop', paneId: 'sp1' });
    assert.equal(tex.destroyed, true);
    assert.equal(w.comp.spatialTexOf('sp1'), null);
    w.comp.handle({ type: 'comp/spatial-drop', paneId: 'sp1' });   // idempotent
  });

  test('a RESIZE recreates (old destroyed, new exact); debug counts spatialCount/spatialBytes', async () => {
    const w = await armedWorld();
    w.comp.handle(spatialIn('sp1', 300, 200));
    const t1 = w.comp.spatialTexOf('sp1');
    w.comp.handle(spatialIn('sp1', 640, 480));
    assert.equal(t1.destroyed, true);
    const t2 = w.comp.spatialTexOf('sp1');
    assert.deepEqual([t2.w, t2.h], [640, 480]);
    const d = w.comp.debug();
    assert.equal(d.spatialCount, 1);
    assert.equal(d.spatialBytes, 640 * 480 * 4 + 320 * 240 * 4, 'L0 + L1 bytes');
  });

  test('failed device: a spatial-in bitmap is CLOSED (EVERY-PAYLOAD-CLOSED, after-failure + queued-at-failure)', async () => {
    const w = world({ deviceNull: true });
    const queued = bitmap(10, 10);
    w.comp.handle(spatialIn('sp1', 10, 10, { bitmap: queued }));   // queued before the device resolves
    await w.openDevice();                                          // resolves null → failed; the drain closes
    assert.equal(queued.closed, true, 'queued-at-failure closed');
    const after = bitmap(10, 10);
    w.comp.handle(spatialIn('sp2', 10, 10, { bitmap: after }));    // after failure
    assert.equal(after.closed, true, 'after-failure closed');
  });
});
