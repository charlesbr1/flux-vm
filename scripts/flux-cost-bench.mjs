// scripts/flux-cost-bench.mjs — calibration du MODÈLE DE COÛT M3a (design optimiseur §9.5).
//
// OUTIL MANUEL, jamais en CI : mesure le coût par-barre de chaque op/kernel du langage sur
// le moteur WASM RÉEL (optLevel 0 — correspondance 1:1 nœud↔émission), en DIFFÉRENTIEL de
// deux longueurs de chaîne (K_HI − K_LO maillons) pour éliminer tout coût fixe (appel step,
// boucle, sinks, sources). Unité : cu = coût / coût(f64.add mesuré ici). Sortie = la table
// TS prête à coller dans flux/lang/cost.ts (la table y est FIGÉE avec provenance ; une
// re-calibration est un diff relu de cette table).
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types \
//     scripts/flux-cost-bench.mjs [--probe]
//
// --probe : compile 1 programme par famille et rapporte ok/diagnostic (validation syntaxe).

import { parseFlux } from '../src/flux/lang/parse.ts';
import { lowerProgram } from '../src/flux/lang/ast.ts';
import { inferProgram } from '../src/flux/lang/infer.ts';
import { lowerToDag } from '../src/flux/lang/dag.ts';
import { compileDagWasm } from '../src/flux/lang/wasm.ts';

const N_BARS = 50_000;
const RUNS = 9;      // médiane
const WARMUP = 2;    // runs jetés (JIT)
const K_LO = 24, K_HI = 72;       // maillons ops élémentaires (différentiel 48)
const KK_LO = 6, KK_HI = 18;      // maillons kernels (différentiel 12)

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  if (errors.length) return { err: 'parse : ' + errors[0].message };
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  const bad = inf.diagnostics.find((d) => d.severity === 'error');
  if (bad) return { err: 'infer : ' + bad.message };
  const res = lowerToDag(prog, inf);
  if (!res.dag) return { err: 'lower : ' + JSON.stringify(res.unsupported) };
  return { dag: res.dag };
}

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
const DATA = mkData(N_BARS);

/** temps médian (ms) d'un run batch complet du programme, optLevel 0. */
function timeOf(src, label) {
  const d = dagOf(src);
  if (d.err) throw new Error(`${label} : ${d.err}\n--- source:\n${src.split('\n').slice(0, 3).join('\n')}…`);
  const c = compileDagWasm(d.dag, { capacity: N_BARS, optLevel: 0 });
  if (!c.ok) throw new Error(`${label} : compile — ${c.error}`);
  const ts = [];
  for (let r = 0; r < RUNS + WARMUP; r++) {
    c.mod.reset();
    const t0 = performance.now();
    const st = c.mod.run(DATA);
    const t1 = performance.now();
    if (st && st.ok === false) throw new Error(`${label} : run — ${st.error}`);
    if (r >= WARMUP) ts.push(t1 - t0);
  }
  ts.sort((a, b) => a - b);
  return ts[(ts.length - 1) >> 1];
}

/** chaîne p1..pK où chaque maillon est mk(prev) ; head optionnel avant, `first` = valeur
 * initiale de prev ('close', ou 's0' pour les chaînes en dimension signal). */
function chain(K, mk, head = '', first = 'close') {
  const L = [head];
  let prev = first;
  for (let k = 1; k <= K; k++) { L.push(`p${k} = ${mk(prev, k)}`); prev = `p${k}`; }
  L.push(`plot ${prev}`);
  return L.filter(Boolean).join('\n');
}

/** coût ns/maillon/barre par différentiel K_HI−K_LO. */
function linkCost(fam, label, lo = K_LO, hi = K_HI) {
  const [, mk, opts] = fam;
  const tLo = timeOf(chain(lo, mk, opts?.head, opts?.first), label + ':lo');
  const tHi = timeOf(chain(hi, mk, opts?.head, opts?.first), label + ':hi');
  return Math.max(0, ((tHi - tLo) * 1e6) / ((hi - lo) * N_BARS)); // ns
}

// ── familles ────────────────────────────────────────────────────────────────
// [nom, mkMaillon, {minus?: maillon de base soustrait ; head?/first?: chaîne signal}]
// dimensions : signal+price interdit ⇒ les ops à sortie signal chaînent EN signal
// (not/logic) ou repassent en price via le ternaire (cmp/cross, minus select).
const SIG = { head: 's0 = close > open', first: 's0' };
const FAMILIES = [
  ['bin:+', (p) => `${p} + close`],
  ['bin:-', (p) => `${p} - close`],
  ['bin:*', (p) => `${p} * close`],
  ['bin:/', (p) => `${p} / close`],
  ['bin:%', (p) => `(${p} % close) + ${p}`, { minus: 'bin:+' }],
  ['neg', (p) => `-(${p})`],
  ['select', (p) => `s0 ? ${p} : close`, { head: 's0 = close > open' }],
  ['cmp', (p) => `(${p} > close) ? ${p} : close`, { minus: 'select' }],
  ['cross', (p) => `(${p} cross_up close) ? ${p} : close`, { minus: 'select' }],
  ['not', (p) => `not ${p}`, SIG],
  ['logic', (p) => `${p} and s0`, SIG],
  ['nz', (p) => `nz(${p}, close)`],
  ['delay', (p) => `${p}[3]`],
  ['math:abs', (p) => `math.abs(${p})`],
  ['math:floor', (p) => `math.floor(${p})`],
  ['math:ceil', (p) => `math.ceil(${p})`],
  ['math:round', (p) => `math.round(${p})`],
  ['math:sqrt', (p) => `math.sqrt(math.abs(${p}))`, { minus: 'math:abs' }],
  ['math:log', (p) => `math.log(math.abs(${p}) + 1)`, { minus: 'math:abs+1' }],
  ['math:exp', (p) => `math.exp((${p}) % 3)`, { minus: 'mod3' }],
  ['math:sin', (p) => `math.sin(${p})`],
  ['math:cos', (p) => `math.cos(${p})`],
  ['math:tan', (p) => `math.tan(${p})`],
  ['math:atan', (p) => `math.atan(${p})`],
  ['math:atan2', (p) => `math.atan2(${p}, close)`],
  ['math:pow', (p) => `math.pow(math.abs(${p}), 0.5)`, { minus: 'math:abs' }],
  ['math:min', (p) => `math.min(${p}, close)`],
  ['math:max', (p) => `math.max(${p}, close)`],
];
// maillons de soustraction auxiliaires (mesurés une fois)
const AUX = {
  'math:abs+1': (p) => `math.abs(${p}) + 1`,
  'mod3': (p) => `(${p}) % 3`,
};

const KERNELS_1P = ['ema', 'smma', 'sma', 'wma', 'cci', 'rsi', 'stdev', 'sum', 'change', 'highest', 'lowest'];
const PERIODS = [5, 50, 200];

// ── kernels NEUFS (catalogue E1/E2 §, ids = op de dag.ts, PAS forcément le nom builtin) ──────
// (1) CHAÎNABLES mono-série à période — même différentiel de chaîne que KERNELS_1P, mais benché
//     aux périodes NEW_PERIODS {14,56} (2 points ⇒ pente b) au lieu de {5,50,200}. `id` = op-id
//     émis (mcginleyDynamic/kdjs/alma/…), `call` = nom builtin appelé (identiques ici).
const NEW_PERIODS = [14, 56];
const KERNELS_NEW_1P = [
  // [op-id (clé de sortie), nom builtin appelé, période valide]
  ['kdjs', 'kdjs'],                       // récurrence O(1) KDJ (seed 50)
  ['aroonup', 'aroonup'],                 // scan O(p)/barre + argmax (classe hilo)
  ['aroondown', 'aroondown'],
  ['mcginleyDynamic', 'mcginleyDynamic'], // récurrence O(1) + feedback denom
  ['percentrank', 'percentrank'],         // scan O(p)/barre (classe hilo)
  ['stderr', 'stderr'],                   // 2 scans O(p)/barre (classe cci)
  ['alma', 'alma'],                       // dot O(p)/barre fenêtre-de-poids (classe wma)
  ['hammingMa', 'hammingMa'],             // même codegen codegen winw que alma (période ≥ 2)
];
// (2) CHAÎNABLES mono-série SANS période (state O(1) ⇒ b = 0, un seul point) — call form id(prev).
const KERNELS_NEW_NOP = [
  ['fisherv', 'fisherv'],   // récurrence O(1) + clamp (fisher §8)
  ['iirhalf', 'iirhalf'],   // récurrence O(1) triviale y=0.5x+0.5y₁ (fisher §8)
  ['streak', 'streak'],     // run-length O(1) comparaisons pures (connorsRsi §9)
];
// emadaptive : chaînable mais 2e arg = SÉRIE alpha ⇒ chaîne emadaptive(emadaptive(x,a),a) avec
// `a` const-like calculée UNE fois hors chaîne (CSE-partagée) — le différentiel isole le kernel.
const EMADAPTIVE_ALPHA = 'rsi(close, 14) / 100';

// (3) NON-chaînables SOURCELESS — différentiel PARALLÈLE : K instances à params DISTINCTS,
//     repliées par une somme (plot Σ instᵢ). Les srcNodes/compos communs sont CSE-partagés ;
//     chaque instance ajoute son nœud kernel + qq nœuds « overhead » connus soustraits via
//     OP_COST (mesuré dans CE run). `overhead` = liste de clés OP_COST à retrancher PAR instance
//     ajoutée (au-delà du kernel lui-même), incluant le bin:+ du repli et la proj éventuelle.
const SP_LO = 6, SP_HI = 18; // # instances parallèles (différentiel 12, ≡ KK)
const KERNELS_SOURCELESS = [
  {
    id: 'psar', // parabolicSar(start?, inc?, max?) → kernel psar (H/L) + 1 const distinct (start)
    inst: (k) => `parabolicSar(${(0.02 + k * 1e-6).toFixed(9)}, 0.02, 0.2)`,
    // par instance ajoutée : 1 const(start distinct) + 1 bin:+ (repli somme). inc/max/H/L = CSE.
    overhead: ['const', 'bin:+'],
  },
  {
    id: 'supertrend', // superTrend(10, mult distinct).st → kernel supertrend + compo mult·atr
    inst: (k) => `superTrend(10, ${(3 + k * 1e-3).toFixed(6)}).st`,
    // par instance ajoutée : const(mult) + bin:* (mult·atr) + bin:- (up) + bin:+ (dn) + proj(.st)
    // + bin:+ (repli somme). atr=smma(tr,10) & hl2 = CSE (période 10 FIXE). ⇒ 2× bin:+.
    overhead: ['const', 'bin:*', 'bin:-', 'bin:+', 'proj', 'bin:+'],
  },
];
// kvf (klingerOscillator §10) : kvf(hlcSum, dm, volume) est SANS params et ses 3 entrées sont
// FIXES (H+L+C, H−L, volume) ⇒ CSE le partage TOUJOURS, quelles que soient les instances (seuls
// les ema aval varient). kvf N'EST PAS isolable par différentiel parallèle. Estimation classe-
// supertrend +~10 % (state 4 vs 3) — voir sortie « caveats ».

function kernelChain(id, P, K) {
  return chain(K, (p) => (P === null ? `${id}(${p})` : `${id}(${p}, ${P})`));
}
function kernelCost(id, P, lo = KK_LO, hi = KK_HI) {
  const tLo = timeOf(kernelChain(id, P, lo), `${id}@${P}:lo`);
  const tHi = timeOf(kernelChain(id, P, hi), `${id}@${P}:hi`);
  return Math.max(0, ((tHi - tLo) * 1e6) / ((hi - lo) * N_BARS));
}

/** différentiel PARALLÈLE : coût ns/barre d'UNE instance sourceless ajoutée (kernel + overhead). */
function parallelCost(inst, lo = SP_LO, hi = SP_HI) {
  const build = (K) => {
    const L = [];
    for (let k = 1; k <= K; k++) L.push(`i${k} = ${inst(k)}`);
    L.push(`plot ${Array.from({ length: K }, (_, k) => `i${k + 1}`).join(' + ')}`);
    return L.join('\n');
  };
  const tLo = timeOf(build(lo), 'par:lo'), tHi = timeOf(build(hi), 'par:hi');
  return Math.max(0, ((tHi - tLo) * 1e6) / ((hi - lo) * N_BARS)); // ns brut/instance (kernel+overhead)
}

/** chaîne emadaptive avec `a` (série alpha const-like) posée UNE fois en tête ⇒ CSE-partagée. */
function emadaptiveChain(K) {
  return chain(K, (p) => `emadaptive(${p}, a)`, `a = ${EMADAPTIVE_ALPHA}`, 'close');
}
function emadaptiveCost(lo = KK_LO, hi = KK_HI) {
  const tLo = timeOf(emadaptiveChain(lo), 'emadaptive:lo'), tHi = timeOf(emadaptiveChain(hi), 'emadaptive:hi');
  return Math.max(0, ((tHi - tLo) * 1e6) / ((hi - lo) * N_BARS));
}

// ── probe ───────────────────────────────────────────────────────────────────
if (process.argv.includes('--probe')) {
  let fail = 0;
  for (const [name, mk, opts] of FAMILIES) {
    const d = dagOf(chain(2, mk, opts?.head, opts?.first));
    console.log(d.err ? `✖ ${name} — ${d.err}` : `✓ ${name}`);
    if (d.err) fail++;
  }
  for (const id of KERNELS_1P) {
    const d = dagOf(kernelChain(id, 5, 2));
    console.log(d.err ? `✖ kernel:${id} — ${d.err}` : `✓ kernel:${id}`);
    if (d.err) fail++;
  }
  for (const [id, call] of KERNELS_NEW_1P) {
    const d = dagOf(kernelChain(call, NEW_PERIODS[0], 2));
    console.log(d.err ? `✖ kernel:${id} — ${d.err}` : `✓ kernel:${id} (neuf, p${NEW_PERIODS[0]})`);
    if (d.err) fail++;
  }
  for (const [id, call] of KERNELS_NEW_NOP) {
    const d = dagOf(kernelChain(call, null, 2));
    console.log(d.err ? `✖ kernel:${id} — ${d.err}` : `✓ kernel:${id} (neuf, sans période)`);
    if (d.err) fail++;
  }
  {
    const d = dagOf(emadaptiveChain(2));
    console.log(d.err ? `✖ kernel:emadaptive — ${d.err}` : `✓ kernel:emadaptive (neuf, chaîne α)`);
    if (d.err) fail++;
  }
  for (const s of KERNELS_SOURCELESS) {
    const src = `i1 = ${s.inst(1)}\ni2 = ${s.inst(2)}\nplot i1 + i2`;
    const d = dagOf(src);
    console.log(d.err ? `✖ kernel:${s.id} — ${d.err}` : `✓ kernel:${s.id} (neuf, sourceless //)`);
    if (d.err) fail++;
  }
  for (const [name, src] of [
    ['macd', 'm1 = macd(close)\nm2 = macd(m1.macd)\nplot m2.hist'],
    ['bollinger', 'b1 = bollinger(close, 20)\nb2 = bollinger(b1.middle, 20)\nplot b2.upper'],
    ['cum', 'c1 = cum(close)\nc2 = cum(c1)\nplot c2'],
  ]) {
    const d = dagOf(src);
    console.log(d.err ? `✖ ${name} — ${d.err}` : `✓ ${name}`);
    if (d.err) fail++;
  }
  process.exit(fail ? 1 : 0);
}

// ── calibration complète ────────────────────────────────────────────────────
console.log(`# bench M3a — ${N_BARS} barres, médiane de ${RUNS} runs (−${WARMUP} warmup), différentiel K=${K_LO}→${K_HI} (kernels ${KK_LO}→${KK_HI})`);
const ns = new Map(); // name → ns/maillon/barre (brut, avant soustraction composite)
for (const fam of FAMILIES) ns.set(fam[0], linkCost(fam, fam[0]));
for (const [name, mk] of Object.entries(AUX)) ns.set(name, linkCost([name, mk], name));

const nsAdd = ns.get('bin:+');
if (!nsAdd || nsAdd <= 0) throw new Error(`unité add non mesurable (${nsAdd} ns) — machine trop bruyante ?`);
const cuOf = (raw, minus) => Math.max(0.5, (raw - (minus ? ns.get(minus) ?? 0 : 0)) / nsAdd);

const CU = new Map();
for (const [name, , opts] of FAMILIES) CU.set(name, cuOf(ns.get(name), opts?.minus));

console.log('\n## ops (cu, 1 cu = f64.add)');
for (const [name] of FAMILIES) console.log(`${name.padEnd(12)} ${CU.get(name).toFixed(1).padStart(7)}  (${ns.get(name).toFixed(2)} ns brut)`);

console.log('\n## kernels — affine a + b·p (mesuré p ∈ {5,50,200})');
const KTAB = new Map();
for (const id of [...KERNELS_1P]) {
  const t = PERIODS.map((P) => kernelCost(id, P));
  const b = (t[2] - t[0]) / (PERIODS[2] - PERIODS[0]); // pente ns/p
  const a5 = t[0] - b * PERIODS[0];
  const noSlope = b * PERIODS[2] < 0.05 * Math.max(t[0], 1e-9); // seuil 5%
  const A = Math.max(0.5, (noSlope ? (t[0] + t[1] + t[2]) / 3 : a5) / nsAdd);
  const B = noSlope ? 0 : Math.max(0, b / nsAdd);
  KTAB.set(id, { a: A, b: B });
  console.log(`${id.padEnd(10)} p5=${t[0].toFixed(2)}ns p50=${t[1].toFixed(2)}ns p200=${t[2].toFixed(2)}ns → a=${A.toFixed(1)} b=${B.toFixed(3)}${noSlope ? ' (pente<5% ⇒ 0)' : ''}`);
}

// ── kernels NEUFS ────────────────────────────────────────────────────────────
// cu d'une clé « overhead » : bins mesurés (CU) ; const/proj/input/src = 1 par convention de
// la table de sortie (le différentiel ne les isole pas — coût fixe planché à 1).
const cuOfKey = (k) => (CU.has(k) ? CU.get(k) : 1);

console.log(`\n## kernels NEUFS chaînables à période — affine a + b·p (mesuré p ∈ {${NEW_PERIODS.join(',')}})`);
for (const [id, call] of KERNELS_NEW_1P) {
  const [P0, P1] = NEW_PERIODS;
  const t0 = kernelCost(call, P0), t1 = kernelCost(call, P1);
  const b = (t1 - t0) / (P1 - P0); // pente ns/p (2 points)
  const a0 = t0 - b * P0;
  const noSlope = b * P1 < 0.05 * Math.max(t0, 1e-9); // même seuil 5% que O(1)-amorti
  const A = Math.max(0.5, (noSlope ? (t0 + t1) / 2 : a0) / nsAdd);
  const B = noSlope ? 0 : Math.max(0, b / nsAdd);
  KTAB.set(id, { a: A, b: B });
  console.log(`${id.padEnd(16)} p${P0}=${t0.toFixed(2)}ns p${P1}=${t1.toFixed(2)}ns → a=${A.toFixed(1)} b=${B.toFixed(3)}${noSlope ? ' (pente<5% ⇒ 0)' : ''}`);
}

console.log('\n## kernels NEUFS chaînables SANS période (O(1) ⇒ b=0)');
for (const [id, call] of KERNELS_NEW_NOP) {
  const t = kernelCost(call, null);
  const A = Math.max(0.5, t / nsAdd);
  KTAB.set(id, { a: A, b: 0 });
  console.log(`${id.padEnd(16)} ${t.toFixed(2)}ns → a=${A.toFixed(1)} b=0`);
}
{
  const t = emadaptiveCost();
  const A = Math.max(0.5, t / nsAdd);
  KTAB.set('emadaptive', { a: A, b: 0 });
  console.log(`${'emadaptive'.padEnd(16)} ${t.toFixed(2)}ns → a=${A.toFixed(1)} b=0 (2e arg = série α CSE-partagée)`);
}

console.log('\n## kernels NEUFS SOURCELESS — différentiel PARALLÈLE (overhead soustrait via OP_COST)');
for (const s of KERNELS_SOURCELESS) {
  const rawNs = parallelCost(s.inst);          // ns/instance = kernel + overhead
  const rawCu = rawNs / nsAdd;
  const ohCu = s.overhead.reduce((acc, k) => acc + cuOfKey(k), 0); // cu overhead/instance
  const A = Math.max(0.5, rawCu - ohCu);
  KTAB.set(s.id, { a: A, b: 0 });
  console.log(`${s.id.padEnd(16)} ${rawNs.toFixed(2)}ns/inst (${rawCu.toFixed(1)}cu brut − ${ohCu.toFixed(1)}cu overhead [${s.overhead.join('+')}]) → a=${A.toFixed(1)} b=0`);
}
// kvf : NON-isolable (CSE partage l'unique nœud). Estimation = classe supertrend × 1.1 (state 4/3).
{
  const st = KTAB.get('supertrend');
  const A = st ? Math.max(0.5, Math.round(st.a * 1.1 * 10) / 10) : 22;
  KTAB.set('kvf', { a: A, b: 0 });
  console.log(`${'kvf'.padEnd(16)} NON-MESURÉ (CSE partage l'unique nœud, params → ema aval seulement) → a=${A.toFixed(1)} b=0 [≈ supertrend×1.1, state 4 vs 3]`);
}

// records (macd fixe 12/26/9 ; bollinger période param) + cum
{
  const macdSrc = (K) => chain(K, (p) => `macd(${p}).macd`); // record ⇒ proj pour chaîner
  const tMlo = timeOf(macdSrc(KK_LO), 'macd:lo'), tMhi = timeOf(macdSrc(KK_HI), 'macd:hi');
  const tM = Math.max(0, ((tMhi - tMlo) * 1e6) / ((KK_HI - KK_LO) * N_BARS));
  KTAB.set('macd', { a: Math.max(0.5, tM / nsAdd), b: 0 });
  console.log(`macd       ${tM.toFixed(2)}ns → a=${KTAB.get('macd').a.toFixed(1)} b=0 (périodes fixes 12/26/9)`);
  const tB = PERIODS.map((P) => {
    const mk = (p) => `bollinger(${p}, ${P})`; // proj .middle pour chaîner
    const src = (K) => chain(K, (pp, k) => `bollinger(${pp}, ${P}).middle`);
    const tLo = timeOf(src(KK_LO), `boll@${P}:lo`), tHi = timeOf(src(KK_HI), `boll@${P}:hi`);
    return Math.max(0, ((tHi - tLo) * 1e6) / ((KK_HI - KK_LO) * N_BARS));
  });
  const b = (tB[2] - tB[0]) / 195, a5 = tB[0] - b * 5;
  const noSlope = b * 200 < 0.05 * Math.max(tB[0], 1e-9);
  KTAB.set('bollinger', { a: Math.max(0.5, (noSlope ? (tB[0] + tB[1] + tB[2]) / 3 : a5) / nsAdd), b: noSlope ? 0 : Math.max(0, b / nsAdd) });
  console.log(`bollinger  p5=${tB[0].toFixed(2)} p50=${tB[1].toFixed(2)} p200=${tB[2].toFixed(2)}ns → a=${KTAB.get('bollinger').a.toFixed(1)} b=${KTAB.get('bollinger').b.toFixed(3)}`);
  const tC = linkCost(['cum', (p) => `cum(${p})`], 'cum', KK_LO, KK_HI);
  KTAB.set('cum', { a: Math.max(0.5, tC / nsAdd), b: 0 });
  console.log(`cum        ${tC.toFixed(2)}ns → a=${KTAB.get('cum').a.toFixed(1)} b=0`);
}

// ── sortie TS prête à coller ────────────────────────────────────────────────
const r1 = (x) => Math.round(x * 10) / 10;
const r3 = (x) => Math.round(x * 1000) / 1000;
console.log('\n// ══ TABLE À COLLER DANS flux/lang/cost.ts ══');
console.log(`// calibrée ${new Date().toISOString().slice(0, 10)} — node ${process.version}, ${process.platform}/${process.arch}, ${N_BARS} barres, médiane ${RUNS} runs, différentiel de chaînes (scripts/flux-cost-bench.mjs)`);
console.log(`// unité : 1 cu ≡ f64.add émis (${nsAdd.toFixed(2)} ns sur la machine de calibration)`);
const opLine = (k) => `  '${k}': ${r1(CU.get(k))},`;
console.log('export const OP_COST: Record<string, number> = {');
for (const [name] of FAMILIES) console.log(opLine(name));
console.log("  'src': 1, 'const': 1, 'input': 1, 'proj': 1,");
console.log('};');
console.log('export const KERNEL_COST: Record<string, { a: number; b: number }> = {');
for (const [id, { a, b }] of KTAB) console.log(`  ${id}: { a: ${r1(a)}, b: ${r3(b)} },`);
console.log('};');
