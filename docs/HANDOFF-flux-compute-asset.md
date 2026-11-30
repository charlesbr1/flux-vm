# HANDOFF — Flux : pilier CALCUL (revue en cours) + raffinement ASSET/DEVISE (en design) + retombées RÉSEAU/DISPLAY

> Reprise à froid. Programme de design Flux **3 piliers** (réseau · calcul · affichage), additif au gel P0 du master `DESIGN-flux-lang.md`. Travail **directement sur `wyckoff-game-draft`** (le worktree `m0trading-game-draft` ; l'utilisateur a autorisé le direct, pas de worktree séparé pour ce travail). Commits ciblés ; jamais de push/déploiement sans demande.

## ✅✅ RAFFINEMENT ASSET/DEVISE — INTÉGRATION COMPLÈTE (2026-06-23)

Le raffinement (modèle `(B,Q)` + `fx` + venue + `money[Q]`) est **CONVERGÉ (asset doc 3/3) + APPLIQUÉ + REVU sur les 5 piliers** : **lang** (gel, **3/3 strict** A15·A16·A17) · **compute** (gel, 3/3 strict) · **app §6.5** (`money[Q]≡decimal pv[Q]`, app-R1 propre) · **net §6.2** (`AssetProducer.meta` enrichi + clause `toSource` `fx[quote/base]`, net-R1 propre, **ÉDITÉ EN DERNIER**) · **display** (3 coutures §6.4 RÉSERVÉES + A9 forward-ref). **Bug fx voie-2** (estampillage net inversé `fx[base/quote]`) débusqué par la revue **A14** (panel migration-Pine) + corrigé `fx[quote/base]` (voie-1==voie-2, tag==donnée). Les **2 amendements signés** (`[CmpOrd]`/`[Affine]`) appliqués proprement (framing de provenance HORS du corps gel — vit en asset doc seulement). Tracker complet = `.scratch_review/REVIEW-flux-asset-2026-06-22.md`. Commits clés : lang `dfa153d5`/`33d5a526`, compute `7fcb1adc`/`563e4814`, fx-fix `8713159d`, app `c42ed522`, net `f8da62be`.
**RESTE (follow-ups, non-bloquants)** : **#5** boucle compute R9→ (revue GÉNÉRALE résiduelle ; tags `price[B,Q]` désormais intégrés+vérifiés) · **#7** `GUIDE-flux-compute.md` · **#8** CONSOLIDATION (réécrire net+asset-currency+compute en docs NEUFS clean-spec premier-jet 0-amend — **GATE convergence ATTEINT**) + items #8 (raccourcis `money pv[Q]`/`P²[⊤actif]`, abstract/§1 « famille FX »).

## État des pièces

| Pièce | Fichier | État |
|---|---|---|
| Master (GEL P0) | `docs/DESIGN-flux-lang.md` | FIGÉ — ne pas rouvrir sauf raffinement A9 ci-dessous (sur OK explicite user) |
| Plan APP | `docs/DESIGN-flux-app-plane.md` | référence |
| **Réseau** | `docs/DESIGN-flux-net.md` + `docs/GUIDE-flux-net.md` | ✅ **durci 3/3 propres** (boucle 17 rounds, tracker `.scratch_review/REVIEW-flux-net-2026-06-22.md`). **À RE-TOUCHER + re-revoir** quand le raffinement asset/devise atterrit (meta `AssetProducer` gagne base/quote/venue/kind ; codecs décodent `price[B,Q]`). |
| **Calcul** | `docs/DESIGN-flux-compute.md` (≈460 l.) | ⏸ **REVUE EN PAUSE à streak 0/3** après R8. Tracker = `.scratch_review/REVIEW-flux-compute-2026-06-22.md`. Pausé EXPRÈS : le raffinement asset va changer les tags `price[B,Q]` du doc ⇒ finir la boucle maintenant = gâchis. |
| **Asset/devise** | `docs/DESIGN-flux-asset-currency.md` | ✅✅ **DURCI + CONVERGÉ 3/3 (R10·R11·R12 propres, 12 rondes, tracker `.scratch_review/REVIEW-flux-asset-2026-06-22.md`)**. Facette fx-money 74→SOLIDE. **OK USER EXPLICITE 2026-06-22** : modèle (B,Q)/fx/venue approuvé **+ les 2 AMENDEMENTS SIGNÉS du gel approuvés (GATE)** : (1) `[CmpOrd]` reçoit une clause-tag (cross-actif/cross-Q `<` : `signal`→`[ErrDim]`) ; (2) `[Affine]` reçoit la clause-tag de `±` (combinaison affine cross-devise → `[ErrDim]`). Bénins (0 golden ne les pin) mais = vrais changements de verdict gelé, au-delà d'A9. **→ APPLIQUER les éditions lang→compute→app→net (net en dernier), INTÉGRÉES PROPREMENT (clean-spec, pas de framing « amendé » dans le corps lang ; traçabilité ici)** ; éditions exactes = asset §6.1 + les 2 amendements. |
| **Affichage** | `docs/DESIGN-flux-display.md` | 🧑‍💻 **autre agent** ; snippet asset/devise déjà transmis (cf. §Display ci-dessous). |
| Guide calcul | `docs/GUIDE-flux-compute.md` | ⏳ **À ÉCRIRE** (marqué « (à venir) » dans l'en-tête du doc calcul) — guide d'auteur user-facing de toute la surface d'API ; à faire APRÈS convergence du doc calcul (user l'a demandé). |

## Boucle de revue CALCUL — où elle en est

Convergence des défauts réels : **R1=9 → R2=3 → R3=2 → R4=3 → R5=1 → R6=1 → R7=0 (PROPRE, streak 1/3) → R8=3 (reset streak 0/3)**.
Commits : atelier `fe9e5587` · R1 `666ca1bb` · R2 `5b875b00` · R3 `77568866` · R4 `f0816d66` · R5 `b00847d9` · R6 `43a8b9e3` · R7 `f8949215` · R8 `9af88e53`.

**R8 (dernier, fixes APPLIQUÉS+committés)** : 1 BLOCKER (groupBy au débordement : (α)hash gardait les G premières-arrivées vs (β)trié les G plus petites → ensembles-survivants divergents → byte-id cassé ; fix = survivant CANONIQUE = G clés les plus petites dans les 2, (α)=top-G-par-clé borné) · 1 important (`app sheetApp` §7 matchait sans déclarer `variant Msg` → ajouté) · 1 minor (§6 disait `price[A]×price[B]=[ErrDim]` — FAUX : le gel L137 dit que `×` ÉLARGIT vers `⊤actif`, la sûreté cross-actif est `±`-seule ; corrigé).

**REPRENDRE = lancer R9** (boucle vers 3 propres consécutives). ✅ Le raffinement asset est désormais **APPLIQUÉ + VÉRIFIÉ** dans le doc compute (tags `price[B,Q]`, via les 17 revues d'intégration A1-A17 toutes propres sur compute) ⇒ R9 reprend sur le doc À JOUR. NB : le doc compute a déjà été massivement revu via l'intégration ; R9→ = la revue GÉNÉRALE **résiduelle** (les aspects hors-tags ; convergence probablement rapide).

### Comment compter le streak (RÈGLE — la synthèse l'a déjà mécompté une fois)
Une ronde est **PROPRE** ssi la synthèse rend `passed:true` (0 issue réelle après dedup/drop). **Reset à 0 dès qu'une ronde a ≥1 issue.** Besoin de **3 PROPRES CONSÉCUTIVES**. (R5/R6 avaient 1 issue chacune = PAS propres ; R7 = la 1ʳᵉ propre.)

## Raffinement ASSET/DEVISE — la décision + le modèle

**Problème (user)** : le tag d'actif est un `[id]` opaque unique (ex. `[BTC]`) qui **conflate** base (BTC) + devise de cotation (USD/EUR/USDT — la vraie UNITÉ d'un prix) + venue/source (notre indice, Coinbase, Binance, une app exchange Flux).
**Décision user** : **raffiner A9 → tag structuré** (option « recommandé ») + **atelier de design d'abord** (avant d'éditer le cœur gelé).

**Modèle endossé (additif)** : 2 tags string-keyés orthogonaux + venue=méta + règle FX.
- **base `[B]`** (BTC, AAPL) sur price/level/volume ; **quote `(Q)`** (USD, EUR) sur price/level/pv = **dimension porteuse du prix**. `price[B,Q]`. Défaut mono = `price[primary, baseccy]` ⇒ **rétro-compatible**.
- `±` : (B,Q) IDENTIQUES sinon `[ErrDim]` (attrape mixage actif ET devise). `÷` même-Q → `ratio` (GARDE le gel). `÷` même-B Q≠ → `fx[Q1/Q2]` (ratio tagué). `×` règle FX : `price[B,Q1]×fx[Q2/Q1]→price[B,Q2]`, `price[B,Q]×volume[B]→pv[Q]` ; `×` sans match → élargit `⊤`.
- venue/source = `AssetProducer.meta` (base/quote/venue/kind=index|venue), PAS un tag dimensionnel ; tag venue OPT-IN pour l'arbitrage strict. `fx`/`money` = `ratio`/`pv` tagués (0 sorte neuve).
- Strictement ADDITIF : 0 grammaire, 0 sorte, 0 hauteur de treillis ; gel `±`/`÷` préservé ; 84 kernels tag-transparents ; mono backward-compat.

**Propagation cross-pilier (ce que l'atelier conçoit)** : lang §8.5/§3.2.8 A9 (tag+règles+FX, source) · net `AssetProducer.meta` (base/quote/venue/kind) + codecs décodent `price[B,Q]` · calcul en hérite (covar/sum cross-devise → `[ErrDim]` sauf conversion) · display = scope futur (axe étiqueté devise, panes multi-devise/venue, formatage `money[Q]`, légende base/quote/venue + index-vs-venue) · plan APP `money[Q]` (mineur).

### Asset/devise — POST-ATELIER (le doc EST écrit, draft-0, à revoir)
9 sections : §1 thèse · §2 modèle kind/tag · §3 règles ±/×/÷ + arête FX · §4 venue/source · §5 backward-compat + 84-kernels (preuve) · §6 propagation cross-pilier · §7 SOTA + killers · §8 ne-rouvre-pas-le-gel · §9 questions ouvertes. Scores facettes : core-tag 86 · **fx-money 74/holds:false (le PLUS FAIBLE — à durcir en priorité)** · venue 84 · net-prop 84 · compute-display-app 80 · **kernel-backcompat 91 (additivité prouvée)** · sota 82.

**Décisions résolues (load-bearing — respecter en revue/application)** :
- **Plafond « 3 tags » du gel (§3.2.2 L135)** : le tag structuré est **UN n-uplet de coordonnées plates SUR l'axe d'actif** (base, quote[, place opt-in]), PAS de nouveaux axes ⇒ ne dépasse pas le plafond. (Contrainte clé d'additivité.)
- **Désignation = clé string allowlistée** (`series(id)`) — **PAS d'argument `quote:`** (args nommés gelés → catégorie-error) ni **`@venue`** (surchargerait le `@` d'horloge = blocker).
- `÷` : table 2×2 — **3 cellules gardent `→ratio` gelé byte-id** ; seule **même-B / Q≠ → nouvelle arête `fx[Q1/Q2]`**. Cross-rate `price[B1/B2]` **REJETÉ** (non-additif, inutile).
- `fx` = `ratio` taggé-paire ; `money` = `pv` taggé ; **0 sorte neuve**. `pv[Q]` **droppe la base** (intentionnel). `fx` naît du `÷` ou d'un `kind:Fx` (pas de `fxRate()`).
- **`×` FX-conv** : `price[B,Q1]×fx[Q2/Q1]→price[B,Q2]` + (ajouté par l'AUTHOR, était open-q) `pv[Q1]×fx[Q2/Q1]→pv[Q2]` ; unification de paire au `×`. **`Q` s'élargit au `⊔`** (obligatoire, sinon le fallback covar-sur-prix-bruts de KILLER #4 casse).
- **Venue** : `meta` par défaut (composable en indice composite) ; **tag-place OPT-IN = 4ᵉ composante du n-uplet, OFF par défaut** ; absence = **sentinelle concrète `@composite`** (PAS `⊤venue`) ; index-vs-venue via `meta.kind=Index|Venue|Fx` ; « BTC seul » → `price[primary, baseccy]`. `pinVenue` = champ **RÉSERVÉ-INERTE** côté net v1.
- **Comparaisons** (`[CmpOrd]`/`[CmpEq]`) **gatées sur l'IDENTITÉ** (tag identique), pas le join.

**Éditions par-pilier (à appliquer APRÈS OK user, ordre lang→calcul→app→net)** :
- **lang** (cœur) : §3.2.1 clôture (énum du n-uplet) · §3.2.2(iii) réécrite (tops par-composante, arêtes ±/÷/× FX) · §3.2.2(B) comparaisons (clause-tag gouverne) · A9 §3.2.8 · §8.5(a/c) · §4.6.4 énumération.
- **net** : §7.3 record enrichi (base/quote/venue/kind/id/pinVenue) + clause d'estampillage `toSource` + clé de cache + `pinVenue` inerte ; **ne touche PAS les 5 verbes/codecs/NetSpec/GrantNet** ; **éditer EN DERNIER**.
- **compute** : §3.5 tag-d'agrégat (la phrase substantielle) · §3.6 jointures · §6 table monétaire + arêtes FX · KILLER #1 ; **`[ColLift]` = 0 changement**.
- **display-futur** : réserver **3 coutures** (axe-unité lit `Q` · `fmt.price` à param quote pinné · avertissement devise-mixte) ; 0 sorte/canal/espace neuf.
- **app** : `money[Q]≡decimal pv[Q]` · `Pos` taggé · somme blotter multi-devise → `[ErrDim]` · frontière f64 inchangée · split devise-de-cotation vs devise-de-règlement.

**Questions ouvertes (§9)** : granularité venue (ISO 10383 opérateur vs segment) · quotes crypto hors ISO 4217 (clé string, pas d'énum clos) · extensibilité `kind` (Spot/Perp) · **ordre d'atterrissage (lang d'abord, net en dernier)** · port serveur de la résolution d'identité pour l'anti-triche I7.

**Flags AUTHOR à trancher en revue** : (a) l'arête `pv[Q1]×fx→pv[Q2]` ajoutée au §3.4 (était open-q #4) — garder ou rebasculer en question ouverte ; (b) `[WarnScale]` adouci en « avertissement devise-mixte » descriptif (pas de token d'erreur neuf au catalogue lang) — promouvoir en token nommé seulement si on l'ajoute au lang.

## Display — snippet déjà donné à l'agent display
L'agent display doit : axe de prix par (B,Q) étiqueté de la devise Q ; formatage `pv[Q]`/`money[Q]` par-devise (JPY 0/USD 2/BTC 8, decimal-aware) ; panes multi-devise/venue ; légende = identité structurée (« BTC/USD · Coinbase », « BTC indice ») + distinction index-vs-venue (`kind`) ; overlays cross-actif/fx avec leur propre échelle/label ; **pare-feu : lit le tag, ne l'écrit jamais** ; cross-ref `DESIGN-flux-asset-currency.md` (display = consommateur aval, ne redéfinit pas le tag).

## ORDRE DE REPRISE
1. **Lire `docs/DESIGN-flux-asset-currency.md`** (écrit, 444 l.) + le bloc « POST-ATELIER » ci-dessous (décisions résolues, éditions par-pilier, questions ouvertes, flags AUTHOR).
2. **REVOIR le doc asset** (boucle adversariale, 6 lentilles + synthèse, `model:'opus'`, → 3 propres consécutives) pour **durcir le DESIGN AVANT tout edit du cœur** — priorité à la facette `fx-conversion-money` (74/holds:false). C'est le « atelier-puis-durcir-avant-d'éditer-le-gel » voulu par l'user.
3. **Présenter à l'user + OK EXPLICITE** avant d'éditer le **cœur gelé** (lang §3.2.1/§3.2.2/§3.2.8 A9/§4.6.4/§8.5).
4. **Appliquer** dans l'ordre d'atterrissage **lang d'abord → calcul → app → net EN DERNIER** ; bake le scope display (cf. éditions par-pilier ci-dessous).
5. **Revoir les changements appliqués** (boucle → 3 propres) sur lang/calcul.
6. **Reprendre/finir la boucle calcul** (R9→) à 3 propres consécutives, avec les tags `price[B,Q]`.
7. **Re-toucher + re-revoir le RÉSEAU** (meta base/quote/venue/kind/pinVenue, estampillage `toSource`) — le net est déjà 3/3, donc retouche + re-revue.
8. **Écrire `GUIDE-flux-compute.md`** (guide d'auteur de toute la surface API) après convergence calcul.
9. **CONSOLIDER les 3 docs en PRODUITS FINIS « premier jet »** (directive user 2026-06-22 ; étend [[feedback-clean-spec-not-annotated]]) — une fois les 3 propres atteintes ET les éditions du gel atterries ET les 3 piliers convergés : réécrire `DESIGN-flux-net.md`, `DESIGN-flux-asset-currency.md`, `DESIGN-flux-compute.md` **sans aucun langage d'amendement** (« RAFFINE A9 », « AMENDEMENT signé », « édition du gel », « était inexprimable mais maintenant », « 0 verdict changé »), **sans trace de passes de revue** (R1/R2/R3), **sans ledger d'audit « ce qui ne rouvre pas le gel »**. On présente le DESIGN tel qu'il est, lisible d'un trait, comme produit du premier jet. La traçabilité (passes, défauts, décisions) reste **ici/dans les trackers `.scratch_review/`**, jamais dans le corps des specs.

> **Note**: rien n'est déployé/push ; tout sur `wyckoff-game-draft`. Éditer le **cœur gelé** uniquement après l'OK explicite de l'étape 3.
> **⚠️ DIRECTIVE CONSOLIDATION (user 2026-06-22)** : les docs `net` / `asset-currency` / `compute` doivent finir **comme des documents NEUFS, sans amends, comme produits du premier jet** — voir l'étape 9. NE PAS livrer une spec finale qui se lit comme un journal de durcissement.

## Machinerie de la boucle de revue (réutiliser tel quel)
Workflow par round = `parallel(6 lentilles)` puis 1 `synthesis`, tous `model:'opus'`, design-only.
- Lentilles : `substrate-fit` · `totality` · `dimensional` · `execution-perf` · `numeric-domain-sheet` · `coherence-cleanspec`.
- `LENS_SCHEMA = {lens, passed, issues:[{severity:blocker|important|minor, title, location, direction}]}` ; `SYNTH_SCHEMA = {passed, notes, issues:[…]}`.
- COMMON du round = (a) les contraintes du gel (ci-dessous) + (b) « VÉRIFIE les fixes du round précédent » + (c) passe fraîche + (d) liste SETTLED (ne pas re-litiger). Test décisif d'une issue = « ferait-elle échouer lex/parse/typecheck d'un exemple, contredit-elle le substrat, casse-t-elle totalité/byte-id/dimensionnel ? sinon NON-issue ».
- Après chaque round : appliquer fixes → **grep-vérifier** → logger le tracker → **commit** → round suivant. Varier l'angle sur les rondes finales (œil neuf).
- **Gotchas Workflow** : PAS de backtick dans le script JS ; prompts en chaînes double-quote (apostrophes OK, pas de double-quote interne) ; `model:'opus'` sur CHAQUE agent ; pas de `Date.now`/`Math.random`.

## Invariants du gel que les lentilles vérifient (checklist)
- **Additif** : 0 grammaire/symbole neuf, 0 hauteur de treillis. `Table`/`Col`=alias de record/vec, `Mat`=sorte plate (`[MatLit]`). Règles déclarées finies-par-famille : `[ColLift]` (incl. comparaison/égalité-catégorielle/logique), `[MatLit]`, **règles de rôle au coin sans-dim** (`osc÷osc→ratio`, `osc×osc→num`), `stdev→δ(α)`. Routines I7 NOUVELLES déclarées : `erf`/`normCdf` + hachage entier.
- **Grammaire/lexique** : têtes de λ-valeur en **parenForm** `(x)->` ; **0 mot réservé** (set lang §4.1.1 L340 : def plot mark fill alert assert color bars input as with for in if then else let not and or na true false on group repeat spawn burst emit rate tween flash bounce pulse shake set when every hover click drag enter exit move wheel dot circle ring rect square triangle poly line path text image svg sparkline backdrop column morph over focus replay from view scene representation transform render reduce liveReduce updateLastUnit persistKey tool barExtent priceExtent variant record app match capabilities init update subs contributes test) en slot IDENT/`.member` ; **0 construct interdit utilisé** (`|>`/`filter`/`flatMap`/`Result`/`Ok`/`Err`/`zip`/`unfold`/`prepend`/`append`) ; durées **s/ms** seulement ; **chaque identifiant grounde** (frozen / verbe §3 / def §5-6 nommée / helper abaissé / routine pinnée déclarée) — classe récurrente « used-as-if-frozen » (col→gt/eq→erf→reg→rollOls, toutes fermées).
- **Totalité** : cap de sortie STATIQUE `≤ N_max` par verbe (sinon `[ErrTotal]`) ; sélection = MASQUE length-préservant + `count` (jamais `filter`) ; itérations bornées `loop(max,…)` ; débordement = politique NOMMÉE T4 (`Reject`/`Bucket`/`Truncate`) ; **groupBy au débordement = survivant canonique** (G clés les plus petites, identique dans les 2 abaissements).
- **Byte-id (I6/I7)** : f64 scalaire, **0 SIMD / 0 réassociation FP** ; ordre de réduction épinglé sur la **valeur de clé** (groupes/dict) + le **rang de ligne** (intra-groupe) ; tri/médiane par routine d'ordre-sur-na épinglée ; det-math + `erf`/`normCdf` déclarés.
- **Dimensionnel** : kinds per-op = catalogue gelé §4.2 ; cross-actif `±`→`[ErrDim]`, `÷`→`ratio`, **`×` ÉLARGIT vers `⊤actif`** (PAS `[ErrDim]`) ; `sum→α`, `stdev→δ(α)`, `count→osc(0,N)` ; beta via `returns` (osc→num→ratio).
- **Pare-feu/pureté** : table/matrice/feuille ne touchent ni réseau ni état d'app ⇒ omni-plan ; seul non-det = hasard, seedé ou `[ErrFirewall]`.

## LEÇONS (durables, coûteuses)
- **3 propres CONSÉCUTIVES = non négociable** : un panel frais attrape ce que N rondes ont manqué (net R13 a lexé `5m` après un R12 « propre » ; calcul R8 a trouvé le blocker groupBy après R7 propre).
- **Mes propres fixes ré-engendrent la classe** : R4-C a créé `rollOls` dangling ; R5/R6 ont enchaîné 3 rondes sur la MÊME ligne KILLER #4 (reg→rollOls-dangling→cross-asset-×). **Vérifier CHAQUE fix contre le substrat gelé COMPLET** (incl. l'algèbre de tags), pas juste la dimension.
- **LIRE le gel MOI-MÊME** : le reviewer R6 a mal lu « cross-asset × → [ErrDim] » ; le gel (L137) dit l'inverse (× élargit vers ⊤actif). Ne pas se fier à la paraphrase d'un agent — vérifier la ligne du lang.
- **La synthèse peut mécompter le streak** : compter soi-même (clean = passed:true, reset sur toute issue, 3 d'affilée).
