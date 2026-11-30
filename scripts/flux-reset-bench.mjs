// scripts/flux-reset-bench.mjs — P2.4 reset-vif : wall-clock du reset() RUNTIME isolé.
//
// Module à rings dimensionnés à N_MAX = 10 000 (hi=10000 DÉCLARÉ — depuis P2.5 un knob
// de longueur NON borné reçoit la borne implicite 500 et ne recrée PLUS cette géométrie ;
// le hi déclaré préserve le pire-cas que cet instrument mesure), 8 kernels fenêtrés
// co-actifs — le profil que le reset-vif cible (le plein-span zéroait ~99 % de cellules
// jamais lues). Médiane de 51 resets isolés (10 de warmup). Résultats de référence :
// BENCH doc §6 (28.5 µs plein-span pré-P2.4 → 0.8 µs vif — −97 %).
//
// COMPARAISON BASE-VS-TIP (le protocole de la mesure §6) : jouer CE script sur les deux
// arbres — `git worktree add --detach /tmp/p24-base <sha-pré-P2.4>` + symlink
// node_modules, puis lancer le script DU worktree (il importe en relatif : il mesure
// l'arbre qui le porte) et celui du tip, comparer les médianes.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types \
//     scripts/flux-reset-bench.mjs
import { parseFlux } from '../src/flux/lang/parse.ts';
import { lowerProgram } from '../src/flux/lang/ast.ts';
import { inferProgram } from '../src/flux/lang/infer.ts';
import { lowerToDag } from '../src/flux/lang/dag.ts';
import { emitDagWasm } from '../src/flux/lang/wasm.ts';
import { attachCompiledFlux } from '../src/flux/lang/wasm-run.ts';

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  if (errors.length) throw new Error('syntaxe');
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  if (inf.diagnostics.some((d) => d.severity === 'error')) throw new Error('infer');
  const res = lowerToDag(prog, inf);
  if (!res.dag) throw new Error('lower');
  return res.dag;
}
// 8 kernels fenêtrés, hi=10000 déclaré (chacun alloue son ring à N_MAX — cf. en-tête P2.5)
const SRC = `k = input(14, 1..10000)
plot sma(close, k)
plot stdev(close, k)
plot rsi(close, k)
plot highest(high, k)
plot lowest(low, k)
plot alma(close, k)
plot wma(close, k)
plot sum(volume, k)`;
const dag = dagOf(SRC);
const rt = emitDagWasm(dag, { mode: 'runtime' });
if ('error' in rt) throw new Error(rt.error);
const meta = {
  capacity: rt.capacity, pages: rt.layout.pages, totalBytes: rt.layout.totalBytes,
  stateBytes: rt.layout.stateBytes, barBase: rt.layout.barBase, sinkColumnCount: rt.layout.uniqueDeps.length,
  sinks: dag.sinks.map((kk) => ({ s: kk.s, label: kk.label, kinds: kk.kinds, names: kk.names, colOffsets: kk.deps.map((d) => rt.layout.colBase.get(d)) })),
  paramCells: rt.paramCells,
};
const a = attachCompiledFlux(rt.bytes, meta);
if (!a.ok) throw new Error(a.error);
const mod = a.mod;
console.log(`état : ${(rt.layout.stateBytes / 1024).toFixed(0)} Ko (${dag.nodes.length} nœuds, rings à hi=10000 déclaré)`);
mod.setParams(new Map([[rt.paramCells[0].inputId, 14]]));
// warmup + médiane de 51 resets
for (let i = 0; i < 10; i++) mod.reset();
const ts = [];
for (let r = 0; r < 51; r++) { const t0 = performance.now(); mod.reset(); ts.push((performance.now() - t0) * 1000); }
ts.sort((x, y) => x - y);
console.log(`reset médian : ${ts[25].toFixed(1)} µs (p10 ${ts[5].toFixed(1)}, p90 ${ts[45].toFixed(1)})`);
