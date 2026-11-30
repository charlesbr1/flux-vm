// src/layout/capture-geometry.test.mjs — L2 seal pass-1: the worker-clean capture floor gets
// its OWN gate (it only had TRANSITIVE coverage through the main-thread-shaped
// capture-replay.test — the very file its extraction decoupled it from; and a named-but-absent
// spec passes silently when another node --test argument resolves). MATRIX AT WRITE TIME:
// {poolBucket: grain-ceil (never pow2), min floor 64, exact-multiple identity, throws on
// 0/negative/NaN/Inf} · {poolKey: pane × bucket, injective across panes AND buckets} ·
// {uvRect: proper subrect BOTH axes, full-bucket = 1, throws on w/h ≤ 0 and w/h > bucket —
// EACH axis} · {captureScale: ≤ maxSide identity, long-side ratio, square tie, ≤ 1 always} ·
// {bucketBytes: RGBA8 arithmetic} · {constants: §16 values pinned}.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  POOL_GRAIN, DEFAULT_MAX_CAPTURE_SIDE, DEFAULT_MAX_ENTRIES, DEFAULT_MAX_BYTES,
  DEFAULT_MIN_RECAPTURE_MS, DEFAULT_RELEASE_AFTER_MS,
  poolBucket, poolKey, uvRect, captureScale, bucketBytes,
} from './capture-geometry.ts';

describe('capture-geometry — pool policy arithmetic (§16)', () => {
  test('poolBucket: ceil to the 64 grain, min floor, exact multiples are identity', () => {
    assert.equal(poolBucket(1), 64, 'floor: tiny → the 64 minimum');
    assert.equal(poolBucket(64), 64, 'exact multiple = identity');
    assert.equal(poolBucket(65), 128, 'one past → next grain (ceil, NOT round/pow2)');
    assert.equal(poolBucket(127.5), 128, 'fractional device px ceils');
    assert.equal(poolBucket(128), 128);
    assert.equal(poolBucket(129), 192, 'grain steps, never pow2 (192 ∉ powers of two)');
    assert.equal(poolBucket(2048), 2048);
  });

  test('poolBucket throws LOUD (capture-geometry: prefix) on non-positive / non-finite', () => {
    for (const bad of [0, -1, -64, NaN, Infinity, -Infinity]) {
      assert.throws(() => poolBucket(bad), /capture-geometry: poolBucket/, `poolBucket(${bad})`);
    }
  });

  test('poolKey: pane × bucket — injective across panes AND across buckets', () => {
    assert.equal(poolKey('p1', 128, 64), 'capture:p1:128x64');
    assert.notEqual(poolKey('p1', 128, 64), poolKey('p2', 128, 64), 'same bucket, other pane');
    assert.notEqual(poolKey('p1', 128, 64), poolKey('p1', 64, 128), 'W×H is ORIENTED (128x64 ≠ 64x128)');
  });

  test('uvRect: top-left anchored subrect on BOTH axes; full bucket = (1,1)', () => {
    const r = uvRect(100, 40, 128, 64);
    assert.deepEqual(r, { u0: 0, v0: 0, u1: 100 / 128, v1: 40 / 64 });
    assert.deepEqual(uvRect(128, 64, 128, 64), { u0: 0, v0: 0, u1: 1, v1: 1 }, 'payload fills the bucket');
  });

  test('uvRect throws on EACH axis independently: w/h ≤ 0 and w/h > bucket', () => {
    assert.throws(() => uvRect(0, 64, 128, 64), /capture-geometry: uvRect/, 'w = 0');
    assert.throws(() => uvRect(129, 64, 128, 64), /capture-geometry: uvRect/, 'w > bw');
    assert.throws(() => uvRect(128, 0, 128, 64), /capture-geometry: uvRect/, 'h = 0 (the h axis has its own gate)');
    assert.throws(() => uvRect(128, 65, 128, 64), /capture-geometry: uvRect/, 'h > bh (the axis capture-replay never exercised)');
    assert.throws(() => uvRect(-1, 64, 128, 64), /capture-geometry: uvRect/, 'negative w');
    assert.throws(() => uvRect(128, -1, 128, 64), /capture-geometry: uvRect/, 'negative h');
  });

  test('captureScale: identity under the cap, long-side ratio over it, always ≤ 1', () => {
    assert.equal(captureScale(600, 400, 2048), 1, 'under the cap → no downscale');
    assert.equal(captureScale(2048, 100, 2048), 1, 'AT the cap → identity (long ≤ maxSide)');
    assert.equal(captureScale(4096, 100, 2048), 0.5, 'wide long side halves');
    assert.equal(captureScale(100, 4096, 2048), 0.5, 'tall long side too (the max, not w)');
    assert.equal(captureScale(4096, 4096, 2048), 0.5, 'square tie');
    assert.ok(captureScale(10000, 3, 2048) < 1 && captureScale(10000, 3, 2048) === 2048 / 10000);
  });

  test('bucketBytes is RGBA8 (×4) arithmetic', () => {
    assert.equal(bucketBytes(128, 64), 128 * 64 * 4);
    assert.equal(bucketBytes(2048, 2048), 2048 * 2048 * 4);
  });

  test('§16 constants pinned (the station and the controller both read THESE)', () => {
    assert.equal(POOL_GRAIN, 64);
    assert.equal(DEFAULT_MAX_CAPTURE_SIDE, 2048);
    assert.equal(DEFAULT_MAX_ENTRIES, 6);
    assert.equal(DEFAULT_MAX_BYTES, 64 << 20);
    assert.equal(DEFAULT_MIN_RECAPTURE_MS, 1000 / 30, 'B2-measured 30 Hz cadence (ratified)');
    assert.equal(DEFAULT_RELEASE_AFTER_MS, 250);
  });
});
