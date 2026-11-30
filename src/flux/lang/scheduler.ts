// src/flux/lang/scheduler.ts — MW-0 (design optimiseur §10, contrat lang §7.3) : la
// classification IR + la partition en TÂCHES + le plan LPT. L'ordonnanceur est SÉPARÉ
// du compilateur (le compile produit le DAG ; ce module découpe et assigne) ; le mono
// est le cas dégénéré N=1.
//
// L'unité de travail v1 (§10.1) = une COMPOSANTE CONNEXE du dag (mergé M2 de
// préférence : les nœuds CSE-partagés COLLENT leurs scripts dans une même tâche —
// l'état partagé ne se scinde jamais ; les scripts indépendants se séparent), pesée
// par le modèle de coût M3a. L'extraction de sous-dag RÉUTILISE sweepDag (DCE depuis
// les sinks de la tâche ≡ la composante, renumérotation dense éprouvée). En batch les
// tâches n'ont AUCUNE arête entre elles ⇒ un seul niveau topologique : la barrière du
// contrat est triviale et TOUTE assignation est correcte par construction (§10.3) —
// levels[][] reste général pour les futures arêtes inter-tâches du grand design.

import type { Dag, DagNode, DagOp, SinkSpec } from './dag.ts';
import { planMemory, sweepDag } from './dag.ts';
import { costOfDag } from './cost.ts';

/** classification IR du contrat lang §7.3 — 'reduction' est RÉSERVÉ (aucun op courant :
 * les kernels agrègent via leurs cells d'état et sont STATEFUL ; la clause arbre-
 * pairwise-figé ne lie qu'à l'arrivée de Mat/linalg du grand design). */
export type NodeClass = 'stateless' | 'stateful' | 'reduction';

/** stateful ⟺ le nœud porte des cells d'état persistées entre les barres (le temps est
 * SÉQUENTIEL le long de son cône) — la cohérence avec stateCellsOf est TESTÉE (source
 * mécanique unique) ; tout op inconnu/forgé est classé stateful (conservateur : ne
 * jamais data-paralléliser ce qu'on ne connaît pas). */
export function classifyNode(o: DagOp): NodeClass {
  switch (o.op) {
    case 'src':
    case 'const':
    case 'input':
    case 'bin':
    case 'neg':
    case 'not':
    case 'cmp':
    case 'logic':
    case 'select':
    case 'nz':
    case 'math':
    case 'proj':
      return 'stateless';
    case 'cross': // paire précédente (2 cells)
    case 'delay': // ring n+1
    case 'kernel': // tous les ids (cum compris) — cells via stateCellsOf
      return 'stateful';
    default:
      return 'stateful';
  }
}

/** une tâche ordonnançable : une composante connexe + ses sinks + son sous-dag extrait. */
export interface ScheduledTask {
  /** identité STABLE et déterministe = le plus petit id de nœud de la composante. */
  id: number;
  /** indices des sinks du dag d'ENTRÉE portés par cette tâche (croissants) — chaque
   * sink appartient à EXACTEMENT une tâche (invariant du harnais §10.3). */
  sinkIdxs: number[];
  /** le sous-dag DENSE de la tâche (sweepDag depuis sinkIdxs — ≡ la composante). */
  dag: Dag;
  /** remap id du dag d'entrée → id local du sous-dag (compose avec les remaps M2 pour
   * traduire les knobs par script jusqu'à la tâche). */
  remap: Map<number, number>;
  /** coût M3a par barre du sous-dag (cu) — l'entrée du plan LPT. */
  cost: number;
}

/** Partition du dag en tâches par composantes connexes — union-find sur deps ∪
 * paramDeps SAUF à travers les FEUILLES DUPLIQUABLES (finding pass-1) : src/const/input
 * sans deps sont partagées par le CSE M2 entre TOUS les scripts (un `close` unique) et
 * les unionner collait 16 indicateurs indépendants en UNE tâche (zéro parallélisme,
 * contre la promesse §10.1). Une feuille est pure et à coût ~0 : sweepDag la
 * re-matérialise dans chaque sous-dag (byte-identique prouvé) — « shared STATE must
 * not split » ne vise que les nœuds INTERNES partagés (travail réel, cells), qui
 * collent toujours. Chaque sink LIE ses deps NON-feuilles entre elles (une tâche
 * possède toutes ses colonnes) ; un sink tout-feuilles unionne ses feuilles entre
 * elles (micro-tâche propre). Les composantes SANS sink (morts) sont OMISES. Pur,
 * TOTAL (dag malformé — dep hors-bornes — rend [] proprement au lieu de boucler :
 * finding pass-1, l'Int32Array coerçait undefined→0 en cycle de parents), déterministe
 * (ids de tâche = plus petit nœud, ordre croissant). */
export function partitionTasks(dag: Pick<Dag, 'nodes' | 'sinks'>): ScheduledTask[] {
  const nodes = dag.nodes;
  const sinks = dag.sinks;
  const n = nodes.length;
  if (n === 0) return [];
  // garde de TOTALITÉ : toute référence hors [0, n) ⇒ dag malformé ⇒ [] propre
  for (const nd of nodes) {
    for (const d of nd.deps) if (!(Number.isInteger(d) && d >= 0 && d < n)) return [];
    for (const d of nd.paramDeps) if (!(Number.isInteger(d) && d >= 0 && d < n)) return [];
  }
  for (const k of sinks) {
    for (const d of k.deps) if (!(Number.isInteger(d) && d >= 0 && d < n)) return [];
  }
  const isLeaf = (id: number): boolean => {
    const nd = nodes[id] as DagNode;
    const op = nd.o.op;
    return (op === 'src' || op === 'const' || op === 'input') && nd.deps.length === 0 && nd.paramDeps.length === 0;
  };
  // union-find (union by size + compression) — déterministe : l'ordre des unions est
  // l'ordre des nœuds/sinks, la racine finale est normalisée au MIN de la composante.
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const size = new Int32Array(n).fill(1);
  const find = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r] as number;
    while (parent[x] !== r) { const nx = parent[x] as number; parent[x] = r; x = nx; }
    return r;
  };
  const union = (a: number, b: number): void => {
    const ra = find(a), rb = find(b);
    if (ra === rb) return;
    if ((size[ra] as number) >= (size[rb] as number)) { parent[rb] = ra; size[ra] = (size[ra] as number) + (size[rb] as number); }
    else { parent[ra] = rb; size[rb] = (size[rb] as number) + (size[ra] as number); }
  };
  for (const nd of nodes) {
    for (const d of nd.deps) if (!isLeaf(d)) union(nd.id, d);
    for (const d of nd.paramDeps) if (!isLeaf(d)) union(nd.id, d);
  }
  for (const k of sinks) {
    // le sink lie ses deps NON-feuilles ; tout-feuilles ⇒ ses feuilles entre elles
    const anchors = k.deps.filter((d) => !isLeaf(d));
    const bind = anchors.length ? anchors : k.deps;
    for (let i = 1; i < bind.length; i++) union(bind[0] as number, bind[i] as number);
  }
  // racine → plus petit id de la composante (identité stable, indépendante de l'ordre
  // interne de l'union-find)
  const minOf = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    const m = minOf.get(r);
    if (m === undefined || i < m) minOf.set(r, i);
  }
  // groupement des sinks par composante (un sink sans dep — dégénéré, jamais produit
  // par un dag validé — rejoint la composante du nœud 0 : total, documenté)
  const byComp = new Map<number, number[]>();
  for (let s = 0; s < sinks.length; s++) {
    const deps = (sinks[s] as SinkSpec).deps;
    const anchor = deps.find((d) => !isLeaf(d)) ?? (deps.length ? (deps[0] as number) : 0);
    const root = find(anchor);
    const key = minOf.get(root) as number;
    const arr = byComp.get(key);
    if (arr) arr.push(s);
    else byComp.set(key, [s]);
  }
  // extraction par sweepDag (composantes sans sink : omises — jamais observables)
  const out: ScheduledTask[] = [];
  for (const key of [...byComp.keys()].sort((a, b) => a - b)) {
    const sinkIdxs = byComp.get(key) as number[];
    const taskSinks = sinkIdxs.map((s) => sinks[s] as SinkSpec);
    const swept = sweepDag(nodes, taskSinks);
    out.push({
      id: key,
      sinkIdxs,
      dag: { nodes: swept.nodes, sinks: swept.sinks, memPlan: planMemory(swept.nodes, swept.sinks) },
      remap: swept.remap,
      cost: costOfDag({ nodes: swept.nodes, sinks: swept.sinks }),
    });
  }
  return out;
}

/** le plan d'assignation : levels[][] général (v1 batch = 1 niveau, les tâches sont
 * indépendantes) ; assignment[i] = worker de la tâche i ; perWorker = charge (cu). */
export interface SchedulePlan {
  assignment: number[];
  levels: number[][];
  makespan: number;
  perWorker: number[];
}

/** MW-3 (clause budget lang §7.3) : dégradation DÉTERMINISTE au budget agrégé — si
 * Σ coûts > budget, les tâches de PRIORITÉ basse sont DÉFÉRÉES (jamais tuées : la
 * couche produit les replanifie) jusqu'à tenir le budget. Ordre d'exclusion TOTAL :
 * priorité ASC (fournie par l'hôte, jamais dérivée des données) puis coût DESC (à
 * priorité égale, déférer la plus grosse libère le plus) puis index ASC. Une tâche
 * seule au-dessus du budget est déférée aussi (le budget est un contrat dur). Total :
 * budget non-fini = illimité (rien de déféré) ; coûts non-finis traités 0. */
export function degradeToBudget(costs: readonly number[], priorities: readonly number[], budgetCu: number): { included: number[]; deferred: number[] } {
  const K = costs.length;
  const cost = (i: number): number => (Number.isFinite(costs[i] as number) ? Math.max(0, costs[i] as number) : 0);
  const prio = (i: number): number => (Number.isFinite(priorities[i] as number) ? (priorities[i] as number) : 0);
  const all = Array.from({ length: K }, (_, i) => i);
  if (!Number.isFinite(budgetCu)) return { included: all, deferred: [] };
  const budget = Math.max(0, budgetCu);
  let total = 0;
  for (let i = 0; i < K; i++) total += cost(i);
  if (total <= budget) return { included: all, deferred: [] };
  const order = [...all].sort((a, b) => {
    const pa = prio(a), pb = prio(b);
    if (pa !== pb) return pa - pb;
    const ca = cost(a), cb = cost(b);
    if (ca !== cb) return cb - ca;
    return a - b;
  });
  const deferredSet = new Set<number>();
  for (const i of order) {
    if (total <= budget) break;
    if (cost(i) === 0) continue; // déférer une tâche gratuite ne libère RIEN — jamais exclue
    deferredSet.add(i);
    total -= cost(i);
  }
  return {
    included: all.filter((i) => !deferredSet.has(i)),
    deferred: [...deferredSet].sort((a, b) => a - b),
  };
}

/** LPT (Longest Processing Time first) déterministe — SOTA pour des tâches
 * indépendantes sur workers identiques (4/3-approx du makespan optimal, Graham 1969) :
 * coûts décroissants (tie-break : index croissant), chaque tâche au worker le moins
 * chargé (tie-break : index de worker croissant). Total : nWorkers clampé ≥ 1, coûts
 * non-finis traités comme 0 (le modèle M3a ne les produit plus — belt). */
export function planSchedule(costs: readonly number[], nWorkers: number): SchedulePlan {
  const N = Math.max(1, Math.floor(Number.isFinite(nWorkers) ? nWorkers : 1));
  const K = costs.length;
  const order = Array.from({ length: K }, (_, i) => i).sort((a, b) => {
    const ca = Number.isFinite(costs[a] as number) ? (costs[a] as number) : 0;
    const cb = Number.isFinite(costs[b] as number) ? (costs[b] as number) : 0;
    return ca !== cb ? cb - ca : a - b;
  });
  const assignment = new Array<number>(K).fill(0);
  const perWorker = new Array<number>(N).fill(0);
  for (const t of order) {
    let w = 0;
    for (let i = 1; i < N; i++) if ((perWorker[i] as number) < (perWorker[w] as number)) w = i;
    assignment[t] = w;
    perWorker[w] = (perWorker[w] as number) + (Number.isFinite(costs[t] as number) ? (costs[t] as number) : 0);
  }
  return {
    assignment,
    levels: [Array.from({ length: K }, (_, i) => i)],
    makespan: perWorker.reduce((m, x) => Math.max(m, x), 0),
    perWorker,
  };
}
