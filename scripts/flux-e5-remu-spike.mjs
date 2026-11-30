// scripts/flux-e5-remu-spike.mjs — MESURE É5 (measure-first, catalogue P1.1 « derived
// cursors — measure first; owner-ask if <0.3 ns »).
//
// Question : que coûte le rem_u par-barre restant (delay ×2 slotR/slotW, rsi pushSlot,
// écritures de ring) — i.e. que rapporterait au MIEUX un curseur increment-and-wrap ?
// Méthode : pente d'une chaîne à K delays (lags DISTINCTS — pas de CSE) vs pente d'une
// chaîne CONTRÔLE de même forme arithmétique sans delay. La différence par delay =
// (2×rem_u + store+load ring + select de garde) = BORNE SUPÉRIEURE du gain curseur
// (le curseur garde store/load/garde, ne tue que les rem_u). Contexte : spots
// choppiness/fisher (delay-denses) dos-à-dos avec sma (sans delay).
// Validité : ancre f64.add DÉBUT ∈ [0.060, 0.100] (bande POST-O4b, BENCH doc §0) — hors
// bande : JETER LE RUN. Usage : node --experimental-strip-types scripts/flux-e5-remu-spike.mjs
import { parseFlux } from '../src/flux/lang/parse.ts';
import { lowerProgram } from '../src/flux/lang/ast.ts';
import { inferProgram } from '../src/flux/lang/infer.ts';
import { lowerToDag } from '../src/flux/lang/dag.ts';
import { compileDagWasm } from '../src/flux/lang/wasm.ts';

const N = 50_000, RUNS = 9, WARMUP = 2;
const dagOf = (src) => { const { tree, errors } = parseFlux(src); if (errors.length) throw new Error('syntaxe: ' + src.slice(0, 60)); const prog = lowerProgram(src, tree); const inf = inferProgram(prog); return lowerToDag(prog, inf).dag; };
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
const tOf = (src) => { const c = compileDagWasm(dagOf(src), { capacity: N }); if (!c.ok) throw new Error(c.error); return benchMod(c.mod); };

// ── ancre (patron exact des instruments) ──
const chain = (k) => { let s = 'a0 = close + 0.000001'; for (let i = 1; i < k; i++) s += `\na${i} = a${i - 1} + ${(i % 7) + 1}.000001`; return s + `\nplot a${k - 1}`; };
const anchor = (tOf(chain(72)) - tOf(chain(24))) / 48;
const anchorOk = anchor >= 0.060 && anchor <= 0.100; // bande POST-O4b (recalibration 2026-07-10 soir)
console.log(`ancre f64.add : ${anchor.toFixed(3)} ns ${anchorOk ? '(saine)' : '⚠ ABERRANTE — JETER CE RUN'}`);

// ── chaînes delay vs contrôle (K delays, lags distincts 1..K) ──
const delayChain = (k) => { let s = 'a0 = close + 1.000001'; for (let i = 1; i <= k; i++) s += `\na${i} = a${i - 1} + close[${i}]`; return s + `\nplot a${k}`; };
const ctrlChain = (k) => { let s = 'a0 = close + 1.000001'; for (let i = 1; i <= k; i++) s += `\na${i} = a${i - 1} + (close + ${i}.000001)`; return s + `\nplot a${k}`; };
const K_LO = 8, K_HI = 40;
const dLo = tOf(delayChain(K_LO)), dHi = tOf(delayChain(K_HI));
const cLo = tOf(ctrlChain(K_LO)), cHi = tOf(ctrlChain(K_HI));
const perDelay = ((dHi - dLo) - (cHi - cLo)) / (K_HI - K_LO);
console.log(`delay-chain  : K=${K_LO} ${dLo.toFixed(2)} → K=${K_HI} ${dHi.toFixed(2)} ns/barre`);
console.log(`ctrl-chain   : K=${K_LO} ${cLo.toFixed(2)} → K=${K_HI} ${cHi.toFixed(2)} ns/barre`);
console.log(`COÛT PAR DELAY (2×rem_u + ring load+store + garde) : ${perDelay.toFixed(3)} ns/barre`);
console.log(`  ⇒ borne SUP du gain curseur par delay ; seuil owner-ask É5 : 0.3 ns/site (2 rem_u)`);

// ── spots contexte (delay-denses vs sans-delay) ──
for (const [name, src] of [
  ['choppiness(14)', 'plot choppiness(14)'],
  ['fisher(9)', 'plot fisher(9)'],
  ['sma(20) [sans delay]', 'plot sma(close, 20)'],
]) {
  console.log(`spot ${name} : ${tOf(src).toFixed(2)} ns/barre`);
}
console.log(JSON.stringify({ anchor: +anchor.toFixed(3), anchorOk, perDelay: +perDelay.toFixed(3) }));
process.exit(anchorOk ? 0 : 1);
