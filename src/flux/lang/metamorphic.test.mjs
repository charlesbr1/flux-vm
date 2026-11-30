// src/flux/lang/metamorphic.test.mjs — HARNAIS MÉTAMORPHIQUE réutilisable (handoff §3.2).
//
// Les LOIS de self-consistance de la sortie flux, en UNE matrice (lois × programmes × datasets),
// sur les DEUX moteurs interp batch + live. BYTE-EXACTES. Complémentaire de goldens.test.mjs
// (parité à-tolérance vs numpy, mono-dataset) : ici on ne compare à aucune référence externe, on
// verrouille les INVARIANTS ALGÉBRIQUES et STRUCTURELS de flux lui-même —
//   (1) ÉCHELLE ×2 (homogénéité de degré 1, classes équi/inv établies empiriquement) ;
//   (2) CAUSALITÉ (full[0..B) ≡ préfixe : aucun look-ahead) ;
//   (3) interp batch ≡ live (le streaming barre-à-barre ≡ le batch, à l'octet f64) ;
//   (4) SOUS-ENSEMBLE de plots (retirer un plot n'altère pas les colonnes des autres).
// Corpus ÉLARGI aux composites/records/multi-plot (au-delà des indicateurs mono-kernel de goldens).
// Toutes les primitives viennent du testkit partagé tests/flux-lawkit.mjs (fin de la duplication).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkWalk, hostileDatasets, scalePrices, prefixData, tryDagOf,
  runFluxOn, runRawOn, runLiveOn, runWasmOn, colOf, u32,
  assertScaleLaw, assertCausalCols, assertRawColBytes,
  SCALE_EQUI, SCALE_INV,
} from '../../../tests/flux-lawkit.mjs';

// corpus de programmes pour les lois UNIVERSELLES (causalité, interp≡live, sous-ensemble) :
// mono-kernel, composites, records éclatés, multi-sink — toutes causales par construction.
const CORPUS = [
  'plot ema(close, 9)',
  'plot rsi(close, 14)',
  'plot ema(close, 9) + sma(close, 20)',                // composite
  'plot (close - sma(close, 20)) / stdev(close, 20)',   // z-score composite
  'plot macd(close)',                                   // record éclaté 3 champs
  'plot bollinger(close, 20, 2)',                       // record 3 champs
  'plot adx(14)',                                       // record 3 champs
  'plot ema(close, 5)\nplot sma(volume, 10)\nplot rsi(close, 7)', // multi-sink
  'plot highest(high, 10) - lowest(low, 10)',           // déque composite
  'plot atr(14) * 2 + ema(close, 8)',                   // mix
];

// ── (1) ÉCHELLE ×2 byte (interp) — corpus classifié empiriquement × datasets normaux multi-seed ──
const SCALE_DATASETS = [['A', mkWalk(0x5ca1e0, 384)], ['B-holes', mkWalk(0xb0b0, 320, { holes: true })], ['C', mkWalk(0xc3c3, 260)]];
test(`métamorphique — ÉCHELLE ×2 byte (interp) : ${SCALE_EQUI.length} équi + ${SCALE_INV.length} inv × ${SCALE_DATASETS.length} datasets`, () => {
  let total = 0;
  for (const [dn, data] of SCALE_DATASETS) {
    const d2 = scalePrices(data, 2);
    for (const [src, f] of SCALE_EQUI) total += assertScaleLaw(colOf(runFluxOn(src, data), 0, f), colOf(runFluxOn(src, d2), 0, f), true, `${dn} ÉQUI ${src}/${f}`);
    for (const [src, f] of SCALE_INV) total += assertScaleLaw(colOf(runFluxOn(src, data), 0, f), colOf(runFluxOn(src, d2), 0, f), false, `${dn} INV ${src}/${f}`);
  }
  assert.ok(total > 10000, `couverture échelle faible (${total})`);
  console.log(`  échelle ×2 : ${total} points byte`);
});

// ── (2) CAUSALITÉ (interp) : corpus large × 3 datasets hostiles, full[0..B) ≡ préfixe byte ──
test(`métamorphique — CAUSALITÉ (interp) : full[0..B) ≡ préfixe byte sur ${CORPUS.length} programmes × 3 datasets`, () => {
  let checked = 0;
  for (const [dn, data] of hostileDatasets()) {
    const B = Math.min(200, data.close.length - 20);
    const pre = prefixData(data, B);
    for (const src of CORPUS) {
      const full = runFluxOn(src, data), cut = runFluxOn(src, pre);
      for (let s = 0; s < full.length; s++)
        for (let c = 0; c < full[s].columns.length; c++)
          checked += assertCausalCols(full[s].columns[c], cut[s].columns[c], `${dn} ${src} sink${s}col${c}`);
    }
  }
  assert.ok(checked > 5000, `couverture causalité faible (${checked})`);
  console.log(`  causalité : ${checked} points byte`);
});

// ── (3) interp batch ≡ LIVE (f64 brut, byte) : le streaming ≡ le batch, corpus × datasets hostiles ──
test(`métamorphique — interp batch ≡ live (f64 byte) sur ${CORPUS.length} programmes × 3 datasets hostiles`, () => {
  let cols = 0;
  for (const [dn, data] of hostileDatasets()) {
    for (const src of CORPUS) {
      const batch = runRawOn(src, data), live = runLiveOn(src, data);
      assert.equal(live.length, batch.length, `${dn} ${src}: #sinks ${live.length}≠${batch.length}`);
      for (let s = 0; s < batch.length; s++)
        for (let c = 0; c < batch[s].columns.length; c++) { assertRawColBytes(live[s].columns[c], batch[s].columns[c], `${dn} ${src} sink${s}col${c}`); cols++; }
    }
  }
  assert.ok(cols > 40, `couverture interp≡live faible (${cols})`);
  console.log(`  interp≡live : ${cols} colonnes byte-identiques`);
});

// ── (3bis) interp ≡ WASM ≡ live (f64 byte, 3 MOTEURS) : le différentiel cross-moteur sur le corpus
//    élargi + données hostiles. Une divergence = bug moteur (le pare-feu byte le plus fort). ──
test(`métamorphique — interp ≡ wasm ≡ live (f64 byte, 3 moteurs) sur ${CORPUS.length} programmes × 3 datasets hostiles`, () => {
  let cols = 0, wasmSkipped = 0;
  for (const [dn, data] of hostileDatasets()) {
    for (const src of CORPUS) {
      const batch = runRawOn(src, data), live = runLiveOn(src, data), wasm = runWasmOn(src, data);
      assert.equal(live.length, batch.length, `${dn} ${src}: #sinks live`);
      if (wasm === null) { wasmSkipped++; } else assert.equal(wasm.length, batch.length, `${dn} ${src}: #sinks wasm`);
      for (let s = 0; s < batch.length; s++) for (let c = 0; c < batch[s].columns.length; c++) {
        assertRawColBytes(live[s].columns[c], batch[s].columns[c], `${dn} ${src} LIVE≠interp s${s}c${c}`);
        if (wasm !== null) { assertRawColBytes(wasm[s].columns[c], batch[s].columns[c], `${dn} ${src} WASM≠interp s${s}c${c}`); cols++; }
      }
    }
  }
  assert.ok(cols > 40, `couverture wasm faible (${cols})`);
  if (wasmSkipped) console.log(`  (${wasmSkipped} programmes non-compilables wasm, ignorés)`);
  console.log(`  interp≡wasm≡live : ${cols} colonnes byte-identiques sur 3 moteurs`);
});

// ── (3ter) PÉRIODES SINGULIÈRES × 3 moteurs : le warm-up edge {1,2,3} où les bugs se cachent.
//    Rejet infer/lower = LÉGITIME (skip, ex. stdev p<2) ; interp compile mais wasm REJETTE ou
//    diverge byte = DIVERGENCE moteur (finding). ──
const PERIODIC = [
  (p) => `plot sma(close, ${p})`, (p) => `plot ema(close, ${p})`, (p) => `plot wma(close, ${p})`, (p) => `plot smma(close, ${p})`,
  (p) => `plot rsi(close, ${p})`, (p) => `plot stdev(close, ${p})`, (p) => `plot atr(${p})`, (p) => `plot cci(close, ${p})`,
  (p) => `plot highest(high, ${p})`, (p) => `plot lowest(low, ${p})`, (p) => `plot bollinger(close, ${p}, 2)`, (p) => `plot donchian(${p})`,
  (p) => `plot adx(${p})`, (p) => `plot aroon(${p})`, (p) => `plot cmo(close, ${p})`, (p) => `plot roc(close, ${p})`,
];
test('métamorphique — périodes SINGULIÈRES {1,2,3} × 3 moteurs byte (warm-up edge)', () => {
  const data = hostileDatasets()[1][1]; // dataset troué (NaN)
  let checked = 0, skipped = 0;
  for (const tpl of PERIODIC) for (const p of [1, 2, 3]) {
    const src = tpl(p);
    if (tryDagOf(src) === null) { skipped++; continue; } // rejet infer/lower LÉGITIME à cette période
    let batch;
    try { batch = runRawOn(src, data); } catch { skipped++; continue; } // rejet run légitime
    const live = runLiveOn(src, data);
    const wasm = runWasmOn(src, data);
    assert.ok(wasm !== null, `DIVERGENCE moteur : interp compile mais wasm REJETTE [${src}]`);
    for (let s = 0; s < batch.length; s++) for (let c = 0; c < batch[s].columns.length; c++) {
      assertRawColBytes(live[s].columns[c], batch[s].columns[c], `${src} LIVE≠interp`);
      assertRawColBytes(wasm[s].columns[c], batch[s].columns[c], `${src} WASM≠interp`);
      checked++;
    }
  }
  console.log(`  périodes singulières : ${checked} colonnes byte 3-moteurs (${skipped} rejets légitimes skippés)`);
  assert.ok(checked > 30, `couverture faible (${checked})`);
});

// ── (4) SOUS-ENSEMBLE de plots : retirer un plot n'altère pas les colonnes d'un plot existant (byte) ──
test('métamorphique — sous-ensemble de plots : un plot en plus/moins n\'altère pas les autres (byte)', () => {
  const data = mkWalk(0xdce0, 300);
  const PAIRS = [
    ['plot ema(close, 9)', 'plot ema(close, 9)\nplot sma(volume, 14)'],
    ['plot rsi(close, 14)', 'plot rsi(close, 14)\nplot macd(close)'],
    ['plot macd(close)', 'plot macd(close)\nplot atr(14)'],
  ];
  let checked = 0;
  for (const [solo, more] of PAIRS) {
    const a = runFluxOn(solo, data), b = runFluxOn(more, data);
    for (let c = 0; c < a[0].columns.length; c++) {
      const ba = u32(a[0].columns[c]), bb = u32(b[0].columns[c]);
      assert.equal(ba.length, bb.length, `${solo}: longueur`);
      for (let i = 0; i < ba.length; i++) { assert.equal(bb[i], ba[i], `${solo} vs +plot [${i}] col ${c}`); checked++; }
    }
  }
  assert.ok(checked > 500, `couverture sous-ensemble faible (${checked})`);
  console.log(`  sous-ensemble : ${checked} points byte (colonnes existantes inaltérées)`);
});

// ── (5) MORSURE : chaque loi byte MORD (mutant POSÉ → détecté ; jamais un oracle vacué) ──
test('métamorphique — MORSURE : échelle, causalité, interp≡live détectent un mutant', () => {
  const data = mkWalk(0xb17e, 256), d2 = scalePrices(data, 2);
  // échelle : un bit flippé de out(2x) ⇒ throw
  const c1 = colOf(runFluxOn('plot ema(close, 14)', data), 0, null);
  const c2 = Float32Array.from(colOf(runFluxOn('plot ema(close, 14)', d2), 0, null)); // copie
  assert.doesNotThrow(() => assertScaleLaw(c1, c2, true, 'témoin'), 'échelle passe avant mutation');
  c2[c2.length - 1] = Math.fround(c2[c2.length - 1] * 1.0001);
  assert.throws(() => assertScaleLaw(c1, c2, true, 'mutant'), /loi ×2/, 'échelle mord');
  // causalité : un préfixe corrompu ⇒ throw
  const full = colOf(runFluxOn('plot sma(close, 14)', data), 0, null);
  const cut = Float32Array.from(colOf(runFluxOn('plot sma(close, 14)', prefixData(data, 150)), 0, null)); // copie
  assert.doesNotThrow(() => assertCausalCols(full, cut, 'témoin'), 'causalité passe avant mutation');
  cut[140] = Math.fround(cut[140] + 1);
  assert.throws(() => assertCausalCols(full, cut, 'mutant'), /LOOK-AHEAD/, 'causalité mord');
  // interp≡live : une colonne live corrompue ⇒ throw
  const batch = runRawOn('plot ema(close, 9)', data);
  const liveMut = runLiveOn('plot ema(close, 9)', data).map((s) => ({ columns: s.columns.map((c) => Float64Array.from(c)) })); // copie
  assert.doesNotThrow(() => assertRawColBytes(liveMut[0].columns[0], batch[0].columns[0], 'témoin'), 'interp≡live passe avant mutation');
  liveMut[0].columns[0][100] += 1e-9;
  assert.throws(() => assertRawColBytes(liveMut[0].columns[0], batch[0].columns[0], 'mutant'), 'interp≡live mord');
  console.log('  morsure : échelle · causalité · interp≡live — tous mordent');
});
