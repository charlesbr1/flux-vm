// src/layout/capture-replay.test.mjs — volet B (spec §3/§5.4/§16 + SKIN-LAB riders). MATRIX
// LAID OUT AT WRITE TIME (house rule): dimensions × mechanisms, every cell discriminant.
//   poolBucket/uvRect/captureScale: grain matrix incl. never-pow2 pin + throw edges
//   premultiply/unpremultiply/compositeOver: known-value pins, round-trip quantization bound
//     (LCG sweep), premultiplied invariant, RGBA-length guard
//   clampBoxTranslationsPairwise: BIT-EXACT port equivalence vs the SEALED lab reference
//     (rigid-metrics.mjs) on a 2000-case LCG fuzz + snapped-disjoint safety invariant on every
//     case + rest-overlap→0 + λ=1 fast path + arity/finite throws + iteration monotony
//   measure: fake-DOM matrix (dpr rounding incl. butting-seam pin, nesting order, hidden/
//     exempt/visibility re-show, opacity product, borders/hairline/radius/%, clip push-pop,
//     boxes+anchors, replaced elements, lint throw/collect, full RISK_PROBES sweep, multi-line
//     text via fake Range with collapsed-whitespace edges, font compose, metrics seam)
//   paint: op-sequence goldens on a logging ctx (box/borders/ring/text/image/clips) +
//     TRANSLATION METAMORPHIC (all coords shift exactly) + unbalanced-clip throws (ctx restored)
//   controller: 20 scenarios (fast-flick, re-grab continuity, stale re-grab, 15 Hz coalescing
//     leading+trailing, budget gate, gen race, reject/retry, LRU entries/bytes + confirmed
//     exemption, 2048 cap, bucket migration, dispose, inert-after-dispose, re-entrant cbs,
//     measure-throw containment, external pool flush self-heal) — fake raster/timers/clock
//   integration: the REAL effect-runtime ResourcePool (createEffectRuntime) end to end
//   fuzz: seeded LCG op-machine ×3 seeds, invariants at EVERY step (≤1 in-flight/pane, no
//     double-dispose, handle conservation, pool coherence) + settle-order METAMORPHIC pin
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  CAPTURABLE_STYLES, CaptureStyleError, lintCapturableStyles, measure, paint,
  POOL_GRAIN, DEFAULT_MIN_RECAPTURE_MS,
  poolBucket, poolKey, uvRect, captureScale, bucketBytes,
  premultiply, unpremultiply, compositeOver,
  clampBoxTranslationsPairwise, createCaptureController,
} from './capture-replay.ts';
import { clampPairwiseScale, snapDelta, maxPairwiseOverlap } from '../../tests/gpu-oracle/skin-lab/rigid-metrics.mjs';
import { createEffectRuntime } from './effect-runtime.ts';
import { createContextBus } from './context-bus.ts';

// ── Shared fakes ──────────────────────────────────────────────────────────────────────────────

/** Deterministic LCG (Numerical Recipes) — never Math.random (house rule: zero flaky). */
const lcg = (seed) => {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0), s / 2 ** 32);
};

/** Fake DOM factory: elements carry their own rect/style/attrs; text nodes carry a LINE MODEL
 *  ({start,end,left,top,charW,height} — offsets outside every line are collapsed whitespace)
 *  that the fake Range reads, mirroring how real Range.getClientRects exposes line fragments. */
function makeDom({ dpr = 1, metrics = null } = {}) {
  const styles = new Map();
  const el = (tag, { rect = { left: 0, top: 0, width: 100, height: 100 }, style = {}, attrs = {}, children = [] } = {}) => {
    const node = {
      nodeType: 1, tagName: tag, childNodes: children,
      getBoundingClientRect: () => rect,
      getAttribute: (n) => (n in attrs ? attrs[n] : null),
    };
    styles.set(node, style);
    return node;
  };
  const txt = (data, lines = null) => ({ nodeType: 3, data, __lines: lines });
  const rectsFor = (node, a, b) => {
    const out = [];
    for (const L of node.__lines ?? []) {
      const s = Math.max(a, L.start);
      const e = Math.min(b, L.end);
      if (e <= s) continue;
      out.push({ left: L.left + (s - L.start) * L.charW, top: L.top, width: (e - s) * L.charW, height: L.height });
    }
    return out;
  };
  const env = {
    dpr,
    getComputedStyle: (node) => ({ getPropertyValue: (p) => (styles.get(node) ?? {})[p] ?? '' }),
    createRange: () => {
      let node = null;
      let a = 0;
      let b = 0;
      return {
        setStart: (n, o) => { node = n; a = o; },
        setEnd: (_n, o) => { b = o; },
        getClientRects: () => rectsFor(node, a, b),
      };
    },
    ...(metrics ? { fontMetrics: metrics } : {}),
  };
  return { el, txt, env };
}

function fakeCtx() {
  const log = [];
  const call = (name) => (...args) => { log.push([name, ...args]); };
  return {
    log,
    save: call('save'), restore: call('restore'), beginPath: call('beginPath'),
    scale: call('scale'),
    moveTo: call('moveTo'), arcTo: call('arcTo'), closePath: call('closePath'),
    rect: call('rect'), clip: call('clip'), fill: call('fill'),
    fillRect: call('fillRect'), fillText: call('fillText'), drawImage: call('drawImage'),
    set fillStyle(v) { log.push(['fillStyle', v]); },
    set font(v) { log.push(['font', v]); },
    set globalAlpha(v) { log.push(['alpha', v]); },
    set textBaseline(v) { log.push(['baseline', v]); },
  };
}

function fakeTimers() {
  let clock = 0;
  let seq = 0;
  const due = new Map();
  return {
    setTimeout(cb, ms) { const h = ++seq; due.set(h, { at: clock + Math.max(0, ms), cb }); return h; },
    clearTimeout(h) { due.delete(h); },
    now: () => clock,
    pending: () => due.size,
    advance(ms) {
      clock += ms;
      for (;;) {
        let best = null;
        for (const [h, t] of due) if (t.at <= clock && (best === null || t.at < due.get(best).at)) best = h;
        if (best === null) return;
        const t = due.get(best);
        due.delete(best);
        t.cb();
      }
    },
  };
}

/** Contract-faithful ResourcePool fake (mirrors the sealed createResourcePool semantics:
 *  hold cancels a pending release; release schedules dispose; flush disposes NOW). */
function fakePool(timers) {
  const entries = new Map();
  return {
    hold(key, make, dispose) {
      const e = entries.get(key);
      if (e) {
        if (e.timer !== null) { timers.clearTimeout(e.timer); e.timer = null; }
        return e.value;
      }
      const value = make();
      entries.set(key, { value, dispose, timer: null });
      return value;
    },
    release(key, afterMs) {
      const e = entries.get(key);
      if (!e) return;
      if (e.timer !== null) timers.clearTimeout(e.timer);
      e.timer = timers.setTimeout(() => { entries.delete(key); e.dispose(e.value); }, afterMs);
    },
    has: (k) => entries.has(k),
    flush() {
      for (const [k, e] of entries) {
        if (e.timer !== null) timers.clearTimeout(e.timer);
        entries.delete(k);
        e.dispose(e.value);
      }
    },
    _size: () => entries.size,
  };
}

/** Manual-settle raster host: tests resolve/reject flights explicitly; every handle's lifetime
 *  is ledgered (double-dispose = instant assert). */
function fakeRaster() {
  let nextId = 0;
  const flights = [];
  const created = new Set();
  const disposed = new Set();
  return {
    flights, created, disposed,
    rasterize(req, signal) {
      return new Promise((resolve, reject) => {
        flights.push({ req, signal, settled: false,
          resolve() { this.settled = true; const h = { id: ++nextId, w: req.texW, h: req.texH }; created.add(h); resolve(h); return h; },
          resolveInPlace() {
            assert.notEqual(req.previous, null, 'in-place needs req.previous');
            this.settled = true; resolve(req.previous); return req.previous;
          },
          reject(err) { this.settled = true; reject(err); },
        });
      });
    },
    dispose(h) {
      assert.equal(disposed.has(h), false, `double-dispose of handle ${h.id}`);
      assert.equal(created.has(h), true, 'disposing an unknown handle');
      disposed.add(h);
    },
    oldestPending: () => flights.find((f) => !f.settled),
    live: () => [...created].filter((h) => !disposed.has(h)),
  };
}

const drain = () => new Promise((r) => setImmediate(r));

/** Minimal valid snapshot of given device size (measure() output shape, hand-built). */
const snapOf = (wDev, hDev, boxes = []) => ({ wDev, hDev, dpr: 1, ops: [], boxes, violations: [] });

function makeController({ minRecaptureMs = 50, maxEntries = 6, maxBytes = 64 << 20, releaseAfterMs = 250, maxCaptureSide = 2048, budget = undefined } = {}) {
  const timers = fakeTimers();
  const pool = fakePool(timers);
  const raster = fakeRaster();
  const errors = [];
  const ctl = createCaptureController({
    pool, raster, timers, now: timers.now,
    onError: (err, where) => errors.push([String(err && err.message ? err.message : err), where]),
    minRecaptureMs, maxEntries, maxBytes, releaseAfterMs, maxCaptureSide,
    ...(budget ? { budget } : {}),
  });
  return { ctl, timers, pool, raster, errors };
}

// ── Pool policy matrix ────────────────────────────────────────────────────────────────────────

describe('capture-replay — pool policy (§16 grain/cap arithmetic)', () => {
  test('poolBucket: 64-grain ceil matrix, NEVER pow2', () => {
    for (const [px, want] of [[1, 64], [63, 64], [64, 64], [65, 128], [128, 128], [129, 192], [1024, 1024], [1025, 1088], [2048, 2048], [2049, 2112]]) {
      assert.equal(poolBucket(px), want, `poolBucket(${px})`);
    }
    assert.equal(POOL_GRAIN, 64);
    // the anti-pow2 pin: 1025 must cost 1088, not 2048 (§16 « jamais pow2 »)
    assert.notEqual(poolBucket(1025), 2048);
  });

  test('poolBucket: throws on degenerate sizes', () => {
    for (const bad of [0, -1, NaN, Infinity, -Infinity]) {
      assert.throws(() => poolBucket(bad), /poolBucket/, `poolBucket(${bad})`);
    }
  });

  test('poolKey embeds pane and bucket (continuity is per-pane, per-size)', () => {
    assert.equal(poolKey('pane:a', 128, 64), 'capture:pane:a:128x64');
    assert.notEqual(poolKey('pane:a', 128, 64), poolKey('pane:b', 128, 64));
    assert.notEqual(poolKey('pane:a', 128, 64), poolKey('pane:a', 192, 64));
  });

  test('uvRect: exact subrect fractions, top-left anchored', () => {
    assert.deepEqual(uvRect(100, 50, 128, 64), { u0: 0, v0: 0, u1: 100 / 128, v1: 50 / 64 });
    assert.deepEqual(uvRect(128, 64, 128, 64), { u0: 0, v0: 0, u1: 1, v1: 1 });
    assert.throws(() => uvRect(129, 64, 128, 64), /uvRect/);
    assert.throws(() => uvRect(0, 64, 128, 64), /uvRect/);
  });

  test('captureScale: identity under the cap, exact ratio above (§16 long side)', () => {
    assert.equal(captureScale(2048, 100, 2048), 1);
    assert.equal(captureScale(100, 2048, 2048), 1);
    assert.equal(captureScale(4096, 100, 2048), 0.5);
    assert.equal(captureScale(100, 4096, 2048), 0.5);
    assert.equal(captureScale(3000, 3000, 2048), 2048 / 3000);
    // cap-never-exceeded pin: ceil(long·scale) stays ≤ maxSide at the boundary and far past it
    for (const long of [2049, 4097, 100_000]) {
      const s = captureScale(long, 10, 2048);
      assert.ok(Math.ceil(long * s) <= 2048, `ceil(${long}·scale) breached the cap`);
    }
  });

  test('bucketBytes: RGBA arithmetic', () => {
    assert.equal(bucketBytes(128, 64), 128 * 64 * 4);
  });
});

// ── Premultiply reference (§16 byte-exactness) ────────────────────────────────────────────────

describe('capture-replay — premultiplied byte reference', () => {
  test('premultiply: known-value matrix + premultiplied invariant (c ≤ a)', () => {
    const b = new Uint8Array([255, 128, 0, 255, 200, 100, 50, 128, 255, 255, 255, 0]);
    premultiply(b);
    assert.deepEqual([...b], [255, 128, 0, 255, 100, 50, 25, 128, 0, 0, 0, 0]);
    for (let i = 0; i < b.length; i += 4) {
      for (let c = 0; c < 3; c++) assert.ok(b[i + c] <= b[i + 3], 'premultiplied invariant');
    }
  });

  test('unpremultiply: known values, a=0 zeroes color', () => {
    const b = new Uint8Array([100, 50, 25, 128, 7, 9, 11, 0]);
    unpremultiply(b);
    assert.deepEqual([...b], [199, 100, 50, 128, 0, 0, 0, 0]);
    // invalid premultiplied input (channel > alpha) clamps instead of overflowing
    const bad = new Uint8Array([200, 0, 0, 100]);
    unpremultiply(bad);
    assert.deepEqual([...bad], [255, 0, 0, 100]);
  });

  test('round-trip bound: |x − un(pre(x))| ≤ ceil(128/a), exact at a=255 (LCG sweep)', () => {
    const rnd = lcg(0xC0FFEE);
    for (let k = 0; k < 2000; k++) {
      const a = 1 + Math.floor(rnd() * 255);
      const x = Math.floor(rnd() * 256);
      const b = new Uint8Array([x, x, x, a]);
      premultiply(b);
      unpremultiply(b);
      const bound = a === 255 ? 0 : Math.ceil(128 / a);
      assert.ok(Math.abs(b[0] - x) <= bound, `a=${a} x=${x} got ${b[0]} (bound ${bound})`);
    }
  });

  test('compositeOver: opaque replaces, void keeps, half-alpha algebra exact; src untouched', () => {
    const dst = new Uint8Array([50, 50, 50, 200]);
    const src = new Uint8Array([100, 0, 0, 100]);
    compositeOver(dst, src);
    assert.deepEqual([...dst], [130, 30, 30, 222]);   // 100+round(50·155/255)=130 · a: 100+round(200·155/255)=222
    assert.deepEqual([...src], [100, 0, 0, 100], 'src is read-only');

    const d2 = new Uint8Array([10, 20, 30, 40]);
    compositeOver(d2, new Uint8Array([200, 150, 100, 255]));
    assert.deepEqual([...d2], [200, 150, 100, 255], 'opaque src replaces');

    const d3 = new Uint8Array([10, 20, 30, 40]);
    compositeOver(d3, new Uint8Array([0, 0, 0, 0]));
    assert.deepEqual([...d3], [10, 20, 30, 40], 'fully transparent src keeps dst');
  });

  test('RGBA-length and size-mismatch guards throw', () => {
    assert.throws(() => premultiply(new Uint8Array(5)), /RGBA/);
    assert.throws(() => unpremultiply(new Uint8Array(3)), /RGBA/);
    assert.throws(() => compositeOver(new Uint8Array(4), new Uint8Array(8)), /size mismatch/);
    assert.throws(() => compositeOver(new Uint8Array(6), new Uint8Array(6)), /RGBA/);
  });
});

// ── Pairwise clamp — port of the SEALED lab reference ─────────────────────────────────────────

describe('capture-replay — clampBoxTranslationsPairwise (H3 port)', () => {
  const R = (x, y, w, h) => ({ x, y, w, h });

  test('disjoint at λ=1 → 1, snapped = rounded full deltas', () => {
    const rects = [R(0, 0, 10, 10), R(100, 0, 10, 10)];
    const deltas = [{ dx: 3.4, dy: -2.6 }, { dx: -3.4, dy: 2.6 }];
    const { lambda, snapped } = clampBoxTranslationsPairwise(rects, deltas);
    assert.equal(lambda, 1);
    assert.deepEqual(snapped, [{ dx: 3, dy: -3 }, { dx: -3, dy: 3 }]);
  });

  test('overlapping REST layout → λ=0 (0 always qualifies)', () => {
    const rects = [R(0, 0, 10, 10), R(5, 5, 10, 10)];
    const { lambda } = clampBoxTranslationsPairwise(rects, [{ dx: 1, dy: 0 }, { dx: -1, dy: 0 }]);
    assert.equal(lambda, 0);
  });

  test('empty set is vacuously disjoint → λ=1', () => {
    assert.equal(clampBoxTranslationsPairwise([], []).lambda, 1);
  });

  test('head-on collision: λ < 1 and the SNAPPED result is disjoint', () => {
    // ±20 STOPS the boxes inside each other at λ=1 (±25 would pass THROUGH and land disjoint —
    // the non-monotone configuration the lab documents; the bisection's lo-invariant covers it)
    const rects = [R(0, 0, 20, 20), R(30, 0, 20, 20)];
    const deltas = [{ dx: 20, dy: 0 }, { dx: -20, dy: 0 }];
    const { lambda, snapped } = clampBoxTranslationsPairwise(rects, deltas);
    assert.ok(lambda < 1 && lambda >= 0);
    const moved = rects.map((r, i) => ({ ...r, x: r.x + snapped[i].dx, y: r.y + snapped[i].dy }));
    assert.equal(maxPairwiseOverlap(moved), 0, 'snapped translations must be disjoint');
  });

  test('BIT-EXACT port equivalence vs the sealed lab reference + safety invariant (2000-case LCG fuzz)', () => {
    const rnd = lcg(0xA3A3A3);
    for (let k = 0; k < 2000; k++) {
      const n = 2 + Math.floor(rnd() * 5);
      const rects = [];
      for (let i = 0; i < n; i++) {              // grid placement ⇒ disjoint rest layout
        const col = i % 3;
        const row = Math.floor(i / 3);
        rects.push(R(col * 60 + Math.floor(rnd() * 10), row * 60 + Math.floor(rnd() * 10),
          20 + Math.floor(rnd() * 30), 20 + Math.floor(rnd() * 30)));
      }
      const deltas = rects.map(() => ({ dx: (rnd() * 2 - 1) * 50, dy: (rnd() * 2 - 1) * 50 }));
      const port = clampBoxTranslationsPairwise(rects, deltas);
      const lab = clampPairwiseScale(rects, deltas, { snap: true });
      assert.equal(port.lambda, lab, `λ diverges from sealed reference at case ${k}`);
      for (let i = 0; i < n; i++) {
        assert.deepEqual(port.snapped[i], snapDelta(deltas[i].dx * port.lambda, deltas[i].dy * port.lambda),
          `snapped delta ${i} diverges at case ${k}`);
      }
      const moved = rects.map((r, i) => ({ ...r, x: r.x + port.snapped[i].dx, y: r.y + port.snapped[i].dy }));
      assert.equal(maxPairwiseOverlap(moved), 0, `snapped overlap at case ${k}`);
    }
  });

  test('iteration budget: fewer iterations → λ′ ≤ λ, still safe (invariant, not precision)', () => {
    const rects = [R(0, 0, 20, 20), R(30, 0, 20, 20)];
    const deltas = [{ dx: 25, dy: 0 }, { dx: -25, dy: 0 }];
    const l4 = clampBoxTranslationsPairwise(rects, deltas, { iterations: 4 });
    const l12 = clampBoxTranslationsPairwise(rects, deltas);
    assert.ok(l4.lambda <= l12.lambda);
    const moved = rects.map((r, i) => ({ ...r, x: r.x + l4.snapped[i].dx, y: r.y + l4.snapped[i].dy }));
    assert.equal(maxPairwiseOverlap(moved), 0);
  });

  test('caller-bug guards: arity mismatch and non-finite deltas throw', () => {
    assert.throws(() => clampBoxTranslationsPairwise([R(0, 0, 1, 1)], []), /arity/);
    assert.throws(() => clampBoxTranslationsPairwise([R(0, 0, 1, 1)], [{ dx: NaN, dy: 0 }]), /non-finite/);
    assert.throws(() => clampBoxTranslationsPairwise([R(0, 0, 1, 1)], [{ dx: 0, dy: Infinity }]), /non-finite/);
  });
});

// ── measure — fake-DOM matrix ─────────────────────────────────────────────────────────────────

describe('capture-replay — measure (geometry, walk pruning, styles)', () => {
  test('single box: ints, size, fill; transparent backgrounds emit NO box op', () => {
    for (const [bg, wantOp] of [['#123456', true], ['rgb(1, 2, 3)', true], ['transparent', false], ['rgba(0, 0, 0, 0)', false], ['', false]]) {
      const { el, env } = makeDom();
      const root = el('DIV', { rect: { left: 100, top: 50, width: 400, height: 300 }, style: { 'background-color': bg } });
      const snap = measure(root, env);
      assert.equal(snap.wDev, 400);
      assert.equal(snap.hDev, 300);
      if (wantOp) {
        assert.equal(snap.ops.length, 1);
        assert.deepEqual(snap.ops[0].rect, { x: 0, y: 0, w: 400, h: 300 });
        assert.equal(snap.ops[0].fill, bg);
        assert.equal(snap.ops[0].borders, null);
      } else {
        assert.equal(snap.ops.length, 0, `bg '${bg}' must not paint`);
      }
    }
  });

  test('dpr 1.5: per-edge rounding, hand-computed; dpr 2: exact doubling', () => {
    const { el, env } = makeDom({ dpr: 1.5 });
    const child = el('DIV', { rect: { left: 110.3, top: 70.7, width: 100.4, height: 50.2 }, style: { 'background-color': '#fff' } });
    const root = el('DIV', { rect: { left: 100, top: 50, width: 400, height: 300 }, children: [child] });
    const snap = measure(root, env);
    // x=round(10.3·1.5)=round(15.45)=15 · y=round(20.7·1.5)=round(31.05)=31
    // right=round(110.7·1.5)=round(166.05)=166 → w=151 · bottom=round(70.9·1.5)=round(106.35)=106 → h=75
    assert.deepEqual(snap.ops[0].rect, { x: 15, y: 31, w: 151, h: 75 });
    assert.equal(snap.wDev, 600);
    assert.equal(snap.hDev, 450);

    const d2 = makeDom({ dpr: 2 });
    const c2 = d2.el('DIV', { rect: { left: 10.25, top: 0, width: 10.5, height: 10 }, style: { 'background-color': '#fff' } });
    const r2 = d2.el('DIV', { rect: { left: 0, top: 0, width: 100, height: 100 }, children: [c2] });
    // x=round(20.5)=21 · right=round((10.25+10.5)·2)=round(41.5)=42 → w=21
    assert.deepEqual(measure(r2, d2.env).ops[0].rect, { x: 21, y: 0, w: 21, h: 20 });
  });

  test('BUTTING SEAM PIN: boxes that butt in CSS px still butt in device px (dpr 1.5)', () => {
    const { el, env } = makeDom({ dpr: 1.5 });
    const a = el('DIV', { rect: { left: 0, top: 0, width: 110.4, height: 50 }, style: { 'background-color': '#111' } });
    const b = el('DIV', { rect: { left: 110.4, top: 0, width: 89.6, height: 50 }, style: { 'background-color': '#222' } });
    const root = el('DIV', { rect: { left: 0, top: 0, width: 200, height: 50 }, children: [a, b] });
    const snap = measure(root, env);
    const [ra, rb] = [snap.ops[0].rect, snap.ops[1].rect];
    assert.equal(ra.x + ra.w, rb.x, 'seam preserved through per-edge rounding');

    // Discriminant against naive w-rounding (round(w·dpr) instead of right−left): at dpr 1,
    // left 0.4 + width 10.2 spans 0.4→10.6 ⇒ device 0→11 (w=11); naive w would say 10 and
    // open a 1-px seam against the 10.6-left neighbour.
    const d1 = makeDom({ dpr: 1 });
    const fa = d1.el('DIV', { rect: { left: 0.4, top: 0, width: 10.2, height: 10 }, style: { 'background-color': '#111' } });
    const fb = d1.el('DIV', { rect: { left: 10.6, top: 0, width: 5, height: 10 }, style: { 'background-color': '#222' } });
    const fr = d1.el('DIV', { rect: { left: 0, top: 0, width: 40, height: 10 }, children: [fa, fb] });
    const s1 = measure(fr, d1.env);
    assert.deepEqual(s1.ops[0].rect, { x: 0, y: 0, w: 11, h: 10 }, 'right edge rounds independently of left');
    assert.equal(s1.ops[0].rect.x + s1.ops[0].rect.w, s1.ops[1].rect.x, 'fractional seam preserved');
  });

  test('nesting: ops in DOM order (parent before children, siblings in order)', () => {
    const { el, env } = makeDom();
    const c1 = el('DIV', { rect: { left: 10, top: 10, width: 20, height: 20 }, style: { 'background-color': '#111' } });
    const c2 = el('DIV', { rect: { left: 40, top: 10, width: 20, height: 20 }, style: { 'background-color': '#222' } });
    const root = el('DIV', { rect: { left: 0, top: 0, width: 100, height: 100 }, style: { 'background-color': '#000' }, children: [c1, c2] });
    const snap = measure(root, env);
    assert.deepEqual(snap.ops.map((o) => o.fill), ['#000', '#111', '#222']);
  });

  test('pruning: display:none and [data-capture-exempt] drop whole subtrees', () => {
    const { el, env } = makeDom();
    const inner = el('DIV', { rect: { left: 1, top: 1, width: 5, height: 5 }, style: { 'background-color': '#f00' } });
    const dead = el('DIV', { rect: { left: 0, top: 0, width: 10, height: 10 }, style: { display: 'none', 'background-color': '#00f' }, children: [inner] });
    const exempt = el('DIV', { rect: { left: 20, top: 0, width: 10, height: 10 }, attrs: { 'data-capture-exempt': '' }, style: { 'background-color': '#0f0' }, children: [inner] });
    const live = el('DIV', { rect: { left: 40, top: 0, width: 10, height: 10 }, style: { 'background-color': '#111' } });
    const root = el('DIV', { rect: { left: 0, top: 0, width: 100, height: 100 }, children: [dead, exempt, live] });
    const snap = measure(root, env);
    assert.deepEqual(snap.ops.map((o) => o.fill), ['#111']);
  });

  test('visibility: hidden occupies but paints nothing; a visible child RE-SHOWS', () => {
    const { el, env } = makeDom();
    const reshown = el('DIV', { rect: { left: 5, top: 5, width: 10, height: 10 }, style: { visibility: 'visible', 'background-color': '#0f0' } });
    const inheritsHidden = el('DIV', { rect: { left: 20, top: 5, width: 10, height: 10 }, style: { 'background-color': '#f00' } });
    const hidden = el('DIV', { rect: { left: 0, top: 0, width: 50, height: 50 }, style: { visibility: 'hidden', 'background-color': '#00f' }, children: [reshown, inheritsHidden] });
    const root = el('DIV', { rect: { left: 0, top: 0, width: 100, height: 100 }, children: [hidden] });
    const snap = measure(root, env);
    assert.deepEqual(snap.ops.map((o) => o.fill), ['#0f0'], 'only the re-shown child paints');
  });

  test('opacity: ancestor product lands on each op alpha', () => {
    const { el, env } = makeDom();
    const child = el('DIV', { rect: { left: 5, top: 5, width: 10, height: 10 }, style: { opacity: '0.6', 'background-color': '#0f0' } });
    const mid = el('DIV', { rect: { left: 0, top: 0, width: 50, height: 50 }, style: { opacity: '0.5', 'background-color': '#00f' }, children: [child] });
    const root = el('DIV', { rect: { left: 0, top: 0, width: 100, height: 100 }, children: [mid] });
    const snap = measure(root, env);
    assert.equal(snap.ops[0].alpha, 0.5);
    assert.ok(Math.abs(snap.ops[1].alpha - 0.3) < 1e-12);
  });

  test('borders: per-side widths/colors; none/hidden styles and 0 widths drop the side; hairline rounds UP', () => {
    const { el, env } = makeDom({ dpr: 1 });
    const root = el('DIV', {
      rect: { left: 0, top: 0, width: 100, height: 100 },
      style: {
        'border-top-style': 'solid', 'border-top-width': '2px', 'border-top-color': '#t',
        'border-right-style': 'none', 'border-right-width': '3px', 'border-right-color': '#r',
        'border-bottom-style': 'hidden', 'border-bottom-width': '3px', 'border-bottom-color': '#b',
        'border-left-style': 'solid', 'border-left-width': '0.4px', 'border-left-color': '#l',
      },
    });
    const snap = measure(root, env);
    const [t, r, b, l] = snap.ops[0].borders;
    assert.deepEqual(t, { w: 2, color: '#t' });
    assert.equal(r.w, 0);
    assert.equal(b.w, 0);
    assert.deepEqual(l, { w: 1, color: '#l' }, 'sub-px hairline must survive (max(1, round))');
  });

  test('radius: px scale by dpr; % resolves against min(w,h); mixed-COLOR ring flags, mixed-WIDTH does not', () => {
    const { el, env } = makeDom({ dpr: 2 });
    const root = el('DIV', {
      rect: { left: 0, top: 0, width: 100, height: 50 },
      style: { 'background-color': '#fff', 'border-top-left-radius': '8px', 'border-top-right-radius': '50%' },
    });
    const snap = measure(root, env);
    assert.deepEqual(snap.ops[0].radius, [16, 50, 0, 0]);   // 8px·2 · 50% of min(100,50)=25 css → 50 dev

    // P4-LOW regression: elliptical mixed-unit corners — the FIRST token's OWN unit decides
    // ('8px 50%' is 8px, not 8% of the box; '50% 8px' is 50% of min side, not 50px)
    const dEll = makeDom({ dpr: 1 });
    const ell = dEll.el('DIV', {
      rect: { left: 0, top: 0, width: 400, height: 400 },
      style: { 'background-color': '#fff', 'border-top-left-radius': '8px 50%', 'border-top-right-radius': '50% 8px' },
    });
    assert.deepEqual(measure(ell, dEll.env).ops[0].radius, [8, 200, 0, 0]);

    const mixedColors = makeDom();
    const mc = mixedColors.el('DIV', {
      rect: { left: 0, top: 0, width: 100, height: 50 },
      style: {
        'border-top-left-radius': '4px',
        'border-top-style': 'solid', 'border-top-width': '2px', 'border-top-color': '#aaa',
        'border-bottom-style': 'solid', 'border-bottom-width': '2px', 'border-bottom-color': '#bbb',
      },
    });
    const mSnap = measure(mc, mixedColors.env, { lint: 'collect' });
    assert.ok(mSnap.violations.some((v) => v.prop === 'border-color(mixed)+radius'));

    const mixedWidths = makeDom();
    const mw = mixedWidths.el('DIV', {
      rect: { left: 0, top: 0, width: 100, height: 50 },
      style: {
        'border-top-left-radius': '4px',
        'border-top-style': 'solid', 'border-top-width': '2px', 'border-top-color': '#aaa',
        'border-bottom-style': 'solid', 'border-bottom-width': '5px', 'border-bottom-color': '#aaa',
      },
    });
    assert.deepEqual(measure(mw, mixedWidths.env, { lint: 'collect' }).violations, [],
      'mixed widths are exact via the double path — no violation');
  });

  test('clip: overflow hidden/scroll/auto push-pop around children; visible does not', () => {
    for (const [ox, oy, wantClip] of [['hidden', '', true], ['', 'scroll', true], ['auto', 'auto', true], ['visible', 'visible', false], ['', '', false]]) {
      const { el, env } = makeDom();
      const child = el('DIV', { rect: { left: 5, top: 5, width: 10, height: 10 }, style: { 'background-color': '#0f0' } });
      const root = el('DIV', {
        rect: { left: 0, top: 0, width: 100, height: 100 },
        style: { 'background-color': '#000', 'overflow-x': ox, 'overflow-y': oy },
        children: [child],
      });
      const kinds = measure(root, env).ops.map((o) => o.kind);
      assert.deepEqual(kinds, wantClip ? ['box', 'clip-push', 'box', 'clip-pop'] : ['box', 'box'],
        `overflow-x:${ox} overflow-y:${oy}`);
    }
  });

  test('NESTED clips: push/push/…/pop/pop in order, text painted inside the inner clip', () => {
    const { el, txt, env } = makeDom();
    const t = txt('inner', [{ start: 0, end: 5, left: 12, top: 12, charW: 4, height: 10 }]);
    const innerClip = el('DIV', {
      rect: { left: 10, top: 10, width: 40, height: 30 },
      style: { 'overflow-x': 'hidden', 'font-size': '10px' },
      children: [t],
    });
    const outerClip = el('DIV', {
      rect: { left: 0, top: 0, width: 80, height: 60 },
      style: { 'overflow-y': 'scroll', 'background-color': '#000' },
      children: [innerClip],
    });
    const root = el('DIV', { rect: { left: 0, top: 0, width: 100, height: 100 }, children: [outerClip] });
    const snap = measure(root, env);
    assert.deepEqual(snap.ops.map((o) => o.kind),
      ['box', 'clip-push', 'clip-push', 'text', 'clip-pop', 'clip-pop'],
      'clip nesting mirrors DOM nesting; the text sits under BOTH clips');
    paint(snap, fakeCtx());                        // and the painter accepts the nesting (balanced)
  });

  test('degenerates: data-capture-box on the ROOT collects; an exempt root measures empty', () => {
    const { el, env } = makeDom();
    const root = el('DIV', { rect: { left: 5, top: 5, width: 100, height: 50 }, attrs: { 'data-capture-box': 'whole' } });
    const snap = measure(root, env);
    assert.deepEqual(snap.boxes, [{ id: 'whole', rectDev: { x: 0, y: 0, w: 100, h: 50 }, anchorDev: { x: 50, y: 25 } }]);

    const d2 = makeDom();
    const ex = d2.el('DIV', { rect: { left: 0, top: 0, width: 10, height: 10 }, attrs: { 'data-capture-exempt': '' }, style: { 'background-color': '#f00' } });
    const s2 = measure(ex, d2.env);
    assert.deepEqual([s2.ops.length, s2.boxes.length, s2.wDev], [0, 0, 10], 'exempt root = empty snapshot, sane dims');
  });

  test('visibility three-level: grandchild under a re-shown child inherits VISIBLE again', () => {
    const { el, env } = makeDom();
    const grandchild = el('DIV', { rect: { left: 8, top: 8, width: 4, height: 4 }, style: { 'background-color': '#00f' } });
    const reshown = el('DIV', { rect: { left: 5, top: 5, width: 10, height: 10 }, style: { visibility: 'visible', 'background-color': '#0f0' }, children: [grandchild] });
    const hidden = el('DIV', { rect: { left: 0, top: 0, width: 50, height: 50 }, style: { visibility: 'hidden', 'background-color': '#f00' }, children: [reshown] });
    const root = el('DIV', { rect: { left: 0, top: 0, width: 100, height: 100 }, children: [hidden] });
    assert.deepEqual(measure(root, env).ops.map((o) => o.fill), ['#0f0', '#00f'],
      'the re-shown subtree paints all the way down');
  });

  test('P12-MED regression: overflow clips at the PADDING box with INNER radii (bordered scroll container)', () => {
    const { el, env } = makeDom();
    const child = el('DIV', { rect: { left: 12, top: 12, width: 200, height: 40 }, style: { 'background-color': '#0f0' } });
    const card = el('DIV', {
      rect: { left: 10, top: 10, width: 100, height: 60 },
      style: {
        'overflow-x': 'hidden', 'background-color': '#111',
        'border-top-style': 'solid', 'border-top-width': '4px', 'border-top-color': '#f00',
        'border-right-style': 'solid', 'border-right-width': '4px', 'border-right-color': '#f00',
        'border-bottom-style': 'solid', 'border-bottom-width': '4px', 'border-bottom-color': '#f00',
        'border-left-style': 'solid', 'border-left-width': '4px', 'border-left-color': '#f00',
        'border-top-left-radius': '12px', 'border-top-right-radius': '12px',
        'border-bottom-right-radius': '12px', 'border-bottom-left-radius': '12px',
      },
      children: [child],
    });
    const root = el('DIV', { rect: { left: 0, top: 0, width: 200, height: 100 }, children: [card] });
    const snap = measure(root, env);
    assert.deepEqual(snap.ops.map((o) => o.kind), ['box', 'clip-push', 'box', 'clip-pop']);
    const clip = snap.ops[1];
    assert.deepEqual(clip.rect, { x: 14, y: 14, w: 92, h: 52 }, 'clip = border-box inset by the 4px borders');
    assert.deepEqual(clip.radius, [8, 8, 8, 8], 'inner curve: 12 − 4');
    // border-less containers keep the full-rect clip (inset of 0 — the pre-P12 behavior)
    const d2 = makeDom();
    const bare = d2.el('DIV', { rect: { left: 0, top: 0, width: 50, height: 40 }, style: { 'overflow-y': 'auto' }, children: [d2.el('DIV', { rect: { left: 1, top: 1, width: 5, height: 5 }, style: { 'background-color': '#00f' } })] });
    const r2 = d2.el('DIV', { rect: { left: 0, top: 0, width: 80, height: 60 }, children: [bare] });
    const clip2 = measure(r2, d2.env).ops.find((o) => o.kind === 'clip-push');
    assert.deepEqual(clip2.rect, { x: 0, y: 0, w: 50, h: 40 });
  });

  test('MATRIX: a replaced element participates in its ancestor clip (scrolled media strip)', () => {
    const { el, env } = makeDom();
    const img = el('IMG', { rect: { left: 5, top: 5, width: 60, height: 40 } });
    const strip = el('DIV', {
      rect: { left: 0, top: 0, width: 50, height: 50 },
      style: { 'overflow-x': 'scroll', 'background-color': '#222' },
      children: [img],
    });
    const root = el('DIV', { rect: { left: 0, top: 0, width: 100, height: 100 }, children: [strip] });
    const snap = measure(root, env);
    assert.deepEqual(snap.ops.map((o) => o.kind), ['box', 'clip-push', 'image', 'clip-pop'],
      'the image op sits INSIDE the ancestor clip');
    paint(snap, fakeCtx());
  });

  test('MATRIX: multi-line text at dpr 2 with real metrics (combined axes)', () => {
    const LINE2 = (start, end, left, top) => ({ start, end, left, top, charW: 7, height: 18 });
    const { el, txt, env } = makeDom({ dpr: 2, metrics: () => ({ ascent: 20 }) });
    const t = txt('ab cd', [LINE2(0, 3, 4, 2), LINE2(3, 5, 4, 20)]);
    const root = el('DIV', { rect: { left: 0, top: 0, width: 40, height: 50 }, style: { 'font-size': '14px', color: '#eee' }, children: [t] });
    const op = measure(root, env).ops[0];
    assert.equal(op.font, '14px sans-serif');      // CSS px (B2 optical-size fix)
    assert.deepEqual(op.runs.map((r) => r.text), ['ab ', 'cd']);
    assert.deepEqual(op.runs.map((r) => r.xDev), [8, 8]);          // left 4 css × dpr2
    assert.deepEqual(op.runs.map((r) => r.yBaselineDev), [44, 80]); // top·2 + ascent 20 CSS × dpr2
  });

  test('measured boxes: data-capture-box ids collected with center anchors (nested too)', () => {
    const { el, env } = makeDom();
    const inner = el('DIV', { rect: { left: 30, top: 40, width: 20, height: 10 }, attrs: { 'data-capture-box': 'legend' } });
    const outer = el('DIV', { rect: { left: 10, top: 20, width: 60, height: 60 }, attrs: { 'data-capture-box': 'card' }, children: [inner] });
    const root = el('DIV', { rect: { left: 0, top: 0, width: 100, height: 100 }, children: [outer] });
    const snap = measure(root, env);
    assert.deepEqual(snap.boxes, [
      { id: 'card', rectDev: { x: 10, y: 20, w: 60, h: 60 }, anchorDev: { x: 40, y: 50 } },
      { id: 'legend', rectDev: { x: 30, y: 40, w: 20, h: 10 }, anchorDev: { x: 40, y: 45 } },
    ]);
  });

  test('replaced elements: image op inset by borders, children never walked, padding probed', () => {
    const { el, env } = makeDom();
    const ghost = el('DIV', { rect: { left: 0, top: 0, width: 5, height: 5 }, style: { 'background-color': '#f0f' } });
    const img = el('IMG', {
      rect: { left: 10, top: 10, width: 100, height: 60 },
      style: { 'border-top-style': 'solid', 'border-top-width': '2px', 'border-top-color': '#000', 'padding-left': '4px' },
      children: [ghost],
    });
    const root = el('DIV', { rect: { left: 0, top: 0, width: 200, height: 100 }, children: [img] });
    const snap = measure(root, env, { lint: 'collect' });
    const image = snap.ops.find((o) => o.kind === 'image');
    assert.deepEqual(image.rect, { x: 10, y: 12, w: 100, h: 58 });   // top border 2 insets y/h
    assert.equal(image.source, img, 'source is the element handle (opaque)');
    assert.equal(snap.ops.some((o) => o.fill === '#f0f'), false, 'children of replaced are not walked');
    assert.ok(snap.violations.some((v) => v.prop === 'padding-left(replaced)'));
    // square replaced content emits NO clip ops (P10 counter-case; the box op is its border)
    assert.deepEqual(snap.ops.map((o) => o.kind), ['box', 'image']);
    // lowercase svg tag is replaced too
    const d2 = makeDom();
    const svg = d2.el('svg', { rect: { left: 0, top: 0, width: 20, height: 20 } });
    const r2 = d2.el('DIV', { rect: { left: 0, top: 0, width: 50, height: 50 }, children: [svg] });
    assert.equal(measure(r2, d2.env).ops.find((o) => o.kind === 'image').source, svg);
  });

  test('P10-MED regression: border-radius on a REPLACED element carries a rounded clip (circular avatar)', () => {
    const { el, env } = makeDom();
    const img = el('IMG', {
      rect: { left: 10, top: 10, width: 100, height: 60 },
      style: {
        'border-top-left-radius': '30px', 'border-top-right-radius': '30px',
        'border-bottom-right-radius': '30px', 'border-bottom-left-radius': '30px',
        'border-top-style': 'solid', 'border-top-width': '2px', 'border-top-color': '#000',
      },
    });
    const root = el('DIV', { rect: { left: 0, top: 0, width: 200, height: 100 }, children: [img] });
    const snap = measure(root, env);
    assert.deepEqual(snap.ops.map((o) => o.kind), ['box', 'clip-push', 'image', 'clip-pop'],
      'the image is clipped to the radius curve (its border op still paints the ring)');
    const clip = snap.ops[1];
    const image = snap.ops[2];
    assert.deepEqual(clip.rect, image.rect, 'clip covers exactly the inset content box');
    // inner curve: outer 30 minus adjacent border widths (top 2, others 0)
    assert.deepEqual(clip.radius, [28, 28, 30, 30]);
    // paint replays it with balanced save/clip…restore and the image inside the clip
    const ctx = fakeCtx();
    paint(snap, ctx);
    const names = ctx.log.map((c) => c[0]);
    const clipAt = names.indexOf('clip');
    const drawAt = names.indexOf('drawImage');
    assert.ok(clipAt >= 0 && drawAt > clipAt, 'drawImage happens under the clip');
    assert.equal(names.filter((n) => n === 'save').length, names.filter((n) => n === 'restore').length);
  });

  test('lint: throw mode raises CaptureStyleError with the FULL violation list; collect mode completes', () => {
    const { el, env } = makeDom();
    const bad1 = el('DIV', { rect: { left: 0, top: 0, width: 10, height: 10 }, style: { transform: 'matrix(1, 0, 0, 1, 5, 5)' } });
    const bad2 = el('SPAN', { rect: { left: 20, top: 0, width: 10, height: 10 }, style: { 'box-shadow': '0 0 4px #000' } });
    const root = el('DIV', { rect: { left: 0, top: 0, width: 100, height: 100 }, style: { 'background-color': '#fff' }, children: [bad1, bad2] });
    assert.throws(() => measure(root, env), (err) => {
      assert.ok(err instanceof CaptureStyleError);
      assert.equal(err.violations.length, 2);
      assert.deepEqual(err.violations.map((v) => v.tag), ['DIV', 'SPAN']);
      return true;
    });
    const snap = measure(root, env, { lint: 'collect' });
    assert.equal(snap.violations.length, 2);
    assert.equal(snap.ops.length, 1, 'collect mode still measures everything');
  });

  test('RISK_PROBES sweep: every probed property flags its non-neutral value and passes its neutral one', () => {
    const CASES = [
      ['transform', 'none', 'matrix(1, 0, 0, 1, 3, 0)'],
      ['filter', 'none', 'blur(2px)'],
      ['backdrop-filter', 'none', 'blur(4px)'],
      ['box-shadow', 'none', '0 1px 2px rgba(0, 0, 0, 0.5)'],
      ['text-shadow', 'none', '0 1px 0 #fff'],
      ['background-image', 'none', 'linear-gradient(#000, #fff)'],
      ['clip-path', 'none', 'circle(50%)'],
      ['mask-image', 'none', 'url(m.png)'],
      ['mix-blend-mode', 'normal', 'multiply'],
      ['text-decoration-line', 'none', 'underline'],
      ['text-transform', 'none', 'uppercase'],
      ['letter-spacing', 'normal', '0.5px'],
      // P9-MED: fillText applies none of these; composeFont drops them
      ['word-spacing', 'normal', '8px'],
      ['word-spacing', '0px', '8px'],
      ['font-stretch', '100%', 'condensed'],
      ['font-variant', 'normal', 'small-caps'],
      ['writing-mode', 'horizontal-tb', 'vertical-rl'],
      ['direction', 'ltr', 'rtl'],
      ['outline-style', 'none', 'solid'],
      ['z-index', 'auto', '3'],
      // P7-MED: positioned elements & floats re-order painting (CSS steps 4/6) independently
      // of z-index — DOM-order replay cannot reproduce it, so the lint must flag them
      ['position', 'static', 'absolute'],
      ['float', 'none', 'left'],
      // P9-MED: replaced content replays as object-fit:fill — cover/contain crop instead
      ['object-fit', 'fill', 'cover'],
      ['object-position', '50% 50%', '0% 0%'],
      // P13-MED: bg paints at border box, borders as flat bands — these two silently diverge
      ['background-clip', 'border-box', 'content-box'],
      ['border-image-source', 'none', 'linear-gradient(red, blue)'],
      // P16: borders replay as SOLID — non-solid styles are violations (user-ratified)
      ['border-top-style', 'solid', 'dashed'],
      ['border-right-style', 'none', 'dotted'],
      ['border-bottom-style', 'hidden', 'double'],
      ['border-left-style', 'solid', 'groove'],
      ['white-space', 'normal', 'pre'],
      ['text-overflow', 'clip', 'ellipsis'],
    ];
    for (const [prop, neutral, hot] of CASES) {
      const { el, env } = makeDom();
      const ok = el('DIV', { rect: { left: 0, top: 0, width: 10, height: 10 }, style: { [prop]: neutral } });
      assert.deepEqual(lintCapturableStyles(ok, env), [], `${prop}: ${neutral} must pass`);
      const { el: el2, env: env2 } = makeDom();
      const ko = el2('DIV', { rect: { left: 0, top: 0, width: 10, height: 10 }, style: { [prop]: hot } });
      assert.deepEqual(lintCapturableStyles(ko, env2), [{ tag: 'DIV', prop, value: hot }], `${prop}: ${hot} must flag`);
    }
    // nowrap is in the whitelist of white-space (chrome titles ellipsize)
    const { el: el3, env: env3 } = makeDom();
    assert.deepEqual(lintCapturableStyles(el3('DIV', { style: { 'white-space': 'nowrap' } }), env3), []);
    assert.ok(CAPTURABLE_STYLES.has('background-color') && !CAPTURABLE_STYLES.has('transform'));
  });

  test('degenerate inputs: zero-area root and invalid dpr throw', () => {
    const { el, env } = makeDom();
    assert.throws(() => measure(el('DIV', { rect: { left: 0, top: 0, width: 0, height: 100 } }), env), /zero-area/);
    assert.throws(() => measure(el('DIV', { rect: { left: 0, top: 0, width: 100, height: NaN } }), env), /zero-area/);
    const bad = makeDom({ dpr: 0 });
    assert.throws(() => measure(bad.el('DIV'), bad.env), /invalid dpr/);
    const neg = makeDom({ dpr: -2 });
    assert.throws(() => measure(neg.el('DIV'), neg.env), /invalid dpr/);
  });
});

describe('capture-replay — measure (text runs via injected Range)', () => {
  const LINE = (start, end, left, top) => ({ start, end, left, top, charW: 10, height: 20 });

  test('single line: one run, exact pen position, heuristic baseline (0.8 em)', () => {
    const { el, txt, env } = makeDom({ dpr: 2 });
    const t = txt('Hello', [LINE(0, 5, 3, 5)]);
    const root = el('DIV', { rect: { left: 0, top: 0, width: 200, height: 50 }, style: { 'font-size': '14px', color: '#abc' }, children: [t] });
    const snap = measure(root, env);
    assert.equal(snap.ops.length, 1);
    const op = snap.ops[0];
    assert.equal(op.kind, 'text');
    assert.equal(op.color, '#abc');
    assert.equal(op.font, '14px sans-serif');     // CSS px — optical-size instance (B2); family fallback
    assert.equal(op.runs.length, 1);
    assert.equal(op.runs[0].text, 'Hello');
    assert.equal(op.runs[0].xDev, 6);              // left 3 css × 2
    assert.ok(Math.abs(op.runs[0].yBaselineDev - (10 + 28 * 0.8)) < 1e-9);   // top 5·2 + ascent 22.4
  });

  test('env.fontMetrics overrides the heuristic ascent', () => {
    const seen = [];
    const { el, txt, env } = makeDom({ metrics: (font) => { seen.push(font); return { ascent: 11.5 }; } });
    const t = txt('Hi', [LINE(0, 2, 0, 0)]);
    const root = el('DIV', { rect: { left: 0, top: 0, width: 100, height: 30 }, style: { 'font-size': '16px' }, children: [t] });
    const snap = measure(root, env);
    assert.equal(snap.ops[0].runs[0].yBaselineDev, 11.5);
    assert.deepEqual(seen, ['16px sans-serif']);
  });

  test('env.fontMetrics returning NULL falls back to the 0.8-em heuristic (contract: | null)', () => {
    const { el, txt, env } = makeDom({ metrics: () => null });
    const t = txt('Hi', [LINE(0, 2, 0, 0)]);
    const root = el('DIV', { rect: { left: 0, top: 0, width: 100, height: 30 }, style: { 'font-size': '20px' }, children: [t] });
    assert.ok(Math.abs(measure(root, env).ops[0].runs[0].yBaselineDev - 20 * 0.8) < 1e-9);
  });

  test('font composition matrix: style/weight included only when non-normal; 400 elided', () => {
    for (const [style, weight, family, want] of [
      ['', '', '', '16px sans-serif'],
      ['italic', '700', 'Inter', 'italic 700 16px Inter'],
      ['normal', '400', 'Inter', '16px Inter'],
      ['oblique', 'bold', '"JetBrains Mono", monospace', 'oblique bold 16px "JetBrains Mono", monospace'],
    ]) {
      const { el, txt, env } = makeDom();
      const t = txt('x', [LINE(0, 1, 0, 0)]);
      const root = el('DIV', {
        rect: { left: 0, top: 0, width: 100, height: 30 },
        style: { 'font-size': '16px', 'font-style': style, 'font-weight': weight, 'font-family': family },
        children: [t],
      });
      assert.equal(measure(root, env).ops[0].font, want);
    }
  });

  test('multi-line: per-line substrings + per-line rects (3 lines, wrap positions exact)', () => {
    const { el, txt, env } = makeDom();
    // 'aaaa bbb cc' (11 chars) wrapped as 'aaaa '(0..5) / 'bbb '(5..9) / 'cc'(9..11)
    const t = txt('aaaa bbb cc', [LINE(0, 5, 2, 0), LINE(5, 9, 2, 20), LINE(9, 11, 2, 40)]);
    const root = el('DIV', { rect: { left: 0, top: 0, width: 60, height: 70 }, style: { 'font-size': '10px' }, children: [t] });
    const snap = measure(root, env);
    const runs = snap.ops[0].runs;
    assert.deepEqual(runs.map((r) => r.text), ['aaaa ', 'bbb ', 'cc'],
      'trailing wrap spaces PAINT as blank glyphs (B2: node-edge trimming shifted inline siblings)');
    assert.deepEqual(runs.map((r) => r.yBaselineDev), [8, 28, 48]);
    assert.deepEqual(runs.map((r) => r.xDev), [2, 2, 2]);
  });

  test('collapsed leading whitespace: offset 0 outside every line — clean 2 runs, no phantom', () => {
    const { el, txt, env } = makeDom();
    const t = txt(' abc def', [LINE(1, 4, 0, 0), LINE(5, 8, 0, 20)]);   // offsets 0 and 4 collapsed
    const root = el('DIV', { rect: { left: 0, top: 0, width: 40, height: 45 }, style: { 'font-size': '10px' }, children: [t] });
    const runs = measure(root, env).ops[0].runs;
    assert.deepEqual(runs.map((r) => r.text), ['abc ', 'def'],
      'zero-width leading space stripped (line start); trailing blank kept');
  });

  test('whitespace-only and empty text nodes emit nothing; NBSP is INK (survives collapse)', () => {
    const { el, txt, env } = makeDom();
    const root = el('DIV', {
      rect: { left: 0, top: 0, width: 100, height: 30 },
      children: [txt('   \n\t '), txt('')],
    });
    assert.equal(measure(root, env).ops.length, 0);

    const d2 = makeDom();
    const t = d2.txt('a b', [LINE(0, 3, 0, 0)]);
    const r2 = d2.el('DIV', { rect: { left: 0, top: 0, width: 100, height: 30 }, children: [t] });
    assert.equal(measure(r2, d2.env).ops[0].runs[0].text, 'a b');
  });
  test('P2-MED regression: NBSP survives at EDGES too (trim must not eat Zs — css-text collapses only U+0020/09)', () => {
    // trailing NBSP keeps its glyph
    const d1 = makeDom();
    const t1 = d1.txt('abc ', [LINE(0, 4, 0, 0)]);
    const r1 = d1.el('DIV', { rect: { left: 0, top: 0, width: 100, height: 30 }, children: [t1] });
    assert.equal(measure(r1, d1.env).ops[0].runs[0].text, 'abc ');
    // an NBSP-only node (a &nbsp; separator span) still paints
    const d2b = makeDom();
    const t2 = d2b.txt(' ', [LINE(0, 1, 0, 0)]);
    const r2b = d2b.el('DIV', { rect: { left: 0, top: 0, width: 100, height: 30 }, children: [t2] });
    const ops2 = measure(r2b, d2b.env).ops;
    assert.equal(ops2.length, 1, 'NBSP-only node must emit a text op');
    assert.equal(ops2[0].runs[0].text, ' ');
    // narrow NBSP (French thousands separator) leading
    const d3 = makeDom();
    const t3 = d3.txt(' 42', [LINE(0, 3, 0, 0)]);
    const r3 = d3.el('DIV', { rect: { left: 0, top: 0, width: 100, height: 30 }, children: [t3] });
    assert.equal(measure(r3, d3.env).ops[0].runs[0].text, ' 42');
    // …a ZERO-WIDTH leading ASCII space (line start) is stripped; the trailing one paints blank
    const d4 = makeDom();
    const t4 = d4.txt(' x ', [LINE(1, 2, 0, 0)]);
    const r4 = d4.el('DIV', { rect: { left: 0, top: 0, width: 100, height: 30 }, children: [t4] });
    assert.equal(measure(r4, d4.env).ops[0].runs[0].text, 'x ');
  });

  test('B2 regression: node-edge spaces follow LINE evidence, never node boundaries', () => {
    // trailing space before an inline sibling: the LINE continues — the space MUST paint
    // (trimming it shifted the sibling left in the real-DOM goldens)
    const d1 = makeDom();
    const t1 = d1.txt('niveau 61000 € — ', [LINE(0, 17, 4, 0)]);
    const r1 = d1.el('DIV', { rect: { left: 0, top: 0, width: 200, height: 20 }, children: [t1] });
    assert.equal(measure(r1, d1.env).ops[0].runs[0].text, 'niveau 61000 € — ');
    // leading space WITH width (mid-line node start, e.g. after a </span>): kept, anchor exact
    const d2 = makeDom();
    const t2 = d2.txt(' suite', [LINE(0, 6, 40, 0)]);
    const r2 = d2.el('DIV', { rect: { left: 0, top: 0, width: 200, height: 20 }, children: [t2] });
    const run2 = measure(r2, d2.env).ops[0].runs[0];
    assert.equal(run2.text, ' suite', 'a mid-line leading space has WIDTH — it paints');
    assert.equal(run2.xDev, 40, 'anchored at the space start (the rect includes it)');
  });


  test('hidden text does not paint; text alpha carries the ancestor opacity product', () => {
    const { el, txt, env } = makeDom();
    const t1 = txt('gone', [LINE(0, 4, 0, 0)]);
    const hidden = el('DIV', { rect: { left: 0, top: 0, width: 50, height: 20 }, style: { visibility: 'hidden' }, children: [t1] });
    const t2 = txt('dim', [LINE(0, 3, 0, 0)]);
    const dim = el('DIV', { rect: { left: 0, top: 30, width: 50, height: 20 }, style: { opacity: '0.25' }, children: [t2] });
    const root = el('DIV', { rect: { left: 0, top: 0, width: 100, height: 60 }, children: [hidden, dim] });
    const snap = measure(root, env);
    assert.equal(snap.ops.length, 1);
    assert.equal(snap.ops[0].runs[0].text, 'dim');
    assert.equal(snap.ops[0].alpha, 0.25);
  });
});

// ── paint — op-sequence goldens + translation metamorphic ─────────────────────────────────────

describe('capture-replay — paint (logging-ctx goldens)', () => {
  const SNAP = (ops) => ({ wDev: 200, hDev: 100, dpr: 1, ops, boxes: [], violations: [] });

  test('square filled box: exact call sequence', () => {
    const ctx = fakeCtx();
    paint(SNAP([{ kind: 'box', rect: { x: 10, y: 20, w: 100, h: 50 }, fill: '#123', radius: [0, 0, 0, 0], borders: null, alpha: 0.75 }]), ctx);
    assert.deepEqual(ctx.log, [
      ['save'], ['baseline', 'alphabetic'],
      ['alpha', 0.75], ['fillStyle', '#123'], ['fillRect', 10, 20, 100, 50],
      ['restore'],
    ]);
  });

  test('rounded box: path via 4 arcTo + fill', () => {
    const ctx = fakeCtx();
    paint(SNAP([{ kind: 'box', rect: { x: 0, y: 0, w: 100, h: 50 }, fill: '#123', radius: [8, 8, 8, 8], borders: null, alpha: 1 }]), ctx);
    const names = ctx.log.map((c) => c[0]);
    assert.deepEqual(names, ['save', 'baseline', 'alpha', 'fillStyle', 'beginPath', 'moveTo', 'arcTo', 'arcTo', 'arcTo', 'arcTo', 'closePath', 'fill', 'restore']);
    assert.deepEqual(ctx.log[5], ['moveTo', 8, 0]);
    assert.deepEqual(ctx.log[6], ['arcTo', 100, 0, 100, 50, 8]);
  });

  test('radius overlap clamp: adjacent radii scale down to fit (CSS rule)', () => {
    const ctx = fakeCtx();
    paint(SNAP([{ kind: 'box', rect: { x: 0, y: 0, w: 100, h: 40 }, fill: '#123', radius: [30, 30, 30, 30], borders: null, alpha: 1 }]), ctx);
    // h=40 constrains: f = 40/(30+30) = 2/3 → radii 20
    assert.deepEqual(ctx.log[5], ['moveTo', 20, 0]);
    assert.deepEqual(ctx.log[6], ['arcTo', 100, 0, 100, 40, 20]);
  });

  test('square borders: 4 exact side bands (top/bottom own corners), per-side colors', () => {
    const ctx = fakeCtx();
    const borders = [{ w: 2, color: '#t' }, { w: 3, color: '#r' }, { w: 4, color: '#b' }, { w: 5, color: '#l' }];
    paint(SNAP([{ kind: 'box', rect: { x: 10, y: 20, w: 100, h: 50 }, fill: null, radius: [0, 0, 0, 0], borders, alpha: 1 }]), ctx);
    const rects = ctx.log.filter((c) => c[0] === 'fillRect');
    assert.deepEqual(rects, [
      ['fillRect', 10, 20, 100, 2],        // top
      ['fillRect', 10, 66, 100, 4],        // bottom (y = 20+50−4)
      ['fillRect', 10, 22, 5, 44],         // left (midY 22, midH 50−2−4)
      ['fillRect', 107, 22, 3, 44],        // right (x = 10+100−3)
    ]);
    const styles = ctx.log.filter((c) => c[0] === 'fillStyle').map((c) => c[1]);
    assert.deepEqual(styles, ['#t', '#b', '#l', '#r']);
  });

  test('zero-width sides emit no band', () => {
    const ctx = fakeCtx();
    const borders = [{ w: 2, color: '#t' }, { w: 0, color: '' }, { w: 0, color: '' }, { w: 0, color: '' }];
    paint(SNAP([{ kind: 'box', rect: { x: 0, y: 0, w: 10, h: 10 }, fill: null, radius: [0, 0, 0, 0], borders, alpha: 1 }]), ctx);
    assert.deepEqual(ctx.log.filter((c) => c[0] === 'fillRect'), [['fillRect', 0, 0, 10, 2]]);
  });

  test('rounded ring: outer + inner paths, evenodd fill, inner radii reduced by border width', () => {
    const ctx = fakeCtx();
    const borders = [{ w: 4, color: '#ring' }, { w: 4, color: '#ring' }, { w: 4, color: '#ring' }, { w: 4, color: '#ring' }];
    paint(SNAP([{ kind: 'box', rect: { x: 0, y: 0, w: 100, h: 50 }, fill: null, radius: [10, 10, 10, 10], borders, alpha: 1 }]), ctx);
    const moves = ctx.log.filter((c) => c[0] === 'moveTo');
    assert.equal(moves.length, 2, 'outer + inner path');
    assert.deepEqual(moves[0], ['moveTo', 10, 0]);
    assert.deepEqual(moves[1], ['moveTo', 10, 4], 'inner starts at x+l.w+innerTl = 4+6');
    assert.deepEqual(ctx.log.find((c) => c[0] === 'fill'), ['fill', 'evenodd']);
  });

  test('MATRIX: fill + rounded uniform ring TOGETHER — fill path first, then evenodd ring', () => {
    const ctx = fakeCtx();
    const borders = [{ w: 2, color: '#ring' }, { w: 2, color: '#ring' }, { w: 2, color: '#ring' }, { w: 2, color: '#ring' }];
    paint(SNAP([{ kind: 'box', rect: { x: 0, y: 0, w: 100, h: 50 }, fill: '#123', radius: [8, 8, 8, 8], borders, alpha: 1 }]), ctx);
    const names = ctx.log.map((c) => c[0]);
    assert.deepEqual(names, [
      'save', 'baseline', 'alpha',
      'fillStyle', 'beginPath', 'moveTo', 'arcTo', 'arcTo', 'arcTo', 'arcTo', 'closePath', 'fill',
      'fillStyle', 'beginPath', 'moveTo', 'arcTo', 'arcTo', 'arcTo', 'arcTo', 'closePath',
      'moveTo', 'arcTo', 'arcTo', 'arcTo', 'arcTo', 'closePath', 'fill',
      'restore',
    ]);
    const fills = ctx.log.filter((c) => c[0] === 'fill');
    assert.deepEqual(fills, [['fill'], ['fill', 'evenodd']], 'plain fill for the bg, evenodd for the ring');
    const styles = ctx.log.filter((c) => c[0] === 'fillStyle').map((c) => c[1]);
    assert.deepEqual(styles, ['#123', '#ring']);
  });

  test('text: css-px font under a dpr transform, one fillText per run at exact pens', () => {
    const ctx = fakeCtx();
    paint(SNAP([{
      kind: 'text', font: 'italic 14px Inter', color: '#abc', alpha: 0.9,
      runs: [{ text: 'Hello', xDev: 6, yBaselineDev: 32.4 }, { text: 'world', xDev: 6, yBaselineDev: 72.4 }],
    }]), ctx);
    // SNAP snapshots carry dpr 1 — the transform is identity but ALWAYS present (the B2
    // optical-size discipline: glyphs come from the CSS-px instance, geometry from scale)
    assert.deepEqual(ctx.log, [
      ['save'], ['baseline', 'alphabetic'],
      ['alpha', 0.9], ['fillStyle', '#abc'],
      ['save'], ['scale', 1, 1], ['font', 'italic 14px Inter'],
      ['fillText', 'Hello', 6, 32.4], ['fillText', 'world', 6, 72.4],
      ['restore'],
      ['restore'],
    ]);
  });

  test('text at dpr 2: pens divide by dpr under the scale(2,2) transform (device output exact)', () => {
    const ctx = fakeCtx();
    const snap = { wDev: 200, hDev: 100, dpr: 2, boxes: [], violations: [], ops: [{
      kind: 'text', font: '13px system-ui', color: '#fff', alpha: 1,
      runs: [{ text: 'x', xDev: 42, yBaselineDev: 31 }],
    }] };
    paint(snap, ctx);
    assert.deepEqual(ctx.log.filter((c) => c[0] === 'scale'), [['scale', 2, 2]]);
    assert.deepEqual(ctx.log.filter((c) => c[0] === 'fillText'), [['fillText', 'x', 21, 15.5]]);
  });

  test('image: 5-arg without srcRect, 9-arg with', () => {
    const srcA = { fake: 'imgA' };
    const srcB = { fake: 'imgB' };
    const ctx = fakeCtx();
    paint(SNAP([
      { kind: 'image', rect: { x: 1, y: 2, w: 30, h: 40 }, source: srcA, alpha: 1 },
      { kind: 'image', rect: { x: 5, y: 6, w: 30, h: 40 }, source: srcB, srcRect: { x: 0, y: 0, w: 15, h: 20 }, alpha: 1 },
    ]), ctx);
    const draws = ctx.log.filter((c) => c[0] === 'drawImage');
    assert.deepEqual(draws[0], ['drawImage', srcA, 1, 2, 30, 40]);
    assert.deepEqual(draws[1], ['drawImage', srcB, 0, 0, 15, 20, 5, 6, 30, 40]);
  });

  test('clips: square uses rect(), rounded traces a path; save/clip…restore pairing exact', () => {
    const ctx = fakeCtx();
    paint(SNAP([
      { kind: 'clip-push', rect: { x: 0, y: 0, w: 50, h: 50 }, radius: [0, 0, 0, 0] },
      { kind: 'box', rect: { x: 5, y: 5, w: 10, h: 10 }, fill: '#1', radius: [0, 0, 0, 0], borders: null, alpha: 1 },
      { kind: 'clip-pop' },
      { kind: 'clip-push', rect: { x: 0, y: 0, w: 50, h: 50 }, radius: [6, 6, 6, 6] },
      { kind: 'clip-pop' },
    ]), ctx);
    const names = ctx.log.map((c) => c[0]);
    assert.deepEqual(names, [
      'save', 'baseline',
      'save', 'beginPath', 'rect', 'clip',
      'alpha', 'fillStyle', 'fillRect',
      'restore',
      'save', 'beginPath', 'moveTo', 'arcTo', 'arcTo', 'arcTo', 'arcTo', 'closePath', 'clip',
      'restore',
      'restore',
    ]);
  });

  test('TRANSLATION METAMORPHIC: shifting every op rect/pen shifts every logged coordinate exactly', () => {
    const base = [
      { kind: 'box', rect: { x: 10, y: 20, w: 100, h: 50 }, fill: '#123', radius: [8, 0, 8, 0], borders: [{ w: 2, color: '#t' }, { w: 2, color: '#t' }, { w: 2, color: '#t' }, { w: 2, color: '#t' }], alpha: 1 },
      { kind: 'clip-push', rect: { x: 5, y: 5, w: 150, h: 80 }, radius: [0, 0, 0, 0] },
      { kind: 'text', font: '10px monospace', color: '#fff', alpha: 1, runs: [{ text: 'mm', xDev: 12.5, yBaselineDev: 30.25 }] },
      { kind: 'image', rect: { x: 40, y: 40, w: 20, h: 20 }, source: { i: 1 }, alpha: 1 },
      { kind: 'clip-pop' },
    ];
    const shift = (ops, dx, dy) => ops.map((op) => {
      if (op.kind === 'clip-pop') return op;
      if (op.kind === 'text') return { ...op, runs: op.runs.map((r) => ({ ...r, xDev: r.xDev + dx, yBaselineDev: r.yBaselineDev + dy })) };
      return { ...op, rect: { ...op.rect, x: op.rect.x + dx, y: op.rect.y + dy } };
    });
    const a = fakeCtx();
    paint(SNAP(base), a);
    const b = fakeCtx();
    paint(SNAP(shift(base, 7, -3)), b);
    assert.equal(a.log.length, b.log.length);
    const XY = {   // arg indices holding x (→+7) and y (→−3) per call name
      fillRect: [[1], [2]], moveTo: [[1], [2]], arcTo: [[1, 3], [2, 4]],
      fillText: [[2], [3]], rect: [[1], [2]], drawImage: [[2], [3]],   // 5-arg form: src,x,y,w,h
    };
    for (let i = 0; i < a.log.length; i++) {
      const [name, ...args] = a.log[i];
      const [nameB, ...argsB] = b.log[i];
      assert.equal(name, nameB);
      const spec = XY[name];
      for (let j = 0; j < args.length; j++) {
        const dx = spec && spec[0].includes(j + 1) ? 7 : 0;
        const dy = spec && spec[1].includes(j + 1) ? -3 : 0;
        if (typeof args[j] === 'number') assert.equal(argsB[j], args[j] + dx + dy, `${name} arg ${j}`);
        else assert.equal(argsB[j], args[j]);
      }
    }
  });

  test('unbalanced clips throw AND the context is restored (save == restore in the log)', () => {
    const balance = (log) => log.filter((c) => c[0] === 'save').length - log.filter((c) => c[0] === 'restore').length;
    const ctx1 = fakeCtx();
    assert.throws(() => paint(SNAP([{ kind: 'clip-pop' }]), ctx1), /clip-pop without/);
    assert.equal(balance(ctx1.log), 0);
    const ctx2 = fakeCtx();
    assert.throws(() => paint(SNAP([{ kind: 'clip-push', rect: { x: 0, y: 0, w: 1, h: 1 }, radius: [0, 0, 0, 0] }]), ctx2), /unbalanced clip-push/);
    assert.equal(balance(ctx2.log), 0);
  });

  test('unknown op kind fails loud', () => {
    assert.throws(() => paint(SNAP([{ kind: 'gradient' }]), fakeCtx()), /unknown op/);
  });
});

// ── Controller scenarios ──────────────────────────────────────────────────────────────────────

describe('capture-replay — controller (arm/cancel/confirm lifecycle)', () => {
  test('arm → resolve → ready: view is exact (uv, buckets, bytes, §5.2 boxes); onReady fires once with it', async () => {
    const { ctl, raster } = makeController();
    const views = [];
    // P8-LOW: the §5.2 rigid boxes MUST ride the view untouched — the whole H3 composition
    // path (clampBoxTranslationsPairwise consumers) reads them from here.
    const boxes = [{ id: 'legend', rectDev: { x: 4, y: 6, w: 40, h: 20 }, anchorDev: { x: 24, y: 16 } }];
    ctl.arm('p1', () => snapOf(100, 50, boxes));
    ctl.onReady('p1', (v) => views.push(v));
    assert.equal(ctl.isReady('p1'), false);
    assert.equal(ctl.getView('p1'), null);
    assert.equal(ctl.heldBytes(), bucketBytes(128, 64));   // ledger opens at hold, before resolve
    raster.oldestPending().resolve();
    await drain();
    assert.equal(ctl.isReady('p1'), true);
    const v = ctl.getView('p1');
    assert.equal(views.length, 1);
    assert.equal(views[0], v);
    assert.equal(v.wDev, 100);
    assert.equal(v.scale, 1);
    assert.equal(v.texW, 100);
    assert.equal(v.bucketW, 128);
    assert.equal(v.bucketH, 64);
    assert.deepEqual(v.uv, { u0: 0, v0: 0, u1: 100 / 128, v1: 50 / 64 });
    assert.deepEqual(v.boxes, boxes, 'measured boxes pass through the view verbatim');
    // late registration fires immediately
    const later = [];
    ctl.onReady('p1', (vv) => later.push(vv));
    assert.deepEqual(later, [v]);
  });

  test('§16 cap: an oversized pane rasterizes downscaled (scale/texW/buckets pinned)', async () => {
    const { ctl, raster } = makeController();
    ctl.arm('big', () => snapOf(4096, 1000));
    const req = raster.oldestPending().req;
    assert.equal(req.scale, 0.5);
    assert.equal(req.texW, 2048);
    assert.equal(req.texH, 500);
    assert.equal(req.bucketW, 2048);
    assert.equal(req.bucketH, 512);
    raster.oldestPending().resolve();
    await drain();
    assert.equal(ctl.getView('big').scale, 0.5);
  });

  test('cancel before resolve: late handle disposed, nothing fires, slot dropped without hysteresis', async () => {
    const { ctl, timers, pool, raster } = makeController();
    const views = [];
    ctl.arm('p1', () => snapOf(100, 50));
    ctl.onReady('p1', (v) => views.push(v));
    ctl.cancel('p1');
    assert.equal(ctl.isReady('p1'), false);
    raster.oldestPending().resolve();              // the flight loses the race
    await drain();
    assert.deepEqual(views, [], 'aborted arms never fire');
    assert.equal(raster.live().length, 0, 'late handle disposed');
    timers.advance(0);                             // release(key, 0) timer
    assert.equal(pool._size(), 0);
    assert.equal(ctl.heldBytes(), 0);
  });

  test('FAST-FLICK: confirm before resolve is NORMAL — capture completes and fires late', async () => {
    const { ctl, raster } = makeController();
    const views = [];
    ctl.arm('p1', () => snapOf(100, 50));
    ctl.confirmDrag('p1');                         // slop crossed before the texture exists
    ctl.onReady('p1', (v) => views.push(v));
    assert.equal(ctl.isReady('p1'), false, 'not-ready at confirm is normal (§5.4)');
    raster.oldestPending().resolve();
    await drain();
    assert.equal(views.length, 1);
    assert.equal(ctl.isReady('p1'), true);
  });

  test('re-grab mid-settle: SAME handle, ZERO extra rasterize (§2bis continuity)', async () => {
    const { ctl, timers, raster } = makeController({ releaseAfterMs: 250 });
    ctl.arm('p1', () => snapOf(100, 50));
    raster.oldestPending().resolve();
    await drain();
    const h1 = ctl.getView('p1').handle;
    ctl.release('p1');
    assert.equal(ctl.isReady('p1'), false, 'released panes are not addressable');
    timers.advance(100);                           // inside the 250 ms hysteresis window
    ctl.arm('p1', () => snapOf(100, 50));
    assert.equal(ctl.isReady('p1'), true, 'instant readiness from the parked texture');
    assert.equal(ctl.getView('p1').handle, h1, 'same handle — no pop');
    assert.equal(raster.flights.length, 1, 'zero re-rasterize');
    // outside the window the slot is gone: a fresh arm rasterizes anew
    ctl.release('p1');
    timers.advance(251);
    ctl.arm('p1', () => snapOf(100, 50));
    assert.equal(ctl.isReady('p1'), false);
    assert.equal(raster.flights.length, 2);
  });

  test('release honors an EXPLICIT afterMs (0 → immediate death); onReady fires immediately on a continuity re-grab', async () => {
    const { ctl, timers, pool, raster } = makeController({ releaseAfterMs: 250 });
    ctl.arm('p1', () => snapOf(100, 50));
    raster.oldestPending().resolve();
    await drain();
    const h1 = ctl.getView('p1').handle;
    // continuity re-grab first: park, re-arm inside hysteresis, onReady must fire NOW
    ctl.release('p1');
    timers.advance(100);
    ctl.arm('p1', () => snapOf(100, 50));
    const seen = [];
    ctl.onReady('p1', (v) => seen.push(v.handle));
    assert.deepEqual(seen, [h1], 'immediate onReady on the fresh record of a reused slot');
    // explicit afterMs=0 overrides the 250 ms default
    ctl.release('p1', 0);
    timers.advance(0);
    assert.equal(pool._size(), 0, 'explicit 0 dies at the next tick, not after the default');
    assert.equal(ctl.heldBytes(), 0);
    assert.equal(raster.live().length, 0);
  });

  test('STALE re-grab: parked texture shows instantly AND refreshes behind the reuse', async () => {
    const { ctl, timers, raster } = makeController({ minRecaptureMs: 50 });
    ctl.arm('p1', () => snapOf(100, 50));
    raster.oldestPending().resolve();
    await drain();
    const h1 = ctl.getView('p1').handle;
    timers.advance(60);                            // open the 50 ms window (lastRasterAt = arm time)
    ctl.notifyContentChanged('p1');                // → immediate recapture
    assert.equal(raster.flights.length, 2);
    ctl.release('p1');                             // drag ends mid-recapture → abort, park stale slot
    raster.flights[1].resolve();
    await drain();
    assert.equal(raster.live().length, 1, 'aborted recapture handle disposed');
    timers.advance(100);
    ctl.arm('p1', () => snapOf(100, 50));          // re-grab within hysteresis
    assert.equal(ctl.isReady('p1'), true, 'stale texture still shows instantly (no gap)');
    assert.equal(ctl.getView('p1').handle, h1);
    assert.equal(raster.flights.length, 3, 'a refresh launched behind the reuse');
    raster.flights[2].resolve();
    await drain();
    assert.notEqual(ctl.getView('p1').handle, h1, 'atomic swap to the fresh texture');
    assert.equal(raster.live().length, 1, 'old handle disposed at swap');
  });

  test('double-arm while in flight keeps ONE rasterize; after a FAILURE the re-grab retries', async () => {
    const { ctl, raster, errors } = makeController();
    ctl.arm('p1', () => snapOf(100, 50));
    ctl.arm('p1', () => snapOf(100, 50));
    assert.equal(raster.flights.length, 1, '≤ 1 in-flight per pane');
    raster.oldestPending().reject(new Error('vram eviction'));
    await drain();
    assert.deepEqual(errors, [['vram eviction', 'capture:p1']]);
    assert.equal(ctl.isReady('p1'), false);
    ctl.arm('p1', () => snapOf(100, 50));          // pointer-down again → retry
    assert.equal(raster.flights.length, 2);
    raster.oldestPending().resolve();
    await drain();
    assert.equal(ctl.isReady('p1'), true);
  });

  test('reject AFTER abort stays silent (no onError)', async () => {
    const { ctl, raster, errors } = makeController();
    ctl.arm('p1', () => snapOf(100, 50));
    ctl.cancel('p1');
    raster.flights[0].reject(new Error('aborted by host'));
    await drain();
    assert.deepEqual(errors, []);
  });

  test('TOTAL methods: every call on an unknown/evicted pane no-ops (gesture can race the LRU)', () => {
    const { ctl, raster } = makeController();
    ctl.confirmDrag('ghost');                      // no throw — eviction races are legitimate
    const cbs = [];
    const off = ctl.onReady('ghost', (v) => cbs.push(v));
    off();                                         // inert unregister
    ctl.notifyContentChanged('ghost');             // §5.4: not in interaction — DOM is live
    ctl.cancel('ghost');
    ctl.release('ghost');
    assert.deepEqual(cbs, []);
    assert.equal(ctl.isReady('ghost'), false);
    assert.equal(ctl.getView('ghost'), null);
    assert.equal(ctl.heldBytes(), 0);
    assert.equal(raster.flights.length, 0, 'no phantom capture launched');
  });

  test('deps validation fails loud', () => {
    assert.throws(() => makeController({ minRecaptureMs: 0 }), /invalid controller limits/);
    assert.throws(() => makeController({ maxCaptureSide: 32 }), /invalid controller limits/);
    assert.throws(() => makeController({ maxEntries: 0 }), /invalid controller limits/);
    assert.throws(() => makeController({ releaseAfterMs: -1 }), /invalid controller limits/);
    assert.throws(() => makeController({ maxBytes: 0 }), /invalid controller limits/);
  });

  test('onReady unregister works; multiple callbacks fire in order; re-entrant release is safe', async () => {
    const { ctl, raster } = makeController();
    const seen = [];
    ctl.arm('p1', () => snapOf(100, 50));
    const off = ctl.onReady('p1', () => seen.push('a'));
    ctl.onReady('p1', () => { seen.push('b'); ctl.release('p1'); });   // re-entrant
    ctl.onReady('p1', () => seen.push('c'));
    off();
    raster.oldestPending().resolve();
    await drain();
    assert.deepEqual(seen, ['b', 'c'], 'unregistered cb silent; the rest fire in order');
    assert.equal(ctl.isReady('p1'), false, 're-entrant release landed cleanly');
  });
});

describe('capture-replay — controller (recapture: coalescing, budget, races)', () => {
  test('15 Hz window: immediate when open, ONE trailing timer when closed, latest content wins', async () => {
    const { ctl, timers, raster } = makeController({ minRecaptureMs: 50 });
    let w = 100;
    ctl.arm('p1', () => snapOf(w, 50));
    raster.oldestPending().resolve();              // t=0 → lastRasterAt=0
    await drain();
    timers.advance(10);
    ctl.notifyContentChanged('p1');                // t=10 < 50 → trailing at t=50
    ctl.notifyContentChanged('p1');
    ctl.notifyContentChanged('p1');                // coalesced: still ONE timer
    assert.equal(raster.flights.length, 1, 'inside the window nothing fires yet');
    assert.equal(timers.pending(), 1);
    w = 120;                                       // content changed size meanwhile (same bucket)
    timers.advance(40);                            // t=50 → trailing fires
    assert.equal(raster.flights.length, 2, 'exactly one trailing recapture');
    assert.equal(raster.flights[1].req.snapshot.wDev, 120, 'snapshot taken at FIRE time');
    raster.flights[1].resolve();
    await drain();
    timers.advance(60);                            // window open again (t=110, last=50)
    ctl.notifyContentChanged('p1');
    assert.equal(raster.flights.length, 3, 'open window → immediate recapture');
  });

  test('budget gate: refused recaptures drop (stale stays), next signal retries once budget allows', async () => {
    let allow = false;
    const { ctl, timers, raster } = makeController({ minRecaptureMs: 50, budget: { shouldRecapture: () => allow } });
    ctl.arm('p1', () => snapOf(100, 50));          // arm capture is NOT budget-gated
    assert.equal(raster.flights.length, 1);
    raster.oldestPending().resolve();
    await drain();
    timers.advance(100);
    ctl.notifyContentChanged('p1');
    assert.equal(raster.flights.length, 1, 'budget said no — dropped, no queue');
    timers.advance(100);
    allow = true;
    ctl.notifyContentChanged('p1');
    assert.equal(raster.flights.length, 2, 'budget open — next signal recaptures');
  });

  test('GEN RACE: a change landing mid-rasterize triggers exactly ONE follow-up recapture', async () => {
    const { ctl, timers, raster } = makeController({ minRecaptureMs: 50 });
    ctl.arm('p1', () => snapOf(100, 50));
    raster.oldestPending().resolve();
    await drain();
    timers.advance(100);
    ctl.notifyContentChanged('p1');                // → recapture #2 in flight
    assert.equal(raster.flights.length, 2);
    ctl.notifyContentChanged('p1');                // lands DURING flight #2
    ctl.notifyContentChanged('p1');                // and again — still one follow-up owed
    timers.advance(100);                           // window fully open for the follow-up
    raster.flights[1].resolve();
    await drain();
    assert.equal(raster.flights.length, 3, 'exactly one follow-up for N mid-flight changes');
    raster.flights[2].resolve();
    await drain();
    timers.advance(200);
    assert.equal(raster.flights.length, 3, 'quiescent after covering the last gen');
    assert.equal(raster.live().length, 1, 'every superseded handle disposed');
  });

  test('notify before first readiness marks stale but never rasterizes twice', async () => {
    const { ctl, timers, raster } = makeController({ minRecaptureMs: 50 });
    ctl.arm('p1', () => snapOf(100, 50));
    ctl.notifyContentChanged('p1');                // in-flight initial capture; gen bumped
    assert.equal(raster.flights.length, 1, 'no parallel rasterize');
    timers.advance(100);
    raster.oldestPending().resolve();
    await drain();
    assert.equal(raster.flights.length, 2, 'the gen gap triggers the follow-up after resolve');
    raster.flights[1].resolve();
    await drain();
    assert.equal(ctl.isReady('p1'), true);
  });

  test('measure throw during recapture routes to onError and keeps the old texture', async () => {
    const { ctl, timers, raster, errors } = makeController({ minRecaptureMs: 50 });
    let boom = false;
    ctl.arm('p1', () => { if (boom) throw new CaptureStyleError([{ tag: 'DIV', prop: 'transform', value: 'x' }]); return snapOf(100, 50); });
    raster.oldestPending().resolve();
    await drain();
    const h1 = ctl.getView('p1').handle;
    boom = true;
    timers.advance(100);
    ctl.notifyContentChanged('p1');
    assert.equal(errors.length, 1);
    assert.equal(errors[0][1], 'capture:p1:measure');
    assert.equal(ctl.getView('p1').handle, h1, 'old texture survives a failed measure');
    assert.equal(raster.flights.length, 1);
  });

  test('bucket migration: a resized pane moves keys; old slot parks then dies; view stays until swap', async () => {
    const { ctl, timers, pool, raster } = makeController({ minRecaptureMs: 50, releaseAfterMs: 100 });
    let wide = false;
    ctl.arm('p1', () => snapOf(wide ? 200 : 100, 50));
    raster.oldestPending().resolve();
    await drain();
    const v1 = ctl.getView('p1');
    assert.equal(v1.bucketW, 128);
    assert.equal(ctl.heldBytes(), bucketBytes(128, 64));
    wide = true;
    timers.advance(100);
    ctl.notifyContentChanged('p1');
    assert.equal(raster.flights.length, 2);
    assert.equal(ctl.getView('p1'), v1, 'old view keeps showing during the flight (no gap)');
    assert.equal(ctl.heldBytes(), bucketBytes(128, 64) + bucketBytes(256, 64), 'both alive during migration');
    raster.flights[1].resolve();
    await drain();
    assert.equal(ctl.getView('p1').bucketW, 256);
    timers.advance(100);                           // old parked slot's release timer
    assert.equal(ctl.heldBytes(), bucketBytes(256, 64));
    assert.equal(pool._size(), 1);
    assert.equal(raster.live().length, 1, 'old-bucket handle disposed by the pool');
  });
});

describe('capture-replay — controller (dirtyDev damage advisory, P16)', () => {
  test('rects union across the coalescing window; the request carries clamped dirty + previous', async () => {
    const { ctl, timers, raster } = makeController({ minRecaptureMs: 50 });
    ctl.arm('p1', () => snapOf(100, 50));
    assert.equal(raster.flights[0].req.dirty, null, 'the arm capture is always full');
    assert.equal(raster.flights[0].req.previous, null);
    raster.oldestPending().resolve();
    await drain();
    const h1 = ctl.getView('p1').handle;
    timers.advance(10);
    ctl.notifyContentChanged('p1', { x: 5, y: 5, w: 10, h: 10 });
    ctl.notifyContentChanged('p1', { x: 40, y: 20, w: 20.4, h: 5.2 });   // fractional → expands outward
    ctl.notifyContentChanged('p1', { x: -8, y: -8, w: 10, h: 10 });      // clamps into the snapshot
    assert.equal(raster.flights.length, 1, 'window closed — coalescing');
    timers.advance(40);                            // trailing fires
    assert.equal(raster.flights.length, 2);
    const req = raster.flights[1].req;
    // union of {5,5,10,10} ∪ {40,20,20.4,5.2} ∪ {-8,-8,10,10} = {-8,-8,68.4,33.2} → clamp [0,100]×[0,50] + ceil
    assert.deepEqual(req.dirty, { x: 0, y: 0, w: 61, h: 26 });
    assert.equal(req.previous, h1, 'previous = the live handle the rect is relative to');
  });

  test('a rect-less signal POISONS the window to full; degenerate/NaN rects too', async () => {
    for (const poison of [undefined, { x: 0, y: 0, w: 0, h: 5 }, { x: NaN, y: 0, w: 5, h: 5 }, { x: 0, y: 0, w: -3, h: 5 }]) {
      const { ctl, timers, raster } = makeController({ minRecaptureMs: 50 });
      ctl.arm('p1', () => snapOf(100, 50));
      raster.oldestPending().resolve();
      await drain();
      timers.advance(60);
      ctl.notifyContentChanged('p1', { x: 5, y: 5, w: 10, h: 10 });   // immediate (window open)
      assert.equal(raster.flights.length, 2);
      raster.flights[1].resolve();
      await drain();
      timers.advance(10);                          // window CLOSED — both signals coalesce into
      ctl.notifyContentChanged('p1', poison);      // ONE trailing capture, so the poison must
      ctl.notifyContentChanged('p1', { x: 1, y: 1, w: 2, h: 2 });   // survive the union with a later rect
      assert.equal(raster.flights.length, 2, 'nothing fired yet (coalescing)');
      timers.advance(60);                          // trailing fires once
      assert.equal(raster.flights.length, 3);
      const last = raster.flights[2].req;
      assert.equal(last.dirty, null, `poison ${JSON.stringify(poison)} must force full`);
      assert.equal(last.previous, null);
    }
  });

  test('a fully out-of-bounds rect degrades to full (clamp yields nothing visible)', async () => {
    const { ctl, timers, raster } = makeController({ minRecaptureMs: 50 });
    ctl.arm('p1', () => snapOf(100, 50));
    raster.oldestPending().resolve();
    await drain();
    timers.advance(60);
    ctl.notifyContentChanged('p1', { x: 500, y: 500, w: 10, h: 10 });
    assert.equal(raster.flights.length, 2);
    assert.equal(raster.flights[1].req.dirty, null);
    assert.equal(raster.flights[1].req.previous, null);
  });

  test('geometry change forces full despite rect advisories — SAME-bucket resize (live slot) and migration', async () => {
    // same bucket (128×64 for 100 AND 120 wide): the slot/handle survive — ONLY the wDev/hDev
    // comparison can refuse the advisory here (the killer case for that check)
    const { ctl, timers, raster } = makeController({ minRecaptureMs: 50 });
    let w = 100;
    ctl.arm('p1', () => snapOf(w, 50));
    raster.oldestPending().resolve();
    await drain();
    const h1 = ctl.getView('p1').handle;
    w = 120;
    timers.advance(60);
    ctl.notifyContentChanged('p1', { x: 1, y: 1, w: 5, h: 5 });
    assert.equal(raster.flights.length, 2);
    assert.equal(raster.flights[1].req.dirty, null, 'dims changed — the old texture is no valid base');
    assert.equal(raster.flights[1].req.previous, null);
    raster.flights[1].resolve();
    await drain();
    assert.notEqual(ctl.getView('p1').handle, h1, 'full swap');
    // bucket migration path too (fresh slot — trivially full)
    const d2 = makeController({ minRecaptureMs: 50 });
    let wide = false;
    d2.ctl.arm('p1', () => snapOf(wide ? 200 : 100, 50));
    d2.raster.oldestPending().resolve();
    await drain();
    wide = true;
    d2.timers.advance(60);
    d2.ctl.notifyContentChanged('p1', { x: 1, y: 1, w: 5, h: 5 });
    assert.equal(d2.raster.flights[1].req.dirty, null);
  });

  test('IN-PLACE resolution: same handle, no dispose, coverage advances, §5.2 boxes REFRESH', async () => {
    const { ctl, timers, raster } = makeController({ minRecaptureMs: 50 });
    let boxX = 0;
    ctl.arm('p1', () => snapOf(100, 50, [{ id: 'card', rectDev: { x: boxX, y: 0, w: 20, h: 20 }, anchorDev: { x: boxX + 10, y: 10 } }]));
    raster.oldestPending().resolve();
    await drain();
    const v1 = ctl.getView('p1');
    assert.equal(v1.boxes[0].rectDev.x, 0);
    boxX = 40;                                     // internal reflow: the box MOVES, dims unchanged
    timers.advance(60);
    ctl.notifyContentChanged('p1', { x: 0, y: 0, w: 70, h: 20 });
    raster.flights[1].resolveInPlace();            // host patches the subrect queue-atomically
    await drain();
    const v2 = ctl.getView('p1');
    assert.equal(v2.handle, v1.handle, 'same texture — no swap');
    assert.deepEqual([v2.wDev, v2.texW, v2.bucketW, v2.uv], [v1.wDev, v1.texW, v1.bucketW, v1.uv], 'geometry untouched');
    assert.equal(v2.boxes[0].rectDev.x, 40, 'P16-R1: rigid boxes refresh from the fresh measure');
    assert.equal(raster.live().length, 1, 'nothing created, nothing disposed');
    timers.advance(200);
    assert.equal(raster.flights.length, 2, 'coverage advanced — no phantom follow-up (not stale)');
  });

  test('fresh-handle resolution of a dirty request still swaps atomically (host chose copy+patch)', async () => {
    const { ctl, timers, raster } = makeController({ minRecaptureMs: 50 });
    ctl.arm('p1', () => snapOf(100, 50));
    raster.oldestPending().resolve();
    await drain();
    const h1 = ctl.getView('p1').handle;
    timers.advance(60);
    ctl.notifyContentChanged('p1', { x: 5, y: 5, w: 10, h: 10 });
    raster.flights[1].resolve();                   // fresh texture despite the advisory
    await drain();
    assert.notEqual(ctl.getView('p1').handle, h1);
    assert.equal(raster.disposed.has(h1), true, 'old handle died at the swap');
    assert.equal(raster.live().length, 1);
  });

  test('mid-flight rects belong to the NEXT capture only (launch consumed the window)', async () => {
    const { ctl, timers, raster } = makeController({ minRecaptureMs: 50 });
    ctl.arm('p1', () => snapOf(100, 50));
    raster.oldestPending().resolve();
    await drain();
    timers.advance(60);
    ctl.notifyContentChanged('p1', { x: 0, y: 0, w: 10, h: 10 });   // → flight #2 (dirty A)
    assert.deepEqual(raster.flights[1].req.dirty, { x: 0, y: 0, w: 10, h: 10 });
    ctl.notifyContentChanged('p1', { x: 90, y: 40, w: 10, h: 10 }); // lands DURING flight #2
    timers.advance(60);
    raster.flights[1].resolve();
    await drain();                                 // gen gap → follow-up #3
    assert.equal(raster.flights.length, 3);
    assert.deepEqual(raster.flights[2].req.dirty, { x: 90, y: 40, w: 10, h: 10 },
      'only the rect that arrived after the launch — never A ∪ B');
  });

  test('an ABORTED flight loses its advisory — the redo is FULL (correctness over thrift)', async () => {
    const { ctl, timers, raster } = makeController({ minRecaptureMs: 50, releaseAfterMs: 250 });
    ctl.arm('p1', () => snapOf(100, 50));
    raster.oldestPending().resolve();
    await drain();
    timers.advance(60);
    ctl.notifyContentChanged('p1', { x: 5, y: 5, w: 10, h: 10 });   // → flight #2 (dirty)
    ctl.release('p1');                             // aborts #2 mid-flight
    raster.flights[1].resolveInPlace();            // late in-place winner
    await drain();
    assert.equal(raster.live().length, 1, 'in-place late result is the LIVE texture — never disposed');
    timers.advance(100);
    ctl.arm('p1', () => snapOf(100, 50));          // re-grab within hysteresis: stale → refresh
    const refresh = raster.flights[2].req;
    assert.equal(refresh.dirty, null, 'the rect died with the abort — full repaint');
    raster.flights[2].resolve();
    await drain();
    assert.equal(ctl.isReady('p1'), true);
    ctl.dispose();
    assert.equal(raster.live().length, 0);
  });
});

describe('capture-replay — controller (LRU limits, dispose, pool sharing)', () => {
  test('maxEntries LRU: oldest un-confirmed pane evicted; CONFIRMED drags are immune', async () => {
    const { ctl, timers, raster } = makeController({ maxEntries: 2 });
    ctl.arm('a', () => snapOf(100, 50));
    ctl.arm('b', () => snapOf(101, 50));
    ctl.confirmDrag('a');                          // a becomes load-bearing
    ctl.arm('c', () => snapOf(102, 50));           // over entries → evict LRU un-confirmed = b
    for (const f of raster.flights) if (!f.settled && !f.signal.aborted) f.resolve();
    await drain();
    timers.advance(0);
    assert.equal(ctl.isReady('a'), true, 'confirmed pane immune');
    assert.equal(ctl.isReady('b'), false, 'LRU un-confirmed pane evicted');
    assert.equal(ctl.isReady('c'), true);
    assert.equal(raster.live().length, 2);
  });

  test('maxBytes: byte budget evicts before entry budget; recency refreshed by re-arm', async () => {
    // bucket 128×64 = 32768 bytes each; budget of 2.5 buckets
    const { ctl, timers, raster } = makeController({ maxEntries: 10, maxBytes: 32768 * 2.5 });
    ctl.arm('a', () => snapOf(100, 50));
    ctl.arm('b', () => snapOf(101, 50));
    ctl.arm('a', () => snapOf(100, 50));           // re-arm refreshes a's recency → LRU is b
    ctl.arm('c', () => snapOf(102, 50));
    for (const f of raster.flights) if (!f.settled && !f.signal.aborted) f.resolve();
    await drain();
    timers.advance(0);
    assert.equal(ctl.isReady('a'), true, 're-armed pane survived (recency)');
    assert.equal(ctl.isReady('b'), false, 'stale pane evicted on byte pressure');
    assert.equal(ctl.isReady('c'), true);
  });

  test('parked slots evict FIRST under pressure (before any active pane)', async () => {
    const { ctl, timers, raster } = makeController({ maxEntries: 2, releaseAfterMs: 10_000 });
    ctl.arm('a', () => snapOf(100, 50));
    raster.oldestPending().resolve();
    await drain();
    ctl.release('a');                              // parked for 10 s
    ctl.arm('b', () => snapOf(101, 50));
    ctl.arm('c', () => snapOf(102, 50));           // over entries → the PARKED a dies, actives stay
    for (const f of raster.flights) if (!f.settled && !f.signal.aborted) f.resolve();
    await drain();
    timers.advance(0);
    assert.equal(ctl.isReady('b'), true);
    assert.equal(ctl.isReady('c'), true);
    assert.equal(ctl.heldBytes(), 2 * bucketBytes(128, 64), 'parked slot gone despite its 10 s window');
  });

  test('P1-HIGH regression: migration under entry pressure NEVER evicts the outgoing prevSlot texture', async () => {
    const { ctl, timers, raster } = makeController({ maxEntries: 1, minRecaptureMs: 50, releaseAfterMs: 100 });
    let wide = false;
    ctl.arm('p1', () => snapOf(wide ? 200 : 100, 50));
    raster.oldestPending().resolve();
    await drain();
    const h1 = ctl.getView('p1').handle;
    wide = true;
    timers.advance(60);
    ctl.notifyContentChanged('p1');                // migration: 2 ledger rows > maxEntries 1
    assert.equal(raster.flights.length, 2);
    timers.advance(0);                             // let any (wrong) eviction timer fire
    assert.notEqual(ctl.getView('p1'), null, 'outgoing texture stays addressable under pressure');
    assert.equal(ctl.getView('p1').handle, h1, 'and it is the SAME texture the consumer samples');
    assert.equal(raster.disposed.has(h1), false, 'no use-after-free of the outgoing handle');
    raster.flights[1].resolve();
    await drain();
    assert.notEqual(ctl.getView('p1').handle, h1, 'swap landed');
    timers.advance(200);                           // outgoing slot now dies by its own timer
    assert.equal(ctl.heldBytes(), bucketBytes(256, 64), 'converges to the incoming bucket only');
    assert.equal(raster.live().length, 1);
  });

  test('P3-HIGH regression: a migration SLOWER than the hysteresis never disposes the outgoing texture', async () => {
    for (const releaseAfterMs of [100, 0]) {       // 0 is a VALID config — makes the race certain
      const { ctl, timers, raster } = makeController({ minRecaptureMs: 50, releaseAfterMs });
      let wide = false;
      ctl.arm('p1', () => snapOf(wide ? 200 : 100, 50));
      raster.oldestPending().resolve();
      await drain();
      const h1 = ctl.getView('p1').handle;
      wide = true;
      timers.advance(60);
      ctl.notifyContentChanged('p1');              // migration launched; incoming capture is SLOW
      timers.advance(releaseAfterMs + 500);        // far beyond any release window, still in flight
      assert.notEqual(ctl.getView('p1'), null, `outgoing view survives a slow migration (hysteresis ${releaseAfterMs})`);
      assert.equal(ctl.getView('p1').handle, h1, 'and it is still the SAME texture');
      assert.equal(raster.disposed.has(h1), false, 'no use-after-free while the consumer samples it');
      raster.flights[1].resolve();                 // the incoming capture finally lands
      await drain();
      assert.notEqual(ctl.getView('p1').handle, h1, 'swap');
      timers.advance(releaseAfterMs + 1);          // the outgoing key parks only from the SWAP
      assert.equal(raster.live().length, 1, 'outgoing texture reclaimed after the post-swap window');
      assert.equal(ctl.heldBytes(), bucketBytes(256, 64));
    }
  });

  test('P3-HIGH regression: release during a held migration still parks BOTH keys (no leak)', async () => {
    const { ctl, timers, raster, pool } = makeController({ minRecaptureMs: 50, releaseAfterMs: 100 });
    let wide = false;
    ctl.arm('p1', () => snapOf(wide ? 200 : 100, 50));
    raster.oldestPending().resolve();
    await drain();
    wide = true;
    timers.advance(60);
    ctl.notifyContentChanged('p1');                // migration in flight — outgoing key HELD
    ctl.release('p1');                             // interaction ends mid-migration
    raster.flights[1].resolve();                   // aborted incoming — disposed
    await drain();
    timers.advance(101);                           // both parked keys expire
    assert.equal(raster.live().length, 0, 'no held-forever migration remnant');
    assert.equal(ctl.heldBytes(), 0);
    assert.equal(pool._size(), 0);
  });

  test('P3-MED regression: flushed ZOMBIE panes no longer absorb evictions meant for real textures', async () => {
    const { ctl, timers, pool, raster } = makeController({ maxEntries: 2 });
    ctl.arm('za', () => snapOf(100, 50));
    ctl.arm('zb', () => snapOf(101, 50));
    for (const f of raster.flights) if (!f.settled) f.resolve();
    await drain();
    pool.flush();                                  // za/zb become zombie records (dead slots)
    assert.equal(ctl.heldBytes(), 0);
    ctl.arm('c', () => snapOf(102, 50));
    ctl.arm('d', () => snapOf(103, 50));
    ctl.arm('e', () => snapOf(104, 50));           // over budget — must evict a REAL texture
    for (const f of raster.flights) if (!f.settled && !f.signal.aborted) f.resolve();
    await drain();
    timers.advance(0);                             // eviction timers
    assert.equal(ctl.heldBytes(), 2 * bucketBytes(128, 64), 'budget actually enforced despite zombies');
    assert.equal(raster.live().length, 2);
    assert.equal(ctl.isReady('c'), false, 'the LRU real pane was evicted (zombies did not absorb it)');
    assert.equal(ctl.isReady('d'), true);
    assert.equal(ctl.isReady('e'), true);
  });

  test('P5-LOW regression: a trailing timer never fires inside the window opened by an out-of-band launch', async () => {
    const { ctl, timers, raster, errors } = makeController({ minRecaptureMs: 50 });
    ctl.arm('p1', () => snapOf(100, 50));          // t=0 — launch #1
    raster.oldestPending().reject(new Error('transient'));
    await drain();
    assert.equal(errors.length, 1);
    timers.advance(10);
    ctl.notifyContentChanged('p1');                // t=10: no texture, idle → window till t=50 → trailing @50
    assert.equal(timers.pending(), 1, 'trailing retry scheduled');
    timers.advance(10);
    ctl.arm('p1', () => snapOf(100, 50));          // t=20: re-grab retry — out-of-band launch #2
    assert.equal(raster.flights.length, 2);
    raster.oldestPending().resolve();
    await drain();
    timers.advance(10);
    ctl.notifyContentChanged('p1');                // t=30: stale again — window now anchored at t=20
    timers.advance(20);                            // t=50: the OLD timer slot — must NOT fire early
    assert.equal(raster.flights.length, 2, 'no recapture before t=70 (15 Hz bound holds)');
    timers.advance(20);                            // t=70 = 20 + 50 → the rescheduled trailing fires
    assert.equal(raster.flights.length, 3, 'exactly one recapture at the window edge');
    raster.oldestPending().resolve();
    await drain();
    assert.equal(ctl.isReady('p1'), true);
  });

  test('P1-MED regression: re-entrant release inside onReady on a STALE pane leaves no orphan capture', async () => {
    const { ctl, timers, pool, raster } = makeController({ minRecaptureMs: 50 });
    ctl.arm('p1', () => snapOf(100, 50));
    ctl.onReady('p1', () => ctl.release('p1'));    // consumer bails at readiness
    ctl.notifyContentChanged('p1');                // mid-flight change → the resolve sees a gen gap
    timers.advance(100);                           // recapture window fully open
    raster.oldestPending().resolve();
    await drain();
    assert.equal(raster.flights.length, 1, 'no orphan recapture for the released record');
    timers.advance(300);                           // hysteresis expires
    assert.equal(ctl.heldBytes(), 0);
    assert.equal(pool._size(), 0);
    assert.equal(raster.live().length, 0, 'nothing leaked');
  });

  test('P1-LOW regression: a mutation DURING the parked window still refreshes behind the re-grab reuse', async () => {
    const { ctl, timers, raster } = makeController({ minRecaptureMs: 50, releaseAfterMs: 250 });
    ctl.arm('p1', () => snapOf(100, 50));
    raster.oldestPending().resolve();
    await drain();
    const h1 = ctl.getView('p1').handle;
    ctl.release('p1');
    timers.advance(50);
    ctl.notifyContentChanged('p1');                // content commits while the slot is PARKED
    assert.equal(raster.flights.length, 1, 'parked panes never rasterize');
    timers.advance(50);                            // still inside hysteresis (100 < 250)
    ctl.arm('p1', () => snapOf(100, 50));
    assert.equal(ctl.isReady('p1'), true, 'old texture shows instantly (continuity)');
    assert.equal(ctl.getView('p1').handle, h1);
    assert.equal(raster.flights.length, 2, 'a refresh launched behind the reuse');
    raster.flights[1].resolve();
    await drain();
    assert.notEqual(ctl.getView('p1').handle, h1, 'outdated pixels replaced');
    assert.equal(raster.live().length, 1);
  });

  test('dispose: aborts flights, disposes handles, empties everything, methods inert', async () => {
    const { ctl, timers, pool, raster } = makeController();
    ctl.arm('ready', () => snapOf(100, 50));
    raster.oldestPending().resolve();
    await drain();
    ctl.arm('flying', () => snapOf(200, 50));
    ctl.dispose();
    assert.equal(ctl.heldBytes(), 0);
    assert.equal(pool._size(), 0);
    raster.flights[1].resolve();                   // late winner after dispose
    await drain();
    assert.equal(raster.live().length, 0, 'every handle disposed, including the late one');
    ctl.arm('post', () => snapOf(100, 50));        // inert — never corrupt (house rule)
    assert.equal(ctl.isReady('post'), false);
    assert.equal(raster.flights.length, 2, 'no new flight after dispose');
    ctl.dispose();                                 // idempotent
    assert.equal(timers.pending(), 0);
  });

  test('MATRIX: cancel MID-MIGRATION parks both keys; the late incoming resolve is disposed', async () => {
    const { ctl, timers, pool, raster } = makeController({ minRecaptureMs: 50, releaseAfterMs: 100 });
    let wide = false;
    ctl.arm('p1', () => snapOf(wide ? 200 : 100, 50));
    raster.oldestPending().resolve();
    await drain();
    wide = true;
    timers.advance(60);
    ctl.notifyContentChanged('p1');                // migration in flight, outgoing HELD
    ctl.cancel('p1');                              // tap-cancel mid-migration
    raster.flights[1].resolve();                   // late incoming — aborted
    await drain();
    timers.advance(101);                           // hysteresis of both parked keys expires
    assert.equal(raster.live().length, 0, 'no remnant from either key');
    assert.equal(ctl.heldBytes(), 0);
    assert.equal(pool._size(), 0);
  });

  test('MATRIX: reject MID-MIGRATION keeps the outgoing view; the next signal retries and swaps', async () => {
    const { ctl, timers, raster, errors } = makeController({ minRecaptureMs: 50, releaseAfterMs: 100 });
    let wide = false;
    ctl.arm('p1', () => snapOf(wide ? 200 : 100, 50));
    raster.oldestPending().resolve();
    await drain();
    const h1 = ctl.getView('p1').handle;
    wide = true;
    timers.advance(60);
    ctl.notifyContentChanged('p1');                // migration launched
    raster.flights[1].reject(new Error('vram'));   // incoming FAILS
    await drain();
    assert.equal(errors.length, 1);
    assert.equal(ctl.isReady('p1'), true, 'outgoing texture still addressable after the reject');
    assert.equal(ctl.getView('p1').handle, h1);
    timers.advance(60);
    ctl.notifyContentChanged('p1');                // retry signal
    assert.equal(raster.flights.length, 3);
    raster.oldestPending().resolve();
    await drain();
    assert.equal(ctl.getView('p1').bucketW, 256, 'swap landed on retry');
    timers.advance(101);                           // outgoing parks from the swap → dies
    assert.equal(raster.live().length, 1);
    assert.equal(ctl.heldBytes(), bucketBytes(256, 64));
    ctl.dispose();
    assert.equal(raster.live().length, 0, 'leak-free teardown after the whole dance');
  });

  test('P13-LOW regression: a notify DEFERRED to a dead resolve still heals the pane (no unrelated-signal wait)', async () => {
    const { ctl, timers, pool, raster } = makeController({ minRecaptureMs: 50 });
    ctl.arm('p1', () => snapOf(100, 50));          // flight #1
    ctl.notifyContentChanged('p1');                // deferred: "resolve will see the gen gap"
    pool.flush();                                  // foreign flush while the flight is up
    raster.oldestPending().resolve();              // dead-slot branch
    await drain();
    assert.equal(ctl.isReady('p1'), false);
    timers.advance(60);                            // the deferred signal re-enters via the window
    assert.equal(raster.flights.length, 2, 'the deferred gen gap launched the heal WITHOUT a new notify');
    raster.oldestPending().resolve();
    await drain();
    assert.equal(ctl.isReady('p1'), true, 'healed');
    assert.equal(raster.live().length, 1);
    ctl.dispose();
    assert.equal(raster.live().length, 0);
  });

  test('P2-HIGH regression: external flush MID-FLIGHT — the late resolve disposes, never attaches to a zombie slot', async () => {
    const { ctl, timers, pool, raster } = makeController({ minRecaptureMs: 50 });
    ctl.arm('p1', () => snapOf(100, 50));          // in flight, handle not yet resolved
    pool.flush();                                  // foreign owner tears the shared pool down NOW
    raster.oldestPending().resolve();              // the flight loses — its slot left the pool
    await drain();
    assert.equal(raster.live().length, 0, 'the resolved handle is disposed, not leaked');
    assert.equal(ctl.isReady('p1'), false, 'a texture nothing could reclaim must not be advertised');
    assert.equal(ctl.heldBytes(), 0);
    // self-heal still works afterwards: the next signal re-holds a FRESH slot and captures
    timers.advance(100);
    ctl.notifyContentChanged('p1');
    raster.oldestPending().resolve();
    await drain();
    assert.equal(ctl.isReady('p1'), true, 'healed with a pool-tracked slot');
    assert.equal(raster.live().length, 1, 'exactly the healed texture is alive');
    ctl.dispose();
    assert.equal(raster.live().length, 0, 'and dispose can reclaim it (pool-tracked)');
  });

  test('EXTERNAL pool flush (shared pool): degraded not-ready, self-heals on next signal, zero leak', async () => {
    const { ctl, timers, pool, raster } = makeController({ minRecaptureMs: 50 });
    ctl.arm('p1', () => snapOf(100, 50));
    raster.oldestPending().resolve();
    await drain();
    assert.equal(ctl.isReady('p1'), true);
    pool.flush();                                  // ANOTHER owner of the shared pool flushes
    assert.equal(ctl.isReady('p1'), false, 'slot died with the pool — degraded, not corrupt');
    assert.equal(ctl.heldBytes(), 0);
    assert.equal(raster.live().length, 0, 'handle disposed by the pool dispose callback');
    timers.advance(100);
    ctl.notifyContentChanged('p1');                // §5.4 signal → self-heal re-hold
    assert.equal(raster.flights.length, 2);
    raster.flights[1].resolve();
    await drain();
    assert.equal(ctl.isReady('p1'), true, 'healed');
    assert.equal(ctl.heldBytes(), bucketBytes(128, 64));
  });

  test('default recapture window is the B2-RATIFIED 30 Hz (evidence: b2-cadence.json)', () => {
    assert.ok(Math.abs(DEFAULT_MIN_RECAPTURE_MS - 1000 / 30) < 1e-9);
  });
});

// ── Integration: the REAL effect-runtime ResourcePool ─────────────────────────────────────────

describe('capture-replay — integration with the sealed ResourcePool', () => {
  const realPoolHarness = () => {
    const timers = fakeTimers();
    const runtime = createEffectRuntime(
      { id: 'cap', initial: 'idle', context: {}, events: { X: true }, states: { idle: { on: { '*': 'ignore' } } } },
      {
        bus: createContextBus(), timers,
        frames: { queue: () => () => {} },
        handlers: {},
        onError: () => {},
      },
    );
    return { timers, runtime };
  };

  test('full lifecycle over runtime.resources: hold/hysteresis/flush semantics all real', async () => {
    const { timers, runtime } = realPoolHarness();
    const raster = fakeRaster();
    const ctl = createCaptureController({
      pool: runtime.resources, raster, timers, now: timers.now,
      onError: () => { throw new Error('unexpected'); },
      minRecaptureMs: 50, releaseAfterMs: 250,
    });
    ctl.arm('p1', () => snapOf(100, 50));
    raster.oldestPending().resolve();
    await drain();
    const h1 = ctl.getView('p1').handle;
    assert.equal(runtime.resources.has(poolKey('p1', 128, 64)), true);
    ctl.release('p1');
    timers.advance(100);                           // inside hysteresis — still alive
    assert.equal(runtime.resources.has(poolKey('p1', 128, 64)), true);
    ctl.arm('p1', () => snapOf(100, 50));          // §2bis continuity through the REAL pool
    assert.equal(ctl.getView('p1').handle, h1);
    assert.equal(raster.flights.length, 1, 'zero re-rasterize');
    ctl.release('p1');
    timers.advance(251);                           // hysteresis expires → REAL dispose path
    assert.equal(runtime.resources.has(poolKey('p1', 128, 64)), false);
    assert.equal(raster.live().length, 0);
    assert.equal(ctl.heldBytes(), 0);
  });

  test('runtime.dispose() (pool flush) while ready: controller degrades then heals — same as fake', async () => {
    const { timers, runtime } = realPoolHarness();
    const raster = fakeRaster();
    const ctl = createCaptureController({
      pool: runtime.resources, raster, timers, now: timers.now,
      onError: () => {}, minRecaptureMs: 50,
    });
    ctl.arm('p1', () => snapOf(100, 50));
    raster.oldestPending().resolve();
    await drain();
    runtime.dispose();                             // flushes the shared pool
    assert.equal(ctl.isReady('p1'), false);
    assert.equal(raster.live().length, 0, 'no leak through the real dispose path');
  });
});

// ── Seeded fuzz + settle-order metamorphic ────────────────────────────────────────────────────

describe('capture-replay — controller fuzz (LCG op machine)', () => {
  const PANES = ['pa', 'pb', 'pc'];
  const SIZES = { pa: 100, pb: 400, pc: 700 };     // distinct buckets → flights attributable

  function fuzzRun(seed, { steps = 600, settleOrder = 'fifo', pressure = true } = {}) {
    const rnd = lcg(seed);
    const timers = fakeTimers();
    const pool = fakePool(timers);
    const raster = fakeRaster();
    const errors = [];
    const ctl = createCaptureController({
      pool, raster, timers, now: timers.now,
      onError: (e, w) => errors.push([String(e && e.message ? e.message : e), w]),
      minRecaptureMs: 50, releaseAfterMs: 120,
      // Under LRU pressure, WHICH pane gets evicted is inherently timing-dependent policy
      // (§16 guarantees BOUNDS, not victims) — the settle-order metamorphic therefore runs
      // pressure-free, where per-pane machines are independent and convergence is provable.
      ...(pressure ? { maxEntries: 2, maxBytes: 1 << 20 } : { maxEntries: 64, maxBytes: 1 << 30 }),
    });
    const armed = new Set();
    // Pressure profile: widths vary per arm epoch (exercises bucket migrations, content races).
    // Metamorphic profile: width FROZEN per pane for the whole run — WHICH epoch a capture
    // lands is 15 Hz-schedule-dependent BY SPEC (« latest content at fire time »), so content
    // equality across settle orders is only provable with schedule-independent content; the
    // metamorphic then pins the FSM's convergence (readiness, dims, conservation).
    const frozenW = Object.fromEntries(PANES.map((p) => [p, SIZES[p] + Math.floor(rnd() * 40)]));
    const step = async () => {
      // EVERY die is drawn unconditionally so the LCG stream stays identical across settle orders.
      const pane = PANES[Math.floor(rnd() * PANES.length)];
      const dice = rnd();
      const epochW = SIZES[pane] + Math.floor(rnd() * 40);
      const width = pressure ? epochW : frozenW[pane];
      const settleDice = rnd();
      const advMs = Math.floor(rnd() * 120);
      const relMs = Math.floor(rnd() * 200);
      const dirtyDice = rnd();
      const dirtyRect = { x: Math.floor(rnd() * 120) - 10, y: Math.floor(rnd() * 60) - 5, w: 1 + Math.floor(rnd() * 60), h: 1 + Math.floor(rnd() * 40) };
      if (dice < 0.28) { ctl.arm(pane, () => snapOf(width, 60)); armed.add(pane); }
      else if (dice < 0.40) { ctl.cancel(pane); armed.delete(pane); }
      else if (dice < 0.50) { if (armed.has(pane)) ctl.confirmDrag(pane); }
      else if (dice < 0.65) { ctl.notifyContentChanged(pane, dirtyDice < 0.5 ? dirtyRect : undefined); }
      else if (dice < 0.75) { ctl.release(pane, relMs); armed.delete(pane); }
      else if (dice < 0.90) {
        const open = raster.flights.filter((f) => !f.settled);
        if (open.length > 0) {
          const pick = settleOrder === 'fifo' ? open[0] : open[open.length - 1];
          // Rejects only under the pressure profile: fifo/lifo change WHICH flight a reject
          // hits (environment schedule), so the order-metamorphic run is success-path only.
          if (pressure && settleDice >= 0.85) pick.reject(new Error('fuzz-reject'));
          else if (pick.req.previous !== null && settleDice < 0.4) pick.resolveInPlace();
          else pick.resolve();
          await drain();
        }
      } else { timers.advance(advMs); }
      // dirty advisory invariants: a non-null dirty always sits inside its snapshot and
      // always names a live previous handle
      for (const f of raster.flights) {
        if (f.req.dirty !== null) {
          assert.ok(f.req.previous !== null, `dirty without previous (seed ${seed})`);
          assert.ok(f.req.dirty.x >= 0 && f.req.dirty.y >= 0
            && f.req.dirty.x + f.req.dirty.w <= f.req.snapshot.wDev
            && f.req.dirty.y + f.req.dirty.h <= f.req.snapshot.hDev, `dirty outside snapshot (seed ${seed})`);
        }
      }
      // ── INVARIANTS at every step ──
      for (const p of PANES) {
        const live = raster.flights.filter((f) => !f.settled && !f.signal.aborted
          && f.req.snapshot.wDev >= SIZES[p] && f.req.snapshot.wDev < SIZES[p] + 40).length;
        assert.ok(live <= 1, `${live} live in-flight for ${p} (seed ${seed})`);
      }
      for (const h of raster.disposed) assert.ok(raster.created.has(h));
      assert.ok(ctl.heldBytes() >= 0);
    };
    return (async () => {
      for (let i = 0; i < steps; i++) await step();
      // drain the world: settle everything, run out every timer
      for (const f of raster.flights) if (!f.settled) f.resolve();
      await drain();
      timers.advance(100_000);
      await drain();
      const finals = PANES.map((p) => {
        const v = ctl.getView(p);
        return [ctl.isReady(p), v ? [v.wDev, v.bucketW] : null];
      });
      const liveBeforeDispose = raster.live().length;
      const bytesBefore = ctl.heldBytes();
      ctl.dispose();
      assert.equal(raster.live().length, 0, `handles leaked after dispose (seed ${seed})`);
      assert.equal(ctl.heldBytes(), 0);
      assert.equal(pool._size(), 0);
      return { finals, liveBeforeDispose, bytesBefore, flights: raster.flights.length, errors: errors.length };
    })();
  }

  test('invariants hold across 3 seeds × 600 random ops (≤1 in-flight, conservation, clean dispose)', async () => {
    for (const seed of [0xB0B0, 0x5EED, 0xDEAD01]) {
      const out = await fuzzRun(seed);
      // liveness sanity: a drained run holds at most one texture per addressable pane + parked ≤ pool
      assert.ok(out.liveBeforeDispose <= 6, `too many live textures (seed ${seed})`);
    }
  });

  test('SETTLE-ORDER METAMORPHIC: fifo vs lifo resolution reaches the same drained final state (pressure-free)', async () => {
    for (const seed of [0x11CE, 0xF00D]) {
      const a = await fuzzRun(seed, { settleOrder: 'fifo', pressure: false });
      const b = await fuzzRun(seed, { settleOrder: 'lifo', pressure: false });
      assert.deepEqual(a.finals, b.finals, `settle order changed the converged state (seed ${seed})`);
    }
  });
});
