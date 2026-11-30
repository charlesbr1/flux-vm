// src/flux/display/mw-fleet-browser.test.mjs — S1b+S1c : le harnais de la flotte BROWSER sur des
// MOCK Workers déterministes qui exécutent le VRAI cœur (mw-core.runTask) — 1≡N byte-exact,
// timeout de lot (reject nommé + respawn GLOBAL + époque + rejeu {retries}), onerror, et le
// plumbing hérité de workers.ts. Le transport Web Worker RÉEL (crossOriginIsolated) se prouve en
// S1f (Playwright) — ici on prouve le PLUMBING de la flotte, node-side, sans un seul aléa non
// seedé (livraisons asynchrones ordonnées par un PRNG mulberry).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from '../lang/parse.ts';
import { lowerProgram } from '../lang/ast.ts';
import { inferProgram } from '../lang/infer.ts';
import { lowerToDag } from '../lang/dag.ts';
import { optimizeDag, mergeDags } from '../lang/opt.ts';
import { compileDagWasm, compileDagWasmPack, compileMergedDagWasm } from '../lang/wasm.ts';
import { partitionTasks, planSchedule } from '../lang/scheduler.ts';
import { runTask, hostColumnsToSab } from '../lang/mw-core.ts';
import { spawnFleetBrowser } from './mw-fleet-browser.ts';
import { mkWalk, hostileDatasets } from '../../../tests/flux-lawkit.mjs';

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], 'syntaxe : ' + src.split('\n')[0]);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), JSON.stringify(inf.diagnostics));
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null);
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
  let px = 110;
  for (let i = 0; i < n; i++) {
    px = Math.max(1, px + (rnd() - 0.5) * 3);
    d.time[i] = 1e9 + i * 60; d.open[i] = px; d.close[i] = Math.max(1, px + (rnd() - 0.5));
    d.high[i] = Math.max(d.open[i], d.close[i]) + rnd(); d.low[i] = Math.max(0.5, Math.min(d.open[i], d.close[i]) - rnd());
    d.volume[i] = 700 + rnd() * 600;
  }
  return d;
}
const u64 = (c) => new BigUint64Array(c.buffer, c.byteOffset, c.length);

/** partition + compile par tâche sur le MAIN → FleetTask[] + la correspondance sinks (recette MW-2). */
function prepareTasks(sources, bars) {
  const dags = sources.map(dagOf);
  const m = mergeDags(dags);
  assert.ok(m.ok, m.ok ? '' : m.error);
  const r = optimizeDag(m.dag);
  const dag = r.stats.failed === undefined && r.changed ? r.dag : m.dag;
  const tasks = partitionTasks(dag);
  const owner = new Map();
  for (let t = 0; t < tasks.length; t++) for (const s of tasks[t].sinkIdxs) owner.set(s, t);
  assert.equal(owner.size, dag.sinks.length);
  const fleetTasks = tasks.map((t, i) => {
    const c = compileDagWasm(t.dag, { capacity: bars });
    assert.ok(c.ok, c.ok ? '' : c.error);
    return { taskId: i, bytes: c.mod.bytes, meta: c.mod.meta };
  });
  return { dags, dag, tasks, owner, fleetTasks };
}

/** le témoin mergé-mono (main thread) — la référence byte-exacte du 1≡N. */
function refColumns(dags, bars, data) {
  const ref = compileMergedDagWasm(dags, { capacity: bars });
  assert.ok(ref.ok, ref.ok ? '' : ref.error);
  ref.mod.reset();
  const st = ref.mod.run(data);
  assert.ok(st.ok !== false);
  return ref.mod.sinkColumns();
}

/** compare par-sink les colonnes de la flotte au témoin — BigUint64-égales (payloads NaN compris). */
function assertByteExact(results, dag, tasks, owner, want, tag) {
  const byId = new Map(results.map((r) => [r.taskId, r]));
  for (let s = 0; s < dag.sinks.length; s++) {
    const t = owner.get(s);
    const local = tasks[t].sinkIdxs.indexOf(s);
    const got = byId.get(t).columns[local];
    assert.equal(got.length, want[s].columns.length, `${tag} sink ${s} arité`);
    for (let c = 0; c < got.length; c++) {
      const ga = u64(got[c]), wa = u64(want[s].columns[c]);
      for (let i = 0; i < ga.length; i++) assert.equal(ga[i], wa[i], `${tag} sink ${s} col ${c} barre ${i}`);
    }
  }
}

/** Fabrique une RUCHE de mock Workers déterministes : chaque postMessage exécute le VRAI runTask
 * et livre le done en ASYNCHRONE (setTimeout 0..8 ms tiré du PRNG seedé — permute les ordres de
 * complétion) ; terminate() respecte la sémantique DOM (un worker terminé n'exécute NI ne livre
 * plus rien, re-terminate = no-op). Options adversariales (toutes seedées/one-shot) :
 *   hangOnce   : Set<taskId> — la tâche PEND (ni done ni erreur), une seule fois ;
 *   hangAlways : Set<taskId> — la tâche PEND à CHAQUE tentative (timeout PERMANENT, ne guérit jamais) ;
 *   errorOnce  : Set<taskId> — le worker jette (onerror) au lieu de répondre, une seule fois ;
 *   dupDones   : chaque done est livré DEUX fois (forge un done dupliqué) ;
 *   unknownDone: un done de taskId INCONNU (987654) précède le premier done réel (one-shot) ;
 *   staleOnBatch: n — au premier post du lot n, forge un done TARDIF d'époque n-1 (périmée).
 * — MUTANTS de protocole (audit gap : au-delà du forgeage bien-formé, cf. tests dédiés) —
 *   garbageBeforeDone : avant CHAQUE done réel, livre une rafale de messages MALFORMÉS (null,
 *     chaîne, objet sans `kind`, mauvais `kind`) — un garde `!m || m.kind !== 'done'` absent
 *     déréférencerait m.batchId sur un non-objet ⇒ throw non-catché dans le callback ;
 *   futureEpochOnBatch: n — au premier post du lot n, forge un done d'époque FUTURE (n+1, jamais
 *     dispatchée) — symétrique de staleOnBatch (qui ne forge que le PASSÉ) ;
 *   reverseFirstTask : la tâche taskId=0 (postée EN PREMIER par runOnce) répond EN DERNIER (délai
 *     déterministe inversé, remplace le jitter aléatoire) — prouve l'absence d'hypothèse d'ordre. */
function mkHive(seed, opts = {}) {
  const rnd = mulberry(seed);
  const spawned = [];
  const hive = {
    spawned,
    hangOnce: opts.hangOnce ?? null,
    hangAlways: opts.hangAlways ?? null,
    errorOnce: opts.errorOnce ?? null,
    dupDones: opts.dupDones ?? false,
    unknownDone: opts.unknownDone ?? false,
    staleOnBatch: opts.staleOnBatch ?? 0,
    garbageBeforeDone: opts.garbageBeforeDone ?? false,
    futureEpochOnBatch: opts.futureEpochOnBatch ?? 0,
    reverseFirstTask: opts.reverseFirstTask ?? false,
    misrouteMap: opts.misrouteMap ?? null, // Map<taskId,taskId'> : livre un done MIS-ROUTÉ (taskId d'un AUTRE worker) avant le correct
  };
  hive.Ctor = class MockWorker {
    constructor(url, o) {
      this.url = url;
      this.moduleType = o && o.type;
      this.terminated = false;
      this.onmessage = null;
      this.onerror = null;
      spawned.push(this);
    }
    postMessage(msg) {
      if (this.terminated) return; // postMessage sur worker terminé : avalé (sémantique DOM)
      if (hive.hangOnce && hive.hangOnce.has(msg.taskId)) { hive.hangOnce.delete(msg.taskId); return; }
      if (hive.hangAlways && hive.hangAlways.has(msg.taskId)) return; // PEND à CHAQUE tentative (timeout permanent, ne guérit jamais)
      if (hive.errorOnce && hive.errorOnce.has(msg.taskId)) {
        hive.errorOnce.delete(msg.taskId);
        setTimeout(() => { if (!this.terminated && this.onerror) this.onerror({ message: 'boom' }); }, Math.floor(rnd() * 9));
        return;
      }
      if (hive.staleOnBatch === msg.batchId) { // done tardif forgé : époque batchId-1 (périmée)
        hive.staleOnBatch = 0;
        const stale = { kind: 'done', batchId: msg.batchId - 1, taskId: msg.taskId, error: 'done tardif forgé (doit être avalé)' };
        setTimeout(() => { if (!this.terminated && this.onmessage) this.onmessage({ data: stale }); }, 0);
      }
      if (hive.futureEpochOnBatch === msg.batchId) { // done forgé d'époque FUTURE (batchId+1, jamais dispatchée)
        hive.futureEpochOnBatch = 0;
        const future = { kind: 'done', batchId: msg.batchId + 1, taskId: msg.taskId, columns: [] };
        setTimeout(() => { if (!this.terminated && this.onmessage) this.onmessage({ data: future }); }, 0);
      }
      const delay = hive.reverseFirstTask ? (msg.taskId === 0 ? 8 : 1) : Math.floor(rnd() * 9);
      setTimeout(() => {
        if (this.terminated) return; // livraison APRÈS terminate : supprimée
        if (hive.garbageBeforeDone) { // rafale de messages MALFORMÉS avant le done réel (jamais `{kind:'done',...}`)
          this.onmessage?.({ data: null });
          this.onmessage?.({ data: 'not-an-object' });
          this.onmessage?.({ data: { foo: 'bar' } });
          this.onmessage?.({ data: { kind: 'ping', batchId: msg.batchId, taskId: msg.taskId } });
        }
        const r = runTask(msg);
        if (hive.unknownDone) { hive.unknownDone = false; this.onmessage?.({ data: { ...r.msg, taskId: 987654 } }); }
        if (hive.misrouteMap && hive.misrouteMap.has(r.msg.taskId)) { // done MIS-ROUTÉ (taskId d'une tâche d'un AUTRE worker) livré AVANT le correct
          this.onmessage?.({ data: { ...r.msg, taskId: hive.misrouteMap.get(r.msg.taskId) } });
        }
        this.onmessage?.({ data: r.msg });
        if (hive.dupDones) this.onmessage?.({ data: r.msg });
      }, delay);
    }
    terminate() { this.terminated = true; }
  };
  return hive;
}

test('S1c — DURCISSEMENT onDone : un done MIS-ROUTÉ (taskId d\'un autre worker) est REJETÉ, colonnes INTACTES (mutant-bite)', async () => {
  // Fix : onDone lie le done au worker ASSIGNÉ (taskWorker). Un WorkerCtor forgé qui livre un done
  // au taskId d\'une tâche assignée à un AUTRE worker (mis-route/swap) est IGNORÉ → le done correct
  // gagne, résultats byte-INTACTS. Sans la garde (mutant), le mis-route serait accepté et mélangerait
  // silencieusement les colonnes (results[1] porterait les colonnes de la tâche 0) → assertByteExact mord.
  const bars = 96, seed = 0x515c0;
  const data = mkData(bars, seed ^ 0xfa11);
  const SET = ['plot ema(close, 9)', 'plot sma(volume, 14)']; // 2 tâches aux colonnes DIFFÉRENCIABLES
  const { dags, dag, tasks, owner, fleetTasks } = prepareTasks(SET, bars);
  assert.equal(fleetTasks.length, 2, 'préc. : 2 tâches indépendantes');
  const want = refColumns(dags, bars, data);
  // chaque worker livre le done de l\'AUTRE tâche (0↔1) AVANT son done correct — traverse les workers
  const hive = mkHive(seed, { misrouteMap: new Map([[0, 1], [1, 0]]) });
  const fleet = spawnFleetBrowser(2, { batchTimeoutMs: 10_000, WorkerCtor: hive.Ctor });
  try {
    const results = await fleet.runBatch(fleetTasks, [0, 1], data); // assignment FORCÉE t0→w0, t1→w1
    assertByteExact(results, dag, tasks, owner, want, 'mis-route'); // colonnes intactes malgré 2 dones mis-routés
  } finally { fleet.dispose(); }
});

test('S1c — LE HARNAIS sur mock Workers : mergé-mono ≡ flotte browser, byte-exact, N ∈ {1,2,4,8} × ordres permutés seedés', async () => {
  const SETS = [
    ['plot ema(close, 9)', 'plot sma(volume, 14)', 'plot rsi(close, 7)'],
    ['plot ema(close, 21) + wma(close, 5)', 'plot ema(close, 21) * 2', 'plot highest(high, 10) - lowest(low, 10)', 'plot macd(close).hist'],
  ];
  for (let si = 0; si < SETS.length; si++) {
    const bars = 96;
    for (const workers of [1, 2, 4, 8]) {
      const seed = 0x51bc + si * 31 + workers;
      const data = mkData(bars, seed ^ 0xfa11);
      const { dags, dag, tasks, owner, fleetTasks } = prepareTasks(SETS[si], bars);
      const want = refColumns(dags, bars, data);
      const plan = planSchedule(tasks.map((t) => t.cost), workers);
      const hive = mkHive(seed);
      const fleet = spawnFleetBrowser(workers, { batchTimeoutMs: 10_000, WorkerCtor: hive.Ctor });
      try {
        assert.equal(fleet.size, workers, `[seed ${seed}] size`);
        assert.equal(hive.spawned.length, workers, `[seed ${seed}] un Worker par slot`);
        const results = await fleet.runBatch(fleetTasks, plan.assignment, data);
        assert.equal(results.length, tasks.length, `[seed ${seed}]`);
        const prog = fleet.progress();
        assert.equal(prog.claimed, tasks.length, `[seed ${seed}] claimed`);
        assert.equal(prog.done, tasks.length, `[seed ${seed}] done`);
        assertByteExact(results, dag, tasks, owner, want, `[seed ${seed}] workers=${workers}`);
      } finally {
        await fleet.dispose();
      }
    }
  }
});

// injecte des ±Inf éparses (close, + high/low pour le signe) — extension LOCALE : le testkit
// partagé (tests/flux-lawkit.mjs) n'a QUE holes/plateau dans hostileDatasets(), pas ±Inf ; on ne
// le modifie pas (partagé), donc cette classe vit ici, au même rythme d'injection que `holes` de
// mkWalk (tous les ~60 bars, seedé).
function injectInfinities(d, seed) {
  const r = mulberry(seed);
  const close = Float64Array.from(d.close), high = Float64Array.from(d.high), low = Float64Array.from(d.low);
  for (let i = 40; i < close.length; i += 61) {
    const sign = r() < 0.5 ? 1 : -1;
    close[i] = sign * Infinity;
    if (sign > 0) high[i] = Infinity; else low[i] = -Infinity;
  }
  return { time: d.time, open: d.open, high, low, close, volume: d.volume };
}

// AUDIT GAP : la matrice N∈{1,2,4,8} ci-dessus ne roulait QUE des données BÉNIGNES (mkData, un
// walk propre) — jamais les classes hostiles qui font déjà loi ailleurs (metamorphic.test.mjs).
// On verrouille ICI que la FLOTTE (partition + dispatch + SAB + reconstruction des colonnes) ne
// dégrade AUCUNE classe hostile, à l'octet, quel que soit N — holes/NaN et plateau viennent du
// testkit partagé (réutilisés tels quels) ; ±Inf et la singularité de série COURTE (n∈{1,2,3} —
// le warm-up edge où les fenêtres dépassent la série, cf. metamorphic PÉRIODES SINGULIÈRES) sont
// des extensions locales, le testkit ne les fournissant pas.
test('S1c — classes HOSTILES dans la matrice de calcul de la flotte : holes/NaN, ±Inf, plateau, singularité courte (n∈{1,2,3}) × N ∈ {1,2,4,8}, byte-exact vs témoin', async () => {
  const PROGS = ['plot ema(close, 9)', 'plot macd(close)', 'plot highest(high, 10) - lowest(low, 10)'];
  const classes = [
    ...hostileDatasets(), // ['walk', propre] (contrôle) + ['holes', troué NaN] + ['plateau', ties]
    ['inf', injectInfinities(mkWalk(0x19f1, 300), 0x2bad)],
    ['singular-n1', mkWalk(0x51, 1)],
    ['singular-n2', mkWalk(0x52, 2)],
    ['singular-n3', mkWalk(0x53, 3)],
  ];
  let cases = 0;
  for (let ci = 0; ci < classes.length; ci++) {
    const [name, data] = classes[ci];
    const bars = data.close.length;
    const { dags, dag, tasks, owner, fleetTasks } = prepareTasks(PROGS, bars);
    const want = refColumns(dags, bars, data);
    for (const workers of [1, 2, 4, 8]) {
      const seed = 0xd000 + ci * 131 + workers;
      const hive = mkHive(seed);
      const plan = planSchedule(tasks.map((t) => t.cost), workers);
      const fleet = spawnFleetBrowser(workers, { batchTimeoutMs: 10_000, WorkerCtor: hive.Ctor });
      try {
        const results = await fleet.runBatch(fleetTasks, plan.assignment, data);
        assert.equal(results.length, tasks.length, `[${name} N=${workers}]`);
        assertByteExact(results, dag, tasks, owner, want, `[${name} N=${workers}]`);
        cases++;
      } finally {
        await fleet.dispose();
      }
    }
  }
  assert.equal(cases, classes.length * 4, 'toutes les classes hostiles × N ∈ {1,2,4,8} couvertes');
});

// AUDIT GAP : la loi CENTRALE d'une flotte qui DISTRIBUE du travail — changer le nombre de
// workers change SEULEMENT COMBIEN de workers PHYSIQUES exécutent les mêmes tâches PURES, jamais
// leur résultat (partitionTasks(dag) ne dépend PAS de N ; seule l'ASSIGNATION tâche→worker en
// dépend, via planSchedule). La matrice ci-dessus le prouvait déjà INDIRECTEMENT (chaque N
// byte-exact vs le MÊME témoin mono-thread ⇒ transitivement égaux entre eux) ; on la verrouille
// ICI EXPLICITEMENT et DIRECTEMENT — results(N) comparé À results(N=1), sans passer par la
// référence — la loi doit tenir même sans témoin externe.
test('S1c — LOI d\'invariance de PARTITION : N ∈ {1,2,4,8} calculent le MÊME lot, sortie BYTE-IDENTIQUE quel que soit le nombre de workers', async () => {
  const data = hostileDatasets()[1][1]; // dataset troué (NaN) — payloads NaN = le cas le plus
                                         // sensible à l'octet pour une preuve « identique »
  const bars = data.close.length;
  const { tasks, fleetTasks } = prepareTasks(
    ['plot ema(close, 21) + wma(close, 5)', 'plot ema(close, 21) * 2', 'plot highest(high, 10) - lowest(low, 10)', 'plot macd(close).hist'],
    bars,
  );
  const byN = new Map();
  for (const workers of [1, 2, 4, 8]) {
    const plan = planSchedule(tasks.map((t) => t.cost), workers);
    const hive = mkHive(0xc0de + workers);
    const fleet = spawnFleetBrowser(workers, { batchTimeoutMs: 10_000, WorkerCtor: hive.Ctor });
    try {
      const results = await fleet.runBatch(fleetTasks, plan.assignment, data);
      assert.equal(results.length, tasks.length, `[N=${workers}]`);
      byN.set(workers, results); // déjà trié par taskId (contrat Fleet — out.sort)
    } finally {
      await fleet.dispose();
    }
  }
  const assertResultsIdentical = (a, b, tag) => {
    assert.equal(a.length, b.length, `${tag}: #tâches ${a.length}≠${b.length}`);
    for (let t = 0; t < a.length; t++) {
      assert.equal(a[t].taskId, b[t].taskId, `${tag}: taskId[${t}]`);
      assert.equal(a[t].columns.length, b[t].columns.length, `${tag}: tâche ${a[t].taskId} #sinks`);
      for (let s = 0; s < a[t].columns.length; s++) {
        const as = a[t].columns[s], bs = b[t].columns[s];
        assert.equal(as.length, bs.length, `${tag}: tâche ${a[t].taskId} sink ${s} arité`);
        for (let c = 0; c < as.length; c++) {
          const ua = u64(as[c]), ub = u64(bs[c]);
          assert.equal(ua.length, ub.length, `${tag}: tâche ${a[t].taskId} sink ${s} col ${c} longueur`);
          for (let i = 0; i < ua.length; i++) assert.equal(ua[i], ub[i], `${tag}: tâche ${a[t].taskId} sink ${s} col ${c} barre ${i} — N diverge`);
        }
      }
    }
  };
  const ref = byN.get(1);
  for (const workers of [2, 4, 8]) assertResultsIdentical(byN.get(workers), ref, `N=${workers} vs N=1`);
  // MORSURE : la loi mord — un bit d'ULP flippé dans results(N=8) (COPIE, jamais l'original) doit
  // être détecté ; sans quoi la comparaison serait un oracle vacué (toujours vert par construction).
  // (ce test A DÉJÀ mordu une fois pendant l'écriture : un premier jet de assertResultsIdentical
  // comparait au mauvais niveau d'imbrication — columns[sink] au lieu de columns[sink][col] — u64()
  // recevait un Array (pas un TypedArray), .buffer valait undefined, BigUint64Array retombait sur
  // la surcharge « longueur » et produisait un tableau de longueur 0 : comparaison VACUE, toujours
  // verte. La morsure ci-dessous est ce qui a détecté et fait corriger ce bug de harnais.)
  const mutant = byN.get(8).map((res) => ({ taskId: res.taskId, columns: res.columns.map((sink) => sink.map((c) => Float64Array.from(c))) }));
  const mutCol = mutant[0].columns[0][0];
  mutCol[mutCol.length - 1] += 1e-9; // dernière barre : hors warmup NaN, une mutation finie garantie (bar 0 est souvent NaN — NaN+1e-9 se re-canonicalise à la MÊME empreinte, mutation invisible)
  assert.throws(() => assertResultsIdentical(mutant, ref, 'mutant'), /diverge/, 'la loi d\'invariance de partition mord');
});

test('S1c — les knobs traversent la flotte browser (chemin PACK : setParams à chaque run), byte-exact vs témoin', async () => {
  const dag = dagOf('p = input(20, 2..40)\nplot sma(close, p)');
  const bars = 64;
  const data = mkData(bars, 0x9acc);
  const knobId = dag.nodes.find((n) => n.o.op === 'input').id;
  const c = compileDagWasmPack(dag, { capacity: bars });
  assert.ok(c.ok, c.ok ? '' : c.error);
  // témoin main-thread à p=7
  const w7 = compileDagWasmPack(dag, { capacity: bars });
  w7.mod.reset(); w7.mod.setParams(new Map([[knobId, 7]])); w7.mod.run(data);
  const want = w7.mod.sinkColumns()[0].columns[0];
  const hive = mkHive(0x6b0c);
  const fleet = spawnFleetBrowser(1, { batchTimeoutMs: 5_000, WorkerCtor: hive.Ctor });
  try {
    const results = await fleet.runBatch(
      [{ taskId: 0, bytes: c.mod.bytes, meta: c.mod.meta, knobs: [[knobId, 7]] }],
      [0],
      data,
    );
    const got = results[0].columns[0][0];
    const ga = u64(got), wa = u64(want);
    for (let i = 0; i < ga.length; i++) assert.equal(ga[i], wa[i], `pack-flotte-browser barre ${i}`);
  } finally {
    await fleet.dispose();
  }
});

test('S1c — TIMEOUT de lot : reject nommé, respawn GLOBAL, done tardif d\'époque périmée avalé, {retries:1} rejoue byte-exact', async () => {
  const bars = 64;
  const data = mkData(bars, 0x7137);
  const { dags, dag, tasks, owner, fleetTasks } = prepareTasks(['plot ema(close, 9)', 'plot sma(volume, 14)', 'plot rsi(close, 7)'], bars);
  const want = refColumns(dags, bars, data);
  // (a) SANS retry : la tâche 0 PEND → le lot expire, reject nommé, TOUS les workers
  //     terminate+respawn ; la flotte reste utilisable (le hang était one-shot)
  {
    const hive = mkHive(0xa11, { hangOnce: new Set([0]) });
    const fleet = spawnFleetBrowser(2, { batchTimeoutMs: 500, WorkerCtor: hive.Ctor });
    try {
      await assert.rejects(fleet.runBatch(fleetTasks, [0, 1, 0], data), /lot expiré après 500 ms/);
      assert.equal(fleet.resilience().respawns, 2, 'respawn GLOBAL : les 2 workers');
      assert.equal(hive.spawned.length, 4, '2 initiaux + 2 remplaçants');
      assert.ok(hive.spawned[0].terminated && hive.spawned[1].terminated, 'les 2 initiaux terminés');
      assert.ok(!hive.spawned[2].terminated && !hive.spawned[3].terminated, 'les remplaçants vivants');
      const r = await fleet.runBatch(fleetTasks, [0, 1, 0], data);
      assert.equal(r.length, tasks.length, 'la flotte reste utilisable après le reset global');
      assertByteExact(r, dag, tasks, owner, want, 'post-timeout');
    } finally {
      await fleet.dispose();
    }
  }
  // (b) AVEC {retries:1} : le rejeu (époque 2) réussit byte-exact MALGRÉ un done tardif forgé
  //     d'époque 1 (périmée) livré pendant le rejeu — l'époque batchId l'avale
  {
    const hive = mkHive(0xa12, { hangOnce: new Set([1]), staleOnBatch: 2 });
    const fleet = spawnFleetBrowser(2, { batchTimeoutMs: 500, WorkerCtor: hive.Ctor });
    try {
      const results = await fleet.runBatch(fleetTasks, [0, 1, 0], data, { retries: 1 });
      assert.equal(results.length, tasks.length);
      assert.equal(fleet.resilience().retriedBatches, 1, 'le retry a compté');
      assert.equal(fleet.resilience().respawns, 2, 'un seul reset global (au timeout)');
      assert.equal(hive.staleOnBatch, 0, 'le done tardif forgé a bien été livré');
      assertByteExact(results, dag, tasks, owner, want, 'retry-timeout');
    } finally {
      await fleet.dispose();
    }
  }
});

test('S1c — retries NON-FINI (NaN/∞) ⇒ borné à 0 (aucun rejeu infini = PAS DE HANG) — revue S1 passe-5', async () => {
  // La tâche 0 PEND toujours (hangAlways) ⇒ chaque tentative expire. Sans la coercion Number.isFinite,
  // `attempt >= NaN/∞` serait false À JAMAIS ⇒ rejeu non-borné = HANG (viole « jamais un hang »). Avec la
  // coercion, NaN/∞ ⇒ max 0 ⇒ une tentative puis reject. Le fait que assert.rejects se RÉSOLVE prouve la
  // borne : sans le fix, runBatch ne se réglerait jamais → le test pendrait (aucun rejeu ne réussit jamais).
  const bars = 32;
  const { fleetTasks } = prepareTasks(['plot ema(close, 9)'], bars);
  const data = mkData(bars, 0x9a);
  for (const badRetries of [NaN, Infinity]) {
    const hive = mkHive(0x9a, { hangAlways: new Set([0]) });
    const fleet = spawnFleetBrowser(1, { batchTimeoutMs: 30, WorkerCtor: hive.Ctor });
    try {
      await assert.rejects(fleet.runBatch(fleetTasks, [0], data, { retries: badRetries }), /lot expiré/, `retries ${badRetries} → rejette (borné à 0)`);
      assert.equal(fleet.resilience().retriedBatches, 0, `retries ${badRetries} → 0 rejeu (pas de boucle infinie)`);
    } finally {
      await fleet.dispose();
    }
  }
});

test('S1c — onerror (la seule mort observable) : reject nommé, reset global, {retries:1} rejoue byte-exact', async () => {
  const bars = 64;
  const data = mkData(bars, 0x0e77);
  const { dags, dag, tasks, owner, fleetTasks } = prepareTasks(['plot ema(close, 9)', 'plot sma(volume, 14)', 'plot rsi(close, 7)'], bars);
  const want = refColumns(dags, bars, data);
  // (a) sans retry : reject nommé + reset global immédiat (pas d'attente de timeout)
  {
    const hive = mkHive(0xe71, { errorOnce: new Set([2]) });
    const fleet = spawnFleetBrowser(2, { batchTimeoutMs: 5_000, WorkerCtor: hive.Ctor });
    try {
      await assert.rejects(fleet.runBatch(fleetTasks, [0, 1, 0], data), /worker mort \(error\) pendant le lot : boom/);
      assert.equal(fleet.resilience().respawns, 2, 'reset GLOBAL après onerror');
      const r = await fleet.runBatch(fleetTasks, [0, 1, 0], data);
      assertByteExact(r, dag, tasks, owner, want, 'post-onerror');
    } finally {
      await fleet.dispose();
    }
  }
  // (b) avec {retries:1} : rejoue sur la flotte re-spawnée, byte-exact
  {
    const hive = mkHive(0xe72, { errorOnce: new Set([0]) });
    const fleet = spawnFleetBrowser(2, { batchTimeoutMs: 5_000, WorkerCtor: hive.Ctor });
    try {
      const results = await fleet.runBatch(fleetTasks, [0, 1, 0], data, { retries: 1 });
      assert.equal(results.length, tasks.length);
      assert.equal(fleet.resilience().retriedBatches, 1);
      assertByteExact(results, dag, tasks, owner, want, 'retry-onerror');
    } finally {
      await fleet.dispose();
    }
  }
});

test('S1c — protocole : done DUPLIQUÉ ignoré, done INCONNU ignoré, tâche en ERREUR rejette avec son taskId (flotte réutilisable)', async () => {
  const bars = 64;
  const data = mkData(bars, 0xd0d0);
  const { dags, dag, tasks, owner, fleetTasks } = prepareTasks(['plot ema(close, 9)', 'plot sma(volume, 14)'], bars);
  const want = refColumns(dags, bars, data);
  for (const opts of [{ dupDones: true }, { unknownDone: true }]) {
    const hive = mkHive(0xd11, opts);
    const fleet = spawnFleetBrowser(2, { batchTimeoutMs: 5_000, WorkerCtor: hive.Ctor });
    try {
      const results = await fleet.runBatch(fleetTasks, [0, 1], data);
      assert.equal(results.length, tasks.length, JSON.stringify(opts));
      assertByteExact(results, dag, tasks, owner, want, JSON.stringify(opts));
    } finally {
      await fleet.dispose();
    }
  }
  // une tâche en erreur (bytes corrompus → done{error}) rejette AVEC son taskId ; la flotte survit
  {
    const corrupted = fleetTasks.map((t, i) => (i === 0 ? { ...t, bytes: t.bytes.slice(0, 8) } : t));
    const hive = mkHive(0xd12);
    const fleet = spawnFleetBrowser(2, { batchTimeoutMs: 5_000, WorkerCtor: hive.Ctor });
    try {
      await assert.rejects(fleet.runBatch(corrupted, [0, 1], data), /tâche 0/);
      assert.equal(fleet.resilience().respawns, 0, 'erreur de TÂCHE : déterministe, pas un reset d\'infrastructure');
      const results = await fleet.runBatch(fleetTasks, [0, 1], data);
      assert.equal(results.length, tasks.length, 'un lot sain passe ensuite');
    } finally {
      await fleet.dispose();
    }
  }
});

// AUDIT GAP : le test « protocole » ci-dessus FORGE des messages bien-formés en PLUS d'un échange
// par ailleurs correct (done dupliqué, done de taskId inconnu) — ça prouve les gardes doneIds et
// validIds, mais jamais rien qui MUTE la forme ou l'ordre d'un échange. Ici : trois mutants qui
// vont au-delà du forgeage additif — messages MALFORMÉS (non-'done'), époque FUTURE (symétrique du
// staleOnBatch déjà testé, qui ne forge que le PASSÉ), et ordre de complétion INVERSÉ déterministe.
test('S1c — MUTANTS de protocole (au-delà du forgeage bien-formé) : messages MALFORMÉS, époque FUTURE forgée, ordre de complétion INVERSÉ — absorbés/ignorés, résultat byte-exact', async () => {
  const bars = 48;
  const data = mkData(bars, 0xf00d);
  const { dags, dag, tasks, owner, fleetTasks } = prepareTasks(['plot ema(close, 9)', 'plot sma(volume, 14)'], bars);
  const want = refColumns(dags, bars, data);
  // (a) MALFORMÉ : null / chaîne / objet sans `kind` / mauvais `kind` livrés AVANT le done réel de
  //     CHAQUE worker. MUTANT : un garde `!m || m.kind !== 'done'` absent déréférencerait
  //     m.batchId sur un non-objet ⇒ throw non-catché dans le callback onmessage (jamais entouré
  //     d'un try/catch par runOnce) — le lot ne se réglerait JAMAIS (settle() jamais appelé =
  //     hang). Ici : le garde existant absorbe tout en silence, le lot se règle normalement.
  {
    const hive = mkHive(0xfa1, { garbageBeforeDone: true });
    const fleet = spawnFleetBrowser(2, { batchTimeoutMs: 5_000, WorkerCtor: hive.Ctor });
    try {
      const results = await fleet.runBatch(fleetTasks, [0, 1], data);
      assert.equal(results.length, tasks.length, 'malformé : le lot se règle quand même');
      assertByteExact(results, dag, tasks, owner, want, 'malformé-avant-done');
    } finally {
      await fleet.dispose();
    }
  }
  // (b) ÉPOQUE FUTURE forgée (batchId+1 — le staleOnBatch existant ne forge que batchId-1, le
  //     PASSÉ). MUTANT : si le garde d'époque était `m.batchId < batchId` au lieu de `!==`, un
  //     done « du futur » passerait ⇒ pending décrémenté pour une tâche jamais dispatchée dans CE
  //     lot (comptage faux : settle prématuré avec un résultat manquant, ou jamais). Ici : avalé
  //     comme le passé — le garde est bien une égalité stricte, symétrique.
  {
    const hive = mkHive(0xfa2, { futureEpochOnBatch: 1 }); // le 1er lot de cette flotte est l'époque 1
    const fleet = spawnFleetBrowser(2, { batchTimeoutMs: 5_000, WorkerCtor: hive.Ctor });
    try {
      const results = await fleet.runBatch(fleetTasks, [0, 1], data);
      assert.equal(results.length, tasks.length, 'époque future : absorbée');
      assertByteExact(results, dag, tasks, owner, want, 'époque-future');
    } finally {
      await fleet.dispose();
    }
  }
  // (c) ORDRE INVERSÉ déterministe : taskId=0 (posté EN PREMIER par la boucle de dispatch de
  //     runOnce) répond EN DERNIER. MUTANT : un fleet qui indexerait les résultats par ordre
  //     d'ARRIVÉE (au lieu du Set validIds/doneIds + tri final `out.sort` par taskId) livrerait les
  //     colonnes sous le mauvais taskId dès que l'ordre de complétion diffère de l'ordre de
  //     dispatch. Ici : correct quel que soit l'ordre — jamais d'hypothèse d'ordre.
  {
    const hive = mkHive(0xfa3, { reverseFirstTask: true });
    const fleet = spawnFleetBrowser(2, { batchTimeoutMs: 5_000, WorkerCtor: hive.Ctor });
    try {
      const results = await fleet.runBatch(fleetTasks, [0, 1], data);
      assert.equal(results.length, tasks.length);
      assert.equal(results[0].taskId, 0, 'trié par taskId malgré la complétion inversée');
      assert.equal(results[1].taskId, 1);
      assertByteExact(results, dag, tasks, owner, want, 'ordre-inversé');
    } finally {
      await fleet.dispose();
    }
  }
});

test('S1c — plumbing hérité : lot concurrent rejeté, préconditions gardées, dispose SYNCHRONE en vol, post-dispose, double dispose', async () => {
  const bars = 48;
  const data = mkData(bars, 0xc0c1);
  const { tasks, fleetTasks } = prepareTasks(['plot ema(close, 5)', 'plot sma(close, 7)', 'plot rsi(close, 9)'], bars);
  // (1) un 2e lot pendant le 1er → REJET immédiat nommé ; le 1er finit ; un 3e passe
  {
    const hive = mkHive(0xbb1);
    const fleet = spawnFleetBrowser(2, { batchTimeoutMs: 5_000, WorkerCtor: hive.Ctor });
    try {
      const p1 = fleet.runBatch(fleetTasks, [0, 1, 0], data);
      await assert.rejects(fleet.runBatch(fleetTasks, [0, 1, 0], data), /déjà en vol/);
      assert.equal((await p1).length, tasks.length, 'le 1er lot finit intact');
      assert.equal((await fleet.runBatch(fleetTasks, [0, 1, 0], data)).length, tasks.length, 'la flotte reste utilisable après');
    } finally {
      await fleet.dispose();
    }
  }
  // (2) dispose PENDANT un lot → le lot REJETTE ; ⚠ le reject de dispose() est SYNCHRONE :
  //     attacher l'assert.rejects AVANT l'appel, sinon fenêtre d'unhandledRejection
  {
    const hive = mkHive(0xbb2);
    const fleet = spawnFleetBrowser(2, { batchTimeoutMs: 5_000, WorkerCtor: hive.Ctor });
    const p = fleet.runBatch(fleetTasks, [0, 1, 0], data);
    const expectReject = assert.rejects(p, /disposée pendant le lot/);
    await fleet.dispose();
    await expectReject;
    // (2b) runBatch APRÈS dispose : rejet immédiat nommé, jamais un hang ; double dispose idempotent
    await assert.rejects(fleet.runBatch(fleetTasks, [0, 0, 0], data), /flotte disposée/);
    await fleet.dispose();
  }
  // (3) préconditions : taskId dupliqué, assignment non finie — et la flotte reste saine
  {
    const hive = mkHive(0xbb3);
    const fleet = spawnFleetBrowser(1, { batchTimeoutMs: 5_000, WorkerCtor: hive.Ctor });
    try {
      const dup = [fleetTasks[0], { ...fleetTasks[1], taskId: fleetTasks[0].taskId }];
      await assert.rejects(fleet.runBatch(dup, [0, 0], data), /dupliqué/);
      await assert.rejects(fleet.runBatch(fleetTasks, [NaN, 0, 0], data), /non fini/);
      assert.equal((await fleet.runBatch(fleetTasks, [0, 0, 0], data)).length, tasks.length);
    } finally {
      await fleet.dispose();
    }
  }
});

test('S1c — killWorker : remplacement SYNCHRONE en idle ; un kill PENDANT un lot se résout par le TIMEOUT (pas d\'exit browser-side)', async () => {
  const bars = 48;
  const data = mkData(bars, 0x7177);
  const { tasks, fleetTasks } = prepareTasks(['plot ema(close, 5)', 'plot sma(close, 7)'], bars);
  // (a) kill en IDLE : self-healing, le lot suivant passe sans retry
  {
    const hive = mkHive(0x717);
    const fleet = spawnFleetBrowser(2, { batchTimeoutMs: 500, WorkerCtor: hive.Ctor });
    try {
      await fleet.killWorker(0);
      assert.equal(fleet.resilience().respawns, 1);
      assert.equal(hive.spawned.length, 3, '2 initiaux + 1 remplaçant');
      assert.ok(hive.spawned[0].terminated, 'le tué est terminé');
      assert.ok(!hive.spawned[2].terminated, 'le remplaçant est vivant');
      const r = await fleet.runBatch(fleetTasks, [0, 1], data);
      assert.equal(r.length, tasks.length);
      assert.equal(fleet.resilience().retriedBatches, 0, 'kill en idle : aucun retry');
    } finally {
      await fleet.dispose();
    }
  }
  // (b) kill PENDANT un lot : aucun événement exit à écouter — le lot expire (timeout), le
  //     reset global re-spawne, et un lot sain passe ensuite
  {
    const hive = mkHive(0x718);
    const fleet = spawnFleetBrowser(2, { batchTimeoutMs: 500, WorkerCtor: hive.Ctor });
    try {
      const p = fleet.runBatch(fleetTasks, [0, 1], data);
      const expectReject = assert.rejects(p, /lot expiré/);
      await fleet.killWorker(0); // SYNC — part avant toute livraison mock (elles sont asynchrones)
      await expectReject;
      assert.equal(fleet.resilience().respawns, 3, '1 (kill) + 2 (reset global au timeout)');
      assert.equal((await fleet.runBatch(fleetTasks, [0, 1], data)).length, tasks.length, 'flotte saine après');
    } finally {
      await fleet.dispose();
    }
  }
  // (c) killWorker APRÈS dispose : rejet nommé + AUCUN worker re-spawné (fuite corrigée — revue passe-1 LOW)
  {
    const hive = mkHive(0x719);
    const fleet = spawnFleetBrowser(2, { batchTimeoutMs: 500, WorkerCtor: hive.Ctor });
    await fleet.dispose();
    const before = hive.spawned.length;
    await assert.rejects(fleet.killWorker(0), /flotte disposée/);
    assert.equal(hive.spawned.length, before, 'aucun worker créé après dispose (pas de fuite)');
  }
});

test('S1c — contrats de spawn : batchTimeoutMs invalide jette ; new Worker qui JETTE — au spawn ça remonte, au respawn la flotte est MORTE nommée ; Worker global absent', async () => {
  const hive = mkHive(0xe0e);
  for (const bad of [0, -5, NaN, Infinity]) {
    assert.throws(() => spawnFleetBrowser(2, { batchTimeoutMs: bad, WorkerCtor: hive.Ctor }), /batchTimeoutMs/, String(bad));
  }
  // deltas de construction : { type: 'module' } TOUJOURS passé ; URL par défaut = l'entrée S1b ;
  // workerUrl injecté (seam) respecté tel quel
  {
    const f1 = spawnFleetBrowser(1, { batchTimeoutMs: 10, WorkerCtor: hive.Ctor });
    assert.equal(hive.spawned[0].moduleType, 'module', 'module worker requis');
    assert.ok(hive.spawned[0].url instanceof URL && hive.spawned[0].url.href.endsWith('/src/flux/display/mw-worker-browser.ts'),
      `URL par défaut = l'entrée S1b (${String(hive.spawned[0].url)})`);
    await f1.dispose();
    const f2 = spawnFleetBrowser(1, { batchTimeoutMs: 10, WorkerCtor: hive.Ctor, workerUrl: 'blob:seam-test' });
    assert.equal(hive.spawned[1].url, 'blob:seam-test', 'workerUrl injecté respecté');
    assert.equal(hive.spawned[1].moduleType, 'module');
    await f2.dispose();
  }
  // new Worker jette au SPAWN initial : l'exception remonte à l'appelant (le service retombe mergé-mono)
  class ThrowAlways { constructor() { throw new Error('CSP a dit non'); } }
  assert.throws(() => spawnFleetBrowser(1, { batchTimeoutMs: 10, WorkerCtor: ThrowAlways }), /CSP a dit non/);
  // new Worker jette au RESPAWN (timeout) : contenu — la flotte est POISON, tout runBatch suivant
  // rejette immédiatement nommé (jamais un hang, jamais une exception de timer non-gérée)
  {
    const bars = 32;
    const data = mkData(bars, 0xe11);
    const { fleetTasks } = prepareTasks(['plot ema(close, 5)'], bars);
    const inner = mkHive(0xe12, { hangOnce: new Set([0]) });
    let ctorCalls = 0;
    class ThrowOnRespawn extends inner.Ctor {
      constructor(url, o) {
        ctorCalls++;
        if (ctorCalls > 1) throw new Error('respawn interdit');
        super(url, o);
      }
    }
    const fleet = spawnFleetBrowser(1, { batchTimeoutMs: 100, WorkerCtor: ThrowOnRespawn });
    await assert.rejects(fleet.runBatch(fleetTasks, [0], data), /lot expiré après 100 ms/);
    await assert.rejects(fleet.runBatch(fleetTasks, [0], data), /flotte morte \(respawn échoué : respawn interdit\)/);
    await fleet.dispose(); // dispose d'une flotte morte : idempotent, ne jette pas
  }
  // pas de WorkerCtor injecté ET pas de Worker global (node) : rejet nommé au spawn
  const savedWorker = globalThis.Worker;
  delete globalThis.Worker;
  try {
    assert.throws(() => spawnFleetBrowser(1, { batchTimeoutMs: 10 }), /aucun constructeur Worker/);
  } finally {
    if (savedWorker !== undefined) globalThis.Worker = savedWorker;
  }
});

test('S1b — l\'entrée browser (self mocké) : handler posé à l\'évaluation, run → done byte-exact vs runTask, transfert = les buffers de colonnes', async () => {
  const bars = 48;
  const data = mkData(bars, 0x51b1);
  const dag = dagOf('plot ema(close, 9)');
  const c = compileDagWasm(dag, { capacity: bars });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const { sab, bars: nb, assetKeys } = hostColumnsToSab(data);
  const progress = new SharedArrayBuffer(8);
  // revue F1-B : `module` est REQUIS par RunMsg (mw-core.ts) — null = chemin octets, fidèle au
  // type ; T7-SAB : `assetKeys` (l'annuaire du layout) est REQUIS de même — [] sans actifs.
  const mkRun = (taskId) => ({ kind: 'run', batchId: 1, taskId, bytes: c.mod.bytes, meta: c.mod.meta, knobs: null, sab, bars: nb, assetKeys, progress, delayMs: 0, module: null });
  const posted = [];
  let notify = null;
  const waitDone = () => new Promise((r) => { notify = r; });
  // le shim reproduit le pattern prouvé de flux-compiler-worker ; le transport RÉEL = S1f
  globalThis.self = {
    onmessage: null,
    postMessage: (msg, transfer) => {
      posted.push({ msg, transfer });
      if (notify) { const n = notify; notify = null; n(); }
    },
  };
  try {
    await import('./mw-worker-browser.ts');
    assert.equal(typeof globalThis.self.onmessage, 'function', 'handler posé SYNCHRONEMENT à l\'évaluation du module');
    const p1 = waitDone();
    globalThis.self.onmessage({ data: mkRun(7) }); // bufferisé ou direct selon la résolution du cœur — même réponse
    await p1;
    const p2 = waitDone();
    globalThis.self.onmessage({ data: mkRun(8) }); // dispatch DIRECT (le cœur est chargé)
    await p2;
    globalThis.self.onmessage({ data: { kind: 'nope' } }); // message non-'run' : ignoré sans réponse
    assert.equal(posted.length, 2);
    const witness = runTask(mkRun(99)).msg; // pureté : mêmes colonnes quel que soit le taskId
    for (let k = 0; k < posted.length; k++) {
      const { msg: m, transfer } = posted[k];
      assert.equal(m.kind, 'done');
      assert.equal(m.batchId, 1);
      assert.equal(m.error, undefined, m.error);
      assert.equal(m.taskId, k === 0 ? 7 : 8);
      assert.equal(m.columns.length, witness.columns.length);
      for (let s = 0; s < m.columns.length; s++) {
        assert.equal(m.columns[s].length, witness.columns[s].length, `sink ${s} arité`);
        for (let ci = 0; ci < m.columns[s].length; ci++) {
          const ga = new BigUint64Array(m.columns[s][ci]);
          const wa = new BigUint64Array(witness.columns[s][ci]);
          assert.equal(ga.length, wa.length);
          for (let i = 0; i < ga.length; i++) assert.equal(ga[i], wa[i], `msg ${k} sink ${s} col ${ci} barre ${i}`);
        }
      }
      const flat = m.columns.flat();
      assert.equal(transfer.length, flat.length, 'liste de transfert = tous les buffers de colonnes');
      for (let i = 0; i < flat.length; i++) assert.equal(transfer[i], flat[i], `transfert[${i}] est LE buffer (zero-copy)`);
    }
    // P2.12 à travers le SHIM (revue scellage S3-A : seul module:null était exercé ici —
    // un shim qui STRIPPE module régresserait en silence, la recompile octets restant
    // byte-identique ; seule l'instrumentation de recompile mord). MUTANT M-S3c (shim
    // passe {...msg, module: null} à runTask) : TUÉ ici, RESTAURÉ.
    const RealModule = WebAssembly.Module;
    const RealCompile = WebAssembly.compile;
    let compiles = 0;
    WebAssembly.Module = class extends RealModule { constructor(b) { compiles++; super(b); } };
    WebAssembly.compile = (b) => { compiles++; return RealCompile.call(WebAssembly, b); };
    try {
      const p3 = waitDone();
      globalThis.self.onmessage({ data: { ...mkRun(9), module: c.mod.wasmModule } });
      await p3;
      assert.equal(posted.length, 3);
      const m3 = posted[2].msg;
      assert.equal(m3.kind, 'done');
      assert.equal(m3.error, undefined, m3.error);
      assert.equal(compiles, 0, 'shim browser : le Module transporté traverse INTACT — zéro recompile (sync et async)');
      assert.equal(m3.columns.length, witness.columns.length, 'module-leg : même nombre de sinks que le témoin');
      for (let s = 0; s < m3.columns.length; s++) {
        for (let ci = 0; ci < m3.columns[s].length; ci++) {
          const ga = new BigUint64Array(m3.columns[s][ci]);
          const wa = new BigUint64Array(witness.columns[s][ci]);
          for (let i = 0; i < ga.length; i++) assert.equal(ga[i], wa[i], `module-leg sink ${s} col ${ci} barre ${i}`);
        }
      }
    } finally {
      WebAssembly.Module = RealModule;
      WebAssembly.compile = RealCompile;
    }
  } finally {
    delete globalThis.self;
  }
});

// P2.12 côté FLOTTE (revue F1-B, observation) : la preuve zéro-recompile du service ne
// couvrait que le chemin single — ici le cœur worker lui-même : runTask AVEC le Module
// transporté ne compile RIEN (couture sur les deux API), SANS module il compile depuis les
// octets, et les colonnes des deux chemins sont BYTE-IDENTIQUES (le fallback reste sain).
test('P2.12 — runTask flotte : Module transporté réutilisé (zéro compile worker), octets-fallback byte-identique', () => {
  const bars = 48;
  const data = mkData(bars, 0x212f);
  const dag = dagOf('plot ema(close, 9)');
  const c = compileDagWasm(dag, { capacity: bars });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const { sab, bars: nb, assetKeys } = hostColumnsToSab(data);
  const base = { kind: 'run', batchId: 1, taskId: 0, bytes: c.mod.bytes, meta: c.mod.meta, knobs: null, sab, bars: nb, assetKeys, progress: new SharedArrayBuffer(8), delayMs: 0 };
  const RealModule = WebAssembly.Module;
  const RealCompile = WebAssembly.compile;
  let compiles = 0;
  WebAssembly.Module = class extends RealModule { constructor(b) { compiles++; super(b); } };
  WebAssembly.compile = (b) => { compiles++; return RealCompile.call(WebAssembly, b); };
  try {
    const withMod = runTask({ ...base, module: c.mod.wasmModule }).msg;
    assert.equal(withMod.error, undefined, withMod.error);
    assert.equal(compiles, 0, 'module transporté : le worker ne compile RIEN (ni sync ni async)');
    const noMod = runTask({ ...base, module: null }).msg;
    assert.equal(noMod.error, undefined, noMod.error);
    assert.ok(compiles >= 1, 'sans module : le fallback octets compile (le contraste prouve la couture)');
    assert.equal(withMod.columns.length, noMod.columns.length);
    for (let s = 0; s < withMod.columns.length; s++) {
      assert.equal(withMod.columns[s].length, noMod.columns[s].length, `sink ${s} arité`);
      for (let ci = 0; ci < withMod.columns[s].length; ci++) {
        const ga = new BigUint64Array(withMod.columns[s][ci]);
        const wa = new BigUint64Array(noMod.columns[s][ci]);
        assert.equal(ga.length, wa.length);
        for (let i = 0; i < ga.length; i++) assert.equal(ga[i], wa[i], `sink ${s} col ${ci} barre ${i}`);
      }
    }
  } finally {
    WebAssembly.Module = RealModule;
    WebAssembly.compile = RealCompile;
  }
});

// T7-SAB : le PROTOCOLE des colonnes d'actifs — builder (layout + annuaire trié + drop du
// difforme) et runTask (rebuild en vues SAB, surplus ignoré, clé absente = na CANON) sont
// prouvés bit-exacts contre le run DIRECT du même module sur les mêmes données (le transport
// est TRANSPARENT — la sémantique moteur est scellée ailleurs, asset.test/wasm.test).
test('T7-SAB — hostColumnsToSab + runTask : annuaire trié, blocs bit-exacts (payload NaN forgé), SAB ≡ direct, surplus ignoré, clé absente = na, difforme droppé', () => {
  const bars = 64;
  const data = mkData(bars, 0x7ab1);
  const mkAsset = (seed) => { const a = mkData(bars, seed); return { time: a.time, open: a.open, high: a.high, low: a.low, close: a.close, volume: a.volume }; };
  // insertion NON triée (zzz d'abord) + payload NaN FORGÉ (la copie doit être BIT-copy, pas Number)
  const zzz = mkAsset(0x2), aaa = mkAsset(0x1);
  new BigUint64Array(zzz.close.buffer)[5] = 0x7ff8deadbeef0001n;
  // entrée DIFFORME (longueurs ≠ n) : droppée du SAB — ceinture de totalité (inatteignable
  // depuis enrichAssets, le seul écrivain du chemin service)
  const mal = { time: new Float64Array(3), open: new Float64Array(3), high: new Float64Array(3), low: new Float64Array(3), close: new Float64Array(3), volume: new Float64Array(3) };
  data.assets = { zzz, mal, aaa };
  const { sab, bars: nb, assetKeys } = hostColumnsToSab(data);
  assert.equal(nb, bars);
  assert.deepEqual(assetKeys, ['aaa', 'zzz'], 'annuaire TRIÉ ; l\'entrée difforme est DROPPÉE');
  assert.equal(sab.byteLength, (6 + 12) * bars * 8, 'layout : 6 primaires + 6 colonnes par clé embarquée');
  const sabCol = (i) => new BigUint64Array(sab, i * bars * 8, bars);
  const FIELDS = ['time', 'open', 'high', 'low', 'close', 'volume'];
  for (let f = 0; f < 6; f++) {
    const wa = u64(aaa[FIELDS[f]]), ga = sabCol(6 + f);
    const wz = u64(zzz[FIELDS[f]]), gz = sabCol(12 + f);
    for (let i = 0; i < bars; i++) {
      assert.equal(ga[i], wa[i], `bloc aaa.${FIELDS[f]} barre ${i} (bit-exact)`);
      assert.equal(gz[i], wz[i], `bloc zzz.${FIELDS[f]} barre ${i} (payload NaN forgé compris)`);
    }
  }
  // runTask : module lisant aaa — SAB ≡ run DIRECT (mêmes data) ; zzz au SAB = surplus IGNORÉ
  const runVia = (src2, withAssets) => {
    const c = compileDagWasm(dagOf(src2), { capacity: bars });
    assert.ok(c.ok, c.ok ? '' : c.error);
    const got = runTask({ kind: 'run', batchId: 1, taskId: 0, bytes: c.mod.bytes, meta: c.mod.meta, module: null, knobs: null, sab, bars: nb, assetKeys, progress: new SharedArrayBuffer(8), delayMs: 0 }).msg;
    assert.equal(got.error, undefined, got.error);
    c.mod.reset();
    const direct = { time: data.time, open: data.open, high: data.high, low: data.low, close: data.close, volume: data.volume, ...(withAssets ? { assets: withAssets } : {}) };
    const st = c.mod.run(direct);
    assert.ok(st.ok !== false, st.ok === false ? st.error : '');
    const want = c.mod.sinkColumns();
    assert.equal(got.columns.length, want.length, 'nombre de sinks');
    for (let s = 0; s < want.length; s++) {
      assert.equal(got.columns[s].length, want[s].columns.length, `sink ${s} arité`);
      for (let ci = 0; ci < want[s].columns.length; ci++) {
        const gu = new BigUint64Array(got.columns[s][ci]), wu = u64(want[s].columns[ci]);
        assert.equal(gu.length, wu.length);
        for (let i = 0; i < gu.length; i++) assert.equal(gu[i], wu[i], `sink ${s} col ${ci} barre ${i}`);
      }
    }
    return got;
  };
  const gotA = runVia('plot series("aaa").close / close', { aaa, zzz });
  assert.ok(gotA.columns[0].some((buf) => [...new Float64Array(buf)].some((v) => Number.isFinite(v))), 'la voie aaa porte des valeurs FINIES (pas un na≡na vide de sens)');
  // clé ABSENTE du SAB (module 'bbb') : na CANON des DEUX côtés (le miroir « pas de donnée »)
  const gotB = runVia('plot series("bbb").close', { aaa, zzz });
  assert.ok(gotB.columns[0].every((buf) => [...new Float64Array(buf)].every((v) => Number.isNaN(v))), 'clé absente : na partout (miroir batch)');
});

// fold r2-C1 : la clé PARTAGÉE de bout en bout — 2 membres référencent LA MÊME clé (champs
// différents) + 1 membre sans actifs. L'union ne double pas l'annuaire ; la recomposition par
// ownerOf est byte-exacte vs le run MERGÉ sur le MÊME data.assets (le bloc partagé sert les
// 2 tâches). Exerce la géométrie des tranches aux positions 0/1/2 (patron probe r2).
test('T7-SAB — clé PARTAGÉE (fold r2-C1) : union==merged==[eth] (1 entrée), flotte (SAB+recompose ownerOf) ≡ run MERGÉ byte-exact, NaN forgé dans le bloc partagé', () => {
  const bars = 80;
  const SOURCES = ['plot series("eth").close / close', 'plot series("eth").high / close', 'plot ema(close, 9)'];
  const dags = SOURCES.map(dagOf);
  const m = mergeDags(dags);
  assert.ok(m.ok, m.ok ? '' : m.error);
  const r = optimizeDag(m.dag);
  const dag = r.stats.failed === undefined && r.changed ? r.dag : m.dag;
  const tasks = partitionTasks(dag);
  const owner = new Map();
  for (let t = 0; t < tasks.length; t++) for (const s of tasks[t].sinkIdxs) owner.set(s, t);
  const fleetTasks = tasks.map((t, i) => { const c = compileDagWasm(t.dag, { capacity: bars }); assert.ok(c.ok, c.ok ? '' : c.error); return { taskId: i, bytes: c.mod.bytes, meta: c.mod.meta }; });
  const ref = compileMergedDagWasm(dags, { capacity: bars });
  assert.ok(ref.ok, ref.ok ? '' : ref.error);
  const mergedKeys = [...(ref.mod.meta.assetKeys ?? [])].sort();
  const au = new Set();
  for (const t of fleetTasks) for (const k of (t.meta.assetKeys ?? [])) au.add(k);
  assert.deepEqual([...au].sort(), mergedKeys, 'union(tâches) == merged (clé partagée)');
  assert.deepEqual(mergedKeys, ['eth'], 'la clé PARTAGÉE ne double pas l\'annuaire');
  const data = mkData(bars, 0xbeef);
  const assets = Object.create(null);
  assets.eth = (() => { const a = mkData(bars, 0xe7); return { time: a.time, open: a.open, high: a.high, low: a.low, close: a.close, volume: a.volume }; })();
  new BigUint64Array(assets.eth.high.buffer)[11] = 0x7ff8dead0000cafen; // bit-copy stricte à travers le bloc PARTAGÉ
  data.assets = assets;
  const { sab, bars: nb, assetKeys } = hostColumnsToSab(data);
  assert.deepEqual(assetKeys, ['eth']);
  const byTask = fleetTasks.map((t) => {
    const got = runTask({ kind: 'run', batchId: 1, taskId: t.taskId, bytes: t.bytes, meta: t.meta, module: null, knobs: null, sab, bars: nb, assetKeys, progress: new SharedArrayBuffer(8), delayMs: 0 }).msg;
    assert.equal(got.error, undefined, got.error);
    return got;
  });
  ref.mod.reset();
  const st = ref.mod.run(data);
  assert.ok(st.ok !== false, st.ok === false ? st.error : '');
  const want = ref.mod.sinkColumns();
  let finite = false;
  for (let s = 0; s < dag.sinks.length; s++) {
    const t = owner.get(s);
    const local = tasks[t].sinkIdxs.indexOf(s);
    const got = byTask[t].columns[local];
    assert.equal(got.length, want[s].columns.length, `sink ${s} arité`);
    for (let c = 0; c < got.length; c++) {
      const ga = new BigUint64Array(got[c]), wa = u64(want[s].columns[c]);
      for (let i = 0; i < ga.length; i++) assert.equal(ga[i], wa[i], `sink ${s} col ${c} barre ${i}`);
      for (const v of new Float64Array(got[c])) if (Number.isFinite(v)) finite = true;
    }
  }
  assert.ok(finite, 'valeurs FINIES (pas un na≡na)');
});

// fold r2-C2 : la clé '__proto__' À TRAVERS le SAB (le miroir R65 côté worker) — own-key du
// record null-proto, annuaire+bloc, module series("__proto__") ≡ run direct, et ZÉRO
// pollution d'Object.prototype de bout en bout (patron probe r2).
test('T7-SAB — clé \'__proto__\' à travers le SAB (fold r2-C2) : own-key annuaire+bloc, ≡ direct byte, zéro pollution prototype', () => {
  const bars = 48;
  const data = mkData(bars, 0x9137);
  const mkAsset = (seed) => { const a = mkData(bars, seed); return { time: a.time, open: a.open, high: a.high, low: a.low, close: a.close, volume: a.volume }; };
  const assets = Object.create(null);
  assets['__proto__'] = mkAsset(0x33);
  assets.zeta = mkAsset(0x44);
  data.assets = assets;
  const { sab, bars: nb, assetKeys } = hostColumnsToSab(data);
  assert.deepEqual(assetKeys, ['__proto__', 'zeta'], 'annuaire trié, __proto__ = own-key embarquée');
  const c = compileDagWasm(dagOf('plot series("__proto__").close / close'), { capacity: bars });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const got = runTask({ kind: 'run', batchId: 1, taskId: 0, bytes: c.mod.bytes, meta: c.mod.meta, module: null, knobs: null, sab, bars: nb, assetKeys, progress: new SharedArrayBuffer(8), delayMs: 0 }).msg;
  assert.equal(got.error, undefined, got.error);
  c.mod.reset();
  const st = c.mod.run(data);
  assert.ok(st.ok !== false, st.ok === false ? st.error : '');
  const want = c.mod.sinkColumns();
  for (let ci = 0; ci < want[0].columns.length; ci++) {
    const ga = new BigUint64Array(got.columns[0][ci]), wa = u64(want[0].columns[ci]);
    for (let i = 0; i < ga.length; i++) assert.equal(ga[i], wa[i], `col ${ci} barre ${i}`);
  }
  assert.ok(got.columns[0].some((b) => [...new Float64Array(b)].some((v) => Number.isFinite(v))), 'valeurs finies (la clé sert vraiment)');
  assert.equal(Object.prototype.time, undefined, 'zéro pollution Object.prototype');
});
