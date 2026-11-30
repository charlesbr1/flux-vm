// src/flux/lang/pool.test.mjs — MW-1 : la politique du pool (pure) + l'intégration réelle
// (affinité = l'ÉTAT du module vit dans son worker ; hit+reset ≡ frais ; live continu).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InstancePool } from './pool.ts';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { compileDagWasm } from './wasm.ts';
import * as wasmMod from './wasm.ts';

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, []);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'));
  return lowerToDag(prog, inf).dag;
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
  let px = 90;
  for (let i = 0; i < n; i++) {
    px = Math.max(1, px + (rnd() - 0.5) * 2);
    d.time[i] = 1e9 + i * 60; d.open[i] = px; d.close[i] = Math.max(1, px + (rnd() - 0.5));
    d.high[i] = Math.max(d.open[i], d.close[i]) + rnd(); d.low[i] = Math.max(0.4, Math.min(d.open[i], d.close[i]) - rnd());
    d.volume[i] = 600 + rnd() * 500;
  }
  return d;
}
const barAt = (d, i) => ({ time: d.time[i], open: d.open[i], high: d.high[i], low: d.low[i], close: d.close[i], volume: d.volume[i] });

test('MW-1 — affinité STICKY : le worker mémorisé survit à un plan changé ; drop la libère', () => {
  const p = new InstancePool({ workers: 4 });
  assert.equal(p.assignWorker('t1', 2), 2);
  assert.equal(p.assignWorker('t1', 0), 2, 'le plan a changé — l\'affinité tient (l\'état vit là-bas)');
  assert.equal(p.assignWorker('t2', 99), 3, 'plannedWorker clampé');
  assert.equal(p.assignWorker('t3', -5), 0);
  p.drop('t1');
  assert.equal(p.assignWorker('t1', 1), 1, 'après drop, la migration est possible');
});

test('MW-1 — assignWorker : normalisation précise de plannedWorker (non-fini/fractionnaire/hors-bornes) — au-delà des 3 cas triviaux déjà couverts par le test d\'affinité', () => {
  const workers = 5; // bornes valides [0, 4]
  // formule exacte (pool.ts assignWorker) : Math.min(workers-1, Math.max(0, Math.floor(
  // Number.isFinite(x) ? x : 0))) — un x NON-FINI (NaN/±Infinity) retombe sur 0 AVANT tout
  // floor/clamp (Infinity ne se fait donc PAS clamper vers workers-1 : il est remplacé par 0
  // en amont, avant même d'atteindre Math.min/Math.max). Chaque valeur ci-dessous a été
  // vérifiée contre le comportement réel (repro seedée hors-fichier) avant d'être verrouillée.
  const ROWS = [
    ['NaN', NaN, 0],
    ['Infinity (non-fini ⇒ repli 0, PAS un clamp vers workers-1)', Infinity, 0],
    ['-Infinity (non-fini ⇒ repli 0)', -Infinity, 0],
    ['1.9 (fractionnaire ⇒ floor)', 1.9, 1],
    ['-0.5 (fractionnaire négative ⇒ floor=-1 puis clamp bas)', -0.5, 0],
    ['5 (== workers, un cran hors-bornes haut)', 5, workers - 1],
    ['4 (== workers-1, borne haute exacte)', 4, workers - 1],
    ['1e9 (très hors-bornes haut)', 1e9, workers - 1],
    ['-1e9 (très hors-bornes bas)', -1e9, 0],
  ];
  const p = new InstancePool({ workers });
  for (const [label, planned, expected] of ROWS) {
    assert.equal(p.assignWorker(`fresh-${label}`, planned), expected, `plannedWorker=${label}`);
  }

  // sticky : une clé CONNUE ignore tout plannedWorker ultérieur, même non-fini/absurde — le
  // court-circuit (`if (known !== undefined) return known`) précède toute normalisation.
  const p2 = new InstancePool({ workers });
  assert.equal(p2.assignWorker('s', 3), 3);
  assert.equal(p2.assignWorker('s', Infinity), 3, 'sticky l\'emporte même sur un plannedWorker non-fini');
  assert.equal(p2.assignWorker('s', -1e9), 3, 'sticky l\'emporte même sur un plannedWorker très hors-bornes');

  // un put() REJETÉ (empreinte seule > budget) fixe QUAND MÊME l'affinité — anticipé par le
  // commentaire de drop() (« libérée même sans entrée logée » : un plan assigné jamais
  // instancié doit rester re-routable). Clé JAMAIS vue avant : pas d'entrée préexistante à
  // détruire (voir le finding séparé sur replaced+rejected, délibérément évité ici).
  const p3 = new InstancePool({ workers: 3, budgetPerWorker: 10 });
  const rj = p3.put('never-fits', 'H', 999, 1, 2);
  assert.equal(rj.rejected, true, 'empreinte 999 > budget 10 : rejet attendu');
  assert.equal(p3.assignWorker('never-fits', 0), 2, 'l\'affinité posée par le put rejeté SURVIT — plannedWorker=0 ignoré');
});

test('MW-1 — éviction : ordre TOTAL priorité ASC puis LRU logique puis clé ; budgets par-worker ET agrégé ; rejet propre', () => {
  const p = new InstancePool({ workers: 2, budgetPerWorker: 100, budgetTotal: 150 });
  assert.deepEqual(p.put('a', 'HA', 40, 5, 0), { evicted: [], replaced: null, rejected: false });
  assert.deepEqual(p.put('b', 'HB', 40, 1, 0).evicted, []); // w0 : 80
  const r1 = p.put('c', 'HC', 40, 9, 0); // w0 déborde (120 > 100) → évince b (prio 1 la plus basse)
  assert.deepEqual(r1.evicted.map((e) => e.taskKey), ['b']);
  // LRU logique : a et c même worker ; touche a (get) puis insère d — c (jamais re-touché) part d'abord à prio égale
  p.get('a');
  const r2 = p.put('d', 'HD', 40, 5, 0); // w0 : a(40,p5)+c(40,p9)+40 = 120 → évince a ? prio : a=5 < c=9 → a part MALGRÉ son accès récent (la priorité domine le LRU)
  assert.deepEqual(r2.evicted.map((e) => e.taskKey), ['a'], 'la priorité DOMINE le LRU');
  // budget AGRÉGÉ : w1 accepte 40 (w1=40, total 120)… puis 40 de plus → total 160 > 150 → évince le global le plus faible
  assert.deepEqual(p.put('e', 'HE', 40, 3, 1).evicted, []);
  const r3 = p.put('f', 'HF', 40, 8, 1); // w1 : 80 ≤ 100 OK ; total 160 > 150 → évince e (prio 3 la plus basse du GLOBAL)
  assert.deepEqual(r3.evicted.map((e) => e.taskKey), ['e']);
  // rejet propre : une entrée plus grosse que le budget seul — rien d'évincé
  const r4 = p.put('big', 'HG', 500, 99, 0);
  assert.equal(r4.rejected, true);
  assert.deepEqual(r4.evicted, []);
  assert.equal(p.get('big'), null);
  // stats cohérentes
  const st = p.stats();
  assert.equal(st.total, st.perWorker.reduce((x, y) => x + y, 0));
});

test('MW-1 — remplacement idempotent + tie-break clé + totalité des entrées forgées', () => {
  const p = new InstancePool({ workers: 1, budgetPerWorker: 100 });
  p.put('x', 'H1', 30, 2);
  const r = p.put('x', 'H2', 30, 2);
  assert.equal(r.replaced.handle, 'H1', 'le remplacement rend l\'ancien handle à disposer');
  assert.equal(p.get('x').handle, 'H2');
  assert.equal(p.stats().total, 30, 'pas de double comptage');
  // tie-break clé : deux entrées mêmes prio/époque… (époques distinctes par construction :
  // on force le cas par insertion directe puis éviction — le tri est total quand même)
  p.put('y', 'HY', 30, 2);
  p.put('z', 'HZ', 30, 2);
  // le get('x') a bumpé x (époque 3) MAIS y/z sont insérés APRÈS (4, 5) : x reste le
  // plus ancien à prio égale — le LRU logique évince x
  const rr = p.put('w', 'HW', 40, 2); // 30+30+30+40=130 > 100 → évince x
  assert.deepEqual(rr.evicted.map((e) => e.taskKey), ['x']);
  // forgés : NaN/négatifs/zéro = empreinte MENSONGÈRE ⇒ rejet no-store (finding pass-1
  // F2 : fp=0 logeait des zombies invisibles à l'éviction — 100k handles retenus)
  const pf = new InstancePool({ workers: NaN, budgetPerWorker: NaN });
  assert.equal(pf.put('k', 'H', NaN, NaN).rejected, true);
  assert.equal(pf.put('k2', 'H', 0, 1).rejected, true);
  assert.equal(pf.put('k3', 'H', -4, 1).rejected, true);
  assert.equal(pf.put('k4', 'H', 8, 1).rejected, false, 'une vraie empreinte loge');
  assert.equal(pf.stats().perWorker.length, 1);
  assert.equal(pf.stats().entries, 1);
  const pz = new InstancePool({ workers: 0, budgetPerWorker: -5 });
  assert.equal(pz.put('k', 'H', 10, 0).rejected, true, 'budget négatif ⇒ 0-capacité honorée… ');
});

test('MW-1 — budget CLAMP matrix (pool.ts ~71-74) : non-fini (Infinity/NaN/-Infinity/absent) ⇒ ILLIMITÉ ; fini ⇒ Math.max(0,x) ; négatif fini ⇒ capacité NULLE — jamais illimitée', () => {
  // chaque ligne testée ISOLÉMENT côté budgetPerWorker (l'autre budget = Infinity) PUIS côté
  // budgetTotal (l'autre = Infinity), pour ne jamais confondre quel budget a rejeté.
  const ROWS = [
    // [label, rawValue (undefined = clé omise), cap attendu (nombre fini exact, ou Infinity)]
    ['absent (clé omise)', undefined, Infinity],
    ['Infinity explicite', Infinity, Infinity],
    ['NaN', NaN, Infinity],
    ['-Infinity — non-fini ⇒ illimité MALGRÉ le signe (asymétrie voulue avec le négatif FINI)', -Infinity, Infinity],
    ['0', 0, 0],
    ['-5 (négatif fini petit)', -5, 0],
    ['-1e9 (négatif fini énorme)', -1e9, 0],
    ['37 (positif fini)', 37, 37],
    ['12.5 (positif fini fractionnaire)', 12.5, 12.5],
  ];
  for (const [label, raw, cap] of ROWS) {
    for (const side of ['perWorker', 'total']) {
      const opts = { workers: 1 };
      if (side === 'perWorker') { if (raw !== undefined) opts.budgetPerWorker = raw; opts.budgetTotal = Infinity; }
      else { if (raw !== undefined) opts.budgetTotal = raw; opts.budgetPerWorker = Infinity; }
      const what = `${side}=${label}`;
      if (cap === Infinity) {
        // illimité : deux insertions ÉNORMES successives, jamais rejetées, jamais d'éviction —
        // la garantie « pas câblé prod » de l'audit : un budget illimité doit encaisser une
        // charge réaliste sans jamais évincer ni rejeter pour la taille.
        const p = new InstancePool(opts);
        const r1 = p.put('probe1', 'H1', 1e9, 1, 0);
        assert.equal(r1.rejected, false, `${what}: 1e9 doit tenir (illimité)`);
        assert.deepEqual(r1.evicted, [], `${what}: illimité ⇒ jamais d'éviction`);
        const r2 = p.put('probe2', 'H2', 5e8, 1, 0);
        assert.equal(r2.rejected, false, `${what}: 2e insertion énorme doit aussi tenir`);
        assert.deepEqual(r2.evicted, [], `${what}: toujours pas d'éviction`);
        assert.ok(p.get('probe1'), `${what}: probe1 réellement logée`);
        assert.ok(p.get('probe2'), `${what}: probe2 réellement logée`);
        assert.equal(p.stats().total, 1e9 + 5e8, `${what}: stats.total reflète les deux`);
        assert.equal(p.stats().perWorker[0], 1e9 + 5e8, `${what}: stats.perWorker reflète les deux`);
      } else if (cap === 0) {
        // capacité NULLE : même la plus petite empreinte positive (1) est rejetée.
        // MUTANT visé (le tranchant) : un clamp qui traiterait le négatif FINI comme Infinity
        // (illimité) au lieu de 0 accepterait ce put — CETTE assertion le détecte : sous le
        // mutant, rejected serait false et la probe logée ; ici on exige rejected=true et rien.
        const p = new InstancePool(opts);
        const r = p.put('probe', 'H', 1, 1, 0);
        assert.equal(r.rejected, true, `${what}: capacité NULLE ⇒ même fp=1 rejeté (PIÈGE mutant négatif-comme-illimité)`);
        assert.deepEqual(r.evicted, [], `${what}: rejet propre, rien évincé`);
        assert.equal(p.get('probe'), null, `${what}: rien logé`);
        assert.equal(p.stats().total, 0, `${what}: stats.total à 0`);
      } else {
        // borne finie exacte : fp==cap tient (frontière incluse — comparaison stricte `>` dans
        // la source), fp==cap+1 est rejeté — encadre tout mutant off-by-one (>= au lieu de >).
        const pFits = new InstancePool(opts);
        const rFits = pFits.put('probeFits', 'H', cap, 1, 0);
        assert.equal(rFits.rejected, false, `${what}: fp==cap(${cap}) doit tenir (borne incluse)`);
        assert.ok(pFits.get('probeFits'), `${what}: réellement logée à la borne`);
        const pFails = new InstancePool(opts);
        const rFails = pFails.put('probeFails', 'H', cap + 1, 1, 0);
        assert.equal(rFails.rejected, true, `${what}: fp==cap+1(${cap + 1}) doit être rejeté`);
        assert.deepEqual(rFails.evicted, [], `${what}: rejet propre`);
        assert.equal(pFails.get('probeFails'), null, `${what}: rien logé au-delà de la borne`);
      }
    }
  }
});

test('MW-1 — property : le pool ≡ un MODÈLE naïf de référence sur 8000 opérations seedées', () => {
  for (const seed of [0x9001, 0x2b, 0x7777]) {
    const rnd = mulberry(seed >>> 0);
    const p = new InstancePool({ workers: 3, budgetPerWorker: 120, budgetTotal: 300 });
    // modèle : map + recalcul naïf de l'éviction avec le MÊME ordre total
    const model = { entries: new Map(), affinity: new Map(), clock: 0 };
    const order = (a, b) => a.priority !== b.priority ? a.priority - b.priority : a.epoch !== b.epoch ? a.epoch - b.epoch : a.taskKey < b.taskKey ? -1 : 1;
    const loadOf = (w) => [...model.entries.values()].filter((e) => e.worker === w).reduce((s, e) => s + e.footprint, 0);
    const totalOf = () => [...model.entries.values()].reduce((s, e) => s + e.footprint, 0);
    for (let op = 0; op < 8000; op++) {
      const k = 't' + Math.floor(rnd() * 24);
      const dice = rnd();
      if (dice < 0.5) {
        const fp = rnd() < 0.06 ? 0 : Math.floor(rnd() * 80) + 1, pr = Math.floor(rnd() * 5), pw = Math.floor(rnd() * 3);
        const got = p.put(k, 'H' + op, fp, pr, pw);
        // modèle : affinité puis éviction
        let w = model.affinity.get(k);
        if (w === undefined) { w = pw; model.affinity.set(k, w); }
        const replaced = model.entries.get(k) ?? null;
        if (replaced) model.entries.delete(k);
        const rejected = fp <= 0 || fp > 120 || fp > 300;
        const evicted = [];
        if (!rejected) {
          const evictScope = (fits, scope) => {
            while (!fits()) {
              let v = null;
              for (const e of model.entries.values()) if (scope(e) && (v === null || order(e, v) < 0)) v = e;
              if (!v) return;
              model.entries.delete(v.taskKey);
              evicted.push(v.taskKey);
            }
          };
          evictScope(() => loadOf(w) + fp <= 120, (e) => e.worker === w);
          evictScope(() => totalOf() + fp <= 300, () => true);
          model.entries.set(k, { taskKey: k, worker: w, footprint: fp, priority: pr, epoch: ++model.clock });
        }
        assert.equal(got.rejected, rejected, `[seed ${seed}] op ${op} rejected`);
        assert.deepEqual(got.evicted.map((e) => e.taskKey), evicted, `[seed ${seed}] op ${op} évictions`);
        assert.equal(got.replaced?.taskKey ?? null, replaced?.taskKey ?? null, `[seed ${seed}] op ${op} replaced`);
      } else if (dice < 0.8) {
        const got = p.get(k);
        const m = model.entries.get(k) ?? null;
        assert.equal(got?.taskKey ?? null, m?.taskKey ?? null, `[seed ${seed}] op ${op} get`);
        if (m) m.epoch = ++model.clock;
      } else if (dice < 0.9) {
        const got = p.drop(k);
        const m = model.entries.get(k) ?? null;
        assert.equal(got?.taskKey ?? null, m?.taskKey ?? null, `[seed ${seed}] op ${op} drop`);
        model.entries.delete(k);
        model.affinity.delete(k);
      } else {
        const st = p.stats();
        assert.equal(st.total, totalOf(), `[seed ${seed}] op ${op} stats.total`);
        assert.equal(st.entries, model.entries.size, `[seed ${seed}] op ${op} stats.entries`);
      }
    }
  }
});

test('MW-1 — property FOLD : assignWorker (planifié parfois non-fini/hors-bornes) interleavé put/get/drop, budgets Infinity/finis mêlés — 3 modes × 2 seeds × 3000 ops vs modèle naïf', () => {
  const workers = 3;
  const clampPlanned = (x) => Math.min(workers - 1, Math.max(0, Math.floor(Number.isFinite(x) ? x : 0)));
  const order = (a, b) => a.priority !== b.priority ? a.priority - b.priority : a.epoch !== b.epoch ? a.epoch - b.epoch : a.taskKey < b.taskKey ? -1 : 1;
  // plannedWorker : normal la plupart du temps, sinon une valeur-limite de la formule de clamp —
  // c'est CE clamp (Number.isFinite ? floor : repli 0, puis borné [0,workers)) que ni la property
  // originale (toujours 0..2 via put) ni aucun autre test ne bousculait sous charge soutenue.
  const EDGE_PLANNED = [NaN, Infinity, -Infinity, -7.3, 2.999, 1e9, -1e9, workers];
  const edgyPlanned = (rnd) => (rnd() < 0.3 ? EDGE_PLANNED[Math.floor(rnd() * EDGE_PLANNED.length)] : Math.floor(rnd() * workers));
  // 3 modes jamais couverts par la property originale (qui fixe 120/300, tous deux finis) :
  // tout-illimité ; illimité PAR-WORKER + total fini (l'éviction ne peut venir QUE de la portée
  // globale) ; fini PAR-WORKER + total illimité (l'éviction ne peut venir QUE de la portée d'un
  // worker, jamais cross-worker). C'est exactement le trou d'audit « budgets Infinity hors
  // property ». (0/négatif sont verrouillés précisément par la matrice CLAMP ci-dessus — les
  // refaire fuzzer ici n'apporterait rien : tout y serait systématiquement rejeté.)
  const MODES = [
    ['inf/inf', Infinity, Infinity],
    ['inf-perWorker + total=90', Infinity, 90],
    ['perWorker=45 + inf-total', 45, Infinity],
  ];
  for (const [modeLabel, PER_CAP, TOTAL_CAP] of MODES) {
    for (const seed of [0x4242, 0xbeef]) {
      const rnd = mulberry(seed);
      const p = new InstancePool({ workers, budgetPerWorker: PER_CAP, budgetTotal: TOTAL_CAP });
      const model = { entries: new Map(), affinity: new Map(), clock: 0 };
      const loadOf = (w) => [...model.entries.values()].filter((e) => e.worker === w).reduce((s, e) => s + e.footprint, 0);
      const totalOf = () => [...model.entries.values()].reduce((s, e) => s + e.footprint, 0);
      for (let op = 0; op < 3000; op++) {
        const k = 't' + Math.floor(rnd() * 24);
        const dice = rnd();
        const tag = `[${modeLabel} seed ${seed}] op ${op}`;
        if (dice < 0.45) {
          const fp = rnd() < 0.06 ? 0 : Math.floor(rnd() * 80) + 1, pr = Math.floor(rnd() * 5), pw = edgyPlanned(rnd);
          const got = p.put(k, 'H' + op, fp, pr, pw);
          let w = model.affinity.get(k);
          if (w === undefined) { w = clampPlanned(pw); model.affinity.set(k, w); }
          const replaced = model.entries.get(k) ?? null;
          if (replaced) model.entries.delete(k);
          const rejected = fp <= 0 || fp > PER_CAP || fp > TOTAL_CAP;
          const evicted = [];
          if (!rejected) {
            const evictScope = (fits, scope) => {
              while (!fits()) {
                let v = null;
                for (const e of model.entries.values()) if (scope(e) && (v === null || order(e, v) < 0)) v = e;
                if (!v) return;
                model.entries.delete(v.taskKey);
                evicted.push(v.taskKey);
              }
            };
            evictScope(() => loadOf(w) + fp <= PER_CAP, (e) => e.worker === w);
            evictScope(() => totalOf() + fp <= TOTAL_CAP, () => true);
            model.entries.set(k, { taskKey: k, worker: w, footprint: fp, priority: pr, epoch: ++model.clock });
          }
          assert.equal(got.rejected, rejected, `${tag} rejected`);
          assert.deepEqual(got.evicted.map((e) => e.taskKey), evicted, `${tag} évictions`);
          assert.equal(got.replaced?.taskKey ?? null, replaced?.taskKey ?? null, `${tag} replaced`);
        } else if (dice < 0.65) {
          const got = p.get(k);
          const m = model.entries.get(k) ?? null;
          assert.equal(got?.taskKey ?? null, m?.taskKey ?? null, `${tag} get`);
          if (m) m.epoch = ++model.clock;
        } else if (dice < 0.75) {
          const got = p.drop(k);
          const m = model.entries.get(k) ?? null;
          assert.equal(got?.taskKey ?? null, m?.taskKey ?? null, `${tag} drop`);
          model.entries.delete(k);
          model.affinity.delete(k);
        } else if (dice < 0.9) {
          // assignWorker DIRECT (pas via put) — le chemin que l'audit signale « pas câblé prod »
          const pw = edgyPlanned(rnd);
          let known = model.affinity.get(k);
          let expected;
          if (known !== undefined) expected = known;
          else { expected = clampPlanned(pw); model.affinity.set(k, expected); }
          assert.equal(p.assignWorker(k, pw), expected, `${tag} assignWorker direct`);
        } else {
          const st = p.stats();
          assert.equal(st.total, totalOf(), `${tag} stats.total`);
          assert.equal(st.entries, model.entries.size, `${tag} stats.entries`);
        }
      }
    }
  }
});

test('MW-1 — INTÉGRATION : hit+reset ≡ frais (batch) ; hit SANS reset = le live continue (l\'état VIT dans le pool)', () => {
  const dag = dagOf('plot ema(close, 9) + sma(close, 5)');
  const bars = 64;
  const data = mkData(bars, 0xab1e);
  const mk = () => {
    const c = compileDagWasm(dag, { capacity: bars });
    assert.ok(c.ok, c.ok ? '' : c.error);
    return c.mod;
  };
  const pool = new InstancePool({ workers: 2, budgetPerWorker: 1 << 20 });
  // batch 1 : miss → instancie → put
  assert.equal(pool.get('task-A'), null);
  const inst = mk();
  inst.reset();
  inst.run(data);
  const cols1 = Float64Array.from(inst.sinkColumns()[0].columns[0]);
  pool.put('task-A', inst, 4096, 5, 0);
  // batch 2 : HIT → reset → run ≡ frais byte-exact — sur le chemin PLAIN (knobs folés).
  // Le chemin PACK porte le résidu setParams à travers reset : voir le test dédié.
  const hit = pool.get('task-A');
  assert.ok(hit);
  hit.handle.reset();
  hit.handle.run(data);
  const cols2 = hit.handle.sinkColumns()[0].columns[0];
  const fresh = mk();
  fresh.reset();
  fresh.run(data);
  const cols3 = fresh.sinkColumns()[0].columns[0];
  const u = (c) => new BigUint64Array(c.buffer, c.byteOffset, c.length);
  for (let i = 0; i < bars; i++) {
    assert.equal(u(cols2)[i], u(cols3)[i], `hit+reset ≠ frais à ${i}`);
    assert.equal(u(cols2)[i], u(Float64Array.from(cols1))[i], `déterminisme batch à ${i}`);
  }
  // LIVE : l'affinité préserve l'ÉTAT entre deux « sessions » — advance en 2 fois via
  // le pool ≡ advance continu sur une instance témoin
  const witness = mk();
  witness.reset();
  const live = mk();
  live.reset();
  pool.put('task-B', live, 4096, 5, 1);
  for (let i = 0; i < 40; i++) witness.advance(barAt(data, i));
  const s1 = pool.get('task-B');
  for (let i = 0; i < 25; i++) s1.handle.advance(barAt(data, i));
  const s2 = pool.get('task-B'); // « session » suivante — même worker, même état
  assert.equal(s2.worker, s1.worker);
  for (let i = 25; i < 40; i++) s2.handle.advance(barAt(data, i));
  assert.equal(s2.handle.current(0, 0), witness.current(0, 0), 'le live continué via le pool ≡ continu');
  // éviction = l'état est PERDU (le handle rendu doit être re-warmup-é) — documenté :
  // le drop rend le handle, l'appelant dispose ; une ré-acquisition est un miss
  const dropped = pool.drop('task-B');
  assert.ok(dropped);
  assert.equal(pool.get('task-B'), null);
});

test('MW-1 — finding pass-1 F1 : le RÉSIDU setParams survit au reset (chemin PACK) — l\'appelant DOIT régler à chaque hit', () => {
  const dag = dagOf('p = input(20, 2..40)\nplot sma(close, p)');
  const bars = 64;
  const data = mkData(bars, 0x9e51);
  const { compileDagWasmPack } = wasmMod;
  const c = compileDagWasmPack(dag, { capacity: bars });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const knobId = dag.nodes.find((n) => n.o.op === 'input').id;
  const pool = new InstancePool({ workers: 1, budgetPerWorker: 1 << 20 });
  // session 1 : la tâche tourne à p=5
  c.mod.reset();
  c.mod.setParams(new Map([[knobId, 5]]));
  c.mod.run(data);
  pool.put('pack-task', c.mod, 4096, 5, 0);
  // session 2 : hit → reset SANS setParams — le résidu p=5 SURVIT (le piège documenté)
  const hit = pool.get('pack-task');
  hit.handle.reset();
  hit.handle.run(data);
  const residueCols = Float64Array.from(hit.handle.sinkColumns()[0].columns[0]);
  // témoin p=5 et témoin défaut p=20
  const w5 = compileDagWasmPack(dag, { capacity: bars });
  w5.mod.reset(); w5.mod.setParams(new Map([[knobId, 5]])); w5.mod.run(data);
  const cols5 = w5.mod.sinkColumns()[0].columns[0];
  const w20 = compileDagWasmPack(dag, { capacity: bars });
  w20.mod.reset(); w20.mod.setParams(new Map([[knobId, 20]])); w20.mod.run(data);
  const cols20 = w20.mod.sinkColumns()[0].columns[0];
  const u = (col) => new BigUint64Array(col.buffer, col.byteOffset, col.length);
  let eq5 = true, eq20 = true;
  for (let i = 0; i < bars; i++) {
    if (u(residueCols)[i] !== u(cols5)[i]) eq5 = false;
    if (u(residueCols)[i] !== u(cols20)[i]) eq20 = false;
  }
  assert.ok(eq5 && !eq20, 'hit+reset porte le RÉSIDU (p=5), pas le défaut — le contrat du pool l\'exige : setParams à CHAQUE hit');
  // le contrat honoré : hit → setParams(sa tâche) → reset → run ≡ témoin byte-exact
  const hit2 = pool.get('pack-task');
  hit2.handle.reset();
  hit2.handle.setParams(new Map([[knobId, 20]]));
  hit2.handle.run(data);
  const fixedCols = hit2.handle.sinkColumns()[0].columns[0];
  for (let i = 0; i < bars; i++) assert.equal(u(fixedCols)[i], u(cols20)[i], `contrat honoré ≠ témoin à ${i}`);
});

// FINDING (retrofit) : un put REJETÉ (empreinte seule > budget) sur une clé EXISTANTE supersède tout
// de même l'ancienne entrée — rendue dans `replaced` (à disposer), PAS dans `evicted`. INTENTIONNEL
// (le chemin de rejet renvoie explicitement `replaced`, jamais `replaced:null`) : sémantique
// replace-always, « évincer » (faire de la place) ≠ « remplacer » (même-clé). Verrou du contrat exact
// (sans lui, ce bord n'était garanti QUE par le modèle de la property — ici il est nommé + explicite).
test('pool — put REJETÉ sur clé existante : SUPERSÈDE l\'ancienne (dans replaced, pas evicted), clé désormais vide', () => {
  const p = new InstancePool({ workers: 1, budgetPerWorker: 100 });
  assert.equal(p.put('k', 'H-small', 10, 5, 0).rejected, false, 'témoin : la petite tient');
  assert.equal(p.get('k')?.handle, 'H-small');
  const r = p.put('k', 'H-huge', 999, 5, 0); // empreinte SEULE > budget ⇒ rejet
  assert.equal(r.rejected, true, 'empreinte > budget ⇒ rejected');
  assert.deepEqual(r.evicted, [], 'rien d\'ÉVINCÉ pour faire de la place (evicted vide)');
  assert.equal(r.replaced?.handle, 'H-small', 'l\'ancienne MÊME-CLÉ est rendue dans replaced (à disposer — pas de fuite si l\'appelant honore l\'API)');
  assert.equal(p.get('k'), null, 'la clé est désormais vide (replace-always ; l\'appelant exécute la neuve en jetable)');
});
