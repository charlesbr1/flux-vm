// src/layout/frost-policy.test.mjs — P4-depth S1 gate for the §5.5 conditional-frost policy.
// Write-time matrix: intersection (disjoint/touching/ε-overlap/containment/multi-list/
// degenerate/non-finite/precision) · metamorphic properties on a seeded corpus (determinism,
// order/list symmetry, union, add/remove monotonicity, translation/scale invariance, an
// INDEPENDENT area-based oracle) · the CSS class goldens (string hash-pin + structural §5.5
// asserts + the house -webkit- pairing rule) · blue-noise provenance (the shipped PNG decodes
// pixel-exact against an in-test rerun of the seeded void-and-cluster generator — deflate
// bytes are never compared, zlib output is not version-stable; inflate of a valid stream is).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import {
  frostModeFor, frostClassFor,
  FROST_CSS, FROST_NOISE_PNG_URI, FROST_BACKDROP_CLASS, FROST_BAKED_CLASS,
} from './frost-policy.ts';

const R = (x, y, w, h) => ({ x, y, w, h });

// ── intersection matrix (data-driven; F is the reference frame unless a case brings its own) ──

const F = R(100, 100, 200, 150);   // x ∈ [100, 300], y ∈ [100, 250]

const MATRIX = [
  // disjoint
  ['empty lists', F, [], [], 'backdrop'],
  ['live far left', F, [R(-500, 100, 200, 150)], [], 'backdrop'],
  ['live far right', F, [R(900, 100, 200, 150)], [], 'backdrop'],
  ['live far above', F, [], [R(100, -900, 200, 150)], 'backdrop'],
  ['live far below', F, [], [R(100, 900, 200, 150)], 'backdrop'],
  ['live far diagonal', F, [R(900, 900, 50, 50)], [R(-900, -900, 50, 50)], 'backdrop'],
  // touching edges/corners share ZERO pixels ⇒ still a provably static backdrop
  ['touch: live ends exactly at frame left', F, [R(0, 100, 100, 150)], [], 'backdrop'],
  ['touch: live starts exactly at frame right', F, [R(300, 100, 100, 150)], [], 'backdrop'],
  ['touch: live ends exactly at frame top', F, [], [R(100, 0, 200, 100)], 'backdrop'],
  ['touch: live starts exactly at frame bottom', F, [], [R(100, 250, 200, 100)], 'backdrop'],
  ['touch: corner point only (NW)', F, [R(0, 0, 100, 100)], [], 'backdrop'],
  ['touch: corner point only (SE)', F, [R(300, 250, 40, 40)], [], 'backdrop'],
  ['touch at fractional coords', R(0.5, 0.5, 9.25, 4), [R(9.75, 0.5, 3, 4)], [], 'backdrop'],
  // ε-overlap: any strictly positive shared area ⇒ baked
  ['ε-overlap from the left', F, [R(0, 100, 100.001, 150)], [], 'baked'],
  ['ε-overlap from the top', F, [], [R(100, 0, 200, 100.001)], 'baked'],
  ['1px sliver on the right', F, [R(299, 100, 100, 150)], [], 'baked'],
  ['1px sliver on the bottom', F, [], [R(100, 249, 200, 100)], 'baked'],
  ['sub-px overlap 1e-9', F, [R(300 - 1e-9, 100, 50, 50)], [], 'baked'],
  ['cross: live spans horizontally through the frame', F, [R(-500, 150, 2000, 10)], [], 'baked'],
  ['cross: live spans vertically through the frame', F, [], [R(150, -500, 10, 2000)], 'baked'],
  // containment
  ['frame strictly inside live', F, [R(0, 0, 1000, 1000)], [], 'baked'],
  ['live strictly inside frame', F, [], [R(150, 150, 20, 20)], 'baked'],
  ['identical rects', F, [R(100, 100, 200, 150)], [], 'baked'],
  ['live inside frame, flush to one inner edge', F, [R(100, 150, 20, 20)], [], 'baked'],
  // multi-cell / both lists
  ['3 cells, only the last overlaps', F, [R(0, 0, 50, 50), R(400, 0, 50, 50), R(200, 200, 50, 50)], [], 'baked'],
  ['3 cells + 2 canvases, none overlap', F, [R(0, 0, 50, 50), R(400, 0, 50, 50), R(700, 0, 50, 50)], [R(0, 400, 50, 50), R(400, 400, 50, 50)], 'backdrop'],
  ['overlap only via liveCanvasRects', F, [R(0, 0, 50, 50)], [R(250, 200, 100, 100)], 'baked'],
  ['overlap only via chartCellRects', F, [R(250, 200, 100, 100)], [R(0, 0, 50, 50)], 'baked'],
  ['both lists overlap', F, [R(150, 150, 10, 10)], [R(200, 200, 10, 10)], 'baked'],
  // degenerate live rects have no pixels — skipped, they never bake…
  ['zero-width live line crossing the frame', F, [R(150, 0, 0, 1000)], [], 'backdrop'],
  ['zero-height live line inside the frame', F, [], [R(120, 180, 100, 0)], 'backdrop'],
  ['negative-width live "over" the frame', F, [R(150, 150, -50, 50)], [], 'backdrop'],
  // …and never MASK a real overlap elsewhere in the same list
  ['degenerate + real overlap behind it', F, [R(150, 0, 0, 1000), R(150, 150, 10, 10)], [], 'baked'],
  // degenerate frame: paints zero pixels — backdrop-filter of nothing is free
  ['zero-width frame over a live canvas', R(150, 150, 0, 100), [R(0, 0, 1000, 1000)], [], 'backdrop'],
  ['zero-height frame over a live canvas', R(150, 150, 100, 0), [R(0, 0, 1000, 1000)], [], 'backdrop'],
  ['negative-width frame over a live canvas', R(150, 150, -10, 100), [R(0, 0, 1000, 1000)], [], 'backdrop'],
  // non-finite ⇒ conservative 'baked', ALWAYS (see the module header for why)
  ['NaN frame.x, empty lists', R(NaN, 100, 200, 150), [], [], 'baked'],
  ['NaN frame.w beats the degenerate-frame rule', R(100, 100, NaN, 150), [], [], 'baked'],
  ['NaN frame.h beats the degenerate-frame rule', R(100, 100, 200, NaN), [], [], 'baked'],
  ['Infinity frame.w', R(100, 100, Infinity, 150), [], [], 'baked'],
  ['-Infinity frame.y', R(100, -Infinity, 200, 150), [], [], 'baked'],
  ['NaN in a chart cell', F, [R(NaN, 0, 50, 50)], [], 'baked'],
  ['NaN live height under the frame', F, [R(150, 150, 10, NaN)], [], 'baked'],
  ['Infinity live width', F, [], [R(0, 0, Infinity, 50)], 'baked'],
  ['-Infinity live y', F, [], [R(0, -Infinity, 50, 50)], 'baked'],
  ['non-finite live rect with zero overlap elsewhere', F, [R(0, 0, 10, 10)], [R(900, 900, NaN, 10)], 'baked'],
  // precision at large magnitudes: 1e15 is ULP-exact for these integers (the representability
  // bound is 2^53 ≈ 9e15 — the module comment carries it; no viewport lives there)
  ['1e15 coords, exact adjacency', R(1e15, 1e15, 1024, 1024), [R(1e15 + 1024, 1e15, 512, 512)], [], 'backdrop'],
  ['1e15 coords, overlap by 1', R(1e15, 1e15, 1024, 1024), [R(1e15 + 1023, 1e15, 512, 512)], [], 'baked'],
];

describe('frostModeFor — intersection matrix', () => {
  for (const [name, frame, cells, canvases, want] of MATRIX) {
    test(name, () => {
      assert.equal(frostModeFor(frame, cells, canvases), want);
    });
  }
});

// ── metamorphic properties on a seeded corpus ─────────────────────────────────────────────────

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Finite random rect; ~1 in 8 degenerate (w or h = 0) to keep the skip rule in the corpus. */
const genRect = (rnd) => {
  const deg = rnd() < 0.125;
  return R(
    Math.round((rnd() * 1000 - 500) * 4) / 4,
    Math.round((rnd() * 1000 - 500) * 4) / 4,
    deg && rnd() < 0.5 ? 0 : Math.round(rnd() * 400 * 4) / 4,
    deg && rnd() >= 0.5 ? 0 : Math.round(rnd() * 300 * 4) / 4,
  );
};
const genList = (rnd) => Array.from({ length: Math.floor(rnd() * 7) }, () => genRect(rnd));
const shuffled = (rnd, list) => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

/** INDEPENDENT oracle — interval arithmetic on the intersection AREA (a genuinely different
 *  formulation from the module's strict-inequality test): baked ⇔ some positive-area live rect
 *  shares positive area with a positive-area frame. Finite inputs only (the corpus is). */
const areaOracle = (frame, cells, canvases) => {
  if (!(frame.w > 0) || !(frame.h > 0)) return 'backdrop';
  for (const r of [...cells, ...canvases]) {
    const iw = Math.min(frame.x + frame.w, r.x + r.w) - Math.max(frame.x, r.x);
    const ih = Math.min(frame.y + frame.h, r.y + r.h) - Math.max(frame.y, r.y);
    if (r.w > 0 && r.h > 0 && iw > 0 && ih > 0 && iw * ih > 0) return 'baked';
  }
  return 'backdrop';
};

describe('frostModeFor — metamorphic properties (seeded corpus)', () => {
  test('determinism · order · list symmetry · union · oracle agreement (300 configs)', () => {
    const rnd = mulberry32(0xf4051);
    for (let c = 0; c < 300; c++) {
      const frame = genRect(rnd);
      const cells = genList(rnd);
      const canvases = genList(rnd);
      const mode = frostModeFor(frame, cells, canvases);
      // determinism: the same inputs twice
      assert.equal(frostModeFor(frame, cells, canvases), mode, `determinism @${c}`);
      // list order cannot matter
      assert.equal(frostModeFor(frame, shuffled(rnd, cells), shuffled(rnd, canvases)), mode, `order @${c}`);
      // the two lists mean the same thing — swapping them cannot matter
      assert.equal(frostModeFor(frame, canvases, cells), mode, `list symmetry @${c}`);
      // union: the split is a plumbing detail, not a semantic one
      assert.equal(frostModeFor(frame, [...cells, ...canvases], []), mode, `union L @${c}`);
      assert.equal(frostModeFor(frame, [], [...cells, ...canvases]), mode, `union R @${c}`);
      // the independent area formulation agrees on the whole finite corpus
      assert.equal(areaOracle(frame, cells, canvases), mode, `area oracle @${c}`);
    }
  });

  test('monotonicity: adding a rect never restores backdrop; removing never bakes (200 configs)', () => {
    const rnd = mulberry32(0xf4052);
    for (let c = 0; c < 200; c++) {
      const frame = genRect(rnd);
      const cells = genList(rnd);
      const canvases = genList(rnd);
      const mode = frostModeFor(frame, cells, canvases);
      const extra = genRect(rnd);
      const added = frostModeFor(frame, [...cells, extra], canvases);
      if (mode === 'baked') assert.equal(added, 'baked', `add keeps baked @${c}`);
      if (mode === 'backdrop') {
        // removing ANY rect from a backdrop config keeps backdrop
        for (let i = 0; i < cells.length; i++) {
          const less = cells.filter((_, j) => j !== i);
          assert.equal(frostModeFor(frame, less, canvases), 'backdrop', `remove cell ${i} @${c}`);
        }
        for (let i = 0; i < canvases.length; i++) {
          const less = canvases.filter((_, j) => j !== i);
          assert.equal(frostModeFor(frame, cells, less), 'backdrop', `remove canvas ${i} @${c}`);
        }
      }
    }
  });

  test('translation and scale invariance (200 configs)', () => {
    const rnd = mulberry32(0xf4053);
    const translate = (r, dx, dy) => R(r.x + dx, r.y + dy, r.w, r.h);
    const scale = (r, s) => R(r.x * s, r.y * s, r.w * s, r.h * s);
    for (let c = 0; c < 200; c++) {
      const frame = genRect(rnd);
      const cells = genList(rnd);
      const canvases = genList(rnd);
      const mode = frostModeFor(frame, cells, canvases);
      const dx = Math.round((rnd() * 2000 - 1000) * 4) / 4;
      const dy = Math.round((rnd() * 2000 - 1000) * 4) / 4;
      assert.equal(
        frostModeFor(translate(frame, dx, dy), cells.map((r) => translate(r, dx, dy)), canvases.map((r) => translate(r, dx, dy))),
        mode, `translation @${c}`,
      );
      for (const s of [0.5, 4]) {
        assert.equal(
          frostModeFor(scale(frame, s), cells.map((r) => scale(r, s)), canvases.map((r) => scale(r, s))),
          mode, `scale ×${s} @${c}`,
        );
      }
    }
  });
});

// ── CSS goldens (the §1 string-pinned baked class + structural §5.5 asserts) ──────────────────

// house convention (tests/editor-webkit-backdrop-prefix.test.mjs): count of standard
// declarations of `prop` must equal the count of -webkit- ones
const stdCount = (css, prop) => (css.match(new RegExp(`(^|[^-])${prop}\\s*:`, 'gm')) || []).length;
const prefCount = (css, prop) => (css.match(new RegExp(`-webkit-${prop}\\s*:`, 'g')) || []).length;

describe('frost CSS goldens', () => {
  test('FROST_CSS is hash-pinned (the string golden)', () => {
    assert.equal(createHash('sha256').update(FROST_CSS, 'utf8').digest('hex'), '3ac3d3be5f6ec58b5af8e29c656fe3560b8a9d033f57441eed474a15df0986a7');
  });

  test('class mapping is total and the names are distinct', () => {
    assert.equal(frostClassFor('backdrop'), FROST_BACKDROP_CLASS);
    assert.equal(frostClassFor('baked'), FROST_BAKED_CLASS);
    assert.notEqual(FROST_BACKDROP_CLASS, FROST_BAKED_CLASS);
    assert.ok(FROST_CSS.includes(`.${FROST_BACKDROP_CLASS} {`));
    assert.ok(FROST_CSS.includes(`.${FROST_BAKED_CLASS} {`));
  });

  test('structure: the two mode blocks sample differently and share the skeleton', () => {
    const bakedAt = FROST_CSS.indexOf(`.${FROST_BAKED_CLASS} {`);
    assert.ok(bakedAt > 0);
    const backdropBlock = FROST_CSS.slice(0, bakedAt);
    const bakedBlock = FROST_CSS.slice(bakedAt);
    // backdrop mode: real sampling, house-paired prefix, NO noise (blur has no banding to kill)
    assert.ok(backdropBlock.includes('backdrop-filter: blur(16px) saturate(1.1)'));
    assert.equal(stdCount(backdropBlock, 'backdrop-filter'), 1);
    assert.equal(prefCount(backdropBlock, 'backdrop-filter'), 1);
    assert.ok(!backdropBlock.includes(FROST_NOISE_PNG_URI));
    // baked mode: SELF-CONTAINED — the §5.5 point is NO backdrop sampling at all
    assert.equal(stdCount(bakedBlock, 'backdrop-filter'), 0);
    assert.equal(prefCount(bakedBlock, 'backdrop-filter'), 0);
    // …and the §1 pinned recipe: 78% panel mix + the blue-noise layer over it
    assert.ok(bakedBlock.includes('color-mix(in srgb, var(--lm-panel-bg, #0b0f14) 78%, transparent)'));
    assert.ok(bakedBlock.includes(`url(${FROST_NOISE_PNG_URI}) repeat`));
    // shared skeleton: the SAME 1px inner hairline in both blocks (a mode swap must not jump)
    const hairline = 'box-shadow: inset 0 0 0 1px var(--lm-frost-line, rgba(237, 237, 242, 0.07));';
    assert.ok(backdropBlock.includes(hairline));
    assert.ok(bakedBlock.includes(hairline));
  });
});

// ── blue-noise provenance (regenerate the ranks; pixel-compare the DECODED planes) ────────────

// The generator constants — the shipped PNG's full provenance. A change to ANY of these (or to
// the algorithm below) must fail the pixel compare, and did at write time (negative control).
const NOISE_SIZE = 64;
const NOISE_SIGMA = 1.5;   // Ulichney's recommendation; measured best prototype spacing (minNN 2.0)
const NOISE_SEED = 1;
const NOISE_ALPHA = 8;     // ≈3.1% — the §5.5 « 3 % » dither amplitude

/** rank[i] ∈ [0, n) — void-and-cluster (Ulichney 1993) on the N×N torus, seeded. The EXACT
 *  algorithm that produced the shipped constant (kept here as the provenance oracle). The
 *  kernel is INTEGER (round(gaussian · 2^20)): every energy is then an exact ~32-bit sum —
 *  splat ± cancels exactly, argmax gaps are whole units, ties break by lowest index — and the
 *  only engine-defined op (Math.exp) sits ~2^29 × its ULP from any rounding boundary, so this
 *  oracle is bit-reproducible across engines (a raw-float kernel put 4428 argExtreme decisions
 *  within 1 ULP of flipping — seal pass 3). */
function blueNoiseRanks(N = NOISE_SIZE, sigma = NOISE_SIGMA, seed = NOISE_SEED) {
  const n = N * N;
  const k = new Float64Array(n);   // wrapped INTEGER gaussian kernel table k[dy*N+dx]
  for (let dy = 0; dy < N; dy++) {
    for (let dx = 0; dx < N; dx++) {
      const wx = Math.min(dx, N - dx);
      const wy = Math.min(dy, N - dy);
      k[dy * N + dx] = Math.round(Math.exp(-(wx * wx + wy * wy) / (2 * sigma * sigma)) * 2 ** 20);
    }
  }
  const splat = (energy, i, sign) => {
    const x = i % N, y = (i / N) | 0;
    for (let yy = 0; yy < N; yy++) {
      const dy = (yy - y + N) % N;
      const row = dy * N;
      const erow = yy * N;
      for (let xx = 0; xx < N; xx++) energy[erow + xx] += sign * k[row + ((xx - x + N) % N)];
    }
  };
  // among pixels where binary===want, max energy (findMax) or min energy; ties → lowest index
  const argExtreme = (energy, binary, want, findMax) => {
    let bi = -1, be = findMax ? -Infinity : Infinity;
    for (let i = 0; i < n; i++) {
      if (binary[i] !== want) continue;
      const e = energy[i];
      if (findMax ? e > be : e < be) { be = e; bi = i; }
    }
    return bi;
  };

  const binary = new Uint8Array(n);
  const energy = new Float64Array(n);
  const rnd = mulberry32(seed);
  const ones = Math.floor(n / 10);
  let placed = 0;
  while (placed < ones) {
    const i = Math.floor(rnd() * n) % n;
    if (!binary[i]) { binary[i] = 1; splat(energy, i, +1); placed++; }
  }
  for (;;) {   // relax: move tightest cluster → largest void until stable
    const c = argExtreme(energy, binary, 1, true);
    binary[c] = 0; splat(energy, c, -1);
    const v = argExtreme(energy, binary, 0, false);
    binary[v] = 1; splat(energy, v, +1);
    if (v === c) break;
  }

  const rank = new Int32Array(n).fill(-1);
  {   // phase 1: rank the prototype points (remove tightest cluster, rank high→low)
    const b = binary.slice();
    const e = energy.slice();
    for (let r = ones - 1; r >= 0; r--) {
      const i = argExtreme(e, b, 1, true);
      b[i] = 0; splat(e, i, -1);
      rank[i] = r;
    }
  }
  {   // phase 2: fill largest voids up to half…
    const b = binary.slice();
    const e = energy.slice();
    const half = n >> 1;
    for (let r = ones; r < half; r++) {
      const i = argExtreme(e, b, 0, false);
      b[i] = 1; splat(e, i, +1);
      rank[i] = r;
    }
    // …phase 3: past half, the tightest cluster of REMAINING zeros fills first
    const ez = new Float64Array(n);
    for (let i = 0; i < n; i++) if (!b[i]) splat(ez, i, +1);
    for (let r = half; r < n; r++) {
      const i = argExtreme(ez, b, 0, true);
      b[i] = 1; splat(ez, i, -1);
      rank[i] = r;
    }
  }
  return rank;
}

/** Minimal PNG reader for the ONE shape we ship: parse chunks, inflate IDAT, defilter (all
 *  rows filter 0 by construction — asserted). Returns { ihdr, gray, alpha } planes. */
function decodeNoisePng(uri) {
  const prefix = 'data:image/png;base64,';
  assert.ok(uri.startsWith(prefix), 'data URI prefix');
  const png = Buffer.from(uri.slice(prefix.length), 'base64');
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'PNG signature');
  let off = 8;
  let ihdr = null;
  let idat = Buffer.alloc(0);
  let sawEnd = false;
  while (off < png.length) {
    const len = png.readUInt32BE(off);
    const type = png.toString('ascii', off + 4, off + 8);
    const data = png.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      ihdr = {
        w: data.readUInt32BE(0), h: data.readUInt32BE(4),
        depth: data[8], colorType: data[9], compression: data[10], filter: data[11], interlace: data[12],
      };
    } else if (type === 'IDAT') idat = Buffer.concat([idat, data]);
    else if (type === 'IEND') sawEnd = true;
    off += 12 + len;
  }
  assert.ok(ihdr && sawEnd, 'IHDR + IEND present');
  const raw = inflateSync(idat);
  const N = ihdr.w;
  assert.equal(raw.length, N * (1 + 2 * N), 'raw scanline length (GA8, filter byte per row)');
  const gray = new Uint8Array(N * N);
  const alpha = new Uint8Array(N * N);
  for (let y = 0; y < N; y++) {
    assert.equal(raw[y * (1 + 2 * N)], 0, `row ${y} filter is None`);
    for (let x = 0; x < N; x++) {
      gray[y * N + x] = raw[y * (1 + 2 * N) + 1 + 2 * x];
      alpha[y * N + x] = raw[y * (1 + 2 * N) + 2 + 2 * x];
    }
  }
  return { ihdr, gray, alpha };
}

describe('blue-noise provenance', () => {
  const { ihdr, gray, alpha } = decodeNoisePng(FROST_NOISE_PNG_URI);

  test('container: 64×64 GA8, non-interlaced', () => {
    assert.deepEqual(ihdr, { w: 64, h: 64, depth: 8, colorType: 4, compression: 0, filter: 0, interlace: 0 });
  });

  test('alpha plane is the constant §5.5 3% (8/255) everywhere', () => {
    assert.ok(alpha.every((a) => a === NOISE_ALPHA));
  });

  test('gray plane is EXACTLY the seeded void-and-cluster ranks (pixel-exact regeneration)', () => {
    const ranks = blueNoiseRanks();
    const n = NOISE_SIZE * NOISE_SIZE;
    // reference-impl sanity first: the ranks are a permutation of [0, n)
    const seen = new Uint8Array(n);
    for (const r of ranks) {
      assert.ok(r >= 0 && r < n && !seen[r], 'ranks form a permutation');
      seen[r] = 1;
    }
    const expected = new Uint8Array(n);
    for (let i = 0; i < n; i++) expected[i] = Math.round((ranks[i] * 255) / (n - 1));
    assert.deepEqual(gray, expected);
  });

  test('dither quality: full range, flat mean, blue-noise spacing of the low ranks', () => {
    const n = NOISE_SIZE * NOISE_SIZE;
    let min = 255, max = 0, sum = 0;
    for (const g of gray) { min = Math.min(min, g); max = Math.max(max, g); sum += g; }
    assert.equal(min, 0);
    assert.equal(max, 255);
    assert.ok(Math.abs(sum / n - 127.5) < 1.5, `mean ${sum / n} ≈ 127.5`);
    // the darkest 10% (the relaxed prototype) must keep blue-noise spacing on the TORUS —
    // this pins the σ/seed quality choice (a regression to a clumped pattern fails here)
    const pts = [];
    const cut = Math.round(255 / 10);
    for (let i = 0; i < n; i++) if (gray[i] <= cut) pts.push([i % NOISE_SIZE, (i / NOISE_SIZE) | 0]);
    let minNN = Infinity;
    for (let a = 0; a < pts.length; a++) {
      for (let b = a + 1; b < pts.length; b++) {
        const dx = Math.min(Math.abs(pts[a][0] - pts[b][0]), NOISE_SIZE - Math.abs(pts[a][0] - pts[b][0]));
        const dy = Math.min(Math.abs(pts[a][1] - pts[b][1]), NOISE_SIZE - Math.abs(pts[a][1] - pts[b][1]));
        minNN = Math.min(minNN, Math.hypot(dx, dy));
      }
    }
    assert.ok(pts.length > 300, `low-rank point count ${pts.length}`);
    assert.ok(minNN >= 2, `toroidal min nearest-neighbour ${minNN} ≥ 2`);
  });
});
