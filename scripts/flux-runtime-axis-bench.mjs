// scripts/flux-runtime-axis-bench.mjs — P2.10 : le bench spot AXE RUNTIME.
//
// Catalogue optim §P2.10 : fixe les attentes du préambule de params O4b É4 kernel par
// kernel, en MESURES (ancres citées : ema 1.31, stdev 0.88, wma 0.03, stderr ~6 ns/barre
// de taxe runtime). Trois variantes par kernel :
//   const    : plot k(close, P)                — compileDagWasm (baseline, params foldés) ;
//   rt-const : plot k(close, P)                — compileDagWasmPack (mode RUNTIME, zéro
//              knob : les params const restent foldés ⇒ delta attendu ≈ 0 — la PREUVE que
//              la taxe est 100 % portée par les knobs, pas par le mode) ;
//   runtime  : plot k(close, input(P, lo..hi)) — compileDagWasmPack (bloc de knobs :
//              chaînes de dérivation + clamps par lecture + udivs réels sur le chemin
//              d'adresse + gardes/trip-counts non foldés — LA taxe, en bloc).
// L'isolation fine des trois composantes de la taxe exige des seams d'émission — ce bench
// livre le TOTAL par kernel + le plancher de mode ; suffisant pour prioriser É4.
//
// PROTOCOLE : machine au repos, double-run process-frais. Validité = ancre DÉBUT
// ∈ [0.060, 0.100] (réf. 0.080 ns — M4, recalibrée POST-O4b 2026-07-10 soir : la forme du
// payload de l'ancre a changé avec stepRange, voir BENCH doc §0) + drift payload ≤ 3 %
// (l'ancre FIN ne gate plus : vieillissement process intrinsèque M4, voir bench mergé).
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types \
//     scripts/flux-runtime-axis-bench.mjs [--quick]

import { parseFlux } from '../src/flux/lang/parse.ts';
import { lowerProgram } from '../src/flux/lang/ast.ts';
import { inferProgram } from '../src/flux/lang/infer.ts';
import { lowerToDag } from '../src/flux/lang/dag.ts';
import { compileDagWasm, compileDagWasmPack } from '../src/flux/lang/wasm.ts';
import os from 'node:os';

const QUICK = process.argv.includes('--quick');
const N = QUICK ? 20_000 : 50_000;
const RUNS = QUICK ? 5 : 9, WARMUP = 2;

// (nom, args const, args runtime) — la liste runtime-sweepable des tests, périodes défaut
const KERNELS = [
  ['ema', 'close, 20', 'close, input(20, 2..200)'],
  ['smma', 'close, 14', 'close, input(14, 2..200)'],
  ['sma', 'close, 20', 'close, input(20, 2..200)'],
  ['sum', 'close, 20', 'close, input(20, 2..150)'],
  ['rsi', 'close, 14', 'close, input(14, 2..100)'],
  ['wma', 'close, 20', 'close, input(20, 2..150)'],
  ['stdev', 'close, 20', 'close, input(20, 2..150)'],
  ['change', 'close, 5', 'close, input(5, 1..100)'],
  ['highest', 'high, 10', 'high, input(10, 1..120)'],
  ['lowest', 'low, 10', 'low, input(10, 1..120)'],
  ['aroon', '10', 'input(10, 1..60)'],
  ['macd', 'close, 12, 26, 9', 'close, input(12, 2..80), input(26, 2..120), input(9, 2..60)'],
  ['bollinger', 'close, 20, 2', 'close, input(20, 2..120), input(2, 1..5)'],
  ['mcginleyDynamic', 'close, 14', 'close, input(14, 1..60)'],
  ['kama', 'close, 10', 'close, input(10, 2..60)'],
  ['stdErrorBands', 'close, 14, 2', 'close, input(14, 2..60), input(2, 1..5)'],
];

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  if (errors.length) throw new Error('syntaxe : ' + src);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  if (inf.diagnostics.some((d) => d.severity === 'error')) throw new Error('infer : ' + src);
  const res = lowerToDag(prog, inf);
  if (!res.dag) throw new Error('lower : ' + JSON.stringify(res.unsupported));
  return res.dag;
}
function mulberry(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; }
const rnd = mulberry(0x93a1);
const time = new Float64Array(N), open = new Float64Array(N), high = new Float64Array(N), low = new Float64Array(N), close = new Float64Array(N), volume = new Float64Array(N);
let px = 250;
for (let i = 0; i < N; i++) {
  px = Math.max(1, px + (rnd() - 0.5) * 2 + Math.sin(i / 97) * 0.4);
  const o = px, c = Math.max(1, px + (rnd() - 0.5));
  time[i] = 1e9 + i * 60; open[i] = o; close[i] = c;
  high[i] = Math.max(o, c) + rnd(); low[i] = Math.max(0.5, Math.min(o, c) - rnd());
  volume[i] = 1000 + rnd() * 5000;
}
const D = { time, open, high, low, close, volume };
const median = (xs) => [...xs].sort((a, b) => a - b)[(xs.length - 1) >> 1];

function benchMod(mod) {
  const ts = [];
  for (let r = 0; r < RUNS + WARMUP; r++) {
    const t0 = performance.now();
    const run = mod.run(D);
    if (!run.ok) throw new Error('run : ' + run.error);
    const t1 = performance.now();
    if (r >= WARMUP) ts.push(((t1 - t0) * 1e6) / N);
  }
  return median(ts);
}
function anchorNs() {
  const chain = (k) => { let s = 'a0 = close + 0.000001'; for (let i = 1; i < k; i++) s += `\na${i} = a${i - 1} + ${(i % 7) + 1}.000001`; return s + `\nplot a${k - 1}`; };
  const tOf = (src) => {
    const c = compileDagWasm(dagOf(src), { capacity: N });
    if (!c.ok) throw new Error(c.error);
    return benchMod(c.mod);
  };
  return (tOf(chain(72)) - tOf(chain(24))) / 48;
}

console.log(`# flux-runtime-axis-bench — N=${N}, RUNS=${RUNS}+${WARMUP}, load1 ${os.loadavg()[0].toFixed(2)}`);
const anchor = anchorNs();
const anchorOk = anchor >= 0.060 && anchor <= 0.100;
console.log(`ancre f64.add : ${anchor.toFixed(3)} ns ${anchorOk ? '(saine)' : '⚠ ABERRANTE — JETER CE RUN'}`);
console.log('\n  kernel               const     rt-const   runtime    taxe(rt−const)   plancher-mode(rtc−const)');
const rows = [];
for (const [name, cArgs, rArgs] of KERNELS) {
  const srcC = `plot ${name}(${cArgs})`;
  const srcR = `plot ${name}(${rArgs})`;
  const cc = compileDagWasm(dagOf(srcC), { capacity: N });
  if (!cc.ok) throw new Error(srcC + ' → ' + cc.error);
  const crc = compileDagWasmPack(dagOf(srcC), { capacity: N });
  if (!crc.ok) throw new Error(srcC + ' [pack] → ' + crc.error);
  const cr = compileDagWasmPack(dagOf(srcR), { capacity: N });
  if (!cr.ok) throw new Error(srcR + ' → ' + cr.error);
  const nsC = benchMod(cc.mod), nsRC = benchMod(crc.mod), nsR = benchMod(cr.mod);
  rows.push({ name, const: +nsC.toFixed(2), rtConst: +nsRC.toFixed(2), runtime: +nsR.toFixed(2), tax: +(nsR - nsC).toFixed(2), modeFloor: +(nsRC - nsC).toFixed(2) });
  console.log(`  ${name.padEnd(20)} ${nsC.toFixed(2).padEnd(9)} ${nsRC.toFixed(2).padEnd(10)} ${nsR.toFixed(2).padEnd(10)} ${(nsR - nsC).toFixed(2).padEnd(16)} ${(nsRC - nsC).toFixed(2)}`);
}
// VALIDITÉ FIN DE RUN (recalibration M4, 2026-07-10 — même redesign que le bench mergé) :
// l'ancre vieillit intra-process sur M4 (état d'ordonnancement post-burn) pendant que le
// payload reste stable ±1 % — la validité fin de run est portée par le DRIFT-CHECK PAYLOAD :
// re-run frais du plus gros spot (stdErrorBands runtime, le plus robuste en relatif) ≤ ±3 %
// de sa valeur en table. L'ancre FIN reste imprimée en diagnostic (elle ne gate plus).
const anchorEnd = anchorNs();
const sebRow = rows.find((r) => r.name === 'stdErrorBands');
if (!sebRow) throw new Error('re-run drift : stdErrorBands absent de KERNELS');
const cSeb = compileDagWasmPack(dagOf(`plot stdErrorBands(close, input(14, 2..60), input(2, 1..5))`), { capacity: N });
if (!cSeb.ok) throw new Error('re-run drift : ' + cSeb.error);
const sebRerun = benchMod(cSeb.mod);
const drift = Math.abs(sebRerun - sebRow.runtime) / sebRow.runtime;
const driftOk = drift <= 0.03;
const bothOk = anchorOk && driftOk;
console.log(`ancre f64.add FIN : ${anchorEnd.toFixed(3)} ns (diagnostic — vieillissement process attendu sur M4)`);
console.log(`drift payload stdErrorBands-rt : ${(drift * 100).toFixed(2)} % (${sebRow.runtime} → ${sebRerun.toFixed(2)}) ${driftOk ? '(≤3 % — run VALIDE)' : '⚠ >3 % — DRIFT INTRA-RUN, JETER CE RUN'}`);
console.log(`\nSUMMARY ${JSON.stringify({ n: N, runs: RUNS, anchor: +anchor.toFixed(3), anchorEnd: +anchorEnd.toFixed(3), anchorOk: bothOk, driftPct: +(drift * 100).toFixed(2), sebRerun: +sebRerun.toFixed(2), rows })}`);
