// src/flux/lang/workers.test.mjs — MW-2 : LE MÊME harnais 1≡N sur worker_threads RÉELS
// (§10.4 — un échec ICI mais pas in-process isole le SUBSTRAT : transfert/SAB/Atomics).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { optimizeDag, mergeDags } from './opt.ts';
import { compileDagWasm, compileMergedDagWasm } from './wasm.ts';
import { partitionTasks, planSchedule } from './scheduler.ts';
import { spawnFleet } from './workers.ts';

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

/** Barrière DÉTERMINISTE de mise-en-vol (remplace les `setTimeout(5|8 ms)` racy des tests
 * kill/dispose). Attend, via le compteur Atomics VIVANT `progress().claimed` — incrémenté
 * par le worker DÈS l'entrée dans la tâche (mw-core.ts:70, AVANT le busy-wait borné à 50 ms
 * l.75) — que le lot soit RÉELLEMENT en vol, puis PROUVE qu'il n'est pas déjà terminé
 * (`done < total`). Le kill/dispose atterrit alors dans la fenêtre de 50 ms, SANS hypothèse
 * d'horloge : une pause GC/CI ne fait que retarder le poll (il relit l'état vrai), jamais
 * rater la fenêtre comme un délai fixe. La deadline est un GARDE anti-hang (échec EXPLICITE
 * si le lot ne part jamais = bug réel), pas le mécanisme de timing. */
async function awaitInFlight(fleet, minClaimed, total) {
  const deadline = performance.now() + 4000;
  while (fleet.progress().claimed < minClaimed) {
    if (performance.now() > deadline) throw new Error(`barrière : lot jamais en vol (claimed=${fleet.progress().claimed}/${minClaimed})`);
    await new Promise((r) => setImmediate(r));
  }
  // sentinelle auto-validante : le lot est EN VOL, pas terminé — sinon le kill/dispose ne
  // testerait RIEN (un lot fini résout, il ne rejette pas). Convertit un flake silencieux
  // (barrière ratée) en échec diagnostique.
  assert.ok(fleet.progress().done < total, `le lot doit être EN VOL au kill/dispose (done=${fleet.progress().done}/${total})`);
}

/** partition + compile par tâche sur le MAIN → FleetTask[] + la correspondance sinks. */
function prepareTasks(sources, bars, knobPlan) {
  const dags = sources.map(dagOf);
  const m = mergeDags(dags);
  assert.ok(m.ok, m.ok ? '' : m.error);
  const r = optimizeDag(m.dag);
  const dag = r.stats.failed === undefined && r.changed ? r.dag : m.dag;
  const toOpt = (id) => (r.stats.failed === undefined && r.changed ? r.remap.get(id) : id);
  const tasks = partitionTasks(dag);
  const owner = new Map();
  for (let t = 0; t < tasks.length; t++) for (const s of tasks[t].sinkIdxs) owner.set(s, t);
  assert.equal(owner.size, dag.sinks.length);
  let touched = 0;
  const fleetTasks = tasks.map((t, i) => {
    // chemin PRODUIT (mode const, comme le service) : les overrides s'intègrent à la
    // COMPILE de la tâche — un module const n'a AUCUNE cellule, setParams y est no-op
    const inputs = new Map();
    if (knobPlan) {
      for (const [scriptIdx, o0Id, v] of knobPlan) {
        const idMerged = toOpt(m.scripts[scriptIdx].remap.get(o0Id));
        if (t.remap.has(idMerged)) { inputs.set(t.remap.get(idMerged), v); touched++; }
      }
    }
    const c = compileDagWasm(t.dag, { capacity: bars, ...(inputs.size ? { inputs } : {}) });
    assert.ok(c.ok, c.ok ? '' : c.error);
    return { taskId: i, bytes: c.mod.bytes, meta: c.mod.meta };
  });
  return { dags, dag, tasks, owner, fleetTasks, mergedScripts: m.scripts, knobTouched: touched };
}

function refColumns(dags, bars, data, inputsPerScript) {
  const ref = compileMergedDagWasm(dags, { capacity: bars, ...(inputsPerScript ? { inputsPerScript } : {}) });
  assert.ok(ref.ok, ref.ok ? '' : ref.error);
  ref.mod.reset();
  const st = ref.mod.run(data);
  assert.ok(st.ok !== false);
  return ref.mod.sinkColumns();
}

// T7-SAB : les colonnes d'ACTIFS traversent le SAB sur worker_threads RÉELS — un échec ICI
// mais pas dans le harnais mocké isole le SUBSTRAT (vues SAB cross-realm, clone du RunMsg).
// Loi : flotte ≡ mergé-mono byte-exact, actifs compris ; clé absente (btc) = na-miroir.
test('T7-SAB — threads RÉELS : flotte ≡ mergé-mono avec colonnes d\'actifs (payload NaN forgé bit-copié ; clé absente na-miroir)', async () => {
  const sources = ['plot series("eth").close / close', 'plot ema(close, 9)', 'plot series("btc").close / close']; // ratios : la loi A14 (actifs distincts ⇒ ratio)
  const bars = 96;
  const data = mkData(bars, 0x54b1);
  const mkAsset = (seed) => { const a = mkData(bars, seed); return { time: a.time, open: a.open, high: a.high, low: a.low, close: a.close, volume: a.volume }; };
  const eth = mkAsset(0xe7);
  new BigUint64Array(eth.close.buffer)[7] = 0x7ff8deadbeef0001n; // payload NaN forgé : la copie SAB doit être BIT-copy
  data.assets = { eth }; // btc ABSENT : na des deux côtés (le miroir « pas de donnée »)
  const { dags, dag, tasks, owner, fleetTasks } = prepareTasks(sources, bars, null);
  const want = refColumns(dags, bars, data);
  const plan = planSchedule(tasks.map((t) => t.cost), 2);
  const fleet = await spawnFleet(2);
  try {
    const results = await fleet.runBatch(fleetTasks, plan.assignment, data);
    assert.equal(results.length, tasks.length);
    const byId = new Map(results.map((r) => [r.taskId, r]));
    let finiteSeen = false;
    for (let s = 0; s < dag.sinks.length; s++) {
      const t = owner.get(s);
      const local = tasks[t].sinkIdxs.indexOf(s);
      const got = byId.get(t).columns[local];
      assert.equal(got.length, want[s].columns.length, `sink ${s} arité`);
      for (let c = 0; c < got.length; c++) {
        const ga = u64(got[c]), wa = u64(want[s].columns[c]);
        for (let i = 0; i < ga.length; i++) assert.equal(ga[i], wa[i], `sink ${s} col ${c} barre ${i}`);
        for (let i = 0; i < got[c].length; i++) if (Number.isFinite(got[c][i])) finiteSeen = true;
      }
    }
    assert.ok(finiteSeen, 'des valeurs FINIES traversent (pas un na≡na vide de sens)');
  } finally {
    await fleet.dispose();
  }
});

test('MW-2 — LE HARNAIS sur threads RÉELS : mergé-mono ≡ flotte, byte-exact, N ∈ {1,2,4} × jitter seedé', async () => {
  const SETS = [
    ['plot ema(close, 9)', 'plot sma(volume, 14)', 'plot rsi(close, 7)'],
    ['plot ema(close, 21) + wma(close, 5)', 'plot ema(close, 21) * 2', 'plot highest(high, 10) - lowest(low, 10)', 'plot macd(close).hist'],
  ];
  for (let si = 0; si < SETS.length; si++) {
    const sources = SETS[si];
    const bars = 96;
    for (const workers of [1, 2, 4]) {
      const seed = 0x2e11 + si * 31 + workers;
      const rnd = mulberry(seed);
      const data = mkData(bars, seed ^ 0xfa11);
      const { dags, dag, tasks, owner, fleetTasks } = prepareTasks(sources, bars, null);
      const want = refColumns(dags, bars, data);
      const plan = planSchedule(tasks.map((t) => t.cost), workers);
      const jittered = fleetTasks.map((t) => ({ ...t, delayMs: Math.floor(rnd() * 9) }));
      const fleet = await spawnFleet(workers);
      try {
        const results = await fleet.runBatch(jittered, plan.assignment, data);
        assert.equal(results.length, tasks.length, `[seed ${seed}]`);
        const prog = fleet.progress();
        assert.equal(prog.claimed, tasks.length, `[seed ${seed}] claimed`);
        assert.equal(prog.done, tasks.length, `[seed ${seed}] done`);
        const byId = new Map(results.map((r) => [r.taskId, r]));
        for (let s = 0; s < dag.sinks.length; s++) {
          const t = owner.get(s);
          const local = tasks[t].sinkIdxs.indexOf(s);
          const got = byId.get(t).columns[local];
          assert.equal(got.length, want[s].columns.length, `[seed ${seed}] sink ${s} arité`);
          for (let c = 0; c < got.length; c++) {
            const ga = u64(got[c]), wa = u64(want[s].columns[c]);
            for (let i = 0; i < ga.length; i++) {
              assert.equal(ga[i], wa[i], `[seed ${seed}] workers=${workers} sink ${s} col ${c} barre ${i}`);
            }
          }
        }
      } finally {
        await fleet.dispose();
      }
    }
  }
});

test('MW-2 — les knobs traversent la flotte (dupliqués leaf-cut : TOUTES les copies réglées)', async () => {
  const sources = ['i = input(9, 2..30)\nplot ema(close, i)\nplot sma(volume, i)', 'plot wma(close, 5)'];
  const bars = 64;
  const data = mkData(bars, 0x6b0b);
  const dags0 = sources.map(dagOf);
  const knobO0 = dags0[0].nodes.find((n) => n.o.op === 'input').id;
  const { dags, dag, tasks, owner, fleetTasks, knobTouched } = prepareTasks(sources, bars, [[0, knobO0, 25]]);
  const want = refColumns(dags, bars, data, [new Map([[knobO0, 25]]), undefined]);
  assert.ok(knobTouched >= 2, `le knob dupliqué doit régler ≥ 2 tâches (${knobTouched})`);
  const plan = planSchedule(tasks.map((t) => t.cost), 3);
  const fleet = await spawnFleet(3);
  try {
    const results = await fleet.runBatch(fleetTasks, plan.assignment, data);
    const byId = new Map(results.map((r) => [r.taskId, r]));
    for (let s = 0; s < dag.sinks.length; s++) {
      const t = owner.get(s);
      const local = tasks[t].sinkIdxs.indexOf(s);
      const got = byId.get(t).columns[local];
      for (let c = 0; c < got.length; c++) {
        const ga = u64(got[c]), wa = u64(want[s].columns[c]);
        for (let i = 0; i < ga.length; i++) assert.equal(ga[i], wa[i], `knob-flotte sink ${s} col ${c} barre ${i}`);
      }
    }
  } finally {
    await fleet.dispose();
  }
});

test('MW-2 — une tâche en ERREUR rejette avec son taskId, les autres finissent, la flotte reste utilisable', async () => {
  const bars = 32;
  const data = mkData(bars, 0xdead);
  const { tasks, fleetTasks } = prepareTasks(['plot ema(close, 5)', 'plot sma(close, 7)'], bars, null);
  const corrupted = fleetTasks.map((t, i) => (i === 0 ? { ...t, bytes: t.bytes.slice(0, 8) } : t));
  const fleet = await spawnFleet(2);
  try {
    await assert.rejects(
      fleet.runBatch(corrupted, [0, 1], data),
      (e) => /tâche 0/.test(e.message),
      'l\'erreur nomme la tâche',
    );
    // la flotte survit : un lot sain passe ensuite
    const results = await fleet.runBatch(fleetTasks, [0, 1], data);
    assert.equal(results.length, tasks.length);
  } finally {
    await fleet.dispose();
  }
});

test('MW-2 — le chemin PACK au worker : setParams(knobs du message) à chaque run, byte-exact vs témoin', async () => {
  const { compileDagWasmPack } = await import('./wasm.ts');
  const dag = dagOf('p = input(20, 2..40)\nplot sma(close, p)');
  const bars = 64;
  const data = mkData(bars, 0x9acc);
  const knobId = dag.nodes.find((n) => n.o.op === 'input').id;
  const c = compileDagWasmPack(dag, { capacity: bars });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const cell = c.knobs.find((k) => k.id === knobId);
  // témoin main-thread à p=7
  const w7 = compileDagWasmPack(dag, { capacity: bars });
  w7.mod.reset(); w7.mod.setParams(new Map([[knobId, 7]])); w7.mod.run(data);
  const want = w7.mod.sinkColumns()[0].columns[0];
  const fleet = await spawnFleet(1);
  try {
    const results = await fleet.runBatch(
      [{ taskId: 0, bytes: c.mod.bytes, meta: c.mod.meta, knobs: [[knobId, 7]] }],
      [0],
      data,
    );
    const got = results[0].columns[0][0];
    const ga = u64(got), wa = u64(want);
    for (let i = 0; i < ga.length; i++) assert.equal(ga[i], wa[i], `pack-flotte barre ${i}`);
  } finally {
    await fleet.dispose();
  }
});

test('MW-2 — findings pass-1 : lots concurrents rejetés, dispose en vol rejette, préconditions gardées', async () => {
  const bars = 48;
  const data = mkData(bars, 0xc0c0);
  const { tasks, fleetTasks } = prepareTasks(['plot ema(close, 5)', 'plot sma(close, 7)', 'plot rsi(close, 9)'], bars, null);
  const slow = fleetTasks.map((t) => ({ ...t, delayMs: 30 }));
  // (1) un 2e lot pendant le 1er → REJET immédiat nommé ; le 1er finit ; un 3e passe
  {
    const fleet = await spawnFleet(2);
    try {
      const p1 = fleet.runBatch(slow, [0, 1, 0], data);
      await assert.rejects(fleet.runBatch(fleetTasks, [0, 1, 0], data), /déjà en vol/);
      const r1 = await p1;
      assert.equal(r1.length, tasks.length, 'le 1er lot finit intact');
      const r3 = await fleet.runBatch(fleetTasks, [0, 1, 0], data);
      assert.equal(r3.length, tasks.length, 'la flotte reste utilisable après');
    } finally {
      await fleet.dispose();
    }
  }
  // (2) dispose PENDANT un lot → le lot REJETTE (jamais un hang)
  {
    // delayMs borné à 50 ms par le worker (mw-core.ts:75) : maintient le lot en vol le temps que
    // la barrière déterministe confirme la mise-en-vol PUIS que le dispose atterrisse (ex-course
    // setTimeout(5 ms) vs cap 50 ms — marge ~45 ms, rougissait sous charge CI).
    const verySlow = slow.map((t) => ({ ...t, delayMs: 400 })); // → 50 ms effectifs (cap worker)
    const fleet = await spawnFleet(2);
    const p = fleet.runBatch(verySlow, [0, 1, 0], data);
    // le handler s'attache AVANT le dispose : le reject est SYNCHRONE dans dispose()
    // — sinon fenêtre d'unhandledRejection que node --test compte en échec
    const expectReject = assert.rejects(p, /disposée pendant le lot|worker mort/);
    await awaitInFlight(fleet, 1, tasks.length); // déterministe : lot RÉELLEMENT en vol
    await fleet.dispose();
    await expectReject;
  }
  // (2b — finding pass-2 MED) runBatch APRÈS dispose : rejet immédiat nommé, jamais un hang
  {
    const fleet = await spawnFleet(1);
    await fleet.dispose();
    await assert.rejects(fleet.runBatch(fleetTasks, [0, 0, 0], data), /flotte disposée/);
    await fleet.dispose(); // double dispose : idempotent
  }
  // (2c — revue passe-2) killWorker APRÈS dispose : rejet nommé + AUCUN worker orphelin (le test
  //   ne HANG pas ⇒ pas de new Worker sur une flotte disposée — miroir du twin browser)
  {
    const fleet = await spawnFleet(2);
    await fleet.dispose();
    await assert.rejects(fleet.killWorker(0), /flotte disposée/);
  }
  // (3) préconditions : taskId dupliqué, assignment non finie
  {
    const fleet = await spawnFleet(1);
    try {
      const dup = [fleetTasks[0], { ...fleetTasks[1], taskId: fleetTasks[0].taskId }];
      await assert.rejects(fleet.runBatch(dup, [0, 0], data), /dupliqué/);
      await assert.rejects(fleet.runBatch(fleetTasks, [NaN, 0, 0], data), /non fini/);
      // et la flotte reste saine
      const ok = await fleet.runBatch(fleetTasks, [0, 0, 0], data);
      assert.equal(ok.length, tasks.length);
    } finally {
      await fleet.dispose();
    }
  }
});

// ── MW-3 : résilience + stress ──────────────────────────────────────────────

test('MW-3 — kill mid-batch : sans retry → reject nommé ; avec {retries:1} → REJOUE byte-exact (pureté)', async () => {
  const bars = 64;
  const data = mkData(bars, 0x3e77);
  const { dags, dag, tasks, owner, fleetTasks } = prepareTasks(['plot ema(close, 9)', 'plot sma(volume, 14)', 'plot rsi(close, 7)'], bars, null);
  const want = refColumns(dags, bars, data);
  // delayMs borné à 50 ms par le worker (mw-core.ts:75) : maintient le lot en vol le temps que la
  // barrière déterministe (awaitInFlight) confirme la mise-en-vol PUIS que le kill atterrisse
  // (ex-course setTimeout(8 ms) vs cap 50 ms — le lot finissait avant le kill sous charge :
  // (a) le reject attendu ne venait jamais ; (b) retriedBatches restait 0).
  const slow = fleetTasks.map((t) => ({ ...t, delayMs: 400 })); // → 50 ms effectifs (cap worker)
  // (a) sans retry : le kill rejette proprement
  {
    const fleet = await spawnFleet(2);
    try {
      const p = fleet.runBatch(slow, [0, 1, 0], data);
      const expectReject = assert.rejects(p, /worker mort/);
      await awaitInFlight(fleet, 1, tasks.length); // déterministe (ex-setTimeout 8 ms racy)
      await fleet.killWorker(0);
      await expectReject;
      assert.equal(fleet.resilience().respawns, 1);
    } finally {
      await fleet.dispose();
    }
  }
  // (b) avec retries : le lot rejoue sur la flotte re-spawnée, byte-exact vs témoin
  {
    const fleet = await spawnFleet(2);
    try {
      const p = fleet.runBatch(slow, [0, 1, 0], data, { retries: 2 });
      await awaitInFlight(fleet, 1, tasks.length); // déterministe (ex-setTimeout 8 ms racy)
      await fleet.killWorker(1);
      const results = await p;
      assert.equal(results.length, tasks.length);
      assert.ok(fleet.resilience().retriedBatches >= 1, 'le retry a compté');
      const byId = new Map(results.map((r) => [r.taskId, r]));
      for (let s = 0; s < dag.sinks.length; s++) {
        const t = owner.get(s);
        const local = tasks[t].sinkIdxs.indexOf(s);
        const got = byId.get(t).columns[local];
        for (let c = 0; c < got.length; c++) {
          const ga = u64(got[c]), wa = u64(want[s].columns[c]);
          for (let i = 0; i < ga.length; i++) assert.equal(ga[i], wa[i], `retry sink ${s} col ${c} barre ${i}`);
        }
      }
    } finally {
      await fleet.dispose();
    }
  }
  // (c) kill en IDLE : self-healing — le lot suivant passe sans retry
  {
    const fleet = await spawnFleet(2);
    try {
      await fleet.killWorker(0);
      const results = await fleet.runBatch(fleetTasks, [0, 1, 0], data);
      assert.equal(results.length, tasks.length);
      assert.equal(fleet.resilience().retriedBatches, 0);
    } finally {
      await fleet.dispose();
    }
  }
});

test('MW-3 — STRESS à échelle : sets GÉNÉRÉS seedés × N ∈ {2, 6}, byte-exact partout, compteurs cohérents', async () => {
  const FORMS = [
    (p) => `plot ema(close, ${p})`,
    (p) => `plot sma(volume, ${p})`,
    (p) => `plot rsi(close, ${p})`,
    (p) => `plot wma(close, ${p}) + highest(high, ${p})`,
    (p) => `plot stdev(close, ${p}) * 2`,
    (p) => `plot macd(close).hist + ${p}`,
    (p) => `plot bollinger(close, ${p}).upper - lowest(low, ${p})`,
    (p) => `plot cum(volume) / ${p * 100}`,
  ];
  const rnd = mulberry(0x57e5);
  const bars = 80;
  for (let it = 0; it < 8; it++) {
    const nScripts = 2 + Math.floor(rnd() * 4);
    const sources = Array.from({ length: nScripts }, () => FORMS[Math.floor(rnd() * FORMS.length)](3 + Math.floor(rnd() * 18)));
    const data = mkData(bars, 0x1000 + it);
    const { dags, dag, tasks, owner, fleetTasks } = prepareTasks(sources, bars, null);
    const want = refColumns(dags, bars, data);
    for (const workers of [2, 6]) {
      const plan = planSchedule(tasks.map((t) => t.cost), workers);
      const jittered = fleetTasks.map((t) => ({ ...t, delayMs: Math.floor(rnd() * 6) }));
      const fleet = await spawnFleet(workers);
      try {
        const results = await fleet.runBatch(jittered, plan.assignment, data);
        assert.equal(results.length, tasks.length, `[it ${it} N ${workers}]`);
        const prog = fleet.progress();
        assert.equal(prog.claimed, tasks.length);
        assert.equal(prog.done, tasks.length);
        const byId = new Map(results.map((r) => [r.taskId, r]));
        for (let s = 0; s < dag.sinks.length; s++) {
          const t = owner.get(s);
          const local = tasks[t].sinkIdxs.indexOf(s);
          const got = byId.get(t).columns[local];
          for (let c = 0; c < got.length; c++) {
            const ga = u64(got[c]), wa = u64(want[s].columns[c]);
            for (let i = 0; i < ga.length; i++) assert.equal(ga[i], wa[i], `[it ${it} N ${workers}] sink ${s} col ${c} barre ${i}`);
          }
        }
      } finally {
        await fleet.dispose();
      }
    }
  }
});

// SEAM WorkerCtor (fix E2 — audit T5, owner-approuvé). Les gardes de protocole de la flotte NODE
// (onDone : époque batchId, taskId inconnu/dupliqué, mis-route worker≠assigné) n'étaient prouvées
// que sur le JUMEAU browser (mock même-process) — côté node, branches MORTES faute de seam. Ici un
// WorkerCtor injecté (mock contrôlable) FORGE ces messages ; chaque garde DOIT les ignorer, sinon
// pending sur/sous-décompte ou les colonnes se mélangent. Tue les mutants de garde (ex. mis-route).
test('workers E2 — WorkerCtor seam : gardes de protocole (stale/inconnu/dup/mis-route) MORDENT sur la flotte node', async () => {
  const instances = [];
  class MockWorker {
    constructor(url) { this.url = url; this.L = { message: [], error: [], exit: [] }; this.posted = []; this.threadId = instances.length + 1; instances.push(this); }
    on(ev, fn) { this.L[ev].push(fn); }
    off(ev, fn) { this.L[ev] = this.L[ev].filter((f) => f !== fn); }
    postMessage(msg) { this.posted.push(msg); }
    terminate() { this.threadId = -1; return Promise.resolve(0); }
    emit(ev, arg) { for (const fn of [...this.L[ev]]) fn(arg); }
  }
  const data = mkData(64, 0xe2);
  const tasks = [{ taskId: 0, bytes: new Uint8Array(0), meta: {} }, { taskId: 1, bytes: new Uint8Array(0), meta: {} }];
  const fleet = await spawnFleet(2, { WorkerCtor: MockWorker });
  const p = fleet.runBatch(tasks, [0, 1], data); // runOnce attache les listeners + poste SYNCHRONEMENT dans l'exécuteur
  const [w0, w1] = instances;
  assert.equal(w0.posted[0].taskId, 0, 'task0 → worker0 (assignment)');
  assert.equal(w1.posted[0].taskId, 1, 'task1 → worker1');
  const bid = w0.posted[0].batchId;
  const buf = (v) => new Float64Array([v]).buffer;
  const done = (batchId, taskId, v) => ({ kind: 'done', batchId, taskId, columns: [[buf(v)]] });
  // FORGES — chacune doit être IGNORÉE par sa garde :
  w0.emit('message', done(bid + 99, 0, 666)); // (121) époque : done d'un AUTRE lot
  w0.emit('message', done(bid, 777, 666));     // (122) taskId inconnu
  w1.emit('message', done(bid, 0, 666));       // (126) mis-route : task0 assignée à w0, tirée par w1
  // LÉGITIMES (avec un DUP de task0 EN VOL, AVANT que task1 ne close — sinon le settle a déjà retiré
  // les listeners et le dup serait un no-op) :
  w0.emit('message', done(bid, 0, 10));
  w0.emit('message', done(bid, 0, 666));       // (122) dup de task0 en vol → ignoré (sinon settle prématuré, task1 perdue)
  w1.emit('message', done(bid, 1, 20));
  const res = await p;
  assert.equal(res.length, 2, 'les 2 tâches settle exactement une fois (aucun sur/sous-décompte de pending)');
  const val = Object.fromEntries(res.map((r) => [r.taskId, r.columns[0][0][0]]));
  assert.equal(val[0], 10, 'task0 = valeur LÉGITIME (stale/mis-route/dup ignorés, jamais 666)');
  assert.equal(val[1], 20, 'task1 = valeur légitime');
  await fleet.dispose();
});
