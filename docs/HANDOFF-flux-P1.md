# HANDOFF — Flux **P1** (implémentation du noyau analyse)

> Reprise de l'IMPLÉMENTATION après un P0 (DESIGN) **complet + validé**. Master design = [`DESIGN-flux-lang.md`](DESIGN-flux-lang.md) ; master projet = [`HANDOFF-flux-lang.md`](HANDOFF-flux-lang.md). Ce doc = comment **démarrer le code de P1**.

---

## 0. COLD-START PROMPT (à coller tel quel dans une session fraîche)

```
ultrathink ultracode

Reprends le projet « Flux » (langage de script de chart ≫ Pine) — démarrage de l'IMPLÉMENTATION P1.

LIS D'ABORD, dans l'ordre :
1. docs/HANDOFF-flux-P1.md  (état, RÈGLE worktree, garde-fous, les 13 étapes, cibles de code, preuve E2E)
2. docs/DESIGN-flux-lang.md — la spec P0 GELÉE + VALIDÉE : §3.2 (treillis de kinds), §4.1 (grammaire
   normative Lezer), §4.2 (catalogue 84 feuilles), §8.1–8.4 (4 contrats + 2 brèches + épreuve P&F),
   §7 (compilation make/advance), §12 (roadmap).

P0 est FIGÉ et VALIDÉ — NE PAS rouvrir la spec (treillis / grammaire / catalogue / contrats). On IMPLÉMENTE.

RÈGLE DURE — worktree ISOLÉ avant toute édition de code (dir partagé + agents concurrents) :
  git worktree add <worktree>/m0trading-flux -b flux wyckoff-game-draft
Travaille et committe LÀ (jamais dans m0trading-game-draft). Jamais git checkout/-b/reset/stash dans le dir partagé.

OBJECTIF P1 = noyau analyse, Flux→indicateurs, ZÉRO refactor : un script Flux (RSI puis MACD) → parsé (Lezer)
→ kinds inférés (treillis §3.2) → vérifs causalité/totalité/pare-feu → compilé vers engine-core make/advance
→ enregistré (def registry, 2e table consultée APRÈS les built-ins) → affiché sur le chart, BYTE-IDENTIQUE au
built-in (engine.values === precompute, invariant I6). C'est l'épreuve d'acceptation de P1.

Flux compile vers WASM dès la v1 DU LANGAGE (cible d'exécution par-pane via Binaryen ; PAS pour la vitesse —
parité JS natif, ni SIMD ni gain de fusion — mais pour déterminisme/distribution/équivalence). L'INTERPRÉTEUR
de DAG sert l'édition/debug/live-preview, le module WASM sert le run ⇒ INVARIANT I7 = interpréteur ≡ WASM
bit-à-bit, vérifié à chaque compilation par la translation-validation (oracle=interpréteur, candidat=WASM,
transcendantaux des deux côtés via indicators/lib/det-math.js). E2/F1 doivent asserter I7 sur données réelles,
y compris le fold update du plan APP (pas seulement les séries de nœud-feuille). NB séquencement : « WASM dès
la v1 » = v1 DE FLUX ; la roadmap reste intacte (Flux en DERNIER, après les 4 fondations natives) — ne pas
réordonner ni faire tourner Flux/WASM avant les fondations natives.

GARDE-FOUS (loi) : indicateurs SEULEMENT ; hot-path natif INTACT (no-regress, kernels lib appelés tels quels) ;
PAS les 2 brèches (P5) ; PAS canvas/transitions (P3/P4) ; bâtir SUR l'existant (engine-core, registry,
precompute buildCols, Lezer) — AUCUN nouveau substrat ; causalité = no-repaint par construction
(x[n] n≥0, @ floor-contenant I2, scan délai-unité).

ÉTAPES (détail §3 de docs/HANDOFF-flux-P1.md) : A parser Lezer (build 0-conflit) ∥ B treillis+inférence+diagnostics
→ C vérifs statiques → D compile→engine-core + def inféré → E preuve E2E RSI/MACD byte-identique → F tests.

MÉTHODE : ultrathink + ultracode (workflows Opus, adversarial mais HONNÊTE) où ça aide ; A et B1 parallélisables ;
commit phase par phase dans le worktree ; gates verts (goldens parser/inférence/byte-identité + fuzz + tsc/lint).
Montre la preuve byte-identique dès qu'elle tourne.

DÉCISION à confirmer avec moi à la FIN de P1 : (a) suite roadmap = P2 éditeur ; ou (b) spike P5
« Renko/P&F par script » juste après P1 pour dé-risquer l'épreuve représentation tôt.

Commence : lis les 2 docs, crée le worktree, attaque A1 (toolchain + grammaire Lezer) et B1 (treillis en code).
```

---

## 1. ÉTAT
- **P0 (DESIGN) = COMPLET + ✅ VALIDÉ par l'utilisateur (2026-06-18).** Spec **gelée** dans `DESIGN-flux-lang.md` : treillis de kinds **§3.2** (+ amendements §3.2.8), catalogue **§4.2** (84/84 indicateurs, chaque feuille a un kind), grammaire normative **§4.1** (Lezer, 6 propriétés §4.5, build 0-conflit = machine-check), 4 contrats **§8.1–8.4** (clock/ordinal, depth/z, Representation 6-membres + Transition, registries ouverts) + 2 brèches scopées + **épreuve P&F sur le papier**. **RIEN n'est codé.**
- **P1 = noyau analyse, Flux→indicateurs, ZÉRO refactor.** Autorisé (gate franchi). C'est l'étape strangler-fig (a) : engine-core la supporte **aujourd'hui**.
- **Ne PAS rouvrir la spec.** Si un trou apparaît à l'implémentation, le noter et le remonter — mais P0 est figé.

## 2. RÈGLE D'OR — worktree isolé (feedback durable 🔝)
Le dir `m0trading-game-draft` est **partagé** (agents concurrents + WIP non commité). **JAMAIS** `git checkout/-b/reset/stash` dedans. Avant toute édition de code :
```
git worktree add <worktree>/m0trading-flux -b flux wyckoff-game-draft
```
Convention du repo (worktrees existants : tbeditor, volprofile, webgpu, music). Travailler et committer **dans `m0trading-flux`** ; là, commits libres (isolé).

## 3. LES 13 ÉTAPES (P1.A → P1.F)
| # | Étape | Check / livrable |
|---|---|---|
| **A1** | Toolchain Lezer (`@lezer/generator`+`@lezer/lr`), build `.grammar`→parser | build passe |
| **A2** | `flux.grammar` depuis **§4.1** (lexique + munch `2..200` + suffixes DUR/PCT/PX/SPAN/RATE + newline externe ; règles stratifiées ; précédence) | — |
| **A3** | **Build = 0 conflit** (machine-check §4.5) + parse le corpus §15/§16 → goldens d'arbres | 0 conflit ; corpus parse |
| **B1** | Treillis **§3.2** en code : kinds + `≤`/`⊔`/`⊓` (système A) + algèbre dimensionnelle B (groupe d'exposants ; add/mul/div/cmpClass) | tests unitaires (lois de treillis : absorption, unicité LUB/GLB) |
| **B2** | Walker AST→**DAG typé** : règles déductives `[Lit][Add][Affine][Mul][Div][Cmp][If][Call][Proj][Delay][At][Scan][Window]…` + signatures catalogue **§4.2** | rsi→osc(0,100), macd→record{…level}, dema (Affine récursif)→price |
| **B3** | Diagnostics **§3.2.5** (messages **dimensionnels** + données quick-fix) | goldens : `price+osc`→[ErrDim], `(high+low)` nu→[WarnAffine]… |
| **C1** | Causalité (pas d'index futur ; scan délai-unité ; `@` floor-contenant **I2**) + totalité (vec/window borné ≤ N_max) sur le DAG | `x[-1]`→[ErrCausal] ; vec non-const→[ErrTotal] |
| **C2** | Pare-feu (analyse ne lit pas la présentation — trivial en P1, poser la garde) | exemples « repaint » rejetés, bon message |
| **D1** | DAG → **`make/advance`** (REC depuis scan/stateful ; WIN depuis window/reduce ; BATCH fallback) ; hot-loop = kernels natifs `lib/*` | un nœud tique |
| **D2** | Entrée **`def` registry inférée** (id/label/category/mode/defaults/params/series/compute depuis `input()`+kinds, §8.4 ④) → **2ᵉ table consultée APRÈS** les built-ins (no-regress) | `descFor` sert le script sans drapeau |
| **E1** | Pipeline câblé : script Flux **RSI** → parse→infère→vérifs→compile→enregistre→**affiché sur le chart** | il s'affiche |
| **E2** | **Byte-identité** `engine.values(flux) === precompute(built-in)` (**I6**), puis **MACD** (record→multi-séries) ; **+ I7** : asserter **interpréteur de DAG ≡ WASM compilé bit-à-bit** sur données réelles (oracle = interpréteur, candidat = WASM ; transcendantaux des deux côtés via det-math) — l'égalité doit tenir aussi sur le **fold `update`** du plan APP, pas seulement sur les séries de nœud-feuille | **double égalité bit-à-bit** (I6 natif↔Flux **ET** I7 interp↔WASM) = épreuve P1 |
| **F1** | Suite : goldens parser + inférence + byte-identité (**I6 ET I7**, incluant un fold `update` jouet pour le cas plan APP) + **fuzz** parser (totalité) ; gates (tsc/lint) | vert |
| **F2** | MAJ ce handoff (as-built) + différés (P2 éditeur…) | — |

Parallélisable : **A** (grammaire) ∥ **B1** (treillis) au début (indépendants). Reste séquentiel (B2 a besoin de A ; D a besoin de B ; E a besoin de D).

## 4. CIBLES DE CODE (lire au démarrage — formes EXACTES déjà repérées)
- **`indicators/engine-core.js`** — `make/advance` (REC/WIN/BATCH) = la cible de compilation ; `descFor(type)` (**l.70**, AUCUN drapeau « script » → insérer la 2ᵉ table ici) ; `engine.values === precompute` byte-for-byte (**l.9-14**) = l'invariant.
- **`indicators/registry.js`** — `INDICATOR_REGISTRY[type]=def` (**l.68**) = la forme cible du `def` inféré ; `maEntry(id,label,fn,period,meta)` (**l.175**) = le patron mécanisable ; `instSeriesKey(key,name)=\`${key}·${name}\`` (`instances.js:32`, ⚠ nom de série sans `#` ni `·`).
- **`indicators/precompute.js`** — `buildCols` (**l.37-46**) = la fabrique de colonnes (le `compute` natif). I6 : compiler via le **même** `buildCols`+`compute`.
- **`indicators/lib/*`** — les ~84 kernels = les **feuilles** `ta.*` (mapper nom Flux → kernel via §4.2). Ne PAS les réécrire (hot-path natif).
- **`asset-series.js`** — `Series` (**l.143**), `idxAt` (**l.136**, round-to-nearest = graine, **pas** le resample), `timeAt` (**l.145**) ; contrat clock §8.1①.
- **`chart/indicators-mtf.js`** — chemins de `@` : no-op `l.39` / higher `remapLockedColumn l.68` / lower `sampleLowerColumn l.116` ; **blocker I2** documenté `l.15-16` (pointeur FLOOR-contenant, jamais `idxAt(t)−1`).
- Lezer : `@lezer/generator` (build), `@lezer/lr` (runtime). C'est **le parseur de l'éditeur** aussi (§10.5 SSOT — un seul `.grammar` servira P2).

## 5. LES 7 INVARIANTS DE COMPILATION (§8.1①, à encoder dans le codegen)
**I1** position=index ordinal seul (jamais le temps en x). **I2** `idxAt` n'est qu'une graine → resample via pointeur **FLOOR-contenant** (`Tₖ≤t<Tₖ₊₁`), JAMAIS `idxAt(t)−1` (round-to-nearest = look-ahead/repaint). **I3** causal : lire l'unité **clôturée**, jamais en formation ⇒ repaint inexprimable. **I4** grille réelle (`timeAt`). **I5** 1 clock/série en v1. **I6** byte-identique (même `buildCols`+`compute` que le natif) ⇒ indicateur Flux = citoyen identique d'un built-in. **I7** **interpréteur ≡ WASM, bit-à-bit** : Flux compile vers WASM dès la v1 (cible d'exécution **du langage**, par-pane), mais l'**interpréteur de DAG** sert l'édition/le debug/la live-preview pendant que le **module WASM** sert le run — les deux moteurs exécutent le **même DAG** et doivent rendre **exactement les mêmes octets**, sinon la live-preview mentirait sur le run. Sibling d'I6, **vérifié à CHAQUE compilation** par la translation-validation (§5b) ; les **transcendantaux** (`log/exp/sin/cos/atan/pow`) sont routés **des deux côtés** par le même module libm-WASM déterministe (`indicators/lib/det-math.js`, même bytecode partout — l'interpréteur n'appelle JAMAIS le `Math.*` du moteur JS, divergent d'1 ULP entre V8 et JSC) ⇒ live-preview = run **et** déterminisme cross-machine. WASM en v1 se justifie par le **déterminisme/distribution/équivalence**, **PAS** par la vitesse de compute (parité avec le JS natif ; ni SIMD — interdit par I6 —, ni gain de fusion).

## 5b. OPTIMISATIONS DU COMPILATEUR (P1 = T0–T1 bit-sûres ; détail DESIGN §7.1)
Flux = très optimisable (pur + DAG typé + total + causal). **Loi** : le code produit doit être **bit-identique à la RÉFÉRENCE** (DAG non-optimisé / kernel natif = I6), **vérifié par translation-validation** = ce que fait déjà le test byte-identité E2, **généralisé à tout script** (cheap car scripts courts). La **même gate couvre I7** : l'**interpréteur de DAG est l'oracle**, le **module WASM compilé est le candidat** — la translation-validation exécute *interpréteur vs WASM* sur **données réelles** et asserte l'**égalité bit-à-bit**, généralisée du nœud-feuille indicateur à **tout le DAG, y compris la boucle `update` du plan APP** (`(init,[msg]) → Model` re-foldé des deux côtés, égalité des octets du Model résultant) — sinon une divergence FP dans la logique d'app (un score, un seuil de classification) passerait I6 tout en faisant diverger live-preview, run, et l'anti-triche serveur (replay du même `[msg]`). Transcendantaux des deux côtés via `indicators/lib/det-math.js`. Toute divergence **bloque la compilation** (le module WASM n'est pas expédié). 
- **P1 implémente (bit-sûr)** : **CSE global** (la grosse), **DCE**, **const-fold**, **fusion ordre-préservée**, **hot-loop zéro-alloc**, **sélection REC/WIN/BATCH** (= forme du kernel natif), **live O(1)** (causalité). Dispatch→kernel natif (no-regress).
- **Bâtir l'IR** (DAG typé + **règles de réécriture** + **modèle de coût** + **translation-validation**) pour que **T2 s'ajoute SANS refonte** : T2 = **saturation e-graph** (toutes les réécritures bit-sûres → extraction optimale, *débloquée par les scripts courts*) + ordonnancement optimal + **CSE inter-scripts**. **T3** = `@fast` (FP relâché, ré-association/FMA) **opt-in, jamais défaut**.
- **INTERDIT par défaut** : ré-association flottante (casse la byte-identité). Kernels natifs **intouchés**.
- **Fondation du mode debug (P2, DESIGN §10.2.1)** : garder **exposés/inspectables** les **séries par-nœud** (`engine.values`), le **DAG IR** (avec les sites source pour le tri-link code↔chart↔graphe), et le **checkpoint/replay**. P1 les **produit déjà** ⇒ le mode debug = surtout de l'UI par-dessus (probe ambient, cône causal, data-breakpoints, diff-vs-natif = le test I6 en UX). Ne pas les enfouir.

## 6. DÉCISION EN ATTENTE (à trancher à la FIN de P1, avec l'utilisateur)
- **(a)** Suite roadmap : **P2 = éditeur MVP** (CM6 enrobant le parseur+inférence de P1 : autocomplétion par kind, erreurs live+fix, live-preview, gestionnaire). — chemin le plus court vers « ça se tape ».
- **(b)** **Spike P5** : « Renko/P&F par script » juste après P1 (ouvrir la couture représentation + fermer la **brèche #1** + un Renko/P&F minimal en Flux qui s'affiche) — pour **prouver tôt l'épreuve décisive** (le type d'affichage par script, sans implémentation native). Question utilisateur explicite restée ouverte.

## 7. MÉTHODE & GATES
- **ultrathink + ultracode** (workflows Opus, adversarial mais **honnête** ; agents `model:'opus'`) là où ça aide ; backticks interdits dans les prompts de Workflow.
- **Commit phase par phase** dans le worktree isolé.
- **Gates** : 0-conflit Lezer ; goldens parser/inférence/byte-identité ; **fuzz** parser (le parser doit être TOTAL : accept-arbre-unique OU reject-propre) ; tsc/lint si applicable ; **byte-identité RSI puis MACD** = l'acceptation.

## 8. RÉFÉRENCES (spec gelée, NE PAS rouvrir)
`DESIGN-flux-lang.md` : **§3.2** treillis (kinds, sortes, join/meet, règles déductives, ambiguïtés, politique d'erreur, registry-table, §3.2.8 amendements) · **§4.1** grammaire normative (lexique/EBNF/précédence/désambiguïsation/Lezer) · **§4.2** catalogue · **§7** compilation · **§8.1–8.4** les 4 contrats + 2 brèches + épreuve P&F · **§12** roadmap · **§13** décisions ouvertes (constantes : N_max, maxBricksPerBar ; table refs hôte) · **§4.6** extensions ADDITIVES (2026-06-19) : **chaînage fluent UFCS** (`x.ema(20).rsi(14)` = règle SÉMANTIQUE à l'inférence → **P1-pertinent**, 0 changement de grammaire) · **stdlib math/stat/vec kind-typée** (les primitives math sont nécessaires tôt → **P1**) · variant/match · destructuring · `?`-na · tests (post-P1/additifs) · **§8.5** multi-actifs/cross-series (series(id) + as-of causal + kinds tagués actif).

## 9. AUDIT DE COMPLÉTUDE — gaps (2026-06-19) → `HANDOFF-flux-gaps.md`
Audit adversarial 7 agents (docs + code). **2 BLOQUANTS à trancher AVANT le walker B2/D1** (sinon échec P1 silencieux) :
- **B1 — récursion `def`** : l'inlining `def→DAG` ne termine pas sur une def récursive (non borné par `scan`). Écrire la règle : `[ErrTotal]` sur cycle d'appel de `def` **OU** « def non récursif v1 ».
- **B2 — forme du codegen** : acter **« interpréteur de DAG / closures, JAMAIS `new Function`/`eval`/blob-JS »** (le repo a déjà le pattern interdit `audio/sound.js:3827`). À écrire en §5/§5b.

**Nouveaux trous de cadrage A0/P1 à trancher AVANT/AU walker** (issus de la revue de plan 2026-06-21 ; chacun est *cheap* à clouer maintenant, cher à rétro-ajouter une fois le plan APP figé ; à fondre dans le DESIGN §3.2/§4.6 par les éditeurs de spec, à connaître ici pour ne pas coder en travers) :
- **Sorte `string` + famille `str`/`fmt`** : ajouter `string` comme **atome catégoriel** (à côté de `color`/`clock` ; `string ⊔ string = string`, toute autre paire hors-sorte → `⊤` ; **aucune arithmétique dimensionnelle** — `string + string` = concaténation `fmt.cat`, pas une addition ; jamais tracé en série, lu seulement par les canaux de présentation). `str` rend toute valeur en texte **selon son kind** (un `price` reçoit les décimales de l'actif, un `time` une date/heure calendaire…) ; `fmt.{num,pct,price,time,cat}` formatent ; pures et **bornées** (longueur plafonnée, sans boucle/regex) ⇒ la totalité tient. `mark`/`alert`/`text` prennent une **expression** de kind `string` (plus seulement un littéral) ⇒ étiquettes/alertes dynamiques. **B2 doit gérer le kind `string`** (inférence + rendu texte) côté walker.
- **Kind `decimal(scale)` NATIF (NON-optionnel, v1)** : la **représentation numérique est un 2ᵉ tag ORTHOGONAL à la dimension** (`f64 | decimal(scale)`) — un decimal a quand même une dimension (price/money/qty) ⇒ l'**algèbre dimensionnelle de groupe est inchangée** (decimal price − decimal price = decimal level ; `money/qty = price`) ; l'arithmétique exige **dimension ET représentation compatibles** ; **mélange f64↔decimal = conversion EXPLICITE** (jamais de coercition silencieuse). `decimal(scale)` **type-paramétré** (réutilise la machinerie `osc(lo,hi)`/`vec[n]`, scale const-foldé), **largeur fixe bornée** (i128 défaut, **i256 crypto** ; ≠ BigDecimal arbitraire ⇒ totalité préservée), **division** = seul op non-fermé (scale cible + arrondi explicites), **half-even déterministe**, **overflow → `na` + diagnostic** (jamais wraparound/UB), **littéraux suffixés** (`1.50d` ≠ `1.5`). **Les 84 kernels restent f64** (un EMA reste flottant ; conversion à l'entrée des kernels) ⇒ B2/D1 **n'y touchent pas** ; mais le **treillis B1** doit porter le 2ᵉ tag, et stdlib `decimal.*`. Synergie : decimal/entier **bit-identique cross-machine par construction** (pas d'ULP/transcendantaux) ⇒ anti-triche PnL/score trivialement rejouable (supprime la tolérance FP I2 sur ces valeurs).
- **`vec.set(i,v)` / `vec.update(i,f)` / `vec.findIndex(pred)`** : primitives d'**écriture d'ÉLÉMENT** de `vec` (≠ F-04 qui vise le champ de record) — total, **longueur-préservant** ; `findIndex` = fold borné (1ᵉʳ slot libre d'un allocateur). Nécessaires au patron **`slotmap`** (collections variables : blotter de positions/ordres, niveaux/annotations de l'éditeur, points d'un outil de dessin). À figer en A0 ; B2 doit connaître ces signatures.
- **`slotmap` idiom** : patron officiel « collection bornée avec retrait stable » = **sucre sur `vec<record>[N]` + `vec<signal>[N]` (alive) + `count`** (handles stables + tombstones `na` + `mask`) ; put-sur-plein, stabilité des handles à travers un undo, itération sur tombstones = **définis** par ce patron (sinon indéfinis). **Persister un id de DOMAINE** dans le Model (pas le `slot`/`gen` d'exécution) — un handle d'exécution re-fondu casse à la reprise `storage:own`.
- **Capacité `analyse:eval`** : aucun `Cmd` v1 n'**évalue un script ANALYSE paramétré à la demande** (`chart:read`/`OnSeries` ne lit qu'une série **déjà montée**) ⇒ **load-bearing pour tout backtest** + l'optim de params (walk-forward/grid-search). Ajouter une capacité **hôte-médiée, default-deny** `analyse:eval` (instancier un `OnSeries` paramétré pendant un backtest). Backtest = **ANALYSE dataflow + harness APP** (signaux entrée/sortie + position via `scan` + PnL en flux causal sur barres), **pas** un fold APP brut ⇒ réutilise le moteur efficace, hérite du no-repaint. Le **mark-to-market LIVE doit se valider à la barre CLÔTURÉE (I3)** (intra-tick = provisoire, façon zigzag §3.2.8) — sinon lire high/low en formation = repaint.
- **Sucre `m with { … }`** (mise à jour de record) : **remonter en v1** (`Answer(key) -> ( m with { picked: key, phase: suspense }, … )` au lieu de réécrire les 5 champs). C'est le levier d'ergonomie #1 du plan APP (TOUT `update` en dépend). **Pas de spread `{...m}`** — l'idiome canonique est **`m with {…}`** ; Lezer 0-conflit re-vérifié (le `{` en tête de valeur est déjà géré). B2 (walker) doit désucrer `with` en reconstruction de record partagée.
- **Confiance WASM = provenance serveur** : un module **acheté/importé** est livré en **WASM seul** (source Flux **jamais** fournie) ⇒ l'**audit statique du `view` est impossible** sur l'artefact. La confiance ne vient donc PAS d'un audit-avant-exécution mais de **default-deny + sanitizer + realm isolé** À L'EXÉCUTION, **plus** la **compilation Flux→WASM faite par l'HÔTE à la publication** (audit côté serveur ⇒ le binaire **est** la source auditée). Conséquence P1/archi : l'artefact WASM **est** la frontière de confiance et la protection d'IP ; un module tiers reste **non-fiable** côté consommateur (le modèle de capacités/bac-à-sable est load-bearing). Hors-P1 pur (capacités = post-v1) mais à ne pas contredire dans le codegen.

**Décisions load-bearing en tête de P1** (cheap maintenant, chères à rétro-ajouter) : **I1** warm-up vs I6 byte-identité (convention = kernel natif + golden E2) · **I2** déterminisme FP cross-machine (calcul f64 ; replay same-runtime) · **I12** isolation des fautes entre scripts du Worker partagé (`insts` Map l.91 partagée) · **I10** fixer N_max/maxBricksPerBar/budget. Détail + 24 importants/13 mineurs/8 futurs + 9 faux-positifs = `HANDOFF-flux-gaps.md`.

**✅ Résolutions du cluster « décisions » INTÉGRÉES dans le DESIGN** (prose normative, dans leurs sections d'origine) : B1 récursion `def` acyclique → `[ErrTotalRec]` (**§3.2.3** + liste d'erreurs §3.2.5) · B2 codegen = **compile vers WASM** (via Binaryen ; interpréteur de DAG gardé pour edit/debug & live-preview), JAMAIS de `new Function`/`eval`/blob-JS — WASM ≠ eval-JS (sandboxé, CSP `wasm-unsafe-eval`) (**§7.2**) ; WASM = v1 **du langage** motivé par déterminisme/distribution/équivalence (**pas** la vitesse : ni SIMD ni gain de fusion) ⇒ porte l'**invariant I7 interpréteur ≡ WASM bit-à-bit** (sibling d'I6, gate de compilation, transcendantaux via det-math) (**§7.2** + §8.1) · I1 warm-up=kernel, byte-identité premières barres (**§8.1** invariant I6) · I2 f64 (FP de WASM strictement spécifiée ⇒ déterminisme cross-machine pour le replay/anti-triche, au-delà du seul same-runtime ; les valeurs `decimal`/entières sont bit-identiques cross-machine par construction) (**§7.2**) · I12 isolation des fautes par quarantaine (**§7.2**) · I10 constantes N_max=10k/maxBricks=1k/maxNodes=1024/build≈2s (**§3.2.7**) · I3 versionnement additivité stricte + `langVersion` (**§4.6**) · I5 table de vérité `na` (**§3.2.5**) · I8 tick/order-flow hors-scope v1 (**cadre Produit**) · I24 alertes local-v1/distant-P7 (**§12**) · I13 frontière byte-identité kernel vs scan custom (**§7.2**). **Durcissement OPTIONNEL** (hors P1, worktree dédié) : audio→fichier statique + retirer `blob:` de `worker-src` ⇒ no-blob-JS imposé par CSP. (Repo : seul blob-JS expédié = métronome audio `sound.js:3827` ; `eval`/`new Function` déjà CSP-bloqués ; engine/path/stats-worker = fichiers statiques.)
