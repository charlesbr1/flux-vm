// spot-bench — mesure ns/barre wasm de quelques programmes (médiane de 9 runs, 2 warmup).
// Usage : node --experimental-strip-types spot-bench.mjs <worktree> "prog1" "prog2" ...
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const [, , WT, ...PROGS] = process.argv;
const L = (p) => import(pathToFileURL(path.join(WT, p)).href);
const { parseFlux } = await L('src/flux/lang/parse.ts');
const { lowerProgram } = await L('src/flux/lang/ast.ts');
const { inferProgram } = await L('src/flux/lang/infer.ts');
const { lowerToDag } = await L('src/flux/lang/dag.ts');
const { compileDagWasm } = await L('src/flux/lang/wasm.ts');

const N = 50_000, RUNS = 9, WARMUP = 2;
function mulberry(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; }
const rnd = mulberry(77);
const close = new Float64Array(N), open = new Float64Array(N), high = new Float64Array(N), low = new Float64Array(N), volume = new Float64Array(N), time = new Float64Array(N);
let p = 4321.5;
for (let i = 0; i < N; i++) { const o = p; p = Math.max(0.5, p * (1 + (rnd() - 0.5) * 0.02)); open[i] = o; close[i] = p; high[i] = Math.max(o, p) + rnd(); low[i] = Math.min(o, p) - rnd(); volume[i] = 100 + rnd() * 900; time[i] = 1700000000 + i * 60; }
const D = { time, open, high, low, close, volume };

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  if (errors.length) throw new Error('syntaxe: ' + src);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  if (inf.diagnostics.some((d) => d.severity === 'error')) throw new Error('infer: ' + src);
  const res = lowerToDag(prog, inf);
  if (!res.dag) throw new Error('lower: ' + src);
  return res.dag;
}
const median = (xs) => [...xs].sort((a, b) => a - b)[(xs.length - 1) >> 1];

for (const src of PROGS) {
  const c = compileDagWasm(dagOf(src), { capacity: N });
  if (!c.ok) throw new Error(src + ' → ' + c.error);
  const ts = [];
  for (let r = 0; r < RUNS + WARMUP; r++) {
    const t0 = performance.now();
    const run = c.mod.run(D);
    if (!run.ok) throw new Error('run: ' + src);
    const t1 = performance.now();
    if (r >= WARMUP) ts.push(((t1 - t0) * 1e6) / N);
  }
  console.log(`${src.padEnd(40)} ${median(ts).toFixed(2)} ns/barre`);
}
