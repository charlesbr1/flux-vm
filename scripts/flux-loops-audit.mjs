// scripts/flux-loops-audit.mjs — DESIGN-flux-bounded-loops §2 : les preuves empiriques du mur
// (ordres de grandeur du circuit déplié + identité byte déroulé≡boucle via _disableUnroll).
// Run : node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/flux-loops-audit.mjs
import { createHash } from 'node:crypto';
import { parseFlux } from '../src/flux/lang/parse.ts';
import { lowerProgram } from '../src/flux/lang/ast.ts';
import { inferProgram } from '../src/flux/lang/infer.ts';
import { lowerToDag } from '../src/flux/lang/dag.ts';
import { runDag } from '../src/flux/lang/interp.ts';
import { emitDagWasm } from '../src/flux/lang/wasm.ts';
import { attachCompiledFlux } from '../src/flux/lang/wasm-run.ts';

function pipe(src) {
  const t0 = performance.now();
  const { tree, errors } = parseFlux(src);
  if (errors.length) return { stage: 'parse', msg: (errors[0].reason ?? '').slice(0, 110) };
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  const errs = inf.diagnostics.filter((d) => d.severity === 'error');
  if (errs.length) return { stage: 'infer', msg: `[${errs[0].code}] ${errs[0].message}`.slice(0, 130) };
  let res;
  try { res = lowerToDag(prog, inf); } catch (e) { return { stage: 'dag-throw', msg: String(e).slice(0, 110) }; }
  const ms = performance.now() - t0;
  if (!res.dag) {
    // Le verdict budget (maxNodes) part en `diagnostics` (ErrTotal, dag.ts:10690), PAS en
    // `unsupported` (hors-tranche) — surfacer les deux, sinon loop(2000) s'affiche « [] ».
    const derr = (res.diagnostics ?? []).filter((d) => d.severity === 'error');
    if (derr.length) return { stage: 'dag-rejet', msg: derr[0].message.slice(0, 160) };
    return { stage: 'dag-unsup', msg: JSON.stringify(res.unsupported?.slice(0, 2)).slice(0, 160) };
  }
  return { dag: res.dag, nodes: res.dag.nodes.length, ms };
}
const show = (label, r) => console.log(label.padEnd(34), r.nodes !== undefined ? `nodes=${String(r.nodes).padStart(5)}  dag=${r.ms.toFixed(1)}ms` : `${r.stage}: ${r.msg}`);

console.log('── A. ordres de grandeur (circuit déplié) ──');
for (const n of [8, 16, 32]) show(`sortBy window ${n}`, pipe(`plot vec.sortBy(window(close, ${n}), (x) -> x)[0]`));
show('sortBy window 33', pipe('plot vec.sortBy(window(close, 33), (x) -> x)[0]'));
show('median() natif', pipe('plot median()')); // kernel sourceless : 1 nœud, AUCUN cap 32
show('median(close, 64)', pipe('plot median(close, 64)')); // arité (median = 0 arg) — PAS un cap
for (const n of [8, 64, 512]) show(`loop(${n}) corps 3-ops`, pipe(`plot loop(${n}, close, (p) -> p * 0.5 + 1)`));
show('loop(2000) corps 3-ops', pipe('plot loop(2000, close, (p) -> p * 0.5 + 1)'));
show('vec-en-état (scan seed vec)', pipe('s = scan([close, open], (p) -> p)\nplot s[0]'));
show('vec-en-état (stateful vec)', pipe('acc = stateful([0, 0], (st, bar) -> st)\nplot acc[0]'));

console.log('\n── B. temps binaryen + exécution/barre (tri PLEINE-SORTIE : fold sur vec trié) ──');
{
  // PLEINE-SORTIE : le fold consomme TOUTES les sorties du réseau (aucune DCE) — c'est le
  // régime « tri complet » (§2 : sort16-full 790, sort32-full 2 294 nœuds). La sortie unique
  // [0] (DCE-élaguée à la sélection du min) est mesurée en regard pour montrer l'écart.
  const full = (n) => `plot vec.fold(vec.sortBy(window(close, ${n}), (x) -> x), 0, (a, x) -> a + x)`;
  const r16 = pipe(full(16)), r32 = pipe(full(32));
  const rS = pipe('plot vec.sortBy(window(close, 32), (x) -> x)[0]');
  const emit = (r) => { const t = performance.now(); const e = emitDagWasm(r.dag, { capacity: 1024 }); return { ms: performance.now() - t, bytes: e.bytes.length }; };
  emit(r16); emit(r32); emit(rS); // warm : binaryen chargé (§2 mesure « warm »)
  const e16 = emit(r16), e32 = emit(r32), eS = emit(rS);
  const slope = (e32.ms - e16.ms) / (r32.nodes - r16.nodes);
  console.log(`sort16-full   : nodes=${r16.nodes}  emit=${e16.ms.toFixed(0)}ms`);
  console.log(`sort32-full   : nodes=${r32.nodes}  emit=${e32.ms.toFixed(0)}ms  bytes=${e32.bytes}  → ${((e32.ms / r32.nodes) * 1000).toFixed(0)}µs/nœud`);
  console.log(`sort32-unique : nodes=${rS.nodes}  emit=${eS.ms.toFixed(0)}ms  (DCE élague le réseau à la sortie [0] consommée)`);
  console.log(`pente marginale ≈ ${slope.toFixed(2)} ms/nœud (super-linéaire — passes d'opt binaryen)`);
  // interp : coût par barre ∝ nœuds (batch colonne-par-colonne, run unique à froid)
  const N = 5000;
  const d = { time: new Float64Array(N), open: new Float64Array(N), high: new Float64Array(N), low: new Float64Array(N), close: new Float64Array(N), volume: new Float64Array(N) };
  for (let i = 0; i < N; i++) { d.time[i] = 1e9 + i * 60; const v = 100 + Math.sin(i / 3) * 5; d.open[i] = v; d.close[i] = v + 0.2; d.high[i] = v + 1; d.low[i] = v - 1; d.volume[i] = 10; }
  const t1 = performance.now(); const rr = runDag(r32.dag, d); const runMs = performance.now() - t1;
  const nsNodeBar = (runMs * 1e6) / N / r32.nodes;
  console.log(`interp sort32-full × ${N} barres : ${runMs.toFixed(0)}ms → ${((runMs / N) * 1000).toFixed(1)}µs/barre  (${nsNodeBar.toFixed(1)} ns/nœud/barre)  ok=${rr.ok}`);
  // extrapolation tri 10 000 (Batcher, n padded 16384, k=14) : S=(k²−k+4)·2^(k−2)−1 comparateurs, 11 nœuds/cmp
  const k = 14, S = (k * k - k + 4) * 2 ** (k - 2) - 1, nodes10k = S * 11;
  console.log(`extrapolation tri 10 000 (padded 16384) : ${S.toLocaleString()} comparateurs ≈ ${(nodes10k / 1e6).toFixed(1)}M nœuds`);
  console.log(`  → vs MAX_NODES 3 072 : ×${Math.round(nodes10k / 3072).toLocaleString()} ; emit ≈ ${(slope * nodes10k / 1000 / 60).toFixed(0)} min (borne basse linéaire, pente ↑) ; interp ≈ ${(nsNodeBar * nodes10k / 1e6).toFixed(0)} ms/BARRE`);
}

console.log('\n── C. identité byte DÉROULÉ ≡ BOUCLE (seam _disableUnroll, wma p=64 = borne É-U) ──');
{
  const src = 'plot wma(close, 64)';
  const r = pipe(src);
  const CAP = 512;
  const eN = emitDagWasm(r.dag, { capacity: CAP });
  const eU = emitDagWasm(r.dag, { capacity: CAP, _disableUnroll: true });
  console.log(`unrolledScans : défaut=${eN.unrolledScans}  _disableUnroll=${eU.unrolledScans}  (chemins bien distincts)`);
  const N = 500;
  const d = { time: new Float64Array(N), open: new Float64Array(N), high: new Float64Array(N), low: new Float64Array(N), close: new Float64Array(N), volume: new Float64Array(N) };
  for (let i = 0; i < N; i++) {
    d.time[i] = 1e9 + i * 60; const v = 100 + Math.sin(i / 3) * 5 - (i % 11) * 0.7;
    d.open[i] = v; d.close[i] = i % 13 === 5 ? NaN : v + 0.25; d.high[i] = v + 1; d.low[i] = v - 1; d.volume[i] = 10;
  }
  const attach = (e) => {
    const meta = {
      capacity: e.capacity, pages: e.layout.pages, totalBytes: e.layout.totalBytes,
      stateBytes: e.layout.stateBytes, barBase: e.layout.barBase, sinkColumnCount: e.layout.uniqueDeps.length,
      sinks: r.dag.sinks.map((kk) => ({ s: kk.s, label: kk.label, kinds: kk.kinds.map(() => null), names: kk.names, colOffsets: kk.deps.map((dep) => e.layout.colBase.get(dep)) })),
    };
    const a = attachCompiledFlux(e.bytes, meta);
    if (!a.ok) throw new Error('attach: ' + a.error);
    return a.mod.run(d);
  };
  const rN = attach(eN), rU = attach(eU), rI = runDag(r.dag, d);
  const u64 = (c) => new BigUint64Array(c.buffer, c.byteOffset, c.length);
  let diffNU = 0, diffNI = 0, cells = 0;
  for (let s = 0; s < rN.sinks.length; s++) for (let c = 0; c < rN.sinks[s].columns.length; c++) {
    const a = u64(rN.sinks[s].columns[c]), b = u64(rU.sinks[s].columns[c]), ii = u64(rI.sinks[s].columns[c]);
    for (let i = 0; i < a.length; i++) { cells++; if (a[i] !== b[i]) diffNU++; if (a[i] !== ii[i]) diffNI++; }
  }
  console.log(`cellules comparées=${cells}  déroulé≠boucle=${diffNU}  wasm≠interp=${diffNI}  → ${diffNU === 0 && diffNI === 0 ? 'IDENTITÉ BYTE CONFIRMÉE (3 voies)' : 'ÉCHEC'}`);
  console.log(`sha256 module déroulé=${createHash('sha256').update(eN.bytes).digest('hex').slice(0, 12)}…  boucle=${createHash('sha256').update(eU.bytes).digest('hex').slice(0, 12)}…  (artefacts distincts, valeurs identiques)`);
}
