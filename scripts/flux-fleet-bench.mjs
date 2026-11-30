// flux-fleet-bench — T7-SAB (politique §9 : enrichir le banc à CHAQUE tranche) : la flotte
// vs le mergé-mono pour un SET, AVEC et SANS actifs. Quatre mesures (médiane de 9, 2 warmup) :
//   (1) mergé-mono run wall (l'AVANT : le chemin qui servait les sets à actifs sous D7) ;
//   (2) lot FLOTTE wall = runBatch threads réels (module transporté P2.12) + recomposition
//       (l'APRÈS : le chemin ouvert par la levée D7) ;
//   (3) hostColumnsToSab seul — la taxe de copie SAB isolée (6 vs 6+6K colonnes) ;
//   (4) le miroir SANS actifs des (1)/(2) — non-régression du chemin pré-existant.
// Protocole M4 : machine au repos, JAMAIS simultané avec un autre bench/gate ; médiane de 9.
// Usage : node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types scripts/flux-fleet-bench.mjs
import { parseFlux } from '../src/flux/lang/parse.ts';
import { lowerProgram } from '../src/flux/lang/ast.ts';
import { inferProgram } from '../src/flux/lang/infer.ts';
import { lowerToDag } from '../src/flux/lang/dag.ts';
import { optimizeDag, mergeDags } from '../src/flux/lang/opt.ts';
import { compileDagWasm, compileMergedDagWasm } from '../src/flux/lang/wasm.ts';
import { partitionTasks, planSchedule } from '../src/flux/lang/scheduler.ts';
import { hostColumnsToSab } from '../src/flux/lang/mw-core.ts';
import { asofAlignBars } from '../src/flux/lang/asof.ts';
import { spawnFleet } from '../src/flux/lang/workers.ts';

const N = 49_152, RUNS = 9, WARMUP = 2, WORKERS = 4;
function mulberry(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; }
function mkCols(n, seed, base, stepSec, t0 = 1700000000) {
  const rnd = mulberry(seed);
  const c = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  let p = base;
  for (let i = 0; i < n; i++) { const o = p; p = Math.max(1e-6, p * (1 + (rnd() - 0.5) * 0.02)); c.time[i] = t0 + i * stepSec; c.open[i] = o; c.close[i] = p; c.high[i] = Math.max(o, p) * 1.001; c.low[i] = Math.min(o, p) * 0.999; c.volume[i] = 100 + rnd() * 900; }
  return c;
}
function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  if (errors.length) throw new Error('syntaxe: ' + src);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  if (inf.diagnostics.some((d) => d.severity === 'error')) throw new Error('infer: ' + src);
  const res = lowerToDag(prog, inf);
  if (!res.dag) throw new Error('dag: ' + src);
  return res.dag;
}
const med = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
async function benchAsync(label, fn) {
  for (let i = 0; i < WARMUP; i++) await fn();
  const t = [];
  for (let i = 0; i < RUNS; i++) { const t0 = performance.now(); await fn(); t.push((performance.now() - t0) * 1000); }
  const m = med(t);
  console.log(`${label.padEnd(62)} ${m.toFixed(1)} µs`);
  return m;
}

// ── corpus : set de 6 membres RÉALISTES (coût multi-kernel — la classe que fleetWanted vise),
//    3 à actifs (union {eth, btc}) + 3 sans — le pane mixte typique.
const MEMBERS = [
  'plot ema(series("eth").close / close, 50) + sma(series("eth").close / close, 20)',
  'plot rsi(series("btc").close / close, 14)',
  'plot sma(series("eth").close / close, 200) - sma(close / open, 5)',
  'plot ema(close, 200) + ema(close, 50) - sma(close, 100)',
  'plot rsi(close, 14) + rsi(close, 7)',
  'plot atr(14) + sma(high - low, 50)', // dimensions homogènes (A14 : price + price)
];
const MEMBERS_NOASSET = MEMBERS.map((s) => s.replace(/series\("(eth|btc)"\)\.close \/ close/g, 'close / open'));

function prep(sources, bars) {
  const dags = sources.map(dagOf);
  const m = mergeDags(dags);
  if (!m.ok) throw new Error(m.error);
  const r = optimizeDag(m.dag);
  const dag = r.stats.failed === undefined && r.changed ? r.dag : m.dag;
  const tasks = partitionTasks(dag);
  const fleetTasks = tasks.map((t, i) => {
    const c = compileDagWasm(t.dag, { capacity: bars });
    if (!c.ok) throw new Error(c.error);
    return { taskId: i, bytes: c.mod.bytes, meta: c.mod.meta, module: c.mod.wasmModule }; // P2.12 : transporté
  });
  const merged = compileMergedDagWasm(dags, { capacity: bars });
  if (!merged.ok) throw new Error(merged.error);
  const assignment = planSchedule(tasks.map((t) => t.cost), WORKERS).assignment;
  return { fleetTasks, merged: merged.mod, assignment };
}

const D = mkCols(N, 77, 4321, 60);
const eth = asofAlignBars(mkCols(N, 33, 2000, 60), D.time, 60, 60);
const btc = asofAlignBars(mkCols(N, 34, 60000, 60), D.time, 60, 60);
const dataAssets = { ...D, assets: { btc, eth } };
const dataMono = { ...D };

console.log(`\n── T7-SAB fleet — set 6 membres (3 à actifs, union 2), N=${N}, ${WORKERS} workers, médiane de ${RUNS} ──`);
// (3) la taxe SAB isolée
await benchAsync('hostColumnsToSab 6 colonnes (sans actifs)', async () => hostColumnsToSab(dataMono));
await benchAsync('hostColumnsToSab 6+12 colonnes (union 2 actifs)', async () => hostColumnsToSab(dataAssets));

// (1)/(2) AVEC actifs
{
  const { fleetTasks, merged, assignment } = prep(MEMBERS, N);
  let rev = 1;
  const mono = await benchAsync('mergé-mono AVEC actifs (l\'AVANT — le service sous D7)', async () => { const r = merged.run(dataAssets, rev++); if (!r.ok) throw new Error(r.error); });
  const fleet = await spawnFleet(WORKERS);
  try {
    const lot = await benchAsync('lot FLOTTE AVEC actifs (l\'APRÈS — D7 levée, SAB 6+12)', async () => { await fleet.runBatch(fleetTasks, assignment, dataAssets); });
    console.log(`  → ratio flotte/mono AVEC actifs : ${(lot / mono).toFixed(2)}× (wall du lot ASYNC vs run bloquant du pull)`);
  } finally { await fleet.dispose(); }
}
// (4) miroir SANS actifs (non-régression du chemin pré-existant)
{
  const { fleetTasks, merged, assignment } = prep(MEMBERS_NOASSET, N);
  let rev = 1;
  const mono = await benchAsync('mergé-mono SANS actifs (miroir)', async () => { const r = merged.run(dataMono, rev++); if (!r.ok) throw new Error(r.error); });
  const fleet = await spawnFleet(WORKERS);
  try {
    const lot = await benchAsync('lot FLOTTE SANS actifs (non-régression)', async () => { await fleet.runBatch(fleetTasks, assignment, dataMono); });
    console.log(`  → ratio flotte/mono SANS actifs : ${(lot / mono).toFixed(2)}×`);
  } finally { await fleet.dispose(); }
}
console.log(`\nLECTURE : le lot flotte est ASYNCHRONE (kick + push/repaint — il ne bloque JAMAIS un
pull) quand le mono BLOQUE le pull du repaint ; le wall du lot n'est donc pas un coût de frame
mais la LATENCE avant que le memo serve. Le gain structurel = le pull ne paie plus le run
mergé complet à chaque tick invalidé — il paie le memo (fleetServes). La taxe SAB (6+6K
colonnes, bit-copy) est mesurée isolée ci-dessus ; elle est PAR LOT, hors chemin de pull.\n`);
