# HANDOFF — Flux sprint S1, étape S1e (agent Fable) : activation service de la flotte

Point de reprise pour un agent qui implémente **S1e** : câbler la FLOTTE browser dans le service
Flux (`acquireSet`) derrière un seuil de coût, avec recomposition par sink et fallback mergé-mono.
Design normatif : `docs/DESIGN-flux-optimizer.md` §10.1-§10.5. C'est **le plus gros morceau de S1**
(nouveau mode de compile worker + pipeline DAG main-thread + branche flotte + tests).

## Où on en est (état vérifié)

- **Worktree** : `flux-lang` SEUL → `<worktree>/m0trading-fluxlang`, branche `flux-lang`,
  **HEAD `f17e9124`**. JAMAIS éditer game-draft, JAMAIS `git stash`.
- **S1a-d FAITS** : cœur `src/flux/lang/mw-core.ts` (`runTask` + `hostColumnsToSab` + protocole) ·
  entrée browser `src/flux/display/mw-worker-browser.ts` · **flotte `src/flux/display/mw-fleet-browser.ts`**
  (`spawnFleetBrowser(workers, {batchTimeoutMs, WorkerCtor?, workerUrl?}) → Fleet`) + son harnais ·
  build câblé (worker hashé + precache-exclu).
- **Baseline VERTE** (exits réels) : `npm run test:flux` **504/0** · `npm run typecheck` **0** ·
  `npm run typecheck:worker` **0** · `npm run lint:layers` **430/0** · `npm run build` **0** (7 checks).

## Périmètre S1e (PAS S1f)

Livrables :
1. `src/flux/display/flux-compile-impl.ts` — **nouveau mode compile PARTITIONNÉ** (worker).
2. `src/flux/display/flux-service.ts` — pipeline DAG main-thread + branche flotte dans `acquireSet`.
3. `src/flux/lang/limits.ts` — la constante de seuil `THRESHOLD_CU` (documentée).
4. Tests (`src/flux/display/flux-service.test.mjs` — le fichier existe déjà, ÉTENDS-le) : **1≡N =
   flotte ≡ mergé-mono byte-exact**, fallback, seuil, threading des knobs.

**HORS périmètre (follow-up NOMMÉ, pas correctness)** : `InstancePool` (MW-1, `pool.ts`) = réutilisation
d'instances par worker (affinité sticky). Le PREMIER JET ré-instancie à chaque tick (correct, 1≡N
prouvé) ; l'affinité/réutilisation = phase perf ultérieure (la politique `pool.ts` existe déjà ; son
câblage dans le worker = un cache d'instances par tâche = phase-2). Signale-le, ne le bâtis pas
maintenant SAUF si tu finis tôt.

## L'architecture (validée : le pipeline main-thread est 100% binaryen-free)

```
flux-service (MAIN thread, browser-safe — sourceToDag/mergeDags/costOfDag/partitionTasks/planSchedule
              n'ont AUCUN binaryen ; seul compileDagWasm en a → worker) :

  sourceToDag×N (indicator.ts) → mergeDags (opt.ts) → merged DAG → costOfDag(merged) (cost.ts)
   └─ DÉCISION : crossOriginIsolated && hardwareConcurrency>1 && costOfDag(merged)×bars > THRESHOLD_CU ?
        NON → mergé-mono (le chemin ACTUEL de kickSet/runShared — c'est le fallback N=1 automatique)
        OUI → worker {set, partition:true} ⇒ [{bytes, meta, sinkIdxs, cost, knobs}] par TÂCHE + slices
              → planSchedule(costs, workers) → assignment          (scheduler.ts)
              → spawnFleetBrowser(workers, {batchTimeoutMs}) → runBatch(tâches, assignment, data)
              → recompose : colonnes par tâche → sinks du dag mergé (via sinkIdxs) → membre (via slices)
              → memoïse par TICK (comme runShared) ; runnerFor(i) sert la tranche du membre i
              → TOUTE erreur flotte ⇒ fallback mergé-mono du tick (bruyant en stats, silencieux user)
```

Le `batchTimeoutMs` : dérivé de `costOfDag(merged) × bars` avec une marge GÉNÉREUSE (ex. ×20 + plancher
de quelques centaines de ms) — documente ta formule.

## Pièce 1 — mode compile PARTITIONNÉ (`flux-compile-impl.ts`)

Le worker connaît 2 modes (`handleCompile`) : single (`{source}`) et set (`{set}` → `compileMergedDagWasm`,
un module + `slices`). AJOUTE un 3ᵉ : `{set, partition:true}`.

- **Requête** : `FluxCompileRequest` gagne `partition?: boolean` (avec `set`).
- **Handler** `handleCompileSetPartitioned(reqId, req)` — la RECETTE est déjà écrite et prouvée dans
  `src/flux/display/mw-fleet-browser.test.mjs` (fonction `prepareTasks`) : `sourceToDag` chaque membre
  → `mergeDags(dags)` → `optimizeDag` (garder O0 si `failed`/`!changed`) → `partitionTasks(merged)` →
  pour CHAQUE tâche `compileDagWasm(task.dag, {capacity})` (gate I7 par tâche, BLOQUANTE) → renvoyer
  le tableau. Calcule aussi les `slices` par MEMBRE (comme `handleCompileSet` : `sinkStart`/`sinkCount`
  sur les sinks du dag mergé) et le mapping tâche→sinks-mergés (`task.sinkIdxs`).
- **Threading des KNOBS (le point subtil)** : chaque membre a ses `inputs` (id de nœud input → valeur)
  dans le dag SOURCE. `mergeDags` remappe les ids ; `partitionTasks` donne à chaque tâche un `remap`
  (id du dag mergé → id local du sous-dag, cf. `scheduler.ts:61`). Compose : input membre → id mergé
  (remap M2) → id local tâche (task.remap) ⇒ les `knobs` PAR TÂCHE (`[[idLocal, valeur]]`). Fais-le
  DANS LE WORKER (il a les remaps) et renvoie `knobs` prêts par tâche. Preuve requise : un set avec
  `input(...)` overridé donne un résultat flotte byte-exact au mergé-mono (test).
- **Réponse** : `FluxCompileResponse` gagne `tasks?: Array<{ bytes: ArrayBuffer; meta: CompiledMeta;
  sinkIdxs: number[]; cost: number; knobs: Array<[number,number]> }>` (+ garder `slices` par membre).
  Chaque `bytes` = un ArrayBuffer transférable (même détachement que le mode set). Un membre/tâche qui
  ne compile pas nomme son index (totalité, comme les autres modes).
- **Gate** : chaque tâche passe la gate I7 de `compileDagWasm` (interp≡wasm). Le 1≡N (flotte ≡
  mergé-mono) est prouvé côté SERVICE (test). Ne JAMAIS expédier d'octets sous gate échouée.

## Pièce 2 — branche flotte dans `flux-service.ts`

`flux-service` est aujourd'hui TRANSPORT-ONLY (il n'importe pas le pipeline lang). Ajoute les imports
main-thread (TOUS binaryen-free) : `sourceToDag` (indicator.ts), `mergeDags`/`optimizeDag` (opt.ts),
`costOfDag` (cost.ts), `partitionTasks`/`planSchedule` (scheduler.ts), `spawnFleetBrowser` +
`FleetTask` (mw-fleet-browser.ts). `ScheduledTask = {id, sinkIdxs, dag, remap, cost}` ;
`SchedulePlan = {assignment, levels, makespan}`.

- **Détection de capacité INJECTABLE (indispensable pour tester en node)** : n'appelle pas
  `crossOriginIsolated`/`navigator` en dur. Ajoute à `FluxServiceOpts` un hook, ex.
  `fleet?: { enabled: boolean; workers: number; batchTimeoutMs?: number; WorkerCtor?: … } | (() => …)`,
  défaut = sonde réelle (`globalThis.crossOriginIsolated === true && navigator.hardwareConcurrency > 1`).
  Les tests injectent `{enabled:true, workers:4, WorkerCtor: mockHive.Ctor}` pour FORCER la flotte.
- **Le chemin** : dans `acquireSet` (ou un helper que `kickSet`/`runShared` appellent) : calcule
  `costOfDag(merged)` (parse/merge main-thread) ; si sous le seuil OU flotte désactivée ⇒ le chemin
  ACTUEL (mergé-mono) — NE LE CASSE PAS, c'est le fallback. Si au-dessus ⇒ demande le compile partitionné
  au transport (`{set: …, partition: true}`), `planSchedule`, `spawnFleetBrowser`, `runBatch`, recompose.
- **La recomposition** (mécanique du harnais MW-0, cf. `assertByteExact` du test flotte) : les colonnes
  par TÂCHE → un tableau de colonnes par sink du dag MERGÉ (via `task.sinkIdxs`, chaque sink appartient à
  exactement une tâche) → la tranche du MEMBRE i via `slices[sliceIdxOf[i]]` (le démux existant). Mémoïse
  le run flotte par TICK (`{rev, cols}` sur `WasmRunner`, comme `runShared`) — un seul `runBatch` par tick,
  les N membres lisent leurs tranches.
- **Fallback** : toute erreur de la flotte (`runBatch` rejette : timeout, worker mort, poison) ⇒ retombe
  sur le mergé-mono POUR CE TICK (compte-le en stats — un compteur `fleetFallbacks` — silencieux user).
  Dispose la flotte à `dispose()` du service.
- **Contrat params** : `setParams` à CHAQUE hit (résidu des cellules — contrat pool/M3) ; les `knobs`
  par tâche viennent du compile partitionné (threadés) et repartent dans `FleetTask.knobs`.

## Pièce 3 — le seuil (`limits.ts`)

`export const THRESHOLD_CU = <valeur>;` avec un commentaire de justification (au-dessus de ce coût
agrégé × barres, le dispatch multi-worker amortit son overhead ~µs/tâche ; en-dessous, mergé-mono gagne).
Choisis une valeur DÉFENDABLE (le cost model M3 : 1 cu ≡ 0.22 ns ; une tâche batch 50k barres × 200-2000
cu/barre ≈ 2-20 ms ≫ dispatch — cf. §10.1). Documente le raisonnement, ne devine pas en aveugle.

## Tests (rigueur owner : « les tests sont la preuve ») — `flux-service.test.mjs`

Réutilise le `mkHive` (mock Worker) et la recette `prepareTasks`/`refColumns`/`assertByteExact` du
harnais flotte (`mw-fleet-browser.test.mjs`) — copie/adapte, ne réinvente pas. Prouve :
- **1≡N SERVICE** : service avec flotte FORCÉE (capacité injectée + `WorkerCtor` mock) ⇒ les colonnes
  servies par `runnerFor(i)` sont **byte-exactes** (BigUint64, NaN compris) au mergé-mono, sur plusieurs
  sets × plusieurs membres × workers ∈ {1,2,4,8}.
- **KNOBS threadés** : un set avec `input(...)` overridé ⇒ flotte ≡ mergé-mono byte-exact (prouve le
  threading input→mergé→tâche).
- **fallback** : une flotte qui rejette (mock hangOnce/errorOnce) ⇒ le service SERT quand même les bonnes
  colonnes (via mergé-mono), `stats().fleetFallbacks` incrémenté, zéro throw remontant à l'appelant.
- **seuil** : sous `THRESHOLD_CU` (ou `crossOriginIsolated`=false injecté) ⇒ chemin mergé-mono (aucun
  worker spawné) ; au-dessus + capable ⇒ flotte (workers spawnés).
- **tick partagé** : N membres du même tick ⇒ UN seul `runBatch` (compteur), résultats mutualisés.

## Gate canonique (TOUJOURS l'exit RÉEL)

```
cd <worktree>/m0trading-fluxlang
npm run test:flux > /tmp/tf.log 2>&1; echo "exit=$?"   # part de 504/0, DOIT rester 0-fail
npm run typecheck  ; echo $?                              # 0 (mets tes nouveaux fichiers dans l'include si besoin — c'est une LISTE EXPLICITE)
npm run lint:layers; echo $?                              # 0 upward
npm run build      ; echo $?                              # 0 (7 checks) — le pipeline main-thread entre dans le bundle : vérifie que ça build
```
⚠ **JAMAIS `node --test | grep` nu** (le pipe masque l'exit — un commit est déjà parti rouge comme ça).
⚠ `tsconfig.json` `include` est une **liste explicite** : un nouveau `.ts` non listé N'EST PAS typechecké
(vacueux) — si tu crées un fichier, ajoute-le (ou vérifie qu'un fichier inclus l'importe transitivement).
macOS n'a pas `timeout`. Scratchpad/mutations HORS repo.

## Gotchas payés dans le sang
- Le reject de `dispose()` (flotte) est SYNCHRONE → dans les tests, `assert.rejects` AVANT l'appel.
- `setParams` à CHAQUE hit (les cellules params post-compile portent le résidu du sweep de gate).
- Le contrat host `close` est `Float32Array` ⇒ la clé de tick mutualisé = l'OBJET `cols` du host + `rev`,
  PAS `data.close` (copié en f64 par membre — la mutualisation se défait sinon ; cf. runShared pass-2 MED).
- Un record IDB de set est non-fiable : valide l'invariante des tranches (contiguës-depuis-0, couverture
  exacte) — même doctrine pour tout cache partitionné que tu ajoutes.

## Conventions owner (non négociables)
Worktree `flux-lang` SEUL ; commits granulaires FR, `git add` CIBLÉ jamais `-A`, un commit par étape
gate-verte (worker mode / service branch / seuil / tests) ; code commenté FR, docs EN ; fix-now + audit
deferred après CHAQUE passe ; **PAS de deploy, PAS de merge** vers game-draft ; ne lance PAS Playwright
(S1f). Les revues 2-CLEAN de S1 se font en BATCH après S1a-f (tu livres gate-vert + audit propre, pas le
streak). Au RETOUR, rapporte : fichiers, commits (hash+sujet), gates aux EXITS RÉELS, tests ajoutés, tout
deferred (dont InstancePool si non fait). Ne sur-claime pas — je vérifierai (re-gate + lecture code/tests).

## Ordre suggéré
1. Lire DESIGN §10.1-§10.5 + `mw-fleet-browser.test.mjs` (la recette `prepareTasks`) + `handleCompileSet`
   (flux-compile-impl.ts) + `acquireSet`/`runShared`/`runnerFor` (flux-service.ts) + `scheduler.ts`.
2. Pièce 1 (worker mode partitionné) + un test node direct de `handleCompile({set, partition:true})` →
   gate → commit.
3. Pièce 3 (seuil limits.ts) → commit (ou avec la pièce 2).
4. Pièce 2 (branche service + capacité injectable + recompose + fallback) → gate → commit.
5. Tests service (1≡N ≡ mergé-mono, knobs, fallback, seuil, tick) → `test:flux` 0-fail → commit.
6. Audit deferred (InstancePool nommé) ; rapport de reprise (reste S1f).
