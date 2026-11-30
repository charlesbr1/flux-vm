// flux-spot-ab.mjs — A/B spot ENTRELACÉ MONO-PROCESS entre deux worktrees (base vs tip).
//
// JURISPRUDENCE (revue inter-step Slice U, B-F1) : deux invocations séquentielles de
// flux-spot-bench.mjs dérivent de +10-40 % sur les CONTRÔLES (thermique/tiering M4) —
// tout A/B spot base-vs-tip se fait DÉSORMAIS avec CE harnais : les deux compilateurs
// sont chargés dans UN process (imports par URL distincte ⇒ arbres de modules
// indépendants), et chaque round mesure B puis T dos à dos (la dérive frappe les deux
// jambes également ; le Δ est propre). Généralisé du one-off de la tranche U — les
// chiffres du BENCH §0ter sortent de cette mécanique exacte (PROGS par défaut ci-dessous).
//
// Usage : node --experimental-strip-types scripts/flux-spot-ab.mjs <worktreeBase> <worktreeTip> ["prog1" "prog2" …]
//   (les worktrees : `git worktree add /tmp/u-base <sha>` + symlink node_modules)
// L'ANCRE ne vit pas ici : la sonde scripts/flux-anchor-probe.mjs se lance AVANT (protocole
// BENCH §0) — ce harnais mesure les Δ, la validité machine vient de la sonde (B-F6).
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const [, , BASE, TIP, ...ARGV] = process.argv;
if (!BASE || !TIP) { console.error('usage: node flux-spot-ab.mjs <worktreeBase> <worktreeTip> ["prog" …]'); process.exit(2); }
const N = 50_000, ROUNDS = 7, WARMUP = 2;

async function loadSide(WT) {
  const L = (p) => import(pathToFileURL(path.join(WT, p)).href);
  const { parseFlux } = await L('src/flux/lang/parse.ts');
  const { lowerProgram } = await L('src/flux/lang/ast.ts');
  const { inferProgram } = await L('src/flux/lang/infer.ts');
  const { lowerToDag } = await L('src/flux/lang/dag.ts');
  const { compileDagWasm } = await L('src/flux/lang/wasm.ts');
  return (src) => {
    const { tree, errors } = parseFlux(src);
    if (errors.length) throw new Error('syntaxe: ' + src);
    const prog = lowerProgram(src, tree);
    const inf = inferProgram(prog);
    if (inf.diagnostics.some((d) => d.severity === 'error')) throw new Error('infer: ' + src);
    const res = lowerToDag(prog, inf);
    const c = compileDagWasm(res.dag, { capacity: N });
    if (!c.ok) throw new Error(src + ' → ' + c.error);
    return c.mod;
  };
}
const mulberry = (s) => { let a = s >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; };
const rnd = mulberry(77); // même walk que flux-spot-bench.mjs
const close = new Float64Array(N), open = new Float64Array(N), high = new Float64Array(N), low = new Float64Array(N), volume = new Float64Array(N), time = new Float64Array(N);
let p = 4321.5;
for (let i = 0; i < N; i++) { const o = p; p = Math.max(0.5, p * (1 + (rnd() - 0.5) * 0.02)); open[i] = o; close[i] = p; high[i] = Math.max(o, p) + rnd(); low[i] = Math.min(o, p) - rnd(); volume[i] = 100 + rnd() * 900; time[i] = 1700000000 + i * 60; }
const D = { time, open, high, low, close, volume };
const median = (xs) => [...xs].sort((a, b) => a - b)[(xs.length - 1) >> 1];

const compileBase = await loadSide(BASE);
const compileTip = await loadSide(TIP);
// défauts = le panel de la tranche U (BENCH §0ter) : cibles É-U + contrôles intouchés
const PROGS = ARGV.length ? ARGV : [
  'plot wma(close, 14)', 'plot wma(close, 50)', 'plot wma(close, 5)',
  'plot cci(close, 20)', 'plot cci(close, 50)',
  'plot stderr(close, 20)', 'plot stderr(close, 50)',
  'plot alma(close, 9)', 'plot alma(close, 50)', 'plot alma(close, 200)',
  'plot percentrank(close, 20)', 'plot ema(close, 20)',
  'plot wma(close, 14)\nplot cci(close, 20)\nplot stderr(close, 20)\nplot alma(close, 9)',
];
console.log('prog'.padEnd(44), 'BASE'.padStart(8), 'TIP'.padStart(8), 'Δ');
for (const src of PROGS) {
  const mB = compileBase(src), mT = compileTip(src);
  const tsB = [], tsT = [];
  for (let r = 0; r < ROUNDS + WARMUP; r++) {
    const t0 = performance.now(); const rB = mB.run(D); const t1 = performance.now(); const rT = mT.run(D); const t2 = performance.now();
    if (!rB.ok || !rT.ok) throw new Error(`run KO (${src.split('\n')[0]}) : base ${rB.ok} / tip ${rT.ok}`); // B-F6 : jamais timer un échec
    if (r >= WARMUP) { tsB.push(((t1 - t0) * 1e6) / N); tsT.push(((t2 - t1) * 1e6) / N); }
  }
  const b = median(tsB), t = median(tsT), d = ((t - b) / b) * 100;
  console.log(src.split('\n')[0].padEnd(44), b.toFixed(2).padStart(8), t.toFixed(2).padStart(8), `${d >= 0 ? '+' : ''}${d.toFixed(1)} %${src.includes('\n') ? '  (module multi-kinds)' : ''}`);
}
