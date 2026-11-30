// scripts/flux-gate-breakdown.mjs — P2.8 (recon) : DÉCOMPOSITION du wall-clock de compile.
//
// Le catalogue P2.8 affirme « la gate 3-jambes domine les 304 ms du compile mergé » et
// propose (a) jambe interp en parallèle, (b) mémoïsation des colonnes d'oracle,
// (c) ordre hostile-court-d'abord. MÉTHODE : mesurer AVANT de coder — cet instrument
// chiffre chaque étage du pipeline réel, sur un spot mono-script et sur le mergé-16 :
//   lower | merge | T1 | émission binaryen | Module V8 (sync) | corpus | oracles interp
//   (principal + mixte) | jambes wasm (batch + live + mixte) | comparaison à l'octet.
// SOMME-CONTRÔLE : Σ étages vs compileMergedDagWasm() réel (l'écart = colle non comptée
// — instanciation, méta, démux — doit rester petit, sinon la réplication ment).
// Dérivés imprimés : part de l'oracle (cible du memo P2.8b), économie édit-loop projetée
// (éditer 1 script sur 16 ⇒ 15/16 des oracles memo-hit), coût du recompute O0-fallback.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types \
//     scripts/flux-gate-breakdown.mjs [--quick]    (--quick : RUNS 3)

import { parseFlux } from '../src/flux/lang/parse.ts';
import { lowerProgram } from '../src/flux/lang/ast.ts';
import { inferProgram } from '../src/flux/lang/infer.ts';
import { lowerToDag } from '../src/flux/lang/dag.ts';
import { compileDagWasm, compileDagWasmPack, compileMergedDagWasm, emitDagWasm, buildGateCorpus, buildMixedSeedCorpus, buildParamSweep } from '../src/flux/lang/wasm.ts';
import { mergeDags, optimizeDag } from '../src/flux/lang/opt.ts';
import { runDag } from '../src/flux/lang/interp.ts';

const QUICK = process.argv.includes('--quick');
const RUNS = QUICK ? 3 : 7;

// le MÊME mix que flux-merged-bench.mjs (P1.6) — l'instrument de décision de référence
const MIX16 = [
  'plot ema(close, 21)\nplot sma(close, 50)',
  'plot bollinger(close, 20, 2)',
  'plot rsi(close, 14)\nplot connorsRsi(close, 3, 2, 100)',
  '{macd, signal, hist} = macd(close)\nplot macd\nplot signal\nplot hist',
  'plot highest(high, 20)\nplot lowest(low, 20)',
  'plot aroon(14)',
  'plot superTrend()',
  'plot parabolicSar()',
  'plot klingerOscillator(34, 55)',
  'plot mcginleyDynamic(close, 14)',
  'plot kama(close, 10)',
  'plot fisher(14)',
  'plot choppiness(14)',
  'plot stdev(close, 20)\nplot stdErrorBands(close, 14, 2)',
  'plot wma(close, 14)\nplot cci(close, 20)',
  'plot cum(volume)\nplot (close cross_up ema(close, 21)) ? 1 : 0',
];
const SPOT = 'plot bollinger(close, 20, 2)';

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  if (errors.length) throw new Error('syntaxe : ' + src.split('\n')[0]);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  if (inf.diagnostics.some((d) => d.severity === 'error')) throw new Error('infer : ' + src.split('\n')[0]);
  const res = lowerToDag(prog, inf);
  if (!res.dag) throw new Error('lower : ' + JSON.stringify(res.unsupported));
  return res.dag;
}

const now = () => performance.now();
const med = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const timed = (f) => { const t0 = now(); const v = f(); return [now() - t0, v]; };

/** compare à l'octet toutes les colonnes (réplique compareSinks — le coût de la jambe). */
function compareAll(oracle, cand) {
  let diff = 0;
  for (let s = 0; s < oracle.sinks.length; s++) {
    const os = oracle.sinks[s], cs = cand.sinks[s];
    for (let c = 0; c < os.columns.length; c++) {
      const ua = new BigUint64Array(os.columns[c].buffer, os.columns[c].byteOffset, os.columns[c].length);
      const ub = new BigUint64Array(cs.columns[c].buffer, cs.columns[c].byteOffset, cs.columns[c].length);
      for (let i = 0; i < ua.length; i++) if (ua[i] !== ub[i]) { diff++; break; }
    }
  }
  return diff;
}

/** un passage complet de la décomposition — dags[] (1 ou 16), renvoie {stages, total}. */
function breakdown(sources) {
  const stages = {};
  const t0all = now();

  let [tL, dags] = timed(() => sources.map(dagOf));
  stages['lower (parse→dag)'] = tL;

  let dag, scripts = null;
  if (dags.length > 1) {
    const [tM, m] = timed(() => mergeDags(dags));
    if (!m.ok) throw new Error(m.error);
    stages['mergeDags'] = tM;
    dag = m.dag; scripts = m.scripts;
  } else {
    dag = dags[0];
  }

  const [tO, r] = timed(() => optimizeDag(dag));
  stages['optimizeDag (T1)'] = tO;
  const emitDag = r.stats.failed === undefined && r.changed ? r.dag : dag;

  const [tE, emitted] = timed(() => emitDagWasm(emitDag, {}));
  if ('error' in emitted) throw new Error(emitted.error);
  stages['emitDagWasm (binaryen)'] = tE;

  const [tV, _mod] = timed(() => new WebAssembly.Module(emitted.bytes));
  stages['Module V8 (sync)'] = tV;

  const [tC, corpora] = timed(() => ({ corpus: buildGateCorpus(emitted.resolved.maxLen), mixed: buildMixedSeedCorpus(emitted.resolved.maxLen) }));
  stages['corpus (build ×2)'] = tC;
  const { corpus, mixed } = corpora;

  // oracles interp — par script (merged : la gate réelle fait N runDag solo)
  const [tOm, oracles] = timed(() => dags.map((d) => runDag(d, corpus)));
  stages['oracle interp (principal)'] = tOm;
  for (const o of oracles) if (!o.ok) throw new Error(o.error);
  const [tOx, oraclesMixed] = timed(() => dags.map((d) => runDag(d, mixed)));
  stages['oracle interp (mixte)'] = tOx;

  // jambes wasm sur le handle RÉEL (compile validée hors-chrono : on veut les JAMBES)
  const real = dags.length > 1 ? compileMergedDagWasm(dags) : compileDagWasm(dag);
  if (!real.ok) throw new Error(real.error);
  const h = real.mod;
  const [tB, batch] = timed(() => h.run(corpus));
  if (!batch.ok) throw new Error(batch.error);
  for (const sk of batch.sinks) sk.columns = sk.columns.map((col) => col.slice()); // P3.2 : fige le batch (VUES) avant live(reset+advance) et le run mixte qui ré-écrivent la mémoire
  stages['wasm batch (corpus)'] = tB;
  const [tLv] = timed(() => {
    h.reset();
    for (let i = 0; i < corpus.close.length; i++) {
      h.advance({ time: corpus.time[i], open: corpus.open[i], high: corpus.high[i], low: corpus.low[i], close: corpus.close[i], volume: corpus.volume[i] });
    }
    return h.sinkColumns();
  });
  stages['wasm live (advance×n)'] = tLv;
  const [tX, candMixed] = timed(() => h.run(mixed));
  if (!candMixed.ok) throw new Error(candMixed.error);
  stages['wasm mixte'] = tX;

  // comparaison à l'octet (batch seule chronométrée ×3 ≈ batch+live+mixte de la vraie gate)
  const sliceOf = (all, i) => ({ sinks: all.sinks.slice(scripts[i].sinkStart, scripts[i].sinkStart + scripts[i].sinkCount) });
  const [tCmp] = timed(() => {
    let d = 0;
    if (scripts) { for (let i = 0; i < dags.length; i++) d += compareAll(oracles[i], sliceOf(batch, i)); }
    else d += compareAll(oracles[0], batch);
    return d;
  });
  stages['compare octets (×1 jambe)'] = tCmp * 3; // la gate compare 3 fois (batch, live, mixte)

  return { stages, totalReplic: now() - t0all, dags };
}

/** total RÉEL (la fonction de prod, tout compris) — médiane de RUNS. */
function realTotal(sources) {
  const ts = [];
  for (let k = 0; k < RUNS; k++) {
    const dags = sources.map(dagOf);
    const t0 = now();
    const r = dags.length > 1 ? compileMergedDagWasm(dags) : compileDagWasm(dags[0]);
    if (!r.ok) throw new Error(r.error);
    ts.push(now() - t0);
  }
  return med(ts);
}

function report(label, sources) {
  // médiane par étage sur RUNS passes
  const runs = [];
  for (let k = 0; k < RUNS; k++) runs.push(breakdown(sources));
  const keys = Object.keys(runs[0].stages);
  const stages = Object.fromEntries(keys.map((k) => [k, med(runs.map((r) => r.stages[k]))]));
  const total = realTotal(sources);
  const sum = Object.values(stages).reduce((a, b) => a + b, 0);
  // le total réel ne contient NI lower NI la 2e passe compile du handle : comparer à
  // la part pipeline = somme − lower (le handle réel a été compilé hors-chrono)
  const pipeline = sum - stages['lower (parse→dag)'];
  console.log(`\n═══ ${label} — compile réel (médiane ${RUNS}) : ${total.toFixed(1)} ms ═══`);
  const oraclePart = stages['oracle interp (principal)'] + stages['oracle interp (mixte)'];
  for (const [k, v] of Object.entries(stages)) {
    const pct = (100 * v / total).toFixed(1).padStart(5);
    console.log(`  ${k.padEnd(28)} ${v.toFixed(2).padStart(8)} ms  ${pct}% du réel`);
  }
  console.log(`  ${'Σ étages (hors lower)'.padEnd(28)} ${pipeline.toFixed(2).padStart(8)} ms  ${(100 * pipeline / total).toFixed(1).padStart(5)}% du réel (somme-contrôle)`);
  console.log(`  → part ORACLE interp        ${oraclePart.toFixed(2).padStart(8)} ms  ${(100 * oraclePart / total).toFixed(1).padStart(5)}% du réel`);
  if (sources.length > 1) {
    console.log(`  → P2.8b édit-loop (15/16 memo-hit)  économie ≈ ${(oraclePart * 15 / 16).toFixed(1)} ms/compile`);
  }
  return { total, stages, oraclePart };
}

/** PACK (mode runtime) : le sweep multiplie les oracles ×combos pendant que l'émission
 * reste ×1 — le SEUL profil où la gate peut dominer. Split : émission | oracles Σcombos |
 * jambes wasm Σcombos (batch+live+mixte re-runs sur le handle réel). */
function reportPack(label, src) {
  const dag = dagOf(src);
  const emitT = [], oraT = [], wasmT = [], totT = [];
  let combosN = 0;
  for (let k = 0; k < RUNS; k++) {
    const t0 = now();
    const r = compileDagWasmPack(dag);
    if (!r.ok) throw new Error(r.error);
    totT.push(now() - t0);
    const [tE, emitted] = timed(() => emitDagWasm(dag, { mode: 'runtime' }));
    if ('error' in emitted) throw new Error(emitted.error);
    emitT.push(tE);
    const combos = buildParamSweep(emitted.resolved.knobs);
    combosN = combos.length;
    const corpus = buildGateCorpus(emitted.resolved.maxLen);
    const mixed = buildMixedSeedCorpus(emitted.resolved.maxLen);
    const [tO] = timed(() => { for (const c of combos) { runDag(dag, corpus, c); runDag(dag, mixed, c); } });
    oraT.push(tO);
    const h = r.mod;
    const [tW] = timed(() => {
      for (const c of combos) {
        h.setParams(c); h.run(corpus);
        h.setParams(c); h.reset();
        for (let i = 0; i < corpus.close.length; i++) h.advance({ time: corpus.time[i], open: corpus.open[i], high: corpus.high[i], low: corpus.low[i], close: corpus.close[i], volume: corpus.volume[i] });
        h.setParams(c); h.run(mixed);
      }
    });
    wasmT.push(tW);
  }
  const [tot, emit, ora, wasm] = [med(totT), med(emitT), med(oraT), med(wasmT)];
  console.log(`\n═══ PACK ${label} — compile réel (médiane ${RUNS}) : ${tot.toFixed(1)} ms — sweep ${combosN} combos ═══`);
  console.log(`  émission (runtime)           ${emit.toFixed(2).padStart(8)} ms  ${(100 * emit / tot).toFixed(1).padStart(5)}% du réel`);
  console.log(`  oracles interp ×${String(combosN).padEnd(2)} ×2      ${ora.toFixed(2).padStart(8)} ms  ${(100 * ora / tot).toFixed(1).padStart(5)}% du réel`);
  console.log(`  jambes wasm ×${String(combosN).padEnd(2)} ×3         ${wasm.toFixed(2).padStart(8)} ms  ${(100 * wasm / tot).toFixed(1).padStart(5)}% du réel`);
}

console.log(`node ${process.version} — RUNS=${RUNS} — P2.8 recon (gate breakdown)`);
// WARMUP process (hors chrono) : binaryen init + JIT — sans lui la 1re passe absorbe le
// démarrage à froid et la somme-contrôle du SPOT ment (187 % observé, leçon --quick)
breakdown([SPOT]); realTotal([SPOT]);
report('SPOT bollinger(close,20,2)', [SPOT]);
report('MERGÉ-16 (mix P1.6)', MIX16);
reportPack('sma(close, input(9, 2..30))', 'plot sma(close, input(9, 2..30))');
reportPack('2 knobs boll(input,input)', 'plot bollinger(close, input(20, 5..50), input(2, 1..4))');
