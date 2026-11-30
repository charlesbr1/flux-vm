// src/flux/lang/wasm-window.test.mjs — M5 (§8) : la matérialisation FENÊTRÉE.
// LA relation métamorphique : pour tout corpus C et toute coupe a,
//   run(C) tranché à [a,b)  ≡  reset → warmup(C[0..a)) → beginWindow → advance(C[a..b))
// byte-exact par colonne de sink — wasm ET jumeau interp (makeLive collectFrom), plus la
// reprise de checkpoint MID-FENÊTRE et le cas-titre : warmup AU-DELÀ de la capacité
// (historique ≫ cap, fenêtre servie en O(fenêtre) mémoire). É6 : warmupRange(n) — le
// warmup BATCH (chunks ≤ cap depuis les colonnes re-remplies) ≡ warmup par barre, avec
// son log de mutants (M-Y/M-Z/M-AA + M-A1 en fin de fichier).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import binaryen from 'binaryen'; // test-only : forge d'octets pré-É6 (removeExport)
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { compileDagWasm } from './wasm.ts';
import { attachCompiledFlux, defaultDetImports } from './wasm-run.ts';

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
function mkHostile(n, seed) {
  const rnd = mulberry(seed);
  const close = new Float64Array(n), open = new Float64Array(n);
  const high = new Float64Array(n), low = new Float64Array(n);
  const volume = new Float64Array(n), time = new Float64Array(n);
  let p = 275;
  for (let i = 0; i < n; i++) {
    const o = p;
    p = Math.max(0.5, p * (1 + (rnd() - 0.5) * 0.03));
    open[i] = o; close[i] = p;
    high[i] = Math.max(o, p) + rnd(); low[i] = Math.min(o, p) - rnd();
    volume[i] = 40 + rnd() * 960; time[i] = 1700000000 + i * 90;
    const r = rnd();
    if (i > 4 && r < 0.05) close[i] = NaN;
    else if (i > 4 && r < 0.07) close[i] = i % 2 ? Infinity : -Infinity;
    else if (i > 4 && r < 0.09) close[i] = -0;
  }
  return { time, open, high, low, close, volume };
}

// Classes hostiles DÉTERMINISTES (audit C1 — au-delà des graines aléatoires de mkHostile) : chaque
// classe stresse un point de rupture précis des machines à état (seed post-na, variance dégénérée,
// ordre monotone, overflow/underflow, débordement de ratio). OHLCV cohérent (high≥max(o,c), low≤min).
function mkClass(n, kind) {
  const time = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n);
  const low = new Float64Array(n), close = new Float64Array(n), volume = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let c;
    switch (kind) {
      case 'flat': c = 100; break;                                   // variance nulle (stdev/cci/stderr/bollinger dégénérés)
      case 'monoUp': c = 50 + i * 0.5; break;                        // strictement croissant (streak/percentrank/psar dir)
      case 'monoDown': c = 50 + (n - i) * 0.5; break;                // strictement décroissant
      case 'altExtreme': c = i % 2 ? 1e6 : 1e-6; break;              // ratio explosif (mcginley (x/y)^4, percentrank)
      case 'naPrefix': c = i < 30 ? NaN : 100 + Math.sin(i / 7) * 8; break; // 30 barres na → seed tardif (ema/mcginley/kama)
      case 'tiny': c = 1e-300 * (1 + (i % 5) * 1e-15); break;        // underflow (division, wSum)
      case 'huge': c = 1e300 * (1 + (i % 5) * 1e-15); break;         // overflow → ±Inf identique attendu
      case 'spike': c = i === 120 ? 1e5 : 100 + Math.sin(i / 5); break; // spike isolé (deque/atr/carry)
      default: c = 100;
    }
    const o = i === 0 ? c : close[i - 1];
    open[i] = o; close[i] = c;
    high[i] = Number.isFinite(c) ? Math.max(o, c) + 0.25 : c;
    low[i] = Number.isFinite(c) ? Math.min(o, c) - 0.25 : c;
    volume[i] = 100 + (i % 7) * 13; time[i] = 1700000000 + i * 90;
  }
  return { time, open, high, low, close, volume };
}

const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
const barAt = (d, i) => ({ time: d.time[i], open: d.open[i], high: d.high[i], low: d.low[i], close: d.close[i], volume: d.volume[i] });

/** LA relation, côté wasm : fenêtre [a, a+len) ≡ tranche du run complet. */
function assertWindowLaw(mod, dag, data, a, len, inputs) {
  const full = runDag(dag, data, inputs);
  assert.ok(full.ok, full.ok ? '' : full.error);
  mod.reset();
  for (let i = 0; i < a; i++) assert.ok(mod.warmup(barAt(data, i)), `warmup barre ${i}`);
  mod.beginWindow();
  for (let i = a; i < a + len; i++) assert.ok(mod.advance(barAt(data, i)), `advance barre ${i}`);
  assert.equal(mod.windowBars(), len);
  assert.equal(mod.bars(), a + len, 'l’horloge d’état est ABSOLUE');
  const win = mod.sinkColumns();
  assert.equal(win.length, full.sinks.length);
  for (let s = 0; s < full.sinks.length; s++) {
    for (let c = 0; c < full.sinks[s].columns.length; c++) {
      const oracle = u64(full.sinks[s].columns[c]);
      const got = u64(win[s].columns[c]);
      assert.equal(got.length, len, `sink ${s} col ${c} : longueur de fenêtre`);
      for (let k = 0; k < len; k++) {
        if (got[k] !== oracle[a + k]) {
          assert.fail(`sink ${s} col ${c} fenêtre[${k}] (barre ${a + k}) : ${got[k].toString(16)} ≠ ${oracle[a + k].toString(16)}`);
        }
      }
    }
  }
}

const PROGRAMS = [
  'plot ema(close, 20)\nplot rsi(close, 14)',
  'plot sma(close, 12) * 1\nplot sum(close, 12)', // motifs T1 : la fenêtre traverse l’optimiseur
  '{macd, signal, hist} = macd(close)\nplot hist\nplot close[7]',
  'b = bollinger(close, 20)\nplot b\nfill b.upper .. b.lower',
  'plot (close cross_up open) ? highest(high, 5) : lowest(low, 5)\nplot cum(volume)',
  'plot close { color: (close > open) ? up : down }\nplot wma(close, 9)',
  'plot chaikinOscillator()\nplot accumulativeSwingIndex()', // catalogue J CUMULATIFS (cum(ad), cum(SI)+barZero post-cum) — la classe la plus à risque pour la loi de fenêtre (revue F LOW)
  'plot chandeKrollStop(10, 2, 9)\nplot chopZone()\nplot mfi(14)', // catalogue J records/highest∘compo/atan/masks à travers la coupe
  'plot aroon(10)\nplot ichimoku()', // kernel-neuf aroon (ring p+1, argmax d'âge) + #8 ichimoku (3 milieux donchian) à travers la coupe
  'plot kdj(7, 3, 3)', // kernel-neuf kdjs : récurrence seedée 50 à travers la coupe (carry ≡ préfixe)
  'plot superTrend(7, 2)', // kernel-neuf supertrend : machine à état 3-séries à travers la coupe
  'plot parabolicSar(0.02, 0.03, 0.25)', // kernel-neuf psar : machine à état Wilder 2-séries (8 cells dont sentinelles h₂/l₂) à travers la coupe
  'plot alma(close, 9, 0.85, 6)\nplot hammingMa(close, 7)', // kernel-neuf E2 : la TABLE (poids+wSum posés par reset) doit survivre à la coupe — ring re-nourri par le warmup
  'plot kama(close, 7)\nplot emadaptive(close, 0.3)', // kernel-neuf kama : récurrence seedée + α par-barre à travers la coupe (carry ≡ préfixe)
  'plot mcginleyDynamic(close, 7)', // kernel-neuf mcginley : feedback denom + seed SMA à travers la coupe
  'plot fisher(7)', // kernel-neuf fisher : 2 IIR carry-0 + ln det-routé + delay à travers la coupe
  'plot connorsRsi(close, 3, 2, 8)', // kernel-neuf connors : streak (prev CANON) + percentrank ring + masque barZero à travers la coupe
  'plot klingerOscillator(5, 8, 3)', // kernel-neuf kvf : machine à état 3-séries + 3 ema à travers la coupe
  'plot stdErrorBands(close, 7, 1.5)', // kernel-neuf stderr : ring OLS 2-passes + lissages sma(3) à travers la coupe
];

test('M5 — LA relation : run complet ≡ warmup+window, coupes multiples × programmes (wasm)', () => {
  const data = mkHostile(420, 0x51a);
  for (const src of PROGRAMS) {
    const dag = dagOf(src);
    const c = compileDagWasm(dag, { capacity: 420 });
    assert.ok(c.ok, c.ok ? '' : `${src.split('\n')[0]} : ${c.error}`);
    for (const [a, len] of [[0, 60], [1, 40], [37, 80], [173, 120], [400, 20]]) {
      assertWindowLaw(c.mod, dag, data, a, len);
    }
  }
});

test('M5 — le CAS-TITRE : warmup AU-DELÀ de la capacité (historique ≫ cap, fenêtre O(cap))', () => {
  // module compilé pour ~500 barres de fenêtre ; l'historique fait 4000 barres — le plein
  // matérialisé est IMPOSSIBLE (run(4000) refuse), la fenêtre warmup+advance sert.
  const src = 'plot ema(close, 30)\nplot sma(close, 25) * 1';
  const dag = dagOf(src);
  const c = compileDagWasm(dag, { capacity: 500 });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const data = mkHostile(4000, 0x51b);
  assert.equal(c.mod.run(data).ok, false, 'le plein > capacité refuse (contrat inchangé)');
  const full = runDag(dag, data); // l'oracle interp n'a pas de capacité
  assert.ok(full.ok);
  const a = 3500, len = 500;
  c.mod.reset();
  for (let i = 0; i < a; i++) assert.ok(c.mod.warmup(barAt(data, i)), `warmup ${i} (au-delà de cap)`);
  c.mod.beginWindow();
  for (let i = a; i < a + len; i++) assert.ok(c.mod.advance(barAt(data, i)));
  const win = c.mod.sinkColumns();
  for (let s = 0; s < full.sinks.length; s++) {
    for (let cix = 0; cix < full.sinks[s].columns.length; cix++) {
      const oracle = u64(full.sinks[s].columns[cix]), got = u64(win[s].columns[cix]);
      for (let k = 0; k < len; k++) {
        if (got[k] !== oracle[a + k]) assert.fail(`sink ${s} col ${cix} fenêtre[${k}] : divergence à la barre ${a + k}`);
      }
    }
  }
});

test('M5 — checkpoint MID-FENÊTRE : snapshot/restore reprend la fenêtre à l’octet (writeIdx snapshoté)', () => {
  const src = 'plot rsi(close, 14)\nplot sum(volume, 9)';
  const dag = dagOf(src);
  const c = compileDagWasm(dag, { capacity: 300 });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const data = mkHostile(300, 0x51c);
  const a = 90, len = 120, cut = 50; // snapshot après 50 barres de fenêtre
  c.mod.reset();
  for (let i = 0; i < a; i++) c.mod.warmup(barAt(data, i));
  c.mod.beginWindow();
  for (let i = a; i < a + cut; i++) c.mod.advance(barAt(data, i));
  const snap = c.mod.snapshot();
  for (let i = a + cut; i < a + len; i++) c.mod.advance(barAt(data, i));
  const direct = c.mod.sinkColumns();
  for (const sk of direct) sk.columns = sk.columns.map((col) => col.slice()); // P3.2 : fige `direct` (VUES) avant restore+advance (resumed) qui ré-écrivent la mémoire
  // reprise : restore puis rejouer la queue — colonnes STRICTEMENT identiques
  c.mod.restore(snap);
  assert.equal(c.mod.windowBars(), cut, 'writeIdx restauré avec le snapshot');
  assert.equal(c.mod.bars(), a + cut, 'barCount restauré');
  for (let i = a + cut; i < a + len; i++) c.mod.advance(barAt(data, i));
  const resumed = c.mod.sinkColumns();
  for (let s = 0; s < direct.length; s++) {
    for (let cix = 0; cix < direct[s].columns.length; cix++) {
      const x = u64(direct[s].columns[cix]), y = u64(resumed[s].columns[cix]);
      for (let k = 0; k < x.length; k++) assert.equal(y[k], x[k], `sink ${s} col ${cix} [${k}]`);
    }
  }
});

test('M5 — jumeau INTERP : makeLive(collectFrom=a) ≡ tranche [a,b) du batch, et ≡ la fenêtre wasm', () => {
  const src = 'plot ema(close, 15)\nplot highest(high, 6) - lowest(low, 6)';
  const dag = dagOf(src);
  const data = mkHostile(260, 0x51d);
  const a = 75, b = 260;
  const full = runDag(dag, data);
  assert.ok(full.ok);
  const lv = makeLive(dag, undefined, 'sinks', undefined, a);
  assert.ok(!('ok' in lv));
  for (let i = 0; i < b; i++) lv.advance(barAt(data, i));
  const twin = lv.sinkColumns();
  const c = compileDagWasm(dag, { capacity: 260 });
  assert.ok(c.ok);
  c.mod.reset();
  for (let i = 0; i < a; i++) c.mod.warmup(barAt(data, i));
  c.mod.beginWindow();
  for (let i = a; i < b; i++) c.mod.advance(barAt(data, i));
  const win = c.mod.sinkColumns();
  for (let s = 0; s < full.sinks.length; s++) {
    for (let cix = 0; cix < full.sinks[s].columns.length; cix++) {
      const oracle = u64(full.sinks[s].columns[cix]);
      const ti = u64(twin[s].columns[cix]), wi = u64(win[s].columns[cix]);
      assert.equal(ti.length, b - a);
      for (let k = 0; k < b - a; k++) {
        assert.equal(ti[k], oracle[a + k], `interp twin sink ${s} col ${cix} [${k}]`);
        assert.equal(wi[k], oracle[a + k], `wasm window sink ${s} col ${cix} [${k}]`);
      }
    }
  }
});

// FENCE des steppers VIFS (audit C1) — le jumeau INTERP ci-dessus n'exerçait makeLive que sur
// ema/highest/lowest ; le wasm, lui, est re-validé vs interp sur TOUT le corpus (boucle M5 +
// buildGateCorpus par-compile). Résultat : 10 machines à état LIVE (superTrend, alma/hammingMa,
// connors[streak+percentrank], fisher[fisherv+iirhalf], mcginley, kama[emadaptive], psar, kdj,
// kvf, stderr) n'étaient JAMAIS avancées en direct — un refactor d'un stepper vif passait au vert.
// Ici : CHAQUE programme du corpus × plusieurs classes hostiles → makeLive avancé barre-à-barre,
// byte-exact (NaN/±0/±Inf compris) vs le batch runDag. Non-régression, pas chasse au bug (tout
// passe aujourd'hui — c'est la CLÔTURE de la maille interp≡live sur les kernels neufs).
test('M5 — jumeau INTERP sur le CORPUS COMPLET : makeLive ≡ runDag byte-exact (fence des steppers vifs)', () => {
  const N = 260;
  for (const src of PROGRAMS) {
    const dag = dagOf(src);
    const head = src.split('\n')[0];
    for (const seed of [0x1, 0xbee, 0x51d, 0xc0ffee, 0x1789]) {
      const data = mkHostile(N, seed);
      const full = runDag(dag, data);
      assert.ok(full.ok, `batch a refusé [${head}] : ${full.ok ? '' : full.error}`);
      const lv = makeLive(dag); // collect 'sinks', collectFrom 0 : le flux COMPLET, oracle = batch entier
      assert.ok(!('ok' in lv), `makeLive a refusé [${head}] : ${'error' in lv ? lv.error : ''}`);
      for (let i = 0; i < N; i++) lv.advance(barAt(data, i));
      const twin = lv.sinkColumns();
      assert.equal(twin.length, full.sinks.length, `[${head}] : nombre de sinks live≠batch`);
      for (let s = 0; s < full.sinks.length; s++) {
        assert.equal(twin[s].columns.length, full.sinks[s].columns.length, `[${head}] sink ${s} : nb colonnes`);
        for (let c = 0; c < full.sinks[s].columns.length; c++) {
          const oracle = u64(full.sinks[s].columns[c]);
          const got = u64(twin[s].columns[c]);
          assert.equal(got.length, oracle.length, `[${head}] sink ${s} col ${c} : longueur live≠batch`);
          for (let k = 0; k < oracle.length; k++) {
            if (got[k] !== oracle[k]) {
              assert.fail(`LIVE≢BATCH [${head}] seed 0x${seed.toString(16)} sink ${s} col ${c} barre ${k} : ${got[k].toString(16)} ≠ ${oracle[k].toString(16)}`);
            }
          }
        }
      }
    }
  }
});

// Modes de collecte (audit C3) — 'all'/'none' n'étaient passés à makeLive NULLE PART (seul 'sinks'
// par défaut). 'all' accumule TOUS les nœuds (surensemble) ⇒ les colonnes de sink restent
// byte-exactes vs batch ; 'none' n'accumule RIEN (colonnes vides) mais le moteur AVANCE (horloge vive).
test('M5 — modes de collecte makeLive : all ≡ batch sur les sinks, none = colonnes vides + moteur vif', () => {
  const src = 'plot alma(close, 9)\nplot superTrend(7, 2)\nplot kdj(7, 3, 3)'; // 3 steppers vifs
  const dag = dagOf(src);
  const data = mkHostile(200, 0x9a11);
  const full = runDag(dag, data);
  assert.ok(full.ok, full.ok ? '' : full.error);
  const lvAll = makeLive(dag, undefined, 'all');
  assert.ok(!('ok' in lvAll), 'makeLive(all) refusé');
  for (let i = 0; i < 200; i++) lvAll.advance(barAt(data, i));
  const sinksAll = lvAll.sinkColumns();
  assert.equal(sinksAll.length, full.sinks.length, 'all : nombre de sinks');
  for (let s = 0; s < full.sinks.length; s++)
    for (let c = 0; c < full.sinks[s].columns.length; c++) {
      const oracle = u64(full.sinks[s].columns[c]), got = u64(sinksAll[s].columns[c]);
      assert.equal(got.length, oracle.length, `all sink ${s} col ${c} : longueur`);
      for (let k = 0; k < oracle.length; k++) assert.equal(got[k], oracle[k], `collect:all sink ${s} col ${c} barre ${k}`);
    }
  const lvNone = makeLive(dag, undefined, 'none');
  assert.ok(!('ok' in lvNone), 'makeLive(none) refusé');
  for (let i = 0; i < 200; i++) lvNone.advance(barAt(data, i));
  assert.equal(lvNone.bars, 200, 'none : l’horloge d’état reste vive'); // bars = propriété readonly (≠ mod.bars() wasm)
  for (const sk of lvNone.sinkColumns()) for (const col of sk.columns) assert.equal(col.length, 0, 'none : colonne NON accumulée (vide)');
});

// collectFrom NON-nul sur les steppers VIFS (audit C5) — le jumeau collectFrom n'était vérifié
// que sur ema+highest/lowest. Ici : la fenêtre [a,b) du batch ≡ makeLive(collectFrom=a) sur les
// machines à état (le carry AVANT a doit être correctement réchauffé, colonnes émises à partir de a).
test('M5 — collectFrom non-nul sur les steppers vifs : makeLive(collectFrom=a) ≡ tranche [a,b) du batch', () => {
  const N = 240;
  for (const src of ['plot parabolicSar(0.02, 0.03, 0.25)', 'plot mcginleyDynamic(close, 7)', 'plot connorsRsi(close, 3, 2, 8)', 'plot kama(close, 7)', 'plot fisher(7)']) {
    const dag = dagOf(src);
    const head = src.split('\n')[0];
    for (const [seed, a] of [[0x2, 60], [0x5ad, 137]]) {
      const data = mkHostile(N, seed);
      const full = runDag(dag, data);
      assert.ok(full.ok, `batch [${head}]`);
      const lv = makeLive(dag, undefined, 'sinks', undefined, a);
      assert.ok(!('ok' in lv), `makeLive(collectFrom) [${head}]`);
      for (let i = 0; i < N; i++) lv.advance(barAt(data, i));
      const twin = lv.sinkColumns();
      for (let s = 0; s < full.sinks.length; s++)
        for (let c = 0; c < full.sinks[s].columns.length; c++) {
          const oracle = u64(full.sinks[s].columns[c]), got = u64(twin[s].columns[c]);
          assert.equal(got.length, N - a, `[${head}] longueur fenêtre`);
          for (let k = 0; k < N - a; k++) assert.equal(got[k], oracle[a + k], `[${head}] collectFrom sink ${s} col ${c} barre ${a + k}`);
        }
    }
  }
});

// Fence AGGRESSIVE (audit C1, chasse au bug) : corpus × classes hostiles DÉTERMINISTES — les points
// de rupture où un stepper vif divergerait subtilement du batch (overflow mcginley, sentinelle i−2 du
// psar, cancellation stderr, ratio percentrank, seed post-na). Une divergence ICI = bug réel interp≢live.
test('M5 — fence AGGRESSIVE : makeLive ≡ runDag byte-exact sur classes hostiles déterministes × corpus', () => {
  const N = 240;
  const CLASSES = ['flat', 'monoUp', 'monoDown', 'altExtreme', 'naPrefix', 'tiny', 'huge', 'spike'];
  for (const src of PROGRAMS) {
    const dag = dagOf(src);
    const head = src.split('\n')[0];
    for (const kind of CLASSES) {
      const data = mkClass(N, kind);
      const full = runDag(dag, data);
      assert.ok(full.ok, `batch a refusé [${head}] classe ${kind} : ${full.ok ? '' : full.error}`);
      const lv = makeLive(dag);
      assert.ok(!('ok' in lv), `makeLive a refusé [${head}] classe ${kind}`);
      for (let i = 0; i < N; i++) lv.advance(barAt(data, i));
      const twin = lv.sinkColumns();
      for (let s = 0; s < full.sinks.length; s++)
        for (let c = 0; c < full.sinks[s].columns.length; c++) {
          const oracle = u64(full.sinks[s].columns[c]), got = u64(twin[s].columns[c]);
          for (let k = 0; k < oracle.length; k++)
            if (got[k] !== oracle[k]) assert.fail(`LIVE≢BATCH [${head}] classe ${kind} sink ${s} col ${c} barre ${k} : ${got[k].toString(16)} ≠ ${oracle[k].toString(16)}`);
        }
    }
  }
});

test('M5 — fenêtres SUCCESSIVES (re-beginWindow) et knobs runtime : chaque fenêtre est juste', () => {
  const src = 'k = input(20, 5..50)\nplot sma(close, k)';
  const dag = dagOf(src);
  const knobId = dag.nodes.find((n) => n.o.op === 'input').id;
  const inputs = new Map([[knobId, 30]]);
  const c = compileDagWasm(dag, { inputs, capacity: 200 });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const data = mkHostile(360, 0x51e);
  // fenêtre 1 : [50, 130) ; puis on POURSUIT le warmup et fenêtre 2 : [200, 320)
  const full = runDag(dag, data, inputs);
  assert.ok(full.ok);
  c.mod.reset();
  for (let i = 0; i < 50; i++) c.mod.warmup(barAt(data, i));
  c.mod.beginWindow();
  for (let i = 50; i < 130; i++) c.mod.advance(barAt(data, i));
  const w1 = c.mod.sinkColumns();
  for (const sk of w1) sk.columns = sk.columns.map((col) => col.slice()); // P3.2 : fige la fenêtre 1 (VUES) — beginWindow+advance de la fenêtre 2 ré-écrivent les slots 0..
  for (let i = 130; i < 200; i++) c.mod.warmup(barAt(data, i)); // ré-armer SANS reset
  c.mod.beginWindow();
  for (let i = 200; i < 320; i++) c.mod.advance(barAt(data, i));
  const w2 = c.mod.sinkColumns();
  const oracle = u64(full.sinks[0].columns[0]);
  const x1 = u64(w1[0].columns[0]), x2 = u64(w2[0].columns[0]);
  for (let k = 0; k < 80; k++) assert.equal(x1[k], oracle[50 + k], `fenêtre 1 [${k}]`);
  for (let k = 0; k < 120; k++) assert.equal(x2[k], oracle[200 + k], `fenêtre 2 [${k}]`);
});

test('M5 — disciplines inchangées : advance-plein refuse, run≡re-run, run après fenêtrage', () => {
  const src = 'plot ema(close, 9)';
  const dag = dagOf(src);
  const c = compileDagWasm(dag, { capacity: 64 });
  assert.ok(c.ok);
  const cap = c.mod.capacity; // la capacité RÉELLE est planchée à la longueur du corpus de gate
  const data = mkHostile(cap, 0x51f);
  // advance jusqu'au plein : refuse ensuite (contrat historique — la garde porte sur writeIdx)
  c.mod.reset();
  for (let i = 0; i < cap; i++) assert.ok(c.mod.advance(barAt(data, i)), `advance ${i}`);
  assert.equal(c.mod.advance(barAt(data, 0)), false, 'capacité pleine ⇒ refus');
  // run() après une session fenêtrée = reset intégral ⇒ identique à un run frais
  const small = mkHostile(64, 0x520);
  c.mod.reset();
  for (let i = 0; i < 30; i++) c.mod.warmup(barAt(small, i));
  c.mod.beginWindow();
  for (let i = 30; i < 40; i++) c.mod.advance(barAt(small, i));
  const r1 = c.mod.run(small);
  assert.ok(r1.ok);
  for (const sk of r1.sinks) sk.columns = sk.columns.map((col) => col.slice()); // P3.2 : fige r1 (VUES) avant le re-run qui écrase la mémoire
  const r2 = c.mod.run(small);
  assert.ok(r2.ok);
  const a1 = u64(r1.sinks[0].columns[0]), a2 = u64(r2.sinks[0].columns[0]);
  for (let k = 0; k < 64; k++) assert.equal(a1[k], a2[k]);
});

test('M5 — finding pass-1 : la garde OOB du step MORD (warmup à capacité PAGE-ALIGNÉE, zéro slack)', () => {
  // capacité choisie pour que totalBytes tombe PILE sur une frontière de page wasm :
  // sans la garde writeIdx<cap, le premier warmup (writeIdx=cap) écrirait 8 octets
  // hors-mémoire ⇒ RuntimeError. Le test exige l'ABSENCE de trap ET la relation.
  // Layout ema(close,3) : 8 (header) + 24 (état ema) + 48 (scratch O4b É0) + 8 (barrière R6)
  // + 7·cap·8 (6 barres + 1 sink) ⇒ 56·cap + 88 ≡ 0 mod 65536 ⇔ cap = 2339 (2 pages exactes).
  // (Pré-É0 : 2340 ; pré-barrière : 5850 — capacité RE-DÉRIVÉE au changement de layout.)
  const src = 'plot ema(close, 3)';
  const dag = dagOf(src);
  const c = compileDagWasm(dag, { capacity: 2339 });
  assert.ok(c.ok, c.ok ? '' : c.error);
  assert.equal(c.mod.meta.totalBytes % 65536, 0, `précondition : totalBytes ${c.mod.meta.totalBytes} page-aligné (zéro slack)`);
  const data = mkHostile(c.mod.capacity, 0x521);
  c.mod.reset();
  for (let i = 0; i < 40; i++) assert.ok(c.mod.warmup(barAt(data, i)), `warmup ${i} sans trap`);
  c.mod.beginWindow();
  for (let i = 40; i < 100; i++) assert.ok(c.mod.advance(barAt(data, i)));
  const full = runDag(dag, data);
  assert.ok(full.ok);
  const oracle = u64(full.sinks[0].columns[0]), got = u64(c.mod.sinkColumns()[0].columns[0]);
  for (let k = 0; k < 60; k++) assert.equal(got[k], oracle[40 + k]);
});

test('M5 — finding pass-1 : la SENTINELLE warmup (writeIdx=cap) est un invariant OBSERVABLE', () => {
  // sans la sentinelle : windowBars() mentirait après warmup, et un advance SANS
  // beginWindow écrirait des colonnes parasites au lieu de refuser.
  const src = 'plot sma(close, 8)';
  const dag = dagOf(src);
  const c = compileDagWasm(dag, { capacity: 128 });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const cap = c.mod.capacity;
  const data = mkHostile(200, 0x522);
  c.mod.reset();
  for (let i = 0; i < 90; i++) c.mod.warmup(barAt(data, i));
  assert.equal(c.mod.windowBars(), cap, 'post-warmup : writeIdx = la sentinelle cap (fenêtre fermée)');
  assert.equal(c.mod.advance(barAt(data, 90)), false, 'advance SANS beginWindow refuse (fenêtre non ouverte)');
  assert.ok(Number.isNaN(c.mod.current(0, 0)), 'current() en warmup = na (jamais un slot périmé)');
  // et le snapshot pris en warmup restaure la MÊME discipline
  const snap = c.mod.snapshot();
  c.mod.restore(snap);
  assert.equal(c.mod.advance(barAt(data, 90)), false, 'restore d’un snapshot-warmup : advance refuse encore');
  c.mod.beginWindow();
  assert.ok(c.mod.advance(barAt(data, 90)), 'beginWindow rouvre la fenêtre');
  assert.equal(c.mod.windowBars(), 1);
});

test('M5 — finding pass-4 (MED) : current() au buffer PLEIN = la vraie dernière valeur (contrat pré-M5)', () => {
  // le chemin HISTORIQUE du service (advance → current, sans warmup) : au dernier advance
  // qui remplit PILE le buffer (writeIdx==cap), current() doit rendre la valeur du slot
  // cap-1 — l'ancien garde >= cap la NaN-ait (confusion avec la sentinelle warmup).
  const src = 'plot sma(close, 4)';
  const dag = dagOf(src);
  const c = compileDagWasm(dag, { capacity: 64 });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const cap = c.mod.capacity;
  const data = mkHostile(cap, 0x523);
  c.mod.reset();
  for (let i = 0; i < cap; i++) assert.ok(c.mod.advance(barAt(data, i)));
  assert.equal(c.mod.windowBars(), cap, 'buffer PLEIN');
  const cur = c.mod.current(0, 0);
  const lastCol = c.mod.sinkColumns()[0].columns[0][cap - 1];
  assert.ok(!Number.isNaN(cur) || Number.isNaN(lastCol), 'current() ne NaN-e pas un buffer plein');
  const cb = new BigUint64Array(new Float64Array([cur]).buffer)[0];
  const lb = new BigUint64Array(new Float64Array([lastCol]).buffer)[0];
  assert.equal(cb, lb, 'current() == sinkColumns()[cap-1], bit-exact');
  // et la DISTINCTION tient : après un warmup (sentinelle cap+1), current() redevient na
  c.mod.reset();
  for (let i = 0; i < 10; i++) c.mod.warmup(barAt(data, i));
  assert.ok(Number.isNaN(c.mod.current(0, 0)), 'sentinelle warmup ⇒ na (jamais un slot périmé)');
});

// ── G1 (S4-P2, design windowed-pull §4) : la COMPOSITION « échelle de checkpoints » ────────
// Le moteur chart snapshotte PENDANT la marche warmup (coldCompute : un slot AVANT chaque
// barre c·K), restaure le plus proche ≤ a, poursuit le warmup, puis émet la fenêtre. Cette
// composition — snapshot-EN-warmup → restore → warmup → beginWindow → advance — n'était pas
// gatée (la reprise l'était MID-fenêtre seulement), ni le restore INTER-BUCKETS (le moteur
// snapshotte au bucket du coldCompute et peut servir au bucket de la fenêtre).

test('G1 — échelle : snapshots PENDANT le warmup aux frontières K, restore (proche ou antérieur) → fenêtre ≡ tranche', () => {
  const K = 64;
  const data = mkHostile(420, 0x524);
  for (const src of PROGRAMS) {
    const dag = dagOf(src);
    const c = compileDagWasm(dag, { capacity: 420 });
    assert.ok(c.ok, c.ok ? '' : `${src.split('\n')[0]} : ${c.error}`);
    const full = runDag(dag, data);
    assert.ok(full.ok);
    for (const [a, len] of [[100, 60], [259, 100], [383, 37]]) {
      // la marche du coldCompute : warmup 0..a-1 avec un snapshot AVANT chaque barre c·K
      c.mod.reset();
      const slots = []; // { bar, snap }
      for (let i = 0; i < a; i++) {
        if (i % K === 0) slots.push({ bar: i, snap: c.mod.snapshot() });
        assert.ok(c.mod.warmup(barAt(data, i)), `warmup ${i}`);
      }
      // reprise depuis le slot le plus PROCHE ≤ a, ET depuis un slot ANTÉRIEUR (même loi)
      const picks = slots.length > 1 ? [slots[slots.length - 1], slots[Math.max(0, slots.length - 3)]] : [slots[0]];
      for (const pick of picks) {
        c.mod.restore(pick.snap);
        assert.equal(c.mod.bars(), pick.bar, 'barCount restauré au slot');
        for (let i = pick.bar; i < a; i++) assert.ok(c.mod.warmup(barAt(data, i)), `re-warmup ${i}`);
        c.mod.beginWindow();
        for (let i = a; i < a + len; i++) assert.ok(c.mod.advance(barAt(data, i)), `advance ${i}`);
        const win = c.mod.sinkColumns();
        for (let s = 0; s < full.sinks.length; s++) {
          for (let cix = 0; cix < full.sinks[s].columns.length; cix++) {
            const oracle = u64(full.sinks[s].columns[cix]), got = u64(win[s].columns[cix]);
            for (let k = 0; k < len; k++) {
              if (got[k] !== oracle[a + k]) assert.fail(`${src.split('\n')[0]} slot@${pick.bar} sink ${s} col ${cix} [${k}] (barre ${a + k})`);
            }
          }
        }
      }
    }
  }
});

test('G1 — slot 0 (snapshot à l\'état RESET, avant tout warmup) : round-trip intégral', () => {
  const src = '{macd, signal, hist} = macd(close)\nplot hist\nplot cum(volume)';
  const dag = dagOf(src);
  const c = compileDagWasm(dag, { capacity: 300 });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const data = mkHostile(300, 0x525);
  const full = runDag(dag, data);
  assert.ok(full.ok);
  c.mod.reset();
  const snap0 = c.mod.snapshot(); // le slot c=0 du store : AVANT la barre 0
  for (let i = 0; i < 120; i++) c.mod.warmup(barAt(data, i)); // état sali puis abandonné
  c.mod.restore(snap0);
  assert.equal(c.mod.bars(), 0, 'restore au slot 0 = horloge à zéro');
  for (let i = 0; i < 77; i++) c.mod.warmup(barAt(data, i));
  c.mod.beginWindow();
  for (let i = 77; i < 190; i++) assert.ok(c.mod.advance(barAt(data, i)));
  const win = c.mod.sinkColumns();
  for (let s = 0; s < full.sinks.length; s++) {
    for (let cix = 0; cix < full.sinks[s].columns.length; cix++) {
      const oracle = u64(full.sinks[s].columns[cix]), got = u64(win[s].columns[cix]);
      for (let k = 0; k < 190 - 77; k++) assert.equal(got[k], oracle[77 + k], `sink ${s} col ${cix} [${k}]`);
    }
  }
});

test('G1 — INTER-BUCKETS : snapshot@petit → restore@grand (sentinelle périmée VALIDE) et l\'inverse, byte-exact', () => {
  // l'invariant énoncé du design : la région snapshot (header+params+état) est INDÉPENDANTE
  // de la capacité — le moteur snapshotte au bucket du coldCompute (2048) et sert la fenêtre
  // au bucket de l'écran (4096). Cas vicieux : un snapshot pris EN WARMUP porte la sentinelle
  // writeIdx = capPetit+1, qui est un INDEX VALIDE dans le grand bucket — la discipline
  // (advance refuse sans beginWindow) doit tenir après le restore croisé.
  const src = 'plot rsi(close, 14)\nplot ema(close, 20)\nplot close[7]';
  const dag = dagOf(src);
  // capacités RÉELLEMENT distinctes (revue P2 passe-4) : compileDagWasm PLANCHE la capacité à
  // la longueur du corpus de gate (~2033) — 128/512 dégénéraient en 2033/2033. 2048/4096 = les
  // buckets prod, tous deux au-dessus du plancher.
  const small = compileDagWasm(dag, { capacity: 2048 });
  const big = compileDagWasm(dag, { capacity: 4096 });
  assert.ok(small.ok && big.ok);
  assert.ok(small.mod.capacity < big.mod.capacity, `précondition : buckets DISTINCTS (${small.mod.capacity} < ${big.mod.capacity}) — jamais un test dégénéré`);
  assert.equal(small.mod.stateWidth, big.mod.stateWidth, 'INVARIANT : stateWidth ⊥ capacité (sinon le restore croisé est interdit)');
  const data = mkHostile(400, 0x526);
  const full = runDag(dag, data);
  assert.ok(full.ok);
  // petit → grand, snapshot pris EN WARMUP (sentinelle capPetit+1 = 2049 — un INDEX VALIDE
  // dans 4096 : la sûreté cross-bucket est la DISCIPLINE ADAPTATEUR — warmup ré-écrit la
  // sentinelle / beginWindow remet 0 AVANT toute écriture ou lecture — pas un refus brut
  // d'advance, qui PROCÉDERAIT ici ; revue P2 passe-4).
  small.mod.reset();
  for (let i = 0; i < 200; i++) small.mod.warmup(barAt(data, i));
  const snapS = small.mod.snapshot();
  big.mod.restore(snapS);
  assert.equal(big.mod.bars(), 200, 'horloge transportée');
  for (let i = 200; i < 230; i++) big.mod.warmup(barAt(data, i));
  big.mod.beginWindow();
  for (let i = 230; i < 400; i++) assert.ok(big.mod.advance(barAt(data, i)));
  const winB = big.mod.sinkColumns();
  for (let s = 0; s < full.sinks.length; s++) {
    for (let cix = 0; cix < full.sinks[s].columns.length; cix++) {
      const oracle = u64(full.sinks[s].columns[cix]), got = u64(winB[s].columns[cix]);
      for (let k = 0; k < 170; k++) assert.equal(got[k], oracle[230 + k], `petit→grand sink ${s} col ${cix} [${k}]`);
    }
  }
  // reprise DIRECTE depuis le snapshot croisé : beginWindow immédiat (sans re-warmup) — ≡ tranche
  big.mod.restore(snapS);
  big.mod.beginWindow();
  for (let i = 200; i < 320; i++) assert.ok(big.mod.advance(barAt(data, i)));
  const winDirect = big.mod.sinkColumns();
  for (let s = 0; s < full.sinks.length; s++) {
    for (let cix = 0; cix < full.sinks[s].columns.length; cix++) {
      const oracle = u64(full.sinks[s].columns[cix]), got = u64(winDirect[s].columns[cix]);
      for (let k = 0; k < 120; k++) assert.equal(got[k], oracle[200 + k], `reprise directe croisée sink ${s} col ${cix} [${k}]`);
    }
  }
  // grand → petit en reprise DIRECTE (motif prod : cold-seed écran large ⇒ échelle bâtie au
  // 4096, puis ZOOM serré ⇒ restore dans le 2048 avec beginWindow immédiat — audit deferred
  // post-scellage : seul le sens petit→grand direct était gaté)
  small.mod.restore(snapS); // snapshot pris à la barre 200 par le PETIT — d'abord le round-trip même-bucket…
  big.mod.reset();
  for (let i = 0; i < 260; i++) big.mod.warmup(barAt(data, i));
  const snapB2 = big.mod.snapshot(); // …puis le VRAI grand→petit : snapshot du 4096 à la barre 260
  small.mod.restore(snapB2);
  assert.equal(small.mod.bars(), 260, 'horloge transportée grand→petit');
  small.mod.beginWindow(); // reprise DIRECTE : émission immédiate sans re-warmup
  for (let i = 260; i < 380; i++) assert.ok(small.mod.advance(barAt(data, i)), `advance direct ${i}`);
  const winDirectSmall = small.mod.sinkColumns();
  for (let s = 0; s < full.sinks.length; s++) {
    for (let cix = 0; cix < full.sinks[s].columns.length; cix++) {
      const oracle = u64(full.sinks[s].columns[cix]), got = u64(winDirectSmall[s].columns[cix]);
      for (let k = 0; k < 120; k++) assert.equal(got[k], oracle[260 + k], `reprise directe grand→petit sink ${s} col ${cix} [${k}]`);
    }
  }
  // grand → petit (la fenêtre re-rentre dans le petit bucket au zoom)
  big.mod.reset();
  for (let i = 0; i < 300; i++) big.mod.warmup(barAt(data, i));
  const snapB = big.mod.snapshot();
  small.mod.restore(snapB);
  for (let i = 300; i < 320; i++) small.mod.warmup(barAt(data, i));
  small.mod.beginWindow();
  for (let i = 320; i < 400; i++) assert.ok(small.mod.advance(barAt(data, i)));
  const winS = small.mod.sinkColumns();
  for (let s = 0; s < full.sinks.length; s++) {
    for (let cix = 0; cix < full.sinks[s].columns.length; cix++) {
      const oracle = u64(full.sinks[s].columns[cix]), got = u64(winS[s].columns[cix]);
      for (let k = 0; k < 80; k++) assert.equal(got[k], oracle[320 + k], `grand→petit sink ${s} col ${cix} [${k}]`);
    }
  }
});

test('G1 — NaN à payload NON-canonique en ENTRÉE : toutes les routes émettent le MÊME bit-pattern (canonique)', () => {
  // sondé avant écriture : même un payload hostile injecté dans close (préservé par le typed
  // array) sort CANONIQUE et IDENTIQUE par run() memcpy, warmup+window, snapshot-en-warmup et
  // interp — la canonicalisation du snapshot (§7.2) ne peut donc PAS faire diverger la loi.
  const src = 'plot close[5]\nplot ema(close, 9)';
  const dag = dagOf(src);
  const c = compileDagWasm(dag, { capacity: 64 });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const n = 64;
  const data = mkHostile(n, 0x527);
  new BigUint64Array(data.close.buffer)[20] = 0x7ff800000000deadn; // payload hostile, préservé
  assert.equal(new BigUint64Array(data.close.buffer)[20], 0x7ff800000000deadn, 'précondition : le payload survit au typed array');
  const ra = c.mod.run(data);
  assert.ok(ra.ok);
  for (const sk of ra.sinks) sk.columns = sk.columns.map((col) => col.slice()); // P3.2 : fige le run complet (VUES) — la fenêtre écrit les slots 0..15, la lecture 24..39 ne survivait que par non-chevauchement
  const full = runDag(dag, data);
  assert.ok(full.ok);
  // warmup + snapshot APRÈS l'entrée du NaN dans le ring (barre 21) + restore + fenêtre
  c.mod.reset();
  for (let i = 0; i < 22; i++) c.mod.warmup(barAt(data, i));
  const snap = c.mod.snapshot();
  c.mod.restore(snap);
  for (let i = 22; i < 24; i++) c.mod.warmup(barAt(data, i));
  c.mod.beginWindow();
  for (let i = 24; i < 40; i++) c.mod.advance(barAt(data, i));
  const win = c.mod.sinkColumns();
  for (let s = 0; s < full.sinks.length; s++) {
    const oracle = u64(full.sinks[s].columns[0]);
    const viaRun = u64(ra.sinks[s].columns[0]);
    const viaWin = u64(win[s].columns[0]);
    for (let k = 0; k < 16; k++) {
      assert.equal(viaRun[24 + k], oracle[24 + k], `run≡interp sink ${s} [${24 + k}]`);
      assert.equal(viaWin[k], oracle[24 + k], `window+snapshot≡interp sink ${s} [${24 + k}]`);
    }
  }
});

test('G1 — checkpoint pris DANS la fenêtre d\'émission (writeIdx partiel) : restore + re-warmup + re-fenêtre ≡ tranche', () => {
  // le motif RÉEL de la persistance moteur (S4-P2) : au cold-seed, une fenêtre > K chevauche
  // une frontière c·K — le snapshot part avec writeIdx = c·K − a (partiel, ni sentinelle ni 0).
  // Bénin par construction (warmup ré-écrit la sentinelle, beginWindow remet 0 — jamais lu
  // avant) — ÉPINGLÉ ici : restaurer ce snapshot puis servir une AUTRE fenêtre reste la loi.
  const K = 64;
  const src = 'plot rsi(close, 14)\nplot sum(volume, 9)\nplot close[7]';
  const dag = dagOf(src);
  const c = compileDagWasm(dag, { capacity: 420 });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const data = mkHostile(420, 0x528);
  const full = runDag(dag, data);
  assert.ok(full.ok);
  const a = 100, len = 200; // la fenêtre [100, 300) chevauche les frontières 128, 192, 256
  c.mod.reset();
  for (let i = 0; i < a; i++) c.mod.warmup(barAt(data, i));
  c.mod.beginWindow();
  let snapIn = null;
  for (let i = a; i < a + len; i++) {
    if (i % K === 0 && snapIn === null) snapIn = { bar: i, snap: c.mod.snapshot() }; // frontière DANS l'émission (writeIdx = i−a)
    c.mod.advance(barAt(data, i));
  }
  assert.ok(snapIn && snapIn.bar === 128, `un snapshot in-émission a été pris (barre ${snapIn && snapIn.bar})`);
  // restore de ce checkpoint partiel → nourrir jusqu'à une AUTRE fenêtre → émettre — la loi tient
  c.mod.restore(snapIn.snap);
  assert.equal(c.mod.bars(), snapIn.bar, 'horloge restaurée à la frontière');
  const a2 = 300, len2 = 90;
  for (let i = snapIn.bar; i < a2; i++) assert.ok(c.mod.warmup(barAt(data, i)), `re-warmup ${i} (écrase le writeIdx partiel)`);
  c.mod.beginWindow();
  for (let i = a2; i < a2 + len2; i++) assert.ok(c.mod.advance(barAt(data, i)));
  const win = c.mod.sinkColumns();
  for (let s = 0; s < full.sinks.length; s++) {
    for (let cix = 0; cix < full.sinks[s].columns.length; cix++) {
      const oracle = u64(full.sinks[s].columns[cix]), got = u64(win[s].columns[cix]);
      for (let k = 0; k < len2; k++) assert.equal(got[k], oracle[a2 + k], `sink ${s} col ${cix} [${k}] (barre ${a2 + k})`);
    }
  }
  // et la reprise DIRECTE en émission depuis le checkpoint partiel (sans re-warmup) :
  // beginWindow rouvre proprement — fenêtre [128, 220) ≡ tranche
  c.mod.restore(snapIn.snap);
  c.mod.beginWindow();
  for (let i = snapIn.bar; i < snapIn.bar + 92; i++) assert.ok(c.mod.advance(barAt(data, i)));
  const win2 = c.mod.sinkColumns();
  for (let s = 0; s < full.sinks.length; s++) {
    for (let cix = 0; cix < full.sinks[s].columns.length; cix++) {
      const oracle = u64(full.sinks[s].columns[cix]), got = u64(win2[s].columns[cix]);
      for (let k = 0; k < 92; k++) assert.equal(got[k], oracle[snapIn.bar + k], `reprise directe sink ${s} col ${cix} [${k}]`);
    }
  }
});

// ── É6 (P2.6) : warmupRange — le warmup BATCH sur le corps de plage ─────────────────────
// Preuve d'équivalence : par barre ≡ batch modulo le TRANSPORT (scratch par-barre vs
// colonnes re-remplies — store/load bit-préservant, l'argument d'É0) ; sentinelle
// writeIdx = cap+1 posée UNE fois ≡ re-posée par barre (store idempotent) ; barCount
// écrit en fin de plage (inobservable en cours, loi 10). n = 0 : NO-OP total (pas de
// sentinelle) — la coupe warmupRange(k) + warmupRange(0) ≡ warmupRange(k) tient.
// MUTANTS É6 (appliqués/tués/RESTAURÉS au commit warmupRange) :
//   M-Y sentinelle sautée (warmupRange écrit les colonnes) → équivalence/fenêtre ROUGES.
//   M-Z barCount non avancé en fin de plage             → équivalence ROUGE (i absolu).
//   M-AA invalidation Q1 sautée (lastCopy conservé)     → test dirty-flag ROUGE (run
//        post-warmupRange à même rev calculerait sur les colonnes du chunk de warmup).
//   M-A1 (revue A4 — SURVIVANT à la suite d'origine, tué par le seul golden
//        tautologique) : sentinelle posée AVANT le no-op n=0 ⇒ warmupRange(0) arme la
//        sentinelle au lieu d'être un no-op total (advance suivant refusé). FIXÉ par le
//        test « no-op total » ci-dessous (windowBars 0 + advance passe SANS beginWindow)
//        — re-appliqué post-fix : TUÉ comportementalement. Leçon : les frontières d'un
//        export (n=0, n=cap) exigent des assertions COMPORTEMENTALES dédiées, le golden
//        byte n'est pas une gate sémantique.
test('É6 warmupRange — batch ≡ par-barre (état memcmp + fenêtre byte), coupes k singulières', () => {
  const src = 'plot ema(close, 12)\nplot bollinger(close, 20, 2)\nplot aroon(9)\nplot close[5]';
  const p = 20;
  const data = mkHostile(360, 0x611);
  const a = 120, b = 220; // fenêtre [a, b)
  const headOf = (k0, k1) => ({ time: data.time.subarray(k0, k1), open: data.open.subarray(k0, k1), high: data.high.subarray(k0, k1), low: data.low.subarray(k0, k1), close: data.close.subarray(k0, k1), volume: data.volume.subarray(k0, k1) });
  // référence : warmup par barre
  const ref = compileDagWasm(dagOf(src), { capacity: 360 });
  assert.ok(ref.ok, ref.ok ? '' : ref.error);
  ref.mod.reset();
  for (let i = 0; i < a; i++) assert.ok(ref.mod.warmup(barAt(data, i)));
  ref.mod.beginWindow();
  for (let i = a; i < b; i++) assert.ok(ref.mod.advance(barAt(data, i)));
  const refSnap = ref.mod.snapshot();
  const refWin = ref.mod.sinkColumns();
  // batch, coupes singulières (0 et 1 compris — le no-op et la plage de 1)
  for (const cut of [0, 1, p - 1, p, 2 * p + 1, a]) {
    const c = compileDagWasm(dagOf(src), { capacity: 360 });
    assert.ok(c.ok, c.ok ? '' : c.error);
    const mod = c.mod;
    mod.reset();
    assert.ok(mod.warmupRange(headOf(0, cut)), `warmupRange[0,${cut})`);
    assert.ok(mod.warmupRange(headOf(cut, a)), `warmupRange[${cut},${a})`);
    assert.equal(mod.bars(), a, `cut=${cut} : barCount post-warmup`);
    mod.beginWindow();
    for (let i = a; i < b; i++) assert.ok(mod.advance(barAt(data, i)));
    const gotSnap = mod.snapshot();
    assert.equal(gotSnap.length, refSnap.length);
    const gs = u64(gotSnap), rs = u64(refSnap);
    for (let w = 0; w < gs.length; w++) assert.equal(gs[w], rs[w], `cut=${cut} : état cellule ${w}`);
    const win = mod.sinkColumns();
    for (let s = 0; s < refWin.length; s++) {
      for (let cix = 0; cix < refWin[s].columns.length; cix++) {
        const g = u64(win[s].columns[cix]), r = u64(refWin[s].columns[cix]);
        for (let k = 0; k < b - a; k++) assert.equal(g[k], r[k], `cut=${cut} : fenêtre sink ${s} col ${cix} [${k}]`);
      }
    }
  }
});

test('É6 warmupRange — gardes (n > capacité = false sans effet ; malformé = throw) + sentinelle observable', () => {
  const src = 'plot sma(close, 8)';
  const c = compileDagWasm(dagOf(src), { capacity: 64 });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const mod = c.mod;
  // la capacité RÉELLE est planchérée par gateLen (compileDagWasm : cap = max(capacity,
  // gateLen)) — dimensionner les données sur mod.capacity, pas sur l'option
  const data = mkHostile(mod.capacity + 16, 0x612);
  mod.reset();
  const before = u64(mod.snapshot());
  // n > cap : refus SANS effet d'état
  assert.equal(mod.warmupRange({ time: data.time, open: data.open, high: data.high, low: data.low, close: data.close, volume: data.volume }), false);
  const after = u64(mod.snapshot());
  for (let w = 0; w < before.length; w++) assert.equal(after[w], before[w], `garde n>cap : cellule ${w}`);
  assert.throws(() => mod.warmupRange(null), /BarData/, 'malformé = throw contrôlé');
  assert.throws(() => mod.warmupRange({ close: data.close.subarray(0, 10) }), /colonnes/, 'colonnes manquantes = throw contrôlé');
  // sentinelle : après un warmupRange non-vide, la fenêtre est fermée (windowBars = cap),
  // current() = na, advance refuse — MÊME discipline que warmup par barre
  const sub = (k) => ({ time: data.time.subarray(0, k), open: data.open.subarray(0, k), high: data.high.subarray(0, k), low: data.low.subarray(0, k), close: data.close.subarray(0, k), volume: data.volume.subarray(0, k) });
  assert.ok(mod.warmupRange(sub(30)));
  assert.equal(mod.windowBars(), mod.capacity, 'sentinelle warmup (min-cappée) après batch');
  assert.ok(Number.isNaN(mod.current(0, 0)), 'current() = na en warmup');
  assert.equal(mod.advance(barAt(data, 30)), false, 'advance sans beginWindow refuse');
  mod.beginWindow();
  assert.ok(mod.advance(barAt(data, 30)), 'beginWindow rouvre');
});

test('É6 warmupRange — invalide le jeton dirty-flag Q1 (les colonnes du chunk ne sont pas le dataset)', () => {
  const src = 'plot sma(close, 5)';
  const n = 80;
  const data = mkHostile(n, 0x613);
  const other = mkHostile(n, 0x614); // autre « dataset » (le chunk de warmup)
  const c = compileDagWasm(dagOf(src), { capacity: n });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const mod = c.mod;
  const r1 = mod.run(data, 7); // jeton 7 : colonnes = data
  assert.ok(r1.ok);
  const want = u64(r1.sinks[0].columns[0]).slice();
  assert.ok(mod.warmupRange(other)); // écrase les colonnes avec OTHER
  const r2 = mod.run(data, 7); // MÊME jeton : sans invalidation, la copie serait SAUTÉE → calcul sur other
  assert.ok(r2.ok);
  const got = u64(r2.sinks[0].columns[0]);
  for (let i = 0; i < n; i++) assert.equal(got[i], want[i], `dirty-flag : barre ${i} (le run post-warmupRange doit recopier data)`);
});

test('É6 warmupRange — frontières : n=0 NO-OP TOTAL (pas de sentinelle, jeton Q1 intact) ; n=cap exact', () => {
  const src = 'plot sma(close, 8)';
  const c = compileDagWasm(dagOf(src), { capacity: 64 });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const mod = c.mod;
  const cap = mod.capacity;
  const data = mkHostile(cap, 0x615);
  const sub = (k0, k1) => ({ time: data.time.subarray(k0, k1), open: data.open.subarray(k0, k1), high: data.high.subarray(k0, k1), low: data.low.subarray(k0, k1), close: data.close.subarray(k0, k1), volume: data.volume.subarray(k0, k1) });
  // (1) n=0 : NO-OP total — la sentinelle N'EST PAS posée (windowBars reste 0), un
  // advance SANS beginWindow passe (kill comportemental du mutant M-A1), et le jeton
  // Q1 reste VALIDE (aucun bitCopy)
  const r1 = mod.run(data, 42);
  assert.ok(r1.ok);
  const want = u64(r1.sinks[0].columns[0]).slice();
  const empty = sub(0, 0);
  mod.reset();
  assert.equal(mod.warmupRange(empty), true, 'warmupRange(0) = ok');
  assert.equal(mod.windowBars(), 0, 'n=0 : la sentinelle N\'est PAS posée');
  assert.ok(mod.advance(barAt(data, 0)), 'n=0 : advance passe SANS beginWindow (no-op prouvé)');
  const r2 = mod.run(data, 42); // même jeton : le no-op n=0 n'a PAS invalidé — et les colonnes sont INTACTES ⇒ sorties identiques
  assert.ok(r2.ok);
  const got = u64(r2.sinks[0].columns[0]);
  for (let i = 0; i < cap; i++) assert.equal(got[i], want[i], `n=0/Q1 : barre ${i}`);
  // (1bis) la COUCHE WASM elle-même (defense-in-depth pour un appelant direct de
  // l'export — le no-op HÔTE court-circuite n=0 et MASQUERAIT un mutant wasm) : sonde à
  // instance directe — après exports.warmupRange(0), writeIdx@4 doit rester 0 (la
  // sentinelle cap+1 n'est PAS posée). C'est LE kill comportemental de M-A1 : le
  // premier test handle-level passait SOUS le mutant une fois le no-op hôte ajouté.
  {
    const inst = new WebAssembly.Instance(new WebAssembly.Module(mod.bytes), { detmath: defaultDetImports() });
    const ex = inst.exports;
    ex.reset();
    assert.equal(ex.warmupRange(0), 0, 'export direct : warmupRange(0) = ok');
    assert.equal(new Int32Array(ex.memory.buffer, 4, 1)[0], 0, 'export direct : writeIdx@4 reste 0 (pas de sentinelle au no-op)');
    assert.equal(ex.warmupRange(-1), 1, 'export direct : n<0 refuse');
    assert.equal(ex.warmupRange(cap + 1), 1, 'export direct : n>cap refuse');
  }
  // (2) n=cap EXACT : accepté, état ≡ warmup par barre sur cap barres
  const A = compileDagWasm(dagOf(src), { capacity: 64 });
  assert.ok(A.ok);
  A.mod.reset();
  assert.equal(A.mod.warmupRange(sub(0, cap)), true, 'warmupRange(cap) exact accepté');
  const B = compileDagWasm(dagOf(src), { capacity: 64 });
  assert.ok(B.ok);
  B.mod.reset();
  for (let i = 0; i < cap; i++) assert.ok(B.mod.warmup(barAt(data, i)));
  const sa = u64(A.mod.snapshot()), sb = u64(B.mod.snapshot());
  assert.equal(sa.length, sb.length);
  for (let w = 0; w < sa.length; w++) assert.equal(sa[w], sb[w], `n=cap : état cellule ${w}`);
});

test('É6 warmupRange — FALLBACK octets pré-É6 (export retiré au binaryen) ≡ chemin batch, jeton Q1 cohérent', () => {
  // simule un module du cache IDB antérieur à É6 : mêmes octets MOINS l'export
  // warmupRange (binaryen removeExport — test-only, jamais un chemin de prod)
  const src = 'plot ema(close, 9)';
  const c = compileDagWasm(dagOf(src), { capacity: 96 });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const bmod = binaryen.readBinary(c.mod.bytes);
  bmod.removeExport('warmupRange');
  const oldBytes = bmod.emitBinary();
  bmod.dispose();
  const att = attachCompiledFlux(oldBytes, c.mod.meta);
  assert.ok(att.ok, att.ok ? '' : att.error);
  const legacy = att.mod;
  const data = mkHostile(96, 0x616);
  const sub = (k0, k1) => ({ time: data.time.subarray(k0, k1), open: data.open.subarray(k0, k1), high: data.high.subarray(k0, k1), low: data.low.subarray(k0, k1), close: data.close.subarray(k0, k1), volume: data.volume.subarray(k0, k1) });
  // fallback ≡ batch : mêmes états après warmupRange(40) + fenêtre identique
  legacy.reset();
  assert.equal(legacy.warmupRange(sub(0, 40)), true, 'fallback par-barre = ok');
  c.mod.reset();
  assert.equal(c.mod.warmupRange(sub(0, 40)), true);
  const sl = u64(legacy.snapshot()), sn = u64(c.mod.snapshot());
  assert.equal(sl.length, sn.length);
  for (let w = 0; w < sl.length; w++) assert.equal(sl[w], sn[w], `fallback : état cellule ${w}`);
  legacy.beginWindow(); c.mod.beginWindow();
  for (let i = 40; i < 96; i++) { assert.ok(legacy.advance(barAt(data, i))); assert.ok(c.mod.advance(barAt(data, i))); }
  const wl = legacy.sinkColumns(), wn = c.mod.sinkColumns();
  for (let s = 0; s < wn.length; s++) {
    for (let cix = 0; cix < wn[s].columns.length; cix++) {
      const a = u64(wl[s].columns[cix]), b = u64(wn[s].columns[cix]);
      for (let k = 0; k < 56; k++) assert.equal(a[k], b[k], `fallback : fenêtre sink ${s} col ${cix} [${k}]`);
    }
  }
  // cohérence Q1 du fallback : il n'écrase PAS les colonnes ⇒ un run(data, même rev)
  // après fallback-warmupRange reste correct (les colonnes du run précédent sont intactes)
  const l1 = legacy.run(data, 9);
  assert.ok(l1.ok);
  const wantL = u64(l1.sinks[0].columns[0]).slice();
  assert.equal(legacy.warmupRange(sub(0, 20)), true); // fallback : PAS de bitCopy
  const l2 = legacy.run(data, 9); // même jeton : copie sautée LÉGALEMENT (colonnes intactes)
  assert.ok(l2.ok);
  const gotL = u64(l2.sinks[0].columns[0]);
  for (let i = 0; i < 96; i++) assert.equal(gotL[i], wantL[i], `fallback/Q1 : barre ${i}`);
});
