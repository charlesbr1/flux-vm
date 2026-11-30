// src/layout/substrate-texture.test.mjs — P-LM palier-3 L2 gate for the capture-texture
// station. Write-time-complete matrix over ops {captureIn-full, captureIn-dirty, drop, flush,
// reads} × texId states {unknown, live, dropped} × free-list states {empty, same-bucket,
// other-bucket} × validation branches (all six warn codes) × cap regimes {under, over, 0} —
// plus the two lifecycle invariants (every bitmap closed exactly once; created == live + free
// + destroyed) held by a seeded LCG fuzz, and the accounting oracle. Kill-targets named per
// test (mutation-checked at gate time, cp-backup discipline).
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { createTextureStation, DEFAULT_FREE_BYTES_CAP } from './substrate-texture.ts';
import { bucketBytes } from './capture-geometry.ts';

// ── fakes ──────────────────────────────────────────────────────────────────────────────────────

function makeFakeGpu() {
  let nextId = 1;
  const alive = new Set();
  const gpu = {
    allocs: 0,
    destroys: 0,
    copies: [],
    destroyedIds: [],
    createTexture(bw, bh, label) {
      gpu.allocs++;
      const t = { id: nextId++, bw, bh, label };
      alive.add(t);
      return t;
    },
    copyExternalImage(src, dst, w, h) {
      if (!alive.has(dst.texture)) throw new Error('copy into a destroyed texture');
      gpu.copies.push({
        srcW: src.source.width, srcH: src.source.height,
        srcOrigin: { ...src.origin }, dstTexId: dst.texture.id, dstOrigin: { ...dst.origin },
        w, h,
      });
    },
    destroyTexture(t) {
      if (!alive.has(t)) throw new Error('double destroy');
      alive.delete(t);
      gpu.destroys++;
      gpu.destroyedIds.push(t.id);
    },
    alive,
  };
  return gpu;
}

const makeBitmap = (w, h) => {
  const b = { width: w, height: h, closed: 0, close() { b.closed++; } };
  return b;
};

const BOXES = Object.freeze([{ id: 'b0', rectDev: { x: 2, y: 2, w: 20, h: 10 }, anchorDev: { x: 12, y: 7 } }]);

/** A full-frame payload: 50×30 texels in a 64×64 bucket (defaults overridable). */
function fullMsg(over = {}) {
  const texW = over.texW ?? 50;
  const texH = over.texH ?? 30;
  return {
    paneId: 'p1', texId: 1, texW, texH,
    bucketW: 64, bucketH: 64, scale: 1, wDev: texW, hDev: texH,
    boxes: BOXES, dirty: null,
    bitmap: makeBitmap(texW, texH),
    ...over,
  };
}

function station(opts) {
  const gpu = makeFakeGpu();
  const warns = [];
  const st = createTextureStation(gpu, { onWarn: (code, texId) => warns.push({ code, texId }), ...opts });
  return { gpu, st, warns };
}

const B64 = bucketBytes(64, 64);

// ── review L2-F1: the default cap must survive the sealed controller's SWAP ORDER ─────────────
test('default cap survives the controller swap order at 2 concurrent panes — steady state reuses, zero churn', () => {
  // The controller swaps as [capture-in FRESH texId → capture-drop OLD], so each recapturing
  // pane keeps ONE parked partner per bucket. Real laptop scene: 70/30 split at dpr 2 → buckets
  // 2048×1920 (15.0 MiB) + 960×1984 (7.3 MiB), Σ 22.3 MiB. The old 16 MiB cap FIFO-evicted the
  // partner the next cycle needed → ZERO reuse ≈ 670 MiB/s VRAM churn mid-drag; the 64 MiB
  // default parks both partners and steady state allocates nothing.
  const { st, gpu } = station();
  let nextId = 1;
  const live = new Map();
  const cycle = (pane, bw, bh) => {
    const texId = nextId++;
    st.captureIn(fullMsg({ paneId: pane, texId, texW: bw - 10, texH: bh - 10, bucketW: bw, bucketH: bh, wDev: bw - 10, hDev: bh - 10 }));
    if (live.has(pane)) st.drop(live.get(pane));
    live.set(pane, texId);
  };
  cycle('a', 2048, 1920); cycle('b', 960, 1984);   // seed: allocates both buckets
  cycle('a', 2048, 1920); cycle('b', 960, 1984);   // second cycle: partners parked
  const allocs0 = gpu.allocs, destroys0 = gpu.destroys;
  for (let i = 0; i < 20; i++) { cycle('a', 2048, 1920); cycle('b', 960, 1984); }
  assert.equal(gpu.allocs, allocs0, `steady state allocates ZERO textures (parked partners reused): +${gpu.allocs - allocs0}`);
  assert.equal(gpu.destroys, destroys0, `steady state destroys ZERO (nothing evicted): +${gpu.destroys - destroys0}`);
});

// ── captureIn full ─────────────────────────────────────────────────────────────────────────────

describe('captureIn full', () => {
  test('unknown texId + empty free-list: creates, copies full at origin 0, closes, entry verbatim', () => {
    const { gpu, st, warns } = station();
    const msg = fullMsg();
    assert.equal(st.captureIn(msg), true);
    assert.equal(gpu.allocs, 1);
    assert.deepEqual(gpu.copies, [{
      srcW: 50, srcH: 30, srcOrigin: { x: 0, y: 0 }, dstTexId: 1, dstOrigin: { x: 0, y: 0 }, w: 50, h: 30,
    }]);
    assert.equal(msg.bitmap.closed, 1);
    const e = st.get(1);
    assert.ok(e);
    assert.equal(e.texW, 50);
    assert.equal(e.texH, 30);
    assert.equal(e.bucketW, 64);
    assert.equal(e.bucketH, 64);
    assert.equal(e.scale, 1);
    assert.equal(e.wDev, 50);
    assert.equal(e.hDev, 30);
    assert.equal(e.paneId, 'p1');
    assert.strictEqual(e.boxes, BOXES);           // verbatim REFERENCE — no copy, no remap
    assert.match(e.texture.label, /^comp-cap:64x64:p1$/);
    assert.equal(st.heldBytes(), B64);
    assert.equal(st.freeBytes(), 0);
    assert.equal(st.count(), 1);
    assert.equal(warns.length, 0);
  });

  test('same-bucket free-list REUSE: drop then re-capture allocates nothing [kill: reuse-disabled]', () => {
    const { gpu, st } = station();
    st.captureIn(fullMsg({ texId: 1 }));
    const first = st.get(1).texture;
    st.drop(1);
    assert.equal(st.captureIn(fullMsg({ texId: 2, paneId: 'p2' })), true);
    assert.equal(gpu.allocs, 1, 'reuse must not allocate');
    assert.strictEqual(st.get(2).texture, first, 'the parked texture is reused');
    assert.equal(st.freeBytes(), 0);
    assert.equal(st.heldBytes(), B64);
  });

  test('other-bucket-only free-list: allocates fresh, free-list untouched', () => {
    const { gpu, st } = station();
    st.captureIn(fullMsg({ texId: 1, bucketW: 128, bucketH: 64, texW: 100, texH: 60, bitmap: makeBitmap(100, 60) }));
    st.drop(1);
    assert.equal(st.freeBytes(), bucketBytes(128, 64));
    st.captureIn(fullMsg({ texId: 2 }));
    assert.equal(gpu.allocs, 2);
    assert.equal(st.freeBytes(), bucketBytes(128, 64), 'mismatched bucket stays parked');
  });

  test('replace on LIVE texId, same bucket: overwrite in place — no alloc, no park, meta refreshed', () => {
    const { gpu, st } = station();
    st.captureIn(fullMsg());
    const tex = st.get(1).texture;
    const boxes2 = [{ id: 'b1', rectDev: { x: 0, y: 0, w: 8, h: 8 }, anchorDev: { x: 4, y: 4 } }];
    assert.equal(st.captureIn(fullMsg({ texW: 40, texH: 20, bitmap: makeBitmap(40, 20), boxes: boxes2, scale: 0.5, wDev: 80, hDev: 40 })), true);
    assert.equal(gpu.allocs, 1);
    assert.equal(st.freeBytes(), 0);
    const e = st.get(1);
    assert.strictEqual(e.texture, tex);
    assert.equal(e.texW, 40);
    assert.equal(e.scale, 0.5);
    assert.equal(e.wDev, 80);
    assert.strictEqual(e.boxes, boxes2);
    assert.equal(gpu.copies[1].w, 40);
    assert.equal(gpu.copies[1].h, 20);
  });

  test('replace on LIVE texId, DIFFERENT bucket: old parks in the free-list first [kill: replace-leaks-old]', () => {
    const { gpu, st } = station();
    st.captureIn(fullMsg());
    const old = st.get(1).texture;
    assert.equal(st.captureIn(fullMsg({ bucketW: 128, bucketH: 128, texW: 100, texH: 100, bitmap: makeBitmap(100, 100) })), true);
    assert.equal(gpu.allocs, 2);
    assert.equal(gpu.destroys, 0, 'old texture parked, not destroyed');
    assert.ok(gpu.alive.has(old), 'old texture still alive in the free-list');
    assert.equal(st.freeBytes(), B64);
    assert.equal(st.heldBytes(), bucketBytes(128, 128));
    assert.equal(st.count(), 1);
  });

  test('bitmap dims ≠ texW×texH: refused, closed, zero copies — BOTH axes [kill: height-only-check]', () => {
    const { gpu, st, warns } = station();
    // vary EACH axis independently (the guard must check width AND height, not just one)
    for (const bad of [makeBitmap(50, 29), makeBitmap(49, 30), makeBitmap(51, 30), makeBitmap(50, 31)]) {
      const msg = fullMsg({ bitmap: bad });
      assert.equal(st.captureIn(msg), false, `${bad.width}×${bad.height}`);
      assert.equal(bad.closed, 1);
    }
    assert.equal(gpu.copies.length, 0);
    assert.equal(gpu.allocs, 0);
    assert.ok(warns.every((w) => w.code === 'bitmap-dims-mismatch'));
    assert.equal(st.get(1), null);
  });

  test('bad dims: texW/texH 0 (BOTH axes) · negative · payload exceeding its bucket — all refused + closed', () => {
    const { gpu, st, warns } = station();
    // texW:0 AND texH:0 — the ==0 lower bound must be tested on BOTH axes (a `>0`→`>=0` mutant
    // on either would silently accept a 0-dim payload)
    for (const over of [{ texW: 0 }, { texH: 0 }, { texW: -1 }, { texH: -3 }, { texW: 65 }, { texH: 65 }]) {
      const msg = fullMsg(over);
      assert.equal(st.captureIn(msg), false, JSON.stringify(over));
      assert.equal(msg.bitmap.closed, 1);
    }
    assert.equal(gpu.allocs, 0);
    assert.equal(warns.length, 6);
    assert.ok(warns.every((w) => w.code === 'bad-dims'));
  });
});

// ── captureIn dirty ────────────────────────────────────────────────────────────────────────────

describe('captureIn dirty', () => {
  const seed = (st) => st.captureIn(fullMsg());

  test('happy path: subrect copy at the dirty origin, exact size, no alloc [kill: subrect-origin-zeroed]', () => {
    const { gpu, st } = station();
    seed(st);
    const boxes2 = [{ id: 'b2', rectDev: { x: 1, y: 1, w: 4, h: 4 }, anchorDev: { x: 3, y: 3 } }];
    const msg = fullMsg({ dirty: { x: 8, y: 4, w: 16, h: 8 }, bitmap: makeBitmap(16, 8), boxes: boxes2 });
    assert.equal(st.captureIn(msg), true);
    assert.equal(gpu.allocs, 1, 'no allocation on a damage patch');
    assert.equal(gpu.copies.length, 2);
    assert.deepEqual(gpu.copies[1], {
      srcW: 16, srcH: 8, srcOrigin: { x: 0, y: 0 }, dstTexId: 1, dstOrigin: { x: 8, y: 4 }, w: 16, h: 8,
    });
    assert.equal(msg.bitmap.closed, 1);
    assert.strictEqual(st.get(1).boxes, boxes2, 'content metadata refreshed on a patch');
  });

  test('dirty flush to the EXACT edge is ACCEPTED (x+w==texW, y+h==texH) [kill: bounds >→>=]', () => {
    // content that stops at the right/bottom border is the common case; the bound is `> texW`,
    // NOT `>= texW`. A `>=` mutation would silently refuse every edge-flush repair (the border
    // band stops refreshing). Test BOTH axes at the exact edge (texW=50, texH=30).
    for (const dirty of [
      { x: 34, y: 0, w: 16, h: 8 },     // x+w = 50 == texW
      { x: 0, y: 22, w: 8, h: 8 },      // y+h = 30 == texH
      { x: 0, y: 0, w: 50, h: 30 },     // full-cover (both edges flush)
    ]) {
      const { gpu, st } = station();
      seed(st);
      const msg = fullMsg({ dirty, bitmap: makeBitmap(dirty.w, dirty.h) });
      assert.equal(st.captureIn(msg), true, `edge-flush ${JSON.stringify(dirty)} must be accepted`);
      assert.deepEqual(gpu.copies[1].dstOrigin, { x: dirty.x, y: dirty.y });
      assert.equal(gpu.copies[1].w, dirty.w);
      assert.equal(msg.bitmap.closed, 1);
    }
  });

  test('unknown texId: refused (dirty-unknown-tex), closed, zero copies', () => {
    const { gpu, st, warns } = station();
    const msg = fullMsg({ dirty: { x: 0, y: 0, w: 8, h: 8 }, bitmap: makeBitmap(8, 8) });
    assert.equal(st.captureIn(msg), false);
    assert.equal(msg.bitmap.closed, 1);
    assert.equal(gpu.copies.length, 0);
    assert.deepEqual(warns, [{ code: 'dirty-unknown-tex', texId: 1 }]);
  });

  test('target mismatch: texW drift AND bucket drift each refuse [kill: dirty-mismatch-accepted]', () => {
    const { st, warns } = station();
    seed(st);
    for (const over of [{ texW: 51 }, { texH: 31 }, { bucketW: 128 }, { bucketH: 128 }]) {
      const msg = fullMsg({ ...over, dirty: { x: 0, y: 0, w: 8, h: 8 }, bitmap: makeBitmap(8, 8) });
      assert.equal(st.captureIn(msg), false, JSON.stringify(over));
      assert.equal(msg.bitmap.closed, 1);
    }
    assert.equal(warns.filter((w) => w.code === 'dirty-target-mismatch').length, 4);
  });

  test('out-of-bounds rects: escape right/bottom, negative origin, degenerate w/h — all refused', () => {
    const { st, warns } = station();
    seed(st);
    for (const dirty of [
      { x: 40, y: 0, w: 11, h: 8 },    // x+w = 51 > 50
      { x: 0, y: 24, w: 8, h: 7 },     // y+h = 31 > 30
      { x: -1, y: 0, w: 8, h: 8 },
      { x: 0, y: -2, w: 8, h: 8 },
      { x: 0, y: 0, w: 0, h: 8 },
      { x: 0, y: 0, w: 8, h: 0 },
    ]) {
      const msg = fullMsg({ dirty, bitmap: makeBitmap(Math.max(1, dirty.w), Math.max(1, dirty.h)) });
      assert.equal(st.captureIn(msg), false, JSON.stringify(dirty));
      assert.equal(msg.bitmap.closed, 1);
    }
    assert.equal(warns.filter((w) => w.code === 'dirty-out-of-bounds').length, 6);
  });

  test('bitmap ≠ dirty dims: refused (dirty-bitmap-mismatch) — BOTH axes [kill: height-only-check]', () => {
    const { st, warns } = station();
    seed(st);
    for (const bad of [makeBitmap(16, 9), makeBitmap(15, 8), makeBitmap(17, 8), makeBitmap(16, 7)]) {
      const msg = fullMsg({ dirty: { x: 0, y: 0, w: 16, h: 8 }, bitmap: bad });
      assert.equal(st.captureIn(msg), false, `${bad.width}×${bad.height}`);
      assert.equal(bad.closed, 1);
    }
    assert.ok(warns.every((w) => w.code === 'dirty-bitmap-mismatch'));
  });
});

// ── drop / free-list cap / flush ───────────────────────────────────────────────────────────────

describe('drop & free-list', () => {
  test('drop: entry leaves, texture parks (NOT destroyed), bytes move held→free [kill: heldBytes-counts-free]', () => {
    const { gpu, st } = station();
    st.captureIn(fullMsg());
    st.drop(1);
    assert.equal(st.get(1), null);
    assert.equal(st.count(), 0);
    assert.equal(st.heldBytes(), 0);
    assert.equal(st.freeBytes(), B64);
    assert.equal(gpu.destroys, 0);
  });

  test('drop unknown + double drop: no-ops, counts stable', () => {
    const { gpu, st } = station();
    st.captureIn(fullMsg());
    st.drop(99);
    st.drop(1);
    st.drop(1);
    assert.equal(st.freeBytes(), B64);
    assert.equal(gpu.destroys, 0);
  });

  test('cap eviction destroys OLDEST-FREED first; reuse takes MOST-RECENTLY-FREED [kill: fifo→lifo]', () => {
    const { gpu, st } = station({ freeBytesCap: 2 * B64 });
    for (let i = 1; i <= 3; i++) st.captureIn(fullMsg({ texId: i }));
    const t = [st.get(1).texture, st.get(2).texture, st.get(3).texture];
    st.drop(1);                       // freed order: t1 (oldest)
    st.drop(2);
    st.drop(3);                       // 3×B64 > cap 2×B64 → t1 evicted
    assert.equal(gpu.destroys, 1);
    assert.deepEqual(gpu.destroyedIds, [t[0].id], 'the OLDEST-freed is destroyed');
    assert.equal(st.freeBytes(), 2 * B64);
    st.captureIn(fullMsg({ texId: 4 }));
    assert.strictEqual(st.get(4).texture, t[2], 'reuse takes the most-recently-freed (warmest)');
  });

  test('cap 0 disables the free-list: drop destroys immediately', () => {
    const { gpu, st } = station({ freeBytesCap: 0 });
    st.captureIn(fullMsg());
    st.drop(1);
    assert.equal(gpu.destroys, 1);
    assert.equal(st.freeBytes(), 0);
  });

  test('flush destroys live + free, zeroes accounting, station keeps working', () => {
    const { gpu, st } = station();
    st.captureIn(fullMsg({ texId: 1 }));
    st.captureIn(fullMsg({ texId: 2 }));
    st.drop(1);
    st.flush();
    assert.equal(gpu.destroys, 2);
    assert.equal(gpu.alive.size, 0);
    assert.equal(st.heldBytes() + st.freeBytes() + st.count(), 0);
    assert.equal(st.get(2), null);
    assert.equal(st.captureIn(fullMsg({ texId: 3 })), true);
    assert.ok(st.get(3));
  });
});

// ── accounting oracle + fuzz ───────────────────────────────────────────────────────────────────

describe('invariants', () => {
  test('scripted accounting oracle across mixed ops [kill: accounting-drift]', () => {
    const { st } = station({ freeBytesCap: DEFAULT_FREE_BYTES_CAP });
    st.captureIn(fullMsg({ texId: 1 }));
    st.captureIn(fullMsg({ texId: 2, bucketW: 128, bucketH: 64, texW: 100, texH: 33, bitmap: makeBitmap(100, 33) }));
    assert.equal(st.heldBytes(), B64 + bucketBytes(128, 64));
    st.drop(2);
    assert.equal(st.heldBytes(), B64);
    assert.equal(st.freeBytes(), bucketBytes(128, 64));
    st.captureIn(fullMsg({ texId: 1, bucketW: 128, bucketH: 64, texW: 100, texH: 33, bitmap: makeBitmap(100, 33) }));   // migration reuses the parked 128×64
    assert.equal(st.heldBytes(), bucketBytes(128, 64));
    assert.equal(st.freeBytes(), B64, 'the migrated-away 64×64 parked in its place');
  });

  test('seeded LCG fuzz 600 ops vs a reference model: bytes exact · alive == live+free · every bitmap closed once · free ≤ cap', () => {
    let s = 0xC0FFEE;
    const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x80000000;
    const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
    const CAP = 3 * B64;
    const { gpu, st } = station({ freeBytesCap: CAP });
    const bitmaps = [];
    const BUCKETS = [[64, 64], [128, 64], [64, 128]];
    let nextTexId = 1;

    // ── reference model: live map texId→bucket + a FIFO free-list of bucket PAIRS (the station
    //    keys reuse on the (bw,bh) pair — 128×64 never serves a 64×128 despite equal bytes) ──
    const refLive = new Map();
    const refFree = [];                                // [{bw, bh}] — index 0 = oldest-freed
    const refFreeTotal = () => refFree.reduce((a, f) => a + bucketBytes(f.bw, f.bh), 0);
    const refPark = (bw, bh) => {
      refFree.push({ bw, bh });
      while (refFreeTotal() > CAP && refFree.length) refFree.shift();
    };
    const refAcquire = (bw, bh) => {
      for (let i = refFree.length - 1; i >= 0; i--) {  // most-recently-freed same-BUCKET first
        if (refFree[i].bw === bw && refFree[i].bh === bh) { refFree.splice(i, 1); return true; }
      }
      return false;
    };

    for (let op = 0; op < 600; op++) {
      const r = rnd();
      if (r < 0.45) {
        const [bw, bh] = pick(BUCKETS);
        const texW = 1 + Math.floor(rnd() * bw);
        const texH = 1 + Math.floor(rnd() * bh);
        const texId = rnd() < 0.3 && refLive.size ? pick([...refLive.keys()]) : nextTexId++;
        const bm = makeBitmap(texW, texH);
        bitmaps.push(bm);
        const prev = refLive.get(texId);
        st.captureIn(fullMsg({ texId, texW, texH, bucketW: bw, bucketH: bh, bitmap: bm }));
        if (prev !== undefined && prev.bw === bw && prev.bh === bh) {
          /* in-place overwrite — model unchanged */
        } else {
          if (prev !== undefined) refPark(prev.bw, prev.bh);
          refAcquire(bw, bh);
          refLive.set(texId, { bw, bh });
        }
      } else if (r < 0.62 && refLive.size) {
        const texId = pick([...refLive.keys()]);
        const e = st.get(texId);
        const valid = rnd() < 0.7;
        const w = valid ? 1 + Math.floor(rnd() * e.texW) : 8;
        const h = valid ? 1 + Math.floor(rnd() * e.texH) : 8;
        const dirty = valid
          ? { x: Math.floor(rnd() * (e.texW - w + 1)), y: Math.floor(rnd() * (e.texH - h + 1)), w, h }
          : { x: 10_000, y: 0, w: 8, h: 8 };
        const bm = makeBitmap(dirty.w, dirty.h);
        bitmaps.push(bm);
        st.captureIn(fullMsg({
          texId, dirty, bitmap: bm,
          texW: e.texW, texH: e.texH, bucketW: e.bucketW, bucketH: e.bucketH,
        }));
        // model unchanged — a patch (accepted or refused) never moves allocations
      } else if (r < 0.72 && rnd() < 0.5) {
        const bm = makeBitmap(8, 8);                   // refused payload (bad-dims): model unchanged, bitmap still closed
        bitmaps.push(bm);
        st.captureIn(fullMsg({ texId: nextTexId++, texW: 0, bitmap: bm }));
      } else if (r < 0.9) {
        const texId = refLive.size && rnd() < 0.8 ? pick([...refLive.keys()]) : 987654;
        st.drop(texId);
        const prev = refLive.get(texId);
        if (prev !== undefined) { refLive.delete(texId); refPark(prev.bw, prev.bh); }
      } else if (r < 0.95) {
        st.flush();
        refLive.clear();
        refFree.length = 0;
      }
      // ── invariants after EVERY op, station vs model ──
      let held = 0;
      for (const v of refLive.values()) held += bucketBytes(v.bw, v.bh);
      assert.equal(st.heldBytes(), held, `held drift at op ${op}`);
      assert.equal(st.count(), refLive.size, `count drift at op ${op}`);
      assert.equal(st.freeBytes(), refFreeTotal(), `free drift at op ${op}`);
      assert.ok(st.freeBytes() <= CAP, `free cap breached at op ${op}`);
      assert.equal(gpu.alive.size, st.count() + refFree.length, `alive ≠ live+free at op ${op}`);
    }
    for (const b of bitmaps) assert.equal(b.closed, 1, 'every bitmap closed exactly once');
  });
});
