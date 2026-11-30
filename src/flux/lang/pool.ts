// src/flux/lang/pool.ts — MW-1 (design §10.4) : le POOL d'instances par worker — la
// POLITIQUE pure (affinité, éviction, budgets). Le pool ne fabrique ni ne détruit
// AUCUNE instance : il stocke des handles OPAQUES, DÉCIDE qui vit où, et rend à
// l'appelant la liste de ce qu'il doit disposer. Zéro effet, zéro horloge (l'époque
// LRU est un compteur LOGIQUE d'accès — le déterminisme du contrat lang §7.3 :
// « politique de dégradation déterministe, jamais data-dépendante »).
//
// Affinité STABLE tâche→worker : la première assignation suit le plan (LPT MW-0), les
// suivantes retrouvent le worker MÉMORISÉ même si le plan a changé — l'ÉTAT du module
// (rings, carries) vit dans ce worker ; le déplacer exigerait un re-warmup (M5). Une
// migration est donc toujours EXPLICITE : drop() puis nouvelle assignation.
//
// Éviction déterministe, dans cet ordre TOTAL : priorité ASC (basse priorité évincée
// d'abord — la priorité est fournie par l'hôte, jamais dérivée des données), puis
// époque ASC (LRU logique), puis taskKey lexicographique (départage ultime). Une
// entrée dont l'empreinte seule dépasse le budget est REJETÉE proprement (l'appelant
// instancie jetable) — jamais une éviction en cascade pour un locataire impossible.
//
// CONTRATS D'APPELANT (findings pass-1) :
// • PARAMS À CHAQUE HIT : reset() PRÉSERVE les cellules de params (design M5) — une
//   instance ré-acquise porte le résidu setParams de la session précédente. L'appelant
//   DOIT setParams(knobs de SA tâche) à chaque hit avant reset()/run() (le motif du
//   résidu de sweep M3, à l'échelle du pool). Jamais reset() sur un handle en
//   continuation LIVE (l'état sériel serait détruit) — contrat du scheduler MW-2.
// • LA CLÉ APPARTIENT À L'APPELANT : le pool ne dérive rien — deux tâches distinctes
//   sous la même clé = remplacement silencieux (l'ancien handle rendu dans replaced).
// • EMPREINTE RÉELLE EXIGÉE : footprint ≤ 0 est REJETÉ (no-store) — un module pèse
//   ≥ 64 Ko (1 page wasm) ; une empreinte nulle mentirait aux budgets et accumulerait
//   des handles zombies invisibles à l'éviction.

export interface PoolEntry<H> {
  taskKey: string;
  worker: number;
  handle: H;
  footprint: number;
  priority: number;
  /** époque LOGIQUE du dernier accès (compteur d'opérations, pas une horloge). */
  epoch: number;
}

export interface PoolOpts {
  workers: number;
  /** budget d'empreinte par worker (octets) — non-fini ⇒ illimité. */
  budgetPerWorker?: number;
  /** budget agrégé tous workers (octets) — non-fini ⇒ illimité. */
  budgetTotal?: number;
}

export interface PutResult<H> {
  /** entrées évincées pour loger la nouvelle — à DISPOSER par l'appelant. */
  evicted: PoolEntry<H>[];
  /** l'ancienne entrée si la clé existait (remplacement) — à disposer aussi. */
  replaced: PoolEntry<H> | null;
  /** true si l'entrée ne PEUT pas tenir (empreinte seule > budget) — rien n'est logé, rien n'est
   * évincé POUR FAIRE DE LA PLACE (evicted=[]) ; l'appelant exécute en jetable. NB : une entrée
   * MÊME-CLÉ pré-existante est tout de même supersédée et rendue dans `replaced` (à disposer) —
   * « évincer » (faire de la place) ≠ « remplacer » (même-clé) dans le vocabulaire du pool. */
  rejected: boolean;
}

export class InstancePool<H> {
  private readonly workers: number;
  private readonly perBudget: number;
  private readonly totalBudget: number;
  private readonly entries = new Map<string, PoolEntry<H>>();
  private readonly affinity = new Map<string, number>();
  private readonly load: number[];
  private totalLoad = 0;
  private clock = 0;

  constructor(opts: PoolOpts) {
    this.workers = Math.max(1, Math.floor(Number.isFinite(opts.workers) ? opts.workers : 1));
    // budget fini → clampé ≥ 0 (négatif = capacité NULLE explicite, pas illimité) ;
    // non-fini/absent → illimité
    this.perBudget = Number.isFinite(opts.budgetPerWorker as number) ? Math.max(0, opts.budgetPerWorker as number) : Infinity;
    this.totalBudget = Number.isFinite(opts.budgetTotal as number) ? Math.max(0, opts.budgetTotal as number) : Infinity;
    this.load = new Array<number>(this.workers).fill(0);
  }

  /** le worker de la tâche : MÉMORISÉ (sticky) sinon celui du plan (et mémorise). Un
   * plannedWorker hors bornes est clampé dans [0, workers). */
  assignWorker(taskKey: string, plannedWorker: number): number {
    const known = this.affinity.get(taskKey);
    if (known !== undefined) return known;
    const w = Math.min(this.workers - 1, Math.max(0, Math.floor(Number.isFinite(plannedWorker) ? plannedWorker : 0)));
    this.affinity.set(taskKey, w);
    return w;
  }

  /** hit → l'entrée (époque LRU rafraîchie) ; miss → null. */
  get(taskKey: string): PoolEntry<H> | null {
    const e = this.entries.get(taskKey);
    if (!e) return null;
    e.epoch = ++this.clock;
    return e;
  }

  /** loge une instance au worker AFFINE de la tâche (assignWorker d'abord si besoin —
   * ici plannedWorker ne sert qu'aux clés jamais vues). Évince le nécessaire (jamais
   * l'entrée insérée), dans l'ordre total documenté. */
  put(taskKey: string, handle: H, footprint: number, priority: number, plannedWorker = 0): PutResult<H> {
    const fp = Number.isFinite(footprint) ? footprint : 0;
    const pr = Number.isFinite(priority) ? priority : 0;
    const w = this.assignWorker(taskKey, plannedWorker);
    const replaced = this.entries.get(taskKey) ?? null;
    if (replaced) this.remove(replaced);
    if (fp <= 0 || fp > this.perBudget || fp > this.totalBudget) {
      // l'entrée seule ne tiendra jamais : rejet propre, rien d'évincé pour rien
      return { evicted: [], replaced, rejected: true };
    }
    const evicted: PoolEntry<H>[] = [];
    // candidats à l'éviction : ordre TOTAL priorité ASC, époque ASC, clé lexico
    const order = (a: PoolEntry<H>, b: PoolEntry<H>): number =>
      a.priority !== b.priority ? a.priority - b.priority
        : a.epoch !== b.epoch ? a.epoch - b.epoch
          : a.taskKey < b.taskKey ? -1 : 1;
    const evictUntil = (fits: () => boolean, scope: (e: PoolEntry<H>) => boolean): boolean => {
      while (!fits()) {
        let victim: PoolEntry<H> | null = null;
        for (const e of this.entries.values()) {
          if (!scope(e)) continue;
          if (victim === null || order(e, victim) < 0) victim = e;
        }
        if (!victim) return false; // plus rien à évincer dans le périmètre
        this.remove(victim);
        evicted.push(victim);
      }
      return true;
    };
    evictUntil(() => (this.load[w] as number) + fp <= this.perBudget, (e) => e.worker === w);
    evictUntil(() => this.totalLoad + fp <= this.totalBudget, () => true);
    const entry: PoolEntry<H> = { taskKey, worker: w, handle, footprint: fp, priority: pr, epoch: ++this.clock };
    this.entries.set(taskKey, entry);
    this.load[w] = (this.load[w] as number) + fp;
    this.totalLoad += fp;
    return { evicted, replaced, rejected: false };
  }

  /** invalidation explicite (recompile, migration) — rend l'entrée à disposer.
   * L'AFFINITÉ est libérée même sans entrée logée (plan assigné jamais instancié :
   * le re-routage doit rester possible). */
  drop(taskKey: string): PoolEntry<H> | null {
    this.affinity.delete(taskKey); // une migration redevient possible
    const e = this.entries.get(taskKey);
    if (!e) return null;
    this.remove(e);
    return e;
  }

  stats(): { perWorker: number[]; total: number; entries: number } {
    return { perWorker: [...this.load], total: this.totalLoad, entries: this.entries.size };
  }

  private remove(e: PoolEntry<H>): void {
    this.entries.delete(e.taskKey);
    this.load[e.worker] = (this.load[e.worker] as number) - e.footprint;
    this.totalLoad -= e.footprint;
  }
}
