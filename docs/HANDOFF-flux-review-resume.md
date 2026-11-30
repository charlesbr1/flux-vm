# HANDOFF — Reprise de la revue 2-streak, PLAN PAR PLAN (game-draft)

> But de la reprise : re-passer la boucle **fix→review adversarial jusqu'à 2 passes CLEAN consécutives**, mais **une spec à la fois** (plus profond/focalisé qu'une revue collective). Le programme a déjà passé une revue **21-passes / 2-streak COLLECTIVE** (tous specs ensemble) — journal complet dans `REVIEW-flux-gap-closure.md` §1–§27. Cette reprise re-verrouille **chaque plan individuellement**.

## État (branche `wyckoff-game-draft`, worktree `<worktree>/m0trading-game-draft`)
- **Specs + méta mergés** : `15d82424` (4 specs additives + HANDOFF + REVIEW, fichiers neufs sans conflit).
- **Figé amendé** : `20d3f893` (2 décisions owner dans `DESIGN-flux-lang.md` — voir plus bas).
- **Local, NON poussé.** WIP untracked de l'owner (16 fichiers : images/harness/brand) à **préserver** (jamais commité).
- Aussi présent sur `flux-lang` (merge `f46416b9`) ; branche `flux-gap-closure` supprimée (mergée).

## Les plans à revoir (plan par plan, dans cet ordre)
1. **`DESIGN-flux-orderflow.md`** — order-flow/footprint/DOM + info-clock (`volumeBar/dollarBar/tickBar/imbalanceBar/trade`) + kinds `book`/`footprint` (`vec<record>`) + aggressor-v1 + per-trade réactif (§14). *Le plus complexe.* — **✅✅ streak 2/2, boucle CLOSE (0 fix ; trace REVIEW §28.1).**
2. **`DESIGN-flux-screener.md`** — screener borné : sorte `Universe[N]` (C31), ops keyées-par-identité `.top/.screen/.count`, keyFn `(k) ->`. — **✅✅ streak 2/2, boucle CLOSE (4 correctifs : disposition na-de-VALEUR, garde-résultat, grounding skolem, conjonction `classable` ; trace REVIEW §28.2).**
3. **`DESIGN-flux-asset-dynamic.md`** — `withAsset` (élim. existentielle, skolem), devise en param pinné, peg USDT (`÷ fx`). — **✅✅ streak 2/2, boucle CLOSE (3 correctifs : 1 MAJ soundness `FV(Mat)` anti-échappement + 2 MED monomorphisation-couverture [défaut∈quotesFor, produit cartésien] ; trace REVIEW §28.3).**
4. **`DESIGN-flux-execution-intent.md`** — `broker:execute`, position en plan APP (`OnFill`/`OrderLifecycle`/`reprice`), own-fills via `data:source`. — **✅✅ streak 2/2, boucle CLOSE (5 correctifs : 1 HIGH partiels-perte-de-position + 1 MAJ parité-pos-sans-producteur-du-net-par-barre + 2 MED [avg-divergence SSOT, or-pattern hors-grammaire] + 1 éditorial l.56 ; 9 passes ; 1 false-positive scan réfuté via le CVD gelé ; trace REVIEW §28.4).**

---

## ✅ PROGRAMME PAR-PLAN COMPLET — Plans 1-4 tous verrouillés streak 2/2 (2026-07-05)
Les 4 plans additifs ont re-passé la boucle fix→review individuelle jusqu'à 2 passes both-CLEAN consécutives, chacun commité sur `wyckoff-game-draft` (sans push, WIP untracked intact). Total : **12 correctifs** au-delà des 21 passes collectives (Plan 1 : 0 · Plan 2 : 4 · Plan 3 : 3 · Plan 4 : 5). Traçabilité complète : `REVIEW-flux-gap-closure.md` §28.1–§28.4. Les 4 docs FIGÉS jamais modifiés.

**Amendements figés (déjà vérifiés, re-check léger optionnel)** — `DESIGN-flux-lang.md` §C31 : « figée P0 » → **registre host-scellé amendable par sign-off owner daté** (modèle IANA), Journal #1 = `Universe[N]` (sign-off 2026-07-04). §4.1.2 l.481 : coquille `vec.map(v, x -> …)` → `(x) -> …`.

## Protocole (par spec)
- **Boucle** : fix→review jusqu'à **2 passes CLEAN consécutives** (both-clean = fermeture ET adversarial à ZERO FINDINGS sur la même passe).
- **2 relecteurs par passe** (agents parallèles, `general-purpose`) :
  - **(A) fermeture/typage** : vérifie les fixes de la passe précédente + trace CHAQUE exemple bout-en-bout contre les règles figées ; grep les stragglers.
  - **(B) adversarial bar-HAUT** : traque tout défaut qu'un implémenteur devrait *sans ambiguïté* corriger ; **déclare `ZERO FINDINGS — CLEAN` si propre** — interdiction de fabriquer un nitpick, de ré-ouvrir un trade-off assumé, ou de buter sur une incohérence du *figé*.
- **Clean-spec (impératif)** : **0 annotation de revue dans les specs** ; la traçabilité vit dans `REVIEW-flux-gap-closure.md` (ajouter une section par plan) + ce handoff.
- **Vérifier contre les 4 docs FIGÉS** (tous dans le worktree) : `DESIGN-flux-lang.md`, `DESIGN-flux-compute.md`, `DESIGN-flux-asset-currency.md`, `DESIGN-flux-app-plane.md`.
- **Git** : commiter chaque plan verrouillé sur `wyckoff-game-draft`, **sans pousser**, **sans toucher le WIP untracked**.
- Relances infra : un agent qui renvoie vide/garbage (skills reminder, <10 s, 0 tool-use) a échoué — le relancer.

## Angles de conformité DURS (leçons des 21 passes — vérifier EN PRIORITÉ par spec)
1. **`->` a 5 lectures** (lambda / `on EV ->` / **paire-tween `a->b`** / bras `match` / `for X in COLL { … }`). Tête-lambda = **parenForm `(x)`** — un `x` **bare** est une VALEUR (paire-tween), pas un binder. Sucre mono-arg = **placeholder `_`** (`vec.map(_ * 1.1)` ≡ `vec.map((x) -> x*1.1)`, contourne la flèche). Multi/zéro-param exigent les parens.
2. **na-réduction (le filon le plus productif — 1 bloquant, 3 rounds)** : `vec.sum`/`fold`/`avg` **PROPAGENT `na`** (compute §376, A8 : seuls `max/min/highest/lowest/nz` absorbent). Un `vec<record>` brut à tombstones (slotmap) ⇒ **jamais de `.map(…).sum()` script-side** ; les agrégats-somme des kinds host (`footprint`/`book`) sont des **CHAMPS KERNEL** (`fp.delta`, `bk.bidVol`/`askVol` = projections). **Pas de lift `vec<record>`→Table** (`dropNa`/`agg` sont Table-only) ⇒ un agrégat custom exige un champ kernel de plus.
3. **`data:source` = bare `record` de champs scalaires-flux** (compute §92), PAS un `vec` ni `Series(…)` (car `Series(T)=vec(T,N)`) ⇒ `ownFills.q` projette ssi `ownFills : record{…}`.
4. **`scan` = 1-param** `(prev)`, valeur courante par **clôture** (`scan(seed, (p) -> p + x)`). Jamais 2-param.
5. **`update` TEA rend `record{model, cmds}`** à CHAQUE bras (app-plane §2), jamais un `Model` nu ; `cmds:[]` = `vec(Cmd,0)`.
6. **Idents piégeux** (ressemblent à une valeur, résolvent en TYPE figé) : `up`/`down`/`mix` = **couleurs** (flux-color) ; `long` = alias **`decimal`** ; un `dir` se compare à **`+1`/`0`/`-1`** (A6), jamais à `up`/`down`.
7. **`topK` na-safe** (clés `na` triées en DERNIER, stable-par-slot, §4.6.3) ; **index hors-borne = `na`** (borné). `poc = fp.levels.topK(1,…)[0].price` OK.
8. **Notation de type** : alias en **parens** `Series(T)`/`Book(D)`/`Footprint(N)` ; `vec<κ>[n]`/`Universe[N]` = **métalangue** de longueur. Un `Foo[Type]` (crochets) = « liste de Type », JAMAIS une application d'alias.
9. **`withAsset`** : skolem sur le **RÉSULTAT** (`series(k):price[α,β]`), pas sur `k:string` ; anti-échappement `α,β ∉ FV(κ)∪FV(Γ)` (récurse dans vec/record/variant) ; provenance de `k` = analyse (littéral|input|data:source), jamais présentation.
10. **Alias C33 (0 sorte)** : `AssetKey`/`AssetTag`/`QuoteKey ≜ string`. **`Universe` = la SEULE sorte neuve** (C31 amendée, sign-off 2026-07-04).
11. **Grammaire `input`** : `input(inputDefault, metaArg…)` avec `inputDefault = literal|IDENT|listLit` et `metaArg = IDENT ":" strLit` ; **jamais `input(call(...))`**. Meta-head `currency` = allowlist sémantique (0 grammaire).
12. **Accounting ①–⑥ des touches au gel** (aucune cachée derrière « 0 X ») : ① sorte `Universe`/C31 · ② production grammaire `withAsset` (façon `matchExpr`, mot réservé dès-v1 façon `test`) · ③ membres de tables fermées (`closedByGuard`→[Src], `OnFill`→Sub, `currency`→meta-head input) · ④ relâche I5 · ⑤ règles typage/binding (`@` compute-on-clock 4ᵉ chemin, `[WithAsset]`, provenance-keyée→skolem, monomorphisation N-way, binder d'événement `on trade(t)`) · ⑥ roadmap inchangée.
13. **Littéraux dimensionnés** : bare + coercition contextuelle (`abs(delta) > 500` : `500:lit → volume[B]`) ; durées `DUR = s`/`ms` (pas de `min`) ; **pas de suffixe `.vol`** ; `1e6` = NUMBER.
14. **`reprice` (exec §3)** : partition 5-cas complète+disjointe (flat / same-sign-VWAP / opposite-reduce `|q|<|pos|` strict / flip `|q|>|pos|` / close `pos+q==0` → `avg=na`). Garde de réduction **stricte `<`**.

## Prompt de reprise (à coller dans une nouvelle session, cwd = game-draft)

Reprends la revue 2-streak des specs Flux, PLAN PAR PLAN, sur la branche wyckoff-game-draft.
Lis d'abord ce fichier en entier : docs/HANDOFF-flux-review-resume.md (état, protocole, angles durs, liste des plans). Lis aussi REVIEW-flux-gap-closure.md pour le contexte des 21 passes déjà faites.
Puis lance la boucle 2-streak sur le PLAN 1 = docs/DESIGN-flux-orderflow.md :
 - 2 relecteurs adversariaux parallèles par passe (A: fermeture/typage bout-en-bout ; B: adversarial bar-HAUT qui déclare ZERO FINDINGS si propre), contre les 4 docs figés (DESIGN-flux-lang / -compute / -asset-currency / -app-plane) ;
 - fix→review jusqu'à 2 passes CLEAN consécutives (both-clean) ;
 - clean-spec : 0 annotation dans la spec, traçabilité dans REVIEW-flux-gap-closure.md (nouvelle section « revue plan-par-plan ») ;
 - attaque en priorité les 14 angles durs du handoff.
Quand le plan 1 est 2-streak, commite-le sur wyckoff-game-draft (sans pousser, sans toucher le WIP untracked), puis enchaîne plan 2 (screener), 3 (asset-dynamic), 4 (execution-intent).
