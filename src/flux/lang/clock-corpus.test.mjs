// src/flux/lang/clock-corpus.test.mjs — D1 : corpus de gate MULTI-RÉGIME (@clock fine + grosse
// dans un MÊME script). La gate I7 doit faire CYCLER chaque clock ≥ (période+2) fois — le pas
// UNIQUE min(step)/8 explosait CAP_MAX dès 5m+1w (rejet honnête mais falaise) ; le corpus est
// désormais une CONCATÉNATION de segments, chacun le corpus hostile COMPLET à SON pas.
//
// Pyramide de preuve :
//   §1 planGateSegments (PURE) : matrice fusion/ordre/ancre/alignement/demandes — mutants de
//      frontière (ratio 8 exact), placement chart-domaine, raw dans SON régime, repli forgé
//   §2 RÉGRESSION byte : sans @, mono-clock, bi-clock FUSIONNÉ ⇒ mêmes octets de corpus
//      qu'avant D1 (sha256 épinglés, capturés sur le code PRÉ-D1) + capacité inchangée
//   §3 buildGateCorpusSegments : concaténation = builder TEL QUEL par segment (OHLCV au BIT
//      près, payloads NaN bruts compris), times strictement monotones, raccord aligné
//      4 barres avant une frontière de la clock la plus grosse
//   §4 NON-VACUITÉ générique (le cœur) : matrice de programmes multi-clocks — gate OK,
//      ≥ p+2 commits par clock sur le corpus segmenté (colonnes clkgate de l'oracle interp),
//      sinks FINIS, commit de la grosse DANS le régime fin ; pack (sweep) + merged + T2
//   §5 MUTANTS : l'ancienne formule mono-régime sur 5m+1w p=200 ⇒ > CAP_MAX (rejet) ; un
//      mono-régime fin QUI TIENT dans le cap ⇒ VACUEUX (arithmétique + empirique) ; messages
//      d'erreur épinglés (capacité historique + message FAÇONNÉ nommant clocks/périodes)
//   §6 PERF : 5m+1w p=200 compile+gate < 3 s (mesuré)
// Run : node --test --experimental-strip-types src/flux/lang/clock-corpus.test.mjs

import { test } from 'node:test';
import { perfTest } from '../../../tests/perf-guard.mjs';   // lint:timing: wall-clock asserts run only under RUN_PERF=1 (quiet, serialised — never a parallel-gate false fail)
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, clockStepSec, clockBucketStart } from './dag.ts';
import { runDag } from './interp.ts';
import {
  compileDagWasm, compileDagWasmPack, compileMergedDagWasm, emitDagWasm,
  buildGateCorpus, buildMixedSeedCorpus, buildGateCorpusSegments, buildMixedSeedCorpusSegments,
  planGateSegments, gateCorpusLength,
} from './wasm.ts';

// ── harnais ─────────────────────────────────────────────────────────────────

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse propre attendu : ${src}`);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  const errs = inf.diagnostics.filter((d) => d.severity === 'error');
  assert.deepEqual(errs, [], `infer propre attendu : ${src}`);
  const res = lowerToDag(prog, inf);
  assert.deepEqual(res.unsupported, [], `lowering couvert attendu : ${src}`);
  return res.dag;
}

const CAP_MAX = 2_000_000; // pin du budget d'adressage i32 (wasm.ts) — épinglé aussi par message §5
const MIN = 60, HOUR = 3600, DAY = 86400, WEEK = 604800;
const pasOf = (s) => Math.max(1, Math.floor(s / 8));

const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
function assertColsEq(a, b, what) {
  assert.equal(a.length, b.length, `${what} : longueurs`);
  const ua = u64(a), ub = u64(b);
  for (let i = 0; i < ua.length; i++) {
    assert.equal(ua[i], ub[i], `${what} : octets divergents à la barre ${i} (${a[i]} vs ${b[i]})`);
  }
}
const FIELDS = ['time', 'open', 'high', 'low', 'close', 'volume'];
const shaCorpus = (d) => {
  const h = createHash('sha256');
  for (const k of FIELDS) h.update(Buffer.from(d[k].buffer, d[k].byteOffset, d[k].byteLength));
  return h.digest('hex').slice(0, 16);
};

/** le corpus de gate RÉSOLU d'un dag (le même objet que la gate construit). */
function gateCorpusOfDag(dag) {
  const e = emitDagWasm(dag);
  assert.ok(!('error' in e), `emit ok : ${'error' in e ? e.error : ''}`);
  const segs = e.resolved.clkSegments;
  return {
    emitted: e,
    segs,
    corpus: segs ? buildGateCorpusSegments(segs) : buildGateCorpus(e.resolved.maxLen),
    mixed: segs ? buildMixedSeedCorpusSegments(segs) : buildMixedSeedCorpus(e.resolved.maxLen),
  };
}

/** commits (gate==1) par clock du dag sur `data`, via les colonnes clkgate de l'oracle. */
function commitsPerClock(dag, data) {
  const o = runDag(dag, data);
  assert.ok(o.ok, `oracle ok : ${o.ok ? '' : o.error}`);
  const out = [];
  for (const nd of dag.nodes) {
    if (nd.o.op !== 'clkgate') continue;
    const bs = dag.nodes[nd.deps[0]];
    assert.equal(bs.o.op, 'bstart', 'clkgate dépend d’un bstart');
    const col = o.columns[nd.id];
    let commits = 0;
    for (let i = 0; i < col.length; i++) if (col[i] === 1) commits++;
    out.push({ step: bs.o.step, commits, col });
  }
  return { oracle: o, clocks: out };
}

// ── §1 planGateSegments : la matrice de la fonction PURE ────────────────────

test('D1 §1 — sans clock / clocks invalides ⇒ null (corpus historique)', () => {
  assert.equal(planGateSegments([], [], 14), null);
  assert.equal(planGateSegments([{ step: NaN, mon: false }, { step: 0, mon: false }, { step: -60, mon: false }, { step: Infinity, mon: false }], [], 14), null);
});

test('D1 §1b — mono-clock : UN segment, ancre = max(1, floor(step/8)), maxLen = formule historique', () => {
  // matrice : (step, demandes) → maxLen attendu = max(2, chart, units×ceil(step/pas), raw)
  const cases = [
    { step: HOUR, demands: [{ step: HOUR, units: 3 }], chart: 2, want: 3 * Math.ceil(HOUR / 450) }, // 3×8 = 24
    { step: DAY, demands: [{ step: DAY, units: 7, raw: 5 }], chart: 2, want: 7 * Math.ceil(DAY / 10800) }, // ema p=5 : 56
    { step: WEEK, demands: [{ step: WEEK, units: 202, raw: 200 }], chart: 2, want: 202 * Math.ceil(WEEK / 75600) }, // 1616
    { step: 5 * MIN, demands: [{ step: 5 * MIN, units: 3 }], chart: 500, want: 500 }, // chart-domaine domine
    { step: 5 * MIN, demands: [], chart: 2, want: 2 }, // clock sans demande (forgé) : plancher
  ];
  for (const c of cases) {
    const segs = planGateSegments([{ step: c.step, mon: false }], c.demands, c.chart);
    assert.equal(segs.length, 1, `mono-régime (step ${c.step})`);
    assert.equal(segs[0].barStepSec, pasOf(c.step), 'ancre = pas historique');
    assert.equal(segs[0].maxLen, c.want, `maxLen historique (step ${c.step})`);
    assert.equal(segs[0].alignStep, undefined, 'pas d’alignement sur le segment de tête');
  }
});

test('D1 §1c — FUSION des régimes à ratio < 8 (ancre = le plus FIN) ; scission à ratio ≥ 8', () => {
  const mk = (...steps) => steps.map((s) => ({ step: s, mon: s % DAY === 0 && s > DAY }));
  const anchors = (segs) => segs.map((s) => s.barStepSec);
  // fusionnés : 5m+15m (37 vs 112 : ×3.02) ; 1d+1w (10800 vs 75600 : ×7)
  assert.deepEqual(anchors(planGateSegments(mk(5 * MIN, 15 * MIN), [], 2)), [37]);
  assert.deepEqual(anchors(planGateSegments(mk(DAY, WEEK), [], 2)), [10800]);
  // scindés : 5m+1h (37 vs 450 : ×12.16) ; 5m+1w ; 1h+1w (450 vs 75600 : ×168)
  assert.deepEqual(anchors(planGateSegments(mk(5 * MIN, HOUR), [], 2)), [450, 37], 'GROSSIER d’abord');
  assert.deepEqual(anchors(planGateSegments(mk(5 * MIN, WEEK), [], 2)), [75600, 37]);
  assert.deepEqual(anchors(planGateSegments(mk(HOUR, WEEK), [], 2)), [75600, 450]);
  // chaîne : 5m+20m+1h — 20m (150) fusionne avec 5m (37, ×4.05) ; 1h (450) scinde (×12.16 vs l’ANCRE 37)
  assert.deepEqual(anchors(planGateSegments(mk(5 * MIN, 20 * MIN, HOUR), [], 2)), [450, 37]);
  // 3 régimes : 5m+4h+1w (37, 1800, 75600 — ratios 48.6 et 42)
  assert.deepEqual(anchors(planGateSegments(mk(5 * MIN, 4 * HOUR, WEEK), [], 2)), [75600, 1800, 37]);
  // MUTANT de frontière : ratio EXACTEMENT 8 ⇒ scission (`< 8` STRICT) ; 7.97 ⇒ fusion
  assert.equal(planGateSegments(mk(296, 296 * 64), [], 2).length, 2, 'pas 37 vs 296 = ×8.0 : scindés');
  assert.equal(planGateSegments(mk(296, 2360), [], 2).length, 1, 'pas 37 vs 295 = ×7.97 : fusionnés');
  // dédoublonnage (step, mon) : deux clocks identiques = une
  assert.equal(planGateSegments(mk(HOUR, HOUR), [], 2).length, 1);
});

test('D1 §1d — chaque régime porte SES demandes ; le plus FIN porte le chart-domaine ; raw dans SON régime', () => {
  const clocks = [{ step: 5 * MIN, mon: false }, { step: WEEK, mon: true }];
  const demands = [
    { step: WEEK, units: 202, raw: 200 },   // ema(close,200)@"1w"
    { step: WEEK, units: 3 },               // clkagg 1w
    { step: 5 * MIN, units: 52, raw: 50 },  // sma(close,50)@"5m"
    { step: 5 * MIN, units: 3 },            // clkagg 5m
  ];
  const segs = planGateSegments(clocks, demands, 30);
  assert.equal(segs.length, 2);
  const [coarse, fine] = segs;
  assert.equal(coarse.barStepSec, 75600);
  assert.equal(coarse.maxLen, 202 * 8, 'régime 1w : (200+2) × ceil(604800/75600)');
  assert.equal(fine.barStepSec, 37);
  assert.equal(fine.maxLen, 52 * Math.ceil(300 / 37), 'régime 5m : (50+2) × 9 = 468 (le chart 30 ne domine pas)');
  // chart-domaine → le régime le plus FIN uniquement
  const segs2 = planGateSegments(clocks, demands, 999);
  assert.equal(segs2[0].maxLen, 202 * 8, 'le régime GROSSIER ignore le chart-domaine');
  assert.equal(segs2[1].maxLen, 999, 'le régime FIN porte le chart-domaine');
  // raw dans SON régime : une période const 2048 sur la GROSSE ne gonfle pas le segment fin
  const segs3 = planGateSegments(clocks, [{ step: WEEK, units: 2050, raw: 2048 }, { step: 5 * MIN, units: 3 }], 2);
  assert.equal(segs3[0].maxLen, 2050 * 8);
  assert.equal(segs3[1].maxLen, Math.max(2, 3 * 9), 'le raw de la grosse ne fuit PAS dans le fin');
  // raw > amplifié (forgé, ub petit) : raw l'emporte dans SON régime
  const segs4 = planGateSegments([{ step: 16, mon: false }], [{ step: 16, units: 4, raw: 5000 }], 2);
  assert.equal(segs4[0].maxLen, 5000, 'formule historique : max(units×ub, raw)');
  // diagnostics : clocks + pire période par régime (message de CAP)
  assert.deepEqual(segs[0].clocks, [{ step: WEEK, worstP: 200 }]);
  assert.deepEqual(segs[1].clocks, [{ step: 5 * MIN, worstP: 50 }]);
});

test('D1 §1e — ordre GROSSIER→FIN, alignement sur la clock la plus GROSSE (mon compris), repli forgé', () => {
  const clocks = [{ step: 5 * MIN, mon: false }, { step: 4 * HOUR, mon: false }, { step: WEEK, mon: true }];
  const segs = planGateSegments(clocks, [], 2);
  assert.equal(segs.length, 3);
  assert.ok(segs[0].barStepSec > segs[1].barStepSec && segs[1].barStepSec > segs[2].barStepSec, 'du plus GROSSIER au plus FIN');
  assert.equal(segs[0].alignStep, undefined, 'le segment de tête n’est jamais aligné');
  for (const s of segs.slice(1)) {
    assert.equal(s.alignStep, WEEK, 'alignement = la clock la plus GROSSE du dag');
    assert.equal(s.alignMon, true, 'ancrage lundi propagé');
  }
  // demande à step null (gate forgé) ou inconnu ⇒ repli chart-domaine (ub=1, régime FIN)
  const s2 = planGateSegments(clocks, [{ step: null, units: 7, raw: 5 }, { step: 12345, units: 9 }], 2);
  assert.equal(s2[2].maxLen, 9, 'max(units, raw) des demandes orphelines → segment de base');
  assert.equal(s2[0].maxLen, 2, 'jamais dans un régime clocké');
});

// ── §2 RÉGRESSION : octets de corpus PROUVÉS inchangés (pré-D1 → D1) ────────

test('D1 §2 — pins byte pré-D1 : sans @, mono-clock, bi-clock FUSIONNÉ (corpus + mixte + capacité)', () => {
  // sha256 (préfixe 16) capturés sur le code PRÉ-D1 (4df725111) — corpus 100 % JS pur,
  // déterministe par graine : toute dérive de formule ou de builder casse ces pins.
  const PINS = [
    ['plot ema(close, 14)', { corpus: 'dc82737a88dde812', mixed: '390f0cfdeee769d8', maxLen: 14, gateLen: 2009, segs: null }],
    ['plot ema(close, 5)@"1d"', { corpus: '8388c67750f0446b', mixed: 'e0add26e529658f0', maxLen: 56, gateLen: 2177, segs: [{ barStepSec: 10800, maxLen: 56 }] }],
    ['plot ema(close, 3)@"1d", ema(close, 3)@"1w"', { corpus: '3b39b2f4c6c08955', mixed: 'ec92eff5eac2b410', maxLen: 280, gateLen: 3073, segs: [{ barStepSec: 10800, maxLen: 280 }] }],
  ];
  for (const [src, want] of PINS) {
    const { emitted, segs, corpus, mixed } = gateCorpusOfDag(dagOf(src));
    assert.equal(shaCorpus(corpus), want.corpus, `${src} : octets du corpus INCHANGÉS`);
    assert.equal(shaCorpus(mixed), want.mixed, `${src} : octets du corpus mixte INCHANGÉS`);
    assert.equal(emitted.resolved.maxLen, want.maxLen, `${src} : maxLen résolu inchangé`);
    assert.equal(emitted.capacity, want.gateLen, `${src} : capacité (longueur de gate) inchangée`);
    if (want.segs === null) assert.equal(segs, null, `${src} : aucun segment (corpus historique)`);
    else {
      assert.equal(segs.length, want.segs.length, `${src} : mono-régime`);
      assert.equal(segs[0].barStepSec, want.segs[0].barStepSec);
      assert.equal(segs[0].maxLen, want.segs[0].maxLen);
    }
    const r = compileDagWasm(dagOf(src));
    assert.ok(r.ok, `gate I7 : ${src} — ${r.ok ? '' : r.error}`);
  }
});

test('D1 §2b — mono-segment ≡ builder TEL QUEL (à l’octet, graine par défaut ET dérivée)', () => {
  for (const seed of [undefined, ((0x5eed5 ^ (0x9e3779b9 * 1)) >>> 0)]) {
    const seg = [{ barStepSec: 10800, maxLen: 56 }];
    const a = seed === undefined ? buildGateCorpusSegments(seg) : buildGateCorpusSegments(seg, seed);
    const b = seed === undefined ? buildGateCorpus(56, 10800) : buildGateCorpus(56, 10800, seed);
    for (const f of FIELDS) assertColsEq(a[f], b[f], `gate mono-segment ${f} (seed=${seed})`);
    const am = seed === undefined ? buildMixedSeedCorpusSegments(seg) : buildMixedSeedCorpusSegments(seg, seed);
    const bm = seed === undefined ? buildMixedSeedCorpus(56, 10800) : buildMixedSeedCorpus(56, 10800, seed);
    for (const f of FIELDS) assertColsEq(am[f], bm[f], `mixte mono-segment ${f} (seed=${seed})`);
  }
});

// ── §3 la concaténation : segments intacts, times monotones, raccord aligné ──

test('D1 §3 — chaque segment ≡ le corpus standalone à SON pas (OHLCV au BIT près, payloads NaN bruts compris) ; times = décalage pur', () => {
  const segs = [
    { barStepSec: 75600, maxLen: 416 },
    { barStepSec: 37, maxLen: 27, alignStep: WEEK, alignMon: true },
  ];
  const cat = buildGateCorpusSegments(segs);
  assert.equal(cat.close.length, gateCorpusLength(416) + gateCorpusLength(27), 'longueur totale = Σ gateCorpusLength');
  let off = 0;
  for (const s of segs) {
    const alone = buildGateCorpus(s.maxLen, s.barStepSec);
    const n = alone.close.length;
    for (const f of ['open', 'high', 'low', 'close', 'volume']) {
      assertColsEq(cat[f].subarray(off, off + n), alone[f], `segment@${off} ${f} ≡ standalone`);
    }
    // times : NaN exactement aux mêmes indices ; valides = standalone + delta CONSTANT
    const delta = cat.time[off] - alone.time[0];
    assert.ok(Number.isFinite(delta), 'départ de segment fini');
    let nanSeen = 0;
    for (let i = 0; i < n; i++) {
      const a = cat.time[off + i], b = alone.time[i];
      if (Number.isNaN(b)) { assert.ok(Number.isNaN(a), `trou de time préservé @${i}`); nanSeen++; }
      else assert.equal(a, b + delta, `time décalé pur @${i}`);
    }
    assert.ok(nanSeen >= 7, `zone H (trous de time) présente dans le segment (${nanSeen})`);
    // canari payloads BRUTS : 0xFFF8… et 0x7FF8…01 injectés au bit près dans CHAQUE segment
    const uc = u64(cat.close.subarray(off, off + n));
    let neg = 0, payload = 0;
    for (let i = 0; i < n; i++) {
      if (uc[i] === 0xfff8000000000000n) neg++;
      if (uc[i] === 0x7ff8000000000001n) payload++;
    }
    assert.ok(neg >= 1 && payload >= 1, `NaN bruts par segment (neg=${neg}, payload=${payload})`);
    off += n;
  }
});

test('D1 §3b — times STRICTEMENT monotones au raccord (NaN ignorés) — gate ET mixte', () => {
  const segs = [
    { barStepSec: 75600, maxLen: 100 },
    { barStepSec: 1800, maxLen: 50, alignStep: WEEK, alignMon: true },
    { barStepSec: 37, maxLen: 30, alignStep: WEEK, alignMon: true },
  ];
  for (const [name, cat] of [['gate', buildGateCorpusSegments(segs)], ['mixte', buildMixedSeedCorpusSegments(segs)]]) {
    let prev = -Infinity, holes = 0;
    for (let i = 0; i < cat.time.length; i++) {
      const t = cat.time[i];
      if (Number.isNaN(t)) { holes++; continue; }
      assert.ok(t > prev, `${name} : time strictement croissant @${i} (${t} ≤ ${prev})`);
      prev = t;
    }
    if (name === 'gate') assert.ok(holes > 0, 'le corpus de gate garde ses trous de time');
    else assert.equal(holes, 0, 'le corpus mixte n’a pas de trous de time');
  }
});

test('D1 §3c — raccord ALIGNÉ : une frontière de la clock la plus GROSSE tombe à la 5ᵉ barre de chaque segment aligné', () => {
  const segs = [
    { barStepSec: 75600, maxLen: 100 },
    { barStepSec: 37, maxLen: 30, alignStep: WEEK, alignMon: true },
  ];
  for (const cat of [buildGateCorpusSegments(segs), buildMixedSeedCorpusSegments(segs)]) {
    const off = cat.time.length - (cat === undefined ? 0 : 0) - (segs[1].maxLen === 30 ? (cat.close.length - (cat.close.length - (cat.close.length))) : 0); // (calcul ci-dessous)
    void off;
    const n0 = cat.close.length - (cat.close.length - 0); // longueur du 1er segment calculée proprement :
    void n0;
  }
  // gate : longueurs connues par gateCorpusLength ; mixte : maxLen+32
  const catG = buildGateCorpusSegments(segs);
  const catM = buildMixedSeedCorpusSegments(segs);
  for (const [cat, off1] of [[catG, gateCorpusLength(100)], [catM, 100 + 32]]) {
    const t3 = cat.time[off1 + 3], t4 = cat.time[off1 + 4];
    assert.ok(Number.isFinite(t3) && Number.isFinite(t4), 'têtes de segment à times valides');
    const b3 = clockBucketStart(t3, WEEK, true), b4 = clockBucketStart(t4, WEEK, true);
    assert.notEqual(b4, b3, 'la frontière 1w tombe ENTRE la barre 3 et la barre 4 du segment fin');
    assert.equal(b4, t4, 'la 5ᵉ barre OUVRE l’unité (t = début d’unité exact)');
    // …et le raccord reste STRICTEMENT monotone (re-pin local au raccord)
    assert.ok(cat.time[off1] > cat.time[off1 - 1], 'raccord monotone');
  }
});

test('D1 §3d — garde-fou d’alignement : alignStep forgé minuscule ⇒ raccord monotone simple', () => {
  const segs = [
    { barStepSec: 450, maxLen: 24 },
    { barStepSec: 37, maxLen: 24, alignStep: 1, alignMon: false }, // frontière « 1 s » : bucketStart+1−4×37 < lastTime
  ];
  const cat = buildGateCorpusSegments(segs);
  const off1 = gateCorpusLength(24);
  assert.equal(cat.time[off1], cat.time[off1 - 1] + 37, 'repli lastTime + pas (jamais rétrograde)');
  let prev = -Infinity;
  for (let i = 0; i < cat.time.length; i++) {
    const t = cat.time[i];
    if (!Number.isNaN(t)) { assert.ok(t > prev); prev = t; }
  }
});

// ── §4 NON-VACUITÉ générique : la gate mord sur CHAQUE clock du mix ─────────

// matrice : programme → minimum de commits par clock (= pire période gatée + 2, la borne du
// design). Les cas 1 et 2 sont les falaises F2 du handoff : REJETÉS avant D1 (> CAP_MAX,
// prouvé §5), ils doivent compiler ET gater désormais.
const NONVAC = [
  ['plot ema(close,50)@"1w", close@"5m"', { [WEEK]: 52, [5 * MIN]: 3 }],
  ['plot ema(close,200)@"1w" + sma(close,50)@"5m"', { [WEEK]: 202, [5 * MIN]: 52 }],
  ['plot sma(close,20)@"15m", ema(close,30)@"1d"', { [15 * MIN]: 22, [DAY]: 32 }],
  ['plot ema(close,200)@"1w", sma(close,14)@"1h"', { [WEEK]: 202, [HOUR]: 16 }],
  ['plot ema(close,20)@"5m", sma(close,30)@"4h", rsi(close,14)@"1w"', { [5 * MIN]: 22, [4 * HOUR]: 32, [WEEK]: 16 }],
  ['plot close[3]@"1w", ema(close,10)@"5m"', { [WEEK]: 5, [5 * MIN]: 12 }],
  ['mark (ema(close,5) cross_up sma(close,10))@"1w"\nplot close@"5m"', { [WEEK]: 12, [5 * MIN]: 3 }],
];

test('D1 §4 — matrice multi-clocks : gate OK, ≥ p+2 commits PAR clock, sinks FINIS, cap respecté', () => {
  for (const [src, mins] of NONVAC) {
    const dag = dagOf(src);
    const r = compileDagWasm(dag);
    assert.ok(r.ok, `gate I7 : ${src} — ${r.ok ? '' : r.error}`);
    assert.equal(r.optDiag, undefined, `optimiseur non écarté : ${src}`);
    const { emitted, segs, corpus } = gateCorpusOfDag(dag);
    assert.ok(segs !== null && segs.length >= 2, `${src} : corpus MULTI-régime attendu`);
    assert.ok(emitted.capacity <= CAP_MAX, `${src} : capacité ${emitted.capacity} ≤ CAP_MAX`);
    assert.equal(emitted.capacity, segs.reduce((t, s) => t + gateCorpusLength(s.maxLen), 0), 'capacité = Σ segments');
    // (b) chaque clock cycle ≥ p+2 fois sur LE corpus que la gate consomme
    const { oracle, clocks } = commitsPerClock(dag, corpus);
    assert.equal(clocks.length, Object.keys(mins).length, `${src} : une clkgate par clock`);
    for (const c of clocks) {
      const need = mins[c.step];
      assert.ok(need !== undefined, `${src} : clock ${c.step} attendue`);
      assert.ok(c.commits >= need, `${src} : clock ${c.step} — ${c.commits} commits < ${need} (gate vacueuse !)`);
    }
    // (c) les sinks portent du FINI (non-vacuité de bout en bout)
    for (let s = 0; s < oracle.sinks.length; s++) {
      for (let c = 0; c < oracle.sinks[s].columns.length; c++) {
        const fin = oracle.sinks[s].columns[c].reduce((k, v) => k + (Number.isFinite(v) ? 1 : 0), 0);
        assert.ok(fin > 0, `${src} : sink ${s} col ${c} tout-NaN (vacuité de bout en bout)`);
      }
    }
  }
});

test('D1 §4b — commits COÏNCIDENTS : la clock GROSSE commet DANS le régime fin (alignement utile)', () => {
  const dag = dagOf('plot ema(close,200)@"1w" + sma(close,50)@"5m"');
  const { segs, corpus } = gateCorpusOfDag(dag);
  assert.equal(segs.length, 2);
  const off1 = gateCorpusLength(segs[0].maxLen); // début du segment FIN
  const { clocks } = commitsPerClock(dag, corpus);
  const week = clocks.find((c) => c.step === WEEK);
  // au-delà du raccord lui-même (off1) : la frontière ALIGNÉE doit commettre à off1+4
  assert.equal(week.col[off1 + 4], 1, 'commit 1w à la 5ᵉ barre du segment fin (frontière alignée)');
  let inFine = 0;
  for (let i = off1 + 1; i < week.col.length; i++) if (week.col[i] === 1) inFine++;
  assert.ok(inFine >= 1, 'au moins un commit de la GROSSE strictement DANS le régime fin');
});

test('D1 §4c — pack (sweep de knob sous @) et merged (co-actifs) passent aux segments', () => {
  // pack : knob de période sur la clock GROSSE — le corpus est dimensionné sur la BORNE
  const pk = compileDagWasmPack(dagOf('plot ema(close, input(200, 2..200))@"1w", sma(close,50)@"5m"'));
  assert.ok(pk.ok, `pack : ${pk.ok ? '' : pk.error}`);
  assert.ok(pk.sweep >= 1, 'sweep gaté');
  // merged : un script 1w + un script 5m ⇒ le dag mergé porte les DEUX clocks
  const mg = compileMergedDagWasm([dagOf('plot ema(close,50)@"1w"'), dagOf('plot sma(close,20)@"5m"')]);
  assert.ok(mg.ok, `merged : ${mg.ok ? '' : mg.error}`);
  assert.equal(mg.optDiag, undefined);
});

test('D1 §4d — T2 multi-actifs : corpus PAR ACTIF segmenté identiquement (times alignés)', () => {
  const dag = dagOf('plot ema(series("BTC-USD").close, 50)@"1w", close@"5m"');
  const r = compileDagWasm(dag);
  assert.ok(r.ok, `gate I7 multi-actifs : ${r.ok ? '' : r.error}`);
  const { emitted, segs, corpus } = gateCorpusOfDag(dag);
  assert.ok(segs.length >= 2);
  assert.deepEqual(emitted.resolved.assetKeys, ['BTC-USD']);
  // reconstruire la colonne d'actif comme la gate le fait : mêmes segments, graine dérivée
  const seed = ((0x5eed5 ^ (0x9e3779b9 * 1)) >>> 0);
  const asset = buildGateCorpusSegments(segs, seed);
  assert.equal(asset.close.length, corpus.close.length, 'longueur actif = longueur primaire');
  assertColsEq(asset.time, corpus.time, 'times de l’actif ≡ times du primaire (segments partagés)');
  let differs = false;
  const ua = u64(asset.close), ub = u64(corpus.close);
  for (let i = 0; i < ua.length; i++) if (ua[i] !== ub[i]) { differs = true; break; }
  assert.ok(differs, 'les VALEURS de l’actif diffèrent (graine dérivée) — fixture discriminante');
});

// ── §5 MUTANTS : l'ancien mono-régime est prouvé mort ───────────────────────

test('D1 §5 — ANCIENNE formule (un seul régime fin) sur 5m+1w p=200 : > CAP_MAX ⇒ rejetée', () => {
  // transcription LITTÉRALE de la formule pré-D1 (pas unique = min(step)/8) :
  const oldBs = Math.max(1, Math.floor(Math.min(5 * MIN, WEEK) / 8)); // 37
  assert.equal(oldBs, 37);
  const oldMaxLen = Math.max(2, 200, 50, (200 + 2) * Math.ceil(WEEK / oldBs), (50 + 2) * Math.ceil(5 * MIN / oldBs));
  assert.equal(oldMaxLen, 202 * 16346, 'l’amplification mono-régime : 3 301 892 barres de maxLen');
  assert.ok(gateCorpusLength(oldMaxLen) > CAP_MAX, `l’ancien corpus (${gateCorpusLength(oldMaxLen)} barres) dépassait le cap ⇒ compile REJETÉE avant D1`);
  // …et le CAS JUMEAU p=50 aussi (l'autre falaise du handoff F2)
  const oldMaxLen50 = (50 + 2) * Math.ceil(WEEK / oldBs);
  assert.ok(gateCorpusLength(oldMaxLen50) > CAP_MAX, 'même la période 50 débordait (3 401 921 barres)');
});

test('D1 §5b — VACUITÉ du mutant « un seul régime fin QUI TIENT dans le cap » : prouvée, arithmétique + empirique', () => {
  // ARITHMÉTIQUE : au pas 37 s, un corpus ≤ CAP_MAX couvre < 202 semaines — le mutant qui
  // borne le corpus au cap (au lieu de segmenter) ne peut STRUCTURELLEMENT pas seeder p=200.
  const maxWeeks = Math.floor((CAP_MAX * 37) / WEEK) + 1; // frontières traversables au mieux
  assert.ok(maxWeeks < 202, `au mieux ${maxWeeks} commits 1w < 202 ⇒ gate VACUEUSE par construction`);
  // EMPIRIQUE : le corpus mono-régime fin (échantillon au plafond de période RUNTIME, 2048)
  // laisse la clock 1w quasi muette et le sink p=200 TOUT-NaN…
  const dag = dagOf('plot ema(close,200)@"1w" + sma(close,50)@"5m"');
  const fineOnly = buildGateCorpus(2048, 37);
  const { oracle: o1, clocks: c1 } = commitsPerClock(dag, fineOnly);
  const week1 = c1.find((c) => c.step === WEEK);
  assert.ok(week1.commits < 202, `mono-régime fin : ${week1.commits} commits 1w (vacueux)`);
  const fin1 = o1.sinks[0].columns[0].reduce((k, v) => k + (Number.isFinite(v) ? 1 : 0), 0);
  assert.equal(fin1, 0, 'sink p=200 TOUT-NaN sur le corpus mono-régime fin — le mutant ne teste RIEN');
  // …tandis que le corpus SEGMENTÉ (§4) donne ≥ 202 commits et du fini : le mutant est mordu.
  const { corpus } = gateCorpusOfDag(dag);
  const { oracle: o2, clocks: c2 } = commitsPerClock(dag, corpus);
  assert.ok(c2.find((c) => c.step === WEEK).commits >= 202);
  assert.ok(o2.sinks[0].columns[0].some((v) => Number.isFinite(v)));
});

test('D1 §5c — message CAPACITÉ historique épinglé (overflow par l’option, pas par le corpus)', () => {
  const e = emitDagWasm(dagOf('plot ema(close, 14)'), { capacity: CAP_MAX + 1 });
  assert.ok('error' in e);
  assert.equal(e.error, `capacité ${CAP_MAX + 1} > ${CAP_MAX} barres (adressage i32)`, 'le chemin historique reste épinglé');
});

test('D1 §5d — message FAÇONNÉ : l’overflow RESTANT nomme clocks/périodes et suggère de scinder', () => {
  // 5 régimes lourds (paires fine+grosse à ratio ~7, période 2048 sur la grosse de chaque
  // groupe) : Σ segments ≈ 2.34 M barres > CAP_MAX — le rejet reste HONNÊTE, mais FAÇONNÉ.
  const src = 'plot ema(close,2048)@"7m", ema(close,2048)@"56m", ema(close,2048)@"448m", ema(close,2048)@"3584m", ema(close,2048)@"28672m", close@"1m", close@"8m", close@"64m", close@"512m", close@"4096m"';
  const e = emitDagWasm(dagOf(src));
  assert.ok('error' in e, 'un mix extrême déborde ENCORE (cap honnête, jamais une gate aveugle)');
  assert.match(e.error, /^corpus de gate \d+ barres > 2000000 \(adressage i32\)/, 'la cause (corpus, pas capacité) est nommée');
  assert.ok(e.error.includes('@7m') && e.error.includes('@28672m'), `les clocks responsables sont NOMMÉES : ${e.error}`);
  assert.ok(e.error.includes('période ≤ 2048'), 'les périodes responsables sont NOMMÉES');
  assert.ok(e.error.includes('scinder en scripts séparés (chaque compile dimensionne son corpus sur SES clocks)'), 'la mitigation est SUGGÉRÉE');
  // …et la compile validée (compileDagWasm) remonte le même rejet propre
  const r = compileDagWasm(dagOf(src));
  assert.ok(!r.ok && r.error.includes('scinder en scripts séparés'));
  // contre-épreuve : chaque moitié SCINDÉE compile (la suggestion est vraie)
  const half1 = compileDagWasm(dagOf('plot ema(close,2048)@"7m", close@"1m"'));
  assert.ok(half1.ok, `moitié fine scindée : ${half1.ok ? '' : half1.error}`);
  const half2 = compileDagWasm(dagOf('plot ema(close,2048)@"28672m", close@"4096m"'));
  assert.ok(half2.ok, `moitié grosse scindée : ${half2.ok ? '' : half2.error}`);
});

// ── §6 PERF : la falaise est fermée à coût trivial ──────────────────────────

perfTest('D1 §6 — perf : 5m+1w p=200 compile+gate < 3 s (mesuré)', () => {
  const dag = dagOf('plot ema(close,200)@"1w" + sma(close,50)@"5m"');
  const t0 = performance.now();
  const r = compileDagWasm(dag);
  const ms = performance.now() - t0;
  assert.ok(r.ok, r.ok ? '' : r.error);
  assert.ok(ms < 3000, `compile+gate en ${ms.toFixed(0)} ms (exigence < ~3 s)`);
  const { emitted } = gateCorpusOfDag(dag);
  assert.ok(emitted.capacity < 20000, `corpus total ${emitted.capacity} barres (vs 13.2 M rejetées avant D1)`);
});

// ── §7 tokens : sanity de la grille utilisée par la matrice ─────────────────

test('D1 §7 — les pas de la matrice correspondent aux tokens de surface', () => {
  assert.equal(clockStepSec('5m'), 5 * MIN);
  assert.equal(clockStepSec('15m'), 15 * MIN);
  assert.equal(clockStepSec('1h'), HOUR);
  assert.equal(clockStepSec('4h'), 4 * HOUR);
  assert.equal(clockStepSec('1d'), DAY);
  assert.equal(clockStepSec('1w'), WEEK);
});
