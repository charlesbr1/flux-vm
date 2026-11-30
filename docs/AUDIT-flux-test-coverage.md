# AUDIT — couverture de tests flux (`src/flux/{lang,display,pack}`)

**Livrable PHASE 0 du handoff `docs/HANDOFF-flux-test-retrofit.md`.** Inventaire exhaustif des
41 fichiers de test de la surface flux, classés par **style** (matrice / mixte / coup-par-coup),
**criticité** (loi-byte > contrat-runtime > infra) et **écart au standard owner**, avec un **ordre
de retrofit priorisé par (criticité × écart)**. Cet audit est une TRANCHE : il se committe, se revoit
(1 passe adverse), et FIGE le plan — les tranches de retrofit s'exécutent dans l'ordre arbitré ci-dessous,
pas au fil de l'eau.

## 0. Baseline & méthode

- **Clone isolé** : `<worktree>/m0trading-retrofit` (git indépendant, `node_modules` propre) — le clone
  partagé `<worktree>/m0trading` appartient au programme d'optimisation parallèle (branche `deque-extrema`)
  et n'est PAS touché (handoff §0.1 « jamais de stash/checkout dans un clone partagé »).
- **Gates au point de branche** (`flux-test-retrofit` @ `1aa05d9c5` ≡ `wyckoff-game-draft`) :
  `npm run test:flux` = **699** (696 pass + 3 skips RUN_SLOW) · `npx tsc --noEmit` = **0** ·
  oracle byte `flux-byte-oracle.mjs … compare` = **663 cas / 0 échec** (moteur ≡ pristine `989f95d03`).
  *Note : le « 663 » du handoff §0.3 était périmé (= cas de l'oracle §0.2) ; la suite a grossi à 699 via
  les merges du programme d'optim dans wyckoff-game-draft — §0.3 dit lui-même « la suite GRANDIT ».*
- **Méthode d'audit** : 9 agents Opus read-only (7 zones SAFE en profondeur ligne-à-ligne, 2 lots
  interdits/limitrophes en inventaire), + lecture directe de l'exemplar `extrema-deque.test.mjs`. Chaque
  fichier lu EN ENTIER, caractérisé contre l'étalon, ownership §4 taguée.

## 1. Le standard (ce que « exhaustif » veut dire)

La directive owner, incarnée par les exemplars du repo :
1. **ÉNUMÉRATION** — un domaine se construit en MATRICE data-driven (chaque kernel × périodes
   {lo, défaut, hi, points singuliers} × classes de données hostiles), jamais quelques exemples à la main.
2. **LOIS MÉTAMORPHIQUES** re-testables — shift, échelle, préfixe/coupe, permutation, miroirs — pas seulement
   des assertions ponctuelles.
3. **MORSURE PROUVÉE** — chaque verrou a un mutant posé (prod ou harnais) → suite ROUGE → mutant restauré.

**Exemplars étalon** (à répliquer) : `extrema-deque.test.mjs` (oracle naïf embarqué = spec byte ; matrice
3-moteurs interp/wasm/live × 9 classes hostiles × périodes × kernels ; byte-locks ±0/ties ; naUntil = w barres
exact ; snapshot/restore ; métamorphiques ×2 + miroirs ; mutants listés mordus) · `locks.test.mjs`
(`STATE_PROGRAMS` 8 familles d'état × `(k,j)` singuliers `{0,1,p−1,p,2p+1}` × ancrages hostiles RE-SCANNÉS +
garde « ré-ancrer » ; forge-and-detect) · `o4b-range.test.mjs` (familles×singuliers×hostile, memcmp d'état) ·
`wasm.test.mjs` (matrice contrat Q1 + corpus AUTO-VALIDÉ + différentiel fresh+hostile + `edgeDatasets(p)`) ·
`wasm-runtime.test.mjs` (table `SWEEP_CASES` × UNE loi assertée 3 fois : const≡runtime≡interp) ·
`wasm-window.test.mjs` (`assertWindowLaw` métamorphique de 1ʳᵉ classe).

## 2. Inventaire complet (41 fichiers)

**Ownership** : SAFE = retrofittable ici · FORB = possédé par le programme d'optim (§4, NE PAS toucher) ·
BORD = limitrophe (vérifier l'avancement opt avant de réclamer). Criticité : **B**=loi-byte · **R**=contrat-runtime · **I**=infra.

### `src/flux/lang` (30 fichiers)

| Fichier | LOC | Unité | Own | Style | Crit | Écart-clé vs standard | Effort |
|---|---|---|---|---|---|---|---|
| `interp.test.mjs` | 2189 | `interp.ts`/`interp-live.ts` (~90 kernels) | SAFE | Mixte (coup-par-coup catalogue) | R (socle B) | périodes épinglées, hostile ponctuel, ×2 seul, pas de wasm, morsure auto-validée non rejouable, williamsR bornes lâches (`maxSkip`) | L |
| `wasm.test.mjs` | 1705 | `wasm.ts`/`wasm-run.ts` gate I7 | **FORB** | **Matrice (exemplar Q1)** | B | (exemplar) helpers copiés ; pas de RUN_SLOW | — |
| `wasm-window.test.mjs` | 770 | matérialisation fenêtrée `compileDagWasm` | **BORD** | **Matrice+métamorphique** | B | (exemplar `assertWindowLaw`) | — |
| `parser.test.mjs` | 639 | `parse.ts`/`parse-gate.ts`/`ast.ts` | SAFE | Mixte (bloc `input()` quasi-exemplar) | I/R | formes AST triées-main, 7 reject seulement, morsure en commentaire | M |
| `opt-rules.test.mjs` | 631 | règles T1 prod, `det-math.ts` | **FORB** | Mixte (Q3/Q4 matrice bit) | B | (exemplar partiel) M1 rule-by-rule | — |
| `infer.test.mjs` | 618 | `infer.ts` (kind-checker) | SAFE | **Coup-par-coup** | R | **table sigs ~86-120 builtins + 151 membres NON énumérée** ; **`WarnLossy` jamais asserté** ; morsure la plus faible | **L** |
| `opt.test.mjs` | 593 | `opt.ts` moteur de passes | **FORB** | Mixte (règles-témoins) | R/I | catalogue ad hoc | — |
| `locks.test.mjs` | 545 | verrous campagne `limits.ts` | **FORB** | **Matrice (EXEMPLAR)** | B/R/I | (le patron-or) | — |
| `dag.test.mjs` | 439 | `dag.ts` (`lowerToDag`, CSE/DCE) | SAFE | Mixte (2 matrices #7/#8) | B | 29 kernels non cross-produits, pas de métamorphique IR, morsure structurelle non prouvée | M |
| `scheduler.test.mjs` | 438 | `scheduler.ts` (partition/LPT) | SAFE | Mixte (noyau matrice) | R | **loi `classifyNode⟺stateCells` non close sur `DagOp` (`record` manquant du switch)** ; pas de loi échelle/permutation d'entrée sur `planSchedule` | M |
| `extrema-deque.test.mjs` | 372 | déque highest/lowest/aroon (3 moteurs) | SAFE | **Matrice (EXEMPLAR)** | B | (l'étalon de référence) | — |
| `workers.test.mjs` | 377 | `workers.ts` (flotte threads) | SAFE | Mixte | I | **⚠ FLAKY : `setTimeout(5\|8ms)` vs busy-wait cap 50ms (`mw-core.ts:75`), non gaté RUN_SLOW** ; jumeau (pas `spawnFleetBrowser` prod) | M (déflake) |
| `color.test.mjs` | 313 | `color-value.ts` + wasm/dag (const-fold) | SAFE | Matrice (oracle différentiel) | B | morsures ARGUMENTÉES non exécutées ; lois mix/hsl non systématiques ; « live » = non-vacuité, pas 3ᵉ moteur | M |
| `wasm-runtime.test.mjs` | 314 | `emitDagWasm` runtime param | **BORD** | **Matrice (exemplar sweep)** | B | (exemplar) sweep en un méga-test | — |
| `goldens.test.mjs` | 335 | pipeline complet vs `golden-vectors.json` | SAFE | Mixte (partition+totalité) | R | **NEXT #4** : 1 seul dataset, 0 métamorphique, 0 mutant, ~24 indicateurs catalogue sans vecteur | M (+L Python) |
| `grammar-fuzz.test.mjs` | 351 | générateur seedé → gate I7+optDiag | SAFE⚠ | **Matrice générative** | R | parité byte DÉLÉGUÉE à la gate interne (n'assure que `c.ok`+`optDiag`) ; **enchevêtré territoire FORB opt/wasm** | M |
| `opt-merge.test.mjs` | 253 | `mergeDags` (CSE inter-scripts) | **FORB** | Mixte (`assertCoactiveEqualsSolo`) | B/R | (exemplar partiel) | — |
| `present.test.mjs` | 256 | `present.ts` (présentation/scaleJoin) | SAFE | Mixte (îlot loi-byte) | R (îlot B) | **a11y JAMAIS asserté** (champ de contrat entier) ; énumération main ; scaleJoin/mergeRefs pas des lois | M |
| `pool.test.mjs` | 260 | `pool.ts` (`InstancePool`) | SAFE | Mixte (property 8000 vs modèle) | R | quasi-exemplar ; `assignWorker`/budgets `Infinity` hors property ; pas câblé prod | S/M |
| `i6.test.mjs` | 264 | gate byte f32 flux ≡ natif + live | SAFE | Mixte | **B (max)** | périodes non balayées, 0 classe hostile tabulée, 0 métamorphique, pas de « na = w barres » | M |
| `o4b-range.test.mjs` | 235 | O4b `stepRange` (2 chemins purs) | **BORD** | **Matrice (exemplar)** | B | (calibre exemplar) mutants en registre | — |
| `wasm-merged.test.mjs` | 216 | `compileMergedDagWasm` | **BORD** | Mixte (`assertSlicesLaw`) | B | (exemplar partiel) corpus plus petit | — |
| `cost.test.mjs` | 185 | `cost.ts` (modèle de coût) | SAFE | **Matrice+synchro bidir.** | I | déjà bien couvert ; pas de golden de coût gelé ; valeur faible | S |
| `opt-confluence.test.mjs` | 170 | `T1_RULES` orthogonalité (no-go M4) | **FORB** | **Matrice** | R | (exemplar loi structurelle) | — |
| `kinds.test.mjs` | 165 | `kinds.ts` (treillis) | SAFE | Mixte (lois treillis exemplaires) | R | `POP` triée-main (~46) ; **algèbre `addClass/mulClass/divClass/cmpOrd/cmpEq` ÉCHANTILLONNÉE, pas la matrice** | M |
| `opt-corpus.test.mjs` | 152 | `optimizeDag` sur corpus §16 | **FORB** | **Matrice (dir-driven+méta-test)** | B | (exemplar anti-vacuité) | — |
| `scheduler-idleness.test.mjs` | 129 | work-steal NO-GO (décision) | SAFE | Matrice | I (info) | enregistrement de décision ; équivalence `workSteal≡planSchedule` non assertée | S |
| `color-value.test.mjs` | 114 | `color-value.ts` (RGBA/OKLab/hsl) | SAFE | **Coup-par-coup** | **B** | **oracle-de-l'oracle** (color.test en dépend) ; 0 matrice, 0 loi, 0 mutant ; `lighten/darken/adjustL` sans oracle byte direct | M |
| `present-override.test.mjs` | 91 | `present-override.ts` (validation) | SAFE | Mixte | R | pas de matrice prop×valeur ; lois (permutation/silence hors-allowlist) non posées | S |
| `limits.test.mjs` | 56 | `limits.ts` (N_max par cible) | **BORD** | Mixte | R | minuscule ; replier en matrice cible×programme | S |

### `src/flux/display` (6 fichiers)

| Fichier | LOC | Unité | Own | Style | Crit | Écart-clé | Effort |
|---|---|---|---|---|---|---|---|
| `flux-service.test.mjs` | 2376 | `createFluxService`/gate/flotte/caches | **FORB** | Mixte (témoins de comptage) | R | (patrons `stats()` réplicables) | — |
| `indicator.test.mjs` | 668 | `indicator.ts` (`compileFluxIndicator`) | SAFE | Mixte (coup-par-coup) | R | parité compute≡natif mono-seed mono-moteur, **0 mutant**, 0 métamorphique data-driven ; mutant colorIdx nommé LOW non exécuté | M |
| `mw-fleet-browser.test.mjs` | 609 | `spawnFleetBrowser` (mock workers) | SAFE | **Matrice N∈{1,2,4,8}** (le + mûr) | R/I | données bénignes (pas les classes hostiles), protocole gardé par forge non mutation | M |
| `flux-engine.test.mjs` | 354 | `engine-core.ts` seam flux | SAFE | Mixte | R | 1 seul script flux, pas de fixtures hostiles, **morsure déléguée à `flux-service.test.mjs` (FORB)** | M/L |
| `flux-panel.test.mjs` | 148 | `flux-panel.ts` (DOM jsdom) | SAFE | Coup-par-coup | I | `setTimeout(250)` réels (flake), globals non restaurés, `window.FluxPanel` non couvert | S |
| `flux-chart-wiring.test.mjs` | 146 | `flux-chart-wiring.ts` (glue) | SAFE | Coup-par-coup | I | `setTimeout(200)` réels ; coalescence/atomicité non généralisées en table ; 0 mutant | S |

### `src/flux/pack` (5 fichiers)

| Fichier | LOC | Unité | Own | Style | Crit | Écart-clé | Effort |
|---|---|---|---|---|---|---|---|
| `writer.test.mjs` | 520 | `writer.ts`/`verify.ts`/`manifest.ts` | SAFE | Mixte (forge coup-par-coup) | B∩R | forge non-matricielle ; **`meta.stateBytes`/`paramCells` jamais forgés** ; déterminisme byte sur rsi seul ; run≡interp sans famille hostile | M |
| `pack.test.mjs` | 188 | `zip.ts`/`manifest.ts` | SAFE | Mixte (fuzz zip+crc) | B | `validateManifest` liste plate (memory/maxLen/param/gate/compiler/encryption non mutés) ; pas de loi round-trip manifeste | M |
| `loader.test.mjs` | 170 | `loader.ts` (safety gauntlet §2.5) | SAFE | Mixte | R (B au consommateur) | **branches fail-closed non mordues** (detmath bon-module/mauvais-nom = 2ᵉ opérande OR `loader.ts:55`, export requis manquant, sections 0/9/11, 2-mémoires, sans-max) ; **`parseMemoryLimits` LEB128 non fuzzé** | M |
| `rebuild.test.mjs` | 77 | CLI `flux-pack build` (cross-process) | SAFE | Coup-par-coup (golden) | **B (apex)** | golden packHash 1 seul programme ; pas de preuve-mutant que le golden mord | S/M |
| `loader-firewall.test.mjs` | 75 | invariant browser-safety (imports) | SAFE | Matrice (self-test scanner) | I | résolveur `.ts`-only (fuite non-`.ts` manquée) ; câblage parcours-fichier non mordu | S |

**Bilan ownership** : 28 SAFE · 8 FORB (`locks`, `opt`, `opt-rules`, `opt-merge`, `opt-confluence`,
`opt-corpus`, `flux-service`, `wasm`) · 5 BORD (`limits`, `o4b-range`, `wasm-merged`, `wasm-runtime`,
`wasm-window`). ⚠ `grammar-fuzz.test.mjs` est SAFE par nom mais exerce lourdement le territoire FORB
opt/wasm — vérifier l'avancement opt avant de le réclamer.

## 3. Constats transverses

1. **Morsure jamais mécanisée (déficit UNIVERSEL, standard #3).** Hors exemplars, aucun fichier SAFE ne pose
   de mutant → ROUGE → restauré rejouable. La morsure vit soit en **registre narratif** d'en-tête (mutant
   appliqué à la main hors-fichier), soit en **SENTINELLE auto-validée** (le test prouve que ses données
   atteignent le régime pathologique — plus fort qu'une fixture décorative, mais pas le protocole étalon).
   Le minimum exécutable réplicable = le **forge-and-detect en-test** (locks L1/L3, méta-test `LIAR` d'opt-corpus).
2. **Énumération matricielle absente.** Périodes épinglées, classes hostiles injectées ad hoc (1 NaN, 1 Inf,
   1 plat) au lieu des 9 classes tabulées × périodes {lo,défaut,hi,singuliers} de l'étalon.
3. **Lois métamorphiques quasi-absentes** dans la zone SAFE (exceptions : `kinds` lois de treillis, `color`
   oracle différentiel partiel). Aucune shift-invariance, équivariance d'échelle systématique, invariance
   préfixe/coupe, permutation, miroir.
4. **Helpers dupliqués → testkit partagé manquant.** `mulberry`/`mkData`/`mkHostile`/`assertColsEqual`/`dagOf`/
   `u64` copiés-collés dans ≥10 fichiers. **C'est l'enabler transverse** : un module testkit partagé + un
   harnais de lois métamorphiques réutilisable (handoff §3.2) capitaliserait sur toute la zone SAFE.
5. **⚠ DÉFAUT RÉEL — `workers.test.mjs` est flaky.** Le flake-**RACE** le plus dangereux de la suite
   (bidirectionnel, il INVERSE un `assert.rejects` — à distinguer des `setTimeout` unidirectionnels à marge
   large de `flux-panel`/`flux-chart-wiring`, §5f) : les tests kill/dispose/retry misent un `setTimeout(5|8 ms)`
   contre un busy-wait worker plafonné à 50 ms (`mw-core.ts:75` `Math.min(50, delayMs)`), NON gaté RUN_SLOW.
   Marge ~42-45 ms : une pause GC/CI > ~45 ms
   inverse la course → `assert.rejects` rouge + `retriedBatches`/`respawns` divergents. **Un flake latent
   menace la discipline 2-CLEAN elle-même** (un round « CLEAN » peut rougir par hasard) — à déflaker TÔT
   (barrière Atomics : attendre `progress.claimed === tasks.length` avant kill/dispose).
6. **Trous de couverture ponctuels notables** : `WarnLossy` émis par `infer.ts` (prod) mais asserté NULLE
   PART dans toute la suite ; `meta.stateBytes`/`meta.paramCells` jamais forgés dans `writer.test` alors que
   `verify.ts:79` les annonce couverts ; branches fail-closed de `loader.ts` (safety gauntlet) non mordues ;
   `a11y` (1 descripteur FR par kind dans `present.ts`) jamais asserté.
7. **Finding aspirationnel — `scheduler.classifyNode`.** La loi affichée « `classifyNode ⟺ stateCellsOf`,
   source mécanique unique » est corpus-driven, pas fermée sur `DagOp` : l'op `record` est HORS du `switch`
   → `default:'stateful'` alors que `stateCellsOf(record)=0` (`dag.ts:434`). Honnêtement borné : `classifyNode`
   n'a aucun consommateur prod (`partitionTasks`/`planSchedule`, eux, SONT expédiés — flux-compile-impl/
   flux-service) ; mais la loi casserait sur un nœud `record` nu que le corpus n'engendre pas. Une matrice
   fermée sur `DagOp` (record compris) attraperait le trou.

## 4. Catalogue de patrons réplicables (extraits des exemplars)

Le retrofit consomme ces patrons, tous fondés sur pièces dans la zone FORB/BORD/étalon :
- **P1 — Matrice familles×singuliers×hostile** (`locks` L4/L5, `o4b-range`, `extrema-deque`) : `STATE_PROGRAMS`
  énumère les familles d'état ; `KS=[...new Set([0,1,p−1,p,2p+1])]` DÉRIVÉ de `p` ; ancrages hostiles
  RE-SCANNÉS de `buildGateCorpus` (jamais codés en dur) + garde « ré-ancrer » qui casse si la forme change.
- **P2 — Loi bit-à-bit à oracle indépendant** (`assertLaw`/`assertWindowLaw`/`assertSlicesLaw`/`assertColsEqual`
  bâtis sur `u64 = BigUint64Array`, NaN/±0/±Inf compris). Oracle = `runDag` (interp) ou module JUMEAU ;
  doublé **batch + live** (`makeLive`/advance barre-à-barre).
- **P3 — Anti-vacuité obligatoire** : (a) méta-test à règle MENTEUSE (`LIAR`) qui DOIT faire échouer le
  comparateur ; (b) assertions de contraste (`differs`, corpus auto-validé « ce test ATTEINT le régime vv<0 »).
- **P4 — Preuve structurelle par les octets** : scan ASCII import absent/présent (`opt-rules` detmath), scan
  LEB de sections (`locks` L3), relation de layout (`o4b-range` `barBase===stateBytes`).
- **P5 — Énumération pilotée par corpus** : `readdirSync(corpus/*.flux)` + plancher de couverture
  (`opt-corpus`, `dag`) ; `edgeDatasets(p)` générateur de bords paramétré (`wasm`).
- **P6 — Kit d'infra commun** : `dagOf`/`compile`/`mkData(seed)`/`mkHostile(seed)`/`u64`/`assertColsEqual`/
  `attachCompiledFlux` + mulberry32 seedé (graines DISTINCTES du corpus de gate) — **à factoriser en testkit
  partagé** (constat #4).
- **P7 — Table de cas + UNE loi assertée N fois** (`SWEEP_CASES` de `wasm-runtime` : const≡runtime≡interp) —
  le patron ROI le plus dense, transposable en `interp ≡ golden`/`compute ≡ natif` par table.
- **P8 — Témoins de comptage** (`stats()` de flux-service : `runnerMisses`/`serves`/`failed`/`fleetServes`) —
  prouvent QUEL chemin a servi, pas seulement la valeur.

## 5. Ordre de retrofit priorisé (le plan figé)

Arbitré par **(criticité × écart)**, en honorant (a) le NEXT #4 nommé par l'owner, (b) les dépendances
(le testkit partagé est un enabler), (c) l'ownership §4. La **discipline mutants (§3.5)** et le **testkit
partagé (P6)** sont TRANSVERSES : chaque tranche prouve sa morsure mécaniquement et factorise ses helpers.

### Tranche 0 (hardening prioritaire) — déflaker `workers.test.mjs`
Le seul défaut RÉEL de la suite (constat #5). Remplacer les `setTimeout(5|8ms)` par une barrière déterministe
Atomics (`progress.claimed === tasks.length`). **Fait tôt** car un flake latent peut fausser un round 2-CLEAN.
Criticité du fichier : I ; mais la valeur est la PROTECTION du process de scellage. Effort M. *(Vérifier
qu'aucun WIP opt ne touche `mw-core.ts`/`workers.ts` — SAFE au dernier relevé.)*

### Tranche 1 — Goldens systématiques (NEXT #4 du portage catalogue)
Item de couverture ouvert nommé par l'owner (`HANDOFF-catalogue-port.md` #4). **Le câblage flux↔`golden-vectors.json`
est DÉJÀ FAIT** (`goldens.test.mjs` miroir de `conformance.test.mjs`) — l'écart réel = les 3 piliers du standard :
(a) **lois métamorphiques à-tolérance** (équivariance d'échelle des MA, shift-invariance, coupe-préfixe) sur le
dataset existant ; (b) **multi-dataset** (2-3 seeds — `gen-golden.py` sait générer par seed) ; (c) **1 mutant
PROUVÉ** (casser un carry Wilder → ROUGE → restauré). **Sous-produit** : extraire les premiers helpers de lois
métamorphiques + le testkit seedé. Criticité R, effort M. *(Hors tranche, owner-gated : l'extension `gen-golden.py`
aux ~24 indicateurs catalogue sans vecteur — effort L côté Python — voir §6.)*

### Tranche 2 — Harnais métamorphique RÉUTILISABLE (`metamorphic.test.mjs`, FICHIER NEUF)
Handoff §3.2. Formaliser/généraliser les helpers de Tranche 1 en un fichier NEUF : les lois × les programmes
en UNE matrice — préfixe/coupe, shift temporel (kernels time-invariants), équivariance d'échelle, invariance de
capacité (G1), invariance de seed du corpus, sous-ensemble de plots (DCE ⇒ colonnes restantes byte-identiques),
permutation des scripts d'un merge. Remplacer les métamorphiques éparpillés par des renvois au harnais.
FICHIER NEUF ⇒ zéro conflit §4. Criticité B/R, effort M/L.

### Tranche 3 — Matrices kernel × domaine loi-byte (`i6`, `color-value`, `color`, `interp`)
Handoff §3.3 + les items loi-byte à plus haute criticité. Pour chaque kernel : périodes {lo,défaut,hi,singuliers}
× segments hostiles (`buildGateCorpus` — les segments sont déjà étiquetés) — remplacer le mono-exemple.
Sous-tranches par indépendance : **3a `color-value.test.mjs`** (l'oracle-de-l'oracle — le sécuriser d'abord :
matrice roue hsl + rgb/rgba clamp/arrondi + lois pack∘channel/mix + oracle byte direct `lighten/darken`) ;
**3b `i6.test.mjs`** (gate byte f32 : matrice kernels × périodes × classes hostiles + « na = w barres » + ×2) ;
**3c `interp.test.mjs`** (greffer le harnais matriciel partagé réutilisant les ~10 oracles f64-purs déjà
embarqués, resserrer williamsR de `maxSkip` → profil na exact) ; **3d `color.test.mjs`** (matérialiser en mutants
mécaniques les morsures déjà argumentées). Criticité B, effort L. *(interp/i6/color n'exercent que interp+live ;
la parité wasm reste dans wasm*.test.mjs FORB/BORD — ne pas dupliquer ici.)*

### Tranche 4 — infer/kinds par énumération
Handoff §3.4 + le plus gros ROI structurel. **4a `infer.test.mjs`** : matrice data-driven de la table de
signatures — pour CHAQUE entrée `BUILTINS`/`NAMESPACES`, générer arity-sous/arity/arity-sur + arg wrong-kind
→ asserter le code exact (`ErrArg`) PAR CONSTRUCTION ; **verrou `WarnLossy`** (émis en prod, asserté nulle part) ;
balayage frontière osc systématique. **4b `kinds.test.mjs`** : construire `POP` par génération (grille osc
lo/hi/frac/neg + profondeur vec/record) ; matrixifier `addClass`/`mulClass`/`divClass`/`cmpOrd`/`cmpEq`
(aujourd'hui échantillonnés) ; lois d'algèbre (commutativité +, inverse ×/÷). Criticité R, effort L (4a) / M (4b).

### Tranche 5 — Reste zone SAFE (matrices + morsure), par valeur décroissante
- **5a `indicator.test.mjs`** (R) : hisser compute≡natif en MATRICE catalogue-kernel × périodes × fixtures
  hostiles ; poser le mutant colorIdx nommé LOW + un mutant paneScale. Effort M.
- **5b Pack — `loader`/`writer`/`pack`/`rebuild`** (B∩R) : safety gauntlet en table `{module craft → regex}`
  (branches fail-closed) + fuzz `parseMemoryLimits` LEB128 ; forge matricielle `{champ scellé × mutation}`
  (comble `stateBytes`/`paramCells`) + déterminisme byte multi-corpus ; `validateManifest` en table
  `{champ × mutation}` + loi round-trip JCS ; matrice-golden packHash (revue owner pour sceller). Effort M.
- **5c `present`/`present-override`** (R) : matrice kind × colonnes de contrat **incluant a11y** (trou de
  contrat entier) + lois scaleJoin (commut/assoc/idemp/neutre)/mergeRefs (permutation→tri stable) + mutants.
  Effort M/S.
- **5d `dag.test.mjs`** (B) : promouvoir le lowering par-kernel en matrice `KERNEL_ID × programme-témoin →
  {ops, state-cells}` + métamorphiques IR (α-renommage, permutation de stmts) + mutant clé CSE. Effort M.
- **5e `scheduler`/`pool`/`mw-fleet-browser`** (R/I) : fermer l'énumération `classifyNode` sur `DagOp`
  (record compris, constat #7) + lois `planSchedule` ; intégrer `assignWorker`/budgets `Infinity` à la property
  pool ; injecter les classes hostiles dans `mw-fleet-browser` + invariance de partition + mutants protocole.
- **5f Infra basse valeur** : `flux-engine`/`flux-panel`/`flux-chart-wiring` (horloges fausses pour tuer les
  `setTimeout` flaky + mutants glue) ; `loader-firewall` (mutant parcours-fichier) ; `cost`/`limits`/
  `scheduler-idleness` (replis matriciels mineurs). Effort S.

## 6. Hors périmètre / owner-gated

- **Extension `gen-golden.py`** aux ~24 indicateurs catalogue sans vecteur golden (`alma`, `hammingMa`,
  `mcginleyDynamic`, `kama`, `vortex`, `ulcerIndex`, `massIndex`, `kst`, `awesome`, `bbPctB`, `bbw`, `envelopes`,
  `zscore`, `williamsAlligator`, `eldersForceIndex`, `accelerator`, `netVolume` + structurels `ichimoku`,
  `superTrend`, `parabolicSar`, `williamsFractal`, `chaikinOscillator`, `renko`, `pnf`) : l'effort est côté
  Python/numpy (références f64, seed 42), hors du périmètre TS — TRANCHE SÉPARÉE, à cadrer avec l'owner.
- **Matrice-golden packHash** (rebuild §5b) : sceller de nouveaux hachages exige une revue owner.
- **Fichiers BORD** (`limits`, `o4b-range`, `wasm-merged`, `wasm-runtime`, `wasm-window`) : vérifier
  l'avancement du programme d'optim (`git log origin/wyckoff-game-draft` + `HANDOFF-flux-opt-program.md`)
  AVANT de réclamer l'un d'eux ; par défaut, ne pas y toucher.
- **`grammar-fuzz.test.mjs`** : SAFE par nom mais enchevêtré au territoire FORB — coordination requise.

---
*Audit produit en PHASE 0. Revue adverse : 1 passe (handoff §2). Une fois le doc scellé, les tranches
s'exécutent dans l'ordre §5 ; chacune scellée 2-CLEAN à zéro finding avant merge ff-only.*
