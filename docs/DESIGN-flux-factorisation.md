# DESIGN-flux-factorisation — carte de partage de code & topologie de dépendances

> **Statut : ADDITIF, NON-NORMATIF, DESCRIPTIF.** Ce document est une **carte** (inventaire + politique de factorisation), **pas** une nouvelle surface de langage. Il **ne rouvre aucun gel**, ne renumérote rien, **ne crée aucun contrat neuf** : les appartenances qu'il consigne **pré-existent** dans les plans (il les rend explicites au même endroit). Objectif : **éviter la duplication à mesure que les piliers s'implémentent, sans sacrifier ni les performances ni le design des API**. Il est référencé *depuis* un footer dans chaque plan (§9) ; lui-même ne référence les plans que par `§`-section (jamais par n° de ligne).

---

## 1. Principe directeur — ici, partager relève de la CORRECTION, pas du DRY

L'invariant **I7** (`interpréteur ≡ WASM ≡ serveur`, replay **byte-identique**, lang §7.2/§8.1①) fait de la **duplication d'une routine déterministe un BUG de correction**, pas une simple entorse au DRY : deux piliers qui copieraient un arrondi, un tri ou un format divergeraient entre les trois moteurs ⇒ oracle 3-voies en échec ⇒ **ship bloqué** (lang §4.6.4).

Conséquence : le **FDK** (l'ombrelle stdlib + routines épinglées de lang §4.6.3) et le **jeu de routines épinglées §8.1①** (det-math demi-pair, `decimal`, PRNG entier, Unicode/`str.*`, calendaire, tri `(clé,slot)`, plan-mémoire) forment une **frontière de correction OBLIGATOIRE — pas un package `utils` optionnel**. La question « faut-il factoriser ? » est donc **déjà tranchée (oui, obligatoire, gouvernée par SSOT)** pour tout le cœur déterministe. Cette carte **étend la même discipline** aux patterns transverses restants (structurels, host-side), qui n'ont pas la contrainte I7 mais gagnent les mêmes bénéfices.

**Preuve que le mécanisme tourne déjà** : la campagne de revue qualité API (2026-07) a **propagé** les complétions `vec.*` (push/pop/first/last/slice — item Q-col-2) et `str.*` (graphemes/normalize/… — item D) **DANS la SSOT lang §4.6.3** (`lang:671`/`lang:672`), plutôt que de les laisser se dupliquer dans collections / text. La factorisation n'est pas un chantier neuf : c'est une **discipline en vigueur à formaliser**.

---

## 2. Topologie — une PILE, pas un maillage

Les plans API ne sont **pas des pairs** qui risqueraient chacun de ré-implémenter un helper : ce sont des **couches empilées sur `src/flux/lang`**. Le risque classique « N modules dupliquent le même utilitaire » **n'existe pas** ici — tout le monde se tient sur le **même socle**.

| Couche | Rôle | Réalité `src/flux` | État |
|---|---|---|---|
| **L0 — noyau déterministe** | parse → infer → abaisse → exécute | modules réels : `parse`/`ast`/`infer`/`kinds`/`dag`/`interp`/`interp-live`/`wasm`/`wasm-run`/`opt`/`pool`/`asof`/`limits`/`cost`/`scheduler`/`workers`/`mw-core`/`kernel-weights` (~52k L, ~tout en `lang`) | **existe** |
| **L1 — FDK / routines épinglées (§4.6.3, rang §8.1①)** | primitives partagées byte-identiques : `det-math`, `decimal.*`, `vec.*`, `str.*`/`fmt.*`, `time.*`, `bits.*`, `enc.*`/`crypto.*`/`id.*`, tri `(clé,slot)` | **fonctionnalité réalisée via le pipeline L0** (abaissée en `dag`→`interp`/`wasm`, couverte par `vecstd.test`/`clock.test`/…) ; **PAS un module `.ts` par primitive** (le point-fixe `decimal` a néanmoins son module cœur dédié `lang/decimal.ts` — la jambe interpréteur de la paire interp≡WASM ; les autres familles `vec`/`str`/`fmt`/`time`/`bits` n'en ont pas). Le **module `det-math` épinglé (libm-WASM) est une tâche d'impl P1** (lang §4.6.3 ; l'implémentation actuelle vit hors `src/flux`, `src/indicators/lib/det-math.ts`). | **SSOT active, module det-math P1 en attente** |
| **L2 — patterns transverses** | réutilisés par ≥2 piliers | tag-algèbre (`infer`+`kinds`), as-of/close-gate (`asof`), arène bornée (`pool`) — **existent** ; **slotmap** (idiome Flux, spec app-plane §5b) et **codec** (primitive hôte, net §3/§4.4) — **sans module dédié** | **mixte** — voir §5 |
| **L3 — surfaces pilier** | API délibérées, domaine métier | net, compute/kernels, display/chart-types, orderflow, screener, execution-intent, asset-dynamic, asset-currency, units, i18n, text, color, host-services, server, app-plane (15 piliers) | **specs (majoritairement non-implémentées)** |

**Ampleur du partage** — le **FDK (§4.6.3) est la surface partagée la plus largement référencée** : cité dans **13 docs** de l'écosystème (11 des 15 piliers L3 + collections + lang ; **4 piliers n'y renvoient pas** : asset-currency, asset-dynamic, execution-intent, server — comptage **ORGANIQUE** [corps des plans], indicatif). ⚠ **Depuis l'ajout du footer §9**, un `grep -l` BRUT renvoie les **16** plans (le footer cite lui-même §4.6.3/slotmap/codec) ; les compteurs de cette carte (ici et en §4) sont les comptages **organiques hors-footer** — les 4 non-référents portent ces termes UNIQUEMENT dans leur footer. `codec` et `slotmap` sont les **patterns transverses les plus référencés SANS module d'implémentation dédié**. Et **aucun fourre-tout `utils/common/helpers` n'existe aujourd'hui** — seul `lang/mw-core.ts` (cœur PUR partagé entre l'entrée worker Node et Browser, transport dans deux entrées minces) : l'archétype d'une factorisation **bien** faite. La duplication actuelle ≈ **zéro** ; l'enjeu est de **concevoir pour que ça le reste**.

---

## 3. Invariant de dépendance — graphe ACYCLIQUE, orienté vers le bas

```
   L3  piliers ───────┐ (importent vers le bas)
                      ▼
   L2  patterns ──────┐
                      ▼
   L1  FDK épinglé ───┐
                      ▼
   L0  noyau
```

**Règle dure** : les dépendances vont **UNIQUEMENT vers le bas** (`L3 → L2 → L1 → L0`). **Aucune** dépendance montante, **aucun** cycle. Le graphe de modules est un **DAG** — jumeau architectural exact de l'acyclicité de types `[ErrTotalType]` et du graphe d'appels `def` acyclique de flux (lang §3.2.5). C'est ce qui garde la compile **bornée**, la SSOT **propre** (une primitive a un seul foyer, en amont de ses usagers) et interdit structurellement le couplage inversé (§8b). Un pilier **compose** les couches inférieures ; il ne les modifie pas. *(Cela suppose que le cœur d'un artefact partagé possédé par un pilier — le codec de net, le patron slotmap d'app-plane — soit séparable de la surface L3 de ce pilier ; c'est le cas, ces cœurs étant déjà spécifiés indépendamment de l'API qui les héberge.)*

---

## 4. Appartenance — UN propriétaire par préoccupation (SSOT-par-préoccupation)

Chaque préoccupation partagée a **exactement un module/plan propriétaire** qui la **spécifie** ; tous les autres la **référencent par nom, sans jamais la re-spécifier**.

| Préoccupation transverse | Propriétaire (foyer SSOT) | Couche | Mentionnée dans (grep, indicatif) |
|---|---|---|---|
| tag-algèbre / axes dimensionnels (dim, `meas[u]`, `metric[id]`, paire `fx`) | **lang** `infer`+`kinds` (§3.2.2/§3.2.8) | L2/L0 | asset-currency, units, compute |
| jointure **as-of** / close-gate (§8.5b) | **lang** `asof.ts` | L2/L0 | net, compute, asset-currency, app-plane |
| **arène bornée** (A13, zéro-alloc) | **lang** `pool.ts` (+ `DESIGN-flux-zero-alloc-datapath`) | L2/L0 | tous |
| `decimal`/`vec`/`str`/`fmt`/`time`/`bits`/`enc`/`crypto`/`id` | **lang §4.6.3 (FDK)** | L1 | 13 docs (§2) |
| **slotmap** (idiome Flux : `vec(E,N)` + tombstones `na` + handles `{slot,gen}` anti-ABA) | **app-plane §5b** (patron canonique) — la forme **keyée** `Map(Handle,V,N)` = **collections §3.3** (qui « généralise l'idiome, ne le double pas ») | L2 | app-plane, display, collections, compute, net, asset-currency, orderflow |
| **codec / sérialisation** (`codec<κ>`, `Sink<μ>`) | **net** (§3 types / §4.4 sémantique) | L2 | net, app-plane, collections, display, compute, host-services, i18n, units, text, asset-currency |
| catalogue de **capacités / ocap** (default-deny) | **host-services §11** ↔ app-plane §3 (SSOT là) | L2 | net, server, app-plane |
| **TEA** / Model / `update` / journal `[msg]` | **app-plane §1/§2** | L2 | screener, execution-intent, display (LM §6.4) |
| registre **C31** sortes host-opaques (`Handle`/`Domaine`/`Cursor`/`Bar`/`Tick`/`Tf`/`Universe[N]`) | **lang §4.1.5 C31** (journal owner-signé) | L0 | net, display, asset-currency, screener, host-services |

---

## 5. Les deux cibles « build-once » (priorité d'implémentation)

Empiriquement, **deux** patterns transverses sont **référencés par plusieurs plans mais n'ont aucun module d'implémentation** — les seules vraies cibles de factorisation à l'amorçage des piliers :

1. **`slotmap`** — propriétaire **app-plane §5b** (patron canonique : `{slots: vec(E,N) ; live ; count}`, handle `{slot,gen}` anti-ABA, pierres tombales `na`, free-list O(1) optionnelle). C'est un **idiome de niveau Flux** (écrit en `vec.fill`/`vec.setAt`/`m with {…}`), pas une routine hôte ; sa forme **keyée par identité** est `Map(Handle,V,N)` de **collections §3.3**. À **fournir une seule fois** comme template/bibliothèque, référencé par display (LayoutModel §6.4) et tout Model à collection variable bornée. *(Note : screener key « par IDENTITÉ, pas par slot » — ce n'est PAS un consommateur slotmap.)*
2. **`codec`** — propriétaire **net** (§3 `codec<κ>`/`Sink<μ>`, §4.4 sémantique). Routine **hôte épinglée** de (dé)sérialisation kindée byte-identique. À **bâtir une seule fois** chez net, consommée par les piliers qui sérialisent. *(`src/flux/pack` EXISTE mais est une **préoccupation distincte** — assemblage d'artefacts `.fluxpack` (loader/writer/verify/zip, gouverné par `DESIGN-flux-wasm-runtime` §2.2/§2.6), avec sa propre sérialisation d'artefact WASM ; il ne consomme PAS le `codec<κ>` de net. Pas de plan pilier `pack`/persistence consommant le codec à ce jour ; ne pas présumer de consommateurs non écrits.)*

Tout le reste a **déjà un foyer** : as-of (`asof.ts`), arène (`pool.ts`), tag-algèbre (`infer`/`kinds`), primitives FDK (§4.6.3, réalisées via le pipeline L0). Aucun autre module transverse à créer.

---

## 6. Zéro-coût — pourquoi la factorisation ne sacrifie PAS les performances

La tension habituelle **DRY ⟂ perf** (factoriser = indirection runtime : appels, vtables, génériques) est **dissoute par le modèle de compilation de flux** :

- lambdas **second-class → INLINÉES / défonctionnalisées** au site du kernel d'ordre supérieur (lang §3.2.9, « aucun objet-closure ni pointeur de fonction dans la donnée ») ; `[CallPoly]` **monomorphisé par-site** (lang §3.2.3) ; tout **abaissé en DAG puis en WASM** (`DESIGN-flux-wasm-opt-catalog` + `DESIGN-flux-zero-alloc-datapath`).
- ⇒ **la source partagée est SPÉCIALISÉE / inlinée par site à la compilation**. DRY à l'écriture, **code machine spécialisé** à l'exécution — les deux à la fois. Et une **unique implémentation optimisée** (le noyau L0/L1) bat **N** implémentations médiocres dupliquées.

Sur le cœur déterministe, **partager est perf-POSITIF** : c'est *le* chemin optimisé (WASM, pools bornés, kernels épinglés), pas une abstraction qui le ralentit.

---

## 7. API-positif — factoriser l'IMPLÉMENTATION, pas l'interface

Factoriser le substrat **ne fusionne pas les API**. Chaque pilier garde sa **surface délibérée** (le `Sub`/`codec` de net, les kernels de compute, les chart-types de display, le TEA d'app-plane). Mieux : la discipline SSOT **améliore** le design en forçant des **signatures canoniques** — p. ex. `vec.slice(at:lit, len:lit) ≡ Table.slice(at:lit, len:lit)` (une seule convention pour la famille *slice/limit*, alignée exprès : `lang:671` « signature ALIGNÉE sur la SSOT gelée `Table.slice` compute §3.3 » ; imposée cette session par Q-col-2/ITEM-D). Le DRY est ici **API-positif**, pas un compromis.

---

## 8. Anti-patterns explicitement REJETÉS

- **(a) Fourre-tout `utils`/`helpers`/`common`.** **INTERDIT.** Un grab-bag devient un dépotoir à propriété floue, crée des **dépendances circulaires** (il finit par importer de partout — ce que l'acyclicité §3 bannit), et **concurrence le FDK** (« où vit une primitive partagée ? » aurait deux réponses, érodant la SSOT). Une primitive partagée a **un** foyer nommé (§4), jamais un tiroir générique.
- **(b) Couplage inversé.** Un module (code) ne **dépend jamais** de la couche d'architecture au-dessus de lui : la carte connaît les modules, pas l'inverse. *(Distinct des renvois de doc : un header de plan PEUT pointer cette carte — §9 —, c'est de la navigation, pas une dépendance de code.)*
- **(c) Partage AMBIANT.** Pas de global mutable partagé, pas d'état implicite : le partage passe par l'**import explicite d'un propriétaire nommé** — jumeau de l'ocap (« jamais d'autorité ambiante », app-plane §3).

---

## 9. Référencement — comment les implémenteurs trouvent cette carte

**Depuis un footer appendé dans chaque plan** (décision owner : PAS de `CLAUDE.md` racine). Un **footer labellisé** est appendé en fin de chaque plan API — « Implémentation — partage de code (à lire AVANT d'implémenter ce plan) : … » **nommant les propriétaires** (slotmap → app-plane §5b · codec → net §3/§4.4 · as-of/arène/tag-algèbre/FDK §4.6.3 → lang) — de sorte qu'un agent qui lit un plan pour l'implémenter voit la discipline ET les propriétaires **sans même ouvrir cette carte**.

**Contrainte de sûreté — APPENDRE EN EOF, jamais INSÉRER au milieu.** Le footer est **appendé APRÈS la dernière ligne** du fichier ⇒ **aucun numéro de ligne EXISTANT ne bouge** (les nouvelles lignes sont toutes en fin). C'est load-bearing : il subsiste ~44 **réfs inter-plans par n° de ligne** (fragiles), p. ex. `collections:74 → « compute l.383/375/378 »`, `i18n:34 → « units §148 »`, `execution-intent:42 → « compute §217 »` ; une **insertion** de ligne au milieu de compute/units les ferait dériver — l'append-EOF, **non** (vérifié : `compute:383` inchangé après l'ajout). L'écrasante majorité des renvois (~2270 `§N.M` + ~315 `C##` + ~525 `A##` — position-indépendants) survivraient de toute façon ; l'append-EOF garantit **0 dérive** même pour les réfs-ligne fragiles. *(Un footer plutôt qu'une extension de ligne d'en-tête : les en-têtes des plans sont **hétérogènes** — certains wrappent sur plusieurs lignes, color/collections diffèrent — donc l'append-EOF est **uniformément** sûr.)*

Cette carte, elle, ne référence les plans que par **`§`-section** (jamais par n° de ligne) — donc appender un footer à un plan ne la casse pas. *(Dette latente notée : convertir les ~44 réfs-ligne inter-plans en réfs `§` durcirait la toile ; tâche séparée.)*

---

## 10. Checklist d'implémentation (à mesure que les piliers se bâtissent)

1. **Avant d'écrire un helper dans un pilier** : chercher sa préoccupation dans §4. Si un propriétaire existe ⇒ **RÉFÉRENCER**, jamais ré-implémenter. Sinon ⇒ **désigner un propriétaire** (l'ajouter à §4) puis implémenter **là**, en amont.
2. **Toute routine déterministe** (touchée par I7) **DOIT** vivre en **L1** (§4.6.3, épinglée §8.1①) — jamais dupliquée dans un pilier. C'est une frontière de correction, pas de style.
3. **Respecter l'invariant acyclique §3** : dépendances vers le bas uniquement ; un `lint` de graphe de modules (deps montantes ⇒ échec) est le pendant CI de `[ErrTotalType]`.
4. **Priorité amorçage** : fournir le patron `slotmap` (app-plane §5b) et bâtir le `codec` (net) **avant** les piliers qui en dépendent (§5), pour qu'aucun pilier ne soit tenté de le refaire localement.
