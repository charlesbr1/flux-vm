# DESIGN — flux-collections : plan d'implémentation AS-BUILT (bundles, 0 op runtime neuf)

Campagne `flux-collections-impl` (worktree isolé, base `origin/wyckoff-game-draft` @ `0482516be`).
Spec de référence : [`DESIGN-flux-collections.md`](DESIGN-flux-collections.md) (SCELLÉ 2/2) ; SSOT vec = lang §4.6.3 ;
ordre canonique par sorte = compute §3.5 ; carte de partage = [`DESIGN-flux-factorisation.md`](DESIGN-flux-factorisation.md) (lue).
Ce doc est la **transcription d'implémenteur** : comment la spec scellée atterrit dans le moteur TEL QU'IL EST —
chaque écart de tranche est nommé, aucun n'altère une sémantique scellée.

## 0. Périmètre

**Lots (ordre figé §12)** : S1 complétions `vec` (`push`/`pop`/`first`/`last`/`slice` + `count`/`isEmpty`/
`isFull`/`cap` + `zip`/`scan` — la spec §3.1 les dit « déjà dotés », le moteur ne les a pas — +
abaissement de `is_na`/`is_some`) → S2 LOT 1 `Map`/`Set` + gate d'admissibilité §6 → S3 LOT 2 `Tree` →
S4 `Deque` → S5 conversions §8 + compositions + clôture (éditeur, handoff, sceau campagne).
**Non-buts (§11, JAMAIS implémentés ici)** : `Heap`/PQ, backing hash-épinglé, finger-tree, row-poly.
**Hors-moteur (pas de substrat repo-wide, ceintures propres)** : clés/valeurs `decimal` runtime (A11 : le
décimal est plan-const T7a — ceinture miroir de `vec.*` dag.ts:1457), clés/valeurs `string` runtime (aucune
valeur string dans le dataflow ANALYSE), compréhension `for x in c` (app-plane §1, plan APP non construit).

## 1. Constats as-built (source, vérifiés)

1. **Dataflow scalaire f64** — « un nœud = UNE valeur f64 par barre ; pas de valeur structurée » (dag.ts:4).
   Les structures vivent en **bundles lowering-only** : `op 'record'` à champs nommés, projections résolues au
   lowering, DCE ensuite (dag.ts:93-99). Un bundle qui survit = programme infer-rejeté.
2. **HO dépliés au lowering, 0 op runtime neuf** — la discipline PROUVÉE (analyse T3/D4, dag.ts:2712 ;
   `vecStd` dag.ts:1425 ; réseaux de tri `vecSortNetwork` dag.ts:1374-1405). I7 (interp ≡ live ≡ wasm ≡ serveur)
   est **hérité par construction** : les 3 moteurs consomment le MÊME graphe d'ops scalaires épinglées.
   Précédent concurrent : la campagne flux-compute-impl a acté la même architecture (leur A1).
3. **na = NaN canonique** ; `cmp`/`logic` **na-Kleene** (na propage — interp.ts:654, CANON_NAN interp-live) ;
   `nz` absorbe ; `select(cond na) ⇒ na`. Primitives d'occupation en réseau :
   `isSome(x) = nz(x == x, 0)` (2 nœuds), `isNa(x) = nz(x != x, 1)` (2 nœuds) — le patron `truthy` de
   vecStd (dag.ts:1475). `is_na`/`is_some` de surface sont TYPÉS (infer.ts:301) mais **hors tranche** au
   lowering (sondé) → S1 les abaisse (2 nœuds, additive, requis par les lois du doc : `has(k) ≡ is_some(get(k))`).
4. **scan/stateful** : état = **une cellule scalaire par champ**, corps = cône PUR extrait
   ({bin, neg, not, cmp, logic, select, nz, math} — dag.ts:1309), records TRANSPARENTS dans le cône
   (dag.ts:1323/1356). Nos réseaux container sont faits de ces ops ⇒ **un container-état traverse le
   chemin RECORD existant de `stateful`** (les champs du bundle container = les cellules d'état).
5. **Budget** : `MAX_NODES = 3072` (limits.ts:32 ; tri n=32 mesuré ≈ 2327). Les coûts container sont
   chiffrés par formule (§6, table des N réalistes PAR FAMILLE) ; dépassement = `[ErrTotal]` structuré
   existant. Régimes v1 : point-ops Map/Deque ≤ 64 ; balayages ≤ 16-32 ; tri/algèbre Set ≤ 8-16 ;
   Tree liens-simples ≤ 12, kid-batch ≤ 6-8.
6. **Variant runtime** = bundle `{_tag@V: const(index), _p0…}` (dag.ts:1776-1789) — le tag EST l'index de
   constructeur : la clé variant-NULLAIRE de la SSOT §3.5 étendue tombe gratuitement (ordre = ordre numérique du tag).
7. **Grammaire** : `kindArg { KindExpr | minus? Number }` (flux.grammar:83) — `Map(price, num, 8)` PARSE déjà ;
   UFCS `x.f(args) ≡ f(x, args)` (infer.ts:2512, dag.ts:2618-2626) ; namespaces = table unique
   `NAMESPACES`/`NAMESPACE_NAMES` (infer.ts:339/471). **0 symbole de grammaire neuf**, comme promis §10.
8. **Ties/ordre** : le prédicat d'échange stable `(clé, slot)` et le bourrage `nz(·, ±∞)` existent
   (dag.ts:1374+) ; nos comparateurs de clé utilisent le **vrai** ordre-total-sur-na
   (`less = isSome(a) && (isNa(b) || a < b)`, na en QUEUE, sans confusion ±∞) — même vocabulaire d'ops.

## 2. Décision d'architecture — A1 : transcription en réseaux, 0 op runtime neuf

Chaque valeur container = un **bundle de cellules scalaires** (§3) ; chaque opération = un **réseau d'ops
scalaires existantes** construit au lowering (dépliage monomorphe-par-site, lambdas second-class substituées
au site — la règle lang §3.2.3 déjà appliquée par `vecStd`). Conséquences :

- **interp / interp-live / wasm / wasm-run / opt / dag-validate / cost / scheduler / pack : INTOUCHÉS.**
  La surface de preuve I7 n'augmente pas (aucune routine 3-moteurs neuve à sceller) — les réseaux SONT les
  mêmes octets partout, comme les réseaux de tri §4.6.3.
- **« Routines hôte épinglées » (spec §2)** : tenu par transcription — la routine épinglée est ICI le réseau
  (même graphe → mêmes octets 3 moteurs). La liberté de backing (§2 « tableau trié ↔ B-arbre ») reste au
  futur runtime app-plane ; l'OBSERVABLE (ordre canonique, lois na, formes de retour) est épinglé par les
  réseaux et les tests aux octets.
- **FBIP (§7)** : en SSA par-cellule, il n'existe AUCUNE copie — les slots de valeur sont déjà assignés par
  vivacité (dag.ts:17). La promesse « value-API au coût de l'op » est tenue par construction ; la « falaise
  copie-O(N) source-vive » est sans objet dans ce régime (pas de mutation du tout). Documenté, pas re-prouvé.
- **Coûts honnêtes** : le O(log N) abstrait de la spec (backing hôte futur) se transcrit en réseaux O(N)
  à N const — chiffrés §6, gatés par MAX_NODES. C'est la même honnêteté que « insert O(N) memmove » (spec §7.1).

## 3. Représentation des valeurs — `cellsOf(kind)`, canonique et UNIQUE

Une seule fonction (module neuf `src/flux/lang/collections.ts`, importée par infer + dag) donne la forme
plate de cellules d'un kind ; les noms de champs contiennent `@` (imprononçable en Ident utilisateur —
le truc de `_tag@`, dag.ts:663) :

| Kind | cellules (ordre canonique du bundle) | invariant épinglé |
|---|---|---|
| `Map(K,V,N)` | `k{i}@{c}` ×N×|K| puis `v{i}@{c}` ×N×|G| | **M1** : slots triés par clé (ordre §4), préfixe DENSE (na-clé ⇔ slot libre, en queue), cellules d'un slot libre = na |
| `Set(K,N)` | `k{i}@{c}` ×N×|K| | **S1** = M1 sans valeurs |
| `Deque(κ,N)` | `e{i}@{c}` ×N×|G| + `hd@` + `ln@` | **D1** : anneau dense aux positions `(hd+j) mod N`, j<ln ; cellules HORS fenêtre = na (représentation canonique) ; `hd ∈ [0,N)`, `ln ∈ [0,N]` |
| `Tree(κ,N)` | `e{i}@{c}` ×N×|G| + `fc{i}@` + `ns{i}@` ×N + `rt@` + `fh@` | **T1 (amendé S3 kickoff)** : liens **NA-LIBRES** pour {`ns`, `rt`, `fh`} ∪ `fc`-des-VIVANTS — index 0..N−1 ou **sentinelle `N` = « aucun »** ; **`fc_i = na ⟺ slot i LIBRE** (le bit de vivacité O(1), patron M1 « slot libre ⟺ k{i}@0 na » — sans lui : probe insertChild 3N impossible ⇒ orphelins constructibles ⇒ triple incohérence isEmpty(rt)/count/isFull(fh) démontrée ; les défauts par-index ne s'appliquent PAS à fc, lu RAW)** ; free-list LIFO épinglée threadée par `ns` des slots libres, `fh@` = tête (`N` ⟺ pool plein) ; cellules VALEUR des slots libres = na ; construction initiale = slots libres en ordre d'index CROISSANT (`fh=0`, `ns_i=i+1`, `ns_{N−1}=N`, `rt=N`, `fc` tout-na pour `Tree.empty`) ; R1 F1 tenu à la lettre : l'occupation ne lit jamais la na-ité brute de `fh` (`isFull ⟺ nz(fh,0)==N`, `isEmpty ⟺ nz(rt,N)==N`) |

- |K| = nombre de cellules d'une clé (composite aplatie récursivement), |G| = cellules d'une valeur V
  (scalaire = 1 ; record/vec/variant/container = leurs cellules — les compositions §8 en découlent).
- **na-sémantique des éléments COMPOSITES (S0-R3 F4 — la spec ne définit les lois na que sur le scalaire ;
  transcription épinglée par kind)** : `is_some(composite) := ∃ cellule is_some` (une cellule some suffit).
  (a) **Clé Map/Set composite** : SAUTÉE ssi **UNE cellule est na** — le motif spec (« introuvable par
  `==` ») vaut composante par composante (eqKeyNet sur une cellule na rend na→faux) ; corollaire : une clé
  PRÉSENTE a TOUTES ses cellules some ⇒ le probe d'occupation « slot libre ⟺ `k{i}@0` na » est SAIN.
  (b) **Valeur Map composite** : TOUJOURS présente, même toute-na (parenthèse spec §3.3 « une
  valeur-container tout-na reste une valeur présente — la loi vise le na scalaire », doctrine GÉNÉRALE) —
  représentable : l'occupation du slot vit sur les cellules de CLÉ. `insert(k, na)` ≡ remove ne vaut que
  pour V SCALAIRE. (c) **Élément vec composite** : l'occupation étant DÉRIVÉE de la valeur (suffixe-na,
  pas de cellule ln), un composite TOUT-na est indistinguable de l'absence ⇒ irreprésentable comme
  présent ; `push` d'un tout-na = no-op — **divergence forcée par la REPRÉSENTATION, nommée** (pas un
  choix de vocabulaire) ; partiellement-na = stocké. (d) **Élément Deque composite** : l'occupation vit
  sur `ln@` ⇒ le tout-na est représentable et la doctrine (b) s'applique — `push*` ne saute que le na
  SCALAIRE ; un composite (même tout-na) est STOCKÉ. (e) **Valeur Tree composite** : l'occupation vit
  sur les LIENS ⇒ tout-na présent OK ; seul un κ SCALAIRE runtime-na déclenche les hygiènes §6
  (node/insertChild/unfold).
- **Représentation canonique obligatoire** : les cellules mortes sont na — sans quoi l'égalité profonde,
  les `select` par-champ et les cellules d'état scan divergeraient sur du garbage. Les liens de free-list
  de `Tree` sont vivants mais DÉTERMINISTES (LIFO épinglé) ⇒ I7 tient.
- **Cellules structurelles na-gardées à la CONSOMMATION, par des défauts PAR-INDEX qui reconstituent la
  forme VIDE canonique** : `hd/ln` lus via `nz(·, 0)` ; `rt/fh` via `nz(rt, N)`/`nz(fh, 0)` ; chaque lien via
  `nz(fc_i, N)`/`nz(ns_i, i+1 si i<N−1 sinon N)` — le défaut d'un lien EST sa valeur dans le container vide
  canonique. Ainsi un `if` à condition na (select per-cell → cellules toutes-na) **dégrade en container VIDE
  canonique observationnellement exact**, total, sur les 4 kinds (règle 1 §4 : jamais un « container-na » ;
  le na-de-la-forme EST le vide). **L'occupation de `Tree` ne se lit JAMAIS sur la na-ité brute de `fh`**
  (les liens sont na-libres — R1 F1) : `isFull ⟺ nz(fh, 0) == N`, `isEmpty ⟺ nz(rt, N) == N` ; **tout pop de
  free-list (`insertChild`, `Tree.node`, `unfold`) est select-gaté par `isFull`** — à plein, l'arbre rendu
  est INCHANGÉ cellule par cellule (règle 1, jamais un écrasement de slot vivant). Épinglé par tests
  matrice, y compris : insert-à-plein (arbre inchangé), ops sur l'arbre DÉGRADÉ tout-na (≡ vide canonique,
  deux `insertChild` successifs allouent DEUX slots distincts).
- **Égalité profonde** : les containers sont HORS [CmpEq] (le trio scellé = record/vec/variant, lang §3.2.3 ;
  représentation cachée §2) ⇒ `==` entre containers = ⊤ [ErrArg] à l'infer. `select`/`if` restent légaux
  (whole-value par cond scalaire partagée).
- **Projection interdite** : `.champ` sur un kind container = [ErrArg] « représentation cachée — utiliser
  l'API » (infer, branche Member).
- **Injectivité de la grammaire de noms `@` (S0-R3 F5 — énumérée, parse UNIQUE prouvé)**. Les producteurs
  de noms de champs plats sont exactement : (1) idents utilisateur (jamais de `@` ni de tête-chiffre) ;
  (2) champs vec `0,1,…` (chiffres purs — bundles NESTÉS seulement, jamais aplatis en chemin) ; (3) tag
  variant `_tag@V` ; (4) cellules container `k{i}@{c}` / `v{i}@{c}` / `e{i}@{c}` / `fc{i}@` / `ns{i}@` /
  `hd@` / `ln@` / `rt@` / `fh@` (i, c = indices POSITIONNELS — une clé/valeur composite s'aplatit en
  cellules NUMÉROTÉES, jamais en chemins nommés) ; (5) marqueur `empty@{famille}@{N}` ; (6) chemins d'état
  aplatis §7 : `seg(@seg)*@terminal` où seg = ident utilisateur et terminal ∈ {cellule container (4),
  feuille scalaire (ident)}. Parse unique : le PREMIER segment d'un chemin (6) est un ident sans `@` ;
  le suffixe après le premier `@` se re-parse par (4)/(6) ; aucune dérivation double n'existe TANT QUE les
  chiffres nus ne terminent jamais un chemin (6) — c.-à-d. **les cellules vec-en-état restent UNSUP
  (la ceinture R4-Z3 est GARDÉE pour les champs vec)**. Ce pin est LOAD-BEARING : le lever rendrait
  `{k0: vec(num,1)}` aplati en `k0@0` — collision exacte avec la cellule de clé d'un `Map(·,·,1)`,
  signature container FORGEABLE ⇒ misroute du dispatch structurel en corps de def (la classe R23).
  L'état vec se compose autrement (Deque, record de scalaires, container). `empty@…` est inforgeable :
  un état `{empty: C}` s'aplatit en `empty@k0@0…` (≠ motif marqueur, qui exige le segment-famille
  `map|set|deque|tree` puis un N-chiffres, et un bundle MONO-champ).

## 4. Admissibilité de clé (§6) — gate à DEUX conditions, par CELLULE

`keyCellsOf(K)` rend les cellules + leur **classe d'ordre** ; la clé est admise ssi CHAQUE cellule est ordonnable :

- **Admis** : scalaires [CmpOrd] (num/lit/osc/ratio/depth + famille `dim` — price/level/time/duration/
  barindex/barspan/slope/angle/pv…, repr f64) → routine d'ordre-total-sur-na (na en queue) ;
  `dir`, `color` → ordre énuméré (valeur numérique runtime) ; **variant NULLAIRE** → cellule tag, ordre =
  index de constructeur (SSOT §3.5 étendue, owner 2026-07-13) ; **composites `record`/`vec`** (composantes
  admises, récursif) → LEXICOGRAPHIQUE dans l'ordre de déclaration / d'index (concat des cellules).
- **Exclus [ErrArg], motif nommé** : `clock`/`ui`/lambda/opaque (pas d'égalité décidable) ; `variant` À
  CHARGE (égalité mais pas d'ordre `(ctor, charge)` en SSOT) ; `signal` (hors [CmpOrd] et hors liste §6) ;
  containers (représentation cachée).
- **Exclus TRANCHE (unsup propre, pas un ErrArg de langage)** : clé/valeur `decimal` (A11 plan-const —
  message miroir vec.* : « convertir avec toFloat ») ; clé/valeur `string` (pas de string-dataflow).
- **Hygiène (§3.3)** : clé na SAUTÉE (insert/add = container inchangé) ; **−0 → +0** à l'entrée de clé =
  `k + 0` (1 nœud : IEEE −0+0=+0, x+0=x ailleurs, na propage) ; **[WarnFloatKey]** — le piège visé par la
  spec est la clé flottante **CALCULÉE** (« 0.1+0.2 », spec l.59), PAS toute clé f64 : les consommateurs
  phares (`Map(price, num, 64)` carnet L2, `levels.has(close)`) portent des clés `price` runtime NOMINALES
  qui ne doivent pas spammer (R1 F4). Le lint vit donc AU LOWERING (la provenance y est) : il tire quand le
  nœud de clé au site est une COMPOSITION ARITHMÉTIQUE (`bin` +−×/%, `neg`, `math` transcendante) — jamais
  sur `src`/`kernel`/`proj`/`const`-entier/`delay`/`input`, ni sur `math.floor/ceil/round` (la quantification
  EST le quick-fix). Message : « clé flottante calculée — quantifier (math.round / grille) » ;
  **[WarnNaUpdate]** : sonde STATIQUE — au lowering d'`update(k, f)`, `f` est aussi instanciée sur
  `cst(NaN)` ; si son résultat est statiquement na (isConstNa) → warning (le compteur dégénéré du doc),
  quick-fix `nz(v, défaut)`.

## 5. Surface & dispatch (0 grammaire)

- **kindExpr** (infer.resolveKind, miroir du bloc `vec` :736) : `Map(K,V,N)`, `Set(K,N)`, `Deque(E,N)`,
  `Tree(E,N)` — N entier const 0<N≤nMax (`trackLen`), hauteur finie héritée (composantes résolues d'abord).
  4 variantes de `Kind` neuves : `{k:'map';key;val;n}`, `{k:'set';key;n}`, `{k:'deque';el;n}`,
  `{k:'tree';el;n}` + cas `kindEq/leq/join/meet/showKind/presentable(false)/cmpEq(⊤)` (join/meet
  composante-à-composante **à N ÉGAL, sinon ⊤/⊥** — **déviation DÉLIBÉRÉE du patron `vec`**, qui élargit
  N au join (kinds.ts:478) : un container est un bundle à forme de cellules RIGIDE — élargir N au join
  rouvrirait la couture « infer accepte / lowering rejette » que `selectBundles` (champs ≠) referme).
- **Constructeurs** (NAMESPACES, majuscules) : `Map.empty(N)` / `Map.of(vecPairs)` ; `Set.empty/of` ;
  `Deque.empty/of` ; `Tree.node(x, kids)` / `Tree.unfold(seed, step, N)` / `Tree.empty(N)` ; `Vec.of([…])`.
  **Précédence (R2 F6) : les déclarations UTILISATEUR GAGNENT** — la branche namespace (infer :2500,
  dag :2624) ET `resolveKind` sont gardées par un lookup des tables de types (`variants`/`records`/
  `aliases`) en plus du garde env : un `variant Tree {…}` pré-existant garde `Tree.node` à lui (doctrine
  back-compat de CANVAS_BUILTINS, infer.ts:2660 « ces noms étaient LIBRES »).
- **`C.empty(N)` — la couture de FORME (R2 F1, MAJEURE, mécanisme complet)** : au site `empty`, K/V/κ = ⊥
  et |K|/|G| sont INCONNUS — aucune rétro-propagation n'existe (l'infer est synthesis-only) et les
  annotations d'infer sont INTERDITES de confiance en corps de def (doctrine `bundleRouteOf`, dag.ts:4311 —
  classe R23 : l'ann peut porter le kind d'un AUTRE inline). Mécanisme STRUCTUREL, annotation-libre :
  1. `C.empty(N)` abaisse en **bundle-MARQUEUR** (champ unique `empty@{famille}@{N}`, deps=[]) ;
  2. **concrétisation au premier site DONNEUR-DE-FORME**, |K|/|G| dérivés des CO-ARGUMENTS abaissés du
     site (per-inline par construction) : ops d'écriture (`insert`/`add`/`push*`/`insertChild`/`update`),
     `selectBundles` à bras frère concret (marqueur → cellules toutes-na de la forme du frère = vide
     canonique §3), seeds de `scan`/`stateful` (point 3) ;
  3. **seed marqueur d'un scan/stateful : passe-SONDE** — le corps est abaissé UNE première fois avec
     `prev` = marqueur ; les ops container sur marqueur n'émettent RIEN de durable (elles enregistrent la
     forme dérivée de leurs args et rendent un marqueur propagé ; les lectures scalaires rendent cst(na)) ;
     la forme du seed = join des formes enregistrées. Puis la passe RÉELLE abaisse le corps contre les
     `phs` concrets. Coût : les nœuds d'args de la sonde sont CSE-identiques à ceux de la passe réelle
     (hash-consing dag.ts:6) et le résidu scalaire de sonde est DCE'd — le budget compte post-CSE/DCE
     (dag.ts:15) ⇒ **0 nœud facturé**. Per-inline sûr (structurel, jamais nodeAnn). **Trois pins
     opérationnels (S0-R3 F2) qui rendent « rien de durable » exact** : (i) la sonde tourne avec
     `diagnostics`/`unsupported` CAPTURÉS puis JETÉS (swap-restore des tableaux — la passe réelle
     ré-émet les siens ; sans ça, chaque diag du corps sortirait en DOUBLE) ; (ii) les placeholders
     `sph` des champs d'état SCALAIRES sont créés UNE fois AVANT la sonde et PARTAGÉS sonde/réel —
     c'est LA précondition de la CSE-identité des args (un sph re-créé aurait un `u` frais et
     dupliquerait tout son aval) ; (iii) `failedBinds` n'est PAS consommé sous sonde (flag — sinon la
     passe réelle perdrait les causes du bind échoué) ;
  4. **consommer un container encore-⊥ à un site qui EXIGE la forme** = **[ErrArg] à l'INFER** :
     « container au kind encore ⊥ — donnez-lui une première écriture (insert/add/push) ou construisez
     par C.of » — total, enseigné, jamais une surprise de lowering. **Règle crisp (S0-R3 F3)** : exige
     la forme ⟺ l'op appelle `cellsOf` sur un composant ⊥ — TOUTES les lectures (`get`/`peek*`/`at`/
     `first`/`last`/`minKey`…), TOUS les balayages (`fold`/`map`/`where`/`entries`/`keys`/`values`/
     `toVec`/algèbre Set), **ET `count`/`isEmpty`/`isFull`** (le probe d'occupation a besoin du stride
     |K|). N'exigent PAS : `cap` (const du KIND), les ops DONNEUSES (écritures), `select`/`if`
     (whole-value), la position seed d'un scan/stateful, le retour nu. `cellsOf(⊥)` n'est JAMAIS
     appelée (les marqueurs court-circuitent avant).
- **Méthodes** : UFCS piloté par le KIND du receveur, **à synthèse UNIQUE** (`synthExpr` n'est PAS mémoïsé —
  infer.ts:1688 — et re-synthétiser dupliquerait les diagnostics du sous-arbre receveur, exponentiellement
  sous chaînage). Mécanisme (R1 F3) : si `fname ∈ CONTAINER_METHODS`, synthétiser le receveur UNE fois ;
  kind container → applier dédié `containerCall` (coercitions K/V par leq+join, arithmétique de caps,
  binds lambda par-op : élément plié Map = `record{key,val}`, Set = K, **Vec/Deque = κ ; `Tree` n'a PAS de
  `fold` linéaire** — son pli passe par `flatten` (aucune homonymie d'arité, spec l.76), `tree.fold` =
  catamorphisme 2-args à binds `(κ, vec(R,N))`, `map`/`scanDown` bindent κ) ; kind NON-container →
  fallthrough vers les chemins existants **en threadant la Synth déjà calculée** : `dispatch`/`applySig`
  **ET `userCall`** (R2 F5 — le chemin def re-synthétise chaque arg, infer.ts:2990 : un def utilisateur
  nommé `get`/`push`/`toVec`, UFCS-appelé sur un non-container, dupliquerait sinon les diagnostics du
  receveur) gagnent un paramètre optionnel `pre0` (arg 0 pré-synthétisé, consommé au lieu d'un re-synth) —
  comportement préservé à l'identique, zéro diagnostic dupliqué, coût linéaire. **Précédence def
  utilisateur (S0-R3 F6, explicite)** : sur receveur CONTAINER, `containerCall` gagne MÊME si un `def`
  homonyme existe — back-compat sûr par construction : aucun def pré-existant ne peut recevoir un
  container (le kind n'existait pas), donc aucun programme existant ne change de sens ; sur receveur
  NON-container, le def garde exactement sa précédence actuelle (via `pre0`). Miroir lowering (dag.call) :
  dispatch STRUCTUREL par signature de champs du bundle (`containerOfBundle`, miroir `variantOfBundle`
  :1770) — qui **matérialise d'abord** un bundle non-record (résultat `scan`/`gscan` d'un stateful,
  kernel-record) via `asRecordBundle` (dag.ts:1916 — coût ~|cellules| nœuds `proj`, chiffré §6).
  **Noms AMBIGUS épinglés (S0-R3 F8)** — l'aiguillage receveur-kind (infer) / receveur-structure (dag)
  doit couvrir les homonymies RÉELLES : `count` (kernel signal §3 ↔ méthode container), `range` (ctor
  clock ↔ `vec.range` ↔ méthode Map), `update`/`map`/`fold`/`where`/`mask` (vec.* ↔ méthodes), et
  **`scan`** — la forme FEEDBACK `scan(seed, f)` (callee Ident, 2 args) vs le préfixe-scan `vec.scan`
  S1 (qualifié `vec.scan(v, seed, f)` ou UFCS `v.scan(seed, f)`, 3 args au dag) : au dag, `scanForm`
  n'intercepte QUE le callee Ident ; un callee Member (UFCS/qualifié) route vers vecStd — miroir exact
  d'infer (dispatch('scan') hardcodé ne voit que les appels nominaux). Chaque nom ambigu reçoit un test
  de matrice receveur × forme d'appel.
- **Namespace `tree`** (minuscule, prose du doc §3.5) : `tree.fold/map/flatten/depth/scanUp/scanDown/
  scanDownBatch` — mêmes sigs que l'UFCS (les deux écritures convergent, patron vec.* dag.ts:2715).
  **Garde d'ombrage (R1 F9)** : `tree` est un nom de liaison naturel pour une valeur d'arbre — la branche
  namespace (infer.ts:2500 ; dag.ts:2624 `nsRecv`) gagne un garde `!env.lookup(receiver.name)` (miroir du
  garde ctor :2538) des DEUX côtés : un `tree` lié par l'utilisateur redevient un receveur UFCS normal.
- **Éditeur** : les tables container rejoignent `NAMESPACE_MEMBER_NAMES`/`NAMESPACE_PARAM_SPECS`/
  `BUILTIN_*` (dérivation mécanique existante — complétions/signature-help suivent sans code éditeur neuf ;
  vérifié par les tests éditeur au gate).

## 6. Catalogue des réseaux (par op — coût en nœuds, formules)

Primitives partagées (collections.ts, constructeurs de réseaux prenant le Lower en paramètre) :
`isSomeNet`(2) · `canonKey`(1) · `totalLessNet` (ordre-total-sur-na, ≈5/cellule-comparée, lexicographique
par chaîne sur les cellules de clé) · `eqKeyNet` (≈3×|K|) · `countNet` (≈3N : isSome ×N + N−1 additions) ·
`compactNet` (stable, O(N²) selects — LA brique chère : map-purge/where/toSet/dedup/intersect/diff/
Deque.of) · `gatherAtNet` (index runtime, ≈3/slot lu).

- **S1 vec** : `push` ≈ 7/slot (chaîne `sufNa` droite→gauche 3/slot + `atPush` 3/slot + `select` 1/slot ;
  suffixe-na maximal). **PAS de garde na-x** (S0-R3 solo, corrigé) : `push(v, na)` est un no-op AUTOMATIQUE —
  la cellule d'écriture est la 1re du suffixe-na, DÉJÀ na (canonique), et `select(atPush, na, cellNa)`=na ⇒
  bundle byte-identique ; un `is_some(x)` explicite serait un no-op pur en toute entrée (redondant) ;
  `pop` ≈ 6/slot ; `first`/`last` ≈ 3/slot ; `count` ≈ 3/slot (isSome 2 + chaîne d'additions N−1) ;
  `isFull` = 3 (`isSome(v[N−1])`) ; `isEmpty` ≈ 3/slot (count == 0) ; `cap` = const infer (0 nœud) ;
  `slice(at,len)` = 0 (re-bundle statique, args lit — signature SSOT `Table.slice` alignée) ;
  `is_na`/`is_some` = 2. **Plus (R1 F6a — la spec §3.1 les dit « déjà dotés », le moteur ne les a PAS)** :
  `vec.zip` et `vec.scan` s'ajoutent à S1, sigs relues sur la SSOT lang §4.6.3 au moment de l'impl —
  `zip` = re-bundle par paires (0 à ~1/slot), `scan` = préfixe déplié (N×|f|).
- **S2 Map** : `get` ≈ (3|K|+|G|)/slot ; `has` ≈ 3|K|/slot ; `insert` ≈ (5|K|+2|G|+4)/slot (réseau
  décale-et-place sur préfixe trié, remplacement à clé égale = légal même à plein ; clé neuve à plein ⇒
  inchangé) ; `remove` ≈ insert ; `update(k,f)` = get + |f| + insert (+ sonde WarnNaUpdate, 0 nœud émis) ;
  `getOr` = get + nz ; `minKey` = |K| (slot 0 — M1) ; `maxKey` ≈ 3|K|/slot ; `floorKey`/`ceilKey` ≈
  4|K|/slot ; `range(lo,hi,k)`/`rangeDesc` ≈ k×(4+|K|+|G|)/slot source (k const = cap de résultat,
  bornes INCLUSES, queue na) ; `keys`/`values`/`entries` = 0 (re-bundle) ; `map(m,f)` = N|f| +
  compactNet (loi : f(v)=na RETIRE la clé) ; `fold` = N×(|f| + ~3 gardes d'occupation/slot) déplié en
  ordre M1 ; `where` (retire) = N préd + compactNet ; `count` ≈ 3/slot ; `isEmpty` = count==0 ;
  `isFull` = 3 ; `cap` = const. `rangePrefix` = tranche string → unsup propre.
- **S2 Set** : `add`/`remove`/`has` = Map sans |G| ; **`Set.map(s,f)`** (≠ Map.map : RE-CLÉE) = N|f| +
  tri-réseau + dedup + compact ; `fold`/`where`/`count`/`isEmpty`/`isFull`/`cap` = patron Map sans |G| ;
  **algèbre (réseaux OBLIVIOUS honnêtes — R1 F5, pas de fusion à deux pointeurs en réseau statique)** :
  `union` (cap Na+Nb, > nMax ⇒ [ErrTotal] à l'INFER) = concat + tri-réseau (topologie Batcher §4.6.3,
  ≈ (M/2)·⌈log₂M⌉² échanges × ~11 nœuds, M = Na+Nb) + dedup-adjacent + compact ; `intersect` (cap
  min(Na,Nb)) / `diff` (cap Na) = chaîne de membership (Na × ~3|K|·Nb) **+ compactNet** (les trous d'un
  préfixe trié dense se compactent — même brique que map-purge) ; `subset` = chaîne (≈3|K|·Na·Nb) ;
  `Set.of/toSet` = tri (topologie §4.6.3, **prédicat d'échange = `totalLessNet`** — jamais le bourrage
  `nz(·,+∞)` du réseau de tri, qui confondrait une clé +∞ RÉELLE avec un slot libre, R1 F10) + dedup
  adjacent (« na sauté ») + compact.
- **S3 Tree — coûts en DEUX familles (R2 F2 : le kid-batch est Θ(N³), pas O(N²))** :
  (a) famille **liens-simples** (`flatten`/`depth`/`map`/`scanDown`-intrinsèque/`children`/`parent`/
  `prune`) = un gather (≈3N) par pas ⇒ **≈3-6·N²** + N×|λ| — N ≤ 12 réaliste ;
  (b) famille **kid-batch** (`tree.fold`, `scanUp`, `scanDownBatch` — leurs lambdas reçoivent
  `kids/kidResults: vec(·,N)`) : matérialiser PAR NŒUD un vec de N cellules le long d'une chaîne fc/ns
  runtime = N gathers(3N) par nœud ⇒ **≈3-6·N³** — aucun schéma oblivious O(N²) n'existe (N² cellules
  de destination data-dépendantes × select N-aire). **N ≤ 6-8 réaliste** (N=8 : ≈2-3k nœuds pour UN
  scanUp — un arbre de traversée par script ; N=12 ≈ 10k = hors budget, [ErrTotal] structuré). Le
  flagship treemap (scanUp puis scanDownBatch) se teste à N=7 (2-3 niveaux — le CONTRAT scellé s'y
  vérifie entièrement) ; le régime O(N) réel de ces ops = le backing hôte app-plane futur, MÊME API
  (liberté §2) — relais owner si un consommateur ANALYSE exige plus grand.
  `root` = `nz(rt,N)` (≈2, `na` si vide en surface lecteur) ; `insertChild` = garde `isFull` (rejet =
  arbre INCHANGÉ) + pop free-list gaté + splice (≈8N) → `record{tree; node}` ; `prune` = marquage
  sous-arbre itératif (O(N²)) + libération post-ordre LIFO épinglée ; `Tree.node(x, kids)` = offsets
  STATIQUES par kid + liens ajustés — **chaque lien de kid est lu via LES DÉFAUTS PAR-INDEX DU KID
  (§3, à SON N à lui) AVANT l'ajustement** (R2 F8 : un kid DÉGRADÉ tout-na a des liens na bruts ;
  na+offset = na atterrirait dans le pool parent et `nz(fh,0)=0` y désignerait un slot VIVANT — les
  défauts kid-relatifs reconstituent d'abord le kid vide canonique, PUIS `+offset`/ré-adressage de
  sentinelle par select) ; free-list initiale = index croissant (T1) ; `Tree.unfold(seed, step, N)` =
  BFS déplié statiquement, plein ⇒ kids surnuméraires ABANDONNÉS (règle 1 : rejet = pas d'expansion),
  sémantique ÉPINGLÉE aux tests (la sig sous-spécifiée du doc — R10 NIT — reçoit ici sa forme :
  `step: (s) -> record{value, kids: vec(S,B)}`, B const). **Hygiène na-valeur (R2 F10, miroir
  na⇔absence)** : `insertChild(p, na)` = arbre inchangé (miroir `push(na)`) ; un `step` d'unfold
  rendant `value: na` = branche NON expansée ; `Tree.node(na, kids)` à racine statiquement na =
  [ErrArg] infer, runtime-na = **arbre VIDE canonique** (le na-de-la-forme) — `flatten` n'émet donc
  JAMAIS de na interne.
  `scanDownBatch` : contrat scellé §3.5 transcrit — lecture PAR INDEX, préfixe-dense vérifié en réseau
  (`count == nbEnfants ET position-de-push == nbEnfants`), désaccord ⇒ lot REJETÉ pour ce nœud (enfants
  ← seed) ; `layout.treemap` n'existant pas encore (compute-impl en vol), le flagship treemap est testé
  avec une lambda de partition LOCALE au test (le contrat, pas l'algo — l'algo est compute §6b).
- **S4 Deque (amendé au scellement S4.6 — coûts MESURÉS)** : positions modulaires par `%` existant ;
  `pushBack/Front` ≈ (4+2|G|)/slot + maj hd/ln, UN bit `ok` partagé gate hd'/ln'/écriture (D-3) ;
  `popBack/Front` ≈ (2|G|+2)/slot + maj, NETTOIE le slot (canonicité D1) ; `peek*` = gather NU du slot
  (hd±…)%N ≈ 3N (la canonicité rend peek(vide)=na sans garde) ; `at(i)` = gather fenêtre-GARDÉ
  ((hd+i)%N, i∉[0,ln) ⇒ na — l'alias plein-tour exige la garde) ; plein ⇒ inchangé (éviction EXPLICITE
  §3.2) ; push(na scalaire) = inchangé (dense ; composite même tout-na = STOCKÉ, note (d)) ;
  **`fold`/`where` via DÉ-ROTATION INTERNE** (gather nu ×N ≈ 3N² — les j≥ln na par canonicité, 0 garde)
  puis forme linéaire (fold = pli na-skip par VALEUR front→back ; where re-compacte l'anneau hd'=0,
  compaction rank-prefix PARTAGÉE avec of) ; **`map` = IN-PLACE slot-wise** (AMENDEMENT : jamais de
  dé-rotation — e'_i = select(inWindow(i), f(e_i), na), hd/ln VERBATIM, N(|λ|+7) au lieu de ~6N²|G| ;
  vivant-na pinné miroir tree.map) ; `count` = `nz(ln,0)` (1), `isEmpty`/`isFull` = cmp sur ln (2),
  `cap` = const ; **`Deque.of(v)`** = compaction na-sautée du vec source (rank-prefix N + N² selects
  stables — la loi DENSE : l'absence n'est pas un élément) + hd=0 + ln=count. **Frontières MESURÉES**
  (goldens gravés N=4 : count 18 · peek 93-99 · at 104 · push+lectures 139 · pop+lectures 135 ·
  fold 154 · map+peek 123 · where+count 163) : point-ops 8 pushes LUS à N=64 ≈ 2400 OK ;
  fold/where N=20 = plafond (3000/3041), N=24 [ErrTotal]. **Idiome seed-CONCRET-VIDE épinglé** :
  le pas d'un stateful sur seed-⊥ n'a droit qu'aux DONNEUSES (push*) — isFull/pop*/lecteurs exigent
  la forme ⇒ fenêtre glissante = seed `Deque.empty(N).pushBack(0.0).popBack()` (miroir RESET tree).
- **S5 conversions** : `toVec` : Map/Set = re-bundle des clés/entries (0) ; Deque = dé-rotation
  (gather ×N ≈ 3N|G|) ; Tree = `flatten` pré-ordre (O(N²)). `Map.of(pairs)` = tri stable par (clé, slot)
  puis dedup « dernière gagne » + compact. `toMap(v, keyFn)` = N|keyFn| + idem. **`C.of(foldable)`**
  (généralité spec l.94) = pont `toVec` de la source puis `C.of(vec)` — une seule famille de réseaux.

**Obligation @clock (R2 F7)** : tout accès de cellule à la construction d'un réseau passe par
`this.sampled(id, at)` (idempotent hors-@ ; sous @ = agg-last par cellule — miroir de `vecElems`
dag.ts:1215 et de la règle dag.ts:871 « TOUTE déstructuration de bundle passe par ici », la classe de
bug repaint R2-Z1/R3-Z1). Sans elle, `levels.has(close) @ "1h"` lirait des cellules per-bar en
formation (violation I3) — invisible au harnais d'égalité 3-moteurs, épinglé par un test @clock dédié.

**Table des N réalistes par famille (R2 F9 — sous MAX_NODES 3072, mesures aux goldens)** :
| famille | ops | coût dominant | N réaliste |
|---|---|---|---|
| Map/Deque point-ops | insert/get/remove/update/push*/pop*/at | ≈11×N | ≤ 64 (flagship L2 §5 OK : insert(64) ≈ 700) |
| Map/Set balayages | fold/map/where/range | N×(|λ|+gardes) (+compact O(N²)) | ≤ 16-32 |
| Set tri-based | of/toSet/map/union | tri Batcher (mesure limits.ts : **n=32 ≈ 2.3k** ; n=16 ≈ 0.7-1k — S0-R3 F1) | ≤ 8-16 ; `union` 16×16 (M=32, tri ≈2.3k + dedup + compact O(M²)) HORS budget ⇒ [ErrTotal] |
| Set membership | intersect/diff/subset | ≈3|K|·Na·Nb + compact | ≤ 12 |
| Tree liens-simples | flatten/depth/map/scanDown/children/parent/prune | ≈3-6·N² | ≤ 12 |
| Tree kid-batch | fold/scanUp/scanDownBatch | ≈3-6·N³ | ≤ 6-8 |

L'exemple de la spec `swings.toSet()` à cap 64 (§8 l.160) est **hors tranche v1 par budget** (tri 64 ≈
12k nœuds) — [ErrTotal] structuré, nommé ici ; le même code à cap ≤ 16 est la forme v1.

Chaque op reçoit un **golden de compte de nœuds** (test) — le coût devient une régression détectable
(dérive de réseau = échec de test, pas une surprise budget), et la table ci-dessus est RE-MESURÉE
contre ces goldens à S5.

## 7. État container inter-barres (S2) — quatre portes NOMMÉES (R1 F2 + R2 F4)

Le cœur tient tel quel : cellules plates d'un container = champs d'état du chemin RECORD de `scanForm`
(seeds scalaires ✓ passe R4-Z3, `sampled()` par cellule ✓ :1239, racines par `ro.fields.indexOf` ✓ :1288,
réécriture `gscan` @clock ✓ :762). Mais trois portes RÉELLES s'ouvrent explicitement :

1. **Gate infer du seed** (infer.ts:2583) : `stateful` exige aujourd'hui `kind === 'record'` — étendu aux
   kinds container (et aux records EN CONTENANT) ; le join seed⊔corps passe par le join container (§5).
2. **État MIXTE** `stateful({m: Map.empty(8), lastT: na}, …)` — le consommateur réaliste : le seed record
   porte une cellule BUNDLE, rejetée par R4-Z3 (dag.ts:1247). `scanForm` gagne un **aplatissement
   RÉCURSIF** (les champs container/record imbriqués se déplient en cellules à chemin préfixé
   `m@k0@0…` ; le `prev` est re-bundlé forme-fidèle ; la racine s'aplatit pareil, champ à champ).
   **Les champs VEC et VARIANT restent UNSUP** (la ceinture R4-Z3 est gardée pour eux — vec : pin
   d'injectivité §3/F5, un chemin terminé par un chiffre nu casserait le parse unique ; variant :
   0 consommateur nommé, même classe de terminal ambigu via `_tag@` — les deux se composent
   autrement : container, record de scalaires).
   « dag.ts:1235-1295 inchangé » est donc FAUX — le changement est borné à scanForm (flatten/rebundle),
   le cône/extraction (:1298-1363) reste intact.
3. **Dispatch sur le RÉSULTAT d'un stateful** : le nœud rendu est un scan-record (`op 'scan'`, pas
   `op 'record'`) — `containerOfBundle` matérialise d'abord via `asRecordBundle` (dag.ts:1916, ~|cellules|
   nœuds `proj` — coûté §6) puis lit la signature de champs.
4. **DÉ-aplatissement côté consommateur (R2 F4)** : sur un résultat MIXTE (`st.m`, `let {m, lastT} = st`),
   `projField` (dag.ts:1935) et `bindPat` (dag.ts:4288) cherchent le champ LITTÉRAL `m` parmi des champs
   aplatis `m@k0@0…` → « champ absent ». Les deux gagnent le **regroupement par préfixe de chemin** :
   projeter toutes les cellules `m@…` (proj ×|cellules|, coût asRecordBundle) et re-bundler sous la
   signature container (le split `@` — la même convention, un seul helper).

`scan` (forme 1-arg) accepte un seed container ENTIER (même aplatissement, prev = le container re-bundlé) ;
l'état scalaire y reste le chemin d'origine. **Conventions nommées (R2 F12)** : (a) l'aplatissement
récursif LÉGALISE au passage le record-de-records en seed (aujourd'hui unsup R4-Z3) — lift additif,
testé tel quel ; (b) sous @clock, les cellules container suivent la convention STATEFUL (seed échantillonné
par cellule, :1239) dans les DEUX formes — le seed scalaire nu de `scan` garde son chemin historique
non-échantillonné (:1241), divergence héritée documentée. Vérifié par tests dédiés : Map compteuse par
clé sur 100 barres + état mixte {Map, scalaire} + record-de-records + Deque fenêtre-de-travail, live ≡
batch ≡ wasm à l'octet, révisions de tick comprises, sous @clock (gscan) aussi.

## 8. Diagnostics (catalogue)

- `[ErrArg]` : clé inadmissible (motif : « pas d'égalité » vs « pas d'ordre canonique SSOT » — messages
  distincts, doc §6) ; projection de champ sur container ; `==` containers ; arités/kinds d'args.
- `[ErrTotal]` : N non-const ou > nMax ; cap dérivé `union` Na+Nb > nMax ; budget MAX_NODES (existant).
- `[WarnFloatKey]` (**lowering** — provenance arithmétique, §4 ; R2 F3) / `[WarnNaUpdate]` (lowering,
  sonde statique f(na)) — **infra neuve nommée** : le Lower n'a aujourd'hui qu'un canal `error`
  (dag.ts:742 en dur) ; il gagne un `warn()` jumeau poussant `severity: 'warning'` dans le MÊME tableau
  de diagnostics (l'éditeur rend déjà les warnings d'infer par ce tuyau — surface vérifiée aux tests).
- `unsup` tranche (limites moteur, jamais des diagnostics de langage) : clé/valeur decimal (« convertir
  avec toFloat (A11) »), string, `rangePrefix`, `for … in container` (si atteint).
- Sémantiques runtime SANS canal d'effet (plein, pop-sur-vide, clé absente) : la forme de retour épinglée
  du doc (container inchangé / na scalaire) — le « diagnostic » runtime du doc appartient au journal
  app-plane futur ; transcription notée, aucune sémantique de VALEUR altérée.
- Cosmétique ACCEPTÉE (R2 F11) : les messages de mismatch de bundles (selectBundles dag.ts:1838,
  stateful :1289) peuvent imprimer des chemins de cellules internes (`m@k0@0`) — prettifier différé,
  déclaré ici (aucun canal fonctionnel ne lit ces noms).

## 9. Tests (chaque étape ; idiomes du repo)

Harnais = celui de collections.test.mjs/extrema-deque.test.mjs : compile→infer→dag, `runDag` (batch) ≡
`makeLive` (tick-par-tick + révisions) ≡ `compileDagWasm` (octets u64 exacts) ; oracle JS INDÉPENDANT
(Map triée de référence portant l'ordre canonique §4, naïf, embarqué au test — le patron « oracle naïf
embarqué » d'extrema-deque). Par étape :

1. **Lois du doc, verbatim** (chaque loi épinglée = un test nommé « L-… ») : suffixe-na de push/pop ;
   `insert(k,na) ≡ remove(k)` ; `update(k,f) ≡ insert(k, f(get(k)))` ; `has ≡ is_some∘get` ; hygiène
   −0/na ; remplacement-à-plein légal / clé-neuve-à-plein inchangé ; formes pop*/peek* ; éviction
   explicite ; caps d'algèbre Set ; loi map-purge ; contrat scanDownBatch (préfixe-dense, rejet→seed) ;
   ordre canonique par sorte (dont variant nullaire = index ctor, composite lexicographique récursif).
2. **Matrices** : sortes de clé × ops × états (vide / 1 / plein / troué interne / doublons) ; Deque :
   toutes positions de tête × wraparound × ops ; Tree : formes (racine seule, chaîne N, étoile,
   équilibré, après prune/réinsert ×k — free-list LIFO golden).
3. **Hostiles** : rafales na, ±0, ±Inf, ties massives, clés égales en masse, if-cond-na (vide canonique).
4. **Fuzz seedé vs oracle** (graine documentée, PRNG local au test) : séquences d'ops aléatoires,
   état observable complet (`entries`/`toVec`) byte-comparé sur les 3 moteurs à chaque pas.
5. **Goldens de compte de nœuds** (coût par op, §6) + budget : le programme-type plein-budget compile,
   le +1 déborde en [ErrTotal] structuré.
6. **Scan-state** (§7) ; **éditeur** (tables dérivées — les tests éditeur existants passent, complétions
   container présentes) ; **mutation** (S5 : scripts/flux-mutate.mjs scopé aux modules neufs si le
   harnais le permet — sinon documenter pourquoi).

## 10. Protocole de scellement

Par étape : implémentation + gate complet vert (`npm run test:flux` 0 fail, `tsc --noEmit` 0,
`lint:layers` 0) → commit → **revue adversariale** (agent séquentiel, un à la fois — jamais parallèle) :
fidélité spec scellée + I7 + totalité + trous de harnais + mutants à la main ; tout finding ≥ MINOR →
fix immédiat → streak 0. **2 CLEAN consécutifs = étape scellée.** Sceau final de campagne : 2 CLEAN
sur le diff ENTIER + gate + rebase de courtoisie sur origin/wyckoff-game-draft (fetch-merge, jamais force).
Livraison : branche poussée ; **JAMAIS de merge vers game-draft sans GO owner ; JAMAIS de deploy.**

## 11. Conflits & risques (assumés)

- **flux-analyse-completion** (revue en vol, Z2/Z7 restants) et **flux-compute-impl** (en vol) touchent
  kinds/infer/dag : nos ajouts sont des BLOCS additifs auto-contenus (module collections.ts neuf ; cas
  de switch et branches d'aiguillage clairement bornés) — la surface de merge est minimale et mécanique.
- **Budget** : compactions O(N²), Tree kid-batch Θ(N³) — assumés, chiffrés (§6, table par famille),
  gatés ; les régimes par famille couvrent les consommateurs ANALYSE nommés (état par-symbole ≤ 64
  en point-ops, niveaux ≤ 16, work-lists, arbres ≤ 8) ; le backing hôte O(log N)/O(N) reste la voie
  app-plane future SOUS LA MÊME API (liberté §2 — aucune réécriture de surface) ; `swings.toSet()`
  à 64 (exemple spec §8) = hors tranche v1 par budget, nommé §6.
- **Sous-spécifications du doc** (unfold, diagnostics runtime) : transcrites au plus près, ÉPINGLÉES aux
  tests, notées ici — matière à relais owner si un consommateur futur exige autre chose.
