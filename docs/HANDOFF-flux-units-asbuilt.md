# HANDOFF — Flux A14 `meas[u]` as-built : décisions dérivées & piste de revue

> Foyer de traçabilité de l'implémentation units (`flux/lang/units.ts` + amendements
> kinds/infer/dag) contre le plan SCELLÉ [`DESIGN-flux-units.md`](DESIGN-flux-units.md)
> (2-CLEAN, lang §3.2.8 A14). Le spec reste propre ; CE fichier porte les pourquoi.
> ## ✅ **A14 CLOS — 2026-07-25.**
> **Les « À CONTRESIGNER » du §1 sont SIGNÉS** (owner, 2026-07-17 : les 16 décisions dérivées,
> KEEP×16 après revue SOTA). Deux contreseings de plus le **2026-07-25** : l'entrée de `meas`
> au catalogue fmt (fermé aux noms ARBITRAIRES par le ruling 2026-07-16, mais **extensible par
> amendement gouverné** — portée désormais gravée dans `canvas.ts`), et l'amendement §8 Q1.
> Le plan est **CLOSED** (voir l'en-tête de [`DESIGN-flux-units.md`](DESIGN-flux-units.md)) :
> §8 est statué à 6/7, seule **Q6** (Design A) reste ouverte sur déclencheur produit.
> Ce fichier reste la **SSOT des pourquoi** et l'as-built de référence — y compris la
> **frontière NOMMÉE** du readout crosshair (§5), qui appartient au pilier display.

## 0. Architecture as-built (les 3 étages)

- **`units.ts` (SSOT, pur T0)** — catalogue clos `units-v1` (35 symboles, 6 familles),
  rationnels BigInt exacts (facteurs définitionnels : `in = 254/10⁴ m`, `lb = 45359237/10⁵ g`,
  °C `(1, 5463/20)`, °F `(5/9, 45967/180)`), algèbre de composition (collision→canonique,
  normalisation temps inconditionnelle quand les deux maps composent, re-entry delta),
  `measToUnit` dual par le bit, `measPureTimeNet`, `parseUnitMap`, `measScaleTag`,
  `measProductLeg`. Le treillis (kinds) lit les `.tag`, l'inférence lit les `.fold`/`.rat*`
  — jamais deux dérivations d'une même règle.
- **Folds décidés PAR SITE à l'inférence** — l'inférence re-synthétise chaque corps de def
  par site d'appel : c'est la SEULE passe qui connaît le tag au bon moment (`nodes` garde la
  dernière instanciation — inutilisable pour une valeur). `InferResult.measFolds` est clé
  par chemin-de-CallExpr (`measKeyOf`) ; l'abaissement pousse les MÊMES objets CallExpr et
  relit chaque fold exact.
- **Valeur = nœuds DAG const-arithmétiques ordinaires** — la routine épinglée
  `y = (x·n [+a]) / d` (unaire) et la **forme FUSIONNÉE** des ×/÷ (multiplicateurs entiers
  par-opérande + UNE division de résultat, merges en BigInt exact, conversion Number
  correctly-rounded UNE fois) s'abaissent en `bin`/`const` existants ⇒ interpréteur ≡ WASM
  byte-identique PAR CONSTRUCTION (gate I7 à chaque compile), CSE/const-fold/A13/mutation
  gratuits, **0 op runtime neuf, 0 changement wasm.ts/interp.ts**.

## 1. Décisions dérivées — À CONTRESIGNER (chacune forcée, documentée au site de code)

1. **`%` sur un POINT affine → `[ErrDim]`** (`infer.ts` combineBinary). Le reste lit le zéro
   arbitraire de l'échelle (`77 °F % 30` ≠ image de `25 °C % …`) — la classe `abs`/`sign`/
   `sum` du §4. Deltas/linéaires mêmes-tags → `δ` (légaux). **`%` est ABSENT du ledger §7**
   — décision dérivée du principe zéro-arbitraire énoncé.
2. **Exclusion de POINT étendue à la classe divise-par-niveau** : le ledger scelle
   `roc`/`returns` ; le MÊME rationale (« they divide by the level ») force `trix`,
   `coppock`, `kst` (roc embarqué), `historicalVolatility` (log-returns), `ulcerIndex`
   (drawdown/hh), `bbw` (largeur/middle), **`mcginleyDynamic`** (`(x/md)⁴` structurel).
3. **Classe GRAINE-CONSTANTE — SCINDÉE (A14-R1, revue adversariale)** : une récurrence amorcée
   sur une constante fait diverger un POINT °C vs °F pendant le transitoire (la constante lit le
   zéro arbitraire). MAIS la magnitude de la graine tranche le sort des unités LINÉAIRES :
   - **carry = 0** (`iirhalf`, `fisherv`) : 0 covarie avec toute échelle (0 m = 0 km) → **POINT
     refusé, delta/linéaire LÉGAUX** (`MEAS_POINT_SEED`, point-only).
   - **seed ≠ 0** (`kdjs` seed-50) : le 50 est lu dans l'unité de l'entrée ⇒ `toUnit(kdjs(xₘ), km)
     ≠ kdjs(x_km)` (~1000× off pendant le transitoire) — NON-covariant PARTOUT → **gate TOUTE
     mesure** (linéaire/delta/point), `MEAS_NONZERO_SEED`. ⚠ L'as-built initial disait « linéaires
     légaux » pour toute la classe — FAUX pour seed≠0 (le tag `meas[m]` mentait ; revue R1, fix au
     gate avant la branche point). La promesse « the bug is untypable » est ainsi RÉTABLIE.
   Audit MÉCANIQUE complet de la table α (voir §3) + sweep métamorphique covariance des 20 familles
   tag-préservantes (R1 : seul kdjs non-covariant, les 19 autres exacts).
4. **`meas op quantity → ⊤` (±, ×, ÷)** (`kinds.ts`). L'arête n'est PAS énumérée par units
   §2 (± exige l'unité identique ou un lit ; les co-opérandes ×/÷ sanctionnés sont
   ratio/osc/num-NU/lit) ⇒ le défaut-⊤ de §3.2.0 (« toute règle (B) indéfinie ⇒ ⊤ »).
   Ferme aussi la fuite du bit POINT par le canal d'absorption quantity. Le ⊔ (treillis)
   élargit toujours `meas ⊔ quantity = quantity` pour les linéaires/deltas (A9 : la sûreté
   vient de l'algèbre, pas du join) — le POINT seul est ⊤ au join (carve-out §4).
5. **La table lit pinnée AU NIVEAU KINDS aussi** (`kinds.ts` addClass) : `lit − point → delta`
   vit dans la table (B), pas seulement dans la route Σλ de l'inférence — §4.6.4 énumère au
   niveau kinds, les deux couches doivent rendre la même cellule (matrice épinglée).
6. **Σλ durci opérationnalisé en PENDING** : une combinaison Σλ∉{0,1} synthétise
   `quantity` + `measAffine{λ, échelle}` (rescuable par lit-×/÷ et ±-même-échelle SEULEMENT,
   miroir du mécanisme prix) ; TOUTE autre consommation — bind, plot, sinks, joins de
   branches (if/nz/scan/match), éléments de liste, champs de record, positions α, cmp, %,
   ×/÷ non-λ — durcit en `[ErrDim]` (jamais le quantity+WARN des prix). `measAffine` est
   PRÉSERVÉ à travers `[Delay]`/`[At]` (un pending retardé reste la même combinaison —
   `(a+b)[1]/2` se normalise ; sans préservation il fuirait en quantity silencieux).
   Conséquence assumée : le midpoint s'écrit EN LIGNE (`(a+b)/2`) — un bind intermédiaire
   du pending est la « bare-sum » que le golden §7 rejette.
7. **K et le λ** : le K-POINT nu sous ×/÷ prend TOUJOURS le carve-out produit (décret du
   golden `tempK(300)×2 → meas[K·delta]`) — y compris `0.3·tempK(a)` ; un PENDING d'échelle
   K (issu d'un ± de points K) se λ-rescale comme °C (`(tempK+tempK)/2 → K·point`).
   **Asymétrie de spelling assumée** : lerp-K (`0.3a+0.7b`) → `K·delta` valé identiquement
   (offset 0 — re-point explicite gratuit, §4) là où le lerp °C → point. Les deux décrets
   scellés (carve-out ×2 ∧ « lerp types as point ») sont incompatibles sur K ; le carve-out
   gagne sur le terme-produit, la λ-route sur la forme ±.
8. **`in` (pouce) → nom de CODE `inch`** : `in` est un token RÉSERVÉ de la grammaire
   (compréhensions `for s in v`) — `unit.in(5)`/`toUnit(x, in)` ne PARSENT pas. Le précédent
   nom≠affichage du plan (°C→`C`) s'applique : code `inch`, affichage « in », alias string
   `unit:"in"`. 0 grammaire.
9. **Forme FUSIONNÉE des folds ×/÷** : le plan exige l'exactitude (« carries the ×3600
   exactly ») que la forme naïve par-opérande ne peut pas livrer (`2/(1/3600)` arrondit) —
   `÷` ⇒ `(a·nL·dR)/(b·nR·dL)`, `×` ⇒ `((a·nL)·(b·nR))/(dL·dR)`, merges d'entiers en
   BigInt, UNE conversion correctly-rounded par constante émise, la division arrondit UNE
   fois. C'est la réalisation épinglée de « the same fold toUnit uses » au produit.
10. **Jambe temps = facteur 1 dans la tranche P2** : une durée VAUT des secondes f64
    (`time − time[1]`) — le backing int64-ns A10 (quantize half-even, hors-portée→na)
    changera le facteur épinglé de la jambe, rien d'autre.
11. **FLUXC_VERSION non bumpé** : byte-identité prouvée pour toute source pré-A14 (fast-path
    `measFolds.size===0`), la clé de cache inclut le programId, les programmes units n'ont
    jamais eu d'entrées de cache. Le commentaire épinglé de `units.ts` impose le bump aux
    évolutions FUTURES du catalogue/routine (elles changeraient les octets d'une même source).
12. **Constructeur : l'opérande déjà taggé est REFUSÉ** (`unit.m(unit.km(1))` → ErrArg,
    jamais de re-tag silencieux) ; kinds financiers refusés (les axes A9/A10 restent chez
    eux) ; les symboles temps n'ont AUCUN constructeur ; les symboles affines n'ont pas de
    constructeur NU (duaux `tempC`/`tempCDelta`/…).
13. **Borne de TOTALITÉ des exposants `MEAS_EXP_MAX = 12`** (§3.2.7-classe — le design §2 dit
    « exposants entiers » sans borne ; la borne est un ajout additif forcé par la totalité).
    `ratPow(factor, exp)` itère `|exp|` fois — un exposant non borné (parse `km⁹⁹⁹⁹⁹⁹·m`,
    une collision force le `ratPow`, ou `pow(x, 1e15)`) pendrait le compilateur. **UN point
    d'étranglement structurel : la garde D'ENTRÉE de `measCompose`** (refuse un tag d'entrée
    hors borne AVANT tout `ratPow`), plus la garde de RÉSULTAT (croissance `m¹²×m¹²→m²⁴`) et
    les bornes des producteurs (`measScaleTag`/`measToUnit`/`parseUnitMap` route par
    measCompose). L'INVARIANT « tout tag vivant a `|exp| ≤ 12` » est TOTAL. Le sentinel
    `EXP_OVERFLOW_TAG` → `measResultKind` le mappe sur ⊤ [ErrDim]. 12 = généreux (`m⁴`
    hypervolume est le max physique réel ; `pow(area, 6) = m¹²` reste admis).
14. **`toUnit` garde l'invariant au passage CROSS-SYMBOLE** (finding passe-2) : `L⁵` (raw 5,
    tag légal) → `m¹⁵` dépasserait la borne (l'exposant est multiplié par le rapport de
    puissances de famille, ×3 pour L) ⇒ refusé (`'overflow'` → ErrArg). Sans ça, `m³⁶`
    pouvait exister transitoirement (borné, mais hors invariant). **Précision R25** :
    l'invariant enforcé est « exposant de SYMBOLE ≤ 12 » — un tag DÉRIVÉ à canonique
    hors-borne (`pow(mL, 7)` = mL⁷, canonique m²¹) peut EXISTER mais est un CUL-DE-SAC
    gaté : sa valeur brute est correcte, et TOUTE canonicalisation/composition/expansion
    (valueIn, ×, pow) est refusée par les 3 gardes ; `ratPow` itère toujours ≤ 12 fois
    (0 DoS). Le « canonique ≤ 12 » littéral ne vaut qu'aux passages toUnit/compose.
15. **Deux régimes de fold, la byte-identité (I7) INCONDITIONNELLE** (finding review-2) : le
    fold `Number(BigInt)` est **EXACT** pour toute conversion RÉALISTE (facteur power-1, et
    composites jusqu'à la **puissance 3** — `mi³ = 201168³ = 8.14e15 < 2^53 ; longueur/aire/
    volume**). Aux puissances **absurdes** (`mi⁴⁺`, `km⁶` — facteur > 2^53) `Number(BigInt)`
    arrondit demi-pair (ECMA-262, déterministe) : le fold cède gracieusement à l'exactitude
    f64. **I7 tient À TOUTE puissance** (les deux moteurs relisent LE MÊME const arrondi —
    l'arrondi est PARTAGÉ, jamais divergent) ; l'exactitude-rationnelle est le seul régime
    qui cède, et seulement hors du domaine physique. Le commentaire d'en-tête de `units.ts`
    (qui sur-promettait « exacts < 2^53 tout le v1 ») est corrigé.
16. **Récepteurs de namespace un-shadowables** : `unit`/`meas`/`toUnit` sont interceptés
    comme namespaces AVANT le lookup d'environnement (le précédent `math`/`stat`) — un
    `unit = 5` ne casse jamais `unit.m(3)`. Le sucre est structurellement robuste.
17. **(campagne R3) `meas[·point] ≤ num` = `[ErrDim]` + quick-fix valueIn aux routes de
    coercition GÉNÉRIQUES** (checkAgainst / applySig `kind:` / charge de variant / champ
    `with` — helper `errPointAtBareNum`, UNE source de vérité). Le CODE est pinné par le
    texte scellé §2 (« so `meas[°C·point] ≤ num` = `[ErrDim]` ») — l'impl servait l'ErrArg
    générique et le harnais épinglait la divergence. Delta/linéaire gardent le WARN ≤lossy ;
    un point à une demande NON-num garde le rejet générique de l'appelant.
18. **(campagne R6/R7/R8) Le strip meas→num aux positions ORDINALES est BRUYANT ;
    l'ADMISSION R79-Z2 est INCHANGÉE** : WarnLossy meas-seul (« l'ordinal lit la valeur
    BRUTE — toUnit changerait la valeur lue ») aux sites index-READ v[i]/gather/mat.at/
    dscale, aux handlers conteneurs deque.at + 4 handles tree (`ordinalArgGate` — où le
    POINT gate désormais, l'invariant « le point gate à tout site num » rétabli), et aux
    cases applySig ordIdx (setAt/update) + count (topK) — le mur famille-pinnée-
    dimensionnelle ne couvre que les receveurs DIMENSIONNÉS. Le DÉCIMAL reste à sa
    ceinture A11 souveraine (« convertir avec toFloat », sceau collections). Admissions
    meas silencieuses RESTANTES = le pending px UNTAGGED (privilège R72) ; l'ex-exception
    get/has/getOr est CLOSE côté MEAS par §1.22 (l'axe ASSET y reste benign-read R96).
19. **(campagne R4/R9) Le POINT n'entre dans AUCUNE arithmétique mat ; les pendings
    GÈLENT au slot scalaire** : produits via wrappers stricts `mulKindStrict`/
    `divKindStrict` (un kind-produit à bit point = TOUJOURS le cas différé du contrat
    privé kinds↔route-λ → ⊤) aux 18 sites non-λ ; réducteurs/décompositions via
    `matPointElGate` (trace R≥2 — R=1 = identité, point LÉGAL Σλ=1 — norm/lu/chol/qr/
    eigSym) ; les sélections flip/at PRÉSERVENT (aucune arithmétique) ;
    `freezePendingErr` au scalaire de mat.scale (pendings meas et px-taggé ; px untagged
    = privilège R72, cohérence prouvée contre les surfaces R75).
20. **(campagne R9/R10) « sans-dimension » = l'axe units AUSSI** : fft (`!el.meas`) et les
    10 classifieurs faits-main de la famille calcul (dist.erf/normCdf/normPdf ·
    opt.bisect/newton/minScalar/gradDesc · fin.sharpe/sortino/cvar + blackScholes-t/r/σ +
    impliedVol · geom.* scalaires · layout weights/frame · scène isStyleScalar/repeat/
    burst/poly-n) excluent le kind meas (`k==='num' && !k.meas`) — les kinds meas SONT
    k='num' (la leçon-axes). `fin.volatility` reste ADMISE par design (famille stdev :
    δ(el) ride — m→meas[m], point→°C·delta).
21. **(campagne R11) chol HALVE la map d'unités** : la branche num-meas de `sqrtElKind`
    route par `measScaleTag(·, 0.5)` — le miroir EXACT du hook scalaire sqrt, re-entry
    delta HÉRITÉE (chol(°C²)→°C·delta ≡ math.sqrt(°C²)) ; exposants IMPAIRS → l'ErrDim
    « exposants PAIRS » du caller (√m refusé, la parité que math.sqrt scellé exige).
22. **(campagne R14 — le tir de sceau) Les lecteurs d'appartenance-par-égalité gatent
    l'axe MEAS de la clé** : `get`/`getOr`/`has` (Map) et `Set.has` décident `[CmpEq]` —
    le gate est `measCmpGateOk` (le SSOT du scalaire `==`/cmp : identité map+bit, lit
    adopte, one-sided), posé AVANT le `joinInto`. Sans lui, la clé 3 km MATCHAIT l'entrée
    3 m au runtime (lookup sur la valeur brute — la collision que §2 interdit : « safety
    never rests on the ⊔-widening path ») pendant que les 9 verbes-frères (remove/update/
    floorKey/ceilKey/range/rangeDesc/intersect/diff/subset) gataient déjà la même décision.
    L'axe ASSET des lectures reste benign-read (R96 SOUVERAIN — le gate n'a aucune jambe
    asset) ; le quick-fix est `toUnit` (la sonde convertie est légale).
23. **(⚖ ruling owner 2026-07-23) UNION-DÉDUP = GATE sur l'axe MEAS** : le dédup de
    `Set.union` est une décision `[CmpEq]` (le ruling R109 « dédup=gate » des tables,
    appliqué au merge de sets) — gate `measCmpGateOk` posé AVANT le join des clés. La
    preuve MÉTAMORPHIQUE l'exigeait : {m:2000, m:500} ∪ {km:2} = 3 éléments quand le
    jumeau ≡-mesure toUnit(km(2), m) = 2 — le dédup décidait sur la valeur BRUTE
    cross-unité (la maladie R14 sur l'op de merge). L'axe ASSET d'union garde son widen
    R100 (0 jambe asset au gate) ; add/insert restent l'échappatoire de CONSTRUCTION
    (un set hétérogène se bâtit délibérément) ; l'union hétérogène VOULUE s'écrit
    EXPLICITEMENT (toUnit / meas.value). L'algèbre Set est désormais UNIFORME sur l'axe
    meas : union/intersect/diff/subset gatent tous.
24. **(campagne R20 — le 3ᵉ tir de sceau payé) Le gate meas des lecteurs/union est
    STRUCTUREL** : `measCmpGateOk` était SHALLOW (meas scalaire top-level) — une clé
    record/vec imbriquant un meas rendait `undefined` des deux côtés ⇒ 0 gate ⇒ le widen
    champ→num laissait le dédup BRUT décider ({u:m2000}∪{u:km2} métamorphique-divergent,
    fausse présence/absence has/getOr) pendant que les frères DEEP (intersect/diff/subset/
    remove/update via cmpEq→leafEq) gataient déjà l'imbriqué. Fix : `measKeyGateOkDeep`
    (kinds) — le MIROIR meas-seul de la récursion de cmpEq (champs par NOM, vec par
    élément, variant par ctor+payload ; divergence de FORME → true, jugée par join/
    needForm) — aux 4 sites shallow (get/getOr/has-Map+Set/Set.union). Les §1.22/§1.23
    valent donc RÉCURSIVEMENT (clés structurelles comprises). Le POINT imbriqué restait
    incidemment attrapé (carve-out ErrRepr du bit) ; linéaire/composite/delta imbriqués
    sont le trou fermé ici. La leçon-axes (R116/R117) appliquée à nos propres fixes.
25. **(campagne R27) Le kind d'accumulateur des fold-λ est au POINT-FIXE — détecteur, pas
    changeur de sémantique** : le fold-family typait l'acc au kind du SEED (une passe) ;
    un seed LIT launderait la classe SUM sur des POINTS affines (lit+point Σλ=1 légal un
    pas, acc devient point à l'itération 1 ⇒ Σλ=n au runtime — le dommage R26 par λ au
    lieu du verbe intégré ; 14 routes des 3 populations). As-built : `foldAccFixpoint`
    (infer, SSOT aux 8 sites — kernel scan/stateful, foldAgg, route accJoin
    fold/loop/vec.fold/vec.scan, scanDown/DownBatch, Deque.fold, Map/Set.fold) — passe 0
    = loi une-passe HISTORIQUE (byte-identique pour tout programme légal) ; montée
    meas-POINT silencieuse ⇒ sonde (re-frappe du pas à acc:=jb, diags capturés-jetés,
    idiome tree.fold) ; sonde qui erre OU PEND (le ± point+point fabrique un pending
    différé, il ne pousse pas de diagnostic) ⇒ re-frappe en clair, pending figé ErrDim.
    JAMAIS sondé : l'axe px (souverain WarnAffine A9), les containers (clés-marqueurs
    enseignées une-shot, [CmpEq] au re-type est un artefact), tout join qui PARLE (warn
    R41 d'effacement = loi une-passe). tree.fold/scanUp hors-classe (pas de slot seed).
    Banc §6 (15 routes + frontières + jumeau °F + ancre I7) ; mutants M-NOFIXPOINT /
    M-OVERSTRICT / M-PENDBLIND. **(campagne R28) La 15ᵉ route est l'ANAMORPHISME** :
    `Tree.unfold` re-nourrit son pas par les kid-seeds — l'énumération se fait par le
    SLOT (λ recevant sa propre sortie antérieure), pas par le nom de famille. As-built
    unfold : le re-nourrissage est une décision d'ÉGALITÉ — SSOT `measKeyGateOkDeep`
    (identité map+bit, lit adopte, one-sided gate, récursif, 0 jambe asset) ; adoption
    MEAS-gagnante ⇒ re-frappe HONNÊTE du pas au seed réconcilié (el vrai ; les figements
    R94 émettent Σλ=n en clair — pas de sonde jetée : on ne retourne jamais à la loi
    passe-0 sur l'axe meas) + gate de STABILITÉ meas-seul (re-feed multiplicatif m→m²
    rejeté). px/asset jamais re-frappés (el périmé côté px = territoire A9, borderline
    au sceau). Mutants M-XFAM-GATE / M-STALE-EL / M-STAB. **(campagne R30) Le
    déclencheur des DEUX détecteurs est POSITIONNEL** (`measGainedDeepK` : « une position
    du join a gagné ce que la même position du seed n'avait pas » — record par nom, vec
    par élément, variant par ctor+payload, divergence de forme = conservateur « gagné ») :
    la comparaison whole-kind laissait un frère point DECOY du seed record masquer le
    champ lit-seedé qui somme ({sum: 0.0, last: tempC(0)} re-ouvrait la classe SUM,
    jumeaux 7/12/17 vs 24.78/47.56, 5 moteurs d'accord). La récursion d'EXISTENCE n'est
    pas le traitement structurel d'une COMPARAISON — miroir de measKeyGateOkDeep au
    niveau des préconditions. Mutant M-WHOLEKIND.

26. **(campagne R31) Le slot VALEUR des verbes d'écriture vec JOINT l'élément** (`elWrite`
    dans la Sig : setAt/update/push — le ret du λ pour update) : écrire ≡ CONSTRUIRE,
    l'el rendu est le join LITTÉRAL (adoption lit, widen linéaire §2 — m dans km strippe
    honnêtement vers num, plus de tag menteur —, point-⊤ nommé §1.4 + conseil
    toUnit/meas.value). Le ret verbatim mistaggait (°F écrit dans un vec °C lu 212 au
    lieu de 100 ; ×1000 m/km ; 5 moteurs d'accord, 0 diagnostic) pendant que TOUS les
    frères gataient (littéral/with/Deque.pushBack/Map.insert) — R79-Z2 n'avait fermé que
    le slot INDEX. Carve-outs souverains : DEC (R7) et BUNDLE (S1d) restent infer-clean
    (belt notBundle du lowering, loi deux-tiers) — le hook juge le SCALAIRE×SCALAIRE
    seul (l'axe meas est scalaire par nature). px : widen quantity miroir du littéral
    (le scalar same-actif R113b du littéral n'est pas répliqué — jambe A9, borderline).
    Mutant M-NOWRITE.

## 2. Non-applicables propres (rien à faire, actés)

- `variance`/`covar`/`ewmVar`/`ewmStd`/`ewmCov` : ABSENTS du catalogue as-built — leurs
  δ-pins (compute §3.5 + l'extension EW du plan) s'appliqueront à leur arrivée.
- `sign` : absent de `math.*` as-built — `abs` couvre la classe zéro-lecteur.
- Coexistence `metric[id]` : A15 RÉSERVÉ-INERTE — les règles par-axe s'arment avec lui.
- Suffixes littéraux (`5km`) : Q4 différé (0 lexer aujourd'hui, décision scellée).
- meas `decimal` : v1 f64-only (`input(1.5d, unit:…)` → ErrInput avec le message re-quantize
  A11 — post-v1).
- Codec-declared units : la couture codec (net) n'existe pas dans la tranche P2 ; le MÊME
  prédicat d'entrée (`parseUnitMap`) l'attend.
- `emadaptive(meas, poids-nu)` : la sig as-built joint les deux α ⇒ le gate multi-α refuse
  (sound, conservatif). Candidat de dé-partage de sig (poids → `K(NUM)`) — wart de
  catalogue préexistant surfacé par units, PAS un défaut units.
- `duration ×/÷ period` → T²/ratio silencieux au niveau kinds : looseness ADJACENTE
  préexistante (A10, hors périmètre A14) — observée, non touchée.

## 3. L'audit α complet (la classification finie §4, chaque famille → politique POINT)

| Politique | Familles | Pourquoi |
|---|---|---|
| Préservent le point | sma, ema, wma, smma, dema, tema, hma, alma, hammingMa, kama, lsma, kdjs*, emadaptive*, avg, highest, lowest, valuewhen, clamp (gate CmpOrd), math.min/max (gate), math.floor/ceil/round, window, nz/if (joins mêmes-tags) | Σλ=1 / sélection d'ordre / quantization in-scale |
| point→delta (δ) | change, stdev, stderr, `%` (delta) | familles de différence — la carte δ(α) |
| Sortie pinnée sans-dim, points ADMIS | rsi, cmo, tsi, connorsRsi, stochRsi, smiErgodic, cci, percentrank, streak, bbPctB, norm, correl (multi-α indépendants), pivot_high/low, rising/falling | delta-based / rangs / comparaisons — scale-indépendants |
| Sortie pinnée sans-dim, POINTS EXCLUS | roc, returns (SCELLÉ §7) ; trix, coppock, kst, historicalVolatility, ulcerIndex, bbw (divise-par-niveau, dérivé) ; fisherv (graine) | lisent le niveau/le zéro |
| Points exclus, kind-préservants | mcginleyDynamic (x/md structurel), kdjs*/iirhalf* (graine constante — *pour les POINTS seulement, deltas/linéaires préservés) | scale-divergence réelle |
| JAMAIS un meas (mur pinné-dimensionnel, test mécanique `kindHasDim(ret-sonde)`) | momentum, dpo, priceOscillator, macd, bollinger, keltner, envelopes, stdErrorBands, vwma, gmma, eldersForceIndex, donchian… | sortie dimensionnelle (finance) — quick-fix siblings α |
| Interdits à TOUT meas taggé | math.log/exp/sin/cos/tan/atan/atan2 (forme nue exigée) ; sum/cum/cumSince sur POINTS (Σλ=n) ; abs sur POINTS | §2/§4 |

## 4. Couverture (l'inventaire de la batterie)

- **units.test.mjs (28, à jour R5)** : catalogue épinglé, composition/collision/cancellation, toUnit
  dual, pont temps 2 directions + exactitude ×3600, entrées unit: (membership/dimensionless/
  pur-temps/bits), goldens §7 affines complets, routage par-famille, folds par-site à
  travers defs, hostiles, identité de valeur des constructeurs.
- **units-matrix.test.mjs (36, à jour R13)** : la matrice 14×14×{+,−,×,÷} ÉPINGLÉE (l'énumération
  §4.6.4 de l'axe) ; property-test 400 compositions seedées contre un ORACLE BigRat
  indépendant (zéro f64 — « composer via folds puis canoniser ≡ canoniser puis composer ») ;
  toUnit PAIRWISE toutes-paires (aller-retour = identité rationnelle) ; matrice 3×3
  température points+deltas ; matrice d'ÉCHAPPEMENT du pending (18 contextes inline + 8
  normalisations légales + valeurs) ; K-midpoint (régression du bug d'audit) ; % ; inch ;
  defs 20-profonds ; hostiles na/±Inf ; fuzz parseUnitMap (totalité) ; exactitude du merge
  aux 4 orientations de fold fractionnaire (le survivant UN-fused-mul-div l'a exigée).
- **kinds.test.mjs** : lois du treillis re-énumérées avec m/km/m²/°C·pt/°C·dl/°F·pt en
  population (LUB/GLB/absorption/transitivité — le décret ⊓ ⊥-d'axe scopé et cité) ;
  arêtes [Add] du bit + dispatch produit au niveau kinds.
- **Mutation** : cluster UN-* de 15 mutants (collision-fold, offset affine, merges ×/÷,
  gates, re-entry, table lit, pur-temps, pendings join/delay, skip-K, classe graine),
  15/15 tués — 0 survivant, 0 invalide ; catalogue global 56/56. **Campagne A14 (R3→R11)** :
  l'audit adversarial 41-mutants a démasqué 2 ex-survivantes (garde LONGUEUR de measScaleEq +
  garde cross-échelle de la route affine ±) — pinnées puis re-tirées TUÉES ; chaque fix de
  round porte sa paire directionnelle (élargi ET rétréci) tuée : R4 wrappers/with, R6/R7/R8
  warn-ordinal (M-NOWARN/M-OVERBROAD/M-NOGATE/M-OVERSTRICT), R9 matPointElGate/fft/freeze,
  R10 classifieurs sans-dim, R11 chol-halve. Les pins vivent dans units-matrix (tests
  « A14-R3 »…« A14-R11 ») et le journal `HANDOFF-flux-analyse-completion.md` porte les rounds.
- **units-closure.test.mjs (5, R12)** : le **BANC DE CLÔTURE MÉCANIQUE** (ruling owner
  « strong test coverage », miroir d'asset-closure A9) — §1 table d'ADMISSION 16 surfaces ×
  7 axes (112 cellules au verdict exact) + INVARIANTS AGRÉGÉS itérés sur les cellules
  (« le point ne passe à aucun site num », « jamais un strip meas silencieux ») ; §2 table
  MAT 19 verbes × 4 éléments par TRANSFORMATION d'unité (compose/réduit/halve/sélectionne) ;
  §3 famille sans-dim + contraste volatility ; §4 ancres de VALEUR runtime I7 (collision
  km×m fold ×1000 exact ; chol covarie ×100). Non-vacuité : le banc SEUL mord les 4
  familles de mutants historiques.
- **Corpus 33-units.flux** : la surface complète verrouillée (tree/ast/diag `[]`).
- **present.test** : le pane d'une mesure lit le tag (a11y « mesure en °C·point »).

## 4b. Performance (A/B mesuré, même machine)

infer+lower ×40 d'un programme DENSE de 60 binds : base pré-A14 **15,9 ms** vs A14
**16,6 ms** (médianes de 9 runs) ⇒ **≈ +17 µs par compilation (+4 %) sur la phase
infer+lower des programmes NON-units** (lectures de champs O(1) sur les chemins ± / la
garde pending) — 0,41 ms par compilation au total, loin sous le budget live-preview 16 ms
(§10.2). Programme UNITS-dense (60 binds de conversions/λ/pont) : 0,72 ms/compilation.
**Coût RUNTIME : zéro** pour les programmes sans units (fast-path `measFolds.size===0`,
octets émis identiques — prouvé par la non-régression byte-à-byte) ; pour les programmes
units, les folds sont le minimum arithmétique possible (1 mul et/ou 1 div par conversion,
const-foldés quand les opérandes le sont).

## 5. Intégration display (§6) — l'état précis par surface

**FAIT + testé end-to-end** (le pont lang→display du DESCRIPTEUR, code-ready dans le
pipeline `indicator.ts` pré-existant) : `present.ts` lit le tag meas → mode `pane` + l'a11y
« mesure en <unité> » (point/delta/composite compris) → `indicator.ts` la met dans
`def.description`. Golden : `indicator.test.mjs` « A14 (units §6) — INTÉGRATION display »
(`plot unit.km(x)` → « mesure en km » ; `toUnit` → l'unité cible ; garde non-régression sur
un ratio nu). C'est TOUT ce que le pont lang peut faire — le tag est LU, jamais écrit (§6/§8).

### ✅ TRANCHE U-D1 — LIVRÉE + SCELLÉE 2-STREAK (2026-07-25)

*(Cette section absorbe l'ancien `HANDOFF-units-continuation.md`, dont le « reste à faire »
est désormais périmé — ce fichier est la SSOT.)*

Trois commits sur `wyckoff-game-draft` : `87c4ce88b` (a) · `e5a577b88` (b) · `3df93e721` (c/d/e).
Le constat de départ mérite d'être gardé : **`Presentation.dimLabel` (le précédent A3) n'avait
AUCUN consommateur hors tests** — l'étiquetage-par-tag côté chart n'existait pour personne
(ni A3, ni A9, ni A14). Le seam a été BÂTI, pas étendu.

- **a — le seam + producteur A14.** `Presentation.unit` / `unitMixed` (2 champs plats) →
  joint au sink → `def.unit` + manifeste (émetteur ET miroir consommateur). L'étiquette d'axe
  = la map **SANS le bit** point|delta (un relevé °C et un écart °C partagent l'axe) ;
  `showMeasTag` DÉLÈGUE à `showMeasUnits` (sortie inchangée). **Asymétrie porteuse** :
  `price ⊔ price` élargit OBSERVABLEMENT (⊤quote dans le kind) mais `meas[m] ⊔ meas[ft]`
  DROPPE le tag ⇒ aucun ⊤meas à lire ⇒ le mixte naît **au JOINT du sink**, jamais dans un kind
  (§6 : « the warning lives at the pane, not in the type »). `[WarnUnits]` émis à l'abaissement.
- **b — producteur A9** sur le MÊME champ, liste §6.5 ÉNUMÉRÉE : quote pour `price/level/pv`,
  **BASE pour `volume`** (« un décompte de base, jamais une devise »), `Q1/Q2` pour `fx`, rien
  ailleurs. Deux gardes pinnées par mutant : **sentinelle ⇒ aucune étiquette** (sinon
  `series("BTC")` afficherait le jeton interne « #baseccy » et le mono-actif perdrait sa
  byte-identité — même garde sur les 2 jambes d'un `fx`) ; **⊤ ⇒ mixte MAIS gaté par R71** (un
  tag tout-⊤ est un FRAGMENT de l'implicite, pas un élargissement).
- **c — le rendu.** L'unité au **label du pane** (`Distance (20) · km`, `Vol · BTC`,
  `Mix · unités mixtes`). Suffixe calculé UNE fois au def ⇒ chaîne VIDE = résultat
  byte-identique pour tout def non-taggé ; **zéro ligne d'hôte modifiée**. Pas de suffixe par
  graduation (gouttière 8 px ; les incumbents nomment l'unité une fois) ⇒ goldens d'axe intacts.
- **d — `fmt.meas`.** Le symbole est le TAG **matérialisé à la compile** en 2ᵉ arg string
  ÉPINGLÉ (précédent `fmt.time`) ; `evalFmt` gagne `case 'meas'` et ne connaît toujours AUCUN
  système de kinds ; schéma = forme ENCODÉE (1..2) pour que le validateur reste le miroir exact ;
  survit le round-trip JCS. `fmt.meas(x, locale)` = LÉGAL au langage, **limite de TRANCHE
  (`unsup`)** au moteur — jamais un diag, jamais un argument ignoré en silence.
- **e — catalogue Q1 CLOS** : rien n'est ajouté (aucun candidat n'a de consommateur nommé).

**Gates** : typecheck 0 hors `src/flux/editor/` · test:flux 2744/2727 pass · 6/6 lints ·
`mutate --only=UN-` 34/34 (15 mutants U-D1) · draw.ts 110/110 · draw-list 41/41 ·
indicator 15/15 · canvas 36/36 · **intégrité d'ancre du catalogue entier 894/894**.

### ✅ Q6-option-2 — noms SI DÉRIVÉS à l'affichage (2026-07-25)

`meas[kg·m·s⁻²]` s'affiche **`N`** ; `kg·m²·s⁻²` → `J` ; `kg·m²·s⁻³` → `W` ; `kg·m⁻¹·s⁻²` → `Pa`.
Table de rendu dans `units.ts` — **0 symbole neuf, 0 sorte, 0 algèbre** : `measTagEq`/`toUnit`/les
gates `±` ne voient jamais ces noms (vérifié : `unit.N(5)` et `toUnit(_, N)` sont `ErrUnbound`,
`parseUnitMap("N")` = « symbole inconnu — catalogue clos »).

Trois propriétés porteuses :

1. **Re-épellation EXACTE, jamais re-calibrage.** La clé porte les **symboles**, pas leurs
   familles : `kg·m·s⁻²` → « N », mais `g·m·s⁻²` (un MILLI-newton) reste littéral. Une
   correspondance à la famille près afficherait une valeur fausse d'un **facteur 1000** ; la
   clé symbole-exacte rend la faute *structurellement* impossible. Mutant `UN-composite-exact`.
2. **Étiquette ≠ diagnostic.** Trois rendus aux rôles disjoints : `showMeasUnits` (étiquette :
   axe + `fmt.meas`) · `showMeasLabel` (étiquette + bit : a11y — « mesure en N » vaut mieux
   qu'une map épelée pour un lecteur d'écran) · **`showMeasTag` (DIAGNOSTIC, littéral par
   contrat)**. Trouvé au scellage : avec l'alias dans les diagnostics, `meas[N] + meas[g·m·s⁻²]`
   cachait que **seul le symbole de masse diffère** — le message masquait ce qu'il devait
   montrer — et proposait `toUnit(_, N)`, non actionnable. Mutant `UN-composite-diag-literal`.
3. **Périmètre = l'ATTEIGNABLE.** `Hz` (s⁻¹) est exclu **définitivement** : une map nette
   pur-temps est `[ErrDim]` (§2), donc `meas[s⁻¹]` n'existe pas — l'inscrire serait du code
   mort. Le test d'hygiène le pin (`measPureTimeNet` sur chaque clé), avec l'existence des
   symboles, la canonicité des clés, l'injectivité des noms et l'absence de collision avec le
   catalogue. Couple (N·m) partage la map de `J` : le SI les sépare par convention, pas par
   dimension — on rend « J », frontière NOMMÉE.

Réachabilité prouvée bout-en-bout : les quatre maps sont produites par l'algèbre réelle
(masse × longueur ÷ durée²), pas fabriquées à la main.

### Ce qui RESTE au pilier display (frontière NOMMÉE, vérifiée — pas une omission)

**Le crosshair/readout en unité (§6.5 pt 1, seconde moitié) n'a AUCUNE surface à étiqueter :**
`indicator-legend.ts` rend label + params + pastille (jamais de valeur vive), et les pills du
crosshair appartiennent aux axes prix/temps, pas aux séries d'indicateur. Ce n'est donc pas
« à faire » côté units mais **un livrable du pilier display** : le jour où un readout de valeur
par-indicateur existe, le crochet est **déjà en place** (`def.unit` / `PackPresentationSink.unit`)
et le coût côté units est ≈ nul. Idem pour la variante `locale` de `fmt.meas` (pilier i18n/CLDR)
et pour l'UI d'input affichant l'unité du knob.
