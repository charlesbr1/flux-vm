# RAPPORT FINAL — campagne de conformité P0 #1-#6 (branche `flux-conformance-1-6`)

**Mission** (owner, 2026-07-23) : solder les orphelins de conformité P0 #1-#6 de l'audit
spec↔engine AVANT la phase-finale. Méthode : additif STRICT (0 sorte, 0 hauteur de treillis,
0 parse valide changé), décision observable = routine épinglée I7 + golden, 1 agent Opus
lecture-seule par round, finding = repro EXÉCUTÉ + dommage concret, rejeu pilote avant crédit,
mutants directionnels sur miroir, **3-CLEAN consécutifs par tranche** (correction owner).

**Verdict : les 6 tranches sont SCELLÉES** (2026-07-24). 23 commits locaux, gate final
**test:flux 2506 tests / 0 fail** (6 skip pré-existants) · tsc 0 · lint:layers 717/0.
⚠ Branche **NON poussée** (hôte git indisponible en session) et **JAMAIS mergée** — le merge
attend le GO owner explicite.

---

## 1. État par tranche

| Tranche | Item(s) | Rounds | Findings payés | Sceau (3 CLEAN) |
|---|---|---|---|---|
| **T4** durées `m`/`h` au lexer | 14 | 3 | 0 (post-impl) | 🔏 R1·R2·R3 |
| **T2** prélude plat `math.*` | 1 (+½ 18) | 7 | 4 MINOR (surfaces éditeur ×4) | 🔏 R5·R6·R7 |
| **T1** `until` de `loop` (T-K1) | 4 | 6 | 3 (1 MEDIUM récord/selectBundles) | 🔏 R4·R5·R6 |
| **T3** constLen = IDENT (§4.1.2) | 5 | 15 | 10 (1 MEDIUM fantôme re-bind, 9 LOW) | 🔏 R13·R14·R15 |
| **T6** garde clés de tri, trio A12 | 7 + 22 | 6 | 3 (couverture/span) | 🔏 R4·R5·R6 |
| **T5** formatteur (VÉRIFICATION seule) | 15 | — | 0 code (conforme) | ✅ 4 lois testées-machine |

Registre `HANDOFF-flux-docs.md` : items **1, 4, 5, 7, 14, 15, 22 → RÉSOLU** (annotés au fil,
avec l'historique en commentaire).

### Faits saillants par tranche
- **T4** : `5m`/`2h` = Dur exacts (60 000/3 600 000 ms), `d` reste Dec (C12 gelé) + hint ciblé
  aux routes durée ; 0 désync de surface (source ms unique prouvée), pack/scenePlan
  byte-identique, algèbre Dur à parité totale ; la faille de la preuve d'équivalence-boundary
  (continuation par mot-clé) prouvée pré-existante tokenizer-large, « 0 parse valide changé »
  absolu.
- **T2** : les 15 scalaires nus ≡ `math.*` (kinds, nœuds CSE, valeurs I7, messages byte) ;
  4 surfaces éditeur successivement réparées (complétions/did-you-mean → signature/hover →
  titre-de-carte/boost/detail → position VALEUR dans infer) puis clôture par l'espace
  GRAMMATICAL (toutes les positions d'Ident classées) ; bords IEEE 15×12 = 0 divergence ;
  prototype-chain défendu ; SSOT `MATH_PRELUDE_NAMES` à cascade prouvée.
- **T1** : pré-test épinglé exact (gel au 1ᵉʳ vrai, init convergé = 0 pas, max ≡ 3-args
  octet) ; état STRUCTURÉ gelé via selectBundles (bisection record du contrat) ; ceinture
  A11 décimal ; I7 byte sur les **5 moteurs** (batch/live/wasm0/wasm1/pack), sweep 270 cas ;
  optimiseur : `select(c,x,x)` jamais fusionné (preuve active) ; dossier br_if compatible
  (branch-laziness owner = le mécanisme) ; 15+ mutants.
- **T3** : la tranche la plus disputée — le fantôme du re-bind (MEDIUM) puis la famille des
  messages de cause menée à la vérité TOTALE : 6 causes (`undefined`/-1..-5), chacune son
  message VRAI, clôture PROUVÉE sur 3 axes (35 genres d'Expr énumérés-sondés · permutations
  de causes tuées · largeur 9/9 non-Number) ; chaîne runtime IDENT ≡ littéral exécutée aux
  octets sur 3 moteurs ; ~45 mutants cumulés.
- **T6** : gate applySig sur le trio catégoriel A12 (string/dir/color) côté vec — rejet à
  l'INFER avec remède nommé « ordre string = épinglé code-point (i18n §5) : passer par
  Map/Set » aux 2 routes ; prédicat DÉLIBÉRÉMENT plus étroit que cmpOrd plein (le tri
  numérique MIXTE est scellé légal par golden ; bundles → unsup pré-existant) ; pré-hunt
  exhaustif VIDE (0 golden string, 0 casse) ; tri sous crible na byte-identique ; 15 mutants.
- **T5** : les deux moitiés de l'item 15 étaient déjà mortes dans l'arbre — `test` réservé
  (`ReservedStmt`, parse-error vérifiée) et formatteur canonique avec ses 4 lois
  testées-machine (idempotence · parse-ISO §4.5 · commentaires · corpus round-trip). 0 code.

---

## 2. ⚑ FLAGS OWNER (décisions/contreseings attendus — AUCUNE action prise sans GO)

1. **na-until (T1)** : un `until` qui rend `na` EMPOISONNE l'état (select na-strict, I7 tient,
   cohérent avec `if`) — mais contredit littéralement « max sans until-vrai ⇒ ≡ 3-args
   octet-pour-octet » quand l'until référence une série na-able que le pas n'utilise pas.
   **Reco** : épingler « until na ⇒ poison » + amender la phrase du contrat (l'alternative
   « na = pas-encore-vrai » changerait l'abaissement). Zéro-testé d'ici là, EXPRÈS.
2. **T6 code d'erreur** : le DoD hypothésait `[ErrArg]` ; le gate émet **`[ErrDim]`** (le code
   du gate scellé rowKey §3.4, cohérence de fratrie). À contresigner.
3. **N2 (hors-tranche, pré-existant)** : crash binaryen (stack overflow) sur dépliage loop
   **3-args** profond SOUS MAX_NODES (~2400 nœuds < 3072) — le filet dag couvre le lowering,
   pas la compile wasm ; la forme 4-args est, elle, protégée. Candidat audit runtime.
4. **UFCS × prélude plat (design)** : DESIGN-flux-lang §4.6.3 dit « prélude PLAT + UFCS » mais
   `close.rsi(14).abs()` casse (`.abs` → ErrField) — exclusion test-gardée, symétrique
   nu≡qualifié ; l'activer = feature à 3 changements coordonnés.
5. **H1/H2/H3 (spec↔moteur, hors-tranche)** : H1 `stat.*` incomplet (12 des 16 membres listés
   §4.6.3 l.670 ErrUnbound MÊME qualifiés) · H2 `math.sign/clamp/lerp/norm` nommés l.669 mais
   absents · H3 `log(price)` licite (tag effacé, golden) vs la lettre « transcendantaux
   sans-dimension ».
6. **Duplication d'erreurs d'alias-RHS (C33)** : N usages d'un alias fautif ⇒ N diagnostics
   identiques même span (général, linéaire, sain — inflation du compteur éditeur).
7. **doc-data** : les fiches `vec.sortBy`/`topK` ne mentionnent pas la contrainte [CmpOrd] de
   la clé (pré-existant).
8. **Errata de dossier (consignés dans les messages de commit)** : ① les messages de
   `9e0dc0fa9` (+1ʳᵉ version r6) citaient « 2503/0 » — compte réel 2501 tests/0 fail ;
   ② le hunk T1 « l'until rend » a été livré dans `56f2136c4` (T3) et crédité à tort à
   `4dc2d10a7` (T1-R2) — code correct, attribution fausse, pas de réécriture d'historique.
9. **Pré-existants divers consignés** (candidats audits futurs, PAS des torts de tranche) :
   morph/replay-`over` sans checkDurSpan (accepte `over close`) · message canvas-durée sur Dec
   (« nombre nu ») · sqrt ne halve pas la dimension px · `decimal(IDENT)` non-foldé (message
   « CONST exigés » trompeur) · idents unicode → parse-error à message VIDE (lexer ASCII) ·
   asymétrie n=0 (vec admet 0, containers exigent >0) · vec.fill/window = fold d'EXPRESSION
   (sur-ensemble sain ; la formule [VecFill] « comme §4.1.2 » est un raccourci) · boundary
   tokenizer par continuation de mot-clé (`5mwith`, toutes unités, équivalent-inerte) ·
   ops Map/Set string hors-tranche v1 au lowering (le remède T6 est conceptuel) · asymétrie
   quantity table-rejetée/vec-admise (VOULUE, documentée §18.8).
10. **A14 (rappel)** : l'annexe owner 11 items + le ledger §1.17-§1.26 du sceau A14
    (journal HANDOFF-flux-analyse-completion.md, section SCEAU) attendent le contreseing.

11. **✅ CONTRESIGNÉ (2026-07-25) « ok pour converged il faut durcir » — FAIT, `c24e2bcb8`.**
    `fin.impliedVol*.converged` testait le seul résidu (loi S9 r2) : un appariement de PRIX,
    muet là où vega passe sous la résolution f64. Sur 7180 contrats, **1367 feux verts
    portaient une σ fausse** (pire cas σ = 3.10 pour σ_vrai = 0.05, 61×) et 553 rendaient une
    σ non-finie. Le durcissement conjoint l'INCERTITUDE EN σ — `|résidu| + ulp(V) < 1e-6·vega`,
    invariante d'échelle de prix — et borne l'itéré à `[1e-9, 1e9]` (le plafond jumeau du
    plancher A8). **Le drapeau porte désormais une garantie ÉNONÇABLE : `converged = 1` ⇒ σ
    déterminée à mieux que 1e-6** — vérifié non circulairement, l'erreur σ MAXIMALE parmi les
    3086 feux verts vaut 2.55e-7. Faux verts 1367 → 0 · σ non-finies 553 → 0 · UN seul vrai
    vert perdu sur 3087 · goldens byte-identiques 9/9 · `maxIter` inchangé · 5 moteurs mism=0.
    La loi S9 r2 reste le PREMIER membre de la conjonction : le changement ne peut faire passer
    un vert au rouge, jamais l'inverse. Spec amendée [R16] ; 4 mutants tués.

### ⚑ CONTRESEINGS OWNER (2026-07-24, session phase-finale) — verdicts par flag

1. **CONTRESIGNÉ « ok SOTA choice »** : na-until ⇒ POISON épinglé (un seul modèle na Kleene ;
   opt-out utilisateur = `nz(cond, 0.0)` explicite). Contrat amendé + banc §7 (même session).
2. **CONTRESIGNÉ « ok »** : ErrDim T6 conservé (cohérence de fratrie rowKey).
3. **CONTRESIGNÉ « ok » → RÉSOLU** : N2 fermé aux 3 routes (R6 main-dag · R7 corps λ ·
   R8 préambule invariant), bancs §6/§6b/§6c + 7 mutants + preuve de charge R10.
4. **GO FEATURE** « il faut tout inclure » : UFCS complet (infer + lowering + éditeur) —
   tranche dédiée planifiée (batch C).
5. **TRAITÉ** : prompt de coordination livré à l'agent flux-compute (H1/H2 = sa surface,
   H3 = amender la spec, disciplines I7/meas/units-closure §3 imposées).
6. **CONTRESIGNÉ « ok améliore »** : dédup des diagnostics identiques (implémenté même session).
7. **CONTRESIGNÉ « ok SOTA »** : fiches doc-data [CmpOrd] (implémenté même session).
8. **CONTRESIGNÉ « ok »** : errata pris en acte.
9. **GO TOTAL** « il faut tout faire, chaque item ultrathink SOTA » : les 10 pré-existants
   §2.9 → batch B planifié (le j quantity vec/table reste VOULU-documenté, gravure seule).
10. **CONTRESIGNÉ « ok »** : annexe A14 (11 items) + ledger §1.17-§1.26 acceptés.
    **+ flag R4** (where/mask/update) : **GO TOTAL** « on fait tout » — selectors exemptés du
    mur (structurel) + writers gatés au join elWrite sur l'axe meas (même session).

---

## 3. Chiffres de campagne

- **37 rounds adversariaux** (T4:3 · T2:7 · T1:6 · T3:15 · T6:6), 1 agent Opus lecture-seule
  par round, chaque verdict REJOUÉ avant crédit (pilote), chaque fix re-gaté suite complète.
- **20 findings payés** (2 MEDIUM, 18 MINOR/LOW) — tous fermés par construction (invariant →
  énumération d'espace → clôture prouvée), jamais par simple rustine.
- **~90 mutants directionnels** tirés sur miroirs rsync (tués, ou équivalence PROUVÉE par
  inatteignabilité/énumération — jamais « survivant inexpliqué »).
- **3 clôtures par PREUVE** : espace grammatical des positions d'Ident (T2) · partition des
  35 genres d'Expr (T3) · frontière du prédicat trio depuis cmpOrd/isScalar (T6).
- 23 commits (5 implémentations + 15 fixes/verrous de rounds + hygiène), découpage par
  tranche (1 erratum d'attribution consigné, cf. flag 8).

## 4. Reprise / prochaines étapes

**État au 2026-07-25** — les gestes 1 et 2 de la version précédente de cette section sont
CONSOMMÉS : le double-push est le flow ratifié permanent (GO owner, exercé à chaque commit),
et l'owner a donné le GO merge vers `wyckoff-game-draft`. Les deux réfs avancent ensemble.

1. **PHASE-FINALE en cours, streak 0/3.** Le round 16 a payé 2 findings de l'agent (F1 : BS/IV
   aveugles au tag d'actif ; F2 : aide de signature menteuse) plus le durcissement de
   `converged` (flag 11, contresigné). Il faut **trois rounds CLEAN consécutifs sur l'état
   final** avant de pouvoir demander la clôture. Historique complet : section « PHASE-FINALE »
   à la fin de `HANDOFF-flux-analyse-completion.md` — c'est LA référence d'arbitrage.
2. **Flags §2 restants** : les items 1-10 sont contresignés ; le 11 est fait. Rien n'attend
   l'owner à ce jour.
3. **Après la clôture** : rapport final + demande de GO, puis la **tranche STRINGS** (GO déjà
   donné : « ok tu peux le faire après, ultrathink best efficient SOTA »), dont le design est
   consigné dans la mémoire projet.

⚠ **Ordre du protocole, une faute déjà commise** : le trunk bouge vite (p7/GPU). À chaque
merge, vérifier `git diff --name-only ORIG_HEAD HEAD | grep ^src/flux/` — s'il y a des fichiers,
**re-gater AVANT de pousser**, pas après.
