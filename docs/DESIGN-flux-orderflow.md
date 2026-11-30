# DESIGN — Flux : order flow, horloge d'information & footprint (ADDITIF au gel P0)

> **Le pilier order-flow de Flux.** Une barre n'est pas un intervalle de temps : c'est une **re-bucketisation causale** d'un flux d'entrée. Ce document spécifie (1) l'**horloge d'information** (`volumeBar/dollarBar/tickBar/imbalanceBar/trade`) comme constructeurs de `clock` **dans le slot re-bucketiseur du contrat §8.1** ; (2) les **kinds structurés bornés** `book`/`footprint` (= `vec<record>`) ; (3) l'**ingestion déterministe** du flux de trades via `data:source` ; (4) le **kernel hôte** `kernel:footprint` à classification d'agresseur pinnée ; (5) le **per-trade réactif** (§14) via horloge d'événement + journal validé. Causalité et no-repaint sont **hérités** des invariants I2/I3.
>
> **Refs** : les renvois `§1`–`§15` désignent **ce document** ; les renvois à `DESIGN-flux-lang.md` portent leur sous-numéro (`§3.2`, `§7.3`, `§8.1`, `§8.5`, `§8.6`) ; `AC§x` = `DESIGN-flux-asset-currency.md` (algèbre devise). **Statut : ADDITIF — 0 sorte de treillis neuve, **0 production de grammaire** §4.1 ; touches de ce doc (cf. accounting catégorisé HANDOFF) : la relâche **I5** (§6, affaiblissement scopé), le **membre [Src] `closedByGuard`** (§2.2), l'aiguillage **`@` compute-on-clock** (4ᵉ chemin `@`, §2.4), le **binder de payload d'événement** `on trade(t)`/`bookEvent(e)` (§14, règle de binding).**

---

## 1. Thèse & périmètre

**Thèse.** L'analyse order-flow n'exige ni impératif ni boucle libre. Le contrat d'horloge §8.1 est **déjà** un re-bucketiseur d'un flux sur un axe non-temporel : `renko/pnf/range` re-bucketisent le **prix**. Une **barre d'information** re-bucketise le **flux de trades** (seuil = volume / notionnel / compte / déséquilibre) — le primitif SOTA (*information-driven bars*, López de Prado). Le carnet et le footprint deviennent des **kinds structurés bornés** snapshottés à la clôture ⇒ causaux et sans-repaint par héritage d'I2 (floor-contenant) / I3 (unité clôturée). Le **per-trade réactif** (fire-on-trade, absorption, iceberg, spoofing) est offert par une **horloge d'événement** (§14), jamais par une boucle impérative.

**v1-done de ce pilier** = un user écrit un indicateur d'**info-bars** (volume/dollar/tick bars re-bucketés) tracé, byte-identique, sans repaint. **Footprint / CVD / delta / imbalance / absorption / spread / per-trade** exigent la **donnée brute trades+carnet** ⇒ **TIER-COMPLET, post-v1** (§11) — jamais dans le tier OHLCV-approx, qui n'a pas de côté par-trade.

**Deux tiers** (§11) :
- **TIER-TÔT** — info-**bars** (OHLC re-bucketé) approximées depuis l'OHLCV existant ⇒ 0 donnée neuve, re-bucketiseur du slot **P5**. Pas de footprint ici.
- **TIER-COMPLET** — footprint / CVD / spread / per-trade **exacts** depuis les trades bruts + carnet ⇒ donnée §8.6 (post-v1) + `kernel:footprint`.

**Non-buts (permanents).**
- **Itération impérative du carnet complet non-tronqué** avec contrôle de flux data-dépendant = totalité non-bornée. Hors-scope ; les signaux réels se font en **réductions bornées** sur le snapshot depth-D (§4.2) ou en patterns par-événement (§14).
- **Latence sub-ms HFT colocalisée** — limite de déploiement (Worker navigateur), partagée avec les plateformes hébergées (kScript inclus). Hors-scope.

---

## 2. L'horloge d'information (re-bucketiseur)

### 2.1 Le contrat re-bucketiseur (extension du slot §8.1)
Un re-bucketiseur est **entièrement défini** par un triplet pur, total, déterministe sur l'accumulateur `Acc` :
```
init   : Acc                                   // seed const-foldé
step   : (Acc, Event) -> Acc                    // accumulation par événement, causale
closes : (Acc) -> signal                        // la barre clôt quand ce prédicat passe true
```
`renko/pnf/range` (§8.1) sont des instances où `Event` = une barre-prix ; les info-horloges, où `Event` = un **trade PRÉ-CLASSIFIÉ** du journal (§3). Le kernel `aggressor-v1` (§5.2) assigne le côté agresseur **en amont** (l'état tick-rule cross-barre vit dans le journal), et le triplet re-bucketiseur opère **purement sur ces events classifiés** — comme `renko/pnf/range` opèrent sur des barres-prix déjà formées. Le slot, le locateur floor-contenant (I2) et l'aiguillage `@` sont réutilisés ; la classification est une **passe kernel amont, hors triplet**.

### 2.2 Les 5 constructeurs
| Ctor | `Acc` | `step` | `closes` |
|---|---|---|---|
| `volumeBar(v: volume[B])` | `Σ size` | `acc + t.size` | `acc ≥ v` |
| `dollarBar(d: pv[Q])` | `Σ price·size` | `acc + t.price*t.size` | `acc ≥ d` *(le plus stationnaire — recommandé)* |
| `tickBar(n: lit)` | compte | `acc + 1` | `acc ≥ n` |
| `imbalanceBar(θ: volume[B], maxTrades: lit, maxElapsed: duration)` | `{ signed:volume[B], count:num, firstTs:time, lastTs:time }` | maj des 4 champs | `\|acc.signed\| ≥ θ` **ou** `acc.count ≥ maxTrades` **ou** `acc.lastTs − acc.firstTs ≥ maxElapsed` |
| `trade` | — | — | clôt chaque événement — ANALYSE-légal via §14 |

- **Événement-frontière = whole-event crossing** (D1) : le trade qui franchit le seuil clôt la barre. Une barre est donc de taille **`≥` seuil**, pas `=`, avec une **queue lourde à droite** — un event unique `≥` seuil (liquidation, whale) produit une barre mono-niveau ; `tickBar` est immune (quantum 1), les autres overshootent. Les stats aval ne doivent pas supposer des barres égales ; l'hôte émet un **diagnostic d'overshoot** quand un event dépasse le seuil d'un facteur (≥2×).
- **`θ` de `imbalanceBar` est `volume[B]`** ; son `Acc` est un **record** `{ signed:volume[B], count:num, firstTs:time, lastTs:time }` pour que `closes:(Acc)→signal` soit **self-contained** : `|acc.signed|≥θ ∨ acc.count≥maxTrades ∨ acc.lastTs−acc.firstTs≥maxElapsed` — tous **journal-pinnés** (pas de wall-clock, aucune brèche pare-feu). `tickBar(n:lit)` reste `lit`. La garde empêche la clôture non bornée. Une barre close **par la garde** (`|acc.signed|<θ`, pas de signe fiable) est signalée par **`closedByGuard : signal`** — un **membre du set [Src]** (sorte `signal` **existante** ⇒ 0 sorte neuve, additivité [Src] ; cf. HANDOFF), **toujours disponible** : `const-false` sur **toute** horloge **sauf `imbalanceBar`** (où il vaut le signal de garde). Uniforme en disponibilité (pas de `[ErrSrc]`, pas de règle conditionnelle à l'horloge — comme `volume`) — un script l'exclut. (`firstTs` latche au 1er event `count:0→1` ; seed pré-init ⇒ `na`-collapse ⇒ garde `false`.)
- **Seuils dimensionnés** : un littéral de seuil **hérite le tag `[B]`/`[Q]` du contexte `@`-actif** (`dollarBar(1e6)` sur un chart `[BTC,USDT]` ⇒ `pv[USDT]`).

### 2.3 La `Series` produite, warm-up, invariants
- Une info-barre produit une ligne de `Series` (§8.5a) : `{ t:time, open/high/low/close:price[B,Q], volume:volume[B], + charge footprint §4 }`, sur l'axe ordinal (I1).
- **Warm-up** : la 1ʳᵉ barre accumule jusqu'au seuil ; avant, en formation (présentation, §3.3). I6 : un indicateur sur info-clock hérite du warm-up de son kernel (§8.1 I6).
- **I1–I7** : I1 index ✓ ; I2 floor-contenant sur la séquence de trades ✓ ; I3 unité clôturée ⇒ repaint inexprimable ✓ ; I4 grille réelle ✓ ; I5 relâché scopé (§6) ; I6/I7 = §5.2 + §9.

### 2.4 Sémantique `@`-info-clock : compute-on-clock
`footprint()@infoClock` et `book(depth)@infoClock` ne sont pas le reclock `[At]` du §8.1① (qui remappe une colonne scalaire déjà matérialisée). C'est une **nouvelle règle d'aiguillage `@`** — typage + lowering **additifs** (comme les 3 chemins de §8.1① ; **0 grammaire neuve**, le `@` existe) : l'info-clock **re-bucketise le journal de trades** (§3) pour le kernel, qui agrège **sur** ces frontières (compute-on-clock). L'**actif est routé par une CLÉ**, pas une colonne prix : `footprint(on?: AssetKey)` / `book(on?: AssetKey)` où **`on` est la clé de résolution** (§8.5a) qui route le kernel vers le journal de cet actif ; **`on` OMIS ⇒ actif primaire** (`footprint()@clk`). Le binding du journal étant **pinné au compile**, un `on` fourni est admis sous **deux formes** : (a) une **clé littérale** const-foldée, ou (b) un `on` **lié comme paramètre-clé d'un opérateur keyé englobant** (le `k` de `universe.top((k) -> …)`/`.screen`, ou la clé d'un `withAsset`) : ce binder introduit `k` dans Γ avec une **provenance « clé-keyée » — une origine de LIAISON, pas un simple string** (analogue à la discipline de provenance de `withAsset` asset-dynamic §1, mais sur l'origine de liaison, pas une whitelist de source) que le checker **trace** ; l'actif est **pinné par-instance** (routage journal host) et le `Footprint` porte le tag **skolem `price[α,β]`** (comme `withAsset` — **pas** le const-fold de tag concret de §8.5c, qui exige un littéral). Une clé de **toute autre origine** (un `input` string, une concaténation, un `let` de string runtime) ⇒ **`[Err]`**, **jamais** un repli silencieux sur le primaire (qui donnerait le mauvais actif en silence). **Pas d'argument prix-source** (mort : le kernel lit le journal). Enregistrée au registry (§8.1④).

---

## 3. Ingestion déterministe du flux de trades

### 3.1 Le producteur `data:source` order-flow
Un producteur de `Series` (AC§4.1, §8.6 item 10) de `meta.kind = Venue`, exposant `trades` (tick-par-tick) et `book` (snapshot + deltas L2). Capacité `data:source` (vendeur-vérifié, post-v1) ; le WASM ne tient jamais la socket.

### 3.2 Le journal canonique — un flux, ordre total, immutabilité gagne
Un flux d'exchange a de l'ordre-arbitraire, du dédup, des gaps/resync. L'hôte normalise en **un seul journal canonique** (trades et book-deltas fusionnés) :
- **Clé d'unicité** = `(exchange, channel, seqNo|tradeId, ts)` ⇒ dédup déterministe.
- **Ordre cross-canal total** : trades et book-deltas sont un seul flux avec un **tie-break cross-canal pinné** — à `ts` égal : **book-delta avant trade** (le book reflète l'état avant que le trade le consomme), puis clé lexicale `(channel, seqNo)`. Pinné dans le lot det-math. Sans ça, la quote-rule lit un carnet ambigu ⇒ I7 cassé.
- **Immutabilité gagne** : « ordre par seqNo » et « append-only » sont réconciliés par une règle de priorité — un event tardif **au-delà du watermark K** (barre déjà clôturée) est un **diagnostic-drop pinné** (jamais de révision d'une barre close ⇒ I2 tenu) ; un event tardif dans K (barre en formation) est incorporé. Le rebuild seqNo-canonique est une fonction totale définie : « appliquer en ordre jusqu'au watermark ; drop-and-diagnose au-delà ». La barre close est autoritaire même si un tri seqNo ultérieur diverge.
- **Journal = entrée pinnée du contexte de replay** (comme la DB tz / graine PRNG / `baseccy` AC§4.6).
- **Journal PLATEFORME de confiance = la clé anti-triche** : pour l'UGC anti-triche, le journal canonique est **produit par la plateforme** (`data:source` vendeur-vérifié), consommé à l'identique par l'auteur ET le vérificateur. Un feed brut de l'auteur ⇒ auteur-replay seul (§9). L'anti-triche order-flow existe si et seulement si le journal est plateforme-de-confiance.

### 3.3 Le bord vif (forming) — no-repaint par construction
- Barre-info en formation + carnet live = CANVAS (présentation) — live-DOM Bookmap autorisé.
- À la clôture : footprint agrégé + snapshot carnet immuables en ANALYSE — règle « K derniers en formation » (§8.6 item 10). Resync = truncate-and-reappend au bord vif, jamais réécriture d'une barre close.

---

## 4. Les kinds structurés bornés `book` / `footprint`

### 4.1 Définitions (`vec<record>` à capacité const-foldée)
```
type Level     = record{ price: price[B,Q], size: volume[B] }
type Book(D)   = record{ bids: vec<Level>[D], asks: vec<Level>[D], bidVol: volume[B], askVol: volume[B] }   // D ≤ 200 ; bidVol/askVol = Σ sizes VIVES (champ kernel)
type FpLevel      = record{ price: price[B,Q], bidVol: volume[B], askVol: volume[B], unkVol: volume[B] }
type Footprint(N) = record{ levels: vec<FpLevel>[N], delta: volume[B], coalesced: signal }   // N ≤ 1024 ; delta = Σ(askVol−bidVol) VIVE (champ kernel)
```
- `Book` et `Footprint` sont des **records** ; les niveaux du footprint = `fp.levels` (un `vec`), le flag `fp.coalesced` = un champ (§4.3).
- `bids`/`asks` triés (best en tête) ⇒ `bestBid = bk.bids[0].price`.
- **`unkVol`** : volume de trades non classables (premier trade / post-gap / ni feed-side ni carnet) ⇒ ni bid ni ask, un 3ᵉ bucket ⇒ **conservation** `Σ(bidVol+askVol+unkVol) = volume de barre` (jamais de mauvaise attribution ni de perte).
- **Capacité encodée** : `D ≤ 200`, `N ≤ 1024` — le const-fold **rejette** `book(depth:5000)`. Slotmap trié par prix (pierre-tombale §3.2.5) ⇒ mémoire bornée ⇒ totalité.
- **Débordement `> N` niveaux** : coalesce des niveaux extrêmes par une **règle pinnée** (lot det-math, comme `aggressor-v1`) : les niveaux les plus éloignés du POC fusionnent, le prix du bucket = **moyenne pondérée-volume** (routine `decimal` pinnée). Le diagnostic est **exposé au script** (`fp.coalesced : signal`) — pas de nombre faux silencieux. le champ `fp.delta` (Σ kernel) survit exactement à la coalescence (la fusion préserve les sommes par-champ) ; les métriques **par-niveau** (value-area, POC) sur une barre coalescée sont approximées ⇒ le **POC** peut atterrir sur un prix de bucket fusionné (sans trade réel) et doit être **gaté sur `not fp.coalesced`** (ou exclure les buckets fusionnés de l'argmax).

### 4.2 Constructeurs & le bonus dimensionnel
```
book(on?: AssetKey, depth: lit = 20)     : Book(depth)       // `on` littéral OU keyé-pinné (2 formes §2.4) ; omis ⇒ primaire ; depth ≤ 200
footprint(on?: AssetKey, cap: lit = 512)  : Footprint(cap)    // `on` omis ⇒ primaire ; libre-dynamique ⇒ [Err] (2 formes §2.4) ; cap ≤ 1024
```
Les signaux order-flow ne sont pas des primitives neuves — c'est l'algèbre §3.2 + les réductions `vec` §4.6.3 :
```
spread = bk.asks[0].price - bk.bids[0].price              // price[B,Q] − price[B,Q] → level[B,Q]   (bk = record)
delta  = fp.delta                                        // champ kernel : Σ(askVol−bidVol) sur niveaux VIFS (0 tombstone na) → volume[B]
cvd    = scan(fp.delta, (p) -> p + fp.delta)             // volume[B] cumulé
poc    = fp.levels.topK(1, (r) -> r.bidVol + r.askVol + r.unkVol)[0].price   // topK na-safe (na hors-tête §4.6.3) ; gaté sur `not fp.coalesced`
```

### 4.3 Règles de type
- **`Footprint` est un `record{ levels: vec<FpLevel>[N], delta: volume[B], coalesced: signal }`** : `fp.delta`/`fp.coalesced` = projections ([Proj]). Les **agrégats-somme communs** (`fp.delta` = Σ signé ; `bk.bidVol`/`askVol` = Σ sizes) sont **calculés par le kernel sur ses niveaux VIFS** ⇒ projections scalaires, **0 problème `na`**. Le vec brut `fp.levels` sert à l'**inspection par-niveau** : `fp.levels[i].askVol` ([Index] puis [Proj]) ; `fp.levels.topK(…)` (na-safe). **`fp.levels.sum(lambda)` n'existe pas** ; `fp.levels.askVol` directement = [ErrField].
- **`Book` est un `record`** : `.bids`/`.asks` = [Proj] ; `bids[i]` = [Index] ; `bids[i].price` = [Proj]. `Book` et `Footprint` sont **tous deux des records** (non indexables directement) ; on indexe leurs `vec` internes (`bk.bids[i]`, `fp.levels[i]`).
- **Tombstones & réductions (load-bearing)** : les vecs bruts `fp.levels`/`bk.bids`/`asks` ont une **capacité `N`/`D`** mais `k` niveaux **réels** par barre, le reste = tombstones `na` (slotmap §3.2.5). Un **`vec.sum`/`fold` script-side nu** sur ces tombstones **propagerait `na`** (lang §3.2.8 (A8) : `sum`/`avg`/`fold` ∉ absorption {max/min/nz}) ⇒ les **agrégats-somme passent par les champs kernel** (`fp.delta`, `bk.bidVol`/`askVol`, sommés sur les vifs — **frozen-clean, projection**). Un agrégat-somme **custom** non couvert par un champ (rare) n'est **PAS exprimable in-language** : il n'existe pas de lift `vec<record>`→Table (donc pas de route `dropNa`/`agg`, qui sont Table-only), et `vec.sum` nu propage le tombstone `na` ⇒ un tel agrégat exige **un champ kernel dédié de plus** (le kernel `kernel:footprint` est le point d'extension, pas l'in-script). **Aucune sémantique de réduction neuve.** Sûrs directement sur le vec brut : `.topK` (na trié hors-tête §4.6.3) et l'index (`fp.levels[i]` au-delà de `k` = `na`, borné).
- **Présentables** ([Plot], §3.2) : `delta`/`cvd`/`spread`/`poc` traçables ; `Book`/`Footprint` bruts non-présentables en ligne ⇒ rendus par leur représentation (§8).

---

## 5. Le kernel hôte `kernel:footprint`

### 5.1 Le contrat d'agrégation (échappatoire perf, §8.6 item 4)
L'agrégation lourde par-trade (histogramme volume-at-price, reconstruction de carnet) = kernel hôte vetté (`kernel:footprint`, FFI) — hors langage ⇒ coût-par-barre borné. Entrée : le journal canonique (§3.2). Sortie : `Footprint(N)` + `Book(D)` bornés.

### 5.2 `aggressor-v1` — classification pinnée, graine incluse
Le côté agresseur (`dir` ∈ {−1 sell, 0 unk, +1 buy}) décide `bidVol`/`askVol`/`unkVol`. Artefact **`aggressor-v1`** version-épinglé (lot det-math, partagé interp≡WASM), graine et état entièrement spécifiés :
1. **feed-side** (maker/taker) si présent ;
2. sinon **quote-rule** si le carnet est disponible au `ts` du trade (via l'ordre cross-canal §3.2) : `≥ ask → +1`, `≤ bid → −1` ;
3. sinon **tick-rule** : `uptick → +1`, `downtick → −1`, `égal → hérite du prior` — le prior-price vit dans le journal (§2.1), donc défini à travers les barres ;
4. **premier trade / post-gap / aucune voie** ⇒ **`0` (unk)** → `unkVol` (jamais une attribution arbitraire ; conservation §4.1).

Comme D5 livre le footprint trades-seuls (carnet L2 plus tard), la voie (2) est souvent absente au tier initial ⇒ (3)/(4) portent, graine `0`/prior-journal pinnée ⇒ I7 tenu.

---

## 6. Multi-horloge (relâche de I5) — affaiblissement scopé d'invariant

§8.1 **I5** = « 1 clock/série en v1 ». Un footprint en overlay sur un chart-temps = 2 horloges. C'est un **affaiblissement scopé d'un invariant figé** (1 → N horloges), assumé comme tel.
- **Mécanisme** : N horloges causales indépendantes (chacune re-bucketise le même journal), alignées à l'horloge d'affichage par jointure **as-of floor-contenante** (= cross-series §8.5b / `@` higher-lower §8.1).
- **Preuve de causalité jointe (déchargée)** : chaque horloge est causale par I2 ; l'alignement as-of est **`≤`-seulement** ⇒ aucune horloge ne lit le futur d'une autre ⇒ le join de N horloges est causal.
- **Post-v1**. Un chart nativement en `dollarBar` (1 horloge) ne relâche pas I5 ⇒ tier-tôt faisable avant (§11).

---

## 7. Budget de frame & backpressure — latence de présentation, pas correction d'analyse

La totalité par-événement tient (travail + état bornés/event) ; la totalité par-frame est data-dépendante. Résolu par la séparation latence/correction (§14) :
1. La coalescence de surcharge est une **fonction déterministe du journal** (bucketing pinné, §3.2), pas du wall-clock ⇒ live et replay lisent le même flux coalescé.
2. Off-thread : le DAG de l'info-horloge tourne sur le multi-worker (§7.3).
3. Coarsening intrinsèque : `dollarBar(d)` a un débit borné par construction.

> Le budget de frame borne la latence de **présentation** (quand tu vois le signal), pas la correction de l'**analyse** (ce que le signal est, dérivé du journal pinné). Sous rafale, le rendu lag ; la valeur calculée reste exacte et rejouable.

---

## 8. Présentation — un footprint EST une représentation (§8.1③)

Le rendu footprint réutilise le RepresentationDescriptor à 6 hooks (§8.1③) :

| hook | pour le footprint |
|---|---|
| `transform` | l'info-horloge (§2) re-bucketise le flux |
| `reduce` | agrégation LOD des cellules (brèche #1) |
| `renderPrimitive` | la grille de cellules bid/ask (primitive hôte) |
| `updateLastUnit` | patch de la barre en formation |
| `liveReduce` | la dernière colonne live |
| `persistKey` | `"footprint-v1"` |

⇒ « order-flow footprint » = une représentation dont le `transform` est une info-horloge.

---

## 9. Invariants préservés

- **Totalité** : `book`/`footprint` bornés (`D≤200`, `N≤1024`) ; kernel hôte à sortie bornée ; `imbalanceBar` clôture bornée par garde (§2.2) ; per-frame = latence de présentation, pas correction (§7/§14).
- **Causalité / no-repaint** : hérités d'I2/I3 ; carnet live confiné au CANVAS ; les événements entrent au temps d'arrivée, lus as-of floor-contenant.
- **Déterminisme / byte-identité (I6/I7)** : journal canonique pinné + ordre cross-canal pinné (§3.2) ; `aggressor-v1` graine incluse (§5.2) ; coalescence pinnée (§4.1) ; sommes en `det-math` ; `canonical-na`.
- **Anti-triche (portée)** : le déterminisme order-flow est ré-exécutable pour l'anti-triche **seulement sur un journal plateforme-de-confiance** (§3.2) ; un feed brut d'auteur est auteur-replay seul.
- **Pare-feu** : le carnet live n'entre jamais dans l'ANALYSE.
- **Gel** : **0 sorte de treillis neuve** (`book`/`footprint` = `vec<record>`), **0 production de grammaire** (§4.1), treillis §3.2 intact ; **touches assumées** (cf. HANDOFF) — `closedByGuard` (membre [Src]) + la relâche **I5** (§6) + l'aiguillage **`@` compute-on-clock** (4ᵉ chemin `@`, §2.4) + le **binder de payload d'événement** `on trade(t)` (§14, règle de binding).

---

## 10. Intégration (engine-core, registry)

- **Additif à engine-core** (§8.5d, §9 lang) : une info-horloge déclare sa dépendance de flux ; l'hôte fournit le journal comme entrée supplémentaire (moteur `Series`-agnostique, verrou ①).
- **Registry** (§8.1④) : `volumeBar/…/imbalanceBar` + l'aiguillage `@` compute-on-clock (§2.4) s'enregistrent dynamiquement à côté de `renko/pnf/range`. Le descripteur footprint → registry de représentations.

---

## 11. Plan de build par phase (les 2 tiers)

| Étape | Livre | Dépend de | Phase |
|---|---|---|---|
| **§8.1 clock lowering** | resample causal `@` exécuté | brèche #1 (P5) | **P5 / juste après** |
| **Re-bucketiseur générique** | `renko/pnf/range` + triplet §2.1 | ↑ | **P5** |
| **TIER-TÔT : info-BARS approx** | `volumeBar/dollarBar/tickBar` (OHLC), sans footprint | ↑ | **P5-adjacent** |
| **Kinds `book`/`footprint`** | `vec<record>` + réductions + [Index]/[Proj] | types spine | **additif** |
| **Relâche I5 scopée** | overlay info-bar + preuve causalité jointe | as-of (§6) | **post-v1** |
| **TIER-COMPLET : donnée brute** | `data:source` trades+book + `kernel:footprint` + `aggressor-v1` + journal plateforme | §8.6, det-math | **post-v1** |
| **§14 per-trade réactif** | horloge d'événement + committed-journal | tier-complet | **post-v1** |
| **Représentation footprint** | rendu cellules (§8) | brèche #1 + registry ④ | **post-v1** |

**Meilleur ratio valeur/effort** : le tier-tôt (info-bars) tombe quasi-gratuitement sur le re-bucketiseur P5 déjà prévu.

---

## 12. Décisions

- **D1** — volume-frontière = **whole-event crossing** ; giant-bar `≥` pas `=` assumé + diagnostic d'overshoot (§2.2).
- **D2** — classification = **`aggressor-v1` pinnée, graine `0`/prior-journal incluse** (§5.2), artefact versionné det-math.
- **D3** — `imbalanceBar` θ **fixe v1** + garde bornée obligatoire (§2.2) ; adaptatif = post-v1.
- **D4** — `book` depth 20 (≤200) ; footprint cap 512 (≤1024) ; débordement = coalesce pinnée + `fp.coalesced` exposé (§4.1).
- **D5** — **footprint (trades seuls) avant le carnet L2** ⇒ quote-rule souvent absente au départ, d'où la graine `aggressor-v1` (§5.2).

---

## 13. Galerie d'exemples (golden déterministe — §16)

```
// 1. CVD sur dollar-bars — delta = champ kernel (Σ sur niveaux vifs)
fp    = footprint()@dollarBar(1e6)
delta = fp.delta                                         // Σ(askVol−bidVol) vive, 0 tombstone na
plot scan(delta, (p) -> p + delta) as cvd

// 2. Absorption : gros delta, prix stagnant
absorp = abs(delta) > 500 and abs(change(close, 1)) < atr(14) * 0.1   // 500 : lit → volume[B] par le contexte (comme dollarBar(1e6))
mark absorp "absorption" { size: 6 }

// 3. Spread live-clôturé, en level (bk est un record)
bk = book(depth: 10)@volumeBar(200)
plot bk.asks[0].price - bk.bids[0].price as spread

// 4. Point of control
fpi = footprint()@imbalanceBar(1000, maxTrades: 5000, maxElapsed: 300s)   // 1000 : lit → volume[B] (type de θ) ; 300s (DUR = s/ms)
plot (not fpi.coalesced) ? fpi.levels.topK(1, (r) -> r.bidVol + r.askVol + r.unkVol)[0].price : na as poc

// 5. Per-trade réactif (§14) — fire sur un gros lift agressif, en analyse
bk1 = book(depth: 1)@trade                         // meilleur niveau, par événement
on trade(t) -> mark (t.size > 500 and t.aggressor == +1 and t.price >= bk1.asks[0].price[1]) "sweep"   // aggressor +1 = buy (dir A6 : {−1 sell, 0 unk, +1 buy}) ; 500 : lit → volume[B]

// 6. edge case — le carnet live ne peut pas entrer dans l'analyse
//    book.live() ⇒ [ErrFirewall] « non-causal : carnet live en CANVAS, snapshot en analyse »
```

---

## 14. Per-trade réactif — horloge d'événement + journal validé

**Le principe** : séparer *quand tu vois le signal* (latence live, présentation, best-effort) de *ce qu'est le signal* (valeur déterministe du journal canonique, rejouable). Le live impératif n'est pas reproductible ; la valeur dérivée du journal l'est.

- **Horloge d'événement causale** `@trade` / `@bookEvent`, avance le dataflow ANALYSE **par événement**, off-render-thread :
  ```
  on trade(t) -> signal          // t : record{ price:price[B,Q], size:volume[B], aggressor:dir, ts:time }
  on bookEvent(e) -> signal       // e : add / cancel / trade à un niveau
  ```
  Totalité = travail + état bornés par événement (le « bar » = 1 event). Causal (I2/I3). L'event-clock **lie le payload** `t`/`e` — **extension du binding de `onStmt`** (le `on` figé résout un host-ref ; ici il **lie** comme un param de lambda), **assumée** (cf. HANDOFF, règle de binding additive §14 post-v1).
- **La plupart des « per-tick » sont déjà totaux** : fire-on-trade = prédicat borné ; iceberg/absorption = `scan` borné ; spoofing/pulling = pattern sur `@bookEvent` ; « forme du carnet live maintenant » = présentation (snapshot en analyse).
- **Réactions au carnet = réductions bornées** sur le snapshot depth-D (`book().bidVol` = champ kernel Σ sizes vives ; `bk.bids[i]` pour l'inspection par-niveau), jamais une boucle impérative sur la mutation live.
- **Overload** : la coalescence est pinnée dans le journal (§7) ⇒ live lag, analyse exacte ; totalité mémoire tenue (buffer d'entrée hôte borné).
- **Résiduel** : (a) itération impérative du carnet complet non-tronqué = hors-scope (rare) ; (b) latence HFT colocalisée = limite de déploiement partagée avec les plateformes hébergées.

Le per-trade réactif est **ANALYSE-légal, causal, déterministe, rejouable**.

---

## 15. Questions ouvertes

- Intégration `engine-core` / registry / représentation à 6 hooks (§8/§10) : à **confirmer contre le code `chart-render/`** en session d'implémentation (les hooks sont marqués « À CRÉER » en P5 dans §8.1).
- Split-tail pinné pour les giant-bars (§2.2) : additif ultérieur si la stationnarité des barres devient load-bearing pour un kernel statistique.
- `imbalanceBar` θ adaptatif (EMA, López de Prado) : additif post-v1, scan causal borné.

---

> **Implémentation — partage de code (à lire AVANT d'implémenter ce plan)** : [`DESIGN-flux-factorisation.md`](DESIGN-flux-factorisation.md) — carte des patterns transverses & de leurs propriétaires (slotmap → app-plane §5b · codec → net §3/§4.4 · as-of / arène / tag-algèbre / FDK §4.6.3 → lang). **Référencer un propriétaire, jamais dupliquer** (le partage relève de la correction I7, pas du DRY).
