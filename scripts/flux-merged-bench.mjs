// scripts/flux-merged-bench.mjs — P1.6 : LE bench mergé-16 (instrument de DÉCISION).
//
// Catalogue optim §P1.6 : toutes les projections « mergé » étaient des extrapolations de
// spots mono-script — cet instrument les remplace par des mesures. Il chiffre :
//   • ns/barre GLOBAL du module mergé (mix représentatif 16 scripts, N=50k, médiane de 9) ;
//   • ns/barre PAR SCRIPT (spots mono — la table « par famille » ; Σ monos vs mergé =
//     bénéfice CSE + surcoût de co-résidence) ;
//   • la COURBE DE SCALING locals→spill à 4/8/12/16/24 scripts co-actifs (X = locals f64
//     du $step, Y = ns/barre/script — détecte le genou de pression de registres AVANT
//     d'écrire fission/block-execution ; les 8 scripts du palier 24 sont des clones à
//     params DÉCALÉS pour neutraliser le CSE) ;
//   • RSS (baseline → post-compile → post-run) + taille des modules ;
//   • découpage wall-clock : mergeDags | compileMergedDagWasm total | plancher de gate
//     mesuré HORS-PIPELINE (1 run wasm corpus + 1 oracle interp corpus — borne basse de la
//     part gate ; le split fin émission-vs-jambes attend le seam P2.8).
//
// PROTOCOLE (handoff §4, recalibré M4 2026-07-10) : machine au repos, DOUBLE RUN
// process-frais (2 invocations, comparer les SUMMARY). Validité d'un run =
//   (1) ancre f64.add DÉBUT ∈ [0.060, 0.100] (réf. 0.080 ns, ±25 % — médiane du mode
//       P-core sur 25 sondes process-fraîches ; distribution bimodale P≈0.051/E≈0.26,
//       bande posée sur le mode P : hors bande = process mal placé ou machine chargée) ;
//   (2) drift payload mergé-16 (re-run fin de process vs palier) ≤ 3 % — le détecteur
//       de pollution INTRA-run. L'ancre FIN ne gate plus : elle VIEILLIT intra-process
//       sur M4 (~0.045→~0.108, état d'ordonnancement durable post-burn — mesuré, voir
//       commentaire à la mesure) pendant que le payload reste stable ±1 % ; elle reste
//       imprimée en diagnostic.
//
// Variantes (section dédiée en sortie, JAMAIS servies) : no-store via le seam d'émission
// _sinkScratch (stores de sinks → une cellule fixe) ; no-state via synthétique stateless
// cu-apparié (chaîne calibrée sur costOfDag du mergé).
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types \
//     scripts/flux-merged-bench.mjs [--quick]     (--quick : RUNS 5, N 20k — smoke)

import binaryen from 'binaryen';
import { parseFlux } from '../src/flux/lang/parse.ts';
import { lowerProgram } from '../src/flux/lang/ast.ts';
import { inferProgram } from '../src/flux/lang/infer.ts';
import { lowerToDag } from '../src/flux/lang/dag.ts';
import { compileDagWasm, compileMergedDagWasm, emitDagWasm, buildGateCorpus } from '../src/flux/lang/wasm.ts';
import { mergeDags, optimizeDag } from '../src/flux/lang/opt.ts';
import { runDag } from '../src/flux/lang/interp.ts';
import { attachCompiledFlux } from '../src/flux/lang/wasm-run.ts';
import { costOfDag } from '../src/flux/lang/cost.ts';
import os from 'node:os';

const QUICK = process.argv.includes('--quick');
const N = QUICK ? 20_000 : 50_000;
const RUNS = QUICK ? 5 : 9, WARMUP = 2;

// ── le MIX mergé-16 représentatif (un layout multi-panes réaliste) ───────────
// Couvre 17 des ~20 kinds à état scalaire du catalogue P1.1 (ema/smma, hilo/lowest, macd,
// psar, boll, rsi, stdev, aroon, kvf, supertrend, sma, mcginley, emadaptive, fisherv,
// streak [connorsRsi], cum, cross) + les scans O(w) (wma/cci/stderr/percentrank via
// connorsRsi) + records multi-champs + select/logic. Hors mix : kdjs, iirhalf (rares).
const MIX16 = [
  'plot ema(close, 21)\nplot sma(close, 50)',
  'plot bollinger(close, 20, 2)',
  'plot rsi(close, 14)\nplot connorsRsi(close, 3, 2, 100)',
  '{macd, signal, hist} = macd(close)\nplot macd\nplot signal\nplot hist',
  'plot highest(high, 20)\nplot lowest(low, 20)',
  'plot aroon(14)',
  'plot superTrend()',
  'plot parabolicSar()',
  'plot klingerOscillator(34, 55)',
  'plot mcginleyDynamic(close, 14)',
  'plot kama(close, 10)',
  'plot fisher(14)',
  'plot choppiness(14)',
  'plot stdev(close, 20)\nplot stdErrorBands(close, 14, 2)',
  'plot wma(close, 14)\nplot cci(close, 20)',
  'plot cum(volume)\nplot (close cross_up ema(close, 21)) ? 1 : 0',
];
// palier 24 : 8 clones à params DÉCALÉS (aucun nœud partageable avec le mix ⇒ CSE neutre)
const CLONES8 = [
  'plot ema(close, 34)\nplot sma(close, 100)',
  'plot bollinger(close, 26, 2.5)',
  'plot rsi(close, 21)',
  'plot highest(high, 50)\nplot lowest(low, 50)',
  'plot aroon(25)',
  'plot stdev(close, 10)',
  'plot wma(close, 21)\nplot cci(close, 14)',
  'plot mcginleyDynamic(close, 21)',
];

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
function mkData(n) {
  const rnd = mulberry(0x93a1);
  const time = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n);
  const low = new Float64Array(n), close = new Float64Array(n), volume = new Float64Array(n);
  let px = 250;
  for (let i = 0; i < n; i++) {
    px = Math.max(1, px + (rnd() - 0.5) * 2 + Math.sin(i / 97) * 0.4);
    const o = px, c = Math.max(1, px + (rnd() - 0.5));
    time[i] = 1e9 + i * 60; open[i] = o; close[i] = c;
    high[i] = Math.max(o, c) + rnd(); low[i] = Math.max(0.5, Math.min(o, c) - rnd());
    volume[i] = 1000 + rnd() * 5000;
  }
  return { time, open, high, low, close, volume };
}
const median = (xs) => [...xs].sort((a, b) => a - b)[(xs.length - 1) >> 1];
const D = mkData(N);

function benchMod(mod) {
  const ts = [];
  for (let r = 0; r < RUNS + WARMUP; r++) {
    const t0 = performance.now();
    const run = mod.run(D);
    if (!run.ok) throw new Error('run : ' + run.error);
    const t1 = performance.now();
    if (r >= WARMUP) ts.push(((t1 - t0) * 1e6) / N);
  }
  return median(ts);
}

// ── ANCRE f64.add (différentiel de chaînes, patron cost-bench) ───────────────
// valide le run : réf. calibration 0.080 ns (M4, post-O4b 2026-07-10), bande stricte ±25 %
// ([0.060, 0.100] = 0.080·0.75..0.080·1.25) — hors bande = process aberrant (charge, P/E-core), JETER LE RUN ENTIER.
// RECALIBRÉE POST-O4b (2026-07-10 soir) : l'émission stepRange a changé la FORME du payload
// de l'ancre (72 adds chaînés dans UNE frame de boucle ~91 locals ⇒ coût marginal de l'add
// ×2 par pression regalloc V8) — pré-O4b 0.039 vs post-O4b 0.080 dos-à-dos, machine saine.
// Voir BENCH doc §0 (l'ancre se recalibre à CHAQUE changement d'émission qui touche sa forme).
function anchorNs() {
  const chain = (k) => { let s = 'a0 = close + 0.000001'; for (let i = 1; i < k; i++) s += `\na${i} = a${i - 1} + ${(i % 7) + 1}.000001`; return s + `\nplot a${k - 1}`; };
  const K_LO = 24, K_HI = 72;
  const tOf = (src) => {
    const c = compileDagWasm(dagOf(src), { capacity: N });
    if (!c.ok) throw new Error(c.error);
    return benchMod(c.mod);
  };
  return (tOf(chain(K_HI)) - tOf(chain(K_LO))) / (K_HI - K_LO);
}

// locals du step (X de la courbe de scaling) : dans un module mergé les fonctions sont
// anonymes ($0…) et step n'est PAS exporté — on prend la fonction au MAXIMUM de locals
// (le step domine par construction : tout l'état des kernels y transite).
function stepLocals(bytes) {
  const m = binaryen.readBinary(bytes);
  const wat = m.emitText();
  m.dispose();
  const starts = [...wat.matchAll(/\(func \$/g)].map((x) => x.index);
  let best = -1;
  for (let i = 0; i < starts.length; i++) {
    const body = wat.slice(starts[i], i + 1 < starts.length ? starts[i + 1] : wat.length);
    const locals = [...body.matchAll(/\(local /g)].length;
    if (locals > best) best = locals;
  }
  return best;
}

const rss0 = process.memoryUsage().rss;
console.log(`# flux-merged-bench — N=${N}, RUNS=${RUNS}+${WARMUP}, uptime(load1) ${os.loadavg()[0].toFixed(2)}`);
const anchor = anchorNs();
const anchorOk = anchor >= 0.060 && anchor <= 0.100;
console.log(`ancre f64.add : ${anchor.toFixed(3)} ns ${anchorOk ? '(saine)' : '⚠ ABERRANTE — JETER CE RUN'}`);

// ── spots mono (la table par script/famille) ─────────────────────────────────
console.log('\n## spots mono (ns/barre)');
const monos = [];
for (const src of MIX16) {
  const c = compileDagWasm(dagOf(src), { capacity: N });
  if (!c.ok) throw new Error(src.split('\n')[0] + ' → ' + c.error);
  const ns = benchMod(c.mod);
  monos.push(ns);
  console.log(`  ${src.split('\n')[0].padEnd(52)} ${ns.toFixed(2)}`);
}
const sumMono = monos.reduce((a, b) => a + b, 0);

// ── paliers co-actifs : 4 / 8 / 12 / 16 / 24 ────────────────────────────────
console.log('\n## paliers mergés (courbe de scaling)');
console.log('  scripts   ns/barre   ns/b/script   Σmonos    locals($step)   bytes     merge ms   compile+gate ms   gate-floor ms');
// palier 24 : mergeDags CAPPE à N_ACTIVE_MAX=16 (§7.3 — découverte de l'instrument : le
// « 24 co-actifs » du catalogue n'existe PAS par la voie mergée) ⇒ méga-script MONO-DAG
// (24 indicateurs dans UNE source, compileDagWasm) — sonde la pression de locals au-delà
// de 16 sans passer par le merge ; pipeline différent, étiqueté comme tel.
const tiers = [4, 8, 12, 16, 24];
const tierRows = [];
for (const count of tiers) {
  const mega = count > 16;
  const srcs = mega ? [[...MIX16, ...CLONES8].join('\n')] : MIX16.slice(0, count);
  const dags = srcs.map(dagOf);
  const tm0 = performance.now();
  const merged = mega ? { ok: true, dag: dags[0] } : mergeDags(dags);
  const tm1 = performance.now();
  if (!merged.ok) throw new Error('merge : ' + merged.error);
  const tc0 = performance.now();
  const c = mega ? compileDagWasm(dags[0], { capacity: N }) : compileMergedDagWasm(dags, { capacity: N });
  const tc1 = performance.now();
  if (!c.ok) throw new Error('compile mergé ' + count + ' : ' + c.error);
  // plancher de gate HORS-PIPELINE : 1 run wasm du corpus + 1 oracle interp du corpus
  // (borne BASSE de la part gate du pipeline — le vrai gate court ≥ ces deux jambes)
  const corpus = buildGateCorpus(200);
  const tg0 = performance.now();
  const gw = c.mod.run(corpus);
  const tg1 = performance.now();
  if (!gw.ok) throw new Error('gate-floor wasm : ' + gw.error);
  const go = runDag(merged.dag, corpus);
  const tg2 = performance.now();
  if (!go.ok) throw new Error('gate-floor interp : ' + go.error);
  const ns = benchMod(c.mod);
  const locals = stepLocals(c.mod.bytes);
  const sumM = mega ? NaN : monos.slice(0, count).reduce((a, b) => a + b, 0);
  const row = {
    count, mega, ns: +ns.toFixed(2), perScript: +(ns / count).toFixed(2),
    sumMonos: Number.isNaN(sumM) ? null : +sumM.toFixed(2),
    locals, bytes: c.mod.bytes.length,
    mergeMs: +(tm1 - tm0).toFixed(1), compileMs: +(tc1 - tc0).toFixed(1),
    gateFloorMs: +(tg1 - tg0 + (tg2 - tg1)).toFixed(1),
  };
  tierRows.push(row);
  console.log(`  ${(String(count) + (mega ? '†' : '')).padEnd(9)} ${ns.toFixed(2).padEnd(10)} ${(ns / count).toFixed(2).padEnd(13)} ${(Number.isNaN(sumM) ? '—' : sumM.toFixed(2)).padEnd(9)} ${String(locals).padEnd(15)} ${String(c.mod.bytes.length).padEnd(9)} ${String(row.mergeMs).padEnd(10)} ${String(row.compileMs).padEnd(17)} ${row.gateFloorMs}`);
}
console.log('  † = méga-script mono-dag (mergeDags cappe à N_active=16 §7.3 — pipeline compileDagWasm)');
const rss1 = process.memoryUsage().rss;

// ── variantes P1.6 sur le mergé-16 (BENCH-ONLY, jamais servies) ──────────────
// no-store : seam _sinkScratch (les stores de sinks visent UNE cellule fixe — arithmétique
// et canon intacts, spread write-allocate/RFO des colonnes mort) ; Δ = le prix des stores.
// no-state : synthétique STATELESS cu-apparié (chaîne mul+add calibrée à costOfDag(mergé))
// — le plancher arithmétique+boucle+sources+sinks sans AUCUN trafic d'état kernel.
function attachEmitted(emitted, dag) {
  const { layout } = emitted;
  const meta = {
    capacity: emitted.capacity, pages: layout.pages, totalBytes: layout.totalBytes,
    stateBytes: layout.stateBytes, barBase: layout.barBase, sinkColumnCount: layout.uniqueDeps.length,
    sinks: dag.sinks.map((k) => ({ s: k.s, label: k.label, kinds: k.kinds.map(() => null), names: k.names, colOffsets: k.deps.map((d) => layout.colBase.get(d)) })),
    ...(emitted.paramCells.length ? { paramCells: emitted.paramCells } : {}),
  };
  const a = attachCompiledFlux(emitted.bytes, meta);
  if (!a.ok) throw new Error('attache variante : ' + a.error);
  return a.mod;
}
const mRaw = mergeDags(MIX16.map(dagOf));
if (!mRaw.ok) throw new Error(mRaw.error);
const dagM = optimizeDag(mRaw.dag).dag;
const eN = emitDagWasm(dagM, { capacity: N });
if ('error' in eN) throw new Error(eN.error);
const eS = emitDagWasm(dagM, { capacity: N, _sinkScratch: true });
if ('error' in eS) throw new Error(eS.error);
const nsNormal = benchMod(attachEmitted(eN, dagM));
const nsScratch = benchMod(attachEmitted(eS, dagM));
// synthétique cu-apparié PARALLÈLE : 16 SCRIPTS-chaînes mul+add indépendants, compilés
// MERGÉS (même pipeline que le mix réel, budget de nœuds 16×MAX_NODES — un mono-dag
// plafonnait à ~30 % de la cible cu). Une chaîne unique serait latency-bound (dépendance
// sérielle) : 16 chaînes = l'OoO les recouvre comme il recouvre les kernels. Constante
// de tête DISTINCTE par chaîne (1.<c+1>00001) : zéro CSE inter-scripts possible.
const CHAINS = 16;
const chainScript = (c, k) => {
  const head = `1.${String(c + 1).padStart(2, '0')}00001`;
  const lines = [`b0 = close * ${head} + 0.0${String(c + 1).padStart(2, '0')}0001`];
  for (let i = 1; i < k; i++) lines.push(`b${i} = b${i - 1} * 1.0000001 + ${(i % 7) + 1}.000001`);
  lines.push(`plot b${k - 1}`);
  return lines.join('\n');
};
const synthDags = (k) => Array.from({ length: CHAINS }, (_, c) => dagOf(chainScript(c, k)));
const mergedCuOf = (k) => {
  const m2 = mergeDags(synthDags(k));
  if (!m2.ok) throw new Error('merge synthétique : ' + m2.error);
  return costOfDag(m2.dag);
};
const cuTarget = costOfDag(dagM);
const cuA = mergedCuOf(4), cuB = mergedCuOf(12);
const perK = (cuB - cuA) / 8, fixedCu = cuA - 4 * perK;
const kLinks = Math.min(480, Math.max(2, Math.round((cuTarget - fixedCu) / perK)));
const cSynth = compileMergedDagWasm(synthDags(kLinks), { capacity: N });
if (!cSynth.ok) throw new Error('compile synthétique : ' + cSynth.error);
const nsSynth = benchMod(cSynth.mod);
const synthCu = mergedCuOf(kLinks);
console.log('\n## variantes P1.6 (mergé-16, émission directe — jamais servies)');
console.log(`  normal (emitDagWasm)     : ${nsNormal.toFixed(2)} ns/barre`);
console.log(`  no-store (_sinkScratch)  : ${nsScratch.toFixed(2)} ns/barre   Δstores = ${(nsNormal - nsScratch).toFixed(2)}`);
console.log(`  no-state (synthétique)   : ${nsSynth.toFixed(2)} ns/barre   (${CHAINS} chaînes × ${kLinks} maillons MERGÉES, cu ${synthCu.toFixed(0)} ≈ cible ${cuTarget.toFixed(0)})`);

// re-run final du mergé-16 (stabilité intra-process) + RSS post-run
const c16 = compileMergedDagWasm(MIX16.map(dagOf), { capacity: N });
if (!c16.ok) throw new Error(c16.error);
const ns16b = benchMod(c16.mod);
const rss2 = process.memoryUsage().rss;

const t16 = tierRows.find((r) => r.count === 16);
console.log(`\nmergé-16 : ${t16.ns} ns/barre (re-run frais ${ns16b.toFixed(2)}) ; Σ monos ${sumMono.toFixed(2)} ; ratio mergé/Σ ${(t16.ns / sumMono).toFixed(3)}`);
console.log(`RSS : baseline ${(rss0 / 1e6).toFixed(0)} Mo → post-paliers ${(rss1 / 1e6).toFixed(0)} Mo → post-run ${(rss2 / 1e6).toFixed(0)} Mo`);
// VALIDITÉ FIN DE RUN (recalibration M4, 2026-07-10) : l'ancre chaîne-différentielle
// VIEILLIT intra-process sur M4 (~0.045 frais → ~0.108 fin de bench, reproductible ±3 % ;
// settle 2.5 s AGGRAVE à ~0.24, gc() sans effet — état d'ordonnancement durable
// post-burn, pas des threads de fond ni du garbage). Le PAYLOAD, lui, est immune : sur
// 11 runs full, merged16 231.1–235.8 (±1 %) pendant que les ancres variaient 3×. Une
// bande absolue de fin est donc infixable (la valeur vieillie dépend du workload de
// l'instrument) — la validité fin de run est portée par le DRIFT-CHECK PAYLOAD :
// merged16Rerun (re-run frais en fin de process) ≤ ±3 % du merged16 mesuré en palier.
// L'ancre FIN reste imprimée à titre DIAGNOSTIC (elle ne gate plus).
const anchorEnd = anchorNs();
const drift = Math.abs(ns16b - t16.ns) / t16.ns;
const driftOk = drift <= 0.03;
const bothOk = anchorOk && driftOk;
console.log(`ancre f64.add FIN : ${anchorEnd.toFixed(3)} ns (diagnostic — vieillissement process attendu sur M4)`);
console.log(`drift payload mergé-16 : ${(drift * 100).toFixed(2)} % ${driftOk ? '(≤3 % — run VALIDE)' : '⚠ >3 % — DRIFT INTRA-RUN, JETER CE RUN'}`);
console.log(`\nSUMMARY ${JSON.stringify({ n: N, runs: RUNS, anchor: +anchor.toFixed(3), anchorEnd: +anchorEnd.toFixed(3), anchorOk: bothOk, driftPct: +(drift * 100).toFixed(2), merged16: t16.ns, merged16Rerun: +ns16b.toFixed(2), sumMonos: +sumMono.toFixed(2), variants: { normal: +nsNormal.toFixed(2), noStore: +nsScratch.toFixed(2), synthCuMatched: +nsSynth.toFixed(2), synthLinks: kLinks, synthCu: +synthCu.toFixed(0), cuTarget: +cuTarget.toFixed(0) }, tiers: tierRows, rssMb: [rss0, rss1, rss2].map((x) => Math.round(x / 1e6)) })}`);
