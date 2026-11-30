// src/flux/lang/scheduler-idleness.test.mjs — S2c (MW-4, design §10.4) : BENCH VOL-DE-TRAVAIL vs LPT.
// Tranche, PAR ÉVIDENCE, le go/no-go du VOL-DE-TRAVAIL (work-stealing, MW-4) sur des charges dogfood.
//
// LE POINT SOTA (revue S2c — corrige un premier bench qui mesurait le mauvais levier). Le vol-de-travail ne
// réduit le makespan que quand il ADAPTE à des coûts INCONNUS / mal estimés à l'assignation. Les coûts Flux
// sont CONNUS et DÉTERMINISTES (costOfDag) au moment du plan ⇒ le vol-de-travail (un ordonnanceur EN LIGNE)
// n'a AUCUN gain SYSTÉMATIQUE sur le plan LPT STATIQUE : son meilleur ORDRE de file HEURISTIQUE (largest-first,
// atteignable car les coûts sont connus) ÉGALE LPT à l'octet ⇒ 0 gain. Battre LPT exigerait un ordre de file
// résolvant la partition HORS-LIGNE (NP-difficile, l'`optimalGap` ci-dessous) — hors de portée d'un runtime de
// vol-de-travail. Vérifié par SIMULATION event-driven (gain largest-first = 0 partout, UNIVERSEL par construction).
//
// TROIS MÉTRIQUES par (set, N) :
//   • gain VOL-DE-TRAVAIL = (makespanLPT − makespanVolBest)/makespanLPT — LE CRITÈRE. Simulé event-driven
//     (largest-first = le meilleur ordre HEURISTIQUE d'un runtime, = LPT ; battre LPT = partition hors-ligne). = 0 ⇒ no-go.
//   • oisiveté BRUTE = (makespanLPT − idéal)/makespanLPT [idéal=Σ/N] — INFO : équilibre du plan LPT.
//   • écart à l'OPTIMUM = (makespanLPT − max(coûtMax, idéal))/makespanLPT — INFO SEULEMENT, PAS le critère :
//     l'écart à la partition OPTIMALE (NP-difficile), un levier de MEILLEURE PARTITION STATIQUE que le
//     vol-de-travail NE FERME PAS (un ordonnanceur online ne bat pas l'optimum hors-ligne). Peut monter à
//     ~37% sur des coûts adversariaux (borne LPT de Graham) — s'en servir comme critère SUR-ESTIMERAIT le
//     gain du vol-de-travail (le PIÈGE corrigé par la revue S2c). Le set « 5-tâches-égales » le prouve :
//     écart-optimum élevé MAIS gain vol-de-travail = 0.
//
// GARDE : assert(max gain vol-de-travail ≤ 0) — un ordonnanceur online ne bat pas LPT pour des coûts connus.
// Si cette PRÉMISSE change (coûts variables/inconnus), le garde se déclenche et rouvre MW-4. Coûts
// déterministes ⇒ reproductible, zéro RNG, zéro compile WASM. Pipeline = miroir EXACT du prod (prepareTasks /
// flux-compile-impl : mergeDags → optimizeDag [si changé propre] → partitionTasks → costOfDag).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { optimizeDag, mergeDags } from './opt.ts';
import { partitionTasks, planSchedule, degradeToBudget } from './scheduler.ts';
import { mulberry } from '../../../tests/flux-lawkit.mjs';

const EPS = 1e-9;

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `syntaxe : ${src}`);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), `infer : ${src} — ${JSON.stringify(inf.diagnostics)}`);
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, `lower : ${src} — ${JSON.stringify(res.unsupported)}`);
  return res.dag;
}

/** coûts par tâche du SET mergé — MIROIR EXACT du pipeline prod (prepareTasks / flux-compile-impl). */
function taskCostsOf(sources) {
  const dags = sources.map(dagOf);
  const m = mergeDags(dags);
  assert.ok(m.ok, m.ok ? '' : m.error);
  const r = optimizeDag(m.dag);
  const dag = r.stats.failed === undefined && r.changed ? r.dag : m.dag;
  return partitionTasks(dag).map((t) => t.cost);
}

/** Simulation EVENT-DRIVEN du vol-de-travail : N workers tirent d'une file PARTAGÉE ; dès qu'un worker est
 * libre il VOLE la tâche suivante. 'largest' (plus grosse d'abord) = le meilleur ordre HEURISTIQUE qu'un runtime
 * atteint SANS résoudre la partition hors-ligne (il ÉGALE alors LPT) ; 'fifo' = ordre de soumission (cas réaliste).
 * NB : un ordre de file PARTICULIER peut battre LPT sur une instance donnée, mais l'atteindre systématiquement =
 * résoudre la partition NP-difficile (l'optimum hors-ligne = optimalGap), hors de portée d'un runtime. Rend le makespan. */
function workStealMakespan(costs, N, order) {
  const M = Math.max(1, Math.floor(Number.isFinite(N) ? N : 1));
  const queue = order === 'largest' ? [...costs].sort((a, b) => b - a) : [...costs];
  const finish = new Array(M).fill(0);
  for (const c of queue) {
    let w = 0;
    for (let i = 1; i < M; i++) if (finish[i] < finish[w]) w = i; // le worker libre le plus tôt vole la tâche
    finish[w] += Number.isFinite(c) ? c : 0;
  }
  return finish.reduce((mx, x) => Math.max(mx, x), 0);
}

function metricsOf(costs, N) {
  const lpt = planSchedule(costs, N).makespan;
  const wsBest = workStealMakespan(costs, N, 'largest');
  const sum = costs.reduce((a, c) => a + (Number.isFinite(c) ? c : 0), 0);
  const ideal = sum / Math.max(1, N);
  const maxTask = costs.reduce((m, c) => Math.max(m, Number.isFinite(c) ? c : 0), 0);
  const lowerBound = Math.max(maxTask, ideal); // borne basse du makespan optimal (hors-ligne)
  return {
    wsGain: lpt > EPS ? (lpt - wsBest) / lpt : 0,         // gain du vol-de-travail best-case sur LPT — LE critère
    rawIdle: lpt > EPS ? (lpt - ideal) / lpt : 0,         // équilibre du plan LPT (info)
    optimalGap: lpt > EPS ? (lpt - lowerBound) / lpt : 0, // écart à l'optimum de PARTITION (info, PAS le critère)
  };
}

// Corpus dogfood : tableaux de bord Flux réalistes + une charge ADVERSARIALE (5 tâches QUASI-égales, régime
// pire-cas LPT N=4) qui prouve la nuance : écart-optimum élevé MAIS gain vol-de-travail = 0.
const CORPUS = [
  { name: 'trio homogène', sources: ['plot ema(close, 9)', 'plot sma(volume, 14)', 'plot rsi(close, 7)'] },
  { name: 'hétérogène', sources: ['plot ema(close, 21) + wma(close, 5)', 'plot ema(close, 21) * 2', 'plot highest(high, 10) - lowest(low, 10)', 'plot macd(close).hist'] },
  { name: 'dashboard 6', sources: ['plot ema(close, 20)', 'plot ema(close, 50)', 'plot ema(close, 200)', 'plot rsi(close, 14)', 'plot macd(close).hist', 'plot sma(volume, 20)'] },
  { name: 'dashboard 10', sources: ['plot sma(close, 10)', 'plot sma(close, 20)', 'plot sma(close, 50)', 'plot ema(close, 12)', 'plot ema(close, 26)', 'plot rsi(close, 14)', 'plot macd(close).hist', 'plot wma(close, 9)', 'plot highest(high, 20)', 'plot lowest(low, 20)'] },
  { name: 'coûts variés', sources: ['plot macd(close).hist', 'plot ema(close, 200)', 'plot sma(close, 3)', 'plot rsi(close, 14)'] },
  { name: 'gros vs petit', sources: ['plot macd(close).hist', 'plot macd(volume).hist', 'plot ema(close, 5)', 'plot ema(close, 9)', 'plot sma(close, 3)', 'plot sma(close, 4)'] },
  // 5 tâches QUASI-égales (sources DISTINCTES ⇒ pas de CSE ; coûts ≈ [369,8 ×4, 372,1], highest/lowest ~2 cu
  // d'écart) : à N=4, makespan≈2c mais idéal≈1,25c ⇒ écart-optimum ~37 % ; le vol-de-travail ne peut PAS
  // scinder une tâche ⇒ gain = 0. (régime pire-cas LPT de Graham.)
  { name: '5-quasi-égales', sources: ['plot highest(high, 50)', 'plot highest(low, 50)', 'plot highest(open, 50)', 'plot highest(close, 50)', 'plot lowest(low, 50)'] },
];

test('S2c — MW-4 : le VOL-DE-TRAVAIL ne bat pas LPT (coûts connus) ⇒ no-go', () => {
  const rows = [];
  let worstGain = -Infinity, worstGainWhere = '';
  let worstOptGap = 0, worstOptGapWhere = '';
  for (const { name, sources } of CORPUS) {
    const costs = taskCostsOf(sources);
    assert.ok(costs.length > 0, `corpus « ${name} » partitionne ≥ 1 tâche`);
    for (const N of [2, 4, 8]) {
      const m = metricsOf(costs, N);
      rows.push({ name, tasks: costs.length, N, ...m });
      if (m.wsGain > worstGain) { worstGain = m.wsGain; worstGainWhere = `${name} @ N=${N}`; }
      if (m.optimalGap > worstOptGap) { worstOptGap = m.optimalGap; worstOptGapWhere = `${name} @ N=${N}`; }
    }
  }
  // ── ÉVIDENCE VISIBLE ──
  console.log('\n  ── MW-4 : gain du VOL-DE-TRAVAIL sur LPT (coûts dogfood CONNUS) ──');
  for (const r of rows) {
    console.log(`  ${r.name.padEnd(16)} tâches=${String(r.tasks).padStart(2)} N=${r.N}  gainVol=${(r.wsGain * 100).toFixed(1).padStart(5)}%   (info: brute=${(r.rawIdle * 100).toFixed(0).padStart(3)}%  écart-opt=${(r.optimalGap * 100).toFixed(0).padStart(3)}%)`);
  }
  console.log(`  ── pire GAIN vol-de-travail = ${(worstGain * 100).toFixed(2)}% (${worstGainWhere}) · pire écart-optimum [INFO, PAS le critère] = ${(worstOptGap * 100).toFixed(0)}% (${worstOptGapWhere}) ──`);
  console.log('  ── décision : gain ≤ 0 ⇒ VOL-DE-TRAVAIL NO-GO (coûts connus ⇒ ordonnanceur online ≤ LPT statique) ──\n');
  // GARDE : un ordonnanceur online (vol-de-travail) ne bat JAMAIS le LPT statique pour des coûts connus. Un
  // gain > 0 signifierait que la prémisse « coûts connus au plan » a changé (coûts variables) ⇒ rouvrir MW-4.
  assert.ok(worstGain <= EPS, `le vol-de-travail bat LPT de ${(worstGain * 100).toFixed(2)}% (${worstGainWhere}) — la prémisse « coûts connus » a-t-elle changé ? RÉ-OUVRIR MW-4`);
});

// ── LOIS planSchedule (gap d'audit : ni la PERMUTATION ni l'ÉQUIVALENCE vol-de-travail≡LPT
// n'étaient verrouillées — seul le NO-GO agrégé ci-dessus l'était). scheduler.test.mjs (voisin,
// non touché ici) possède déjà la borne Graham 4/3 vs OPT force-brute et des cas exacts construits
// pour planSchedule/degradeToBudget : on ne les redouble pas — cette section cible SPÉCIFIQUEMENT
// le trou d'audit (permutation, équivalence, monotonicité budget, priorité). ──

test('S2c — planSchedule LOIS : déterminisme, complétude, borne list-scheduling (matrice seedée K×N)', () => {
  // MUTANT couvert : un planSchedule non déterministe (tie-break Math.random(), itération sur un
  // Map/Set dont l'ordre n'est pas garanti, horloge...) ferait diverger le ré-appel deepEqual
  // ci-dessous sur au moins un cas de la matrice ; on vérifie aussi que costs n'est jamais muté.
  const rnd = mulberry(0x5c0ed1e);
  const cases = [[[], 4], [[7], 1], [[7], 5], [[3, 3, 3], 1]];
  for (let it = 0; it < 300; it++) {
    const K = Math.floor(rnd() * 16); // 0..15, K=0 inclus
    const N = 1 + Math.floor(rnd() * 8);
    const costs = Array.from({ length: K }, () => Math.floor(rnd() * 1000));
    cases.push([costs, N]);
  }
  for (const [costs, N] of cases) {
    const before = [...costs];
    const p1 = planSchedule(costs, N);
    assert.deepEqual(costs, before, 'planSchedule ne doit pas muter costs en entrée');
    const p2 = planSchedule(costs, N);
    assert.deepEqual(p1, p2, `déterminisme : deux appels sur costs=${JSON.stringify(costs)} N=${N} divergent`);
    // complétude : chaque tâche assignée exactement une fois, aucun worker hors [0,N)
    assert.equal(p1.assignment.length, costs.length, 'assignment.length ≠ #tâches');
    assert.equal(p1.perWorker.length, N, 'perWorker.length ≠ N');
    assert.deepEqual([...p1.levels[0]].sort((a, b) => a - b), costs.map((_, i) => i), 'levels[0] doit couvrir chaque tâche exactement une fois');
    for (const w of p1.assignment) assert.ok(Number.isInteger(w) && w >= 0 && w < N, `worker ${w} hors [0,${N})`);
    const total = costs.reduce((s, c) => s + (Number.isFinite(c) ? c : 0), 0);
    const sumPerWorker = p1.perWorker.reduce((s, c) => s + c, 0);
    assert.ok(Math.abs(sumPerWorker - total) < EPS, `conservation : Σ perWorker ${sumPerWorker} ≠ Σ costs ${total}`);
    // borne list-scheduling PROUVABLE (tout glouton min-chargé, pas juste LPT) : makespan ≤
    // total/N + maxCost — et la borne basse triviale makespan ≥ max(total/N, maxCost).
    if (costs.length > 0) {
      const maxCost = costs.reduce((m, c) => Math.max(m, Number.isFinite(c) ? c : 0), 0);
      assert.ok(p1.makespan <= total / N + maxCost + EPS, `makespan ${p1.makespan} > total/N+max (${total / N + maxCost})`);
      assert.ok(p1.makespan >= Math.max(total / N, maxCost) - EPS, `makespan ${p1.makespan} < borne basse triviale max(total/N,maxCost)`);
    } else {
      assert.equal(p1.makespan, 0);
    }
  }
});

test('S2c — planSchedule LOI DE PERMUTATION : permuter costs permute l\'assignation mais préserve le makespan et le multi-ensemble des charges (matrice seedée)', () => {
  // Les libellés de workers (0..N-1) sont interchangeables — la loi porte sur les INVARIANTS
  // observables (makespan, multi-ensemble {perWorker}), pas sur l'égalité littérale de
  // assignment[i] qui dépend du label arbitraire du worker.
  const rnd = mulberry(0x9a1adec);
  const sortedNum = (a) => [...a].sort((x, y) => x - y);
  for (let it = 0; it < 300; it++) {
    const K = 1 + Math.floor(rnd() * 16);
    const N = 1 + Math.floor(rnd() * 6);
    const costs = Array.from({ length: K }, () => Math.floor(rnd() * 1000));
    const perm = Array.from({ length: K }, (_, i) => i);
    for (let i = K - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1));[perm[i], perm[j]] = [perm[j], perm[i]]; }
    const permCosts = perm.map((i) => costs[i]);
    const p1 = planSchedule(costs, N);
    const p2 = planSchedule(permCosts, N);
    assert.equal(p2.makespan, p1.makespan, `permutation : makespan ${p2.makespan} ≠ ${p1.makespan} (costs=${JSON.stringify(costs)} N=${N})`);
    assert.deepEqual(sortedNum(p2.perWorker), sortedNum(p1.perWorker), 'permutation : multi-ensemble des charges par worker diverge');
  }
  // MUTANT-PROVEN BITE : un planSchedule cassé en round-robin (assignment[i] = i % N, IGNORANT le
  // coût — ex. un refactor qui aurait fait sauter le tri décroissant + la sélection du worker le
  // moins chargé) casse la loi dès que deux gros coûts peuvent finir groupés selon leur POSITION
  // plutôt que leur VALEUR. Contre-exemple minimal et vérifié :
  const mutantRoundRobin = (costs, N) => {
    const M = Math.max(1, Math.floor(N));
    const perWorker = new Array(M).fill(0);
    for (let i = 0; i < costs.length; i++) perWorker[i % M] += costs[i];
    return { perWorker, makespan: perWorker.reduce((m, x) => Math.max(m, x), 0) };
  };
  const costsEx = [100, 90, 1, 1];       // round-robin N=2 : {i0,i2}={100,1}=101 · {i1,i3}={90,1}=91
  const permCostsEx = [100, 1, 90, 1];   // même multi-ensemble, permuté : {i0,i2}={100,90}=190 · {i1,i3}={1,1}=2
  const mBefore = mutantRoundRobin(costsEx, 2);
  const mAfter = mutantRoundRobin(permCostsEx, 2);
  assert.notEqual(mAfter.makespan, mBefore.makespan, 'sanity : le mutant round-robin DOIT violer la loi (101 attendu ≠ 190) — sinon la loi ne mord pas');
  // le VRAI planSchedule, sur cette même paire, respecte la loi (contraste)
  const realBefore = planSchedule(costsEx, 2), realAfter = planSchedule(permCostsEx, 2);
  assert.equal(realAfter.makespan, realBefore.makespan, 'le vrai planSchedule respecte la permutation sur ce cas');
});

test('S2c — ÉQUIVALENCE vol-de-travail(largest) ≡ planSchedule : même règle gloutonne ⇒ makespan IDENTIQUE, pas seulement « pas meilleur » (matrice seedée + corpus dogfood)', () => {
  // Le test MW-4 ci-dessus n'assert QUE wsGain ≤ EPS — une inégalité à SENS UNIQUE qui ne
  // détecterait PAS un planSchedule dont le makespan aurait EMPIRÉ (mutant qui dégraderait LPT :
  // wsGain deviendrait plus NÉGATIF, ce qui satisfait encore ≤ EPS). Ici on verrouille l'ÉGALITÉ
  // EXACTE affirmée par le commentaire SOTA en tête de fichier : workStealMakespan(costs, N,
  // 'largest') === planSchedule(costs, N).makespan pour TOUT (costs, N) — pas fabriqué : réutilise
  // le workStealMakespan déjà défini plus haut dans ce fichier (le seul « work-steal » qui existe ici).
  const rnd = mulberry(0xc0ffee);
  for (let it = 0; it < 500; it++) {
    const K = Math.floor(rnd() * 16);
    const N = 1 + Math.floor(rnd() * 8);
    const costs = Array.from({ length: K }, () => Math.floor(rnd() * 500) + 1);
    const lpt = planSchedule(costs, N).makespan;
    const ws = workStealMakespan(costs, N, 'largest');
    assert.equal(ws, lpt, `équivalence : vol-de-travail(largest)=${ws} ≠ LPT=${lpt} (costs=${JSON.stringify(costs)} N=${N})`);
  }
  // + le corpus dogfood réel (mêmes coûts / mêmes N que le test MW-4 ci-dessus)
  for (const { name, sources } of CORPUS) {
    const costs = taskCostsOf(sources);
    for (const N of [2, 4, 8]) {
      const lpt = planSchedule(costs, N).makespan;
      const ws = workStealMakespan(costs, N, 'largest');
      assert.equal(ws, lpt, `dogfood « ${name} » N=${N} : équivalence rompue`);
    }
  }
  // MUTANT-PROVEN BITE : l'égalité n'est pas triviale — l'ordre 'fifo' (déjà supporté par
  // workStealMakespan, cf. tête de fichier) diverge fréquemment de LPT, preuve que l'assert
  // ci-dessus teste bien la règle gloutonne 'largest' et pas une tautologie de la simulation.
  let fifoDiverged = 0;
  const rnd2 = mulberry(0xfa1a5a);
  for (let it = 0; it < 200; it++) {
    const K = 2 + Math.floor(rnd2() * 10);
    const N = 2 + Math.floor(rnd2() * 4);
    const costs = Array.from({ length: K }, () => Math.floor(rnd2() * 500) + 1);
    const lpt = planSchedule(costs, N).makespan;
    if (workStealMakespan(costs, N, 'fifo') !== lpt) fifoDiverged++;
  }
  assert.ok(fifoDiverged > 0, 'sanity : fifo doit diverger de LPT sur au moins un cas — sinon l\'équivalence testée serait vide de sens');
});

// ── LOIS degradeToBudget (gap d'audit : monotonicité budget non verrouillée à côté du décompte
// agrégé) — scheduler.test.mjs voisin possède déjà l'ordre d'exclusion exact construit, le
// tie-break index, et 400 itérations de partition/Σ≤budget/déterminisme sur budget UNIQUE par
// itération : il ne compare jamais DEUX budgets sur le MÊME (costs, priorities), donc ne peut pas
// voir une violation de monotonicité. C'est le trou ciblé ici. ──

test('S2c — degradeToBudget LOI DE MONOTONICITÉ EN BUDGET : budget croissant ⇒ included croît (superset), deferred décroît (matrice seedée, bornes 0 et ≥Σcost incluses)', () => {
  const rnd = mulberry(0xb0d9e7);
  for (let it = 0; it < 300; it++) {
    const K = 1 + Math.floor(rnd() * 10);
    const costs = Array.from({ length: K }, () => Math.floor(rnd() * 100));
    const prios = Array.from({ length: K }, () => Math.floor(rnd() * 4));
    const total = costs.reduce((a, b) => a + b, 0);
    // budgets TRIÉS croissants, bornes incluses (0 et ≥Σcost — les cas « rien »/« tout » de l'audit)
    const mid = Array.from({ length: 4 }, () => Math.floor(rnd() * (total + 1)));
    const budgets = [0, ...mid, total + 7].sort((a, b) => a - b);
    let prev = null;
    for (const b of budgets) {
      const r = degradeToBudget(costs, prios, b);
      // partition exacte à CHAQUE point (byproduct gratuit du balayage — verrouille aussi ce volet de l'audit)
      const all = [...r.included, ...r.deferred].sort((a2, b2) => a2 - b2);
      assert.deepEqual(all, costs.map((_, i) => i), `partition exacte à budget=${b}`);
      if (prev) {
        const isSuperset = prev.included.every((i) => r.included.includes(i));
        assert.ok(isSuperset, `MONOTONICITÉ violée : budget ${prev.b}→${b} — included ${JSON.stringify(prev.included)} → ${JSON.stringify(r.included)} (costs=${JSON.stringify(costs)} prios=${JSON.stringify(prios)})`);
      }
      prev = { included: r.included, b };
    }
    // budget 0 ⇒ seules les tâches GRATUITES restent (jamais exclues, cf. src) ; budget ≥ Σcost ⇒ tout inclus
    const atZero = degradeToBudget(costs, prios, 0);
    assert.ok(atZero.included.every((i) => costs[i] === 0), `budget 0 : ${JSON.stringify(atZero.included)} contient une tâche non-gratuite`);
    assert.deepEqual(degradeToBudget(costs, prios, total).included, costs.map((_, i) => i), 'budget ≥ Σcost ⇒ tout inclus');
  }
  // MUTANT-PROVEN BITE : un tie-break dont le SENS dépend de la PARITÉ du budget (bug de fermeture
  // plausible — une valeur dérivée du budget capturée par erreur dans le comparateur) rend l'ordre
  // d'exclusion DÉPENDANT du budget et casse la monotonicité. Contre-exemple MINIMAL trouvé par
  // recherche seedée puis figé ici (reproductible, zéro RNG dans l'assertion elle-même) :
  const mutantParityFlip = (costs, priorities, budgetCu) => {
    const K = costs.length;
    const cost = (i) => (Number.isFinite(costs[i]) ? Math.max(0, costs[i]) : 0);
    const prio = (i) => (Number.isFinite(priorities[i]) ? priorities[i] : 0);
    const all = Array.from({ length: K }, (_, i) => i);
    if (!Number.isFinite(budgetCu)) return { included: all, deferred: [] };
    const budget = Math.max(0, budgetCu);
    let total = 0;
    for (let i = 0; i < K; i++) total += cost(i);
    if (total <= budget) return { included: all, deferred: [] };
    const flip = Math.floor(budget) % 2 === 0; // BUG : le sens du tie-break dépend du budget
    const order = [...all].sort((a, b) => {
      const pa = prio(a), pb = prio(b);
      if (pa !== pb) return pa - pb;
      const ca = cost(a), cb = cost(b);
      if (ca !== cb) return flip ? cb - ca : ca - cb;
      return a - b;
    });
    const deferredSet = new Set();
    for (const i of order) {
      if (total <= budget) break;
      if (cost(i) === 0) continue;
      deferredSet.add(i);
      total -= cost(i);
    }
    return { included: all.filter((i) => !deferredSet.has(i)), deferred: [...deferredSet].sort((a, b) => a - b) };
  };
  const costsEx = [41, 4, 48, 14, 43], priosEx = [0, 1, 0, 0, 1];
  const mAt4 = mutantParityFlip(costsEx, priosEx, 4);
  const mAt5 = mutantParityFlip(costsEx, priosEx, 5);
  assert.deepEqual(mAt4.included, [1], 'sanity mutant b=4');
  assert.deepEqual(mAt5.included, [], 'sanity mutant b=5');
  assert.ok(!mAt4.included.every((i) => mAt5.included.includes(i)), 'sanity : le mutant DOIT violer la monotonicité (budget 4→5, included [1]→[]) — sinon le contre-exemple ne mord pas');
  // le VRAI degradeToBudget, sur cette même paire, respecte la monotonicité (contraste)
  const realAt4 = degradeToBudget(costsEx, priosEx, 4), realAt5 = degradeToBudget(costsEx, priosEx, 5);
  assert.ok(realAt4.included.every((i) => realAt5.included.includes(i)), 'le vrai degradeToBudget respecte la monotonicité sur ce cas');
});

test('S2c — degradeToBudget LOI DE PRIORITÉ : à budget contraint, priorité HAUTE survit avant priorité BASSE ; à priorité égale, le plus GROS coût est déféré en premier (matrice construite, valeurs vérifiées)', () => {
  // dimension 1 : coûts ÉGAUX, priorités DISTINCTES — isole la clause primaire (priorité ASC = la
  // plus basse déférée d'abord). budget=20 laisse exactement 2 tâches (2×10) ⇒ les 2 PLUS hautes
  // priorités (4 et 3) survivent ; budget=10 n'en laisse qu'1 ⇒ seule la priorité 4 survit.
  {
    const costs = [10, 10, 10, 10], prios = [3, 1, 4, 2]; // idx : 0→p3, 1→p1, 2→p4, 3→p2
    assert.deepEqual(degradeToBudget(costs, prios, 20), { included: [0, 2], deferred: [1, 3] }, 'garde p4(idx2) et p3(idx0), déferre p1,p2 (les 2 plus basses)');
    assert.deepEqual(degradeToBudget(costs, prios, 10), { included: [2], deferred: [0, 1, 3] }, 'ne garde que p4(idx2), la priorité la plus haute');
  }
  // dimension 2 : priorité UNIQUE (égale partout) — isole la clause secondaire (coût DESC = le plus
  // gros déféré d'abord, libère le plus de budget par tâche déférée).
  {
    const costs = [5, 50, 20, 8], prios = [1, 1, 1, 1]; // Σ=83
    assert.deepEqual(degradeToBudget(costs, prios, 30), { included: [0, 3], deferred: [1, 2] }, 'déferre 50 puis 20 (les 2 plus gros) : 83−50−20=13≤30');
    assert.deepEqual(degradeToBudget(costs, prios, 60), { included: [0, 2, 3], deferred: [1] }, 'déferre seulement 50 : 83−50=33≤60');
  }
});
