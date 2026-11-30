// flux-assets-bench — O1 (politique §9 : enrichir le banc à CHAQUE tranche API) : le coût
// du chemin DONNÉES multi-actifs côté display. Trois mesures (médiane de 9 runs, 2 warmup) :
//   (1) asofAlignBars ns/barre — le contrat d'alignement close-gaté (§8.5(b)), grille
//       identité (le cas dominant : actif chargé au TF du chart) vs étranger 2× plus
//       grossier (le pointeur avance moitié moins — attendu ≲ identité) ;
//   (2) run() wasm d'un programme à 1 actif (upload 6+6 colonnes + lecture croisée)
//       vs son miroir mono (6 colonnes) — le DELTA = la taxe d'upload/lecture d'actif ;
//   (3) le même run avec jeton Q1 STABLE (bitCopy sauté) — le plancher sans upload.
// Usage : node --experimental-strip-types scripts/flux-assets-bench.mjs
import { parseFlux } from '../src/flux/lang/parse.ts';
import { lowerProgram } from '../src/flux/lang/ast.ts';
import { inferProgram } from '../src/flux/lang/infer.ts';
import { lowerToDag } from '../src/flux/lang/dag.ts';
import { compileDagWasm } from '../src/flux/lang/wasm.ts';
import { asofAlignBars } from '../src/flux/lang/asof.ts';

const N = 50_000, RUNS = 9, WARMUP = 2;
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
function bench(label, fn) {
  for (let i = 0; i < WARMUP; i++) fn();
  const t = [];
  for (let i = 0; i < RUNS; i++) { const t0 = performance.now(); fn(); t.push((performance.now() - t0) * 1e6 / N); }
  console.log(`${label.padEnd(58)} ${med(t).toFixed(2)} ns/barre`);
  return med(t);
}

const D = mkCols(N, 77, 4321, 60);
const A60 = mkCols(N, 33, 2000, 60);
const A120 = mkCols(N >> 1, 34, 2000, 120);

console.log(`\n── O1 assets — datapath display (N=${N}, médiane de ${RUNS}) ──`);
// (1) l'aligneur (par colonne ×6 dans asofAlignBars)
const a1 = bench('asofAlignBars grille IDENTITÉ (60s→60s, 6 colonnes)', () => asofAlignBars(A60, D.time, 60, 60));
const a2 = bench('asofAlignBars étranger 2× (120s→60s, 6 colonnes)', () => asofAlignBars(A120, D.time, 120, 60));

// (2) run wasm : 1 actif vs mono
const cAsset = compileDagWasm(dagOf('plot series("A").close / close'), { capacity: N });
const cMono = compileDagWasm(dagOf('plot close / open'), { capacity: N });
if (!cAsset.ok || !cMono.ok) throw new Error('compile bench');
const aligned = asofAlignBars(A60, D.time, 60, 60);
const dataAsset = { ...D, assets: { A: aligned } };
let rev = 1;
const r1 = bench('run WASM 1-actif (upload 12 colonnes, jeton FRAIS)', () => { const r = cAsset.mod.run(dataAsset, rev++); if (!r.ok) throw new Error(r.error); });
const r2 = bench('run WASM mono (upload 6 colonnes, jeton FRAIS)', () => { const r = cMono.mod.run(D, rev++); if (!r.ok) throw new Error(r.error); });
// (3) le plancher Q1 (même jeton ⇒ bitCopy sauté — la voie du drag de knob)
const r3 = bench('run WASM 1-actif, jeton STABLE (bitCopy sauté)', () => { const r = cAsset.mod.run(dataAsset, 424242); if (!r.ok) throw new Error(r.error); });

console.log(`\nEXPLICATION ± :
  aligneur ${a1.toFixed(2)} (identité) vs ${a2.toFixed(2)} (2×) ns/barre — O(n+m) pointeur
  monotone : la grille 2× parcourt moitié moins d'étrangères, attendu ≤ identité ; coût
  PAR RÈGLEMENT seulement (memoïsé par (cols, rev, gen) au service — jamais par frame).
  run 1-actif ${r1.toFixed(2)} vs mono ${r2.toFixed(2)} ns/barre — le delta ≈ ${(r1 - r2).toFixed(2)} ns/barre
  = la taxe bitCopy des 6 colonnes d'actif (+ la lecture croisée du kernel ratio).
  jeton stable ${r3.toFixed(2)} ns/barre = le plancher sans upload (drag de knob) — la voie
  Q1 composite (le jeton (cols, rev, gen) saute la copie SEULEMENT à génération stable :
  un règlement force le re-upload, jamais de colonnes périmées).\n`);
