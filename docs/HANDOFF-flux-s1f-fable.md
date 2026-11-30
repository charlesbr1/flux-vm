# HANDOFF — Flux sprint S1, étape S1f (agent Fable) : le run 1≡N flotte-RÉELLE in-browser

Point de reprise pour un agent qui écrit LE test browser le plus complexe de S1 : la flotte
multi-worker Flux tournant avec de VRAIS Web Workers + un VRAI SharedArrayBuffer sous
crossOriginIsolated réel, prouvée **1≡N byte-exact**. Design : `docs/DESIGN-flux-optimizer.md` §10.5.

## Où on en est (état vérifié)
- **Worktree** : `flux-lang` SEUL → `<worktree>/m0trading-fluxlang`, branche `flux-lang`,
  **HEAD `61263087`**. JAMAIS éditer game-draft, JAMAIS `git stash`.
- **S1a-e FAITS + S1f partiel** : cœur/entrée/flotte/build/service tous livrés et gatés. S1f déjà fait :
  en-têtes COOP/COEP dans `xmit.json` (`51f1eca3`) + **`tests/chart/flux-coi.spec.mjs`** (`61263087`,
  **2/2 chromium**) qui PROUVE que `page.route` avec `cross-origin-opener-policy: same-origin` +
  `cross-origin-embedder-policy: require-corp` donne `crossOriginIsolated===true` + SharedArrayBuffer
  instanciable, et que SANS les en-têtes il vaut `false` (le fallback N=1). **RÉUTILISE ce mécanisme.**
- **Baseline VERTE** : `npm run test:flux` 516/0 · tsc 0 · tsc:worker 0 · layers 430 · build 0 ·
  Playwright `tests/chart/flux-coi.spec.mjs` 2/2.

## Le livrable : `tests/chart/flux-coi-fleet.spec.mjs` (SEUL fichier — un nouveau spec)
Prouver, dans un VRAI chromium sous crossOriginIsolated, que la flotte browser produit un résultat
**byte-exact** — N=1 worker ≡ N=4 workers (le 1≡N, avec de vrais Web Workers + vrai SAB). PAS S2+.

## L'approche (rodée — les briques sont TOUTES prouvées)
Tout se passe IN-BROWSER (⚠ un spec Playwright tourne sous le runner node SANS `--experimental-strip-types`
⇒ **N'IMPORTE AUCUN module flux `.ts` dans le spec** — comme `flux-browser-compile.spec.mjs`). Donc :

1. **Setup node (dans le spec)** : bundle `src/flux/display/mw-fleet-browser.ts` via `esbuild`
   (`bundle:true, format:'esm', target:'es2020', platform:'browser'`) → `fleetJs` (self-contained, SANS
   binaryen — la flotte ne compile pas ; l'import `import type` de workers.ts est effacé). Lis les 2
   workers BUNDLÉS de `_dist/src/flux/display/` : `flux-compiler-worker-*.js` (binaryen, pour le compile
   partitionné) et `mw-worker-browser-*.js` (le worker de flotte). ⇒ `npm run build` doit avoir tourné.
2. **page.route (COEP hermétique)** : sers une page harnais AVEC les 2 en-têtes COOP/COEP (⇒ COI=true) ;
   sers `fleetJs`, le compiler-worker, le mw-worker-browser CHACUN avec `cross-origin-resource-policy:
   cross-origin` (⚠ sous COEP:require-corp TOUTE sous-ressource — script, worker — a besoin de CORP,
   sinon le chargement est bloqué). La page fait `<script type=module>` important le fleetJs (route-é).
3. **page.evaluate (sous COI)** :
   a. Spawn le compiler-worker (`new Worker('/cw.js', {type:'module'})`), envoie
      `{reqId:1, set:[{source,inputs:[]},…], partition:true, capacity:N}` → reçois
      `{tasks:[{bytes,meta,knobs,sinkIdxs,cost}], slices}` (le mode S1e ; bytes = ArrayBuffer). Mappe en
      `FleetTask` = `{taskId:i, bytes:new Uint8Array(t.bytes), meta:t.meta, knobs:t.knobs}`.
   b. `spawnFleetBrowser(1, {batchTimeoutMs:15000, workerUrl:'/mw.js'})` → `runBatch(tasks, tasks.map(()=>0),
      data)` → `res1` (assignment trivial : tout au worker 0). Puis `spawnFleetBrowser(4, …)` →
      `runBatch(tasks, tasks.map((_,i)=>i%4), data)` → `res4`. (Le seam `workerUrl` de S1c injecte le worker
      servi ; PAS besoin de `planSchedule` — le 1≡N tient pour TOUTE assignation valide.)
   c. Compare `res1` ≡ `res4` par sink, en **bits u64** (`new BigUint64Array` sur `columns[t][s]`,
      payloads NaN compris). Renvoie {coi: crossOriginIsolated, equal: bool, tasks: n}.
4. **Asserts** : `crossOriginIsolated===true` · `tasks>1` (le set S'EST bien partitionné en plusieurs
   composantes — sinon le test serait vacueux : choisis des scripts INDÉPENDANTS, ex.
   `['plot ema(close,9)','plot sma(volume,14)','plot rsi(close,7)','plot wma(high,10)']`) · `equal===true`.
`data` = des colonnes t/o/h/l/c/v générées côté page (un petit PRNG déterministe, ~96 barres suffisent).

Le fallback N=1 SANS headers est DÉJÀ prouvé par `flux-coi.spec.mjs` (COI=false). Optionnel si tu veux
l'ancrer côté flotte : un 2ᵉ test qui, SANS COOP/COEP, montre que `new SharedArrayBuffer` throw (donc la
flotte ne peut pas partir) — mais ne le sur-bâtis pas.

## Gotchas (payés dans le sang)
- Spec Playwright = runner node : **zéro import flux `.ts`** — tout via workers bundlés + fleetJs bundlé.
- Sous COEP, un Worker `{type:'module'}` et son script ont besoin de CORP (sers-les cross-origin).
- `flux-browser-compile.spec.mjs` = ton MODÈLE (builtWorker + page.route + page.evaluate + le pattern
  de compile via postMessage/Promise). `flux-coi.spec.mjs` = ton MODÈLE pour les en-têtes COI.
- Le worker de compile pose son `onmessage` SYNC + bufferise (pas de délai nécessaire avant postMessage).
- `desktopOnly` skip (chromium desktop ≥1100px) comme les 2 specs existantes.

## Gate (exit RÉEL)
```
cd <worktree>/m0trading-fluxlang
npm run build > /tmp/b.log 2>&1; echo "build=$?"       # requis : produit les workers hashés
npx playwright test tests/chart/flux-coi.spec.mjs tests/chart/flux-coi-fleet.spec.mjs --project=chromium-desktop > /tmp/pw.log 2>&1; echo "pw=$?"
npm run test:flux; echo $?    # doit RESTER 516/0 (tu n'ajoutes qu'un spec browser — inchangé node)
npm run typecheck; echo $?    # 0   ·   npm run lint:layers; echo $?   # 0
```
⚠ JAMAIS `node --test | grep` nu. Scratchpad HORS repo. Ne touche PAS xmit.json (fait). Ne DEPLOY pas.

## Conventions owner (non négociables)
Worktree `flux-lang` SEUL ; commits granulaires FR, `git add` CIBLÉ jamais `-A` ; code/commentaires FR,
docs EN ; fix-now + audit deferred après chaque passe ; PAS de merge vers game-draft, PAS de deploy. Les
revues 2-CLEAN de S1 se font en BATCH après (tu livres gate-vert + audit propre). Au RETOUR, rapporte :
le fichier, le commit (hash+sujet), les gates aux EXITS RÉELS (pw N/0, build, test:flux, tsc, layers),
et tout deferred. Ne sur-claime pas — je vérifierai (re-run pw + lecture du spec, notamment `tasks>1` et
le byte-exact u64).

## Ordre
1. Lire `flux-browser-compile.spec.mjs` + `flux-coi.spec.mjs` + `mw-fleet-browser.ts` (le seam workerUrl) +
   `flux-compile-impl.ts` (le mode `{set, partition:true}` et la forme `tasks`).
2. `npm run build`. Écrire le spec. `npx playwright test …flux-coi-fleet… --project=chromium-desktop`.
3. Itérer sur les blocages COEP/bundling (le plus probable : CORP manquant sur une sous-ressource, ou le
   fleetJs qui ne résout pas un import — vérifie le bundle esbuild). Gate vert → commit.
4. Audit deferred ; rapport (S1 impl COMPLET après ça → il ne reste que les revues 2-CLEAN batch).
