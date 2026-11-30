# HANDOFF — Flux : programme de clôture des gaps (index)

> Point d'entrée du programme additif qui referme les gaps identifiés vs kScript. **Tout est ADDITIF au gel P0, chaque touche assumée** (aucune cachée derrière un « 0 X »), **par catégorie** :
> - **① Treillis §3.2.1/§3.2.2 : intact** (0 hauteur/structure neuve) — **+1 sorte** host-opaque plate sous ⊤ : `Universe` (façon `variant`/`ui` du plan APP, lang §3.2.1 ; join/meet = ⊤/⊥) — table C31 **figée P0** → **sign-off owner ACCORDÉ (2026-07-04)**, `Universe` amende C31, **à porter dans `DESIGN-flux-lang.md` (C31) au merge**.
> - **② Grammaire §4.1 : +1 production additive** — `withAsset` (mot réservé **gelé dès v1** — anti-shadowing, patron `test` ; production livrée post-v1 — + forme `withAsset(k){…} else …`, **façon `[Match]`/`matchExpr`** ; le `else` n'existant que dans `ifExpr`) ; sinon inchangée.
> - **③ Membres de tables fermées (0 sorte neuve)** — +1 `[Src]` `closedByGuard` (sorte `signal` **existante**) ; +1 `Sub` (plan APP) `OnFill` **via le mécanisme host-extension `OnX(args,C)` sanctionné** (précédents `OnWallet`/`OnTx`) ; +1 **meta-head `input`** `currency` (allowlist figée `{title,group,tooltip,inline}` §4.1.2 → +`currency` ; sémantique, `metaArg` réutilisé, 0 grammaire).
> - **④ Invariant I5 relâché** (1→N horloges/série ; order-flow §6, preuve de causalité jointe déchargée).
> - **⑤ Règles de typage/binding additives** (0 surface neuve) : `@` compute-on-clock (**4ᵉ chemin `@`** vs les 3 figés §8.1), `[WithAsset]` (§3.2.3), **provenance keyée → skolem** (screener §3 / order-flow §2.4, dérogation à §8.5c pour les clés d'univers), monomorphisation N-way d'enum, **binder de payload d'événement** `on trade(t)`/`on bookEvent(e)` (order-flow §14, post-v1).
> - **⑥ Roadmap §12 : inchangée.**
>
> Aucune touche cachée comme « 0 sorte / 0 grammaire ».
>
> **Branche** : `flux-gap-closure` (worktree isolé, basé `flux-lang`) — à revoir puis merger dans `flux-lang`.

---

## 1. Les documents du programme
| Spec | Couvre |
|---|---|
| [`DESIGN-flux-orderflow.md`](DESIGN-flux-orderflow.md) | Order flow / footprint / DOM + horloge d'information + **per-trade réactif** (§14) |
| [`DESIGN-flux-screener.md`](DESIGN-flux-screener.md) | Screener borné (map-reduce hôte keyé par identité) |
| [`DESIGN-flux-asset-dynamic.md`](DESIGN-flux-asset-dynamic.md) | Tag dynamique `withAsset` + devise-param + peg USDT |
| [`DESIGN-flux-execution-intent.md`](DESIGN-flux-execution-intent.md) | Intention d'exécution / suivi de position (plan APP) |
| [`REVIEW-flux-gap-closure.md`](REVIEW-flux-gap-closure.md) | Journal de revue (passe 1) — les 38 findings, sévérité, thèmes systémiques |

## 2. Triage des 9 « défauts » (revue vs kScript)
- **1 faux-défaut** — arbitrage cross-venue : déjà au plan (`pinVenue` opt-in, AC§4.5).
- **6 corrigibles-additifs** — order flow/bid-ask, screener, `withAsset`, devise-param, peg USDT, positions : **couverts par les 4 specs**.
- **2 garanties (à ne pas corriger)** — symboles bornés (totalité ; borne = capacité **const-foldée, dynamiquement remplie** par l'hôte — cohérent avec `screener §2`) et devise ambiante (déterminisme ; forme utilisable = paramètre pinné).
- **1 retiré** — `pv[B,Q]` : casserait les sommes de portefeuille (AC§7) ; le base-drop est correct.

## 3. Décisions order-flow (D1–D5)
- **D1** volume-frontière = whole-event crossing ; giant-bar `≥` pas `=` + diagnostic d'overshoot.
- **D2** classification = `aggressor-v1` pinnée (feed-side → quote-rule → tick-rule ; graine `0`/prior-journal + `unkVol`), lot det-math.
- **D3** `imbalanceBar` θ fixe v1 + garde bornée (`maxTrades`/`maxElapsed`) ; adaptatif post-v1.
- **D4** `book` depth 20 (≤200) ; footprint cap 512 (≤1024) ; débordement = coalesce pinnée + `fp.coalesced` exposé au script.
- **D5** footprint (trades seuls) avant le carnet L2.

## 4. Le keystone & le séquencement (on est à P3 = Canvas, §12)
**§8.1 — le lowering du resample causal `@`** est le goulot partagé : il gate le MTF, le cross-series (§8.5, → screener + `withAsset` + devise + peg) **et** l'horloge d'information (→ order flow + per-trade). Une part — le re-bucketiseur `renko/pnf/range` (§8.1 « À CRÉER ») — est déjà planifiée en P5.

**Ordre de valeur/effort :**
1. **P3→P4→P5** (v1) — P5 crée le re-bucketiseur ⇒ **order-flow tier-tôt (info-bars) quasi-gratuit**.
2. **§8.1 clock lowering** — meilleur investissement suivant (débloque multi-actifs et order-flow).
3. **§8.5 multi-actifs** → cross-venue, devise-param, `withAsset`, peg USDT.
4. **Lowering itérateurs en ANALYSE + `universe()` keyé** → screener.
5. **Donnée order-flow brute (§8.6) + `kernel:footprint` + journal plateforme + relâche I5** → footprint/CVD exacts + **per-trade réactif (§14)**.
6. **Plan APP** → suivi de position ; **`broker:execute`** = exécution réelle (le plus loin, réglementaire).

**Meilleur ratio valeur/effort = order flow** : le gap le plus douloureux commercialement partage sa fondation (le re-bucketiseur) avec le travail P5 déjà prévu ; le per-trade réactif (§14) ferme ~95 % du créneau L7.

## 5. Ce que le programme NE ferme PAS (et ne doit pas)
Restent permanents par thèse : symboles **illimités**, **« aucune limite de calcul »** (l'algo non-borné inventif = kernel hôte, jamais UGC), **latence HFT colocalisée** (partagée avec kScript), **syntaxe Pine familière** (paradigme choisi). Les fermer = devenir kScript = perdre la raison d'être. Le programme ferme les **5 gaps-chantier**, pas les **4 gaps-thèse**.

## 6. Statut de revue
**Passe 1 close** (4 relecteurs indépendants : invariants · cohérence spec figée · implémentabilité · critique adversariale). 43 findings bruts → 38 distincts → **résolus dans les 4 specs**. Détail = `REVIEW-flux-gap-closure.md` ; suivi = task-list (#1–13). **4 thèmes systémiques** dégagés et traités : (S1) tout ce qui alimente I6/I7 pinné dans le lot det-math ; (S2) le déterminisme live-feed est anti-triche seulement sur **journal plateforme-de-confiance** ; (S3) l'état stateful sur keyset qui churn est keyé par **identité** ; (S4) le typage existentiel `withAsset` complété (liaison record + anti-échappement + provenance + narrowing).

## 7. Réserve d'implémentation
Le §10 orderflow (intégration engine-core / registry / représentation à 6 hooks) s'appuie sur les affirmations des docs figés — à **confirmer contre le code `chart-render/`** en session d'implémentation (hooks marqués « À CRÉER » en P5).
