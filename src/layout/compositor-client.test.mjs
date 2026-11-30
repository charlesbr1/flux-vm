// src/layout/compositor-client.test.mjs — P-LM palier-3 L3 gate for the main-side client (THE
// L4 boundary). Matrix: attach order (display-only styling BEFORE the transfer — the §5.6 Z40
// unconditional), register transfer list, arm/disarm/resize/postFrame pass-through, the
// RasterHost flow (paint under scale → full vs dirty-cropped bitmap → capture-in TRANSFERRED →
// fresh texId per rasterize / same texId in-place), texelDirty resolution (outward, clamped,
// degenerate ⇒ full), the abort contract (nothing posted after abort), dispose → capture-drop,
// FromWorker routing (lost/warn).
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { attachCompositor, texelDirty } from './compositor-client.ts';
import { createCaptureController } from './capture-replay.ts';
import { createEffectRuntime } from './effect-runtime.ts';

// ── fakes ──────────────────────────────────────────────────────────────────────────────────────

function makeCanvasEl() {
  const events = [];
  const off = { isOffscreen: true };
  return {
    events, off,
    style: {
      _pe: '',
      set pointerEvents(v) { events.push(`pe:${v}`); this._pe = v; },
      get pointerEvents() { return this._pe; },
    },
    setAttribute(n, v) { events.push(`attr:${n}=${v}`); },
    transferControlToOffscreen() { events.push('transfer'); return off; },
  };
}

function makeEnv() {
  const painted = [];
  return {
    painted,
    makeCanvas(w, h) {
      const ops = [];
      painted.push({ w, h, ops });
      return {
        getContext: () => ({
          // Ctx2DLike surface the sealed paint() drives — log-only fake
          save: () => ops.push('save'), restore: () => ops.push('restore'),
          beginPath: () => {}, moveTo: () => {}, lineTo: () => {}, arcTo: () => {}, closePath: () => {},
          fill: () => {}, clip: () => {}, fillRect: (...a) => ops.push(['fillRect', ...a]), fillText: () => {},
          drawImage: () => {},
          set fillStyle(v) {}, set font(v) {}, set globalAlpha(v) {}, set textBaseline(v) {},
          setTransform: (...a) => ops.push(['setTransform', ...a]),
          clearRect: (...a) => ops.push(['clearRect', ...a]),
        }),
      };
    },
    async createBitmap(_canvas, x, y, w, h) {
      const bm = { width: w, height: h, crop: { x, y, w, h }, closed: 0, close() { this.closed++; } };
      return bm;
    },
  };
}

const SNAP = Object.freeze({
  wDev: 300, hDev: 200, dpr: 1, ops: [], violations: [],
  boxes: [{ id: 'b0', rectDev: { x: 4, y: 4, w: 40, h: 20 }, anchorDev: { x: 24, y: 14 } }],
});
const req = (over = {}) => ({
  paneId: 'pane:z', snapshot: SNAP, scale: 1, texW: 300, texH: 200, bucketW: 320, bucketH: 256,
  dirty: null, previous: null, ...over,
});

function client() {
  const posts = [];
  const el = makeCanvasEl();
  const c = attachCompositor(el, (msg, transfer) => posts.push({ msg, transfer }), { cw: 1280, ch: 720, dpr: 2 });
  return { posts, el, c };
}

// ── attach & pass-through ──────────────────────────────────────────────────────────────────────

describe('attach', () => {
  test('display-only styling lands BEFORE the transfer (unconditional §5.6 Z40); register rides the transfer list', () => {
    const { posts, el } = client();
    assert.deepEqual(el.events, ['pe:none', 'attr:aria-hidden=true', 'transfer']);
    assert.equal(posts.length, 1);
    assert.equal(posts[0].msg.type, 'comp/register');
    assert.strictEqual(posts[0].msg.canvas, el.off);
    assert.deepEqual(posts[0].transfer, [el.off]);
    assert.equal(posts[0].msg.cw, 1280);
    assert.equal(posts[0].msg.dpr, 2);
  });

  test('arm/disarm/resize/postFrame/dispose are verbatim pass-throughs (no client-side gating)', () => {
    const { posts, c } = client();
    c.arm();
    c.disarm();
    c.resize(640, 360, 1);
    const fr = { cw: 640, ch: 360, dpr: 1, lookup: 'catmull', panes: [], merges: [] };
    c.postFrame(fr);                                   // disarmed — still posted, the worker drops (races are normal)
    c.dispose();
    assert.deepEqual(posts.slice(1).map((p) => p.msg.type),
      ['comp/arm', 'comp/disarm', 'comp/resize', 'comp/frame', 'comp/unregister']);
    assert.strictEqual(posts[4].msg.frame, fr);
    assert.equal(posts[4].transfer, undefined, 'frames are structured-cloned, never transferred');
  });

  test('FromWorker routing: lost → onLost, warn → onWarn', () => {
    const { c } = client();
    const got = [];
    c.onLost(() => got.push('lost'));
    c.onWarn((code, detail) => got.push(`${code}:${detail}`));
    c.handleFromWorker({ type: 'comp/warn', code: 'bad-dims', detail: 'texId 3' });
    c.handleFromWorker({ type: 'comp/lost' });
    assert.deepEqual(got, ['bad-dims:texId 3', 'lost']);
  });

  test('poolFlush posts comp/pool-flush (review L2-F2 — the I-LM3 rest-zero lever L4 wires at hysteresis)', () => {
    const { posts, c } = client();
    c.poolFlush();
    assert.deepEqual(posts.at(-1).msg, { type: 'comp/pool-flush' });
    assert.equal(posts.at(-1).transfer, undefined);
  });

  test('dispose NEUTRALIZES onLost/onWarn — a late worker message never fires a dead client', () => {
    const { c } = client();
    const got = [];
    c.onLost(() => got.push('lost'));
    c.onWarn((code) => got.push(code));
    c.dispose();
    c.handleFromWorker({ type: 'comp/lost' });
    c.handleFromWorker({ type: 'comp/warn', code: 'bad-dims', detail: 'x' });
    assert.deepEqual(got, [], 'no callback on a disposed client');
  });
});

// ── texelDirty ─────────────────────────────────────────────────────────────────────────────────

describe('texelDirty', () => {
  test('outward flooring/ceiling, clamped; degenerate/outside ⇒ null', () => {
    assert.deepEqual(texelDirty({ x: 10, y: 10, w: 20, h: 10 }, 1, 300, 200), { x: 10, y: 10, w: 20, h: 10 });
    assert.deepEqual(texelDirty({ x: 11, y: 7, w: 21, h: 9 }, 0.5, 150, 100), { x: 5, y: 3, w: 11, h: 5 });   // floor(5.5), ceil(16)=16 → w 11; floor(3.5), ceil(8) → h 5
    assert.deepEqual(texelDirty({ x: 290, y: 190, w: 40, h: 40 }, 1, 300, 200), { x: 290, y: 190, w: 10, h: 10 });
    assert.equal(texelDirty({ x: 400, y: 0, w: 10, h: 10 }, 1, 300, 200), null);
    // OUTWARD ceiling: a sub-texel dirty still resolves to 1 texel (conservative — never under-paint)
    assert.deepEqual(texelDirty({ x: 0, y: 0, w: 0.4, h: 10 }, 0.5, 300, 200), { x: 0, y: 0, w: 1, h: 5 });
    assert.equal(texelDirty({ x: 0, y: 0, w: 0, h: 10 }, 1, 300, 200), null, 'true degenerate ⇒ null ⇒ FULL');
  });
});

// ── RasterHost ─────────────────────────────────────────────────────────────────────────────────

describe('RasterHost', () => {
  test('full rasterize: paint at texW×texH under setTransform(scale), FULL bitmap, capture-in transferred, fresh texId', async () => {
    const { posts, c } = client();
    const env = makeEnv();
    const host = c.makeRasterHost(env);
    const h1 = await host.rasterize(req({ scale: 0.5, texW: 150, texH: 100 }), new AbortController().signal);
    const h2 = await host.rasterize(req(), new AbortController().signal);
    assert.equal(h1.texId, 1);
    assert.equal(h2.texId, 2, 'fresh texId per rasterize (the sealed torn-texture kill)');

    assert.equal(env.painted[0].w, 150);
    assert.equal(env.painted[0].h, 100);
    const t = env.painted[0].ops.filter((o) => Array.isArray(o) && o[0] === 'setTransform');
    assert.deepEqual(t[0], ['setTransform', 0.5, 0, 0, 0.5, 0, 0], 'paint under the §16 scale');

    const cap = posts.filter((p) => p.msg.type === 'comp/capture-in');
    assert.equal(cap.length, 2);
    assert.equal(cap[0].msg.capture.texId, 1);
    assert.equal(cap[0].msg.capture.dirty, null);
    assert.equal(cap[0].msg.capture.bitmap.crop.w, 150, 'full bitmap covers texW');
    assert.deepEqual(cap[0].transfer, [cap[0].msg.capture.bitmap], 'the bitmap IS transferred');
    assert.strictEqual(cap[0].msg.capture.boxes, SNAP.boxes, '§5.2 boxes ride the capture');
    assert.equal(cap[0].msg.capture.scale, 0.5);
    assert.equal(cap[0].msg.capture.paneId, 'pane:z', 'the REAL pane identity rides the capture (profiler labels — a hardcoded id fails here)');
  });

  test('in-place partial: the SAME handle OBJECT + texel dirty + CROPPED bitmap; unresolvable dirty degrades to FULL', async () => {
    const { posts, c } = client();
    const host = c.makeRasterHost(makeEnv());
    const prev = await host.rasterize(req(), new AbortController().signal);
    const h = await host.rasterize(req({ dirty: { x: 8, y: 4, w: 16, h: 8 }, previous: prev }), new AbortController().signal);
    assert.strictEqual(h, prev, 'in-place returns req.previous ITSELF — the sealed controller detects in-place by IDENTITY (review L3-P1 HIGH)');
    const cap = posts.filter((p) => p.msg.type === 'comp/capture-in')[1].msg.capture;
    assert.deepEqual(cap.dirty, { x: 8, y: 4, w: 16, h: 8 });
    assert.deepEqual(cap.bitmap.crop, { x: 8, y: 4, w: 16, h: 8 }, 'bitmap cropped EXACTLY to the texel rect');

    const h3 = await host.rasterize(req({ dirty: { x: 500, y: 0, w: 4, h: 4 }, previous: prev }), new AbortController().signal);
    assert.notEqual(h3.texId, prev.texId, 'unresolvable dirty ⇒ FULL repaint on a fresh texId');
    const cap3 = posts.filter((p) => p.msg.type === 'comp/capture-in')[2].msg.capture;
    assert.equal(cap3.dirty, null);
  });

  test('abort contract: pre-abort throws before painting; abort-during-bitmap posts NOTHING and closes the bitmap', async () => {
    const { posts, c } = client();
    const ab = new AbortController();
    ab.abort();
    const host = c.makeRasterHost(makeEnv());
    await assert.rejects(host.rasterize(req(), ab.signal));
    assert.equal(posts.filter((p) => p.msg.type === 'comp/capture-in').length, 0);

    // abort while the bitmap factory is in flight
    let releaseBitmap;
    const bm = { width: 300, height: 200, crop: null, closed: 0, close() { this.closed++; } };
    const env2 = {
      makeCanvas: makeEnv().makeCanvas,
      createBitmap: () => new Promise((r) => { releaseBitmap = () => r(bm); }),
    };
    const ab2 = new AbortController();
    const host2 = c.makeRasterHost(env2);
    const p = host2.rasterize(req(), ab2.signal);
    ab2.abort();
    releaseBitmap();
    await assert.rejects(p);
    assert.equal(posts.filter((x) => x.msg.type === 'comp/capture-in').length, 0, 'NEVER posted after abort (in-place contract)');
    assert.equal(bm.closed, 1, 'the orphan bitmap is closed');
  });

  test('dispose(handle) → comp/capture-drop with the handle texId', async () => {
    const { posts, c } = client();
    const host = c.makeRasterHost(makeEnv());
    const h = await host.rasterize(req(), new AbortController().signal);
    host.dispose(h);
    const drops = posts.filter((p) => p.msg.type === 'comp/capture-drop');
    assert.deepEqual(drops.map((d) => d.msg.texId), [h.texId]);
  });

  test('INTEGRATION with the SEALED controller: an in-place refresh never drops the live texture (the L3-P1 HIGH repro)', async () => {
    const { posts, c } = client();
    const host = c.makeRasterHost(makeEnv());
    // the REAL sealed controller + the REAL sealed ResourcePool (the capture-replay B1 pattern)
    const rt = createEffectRuntime({ id: 'l3-int', initial: 'on', states: { on: {} } }, {});
    const timers = { set: (cb) => { cb(); return 0; }, clear: () => {} };   // immediate timers — deterministic
    let now = 0;
    const controller = createCaptureController({
      pool: rt.resources, raster: host, timers, now: () => now,
      onError: (e) => { throw e; },
    });
    const snapshotFn = () => SNAP;
    controller.arm('pane-x', snapshotFn);
    controller.confirmDrag('pane-x');
    await new Promise((r) => setTimeout(r, 0));        // let the first rasterize resolve
    assert.equal(controller.isReady('pane-x'), true);
    const before = posts.filter((p) => p.msg.type === 'comp/capture-in').length;
    assert.equal(before, 1);

    now += 1000;                                       // clear the 30 Hz coalescing window
    controller.notifyContentChanged('pane-x', { x: 8, y: 8, w: 16, h: 8 });
    await new Promise((r) => setTimeout(r, 0));

    const capIns = posts.filter((p) => p.msg.type === 'comp/capture-in').map((p) => p.msg.capture);
    const drops = posts.filter((p) => p.msg.type === 'comp/capture-drop');
    assert.equal(capIns.length, 2, 'the refresh re-captured');
    assert.deepEqual(capIns[1].dirty, { x: 8, y: 8, w: 16, h: 8 }, 'the damage advisory rode in texel space');
    assert.equal(capIns[1].texId, capIns[0].texId, 'in-place: same texId');
    assert.equal(drops.length, 0, 'the LIVE texture is NEVER dropped by an in-place refresh');
    assert.equal(controller.isReady('pane-x'), true);
  });
});
