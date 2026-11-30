// flux-final-bench.mjs — BENCH FINAL représentatif : TS ≡ interpréteur ≡ wasm compilé.
// Plan d'exécution : docs/DESIGN-flux-final-bench.md (owner-ask 2026-07-11). Rapport
// officiel : BENCH-flux-instruments-baseline §8 (un run MANUEL protocole BENCH §0).
//
// LOIS (§1 du design, héritées de la campagne) :
//   1. PARE-FEU BYTE avant chrono — mode --verify : exécute TOUTES les égalités u64
//      par barre, ZÉRO chrono ; OBLIGATOIRE vert avant tout run publiable. Chaque
//      paire porte son statut : 'byte' | 'divergence-documentée' | 'illustrative'.
//   2. Protocole d'ancre BENCH §0 : sonde d'ancre embarquée (bande M4 [0.060, 0.100]),
//      drift payload ≤ 3 %, run flaggé = JETÉ. Médiane de runs pour les titres.
//   3. Symétrie des jambes : mêmes Float64Array, sorties PUITSÉES (checksum accumulé),
//      warmup ≥ 3 passes partout (TS et interp sont AUSSI du V8-jitté).
//   4. Régimes jamais mélangés : compile+gate = axe séparé (S4, table dédiée).
//   5. Instrument COMMITTÉ, sections re-jouables isolément (--suite), base-vs-tip en
//      en-tête : le point « pré-U » du S1 s'obtient par worktree détaché au tip pré-U
//      (patron loi 5), dos-à-dos même machine — jamais un run historique recyclé.
//   6. ALGORITHME IDENTIQUE des deux côtés (owner) : la jambe TS = les kernels de
//      l'interp APPELÉS EN DIRECT (kSma, kEma, kExtremum… exportés d'interp.ts à
//      l'ouverture de la tâche — source PARTAGÉE, littéralement le même code) ; la
//      lib src/indicators (Float32Array) va en « divergence-documentée », jamais un
//      titre. Toute ligne à algorithme différent = 'illustrative'.
//
// Usage :
//   node --experimental-strip-types scripts/flux-final-bench.mjs <worktree> --verify
//   node --experimental-strip-types scripts/flux-final-bench.mjs <worktree> --suite algos
//   suites : kernels | composites | algos | regimes   (défaut : algos — la S3)
//   --json : sortie machine ; --n <barres> (défaut 100000)
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const [, , WT, ...ARGV] = process.argv;
if (!WT) { console.error('usage: node flux-final-bench.mjs <worktree> [--verify] [--suite kernels|composites|algos|regimes] [--n N] [--json]'); process.exit(2); }
const has = (f) => ARGV.includes(f);
const argOf = (k, d) => { const i = ARGV.indexOf(k); return i >= 0 ? ARGV[i + 1] : d; };
const VERIFY = has('--verify');
const SUITE = argOf('--suite', 'algos');
const N = Number(argOf('--n', 100_000));
const JSON_OUT = has('--json');

const L = (p) => import(pathToFileURL(path.join(WT, p)).href);
const { parseFlux } = await L('src/flux/lang/parse.ts');
const { lowerProgram } = await L('src/flux/lang/ast.ts');
const { inferProgram } = await L('src/flux/lang/infer.ts');
const { lowerToDag } = await L('src/flux/lang/dag.ts');
const { runDag } = await L('src/flux/lang/interp.ts');
const interpKernels = await L('src/flux/lang/interp.ts'); // kSma/kEma/kExtremum… (exportés à l'ouverture)
const { makeLive } = await L('src/flux/lang/interp-live.ts');
const { compileDagWasm } = await L('src/flux/lang/wasm.ts');
const cost = await L('src/flux/lang/cost.ts'); // S1 sous-produit : cu prédit (KERNEL_COST) vs mesuré
const { almaWeights, hammingWeights } = await L('src/flux/lang/kernel-weights.ts'); // tables partagées (E2) — jambe TS winw
const { detLog } = await L('src/indicators/lib/det-math.ts'); // math 'log' DET-ROUTÉ (fisher) — même fn que l'interp
// STEPPERS NATIFS (src/indicators/lib/live) : le chemin LIVE du produit pour les indicateurs
// natifs — c'est EXACTEMENT ce qu'engine-core exécute (`sp.step(st, close(b, i))`). C'est donc
// la contrepartie TS pertinente du streaming : le produit choisit, PAR indicateur, entre ce
// stepper natif et l'`advance` du module wasm flux. NB : le natif travaille en f32 (constat (a)
// du design) ⇒ ses valeurs divergent LÉGITIMEMENT du flux f64 : statut 'divergence-documentée',
// jamais dans le pare-feu byte (qui reste wasm ≡ interp ≡ batch, les 3 moteurs flux).
const { emaStepper, rsiStepper } = await L('src/indicators/lib/live/steppers.ts');

// ── données : walk mulberry PROPRE (loi 1 : le perf-corpus est FINI — l'hostile reste
//    le corpus de CORRECTION, il vit dans les suites de tests, pas ici) ──
const mulberry = (s) => { let a = s >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; };
function mkData(n, seed = 77) {
  const rnd = mulberry(seed);
  const time = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n), low = new Float64Array(n), close = new Float64Array(n), volume = new Float64Array(n);
  let p = 4321.5;
  for (let i = 0; i < n; i++) { const o = p; p = Math.max(0.5, p * (1 + (rnd() - 0.5) * 0.02)); open[i] = o; close[i] = p; high[i] = Math.max(o, p) + rnd(); low[i] = Math.min(o, p) - rnd(); volume[i] = 100 + rnd() * 900; time[i] = 1700000000 + i * 60; }
  return { time, open, high, low, close, volume };
}

// ── ancre : la SONDE COMMITTÉE fait foi (protocole BENCH §0 — jamais une réplique
//    inline : la calibration de la bande [0.060, 0.100] appartient à flux-anchor-probe,
//    exit 0 = en bande ; leçon du squelette : une formule maison lisait 0.52) ──
import { spawnSync } from 'node:child_process';
function anchorProbe() {
  const r = spawnSync(process.execPath, [path.join(WT, 'scripts/flux-anchor-probe.mjs')], { encoding: 'utf8', timeout: 120_000 });
  const m = /ancre ([0-9.]+)/.exec(r.stdout + r.stderr);
  return { ns: m ? Number(m[1]) : NaN, ok: r.status === 0 };
}

// ── harnais commun : chrono médiane + checksum puitsé (anti-DCE, loi 3) ──
const median = (xs) => [...xs].sort((a, b) => a - b)[(xs.length - 1) >> 1];
let SINK = 0; // checksum global — imprimé en fin (aucune jambe ne peut être DCE)
function bench(fn, runs = 7, warmups = 3, nBars = N) {
  for (let w = 0; w < warmups; w++) SINK += fn();
  const ts = [];
  for (let r = 0; r < runs; r++) { const t0 = performance.now(); SINK += fn(); const t1 = performance.now(); ts.push(((t1 - t0) * 1e6) / nBars); }
  return median(ts);
}
const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
function byteEqual(a, b) {
  if (a.length !== b.length) return { ok: false, at: -1 };
  const ua = u64(a), ub = u64(b);
  for (let i = 0; i < ua.length; i++) if (ua[i] !== ub[i]) return { ok: false, at: i };
  return { ok: true, at: -1 };
}
const checksum = (col) => { let s = 0; for (let i = 0; i < col.length; i++) { const v = col[i]; if (v === v) s += v; } return s; };

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  if (errors.length) throw new Error('syntaxe: ' + src.split('\n')[0]);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  if (inf.diagnostics.some((d) => d.severity === 'error')) throw new Error('infer: ' + src);
  return lowerToDag(prog, inf).dag;
}
function compileConst(src, cap = N) {
  const c = compileDagWasm(dagOf(src), { capacity: cap });
  if (!c.ok) throw new Error(src + ' → ' + c.error);
  return c.mod;
}

// ════ S3 — PATTERNS ALGORITHMIQUES 1:1 (première tranche verticale : P1, P2, P3) ════
// Chaque pattern : { name, statut, flux (source), ts(D) → Float64Array (LOI 6 : les
// kernels d'interp EN DIRECT — source partagée), sinkIdx }. Le pare-feu compare
// TS ↔ interp(runDag) ↔ wasm-const à l'octet.
const S3 = [
  {
    name: 'P1 réduction fenêtrée (sma 20)', statut: 'byte',
    flux: 'plot sma(close, 20)',
    ts: (D) => { const out = new Float64Array(D.close.length); interpKernels.kSma(D.close, 20, out); return out; },
  },
  {
    name: 'P2 récurrence stateful (cascade ema 12→26→9)', statut: 'byte',
    flux: 'e1 = ema(close, 12)\ne2 = ema(e1, 26)\nplot ema(e2, 9)',
    ts: (D) => {
      const n = D.close.length;
      const a = new Float64Array(n), b = new Float64Array(n), c = new Float64Array(n);
      interpKernels.kEma(D.close, 12, a); interpKernels.kEma(a, 26, b); interpKernels.kEma(b, 9, c);
      return c;
    },
  },
  {
    name: 'P3 extremum fenêtré (highest 50 — MÊME déque, loi 6)', statut: 'byte',
    flux: 'plot highest(high, 50)',
    ts: (D) => { const out = new Float64Array(D.high.length); interpKernels.kExtremum(D.high, 50, out, true); return out; },
  },
  {
    name: 'P3-illustrative rescan O(n·p) (highest 50 — algorithme DIFFÉRENT, hors titre)', statut: 'illustrative',
    flux: 'plot highest(high, 50)',
    ts: (D) => { // rescan idiomatique — montre l'écart d'ALGORITHME, jamais comparé au titre
      const n = D.high.length;
      const out = new Float64Array(n).fill(NaN);
      for (let i = 49; i < n; i++) { let m = -Infinity; for (let j = i - 49; j <= i; j++) { const v = D.high[j]; if (v > m) m = v; } out[i] = m; }
      return out;
    },
  },
];

async function runS3() {
  const D = mkData(N);
  const rows = [];
  for (const pat of S3) {
    const dag = dagOf(pat.flux);
    // pare-feu byte (loi 1) — TOUJOURS exécuté, même hors --verify (il conditionne la ligne)
    const oracle = runDag(dag, D);
    if (!oracle.ok) throw new Error(`interp KO: ${pat.name}`);
    const interpCol = oracle.sinks[0].columns[0];
    const tsCol = pat.ts(D);
    const mod = compileConst(pat.flux);
    const wr = mod.run(D);
    if (!wr.ok) throw new Error(`wasm KO: ${pat.name}`);
    const wasmCol = wr.sinks[0].columns[0];
    const iw = byteEqual(interpCol, wasmCol);
    if (!iw.ok) throw new Error(`I7 CASSÉ ${pat.name} : interp ≠ wasm barre ${iw.at}`); // jamais tolérable
    const ti = byteEqual(tsCol, interpCol);
    const proof = pat.statut === 'illustrative' ? 'illustrative'
      : ti.ok ? 'byte' : `DIVERGENCE barre ${ti.at} — INATTENDUE pour statut '${pat.statut}'`;
    if (pat.statut === 'byte' && !ti.ok) throw new Error(`PARE-FEU ${pat.name} : TS ≠ interp barre ${ti.at} (loi 6 violée)`);
    if (VERIFY) { rows.push({ name: pat.name, proof, verified: true }); continue; }
    // chrono (loi 3 : symétrie — mêmes données, sorties puitsées)
    const tsNs = bench(() => checksum(pat.ts(D)));
    const interpNs = bench(() => { const r = runDag(dag, D); return checksum(r.sinks[0].columns[0]); });
    const wasmNs = bench(() => { const r = mod.run(D); return checksum(r.sinks[0].columns[0]); });
    rows.push({ name: pat.name, proof, tsNs: +tsNs.toFixed(2), interpNs: +interpNs.toFixed(2), wasmNs: +wasmNs.toFixed(2), 'wasm/ts': +(wasmNs / tsNs).toFixed(2) });
  }
  return rows;
}

// ════ S1 — MATRICE KERNELS COMPLÈTE : les 29 kinds de KERNEL_COST ont TOUS une
// contrepartie TS PARTAGÉE (14 exportés d'origine + 11 extraits [22b1cd0d3, ae25db548,
// 1155e7db4, 0d879ad42] + records macd/bollinger/aroon-down + composites ABAISSÉS
// superTrend/fisher/kama/connorsRsi/stdErrorBands/klingerOscillator via miroirs
// d'abaissement dag). p ∈ {14, 50, 200} expose les pentes O(p) et prouve les O(1)
// plates. NOTE : s.dir (supertrend) non-traçable par design (puits color) — st plotté,
// dir calculé conjointement. Sous-produit : cu prédit (cost.ts a + b·p) vs mesuré. ════
const K1 = (fn) => (D, p) => { const o = new Float64Array(D.close.length); fn(D, p, o); return o; };
const S1 = [
  ['sma', (p) => `plot sma(close, ${p})`, K1((D, p, o) => interpKernels.kSma(D.close, p, o))],
  ['sum', (p) => `plot sum(close, ${p})`, K1((D, p, o) => interpKernels.kSum(D.close, p, o))],
  ['ema', (p) => `plot ema(close, ${p})`, K1((D, p, o) => interpKernels.kEma(D.close, p, o))],
  ['smma', (p) => `plot smma(close, ${p})`, K1((D, p, o) => interpKernels.kSmma(D.close, p, o))],
  ['wma', (p) => `plot wma(close, ${p})`, K1((D, p, o) => interpKernels.kWma(D.close, p, o))],
  ['cci', (p) => `plot cci(close, ${p})`, K1((D, p, o) => interpKernels.kCci(D.close, p, o))],
  ['rsi', (p) => `plot rsi(close, ${p})`, K1((D, p, o) => interpKernels.kRsi(D.close, p, o))],
  ['stdev', (p) => `plot stdev(close, ${p})`, K1((D, p, o) => interpKernels.kStdev(D.close, p, o))],
  ['highest', (p) => `plot highest(high, ${p})`, K1((D, p, o) => interpKernels.kExtremum(D.high, p, o, true))],
  ['lowest', (p) => `plot lowest(low, ${p})`, K1((D, p, o) => interpKernels.kExtremum(D.low, p, o, false))],
  ['change', (p) => `plot change(close, ${p})`, K1((D, p, o) => interpKernels.kChange(D.close, p, o))],
  ['kdjs', (p) => `plot kdjs(close, ${p})`, K1((D, p, o) => interpKernels.kKdjs(D.close, p, o))],
  ['aroonup', (p) => `plot aroonup(high, ${p})`, K1((D, p, o) => interpKernels.kAroonAge(D.high, p, o, true))],
  ['cum', () => 'plot cum(volume)', K1((D, _p, o) => interpKernels.kCum(D.volume, o)), true],
  ['percentrank', (p) => `plot percentrank(close, ${p})`, K1((D, p, o) => interpKernels.kPercentrank(D.close, p, o))],
  ['alma', (p) => `plot alma(close, ${p})`, K1((D, p, o) => { const { w, wSum } = almaWeights(p, 0.85, 6); interpKernels.kWinw(D.close, w, wSum, o); })],
  ['hammingMa', (p) => `plot hammingMa(close, ${p})`, K1((D, p, o) => { const { w, wSum } = hammingWeights(p); interpKernels.kWinw(D.close, w, wSum, o); })],
  ['mcginleyDynamic', (p) => `plot mcginleyDynamic(close, ${p})`, K1((D, p, o) => interpKernels.kMcginley(D.close, p, o))],
  ['parabolicSar', () => 'plot parabolicSar()', K1((D, _p, o) => interpKernels.kPsar(D.high, D.low, 0.02, 0.02, 0.2, o)), true],
  // records — tous les champs plottés (design §S1) ; jambes TS = compositions miroir de S2
  ['bollinger', (p) => `b = bollinger(close, ${p})\nplot b.upper\nplot b.middle\nplot b.lower`,
    (D, p) => { const b = tsBollinger(D.close, p, 2); return [b.up, b.mid, b.lo]; }],
  ['macd', () => 'm = macd(close)\nplot m.macd\nplot m.signal\nplot m.hist',
    (D) => { const m = tsMacd(D.close); return [m.line, m.sg, m.hist]; }, true],
  // composites ABAISSÉS — jambes TS = miroirs d'abaissement (tsSupertrend/tsConnors/…)
  ['superTrend', (p) => `s = superTrend(${p})\nplot s.st`, (D, p) => tsSupertrend(D, p, 3)],
  ['fisher', (p) => `f = fisher(${p})\nplot f.fisher\nplot f.trigger`, (D, p) => tsFisher(D, p)],
  ['kama', (p) => `plot kama(close, ${p})`, (D, p) => tsKama(D, p)],
  ['connorsRsi', () => 'plot connorsRsi(close)', (D) => tsConnors(D), true],
  ['aroondown', (p) => `plot aroondown(low, ${p})`, K1((D, p, o) => interpKernels.kAroonAge(D.low, p, o, false))],
  // stdErrorBands (dag :1632) : rawMid = 3·wma − 2·sma ; mid/se = sma(·, 3) ; bandes mid ± mult·se
  ['stdErrorBands', (p) => `b = stdErrorBands(close, ${p})\nplot b.upper\nplot b.middle\nplot b.lower`,
    (D, p) => {
      const n = D.close.length;
      const w = new Float64Array(n), s = new Float64Array(n), rawMid = new Float64Array(n);
      interpKernels.kWma(D.close, p, w); interpKernels.kSma(D.close, p, s);
      for (let i = 0; i < n; i++) rawMid[i] = 3 * w[i] - 2 * s[i];
      const rawSE = new Float64Array(n); interpKernels.kStderr(D.close, p, rawSE);
      const mid = new Float64Array(n), se = new Float64Array(n);
      interpKernels.kSma(rawMid, 3, mid); interpKernels.kSma(rawSE, 3, se);
      const up = new Float64Array(n), lo = new Float64Array(n);
      for (let i = 0; i < n; i++) { const band = 2 * se[i]; up[i] = mid[i] + band; lo[i] = mid[i] - band; }
      return [up, mid, lo];
    }],
  // klingerOscillator (dag :1665) : hlc = (h+l)+c ; dm = h−l ; vf = kvf ; kvo = ema34−ema55 ; signal = ema13
  ['klingerOscillator', () => 'k = klingerOscillator()\nplot k.kvo\nplot k.signal',
    (D) => {
      const n = D.close.length;
      const hlc = new Float64Array(n), dm = new Float64Array(n);
      for (let i = 0; i < n; i++) { hlc[i] = D.high[i] + D.low[i] + D.close[i]; dm[i] = D.high[i] - D.low[i]; }
      const vf = new Float64Array(n); interpKernels.kKvf(hlc, dm, D.volume, vf);
      const e34 = new Float64Array(n), e55 = new Float64Array(n), kvo = new Float64Array(n);
      interpKernels.kEma(vf, 34, e34); interpKernels.kEma(vf, 55, e55);
      for (let i = 0; i < n; i++) { const a = e34[i], b = e55[i]; kvo[i] = a !== a || b !== b ? NaN : a - b; }
      const sig = new Float64Array(n); interpKernels.kEma(kvo, 13, sig);
      return [kvo, sig];
    }, true],
];
const PS_S1 = [14, 50, 200];

async function runS1() {
  const D = mkData(N);
  const rows = [];
  for (const [kind, srcOf, tsOf, noP] of S1) {
    for (const p of noP ? [0] : PS_S1) {
      const src = srcOf(p);
      const dag = dagOf(src);
      const oracle = runDag(dag, D);
      if (!oracle.ok) throw new Error(`interp KO: ${src}`);
      const icols = oracle.sinks.flatMap((s) => s.columns); // records : tous les champs plottés
      const t = tsOf(D, p);
      const tcols = Array.isArray(t) ? t : [t];
      const mod = compileConst(src);
      const wr = mod.run(D);
      if (!wr.ok) throw new Error(`wasm KO: ${src}`);
      const wcols = wr.sinks.flatMap((s) => s.columns);
      if (wcols.length !== icols.length || tcols.length !== icols.length) throw new Error(`${src} : cols ts ${tcols.length} / interp ${icols.length} / wasm ${wcols.length}`);
      for (let k = 0; k < icols.length; k++) {
        const iw = byteEqual(icols[k], wcols[k]);
        if (!iw.ok) throw new Error(`I7 CASSÉ ${src} col ${k} : barre ${iw.at}`);
        const ti = byteEqual(tcols[k], icols[k]);
        if (!ti.ok) throw new Error(`PARE-FEU ${src} col ${k} : TS ≠ interp barre ${ti.at} (loi 6)`);
      }
      if (VERIFY) { rows.push({ kind, p, proof: icols.length > 1 ? `byte ×${icols.length} col` : 'byte', verified: true }); continue; }
      const sumAll = (cols) => { let s = 0; for (const col of cols) s += checksum(col); return s; };
      const tsNs = bench(() => { const r = tsOf(D, p); return sumAll(Array.isArray(r) ? r : [r]); });
      const interpNs = bench(() => { const r = runDag(dag, D); return sumAll(r.sinks.flatMap((s) => s.columns)); });
      const wasmNs = bench(() => { const r = mod.run(D); return sumAll(r.sinks.flatMap((s) => s.columns)); });
      // cuPred = Σ coût des nœuds KERNEL du dag compilé (pas un lookup par label). Les composites
      // ABAISSÉS (superTrend, fisher, kama, connorsRsi, stdErrorBands, klingerOscillator,
      // parabolicSar) n'ont AUCUNE clé à leur nom DSL dans KERNEL_COST (indexée par o.id lowered :
      // wma/sma/stderr/kvf/psar/…) — l'ancien lookup `KERNEL_COST[kind]` rendait cuPred=null
      // COSMÉTIQUE pour eux. Leur coût prod EST la somme des kernels constituants = exactement ce
      // que costOfNode calcule (mono-kernel : Σ ≡ kc.a + kc.b·p, inchangé). Aligné sur costOfDag.
      let cuPred = 0;
      for (const nd of dag.nodes) if (nd.o.op === 'kernel' || nd.o.op === 'gkernel') cuPred += cost.costOfNode(dag.nodes, nd);
      cuPred = +cuPred.toFixed(1);
      rows.push({ kind, p, proof: 'byte', tsNs: +tsNs.toFixed(2), interpNs: +interpNs.toFixed(2), wasmNs: +wasmNs.toFixed(2), ratio: +(wasmNs / tsNs).toFixed(2), cuPred });
    }
  }
  return rows;
}

// ════ S4 — RÉGIMES (première jambe : STREAMING advance barre-à-barre — la taxe de
// frontière JS→wasm vs interp-live qui ne paie rien ; loi 3 : mêmes barres, sorties
// puitsées via current(). Le batch multi-tailles et le scaling mergé viennent après —
// le scaling réutilise flux-merged-bench, jamais dupliqué ici.) ════
async function runS4() {
  const D = mkData(N);
  const bar = (i) => ({ time: D.time[i], open: D.open[i], high: D.high[i], low: D.low[i], close: D.close[i], volume: D.volume[i] });
  // [nom, source flux, stepper NATIF (null = le produit natif n'a PAS de forme incrémentale
  //  pour ce kind : engine-core retombe en RECALCUL BATCH — l'`advance` de flux n'est alors pas
  //  seulement plus rapide, c'est une CAPACITÉ que le natif n'a pas), série lue par le natif]
  const CASES = [
    ['ema(20) — O(1) pur', 'plot ema(close, 20)', () => emaStepper(20), 'close'],
    ['rsi(14) — récurrence Wilder', 'plot rsi(close, 14)', () => rsiStepper(14), 'close'],
    ['wma(14) — scan déroulé (É-U)', 'plot wma(close, 14)', null, null],
    ['highest(50) — déque', 'plot highest(high, 50)', null, null],
  ];
  const rows = [];
  for (const [name, src, mkNative, nativeSeries] of CASES) {
    const dag = dagOf(src);
    // pare-feu : advance-wasm ≡ makeLive ≡ batch (préalable à tout chrono)
    const mod = compileConst(src);
    mod.reset();
    for (let i = 0; i < N; i++) mod.advance(bar(i));
    const wasmCols = mod.sinkColumns()[0].columns[0];
    const batch = runDag(dag, D);
    const be = byteEqual(wasmCols, batch.sinks[0].columns[0]);
    if (!be.ok) throw new Error(`STREAMING ${name} : advance ≠ batch barre ${be.at}`);
    const live = makeLive(dag, new Map(), 'sinks');
    if ('ok' in live) throw new Error(`makeLive KO: ${name}`);
    if (VERIFY) { rows.push({ name: `S4-streaming ${name}`, proof: 'byte', verified: true }); continue; }
    // chrono : ns/barre en advance pur (reset hors-chrono, warmups loi 3)
    // FIDÉLITÉ AU PRODUIT (relevé de l'audit P3) : engine-core/recAdvance lit la sortie PAR
    // BARRE et PAR SÉRIE (`st[names[j]] = mod.current(sinkIdx, j)`) — et current() ALLOUE une
    // vue Float64Array à chaque appel (item catalogue P3.12, jamais fait). Appeler current()
    // une seule fois en fin de boucle SOUS-ESTIMAIT le coût live réel du produit.
    const wasmNs = bench(() => { mod.reset(); let s2 = 0; for (let i = 0; i < N; i++) { mod.advance(bar(i)); s2 += mod.current(0, 0); } return s2; });
    const liveNs = bench(() => { const lv = makeLive(dag, new Map(), 'sinks'); let s2 = 0; const d0 = dag.sinks[0].deps[0]; for (let i = 0; i < N; i++) { lv.advance(bar(i)); s2 += lv.value(d0); } return s2; }); // lecture PAR BARRE aussi (symétrie loi 3)
    // jambe NATIVE (le chemin live du produit) — quand elle existe
    let tsNs = null;
    if (mkNative) {
      const col = D[nativeSeries];
      tsNs = bench(() => { const sp = mkNative(); const st = sp.seed0(); let s2 = 0; for (let i = 0; i < N; i++) { const v = sp.step(st, col[i]); if (v === v) s2 += v; } return s2; });
    }
    rows.push({
      name: `S4-streaming ${name}`,
      proof: mkNative ? 'byte (flux) + natif f32 : divergence-documentée' : 'byte (flux) — AUCUN stepper natif : le produit natif RECALCULE EN BATCH',
      tsNs: tsNs === null ? null : +tsNs.toFixed(2),
      interpNs: +liveNs.toFixed(2),
      wasmNs: +wasmNs.toFixed(2),
      ratio: tsNs === null ? null : +(wasmNs / tsNs).toFixed(2),
      ratioAlt: +(wasmNs / liveNs).toFixed(2),
    });
  }

  // ── jambe BATCH multi-tailles (design §S4 : 100k primaire, 1M pression mémoire, 5k
  //    overhead petit chart) — le vaisseau amiral C1 (S2[0]) aux 3 tailles ; pare-feu
  //    byte 3 jambes RE-PROUVÉ à CHAQUE taille (jamais extrapolé du 100k) ──
  const C1 = S2[0];
  const sumAll = (cols) => { let s = 0; for (const col of cols) s += checksum(col); return s; };
  for (const size of [5_000, 100_000, 1_000_000]) {
    const Ds = mkData(size);
    const dag = dagOf(C1.flux);
    const oracle = runDag(dag, Ds);
    if (!oracle.ok) throw new Error(`S4-batch interp KO @${size}`);
    const icols = oracle.sinks.flatMap((s) => s.columns);
    const mod = compileConst(C1.flux, size);
    const wr = mod.run(Ds);
    if (!wr.ok) throw new Error(`S4-batch wasm KO @${size}`);
    const wcols = wr.sinks.flatMap((s) => s.columns);
    const tcols = C1.ts(Ds);
    for (let k = 0; k < icols.length; k++) {
      const iw = byteEqual(icols[k], wcols[k]);
      if (!iw.ok) throw new Error(`S4-batch I7 CASSÉ @${size} col ${k} barre ${iw.at}`);
      const ti = byteEqual(tcols[k], icols[k]);
      if (!ti.ok) throw new Error(`S4-batch PARE-FEU @${size} col ${k} : TS ≠ interp barre ${ti.at} (loi 6)`);
    }
    if (VERIFY) { rows.push({ name: `S4-batch C1 @${size / 1000}k`, proof: `byte ×${icols.length} col`, verified: true }); continue; }
    const tsNs = bench(() => sumAll(C1.ts(Ds)), 7, 3, size);
    const interpNs = bench(() => { const r = runDag(dag, Ds); return sumAll(r.sinks.flatMap((s) => s.columns)); }, 7, 3, size);
    const wasmNs = bench(() => { const r = mod.run(Ds); return sumAll(r.sinks.flatMap((s) => s.columns)); }, 7, 3, size);
    rows.push({ name: `S4-batch C1 @${size / 1000}k`, proof: 'byte', tsNs: +tsNs.toFixed(2), interpNs: +interpNs.toFixed(2), wasmNs: +wasmNs.toFixed(2), 'wasm/ts': +(wasmNs / tsNs).toFixed(2) });
  }

  // ── axe DÉMARRAGE (loi 4 : table SÉPARÉE, jamais amorti dans un débit) : compile+gate
  //    wall-clock par composite (compileDagWasm = émission binaryen + attach + gate I7
  //    embarquée — P2.8 : l'émission domine 90-93 %) + octets du module (footprint).
  //    En --verify : octets seuls (déterministes), ZÉRO chrono (loi 1). ──
  for (const c of S2) {
    const short = c.name.split(' (')[0];
    if (VERIFY) { rows.push({ name: `S4-démarrage ${short}`, proof: 'axe séparé', moduleBytes: compileConst(c.flux, 1000).bytes.length, verified: true }); continue; }
    const times = [];
    let mb = 0;
    for (let r = 0; r < 5; r++) { const t0 = performance.now(); const m = compileConst(c.flux, 100_000); const t1 = performance.now(); times.push(t1 - t0); mb = m.bytes.length; }
    rows.push({ name: `S4-démarrage ${short}`, proof: 'axe séparé', compileMs: +median(times).toFixed(1), moduleBytes: mb });
  }
  return rows;
}

// ════ S2 — COMPOSITES REPRÉSENTATIFS (ce que les utilisateurs ÉCRIVENT — design §2 :
// les 5 programmes). Jambe TS = loi 6 STRICTE : kernels d'interp EN DIRECT + boucles
// élémentwise MIROIR des cases d'interp (ancres citées par helper). La jambe TS fuse
// les élémentwise en une passe (l'idiome TS naturel) — valeurs ET ordre d'opérations
// f64 par sortie IDENTIQUES (le pare-feu byte multi-colonnes le prouve à chaque case) ;
// l'interp matérialise par nœud, le wasm fuse par step — c'est PRÉCISÉMENT l'écart de
// localité que S2 mesure. Multi-sinks : colonnes comparées 1:1 dans l'ordre des plots. ════
// helpers miroir (interp.ts — 'cmp' :477 na-propage, 'cross' :487 warmup-1-barre,
// 'logic' :496 Kleene 3-valué ; NaN littéral ≡ CANON 7ff8 — constat S1/S3)
const mCmp = (r, ok) => (r !== r ? NaN : ok ? 1 : 0);
const mAnd = (x, y) => {
  const tx = x !== x ? -1 : x !== 0 ? 1 : 0, ty = y !== y ? -1 : y !== 0 ? 1 : 0;
  return tx === 0 || ty === 0 ? 0 : tx === -1 || ty === -1 ? NaN : 1;
};
const mCrossUp = (x, y, px, py) => (x !== x || y !== y || px !== px || py !== py ? NaN : px <= py && x > y ? 1 : 0);
const mCrossDown = (x, y, px, py) => (x !== x || y !== y || px !== px || py !== py ? NaN : px >= py && x < y ? 1 : 0);
// miroir du kernel-record macd (interp :554) : kEma×2, ligne élémentwise, kEma(ligne), hist
function tsMacd(src) {
  const n = src.length;
  const ef = new Float64Array(n), es = new Float64Array(n), line = new Float64Array(n);
  const sg = new Float64Array(n), hist = new Float64Array(n);
  interpKernels.kEma(src, 12, ef); interpKernels.kEma(src, 26, es);
  for (let i = 0; i < n; i++) { const a = ef[i], b = es[i]; line[i] = a !== a || b !== b ? NaN : a - b; }
  interpKernels.kEma(line, 9, sg);
  for (let i = 0; i < n; i++) { const a = line[i], b = sg[i]; hist[i] = a !== a || b !== b ? NaN : a - b; }
  return { line, sg, hist };
}
// miroir du kernel-record bollinger (interp :579) : kSma + kStdev + bandes f64 (mult const)
function tsBollinger(src, len, mult) {
  const n = src.length;
  const mid = new Float64Array(n), sd = new Float64Array(n);
  const up = new Float64Array(n), lo = new Float64Array(n);
  interpKernels.kSma(src, len, mid); interpKernels.kStdev(src, len, sd);
  for (let i = 0; i < n; i++) {
    const b = mid[i], s = sd[i];
    const na = b !== b || s !== s;
    up[i] = na ? NaN : b + mult * s; lo[i] = na ? NaN : b - mult * s;
  }
  return { up, mid, lo };
}
// ── miroirs d'ABAISSEMENT (dag.ts) pour les composites S1 — chaque étape cite son nœud ──
const mAbs = (x) => (x !== x ? NaN : Math.abs(x)); // math 'abs' (MATH1 — na propage)
const mMaxA8 = (a, b) => (a !== a ? b : b !== b ? a : a > b ? a : b); // math 'max' A8 ABSORBANT (MATH2)
// superTrend (dag :1526) : atr = smma(trueRange, p) ; up/dn = hl2 ∓ mult·atr ; kernel 3-séries.
// trueRange (dag :566) : max(h−l, max(|h−c₁|, |l−c₁|)) — delay(close,1), max absorbant.
function tsSupertrend(D, p, mult) {
  const n = D.close.length;
  const tr = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const c1 = i >= 1 ? D.close[i - 1] : NaN;
    tr[i] = mMaxA8(D.high[i] - D.low[i], mMaxA8(mAbs(D.high[i] - c1), mAbs(D.low[i] - c1)));
  }
  const atr = new Float64Array(n); interpKernels.kSmma(tr, p, atr);
  const up = new Float64Array(n), dn = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const hl2 = (D.high[i] + D.low[i]) / 2;
    const band = mult * atr[i]; // bin('*', multD, atr) — mult premier opérande
    up[i] = hl2 - band; dn[i] = hl2 + band;
  }
  const st = new Float64Array(n), dir = new Float64Array(n);
  interpKernels.kSupertrend(up, dn, D.close, st, dir);
  return [st]; // dir NON-traçable par design (ErrPlot — puits color bars:)
}
// connorsRsi (dag :1694) : (rsi(x,3) + rsi(streak(x),2) + [percentrank(roc1,100) + masque
// delay(cst0, 101)])/3 ; roc1 = select(x₁==0, 0, ((x−x₁)/x₁)·100) — garde native ==0 STRICT.
function tsConnors(D) {
  const n = D.close.length, x = D.close;
  const rsiC = new Float64Array(n); interpKernels.kRsi(x, 3, rsiC);
  const stk = new Float64Array(n); interpKernels.kStreak(x, stk);
  const rsiS = new Float64Array(n); interpKernels.kRsi(stk, 2, rsiS);
  const roc1 = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const x1 = i >= 1 ? x[i - 1] : NaN; // delay(x,1)
    const cv = x1 !== x1 ? NaN : x1 === 0 ? 1 : 0; // cmp '==' vs cst 0 (na propage)
    roc1[i] = cv !== cv ? NaN : cv !== 0 ? 0 : ((x[i] - x1) / x1) * 100; // select
  }
  const pr = new Float64Array(n); interpKernels.kPercentrank(roc1, 100, pr);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const prM = pr[i] + (i >= 101 ? 0 : NaN); // masque tête delay(cst0, pRank+1)
    out[i] = (rsiC[i] + rsiS[i] + prM) / 3; // ((a+b)+pr)/3 assoc gauche
  }
  return [out];
}
// fisher (dag :1730) : hh/ll fenêtre p ; norm = select(range<1e-9, 0, 2·(mid−ll)/range − 1),
// mid = hl2 ; v = fisherv(norm) ; L = log((1+v)/(1−v)) DET-ROUTÉ ; fish = iirhalf(L) ;
// trigger = delay(fish, 1).
function tsFisher(D, p) {
  const n = D.close.length;
  const hh = new Float64Array(n); interpKernels.kExtremum(D.high, p, hh, true);
  const ll = new Float64Array(n); interpKernels.kExtremum(D.low, p, ll, false);
  const norm = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const range = hh[i] - ll[i];
    const mid = (D.high[i] + D.low[i]) / 2;
    const cv = range !== range ? NaN : range < 1e-9 ? 1 : 0; // cmp '<' (na propage)
    norm[i] = cv !== cv ? NaN : cv !== 0 ? 0 : (2 * (mid - ll[i])) / range - 1; // select
  }
  const v = new Float64Array(n); interpKernels.kFisherv(norm, v);
  const L2 = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const q = (1 + v[i]) / (1 - v[i]);
    L2[i] = q !== q ? NaN : detLog(q); // math 'log' — detLog, jamais Math.log
  }
  const fish = new Float64Array(n); interpKernels.kIirhalf(L2, fish);
  const trig = new Float64Array(n);
  for (let i = 0; i < n; i++) trig[i] = i >= 1 ? fish[i - 1] : NaN; // delay(fish,1)
  return [fish, trig];
}
// kama (dag :1777) : dir = |change(x,p)| ; vol = sum(|change(x,1)|, p) ; er = select(vol<1e-15,
// 1, dir/vol) ; sc = (er·(2/3−2/31) + 2/31)² par MULTIPLICATION ; xM = x + 0·sum(x,p) (masque
// seed p−1) ; emadaptive(xM, sc).
function tsKama(D, p) {
  const n = D.close.length, x = D.close;
  const chP = new Float64Array(n); interpKernels.kChange(x, p, chP);
  const ch1 = new Float64Array(n); interpKernels.kChange(x, 1, ch1);
  const absCh1 = new Float64Array(n);
  for (let i = 0; i < n; i++) absCh1[i] = mAbs(ch1[i]);
  const vol = new Float64Array(n); interpKernels.kSum(absCh1, p, vol);
  const sumX = new Float64Array(n); interpKernels.kSum(x, p, sumX);
  const F = 2 / 3 - 2 / 31, S = 2 / 31; // cst(2/3 − 2/31) — même expression JS qu'au lowering
  const xM = new Float64Array(n), sc = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const dir = mAbs(chP[i]);
    const vv = vol[i];
    const cv = vv !== vv ? NaN : vv < 1e-15 ? 1 : 0; // cmp '<'
    const er = cv !== cv ? NaN : cv !== 0 ? 1 : dir / vv; // select (plat → er=1, PAS 0)
    const scB = er * F + S;
    sc[i] = scB * scB;
    xM[i] = x[i] + 0 * sumX[i]; // masque : cale le seed emadaptive sur la barre p−1
  }
  const out = new Float64Array(n); interpKernels.kEmadaptive(xM, sc, out);
  return [out];
}
const S2 = [
  {
    name: 'C1 chart classique (11 plots mergés — ema×3, rsi, macd×3, bollinger×3, sma vol)', statut: 'byte',
    flux: 'm = macd(close)\nb = bollinger(close, 20)\nplot ema(close, 20)\nplot ema(close, 50)\nplot ema(close, 200)\nplot rsi(close, 14)\nplot m.macd\nplot m.signal\nplot m.hist\nplot b.upper\nplot b.middle\nplot b.lower\nplot sma(volume, 20)',
    ts: (D) => {
      const n = D.close.length;
      const e20 = new Float64Array(n), e50 = new Float64Array(n), e200 = new Float64Array(n);
      const rsi = new Float64Array(n), sv = new Float64Array(n);
      interpKernels.kEma(D.close, 20, e20); interpKernels.kEma(D.close, 50, e50); interpKernels.kEma(D.close, 200, e200);
      interpKernels.kRsi(D.close, 14, rsi);
      const m = tsMacd(D.close), b = tsBollinger(D.close, 20, 2);
      interpKernels.kSma(D.volume, 20, sv);
      return [e20, e50, e200, rsi, m.line, m.sg, m.hist, b.up, b.mid, b.lo, sv];
    },
  },
  {
    name: 'C2 ligne de screener (cross_up + rsi<70 + close>sma200, Kleene)', statut: 'byte',
    flux: 'plot (ema(close, 12) cross_up ema(close, 26)) and (rsi(close, 14) < 70) and (close > sma(close, 200))',
    ts: (D) => {
      const n = D.close.length;
      const e12 = new Float64Array(n), e26 = new Float64Array(n), rsi = new Float64Array(n), s200 = new Float64Array(n);
      interpKernels.kEma(D.close, 12, e12); interpKernels.kEma(D.close, 26, e26);
      interpKernels.kRsi(D.close, 14, rsi); interpKernels.kSma(D.close, 200, s200);
      const out = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const cr = mCrossUp(e12[i], e26[i], i > 0 ? e12[i - 1] : NaN, i > 0 ? e26[i - 1] : NaN);
        const r = rsi[i], c1 = mCmp(r, r < 70);
        const c = D.close[i], s = s200[i];
        const c2 = c !== c || s !== s ? NaN : c > s ? 1 : 0;
        out[i] = mAnd(mAnd(cr, c1), c2); // assoc gauche ≡ dag
      }
      return [out];
    },
  },
  {
    name: 'C3 squeeze volatilité (largeur bollinger, ratio stdev, percentrank co-actifs)', statut: 'byte',
    flux: 'b = bollinger(close, 20)\nwidth = (b.upper - b.lower) / b.middle\nplot width\nplot stdev(close, 10) / stdev(close, 50)\nplot percentrank(width, 100)',
    ts: (D) => {
      const n = D.close.length;
      const b = tsBollinger(D.close, 20, 2);
      const width = new Float64Array(n);
      for (let i = 0; i < n; i++) width[i] = (b.up[i] - b.lo[i]) / b.mid[i]; // 2 bins ('bin' :463) — NaN arith ≡ canon
      const s10 = new Float64Array(n), s50 = new Float64Array(n), ratio = new Float64Array(n);
      interpKernels.kStdev(D.close, 10, s10); interpKernels.kStdev(D.close, 50, s50);
      for (let i = 0; i < n; i++) ratio[i] = s10[i] / s50[i];
      const pr = new Float64Array(n);
      interpKernels.kPercentrank(width, 100, pr); // extrait 22b1cd0d3 — même code que le case
      return [width, ratio, pr];
    },
  },
  {
    name: 'C4 mean-reversion (zscore, seuils croisés ±2, stops déque highest/lowest)', statut: 'byte',
    flux: 'z = (close - sma(close, 20)) / stdev(close, 20)\nplot z\nplot z cross_up 2\nplot z cross_down -2\nplot highest(high, 20)\nplot lowest(low, 20)',
    ts: (D) => {
      const n = D.close.length;
      const s20 = new Float64Array(n), sd20 = new Float64Array(n), z = new Float64Array(n);
      interpKernels.kSma(D.close, 20, s20); interpKernels.kStdev(D.close, 20, sd20);
      for (let i = 0; i < n; i++) z[i] = (D.close[i] - s20[i]) / sd20[i];
      const cu = new Float64Array(n), cd = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const pz = i > 0 ? z[i - 1] : NaN;
        cu[i] = mCrossUp(z[i], 2, pz, i > 0 ? 2 : NaN); // py = colonne const lue en i-1 ('cross' :490)
        cd[i] = mCrossDown(z[i], -2, pz, i > 0 ? -2 : NaN);
      }
      const hh = new Float64Array(n), ll = new Float64Array(n);
      interpKernels.kExtremum(D.high, 20, hh, true); interpKernels.kExtremum(D.low, 20, ll, false);
      return [z, cu, cd, hh, ll];
    },
  },
  {
    name: 'C5 lignes déplacées (sma(hl2) décalées [26], close[25] — rings de délai)', statut: 'byte',
    flux: 'plot sma(hl2, 9)[26]\nplot sma(hl2, 26)[26]\nplot close[25]',
    ts: (D) => {
      const n = D.close.length;
      const hl2 = new Float64Array(n);
      for (let i = 0; i < n; i++) hl2[i] = (D.high[i] + D.low[i]) / 2; // src hl2 (:456)
      const s9 = new Float64Array(n), s26 = new Float64Array(n);
      interpKernels.kSma(hl2, 9, s9); interpKernels.kSma(hl2, 26, s26);
      const d9 = new Float64Array(n), d26 = new Float64Array(n), c25 = new Float64Array(n);
      for (let i = 0; i < n; i++) { // 'delay' :523 — warm-up na
        d9[i] = i >= 26 ? s9[i - 26] : NaN;
        d26[i] = i >= 26 ? s26[i - 26] : NaN;
        c25[i] = i >= 25 ? D.close[i - 25] : NaN;
      }
      return [d9, d26, c25];
    },
  },
];

async function runS2() {
  const D = mkData(N);
  const sumAll = (cols) => { let s = 0; for (const col of cols) s += checksum(col); return s; };
  const rows = [];
  for (const c of S2) {
    const dag = dagOf(c.flux);
    const oracle = runDag(dag, D);
    if (!oracle.ok) throw new Error(`interp KO: ${c.name}`);
    const icols = oracle.sinks.flatMap((s) => s.columns);
    const mod = compileConst(c.flux);
    const wr = mod.run(D);
    if (!wr.ok) throw new Error(`wasm KO: ${c.name}`);
    const wcols = wr.sinks.flatMap((s) => s.columns);
    if (wcols.length !== icols.length) throw new Error(`${c.name} : wasm ${wcols.length} cols ≠ interp ${icols.length}`);
    for (let k = 0; k < icols.length; k++) {
      const iw = byteEqual(icols[k], wcols[k]);
      if (!iw.ok) throw new Error(`I7 CASSÉ ${c.name} col ${k} : interp ≠ wasm barre ${iw.at}`); // jamais tolérable
    }
    const tcols = c.ts(D);
    if (tcols.length !== icols.length) throw new Error(`${c.name} : jambe TS ${tcols.length} cols ≠ ${icols.length}`);
    for (let k = 0; k < tcols.length; k++) {
      const ti = byteEqual(tcols[k], icols[k]);
      if (!ti.ok) throw new Error(`PARE-FEU ${c.name} col ${k} : TS ≠ interp barre ${ti.at} (loi 6 violée)`);
    }
    if (VERIFY) { rows.push({ name: c.name, proof: `byte ×${icols.length} col`, verified: true }); continue; }
    const tsNs = bench(() => sumAll(c.ts(D)));
    const interpNs = bench(() => { const r = runDag(dag, D); return sumAll(r.sinks.flatMap((s) => s.columns)); });
    const wasmNs = bench(() => { const r = mod.run(D); return sumAll(r.sinks.flatMap((s) => s.columns)); });
    rows.push({ name: c.name, proof: `byte ×${icols.length} col`, tsNs: +tsNs.toFixed(2), interpNs: +interpNs.toFixed(2), wasmNs: +wasmNs.toFixed(2), 'wasm/ts': +(wasmNs / tsNs).toFixed(2) });
  }
  return rows;
}

// ── orchestrateur ──
const { ns: anchor, ok: anchorOk } = anchorProbe();
if (!JSON_OUT) console.log(`ancre ${anchor.toFixed(3)} ns ${anchorOk ? 'EN BANDE' : 'HORS BANDE — run à JETER (protocole §0)'}`);
if (!anchorOk && !VERIFY) process.exitCode = 1;

let rows;
switch (SUITE) {
  case 'algos': rows = await runS3(); break;
  case 'kernels': rows = await runS1(); break;
  case 'regimes': rows = await runS4(); break;
  case 'composites': rows = await runS2(); break;
  default: console.error(`suite inconnue '${SUITE}'`); process.exit(2);
}
if (JSON_OUT) console.log(JSON.stringify({ suite: SUITE, n: N, anchor: +anchor.toFixed(3), anchorOk, verify: VERIFY, rows, sink: SINK }));
else {
  for (const r of rows) {
    const label = r.name || (r.kind + '(' + (r.p || '—') + ')');
    if (VERIFY) { console.log(`✓ ${label} [${r.proof}]${r.moduleBytes != null ? ` module ${r.moduleBytes} o` : ''}`); continue; }
    if (r.compileMs != null) { console.log(`${label.padEnd(72)} compile+gate ${String(r.compileMs).padStart(7)} ms  module ${r.moduleBytes} o  [${r.proof}]`); continue; }
    const f = (v) => String(v ?? '—').padStart(8);
    // ÉTIQUETTE HONNÊTE (bug relevé par l'owner) : ne JAMAIS écrire « wasm/ts » quand il n'y a
    // pas de jambe TS — sur les lignes sans natif, le seul ratio disponible est wasm/interp.
    const rat = (r.ratio ?? r['wasm/ts']) != null ? `wasm/ts ${r.ratio ?? r['wasm/ts']}`
      : r.ratioAlt != null ? `wasm/interp ${r.ratioAlt}` : 'ratio —';
    console.log(`${label.padEnd(72)} TS ${f(r.tsNs)}  interp ${f(r.interpNs)}  wasm ${f(r.wasmNs)} ns/barre  (${rat})${r.cuPred != null ? '  cu≈' + r.cuPred : ''}  [${r.proof}]`);
  }
  console.log(`(sink ${SINK.toPrecision(6)} — anti-DCE)`);
}
