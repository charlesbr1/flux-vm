# REVIEW — programme de clôture des gaps (journal de revue, passe 1)

> Revue à **4 relecteurs indépendants** (invariants · cohérence spec figée · implémentabilité · critique adversariale des décisions) sur les 5 docs de `flux-gap-closure`. **43 findings bruts → 38 issues distinctes** (dédupliquées). Ce journal est le **registre complet** ; les tâches actionnables sont dans la task-list (mapping en §6).
>
> **Verdict global** : aucun gel figé n'est réellement contredit, les claims I1-I7 / 6-hooks / TEA-OnTx sont **vérifiés corrects**. Mais **5 bloquants** (des exemples-phares qui ne typent pas + des points de divergence I6/I7 cachés derrière des « pinné » sous-spécifiés) et **4 thèmes systémiques** doivent tomber avant tout atterrissage en `flux-lang`.

---

## 1. Les 4 thèmes SYSTÉMIQUES (les vraies causes racines)

**S1 — « Pinné » revendiqué mais SOUS-SPÉCIFIÉ (≥5 points de divergence I6/I7).** Chaque « version-épinglée » confiante cache une fonction non spécifiée, chacune un point où interp≠WASM ou host≠host :
1. graine de la tick-rule d'`aggressor-v1` (premier trade / bord de barre / après gap) — OF-2
2. prix du bucket coalescé + quels niveaux fusionner — OF-5
3. ordre cross-canal trade vs book-delta à `ts` égal — OF-4
4. réconciliation journal `seqNo` vs append-only — OF-3
5. tie-break de classement du screener (volumes égaux) — SC-4
→ **Correctif** : tout ce qui alimente I6/I7 doit être une **fonction totale, indépendante de l'ordre de livraison, épinglée dans le lot det-math**.

**S2 — Déterminisme live-feed ≠ ré-exécutabilité anti-triche.** Le journal order-flow, le churn du screener et les self-fills dépendent d'artefacts **dépendants de la charge/wall-clock** qu'un vérificateur ne peut ni reconstruire ni croire (auto-pinné = falsifiable). Or screener/devise **appuient** leur garantie anti-triche là-dessus. → **Correctif** : carve-out explicite « auteur-replay seulement, PAS anti-triche re-exécutable » pour les features live-feed — OF-8, EX-2, SC-2(replay).

**S3 — Indicateur stateful sur un keyset qui churn/re-classe = silencieusement FAUX.** État keyé par slot ≠ par identité + pas d'historique pré-entrée + « differential gratuit » faux. → **Correctif** : keyer l'état par `AssetKey`, ré-entrants à froid, downgrader le claim differential, pinner l'historique pré-entrée ou carve-out anti-triche — SC-1, SC-2, SC-3.

**S4 — Typage existentiel `withAsset` INCOMPLET.** Type de liaison faux (price au lieu du record d'actif) + condition d'anti-échappement `α,β ∉ FV(κ)` manquante + provenance de `k` non contrainte (trou pare-feu) + footgun même-clé (pas de narrowing skolem↔skolem). → **Correctif** : les 4 en un — AD-1, AD-2, AD-3, AD-6.

---

## 2. Order flow — 15 issues (3 bloquants · 6 majeurs · 6 mineurs)

| ID | Sév | Loc | Issue | Correctif |
|---|---|---|---|---|
| OF-1 | **BLOC** | §4.2/§4.3/§13 ex1 | `fp.askVol - fp.bidVol` projette un champ sur un `vec` = `[ErrField]` ; §4.3 se contredit (vec ET record) ; pas de réduction scalaire définie | réduction explicite `fp.sum(r->r.askVol-r.bidVol)` + `fp[i].askVol` pour le par-niveau |
| OF-2 | **BLOC** | §5.2/§12 D2 | graine tick-rule non pinnée ; D5 livre trades-seuls (pas de quote-rule) ⇒ tick-rule seule à graine indéfinie ; pas de slot « inconnu » ⇒ I7 cassé | pinner graine + politique d'état cross-barre dans le lot det-math ; slot `unknown` |
| OF-3 | **BLOC** | §3.2 | « ordre par seqNo » ET « jamais réviser une barre close » incompatibles sous backfill tardif ⇒ repaint (I2) ou mauvais voisin tick (I6) | « immutabilité gagne » + watermark borné + drop-diagnostic pinné pour les tardifs > K |
| OF-4 | maj | §3.1/§3.2/§5.2 | ordre cross-canal (trade vs book-delta à `ts` égal) non défini ⇒ book/spread + bord de barre `imbalanceBar` divergent (I7) | UN journal canonique, tie-break cross-flux pinné (S1) |
| OF-5 | maj | §4.1/§12 D4 | prix du bucket coalescé indéfini + règle de coalesce non pinnée (I7) + value-area/par-niveau faux **silencieusement** (viole « no silent caps ») ; `poc` lit ce prix | pinner la règle + formule de prix fusionné ; exposer le diagnostic au script ; delta = réduction totale (le Σ survit à la fusion) |
| OF-6 | maj | §2.2/§4.2/§13 | `footprint(x)@clock` / `book(x)@clock` : sémantique indéfinie, entre en conflit avec `[At]` (reclock du RÉSULTAT) ; l'arg `src` non réconcilié avec §5 (le kernel consomme le journal, pas `close`) | définir « compute-on-clock » comme un chemin `@` distinct ; définir le rôle de `src` |
| OF-7 | maj | §2.2 | `imbalanceBar(θ: lit)` — θ comparé à une somme `volume[B]` signée ⇒ doit être `volume[B]` ; contredit la ligne 47 + le précédent renko `box:level` | `imbalanceBar(θ: volume[B])` |
| OF-8 | maj | §7/§9 | déterminisme order-flow = auteur-replay seulement, PAS anti-triche re-exécutable (journal dépendant de la charge) | carve-out anti-triche explicite (S2) |
| OF-9 | maj | §2.2/§12 D1 | giant-bar : `dollarBar` (le « recommandé ») est le PIRE — une liquidation → barre mono-niveau → POC/VA/delta dégénèrent ; le doc balaie en « négligeable » | reconnaître `≥` pas `=` + queue lourde à droite ; split-tail pinné optionnel ; diagnostic d'overshoot |
| OF-10 | maj | §4.2/§13 ex4 | `vec.maxBy` **n'existe pas** dans §4.6.3 (0 hit) ; la golden `poc = fp.maxBy(...)` ne compile pas | `fp.topK(1, keyFn)[0].price` (argmax déjà exprimable) |
| OF-11 | min | §2.2/§9 | `imbalanceBar` θ-fixe : clôture **non bornée** (marché équilibré → barre ne clôt jamais) ; « pas de dépendance non bornée » faux | reformuler (mémoire bornée, clôture non bornée) + garde `max-trades`/`max-elapsed` journalisée |
| OF-12 | min | §2.2/§7 | horloge `trade` : le backpressure dégrade la résolution ⇒ détruit la feature per-trade ; live≠replay | interdire `trade` en ANALYSE (CANVAS-only) ou énoncer « aucune garantie de frame » |
| OF-13 | min | §2.2 | seuils littéraux non taggés (`dollarBar(1e6)` — `pv[USD]` ou `pv[USDT]` ?) ⇒ sûreté unités vacante | le littéral hérite `[Q]` du contexte `@`-actif |
| OF-14 | min | §4.2/§12 D4 | cap 200/512 non encodé dans les signatures | encoder le max ou la règle de rejet const-fold |
| OF-15 | min | §1 vs §11 | §1 « v1-done » liste footprint/CVD/delta mais §11 les met TIER-COMPLET (post-v1) ; le tier OHLCV-approx n'a pas de côté par-trade | §1 : footprint/CVD/imbalance = TIER-COMPLET seul ; interdire dans le tier approx |

---

## 3. Screener — 7 issues (1 bloquant · 4 majeurs · 2 mineurs)

| ID | Sév | Loc | Issue | Correctif |
|---|---|---|---|---|
| SC-1 | **BLOC** | §3/§4 | re-classement : état keyé par SLOT ≠ par identité ⇒ `scan`/`ema` **corrompu silencieusement** chaque barre qui permute ; `vec.map` positionnel vs collection keyée non réconciliés | pinner l'état keyé par `AssetKey` ; réconcilier le sucre positionnel ; ré-entrants à froid (S3) |
| SC-2 | maj | §2/§4/§5 | warm-up sur churn : l'entrant n'a pas d'historique pré-entrée ⇒ pinner la membership ne suffit pas (il faut l'historique de TOUT le marché) ; tue le « differential » (N_max×W_max) ; ordre des `na` dans `topK` indéfini | politique de warm-up + flag « warming » exclu de `topK` + downgrade differential + carve anti-triche (S2/S3) |
| SC-3 | maj | §3/§8 | `.map(k->scalar).topK(10)` jette l'`AssetKey` ⇒ impossible de NOMMER le top-N (le but du screener) | forme keyée `topK(10, keyFn)` sur le `vec<AssetKey>` |
| SC-4 | maj | §5 | tie-break de classement non pinné (volumes égaux fréquents au bord N) ⇒ interp/WASM admettent des sets différents (I6/I7) | pinner un tie-break total par octets `AssetKey` (topByVolume + topK) (S1) |
| SC-5 | maj | §2/§3 | `topByVolume`, `UniverseSpec`, dérivation de `N_max` depuis le filtre — non définis | spécifier la DSL de filtre d'univers + d'où vient `N_max` |
| SC-6 | min | §2 vs HANDOFF §2 | `N_max` « const-foldée » (screener) vs « capacité dynamique » (HANDOFF) — contradiction ; si runtime ⇒ borne statique perdue | rendre cohérent : `N_max` const-foldable (input gelé au hash OK, jamais live) |
| SC-7 | min | §2 | `AssetKey`=opaque vs clé STRING figée de `series()` ; `kinds.ts:85` = pointeur fabriqué | soit `AssetKey` EST la clé string (vrai 0-sorte), soit nouveau feuillet C31 (additif, le dire) ; retirer `kinds.ts:85` |

---

## 4. Asset-dynamic — 8 issues (1 bloquant · 4 majeurs · 3 mineurs)

| ID | Sév | Loc | Issue | Correctif |
|---|---|---|---|---|
| AD-1 | **BLOC** | §1/§6 ex1 | `[WithAsset]` lie `x:price[α,β]` mais l'exemple fait `a.high/a.low/a.close` (record) ⇒ `[ErrField]` | lier le **record d'actif** `record{o,h,l,c:price[α,β], volume:volume[α]}` |
| AD-2 | maj | §1 | condition d'anti-échappement `α,β ∉ FV(κ)∪FV(Γ)` manquante ⇒ le tag s'échappe, élargi à ⊤ (précédent AC§8.5c) ⇒ perte de sûreté | ajouter la side-condition ; `α/β` qui s'échappe = erreur de compile (S4) |
| AD-3 | maj | §1 | footgun même-clé : deux unpacks du même `k` = skolems frais ≠ ⇒ erreur de type sur actifs identiques ; pas de narrowing skolem↔skolem | `when tagOf(a)==tagOf(b)` OU mémoïser les skolems par clé (S4) |
| AD-4 | maj | §6 ex2 | `series(pair("BTC", q)).close : price[BTC,q]` unsound — `q` runtime ⇒ clé dynamique ⇒ ⊤ ; le bénéfice devise s'évapore | règle neuve : `input.currency` pinné participe au const-fold comme clé per-run-statique |
| AD-5 | maj | §1/§6 | `pair("BTC",q)` (viole AC L309 « jamais d'argument quote: au call-site »), `tagOf(x)`, `asset("BTC-USD")` — non définis | définir ou marquer stubs host ; `pair()` à revoir (viole le call-site) |
| AD-6 | min | §1 | provenance de `k` non contrainte ⇒ `withAsset(hoveredAsset())` ⇒ ANALYSE lit la présentation = **pare-feu cassé** | exiger `k` d'une source pinnée/analyse (littéral, `input`, `data:source`) (S4) |
| AD-7 | min | §2 | `input.currency(...)` n'est ni un kind `input` figé ni une syntaxe valide (dotted = namespace event-stream) | `input(..., kind:"currency")` + kind de réponse « clé de quote » |
| AD-8 | min | statut | « ne rouvre NI §3.2 NI §4.1 » surévalué (ajoute une règle §3.2.3 + syntaxe) | adoucir : « ne rouvre NI le treillis §3.2.1/§3.2.2 NI les sortes » |

---

## 5. Execution-intent — 5 issues (4 majeurs · 1 mineur) + Cross-cutting — 3

| ID | Sév | Loc | Issue | Correctif |
|---|---|---|---|---|
| EX-1 | maj | §3/§5/§6 | indicateur position-aware : le pare-feu bloque la lecture de position en ANALYSE ; ni interdiction ni contournement énoncés ; double source de vérité (APP `m.pos` vs ANALYSE `scan(fills)`) diverge si `reprice` non partagé ; position live inexprimable | énoncer own-fills via `data:source` (barres closes seules) ; partager/pinner `reprice` |
| EX-2 | maj | §3/§5 | self-fills : lire ses PROPRES fills journalisés ⇒ boucle ANALYSE→broker→ANALYSE non re-productible ⇒ défait l'anti-triche | self-fill-fed = auteur-replay seul (S2) ; ou interdire l'analyse de lire ses propres fills |
| EX-3 | maj | §4/§5 | `OrderLifecycle` sans discipline de timestamp : si aligné au temps d'ÉMISSION et non d'ARRIVÉE ⇒ lookahead | fills entrent au temps d'arrivée (présent), lus as-of floor-contenant |
| EX-4 | maj | §3 | `reprice(...)` non défini | définir |
| EX-5 | min | §3/§4 | `FillMsg` non défini (vs `OrderLifecycle`) ; `f.qty` projette sur un variant (⇒ `match`) ; champ `q` pas `qty` ; `subs=[OnFill(FillMsg)]` passe un nom de type ; `OnFill` absent du catalogue Sub FERMÉ (gate A0) | unifier sur `OrderLifecycle` + `match` ; router via `OnFeed`/`data:source` ou déclarer le Sub additif |
| X-1 | maj | orderflow §6 | relâche I5 = NON additive (lève un invariant figé 1→N horloges) ; preuve de causalité jointe non déchargée ; « 0 mécanisme neuf » faux | reframer en « affaiblissement scopé d'invariant + preuve de causalité jointe déchargée » |
| X-2 | maj | 3 docs | citation systématique « AC§8.5x » — asset-currency.md n'a PAS de §8.5 ; le contenu est dans **lang §8.5** | re-cibler tous les « AC§8.5 » → « §8.5 » (lang) |
| X-3 | min | multi | pointeurs code `dag.ts:382`/`dag.ts:25` (corrects au code, non doc-sourcés) ; `kinds.ts:85` fabriqué | noter « pointeurs codebase, non doc » ; retirer `kinds.ts:85` |

---

## 6. Comptage & mapping vers les tâches

- **Bloquants : 5** — OF-1, OF-2, OF-3, SC-1, AD-1 → une tâche chacun (le gate).
- **Majeurs : 20** — regroupés par thème systémique (S1-S4) + clusters par-doc.
- **Mineurs : 13** — une tâche « sweep hygiène ».

Tâches (task-list) : 5 bloquants + 4 systémiques (S1-S4) + 3 clusters majeurs (order-flow-sémantique, execution-intent, non-additif-reframe) + 1 sweep mineur = **13 tâches**.

## 7. Vérifié CORRECT (ne pas toucher — enregistré par R2/R3)
`bk.asks[0].price - bk.bids[0].price → level[B,Q]` ✓ · `series(k)/series("BTC")→ratio` ✓ · `cvd=scan(...)` ✓ · les **6 hooks** footprint = §8.1③ exacts ✓ · **I1-I7** cités exacts ✓ · re-bucketiseur slot renko/pnf/range [À CRÉER] ✓ · `[WithAsset]` cohérent avec la FORME de §3.2.3 ✓ · AC§4.5 pinVenue ✓ · AC§7 portfolio-sum (base-drop correct) ✓ · TEA/OnTx/TxLifecycle ✓ · `dollarBar(d:pv[Q])`/`volumeBar(v:volume[B])` seuils bien dimensionnés ✓ · D1/D2/D5 propagées cohéremment ✓.

> **Aucun gel figé n'est réellement contredit.** Les défauts sont : des exemples-phares qui ne typent pas (OF-1, AD-1, OF-10), des « pinné » sous-spécifiés (S1), une garantie anti-triche sur-étendue (S2), un pattern stateful/churn non résolu (S3), et un typage existentiel incomplet (S4) — tous **corrigeables additivement**, mais **requis avant merge dans `flux-lang`**.

---

## 8. Passe 2 — régressions introduites par les correctifs (résolues)
Le chasseur de régressions a trouvé **15 défauts créés par les fixes** (1 bloquant, 7 majeurs, 7 mineurs) — tous résolus dans les specs :
- **[BLOC] `fp.sum(lambda)`** — `sum` n'est pas higher-order ⇒ **`fp.map(…).sum()`** (orderflow §4.2/§4.3/§13).
- **`reprice`** faux en réduction/clôture ⇒ **piecewise** + init `na` (exec §3).
- **`series("BTC-"+quote)`** rouvrait §8.5c ⇒ **enum host-fermé + monomorphisation par-run** (asset-dyn §2).
- **`.map` screener** = surcharge invisible ⇒ type **`Universe`** + opérateurs keyés `.top`/`.screen` distincts (screener §2/§3).
- **`FV` non défini** ⇒ récursion vec/record/tags + `[ErrEscape]` (asset-dyn §1).
- **triplet « pur sur Acc »** ⇒ events **pré-classifiés** amont (orderflow §2.1) · **`src` mort** retiré, actif du contexte (§2.4/§4.2/§13) · **`@` compute-on-clock** = règle additive assumée (§2.4).
- **barre close-par-garde sans signe** ⇒ `bar.closedByGuard` (§2.2) · **POC sur bucket coalescé** gaté `not fp.coalesced` (§4.1/§13).
- **éviction/warm-reset pinnée** + `.top(k)<k` documenté (screener §4) · **position ANALYSE ≠ gating live** (exec §4) · **forme-effet `withAsset`** (asset-dyn §1) · **auto-réf §14** clarifiée (orderflow en-tête).

## 9. Passe 3 — fermeture (14/15) + 7 nouvelles régressions (résolues)
Fermeture passe-2 : **14 RESOLVED, 1 PARTIAL** (le fix POC #10 ne typait pas — cause commune ci-dessous). Le chasseur adversarial a trouvé **7 nouveaux défauts** (5 majeurs, 2 mineurs), tous résolus :
- **`reprice` inversion** : cas `|q|>|pos|` (flip) manquant ⇒ `avg = px` sur la résiduelle (exec §3).
- **`fp.coalesced`/`closedByGuard` = `[ErrField]`** (projection sur un vec) ⇒ **`Footprint` = `record{levels, coalesced}`** + `closedByGuard` leaf ambient (orderflow §2.2/§4.1/§4.2/§4.3/§13).
- **monomorphisation « par-run » contredisait §3.2.9** ⇒ **N-way au COMPILE** (1 WASM, tag effacé) (asset-dyn §2).
- **`Universe` = « vec + marqueur »** (élargissable → perte keyage) ⇒ **sorte host-opaque distincte, 0 arête ≤vec**, `.top`/`.screen`/`.count` typées (screener §2).
- **`src` retiré = plus de sélecteur cross-actif** ⇒ **UFCS `series(k).footprint()`** (orderflow §2.4/§4.2).
- `imbalanceBar Acc` = record (garde dans Acc) ; peg quick-fix **`÷ fx`** (pas `×`).
- **FV récursif = CLEAN** (confirmé conforme AC§2).

## 10. Passe 4 — fermeture (7/7) + 3 majeurs + 4 mineurs (résolus)
Les 7 de passe-3 : **7/7 RESOLVED**, 0 régressé. Nouveaux (contradictions internes des fixes pass-3) :
- **`series(k).footprint()` non-UFCS** (désucre en `footprint(record)`, pas de clé) ⇒ **routage par clé `footprint(on: AssetKey = primary)`** (orderflow §2.4/§4.2).
- **`closedByGuard` « leaf comme volume »** indéfini hors imbalanceBar ⇒ **leaf universel const-`false`** + `Acc.lastTs` self-contained (orderflow §2.2).
- **en-tête « 0 sorte » vs §2 « sorte opaque »** ⇒ **« +1 feuillet C31 »** honnête (screener en-tête).
- mineurs : §4.3 stale « Footprint pas projetable » ; or-pattern exec (retiré, `_` couvre) ; croquis `when…->` (prose).
- **CLEAN confirmés** : monomorphisation N-way, reprice flip (signes shorts OK), imbalanceBar Acc-record (C31 sanctionne un `Acc` record).

## 11. Passe 5 — fermeture (6/6) + 2 majeurs + 6 mineurs (résolus)
Fermeture pass-4 : 6/6 (l'unique résiduel = table Acc stale, corrigée ; hunter a confirmé Q4 CLEAN). **Thème systémique** : 2 extensions de contrats-host **figés P0** présentées comme gratuites ⇒ **assumées** :
- **repli SILENCIEUX sur l'actif primaire** (`footprint(on: clé dyn)`) = mauvais actif silencieux ⇒ **`[Err]`** ; primaire par omission seule (orderflow §2.4/§4.2).
- **table C31 « figée P0 »** ⇒ `Universe` = **extension SCOPÉE assumée** via le patron « catalogue fermé + extension hôte » du catalogue `Sub` (`OnX`, précédents `OnWallet`/`OnTx`) (screener en-tête).
- mineurs : `on?` optionnel ; `AssetKey ≜ string` (alias C33) + union retirée ; `closedByGuard` = extension scopée du set ambient (pas « leaf sur tf ») + renko/pnf/range ; latch `firstTs` ; collision ident = lint shadowing (OK).
- **HANDOFF** : les **3 extensions scopées** (I5 · Universe · closedByGuard) assumées explicitement.
- **CLEAN confirmés** : reprice flip (signes shorts), Acc-record (C31 sanctionne), monomorphisation N-way, **0 régression** (grep tous findings antérieurs = 0 hit).

## 12. Passe 6 — fermeture clean + 2 majeurs (justifications) + 2 mineurs (résolus)
Fermeture (greps + closure faits à la main, les 2 lances closure ayant échoué sur infra) : propre après 1 nit (« 0 sorte » orderflow §9, corrigé). L'adversarial a démonté mes **justifications pass-5** (moves défendables, mal cités) :
- **précédent `Sub` mal appliqué** — il garantit « 0 sorte » (membre d'une sorte existante) ; `Universe` EST une sorte neuve ⇒ **re-justifiée en feuillet plat sous ⊤** (façon `variant`/`ui`, join/meet=⊤/⊥) + **sign-off owner** ; I5 découplé (sa §6) ; `closedByGuard` = additivité [Src] (pas Sub).
- **`footprint(on: membre d'universe)`** disait « const-foldable » — faux (un membre d'univers est dynamique) ⇒ **2 formes** : littéral-const-foldé OU keyé-pinné-par-instance (provenance) ; libre ⇒ `[Err]`.
- mineurs : `closedByGuard` plain-tf ⇒ `[ErrSrc]` + renko/pnf/range reclassés ; divulgation en-têtes alignée (orderflow header/§9 = HANDOFF).
- **CLEAN vérifié** : `AssetKey ≜ string` (C33 fidèle au figé).

## 13. Passe 7 — Q1 (C31) CLEAN + 4 majeurs (dont 2 déjà pré-corrigés) + 2 mineurs (résolus)
Q1 (Universe/C31 + sign-off owner 2026-07-04) = **CLEAN vérifié** (feuillet plat sous ⊤, finitude/hauteur intactes, sign-off = gate légitime). Le hunter a relu **avant** 2 edits pré-emptifs ⇒ 2 de ses 4 majeurs déjà corrigés (§2.4↔§4.2 sync ; recognizer de provenance). Résolus :
- **`footprint(on:)` forme (b)** : tag résultat = **skolem `price[α,β]`** ; provenance = **origine-de-liaison** ; + `k` d'univers lié skolem (screener §3).
- **`closedByGuard`** rendu **uniforme** (const-false partout sauf imbalanceBar, **toujours dispo, pas de [ErrSrc]**) ⇒ vrai membre [Src] ; Q3 + 2 mineurs tués.
- **4ᵉ touche** comptée : `@` compute-on-clock ; header/§9/HANDOFF alignés (« quatre touches »).
- **CLEAN** : dé-citation `Sub` validée ; `AssetKey≜string` OK.

## 14. Passe 8 — CLEAN des DEUX relecteurs (0 bloquant, 0 MAJEUR) + 2 mineurs (wording)
**Première passe sans aucun majeur.** Fermeture : tout résolu, 0 straggler actif. Adversarial : 0 bloquant, 0 majeur (skolem/closedByGuard/4-touches tiennent ; goldens vérifiés ; anti-échappement du skolem **structurel** — les op. `Universe` rendent `AssetKey`, jamais la valeur keyFn ⇒ pas de FV-check requis). 2 mineurs de wording corrigés :
- screener §3 : skolem placé sur le **résultat** `series(k):price[α,β]`, pas sur `k:string`.
- HANDOFF : provenance-keyée→skolem ajoutée à la liste des règles d'inférence.

## 15. Passe 9 — fermeture ZERO-FINDING + adversarial 0 bloquant/0 majeur/2 mineurs
Fermeture : **ZERO-FINDING CLEAN** (14 patterns propres, 26 blocs typecheckent). Adversarial : 0 bloquant, 0 majeur, **2 mineurs réels** (2 bugs introduits, bien vus) :
- **`reprice` gardes chevauchantes** : réduction `|q|≤|pos|` ∩ clôture `pos+q==0` à la clôture exacte ⇒ `avg` stale au lieu de `na` sur le chemin de sortie normal ⇒ garde réduction **stricte `<`**.
- **`AssetTag` non défini** (le frère `AssetKey` était pinné, pas lui) ⇒ **`AssetTag ≜ string`** (C33, 0-sorte, pas de 2ᵉ entrée C31).
- borderline `OnFill(OrderLifecycle)` **non compté** (shorthand app-plane accepté).

## 16. Passe 10 — fermeture ZERO-FINDING + adversarial 1 majeur + 1 mineur (asset-dynamic)
Fermeture : **ZERO-FINDING CLEAN** (partition reprice complète/disjointe tracée, AssetTag OK, sweep propre). Adversarial : 0 bloquant, **1 majeur + 1 mineur** — régressions de **grammaire** jamais re-vérifiées :
- **[MAJ] `input(quotesFor("BTC"))` ne PARSE pas** (`inputDefault = literal|IDENT|listLit`, un Call interdit) vs « 0 grammaire » ⇒ forme meta figée **`input("USD", currency:"BTC")`** (`inputArg = IDENT:strLit`, meta-head allowlisté = sémantique, 0 grammaire). §2+§5+§6 alignés.
- **[MIN] `asset("BTC-USD")` collision** avec le type-ligne figé `asset` (§8.5a) ⇒ narrowing direct **`tagOf(a) == "BTC-USD"`**, primitive `asset : string→AssetTag` retirée.
- **CLEAN vérifié** : reprice, AssetTag, footprint/closedByGuard/Universe/4-touches/skolem/withAsset/exec.

## 17. Passe 11 — sweep grammaire : 2 majeurs + 1 mineur (conformité §4.1)
Fermeture + adversarial concordent. Le **balayage de conformité grammaticale** (nouvel angle après P10) trouve 3 problèmes que 10 passes sémantiques avaient ratés :
- **[MAJ] `withAsset` `else` orphelin** — `else` n'est terminal que dans `ifExpr` ⇒ `withAsset(k){…} else …` **ne parse pas**. C'est **+1 production de grammaire** (façon `matchExpr`/[Match]). AD-8 l'avait relevé, correctif appliqué qu'en partie ⇒ **accounting HANDOFF re-catégorisé** (①-⑥ : treillis / grammaire / [Src] / I5 / typage-binding / roadmap).
- **[MAJ] littéraux §13** : `.vol` (pas de suffixe lexer ; `500.vol`=[ErrField]/parse-fail), `5 min` (DUR = s/ms) ⇒ `500`/`1000` bare (lit→volume[B]), `300s`.
- **[MIN] `on trade(t)`** binder de payload : `onStmt` figé cherche, ne lie pas ⇒ **règle de binding additive** disclosée (§14).
- **CLEAN** : input(currency:), tagOf==littéral, broker:execute, footprint/book/universe/match/@dollarBar/scan/…

## 18. Passe 12 — fermeture ZERO-FINDING + adversarial 0 bloquant/0 majeur/2 mineurs
Fermeture : **ZERO-FINDING CLEAN** (3 fixes P11 landés, accounting ①-⑥ complet+cohérent, sweep lexer propre). Adversarial : 0 bloquant, 0 majeur, **2 mineurs** (conformité/accounting, tail du filon grammaire) :
- **[MIN] `withAsset` pas réservé « dès v1 »** — mot réservé pour une production post-v1 mais absent du keyword-set v1 ⇒ un script v1 nommant `withAsset` casserait au ship. Patron figé `test` ⇒ **geler le mot-clé dès v1** (anti-shadowing §4.1.1). Disclosé.
- **[MIN] `OnFill` absent des ①-⑥** — membre du catalogue `Sub` (fermé A0), parité manquante avec `closedByGuard` (③) ⇒ **③ élargi aux « membres de tables fermées »** (OnFill via mécanisme `OnX` sanctionné).
- **CLEAN re-vérifié** : littéraux `500`/`300s`, on-event binder, @-clocks, broker:execute, input(currency:), reprice, Universe, skolem.

## 19. Passe 13 — fermeture ZERO-FINDING + adversarial 1 majeur + 2 mineurs (conformité PRIMITIVES)
Fermeture : **ZERO-FINDING CLEAN** (filon grammaire/accounting **épuisé** : recensement exhaustif — withAsset seul keyword, OnFill+closedByGuard seuls ajouts table-fermée). Adversarial : **angle NEUF — conformité aux signatures de primitives figées** (exec/screener, les 2 docs les moins scrutés) :
- **[MAJ] `scan(ownFills, (p,f) -> …)` arité inexistante** — `scan` figé = **1-param**, valeur courante par clôture ⇒ `q = nz(ownFills.q, 0) ; pos = scan(q, (p) -> p + q)`. Orderflow était correct, exec faux (arités incohérentes entre docs).
- **[MIN] `UniverseSpec`/`QuoteKey` non classés** ⇒ `UniverseSpec` = **variant de prélude** (0 sorte), `QuoteKey ≜ string` (C33).
- **[MIN] `update` rend un `Model` nu** vs contrat figé `record{model, cmds}` ⇒ corrigé.
- **CLEAN** : Q1 mots-clés, littéraux, @-clocks, reprice, Universe, skolem.

## 20. Passe 14 — fermeture ZERO-FINDING + adversarial 0 bloquant/0 majeur/2 mineurs (primitives, tail)
Fermeture : **ZERO-FINDING CLEAN** — **`nz` confirmé figé** (`[Nz] nz(x,d):κ⊔κ'`, mon fix scan était bon) ; sweep complet des signatures propre. Adversarial : 0 bloquant, 0 majeur, **2 mineurs** :
- **[MIN] `Series[record{…}]`** crochets → `Series(record{…})` (alias parens figé ; exec seul outlier).
- **[MIN, borderline] `atr(h,l,c,14)`** 4-arg → **surcharge HLC explicite disclosée** (nécessaire pour actif dynamique ; arités = décision #2 figée).
- **CLEAN** : nz, scan, autres primitives, update/UniverseSpec/QuoteKey, grammaire/lexer/accounting.

## 21. Passe 15 — holistique : 1 BLOQUANT + 1 majeur + 3 mineurs (typage bout-en-bout + réduction na)
Fermeture : cœur CLEAN + 2 nits de citation (§4.6→§4.1.2, AC§5.1→§5.2 ; corrigés). Adversarial : **angle NEUF — typage des exemples de bout en bout + réduction `na` sur vecs à tombstones** (2 findings confirmés vs compute.md) :
- **[BLOQUANT] `ownFills : Series(record)` puis `.q`** — `Series(T)=vec` ⇒ `.q` = [ErrField] ; un data:source est un **bare record scalaire-flux** (compute §92) ⇒ `record{…}` nu. (Mon fix P14 avait corrigé la notation, pas la sémantique — humbling.)
- **[MAJ] `fp.levels.map(…).sum()` propage `na`** (tombstones, compute §376/A8) ⇒ **réductions live-gated** épinglées (§4.3, sautent les `na`).
- **[MIN] idents non définis** : `bestAsk` → `bk1.asks[0].price[1]` ; `long`/`flat` (long = alias decimal) → `color bars: pos>0` (signal).
- **CLEAN** : cross-refs, notation, accounting, cohérence cross-doc.

## 22. Passe 16 — trace ligne-à-ligne : 1 majeur + 1 mineur (na-réduction + accounting)
Fermeture : 6 fixes P15 fermés + 1 résiduel (dir `== up` → `== +1`, safe dans les 2 lectures up-dir/up-color). Adversarial : 0 bloquant, **1 majeur + 1 mineur** :
- **[MAJ, touche MON fix P15] `fp.levels.map(…).sum()` sur slotmap à tombstones** — mon « live-gated conforme §376 » était FAUX (un bare vec **n'a pas de masque** ⇒ `vec.sum` propage `na` §376 ; seule route na-skip = TABLE `.dropNa().agg()`). Fix cohérent : **agrégats-somme = champs kernel** (`fp.delta`, `bk.bidVol`/`askVol`, sommés sur les vifs — projection frozen-clean, 0 touche) ; le vec brut reste pour l'inspection (index/topK na-safe). §4.1/4.2/4.3/§13/§14 alignés.
- **[MIN] `currency` meta-head absent de ③** — membre de l'allowlist `input` fermée `{title,group,tooltip,inline}` ⇒ ajouté à ③ (parité closedByGuard/OnFill).
- **CLEAN** : tout le reste tracé ligne-à-ligne (scan, nz, topK, reprice, series, withAsset, update, cross-refs).

## 23. Passe 17 — fermeture ZERO-FINDING + adversarial 1 majeur (route table inexistante)
Fermeture : **ZERO-FINDING CLEAN** (6 fixes P16 landés, re-trace complet propre, champs kernel confirmés sains). Adversarial : 0 bloquant, **1 majeur** — le risque anticipé : la « route table `.dropNa().agg()` » mise en fallback P16 est **inaccessible** (`dropNa`/`agg` = Table-only ; **aucun lift `vec<record>`→Table** figé). 3ᵉ (et terminale) itération sur ce spot :
- P15 na-propage → P16 pas-de-masque → **P17 route-inaccessible** ⇒ **retirer la fausse route** : agrégat-somme custom non couvert = **PAS exprimable in-language** ⇒ exige un **champ kernel de plus** (kernel:footprint = point d'extension). Fix primaire (champs kernel) = **confirmé sain**.
- **Tout le reste CLEAN** (0 autre na-hazard, 0 autre membre-set-fermé, exemples tracés, cross-refs).

## 24. Passe 18 — fermeture ZERO-FINDING + adversarial 1 majeur + 1 mineur (têtes de lambda)
Fermeture : **ZERO-FINDING CLEAN** (filon na confirmé terminé, re-trace complet, accounting complet). Adversarial : 0 bloquant, **1 majeur + 1 mineur** (angle neuf : parenthésage des têtes de lambda) :
- **[MAJ] lambdas bare-ident `k ->`/`r ->`** — règle figée §4.1.4-pt1 « lambda ssi lhs=**parenForm** » ⇒ `(k) ->` requis. **MAIS le doc FIGÉ est lui-même INCOHÉRENT** (ligne 481 écrit `vec.map(v, x -> …)` bare ; la fermeture P18 lisait bare = OK). Choix conservateur : **parenthéser** (correct dans les 2 lectures + résout l'incohérence interne gap-docs §4.2 `(r)->` vs §13 `r->`). ⚠️ **NOTE OWNER : l'incohérence 481-vs-496 est dans `DESIGN-flux-lang.md` FIGÉ — à trancher.**
- **[MIN] `k` surchargé** (count vs clé) dans `.top(k:lit)` ⇒ count renommé `n`.
- **CLEAN** : na terminé, exemples tracés, accounting ①-⑥, cross-refs.

## 25. Passe 19 — fermeture (1 cosmétique) + adversarial **ZERO FINDINGS — CLEAN**
Fermeture : 6 fixes P18 landés, re-trace CLEAN (grep machine : **0 lambda bare** sur 22 flèches) ; 1 seul **cosmétique** (count `k`→`n` non balayé en prose §4 L30 ⇒ corrigé). **Adversarial (bar HAUT) : `ZERO FINDINGS — CLEAN`** — revue exhaustive vs les 4 docs figés, **aucun défaut qu'un implémenteur devrait corriger**. Borderlines rejetés (lambda-parens = FIGÉ incohérent ; tags dans type-decls = notation-registre établie, non littérale).
**1ʳᵉ passe adversariale CLEAN.** Cosmétique fermé ⇒ P20 vise le CLEAN des DEUX côtés.

## 26. Passe 20 — **CLEAN des DEUX côtés** ✅ streak 1/2
Fermeture : **ZERO-FINDING CLEAN** (cosmétique fermé ; confirmation complète — 22 flèches vérifiées, tous greps résiduels à 0, types/na/arity/cross-refs/accounting ①-⑥ propres). Adversarial : **ZERO FINDINGS — CLEAN** (sweep indépendant exhaustif, 0/0/0). **1ᵉʳ CLEAN complet.** Streak : **1/2**.

## 27. Passe 21 — **CLEAN des DEUX côtés** ✅✅ streak 2/2 — BOUCLE COMPLÈTE
Fermeture : **ZERO-FINDING CLEAN** (« streak closes 2/2 » ; re-vérif indépendante, cross-refs stress-testés, chevauchement `§3.2` lang-vs-interne désambiguïsé). Adversarial (relancé) : **ZERO FINDINGS — CLEAN** (sweep indépendant, 0/0/0 ; near-misses rejetés au bar HAUT).
**STREAK 2/2 ATTEINT** — P20 + P21 both-clean ; 3 passes adversariales propres d'affilée (P19-20-21). **La boucle de revue est CLOSE.**

### Bilan (21 passes)
- ~90 findings bruts purgés, dont **6 bloquants réels** + ~20 majeurs — tous résolus.
- Filons successifs (chacun épuisé en 1-3 passes) : design/soundness (P1-9) → grammaire/lexer (P10-12) → signatures de primitives (P13-14) → notation de type (P15) → **typage-exemples bout-en-bout + na-réduction** (P15-17, le plus productif, 1 bloquant) → têtes de lambda (P18) → cosmétique/confirmation (P19-21).
- Pattern-clé : chaque **nouvel angle de revue** débusquait des défauts que les précédents ne voyaient pas ; plusieurs findings étaient dans mes propres fixes (revue adversariale *indépendante* = load-bearing).

### Décisions OWNER disclosées — en attente au merge
1. **Amender la table C31** de `DESIGN-flux-lang.md` avec `Universe` (sign-off owner **2026-07-04** acté).
2. **Trancher l'incohérence lambda-parens 481-vs-496** du doc FIGÉ (`vec.map(v, x->…)` bare vs règle parenForm) — les gap-docs ont pris la route parenthésée (correcte dans les 2 lectures).

**Statut : specs PRÊTES à merger dans `flux-lang`.**

---

## 28. Revue PLAN-PAR-PLAN (reprise post-merge — re-verrouillage individuel, plus profond)

> Reprise (branche `wyckoff-game-draft`) : re-passer la boucle fix→review 2-streak **une spec à la fois** — plus focalisé/profond que la revue collective §1–§27. Même protocole : 2 relecteurs adversariaux `//` par passe (**A** fermeture/typage bout-en-bout ; **B** adversarial bar-HAUT, `ZERO FINDINGS` si propre), contre les 4 figés (lang/compute/asset-currency/app-plane) ; **2 passes both-CLEAN consécutives** ; clean-spec (0 annotation en spec, trace ici) ; 14 angles durs en priorité (cf. HANDOFF).

### 28.1 — PLAN 1 : `DESIGN-flux-orderflow.md` — **streak 2/2 ✅✅ (0 fix)**
Le plan le plus complexe (order-flow/footprint/DOM + info-clock + `book`/`footprint` `vec<record>` + `aggressor-v1` + per-trade §14). **Aucun correctif requis** — hérite propre de la revue collective et tient sous une relecture par-plan indépendante et plus profonde. Spec **byte-inchangée** (clean-spec tenu).

**Passe 1 — both-CLEAN (streak 1/2).**
- **A (fermeture)** — ZERO-FINDING. 27 blocs tracés bout-en-bout vs figé cité : §2.1 triplet ; §2.2 les 5 ctors dimensionnés (`dollarBar` `price·size→pv[Q]` AC§138 ; `imbalanceBar` garde 3-voies `time−time→duration`) ; §2.4 `@` compute-on-clock = 4ᵉ chemin réutilisant `clockTail` (lang §464/466) ; §4.1 types = records ; §4.2 `spread→level[B,Q]`, `cvd = scan 1-param`, `poc = topK na-safe` ; §4.3 réductions (agrégats-somme = champs kernel) ; §13 goldens 1–6 ; §14 `on trade(t)` réutilise `onStmt`. 7 greps stragglers à 0. Accounting ①–⑥ honnête (« 0 sorte / 0 grammaire » vérifié — les touches sont règles typage/binding + entrées registry + membre [Src], jamais des productions).
- **B (adversarial bar-HAUT)** — ZERO FINDINGS — CLEAN. Fonctions I6/I7 totales/pinnées (`aggressor-v1` path-4 catch-all ; ordre cross-canal total ts→book<trade→(channel,seqNo) ; coalescence VWAP pinnée conservant les sommes par-champ ; watermark late-event drop-and-diagnose) ; carve-outs anti-triche cohérents (§3.2 ≡ §9) ; touches justifiées (précédents figés corrects) ; goldens compile + calcul juste.

**Passe 2 — both-CLEAN (streak 2/2) — angles FRAIS, confirmation indépendante.**
- **A (interactions / frontières)** — ZERO-FINDING. (1) **Non-collision du dispatch `@`** : les 3 chemins figés §8.1① opèrent sur colonnes `Float64` matérialisées, un `Footprint`/`Book` (`vec<record>` sous ⊤) n'en a aucune ⇒ 4ᵉ chemin décidable par kind du LHS, aucun cas indécidable ; composer 2 clocks interdit par I5. (2) **`closes:(Acc)→signal` self-contained** (0 `now()` ; `lastTs−firstTs→duration` A10 ; seed `na`-collapse ⇒ `false`, aucune clôture spontanée). (3) **Caps `D≤200`/`N≤1024` cohérents** §4.1 ≡ §4.2 ≡ §9 ≡ §12 ; const-fold `book(depth:5000)` rejeté (patron `vec[N]` figé, `N_max=10 000`). (4) **Tags sous `@` cohérents** (omis ⇒ concret `[BTC,USDT]` ; keyé ⇒ skolem `price[α,β]` ≠ `⊤` de §8.5c). 7 greps à 0.
- **B (implémentabilité / totalité aux extrêmes)** — ZERO FINDINGS — CLEAN. (1) **Giant-bar** : diagnostic overshoot `≥2×` total + host-side (n'expose aucun [Src] ⇒ 0 corruption I6/I7) ; barre mono-niveau reste conforme (`poc`/`delta` corrects, `coalesced=false`). (2) **Coalescence** : POC jamais dans la zone fusionnée par construction (distance 0) ; conservation par-champ exacte ; `value-area` n'est pas une primitive (rien de plus à gater que `poc`). (3) **Warm-up** : l'ANALYSE ne voit que des barres closes (I3) ; footprint self-contained ⇒ 0 trou `na`. (4) **Event-clock §14** : travail + état bornés/event (accumulateur `scan` = kind fixé au compile ; #events non-borné mais état O(1) ; buffer d'entrée hôte borné). (5) **« gap » `aggressor-v1`** = délégation LÉGITIME au lot det-math versionné (partagé interp≡WASM). (6) **Aucune surclaim anti-triche** sans le journal plateforme-de-confiance (§3.2 ≡ §9 ≡ §14).

**Boucle Plan 1 CLOSE.** ▶ Plan 2 (`DESIGN-flux-screener.md`).

### 28.2 — PLAN 2 : `DESIGN-flux-screener.md` — **streak 2/2 ✅✅ (4 correctifs, sévérité décroissante ; 6 passes)**
Contrairement au plan 1 (0 fix), la relecture par-plan a débusqué de VRAIS défauts que la revue collective §1–§27 ET la passe-1 par-plan avaient ratés — l'angle **« cas-limites d'exécution na »** (passe 2) a ouvert le filon. Convergence en 6 passes ; sévérité monotone décroissante (2 MED → LOW → LOW → clean).

**Passe 1 — both-CLEAN** (réinitialisé par la passe 2). A : signatures = C31 journal figé (lang l.539) verbatim, 2 goldens tracés, skolem sur résultat. B : état keyé-identité vs churn (= SC-1 clos), warm-up, tie-break, N_max, sorte Universe, skolem structurel.

**Passe 2 — 2 findings MEDIUM (angle NEUF : cas-limites d'exécution `na`).**
- **[MED] disposition d'un membre non-`warming` à score `na`-de-VALEUR non pinnée** — `zscore` variance-nulle (stablecoin) / gap ⇒ `na` sur un membre établi (≠ warm-up) ; le `vec.topK` nu rendrait sa clé au fond ⇒ pollue le top-N + ambiguïté A/B ⇒ I6/I7. **Fix §2/§4** : promu tombale (`dropNa` figé compute §7/§3.5), exclu de `.top` à l'identique d'un `warming` ; seuls scores non-`na` classables.
- **[MED] `.count` = compte d'ENTRÉE, pas le compte de RÉSULTAT qui garde `.top(n)`** — §4 nommait `.count` (opérateur d'univers keyFn-indépendant) comme garde du sous-remplissage ; le bon nombre est `min(classables,n)` (`t.top` figé `count'=min(count,k)`, compute §3.4). **Fix §2/§4** : garde = cardinalité du RÉSULTAT (`vec.count`/na-aware) ; `.count` précisé keyFn-indépendant.

**Passe 3 — correctif CLEAN (A) + 1 finding LOW (B).** A : les 2 fixes ferment, 0 régression. **[LOW] grounding du skolem `series(k):price[α,β]`** — citait `withAsset` (absent des 4 FIGÉS car dans le plan-frère asset-dynamic) sans grounder ; relation au repli figé §8.5c (`⊤base/⊤quote`) non énoncée. La **proposition B (revenir à ⊤) REJETÉE** (rouvre une touche disclosée ; désync l'orderflow §2.4 re-verrouillé qui nomme ce binder ; ⊤+réflexivité **moins sound** — conflate deux clés dynamiques distinctes que le skolem rejette). **Noyau clarté retenu — Fix §3** : skolem groundé (asset-dynamic §1 = home `withAsset` ; orderflow §2.4 = patron ; « raffinement additif du repli §8.5c pour clé pinnée-par-provenance »). Sémantique inchangée (goldens identiques sous skolem OU ⊤).

**Passe 4 — correctif CLEAN (A) + 1 finding LOW (B).** **[LOW] `classable` reçoit 2 définitions non-équivalentes** (introduit par le fix passe-2) — §2 « non-`warming` ET score non-`na` » (conjonction) vs §4 « seuls scores non-`na` » (mono-condition) ; divergent pour un `warming` à `na` masqué par `nz`/`??` ⇒ deux impls pinnent des top-N différents (I6/I7). **Fix §4** : réécrit en conjonction alignée sur §2 (un `warming` reste exclu même `nz`-masqué — état non-chauffé = valeur non-fiable, pas une opt-in).

**Passe 5 — both-CLEAN (streak 1/2).** A : §2↔§4 cohérents, witness clos, 0 régression. B : correctif passe-4 sound (prouvé par `[Scan]` figé — `ema`/`scan` émet une valeur RÉELLE non-`na` dès la barre 1, donc l'exclusion `warming` DOIT être basée-membership, immunisée au `nz`) ; angles neufs balayés.

**Passe 6 — both-CLEAN (streak 2/2) — confirmation finale.** A : re-trace complet de zéro, 4 correctifs tenus, greps à 0, signatures = C31 journal. B : 8 angles neufs (cross-`k` skolem÷concret → `ratio` ; soundness du classement N-way d'un score skolem-porteur = **host-side**, anti-échappement **structurel** ; alignement `t.top` ; asymétrie `warming`/`na` ; composition `.screen.top`) — tous sound ; sous-bar non élevés.

**Boucle Plan 2 CLOSE** — 4 correctifs, spec convergée. ▶ Plan 3 (`DESIGN-flux-asset-dynamic.md`).

### 28.3 — PLAN 3 : `DESIGN-flux-asset-dynamic.md` — **streak 2/2 ✅✅ (3 correctifs : 1 MAJ soundness + 2 MED, thème racine clos)**
Le plan le plus type-théorique (`withAsset` = typage existentiel/skolem + 1 production grammaire + 1 règle §3.2.3 ; devise-param monomorphisée ; peg `÷fx`). **3 défauts RÉELS** que les 21 passes collectives avaient ratés — dont **1 trou de soundness MAJEUR** du système de types. Convergence après épuisement d'un **thème racine** (couverture du domaine runtime par le check compile).

**Passe 1 (originale) — INFRA FAIL des 2 agents (limite API hebdo)** mais l'adversarial a surfacé le candidat Mat AVANT de mourir ; la fermeture a confirmé C31/C33. **Finding vérifié À LA MAIN par l'orchestrateur** (greps ciblés) :
- **[MAJ soundness] anti-échappement `FV(κ)` ne couvrait pas `Mat<κ>[R,C]`** — `Mat` est une **sorte structurelle NON-alias** portant le tag sur son élément (compute §2.3), constructible dans le corps par `[MatLit]`/`outer`/`covMat` ; son éliminateur ≠ le `[Index]` gelé du `vec` ⇒ la clause `vec` ne le couvre pas. Un `withAsset(k){(a) -> outer([a.close…]) }` retournant `Mat<price[α,β]>` **échappait le skolem → élargi à ⊤ → `leaked − BTC.close` typerait (unsound)**. `FV` n'étant défini QUE dans asset-dynamic §1 (pas dans un figé), l'omission est le gap du plan (pas une incohérence du figé). **Fix §1** : `FV` reformulé en **règle générale « récurse dans TOUT constructeur structurel — pas une liste fermée »** (ferme la CLASSE par principe, pas juste Mat) + clause explicite `FV(Mat<κ'>) = FV(κ')` + note Series/Col (=vec) / Table (record | C31-opaque).

**Passe 1 (re-lancée sur spec fixée) — both-CLEAN (streak 1/2).** A : Mat clause correcte ET nécessaire, [WithAsset] tracé, 3 goldens, N-way = [CallPoly] figé. B : **preuve d'exhaustivité de l'anti-échappement par PURETÉ** — Flux pur ⇒ tout sort par κ ⇒ `α,β∉FV(κ)` clos-par-principe couvre Cmd/Sub/Model/codec (précédent lambda-escape figé lang §207) ; lambdas second-class ; C31-handle sans tag lisible ; `[ErrState]` interdit un slot ⊤-persistant.

**Passe 2 — A clean + B 1 MED (angle monomorphisation dégénérée).**
- **[MED soundness/déterminisme] le défaut de `input(strLit, currency:base)` jamais contraint ∈ `quotesFor(base)`** — un défaut hors-allowlist (A) atteint un monomorphe **jamais type-vérifié** ⇒ `price[BTC,EUR]−price[BTC,USD]` en soustraction f64 silencieuse (le bug que §2 tue) ou (B) coercé dans un ordre `quotesFor` non-spécifié ⇒ replay non-déterministe (viole la discipline `baseccy` AC§4.6). **Fix §2** : défaut **DOIT ∈ `quotesFor(base)`, vérifié au compile** (`[ErrInput]`) ⇒ domaine runtime = `quotesFor(base)` exactement ; `quotesFor=∅ ⇒ [ErrInput]` (ferme l'acceptation vacue).

**Passe 3 — A clean + B 1 MED (composition multi-input).**
- **[MED soundness] la monomorphisation N-way n'était spécifiée que MONO-input** — pour `k` sélecteurs `input(currency:baseᵢ)`, une lecture « diagonale » laisse `qUsd=USD, qEur=EUR` (2 sélections licites) produire `price[BTC,USD]−price[BTC,EUR]` non vérifié (mélange silencieux, tag effacé avant WASM ⇒ aucun backstop runtime). **Fix §2** : la vérification énumère le **produit cartésien `∏ᵢ quotesFor(baseᵢ)`** (chaque combinaison = un monomorphe ; une `[ErrDim]` ⇒ erreur compile) ; produit fini/const-foldable (borne de compile, jamais runtime) ; run sélectionne le **tuple** pinné ; WASM reste UN.

**Passe 4 — both-CLEAN (streak 1/2) — THÈME RACINE PROUVÉ CLOS.** A : produit = exactement le domaine runtime conjoint, m^k = non-finding (compile-scoped, pas totalité runtime). B : **dichotomie « couvert-par-produit / ⊤-safe » EXHAUSTIVE** — toute valeur de devise dérivée soit const-folde à un littéral (couvert), soit est non-const-foldable → clé dynamique → repli figé §8.5c ⊤ (safe) ; balayé sur match/if, def, record/vec, `withAsset(assetKey())`, réutilisation cross-base — chacun couvert ou ⊤-safe. m^k = modèle sémantique décidable en O(sites-`±`) local, jamais énuméré.

**Passe 5 — both-CLEAN (streak 2/2) — confirmation finale, surfaces NEUVES.** A : re-trace complet de zéro, 3 fixes tenus, greps à 0. B : (1) **totalité `withAsset`** (else obligatoire grammatical, lookup hôte terminant, `na:∀κ.κ`) ; (2) **grammaire sous tokenizer newline-significatif** (`else` = continuateur médial figé ⇒ `}⏎else` suspend le TERM ; dangling-else résolu par else-obligatoire = nearest-else, C5/C16 figés, 0 conflit S/R neuf) ; (3) **implémenteur-ambiguïté I6/I7** (`tagOf` rend `meta.id` post-effacement, distinct du tag effacé ⇒ narrowing pinné sound interp≡WASM). `[ErrInput]`/`[ErrEscape]` = codes additifs légitimes (règles additives ⑤), non-finding (adjudiqué 2×).

**Boucle Plan 3 CLOSE** — 3 correctifs (1 MAJ soundness + 2 MED), thème racine « couverture domaine runtime » scellé. ▶ Plan 4 (`DESIGN-flux-execution-intent.md`).

### 28.4 — PLAN 4 : `DESIGN-flux-execution-intent.md` — **streak 2/2 ✅✅ (5 correctifs : 1 HIGH + 1 MAJ soundness + 2 MED + 1 éditorial ; 9 passes)**
Le plan APP le plus « stateful » (suivi de position via TEA : `broker:execute`, `OnFill`/`OrderLifecycle`/`reprice`, own-fills en `data:source`). **5 défauts RÉELS** ratés par les 21 passes collectives — dont **2 pertes/faussetés de position** (HIGH + MAJ) au cœur du suivi. Convergence après épuisement d'un **thème racine** : la fidélité de reconstruction APP↔ANALYSE sous granularité barre-close (extensif reconstructible vs intensif/path-dépendant promu).

**Passe 1 — A clean + B 1 MED (invariant SSOT non-fondé pour `avg`).**
- **[MED soundness] §4 : « `reprice` partagée ⇒ `avg` APP et `scan(ownFills)` ANALYSE ne peuvent pas diverger » FAUX pour `avg`** — partager une fonction pure ne garantit l'égalité que sur entrées ÉGALES ; l'APP consomme chaque fill au temps d'arrivée (1 `reprice`/`Filled`), l'ANALYSE lit barre-close. `reprice` **path-dépendant** ⇒ un aller-retour intra-barre (`+10@100` puis `−15@110` : APP `avg=110` par inversion vs `reprice` sur le net `−5` → cas flat → `avg=px`) diverge silencieusement. **Fix §4** : invariant scindé — `pos` par associativité (invariant à la granularité) ; `avg` **non-reconstructible** ⇒ affichage `avg`-aware lit un **snapshot barre-close PROMU par l'APP via data:source** (append-only I2, patron figé `OnTx` lang §927), **jamais** ré-exécuté sur les fills bruts.

**Passe 2 — A clean + B 1 HIGH (perte de position sur partiels) ; infra : B relancé (skills-garbage <10 s).**
- **[HIGH soundness] §3 : `PartiallyFilled(q)` perdait une quantité réellement exécutée** — ne bougeait pas `pos`, sans `px` (donc pas de reprice), ne touchait que `pending`. Sous les DEUX lectures que le doc ne tranchait pas : (A) `Filled.q` incrémental ⇒ `PF(3)→Filled(7)` finit `pos=7` (chemin heureux) ; (B) cumulatif ⇒ `PF(3)→Canceled` finit `pos=0` malgré 3 exécutés (en FIX, PartialFill+Cancel sans Fill terminal est normal). `m.pos`/`m.avg` faux gatent l'entrée live (§4) + polluent le snapshot promu. `OrderLifecycle`/`PartiallyFilled` **neufs au plan** (aucun figé) ; les seuls précédents (`TxLifecycle`/`InviteLifecycle`) sont **atomiques** ⇒ le contrat d'accounting partiel manquait AU PLAN. **Fix §3 (modèle de fill INCRÉMENTAL)** : `Submitted(id, qty)` + `PartiallyFilled(q, px)` ; les 2 fills bookent le delta à `pos`/`avg` par `reprice` à l'identique (un partiel = exécution réelle) ; `pending` init 0/+qty/−q/reset 0 au terminal ⇒ `PF(3)→Canceled ⇒ pos=3`, `PF(3)→Filled(7) ⇒ pos=10`.

**Passe 3 — A 1 MED (or-pattern hors-grammaire) + B clean.**
- **[MED grammaire] §3 : le bras `Canceled | Rejected(_) | Timeout ->` ne PARSE PAS** — `matchArm = pattern ARROW expr` (un pattern/bras), `pattern = "_"|"na"|ctorPat|recordPat|IDENT` (**pas d'or-pattern**), `ctorPat` charge = `IDENT` (`_` ∉ IDENT ⇒ `Rejected(_)` illicite), `|` = séparateur de **variantDecl** jamais de matchArm (lang §4.1.2 l.476-479). Spec ADDITIVE = 0 grammaire neuve ⇒ extension non-disclosée. **Fix §3** : bras catch-all **figé `_ -> { pending: 0 }`** (idiome lang l.478/app-plane l.345), sémantique identique.

**Passe 4 — A clean (note l.56 stale) + B clean (vérifie l.56) ; correctif éditorial.**
- **[éditorial] §5 l.56 « match exhaustif (bras `Timeout`) » stale post-passe-3** (l'or-pattern nommait `Timeout`, remplacé par `_` ; seule l.35 avait été alignée) ⇒ incohérence l.56↔l.35↔code. **Fix §5** : « bras explicites `Submitted`/`PartiallyFilled`/`Filled` + catch-all `_ ->` couvrant les terminaux-sans-fill, dont le `Timeout` host-side ». (Surface par A comme note-non-finding ; corrigé pour clean-spec, au prix d'une passe.)

**Passe 5 — both-CLEAN.** A : partition reprice tracée, update total, ownFills bare-record/scan-1-param, 9 greps à 0. B : yeux frais, `with` simultané (RHS sur l'ancien `m`), incrémental testé, pare-feu/I2/`pending`-concurrent sains.

**Passe 6 — A clean + B 1 finding [LOW] RÉFUTÉ (mésentente de la sémantique `scan`).**
- B a lu `scan(q,(p)->p+q)` sous une sémantique S2 (`output[0]=step(seed)=2·q[0]`) et proposé `scan(0,…)`. **RÉFUTÉ par l'orchestrateur** : le précédent CVD **GELÉ + VERROUILLÉ** `scan(fp.delta,(p)->p+fp.delta)` (orderflow l.102) est étiqueté « volume cumulé » ⇒ la sémantique figée EST S1b (`output[0]=seed`), sous laquelle la forme actuelle est correcte et `scan(0,…)` **introduirait un bug** (perte de `q[0]`). Le finding contredirait le CVD gelé (reductio) ⇒ invalide. Aucun changement.

**Passe 7 — A clean + B 1 MAJ (parité `pos` sans producteur du net-par-barre) — angle NEUF découvert en armant B après le tranchage du scan.**
- **[MAJ soundness] §4 : la parité `pos` « par associativité » n'avait aucun mécanisme produisant le net-par-barre** — `ownFills` déclaré bare-record data:source lu as-of ⇒ par défaut (compute §217, keep-last) `q` = DERNIER fill, pas la somme ⇒ barre à ≥2 fills (`+10@100` puis `−15@110`) : ANALYSE ajoute `−15` au lieu du net `−5` ⇒ `pos` diverge en permanence ⇒ coloration fausse silencieuse (« nombre faux silencieux » proscrit). Le correctif avg-snapshot avait concédé `avg` non-reconstructible **tout en affirmant `pos` reconstructible** — affirmation vulnérable sans entrée net-par-barre. **Fix §4** : `ownFills.q` PINNÉ = **net signé de la barre = champ agrégé-par-le-kernel du feed** (comme `volume`=Σ trades / `fp.delta`=Σ signée footprint, orderflow §4.3), **PAS un as-of keep-last** ; dichotomie **extensif** (`q`, sommable ⇒ reconstructible barre-close) vs **intensif** (`avg`, path-dépendant ⇒ promu) — miroir figé `volume`(Σ)/`close`(dernier). Le CVD gelé (input `fp.delta` = champ kernel) est le précédent EXACT : Plan 4 s'y aligne (input ET scan).

**Passe 8 — both-CLEAN (streak 1/2).** A : parité pos exacte à ≥2 fills/barre (Σ des nets), dichotomie extensif/intensif alignée `volume`/`close`, px/avg cohérent (contre-preuve add-monte/reduce-garde), accounting honnête (champ data:source disclosé). B : net-par-barre = agrégat niveau-barre (pas grain infra-barre post-v1 l.1108), aucune capacité neuve (§4.3-conforme, pas de somme in-script), parité exacte 0/1/≥2 fills signés.

**Passe 9 — both-CLEAN (streak 2/2) — confirmation finale.** A : re-trace complet, **12/12 cross-checks figés** indépendants, arithmétique vérifiée (VWAP=107, cancel pos=3), 0 straggler. B : 7 angles NEUFS creusés (reprice par-cellule numérique long+short, signe `qty` short, corrélation id-less, `avg=na` promu en flat, `broker:execute` vs `chain:simulate`, `q=0` dégénéré, parité re-testée) — tous sains/tranchés/disclosés.

**Boucle Plan 4 CLOSE** — 5 correctifs (1 HIGH perte-de-position partiels + 1 MAJ parité-pos-sans-producteur + 2 MED [avg-divergence, or-pattern grammaire] + 1 éditorial), **thème racine « fidélité de reconstruction APP↔ANALYSE sous granularité barre-close » scellé** (extensif `pos`=net-par-barre-kernel reconstructible ; intensif `avg`=snapshot promu). 1 false-positive scan réfuté via le CVD gelé ; 1 relance infra. ▶ **PROGRAMME PAR-PLAN COMPLET — Plans 1-4 tous verrouillés 2/2.**
