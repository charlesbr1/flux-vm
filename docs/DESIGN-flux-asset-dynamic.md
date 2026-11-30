# DESIGN — Flux : tag d'actif dynamique & ergonomie devise (ADDITIF au gel P0)

> Trois extensions additives autour du tag d'actif (§8.5) : (1) **`withAsset`** — récupérer la sûreté de type sur une **clé dynamique** par élimination existentielle (occurrence typing) ; (2) **devise en paramètre pinné** — choisir sa devise sans casser le déterminisme ; (3) **ergonomie du peg USDT/USD** — supprimer la friction sans unifier (correction préservée).
>
> **Refs** : `§8.5` = cross-series/tag d'actif ; `§3.2.3` = système déductif `Γ ⊢ e : κ` ; `AC§x` = `DESIGN-flux-asset-currency.md` ; `§4.1.2` = grammaire `input` (typage `[Input]`/§3.2.3). **Statut : ADDITIF — `withAsset` ajoute une règle §3.2.3 **ET une production §4.1** (mot réservé **gelé dès v1** — anti-shadowing §4.1.1, patron `test` ; production livrée post-v1 — + forme `withAsset(k){…} else …`, **façon `[Match]`/`matchExpr`**) — touche grammaire **assumée** (cf. HANDOFF), PAS « 0 grammaire » ; ne rouvre NI le treillis §3.2.1/§3.2.2 NI les sortes. Devise-param & peg = 0 grammaire (§2/§3).**

---

## 1. `withAsset` — élimination existentielle du tag inconnu
**Problème.** `series(kDyn)` à clé runtime retombe sur `price[⊤base,⊤quote]` (§8.5c) — sûreté unités perdue. **Sortie** : un raffinement vérifié au runtime, forme = **typage existentiel** (unpack d'un Σ-type ; occurrence typing de Typed Racket, narrowing de TypeScript).

**Règle** (additive à §3.2.3 ; `α,β` sont des **skolems sur l'axe d'actif existant** AC§2.1, pas des types neufs) — **+ une production de surface §4.1** : `withAsset` = **mot réservé gelé dès v1** (anti-shadowing §4.1.1, patron `test` : mot-clé réservé maintenant, production livrée au ship post-v1) + production `withAsset "(" k ")" "{" "(" x ")" "->" body "}" "else" arm`, additive **façon `matchExpr`/[Match]** (le `else` n'existant que dans `ifExpr`, la forme exige sa propre production) :
```
[WithAsset]
  Γ ⊢ k : AssetKey     k de provenance ANALYSE (littéral | input | data:source ; jamais présentation)
  α, β  frais           Γ, x : record{open,high,low,close: price[α,β], volume: volume[α]} ⊢ body : κ     α,β ∉ FV(κ) ∪ FV(Γ)
  Γ ⊢ naArm : κ
  ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  Γ ⊢ withAsset(k) { (x) -> body } else naArm : κ
```
Trois clauses load-bearing :
- **`x` lie le RECORD d'actif** `record{open,high,low,close:price[α,β], volume:volume[α]}` (la forme de la ligne `series()` §8.5a), pas un `price` nu ⇒ `x.close - x.open : level[α,β]` sûr, `x.high`/`x.low` valides. Les indicateurs HLC-multi-source (`atr`/`stoch`/`mfi`) s'appliquent via leur **surcharge HLC explicite** `atr(high, low, close, n)` (pas de HLC ambiant pour un actif dynamique) — dont `atr(n)` est le **sucre primary-implicite** ; les arités exactes des ~84 feuilles = décision #2 (figé §, « exige le code »).
- **Condition d'anti-échappement `α,β ∉ FV(κ) ∪ FV(Γ)`** : le kind de sortie `κ` ne peut **pas** mentionner `α,β`. Un tag qui s'échapperait serait élargi à `⊤` (comme §8.5c élargit toute clé dynamique) et casserait la sûreté (`leaked − BTC.close` typerait). Une valeur `α`/`β`-taggée qui tente de quitter le bloc est une **erreur de compile** (`[ErrEscape]`) — le bloc doit retourner un `κ` tag-indépendant ou tag-effacé. **`FV(κ)` récurse dans TOUT constructeur structurel** (règle générale `FV(compound) = ∪ FV(composants)` — **pas une liste fermée** : tout former portant un kind-composant propage ses FV, close par principe le canal d'échappement, jamais par énumération faillible) : `FV(vec<κ'>[n]) = FV(κ')`, **`FV(Mat<κ'>[R,C]) = FV(κ')`** (`Mat` = sorte structurelle **NON-alias** portant le tag sur son élément `κ'`, compute §2.3 — sans cette clause un `Mat<price[α,β]>` construit dans le corps par `[MatLit]` `[[a.close,…],…]` / `outer` / `covMat` échapperait le skolem, l'éliminateur `Mat` n'étant pas le `[Index]` gelé du `vec`), `FV(record{f:κ'…}) = ∪ FV(κ')`, `FV(variant{…}) = ∪`, et `FV` d'un scalaire = ses **composantes de tag** (`price[α,β]`/`level[α,β]`/`P²[α,β]`→{α,β}, `pv[β]`/`fx[…/β]`→{β}) ⇒ un retour `record{p: price[α,β]}`, `vec<price[α,β]>` **ou `Mat<price[α,β]>`** est **rejeté**, pas seulement un `price[α,β]` nu. (`Series(T)`/`Col<T>` = `vec` en surface ⇒ couverts par la clause `vec` ; un `Table` in-Model = record-de-colonnes ⇒ clause `record` ; un `Table` host-tenu est une poignée opaque C31 sans tag lisible.)
- **Provenance de `k`** : `k` doit venir d'une source **pinnée/analyse** (littéral, `input`, `data:source` comme `universe()`), **jamais de la présentation** — sinon `withAsset(hoveredAsset()){…}` ferait brancher l'ANALYSE sur la souris (pare-feu + non-déterminisme). Rejeté à la prémisse.

**Portée** : `α,β` sont opaques. Deux valeurs du **même** `x` partagent le tag ⇒ sûreté intra-actif-dynamique. Un `price[α,β]` vs un `price[BTC,USD]` **statique** reste incomparable sans **égalité de tag vérifiée au runtime** (occurrence typing) : un test `tagOf(a) == tagOf(b)` (skolem↔skolem — deux clés dynamiques du même actif) ou `tagOf(a) == "BTC-USD"` (skolem↔statique, littéral) **unifie les tags dans la branche vraie**. Sans le narrowing skolem↔skolem, deux `withAsset(k)` du même `k` runtime donneraient des skolems distincts ⇒ erreur de type sur des actifs identiques. **`AssetTag ≜ string`** (clé canonique d'actif, alias **C33** 0-sorte, comme `AssetKey` ⇒ **aucune 2ᵉ entrée C31**, « UNE sorte neuve » reste exact) ; `tagOf : asset -> AssetTag` = primitive hôte (le paramètre `asset` = la **ligne-type** §8.5a ; résolution pinnée) ⇒ `tagOf(a)==tagOf(b)` (ou `== "BTC-USD"`) est une **égalité de string pinnée**.

**Totalité** : l'unpack est un `match` total (bras `else`/`na`), pas une recherche de preuve. **Déterminisme** : résolution `k → (B,Q)` host-pinnée (AC§4.6). **Forme-effet** : quand `body`/`naArm` sont des **instructions** (`plot`/`mark`/`color`…), `κ = unit` ⇒ `α,β ∉ FV(unit)` est **trivial** (une instruction ne retourne aucune valeur taggée) — c'est la forme des exemples §6.

## 2. Devise en paramètre pinné, jamais ambiant
**Problème.** Pas de devise ambiante par-visiteur dans l'ANALYSE (casserait replay/anti-triche : le même script calculerait des signaux différents par visiteur). **Sortie** : l'exposer en entrée explicite pinnée.
```
quote = input("USD", currency:"BTC")       // sélecteur de devise : défaut "USD", meta-head `currency` allowlisté — GRAMMAIRE figée (inputDefault=strLit, metaArg=IDENT:strLit)
px    = series(assetKey("BTC", quote)).close   // price[BTC, quote] — quote ∈ enum fini-par-famille
```
- **Enum host-fermé, PAS une clé string libre** : le **meta-head `currency:"BTC"`** (site-**allowlisté**, **sémantique — PAS une production de grammaire neuve** ; `inputArg = IDENT ":" strLit` figé §4.1) déclare un sélecteur de devise ; l'hôte énumère `quotesFor(base) : [QuoteKey]` (`QuoteKey ≜ string`, alias **C33** comme `AssetKey`/`AssetTag` ; le **set FINI** des devises allowlistées) comme options, défaut = le strLit (`"USD"`) — **qui DOIT être un membre de `quotesFor(base)`, vérifié au compile** (sinon `[ErrInput]` « devise par défaut hors allowlist »). Le membre est **énumérable au point de vérif** (finitude du treillis §3.2.1) — ce **n'est PAS** une extension de §8.5c (une clé string libre resterait dynamique → `⊤`), ni une concaténation `+` de string. **Le domaine runtime de `quote` = `quotesFor(base)` EXACTEMENT** (défaut inclus par la vérif ci-dessus ; sélections user ⊆ options du widget) ⇒ toute valeur runtime est un **monomorphe déjà type-vérifié** (aucune quote n'échappe au set N-way ⇒ pas de mélange de devises silencieux — le bug `price[BTC,EUR] − price[BTC,USD]` que §2 tue) ET **pinnée-déterministe** (aucun défaut coercé dans un ordre `quotesFor` non-spécifié ⇒ replay stable, même discipline que `baseccy` AC§4.6). **Cas dégénéré `quotesFor(base) = ∅`** (base sans devise allowlistée) ⇒ aucun défaut membre possible ⇒ même `[ErrInput]` (jamais un corps vérifié 0 fois, vacûment accepté).
- **Monomorphisation N-way au COMPILE** : le compilateur type-vérifie le corps sous **CHAQUE** membre de `quotesFor(base)` (enum fini) ; si **un** membre produit `[ErrDim]`, c'est une **erreur de compile montrée à l'auteur** (jamais au run — cohérent avec la passe unique déterministe §3.2.9). **Plusieurs sélecteurs de devise** (`k` `input(…, currency:baseᵢ)` distincts) sont des paramètres monomorphes **INDÉPENDANTS** : la vérification énumère le **produit cartésien** `∏ᵢ quotesFor(baseᵢ)` (chaque combinaison = un monomorphe ; **une** combinaison `[ErrDim]` ⇒ erreur de compile) — sinon une lecture « diagonale » (tous les inputs liés au même membre itéré) laisserait la paire hors-diagonale non vérifiée, ré-ouvrant le mélange silencieux `price[BTC,USD] − price[BTC,EUR]` sur deux sélections runtime licites (`qUsd=input("USD",currency:"BTC")`, `qEur=input("EUR",currency:"BTC")`), **le bug même que §2 tue** (refusé au compile, cf. les goldens de mélange de devises figés). Le produit est **fini/const-foldable** (`k` inputs statiques, chaque `quotesFor` fini ⇒ borne de compile, jamais runtime) ; le run sélectionne le **tuple** de membres pinnés. Le tag étant **effacé avant l'abaissement WASM** (AC§5.2), tous les monomorphes partagent **UN** WASM byte-identique ⇒ l'artefact est fonction du seul hash de script ; le run **sélectionne** le membre (pinné au contexte de replay). Aucun re-typage run-dépendant. `assetKey(base, quote) : AssetKey` résout la clé host-side (**pas d'argument `quote:` au call-site**, AC§7). Primitives hôte : `quotesFor`, `assetKey`.
- Le formatage d'affichage en devise préférée reste **présentation** (display §6.5), libre et non-pinné — dichotomie AC§4.6 (zone-analyse pinnée / format-affichage libre).

## 3. Ergonomie du peg USDT/USD — pas une coercition
**Problème.** `price[BTC,USDT] + price[BTC,USD] → [ErrDim]` (friction). Une coercition `≤lossy` USDT→USD serait **unsound** — soit elle relabelle (ignore un depeg = faux), soit elle multiplie (une coercition ne change jamais la valeur en silence ⇒ violerait le principe « conversion **explicite** entre tags ≠ » de §3.2.2). **On garde `[ErrDim]`.**

**Sortie ergonomique** :
1. l'hôte fournit toujours la série `fx[USDT/USD]` (≈ 1.000, un `data:source` de taux) ;
2. l'IDE (P2) offre un **quick-fix** sur le `[ErrDim]` insérant un **`÷ fx[USDT/USD]`** explicite (`price[B,USDT] ÷ fx[USDT/USD] → price[B,USD]`, AC§3.3 ; un `× fx[USDT/USD]` serait le **mauvais sens** ⇒ `⊤quote`, `[ErrDim]` non résolu).

⇒ friction ~ 0, un depeg reste visible (correction intacte), la conversion reste dans le code (auditable). Outillage (IDE + feed), zéro changement de langage.

## 4. Invariants préservés
- `[WithAsset]` : additive à §3.2.3 **+ 1 production §4.1** (`withAsset`, mot réservé, façon `matchExpr` — **assumée**), skolems sur l'axe existant ⇒ treillis intact ; totalité (match total) ; déterminisme (résolution pinnée) ; pare-feu (provenance analyse) ; soundness (anti-échappement).
- Devise-param & USDT : 0 sorte, 0 grammaire ; la sûreté unités et la discipline conversion-explicite renforcées, jamais affaiblies.

## 5. Phase — post-v1
Après §8.5. `withAsset` touche l'inférence (règle neuve + narrowing). `input(…, currency:…)` (meta-head allowlisté) + la règle de const-fold pinné sont petits. Le peg USDT est transverse : lang (`fx`) + IDE P2 (quick-fix) + data (feed du peg).

## 6. Exemples
```
// 1. Indicateur paramétré sur un actif choisi au runtime — sûr DANS le bloc
withAsset(userPick) { (a) ->
  atr14 = atr(a.high, a.low, a.close, 14)      // level[α,β]
  plot a.close + 2 * atr14                       // price[α,β] + level[α,β] → price[α,β]
} else plot na

// 2. Devise en paramètre — enum host-fermé, monomorphisé par-run
quote = input("USD", currency:"BTC")             // meta-head allowlisté, défaut "USD" (grammaire figée)
plot series(assetKey("BTC", quote)).close        // price[BTC, quote]

// 3. Peg : l'erreur reste, le quick-fix insère la conversion explicite
spread = series("BTC-USDT").close - series("BTC-USD").close   // [ErrDim] → quick-fix : ÷ fx[USDT/USD]
```

---

> **Implémentation — partage de code (à lire AVANT d'implémenter ce plan)** : [`DESIGN-flux-factorisation.md`](DESIGN-flux-factorisation.md) — carte des patterns transverses & de leurs propriétaires (slotmap → app-plane §5b · codec → net §3/§4.4 · as-of / arène / tag-algèbre / FDK §4.6.3 → lang). **Référencer un propriétaire, jamais dupliquer** (le partage relève de la correction I7, pas du DRY).
