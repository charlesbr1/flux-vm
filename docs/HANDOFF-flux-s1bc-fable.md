# HANDOFF — Flux sprint S1, étapes S1b + S1c (agent Fable)

Point de reprise pour un agent qui implémente **S1b (entrée browser du worker MW)** puis
**S1c (flotte browser)**. Design normatif : `docs/DESIGN-flux-optimizer.md` §10.5 (à lire en
entier — il est précis). Contexte sprint : `docs/SPRINT-flux-completion.md`. État global de
l'optimiseur/MW : `docs/HANDOFF-flux-optimizer-m0-m1.md` + la mémoire.

## Où on en est (état vérifié)

- **Worktree** : `flux-lang` seul → `<worktree>/m0trading-fluxlang`, branche
  `flux-lang`. JAMAIS éditer game-draft directement, JAMAIS `git stash`.
- **HEAD** = `1d4ddb0b`. Le worktree a été SYNCHRONISÉ avec game-draft : le F3 (P6) a
  relocalisé `flux/` → **`src/flux/`** (nouveau layout, tous les chemins ci-dessous en `src/`).
- **Baseline VERTE** (capturée à l'exit réel) : `npm run test:flux` **495/0 exit 0** ·
  `npm run typecheck` **0** · `npm run lint:layers` **428 modules, 0 upward** ·
  Playwright flux **15/15** (`tests/chart/flux-browser-compile.spec.mjs` +
  `tests/chart/chart-flux-indicator.spec.mjs`, chromium-desktop).
- **S1a est FAIT** (commits `17bc37ef` + `1d4ddb0b`). Le cœur partagé existe.

### Le cœur partagé déjà livré — `src/flux/lang/mw-core.ts` (T-lang, browser-safe)

C'est ce que S1b ET S1c consomment. Clôture d'imports transitive PROUVÉE sans `node:*`
(13 modules, seul bare = `@lezer/common`). Exports :

```ts
export interface RunMsg { kind: 'run'; batchId: number; taskId: number; bytes: Uint8Array;
  meta: CompiledMeta; knobs: Array<[number, number]> | null; sab: SharedArrayBuffer;
  bars: number; progress: SharedArrayBuffer; delayMs: number; }
export interface DoneMsg { kind: 'done'; batchId: number; taskId: number;
  columns?: ArrayBuffer[][]; error?: string }
export interface RunResult { msg: DoneMsg; transfer: ArrayBuffer[]; }

// Handler PUR RunMsg→DoneMsg. Ne poste RIEN : rend {msg, transfer}. TOTAL (attrape tout).
export function runTask(msg: RunMsg): RunResult;

// Builder SAB des 6 colonnes hôtes (bit-exact). Browser-safe. Appelé par LES DEUX flottes.
export function hostColumnsToSab(data: BarData): { sab: SharedArrayBuffer; bars: number };
```

- `src/flux/lang/mw-worker.ts` = l'entrée **node** (parentPort), déjà réduite à un wrapper
  mince qui délègue à `runTask`. **Le modèle mot-pour-mot de S1b, côté node.**
- `src/flux/lang/workers.ts` = la **flotte node** (`spawnFleet`), qui définit l'interface
  `Fleet` + `FleetTask` + `FleetResult`. **Le modèle de S1c, côté node.** Elle importe
  déjà `runTask`/`hostColumnsToSab`/types de mw-core.

## Périmètre de CE handoff : S1b + S1c UNIQUEMENT

Ne PAS toucher : S1d (build.mjs), S1e (flux-service acquireSet), S1f (en-têtes xmit + CI
Playwright). Ils viennent après (owner). Tu écris **2 fichiers neufs** + leurs tests :
- `src/flux/display/mw-worker-browser.ts` (S1b)
- `src/flux/display/mw-fleet-browser.ts` (S1c)
- `src/flux/display/mw-fleet-browser.test.mjs` (tests node du plumbing, cf. §Tests)

---

## S1b — `src/flux/display/mw-worker-browser.ts`

**Miroir de `mw-worker.ts` (node) sur le transport Web Worker.** Copie le pattern PROUVÉ de
`src/flux/display/flux-compiler-worker.ts` : handler `self.onmessage` posé SYNCHRONEMENT
(avant le dynamic import du cœur), bufferise jusqu'à ce que le cœur soit chargé, `catch` →
dégradation transitoire. Notre cœur n'a PAS de TLA lourd (binaryen ne vit que sur le main),
mais le buffer reste la défense contre la classe « premier message perdu » (le dynamic import
est asynchrone ; un `run` posté avant sa résolution serait sinon perdu).

Squelette de référence (à VÉRIFIER + tester — commentaires FR comme tout le sous-système flux) :

```ts
// src/flux/display/mw-worker-browser.ts — S1b (design §10.5) : l'ENTRÉE BROWSER du worker MW.
// Miroir de src/flux/lang/mw-worker.ts (node) sur le transport Web Worker. Handler self.onmessage
// posé SYNC (avant le dynamic import du cœur), buffer jusqu'au chargement, puis délègue au cœur
// PARTAGÉ mw-core.runTask (le MÊME que node). Buffer = défense « premier message perdu » (le
// dynamic import est async). Bundle AUTO-CONTENU (TIER_A_WORKERS, S1d) : es2020, graphe SANS
// binaryen ni node:* — chargé par new Worker(url,{type:'module'}) derrière crossOriginIsolated.
import type { RunMsg, DoneMsg } from '../lang/mw-core.ts';

declare const self: { onmessage: ((e: MessageEvent<RunMsg>) => void) | null;
  postMessage(msg: DoneMsg, transfer?: Transferable[]): void } | undefined;
if (typeof self !== 'undefined' && typeof (self as { postMessage?: unknown }).postMessage === 'function') {
  const S = self as NonNullable<typeof self>;
  const pending: RunMsg[] = [];
  let dispatch: ((msg: RunMsg) => void) | null = null;
  // handler posé IMMÉDIATEMENT (sync) — bufferise jusqu'au chargement du cœur
  S.onmessage = (e) => { const msg = e.data; if (!msg || msg.kind !== 'run') return;
    if (dispatch) dispatch(msg); else pending.push(msg); };
  const drain = () => { for (const msg of pending) dispatch!(msg); pending.length = 0; };
  void import('../lang/mw-core.ts').then((m) => {
    dispatch = (msg) => { const r = m.runTask(msg); S.postMessage(r.msg, r.transfer); };
    drain();
  }).catch(() => {
    // cœur introuvable / instanciation impossible : DÉGRADATION SILENCIEUSE — done{error} (la
    // flotte rejette → le service retombe sur mergé-mono, l'utilisateur ne voit rien) au lieu d'un
    // rejet non-géré ou d'un HANG (buffer jamais drainé). dispatch posé ⇒ les futurs run répondent.
    dispatch = (msg) => S.postMessage({ kind: 'done', batchId: msg.batchId, taskId: msg.taskId,
      error: 'cœur MW indisponible (chargement échoué)' });
    drain();
  });
}
```

Note : sous `node --test`, `typeof self === 'undefined'` ⇒ le bloc est inerte (comme
flux-compiler-worker). Le transport browser réel se prouve en S1f (Playwright).

---

## S1c — `src/flux/display/mw-fleet-browser.ts`

Implémente **la MÊME interface `Fleet`** que `workers.ts` (importe `Fleet`, `FleetTask`,
`FleetResult` en **`import type`** — effacés au build, ZÉRO couplage runtime à workers.ts et
donc à son `import('node:worker_threads')`). Importe `hostColumnsToSab` (VALEUR) et
`RunMsg`/`DoneMsg` depuis **mw-core** (browser-safe). Adapte `spawnFleet` de workers.ts en
appliquant les deltas d'API ci-dessous.

### Deltas node → browser (la substance de S1c)

| Aspect | node worker_threads (workers.ts) | browser Web Worker (à écrire) |
|---|---|---|
| construire | `new Worker(url)` | `new Worker(url, { type: 'module' })` ⚠ requis |
| recevoir | `w.on('message', fn)` | `w.onmessage = (e) => fn(e.data)` |
| erreur | `w.on('error', fn)` | `w.onerror = (e) => fn(...)` |
| **exit** | `w.on('exit', code=>…)` | **AUCUN** — pas d'événement exit |
| **id** | `w.threadId` (`-1` = mort) | **AUCUN** — pas de threadId |
| terminer | `await w.terminate()` (async) | `w.terminate()` (SYNC, void) |
| poster | `w.postMessage(msg, transferList)` | `w.postMessage(msg, transfer)` |
| détacher | `w.off('message', fn)` | `w.onmessage = null` (ou removeEventListener) |

Précédent d'instanciation dans le repo : `src/flux/display/flux-service.ts:174`
(`new Worker(url, { type: 'module' })`), URL par défaut `new URL('./flux-compiler-worker.ts',
import.meta.url)` (:301), et ⚠ `new Worker` peut **JETER** (pas seulement échouer) — l'envelopper.

### Le modèle de danger (à prouver browser-side)

Un Web Worker ne meurt JAMAIS en silence :
- exception non-catchée → `onerror` → **reject nommé du lot** (comme `onErr` de workers.ts) ;
- trap wasm → attrapée in-worker (runTask est TOTAL) → `done{error}`.

Le SEUL hazard restant = **tâche PENDUE** (ni throw ni réponse). Réponse = **timeout de lot**.

### La politique de timeout (le cœur neuf de S1c)

`batchTimeoutMs` est **fourni par l'appelant** (le service le dérive de `costOfDag×bars` avec
une marge généreuse — S1e). À l'expiration d'un lot :
1. **reject nommé** (« lot expiré après {batchTimeoutMs} ms ») ;
2. **terminate + respawn de TOUS les workers** de la flotte (l'état est perdu ; c'est OK — les
   tâches sont PURES) ;
3. l'**époque `batchId`** avale tout `done` tardif (d'un worker qu'on vient de remplacer) —
   exactement comme le garde d'époque de workers.ts ;
4. `runBatch({retries})` **rejoue le lot** : la pureté rend le rejeu **byte-identique** (même
   loi que MW-3, workers.ts). Annuler le timer quand le lot settle normalement.

`killWorker(i)` = `w.terminate()` (sync) + `new Worker(...)` (pas d'await). Pas de threadId à
tester : le respawn au timeout est GLOBAL (tous), pas ciblé-sur-les-morts comme en node.

### Hérité VERBATIM de workers.ts (ne PAS réinventer)

Un-lot-à-la-fois (un 2e `runBatch` en vol rejette) · préconditions (taskIds uniques,
assignment finie) · époque `batchId` dans chaque message · garde **done DUPLIQUÉ** et
**done INCONNU** ignorés (`doneIds`/`validIds`) · `dispose()` pose `disposed` et rejette le lot
en vol · `runBatch` rejoue seulement sur mort de worker (les erreurs de tâche/contrat sont
déterministes). Lis `src/flux/lang/workers.ts` en entier : `runOnce`, `runBatch`, `dispose`,
`killWorker`, le mutex de maintenance `serialized`.

### Seam de testabilité (OBLIGATOIRE pour prouver le plumbing en node)

On ne peut pas spawner de vrai Web Worker sous `node --test`. Rends donc le constructeur de
Worker **injectable** pour que les tests passent un MOCK déterministe :

```ts
export interface BrowserWorkerLike { onmessage: ((e: { data: DoneMsg }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  postMessage(msg: RunMsg, transfer?: Transferable[]): void; terminate(): void; }
export interface SpawnBrowserOpts { batchTimeoutMs: number;
  WorkerCtor?: new (url: URL | string, o?: { type: 'module' }) => BrowserWorkerLike;
  workerUrl?: URL | string; }
export function spawnFleetBrowser(workers: number, opts: SpawnBrowserOpts): Fleet; // MÊME interface Fleet
```

Défaut `WorkerCtor` = le `Worker` global réel ; `workerUrl` défaut =
`new URL('./mw-worker-browser.ts', import.meta.url)`. (Note : `spawnFleetBrowser` peut être
SYNCHRONE — pas d'`import('node:worker_threads')` à await, contrairement au node.)

---

## Stratégie de TEST (rigueur owner : « les tests sont la preuve »)

`src/flux/display/mw-fleet-browser.test.mjs` (capté par le glob `test:flux`), avec un **mock
Worker** qui exécute `runTask` du vrai cœur pour rester byte-exact :

- **1≡N byte-exact** : un set mergé M2 exécuté (a) mock N=1 vs (b) mock N=2/4/8 × ordres de
  complétion permutés seedés → colonnes par sink **BigUint64-égales** (payloads NaN compris).
  Réutilise un corpus/générateur du harnais MW-0 (`scheduler.test.mjs`) si dispo.
- **timeout** : un mock qui NE répond jamais pour une tâche → le lot rejette « expiré », TOUS
  les workers sont terminate+respawn, un `done` tardif forgé (époque périmée) est ignoré, et
  `{retries:1}` rejoue et réussit byte-identique.
- **plumbing** (verbatim des attentes workers.ts) : done DUPLIQUÉ ignoré · done INCONNU ignoré ·
  2e runBatch en vol rejette · taskId dupliqué / assignment non-finie rejettent · `dispose()`
  rejette le lot en vol (⚠ le reject de dispose est **SYNCHRONE** : attacher `assert.rejects`
  AVANT le `dispose()`, sinon `node --test` compte l'unhandledRejection en échec) · double
  dispose idempotent · `killWorker` remplace le worker.
- **S1b** : test node OPTIONNEL via `globalThis.self` mocké (happy-path : poser un fake self,
  importer le module, `self.onmessage({data: runMsg})`, asserter le `done`). Le buffer +
  transport réels sont prouvés en S1f (Playwright) — le shim reproduit le pattern déjà prouvé
  de flux-compiler-worker. NE PAS mocker l'input browser réel autrement qu'en S1f.

Le vrai 1≡N BROWSER (Web Workers réels sous crossOriginIsolated) + le fallback N=1 = **S1f**
(Playwright, pas ton périmètre).

## Gate canonique (TOUJOURS capter l'exit RÉEL)

```
npm run test:flux      # doit rester 0-fail (le compte MONTE avec tes nouveaux tests) ; exit réel
npm run typecheck      # tsc 0
npm run lint:layers    # 0 upward (le compte de modules monte)
```
⚠ **JAMAIS `node --test | grep` nu** — un commit est parti rouge comme ça (le pipe masque
l'exit). Capturer `> log 2>&1; EXIT=$?`. macOS n'a pas `timeout` ; zsh : `$pipestatus[1]`.
Scratchpad de travail/mutations HORS repo. Ne lance PAS `npm run build`/Playwright (S1d/S1f).

## Conventions owner (verbatim, non négociables)

- Worktree `flux-lang` SEUL ; jamais éditer game-draft ; jamais `git stash`.
- Commits **granulaires FR**, `git add` **ciblé** (jamais `-A`) ; un commit par étape logique
  (S1b, S1c, tests) — chacun gate-vert AVANT commit.
- **Code commenté en FR** (tout le sous-système flux l'est — lire comme le code environnant) ;
  les docs de design restent EN.
- **Fix-now** (différer = bloqueur RÉEL nommé ; typos = fix immédiat). **Audit deferred après
  CHAQUE passe** : se poser « pas de deferred ? » + inventaire (documenté-au-lieu-de-corrigé /
  stubs-TODO / dead-code).
- **PAS de deploy. PAS de merge** vers game-draft — chaque merge = GO owner explicite.
- Les **revues 2-CLEAN** de S1 se font en BATCH après S1a→f (décision owner) — tu n'as pas à
  lancer le streak 2-CLEAN, mais livre chaque étape gate-verte + audit-deferred propre.

## Ordre suggéré

1. Lire DESIGN §10.5 + `mw-worker.ts` + `workers.ts` + `flux-compiler-worker.ts` en entier.
2. S1b : écrire `mw-worker-browser.ts` → tsc + layers verts → commit.
3. S1c : écrire `mw-fleet-browser.ts` (deltas + timeout + seam) → tsc + layers verts.
4. Tests : `mw-fleet-browser.test.mjs` (1≡N + timeout + plumbing) → `test:flux` 0-fail → commit.
5. Audit deferred final ; signaler l'état (gates + ce qui reste : S1d/e/f) pour la reprise owner.
