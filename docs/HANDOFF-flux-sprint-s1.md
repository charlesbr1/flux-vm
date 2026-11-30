# HANDOFF — Sprint Flux, S1 : câblage BROWSER du multi-worker

**MàJ 2026-07-06** : worktree SYNCHRONISÉ 2× avec game-draft (F3 P6 : `flux/` → **`src/flux/`**
+ relocations core/audio/intro/chart-ui/mini-htf → src/) ; **S1a-S1d FAITS** — cœur `mw-core.ts`
(`runTask`+protocole+`hostColumnsToSab`) · entrée browser `mw-worker-browser.ts` · flotte
`mw-fleet-browser.ts` (+harnais 9 tests) · build câblé (worker hashé, precache-exclu). Baseline
VERTE : test:flux **504/0** · tsc 0 · tsc:worker 0 · layers 430 · build 0 · Playwright flux 15/15.
**S1e délégué à un agent Fable** → `docs/HANDOFF-flux-s1e-fable.md` (nouveau mode compile
partitionné worker + pipeline DAG main-thread + branche flotte service + recompose + fallback).
RESTE S1f (headers xmit + CI Playwright), puis les revues 2-CLEAN en batch. HEAD = `f17e9124`.
Deferred nommé : `mw-worker.ts` (node) hors programme tsc — décision programme node-lib (owner).

_(Origine, 2026-07-05 :)_ HEAD `flux-lang` = design §10.5 committé (`4125f41a`), impl S1 non
commencée — le point de reprise était S1a. Le sprint complet : `docs/SPRINT-flux-completion.md`
(S1 browser-MW → S2 petites [G color §15 · revue arc #14b+Paren `f67e4621` · bench oisiveté]
→ S3 représentations T1→T4 P&F [LE plus complexe, design READY, WORKTREE DÉDIÉ chart] →
S4 window-aware §7 → S5 builtins intercalés). Le chantier optimiseur §7.1 ENTIER est FINI,
2-CLEAN ×12 jalons, MERGÉ game-draft `fb79d9dc` (re-gaté unit 8144/0-fail). PAS de deploy.

## Le design à exécuter : DESIGN-flux-optimizer.md §10.5 (lis-le en entier, il est précis)

Séquence d'impl (chaque étape : commit granulaire, puis gates) :
- **S1a — le cœur partagé** : extraire de `flux/lang/mw-worker.ts` le handler pur
  RunMsg→DoneMsg vers `flux/lang/mw-core.ts` (T-lang, browser-safe — wasm-run l'est) ;
  `mw-worker.ts` redevient un wrapper mince parentPort ; re-vert `npm run test:flux`
  (les tests workers/scheduler prouvent la non-régression node).
- **S1b — l'entrée browser** : `flux/display/mw-worker-browser.ts` — COPIER le pattern de
  `flux/display/flux-compiler-worker.ts` (handler `self.onmessage` posé SYNC, buffer
  jusqu'au dynamic import du cœur, catch → dégradation transitoire). Notre cœur n'a pas
  de TLA lourd mais le buffer reste la défense contre la classe premier-message-perdu.
- **S1c — la flotte browser** : `flux/display/mw-fleet-browser.ts`, MÊME interface `Fleet`
  (réutiliser les types + `hostColumnsToSab` de `flux/lang/workers.ts` — browser-safe,
  l'import node y est dynamique). Deltas API assumés au design : PAS d'événement 'exit'
  ni threadId (un Web Worker ne meurt pas en silence : uncaught → `onerror` → reject
  nommé ; trap wasm → done{error} in-worker) ; le hazard restant = tâche PENDUE ⇒
  **batchTimeoutMs** (fourni par l'appelant) : à expiration reject nommé + terminate+
  respawn ALL + l'époque batchId avale les done tardifs ; {retries} rejoue (pureté,
  loi MW-3). Un-lot-à-la-fois, préconditions, gardes double/inconnu : verbatim de
  workers.ts. `killWorker` = terminate() sync + new Worker.
- **S1d — build** : build.mjs — le worker dans `TIER_A_WORKERS` (ligne ~178 ; PAS la
  variante _BROWSER : notre graphe n'a NI binaryen NI node:*) ; le module flotte dans
  `WORKER_IMPORTERS` (réécriture du new URL) ; worker PRECACHE-EXCLU.
- **S1e — service** : `flux-service.ts` acquireSet — la branche flotte SEULEMENT si
  `crossOriginIsolated && navigator.hardwareConcurrency > 1 && costOfDag(merged)×bars >
  THRESHOLD_CU` (constante documentée) ; partition MW-0 + LPT + InstancePool (affinité,
  contrats params : setParams à CHAQUE hit) ; recomposition par sink = la mécanique du
  harnais MW-0 (scheduler.test) devient code service ; toute erreur flotte ⇒ fallback
  mergé-mono du tick (bruyant en stats, silencieux user). Le chemin actuel EST le
  fallback N=1 — zéro nouveau mode d'échec sans en-têtes.
- **S1f — en-têtes + CI** : xmit.json `headers: [{name:'cross-origin-opener-policy',
  value:'same-origin', on:'^/chart(\\.html)?$'}, {name:'cross-origin-embedder-policy',
  value:'require-corp', on:'^/chart(\\.html)?$'}]` (support par-chemin CONFIRMÉ, doc
  xmit.co) ; le serveur Playwright avec les en-têtes → une spec prouve
  `crossOriginIsolated===true` + un 1≡N browser réel ; une spec SANS en-têtes prouve le
  fallback N=1 silencieux. Le DEPLOY des en-têtes part avec le câblage (GO owner).
- **Revues 2-CLEAN** après l'impl (streak complet, angles : timeout/late-done, la
  matrice teardown browser, le seuil d'activation, le build réel — `npm run build`
  produit-il le worker hashé ?, la CI headers).

## Pièges connus (payés dans le sang cette session)
- **Jamais `node --test | grep`** sans capturer l'exit RÉEL (`>log 2>&1; EXIT=$?`) —
  un commit est parti rouge comme ça. Gate canonique : `npm run test:flux` (495/0).
- Le reject de dispose() est SYNCHRONE → dans les tests, attacher `assert.rejects`
  AVANT le dispose (fenêtre unhandledRejection comptée en échec par node --test).
- `terminate()` d'un worker en CHARGEMENT de module → exit code 0 (node) : TOUT exit
  mid-lot est anormal. En browser l'équivalent : le timeout de lot couvre.
- Les cellules params post-compile portent le RÉSIDU du sweep de gate ; reset() les
  PRÉSERVE → setParams à CHAQUE session/hit (contrat pool.ts, prouvé chemin PACK).
- macOS n'a pas `timeout` ; zsh : `$pipestatus[1]` pas PIPESTATUS.
- Relecteurs : le compte de tests = le GLOB COMPLET lang+display+pack (495), pas le
  shallow (385) — donner `npm run test:flux` dans les prompts de revue.

## Conventions owner (verbatim, non négociables)
Worktree `flux-lang` seul pour le flux (JAMAIS éditer game-draft direct, jamais stash) ;
commits granulaires FR, stage ciblé jamais -A ; docs/code EN ; revues adversariales
2-CLEAN séquentielles opus, scratchpad HORS repo, mutations via COPIE scratchpad (jamais
git restore sur du non-committé) ; fix-now (différer = bloqueur réel nommé) ; audit
deferred après chaque passe ; MERGE = GO owner explicite ; DEPLOY = jamais sans demande.
