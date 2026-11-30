// scripts/flux-tiering-telemetry.mjs — P2.12b : télémétrie de COLD-TIERING.
//
// Catalogue optim §P2.12 : borne l'écart Liftoff/TurboFan sur NOS kernels réels et price
// les items warm-run (P3.6) et code-cache (P4.13) ; retire le bruit de tier-up de tous
// les benchs. Mesure la courbe run#1 / run#2 / run#5 / run#10 (ns/barre, PAS de médiane —
// c'est la SÉQUENCE qui est l'objet) sur :
//   (a) un module FRAÎCHEMENT gaté (compileDagWasm : la gate a déjà exécuté le code dans
//       CE process ⇒ le NativeModule est potentiellement déjà tiéré — le cas éditeur) ;
//   (b) le MÊME artefact ré-instancié depuis ses OCTETS (new WebAssembly.Module(bytes),
//       NativeModule froid — le cas IDB cross-session), via attachCompiledFlux ;
//   (c) une 3e instanciation des mêmes octets APRÈS que (b) a tourné (le per-bytes cache
//       V8 dédupe-t-il le NativeModule ? — si oui, (c) démarre chaud).
//
// Bornes moteur (une invocation par régime, comparer les SUMMARY) :
//   défaut       : node scripts/flux-tiering-telemetry.mjs
//   Liftoff-only : node --no-wasm-tier-up scripts/…       (plancher baseline)
//   TF-only      : node --no-liftoff scripts/…            (plafond, compile sync TF)
// Liftoff et TF produisent les MÊMES bits par spec — flags de mesure, jamais servis.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types \
//     scripts/flux-tiering-telemetry.mjs [--quick]

import { parseFlux } from '../src/flux/lang/parse.ts';
import { lowerProgram } from '../src/flux/lang/ast.ts';
import { inferProgram } from '../src/flux/lang/infer.ts';
import { lowerToDag } from '../src/flux/lang/dag.ts';
import { compileDagWasm, compileMergedDagWasm } from '../src/flux/lang/wasm.ts';
import { attachCompiledFlux } from '../src/flux/lang/wasm-run.ts';
import os from 'node:os';

const QUICK = process.argv.includes('--quick');
const N = QUICK ? 20_000 : 50_000;
const PROBE_RUNS = 10;

const PROGS = [
  'plot ema(close, 21)',
  'plot bollinger(close, 20, 2)',
  'plot wma(close, 14)\nplot cci(close, 20)',
  'plot fisher(14)',
];
const MERGED = ['plot ema(close, 21)\nplot sma(close, 50)', 'plot bollinger(close, 20, 2)', 'plot rsi(close, 14)', 'plot highest(high, 20)\nplot lowest(low, 20)'];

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

/** courbe ns/barre des PROBE_RUNS premiers runs (la séquence, pas la médiane). */
function curve(mod) {
  const out = [];
  for (let r = 0; r < PROBE_RUNS; r++) {
    const t0 = performance.now();
    const run = mod.run(D);
    if (!run.ok) throw new Error('run : ' + run.error);
    out.push(+(((performance.now() - t0) * 1e6) / N).toFixed(2));
  }
  return out;
}
const picks = (c) => ({ r1: c[0], r2: c[1], r5: c[4], r10: c[9] });

console.log(`# flux-tiering-telemetry — N=${N}, load1 ${os.loadavg()[0].toFixed(2)}`);
console.log('# régime moteur : défaut | --no-wasm-tier-up (Liftoff) | --no-liftoff (TF) — étiqueter à la main');
const rows = [];
for (const src of [...PROGS, null]) {
  const label = src ? src.split('\n')[0] : 'MERGÉ-4';
  const c = src
    ? compileDagWasm(dagOf(src), { capacity: N })
    : compileMergedDagWasm(MERGED.map(dagOf), { capacity: N });
  if (!c.ok) throw new Error(label + ' → ' + c.error);
  // (a) instance sortie de gate (le NativeModule a déjà exécuté le corpus dans ce process)
  const a = curve(c.mod);
  // (b) ré-instanciation des OCTETS (NativeModule froid — le chemin IDB)
  const b1 = attachCompiledFlux(c.mod.bytes, c.mod.meta);
  if (!b1.ok) throw new Error(label + ' réattache → ' + b1.error);
  const b = curve(b1.mod);
  // (c) 3e instanciation des mêmes octets (per-bytes cache V8 ?)
  const c2 = attachCompiledFlux(c.mod.bytes, c.mod.meta);
  if (!c2.ok) throw new Error(label + ' réattache 2 → ' + c2.error);
  const cc = curve(c2.mod);
  rows.push({ label, postGate: picks(a), coldBytes: picks(b), thirdInst: picks(cc) });
  console.log(`\n  ${label}`);
  console.log(`    post-gate   : ${a.join(' ')}`);
  console.log(`    octets-froids: ${b.join(' ')}`);
  console.log(`    3e instance : ${cc.join(' ')}`);
}
console.log(`\nSUMMARY ${JSON.stringify({ n: N, rows })}`);
