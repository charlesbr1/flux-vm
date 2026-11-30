// flux-tiering-probe.mjs — TÉLÉMÉTRIE DE COLD-TIERING (catalogue P2.12, 2ᵉ puce).
//
// « Instrument run#1 vs run#2 vs run#10 on (a) freshly gated modules and (b) IDB-reinstantiated
//   ones; bound the Liftoff/TF gap on our real kernels with --liftoff-only / --no-liftoff.
//   Prices the warm-run and code-cache items (P3/P4) and removes tier-up noise from every bench. »
//
// POURQUOI ÇA COMPTE MAINTENANT : le bench final (#13) publie des ns/barre. Si le premier run
// d'un module fraîchement instancié tourne en Liftoff (baseline) et que TurboFan ne prend le
// relais qu'après N appels, alors TOUT chrono sans warmup suffisant mesure un MÉLANGE de
// tiers — un bruit qui n'est PAS le produit. Cet instrument BORNE ce bruit : il dit combien de
// runs il faut avant que le tier soit stable, et de combien Liftoff coûte plus cher que TF.
// Il ne « corrige » rien : il DOCUMENTE le régime, pour que le protocole du bench (warmup ≥ 3,
// médiane de N, process frais) soit JUSTIFIÉ par la mesure au lieu d'être une superstition.
//
// DEUX AXES :
//   (A) courbe de tier — run#1, #2, #3, #5, #10 sur un module FRAÎCHEMENT gaté (NativeModule
//       neuf : la gate I7 a déjà exécuté du code dedans, donc le tier-up a peut-être commencé)
//       vs un module RE-INSTANCIÉ depuis les octets (NativeModule neuf, ZÉRO exécution avant).
//       L'écart entre les deux colonnes = ce que la gate « pré-chauffe » gratuitement.
//   (B) plancher/plafond Liftoff-vs-TF : le MÊME module sous --liftoff-only (jamais optimisé)
//       et sous --no-liftoff (optimisé d'emblée) — l'écart borne le pire cas de tier froid.
//       Ces deux runs sont des SOUS-PROCESSUS (les flags sont des flags de VM).
//
// Usage :
//   node --experimental-strip-types scripts/flux-tiering-probe.mjs <worktree>            # axe A
//   node --experimental-strip-types scripts/flux-tiering-probe.mjs <worktree> --tiers    # axe A+B
//   node --experimental-strip-types scripts/flux-tiering-probe.mjs <worktree> --json
//   (interne) ... --bench-only <label>   # un seul régime, pour les sous-processus de l'axe B
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const [, , WT, ...ARGV] = process.argv;
if (!WT) { console.error('usage: node flux-tiering-probe.mjs <worktree> [--tiers] [--json]'); process.exit(2); }
const has = (f) => ARGV.includes(f);
const argOf = (k) => { const i = ARGV.indexOf(k); return i >= 0 ? ARGV[i + 1] : null; };
const JSON_OUT = has('--json');
const BENCH_ONLY = argOf('--bench-only'); // sous-processus de l'axe B

const L = (p) => import(pathToFileURL(path.join(WT, p)).href);
const { parseFlux } = await L('src/flux/lang/parse.ts');
const { lowerProgram } = await L('src/flux/lang/ast.ts');
const { inferProgram } = await L('src/flux/lang/infer.ts');
const { lowerToDag } = await L('src/flux/lang/dag.ts');
const { compileDagWasm } = await L('src/flux/lang/wasm.ts');
const { attachCompiledFlux } = await L('src/flux/lang/wasm-run.ts');

// données : walk propre (le régime de perf — l'hostile est le corpus de CORRECTION)
const mulberry = (s) => { let a = s >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; };
const N = 50_000;
function mkData(n, seed = 77) {
  const rnd = mulberry(seed);
  const D = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  let p = 4321.5;
  for (let i = 0; i < n; i++) {
    const o = p; p = Math.max(0.5, p * (1 + (rnd() - 0.5) * 0.02));
    D.open[i] = o; D.close[i] = p; D.high[i] = Math.max(o, p) + rnd(); D.low[i] = Math.min(o, p) - rnd();
    D.volume[i] = 100 + rnd() * 900; D.time[i] = 1700000000 + i * 60;
  }
  return D;
}
const dagOf = (src) => {
  const { tree, errors } = parseFlux(src);
  if (errors.length) throw new Error('syntaxe : ' + src);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  if (inf.diagnostics.some((d) => d.severity === 'error')) throw new Error('infer : ' + src);
  return lowerToDag(prog, inf).dag;
};
// PROGRAMMES : les 3 familles de coût du produit (kernel lourd, chaîne d'état, signaux fusés)
const PROGS = {
  'kernels lourds (wma+cci+stderr)': 'plot wma(close, 50)\nplot cci(close, 20)\nplot stderr(close, 21)',
  'chaîne stateful (ema×3 + rsi)': 'e1 = ema(close, 12)\ne2 = ema(e1, 26)\nplot ema(e2, 9)\nplot rsi(close, 14)',
  'signaux fusés (P2.11)': 'plot ((close > open) and (rsi(close, 14) < 70)) ? high : low\nplot (close > sma(close, 200)) ? 1 : 0',
};

const checksum = (r) => { let s = 0; for (const sk of r.sinks) for (const col of sk.columns) for (let i = 0; i < col.length; i++) { const v = col[i]; if (v === v) s += v; } return s; };
let SINK = 0; // anti-DCE

/** ré-attache les MÊMES octets gatés dans un NativeModule NEUF (aucune exécution n'a eu lieu
 *  dedans) — c'est exactement le cas « re-instancié depuis IDB » du catalogue : sans le
 *  paramètre `precompiled`, attachCompiledFlux fait `new WebAssembly.Module(bytes)`. */
function attachFresh(mod) {
  const a = attachCompiledFlux(mod.bytes, mod.meta);
  if (!a.ok) throw new Error(a.error);
  return a.mod;
}

/** la courbe : ns/barre au run #k, k = 1,2,3,5,10 — JAMAIS de warmup (c'est l'objet de la mesure). */
function tierCurve(mod, D) {
  const marks = [1, 2, 3, 5, 10];
  const out = {};
  for (let k = 1; k <= 10; k++) {
    const t0 = performance.now();
    const r = mod.run(D);
    const t1 = performance.now();
    if (!r.ok) throw new Error('run KO');
    SINK += checksum(r);
    if (marks.includes(k)) out['#' + k] = +(((t1 - t0) * 1e6) / N).toFixed(2);
  }
  return out;
}

const D = mkData(N);
const rows = [];
for (const [name, src] of Object.entries(PROGS)) {
  if (BENCH_ONLY && BENCH_ONLY !== name) continue;
  const dag = dagOf(src);
  const c = compileDagWasm(dag, { capacity: N }); // la compile EXÉCUTE la gate I7 dans ce module
  if (!c.ok) throw new Error(c.error);
  // (b) D'ABORD le module FRAIS (NativeModule neuf, zéro exécution) — mesuré AVANT le gaté :
  //     l'inverse laisserait le tier-up du gaté « réchauffer » le code partagé du process.
  const fresh = tierCurve(attachFresh(c.mod), D);
  const gated = tierCurve(c.mod, D); // (a) module fraîchement GATÉ (la gate I7 y a déjà exécuté du code)
  rows.push({ name, gated, fresh });
}

if (BENCH_ONLY) { // mode sous-processus (axe B) : une seule ligne, format machine
  console.log(JSON.stringify({ label: BENCH_ONLY, gated: rows[0].gated, fresh: rows[0].fresh, sink: SINK }));
  process.exit(0);
}

// ── axe B : plancher/plafond Liftoff vs TurboFan (flags de VM ⇒ sous-processus) ──
const tiers = {};
if (has('--tiers')) {
  for (const [flag, label] of [['--liftoff-only', 'Liftoff seul (jamais optimisé)'], ['--no-liftoff', 'TurboFan d\'emblée']]) {
    tiers[label] = {};
    for (const name of Object.keys(PROGS)) {
      const r = spawnSync(process.execPath, ['--experimental-strip-types', flag, path.join(WT, 'scripts/flux-tiering-probe.mjs'), WT, '--bench-only', name], { encoding: 'utf8', timeout: 300_000 });
      const line = (r.stdout || '').trim().split('\n').filter((l) => l.startsWith('{')).pop();
      if (!line) { tiers[label][name] = { error: (r.stderr || '').split('\n')[0] || 'no output' }; continue; }
      const j = JSON.parse(line);
      tiers[label][name] = j.gated;
    }
  }
}

if (JSON_OUT) {
  console.log(JSON.stringify({ n: N, rows, tiers, sink: SINK }, null, 1));
} else {
  console.log(`\nCOLD-TIERING (P2.12) — ns/barre par run, ${N} barres, ZÉRO warmup (c'est l'objet de la mesure)\n`);
  const cols = ['#1', '#2', '#3', '#5', '#10'];
  console.log('  ' + 'programme'.padEnd(34) + 'origine'.padEnd(22) + cols.map((c) => c.padStart(8)).join('') + '   #1/#10');
  for (const r of rows) {
    for (const [origin, curve] of [['gaté (gate a tourné)', r.gated], ['frais (NativeModule neuf)', r.fresh]]) {
      if (!curve) continue;
      const ratio = (curve['#1'] / curve['#10']).toFixed(2);
      console.log('  ' + r.name.padEnd(34) + origin.padEnd(22) + cols.map((c) => String(curve[c] ?? '—').padStart(8)).join('') + '   ×' + ratio);
    }
  }
  if (has('--tiers')) {
    console.log('\nPLANCHER/PLAFOND DE TIER (flags de VM, sous-processus) — ns/barre :');
    for (const [label, per] of Object.entries(tiers)) {
      for (const [name, curve] of Object.entries(per)) {
        if (curve.error) { console.log('  ' + label.padEnd(34) + name.padEnd(34) + 'ERREUR ' + curve.error); continue; }
        console.log('  ' + label.padEnd(34) + name.padEnd(34) + cols.map((c) => String(curve[c] ?? '—').padStart(8)).join(''));
      }
    }
  }
  console.log(`\n(sink ${SINK.toPrecision(6)} — anti-DCE)`);
  console.log('LECTURE : #1/#10 ≈ 1 ⇒ le tier est stable dès le premier run (le warmup du bench est');
  console.log('une ceinture, pas une nécessité). #1/#10 ≫ 1 ⇒ le premier run mesure du Liftoff : tout');
  console.log('chrono sans warmup surestime le coût du produit — le protocole du bench (warmup ≥ 3,');
  console.log('médiane de N) est alors JUSTIFIÉ par la mesure, et le régime « premier run » doit être');
  console.log('publié À PART (il existe : c\'est ce que voit un utilisateur qui ouvre un chart).');
}
