# DESIGN — Flux : l'identité d'instrument structurée (`base[B]` + `quote(Q)` + place-en-méta)

> Le **tag d'actif** de Flux. Un prix n'est jamais un nombre nu : c'est un **taux**, quote-par-base. Ce document spécifie l'identité d'instrument comme un **n-uplet à arité fixe `(B, Q [, @v])` sur un seul axe de tag orthogonal** — la **base** (l'actif), la **quote** (l'unité porteuse du prix), la **place** (optionnelle, opt-in). `fx` et `money` sont des **kinds existants taggés** (pas des sortes neuves). Le tag est une **annotation de type effacée avant le store `Float64`** : 0 sorte structurelle, 0 symbole de grammaire, 0 hauteur de treillis, 0 octet d'exécution. Le substrat de typage vit dans [`DESIGN-flux-lang.md`](DESIGN-flux-lang.md) (A9 §3.2.8, règle (iii) §3.2.2, contrat cross-série §8.5) ; ce document en est la spécification complète, propagée aux piliers réseau, dataframe, plan APP et affichage.

## 1. Thèse et périmètre

**La thèse.** Un prix est un **taux = quote-par-base**. Une identité d'instrument confond trois axes orthogonaux qu'il faut séparer : (1) l'**actif de base** (BTC, AAPL) ; (2) la **devise de cotation** (USD/EUR/USDT — la vraie **UNITÉ** du prix) ; (3) la **source/place** (notre indice, Coinbase, Binance). Une clé opaque unique `[id]` ne distingue **ni** BTC-USD de BTC-EUR (unités différentes, mélangeables en silence sous `+`), **ni** l'indice de la place. Une recette réseau frappant `symbol=BTCUSDT@Binance` tandis que l'identité dimensionnelle ne porte que `"BTC"` enferme la devise (USDT) et la place (Binance) dans une string opaque — dimensionnellement invisibles, un-checkable.

Le tag d'actif est donc un **n-uplet à arité fixe `(B, Q)`** sur **un seul axe orthogonal** (le 3ᵉ axe de §3.2.2, qui préserve le plafond « jusqu'à trois tags indépendants »). La **base `[B]`** est l'actif ; la **quote `(Q)`** est l'**unité porteuse** du prix. La **place/source reste en MÉTADONNÉE** (`AssetProducer.meta`, non un tag dimensionnel) — pour que deux places' `price[BTC,USD]` restent **composables** en un indice composite ; un **tag de place opt-in** (3ᵉ composante du n-uplet `(B,Q,@v)`, défaut OFF) ouvre la discrimination stricte per-place pour l'arbitrage. Une **famille d'arêtes FX énumérées** (`price[B,Q1] × fx[Q2/Q1] → price[B,Q2]` au `×` ; conversion `÷fx`, réciproque `1÷fx`, chaînage `fx÷fx` au `÷`) rend la conversion de devise sûre par le type.

**Ce que cela rend Flux et non Pine.** *Unités-correct* — `±` exige `(B,Q)` identiques composante-par-composante ⇒ le mélange d'actifs **ET** le mélange de devises sont refusés à la compilation (Pine additionne AAPL+MSFT et BTC-USD+BTC-EUR en silence ; Flux refuse les deux). *Conversion type-safe* — un taux de change est un `fx` ordonné explicitement taggé devise-paire, la conversion est une annulation d'unité vérifiée par le type. *Composable* — la place est une métadonnée, donc deux places se composent en indice ; la discrimination d'arbitrage se paie à la demande. *Backward-compatible* — `price[primary, baseccy]` ≡ un script single-asset d'aujourd'hui, byte-identique (un script mono à quote constante ne voit jamais l'axe quote).

## 2. Le modèle KIND/TAG

### 2.1 Le tag d'actif = un n-uplet à arité fixe sur UN axe (pas N axes)

Le tag d'actif est **un n-uplet à arité fixe `(B, Q [, @v])` sur UN axe orthogonal** — PAS deux/trois/quatre axes indépendants. La règle générale de §3.2.2 plafonne un kind à **trois tags orthogonaux** (représentation-num `f64`/`decimal`, représentation-temporel `machine`/`calendar`, **tag d'actif**) ; ce plafond tient : l'axe d'actif porte un n-uplet 2-composantes (`B`, `Q`) — 3-composantes quand la place est épinglée — **chaque composante à clé string avec son propre top par-composante**, énumérée composante-par-composante (§4.6.4 lang). La hauteur de treillis est inchangée : un n-uplet de coordonnées plates sous un kind, pas des niveaux empilés.

Un `decimal price[BTC,USD]` porte donc **3 tags coexistants** (représentation-num `decimal` + actif `[BTC,USD]` + dimension), l'orthogonalité tenant aux trois axes, la composante actif portant un 2-uplet.

### 2.2 Les kind-signatures (par dimension)

| kind | dimension | tag d'actif | justification |
|---|---|---|---|
| `price` | `pt(P)` | **`[B,Q]`** | un prix EST un taux = quote-par-base ⇒ porte les DEUX |
| `level` | `vec(P)` | **`[B,Q]`** | un écart de prix (`close−open`) vit dans le même espace affine ⇒ même `(B,Q)` |
| `volume` | `V` | **`[B]`** | un volume est un **décompte de l'actif de base** (coins/actions) — **PAS de quote** (`Q` absent, jamais `⊤quote`) |
| `pv` | `P·V` | **`[Q]`** | un money-flow / notionnel est un **montant en devise** : `price[B,Q] × volume[B]` annule la base, la quote survit comme unité ; **base droppée** (§3.2) |

Notation : `price[BTC,USD]`, `volume[BTC]`, `pv[USD]`. La **base `[B]`** ride toute dimension dérivée de l'actif **SAUF `pv`** (price/level/volume, et les composées `P²`/`slope`/`eom`/`V²`…), `pv` la droppant (`pv[Q]` seul) ; la **quote `(Q)`** ride **uniquement** les dimensions contenant le facteur `P` (price/level/pv et composées `P²`/`P²·V⁻¹`/`slope` — **PAS** `volume`, qui est `V` pur). Les kinds **sans-dimension** (`ratio`, `osc`, `num`, `signal`, `dir`) et **purement temporels/ordinaux** (`time`, `duration`, `barindex`, `clock`, `string`) ne portent **aucun** tag d'actif.

Le tag de quote n'apparaît **que là où la dimension contient le facteur `P`** : c'est la lentille dimensionnelle appliquée au tag — la quote est l'unité de la dimension-prix, donc elle suit `P`, pas `V`. C'est `price[B,Q] × volume[B] → pv[Q]` qui **réintroduit** la quote dans la dimension monétaire. Garder `Q` hors `volume` préserve la byte-identité des kernels de volume (`obv`/`ad`/`pvt` produisent `volume[B]`, `Q` absent). Miroir d'A11 : `money ≡ pv` (a une devise), `qty ≡ volume` (n'en a pas).

### 2.3 `fx` et `money` = kinds existants portant le tag — 0 nouvelle sorte

- **`fx[Q1/Q2]` ≜ le kind `ratio`** (sans-dim, centré 1) portant une **annotation OPTIONNELLE de paire de devises ORDONNÉE** `[Q1/Q2]`. Un taux FX *est* `πᵢ/πⱼ` (le système de change est un seul vecteur-valeur de rang 1), un **scalaire sans-dimension** — le coin P⁰ que le treillis nomme déjà `ratio`. **L'annotation de paire est un AXE DE TAG À PART** (un couple ordonné `(Q1,Q2)` de clés string), **distinct de l'axe d'actif `(B,Q)`** et **porté UNIQUEMENT par `ratio`** : son **top EST le `ratio` NU lui-même** (l'absence de paire), les paires concrètes habitant **sous** le `ratio` nu — exactement comme les `[id]` concrets habitent sous `⊤actif` (A9) ou les bornes d'`osc` sous `osc(-∞,∞)`. Aucun symbole `⊤pair` neuf, aucune hauteur neuve : c'est un axe **fini-par-famille** (les paires énumérables au point de vérif, comme les ids — §3.2.1) ; son join/meet (§2.5) et sa clôture (§4.6.4) sont énumérés au même titre que `[id]`. Comme il ne vit QUE sur `ratio` (qui **ne porte JAMAIS le tag d'actif (iii)**), il ne fait jamais coexister un 4ᵉ tag avec l'axe d'actif (le plafond « trois tags » par-kind reste intact : price/level/volume/pv portent au plus (repr-num, repr-temps, actif) = 3 ; `ratio` porte au plus {repr-num, annotation de paire} = 2 — jamais l'actif). **Directionnel** : `fx[USD/EUR]` et `fx[EUR/USD]` sont des tags distincts (le taux dépend du sens) ; l'orientation inverse passe par le `÷` **réciproque** `1 ÷ fx[Q1/Q2] → fx[Q2/Q1]` (§3.3), jamais par une primitive inventée. `fx` n'est **pas une sorte** — `ratio` annoté, exactement comme `period` = `vec(T)` taggé `calendar` (A10) et `decimal` = numérique taggé `(scale)` (A11).
- **`money[Q]` ≜ une ÉCRITURE-ALIAS de `pv[Q]`** (A11 pose déjà `money ≡ pv`, `qty ≡ volume[B]`), **jamais une sorte distincte**. Un montant réglé (solde, fill, commission) est `decimal pv[Q]`. `pv[Q]` est la notation canonique dans l'algèbre ; `money[Q]` n'apparaît qu'au plan APP/display, signalé comme alias.

### 2.4 Les tops par-composante

L'axe d'actif a son top global `⊤actif` (A9) ; chaque composante a son propre top sous le `⊤actif` du n-uplet (lui-même sous le `⊤` global) :

- **`⊤base`** — top de la composante base.
- **`⊤quote`** — top de la composante quote.
- **`⊤venue`** — top de la composante place, **uniquement quand le tag-place opt-in est armé** (§4.5).

Mutuellement orthogonales : `price[BTC, ⊤quote]` (base connue, quote élargie) et `price[⊤base, USD]` (base élargie, quote connue) sont des kinds légaux distincts. Le « tout élargi » `price[⊤base, ⊤quote]` est l'ancien `price[⊤actif]` (base ET quote perdues) — ce que produit le `×` cross-actif de la covariance sur prix bruts (§5.4).

L'**axe d'annotation de paire `fx`** (§2.3, porté uniquement par `ratio`) est distinct et **son top EST le `ratio` NU** (l'absence de paire), **pas un `⊤pair`** : deux paires concrètes distinctes joignent vers le `ratio` nu (§2.5), jamais vers un sommet neuf.

**Le défaut de place = un sentinel CONCRET `@composite`, PAS `⊤venue`.** L'absence de tag de place n'est pas le top `⊤venue` (le moins informatif) — ce serait inverser la discipline d'A9 (où le défaut `[primary]` est une clé concrète **sous** `⊤actif`). L'absence de place = un sentinel concret `@composite` (le niveau indice). Conséquence : `price[BTC,USD,@composite] ⊔ price[BTC,USD,@coinbase]` élargit à `price[BTC,USD,⊤venue]`, et `price[BTC,USD,@composite] + price[BTC,USD,@coinbase] → [ErrDim]` (on n'additionne pas un niveau-indice à une place précise). Quand le tag-place n'est pas armé (le défaut global), la composante est **absente** et ne participe à aucune règle.

### 2.5 Join/meet — chaque composante ÉLARGIT vers son top (régime « actif », jamais `[ErrRepr]`)

```
price[B1,Q]  ⊔ price[B2,Q]  = price[⊤base, Q]        (B≠B' : base élargie, quote partagée préservée)
price[B,Q1]  ⊔ price[B,Q2]  = price[B, ⊤quote]        (Q≠Q' : quote élargie, base préservée)
price[B1,Q1] ⊔ price[B2,Q2] = price[⊤base, ⊤quote]    (les deux ≠)
tag ⊔ ⊤(de sa composante) = ⊤(de sa composante)
⊤comp ⊔ ⊤comp = ⊤comp                                 (RÉFLEXIF : un top est UN élément, égal à lui-même)
volume[B1] ⊔ volume[B2]     = volume[⊤base]           (une seule composante)
pv[Q1]     ⊔ pv[Q2]         = pv[⊤quote]              (une seule composante)
fx[Q1/Q2]  ⊔ fx[Q1/Q2]      = fx[Q1/Q2]               (axe de paire : paire identique préservée)
fx[P]      ⊔ fx[P']  (P≠P') = ratio                   (paires ≠ : annotation DROPPÉE → ratio NU = top de l'axe de paire)
fx[P]      ⊔ ratio          = ratio                   (un fx s'élargit vers le ratio nu, son top)
```

C'est le point le plus important : le join ÉLARGIT, et la **sûreté ne vient PAS du join** (qui élargit, pour que deux places' `price[BTC,USD]` restent composables en indice) mais de l'algèbre `±` taggée (§3.1). Le **meet est dual** sur le treillis plat `{clés} ∪ {⊤comp, ⊥comp}` par composante : `⊤base ⊓ [B] = [B]` (raffine vers la clé connue) ; `[B1] ⊓ [B2]` (B1≠B2) = le **⊥ par-composante** (contrainte insatisfiable), qui en **position MEET exigeante** (un paramètre demandant `price[BTC]` nourri `price[ETH]`) surface en `[ErrDim]`. Le meet de composante ne passe PAS par la correction L1 (qui gouverne les kinds scalaires incomparables — `dir⊓signal=lit` — pas les composantes de tag d'un même kind). **L'axe de paire `fx`** est dual de même : `ratio ⊓ fx[P] = fx[P]` ; `fx[P] ⊓ fx[P']` (P≠P') = le `⊥`-de-paire. Face à une **feuille non-ratio** (osc/signal/dir/num) ou une dimension, `fx` joint **comme le `ratio` qu'il est** (`fx ⊔ osc = num`, `fx ⊔ price = quantity`…), annotation droppée — §4.6.4 le couvre exhaustivement.

**Réflexivité d'une composante-top (load-bearing pour la totalité).** Un top de composante est un **élément UNIQUE du treillis, égal à lui-même** (`⊤quote = ⊤quote`) ⇒ il est identique à lui-même dans le test d'identité de `±`/comparaisons. Donc `level[B,⊤quote] − level[B,⊤quote] → level[B,⊤quote]` est **licite**, comme le `price[⊤actif] − price[⊤actif] → level[⊤actif]` permissif d'A9 : la sûreté est forfaitée dès qu'une composante atteint son top (via un `id`/une quote dynamique §8.5c, ou un join mixte §2.5), pas re-refusée au `±` — sinon un `close − close[1]` sur une série à quote dynamique deviendrait illégal.

## 3. Les règles `± / × / ÷` + la règle de rôle FX

Le principe (§3.2.2 régime iii) : **tags identiques ⇒ retombe sur les règles de dimension, le tag préservé à travers `± × ÷`**. « Identiques » signifie **identité sur chaque composante présente**.

### 3.1 `±` — exige `(B,Q)` IDENTIQUES sur chaque composante présente, sinon `[ErrDim]`

```
price[B,Q] − price[B,Q] → level[B,Q]        (pt−pt=vec ; base ET quote préservées)
price[B,Q] ± level[B,Q] → price[B,Q]        (pt±vec=pt ; close+atr de la MÊME paire)
level[B,Q] ± level[B,Q] → level[B,Q]
volume[B]  ± volume[B]  → volume[B]          (une composante : base identique)
pv[Q]      ± pv[Q]      → pv[Q]              (une composante : quote identique)

price[B1,Q] + price[B2,Q] → [ErrDim]         (base ≠ : le bug AAPL+MSFT)
price[B,Q1] + price[B,Q2] → [ErrDim]         (quote ≠ : le bug BTC-USD + BTC-EUR)
pv[Q1]     + pv[Q2]       → [ErrDim]         (sommer un PnL USD et un PnL EUR sans conversion)
```

La règle : `addClass(±, κ[t⃗ₐ], κ[t⃗_b]) = κ'[t⃗ₐ]` si la dimension est `±`-compatible **et** `t⃗ₐ = t⃗_b` composante-par-composante ; sinon `[ErrDim]`. La conjonction `base ET quote` est l'analogue de l'égalité dimensionnelle conjonctive (`P ET V ET T` doivent tous coïncider). Une composante-**top est réflexive** (`⊤quote = ⊤quote`, §2.5) ⇒ `price[B,⊤quote] − price[B,⊤quote] → level[B,⊤quote]` est licite. Sur entrées mono (`[primary, baseccy]`), `±` ne voit aucun mismatch ⇒ verdict identique à un script single-asset.

**`fx ± fx` droppe l'annotation de paire.** Deux `fx` étant des `ratio` (n-uplet d'actif vide), `±` retombe sur `ratio±ratio→ratio` en droppant la paire → `ratio` nu (`fx[USD/EUR] + fx[USD/EUR]` comme `fx[USD/EUR] + fx[EUR/GBP]`) : une somme/différence de taux est une **magnitude, pas un taux**. Le **transport de tag des kernels** est un chemin distinct : `ema(fxUE)` GARDE `fx[USD/EUR]` — l'asymétrie déjà existante du tag d'actif (`ema(price[B,Q])` garde le tag, mais `price+price` manuel tombe en `quantity` par `[Affine]`).

**`[Affine]` hérite la MÊME discipline de tag.** La règle séparée `[Affine]` (combinaison affine normalisée `Σλᵢ·eᵢ`, λᵢ const) — celle qui type `(high+low)/2`, `sma+2·stdev`, dema/tema — réconcilie le tag d'actif **exactement comme `±`** : les `eᵢ` partagent `(B,Q)` composante-par-composante, sinon `[ErrDim]` (top réflexif, §2.5). Sans cela, `(btcUsd + btcEur)/2` (mêmes B, quotes USD≠EUR) se normaliserait en `Σλ=1` et type-checkerait en `price` valide, court-circuitant le refus de mélange de devises. Avec : quotes ≠ → `[ErrDim]` ; mêmes `(B,Q)` → `Σλ=1→price[B,Q]`, `Σλ=0→level[B,Q]` (le tag ride ces issues dimensionnées), sinon `Σλ≠0,1 → quantity` + avertissement (dimension effacée ⇒ **sans tag d'actif**).

### 3.2 `pv` DROPPE la base — décision intentionnelle

Le `pv` porte **la quote SEULE** (`pv[Q]`, base droppée), délibérément. `price[B,Q] × volume[B] → pv[Q]` : la base s'apparie puis **s'efface**, car un money-flow est un **montant en devise, base-agnostique**. (Le cas sensé est même-base — prix × volume du *même* actif ; le `×` l'EXIGE désormais : base ≠ = **`[ErrDim]`** véridique « ACTIFS distincts » — amendement [R120] : un money-flow au prix d'un AUTRE actif est le piège de copier-coller archétypal, que le widen originel laissait passer en silence.) Conséquence assumée : `pv[USD]` de BTC et `pv[USD]` d'ETH portent le **même** tag et `±`-composent (`notionnelBTC + notionnelETH → pv[USD]` passe) — **dimensionnellement correct** : sommer des notionnels dans une même devise est le comportement portefeuille voulu (un dollar est un dollar), PAS le bug d'addition d'actifs. La discrimination per-actif sur les money-flows, quand on la veut, se récupère en gardant les `pv` per-actif dans un `vec`/`Table` clé sur `[B]` (compute §3.5). Le bug que `±` attrape est le mélange de DEVISES (`pv[USD]+pv[EUR]`), pas le mélange de bases sur un flux monétaire.

### 3.3 `÷` — gelé préservé ; arêtes `fx` (dérivation · réciproque · chaînage triangulaire)

Le `÷` droppe le tag : `price[BTC]/price[ETH] → ratio` (§8.5c). On préserve les verdicts cross-base/cross-cross et on raffine le coin même-base/quote-≠ : `btcUsd/btcEur` rend `fx[USD/EUR] ≤ ratio` (un kind plus spécifique, byte-identique au runtime, qui **coerce vers `ratio`** ⇒ 0 changement en aval). La dispatch **`price÷price` est un 2×2 sur `(Bₐ=?Bᵦ, Qₐ=?Qᵦ)`** ; les divisions PAR un `fx` (conversion, réciproque, chaînage) et les cellules de loi-de-groupe (A2) sont énumérées exhaustivement (§4.6.4) :

```
price[B,Q]  ÷ price[B,Q]    → ratio          (même-B même-Q : P⁰ sans-dim, tag droppé)
price[B1,Q] ÷ price[B2,Q]   → ratio          (base ≠, quote = : le cross-rate BTC/ETH, tag droppé)
price[B,Q1] ÷ price[B,Q2]   → fx[Q1/Q2]       (même-B, quote ≠, Q1 ET Q2 CONCRÈTES : un TAUX DE CHANGE)
price[B1,Q1]÷ price[B2,Q2]  → [ErrDim]       (base ≠ ET quote ≠ concrètes : aucune composante partagée — R99 ; texte pré-R99 biffé [R126])

— CONVERSION ÷ (X tagué-quote ÷ fx ; gatée sur le NUMÉRATEUR du fx = quote de X ; X ÷ fx[Q1/Q2] ≡ X × fx[Q2/Q1]) :
price[B,Q1] ÷ fx[Q1/Q2]    → price[B,Q2]       (numérateur Q1 = quote ⇒ s'annule, Q2 la remplace ; (Q1/B)÷(Q1/Q2)=Q2/B)
price[B,Qa] ÷ fx[Qn/Qd]    → [ErrDim]  si Qa≠Qn   (MISMATCH : paire fx inadaptée = erreur de série — amendé [R120] ; l'original élargissait ⊤quote)
level[B,Q1] ÷ fx[Q1/Q2]    → level[B,Q2]   ·   pv[Q1] ÷ fx[Q1/Q2] → pv[Q2]   (idem conversion ; mismatch → [ErrDim], amendé [R120])

lit 1       ÷ fx[Q1/Q2]    → fx[Q2/Q1]       (RÉCIPROQUE : numérateur = littéral `1` (kind `lit`), matché AVANT coercition ⇒ arête DÉDIÉE ; SEULE voie d'inversion)
fx[A/Q]     ÷ fx[B/Q]      → fx[A/B]         (CHAÎNAGE triangulaire : dénominateur Q PARTAGÉ s'annule → cross-rate ; A=B → fx[A/A] NORMALISÉ en ratio nu)
fx[P]       ÷ fx[P2]       → ratio          (arête (fx,fx) sans pivot partagé : annotation droppée)
ratio NU ÷ fx · fx ÷ ratio NU → ratio       (un opérande = ratio NU [SANS annotation] : annotation droppée)
level[B,Q]  ÷ level[B,Q]   → ratio
pv[Q]       ÷ volume[B]    → price[B,Q]       (loi de groupe A2 : P·V÷V=P ; base PRISE DU DIVISEUR, quote survit)
pv[Q]       ÷ price[B,Q]   → volume[B]       (A2 : P·V÷P=V ; quote s'annule, base prise du diviseur)
```

2 cellules sur 4 reproduisent le `→ratio` byte-identiquement ; même-B/quote-≠ raffine en fx, tout-concret-≠ rejette (R99) [R126]. L'arête `(FX-DERIVE)` raffine le verdict `ratio` en `fx[USD/EUR] ≤ ratio` (l'expression existait, son verdict était `ratio` ; le raffinement la rend distinguable et réutilisable) : `fx` s'efface vers le même `f64` (byte-id), coerce vers `ratio` ⇒ tout code aval attendant un `ratio` reçoit l'`fx` sans changement.

**Totalité sur les composantes-top.** La cellule même-B/quote-≠ → `fx[Q1/Q2]` n'arme l'annotation de paire **que si Q1 ET Q2 sont des clés CONCRÈTES statiques**. Si une quote est `⊤quote` (join mixte §2.5 ou clé dynamique §8.5c), le `÷` **DROPPE vers `ratio` nu** (jamais un `fx[⊤quote/USD]`) — le défaut « tag connu seulement sur clé littérale statique, sinon top » (§8.5c) appliqué à l'axe de paire, qui le garde libre de top et la dispatch TOTALE. La **réciproque** `1 ÷ fx[Q1/Q2] → fx[Q2/Q1]` est gatée sur le numérateur = littéral `1` (reconnu au const-fold, matché **AVANT** toute coercition `≤safe ratio`) ⇒ DISJOINTE de la ligne `ratio NU ÷ fx → ratio`. `divClass` dispatche sur le **kind INFÉRÉ** — `fx[P]` distinct du `ratio` nu —, donc `fx ÷ fx` route uniquement vers les cellules `(fx,fx)`. La dimension d'une réciproque est `ratio` ; le **flip** `[Q1/Q2]→[Q2/Q1]` est l'overlay qu'ajoute l'arête énumérée. Détenir `fx[Q2/Q1]` et vouloir `fx[Q1/Q2]` : `1 ÷ fx[Q2/Q1]`, ou re-dériver par `(FX-DERIVE)`.

**Conversion AU `÷`.** `price[B,Q1] ÷ fx[Q1/Q2] → price[B,Q2]` est dimension-correcte et équivaut à `× fx[Q2/Q1]` : elle gate sur le **NUMÉRATEUR** du fx (= la quote `Q1` de X, qui s'annule), miroir du `×` FX-CONV qui gate sur le dénominateur ; mismatch → `⊤quote`. Sans cette arête, `btcUsd ÷ fxUE` retomberait sur le `D÷ratio→D` gelé (fx traité en ratio nu) et **mé-taggerait la quote** (USD conservé au lieu d'EUR). `level`/`pv` ÷ fx idem.

On NE réintroduit PAS un cross-rate cross-base `price[B1/B2]` : la math du rang-1 l'autorise, mais ce serait non-additif (ça changerait le verdict gelé `price[A]/price[B]→ratio`) et non nécessaire (aucun kernel/idiome ne réclame un `price[B1/B2]` — BTC/ETH *est* une force relative sans-dimension, `ratio` suffit). La re-conversion est load-bearing sur l'axe quote ; le `ratio` suffit sur l'axe base. **Réciproque de PRIX — `1 ÷ price[B,Q]` (et `1 ÷ level[B,Q]`) = `[ErrDim]`, PAS `ratio`** (règle absente ⇒ `[ErrDim]`, §3.2.2 B ; le « `÷` droppe le tag » ci-dessus ne couvre QUE les cellules `price÷price`/`÷fx`/`fx÷fx` énumérées — il n'y a **aucune arête `lit÷price`**) : l'inversion de tag n'existe que sur l'axe-paire `fx` (`1÷fx`, l.115), jamais sur l'axe d'actif `(B,Q)`. Cela ferme le bypass `±` `1/price[BTC,USD]+1/price[ETH,USD]` (un `[ErrDim]` ne compose pas) sans kind `P⁻¹` taggé. Inverser un taux = `1÷fx` ; inverser une exposition de prix n'a pas de sens dimensionnel additif (SSOT lang §8.5c ; amendement **OQ-AC1** 2026-07-14).

### 3.4 `×` — élargit, avec la règle de rôle FX comme arête énumérée

Le `×` **élargit** le tag (n'erre jamais), **PAR-COMPOSANTE comme le `⊔` de §2.5** : une composante **IDENTIQUE est PRÉSERVÉE**, seules celles qui **DIFFÈRENT** montent à leur top (`price[A]×price[B]` ⇒ base élargie, `≠ [ErrDim]`). On ajoute une **famille d'arêtes de conversion FX** :

```
— ARÊTES de loi de groupe A2 (×/÷ TOTALE par somme/différence d'exposants) + élargissement PAR-COMPOSANTE :
price[B,Q]  × volume[B]    → pv[Q]                  (P·V ; base IDENTIQUE → s'apparie+s'efface, quote PORTÉE)
level[B,Q]  × volume[B]    → pv[Q]                  (forme VECTORIELLE ; couvre eldersForceIndex)
price[B,Q]  × ratio        → price[B,Q]             (D×sans-dim=D ; tag préservé ; ratio SANS annotation de paire)
price[B,Q]  × osc(0,1)     → price[B,Q]
price[B,Q]  × price[B,Q]   → P²[B,Q]                (MÊME (B,Q) : tag PRÉSERVÉ — close×close MONO reste propre)
level[B,Q]  × level[B,Q]   → P²[B,Q]                (couvre eom = Δmid×hl en mono — PAS de ⊤quote parasite)
price[B1,Q] × price[B2,Q]  → P²[⊤base, Q]           (base ≠, quote = : SEULE la base monte, quote partagée préservée)
price[B,Q1] × price[B,Q2]  → [ErrDim]               (quote ≠, base = : DEVISES concrètes ≠ — amendé [R120], bloc SANS-MATCH ; l'original élargissait ⊤quote)
price[B1,Q1]× price[B2,Q2] → [ErrDim]               (les DEUX ≠, quotes concrètes : cross-actif total sans ancre — amendé [R120] ; biffé au R123, la cellule originelle avait survécu à l'amendement)

— ARÊTES DE RÔLE FX (énumérées §4.6.4, finie-par-famille ; COMMUTATIVE) :
price[B,Q1] × fx[Q2/Q1]    → price[B,Q2]            (CONVERSION : dénominateur Q1 = quote ⇒ Q1 s'annule, Q2 la remplace)
price[B,Qa] × fx[Qn/Qd]    → [ErrDim]  si Qa≠Qd   (MISMATCH : paire fx inadaptée = erreur de série — amendé [R120] ; l'original élargissait ⊤quote)
level[B,Q1] × fx[Q2/Q1]    → level[B,Q2]   ·   level mismatch → [ErrDim] [R120]
pv[Q1]      × fx[Q2/Q1]    → pv[Q2]        ·   pv mismatch → [ErrDim] [R120]
fx[P]       × fx[P']       → num            (sans-dim × sans-dim = ratio×ratio→num gelé ; annotation droppée — `num` n'a aucun slot de paire ; le CHAÎNAGE triangulaire vit au ÷, §3.3)

— TRANSPORT de l'annotation de paire À TRAVERS LES TRANSFORMS [R126] : l'annotation fx est un
DÉCLENCHEUR de conversion — elle suit ses JUMEAUX énumérés : `pow(fx, k)`/`sqrt(fx)` suivent
fx×fx→num (DROPPÉE — un taux élevé à une puissance n'est plus un taux) ; `fx ± lit` suit
fx±fx→ratio (DROPPÉE — un taux décalé n'est plus un quotient de devises) ; la prime
`blackScholes(fx)` est une magnitude (DROPPÉE) ; les RÉDUCTEURS non-préservants [R127] —
`change` (différence Σλ:0), `sum`/`cum`/`cumSince` (Σλ≠1), `stdev`/`stderr` (dispersion),
`%` (reste, famille ±) — suivent leurs jumeaux fermés (fx−fx[n], fx+fx) : DROPPÉE. PORTENT
(degré-1 dim-neutre, idiomes taux légitimes) : scaling `× lit`/`÷ lit` (taux ajusté 1−fee),
négation, `abs`/`floor`/`ceil`/`round`, `min`/`max`/`clamp`, extremum fenêtré
`highest`/`lowest` (un VRAI taux), moyennes Σλ=1 (ema/sma/wma/avg — taux lissé), resample `@`,
sélection (`nz(fx, 1)` = taux-ou-parité, `if`, `valuewhen`). Sans ce drop, `price[B,EUR] × pow(fx[USD/EUR], 2)` se convertissait en `price[B,USD]`
à 0 diagnostic (valeur runtime USD²·EUR⁻¹·B⁻¹).

— SANS MATCH — RÉGIME DIFFÉRENCIÉ (amendement [R120], ruling owner — miroir du ÷ ratifié R99) :
bases ≠ à MÊME devise concrète des deux côtés → la base s'ÉLARGIT (⊤base), la quote PRÉSERVÉE —
la forme COVARIANCE : Δ[B1,Q] × Δ[B2,Q] → L²[⊤base,Q] (terme de covar/β/portefeuille ;
EWMA-covar = ema(Δ×Δ, n) ; la variance de portefeuille Σ(Δᵢ×Δⱼ) s'accumule même-quote) ; la
sûreté DEVISE reste ±-seule : P²[⊤base,USD] + P²[⊤base,EUR] = [ErrDim].
DEVISES concrètes ≠, quote ABSENTE d'un côté (price×volume cross-base — piège money-flow) ou
résultat sans ancre de quote (V²) → [ErrDim] véridique « ACTIFS/DEVISES distincts ». (L'« élargit
par-composante partout » originel laissait passer les pièges en silence ; le tout-strict du build
T2 interdisait la covariance manuelle — incohérent vs stat.covar §3.5 ratifié et vs ÷ R99.)
sur n-uplet d'actif à composante IDENTIQUE → préservée (inchangé)
sur opérande sans-dim (ratio/fx/num) → règle de rôle gelée du coin P⁰ (×→num) ; l'annotation de paire tombe
```

**L'unification de paire (la discipline contre la conversion silencieuse).** L'arête `(FX-CONV)` est **gatée** sur le fait que le multiplicande porte une annotation `fx` dont le **dénominateur égale string-pour-string la quote** de l'opérande `X ∈ {price, level, pv}`. Trois sous-cas (illustrés sur `price`, identiques sur `level`/`pv`) : `X[…,Qa] × ratio[Qn/Qd]` avec `Qa = Qd` → `X[…,Qn]` (conversion) ; `Qa ≠ Qd` → `X[…,⊤quote]` (élargit, mismatch) ; `X[…,Qa] × ratio` SANS annotation → `X[…,Qa]` (le `D×ratio→D` gelé, quote préservée). Ainsi un `ratio` non-annoté laisse la règle gelée byte-intouchée ; seule une annotation de paire `fx` déclenche la réécriture. Pas de conversion silencieuse.

`price[B,Q1] × fx[Q2/Q1] → price[B,Q2]` : `fx` étant un `ratio`, la dimension est `price` par `D×ratio→D` ; l'arête ajoute la réécriture de tag — `(Q1/B)·(Q2/Q1)=Q2/B`, comme `mètres × (pieds/mètre) = pieds`. C'est une **famille d'arêtes de conversion**, PAS « une instance gelée raffinée » : le `×` ne produit jamais une clé concrète différente des opérandes ; la réécriture `Q1→Q2`, gatée sur l'égalité string `Qd = Qa`, EST cet ajout (le cas mismatch élargit ⇒ « le `×` n'erre jamais » tenu).

**Commutativité.** `mulClass` est commutative, chaque arête FX vaut dans les DEUX ordres (`fx[Q2/Q1] × price[B,Q1] ≡ price[B,Q1] × fx[Q2/Q1] → price[B,Q2]`), l'énumération §4.6.4 traitant la paire non ordonnée. **Cohérence directionnelle** : le `÷` rend `fx[Q1/Q2]` (numérateur-quote en tête) ; pour reconvertir `price[B,Q2] → price[B,Q1]` on multiplie par `fx[Q1/Q2]`. Si l'on ne détient que `fx[Q2/Q1]`, on l'inverse par la réciproque `1 ÷ fx[Q2/Q1]`. Une mauvaise direction est un tag distinct (`fx[USD/EUR] ≠ fx[EUR/USD]`), jamais une coercition.

### 3.5 Comparaisons — gatées sur l'IDENTITÉ de tag, pas sur le join

Les comparaisons gatent sur **l'identité de tag** (le régime `±`), PAS sur le join (le régime `⊔`) : `price[BTC,USD] < price[BTC,EUR] → [ErrDim]` (quote ≠) même si leur `⊔` élargit vers un `price` valide ; `price[BTC,USD] < price[BTC,USD] → signal` (inchangé). Deux statuts :

- **`[CmpEq]` (`== !=`)** PORTE la clause-tag gelée (« opérandes scalaires de dims/**tags** ≠ ⇒ `[ErrDim]` », §3.2.3) ⇒ `price[BTC] == price[ETH]` (cross-base) est `[ErrDim]` ; on raffine `[id]` en `(B,Q)` : **règle inchangée**, et comme `±` le cross-quote même-base (`price[BTC,USD] == price[BTC,EUR]`) se durcit de `signal` vers `[ErrDim]`.
- **`[CmpOrd]` (`< > <= >= cross_*`)** n'a, au gel, **aucune clause-tag** (son seul prédicat est `κₐ⊔κ_b ∉ {quantity,⊤}`, et `price[BTC]⊔price[ETH]=price[⊤actif] ∉ {quantity,⊤}` rendrait `signal`) ⇒ il **reçoit une clause-tag symétrique** de celle de `[CmpEq]`, gatée sur l'identité par-composante, raffinant le cross-actif/cross-Q `<` de `signal` vers `[ErrDim]` (durcissement de soundness délibéré — aucun golden ne pin `price[BTC] < price[ETH]`). Asymétrie : la clause-tag de `[CmpEq]` **préexiste** (règle inchangée), celle de `[CmpOrd]` est **ajoutée**.

**Pour les deux** : la clause-tag gate sur l'axe d'ACTIF `(B,Q[,@v])` UNIQUEMENT ; l'annotation de paire `fx` (axe distinct sur `ratio`, §2.3) en est **EXCLUE** ⇒ `fx[USD/EUR] == fx[GBP/JPY] → signal` et `fx[USD/EUR] < fx[GBP/JPY] → signal` (comparés comme deux `ratio` nus, leur top commun). Régime : **le join élargit ; `±` ET les comparaisons gatent sur l'identité** (le gating d'unités vit sur l'axe d'actif, pas sur l'annotation de paire).

### 3.6 `if / nz / fill / groupBy` — `Q` ÉLARGIT (régime actif, jamais `[ErrRepr]`)

`Q` rejoint l'axe ACTIF (régime iii, élargit) et NON l'axe représentation (régimes i/ii, errent). Donc `if c then price[B,Q1] else price[B,Q2] → price[B,⊤quote]` (par `[If]`), un groupBy à devises mélangées → `pv[⊤quote]`, jamais `[ErrRepr]`. **L'axe d'annotation de paire `fx`** suit le MÊME régime : `if c then fx[P1] else fx[P2]`, `nz(fx[P1], fx[P2])`, `match … fx[P1] … fx[P2]` calculent `fx[P1]⊔fx[P2] = ratio` nu (§2.5, un kind VALIDE, non-`⊤`) ⇒ **jamais `[ErrRepr]`** (la clause « `[ErrRepr]` si tags ≠ » de `[If]`/`[Nz]`/`[Match]` ne gouverne que les tags de REPRÉSENTATION i/ii produisant le `⊤` global ; l'axe de paire produit `ratio`, pas `⊤`). Faire errer `Q` au `⊔` (1) casserait le repli de la covariance sur prix bruts (le `×` interne élargit ; s'il errait, le repli exploserait — §5.4) ; (2) interdirait l'indice composite multi-place ; (3) contredirait le théorème « safety is ±-only » de la pillar compute.

**Série à devise mixte — autorisée et silencieuse au lang.** Un `price[B,⊤quote]` a le **kind `price`** (PAS le kind `⊤`) — seule une COMPOSANTE de tag est à son top. Il est donc **autorisé comme le `price[⊤actif]` d'A9** (§8.5c : « générique, perd la sûreté cross-actif, autorisé » — silencieux, traçable par `[Plot]`), sans token neuf. La discipline du `⊤`-en-position-exigeante gate sur le **kind = ⊤**, jamais sur une composante-de-tag-à-son-top. L'**avertissement** « devise mixte — convertir via `× fx` ou séparer » est une **affaire de PRÉSENTATION** (le pilier display lit le tag `⊤quote` et conseille — display §6.5), jamais un verdict d'analyse lang. La sûreté reste `±`-seule (on ne peut pas `±` deux quotes concrètes ≠), et l'utilisateur a opté hors de la sûreté en atteignant le top.

### 3.7 La production de `fx` — un `÷` ou une série fx-taggée

Il n'existe **aucune** primitive `fxRate(a,b)`. Un `fx` se produit de deux façons :

1. **Par `÷` de deux prix même-base/quote-≠** — `fx = series("BTC-USD").close / series("BTC-EUR").close : fx[USD/EUR]` (arête `(FX-DERIVE)` §3.3).
2. **Par une série dont le producteur est `kind:Fx`** — un feed `EUR-USD` (`meta.base=EUR`, `meta.quote=USD`, donnée = USD-par-EUR) → `series("EUR-USD").close : fx[USD/EUR]`. Au seam net, un `AssetProducer` dont `meta.kind = Fx` (déclaré, jamais inféré d'une classification de `base` — ce serait le parse data-dépendant qu'A12 interdit, §4.2) fait que `toSource` estampille la série comme **`fx[quote/base]`** — la **quote au NUMÉRATEUR** : le tag `fx[X/Y]` est un ratio dimensionnel `X/Y` et la donnée d'un feed fx vaut quote-par-base, donc le tag dim-correct met la quote en haut (même orientation que la voie-1 ; un feed EURUSD reçoit le MÊME `fx[USD/EUR]`, tag==donnée).

La conversion canonique passe **toujours** par un `fx` explicitement taggé devise-paire — `btcEur × fx[USD/EUR] → price[BTC,USD]` —, jamais par une division ad-hoc de deux prix de bases différentes (qui rendrait `ratio` nu), ce qui interdit silencieusement la confusion base/quote.

## 4. Le modèle VENUE/SOURCE

### 4.1 Place = MÉTADONNÉE (`AssetProducer.meta`), non un tag dimensionnel par défaut

Le record producteur (net §7.3) porte l'identité d'instrument :

```
record AssetProducer {
  meta : record{
    base       : string                          // l'actif — clé de la composante [B]
    quote      : string                          // la devise de cotation — clé de (Q) ; UNITÉ porteuse du prix
    venue      : string         | na             // place/source (binance, XNAS) — DESCRIPTEUR, non-dimensionnel ; na ⇒ non-spécifié
    kind       : variant{ Index | Venue | Fx | Metric(id: string) }   // Index = notre composite agrégé ; Venue = carnet d'UNE place ; Fx = taux de change ; Metric = série HORS-PRIX (CPI/on-chain/macro/analytics), **RÉSERVÉ-INERTE v1** (précédent `pinVenue` §4.3 : constructeur déclaré, estampillage n'armant qu'à l'intégration de l'amendement `metric[id]` en lang §3.2.8 — compute §10 Q7 ; d'ici là aucune série hors-prix n'entre en ANALYSE, master cadre Produit (2)(d)) — le producteur estampillera `metric[id]` (annotation d'identité sur `num`) au lieu du tag (B,Q), `base`/`quote` lus comme `na`/ignorés pour ce kind (§4.4) ; l'extension exerce l'extensibilité additive actée en §9 Q3
    id         : string                          // clé de RÉSOLUTION opaque — host-assignée, DISTINCTE du tag (B,Q)
    pinVenue   : signal                          // arme le tag-place opt-in (§4.5) ; défaut OFF
    tickSize      : decimal                       // incrément de prix minimal — DÉNOMINÉ en quote
    priceDecimals : num                           // précision d'affichage — DÉNOMINÉE en quote
    calendar
    resolutions   : vec(Tf, R)
  }
  history   : (Range) -> NetSpec
  live      : () -> Sub
  aggregate : ((Acc, Tick) -> variant{ Forming(Acc) | Closed(Bar, Acc) }) | na
}
```

**Clé de RÉSOLUTION ≠ tag (B,Q).** `series(key)`/`toSource(key)` résolvent par une **clé string opaque host-assignée** (`meta.id`), **DISTINCTE** de la composante dimensionnelle `(base,quote)`. L'hôte garantit une clé de résolution unique par instrument (auteur-choisie, ou host-dérivée `base-quote-venue`) ; `meta.base`/`meta.quote` ne peuplent **que** le tag estampillé sur les colonnes. `id` n'est **jamais** dérivé `⇐ base` (qui collisionnerait BTC-USD et BTC-EUR) — l'orthogonalité FIX `SecurityID`(48) vs `Currency`(15). C'est un `record` borné host-form (« jamais des valeurs résidentes du treillis ») ⇒ 0 impact treillis ; `kind` réutilise la sorte `variant`, ses constructeurs s'étendant additivement (`Spot`/`Perp`/… par `[VariantDecl]`).

### 4.2 La couture `toSource` — estampillage du tag

`toSource(key)` promeut le flux en producteur de `Series` dont les colonnes prix/flux portent le tag dérivé de `meta` : `open/high/low/close : price[base, quote]`, `volume : volume[base]`. Un `level`/`pv`/`ratio` n'est **JAMAIS** estampillé par `toSource` — ils naissent en aval par l'algèbre (`price−price→level`, `price×volume→pv`, `÷→ratio`). Le **`fx`** est estampillé **uniquement** par un producteur `meta.kind = Fx` (§4.4) — `fx[quote/base]` (quote au numérateur) —, et le **`metric[id]`** uniquement par un producteur `meta.kind = Metric(id)` (§4.4 — **réservé-inerte v1** ; colonne de valeurs `num` annotée, aucun tag (B,Q)), jamais par défaut. Le tag est **const-foldé** depuis les littéraux statiques `meta.base`/`meta.quote` ; un `series(key)` à clé **dynamique** côté ANALYSE retombe **uniformément** sur `price[⊤base,⊤quote]` (§8.5c : « `id` dynamique → `price[⊤actif]` »). Un `fx` exige une clé STATIQUE (le producteur `kind:Fx` résolu au compile-time) : une clé dynamique défaute en `price[⊤base,⊤quote]`, jamais `fx` ni `ratio`. **Cas du `toSource` INLINE** (chaîne UFCS terminée par `toSource(key)` SANS producteur enregistré, ex. `…bars(tf("1m")).toSource("BTC-ext")`) : aucun `meta` d'où dériver `(B,Q)` ⇒ même défaut sûr `price[⊤base,⊤quote]` ; pour un `(B,Q)` connu, la chaîne doit finir sur un producteur enregistré (porteur du `meta`), jamais via un `toSource(key, base:, quote:)`. La couche net ne fait que **rendre la paire `(B,Q)` présente** pour qu'elle existe à être vérifiée ; la sûreté unités-correcte vit en lang §8.5/A9.

Le tag **ne voyage pas dans les octets** : un codec est « une projection du kind, pas un parseur » (net §4.1) ; il ne voit que `decimal`/`volume`, jamais l'identité. Parser `BTCUSDT` en base+quote dans un codec serait le **parse data-dépendant qu'A12 interdit** (aucun XPath, aucune entité externe ; le parse autorisé est borné, grammaire fixe → kind fixe). **L'identité est DÉCLARÉE en `meta`, jamais DÉCODÉE du fil** — les codecs restent 100 % tag-transparents. La **clé de cache** reste ancrée sur l'`id` + timeframe + plage + version-de-schéma (net §7.3, INCHANGÉ) : c'est `id` qui garantit l'unicité par-instrument, là où `(base, quote, venue)` pourrait collisionner. Le triplet `(base, quote, venue)` est l'identité dimensionnelle/affichage, pas la clé de cache.

### 4.3 `pinVenue` — réservé-inerte en v1

`pinVenue` est un champ **réservé-inerte en v1** (zéro effet d'estampillage), jusqu'à ce que le tag-place soit armé. Le net réserve le nom ; en v1 la place reste **purement en `meta`** (composable). L'estampillage de place (`price[B,Q,@venue]`) et la composante `⊤venue` (§2.1, §2.4) sont gouvernés par le tag-place opt-in (§4.5), pas par la couche net. Miroir des têtes réservées-mais-inertes du master.

### 4.4 `kind = Index | Venue | Fx | Metric`

- **`Index`** (défaut) — notre composite agrégé (niveau composite/part-de-classe FIGI). Place-agnostique, **composable** : ce qu'on obtient en demandant l'actif sans épingler de place. Sa `Series` peut être construite par l'hôte en composant N producteurs `Venue` du même `(B,Q)`.
- **`Venue`** — le carnet d'UNE place (niveau cotation FIGI). Identité fine, utile pour l'arbitrage.
- **`Fx`** — un taux de change (§3.7 voie 2) : `toSource` estampille `fx[quote/base]`.
- **`Metric(id: string)`** — une série **HORS-PRIX** (CPI/on-chain/macro/analytics — compute §10 Q7), **RÉSERVÉ-INERTE v1** (le précédent `pinVenue` §4.3 : déclaré sans armer — le master scelle « aucune source de données hors-prix n'entre dans le plan ANALYSE en v1 » (cadre Produit (2)(d)) ; s'arme à l'intégration de l'amendement en lang §3.2.8) : `toSource` estampillera **`metric[id]`** (l'annotation d'identité sur `num`) sur la colonne **`close`** (le flux hors-prix ingéré comme `close`, précédent cadre Produit (2)(d)), **jamais** le tag `(B,Q)` ; `base`/`quote` du record `meta` sont **lus comme `na`/ignorés** pour ce kind (un CPI n'a ni base ni quote — seule la charge `id` du constructeur porte l'identité, distincte de la clé de résolution `meta.id`) ; `volume` et `open`/`high`/`low` = colonnes `na` (la métrique est une série de valeurs sur `close`/sa clock, I2 append-only inchangé).

Mappe les deux chemins de données §8.6 : actifs natifs/serveur-agrégés ≈ `Index` ; app exchange directe ≈ `Venue` — **`Metric` est ORTHOGONAL à cet axe de sourcing** (une série hors-prix ride le chemin (a) ou (b), la distinction §8.6 reste à deux). Pur descripteur dans `meta`, jamais un tag (au sens du n-uplet d'actif ; `Metric` déclenchera l'annotation `metric[id]`, un axe distinct).

### 4.5 Le tag-place opt-in (arbitrage) — 3ᵉ composante du n-uplet, défaut OFF

Pour la discrimination stricte per-place (`price[BTC,USD,@coinbase] − price[BTC,USD,@binance]`), un producteur peut **opter** (via `pinVenue` armé) pour la promotion de la place en **3ᵉ composante du n-uplet d'actif** `(B,Q,@v)` (même machinerie, top par-composante `⊤venue`). Défaut OFF ⇒ composabilité préservée ; armé ⇒ `±`/comparaisons exigent aussi la place identique. Le tag est connu ssi le `venue` est un littéral statique (sinon `⊤venue`, comme tout tag dynamique). Présent par défaut, le tag-place rendrait `(coinbase.close + binance.close)/2` un `[ErrDim]`, cassant tout indice composite (la sur-fragmentation FIGI) ; absent par défaut, l'indice se compose librement, l'arbitragiste paie le coût de discrimination uniquement quand il le demande.

### 4.6 Le défaut « BTC seul » et `baseccy` épinglé

`series("BTC-USD")` (ou l'actif primaire implicite) se résout au **niveau composable** : `price[primary, baseccy]`, `kind = Index`, place `@composite`. Byte-identique à un script single-asset (`price[primary]`, §8.5a) : un script mono ne mentionne jamais une 2ᵉ devise ⇒ `(B,Q)` constant ⇒ verdicts inchangés.

**`baseccy` est une entrée de replay ÉPINGLÉE, jamais ambiante par-visiteur.** Le défaut de quote dérive de `meta.quote` du producteur primaire et fait partie du **contexte de replay épinglé + du hash du script** (au même titre que la zone du chart, la graine PRNG, la version IANA, la précision `decimal`). C'est une **entrée d'ANALYSE** (elle détermine si `btcUsd + foo` déclenche `[ErrDim]`) : un défaut par-visiteur ferait diverger le verdict `±` entre auteur, WASM et ré-exécuteur anti-triche. À défaut d'épinglage, la quote doit être désignée par la clé (`series("BTC-EUR")`), jamais un réglage de chart ambiant. Distinct du FORMAT d'affichage de devise, qui est présentation (display §6.5) — la dichotomie A10 zone-analyse/format-affichage.

## 5. Backward-compat et transparence des 84 kernels

### 5.1 Point de naissance unique du tag

Le tag naît en **un seul endroit** — `series(id)` (§8.5a). Tout le reste (`close ≡ series(primary).close`, chaque combinateur/kernel) **transporte** le tag sans jamais le produire. Ce site estampille `record{…close : price[B,Q], volume : volume[B], …}` ⇒ la garantie de transparence est **locale** (au point de naissance, pas à 84 sites).

### 5.2 Transparence aux 84 kernels

Tout kernel `k` du catalogue (§4.2 lang) a une signature **dimensionnelle-seule** (`(src:α, len:lit)→α`, `(high,low,close,period)→osc`, …) : `α` est un paramètre de dimension/kind, **jamais de tag**. `k` ne lit jamais `B`/`Q`, ne branche jamais dessus ; la sortie porte le tag obtenu par propagation componentwise des entrées (`ema(price[BTC,USD],20) : price[BTC,USD]`). Un kernel n'est pas un terme Flux : il reçoit un `Float64Array` déjà calculé, et le tag est une **annotation compile-time effacée avant l'abaissement WASM** — un kernel ne peut donc pas lire un tag, il n'y a pas de tag à l'exécution.

Le seul kernel à DEUX séries, `correlationCoefficient(x,y,n)`, fait un produit interne `Σ xᵢ·yᵢ` mais sa sortie est pinnée `osc(-1,1)` (sans-dim, FIXE, tag-less au catalogue), donc aucun tag d'actif ne peut fuir. Tous les autres multi-arguments combinent des **CHAMPS d'UNE série**, jamais deux actifs : `vwma = Σ(close·vol)/Σvol → price[B,Q]×volume[B]=pv[Q]`, puis `pv[Q]÷volume[B]=price[B,Q]` ; `eldersForceIndex = (close−close[1])·volume → level[B,Q]×volume[B]→pv[Q]` ; `eom`/`cmf`/`vwap`/`mfi`/`obv`/`dema`/`tema` (combinaisons affines d'EMA d'un même `input`) tous mono-actif/multi-champ. `stat.covar` n'est pas un kernel mais un reducer-fenêtre du langage, nourri de `returns` (osc, tag relâché — §5.4).

### 5.3 Rétro-compat mono byte-identique

Tout script mono-actif valide type-checke à un **verdict identique** sous `(B,Q)` (l'axe quote est invisible à quote constante) ET s'abaisse **byte-identique (I6/I7)** car le tag est effacé au lowering avant le store `Float64`. (Le verdict statique et la byte-identité runtime sont des claims séparés.)

1. **Verdict identique.** Un script mono à `id` statique ne mentionne jamais une 2ᵉ devise ⇒ toute série partage `(primary, baseccy)` ⇒ chaque `±`/`[Affine]`/comparaison voit des tags identiques ⇒ retombe sur les règles de dimension. Les trois verdicts gelés `±/÷` sont reproduits à la lettre. Le durcissement (cross-quote même-base `signal→[ErrDim]`) n'apparaît que sur le cas **`id` dynamique** (une composante-top vs un concret — non réflexif), bénin (aucun golden ne le pin ; byte-id intacte). Un seul flux à `id` dynamique suffit à lever ce `[ErrDim]`, sans deux quotes distinctes.
2. **Byte-identité runtime.** Le tag (1 composante hier, 2 maintenant) est effacé avant le REC `engine-core` colonnaire `Float64`. I6/I7 portent sur les colonnes `Float64`, que le tag ne touche pas — un tag compile-time effacé ne change ZÉRO octet d'exécution.
3. **`baseccy` épinglé** (§4.6) ⇒ `Q` est une constante de tout le script, invisible en mono.

### 5.4 Le bêta glissant cross-actif, préservé verbatim

`returns`/`roc`/`pctChange` sont pinnés `→osc(-∞,∞)` ; **un `osc` n'a aucun slot de tag d'actif** (le tag ne vit que sur les dimensions-prix, jamais sur un sans-dim) ⇒ base ET quote **tombent structurellement** dès qu'une valeur devient `osc` (un +3 % ALT-USD et un +3 % ALT-EUR sont le même `osc`). Donc :

```
beta = rollOls(returns(series("ALT-EUR").close), returns(series("BTC-USD").close), 60)
// returns → osc (B ET Q tombés) ; covar = osc×osc → num ; num÷num → ratio ; scan REC O(1)/barre, byte-id
```

Le bêta glissant est insensible à la base ET à la quote (compute §6/§3.5). Sur prix bruts, le `×` interne de `covar` **élargit** (`price[A]×price[B]=P²[⊤base,⊤quote]`, ≠ `[ErrDim]`) — c'est pourquoi « `Q` élargit au `⊔`/`×` » (§3.6) est obligatoire : le faire errer casserait ce repli.

## 6. Intégration cross-pilier

Le tag d'actif vit **dans lang** (A9 §3.2.8 + règle (iii) §3.2.2 + clause-tag des comparaisons + `[Affine]` + §8.5 + arêtes FX énumérées §4.6.4) — l'axe, l'algèbre `±/×/÷`, la production. Les autres piliers en héritent :

- **net** (`AssetProducer.meta`, §4) **fournit la valeur** : record enrichi (`base`/`quote`/`venue`/`kind`/`id`/`pinVenue`), estampillage `toSource` const-foldé, clé de cache ancrée sur `id`. Net ne touche ni les 5 verbes, ni les codecs (tag-transparents), ni `GrantNet`/auth (`scope` = joignabilité CSP ≠ `meta.venue` = identité, orthogonaux). **Net édite en dernier : il fournit la valeur, lang la type.** L'exemple de [`GUIDE-flux-net.md`](GUIDE-flux-net.md) §5 se résout ainsi : `base:"BTC", quote:"USDT", venue:"binance", kind:Venue` fait correspondre l'URL `BTCUSDT@binance` à l'identité dimensionnelle, jusque-là enfermée dans la string opaque.
- **compute** hérite **gratuitement** : `[ColLift]` transporte `(B,Q)` polymorphiquement (zéro clause) ; le réducteur d'agrégat est tag-transparent — il préserve le tag statique de la colonne mono-colonne (`⊤` n'apparaît que si la colonne est déjà élargie en amont), le réducteur BI-colonne `covar(c1,c2)` étant l'exception (`×`-élargissement `δ(c1)·δ(c2)`, compute §3.5) ; les jointures gatent « même `(B,Q)` » ; les arêtes FX rejoignent les règles de rôle du coin sans-dim. **Deux places' `price[BTC,USD]` portent le même tag** ⇒ `concat`/`union`/`asofJoin`/`mean` les composent en indice — un tag-place dimensionnel par défaut casserait la construction d'indice.
- **plan APP** : `money[Q] ≡ decimal pv[Q]` (0 sorte), `qty ≡ volume[B]`. Un blotter `Pos = record{ side: dir; entry: price[B,Q]; qty: volume[B]; gen }`, PnL `= (close[B,Q]−entry[B,Q]) × qty[B] → level[B,Q]×volume[B] → money[Q]`. **Le total du blotter** est un fold sur le slotmap `vec(Pos,N)` : multi-actif mono-devise → `money[Q]` concret (base topée, quote concrète — comme `pv` droppe la base, §3.2), vraiment multi-devise → `money[⊤quote]` (autorisé/silencieux au lang, averti au display). Le `[ErrDim]` phare est le `+` **PAIRWISE de deux totaux concrets** (`totalUsd + totalEur → [ErrDim]`) ; le gain de correction = garder des blotters per-devise (chacun monomorphe → `money[Q]`) et sommer pairwise, ou convertir via `× fx` avant d'agréger. La série cumulée (equity/PnL) reste `f64` (frontière A11 inchangée) ; le tag de quote vit côté blotter/règlement `decimal`. La leçon FIX `Currency`(15) ≠ `SettlCurrency`(120) : `(Q)` ride le kind prix dans l'ANALYSE, `money[Q]` est le montant réglé dans l'APP (coïncident dans le cas dominant, non confondues — un prix en `Q1`, un règlement en `Q2` via `× fx[Q2/Q1]`). Le spread bid/ask « worst-of » et le côté vivent au plan APP, jamais dans l'arête `×` du cœur (qui opère sur le taux/mid déterministe). Le slotmap, le journal et la time-travel du plan APP restent intacts — le tag n'est qu'estampillé sur les champs, jamais un nouveau substrat.
- **affichage** (à venir) **lit** le tag, ne le calcule jamais (pare-feu §8.6) : le label d'axe lit `Q` comme unité (`BTC · USD`, `61 234 $`), `fmt.price(c)` est paramétré quote (extension de la routine épinglée A12, table de symboles monétaires épinglée+versionnée), le co-tracé multi-quote `price[BTC,USD]`+`price[BTC,EUR]` élargit (`⊔`) et déclenche un **avertissement de devise-mixte DE PRÉSENTATION** (lecture du tag `⊤quote`, jamais un token d'analyse — au lang, `price[B,⊤quote]` reste autorisé/silencieux), un badge lit `meta.kind` (« BTC·USD (Indice) » vs « (Coinbase) »). La quote n'est PAS un espace de coordonnées neuf — c'est l'unité de l'espace prix existant.

| Pièce | Vit dans | Précédent SOTA |
|---|---|---|
| n-uplet `(B,Q)`, tops par-composante, `±/÷/×` + arête FX | **lang** A9 §3.2.8 + §3.2.2(iii) + §8.5(c) + §4.6.4 | FIX `Currency`(15) ; colonnes pair/ccy kdb+ |
| `fx = ratio[Q1/Q2]` (taggé, ordonné) ; `money = pv[Q]` | **lang** (kinds existants taggés) | taux FX = `πᵢ/πⱼ` |
| arêtes FX (`price×fx`, `pv×fx`, `fx÷fx` chaînage + réciproque) | **lang** — arêtes énumérées §4.6.4 | annulation d'unité (FX triangulaire) |
| `base/quote/venue/kind/id/pinVenue` | **net `AssetProducer.meta` §7.3** | FIX MIC(207) ; colonne-place kdb+ ; composite FIGI |
| tag-place opt-in (3ᵉ composante, défaut OFF) | **lang** (machinerie), peuplé depuis net | cotation FIGI ; segment-MIC ISO 10383 |
| règlement/fills = `decimal pv` taggé devise | **plan APP** (A11) | FIX `SettlCurrency`(120) |
| héritage `(B,Q)` par colonne (transparent) | **compute** (via `[ColLift]`) | — |
| label/format devise, co-tracé multi-quote, badge | **affichage** (portée réservée) | A3 « étiqueté par exposants » ; A12 `fmt.*` |

## 7. Position SOTA et exemples

Tout système de marché qui modélise **bien** l'identité d'instrument la **scinde en axes orthogonaux séparément typés** ; tout système qui les confond (float nu de Pine, symbole concaténé) mélange les unités en silence.

| Axe | FIX | kdb+ | Bloomberg | FIGI | cible Flux |
|---|---|---|---|---|---|
| base | `Symbol`(55)+`SecurityID`(48) | colonne `sym` | racine | FIGI part-de-classe | composante `[B]` |
| quote | `Currency`(15) | colonne ccy | suffixe | (absent) | composante `(Q)` **porteuse** |
| place | `SecurityExchange`(207)=MIC | colonne `venue` | yellow-key | FIGI niveau-bourse | `meta` + tag opt-in |

On adopte le discriminant `(valeur, source-enum)` de FIX (`SecurityID` sans sens hors `SecurityIDSource` → `meta.kind`) et la séparation `Currency`(15)-dimensionnel vs `SettlCurrency`(120)-de-règlement (quote-lang vs money-app) ; la clé-string-énumérée-par-axe de kdb+ (le `sym` interné = le tag fini-par-famille) + la place-en-colonne-orthogonale (composabilité) ; le yellow-key `kind` de Bloomberg ; la hiérarchie composite-au-dessus-de-la-place de FIGI (défaut composable, tag-place opt-in = niveau cotation) ; et l'analyse dimensionnelle FX comme preuve (`Q`=unité, `fx[Q2/Q1]`=facteur, `price × fx`=annulation, rang-1 `πᵢ/πⱼ`). On évite la prolifération de champs d'identité concurrents (exactement 3 axes en tags), le symbole positionnel empaqueté, la sur-fragmentation par défaut, et le piège bid/ask (tag FX **ordonné** ; le spread cantonné au plan APP).

Les instruments sont désignés par une **clé string allowlistée résolue par l'hôte** (`series("BTC-USD")`), comme le pilier display désigne `asset: "BTC-USD"` — jamais un argument `quote:` au call-site ni `@venue` (qui surchargerait le `@`/`clockTail` gelé). L'hôte infère `(B,Q)` de la clé + `meta`.

**Mélange de devises attrapé à la COMPILATION.** La même ligne refuse deux classes de bug :
```
spread = series("BTC-USD").close − series("BTC-EUR").close
//  price[BTC,USD] − price[BTC,EUR]  →  [ErrDim]   (devises ≠ : on ne soustrait pas des USD à des EUR)
fx = series("BTC-USD").close / series("BTC-EUR").close   //  fx[USD/EUR]  (même base, quote ≠ → taux dérivé)
ok = series("BTC-USD").close − series("BTC-USD").close[1] //  level[BTC,USD]  (variation 1-barre, tags préservés)
```

**Conversion FX type-safe** (annulation d'unité, `fx` dérivé d'un `÷`) :
```
fxUE   = series("BTC-USD").close / series("BTC-EUR").close   //  fx[USD/EUR]   (FX-DERIVE)
btcEur = series("BTC-EUR").close                              //  price[BTC,EUR]
btcUsd = btcEur × fxUE                                        //  price[BTC,EUR] × fx[USD/EUR] → price[BTC,USD]  ✓ (FX-CONV)
spread = btcUsd − series("BTC-USD").close                     //  level[BTC,USD]  ✓ (mêmes (B,Q) après conversion)
```

**Indice composite cross-place** (place = meta, se compose) :
```
cb  = series("BTC-USD@coinbase").close    // price[BTC,USD]  (venue:"coinbase", kind:Venue ; place EN META, hors tag)
bn  = series("BTC-USD@binance").close     // price[BTC,USD]  (venue:"binance",  kind:Venue)
idx = (cb + bn) / 2                        // price[BTC,USD]  ✓ ([Affine] : mêmes (B,Q) ⇒ Σλ=1 → price ; la /2 normalise)
//  Avec le tag-place OPT-IN armé : cb + bn → [ErrDim] (discrimination d'arbitrage à la demande).
//  ("@coinbase" = un fragment de clé de résolution allowlistée, PAS l'opérateur @ du langage.)
```

**Portefeuille multi-quotes** (la quote porte le P&L ; somme non-convertie refusée) :
```
pnlUsd = series("BTC-USD").close × qtyBtc    // price[BTC,USD] × volume[BTC] → pv[USD]
pnlEur = series("ETH-EUR").close × qtyEth    // price[ETH,EUR] × volume[ETH] → pv[EUR]
total  = pnlUsd + pnlEur                      //  [ErrDim]   (pv[USD] + pv[EUR] : on ne somme pas des PnL non convertis)
total  = pnlUsd + pnlEur × (series("BTC-USD").close / series("BTC-EUR").close)   //  pv[USD] + pv[EUR]×fx[USD/EUR] = pv[USD]  ✓
//  pv[USD] de BTC + pv[USD] d'ETH (même quote) SE SOMME (pv base-agnostique) — correct, pas le bug d'actifs.
//  fills/commissions réglés = decimal pv[Q] (plan APP, A11) — distinct du Q dimensionnel.
```

## 8. Invariants préservés

Le tag d'actif est une **annotation de type effacée avant le store `Float64`** : 0 octet d'exécution, donc byte-identité (I6/I7), totalité et pare-feu **intacts**. 0 nouveau symbole de grammaire (tag via `series(id)` + projection ; désignation par clé allowlistée ; `fx`/`money` = kinds existants taggés). 0 nouvelle sorte (composantes à clé string sur kinds existants). 0 nouvelle hauteur de treillis (n-uplet de composantes plates sous l'axe d'actif ; l'axe d'annotation de paire `fx`, sur `ratio` seul, est fini-par-famille comme `[id]`, donc aucune hauteur infinie) ; le plafond « trois tags » par-kind est préservé. Les trois verdicts gelés `±/÷` sont byte-reproduits sur entrées mono ; le `÷` raffine le coin même-B/quote-≠ (`fx ≤ ratio`) et rejette tout-concret-≠ (R99) avec les arêtes réciproque/flip/chaînage §3.3 (OQ-AC1/R123) ; le `×` suit le régime DIFFÉRENCIÉ [R120] (covariance same-quote légale, pièges [ErrDim]) ; les arêtes FX forment un set clos, énuméré §4.6.4. Les 84 kernels sont tag-transparents.

## 9. Questions ouvertes

1. **Granularité de place** (ISO 10383 opérateur ⊃ segment) : `meta.venue` coarse (opérateur) ou fine (segment) ? — recommandation : laisser `meta.venue` libre, l'opt-in épingle ce qui est déclaré.
2. **Crypto-quotes hors ISO 4217** (USDT/USDC) : `(Q)` est une clé string à top par-composante (jamais une enum fermée qui rejetterait le non-fiat) — `Q=USDT` est une clé opaque légale qui ne s'unifie pas avec `Q=USD` (acquis par la construction string-keyée).
3. **`kind` extensible** (`Spot`/`Perp`/`Synthetic`) : les constructeurs du `variant` s'étendent additivement sans re-revue.
4. **Ordre de landing cross-pilier** : lang (l'axe + l'algèbre) d'abord, puis net (`meta` peuple les valeurs) ; net seul émettrait un tag que rien ne vérifie. Compute/app/display héritent ensuite.
5. **Port serveur de l'identité** : un ré-exécuteur anti-triche serveur doit partager la même résolution `key → (B,Q)` que le client (le `(B,Q)` fait partie du domaine de verdict I7) — même bucket que le port serveur du grader, à confirmer post-v1.

---

> **Implémentation — partage de code (à lire AVANT d'implémenter ce plan)** : [`DESIGN-flux-factorisation.md`](DESIGN-flux-factorisation.md) — carte des patterns transverses & de leurs propriétaires (slotmap → app-plane §5b · codec → net §3/§4.4 · as-of / arène / tag-algèbre / FDK §4.6.3 → lang). **Référencer un propriétaire, jamais dupliquer** (le partage relève de la correction I7, pas du DRY).
