// src/layout/container-adapter.test.mjs — T-D (palier 2b). MATRIX AT WRITE TIME (§1.3):
// {initial sync emit from getBoundingClientRect} · {ResizeObserver → onSize via contentBoxSize;
// contentRect fallback when contentBoxSize is absent} · {dpr change → onDpr + RE-ARM at the new
// threshold — two successive changes both fire (the one-shot trap)} · {dispose disconnects the
// observer AND removes the media listener}.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createContainerAdapter } from './container-adapter.ts';

function makeRO() {
  let cb = null; const observed = []; let disconnected = 0;
  return {
    factory: (c) => { cb = c; return { observe: (el) => observed.push(el), disconnect: () => { disconnected += 1; } }; },
    fire: (entries) => cb(entries),
    observed, disconnected: () => disconnected,
  };
}
function makeMedia() {
  let listener = null, removed = 0; const queries = [];
  return {
    matchMedia: (q) => {
      queries.push(q);
      return {
        addEventListener: (_t, fn) => { listener = fn; },
        removeEventListener: (_t, fn) => { if (fn === listener) { listener = null; removed += 1; } },
      };
    },
    change: () => { if (listener !== null) listener(); },
    queries, removed: () => removed,
  };
}
const rect = (w, h) => ({ getBoundingClientRect: () => ({ width: w, height: h }) });

describe('container-adapter — size', () => {
  test('emits the initial size synchronously from getBoundingClientRect', () => {
    const ro = makeRO(); const sizes = [];
    createContainerAdapter({ el: rect(800, 600), makeResizeObserver: ro.factory, onSize: (s) => sizes.push(s) });
    assert.deepStrictEqual(sizes, [{ w: 800, h: 600 }], 'one synchronous emit at construction');
    assert.strictEqual(ro.observed.length, 1, 'observing the element');
  });

  test('ResizeObserver → onSize from contentBoxSize; contentRect is the fallback', () => {
    const ro = makeRO(); const sizes = [];
    createContainerAdapter({ el: rect(1, 1), makeResizeObserver: ro.factory, onSize: (s) => sizes.push(s) });
    ro.fire([{ contentBoxSize: [{ inlineSize: 500, blockSize: 400 }], contentRect: { width: 9, height: 9 } }]);
    assert.deepStrictEqual(sizes.at(-1), { w: 500, h: 400 }, 'contentBoxSize wins');
    ro.fire([{ contentRect: { width: 320, height: 240 } }]);
    assert.deepStrictEqual(sizes.at(-1), { w: 320, h: 240 }, 'contentRect fallback');
    ro.fire([]);   // empty batch → no emit
    assert.deepStrictEqual(sizes.at(-1), { w: 320, h: 240 });
  });
});

describe('container-adapter — dpr watch (one-shot re-arm)', () => {
  test('each dpr change fires onDpr AND re-arms; two successive changes both fire', () => {
    const ro = makeRO(); const media = makeMedia();
    let dpr = 1; const seen = [];
    createContainerAdapter({
      el: rect(10, 10), makeResizeObserver: ro.factory, onSize: () => {},
      matchMedia: media.matchMedia, getDpr: () => dpr, onDpr: (d) => seen.push(d),
    });
    assert.deepStrictEqual(media.queries, ['(resolution: 1dppx)'], 'armed at the current dpr');
    dpr = 2; media.change();
    assert.deepStrictEqual(seen, [2], 'first change reported');
    assert.strictEqual(media.queries.at(-1), '(resolution: 2dppx)', 're-armed at the NEW dpr');
    dpr = 3; media.change();
    assert.deepStrictEqual(seen, [2, 3], 'the SECOND change fires too (a one-shot mutant would miss it)');
    assert.strictEqual(media.removed(), 2, 'the old media listener is removed on each re-arm');
  });

  test('no dpr watch when the media seam is omitted (size-only mode)', () => {
    const ro = makeRO();
    createContainerAdapter({ el: rect(10, 10), makeResizeObserver: ro.factory, onSize: () => {} });
    // no throw, observer still wired
    assert.strictEqual(ro.observed.length, 1);
  });
});

describe('container-adapter — dispose', () => {
  test('disconnects the observer and removes the media listener', () => {
    const ro = makeRO(); const media = makeMedia();
    const a = createContainerAdapter({
      el: rect(10, 10), makeResizeObserver: ro.factory, onSize: () => {},
      matchMedia: media.matchMedia, getDpr: () => 1, onDpr: () => {},
    });
    a.dispose();
    assert.strictEqual(ro.disconnected(), 1, 'observer disconnected');
    assert.strictEqual(media.removed(), 1, 'media listener removed');
  });
});
