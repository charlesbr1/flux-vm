# DESIGN — Flux : récursion bornée (`rec`) & schémas de récursion — dissoudre la friction de totalité (ADDITIF au gel P0)

## 0. Comment lire — statut

**ADDITIF au gel P0 — statut DESIGN SCELLÉ 2-CLEAN 2026-07-23 (rounds 4+5), pré-implémentation.** Proposé 2026-07-23 ; l'intégration au master (C36, affinage `[ErrTotalRec]`, extension métathéorie §3.2.3) reste sous sign-off owner à l'armement de la 1ʳᵉ tranche R (§5/§18.5). Ce doc spécifie comment un **algorithme naturellement récursif s'écrit récursivement en Flux** — sans rien céder du pilier 1 (« total, pas Turing-complet », lang §3.5/§3.6 ; guide 01/14). Périmètre d'amendement, annoncé franchement :

- **1 forme de grammaire neuve** — le modificateur de définition `rec(…)` post-params (candidat **C36**, §5 — contextuel, mécanique C28, 0-conflit) ; ce doc n'est donc **pas** dans la famille « 0 symbole de grammaire » de collections/screener, et il l'assume : c'est un amendement de LANGAGE, gouverné comme C20–C35.
- **`[ErrTotalRec]` AFFINÉ, jamais affaibli** — le rejet passe de « cycle dans le graphe d'appels `def` » (lang §3.2.5) à « cycle **sans borne déclarée ni dérivable** ». Tout programme aujourd'hui légal reste légal et identique ; tout programme aujourd'hui rejeté sans annotation reste rejeté.
- **0 sorte, 0 hauteur de treillis, 0 flèche** — les continuations défonctionnalisées sont des `variant` ordinaires, la pile un `vec` ordinaire (lang §3.2.1/§3.2.3 intouchés ; il n'y a toujours **pas de function kind**).
- **0 kind neuf, 0 contrat §8.1 rouvert, 0 forme d'exécution neuve** — chaque étage **s'abaisse vers les kernels gelés** (`loop(max, init, step, until)` lang §3.5, `vec.push/pop` lang §4.6.3/collections §3.1, `variant`/`match`) ⇒ interpréteur ≡ WASM ≡ serveur byte-identiques (I7) **par construction**, `verifyPack` voit du Flux-noyau, l'optimiseur §7.1 voit des formes qu'il connaît déjà.
- **Dépendances** : `loop … until` (spec gelée lang §3.5, **non câblée** à ce jour — tranche T-K1 §8) ; complétions `vec.push/pop` (lang §4.6.3, item Q-col-2) ; `Deque` (collections §3.2, pour la variante BFS de `worklist`) ; `Tree`-schèmes (collections §3.5, déjà spécifiés).
- **Coordination architecture runtime (plan owner « étages 0–2 », 2026-07-23 — audité et spécifié par [`DESIGN-flux-bounded-loops.md`](DESIGN-flux-bounded-loops.md) ; à CHALLENGER au seal, pas à valider par défaut).** Deux axes **ORTHOGONAUX** : les étages **R1–R4** d'ici = axe LANGAGE (comment la récursion s'écrit et s'abaisse) ; les étages **0–2** du plan runtime = axe ARCHITECTURE (comment les HO s'exécutent). **Fait dimensionnant** : sous l'as-built **DÉPLIÉ**, `loop(max)`/`rec(max:)` coûtent `max × corps` en **NŒUDS** (`maxNodes` 3 072, lang §3.2.7) ⇒ le `max` praticable est **petit** ; sous l'**étage 1** (HO = **1 nœud**, vraie boucle wasm bornée par cap CONST, arène dimensionnée au compile — pilote `vec.sort`), le « `max` large-mais-honnête » de §3.0 devient réel et le `until` s'émet en `br_if` (l'économie de travail). **Séquencement** : T-K1/T-R2/T-R4 visent le nœud-boucle étage-1 comme **cible d'émission** dès qu'il existe (le dépliage restant l'**ORACLE CI** — la machinerie rouler/dérouler déjà prouvée byte-identique), **sans** en dépendre pour la SÉMANTIQUE (le select-gating déplié reste conforme, à petit `max`) ; T-R1 (élaboration) et T-R3 (kernels hôte) sont insensibles à l'étage ; `worklist`/`hylo` se spécifient directement comme **kernels étage-1** (1 nœud, arène). La mission « généraliste » du plan runtime (tri 10k, `Map`/`Set` O(log N), BFS/Dijkstra bornés) est le **même mouvement** que R3 — les deux plans se servent l'un l'autre ; et son « REJETÉ : fonctions première-classe » est exactement l'axiome qui rend R4 possible (§3.4).
- **Non-buts** : Turing-complétude ; `unsafe` non-borné (la position lang §3.5 — opt-in pesé, déconseillé — est **inchangée**, et cet additif en réduit encore le besoin) ; sized types ; inférence générale de terminaison (indécidable — jamais).

---

## 1. Thèse — la totalité n'est pas la friction ; la RESTRUCTURATION l'est

Le contrat du pilier 1 est le bon et ne bouge pas : toute exécution termine, le coût d'un pas est connu à la compilation, le rejet est un verdict de compteurs déterministes, jamais un timeout (lang §3.2.7). Mais le prix payé **aujourd'hui** par l'auteur n'est pas « déclarer une borne » — c'est **réécrire la forme de son algorithme** : un calcul qu'il pense récursivement (diviser-pour-régner, parcours, backtracking) doit être **manuellement transformé** en `scan`/`loop`/`fold` avant même de compiler. Cette transformation est mécanique — c'est un théorème : toute récursion se réalise en boucle + pile explicite — et **tout ce qui est mécanique appartient au compilateur, pas à l'auteur**.

D'où la doctrine de cet additif, en une ligne :

> **La borne se déclare ou se dérive, jamais ne se devine — et la forme récursive reste.**

Trois conséquences structurantes :

1. **0 puissance expressive ajoutée.** Chaque étage (§3) s'abaisse vers `loop` + données ; la classe par-pas reste la récursion primitive (§2, ligne théorie). On achète de l'**ergonomie gouvernée**, pas de la puissance — exactement le rapport de `?.`/`??` (C34) au noyau : du sucre dont le désucrage est épinglé.
2. **Le budget reste le juge.** `rec` donne un coût statique `max × pire-bras`, jugé sur le DAG comme tout le reste (`maxNodes` 3 072, `N_max` 10 000, lang §3.2.7) ; dépassement ⇒ `[ErrTotal]` **à la compilation**, borne nommée.
3. **La dernière pièce, mesurée et non proclamée.** Après collections (les trois faces + les schèmes d'arbre), la seule classe de friction-totalité restante identifiée est l'algorithme naturellement récursif ; §7 (cookbook) sert de **preuve par énumération** : chaque algorithme récursif classique du domaine reçoit sa forme, et ce qui reste inexprimable (§6) est exactement ce que la plateforme **veut** refuser (la μ-recherche non bornée = l'onglet gelé). La preuve d'expressivité lang §3.6 s'étend d'une ligne : `fonction récursive → def … rec(…) / schémas`.

---

## 2. État de l'art — ce que font les langages totaux ou bornés (survol dirigé)

Rassemblement des mécanismes éprouvés, chacun jugé à l'aune de Flux (dimensionnel, borné-const, second-class lambdas, I7). **La colonne « verdict » est le design** : chaque ligne alimente ou écarte un étage de §3.

| Famille | Mécanisme | Leçon pour Flux | Verdict |
|---|---|---|---|
| **Dataflow synchrone** — Lustre/SCADE 6 (la lignée revendiquée, guide 01) | Itérateurs d'ordre supérieur `map`/`fold`/`mapfold` sur tableaux bornés ; **récursion STATIQUE** de nœuds, déroulée par KCG à l'élaboration (paramètres statiques) | Nos kernels lang §3.5 SONT les itérateurs ; la récursion statique industrielle-certifiée (DO-178) valide un étage d'**élaboration** sans forme runtime | **→ R1** |
| **Élaboration compile-time** — C++ templates, Zig `comptime`, VHDL/Verilog `generate`, Chisel | Récursion sur valeurs **const**, entièrement déroulée ; budget d'expansion (depth limits) | Le déroulé vit dans l'**inliner existant** (dag) ; les gardes existent déjà (anti-DoS ×64 front-end + verdict `maxNodes` sur le DAG, lang §3.2.7) | **→ R1** |
| **Preuve & vérification** — Coq (`Fixpoint`/mesure), Agda, Lean 4 (`termination_by`, et `partial_fixpoint` 2025 pour le non-total), Idris, F\*/Dafny/Why3 (`decreases`/`variant`), ACL2 | **Mesure décroissante** sur un ordre bien fondé : l'annotation-UX standard de la récursion prouvée ; le « fuel pattern » (un nat qui décroît) comme repli universel | Flux **simplifie** le mécanisme : toute mesure vit dans un domaine **borné** (const, range d'`input` §3.2.4(c), capacité `N`) ⇒ la mesure donne la terminaison **ET le budget** — ce que `decreases` seul ne donne pas | **→ `rec(dec:)`** |
| **Sized types** — Agda sized, MiniAgda | Les tailles dans les types, décroissance vérifiée par le typeur | Machinerie de treillis lourde (un axe de type neuf), coins d'unsoundness connus ; la mesure-sur-domaine-borné rend le même service sans toucher §3.2 | **écarté** |
| **Schémas de récursion** — « bananas » (Meijer et al.), `recursion-schemes` ; cata/ana/para/**hylo** | La récursion factorisée en combinateurs sur structures ; la **fusion hylo** (construire∘consommer sans matérialiser) | `tree.fold`/`scanUp`/`scanDown`/`Tree.unfold` (collections §3.5) sont déjà cata/ana ; il manque le **hylo fusionné** et le **worklist** génériques | **→ R3** |
| **Défonctionnalisation** — Reynolds 1972 ; Danvy (« defunctionalize the continuation ») | Récursion générale ⇒ CPS ⇒ continuations = **constructeurs de variant** ⇒ machine à pile de **données plates** | L'accord est **exact** avec « pas de function kind, lambdas second-class, tout est plain data » (lang §3.2.3) : la continuation défonctionnalisée EST un `variant` Flux | **→ R4** |
| **TRMC / réutilisation** — OCaml `[@tail_mod_cons]`, Koka/Lean (Perceus, FBIP) | Récursion « modulo constructeur » compilée en boucle sans frames ; réutilisation in-place | Élision de frames pour les contextes-constructeurs = **optimisation** de R4, pas un étage ; rejoint la donation in-place A13 | **note d'opt, différée** |
| **Industriels bornés** — eBPF (trajectoire : no-loops → `#pragma unroll` → bounded loops → `bpf_loop` → open-coded iterators) ; **WUFFS** (bornes par slices, 0 récursion) ; **Starlark** (récursion interdite, `for` sur données) ; **Dhall** (fold-only) ; P4 | Un langage total qui vit prend **inévitablement** des étages d'ergonomie successifs sous la pression des auteurs (eBPF en a empilé quatre en réaction) ; l'interdiction sèche est viable (Starlark/WUFFS) mais à friction documentée (Dhall) | **valide l'approche par étages, conçus d'un coup plutôt que subis** |
| **Requêtes** — SQL `WITH RECURSIVE` + `MAXRECURSION`, Cypher `*1..k` ; **Datalog/Flix** (fixpoint stratifié sur domaine fini, semi-naïf) | La borne déclarée **côté requête** est l'UX grand public de la récursion bornée ; le fixpoint-sur-domaine-fini est un worklist déguisé | **→ `rec(max:)` ; le fixpoint = recette worklist, pas d'axe neuf** |
| **Grand public** — Excel `LAMBDA` (+ limite de profondeur) et calcul itératif (`maxiter` + ε) ; toute lib numérique (`maxiter`+`tol`) | Le couple **plafond + sortie anticipée** est LE contrat universel de « itérer jusqu'à convergence » | **→ T-K1 : câbler le `until` de `loop`** (déjà dans la signature gelée §3.5) |
| **GPU/shaders** — traversée BVH à **pile bornée** en registres ; traversée **stackless** par liens parents | La défonctionnalisation manuelle sur cible sans pile est l'état de l'art GPU ; le stackless-par-handles est exactement le `Tree` node-pool (collections §3.5) — c'est pourquoi `tree.fold` n'a pas besoin de pile | **valide R3/R4 ; déjà incarné côté Tree** |
| **Théorie** — LOOP/PR (Meyer-Ritchie), System T, Turner « Total Functional Programming » (2004) | Bornes const + boucles = classe **récursive-primitive** ; le seul manque vs Turing = la **μ-recherche non bornée**. Fait de domaine : en `f64` (53 bits), « itérer jusqu'à convergence » a **toujours** une borne statique (bisection ≤ quelques dizaines de rounds, Newton ~6–7 depuis un seed encadré — le `nroot` à 24 rounds du guide 04 est déjà généreux) | **le bord assumé §6 : rien du domaine n'y vit** |

---

## 3. Le modèle — une doctrine de borne, quatre étages

### 3.0 La doctrine de borne (le cœur normatif)

**Sources de borne, par ordre de préférence :**

1. **DÉRIVÉE** d'une constante déjà déclarée — la capacité `N` d'un `vec`/`Deque`/`Tree`/`Map` parcouru, la longueur const d'un `window`, le **haut de range d'un `input(lo..hi)`** (lang §3.2.4(c) : l'input sans range borné est déjà rejeté ; le pire-cas `hi` est déjà la règle d'allocation). Zéro annotation à inventer : la borne était déjà dans le programme.
2. **DÉCLARÉE** — `rec(max: k)`, `k` const-foldé ≤ plafonds §3.2.7. Une borne s'écrit en une annotation, comme un `loop(max, …)` s'écrit aujourd'hui.
3. **JAMAIS devinée, jamais wall-clock** — pas d'inférence de terminaison générale, pas de gas dynamique, pas de timeout (« verdict = compteurs déterministes seuls », lang §3.2.7).

**Sémantique de `max` (ÉPINGLÉE, auteur-facing) :** `max` compte les **APPELS** de la fonction pour une évaluation (le TRAVAIL total), **pas la profondeur** — sur un diviser-pour-régner, la profondeur est `log n` mais le travail `n`, et c'est le travail que le budget de coût consomme. La pile en dérive (`≤ max` frames) ; le driver interne en dérive (`≤ 2·max + 1` pas : chaque appel pousse une frame, chaque frame est dépilée exactement une fois). Le coût statique facturé au DAG = `max × pire-bras` ; `Mem_max`/A13 planifient `vec(Frame, max)` comme tout tampon. *(Raffinement différé §9 : `depth:` optionnel pour dimensionner la pile plus serré que `max` quand la profondeur est log-bornée.)*

**Budget ≠ exécution (ÉPINGLÉ — la loi qui rend le `max` large confortable) :** `max` est un **plafond**, pas un compte. À l'**exécution**, la machine s'arrête au **premier cas de base** (le `until` du driver — pile vide en R4, `Done` en R2) : les rounds au-delà **n'existent pas**. Un `rec(max: 1000)` qui aboutit en 12 appels coûte **12 pas** (+ 12 tests `until`, O(1) chacun). *(Précision d'implémenteur — deux réalisations CONFORMES du même contrat : l'engine actuel **DÉPLIE** les HO au lowering (`loop` = `max` rounds en nœuds — as-built collections/compute) ; l'arrêt anticipé s'y réalise en **select-gating** — chaque round gardé par le drapeau `Done`, valeur et octets identiques, mais travail runtime ≈ `max` rounds gués. La réalisation à **vrai nœud de boucle** (wasm `br_if`) livre en plus l'économie de travail réelle. T-K1 épingle la SÉMANTIQUE — pré-test : un état initial déjà convergé ⇒ 0 pas — et le select-gating y suffit ; le nœud de boucle est l'optimisation de suite, même contrat d'octets. Le budget STATIQUE est identique dans les deux cas.)* Ce qu'un grand `max` coûte réellement : **(a) au ledger statique** — le pire-cas `max × pire-bras` est facturé au budget compile-time (c'est le prix de « coût d'un pas connu avant d'exécuter », et c'est lui que `[ErrTotal]` juge — un `max` généreux sur un corps lourd peut donc être **rejeté à la compilation**, jamais ralenti à l'exécution) ; **(b) en mémoire, R4 seulement** — la pile `vec(Frame, max)` est dimensionnée à `max` (planifiée A13, comptée dans l'empreinte d'instance) ; **R2 est O(1) d'état et R1 n'a aucune forme runtime : `max`/la mesure n'y coûtent rien en mémoire**. Le geste normal est donc « `max` large-mais-honnête » en R2, « `max` juste » (ou `depth:`, §9) en R4.

**Budget épuisé (ÉPINGLÉ) :** si l'évaluation atteint `max` appels sans cas de base, le résultat est **`na` + diagnostic** (le canal du `push`-à-plein, collections §4 règle 1) — déterministe (fonction pure des données ⇒ I7 tient), **jamais** une valeur partielle, jamais une interruption. Loi contrastive, à graver dans la doc-as-data : **`loop(max)` rend la valeur du round `max`** (son contrat est « `max` rounds SONT le programme » — padding par point fixe, guide 04) ; **`rec(max:)` rend `na` au-delà de `max`** (son contrat est « l'algorithme TERMINE sous `max` — sinon absence »). Deux contrats, deux outils, zéro ambiguïté.

**`rec(dec: p)` (la borne dérivée, v1) :** `p` désigne un paramètre-mesure. Exigences décidables : (i) chaque auto-appel passe pour `p` une forme **manifestement décroissante** `p − c`, `c ≥ 1` const-foldé (v1 ; les formes log — `p/2` — sont le raffinement §9) ; (ii) le **max statique de `p`** est lisible au site d'appel : const, haut de range d'`input`, ou capacité/longueur const. Alors `max = max statique de p ÷ c` — dérivé, pas écrit. Si le max de `p` n'est pas lisible ⇒ erreur qui **montre** le `rec(max:)` à écrire.

**Portée v1 :** auto-récursion **directe** (`f` appelle `f`). La récursion **mutuelle** (SCC → un variant d'états/frames commun — le mécanisme R2/R4 la couvre naturellement) est **différée** §9 : rare dans le domaine, et le découpage garde les tranches petites.

### 3.1 R1 — récursion STATIQUE (élaborée) : le déroulé const

**Quoi.** Un `def` auto-récursif dont la mesure est **const à l'élaboration** (tous les sites d'appel passent des valeurs const-foldées, décroissance manifeste vers un cas de base const) est **déroulé par l'inliner** — chaque appel devient un site d'inline de plus, exactement le pipeline existant (dag : « INLINING des `def` par site d'appel »). Aucune forme runtime, aucun `rec` requis (recommandation §10 Q4 : détection silencieuse, précédent A13 « l'auteur n'écrit rien ») — `rec(dec:)` explicite admis pour la lisibilité.

```flux
def pow_int(x, n) = if n == 0 then 1 else x * pow_int(x, n - 1)   // R1 ssi n const au site
plot pow_int(close / sma(close, 20), 4)                            // déroulé : 4 multiplications inline

def cascade(x, stages) =                                           // chaîne de biquads, profondeur const
  if stages == 0 then x else cascade(biquad(x), stages - 1)
```

**Gardes (existantes).** Terminaison de l'élaboration = décroissance const manifeste ; explosion (un `fib(n)` const à double appel = 2ⁿ sites) = coupée par l'anti-DoS front-end ×64 puis jugée par le verdict `maxNodes` sur le DAG (lang §3.2.7) — `[ErrTotal]` nomme la chaîne d'unroll. Le DAG résultat est un DAG ordinaire : métathéorie lang §3.2.3 inchangée (l'inlining termine, l'argument gagne le cas « cycle à mesure const décroissante »).

**Couvre.** Puissances/produits const, cascades de filtres, niveaux d'ondelette/pyramide, dépliages de structure à profondeur fixe — tout ce que SCADE/Zig/templates couvrent en pratique.

### 3.2 R2 — récursion TERMINALE bornée → `loop`

**Quoi.** Un `def` auto-récursif annoté `rec(max:|dec:)` dont **chaque auto-appel est en position terminale** (le résultat entier d'une branche `if`/`match`) est réécrit mécaniquement en `loop`.

```flux
def gcd(a, b) rec(max: 64) =
  if b == 0 then a else gcd(b, a % b)

def firstHit(v, target, i) rec(dec: i) =              // i décroît de 1, borné par la capacité de v ⇒ max dérivé
  if i < 0 then na
  else if v[i] == target then i
  else firstHit(v, target, i - 1)
```

**Abaissement (ÉPINGLÉ).** État = `record` des paramètres ; corps → un pas rendant `variant{ Done(ρ) | Next(État) }` (chaque branche-base → `Done(r)`, chaque auto-appel terminal → `Next(état')`) ; driver = `loop(max, Next(init), pas, until: isDone)` ; extraction du `Done`, sinon `na` + diagnostic (§3.0). Quatre formes gelées (`record`, `variant`, `match`, `loop until`), zéro forme neuve — le compilé est **au bit près** ce que l'auteur discipliné écrirait à la main aujourd'hui, et `until` (T-K1) fait que les rounds après convergence n'existent pas.

**Non-terminal ⇒ pas d'erreur sèche :** le routeur §3.0/§5 réoriente vers R4 ou un schéma R3.

### 3.3 R3 — schémas & kernels (bibliothèque : 0 grammaire, routines épinglées)

L'étage « la récursion que vous n'écrivez pas ». **Déjà au gel** : `scan`/`stateful` (la récursion sur le temps), `tree.fold`/`tree.scanUp`/`tree.scanDown`/`tree.scanDownBatch`/`Tree.unfold` (la récursion structurelle, collections §3.5 — l'hôte pilote, borne = `N` du pool), `loop … until` (lang §3.5). **Deux kernels d'ordre supérieur manquants**, même discipline que collections (kinds host-implémentés, lambdas second-class éliminées au site `[Call]`, routines épinglées I7, SSOT de signature à sceller côté collections — §10 Q3) :

- **`worklist(max, seeds, (item, acc) -> record{ acc: A ; push: vec(κ, K) }) -> A`** — le parcours à agenda : l'hôte tient la pile (`vec` push/pop — LIFO/DFS ; variante `worklist.bfs` sur `Deque`, collections §3.2, dont la spec cite déjà « work-list, front BFS » comme résidu user-land). `max` = items traités (doctrine §3.0) ; ordre de traitement ÉPINGLÉ (LIFO : dernier poussé d'abord ; les `push` d'un item empilés en ordre de vec) ; saturation d'agenda ⇒ item non poussé + diagnostic (règle 1 collections). Couvre : flood/composantes, propagation sur grille, backtracking simple, Dijkstra/A* borné (couplé `topK` ; `Heap` reste différé, collections §3.2).
- **`hylo(max, seed, (s) -> variant{ Leaf(ρ) | Split(vec(S, K)) }, (vec(ρ, K)) -> ρ) -> ρ`** — diviser-pour-régner **sans matérialiser l'arbre** (fusion ana∘cata : `Tree.unfold` puis `tree.fold` sans le `Tree(κ,N)` intermédiaire — la déforestation des « bananas »). `max` = nœuds visités. Couvre : simplification de polyligne (RDP), quickhull, tri-fusion pédagogique, découpe adaptative.
- **Recette, pas un kernel — la PD/mémoïsation :** `récursion + mémo ≡ fold sur une table bornée en ordre topologique` (un `vec`/`Map` + `fold`/`scan`) — chapitre cookbook §7, car le piège classique « il me faut la récursion pour Levenshtein/Kadane/knapsack » se dissout en deux lignes de fold.

### 3.4 R4 — récursion GÉNÉRALE bornée : la défonctionnalisation

**Quoi.** Un `def` auto-récursif annoté `rec(max:|dec:)` dont des appels sont **non-terminaux** (du travail reste après le retour — y compris plusieurs appels par corps). Le compilateur applique le pipeline textbook, **épinglé** :

1. **CPS locale** du corps (les contextes d'appel deviennent des continuations) ;
2. **Défonctionnalisation** (Reynolds) : **un constructeur de `variant Frame` par site d'appel récursif**, charge = les vivantes du contexte (analyse de vivacité statique — la même discipline qu'A13) ;
3. **Machine** : état = `record{ stack: vec(Frame, max) ; ret: ρ|na ; … }`, transitions par `match` sur la frame ; **ordre d'évaluation ÉPINGLÉ = gauche-droite source** ;
4. **Driver** = `loop(2·max + 1, …, until: pile-vide)` ; résultat = `ret`, sinon `na` + diagnostic (§3.0).

```flux
/// simplification RDP — écrite récursive, compilée en machine à pile
def rdp(pts, lo, hi, eps) rec(max: 512) =
  { k = farthest(pts, lo, hi)
    if k.dist <= eps then Vec.of([pts[lo], pts[hi]])
    else joinDedup(rdp(pts, lo, k.i, eps), rdp(pts, k.i, hi, eps)) }   // 2 appels non-terminaux
```

**Pourquoi c'est LE bon mécanisme pour Flux précisément.** Le langage a **déjà** interdit tout ce qui rend la défonctionnalisation pénible ailleurs : pas de function kind ⇒ les continuations n'ont **aucune** représentation à inventer, ce **sont** des `variant` de surface (C29/C30) ; value-semantics + liveness A13 ⇒ la pile tourne en place, 0 alloc ; l'artefact final = kernels gelés ⇒ byte-identité trois-côtés, provenance `verifyPack`, optimiseur et coût **hérités**. La contrainte structurante du langage (tout est plain data) est exactement l'invariant de sortie de la transformation — c'est rare, et ça vaut d'être exploité.

**Diagnostics dans le généré :** chaque frame/transition porte l'ancre source de son site d'appel (la même identité lexicale épinglée qui ancre A13/PRNG) ⇒ toute erreur/coût se rapporte **au trait récursif source**, jamais à la machine. Sans ce mapping l'UX est inacceptable — c'est un livrable de la tranche, pas un polish.

**Optimisations différées (§9) :** élision TRMC des frames en contexte-constructeur ; frames en SoA ; `depth:` pour la pile.

---

## 4. Pourquoi pas… (alternatives écartées, avec raisons)

- **Relever les plafonds et vivre en `loop`** — ne traite pas la friction (la restructuration reste) et dilue la valeur des bornes : un budget qui admet 10⁶ par pas n'est plus un budget de frame.
- **Gas/fuel runtime (EVM-style)** — verdict data-dépendant à l'exécution = l'anti-modèle exact de §3.2.7 (« jamais tué en cours d'exécution »).
- **`unsafe` non-borné** — position lang §3.5 inchangée ; chaque étage ci-dessus retire un argument de plus à l'ouvrir.
- **Sized types** — §2 : le service est rendu par la mesure-sur-domaine-borné sans axe de treillis neuf.
- **Récursion des lambdas** — hors sujet par construction (anonymes, lang §3.2.3) ; la récursion passe par `def`, point.

---

## 5. Grammaire — le modificateur `rec` (candidat **C36**, à intégrer au master à l'armement)

```
defStmt = [DOC] "def" IDENT "(" [params] ")" [recMod] "=" expr ;
recMod  = "rec" "(" recArg { "," recArg } ")" ;
recArg  = ( "max" ":" constNat ) | ( "dec" ":" IDENT ) ;          (* constNat const-foldé ≤ plafonds §3.2.7 *)
```

**0-conflit, mécanique C28.** Dans le `defStmt` gelé (lang §4.1.2 : `")" "="`), la position entre `)` et `=` n'admettait **aucun** token ⇒ un IDENT y était illégal ⇒ `rec` s'y `@extend` en mot-clé **à cette seule position** (sous-classe contextuelle « modificateur de DÉFINITION », le symétrique postfix du préfixe `visMod`/C32, tranché lookahead-1 : `rec` suivi de `(` ⇒ `recMod` ; la grammaire n'offre aucune autre continuation). `rec` reste `IDENT` **libre partout ailleurs** (les cinq slots de liaison C28, les binds — un `rec = …` de surface parse inchangé). Strictement ADDITIF : aucun parse valide existant ne change ; `max`/`dec` sont des labels d'argument (C28e), pas des réservations.

**Statut :** C36 + l'affinage `[ErrTotalRec]` + l'extension métathéorie (lang §3.2.3 : le cas « cycle à borne déclarée/dérivée » — l'élaboration R1 termine par décroissance const ; R2/R4 ne créent **pas** de cycle dans le DAG, le résiduel est un nœud `loop`) s'intègrent au master **à l'armement de la première tranche R**, sous sign-off owner, re-scellement 2-CLEAN (lang §18.4). D'ici là, seul le renvoi §3.5/§18.5 du master pointe ici.

---

## 6. Les bords honnêtes — ce que ça NE fait toujours pas (et c'est voulu)

- **μ-recherche non bornée** : « itère jusqu'à trouver, sans plafond ». En `f64` sur ce domaine, le plafond existe toujours (§2, ligne théorie) ; ce qui n'en a pas est un onglet gelé, pas un indicateur.
- **Interpréteur d'entrée arbitraire** : un eval de programme fourni par les données reste borné par `max` — un méta-interpréteur Flux-dans-Flux total à profondeur bornée est exprimable (R4), l'illimité jamais.
- **Ackermann & co.** : hors récursion-primitive-bornée par construction — c'est la frontière de classe, assumée et documentée (guide 14).
- **Terminaison inférée sans borne** : jamais — la borne se déclare ou se dérive (§3.0), le compilateur ne « croit » aucune récursion.

---

## 7. Cookbook — l'algorithme récursif classique → sa forme Flux (chapitre guide + corpus)

La table est le **critère d'armement** de R4 (§8) et le contenu d'un chapitre guide (« Écrire récursif en langage total ») ; chaque ligne devient un exemple de la bibliothèque §16 lang.

| Algorithme | Étage | Borne (source) |
|---|---|---|
| puissance/produit const, cascade de filtres, niveaux d'ondelette | **R1** | const au site |
| gcd, Collatz-borné, recherche binaire, Newton/bisection | **R2** (ou `loop until` nu) | `max:` ou `dec:` sur range/capacité |
| EMA-famille, SAR, zigzag, cumuls | **déjà `scan`** (récursion temporelle) | — (le temps porte) |
| agrégats/layout d'arbre, treemap | **déjà `tree.*`** (collections §3.5) | `N` du pool |
| RDP, quickhull, découpe adaptative, tri-fusion | **R3 `hylo`** (ou R4 en récursif assumé) | `max:` nœuds |
| flood/composantes, propagation, Dijkstra/A* borné | **R3 `worklist`** | `max:` items |
| Levenshtein, knapsack, Kadane — toute PD | **recette fold-sur-table** (§3.3) | dimensions de table |
| backtracking (motifs, contraintes) | **R4** | `max:` appels |
| Ackermann, μ-recherche | **refusé** — §6 | — |

---

## 8. Implémentation — carte, tranches, critères

**Carte des modules touchés** (repérage vérifié en source) : `infer.ts` — `defStack` (l.947) et le rejet `[ErrTotalRec]` (l.7657, dont le message cite déjà « la récursion passe par scan/loop bornés ») deviennent le **routeur** §3.0/§5 ; typage du `def`-en-scope-dans-son-corps ; **passe d'abaissement AST→AST neuve** (R2/R4) en amont de `dag.ts` ; `dag.ts` — l'inliner (l.12) apprend le déroulé R1, le re-rejet défensif (l.8585) apprend l'exemption ; `cost.ts` — `max × pire-bras` ; `opt.ts` — corpus de neutralité (formes générées = formes connues) ; **interp/wasm : intouchés** hors T-K1 (c'est tout l'intérêt de l'abaissement vers les kernels gelés) ; éditeur (quick-fixes, hover doc-as-data §10.5 lang) ; tests : goldens §16, metamorphic, grammar-fuzz (C36), coût, byte-identité trois-côtés.

**Tranches, dans l'ordre (chacune scellée 2-CLEAN) :**

| Tranche | Contenu | Taille | Gate |
|---|---|---|---|
| **T-K1** | câbler `until` de `loop` (spec gelée §3.5, absente d'interp/wasm à ce jour) + golden convergence | S | aucune — **à faire d'abord** : le plus gros gain de friction quotidien de tout le doc |
| **T-R2** | `rec(max:\|dec:)` terminal → `loop` ; C36 ; routeur d'erreur v1 | S–M | T-K1 |
| **T-R1** | déroulé const à l'inliner ; gardes budget ; router « const détecté » | S–M | aucune (indépendante) |
| **T-R3** | `worklist` (+ `.bfs`), `hylo` — SSOT signatures côté collections | M | complétions `vec` (Q-col-2) ; `Deque` (S4) pour `.bfs` |
| **T-R4** | défonctionnalisation générale ; mapping diagnostics ; corpus opt | M–L | **gated sur preuve de besoin** : les lignes du cookbook §7 que R1–R3 laissent inélégantes (attendu : backtracking + RDP-récursif-assumé) |

**Séquencement vs plan runtime owner (étages 0–2, §0) :** ordre recommandé — étage 0 (hygiène CSE entière/SoA) puis **pilote étage 1 (`vec.sort`) AVANT T-K1/T-R2**, pour que le premier `until`/`rec` naisse directement dans le nœud-boucle réel ; sinon T-K1 livre le select-gating déplié (conforme, petit `max`) et migre à l'étage 1 sous l'oracle-dépliage. T-R1/T-R3 ne dépendent pas de l'étage.

**Critère de « dernière pièce » (la question ouverte de la thèse) :** après T-R3, re-balayer le cookbook et les portages (le guide 14 note qu'une classe de scripts est intraduisible **à cause du non-borné** — mesurer ce qui reste). Si la liste résiduelle est vide ou anecdotique, T-R4 peut rester en réserve spécifiée — le design complet existe, le coût n'est engagé que si le besoin est réel.

---

## 9. Différés (v2+, listés pour ne pas les redécouvrir)

- **Récursion mutuelle** (SCC → variant d'états/frames commun — mécanique déjà décrite, périmètre seul différé) ;
- **Mesures log** (`dec:` sur `p/2` ⇒ borne `⌈log₂⌉` — bisection/binaire à budget serré) ;
- **`depth:`** (pile dimensionnée profondeur, `max` restant le travail) ;
- **Élision TRMC** des frames constructeur ; frames SoA ;
- **`fix` stratifié** (Datalog-style) si un vrai cas l'exige — jusqu'ici couvert par `worklist`.

## 10. Questions ouvertes (owner)

- **Q1 — budget épuisé** : `na` + diagnostic (recommandé §3.0, loi contrastive avec `loop`) vs valeur-partielle. La valeur-partielle est rejetée par le design (non-compositionnelle, masque le bug) — confirmer.
- **Q2 — kinds de mesure admis pour `dec:`** : const / range d'`input` / capacité-longueur const (recommandé) — faut-il admettre `osc` borné ?
- **Q3 — SSOT `worklist`/`hylo`** : signatures exactes à sceller **côté collections** (ce doc porte la sémantique, collections la SSOT d'API — même partage que vec/Q-col-2).
- **Q4 — R1 sans annotation** : détection silencieuse (recommandé — précédent A13 « l'auteur n'écrit rien », l'élaboration est invisible) vs `rec(dec:)` obligatoire partout.
- **Q5 — nom du modificateur** : `rec` (recommandé — court, littérature) vs `bounded`/`total`.

---

## Journal de scellement — 2-CLEAN

**SCELLÉ 2-CLEAN le 2026-07-23** — rounds adversariaux **4 & 5** sans finding ≥ MINOR (protocole lang §18.4). Les 11 findings ci-dessous ont été payés aux rounds 1–3, chacun re-vérifié **contre la source** (code/git + §§ cités), jamais contre une mémoire. Aucun owner-flag (le plan runtime « étages 0–2 » du §0 ne contredit ni I7, ni A13, ni le gel §8.1, ni les budgets §3.2.7) ; aucune recommandation §10 modifiée par la revue.

| # | Round | Sév. | Défaut | Fix |
|---|---|---|---|---|
| F1 | 1 | MINOR | §2 : exemple `nroot` « 24 rounds du guide 06 » | → **guide 04** (`site/guide/04-streams-delay-state.md:374`) |
| F2 | 1 | MINOR | §3.0 : « padding par point fixe, guide 06 » | → **guide 04** (id., l.383–385) |
| F3 | 1 | MINOR | §8 : « une classe de scripts intraduisible… guide 15 » | → **guide 14** (`14-what-flux-doesnt-do.md:135`) |
| F4 | 1 | MINOR | §8 : `defStack` cité « l.941 » (faux dès l'écriture du doc) | → **l.947** (`infer.ts`, vérifié au commit d'écriture ET au tip) |
| F5 | 1 | MINOR | §8 : rejet `[ErrTotalRec]` cité « l.7484 » | → **l.7657** (`infer.ts`) |
| F6 | 1 | MINOR | §2 : « Nos kernels §3.5 » — ambigu (lang §3.5 vs collections §3.5) | → « **lang** §3.5 » (convention du doc) |
| F7 | 2 | MINOR | §1 : « Chaque étage (§4) » — les quatre étages sont en **§3** | → (§3) |
| F8 | 2 | MINOR | §1 : « récursion primitive (§3 théorie) » — la théorie est en **§2** | → (§2, ligne théorie) — cf. §6 |
| F9 | 2 | MINOR | §2 : « un étage de §4 » | → un étage de **§3** |
| F10 | 2 | MINOR | §3.2 : « le routeur §5 » — incohérent avec §8 (« routeur §3.0/§5 ») | → « le routeur **§3.0/§5** » |
| F11 | 3 | **MAJOR** | §3.2 : exemple `searchLo` `rec(dec: hi)` — la recherche binaire a une mesure **log** (`hi−lo` divisé par 2 ; `hi` reste **inchangé** dans la branche `(mid, hi)`), ce que la règle v1 §3.0 exclut (`p − c` const ; les formes log = raffinement §9) | exemple remplacé par `firstHit` `rec(dec: i)` (décroissance manifeste `i − 1`, borne dérivée de la capacité de `v` — préserve l'intention pédagogique « borne dérivée ») |
