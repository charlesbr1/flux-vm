# DESIGN — Flux : intention d'exécution & suivi de position (ADDITIF, plan APP)

> Le script **construit** un ordre et **émet une intention** ; l'**hôte** (broker vetté) exécute ; l'utilisateur confirme hors-Flux. Instance exacte du patron `wallet:*`/`chain:*` (§8.6 item 11 / `DESIGN-flux-app-plane.md` §3). L'état de position vit dans le **plan APP** (TEA), jamais dans l'ANALYSE.
>
> **Refs** : `AP§x` = `DESIGN-flux-app-plane.md` ; `§8.6.11` = `wallet`/`chain` (patron d'intention + `TxLifecycle`) ; `§0` = non-buts (courtage « LAISSÉ OUVERT »). **Statut : ADDITIF — extension du plan APP post-v1 ; le `Sub OnFill` est ajouté au catalogue par le même mécanisme host-vérifié `OnX(args)` qui a ajouté `OnWallet`/`OnTx`.**

---

## 1. Thèse — le script émet une intention, l'hôte exécute
Frontière de confiance = l'**hôte**, jamais Flux (Flux ne peut même pas appeler l'API broker). Instance ordre-réel du patron déjà posé pour la chaîne/wallet : émettre → l'hôte exécute → confirmation utilisateur hors-Flux → résultat en `msg`.

## 2. Capacité `broker:execute` (default-deny, scopée-par-argument)
```
broker:execute(allowlistedInstruments)      // miroir de chain:send(allowlistedRecipients), §8.6.11
```
- **Tier A-ou-vendeur-vérifié** (jamais UGC anonyme), même bucket que `data:source`/`chain:send`.
- **Scoping-par-argument load-bearing** : le grant nu ne suffit pas (sinon un package envoie n'importe quel ordre) — miroir de `net:fetch(domaine)`.

## 3. Le résultat et l'état de position vivent dans le plan APP
Un fill est **live/non-déterministe** ⇒ il **ne peut pas** piloter l'ANALYSE (pare-feu + déterminisme). Le résultat est un `Sub`-msg et l'état de position un `Model` du plan APP, avancé par msgs :
```
variant OrderLifecycle {
  Submitted(id: string, qty: volume[B]) | PartiallyFilled(q: volume[B], px: price[B,Q]) | Filled(q: volume[B], px: price[B,Q])
  | Rejected(reason: string) | Canceled | Timeout
}
subs(m)  = [ OnFill(OrderLifecycle) ]
update(m, msg) = match msg {                       // contrat TEA figé : chaque bras rend record{ model, cmds } (AP§2)
  Submitted(id, qty)               -> { model: m with { pending: m.pending + qty }, cmds: [] }
  PartiallyFilled(q, px)           -> { model: m with { pos: m.pos + q, avg: reprice(m.pos, m.avg, q, px), pending: m.pending - q }, cmds: [] }
  Filled(q, px)                    -> { model: m with { pos: m.pos + q, avg: reprice(m.pos, m.avg, q, px), pending: m.pending - q }, cmds: [] }
  _                                -> { model: m with { pending: 0 }, cmds: [] }   // Rejected / Canceled / Timeout : reste-à-remplir abandonné (qty exécutée DÉJÀ bookée dans pos par les fills)
}
```
- `msg` est un **`variant`** ⇒ éliminé par **`match`**, jamais par projection (`msg.q` = [ErrField]).
- Le `update` reste **pur** et rend le contrat TEA figé **`record{ model: Model, cmds: vec(Cmd,N) }`** (AP§2 ; **jamais un `Model` nu** ni une paire positionnelle) — ici `cmds: []` (le suivi de position n'émet pas). Le fill est un `msg` **journalisé**, jamais calculé (rejeu = relire le journal), exactement `OnTx`/`TxLifecycle` (§8.6.11). Le `match` traite `Submitted`/`PartiallyFilled`/`Filled` explicitement et **absorbe les trois terminaux-sans-fill** (`Rejected`/`Canceled`/`Timeout`) par le bras catch-all figé **`_ ->`** (l'idiome d'exhaustivité du gel, §4.1.2 `pattern = "_" | …`) ⇒ `update` a un **match total** (`[ErrTotalMatch]` sinon), l'app ne pend jamais.
- **Modèle de fill INCRÉMENTAL** (contrat pinné, car sans précédent figé — `TxLifecycle`/`InviteLifecycle` sont atomiques, sans état partiel) : **chaque événement de fill — `PartiallyFilled` COMME `Filled` — porte le DELTA exécuté** (`q` signé + `px`) et est **booké à `pos`/`avg` par `reprice`** (un partiel est une exécution réelle qui bouge la position réelle) ; `Filled` est le **dernier** delta (ferme l'ordre). `pending` (reste-à-remplir, `init = 0`) monte au `Submitted(qty)`, descend à chaque fill, et est **remis à 0** à tout terminal-sans-fill : la qty déjà exécutée étant **déjà dans `pos`**, un `PartiallyFilled(3) → Canceled` laisse correctement `pos = 3` (jamais 0 — pas de position perdue), et le chemin heureux `PartiallyFilled(3) → Filled(7)` donne `pos = 10` (jamais 7). Ainsi `m.pos`/`m.avg` (qui gatent l'entrée live §4 et alimentent le snapshot promu) sont exacts sous partiels **et** annulations.
- **`reprice(pos, avg, q, px)`** = mise à jour **piecewise** du prix d'entrée moyen (host-fournie, pinnée), correcte pour **tous** les fills (`q` signé) : **entrée depuis flat** (`pos==0`) → `avg = px` ; **ajout même-sens** (`sign(q)==sign(pos)`) → VWAP `(pos·avg + q·px)/(pos+q)` ; **réduction sens-opposé** (`|q| < |pos|`, strict — la clôture exacte tombe dans le cas suivant) → `avg` **inchangé** (le PnL se réalise) ; **inversion** (`sign(q)≠sign(pos)` ET `|q|>|pos|`) → `avg = px` (la position résiduelle s'ouvre au prix du fill) ; **clôture** (`pos+q==0`) → `avg` **reset à `na`**. `avg` **init = `na`**. Une VWAP naïve serait fausse en réduction (coût qui chute) et `na`-poison en clôture (`pos+q==0` ⇒ ÷0). **Partagée/pinnée** entre le plan APP et toute lecture ANALYSE (§4) ⇒ **une seule** définition, correcte.

## 4. Position-aware en analyse — own-fills via `data:source`, barres closes seules
Un indicateur position-aware (« colorer les barres en position longue ») ne peut **pas** lire `m.pos` du plan APP (pare-feu APP→ANALYSE). La voie légale : le flux de fills entre en ANALYSE comme un **`data:source` (append-only, I2)**, lu comme toute `Series` :
```
ownFills : record{ q: volume[B], px: price[B,Q], ts: time }   // data:source = bare record à champs scalaires-flux (comme series(id) §8.5a / compute §92), PAS un vec ⇒ `.q` projette. `q` = NET SIGNÉ des fills de la barre = champ AGRÉGÉ-PAR-LE-KERNEL du feed (Σ signée, exactement comme `volume`=Σ des trades ou `fp.delta`=Σ signée du footprint, orderflow §4.3) — PAS un as-of keep-last (qui rendrait le DERNIER fill, compute §217). `px` ne peut PAS être un tel agrégat par-barre fidèle (VWAP path-dépendant ⇒ avg promu, cf. §invariants).
q        = nz(ownFills.q, 0)                     // net signé des fills de la barre, 0 si aucune (na-safe)
pos      = scan(q, (p) -> p + q)                 // position, barres CLOSES — [Scan] 1-param (q courant par clôture, comme le CVD orderflow)
color bars: pos > 0                              // signal → colore les barres en position ([ColorBars] accepte signal ; `long` figé = alias decimal, pas une couleur)
```
- **Barres closes seulement** : la position de la barre **en formation** est APP/CANVAS, **inexprimable** en `plot`/`color` d'ANALYSE (cohérent avec « carnet live en CANVAS »).
- **Temps d'entrée = ARRIVÉE, pas émission** : un `Filled` entre dans le feed à son **temps d'arrivée/confirmation** (présent), lu **as-of floor-contenant** (≤ barre courante) — jamais backdaté au temps d'ordre, sinon lookahead/repaint.
- **Position ANALYSE ≠ gating d'entrée live** : le `scan(ownFills)` est **laggé barre-close + latence d'arrivée** ⇒ il **ne doit pas** gater une entrée live (`enter when … and pos==0` double-tirerait pendant le fill en vol). Le gating live utilise le `Model` APP (`m.pos`, présent) ; l'ANALYSE colore/marque les **barres closes**.
- **Une seule source de vérité — `pos` par associativité, `avg` par snapshot promu (jamais recalculé)** : la **`pos`** cumulée de l'ANALYSE (`scan(q, (p) -> p + q)`, somme pure) concorde avec `m.pos` de l'APP au bord de barre par **associativité de `+`** — somme des nets-par-barre = somme de tous les fills, **invariante à la granularité fill↔barre** (pas via `reprice`, que ce `scan` n'appelle pas). **Exact PARCE QUE `q` est le net-par-barre kernel-sommé** (déclaration ci-dessus) : une barre à ≥2 fills contribue son **net** (`+10@100` puis `−15@110` ⇒ `−5`), jamais son dernier fill (`−15`) — la parité `pos` s'effondrerait sinon. `q` est **extensif** (sommable ⇒ reconstructible barre-close), là où `avg` est **intensif/path-dépendant** ⇒ non-sommable, d'où sa promotion (ci-dessous). Même dichotomie que le figé `volume` (Σ par-barre) vs `close` (dernier). L'**`avg`**, lui, est **path-dépendant** (la réduction réalise le PnL, l'inversion re-base au prix du fill) ⇒ **NON reconstructible** depuis les own-fills agrégés barre-close : un aller-retour ou changement de signe intra-barre (`+10@100` puis `−15@110` dans une barre ⇒ APP `avg=110` par inversion, mais un `reprice` sur le net `−5` donnerait `avg=px`) divergerait silencieusement. Donc un affichage **`avg`-aware en ANALYSE lit un snapshot `avg` barre-close PROMU par l'APP** via `data:source` (append-only I2 — le chemin pare-feu déjà posé pour `OnTx`), il **ne recalcule JAMAIS `reprice`** sur les fills bruts. `reprice` reste une **seule définition pinnée partagée** (§3), mais la parité APP↔ANALYSE passe par la promotion du résultat, pas par la ré-exécution sur des entrées de granularité différente.
- **Anti-triche (portée)** : lire ses **propres** fills ferme une boucle ANALYSE→broker→ANALYSE dont les résultats (slippage, partials) dépendent de l'exécution live de l'auteur ⇒ **non re-exécutable indépendamment**. Un self-fill-fed indicator est **auteur-replay seul**, hors garantie anti-triche (même carve-out que l'order-flow auto-fourni).

## 5. Invariants préservés
- **Pare-feu** : un reçu de fill n'atteint l'ANALYSE **que** par `data:source` (append-only, I2), jamais directement ; la position live reste APP.
- **Déterminisme** : `update` pur, résultat journalisé ; `reprice` pinnée et partagée ; fills au temps d'arrivée, lus as-of.
- **Totalité** : plan APP = TEA borné (AP§1) ; `OrderLifecycle` a un **match exhaustif** (bras explicites `Submitted`/`PartiallyFilled`/`Filled` + bras catch-all `_ ->` couvrant les terminaux-sans-fill, dont le `Timeout` host-side ⇒ l'app ne pend jamais).

## 6. Phase — post-v1
Plan APP. `broker:execute` = capacité **différée réglementaire** (« LAISSÉ OUVERT » §0) — la plus lointaine du programme. Le **P&L / suivi de position** sur un feed de fills read-only est disponible dès le plan APP, avant l'exécution réelle.

## 7. Ce qui reste borné
Pas de **gestion de portefeuille massive** ni de **multi-positions** arbitraire comme non-but produit (§0) — le P&L cross-devises **est** exprimable (AC§7), mais la gestion d'un book de positions arbitraire n'est pas un but v1.

---

> **Implémentation — partage de code (à lire AVANT d'implémenter ce plan)** : [`DESIGN-flux-factorisation.md`](DESIGN-flux-factorisation.md) — carte des patterns transverses & de leurs propriétaires (slotmap → app-plane §5b · codec → net §3/§4.4 · as-of / arène / tag-algèbre / FDK §4.6.3 → lang). **Référencer un propriétaire, jamais dupliquer** (le partage relève de la correction I7, pas du DRY).
