# DESIGN — Flux : screener borné (map-reduce hôte, keyé par identité) (ADDITIF au gel P0)

> Un screener n'est pas une boucle non bornée : c'est un **`map` keyé d'une fonction totale sur un `vec<AssetKey>` à capacité statique + un `topK` keyé**. Le fan-out est hissé en map-reduce borné énuméré par l'hôte — l'architecture à deux étages de SQL / kdb+ `select … by sym`.
>
> **Refs** : `§8.5` = cross-series/tag d'actif (`DESIGN-flux-lang.md`) ; `§4.6.3` = `vec.map`/`vec.topK` ; `§8.6` item 10 = `data:source` ; `§7.3` = multi-worker ; `C31` = sortes host-opaques ; `C33` = alias de type. **Statut : ADDITIF — `Universe` = **UNE sorte neuve**, un **feuillet host-opaque plat sous ⊤** (façon `variant`/`ui` du plan APP, §3.2.1 ; join/meet = ⊤/⊥ inter-sorte ; **0 hauteur/structure de treillis**) — extension de la table C31 **figée P0** — **sign-off owner ACCORDÉ (décision owner 2026-07-04)**, assumée comme telle (PAS « 0 sorte »). 0 grammaire neuve.**

---

## 1. Thèse
La totalité borne le coût-par-barre d'un script ; un scan de N symboles inconnus est un fan-out non borné. Le fan-out ne vit **pas** dans le graphe dataflow du langage : il est hissé en map-reduce borné, chaque instance restant un script total mono-actif, le fan-out énuméré et ordonnancé par l'hôte (comme le multi-worker §7.3 ordonne le DAG pur).

## 2. `universe()` — un feed `data:source`-class pinné
```
universe(filter: UniverseSpec) : Universe[N_max]      // N_max = capacité const-foldée (jamais runtime)
```
- **`Universe[N]`** = une **sorte host-opaque plate sous ⊤** (feuillet C31, cf. statut ; **join/meet inter-sorte = ⊤/⊥**, comme toute sorte plate) — **PAS** un `vec<AssetKey>` : **aucune arête `≤` vers `vec`**, donc impossible de l'élargir en vec et de perdre le keyage. Ses **seuls** opérateurs sont keyés-par-identité et stateful — distincts, **par la sorte**, du `vec.map`/`vec.topK` pur de §4.6.3 : `.top(n: lit, keyFn) : vec<AssetKey>[n]` (les `n` clés de plus haut score — les slots au-delà des membres **classables** [non-`warming` ET score non-`na`, §4] sont remplis `na`, sous-remplissage `min(classables, n)` façon `t.top` figé compute §3.4) · `.screen(keyFn) : Universe[N]` (univers re-scoré/filtré, keyé) · `.count : num` (membership courante de l'univers, as-of ≤ barre, **keyFn-indépendante** — ≠ le compte de RÉSULTAT qui garde `.top`, cf. §4).
- **`AssetKey ≜ string`** (alias transparent **C33**, 0-sorte) = la clé de résolution de `series()` (§8.5a, « clé allowlistée host-unique »). `series : AssetKey -> asset` ; seule une clé littérale statique const-folde un tag concret.
- **`UniverseSpec`** = un **`variant` de prélude hôte** (`topByVolume(k) | byList([keys]) | bySector(s, k) | byLiquidity(min, k)`) — une DSL de filtre **fermée** (pas du code script) ; ses **ctors visibles** en font un `variant` ordinaire ⇒ **0 sorte C31 neuve** (seul `Universe` l'est, ①). **Chaque ctor porte une capacité `N_max` const-foldée** — le `k` de `topByVolume`/`bySector`/`byLiquidity`, la longueur littérale de `byList`. L'hôte énumère ; le script ne boucle jamais sur le marché.
- **Feed pinné** : la composition varie par barre ⇒ `universe()` est un feed `data:source` dont la membership par-barre est **journalisée + pinnée** (append-only, as-of causal ≤ barre) dans le contexte de replay. Capacité `screen:read` (default-deny).
- **Tie-break de classement pinné** : les clés de rang (volume) égales au bord N sont fréquentes ⇒ tie-break **total par octets `AssetKey`**, pinné dans le contexte de replay, partagé par `topByVolume` et `vec.topK`. Sans lui, interp/WASM admettent des sets différents ⇒ I6/I7 cassés.

## 3. La composition — `map` et `topK` keyés par identité
```
top10 = universe(topByVolume(200)).top(10, (k) -> zscore(returns(series(k).close), 30))   // .top keyé : rend les AssetKey
```
- **`.top(n, keyFn)` et `.screen((k) -> …)` = les opérateurs keyés du `Universe`** — distincts, **par le type `Universe`**, du `vec.map`/`vec.topK` pur de §4.6.3 (le `vec.map` positionnel **n'existe pas** sur un `Universe`). `.top` rend les **clés** de plus haut score ⇒ on peut **nommer** le top-N (le but du screener) ; un `.map→topK` scalaire jetterait l'identité. Le paramètre-clé `k` de `.top`/`.screen` (`k : AssetKey ≜ string`, **sans tag** — un string n'en porte pas) est lié avec une **provenance keyée per-instance** telle que **`series(k) : price[α,β]`** — le skolem est sur le **résultat**, pas sur `k` (même discipline que `withAsset`, **asset-dynamic §1**, dont le skolem est sur `x` pas sur la clé ; **règle disclosée `provenance-keyée → skolem`** = un **raffinement additif** du repli figé `series(kDyn) → price[⊤base,⊤quote]` de §8.5c/A9, réservé à une clé **pinnée-par-provenance** [ce binder d'opérateur keyé], jamais le const-fold de tag concret qui exige un littéral) ⇒ `series(k)`/`footprint(on:k)` (orderflow §2.4, même patron re-verrouillé) dans le corps sont unit-safe sur `price[α,β]` ; les combinaisons cross-`k` retombent sur `ratio`/`⊤` par l'algèbre (asset-currency ; goldens inchangés).
- **État keyé par IDENTITÉ, pas par slot (load-bearing)** : `universe()` **permute** ses slots chaque barre (le rang bouge). L'opérateur `Universe` est **keyé** (façon collection differential-dataflow) : l'état par-instance (`scan`/`ema`/`cvd`) est indexé par `AssetKey`, **jamais** par l'index de slot — sinon un `scan` verrait son état réassigné à un autre actif à chaque permutation (corruption silencieuse).

## 4. Warm-up sur churn & incrémentalité
- **Ré-entrant à froid** : la mémoire bornée force l'éviction à la sortie de l'univers ⇒ une re-entrée est à froid (pas d'état conservé). Un indicateur stateful (`ema`/`scan`) sur un entrant frais n'a pas de warm-up ⇒ l'instance porte un `signal` **`warming`** et est **exclue de `.top`** tant que la membership < warm-up requis. Les `na` de warm-up ne polluent pas le top-N. **De même, un membre non-`warming` dont le keyFn rend un `na`-de-VALEUR à cette barre** (gap de données, dénominateur nul, `zscore` à variance nulle — distinct du warm-up ET de la tombale, distinction figée compute §3.5/§3.6) est **promu tombale et exclu de `.top` À L'IDENTIQUE d'un `warming`** (slot `na` de sortie, jamais classé-dernier-avec-clé-rendue façon `vec.topK` nu) ⇒ **un membre est classable ssi il est non-`warming` ET son score est non-`na`** — les deux exclusions (`warming`, basée-membership ; `na`-de-score, basée-keyFn) sont **cumulatives** (ni le `na` de warm-up ni le `na`-de-VALEUR ne polluent le top-N). Un `warming` reste exclu **même si l'auteur masque son `na` par `nz`/`??`** : son état stateful non-chauffé est une valeur **non-fiable** (fausse, pas seulement `na`), jamais une opt-in au classement. La **politique d'éviction + warm-reset est PINNÉE** (contexte de replay, avec la membership et le tie-break §2) — sinon deux ré-exécuteurs divergeraient sur « qui est à froid ». Sous churn (ou scores `na`), **`.top(n)` peut rendre < n clés** ⇒ le consommateur lit la **cardinalité du RÉSULTAT** — `vec.count` sur le `vec<AssetKey>[n]` rendu (ou l'itération `na`-aware, qui saute les slots `na`) = `min(classables, n)`, aligné sur `count' = min(count, k)` du `t.top` figé (compute §3.4) — **jamais** le `.count` d'univers (§2), keyFn-indépendant, qui ne reflète ni le warm-up ni les `na`-de-VALEUR de ce keyFn.
- **Incrémentalité, honnêtement bornée** : incrémental pour les membres stables ; plein warm-up à chaque churn ⇒ coût réel borné par **`N_max × W_max`**, pas `O(churn)`.
- **Déterminisme sur churn** : un entrant a besoin de son historique pré-entrée (t−W..t−1), jamais pinné pour un non-membre. Replay byte-identique exige soit (a) pinner l'historique de tout l'univers potentiel dans un journal **plateforme** (anti-triche OK), soit (b) carve-out **auteur-replay** (screener sur feed d'auteur = non anti-triche re-exécutable). Même dichotomie que l'order-flow.

## 5. Invariants préservés
- **Totalité** : `N_max` const-foldée ⇒ mémoire + coût bornés (`N_max×W_max`). Chaque instance totale.
- **Déterminisme (I6/I7)** : membership + tie-break pinnés ; état keyé par identité ; churn = anti-triche seulement sur journal plateforme (§4).
- **Causalité / pare-feu** : membership as-of ≤ barre ; `universe()` = feed hôte entrant en ANALYSE comme une `Series`, jamais l'inverse.

## 6. Non-but préservé
Le scan illimité reste hors-plan (totalité) — `N_max` est une borne de ressource (top-N à la fois), pas d'expressivité ; c'est ainsi que tout screener temps-réel fonctionne réellement.

## 7. Phase — post-v1
Dépend de : §8.5 `series()` (gaté par le lowering §8.1) + lowering des itérateurs bornés en ANALYSE + `universe()` `data:source` + l'opérateur keyé-par-identité.

## 8. Exemple golden
```
// Force relative : les 10 alts les plus forts vs BTC, bornés à 200, NOMMÉS (topK keyé)
top = universe(topByVolume(200)).top(10, (k) -> series(k).close / series("BTC-USD").close)   // rend des AssetKey
```

---

> **Implémentation — partage de code (à lire AVANT d'implémenter ce plan)** : [`DESIGN-flux-factorisation.md`](DESIGN-flux-factorisation.md) — carte des patterns transverses & de leurs propriétaires (slotmap → app-plane §5b · codec → net §3/§4.4 · as-of / arène / tag-algèbre / FDK §4.6.3 → lang). **Référencer un propriétaire, jamais dupliquer** (le partage relève de la correction I7, pas du DRY).
