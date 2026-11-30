// scripts/flux-anchor-probe.mjs — sonde d'ANCRE SEULE (protocole BENCH doc §0).
// Bande RECALIBRÉE POST-O4b : [0.060, 0.100] (réf 0.080 — la forme du payload de l'ancre
// a changé avec stepRange ; pré-O4b lisait 0.039 sur la même machine au même instant).
//
// Le patron EXACT de l'ancre des instruments (chaîne-différentielle f64.add, N=50 000,
// médiane de 9+2) SANS payload : ~1-2 s de travail par process. Sert à sonder la
// récupération d'une machine chargée (post-burn, workstream concurrent) AVANT de payer
// un run complet — sonder avec le bench lui-même re-brûle la machine (vécu 2026-07-10 :
// sondes --quick 0.089→0.092 en boucle). Sortie : `<iso> ancre <x> ns EN BANDE|hors bande`.
// Usage : node --experimental-strip-types scripts/flux-anchor-probe.mjs
import { parseFlux } from '../src/flux/lang/parse.ts';
import { lowerProgram } from '../src/flux/lang/ast.ts';
import { inferProgram } from '../src/flux/lang/infer.ts';
import { lowerToDag } from '../src/flux/lang/dag.ts';
import { compileDagWasm } from '../src/flux/lang/wasm.ts';

const N = 50_000, RUNS = 9, WARMUP = 2;
const dagOf = (src) => { const { tree } = parseFlux(src); const prog = lowerProgram(src, tree); const inf = inferProgram(prog); return lowerToDag(prog, inf).dag; };
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1]; };
const data = (() => {
  let a = 0x5eed >>> 0;
  const rnd = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const time = new Float64Array(N), open = new Float64Array(N), high = new Float64Array(N), low = new Float64Array(N), close = new Float64Array(N), volume = new Float64Array(N);
  let p = 100;
  for (let i = 0; i < N; i++) { const o = p; p = Math.max(1, p + (rnd() - 0.5) * 4); open[i] = o; close[i] = p; high[i] = Math.max(o, p) + rnd(); low[i] = Math.min(o, p) - rnd(); volume[i] = 1000 + rnd() * 500; time[i] = 1700000000 + i * 60; }
  return { time, open, high, low, close, volume };
})();
function benchMod(mod) {
  const ts = [];
  for (let r = 0; r < RUNS + WARMUP; r++) {
    const t0 = performance.now();
    const res = mod.run(data);
    if (!res.ok) throw new Error(res.error);
    const t1 = performance.now();
    if (r >= WARMUP) ts.push(((t1 - t0) * 1e6) / N);
  }
  return median(ts);
}
const chain = (k) => { let s = 'a0 = close + 0.000001'; for (let i = 1; i < k; i++) s += `\na${i} = a${i - 1} + ${(i % 7) + 1}.000001`; return s + `\nplot a${k - 1}`; };
const K_LO = 24, K_HI = 72;
const tOf = (src) => { const c = compileDagWasm(dagOf(src), { capacity: N }); if (!c.ok) throw new Error(c.error); return benchMod(c.mod); };
const anchor = (tOf(chain(K_HI)) - tOf(chain(K_LO))) / (K_HI - K_LO);
console.log(`${new Date().toISOString()} ancre ${anchor.toFixed(3)} ns ${anchor >= 0.060 && anchor <= 0.100 ? 'EN BANDE' : 'hors bande'}`);
process.exit(anchor >= 0.060 && anchor <= 0.100 ? 0 : 1);
