// src/flux/lang/wasm.test.mjs — P2 étape 5 : le backend WASM (Binaryen) + la gate I7.
//
// La gate I7 vit DANS compileDagWasm (corpus hostile adaptatif, batch + live, à l'octet) —
// cette suite prouve par-dessus : (a) la gate PASSE sur un corpus de programmes couvrant
// toute la tranche ; (b) l'identité tient sur des données FRAÎCHES (≠ corpus de gate) ;
// (c) live ≡ batch ≡ continuation run→advance ; (d) snapshot/restore = reprise à l'octet
// (la surface checkpoint du descripteur 'recursive' d'engine-core) ; (e) l'émission est
// DÉTERMINISTE cross-process (germe de la gate `rebuild` §7.4) ; (f) Memory min=max est
// l'allocation (grow impossible) et colle au plan A13 ; (g) la gate MORD (un import det
// saboté d'un LSB = compilation bloquée) ; (h) parité d'erreurs avec l'interpréteur.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { planMemory, verifyA13Plan, lowerToDag, MATH_FN_NAMES, MATH2_FN_NAMES, stateCellsOf, lengthInputIds } from './dag.ts';
import { runDag, badScanBody } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { validateDagShape, opEnumErrorOf, arityErrorOf, paramArityErrorOf, projErrorOf, bodyArityErrorOf, show } from './dag-validate.ts'; // R3-Z7 + R5-Z7 + revue-gate #17/R2/R5 + R56-Z7 (show, totalité directe des helpers) : parité 4 voies sur forges
import * as wasmMod from './wasm.ts';
import binaryen from 'binaryen';
import { compileDagWasm, emitDagWasm, buildGateCorpus, buildMixedSeedCorpus } from './wasm.ts';
import { BINARYEN_PIN } from './limits.ts';
import { attachCompiledFlux } from './wasm-run.ts';
import { optimizeDag } from './opt.ts';
import { detLog, detPow, detExp, detSin, detCos, detTan, detAtan, detAtan2, DET_WASM_EXPORTS } from '../../indicators/lib/det-math.ts';
import { defaultDetImports } from './wasm-run.ts';

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], 'syntaxe invalide : ' + src.split('\n')[0]);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), JSON.stringify(inf.diagnostics));
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, JSON.stringify(res.unsupported));
  return res.dag;
}
function compile(src, opts) {
  const c = compileDagWasm(dagOf(src), opts);
  assert.ok(c.ok, c.ok ? '' : `${src.split('\n')[0]} → ${c.error}`);
  return c.mod;
}

const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
function assertColsEqual(oracle, cand, what) {
  assert.equal(cand.sinks.length, oracle.sinks.length, what + ' : nombre de sinks');
  for (let s = 0; s < oracle.sinks.length; s++) {
    for (let c = 0; c < oracle.sinks[s].columns.length; c++) {
      const a = oracle.sinks[s].columns[c], b = cand.sinks[s].columns[c];
      assert.equal(b.length, a.length, `${what} : sink ${s} col ${c} longueur`);
      const ua = u64(a), ub = u64(b);
      for (let i = 0; i < ua.length; i++) {
        if (ua[i] !== ub[i]) {
          assert.fail(`${what} : sink ${s} col ${c} barre ${i} — interp ${ua[i].toString(16)} ≠ wasm ${ub[i].toString(16)}`);
        }
      }
    }
  }
}

// séries synthétiques déterministes (mulberry32) — graines ≠ corpus de gate (0x5eed5)
function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
function mkData(n, seed = 77) {
  const rnd = mulberry(seed);
  const close = new Float64Array(n), open = new Float64Array(n);
  const high = new Float64Array(n), low = new Float64Array(n);
  const volume = new Float64Array(n), time = new Float64Array(n);
  let p = 4321.5;
  for (let i = 0; i < n; i++) {
    const o = p;
    p = Math.max(0.5, p * (1 + (rnd() - 0.5) * 0.02));
    open[i] = o; close[i] = p;
    high[i] = Math.max(o, p) + rnd(); low[i] = Math.min(o, p) - rnd();
    volume[i] = 100 + rnd() * 900; time[i] = 1700000000 + i * 300;
  }
  return { time, open, high, low, close, volume };
}
/** hostile INDÉPENDANT du corpus de gate : trous, ±Inf, ties, −0, 1e9, un 0xFFF8 brut. */
function mkHostile(n, seed = 991) {
  const d = mkData(n, seed);
  const rnd = mulberry(seed ^ 0xabcdef);
  for (let i = 8; i < n; i++) {
    const r = rnd();
    if (r < 0.06) d.close[i] = NaN;
    else if (r < 0.08) d.close[i] = i % 2 ? Infinity : -Infinity;
    else if (r < 0.11) d.close[i] = Math.floor(d.close[i]) + 0.5;
    else if (r < 0.12) d.close[i] = -0;
    else if (r < 0.14) d.close[i] = d.close[i] * 1e9;
    if (rnd() < 0.05) d.volume[i] = NaN;
    if (rnd() < 0.02) d.time[i] = NaN;
  }
  new BigUint64Array(d.close.buffer)[Math.min(20, n - 1)] = 0xfff8000000000000n; // NaN brut x64
  return d;
}

// ── corpus de programmes : toute la tranche (kernels + toutes les ops) ────
const PROGRAMS = [
  'plot ema(close, 20)',
  'plot smma(close, 14)\nplot smma(high, 7)',                 // Wilder/RMA — mono-période, carry O(1)
  'plot smma(ema(close, 10), 9)\nplot smma(close, input(12))', // composition kernel∘kernel + période knob
  'plot dema(close, 20)\nplot tema(close, 9)',                // compositions d'ema f64 (lowering, CSE)
  'plot dema(close, input(15))\nplot tema(hlc3, 12)',         // dema période knob + tema sur source composée
  'plot hma(close, 16)\nplot hma(hl2, 25)',                   // Hull : wma(2·wma(½)−wma(n), √n) f64, période const
  'plot atr(14)\nplot atr()\nplot atr(input(10))',           // ATR sourceless : smma(TR) — défaut 14, knob, TR=max+delay+na-absorb
  'plot roc(close, 12)\nplot roc(hlc3, 5)',                   // ROC : (x−x[n])/x[n]·100 avec garde — delay+select+cmp
  'plot cci(hlc3, 20)\nplot cci(close, input(14))',          // CCI fenêtré : mean+MAD 2-passes + garde — période const|knob
  'plot momentum(close, 10)\nplot priceOscillator(close, 12, 26)\nplot awesome()', // catalogue B : change-alias, ema−ema, sma(hl2)−sma(hl2)
  'plot balanceOfPower()\nplot tr()\nplot trueRange()\nplot median() + typical()', // sourceless : garde, TR nu, alias hl2/hlc3
  'plot momentum(close, input(8))',                          // momentum période knob (via change kernel)
  'plot williamsR(14)\nplot dpo(close, 20)\nplot trix(close, 15)\nplot vwma(close, 20)', // catalogue C : %R garde, delay−sma, ema³ rate garde-na, Σxv/Σv
  'plot williamsR(input(9))\nplot trix(close, input(18))\nplot vwma(hlc3, input(10))',   // périodes knob (highest/lowest/ema/sum supportent input)
  'plot lsma(close, 20)\nplot cmo(close, 14)\nplot tsi(close, 25, 13)',                  // catalogue D : 3·wma−2·sma, up/dn select, ema⁴ ratio
  'plot volumeOscillator(5, 10)\nplot eldersForceIndex(close, 13)\nplot coppock(close, 14, 11, 10)', // sma-V ratio, ema(Δ·V), wma(roc+roc)
  'plot accelerator()\nplot bbw(close, 20)\nplot bbPctB(close, 20)\nplot cmf(20)',       // ao−sma, bollinger-proj ×2, clv sum ratio
  'plot massIndex(9, 25)\nplot obv()\nplot ad()\nplot pvt()\nplot netVolume()',          // ema ratio sum, cumulatifs cum + per-bar nz
  'plot lsma(close, input(15))\nplot cmo(close, input(10))\nplot tsi(close, input(20), input(9))\nplot bbw(close, input(18))', // périodes knob catalogue D
  'plot bbw(close, 20, 2.5)\nplot bbPctB(close, 20, 1.5)',                                // mult custom bollinger-proj (F3 : 3e arg désormais typé, plus de branche morte)
  'plot lsma(close, input(1))',                                                           // F1-bis : garde runtime période<2 (input broadcast en cmp) — na partout, interp≡wasm
  'plot chaikinVolatility(10)\nplot historicalVolatility(close, 20)\nplot choppiness(14)', // catalogue E : roc(ema(range)), stdev-logret·√252 (math log/sqrt), 100·ln(ΣTR/range)/ln(n)
  'plot ultimateOscillator(7, 14, 28)\nplot correl(close, open, 20)\nplot lrSlope(close, 14)', // BP/TR 3-Σ (mask C[1]·0), Pearson 5-Σ+sqrt, 6(wma−sma)/(n−1)
  'plot vwap()\nplot historicalVolatility(close, input(15))\nplot lrSlope(close, input(20))',   // vwap cum-masqué (hlc3·0) + périodes knob (garde runtime + √(252n/(n−1)) dérivé)
  'plot donchian(20)\nplot envelopes(close, 20, 2.5)\nplot keltner(close, 20, 2, 10)',           // catalogue F : RECORD-compositions (mécanisme record — proj résolu au lowering → nœud record DCE'd, interp≡wasm sur les champs)
  '{upper, middle, lower} = donchian(input(14))\nplot upper\nplot lower\nplot keltner(close, input(20), 2).middle', // destructure + .field + périodes knob (record DCE'd sur les 2 backends)
  'plot stochastic(14, 3)\nplot stochRsi(close, 14, 14)\nplot vortex(input(14))',              // catalogue G : records highest/lowest + rsi + Σ(VM)/ΣTR
  'plot kst(close)\nplot smiErgodic(close, 25, 13, 5)',                                          // sma(roc) pondéré + tsi/ema (helper tsiNode partagé)
  'plot directionalMovement()\nplot adx(input(14))',                                              // catalogue H : +DM/−DM (mask barZero delay(0,1)) + adx smma(dm)/atr guards ; période knob
  'plot gmma(close)\nplot rvi(input(10))',                                                         // catalogue I : record 12-champs (gmma) + rvi SWMA [1,2,2,1] (swmaNode) — record DCE'd 2 backends
  'plot chaikinOscillator()\nplot williamsAlligator()\nplot pivotStandard()\nplot fiftyTwoWeek(20)', // catalogue J : ema(ad) diff (adNode), record 3×smma(hl2), record 7 per-barre, record highest/lowest défaut-365
  'plot chandeKrollStop(10, 2, 9)\nplot mfi(input(14))\nplot eom(14, 5000)\nplot eom(14, 20000)',      // catalogue J : 2-passes highest/lowest∘compo + Σ(select MF) gardes 50/100 (knob) + per-barre barZero + sma ; échelle scalaire K(NUM) > N_max (revue J MED)
  'plot chopZone()\nplot chopZone(input(20))\nplot accumulativeSwingIndex(2.5)',                      // catalogue J : atan dét-routé + mask Δema·0 (knob) ; ASI cum(select 3-cas R) + barZero post-cum
  'plot ulcerIndex(close)\nplot ulcerIndex(hlc3, input(10))\nplot returns(close)\nplot returns(close, 5)', // catalogue C-owner : √(sma(dd²)) highest∘compo (défaut 14 + knob) ; log-returns ln dét-routé (défaut 1 + const)
  'plot ichimoku()\nplot ichimoku(7, input(22), 44, 22)\nplot williamsFractal()', // catalogue #8 : 3 milieux donchian (CSE partagé) + senkouA bin + chikou=close ; kijun knob + disp const explicite ; fractal 5-barres causal (delays+cmp+logic+select)
  'plot aroon()\nplot aroon(input(14))\nplot aroon(2)', // kernel-neuf aroon : codegen aroon ring p+1, argmax/argmin chronologique dernière-occurrence, défaut 25 + knob + dégénéré n=2
  'plot kdj()\nplot kdj(input(14), 5, 4)\nplot kdjs(close, 3)', // kernel-neuf kdjs : récurrence seed-50 lazy-init (k_kdjs), rsv masqué close·0, K→D chaînés intra-barre ; + kernel public sur close
  'plot superTrend()\nplot superTrend(input(14), 2.5)\ns = superTrend(7)\nplot s.st\ncolor bars: s.dir', // kernel-neuf supertrend : E1 multi-séries (3 deps), machine à état, record {st,dir}, mult fractionnaire knob
  'plot parabolicSar()\nplot parabolicSar(0.03, 0.02, 0.3)\nplot parabolicSar(input(0.02), 0.02, input(0.2))\nplot parabolicSar(0.01, 0.05, 0.4)', // kernel-neuf psar : E1 2-séries + 3 scalaires FREE (défauts, const, knobs input, start≠inc)
  'plot alma(close)\nplot alma(close, 14, 0.7, 4)\nplot alma(close, 9, input(0.85), input(6))\nplot hammingMa(close)\nplot hammingMa(low, input(7))', // kernel-neuf alma/hammingMa : E2 tables de poids posées par reset (det_exp/det_cos), dot chronologique codegen winw partagé, knobs période/offset/sigma
  'plot kama(close)\nplot kama(close, input(21))\nplot kama(close, 7)\nplot emadaptive(close, 0.5)\nplot emadaptive(close, rsi(close, 14) / 100)', // kernel-neuf kama : E1 emadaptive (x, alpha) + shell compo (er garde →1, masque x+0·sum) ; 2 kama périodes ≠ = verrou CSE (change(x,1) partagé, 1 nœud) ; kernel PUBLIC alpha-série
  'plot mcginleyDynamic(close)\nplot mcginleyDynamic(close, input(7))\nplot mcginleyDynamic(low, 1)', // kernel-neuf mcginley : feedback denom (sq∘sq), seed SMA (initCell CANON_NAN au reset — y≠y = non-seedé), gates x>0/candidate
  'plot fisher()\nplot fisher(input(5))\nf = fisher(9)\nplot f.trigger\nplot fisherv(close / 10000)\nplot iirhalf(close)', // kernel-neuf fisher : fisherv clamp .99→.999 + ln DET-ROUTÉ (compo) + iirhalf carry-0 ; record {fisher,trigger=delay(f,1)} ; kernels publics
  'plot connorsRsi(close)\nplot connorsRsi(close, input(5), 3, 20)\nplot streak(close)\nplot percentrank(roc(close, 1), 14)', // kernel-neuf connorsRsi : streak (émet toujours, prev CANON-init) + percentrank (fenêtre exclut la courante) + garde roc1 stricte + masque barZero pRank+1
  'plot klingerOscillator()\nplot klingerOscillator(input(10), 21, 5)\nk = klingerOscillator(5, 8)\nplot k.signal', // kernel-neuf kvf : E1 3-séries (hlc, dm, vol), vf=0 mirror jamais-na, vol-NaN stocké, record {kvo,signal}
  'plot stdErrorBands(close)\nplot stdErrorBands(close, input(10), 1.5)\nplot stderr(low, 7)\nb = stdErrorBands(hl2, 5)\nplot b.lower', // kernel-neuf stderr : OLS 2-passes (sy/sxy + SSE résidus), sx/sx2/dd foldés au site, record bands, kernel public
  'plot rsi(close, 14)',
  'plot sma(close, 20)\nplot wma(close, 9)\nplot stdev(close, 12)',
  '{macd, signal, hist} = macd(close)\nplot macd\nplot signal\nplot hist',
  'b = bollinger(close, 20)\nplot b\nfill b.upper .. b.lower',
  'plot bollinger(close, 20, 2.5).upper\nplot sum(volume, 7)\nplot cum(volume)',
  'plot highest(high, 5) - lowest(low, 5)\nplot change(close, 3)',
  'g = nz(close[3], open)\nplot (g > open and close > open) ? g : low\nmark close cross_down open "x"',
  'plot close + open\nplot close - open\nplot close * 2\nplot close / open\nplot close % 7',
  'plot -close\nplot (not (close > open)) ? 1 : 0\nplot (close >= open or volume > 500) ? high : low',
  'plot close[1]\nplot close[10] + close[1]\nplot (close cross_up ema(close, 9)) ? 1 : 0',
  'plot math.log(close)\nplot math.exp(close / 10000)\nplot math.sqrt(close)\nplot math.abs(open - close)',
  'plot math.sin(close / 100) + math.cos(close / 100)\nplot math.tan(close / 1000)\nplot math.atan(close / 100)\nplot math.atan2(close - open, high - low)\nplot math.pow(close, 0.5)',
  'plot math.round(close)\nplot math.floor(close) + math.ceil(close)\nplot math.min(close[1], open)\nplot math.max(close[1], open)\nplot clamp(close, low, high)',
  'plot (hl2 + hlc3 + ohlc4) / 3\nmark bar.i > 41\nplot time / 1e9\nplot volume',
  'plot rsi(ema(close, 10), 14)\nplot ema(rsi(close, 14), 9)', // composition kernel∘kernel
  'alert close cross_up open "up"\nassert rsi(close, 14) <= 100 "borné"\nplot 42\nplot na',
  'k = input(20, 5..50)\nplot sma(close, k)\nplot ema(close, input(9))',
];

test('wasm — la gate I7 passe sur tout le corpus de programmes + identité sur données FRAÎCHES', () => {
  const fresh = mkData(600, 313);
  const hostile = mkHostile(500, 771);
  for (const src of PROGRAMS) {
    const dag = dagOf(src);
    const c = compileDagWasm(dag, { capacity: 600 });
    assert.ok(c.ok, c.ok ? '' : `${src.split('\n')[0]} → ${c.error}`);
    assert.ok(c.mod.gate.bars > 1000 && c.mod.gate.liveChecked, 'gate batch+live exécutée');
    for (const [nm, data] of [['fraîches', fresh], ['hostiles', hostile]]) {
      const oracle = runDag(dag, data);
      assert.ok(oracle.ok);
      const cand = c.mod.run(data);
      assert.ok(cand.ok, cand.ok ? '' : cand.error);
      assertColsEqual(oracle, cand, `${src.split('\n')[0]} (${nm})`);
    }
  }
});

test('wasm — live ≡ batch sur données fraîches + continuation run(k)→advance ≡ run(n)', () => {
  const data = mkHostile(400, 555);
  const bar = (i) => ({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
  for (const src of ['plot ema(close, 20)\nplot rsi(close, 14)', '{macd, signal, hist} = macd(close)\nplot hist\nplot stdev(close, 7)', 'plot sma(close, 10)\nplot close[5]\nplot cum(volume)']) {
    const mod = compile(src, { capacity: 400 });
    const full = mod.run(data);
    assert.ok(full.ok);
    for (const sk of full.sinks) sk.columns = sk.columns.map((col) => col.slice()); // P3.2 : fige le batch (colonnes = VUES) avant que reset+advance ci-dessous n'écrasent la mémoire
    // live pur : advance barre à barre depuis reset
    mod.reset();
    for (let i = 0; i < 400; i++) assert.ok(mod.advance(bar(i)));
    assert.equal(mod.bars(), 400);
    assertColsEqual(full, { sinks: mod.sinkColumns() }, src.split('\n')[0] + ' (live)');
    // continuation : run(250) laisse l'état à la barre 250 — advance prolonge SANS reset
    const head = { time: data.time.subarray(0, 250), open: data.open.subarray(0, 250), high: data.high.subarray(0, 250), low: data.low.subarray(0, 250), close: data.close.subarray(0, 250), volume: data.volume.subarray(0, 250) };
    assert.ok(mod.run(head).ok);
    assert.equal(mod.bars(), 250);
    for (let i = 250; i < 400; i++) assert.ok(mod.advance(bar(i)));
    assertColsEqual(full, { sinks: mod.sinkColumns() }, src.split('\n')[0] + ' (continuation)');
  }
});

test('wasm — snapshot/restore : reprise à l\'octet (la surface checkpoint du descripteur recursive)', () => {
  const data = mkHostile(360, 1234);
  const bar = (i) => ({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
  const src = 'plot ema(close, 12)\nplot rsi(close, 14)\nplot stdev(close, 9)\nplot cum(volume)\nplot close cross_up open ? 1 : 0';
  const mod = compile(src, { capacity: 360 });
  mod.reset();
  for (let i = 0; i < 200; i++) mod.advance(bar(i));
  const snap = mod.snapshot();
  assert.equal(snap.length, mod.stateWidth + 2); // SNAP-VER : [magic, identité] + état
  // balayage large : aucun NaN non-canonique (à ce point du flux il peut n'y avoir AUCUNE
  // cellule NaN — le témoin QUI MORD est le bloc auto-validé ci-dessous, pass-5).
  // Le header SNAP-VER (2 cells, hors-état) est exclu du balayage.
  const su = u64(snap);
  const isNanBits = (b) => (b & 0x7ff0000000000000n) === 0x7ff0000000000000n && (b & 0x000fffffffffffffn) !== 0n;
  for (let i = 2; i < su.length; i++) {
    if (isNanBits(su[i])) assert.equal(su[i], 0x7ff8000000000000n, `cellule ${i} : NaN non canonique dans la sérialisation`);
  }
  for (let i = 200; i < 360; i++) mod.advance(bar(i));
  const colsA = mod.sinkColumns();
  for (const sk of colsA) sk.columns = sk.columns.map((col) => col.slice()); // P3.2 : fige colsA (VUES) avant restore+advance ci-dessous
  // reprise : restore (état canonicalisé) + re-advance 200..359 ⇒ mêmes octets sur [200, 360)
  mod.restore(snap);
  assert.equal(mod.bars(), 200, 'restore reprend le compteur de barre');
  for (let i = 200; i < 360; i++) mod.advance(bar(i));
  const colsB = mod.sinkColumns();
  for (let s = 0; s < colsA.length; s++) {
    for (let c = 0; c < colsA[s].columns.length; c++) {
      const a = u64(colsA[s].columns[c]), b = u64(colsB[s].columns[c]);
      for (let i = 200; i < 360; i++) assert.equal(b[i], a[i], `reprise : sink ${s} col ${c} barre ${i}`);
    }
  }
});

test('wasm — seam _sinkScratch (bench P1.6) : ISOLÉ de la voie servie, jamais silencieux', () => {
  // le seam bench-only redirige les stores de sinks vers UNE cellule fixe (variante
  // no-store). Trois propriétés verrouillées : (a) l'option absente ⇒ émission INCHANGÉE
  // (byte-identique à compileDagWasm — la voie servie ne peut pas le ramasser par défaut) ;
  // (b) l'option présente ⇒ octets DIFFÉRENTS (le seam agit) ; (c) l'artefact scratch est
  // FAUX de façon DÉTECTABLE (sinks ≠ oracle) — s'il fuyait dans un chemin gaté, la gate
  // I7 le rejetterait au lieu de servir des colonnes silencieusement fausses.
  const src = 'plot ema(close, 9)\nplot sma(close, 5)';
  const sha = (b) => createHash('sha256').update(b).digest('hex');
  const eN = emitDagWasm(dagOf(src), { capacity: 256 });
  const eS = emitDagWasm(dagOf(src), { capacity: 256, _sinkScratch: true });
  assert.ok(!('error' in eN) && !('error' in eS));
  const c = compileDagWasm(dagOf(src), { capacity: 256 });
  assert.ok(c.ok);
  // (a) FORGER l'option sur la voie servie est INERTE : compileDagWasm passe à emitDagWasm
  // une liste EXPLICITE de props (jamais un spread des opts) — un appelant JS qui glisserait
  // _sinkScratch obtient les octets normaux, à l'octet
  const cForged = compileDagWasm(dagOf(src), { capacity: 256, _sinkScratch: true });
  assert.ok(cForged.ok);
  assert.equal(sha(cForged.mod.bytes), sha(c.mod.bytes), '(a) option forgée sur compileDagWasm : IGNORÉE, octets normaux');
  // (a-bis) TOUTES les voies servies sont inertes — pack (runtime) et merged (revue A,
  // suspicion « verrou étroit » : un futur refactor en spread d'opts fuiterait le seam
  // bench-only dans des artefacts servis ; ce sha-lock le rend impossible en silence)
  const { compileDagWasmPack, compileMergedDagWasm } = wasmMod;
  const pk = compileDagWasmPack(dagOf(src), { capacity: 256 });
  const pkForged = compileDagWasmPack(dagOf(src), { capacity: 256, _sinkScratch: true });
  assert.ok(pk.ok && pkForged.ok);
  assert.equal(sha(pkForged.mod.bytes), sha(pk.mod.bytes), '(a-bis) option forgée sur compileDagWasmPack : IGNORÉE');
  const mgSrcs = [src, 'plot wma(close, 7)'];
  const mg = compileMergedDagWasm(mgSrcs.map(dagOf), { capacity: 256 });
  const mgForged = compileMergedDagWasm(mgSrcs.map(dagOf), { capacity: 256, _sinkScratch: true });
  assert.ok(mg.ok && mgForged.ok);
  assert.equal(sha(mgForged.mod.bytes), sha(mg.mod.bytes), '(a-bis) option forgée sur compileMergedDagWasm : IGNORÉE');
  assert.notEqual(sha(eS.bytes), sha(eN.bytes), '(b) avec option sur emitDagWasm : le seam doit agir');
  // (c) les colonnes scratch divergent de l'oracle dès la zone établie
  const data = (() => {
    const n = 64, close = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n), low = new Float64Array(n), volume = new Float64Array(n), time = new Float64Array(n);
    for (let i = 0; i < n; i++) { const v = 100 + Math.sin(i / 3) * 5 + i * 0.1; open[i] = v; close[i] = v + 0.25; high[i] = v + 1; low[i] = v - 1; volume[i] = 1000 + i; time[i] = 1e9 + i * 60; }
    return { time, open, high, low, close, volume };
  })();
  const meta = {
    capacity: eS.capacity, pages: eS.layout.pages, totalBytes: eS.layout.totalBytes,
    stateBytes: eS.layout.stateBytes, barBase: eS.layout.barBase, sinkColumnCount: eS.layout.uniqueDeps.length,
    sinks: dagOf(src).sinks.map((k) => ({ s: k.s, label: k.label, kinds: k.kinds.map(() => null), names: k.names, colOffsets: k.deps.map((d) => eS.layout.colBase.get(d)) })),
  };
  const aS = attachCompiledFlux(eS.bytes, meta);
  assert.ok(aS.ok);
  const rS = aS.mod.run(data);
  const rN = c.mod.run(data);
  assert.ok(rS.ok && rN.ok);
  let differs = false;
  for (let s = 0; s < rN.sinks.length && !differs; s++) {
    for (let cc = 0; cc < rN.sinks[s].columns.length && !differs; cc++) {
      const a = rS.sinks[s].columns[cc], b = rN.sinks[s].columns[cc];
      for (let i = 0; i < 64 && !differs; i++) differs = !Object.is(a[i], b[i]);
    }
  }
  assert.ok(differs, '(c) l\'artefact scratch doit être détectablement faux (la gate le rejetterait)');
});

test('wasm — seams PERF-ONLY (_disableUnroll É-U, _disableCmpFusion P2.11) : voies servies INERTES au forgeage (sha-lock) — la classe « correct mais LENT » qu\'aucune gate ne voit', () => {
  // Les seams TEST-ONLY de _sinkScratch produisent un artefact FAUX : s'il fuyait dans une
  // voie servie, la gate I7 le rejetterait (filet de sécurité). Les seams _disableUnroll et
  // _disableCmpFusion, eux, produisent un artefact CORRECT À L'OCTET mais plus LENT (le
  // déroulé et la fusion sont perf-only par construction — c'est même leur preuve). Une fuite
  // (futur refactor de compileDagWasm* en spread d'opts) serait donc INVISIBLE : gate I7
  // verte, oracle 663/0 vert, tous les tests de valeur verts — et le produit perd
  // silencieusement −14 % (fusion) et −39 % (déroulé) POUR TOUJOURS. Ce sha-lock est le SEUL
  // garde-fou possible de cette classe. Source portant les DEUX leviers : wma(14) const-p
  // (déroulé É-U) + un cmp condition-consommé (fusion P2.11).
  // TÉMOIN : il DOIT porter les 2 jambes de consommation servies (select ET logic). Le témoin
  // d'origine n'avait qu'un select — un désarmement de la jambe LOGIC (celle du plus gros gain,
  // −21 %) ne changeait alors AUCUN octet ici et le lock ne mordait pas (scellage A-F1).
  const src = 'plot ((wma(close, 14) > sma(close, 20)) and (close > open)) ? high : low';
  const sha = (b) => createHash('sha256').update(b).digest('hex');
  const { compileDagWasmPack, compileMergedDagWasm } = wasmMod;
  const CAP = 256;
  // (a) les seams AGISSENT sur emitDagWasm (sinon le lock serait vide de sens)
  const eN = emitDagWasm(dagOf(src), { capacity: CAP });
  const eU = emitDagWasm(dagOf(src), { capacity: CAP, _disableUnroll: true });
  const eF = emitDagWasm(dagOf(src), { capacity: CAP, _disableCmpFusion: true });
  assert.ok(!('error' in eN) && !('error' in eU) && !('error' in eF));
  assert.equal(eN.unrolledScans, 1, 'témoin : le site wma(14) const-p EST déroulé par défaut');
  assert.equal(eU.unrolledScans, 0, '(a) _disableUnroll AGIT (zéro site déroulé)');
  assert.notEqual(sha(eU.bytes), sha(eN.bytes), '(a) _disableUnroll change les octets');
  assert.notEqual(sha(eF.bytes), sha(eN.bytes), '(a) _disableCmpFusion change les octets');
  // (b) VOIES SERVIES : forger les seams est INERTE, à l'octet (les compile* passent une
  //     liste EXPLICITE de props à emitDagWasm — jamais un spread ; ce lock l'ÉPINGLE)
  const FORGE = { capacity: CAP, _disableUnroll: true, _disableCmpFusion: true };
  const c0 = compileDagWasm(dagOf(src), { capacity: CAP });
  const cF = compileDagWasm(dagOf(src), FORGE);
  assert.ok(c0.ok && cF.ok, c0.ok ? '' : c0.error);
  assert.equal(sha(cF.mod.bytes), sha(c0.mod.bytes), '(b) compileDagWasm : seams perf-only forgés IGNORÉS');
  const p0 = compileDagWasmPack(dagOf(src), { capacity: CAP });
  const pF = compileDagWasmPack(dagOf(src), FORGE);
  assert.ok(p0.ok && pF.ok, p0.ok ? '' : p0.error);
  assert.equal(sha(pF.mod.bytes), sha(p0.mod.bytes), '(b) compileDagWasmPack : seams perf-only forgés IGNORÉS');
  const mgSrcs = [src, 'plot (cci(close, 20) < 100) and (close > open)'];
  const m0 = compileMergedDagWasm(mgSrcs.map(dagOf), { capacity: CAP });
  const mF = compileMergedDagWasm(mgSrcs.map(dagOf), FORGE);
  assert.ok(m0.ok && mF.ok, m0.ok ? '' : m0.error);
  assert.equal(sha(mF.mod.bytes), sha(m0.mod.bytes), '(b) compileMergedDagWasm : seams perf-only forgés IGNORÉS');
  // (c) et le rappel de POURQUOI aucun test de valeur ne peut garder cette classe :
  //     les 3 variantes rendent les MÊMES octets de sortie (perf-only, par construction)
  const attachOf = (emitted) => {
    const d = dagOf(src);
    const meta = {
      capacity: emitted.capacity, pages: emitted.layout.pages, totalBytes: emitted.layout.totalBytes,
      stateBytes: emitted.layout.stateBytes, barBase: emitted.layout.barBase, sinkColumnCount: emitted.layout.uniqueDeps.length,
      sinks: d.sinks.map((k) => ({ s: k.s, label: k.label, kinds: k.kinds, names: k.names, colOffsets: k.deps.map((x) => emitted.layout.colBase.get(x)) })),
    };
    const a = attachCompiledFlux(emitted.bytes, meta);
    assert.ok(a.ok, a.ok ? '' : a.error);
    return a.mod;
  };
  const data = mkData(200, 0x5ea45);
  const rN = c0.mod.run(data);
  const rU = attachOf(eU).run(data), rF = attachOf(eF).run(data);
  assert.ok(rN.ok && rU.ok && rF.ok);
  assertColsEqual(rN, rU, '(c) déroulé désactivé : MÊMES valeurs (perf-only ⇒ invisible aux gates)');
  assertColsEqual(rN, rF, '(c) fusion désactivée : MÊMES valeurs (perf-only ⇒ invisible aux gates)');
});

test('wasm — ANCRAGE des voies servies aux émissions OPTIMISÉES (fusion P2.11 + déroulé É-U) : l\'artefact SERVI *porte* les optimisations — deux méthodes, deux portées', () => {
  // Le sha-lock voisin prouve qu'un seam perf-only FORGÉ est INERTE sur une voie servie. Il ne
  // prouve PAS que les octets servis PORTENT les optimisations : un `_disableCmpFusion: true`
  // (ou `_disableUnroll: true`) codé en dur dans la liste explicite de props rendrait
  // forgé ≡ normal — sha-lock VERT — en servant du code désoptimisé. Deux ancrages le ferment,
  // avec des portées DIFFÉRENTES et complémentaires :
  //
  //  (I) ANCRAGE BYTE — le plus fort : sha(servi) == sha(émission de référence).
  //      LIMITE DE MÉTHODE, explicite : il n'est valide que sur un témoin OPT-INVARIANT (T1 ne
  //      réécrit pas son dag). Sinon le dag SERVI n'est plus le dag brut et les octets diffèrent
  //      LÉGITIMEMENT — ce n'est pas un bug, c'est l'optimiseur qui fait son travail. Les
  //      témoins ci-dessous sont opt-invariants ; l'assertion d'égalité EST la preuve de cette
  //      invariance. Si une future règle T1 se met à les réécrire, ce test rougira : c'est un
  //      SIGNAL DE MAINTENANCE (« choisis un autre témoin, ou passe par (II) »), pas un défaut.
  //
  // (II) ANCRAGE PAR COMPTEURS — robuste aux réécritures : les compteurs du RÉSULTAT SERVI
  //      (unrolledScans / fusedConds / fusedReads, exposés par les 3 voies) décrivent le module
  //      RÉELLEMENT ÉMIS, optimiseur compris. C'est LUI qui couvre les programmes réalistes
  //      (ceux que T1 réécrit) et le MERGÉ (dont le dag est remappé + CSE cross-script).
  const sha = (b) => createHash('sha256').update(b).digest('hex');
  const { compileDagWasmPack, compileMergedDagWasm } = wasmMod;
  const CAP = 256;

  // ── (I) ancrage BYTE, témoins opt-invariants ──
  // (a) levier FUSION
  const fsrc = 'plot (close > open) ? high : low';
  const fRef = emitDagWasm(dagOf(fsrc), { capacity: CAP });
  const fBare = emitDagWasm(dagOf(fsrc), { capacity: CAP, _disableCmpFusion: true });
  assert.deepEqual([fRef.fusedConds, fRef.fusedReads], [1, 1], 'témoin fusion : l\'émission de référence EST fusée (1 pose, 1 lecture)');
  assert.deepEqual([fBare.fusedConds, fBare.fusedReads], [0, 0], 'témoin fusion : la désarmée ne l\'est pas');
  const fc = compileDagWasm(dagOf(fsrc), { capacity: CAP });
  assert.ok(fc.ok, fc.ok ? '' : fc.error);
  assert.equal(sha(fc.mod.bytes), sha(fRef.bytes), '(I-a) compileDagWasm SERT la variante FUSÉE, à l\'octet');
  assert.notEqual(sha(fc.mod.bytes), sha(fBare.bytes), '(I-a) et JAMAIS la décodée');
  const fm = compileMergedDagWasm([dagOf(fsrc)], { capacity: CAP });
  assert.ok(fm.ok, fm.ok ? '' : fm.error);
  assert.equal(sha(fm.mod.bytes), sha(fRef.bytes), '(I-a) compileMergedDagWasm (mono-script = l\'émission solo) SERT la FUSÉE');
  // (b) levier DÉROULÉ (É-U) — le sha-lock voisin prouve que le seam AGIT ; ceci prouve que
  //     l'artefact SERVI est bien la variante déroulée (généralisation de B-F1)
  const usrc = 'plot wma(close, 14)';
  const uRef = emitDagWasm(dagOf(usrc), { capacity: CAP });
  const uBare = emitDagWasm(dagOf(usrc), { capacity: CAP, _disableUnroll: true });
  assert.equal(uRef.unrolledScans, 1, 'témoin déroulé : l\'émission de référence EST déroulée');
  assert.equal(uBare.unrolledScans, 0, 'témoin déroulé : la désarmée ne l\'est pas');
  const uc = compileDagWasm(dagOf(usrc), { capacity: CAP });
  assert.ok(uc.ok, uc.ok ? '' : uc.error);
  assert.equal(sha(uc.mod.bytes), sha(uRef.bytes), '(I-b) compileDagWasm SERT la variante DÉROULÉE, à l\'octet');
  assert.notEqual(sha(uc.mod.bytes), sha(uBare.bytes), '(I-b) et JAMAIS la non-déroulée');
  const um = compileMergedDagWasm([dagOf(usrc)], { capacity: CAP });
  assert.ok(um.ok, um.ok ? '' : um.error);
  assert.equal(sha(um.mod.bytes), sha(uRef.bytes), '(I-b) compileMergedDagWasm SERT la DÉROULÉE');

  // ── (II) ancrage par COMPTEURS — programme RÉALISTE (T1 le réécrit ⇒ l'ancrage byte ne
  //         s'applique pas) portant les DEUX leviers, sur les TROIS voies servies ──
  const rich = 'plot ((wma(close, 14) > sma(close, 20)) and (close > open)) ? high : low';
  const rc = compileDagWasm(dagOf(rich), { capacity: CAP });
  assert.ok(rc.ok, rc.ok ? '' : rc.error);
  assert.deepEqual([rc.unrolledScans, rc.fusedConds, rc.fusedReads], [1, 2, 2],
    '(II) SOLO servi : le dag est RÉÉCRIT par T1, et l\'artefact porte QUAND MÊME les 2 optimisations (1 scan déroulé, 2 cmps fusés, 2 lectures)');
  const rp = compileDagWasmPack(dagOf(rich), { capacity: CAP });
  assert.ok(rp.ok, rp.ok ? '' : rp.error);
  assert.deepEqual([rp.unrolledScans, rp.fusedConds, rp.fusedReads], [1, 2, 2], '(II) PACK servi (runtime) : idem');
  const rm = compileMergedDagWasm([dagOf(rich), dagOf('plot cci(close, 20)')], { capacity: CAP });
  assert.ok(rm.ok, rm.ok ? '' : rm.error);
  assert.deepEqual([rm.unrolledScans, rm.fusedConds, rm.fusedReads], [2, 2, 2],
    '(II) MERGÉ servi (PRODUCTION — dag remappé + CSE cross-script) : 2 scans déroulés (wma + cci), 2 cmps fusés, 2 lectures');
});

test('wasm — Q2 : attache depuis un Module PRÉCOMPILÉ ≡ attache depuis les octets, à l\'octet', () => {
  // le param precompiled (cache de modules P1.4) réutilise le NativeModule — les sorties
  // doivent être BIT-identiques au chemin octets, et le handle garde bytes (provenance)
  const data = mkHostile(128, 777);
  const src = 'plot bollinger(close, 10, 2)\nplot aroon(7)';
  const c = compileDagWasm(dagOf(src), { capacity: 128 });
  assert.ok(c.ok);
  const viaBytes = attachCompiledFlux(c.mod.bytes, c.mod.meta);
  assert.ok(viaBytes.ok);
  const wm = new WebAssembly.Module(c.mod.bytes);
  const viaModule = attachCompiledFlux(c.mod.bytes, c.mod.meta, undefined, undefined, wm);
  assert.ok(viaModule.ok);
  assert.equal(viaModule.mod.bytes, c.mod.bytes, 'le handle précompilé garde les octets (provenance)');
  const rA = viaBytes.mod.run(data), rB = viaModule.mod.run(data);
  assert.ok(rA.ok && rB.ok);
  for (let s = 0; s < rA.sinks.length; s++) {
    for (let cc = 0; cc < rA.sinks[s].columns.length; cc++) {
      const a = new BigUint64Array(rA.sinks[s].columns[cc].buffer, rA.sinks[s].columns[cc].byteOffset, rA.sinks[s].columns[cc].length);
      const b = new BigUint64Array(rB.sinks[s].columns[cc].buffer, rB.sinks[s].columns[cc].byteOffset, rB.sinks[s].columns[cc].length);
      for (let i = 0; i < a.length; i++) assert.equal(b[i], a[i], `précompilé ≡ octets : sink ${s} col ${cc} barre ${i}`);
    }
  }
  // un « Module » forgé jette à l'instanciation ⇒ RunError propre, jamais un throw
  const forged = attachCompiledFlux(c.mod.bytes, c.mod.meta, undefined, undefined, { not: 'a module' });
  assert.equal(forged.ok, false, 'Module forgé : rejet propre');
});

test('wasm — Q1 dirty-flag (P1.5) : jeton explicite ⇒ bitCopy sauté ; matrice du contrat', () => {
  // LE CONTRAT : même jeton FINI + même n ⇒ colonnes non re-copiées (preuve : une mutation
  // in-place SANS bump est INVISIBLE — c'est le comportement contractuel, pas un bug) ;
  // bump / jeton absent / non-fini / n≠ ⇒ copie (le miss est toujours-correct).
  const n = 96;
  const data = mkHostile(n, 4242);
  const src = 'plot ema(close, 9)\nplot highest(high, 5)';
  const u64c = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
  const colsOf = (r) => r.sinks.map((s) => s.columns.map((c) => c.slice()));
  const eqCols = (A, B, what) => {
    for (let s = 0; s < A.length; s++) for (let c = 0; c < A[s].length; c++) {
      const a = u64c(A[s][c]), b = u64c(B[s][c]);
      for (let i = 0; i < a.length; i++) assert.equal(a[i], b[i], `${what} : sink ${s} col ${c} barre ${i}`);
    }
  };
  const neqCols = (A, B, what) => {
    let d = false;
    for (let s = 0; s < A.length && !d; s++) for (let c = 0; c < A[s].length && !d; c++) {
      const a = u64c(A[s][c]), b = u64c(B[s][c]);
      for (let i = 0; i < a.length && !d; i++) d = a[i] !== b[i];
    }
    assert.ok(d, what);
  };
  const mk = () => { const c = compileDagWasm(dagOf(src), { capacity: n }); assert.ok(c.ok); return c.mod; };

  // (1) jeton 0 (FALSY — garde anti typeof-piège) : premier run copie, second SAUTE
  const A = mk();
  const r1 = A.run(data, 0); assert.ok(r1.ok);
  const base = colsOf(r1);
  const save = data.close[40];
  data.close[40] = save + 3.5; // mutation in-place SANS bump
  const r2 = A.run(data, 0); assert.ok(r2.ok);
  eqCols(colsOf(r2), base, 'même jeton 0 ⇒ skip (mutation invisible PAR CONTRAT)');
  // (2) bump ⇒ recopie, la mutation devient visible
  const r3 = A.run(data, 1); assert.ok(r3.ok);
  neqCols(colsOf(r3), base, 'bump de jeton ⇒ recopie, la mutation doit se voir');
  data.close[40] = save;
  // (3) jeton ABSENT ⇒ toujours copier (deux runs, mutation entre les deux)
  const B = mk();
  assert.ok(B.run(data).ok);
  data.close[41] += 1.25;
  const rB = B.run(data); assert.ok(rB.ok);
  const fresh = mk().run(data); assert.ok(fresh.ok);
  eqCols(colsOf(rB), colsOf(fresh), 'sans jeton : chaque run copie (≡ instance fraîche)');
  data.close[41] -= 1.25;
  // (4) jetons NON-FINIS ⇒ toujours copier
  for (const bad of [NaN, Infinity, -Infinity]) {
    const C = mk();
    assert.ok(C.run(data, bad).ok);
    data.close[42] += 2.5;
    const rC = C.run(data, bad); assert.ok(rC.ok);
    const want = mk().run(data); assert.ok(want.ok);
    eqCols(colsOf(rC), colsOf(want), `jeton ${bad} : copie systématique`);
    data.close[42] -= 2.5;
  }
  // (5) même jeton mais n DIFFÉRENT ⇒ copie (miss toujours-correct)
  const D2 = mk();
  const head = (k) => ({ time: data.time.subarray(0, k), open: data.open.subarray(0, k), high: data.high.subarray(0, k), low: data.low.subarray(0, k), close: data.close.subarray(0, k), volume: data.volume.subarray(0, k) });
  assert.ok(D2.run(head(50), 7).ok);
  data.close[20] += 0.75; // dans le préfixe déjà copié
  const rD = D2.run(head(60), 7); assert.ok(rD.ok);
  const wantD = mk().run(head(60)); assert.ok(wantD.ok);
  eqCols(colsOf(rD), colsOf(wantD), 'n≠ au même jeton : la copie doit voir la mutation');
  data.close[20] -= 0.75;
  // (6) skip ≡ copie à l'octet quand les données n'ont VRAIMENT pas bougé + restore neutre
  const E = mk();
  const e1 = E.run(data, 5); assert.ok(e1.ok);
  const e1cols = colsOf(e1); // P3.2 : fige e1 (VUES) AVANT restore/e2 — colsOf() slice, mais aliaserait la mémoire re-run s'il était appelé plus bas
  const snap = E.snapshot();
  E.restore(snap); // restore ne touche pas les colonnes — le skip reste valide
  const e2 = E.run(data, 5); assert.ok(e2.ok);
  eqCols(colsOf(e2), e1cols, 'skip ≡ copie à l\'octet (données inchangées, restore neutre)');
  // (7) un run SANS jeton INVALIDE le memo (lastCopy → null — revue A mutant d) : au
  // jeton re-présenté ensuite, il faut RE-COPIER. L'ordre est la clé du mutant : la
  // mutation vient APRÈS le run sans jeton — un memo survivant {5,n} skipperait et
  // servirait les colonnes d'AVANT la mutation (divergence), la copie honnête la voit.
  const G = mk();
  assert.ok(G.run(data, 5).ok); // memo {5, n}
  assert.ok(G.run(data).ok); // sans jeton : copie, memo → null
  // marqueur de copie : un close FINI (le corpus hostile sème NaN/±Inf — NaN+4.25 = NaN
  // serait un marqueur invisible ; l'indice 20 est un NaN brut forcé)
  const gi = data.close.findIndex((v, i) => i >= 30 && Number.isFinite(v));
  assert.ok(gi >= 30, 'corpus : un close fini existe au-delà de la barre 30');
  data.close[gi] += 4.25; // mutation POST-intermède (visible SEULEMENT si re-copie)
  const g3 = G.run(data, 5); assert.ok(g3.ok); // même jeton : DOIT copier (memo invalidé)
  const wantG = mk().run(data); assert.ok(wantG.ok);
  eqCols(colsOf(g3), colsOf(wantG), 'jeton re-présenté après un run sans jeton : RE-COPIE (memo invalidé)');
  data.close[gi] -= 4.25;
});

test('wasm — émission DÉTERMINISTE (in-process ×2 + cross-process) + pin binaryen (germe §7.4 rebuild)', () => {
  const src = '{macd, signal, hist} = macd(close)\nplot hist\nplot rsi(close, 14)\nplot close % 7\nplot math.log(close)';
  const sha = (b) => createHash('sha256').update(b).digest('hex');
  const e1 = emitDagWasm(dagOf(src), { capacity: 2048 });
  const e2 = emitDagWasm(dagOf(src), { capacity: 2048 });
  assert.ok(!('error' in e1) && !('error' in e2));
  assert.equal(sha(e1.bytes), sha(e2.bytes), 'émission in-process non déterministe');
  // process FRAIS : même source ⇒ mêmes octets (fonction pure de (dag, params, capacité))
  const here = fileURLToPath(new URL('.', import.meta.url));
  const script = `
    import { parseFlux } from '${here}parse.ts';
    import { lowerProgram } from '${here}ast.ts';
    import { inferProgram } from '${here}infer.ts';
    import { lowerToDag } from '${here}dag.ts';
    import { emitDagWasm } from '${here}wasm.ts';
    import { createHash } from 'node:crypto';
    const src = ${JSON.stringify(src)};
    const prog = lowerProgram(src, parseFlux(src).tree);
    const res = lowerToDag(prog, inferProgram(prog));
    const e = emitDagWasm(res.dag, { capacity: 2048 });
    if ('error' in e) throw new Error(e.error);
    console.log(createHash('sha256').update(e.bytes).digest('hex'));
  `;
  const out = execFileSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--input-type=module', '-e', script], { encoding: 'utf8' });
  assert.equal(out.trim(), sha(e1.bytes), 'émission cross-process non déterministe');
  // tripwire : la version de Binaryen fait partie des ENTRÉES de build (§7.4) — et la
  // DÉCLARATION (BINARYEN_PIN, limits.ts : manifeste + clé de cache L2) doit être la réalité
  const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../../../package.json', import.meta.url)), 'utf8'));
  assert.equal(pkg.dependencies.binaryen, '130.0.0', 'pin binaryen dérivé — re-prouver le spike + les gates avant de bouger');
  assert.equal(BINARYEN_PIN, pkg.dependencies.binaryen, 'BINARYEN_PIN (limits.ts) doit être LE pin réel de package.json');
});

test('wasm — Memory min=max EST l\'allocation (Q1) : grow impossible, largeur d\'état = plan A13', () => {
  const src = 'plot sma(close, 20)\nplot rsi(close, 14)\nplot close[3] + 0\nplot (close cross_up open) ? 1 : 0';
  const dag = dagOf(src);
  const mod = compile(src);
  // largeur du snapshot = header (barCount) + Σ cellules du plan (toutes résolues ici)
  const planned = dag.memPlan.statePerNode.reduce((s, x) => s + x.cells, 0);
  // + 6 cellules scratch barre-live (O4b É0 — queue d'état, inerte, dans le snapshot)
  assert.equal(mod.stateWidth, 1 + planned + 6 + 1, 'l\'allocation wasm ≠ le plan A13 (+ scratch É0 + barrière R6)');
  assert.equal(planned, 23 + 20 + 4 + 2, 'sma20=n+3, rsi14=n+6, delay3=n+1, cross=2');
  assert.ok(mod.layoutBytes <= mod.memoryBytes && mod.memoryBytes % 65536 === 0);
  // min=max : la mémoire ne peut JAMAIS croître (le plafond est l'allocation, pas un check)
  const mem = new WebAssembly.Instance(new WebAssembly.Module(mod.bytes), {
    detmath: { log: Math.log, exp: Math.exp, sin: Math.sin, cos: Math.cos, tan: Math.tan, atan: Math.atan, pow: Math.pow, atan2: Math.atan2, fmod: (a, b) => a % b },
  }).exports.memory;
  assert.equal(mem.buffer.byteLength, mod.memoryBytes);
  assert.throws(() => mem.grow(1), 'grow doit être impossible (min=max)');
});

test('wasm — la gate I7 MORD : un import det saboté d\'un LSB bloque la compilation', () => {
  const flip = (f) => (...xs) => {
    const v = f(...xs);
    if (v !== v || !Number.isFinite(v)) return v;
    const buf = new Float64Array(1); const u = new BigUint64Array(buf.buffer);
    buf[0] = v; u[0] ^= 1n; return buf[0];
  };
  const logSab = compileDagWasm(dagOf('plot math.log(close)'), { _imports: { log: flip(Math.log) } });
  assert.ok(!logSab.ok && /gate I7/.test(logSab.error), 'detLog saboté doit bloquer : ' + (logSab.ok ? 'PASSÉ !' : logSab.error));
  const fmodSab = compileDagWasm(dagOf('plot close % 7'), { _imports: { fmod: flip((a, b) => a % b) } });
  assert.ok(!fmodSab.ok && /gate I7/.test(fmodSab.error), 'fmod saboté doit bloquer');
  const powSab = compileDagWasm(dagOf('plot math.pow(close, 0.5)'), { _imports: { pow: flip(Math.pow) } });
  assert.ok(!powSab.ok && /gate I7/.test(powSab.error), 'detPow saboté doit bloquer');
  // et le POSITIF : les mêmes programmes avec les vrais imports passent
  assert.ok(compileDagWasm(dagOf('plot math.log(close)')).ok);
});

test('wasm — parité d\'erreurs avec l\'interpréteur (rejets nets, jamais un throw)', () => {
  // fn math hors-route det (irréaliste depuis la source : l'inférence la rejette avant —
  // on MUTE le dag pour atteindre la pré-validation) : même politique que runDag
  const sign = structuredClone(dagOf('plot math.abs(close - open)'));
  sign.nodes.find((n) => n.o.op === 'math').o.fn = 'sign';
  const cInterp = runDag(sign, mkData(50));
  const cWasm = compileDagWasm(sign);
  assert.ok(!cInterp.ok && !cWasm.ok);
  assert.equal(cWasm.error, cInterp.error, 'le message de rejet doit être LE MÊME des deux côtés');
  // longueur invalide à l'instanciation (override de knob hors plage entière)
  const knob = dagOf('plot sma(close, input(20))');
  const kid = knob.nodes.find((n) => n.o.op === 'input').id;
  const bad = compileDagWasm(knob, { inputs: new Map([[kid, 20.5]]) });
  assert.ok(!bad.ok && /invalide à l'instanciation/.test(bad.error));
  const badI = runDag(knob, mkData(50), new Map([[kid, 20.5]]));
  assert.ok(!badI.ok && bad.error === badI.error);
  // colonnes de longueurs INÉGALES : RunError propre, jamais un throw (pass-2)
  const modU = compile('plot ema(close, 3)', { capacity: 64 });
  const dU = mkData(50, 3);
  const short = mkData(30, 3);
  const uneq = modU.run({ ...dU, time: short.time });
  assert.ok(!uneq.ok && /longueurs inégales/.test(uneq.error), 'colonnes inégales = RunError propre');
  const uneqV = modU.run({ ...dU, volume: short.volume });
  assert.ok(!uneqV.ok, 'volume court = RunError propre aussi');
  // capacité : run au-delà = RunError propre ; advance au-delà = false
  const mod = compile('plot ema(close, 5)', { capacity: 1600 });
  const over = mod.run(mkData(mod.capacity + 1));
  assert.ok(!over.ok && /capacité/.test(over.error));
  mod.reset();
  const d1 = mkData(1, 5);
  const b = { time: d1.time[0], open: d1.open[0], high: d1.high[0], low: d1.low[0], close: d1.close[0], volume: d1.volume[0] };
  for (let i = 0; i < mod.capacity; i++) assert.ok(mod.advance(b));
  assert.equal(mod.advance(b), false, 'advance au-delà de la capacité doit rendre false');
  assert.equal(mod.bars(), mod.capacity);
});

test('wasm — revue pass-5 : totalité sur dags FORGÉS (API exportée) — rejet propre, jamais un throw', () => {
  // compileDagWasm/emitDagWasm sont des API exportées : la totalité F1 vaut aussi sur un
  // dag NE VENANT PAS de lowerToDag. Avant la garde, deps=-1/self-cycle atteignaient
  // l'oracle (TypeError interp) et delay<0 un offset négatif (RangeError bitCopy).
  const base = dagOf('plot ema(close, 5)\nplot close[3]');
  const forge = (mut) => {
    const d = structuredClone(base);
    mut(d);
    return d;
  };
  const cases = [
    ['dep négative', forge((d) => { d.nodes.find((n) => n.o.op === 'kernel').deps[0] = -1; })],
    ['self-cycle', forge((d) => { const k = d.nodes.find((n) => n.o.op === 'kernel'); k.deps[0] = k.id; })],
    ['avant-référence', forge((d) => { d.nodes[0].o = { op: 'neg' }; d.nodes[0].deps = [d.nodes.length - 1]; })],
    ['délai négatif', forge((d) => { d.nodes.find((n) => n.o.op === 'delay').o.n = -3; })],
    ['délai > N_max', forge((d) => { d.nodes.find((n) => n.o.op === 'delay').o.n = 10001; })],
    ['sink hors graphe', forge((d) => { d.sinks[0].deps[0] = 999; })],
    ['paramDep avant-référence', forge((d) => { const k = d.nodes.find((n) => n.o.op === 'kernel'); k.paramDeps[0] = d.nodes.length + 4; })],
    // revue Z7-F1 : un paramDep de kernel désignant un nœud NON const|input (ici la src) passait
    // validateDagShape puis crashait compileDagWasmPack — désormais rejeté « dag forgé »
    ['paramDep kernel non-const', forge((d) => { const k = d.nodes.find((n) => n.o.op === 'kernel'); const s = d.nodes.find((n) => n.o.op === 'src'); k.paramDeps[0] = s.id; })],
    // revue R2-Z7 : ARITÉ forgée d'un op scalaire pur — passait validateDagShape puis faisait
    // THROW runDag / DIVERGER makeLive. `delay` a 1 dep ; le muter en op à arité ≠ 1 doit rejeter.
    ['op arité fausse (bin 1-dep)', forge((d) => { d.nodes.find((n) => n.o.op === 'delay').o = { op: 'bin', o: '+' }; })],
    ['op arité fausse (select 1-dep)', forge((d) => { d.nodes.find((n) => n.o.op === 'delay').o = { op: 'select' }; })],
    ['op arité fausse (math 0-dep)', forge((d) => { const k = d.nodes.find((n) => n.o.op === 'kernel'); k.o = { op: 'math', fn: 'abs' }; k.deps = []; })],
    // R2-Z7 : arité étendue aux ops clock/cross + min kernel (delay a 1 dep ; cross en veut 2)
    ['op arité fausse (cross 1-dep)', forge((d) => { d.nodes.find((n) => n.o.op === 'delay').o = { op: 'cross', o: 'up' }; })],
    ['op arité fausse (kernel 0-dep)', forge((d) => { const k = d.nodes.find((n) => n.o.op === 'kernel'); k.deps = []; })],
    ['op arité fausse (bstart 0-dep)', forge((d) => { const k = d.nodes.find((n) => n.o.op === 'kernel'); k.o = { op: 'bstart', step: 3600, mon: false }; k.deps = []; })],
    ['ids non denses', forge((d) => { d.nodes[1].id = 7; })],
    // pass-6 : la PRÉSENCE structurelle aussi (les gardes de valeurs déréférençaient avant)
    ['o null', forge((d) => { d.nodes[1].o = null; })],
    ['o supprimé', forge((d) => { delete d.nodes[1].o; })],
    ['deps null', forge((d) => { d.nodes.find((n) => n.o.op === 'kernel').deps = null; })],
    ['paramDeps null', forge((d) => { d.nodes.find((n) => n.o.op === 'kernel').paramDeps = null; })],
    ['sink.deps null', forge((d) => { d.sinks[0].deps = null; })],
    ['nodes non-tableau', { nodes: null, sinks: [] }],
    ['nœud null', forge((d) => { d.nodes[0] = null; })],
  ];
  for (const [nm, dag] of cases) {
    let r;
    assert.doesNotThrow(() => { r = compileDagWasm(dag); }, `${nm} : throw non contrôlé`);
    assert.ok(!r.ok && /dag forgé/.test(r.error), `${nm} : rejet propre attendu — reçu ${r.ok ? 'ok' : r.error}`);
  }
  // et le dag LÉGAL de base compile toujours (la garde ne sur-rejette pas)
  const legal = compileDagWasm(base);
  assert.ok(legal.ok);
  // pass-6 : colonnes ABSENTES = RunError propre (la garde longueurs mordait sur courte, pas sur absente)
  const dd = mkData(30, 8);
  const noTime = legal.mod.run({ ...dd, time: undefined });
  assert.ok(!noTime.ok && /absentes|longueurs/.test(noTime.error), 'colonne absente = RunError propre');
  const noData = legal.mod.run(null);
  assert.ok(!noData.ok && /données absentes/.test(noData.error), 'data null = RunError propre');
  assert.throws(() => legal.mod.restore(null), /cellules/, 'restore(null) = throw CONTRÔLÉ (contrat documenté)');
  // pass-7 : advance était la 3e méthode du handle à toucher un objet appelant — la seule
  // sans garde (null jetait un TypeError BRUT) ; {} reste une barre na coercée (défini)
  assert.throws(() => legal.mod.advance(null), /advance : bar/, 'advance(null) = throw CONTRÔLÉ');
  assert.throws(() => legal.mod.advance('x'), /advance : bar/, 'advance(non-objet) = throw CONTRÔLÉ');
  legal.mod.reset();
  assert.equal(legal.mod.advance({}), true, 'advance({}) = barre na coercée (défini, pas un throw)');
  assert.equal(legal.mod.bars(), 1);
  // pass-6 (auto-audit owner) : les OPTS forgées aussi — capacity NaN passait CAP_MAX
  // (NaN > x = false → layout corrompu), inputs sans .get = TypeError au premier knob
  const knobDag = dagOf('plot sma(close, input(20, 5..50))');
  for (const [nm, opts, re] of [
    ['capacity NaN', { capacity: NaN }, /capacity/],
    ['capacity 100.5', { capacity: 100.5 }, /capacity/],
    ['capacity -3', { capacity: -3 }, /capacity/],
    ['inputs objet nu', { inputs: { 5: 7 } }, /Map/],
    ['data {}', { data: {} }, /BarData/],
    ['data close f32', { data: { ...mkData(10), close: new Float32Array(10) } }, /BarData/],
  ]) {
    let r;
    assert.doesNotThrow(() => { r = compileDagWasm(knobDag, opts); }, `${nm} : throw non contrôlé`);
    assert.ok(!r.ok && re.test(r.error), `${nm} : rejet propre attendu — reçu ${r.ok ? 'ok' : r.error}`);
  }
  // les opts LÉGALES passent toujours (pas de sur-rejet)
  assert.ok(compileDagWasm(knobDag, { capacity: 300, inputs: new Map(), data: mkData(60) }).ok);
});

test('wasm — knobs résolus au compile : mêmes octets que l\'interpréteur avec les MÊMES overrides + clamp', () => {
  const src = 'k = input(20, 5..50)\nplot sma(close, k)\nplot ema(close, input(9, 2..30))';
  const dag = dagOf(src);
  const ids = dag.nodes.filter((n) => n.o.op === 'input').map((n) => n.id);
  const data = mkData(300, 424);
  for (const overrides of [undefined, new Map([[ids[0], 7]]), new Map([[ids[0], 999], [ids[1], 3]])]) { // 999 → clampé à 50
    const oracle = runDag(dag, data, overrides);
    assert.ok(oracle.ok);
    const c = compileDagWasm(dag, { inputs: overrides, capacity: 300 });
    assert.ok(c.ok, c.ok ? '' : c.error);
    const cand = c.mod.run(data);
    assert.ok(cand.ok);
    assertColsEqual(oracle, cand, `overrides ${overrides ? [...overrides.values()] : 'défauts'}`);
  }
});

test('wasm — témoins fins : −0 à travers min/max (jamais f64.min natif) + ties de round + na littéral', () => {
  const n = 64;
  const data = mkData(n, 11);
  for (let i = 0; i < n; i += 4) data.close[i] = i % 8 ? -0 : 0; // ±0 alternés
  for (let i = 1; i < n; i += 4) data.close[i] = (i - n / 2) + 0.5; // demi-entiers ± (ties)
  const src = 'plot math.min(close, 0)\nplot math.max(close, 0)\nplot math.round(close)\nplot math.round(close - 0.5)\nplot nz(na, close)\nplot na ?? open';
  const dag = dagOf(src);
  const oracle = runDag(dag, data);
  assert.ok(oracle.ok);
  const c = compileDagWasm(dag, { capacity: n });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const cand = c.mod.run(data);
  assert.ok(cand.ok);
  assertColsEqual(oracle, cand, '−0/ties/na');
  // le témoin −0 est VIVANT : min(−0, +0) natif wasm rendrait −0 là où l'oracle rend +0
  const iMinusZero = data.close.findIndex((v) => Object.is(v, -0));
  assert.ok(iMinusZero >= 0);
  assert.ok(Object.is(oracle.sinks[0].columns[0][iMinusZero], 0), 'l\'oracle A8 min(−0, 0) = +0 (a<b faux ⇒ b)');
});

test('wasm — fuzz : compositions aléatoires seedées, gate + données fraîches, 0 divergence', () => {
  const rnd = mulberry(0xf0521);
  const KERNELS = [
    (p) => `ema(close, ${2 + (p % 40)})`, (p) => `sma(close, ${2 + (p % 30)})`,
    (p) => `wma(close, ${2 + (p % 15)})`, (p) => `rsi(close, ${2 + (p % 20)})`,
    (p) => `stdev(close, ${2 + (p % 12)})`, (p) => `sum(volume, ${1 + (p % 9)})`,
    (p) => `change(close, ${1 + (p % 6)})`, (p) => `highest(high, ${2 + (p % 8)})`,
    (p) => `lowest(low, ${2 + (p % 8)})`, () => 'cum(volume)',
    () => 'macd(close).hist', (p) => `bollinger(close, ${5 + (p % 20)}).upper`,
  ];
  const GLUE = [
    (a, b) => `${a} + ${b}`, (a, b) => `${a} - ${b}`, (a, b) => `${a} * 2 + ${b}`,
    (a, b) => `(${a} > ${b}) ? ${a} : ${b}`, (a, b) => `nz(${a}[2], ${b})`,
    (a, b) => `math.max(${a}, ${b})`, (a, b) => `(${a} cross_up ${b}) ? 1 : 0`,
    (a, b) => `math.abs(${a} - ${b})`, (a, b) => `${a} % 5 + ${b} % 3`,
  ];
  const fresh = mkHostile(320, 8181);
  // le générateur est AVEUGLE aux kinds : les combos dimensionnellement illégaux (rsi − volume
  // → ErrDim) sont écartés par l'inférence — on garde les 24 premiers programmes LÉGAUX.
  let kept = 0, tried = 0;
  while (kept < 24 && tried < 120) {
    tried++;
    const a = KERNELS[(rnd() * KERNELS.length) | 0]((rnd() * 100) | 0);
    const b = KERNELS[(rnd() * KERNELS.length) | 0]((rnd() * 100) | 0);
    const g = GLUE[(rnd() * GLUE.length) | 0](a, b);
    const src = `plot ${g}\nplot ${a}`;
    const { tree, errors } = parseFlux(src);
    if (errors.length) continue;
    const prog = lowerProgram(src, tree);
    const inf = inferProgram(prog);
    if (inf.diagnostics.some((d) => d.severity === 'error')) continue;
    const res = lowerToDag(prog, inf);
    if (!res.dag) continue;
    kept++;
    const c = compileDagWasm(res.dag, { capacity: 320 });
    assert.ok(c.ok, c.ok ? '' : `fuzz : ${src} → ${c.error}`);
    const oracle = runDag(res.dag, fresh);
    const cand = c.mod.run(fresh);
    assert.ok(oracle.ok && cand.ok);
    assertColsEqual(oracle, cand, `fuzz : ${g.slice(0, 60)}`);
  }
  assert.ok(kept >= 16, `trop peu de programmes légaux gardés (${kept}/24 en ${tried} essais)`);
});

// ═══ batteries exhaustives (bords & coins) ═══════════════════════════════════

/** jeux de données de bord pour un kernel de période p — trous DANS la graine,
 * trous APRÈS la graine (carry conservé), ±Inf-comme-trou, plat, na en dernière barre,
 * longueurs exactes p−1 / p / p+2 (les frontières d'émission), et n=0. */
function edgeDatasets(p) {
  const mk = (n, mut) => {
    const d = mkData(n, 7000 + p * 13 + n);
    if (mut) mut(d);
    return d;
  };
  const holes = (d, idxs) => { for (const i of idxs) { d.close[i] = NaN; d.volume[i] = NaN; } };
  return [
    ['n = p−1', mk(Math.max(0, p - 1))],
    ['n = p', mk(p)],
    ['n = p+2', mk(p + 2)],
    ['n = 0', mk(0)],
    ['trou DANS la graine', mk(4 * p + 8, (d) => holes(d, [2, 3]))],
    ['trou APRÈS la graine', mk(4 * p + 8, (d) => holes(d, [2 * p, 2 * p + 1]))],
    ['±Inf = trou', mk(4 * p + 8, (d) => { d.close[1] = Infinity; d.close[2 * p + 1] = -Infinity; d.volume[2 * p] = Infinity; })],
    ['plat', mk(4 * p + 8, (d) => { d.close.fill(123.25); })],
    ['na en dernière barre', mk(3 * p + 4, (d) => holes(d, [3 * p + 3]))],
  ];
}

test('wasm — matrice par-kernel aux BORNES : 12 kernels × 9 jeux de bord, batch + live, 0 divergence', () => {
  const P = 5;
  const KPROGS = [
    `plot ema(close, ${P})`, `plot sma(close, ${P})`, `plot wma(close, ${P})`,
    `plot rsi(close, ${P})`, `plot stdev(close, ${P})`, `plot sum(volume, ${P})`,
    `plot change(close, ${P})`, `plot highest(close, ${P})`, `plot lowest(close, ${P})`,
    'plot cum(volume)', 'plot macd(close, 3, 5, 2).hist\nplot macd(close, 3, 5, 2).signal',
    `b = bollinger(close, ${P})\nplot b\nfill b.upper .. b.lower`,
  ];
  const sets = edgeDatasets(P);
  for (const src of KPROGS) {
    const dag = dagOf(src);
    const mod = compile(src, { capacity: 4 * P + 8 });
    for (const [nm, data] of sets) {
      const oracle = runDag(dag, data);
      assert.ok(oracle.ok);
      const cand = mod.run(data);
      assert.ok(cand.ok, cand.ok ? '' : cand.error);
      assertColsEqual(oracle, cand, `${src.split('\n')[0]} [${nm}]`);
    }
    // les seams à ÉTAT sous le chemin live : trous en graine + ±Inf
    for (const nm of ['trou DANS la graine', '±Inf = trou']) {
      const data = sets.find((s) => s[0] === nm)[1];
      const oracle = runDag(dag, data);
      mod.reset();
      for (let i = 0; i < data.close.length; i++) {
        mod.advance({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
      }
      assertColsEqual(oracle, { sinks: mod.sinkColumns() }, `${src.split('\n')[0]} [${nm}, live]`);
    }
  }
});

test('wasm — Kleene COMPLET (9 combos runtime) + na runtime en cmp/select/not/nz/??', () => {
  const n = 48;
  const data = mkData(n, 4242);
  // colonnes SIGNAL runtime : t (vrai partout), f (faux), x (na — warm-up d'un délai > n).
  // NB : une cond −0 est INATTEIGNABLE depuis la source légale (les signals valent 0/1/na
  // par construction, gelé §3.2) — la sémantique −0 de select est couverte au niveau op
  // par le miroir exact f64.ne(c,0) ≡ cv !== 0 (faux pour −0 des deux côtés).
  const src = [
    't = close > 0', 'f = close < 0', 'x = close[200] > open', 'y = close + na',
    'plot (t and x) ? 1 : 0', 'plot (x and t) ? 1 : 0', 'plot (f and x) ? 1 : 0', 'plot (x and f) ? 1 : 0',
    'plot (t or x) ? 1 : 0', 'plot (x or t) ? 1 : 0', 'plot (f or x) ? 1 : 0', 'plot (x or f) ? 1 : 0',
    'plot (x and x) ? 1 : 0', 'plot (x or x) ? 1 : 0', 'plot (t and f) ? 1 : 0', 'plot (t or f) ? 1 : 0',
    'plot (y == y) ? 1 : 0', 'plot (y != close) ? 1 : 0', 'plot (y <= close) ? 1 : 0', 'plot (close < y) ? 1 : 0',
    'plot (not x) ? 1 : 0', 'plot (not f) ? 1 : 0',
    'plot x ? high : low', // cond na ⇒ na (jamais une branche)
    'plot y ?? open', 'plot nz(y, -1)', 'plot nz(y)',
  ].join('\n');
  const dag = dagOf(src);
  const oracle = runDag(dag, data);
  assert.ok(oracle.ok);
  const mod = compile(src, { capacity: n });
  const cand = mod.run(data);
  assert.ok(cand.ok);
  assertColsEqual(oracle, cand, 'Kleene/na');
  // sémantique épinglée (dernière barre, t=1 f=0 x=na y=na sûrs) :
  const v = (k) => oracle.sinks[k].columns[0][n - 1];
  assert.ok(Number.isNaN(v(0)), 'vrai AND na = na');
  assert.equal(v(2), 0, 'faux AND na = faux (Kleene court-circuit)');
  assert.equal(v(4), 1, 'vrai OR na = vrai (Kleene)');
  assert.ok(Number.isNaN(v(6)), 'faux OR na = na');
  assert.ok(Number.isNaN(v(12)), '(na == na) = na — JAMAIS vrai');
  assert.ok(Number.isNaN(v(18)), 'select à cond na = na');
  assert.equal(v(19), data.open[n - 1], 'na ?? open = open');
});

test('wasm — délais : chaîne [1][1], bornes exactes k/k−1, délai⟷kernel des deux côtés', () => {
  const data = mkHostile(120, 3131);
  for (const src of [
    'plot close[1][1]\nplot close[2]', // [1][1] ≡ [2] par valeurs — deux nœuds distincts
    'plot close[7]\nplot ema(close, 5)[3]\nplot ema(close[3], 5)',
    'plot close[119]\nplot close[120]', // k = n−1 (1 valeur émise) et k = n (aucune)
    'plot (nz(close[10], close) cross_up sma(close, 4)) ? high : 0',
  ]) {
    const dag = dagOf(src);
    const oracle = runDag(dag, data);
    assert.ok(oracle.ok);
    const mod = compile(src, { capacity: 120 });
    const cand = mod.run(data);
    assert.ok(cand.ok);
    assertColsEqual(oracle, cand, src.split('\n')[0]);
  }
  // [1][1] ≡ [2] par VALEURS (métamorphique)
  const d2 = dagOf('plot close[1][1]\nplot close[2]');
  const r = runDag(d2, data);
  assert.deepEqual([...r.sinks[0].columns[0]].map((x) => x !== x ? 'na' : x), [...r.sinks[1].columns[0]].map((x) => x !== x ? 'na' : x));
});

test('wasm — portabilité de checkpoint ENTRE instances (le replay engine-core) + idempotence + garde-fou', () => {
  const data = mkHostile(300, 909);
  const bar = (i) => ({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
  const src = 'plot ema(close, 10)\nplot rsi(close, 7)\nplot sum(volume, 5)\nplot close[4]';
  const dag = dagOf(src);
  const A = compile(src, { capacity: 300 });
  const full = A.run(data);
  assert.ok(full.ok);
  for (const sk of full.sinks) sk.columns = sk.columns.map((col) => col.slice()); // P3.2 : fige le run complet de A (VUES) — reset+advance×180 ci-dessous ré-écrivent les slots 0..179 ; la comparaison porte sur 180..299 (ne survivait que par non-chevauchement)
  A.reset();
  for (let i = 0; i < 180; i++) A.advance(bar(i));
  const snap = A.snapshot();
  // idempotence de la sérialisation : restore(snap) → snapshot() rend les MÊMES octets
  A.restore(snap);
  assert.deepEqual([...u64(A.snapshot())], [...u64(snap)], 'snapshot∘restore non idempotent');
  // portabilité : une SECONDE instance des mêmes octets reprend au checkpoint
  const B = compile(src, { capacity: 300 });
  B.restore(snap);
  assert.equal(B.bars(), 180);
  for (let i = 180; i < 300; i++) B.advance(bar(i));
  const colsB = B.sinkColumns();
  for (let s = 0; s < full.sinks.length; s++) {
    for (let c = 0; c < full.sinks[s].columns.length; c++) {
      const a = u64(full.sinks[s].columns[c]), b = u64(colsB[s].columns[c]);
      for (let i = 180; i < 300; i++) assert.equal(b[i], a[i], `instance B : sink ${s} col ${c} barre ${i}`);
    }
  }
  // snapshot à la barre 0 = l'état reset — restaurer puis avancer ≡ run frais
  A.reset();
  const snap0 = A.snapshot();
  const C = compile(src, { capacity: 300 });
  C.restore(snap0);
  for (let i = 0; i < 60; i++) C.advance(bar(i));
  const head = { time: data.time.subarray(0, 60), open: data.open.subarray(0, 60), high: data.high.subarray(0, 60), low: data.low.subarray(0, 60), close: data.close.subarray(0, 60), volume: data.volume.subarray(0, 60) };
  const fresh = A.run(head);
  assert.ok(fresh.ok);
  assertColsEqual(fresh, { sinks: C.sinkColumns() }, 'restore(état-0) ≡ frais');
  assert.throws(() => A.restore(new Float64Array(3)), /cellules/, 'restore de mauvaise largeur doit jeter');
});

test('wasm — revue pass-5 : la canonicalisation de sérialisation MORD (témoin AUTO-VALIDÉ à payload brut)', () => {
  // Le témoin précédent était VACANT (0 cellule NaN au point de snapshot — un mutant sans
  // canonicalisation passait TOUTE la suite). Celui-ci s'auto-valide : un payload NaN BRUT
  // au DERNIER close, injecté AU BIT et transporté par le chemin run() (bitCopy →
  // f64.load/store wasm, bit-préservants PAR SPEC — jamais advance(), dont la frontière
  // JS peut canonicaliser le payload : la leçon du spike). Après run(), la cellule prev du
  // rsi et prevA du cross PORTENT le payload ⇒ snapshot() DOIT rendre 0x7FF8…000 exact.
  const src = 'plot ema(close, 12)\nplot rsi(close, 14)\nplot (close cross_up open) ? 1 : 0';
  const mod = compile(src, { capacity: 64 });
  const wdata = mkData(50, 77);
  new BigUint64Array(wdata.close.buffer)[49] = 0x7ff8000000000001n; // payload non-canonique
  assert.ok(mod.run(wdata).ok);
  const uW = u64(mod.snapshot());
  const isNanBits = (b) => (b & 0x7ff0000000000000n) === 0x7ff0000000000000n && (b & 0x000fffffffffffffn) !== 0n;
  let nanSeen = 0;
  for (let i = 0; i < uW.length; i++) {
    if (isNanBits(uW[i])) {
      nanSeen++;
      assert.equal(uW[i], 0x7ff8000000000000n, `cellule ${i} : le payload brut a traversé la sérialisation`);
    }
  }
  // auto-validation : ≥ 2 cellules NaN VUES (prev rsi + prevA cross) — sans elles le témoin
  // serait vacant ; avec elles, une canonicalisation retirée rendrait …001 et l'égalité
  // ci-dessus ÉCHOUE (prouvé par mutant en contre-preuve hors-suite).
  assert.ok(nanSeen >= 2, `témoin VACANT (${nanSeen} cellule NaN) — l'injection doit atteindre prev (rsi) ET prevA (cross)`);
});

test('wasm — discipline d\'instance : run≡re-run (auto-reset), run après advance sale, n=0, comptabilité mémoire', () => {
  const src = 'plot ema(close, 9)\nplot stdev(close, 6)\nmark close cross_down open';
  const mod = compile(src, { capacity: 256 });
  const data = mkHostile(256, 2468);
  const r1 = mod.run(data);
  assert.ok(r1.ok);
  for (const sk of r1.sinks) sk.columns = sk.columns.map((col) => col.slice()); // P3.2 : fige r1 (VUES) AVANT le re-run qui écrase la mémoire
  const r2 = mod.run(data); // run() se reset — mêmes octets exigés
  assert.ok(r2.ok);
  assertColsEqual(r1, r2, 're-run');
  // run après un état SALE (advances non resetés) : identique aussi
  mod.advance({ time: 1, open: 2, high: 3, low: 1, close: 2.5, volume: 9 });
  const r3 = mod.run(data);
  assert.ok(r3.ok);
  assertColsEqual(r1, r3, 'run après advance sale');
  // n = 0 : colonnes vides, ok
  const empty = mkData(0);
  const r0 = mod.run(empty);
  assert.ok(r0.ok);
  for (const s of r0.sinks) for (const c of s.columns) assert.equal(c.length, 0);
  // comptabilité : layout = état + (6 + colonnes) × capacité × 8 ; pages = ceil
  const K = new Set(dagOf(src).sinks.flatMap((k) => k.deps)).size;
  assert.equal(mod.layoutBytes, mod.stateWidth * 8 + (6 + K) * mod.capacity * 8);
  assert.equal(mod.memoryBytes, Math.ceil(mod.layoutBytes / 65536) * 65536);
});

test('wasm — CSE multi-sinks (une colonne partagée par 4 sinks), records nus éclatés, dédup de champs homonymes', () => {
  const data = mkHostile(200, 6543);
  for (const src of [
    'x = ema(close, 5)\nplot x\nplot x + 1\nmark x > open\nalert x cross_up open "a"\nassert x >= 0 "p"',
    'plot macd(close)\nplot macd(close).macd', // nu (ligne) + proj CSE du même nœud
    'plot bollinger(close, 5)', // record NU ⇒ éclaté en 3 colonnes nommées
    '{upper} = bollinger(close, 7)\nplot upper\nplot bollinger(close, 7).lower', // destructure + proj, même kernel CSE
    'plot bollinger(close, 5).upper, bollinger(close, 9).upper', // homonymes dans UN plot
  ]) {
    const dag = dagOf(src);
    const oracle = runDag(dag, data);
    assert.ok(oracle.ok);
    const mod = compile(src, { capacity: 200 });
    const cand = mod.run(data);
    assert.ok(cand.ok);
    assertColsEqual(oracle, cand, src.split('\n')[0]);
    // les métadonnées de sinks traversent à l'identique (s, label, kinds, names)
    for (let s = 0; s < dag.sinks.length; s++) {
      assert.equal(cand.sinks[s].s, dag.sinks[s].s);
      assert.equal(cand.sinks[s].label, dag.sinks[s].label);
      assert.deepEqual(cand.sinks[s].names, dag.sinks[s].names);
    }
  }
});

test('wasm — la gate MORD sur CHAQUE import det (sabotage un-par-un) et ne mord PAS sur l\'identité', () => {
  const flip = (f) => (...xs) => {
    const v = f(...xs);
    if (v !== v || !Number.isFinite(v)) return v;
    const buf = new Float64Array(1); const w = new BigUint64Array(buf.buffer);
    buf[0] = v; w[0] ^= 1n; return buf[0];
  };
  const cases = [
    ['exp', 'plot math.exp(close / 10000)'],
    ['sin', 'plot math.sin(close / 100)'],
    ['cos', 'plot math.cos(close / 100)'],
    ['tan', 'plot math.tan(close / 1000)'],
    ['atan', 'plot math.atan(close / 100)'],
    ['atan2', 'plot math.atan2(close - open, high - low)'],
  ];
  for (const [fn, src] of cases) {
    const sab = compileDagWasm(dagOf(src), { _imports: { [fn]: flip(Math[fn]) } });
    assert.ok(!sab.ok && /gate I7/.test(sab.error), `${fn} saboté doit bloquer`);
  }
  // pas de faux positif : un wrapper IDENTITÉ des routines det RÉELLES passe (l'oracle
  // appelle detExp/detSin — le candidat route les mêmes valeurs ⇒ mêmes octets)
  const strictId = compileDagWasm(dagOf('plot math.exp(close / 10000)\nplot math.sin(close / 100)'), {
    _imports: { exp: (x) => detExp(x), sin: (x) => detSin(x) },
  });
  assert.ok(strictId.ok, strictId.ok ? '' : 'wrapper identité des routines det réelles doit passer : ' + strictId.error);
});

// ═══ FIREWALL HÉRITÉ des étapes 2-3 (les témoins tueurs de mutations, re-exécutés en
// DIFFÉRENTIEL interp↔wasm) — la suite de l'interpréteur a mordu ~50 mutations en 18
// passes ; chaque vecteur prouvé ici re-contraint le backend WASM à l'octet. ═══════════

function diffBoth(src, data, { live = true, inputs } = {}) {
  const dag = dagOf(src);
  const oracle = runDag(dag, data, inputs);
  assert.ok(oracle.ok, oracle.ok ? '' : oracle.error);
  const c = compileDagWasm(dag, { capacity: data.close.length, inputs });
  assert.ok(c.ok, c.ok ? '' : `${src.split('\n')[0]} → ${c.error}`);
  const cand = c.mod.run(data);
  assert.ok(cand.ok, cand.ok ? '' : cand.error);
  assertColsEqual(oracle, cand, src.split('\n')[0]);
  if (live) {
    c.mod.reset();
    for (let i = 0; i < data.close.length; i++) {
      c.mod.advance({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
    }
    assertColsEqual(oracle, { sinks: c.mod.sinkColumns() }, src.split('\n')[0] + ' (live)');
  }
  return oracle;
}

test('wasm — firewall hérité 1/3 : stdev (annulation-de-glissement, clamp vv<0 AUTO-VALIDÉ, P×magnitudes)', () => {
  // le vecteur minimal du relecteur étape-3 pass-2 : l'arrondi GLISSÉ à l'index 2 est LA
  // différence observable (un 2-passes frais diverge) — porté tel quel
  const D3 = mkData(3, 1);
  D3.close.set([985985752.5210828, 1000000000, 999999850.0989237]);
  diffBoth('plot stdev(close, 2)', D3);
  // clamp vv<0 (étape-3 pass-4, témoin auto-validé : SES données atteignent vv<0 pré-clamp)
  const n = 60, P = 4;
  const DC = mkData(n, 5);
  for (let i = 0; i < n; i++) DC.close[i] = 1 + (i % 13) * 1e-10;
  DC.close[20] = 1e6; // le pic entre puis SORT de la fenêtre → annulation Q−S²/P
  let c0 = 0, S = 0, Q = 0, anch = -1, hit = false;
  for (let i = P - 1; i < n; i++) {
    const st = i + 1 - P;
    if (anch < 0 || i - anch >= P) {
      c0 = DC.close[i]; S = 0; Q = 0;
      for (let j = st; j <= i; j++) { const d = DC.close[j] - c0; S += d; Q += d * d; }
      anch = i;
    } else {
      const d = DC.close[i] - c0; S += d; Q += d * d;
      const e = DC.close[st - 1] - c0; S -= e; Q -= e * e;
    }
    if (Q - (S * S) / P < 0) hit = true;
  }
  assert.ok(hit, 'témoin VALIDE : vv pré-clamp < 0 atteint sur ces données');
  diffBoth('plot stdev(close, 4)', DC);
  // balayage P∈{2,3,5} × magnitudes pathologiques (l'arrondi glissé porté, batch — 4000 barres)
  for (const [mag, seed] of [[8.4e6, 11], [1e-3, 13], [1e9, 17]]) {
    const D = mkData(4000, seed);
    for (let i = 0; i < 4000; i++) D.close[i] = (D.close[i] / 4321.5) * mag;
    diffBoth('plot stdev(close, 2)\nplot stdev(close, 3)\nplot stdev(close, 5)\nplot wma(close, 9)', D, { live: false });
  }
});

test('wasm — firewall hérité 2/3 : rsi plat→50, monotone→100, REPRISE-SUR-TROU ; ±Inf=trou+récupération ; ancres×trous', () => {
  // rsi marché PLAT → 50 (branche l<1e-15 ∧ g<1e-15)
  const DF = mkData(60, 3);
  DF.close.fill(42.5);
  const oF = diffBoth('plot rsi(close, 14)', DF);
  assert.equal(oF.sinks[0].columns[0][40], 50, 'plat = 50');
  // rsi MONOTONE → 100 (l = 0 exact)
  const DM = mkData(60, 9);
  for (let i = 0; i < 60; i++) DM.close[i] = 10 + i * 0.5;
  const oM = diffBoth('plot rsi(close, 14)', DM);
  assert.equal(oM.sinks[0].columns[0][50], 100, 'monotone = 100');
  // rsi reprise-sur-trou POST-graine (étape-3 pass-11 : le seul kernel à carry non-témoigné live)
  const DR = mkData(80, 21);
  DR.close[30] = NaN; DR.close[31] = NaN; DR.close[50] = NaN;
  diffBoth('plot rsi(close, 7)\nplot ema(close, 7)', DR);
  // ±Inf = TROU (récupération après) — le motif na suit les natifs, live ≡ batch (pass-1 étape 2)
  const DI = mkData(40, 7);
  DI.close[10] = Infinity; DI.close[25] = -Infinity;
  const oI = diffBoth('plot ema(close, 5)\nplot sma(close, 5)\nplot bollinger(close, 5).middle\nplot change(close, 1)\nplot cum(close)', DI);
  assert.ok(Number.isFinite(oI.sinks[0].columns[0][39]), 'ema récupère après le trou Inf');
  assert.ok(Number.isNaN(oI.sinks[3].columns[0][11]), 'change : Inf = trou (design, ≠ momentum natif)');
  // cadence d'ancre × trous (étape-3 pass-6) : trous posés SUR et AUTOUR des frontières d'ancre
  const DA = mkData(120, 33);
  for (const i of [4, 5, 9, 10, 14, 19, 20, 21, 39, 40, 41, 59, 80]) DA.close[i] = NaN;
  diffBoth('plot sma(close, 5)\nplot sum(close, 5)\nplot stdev(close, 5)', DA);
});

test('wasm — firewall hérité 3/3 : branches de round (−0.3→−0, ties, −0), cross à ÉGALITÉ, clamp lo/NaN d\'input', () => {
  const D = mkData(24, 15);
  const oR = diffBoth('plot math.round(close * 0 - 0.3)\nplot math.round(close * 0 + 2.5)\nplot math.round(close * 0 + 3.5)\nplot math.round(close * 0 * -1)', D);
  assert.ok(Object.is(oR.sinks[0].columns[0][3], -0), 'round(−0.3) = −0 (f64.nearest)');
  assert.equal(oR.sinks[1].columns[0][3], 2, 'round(2.5) = 2 (tie-to-even)');
  assert.equal(oR.sinks[2].columns[0][3], 4, 'round(3.5) = 4 (tie-to-even)');
  assert.ok(Object.is(oR.sinks[3].columns[0][3], -0), 'round(−0) = −0');
  // cross à ÉGALITÉ exacte (étape-3 pass-10) : px==py PUIS x>y = franchissement ; x==y au
  // contact = PAS un franchissement ; na dans la paire = na
  const DX = mkData(12, 44);
  DX.close.set([1, 2, 2, 3, 1, 1, 5, 4, NaN, 4, 6, 6]);
  DX.open.set([1, 2, 2, 2, 1, 1, 4, 4, 4, 4, 5, 6]);
  const oX = diffBoth('plot (close cross_up open) ? 1 : 0\nplot (close cross_down open) ? 1 : 0', DX);
  assert.equal(oX.sinks[0].columns[0][3], 1, 'égalité(2,2) puis 3>2 = franchissement');
  assert.equal(oX.sinks[0].columns[0][11], 0, 'toucher l\'égalité (6,6) n\'est PAS franchir');
  assert.ok(Number.isNaN(oX.sinks[0].columns[0][9]), 'na dans la paire précédente = na');
  // clamp BAS d'input (étape-3 pass-10 : lo aussi, pas que hi) + NaN rejeté à l'instanciation
  const dagK = dagOf('plot sma(close, input(20, 5..50))');
  const kid = dagK.nodes.find((n) => n.o.op === 'input').id;
  const d300 = mkData(300, 88);
  const below = compileDagWasm(dagK, { inputs: new Map([[kid, 2]]), capacity: 300 });
  const at5 = compileDagWasm(dagK, { inputs: new Map([[kid, 5]]), capacity: 300 });
  assert.ok(below.ok && at5.ok);
  assertColsEqual(below.mod.run(d300), at5.mod.run(d300), '2 clampé à lo=5');
  const nanLen = compileDagWasm(dagK, { inputs: new Map([[kid, NaN]]) });
  const nanInterp = runDag(dagK, d300, new Map([[kid, NaN]]));
  assert.ok(!nanLen.ok && !nanInterp.ok && nanLen.error === nanInterp.error, 'NaN : rejet identique des 2 moteurs');
  // bollinger mult VIVANT : 2.5 ≠ 2 (les deux compiles produisent des octets ≠)
  const b25 = diffBoth('plot bollinger(close, 20, 2.5).upper', d300, { live: false });
  const b2 = diffBoth('plot bollinger(close, 20).upper', d300, { live: false });
  assert.notDeepEqual([...b25.sinks[0].columns[0]], [...b2.sinks[0].columns[0]], 'mult 2.5 ≠ 2');
});

test('wasm — firewall hérité : TOUS les programmes des suites interp/i6 closes, en différentiel sur 2 jeux', () => {
  const PORTED = [
    '{macd, signal, hist} = macd(close)\nplot macd\nplot signal\nplot hist',
    '{upper, middle, lower} = bollinger(close, 20)\nplot middle\nplot upper - lower',
    'plot (close cross_up open) ? 1 : 0\nplot (close cross_down open) ? 1 : 0',
    'plot bollinger(close, 20, 2.5).upper', 'plot bollinger(close, 20).upper',
    'plot change(close, 5)\nplot change(close, 1)',
    'plot close + 0\nplot ema(close, 5)', 'plot close[1] + 0',
    'plot cum(close)\nplot highest(close, 4)\nplot lowest(close, 4)',
    'plot ema(close, 10)\nplot rsi(close, 14)\nplot sma(close, 20)',
    'plot ema(close, 20)\nplot close < open ? close/0*0 : close', // NaN par division, les 2 branches
    'plot ema(close, 20)\nplot sma(close, 14)\nplot wma(close, 9)\nplot rsi(close, 14)',
    'plot ema(close, 5)\nplot sma(close, 5)\nplot bollinger(close, 5).middle',
    'plot sma(close, input(20, 5..50))', 'plot sma(close, input(20))',
    'plot stdev(close, 20)\n{upper, middle, lower} = bollinger(close, 20)\nplot upper\nplot middle\nplot lower',
    'g = close[1]\np = close > g\nq = nz(g, close)\nr = (close > 0) or (g > 0)\ns = close cross_up g\nplot g\nplot q\nmark p\nmark s',
    'plot math.max(close[1], open)\nplot math.min(close[1], open)\nplot (close cross_down open) ? 1 : 0\nplot close % 100\nplot hl2 + hlc3 + ohlc4',
  ];
  const walk = mkData(300, 42);
  const dentelle = mkData(300, 58);
  for (let i = 0; i < 300; i += 7) dentelle.close[i] = NaN;
  dentelle.close[100] = NaN; dentelle.close[101] = NaN; dentelle.close[102] = NaN;
  for (const src of PORTED) {
    diffBoth(src, walk, { live: false });
    diffBoth(src, dentelle, { live: false });
  }
});

test('wasm — optimize OBLIGATOIRE : jambe O0 ≡ O3 explicite (§7.1 « optimisé ≡ référence ») + taille réduite', () => {
  // le pipeline épinglé (O3/shrink0/fastMath(false)/MVP) est re-validé par la gate à
  // CHAQUE compilation ; cette jambe compare EN PLUS le module optimisé au module de
  // RÉFÉRENCE non-optimisé, à l'octet des sinks, sur données hostiles — la translation-
  // validation « référence vs optimisé » de §7.1, distincte de « interp vs optimisé ».
  const data = mkHostile(400, 20260703);
  const det = { log: detLog, exp: detExp, sin: detSin, cos: detCos, tan: detTan, atan: detAtan, pow: detPow, atan2: detAtan2, fmod: (a, b) => a % b };
  for (const src of [
    'plot ema(close, 20)\nplot rsi(close, 14)\nplot close % 7',
    '{macd, signal, hist} = macd(close)\nplot hist\nplot bollinger(close, 20, 2.5).upper\nplot math.log(close)',
    'plot stdev(close, 9)\nplot math.round(close)\nplot (close cross_up open) ? highest(high, 5) : lowest(low, 5)',
    // #14b G : le sous-graphe couleur OKLab (mix ~240 nœuds, pow/cbrt) = le code le PLUS sujet à
    // ré-association flottante → verrouille explicitement O0≡O3 sur le canal couleur d'un plot.
    'plot close { color: mix(rgb(0, 0, 255), rgb(255, 0, 0), (close - low) / (high - low)) }',
  ]) {
    const dag = dagOf(src);
    const o3 = emitDagWasm(dag, { capacity: 400 });
    const o0 = emitDagWasm(dag, { capacity: 400, _noOptimize: true });
    assert.ok(!('error' in o3) && !('error' in o0));
    assert.ok(o3.bytes.length < o0.bytes.length, `O3 doit réduire (${o3.bytes.length} vs ${o0.bytes.length})`);
    const inst = (bytes) => {
      const ex = new WebAssembly.Instance(new WebAssembly.Module(bytes), { detmath: det }).exports;
      const cols = [data.time, data.open, data.high, data.low, data.close, data.volume];
      const cap = o3.capacity;
      for (let k = 0; k < 6; k++) {
        new BigUint64Array(ex.memory.buffer, o3.layout.barBase + k * cap * 8, 400)
          .set(new BigUint64Array(cols[k].buffer, cols[k].byteOffset, 400));
      }
      assert.equal(ex.run(400), 0);
      return o3.layout.uniqueDeps.map((d) => new BigUint64Array(ex.memory.buffer, o3.layout.colBase.get(d), 400).slice());
    };
    const a = inst(o3.bytes), b = inst(o0.bytes);
    for (let c = 0; c < a.length; c++) {
      for (let i = 0; i < 400; i++) assert.equal(a[c][i], b[c][i], `${src.split('\n')[0]} : O3 ≠ O0 col ${c} barre ${i}`);
    }
  }
});

test('wasm — revue pass-1 : le corpus de gate ATTEINT vv<0 (clamp stdev) à TOUTE période résolue — auto-validation', () => {
  // le finding pass-1 : sans la zone M quasi-constante piquée, un module SANS le clamp
  // vv<0 passait la gate à la plupart des périodes (dont stdev(close, 20) par défaut).
  // Preuve de couverture : la récurrence shift-origin de RÉFÉRENCE atteint Q−S²/P < 0
  // sur une fenêtre ENTIÈREMENT finie, dans le corpus, pour chaque période du balayage —
  // donc l'oracle y émet le clamp (0/valeur) là où un mutant sans clamp émet NaN ⇒ la
  // gate discrimine par construction.
  const reaches = (close, P) => {
    let c = 0, S = 0, Q = 0, fin = 0, anch = -1;
    for (let i = P - 1; i < close.length; i++) {
      const st = i + 1 - P;
      if (anch < 0 || i - anch >= P) {
        c = Number.isFinite(close[i]) ? close[i] : 0; S = 0; Q = 0; fin = 0;
        for (let j = st; j <= i; j++) { const x = close[j]; if (Number.isFinite(x)) { const d = x - c; S += d; Q += d * d; fin++; } }
        anch = i;
      } else {
        const xi = close[i]; if (Number.isFinite(xi)) { const d = xi - c; S += d; Q += d * d; fin++; }
        const xo = close[st - 1]; if (Number.isFinite(xo)) { const d = xo - c; S -= d; Q -= d * d; fin--; }
      }
      if (fin >= P && Q - (S * S) / P < 0) return true;
    }
    return false;
  };
  const sweep = [];
  for (let p = 2; p <= 30; p++) sweep.push(p);
  sweep.push(40, 64, 100, 128, 200, 333, 500, 1000, 10000);
  for (const p of sweep) {
    const corpus = buildGateCorpus(Math.max(p, 2));
    assert.ok(reaches(corpus.close, p), `vv<0 JAMAIS atteint à P=${p} — le clamp stdev serait hors-gate`);
    if (p <= 30) assert.ok(reaches(corpus.high, p), `vv<0 jamais atteint sur HIGH à P=${p}`);
  }
});

test('wasm — revue pass-2 : le corpus ATTEINT les bras constants de rsiVal (50, 100) ET interrompt une graine en cours, à toute période', () => {
  // les SŒURS du finding pass-1 : (a) rsiVal plat→50 / monotone→100 jamais émis pour p≥6
  // (mutant 50→51 passait la gate à rsi(14)) ; (b) aucune graine interrompue AVEC PROGRÈS
  // (0<run<p) pour p≤256 — un mutant gardant le progrès de graine sur trou passait aussi.
  // Auto-validation par la récurrence de RÉFÉRENCE (miroir kRsi/kEma) sur le corpus.
  const audit = (close, P) => {
    let flat50 = 0, mono100 = 0, interrupted = 0;
    let seedEnd = -1, run = 0;
    for (let i = 0; i < close.length && seedEnd < 0; i++) {
      if (Number.isFinite(close[i])) { if (++run > P) seedEnd = i; }
      else { if (run > 0 && run <= P) interrupted++; run = 0; }
    }
    if (seedEnd < 0) return { flat50, mono100, interrupted };
    let g = 0, l = 0;
    for (let i = seedEnd - P + 1; i <= seedEnd; i++) {
      const ch = close[i] - close[i - 1];
      if (ch > 0) g += ch; else l += -ch;
    }
    let aG = g / P, aL = l / P;
    const arm = (gv, lv) => { if (lv < 1e-15) { if (gv < 1e-15) flat50++; else mono100++; } };
    arm(aG, aL);
    for (let i = seedEnd + 1; i < close.length; i++) {
      if (!Number.isFinite(close[i]) || !Number.isFinite(close[i - 1])) continue;
      const ch = close[i] - close[i - 1];
      aG = (aG * (P - 1) + (ch > 0 ? ch : 0)) / P;
      aL = (aL * (P - 1) + (ch < 0 ? -ch : 0)) / P;
      arm(aG, aL);
    }
    return { flat50, mono100, interrupted };
  };
  const sweep = [2, 3, 5, 6, 9, 14, 20, 26, 50, 100, 200, 1000, 10000];
  for (const p of sweep) {
    const corpus = buildGateCorpus(Math.max(p, 2));
    const a = audit(corpus.close, p);
    assert.ok(a.flat50 >= 1, `bras plat→50 JAMAIS émis à P=${p} (mutant 50→51 hors-gate)`);
    assert.ok(a.mono100 >= 1, `bras monotone→100 JAMAIS émis à P=${p} (mutant 100→99 hors-gate)`);
    if (p >= 2) assert.ok(a.interrupted >= 1, `graine JAMAIS interrompue avec progrès à P=${p} (mutant sans-reset hors-gate)`);
  }
  // 4e sœur (pass-3) : la graine du corpus MIXTE est DÉSÉQUILIBRÉE (g ≠ l, max ≥ 1e-15)
  // à toute période — le split gain/perte de la graine et le pushCount deviennent
  // observables (le corpus principal sème PLAT — bras 50 ; multi-run, pas de compromis).
  const seedGL = (close, P) => {
    let seedEnd = -1, run = 0;
    for (let i = 0; i < close.length && seedEnd < 0; i++) {
      if (Number.isFinite(close[i])) { if (++run > P) seedEnd = i; } else run = 0;
    }
    assert.ok(seedEnd >= 0, `graine mixte jamais complétée à P=${P}`);
    let g = 0, l = 0;
    for (let i = seedEnd - P + 1; i <= seedEnd; i++) {
      const ch = close[i] - close[i - 1];
      if (ch > 0) g += ch; else l += -ch;
    }
    return { g, l };
  };
  for (const p of sweep) {
    const mixed = buildMixedSeedCorpus(Math.max(p, 2));
    const { g, l } = seedGL(mixed.close, p);
    assert.ok(Math.max(g, l) >= 1e-15 && g !== l, `graine mixte NON déséquilibrée à P=${p} (g=${g}, l=${l}) — swap de graine hors-gate`);
  }
  // et la gate DÉCLARE la passe mixte
  const mod = compile('plot rsi(close, 14)');
  assert.ok(mod.gate.mixedBars >= 14 + 30, 'passe graine-mixte absente du rapport de gate');
});

test('wasm — period=1 sur tous les kernels fenêtrés + period=10000 (N_max) : gate adaptée, mémoire exacte', () => {
  const data = mkHostile(96, 1357);
  const src1 = 'plot ema(close, 1)\nplot sma(close, 1)\nplot wma(close, 1)\nplot rsi(close, 1)\nplot stdev(close, 1)\nplot sum(volume, 1)\nplot change(close, 1)\nplot highest(close, 1)\nplot lowest(close, 1)\nplot bollinger(close, 1).upper';
  const dag1 = dagOf(src1);
  const oracle = runDag(dag1, data);
  assert.ok(oracle.ok);
  const m1 = compile(src1, { capacity: 96 });
  const cand = m1.run(data);
  assert.ok(cand.ok);
  assertColsEqual(oracle, cand, 'period=1');
  // N_max : le corpus de gate S'ADAPTE (≥ maxLen + marge) — la graine du kernel est ATTEINTE
  const big = compile('plot sma(close, 10000)\nplot close[10000]');
  assert.ok(big.gate.bars >= 10000 + 512, `gate ${big.gate.bars} barres — doit couvrir la graine de sma(10000)`);
  assert.equal(big.stateWidth, 1 + 10003 + 10001 + 6 + 1, 'sma(10000)=n+3 + delay(10000)=n+1 + header + scratch É0 + barrière R6');
});

// ── optimiseur §7.1 (M0) : gate, fallback O0 + optDiag, ABI ids-O0 ───────────
// La table de prod T1_RULES est VIDE en M0 — ces tests INJECTENT des règles (_optRules)
// pour prouver la plomberie : la gate attrape une règle menteuse (fallback O0 servi),
// une règle correcte change les octets émis, et toutes les surfaces publiques (inputs,
// knobs[].id, paramCells.inputId) restent exprimées dans les ids du dag d'ENTRÉE.

const OPT_MUL1 = {
  name: 'mul-one',
  why: 'IEEE-754 : x×1 = x pour tout x (finis, ±0, ±Inf, NaN canonicalisé pareil).',
  rewrite(v, b) {
    if (v.node.o.op !== 'bin' || v.node.o.o !== '*') return null;
    const l = b.nodeAt(v.deps[0]), r = b.nodeAt(v.deps[1]);
    if (r.o.op === 'const' && r.o.v === 1) return v.deps[0];
    if (l.o.op === 'const' && l.o.v === 1) return v.deps[1];
    return null;
  },
};
const OPT_LIAR = {
  name: 'liar',
  why: 'témoin : réécriture FAUSSE (x*1 → 42) — la gate DOIT l’attraper.',
  rewrite(v, b) {
    if (v.node.o.op !== 'bin' || v.node.o.o !== '*') return null;
    const r = b.nodeAt(v.deps[1]);
    return r.o.op === 'const' && r.o.v === 1 ? b.cst(42, { from: v.node.from, to: v.node.to }) : null;
  },
};

test('wasm opt — règle MENTEUSE : la gate attrape, le fallback sert les octets O0 + optDiag', () => {
  const src = 'plot close * 1';
  const dag = dagOf(src);
  const c = compileDagWasm(dag, { _optRules: [OPT_LIAR] });
  assert.ok(c.ok, c.ok ? '' : c.error);
  assert.match(c.optDiag, /gate/, 'optDiag présent (optimiseur écarté par la gate)');
  const c0 = compileDagWasm(dagOf(src), { optLevel: 0 }); // référence : compile SANS optimiseur
  assert.ok(c0.ok);
  assert.equal(c0.optDiag, undefined);
  assert.deepEqual([...c.mod.bytes], [...c0.mod.bytes], 'le module SERVI est byte-identique au O0');
  const data = mkData(64, 4321);
  const out = c.mod.run(data);
  const oracle = runDag(dag, data);
  assert.ok(out.ok && oracle.ok);
  assertColsEqual(oracle, out, 'fallback O0 : la sémantique servie est la référence');
  // S5-A OBS-2 : le maxLen (P4-F4) doit dire VRAI sur la voie FALLBACK aussi — un mutant
  // « maxLen: 0 » y était équivalent-produit uniquement parce que le refus M1 du writer
  // précède toute lecture ; l'API brute, elle, est un contrat (kernel ⇒ maxLen ≠ 0 ici).
  const ck = compileDagWasm(dagOf('plot sma(close, 14) * 1'), { _optRules: [OPT_LIAR] });
  assert.ok(ck.ok, ck.ok ? '' : ck.error);
  assert.match(ck.optDiag, /gate/, 'même voie fallback (la règle mord le *1)');
  assert.equal(ck.maxLen, 14, 'maxLen résolu porté par la voie fallback (P4-F4, toutes voies)');
});

test('wasm opt — règle CORRECTE (x*1→x) : gate verte, octets = émission du dag OPTIMISÉ', () => {
  const src = 'plot ema(close, 20) * 1';
  const dag = dagOf(src);
  const c = compileDagWasm(dag, { _optRules: [OPT_MUL1] });
  assert.ok(c.ok, c.ok ? '' : c.error);
  assert.equal(c.optDiag, undefined, 'aucun fallback');
  // les octets servis = l'émission du dag optimisé (pas celle du O0)
  const r = optimizeDag(dag, { rules: [OPT_MUL1] });
  assert.equal(r.changed, true);
  const eOpt = emitDagWasm(r.dag, { capacity: c.mod.capacity });
  assert.ok(!('error' in eOpt));
  assert.deepEqual([...c.mod.bytes], [...eOpt.bytes], 'octets = émission(dag-opt)');
  const eO0 = emitDagWasm(dag, { capacity: c.mod.capacity });
  assert.notDeepEqual([...c.mod.bytes], [...eO0.bytes], 'et ≠ émission(dag-O0)');
  // sémantique servie ≡ référence interp(dag-O0)
  const data = mkHostile(200, 20260705);
  const out = c.mod.run(data);
  const oracle = runDag(dag, data);
  assert.ok(out.ok && oracle.ok);
  assertColsEqual(oracle, out, 'wasm-opt ≡ interp-O0');
});

test('wasm opt — inputs (mode const) : les réglages restent keyed ids-O0 à travers l’opt', () => {
  const src = 'n = input(20, 5..50)\nplot sma(close, n) * 1';
  const dag = dagOf(src);
  const knobId = dag.nodes.find((n) => n.o.op === 'input').id;
  const inputs = new Map([[knobId, 30]]);
  const c = compileDagWasm(dag, { inputs, _optRules: [OPT_MUL1] });
  assert.ok(c.ok, c.ok ? '' : c.error);
  assert.equal(c.optDiag, undefined);
  const data = mkData(128, 999);
  const out = c.mod.run(data);
  const oracle = runDag(dag, data, inputs); // la référence au MÊME réglage (ids O0)
  assert.ok(out.ok && oracle.ok);
  assertColsEqual(oracle, out, 'sma(·,30) via id-O0 traduit');
});

test('wasm opt — règle en PANNE (throw) : optimiseur écarté, O0 servi + optDiag', () => {
  const boom = { name: 'boom', why: 'témoin', rewrite() { throw new Error('kaboom'); } };
  const c = compileDagWasm(dagOf('plot close * 1'), { _optRules: [boom] });
  assert.ok(c.ok, c.ok ? '' : c.error);
  assert.match(c.optDiag, /écarté/, 'panne remontée en optDiag');
  assert.match(c.optDiag, /kaboom/);
});

test('wasm opt — optLevel 0 : bypass strict ; le DÉFAUT (table T1) optimise désormais', () => {
  const src = 'plot close * 1';
  const c = compileDagWasm(dagOf(src), { optLevel: 0, _optRules: [OPT_MUL1] });
  assert.ok(c.ok);
  assert.equal(c.optDiag, undefined);
  const c0 = compileDagWasm(dagOf(src), { optLevel: 0 });
  assert.ok(c0.ok);
  assert.deepEqual([...c.mod.bytes], [...c0.mod.bytes], 'octets O0 stricts (bypass ≡ bypass)');
  const cT1 = compileDagWasm(dagOf(src), {}); // défaut M1 : mul-one MORD sur close*1
  assert.ok(cT1.ok);
  assert.equal(cT1.optDiag, undefined, 'T1 gaté sans fallback');
  assert.notDeepEqual([...cT1.mod.bytes], [...c0.mod.bytes], 'le défaut T1 émet le dag optimisé');
});

test('wasm opt — PACK : knobs[].id et setParams restent en ids-O0 à travers l’opt (sweep vert)', () => {
  const src = 'n = input(20, 5..50)\nplot sma(close, n) * 1';
  const dag = dagOf(src);
  const knobId = dag.nodes.find((nd) => nd.o.op === 'input').id;
  const { compileDagWasmPack } = wasmMod;
  const p = compileDagWasmPack(dag, { _optRules: [OPT_MUL1] });
  assert.ok(p.ok, p.ok ? '' : p.error);
  assert.equal(p.optDiag, undefined, 'aucun fallback');
  assert.ok(p.sweep >= 1, 'sweep gaté');
  assert.equal(p.knobs.length, 1);
  assert.equal(p.knobs[0].id, knobId, 'le schéma de knobs parle en ids du dag d’ENTRÉE');
  assert.equal(p.mod.paramInputIds()[0], knobId, 'paramCells.inputId réécrit en id-O0');
  // un réglage par id-O0 opère à travers le module optimisé, bit-identique à l'oracle O0
  const combo = new Map([[knobId, 25]]);
  const data = mkData(160, 24680);
  p.mod.setParams(combo);
  const out = p.mod.run(data);
  const oracle = runDag(dag, data, combo);
  assert.ok(out.ok && oracle.ok);
  assertColsEqual(oracle, out, 'pack-opt : setParams(id-O0) ≡ interp(dag-O0)');
});

test('wasm — psar knobs à valeurs NON-défaut : setParams ≡ interp(inputs), à l’octet (revue A NIT)', () => {
  // le gate I7 interne n'exécute les knobs qu'à leur DÉFAUT — ici on prouve le chemin runtime
  // pValF (lecture mémoire du bloc de params) sur les 3 scalaires FREE, à des valeurs ≠ défaut.
  const { compileDagWasmPack } = wasmMod;
  const dag = dagOf('plot parabolicSar(input(0.02), input(0.03), input(0.25))');
  const ids = dag.nodes.filter((nd) => nd.o.op === 'input').map((nd) => nd.id);
  assert.equal(ids.length, 3, '3 knobs distincts (défauts distincts — pas de CSE)');
  const pk = compileDagWasmPack(dag);
  assert.ok(pk.ok, pk.ok ? '' : pk.error);
  const data = mkData(300, 47);
  for (const combo of [[0.04, 0.01, 0.35], [0.01, 0.09, 0.12], [0.05, 0.05, 0.5]]) {
    const m = new Map(ids.map((id, k) => [id, combo[k]]));
    pk.mod.setParams(m);
    const out = pk.mod.run(data);
    const oracle = runDag(dag, data, m);
    assert.ok(out.ok && oracle.ok, `combo ${combo}`);
    assertColsEqual(oracle, out, `psar knobs ${combo.join('/')}`);
  }
});

test('wasm — klinger FIXTURES KERNEL (cm-inexact / cm=0 / plateau) : interp ≡ wasm ≡ interp-live à l\'octet (revue E)', () => {
  // les 3 fixtures adverses du kernel kvf vivaient en interp SEUL : le mutant « cm===0 →
  // |cm|<1e-9 » appliqué au wasm OU au live SEUL survivait (le corpus I7 aléatoire n'arme
  // jamais cm ∈ (0, ε)). Ici chaque fixture traverse les 3 moteurs, comparés À L'OCTET.
  const mkFix = (n, fill) => {
    const d = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
    for (let i = 0; i < n; i++) { d.time[i] = 1700000000 + i * 60; fill(d, i); }
    return d;
  };
  const dmsCm = [0.3, -(0.1 + 0.2), 0.3, -(0.1 + 0.2), 0.3, -(0.1 + 0.2), 0.5, 0.5, 0.5, 0.5];
  const FIXTURES = [
    ['cm-inexact (annulation ~e-17)', mkFix(10, (d, i) => { d.low[i] = 0; d.high[i] = dmsCm[i]; d.open[i] = d.close[i] = 100 + i * 50; d.volume[i] = 1000; })],
    ['cm=0 dégénéré (high==low)', mkFix(20, (d, i) => { d.low[i] = 250; d.high[i] = 250; d.open[i] = d.close[i] = 100 + ((i * 37) % 90); d.volume[i] = 500 + i; })],
    ['plateau hlc exact', mkFix(12, (d, i) => { d.low[i] = 100; d.high[i] = 101; d.open[i] = d.close[i] = 100 + (i === 5 ? 4 : i); d.volume[i] = 1; })],
  ];
  const src = 'plot klingerOscillator(2, 3)';
  for (const [nm, data] of FIXTURES) {
    const dag = dagOf(src);
    const oracle = runDag(dag, data);
    assert.ok(oracle.ok, nm);
    const mod = compile(src, { capacity: 64 });
    const w = mod.run(data);
    assert.ok(w.ok, nm + ' (wasm)');
    assertColsEqual(oracle, w, `${nm} : interp ≡ wasm`);
    const lv = makeLive(dag); // succès = l'engine DIRECT ; erreur = { ok: false, error }
    assert.ok(!('ok' in lv), nm + ' (live) : ' + ('ok' in lv ? lv.error : ''));
    for (let i = 0; i < data.close.length; i++) lv.advance({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
    assertColsEqual(oracle, { sinks: lv.sinkColumns() }, `${nm} : interp ≡ interp-live`);
    // SENTINELLE d'armement (revue F — jumelle de celle d'interp.test) : la fixture cm-inexact
    // n'est discriminante QUE si l'annulation ~e-17 est armée (kvo ~1e20) — un drift des dms
    // la rendrait décorative en silence (les 3 moteurs s'accorderaient sur du non-adverse)
    if (nm.startsWith('cm-inexact')) {
      const mx = Math.max(...Array.from(oracle.sinks[0].columns[0], (v) => (v === v ? Math.abs(v) : 0)));
      assert.ok(mx > 1e10, `SENTINELLE : cm-inexact doit être ARMÉE (max|kvo|=${mx})`);
    }
  }
});

test('wasm — stdErrorBands FIXTURE CANCELLATION (prix 1e8) : interp ≡ wasm ≡ interp-live à l\'octet (revue A — leçon klinger)', () => {
  // le mutant « SSE par forme-moments » mono-moteur serait invisible au corpus I7 (prix ~100 :
  // moments ≡ direct à ~1e-12) — la fixture 1e8 l'arme et traverse LES 3 MOTEURS à l'octet.
  const data = { time: new Float64Array(60), open: new Float64Array(60), high: new Float64Array(60), low: new Float64Array(60), close: new Float64Array(60), volume: new Float64Array(60) };
  for (let i = 0; i < 60; i++) {
    const v = 1e8 + Math.sin(i * 1.7) * 0.5;
    data.time[i] = 1700000000 + i * 60; data.open[i] = v; data.high[i] = v; data.low[i] = v; data.close[i] = v; data.volume[i] = 100;
  }
  const src = 'plot stdErrorBands(close, 10, 2)';
  const dag = dagOf(src);
  const oracle = runDag(dag, data);
  assert.ok(oracle.ok);
  const mod = compile(src, { capacity: 64 });
  const wres = mod.run(data);
  assert.ok(wres.ok);
  assertColsEqual(oracle, wres, 'cancellation 1e8 : interp ≡ wasm');
  const lv = makeLive(dag);
  assert.ok(!('ok' in lv), 'live : ' + ('ok' in lv ? lv.error : ''));
  for (let i = 0; i < 60; i++) lv.advance({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
  assertColsEqual(oracle, { sinks: lv.sinkColumns() }, 'cancellation 1e8 : interp ≡ interp-live');
  // SENTINELLE : régime armé (SE fini ≪ prix)
  let armed = 0;
  for (let i = 0; i < 60; i++) { const u = oracle.sinks[0].columns[0][i]; const se = u - 1e8; if (u === u && Number.isFinite(se) && Math.abs(se) > 1e-3 && Math.abs(se) < 1e3) armed++; }
  assert.ok(data.close[0] >= 1e7, 'SENTINELLE : magnitude 1e8 porteuse (revue C)');
  assert.ok(armed >= 10, `SENTINELLE : cancellation ARMÉE strictement (armed=${armed})`);
  // NIT revue C : la dégradation stderr(close, 2) (÷0 → Inf/NaN) est byte-cohérente TRI-MOTEURS
  const dag2 = dagOf('plot stderr(close, 2)');
  const o2 = runDag(dag2, data);
  const m2 = compile('plot stderr(close, 2)', { capacity: 64 });
  const w2 = m2.run(data);
  assert.ok(o2.ok && w2.ok);
  assertColsEqual(o2, w2, 'stderr p=2 dégénéré : interp ≡ wasm');
  const lv2 = makeLive(dag2);
  assert.ok(!('ok' in lv2));
  for (let i = 0; i < 60; i++) lv2.advance({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
  assertColsEqual(o2, { sinks: lv2.sinkColumns() }, 'stderr p=2 dégénéré : interp ≡ interp-live');
});

test('wasm — stdErrorBands knobs NON-défaut : setParams ≡ interp(inputs), à l\'octet (3 colonnes, sx/sx2/dd re-dérivés)', () => {
  const { compileDagWasmPack } = wasmMod;
  const dag = dagOf('plot stdErrorBands(close, input(21, 3..100), input(2, 0..10))');
  const ids = dag.nodes.filter((nd) => nd.o.op === 'input').map((nd) => nd.id);
  assert.equal(ids.length, 2, '2 knobs');
  const pk = compileDagWasmPack(dag);
  assert.ok(pk.ok, pk.ok ? '' : pk.error);
  const data = mkData(300, 47);
  for (const combo of [[3, 0.5], [10, 1.5], [100, 10]]) {
    const mp = new Map(ids.map((id, k) => [id, combo[k]]));
    pk.mod.setParams(mp);
    const out = pk.mod.run(data);
    const oracle = runDag(dag, data, mp);
    assert.ok(out.ok && oracle.ok, `combo ${combo}`);
    assertColsEqual(oracle, out, `seb knobs ${combo.join('/')}`);
  }
});

test('wasm — klinger knobs NON-défaut : setParams ≡ interp(inputs), à l\'octet (2 colonnes du record)', () => {
  const { compileDagWasmPack } = wasmMod;
  const dag = dagOf('plot klingerOscillator(input(34, 2..100), input(55, 2..100), input(13, 2..50))');
  const ids = dag.nodes.filter((nd) => nd.o.op === 'input').map((nd) => nd.id);
  assert.equal(ids.length, 3, '3 knobs');
  const pk = compileDagWasmPack(dag);
  assert.ok(pk.ok, pk.ok ? '' : pk.error);
  const data = mkData(300, 47);
  for (const combo of [[10, 21, 5], [55, 34, 13], [2, 100, 2]]) {
    const mp = new Map(ids.map((id, k) => [id, combo[k]]));
    pk.mod.setParams(mp);
    const out = pk.mod.run(data);
    const oracle = runDag(dag, data, mp);
    assert.ok(out.ok && oracle.ok, `combo ${combo}`);
    assertColsEqual(oracle, out, `klinger knobs ${combo.join('/')}`);
  }
});

test('wasm — fisher knob période NON-défaut : setParams ≡ interp(inputs), à l\'octet', () => {
  const { compileDagWasmPack } = wasmMod;
  const dag = dagOf('plot fisher(input(9, 2..40))');
  const knobId = dag.nodes.find((nd) => nd.o.op === 'input').id;
  const pk = compileDagWasmPack(dag);
  assert.ok(pk.ok, pk.ok ? '' : pk.error);
  const data = mkData(300, 47);
  for (const v of [2, 13, 40]) {
    const mp = new Map([[knobId, v]]);
    pk.mod.setParams(mp);
    const out = pk.mod.run(data);
    const oracle = runDag(dag, data, mp);
    assert.ok(out.ok && oracle.ok, `p=${v}`);
    assertColsEqual(oracle, out, `fisher knob p=${v}`);
  }
});

test('wasm — mcginleyDynamic knob période NON-défaut : setParams ≡ interp(inputs), à l\'octet (initCell runtime)', () => {
  const { compileDagWasmPack } = wasmMod;
  const dag = dagOf('plot mcginleyDynamic(close, input(14, 1..60))');
  const knobId = dag.nodes.find((nd) => nd.o.op === 'input').id;
  const pk = compileDagWasmPack(dag);
  assert.ok(pk.ok, pk.ok ? '' : pk.error);
  const data = mkData(300, 47);
  for (const v of [1, 7, 60]) {
    const mp = new Map([[knobId, v]]);
    pk.mod.setParams(mp);
    const out = pk.mod.run(data);
    const oracle = runDag(dag, data, mp);
    assert.ok(out.ok && oracle.ok, `p=${v}`);
    assertColsEqual(oracle, out, `mcg knob p=${v}`);
  }
});

test('wasm — kama knob période NON-défaut : setParams ≡ interp(inputs), à l\'octet', () => {
  const { compileDagWasmPack } = wasmMod;
  const dag = dagOf('plot kama(close, input(10, 2..60))');
  const knobId = dag.nodes.find((nd) => nd.o.op === 'input').id;
  const pk = compileDagWasmPack(dag);
  assert.ok(pk.ok, pk.ok ? '' : pk.error);
  const data = mkData(300, 47);
  for (const v of [2, 21, 60]) {
    const mp = new Map([[knobId, v]]);
    pk.mod.setParams(mp);
    const out = pk.mod.run(data);
    const oracle = runDag(dag, data, mp);
    assert.ok(out.ok && oracle.ok, `p=${v}`);
    assertColsEqual(oracle, out, `kama knob p=${v}`);
  }
});

test('wasm — alma/hammingMa knobs à valeurs NON-défaut : setParams ≡ interp(inputs), à l\'octet (E2 : la table se RE-pose au reset)', () => {
  const { compileDagWasmPack } = wasmMod;
  const dag = dagOf('plot alma(close, input(9, 2..50), input(0.85, 0..1), input(6, 0.1..50))\nplot hammingMa(close, input(20, 2..60))');
  const ids = dag.nodes.filter((nd) => nd.o.op === 'input').map((nd) => nd.id);
  assert.equal(ids.length, 4, '4 knobs distincts');
  const pk = compileDagWasmPack(dag);
  assert.ok(pk.ok, pk.ok ? '' : pk.error);
  const data = mkData(300, 47);
  for (const combo of [[14, 0.5, 3, 7], [2, 0, 0.1, 2], [50, 1, 50, 60]]) {
    const mp = new Map(ids.map((id, k) => [id, combo[k]]));
    pk.mod.setParams(mp);
    const out = pk.mod.run(data);
    const oracle = runDag(dag, data, mp);
    assert.ok(out.ok && oracle.ok, `combo ${combo}`);
    assertColsEqual(oracle, out, `winw knobs ${combo.join('/')}`);
  }
});

const OPT_NEGNEG = {
  name: 'neg-neg',
  why: 'IEEE-754 : la négation est un flip du bit de signe, involutive (±0/±Inf/NaN compris).',
  rewrite(v, b) {
    if (v.node.o.op !== 'neg') return null;
    const d = b.nodeAt(v.deps[0]);
    return d.o.op === 'neg' ? d.deps[0] : null;
  },
};

test('wasm opt — PACK, input DÉCALÉ : knobIdBack réécrit vraiment (finding pass-1 LOW)', () => {
  // Le test PACK nominal avait remap(input)===input.id ⇒ un knobIdBack identité passait.
  // Ici la neg-chain morte DÉCALE l'id de l'input sous opt : knobs[].id et paramInputIds()
  // doivent parler en ids-O0 quand même, et un réglage par id-O0 doit opérer, bit-exact.
  const src = 'plot -(-(-(-(-(-close)))))\nn = input(20, 5..50)\nplot sma(close, n)';
  const dag = dagOf(src);
  const knobId = dag.nodes.find((nd) => nd.o.op === 'input').id;
  const rr = optimizeDag(dag, { rules: [OPT_NEGNEG] });
  assert.equal(rr.changed, true);
  assert.notEqual(rr.remap.get(knobId), knobId, 'précondition : l’id du knob BOUGE sous opt');
  const { compileDagWasmPack } = wasmMod;
  const p = compileDagWasmPack(dag, { _optRules: [OPT_NEGNEG] });
  assert.ok(p.ok, p.ok ? '' : p.error);
  assert.equal(p.optDiag, undefined, 'aucun fallback');
  assert.equal(p.knobs[0].id, knobId, 'knobs[].id en id-O0 malgré le décalage');
  assert.equal(p.mod.paramInputIds()[0], knobId, 'paramCells.inputId en id-O0');
  const combo = new Map([[knobId, 33]]);
  const data = mkData(140, 13579);
  p.mod.setParams(combo);
  const out = p.mod.run(data);
  const oracle = runDag(dag, data, combo);
  assert.ok(out.ok && oracle.ok);
  assertColsEqual(oracle, out, 'setParams(id-O0 décalé) ≡ interp(dag-O0)');
});

test('wasm opt — compileDagWasm(dag forgé/null) : RunError PROPRE, jamais un throw (garde de forme en tête)', () => {
  for (const forged of [null, undefined, { nodes: null, sinks: [] }, {}]) {
    const c = compileDagWasm(forged, { _optRules: [OPT_MUL1] });
    assert.equal(c.ok, false, 'RunError attendu');
    assert.match(c.error, /forgé/);
    const c2 = compileDagWasm(forged); // sans règles (chemin M0)
    assert.equal(c2.ok, false);
    assert.match(c2.error, /forgé/);
  }
});

test('wasm — le corpus de gate ATTEINT les régimes SUBNORMAL et NEAR-OVERFLOW (auto-validation zone N)', () => {
  // finding pass-B : sans ces régimes, les mensonges multi-arrondi étaient invisibles.
  // Miroir du test vv<0 : la propriété de couverture est assertée, pas supposée.
  const corpus = buildGateCorpus(14);
  let sub = 0, over = 0;
  for (const col of [corpus.close, corpus.volume]) {
    for (let i = 0; i < col.length; i++) {
      const a = Math.abs(col[i]);
      if (a > 0 && a < 2.2250738585072014e-308) sub++; // dénormal strict
      if (Number.isFinite(col[i]) && a >= Number.MAX_VALUE / 8) over++;
    }
  }
  assert.ok(sub >= 8, `≥8 subnormaux dans close/volume (${sub})`);
  assert.ok(over >= 8, `≥8 near-overflow dans close/volume (${over})`);
  // et la longueur du corpus est INCHANGÉE (cap/octets émis stables — invariant M0)
  const { gateCorpusLength } = wasmMod;
  assert.equal(corpus.close.length, gateCorpusLength(14));
});

test('wasm opt — les 3 menteuses MULTI-ARRONDI (pass-B) sont désormais ATTRAPÉES (fallback O0)', () => {
  // (x*0.5)*2→x, (x/2)*2→x, (x*2)/2→x : fausses UNIQUEMENT aux subnormaux/overflow — la
  // zone N les démasque ; le module servi est le O0 byte-identique + optDiag présent.
  const mulBy = (node, b, depIdx, val) => {
    const d = b.nodeAt(node.deps ? node.deps[depIdx] : -1);
    return d && d.o.op === 'const' && d.o.v === val;
  };
  const lieOuter = (innerOp, innerC, outerOp, outerC) => ({
    name: `lie-${innerOp}${innerC}-${outerOp}${outerC}`,
    why: 'témoin pass-B : multi-arrondi, faux aux subnormaux/overflow SEULEMENT',
    rewrite(v, b) {
      if (v.node.o.op !== 'bin' || v.node.o.o !== outerOp) return null;
      const l = b.nodeAt(v.deps[0]), r = b.nodeAt(v.deps[1]);
      if (!(r.o.op === 'const' && r.o.v === outerC)) return null;
      if (!(l.o.op === 'bin' && l.o.o === innerOp)) return null;
      const lr = b.nodeAt(l.deps[1]);
      if (!(lr.o.op === 'const' && lr.o.v === innerC)) return null;
      return l.deps[0]; // « (x innerOp innerC) outerOp outerC = x » — MENSONGE aux extrêmes
    },
  });
  const cases = [
    ['plot (close * 0.5) * 2', lieOuter('*', 0.5, '*', 2)],
    ['plot (close / 2) * 2', lieOuter('/', 2, '*', 2)],
    ['plot (close * 2) / 2', lieOuter('*', 2, '/', 2)],
  ];
  for (const [src, rule] of cases) {
    const dag = dagOf(src);
    const c = compileDagWasm(dag, { _optRules: [rule] });
    assert.ok(c.ok, c.ok ? '' : `${src} : ${c.error}`);
    assert.match(c.optDiag ?? '', /gate/, `${src} : la gate DOIT attraper (zone N)`);
    const c0 = compileDagWasm(dagOf(src), {});
    assert.deepEqual([...c.mod.bytes], [...c0.mod.bytes], `${src} : octets servis = O0`);
  }
});

test('M3b-1 (§9.4) — locals du step = pic A13, pas N : chaîne de 60 maillons ⇒ une poignée de slots', () => {
  // chaîne gauche-associative : chaque maillon meurt au suivant ⇒ pic ~2-3 slots pour 60+ nœuds
  const L = ['p1 = close + close'];
  for (let k = 2; k <= 60; k++) L.push(`p${k} = p${k - 1} + close`);
  L.push('plot p60');
  const dag = dagOf(L.join('\n'));
  assert.ok(dag.nodes.length >= 60, `dag inattendu (${dag.nodes.length} nœuds)`);
  const c = compileDagWasm(dag, { capacity: 64 });
  assert.ok(c.ok, c.ok ? '' : c.error);
  // preuve par le binaire : le vecteur de locals de $step (params exclus) ≪ N
  const mod = binaryen.readBinary(c.mod.bytes);
  const wat = mod.emitText();
  mod.dispose();
  const step = wat.slice(wat.indexOf('(func $step'), wat.indexOf('(func $step') + 2000);
  const locals = [...step.matchAll(/\(local \$?\S+ f64\)/g)].length;
  assert.ok(locals <= 12, `step déclare ${locals} locals f64 — le partage de slots n'a pas eu lieu (attendu ≤ 12 pour un pic ~3)`);
  // et le module tourne juste (le gate I7 l'a déjà prouvé à la compile)
  assert.equal(c.mod.gate.sinkColumns >= 1, true);
});

test('M3b-1 — verifyA13Plan : plans forgés refusés (vol de slot, hors-bornes, taille), plan réel accepté', () => {
  const dag = dagOf('plot sma(close, 5) + ema(close, 3)');
  const plan = planMemory(dag.nodes, dag.sinks);
  assert.deepEqual(verifyA13Plan(dag.nodes, dag.sinks, plan), { ok: true }, 'plan réel');
  // vol : tous les nœuds sur le slot 0 — le premier lecteur d'une valeur écrasée hurle
  const stolen = { valueSlots: 1, slotOf: dag.nodes.map(() => 0), stateCells: plan.stateCells, statePerNode: plan.statePerNode };
  const rv = verifyA13Plan(dag.nodes, dag.sinks, stolen);
  assert.equal(rv.ok, false);
  assert.match(rv.error, /plan A13 violé/);
  // hors-bornes
  const oob = { ...plan, slotOf: plan.slotOf.map((s, i) => (i === 0 ? plan.valueSlots + 3 : s)) };
  assert.equal(verifyA13Plan(dag.nodes, dag.sinks, oob).ok, false);
  // taille incohérente
  assert.equal(verifyA13Plan(dag.nodes, dag.sinks, { ...plan, slotOf: plan.slotOf.slice(1) }).ok, false);
});

test('M3b-1 — le slot d\'un PARAM de kernel vit jusqu\'à son kernel (paramDeps vérifiés)', () => {
  const dag = dagOf('plot sma(close, 21)');
  const plan = planMemory(dag.nodes, dag.sinks);
  const kn = dag.nodes.find((n) => n.o.op === 'kernel');
  const pd = kn.paramDeps[0];
  // forge : le slot du param volé par un nœud émis AVANT le kernel mais APRÈS le param
  const thief = dag.nodes.find((n) => n.id > pd && n.id < kn.id && n.id !== pd);
  if (thief) {
    const forged = { ...plan, slotOf: plan.slotOf.map((s, i) => (i === thief.id ? plan.slotOf[pd] : s)) };
    const r = verifyA13Plan(dag.nodes, dag.sinks, forged);
    assert.equal(r.ok, false, 'le vol du slot param doit être refusé');
  } else {
    // pas de nœud intermédiaire dans ce dag : la protection est prouvée par le test du vol global
    assert.ok(plan.slotOf[pd] >= 0);
  }
});

// ── P2.1 det_fmod : le `%` se lie DIRECT à la libm AS — dernier trampoline JS mort ──────
// La substituabilité exige la BIT-IDENTITÉ au `%` JS sur tout le domaine. Le piège mesuré
// au spike : la NaN FABRIQUÉE par musl (x=±Inf, y=±0) porte un signe NON-DÉTERMINISTE
// cross-moteur en wasm — canonicalisée DANS l'AS (2 divergences/1M paires sans la garde,
// 0 avec). MUTANT M-P1a (defaultDetImports rebranche le trampoline JS) : TUÉ (identité),
// RESTAURÉ. MUTANT DE BUILD (canonicalisation retirée de detFmod, regen) : niveau build —
// tué par les assertions de bits canoniques ci-dessous sur le binaire EMBARQUÉ.
test('P2.1 — det_fmod ≡ % JS bit-à-bit (matrice hostile + balayage seedé) et NaN fabriquée CANONIQUE', () => {
  const fmod = DET_WASM_EXPORTS.fmod;
  const bits = (v) => { const b = new Float64Array(1); b[0] = v; return new BigUint64Array(b.buffer)[0]; };
  const MINV = Number.MIN_VALUE, MAXV = Number.MAX_VALUE;
  const xs = [0, -0, 1, -1, 0.5, -0.5, 3.7, -3.7, 7, 86400, 1.7e9, 1.7e9 + 12345.678, MINV, -MINV, 3 * MINV, MAXV, -MAXV, MAXV / 2, 1e308, -1.5e308, 2.5e-323, 5e-324, 1e-320, NaN, Infinity, -Infinity, Math.PI, 123456789.123456, 2 ** 52, 2 ** 53, 2 ** 53 + 2, 0.1, 1e16 + 2];
  const ys = [1, -1, 2, -2, 3, 7, 0.1, -0.1, 86400, 3600, 60, 0.5, MINV, -MINV, MAXV, 2 ** -1000, 2 ** -1074, NaN, Infinity, -Infinity, 0, -0, Math.PI, 1e-300, 1e300, 2.5, 5e-324];
  for (const x of xs) for (const y of ys) {
    assert.equal(bits(fmod(x, y)), bits(x % y), `fmod(${x}, ${y})`);
  }
  // balayage seedé 20k paires, magnitudes 2^-300..2^300 mélangées (dense, reproductible)
  let a = 0x5eed;
  const rnd = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (let i = 0; i < 20_000; i++) {
    const x = (rnd() * 2 - 1) * 2 ** (Math.floor(rnd() * 600) - 300);
    const y = (rnd() * 2 - 1) * 2 ** (Math.floor(rnd() * 600) - 300);
    assert.equal(bits(fmod(x, y)), bits(x % y), `fmod(${x}, ${y}) [seed ${i}]`);
  }
  // les lignes qui DIVERGERAIENT sans la canonicalisation (NaN fabriquée = signe musl) :
  // le binaire embarqué DOIT rendre la NaN canonique 0x7ff8… — tue un regen sans la garde
  for (const [x, y] of [[-Infinity, 1], [-Infinity, -1], [Infinity, 3], [5, 0], [-5, -0], [NaN, 2], [2, NaN]]) {
    assert.equal(bits(fmod(x, y)), 0x7ff8000000000000n, `NaN canonique pour fmod(${x}, ${y})`);
  }
});

test('P2.1 — zéro trampoline JS : defaultDetImports().fmod EST l\'export wasm brut ; gate I7 verte sur un script % (const + runtime)', () => {
  assert.equal(defaultDetImports().fmod, DET_WASM_EXPORTS.fmod, 'fmod = export wasm BRUT (liaison directe), plus jamais une closure JS');
  assert.equal(typeof DET_WASM_EXPORTS.fmod, 'function');
  // gate I7 embarquée = LA preuve par compile : interp (% JS) ≡ wasm (det_fmod AS) à l'octet
  // sur corpus hostile + jambes live + graine mixte — en const ET en runtime (sweep pack)
  const c = compileDagWasm(dagOf('a = (close % 7.3) + (high % 0.1)\nplot a % 3'), { capacity: 512 });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const p = wasmMod.compileDagWasmPack(dagOf('k = input(7, 2..30)\nplot (close % k) + (high % 3600)'));
  assert.ok(p.ok, p.ok ? '' : p.error);
  assert.ok(p.sweep >= 1, 'sweep runtime gaté');
});

test('R2-Z7 : proj sur un dep SANS champs → makeLive REJETTE au setup (parité batch/wasm)', () => {
  // Forge : proj sur une `src` (pas un kernel-record/scan-record). AVANT : makeLive lisait
  // state[dep].fields → undefined → NaN SILENCIEUX (runDag + wasm rejetaient déjà) ⇒ parité
  // tri-moteurs brisée. makeLive rejette désormais au setup (miroir).
  const dag = {
    nodes: [
      { id: 0, o: { op: 'src', name: 'close' }, deps: [], paramDeps: [], naClass: 'source', from: 0, to: 0 },
      { id: 1, o: { op: 'proj', field: 'x' }, deps: [0], paramDeps: [], naClass: 'propagate', from: 0, to: 0 },
    ],
    sinks: [{ s: 'plot', deps: [1], label: null, kinds: [{ k: 'num' }], names: ['x'], opNames: ['x'], from: 0, to: 0 }],
    memPlan: { valueSlots: 2, slotOf: [0, 1], stateCells: 0, statePerNode: [0, 0] },
  };
  const l = makeLive(dag);
  assert.ok('ok' in l && !l.ok && /sans champs|proj/.test(l.error), `makeLive rejette proj-sur-src — reçu ${'ok' in l ? l.error : 'ACCEPTÉ !'}`);
  assert.ok(!runDag(dag, mkData(4, 1)).ok, 'batch rejette (miroir)');
  assert.ok(!compileDagWasm(dag).ok, 'wasm rejette (miroir)');
});

test('R3-Z7/Z5 : une forge d’ARITÉ (top-level ET corps de scan) est rejetée EN MIROIR par les 4 moteurs', () => {
  const bars = { time: new Float64Array([1, 2, 3, 4]), open: new Float64Array([1, 1, 1, 1]), high: new Float64Array([2, 2, 2, 2]), low: new Float64Array([0, 0, 0, 0]), close: new Float64Array([1, 2, 3, 4]), volume: new Float64Array([1, 1, 1, 1]) }; // R61-Z7 : BarData = Float64Array (l'array JS n'est plus toléré par l'oracle)
  const mirror = (label, mut, srcBase) => {
    const d = structuredClone(dagOf(srcBase)); mut(d);
    assert.notEqual(validateDagShape(d), null, `${label} : validateDagShape rejette`);
    let threw = false, ran = false; try { ran = runDag(d, bars).ok; } catch { threw = true; }
    assert.ok(!threw && !ran, `${label} : runDag rejette PROPREMENT (pas de throw, pas de RAN) — R3-Z7 (avant : throw)`);
    let live; try { const l = makeLive(d); live = 'ok' in l && !l.ok; } catch { live = false; }
    assert.ok(live, `${label} : makeLive rejette au setup (pas de divergence NaN) — R3-Z7 (avant : RAN)`);
    assert.ok(!compileDagWasm(d).ok, `${label} : wasm rejette`);
  };
  // top-level : R2 n'avait mis l'arité QUE dans validateDagShape ⇒ runDag throw / makeLive diverge
  mirror('bin 1-dep', (d) => { d.nodes.find((n) => n.o.op === 'bin').deps = [0]; }, 'plot close + open');
  mirror('cross 1-dep', (d) => { d.nodes.find((n) => n.o.op === 'delay').o = { op: 'cross', o: 'up' }; }, 'plot ema(close, 5)\nplot close[3]');
  // corps de scan : jamais validé (mirror-break Z5/Z7)
  mirror('scan body bin 1-dep', (d) => { const b = d.nodes.find((n) => n.o.op === 'scan').o.body; b.nodes.find((n) => n.o.op === 'bin').deps.pop(); }, 'e0 = scan(close, (p) -> 0.1 * close + 0.9 * p)\nplot e0');
});

test('R4-Z7 : discriminants ROUTEURS forgés + ops internes top-level + proj fantôme scan + fields dupliqués — 4 voies MIROIR', () => {
  const bars = { time: new Float64Array([1, 2, 3, 4]), open: new Float64Array([1, 1, 1, 1]), high: new Float64Array([2, 2, 2, 2]), low: new Float64Array([0, 0, 0, 0]), close: new Float64Array([1, 2, 3, 4]), volume: new Float64Array([1, 1, 1, 1]) }; // R61-Z7 : BarData = Float64Array (l'array JS n'est plus toléré par l'oracle)
  const mirror = (label, mut, srcBase) => {
    const d = structuredClone(dagOf(srcBase)); mut(d);
    assert.notEqual(validateDagShape(d), null, `${label} : validateDagShape rejette`);
    let threw = false, ran = false; try { ran = runDag(d, bars).ok; } catch { threw = true; }
    assert.ok(!threw && !ran, `${label} : runDag rejette PROPREMENT`);
    let live; try { const l = makeLive(d); live = 'ok' in l && !l.ok; } catch { live = false; }
    assert.ok(live, `${label} : makeLive rejette au setup (avant : NaN silencieux via le default d'advance)`);
    assert.ok(!compileDagWasm(d).ok, `${label} : wasm rejette`);
  };
  // discriminants routeurs : AVANT, bin.o '^' calculait `%` en batch/live (wasm rejetait —
  // mirror-break) ; cmp/logic/cross/gcross routaient un fallback silencieux ; kernel.id inconnu
  // était rejeté par les 3 moteurs mais PAS par validate.
  mirror('bin.o ^', (d) => { d.nodes.find((n) => n.o.op === 'bin').o.o = '^'; }, 'plot close + open');
  mirror('cmp.o ~', (d) => { d.nodes.find((n) => n.o.op === 'cmp').o.o = '~'; }, 'plot close > open');
  mirror('logic.o xor', (d) => { d.nodes.find((n) => n.o.op === 'logic').o.o = 'xor'; }, 'plot (close > 1) and (open > 1)');
  mirror('cross.o side', (d) => { d.nodes.find((n) => n.o.op === 'cross').o.o = 'side'; }, 'mark close cross_up open');
  mirror('gcross.o side', (d) => { d.nodes.find((n) => n.o.op === 'gcross').o.o = 'side'; }, 'mark (close cross_up open)@"1h"');
  mirror('kernel.id zzz', (d) => { d.nodes.find((n) => n.o.op === 'kernel').o.id = 'zzz'; }, 'plot ema(close, 5)');
  mirror('gkernel.id zzz', (d) => { d.nodes.find((n) => n.o.op === 'gkernel').o.id = 'zzz'; }, 'plot ema(close, 5)@"1h"');
  // ops INTERNES top-level : scap/sprev (validate passait, live NaN silencieux), record
  // (3 moteurs rejetaient, validate passait) — miroir complet désormais
  const inject = (op) => (d) => { d.nodes.push({ id: d.nodes.length, o: op, deps: [], paramDeps: [] }); d.sinks[0].deps = [d.nodes.length - 1]; };
  mirror('scap top-level', inject({ op: 'scap', k: 0 }), 'plot close');
  mirror('sprev top-level', inject({ op: 'sprev', f: 0 }), 'plot close');
  mirror('record top-level', (d) => { d.nodes.push({ id: d.nodes.length, o: { op: 'record', fields: ['a'] }, deps: [0], paramDeps: [] }); d.sinks[0].deps = [d.nodes.length - 1]; }, 'plot close');
  // proj de champ FANTÔME d'un scan-record (batch/wasm rejetaient, live NaN, validate passait) ;
  // fields d'état DUPLIQUÉS (batch rejetait à la proj, live tournait)
  const STATEFUL = 's = stateful({a: close, b: open}, (st, bar) -> {a: st.a + 1, b: st.b})\nplot s.a';
  mirror('proj champ fantôme (scan-record)', (d) => { d.nodes.find((n) => n.o.op === 'proj').o.field = 'ghost'; }, STATEFUL);
  mirror('scan.fields dupliqués', (d) => { d.nodes.find((n) => n.o.op === 'scan').o.fields = ['x', 'x']; }, STATEFUL);
});

test('R5-Z7 : proj fantôme KERNEL-record + math.fn hors catalogue — 4 voies MIROIR (le ruling R4 kernel-ghost reposait sur une forge VACUEUSE)', () => {
  const bars = { time: new Float64Array([1, 2, 3, 4]), open: new Float64Array([1, 1, 1, 1]), high: new Float64Array([2, 2, 2, 2]), low: new Float64Array([0, 0, 0, 0]), close: new Float64Array([1, 2, 3, 4]), volume: new Float64Array([1, 1, 1, 1]) }; // R61-Z7 : BarData = Float64Array (l'array JS n'est plus toléré par l'oracle)
  const mirror = (label, mut, srcBase) => {
    const d = structuredClone(dagOf(srcBase)); mut(d);
    assert.notEqual(validateDagShape(d), null, `${label} : validateDagShape rejette`);
    let threw = false, ran = false; try { ran = runDag(d, bars).ok; } catch { threw = true; }
    assert.ok(!threw && !ran, `${label} : runDag rejette PROPREMENT`);
    let live; try { const l = makeLive(d); live = 'ok' in l && !l.ok; } catch { live = false; }
    assert.ok(live, `${label} : makeLive rejette au setup (avant : NaN silencieux)`);
    assert.ok(!compileDagWasm(d).ok, `${label} : wasm rejette`);
  };
  // ⚠ leçon R4 : la forge doit MORDRE — muter `o.field` (la vraie clé), jamais `o.f` (no-op
  // silencieux qui avait produit un ruling faux « les 4 voies concordent en na »)
  mirror('proj fantôme kernel-record', (d) => { d.nodes.find((n) => n.o.op === 'proj').o.field = 'ghost'; }, 'bb = bollinger(close, 5)\nplot bb.upper');
  mirror('math.fn hors catalogue', (d) => { d.nodes.find((n) => n.o.op === 'math').o.fn = 'bogus'; }, 'plot math.sqrt(close) + 1');
  mirror('math.fn héritée (proto)', (d) => { d.nodes.find((n) => n.o.op === 'math').o.fn = 'constructor'; }, 'plot math.sqrt(close) + 1');
  // NON-VACUITÉ prouvée : les dags NON mutés passent les 4 voies
  for (const src of ['bb = bollinger(close, 5)\nplot bb.upper', 'plot math.sqrt(close) + 1']) {
    const d = dagOf(src);
    assert.equal(validateDagShape(d), null, 'témoin : validate passe');
    assert.ok(runDag(d, bars).ok && compileDagWasm(d).ok, 'témoin : batch + wasm passent');
  }
  // LOCKSTEP catalogue : chaque fn de MATH_FN_NAMES est compilable/exécutable ET passe
  // opEnumErrorOf (l'égalité dag.MATH_FNS ≡ moteurs MATH1∪MATH2 qui rend le garde mirror-safe).
  // need2 DÉRIVÉ (revue-gate R2 O-1 : la liste en dur ici était la 4e copie de la vérité
  // 2-aire) + jambe LIVE (le setup de makeLive porte son propre garde MATH2 — désormais
  // dérivé lui aussi ; sans cette jambe, une dérive du garde live était invisible au lockstep).
  for (const fn of MATH_FN_NAMES) {
    const need2 = MATH2_FN_NAMES.includes(fn);
    const d = dagOf(`plot math.${fn}(${need2 ? 'close, 2' : 'close'})`);
    assert.equal(opEnumErrorOf(d.nodes.find((n) => n.o.op === 'math').o), null, `opEnumErrorOf accepte math.${fn}`);
    assert.ok(runDag(d, bars).ok, `math.${fn} tourne (batch)`);
    const lv = makeLive(d);
    assert.ok(!('ok' in lv && !lv.ok), `math.${fn} passe le setup live (garde MATH2 dérivé)`);
  }
});

test('R6-Z7 : forme de proj SOURCE UNIQUE (kernel.field≠null, kernel scalaire) + math de CORPS hors catalogue — 4 voies MIROIR', () => {
  const bars = { time: new Float64Array([1, 2, 3, 4]), open: new Float64Array([1, 1, 1, 1]), high: new Float64Array([2, 2, 2, 2]), low: new Float64Array([0, 0, 0, 0]), close: new Float64Array([1, 2, 3, 4]), volume: new Float64Array([1, 1, 1, 1]) }; // R61-Z7 : BarData = Float64Array (l'array JS n'est plus toléré par l'oracle)
  const mirror = (label, d) => {
    assert.notEqual(validateDagShape(d), null, `${label} : validateDagShape rejette`);
    let threw = false, ran = false; try { ran = runDag(d, bars).ok; } catch { threw = true; }
    assert.ok(!threw && !ran, `${label} : runDag rejette PROPREMENT (avant : NaN silencieux sur kernel.field≠null)`);
    let live; try { const l = makeLive(d); live = 'ok' in l && !l.ok; } catch { live = false; }
    assert.ok(live, `${label} : makeLive rejette au setup`);
    assert.ok(!compileDagWasm(d).ok, `${label} : wasm rejette`);
  };
  // F1 : kernel déjà projeté (field ≠ null) sous un proj — AVANT : batch/wasm servaient NaN,
  // live seul rejetait, et le gate I7 (qui ne lance jamais makeLive) était aveugle au split
  const d1 = structuredClone(dagOf('plot macd(close).signal'));
  d1.nodes.find((n) => n.o.op === 'kernel' && n.o.field === null).o.field = 'signal';
  mirror('proj sur kernel.field≠null', d1);
  // F3 : proj poussé sur un kernel SCALAIRE (ema, fields=null) — validate passait
  const d3 = structuredClone(dagOf('plot ema(close, 14)'));
  const ek = d3.nodes.find((n) => n.o.op === 'kernel');
  d3.nodes.push({ id: d3.nodes.length, o: { op: 'proj', field: 'ghost' }, deps: [ek.id], paramDeps: [] });
  d3.sinks[0].deps = [d3.nodes.length - 1];
  mirror('proj sur kernel scalaire', d3);
  // proj sur un dep NI kernel NI scan (src) — la 3e branche de projErrorOf
  const d4 = structuredClone(dagOf('plot close'));
  d4.nodes.push({ id: d4.nodes.length, o: { op: 'proj', field: 'x' }, deps: [0], paramDeps: [] });
  d4.sinks[0].deps = [d4.nodes.length - 1];
  mirror('proj sur src', d4);
  // F2 : fn math de CORPS de scan hors catalogue — validate était la seule voie aveugle
  const d2 = structuredClone(dagOf('plot scan(close, (p) -> math.sqrt(p) + 1)'));
  d2.nodes.find((n) => n.o.op === 'scan').o.body.nodes.find((n) => n.o.op === 'math').o.fn = 'sign';
  mirror('corps de scan math hors catalogue', d2);
  // NON-VACUITÉ : les programmes NON mutés passent les 4 voies
  for (const src of ['plot macd(close).signal', 'plot ema(close, 14)', 'plot scan(close, (p) -> math.sqrt(p) + 1)']) {
    const d = dagOf(src);
    assert.equal(validateDagShape(d), null, `témoin validate : ${src}`);
    assert.ok(runDag(d, bars).ok && compileDagWasm(d).ok, `témoin batch+wasm : ${src}`);
  }
});

test('R7-Z7 : src.name hors catalogue — le silent-wrong ohlc4 est TUÉ (4 voies rejettent) ; delay.n=0 forgé = identité 3 moteurs RÉELS', () => {
  const bars = { time: new Float64Array([1, 2, 3, 4]), open: new Float64Array([10, 10, 10, 10]), high: new Float64Array([20, 20, 20, 20]), low: new Float64Array([2, 2, 2, 2]), close: new Float64Array([4, 8, 12, 16]), volume: new Float64Array([1, 1, 1, 1]) }; // R61-Z7 : BarData = Float64Array
  // AVANT : validate/batch/live acceptaient un src.name forgé et calculaient OHLC4 (fallback
  // du switch) pendant que wasm émettait 0 — valeur FAUSSE silencieuse dans les voies
  // non-gatées (éditeur live, oracle verifyPack). Le « ruling src cohérent-na » R4 reposait
  // sur une forge VACUEUSE (o.field muté — l'op src n'a qu'un o.name).
  const d = structuredClone(dagOf('plot close'));
  d.nodes.find((n) => n.o.op === 'src').o.name = 'ZZZ';
  assert.notEqual(validateDagShape(d), null, 'validate rejette src.name forgé');
  assert.ok(!runDag(d, bars).ok, 'batch rejette (avant : servait ohlc4)');
  const l = makeLive(d);
  assert.ok('ok' in l && !l.ok, 'live rejette au setup (avant : servait ohlc4)');
  assert.ok(!compileDagWasm(d).ok, 'wasm rejette');
  // la mutation MORDAIT : témoin non-muté ≠ (close=16 ≠ ohlc4=12 à la barre 3)
  const w = dagOf('plot close');
  assert.equal(runDag(w, bars).sinks[0].columns[0][3], 16, 'témoin close intact');
  assert.equal(runDag(dagOf('plot ohlc4'), bars).sinks[0].columns[0][3], 12, 'ohlc4 = 12 (la valeur que la forge servait)');
  // les noms LÉGITIMES passent opEnumErrorOf (9 sources + bar.i + asset:)
  for (const nm of ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4', 'volume', 'time', 'bar.i', 'asset:BTC-USD:close']) {
    assert.equal(opEnumErrorOf({ op: 'src', name: nm }), null, `src « ${nm} » légitime`);
  }
  assert.notEqual(opEnumErrorOf({ op: 'src', name: 'ZZZ' }), null, 'src ZZZ rejeté par la source unique');
});

test('revue-gate #17 : op-inconnu TOTAL + kernel.id proto-clés + arité SÉRIE exacte + topo deps/paramDeps + proj-OOB — 4 voies MIROIR', () => {
  const bars = { time: new Float64Array([1, 2, 3, 4]), open: new Float64Array([1, 1, 1, 1]), high: new Float64Array([2, 2, 2, 2]), low: new Float64Array([0, 0, 0, 0]), close: new Float64Array([1, 2, 3, 4]), volume: new Float64Array([1, 1, 1, 1]) }; // R61-Z7 : BarData = Float64Array (l'array JS n'est plus toléré par l'oracle)
  const mirror = (label, mut, srcBase) => {
    const d = structuredClone(dagOf(srcBase)); mut(d);
    assert.notEqual(validateDagShape(d), null, `${label} : validateDagShape rejette`);
    let threw = false, ran = false; try { ran = runDag(d, bars).ok; } catch { threw = true; }
    assert.ok(!threw && !ran, `${label} : runDag rejette PROPREMENT (pas de throw, pas de RAN)`);
    let live; try { const l = makeLive(d); live = 'ok' in l && !l.ok; } catch { live = false; }
    assert.ok(live, `${label} : makeLive rejette au setup (pas de NaN/stale silencieux)`);
    assert.ok(!compileDagWasm(d).ok, `${label} : wasm rejette`);
  };
  // F1 — op top-level TOTALEMENT inconnu : AVANT, validate PASSAIT et live TOURNAIT (NaN
  // silencieux via le default d'advance) pendant que batch/wasm rejetaient — la classe
  // R4 (sprev/scap/record) fermée par ÉNUMÉRATION, pas par contrat total. Le registre
  // TOP_OPS (dérivé des tables d'arité) rend opEnumErrorOf TOTAL sur l'op lui-même.
  const inject = (op) => (d) => { d.nodes.push({ id: d.nodes.length, o: op, deps: [], paramDeps: [] }); d.sinks[0].deps = [d.nodes.length - 1]; };
  mirror('op inconnu zzz', inject({ op: 'zzz' }), 'plot close');
  mirror('op proto-clé hasOwnProperty', inject({ op: 'hasOwnProperty' }), 'plot close');
  // F4 — kernel.id en clé HÉRITÉE : `KERNELS[id] === undefined` résolvait via le prototype
  // ⇒ validate passait pendant que les 3 moteurs rejetaient (le pin même du test R4
  // « kernel.id zzz », cassé pour les clés héritées). hasOwn ferme la classe.
  for (const id of ['constructor', 'toString', '__proto__']) {
    mirror(`kernel.id proto « ${id} »`, (d) => { d.nodes.find((n) => n.o.op === 'kernel').o.id = id; }, 'plot ema(close, 5)');
  }
  // F3 — arité SÉRIE exacte (dérivée de KERNELS[id].series) : un multi-séries SOUS-alimenté
  // passait MIN_ARITY ≥ 1 puis batch JETAIT (colonne absente), live TOURNAIT en silence,
  // wasm rendait « module Binaryen invalide (bug émetteur — signaler) » ; un SUR-alimenté
  // passait PARTOUT en silence.
  mirror('kernel supertrend sous-alimenté (1 dep, 3 séries)', (d) => { const k = d.nodes.find((n) => n.o.op === 'kernel'); k.o.id = 'supertrend'; k.paramDeps = []; }, 'plot ema(close, 5)');
  mirror('kernel ema sur-alimenté (2 deps, 1 série)', (d) => { const k = d.nodes.find((n) => n.o.op === 'kernel'); k.deps = [k.deps[0], k.deps[0]]; }, 'plot ema(close, 5)');
  // F5 — ceinture TOPOLOGIQUE des moteurs : une avant-référence/self-cycle forgé faisait
  // THROW runDag et makeLive TOURNAIT sur valeurs STALES (silent-wrong) pendant que
  // validate/wasm rejetaient. Miroir positionnel exact (d ∈ [0, i)).
  mirror('dep avant-référence', (d) => { d.nodes.find((n) => n.o.op === 'kernel').deps[0] = d.nodes.length - 1; }, 'plot ema(close, 5)\nplot close[2]');
  mirror('self-cycle', (d) => { const k = d.nodes.find((n) => n.o.op === 'kernel'); k.deps[0] = k.id; }, 'plot ema(close, 5)');
  // F2 — paramDep hors-bornes : TypeError BRUT des DEUX moteurs (lengthInputIds déréférençait
  // dag.nodes[dep].o.op — makeLive l'appelle AVANT sa ceinture) pendant que validate/wasm
  // rejetaient. La ceinture topo couvre AUSSI paramDeps.
  mirror('paramDep hors-bornes (9999)', (d) => { d.nodes.find((n) => n.o.op === 'kernel').paramDeps[0] = 9999; }, 'plot ema(close, 5)');
  mirror('paramDep négatif (−3)', (d) => { d.nodes.find((n) => n.o.op === 'kernel').paramDeps[0] = -3; }, 'plot ema(close, 5)');
  // F6 — proj.deps[0] hors-bornes : la garde existait (projErrorOf depO==null + ?.o aux
  // 3 sites) mais AUCUN régresseur ne l'exerçait via runDag/makeLive — le jumeau
  // p211-preintegration a prouvé qu'un mutant retirant la garde survivait à la suite.
  // Depuis F5 la ceinture topo rejette EN AMONT (message harmonisé 4 voies).
  mirror('proj deps[0] hors-bornes', (d) => { d.nodes.find((n) => n.o.op === 'proj').deps[0] = 9999; }, 'bb = bollinger(close, 5)\nplot bb.upper');
  // sinks — même classe positionnelle (validate les borne au graphe ; les moteurs servaient
  // une colonne undefined en silence)
  mirror('dep de sink hors graphe', (d) => { d.sinks[0].deps = [9999]; }, 'plot close');
  // ── revue-gate ROUND 2 ──
  // F-R2-A — slot REQUIS de paramDeps manquant (tableau COURT — les trous sparse sont déjà
  // rejetés par la ceinture topo) : AVANT, les défauts par-kernel vivaient en 3 copies non
  // réconciliées — mcginley/stderr/percentrank : batch TOURNAIT (défauts inline 14/21/100)
  // pendant que wasm/live rejetaient ; alma/hammingMa : live SEUL rejetait. Le rejet 4 voies
  // (paramArityErrorOf, dérivé de KERNELS.minArgs) rend ces défauts belt-shadowed.
  const swapKernel = (id) => (d) => { const k = d.nodes.find((n) => n.o.op === 'kernel'); k.o.id = id; k.paramDeps = []; };
  mirror('paramDeps requis manquant (mcginleyDynamic [])', swapKernel('mcginleyDynamic'), 'plot ema(close, 5)');
  mirror('paramDeps requis manquant (hammingMa [])', swapKernel('hammingMa'), 'plot ema(close, 5)');
  mirror('paramDeps requis manquant (stderr [])', swapKernel('stderr'), 'plot ema(close, 5)');
  // psar : 3 slots requis TOUS LIBRES (freeParams — AUCUN length-slot) ⇒ le backstop badLen
  // des moteurs est AVEUGLE : c'est la jambe paramArity SEULE qui rejette (le discriminant
  // du miroir live — avant, live tournait en silence sur des params libres manquants).
  mirror('paramDeps requis manquant (psar [], params libres)', (d) => {
    const k = d.nodes.find((n) => n.o.op === 'kernel');
    const src = d.nodes.find((n) => n.o.op === 'src').id;
    k.o.id = 'psar'; k.deps = [src, src]; k.paramDeps = [];
  }, 'plot ema(close, 5)');
  // F-R2-A — sur-arité de paramDeps (paramCount < reçu : forge pure, aucun cas légal)
  mirror('paramDeps sur-arité (ema ×2)', (d) => { const k = d.nodes.find((n) => n.o.op === 'kernel'); k.paramDeps = [k.paramDeps[0], k.paramDeps[0]]; }, 'plot ema(close, 5)');
  // F-R2-B — KIND d'un paramDep de param LIBRE (jamais length-checké) re-câblé sur src :
  // AVANT, batch et live servaient des colonnes NaN ok:true EN SILENCE (validate/wasm
  // rejetaient — la claim « interp/live rendent déjà {ok:false} » était fausse pour les
  // params libres ; seule la jambe LONGUEUR badLen backstoppait).
  mirror('paramDep-kind libre → src (bollinger.mult)', (d) => {
    const k = d.nodes.find((n) => n.o.op === 'kernel');
    k.paramDeps[1] = d.nodes.find((n) => n.o.op === 'src').id;
  }, 'bb = bollinger(close, 5, 3)\nplot bb.upper');
  mirror('paramDep-kind libre → src (alma.sigma)', (d) => {
    const k = d.nodes.find((n) => n.o.op === 'kernel');
    k.paramDeps[2] = d.nodes.find((n) => n.o.op === 'src').id;
  }, 'plot alma(close, 9, 0.9, 5)');
  // ── revue-gate ROUND 3 ──
  // F-R3-1 — IDS DENSES : les moteurs LISENT par position mais ÉCRIVENT par node.id
  // (batch `cols[node.id]`/fieldCols ; live `state/cur/hist[node.id]`) — AVANT, un id forgé
  // faisait THROW batch (`cols[d].length` d'une colonne jamais écrite) ou servait des
  // VALEURS FAUSSES ok:true en live (permutation ; écriture OOB typed-array silencieusement
  // ignorée ⇒ ema de zéros — la classe silent-wrong-0 du R7 src.name) pendant que
  // validate/wasm rejetaient (« ids denses exigés »).
  mirror('id forgé in-bounds (src.id → 2)', (d) => { d.nodes.find((n) => n.o.op === 'src').id = 2; }, 'plot ema(close, 3)');
  mirror('id forgé hors-bornes (src.id → 500)', (d) => { d.nodes.find((n) => n.o.op === 'src').id = 500; }, 'plot ema(close, 3)');
  mirror('ids permutés (0 ↔ 1)', (d) => { const t = d.nodes[0].id; d.nodes[0].id = d.nodes[1].id; d.nodes[1].id = t; }, 'plot ema(close, 3)');
  // O-R3-1 — jambe GKERNEL de paramArityErrorOf : sans cette forge, le mutant « kernel
  // seul » (gkernel ignoré) SURVIVAIT à la suite entière (prouvé R3) — le split F-R2-A
  // ressuscitait sur la jambe @clock (batch tournait sur le défaut inline 14).
  mirror('paramDeps requis manquant (GKERNEL mcginleyDynamic [] — jambe @clock)', (d) => {
    const k = d.nodes.find((n) => n.o.op === 'gkernel');
    k.o.id = 'mcginleyDynamic'; k.paramDeps = [];
  }, 'plot ema(close, 5)@"1h"');
  // ── revue-gate ROUND 5 (F-R5) ──
  // fields d'un scan/gscan forgés truthy NON-array (42/true/{} — JSON-représentables) ou
  // OMIS (undefined) : AVANT, `projErrorOf` (.includes sur non-array) faisait JETER batch
  // depuis sa ceinture, et l'idiome `nF = fields === null ? 1 : fields.length` faisait
  // JETER le setup live sur undefined — split de CRASH tri-moteurs (deux sens) pendant que
  // validate/wasm rejetaient proprement. Le rejet « fields malformés » en tête des blocs
  // scan des 2 moteurs + Array.isArray dans projErrorOf ferment la famille.
  const STATEFUL_R5 = 's = stateful({a: close, b: open}, (st, bar) -> {a: st.a + 1, b: st.b})\nplot s.a';
  for (const bad of [42, true, {}]) {
    mirror(`scan.fields non-array ${JSON.stringify(bad)} (← proj)`, (d) => { d.nodes.find((n) => n.o.op === 'scan').o.fields = bad; }, STATEFUL_R5);
  }
  mirror('scan.fields OMIS (← proj)', (d) => { delete d.nodes.find((n) => n.o.op === 'scan').o.fields; }, STATEFUL_R5);
  // scan SCALAIRE (fields=null, AUCUN nœud proj — le sink pointe le scan) : fields OMIS/non-array
  // atteint le `nF = fields.length` des moteurs À L'EXEC sans qu'un proj résiduel le rattrape —
  // c'est LE véhicule qui rend la garde fields-malformés des moteurs load-bearing (isolée de
  // projErrorOf). Source scalaire = scan(close, (p) -> …), sink direct sur le scan.
  for (const bad of ['omis', 42, {}]) {
    mirror(`scan SCALAIRE fields ${bad === 'omis' ? 'OMIS' : JSON.stringify(bad)} (nF direct, sans proj)`, (d) => {
      const s = d.nodes.find((n) => n.o.op === 'scan');
      if (bad === 'omis') delete s.o.fields; else s.o.fields = bad;
    }, 's0 = scan(close, (p) -> 0.1 * close + 0.9 * p)\nplot s0');
  }
  // ── revue-gate ROUND 6 (F-R6) ──
  // fields VIDE `[]` (nF=0) : `Array.isArray([])===true` traverse le garde R5 (qui ne rejette
  // que le NON-array). Avec un corps SANS sprev (roots:[]), le scan forgé passait validate ET
  // badScanBody (roots.length 0 === nF 0), puis SPLITTAIT : batch+live servaient ok:true (colonne
  // NaN) là où wasm rejetait (le codegen `stepRange` suppose nF≥1 → « local.get must have proper
  // type » → message « bug émetteur » trompeur). GSCAN IDENTIQUE (badScanBody partagé) — le contrôle
  // gscan de la revue gardait le sprev d'origine (rattrapé par `sprev.f < nF`), d'où son « 4 rejet » ;
  // un corps const splitte aussi. Le rejet nF=0 (miroir badScanBody:702 + validateDagShape:282)
  // unifie les 4 voies. Aucun dag RENDU n'a fields=[] (scalaire = null, record = ≥1 champ).
  const nf0 = (op) => (d) => {
    const s = d.nodes.find((n) => n.o.op === op);
    s.o.fields = []; s.o.body = { nodes: [{ o: { op: 'const', v: 0 }, deps: [] }], roots: [] };
  };
  mirror('scan fields:[] nF=0 (corps const sans sprev, roots:[], sink direct)', nf0('scan'), 's0 = scan(close, (p) -> 0.1 * close + 0.9 * p)\nplot s0');
  mirror('gscan fields:[] nF=0 (corps const sans sprev, roots:[])', nf0('gscan'), 's0 = scan(close, (p) -> 0.1 * close + 0.9 * p)@"1h"\nplot s0');
  // ── revue-gate ROUND 4 (O-R4-1) ──
  // La moitié BASSE du prédicat id (duplicat sous la position — dag NON-bijectif SANS
  // aucun id > position) : le mutant `!==`→`>` SURVIVAIT à la suite entière (prouvé R4,
  // non-équivalence démontrée : le live servait [na,na,3,3,3,3] ok:true — le const
  // écrasait state/cur[0]). Les 3 forges id ci-dessus portent toutes un SUR-id.
  mirror('id dupliqué BAS (nodes[1].id → 0, aucun sur-id)', (d) => { d.nodes[1].id = 0; }, 'plot ema(close, 3)');
});

test('revue-gate R2 F-A : paramDeps COURTS-OPTIONNELS légaux — parité tri-moteurs AU BIT (les défauts des 3 copies restent alignés)', () => {
  // Les 3 SEULS kernels à slots optionnels (dérivé de KERNELS : maxArgs > minArgs) = macd
  // (0 requis), alma (1 requis : len), bollinger (1 requis : len). Un court-optionnel est
  // LÉGAL (macd() lowerToDag émet paramDeps=[]) et servi par les DÉFAUTS des moteurs —
  // maintenus en 3 copies (interp/wasm/live). Ce pin est le TRIPWIRE anti-dérive : toute
  // divergence future d'un défaut casse la parité au bit ici.
  const N = 60;
  const mk = () => new Float64Array(N);
  const bars = { time: mk(), open: mk(), high: mk(), low: mk(), close: mk(), volume: mk() };
  for (let i = 0; i < N; i++) { bars.time[i] = i + 1; bars.open[i] = 10 + Math.sin(i); bars.high[i] = 11 + Math.sin(i); bars.low[i] = 9 + Math.sin(i); bars.close[i] = 10 + Math.cos(i * 0.7); bars.volume[i] = 100 + i; }
  const u64 = (col) => Array.from(new BigUint64Array(col.buffer, col.byteOffset, col.length)).join(',');
  const cut = (src, keep) => { const d = structuredClone(dagOf(src)); const k = d.nodes.find((n) => n.o.op === 'kernel'); k.paramDeps = k.paramDeps.slice(0, keep); return d; };
  // revue-gate R4 F-1 : `field` OMIS (delete — la forme JSON-représentable d'undefined) sur
  // le parent kernel-record d'un proj ≡ field:null sémantiquement — AVANT, live SEUL
  // rejetait au setup (son inline exigeait === null STRICT) pendant que validate/batch/wasm
  // acceptaient en servant des valeurs CORRECTES ; désormais source unique projErrorOf sur
  // les 3 jambes ⇒ parité pleine, épinglée ici AU BIT (jambes kernel ET gkernel).
  const delField = (src) => {
    const d = structuredClone(dagOf(src));
    const k = d.nodes.find((n) => (n.o.op === 'kernel' || n.o.op === 'gkernel') && n.o.field === null);
    delete k.o.field;
    return d;
  };
  const cases = [
    ['macd [] (légal lowerToDag)', dagOf('m = macd(close)\nplot m.macd')],
    ['macd [fast] tronqué', cut('m = macd(close, 5, 30, 7)\nplot m.macd', 1)],
    ['macd [fast,slow] tronqué', cut('m = macd(close, 5, 30, 7)\nplot m.macd', 2)],
    ['alma [len] tronqué', cut('plot alma(close, 9, 0.9, 5)', 1)],
    ['alma [len,offset] tronqué', cut('plot alma(close, 9, 0.9, 5)', 2)],
    ['bollinger [len] tronqué', cut('bb = bollinger(close, 5, 3)\nplot bb.upper', 1)],
    ['bollinger field OMIS (proj record, R4 F-1)', delField('bb = bollinger(close, 3)\nplot bb.upper')],
    ['g-bollinger field OMIS (jambe gkernel @clock, R4 F-1)', delField('bb = bollinger(close, 3)@"1h"\nplot bb.upper')],
  ];
  for (const [label, d] of cases) {
    assert.equal(validateDagShape(d), null, `${label} : validate passe (court-optionnel légal)`);
    const b = runDag(d, bars);
    assert.ok(b.ok, `${label} : batch tourne`);
    const c = compileDagWasm(d);
    assert.ok(c.ok, `${label} : wasm compile (gate I7 comprise)`);
    const w = c.mod.run(bars);
    assert.ok(w.ok, `${label} : wasm run`);
    assert.equal(u64(w.sinks[0].columns[0]), u64(b.sinks[0].columns[0]), `${label} : batch ≡ wasm AU BIT`);
    const lv = makeLive(d);
    assert.ok(!('ok' in lv && !lv.ok), `${label} : live setup`);
    for (let i = 0; i < N; i++) lv.advance({ time: bars.time[i], open: bars.open[i], high: bars.high[i], low: bars.low[i], close: bars.close[i], volume: bars.volume[i] });
    assert.equal(u64(lv.sinkColumns()[0].columns[0]), u64(b.sinks[0].columns[0]), `${label} : batch ≡ live AU BIT`);
  }
});

test('revue-gate #17 F4 : voie MERGÉE × kernel.id hérité — rejet PROPRE (stateCellsOf ne fuit plus « .state is not a function »)', () => {
  const forge = (id) => { const d = structuredClone(dagOf('plot ema(close, 5)')); d.nodes.find((n) => n.o.op === 'kernel').o.id = id; return d; };
  for (const id of ['zorglub', 'constructor']) {
    const m = wasmMod.compileMergedDagWasm([dagOf('plot close'), forge(id)], { capacity: 64 });
    assert.ok(!m.ok, `mergé × kernel.id « ${id} » rejeté`);
    assert.match(m.error, /kernel id « .+ » inconnu/, `rejet par la source unique (« ${id} »)`);
    assert.doesNotMatch(m.error, /is not a function/, `aucune fuite de TypeError (« ${id} »)`);
  }
});

test('revue-gate #17 O1/O2/F2/F3/F4/O4 : fabriques et helpers TOTAUX en appel direct — null-proto, dérefs gardés, arité dérivée', () => {
  // O1 : opEnumErrorOf sur un op en clé héritée ne JETTE plus (`en.has is not a function`) —
  // TOP_OPS rejette d'abord, et OP_ENUMS/FIXED_ARITY/MIN_ARITY/BODY_ARITY sont null-proto.
  assert.equal(opEnumErrorOf({ op: 'toString' }), 'op « toString » inconnu');
  assert.equal(opEnumErrorOf({ op: 'zzz' }), 'op « zzz » inconnu');
  // O2 : plus de message interpolant du code natif (« attend function hasOwnProperty()… ») —
  // l'op hérité CHUTE proprement (arité null) vers le rejet op-inconnu.
  assert.equal(arityErrorOf({ op: 'hasOwnProperty' }, 0), null);
  assert.equal(arityErrorOf({ op: 'constructor' }, 0), null);
  // F3 : arité série EXACTE dérivée de KERNELS — sous, exact, sur, et gkernel = gate + séries.
  assert.match(arityErrorOf({ op: 'kernel', id: 'supertrend' }, 1), /supertrend attend 3 dep/);
  assert.equal(arityErrorOf({ op: 'kernel', id: 'supertrend' }, 3), null);
  assert.match(arityErrorOf({ op: 'kernel', id: 'ema' }, 2), /ema attend 1 dep/);
  assert.equal(arityErrorOf({ op: 'gkernel', id: 'ema' }, 2), null);
  assert.match(arityErrorOf({ op: 'gkernel', id: 'ema' }, 1), /ema attend 2 dep/);
  // F4 : stateCellsOf TOTAL sur id hérité (la fuite mergée) — 0 cellule, inerte.
  assert.equal(stateCellsOf({ op: 'kernel', id: 'constructor' }, null), 0);
  assert.equal(stateCellsOf({ op: 'gkernel', id: 'toString' }, null), 0);
  assert.equal(stateCellsOf({ op: 'kernel', id: 'ema' }, null), 3, 'id légal intact (ema = 3 cells)');
  // F2 : lengthInputIds TOTAL sur paramDep hors-bornes (makeLive l'appelle avant sa ceinture).
  const d = structuredClone(dagOf('plot ema(close, 5)'));
  d.nodes.find((n) => n.o.op === 'kernel').paramDeps[0] = 9999;
  assert.doesNotThrow(() => lengthInputIds(d), 'lengthInputIds ne jette pas sur paramDep forgé');
  // O4 : MATH2_FNS dérivé de la table d'arité de dag.ts — plus de liste en dur (contenu épinglé).
  assert.deepEqual([...MATH2_FN_NAMES].sort(), ['atan2', 'max', 'min', 'pow']);
  // R2 F-A : formule requis/optionnel de paramArityErrorOf (dérivée de KERNELS.minArgs) —
  // requis manquant rejeté, court-optionnel légal accepté, sur-arité rejetée.
  assert.match(paramArityErrorOf({ op: 'kernel', id: 'mcginleyDynamic' }, 0), /attend ≥ 1 paramDep/);
  assert.equal(paramArityErrorOf({ op: 'kernel', id: 'mcginleyDynamic' }, 1), null);
  assert.equal(paramArityErrorOf({ op: 'kernel', id: 'macd' }, 0), null, 'macd [] légal (0 requis)');
  assert.equal(paramArityErrorOf({ op: 'kernel', id: 'alma' }, 1), null, 'alma [len] légal (1 requis)');
  assert.match(paramArityErrorOf({ op: 'kernel', id: 'alma' }, 0), /attend ≥ 1 paramDep/);
  assert.match(paramArityErrorOf({ op: 'kernel', id: 'ema' }, 2), /attend ≤ 1 paramDep/);
  assert.equal(paramArityErrorOf({ op: 'kernel', id: 'zzz' }, 0), null, 'id inconnu : retombée (opEnumErrorOf rejette après)');
  // R3 O-1 : la jambe GKERNEL épinglée en direct (le mutant « kernel seul » survivait —
  // la formule s'applique à l'IDENTIQUE : la gate est une dep, pas un paramDep).
  assert.match(paramArityErrorOf({ op: 'gkernel', id: 'mcginleyDynamic' }, 0), /attend ≥ 1 paramDep/);
  assert.equal(paramArityErrorOf({ op: 'gkernel', id: 'mcginleyDynamic' }, 1), null);
  assert.equal(paramArityErrorOf({ op: 'gkernel', id: 'macd' }, 0), null, 'g-macd [] légal');
  // R5 F-1 : projErrorOf TOTAL sur un fields truthy non-array (avant : Typeout sur .includes) —
  // le non-array tombe dans le rejet « scalaire », jamais un throw.
  for (const bad of [42, true, {}]) {
    assert.doesNotThrow(() => projErrorOf({ op: 'scan', fields: bad }, 'a'), `projErrorOf ne jette pas sur fields=${JSON.stringify(bad)}`);
    assert.match(projErrorOf({ op: 'scan', fields: bad }, 'a'), /scalaire/, `fields non-array → rejet scalaire (${JSON.stringify(bad)})`);
  }
  assert.equal(projErrorOf({ op: 'scan', fields: ['a', 'b'] }, 'a'), null, 'scan-record légal intact');
  // R6 F-1 : fields VIDE `[]` (nF=0) — source unique badScanBody (batch ≡ live). `Array.isArray([])`
  // est TRUE ⇒ le garde R5 (non-array) le laissait passer ; sans le rejet nF=0, batch/live servaient
  // ok:true (colonne NaN) là où wasm rejetait (codegen nF≥1). Pin de non-over-rejet : nF=1 reste null.
  const cbody0 = { nodes: [{ o: { op: 'const', v: 0 }, deps: [] }], roots: [] };
  assert.match(badScanBody({ fields: [], body: cbody0 }, 0, 'batch'), /fields malformés/, 'badScanBody rejette fields:[] (nF=0)');
  assert.equal(badScanBody({ fields: ['a'], body: { nodes: [{ o: { op: 'const', v: 0 }, deps: [] }], roots: [0] } }, 0, 'batch'), null, 'badScanBody n\'over-rejette pas nF=1 (fields:["a"])');
});

test('R8-Z7 : structure asset:CLÉ:champ — le miroir validate/moteurs ≡ resolveDag (lockstep sur la matrice de noms)', () => {
  const bars = { time: new Float64Array([1, 2, 3, 4]), open: new Float64Array([1, 1, 1, 1]), high: new Float64Array([2, 2, 2, 2]), low: new Float64Array([0, 0, 0, 0]), close: new Float64Array([1, 2, 3, 4]), volume: new Float64Array([1, 1, 1, 1]) }; // R61-Z7 : BarData = Float64Array (l'array JS n'est plus toléré par l'oracle)
  // AVANT : R7 ne validait que le PRÉFIXE asset: ⇒ 5 formes malformées passaient
  // validate/batch/live (colonne NaN) quand wasm resolveDag rejetait (split 3-contre-1).
  for (const nm of ['asset:X:bogusfield', 'asset:', 'asset:X', 'asset:X:', 'asset::close']) {
    const d = structuredClone(dagOf('plot close'));
    d.nodes.find((n) => n.o.op === 'src').o.name = nm;
    assert.notEqual(validateDagShape(d), null, `validate rejette « ${nm} »`);
    assert.ok(!runDag(d, bars).ok, `batch rejette « ${nm} »`);
    const l = makeLive(d);
    assert.ok('ok' in l && !l.ok, `live rejette « ${nm} »`);
    assert.ok(!compileDagWasm(d).ok, `wasm rejette « ${nm} »`);
    assert.notEqual(opEnumErrorOf({ op: 'src', name: nm }), null, `opEnumErrorOf rejette « ${nm} » (lockstep resolveDag)`);
  }
  // happy-path : les 6 champs légaux passent la source unique (≡ ASSET_FIELDS de resolveDag)
  for (const f of ['time', 'open', 'high', 'low', 'close', 'volume']) {
    assert.equal(opEnumErrorOf({ op: 'src', name: `asset:BTC-USD:${f}` }), null, `asset:BTC-USD:${f} légal`);
  }
  // clé à DEUX-POINTS (lastIndexOf) : légale et lockstep
  assert.equal(opEnumErrorOf({ op: 'src', name: 'asset:BTC:USD:close' }), null, 'clé contenant « : » — lastIndexOf, ≡ resolveDag');
});

test('R20-Z7 — sink.kinds FORGÉ (null / non-tableau : rejet PROPRE ; undefined ≡ absent : accept) compile+pack, jamais un throw (contrat writer P4bis-A)', async () => {
  // AVANT [LOW] : validate/interp/live acceptaient (kinds = métadonnée de présentation, les
  // moteurs ne la lisent pas) mais compileDagWasm ET compileDagWasmPack THROWaient (k.k sur
  // null — la garde !== undefined laissait passer). Le contrat writer (P4bis-A/S1-A/S2-A)
  // exige {ok:false} /compile/ ⇒ garde sinkKindsErrorOf aux 2 entrées : rejet net.
  // Asymétrie by-design : seule la jambe qui CONSOMME la métadonnée rejette.
  const { compileDagWasmPack, compileMergedDagWasm } = await import('./wasm.ts');
  const src = 'plot close';
  const prog = lowerProgram(src, parseFlux(src).tree);
  const d = lowerToDag(prog, inferProgram(prog)).dag;
  // R21-Z7 : l'ÉLÉMENT sink lui-même null/undefined — la boucle R20 re-créait le throw
  for (const sinkForge of [[null], [undefined]]) {
    const forged = { ...d, sinks: sinkForge };
    const w = compileDagWasm(forged, { capacity: 64 });
    assert.ok(!w.ok, 'sink-élément malformé : wasm rejette PROPRE (garde de forme), jamais un throw');
    const p = compileDagWasmPack(forged, { capacity: 64 });
    assert.ok(!p.ok, 'sink-élément malformé : pack rejette PROPRE');
  }
  for (const [what, kinds] of [['entrée null', [null]], ['non-tableau', 42]]) {
    const forged = { ...d, sinks: d.sinks.map((s) => ({ ...s, kinds })) };
    assert.equal(validateDagShape(forged), null, `${what} : validate accepte (présentation)`);
    const w = compileDagWasm(forged, { capacity: 64 });
    assert.ok(!w.ok && /compile/.test(w.error), `${what} : wasm rejette PROPRE (${w.ok ? '' : w.error})`);
    const p = compileDagWasmPack(forged, { capacity: 64 });
    assert.ok(!p.ok && /compile/.test(p.error), `${what} : pack rejette PROPRE`);
    // R23-Z7 : merged était la VOIE MANQUANTE (aucun sinkKindsErrorOf — il acceptait et
    // émettait l'artefact incohérent que compile/pack rejettent)
    const g = compileMergedDagWasm([forged], { capacity: 64 });
    assert.ok(!g.ok && /compile/.test(g.error), `${what} : merged rejette PROPRE (voie R23)`);
  }
  // merged multi-dags : le script fautif est NOMMÉ (clean + forgé)
  const two = compileMergedDagWasm([d, { ...d, sinks: d.sinks.map((s) => ({ ...s, kinds: [null] })) }], { capacity: 64 });
  assert.ok(!two.ok && /compile/.test(two.error) && /script 1/.test(two.error), `merged 2 dags : script fautif nommé (${two.ok ? '' : two.error})`);
  // R22-Z7 : kinds ABSENT (undefined forgé) — 3ᵉ variante de la famille : sinkKindsErrorOf le
  // whiteliste EXPRÈS (`continue` — métadonnée absente) mais metaSafeKinds faisait `.map`
  // dessus ⇒ THROW compile/pack/merged pendant que les 4 voies acceptaient. Ici la doctrine
  // est l'ACCEPT concordant (≡ R20 null ≡ absent), pas le rejet : les moteurs n'en ont pas
  // besoin et compile normalise en [].
  {
    const forged = { ...d, sinks: d.sinks.map((s) => ({ ...s, kinds: undefined })) };
    assert.equal(validateDagShape(forged), null, 'kinds undefined : validate accepte');
    const w = compileDagWasm(forged, { capacity: 64 });
    assert.ok(w.ok, `kinds undefined : compile ACCEPTE (métadonnée absente), jamais un throw`);
    const p = compileDagWasmPack(forged, { capacity: 64 });
    assert.ok(p.ok, 'kinds undefined : pack ACCEPTE');
    const g = compileMergedDagWasm([forged], { capacity: 64 });
    assert.ok(g.ok, 'kinds undefined : merged ACCEPTE (concordant 3 voies)');
  }
});

test('R48-Z7 PILOTE — CLÔTURE PAR CONSTRUCTION des forges : CHAQUE champ (sink ∪ dag, dérivés des objets réels) × 8 hostiles × 7 voies + forges nœud-niveau + prémisses paramDeps/input — jamais un throw, compile-jambes concordantes', async () => {
  // Anticipation façon Z6 (clôture 319-cellules) : la famille R20→R23 a frappé 4 rounds le
  // MÊME champ (kinds) parce que la matrice était énumérée À LA MAIN. Ici les champs sont
  // DÉRIVÉS des objets (Object.keys) — un champ de sink/dag ajouté demain entre dans le
  // balayage sans geste manuel. Lois : (a) JAMAIS un throw sur AUCUNE voie ; (b) les
  // jambes compile (wasm/pack/merged×2) rendent le MÊME verdict (accept ou reject) ;
  // (c) si VALIDATE rejette (garbage structurel nommé), aucun moteur n'accepte.
  const { makeLive } = await import('./interp-live.ts');
  const { compileDagWasmPack, compileMergedDagWasm } = await import('./wasm.ts');
  const SRC = 's = sma(close, 3)\nplot bollinger(close, 20)\nmark close > open "up {s}"\nplot close { color: (close > open) ? up : down }\ntext { content: fmt.price(close), at: (bar.i, high) }';
  const prog = lowerProgram(SRC, parseFlux(SRC).tree);
  const base = lowerToDag(prog, inferProgram(prog)).dag;
  assert.ok(base, 'programme riche lowerable');
  const n = 8, mk = (f) => new Float64Array(n).fill(f);
  const data = { time: new Float64Array(n).map((_, i) => 1700000000 + i * 60), open: mk(1), high: mk(2), low: mk(1), close: mk(100.75), volume: mk(1) };
  const voie = (fn) => { try { const r = fn(); return r === null ? 'OK' : (r && r.ok === false) ? 'REJ' : (r && r.ok === true) ? 'OK' : typeof r === 'string' ? 'REJv' : 'OK'; } catch (e) { return `THROW(${String(e && e.message).slice(0, 50)})`; } };
  const bad = [];
  let cells = 0;
  const sweep = (label, forged) => {
    cells++;
    const val = voie(() => validateDagShape(forged));
    const rs = [
      val,
      voie(() => runDag(forged, data)),
      voie(() => { const l = makeLive(forged); if (l && l.ok === false) return l; try { l.advance?.(data, 0); } catch (e) { return { ok: false, error: e.message }; } return { ok: true }; }),
    ];
    const comp = [
      voie(() => compileDagWasm(forged, { capacity: 64 })),
      voie(() => compileDagWasmPack(forged, { capacity: 64 })),
      voie(() => compileMergedDagWasm([forged], { capacity: 64 })),
      voie(() => compileMergedDagWasm([base, forged], { capacity: 64 })),
    ];
    const all = [...rs, ...comp];
    if (all.some((r) => r.startsWith('THROW'))) bad.push(`${label} : THROW [${all.join(' ')}]`);
    else if (new Set(comp.map((r) => (r === 'REJ' || r === 'REJv') ? 'REJ' : 'OK')).size > 1) bad.push(`${label} : compile-jambes discordantes [${comp.join(' ')}]`);
    else if (val === 'REJv' && rs.slice(1).some((r) => r === 'OK') === true && comp.some((r) => r === 'OK')) bad.push(`${label} : validate rejette mais un moteur accepte [${all.join(' ')}]`);
  };
  const HOSTILE = [null, undefined, 42, 'x', {}, [], [null], [42]];
  const showv = (v) => (v === undefined ? 'undef' : JSON.stringify(v));
  for (const f of [...new Set(base.sinks.flatMap((s) => Object.keys(s)))]) for (const h of HOSTILE) sweep(`sink.${f}=${showv(h)}`, { ...base, sinks: base.sinks.map((s) => ({ ...s, [f]: h })) });
  for (const f of Object.keys(base)) for (const h of HOSTILE) sweep(`dag.${f}=${showv(h)}`, { ...base, [f]: h });
  // forges nœud-niveau (op inconnu/non-string, o null, deps hostiles, cycles, troncature)
  const SRC2 = 'k = input(5, 2..50)\nplot sma(close, k) + rsi(close, 5)';
  const prog2 = lowerProgram(SRC2, parseFlux(SRC2).tree);
  const b2 = lowerToDag(prog2, inferProgram(prog2)).dag;
  const N2 = b2.nodes.length;
  const NF = [
    ['op-inconnu', (nd) => ({ ...nd, o: { ...nd.o, op: 'zzz_unknown' } })],
    ['op-42', (nd) => ({ ...nd, o: { ...nd.o, op: 42 } })],
    ['o-null', (nd) => ({ ...nd, o: null })],
    ['deps-9999', (nd) => ({ ...nd, deps: [9999] })],
    ['deps-neg', (nd) => ({ ...nd, deps: [-1] })],
    ['deps-null', (nd) => ({ ...nd, deps: [null] })],
    ['deps-42', (nd) => ({ ...nd, deps: 42 })],
    ['self-cycle', (nd, i) => ({ ...nd, deps: [i] })],
  ];
  for (const [what, f] of NF) for (let i = 0; i < N2; i++) sweep(`node[${i}]${what}`, { ...b2, nodes: b2.nodes.map((nd, j) => (j === i ? f(nd, i) : nd)) });
  for (let i = 0; i + 1 < N2; i++) sweep(`cycle${i}`, { ...b2, nodes: b2.nodes.map((nd, j) => (j === i ? { ...nd, deps: [i + 1] } : j === i + 1 ? { ...nd, deps: [i] } : nd)) });
  sweep('nodes-tronqués', { ...b2, nodes: b2.nodes.slice(0, Math.max(1, N2 - 2)) });
  sweep('sink-dep-9999', { ...b2, sinks: b2.sinks.map((s) => ({ ...s, deps: [9999] })) });
  // prémisses (wasm:350 « garanti par la tranche » / wasm:737 « périodes ≥ 1 ») : paramDeps
  // vers un non-knob et descripteur d'input hostile — rejet 6-voies OU accept CONCORDANT
  const kIdx = b2.nodes.findIndex((nd) => (nd.paramDeps?.length ?? 0) > 0);
  const inIdx = b2.nodes.findIndex((nd) => nd.o.op === 'input');
  const srcIdx = b2.nodes.findIndex((nd) => nd.o.op === 'src' || nd.o.op === 'source');
  for (const [what, tgt] of [['src', srcIdx], ['self', kIdx], ['oob', 9999]]) { if (tgt >= 0) sweep(`paramDeps→${what}`, { ...b2, nodes: b2.nodes.map((nd, j) => (j === kIdx ? { ...nd, paramDeps: [tgt] } : nd)) }); }
  const oIn = b2.nodes[inIdx].o;
  // R49 : les hostiles du descripteur ne sont plus SEULEMENT numériques — le def="osc"
  // (non-nombre : pas de clamp, checkLenSrc ne teste que la borne, setParams host SAUTE
  // les non-nombres) faisait ACCEPTER le pack seul (discordance) ; validate le nomme.
  for (const [what, oo] of [
    ['loNaN', { ...oIn, lo: NaN }], ['hi-1', { ...oIn, hi: -1 }], ['lo>hi', { ...oIn, lo: 50, hi: 2 }], ['defNaN', { ...oIn, def: NaN }],
    ['defStr', { ...oIn, def: 'osc' }], ['defObj', { ...oIn, def: {} }], ['defArr', { ...oIn, def: [7] }], ['defNull', { ...oIn, def: null }], ['defUndef', { ...oIn, def: undefined }],
    ['loStr', { ...oIn, lo: 'x' }], ['hiObj', { ...oIn, hi: {} }],
  ]) {
    sweep(`input-${what}`, { ...b2, nodes: b2.nodes.map((nd, j) => (j === inIdx ? { ...nd, o: oo } : nd)) });
  }
  assert.deepEqual(bad, [], `cellules hors-loi (${bad.length}) :\n  ${bad.join('\n  ')}`);
  assert.ok(cells > 150, `couverture attendue (vu ${cells} cellules)`);
});

test('R50-Z7 — identité de snapshot : le CONTRAT documenté (même-programme round-trip ; cross-programme à largeur égale = ACCEPTÉ, contrat appelant — la structure n’est pas discriminée)', async () => {
  // Finding R50 (LOW) : le message de restore() promettait de refuser « un blob d'un autre
  // artefact » mais la préimage (VER|DETMATH|stateBytes|knobs) omet la STRUCTURE — ema vs
  // smma (80 octets, 0 knob) partagent le moduleId et le blob croisé permute l'état en
  // silence. Ruling : contrat APPELANT documenté (message+design honnêtes) ; le renforcement
  // (digest structurel en méta) est surfacé à l'owner. CE pin grave le contrat ACTUEL —
  // si la préimage gagne la structure un jour, il flippe INTENTIONNELLEMENT.
  const mk = (src) => { const prog = lowerProgram(src, parseFlux(src).tree); return compileDagWasm(lowerToDag(prog, inferProgram(prog)).dag, { capacity: 64 }); };
  const A = mk('plot ema(close, 10)');
  const B = mk('plot smma(close, 10)');
  assert.ok(A.ok && B.ok);
  const n = 12, arr = (f) => new Float64Array(n).fill(f);
  const data = { time: new Float64Array(n).map((_, i) => 1700000000 + i * 60), open: arr(1), high: arr(2), low: arr(1), close: new Float64Array(n).map((_, i) => 100 + i), volume: arr(1) };
  assert.ok(A.mod.run(data).ok && B.mod.run(data).ok);
  const snapA = A.mod.snapshot();
  // même-programme : round-trip accepté (le contrat central, déjà pinné ailleurs)
  A.mod.restore(snapA);
  // cross-programme à largeur/knobs ÉGAUX : ACCEPTÉ (contrat appelant documenté — pas une promesse)
  B.mod.restore(snapA);
  // largeur ≠ : REFUSÉ contrôlé (le filet qui EST promis)
  const C = mk('plot sma(close, 3) + ema(close, 10)');
  assert.ok(C.ok);
  assert.ok(C.mod.run(data).ok);
  assert.throws(() => C.mod.restore(snapA), /restore :/, 'largeur ≠ : refus contrôlé');
});

test('R53-Z7 — les survivants de mutation sont ÉPINGLÉS : attach valide la surface d’exports ; breadth du sweep (cap 32 + hi/lo/def) ; firstDiff mord à la barre 0 ; off-by-ones exacts de validate', async () => {
  const { attachCompiledFlux, defaultDetImports, firstDiff, buildParamSweep } = await import('./wasm-run.ts').then(async (m) => ({ ...m, ...(await import('./wasm.ts')) }));
  // FINDING R53 : un module wasm VALIDE (magic OK) d'une autre toolchain — sans `memory`
  // (TypeError non contrôlé sur mem.buffer) ou sans `run`/`reset` (attach ok:true puis
  // throw à l'usage) — est rejeté PROPREMENT à l'attache (surface d'exports validée).
  const metaMin = { capacity: 64, pages: 1, totalBytes: 65536, stateBytes: 0, barBase: 0, sinkColumnCount: 0, sinks: [] };
  const empty = attachCompiledFlux(new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]), metaMin, defaultDetImports());
  assert.ok(!empty.ok && /export/.test(empty.error), `module vide valide : rejet NOMMÉ, jamais un throw — ${empty.ok ? '' : empty.error}`);
  const garbage = attachCompiledFlux(new Uint8Array([1, 2, 3, 4]), metaMin, defaultDetImports());
  assert.ok(!garbage.ok && /instanciation/.test(garbage.error), 'magic invalide : rejet contrôlé (inchangé)');
  // R59-Z7 (finding tir-de-sceau : les 2 gardes R53 se BACKSTOPPAIENT) — le module vide
  // ci-dessus n'a NI memory NI fonctions, donc chaque garde retirée laisse l'AUTRE rejeter
  // et `/export/` passe : les mutants M19 (garde memory) / M20 (garde des 5 fns) SURVIVAIENT.
  // Fixtures DISCRIMINANTES (binaryen) qui les tuent INDÉPENDAMMENT — le message précise
  // QUEL export manque, pas juste « export » :
  const bin = (await import('binaryen')).default;
  const REQ = ['run', 'advance', 'warmup', 'beginWindow', 'reset'];
  const forge = (withMemory, fns) => {
    const m = new bin.Module();
    if (withMemory) m.setMemory(1, 1, 'memory');
    for (const fn of fns) { m.addFunction(fn, bin.none, bin.none, [], m.block(null, [])); m.addFunctionExport(fn, fn); }
    const b = new Uint8Array(m.emitBinary()); m.dispose(); return b;
  };
  // B : les 5 fonctions mais PAS de memory → tue M19 (sans la garde memory : `mem.buffer` = TypeError NON CONTRÔLÉ)
  const noMem = attachCompiledFlux(forge(false, REQ), metaMin, defaultDetImports());
  assert.ok(!noMem.ok && /memory.*(absent|invalide)/.test(noMem.error), `module à 5 fns SANS memory : rejet NOMMÉ « memory » — ${noMem.ok ? 'ok?!' : noMem.error}`);
  // C : memory mais `run` MANQUANT → tue M20 (sans la garde des fns : attach ok:true puis run() throw à l'usage)
  const noRun = attachCompiledFlux(forge(true, REQ.filter((f) => f !== 'run')), metaMin, defaultDetImports());
  assert.ok(!noRun.ok && /run.*absent/.test(noRun.error), `module à memory SANS run : rejet NOMMÉ « run » — ${noRun.ok ? 'ok?!' : noRun.error}`);
  // et chaque fonction REQUISE manquante isolément est nommée (breadth des 5 gardes)
  for (const miss of REQ) {
    const r = attachCompiledFlux(forge(true, REQ.filter((f) => f !== miss)), metaMin, defaultDetImports());
    assert.ok(!r.ok && new RegExp(`${miss}.*absent`).test(r.error), `export « ${miss} » manquant : rejet NOMMÉ — ${r.ok ? 'ok?!' : r.error}`);
  }
  // SURVIVANT « cap 32→1 » + « drop hi » : la BREADTH du sweep est épinglée — un knob
  // balaie lo/def/hi (au moins), et le produit multi-knob est plafonné à EXACTEMENT 32.
  const K = (id, lo, hi, def) => ({ id, cell: id, lo, hi, def, bound: hi, kind: 'int' });
  const one = buildParamSweep([K(0, 2, 50, 20)]);
  assert.ok(one.length >= 3 && one.length <= 8, `1 knob : breadth raisonnable (vu ${one.length})`);
  const vals = one.map((m) => m.get(0));
  for (const v of [2, 20, 50]) assert.ok(vals.includes(v), `le sweep contient ${v} (lo/def/hi) — vu [${vals}]`);
  const three = buildParamSweep([K(0, 1, 100, 10), K(1, 1, 100, 20), K(2, 1, 100, 30)]);
  assert.equal(three.length, 32, `multi-knob : cap EXACT à 32 (vu ${three.length})`);
  // SURVIVANT « firstDiff i=0→1 » : une divergence UNIQUEMENT à la barre 0 est détectée
  const a = new Float64Array([1, 2, 3]), b = new Float64Array([9, 2, 3]);
  assert.equal(firstDiff(a, b), 0, 'divergence à la barre 0 : détectée (index 0)');
  assert.equal(firstDiff(a, a), -1, 'identiques : -1');
  assert.equal(firstDiff(new Float64Array([1, 2]), new Float64Array([1, 2, 3])), 2, 'longueurs ≠ : min length');
  // SURVIVANTS off-by-one de validate : les bornes EXACTES sont épinglées des deux côtés
  const prog = lowerProgram('plot close', parseFlux('plot close').tree);
  const d0 = lowerToDag(prog, inferProgram(prog)).dag;
  const N = d0.nodes.length;
  assert.match(validateDagShape({ ...d0, sinks: d0.sinks.map((s) => ({ ...s, deps: [N] })) }) ?? '', /dep de sink .* hors graphe/, 'sink-dep = N : rejeté');
  assert.equal(validateDagShape({ ...d0, sinks: d0.sinks.map((s) => ({ ...s, deps: [N - 1] })) }), null, 'sink-dep = N−1 : légal');
  const NMAX = 10000;
  const delayed = (n) => ({ ...d0, nodes: [...d0.nodes, { id: N, o: { op: 'delay', n }, deps: [N - 1], paramDeps: [], naClass: d0.nodes[N - 1].naClass }], sinks: d0.sinks.map((s) => ({ ...s, deps: [N] })) });
  assert.equal(validateDagShape(delayed(NMAX), NMAX), null, 'délai n = nMax : légal');
  assert.match(validateDagShape(delayed(NMAX + 1), NMAX) ?? '', /délai .* hors/, 'délai n = nMax+1 : rejeté');
  const constNode = (id) => ({ id, o: { op: 'const', v: 1 }, deps: [], paramDeps: [], naClass: 'const' });
  const big = (count) => ({ nodes: Array.from({ length: count }, (_, i) => constNode(i)), sinks: [{ s: 'plot', deps: [0], label: null, kinds: [], names: [null], from: 0, to: 1 }], memPlan: d0.memPlan });
  assert.equal(validateDagShape(big(3072)), null, 'nodes = MAX_NODES (3072) : légal');
  assert.match(validateDagShape(big(3073)) ?? '', /nœuds > maxNodes/, 'nodes = MAX_NODES+1 : rejeté');
});

test('R54-Z7 — les 2 exports OPTIONNELS type-checkés (miroir stageAsset) : warmupRange non-fonction retombe sur le chemin par-barre, jamais un throw ; assetKeys borné', async () => {
  const { attachCompiledFlux, defaultDetImports } = await import('./wasm-run.ts');
  const bin = (await import('binaryen')).default;
  // Finding R54 (LOW, bord exact R53) : warmupRange gardé par `=== undefined` (pas `typeof
  // !== 'function' ` comme son frère stageAsset) — un module étranger l'exportant en GLOBAL
  // attachait ok:true puis throwait à l'usage. Miroir posé ⇒ fallback par-barre.
  const m = new bin.Module();
  m.setMemory(1, 1, 'memory');
  for (const fn of ['run', 'advance', 'warmup', 'beginWindow', 'reset']) { m.addFunction(fn, bin.none, bin.none, [], m.block(null, [])); m.addFunctionExport(fn, fn); }
  m.addGlobal('wr', bin.i32, false, m.i32.const(0)); m.addGlobalExport('wr', 'warmupRange'); // BON nom, MAUVAIS type (global)
  const bytes = new Uint8Array(m.emitBinary());
  const meta = { capacity: 64, pages: 1, totalBytes: 65536, stateBytes: 0, barBase: 0, sinkColumnCount: 0, sinks: [] };
  const r = attachCompiledFlux(bytes, meta, defaultDetImports());
  assert.ok(r.ok, `warmupRange non-fonction : attache (traité comme absent) — ${r.ok ? '' : r.error}`);
  const n = 5, arr = (f) => new Float64Array(n).fill(f);
  const data = { time: arr(1700000000), open: arr(1), high: arr(2), low: arr(1), close: arr(100), volume: arr(1) };
  assert.doesNotThrow(() => r.mod.warmupRange(data, n), 'warmupRange non-fonction : fallback par-barre, JAMAIS un throw à l’usage');
  // assetKeys : le seul tableau de méta qui échappait au jeu de bornes anti-DoS (capacity=0
  // esquivait le check capacity↔layout) — borné désormais comme sinks/paramCells/colOffsets.
  const bare = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
  const big = attachCompiledFlux(bare, { ...meta, capacity: 0, assetKeys: new Array(200000).fill('X') }, defaultDetImports());
  assert.ok(!big.ok && /assetKeys > /.test(big.error), `assetKeys 200k : borné — ${big.ok ? '' : big.error}`);
});

test('R55-Z7 — CLÔTURE PAR CONSTRUCTION de la surface MÉTA : CHAQUE champ (méta ∪ paramCell ∪ sinkMeta, dérivés des objets réels) × 13 hostiles (dont BigInt transport-légal, valueOf/toString-jetants, Symbol, null-proto) — attach/run/advance/warmup/setParams jamais un throw', async () => {
  // Finding R55 (LOW) : validateMeta ne type-checkait que offset/inputId des paramCells — un
  // def BigInt (TRANSPORT-LÉGAL : survit à structuredClone, donc au modèle de menace
  // postMessage/IndexedDB de R53/R54) franchissait la porte et jetait un TypeError NON
  // CONTRÔLÉ à memF64[off>>3]=def (attache, hors try/catch) ; extension pilote : lo/hi
  // objet-valueOf-jetant faisaient jeter run() dans badPeriod (contrat RunError, jamais un
  // throw). Jumeau de SURFACE de R49 (le fix DAG — type de input.def — jamais porté côté
  // méta). CE test ferme la CLASSE comme R48 la ferme côté DAG : les champs sont DÉRIVÉS
  // des objets réels (Object.keys) — un champ de méta/paramCell/sinkMeta ajouté demain
  // entre dans le balayage sans geste manuel. Il aurait attrapé R53 + R54 + R55.
  // Loi : attach ne jette JAMAIS (rejet nommé ou ok) ; si ok, l'API sans-throw (run/advance/
  // beginWindow/warmup/setParams) tient — reset/restore/snapshotInto = throws CONTRÔLÉS
  // documentés, HORS loi (résiduels ratifiés).
  const { attachCompiledFlux, defaultDetImports } = await import('./wasm-run.ts');
  const { compileDagWasmPack } = await import('./wasm.ts');
  const src = 'k = input(20, 2..200)\nplot sma(close, k)';
  const prog = lowerProgram(src, parseFlux(src).tree);
  const pk = compileDagWasmPack(lowerToDag(prog, inferProgram(prog)).dag, { capacity: 64 });
  assert.ok(pk.ok, 'pack knobé compilable');
  const { bytes, meta } = pk.mod;
  assert.ok((meta.paramCells?.length ?? 0) > 0, 'le pack a des cellules de knobs (sinon la clôture est CREUSE)');
  const n = 8, mk = (f) => new Float64Array(n).fill(f);
  const data = { time: new Float64Array(n).map((_, i) => 1700000000 + i * 60), open: mk(1), high: mk(2), low: mk(1), close: mk(100.5), volume: mk(1) };
  const bar = { time: 1700009999, open: 1, high: 2, low: 1, close: 101, volume: 1 };
  // R56-Z7 : + les 3 hostiles à MÉTHODE — le valueOf-jetant passait PAR CHANCE dans les
  // messages (`${v}` = ToString, n'appelle jamais valueOf) ; ses frères toString-jetant /
  // Symbol / null-proto jetaient À LA CONSTRUCTION du message de rejet (et aux lookups clés).
  const HOSTILE = [['null', null], ['undef', undefined], ['42', 42], ['"x"', 'x'], ['{}', {}], ['[]', []], ['[null]', [null]], ['[42]', [42]], ['5n', 5n], ['valueOf-throw', { valueOf() { throw new Error('boom-valueOf'); } }], ['toString-throw', { toString() { throw new Error('boom-toString'); } }], ['Symbol', Symbol('hostile')], ['null-proto', Object.create(null)]];
  const bad = [];
  let cells = 0;
  const sweep = (label, m) => {
    cells++;
    let r;
    try { r = attachCompiledFlux(bytes, m, defaultDetImports()); } catch (e) { bad.push(`${label} : attach THROW ${String(e && e.message).slice(0, 60)}`); return; }
    if (!r.ok) return; // rejet NOMMÉ = loi respectée
    try {
      const rr = r.mod.run(data);
      if (rr.ok) { r.mod.advance(bar); r.mod.beginWindow(); r.mod.warmup(bar); }
      r.mod.setParams(new Map([[0, 21]]));
    } catch (e) { bad.push(`${label} : usage THROW ${String(e && e.message).slice(0, 60)}`); }
  };
  for (const f of Object.keys(meta)) for (const [hl, h] of HOSTILE) sweep(`meta.${f}=${hl}`, { ...meta, [f]: h });
  for (const f of [...new Set(meta.paramCells.flatMap((c) => Object.keys(c)))]) for (const [hl, h] of HOSTILE) sweep(`paramCell.${f}=${hl}`, { ...meta, paramCells: meta.paramCells.map((c) => ({ ...c, [f]: h })) });
  for (const f of [...new Set(meta.sinks.flatMap((s) => Object.keys(s)))]) for (const [hl, h] of HOSTILE) sweep(`sinkMeta.${f}=${hl}`, { ...meta, sinks: meta.sinks.map((s) => ({ ...s, [f]: h })) });
  // assetKeys est ABSENT d'une méta mono-actif (le balayage dérivé ne le voit pas) : cellules manuelles
  for (const [hl, h] of HOSTILE) sweep(`assetKeys=${hl}`, { ...meta, assetKeys: h });
  assert.deepEqual(bad, [], `cellules hors-loi (${bad.length}) :\n  ${bad.join('\n  ')}`);
  assert.ok(cells > 150, `couverture attendue (vu ${cells} cellules)`);
  // TÉMOINS DIRECTIONNELS (tuent les mutants « check retiré » — le balayage seul accepte un
  // rejet manquant si le runtime ne jette pas, ex. period truthy) :
  const att = (m) => attachCompiledFlux(bytes, m, defaultDetImports());
  const cellForge = (field, v) => ({ ...meta, paramCells: meta.paramCells.map((c) => ({ ...c, [field]: v })) });
  const benign = att(meta);
  assert.ok(benign.ok && benign.mod.run(data).ok, 'méta NON forgée : attache et run (le fix ne sur-rejette pas)');
  assert.match(att(cellForge('def', 5n)).error ?? '', /def de cellule de param non-numérique \(bigint\)/, 'def BigInt : rejet NOMMÉ (le vecteur transport-légal du finding)');
  assert.match(att(cellForge('lo', { valueOf() { throw new Error('x'); } })).error ?? '', /lo de cellule de param invalide/, 'lo valueOf-jetant : rejet NOMMÉ (sinon run() jetait dans badPeriod)');
  assert.match(att(cellForge('hi', { valueOf() { throw new Error('x'); } })).error ?? '', /hi de cellule de param invalide/, 'hi valueOf-jetant : rejet NOMMÉ');
  assert.match(att(cellForge('period', {})).error ?? '', /period de cellule de param invalide/, 'period non-booléen : rejet NOMMÉ (truthiness silencieuse fermée)');
  assert.match(att(cellForge('lo', undefined)).error ?? '', /lo de cellule de param invalide \(undefined\)/, 'lo=undefined : hors contrat number|null, rejeté');
  assert.match(att({ ...meta, assetKeys: 'xy' }).error ?? '', /assetKeys doit être un tableau \(string\)/, 'assetKeys string (porteur de .length) : rejet NOMMÉ — uploadAssets aurait itéré au-delà des nCols validées');
  // direction inverse de la garde de TYPE : NaN EST un number — PASSE la porte (domaine
  // moteurs, concordant R49 côté DAG) ; sur une cellule de PÉRIODE le runtime le rejette
  // CONTRÔLÉ (badPeriod), jamais un throw.
  const nanDef = att(cellForge('def', NaN));
  assert.ok(nanDef.ok, 'def=NaN : la garde est de TYPE, pas de valeur — attache');
  const nanRun = nanDef.mod.run(data);
  assert.ok(!nanRun.ok && /longueur/.test(nanRun.error), `def=NaN sur cellule période : run le rejette CONTRÔLÉ (§3.2.7) — ${nanRun.ok ? 'ok?!' : nanRun.error}`);
  // R56-Z7 — témoins des MESSAGES sûrs (le mutant « show → String » ne serait tué que par
  // les cellules du balayage ; ces 3 pins nomment la sémantique exacte) :
  const tsT = { toString() { throw new Error('boom'); } };
  assert.match(att({ ...meta, capacity: tsT }).error ?? '', /capacity = «object imprésentable» \(entier ≥ 0 exigé\)/, 'message de rejet sur valeur imprésentable : nommé par typeof, jamais un throw');
  assert.match(att({ ...meta, capacity: Symbol('h') }).error ?? '', /capacity = Symbol\(h\)/, 'Symbol : présenté par String() (description lisible)');
  // R56-Z7 — ÉLÉMENT d'assetKeys = PROPERTY KEY au runtime : le repro exact (capacity=0
  // esquive la borne layout ; n=0 + data.assets présent atteignait `data.assets?.[keys[a]]`
  // = ToPropertyKey → run() jetait NON CONTRÔLÉ). Rejeté à l'attache désormais.
  assert.match(att({ ...meta, assetKeys: [tsT], capacity: 0 }).error ?? '', /assetKey non-string \(object\)/, 'assetKey élément non-string : rejet NOMMÉ (sinon ToPropertyKey jetait dans run)');
  assert.match(att({ ...meta, assetKeys: [Symbol('h')], capacity: 0 }).error ?? '', /assetKey non-string \(symbol\)/, 'assetKey élément Symbol : rejet NOMMÉ');
});

test('R56-Z7 — CLÔTURE des hostiles à MÉTHODE côté DAG : CHAQUE champ de nœud (id/deps/paramDeps/o.* DÉRIVÉS des objets réels, corps de scan compris) × {toString-jetant, Symbol, null-proto} × 7 voies — jamais un throw, ni au MESSAGE ni au LOOKUP DE CLÉ ; compile-jambes concordantes', async () => {
  // Finding R56 (LOW, bord exact de R55) : les MESSAGES de rejet interpolaient la valeur
  // hostile BRUTE (`${meta[k]}`, `String(o.op)`) — un objet à toString jetant ou null-proto
  // jette À LA CONSTRUCTION du message (le valueOf-jetant de la clôture R55 passait PAR
  // CHANCE : ToString n'appelle jamais valueOf) ; et les LOOKUPS DE CLÉ (`FIXED_ARITY[op]`,
  // `Object.hasOwn(KERNELS, id)`, `fn in MATH1`, `data.assets?.[key]`) coercent la clé =
  // même throw AVANT tout message. Sœurs trouvées au fix par CE balayage : const.v (top +
  // corps de scan) et input.def non type-checkés — validate acceptait, batch jetait à la
  // coercion (out.fill/clamp), wasm/pack jetaient à f64.const pendant que merged rejetait
  // (compile-jambes DISCORDANTES). Fixes : show() partagé (String gardé, typeof en repli)
  // à tous les sites de message forge-exposés (validate + validateMeta + miroirs batch/
  // live) ; gardes typeof AVANT tout lookup clé ; const.v/input.def type-checkés (jumeaux
  // R49) dans validate ET les miroirs tri-moteurs ; éléments d'assetKeys string (pin R55).
  // v/def = NaN restent des numbers : domaine moteurs, résiduels ratifiés INCHANGÉS.
  const { costOfDag } = await import('./cost.ts');
  const { compileDagWasmPack, compileMergedDagWasm } = await import('./wasm.ts');
  const SRC = 's = sma(close, 3)\nk = input(5, 2..50)\nplot bollinger(close, 20)\nmark close > open "up {s}"\nplot sma(close, k) { color: (close > open) ? up : down }\nq = scan(close, (p) -> 0.1 * close + 0.9 * p)\nplot q';
  const prog = lowerProgram(SRC, parseFlux(SRC).tree);
  const base = lowerToDag(prog, inferProgram(prog)).dag;
  assert.ok(base, 'programme riche lowerable (input + kernels + mark + couleur + scan)');
  const n = 6, mk = (f) => new Float64Array(n).fill(f);
  const data = { time: new Float64Array(n).map((_, i) => 1700000000 + i * 60), open: mk(1), high: mk(2), low: mk(1), close: mk(100.5), volume: mk(1) };
  const HOSTILE = [
    ['tsThrow', { toString() { throw new Error('boom-toString'); } }],
    ['Symbol', Symbol('hostile')],
    ['nullProto', Object.create(null)],
  ];
  let cells = 0; const bad = [];
  const voie = (fn) => { try { const r = fn(); return r === null ? 'OK' : (r && r.ok === false) ? 'REJ' : (r && r.ok === true) ? 'OK' : typeof r === 'string' ? 'REJv' : typeof r === 'number' ? (Number.isFinite(r) && r > 0 ? 'OK' : 'REJv') : 'OK?'; } catch (e) { return `THROW(${String(e && e.message).slice(0, 45)})`; } };
  const sweep = (label, forged) => {
    cells++;
    const rs = [
      voie(() => validateDagShape(forged)),
      voie(() => runDag(forged, data)),
      voie(() => { const l = makeLive(forged); if (l && l.ok === false) return l; try { l.advance?.(data, 0); } catch { return { ok: false }; } return { ok: true }; }),
      voie(() => { const v = validateDagShape(forged); if (v !== null) return v; return costOfDag(forged); }), // coût : contrat = dag VALIDÉ seulement
    ];
    const comp = [
      voie(() => compileDagWasm(forged, { capacity: 64 })),
      voie(() => compileDagWasmPack(forged, { capacity: 64 })),
      voie(() => compileMergedDagWasm([forged], { capacity: 64 })),
      voie(() => compileMergedDagWasm([base, forged], { capacity: 64 })),
    ];
    const all = [...rs, ...comp];
    if (all.some((r) => r.startsWith('THROW'))) bad.push(`${label} : [${all.join(' ')}]`);
    else if (new Set(comp.map((r) => (r === 'REJ' || r === 'REJv') ? 'R' : 'O')).size > 1) bad.push(`${label} : compile discordant [${comp.join(' ')}]`);
  };
  for (const f of Object.keys(base)) for (const [hl, h] of HOSTILE) sweep(`dag.${f}=${hl}`, { ...base, [f]: h });
  for (const f of [...new Set(base.sinks.flatMap((s) => Object.keys(s)))]) for (const [hl, h] of HOSTILE) sweep(`sink.${f}=${hl}`, { ...base, sinks: base.sinks.map((s) => ({ ...s, [f]: h })) });
  const N = base.nodes.length;
  for (let i = 0; i < N; i++) {
    for (const [hl, h] of HOSTILE) {
      sweep(`n[${i}].id=${hl}`, { ...base, nodes: base.nodes.map((nd, j) => j === i ? { ...nd, id: h } : nd) });
      sweep(`n[${i}].deps=[${hl}]`, { ...base, nodes: base.nodes.map((nd, j) => j === i ? { ...nd, deps: [h] } : nd) });
      sweep(`n[${i}].paramDeps=[${hl}]`, { ...base, nodes: base.nodes.map((nd, j) => j === i ? { ...nd, paramDeps: [h] } : nd) });
      for (const f of Object.keys(base.nodes[i].o)) {
        sweep(`n[${i}].o.${f}=${hl}`, { ...base, nodes: base.nodes.map((nd, j) => j === i ? { ...nd, o: { ...nd.o, [f]: h } } : nd) });
      }
    }
  }
  const si = base.nodes.findIndex((nd) => nd.o.op === 'scan' || nd.o.op === 'gscan');
  assert.ok(si >= 0, 'le programme porte un scan (sinon la clôture de corps est CREUSE)');
  const B = base.nodes[si].o.body;
  const withBody = (body) => ({ ...base, nodes: base.nodes.map((nd, j) => j === si ? { ...nd, o: { ...nd.o, body } } : nd) });
  for (let k = 0; k < B.nodes.length; k++) for (const [hl, h] of HOSTILE) {
    for (const f of Object.keys(B.nodes[k].o)) {
      sweep(`body[${k}].o.${f}=${hl}`, withBody({ ...B, nodes: B.nodes.map((bn, j) => j === k ? { ...bn, o: { ...bn.o, [f]: h } } : bn) }));
    }
    sweep(`body.roots=[${hl}]`, withBody({ ...B, roots: [h] }));
  }
  // forge MANUELLE : math en corps avec fn hostile (le corps réel n'a pas de math — sans elle
  // la garde de clé `fn in MATH1` de badScanBody resterait hors balayage)
  for (const [hl, h] of HOSTILE) {
    sweep(`body.math.fn=${hl}`, withBody({ ...B, nodes: B.nodes.map((bn, j) => j === 1 ? { ...bn, o: { op: 'math', fn: h }, deps: [0] } : bn) }));
  }
  assert.deepEqual(bad, [], `cellules hors-loi (${bad.length}) :\n  ${bad.join('\n  ')}`);
  assert.ok(cells > 250, `couverture attendue (vu ${cells} cellules)`);
  // TÉMOINS DIRECTIONNELS — sémantique exacte des gardes (le balayage prouve la loi, pas le message) :
  const tsT = { toString() { throw new Error('boom'); } };
  const ci = base.nodes.findIndex((nd) => nd.o.op === 'const');
  const ii = base.nodes.findIndex((nd) => nd.o.op === 'input');
  const forgeO = (idx, patch) => ({ ...base, nodes: base.nodes.map((nd, j) => j === idx ? { ...nd, o: { ...nd.o, ...patch } } : nd) });
  assert.match(validateDagShape(forgeO(ci, { v: tsT })) ?? '', /const \d+ v non-numérique \(object\)/, 'const.v non-number : validate le NOMME (jumeau R49-def)');
  assert.equal(validateDagShape(forgeO(ci, { v: NaN })), null, 'const.v=NaN : garde de TYPE seulement — domaine moteurs (résiduel ratifié)');
  const bImp = runDag(forgeO(ci, { v: tsT }), data);
  assert.ok(!bImp.ok && /const \d+ v non-numérique \(object\) \(batch\)/.test(bImp.error), `miroir batch const.v : rejet nommé — ${bImp.ok ? 'ok?!' : bImp.error}`);
  const lImp = makeLive(forgeO(ci, { v: tsT }));
  assert.ok(lImp.ok === false && /\(live\)/.test(lImp.error), 'miroir live const.v : rejet nommé');
  const bDef = runDag(forgeO(ii, { def: tsT }), data);
  assert.ok(!bDef.ok && /def non-numérique \(object\) \(batch\)/.test(bDef.error), `miroir batch input.def : rejet nommé (sinon le clamp ToPrimitive jetait) — ${bDef.ok ? 'ok?!' : bDef.error}`);
  // totalité DIRECTE des helpers exportés (leur contrat « TOTAL, jamais un throw » en appel
  // direct — la voie validate rejette la dep AVANT le proj, seul l'appel direct exerce ceci)
  assert.doesNotThrow(() => opEnumErrorOf({ op: tsT }), 'opEnumErrorOf : op hostile sans throw');
  assert.doesNotThrow(() => arityErrorOf({ op: tsT }, 2), 'arityErrorOf : lookup FIXED_ARITY gardé');
  assert.doesNotThrow(() => arityErrorOf({ op: 'kernel', id: tsT }, 1), 'arityErrorOf : hasOwn(KERNELS, id) gardé');
  assert.doesNotThrow(() => paramArityErrorOf({ op: 'kernel', id: tsT }, 0), 'paramArityErrorOf : hasOwn gardé');
  assert.doesNotThrow(() => projErrorOf({ op: 'kernel', field: null, id: tsT }, 'x'), 'projErrorOf : hasOwn gardé');
  assert.doesNotThrow(() => bodyArityErrorOf({ op: tsT }, 1), 'bodyArityErrorOf : lookup BODY_ARITY gardé');
  assert.doesNotThrow(() => badScanBody({ fields: null, body: { nodes: [{ o: { op: 'math', fn: tsT }, deps: [] }], roots: [0] } }, 0, 'batch'), 'badScanBody : `fn in MATH1` gardé (ToPropertyKey)');
  // show() lui-même — la sémantique des 3 classes :
  assert.equal(show(42), '42', 'show : nombre inchangé');
  assert.equal(show(Symbol('x')), 'Symbol(x)', 'show : Symbol via String() (lisible, sans throw)');
  assert.equal(show(tsT), '«object imprésentable»', 'show : toString-jetant → typeof');
  assert.equal(show(Object.create(null)), '«object imprésentable»', 'show : null-proto → typeof');
});

test('R59-Z7 — durcissement du ruling owner (parité R56 sur la surface hors-totalité) : current() et snapshotInto() sur un INDEX forgé toString-jetant/Symbol ne jettent plus NON CONTRÔLÉ', async () => {
  // R58 a OBSERVÉ (pas un finding alors — surface hors totalité ratifiée, index entiers en
  // prod) : current(sinkIdx forgé) coerce à `meta.sinks[sinkIdx]` (ToPropertyKey → throw) ;
  // snapshotInto(_, at forgé) construisait son message avec `${at}`/`${at+2+cells}` (classe
  // R56 : le throw CONTRÔLÉ du tampon-court virait au throw NON CONTRÔLÉ). Le ruling owner
  // (durcir au sceau OU au prochain reset) s'applique : R59 reset ⇒ durci ICI. current rend
  // NaN sur index invalide (contrat) ; snapshotInto reste un throw CONTRÔLÉ à message sûr.
  const { compileDagWasm } = await import('./wasm.ts');
  const prog = lowerProgram('plot sma(close, 3)', parseFlux('plot sma(close, 3)').tree);
  const r = compileDagWasm(lowerToDag(prog, inferProgram(prog)).dag, { capacity: 64 });
  assert.ok(r.ok);
  const n = 6, mk = (f) => new Float64Array(n).fill(f);
  assert.ok(r.mod.run({ time: new Float64Array(n).map((_, i) => 1700000000 + i * 60), open: mk(1), high: mk(2), low: mk(1), close: mk(100.5), volume: mk(1) }).ok);
  const tsT = { toString() { throw new Error('boom-toString'); } };
  const sym = Symbol('hostile');
  // current : index forgé → NaN (jamais un throw), les DEUX positions
  assert.doesNotThrow(() => r.mod.current(tsT, 0), 'current(sinkIdx toString-jetant) : pas de throw');
  assert.ok(Number.isNaN(r.mod.current(tsT, 0)), 'current(sinkIdx forgé) = NaN (contrat index invalide)');
  assert.ok(Number.isNaN(r.mod.current(0, sym)), 'current(colIdx Symbol) = NaN');
  assert.equal(r.mod.current(0, 0), r.mod.current(0, 0), 'current(0,0) légal inchangé (fini)');
  // snapshotInto : offset forgé → throw CONTRÔLÉ (Error nommée), jamais la TypeError de coercion
  const buf = new Float64Array(2 + r.mod.stateWidth + 8);
  assert.throws(() => r.mod.snapshotInto(buf, tsT), (e) => e instanceof Error && /snapshotInto : tampon [\s\S]*trop court[\s\S]*offset «object imprésentable»/.test(e.message), 'snapshotInto(_, at toString-jetant) : throw CONTRÔLÉ à message sûr');
  assert.throws(() => r.mod.snapshotInto(buf, sym), (e) => e instanceof Error && /offset Symbol\(hostile\)/.test(e.message), 'snapshotInto(_, at Symbol) : message via show()');
  // direction bénigne : snapshotInto légal écrit le blob (le durcissement ne sur-rejette pas)
  assert.doesNotThrow(() => r.mod.snapshotInto(buf, 0), 'snapshotInto(_, 0) légal : écrit sans throw');
  assert.equal(buf[0], r.mod.snapshot()[0], 'snapshotInto @0 ≡ snapshot() (magic identique — pas de régression)');
});

test('R60-Z7 — longueur de colonne FORGÉE (data.close.length non-entier) : run/warmupRange/runDag rejettent PROPREMENT — RangeError/TypeError non contrôlés et silent-wrong (NaN→0 barres, 2.5→floor) morts', async () => {
  // Finding R60-F1 (LOW, totalité API-host sur l'argument DATA — la surface que R55/R56 ne
  // closaient pas : elles closaient DAG et MÉTA) : `n = data.close.length` alimentait bitCopy
  // sans être lui-même gardé — `-1 > cap` = false et `c.length < -1` = false désarmaient les
  // 2 gardes de forme ⇒ RangeError « Invalid typed array length » NON CONTRÔLÉ (contrat
  // écrit : « RunError, jamais un throw ») ; BigInt 5n ⇒ TypeError ; NaN/2.5 ⇒ ok:true
  // silent-wrong. En prod data est en Float64Array (length entier ≥ 0) — chemin forge seul ;
  // l'interp (oracle de la gate) jetait IDENTIQUEMENT : miroir (batch) posé.
  const prog = lowerProgram('plot ema(close, 3)', parseFlux('plot ema(close, 3)').tree);
  const dag = lowerToDag(prog, inferProgram(prog)).dag;
  const c = compileDagWasm(dag, { capacity: 64 });
  assert.ok(c.ok);
  const arr = (f, n = 8) => new Float64Array(n).fill(f);
  const dataWith = (len) => ({ time: arr(1700000000), open: arr(1), high: arr(2), low: arr(1), close: { length: len }, volume: arr(1) });
  const RE = /longueur de colonne .* invalide \(entier ≥ 0 exigé\)/;
  for (const [nm, len] of [['-1', -1], ['NaN', NaN], ['2.5', 2.5], ['Infinity', Infinity], ['BigInt 5n', 5n]]) {
    let r;
    assert.doesNotThrow(() => { r = c.mod.run(dataWith(len)); }, `run(close.length=${nm}) : jamais un throw`);
    assert.ok(!r.ok && RE.test(r.error), `run(close.length=${nm}) : rejet NOMMÉ — vu ${r.ok ? 'ok:true (silent-wrong)' : r.error}`);
    let ri;
    assert.doesNotThrow(() => { ri = runDag(dag, dataWith(len)); }, `runDag(close.length=${nm}) : jamais un throw (oracle de la gate)`);
    assert.ok(!ri.ok && /longueur de colonne .* \(batch\)/.test(ri.error), `runDag(close.length=${nm}) : rejet miroir (batch) — vu ${ri.ok ? 'ok:true' : ri.error}`);
  }
  // warmupRange : contrat local « malformé = throw CONTRÔLÉ » (patron « colonnes absentes »)
  assert.throws(() => c.mod.warmupRange(dataWith(-1)), (e) => e instanceof Error && RE.test(e.message), 'warmupRange(close.length=-1) : throw CONTRÔLÉ nommé (plus le RangeError du bitCopy)');
  assert.throws(() => c.mod.warmupRange(dataWith(NaN)), (e) => e instanceof Error && RE.test(e.message), 'warmupRange(close.length=NaN) : throw CONTRÔLÉ (plus le true silencieux)');
  // direction bénigne : la garde ne mord JAMAIS le légal (length entier ≥ 0 réel)
  const legal = { time: arr(1700000000), open: arr(1), high: arr(2), low: arr(1), close: arr(100), volume: arr(1) };
  const ok = c.mod.run(legal);
  assert.ok(ok.ok && ok.sinks[0].columns[0].length === 8, 'run(données réelles 8 barres) : ok:true 8 barres (zéro octet bougé)');
  assert.ok(runDag(dag, legal).ok, 'runDag(données réelles) : ok (miroir bénin)');
});

test('R60-Z7 — FILET DE MUTATION des gardes structurelles (classe R59 systématisée) : chaque garde validateMeta/attach/gdelay a sa fixture DISCRIMINANTE (match du message EXACT — un backstop ne peut pas faire passer le pin)', async () => {
  // Finding R60-F2 (LOW, trou-de-harnais) : le banc de mutation (456 tests) laissait SURVIVRE
  // stateBytes%8 (load-bearing : retirée, une méta {stateBytes+4, barBase+4} attache ok:true
  // puis run() jette RangeError « start offset … multiple of 8 » au bitCopy — le meta.json
  // d'un pack OPEN est forgeable) et gdelay-bound (retirée : sur-allocation du ring @clock —
  // le jumeau chart-domaine delay EST pinné plus haut, le jumeau gated ne l'était pas). Les 5
  // autres survivantes (pages-cover, usedCols, colOffset-perbound, sinks-len, mem-bytes) sont
  // ÉQUIVALENTES à l'usage (accept-safe silent-wrong sur pack forgé) — pinnées PAR DIRECTION
  // pour compléter le filet : match STRICT du message (leçon R59 : une fixture qui satisfait
  // 2 gardes à la fois ne discrimine rien).
  const m = new binaryen.Module();
  m.setMemory(1, 1, 'memory');
  for (const fn of ['run', 'advance', 'warmup', 'beginWindow', 'reset']) { m.addFunction(fn, binaryen.none, binaryen.none, [], m.block(null, [])); m.addFunctionExport(fn, fn); }
  const bytes = new Uint8Array(m.emitBinary());
  const base = { capacity: 64, pages: 1, totalBytes: 65536, stateBytes: 0, barBase: 0, sinkColumnCount: 0, sinks: [] };
  const att = (meta) => attachCompiledFlux(bytes, meta, defaultDetImports());
  const REJ = (nm, meta, re) => { const r = att(meta); assert.ok(!r.ok && re.test(r.error), `${nm} : rejet nommé attendu — vu ${r.ok ? 'ok:true (garde morte ?)' : r.error}`); };
  // stateBytes % 8 — les DEUX champs forgés ENSEMBLE : la garde de couplage barBase===stateBytes
  // absorberait une fixture qui ne mute que stateBytes (backstop non discriminant, leçon R59)
  REJ('stateBytes 12 non multiple de 8', { ...base, stateBytes: 12, barBase: 12 }, /stateBytes incohérent/);
  REJ('pages 0 < layout', { ...base, pages: 0 }, /pages < layout/);
  REJ('usedCols 64 (bit 7)', { ...base, usedCols: 64 }, /usedCols = 64/);
  REJ('usedCols -1', { ...base, usedCols: -1 }, /usedCols = -1/);
  REJ('colOffset 65536 hors layout', { ...base, sinkColumnCount: 1, sinks: [{ s: 'plot', label: null, kinds: [], names: [null], colOffsets: [65536] }] }, /offset de colonne 65536 hors layout/);
  REJ('3073 sinks > MAX_NODES', { ...base, sinks: Array.from({ length: 3073 }, () => ({ s: 'plot', label: null, kinds: [], names: [null], colOffsets: [] })) }, /3073 sinks > 3072/);
  REJ('pages déclarées 2 ≠ mémoire réelle 1 page', { ...base, pages: 2, totalBytes: 131072 }, /mémoire 65536 ≠ pages déclarées 2/);
  // directions bénignes : bornes EXACTES légales (le filet ne sur-rejette pas)
  assert.ok(att(base).ok, 'méta minimale légale : attache');
  assert.ok(att({ ...base, sinkColumnCount: 1, sinks: [{ s: 'plot', label: null, kinds: [], names: [null], colOffsets: [65536 - 64 * 8] }] }).ok, 'colOffset à la borne EXACTE (totalBytes − cap·8) : légal');
  // gdelay : bornes exactes — jumeau gated du pin delay ci-dessus (survivant DV-gdelay-bound)
  const prog = lowerProgram('plot close', parseFlux('plot close').tree);
  const d0 = lowerToDag(prog, inferProgram(prog)).dag;
  const N = d0.nodes.length, NMAX = 10000;
  const gdelayed = (n) => ({ ...d0, nodes: [...d0.nodes, { id: N, o: { op: 'gdelay', n }, deps: [N - 1, N - 1], paramDeps: [], naClass: d0.nodes[N - 1].naClass }], sinks: d0.sinks.map((s) => ({ ...s, deps: [N] })) });
  assert.equal(validateDagShape(gdelayed(NMAX), NMAX), null, 'gdelay n = nMax : légal');
  assert.match(validateDagShape(gdelayed(NMAX + 1), NMAX) ?? '', /gdelay .* hors/, 'gdelay n = nMax+1 : rejeté');
  assert.match(validateDagShape(gdelayed(-1), NMAX) ?? '', /gdelay .* hors/, 'gdelay n = -1 : rejeté');
  assert.match(validateDagShape(gdelayed(2.5), NMAX) ?? '', /gdelay .* hors/, 'gdelay n = 2.5 : rejeté');
});

test('R61-Z7 — colonne primaire FORGÉE non-Float64Array à length ENTIER valide (le bord exact de R60) : run/warmupRange/runDag rejettent EN MIROIR — la RangeError du bitCopy et le SPLIT I7 silencieux (wasm stale ok:true ≠ interp indexé ok:true) sont morts', async () => {
  // Finding R61-F1 (LOW, forge-only) : la garde de forme `!c || c.length < n` laissait passer
  // tout PORTEUR de length entier — {length:5, buffer:ArrayBuffer(0)} → RangeError NON
  // CONTRÔLÉE au bitCopy (« Invalid typed array length ») ; array JS [10..50] → bitCopy
  // no-op ⇒ wasm servait les colonnes STALE du corpus de gate ok:true pendant que l'interp
  // INDEXAIT (10..50) ok:true : deux accepts INCOHÉRENTS, le split I7 le plus franc de la
  // lane. La voie ACTIFS (uploadAssets) et la compile (pass-6) gardaient déjà instanceof —
  // run() était le seul maillon nu ; le RangeError brut de warmupRange n'était pas son
  // throw contrôlé documenté. Fixtures array-JS historiques du fichier converties (le
  // contrat BarData a toujours été « colonnes f64 » — elles exploitaient la permissivité).
  const prog = lowerProgram('plot close', parseFlux('plot close').tree);
  const dag = lowerToDag(prog, inferProgram(prog)).dag;
  const c = compileDagWasm(dag, { capacity: 64 });
  assert.ok(c.ok);
  const n = 5, arr = (f) => new Float64Array(n).fill(f);
  const dataWith = (close) => ({ time: arr(1700000000), open: arr(1), high: arr(2), low: arr(1), close, volume: arr(1) });
  const REW = /non-Float64Array/;
  for (const [nm, close] of [
    ['objet buffer-court', { length: n, buffer: new ArrayBuffer(0) }],
    ['array JS [10..50]', [10, 20, 30, 40, 50]],
    ['objet nu {length:5}', { length: n }],
  ]) {
    let r;
    assert.doesNotThrow(() => { r = c.mod.run(dataWith(close)); }, `run(close=${nm}) : jamais un throw`);
    assert.ok(!r.ok && REW.test(r.error), `run(close=${nm}) : rejet NOMMÉ — vu ${r.ok ? 'ok:true (stale silencieux)' : r.error}`);
    let ri;
    assert.doesNotThrow(() => { ri = runDag(dag, dataWith(close)); }, `runDag(close=${nm}) : jamais un throw`);
    assert.ok(!ri.ok && /non-Float64Array[\s\S]*\(batch\)/.test(ri.error), `runDag(close=${nm}) : rejet MIROIR (le split accept/accept est mort) — vu ${ri.ok ? 'ok:true' : ri.error}`);
  }
  assert.throws(() => c.mod.warmupRange(dataWith({ length: n, buffer: new ArrayBuffer(0) })), (e) => e instanceof Error && REW.test(e.message), 'warmupRange(colonne forgée) : throw CONTRÔLÉ nommé (plus la RangeError brute du bitCopy)');
  // directions bénignes : Float64Array pleine ET subarray (vue) passent — zéro sur-rejet
  const okFull = c.mod.run(dataWith(arr(100)));
  assert.ok(okFull.ok && okFull.sinks[0].columns[0][4] === 100, 'run(Float64Array réelle) : ok');
  const okSub = c.mod.run(dataWith(new Float64Array(12).fill(7).subarray(0, n)));
  assert.ok(okSub.ok && okSub.sinks[0].columns[0][0] === 7, 'run(subarray) : ok (une VUE est une Float64Array)');
  assert.ok(runDag(dag, dataWith(arr(100))).ok, 'runDag(Float64Array réelle) : ok (miroir bénin)');
  // le pin historique « longueurs inégales » reste vrai : une AUTRE colonne typée courte rejette
  const short = c.mod.run({ ...dataWith(arr(100)), volume: new Float64Array(2) });
  assert.ok(!short.ok && /longueurs inégales/.test(short.error), 'volume Float64Array court : toujours le rejet longueurs inégales');
});

test('R61-Z7 — AUDIT PILOTE de la classe entière (ruling owner : balayer les frères AVANT la revue suivante) : bar method-hostile, inputs forgés, fallback warmupRange — totalité + parité live≡wasm', async () => {
  // Ordre owner (R61) : ne plus laisser la « variante adjacente » au round suivant — le pilote
  // balaie LUI-MÊME la classe « entrée appelant insuffisamment gardée » sur TOUTE la surface
  // API-host. 4 trous frères trouvés et fixés d'un bloc : (1) advance/warmup passaient les
  // champs de bar BRUTS au boundary wasm (ToNumber : valueOf-jetant/Symbol/BigInt = throw NON
  // CONTRÔLÉ — le contrat documente « champ absent = NaN barre na ») ; le live stockait l'objet
  // et jetait TARD au store Float64Array → coercition f64() MIROIR aux 2 moteurs ; (2) idem
  // stageAssets (champs d'actif de bar) ; (3) runDag/makeLive sans garde `inputs.get callable`
  // (la compile l'avait — TypeError au premier knob côté oracle) + les VALEURS d'inputs
  // non-number circulaient (throw à la comparaison/l'arith aux 3 moteurs) → miroir setParams :
  // non-number IGNORÉ (fallback def) ; (4) le FALLBACK par-barre de warmupRange (octets
  // pré-É6) lisait `ab.time[i]` sans garde (actif forgé sans colonnes = TypeError) →
  // pré-validation miroir uploadAssets (F64 désalignée = throw contrôlé batch-identique).
  const vThrow = { valueOf() { throw new Error('boom-valueOf'); } };
  const N = 5, arr = (f) => new Float64Array(N).fill(f);
  const legal = () => ({ time: arr(1700000000), open: arr(1), high: arr(2), low: arr(1), close: arr(100), volume: arr(1) });
  // ── (1) bar method-hostile : advance/warmup wasm + parité live (NaN ≡ NaN, BigInt ≡ BigInt)
  const prog = lowerProgram('plot close', parseFlux('plot close').tree);
  const dag = lowerToDag(prog, inferProgram(prog)).dag;
  const c = compileDagWasm(dag, { capacity: 64 });
  assert.ok(c.ok);
  for (const [nm, bad] of [['valueOf-jetant', vThrow], ['Symbol', Symbol('x')], ['BigInt 5n', 5n]]) {
    assert.doesNotThrow(() => { c.mod.reset(); c.mod.advance({ time: 1, open: 1, high: 1, low: 1, close: bad, volume: 1 }); }, `advance(close=${nm}) : jamais un throw (contrat barre na)`);
    assert.doesNotThrow(() => { c.mod.reset(); c.mod.warmup({ time: bad, open: 1, high: 1, low: 1, close: 1, volume: 1 }); }, `warmup(time=${nm}) : jamais un throw`);
  }
  c.mod.reset(); c.mod.advance({ time: 1, open: 1, high: 1, low: 1, close: vThrow, volume: 1 });
  assert.ok(Number.isNaN(c.mod.current(0, 0)), 'advance(close hostile) : la barre est na (NaN servi)');
  const lv = makeLive(dag);
  assert.doesNotThrow(() => lv.advance({ time: 1, open: 1, high: 1, low: 1, close: vThrow, volume: 1 }), 'live.advance(close hostile) : jamais un throw (miroir)');
  assert.ok(Number.isNaN(lv.sinkColumns()[0].columns[0][0]), 'live : même octet (NaN) que wasm — parité');
  const lv2 = makeLive(dag);
  lv2.advance({ time: 5n, open: 1, high: 1, low: 1, close: 2, volume: 1 });
  c.mod.reset(); c.mod.advance({ time: 5n, open: 1, high: 1, low: 1, close: 2, volume: 1 });
  assert.equal(lv2.sinkColumns()[0].columns[0][0], c.mod.current(0, 0), 'BigInt transport-légal : converti PAREIL aux 2 moteurs (parité)');
  // ── (2) stageAssets : champs d'actif de bar hostiles
  const progA = lowerProgram('b = series("BTC")\nplot b.close', parseFlux('b = series("BTC")\nplot b.close').tree);
  const dagA = lowerToDag(progA, inferProgram(progA)).dag;
  const cA = compileDagWasm(dagA, { capacity: 64 });
  assert.ok(cA.ok);
  assert.doesNotThrow(() => { cA.mod.reset(); cA.mod.advance({ time: 1, open: 1, high: 1, low: 1, close: 1, volume: 1, assets: { BTC: { time: vThrow, open: 1, high: 1, low: 1, close: vThrow, volume: 1 } } }); }, 'advance(assets method-hostiles) : jamais un throw (stageAssets coerce)');
  assert.ok(Number.isNaN(cA.mod.current(0, 0)), 'actif hostile : barre d’actif na (NaN)');
  // ── (3) inputs forgés : get non-callable = rejet nommé (miroir compile) ; valeur non-number = def (miroir setParams), BYTE-IDENTIQUE au run sans inputs
  const progK = lowerProgram('p = input(3, 1..10)\nplot sma(close, p)', parseFlux('p = input(3, 1..10)\nplot sma(close, p)').tree);
  const dagK = lowerToDag(progK, inferProgram(progK)).dag;
  const rG = runDag(dagK, legal(), { get: 42 });
  assert.ok(!rG.ok && /inputs doit être une Map \(get callable\) \(batch\)/.test(rG.error), 'runDag(inputs.get non-callable) : rejet nommé (avant : TypeError au premier knob)');
  const lG = makeLive(dagK, { get: 42 });
  assert.ok('ok' in lG && !lG.ok && /get callable\) \(live\)/.test(lG.error), 'makeLive(inputs.get non-callable) : rejet nommé au setup');
  const rDef = runDag(dagK, legal());
  const rHost = runDag(dagK, legal(), new Map([[0, vThrow], [1, 5n]]));
  assert.ok(rDef.ok && rHost.ok, 'valeurs d’inputs non-number : IGNORÉES (jamais un throw)');
  for (let i = 0; i < rDef.columns.length; i++) {
    const a = rDef.columns[i], b = rHost.columns[i];
    if (!a || !b) continue;
    assert.ok(Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength)), `inputs hostiles ≡ défauts à l'octet (colonne ${i})`);
  }
  const cHost = compileDagWasm(dagK, { capacity: 64, inputs: new Map([[0, vThrow]]) });
  assert.ok(cHost.ok, `compile(inputs valeur hostile) : ok au def (avant : throw) — ${cHost.ok ? '' : cHost.error}`);
  let lHost;
  assert.doesNotThrow(() => { lHost = makeLive(dagK, new Map([[0, vThrow]])); }, 'makeLive(inputs valeur hostile) : jamais un throw à l’instanciation (dimensionnement au def)');
  assert.ok(!('ok' in lHost) || lHost.ok !== false, 'makeLive(valeur hostile) : moteur construit');
  const lDef = makeLive(dagK);
  const barsK = legal();
  for (let i = 0; i < N; i++) { const b = { time: barsK.time[i], open: barsK.open[i], high: barsK.high[i], low: barsK.low[i], close: barsK.close[i], volume: barsK.volume[i] }; lHost.advance(b); lDef.advance(b); }
  assert.deepEqual([...lHost.sinkColumns()[0].columns[0]], [...lDef.sinkColumns()[0].columns[0]], 'live inputs hostiles ≡ défauts (mêmes octets — miroir batch/compile)');
  // ── (4) fallback warmupRange par-barre (module binaryen SANS export warmupRange + assetKeys)
  const m = new binaryen.Module();
  m.setMemory(1, 1, 'memory');
  for (const fn of ['run', 'advance', 'warmup', 'beginWindow', 'reset']) { m.addFunction(fn, binaryen.none, binaryen.none, [], m.block(null, [])); m.addFunctionExport(fn, fn); }
  const fb = attachCompiledFlux(new Uint8Array(m.emitBinary()), { capacity: 64, pages: 1, totalBytes: 65536, stateBytes: 0, barBase: 0, sinkColumnCount: 0, sinks: [], assetKeys: ['X'] }, defaultDetImports());
  assert.ok(fb.ok);
  assert.doesNotThrow(() => fb.mod.warmupRange({ ...legal(), assets: { X: {} } }), 'fallback : actif forgé sans colonnes = barre na (avant : TypeError ab.time[i])');
  assert.throws(() => fb.mod.warmupRange({ ...legal(), assets: { X: { time: arr(1), open: arr(1), high: arr(1), low: arr(1), close: new Float64Array(2), volume: arr(1) } } }), /colonnes d.actif désalignées/, 'fallback : F64 désalignée = throw CONTRÔLÉ batch-identique');
  assert.equal(fb.mod.warmupRange({ ...legal(), assets: { X: { time: arr(1), open: arr(1), high: arr(1), low: arr(1), close: arr(9), volume: arr(1) } } }), true, 'fallback : actif aligné légal passe');
});

test('R62-Z7 — gardes de PRÉSENCE miroir (le maillon AMONT que R60/R61 avaient sauté) : advance/runDag/value(id) — parité STRICTE des 2 moteurs sur bar/data/index non-objets', async () => {
  // Finding R62 (agent, 2 LOW même classe) : wasm-run possédait (et pinnait) les gardes de
  // PRÉSENCE (`!bar || typeof bar !== 'object'` ; `!data || !data.close`) SANS miroir côté
  // interp — live.advance(42) FABRIQUAIT une barre na que wasm rejette (désaccord des 2
  // moteurs sur la validité de la MÊME entrée), live.advance(null) et runDag(null/{})
  // jetaient TypeError BRUT (l'oracle de la gate). + frère pilote : live.value(id) avait le
  // trou exact de current() pré-R59 (toString-jetant → ToPropertyKey throw ; hors-borne →
  // undefined qui ment sur le type). Leçon gravée : miroiter une garde = miroiter la CHAÎNE
  // COMPLÈTE de gardes du site de référence, pas seulement la garde du finding.
  const prog = lowerProgram('plot ema(close, 5)', parseFlux('plot ema(close, 5)').tree);
  const dag = lowerToDag(prog, inferProgram(prog)).dag;
  const c = compileDagWasm(dag, { capacity: 64 });
  assert.ok(c.ok);
  const N = 5, arr = (f) => new Float64Array(N).fill(f);
  const legal = () => ({ time: arr(1700000000), open: arr(1), high: arr(2), low: arr(1), close: arr(100), volume: arr(1) });
  const MSG = /advance : bar \{time,open,high,low,close,volume\} attendu/;
  for (const [nm, bad] of [['null', null], ['undefined', undefined], ['42', 42], ['string', 'x'], ['true', true]]) {
    assert.throws(() => { c.mod.reset(); c.mod.advance(bad); }, MSG, `wasm advance(${nm}) : throw contrôlé (la référence pinnée)`);
    const l = makeLive(dag);
    assert.throws(() => l.advance(bad), MSG, `live advance(${nm}) : throw contrôlé MÊME MESSAGE (avant : TypeError brut ou barre na fabriquée)`);
    assert.equal(l.bars, 0, `live advance(${nm}) : AUCUNE barre fabriquée`);
  }
  for (const [nm, d] of [['null', null], ['undefined', undefined], ['{}', {}], ['sans close', { ...legal(), close: undefined }]]) {
    let r;
    assert.doesNotThrow(() => { r = runDag(dag, d); }, `runDag(data ${nm}) : jamais un throw (oracle de la gate)`);
    assert.ok(!r.ok && /données absentes [\s\S]*\(batch\)/.test(r.error), `runDag(data ${nm}) : rejet nommé miroir — vu ${r.ok ? 'ok' : r.error}`);
  }
  // value(id) ≡ current() (contrat R59 : index invalide → NaN, jamais un throw ni undefined)
  const l2 = makeLive(dag);
  for (let i = 0; i < 6; i++) l2.advance({ time: 1 + i, open: 1, high: 1, low: 1, close: 100, volume: 1 }); // 6 barres : l'ema(5) est DÉFINIE (un témoin NaN serait indistinguable de la garde)
  const tsT = { toString() { throw new Error('boom-toString'); } };
  for (const [nm, idx] of [['toString-jetant', tsT], ['Symbol', Symbol('x')], ['2.5', 2.5], ['-1', -1], ['1e9', 1e9]]) {
    assert.doesNotThrow(() => l2.value(idx), `value(${nm}) : jamais un throw`);
    assert.ok(Number.isNaN(l2.value(idx)), `value(${nm}) = NaN (miroir current R59)`);
  }
  assert.equal(l2.value(dag.sinks[0].deps[0]), 100, 'value(id légal) : inchangé (ema(5) sur close constant = 100)');
  // bénins : la voie légale entière ne bouge pas
  const lb = makeLive(dag);
  lb.advance({ time: 1, open: 1, high: 1, low: 1, close: 100, volume: 1 });
  assert.equal(lb.bars, 1, 'advance légal : inchangé');
  assert.ok(runDag(dag, legal()).ok, 'runDag(data légale) : inchangé');
});

test('R63-Z7 — champ d\'actif NULL au live : parité I7 restaurée (le 0 fantôme de stageAssets est mort) — wasm-live ≡ interp-live ≡ interp-batch = NaN, propagation d\'état comprise', async () => {
  // Finding R63 (LOW, silent-wrong I7) : stageAssets coerçait `f64(ab.close)` NU pendant que
  // le « miroir » interp-live faisait `f64(ab[field] ?? NaN)` — sur null, Number(null) = 0
  // vs null ?? NaN = NaN ⇒ wasm-live servait un 0 FANTÔME (divergence PRÉ-R61 : le boundary
  // ToNumber(null) donnait déjà 0 ; le commentaire « miroir » de R61 était faux sur null)
  // qui corrompait l'état aval (ema divergeait dès la barre 2 : la moyenne tirée par le 0).
  // Invisible de la matrice R62 (mono-actif) et du corpus asset (Float64Array[i], jamais
  // null). Fix : `?? NaN` aux 6 lectures — les 4 voies s'accordent : champ null/undefined
  // = barre d'actif na.
  const src = 'plot ema(series("ETH-USD").close, 3)';
  const prog = lowerProgram(src, parseFlux(src).tree);
  const dag = lowerToDag(prog, inferProgram(prog)).dag;
  const c = compileDagWasm(dag, { capacity: 64 });
  assert.ok(c.ok);
  const barWith = (cl, t = 1) => ({ time: t, open: 1, high: 1, low: 1, close: 1, volume: 1, assets: { 'ETH-USD': { time: t, open: 1, high: 1, low: 1, close: cl, volume: 1 } } });
  const bits = (v) => new BigUint64Array(new Float64Array([v]).buffer)[0];
  // barre unique : null et undefined → NaN BYTE-IDENTIQUE wasm-live ↔ interp-live
  for (const [nm, cl] of [['null', null], ['undefined', undefined], ['42 (témoin légal)', 42]]) {
    c.mod.reset(); c.mod.advance(barWith(cl));
    const l = makeLive(dag); l.advance(barWith(cl));
    assert.equal(bits(c.mod.current(0, 0)), bits(l.sinkColumns()[0].columns[0][0]), `asset close=${nm} : wasm-live ≡ interp-live à l'octet`);
    if (cl === null) assert.ok(Number.isNaN(c.mod.current(0, 0)), 'null → NaN (le 0 fantôme est mort)');
  }
  // propagation d'ÉTAT : séquence null puis numériques — ema byte-exacte sur TOUTES les barres
  c.mod.reset();
  const l2 = makeLive(dag);
  const seq = [null, 100, 100, 100, 100];
  for (let i = 0; i < seq.length; i++) { const b = barWith(seq[i], 1 + i); c.mod.advance(b); l2.advance(b); }
  const wc = c.mod.sinkColumns()[0].columns[0], lc = l2.sinkColumns()[0].columns[0];
  for (let i = 0; i < seq.length; i++) assert.equal(bits(wc[i]), bits(lc[i]), `ema barre ${i} : byte-exact (avant : 0 fantôme → 66,67 vs NaN dès la barre 2)`);
  // témoin de SYMÉTRIE des PRIMAIRES (comportement pré-existant COHÉRENT, gravé pour détecter
  // toute divergence future) : bar.close=null → ToNumber(null)=0 des DEUX côtés (f64 nu miroir)
  const progP = lowerProgram('plot close', parseFlux('plot close').tree);
  const dagP = lowerToDag(progP, inferProgram(progP)).dag;
  const cP = compileDagWasm(dagP, { capacity: 64 });
  assert.ok(cP.ok);
  cP.mod.reset(); cP.mod.advance({ time: 1, open: 1, high: 1, low: 1, close: null, volume: 1 });
  const lP = makeLive(dagP);
  lP.advance({ time: 1, open: 1, high: 1, low: 1, close: null, volume: 1 });
  assert.equal(bits(cP.mod.current(0, 0)), bits(lP.sinkColumns()[0].columns[0][0]), 'PRIMAIRE close=null : symétrique (0≡0, ToNumber standard des deux côtés) — I7 tenu, domaine forge cohérent');
});

test('R64-Z7 — champ d\'actif NON RÉFÉRENCÉ désaligné : l\'ORACLE rejette désormais EN MIROIR de wasm/pack/warmupRange (le split accept/reject 4-voies est mort) ; non-F64 = na concordant ; clé non-requise ignorée', async () => {
  // Finding R64 (LOW, split 4-voies transport-légal) : uploadAssets/warmupRange validaient
  // les 6 champs de chaque clé REQUISE (même jamais lus par le module — usedCols n'existe
  // pas par-champ-d'actif) pendant que l'ORACLE (runDag) ne validait que les champs
  // RÉFÉRENCÉS par un nœud src ⇒ un volume d'actif non-référencé Float64Array(n+4) était
  // CALCULÉ par batch-interp (ema servie) et REJETÉ par batch-wasm/pack (+ throw contrôlé
  // warmupRange) — 1-de-4, invisible de la gate (corpusAssets toujours uniforme). L'oracle
  // s'aligne sur le CONTRAT T2 (« colonnes alignées exigées » par clé, l'hôte pré-aligne
  // via asofAlign) : pré-scan requiredAssets × 6 champs, F64 désalignée = rejet MÊME
  // MESSAGE, non-F64/absente = na (CANON inchangé). Happy-path intact (asofAlignBars
  // produit toujours 6 colonnes uniformes).
  const src = 'plot ema(series("ETH-USD").close, 3)';
  const prog = lowerProgram(src, parseFlux(src).tree);
  const dag = lowerToDag(prog, inferProgram(prog)).dag;
  const c = compileDagWasm(dag, { capacity: 64 });
  assert.ok(c.ok);
  const N = 10, arr = (f, len = N) => new Float64Array(len).fill(f);
  const mkData = (vol) => ({
    time: new Float64Array(N).map((_, i) => 1700000000 + i * 60), open: arr(1), high: arr(2), low: arr(1), close: arr(100), volume: arr(1),
    assets: { 'ETH-USD': { time: new Float64Array(N).map((_, i) => 1700000000 + i * 60), open: arr(2000), high: arr(2010), low: arr(1990), close: new Float64Array(N).map((_, i) => 2000 + i), volume: vol } },
  });
  const RE = /série d'actif « ETH-USD » : longueur 14 ≠ 10 \(colonnes alignées exigées\)/;
  // 1. volume NON référencé désaligné (transport-légal) : REJET CONCORDANT 3 voies
  const misData = mkData(arr(50, N + 4));
  const ri = runDag(dag, misData);
  assert.ok(!ri.ok && RE.test(ri.error), `ORACLE : rejet miroir (avant : ACCEPT ema calculée) — vu ${ri.ok ? 'ok' : ri.error}`);
  const rw = c.mod.run(misData);
  assert.ok(!rw.ok && RE.test(rw.error), 'wasm run() : rejet (la référence)');
  assert.throws(() => c.mod.warmupRange(misData), /colonnes d.actif désalignées/, 'warmupRange : throw contrôlé (inchangé)');
  // 2. bénin : 6 champs alignés → ACCEPT byte-exact oracle ≡ wasm
  const okI = runDag(dag, mkData(arr(50))), okW = c.mod.run(mkData(arr(50)));
  assert.ok(okI.ok && okW.ok, 'alignés : les 2 acceptent');
  const a = okI.sinks[0].columns[0], b = okW.sinks[0].columns[0];
  assert.ok(Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength)), 'alignés : byte-exact oracle ≡ wasm');
  // 3. volume non-F64 (array JS) d'une clé requise : na CONCORDANT (accept 2 voies, byte-exact)
  const jsI = runDag(dag, mkData([50, 50])), jsW = c.mod.run(mkData([50, 50]));
  assert.ok(jsI.ok && jsW.ok, 'volume array-JS : na des 2 côtés (accept concordant, champ jamais lu)');
  const ja = jsI.sinks[0].columns[0], jb = jsW.sinks[0].columns[0];
  assert.ok(Buffer.from(ja.buffer, ja.byteOffset, ja.byteLength).equals(Buffer.from(jb.buffer, jb.byteOffset, jb.byteLength)), 'volume array-JS : byte-exact (le sink ne le lit pas)');
  // 4. clé NON requise avec colonnes désalignées : IGNORÉE des 2 côtés
  const extra = mkData(arr(50));
  extra.assets['BTC-USD'] = { time: arr(1, 3), open: arr(1, 3), high: arr(1, 3), low: arr(1, 3), close: arr(1, 3), volume: arr(1, 3) };
  assert.ok(runDag(dag, extra).ok && c.mod.run(extra).ok, 'clé non-requise désalignée : ignorée (accept concordant)');
  // 5. champ RÉFÉRENCÉ désaligné : les 2 rejettent (comportement historique, témoin)
  const refMis = mkData(arr(50));
  refMis.assets['ETH-USD'].close = new Float64Array(N + 4).fill(2000);
  const r5i = runDag(dag, refMis), r5w = c.mod.run(refMis);
  assert.ok(!r5i.ok && !r5w.ok && /longueur 14 ≠ 10/.test(r5i.error), 'champ référencé désaligné : rejet des 2 côtés (témoin historique)');
});

test('MT-SHOW (post-O1) — clé d\'actif BIDI : le rejet de désalignement l\'ÉCHAPPE des DEUX côtés, MÊME MESSAGE (parité R64 étendue au trojan-source) ; méta forgée string-bidi échappée ; totalité R56 conservée', async () => {
  // Différé O1 §4.4 (GO owner) : la classe « show moteur no-throw NON-échappant » fermée —
  // dag-validate.show (partagé interp/interp-live) + wasm-run.show (validateMeta) wrappent
  // showForged, et le rejet de désalignement de l'ORACLE passe par show(key) (le miroir wasm
  // échappait déjà via O1.a). Une clé LÉGALE est invariante (le pin R64 ci-dessus ne bouge
  // pas) ; une clé bidi voyage ÉCHAPPÉE, identique aux 2 moteurs (parité de message).
  const src = 'plot ema(series("ETHUSD").close, 3)';
  const prog = lowerProgram(src, parseFlux(src).tree);
  const dag = lowerToDag(prog, inferProgram(prog)).dag;
  const bidiKey = 'ET' + '‮' + 'H'; // RLO au milieu — string LÉGALE pour toutes les gardes de type
  for (const nd of dag.nodes) {
    if (nd.o.op === 'src' && nd.o.name.startsWith('asset:')) nd.o.name = `asset:${bidiKey}:close`; // mutation post-lower (indépendante du lexer)
  }
  const c = compileDagWasm(dag, { capacity: 64 });
  assert.ok(c.ok, c.ok ? '' : c.error);
  assert.deepEqual(c.mod.meta.assetKeys, [bidiKey], 'la clé bidi EST la clé du layout (R56 : string légale)');
  const N = 10, arr = (f, len = N) => new Float64Array(len).fill(f);
  const time = new Float64Array(N).map((_, i) => 1700000000 + i * 60);
  const mis = {
    time, open: arr(1), high: arr(2), low: arr(1), close: arr(100), volume: arr(1),
    assets: { [bidiKey]: { time, open: arr(2000), high: arr(2010), low: arr(1990), close: arr(2000, N + 4), volume: arr(50) } },
  };
  const ri = runDag(dag, mis), rw = c.mod.run(mis);
  assert.ok(!ri.ok && !rw.ok, 'désalignement : rejet des 2 côtés');
  assert.equal(rw.error, `run : ${ri.error}`, 'PARITÉ : le MÊME texte de rejet aux 2 moteurs (au préfixe run() historique près — R64), clé bidi comprise');
  assert.match(ri.error, /ET\\u202EH/, `la clé voyage ÉCHAPPÉE, vu « ${ri.error} »`);
  assert.ok(!ri.error.includes('‮'), 'jamais le bidi BRUT dans un diagnostic moteur');
  // validateMeta : un champ NUMÉRIQUE forgé en STRING bidi (le repro exact du différé §4.4)
  const forged = { ...c.mod.meta, totalBytes: 'ev' + '‮' + 'il' };
  const ra = attachCompiledFlux(c.mod.bytes, forged);
  assert.ok(!ra.ok, 'méta forgée : rejetée (garde de type inchangée)');
  assert.match(ra.error, /totalBytes = ev\\u202Eil/, `le champ forgé voyage ÉCHAPPÉ, vu « ${ra.error} »`);
  assert.ok(!ra.error.includes('‮'), 'jamais le bidi brut dans un rejet validateMeta');
  // TOTALITÉ conservée (R56) : un champ toString-JETANT reste absorbé par le catch local
  const hostile = { ...c.mod.meta, totalBytes: { toString() { throw new Error('boom'); } } };
  let rh;
  assert.doesNotThrow(() => { rh = attachCompiledFlux(c.mod.bytes, hostile); }, 'toString-jetant : jamais un throw (le catch du show local absorbe — showForged jette, LUI)');
  assert.ok(!rh.ok && /imprésentable/.test(rh.error), 'présentation de repli conservée');
});

test('MT-SHOW purge r1-A — fn math BIDI : parité interp ≡ validateDagShape ÉCHAPPÉE (MED-1, la divergence créée puis fermée) ; src malformée BIDI : les 3 voies échappent (MED-2)', async () => {
  // MED-1 : MT-SHOW avait rendu dag-validate:105 échappant en laissant interp:792 brut — la
  // parité R5-Z7 « le texte doit matcher » divergeait sur un fn bidi. Les deux passent par show.
  const src = 'plot ema(close, 3)';
  const prog = lowerProgram(src, parseFlux(src).tree);
  const dagM = lowerToDag(prog, inferProgram(prog)).dag;
  const bidiFn = 'ev' + '‮' + 'il';
  const mathNode = { id: dagM.nodes.length, o: { op: 'math', fn: bidiFn }, deps: [dagM.nodes.length - 1], paramDeps: [] };
  const dagForged = { ...dagM, nodes: [...dagM.nodes, mathNode] };
  const vErr = validateDagShape(dagForged);
  const N2 = 8, a2 = (f) => new Float64Array(N2).fill(f);
  const dataM = { time: a2(1), open: a2(1), high: a2(2), low: a2(1), close: a2(100), volume: a2(1) };
  const iErr = runDag(dagForged, dataM);
  assert.ok(vErr !== null && !iErr.ok, 'fn hors-route : rejet des 2 côtés');
  assert.match(iErr.error, /math\.ev\\u202Eil non routé/, `interp échappe le fn, vu « ${iErr.error} »`);
  assert.ok(!iErr.error.includes('‮') && !String(vErr).includes('‮'), 'jamais le bidi brut (les 2 voies)');
  // purge r2-A : le 3e MOTEUR (makeLive, ceinture PROPRE sans validateDagShape) échappe AUSSI
  const lErr = makeLive(dagForged);
  const lMsg = lErr && typeof lErr === 'object' && 'error' in lErr ? lErr.error : String(lErr);
  assert.ok(lErr && (lErr.ok === false || typeof lErr === 'string'), 'makeLive rejette le fn hors-route');
  assert.match(lMsg, /math\.ev\\u202Eil non routé/, `makeLive échappe le fn (parité TRI-moteurs), vu « ${lMsg} »`);
  assert.ok(!lMsg.includes('‮'), 'jamais le bidi brut au 3e moteur');
  // MED-2 : src d'actif MALFORMÉE (champ hors ASSET_FIELDS) à nom bidi — validate + interp +
  // compile rejettent en ÉCHAPPANT le nom (le désalignement de clé VALIDE est l'autre test).
  const srcA = 'plot ema(series("K").close, 3)';
  const progA = lowerProgram(srcA, parseFlux(srcA).tree);
  const dagA = lowerToDag(progA, inferProgram(progA)).dag;
  const badName = `asset:ET${'‮'}H:bogusfield`;
  for (const nd of dagA.nodes) if (nd.o.op === 'src' && nd.o.name.startsWith('asset:')) nd.o.name = badName;
  const v2 = validateDagShape(dagA);
  assert.ok(v2 !== null && /source d'actif malformée/.test(String(v2)), 'validate rejette la forme');
  assert.match(String(v2), /ET\\u202EH/, `validate échappe le nom, vu « ${v2} »`);
  const i2 = runDag(dagA, dataM);
  assert.ok(!i2.ok && /ET\\u202EH/.test(i2.error) && !i2.error.includes('‮'), `interp échappe aussi, vu « ${i2.ok ? '' : i2.error} »`);
  const c2 = compileDagWasm(dagA, { capacity: 16 });
  assert.ok(!c2.ok && /ET\\u202EH/.test(c2.error) && !c2.error.includes('‮'), `compile (resolveDag) échappe aussi, vu « ${c2.ok ? '' : c2.error} »`);
  // purge r3-A : DEP DE SINK forgée (string bidi) — le 3e patron de la classe, présent dans
  // les DEUX moteurs (runDag:768 + makeLive:673) tandis que dag-validate:384 échappait déjà.
  // La garde !Number.isInteger(d) laisse passer une string ⇒ ${d} brut fuyait le RLO.
  const srcS = 'plot ema(close, 3)';
  const progS = lowerProgram(srcS, parseFlux(srcS).tree);
  const dagS = lowerToDag(progS, inferProgram(progS)).dag;
  const badDep = 'ev' + '‮' + 'il'; // dep NON-entière (string) — les nœuds restent légaux, on atteint la boucle de sinks
  const dagSink = { ...dagS, sinks: dagS.sinks.map((s, i) => (i === 0 ? { ...s, deps: [badDep, ...s.deps.slice(1)] } : s)) };
  const vS = validateDagShape(dagSink);
  const iS = runDag(dagSink, dataM);
  const lS = makeLive(dagSink);
  const lSm = lS && typeof lS === 'object' && 'error' in lS ? lS.error : String(lS);
  assert.ok(vS !== null && !iS.ok && lS && (lS.ok === false || typeof lS === 'string'), 'dep de sink forgée : rejet des 3 moteurs');
  for (const [who, msg] of [['validate', String(vS)], ['runDag', iS.error], ['makeLive', lSm]]) {
    assert.match(msg, /dep de sink ev\\u202Eil/, `${who} échappe la dep de sink, vu « ${msg} »`);
    assert.ok(!msg.includes('‮'), `${who} : jamais le bidi brut`);
  }
});

test('R67-Z7 — frontière EXACTE v==0 des gardes de longueur (§3.2.7) : knob de période NON BORNÉ (lo absent) — 0 traverse le clamp, les 4 voies rejettent À LA FRONTIÈRE (le mutant `<= 0`→`< 0` survivait à la suite entière)', async () => {
  // Finding R67 (TIR DE SCEAU, trou-de-harnais classe R59) : badPeriod (wasm-run) clause
  // `v <= 0` — le mutant `< 0` SURVIVAIT aux 1626 tests : les pins existants meurent à
  // isInteger (20.5/10.5/NaN) ou clampent AVANT (input(12, 2..50) : lo=2 absorbe le 0 de
  // la matrice setParams de locks.test). Le vecteur LÉGAL : input(14) NON borné (lo=-Inf
  // au pack) ⇒ setParams(0) traverse le clamp ⇒ badPeriod est la SEULE garde du chemin
  // terminal — sous mutant, run() servait du GARBAGE (1.79e308) pendant que l'interp
  // rejetait : accept-incohérent 4-voies. Le CODE est correct — pins de frontière posés
  // aux 4 voies (frères balayés per ruling R61 : checkLen interp, badLen live, resolveDag).
  const { compileDagWasmPack } = wasmMod;
  const src = 'plot ema(close, input(14))';
  const prog = lowerProgram(src, parseFlux(src).tree);
  const dag = lowerToDag(prog, inferProgram(prog)).dag;
  const knobId = dag.nodes.find((nd) => nd.o.op === 'input').id;
  const N = 8, arr = (f) => new Float64Array(N).fill(f);
  const data = { time: new Float64Array(N).map((_, i) => 1700000000 + i * 60), open: arr(1), high: arr(2), low: arr(1), close: arr(100), volume: arr(1) };
  const RE = /longueur 0 invalide à l'instanciation \(entier 0 < n ≤ /;
  // ── voie PACK runtime (le vecteur du finding)
  const pk = compileDagWasmPack(dag, { capacity: 64 });
  assert.ok(pk.ok);
  const pid = pk.knobs[0].id;
  assert.equal(pk.mod.setParams(new Map([[pid, 0]])), 1, 'setParams(0) écrit la cellule (brut — run/reset clampent+gardent)');
  const r0 = pk.mod.run(data);
  assert.ok(!r0.ok && RE.test(r0.error), `pack run(période 0) : REJET à la frontière exacte — vu ${r0.ok ? 'ok:true (garbage servi)' : r0.error}`);
  assert.throws(() => pk.mod.reset(), RE, 'pack reset(période 0) : throw CONTRÔLÉ §3.2.7');
  pk.mod.setParams(new Map([[pid, -5]]));
  const rn = pk.mod.run(data);
  assert.ok(!rn.ok && /longueur -5 invalide/.test(rn.error), 'pack run(période -5) : même clause, direction négative');
  pk.mod.setParams(new Map([[pid, 1]]));
  const r1 = pk.mod.run(data);
  assert.ok(r1.ok && r1.sinks[0].columns[0][0] === 100, 'pack run(période 1) : LÉGAL minimal accepté (ema(1) ≡ close) — zéro sur-rejet');
  // ── miroirs : batch / live / compile — 0 rejeté, 1 accepté
  const rb = runDag(dag, data, new Map([[knobId, 0]]));
  assert.ok(!rb.ok && /longueur 0 invalide/.test(rb.error), 'runDag(période 0) : rejet miroir (checkLen)');
  const lv = makeLive(dag, new Map([[knobId, 0]]));
  assert.ok('ok' in lv && !lv.ok && /longueur invalide/.test(lv.error), 'makeLive(période 0) : rejet au setup (badLen)');
  const rc = compileDagWasm(dag, { capacity: 64, inputs: new Map([[knobId, 0]]) });
  assert.ok(!rc.ok && /longueur 0 invalide/.test(rc.error) && !/gate I7/.test(rc.error), 'compile(période 0) : rejet DIRECT resolveDag — pas le backstop « gate I7 : l\'oracle rejette » (discrimine le mutant <=0→<0 de resolveDag, sinon backstoppé-invisible)');
  assert.ok(runDag(dag, data, new Map([[knobId, 1]])).ok, 'runDag(période 1) : légal minimal (miroir bénin)');
});

test('R69-Z7 (lot post-sceau) — le -0 SURVIT au sink et le clamp ÉMIS le préserve : psar knob 0-borné + setParams(-0) → wasm ≡ interp byte-exact (discrimine f64.lt→f64.le, sinon gardé par le seul golden d\'octets rebuild re-bénissable)', async () => {
  // R69 a RÉFUTÉ la prémisse R68 « le bord -0/+0 psar est effacé au sink » : le -0 survit à
  // l'octet (les 2 moteurs concordent — I7 tient, le code shippé est correct). Le mutant du
  // clamp émis `f64.lt → f64.le` (wasm.ts reset : f64.le(-0, lo=0) = true clampe à +0 là où
  // f64.lt garde -0) est NON-ÉQUIVALENT sur voie servie mais n'était tué QUE par le golden
  // byte-hash de rebuild.test (re-bénissable : un émetteur changé + golden re-béni = la
  // protection disparaît en silence). Ce pin COMPORTEMENTAL (doctrine R60/R67 : un backstop
  // ne fait pas passer le pin) verrouille : setParams(-0) sur un knob-valeur borné lo=0 →
  // le module garde -0, byte-identique à l'interp, ET le -0 est OBSERVÉ au sink (non-vacuité).
  const { compileDagWasmPack } = wasmMod;
  const src = 'plot parabolicSar(input(0.02, 0..1), 0.02, 0.2)';
  const prog = lowerProgram(src, parseFlux(src).tree);
  const dag = lowerToDag(prog, inferProgram(prog)).dag;
  const knobId = dag.nodes.find((nd) => nd.o.op === 'input').id;
  const N = 12;
  const data = {
    time: new Float64Array(N).map((_, i) => 1700000000 + i * 60),
    open: new Float64Array([1, 2, 3, 4, 5, 4, 3, 2, 1, 2, 3, 4]),
    high: new Float64Array([2, 3, 4, 5, 6, 5, 4, 3, 2, 3, 4, 5]),
    low: new Float64Array([-0, 1, 2, 3, 4, 3, 2, 1, -0, 1, 2, 3]),
    close: new Float64Array([1.5, 2.5, 3.5, 4.5, 5.5, 4.5, 3.5, 2.5, 1.5, 2.5, 3.5, 4.5]),
    volume: new Float64Array(N).fill(1),
  };
  const bits = (v) => new BigUint64Array(new Float64Array([v]).buffer)[0];
  const pk = compileDagWasmPack(dag, { capacity: 64 });
  assert.ok(pk.ok);
  pk.mod.setParams(new Map([[pk.knobs[0].id, -0]]));
  const rw = pk.mod.run(data);
  const ri = runDag(dag, data, new Map([[knobId, -0]]));
  assert.ok(rw.ok && ri.ok, 'les 2 moteurs acceptent -0 (clamp lo=0 : f64.lt(-0,0)=false, -0 conservé)');
  const wc = rw.sinks[0].columns[0], ic = ri.sinks[0].columns[0];
  let neg0Seen = false;
  for (let i = 0; i < N; i++) {
    assert.equal(bits(wc[i]), bits(ic[i]), `barre ${i} : wasm ≡ interp à l'octet (batch)`);
    if (bits(wc[i]) === 0x8000000000000000n) neg0Seen = true;
  }
  assert.ok(neg0Seen, 'NON-VACUITÉ : le -0 est OBSERVÉ au sink (0x8000000000000000) — la prémisse « effacé au sink » était fausse, ce pin mourrait si les données cessaient de l\'exercer');
  // la voie LIVE traverse le CLAMP ÉMIS (rParts au reset) — discriminant DIRECT : le knob
  // est plotté via un chemin qui PRÉSERVE le signe (× : -0 · 1 = -0 ; l'ADDITION l'efface,
  // -0 + 0 = +0, et le psar ci-dessus ne différencie pas start=-0/+0 sur ces barres).
  // setParams(-0) → reset() : honnête, f64.lt(-0, lo=0) = false → la cellule GARDE -0 ;
  // sous mutant f64.le(-0, 0) = true (IEEE : -0 == +0) → clampée à +0 → sink +0 ≠ interp -0.
  const src2 = 'plot input(0.5, 0..1) * (close / close)';
  const prog2 = lowerProgram(src2, parseFlux(src2).tree);
  const dag2 = lowerToDag(prog2, inferProgram(prog2)).dag;
  const knobId2 = dag2.nodes.find((nd) => nd.o.op === 'input').id;
  const pk2 = compileDagWasmPack(dag2, { capacity: 64 });
  assert.ok(pk2.ok);
  pk2.mod.setParams(new Map([[pk2.knobs[0].id, -0]]));
  pk2.mod.reset();
  const lv2 = makeLive(dag2, new Map([[knobId2, -0]]));
  assert.ok(!('ok' in lv2 && lv2.ok === false), 'makeLive(-0) : moteur construit');
  for (let i = 0; i < 3; i++) { const bar = { time: 1 + i, open: 1, high: 2, low: 1, close: 100, volume: 1 }; pk2.mod.advance(bar); lv2.advance(bar); }
  assert.equal(bits(pk2.mod.current(0, 0)), 0x8000000000000000n, 'clamp ÉMIS : le -0 du knob SURVIT au reset (f64.lt STRICT ne clampe pas -0 à lo=+0) — sous f64.le, +0 (0x0) servi ici : LE discriminant');
  assert.equal(bits(pk2.mod.current(0, 0)), bits(lv2.sinkColumns()[0].columns[0][2]), 'wasm-live ≡ interp-live à l\'octet (-0 préservé des 2 côtés, miroir inputVal)');
});
