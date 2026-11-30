// src/flux/lang/scheduler.test.mjs — MW-0 (design §10) : classification IR, partition en
// tâches, plan LPT, et LE HARNAIS 1≡N in-process (§10.3 — graine journalisée, rejouable).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, stateCellsOf, KERNEL_IDS } from './dag.ts';
import { validateDagShape } from './dag-validate.ts';
import { optimizeDag, mergeDags } from './opt.ts';
import { compileDagWasm, compileMergedDagWasm } from './wasm.ts';
import { classifyNode, partitionTasks, planSchedule, degradeToBudget as degradeToBudgetRef } from './scheduler.ts';

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], 'syntaxe : ' + src.split('\n')[0]);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), JSON.stringify(inf.diagnostics));
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, JSON.stringify(res.unsupported));
  return res.dag;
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
function mkData(n, seed) {
  const rnd = mulberry(seed);
  const d = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  let px = 120;
  for (let i = 0; i < n; i++) {
    px = Math.max(1, px + (rnd() - 0.5) * 3);
    d.time[i] = 1e9 + i * 60; d.open[i] = px; d.close[i] = Math.max(1, px + (rnd() - 0.5));
    d.high[i] = Math.max(d.open[i], d.close[i]) + rnd(); d.low[i] = Math.max(0.5, Math.min(d.open[i], d.close[i]) - rnd());
    d.volume[i] = 800 + rnd() * 700;
  }
  return d;
}
const b64 = (col) => new BigUint64Array(col.buffer, col.byteOffset, col.length);
function assertColBytes(a, b, msg) {
  assert.equal(a.length, b.length, msg + ' (longueur)');
  const ba = b64(a), bb = b64(b);
  for (let i = 0; i < ba.length; i++) assert.equal(ba[i], bb[i], `${msg} : barre ${i} — ${a[i]} vs ${b[i]}`);
}

// ── classification (contrat lang §7.3) ──────────────────────────────────────

test('MW-0 — classifyNode ⟺ stateCellsOf ≠ 0 (source mécanique unique), corpus grammaire + totalité forgée', () => {
  const corpus = [
    'plot close + open * 2 - low / 3',
    's0 = close > open\nplot s0 ? close : (not s0) ? open : high',
    'plot (close cross_up open) ? close : open',
    'plot nz(close / (close - close), open) + math.abs(close) + math.min(close, open)',
    'plot close[5] + cum(close)',
    ...KERNEL_IDS.map((id) => (id === 'macd' ? 'plot macd(close).hist' : id === 'bollinger' ? 'plot bollinger(close, 20).upper' : id === 'cum' ? 'plot cum(close)' : id === 'supertrend' ? 'plot superTrend(9).st' : id === 'psar' ? 'plot parabolicSar()' : id === 'kvf' ? 'plot klingerOscillator().kvo' : id === 'fisherv' || id === 'iirhalf' || id === 'streak' ? `plot ${id}(close)` : `plot ${id}(close, 9)`)),
  ];
  for (const src of corpus) {
    const dag = dagOf(src);
    for (const n of dag.nodes) {
      const cls = classifyNode(n.o);
      const cells = n.o.op === 'kernel' ? stateCellsOf(n.o, 9) : stateCellsOf(n.o, null);
      const hasState = cells !== 0;
      assert.equal(cls === 'stateful', hasState, `${JSON.stringify(n.o)} : classe ${cls} vs cells ${cells}`);
      assert.notEqual(cls, 'reduction', 'reduction est RÉSERVÉ (aucun op courant)');
    }
  }
  assert.equal(classifyNode({ op: 'zzz-futur' }), 'stateful', 'op forgé : conservateur');
});

test('MW-0 — classifyNode TOTALITÉ : un DagOp forgé par TAG de l\'union (16), classes exactes, record verrouillé', () => {
  // le corpus grammaire ci-dessus n'atteint JAMAIS 'input'/'neg'/'logic'/'record' (vérifié : ces 4
  // tags n'apparaissent dans AUCUN nœud des dags produits par ce corpus, même le balayage
  // KERNEL_IDS) — la totalité sur les 16 tags de l'union DagOp exige donc de FORGER un
  // représentant par tag, indépendant de ce qu'un programme source choisit de produire.
  const stateless = [
    { op: 'src', name: 'close' },
    { op: 'const', v: 42 },
    { op: 'input', def: 9, lo: 2, hi: 30 },
    { op: 'bin', o: '+' },
    { op: 'neg' },
    { op: 'not' },
    { op: 'cmp', o: '<' },
    { op: 'logic', o: 'and' },
    { op: 'select' },
    { op: 'nz' },
    { op: 'math', fn: 'abs' },
    { op: 'proj', field: 'upper' },
  ];
  for (const o of stateless) {
    assert.equal(classifyNode(o), 'stateless', `${JSON.stringify(o)} doit être stateless`);
    assert.equal(stateCellsOf(o, null), 0, `${JSON.stringify(o)} : stateless mais stateCellsOf(null) ≠ 0`);
    assert.equal(stateCellsOf(o, 14), 0, `${JSON.stringify(o)} : stateless mais stateCellsOf(14) ≠ 0`);
  }
  const stateful = [
    { op: 'cross', o: 'up' },
    { op: 'cross', o: 'down' },
    { op: 'delay', n: 0 },
    { op: 'delay', n: 5 },
    { op: 'kernel', id: 'ema', field: null },
    { op: 'kernel', id: 'macd', field: null },
  ];
  for (const o of stateful) assert.equal(classifyNode(o), 'stateful', `${JSON.stringify(o)} doit être stateful`);
  // record : FAIT DE CONCEPTION CONFIRMÉ (pas un bug) — LOWERING-ONLY (dag.ts:58-64), ne survit
  // au DCE que si infer REJETTE le programme (indicator.ts gate AVANT en prod — jamais atteint par
  // le scheduler à l'exécution réelle) ; classé stateful par le `default:` CONSERVATEUR de
  // classifyNode (ne jamais data-paralléliser un op qu'on ne reconnaît pas explicitement).
  assert.equal(classifyNode({ op: 'record', fields: ['a', 'b'] }), 'stateful', 'record : default conservateur (documentation verrouillée)');
  // totalité : les 16 tags de l'union DagOp sont TOUS représentés ci-dessus — un futur tag ajouté
  // à l'union sans mise à jour de ce test se verrait immédiatement manquant à l'appel (revue forcée).
  const UNION_TAGS = ['src', 'const', 'input', 'bin', 'neg', 'not', 'cmp', 'cross', 'logic', 'select', 'nz', 'delay', 'math', 'kernel', 'proj', 'record'];
  const covered = new Set([...stateless, ...stateful, { op: 'record' }].map((o) => o.op));
  assert.deepEqual([...covered].sort(), [...UNION_TAGS].sort(), 'un tag de l\'union DagOp est absent de ce test');
});

test('MW-0 — cohérence classifyNode/stateCellsOf (invariant scheduler.ts:24-27) : stateless⟹cells=0 sur tout le registre kernel ; un MUTANT (delay/cross/kernel mal-classés stateless) fait mordre l\'invariant', () => {
  // assertion qui ENCODE l'invariant documenté (une seule direction : stateless ⟹ cells=0 — la
  // réciproque échoue volontairement pour 'record', cf. test précédent ; ce n'est PAS l'invariant testé ici).
  const assertCoherent = (classifyFn, o, len) => {
    if (classifyFn(o) === 'stateless') {
      assert.equal(stateCellsOf(o, len), 0, `${JSON.stringify(o)} classé stateless mais stateCellsOf(len=${len}) ≠ 0`);
    }
  };
  // le vrai classifyNode : l'invariant tient sur un représentant de chaque tag stateless…
  const reprs = [
    [{ op: 'src', name: 'close' }, null], [{ op: 'const', v: 1 }, null], [{ op: 'input', def: 9 }, null],
    [{ op: 'bin', o: '+' }, null], [{ op: 'neg' }, null], [{ op: 'not' }, null], [{ op: 'cmp', o: '<' }, null],
    [{ op: 'logic', o: 'or' }, null], [{ op: 'select' }, null], [{ op: 'nz' }, null], [{ op: 'math', fn: 'sqrt' }, null],
    [{ op: 'proj', field: 'lower' }, null],
    [{ op: 'cross', o: 'up' }, null], [{ op: 'delay', n: 4 }, null],
  ];
  for (const [o, len] of reprs) assertCoherent(classifyNode, o, len);
  // … et sur TOUT le registre kernel (pas juste « plusieurs » ids — KERNEL_IDS entier, 2 longueurs
  // chacune) : aucun kernel n'a jamais 0 cell pour une longueur réaliste (formules n+k/2n+k/k, k≥1).
  for (const id of KERNEL_IDS) {
    for (const len of [null, 9]) {
      const o = { op: 'kernel', id, field: null };
      assertCoherent(classifyNode, o, len);
      assert.equal(classifyNode(o), 'stateful', `kernel ${id} doit être stateful`);
      assert.notEqual(stateCellsOf(o, len), 0, `kernel ${id} len=${len} : stateful mais 0 cell (registre)`);
    }
  }
  // MUTANT plausible : un refactor qui aurait fusionné par erreur les cases delay/cross/kernel dans
  // le bloc stateless du switch (copier-coller). stateCellsOf (source mécanique UNIQUE, inchangé)
  // rapporte toujours cells>0 pour ces 3 — l'invariant stateless⟹cells=0 est donc violé, et
  // assertCoherent DOIT lever : la preuve que le check a du mordant (il ne passerait pas à vide sur
  // un classifyNode cassé).
  const mutantClassifyNode = (o) => {
    switch (o.op) {
      case 'delay': case 'cross': case 'kernel': return 'stateless'; // BUG injecté
      default: return classifyNode(o);
    }
  };
  assert.throws(() => assertCoherent(mutantClassifyNode, { op: 'delay', n: 4 }, null), /classé stateless mais stateCellsOf/, 'mutant delay non détecté par l\'invariant');
  assert.throws(() => assertCoherent(mutantClassifyNode, { op: 'cross', o: 'up' }, null), /classé stateless mais stateCellsOf/, 'mutant cross non détecté par l\'invariant');
  assert.throws(() => assertCoherent(mutantClassifyNode, { op: 'kernel', id: 'ema', field: null }, 9), /classé stateless mais stateCellsOf/, 'mutant kernel non détecté par l\'invariant');
  // le mutant délègue les tags NON touchés au vrai classifyNode : ne casse rien ailleurs (sanity —
  // prouve que le mutant est un bug PLAUSIBLE et localisé, pas un classifyNode entièrement cassé)
  assertCoherent(mutantClassifyNode, { op: 'bin', o: '+' }, null);
});

// ── partition ───────────────────────────────────────────────────────────────

test('MW-0 — partition : scripts indépendants se séparent, le CSE COLLE, sinks exactement une fois, sous-dags valides ≡ interp', () => {
  const sources = [
    'plot ema(close, 9)',                 // indépendant
    'plot sma(volume, 14) / volume',      // indépendant (volume ≠ close : src distincts ? src close vs volume = nœuds distincts, composantes distinctes)
    'plot ema(close, 9) * 2',             // partage ema(close,9) avec le script 0 via CSE
  ];
  const dags = sources.map(dagOf);
  const m = mergeDags(dags);
  assert.ok(m.ok, m.ok ? '' : m.error);
  const r = optimizeDag(m.dag);
  const dag = r.stats.failed === undefined && r.changed ? r.dag : m.dag;
  const tasks = partitionTasks(dag);
  // le CSE colle les scripts 0 et 2 (ema partagé) ; le script 1 est seul — 2 tâches
  assert.equal(tasks.length, 2, `tâches : ${tasks.map((t) => t.sinkIdxs.join('/')).join(' | ')}`);
  // chaque sink du dag dans EXACTEMENT une tâche
  const seen = new Set();
  for (const t of tasks) for (const s of t.sinkIdxs) { assert.ok(!seen.has(s), `sink ${s} dupliqué`); seen.add(s); }
  assert.equal(seen.size, dag.sinks.length, 'tous les sinks couverts');
  for (const t of tasks) {
    assert.ok(Number.isFinite(t.cost) && t.cost > 0, 'coût fini > 0');
    assert.equal(validateDagShape(t.dag), null, 'sous-dag valide');
    assert.ok(t.dag.sinks.length === t.sinkIdxs.length, 'sinks locaux = sinks portés');
  }
  // déterminisme
  const tasks2 = partitionTasks(dag);
  assert.deepEqual(tasks.map((t) => [t.id, ...t.sinkIdxs]), tasks2.map((t) => [t.id, ...t.sinkIdxs]));
});

test('MW-0 — partition : composante MORTE omise (jamais de travail non-observable) + sink sans dep total', () => {
  const dag = dagOf('plot close + 1');
  // greffe un nœud mort (composante sans sink) — dag forgé volontairement NON balayé
  const forged = {
    nodes: [...dag.nodes, { id: dag.nodes.length, o: { op: 'const', v: 42 }, deps: [], paramDeps: [], naClass: 'pure', from: 0 }],
    sinks: dag.sinks,
  };
  const tasks = partitionTasks(forged);
  assert.equal(tasks.length, 1);
  const ids = new Set(tasks[0].dag.nodes.map((n) => n.o.op));
  assert.ok(tasks[0].dag.nodes.length === dag.nodes.length, 'le mort est omis du sous-dag');
  // sink sans dep (dégénéré) : total, pas de throw
  const t2 = partitionTasks({ nodes: dag.nodes, sinks: [...dag.sinks, { s: 'plot', label: null, deps: [] }] });
  assert.ok(t2.length >= 1);
});

// ── plan LPT ────────────────────────────────────────────────────────────────

test('MW-0 — LPT : cas construit exact, borne 4/3, N=1 dégénéré, totalité, déterminisme', () => {
  // Graham : coûts 5,4,3,3,3 sur 2 workers → LPT makespan 9 : 5→w0 ; 4→w1 ; 3→w1(7) ; 3→w0(8) ; 3→w1(10)… 
  const p = planSchedule([5, 4, 3, 3, 3], 2);
  assert.deepEqual(p.assignment, [0, 1, 1, 0, 1]);
  assert.equal(p.makespan, 10);
  assert.deepEqual(p.perWorker, [8, 10]);
  assert.deepEqual(p.levels, [[0, 1, 2, 3, 4]], 'v1 : un seul niveau');
  // bornes : (a) list-scheduling PROUVABLE makespan ≤ total/N + maxCost (toujours) ;
  // (b) Graham 4/3 vs l'OPT force-brute sur petits cas — PAS vs LB : le ratio
  // makespan/LB atteint 3N/(2N+1) → 3/2 sur K ≡ 1 (mod N) tâches égales (11×1 sur 5 :
  // 3 vs LB 2.2 = 1.36 > 4/3) — l'assert naïf 4/3·LB était théoriquement FAUX.
  const rnd = mulberry(0xbeef);
  for (let it = 0; it < 300; it++) {
    const K = 1 + Math.floor(rnd() * 20), N = 1 + Math.floor(rnd() * 8);
    const costs = Array.from({ length: K }, () => Math.floor(rnd() * 1000) + 1);
    const pl = planSchedule(costs, N);
    const total = costs.reduce((a, b) => a + b, 0);
    assert.ok(pl.makespan <= total / N + Math.max(...costs) + 1e-9, `makespan ${pl.makespan} > total/N+max`);
    assert.equal(pl.perWorker.reduce((a, b) => a + b, 0), total, 'conservation de la charge');
    for (const w of pl.assignment) assert.ok(w >= 0 && w < N);
  }
  // le contre-exemple du ratio vs LB : 11 tâches égales / 5 workers — LPT rend 3 (correct),
  // et la borne prouvable tient
  const cx = planSchedule(Array(11).fill(1), 5);
  assert.equal(cx.makespan, 3);
  // Graham 4/3 vs OPT exact (force brute) sur petits cas seedés
  const bruteOpt = (costs, N) => {
    let best = Infinity;
    const loads = new Array(N).fill(0);
    const go = (i) => {
      if (i === costs.length) { best = Math.min(best, Math.max(...loads)); return; }
      const seen = new Set();
      for (let w = 0; w < N; w++) {
        if (seen.has(loads[w])) continue; // symétrie
        seen.add(loads[w]);
        loads[w] += costs[i];
        if (Math.max(...loads) < best) go(i + 1);
        loads[w] -= costs[i];
      }
    };
    go(0);
    return best;
  };
  for (let it = 0; it < 40; it++) {
    const K = 3 + Math.floor(rnd() * 8), N = 2 + Math.floor(rnd() * 2);
    const costs = Array.from({ length: K }, () => Math.floor(rnd() * 50) + 1);
    const pl = planSchedule(costs, N);
    const opt = bruteOpt(costs, N);
    assert.ok(pl.makespan <= (4 / 3 - 1 / (3 * N)) * opt + 1e-9, `Graham : ${pl.makespan} > (4/3−1/3N)·${opt} (K=${K} N=${N} costs=${costs})`);
  }
  // N=1 : tout au worker 0
  const p1 = planSchedule([3, 7, 2], 1);
  assert.deepEqual(p1.assignment, [0, 0, 0]);
  assert.equal(p1.makespan, 12);
  // totalité
  assert.deepEqual(planSchedule([], 4).assignment, []);
  assert.equal(planSchedule([1, 2], 0).perWorker.length, 1);
  assert.equal(planSchedule([1, 2], NaN).perWorker.length, 1);
  assert.equal(planSchedule([NaN, Infinity, 3], 2).makespan, 3, 'coûts non-finis = 0 (belt)');
  // déterminisme
  assert.deepEqual(planSchedule([5, 4, 3, 3, 3], 2), planSchedule([5, 4, 3, 3, 3], 2));
});

// ── LE HARNAIS 1≡N in-process (§10.3) — graine JOURNALISÉE, rejouable ────────

const HARNESS_SETS = [
  ['plot ema(close, 9)', 'plot sma(volume, 14)', 'plot rsi(close, 7)'],
  ['plot ema(close, 21) + wma(close, 5)', 'plot ema(close, 21) * 2', 'plot highest(high, 10) - lowest(low, 10)', 'plot cum(volume) / 1000'],
  ['i = input(9, 2..30)\nplot sma(close, i)', 'plot macd(close).hist', 'plot bollinger(close, 12).upper', 'plot close[3] + stdev(close, 8)'],
];

function runHarnessCase(sources, seed, workers) {
  const rnd = mulberry(seed);
  const bars = 96;
  const data = mkData(bars, seed ^ 0x5eed);
  const dags = sources.map(dagOf);
  // RÉFÉRENCE : le module mergé unique (le chemin produit M2b-2, N=1 dégénéré)
  const ref = compileMergedDagWasm(dags, { capacity: bars });
  assert.ok(ref.ok, `[seed ${seed}] mergé : ${ref.ok ? '' : ref.error}`);
  ref.mod.reset();
  const st = ref.mod.run(data);
  assert.ok(st.ok !== false, `[seed ${seed}] run mergé`);
  const refCols = ref.mod.sinkColumns();
  // PARTITION du dag mergé-optimisé (même découpage sémantique que la référence —
  // les VALEURS convergent par le gate I7 des deux chemins, quel que soit le dag interne)
  const m = mergeDags(dags);
  assert.ok(m.ok);
  const r = optimizeDag(m.dag);
  const dag = r.stats.failed === undefined && r.changed ? r.dag : m.dag;
  const tasks = partitionTasks(dag);
  // invariant : chaque sink exactement une fois
  const owner = new Map();
  for (let t = 0; t < tasks.length; t++) for (const s of tasks[t].sinkIdxs) {
    assert.ok(!owner.has(s), `[seed ${seed}] sink ${s} revendiqué deux fois`);
    owner.set(s, t);
  }
  assert.equal(owner.size, dag.sinks.length, `[seed ${seed}] sinks non couverts`);
  // plan + exécution sous ORDRE ADVERSARIAL seedé (in-process : l'assignation ne peut
  // influencer que par l'ORDRE et le regroupement — c'est exactement ce qu'on stresse)
  const plan = planSchedule(tasks.map((t) => t.cost), workers);
  const order = tasks.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const claimed = new Set();
  const taskCols = new Array(tasks.length);
  for (const t of order) {
    assert.ok(!claimed.has(t), `[seed ${seed}] tâche ${t} réclamée deux fois`);
    claimed.add(t);
    const c = compileDagWasm(tasks[t].dag, { capacity: bars });
    assert.ok(c.ok, `[seed ${seed}] tâche ${t} : ${c.ok ? '' : c.error}`);
    c.mod.reset();
    const stt = c.mod.run(data);
    assert.ok(stt.ok !== false, `[seed ${seed}] run tâche ${t}`);
    taskCols[t] = c.mod.sinkColumns();
  }
  assert.equal(claimed.size, tasks.length, `[seed ${seed}] tâches non exécutées (plan ${JSON.stringify(plan.assignment)})`);
  // RECOMPOSITION par sink (l'ordre des sinks est PRÉSERVÉ par merge/opt/partition —
  // l'invariant d'indice) puis byte-égalité colonne à colonne vs la référence
  for (let s = 0; s < dag.sinks.length; s++) {
    const t = owner.get(s);
    const local = tasks[t].sinkIdxs.indexOf(s);
    const got = taskCols[t][local];
    const want = refCols[s];
    assert.equal(got.columns.length, want.columns.length, `[seed ${seed}] sink ${s} : arité`);
    for (let c = 0; c < want.columns.length; c++) {
      assertColBytes(want.columns[c], got.columns[c], `[seed ${seed}] workers=${workers} sink ${s} col ${c}`);
    }
  }
}

test('MW-0 — HARNAIS 1≡N : mergé-mono ≡ tâches-par-composante sous ordres adversariaux seedés × N ∈ {1,2,4,8}', () => {
  for (let si = 0; si < HARNESS_SETS.length; si++) {
    for (const workers of [1, 2, 4, 8]) {
      for (const seed of [0x1a2b + si, 0x9c4d + si * 7]) {
        runHarnessCase(HARNESS_SETS[si], seed, workers);
      }
    }
  }
});

test('MW-0 — HARNAIS : un knob PARTAGÉ par 2 cônes disjoints est DUPLIQUÉ (leaf-cut) — l\'override règle TOUTES les copies', () => {
  // NIT pass-2 : le leaf-cut duplique l'input entre les tâches qui le consomment — un
  // override qui raterait une copie divergerait (la 2e tâche au défaut). Le harnais
  // règle CHAQUE tâche propriétaire via sa propre chaîne de remaps.
  const src = 'i = input(9, 2..30)\nplot ema(close, i)\nplot sma(volume, i)';
  const dags = [dagOf(src)];
  const bars = 64;
  const data = mkData(bars, 0xd0b1);
  const knobO0 = dags[0].nodes.find((n) => n.o.op === 'input').id;
  const ref = compileMergedDagWasm(dags, { capacity: bars, inputsPerScript: [new Map([[knobO0, 25]])] });
  assert.ok(ref.ok, ref.ok ? '' : ref.error);
  ref.mod.reset();
  ref.mod.run(data);
  const refCols = ref.mod.sinkColumns();
  const m = mergeDags(dags);
  assert.ok(m.ok);
  const r = optimizeDag(m.dag);
  const dag = r.stats.failed === undefined && r.changed ? r.dag : m.dag;
  const toOpt = (id) => (r.stats.failed === undefined && r.changed ? r.remap.get(id) : id);
  const idMergedOpt = toOpt(m.scripts[0].remap.get(knobO0));
  const tasks = partitionTasks(dag);
  const owners = tasks.map((t, i) => [t, i]).filter(([t]) => t.remap.has(idMergedOpt)).map(([, i]) => i);
  assert.ok(owners.length >= 2, `le knob doit être dupliqué (leaf-cut) : ${owners.length} propriétaire(s)`);
  for (let t = 0; t < tasks.length; t++) {
    const inputs = tasks[t].remap.has(idMergedOpt) ? new Map([[tasks[t].remap.get(idMergedOpt), 25]]) : undefined;
    const c = compileDagWasm(tasks[t].dag, { capacity: bars, inputs });
    assert.ok(c.ok, c.ok ? '' : c.error);
    c.mod.reset();
    c.mod.run(data);
    const cols = c.mod.sinkColumns();
    for (const s of tasks[t].sinkIdxs) {
      const local = tasks[t].sinkIdxs.indexOf(s);
      for (let cc = 0; cc < refCols[s].columns.length; cc++) {
        assertColBytes(refCols[s].columns[cc], cols[local].columns[cc], `knob dupliqué sink ${s} col ${cc}`);
      }
    }
  }
});

test('MW-0 — HARNAIS : les knobs traversent la chaîne de remaps (solo → mergé → tâche)', () => {
  const sources = ['i = input(9, 2..30)\nplot sma(close, i)', 'plot ema(close, 5)'];
  const dags = sources.map(dagOf);
  const bars = 64;
  const data = mkData(bars, 0xcafe);
  const knobO0 = dags[0].nodes.find((n) => n.o.op === 'input').id;
  const overrides = [new Map([[knobO0, 21]]), undefined];
  // référence mergée AVEC overrides par script
  const ref = compileMergedDagWasm(dags, { capacity: bars, inputsPerScript: overrides });
  assert.ok(ref.ok, ref.ok ? '' : ref.error);
  ref.mod.reset();
  ref.mod.run(data);
  const refCols = ref.mod.sinkColumns();
  // tâches : traduire l'override via scripts[k].remap (solo→mergé BRUT)… le harnais
  // partitionne le dag OPTIMISÉ : composer avec le remap d'optimizeDag puis task.remap
  const m = mergeDags(dags);
  assert.ok(m.ok);
  const r = optimizeDag(m.dag);
  const dag = r.stats.failed === undefined && r.changed ? r.dag : m.dag;
  const toOpt = (idMerged) => (r.stats.failed === undefined && r.changed ? r.remap.get(idMerged) : idMerged);
  const idMergedOpt = toOpt(m.scripts[0].remap.get(knobO0));
  const tasks = partitionTasks(dag);
  const t0 = tasks.findIndex((t) => t.remap.has(idMergedOpt));
  assert.ok(t0 >= 0, 'le knob vit dans une tâche');
  const idLocal = tasks[t0].remap.get(idMergedOpt);
  for (let t = 0; t < tasks.length; t++) {
    const c = compileDagWasm(tasks[t].dag, { capacity: bars, inputs: t === t0 ? new Map([[idLocal, 21]]) : undefined });
    assert.ok(c.ok, c.ok ? '' : c.error);
    c.mod.reset();
    c.mod.run(data);
    const cols = c.mod.sinkColumns();
    for (const s of tasks[t].sinkIdxs) {
      const local = tasks[t].sinkIdxs.indexOf(s);
      for (let cc = 0; cc < refCols[s].columns.length; cc++) {
        assertColBytes(refCols[s].columns[cc], cols[local].columns[cc], `knob-remap sink ${s} col ${cc}`);
      }
    }
  }
});

test('MW-0 — finding pass-1 (MED) : les FEUILLES partagées ne collent JAMAIS — 16 indicateurs indépendants = 16 tâches', () => {
  const sources = Array.from({ length: 16 }, (_, i) => `plot ema(close, ${5 + i})`);
  const dags = sources.map(dagOf);
  const m = mergeDags(dags);
  assert.ok(m.ok);
  const r = optimizeDag(m.dag);
  const dag = r.stats.failed === undefined && r.changed ? r.dag : m.dag;
  const tasks = partitionTasks(dag);
  assert.equal(tasks.length, 16, `le src close partagé collait tout : ${tasks.length} tâche(s)`);
  // et la relation 1≡N tient sur ce set (recomposition byte-exacte)
  runHarnessCase(sources.slice(0, 6), 0x1eaf1, 3);
  // const partagé (période 20 CSE-partagée) ne colle pas non plus
  const dags2 = ['plot ema(close, 20)', 'plot sma(open, 20)'].map(dagOf);
  const m2 = mergeDags(dags2);
  const r2 = optimizeDag(m2.dag);
  const d2 = r2.stats.failed === undefined && r2.changed ? r2.dag : m2.dag;
  assert.equal(partitionTasks(d2).length, 2, 'le const 20 partagé collait');
  // le VRAI CSE interne (stateful partagé) colle TOUJOURS
  const dags3 = ['plot ema(close, 21)', 'plot ema(close, 21) * 2'].map(dagOf);
  const m3 = mergeDags(dags3);
  const r3 = optimizeDag(m3.dag);
  const d3 = r3.stats.failed === undefined && r3.changed ? r3.dag : m3.dag;
  assert.equal(partitionTasks(d3).length, 1, 'l\'ema partagé (état) doit coller');
});

test('MW-0 — finding pass-1 (MED) : dag malformé (dep hors-bornes) → [] PROPRE, jamais une boucle infinie', () => {
  const base = dagOf('plot close + 1');
  const forge = (mut) => {
    const nodes = base.nodes.map((n) => ({ ...n, deps: [...n.deps], paramDeps: [...n.paramDeps] }));
    mut(nodes);
    return { nodes, sinks: base.sinks };
  };
  // dep interne hors-bornes (le cas qui BOUCLAIT : coercition Int32Array undefined→0)
  const oobDep = forge((ns) => { ns[ns.length - 1].deps = [0, 999]; });
  assert.deepEqual(partitionTasks(oobDep), []);
  const negDep = forge((ns) => { ns[ns.length - 1].deps = [-1]; });
  assert.deepEqual(partitionTasks(negDep), []);
  const fracDep = forge((ns) => { ns[ns.length - 1].paramDeps = [1.5]; });
  assert.deepEqual(partitionTasks(fracDep), []);
  // sink hors-bornes : [] propre aussi (avant : TypeError sweepDag)
  assert.deepEqual(partitionTasks({ nodes: base.nodes, sinks: [{ s: 'plot', label: null, deps: [999] }] }), []);
});

test('MW-0 — couverture pass-1 : set-de-1, script SCINDÉ en 2 tâches, records multi-colonnes — relation 1≡N intacte', () => {
  // set d'un seul script (dégénéré)
  runHarnessCase(['plot rsi(close, 9)'], 0x51e7, 2);
  // un script à 2 plots indépendants SE SCINDE (légal §10.1 — recomposition PAR SINK)
  const split = 'plot ema(close, 7)\nplot sma(volume, 11)';
  const dags = [dagOf(split)];
  const m = mergeDags(dags);
  const r = optimizeDag(m.dag);
  const dag = r.stats.failed === undefined && r.changed ? r.dag : m.dag;
  assert.equal(partitionTasks(dag).length, 2, 'le script à cônes disjoints doit se scinder');
  runHarnessCase([split, 'plot wma(close, 5)'], 0x5911, 4);
  // records (3 colonnes par sink) à travers la partition
  runHarnessCase(['plot bollinger(close, 14).upper', 'm = macd(close)\nplot m.macd + m.signal + m.hist'], 0x3ec5, 2);
});

// ── MW-3 : dégradation au budget agrégé (clause lang §7.3) ──────────────────

test('MW-3 — degradeToBudget : ordre d\'exclusion TOTAL (prio ASC, coût DESC, index), contrat dur, totalité', () => {
  const { degradeToBudget } = { degradeToBudget: degradeToBudgetRef };
  // sous budget : rien de déféré
  assert.deepEqual(degradeToBudget([10, 20, 30], [1, 2, 3], 100), { included: [0, 1, 2], deferred: [] });
  // dépassement : la prio la plus basse sort d'abord ; à prio égale la PLUS GROSSE
  const r1 = degradeToBudget([10, 40, 20, 30], [2, 1, 1, 2], 60);
  assert.deepEqual(r1.deferred, [1], 'prio 1, coût 40 (le plus gros des prio-basses) suffit : 100−40=60');
  assert.deepEqual(r1.included, [0, 2, 3]);
  const r2 = degradeToBudget([10, 40, 20, 30], [2, 1, 1, 2], 30);
  assert.deepEqual(r2.deferred, [1, 2, 3], '40 puis 20 (prio 1) puis 30 (prio 2, plus gros que 10)');
  // tâche unique au-dessus du budget : déférée aussi (contrat dur)
  assert.deepEqual(degradeToBudget([500], [9], 100).deferred, [0]);
  // tie-break index à prio ET coût égaux
  const r3 = degradeToBudget([10, 10, 10], [1, 1, 1], 20);
  assert.deepEqual(r3.deferred, [0]);
  // totalité : budget infini/NaN = illimité ; budget 0 = tout déféré ; coûts non-finis = 0
  assert.deepEqual(degradeToBudget([5, 5], [1, 2], Infinity).deferred, []);
  assert.deepEqual(degradeToBudget([5, 5], [1, 2], NaN).deferred, []);
  assert.deepEqual(degradeToBudget([5, 5], [1, 2], 0).deferred, [0, 1]);
  assert.deepEqual(degradeToBudget([NaN, 5], [1, 2], 4).deferred, [1], 'NaN coûte 0, la vraie tâche sort');
  // property seedée : partition exacte + Σ included ≤ budget + déterminisme
  const rnd = mulberry(0xb4d6e7);
  for (let it = 0; it < 400; it++) {
    const K = 1 + Math.floor(rnd() * 12);
    const costs = Array.from({ length: K }, () => Math.floor(rnd() * 100));
    const prios = Array.from({ length: K }, () => Math.floor(rnd() * 4));
    const budget = Math.floor(rnd() * 300);
    const r = degradeToBudget(costs, prios, budget);
    const all = [...r.included, ...r.deferred].sort((a, b) => a - b);
    assert.deepEqual(all, costs.map((_, i) => i), 'partition exacte');
    const sum = r.included.reduce((s, i) => s + costs[i], 0);
    assert.ok(sum <= budget, `Σ ${sum} > budget ${budget}`);
    assert.deepEqual(degradeToBudget(costs, prios, budget), r, 'déterminisme');
  }
});
