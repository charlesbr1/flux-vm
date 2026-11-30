// src/flux/display/flux-assets.test.mjs — O1 multi-actifs : la façade DISPLAY de `series("id")`.
//
// Le moteur (uploadAssets/stageAssets/asofAlign, gardes Z7) est scellé ailleurs (asset.test,
// wasm.test) — ICI on prouve la COUTURE service→def : l'aligneur memoïsé (asofAlignBars, LE
// contrat §8.5 — pas l'alignAsOf du compare), la génération d'actifs DANS la clé de cache
// (na incomplet STABLE par frame, règlement ⇒ clé neuve ⇒ re-run dû), le jeton Q1 COMPOSITE
// (un règlement à (cols, rev) inchangés re-uploade — jamais de colonnes d'actif périmées),
// l'UNION au run partagé d'un SET (ordre des pulls indifférent), la FLOTTE à actifs (T7-SAB :
// le SAB embarque les colonnes alignées, memo agen-conditionné), le live D8 levé, et la
// totalité aux frontières hôte.
// Transport = handleCompile DIRECT (compile + gate réelles, en-process — patron service.test).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFluxService } from './flux-service.ts';
import { handleCompile } from './flux-compile-impl.ts';
import { sourceToDag, registerFluxIndicator } from './indicator.ts';
import { runDag } from '../lang/interp.ts';
import { asofAlignBars } from '../lang/asof.ts';
import { runTask } from '../lang/mw-core.ts';
import { windowAssetSource } from './flux-chart-wiring.ts';
import { setAssetSeries, getAssetSeries } from '../../chart-ui/data-layer-registry.ts';

const directTransport = () => async (req) => handleCompile({ ...req, reqId: 1 });

/** colonnes HÔTE déterministes (patron hostCols de service.test) — timeAt en epoch-sec pas 60. */
function mkCols(n, seed = 42, t0 = 1700000000, step = 60) {
  let a = seed >>> 0;
  const rnd = () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  const open = new Float64Array(n), high = new Float64Array(n), low = new Float64Array(n);
  const close = new Float64Array(n), volume = new Float64Array(n);
  let p = 500;
  for (let i = 0; i < n; i++) {
    const o = p; p = Math.max(1, p + (rnd() - 0.5) * 4);
    open[i] = o; close[i] = p; high[i] = Math.max(o, p) + rnd(); low[i] = Math.min(o, p) - rnd(); volume[i] = 100 + rnd() * 300;
  }
  return { open, high, low, close, volume, timeAt: (i) => t0 + i * step, length: n };
}

/** bundle d'actif BRUT (source) — grille propre t0/step, prix autour de `base`. */
function mkBundle(n, seed, base, stepSec = 60, t0 = 1700000000) {
  let a = seed >>> 0;
  const rnd = () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  const c = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n), stepSec };
  let p = base;
  for (let i = 0; i < n; i++) {
    p = Math.max(1e-6, p + (rnd() - 0.5) * base * 0.01);
    c.time[i] = t0 + i * stepSec; c.open[i] = p; c.close[i] = p * 1.001; c.high[i] = p * 1.01; c.low[i] = p * 0.99; c.volume[i] = 50 + rnd() * 100;
  }
  return c;
}

/** fake FluxAssetSource pilotable : bundles en Map (clés arbitraires — __proto__ compris),
 * settle() rejoue les abonnés (le bus du data-layer réel). */
function mkSource(chartStep = 60) {
  const bundles = new Map();
  const cbs = new Set();
  return {
    bundles,
    seriesOf: (k) => bundles.get(k) ?? null,
    chartStepSec: () => chartStep,
    onSettle: (cb) => { cbs.add(cb); return () => cbs.delete(cb); },
    settle: () => { for (const cb of cbs) cb(); },
    setChartStep: (s) => { chartStep = s; },
  };
}

/** aligne le time du chart depuis cols (l'oracle re-matérialise comme runFor). */
const chartTime = (cols) => { const t = new Float64Array(cols.length); for (let i = 0; i < cols.length; i++) t[i] = cols.timeAt(i); return t; };
/** l'ORACLE : runDag sur les colonnes f64 + assets alignés à la main, colonne 0 en f32 (loi display). */
function oracleCol(src, cols, assets) {
  const d = sourceToDag(src); assert.ok(d.ok);
  const n = cols.length;
  const time = chartTime(cols);
  const volume = cols.volume ?? new Float64Array(n).fill(NaN);
  const data = { time, open: cols.open, high: cols.high, low: cols.low, close: Float64Array.from(cols.close), volume };
  if (assets) data.assets = assets;
  const r = runDag(d.dag, data, new Map());
  assert.ok(r.ok);
  return Float32Array.from(r.sinks[0].columns[0], (v) => Math.fround(v));
}
const f32eq = (got, want, what) => {
  assert.equal(got.length, want.length, `${what} : longueur`);
  for (let i = 0; i < want.length; i++) {
    if (!(Object.is(got[i], want[i]) || (Number.isNaN(got[i]) && Number.isNaN(want[i])))) assert.fail(`${what} barre ${i} : ${got[i]} ≠ ${want[i]}`);
  }
};

const SRC = 'plot series("eth").close / close'; // force relative — le cas n°1 (§8.5)

test('AS-1 — solo bout-en-bout : interp AVEC actifs (I7 display) puis wasm ≡ interp à l\'octet f32 ≡ oracle asofAlignBars', async () => {
  const src = mkSource(60);
  src.bundles.set('eth', mkBundle(220, 0xe7f, 2000));
  const svc = createFluxService({ transport: directTransport(), idb: null, assetSource: src });
  const registry = {};
  const r = svc.register(registry, SRC, { id: 'as1' });
  assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.diagnostics));
  const def = registry[r.types[0]];
  const cols = mkCols(200, 7); cols.rev = 1;
  const nm = def.series[0].name;
  // AVANT la compile : l'INTERPRÉTEUR sert — avec les actifs (data.assets posé AVANT les 2 voies)
  const before = def.compute(cols, def.defaults);
  const want = oracleCol(SRC, cols, { eth: asofAlignBars(src.bundles.get('eth'), chartTime(cols), 60, 60) });
  f32eq(before[nm], want, 'interp+actifs');
  assert.ok([...before[nm]].some((v) => Number.isFinite(v)), 'des valeurs FINIES (le test ne compare pas du na≡na)');
  await svc.whenIdle();
  cols.rev = 2; // invalide le memo de run (le hit resservirait l'interp)
  const after = def.compute(cols, def.defaults);
  assert.ok(svc.stats().runnerServes >= 1, 'le module wasm sert');
  f32eq(after[nm], want, 'wasm ≡ interp (upgrade invisible, actifs compris)');
  svc.dispose();
});

test('AS-2 — na STABLE puis règlement au MÊME rev : clé-gen (cache par frame), repaint, jeton Q1 composite (jamais de colonnes périmées)', async () => {
  const src = mkSource(60);
  let repaints = 0;
  const svc = createFluxService({ transport: directTransport(), idb: null, assetSource: src, repaint: () => { repaints++; } });
  const registry = {};
  const r = svc.register(registry, SRC, { id: 'as2' });
  assert.ok(r.ok);
  const def = registry[r.types[0]];
  await svc.whenIdle(); // wasm prêt — le chemin chaud est celui de prod
  const cols = mkCols(180, 9); cols.rev = 5;
  const nm = def.series[0].name;
  // source VIDE : na partout, et l'entrée EST cachée (identité d'objet stable au re-pull même rev)
  const out1 = def.compute(cols, def.defaults);
  assert.ok([...out1[nm]].every((v) => Number.isNaN(v)), 'actif absent = na partout');
  const alignsAt1 = svc.stats().assetAligns;
  const servesAt1 = svc.stats().runnerServes;
  const out2 = def.compute(cols, def.defaults);
  assert.equal(svc.stats().runnerServes, servesAt1, 'MÊME (cols, rev, gen) ⇒ cache-hit (zéro run neuf — pas de re-run par frame sur une clé morte)');
  f32eq(out2[nm], out1[nm], 'octets identiques au hit');
  assert.equal(svc.stats().assetAligns, alignsAt1, 'zéro réalignement au hit');
  // RÈGLEMENT : la source livre eth — gen bump + repaint ; le re-pull au MÊME rev re-run et sert des VALEURS
  src.bundles.set('eth', mkBundle(200, 0xbee, 3000));
  src.settle();
  assert.ok(repaints >= 1, 'le règlement repaint (le chart re-pull)');
  assert.ok(svc.stats().assetSettles >= 1);
  const out3 = def.compute(cols, def.defaults);
  const want = oracleCol(SRC, cols, { eth: asofAlignBars(src.bundles.get('eth'), chartTime(cols), 60, 60) });
  f32eq(out3[nm], want, 'post-règlement MÊME rev : valeurs (clé-gen neuve + jeton Q1 composite ⇒ re-upload)');
  assert.ok([...out3[nm]].some((v) => Number.isFinite(v)), 'valeurs finies servies');
  // 2e règlement avec un bundle DIFFÉRENT au même (cols, rev) : sans le jeton composite, le
  // bitCopy-skip Q1 servirait les colonnes d'actif PRÉCÉDENTES restées dans la mémoire wasm.
  src.bundles.set('eth', mkBundle(200, 0xdead, 9000));
  src.settle();
  const out4 = def.compute(cols, def.defaults);
  const want4 = oracleCol(SRC, cols, { eth: asofAlignBars(src.bundles.get('eth'), chartTime(cols), 60, 60) });
  f32eq(out4[nm], want4, 'les NOUVELLES colonnes d\'actif sont uploadées (jeton composite — jamais périmées)');
  svc.dispose();
});

test('AS-3 — grille ÉTRANGÈRE 2× plus grossière : le threading des stepSec suit le contrat close-gaté (≡ oracle)', async () => {
  const src = mkSource(60);
  src.bundles.set('eth', mkBundle(90, 0xa11, 1500, 120)); // step étranger 120 s sur chart 60 s
  const svc = createFluxService({ transport: directTransport(), idb: null, assetSource: src });
  const registry = {};
  const r = svc.register(registry, SRC, { id: 'as3' });
  assert.ok(r.ok);
  const def = registry[r.types[0]];
  await svc.whenIdle();
  const cols = mkCols(160, 3); cols.rev = 1;
  const out = def.compute(cols, def.defaults);
  const want = oracleCol(SRC, cols, { eth: asofAlignBars(src.bundles.get('eth'), chartTime(cols), 120, 60) });
  f32eq(out[def.series[0].name], want, 'grille 2× : mêmes octets que l\'oracle (close-gate §8.5(b) threadé)');
  svc.dispose();
});

test('AS-4 — SET co-actif : l\'UNION sert TOUS les membres quel que soit l\'ordre des pulls ; le règlement invalide le run PARTAGÉ au même tick', async () => {
  const src = mkSource(60);
  src.bundles.set('eth', mkBundle(320, 0x777, 2500));
  const svc = createFluxService({ transport: directTransport(), idb: null, assetSource: src });
  const A = 'plot sma(close, 5)';           // membre SANS actifs
  const B = SRC;                            // membre À actifs
  const h = svc.acquireSet([{ source: A }, { source: B }]);
  assert.equal(await h.whenReady(), true);
  const cols = mkCols(300, 0xc0); // les colonnes f64 du data set (patron M2b-2 : data à la main)
  const time = chartTime(cols);
  const data = { time, open: cols.open, high: cols.high, low: cols.low, close: Float64Array.from(cols.close), volume: cols.volume };
  const dagA = sourceToDag(A).dag, dagB = sourceToDag(B).dag;
  const tick = { rev: 7, cols: { rev: 7 } }; // fidèle prod : tick.cols EST le HostCols porteur de .rev (le memo aligneur s'y accroche)
  // pull du membre SANS actifs D'ABORD : le run partagé du tick DOIT déjà porter l'union
  const dsA = h.runnerFor(0)(dagA, { ...data, close: Float64Array.from(cols.close) }, new Map(), 'k', tick);
  assert.ok(dsA, 'membre A servi');
  const dsB = h.runnerFor(1)(dagB, { ...data, close: Float64Array.from(cols.close) }, new Map(), 'k', tick);
  assert.ok(dsB, 'membre B servi (du MÊME tick — le memo du run partagé)');
  const wantB = oracleCol(B, cols, { eth: asofAlignBars(src.bundles.get('eth'), time, 60, 60) });
  f32eq(dsB[0].columns[0], wantB, 'B a ses VALEURS bien que A ait pullé le premier (union au run partagé — classe S4)');
  assert.ok([...dsB[0].columns[0]].some((v) => Number.isFinite(v)), 'non-vacant');
  assert.equal(svc.stats().assetAligns, 1, 'UN alignement pour les 2 pulls du tick (le memo byKey de l\'aligneur sert le 2e — enrichAssets court à CHAQUE pull de membre)');
  // RÈGLEMENT à (cols, rev) INCHANGÉS : le memo du run partagé est invalidé (gen-check) —
  // sans lui, ce re-pull servirait le run PRÉ-règlement (données figées).
  src.bundles.set('eth', mkBundle(320, 0x999, 7777));
  src.settle();
  const dsB2 = h.runnerFor(1)(dagB, { ...data, close: Float64Array.from(cols.close) }, new Map(), 'k', tick);
  assert.ok(dsB2);
  const wantB2 = oracleCol(B, cols, { eth: asofAlignBars(src.bundles.get('eth'), time, 60, 60) });
  f32eq(dsB2[0].columns[0], wantB2, 'après règlement au MÊME tick : le run partagé est FRAIS (gen-check + jeton composite)');
  svc.dispose();
});

/** T7-SAB : mock Worker FONCTIONNEL (patron mkHive de service.test réduit) — postMessage
 * exécute le VRAI runTask, livraison en macrotâche (le lot résout sous whenIdle). */
function mkFleetCtor() {
  return class MockWorker {
    constructor() { this.onmessage = null; this.onerror = null; this.dead = false; }
    postMessage(msg) { if (this.dead) return; setTimeout(() => { if (!this.dead && this.onmessage) this.onmessage({ data: runTask(msg).msg }); }, 0); }
    terminate() { this.dead = true; }
  };
}

test('AS-5 — FLOTTE (T7-SAB, D7 LEVÉ) : un set à ACTIFS spawn, le lot embarque les colonnes alignées (SAB), le memo sert ≡ oracle ; règlement ⇒ memo agen-invalidé (jamais périmé)', async () => {
  const src = mkSource(60);
  src.bundles.set('eth', mkBundle(300, 0x123, 1200));
  let repaints = 0;
  const svc = createFluxService({
    transport: directTransport(), idb: null, assetSource: src, repaint: () => { repaints++; },
    fleet: { enabled: true, workers: 2, thresholdCu: 0, batchTimeoutMs: 10_000, WorkerCtor: mkFleetCtor() },
  });
  const A = 'plot sma(close, 5)'; // membre SANS actifs — le set est MIXTE (l'union ne sert que B)
  const h = svc.acquireSet([{ source: A }, { source: SRC }]);
  assert.equal(await h.whenReady(), true);
  await svc.whenIdle(); // compiles mono + partitionnée réglées
  const cols = mkCols(280, 0x31); cols.rev = 3;
  const time = chartTime(cols);
  const mkData = () => ({ time, open: cols.open, high: cols.high, low: cols.low, close: Float64Array.from(cols.close), volume: cols.volume });
  const tick = { rev: 3, cols }; // fidèle prod : tick.cols EST le HostCols porteur de .rev
  const dagA = sourceToDag(A).dag, dagB = sourceToDag(SRC).dag;
  // pull 1 : le LOT part (kick) et le mergé-mono sert ce tick (1≡N pendant le vol)
  const ds1 = h.runnerFor(1)(dagB, mkData(), new Map(), 'k', tick);
  assert.ok(ds1, 'mergé-mono sert pendant le vol');
  await svc.whenIdle(); // le lot résout : memo posé + drops + repaint
  assert.ok(svc.stats().fleetRuns >= 1, 'le lot FLOTTE a tourné pour un set à ACTIFS (D7 levé)');
  assert.ok(repaints >= 1, 'push+repaint au lot résolu');
  // pull 2 (même tick) : le MEMO flotte sert les DEUX tranches — octets ≡ oracle (actifs au SAB)
  const servesAt = svc.stats().fleetServes;
  const ds2 = h.runnerFor(1)(dagB, mkData(), new Map(), 'k', tick);
  assert.equal(svc.stats().fleetServes, servesAt + 1, 'tranche B servie par le memo FLOTTE');
  const want = oracleCol(SRC, cols, { eth: asofAlignBars(src.bundles.get('eth'), time, 60, 60) });
  f32eq(ds2[0].columns[0], want, 'octets flotte ≡ oracle (colonnes d\'actifs via SAB)');
  assert.ok([...ds2[0].columns[0]].some((v) => Number.isFinite(v)), 'valeurs FINIES (pas du na≡na)');
  const dsA = h.runnerFor(0)(dagA, mkData(), new Map(), 'k', tick);
  f32eq(dsA[0].columns[0], oracleCol(A, cols), 'tranche A (membre sans actifs) ≡ son oracle — le set mixte démuxe juste');
  // RÈGLEMENT : agen bump ⇒ le memo flotte est INVALIDÉ (clé agen, miroir lastRun) — le pull
  // suivant sert le mono FRAIS (jamais le memo périmé) et re-kicke ; au lot résolu, le memo
  // sert les octets POST-règlement.
  src.bundles.set('eth', mkBundle(300, 0x999, 7777));
  src.settle();
  const servesAt2 = svc.stats().fleetServes;
  const ds3 = h.runnerFor(1)(dagB, mkData(), new Map(), 'k', tick);
  assert.equal(svc.stats().fleetServes, servesAt2, 'post-règlement : le memo périmé ne sert PAS (clé agen)');
  const want2 = oracleCol(SRC, cols, { eth: asofAlignBars(src.bundles.get('eth'), time, 60, 60) });
  f32eq(ds3[0].columns[0], want2, 'post-règlement immédiat : mono frais (gen-check runShared)');
  await svc.whenIdle(); // le lot FRAIS résout
  const ds4 = h.runnerFor(1)(dagB, mkData(), new Map(), 'k', tick);
  f32eq(ds4[0].columns[0], want2, 'le memo flotte FRAIS sert les octets post-règlement');
  svc.dispose();
});

test('AS-5b — T7-SAB : règlement PENDANT le vol ⇒ lot périmé NON poussé (zéro drop/repaint), le memo agen ne sert jamais ; convergence au lot suivant', async () => {
  const src = mkSource(60);
  src.bundles.set('eth', mkBundle(300, 0x456, 1500));
  let repaints = 0;
  // Worker HOLD : livraison contrôlée à la main — l'interleave settle/résolution est déterministe
  const held = [];
  class HoldWorker {
    constructor() { this.onmessage = null; this.onerror = null; this.dead = false; }
    postMessage(msg) { if (!this.dead) held.push(() => { if (!this.dead && this.onmessage) this.onmessage({ data: runTask(msg).msg }); }); }
    terminate() { this.dead = true; }
  }
  const release = () => { for (const f of held.splice(0)) f(); };
  const svc = createFluxService({
    transport: directTransport(), idb: null, assetSource: src, repaint: () => { repaints++; },
    fleet: { enabled: true, workers: 2, thresholdCu: 0, batchTimeoutMs: 10_000, WorkerCtor: HoldWorker },
  });
  const h = svc.acquireSet([{ source: 'plot sma(close, 5)' }, { source: SRC }]);
  assert.equal(await h.whenReady(), true);
  await svc.whenIdle();
  const cols = mkCols(260, 0x77); cols.rev = 9;
  const time = chartTime(cols);
  const mkData = () => ({ time, open: cols.open, high: cols.high, low: cols.low, close: Float64Array.from(cols.close), volume: cols.volume });
  const tick = { rev: 9, cols };
  const dagB = sourceToDag(SRC).dag;
  h.runnerFor(1)(dagB, mkData(), new Map(), 'k', tick); // kick : le lot 1 est EN VOL (held)
  assert.equal(svc.stats().fleetRuns, 0, 'lot 1 en vol (pas résolu)');
  // DOUBLE règlement pendant le vol (fold r1-B3) : la donnée du lot 1 est périmée de DEUX
  // générations — staleAgen est une inégalité (agenAtKick ≠ assetsGen), pas un ±1
  src.bundles.set('eth', mkBundle(300, 0x777, 4200));
  src.settle();
  src.bundles.set('eth', mkBundle(300, 0xabc, 9500));
  src.settle();
  const rpAtSettle = repaints;
  release(); await svc.whenIdle(); // lot 1 résout — STALE (agenAtKick ≠ assetsGen)
  assert.equal(svc.stats().fleetRuns, 1, 'lot 1 recomposé');
  assert.equal(repaints, rpAtSettle, 'lot PÉRIMÉ : aucun push (ni drops ni repaint) — le mono en cache est le service juste');
  // pull 2 : le memo périmé ne sert JAMAIS (clé agen) — mono frais + re-kick à gen fraîche
  assert.equal(svc.stats().fleetServes, 0);
  const ds2 = h.runnerFor(1)(dagB, mkData(), new Map(), 'k', tick);
  assert.equal(svc.stats().fleetServes, 0, 'memo périmé jamais servi');
  const want2 = oracleCol(SRC, cols, { eth: asofAlignBars(src.bundles.get('eth'), time, 60, 60) });
  f32eq(ds2[0].columns[0], want2, 'mono frais post-règlement');
  release(); await svc.whenIdle(); // lot 2 (gen fraîche) résout → push
  assert.equal(repaints, rpAtSettle + 1, 'le lot FRAIS pousse (drops + repaint)');
  const ds3 = h.runnerFor(1)(dagB, mkData(), new Map(), 'k', tick);
  assert.ok(svc.stats().fleetServes >= 1, 'memo flotte frais sert');
  f32eq(ds3[0].columns[0], want2, 'octets flotte post-règlement ≡ oracle');
  svc.dispose();
});

test('AS-5d — T7-SAB (fold r1-B1/B2) : 2 actifs DISTINCTS via la flotte, demux par membre ≡ oracle ; le membre SANS actifs kicke et l\'union sert quand même', async () => {
  const src = mkSource(60);
  src.bundles.set('aaa', mkBundle(300, 0x111, 2000));
  src.bundles.set('zzz', mkBundle(300, 0x222, 40000));
  const svc = createFluxService({
    transport: directTransport(), idb: null, assetSource: src, repaint: () => {},
    fleet: { enabled: true, workers: 2, thresholdCu: 0, batchTimeoutMs: 10_000, WorkerCtor: mkFleetCtor() },
  });
  const M0 = 'plot sma(close, 5)';                 // le membre SANS actifs — LE déclencheur (B2)
  const MA = 'plot series("aaa").close / close';
  const MZ = 'plot series("zzz").close / close';
  const h = svc.acquireSet([{ source: M0 }, { source: MA }, { source: MZ }]);
  assert.equal(await h.whenReady(), true);
  await svc.whenIdle();
  const cols = mkCols(280, 0x41); cols.rev = 5;
  const time = chartTime(cols);
  const mkData = () => ({ time, open: cols.open, high: cols.high, low: cols.low, close: Float64Array.from(cols.close), volume: cols.volume });
  const tick = { rev: 5, cols };
  // pull 1 = le membre SANS actifs : l'enrich-au-kick remplit l'UNION quel que soit le déclencheur
  h.runnerFor(0)(sourceToDag(M0).dag, mkData(), new Map(), 'k', tick);
  await svc.whenIdle();
  assert.ok(svc.stats().fleetRuns >= 1, 'le lot a tourné (kické par le membre sans actifs)');
  const ds0 = h.runnerFor(0)(sourceToDag(M0).dag, mkData(), new Map(), 'k', tick);
  const dsA = h.runnerFor(1)(sourceToDag(MA).dag, mkData(), new Map(), 'k', tick);
  const dsZ = h.runnerFor(2)(sourceToDag(MZ).dag, mkData(), new Map(), 'k', tick);
  assert.ok(svc.stats().fleetServes >= 1, 'servi par le memo flotte');
  f32eq(ds0[0].columns[0], oracleCol(M0, cols), 'tranche sans actifs ≡ oracle');
  const wantA = oracleCol(MA, cols, { aaa: asofAlignBars(src.bundles.get('aaa'), time, 60, 60) });
  const wantZ = oracleCol(MZ, cols, { zzz: asofAlignBars(src.bundles.get('zzz'), time, 60, 60) });
  f32eq(dsA[0].columns[0], wantA, 'demux aaa ≡ oracle (2 clés distinctes au SAB)');
  f32eq(dsZ[0].columns[0], wantZ, 'demux zzz ≡ oracle');
  assert.ok([...dsA[0].columns[0]].some((v) => Number.isFinite(v)) && [...dsZ[0].columns[0]].some((v) => Number.isFinite(v)), 'les 2 voies portent des valeurs FINIES');
  svc.dispose();
});

test('AS-5e — T7-SAB (fold r1-B3) : dispose PENDANT le vol d\'un lot à actifs — reject contenu (fallback compté), zéro throw, livraison posthume inerte', async () => {
  const src = mkSource(60);
  src.bundles.set('eth', mkBundle(200, 0x66, 3000));
  const held = [];
  class HoldWorker {
    constructor() { this.onmessage = null; this.onerror = null; this.dead = false; }
    postMessage(msg) { if (!this.dead) held.push(() => { if (!this.dead && this.onmessage) this.onmessage({ data: runTask(msg).msg }); }); }
    terminate() { this.dead = true; }
  }
  const svc = createFluxService({
    transport: directTransport(), idb: null, assetSource: src,
    fleet: { enabled: true, workers: 2, thresholdCu: 0, batchTimeoutMs: 10_000, WorkerCtor: HoldWorker },
  });
  const h = svc.acquireSet([{ source: 'plot sma(close, 5)' }, { source: SRC }]);
  assert.equal(await h.whenReady(), true);
  await svc.whenIdle();
  const cols = mkCols(200, 0x51); cols.rev = 1;
  const data = { time: chartTime(cols), open: cols.open, high: cols.high, low: cols.low, close: Float64Array.from(cols.close), volume: cols.volume };
  h.runnerFor(1)(sourceToDag(SRC).dag, data, new Map(), 'k', { rev: 1, cols });
  svc.dispose(); // en vol : le reject part SYNCHRONEMENT, attrapé par le catch du run flotte
  for (const f of held.splice(0)) f(); // livraison POSTHUME : workers terminés ⇒ inerte
  await svc.whenIdle();
  assert.ok(svc.stats().fleetFallbacks >= 1, 'le lot disposé compte en fallback (bruyant en stats, silencieux pour l\'utilisateur)');
  assert.equal(svc.stats().fleetServes, 0, 'rien servi d\'un lot disposé');
});

test('AS-5f — T7-SAB (fold r1-B4) : INVARIANT load-bearing — union(assetKeys des tâches partitionnées) == assetKeys du module MERGÉ (7 sets tordus)', async () => {
  const req = (set, partition) => handleCompile({ reqId: 1, source: '', inputs: [], capacity: 512, partition, set: set.map((s) => ({ source: s, inputs: [] })) });
  const SETS = [
    ['plot series("eth").close / close', 'plot ema(close, 9)'],                                       // mixte
    ['plot series("eth").close / close', 'plot series("btc").close / close'],                         // distinctes
    ['plot series("eth").close / close', 'plot series("eth").high / close'],                          // clé PARTAGÉE
    ['plot sma(close, 5)', 'plot ema(close, 9)'],                                                     // sans actifs
    ['plot series("eth").close / close', 'plot series("btc").close / close', 'plot series("aaa").low'], // 3 clés
    ['plot series("zzz").close / close', 'plot series("aaa").close / close'],                         // noms anti-triés
    ['plot series("eth").close / close + series("btc").close / close', 'plot ema(series("eth").close, 12)'], // multi-ref + récursif
  ];
  for (const set of SETS) {
    const merged = await req(set, false);
    const part = await req(set, true);
    assert.ok(merged.ok, `merged : ${merged.ok ? '' : merged.error}`);
    assert.ok(part.ok, `partition : ${part.ok ? '' : part.error}`);
    const mergedKeys = [...(merged.meta.assetKeys ?? [])].sort();
    const au = new Set();
    for (const t of part.tasks) if (Array.isArray(t.meta.assetKeys)) for (const k of t.meta.assetKeys) if (typeof k === 'string') au.add(k);
    assert.deepEqual([...au].sort(), mergedKeys, `union == merged pour ${set.join(' | ').slice(0, 50)}`);
  }
});

test('AS-5c — T7-SAB : SANS source d\'actifs (headless), la flotte tourne QUAND MÊME — na ≡ na des deux côtés (aucune garde hook requise)', async () => {
  const svc = createFluxService({
    transport: directTransport(), idb: null, // PAS d'assetSource
    fleet: { enabled: true, workers: 2, thresholdCu: 0, batchTimeoutMs: 10_000, WorkerCtor: mkFleetCtor() },
  });
  const A = 'plot ema(close, 9)';
  const h = svc.acquireSet([{ source: A }, { source: SRC }]);
  assert.equal(await h.whenReady(), true);
  await svc.whenIdle();
  const cols = mkCols(240, 0x99); cols.rev = 2;
  const time = chartTime(cols);
  const mkData = () => ({ time, open: cols.open, high: cols.high, low: cols.low, close: Float64Array.from(cols.close), volume: cols.volume });
  const tick = { rev: 2, cols };
  const dagB = sourceToDag(SRC).dag;
  h.runnerFor(1)(dagB, mkData(), new Map(), 'k', tick); // kick + mono
  await svc.whenIdle();
  assert.ok(svc.stats().fleetRuns >= 1, 'le lot tourne headless (enrich no-op des DEUX côtés)');
  const ds = h.runnerFor(1)(dagB, mkData(), new Map(), 'k', tick);
  assert.ok(svc.stats().fleetServes >= 1, 'memo flotte sert');
  f32eq(ds[0].columns[0], oracleCol(SRC, cols), 'na ≡ na (l\'oracle sans assets est tout-na — le miroir exact)');
  assert.ok([...ds[0].columns[0]].every((v) => Number.isNaN(v)), 'la tranche à actifs est bien na partout');
  const dsA = h.runnerFor(0)(sourceToDag(A).dag, mkData(), new Map(), 'k', tick);
  f32eq(dsA[0].columns[0], oracleCol(A, cols), 'le membre SANS actifs a ses valeurs (finies) via la flotte');
  assert.ok([...dsA[0].columns[0]].some((v) => Number.isFinite(v)));
  svc.dispose();
});

test('AS-6 — LIVE (T7.h/i #2 LÈVE D8) : un def à actifs ATTACHE son live REC (staging as-of) ; SANS source le skip reste (compté)', async () => {
  const src = mkSource(60);
  src.bundles.set('eth', mkBundle(100, 0x5, 800));
  const svc = createFluxService({ transport: directTransport(), idb: null, assetSource: src });
  const registry = {};
  const r = svc.register(registry, SRC + '\nplot ema(close, 9)', { id: 'as6' });
  assert.ok(r.ok);
  await svc.whenIdle();
  for (const t of r.types) assert.ok(registry[t].live, `${t} : le live REC est ATTACHÉ (T7.h/i — bar.assets stagé per-barre depuis l'alignement memoïsé)`);
  assert.equal(svc.stats().assetLiveSkips, 0, 'zéro skip quand la source existe');
  // SANS source d'actifs (headless) : le skip D8 est INCHANGÉ — dégradation comptée
  const svcNo = createFluxService({ transport: directTransport(), idb: null });
  const regNo = {};
  const rNo = svcNo.register(regNo, SRC, { id: 'as6n' });
  assert.ok(rNo.ok);
  await svcNo.whenIdle();
  assert.equal(regNo[rNo.types[0]].live, undefined, 'sans hook : pas de live (skip)');
  assert.ok(svcNo.stats().assetLiveSkips >= 1, 'compteur du skip (sans source)');
  svcNo.dispose();
  const r2 = svc.register(registry, 'plot ema(close, 9)', { id: 'as6m' });
  assert.ok(r2.ok);
  assert.ok(registry[r2.types[0]].live, 'un def mono attache son live (le skip ne déborde pas)');
  svc.dispose();
});

test('AS-7 — clé DSL __proto__ : record null-prototype — valeurs servies, ZÉRO pollution', async () => {
  const src = mkSource(60);
  src.bundles.set('__proto__', mkBundle(120, 0xabc, 42));
  const svc = createFluxService({ transport: directTransport(), idb: null, assetSource: src });
  const registry = {};
  const r = svc.register(registry, 'plot series("__proto__").close', { id: 'as7' });
  assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.diagnostics));
  const def = registry[r.types[0]];
  await svc.whenIdle();
  const cols = mkCols(100, 11); cols.rev = 1;
  const out = def.compute(cols, def.defaults);
  assert.ok([...out[def.series[0].name]].some((v) => Number.isFinite(v)), 'la clé hostile est une OWN-key du record null-proto — valeurs servies');
  assert.equal(({}).polluted, undefined, 'Object.prototype non pollué');
  assert.equal(Object.prototype.time, undefined, 'aucun champ de bundle ne fuit au prototype');
  svc.dispose();
});

test('AS-8 — TOTALITÉ aux frontières : time-na, source absente, source jetante, bundle malformé, stepSec 0 — na propre, JAMAIS un throw', async () => {
  // (a) cols sans timeAt : temps chart na ⇒ pas d'as-of décidable ⇒ na partout (contrat asofAlign)
  {
    const src = mkSource(60);
    src.bundles.set('eth', mkBundle(80, 0x1, 100));
    const svc = createFluxService({ transport: directTransport(), idb: null, assetSource: src });
    const registry = {};
    const r = svc.register(registry, SRC, { id: 'as8a' });
    assert.ok(r.ok);
    const def = registry[r.types[0]];
    await svc.whenIdle();
    const cols = mkCols(60, 2); cols.timeAt = null; cols.rev = 1;
    const out = def.compute(cols, def.defaults);
    assert.ok([...out[def.series[0].name]].every((v) => Number.isNaN(v)), 'time na ⇒ na partout, zéro throw');
    svc.dispose();
  }
  // (b) service SANS assetSource : na stable + cache-hit (rien n'arrivera jamais — pas de re-run par frame)
  {
    const svc = createFluxService({ transport: directTransport(), idb: null });
    const registry = {};
    const r = svc.register(registry, SRC, { id: 'as8b' });
    assert.ok(r.ok);
    const def = registry[r.types[0]];
    await svc.whenIdle();
    const cols = mkCols(60, 3); cols.rev = 1;
    const o1 = def.compute(cols, def.defaults);
    assert.ok([...o1[def.series[0].name]].every((v) => Number.isNaN(v)));
    const serves = svc.stats().runnerServes;
    const o2 = def.compute(cols, def.defaults);
    assert.equal(svc.stats().runnerServes, serves, 'cache stable sans source (zéro run neuf au re-pull même rev)');
    f32eq(o2[def.series[0].name], o1[def.series[0].name], 'na identiques');
    svc.dispose();
  }
  // (c) frontières HOSTILES « données indisponibles » : seriesOf jette / bundle malformé /
  // stepSec 0 / chartStepSec jette ⇒ na propre + miss compté, JAMAIS un throw
  for (const hostile of [
    { seriesOf: () => { throw new Error('boom'); }, chartStepSec: () => 60, onSettle: () => () => {} },
    { seriesOf: () => ({ time: [1, 2, 3], open: 1, high: 1, low: 1, close: 1, volume: 1, stepSec: 60 }), chartStepSec: () => 60, onSettle: () => () => {} },
    { seriesOf: () => mkBundle(50, 0x9, 10, 0), chartStepSec: () => 60, onSettle: () => () => {} }, // stepSec 0
    { seriesOf: () => mkBundle(50, 0x9, 10), chartStepSec: () => { throw new Error('boom'); }, onSettle: () => () => {} },
  ]) {
    const svc = createFluxService({ transport: directTransport(), idb: null, assetSource: hostile });
    const registry = {};
    const r = svc.register(registry, SRC, { id: 'as8c' });
    assert.ok(r.ok);
    const def = registry[r.types[0]];
    const cols = mkCols(40, 4); cols.rev = 1;
    let out;
    assert.doesNotThrow(() => { out = def.compute(cols, def.defaults); }, 'frontière hôte hostile = na, jamais un throw');
    assert.ok([...out[def.series[0].name]].every((v) => Number.isNaN(v)));
    assert.ok(svc.stats().assetMisses >= 1, 'miss compté');
    svc.dispose();
  }
  // (d) bus onSettle DÉFAILLANT (jette à l'abonnement) : la SOURCE reste saine — les VALEURS
  // sont servies (dégradation = génération figée, pas d'invalidation), jamais un throw.
  {
    const busless = { seriesOf: () => mkBundle(50, 0x9, 10), chartStepSec: () => 60, onSettle: () => { throw new Error('boom'); } };
    const svc = createFluxService({ transport: directTransport(), idb: null, assetSource: busless });
    const registry = {};
    const r = svc.register(registry, SRC, { id: 'as8d' });
    assert.ok(r.ok);
    const def = registry[r.types[0]];
    const cols = mkCols(40, 4); cols.rev = 1;
    let out;
    assert.doesNotThrow(() => { out = def.compute(cols, def.defaults); }, 'bus défaillant ≠ données absentes');
    assert.ok([...out[def.series[0].name]].some((v) => Number.isFinite(v)), 'les valeurs SONT servies (seule l\'invalidation au règlement est perdue)');
    svc.dispose();
  }
});

test('AS-11 — SET à DEUX actifs DISTINCTS : l\'union sert chaque membre avec SA clé, dans les deux ordres de pull (renfort A-r2)', async () => {
  const src = mkSource(60);
  src.bundles.set('eth', mkBundle(280, 0x111, 2000));
  src.bundles.set('btc', mkBundle(280, 0x222, 40000));
  const svc = createFluxService({ transport: directTransport(), idb: null, assetSource: src });
  const B = 'plot series("eth").close / close';
  const C = 'plot series("btc").close / close';
  const dagB = sourceToDag(B).dag, dagC = sourceToDag(C).dag;
  const wantOf = (srcTxt, cols, key) => oracleCol(srcTxt, cols, { [key]: asofAlignBars(src.bundles.get(key), chartTime(cols), 60, 60) });
  for (const order of [[0, 1], [1, 0]]) {
    const h = svc.acquireSet([{ source: B }, { source: C }]);
    assert.equal(await h.whenReady(), true);
    const cols = mkCols(260, 0xd0 + order[0]);
    const time = chartTime(cols);
    const data = () => ({ time, open: cols.open, high: cols.high, low: cols.low, close: Float64Array.from(cols.close), volume: cols.volume });
    const tick = { rev: 11, cols: { rev: 11 } };
    const runs = [
      () => h.runnerFor(0)(dagB, data(), new Map(), 'k', tick),
      () => h.runnerFor(1)(dagC, data(), new Map(), 'k', tick),
    ];
    const first = runs[order[0]](), second = runs[order[1]]();
    assert.ok(first && second, `ordre ${order} : les 2 membres servis`);
    const dsB = order[0] === 0 ? first : second;
    const dsC = order[0] === 0 ? second : first;
    f32eq(dsB[0].columns[0], wantOf(B, cols, 'eth'), `ordre ${order} : B (eth)`);
    f32eq(dsC[0].columns[0], wantOf(C, cols, 'btc'), `ordre ${order} : C (btc)`);
    assert.ok([...dsB[0].columns[0]].some(Number.isFinite) && [...dsC[0].columns[0]].some(Number.isFinite), 'non-vacant des deux côtés');
  }
  svc.dispose();
});

test('AS-10 — ÉVICTION par génération (purge streak r1-A) : les entrées des gens PASSÉES partent au remplacement d\'entry — jamais de croissance à (cols, rev) fixes', () => {
  // Le repro du finding A-r1 PROMU en pin : la forme initiale (gen dans la CLÉ) laissait les
  // générations passées résidentes — le régime streaming (un settle par barre étrangère, rev
  // inchangé) accumulait un DisplaySink[] mort par règlement. La forme scellée (gen dans
  // l'ENTRY, remplacement — miroir alignCache) évince en O(1). OBSERVABLE : alignFor n'est
  // appelé qu'au MISS du runCache (le hit early-return avant l'alignement) ⇒ compter les
  // appels compte les miss. Revisiter une VIEILLE gen DOIT être un miss (l'entrée n'existe
  // plus) — un hit prouverait la résidence (le leak).
  let g = 1;
  let alignCalls = 0;
  const n = 40;
  const bundle = mkBundle(n, 0x77, 500);
  const registry = {};
  const hook = {
    gen: () => g,
    alignFor: (cols, time, keys) => {
      alignCalls++;
      const out = Object.create(null);
      for (const k of keys) out[k] = asofAlignBars(bundle, time, 60, 60);
      return out;
    },
  };
  const r = registerFluxIndicator(registry, SRC, { id: 'as10', assetsHook: hook });
  assert.ok(r.ok);
  const def = registry[r.types[0]];
  const cols = mkCols(n, 5); cols.rev = 1; // (cols, rev) FIXES pour toute la scène
  for (let gen = 1; gen <= 5; gen++) {
    g = gen;
    def.compute(cols, def.defaults); // miss (gen neuve → entry remplacée)
    def.compute(cols, def.defaults); // hit intra-gen
  }
  assert.equal(alignCalls, 5, 'un MISS par génération, le 2e pull de chaque gen est un HIT (cache par frame intact)');
  g = 1; // revisite d'une génération PASSÉE
  def.compute(cols, def.defaults);
  assert.equal(alignCalls, 6, 'la vieille gen a été ÉVINCÉE (miss) — sa résidence serait le leak du finding A-r1');
});

test('AS-9 — tf-switch : la source remplace la série (step 60→240) + settle ⇒ le re-pull re-cale sur le NOUVEAU pas', async () => {
  const src = mkSource(60);
  src.bundles.set('eth', mkBundle(200, 0x42, 2000, 60));
  const svc = createFluxService({ transport: directTransport(), idb: null, assetSource: src });
  const registry = {};
  const r = svc.register(registry, SRC, { id: 'as9' });
  assert.ok(r.ok);
  const def = registry[r.types[0]];
  await svc.whenIdle();
  const cols = mkCols(150, 6); cols.rev = 1;
  const nm = def.series[0].name;
  def.compute(cols, def.defaults); // amorce (bundle 60 s)
  src.bundles.set('eth', mkBundle(50, 0x43, 2000, 240)); // « tf-switch » de la série étrangère
  src.settle();
  const out = def.compute(cols, def.defaults);
  const want = oracleCol(SRC, cols, { eth: asofAlignBars(src.bundles.get('eth'), chartTime(cols), 240, 60) });
  f32eq(out[nm], want, 'le NOUVEAU stepSec est threadé (as-of re-calé)');
  svc.dispose();
});

// ── O1.c : windowAssetSource — le câblage PROD (data-layer AssetSeries × bridge chart) ────
// Testé au SEAM réel : setAssetSeries (le registre T2 mutable) + un bridge chart duck
// (liveSeries {tf, st} + subscribe). Chaque test SAUVE/RESTAURE le singleton.

/** ChartSeries duck (la forme data-layer) depuis un bundle de test. */
function mkFakeChartSeries(n, seed, base, stepSec) {
  const b = mkBundle(n, seed, base, stepSec);
  return { bars: { o: b.open, h: b.high, l: b.low, c: b.close }, vol: b.volume, timeAt: (i) => b.time[i], st: stepSec, _b: b };
}
function mkFakeChart(tf, st) {
  const subs = new Map();
  return {
    liveSeries: () => ({ tf, st }),
    subscribe: (ev, cb) => { subs.set(ev, cb); return () => subs.delete(ev); },
    fireData: () => subs.get('dataChanged')?.(),
  };
}

test('AS-W1 — windowAssetSource : kick async UNIQUE, règlement notifié, bundle conforme (time matérialisé, colonnes par référence), chartStepSec', async () => {
  const prev = getAssetSeries();
  let ensures = 0;
  const fake = mkFakeChartSeries(120, 0xaa, 3000, 86400);
  setAssetSeries({ ensure: async (a, tf) => { ensures++; assert.equal(a, 'eth'); assert.equal(tf, '1d'); return fake; } });
  try {
    const src = windowAssetSource(() => mkFakeChart('1d', 86400));
    let settles = 0; src.onSettle(() => settles++);
    assert.equal(src.seriesOf('eth'), null, 'premier appel : kick, null (fetch async en vol)');
    assert.equal(src.seriesOf('eth'), null, 'pending : pas de re-kick');
    assert.equal(src.chartStepSec(), 86400);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(settles, 1, 'le règlement notifie');
    const b = src.seriesOf('eth');
    assert.ok(b && typeof b === 'object', 'bundle servi');
    assert.equal(b.stepSec, 86400);
    assert.equal(b.close, fake.bars.c, 'colonnes par RÉFÉRENCE (instantané stable — le data-layer réalloue au reload)');
    assert.equal(b.time[3], fake.timeAt(3), 'time MATÉRIALISÉ depuis timeAt');
    assert.equal(ensures, 1, 'UN seul ensure pour N pulls');
    src.dispose();
  } finally { setAssetSeries(prev); }
});

test('AS-W2 — échec de fetch : \'failed\' STABLE (aucune re-tentative par pull — une typo ne martèle pas le réseau) jusqu\'au dataChanged', async () => {
  const prev = getAssetSeries();
  let ensures = 0;
  setAssetSeries({ ensure: async () => { ensures++; throw new Error('404'); } });
  try {
    const chart = mkFakeChart('1d', 86400);
    const src = windowAssetSource(() => chart);
    let settles = 0; src.onSettle(() => settles++);
    src.seriesOf('nope');
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(settles, 1, 'même un échec notifie (le service fige son na proprement)');
    assert.equal(src.seriesOf('nope'), null);
    assert.equal(src.seriesOf('nope'), null);
    assert.equal(ensures, 1, 'failed STABLE : un seul ensure malgré les re-pulls');
    chart.fireData(); // dataChanged : purge → la clé se re-tente
    src.seriesOf('nope');
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(ensures, 2, 'le dataChanged re-ouvre la tentative');
    src.dispose();
  } finally { setAssetSeries(prev); }
});

test('AS-W3 — dataChanged (tf-switch/live-append) : cache PURGÉ + notification (le service ré-aligne au re-pull)', async () => {
  const prev = getAssetSeries();
  let ensures = 0;
  const fake = mkFakeChartSeries(60, 0x1, 500, 86400);
  setAssetSeries({ ensure: async () => { ensures++; return fake; } });
  try {
    const chart = mkFakeChart('1d', 86400);
    const src = windowAssetSource(() => chart);
    let settles = 0; src.onSettle(() => settles++);
    src.seriesOf('eth');
    await new Promise((r) => setTimeout(r, 0));
    assert.ok(src.seriesOf('eth'), 'chargé');
    chart.fireData();
    assert.equal(settles, 2, 'dataChanged NOTIFIE (règlement + purge)');
    assert.equal(src.seriesOf('eth'), null, 'cache purgé : re-kick');
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(ensures, 2, 're-fetch (LRU session chaud côté data-layer réel)');
    assert.ok(src.seriesOf('eth'), 're-servi');
    src.dispose();
  } finally { setAssetSeries(prev); }
});

test('AS-W4 — TOTALITÉ : bridge partiel (sans liveSeries), data-layer ABSENT, chart absent — null partout, jamais un throw', async () => {
  const prev = getAssetSeries();
  try {
    // data-layer présent mais chart SANS liveSeries ni surface privilégiée : pas de tf ⇒ muet
    setAssetSeries({ ensure: async () => { throw new Error('ne doit jamais être appelé'); } });
    const src1 = windowAssetSource(() => ({}));
    assert.equal(src1.seriesOf('eth'), null);
    assert.ok(Number.isNaN(src1.chartStepSec()));
    src1.dispose();
    // chart valide mais data-layer ABSENT (page sans couche données) : kick → failed, zéro throw
    setAssetSeries(null);
    const src2 = windowAssetSource(() => mkFakeChart('1d', 86400));
    assert.equal(src2.seriesOf('eth'), null);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(src2.seriesOf('eth'), null, 'layer absent = failed stable');
    src2.dispose();
    // chart ABSENT (getter undefined)
    const src3 = windowAssetSource(() => undefined);
    assert.equal(src3.seriesOf('eth'), null);
    src3.dispose();
  } finally { setAssetSeries(prev); }
});

test('AS-W5 — série data-layer MALFORMÉE (bars absents / st 0) : \'failed\' → null (le duck re-valide champ à champ)', async () => {
  const prev = getAssetSeries();
  try {
    for (const bad of [
      { vol: null, timeAt: (i) => i, st: 60 },                                          // bars absent
      { bars: { o: [1], h: [1], l: [1], c: [1] }, timeAt: (i) => i, st: 60 },            // colonnes non-F64
      { ...mkFakeChartSeries(30, 0x2, 10, 60), st: 0 },                                  // st 0 (look-ahead interdit)
    ]) {
      setAssetSeries({ ensure: async () => bad });
      const src = windowAssetSource(() => mkFakeChart('1h', 3600));
      src.seriesOf('eth');
      await new Promise((r) => setTimeout(r, 0));
      assert.equal(src.seriesOf('eth'), null, 'série malformée = failed, jamais un bundle bancal');
      src.dispose();
    }
  } finally { setAssetSeries(prev); }
});

test('AS-W6 — INTÉGRATION service × windowAssetSource : register → na → règlement → repaint → valeurs ≡ oracle (le bout-en-bout prod)', async () => {
  const prev = getAssetSeries();
  const fake = mkFakeChartSeries(200, 0xe7f, 2500, 60);
  setAssetSeries({ ensure: async () => fake });
  try {
    const chart = mkFakeChart('1m', 60);
    const src = windowAssetSource(() => chart);
    let repaints = 0;
    const svc = createFluxService({ transport: directTransport(), idb: null, assetSource: src, repaint: () => repaints++ });
    const registry = {};
    const r = svc.register(registry, SRC, { id: 'asw6' });
    assert.ok(r.ok);
    const def = registry[r.types[0]];
    await svc.whenIdle();
    const cols = mkCols(180, 0x9, 1700000000, 60); cols.rev = 1;
    const nm = def.series[0].name;
    const out1 = def.compute(cols, def.defaults);
    assert.ok([...out1[nm]].every((v) => Number.isNaN(v)), 'avant règlement : na');
    await new Promise((r2) => setTimeout(r2, 0)); // le fetch kické par le pull se règle
    assert.ok(repaints >= 1, 'le règlement repaint (chaîne source→service→hôte)');
    const out2 = def.compute(cols, def.defaults);
    const want = oracleCol(SRC, cols, { eth: asofAlignBars(fake._b, chartTime(cols), 60, 60) });
    f32eq(out2[nm], want, 'après règlement : valeurs ≡ oracle (asofAlignBars sur le bundle du data-layer)');
    assert.ok([...out2[nm]].some((v) => Number.isFinite(v)), 'non-vacant');
    svc.dispose();
    src.dispose();
  } finally { setAssetSeries(prev); }
});

// ── T7.h/i #2 — LIVE-ASOF : le stepper REC des defs à actifs (staging per-barre + isWarm
// au règlement + feedRange per-barre + forming foreign-HTF). Parité = oracleCol (mêmes
// colonnes alignées par CONSTRUCTION : alignFor memoïsé partagé batch⇄live). ──

/** adaptateur EngineBundle depuis les cols hôte (close ÉLARGI f32 des DEUX côtés — parité). */
function liveWorld(n, seedC = 42) {
  const cols0 = mkCols(n, seedC);
  const closeF32 = Float32Array.from(cols0.close);
  const cols = { ...cols0, close: Float64Array.from(closeF32) };
  const bundle = { cols: { open: cols.open, timeAt: cols0.timeAt }, high: cols.high, low: cols.low, closeF32, volume: cols.volume };
  return { cols, bundle };
}
/** drive le stepper sur [0, n) et rend la colonne f32 de la 1re série. */
function driveLive(def, bundle, n) {
  const sp = def.live.make({}, n, n + 8);
  assert.ok(sp, 'stepper prêt (slot wasm gaté)');
  const st = sp.seed0();
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) { def.live.advance(sp, st, bundle, i); out[i] = Math.fround(st[def.live.outputs[0]]); }
  return { sp, st, out };
}

test('AS-L1 — PARITÉ live ≡ batch avec actifs (byte f32, colonnes alignées partagées)', async () => {
  const n = 90;
  const { cols, bundle } = liveWorld(n);
  const src = mkSource(60);
  src.bundles.set('eth', mkBundle(220, 0xe7f, 2000));
  const svc = createFluxService({ transport: directTransport(), idb: null, assetSource: src });
  const registry = {};
  const r = svc.register(registry, SRC, { id: 'asl1' });
  assert.ok(r.ok);
  await svc.whenIdle();
  const def = registry[r.types[0]];
  const { out } = driveLive(def, bundle, n);
  const want = oracleCol(SRC, cols, { eth: asofAlignBars(src.bundles.get('eth'), chartTime(cols), 60, 60) });
  f32eq(out, want, 'live ≡ batch (actifs as-of)');
  svc.dispose();
});

test('AS-L2 — RÈGLEMENT : isWarm invalide les checkpoints (gen), le re-seed FROID sert l\'alignement FRAIS (jamais un état mixte)', async () => {
  const n = 80;
  const { cols, bundle } = liveWorld(n);
  const src = mkSource(60);
  src.bundles.set('eth', mkBundle(200, 0x5, 800));
  const svc = createFluxService({ transport: directTransport(), idb: null, assetSource: src });
  const registry = {};
  const r = svc.register(registry, SRC, { id: 'asl2' });
  assert.ok(r.ok);
  await svc.whenIdle();
  const def = registry[r.types[0]];
  const d1 = driveLive(def, bundle, n);
  assert.equal(d1.sp.isWarm(), true, 'avant règlement : chaud');
  // le RÈGLEMENT remplace le bundle (nouvelle donnée) + bump gen
  src.bundles.set('eth', mkBundle(200, 0xbeef, 1200));
  src.settle();
  assert.equal(d1.sp.isWarm(), false, 'après règlement : FROID (les checkpoints portaient l\'ancien alignement)');
  // le chemin ENGINE réel : le MÊME stepper est re-semé à froid (seed0) — la gen fraîche est
  // adoptée AU seed et le cache d'alignement se rafraîchit (le staging traverse le règlement)
  const st2 = d1.sp.seed0();
  assert.equal(d1.sp.isWarm(), true, 're-semé (MÊME stepper) : chaud sous la gen fraîche');
  const out2 = new Float32Array(n);
  for (let i = 0; i < n; i++) { def.live.advance(d1.sp, st2, bundle, i); out2[i] = Math.fround(st2[def.live.outputs[0]]); }
  const want2 = oracleCol(SRC, cols, { eth: asofAlignBars(src.bundles.get('eth'), chartTime(cols), 60, 60) });
  f32eq(out2, want2, 'post-règlement (même stepper re-semé) ≡ batch FRAIS — jamais un alignement périmé');
  svc.dispose();
});

test('AS-L3 — feedRange SERT les defs à ACTIFS (T7-CHK : colonnes alignées TRANCHÉES à la plage) : chunk MI-historique ≡ batch, règlement re-tranche FRAIS, discontiguïté bail', async () => {
  const n = 96;
  const SRCC = 'plot ema(series("eth").close / close, 12)'; // carry RÉCURSIF : un historique na/faux diverge PARTOUT en aval
  const { cols, bundle } = liveWorld(n);
  const src = mkSource(60);
  src.bundles.set('eth', mkBundle(240, 0x5, 800));
  const svc = createFluxService({ transport: directTransport(), idb: null, assetSource: src });
  const registry = {};
  const r = svc.register(registry, SRCC, { id: 'asl3' });
  assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.diagnostics));
  await svc.whenIdle();
  const def = registry[r.types[0]];
  const sp = def.live.make({}, n, n + 8);
  assert.ok(sp);
  const st = sp.seed0();
  // préfixe PER-BARRE [0, 10) puis chunk MI-HISTORIQUE [10, 60) — i0 > 0 : une tranche
  // DÉCALÉE, pas la tête (le distingueur slice-head) — puis émission per-barre [60, n)
  for (let i = 0; i < 10; i++) def.live.advance(sp, st, bundle, i, false);
  assert.equal(def.live.feedRange(sp, st, bundle, 10, 60), 60, 'la plage est SERVIE (i1) — le bail D8-chunk est levé');
  const out = new Float32Array(n).fill(NaN);
  for (let i = 60; i < n; i++) { def.live.advance(sp, st, bundle, i); out[i] = Math.fround(st[def.live.outputs[0]]); }
  const want = oracleCol(SRCC, cols, { eth: asofAlignBars(src.bundles.get('eth'), chartTime(cols), 60, 60) });
  for (let i = 60; i < n; i++) {
    assert.ok(Object.is(out[i], want[i]) || (Number.isNaN(out[i]) && Number.isNaN(want[i])), `barre ${i} : per-barre+chunk+émission ${out[i]} ≡ batch ${want[i]} (le carry traverse la plage)`);
  }
  assert.ok([...out.slice(60)].some((v) => Number.isFinite(v)), 'queue FINIE (pas un na≡na vide de sens)');
  // discontiguïté : un feedRange qui ne part pas de bars() refuse NET — le par-barre relaie
  assert.equal(def.live.feedRange(sp, st, bundle, 50, 70), 50, 'discontiguïté ⇒ bail i0 (garde intacte)');
  // fold rev-r1 LOW-1 : plage AU-DELÀ du bundle ⇒ bail UNIFORME (sans la ceinture, l'upload
  // d'actifs JETTERAIT — subarray clampé length 0 ≠ n — quand le sans-actifs NaN-irait)
  assert.equal(def.live.feedRange(sp, st, bundle, n, n + 9), n, 'plage hors-bundle ⇒ bail i0 (ceinture LOW-1, jamais un throw)');
  // RÈGLEMENT : la plage se re-tranche sur l'alignement FRAIS (fraîcheur ensure PARTAGÉE
  // per-barre/plage — jamais un chunk sur les colonnes périmées)
  src.bundles.set('eth', mkBundle(240, 0xbeef, 1200));
  src.settle();
  const st2 = sp.seed0();
  assert.equal(def.live.feedRange(sp, st2, bundle, 0, 60), 60, 'post-règlement : la plage sert');
  const out2 = new Float32Array(n).fill(NaN);
  for (let i = 60; i < n; i++) { def.live.advance(sp, st2, bundle, i); out2[i] = Math.fround(st2[def.live.outputs[0]]); }
  const want2 = oracleCol(SRCC, cols, { eth: asofAlignBars(src.bundles.get('eth'), chartTime(cols), 60, 60) });
  for (let i = 60; i < n; i++) {
    assert.ok(Object.is(out2[i], want2[i]) || (Number.isNaN(out2[i]) && Number.isNaN(want2[i])), `post-settle barre ${i} : ${out2[i]} ≡ frais ${want2[i]} (jamais l'alignement périmé au chunk)`);
  }
  svc.dispose();
});

test('AS-L3b — T7-CHK (folds rev-r1/r2) : la COUTURE na-CANON→données au chunk à 2 CLÉS RÉELLES — eth démarre TARD (préfixe CANON), sol présent dès t0, chunk à cheval, parité ≡ batch', async () => {
  const n = 96;
  // 2 clés RÉELLES au chunk (fold r2-C1 : le bitCopy 2-présents) dont UNE à couture
  const SRCC = 'plot ema(series("eth").close / close, 12) + series("sol").close / close';
  const { cols, bundle } = liveWorld(n);
  const src = mkSource(60);
  // eth DÉMARRE 40 barres après le chart : les colonnes alignées portent un préfixe
  // CANON_NAN [0, 40) — le chunk [10, 60) est À CHEVAL sur la couture na→données. La
  // convergence « CANON-fill (bitCopy chunk) ≡ NaN-staging (per-barre) » est LE point que
  // le corpus 100 %-fini d'AS-L3 n'exerçait pas (trou relevé r1, probe-parity).
  src.bundles.set('eth', mkBundle(200, 0x5, 800, 60, 1700000000 + 40 * 60));
  src.bundles.set('sol', mkBundle(200, 0x7, 300));
  const svc = createFluxService({ transport: directTransport(), idb: null, assetSource: src });
  const registry = {};
  const r = svc.register(registry, SRCC, { id: 'asl3b' });
  assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.diagnostics));
  await svc.whenIdle();
  const def = registry[r.types[0]];
  const sp = def.live.make({}, n, n + 8);
  assert.ok(sp);
  const st = sp.seed0();
  for (let i = 0; i < 10; i++) def.live.advance(sp, st, bundle, i, false);
  assert.equal(def.live.feedRange(sp, st, bundle, 10, 60), 60, 'chunk à cheval sur la couture : SERVI');
  const out = new Float32Array(n).fill(NaN);
  for (let i = 60; i < n; i++) { def.live.advance(sp, st, bundle, i); out[i] = Math.fround(st[def.live.outputs[0]]); }
  const want = oracleCol(SRCC, cols, { eth: asofAlignBars(src.bundles.get('eth'), chartTime(cols), 60, 60), sol: asofAlignBars(src.bundles.get('sol'), chartTime(cols), 60, 60) });
  for (let i = 60; i < n; i++) {
    assert.ok(Object.is(out[i], want[i]) || (Number.isNaN(out[i]) && Number.isNaN(want[i])), `barre ${i} : couture na-CANON ${out[i]} ≡ batch ${want[i]}`);
  }
  assert.ok([...out.slice(60)].some((v) => Number.isFinite(v)), 'queue FINIE (l\'actif a bien démarré avant l\'émission)');
  svc.dispose();
});

test('AS-L4 — FOREIGN-HTF-LIVE (la bordure #8 se referme) : series(K).close @ live(tf) servi LIVE, parité forming ≡ batch', async () => {
  const n = 96;
  const { cols, bundle } = liveWorld(n);
  const SRCF = 'plot series("eth").close @ live(tf("5m"))';
  const src = mkSource(60);
  src.bundles.set('eth', mkBundle(240, 0x77, 3000));
  const svc = createFluxService({ transport: directTransport(), idb: null, assetSource: src });
  const registry = {};
  const r = svc.register(registry, SRCF, { id: 'asl4' });
  assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.diagnostics));
  assert.equal(r.hasLive, true, 'badge porté (programme live)');
  await svc.whenIdle();
  const def = registry[r.types[0]];
  assert.ok(def.live, 'le live REC est attaché (fini le « batch-seul » #8.4)');
  const { out } = driveLive(def, bundle, n);
  const want = oracleCol(SRCF, cols, { eth: asofAlignBars(src.bundles.get('eth'), chartTime(cols), 60, 60) });
  f32eq(out, want, 'forming clkaggfm sur colonnes as-of : live ≡ batch (le formant est pur f(barres≤i))');
  svc.dispose();
});

// ── T7.h/i r1-A — LE test ENGINE-RÉEL (transcription du probe reviewer) : un règlement
// invalide les checkpoints engine-core VIA le gen-fence cfgKey (bump __regSeq des defs
// asset-live au settle → le sync post-repaint REBUILD l'instance à froid). Sans le bump,
// l'engine restaurait un checkpoint à l'ANCIEN alignement (état mixte prouvé au probe). ──
import { createEngineCore } from '../../indicators/engine-core.ts';
import { INDICATOR_REGISTRY } from '../../indicators/registry.ts';

test('AS-L5 — ENGINE : settle → sync (setInstances re-push) → valeurs ≡ engine FRAIS (jamais un checkpoint périmé restauré)', async () => {
  const SRCE = 'plot ema(series("eth").close, 12)'; // carry RÉCURSIF sur les closes d'actif
  const n = 96, K = 16, a = 48, b = n - 1;
  const src = mkSource(60);
  src.bundles.set('eth', mkBundle(240, 0xe7f, 2000));
  const svc = createFluxService({ transport: directTransport(), idb: null, assetSource: src });
  const r = svc.register(INDICATOR_REGISTRY, SRCE, { id: 'asl5' }); // le registre GLOBAL (le seul que l'engine lit)
  assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.diagnostics));
  await svc.whenIdle();
  const type = r.types[0];
  const cols = mkCols(n, 7);
  const series = { gen: 1, o: cols.open, h: cols.high, l: cols.low, c: cols.close, vol: cols.volume, timeAt: cols.timeAt, committedN: n };
  const engA = createEngineCore({ K });
  engA.setSeries(series);
  engA.setInstances({ gen: 1, specs: [{ key: 'kx', type, cfg: {} }] });
  const p0 = engA.values({ gen: 1, reqId: 1, ids: ['kx'], a, b });
  assert.ok(p0.cols && Object.keys(p0.cols).length, 'pull pré-règlement servi (checkpoints bâtis)');
  // RÈGLEMENT : données d'actif TRÈS différentes ⇒ carry différent partout
  src.bundles.set('eth', mkBundle(240, 0xbeef, 3500));
  src.settle();
  // le SYNC post-repaint (le chemin chart réel) : re-push des specs — la cfgKey a dérivé
  // (bump __regSeq au settle) ⇒ l'instance est REBÂTIE à froid sous l'alignement frais
  engA.setInstances({ gen: 2, specs: [{ key: 'kx', type, cfg: {} }] });
  const p1 = engA.values({ gen: 2, reqId: 2, ids: ['kx'], a, b });
  const outA = p1.cols[Object.keys(p1.cols)[0]];
  // l'ORACLE : un engine FRAIS bâti APRÈS le règlement (coldCompute intégral à la gen fraîche)
  const engB = createEngineCore({ K });
  engB.setSeries(series);
  engB.setInstances({ gen: 1, specs: [{ key: 'kx', type, cfg: {} }] });
  const p2 = engB.values({ gen: 1, reqId: 3, ids: ['kx'], a, b });
  const outB = p2.cols[Object.keys(p2.cols)[0]];
  for (let i = 0; i < outB.length; i++) {
    assert.ok(Object.is(outA[i], outB[i]) || (Number.isNaN(outA[i]) && Number.isNaN(outB[i])), `barre ${a + i} : post-settle ${outA[i]} ≡ frais ${outB[i]} (un mismatch = checkpoint périmé restauré)`);
  }
  // r2-A : le DEUXIÈME règlement doit dériver AUSSI (la régression string : REG_SEQ_OF ne
  // lit que les numbers — un bump non-numérique collapse à 0 et FIGE la clé dès le settle 2)
  src.bundles.set('eth', mkBundle(240, 0x1234, 900));
  src.settle();
  engA.setInstances({ gen: 3, specs: [{ key: 'kx', type, cfg: {} }] });
  const p3 = engA.values({ gen: 3, reqId: 4, ids: ['kx'], a, b });
  const outA2 = p3.cols[Object.keys(p3.cols)[0]];
  const engC = createEngineCore({ K });
  engC.setSeries(series);
  engC.setInstances({ gen: 1, specs: [{ key: 'kx', type, cfg: {} }] });
  const pC = engC.values({ gen: 1, reqId: 5, ids: ['kx'], a, b });
  const outC = pC.cols[Object.keys(pC.cols)[0]];
  for (let i = 0; i < outC.length; i++) {
    assert.ok(Object.is(outA2[i], outC[i]) || (Number.isNaN(outA2[i]) && Number.isNaN(outC[i])), `settle-2 barre ${a + i} : ${outA2[i]} ≡ frais ${outC[i]} (la clé doit DÉRIVER À CHAQUE règlement)`);
  }
  svc.dispose();
});
