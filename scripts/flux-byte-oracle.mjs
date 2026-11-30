// dump.mjs — oracle byte PRISTINE pour la tranche déque (highest/lowest/aroonup/aroondown).
// Usage : node --experimental-strip-types dump.mjs <worktreeRoot> <outDir> <dump|compare>
// dump    : calcule les colonnes des 3 moteurs (interp batch / wasm / live) sur les fixtures
//           hostiles et écrit un .bin par (moteur × programme × fixture).
// compare : recalcule et exige l'égalité BYTE avec les .bin sauvés (exit 1 sinon).
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const [, , WT, OUT, MODE] = process.argv;
if (!WT || !OUT || !['dump', 'compare'].includes(MODE)) {
  console.error('usage: dump.mjs <worktreeRoot> <outDir> <dump|compare>');
  process.exit(2);
}
const L = (p) => import(pathToFileURL(path.join(WT, p)).href);
const { parseFlux } = await L('src/flux/lang/parse.ts');
const { lowerProgram } = await L('src/flux/lang/ast.ts');
const { inferProgram } = await L('src/flux/lang/infer.ts');
const { lowerToDag } = await L('src/flux/lang/dag.ts');
const { runDag } = await L('src/flux/lang/interp.ts');
const { makeLive } = await L('src/flux/lang/interp-live.ts');
const { compileDagWasm } = await L('src/flux/lang/wasm.ts');

const N = 1500;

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
function walk(rnd, n, start = 100) {
  const out = new Float64Array(n);
  let p = start;
  for (let i = 0; i < n; i++) { p = Math.max(1, p + (rnd() - 0.5) * 4); out[i] = p; }
  return out;
}

// ── fixtures hostiles : chacune vise une classe de bug de déque ──────────────
const FIXTURES = {
  rand() { return walk(mulberry(0xa11ce), N); },                       // baseline
  nanscatter() {                                                        // 5 % NaN épars
    const rnd = mulberry(0xbeef1); const x = walk(mulberry(0xbeef2), N);
    for (let i = 0; i < N; i++) if (rnd() < 0.05) x[i] = NaN;
    return x;
  },
  nanburst() {                                                          // rafales NaN 1..30
    const rnd = mulberry(0xc0de1); const x = walk(mulberry(0xc0de2), N);
    for (let i = 40; i < N;) {
      const gap = 40 + Math.floor(rnd() * 80), len = 1 + Math.floor(rnd() * 30);
      for (let k = 0; k < len && i + k < N; k++) x[i + k] = NaN;
      i += len + gap;
    }
    return x;
  },
  infiso() {                                                            // ±Inf ISOLÉS
    const x = walk(mulberry(0xd00d), N);
    for (let i = 137; i < N; i += 137) x[i] = Infinity;
    for (let i = 173; i < N; i += 173) x[i] = -Infinity;
    return x;
  },
  quant() {                                                             // 4 niveaux → ties massives
    const rnd = mulberry(0xe4e4);
    const x = new Float64Array(N);
    for (let i = 0; i < N; i++) x[i] = 100 + Math.floor(rnd() * 4);
    return x;
  },
  plateau() {                                                           // plateaux constants alternés
    const rnd = mulberry(0xf1a7); const x = new Float64Array(N);
    let v = 100, i = 0;
    while (i < N) {
      const len = 5 + Math.floor(rnd() * 36);
      for (let k = 0; k < len && i < N; k++, i++) x[i] = v;
      v = v === 100 ? 105 : 100;
      if (rnd() < 0.15 && i < N) { x[i] = 102.5 + rnd(); i++; }
    }
    return x;
  },
  monoup() { const x = new Float64Array(N); for (let i = 0; i < N; i++) x[i] = 1 + i * 0.5; return x; },
  monodown() { const x = new Float64Array(N); for (let i = 0; i < N; i++) x[i] = 1e6 - i * 0.5; return x; },
  saw() { const x = new Float64Array(N); for (let i = 0; i < N; i++) x[i] = 100 + (i % 7); return x; },
  zerosign() {                                                          // ±0 en fenêtre (bits !)
    const pat = [+0, -0, 1, -0, +0, -1, -0, 2, +0, +0, -2, -0];
    const x = new Float64Array(N);
    for (let i = 0; i < N; i++) x[i] = pat[i % pat.length];
    return x;
  },
  dirtyprefix() {                                                       // préfixe 50×NaN
    const x = walk(mulberry(0x9e9e), N);
    for (let i = 0; i < 50; i++) x[i] = NaN;
    return x;
  },
  nanedge() {                                                           // NaN aux strides 15/29 (frontières fenêtre P=14/25)
    const x = walk(mulberry(0x8a8a), N);
    for (let i = 15; i < N; i += 15) x[i] = NaN;
    for (let i = 29; i < N; i += 29) x[i] = NaN;
    return x;
  },
  combo() {                                                             // ties + rafales NaN + ±Inf
    const rnd = mulberry(0x7777); const x = new Float64Array(N);
    for (let i = 0; i < N; i++) x[i] = 100 + Math.floor(rnd() * 3);
    for (let i = 60; i < N; i += 97) for (let k = 0; k < 5 && i + k < N; k++) x[i + k] = NaN;
    for (let i = 141; i < N; i += 141) x[i] = rnd() < 0.5 ? Infinity : -Infinity;
    return x;
  },
};

function rotate1(x) { const y = new Float64Array(x.length); y[0] = x[0]; for (let i = 1; i < x.length; i++) y[i] = x[i - 1]; return y; }
function mkBarData(x) {
  const n = x.length;
  const low = new Float64Array(n), time = new Float64Array(n), volume = new Float64Array(n);
  for (let i = 0; i < n; i++) { low[i] = -x[i]; time[i] = 1700000000 + i * 60; volume[i] = 1000 + (i % 7); }
  return { time, open: rotate1(x), high: x, low, close: x, volume };
}

// ── programmes (compile UNE fois par prog, run par fixture) ──────────────────
const PROGS = [];
for (const P of [1, 2, 3, 5, 14, 25, 233]) PROGS.push({ key: `hilo${P}`, src: `plot highest(close, ${P})\nplot lowest(close, ${P})` });
for (const P of [1, 2, 3, 5, 14, 25, 233]) PROGS.push({ key: `aroon${P}`, src: `plot aroon(${P})` });
for (const P of [5, 14, 25]) PROGS.push({ key: `compo${P}`, src: `plot donchian(${P}).middle\nplot williamsR(${P})` });

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  if (errors.length) throw new Error('syntaxe : ' + JSON.stringify(errors));
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  const errs = inf.diagnostics.filter((d) => d.severity === 'error');
  if (errs.length) throw new Error('infer : ' + JSON.stringify(errs));
  const res = lowerToDag(prog, inf);
  if (!res.dag) throw new Error('lower : ' + JSON.stringify(res.unsupported));
  return res.dag;
}
function concatCols(sinks) {
  let total = 0;
  for (const s of sinks) for (const c of s.columns) total += c.length;
  const out = new Float64Array(total);
  let o = 0;
  for (const s of sinks) for (const c of s.columns) { out.set(c, o); o += c.length; }
  return out;
}
const fileOf = (eng, key, fix) => path.join(OUT, `${eng}__${key}__${fix}.bin`);

fs.mkdirSync(OUT, { recursive: true });
let wrote = 0, checked = 0, failed = 0;
const failures = [];

function handle(eng, key, fix, cols) {
  const buf = Buffer.from(cols.buffer, cols.byteOffset, cols.byteLength);
  const f = fileOf(eng, key, fix);
  if (MODE === 'dump') {
    fs.writeFileSync(f, buf);
    // paranoïa write-avalé : re-lire + assert DANS le même process
    const back = fs.readFileSync(f);
    if (back.length !== buf.length || !back.equals(buf)) throw new Error(`write avalé : ${f}`);
    wrote++;
  } else {
    const ref = fs.readFileSync(f);
    checked++;
    if (ref.length !== buf.length) { failed++; failures.push(`${eng}/${key}/${fix} : LONGUEUR ${ref.length} ≠ ${buf.length}`); return; }
    if (!ref.equals(buf)) {
      const a = new BigUint64Array(ref.buffer, ref.byteOffset, ref.length / 8);
      const b = new BigUint64Array(cols.buffer, cols.byteOffset, cols.length);
      let at = -1;
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { at = i; break; }
      failed++;
      failures.push(`${eng}/${key}/${fix} : DIFF à l'index f64 ${at} (oracle ${a[at].toString(16)} ≠ nouveau ${b[at].toString(16)})`);
    }
  }
}

for (const { key, src } of PROGS) {
  const dag = dagOf(src);
  const c = compileDagWasm(dag, { capacity: N });
  if (!c.ok) throw new Error(`compile wasm ${key} : ${c.error}`);
  for (const [fix, mk] of Object.entries(FIXTURES)) {
    const data = mkBarData(mk());
    // interp batch
    const run = runDag(dag, data);
    if (!run.ok) throw new Error(`interp ${key}/${fix} : ${run.error}`);
    handle('interp', key, fix, concatCols(run.sinks));
    // wasm
    const wr = c.mod.run(data);
    if (!wr.ok) throw new Error(`wasm ${key}/${fix} : ${wr.error}`);
    handle('wasm', key, fix, concatCols(wr.sinks));
    // live
    const live = makeLive(dag);
    if ('error' in live) throw new Error(`live ${key}/${fix} : ${live.error}`);
    for (let i = 0; i < N; i++) {
      live.advance({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
    }
    handle('live', key, fix, concatCols(live.sinkColumns()));
  }
  process.stdout.write(`${key} ok\n`);
}

if (MODE === 'dump') {
  console.log(`ORACLE DUMP : ${wrote} fichiers écrits dans ${OUT}`);
} else {
  console.log(`ORACLE COMPARE : ${checked} cas, ${failed} échecs`);
  for (const f of failures.slice(0, 40)) console.log('  ✗ ' + f);
  if (failed > 0) process.exit(1);
  console.log('BYTE-IDENTIQUE : tous les cas passent.');
}
