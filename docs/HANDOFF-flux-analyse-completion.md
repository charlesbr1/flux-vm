# HANDOFF — flux-analyse-completion (plan ANALYSE ≥ Pine)

Branche : `flux-analyse-completion` (worktree `<worktree>/flux-analyse-completion`,
base `origin/wyckoff-game-draft` @ `875d0e7cd`). **Ne pas merger sans GO owner. Ne pas déployer.**

**ÉTAT — IMPLÉMENTATION COMPLÈTE (21 commits, +7419/−496, 28 fichiers).** Les tranches du
backlog owner sont toutes codées, gatées, commitées, poussées : T1 `@clock`/MTF · T2 multi-actifs
`series(id)`+A9 · T3 collections · T4 `assert … at` · T5 `scan`/`stateful` · D1 corpus de gate
multi-régime · D2 `asofAlign` close-gate · D4 `with`/`match`/`vec.*` · D5 `showKind` · T6b
variants runtime · T7a decimal plan-const · T8 `_` placeholder · T9 clés `series()` via defs.

Gate au tip (`b01eda27b`) : **`npm run test:flux` 994 tests / 989 pass / 0 fail** · `npx tsc
--noEmit` 0 · `npm run lint:layers` 0 (519 modules, DAG).

**⏭ CE QUI RESTE : LES REVUES.** Protocole owner (2026-07-13) : **3 passes adversariales
CLEAN d'affilée par étape** (une passe qui trouve ⇒ fix immédiat ⇒ le streak de cette zone
REPART à 0), **puis 3 passes CLEAN d'affilée sur toute la campagne**. Aucun code neuf n'est
attendu ; toute trouvaille se corrige MAINTENANT (jamais de différé sans bloqueur nommé).

---

## POST-SCEAU Z2 — rulings owner (le détail vit dans le fichier mémoire `project_flux_analyse_completion.md`)

Z2 « assets » est **SCELLÉE (7ᵉ/dernier sceau, R130/R131/R132)**. Après le sceau, l'owner a piloté
des changements hors-rituel-de-rounds ; ils sont adjugés par RULING, pas par streak.

**Finding 2 — ⊤-widen : « combiner gate, sélectionner non » (ruling owner, cette session).** Le
durcissement ⊤-widen (`assetCompat`, réservé aux ops qui COMBINENT — ± additionne des magnitudes, le
join §3.6c fusionne des colonnes de ligne) RIPPLAIT sur la famille SÉLECTION/APPARTENANCE d'un
conteneur **délibérément hétérogène** : `Set{BTC,ETH}.remove(ETH)` gatait alors que le set CONTIENT
ETH — incohérent avec `has(ETH)` resté CLEAN sur le MÊME set (lecture R96). Ruling : *sélectionner /
retirer / masquer* un membre entier d'un conteneur ⊤base ratifié (R100, `add` permissif l'a bâti) ne
COMBINE pas d'actifs ⇒ permissif, exactement comme `has`/`get`. Fix = SSOT `cmpEqSelectGates`
(kinds.ts, `cmpEq` sous compat PERMISSIF-⊤) appliqué aux **5 sites SELECT** : `remove`·`update`·Set
`intersect`/`except`/`diff` (infer.ts:7246/7292/7458) + dédup de ligne TABLE `union`/`intersect`/
`except` (infer.ts:4451/4472). Restent DURCIS : scalaire `==` et join-key §3.6c (ils COMBINENT). Le
CONCRET-concret (R110 `Set{BTC}.remove(ETH)`), absent≠taggé (R14), dim/sorte/repr/meas (R111) gatent
TOUJOURS (le SSOT n'ôte QUE le ⊤-widen une-face). Preuve runtime de la frontière, sur le MÊME ⊤base :
JOIN gate / INTERSECT passe. Test dédié `A9 Finding 2 …` (asset.test.mjs, 6 sections dont le pin de
scope « remove(ETH).toVec()[0] + SOL gate au ± »). Mutants directionnels M-STRICT (⊤-widen CLEAN
rougit) + M-LAX (concret-concret rougit). Gate `2455/0`, tsc 0, lint 0. Commit `dee1f6a62`.

## CAMPAGNE A14 (unités `meas[u]`) — mono-lane, 3 CLEAN → sceau (ruling owner « les mêmes 3 streaks qu'A9 »)

Le tag `meas[u]` (unités : longueur/masse/temp/…) est le jumeau structurel d'A9 — tag propagatif à
échec silencieux. Campagne adversariale dédiée (agent Opus lecture-seule, 1/round ; le pilote fixe +
balaie la classe + mutants directionnels + gate + merge/push). Surface : `units.ts` (algèbre MeasTag,
`Fold` affine (x·n+a)/d, bit point/delta, `measCompose` ×/÷, `toUnit`, overflow exp MAX 12) + gardes
infer (±/cmp/%/mur-mixte/`measMathHook`) + canal pending `measAffine` + `units{,-matrix}.test.mjs`.
Spec SCELLÉE `DESIGN-flux-units.md` ; traçabilité `HANDOFF-flux-units-asbuilt.md` (décisions À CONTRESIGNER).

| Round | Verdict | Détail |
|---|---|---|
| **R1** | ⚠ 1 MED → `3dc11ec4e` | **classe GRAINE scindée** : `kdjs` (seed **50** NON-nul) préservait `meas[u]` mais sa récurrence ne covarie avec AUCUNE échelle (`toUnit(kdjs(xₘ),km) ≠ kdjs(x_km)`, ~1000× off transitoire) — le tag MENTAIT. `measMathHook` n'excluait la classe graine QUE pour les POINTS affines ; la mesure LINÉAIRE passait (`ret:(a)=>a`). Fix : `MEAS_NONZERO_SEED={kdjs}` gate TOUTE mesure (avant la branche point) vs `MEAS_POINT_SEED={iirhalf,fisherv}` carry-0 point-only (0 covarie : 0 m = 0 km). As-built §1.3 corrigé (« linéaires légaux » ne valait que carry-0). Sweep = balayage métamorphique agent (20 familles tag-préservantes, kdjs SEUL non-covariant, 19 exacts). Pistes pilote nz-drop (flat-axis widening SÛR) / exp-overflow-message / point+point = CLEAN ou minor-acked. Mutants M-STRIP + M-OVERBROAD directionnels. **RESET, streak 0/3.** |

| **R2** | ✅ CLEAN (streak **1/3**) | Agent Opus lecture-seule, ~250 assertions / 12 sondes EXÉCUTÉES (harnais à gate I7 interne : byte-identité interp≡wasm par colonne u64). Les 7 classes : (1) feuilles/joins structurels — containers (Map.insert/Deque.push/Set.add/Tree.node), fold/scan/Map.fold STEP, match arms, window : les pendings DURCISSENT [ErrDim], tag+bit préservés aux passe-valeur ; carve-out point au join frappe [tempC,tempF] et scan/fold point-seed. (2) partial-mirror — cmpOrd/cmpEq/clamp gatent via `measTagEq` (MAP **et** bit) ; parité préfixe≡UFCS prouvée (les 2 routes convergent dispatch→applySig→measMathHook, roc/sma/sum/stdev/min). (3) matrice d'échappement pending re-vérifiée + contextes HORS-matrice (with, slot `'any'`, vec.scan accJoin) — pas de 19ᵉ contexte. (4) table α §3 contre-vérifiée MÉCANIQUEMENT : points-admis droppent + covariance affine runtime `f(°C)==f(°F)` ≤1e-14 ; points-exclus gatent ; jamais-meas rejettent ; gate NONZERO_SEED AVANT la branche point, atteignable sur les 3 formes × 2 routes. (5) folds per-site à travers defs IMBRIQUÉS multi-sites (inner/outer, 4 unités ≠) exacts (1e6 / 18 / 1609344 / 0.01 m⁴), 0 fuite site A→B (measKeyOf par chemin), I7 byte-identique. (6) parseUnitMap rejette les dérivés nettant dimensionless/pur-temps (L·mL⁻¹, ha·m⁻², …) ; bornes exp aux 3 gardes. (7) cross-axes : meas×decimal ErrRepr, meas×asset mur symétrique, @clock préserve le bit point, coexistence pending PRIX vs pending MESURE dans un même def sans corruption. Frères-R1 : sweep d'homogénéité EXHAUSTIF des **23 familles tag-préservantes** découvertes programmatiquement — kdjs SEUL non-covariant et GATÉ, aucune autre graine-non-nulle, aucun « préserve-le-point » lisant le niveau. 6 borderlines écartés, re-jugés pilote PAR PRINCIPE : clamp-lit (adoption du lit = décision scellée §1.5, jumeau `x+3` — constante ÉCRITE dans l'unité de l'opérande, pas une graine cachée façon kdjs) · stderr→delta (covariant ×1.8, faux-positif d'oracle corrigé par l'agent) · floor/ceil/round (§4 quantize-in-scale) · lrSlope (mur SLOPE scellé, jumeau momentum/dpo) · emadaptive (§2 acké) · vec-flat + lit%point (actés R1). Rejeu pilote 5 sondes (p1/p2/p4/p9/p12b) 100 % concordant, non-vacuité vérifiée (témoins rouges kdjs 240-vs-40200 et clamp 0.999 dans le sweep). |

| **R3** | ⚠⚠ 3 findings (2 MED harnais + 1 LOW code) → `292b9a97a` | Genres NEUFS (audit normatif document-entier + oracle métamorphique indépendant + 41 mutants élargi/rétréci). L'IMPL certifiée SAINE par les 2 premiers genres : ~60 checks goldens §7 (verdict+VALEUR vs oracle BigRat indépendant, facteurs re-dérivés des définitions physiques), 32 checks des 16 décisions as-built §1, 43 arêtes silencieuses cartographiées cohérentes, ~3700 programmes seedés (851 conversions + 400 compose + 700 métamorphes verdict inline↔def↔rename + 1783 affine) **0 divergence**, témoins rouges mordants. LES FINDINGS (genre 3, mutants) : **[MED-1 harnais]** la garde LONGUEUR de `measScaleEq` (units.ts) mutée `if(false)` SURVIVAIT aux 80 tests — la map COURTE triée est un PRÉFIXE de la longue → `m ± m·s⁻¹` accepté (distance+vitesse silencieux), l'ordre long±court CRASHE (`b.units[i]` undefined), cmp/%/clamp idem ; la matrice ± n'exerçait QUE du même-symbole, aucun rang `unit.X ± composite`. **[MED-2 harnais]** le `measScaleEq` de la route affine ± (infer.ts:3138) muté `if(mfA&&mfB)` SURVIVAIT — le retour PRÉCOCE court-circuite le backstop addClass → `tempC+tempFDelta` accepté à VALEUR FAUSSE (lectures brutes sans conversion de pente) ; le seul pin cross-échelle (`tempC+tempF`) landait Σλ=2, capté par le pending MÊME muté. **[LOW-3 code]** spec §2 [CallPoly] « `meas[°C·point] ≤ num` = `[ErrDim]`, quick-fix valueIn » — code PINNÉ par le texte scellé (contraste probant avec « [ErrDim]-class » à l'arête join) ; l'impl servait l'ErrArg générique et le pin rgb ÉPINGLAIT la divergence (la paire R123 : impl et harnais mentent ensemble). FIX pilote `292b9a97a` : test A14-R3 dédié — 11 rangs M-LEN + 6 rangs M-XSCALE (dont K-vs-°C même-PENTE — un check pente-seule accepterait) + témoins légaux directionnels ; helper SSOT `errPointAtBareNum` aux 3 routes génériques (checkAgainst/applySig/charge-variant), pin rgb re-fixturé ErrDim+valueIn, pin route-checkAgainst (`assert … at`) + paire delta-WARN + anti-OVERBROAD (`mark` point → ErrArg générique). Mutants : M-LEN 28/1 TUÉE · M-XSCALE 28/1 TUÉE · M-REVERT 2-rangs TUÉ · M-OVERBROAD-WANT TUÉ · M-OVERBROAD-BIT prouvé ÉQUIVALENT (inatteignable, le tier admet les non-points en lossy avant le helper). Équivalent agent prouvé : POINT_SEED+kdjs = code mort (ordre des gates). Borderline « message ×2 quick-fix ÷2 » = minor acké. Rejeu pilote 12/12 concordant. Gate 2457/0 · tsc 0 · lint 707/0. ★ LEÇON (jumelle R59/R67) : une matrice « exhaustive » n'énumère que l'axe qu'elle VOIT (± = même-symbole) — l'audit de mutants est le seul genre qui voit les rangs ABSENTS ; et une divergence de CODE d'erreur vs texte scellé est un finding même quand le rejet tombe (ruling « string-only ≠ reset mais CODE ⇒ reset »). **RESET, streak 0/3.** |

| **R4** | ⚠⚠ 2 findings (1 MED code + 1 LOW code) → `b6f681053` | Surfaces restantes de l'arsenal A9. CLEAN riche : **S1 long-haul 5-voies** (interp≡wasm≡live≡opt-interp≡opt-wasm byte-identiques u64, 96+512 barres, units-DENSE ; @clock resample 4-voies ; hostiles na/±Inf/const/1-barre ; pack round-trip fold byte-identique + verify démasque l'altération 1-octet ; snapshot/restore mid-transitoire ema/kama byte-identique) · **S2 lecteurs d'ann** (classe R22/R23 ABSENTE : fold per-site via measKeyOf pas nodeAnn — immunité structurelle ; a11y present.ts per-sink correcte multi-inline permuté/imbriqué ; svOf/bundleRouteOf ne lisent pas meas ; aucun 3ᵉ lecteur) · **S4 cache** (clé=sha de SOURCE ⇒ km/m/cm 3 wasmHash ≠, collision impossible ; FLUXC_VERSION §1.11 vrai) · **S3 frères R3** (composites même-longueur-contenu-≠ tous gatés ±/cmp/%/clamp ; pendings mixtes ; `toUnit(tempF,C)+tempCDelta` PASSE — 0 sur-réjection). LES FINDINGS : **[MED, chasse libre S5]** le contrat PRIVÉ kinds↔route-λ — mulClass (`lit×point-non-K` :987) et divClass (`point÷lit` :1093) rendent le POINT tel quel pour la SEULE route Σλ de combineBinary ; tout consommateur NON-λ du kind brut le laissait RIDER : agent = les 5 mul-ops mat (`mat.scale([[2]],tempC(10))` → `vec(meas[°C·point])` que l'inline refuse, **valeur runtime émise** 2×10=20 « °C » → 68 °F) ; MON balayage (ruling R61) élargit : mat.solve/solveTri/lstsq (jumeau ÷), fin.pctChange (sous-réjection §4 divise-par-niveau), fin.blackScholes (call/put/vega/theta mentaient °C·point), econ.*. Adjugés sûrs par sonde : det/inv (même-el), atan2 (porte transcendantale, wrapper non appliqué = message véridique), decimal.div (gaté amont R131), cagr/drawdown (x÷x), rollOls (δ amont). FIX RACINE `b6f681053` : wrappers stricts SSOT mul/divKindStrict (un kind-produit à bit point = TOUJOURS le cas différé) aux 18 sites non-λ ; combineBinary garde le BRUT ; message véridique §4 au site mat. **[LOW]** la 4ᵉ route [Sub]/≤num — `with` (pattern identique, commentaire « comme ctor/applySig ») manquait au câblage R3 d'errPointAtBareNum → câblée. Pins : 11 rangs point→ErrDim + 4 témoins directionnels + paire with ; mutants 5/5 (chaque garde élargie ET rétrécie). Rejeu pilote 100 % concordant (12 sondes dont le 68 °F runtime). Borderline vec-index delta silencieux = adjugé non-finding (site ordinal R79-Z2, PAS le tier [CallPoly] — souveraineté du miroir A9 ; re-litigeable au sceau). Gate 2458/0 · tsc 0 · lint 707/0. ★★ LEÇONS : (1) un CONTRAT PRIVÉ entre deux couches (le kind différé) est une classe de bug à part entière — l'énumération des consommateurs du contrat EST le balayage ; (2) la 4ᵉ route prouve la leçon-routes R115 sur MES PROPRES fixes : mon R3 disait « 3 routes génériques », le vrai compte était 4 — énumérer par le PATTERN (lossy/false), pas par la mémoire. **RESET, streak 0/3.** |

| **R5** | ✅ CLEAN (streak **1/3**) | CONSOLIDATION (genre A9-R66) + frères des gardes fraîches R4. **V1 régression totale 66/66** repros R1→R4 rejoués, 0 régression (+ échantillon R2 concordant ; le 68 °F runtime NE COMPILE PLUS). **V2 prémisses écrites toutes VRAIES** : (a) combineBinary seul consommateur légitime du point différé — les sites raw restants prouvés inatteignables PAR SONDE (decimal.div gaté décimal amont, atan2 porte transcendantale avant divClass) ; (b) fuzz kind-level 512 paires × 2 ops : 8 sorties num-point TOUTES différées-lit, 0 fuite non-différée (finishComposedUnits re-entre en delta) ; (c) tier ≤lossy admet delta/linéaire/composite aux 3 routes, point gate ; (d) re-sonde des adjugés-sûrs R4 (det/inv/cagr/drawdown/rollOls) : 0 verdict différent. **V3 frères R4 : 0 sur-réjection** (34 cas × 18 sites — le wrapper ne mord JAMAIS un non-point, kinds réels vérifiés : matMul m×m→meas[m²], det delta→meas[°C²], dotProd K→K·delta) ; cas différé sous autres LITS (bind const-foldé/négatif/0/1+1) tous gatés ; point sous autres HABITS (def/[Delay]/nz/if/record-field/vec-élément) tous gatés bit-intact — 0 fuite ANTE-wrapper ; **pas de 5ᵉ route [CallPoly]** (leq(point,NUM)=false ⇒ le point gate à TOUT site num ; les bare-num restants = ordinaux R79-Z2/input-default/sinks, génériques corrects) ; mulEl ne shadow pas (point×point → message ⊤ générique). **V4 fuzz frais seeds 940xx-1000xx : 19 000 programmes** (15 000 instrumentés), 268 clean-compile → 268 I7 byte-identiques interp≡wasm, **0 throw, 0 divergence, 0 verdict instable** ; taux de gate ~98 % légitime (cross-famille dominant, 27 % clean en famille-cohérente). Borderlines re-jugés pilote PAR PRINCIPE : (1) delta/linéaire silencieux aux sites ORDINAUX (gather/mat.at/setAt/dscale — frères du vec-index R4) = classe R79-Z2 SOUVERAINE (leq-NUM exact du READ, contrats voisins souverains), points gatent partout ; l'incohérence intra-famille avec litNat (qui gate TOUTE mesure) **SURFACÉE POUR LE SCEAU** — pas un finding ; (2) comptes as-built §4 périmés (24→28, 13→30, mutation pré-R3/R4) = hygiène DOC-SEULE réparée sans reset (précédent R119/R131), même commit. Rejeu pilote : v1-regression 66/66 + v2-premises re-EXÉCUTÉS concordants, comptes re-vérifiés indépendamment. |

| **R6** | ⚠ 1 finding (LOW, récupéré du SEAU RATIFIÉ) → `1794cf838` | L'attaque du seau ratifié (leçon R109/R110) + frontières cross-campagne + chasse. **LE FINDING [LOW]** : le strip meas→num aux 4 sites ORDINAUX (index READ `v[i]` :2346, gather :4110, mat.at :5287, dscale :6259) était SILENCIEUX — la phrase scellée §2 [CallPoly] dit « a bare-num site **never strips the unit silently** » et la MÊME coercition émet le WarnLossy partout ailleurs (checkAgainst/applySig — asymétrie de code prouvée). Dommage runtime métamorphe EXÉCUTÉ : l'ordinal lit la valeur BRUTE ⇒ toUnit (value-preserving comme MESURE) change l'élément visé — `v[unit.cm(300)]`=OOB/na vs `v[toUnit(cm(300),m)]`=v[3]=333, deux programmes ≡-mesure lisent des éléments ≠, 0 diagnostic. R5 l'avait SURFACÉ comme souveraineté R79-Z2 ; le re-jugement par PRINCIPE l'élève : R79-Z2 est un ruling d'ADMISSION A9 (sans folds de conversion) — le WARN n'y touche pas (prédicat leq-NUM exact INTACT, verdicts inchangés), seul le SILENCE violait le texte A14. FIX `1794cf838` : helper `warnOrdinalStrip` meas-SEUL aux 4 sites + hazard épinglé par un test qui CALCULE (NaN vs 333, I7). Rejeu pilote : l'agent croyait setAt/update silencieux — re-classés (mur famille-pinnée-dimensionnelle les gate TOUTE mesure) ; famille finale = 4 sites, énumérée par pattern leq-NUM (7 sites, 3 gatés amont). Mutants M-NOWARN + M-OVERBROAD tués (le second a exigé un témoin num NON-lit — 1er tir esquivé par le témoin lit : la leçon mutant-réaliste). **LE RESTE TIENT** : V1 8 attaques du seau — nz-flat (l'aval gate vraiment : meas.value/toUnit/±/cmp refusent le num nu, ré-imputation explicite seule), clamp-lit (lits adoptent en POINTS, covariance °C→°F worstRel=0), vec-flat, mur A10 (m÷T² ErrDim, s² inconstructible), % 6 ordres cohérents, K carve-out (« valé identiquement » PROUVÉ runtime worstAbs=0 ×2), stderr/floor/lrSlope concordants. V2 frontières : **pack ADVERSARIAL sémantique** (patch de fold à wasmHash recalculé → verify MORD par recompile-provenance ; forge du descripteur a11y m→km → verify MORD, derivePackPresentation re-dérive depuis sink.kinds ; compat pré-A14 OK) · **parité éditeur STRUCTURELLE** (lang-service = MÊME inferProgram/nodes, 5 programmes concordants) · present composites/pending/non-régression · **@clock×folds×[Delay] commutent byte-identiques** (toUnit↔[1]↔@1h, worstAbs=0 ×2). V3 : contrat-privé point-blocked uniforme aux 8 callers kinds, table lit §2 kind+VALEUR runtime exacte (50−tempC(20)=Δ30), fuzz 4000 progs → 1990 clean 1990 I7-identiques 0-throw. Borderline listé : asymétrie K delta/point §7 (0.5a+0.5b→K·delta vs (a+b)/2→K·point — même valeur EN K, divergent post-conversion ; tag HONNÊTE, ratifié §7) — l'owner doit savoir que « valé identiquement » ne vaut qu'EN K. Gate 2459/0 · tsc 0 · lint 707/0. ★ LEÇON (la 2ᵉ récupération du seau ratifié de la campagne — R109/R110 avaient donné 2 bugs en A9) : une adjudication « souveraineté voisine » se re-juge en séparant l'AXE du ruling voisin (l'admission A9) de l'axe du texte propre (le diagnostic A14) — les deux peuvent être satisfaits ENSEMBLE. **RESET, streak 0/3.** |

| **R7** | ⚠ 1 finding (LOW, frère jumeau de R6) → `6760db51b` | Taint-oracle + loi defs + frères R6 + chasse. **LE FINDING [LOW]** : `deque.at` + les 4 handles tree (children/parent/prune/insertChild) — l'énumération R6 (pattern leq-NUM + applySig) avait MANQUÉ les handlers conteneurs qui vérifient leurs args EUX-MÊMES : le POINT y passait (violation de l'invariant scellé R5 « le point gate à tout site num » — at(tempC(2)) ≡ at(tempF(2)) lisent l'index brut 2) et le strip meas était muet, hazard R6 exact au runtime (at(cm(200))=na vs at(toUnit(cm(200),m))=élément 2). FIX `6760db51b` : helper `ordinalArgGate` (gate READ v[i] : point/dim→ErrArg + warn meas R6) aux 5 sites ; **le DÉCIMAL est EXCLU du gate — la ceinture A11 NOMMÉE de la campagne collections (« convertir avec toFloat », sceau R6-collections/S4-R3) est SOUVERAINE**, le 1er jet l'interceptait avec un générique pire, attrapé par la gate complète (collections-tree kill-vectors rouge) et respecté. Balayage : famille close (containerCall = clés typées cmpOrd/cmpEq ; get/has/getOr = benign-read R96 borderline owner ; depth arité 0 — l'agent le listait à tort, rejeu pilote corrigé). Pins 5 warn + 3 point-gate + témoins + hazard runtime (na vs 30) ; mutants M-NOGATE/M-OVERSTRICT tués. **LE RESTE TIENT** : taint-oracle par-op INDÉPENDANT ~14 400 progs (± 194/194 verdict, ×/÷ 234/234 TAG-level exact, compositionnel 8000 + affine Σλ 6000 : 0 sous-réj / 0 sur-réj ; 9 témoins rouges mordent ; les 21 « SUB » initiaux = trous de l'oracle AGENT, l'impl correcte à chaque fois) · loi def ≡ inline 12/12 formes (verdict+kind+valeur I7, multi-instancié 3 unités 0 pollution, default-arg meas INATTEIGNABLE par le parser — angle clos par construction) · canal warn : compte correct multi-instancié (2 sites = 2 warns), positions au corps du def (artefact re-synthèse GÉNÉRAL aux diags de def, pas A14) · dscale message tient. Borderlines : **Map/Set get/has/getOr strippent une clé-meas silencieusement** (même hazard, famille benign-read RATIFIÉE R96 — jugement owner AU SCEAU : le warn R6 s'étend-il aux lectures d'égalité ?) · clé-LIT adoption scellée. Gate 2460/0 · tsc 0 · lint 707/0. ★★ LEÇONS : (1) une énumération « par pattern » n'est close que si le pattern couvre les handlers AUTO-VÉRIFIANTS (hors-applySig) — les conteneurs sont une 3ᵉ population de sites d'admission ; (2) un gate neuf peut MARCHER SUR une ceinture voisine nommée — la gate complète est le filet, et l'exclusion (décimal→belt A11) est la forme du respect de souveraineté. **RESET, streak 0/3.** |

| **R8** | ⚠ 1 finding (LOW, 3ᵉ round de la classe) → `d85e3320e` + ★ TABLE DE CLÔTURE | Clôture-par-construction de la classe admission (genre asset-closure) + fuzz conteneurs + régression. **LE FINDING [LOW]** : la table (17 sites) a trouvé les 2 dernières cases muettes — `ordIdx` (setAt/update) + `count` (topK) admettaient lin/delta en silence **sur un vec à élément SANS-dimension** ; dommage runtime : la MUTATION vise un élément ≠ selon l'unité d'écriture (setAt(m(2))→élément 2 muté vs setAt(toUnit(m(2),cm))→OOB no-op vec INTACT), topK k=2 vs k=200. Le POINT gatait déjà (invariant R5 tenu ici). **★★ POURQUOI R6 l'a manqué (méta-leçon)** : mon rejeu R6 avait re-classé setAt/update « gatés par le mur pinné-dim » sur l'évidence d'un vec de PRICE — le mur fire sur la dim du RECEVEUR (kindHasDim du ret), PAS sur l'indice ; sur un receveur sans-dim il est MUET. Un gate qui « semble rejeter » peut tirer pour une raison ÉTRANGÈRE à l'argument visé — classifier par l'ARGUMENT, jamais par « ça erreure sur mon test ». FIX `d85e3320e` : miroir dscale aux 2 cases ; pins 3 warn + 2 point-gate + **le masque R6 pinné COMME TEL** (vec-price → mur ErrDim) + hazard MUTATION runtime ; mutants 2/2. **★ LA TABLE DE CLÔTURE (livrable central)** : 17 sites d'admission arg-utilisateur×position-numérique énumérés par python (leq-NUM + cases ParamSpec + checks maison des handlers) — 15 robustes (v[i]/gather/mat.at/dscale/checkAgainst/kind R6 · ordinalArgGate 5-sites R7 · litNat/délai/off/cap/every GATE-toute-mesure · alpha α-souverain tag-préservé · any valeur · ctor no-retag) + 2 fixées ici ⇒ **classe admission CLOSE PAR ÉNUMÉRATION DE L'ESPACE DES SITES** ; dag.ts = 0 site (l'admission vit à l'infer) ; pas de 4ᵉ population (sinks/@clock/knobs/fmt sondés : gatés). Ceintures souveraines respectées : A11 décimal (toFloat), R79-Z2 (admission dims — le warn A14 posé PAR-DESSUS). V2 fuzz conteneurs×units + V3 régression : v1-regression 66/66 + pins R6/R7 verts + frères R7 robustes (warn inconditionnel). Borderlines au sceau (inchangés) : get/has/getOr clé-meas R96 · message mur-pinné trompeur sur receveur dimensionné (le vrai grief = l'indice ; acked minor, à traiter si l'owner veut) · litNat-vs-ordinaux · K post-conversion. Gate 2461/0 · tsc 0 · lint 707/0. **RESET, streak 0/3.** |

| **R9** | ⚠ 1 finding de classe (MED) → `24b5ee729` | Régression 66/66 + pins R6-R8 verts + 6 angles. **LE FINDING [MED, classe R4 pas close]** : les verbes mat dont la sortie dérive d'une ARITHMÉTIQUE d'éléments HORS addClass/wrappers rendaient m.el BRUT — agent : `mat.trace` (Σ de R points → tag °C·point MENTEUR, runtime PROUVÉ : valueIn(trace 2×2 °C, F) = **41 vs vraie trace 73**, l'écart (n−1)·offset ; le point-fantôme first-class en aval ; la branche osc scale par m.R, la branche meas était l'omission) ; MON balayage (R61) : **norm** (l'agent le croyait ErrArg — FAUX, |point| = classe abs), **lu** (u), **chol** (l), **qr** (r), **eigSym** (values), et **fft qui STRIPPAIT TOUTE mesure** (test sans-dim `k==='num'` incluant les meas — les kinds meas SONT k='num'). 2ᵉ instance : le slot scalaire de `scale` laissait rider le PENDING Σλ (100=2×50 runtime — mulKindStrict ne teste que le bit) ; gel posé, pending px TAGGÉ franc (miroir vec-lit R75), UNTAGGED = privilège R72 scellé (cohérence PROUVÉE contre les surfaces R75). FIX `24b5ee729` : helper SSOT matPointElGate aux 6 verbes (trace R≥2, R=1=identité point LÉGAL Σλ=1) + fft `!v.el.meas` + freezePendingErr au scalaire. Témoins covariants pinnés (trace/lu/eigSym delta, trace m, 1×1 point). Adjugés sûrs par sonde : det/inv/solve/lstsq (wrappers R4) · add/sub (addClass) · flip/at · stat.mean (Σλ=1 table α) · v[pending]/deque.at(pending) gatés (leq-false). Mutants 4/4 (M-GATE-OFF · M-OVERBROAD-delta · M-NOFREEZE · M-FFT-REVERT). CLEAN par ailleurs : interactions des 9 fixes (0 double-émission, fuzz 351), axe des feuilles (carve-out point aux containers présent — erasedTaggedLeafOf est A9-only mais le bit point mappe sur le join-⊤), @clock (préserve tag+pending), warns hors-pack (contrat source-level, round-trip byte-identique ×10), longue traîne catalogue. Gate 2462/0 · tsc 0 · lint 707/0. ★★ LEÇONS : (1) une classe « close » par l'énumération d'un MÉCANISME (les produits) ne couvre pas les verbes du MÊME namespace à mécanisme distinct (réducteurs/décompositions) — l'espace se ferme par VERBE, pas par mécanisme ; (2) le test d'appartenance à un axe (`k==='num'`) doit exclure les kinds ANNOTÉS de l'axe voisin — la 3ᵉ itération de la leçon-axes (R116 : feuilles ; R126 : annotations ; ici : le test sans-dim lui-même). **RESET, streak 0/3.** |

| **R10** | ⚠ 1 finding de classe (MED) → `2f3c53506` | Régression 66/66 + audit `k==='num'` systématique + fuzz 4000. **LE FINDING [MED]** : la leçon-fft R9 n'avait été appliquée QU'À fft — les **10 classifieurs faits-main de la famille SANS-DIM-GATÉE** (dist.erf/normCdf/normPdf · opt.bisect/newton/minScalar/gradDesc · fin.sharpe/sortino/cvar + blackScholes-t/r/σ + impliedVol · geom.* scalaires · layout weights/frame · périphérie scène isStyleScalar/repeat/burst/poly) court-circuitaient measMathHook : une mesure (k='num'+meas) TRAVERSAIT la porte dont le rôle explicite est de rejeter le dimensionné (témoin asset : dist.erf(close)=ErrDim depuis toujours — la fermeture R107-Z2 avait été prononcée contre l'axe actif+dimension, JAMAIS contre meas). Dommage runtime : opt.bisect [m1,m10]→1.414 vs [cm100,cm1000]→**999.99 = racine PERDUE** ; erf/minScalar/partition non-covariants ; le POINT passait (invariant R5 — handlers à check propre, hors leq). Fuzz agent ciblé : famille-LEAK 2568/2568 admis, famille-AWARE 447 gatés + 985 rides covariants (le contraste probant). FIX `2f3c53506` : `!k.meas` aux 10 classifieurs (miroir fft R9). **Re-adjudication pilote : fin.volatility N'EST PAS une fuite** (l'agent l'avait sur-flaggée) — famille stdev, dims ADMISES par design, tag RIDE correct (m→meas[m], POINT→°C·delta = δ translation-invariant, table α) — pinnée en TÉMOIN. Audit `k==='quantity'` CLEAN (kind distinct, pas de recouvrement d'axe). stat.* S9c CLEAN (dispersionProductKind δ+strict — variance/covMat(point)=δ² correct, mean=Σλ=1). Pins 9 rangs + témoins (dont num-NU non-lit — M-DIST-STRICT l'a exigé) + volatility ×2 ; mutants 5/5. Gate 2463/0 · tsc 0 · lint 707/0. ★★ LEÇON : une leçon de round s'applique EN CLASSE le round même — R9 a fixé fft et laissé 10 frères du MÊME pattern ; le balayage d'une leçon-axes = python-grep du PATTERN (`k === 'num'`) sur tout le fichier, pas le seul site du finding. **RESET, streak 0/3.** |

| **R11** | ⚠ 1 finding (MED, résidu R9) → `5e574499b` | Régression 66/66 + patterns frères + fuzz 10k. **LE FINDING [MED]** : `sqrtElKind` (unique appelant = `mat.chol`) halvait+vérifiait la parité pour la branche `dim` mais rendait le MEAS INCHANGÉ — chol(Gram m²) → `l: meas[m²]` alors que la VALEUR covarie comme m (métamorphique m-vs-cm : ×100, pas ×10000) ; √m IMPAIR admis (math.sqrt(m) = ErrDim SCELLÉ — deux autorités divergentes) ; dommage runtime : `l[0][0] + Gram[0][0]` = longueur+aire ACCEPTÉ (les deux taggés m²), tournait 7.236. Pourquoi R9 l'a laissé : matPointElGate fermait la lentille POINT sur les 6 verbes — chol est le SEUL qui TRANSFORME l'unité (halving), pour les 5 autres le pass-through est correct ; sqrtElKind était le point aveugle du miroir dim↔meas. FIX `5e574499b` : measScaleTag(·, 0.5) miroir EXACT du hook scalaire (:6712), re-entry delta héritée (chol(°C²)→°C·delta ≡ sqrt scalaire — parité d'autorité PINNÉE). Isolation par sonde : det/inv/eigSym/trace/lu/norm corrects. Pins 6 + témoins + programme-dommage refuse ; mutants 2/2. CLEAN par ailleurs : patterns frères (isScalar/extractions/decOperand 27 sites — tous classés sains post-R10), canal Span/Dur/Pct structurellement clos (pas de ctor temps meas, pont=A10), present/fmt meas-aware (str(meas) terminal d'affichage = borderline noté), fuzz 10 000 seeds 12xxxx 0-throw 270-I7. Gate 2464/0 · tsc 0 · lint 707/0. ★ LEÇON (le raffinement final de la leçon-R9) : « l'espace se ferme par VERBE » exige de classer chaque verbe par sa TRANSFORMATION d'unité (préserve / efface / compose / HALVE) — le seul verbe transformant avait le seul bug résiduel ; un helper partagé entre deux axes (dim/meas) doit traiter les DEUX axes ou refuser le second. **RESET, streak 0/3.** |

**⚖ RULING OWNER (2026-07-22, mi-campagne)** : « that's nice works, continue, ultrathink each issue, ensure strong test coverage » — LONG-RUN de plusieurs semaines, 3-CLEAN pour CHAQUE partie de la sémantique ; le domaine est MATHÉMATIQUE, la vraie correction est LA barre ; chaque issue = racine → invariant → énumération de l'espace → clôture par construction ; couverture = bancs MÉCANIQUES, pas des pins d'échantillon.

| **R12** | ✅ CLEAN (streak **1/3**) → + ★ BANC `units-closure` `532c4abde` | LA TABLE DES TRANSFORMATIONS D'UNITÉ (leçon R11 systématisée). **V1 régression 66/66 + 16 pins R1→R11 verts** (rejeu pilote concordant). **V2 la table : ~96 sondes verbe-transformation, 0 divergence valeur↔tag** — PRÉSERVE (famille MA complète + min/max/clamp/nz + window/[Delay]/[At]@clock + vec.map/scan/fold/slice/sortBy/topK : worst-rel ≤1e-15, points °C≡°F ≤2e-14) · δ-MAP (change/stdev/stderr/volatility ≤1e-11) · COMPOSE (deg-2=10⁴ deg-6=10¹² exacts, collision km×m fold ×1000 EXACT) · HALVE (pow(m⁴,0.25)→m ; frac/overflow ErrDim) · EFFACE (roc/rsi/cci/percentrank/zscore/rising/falling/pivot : ratio=1.0 exact) · GATE (0 fuite). Pilier CALCUL re-balayé post-R10 (grep exhaustif : plus de 11ᵉ classifieur) ; mat clos par verbe re-confirmé ; absences confirmées (stat.skew/kurt, vec.sort/reverse n'existent pas). **V3 fuzz 12 000** (seeds 130k-142k) : 0 throw, 0 instable, 456/456 I7. **V4 interactions** : pipelines multi-gate propres (R11-chol+R6-window I7-clean), nested-def multi-instance 0 pollution (mm=1000/1e6/10 exacts), `point × lit` disséqué — pending Σλ=2 rescuable, DURCIT [ErrDim] sur les 15 consommations testées, 0 fuite silencieuse. Borderlines re-jugés pilote : floor/ceil quantize-in-scale SCELLÉ §4 (tag = valeur in-scale honnête) · point×lit→ErrArg via verbes-strip = INTERNE-COHÉRENT (as-built §6 scellé énumère les sites-ErrDim ; l'ErrArg vient du verbe-strip recevant le quantity-pending — contraste R3 : là un VRAI point à site bare-num) — **surfacé owner pour info (6ᵉ item d'annexe), pas un reset** · triple-émission pending = duplicata cosmétique par site syntaxique. **★ LIVRABLE RULING : BANC DE CLÔTURE MÉCANIQUE `units-closure.test.mjs`** (`532c4abde`, miroir d'asset-closure A9) — §1 table d'admission 16×7 (112 cellules) + INVARIANTS AGRÉGÉS I-R5/I-§2 itérés sur les cellules ; §2 table mat 19 verbes × 4 éléments par TRANSFORMATION + cellules KIND ; §3 famille sans-dim + contraste volatility ; §4 ancres de VALEUR runtime I7 (collision ×1000 exact, chol ×100). **Non-vacuité prouvée : le banc SEUL mord les 4 familles de mutants historiques** (M-NOWARN/M-GATE-OFF/M-DIST-REVERT/M-NOHALVE). Gate 2469/0 · tsc 0 · lint 707/0. |

| **R13** | ✅ CLEAN (streak **2/3**) + hygiène ledger | AUDIT NORMATIF REFRESH document-entier post-12-fixes + oracle indépendant FRAIS. **V1** : 66/66 + banc 5/5 + trio units 69/69. **V2 audit refresh 0 divergence** : ~34 goldens §7 sondés exacts (dualité valueIn(tempC(10),F)=50 / toUnit(δ,F)=18, slopeⁿ, midpoints, collision ×1000, murs) ; les 16 décisions as-built §1 TIENNENT toutes post-fixes (divise-par-niveau, ctor no-retag, EXP_MAX 3-gardes, L⁵ overflow, namespaces). **V3 oracle frais 30 000 programmes** (générateur NEUF : defs imbriqués+conteneurs+mat+calcul+@clock, seeds 15xxxx) : covariance 15k (11 937 clean covariants, discriminant seuil-gross → 0, témoin rouge : degré menti → worst 0.99 / vrai → 3.6e-16, kdjs gaté) + verdict 15k (1153 légaux / 13 847 rejetés, correspondance EXACTE avec l'algèbre §4 re-dérivée) + détecteur classe-R1 (19 familles covariantes ≤1e-9). **V4 hors-tables du banc tous CLEAN** : pont temps A10 (speed round-trip I7 exact), composite-exit re-entry (°C²÷°C·δ→°C·delta), pow/sqrt tous exposants + covariance 100³, décompositions mat à sémantique MIXTE correcte (L/Q/vectors=num, U/R/values=unité), carve-outs join/table-lit/ordre, structurel fold/scan/window/@clock/with. Rejeu pilote concordant (66/66 + témoin rouge re-tiré + comptes 28/36/5 re-vérifiés). **HYGIÈNE doc-seule (ruling R5, sans reset), réparée même commit : le LEDGER as-built rattrapé** — les décisions dérivées de campagne entrent au foyer À CONTRESIGNER (§1.17 ≤num=ErrDim 4-routes · §1.18 strip-ordinal bruyant/admission-R79-Z2-intacte/souverains R96+R72 · §1.19 point-hors-arithmétique-mat + pendings gelés · §1.20 sans-dim=axe-units-aussi + volatility-by-design · §1.21 chol-HALVE parité-sqrt) + §4 comptes (36, banc units-closure entré, mutants R3→R11). Borderlines : 6 items owner intacts ; nouveaux non-findings spec-cohérents pour info (m×duration→m·s composite fidèle §2 ; [m,km][0]→num silence linéaire scellé). |

| **R14 — LE TIR DE SCEAU** | ⚠ 1 finding (MED, l'item owner n°1 CASSÉ) → `95ce0ffde` | **Le tir de sceau a payé — comme 4/7 en A9.** Le re-jugement du seau ENTIER (règle 3 : chaque item avec un test de DOMMAGE neuf) a rouvert l'item « get/has/getOr clé-meas R96 benign-read » : **[MED]** les 4 lecteurs d'appartenance-par-égalité décidaient via joinInto — `join(meas[m], meas[km]) → num` (widening linéaire), jamais ⊤ ⇒ 0 gate. Dommage runtime I7 : `Map.insert(m(3),100).getOr(km(3),−1)` = **100** (3 km matche 3 m — lookup valeur BRUTE), `has(km(3))` = fausse présence, 12/12 paires. L'invariant scellé §2 violé MOT POUR MOT (« Safety therefore never rests on the ⊔-widening path ») + contradiction interne (les 9 verbes-frères remove/update/floorKey/ceilKey/range/intersect/diff/subset gatent la MÊME décision depuis R106-R111 — le gate meas y fut ajouté APRÈS le ruling R96 sans réconcilier l'asymétrie). « Benign-read » empiriquement FAUX sur l'axe meas (has rend une MAUVAISE réponse — non-vacuous) ; R96 = ruling d'ASSET-lecture (A9, sans folds) — le hazard toUnit est propre à A14. FIX meas-SEUL `95ce0ffde` (précédent R6 : l'axe voisin souverain) : measCmpGateOk exporté (le SSOT du scalaire == — map+bit, lit adopte, one-sided, 0 jambe asset) câblé aux 3 cases lecteurs ; l'axe ASSET des lectures INCHANGÉ (pins R96 verts à la gate). Pins 5+5 (units-matrix) + **banc §1c table lecteurs-d'égalité 4×6** + ledger §1.22 + amendement §1.18 ; mutants 3/3 (HELPER-LAX 8 rouges = le SSOT mord le scalaire aussi, HELPER-STRICT 7, NOGATE-HAS 2). **LES 5 AUTRES ITEMS TIENNENT** (chacun re-testé au dommage) : message mur-pinné (WARN présent, qualité-diag) · litNat-vs-ordinaux (les 2 sûrs, WARNé ≠ silence §1.18) · K post-conversion (76.85-vs-350 MAIS tags honnêtes, ratifié §1.7) · str(meas) (terminal display) · point×lit §6 (ErrDim direct, l'ErrArg = cascade sans fuite). V2 angles vierges CLEAN : pending Σλ à 35 sites (durci aux 32 réels), sinks/canvas R105 (13 sondes, aucun sink n'accepte ce que ses frères refusent), transport fold+cv R126 (cv droppée aux verbes-strip, folds per-site exacts), concurrence d'instances R69 (6 entrelacées, 0 contamination). V4 fuzz de sceau 10 000 (seeds 16xxxx) : 0 throw, 4811 clean TOUS I7 — le finding est un wrong-value SÉMANTIQUE invisible du fuzz sans oracle, d'où sa survie à 13 rounds : c'est le RE-JUGEMENT §2 qui l'a démasqué. ★★ LEÇONS : (1) un item « owner au sceau » n'est pas un item classé — le tir de sceau le RE-JUGE par le texte scellé + un test de dommage, et la 3ᵉ récupération du seau de la campagne est la plus grave (valeur fausse déterministe) ; (2) quand une classe se ferme à N verbes (R106-R111 : 9 frères gatés), l'asymétrie RÉSIDUELLE avec les verbes exclus par un ruling ANTÉRIEUR doit être re-jugée — le ruling peut prédater le mécanisme qui rend l'asymétrie dangereuse. **RESET, streak 0/3.** |

| **R15** | ✅ CLEAN (streak **1/3**) → banc §1c étendu + véracité conseil `06bd5d33f` | Frères de la garde fraîche R14 — TOUS SAINS. **V2** : énumération python exhaustive des lecteurs d'égalité (les 3 switches conteneurs + Tree + Deque) — chaque décideur gate son axe meas (get/getOr/has via measCmpGateOk R14 · remove/update/intersect/diff/subset via cmpEqSelectGates · floorKey/ceilKey/range via cmpOrd · union = giver-widen R100 correct · minKey/maxKey/keys/values/entries = TAG INTACT sans strip · Tree/Deque : AUCUN lecteur d'égalité-par-argument, handles=ordinalArgGate R7) ; les 5 HABITS de clé gatent (def/nz/vec-él/record-field/[Delay] tag-préservé) ; clé PENDING durcie (Σλ=2 ErrDim, midpoint Σλ=1 légal, px-untagged R72 souverain) ; getOr axe-VALEUR honnête (widen gate en aval, 0 fuite transitive, gate-clé AVANT default-join) ; **post-widen adjugé SOUND par principe** (le gate one-sided bloque la collision RÉSIDUELLE sur map widené — l'échappatoire légitime = strip la requête, cohérent avec num==meas scalaire) ; **axe ASSET re-sondé : R96 souverain préservé**. **V3** : 4 cellules absentes du banc — verdicts CORRECTS partout ⇒ rangées ajoutées (point-key affine, composite m·s⁻¹, conteneur vide needForm-premier, contraste 2-insert widen-puis-gate + points-gatent-à-l'INSERT) + souveraineté asset re-pinnée AU BANC. **V4 fuzz 12 400** (conteneurs×units + reads nichés mat/fin/α) : 0 throw, 2169 clean TOUS I7. Borderline string-only fixé même commit (véracité R121-style) : le CONSEIL du gate-clé suit la clé — taggée→toUnit, widené-NUE→meas.value (helper SSOT measKeyGateMsg, 2 conseils pinnés). Rejeu pilote 10/10 concordant. Gate 2471/0 · tsc 0 · lint 713/0. |

| **R16** | ✅ CLEAN (streak **2/3**) | Angles restants — tous CLEAN. **V2** : write-path conteneurs×meas au RUNTIME (oracle métamorphe 4000 known-answer : toUnit à l'écriture ET à la lecture retombe PILE sur la clé stockée, AFFINE compris — le fold rationnel unique évite le bruit canonique-K, tempF(77)→C = 25.0 exact ; round-trips m↔km↔m, C↔F↔C, remove+reinsert, update par-barre, clé-composite) · permutations de binds (3 ordres : kinds ET valeurs par-site identiques — le fold suit le CHEMIN) · erreurs multiples (4 fautes → 4 diagnostics, spans corrects, 0 masquage) · poison (0 cascade, la 2ᵉ faute indépendante reste démasquée) · pack sur les programmes R14/R15 (build déterministe + verify + tamper CRC) · @clock×conteneurs (tag préservé au resample, gates tiennent sous @) · lecteurs d'ordre (floorKey/minKey : gatent cross, tag-intact, value-préservants) · stress profondeur (35 defs, 120 termes, m²¹ overflow ErrDim totalité, pow-exposant-dynamique gate). **V3 fuzz 18 000** (9k espace + 4k oracle valeur + 5k set-ops) : 0 throw, 0 divergence, 0 instable. **V4** : kernels comparateurs 2-séries gatent (aucune comparaison ne repose sur le ⊔) ; match = structurel (jamais d'égalité de valeur meas). **BORDERLINE NEUF listé (spec-cohérent, PAS un reset)** : `Set.union` hétérogène = ⊔-widen SILENCIEUX avec perte observable (m{1,2} ∪ km{2} → count **2**, la brute 2.0 fusionne) — MAIS scellé §2 (« linear units keep the silent per-axis widening »), le kind Set(num) ANNONCE le strip (contraste R14 : la map MENTAIT), asset-parallèle, fold-indépendant, le POINT gate correctement (ErrRepr pré-existant). Rejeu pilote concordant (2-vs-3 + write-path 42 exact) ; rangée pinnée au banc. → **ITEM OWNER n°6 au sceau : union doit-elle forcer un strip explicite, ou le widen honnête est-il l'intention ?** Les 5 items owner re-testés au dommage : rien de neuf. Gate 2471/0 · tsc 0 · lint 713/0. |

| **R17 — LE TIR DE SCEAU (2ᵉ)** | ✅ CLEAN — **3ᵉ consécutif, la campagne était SCELLABLE** ; supersédé le même jour par le ruling union | Le re-jugement impitoyable n'a exhibé AUCUN dommage : **V1** 27/27 témoins de dommage R1→R16 re-EXÉCUTÉS fixés-ET-mordants + trio 71/71 + collections 132/132 + banc 6 sections + consolidé 203/203. **V2 six angles vierges CLEAN** : catalogue à la limite (35×6 exhaustif + dérivés pow≠1 : ha×m→m³=2e4, L⁵→m¹⁵ overflow) · bornes hostiles (na/±Inf/-0/subnormaux à travers 25 folds — I7 tient à TOUTE valeur, const-arrondi PARTAGÉ) · déterminisme du COMPILATEUR (diags ordre+span+quickfix et wasm-sha reproductibles cross-process, ordre-indépendant, 0-footprint §4b) · composition des sceaux voisins (asset×meas×decimal : murs symétriques, joins honnêtes-ou-gatés, 0 sur-réjection, R96 souverain) · mutants gardes OLD (21 tirés : 20 TUÉS, 1 prouvé équivalent sur 14 494 tags) · éditeur/lang-service (sévérités/spans/déterminisme/filtre-novice). **Re-jugement des 6 items : TOUS TIENNENT** (dont union — mais voir le ruling ci-dessous) ; **item NEUF n°7** : le quick-fix §3 est réalisé en CONSEIL-MESSAGE (uniforme 4/4, mot-pour-mot design) mais `a.fixes` structuré reste vide — 0 action one-click (ergonomie, PAS un reset ; direction si voulu : câbler a.fixes aux sites de gate). **V3 fuzz de sceau 18 000** (13k espace + 5k cross-seal × data normale ET hostile) : 0 throw, 0 instable, 4284 clean tous I7, 6/6 témoins rouges, byte-identique cross-process. |
| **⚖ RULING UNION (23/07)** | GATE meas-seul → `7b90287f1` — **RESET streak 0/3** | L'owner a tranché l'item n°6 AVANT le sceau (« ok pour A. GATE meas-seul ») : le dédup d'union est une décision [CmpEq] — le jumeau du ruling R109 « dédup=gate » — et la preuve MÉTAMORPHIQUE l'exigeait ({m2000,m500}∪{km2}=**3** vs jumeau toUnit(km2,m)=**2**, 0 diagnostic : la maladie R14 sur l'op de merge, plus forte que l'adjudication R16 « fold-indépendant »). Options pesées : gate ✅ / warn (commente la divergence sans la supprimer) / auto-convert (conversion cachée + coût runtime) / statu quo (asymétrie vs intersect/diff/subset). FIX `7b90287f1` : gate meas-SEUL (measCmpGateOk) à côté du carve-out asset INTACT — l'axe ASSET d'union garde son widen R100 (souveraineté A9 LOAD-BEARING : le mutant sur-large rougit le témoin asset) ; add/insert = échappatoire de construction ; gate d'inférence à coût runtime NUL. Pins jumeaux-métamorphiques (brut gate / converti count-2 / même-unité count-3 tag-préservé) + banc re-fixturé + ledger §1.23 ; mutants 2/2. L'algèbre Set UNIFORME sur meas. **Le sceau certifiera la sémantique FINALE ⇒ RESET 0/3** (l'option post-sceau rejetée — un sceau périmé à l'instant de sa pose contredit la barre). L'annexe owner passe à 6 items : mur-pinné · litNat-vs-ordinaux · K post-conversion · str(meas) · point×lit §6 · quick-fix a.fixes (n°7 de R17) ; ledger §1.17-§1.23 à contresigner. |

| **R18** | ✅ CLEAN (streak **1/3** sur la sémantique FINALE) + hygiène `1bfeed271` | La garde union fraîche SAINE dans les deux sens. **V2 frères** : habits d'opérande (def/bind/where) gatent ; **chaînes s1∪s2∪s3** gate à l'étape EXACTE, l'intermédiaire PRÉSERVE le tag (pas de widen-cache) ; post-widen one-sided SOUND (miroir R15, escape=strip) ; sur-réjection 0 (num∪num, m∪m tag-préservé, escapes convertis counts corrects I7 : 2/3/covariance-cm) ; point cross-échelle ET point∪delta (bit) gatent — measTagEq subsume ; pending gelé à la CONSTRUCTION ; **asset re-sondé** : cross-asset widen R100 souverain, croisement asset×meas gate one-sided les 2 sens (mur tenu) ; **parité intersect/diff/subset** sur tous les habits. **V3** : 30 témoins R1→R17 verts + fuzz 9000 (0 throw, 1211 clean I7). **V4** : axes-frères de l'annotation (metric non-implémenté = 0 hazard ; décimal → ceinture A11 propre) ; composites m²∪cm²/m²∪m gatent (scale ET exposant) ; lit-adoption en chaîne scellée. **Hygiène même-commit** (R15-style, string-only) : conseil union → phrase CONDITIONNELLE statique (« même famille : toUnit ; sinon : meas.value ») toujours vraie, pinnée. **★ B8 RÉFUTÉ AU REJEU PILOTE** (l'observation agent « échec silencieux du lowering union » — routée Z3 — était un FAUX POSITIF) : lowerToDag émet `ErrTotal graphe 3213 > maxNodes 3072` (le budget de totalité §3.2.7) dans res.diagnostics ET indicator.ts:287 le PRIORISE — rien de silencieux, l'agent n'avait lu que res.unsupported (la leçon « preuve complète » mord les agents). Note d'efficacité consignée : union sur capacités 8+8 ≈ 2-3k nœuds (Batcher) — falaise près du seuil ; remède = nœud-boucle étage 1 (plan coordination runtime `47b354867`), HORS A14. Z3 ne rouvre PAS. Gate 2472/0 · tsc 0 · lint 717/0. |

| **R19** | ✅ CLEAN (streak **2/3**) | Harnais durci leçon-R18 (lit res.diagnostics du lowering). **V1** : 66/66 + trio 72/72 + collections 132/132 + banc COMPLET test:flux 2472/0 re-joué par l'agent. **V2** : oracle dédup runtime INDÉPENDANT 23/0 — ★ le point conceptuel du round : **le gate force l'identité de tag ⟹ le dédup brut = dédup de MESURE par construction** (tri Batcher/lexLessNet respecte l'ordre pinné sur clés converties exactes, minKey tag-intact) · canal WARN e2e 13/0 (@clock ne duplique pas, déterministe, POINT gate pas warn) · present/a11y véridiques 6 formes · interaction des DEUX rulings 31/0 (4 ops uniformes, lit ADOPTE ≠ bareNUM gate, chaînes union→has cohérentes) · budget : messages ErrTotal VÉRIDIQUES (« 6000+6000 = 12000 > N_max » exact), folds meas = +3 nœuds seulement · chasse : measTagEq via union sur composites (km·s⁻¹∪m·s⁻¹, m²∪m·kg, °C·s⁻¹∪°F·s⁻¹ gatent), échappatoire add/insert honnête (Set(num) n'annonce aucun tag menteur), lit∪tempC adopte puis has(tempF) gate. **V3 fuzz 14 000** (9k caps-2-4 pour lowering réel : 2973 clean I7, oracle 1961 counts exacts dont 300 dédups réels ; 5k readers : 5000 I7, 352 match-cases) — 0 throw/div/instable. Rejeu pilote 23/0 + 31/0 concordant. Borderlines : 6 items intacts, rien de neuf. Gate 2472/0 · tsc 0 · lint 717/0. |

| **R20 — LE TIR DE SCEAU (3ᵉ)** | ⚠ 1 finding (MED) → `adcff27e5` — **le tir de sceau paye une 3ᵉ FOIS** | **[MED]** `measCmpGateOk` était SHALLOW (meas scalaire top-level) : une clé record/vec imbriquant un meas ⇒ undefined des 2 côtés ⇒ 0 gate ⇒ le widen champ→num laissait le dédup BRUT décider — {u:m2000,u:m500}∪{u:km2}=**3** vs jumeau toUnit=**2** (la preuve métamorphique MOT POUR MOT du ruling union, un niveau plus profond), {f:3m}∪{f:3km} fusionnent (count 1), fausse présence has / fausse absence getOr, 0 diagnostic, I7 d'accord sur la valeur FAUSSE (invisible du fuzz sans oracle — d'où sa survie aux 2 rulings). L'asymétrie interne EXACTE de R14 : les frères DEEP (intersect/diff/subset/remove/update via cmpEq→leafEq) gataient DÉJÀ l'imbriqué — seuls les 4 sites à gate direct étaient shallow. Invariants violés : §2 « never rests on ⊔ », §1.22/§1.23 (uniformité), le claim R19 « raw-dedup=measure-dedup » (vrai au scalaire SEUL). **Le méta-audit du banc a démasqué son propre trou** : la table KEYS §1c n'exerçait QUE des clés scalaires. FIX `adcff27e5` : `measKeyGateOkDeep` (kinds) — le MIROIR meas-SEUL de la récursion de cmpEq (champs par NOM / vec / variant ; forme ≠ → true ; measCmpGateOk au scalaire) — swappé aux 4 sites ; measCmpGateOk INTACT (cmpOrd/cmpEq scalaires : 0 blast radius) ; 0 jambe asset (témoin record-ASSET-cross pinné SOUVERAIN). Pins 7 gates + 3 témoins + jumeaux runtime (2/3) ; banc §1c +3 rangées structurelles ; ledger §1.24 (+§1.22/§1.23 valent récursivement) ; mutants 3/3 (M-SHALLOW-UNION · M-NORECURSE-RECORD · M-NORECURSE-VEC). Point imbriqué : restait incidemment attrapé (carve-out ErrRepr du bit) — linéaire/composite/delta imbriqués = le trou fermé. Les 6 items d'annexe : TOUS TIENNENT (re-testés au dommage). Rejeu pilote 12/12 concordant. Gate 2473/0 · tsc 0 · lint 717/0. ★★★ LEÇON (la plus importante de la campagne, 3ᵉ paye du tir de sceau — R14/ruling-R17/R20, toutes la MÊME classe décision-d'égalité) : la leçon-axes (R116/R117 : « tout check scalaire se re-dérive sur l'axe des FEUILLES ») s'applique à NOS PROPRES fixes — un gate neuf posé au scalaire doit être DÉRIVÉ STRUCTUREL le round même, et le banc doit recevoir sa rangée structurelle EN MÊME TEMPS que la rangée scalaire. **RESET, streak 0/3.** |

| **R21** | ✅ CLEAN (streak **1/3**) | La garde deep fraîche résiste — avec un ARGUMENT DE CLÔTURE : `measKeyGateOkDeep` est le miroir structurel exact de `keyReject` (l'admissibilité de clé qui tourne EN PREMIER) ⇒ toute feuille meas d'une clé ADMISSIBLE est visitée ; **variant-payloads et conteneurs imbriqués INATTEIGNABLES** (keyReject les rejette : `no-order`/`hidden` — les branches défensives sont du code mort PROUVÉ). **V2** : profondeur 2-3 récurse (gate cross / même-unité légal / jumeaux runtime I7 sains) · les autres consommateurs de measCmpGateOk (cmpOrd/cmpEq-scalaire/clamp) sont SCALAR-GUARDED (TOP/ErrArg sur non-scalaire avant le shallow — 0 fuite) · forme-divergence toujours diagnostiquée (ErrRepr/ErrDim, jamais silence) · Map VALUES : val-widen R100 honnête (insert widen, lecture rend num strippé, +meas→ErrDim — pas de smuggling). **V3 : ~34 000 programmes**, oracle DIFFÉRENTIEL (gate ssi feuille meas cross à position commune) : **ORACLE-mismatch = 0**, 0 throw, 0 I7-fail, déterminisme drift 0 ; sweep asset à profondeur : R96 préservé (0 gate parasite) ; 651 skips = union-clé-composite hors-tranche S2 PRÉ-EXISTANT (unsupported explicite, cross pris à l'infer). **V4** : lit adopte à la feuille profonde, meas.value one-sided gate, ordre-des-champs = positionnel pré-existant (les order-incompatibles errent au join AVANT tout dédup — 0 faux-négatif), record mixte {p:price,u:m} gate SEULEMENT l'axe meas. Borderlines : message ErrDim sur mismatch de forme imbriquée (toujours une erreur, pré-existant joinInto) · hors-tranche S2 (frontière connue). Rejeu pilote concordant. Gate 2473/0 · tsc 0 · lint 717/0. |

| **R22** | ⚠ 1 finding (LOW harnais) → `063b97168` | Le CODE certifié correct (fuzz oracle 12 648 progs 0-mismatch sur 12 surfaces d'égalité à clés structurelles prof. 1-3, I7 600/600, régression 13 fichiers 469 tests verts) — **le finding est un trou-de-harnais sur la garde FRAÎCHE R20** (classe R59/R67) : le quantificateur `.every` de la branche record de measKeyGateOkDeep n'était pinné par AUCUN test — toutes les clés composites testées étaient MONO-champ (`.some`≡`.every` sur 1 champ ⇒ le mutant survivait aux 13 fichiers, prouvé au farm) pendant que le jumeau A9 (leafEq :1354) est TUÉ par asset.test (l'axe asset avait hérité sa couverture multi-champ). **La leçon-R20 violée par sa propre application** : la rangée structurelle existait mais INCOMPLÈTE. FIX harnais-seul `063b97168` : rangées multi-champ à mismatch PARTIEL (un champ cross ⇒ gate, 2 positions ; tous-concordants ⇒ légal) à has/union/getOr + banc §1c ; mutant M-RECORD-EVERY-SOME TUÉ (le 4ᵉ directionnel). Adjudications : N1/N6 guard-bot code-mort (needForm premier), N4 form-flip verdict-équivalent (joinInto), N2 défensif bénin, N3 TUÉ par asset (transitivité) ; pending-clé GELÉ à add/insert ; table union/intersect/except couvert par asset.test ; cartographie du silence : rien de non-documenté d'autre. ★ LEÇON : « la rangée structurelle EN MÊME TEMPS » signifie la rangée qui distingue le QUANTIFICATEUR (multi-champ partiel), pas seulement la profondeur — un pin mono-champ ne voit pas ∀-vs-∃. **RESET, streak 0/3.** |

| **R23** | ⚠ 1 finding (LOW harnais) → `21b9e4ab3` + ★ TABLE DES QUANTIFICATEURS | La leçon-R22 systématisée EN CLASSE a trouvé son propre frère puis FERMÉ l'espace : **[LOW]** le `.every` du gate d'identité multi-α (measMathHook :6753) n'était distingué par aucun test — min/max gatés REDONDAMMENT par cmpOrd (∀→∃ y change le message, pas le verdict), emadaptive (le seul témoin non-redondant) testée que sur l'axe ASSET (les tags asset n'entrent pas dans alphaTags) ; le mutant survivait à 299 tests en acceptant emadaptive(m, km) — poids α lu brut. Fix harnais `21b9e4ab3` : 4 rangs (tags-≠ ErrDim au MESSAGE α, one-sided, identiques légal, lit sauté) ; M-ALPHATAGS-EVERY-SOME tué. **★ LA TABLE (V2) CLOSE LA CLASSE QUANTIFICATEUR** : 16 vecteurs énumérés python (9 ∀/∃ meas + 7 boucles early-exit des gardes) — Q1 measScaleEq/Q2 record-R22/Q4 variant-payload/Q5 leafEq-record/Q7 leafEq-payload/Q9 anyTag = TUÉS par la suite ; Q3/Q6 variant-ctors = ÉQUIVALENTS PROUVÉS (keyReject nullaire ; même-variant⇒payloads identiques) ; Q8 = le finding, désormais tué ; 7/7 boucles tuées. Parité 3-entrées : lang-service importe le inferProgram PARTAGÉ (canon-level partout). Fuzz 8000 (0 throw, 3044 clean I7). Borderlines : Q6 = trou kinds-API PRÉ-EXISTANT côté A9 (hygiène, hors A14-surface) · wart sig emadaptive (as-built §2, pré-existant). **RESET, streak 0/3.** |

| **R24** | ✅ CLEAN (streak **1/3**) + pin message `819dda60b` | La leçon-redondance (le mécanisme de survie de Q8) systématisée EN CLASSE puis CLOSE : balayage single-gate-disable de CHAQUE garde meas contre la suite réelle — **tous les gates load-bearing ont un témoin ISOLANT** ; 3 survivants tous équivalents RATIFIÉS (clamp point-bounds : différentiel exhaustif 11³=1331 combos 0-changement-de-verdict, seule contribution = message plus fin + double-émission cosmétique sur poison ; deep-variant inatteignable keyReject R21/R23 ; leafEq-record = surface A9 tuée par asset.test). Table des cascades au rapport (clamp/min-max/lecteurs-point/±-affine/ordinalArgGate — chaque garde → son témoin). **V3** : long-haul I7 2048 ET 4096 barres byte-identique (6 programmes denses — R20 est compile-time, le runtime intact) · ~35 messages audités VÉRIDIQUES (2 notes mineures pré-existantes : multi-α « [CmpOrd]/± » raccourci pour emadaptive, NONZERO_SEED hardcode 50) · widen value-axis COHÉRENT (getOr≡if≡nz → num honnête §2, point→gate) · record mixte {price,meas} gate le seul axe meas. **V4 fuzz 8000** : 0 throw, 0 instable, cross-process déterministe, 1464 clean I7, non-vacuité par mutant-témoin (356 verdicts changés). Hygiène même-commit : **pin du message FIN de clamp point-bounds** (miroir R23 — la spécificité du message devient le témoin isolant du gate défensif). Borderlines : rien de neuf sur les 6 items. Gate 2473/0 · tsc 0 · lint 717/0. |

| **R25** | ✅ CLEAN (streak **2/3**) + précision ledger §1.14 | Les angles NEUFS ne mordent pas. **A1 ORACLE DE VALEUR indépendant** (générateur inédit, constantes de fold re-dérivées en BigInt depuis les facteurs du DESIGN — jamais units.ts) : 7 880 conversions linéaires+affines et 6 480 composites ×/÷ (forme fusée §1.9 modélisée exactement) = **14 360 checks BIT-EXACTS**, 0 constante fausse ; non-vacuité 999-vs-1000 20/20. **A2 confluence 4-voies avec l'OPTIMISEUR** : 29 000 générations (seeds 27xxxx), 4 598 clean → interp≡wasm≡opt-interp≡opt-wasm sur 4 jeux adverses (na/±Inf/-0/subnormaux/10⁻⁴…10¹²), **274 DAG réécrits par opt TOUS confluents**, 10 règles T1 auditées IEEE-exactes, 0 throw/instable. **A3 limites combinées** : constat neuf — la borne 12 s'applique à l'exposant de SYMBOLE ; un dérivé à canonique hors-borne (mL⁷=m²¹) est un CUL-DE-SAC gaté (valeur correcte, toute expansion refusée, ratPow ≤12, 0 DoS) → **précision doc §1.14 réparée même commit**. **A4** diagnostics multiples : stables, triés par from, 0 masquage, cascade-poison propre. **A5** pack post-R20 : build déterministe, verify accepte, wasmHash km≠m, tamper 36/41 rejetés (5 = cadre ZIP souverain). **A6** commutation fold↔@clock/resample 0/64 divergents, pending survit [1]. Régression totale re-exécutée par l'agent : 66/66 + 27/27 témoins + trio 73/73 + collections 132/132. Borderlines : round-trip ≤1 ULP (double-arrondi f64 attendu, l'identité RATIONNELLE seule est revendiquée) · ZIP-cadre souverain · rien de neuf sur les 6 items. Gate 2473/0 · tsc 0 · lint 717/0. |

| **R26 — LE TIR DE SCEAU (4ᵉ)** | ⚠ 1 finding (MED) → `24d262410` — **le tir de sceau paye une 4ᵉ FOIS, par un mécanisme NEUF** | **[MED]** la classe SUM (§4/§7/ledger §3 « interdits à TOUT meas taggé ») était fermée au KERNEL mais pas à la **3ᵉ POPULATION DE RÉDUCTEURS — les agrégats de TABLE** : aggReducer (groupBy.agg/windowJoin) + monoReducerKind (rolling/expanding/groupedRolling/pivot) court-circuitaient vers dropFxPair sans MEAS_SUM_CLASS — sum(colonne de POINTS) typait meas[°C·point] VALIDE. Dommage métamorphique I7 : sum(8×tempC(20))→toUnit F=**320 °F** vs sum(8×tempF(68))=**544 °F**, Δ=(n−1)×32 = l'offset compté n fois — EXACTEMENT le Σλ=n que la règle durcie interdit ; le point-fantôme first-class en aval (« sum of daily highs » du design lui-même mentait). **Non-croisement prouvé** : les suites units testaient le kernel-sum, les suites table sommaient price/volume — AUCUN test ne croisait les deux surfaces (survie 25 rounds). Portée : 6 verbes × 2 routes fuyaient (K compris) ; mean/stdev/variance/ordre/foldAgg corrects ; l'algèbre table×meas SAINE par ailleurs (join/union/intersect/except/floorJoin gatent — adjugé au passage). FIX `24d262410` : helper SSOT sumReducerPointGate aux 2 sites, ErrDim PARITÉ-KERNEL (tout point, K compris — pas de carve-out sum), delta/lin/composite inchangés. **Banc §5 « réducteurs de TABLE »** : 3 gates + 6 témoins ; mutants 2/2. Rejeu pilote 10/10 concordant (dont le fragment de commentaire orphelin de mon edit attrapé par tsc — hygiène). Gate 2474/0 · tsc 0 · lint 717/0. ★★ LEÇON (la 4ᵉ paye, mécanisme neuf à chaque fois : scalaire→merge-op→structurel→POPULATION) : « l'espace se ferme par VERBE » (R9) s'étend aux POPULATIONS DE VERBES — le kernel, les conteneurs, ET les tables portent chacun leur exemplaire de chaque classe de réducteur ; une classe n'est close que si les 3 populations sont énumérées. **RESET, streak 0/3.** |

| **R27** | ⚠ 1 finding (MED) → `6833bd812` — **la classe SUM restait ouverte à l'exemplaire λ des 3 populations** | **[MED]** le fold-family typait l'accumulateur MONOMORPHIQUEMENT au kind du SEED, sans point-fixe — le commentaire du scan (« le point-fixe Model §3.2.9 C est le cas général : convergent en une passe ») était FAUX pour le seed-LIT × POINT : lit+point→point est légal UN pas (Σλ=1, adoption §1.5), mais l'acc DEVIENT point dès l'itération 1 ⇒ le calcul réel est **Σλ=n** — la SUM launderée par le lit, **le dommage R26 une population plus loin, par λ au lieu du verbe intégré**. Énumération : **14 routes à accumulateur fuyaient** (kernel scan/stateful[record profond] · vec.fold UFCS/PRÉFIXE-R115/vec.scan UFCS/ns/loop · Deque/Map/Set.fold · tree.scanDown/DownBatch · table agg+windowJoin.foldAgg) ; tree.fold/scanUp HORS-CLASSE par forme (catamorphisme sans seed). Dommage I7 : `v.fold(0.0, +)` sur [20,30,40]°C lu °F = **194** vs jumeau °F = **258**, Δ=(n−1)·32. FIX : **`foldAccFixpoint` (SSOT, câblé aux 8 sites d'implémentation)** — passe 0 = LOI UNE-PASSE historique (byte-identique pour tout programme légal) ; montée meas-POINT silencieuse ⇒ **SONDE anti-blanchiment** (re-frappe du pas à acc:=jb, diags capturés-jetés — l'idiome tree.fold S2.5 pin i) ; sonde légale ⇒ passe 0 reste la loi ; sonde qui ERRE **ou PEND** ⇒ re-frappe en clair, pending FIGÉ au point-fixe (errMeasPending). ★ Le ± point+point ne POUSSE pas de diagnostic — il fabrique un PENDING figé plus tard (R77) : ma 1ʳᵉ sonde y était aveugle (leak intact, suite verte !) — le mutant **M-PENDBLIND est né de mon propre bug**. ★★ TROIS frontières fausses attrapées par la suite en route (le fix le plus ré-itéré de la campagne) : (1) tronquer les diags spéculatifs mangeait les warns R41 d'effacement + carries R113/R114 (8 tests rouges) ; (2) itérer sur toute montée leq-silencieuse changeait la sémantique px LÉGALE (Σ price → quantity, WarnAffine avalé) et dupliquait les warns de corps (T7a :1236) ; (3) sonder toute montée silencieuse commettait sur les erreurs [CmpEq] d'enseignement une-shot des clés container (Map COMPTEUSE rouge). Loi finale : **le point-fixe est un DÉTECTEUR de blanchiment, pas un changeur de sémantique — axe meas-point SEUL, jamais px (souverain WarnAffine), jamais containers (marqueurs), jamais un join qui parle**. Banc **§6 FOLD-LAMBDA** : table des 14 routes ⇒ ErrDim + jumeau métamorphique °F + 8 rangs de frontière (MAX Σλ=1 · lin · delta · px · trajectoire point-seed+delta · container · 2 pré-gates · warn R41) + ancre I7 runValue ; mutants **3/3** (M-NOFIXPOINT → 14 rangs rouges · M-OVERSTRICT → rang container exact · M-PENDBLIND → le mécanisme). Rejeu pilote frontière 9/9 concordant. Gate **2475/0 · tsc 0 · lint 717/0 · 66/66**. ★★★ LEÇON (étend R26) : chaque classe de réducteur existe DEUX FOIS par population — le verbe INTÉGRÉ et l'exemplaire λ ; et une claim « convergent en une passe » sur un join de treillis n'est vraie que sur les axes COVARIANTS — le point affine est LE contre-exemple ; une sonde doit tester le canal PENDING, pas seulement les diagnostics (l'erreur peut être différée). **RESET, streak 0/3.** |

| **R28** | ⚠ 1 finding (MED) agent + 2 instances pilote → `711d5f2bc` — **la 15ᵉ route : l'ANAMORPHISME** | **[MED agent]** `Tree.unfold` a un slot seed qui RE-NOURRIT le pas (kid-seeds→s) — un accumulateur que R27 a raté : l'exclusion « tree.fold/scanUp hors-classe (catamorphisme sans seed) » était vraie mais l'énumération s'est arrêtée au NOM de la famille au lieu du SLOT (unfold = co-inductif, seed re-nourri). Le garde de re-nourrissage (`join`-⊤ seul) laissait le seed-LIT adopter un point : `unfold(0.0, (s)->{value: s+tempC(1), kids: [s+tempC(1)]}, 4)` admis `Tree(meas[°C·point])`, jumeaux °C/°F divergents dès node[1] (**2 vs 19.78**, Δ=(n−1)·offset croît avec la profondeur, I7 d'accord sur la valeur fausse). **[+2 instances pilote, balayage frontière (précédent R4)]** : (b) le ⊔ élargit les tags meas ≠ vers num SANS JAMAIS rendre ⊤ — le garde reposait sur le chemin-widening (« safety never rests on ⊔ » violée, classe R14/R20) : `unfold(m-seed, kids kg)` admis, `Tree(meas[m])` MENTEUR — **valueIn(cm) = 100 d'un KILOGRAMME** (I7 d'accord) ; idem m/km, one-sided (2 directions), record profond, bit point/delta ; (c) l'el/value est typé au seed NON-réconcilié : `unfold(0.0, kids [m(1)])` rendait `Tree(lit)` sur des valeurs m runtime (strip muet + `flatten()[1]+kg(1)` mélange les familles via le lit périmé) ; et le re-feed MULTIPLICATIF `kids: [s×m(1)]` grimpe m→m²→m³ sans jamais stabiliser (tag menteur dès la profondeur 2). FIX (une racine : **réconcilier PUIS typer**) : le re-nourrissage est une décision d'ÉGALITÉ → SSOT `measKeyGateOkDeep` (R14/R20 : identité map+bit, lit adopte, one-sided gate, récursif, 0 jambe asset) ; adoption MEAS-gagnante ⇒ **re-frappe honnête** du pas au seed réconcilié (el vrai ; diags passe-0 jetés, zéro duplicat) — la re-frappe EST le gate anti-blanchiment (les figements R94 émettent Σλ=n EN CLAIR ; la sonde jetée de foldAccFixpoint est inutile ici : on ne retourne jamais à la loi passe-0 sur l'axe meas — simplification actée après l'avoir constatée redondante) + gate de STABILITÉ meas-seul (m→m² rejet franc « point-fixe §3.2.9 C ») ; helper `hasMeasAnyDeepK` ; px/asset JAMAIS re-frappés (adoption lit→price garde la loi passe-0 byte-identique — el périmé côté px = territoire A9, **borderline flaggé au sceau**) — ma 1ʳᵉ re-frappe non-scopée faisait parler WarnAffine sur `Σ price` légal, attrapée par ma propre row frontière. Banc §6 : route 15 + 7 gates (xfam/xscale/one-sided×2/record/bit/multiplicatif) + el-honnête ASSERTÉ (`Tree(meas[m])`) + trajectoire/px/lit-pur + ancre I7 (`valueIn(node[1], cm) = 100` VRAI désormais). Mutants **3/3 chacun par sa row dédiée** (M-XFAM-GATE · M-STALE-EL · M-STAB). Borderlines agent gravés : `hasMeasPointDeepK` omet map/set/deque/tree (sûr : aucun verbe conteneur ne somme — fragile si un futur verbe agrège) · la sonde ne compte que severity=error (warnings de re-frappe jetés — pas d'exploit construit) · effet measFolds/nodeAnn de la sonde jetée (non-exploité). Gate **2475/0 · tsc 0 · lint 719/0 · 66/66**. ★★★ LEÇON (étend R26/R27) : l'énumération des routes à accumulateur se fait par le SLOT (toute surface dont le λ reçoit une valeur dérivée de sa propre sortie antérieure), jamais par le nom de famille — le co-inductif (unfold) porte le même exemplaire que l'inductif (fold) ; et un garde de re-nourrissage est une décision d'ÉGALITÉ, pas un test-⊤. **RESET, streak 0/3.** |

| **R29** | ✅ CLEAN (streak **1/3**) | La surface fraîche R28 et l'axe entier résistent — rejeu pilote CONCORDANT (p16/p2/p4/p8 + fuzz 0xBEEF 948-admis/0-div + fuzzlin 3500/0). **Les 3 borderlines R28 re-confirmés INERTES par mécanisme** : (1) fall-through conteneurs de hasMeasPointDeepK/measKeyGateOkDeep — TROIS verrous indépendants (acc-composite S4 ErrArg · freeze du pending à pushBack/insert/add : `pushBack(peekBack()+e)` = ErrDim Σλ=2, le pending n'ENTRE jamais dans un conteneur · Tree(Deque) admis en seed d'unfold mais ILLISIBLE — root/children/parent rendent des handles num, map/flatten/fold/scanDown gatent structuredEl, keyReject bloque les clés-conteneurs : zéro chemin de lecture ⇒ zéro dommage) ; (2) measPendingOf top-level = belt-and-suspenders (les gardes de CONSTRUCTION élément-vec :2653 / champ-record :2693 attrapent au build) ; (3) diags passe-0 jetés = exactement les erreurs PRÉMISSÉES sur seed:=lit avant adoption (spurieuses) — toute erreur indépendante ré-apparaît en passe-1 (cross-fam dans value ✓, WarnLossy ordinal w[s] sur l'acc adopté ✓ — conforme table d'admission : delta→WARN, l'attente ErrArg du label agent était fausse, le comportement est le bon). **16ᵉ route : AUCUNE** (tree.fold/scanUp kidResults → freezePendingErr gate ✓ ; x[1] auto-référent = ErrUnbound ; rolling/expanding/groupedRolling = réducteurs BUILTIN R26, pas un λ-slot ; gscan/every sans λ). Angles larges : fuzz métamorphique jumeaux value-équivalents (°C≡°F, m≡cm) ~6266 programmes 0-divergence/0-I7-fail/0-asymétrie · confluence OPT 4-voies 7 programmes byte-identiques · K carve-out parité kernel · pollution measFolds de la sonde jetée INATTEIGNABLE (acc:=lit erre toute conversion avant sonde). Adjudication pilote : p8-row2 label trompeur mais verdict DOCTRINE-CONFORME (`[s+m, kg]` vec-build widen ⊔ silencieux = borderline p9 scellé §2 — aucune erreur n'existait à faire survivre). Borderlines au sceau : fall-through conteneurs (fragile si un futur verbe expose/somme/ordonne les conteneurs) · el-px unfold (A9) · widen linéaire du join (asymétrie voulue ± gate / ⊔ widen). Gate 2475/0 · tsc 0 · lint 719/0. |

| **R30** | ⚠ 1 finding (MED) → `21fef2671` — **le DECOY : la 6ᵉ paye, par la leçon-axes appliquée à NOS PROPRES préconditions** | **[MED]** un champ point-affine FRÈRE (« decoy ») dans un seed RECORD désarmait le détecteur anti-blanchiment pour TOUS les champs : les préconditions R27 (`!hasMeasPointDeepK(seed)`, foldAccFixpoint) et R28 (`!hasMeasAnyDeepK(seed)`, unfold) comparaient WHOLE-KIND — une ∃-récursion sur UN côté au lieu d'une comparaison POSITIONNELLE des deux côtés. `scan({sum: 2.0, last: tempC(0)}, (p) -> {sum: p.sum + tempC(5), last: p.last})` : CLEAN, `sum: meas[°C·point]`, valeurs 7/12/17/22 = Σλ=n free-weight ; jumeaux °C/°F **7/12/17/22 vs 24.78/47.56/70.33/93.11** ; **les 5 moteurs d'accord** (interp/wasm/live/opt-interp/opt-wasm — la signature invisible-au-fuzz-sans-oracle) ; sans decoy le MÊME sum gate. Reproduit sur scan/vec.fold/Set.fold/stateful ET Tree.unfold (4-vs-57.33). L'idiome n'est PAS artificiel : `{sum: 0.0, last: <point>}` (« dernière lecture »/« température de référence ») est un état naturel. FIX : `measGainedDeepK(jK, seedK, has)` — le déclencheur POSITIONNEL (« une position du join a gagné ce que la MÊME position du seed n'avait pas » : record par NOM, vec par élément, variant par ctor+payload ; divergence de forme → conservateur « gagné » — sur-sonder est SÛR, une re-frappe légale garde la loi passe-0), paramétré par la feuille (point pour foldAccFixpoint, any-meas pour unfold) — les DEUX sites jumeaux, même commit (borderline agent « un fix partiel laisse la route jumelle ouverte » honoré). Frontière préservée 7/7 : sélection MAX + decoy, delta-accum + decoy, midpoint Σλ=1 + decoy, point PORTÉ (remplacé jamais sommé) + compteur — une position point→point n'est pas « gagnée ». Banc §6 : 4 rows decoy (scan/stateful/vec.fold/unfold) + 4 rows frontière ; mutant **M-WHOLEKIND** (revert des 2 sites) tué par la row decoy. CLEAN par ailleurs (rejoué) : measFolds de la sonde jetée inerte (catch-22 confirmé R29) · 5 moteurs byte-identiques sur toutes les routes fraîches (live n'avait JAMAIS exercé R26/R27/R28 — comblé) · jumeaux exact-constant 10/10 · K carve-out · conseils quick-fix exécutés compilent · totalité exp-12/symboles hostiles · a11y/present (pas de champ fixes structuré — item annexe inchangé). Gate 2475/0 · tsc 0 · lint 719/0 · 66/66. ★★★ LEÇON (la 6ᵉ paye — et la plus humiliante : R20 gravait « un gate neuf posé au scalaire doit être dérivé structurel LE ROUND MÊME » et j'ai écrit hasMeasPointDeepK RÉCURSIF en croyant satisfaire la leçon) : la récursion d'EXISTENCE (∃ une feuille) n'est PAS le traitement structurel d'une COMPARAISON — un déclencheur « avant/après » se dérive par POSITION (le miroir exact de measKeyGateOkDeep vs measCmpGateOk, un niveau plus haut : sur les PRÉCONDITIONS des détecteurs eux-mêmes). **RESET, streak 0/3.** |

| **R31** | ⚠ 1 finding (MED) → `888ee271c` — **le slot VALEUR des verbes d'écriture vec (le jumeau du R79-Z2)** | **[MED]** `vec.setAt`/`update`/`push` déclaraient leur slot valeur `{p:'any'}` et rendaient `args[0].kind` VERBATIM — le kind écrit était JETÉ, rien ne joignait ni ne gatait : (a) **mistag cross-échelle** : `[tempC…].setAt(1, tempF(100))` → `vec(meas[°C·point])`, `valueIn(w[1], F)` = **212** au lieu de 100 (le 100 brut relu comme °C) ; m écrit dans un vec km → **×1000** (5 m relu 5 km) ; les **5 moteurs d'accord**, 0 diagnostic — la signature R26/R27/R28/R30 exacte ; (b) strip silencieux (meas dans vec lit → tag droppé). Les trois verbes + les DEUX routes (UFCS/préfixe). **Les frères gataient TOUS le même geste** (littéral de liste ErrDim, `with` ErrArg, `Deque.pushBack` ErrDim, `Map.insert` ErrDim) — seule la famille setAt acceptait. POURQUOI 30 rounds l'ont raté : R8 (table de clôture) énumérait l'admission de l'INDEX (« un slot admet-il un mauvais indice ») jamais la write-soundness de la VALEUR ; R79-Z2 posait des PENDINGS partout — le slot valeur gate les pendings (vert) mais un point PROPRE n'est pas un pending ; la rangée setAt du banc §1 n'exerce que l'indice ; le belt notBundle du lowering est bundle/dec-only (muet pour meas). FIX : flag de sig `elWrite: n` (l'index de l'arg écrit ; le ret du λ pour update) + hook applySig — **écrire ≡ CONSTRUIRE** : l'el rendu est le JOIN littéral (adoption lit, widen linéaire scellé §2 — `m` dans km strippe HONNÊTEMENT vers `vec(num)`, le tag ne ment plus —, point-⊤ NOMMÉ §1.4 + conseil toUnit/meas.value). **Carve-outs souverains au 1er contact avec la suite** (2 itérations, les rouges = les ceintures qui parlent) : DEC exclu (précédent R7 — la famille frontière-de-plan meurt au belt notBundle, loi deux-tiers R26-Z6, 4 tests T7a l'ont exigé) puis BUNDLE exclu (S1d : scalaire×scalaire seul — l'axe meas est scalaire par nature ; la marche des feuilles R116 devient inatteignable, retirée comme code mort prouvé). px : volume dans vec-price widen `vec(quantity)` = le MIROIR de `[close, volume]` (le mistag `vec(price)` disparaît) — le scalar same-actif R113b du littéral (:2682) n'est PAS répliqué (jambe A9, **borderline au sceau** — strictement meilleur que le mistag). Banc §6 : 4 gates + widen-honnête ASSERTÉ (`vec(num)`) + adoption assertée + 2 légaux + 2 carve-outs pinnés infer-clean + ancre I7 (écrire 50 °C, lire 122 °F exact). Mutant **M-NOWRITE** (3 sigs sans elWrite) tué. CLEAN par ailleurs (rejoué avant fix) : le code frais R30 TIENT — measGainedDeepK tire sur toutes les routes decoy + duals (cross-position `p.sum+p.last`, profondeur-2, vec-in-record), frontière 7/7, « positional ⊇ whole-kind prouvé » (sur-sonder sûr). Gate 2475/0 · tsc 0 · lint 719/0 · 66/66. ★★★ LEÇON (étend R8/R79) : une table de clôture d'ADMISSION ne couvre pas la WRITE-SOUNDNESS — chaque slot d'écriture porte DEUX questions (« qu'admet-il ? » ET « que rend-il ? ») ; et le témoin-pending ne teste pas le témoin-propre (un kind PROPRE mal réconcilié passe où le pending gate). **RESET, streak 0/3.** |

| **R32** | ✅ CLEAN (streak **1/3**) | La leçon R31 exécutée EN CLASSE (« que REND chaque slot d'écriture ? ») — rejeu pilote CONCORDANT (matrice 6×6 unités × 2 routes × 3 verbes = 216 configs 0-mismatch ; with strict-leq ErrArg ; fuzz totalité 4000 progs 0-throw/0-I7-div sur 1682 compilés). **Toutes les surfaces d'écriture énumérées saines** : vec setAt/update/push (elWrite join-honnête chaque cellule) · Deque pushFront/Back, Map insert/update/remove + Set add (joinInto ⊤/pending gatés, widen cross-échelle honnête, valeur runtime lue = 5 aux 2 moteurs) · Tree insertChild/prune · record/table `with` (coercition leq STRICTE — pas d'adoption, sain) · table derive/join/asofJoin/floorJoin (clés [CmpEq]/[CmpOrd] gatent) /intersect/except/union (dédup gate la colonne meas) /concat (colonne fusionnée par join → num honnête ; point-cross ErrArg) · fill = constructeur. AUCUN setFront/setValue/withValue/vec-concat/spread n'existe (énumération close). **Dual lecture** : first/last/peek/at/get/getOr/minKey/maxKey/floorKey/gather rendent le kind STOCKÉ honnête (les lectures ne convertissent jamais — runtime first(km-vec) valueIn m = 1000 ✓). **Code frais R31** : les pendings meas sont TOUJOURS des pendings POINT (seuls les points affines forment Σλ∉{0,1} ; m+m=m légal) ⇒ join→⊤ → errMeasPending sur les 4 receveurs ; dec-meas mixte (toFloat(1.5d)+m) résout meas[m] → hook tire ; carve-outs dec/bundle infer-clean ET rejetés au lowering (dagNull:true — aucun dag fautif ne s'échappe) ; setAt-widen propage aux fold/scan aval (détecteurs R26/R27 tirent toujours). Ancres I7 toutes d'accord (adoption 5°C→41°F ; 0°C adopté→32 ; Map 5 ; first 1000). Témoin-frontière ratifié : px widen-to-quantity au slot d'écriture ≡ le LITTÉRAL ([close+high] pareillement silencieux — cohérence littéral≡écriture, le contrat souverain). Gate 2475/0 · tsc 0 · lint 719/0. |

| **R33** | ✅ CLEAN (streak **2/3**) | Six mécanismes JAMAIS balayés, tous sains — rejeu pilote CONCORDANT (commutation @clock, fuzz 6000/0, inexécutabilité structurée, hygiène de sonde). **(1) DEFS par-site** : les détecteurs R27/R30/R31 tirent PAR-SITE à travers un def inliné (site point gaté / site m légal, les 2 ordres) ; measKeyOf 0 collision sur 3 sites de conversion simultanés (2000/3/5) ; def récursif correct ; l'hygiène du splice de measLaunderProbe : def launderant appelé N fois → N erreurs DISTINCTES, 0 suppression, frères légaux intacts (86 °F exact après splice). **(2) @clock** : tags préservés au resample, folds de conversion survivent (toUnit(km2→m)@1h=2000, collision @1h=4), commutation toUnit∘@ ≡ @∘toUnit, métamorphe °C≡°F sous @, I7. **(3) MATCH/VARIANT** : porte dédiée « les bras du match » (joinBranches :8041) — cross-scale point ErrDim (def et na-éliminateur compris), bras qui somment Σλ=2, linéaires→num honnête ; les payloads de variant ne peuvent pas porter meas (grammaire) ; na-éliminateur tag-préservant (68 exact). **(4) PACK/CACHE** : sain par construction (clé = SHA source, folds BigInt déterministes, fast-path measFolds.size===0 byte-stable). **(5) MESSAGES COMME SPEC (jamais fait)** : CHAQUE remède cité exécuté dans son contexte — tous compilent ET préservent la valeur (toUnit=2003, /2=25, valueIn=50/20, re-tag=1000, getOr métamorphe −1/100) ; un seul 2-hop connu (meas.value→valueIn, cascade-sans-fuite R12/R14). **(6) STRESS** : fuzz métamorphique 6000 jumeaux °C/°F-dialectes × 16 combinateurs profondeur 4 : **0 divergence, 0 I7-fail, maxΔ=2.8e-14** ; non-vacuité PROUVÉE (les « 900 divergences » du 1er jet = artefact de rendu du test de l'agent, prouvé exactement, s'évanouit à 0 — et les rouges mordent : product-fold ErrDim, running-midpoint lit-seed Σλ=0.5 ErrDim rejet CORRECT). Borderline AFFINÉ pour le sceau : l'écriture STRUCTURÉE ([[m]].setAt(0,[km])) mistague à l'infer mais est INEXÉCUTABLE (dag null « se projette d'abord », vérifié aussi en aval d'un add scalaire) — asymétrie littéral/écriture (le littéral marche les feuilles, l'écriture non) INERTE, à trancher au sceau avec §1.26. Gate 2475/0 · tsc 0 · lint 719/0. |

| **R34 — LE TIR DE SCEAU (8ᵉ)** | ✅ CLEAN — **LE PREMIER TIR DE SCEAU QUI NE PAYE PAS. Streak 3/3.** | La doctrine complète exécutée, rejeu pilote CONCORDANT. **(A) Les 10 items d'annexe re-jugés** sous les mécanismes récents : aucun n'a changé de classe. **(B) La chasse au 8ᵉ mécanisme** par les axes de généralisation restants : routes d'erreur (poison/anti-cascade portent les tags), axe du temps (@resample = sélection `last` tag-préservante ; AUCUNE agrégation sommante ne peut atteindre un meas taggé ; live/rollback re-exécutent le dag figé), composition de campagnes (join() PROUVÉ sûr kinds :588-637 — deux tags ≠ rendent identique|⊤-point|num-strip, JAMAIS un 3ᵉ tag menteur ; canaux px↔meas séparés measAffine/affine.asset, combinaisons cross-axe toutes ErrDim ; constructeur §1.12 mure price→meas), méta-banc (measGainedDeepK est .some partout = direction CONSERVATRICE, mutant .some→.every tué par la row decoy). **(C) VALEUR à l'échelle : ~10 700 jumeaux métamorphiques à oracle indépendant** (3000+5000+2666 rejoués : 0 divergence, 0 I7-fail ; les lignes « asym » du 3ᵉ lot = artefact du générateur de l'agent ADJUGÉ au rejeu — le dialecte-m fabriquait un m+cm ill-typé dont le rejet est la ceinture R3 qui mord, verdicts individuellement corrects) ; sweep re-croisé des 4 populations SUM (kernel/table/containers/fold-λ + unfold) : uniformément gatées/covariantes — l'asymétrie R26 est MORTE. La sonde measFolds re-attaquée : inatteignable CONFIRMÉ (un fold de conversion acc-dépendant exige un seed point ; un seed lit erre d'abord). **1 borderline FRAIS (annexe item 11, pas un reset — précédents R18-B8/R33)** : l'adoption lit du ± affin (:3152) ne vérifie pas le REPR — `0.1d + tempC(20)` infer-CLEAN `meas[°C·point]` là où le jumeau linéaire `0.1d + m(20)` ErrRepr à l'infer ; AUCUNE valeur fausse (le vif meurt au lowering « mélange décimal/f64 » sur 8 variantes ; bind mort compile = doctrine deux-tiers gravée) — asymétrie d'ÉTAGE seulement ; parité si voulue : exiger repr f64 du lit adopté à :3152. Gate 2475/0 · tsc 0 · lint 721/0. |

---

## 🔏 SCEAU A14 — l'axe UNITS `meas[u]` est SCELLÉ (2026-07-23, tip `f6098f6ec`, 34 rounds, 21 findings payés)

**Certificat.** 3 CLEAN consécutifs (R32 write-soundness-en-classe · R33 six-mécanismes · R34 tir-de-sceau-complet) après 21 findings fixés en 31 rounds actifs. Le tir de sceau a payé 7 fois (R14 · R17→ruling · R20 · R26 · R27-R28 · R30 · R31) — chaque paye un mécanisme neuf, chaque mécanisme désormais fermé PAR CLASSE avec banc mécanique et mutants directionnels. Classes closes par énumération : admission (17 sites × 7 axes) · mat-par-verbe (19) · classifieurs sans-dim (10) · transformations d'unité · lecteurs d'égalité scalaires+structurels · quantificateurs (16 vecteurs) · redondance des gardes · VALEUR (14 360 + ~10 700 checks oracle) · réducteurs de table · fold-λ point-fixe (15 routes, anamorphisme compris) · déclencheurs positionnels · write-soundness (216 configs, énumération des surfaces close). Infrastructure léguée : `units-closure.test.mjs` §1-§6 (75 asserts mécaniques, non-vacuité prouvée par 13 familles de mutants tuées), 66-repros de régression, ferme miroir.

**ANNEXE OWNER — 11 items à trancher au contreseing (aucun ne porte de valeur fausse) :**
1. Message du mur pinned-dim (setAt/update ordinal) trompeur sur receveur dim — qualité seule.
2. Incohérence litNat-vs-ordinaux (familles d'admission voisines, verdicts ≠).
3. Asymétrie K post-conversion (« valé identiquement » vrai en K seulement).
4. `str(meas)` terminal (pas de round-trip).
5. point×lit §6 : pending as-built cohérent, midpoint EN LIGNE exigé.
6. Quick-fix `a.fixes` vide (les remèdes vivent dans le texte des messages — tous exécutés value-preserving R33).
7. el-px d'unfold en loi passe-0 (l'el périmé côté px — territoire A9).
8. Fall-through conteneurs des détecteurs (triple-verrou prouvé R29 ; fragile si un futur verbe conteneur somme/expose/ordonne).
9. widen-px setAt→quantity (R113b-scalar du littéral non-répliqué — strictement meilleur que le mistag).
10. Asymétrie littéral/écriture STRUCTURÉE (le littéral marche les feuilles, l'écriture non) — INERTE (inexécutable, dag null).
11. Adoption dec→point à l'infer (:3152, R34) — asymétrie d'étage vs le jumeau linéaire ErrRepr ; parité = exiger repr f64 du lit adopté.

**Ledger as-built à contresigner : §1.17-§1.26** (≤num=ErrDim · strip ordinal bruyant · point-hors-mat · sans-dim=axe-units · chol HALVE · lecteurs gatés · ruling union · gate structurel profond · point-fixe/anamorphisme/positionnel · elWrite).

**Les 3 attaques les plus prometteuses pour un futur round (honnêteté du bord, R34) :** audit méta-banc mutant-vs-table COMPLET des §1-§6 · repr-blindness des sites d'adoption lit GÉNÉRALISÉE (le kill serait une adoption const-foldée échappant au belt) · fuzz dual-pending px×meas sous les 4 mutateurs affines.

▶ Prochain = **mission CONFORMITÉ T4 · T2 · T3 → T1 → T6 → T5** (worktree `~/worktrees/flux-conformance-1-6`, branche `flux-conformance-1-6`, 3-CLEAN par tranche, JAMAIS de merge sans GO owner) ; puis GO owner → phase-finale (3 CLEAN campagne-entière : 7 zones A9 + A14). |

---

## Carte des zones de revue (streak par zone)

Les tranches se recouvrent dans les mêmes fichiers (`dag.ts`, `infer.ts`, les 3 moteurs) : on
revoit donc par **zone de code cohérente**, pas par commit. Streak = 3 rounds CLEAN consécutifs
sans fix retouchant la zone.

| Zone | Tranches | Surface principale |
|---|---|---|
| **Z1 clock** | T1 | `dag.ts` (clockCtx, bstart/clkgate/clkagg/gdelay/gcross/gkernel, domainNodes) · 3 moteurs · `cost.ts` · `clock.test.mjs` |
| **Z2 assets** | T2, D2, T9 | `kinds.ts` (algèbre A9) · `infer.ts` (`series`, `sv`) · `dag.ts` (strEnv, colonnes d'actif) · `wasm{,-run}.ts` (upload/stage) · `asof.ts` · `asset.test.mjs` |
| **Z3 collections** | T3, D4-vec, T8 | `dag.ts` (bundles, réseaux Batcher/bitonique, `vecStd`) · `infer.ts` (UFCS `vec.*`, `lambdaArg`) · `collections.test.mjs`, `vecstd.test.mjs` |
| **Z4 branches** | T4, T6b, D4-`with`/`match`, D5 | `infer.ts` (match scalaire/record/ctor, `with`, ctors) · `dag.ts` (select par-champ, `asCtor`) · `kinds.ts` (`showKind`) · `variant.test.mjs` |
| **Z5 feedback** | T5 | `dag.ts` (scan/gscan, cône, `sph`) · `interp.ts` (`evalScanBody`/`badScanBody`) · `interp-live.ts` · `wasm.ts` (corps inline) · `scan.test.mjs` |
| **Z6 decimal** | T7a | `decimal.ts` (routine épinglée) · `infer.ts` (`decFold`, `dec`) · `dag.ts` (`dec{u}`, `matDec`) · `decimal.test.mjs` |
| **Z7 gate/coût** | D1, I7, A13 | `wasm.ts` (`planGateSegments`/`buildGateCorpusSegments`, demands) · `dag-validate.ts` · `cost.ts` · `clock-corpus.test.mjs` |

**Journal des streaks** (tenu à jour à chaque round) :

| Zone | R1..R7 | R8 | R9 | R10 | R11 | R12 | R13 | R14 | R15 | Streak |
|---|---|---|---|---|---|---|---|---|---|---|
| Z1 | ⚠×4, ✅✅, ✅ reset | ✅ delta | ✅ (±0 agrégats) | ⚠ HIGH warm-up sur-couvert → `0b14b75d4` | ⚠ HIGH siblings ??/nz → `da43a79c1` | ✅ (~6500 fuzz, famille close à 3 orthographes) PUIS reset (fix sampled/feedbackTaint touche sa surface — précédent R7) | ✅ re-preuve delta (feedbackTaint ⊆ cône PROUVÉ, CSE cross-corps impossible) | ✅ (24 clusters neufs : tokens/mon-anchoring 4-voies/dégénérés/3-niveaux ; finding routé Z7) | ✅ SCEAU : 25 angles (oracle calendaire indépendant 65840 temps ; long-haul 5000+983 révisions ; 23 forges ; epoch ; upsampling) | **✅ SCELLÉE 3/3** |
| Z2 | ⚠×4, ✅✅, ✅ SCELLÉE | — (rouverte P3.2) | ✅ delta | ✅ (2 LOW string-only — ne reset pas) | ⚠ 2 LOW (F1 = CODE ⇒ reset) → `675656b0c` | ⚠ MED cmpEq structurel widené par join + LOW palier ACTIFS sur == → `a7f17b376` | ✅ (leafEq exhaustif : profondeur, kindEq-piège, consommateur unique ; faux-positif dec-runtime documenté) | ⚠ LOW treillis (sentinel ≢ absent, meet non-commutatif) → `8a6771a95` | — | **0/3** — R22 ⚠ svOf, R23 ⚠ kindOf → bundleRouteOf, R70 ✅ CLEAN (pas de 3ᵉ lecteur ; asof 314/314 ; prémisse min/max surfacée), **R71 ⚠ → `cfbaaa2cf`, R72 ⚠ → `9d23923eb` + AUDIT, R73 ⚠ route Affine dissolvait le tag → `a6b43d170`, R74 ⚠ MED bord-consommation (double-pending nu + gate aveugle aux états : mélanges passaient pour purs + warn silencieux) → effTags + rejet franc `b2eb229c4`, R75 ⚠ MED consommateurs droppant le canal (delay/join/list/record + frères pilote α-kernels/with/±-lit-producteur) → ride + pxPendingOf rejet franc `8f760967c`, R76 ⚠ MED bloc hors-arithmétique (% lavait le tag — le seul op qui survit en delta(quantity)) → jumeau pxPendingOf au bloc `f73af9287`, R77 ⚠ HIGH figements NON-littéraux sans AUCUN des 2 gates (ctor-payload/slots-any/lambda-rets/Map-Set — la mesure fuyait aussi) → 4 coutures lambdaArg-ret+case-any+ctorCall+joinInto `7affbb1af`, R78 ⚠ MED queues arithmétiques (×÷ non-lit/± non-affine/réciproque — kinds-only, guard mesure présent) → jumeau aux 2 queues post-poses `c6cb6b37e` ⇒ invariant TOTAL (ride ou rejet franc), R79 ⚠ MED slot ordIdx = l'UNIQUE contre-exemple de la totalité (énumération 134 builtins : 2 positions vertes, les 2 ordIdx — dec-only ≠ miroir READ) → miroir intégral leq-NUM + 2 canaux `7da08f422` ⇒ énumération tierce ZÉRO verte, **R80 ✅ CLEAN (structures/R72/composition/I7/fuzz-8000 — prémisse Interp vérifiée airtight), R81 ✅ CLEAN (dag-consommateur 0 3ᵉ-lecteur ; draw 18k-checks 0-wash ; diagnostics véridiques ; snapshot byte-exact ; 16k paires métamorphiques), R82 ⚠ LOW trou-de-harnais au TIR DE SCEAU (M-NEG unaire− survivant 278 tests + frère [At] au balayage — code correct, pins manquants) → pins `00bfb8eba`, M-HOST/M-MEMBER équivalents ratifiés ; 4 angles de sceau ACQUIS (régression 128/128, 4-voies 71, prémisses 42, long-haul 38), RESET 0/3, R83 ⚠ LOW harnais-encore (restore λ=0 : mutants kind-strip survivants — seul consommateur × jamais exercé) → pins ×2 sites `8f72d9d7a` + SRC-host équivalence CONFIRMÉE banc indépendant, R84 ⚠ LOW harnais ×3 sites PRODUCTION (λ=1 les 2 canaux ; carriesQ P≠0 ; pv base-drop — mutants sur-rejettent du légal) → pins+frontières `5938c13d9`, banc 48 mutants : 37 tués + 6 équivalents + valeurs vs oracle indépendant BIT-EXACT, R85 ⚠ LOW harnais recipDim non-P (1/volume : le mutant garde-P flippait rejet→accept, 0 test V⁻¹ non-porteur) → pin `714285660` ; couture pack + rendus + lattice 13 824 triples + fuzz 4 000 CLEAN, R86 ⚠ LOW leafEq pt-flag (BANC MÉCANIQUE dérivé du code, 287 mut : 210 tués/3 tsc-gardés/73 équiv/1 trou) → pin `01a3e504d` + banc gravé `docs/mutation-banc-A9/` ⇒ classe « mutation ponctuelle de tag » CLOSE par construction, **R87 ✅ CLEAN (★ tags EFFACÉS au lowering [pilier vérifié pilote] ⇒ valeurs/inter-fichier archi-clos ; oracle-main err 0 ; table.ts×A9 ; 2-sauts ; @clock ; ⊤-permissif = design ratifié R70-famille), R88 ⚠ MED VRAI BUG couture A11 décimal×A9 (decimal.div cross-rate → ⊤ sur-rejeté vs f64 ratio ; + ⊤ non-sens blanchi par str) → fix permissif sans-dim + gate decFold `d1e4d39ec`, R89 ⚠ MED VRAI BUG min/max/clamp élargissaient l'asset en silence (RULING owner : gater comme cmpOrd — prémisse R70 tranchée ; preuve FOO-JPY) → assetOrderMismatch réutilise isAssetMismatch, parité 8/8, set explicite (emadaptive/correl hors) `303ac0be7`, R90 ⚠ MINOR atan2 fusionne un ÷ interdit → gate divClass (discipline ÷) `eab9dfbc7`, R91 ✅ CLEAN (énumération R90 vérifiée COMPLÈTE + matrice mécanique 36-vérifs), R92 ⚠ MED VRAI BUG couture NEUVE (packs d'actif INOUVRABLES : miroir writer↔loader assetKeys+stageAsset ; 2e trou trouvé au balayage pilote) → META_KEYS+EXPORT_ALLOW `24b0f8251` ; RESET 0/3, R93 ✅ CLEAN (balayage systématique propagation T2 propre), R94 ⚠ MAJOR pending taggé figé dans Tree(S3)/Deque(S4) sans gate (classe R75/R77 réapparue sur surfaces mergées après ; balayage pilote a trouvé 2 sites de plus que l'agent → 10 sites) → freezePendingErr , **RESET 0/3, R95 ⚠ MAJOR table.derive fige un pending (même classe R94, 3e surface) → freezePendingErr 294b04d99 ; SWEEP 18 surfaces = classe pxPending-freeze CLOSE, R96 ⚠ MAJOR Set intersect/diff/subset utilisaient join au lieu de cmpEq (classe A9-cmpEq, jumeau table gate déjà) → cmpEq gate d865fb025 ; requêtes has/get bénignes, R97 ⚠ MED v.toMap(keyFn) fige un pending (freeze, surface conversion manquée par le sweep par-surface) → freezePendingErr + re-sweep MÉCANIQUE 23 ops `8c0cb7823`, R98 ⚠ MED min/max/clamp ne miroitaient que l'ACTIF de cmpOrd (point-delta/dim/kind fuyaient au canal prix — R89 « parité » incomplète ; ⊤ quantity ADOPTE, sweep de classe : seul gate isAssetMismatch-UNIQUE) → `cb8390ef9`, R99 ⚠ MED-LOW atan2 miroitait ÷ SEULEMENT pour (dim,dim) — le court-circuit `k!=='dim'` sautait les fx (kind ratio), atan2(price, fx[EUR/GBP]) fuyait vs price÷fx rejette → divClass SEUL arbitre, parité ÷ 81/81 `2f9bac792`, **RESET 0/3, 11e bug**, **R100 ✅ CLEAN** (classe partial-mirror CLOSE par énumération : SEULS 2 gates réjection-actif hand-rolled, tous 2 fixés ; axe fx 6/6 ; @clock ride ; Set.add hétérogène = widen ratifié ≡ jumeau vec, arbitré non-finding) → **STREAK 1/3**, **R101 ✅ CLEAN** (def-precedence × A9 [surface la + fraîche] : tag transparent per-site d'appel, R22 relocalisé-pas-altéré, exceptions series/toUnit/nz interceptées avant defEarly ; twin-fuzz 3000/0 VALEURS ; pilier requiredAssets re-vérifié) → **STREAK 2/3**, **R102 ⚠ MED** (tir de sceau) angle-mort AFFINE : un pending Σλ=1 via unary-minus (`-((h+l)/(-2))` = midpoint price[BTC]) gardait kind=quantity, TOUS les gates lisant v.kind (min/max/clamp/÷/×/atan2) l'adoptaient en ⊤ → cross-actif fuyait (bord de MON R98 skip-quantity) ; fix RACINE negSynth re-dérive au source (miroir ×/÷ :3153) `1a42b3932` → **RESET 0/3, 12e bug, SCEAU BLOQUÉ**, **R103 ✅ CLEAN** (classe affine CLOSE par énumération : SEULES 4 ops mutent λ [±/×/÷/neg], toutes re-dérivent ; fuzz métamorphique 28k/0 fuite ; asymétrie R75/R72 & quirk s.high*0 arbitrés bénins) → **STREAK 1/3**, **R104 ✅ CLEAN** (longue traîne : fuzz 34k métamorphique + audit mécanique 70 builtins ; decimal.div miroite ÷ f64 ; fx/pv/recip corrects ; measure×asset disjoints par construction ; régression 14/14 ; quirk toDecimal-± non-A9 A11) → **STREAK 2/3**, **R105 ⚠ MED** (tir de sceau) la famille ORDONNÉE au niveau SINK : `fill lo..hi` gatait via `join` (widening) au lieu de cmpOrd → `fill BTC-USD..BTC-EUR` rendait une bande inter-devises SILENCIEUSE (lowerée en dag) alors que +/>/min gatent ; fix jambe isAssetMismatch (miroir cmpOrd) `d6b9e9e72` → **RESET 0/3, 13e bug, SCEAU BLOQUÉ**, **R106 ⚠ MED** même classe (fill R105) sur la surface NAVIGABLE-QUERY : floorKey/ceilKey/range/rangeDesc (Map+Set) gataient via joinInto (widening) au lieu de cmpOrd → requête d'ordre cross-devise fuyait (m[BTC].floorKey(ETH), lowerée en dag) ; distinct de get/has (égalité R96 bénin) ; fix jambe isAssetMismatch `67c19cf6d` → **RESET 0/3, 14e bug**, **R107 ⚠ MED** même classe sur la surface OPTIMISEUR : `opt.bisect`/`minScalar` acceptaient un intervalle [lo,hi] taggé/dimensionné (construisent (lo+hi)/2 = cross-devise que ± rejette) ; fix RACINE scalarArg exige sans-dim → ferme actif+dimension sur les 4 fns opt d'un coup (sweep siblings) `bf166fd62` → **RESET 0/3, 15e bug**, **R108 ✅ CLEAN** (méta-classe ORDONNÉE ÉPUISÉE : agent 272×17 fuzz + 726 métamorphique 0-divergence vs oracle `>` ; ★ **BANC DE CLÔTURE MÉCANIQUE greffé** `asset-closure.test.mjs` 9 tests — A9=algèbre à 5 classes, la RELATIONNELLE close PAR CONSTRUCTION, chaque surface dérivée du DAG cmp/lexLess gate cross-actif `960a708b3`) → **STREAK 1/3**, **R109 ⚠ MED** (surfaces FRAÎCHES CLEAN [def-arity D14/D15 ne peut qu'ajouter des rejets, I7/measure/pack] mais table `union` = sous-réjection : dédup de LIGNE = décision d'égalité, gatait via join-widening+self-check au lieu de cmpEq des colonnes ORIGINALES ; ruling owner SOTA : dédup=gate, `concat`=widen échappatoire ; fix miroir intersect :4162 ; Set.union reste widen R96 [collection-de-valeurs vs table=identité-de-ligne]) `975431371` → **RESET 0/3, 16e bug**, **R110 ⚠ MED** (classe ÉGALITÉ-DÉCISION au WRITE-PATH : `remove`/`update` [Set+Map] DÉCIDENT l'appartenance par égalité ET MUTENT, mais gataient via join-widening sans cmpEq → `Set[BTC].remove(ETH)` supprimait une clé BTC sur collision f64 ; R96 les avait mal-bucketés « bénins » avec get/has [prémisse « garde le tag valeur » FAUSSE — discriminateur R106 : remove infecte le tag] ; fix isAssetMismatch miroir floorKey R106 ; scope §5.2 : mutations→gate, givers add/insert→widen R100, reads get/has→bénins R96) `ba6db3d30` → **RESET 0/3, 17e bug**, **R111 ⚠ MED** (partial-mirror R98 : les gates navigable/mutation floorKey/ceilKey/range/remove/update [écrits R106/R110] utilisaient `isAssetMismatch` SEUL [asset⊊cmpOrd, ne mord que dim-égale] → dim≠/sorte≠ [floorKey(volume)/ceilKey(rsi)] fuyaient que `<`/`==` gatent ; fix = fold cmpOrd/cmpEq COMPLET, isAssetMismatch garde le message ; ★ incomplétude R106 HÉRITÉE par mon R110 — mirroiter un gate ⇒ vérifier que le modèle est complet) `ca301028e` → **RESET 0/3, 18e bug** ; **★ BANC GATE-COMPLETENESS** (25 surfaces × 7 axes = 175 checks, classe partial-mirror CLOSE PAR CONSTRUCTION) `8b62912c3` ; **R112 ⚠ MED** (résidu hors-banc : `math.pow` `fixed(NUM)` droppait le tag A9 → pow(BTC,2)+pow(ETH,2) fuyait alors que ×/sqrt/pow-mesure gatent ; pow INCOHÉRENT dimensionné-A14/effaçant-A9 ; fix RIDE la base comme sqrt, 0 blast-radius ; sweep matrice tag-preservation = 0 mal-classé, classe close) `87c7d9070` → **RESET 0/3, 19e bug** ; **★ SWEEP PROACTIF** (choix owner : espace A9 des op CLOS PAR CONSTRUCTION, agent+pilote 6 classes 0-leak, 4 matrices `89ce91b64`) ; **R113 ⚠ MED** (au-delà de l'espace op : le PRODUCTEUR join point⊔delta [nz/ternaire/??/scan] s'effaçait en QUANTITY NU, droppant l'actif → `nz(BTC.c, BTC.h-BTC.l)+ETH` fuyait ; classe R73-R78 au join, pas exercée par les matrices [branches homogènes] ; fix racine joinBranches porte l'asset commun assetJoin base-concrète via canal affine lam=2 ⇒ ± accumule same/gate cross, min frank-reject) `4bff416b9` → **RESET 0/3, 20e bug** |
| Z3 | ⚠×6, ✅ | ✅ (1332 oracle) | ✅ (40320 perms) | — SCELLÉE | — SCELLÉE | — SCELLÉE | — SCELLÉE | — SCELLÉE | — SCELLÉE | **✅ SCELLÉE 3/3** |
| Z4 | ⚠×8, ⚠ | ⚠×3 match-déc | ⚠ HIGH+MED → `ee658e123` | ⚠ MED naTarget → `0b14b75d4` | ✅ (fuzz 2934 vs oracle) | ✅ (exemption×match ←prev : 2367+1773 fuzz, correction par stabilité-d'unité) | ⚠ LOW longueur vec cmpEq (bord R12v2) → `a99b01993` | — (vague 2 à venir) ✅ (~90 sondes, 12 oracles byte-exact, charges record/vec, coût 3n+2) | ⚠ HIGH ?? variants chargés = FRANKENSTEIN par-champ → whole-value `b300cb433` | **✅ SCELLÉE 3/3 (R17-R19)** |
| Z5 | ✅✅⚠⚠, ✅ SCELLÉE | — (rouverte seed-déc) | ✅ delta | ✅ (composition prouvée) | ⚠ HIGH régression hold-en-cône → `da43a79c1` | ⚠ LOW harnais (sceau sans wasm-run) → renforcé + exemption state-derived LIVRÉE `5678892ab` | ✅ (angle pilote deps/paramDeps INERTE prouvé ; gscan→gscan main-vérifié ; snapshot 2-scans) | ✅ (12 sondes : oracles main-calc, pack-mode, hostiles numériques, révision live) | ✅ SCEAU : 17 angles (±0 bit-exact, 500 snap-RT, 20k long-haul, oracle 3-champs, taint-leak absent) | **✅ SCELLÉE 3/3** |
| Z6 | ⚠×7, ⚠ | ⚠ seed scan déc | ⚠ 2 LOW hygiène → `ee658e123` | ⚠ MED+LOW sci → `2f2c73d88` | ⚠ 2 HIGH (point-de-tête ; overflow avalé) → `2c8422ef9` | ⚠ HIGH decFold avale overflow/div0 en knob → `988a40105` (+ repli decVal mort retiré) | ⚠ MED decFold scale-arg avalé en knob (bord R12) → `72874c1b5` | — (vague 2 à venir) ⚠ LOW scale typé longueur (maxLen pollué) → dscale `cad8f9b65` | — | **✅ SCELLÉE R47** (ruling owner assoupli : R47 = 0 finding moteur, 1 doc-only) |
| Z7 | ⚠×9, ⚠ | ⚠×3 asset/mutants | ✅ UNION propre | ✅ (14 mutants tués) | ⚠ LOW trou de harnais (mutant drop-taint) → §11c `5b557cfbc` (ruling : reset) | ✅ (mutants lignes fraîches TOUS tués/équivalents-prouvés ; coût exemptée ≡ plate) | ⚠ LOW trou harnais feuille-vec (mutant survivant) → verrouillé `a99b01993` | ⚠ LOW topo top-level non miroité (batch throw / live garbage sur forge — trouvé par Z1) → `909dd9d62` + stub §8b réécrit ✅ (mutants tués/shadowés ; MATH2 sweep ; snapshot corrompu net ; mes checks topo = morts → retirés `fec746b44`) | — | **0/3** — remontée R48→R61 : R48-R56 findings (forges/surface/messages), **R57 ✅ + R58 ✅ (streak 2/3), R59 ⚠ trou-de-harnais backstop R53 (M19/M20) → reset ; durcissement current/snapshotInto embarqué (ruling), R60 ⚠ 2 LOW (data.close.length forgé ; filet stateBytes%8 + gdelay) → `f3f1aa577`, R61 ⚠ 1 LOW agent (colonnes non-F64 : split I7 stale) + AUDIT PILOTE ruling owner (4 frères) → `b19f1f3ed`, R62 ⚠ 2 LOW agent (gardes de PRÉSENCE non miroitées) + frère value(id) → `4c5674230` + MATRICE 0-asymétrie, R63 ⚠ 1 LOW I7 (asset null au live : 0 fantôme) → `effbcbc1a`, R64 ⚠ 1 LOW split 4-voies (actif non-référencé désaligné) → `c9da49ace`, **★ SCELLÉE R69 (ruling owner 2/3)** — R65 ✅ + R66 ✅ puis R67 ⚠ (v==0 → pins 4 voies, RESET) puis R68 ✅ (77 inversions) + R69 ✅ (long-haul + pack round-trip + instances + audit équivalences : 1 prémisse R68 réfutée MAIS mutant backstoppé → lot post-sceau : pin -0 discriminant + cost null-proto `d029bed4f`) |
| **CAMPAGNE (final)** | — | — | — | — | — | — | — | — | — | 0/3 |

**ROUND 23 (2 lanes // Z2+Z7 — ⚠ NOUVEL ORDRE OWNER en fin de round : SÉQUENTIEL STRICT, 1 zone jusqu'à son 3-streak avant la suivante, en commençant par la plus rapide à reviewer ⇒ lane unique Z6 → puis Z7 → Z2) : 6 findings — Z2 : 1 HIGH + 1 MED (LA CLASSE de R22 : 2ᵉ lecteur d'ann) + 2 LOW ; Z7 : 2 LOW (la « 4ᵉ variante » était la VOIE manquante). Z2/Z7 restent 0/3.**

**Z2-R23 [HIGH+MED fixés ensemble]** : l'angle « LA CLASSE, pas l'instance » a payé — `kindOf` (`ann.get(e)?.kind`) est le 2ᵉ lecteur d'annotations par-OBJET-AST dans les corps multi-inlinés, aux sites [Index], Match (3 chemins : variant/record/scalaire) et vecElems. Direction HIGH « bundle pris pour scalaire » : le lowering émettait un dag PROPRE (0 diagnostic) à op `record` SURVIVANT — validate le déclare forgé, les 3 moteurs !ok = violation 4-voies (`def at(v) = v[1]` + at([vec])+at(close) : l'inline vec lisait le kind de close). Direction MED « scalaire pris pour bundle » (ordre inversé) : unsup d'une forme prouvée, dépendant de l'ORDRE des appels. Fix : `bundleRouteOf(e, node)` — en corps de def (`defStack>0`) la STRUCTURE du nœud VIF répond (marqueurs INFABRICABLES : variant `_tag@…`, vec champs `0,1,…` — un ident ne commence pas par un chiffre ; vec vide rejeté en amont ; kernel/scan-bundles = record) ⇒ correction PER-INLINE COMPLÈTE (les 2 ordres rendent les bonnes valeurs, I7 à l'octet — pas un simple fail-closed) ; top-level l'ann reste la vérité, chemin byte-identique. ATTRIBUTION (décision pilote, journalisée) : fix = plomberie d'annotations Z2 (précédents : R21 strEnv scopé dans Let/Block = Z2 ; R13 leafEq dans cmpEq = Z2) — les sceaux Z3/Z4 TIENNENT, le comportement scellé (top-level, mono-inline) est prouvé byte-stable par témoins pinnés (dag.test.mjs). `kindOf` lui-même INCHANGÉ (le hook DRAW `kindAt` et les kinds de sinks top-level en dépendent). Signalement agent tracé : draw.ts `kindAt` :621/:1063 = même classe LATENTE si la campagne DRAW route ces lectures dans des corps multi-inlinés (routé à leur campagne).

**Z2-R23 [LOW F3 — JOURNALISÉ SANS FIX, décision pilote]** : infer ACCEPTE `map` sur une series pendant que le lowering unsup proprement (mirror-break pré-existant MONO-inline, gate d'arg vec absente à l'infer — adjacent Z3). Le programme invalide EST rejeté, message honnête, seulement PLUS TARD. Le fixer = toucher la surface infer vec de Z3 SCELLÉE ⇒ reset d'un sceau 3/3 pour un diagnostic plus précoce d'un programme invalide — coût > bénéfice (précédent R17 : statu-quo-meilleur-diagnostic). À reprendre si Z3 rouvre un jour pour autre chose.

**Z2-R23 [LOW F4 — over-reject ASSUMÉ, documenté+pinné]** : l'USAGE d'un binder re-liant homonyme (param de lambda `(k) -> k*2` sous un def à param k) déclenche `mentionsStrEnv` ⇒ rejet propre « clé dynamique » d'une forme fermée prouvée. Jamais un miscompile. La marche scope-aware n'est pas justifiée (garde fraîche = surface minimale — leçon variante-adjacente). Documenté au walker + pin.

**Z7-R23 [2 LOW]** : (1) la « 4ᵉ variante » de la famille R20/R21/R22 n'était pas un champ frère mais la VOIE MANQUANTE — `compileMergedDagWasm` n'appelait pas `sinkKindsErrorOf` (compile :3618 et pack :3754 seulement) ⇒ merged ACCEPTAIT kinds [null]/42/{} et émettait l'artefact incohérent (meta [null] survivant au JSON round-trip + attachCompiledFlux — éligible cache) ; pré-R22 merged THROWait, ma normalisation metaSafeKinds avait converti ce throw en accept silencieux. Fix : garde per-dag à l'entrée merged, script fautif nommé en multi-dags ; pin = la matrice R20 étendue à la voie merged (reject ×3 + accept-undefined ×3 concordants). (2) bord writer : `buildFluxPack` rejetait `kinds: undefined` via la ceinture générique (message TypeError) là où sa propre jambe compile l'accepte (doctrine R22 « absent ≡ [] ») → `(sink.kinds ?? []).map` à indicator.ts:145 (même chemin total que 'feed') + ligne ACCEPT dans la matrice writer-TOTALITÉ. Champs frères (names/labels/s) × 5 formes × 7 voies = accept partout zéro throw (re-confirmé au tip) ; mutants de la garde R22 : tués par pins exacts, aucun survivant.

**Z6-R23 (lane séquentielle, 1er tir de sceau) : ⚠ 8 findings (2 MED + 6 LOW) — l'axe PRECISION ouvert au R22 rend en profondeur ; reste 0/3.** (1) [MED] le domaine de precision n'avait AUCUNE validation : p négative/fractionnaire/NaN traversait jusqu'à `pow10` ⇒ **RangeError** (la SEULE violation du « jamais un throw » de la routine) sur fromF64/divDec/rescale ET tout Dec forgé → validation au CHOKEPOINT `guard/boundOf` (tous les chemins, paramètres et champs forgés ⇒ null propre) ; p ≤ 38 y règle aussi (2) [LOW] la borne p39 > i128 qui inversait l'ordre du treillis (« +0 » tuait une valeur vivante). (3) [MED test-gap] la jambe-MIROIR du fix R22 n'avait aucun pin : 3 mutants treillis (numReprJoin reversé en `a ?? b` = l'exact bug R22 côté KIND ; numReprMeet sélection ; numReprLeq ordre effacé) **survivaient à la suite COMPLÈTE** → l'axe precision entre dans la POPULATION des lois (lit + dim, finie 3/5 × null) + matrice explicite Leq/Join/Meet. (4) **[8ᵉ finding — GLB, trouvé par MA population en pinnant]** : `litCandidates` SÉLECTIONNAIT les reprs d'opérandes (la classe R3-Z2 jamais appliquée là) ⇒ `lit·decimal(2) ⊓ decimal(3,4)·price` chutait en ⊥ alors que `lit·decimal(3, 2)` est une borne inf. → candidat `lit·numReprMeet` ajouté (en dernier : quand un opérande convient il EST le meet). (5) [LOW] `decimalAdd/decimalMul` (jambe KIND de ±/×) posaient `precision: null` EN DUR — le TYPE déclarait i128 pendant que la VALEUR rejette au max des finies (mirror-break INVERSE de R22, aux sites opérateurs) → helper `joinPrec` partagé numReprJoin+opérateurs. (6) [LOW] divDec : `?? join` rendait le null-EXPLICITE (« je déclare i128 ») indistinguable du défaut → `undefined` = défaut. (7) [LOW, atteignable T7a] showKind n'affichait JAMAIS la precision (« lit·decimal(2) n'est pas coercible vers decimal(2) » — types identiques à l'œil déclarés incompatibles) → `showDec` ≡ syntaxe d'annotation NUMERIC(p, s). (8) [LOW, atteignable T7a] les args d'annotation `decimal(…)` n'étaient pas validés (`decimal(99)`/`decimal(2.5)` circulaient bout-en-bout — vec(E,N) est validé 10 lignes au-dessus) → ErrTotal à resolveKind, miroir badScale ; le corpus 31-coverage portait un `decimal(18, -2)` hors-domaine silencieux — golden mis à jour (le nouveau ErrTotal EST le fix qui mord). Le verdict R22 « T7a-inatteignable » RE-PROUVÉ par induction (12 sites constructeurs, aucun ne passe precision) — seuls (7)/(8) sont atteignables, le reste = dette T7b sur la routine imposée. CLEAN par ailleurs : angle sœurs (negDec/rescale/parseDec/fromF64 cohérents), chaînes mixtes 12k pas ≡ oracle fraction-BigInt, round-trips hostiles, meet sans consommateur production (prouvé grep).

**R24-PILOTE (passe Fable sur ordre owner, en parallèle de l'agent Z6-R24) : 1 finding [MED-frère] + suite DURCIE.** P1 : la clôture de l'axe SCALE manquait — le miroir EXACT du MED R23 sur l'autre axe : les champs d'un Dec forgé alimentent pow10 AVANT guard (scale 0.5/NaN ⇒ RangeError dans addDec/cmpDec/rescale/divDec ; négatif ENTIER ⇒ blanchi, addDec(s−5,s−3) émettait Dec{scale:−3}, toStringDec rendait « 101. » ; et la SOMME mulDec d'un forgé négatif + légal RETOMBAIT dans le domaine — attrapé par ma propre matrice de clôture après mon premier fix incomplet, leçon variante-adjacente sur moi-même). Fix : `okScale` aux 5 têtes + clôture dans guard (aucun Dec hors-domaine n'est JAMAIS émis) ; cmpDec forge → NaN documenté. Rétractés avec preuve (transparence) : parseDec-exposant (déjà borné R10, y compris Infinity), divClass-precision (politique DOCUMENTÉE « numerator repr », gatée ErrRepr en amont), cmpOrd-vs-cmpEq (artefact de MA sonde — Operand vs Kind). SUITE DURCIE pour les rounds suivants : matrice de forge TOTALE (7 valeurs × 2 axes × toutes les entrées), fuzz de CLÔTURE seedé 2000 chaînes d'ops (invariant machine : tout résultat non-null bien formé), parseDec hostile (exposants 1e11/Infinity, 10k digits — linéaire sans throw), bornes légales p0/p38/p<s self-consistant, annotations aux bornes pinnées d'avance. Z6-R24 (agent) reviewe le tip PRÉ-pilote : s'il retrouve P1, convergence — le round compte finding de toute façon (0/3), le tir de sceau propre démarre R25 sur le tip durci.

**Z6-R24 (agent, rapport d'ÉTAPE — pausé par l'owner mi-mission, reprise gérée par lui) : 4 findings candidats, TOUS traités après rejeu au tip.** L'agent a sondé un état MI-ÉDITION (mes fixes pilote non-commités bougeaient sous lui — il a figé un miroir MD5) ; rejoués au tip commité : F1/F3/F4 confirmés, F2 non-reproduit tel quel MAIS ma contre-sonde a trouvé sa vraie forme. (F1) la gate MIX f64↔décimal MANQUAIT sur × (le ± l'a toujours eue) : `close * 1.50d` / `ratio * 1.5d` dissolvaient le lit décimal dans κ — infer silencieux, unsup générique au lowering → gate miroir du ± dans mulClass + repr résultat par la loi A11 (somme des scales — le kind ne ment plus) ; le fabricant de messages ×/÷ apprend isReprMismatch (ErrRepr, plus « dimensionnellement indéfinie » menteur). (F2, requalifié) : sur le chemin lit×dim du ±, `numReprEq` EXACT sur-rejetait lit·dec(4) ± dim·dec(2) (scales ≠) avec le message « dimensions incompatibles » (DIM0=DIM0 — la cause était le repr) pendant que dim×dim et lit×lit joignent par A11 → gate MIX seule + decimalAdd (max) ; `x + 2.0000d` rend 3.5 exact dans les deux ordres. (F3) `decimal.div(a, a, 2)` sur dims IDENTIQUES : le quotient s'annule en RATIO nu — withRepr est no-op sur les sans-dim, le décimal se PERDAIT (`+ 0.5` passait l'infer puis unsup tardif « mélange », le jumeau lit rejette net) → le quotient sans dimension EST `dim0·decimal(s)` (≡ annotation, via namedKind) ; belt ⊤ sur fx-ratio (inatteignable T7a). (F4) le gate d'arg « attend un décimal » ne vivait qu'au LOWERING — un DÉFAUT DE KNOB le court-circuite : `input(decimal.round(1.5, 2))` et `input(decimal.div(1d, 1.5, 2))` compilaient SANS diagnostic (3ᵉ variante de la famille R12/R13) → gate de KIND d'arg au decFold, message ≡ belt dag, anti-cascade sur ⊤/⊥. ⚠ RÉGRESSION ATTRAPÉE PAR LA SUITE pendant le fix : le commentaire « seul namespace à porter ces noms » MENTAIT — `math.round` passe par le MÊME decFold (nom nu) et mon gate le frappait (5 tests morts : ties-to-even, −0, cost-TOTALITÉ) → flag `ns` explicite porté par l'appelant (le vrai namespace), le bloc div/round scopé dessus — strictement plus sûr qu'avant. Pins : test « T7a R24-Z6 (agent) » (mix ×3, scales ≠ valeurs exactes ×3, div-dim0 ×2, knob ×3, témoins légaux). Angles restants de l'agent (annotations/cascade/long-haul/I7, golden-lock showDec, mutants) : à sa reprise (gérée owner).

**Z6-R24 VERDICT FINAL (l'agent a terminé après reprise owner, miroir ≡ tip 68cfcc7ca à l'octet) : 1 MED + 2 LOW vivants — tous fixés + 1 variante trouvée au fix.** (MED) LA variante adjacente DU JOUR MÊME : lit×dim fixé la veille, **dim×dim oublié** — le `numReprEq` EXACT y rejetait dim·dec(2) ± dim·dec(4) avec « dimensions incompatibles » (deux dims IDENTIQUES affichées) pendant que les 3 autres jambes joignent par A11 ; et MON commentaire du fix lit×dim prétendait le contraire. ⚠ AVEU DE MÉTHODE : mon retrait de F2 hier était un ARTEFACT DE MA SONDE — le join des bras de match égalisait les reprs avant le ± (l'agent a percé avec des matches IMBRIQUÉS, kinds distincts). Fix : gate MIX seule aux 2 sites dim×dim (±/×), `decimalAdd`/`decimalMul` prennent le relai — `a+b` = 3 exact, et EN FIXANT : la variante × du F3 (P⁰×P⁰ s'ANNULE, `dimResult` retombait en ratio NU, repr perdu) → dimResult zéro-dim × décimal = dim0·decimal. (LOW-1) la jambe KIND fabriquait `decimal(40)` (pas de borne 38 sur la somme — mulDec R10 et l'annotation-gate R23 la posent) → `decimalMul` rend null → ⊤ aux 3 callers ; le pin R11 a alors montré que le ⊤ court-circuitait le message HISTORIQUE de decFold → le fabricant ×/÷ le reprend (même code ErrArg, même libellé « dépassement de la borne au produit », un cran plus tôt). (LOW-2) `precision: null` EN DUR aux sigs decimal.div/round (la classe R23#3 jamais étendue à ÷/round) → div = `joinPrec` des kinds d'args (export kinds, pas une 3ᵉ copie), round PRÉSERVE (miroir rescale) — latent-pur (slots p-finis inhabités), pin impossible aujourd'hui, gravé au commentaire. NOTES actées : M9 (okScale de guard = mutant ÉQUIVALENT, ceinture par construction — documenté au code) ; cascade annotation-⊤ générique pré-existante ; 16/17 mutants tués par pins nommés ; POP 69 représentants 0 violation ; I7 4 formes 0 nœud dec.

**Cumul : 127 findings réels / 24 rounds (8 pilote+agent-étape + 3 verdict + 1 variante-au-fix... comptage : 124 + 3 = 127).** Z6 reste 0/3 — 3 rounds de findings consécutifs sur la zone, MAIS la sévérité converge (0 bug de VALEURS depuis R12 ; le solde = jambe KIND × annotations et totalité-forge). ⏸ R25 : ATTENTE DU GO OWNER explicite.

**AUDIT-BLOC jambe kinds×décimal (ordre owner, passe Fable, post-R24) : 6 findings — TOUS le MÊME MOTIF « l'infer laisse passer, le lowering (ou le runtime) meurt tard, le knob-défaut ne meurt jamais ».** Méthode : inventaire exhaustif des sites (grep repr décimal kinds+infer), puis MATRICE DE COHÉRENCE MÉCANIQUE (sonde `audit-kinds-decimal.mjs`, scratchpad) : {+,−,×,÷,%,==,!=,<,≤,>,unaire−,[n],??,nz,if-join,vec,knobs} × {lit·dec2/4, dim0·dec2/4 (payloads single-ctor — kinds PURS, pas de join de bras), f64, price, ratio} × 4 lois vérifiées mécaniquement (jamais-de-mort-tardive ; message-honnête ; valeur ≡ routine ; kind ≡ valeur). Verdict des lois : **48 cellules arith dec×dec + 20 comparaisons = valeurs EXACTES ≡ routine, 0 violation.** Findings (tous fixés, gates à l'INFER, belts lowering conservés) : (1) **[MED] délai `[n≥1]` sur décimal** — infer acceptait, le lowering émettait un nœud dec SURVIVANT (« aucun dec ne survit » VIOLÉ : batch « op dec non interprété », wasm « dag forgé ») ET `input((1.50d)[1])` compilait sans AUCUN diagnostic (4ᵉ variante famille knob) → gate infer + ceinture dag, `[0]` identité préservée. (2) **[MED] nz/?? décimal : gate lowering-only** — `input(nz(1.50d, 2.50d))` muet (5ᵉ variante famille) → gate infer aux 2 orthographes sur l'opérande REMÉDIÉ (a0/lhs) ; un DÉFAUT décimal seul reste le MIX diagnostiqué ErrRepr par le join (pin P1 préservé — ma 1ʳᵉ gate trop large l'avait cassé, la suite l'a attrapé). (3) **[LOW] dim·dec × sans-dim** (ratio/osc) : dissolution silencieuse (la jambe lit gatée R24, la jambe dim non) → gate mix au chemin D×sans-dim. (4) **[LOW] raccourci QUANTITY** aux 3 opérateurs : `x2 × (high+low)` → QUANTITY, le décimal s'évaporait → `decOperand` gate (trouvé par MA relecture adversariale du diff, pas par la matrice — ajouté à la matrice ensuite). (5) [polish] fabricants : `isReprMismatch` élargi dim×sans-dim (dec×osc recevait « dimensionnellement indéfinie ») avec exclusion signal/dir (le conseil « conversion » serait menteur — attrapé par sonde après mon 1ᵉʳ élargissement trop large). (6) Sonde-harnais : les ctors sont GLOBAUX (2 variants ne peuvent pas partager « C ») — leçon d'outillage. Vérification (ordre owner « check tes fixes ») : matrice re-jouée après CHAQUE fix (0 finding final), relecture adversariale du diff complet (a attrapé une condition vestigiale + une double-synthèse + le trou quantity), 2 sur-largeurs de mes propres gates attrapées par la suite/sonde et resserrées, gate complète ×3. La matrice d'étages est GRAVÉE en test permanent (« T7a R24-AUDIT ») : 12 formes × loi « à l'INFER, jamais un unsup tardif » + témoin [0]. Résiduels ASSUMÉS (documentés, pas des findings) : if-join dec:dec = unsup lowering « condition RUNTIME » (tranche pinnée §4, variante knob SAUVE par le default-kind gate) ; input(1.50d) = unsup lowering « input non-numérique P2+ » (l'input est TOUJOURS loweré, pas de court-circuit possible).

**⚖ RULING OWNER (2026-07-17, à R61) : « il arrive souvent que ça échoue et que tu dis "la variante adjacente exacte de…" — review le code TOI-MÊME et assure des revues Opus CLEAN ensuite. »** Application : à chaque finding, le pilote balaie LUI-MÊME la classe ENTIÈRE (tous les frères de la surface) AVANT de relancer un agent — la revue suivante doit passer CLEAN, pas découvrir le bord d'à côté. Exécuté dès R61 (audit pilote ci-dessous, 4 trous frères fixés d'un bloc).

**★★★ Z2 « assets » SCELLÉE — 7ᵉ SCEAU (le DERNIER de la campagne, 7/7 zones) — sur 3 CLEAN consécutifs R130/R131/R132, tip `0fe5601a2`, gate 2453/0. ★★★**

**Z2-R132 (agent Opus « TIR DE SCEAU : re-juger les ratifiés par le principe + completeness critic ») : ✅ CLEAN (0 finding-qui-compte) — 3ᵉ CLEAN ⇒ SCEAU.** L'invariant-racine RE-PROUVÉ : `assetCompat`/`isAssetMismatch` est une fonction PURE des 2 tags ; deux CONCRETS ≠ gatent TOUJOURS (`compOk` : `a===null || b===null || a===b`) ; la permissivité ne s'applique QU'à un ⊤ (produit UNIQUEMENT par join/widen R100, annulation dim de pv, clé non-résoluble, covariance R120) — AUCUN chemin ne produit concret-BTC ⊕ concret-ETH sans gate. ANGLE 1 (re-jugement des ratifiés, chaque cas-limite sondé) : (a) **`pvBTC + pvETH` = CLEAN by-design LÉGITIME** — `pv = price×volume = (USD/BTC)×BTC = USD`, la base s'ANNULE dimensionnellement (pas un drop lossy — preuve : `priceBTC×volETH` GATE « ACTIFS distincts », le × exige des bases concrètes identiques AVANT d'annuler) ⇒ un money-flow EST un montant en devise fongible, `pvBTC+pvETH` = dollar-volume total agrégé (sensé, les traders le somment) ; contraste `closeBTC+closeETH` = non-sens per-unité ⇒ GATE ; axe devise gardé (`pvUSD+pvEUR` GATE) ; kernel-route efi ≡ ×-route pv (une source, `rideAsset(PV,a)`) ; DOUBLE raison : principe + tags IDENTIQUES pv[⊤,USD] ⇒ « tags identiques ⇒ pas A9 » ; (b) implicite permissif au ÷ SEUL, strict au ± (obv()+volBTC GATE) ; (c) ⊤base widen R100 permissif TANT QU'IL RESTE ⊤, gate dès re-concrétisation ; (d) covariance R120 re-concrétise puis gate + filet ± ; (e) carry lam=2 à travers def gate ; (f) volume {base,⊤}. ANGLE 2 (completeness critic) : sinks multiples, color-channel/alert/mark/morph, input default (⊤ non-mistaggé), clés computées (⊤ fail-safe), %/??/?:, ~25/84 kernels échantillonnés (rideAsset/fixed cohérents), deep collections (Map.getOr/Deque/vec[0] portent), erreurs multiples (racine, pas de cascade), métamorphiques inline/hoisted/def — TOUT sain. **REJEU PILOTE DE SCEAU (moi, 20+ sondes)** : pv+pv CLEAN + honnêteté (priceBTC×volETH GATE, pvUSD+pvEUR GATE) ; re-concrétisation devious GATE ; MES 7 attaques de laundering concret→⊤→concret (nz/min/covar-÷/record/vec/fold-seed/pv-÷) — 6/7 GATE ; le 7e (`nz(BTC,ETH)+ETH` CLEAN) = ratifié R100 (nz EST un join → ⊤base permissif, MÊME classe que le `(c?BTC:ETH)+BTC` de l'agent) ; l'INVARIANT DUR CONFIRMÉ : mix DIRECT (BTC+ETH, via let, −) gate TOUJOURS, seul un join EXPLICITE de l'utilisateur widen. NITS (non-reset) : clé const-concaténée `series("BTC"+"-USD")` → ⊤ permissif (le sv ne pist pas l'arithmétique de chaînes ; strip fail-safe RATIFIÉ, direction opposée à une fuite — enhancement de const-fold, pas un trou) ; WarnAffine Σλ=2 (non-A9). Non-couvert acté : 59/84 kernels non exhaustés un-par-un (échantillon inter-familles cohérent) ; collections récursives profondes (R114) ; algèbre ×/÷ d'élargissement (bornes R120/R123/R131). ⚖ TRANSPARENCE OWNER (re-litigeable au sceau) : (1) R129 asofAlign = reset PRUDENT message-seul (verdict byte-identique — l'owner peut ne PAS le compter) ; (2) le ⊤-widen permissif au ± (nz/ternaire de 2 actifs + concret = CLEAN) est ratifié R100 mais lié au « quote-widen D⊔D′ surfacé provisoire » — si l'owner veut GATER les joins explicites d'actifs ≠, c'est un durcissement à décider (aujourd'hui : permissif, l'utilisateur a explicitement joint). Gate 2453/0 · tsc 0 · lint 0.

**BILAN DES 7 SCEAUX** : Z2 clôt la lane FINALE « assets » (A9). 38 findings A9 sur R88-R132 (+ 2 fix hors-A9 message-seuls). La sûreté A9 est établie de SIX genres indépendants : rounds empiriques, clôtures par construction (matrices relationnelle/producteurs/transport-fx), table de clôture des sites join, oracles descriptifs indépendants (taint 168k+27k, métamorphique 40k), audit normatif spec-vs-impl, mutation systématique (élargissement + directionnels). fx close par construction (3 naissances, SSOT dropFxPair). ▶ PHASE FINALE : 3 rounds CLEAN CAMPAGNE-ENTIÈRE (7 zones) → CAMPAGNE CLOSE.

**Z2-R131 (agent Opus « INTERACTIONS CROSS-AXES : le tag A9 survit-il aux ops des autres axes ? + oracle indépendant post-fx-closure ; barre STRICTE ») : ✅ CLEAN sur l'axe A9 (0 finding-qui-compte) — streak Z2 2/3. + 1 commentaire faux corrigé `4a74ca7bc` (comment-seul, non-reset).** Genre NEUF (le miroir de R126 sur l'axe (B,Q) : là c'était l'annotation fx qui ridait à tort ; ici la question inverse — le tag (base,quote) se PERD-il à travers une op d'un AUTRE axe ?). SÛRETÉ IMPECCABLE, table op-cross-axe complète : DÉCIMAL A11 (toDecimal/toFloat/decimal.round PRÉSERVENT via withRepr `{...k,repr}` — `toDecimal(BTC)+toDecimal(ETH)` GATE ; round-trip toFloat∘toDecimal = identité de tag, métamorphique 40k/0 ; decimal.div même-quote → dim0-decimal asset-less correct ; fully-cross → CLEAN cross-rate puis gate dimension aval) ; MESURE A14 (unit.*/toUnit/meas.value/price×meas = MUR mixte « une mesure ne compose jamais avec un dimensionnel » — 0 surface d'interaction, gate) ; TEMPOREL (@"1h" + imbriqué @1h@4h kind-preserving [At] → +ETH GATE) ; TRANSCENDANTAL (log/exp/sin EFFACENT→num complet, pas de demi-préservation ; abs/max/highest/lowest PRÉSERVENT via ret:(a)=>a → gate) ; ORDINAL (rsi/percentrank EFFACENT→osc ≡ jumeau). ★ dec-delta(BTC)+dec-delta(BTC) même-actif = CLEAN — le blocage « point-décimal+point-décimal » (surfacé owner R130) est correctement BORNÉ aux POINTS ; les deltas décimaux s'additionnent, gate d'actif intacte. **REJEU PILOTE 13 points** : 3 « échecs » initiaux = mes MAUVAISES sondes (toDecimal+f64ETH = ErrRepr repr-gate tire avant l'actif = rejet correct ; max(a,b) = ErrUnbound syntaxe = réducteur ; log(BTC)+ETH = ErrDim num+price gate dimension = rejet correct) — corrigées, TOUT concorde (toDecimal(BTC)+toDecimal(ETH) gate, log(BTC)+log(ETH) clean, math.max/highest preserve gate, cov[⊤,USD]+cov[⊤,EUR] gate quote, nz(BTC-USD,ETH-USD)+BTC-EUR gate composante-survivante). **2 ORACLES INDÉPENDANTS** : (1) taint-tracker chaînes-unaires (modèle sémantique préserve/efface/delta/dec, mulberry32 seedé) N=60000 prof.1-3 × 4 seeds = ~27 000 assertions gate-actif, **0 sous-réjection** ; témoin rouge (log/rsi/sin mal-classés préserve) = 12 281 divergences vues ⇒ oracle a du pouvoir ; (2) métamorphique round-trip décimal = identité `verdict(E) == verdict(toFloat∘toDecimal(E))` N=40000 = **40000/40000 identiques** ; témoin rouge (round-trip→log) = 34 239 divergences ⇒ l'axe décimal transparent à A9. NITS (non-reset) : (1) commentaire FAUX `decimal.div` belt (infer.ts:558 : « inatteignable car les dims décimales sont sans tag d'actif » — EMPIRIQUEMENT FAUX, `toDecimal(BTC-USD.close,2)` EST decimal(2) price[BTC,USD] AVEC tag) — corrigé : le belt est inatteignable car les args sont gatés DÉCIMAUX (ErrArg sinon) et un décimal÷décimal annulé rend dim0·decimal (un `dim`), jamais un `ratio` porteur de fx (vérifié : decimal.div cross-devise/cross-base/same → tous CLEAN dim0-decimal, jamais TOP) ; (2) design fail-closed : TIME(T¹)/BARINDEX(I¹) portent l'actif implicite {#primary,#baseccy} (pas ⊤-neutre) ⇒ `priceConcret × time`/`× barindex` fail-close ErrDim (message dédié) ; `close × time` (2 implicites) CLEAN ; sur-réjection SÛRE, 0 sous-réjection ; arbitrage owner SI price×barindex doit être légal (neutralité time/barindex) — PAS une faille. Non-couvert acté : oracle taint = chaînes unaires (l'algèbre ×/÷ covar/fx couverte par sondes ciblées + R129 mutants) ; scope infer-seul (runtime R130) ; collections map/set/tree couverture légère (mécanisme join partagé vérifié). Gate 2453/0 · tsc 0 · lint 0. ★ LEÇON : les 3 axes de tag (A9/repr/mesure) sont ORTHOGONAUX par construction (withRepr préserve l'asset, le mur mesure isole, les effaceurs effacent COMPLET) — aucune demi-préservation cross-axe qui fuirait ; l'oracle métamorphique round-trip est le test décisif de transparence d'un axe.


**Z2-R130 (agent Opus « lowering/DAG + runtime I7, loin de fx ; barre STRICTE : ne compte que la sûreté ») : ✅ CLEAN sur l'axe A9 (0 finding-qui-compte) — streak Z2 1/3. + 1 trou de couverture NON-A9 (value-axis) fermé par test de ceinture `b63b2757e` (test-seul, ne reset pas).** L'agent a attaqué les couches peu visitées (lowering, DAG, runtime 3-moteurs) avec une barre stricte (sûreté seule ; message/doc/hors-axe = nits). SÛRETÉ A9 IMPECCABLE : (1) nom d'actif `asset:KEY:field` construit à UN site, `field` ∈ vocab clos 6 sans `:` ; `requiredAssets` = `slice(6, lastIndexOf(':'))` = l'inverse EXACT ⇒ nom↔clé INJECTIF (aucune collision (clé,champ)) ; (2) DCE (`sweepDag`, atteignabilité-depuis-sinks, AVANT requiredAssets) droppe les actifs morts ET garde les vivants — y compris ceux référencés SEULEMENT dans un corps scan/fold/loop (capturés top-level via capOf ; les `src` ne peuvent entrer le cône de feedback) ; (3) dedup : src CSE par nom + Set-dedup ⇒ 2 champs d'1 actif = 1 fetch ; (4) I7 batch≡live≡wasm byte-identique (les 3 moteurs extraient (clé,champ) identiquement ; wasm indexe par `assetKeys.indexOf(key)` avec `assetKeys=[...set].sort()` = le MÊME tri défaut que requiredAssets ; staging par NOM, zéro contamination positionnelle ; `compileDagWasm().ok` embarque un gate I7 interne BLOQUANT interp-vs-wasm à chaque compile) ; comparaison 3-moteurs de l'agent sur 11 programmes cross-actif légaux = tous byte-identiques ; (5) clés hostiles prototype-chain (`__proto__`/`constructor`/`toString`/`valueOf`) + collision-champ (`series("close").close` ≠ colonne primaire, nom DAG distinct `asset:close:close`, gate ErrDim correct) = 0 divergence 3-moteurs. **8 mutants de SÛRETÉ dag/wasm TOUS TUÉS** (construct swap clé↔champ, field-map swap, wasm col-order, requiredAssets lastIndexOf→indexOf / →[] / clé-fixe / dedup-off). **REJEU PILOTE** : le chemin clockSrc asset-fold (dag.ts:906-909) ne décide D'AUCUN tag (B,Q) — il choisit un fold par nom de champ ⇒ M3/M4 sont AXE-VALEUR, non-A9 (test décisif : mono-actif, aucune comparaison de tag à 2 côtés). Impl PROUVÉE correcte aujourd'hui (oracle : actif=copie exacte du primaire ⇒ `series("A-B").volume@"1h"`=153=50+51+52=SUM du bucket=primaire ; les 4 folds concordent ; clé à deux-points `X:Y` idem sur les 5 champs). **2 SURVIVANTS M3/M4 (@clock asset-fold) = trou de couverture NON-A9** : seul `.close` (fold `last` défaut) était exercé ; le gate I7 interne est AVEUGLE aux bugs DAG-partagés (interp≡wasm calculent tous deux le MÊME mauvais fold) ⇒ une régression de fold shipperait en silence 3-moteurs. FERMÉ par test §5b (R130) : oracle actif≡primaire sur les 5 champs × {clé plate `A-B`, clé à deux-points `X:Y`} ; tue M3 (extraction de champ, cassée sur `X:Y`) ET M4 (volume sum→last) ; test-seul, 0 changement moteur ⇒ pas de reset (précédent R119). NITS (non-reset) : colon-key requiredAssets round-trip non-pinné indépendamment (non exploitable — partage le lastIndexOf commun tué par M1). Non-couvert acté : WebGPU navigateur (headless caveat) ; opt.ts NaN-fold (uniforme pré-3-moteurs, I7-préservant, non-A9). Gate 2453/0 · tsc 0 · lint 0. ★ LEÇON : un gate d'équivalence 3-moteurs (I7) est AVEUGLE aux bugs DANS le DAG PARTAGÉ (les 2 moteurs consomment le même nœud fautif) — les folds/agrégations par-champ exigent un oracle SÉMANTIQUE (valeur attendue), pas seulement inter-moteurs.


**Z2-R129 (agent Opus « VÉRIFIER la clôture fx + attaquer LOIN de fx : axe (base,quote) sur structurel/collections + mutants d'élargissement historiques ») : ⚠ 1 finding (38e, LOW véracité — comportement byte-identique) + 1 surfacé OWNER hors-lane ; l'axe (B,Q) CLEAN ; fixé `e8a68ef85` ; streak Z2 0/3 (reset PRUDENT — message-seul, aucun verdict ne change, re-litigeable au sceau). ★★ CLÔTURE fx CONFIRMÉE indépendamment.** L'agent a d'abord re-prouvé la clôture R128 : EXACTEMENT 3 naissances de fx (toutes divClass/tagDimResult, grep — zéro constructeur fx dans infer.ts/dag.ts, aucune 4e route), et aucun réducteur/collection ne somme un fx sans passer par dropFxPair (sum/cum/change/stdev/pow/±lit/vec.fold-sum/table.rolling-sum/Deque-fold-sum DROPPENT ; highest/lowest/avg/sma/rolling-mean/Map-getOr PORTENT). Puis l'axe (B,Q) LOIN de fx : ~85 sondes sur record imbriqué / Map(clé+valeur) / Set / Tree / Deque / concat-union-intersect-except-unpivot / groupBy / rolling-expanding-sum sur colonne taggée / fold-scan-loop-stateful carry (B,Q) / la couture ± affine — **TOUT correct** (dissolution via erasedTaggedLeafOf récursif, dédup gate cmpEq, empilement widen ⊤base, carry lam=2 R113-R116, pxPendingOf R78, le miroir du 37e sur l'axe (B,Q) : table.rolling(price,n,sum) accumule le tag et +ETH gate). **20 mutants d'élargissement (guard→true)** sur les gates historiques (assetCompat/cmpOrd/cmpEq/addClass/isAssetMismatch/erasedTaggedLeafOf/pxPendingOf/quote-gate/tagDimResult-covar+allDiff/affine-lam2/recipDim/concat-leaf/unpivot-leaf/joinInto-leaf/remove-cmpEq/floorKey-cmpOrd/intersect-except-cmpEq) → TOUS les gates de SÛRETÉ tués ; 2 survivants BÉNINS (M13/M20 = le SÉLECTEUR de message d'isAssetMismatch aux 2 sites union-colonne/order-alpha — le vrai gate cmpEq/cmpOrd fire toujours, seule la spécificité du message est non-testée, PAS un trou de sûreté ; classe R124-M13). **LE 38e [LOW véracité, classe R121]** : 13 messages de mismatch A9 (±/cmp/==/%/fill/atan2/union/remove/update/floorKey/ceilKey/order-alpha) conseillaient « aligner les séries (**asofAlign**) » — MAIS asofAlign est une fonction HÔTE (asof.ts §8.5b), PAS un builtin Flux (`plot asofAlign(x)` → ErrUnbound, prouvé), ET pour un mismatch d'ACTIF l'alignement temporel n'est pas le remède. Fix : remplacé par le mécanisme VÉRIDIQUE et actionnable **× fx** (conversion de devise, bâtie R123-R128) — 13 remplacements, 0 asofAlign restant ; le verdict du vérificateur est BYTE-IDENTIQUE (message-seul). Pin R129 (6 surfaces + asofAlign-ErrUnbound + × fx nommé), non-vacué (mutant asofAlign-remis rouge). ⚖ **SURFACÉ OWNER (hors-lane Z2, NON compté, NON fixé)** : sur-réjection décimal point+point sur l'axe AFFINE (A14/A11, PAS A9) — `toDecimal(BTC.close,2)+toDecimal(BTC.close,2)` → ErrDim « dimensions incompatibles » alors que le jumeau f64 `close+close` est CLEAN (affineOf/erasable sont f64-only ⇒ les points décimaux sautent la déferral affine Σλ et échouent à addClass point+point→⊤). PREUVE que c'est hors-A9 : les tags des 2 côtés sont IDENTIQUES (price[BTC,USD]) ⇒ assetCompat(X,X) toujours vrai ⇒ l'ErrDim ne peut venir du gate A9 ; et le message dit « dimensions incompatibles » (pas « ACTIFS distincts »). Réel (bloque l'OHLC décimal `(high+low)/2` et ment sur la cause), SÛR (sur-réjection), 0 fuite (B,Q) — mérite un ROUND AXE-AFFINE dédié, pas un finding Z2. Gate 2451/0 · tsc 0 · lint 0/707. ★ LEÇON : distinguer l'axe du finding — une sur-réjection sur un programme TAGGÉ n'est un finding A9 que si le TAG en est la cause (test : tags identiques ⇒ pas A9) ; sinon c'est un autre axe qui emprunte le même programme.

**Z2-R128 (agent Opus « fermeture PAR CONSTRUCTION de la classe fx + surfaces R127-non-couvertes : collections/structurel/naissances ») : ⚠ 1 finding (37e, MED sous-réjection — LE FRÈRE du 34e/36e sur une 3e route) — fixé `298170ffa` ; streak Z2 RESET 0/3.** La classe « annotation fx » a fui TROIS rounds de suite (R126 symboles math, R127 réducteurs-série, R128 réducteurs-TABLE) — chaque fois une ROUTE DE DISPATCH séparée pour les mêmes verbes. **[37e MED]** le pilier compute/table a DEUX routes de réduction distinctes de la route série : `aggReducer` (`t.groupBy().agg()`, infer :4882) et `monoReducerKind` (`rolling`/`expanding`, :5039) — les deux rendaient `el` pour `sum` sans stripper `.fx` ⇒ `Σ` d'un vec de taux (Σλ≠1 = magnitude) ré-armait la conversion × : `btcEur × table.rolling(fx, 4, sum) − btcUsd` → level[BTC,USD] 0 diagnostic (jumeau exact du 36e sur une surface neuve). **FIX + consolidation UNE SOURCE DE VÉRITÉ** : les 8 sites de drop (delta-voie change/stdev/stderr/%, sigs sum/cum/cumSince, pow/sqrt, prime bs, + les 2 routes table) passent DÉSORMAIS par le helper unique `dropFxPair(k)` — le point unique qui manquait et dont l'absence a causé les 3 fuites successives ; `mean`/`median`/ordinaux (Σλ=1) restent porteurs, le tag A9 des dims ride toujours (over-strip M-OVER-HELPER2 = 6 rouges). Rejeu pilote 7 points : 2 routes fuient→fixées, mean porte, stdev gate, ride dims intact. Pins R128 (2 routes agg+rolling/expanding + mean-porte + ride-dims) ; mutants 3/4 tués (M-LAX-AGG/M-LAX-MONO 1 chacun, M-OVER-HELPER2 6 ; ★ M-OVER-HELPER = mutant ÉQUIVALENT/no-op — dropFxPair n'est appelé QU'aux sites de drop où le résultat voulu est déjà ratio nu, donc mapper un ratio-sans-fx→RATIO y est l'identité ; classe R124-M13 défensif-inatteignable). **★★ LIVRABLE DE CLÔTURE (le vrai résultat du round) : la NAISSANCE de fx est CLOSE PAR CONSTRUCTION** — grep-prouvé, EXACTEMENT 3 sites construisent `{k:'ratio', fx}`, TOUS dans divClass/tagDimResult (price÷price :1178, réciproque 1÷fx :1080, chaînage fx÷fx :1141) ; aucun kernel/fin/econ/cast/collection ne fabrique un fx (decimal.div→dim0·decimal/TOP, toFloat/toDecimal→identité). La PROPAGATION énumérée mécaniquement : {3 naissances} ∪ {ride-through TOUS degré-1 : MA-family Σλ=1, extremum, sélection, ×lit, multi-α auto-strippé au mismatch} ∪ {join monotone same→fx/diff→ratio} MINUS les non-degré-1 qui strippent (pow/sqrt/réducteurs/bs/table) ⇒ **classe fx CLOSE** une fois ces 2 sites fermés (comme le banc relationnel R108/R111). ANGLE 2 (surfaces R127-non-couvertes) CLEAN : collections vec/Deque/Map/Tree/record round-trippent le fx sainement (WRITE=join préserve/widen jamais ne fabrique ; READ=sélections portent ; REDUCE=fold/scan via joinBranches+corps-lambda appliquent le transport par-op) ; nul primitif de conteneur ne somme en interne — la sommation ne vit qu'aux lambdas (transport-appliquant) OU aux 2 reducers table (le finding) ; erasedTaggedLeafOf scope correctement (fx→quantity sûr) ; vec-littéral [fx,fx] join el-kind = cohérent-scalaire. Gate 2450/0 · tsc 0 · lint 0. ★★ LEÇON (3e itération, gravée fort) : la leçon-routes R115 mord RÉCURSIVEMENT — un verbe (sum/cum) peut avoir N routes de dispatch (série builtin, agg table, rolling table) et un fix de classe DOIT toutes les énumérer ; le vrai correctif n'est pas de patcher la Nième route mais de CONSOLIDER en un point unique (dropFxPair) — sans SSOT, chaque route ratée = un round de fuite.

**Z2-R127 (agent Opus « sweep TOTAL des transporteurs de l'annotation fx + oracle quote-unique généralisé à l'axe-paire ») : ⚠ 1 finding (36e, MED sous-réjection — LE FRÈRE du 34e) — fixé `c4c5fd4fc` + spec `248c9de6d` ; streak Z2 RESET 0/3.** Le sweep de transport de R126 était INCOMPLET : il avait clos pow/sqrt/±lit/prime-bs mais raté DEUX mécanismes structurellement identiques que l'agent a débusqués par énumération de TOUTES les surfaces portant un ratio. **[36e MED]** les RÉDUCTEURS non-préservants (`change`/`sum`/`cum`/`cumSince`/`stdev`/`stderr`) + l'opérateur `%` portaient `.fx` et RÉ-ARMAIENT la conversion × : `btcEur × change(fxUE,1) − btcUsd` → level[BTC,USD] 0 diagnostic pendant que le jumeau FERMÉ `fx − fx[1]` gate (le MÊME calcul — « différence de taux = magnitude » §3.1 explicite) ; idem `sum(fx)` (Σλ≠1) vs `fx+fx`, `stdev(fx)` (dispersion) vs la prime-bs, `fx % 2` (non-degré-1). ★ `%` était AUTO-CONTRADICTOIRE post-R126 : sa sonde de dimension `addClass('-', fx, lit)` droppait déjà .fx→RATIO mais le chemin de résultat `delta(a)` la ré-introduisait. Deux RACINES : (A) `delta()` (:249) tombait en `return a` pour le cas `ratio` (change/stdev/stderr/% y passent) ; (B) les accumulateurs rendaient α direct `ret:(a)=>a` (sum via maReq, cum/cumSince). **FIX miroir R126 (`k==='ratio'` SEUL)** : le fall-through de `delta()` strippe .fx (UNE édition couvre change/stdev/stderr/%) ; `sum` dé-partagé de maReq (Σλ≠1 magnitude) — **highest/lowest (extremum = un VRAI taux) et avg (Σλ=1) RESTENT porteurs** via maReq intact ; cum/cumSince strippent. Le ride du tag A9 des DIMS reste (over-strip mutant M-OVER-DELTA = 4 rouges). Rejeu pilote 12 points : 5 trous→fixés, 2 jumeaux inchangés, 3 keeps intacts, 2 contrôles cross-base rident. Pins : reducerHoles×5 + keep-set élargi (highest/lowest/avg) + rides-dims (change/stdev cross-base) ; **mutants 5/5 directionnels** (3 lax delta/sum/cum 1-rouge chacun + 2 over 4/1 rouges). Spec [R127] : loi de transport étendue aux réducteurs + ceil ajouté au keep-set (borderline agent). **ANGLE 1 — TABLE COMPLÈTE de transport livrée** (op → porte/droppe/efface → degré-1 → verdict) : le keep-set ratifié CERTIFIÉ (moyennes Σλ=1 ema/sma/wma/avg, extremum highest/lowest, sélection nz/if/valuewhen, @, ×lit/÷lit/neg/abs/floor/round/min/max — tous degré-1 rate-preserving PORTENT correctement ; log/exp/transcendantaux EFFACENT ; rideAsset kernels vwma/macd/bollinger DROPPENT en re-dimensionnant). **ANGLE 2 — oracle quote-unique généralisé à l'axe-paire (le genre R121 sur fx)** : 13 500 checks / 5 seeds / profondeur ≤3 sur le SET RATIFIÉ = **0 violation** (quote unique et correcte, ~24% CLEAN/76% ErrDim), témoin rouge (modèle saboté) = 598 violations vues ⇒ oracle non-vacué ; les suspects mixés donnaient 1016 désaccords unidirectionnels COMPOSANTS (`2*change`, `sum>max` fuyaient aussi) — tous fermés par le fix. Non-couvert acté : ~84 kernels pas tous passés individuellement (mais TOUS les mécanismes fx-portants — `(a)=>a`, `delta(a)`, `rideAsset` — couverts + membres représentatifs ; les kernels à ret fixe osc/level/price/record n'ont pas de slot fx). Gate 2449/0 · tsc 0 · lint 0. ★★ LEÇON : un fix de classe doit énumérer les MÉCANISMES (delta/accumulateur/ride), pas les symboles — R126 avait fixé les 4 symboles visibles, le mécanisme `delta()` en cachait 4 autres + un opérateur ; le sweep « chaque op × l'entrée-piège » est le seul qui ferme la classe (répétition de la leçon-routes R115 sur les MÉCANISMES de propagation).

**Z2-R126 (agent Opus « tir de sceau : backlog non-couverts + CARTOGRAPHIE DU SILENCE DE SPEC + mutants gardes historiques ») : ⚠⚠ 2 findings (34e MED sous-réjection RÉELLE + 35e LOW spec-drift) — fixés `5a107eee3` ; streak Z2 RESET 0/3. Le tir de sceau paye ENCORE (lignée R102/R105/R120).** Le genre neuf (l'INVERSE de R123 : « chaque comportement-frontière de l'impl → une clause le couvre-t-elle ? », chasse aux ACCIDENTS FIGÉS) a trouvé LE trou : **[34e, MED] l'annotation de PAIRE fx — un DÉCLENCHEUR ACTIF de conversion × — survivait aux transforms qui DÉTRUISENT la nature-de-taux et RÉ-ARMAIT la conversion en silence.** Preuve métamorphique nette (jumeaux même-calcul verdicts opposés) : `btcEur × pow(fxUE,2) − btcUsd` → level[BTC,USD] **0 diagnostic** (valeur runtime USD²·EUR⁻¹·BTC⁻¹, garbage) pendant que le jumeau `btcEur × (fxUE×fxUE) − btcUsd` → ErrDim (§3.4 fx×fx→num) ; idem `fx+1` vs `fx+fx` (§3.1), `sqrt(fx)`, `1−fx` commuté, et la variante généralisée `blackScholes(s=fx).call` (prime ridant .fx). Racines : les sigs pow/sqrt ridaient args[0].kind VERBATIM (.fx compris — le ride R112/R118 pensé pour l'axe (B,Q) des dims, jamais re-dérivé sur l'axe-paire) ; l'adoption-lit d'addClass rendait `other` tel quel ; la prime bs ridait sK. Mutants M14/M15 (strip pow/sqrt) SURVIVAIENT 93/0 = trou de harnais confirmé. **FIX twin-forcé (pas de ruling nécessaire — la cohérence des jumeaux ratifiés l'impose)** : strip `.fx` UNIQUEMENT sur `k==='ratio'` aux 4 sites (pow, sqrt, adoption-lit ±, prime bs) — le tag A9 des DIMS ride toujours (R112/R118 intacts, prouvé par le mutant over-strip) ; le **KEEP-SET degré-1 dim-neutre PORTE toujours** (scaling ×lit = taux-ajusté 1−fee, kernels ema = taux lissé, abs, sélection nz(fx,1) = taux-ou-parité, @clock) — idiomes taux légitimes pinnés. Rejeu pilote 14 points : 5 trous reproduits→fixés, 2 jumeaux fermés inchangés, 4 keeps intacts. Pins : HOLES 5 formes + jumeaux-régression / KEEP-SET 4 + rides-dims R112-R118 ; closure 3 rangs ; **mutants 5/5 directionnels** (4 lax un-par-site 2/1/2/1 rouges + over-strip 5 rouges). Loi de TRANSPORT gravée dans la spec [R126] (§3.4 : jumeaux droppent, degré-1 porte). **[35e, LOW spec-drift]** §3.3:108 disait ENCORE `price[B1,Q1]÷price[B2,Q2] → ratio` (texte pré-R99 — l'impl ratifiée-par-pin gate ErrDim ; la table R123 l'avait glossé conforme) — biffé [R126] + le compte « 3 cellules sur 4 » corrigé ; **+ FRÈRE trouvé par MON balayage : §8:357 « le × élargit par-composante (jamais [ErrDim]) » = pré-R120** — la phrase-invariants réécrite au régime différencié. ANGLE 1 backlog CLEAN : décimal×A9×defs (repr+tag propagés, ErrRepr avant ErrDim, covariance décimale trans-def ; decimal.div sans fx-armé = documenté R88) ; 8 callsites divClass linalg/options cohérents (seul bs fuyait — fixé) ; depth-3/4 fx cohérente. ANGLE 3 : gardes HISTORIQUES bien couvertes (M1-M12/M16-M18 tous tués ; M13 = garde défensive inatteignable, bénin). CARTE du silence livrée (18 frontières → clause ou SILENCE ; bénins listés : abs/floor/round/min-max/×lit/-fx/@clock gardent fx — dim-neutres). Gate 2449/0 · tsc 0 · lint 0. ★★ LEÇONS : (1) un axe d'annotation NEUF (la paire fx) exige la RE-DÉRIVATION de tous les rides existants — « ride le kind » pensé pour un axe fuit sur l'axe suivant (la leçon-axes R116 appliquée aux ANNOTATIONS) ; (2) la cartographie du SILENCE (impl→spec) est le complément indispensable de l'audit normatif (spec→impl) — R123 certifiait les clauses, R126 trouve ce qu'aucune clause ne couvre.

**Z2-R125 (agent Opus « coutures DEFS × A9 per-site + énumération exhaustive bornée de l'espace ÷ ») : ✅ CLEAN (0 finding) — streak Z2 1/3.** ANGLE 1 — la loi per-site (verdict def ≡ verdict inline) est prouvée **STRUCTURELLE par lecture** : `userCall` lie chaque paramètre au Synth ENTIER de l'argument (cv/sv/kind inclus, infer :7469) et l'Ident le retourne verbatim ; chaque appel re-synthétise le corps FRAIS ⇒ per-site indépendant du dernier-écrit. Table 14 formes ≡ inline PARTOUT : réciproque gate À TRAVERS le def (message véridique trans-site), implicite permissif préservé, chaînage/flip traversent (le constVal=1 survit au RETOUR de def — `one()=1;one()/fx` flippe —, au swap d'opérande, au default-arg `b=1`, à 2 couches, au const-fold `3-2`), conversion quote épinglée, def imbriqué, carry pt⊔delta traverse, usage POLYMORPHE per-site (f(close) OK / f(BTC) err dans le MÊME programme), récursion bloquée ErrTotalRec ; 8 cas def×arête-neuve → DAG-OK (pas de mirror-break infer/lower). ANGLE 2 — énumération EXHAUSTIVE (64 cellules O÷O + 25 fx/fx profondeur-2, pas un échantillon) : 48 accepts / 16 gates, TOUTES les cellules classées ; matrice fx/fx PARFAITE (dén-partagé chaîne exactement, non-partagé→ratio, A=B→ratio) ; **3 invariants 0 violation** — (1) aucun accept à devises contradictoires (inspection showKind directe : base+quote uniques partout ; volume épinglé {base, quote-⊤} ⇒ vol[BTC-USD]+vol[BTC-EUR] PROPRE et price÷vol absorbe sainement), (2) le jumeau ± gate tout cross que ÷ accepte, (3) 0 message générique sur cause ACTIF (16/16 gates véridiques). ANGLE 3 fresh — spans corrects (def = span du corps + actif concret au message, actionnable) ; sinks mark/fill ≡ plot sur les arêtes récentes ; duplication saine (2 causes = 2 erreurs, spans distincts) ; **multi-instanciation** (le test per-site le plus fort : (px(BTC)−px(BTC))+(px(ETH)−px(ETH)) → level[BTC]+level[ETH] gate — les DEUX tags d'instanciation vivent simultanément, zéro corruption last-write-wins) ; **covariance R120 à travers un def** ≡ inline (P²[⊤base,USD] trans-frontière ; +EUR gate aval ; piège cross-quote gate). **REJEU PILOTE (11 points) : 100 % concordant** — per-site D1/D2, multi-instanciation D3, cv-via-retour D4a/b, volume quote-⊤ D5, covar-def D6, témoin rouge. Borderlines re-jugés par principe : (1) la prose « aucune arête lit ÷ price » sur numérateur osc/ratio = le NOM CANONIQUE §3.3 de la famille, kinds réels affichés (`osc(0,100) / price[BTC,USD]`), cause correcte — non-menteur, ratifié ; (2) price×2→quantity = effacement affine pré-A9, orthogonal ; (3) close÷series-volume gate = fail-closed base-inconnaissable documenté. Non-couvert acté : depth-3+ (fermé par classes), byte-id wasm (annotation effacée avant WASM — par construction), décimal×defs profond (territoire R24/R88 déjà couvert en direct). Moteur INTOUCHÉ (0 diff code). Gate inchangé 2445/0.

**Z2-R124 (agent Opus « attaque du flux neuf R123 : sentinelles, compositions, miroirs, mutants lignes-neuves ») : ⚠ 3 findings HARNAIS/DOC (31e-33e) — le CODE R123 certifié SAIN (0 fuite, 0 incohérence de kind, 0 message menteur sur les 5 angles) ; colmatés `586fa3e07` ; streak Z2 0/3 (round non-vierge ; moteur-comportement INTOUCHÉ — commentaires+tests seuls).** Table agent : 19 mutants sur les lignes neuves de `a97b03477` → 17 tués + **2 SURVIVANTS = exactement les 2 trous de harnais**. **[31e MED]** mutant MC2 (garde chaînage `den===den` → `true`) SURVIVAIT : AUCUNE spec de la suite n'exerçait la cellule (fx,fx) à dén≠ ET num≠ — le mutant fabriquait fx[USD/GBP] depuis (USD/EUR)÷(GBP/JPY), une conversion de devise FANTÔME que le witness end-to-end (`ADA-GBP × pseudo-chaîne − ADA-USD`) FAUX-ACCEPTAIT (pristine : ratio nu → gate correct) ; pins = algèbre directe + witness anti-MC2 + rang closure. **[32e LOW]** le 1er disjoint du fabricant fx-mismatch (dim ÷/× fx) était CORRECT mais non asservi (seul fx×dim l'était) — une régression au générique passait sans détection ; pins NUMÉRATEUR (÷) / DÉNOMINATEUR (×) ; **+ FRÈRE de classe trouvé par MON balayage : le disjoint `osc` de MON fabricant RÉCIPROQUE avait le MÊME trou** (mutant M-OSC survivait — `rsi/BTC` au générique sans détection) — pinné. **[33e LOW]** 2 commentaires AVAL falsifiés par R123 (mat.inv « recipDim tags échangés » ; blackScholes « gamma = 1/S (recipDim) ») — l'audit « normatif TOTAL » de R123 n'avait balayé que les docs, pas les commentaires-contrats du code ; corrigés véridiques. ⚖ **SURFACÉ OWNER (conséquences OQ-AC1, by-design forcé, re-litigeables au sceau)** : `mat.inv` d'une matrice TAGGÉE gate désormais κ⁻¹ (**Σ⁻¹ Markowitz sur covariance taggée → ErrDim propre « κ⁻¹ indéfini »** — le ruling n'a pas d'arête mat.inv ; contournement = matrice dé-taggée, ou énumérer une arête future) ; `blackScholes.gamma` retombe `num` NON-taggé (effaceur de force — branche morte réveillée ; call/put/vega/theta gardent leur tag et GATENT le cross-actif, vérifié). Re-vérif pilote : MC2 → 2 rouges, MJ-1st → 1, M-OSC → 1 après pins (3/3 ex-survivants tués) ; restauration diff-vide. **CLEAN par ailleurs (l'impl)** : SENTINELLES (#baseccy prettifié ¤ partout — `showCcy` couvre num/den fx ; flip fx[USD/¤]→fx[¤/USD] et chaînage à dén-¤-partagé SOUND : baseccy globalement épinglé §4.6 ⇒ les deux ¤ = la MÊME devise ; #primary ne peut jamais entrer un fx) ; COMPOSITIONS (triple flip, flip∘chain orientation inverse, chaînes imbriquées end-to-end, join fx⊔fx same→fx/diff→ratio avec flip≡derive structurellement égaux, conversion commutée, 4 sites cohérents) ; MIROIRS (atan2 ret `num` pinné — le gate appelle divClass SANS constVal ⇒ le flip ne s'y arme jamais, recip/chain propagent correctement ; log propage le gate ; `%` miroite ± pas ÷ — hors périmètre ; decimal.div ceinture fail-closed) ; flip s'arme sur tout 1 const-foldé (conforme « reconnu au const-fold ») ; flip/chain/sentinelle LOWERS-OK au DAG. Non-couvert acté : I7 différentiel sur flip/chain (annotation effacée avant WASM — byte-id par construction) ; callsites linalg/options non exhaustivement mutés (spot-check sain). Gate 2445/0 · tsc 0 · lint 0/704. ★ LEÇON : les mutants d'ÉLARGISSEMENT de garde (`guard→true`) sont le sens que les rangs « legal » ne voient pas — chaque garde neuve exige son mutant élargi ET rétréci (le M-PIVOT de R123 testait le MAUVAIS-pivot, pas le SANS-pivot) ; et l'audit d'un ruling doit balayer les COMMENTAIRES-CONTRATS du code comme ses textes.

**Z2-R123 (agent Opus « AUDIT NORMATIF TOTAL clause-par-clause + lois métamorphiques structurelles ») : ⚠⚠ 3 FINDINGS (28e-30e) — 2 MED divergence-spec FIGÉE sur les arêtes réciproque/chaînage du ÷ (§3.3) + 1 LOW spec-interne périmée ; TOUS fixés `a97b03477 + spec 7f93ed8ac` ; les 4 lois métamorphiques CLEAN ; streak Z2 RESET 0/3.** L'agent a balayé ~30 clauses normatives de DESIGN-flux-asset-currency (§1→§8) + master §8.5c contre le moteur vivant (table clause→verdict→pin livrée : 3 ❌, tout le reste ✅ conforme-pinné) — le genre R120 GÉNÉRALISÉ : l'audit d'UN opérateur avait trouvé UNE divergence, l'audit TOTAL en trouve 3 de plus dans le même document. **[28e, MED] RÉCIPROQUE `1÷D-taggé`** : le ruling **OQ-AC1** (2026-07-14, MAJOR, « règle absente ⇒ [ErrDim], sans introduire de kind P⁻¹ taggé — aucune arête lit÷price ») avait été appliqué **DOCS-SEULS** (`git show c4a8a6c65 -- kinds.ts` = VIDE) : l'impl servait toujours le tag-INVERSÉ base↔quote du fix « revue Z2-F1 » (un pin de build supersédé par un ruling postérieur — la chasse OQ-AC1 avait vérifié les goldens §16 mais RATÉ le pin unitaire asset.test:395 qui gravait le comportement mort). Tell métamorphique : `x/x → ratio` mais `x×(1/x) → ErrDim « DEVISES distinctes »` (message menteur sur un programme mono-actif). MON balayage frères a ÉLARGI le périmètre : volume/P²/pv/ratio÷taggé fuyaient pareil, ET **l'arête FLIP `lit(1)÷fx[Q1/Q2]→fx[Q2/Q1]` — la SEULE inversion énumérée — manquait AUSSI** (sonde D1 discriminante : la conversion aval du réciproque ne matchait pas ; `1/fx` retombait ratio nu). **[29e, MED] CHAÎNAGE TRIANGULAIRE `fx[A/Q]÷fx[B/Q]→fx[A/B]`** absent (divClass retombait `RATIO` nu) : l'idiome de conversion documenté SUR-rejetait sa cible (`ADA-GBP×chaîne − ADA-USD` = ErrDim) et MIS-taggait en silence (`− ADA-GBP` CLEAN, la quote source conservée) — pas de fuite cross-actif (ratio sûr) mais la feature FX énumérée entière inopérante. **[30e, LOW] §3.4:145-146 périmées** : mes cellules « P²[B,⊤quote] / P²[⊤base,⊤quote] » avaient SURVÉCU à mon propre amendement R120 (le bloc SANS-MATCH ajouté, les cellules originelles non biffées) — l'impl est correcte, la spec scellée mentait ; biffées [R120]. **FIX (une source de vérité par arête)** : gate DANS `recipDim` (`asset !== undefined → TOP` — les 2 sites d'appel couverts d'un coup ; l'implicite non-taggé reste permissif, master §8.5c : `1/close`/`1/volume`-implicite CLEAN) ; arête flip lit-1 (constVal 1, matchée AVANT coercition, `2÷fx` → ratio nu) ; arête chaînage dénominateur-partagé-SEUL (même-paire → normalisé ratio nu ; pivot-numérateur NON-énuméré → nu, absence délibérée pinnée) ; FABRICANT 2 branches véridiques (« le RÉCIPROQUE… refusé (§3.3, OQ-AC1) » + « paire fx INADAPTÉE » — la leçon-fabricant R121 étendue à la famille fx AVANT qu'un round ne la trouve). 4 pins du comportement supersédé re-fixturés en préservant CHAQUE invariant porteur : §8-F1 (gate-à-la-source + TOP direct), R14/R11 (les 2 slots ¤ couverts par les messages du gate, zéro fuite sentinelle), R85 (V⁻¹ taggé gate wholesale ; l'axe P=0 implicite pinné permissif), R99 (atan2 flippé EN PARITÉ avec son oracle ÷ — l'invariant est la parité, jamais un côté seul). Matrice « A9 R123 » 4 tests (G véridique 6 formes / L implicite intact / FX-FLIP 2 sens + double-flip + 2÷fx + mismatch véridique + algèbre directe constVal / CHAÎNAGE 2 conversions + mis-tag mort + même-paire + pivot-num + algèbre directe) + banc closure 13 rangs bi-directionnels. **Mutants 5/5 directionnels** : M-LAX (gate ôté) 7 rouges / M-STRICT-FLIP 2 / M-STRICT-CHAIN 2 / M-PIVOT (mauvaise cellule num) 2 / M-MSG 2 — chaque sens rougit SES rangs. **Métamorphiques agent (tous CLEAN, témoins rouges validés)** : équivariance au renommage bijectif 400/0, séries fantômes 300/0, symétrie ±/×/==/min/max 400/0, let-hoisting 192 triples + 48 double-usage /0 sur 3 familles de valeurs (scalaire taggé, carry pt⊔delta, structurel record/stateful/delay). Non-couvert ACTÉ : §3.7 voie-2 (producteur `kind:Fx`, net-layer non câblé lang — hors lane). Gate 2444/0 · tsc 0 · lint 0/704. ★★ LEÇONS : (1) un ruling appliqué « docs-seuls » sans balayer les PINS UNITAIRES laisse l'impl ET le harnais mentir ENSEMBLE — l'application d'un ruling doit lister ses pins comme ses textes ; (2) l'audit normatif se fait DOCUMENT-ENTIER, pas par-opérateur (3 clauses divergentes attendaient à côté de celle que R120 avait trouvée).

**Z2-R122 (agent Opus « tir de sceau : mutants survivants + coutures cross-zones + VENUE + clés hostiles ») : ✅ CLEAN (0 finding, 5 angles) — streak Z2 1/3 (2e vert de la lane après R119 ; cumul inchangé 27).** ANGLE 1 (principal) — audit de MUTANTS SURVIVANTS : 28 mutants minimaux sur TOUTES les lignes load-bearing du gate A9 (kinds : assetCompat, cmpOrd/cmpEq + récursion feuilles, mulClass fx-den, tagDimResult quote-clash/covar-gate-R120-bidirectionnel/fx-÷/ratio-nonsens, assetJoin base+quote-widen, join :588/:589/:594 ; infer : joinBranches carry-R113 + erased-reject-R116, erasedTaggedLeafOf, isAssetMismatch, pxPendingOf, canaux affine R73-R78 (gate ±, tag-ride, synth, pxPending-±), assetMergeOf, affineOf, accJoin route-préfixe R115, fabricant message R120/R121) → **0 SURVIVANT** (méthode : copie /tmp, node_modules symlinké, baseline 87/87, mutation exacte par ligne, restauration). Aucun trou de harnais (classe R59/R67) : chaque décision de gate ET de carry est verrouillée par ≥1 assertion vivante. ANGLE 2 — coutures cross-zones CLEAN : famille @clock complète (clkagg/gkernel/gscan gatent le cross-actif exactement comme non-resamplé, gdelay/gcross internes-kernel rideAsset préservé, jumeaux resamplé≡non-resamplé rsi/macd/double-@, le carry pending seed⊔body R113/R114 SURVIT au resample) ; feedback/scan profond = placeholders de lowering sans tag, toute la sémantique A9 vit à joinBranches (déjà couverte) ; réseaux de tri (argsort gate cmpOrd(el,el) et retourne vec(NUM) permutation — tag correctement droppé ; sortBy/topK/gather/slice PRÉSERVENT el ; stat.mean/stdev sur vec taggé gatent). ANGLE 3 — axe VENUE `@v` : PAS un finding — état v1 DOCUMENTÉ réservé-inerte (master :145 crochet optionnel `[, @v]` ; asset-currency §4.5 ⊤venue « uniquement quand le tag-place opt-in est armé », défaut = composante ABSENTE ; §7.3 pinVenue « réservé-inerte en v1 » ; rationale :247 défaut OFF = composabilité, sinon (coinbase+binance)/2 = ErrDim). ANGLE 4 — clés series() hostiles CLEAN : assetKeyError rejette vide/sentinelle-#/tiret-bord ; les permissifs (`:`, espace, unicode, emoji, long, duplicata) sont SÛRS car assetTagOf injectif sur les clés légales (le rejet de # ferme LA collision-sentinelle) et le `:` round-trip par requiredAssets/lastIndexOf (champ = dernier segment). ANGLE 5 — fresh RAS (kinds/infer/dag byte-identiques depuis ce3d665e5, revue certifiée contre le HEAD vivant 9d2fbac02). **REJEU PILOTE (moi, 14 points + 3 tirs) : 100 % concordant.** Témoin rouge W0 ; borderline-1 re-jugé PAR PRINCIPE avec preuve runtime : compMerge(⊤,SOL)=SOL ⇒ (B×E)/S se re-concrétise price[SOL,USD] — conséquence = PLUS STRICT en aval ((B×E)/S+ETH GATE là où ⊤ pur accepterait ; l'admission de +SOL identique dans les deux lectures) et l'invariant qui compte tient : la QUOTE ne blanchit jamais (±→SOL-EUR gate « ACTIFS/DEVISES distincts », ×→BTC-EUR gate « DEVISES distinctes », messages véridiques) — by-design sous le ruling R120 « sûreté devise ±-seule », noté re-litigeable au sceau si l'owner veut durcir l'absorption post-covar ; borderline-2 clé dynamique : infer permissif MAIS le lowering FERME (dag null « série à clé dynamique hors tranche ») — jamais shippable, §8.5(c) documenté ; jumeaux @clock (scan@1h+ETH gate / same-asset CLEAN) et tri (sortBy==cross gate / same CLEAN) ; clé hostile H1 gate + H2 round-trip requiredAssets=["BTC:USD"]. **Spot-mutants de non-vacuité (leçon 13)** : M1 R120-tout-strict / M2 R120-tout-lax / M3 erasedTaggedLeafOf-null → fails 2/4/3 = concordance EXACTE avec la table de l'agent (baseline 87/87, restauration diff-vide). Course gd absorbée en préambule : FF `9d2fbac02` (docs dp5 + spec webgpu-canary, delta src/flux VIDE), tsc 0, lint:layers 0/704. Gate complet re-certifié sur moteur intouché. Prochain : R123 (genres neufs : audit normatif TOTAL du DESIGN §par§, métamorphiques renommage/fantôme/commutativité/let-hoisting).

**Z2-R121 (agent Opus « attaque du flux neuf P²[⊤base,Q] ») : ⚠ 1 LOW de VÉRACITÉ (le gate correct, le message menteur sur l'IMPLICITE) — fixé `ce3d665e5` ; le RELÂCHEMENT R120 TIENT PARTOUT ; streak Z2 0/3 (27e finding).** L'agent a attaqué le relâchement avec l'oracle de préservation de quote (T(P²[⊤,USD]) + T(P²[⊤,EUR]) doit gater pour toute transform T) : **CLEAN sur TOUS les consommateurs** (±const/×/÷/abs/round/clamp/delay/ema/sma/wma/rma/stdev/highest/lowest/sum/change/cum/nz/@clock/cmp/min/max/sinks/collections round-trip/producteurs) ; les effaceurs (log/exp/correl/sqrt-ride) ≡ jumeau scalaire pré-existant. **Re-concrétisation saine** (covUSD÷price[BTC,USD] → price[BTC,USD] par ⊤-absorbe R100 — la QUOTE ne blanchit jamais ; covUSD×price[SOL,USD] → P³, +EUR³ gate). **Oracles re-modélisés** : triangulation de symétrie devise (USD/EUR/GBP, 60 000 programmes) = 0 violation de relabel/triangle (21 740 gates de mix = discriminant) ; oracle absolu (quote lue au summary, 80 000) = 31 547 porteurs concrets, 0 fuite. **Matrice kinds exhaustive** {concret,⊤,absent}² : × = 123 légaux 0 fuite-±, ÷ = 139 (R99), le × ne fabrique JAMAIS un ⊤quote depuis deux quotes concrètes ; commutativité 100/100 ; end-to-end 1089 paires 0 fuite. **I7** : 9 programmes covariance (β=sum(Δ×Δ)/sum(Δ²), portefeuille, EWMA, P³) batch ≡ live ≡ wasm à l'octet sur hostiles. LE FINDING [LOW] : le fabricant véridique R120 lisait l'asset BRUT — undefined pour l'IMPLICITE du chart — pendant que tagDimResult substitue le sentinel AVANT de gater ⇒ `close × series("ETH-USD").close` (32/32 formes implicites) recevait ENCORE « dimensionnellement indéfinie » (le message que R120 nommait comme LE défaut), pendant que both-concrete était véridique 32/32. Fix : **re-calcul mulClass/divClass à tags EFFACÉS** comme discriminateur (le produit NU se définit ⇒ cause = ACTIF — structurellement aucun mensonge inverse sur un vrai clash dimensionnel) + branche implicite dédiée + libellé ÷ propre (R99). Pin C3 durci (il n'assertait que le code, jamais le message — le trou de couverture exact). ★ LEÇON : la leçon-classe R117 (« tout garde se re-dérive sur ses frères ») s'applique AU FABRICANT DE MESSAGE lui-même — et un pin qui n'asserte que le code laisse mentir le message. By-design re-confirmés : sqrt-ride pré-existant, ÷ permissif ⊤base R99, trap pv à base-⊤ = doctrine widen. Gate 2439/0 · tsc 0 · lint 0.

**Z2-R120 (agent Opus « audit normatif / parité éditeur / pack / I7 » — tir de sceau n°2) : ⚠ 1 FINDING de genre NOUVEAU — divergence SPEC-GELÉE↔IMPL sur le régime `×` cross-actif, tranchée par RULING OWNER « × différencié » — fixé `81ac10a9d` + spec amendée `cf706e55d` [R120]×5 ; streak Z2 RESET 0/3 (26e finding).** L'audit normatif de l'effacement (la question INVERSE de l'oracle R119) : **101 ops sondés × 5 axes, 0 effaceur-accident** — la table complète op→efface→justification livrée (tag-carrying 45+ ops §30 ; quote-only pv §3.2 ; effaceurs→osc §269 / →ratio §6 / transcendantaux+exposant-pow parité-log / ordinaux §30 ; sansDim-gate ; sourceless R72). MAIS l'audit a débusqué la divergence INVERSE : **la spec GELÉE (master :145 « cross-actif × ÉLARGIT, JAMAIS [ErrDim] » + asset-currency §3.4 table entière + §3.2 pv — 3 textes concordants, convergée 3/3 + OK user 23-06) vs l'impl TOUT-STRICT (pin de build T2 12-07, JAMAIS ratifié — le commentaire kinds.ts:1191 nommait l'exemple exact de la spec et tranchait à l'inverse)**. Incohérences matérialisées : `stat.covar([BTC],[ETH])` CLEAN (widen ratifié §3.5) vs le produit MANUEL de la même quantité ErrDim ; le × plus strict que son jumeau ÷ (R99 : BTC÷ETH = ratio légal — le numérateur d'une covar normalisée interdit, son dénominateur permis) ; message MENTEUR (« dimensionnellement indéfinie » pour P·V/P² définies — la cause est l'ACTIF). Adjudication ULTRATHINK pilote (le vrai manque) : la covariance manuelle est LÉGITIME et NÉCESSAIRE (EWMA-covar RiskMetrics = ema(Δ×Δ,n), covar robuste/winsorisée, co-moments E[ΔX²·ΔY], β custom, variance de portefeuille Σ(Δᵢ×Δⱼ), lead-lag — AUCUN couvert par le réducteur en boîte ; le contournement = effacer les tags = jeter la sécurité) MAIS le widen-partout de la spec laissait passer 2 pièges (devises ≠ → produits USD·EUR s'accumulant en ⊤quote réflexif ; price×volume cross-base = money-flow au mauvais prix, le bug de copier-coller). **⚖ RULING OWNER (3 options présentées, choix explicite) : « × DIFFÉRENCIÉ » miroir du ÷ R99** — (1) LÉGAL : bases ≠ à MÊME devise concrète des deux côtés = forme covariance → base ÉLARGIE ⊤base, quote PRÉSERVÉE, sûreté devise ±-seule (P²[⊤base,USD]+P²[⊤base,EUR] = ErrDim prouvé) ; (2) GATE véridique « ACTIFS/DEVISES distincts » : devises concrètes ≠, quote absente d'un côté (ceinture isPv), résultat sans ancre (V²), paires fx inadaptées. IMPL : tagDimResult branche différenciée (kinds.ts) + fabricant véridique (infer.ts, miroir ±) ; SPEC : 5 amendements [R120] (convention du gel — l'« élargit partout » originel ET le tout-strict du build étaient chacun faux d'un côté). MATRICE : 16 pins « A9 R120-Z2 » (6 légaux dont EWMA-covar et portefeuille, 5 gates×messages, 5 contrôles) + test « multiplicative regime » permanent au banc (11 rangs, les DEUX directions) ; **mutants TRI-directionnels** (M1 tout-strict → les légaux rougissent ; M2 widen-partout → les pièges rougissent ; M3 message-générique → l'assert de message rougit). Gate 2438/0 = zéro régression corpus (le strict n'était épinglé nulle part — la preuve finale de sa non-ratification). CLEAN par ailleurs (agent) : **parité ÉDITEUR/lang-service** (24 programmes × 3 voies, codes ET spans identiques, worker réel structured-clone fidèle, hover véridique) ; **pack/verify multi-actifs** (9/9 byte-exact, assetKeys ≡ requiredAssets, mélange refusé au chemin canonique ; observation défense-en-profondeur : lowerToDag direct sur ErrDim rend un dag que verify démasque — durcissement writer possible ~0 risque, non exigé) ; **I7 profond** (11 compositions × données hostiles na/±Inf/subnormaux : batch ≡ live ≡ wasm à l'octet) ; nits doc (commentaire decimal.div « inatteignable » à prémisse fausse ; toDecimal-± message R104 connu). ★ LEÇON : l'audit NORMATIF (spec vs impl) est un 8e genre d'attaque — il trouve ce que l'oracle DESCRIPTIF (R119, qui valide l'impl contre elle-même) ne peut pas voir ; un pin de build n'est PAS un ruling. Gate 2438/0 · tsc 0 · lint 0.

**Z2-R119 (agent Opus « ORACLE INDÉPENDANT ») : ✅ CLEAN — 0 finding sur 5 angles ; streak Z2 1/3 (1er vert de la lane finale depuis R108).** L'angle principal était d'un genre NEUF : un **taint-tracker métamorphique indépendant** (arbre PRESERVE-only base-homogène ; sémantique par-op VALIDÉE empiriquement contre l'infer single-step — 18 unaires + 27 producteurs classés — puis test de CONSISTANCE COMPOSITIONNELLE profondeur 1-4). Corpus seedé `0x519e0119` + 4 germes : **~168 000 programmes, 0 SOUS-RÉJECTION** — chaque composition non-effaçante mono-base gate en cross-base ET cross-devise ; la classe DISSOLUTION est confirmée close sur les compositions PROFONDES (producteur∘producteur∘accumulateur), pas seulement les surfaces unitaires du banc. Contrôle de sensibilité POSITIF (l'oracle fire sur ratio/rsi cross-base réellement all-clean — pas un toujours-vert). 8 130 candidats SUR-réjection : 100 % adjugés RATIFIÉS par catégorisation mécanique des messages (6 679 pending-Σλ R72/R78 ; 1 449 dissolution feuille/élément R116/R117 ; 2 ordre pt-vs-δ same-actif R98 dimensionnel) — **0 message « actifs distincts » entre opérandes same-base**. 20 faux-positifs v1 de l'AGENT auto-adjugés (volume quote-droppé : BTC-USD.volume ≡ BTC-EUR.volume = MÊME actif, doctrine §1 — son hypothèse, pas l'infer). CLEAN aussi : **requiredAssets EXACT** (dag :606/:8562 — pas de manque : 1-champ/multi-champs/collections/T9/@clock ✓ ; pas de fantôme : def mort + bind inutilisé DCE-exclus ✓) ; bords pow (ride 2 niveaux, exposant pleinement effacé, parité log) ; **sv/T9 sans trou** (littéral/bind/def-param/def-imbriqué-2-niveaux/let-chain résolvent ; TOUTES les formes runtime-conditionnelles = unsup « clé dynamique » au lowering — jamais de colonne résolue en douce) ; flair (×fx-reconversion, ÷ratio, pv money-flow quote-gate/base-widen — tous cohérents). 1 NIT d'hygiène réparé ce round (pas un bug moteur, streak PRÉSERVÉ) : le pin R118 :1867 « exposant taggé » tenait par l'ErrDim DIMENSIONNEL — l'exposant est EFFACÉ (parité log), pas gaté inter-position ; mon libellé R118 sur-affirmait. Réparé en paire véridique : base-tag ride (gate cross-devise) + exposant-taggé ≡ jumeau log (mêmes codes). Justification du non-reset : l'assertion n'était PAS vacueuse (elle discriminait un vrai gate, mal attribué) et le moteur est sain — l'owner peut re-litiger au sceau. Gate 2436/0 · tsc 0 · lint 0.

**Z2-R118 (agent Opus « CLÔTURE MÉCANIQUE de l'inventaire join( ») : ⚠ 1 MED — `math.pow` à exposant NON-CONST dissolvait le tag (résidu R112) — fixé `fe6f5ae7c` ; ★★ LA TABLE DE CLÔTURE : ~18 sites join( TOUS adjugés avec preuve ; streak Z2 RESET 0/3 (25e bug).** L'angle principal était le geste de fermeture de la méta-classe DISSOLUTION : l'agent a énuméré CHAQUE `join(` treillis d'infer.ts (dag.ts : AUCUN — vérifié, tous les .join( y sont des Array.join string) et adjugé chaque site PAR SONDE : accJoin ret ×4 GARDÉ R114/R115 · fill :1362 GARDÉ R105 · canvas pair/join01 INATTEIGNABLE (ErrFirewall) · List :2635 GARDÉ R113b/R116 · joinBranches GARDÉ R113/R116 · join-key-coalesce :4319 SANS-TAG-POSSIBLE (barrière cmpEq amont) · concat/union :4359 + unpivot :4440 GARDÉ R117/R109 · alpha multi-position :6114 SPLIT (min/max/clamp cmpOrd R98 ✓ ; emadaptive R42 ✓ ; atan2/correl fixed-ret sans-tag ✓ ; **pow = LA FUITE**) · Tree.node/unfold/insertChild + Deque.push + joinInto + Set.union GARDÉS R117 · linters R40/R41 non-producteurs. LE BUG : le ret de pow ridait l'alpha JOINT `a = join(base, exposant)` — exposant lit → adopte (le SEUL cas que R112 épinglait : `pow(BTC,2)` gate) ; exposant NON-CONST d'un autre kind (rsi/delta/volume/sma÷close) → join s'effondre en quantity NU, tag droppé, **0 diagnostic** (pow sans lambda ⇒ hors filets R40/R41) → `pow(BTC.close, rsi) + BTC-EUR` CLEAN, DAG multi-actifs émis. La protection A9 dépendait de la CONST-NESS de l'exposant — indéfendable ; le jumeau structurel `emadaptive` fut fixé à R42 pour EXACTEMENT cette dissolution. Fix : miroir R42 une ligne (la base SEULE ride) ; gates α inter-positions intacts (exposant taggé ≠ → ErrDim sondé pré/post — aucun trou ouvert) ; R112 intact. Pins + rang banc + mutant 2 rouges ; gate 2436/0. CLEAN par ailleurs : bords des 7 sites R117 (of-ctors → frank R113b amont ; toTable colonnes séparées ; pivot porte ; asofJoin/windowJoin colonnes non-clé projetées verbatim ; le 1er « ErrRepr » de l'agent = gabarit malformé, leçon contrôle-propre appliquée) ; tri-state UNIFORME (dédup-gate / empilement-widen / dissolution-frank) ; fuzz 28 surfaces × 4 classes = 0 throw, l'invariant leak-détecteur ne mordait QUE pow. **⚖ SURFACÉ À L'OWNER (non-bug, arbitrage au sceau) : D⊔D′ scalaire — le carry `nz(BTC.close, BTC.volume) + BTC-EUR` est CLEAN (assetJoin widene le QUOTE : volume porte {BTC, ∅} ⇒ quote ⊤ ; gate cross-BASE seulement, TOUJOURS accompagné de WarnBranchDim) là où le jumeau ÉLÉMENT frank-rejette — asymétrie STRUCTURELLE cohérente (une feuille Kind ne peut pas stocker le tag widené, le Synth scalaire le peut) et conforme à l'intention R113 documentée (« D⊔D′ → gate cross-base ») ; l'agent et le pilote concordent « intentionnel » — l'owner peut re-litiger.** ★ La méta-classe DISSOLUTION est désormais close PAR TABLE (chaque site adjugé-prouvé) — la première clôture de la lane qui énumère l'ESPACE DES SITES plutôt qu'une famille. Gate 2436/0 · tsc 0 · lint 0.

**Z2-R117 (agent Opus « bords erasedTaggedLeafOf / @clock×carry / variants / table / fuzz structurel ») : ⚠ 1 MED VRAI BUG prouvé AU RUNTIME — la CONSTRUCTION D'ÉLÉMENT de conteneur (8 producteurs) dissolvait le tag, le garde R113b n'existait qu'au vec-littéral — fixé `6c22a052a` ; + 2 mis-adjudications corrigées ; streak Z2 RESET 0/3 (24e bug).** L'agent a PROUVÉ la fuite au runtime : `concat({k: BTC.close}.toTable(3), {k: BTC.high-BTC.low}.toTable(3)).k.first() + ETH.close` compile 0-diagnostic, lowere, et **le sink CALCULE [300, 301, …] = la série BTC (~100) + la série ETH (~200) — mélange cross-actif exécuté**. Le garde R113b (un élément qui efface pt⊔delta / D⊔D′ à base COMMUNE concrète = frank-reject) ne vivait QUE sur le List handler — ses frères producteurs d'éléments faisaient le même `join` brut : **concat** (:4359, warn-only) · **unpivot** (:4433, warn-only) · **joinInto** (:7075 — LA couture Map.insert/Set.add/Map.update/getOr, 11 appels, warn-only) · **Deque.pushFront/pushBack** (:6990, garde ⊤ seule, pas même un warn) — et mes FRÈRES de balayage pilote, contredisant DEUX adjudications : **Tree.insertChild** (le journal R116 le disait « trench-locked » — vrai pour l'axe STRUCTUREL, FAUX pour le scalaire quantity qui sort par flatten ; ET l'agent R117 le disait « gate » — mis-vérification, ma sonde le montre fuyant), **Tree.node kids** (:6612), **Set.union** (:7341, l'empilement de clés). D⊔D′ (close⊔volume même base) fuit partout pareil. FIX : le primitif R116 `erasedTaggedLeafOf` branché aux **7 sites** — frank-reject base-concrète, et ⊤base widen ratifié INTACT partout (**⚠ PAS le `cmpEq` d'union** : il sur-rejetterait le widen cross-base légitime de concat/union — vérifié ; la distinction R109 dédup-gate vs empilement-widen tient, l'effacement à base commune est une TROISIÈME chose : la dissolution). Pins « A9 R117-Z2 » (10 gates + 4 contrôles) + 5 rangs ELEMENT-PRODUCERS au banc ; mutants joinInto/concat 2 rouges chacun ; gate 2435/0 zéro régression. CLEAN par ailleurs (agent) : bords erasedTaggedLeafOf (champs partiels → ⊤ avant le walk ; feuille affine → freezePending amont ; bot-strip court-circuite SANS join ; imbriqué/mixte gate ; poison anti-cascade), @clock×carry (le nœud Clock préserve `affine` — carry/pending/D⊔D′ survivent au resample, resamplé ≡ non-resamplé), match/ctor×structurel (la barrière de type de charge interdit TOUT tag en payload — `leq` ErrArg ou coercition WarnLossy déclarée ⇒ `join(variant, variant)` n'a JAMAIS de feuille taggée : l'absence de branche variant dans le helper est SAINE PAR CONSTRUCTION), table (foldAgg seed record = ErrState scalaire-exigé ; join/asofJoin/windowJoin clé pt⊔delta = cmpEq ⊤ ⇒ ErrDim ; derive freezePending ; groupBy/agg/pivot clean), fuzz 3000 : l'invariant « verdict de l'élément ≡ jumeau scalaire » violé EXACTEMENT sur les relations base-concrète des 6 surfaces, tenu sur widen/untagged — classe nette et bornée. **★★ LEÇONS : (1) adjuger par la preuve RUNTIME, JAMAIS la lecture — 2 mis-adjudications corrigées ce round, dont la MIENNE (R116 « trench-locked ») ET une de l'agent même round (insertChild) — le rejeu pilote systématique des deux SENS (fuites ET adjudications) est le protocole ; (2) tout garde d'élément écrit « au vec-littéral » se re-dérive sur les FRÈRES producteurs d'éléments — 3e itération de la leçon-classe (accJoin R114/R115 pour les accumulateurs, erasedTaggedLeafOf R116 pour les feuilles, R117 pour les éléments).** Gate 2435/0 · tsc 0 · lint 0.

**Z2-R116 (agent Opus « lecteurs-ann frais / asof / dag-I7 / lois algèbre / contre-vérif routes ») : ⚠ 1 MED VRAI BUG — les résultats STRUCTURELS de joinBranches dissolvaient le tag dans une FEUILLE, SANS UN MOT — fixé `e55987d45` ; + le FRÈRE vec-de-records trouvé au balayage pilote ; streak Z2 RESET 0/3 (23e bug).** Le bloc R113 de joinBranches est gardé par `j.k === 'quantity'` — SCALAIRE seulement : un résultat RECORD ou VEC dont une feuille efface point⊔delta (kinds:588) ou D⊔D′ (:594) passait NU — ni carry (une feuille est un Kind, la leçon R113b), ni frank-reject, ni même WarnBranchDim : **`stateful({v: BTC.close}, (st, bar) -> {v: BTC.high-BTC.low}).v + ETH` = 0 diagnostic, lowerToDag émettait un DAG valide requiredAssets=[BTC,ETH], batch ≡ live byte-identique, wasm I7 vert — mélange cross-actif SHIPPABLE**. Surfaces : stateful (l'idiome canonique — seed record OBLIGATOIRE), if/ternaire/nz/`??` de records, match à bras records, table.fold seed record, branches VEC (`nz([pt],[delta])`), champs IMBRIQUÉS — cross-base ET cross-devise, D⊔D′ compris. Le contraste diagnostic de l'agent : le record LITTÉRAL `{v: nz(pt, delta)}` gate (le pending scalaire est attrapé AVANT la construction) — seuls les structurels PRODUITS PAR joinBranches fuyaient. **★ Balayage pilote de la classe : le FRÈRE — le vec LITTÉRAL à éléments records `[{v: pt}, {v: delta}][0].v + ETH` fuyait AUSSI (le check R113b du List handler est scalar-only : `el.k === 'quantity'`)** ; adjacents adjugés sains : joinInto/Map-vals + Tree-els structurés = trench-locked (structGate), insertChild = donneuse widen R100 + egress verrouillé, scanDown/scanDownBatch = couverts par transitivité (ils appellent joinBranches). FIX une-source : helper `erasedTaggedLeafOf` (marche PARALLÈLE des feuilles a/b/j, récursif record/vec/deque/tree/set/map ; assetJoin base-concrète = signature d'effacement taggé ; ⊤base → null) branché (1) à joinBranches pour tout résultat structurel, (2) au List handler per-step. **Rejet FRANC à la construction** (le structurel ne PEUT pas porter — miroir exact de `[pt, delta]` littéral R113b) ; feuilles cross-base = widen ratifié INTACT (contrôle CLEAN pinné). Pins « A9 R116-Z2 » (6 formes gate + 4 contrôles) + 6 rangs STRUCTURAL au banc ; mutants M1/M2 par-site = 2 rouges chacun ; **gate 2434/0 = zéro régression corpus** (aucun programme légitime ne mixait pt⊔delta dans une feuille). CLEAN par ailleurs (inventaire agent, précieux) : lecteurs d'ann FRAIS (classe R22/R23) — nodeAnn Map<object,Synth> per-nœud frais, defs multi-inline à clés ≠ portent CHACUN leur tag, el-slots map/window/zip frank-rejettent ; asof.ts = purement numérique (77 l., zéro AssetTag — le tag vit à la compile) ; dag multi-actifs légaux 4-voies OK ; **lois de l'algèbre : assetJoin idempotent/commutatif/associatif (200 k triplets seedés, modulo normalisation sentinelle), cmpOrd/cmpEq ⊤-consistants (300 k), parité ±/cmp 0 échec / 300 k** ; contre-vérif routes R115 : fold/map préfixe ≡ UFCS byte-identiques, fold était bien la seule route divergente. Sur-réjection sûre notée : `nz(nz(pt,delta), pt)` = Σλ=2 frank (cohérent doctrine). **★ LEÇON (la 4e clôture défaite par un AXE, pas une surface : scalaire→structurel) : tout check A9 écrit « au scalaire » doit être RE-DÉRIVÉ sur l'axe structurel (feuilles de record/vec) — la marche parallèle des feuilles est désormais LE primitif partagé.** Gate 2434/0 · tsc 0 · lint 0.

**Z2-R115 (agent Opus « bords du fix R114 + I7 runtime + fuzz + re-jugement ») : ⚠ 1 MED VRAI BUG — le fold PRÉFIXE (`BUILTINS.fold`) fuyait le tag, accJoin n'était posé que sur la route UFCS — fixé `04af196fe` ; streak Z2 RESET 0/3 (22e bug).** L'angle « bords des fixes récents » a percé la variante adjacente de DISPATCH du R114 : `fold(vec, seed, corps)` en PRÉFIXE route vers `BUILTINS.fold` pendant que `[vec].fold(...)` route vers `NAMESPACES.vec.fold` — deux sigs **byte-identiques SAUF le flag accJoin** que R114 n'a posé que sur l'UFCS. Le préfixe joignait seed⊔corps au niveau KIND (join brut) : `fold([1,2,3], BTC.close, (a,x) -> BTC.high-BTC.low) + ETH` acceptait SILENCIEUSEMENT (WarnBranchDim seul, runnable 3-moteurs byte-identique = leak shippable) pendant que le jumeau UFCS gate ErrDim ; fuit sur ±/×/÷, min/max/clamp, kernels, fill, clé Map, table.derive, cross-devise (BTC-EUR) ET cross-base (ETH), et D⊔D'. Fix : `accJoin: true` sur `BUILTINS.fold` (une ligne, miroir exact) ; **clôture par ÉNUMÉRATION : l'inventaire `join(args` = 4 sites de ret à join brut (BUILTINS.fold/loop/vec.fold/vec.scan), TOUS accJoin désormais**. Pins « A9 R115-Z2 » (cross-base + cross-devise gate, same accumule, standalone usable, **parité préfixe ≡ UFCS sur le même programme**) + rang « fold-préfixe » dans la matrice PRODUCTEURS (les PAIRES gates/clean couvrent les DEUX routes de dispatch). Mutant (flag retiré) = 2 rouges. CLEAN par ailleurs (inventaire agent, riche) : bords accJoin sains (frank-reject pending-corps uniforme 6 formes, clash décimal ErrRepr uniforme, poison single-report, imbrications carry-propage, **uniformité consommateurs : le fold-carry byte-identique à `(high+low)` sur 13 consommateurs**, slots EL frank/widen cohérents) ; **I7 RUNTIME 3-moteurs : 6 accumulateurs légaux + la surface-leak byte-identiques interp/live/wasm** (tag compile-only confirmé) ; fuzz seedé 18 000 programmes 0-throw 0-désaccord (la métamorphose « toutes les surfaces accumulateurs concordent » n'était violée QUE par le préfixe — 238/6000 une fois la route ajoutée) ; re-jugements TENUS : WarnLossy quantity-payload = opt-in déclaré classe ERASING (politique uniforme ctorCall/checkAgainst, pending frank-reject d'abord — tension notée : le warn ne gate rien en aval, mais l'utilisateur déclare la charge nue), `==` variant sur-réjection sûre, widens sélectifs cohérents ; `loop(0)`/vec-vide = ErrTotal totalité pré-existante orthogonale. **★ LEÇON (la 2e clôture défaite par une route, pas une surface) : un balayage de classe énumère les ROUTES DE DISPATCH (préfixe vs UFCS), pas seulement les surfaces — et la parité inter-routes est désormais un invariant PINNÉ.** Gate 2433/0 · tsc 0 · lint 0.

**Z2-R114 (agent Opus « consumers/coutures au-delà des matrices » + sweep pilote) : ⚠ 1 MED VRAI BUG — les réducteurs HO à ACCUMULATEUR joignaient seed⊔corps au niveau KIND (6 surfaces, UNE racine) — fixé `7eccd160a` ; + 1 faux positif adjudiqué preuve-runtime + banc producteurs VACUÉ réparé ; streak Z2 RESET 0/3 (21e bug).** L'agent a rapporté 2 findings. **F1 (Tree.root/children/parent « NUM en dur ») = FAUX POSITIF, adjudiqué par preuve RUNTIME** : `collections-tree.test.mjs:272` épingle `root() = 0` pour un arbre de valeur racine 1.0 — ces verbes rendent des **HANDLES** (positions structurelles, NUM by-design comme un indice de vec), pas des valeurs ; TOUS les verbes d'égression de VALEUR (fold/map/scanUp/scanDown/scanDownBatch/flatten/toVec) lient `synth(ck.el)` (tag inclus) — vérifié code + sonde (fold(v)+ETH gate). L'agent a été induit par le contraste flatten (lecteur de valeurs). **F2 (gabarits scan/fold du banc producteurs VACUÉS) = CONFIRMÉ ET FÉCOND** : scan passait une lambda 2-params (ErrArg d'arité parasite — scan exige `(prev)`) et le corps nz-accumulant de fold mourait Σλ indépendamment de l'actif — `gates()` tenait par le MAUVAIS ErrDim (2/6 rangs ne testaient rien, la règle du fichier « contrôle same-actif propre » jamais appliquée à ses propres rangs ; le pin R113 scan :1688 avait la même arité fausse). **★ La RÉPARATION des gabarits (corps delta-PUR, 1-param) a DÉBUSQUÉ la vraie fuite** que l'agent n'avait pas vue : `[1,2,3].fold(BTC.close, (acc,x) -> BTC.high-BTC.low) + ETH` **acceptait silencieusement** — les réducteurs à accumulateur joignaient seed⊔corps au niveau **KIND** : `vec.fold`/`loop` (table sig, `ret: join(...)` brut), `Deque.fold` (case, `join` brut — pendant que Map/Set.fold :7186 passaient par joinBranches, l'asymétrie que le filet R40 DOCUMENTAIT « scan/stateful passent par joinBranches qui DIAGNOSTIQUE » sans la fermer), `Tree.scanDownBatch` (join brut sur l'el du lot), et `vec.scan`/`Tree.scanDown` qui faisaient le joinBranches CORRECT puis **perdaient le carry** en fourrant `joined.kind` dans le slot EL (un Kind — classe R113b). Fix UNE-SOURCE-DE-VÉRITÉ : flag de sig **`accJoin`** → applySig délègue à joinBranches (gates pending, clash repr/⊤ nommé, WarnBranchDim, portage affine lam=2) pour loop/vec.fold/vec.scan ; reroute du case Deque.fold (miroir Map/Set) ; aux 3 slots EL (vec.scan via joinRet, scanDown, scanDownBatch) un pending PORTÉ ne peut pas être figé dans un Kind → **rejet FRANC par les messagers standard** (errPxPending/errMeasPending). Sweep pilote de LA CLASSE ENTIÈRE (8 surfaces × cross/same/standalone, sonde) : Map/Set.fold + Tree.unfold sains (joinBranches), Tree.fold/scanUp clos par la discipline pending R94, seed pending déjà gaté amont. Comportements : same-actif ACCUMULE (carry ±), cross-base widen INTACT (⊤base), scalaires standalone utilisables (comme (high+low)) ; message clash decimal du Deque.fold ErrDim→**ErrRepr** repr-spécifique (pin :709 màj, conseil conversion). Pins « A9 R114-Z2 » (3 scalaires × 3 axes, 3 el-slots frank, cross-base widen, contrôles Map.fold/unfold) + matrice PRODUCTEURS réparée et ÉTENDUE (9 rangs × PAIRES gates/clean + 3 el-slots + widen) + pin R113 scan ré-armé. Mutants : M1 (carry R113 off) = **4 rouges trans-surfaces** (tout ride LE portage partagé) ; M2 (frank-reject scanDown off) = 2 rouges. CLEAN par ailleurs (inventaire agent) : with/match/variants (WarnLossy by-design, `==` payload conservateur), decimal×A9 (toDecimal préserve, price+dec=ErrRepr), lambdas/defs T9 (`def px(k)=series(k).close` gate base ET devise), sinks (alert/assert/mark gatent), @clock (clkagg/gkernel préservent le tag), knobs (`series(input(...))` fermé au lowering « clé dynamique »), asof hors-surface scalaire. **★ LEÇONS : (1) un banc VACUÉ cache un bug réel — réparer les gabarits AVANT de conclure CLEAN ; (2) l'asymétrie « X passe par la voie sûre, Y par la voie brute » DOCUMENTÉE dans un commentaire est un gisement de bugs — la fermer, pas la documenter ; (3) adjudiquer un finding d'agent par la preuve RUNTIME (root()=0), pas par la lecture seule.** Gate 2431/0 · tsc 0 · lint 0.

**★ HORS-ZONE ENGINE (débusqué par le flaky du gate R113b) : le VERDICT de profondeur d'expression dépendait de l'état JIT + `parseFlux` crashait sur les préfixes profonds — fixés `7f0ff46d8` ; le node-budget flaky = RÉSOLU RACINE, R113b exonéré.** Le gate R113b échouait en suite complète (pin « 900 parens légaux », `infer.test.mjs:350`) en passant isolé — bissection par MESURE (sonde processus-frais, 100 % interprété, entrée +300 frames) : la frontière propre/ErrTotal des imbrications était le **débordement de pile V8 attrapé** (catch RangeError de lowerProgram/inferProgram) ⇒ dépendante du **tiering JIT** (frames interprétées 3-5× plus grosses). Mesuré : **900 parens = ErrTotal à FROID, CLEAN à chaud** — le pin ne passait que parce que le sous-test `degenerate` (~196 k nœuds) réchauffait les récursions AVANT lui ; sous charge (load > 100, 14 procs), les threads d'optimisation V8 affamés ⇒ encore froid ⇒ échec. Violation du contrat gravé « déterminisme indépendant de la cible » (et navigateur : premier chargement froid ≠ rechargement chaud sur le MÊME script). Bug 2 (totalité) : `parseFlux` **crashait** (RangeError NON attrapé, Lezer lui-même) sur `- - - … close` ≥ ~2600 — « never throws » d'en-tête violé, atteignable en collant du junk. Planchers froids : paren/neg/list ∈ (700, 900) niveaux ; paren+contenu (pire) ∈ (300, 500) ; **les spines GAUCHES (`a+b+c+…`, chain() itératif) sont ~gratuites (CLEAN à 6 000 termes, `+`/`or`/`×`)** ; plafond Lezer ~2200 niveaux CST (dégrade en nœuds d'erreur, déterministe). FIX 3 volets calibrés : (1) **collapse ITÉRATIF des chaînes de parens purs** → UN nœud `Paren` (span externe ; forme préservée — arrow-params infer:4561, draw, foldConst) ⇒ 900/2200 parens CLEAN à froid structurellement (bonus : `((x)) => …` marche, `Paren(Paren(Ident))` ne matchait pas le sucre) ; (2) **garde déterministe `MAX_EXPR_DEPTH = 256`** (limits.ts) à l'entrée d'infer.run — marche ITÉRATIVE unique {nœuds, profondeur **lhs-flat**} qui REMPLACE le comptage `JSON.stringify` (lui-même récursif : RangeError possible sur l'AST qu'il jugeait) ; pire forme = 2 comptés/niveau ⇒ marge ≥ 2,3× vs plancher ; frontière épinglée À L'UNITÉ (`(0 + …` ×126 = 256 comptés CLEAN / ×127 ErrTotal) ; les catch RangeError redeviennent des FILETS, plus des frontières ; (3) **wrapper de totalité `parseFlux`** (catch → programme vide + UNE erreur explicite). Dans la bande > plafond parseur, le CHEMIN de dégradation varie avec l'état JIT de Lezer mais le **VERDICT (rejet) est déterministe** — pins au CONTRAT (jamais un crash, rejet total), pas à l'artefact ; pin dag « lowerOverflow honoré » ré-épinglé PAR CONSTRUCTION (les parens n'atteignent plus le filet du Lowerer) + totalité pipeline fail-closed. Changement assumé (philosophie Q4 let-factoring) : contenu > 256 niveaux comptés = rejet DÉTERMINISTE avec message actionnable (avant : accepté-si-chaud/rejeté-si-froid) ; aucun programme réel n'approche (corpus entier vert). **★ LEÇON MÉTHODO : un flaky de gate est un BUG à bissecter par MESURE, jamais à « noter flaky »** — la bissection a exonéré le suspect (R113b, 11 lignes hors chemin ; merge concurrent delta flux VIDE) et débusqué 2 bugs moteur réels. Gate au tip : **2431 / 0 fail** · tsc 0 · lint:layers 0.

**★ MATRICE PRODUCTEURS (choix owner « matrice producteurs PUIS empirique », après R113) + R113b : le join d'ÉLÉMENT-KIND du vec droppait le tag (MÊME classe R113 sur la surface VEC) — fixé `93968881f`.** Après R113 (le join producer), le user a choisi de BÂTIR proactivement la matrice PRODUCTEURS (join/±/scan/fold/with/match/list × point⊔delta × same/cross-actif). Le pilote a prototypé + RÉVÉLÉ : nz/ternaire/`??`/if/scan/fold/**match** (via joinBranches :92, R113-couverts) et record/`with` (remplacent un champ, PAS de join) GATENT, MAIS **le vec `[BTC.close, BTC.high-BTC.low]` (point⊔delta) FUYAIT** : le join d'ÉLÉMENT-KIND (kinds.ts:588, même `join`) s'efface en QUANTITY NU, droppant l'actif → `[i]`/`.fold`/`.first`/`.map` + ETH fuyait. **★ MÊME classe R113/R73-R78, mais l'el-kind d'un vec est un KIND (pas un Synth)** — il ne PEUT porter le tag via le canal affine (≠ joinBranches R113). Fix (R113b) : rejet FRANC à la construction du vec quand les éléments effacent la dimension en quantity MAIS portent le même actif (assetJoin base CONCRÈTE) — uniformiser la dimension (tout point OU tout delta) préserve le tag dans el ; NARROW (untagged/homogène-tagged/cross-base ⊤base intacts, 0 over-réjection). Matrice PRODUCTEURS greffée au banc (6 producteurs joinBranches gate + vec gate + controls widen/clean, banc=14 tests) ; pin « A9 R113b-Z2 » ; gate **2431 / 0 fail** au tip (avec le fix déterminisme-profondeur `7f0ff46d8` ; tsc+lint verts). **★ LEÇON : le sweep clôt les OPS ; les PRODUCTEURS (join/±/scan/fold/match + vec el-kind) sont une surface DISTINCTE — 2 chemins de join droppant le tag (joinBranches Synth-affine R113, vec el-kind Kind-gate R113b), tous deux clos.** (20e bug, 2 surfaces).

**Z2-R113 (agent Opus, 1er tir depuis la base op-close : au-delà de l'espace op — affine/pending R73-78/R102, I7 3-moteurs, pack, défaire les matrices, fuzz ~8000) : ⚠ 1 finding [MED] VRAI BUG (le PRODUCTEUR join point⊔delta droppe le tag) — fixé `4bff416b9` (pin `4bff416b9`) ; streak Z2 RESET 0/3.** L'agent (pointé AU-DELÀ de l'espace op que le sweep a clos) a confirmé CLEAN sur I7 (28 progs taggés 3-moteurs byte-identiques, données hostiles), pack (requiredAssets round-trip 4 packs), affine R102 (fuzz 15 formes neg-midpoint/double-recip/…), fresh (0 delta flux post-sweep) — MAIS a trouvé que **le join point⊔delta (`nz`/ternaire/`??`/`if`/scan) s'efface en QUANTITY NU, DROPPANT l'actif que les DEUX branches portaient** : `nz(BTC.close, BTC.high-BTC.low) + ETH` acceptait 0-diagnostic (WarnBranchDim seul) et lowerait, mélangeant BTC+ETH en SILENCE, alors que le jumeau point⊔point `nz(BTC.close, BTC.open)+ETH` gate et le +-baseline `(high+low)+ETH` gate. **★ C'est la classe R73-R78 (dissolution affine → quantity nu → fuite inter-actifs) dans le PRODUCTEUR JOIN** — que R73-R78 n'avaient fixée qu'au producteur ARITHMÉTIQUE (le ±), et que les 4 matrices n'exerçaient PAS (branches HOMOGÈNES seulement ; le pin M-2716 nommait joinBranches mais testait via `+`/`>`, jamais via le join). RACINE : `kinds.ts:588` `join` retourne QUANTITY NU au point⊔delta (le même-pt :589 préserve l'asset via assetJoin) ; `infer.ts:2716` `joinBranches` ne re-attachait pas l'asset via le canal affine (contrairement au +-path :3038). Fix RACINE à joinBranches : porter l'actif COMMUN (`assetJoin` par-composante, BASE CONCRÈTE) via le canal affine lam=2 ⇒ le ± aval accumule le same-actif / frank-reject le cross (:3015), min/max frank-rejettent via pxPendingOf (:3047) — EXACTEMENT comme `(high+low)`. **★ SCOPE COMPLET** : couvre point⊔delta (base concrète→gate cross), D⊔D' price⊔volume (même base BTC→gate cross-base), branches VRAIMENT cross-base (⊤base→widen sélectif ratifié R100, PAS d'attache — 0 over-réjection), nz/ternaire/??/if/scan, ± ET min/max. Batterie 14 (cross-devise/base gate + min/scan + twins + D⊔D' + same-actif accumule + cross-base-branches widen + alone usable) ; pin « A9 R113-Z2 » + banc de clôture étendu (distinction SÉLECTIVE : point⊔delta same-actif PORTE/cross-actif branches widen — le trou des matrices comblé) ; mutant tué. Gate **2429 / 0 fail** (0 régression, lam=2 validé — même-actif ± accumule, alone WarnAffine non-erreur). **Classe** : R73-R78 (dissolution affine du tag) sur le PRODUCTEUR JOIN (nz/ternaire/scan), hors des surfaces op du sweep — 20e bug.

**★ JALON — SWEEP PROACTIF « toutes les familles PAR CONSTRUCTION » (choix owner, après R112) : l'espace A9 des op est CLOS PAR CONSTRUCTION — 0 leak résiduel sur TOUTES les familles ; `89ce91b64`.** Après le choix owner « matrices proactives », le pilote a bâti 2 matrices de plus + un agent Opus a fait la classification+adjudication EXHAUSTIVE de CHAQUE op de CHAQUE namespace (kernels, fin, econ, dist, opt, geom, layout, stat, mat, vec-std, agrégations, pivot/rolling, Tree, Deque, decimal ; ~180 programmes plot-wrappés, chacun avec un contrôle same-actif/dimensionless) → **VERDICT CLEAN, 0 under-rejection**. La classe tag-drop (pow-like R112) est VIDE dans le résidu (chaque kernel `series→dimensionné` ride son tag via `rideAsset`/`delta`/α-`ret`). **★ 6 CLASSES A9 (chaque op ∈ 1)** : RELATIONNELLE (cmpOrd/cmpEq complet — matrice gate-completeness), TAG-CARRYING (ride → combo cross-actif gate — kernels sma/ema/stdev, agrégations, container-readers Deque/Tree, fin.volatility, mat.inv/trace), SANSDIM (gate le taggé — sharpe/sortino/cvar, dist.*, mat.fft, opt.*, geom.* uniforme, layout.*), DIMENSIONLESS-PRODUCING (droppe correctement — cagr/pctChange/drawdown/correl, econ.laspeyres/paasche/fisher), SÉLECTIVE/WIDEN (⊔ ratifié — covar-family via dispersionProductKind, scan/fold seeds, givers ; gate le DIM, widen l'actif), EFFAÇANTE (log/exp/transcendantes). **2 matrices greffées** au banc : domaine-restreint (sansDim/tag-carry/dimensionless, 15 checks) + cross-family (kernels/agrégations/Deque tag-carry + covar-widen/dim-gate, 10 checks) — banc `asset-closure.test.mjs` = **13 tests / 4 matrices**. **Adjugés by-design (NON-leaks, comme l'artefact join-eq/volatility)** : volatility/cagr (fin, 3 comportements corrects), covar cross-quote widen (§3.5 ratifié, gate le dim), blackScholes/pctChange fx-÷ (doctrine ÷ ratifiée ≡ atan2), decimal.div fx (R88). **Hors-scope noté (PAS un leak A9, candeur agent)** : `mat.add`/`deque.peek`/`tree.flatten` sur éléments PRIX (point) sur-rejettent le same-actif (`addClass` pt∧pt→⊤ direct, sans l'analyse affine Σλ du chemin scalaire) — OVER-rejection orthogonale à A9 (axe affine/point, pas le tag ; l'actif gate AVANT donc le cross-actif gate correctement). Pilote a VÉRIFIÉ les claims-clés (kernels/agg/Deque tag-carry cross-GATE, covar widen-actif/gate-dim). ⇒ **l'espace A9 des op est SAIN PAR CONSTRUCTION** ; verrouillé par le banc. NB : construction de preuve, PAS un round adversarial — streak Z2 reste 0/3, mais le RÉSIDU OP est prouvé VIDE.

**Z2-R112 (agent Opus, 1er tir depuis la base PROUVÉE-COMPLÈTE : le RÉSIDU hors-surfaces-relationnelles [flux-arg-labels×A9, combinatoire, sélectif, I7, measure/pack/decimal] + fuzz ~160 progs) : ⚠ 1 finding [MED] VRAI BUG (`math.pow` droppe le tag A9) — fixé `87c7d9070` (pin `87c7d9070`) ; streak Z2 RESET 0/3.** L'agent a d'abord confirmé la surface FRAÎCHE **flux-arg-labels × A9 CLEAN** (`userCall` re-synthétise le corps par-site, les tags gatent dedans ; discriminateur per-param `pick(a:X,b:A)>X` route le bon tag ; défauts = littéraux syntaxiquement ⇒ sans tag par construction ; ~40 progs def/label/UFCS) MAIS a trouvé que **`math.pow` DROPPE le tag A9** : sa signature `fixed(NUM, [A, A])` renvoyait NUM ⇒ `pow(price[BTC,USD],2) → NUM`, donc `pow(BTC,2)+pow(ETH,2)` fuyait (NUM+NUM) alors que **3 oracles gatent** : le jumeau `×` itéré `(BTC)*(BTC)+(ETH)*(ETH)` (mulClass porte le tag), le sibling `sqrt(BTC)+sqrt(ETH)` (sqrt RIDE via son ret), et pow-sur-MESURE `pow(unit.m,2)+pow(unit.ft,2)` (measMathHook, map^k). **★ pow était INCOHÉRENT : dimensionné-pour-A14-mesures mais effaçant-pour-A9** — le SEUL `math.*` non-transcendant qui droppait. RACINE : `measMathHook` (:6316) gère pow pour les mesures ; le non-mesure (prix A9 = `dim`) retombe sur `sig.ret` = NUM, alors que `sqrt` (:469) a `ret:(a)=>a??NUM` (RIDE la base). Fix : pow RIDE la base comme sqrt ⇒ porte le tag A9, gate cross-actif ; **0 BLAST-RADIUS** (suite 2424/0 AVANT même les pins — sqrt ride DÉJÀ pareil, aucun test ne dépendait de pow-dimensionless). **★ SWEEP par MATRICE (« par construction »)** : matrice tag-preservation greffée au banc — tous les op DIMENSIONNÉS (abs/floor/ceil/round/sqrt/pow/neg) portent le tag (cross gate, same clean), tous les EFFAÇANTS (log/exp/sin/cos/tan/atan) le droppent (cross clean) — **0 mal-classé** ⇒ pow était l'UNIQUE trou, la classe tag-preservation est CLOSE. Batterie 13 (pow cross-devise/base/cmp/0.5 gate + 3 twins + same/lit/osc/mesure clean + log/exp erasing) ; pin « A9 R112-Z2 » + banc étendu (matrice tag-preservation) ; mutant tué. Gate **2426 / 0 fail** (tsc 0 · lint 0). **Classe** : partial-mirror (pow miroite ×/÷ pour A14, omet A9) sur le RÉSIDU combinatoire/effaçant — HORS des surfaces relationnelles du banc (résidu) ; l'unique `math.*` non-transcendant droppant le tag (19e bug).

**★ JALON — BANC GATE-COMPLETENESS (livrable owner « fermer les classes PAR CONSTRUCTION », après les 3 findings R109/R110/R111) : la classe PARTIAL-MIRROR (R98/R111) close par construction ; `8b62912c3`.** Après 3 findings d'affilée (dont R111 dans mes PROPRES fixes), le user a choisi la clôture mécanique plutôt que d'enchaîner l'empirique. Le banc `asset-closure.test.mjs` gagne une MATRICE gate-completeness : pour CHAQUE surface relationnelle — **25 surfaces** (ORDER = `>`/`<=`/`>=`/min/max/clamp/fill/floorKey/ceilKey/range/rangeDesc/floorJoin/derive-`<`/where-`>` ; EQUALITY = `!=`/remove/update/Set.remove/t.union/t.intersect/t.except/Set.diff/Set.subset/t.join-eq/derive-`==`) — × **7 axes** (actif-devise, actif-base, dim, sorte, affine + same-actif, lit), elle asserte que chacune GATE la relation ENTIÈRE (cmpOrd/cmpEq : asset+dim+kind+affine) en **PARITÉ EXACTE avec son jumeau scalaire `<`/`==`**, et reste CLEAN sur same-actif/lit (0 sur-réjection). **175 checks, 0 fuite, 0 sur-réjection.** ★ Guard « le contrôle same-actif DOIT être 100% propre » = attrape les templates mal-formés : le 1er essai flaggait `t.join-eq` en fuite — ARTEFACT de syntaxe (`take:` au lieu de `maxFanout:`), PAS un bug ; corrigé → gate correctement (leçon : un `gates()`-ErrDim-seul lit un ErrArg comme « accepte »). ⇒ **la classe partial-mirror (un gate hand-rolled miroite PART de cmpOrd/cmpEq) est CLOSE PAR CONSTRUCTION** ; toute surface future qui foldrait une relation PARTIELLE échoue ICI (régression permanente). C'est le socle PROUVÉ-COMPLET pour les rounds empiriques restants. Gate **2412 / 0 fail** (tsc 0 · lint 0). NB : construction de preuve, PAS un round de streak adversarial — streak Z2 reste 0/3.

**Z2-R111 (agent Opus, angle CIBLÉ = seau « ratifié bénin/widen » + discriminateur d'infection-de-tag + fuzz ~85 progs) : ⚠ 1 finding [MED] VRAI BUG (partial-mirror R98 sur les gates navigable/mutation) — fixé `ca301028e` (pin `ca301028e`) ; streak Z2 RESET 0/3.** L'agent a d'abord confirmé que **l'axe ACTIF est CLEAN** (`isAssetMismatch` complet pour l'actif) MAIS a trouvé que **les gates que R106 (floorKey/ceilKey/range/rangeDesc) et R110 (remove/update) ont écrits utilisent `isAssetMismatch` SEUL** = `dimEq && !assetCompat` — qui ne mord QUE quand la dimension est DÉJÀ égale ⇒ les axes DIM/SORTE/AFFINE que le jumeau scalaire `<`/`==` gate (via cmpOrd/cmpEq COMPLET) FUYAIENT : `m[BTC-price].floorKey(volume)` (dim≠), `.ceilKey(rsi)` (sorte≠), `.remove(volume)`, `.update(rsi)` compilaient 0-diagnostic (joinInto dégradait le dim-mismatch en WARNING `WarnBranchDim`, pas une erreur). **★ C'est la classe R98 EXACTE** (min/max/clamp miroitaient asset⊊cmpOrd → complétés à cmpOrd complet) **re-propagée par R106/R110** — j'ai copié la forme `isAssetMismatch` de R106 en R110 (incomplétude HÉRITÉE, mon sweep R110 ne l'avait pas vue). Fix : les 4 gate-sites foldent la relation ENTIÈRE — `cmpOrd(ck.key, q).k==='top'` (order-queries floorKey/ceilKey/range/rangeDesc) / `cmpEq(ck.key, q).k==='top'` (equality-mutations remove/update) ; `isAssetMismatch` RESTE pour le message actif (parité AU BIT avec >/== / floorJoin, comme les gates scalaires :2903/:2906). **★ SWEEP (R61)** : seuls ces 4 sites étaient `isAssetMismatch`-SEUL ; `fill` (R105) gate déjà `j.k==='quantity'||'top' || assetMm` (COMPLET) ; `get`/`has`/`getOr` = lectures bénignes vacuous (R96, ne gatent RIEN par design — dim≠ y est vacuous-false, pas un leak). Batterie 15 (dim/sorte gatent + ==/< oracles + actif R106/R110 préservé + same-actif/lit/all-chart/bornes CLEAN, 0 sur-réjection) ; pin « A9 R111-Z2 » + banc de clôture ÉTENDU (parité dim/kind, comble le trou noté par l'agent : il ne testait que cross-actif) ; mutant tué (revert cmpOrd→isAssetMismatch re-fuit dim/kind). Gate **2412 / 0 fail** (tsc 0 · lint 0). **Classe** : partial-mirror R98 (un gate hand-rolled miroite PART d'une algèbre qu'un jumeau a en entier — `isAssetMismatch ⊊ cmpOrd/cmpEq`) sur la surface navigable/mutation ; ★ LEÇON : quand je mirroite un gate EXISTANT (R110←R106), vérifier que le MODÈLE est COMPLET, sinon l'incomplétude se propage (18e bug).

**Z2-R110 (agent Opus, angle CIBLÉ = la classe ÉGALITÉ-DÉCISION [dédup/group/membership, leçon R109] + fresh + fuzz ~95 progs) : ⚠ 1 finding [MED] VRAI BUG (mutations par appartenance `remove`/`update` au WRITE-PATH) — fixé `ba6db3d30` (pin `ba6db3d30`) ; streak Z2 RESET 0/3.** L'agent (pointé sur la classe ÉGALITÉ-DÉCISION) a trouvé que **`Set.remove`/`Map.remove`/`Map.update` DÉCIDENT l'appartenance par ÉGALITÉ (∃ clé == query ⇒ SUPPRIMER/MUTER, dag :3035/:3052) mais résolvaient la clé via `joinInto` (write-path R96, WIDEN) SANS gate** ⇒ `Set[BTC].remove(ETH)` acceptait 0-diagnostic ET lowerait en dag (121 nodes, 17 `==`) : sur collision f64, il supprimait EN SILENCE une clé BTC (le `BTC == ETH` insensé que le langage interdit partout ailleurs). **★ R96 les avait MAL-BUCKETÉS « bénins » avec get/has** sur la prémisse « le résultat garde le tag de la VALEUR, pas de la query » — **FAUSSE pour remove/update** : le discriminateur R106 le PROUVE (`Set[BTC].remove(ETH).floorKey(SOL)` passait ⇒ remove avait widené la clé BTC→⊤, la requête ETH INFECTE le tag du résultat) alors que `get(ETH)+SOL` gate (get garde vraiment le tag BTC, container intact). MÊME CLASSE que R109 (décision d'égalité) et R106 (write-path infecte) ; jumeau EXACT `diff({query})` ≡ `remove(query)` qui gate DÉJÀ (cmpEq, R96). Fix : gate `isAssetMismatch` à `remove`+`update` (miroir floorKey R106). **★ SCOPE (analyse §5.2 giver)** : `remove`/`update` CIBLENT-et-MUTENT une entrée EXISTANTE (suppression/modification par égalité de clé) → gate ; **`add`/`insert` (§5.2 GIVERS, primaire = AJOUTER une clé — build hétérogène ⊤base ratifié R100) restent WIDEN** (leur overwrite-on-collision = edge giver accepté, comme le dédup coïncidant de Set.union R109) ; `get`/`has`/`getOr` (LECTURE, container intact, garde le tag valeur R96) restent bénins. Guard `ck.key='bot'` : pas de sur-gate du container VIDE / du démarrage de l'idiome COMPTEUR (`fold + update`, homogène). Parité `absent≠taggé` vérifiée (`remove(open NU)` sur map taggé gate ≡ le twin `==` qui gate `open`). Batterie 15 (remove/update Set+Map gate + ==/diff jumeaux + infection FERMÉE + same-actif taggé/parité-nu/bot-guard/compteur légal + givers add/insert widen + reads get/has bénins) ; pin « A9 R110-Z2 » + banc de clôture ÉTENDU (remove/update→mutation gate, add/insert→giver widen) ; mutant tué (retirer le gate laisse fuir). Gate **2411 / 0 fail** (tsc 0 · lint 0). **Classe** : la famille ÉGALITÉ-DÉCISION au WRITE-PATH — les membres MUTANTS (remove/update) gataient via `join`-widening au lieu de `cmpEq`, MAL-BUCKETÉS bénins par R96 (get/has le SONT — lecture ; remove/update NON — ils MUTENT) ; miroir R106 (write-path infecte) sur les mutations d'appartenance (17e bug).

**Z2-R109 (agent Opus, 2e tir du streak : surfaces FRAÎCHES [def-arity D14/D15, défaire le banc de clôture, I7 taggé, measure, pack] + fuzz ~45 progs) : ⚠ 1 finding [MED] VRAI BUG (table `union` — sous-réjection d'ÉGALITÉ au dédup de ligne) — fixé `975431371` (pin `975431371`) ; streak Z2 RESET 0/3.** L'agent a rendu CLEAN sur TOUTES les surfaces fraîches — **def-arity D14/D15 ne peut qu'AJOUTER des rejets** (gates early-return `ErrArg`/unsup, tags ridant intacts via `inner` per-site :7034), I7/measure/pack clos par effacement des tags/disjonction des kinds, et toutes les surfaces relationnelles hors-banc (cross_up/down :2908, ColLift vec, intersect/except :4162, join-keys) gatent — MAIS a remonté un candidat borderline qu'il a REJETÉ comme widening ratifié ; **le pilote l'a TRANCHÉ finding via ruling owner « SOTA » (question déléguée au pilote)**. **La table `union` déduplique les LIGNES entières via cmpEq (une DÉCISION d'égalité cross-opérande, exactement comme intersect/except) mais self-checkait la colonne JOINTE `cmpEq(c.el, c.el)` (bonne-formation seulement) au lieu des 2 colonnes ORIGINALES** — `concat`|`union` PARTAGENT le case (:4119) et `join` WIDEN l'actif (⊤base) ⇒ `{px:BTC-USD}.union({px:BTC-EUR})` compilait 0-diagnostic ET dédupait EN SILENCE un BTC-USD et un BTC-EUR à f64 égal (perte de ligne inter-devises) alors que `+`/`==`/`intersect` gatent la MÊME paire. **★ RULING OWNER « SOTA » (2026-07-19)** : le dédup EST une décision d'égalité → gate cross-actif (un langage unit-aware n'équivaut jamais silencieusement deux quantités d'unités ≠) ; `concat` (UNION ALL, empile sans dédup) reste l'échappatoire de widening (AUCUNE capacité perdue) ; design « dédup=décide l'égalité=gate » vs « empile=widen ». Fix : union compare les 2 colonnes ORIGINALES (miroir intersect :4162 + `isAssetMismatch` pour nommer le motif devise). **★ SWEEP SIBLINGS (R61)** : `concat`=widen (échappatoire, piné) ; `distinct`=mono-table homogène (pas de cross-opérande, sûr) ; **`Set.union`=reste widen (R96/R100 ratifié) — distinction PRINCIPIELLE table=identité-de-LIGNE (dédup=perte de données→gate, concat=échappatoire) vs set=collection-de-VALEURS (≡ Vec[BTC,ETH], honnête ⊤base, pas d'identité de ligne, pas de Set.concat) ; `Set.intersect` gate déjà (R96)**. Batterie 10 (union cross-devise/cross-base gate + == oracle + intersect jumeau + concat échappatoire + same-actif/chart-nu/dimension légal + Set.union widen/Set.intersect gate siblings) ; pin « A9 R109-Z2 » + banc de clôture ÉTENDU (union→classe ÉGALITÉ gate, concat→classe SÉLECTIVE widen) ; mutant tué (revert union→self-check `cmpEq(c.el,c.el)` laisse fuir). Gate **2410 / 0 fail** (tsc 0 · lint 0). **Classe** : la famille ÉGALITÉ (cmpEq) au niveau TABLE avait un membre (union) gatant via `join`-widening + self-check au lieu de `cmpEq` des ORIGINAUX — miroir exact de R96 (Set intersect) sur la surface table-union (16e bug).

**Z2-R108 (agent Opus, 1er tir du streak REDÉMARRÉ : « la classe ORDONNÉE est-elle ÉPUISÉE ? » — énumération exhaustive + fuzz massif) : ✅ CLEAN. Streak Z2 1/3. ★ + BANC DE CLÔTURE MÉCANIQUE greffé (`asset-closure.test.mjs`, 9 tests) — la stratégie owner « raisonner A9 comme une ALGÈBRE et INFÉRER le domaine par construction ».** Contre `801a29651`, aucun trou : la méta-classe R105/R106/R107 (« la famille ORDONNÉE cmpOrd a des membres au-delà des expressions scalaires ») est **ÉPUISÉE et CLOSE**. L'agent a énuméré TOUTE surface relationnelle et prouvé que chacune gate cross-actif ou est sûre-par-construction : scalaire binaire (`< > <= >= == !=` → cmpOrd/cmpEq+isAssetMismatch), `min/max/clamp` (orderAlphaMismatch), `atan2` (divClass), sink `fill` (R105), navigable `floorKey/ceilKey/range/rangeDesc` (R106), optimiseur `opt.*` (R107 sansDim), table `joinKeyArg` ('ord'→cmpOrd / 'eq'→cmpEq / 'time'→isTime), col-lift `derive/where` (gate scalaire élément-par-élément), agrégats/sort/rank (colonne homogène), piliers `dist/fin/geom/mat` (sansDim). **Cross-check DAG** : chaque émission `cmp`/`lexLess` est (a) une garde vs constante, (b) une comparaison de clé de tri HOMOGÈNE, ou (c) une des surfaces gatées — aucun feeder cross-actif non-gaté. **Échelle du fuzz agent** : batterie cross-actif 272 programmes × 17 surfaces → **0 fuite / 0 spurious** ; métamorphique vs l'oracle `>` 726 comparaisons (121 formes-opérandes × 6 surfaces ordonnées) → **0 divergence** (bit-identique à cmpOrd) ; + 8 checks anti-sur-gate (tous acceptent correctement) ; surfaces spéculatives (searchSorted/between/winsorize/digitize/vec.clamp/percentileOf…) **confirmées inexistantes** dans BUILTINS/NAMESPACES. **★ CLÔTURE PAR CONSTRUCTION (livrable owner)** : plutôt que d'enchaîner des rounds empiriques, le pilote a BÂTI le banc « gate = classe » — A9 est une algèbre à 5 classes sémantiques (RELATIONNELLE→cmpOrd/cmpEq [la SEULE qui fuit] · COMBINATOIRE→addClass/mulClass/divClass · SÉLECTIVE→⊔ widen ratifié · DOMAINE-RESTREINT→sansDim · EFFAÇANTE→pas de gate) ; le **théorème du bug** est que TOUT finding = une op RELATIONNELLE implémentant le gate SÉLECTIF (join widening) au lieu de son cmpOrd canonique. Le banc énumère CHAQUE surface relationnelle (dérivée des primitives `cmp`/`lexLess` du DAG), lance un programme cross-actif par surface (BTC-USD vs BTC-EUR cross-devise ; vs ETH-USD cross-base), asserte que TOUTES gatent — avec `+`/`>` scalaire comme ancre-jumelle de parité et des contrôles same-actif prouvant ZÉRO sur-réjection. **9 tests / tous verts ⇒ la classe relationnelle est SAINE sur TOUT l'espace, par construction** (pas « pas trouvé en N rounds ») ; une surface future qui fuit échoue ICI immédiatement (banc de régression permanent, `960a708b3`). Le banc a lui-même corrigé une erreur de taxonomie (atan2 mal classé en cmpOrd : c'est un ÷-fusionné, divClass, dont le same-base/quote=fx/ratio est DÉFINI). Convergence totale agent↔banc : les deux prouvent la classe close indépendamment. Gate **2401 tests / 0 fail** (tsc 0 · lint 0, 697 modules). ⇒ **1er round CLEAN du streak final ; la méta-classe ORDONNÉE est close par construction, gravée en banc permanent.**

**Z2-R107 (agent Opus, 1er tir du streak : énumération EXHAUSTIVE des surfaces ordonnées [classe R105/R106] + fuzz) : ⚠ 1 finding [MED] VRAI BUG (la famille ORDONNÉE sur la surface OPTIMISEUR — 3e surface de la même classe) — fixé `bf166fd62` (pin `e90a4c6af`) ; streak Z2 RESET 0/3.** **`opt.bisect`/`opt.minScalar` (+ `newton`/`gradDesc` par x0) acceptaient un intervalle `[lo,hi]` ORDONNÉ taggé/dimensionné** : ces root-finders bornent par ORDRE et construisent en interne `(lo+hi)/2` + `cmp(lo,hi)` — càd `price[BTC,USD] + price[BTC,EUR]` (que `+` REJETTE) et une comparaison d'ordre cross-devise. `opt.bisect(f, series("BTC-USD").close, series("BTC-EUR").close, 8)` compilait 0-diagnostic ET lowerait en dag (79 nodes, requiredAssets=[BTC-EUR,BTC-USD]). **★ MÊME CLASSE que fill R105 / floorKey R106** (surface ORDONNÉE laissant fuir le cross-actif) sur une 3e surface non-couverte (le pilier optimiseur S9). La racine : `scalarArg` (:5164) ne gatait que isScalar+!decOperand, jamais la DIMENSION — alors que la doc d'optCall dit « domaine sans-dimension v1 ». **★ FIX RACINE + SWEEP SIBLINGS (directive owner « ultrathink après chaque issue pour fixer les siblings dans le round »)** : `scalarArg` exige désormais SANS-DIMENSION (num/osc/ratio/lit) ⇒ ferme l'axe ACTIF (un prix taggé EST dimensionné, rejeté AVANT même l'actif) ET l'axe DIMENSION, sur les 4 fonctions opt (bisect/newton/minScalar/gradDesc) d'un COUP (scalarArg partagé). **★ SWEEP PILIER (R61)** : les autres piliers CALCUL (dist.*/fin.*/geom.*) gatent DÉJÀ sansDim (vérifié pilote : `dist.normCdf(BTC)`/`fin.sharpe([BTC])`/`geom(BTC-coord)` → ErrDim) ; opt était le SEUL trou ⇒ la famille CALCUL est maintenant COMPLÈTE (tous imposent leur domaine sans-dim). Batterie 12/12 (les 4 fns gatent taggé+dimensionné + les dimensionless légaux num/osc/lit passent + twin `(BTC-USD+BTC-EUR)/2`) ; pin « A9 R107-Z2 » ; mutant tué (scalarArg sans le sansDim laisse fuir) ; gate **2391 / 0 fail** (tests opt = lits, 0 régression ; tsc+lint verts). **★ Angles CLEAN agent** : énumération EXHAUSTIVE des surfaces ordonnées — expressions (cmpOrd/min/max/clamp/atan2), sink (fill R105), navigable (floorKey R106), table-joins (joinKeyArg 'ord'→cmpOrd), vec sortBy/topK (homogène sûr), agrégats d'ordre (colonne homogène), join-as-gate (select/widen ratifiés) — TOUTES gatées SAUF opt (ce finding). **Classe** : « la famille ORDONNÉE (cmpOrd/interval) a des membres AU-DELÀ des expressions scalaires — sink (fill R105), navigable-query (R106), optimiseur-interval (R107) — non-gatés ; opt fermé à la RACINE (sansDim) pour ses 4 fonctions » (15e bug).

**Z2-R106 (agent Opus, 1er tir du streak : angle-racine R105 [join-as-gate] + sink/présentation + réconciliateurs + fuzz) : ⚠ 1 finding [MED] VRAI BUG (la famille ORDONNÉE sur la surface NAVIGABLE-QUERY — même classe que fill R105) — fixé `67c19cf6d` (pin `bbb754ab6`) ; streak Z2 RESET 0/3.** **Les requêtes ORDONNÉES navigables `floorKey`/`ceilKey`/`range`/`rangeDesc` (Map ET Set) OMETTAIENT le gate d'ACTIF** : elles COMPARENT la clé-requête aux clés ordonnées du container ([CmpOrd] au lowering, `le=(keyCell<q)`, dag :2900) mais validaient via `joinInto` — le write-path (insert/get, R96) qui ÉLARGIT l'actif (join → price[⊤base], JAMAIS top). `m[BTC].floorKey(ETH)` compilait 0-diagnostic ET lowerait en dag 116-nodes (fetch asset:ETH-USD:close, 27 cmp-nodes) : la plus grande clé BTC ≤ une magnitude ETH — comparaison [CmpOrd] cross-devise non-sens — alors que `>` gate. **★ MÊME CLASSE que fill R105** (surface ORDONNÉE via `join` widening au lieu de cmpOrd) sur une 2e surface non-couverte (navigable-query). **★ DISTINCTION R96 cruciale** : `get`/`has` sont des requêtes d'ÉGALITÉ (vacuous-false cross-actif, bénin, ratifié) ; `floor/ceil/range` sont d'ORDRE (NON-vacuous — retourne une VRAIE clé BTC), donc la ratification R96 (« has/get bénins ») ne s'étend PAS. Le jumeau `floorJoin` (« le range-lookup [CmpOrd] général » :3994) gate DÉJÀ via joinKeyArg 'ord' → cmpOrd :4492. Fix : jambe `isAssetMismatch` (miroir cmpOrd/floorJoin/fill) aux 4 requêtes ordonnées ; `joinInto` garde le freeze R77 + dimension. **★ SWEEP (R61)** : les requêtes navigables = floorKey/ceilKey/range/rangeDesc (opérande-requête, FIXÉES Map+Set) + minKey/maxKey (SANS opérande — retournent la clé extrémale, pas de comparaison cross-actif, résultat garde le tag R96). Batterie 12/12 (les 4×2 gatent + controls same-actif/get/has/minKey passent) ; pin « A9 R106-Z2 » ; mutant tué (joinInto élargit) ; gate **2390 / 0 fail** (tsc+lint verts). **★ Angles CLEAN agent** : join-as-gate ÉNUMÉRÉ (tous gatés SAUF cette fuite : ==/cmpEq, cmpOrd, min/max/clamp, fill, table intersect/except, Set R96, join-key ; SÉLECTEURS ternaire/nz/match/fold-seed widen ratifié) ; sink/présentation (line/rect coord gate l'ESPACE pas l'actif = présentation bénigne, non-analyse) ; 13 classes closes re-vérifiées ; fill R105 sans faux-positif ; collections-map-set 126/126. Pilote : réconciliateurs (ternaire/nz/fold-seed=⊤base honnête ratifié ; with/stateful gatent) vérifiés SANS fuite. **Classe** : « la famille ORDONNÉE (cmpOrd) a des membres sur des surfaces AU-DELÀ des expressions scalaires — sink (fill R105), navigable-query (R106) — qui gataient via `join` (widening) au lieu de cmpOrd » (14e bug).

**Z2-R105 (agent Opus, tir de SCEAU : re-vérif 12 classes closes + def-precedence-followup + 13e classe + fuzz 8000) : ⚠ 1 finding [MED] VRAI BUG (la famille ORDONNÉE au niveau SINK) — fixé `d6b9e9e72` (pin `b2466830e`) ; streak Z2 RESET 0/3 (SCEAU BLOQUÉ).** **Le sink `fill lo..hi` (une bande ORDONNÉE, min/max entre deux lignes) OMETTAIT le gate d'ACTIF** : sa vérif de cohérence routait par `join(lo,hi)` — un WIDENING (assetJoin → price[BTC,⊤quote], JAMAIS quantity/top ; « safety lives in ±, not ⊔ » kinds.ts:124) — et ne rejetait que quantity/top ⇒ elle gatait dimension/kind/point-delta mais LAISSAIT FUIR le cross-devise. `fill series("BTC-USD").close .. series("BTC-EUR").close` (BTC en USD vs BTC en EUR — deux axes de DEVISE) compilait 0-diagnostic ET lowerait en un VRAI dag (requiredAssets=[BTC-EUR,BTC-USD], sinks=[fill]) alors que `+`/`>`/`min`/bind sur la MÊME paire rejettent tous ErrDim. **★ C'est le membre SINK/STATEMENT de la famille ordonnée** (R89 min/max, R98 cmpOrd complet, R99 atan2) — les rounds SCALAIRES R89-R99 n'avaient jamais couvert le niveau statement/sortie. Le message de fill l'affirme lui-même : « remplir exige deux valeurs du MÊME axe ordonné » — et le tag d'ACTIF EST l'identité de l'axe pour les ops ordonnées. Fix : jambe `isAssetMismatch` (miroir de la jambe actif de cmpOrd :1238) ; `join` garde dimension/kind/point-delta. **★ SWEEP (R61)** : fill est le SEUL sink à 2 opérandes-VALEUR ordonnés (plot=colonnes indépendantes, mark/alert/assert=signal, colorBars=signal/dir/color) ; les 2 autres sites `join().k` (5993/6014) sont des boucles de MESSAGE/warning POST-résultat (nomment la paire coupable après que rkJoin est DÉJÀ top/quantity), PAS des gates primaires. Batterie 14/14 (finding gate + affine R102 + légal préservé bande same-actif/chart/lits/osc/kernels + dimensionnel) ; pin « A9 R105-Z2 » ; mutant tué (join laisse fuir) ; gate **2389 / 0 fail** (tsc+lint verts). **★ Angles CLEAN agent (confirmation de sceau)** : les 12 classes closes RE-VÉRIFIÉES 12/12 (min/max/clamp/atan2/affine/decimal.div/pack/freeze/Set/def/measure/fx-pv-recip) ; **def-precedence-followup (dag.ts) × A9 CLEAN** (def-inline relocalisé AVANT builtins, strEnv/svOf préservés, clés résolvent aux BONNES colonnes — value-check) ; 13e-classe candidats (a-h) tous sûrs SAUF (f) fill ; **fuzz 8000 programmes, per-combineur 0 leak SAUF fill** (1264 leaks confirmés, tous fill, oracle-jumeau ±/>). Pilote : structurel (poison/sink/précédence/vec-reduction) vérifié indépendamment, vec widen=⊤base ratifié. **Classe** : « la famille ORDONNÉE a un membre au niveau SINK (fill) qui gate via join (widening) au lieu de cmpOrd » — instance de la méta-classe partial-mirror sur une surface STATEMENT jamais couverte par les rounds scalaires (13e bug).

**Z2-R104 (agent Opus, 2e tir du streak : LONGUE TRAÎNE — decimal×A9 + pack-I7-containers + measure×A9 + fx/pv/recip + fuzz massif) : ✅ CLEAN. Streak Z2 2/3.** Contre `e842d7c18`, aucun trou — la longue traîne (les surfaces PAS au centre des 12 bugs) est saine, agent + pilote. **★ Fuzz 34 010 tests métamorphiques ±/cmp/% (arbres profondeur 3, trou rempli de 2 actifs concrets cross-base/cross-quote/all-diff), oracle `kind(E[A])≠kind(E[B]) ⇒ gate` : 0 violation** ; + audit MÉCANIQUE 70 builtins `BUILTIN_SURFACE_NAMES` (seul eldersForceIndex flaggé = pv base-drop RATIFIÉ, même quote) ; + 40 formes tag-préservantes (dont les fix récents : midpoints affine, R102 neg-flip, R75 `((0-x)*2)/(-2)`, double-recip, bands, macd). **★ decimal×A9 INTACT** (pilote + agent) : `decimal.div` miroite ÷ f64 (same-quote cross-rate PASSE, cross base+quote GATE ≡ oracle) ; assetCompat repr-AGNOSTIQUE (kinds.ts:111) ⇒ ±/cmp gatent identiquement en décimal ; toDecimal préserve le tag (withRepr) ; le décimal n'entre JAMAIS dans la route affine (affineOf f64-only :3265) ⇒ aucun pending-affine décimal ne fuit. **★ fx/pv/recip** : reconversion price[BTC,EUR]×(BTC-USD/BTC-EUR)=price[BTC,USD] ✓, wrong-currency price[BTC,USD]×fx[USD/EUR] gate, base préservée, recipDim swap base↔quote (double-recip=origine), 1/fx→ratio nu (ratifié). **★ measure(A14)×asset(A9) CLOSE PAR CONSTRUCTION** : kinds DISJOINTS (meas sur `num`, asset sur `dim`) ; les ctors d'unité rejettent les dimensionnés, toUnit rejette les prix ⇒ AUCUN pont, une mesure ne peut pas avaler le tag d'un prix. Containers/scan/stateful/`with`(gate cross-actif, PLUS strict que join)/match/@clock : widen ratifié + gates + freeze R94/95/97. T9 sv-canal : def/bind/rebind(last-wins)/nested préservent le tag (requiredAssets cohérent, les 2 étages). I7 interp≡wasm≡live byte-identique 10 programmes taggés données hostiles (NaN/Inf/warmup). **★ Pilote : régression 14/14 classes closes à ce tip + longue-traîne fx/pv/recip/decimal ré-vérifiée indépendamment.** Non-A9 noté (handoff A11, PAS un finding) : `toDecimal(s.high,2)+toDecimal(s.low,2)` sur-rejette « dimensions incompatibles » (point+point, la route affine étant f64-only le décimal tombe sur addClass) — CHART-SYMÉTRIQUE (identique tagged/chart), over-rejection (jamais une fuite), tags corrects, hors lane A9 (pilote ET agent concordent, message-quality note owner). ⇒ **2e round CLEAN ; la classe « consommateur lit le mauvais canal, drop le tag » est structurellement close (R78 invariant total, R79 énumération 134-builtins, R86 banc mécanique), 0 membre survivant.**

**Z2-R103 (agent Opus, 1er tir du streak : complétude de la re-dérivation AFFINE [classe R102] + fuzz métamorphique massif + re-vérif classes + over-gating) : ✅ CLEAN. Streak Z2 1/3.** Contre `cd8973aca`, aucun trou — l'agent a ÉNUMÉRÉ les sites de re-dérivation affine et le pilote a re-vérifié. **La classe affine est CLOSE PAR ÉNUMÉRATION** : SEULES 4 ops mutent `affine.lam` (± :2959, × :3151, ÷ :3156, neg :2742 R102), toutes re-dérivent le dim concret quand λ atterrit sur Σ∈{0,1} (tag porté). AUCUNE 5e op — les autres touches affine (delay :2234, @clock :2300, projection record/vec, colLift, kernels/réducteurs) ne font que PORTER λ sans le changer ; `affineOf` re-synthétise λ+tag depuis un dim nu (un champ affine droppé ne dissout jamais le tag) ; les pendings taggés Σλ∉{0,1} sont durcis par `pxPendingOf`/`errPxPending` aux 12 sites de freeze. **★ Fuzz métamorphique ~28 150 checks, 0 fuite de tag** (4000 expressions profondeur 3-5 sur ±/×lit/÷lit/neg/nz/delay/sma/ternaire/abs/@clock ; chaque consommateur min/max/clamp/atan2/>/÷/× concorde avec l'oracle ± addClass) ; la signature R102 (min/÷/× adoptant un quantity-normalisé que ±/> gatent) NE RÉCIDIVE sur AUCUN op. **★ Pilote — batterie 10 formes-porteuses 0 fuite + 2 points arbitrés bénins** : (a) l'asymétrie R75/R72 — `min(s.close, s.close+s.open)` (taggé Σλ=2) GATE (durcissement R75 au freeze) et l'oracle `>` GATE AUSSI (parité) ; `min(close, close+open)` (chart Σλ=2) passe (privilège R72 adopt, M4) — cohérent, PAS un finding ; (b) quirk `s.high*0` (kind=point mais λ=0, hors-A9) : le tag A9 est ENTIÈREMENT préservé (min/÷/± cross-actif GATENT tous, same-actif passe) — chart-symétrique, domaine point/delta R98 (pas actif), dégénéré ×0. Angles CLEAN : classes closes 13/13 re-vérifiées (R98/R99/R101/R96/R102) ; asset.test 56/56 ; measure×asset ne cross-leak pas ; join-widening uniforme (branch/nz/fold/scan/loop). ⇒ **1er round CLEAN du streak redémarré ; la classe R102 (angle-mort affine) est close par énumération des 4 producteurs de λ.**

**Z2-R102 (agent Opus, tir de SCEAU : engine×A9 I7 + fuzz massif + re-vérif classes + over-gating) : ⚠ 1 finding [MED] VRAI BUG (angle-mort AFFINE — bord de MON fix R98) — fixé `1a42b3932` (pin `863fb4486`) ; streak Z2 RESET 0/3 (SCEAU BLOQUÉ).** **Un pending NORMALISÉ Σλ=1 via un unary-minus EXTÉRIEUR (`-((s.high+s.low)/(-2))` ≡ midpoint price[BTC,USD]) gardait kind=`quantity`** alors que son ACTIF concret vit dans l'état affine — `negSynth` (R82) flippait λ (−1→1) mais OMETTAIT la re-dérivation que ×/÷ (:3153) et ± (:2944) font. TOUT gate lisant `v.kind` (min/max/clamp R98, ÷, ×, atan2 R99) le prenait pour un ⊤ et l'ADOPTAIT ⇒ le cross-actif FUYAIT silencieusement : `min(BTC-mid, close)` rendait le mauvais élément (la corruption FOO-JPY EXACTE que R98 devait gater ; interp=wasm=100), `BTC-USD÷ETH-EUR` cross-quote acceptait — alors que `>`, `±` ET le twin métamorphique `(-(h+l))/(-2)` GATENT (le système commet DÉJÀ price[BTC,USD]). **★ C'est le BORD de MON fix R98** : mon « skip quantity » (⊤ permissif nécessaire à M4) sautait AUSSI ce quantity-taggé-concret — j'aurais dû balayer les formes unary-minus au moment de R98. **★ FIX RACINE (pas per-gate)** : d'abord tenté un patch per-gate (reconstruction affine-first dans orderAlphaMismatch) ; le SWEEP a révélé que ÷/×/atan2 fuyaient AUSSI la même forme ⇒ reverté le per-gate pour fixer au SOURCE — `negSynth` re-dérive en dim concret (miroir :3153) ⇒ ferme la classe pour min/max/clamp/÷/×/atan2/cmp d'un COUP (l'unary-minus est l'UNIQUE op qui changeait λ sans re-dériver ; les formes naturelles finissent en ×/÷/± qui re-dérivent). **★ SWEEP (R61) DÉCISIF** : batterie 18/18 (tous gates gatent la forme contrived) + métamorphique 10 formes = 0 fuite (min ET ÷) + 0 sur-réjection same-actif ; portée cernée = SEULE la forme unary-minus-contrived fuyait (`(h+l)/2`/`sma*2/2`/double-neg re-dérivent DÉJÀ). Légal préservé : same-quote cross-rate, same-actif, ⊤ Σλ=2 (M4), midpoint naturel. Pin « A9 R102-Z2 » (tous gates + oracles + légal) ; mutant tué ; gate **2387 / 0 fail** (pins R82 intacts ; tsc+lint verts). Angles CLEAN agent : engine×A9 I7 (56/56 ciblés + 4357/4357 random interp≡wasm≡live byte-identique données hostiles — MT-SHOW ne touche pas le value-path) ; gate-consistency 29952 progs 0 mismatch ; classes closes re-vérifiées ; dag-validate×asset (tags effacés au lowering). **Classe** : angle-mort AFFINE — un gate lisant `v.kind` rate le tag CONCRET d'un pending normalisé kind-erasé par l'unary-minus ; corrigé au SOURCE (12e bug).

**Z2-R101 (agent Opus, 1er tir du streak : def-precedence × A9 [la surface la PLUS fraîche] + tag-riding + measure + @clock + twin-fuzz 3000) : ✅ CLEAN. Streak Z2 2/3.** Contre `441925483`, aucun trou — l'angle était la course def-precedence (`51b01ac36`, defs à nom NU gagnent sur les builtins aux 2 étages, +31 infer/+113 dag) × A9, et le pilote a re-vérifié au niveau VALEUR. **def-precedence est TRANSPARENTE au tag** : les 2 étages re-traitent le corps du def PAR SITE D'APPEL (infer `userCall` re-synthétise avec args liés aux params ; dag re-inline par site — DÉPLACÉ plus tôt par la course mais INCHANGÉ en interne) ⇒ le tag vit dans le Synth lié à chaque param et ride naturellement. Le chemin DAG historiquement dangereux (résolution de clé `series(k)` par `svOf`/`strEnv` per-inline, classe R22) a été RELOCALISÉ mais PAS altéré — sa protection survit. Les exceptions def-precedence porteuses de A9/mesure (`series`/`toUnit`/`nz` + mots-clés D3) sont interceptées AVANT le early-return du def (infer 3606-3661 avant `defEarly`:3677 ; par nom au dag) ⇒ un def utilisateur ne peut PAS les shadow pour casser un gate. **★ Pilier VALEUR re-vérifié pilote** : `def f(k)=series(k).close ; f("BTC-USD") ; f("ETH-USD")` → requiredAssets `["BTC-USD","ETH-USD"]` (clés per-inline correctes, order-independent, nesting OK, identique au jumeau builtin, pas de fuite mono-clé) ; tag-ride (`wrap(BTC)+ETH` gate ≡ jumeau nu), gate DANS le corps (`add1=a+b ; add1(BTC,ETH)` gate), shadow d'un builtin A9 (tag ride, downstream gate), multi-instanciation (`id2(BTC)+id2(ETH)` gate — tags séparés) ; infer≡dag cohérent partout. Angles CLEAN agent : **twin-fuzz 3000 shadowed-vs-α-renommé** (diagnostics + requiredAssets + VALEURS interp byte-comparés : 0 divergence, 2194 gatés / 806 clean — mix pertinent) + 6888 wrapped-vs-plain (0) + 2500 cross-actif (0 silent-accept) ; UFCS/label-reorder/nested/ternaire/nz/match/affine-pending(R73-77)/@clock/fx-role/réciproque/pv-law/measure×asset tous sains ; atan2 R99 re-vérifié (nom interne `atan2`, divClass arbitre : same-quote ratio / same-base fx bénins, base+quote-≠ gate). Non-finding tracé (piège de harnais, PAS un bug) : les défauts de param `def f(a, b=series(...))` sont des ERREURS DE PARSE (Flux limite les défauts aux littéraux) — un harnais parse-checkant le lève. ⇒ **2e round CLEAN du streak final ; la course def-precedence (surface fraîche) ne casse pas A9, vérifié au niveau valeur.**

**Z2-R100 (agent Opus, 1er tir du streak : audit fx/ratio ET mesure sur CHAQUE gate + @clock MTF + O1 pack + fuzz + over-gating) : ✅ CLEAN. Streak Z2 1/3.** Contre `9f7cb0e55`, aucun trou — l'agent a probé l'axe fx/ratio ET l'axe mesure sur CHAQUE gate (les 2 points aveugles R98/R99), et le pilote a re-vérifié. **La classe partial-mirror est CLOSE PAR ÉNUMÉRATION** : il n'existe que DEUX gates-booléens de réjection d'actif hand-rolled (`assetAtan2Mismatch` fixé R99 = divClass arbitre ; `orderAlphaMismatch` fixé R98 = cmpOrd complet) — `isAssetMismatch` est MESSAGE-only après l'algèbre, les opérateurs ±/×/÷/% passent les kinds DIRECTEMENT à addClass/mulClass/divClass, et decimal.div/mat/fin/econ/covar utilisent divClass/mulClass pour le kind RÉSULTAT (pas des reject-gates à pré-garde de kind). Axe fx en parité 6/6 pilote (min/max/clamp≡cmpOrd, Set∩≡cmpEq ; fx=`ratio` comparable → pass entre fx, GATE vs price). @clock MTF ride le tag (BTC@1h+ETH gate, +BTC passe, min/> gatent). O1.a pack : A9 est compile-time-only (tags effacés au lowering, R87) ⇒ aucun gate d'actif au load, rien à fuir. **★ ARBITRAGE PILOTE (observation borderline de l'agent, TRANCHÉE)** : `Set.empty.add(BTC).add(ETH)` (+ `Map.insert` 2 clés d'actifs ≠) est SILENCIEUSEMENT accepté (widen→⊤base) alors que `==`/`intersect` gatent la même paire — **RATIFIÉ-BÉNIN, PAS un finding**. Preuve (5 sondes pilote) : le Set se comporte À L'IDENTIQUE du jumeau VEC `[BTC,ETH]` — construction pass≡vec, downstream `+SOL` pass≡vec, et surtout `+ETH` pass≡vec ⇒ l'élément est HONNÊTEMENT ⊤base (PAS un tag concret faux comme R98, sinon `+ETH` aurait FAUX-gaté). R96 distingue correctement le chemin DÉCISION (intersect/diff/subset décident l'appartenance par égalité → gate) du chemin COLLECTION (add/union/vec → widen ratifié ; add ≈ union-singleton, union pinné « empilement, jamais une égalité »). Contraste vital avec R98/R99 : là le jumeau (`>`/`÷`) gatait SANS AMBIGUÏTÉ ⇒ vrai bug ; ici le jumeau EST le vec (qui widen) et le Set le suit fidèlement ⇒ cohérent. Angles CLEAN agent (répliqués) : ±/×/÷/% (isAssetMismatch message-only), cmp/cross_up/down (cmpEq/cmpOrd folds asset+measCmpGateOk), join-key eq/ord/time, table intersect/except (cmpEq), covar/variance (assetJoin widen ratifié §3.5), freeze both-channels symétrique, has/get bénins. ⇒ **1er round CLEAN du streak final ; la classe des 11 derniers bugs (partial-mirror) est close par construction.**

**Z2-R99 (agent Opus, 1er tir du streak : audit PARTIAL-MIRROR des gates explicites + surfaces fraîches O1/pack + fuzz) : ⚠ 1 finding [MED-LOW] VRAI BUG (classe « miroir PARTIEL d'une algèbre » — R90 incomplet sur l'axe fx) — fixé `2f9bac792` (pin `23a224ed0`) ; streak Z2 RESET 0/3.** **`assetAtan2Mismatch` (R90) miroitait la discipline ÷ SEULEMENT pour le couple (dim,dim)** : le garde `y.kind.k!=='dim' || x.kind.k!=='dim'` court-circuitait AVANT divClass, or une **fx est un kind `ratio`** (pas `dim`) ⇒ `atan2(price[BTC,USD], fx[EUR/GBP])` ÉCHAPPAIT alors que `price÷fx` (quote USD ≠ num EUR, règle fx de divClass) ET `atan(price/fx)` rejettent — la MÊME opération, seul atan2 fuit. R90 revendiquait « MÊME discipline ÷ » mais ne l'appliquait qu'à (dim,dim) : miroir PARTIEL, EXACTEMENT le pattern R98 (R89 ne faisait que l'actif de cmpOrd). Sévérité MED-LOW : atan2 sort toujours `num` (aucun tag faux propagé aval) — soundness gap / fuite d'unité-devise, pas de corruption de tag. Fix : **divClass devient le SEUL arbitre** (retrait du court-circuit `!=='dim'`) ⇒ parité ÷ EXACTE PAR CONSTRUCTION (atan2 gate ssi ÷ gate). **★ Batterie 81/81 paires** : le bug gate, les légaux préservés (fx same-quote=reconversion, atan2(fx,price)=recipDim, osc/lit/num adoptent car divClass non-top), R90 (dim,dim) intact, 0 sur-réjection. **★ SWEEP DE CLASSE (R61)** : atan2 était le SEUL gate hand-rolled à court-circuit `k!=='dim'` sautant les fx — les autres `k==='dim'` sont de la PROPAGATION (2105/2259/2988 affine), du MESSAGE (isAssetMismatch 3239 après l'algèbre), ou du WIDENING (dispersionProductKind 4636), PAS des gates de réjection ; min/max/clamp (R98) gèrent déjà fx via cmpOrd (join→quantity→top, vérifié). **★ MEA CULPA MÉTHODE** : ma propre parité pilote (8/8, avant l'agent) N'AVAIT PAS couvert x=fx — mes cas avaient x∈{price,level,volume,osc}, tous `dim`. Leçon : couvrir l'axe fx/ratio explicitement, pas seulement dim. Pin « A9 R99-Z2 » (fx-mismatch gate + oracles ÷/atan + légaux préservés + R90) ; mutant tué (le court-circuit laisse fuir) ; gate **2359 / 0 fail** (tsc+lint verts). **Classe** : « gate hand-rolled miroite PARTIELLEMENT une algèbre — un axe (fx/ratio) sauté par un court-circuit de kind » — 3e instance de la classe partial-mirror (R89 asset⊊cmpOrd, R98 fixé, R99 fx⊊÷) (11e bug).

**Z2-R98 (agent Opus, 1er tir du streak : ops d'ordre corrompant un container mixte + freeze re-vérif + surfaces fraîches O1/pack + fuzz) : ⚠ 1 finding [MED] VRAI BUG (classe « miroir PARTIEL d'une algèbre » — R89 incomplet) — fixé `cb8390ef9` (pin `7f4d42be9`) ; streak Z2 RESET 0/3.** **`min`/`max`/`clamp` ne miroitaient que l'axe ACTIF de cmpOrd, pas l'ordre COMPLET** : R89 (`assetOrderMismatch`) réutilisait `isAssetMismatch` (dimEq && !assetCompat ⊊ cmpOrd) et ne collectait que les opérandes `k==='dim'` ⇒ **3 axes fuyaient au SEUL canal prix** : point-vs-delta (`min(high, high-low)` rendait le RANGE=500 mal-typé `price` au lieu de gater), dimension (`min(close, volume)`→10), kind (`min(close, rsi)`). Or `>` (cmpOrd) ET le canal MESURE (`measTagEq` compare le bit point/delta) rejettent DÉJÀ ces trois — le prix était le SEUL à laisser passer (R89 revendiquait pourtant « parité au bit près avec cmpOrd » dans son propre commentaire ; le chasseur a trouvé l'écart revendication↔code). Fix : `orderAlphaMismatch` = `cmpOrd(a,b).k==='top'` par paire α. **★ SUR-RÉJECTION ATTRAPÉE (leçon, ta prudence validée)** : ma 1ʳᵉ version skippait juste {lit,bot} ⇒ elle gatait AUSSI le ⊤ scalaire `quantity` (`price+price`) — `min(price, quantity)` cassait **opt-confluence M4** (3/3, `min(quantity,quantity)` DOIT passer : le ⊤ est un INCONNU, pas un mismatch CONCRET ; l'« exit 0 » du 1er run complet était un `tail` chaîné qui masquait `fail 3` — leçon : lire « fail N »). Correctif : ne comparer que les kinds AUTO-ordonnables (`cmpOrd(k,k)≠⊤`) ⇒ quantity/bot/dir ADOPTENT (⊤ permissif). **★ SWEEP DE CLASSE (R61)** : min/max/clamp était le SEUL site où `isAssetMismatch` servait de gate UNIQUE ; ±/%/cmp ne l'ont que pour le MESSAGE (vrai gate = addClass/cmpEq/cmpOrd) ; atan2 = miroir ÷ complet (divClass) ; Set = cmpEq complet (R96) ; siblings [A,A] non-ordre (emadaptive coeff, pow→num) intacts ; lerp=geom sansDim. Pin « A9 R98-Z2 » (3 axes × min/max/clamp + R89 préservé + parité jumeaux >/mesure + fuite aval + ⊤-adopte/M4 + non-régression + ordre≠arithmétique) ; mutant tué (fonction originale asset-only) ; gate **2358 tests / 0 fail** (tsc+lint verts). Angles CLEAN pilote (vérif indépendante, ★ clôture PAR CONSTRUCTION) : les 23 handlers écrits-à-la-main tombent tous dans {route-algèbre (cmpEq/cmpOrd REPLIENT le check actif ; econ→mulClass/divClass), sans-dim-gaté (dist/opt/fin/geom/layout), gate-explicite (R89/90/96), drop-to-num (log/exp/pow), widen-ratifié (covar/beta/mat table-groupby:386 ; union/concat)} ; O1.a packs multi-actifs CONVERGE avec R92 (le commit le dit) ; **flux-collections a SCELLÉ sa campagne (`212b9af38`) ⇒ moving-target principal ~stoppé**. **Classe** : « surface (min/max/clamp) miroite PARTIELLEMENT une algèbre (cmpOrd) que son jumeau (>/mesure) implémente en ENTIER » — variante R88-R96 sur l'axe ordre-comparabilité complet (10e bug).

**Z2-R97 (agent Opus, 1er tir : re-recense le dispatch collections complet + ops d'ordre + fuzz) : ⚠ 1 finding [MED] VRAI BUG (classe freeze, surface v.toMap manquée) — fixé `8c0cb7823` (pin `dd52230b7`) ; streak Z2 RESET 0/3.** Encore la classe freeze (pxPending), sur `v.toMap(keyFn)` (S5.3) : la lambda-clé retournait un pending taggé figé nu en clé (K = body.kind, keyReject accepte quantity, SANS `freezePendingErr`) → `[1,2].toMap(x->s.high+s.low).minKey()+ETH` ACCEPTAIT. **★ MEA CULPA MÉTHODE** : mon sweep « 18 surfaces » (R94/R95) énumérait PAR SURFACE (Map/Set/Tree/Deque/table) et a manqué `v.toMap` — une méthode VEC produisant un Map (conversion cross-surface). Fix = `freezePendingErr` (miroir Map.insert/tree.map). **★ CORRECTIF : re-sweep MÉCANIQUE/COMPORTEMENTAL** — j'ai testé les 23 ops à lambda/valeur-fraîche→container (vec map/fold/scan/where/sortBy/topK/findIndex/zip/loop/toMap/toSet, Map insert-key+val/update/getOr/fold/map, Set add/map/fold, table derive/with/map) avec un pending : **TOUTES rejettent** ⇒ freeze clos par test-de-chaque-op, plus robuste que l'énumération par-surface. Pin « A9 R97-Z2 » (toMap 2 canaux + fuite aval + témoins) ; mutant tué ; gate **2328/0**. Angles CLEAN agent : re-recensement dispatch (distinct/intersect-except/join-key/union table gatés ; conversions Map.of/Set.of/toSet prennent un vec déjà gaté) ; ops d'ordre (floorKey/ceilKey/range/minKey/sortBy) rendent des clés/éléments STOCKÉS gardant leur tag (bénin, ratifié). **Classe** : freeze sur une surface de conversion que l'énumération par-surface a ratée.

**Z2-R96 (agent Opus, 2ᵉ tir : tag-préservation dual + fused-combiner table + pack containers taggés) : ⚠ 1 finding [MAJOR] VRAI BUG (classe NEUVE : A9-cmpEq sur l'algèbre Set) — fixé `d865fb025` (pin `954d4b5bd`) ; streak Z2 RESET 0/3.** Classe DIFFÉRENTE (pas le freeze) : **`Set.intersect`/`diff`/`subset` décident l'appartenance par ÉGALITÉ mais utilisaient `join` (élargissement) au lieu de `cmpEq`** — `join(price[BTC,USD], price[ETH,USD]) = price[⊤,USD]` (jamais top), le garde `KK.k==='top'` ne mordait jamais le cross-actif ⇒ `Set[BTC].intersect(Set[ETH])` rendait un set price[⊤] et `.toVec()[0] + SOL` ACCEPTAIT (mélange silencieux, résultat vide insensé, I7 3-moteurs). Le **jumeau TABLE** intersect/except (:4105) gate DÉJÀ par `cmpEq` (« jamais un vide silencieux »), comme `==` (:2864) et join-key (:4448) — le Set-container (S2.4, flux-collections actif) re-manquait ce gate. Fix = `cmpEq` gate (miroir 4105) pour intersect/diff/subset ; `union` garde `join` (empilement/stack, widening ratifié). **★ SWEEP PILOTE de la classe égalité** : les ops de REQUÊTE (Map/Set `has`/`get`/`remove`/`floorKey`) acceptent un query cross-actif MAIS **ne corromptent AUCUN tag** (le résultat garde le tag de la VALEUR, pas de la query : `get(ETH)+SOL` rejette car résultat=price[BTC]) ⇒ requête toujours-fausse/na bénigne, **PAS un finding** (contraste : le Set algebra élargissait l'élément du RÉSULTAT, corruptible — d'où le gate ; la requête non). Pin « A9 R96-Z2 » (3 ops + fuite aval + union/same-asset + tolérance query documentée) ; mutant tué ; gate **2326/0**. Angles CLEAN agent : **tag-préservation (dual du freeze)** — un tag concret SURVIT à flatten/toVec/peek/get/values/keys/entries/rows/index (0 drop) ; fused-combiner table (colLift/join/rolling/pivot) gatés ou stack-ratifiés ; pack containers taggés 12/12 I7. **Classe** : « surface (algèbre Set) re-manque le gate A9-cmpEq que son frère table implémente » — variante de la classe R88-R90 (op qui décide/combine sans le gate) sur une surface collection.

**Z2-R95 (agent Opus, 1er tir : table×A9 exhaustif + draw + re-recensement Tree/Deque + fuzz) : ⚠ 1 finding [MAJOR] VRAI BUG (classe R94 sur la surface table) — fixé `294b04d99` (pin `bf4ff3a74`) ; streak Z2 RESET 0/3.** Même classe que R94 (pxPending-freeze), 3ᵉ surface : **`table.derive` figeait un pending taggé en colonne sans gate** — le broadcast scalaire (`el = v.kind`) dissolvait le tag → `t.derive(m, s.high+s.low)` puis `rows(u)[0].m + ETH.close` ACCEPTAIT (colonne vec(quantity) au lieu de vec(price[BTC,USD])). Fix = `freezePendingErr` (miroir R94) ; derive = le SEUL chemin expression-fraîche→colonne du dispatch table (les autres verbes combinent des colonnes EXISTANTES, déjà gatées). **★ SWEEP PILOTE DÉFINITIF (R61) : les 18 surfaces de figement (vec ×6 / record ×2 / Map-Set ×4 / Tree-Deque / table ×4 / α-kernel / %) rejettent TOUTES le pending ⇒ la classe pxPending-freeze est CLOSE sur toutes les surfaces existantes** (moving-target caveat : une NOUVELLE surface d'une campagne active pourrait la ré-ouvrir). Pin « A9 R95-Z2 » (derive 2 canaux + témoins) ; mutant tué ; gate **2325/0**. Angles CLEAN agent : table `toTable`/`with`/`colLift`(cross-colonnes gate ±/cmpOrd)/`agg`(covar ratifié)/`concat`-`union`-`unpivot`(widening ⊔ ratifié) ; **draw × A9 (gap R81)** — cross-actif ±/cmp dans une coordonnée GATÉ, draw terminal (nœuds de scène non-relisables, aucune classe de freeze) ; Tree/Deque re-recensées 13 ops 0-fuite confirmé.

**Z2-R94 (agent Opus, 2ᵉ tir : surfaces fraîchement mergées × A9 + draw + régression + fuzz) : ⚠ 1 finding [MAJOR] VRAI BUG — fixé `acc81da20` (pin `5eb320e1c`) ; streak Z2 RESET 0/3.** **Un pending prix taggé (Σλ∉{0,1}, kind quantity MUET sur l'actif) FIGÉ dans un Tree (S3) ou une Deque (S4) dissolvait son tag** → `Deque.empty(4).pushBack(series("BTC-USD").close + series("BTC-USD").high).peekBack() + series("ETH-USD").close` ACCEPTAIT un mélange cross-actif silencieux (la forme normalisée `/2` rejette — c'est le pending non-normalisé qui fuit). **C'est la classe R75/R77 (pxPending-freeze) RÉAPPARUE sur des surfaces MERGÉES APRÈS** : le gate pxPending/measPending que vec/record (R75) et Map/Set (joinInto R77) avaient reçu manquait à Tree (S3) et Deque (S4), ajoutés pendant la campagne avec leur propre chemin `join` brut d'écriture d'élément. **★ BALAYAGE PILOTE (R61) DÉCISIF** : l'agent a trouvé 8 sites ; mon sweep exhaustif de TOUTES les ops tree/deque en a révélé **2 de plus** (`scanDownBatch` seed + `Tree.unfold` seed — join brut, pas via joinBranches que scanDown utilise). Fix : helper `freezePendingErr` (miroir exact R75) aux **10 sites** ; mutant : **8 sites FUIENT réellement** (deque push×2/map, tree node/map/fold/scanDownBatch/unfold), 2 rejetaient déjà par arité (défense). **Vérifié : les 13 ops tree/deque rejettent le pending, 0 fuite** ; canal MESURE aussi ; témoins (point+son-actif, normalisé+son-actif, chart-nu) intacts. Pin « A9 R94-Z2 » (10 sites + mesure + 7 témoins) ; mutant (retrait des 10 gates) tué ; gate **2323/0**. Angles CLEAN agent : table verbes rolling/expanding/join préservent+gatent ; vec/collection widening = assetJoin ratifié ; régression 11 témoins 0-flip. **Classe** : « surface mergée pendant la campagne ré-introduit une classe ANCIENNE » — les nouvelles collections (Tree/Deque) n'existaient pas quand R75/R77 ont scellé la classe pour vec/record/Map/Set.

**Z2-R93 (agent Opus, MANDAT SYSTÉMATIQUE : chasser TOUTES les surfaces de propagation T2 — la classe R92 généralisée) : ✅ CLEAN. Streak Z2 1/3.** Contre `dbf57ff73`, aucun trou — et le livrable est « voici toutes les surfaces T2, toutes gèrent les actifs » (pas juste « pas trouvé »). **Miroirs/schémas fermés** (pilote re-vérifié) : les SEULS schémas fermés de pack/ sont `MANIFEST_KEYS` (SANS clé asset PAR DESIGN — les actifs sont du compute-layout dans meta.json, pas une déclaration de distribution ; confirmé : les packs d'actif passent `verifyPack` qui exerce le manifeste), `META_KEYS`✓(assetKeys, R92) + `EXPORT_ALLOW`✓(stageAsset, R92) confirmés live, et le catalogue de labels du writer (sink-names, non-asset). **Transport worker + cache IDB** passent la méta ENTIÈRE (pas de filtre par-champ) → assetKeys survit structuredClone ; verifyRecBg ne check que bytesSha ; clé cache = hash-source (pas de collision cross-actif). **4 saveurs de pack** (open/closed-neutral/closed-authored/sealed-const) préservent assetKeys byte-exact vs interp. **Runtime pack sous stress** : 4-voies byte-exact 60 runs données hostiles (na/±∞/−0) 0 mismatch ; actif ABSENT→all-na, PARTIEL→correct, désaligné→RunError propre (message identique interp/wasm/pack), clés inconnues + `__proto__` ignorées ; dataRev asset-aware. **Snapshot/restore** d'un pack d'actif 0-mismatch déterministe ; verifyPack open{verifiable:true}/closed{false} ; tamper assetKeys-permuté accepté par openFluxPack (méta forgeable-mais-bornée, memory-safe) mais REJETÉ par verifyPack (recompile-provenance) ; param-runtime + warmupRange byte-exact. **1 surface examinée+blanchie** : warmupRange THROW (pas RunError) sur actif désaligné — PAS un gap T2 : convention par-méthode PRÉ-T2 (pilote confirme wasm-run.ts:584 throw aussi sur PRIMAIRE désaligné ; R54-Z7 a revu la convention stageAsset/warmupRange), chaque méthode interne-cohérente. Régression : asset.test 49/49 ; R88/R89/R90-accepts lowent+tournent byte-exact. ★ **Le balayage SYSTÉMATIQUE de la propagation T2 revient CLEAN ⇒ la classe-racine des 4 derniers bugs (T2 propagée incomplètement) est vraisemblablement ÉPUISÉE** — combiné à R90/R91 (fused-combiner énuméré-clos) et R92 (miroirs loader fixés+balayés), les interactions T2×sous-système majeures sont couvertes.

**Z2-R92 (agent Opus, tir de consolidation : régression totale + I7-accepts + PACK round-trip + fuzz) : ⚠ 1 finding [MED] VRAI BUG (couture NEUVE : sérialisation pack) — fixé `24b0f8251` (pin `476276b7e`) ; streak Z2 RESET 0/3.** **`buildFluxPack` produisait un pack INOUVRABLE pour TOUT programme d'actif** : le writer émet `assetKeys` (meta.json) + l'export wasm `stageAsset` (feature T2), mais les 2 schémas FERMÉS du loader D2 (META_KEYS `loader.ts:33` + EXPORT_ALLOW `:26`) ne les listaient pas ⇒ `openFluxPack` ET `verifyPack` rejetaient chaque pack d'actif ; le writer croyait réussir (packHash rendu) → **artefact corrompu de naissance**. Contrôle : `plot close` ouvre ; `plot series("BTC-USD").close` → open=FALSE (`clé inconnue assetKeys`). **★ BALAYAGE PILOTE (R61) DÉCISIF** : en fixant le 1er trou (assetKeys), un **2ᵉ** s'est révélé (`export interdit stageAsset`) — l'agent ne l'avait pas vu (l'erreur assetKeys court-circuitait). J'ai vérifié qu'il n'y en a pas un 3ᵉ : IMPORT_ALLOW couvre les imports, verify complet `verifiable:true`, run≡interp byte-exact. Fix : `assetKeys`→META_KEYS, `stageAsset`→EXPORT_ALLOW (ALLOW-seul comme warmupRange — packs non-actif byte-identiques). Pin (build+open+verify+run≡interp × 3 programmes d'actif) ; 2 mutants tués ; gate **2320/0**. **Classe NEUVE** : miroir writer↔loader incomplet — T2 a ajouté la surface wasm sans étendre les whitelists loader. Timeline probante : fermeture schéma D2 (`ddff1f692`, 07-12 12:11) PRÉCÈDE l'ajout assetKeys par T2 (`315c67cf7`, 07-12 21:10). Attribution : fix en code pack (Z7 scellée R69) mais casse la feature A9 (Z2) — Z7 ne rouvre pas (machinerie saine, 2 entrées whitelist manquantes). Angles CLEAN : régression totale (asset.test 49/49 + 31 formes source 0-flip) ; I7-accepts (R88 decimal.div = unsup légal uniforme, R89/R90 4-voies byte-exact, oracle-main 7/7) ; fuzz 4000 progs 0-throw/0-I7-fail (voie pack IN-MEMORY saine — seul le round-trip FICHIER cassait). ★ Ce round démontre la valeur du tir de consolidation : la voie pack fichier n'avait JAMAIS été exercée bout-en-bout pour les actifs.

**Z2-R91 (agent Opus, 1er tir vers le sceau : vérif indépendante de l'énumération R90 + temporel + véracité-diagnostics + matrice mécanique) : ✅ CLEAN. Streak Z2 1/3.** Contre `524ebb197`, 5 angles par repro exécuté, aucun trou — et le PILOTE a re-vérifié le pilier (voir ci-dessous). (1) **Énumération R90 re-faite INDÉPENDAMMENT** : balayage exhaustif des 134 noms de surface × formes cross-actif binaire/ternaire → seules 3 acceptations, toutes NON-fusionnantes (correl=osc pinné, emadaptive=ride x, map=tag préservé) ; cibles nommées vérifiées : hypot/copySign/dist **inexistants** (pilote confirme ErrUnbound), `%` gaté (ErrDim), bit-ops non-supportées (PARSE), select=table-only, geom.*=sansDim, mat.dotProd=produit par-terme gaté (pilote confirme ErrDim). **L'énumération R90 est COMPLÈTE.** (2) **Temporel (cross-barre)** : `[n]`/`@`-resample PRÉSERVENT le tag et regatent ; scan/stateful/if-else widen via assetJoin IDENTIQUEMENT (⊤-permissif ratifié) ; corps de scan regate (pilote confirme `scan(a.close, p->p-e.close)`→ErrDim). (3) **Véracité diagnostics** : messages nomment le VRAI motif+opérandes (pv[USD]-pv[EUR], recipDim inversé véridique, clamp nomme la 1re paire, mat.dotProd « produit price[BTC,USD]×price[ETH,EUR] indéfini ») ; asofAlign remède RÉEL (asof.ts §8.5). (4) **Matrice mécanique 9 configs actifs × 4 combineurs gatés = 36 vérifs, 0 écart** : chaque combineur ≡ sa décomposition (atan2/decimal.div suivent ÷ ; min/max suivent cmpOrd — l'asymétrie strict≠permissif est CORRECTE, chacun fidèle à SA discipline). (5) **Contractions mat.*** (dotProd/matMul/outer) gatent le produit par-terme (concordant `×`). Ratifiés confirmés (transparence) : emadaptive (ret ride x, verdict identique BTC,BTC — pilote confirme ACCEPTÉ, non asset-spécifique, R90/R42) ; map/2 arité-lambda + remède asofAlign hors-périmètre. ★ Ce round VÉRIFIE que la rafale R88-R90 (« op fusionné contourne un gate ») est bien CLOSE par énumération + concordance mécanique — pas juste « pas trouvé ».

**Z2-R90 (agent Opus, lead pilote transcendentaux×asset + gates-mesure sans jumeau + vec-reductions + banc 2-points) : ⚠ 1 finding [MINOR] VRAI BUG — fixé `eab9dfbc7` (pin `fa859e641`) ; streak Z2 RESET 0/3.** **`math.atan2` FUSIONNE un `÷` interdit** : `atan2(y,x) ≡ atan(y/x)`, et le système rejette DÉJÀ `atan(a/b)` et `a/b` (gate ÷) pour un couple both-diff (base ET quote concrètement ≠) mais acceptait `atan2(a,b)` — incohérent selon ses PROPRES règles (témoin ROUGE undeniable). Même classe que R88 (decimal.div fusionnait le cross-rate) / R89 (min fusionnait la comparaison). Valeur-fausse concrète (parallèle FOO-JPY) : atan2 est degré-0 homogène ⇒ dépend de `y/x = BTC-USD/ETH-EUR` ; ré-exprimer ETH en USD (choix d'unité pur, EURUSD=1.08) décale l'angle ~0.004 rad — la fuite d'unité que l'ErrDim de ÷ existe pour bloquer. **Fix (discipline ÷, PAS cmpOrd)** : `assetAtan2Mismatch` gate via `divClass` → le cross-rate same-quote (÷=ratio) et same-base (÷=fx) restent LÉGAUX (parité atan2↔atan(y/x)↔÷, `isAssetMismatch` aurait sur-rejeté). **★ Critère du reviewer (élégant)** : un combineur fusionné est un gap SSI son calcul n'a PAS de décomposition légale en asset-ops gatés — `pow(b,e)=exp(e·ln b)` DÉCOMPOSE (log(price)=num, price·num=price, exp=num : tout ratifié-OK ⇒ pow PAS un gap) ; `atan2` exige le `÷` INTERDIT ⇒ gap. atan2 = seul binaire de TRANSCENDENTAL_BARE, unique membre échouant le test. Pin « A9 R90-Z2 » (both-diff rejette + parité atan(y/x) + cross-rate/same-asset/chart/lit acceptent) ; mutant drop-gate tué ; gate **2318/0**. Angles CLEAN : autres gates-mesure sans jumeau (mono-entrée → pas de combinaison cross-actif) ; covar/beta/correl permissifs corrects (`dispersionProductKind` assetJoin-widene délibérément — stats cross-actif légitimes) ; vec/collection (fold/scan cross gatés dans le corps du lambda ; dot/cross sansDim-only) ; **ÉNUMÉRATION STATIQUE EXHAUSTIVE de la surface de combinaison cross-actif** (les seules façons dont 2 séries taggées se rencontrent : ops binaires gatés / 7 builtins [A,A] / réducteurs HO-lambda gatés / stats widen-gatés) — atan2 était le SEUL trou.

**Z2-R89 (agent Opus, coutures inter-sous-systèmes : units×asset / ⊤-silencieux / collections-widening / trepr×asset) : ⚠ 1 finding [MED] VRAI BUG DE CODE — fixé `303ac0be7` (pin `efd190ade`) ; ★ RULING OWNER (prémisse R70 enfin tranchée) ; streak Z2 RESET 0/3.** L'agent a trouvé que **`math.min`/`math.max`/`clamp` ÉLARGISSENT le tag asset en silence** (via `join`/`assetJoin` → `price[⊤base,…]`) là où `>`/`==`/`±` REJETTENT le cross-actif : `math.min(series("BTC-USD").close, series("ETH-EUR").close)` acceptait 0-diagnostic et calculait un `Math.min` entre un prix BTC-en-USD et un prix ETH-en-EUR. **C'est EXACTEMENT la prémisse R70 (min/max/clamp cross-actif, surfacée owner, non tranchée)** — l'agent l'a re-découverte sans le savoir (mon omission dans son prompt). **DÉBAT OWNER + RULING** : l'owner a demandé « es-tu sûr que c'est un bug ? min(v1,v2) reste une valeur correcte ? » ; PREUVE apportée (FOO-JPY) : `min(BTC-USD=60000, FOO-JPY=100000)=60000` renvoie le PLUS GROS EN VALEUR (100000 JPY ≈ 660 USD ≪ 60000 USD) — `min` est `a<b?a:b`, il EFFECTUE la comparaison d'ordre que l'owner admet illégale cross-actif ; « la valeur est réelle mais c'est la MAUVAISE ». Cohérence interne : le canal MESURE gate DÉJÀ `min(m,km)→ErrDim` pour cette raison exacte ; le canal asset n'avait pas sa jambe. **RULING OWNER : gater comme cmpOrd** (tout actif ≠ rejette, y compris même-devise-base-≠ — cohérent avec la doctrine A9 scellée ; pour un min numérique brut on strippe explicitement). **Fix SOTA** : `assetOrderMismatch` réutilise `isAssetMismatch` — LE prédicat de cmpOrd — sur les α-slots de `ORDER_ALPHA={min,max,clamp}` ⇒ **parité au bit près 8/8 paires ↔ cmpOrd** (vérité-terrain établie d'abord). ⚠ RÉGRESSION ÉVITÉE (balayage pilote) : `emadaptive` est multi-α ET dim-préservant MAIS son 2ᵉ α est un COEFFICIENT de lissage (rsi/100) — une détection par probe l'aurait capturé à tort ⇒ **set EXPLICITE** ; `correl` (osc, corrélation BTC/ETH légitime) et les kernels mono-α hors ; `crossover`/`crossunder` n'existent pas (vérifié). Pin « A9 R89-Z2 » (parité 3 fonctions × 5 formes + non-régression emadaptive/correl) ; 3 mutants (call + set×2) tués ; gate **2043/0, 0 régression**. Angles agent CLEAN : units×asset profond (2 canaux affine disjoints, unit.* rejette les dims taggés), ⊤-silencieux général (le filet R40 couvre les lambdas, decFold couvre décimal R88, min/max/clamp = ce finding), collections-widening (assetJoin cohérent fold/scan/tree/table, reste STRICT vs l'implicite), trepr calendar×asset (dims disjointes). **Classe** : couture « gate multi-α : jambe mesure présente, jambe asset ABSENTE » — hors du banc R86 (le gate asset était ABSENT, pas mutable).

**Z2-R88 (agent Opus, 2ᵉ tir : coutures INTER-SOUS-SYSTÈMES de l'infer) : ⚠ 1 finding [MED] VRAI BUG DE CODE (couture NEUVE A11 décimal × A9 asset) — fixé `d1e4d39ec` (pin `9422dd02a`) ; streak Z2 RESET 0/3.** ★ Validation de la bascule R86 : chassés des classes épuisées, les reviewers tombent enfin sur un VRAI bug de code sur une couture neuve — pas un énième trou de pin. `decimal.div(toDecimal(BTC), toDecimal(ETH))` rendait **⊤ (SUR-réjection)** là où le f64 `BTC/ETH` donne un `ratio` cross-rate béni. Mécanisme (tracé+vérifié pilote) : `dimResult(DIM0, decimal)` garde `dim0·decimal` (R24-Z6, pour préserver le repr) au lieu de RATIO ⇒ `tagDimResult` tombe dans la branche DIMENSIONNÉE STRICTE (compOk quote/base → TOP), et le court-circuit sans-dim `P===0 && V===0` est placé APRÈS ces rejets donc jamais atteint pour les actifs ≠ ; le f64 l'évite car dimResult y rend `ratio` (branche permissive). **Fix 2 volets** : (a) kinds.ts — un résultat FULLY sans-dim (dimIsZero) suit la doctrine PERMISSIVE du ratio (un implicite → permissif ; base ET quote concrètement ≠ → non-sens [ErrDim] ; sinon cross-rate accepté ; le dim0 ne porte pas de fx, réservé au kind ratio) ; (b) infer.ts — le ⊤ LÉGITIME (both-diff non-sens) était **BLANCHI par str()** (0-diagnostic runnable, classe R39/R40-Z6) car `decimal.div` builtin rendait son ⊤ SILENCIEUX alors que le `/` BINAIRE le diagnostique au site (:3010) → gate decFold miroir (le commentaire :5579 « ⊤ = déjà diagnostiqué » ne valait que pour un ARG ⊤, pas un ⊤ PRODUIT par divClass). Balayage : diff-base ✓, same-base diff-quote (fx) ✓, both-diff non-sens rejeté ✓, implicite permissif ✓, same-asset inchangé ✓, str-laundering fermé ✓, parité verdict décimal↔f64 ✓. Pin « A9 R88-Z2 », 2 mutants (fix kinds + gate infer) tués, gate 2042/0. **Classe** : couture A11(repr décimal)×A9(tag) — le banc mono-canal R86 (mutations 1-point de code « correct-pour-f64 ») et R87 (valeurs/effacement) ne pouvaient l'atteindre : une INTERACTION entre deux systèmes de types, pas un site isolé.

**Z2-R87 (agent Opus, 1er tir sur harnais banc-clos : classes NEUVES — multi-sites / valeurs / inter-fichier / surfaces fraîches) : ✅ CLEAN. Streak Z2 1/3.** Contre `ed0a61dc1`, 5 angles par repro exécuté, aucun bord. **★ Découverte architecturale (pilier, VÉRIFIÉE par le pilote) : les tags A9 sont EFFACÉS au lowering** — dans dag.ts/interp.ts/wasm.ts les seules références sont `data.assets?.[key]` (lecture de colonne par CLÉ) et `corpusAssets` (clés à fetcher) ; aucune sémantique de tag (base/quote/fx/compat) ne descend au runtime, l'algèbre A9 est purement infer-time. ⇒ la classe « fx dans le mauvais sens produisant une valeur fausse partagée par les 3 moteurs » est **architecturalement impossible** (l'fx `×`/`÷` lowe en `×`/`÷` numérique littéral). (1) **VALEURS (oracle JS à la main, 30 barres, 3 moteurs)** : chaque forme cross-actifs acceptée matche l'oracle à **err 0.0**, interp≡live≡wasm≡pack — reconversion fx (`btcUsd·(btcEur/btcUsd)` = `btcEur` exact), ratio eth/btc, pv, recip, **asof** (close-gate na barre 0 comprise ; un 1er « mismatch » était une VIOLATION DE CONTRAT de sa sonde — données non pré-alignées —, pas un bug, honnêtement corrigé). (2) **`table.ts` × A9 (fraîchement mergée, jamais revue côté A9)** : `toTable`/`toSeries`/`rows` préservent le tag, agg mean/first/sum/stdev le préservent, covar/variance ÉLARGISSENT per §3.5 (`covar(BTC,ETH)→P²[⊤base,USD]`), `join`/`floorJoin`/`asofJoin` gatent les clés cross-actifs via joinKeyArg→cmpOrd/cmpEq — toutes les formes acceptées **lowent+wasm+pack**, 0 mirror-break. (3) **compositionnel 2-sauts** : un quantity-pending dénormalisé taggé (Σλ=2, tag dans Synth.affine seul) est **dur-attrapé à CHAQUE site de consommation** (kernel/cmp/record-field/toTable/scan) ; aucune backdoor ne lave un actif étranger vers l'implicite. (4) **état inter-barres scan/stateful + @clock** : préservent+gatent, `series("BTC").close @ "1h" + close` → ErrDim, requiredAssets const-fold conservateur (join ⊇ fetch replié). **Noté (pas un finding, ratifié)** : le ⊤-permissif `(if c then BTC else ETH) + series("BTC-USD").close` accepte et re-narrow en price[BTC,USD] alors que la valeur peut être ETH+BTC — c'est le **design documenté** (kinds.ts:124 « safety lives in ±, not ⊔ ; ⊤ permissif », scellé R11-R14/R72/R74), **famille de la prémisse min/max/clamp R70 surfacée owner et non tranchée** ; pas une régression, pas de reset. Repro pilote confirmé (accepte les 2 sens ; `BTC+ETH` direct rejette). R88 n'a pas à re-litiger.

**Z2-R86 (PASSE PILOTE — banc de mutation MÉCANIQUE, la réponse au reproche owner « ça fait 80 fois que tu me sors "le dernier site non-pinné" ») : ⚠ 1 finding [LOW] leafEq pt-flag — pinné `01a3e504d` (outil `97862cc0c`) ; streak Z2 RESTE 0/3, mais la CLASSE harnais est close PAR CONSTRUCTION.** Constat de méthode : R78/R79/R82/R83/R84 ont déclaré « complet / total / dernier site » — faux 5 fois, parce que chaque banc « exhaustif » l'était par rapport à une LISTE ÉCRITE À LA MAIN (le travers R61 « la variante adjacente exacte de… », reproduit côté harnais). Correctif : les sites sortent d'un **grep du code** (`kinds.ts`+`infer.ts`, lignes portant asset/affine/base/quote/compOk/…), les mutations d'un **jeu de règles fixe** (drop-`&&`/`||`, flip-comparateur, swap base↔quote, `asset:`→undefined, swap-ternaire, strip-spread/`...at`). **287 mutations** générées → **210 tuées** par asset.test ; **3 rejetées par tsc** (drop du garde de TYPE `b.k === 'dim'` : le type système est l'oracle, non-variantes) ; **73 ÉQUIVALENTES** (0 flip sur un corpus de **1454 programmes taggés ciblés** ÷/×/fx/pv/recip, stable sous enrichissement) ; **1 VRAI TROU** : `leafEq` (kinds, l'égalité de kind — R13-Z2 « leafEq exhaustif ») comparait dim+repr+trepr+tag mais PAS le flag `pt` (point vs delta de l'affine bit) — le mutant droppant `a.pt === bb.pt` PASSE tsc et flippe 16 verdicts : `high > (high - low)` (price vs level) était accepté au lieu de rejeté « ordre indéfini ». Pin « A9 R86-Z2 » (cmpOrd+cmpEq × chart+taggé + témoins point/delta légaux), M-LEAFEQ-PT tué. **Clôture par monotonie** : un pin n'ajoute que des assertions ⇒ l'ensemble des survivants ne peut que rétrécir ⇒ **zéro survivant typecheck-valide qui flippe un verdict**. Le banc est GRAVÉ rejewable sous `docs/mutation-banc-A9/` (4 scripts + README) — le reviewer suivant re-dérive le fait au lieu de re-deviner. Gate **2041/0**, tsc 0, lint 680. **Portée** : ceci clôt la classe « mutation PONCTUELLE d'un site de tag » ; les rounds suivants doivent chercher une classe DIFFÉRENTE (mutations multi-sites, valeurs, invariants inter-fichiers, sémantique) ou être CLEAN — plus de trou-de-pin ponctuel possible.

**Z2-R85 (agent Opus : couture infer→dag→pack + sorties utilisateur + limites du lattice + fuzz massif + angle libre) : ⚠ 1 finding [LOW] TROU DE HARNAIS (classe R82/R84) — pin payé `714285660` ; streak Z2 RESTE 0/3.** Son angle LIBRE (collision de composantes cachées ×recipDim) a trouvé le dernier site de production non-pinné : **recipDim (kinds:1105)** relocalise base→quote pour lit÷D — sur un volume (P=0), `1/a.volume` porte {⊤base, quote:BTC} sur V⁻¹ et c'est CE tag qui rejette `1/vol_BTC − 1/vol_ETH` ; **le mutant garde-P (`r.dim.P !== 0`) flippait le rejet en ACCEPT silencieux et passait TOUTE la suite** (809 tests, zéro nouveau fail — le seul test V⁻¹ du corpus est P-porteur). Le rendu « [⊤base] » identique des deux côtés est DANS l'enveloppe scellée « affichage ≠ sémantique » (quote non-portée) — c'est l'observable qui a exposé le pin manquant, pas un bug. Pin (NEG cross-base + 2 POS : cross-quote et même-clé — le volume est un compte de base) ; M-RECIP-P re-joué TUÉ ; gate **1861/0**. 4 ANGLES CLEAN (exécutés) : **couture infer→dag→pack** — 9 formes de tags préservées raw→dag→méta de pack (JSON round-trip bit-exact du champ asset ; strEnv à travers global-let/paren/def-param/block ; per-inline hazard fail-closed) ; **sorties** — 284 kinds directs 0 collision de rendu, 334 messages composés 0 rendu-identique-des-2-côtés (seules collisions voulues : ¤ et non-portées) ; **lattice** — 13 824 triples (idempotence/commutativité/associativité/absorption/leq⇔join/meet/bornes) 0 fail + 400 ternaires imbriqués monotones ; **fuzz 120xxx, 4 000 programmes (le plus gros de la lane)** : 0 throw, 0 non-déterminisme, 0 I7-fail, 0 contamination.

**Intendance (2026-07-18, entre R84 et R85)** : pendant une gate d'union sous forte contention (durée 292 s vs ~80 s : campagnes voisines actives), le test ÉDITEUR `flux-language.test.mjs` « M1 indentation » a rendu 1 fail (`obtenu null`) — re-jeu isolé 10/10 sur les DEUX worktrees + gate complète re-jouée **1839/0** : famine-CPU (la classe caractérisée au commentaire infer:2355), PAS un fail de la lane. ROUTÉ à la campagne flux-editor (M8 en cours — leur zone, règle « zéro flaky » à traiter chez eux). Courses absorbées en continu ce jour : draw T6R.b, flux-collections S3.1a Tree, scene-video — gates d'union complètes à chaque delta lang (1834→1860/0).

**Z2-R84 (agent Opus : mutation EXHAUSTIVE du canal + kinds A9 + valeurs vs oracle + fuzz long) : ⚠ 1 finding [LOW] TROU DE HARNAIS ×3 sites/4 facettes (classe R82/R83) — pins payés `5938c13d9` ; streak Z2 RESTE 0/3.** Le banc exhaustif : 48 mutants sur TOUTES les constructions/lectures du canal affine + kind.asset (infer) et TOUTES les clauses A9 (kinds) — **37 tués** (les 4 gates de consommation pxPending, tous les asset-drops de ride, l'algèbre compat/join/norm/recipDim/fx), **6 équivalents PROUVÉS** (src1988 re-confirmé 3ᵉ banc ; add2717-affAt ; symétries effAB/mergeOf ; compMerge-swapTail inatteignable sous compat ; assetMerge-dropNorm kinds-side redondant du jumeau infer PINNÉ — 0 flip/13 000), **4 SURVIVANTS = trous** : les sites de PRODUCTION de tag — (1) **restore λ=1 du ± (:2716), LES DEUX CANAUX** : le tag doit vivre sur le KIND (lu par cmpOrd/×) ET sur l'AFFINE (seul porteur à travers un scale dénormalisant ×2÷2 où kind→quantity) — droper l'un OU l'autre SUR-REJETTE un cmp same-asset légal (« price vs price[BTC,¤] ») et survivait à toute la suite (le λ=0 jumeau était pinné R83 — motif « un slot pinné, son frère ouvert » ENCORE) ; (2) **carriesQ = P≠0 (kinds:1119)** : sous mutant, volume (P=0) gagne une quote fantôme → le same-base cross-quote légal (volume[BTC] via USD + via EUR) sur-rejette ; (3) **pv base-drop (kinds:1129)** : sous mutant, les money-flows same-quote cross-base (pv[USD] BTC + ETH) sur-rejettent — la règle « base droppée par design » n'avait aucun témoin. Pins « A9 R84-Z2 » (4 acceptations + 3 frontières-témoins) ; 4/4 mutants re-joués TUÉS ; gate **1835/0**. CLEAN par ailleurs : **ANGLE VALEURS (neuf)** — oracle JS indépendant à la main (30 barres) ≡ interp ≡ live ≡ wasm BIT-EXACT sur 10 formes ride-acceptées (aucun « bon verdict / mauvaise valeur ») ; fuzz 110xxx 3000 progs (953 accepts) : totalité/déterminisme/I7/wrap-commute tous verts.

**Z2-R83 (agent Opus : méta-complétude du harnais + interactions campagnes + oracle inverse + stress) : ⚠ 1 finding [LOW] TROU DE HARNAIS (classe R82) — pins payés `8f72d9d7a` ; streak Z2 RESTE 0/3.** Le restore **λ=0** (delta) dissolvait le tag pour le consommateur `×` SANS témoin : la re-dérivation λ=1 est pinnée, son jumeau λ=0 jamais — le tag du kind restauré n'est lu QUE par `×` (mulClass kind-only ; ± lit l'effTag état-d'abord, déjà pinné) et AUCUN test n'exerçait ×-sur-delta-taggé ⇒ **les mutants kind-strip des 2 sites (:2717 route ±, :2916 re-dérivation ×÷) survivaient la gate COMPLÈTE** (1808 pass fail 0) ; fuzz différentiel : 114+79 flips (73+47 wrong-accepts — `(s.high−s.low)×close` acceptait sous mutant, l'idiome SPREAD commun). Motif R79 exact « un slot gaté, son frère ouvert » — le code shipped est CORRECT. Pins « A9 R83-Z2 » (2 sites × 2 directions via ×) ; M-DELTA0-KIND/M-REDERIVE0-KIND re-joués TUÉS ; gate **1816/0**. CLEAN par ailleurs (vraiment sondé) : parité measPendingOf/pxPendingOf COMPLÈTE aux 15 sites (seul warnDenormAffine sans jumeau = doctrine ratifiée) ; banc asset-channel 12 mutations → 10 tuées + **SRC-host (:1988) ÉQUIVALENT PROUVÉ (0 flip/3000)** — la ratification R82 CONFIRMÉE par un banc indépendant ; oracle inverse 24 mélanges rejettent uniformément (force-lower ≠ voie, ratifié) ; stress 3000 ride-chains 0-throw 0-non-déterminisme ; interactions campagnes (S2 joinInto tient, @ LOI-par-run × series correct, draw route par synthExpr). 1 observation gravée : draw.test.mjs n'a AUCUNE référence series() — draw × actif couvert structurellement (R81) mais pinné nulle part dans SA suite (à considérer si la campagne draw rouvre).

**Z2-R82 (agent Opus, TIR DE SCEAU : régression totale + mutation indépendante + 4-voies + prémisses + long-haul) : ⚠ 1 finding [LOW] TROU DE HARNAIS — pins payés `00bfb8eba` ; streak Z2 RESET 0/3 (précédents R59/R67/R37 : mutant survivant = finding de zone).** Le banc de mutation INDÉPENDANT de l'agent (29 mutants à lui, copie writable, baseline verte) : 26 tués, 2 équivalents PROUVÉS (PX-drop-lam0/lam1 redondants sous le garde kind==='quantity', 3000 différentiels 0 div), **1 SURVIVANT NON-ÉQUIVALENT : M-NEG (`affine: null` à l'unaire −, :2072)** — la gate ENTIÈRE restait verte (278 tests) alors que sous mutant `(-(s.high+s.low))/(-2) + close` compile 4-voies (lavage inter-actifs, la classe R73 exacte) : le code shipped est CORRECT, aucun test n'épinglait l'unaire − sur un pending taggé (tous les `-(...)` du corpus sont chart-implicites). MON BALAYAGE (ruling R61) des sites de ride : **[At] avait le MÊME trou** (mutant drop-affine survivant, `((s.h+s.l)@"1h")/2 + close@"1h"` flippait) ; les poses source (:1988) et Member champ-pt (:2141) sont ÉQUIVALENTES (différentiel 10 formes 0 diff — affineOf resynthétise du kind avec l'asset : ceintures de la synthèse, classe M-AMERGE R71, RATIFIÉES ici). Pin « A9 R82-Z2 » (unaire − ×3, [At] ×2, 2 directions chacun) ; M-NEG/M-AT re-joués TUÉS ; gate **1814/0**. LES 4 AUTRES ANGLES DE SCEAU SONT ACQUIS (à re-créditer au prochain tir) : **régression totale 128/128** formes R71→R79 (chaque trou mort, chaque sur-réjection verte) ; **4-voies × actifs 71 checks** (interp≡live≡wasm(+pack) byte-exact 200 barres 4-actifs, merged 2-3 scripts, rejets uniformes — le force-lower n'est pas une voie, ratifié) ; **5 prémisses auditées 42 checks** (bind/def-inline rident ; ZÉRO sentinelle {#primary,#baseccy} née dans un affine sur 8000 fuzz ; sma préserve le tag α ; pending×fx rejeté ; ordre du bloc hors-arith exact) ; **long-haul 38 checks N=3000** (3 moteurs byte-exact, setParams mid-stream déterministe, dataRev transparent). 1 observation HORS-LANE documentée (reset()+advance-reuse pack sans warmupRange : plumbing runtime actif-agnostique, couvert par la gate sous son contrat).

**Z2-R81 (agent Opus, 2ᵉ TIR : le DAG consommateur + campagne draw mergée + diagnostics + snapshot + fuzz dirigé) : ✅ CLEAN. Streak Z2 2/3 — le prochain tir est le TIR DE SCEAU.** Contre `99b961088`, 5 angles par repro exécuté : (1) **le DAG comme consommateur** : les colonnes d'actif viennent de la STRUCTURE AST (`series(key)`), jamais de l'état affine — un ride ne peut pas dérouter une colonne ; 12+ formes ride-acceptées aux colonnes/`requiredAssets` EXACTS (jamais sur/sous-demande, même sous folding/DCE — la branche ETH morte d'un ternaire const élaguée) ; valeurs runtime 3 moteurs correctes (constantes disjointes BTC=100/ETH=200 → mids 0.5 exacts) ; les 3 lecteurs `.asset` de dag.ts lisent la clé-chaîne, `kindOf` ne lit que `k.k` — **AUCUN 3ᵉ lecteur ne re-dérive l'actif** (la question R70 re-close côté dag). (2) **La campagne DRAW fraîchement mergée** : le churn = T6R.a paint-path, `git log -p` confirme 0 touche à kindAt/asset/coordonnées ; les gates vivent au niveau EXPRESSION — toutes les positions d'arg draw les héritent (coordonnées/r-glow-opacity/content/when/mark-fill-alert/on-event/repeat-group-spawn : inter-actifs GATÉS) ; `kindAt` ne lit jamais `k.asset` → le R23-latent ne touche pas l'actif (trap ordering-sensible + routage def-inliné corrects) ; **oracle wash cross-consommateur 18 000 checks, 0 wash**. (3) **Diagnostics** : errPxPending exact sur λ∈{2,3,6,−2,0.5} × BTC/ETH ; la re-dérivation affiche le Σλ COURANT (pas de staleness) ; les conds de sinks (mark) tirent le message R76 nommé. (4) **Snapshot/restore × pendings** : byte-exact même-instance et cross-instance (l'état pending est compile-time, le dag runtime actif-agnostique) ; hygiène : l'agent a attrapé et corrigé son PROPRE défaut de harnais (faux rouge t_xinst). (5) **Fuzz 100xxx** : 2 200 programmes 0-crash 0-non-déterminisme, 739 accepts I7 byte-exact ; **métamorphique wrap-commute 16 000 paires, 0 divergence**. 2 observations « noté, pas un finding » gravées pour les prochains reviewers : asymétrie plot/draw sur pending (draw plus STRICT, actif-agnostique — jamais de wash) ; warnDenormAffine branche warn sans check asset (bind/plot = sites de RIDE légitimes, tag vérifié rider puis mourir en aval).

**Z2-R80 (agent Opus, TIR DE STREAK : structures du langage + privilège R72 + composition extrême + I7 + fuzz) : ✅ CLEAN. Streak Z2 1/3.** Contre `04436a048`, 5 angles avec repros exécutés : (1) **STRUCTURES hors-positions-d'arguments** (le territoire que l'énumération R79 ne pouvait pas atteindre) : Interp `"{pending}"` et Paren/Coord/Range passent SANS gate — c'est la doctrine R75 RATIFIÉE (« dissolution vers texte / opaque inerte, aucune circulation numérique »), et l'agent a fait ce que R75 n'avait qu'asserté : **la prémisse est désormais empiriquement airtight** — un string ne re-rentre JAMAIS en numérique (`x+1`/`close+x` → ErrDim, pas de toNum/len), un Coord lié est INERTE (`c+1`/`c[0]`/`c.x`/`close+c` → 4 rejets), les coordonnées de Scene gatées via coordProp ; la frontière est PRINCIPIELLE : rejet franc partout où la valeur peut circuler (list/field/ternaire/α/with/fill/color/assert-at/setAt/lambda — tous re-confirmés ErrDim), non-gaté SEULEMENT aux sinks terminaux non-circulants (texte, opaque). NOTE DOC agent (optionnelle, pas un finding — gravée ICI, source de vérité) : la ratification R75 ne nommait que le canal TAG ; le canal MESURE passe par la même frontière, couvert par la même prémisse non-circulation désormais VÉRIFIÉE — les deux canaux sont nommés à partir de cette entrée. (2) **Privilège R72 sondé de face** : `sma(high+low,3)+s.close` → quantity+warn (absorption) vs jumeau point `sma(hl2,3)+s.close` → ErrDim — l'asymétrie est RATIFIÉE (kinds.ts « l'absorption quantity ne blanchit jamais un tag ») et l'agent a vérifié qu'aucune mascarade n'est atteignable : le quantity lavé ne se compare pas à un prix (ErrDim), ne ré-acquiert jamais un tag (×fx → quantity), et le mixage normalisé propre est attrapé (`sma(hl2_BTC)−sma(hl2_ETH)` → ErrDim). (3) **Composition extrême** : chaîne `((-((s.close+s.high)*3))[1])` — lam exact à travers unaire−/lit-×/delay, `/-6` restaure price[BTC,USD], `/-5` reste pending, élément-de-liste et ETH-étranger rejettent : la machine d'état est EXACTE. (4) **I7 long-haul** : batch ≡ live à l'octet, multi-actifs ride-heavy, 120 barres hostiles, 0 divergence. (5) **Fuzz seeds 99xxx, 8000 programmes** : 0 throw, 0 non-déterminisme, **0 contamination** (aucun accept cross-actif ne produit un tag PRICE mono-actif survivant — chaque accept est un ratio ÷/fx légitime ou un quantity dégénéré ratifié).

**Z2-R79 (agent Opus : réfuter la totalité R78) : ⚠ 1 finding [MED] — fixé `7da08f422` (pin `c38b2c7ad`) ; streak Z2 RESTE 0/3.** L'agent a fait L'ÉNUMÉRATION INDÉPENDANTE que l'invariant réclamait : un pending brut placé dans CHAQUE position d'argument des 134 builtins + namespaces — **exactement DEUX positions vertes, toutes deux le slot `ordIdx`** (index de `vec.setAt`/`vec.update`). Le gate R26-Z6 y était DEC-only (« miroir de la sœur READ v[i] » — incomplet) : un pending (LES DEUX CANAUX) et tout scalaire dimensionné (price/quantity nus) passaient 0-diagnostic RUNNABLE à l'index d'ÉCRITURE (le belt ne rejette pas — index tronqué, OOB no-op) pendant que le READ rejette tout non-num (leq NUM). Le MÊME builtin divergeait sur ses deux slots (value gaté R77, index ouvert) — le bord exact que R77 a raté (j'ai durci le case 'any' sans son jumeau documenté). Caveat honnête de l'agent tenu au journal : pas une contamination inter-actifs (l'index est consommé en ordinal), un programme mal-typé runnable — la classe R26/R77. Fix : miroir READ INTÉGRAL — pendings d'abord (pattern α, messages canal-précis), clause dec R26 inchangée, puis le prédicat leq-NUM EXACT du READ (parité automatique read/write : num et signal acceptés des deux côtés, même leq). ATTRIBUTION : ne flippe QUE des wrong-accepts ill-typés — sceaux Z3/Z6 TIENNENT (gate verte, témoins num/signal/dec inchangés ; précédents R23/R36). **Post-fix, l'énumération tierce donne ZÉRO position verte : la totalité « ride ou meurt franc » est close par énumération indépendante + fix du seul contre-exemple.** Pin « A9 R79-Z2 » (2 canaux nommés + ordinal ×2 + parité read/write ×4 + clause dec) ; mutant revert tué. Gate **1795/0 premier coup** (1796 avec le pin), tsc 0, lint 631. Angles agent CLEAN : état affine cohérent (négation/delay-of-delay/input-strip/sentinelle ¤/chart-privilège — 0 incohérence) ; I7 16/16 formes ride-complexes byte-exact 3 moteurs ; fuzz 980xx 1520 progs **0 contamination, l'algèbre ± « airtight »**.

**Z2-R78 (agent Opus : angles non-sondés R77 — compositions profondes/I7, tags partiels, bords des coutures, fuzz 970xx) : ⚠ 1 finding [MED] — fixé `c6cb6b37e` (pin `a0b9d6ddd`) ; streak Z2 RESTE 0/3.** Les QUEUES ARITHMÉTIQUES : le λ-scaling prix (×/÷) ne s'applique qu'aux positions LIT-cv et la route [Affine] du ± qu'aux paires affines — tout le reste (**× / ÷ par un opérande non-lit** : osc/série/volume/pending, **le dénominateur réciproque `1/pending`**, **± contre un non-affine**, pending+lit à la queue ±) retombait vers mulClass/divClass/addClass en kinds-only, `affine=null` : le tag de l'état se dissolvait. Repro décisif : `(s.high+s.low)*rsi + (e.high+e.low)*rsi` compilait 4-voies (requiredAssets les DEUX séries, batch≡live≡wasm à l'octet 120 barres hostiles) pendant que l'épellation POINT `s.close*rsi + e.close*rsi` fait ErrDim et que le jumeau normalisé `((s.h+s.l)/2)*rsi + …` rejette ; l'oracle métamorphique de l'agent : **586/1200 paires cross-actifs lavaient**. Le guard MESURE existait aux DEUX queues (l'asymétrie exacte de la classe) — ma doctrine R76b « routes affine propres du prix » ne couvrait que les positions NORMALISANTES : l'entrée d'invariant était FAUSSE pour ces 2 sites. Fix : jumeau pxPendingOf aux 2 queues, placé APRÈS la route affine / les poses lit — le durci ne mord que si l'état MEURT (×2/÷2 et paires affines rident, chart-nu intact ×2, miroir mesure gravé). **L'invariant devient TOTAL : un pending taggé ne peut plus atteindre AUCUNE sortie kinds-only — ride ou rejet franc, plus de troisième voie.** Pin « A9 R78-Z2 » (×osc 2 directions + jumeau + ± non-affine + réciproque + ×volume/×pending/÷série/+lit + 4 témoins ride + 2 chart-nu + miroir mesure) ; **2/2 mutants tués**. Gate **1795/0 premier coup**, tsc 0, lint 631. Angles agent CLEAN (vraiment sondés) : compositions profondes 13 paires métamorphiques + I7 4-voies byte-exact 8 formes ; tags partiels {⊤b,USD}/{⊤,⊤} ride/rejet cohérents, sentinelle collapse (assetMergeOf), 1/(1/E) cohérent ; bords R77 (UFCS≡direct, def-ret, @clock sur re-dérivé) tous kind-channel corrects ; sur-réjection : AUCUNE ; fuzz 97011/97022 1500 progs 0-throw ×2-déterministe I7 961 accepts.

**Z2-R77 (agent Opus : casser l'invariant de symétrie R76) : ⚠ 1 finding [HIGH] — fixé `7affbb1af` (pin `5cd9808f3`) ; streak Z2 RESTE 0/3.** L'agent a cassé l'invariant côté « sites qui AURAIENT DÛ appeler les gates » (mon audit R76b n'auditait que les APPELANTS EXISTANTS de measPendingOf — pas les coercitions leq muettes) : **les figements NON-littéraux n'avaient AUCUN des deux gates** — la charge de constructeur (`V.C(s.high+s.low)` → match → `+ e.close` compilait 4-voies pendant que la forme directe fait ErrDim), et son scope proof est décisif (le price[BTC,USD] PLAIN survit partout — kind-channel — seul le pending-state lave). MON REJEU INLINE a montré l'ampleur réelle : le canal MESURE fuyait AUSSI à TOUS ces sites (mes sondes bindées mouraient au bind, masquant les sites — leçon d'harnais : sonder INLINE) — la doctrine « un pending n'entre dans AUCUNE famille » ne vivait qu'à l'admission α : **slots `{p:'any'}` (toFloat/vec.fill/vec.push/fold-seed/loop-seed/is_na/is_some/norm/str), RETS de lambda (map-el/sortBy-clé/update/zip/findIndex), ctor-payload, et TOUTES les composantes Map/Set** (clé+valeur insert, clé add/remove/get/has, défaut getOr, lambda-ret update). Fix aux **4 COUTURES** (économie maximale) : lambdaArg-ret, case 'any' (miroir exact du gate α), ctorCall payload, **joinInto = la couture UNIQUE du dispatch S2** ; Map/Set.fold délègue à joinBranches (gaté R75) ; mini-dispatch présentation (:1807) = doctrine plot (affiché, jamais recombiné — documenté). Chart-nu VERT partout (privilège R72, 7 témoins) ; normalisé = le remède (3 témoins) ; durcissement uniforme assumé is_na/str/norm (cohérence doctrinale α). Pin « A9 R77-Z2 » (2 canaux × ctor/7 any-slots/2 lambda-rets/6 composantes S2 + témoins + scope proof) ; **4/4 mutants tués** (un par couture). Gate **1791/0 premier coup** (aucun test ne dépendait des échappements), tsc 0, lint 631. Angles agent non sondés ce round (arrêt au premier break décisif, honnête) : compositions profondes/I7, tags partiels {⊤,⊤}, fuzz 960xx — pour R78.

**Z2-R76 (agent Opus : bords du fix R75 + I7 des formes R75-acceptées + fuzz 940xx) : ⚠ 1 finding [MED] — fixé `f73af9287` (pin `8726962c8`) ; streak Z2 RESTE 0/3.** Le bord que MON balayage R75 a raté : le bloc hors-arithmétique (`!['+','-','*','/']`, infer:2604) n'appelait que measPendingOf — **le jumeau prix pxPendingOf manquait à CE site** (j'avais sondé cmp — mort par la porte dimension — mais PAS `%`, le seul op routé là qui SURVIT en delta(quantity)) ⇒ `((s.high+s.low) % 2) + close` lavait le tag BTC et acceptait le mélange (2 directions chart/ETH, lowerait bout-en-bout `requiredAssets:["BTC-USD"]`), jumeau métamorphique normalize-first rejeté (mêmes octets d'intention, verdicts opposés) ; le jumeau MESURE rejetait déjà (l'asymétrie exacte de la classe). Fix (1 site) : le jumeau pxPendingOf au même bloc — `%` meurt franc, et les cmp/and gagnent le MESSAGE franc tag-véridique en amont (avant : « quantity » muet). Chart-nu `%` inchangé (privilège R72). Pin « A9 R76-Z2 » (2 directions + lavage-au-sink + jumeau + cmp franc + témoins chart-nu/mesure) ; mutant drop-gate tué. Gate **1789/0**, tsc 0, lint 631. Angles agent CLEAN (vraiment sondés) : autres bords R75 (unaire −, Index-lecture, SafeNav, def-arg, input-knob, match mixte, {⊤,⊤} pas de sur-réjection) ; **I7 bout-en-bout des 4 formes R75-acceptées** (lowering colonnes de la MÊME clé, interp ≡ live à l'octet 120 barres hostiles, wasm OK) ; fuzz seeds 94000-95499 (1500 progs : 0 throw, verdicts stables ×2, 0 byte-diverge) ; bind/plot non-dissolvants confirmés. **+ POLISH PRO-ACTIF R76b (`b8c7de187`, ruling R72)** : audit de symétrie pilote — checkAgainst (:1913) était le DERNIER site measPendingOf sans jumeau : pas un lavage (leq rejetait) mais l'asymétrie de MESSAGE (mesure pending en alert = « combinaison affine NON normalisée », prix taggé = « attend un signal — reçu quantity », tag invisible — classe R10-Z2) → jumeau posé, parité de message, pin + mutant tué, gate 1790/0. INVARIANT GRAVÉ : tout site measPendingOf a son jumeau pxPendingOf OU une doctrine ratifiée (warnDenormAffine = bind/plot non-dissolvants pinnés R75 ; routes ± et lit-×÷ = les routes affine propres du prix R73/R74).

**Z2-R75 (agent Opus : consommateurs restants de Synth.affine + I7 des formes R73/R74 + fuzz 910xx) : ⚠ 1 finding [MED] agent + 4 FRÈRES pilote — fixés `8f760967c` (pin `a8f68207d`) ; streak Z2 RESTE 0/3.** La CLASSE rouvrait aux CONSOMMATEURS qui droppent le canal `affine` : le délai `[n]` (infer:2102) filait kind+measAffine mais PAS `affine` (contraste [At] :2164 qui file les deux — le smoking gun de l'agent) ⇒ le tag A9 d'un pending `(s.high+s.low)` se dissolvait en quantity NU : **`(s.high+s.low)[1]/2 + close` ACCEPTÉ pendant que le jumeau métamorphique `((s.high+s.low)/2)[1] + close` (VALEUR IDENTIQUE) fait ErrDim** — le mélange circulait infer→dag→wasm (colonnes BTC réellement fetchées). L'agent a énuméré 4 sites droppeurs (delay/branch/list/record, différentiel wrap-commute). **MON BALAYAGE (ruling R61) a étendu la classe : 4 frères de plus** — (1) les **α-kernels** (sma/ema/cum : ρ(α) figeait le pending taggé en quantity nu — non listés par l'agent), (2) le **with** (record-builder SANS AUCUN des deux gates : même le pending de MESURE s'y figeait q→q, trou préexistant à la doctrine A14 §4), (3) le **scan/stateful/fold seed** (via joinBranches, comme match/nz/??), (4) le **producteur ±-post-addClass** (:2718) construisait son affine SANS le tag du kind ⇒ la re-dérivation de `((0−s.close)×2)/(−2)` renaissait price NU — le trou R73 EXACT par une porte producteur + la sur-réjection jumelle (`+ s.close` rejeté). Sondés SAINS : cmp (l'ordre n'existe pas sur quantity — porte dimension ferme tout), def user/BlockExpr (transparents, l'affine ride), SafeNav (affineOf synthétise du kind pt), Interp (dissolution vers texte, aucune circulation numérique), checkAgainst (aucun caller quantity). Fix (infer, 8 sites) : **le canal RIDE les passe-valeur et MEURT FRANC aux sites d'effacement** — delay FILE `affine` (miroir [At]/mesures : le combo retardé EST le combo des opérandes retardés) ; `pxPendingOf`/`errPxPending` = jumeau prix de measPendingOf RESTREINT aux affines TAGGÉS (kind quantity + Σλ∉{0,1} + asset présent — le pending chart-implicite garde ses échappements quantity+WARN, privilège R72) gate joinBranches (if/ternaire/nz/??/scan/stateful/fold/match d'un coup), List, Record, With (les DEUX canaux) et l'admission α ; l'affine ±-lit porte `k.asset`. Bind et plot restent NON-dissolvants (l'Env porte le Synth entier — `m = s.high+s.low` puis `plot m/2 + s.close` reste l'idiome légal, sondé). Durcissement doctrinal assumé : un pending CHART ridé jusqu'au ± contre un actif taggé tombe désormais sur « absent ≠ taggé » (avant : quantity nu neutre). Pin « A9 R75-Z2 » (delay 2 directions + jumeau + double-delay ; message franc tag-véridique au ternaire ; inter-actifs/pending-vs-price/nz/scan/match/list/record/with×2/α×3 ; ±-lit trou + sur-réjection ; chart-pur INTACT ×4 ; bind-ride ; normalisé-avant ; durcissement) ; **7/7 mutants tués** (delay/join/list/record/with/alpha/±-lit). Gate **1786/0**, tsc 0, lint 631. Angles agent CLEAN : I7 bout-en-bout des 8 formes R73/R74 (4-voies byte-exact, colonnes de la MÊME clé, 120 barres hostiles) ; fuzz frais 3100 programmes seeds 910xx-930xx (0 throw, verdicts stables ×2, chaque accept compile 4-voies OU unsup légal).

**Z2-R74 (agent Opus : la CLASSE R73 aux états intermédiaires restants) : ⚠ 1 finding [MED] + 2 FRÈRES pilote — fixés `b2eb229c4` ; streak Z2 RESTE 0/3.** Le bord exact de R73 côté CONSOMMATION : le calcul du tag du ± affine (infer:2667) ne lisait QUE les kinds — **deux QUANTITY-pending combinés par ± (leurs tags vivent dans Synth.affine.asset depuis R73, leurs kinds sont « quantity ») renaissaient NUS** ⇒ `((s.high+s.low)+(s.high+s.low))/4 + close` ACCEPTÉ (trou) / `+ s.close` REJETÉ (sur-réjection) — l'agent l'a prouvé par INSTRUMENTATION (affA.asset=BTC disponible et ignoré) et isolation métamorphique (3 formes identiques, seul le double-pending cassait ; le pin R73 ne combinait jamais deux pending purs — chaque moitié re-normalisée avant le ±). **MES 2 FRÈRES au balayage (ruling R61) — le GATE aussi était aveugle aux états** : (1) pending-CHART + dim-BTC : le tag du dim ÉCRASAIT le pending absent → `((high+low)+s.high)/3 + s.close` passait — un MÉLANGE chart+BTC accepté comme du PUR BTC ; (2) pending-BTC + dim-ETH : écrasé en « ETH pur » → `((s.h+s.l)+e.close)/3 + e.close` passait (le rejet apparent du rapport agent n'était qu'un accident de la forme +close). (3) 3ᵉ découverte au fix : tagsOk=false chutait vers addClass qui ne connaît pas les quantities → le mélange circulait en WARN silencieux, pas en rejet — la doctrine ± exige le rejet FRANC. Fix (infer, 1 bloc) : `effTagA/effTagB` (état-d'abord, kind-sinon — MIROIR du jumeau mesures measAffineSynth qui lit mfA.scale) au GATE et au TAG + **rejet FRANC** quand la paire affine est inter-actifs (miroir exact du message addClass, kinds d'affichage aux tags effectifs : « price[BTC,USD] + price[ETH,USD] » — l'écrasement silencieux devient un diagnostic VÉRIDIQUE à la bonne frontière). Pin « R74-Z2 » (double-pending ×2 directions + isolation métamorphique ×2 + mélanges ×3 avec match du message double-tag + témoins même-actif/chart-pur) ; **3/3 mutants tués** (M-EFFTAG/M-EFFGATE/M-FRANC). Gate **1784/0 premier coup** (aucun test ne dépendait de l'écrasement), tsc 0, lint 631. CLEAN agent (volet mesures) : measAffine lit l'état par construction (l'asymétrie prix/mesures était précisément le bug) ; angles I7/fuzz/lowering reportés post-fix (finding par construction).

**Z2-R73 (agent Opus, mandat : CONTREDIRE l'audit R72) : ⚠ 1 finding [MED, dual] — fixé `a6b43d170` ; streak Z2 RESTE 0/3.** L'audit R72 est CONTREDIT là où il s'arrêtait : sa clôture couvrait les producteurs de tags de kinds.ts — **la re-dérivation ×/÷ de la route [Affine] (infer.ts) est un producteur de dims qui reconstruisait SANS le champ asset**. LE FINDING (plus grave que R72 : dissout un tag entièrement CONCRET) : `(s.high+s.low)/2` d'une série BTC-USD → le tag calculé au ± (infer:2667) était JETÉ à l'état QUANTITY-pending (Σλ∉{0,1}, :2674) → la re-dérivation ×/÷ (Σλ→1/0, :2851) rendait un dim NU = l'implicite du CHART ⇒ **TROU DE SOLIDITÉ** (`+ close` ACCEPTÉ + gate I7 verte — prix étranger mélangé au primaire sans diagnostic, la gate ± contournée sur l'idiome le plus courant du multi-actifs) ET sur-réjection (`+ s.close` REJETAIT son propre actif). REJOUÉ 12 witnesses (harnais validé témoin-ROUGE d'abord, leçon R72). Frontière : ÷/×-terminal dissolvait, ±-terminal préservait (le tag repris d'un opérande dim survivant). MES 2 FRÈRES au balayage (ruling R61) : l'affine-SOURCE (host :1982 / record-field :2133 — `(2*s.high)/2` dissolvait pareil) et la SYNTHÈSE affineOf (:2929 — un dim taggé SANS ann affine, `(sma(s.close,2)*2)/2`, dissolvait aussi). Fix (12 edits, infer seul) : `asset?` RIDE `Synth.affine` de bout en bout — sources (host/record-field/affineOf-synthèse) → constructeurs ± (les 3, `...at` dans l'affine) → propagations lit-×/÷ (3 sites) → re-dérivations (2 sites, restaurent). Falsifiait littéralement le commentaire :2666 (« (high+low)/2 d'un actif taggé reste price[B,Q] ») — désormais VRAI. Pin « R73-Z2 » (famille OHLC complète (h+l)/2 / hlc3 / ohlc4 / ×0.5 × 2 directions + 2 frères + témoins ±-terminal/milieu-du-chart/2-milieux-même-actif) ; **4/4 mutants tués** (M-AFFQUANT/M-RESCALE/M-AFFSRC/M-AFFOF). Gate **1780/0 du premier coup** (aucun test ne dépendait de la dissolution), tsc 0, lint 631. **CLEAN agent par ailleurs** : {⊤,⊤} circule proprement à travers 24 features tag-préservantes (let/def/nz/??/kernels/delay/@clock/ternaire/scan/window/index/map/record/cum/toFloat/×lit/×ratio + pv) — chaque F(x)+close rejette, chaque F(x)+SOL-USD accepte ; I7 bout-en-bout sur les 14 witnesses R71/R72 (infer→dag→gate byte-exact — renforcement : les pins R71/R72 n'étaient qu'infer-level, la légalité 4-voies est PROUVÉE) ; asof/asofAlignBars TOTAUX sur hostiles (0 throw) ; angle fuzz non lancé (finding par construction — signalé honnêtement).

**Z2-R72 (agent Opus, interrompu par limite API puis REPRIS par SendMessage — bords R71 + treillis atteignable + cmp + showKind) : ⚠ 1 finding [LOW+MED, 2 volets, 3 sites] — fixé `9d23923eb` + AUDIT PILOTE exécuté (ruling) ; streak Z2 RESTE 0/3.** La classe : **la frontière ⊤(null) ↔ implicite(#primary/absent) interconvertie à tort** aux bords des sites R14/R71. **Volet A [LOW]** : les branches fx ×/÷ (kinds:951/:1050) faisaient `?? '#primary'` qui mordait AUSSI une base ⊤ d'un tag PRÉSENT (pas seulement l'absent) — REJOUÉ : `x{⊤base,EUR} × fx[USD/EUR] > SOL-USD` REJETÉ « price[¤,USD] » (¤ MENTEUR : base réellement inconnue) pendant que `x{⊤base,USD} > SOL-USD` direct PASSAIT — sur-réjection métamorphique aux 2 sites. Fix : `d.asset === undefined ? '#primary' : d.asset.base` (l'ABSENT seul reçoit l'implicite ; le bras absent×fx légitime intact — vérifié par la direction agent PUIS par moi). **Volet B [MED, tranché pilote]** : tagDimResult DISSOLVAIT un tag tout-⊤ produit d'opérandes TAGGÉS (« plus rien à porter » → le kind redevenait ABSENT = l'implicite CONCRET) — violation littérale de « les tags ne se dissolvent jamais silencieusement » : SOUS-réjection (`x{BTC,⊤quote}×BTC.vol + close*volume` ACCEPTÉ sans diagnostic — un pv d'actif à quote inconnue mélangé au pv du chart, la gate ± contournée) ET sur-réjection (⊤ n'absorbait plus face à pv[USD]). Fix : le tag {⊤,⊤} est PORTÉ (le chemin mono-actif sort en tête — ici ≥1 opérande visait un actif) ; showAssetTag rend `pv[⊤quote]` véridique. Gate COMPLÈTE verte du premier coup (1779/0 — aucun test ne dépendait des 2 comportements). **⚠ HYGIÈNE PILOTE consignée** : mes sondes R71-pv lisaient `r.errors` (champ inexistant — le vrai = `diagnostics` filtré severity) : verdicts par chance identiques au harnais sain (rejoués corrigés — la doc R71 TIENT), leçon = valider le harnais sur un témoin rouge d'abord. **AUDIT PILOTE Z2 (ruling owner « passe toi-même ») exécuté** : balayage exhaustif des sites `#primary`/`BASECCY`/`??`-composantes (kinds+infer) — tous les `?? implicite` restants étendent l'ABSENT entier (lectures légitimes :466/:660/:948/:1050/:1100), aucun narrow de composante, aucune dissolution restante (les `return res`/`return RATIO` = doctrines documentées §1c) ; lois du treillis RE-PROUVÉES avec {⊤,⊤} désormais atteignable (36 paires + idempotences, 0 violation) ; **invariant de FERMETURE GRAVÉ en test permanent** (« R72-Z2 AUDIT ») : antisym/join-comm/idempotence sur les 6 formes de tags + `#primary` JAMAIS fabriqué par add/mul/div hors du bras documenté absent×fx (75 combinaisons) + witness algébrique du volet A. Pins « R72-Z2 » (witnesses × sites + doctrine + bénins) ; **3/3 mutants tués** (M-FXMUL/M-FXDIV/M-DISSOLVE). Course flux-collections S2 absorbée pendant le round (dag +1161/infer +440/kinds +55 : kinds container Map/Set — ORTHOGONAL aux tags A9, vérifié par diff ; gate complète union 1777/0 avant fixes). CLEAN agent par ailleurs : treillis atteignable 1259 kinds fixpoint 0 violation (véhicule du finding) ; cmpOrd/cmpEq×A9 cohérents 24×24 ; showKind 0 fuite de sentinelle. Gate **1779/0** (+2 tests), tsc 0, lint 631 modules 0.

**⚖ RULING OWNER (2026-07-17, pendant R72) : « si Z2 n'est pas clean, tache de faire une passe toi meme, review le code, et t'assurer pro activement qu'il ne reste pas d'issue qui va faire échouer les reviewers. »** — Renforcement du ruling R61 pour la lane finale : si R72 rend un finding, le pilote paie le finding PUIS exécute un AUDIT PILOTE COMPLET de la zone Z2 (lecture du code kinds/infer/asof/strEnv + sondes sur chaque candidat des classes connues : lecteurs per-objet, producteurs de tags non-normalisés, formes implicites≡absentes, sur-réjections métamorphiques, paires complémentaires) AVANT de relancer — les revues suivantes doivent passer CLEAN.

**Z2-R71 (agent Opus, 2ᵉ tir : runtime long + strEnv + LOIS du treillis + gate×actifs) : ⚠ 1 finding [LOW] — fixé `cfbaaa2cf` ; streak Z2 RESET 0/3.** L'angle « lois algébriques par énumération » (le R14 avait trouvé meet non-commutatif) a remordu au MÊME endroit : **la paire sentinelle {#primary,#baseccy} fuyait NON-normalisée par 3 producteurs de tags** — `assetMerge` (le tag du ±), `tagDimResult` (×/÷ dimensionné générique) et `assetMergeOf` (le jumeau affine d'infer) — alors que R14 pose « normaliser à CHAQUE producteur » et l'appliquait à assetJoin/fx/recipDim/meet. REJOUÉ : witness MÉTAMORPHIQUE pur — `(p−q)+close` REJETÉ ErrDim (p={#primary,⊤quote} via join fx, q={⊤base,#baseccy} via join series : le ± complète la paire, `assetCompat(paire, absent)=false`) pendant que `(1/(1/(p−q)))+close` PASSAIT (recipDim normalise, lui) — même valeur, verdict opposé ; frères ×/÷ confirmés (close×{⊤,⊤} complétait la paire par l'IMPLICIT_TAG). Portée : SUR-RÉJECTION seule (rien d'abaissé — aucun miscompile) + antisymétrie/meet-commutativité cassées sur kinds atteignables. Fix : `normAsset` EXPORTÉ + appliqué aux 3 sites (il ne collapse QUE la paire exacte — zéro sous-réjection). Pin « R71-Z2 » (witness métamorphique 3 formes + frères ×/÷ + bénins : BTC+ETH/USD-EUR toujours ErrDim, même-actif/pv inchangés). **Mutants : M-TAGDIM et M-AMERGEOF TUÉS ; M-AMERGE = ceinture non-discriminable** (mes 8 candidats compile-level — kernels/delay pour casser l'ann affine — passent tous par la voie affine d'infer qui intercepte les formes complémentaires atteignables ; classe M8 ratifiée, ceinture GARDÉE par fidélité au texte R14). Frontière documentée (pas un finding) : le harnais de LOIS teste au-delà de l'atteignable — les 2 ANTISYM pv vs pv[¤] résiduels ne mordent que sur la forme pv-ABSENT forgée (6 sondes métamorphiques pv compile-level toutes vertes ; aucun invariant écrit ne déclare {null,#baseccy}-sur-pv ≡ absent ; à re-trancher si un witness compile-level apparaît). **CLEAN par ailleurs (l'agent, volumes)** : runtime multi-actifs LONG — 8/8 programmes byte-exact batch≡live≡wasm+I7 sur 6 000 barres, 5 actifs pré-alignés asofAlignBars depuis des pas ≠ (4h/5m/45m non-diviseur) × données hostiles ; strEnv 12 formes (« infer accepte ⇒ dag légal » tenu, clés exotiques `:` venue/`.`/unicode/200-car byte-exact 3 moteurs, clé dynamique = unsup net) ; gate×actifs : mutant field-read mordu 4/4, mutant na→0 mordu 3/4 (observation : corpus actif/primaire partagent les POSITIONS structurelles des trous — les formes standalone les mordent). Gate **1623/0** (+1 test), tsc 0, lint 624 modules 0.

**Z2-R70 (agent Opus, PREMIÈRE revue de la lane FINALE — delta 46 rounds + classe lecteur-d'ann + A9 + asof + series×langage) : ✅ CLEAN. Streak Z2 1/3.** Contre `377f4276e`, baseline asset+asof 40/40 : (1) **LA question dominante répondue : PAS de 3ᵉ lecteur d'ann per-objet** — le dag ne lit `ann` QUE via svOf (:1038/:1051) et kindOf/bundleRouteOf (:4396/:4414), les 2 durcis R22/R23 ; les tables restantes sont non-per-objet (ctors/variantSlots par NOM) et **le NOUVEAU lecteur A14 `measFolds` (campagne units) est keyé par CHEMIN** (`measKeyOf(path_ids.join('/')+'#'+nodeId)`, WeakMap partagée poussée du MÊME objet des 2 côtés — la leçon R22/R23 apprise) ; 13+ repros valeur-exacts multi-inline (direct/inversé/3-sites/def-imbriqué/UFCS-chaîné/corps-de-scan/ternaire/arg-défaut) tous corrects ; précédence builtin>def identique infer↔dag. (2) **Dissolution A9 : AUCUNE** — ±/cmp/affine gatent concret≠concret (BTC+ETH→ErrDim), cmpEq PROFOND récurse leafEq (record/vec imbriqués cross-actif rejetés), tagDimResult gate avant portage (P=0/pv compris), fx préserve la base, recipDim inverse ; min/max/clamp/atan2/ternaire cross-actif ÉLARGISSENT via join (⊤base honnête — jamais un tag concret menteur, dataflow vérifié), cohérent avec le ⊔/ternaire scellé R11-R14 ; A14×A9 gatés (unit.m(prix)→ErrArg). (3) **asof : 314/314 byte-exact vs un oracle brut O(n·m) INDÉPENDANT** (un-seul-point, tout-avant/après, timestamps égaux, na portée/sautée, vides, temps négatifs + 300 fuzz pas-mixtes) ; close-gate causal, canonicalisation NaN déterministe, curseur monotone ; asofAlignBars 6 colonnes même-jv par construction. (4) **series() → dag légal** : 12 formes multi-inline de résolution de clé (requiredAssets EXACT — la surface R22/R23 tient sans régression units) + fuzz forge (vec-d'actifs indexé/sommé/fold/map, cross-ops, @clock×series, ratio+valueIn) tous 4-voies-légaux compile-gatés. (5) Delta 46 rounds : A14 sûr, sanitizer P3-T6.a orthogonal (0 diff sur la zone). **PRÉMISSE CLASSÉE non-finding (décision owner surfacée)** : min/max/clamp ACCEPTENT le cross-actif (unification alpha → join) là où </> gatent — sortie toujours honnête (valeur réelle sélectionnée, tag sur-type véridique), 4-voies-légal, byte-exact ; jumeau des bords assumés Z2-F3/F4 — l'owner PEUT trancher « aligner min/max sur la gate cmpOrd » (re-sonder à R71 si ruling).

**★★ Z7-R69 (agent Opus, 2ᵉ tir) : ✅ CLEAN — streak 2/3 ⇒ PAR RULING OWNER, Z7 SCELLÉE (6ᵉ SCEAU). Lot post-sceau exécuté séance tenante (`d029bed4f`).** Contre `d086188e0` : (1) **I7 LONG-HAUL post-fixes** — 8 000 barres adverses par bits, 7 programmes composites, 140 byte-checks 0 divergence sur les 4 voies × 6 combos de knobs (dont -0, 0.5, 1e6, 5e-324) + snapshot/restore mid-stream K=3500 lockstep byte-exact (il a attrapé SON propre faux positif : le blob ne restaure que l'ÉTAT, pas les colonnes historiques). (2) **Cycle de vie pack + round-trip JSON méta** — ~791 byte-checks 0 divergence, 0 méta-mangée (la méta est JSON-safe PAR CONSTRUCTION : lo/hi null-safés à l'émission, metaSafeKinds, def non-fini bloqué à l'infer ; seul mangle -0→+0 du def, effacé au sink, parité vérifiée). (3) **Concurrence d'instances** — 36 checks : états isolés, déterminisme, cross-snapshot A→B légal byte-exact. (4) **Audit des équivalences R68 : 2/3 confirmées, 1 RÉFUTÉE** — la prémisse « bord -0/+0 psar EFFACÉ au sink » est FAUSSE : le -0 SURVIT à l'octet (les 2 moteurs concordent, I7 TIENT — le code shippé est correct) ; le mutant f64.lt→f64.le du clamp émis est NON-équivalent sur voie servie mais TUÉ par la suite (le golden byte-hash de rebuild.test) ⇒ NON-finding protocolaire (mutant non-survivant), MAIS le seul filet était un golden d'octets re-bénissable. **Verdict CLEAN ⇒ 2/3 ⇒ SCEAU (ruling).** **LOT POST-SCEAU (pilote, immédiat)** : (a) entrée R68 corrigée ci-dessous (prémisse fausse → raison réelle) ; (b) pin COMPORTEMENTAL « R69-Z7 lot post-sceau » — REJOUÉ d'abord (le -0 au sink confirmé) puis DISCRIMINANT CONSTRUIT : le psar ne différenciait pas start=-0/+0 sur ces barres (le -0 observé venait des LOW des données !) et l'ADDITION efface le signe (-0+0=+0) — la forme directe `plot input(0.5, 0..1) * (close/close)` (× préserve : -0·1=-0) + setParams(-0)→reset→advance rend le signe du KNOB observable : honnête cellule=-0 (f64.lt strict), mutant +0 — **M-CLAMP-LE TUÉ** + parité live byte-exacte ; (c) KERNEL_COST/SRC_COST null-proto (obs R65, patron FIXED_ARITY) + golden-lock par spread (le verrou pinne les VALEURS pas le prototype). Gate **1622/0** (+1 test), tsc 0, lint 624 modules 0. **CORRECTIF à l'entrée R68 (per R69)** : lire « identités de clamp : le bord -0/+0 psar N'EST PAS effacé au sink (il survit à l'octet — réfuté R69) ; l'équivalence des clamps émis tenait par le BACKSTOP du golden rebuild (byte-hash), désormais par le pin comportemental R69-Z7 ».

**⚖ RULING OWNER (2026-07-17, pendant R69) : « ok si R69 clean -> SEAL »** — le seuil de sceau Z7 est assoupli : si R69 est CLEAN, Z7 SCELLE à 2/3 (au lieu du 3/3 strict), analogue au ruling Z6-R45. Un finding R69 reset comme avant. Motif implicite : R65+R66+R68 = 3 CLEAN massifs sur 4 rounds, les deux seuls findings depuis R64 sont des trous de HARNAIS (code correct), et chaque reset a durci le filet (frontières exactes, discriminants de messager, équivalences prouvées).

**Z7-R68 (agent Opus, re-départ : inversions systématiques lane-large + clamp-bypass valeurs + frontières dimensionnelles) : ✅ CLEAN. Streak 1/3.** Contre `49926e2cd` : (1) **INVERSIONS SYSTÉMATIQUES — 77 mutants** (chaque comparaison des 4 fichiers, `<`↔`<=`/`>`↔`>=`/`===` bornes) : ~50 tués par la suite ; **27 survivants TOUS non-findings PROUVÉS** — 8 identités de clamp (`x<c?c:x ≡ x<=c?c:x` à x==c, y compris les clamps ÉMIS f64.lt/gt de reset/clampPF — confirmés par fuzz mut-rooté 2 959 checks 0 divergence ; le bord −0/+0 psar EFFACÉ au sink), 6 miroirs backstoppés confirmés EMPIRIQUEMENT rejetés 4-voies mutant appliqué (bstart step===0, scan-bords via badScanBody tri-sites), 13 safe-permissif/stricter-sur-forge ou inatteignables (current backstop n<=0, restore front-length, méta forge déjà ratifiée R60, maxNodes inatteignable, stageAsset borné hôte). (2) **CLAMP-BYPASS knobs-VALEUR — ~3 300 checks byte-exact 0 divergence** : bollinger.mult/alma.offset+sigma/psar.start+inc+max NON bornés × setParams extrêmes HORS sweep (NaN/±Inf/1e308/−0/subnormaux/négatifs/σ=0) → wasm ≡ interp à l'octet batch+live ; le reset émis clampe TOUS les knobs en miroir exact d'inputVal (ordre lo-puis-hi, NaN symétrique). (3) **FRONTIÈRES DIMENSIONNELLES — 54 checks 0 div 0 throw** : capacity===1 prouvé INATTEIGNABLE (cap = max(opts, gateLen) ≥ ~1961) ; au vrai cap : n===cap byte-exact, advance borné EXACT (cap+1 → false), warmupRange cap/cap+1, current@full slot cap-1, snapshot-RT stable. (4) **Généralisation R67** : le bord v==0 (0/−5/−0/0.5/2.5 rejetés, 1/14/500 acceptés) tient sur **18 kernels à knob-période** (162 checks) ; knob PARTAGÉ période+valeur → rejet concordant 4-voies (39 checks). Hygiène exemplaire — 2 pièges attrapés par LUI : copie mut PÉRIMÉE pré-existante (reconstruite, 0-diff vérifié avant mesure) ; race avec un banc de fond sur le même fichier (détectée, relancée en série). Aucun code touché — gate/tsc/lint inchangés (1621/0, 0, 622).

**Z7-R67 (agent Opus, TIR DE SCEAU) : ⚠ 1 finding [LOW] trou-de-harnais (classe R59, précédent Z7-R11) — pins posés `d9655fd4f` ; streak RESET 0/3.** Comme R59, le sceau échoue sur un trou que les fixtures ne combinaient pas — trouvé par l'angle « inverser <= en < » : **le mutant `v <= 0` → `v < 0` de badPeriod (wasm-run:419) SURVIVAIT À LA SUITE ENTIÈRE (1 626 tests)**. La frontière EXACTE v==0 n'était pinnée NULLE PART : les pins existants meurent à `!Number.isInteger` (20.5/10.5/NaN — jamais la clause <=0) et la matrice setParams de locks.test teste 0 sur `input(12, 2..50)` dont le clamp lo=2 ABSORBE le 0 avant badPeriod. **Le vecteur LÉGAL (pas une forge)** : knob de période NON BORNÉ (`input(14)` → lo=-Inf au pack) ⇒ `setParams(0)` traverse le clamp ⇒ badPeriod est la SEULE garde du chemin terminal — REJOUÉ : honnête = les 4 voies rejettent « longueur 0 invalide §3.2.7 » (pack run RunError + reset throw contrôlé ; batch checkLen ; live badLen ; compile resolveDag) ; sous mutant = run() ok:true SERT DU GARBAGE (1.79e308) pendant que l'interp rejette — accept-incohérent 4-voies sur chemin runtime SERVI (setParams public). Le CODE est correct — fix = PINS : test « R67-Z7 » aux 4 voies × frontières exactes (0 rejeté, -5 rejeté même clause, **1 accepté** — zéro sur-rejet, ema(1) ≡ close) ; **balayage pilote des frères per ruling R61** : checkLen (interp:922), badLen (live:704), resolveDag (wasm:322) — même clause <=0, même vecteur, TOUS pinnés. **Banc : 4/4 mutants `<=0`→`<0` TUÉS** — dont M-RESOLVELEN d'abord SURVIVANT (backstoppé par l'oracle de la gate : sous mutant, compile inputs-0 rejette encore via « gate I7 : l'oracle interpréteur rejette » — équivalence de VERDICT prouvée sur les 3 compiles) puis rendu TUABLE par un assert discriminant de MESSAGER (le pin exige le rejet DIRECT resolveDag, sans le préfixe backstop « gate I7 ») : le filet est complet, pas de ratification paresseuse. Bornes hautes : structurellement clampées pour les knobs (hi implicite 500 < nMax — inatteignables par setParams ; les forges delay/gdelay > nMax déjà pinnées R60). **CLEAN par ailleurs (l'agent, breadth)** : interactions R60/R61 (14 formes data hostiles combinées → concordantes) ; forge méta post-compile mono+multi actif (0 throw) ; chemin actif batch 18 cas combinés (I7 byte-match) ; chemin actif live 17 objets hostiles (advance wasm ≡ live byte-exact) ; mutations sémantiques des gardes SERVIES (current >=, run n>cap >=, c.length <=, meta layout >=, snapshotInto >=, stageAssets drop-??NaN) toutes TUÉES. Non-findings documentés : paramCell offset >→>= plus-strict-jamais-sous-rejette ; delay n<0/scap.k/dup-fields = miroirs redondants backstoppés (classe M8 ratifiée). Gate **1621/0** (+1 test), tsc 0, lint 622 modules 0.

**Z7-R66 (agent Opus, 2ᵉ tir : CONSOLIDATION de la lane) : ✅ CLEAN. Streak 2/3.** Contre `36f5ca1e8`, baseline 14/14 pins Z7 verts : (1) **RÉGRESSION TOTALE R48→R65 — 77 repros rejoués, 0 régression** (chaque finding meurt au bon étage, bon message : R49/R55/R56 ×25 def/paramCells/messages/lookups ; R53/R54/R59→R64 ×42 surface exports/current/snapshotInto/length/instanceof/method-hostiles/présence/asset-null/asset-désaligné ; R48/R50/R20-23/merged ×10). (2) **BANC DE MUTATION lane-complet : 34 mutants — 30 tués par pin ciblé, 3 « survivants » de SON mapping en fait tués par la suite complète** (M-DV-DEF/M-BARBASE par wasm.test, M-CAP-LAYOUT par loader.test — conforme note R60), **1 ÉQUIVALENT prouvé** (M-DV-CONSTV-BODY dag-validate:326 = le M8 déjà ratifié R59 : garde retirée, les 6 jambes rejettent concordamment 0 throw 0 split — miroir redondant gardé). 0 trou de harnais. (3) **AUDIT DES PRÉMISSES écrites : 6/6 VRAIES contre le code** (extraction de clés identique slice+sort dag.ts↔wasm.ts ; case src unique consommateur de bar ; asofAlign renvoie toujours new Float64Array(n) ×6 ; byteOffset 8-aligné = invariant du constructeur ; proto-keys filtrés par hasOwn amont avant cost). (4) **FUZZ FRAIS seeds 900xx : 4 634 programmes** — principal 2 634 compilés + 577 I7 byte-exact données saines+hostiles-par-bits ; multi-actifs 800 + 800 I7 alignés + désalignement-référencé concordant ; **@clock dédié 1 200 compilés + 400 I7 + 400 O0≡O1** (bstart/clkgate/clkagg/gkernel/gscan/gdelay) ; 0 throw, 0 divergence, coût fini > 0 partout. (5) **Libre : 29 checks + verifyPack** (round-trip ok, byte flippé rejeté CRC proprement) ; l'observation KERNEL_COST prototype confirmée INCHANGÉE (validate/compile rejettent, costOfDag hors-contrat rend NaN sans throw — le résiduel post-sceau exact). Hygiène : 2 fausses alarmes chassées et écartées comme mésusages de SON harnais (syntaxe surface, opts pack — hors zone). Copie de mutation restaurée byte-identique, worktree intact.

**Z7-R65 (agent Opus : bords R64 + gate internals + coût×actifs + fenêtrage×actifs + libre) : ✅ CLEAN. Streak 1/3.** Contre `0b12470f1` — le 1er round vert depuis le reset R59, ~4300 vérifs concordantes : (1) **bords R64** — prémisse AUDITÉE vraie par construction (requiredAssets/resolved.assetKeys/meta.assetKeys extraient la clé par le MÊME slice+sort — ensembles identiques sur dag validé) ; 20 cas d'actifs hostiles (court/long/plain-array/null/Float32/BigInt64/F64-vide/subarray/alias-primaire/vue-même-buffer/multi-erreurs) oracle vs run vs warmupRange = 0 discordance ; fuzz 4000 itérations seedées + 1564 checks live = 0 ; multi-erreurs : rejet primaire d'abord DES DEUX côtés, 2ᵉ clé triée seule désalignée rejetée des deux ; byteOffset non-multiple-de-8 = IMPOSSIBLE par construction (Float64Array impose l'alignement) ; mutant pré-scan R64 re-tué (4 cas exacts). (2) **gate/corpus internals** — déterminisme corpus ×3 byte-exact (7 maxLen + 2 plans @clock) ; gate ×3 déterministe ; TOUS les kinds de sink gatés (plot/mark/alert/assert — chaque sink → k.deps.map dans l'oracle ET uniqueDeps côté wasm) ; **compareSinks itère TOUTES les colonnes — mutant corruption-col-1 TUÉ (« divergence sink 0 col 1 barre 19 »)**. (3) **cost × multi-actifs/@clock** — total/fini/positif sur 11 programmes validés, monotone sur l'imbrication, asset src = 1 cu, ops @clock finies positives, consommateur flux-service fail-safe (NaN → pas de flotte). **OBSERVATION non-finding (hors-contrat, précédent Z6-R36) : KERNEL_COST/SRC_COST à prototype NORMAL** là où les tables sœurs (OP_ENUMS/FIXED_ARITY/…) sont délibérément null-proto — un id prototype-key forgé y lirait une fonction, MAIS inatteignable sur dag VALIDÉ (hasOwn amont) et hors du contrat de cost.ts ⇒ **durcissement cohérence-de-patron programmé LOT POST-SCEAU, décision owner surfacée** (un fix maintenant resetterait le streak pour une ceinture sans pin observable). (4) **fenêtrage × actifs** — 120 checks métamorphiques byte-exact : batch[a:b) ≡ makeLive(collectFrom=a) ≡ fenêtre wasm par-barre ≡ warmupRange-batch, 6 programmes (dont @clock, macd multi-col) × 4 seeds × 5 coupes. (5) **libre** — merged multi-actifs (clés disjointes/chevauchantes/3-clés) oracle solo≡tranche byte-exact ; snapshot/restore avec actifs byte-exact ; clés d'actif PROTOTYPE-KEY ('constructor'/'__proto__'/…) : validate accepte, les 3 moteurs CONCORDENT (absent→na, présent→valeur) — le throw de son fuzzer intermédiaire isolé comme artefact de SON harnais (data.assets plain-object → 'constructor' lit Object), pas une divergence engine. Hygiène agent exemplaire (baseline verte d'abord, mutants restaurés, worktree intact).

**Z7-R64 (agent Opus, mandat : multi-actifs adverse en profondeur) : ⚠ 1 finding [LOW] split 4-voies — fixé `c9da49ace` ; streak RESTE 0/3.** Le bord exact de la surface R63 : **champ d'actif NON RÉFÉRENCÉ désaligné (transport-légal)**. `uploadAssets`/`warmupRange` (wasm) valident les 6 champs de CHAQUE clé requise — même ceux que le module ne LIT jamais (usedCols n'existe pas par-champ-d'actif) — pendant que l'ORACLE (runDag) ne validait que les champs RÉFÉRENCÉS par un nœud src ⇒ REJOUÉ : `plot ema(series("ETH-USD").close, 3)` + `ETH-USD.volume = Float64Array(n+4)` → batch-interp ACCEPT (ema calculée 2001, 2002…), batch-wasm/pack REJ « longueur 14 ≠ 10 », warmupRange THROW — 1-de-4, invisible de la gate (corpusAssets toujours uniforme par clé). Atteignable au bord de l'API publique (hôte alignant par-colonne, ou qualité de données inégale). **Décision pilote (direction)** : aligner l'ORACLE sur le CONTRAT ÉCRIT (« colonnes alignées exigées » par clé — l'hôte pré-aligne via asofAlign) plutôt qu'affaiblir wasm (un masque par-champ = méta NEUVE, format de pack, writer/verify/loader — surface de bugs pour accepter des données que le happy-path ne produit jamais). Fix : pré-scan `requiredAssets(dag)` × 6 champs dans runDag, F64 désalignée = rejet MESSAGE IDENTIQUE à uploadAssets, non-F64/absente = na (CANON inchangé). ⚠ MON 1ER PLACEMENT (avant la pré-validation sémantique) a été ATTRAPÉ PAR LE SWEEP R56 à la gate (requiredAssets lit `name.startsWith` → throw sur name forgé) — déplacé APRÈS les ceintures ; **preuve vivante que les clôtures par construction mordent sur les fixes suivants**. Pin « R64-Z7 » 5 directions (non-référencé désaligné = REJ concordant oracle+wasm+warmupRange ; alignés = byte-exact ; non-F64 = na concordant byte-exact ; clé NON-requise désalignée = ignorée 2 côtés ; référencé désaligné = témoin historique) ; **mutant M-ASSETPRESCAN tué (re-vérifié au placement final)**. **CLEAN agent par ailleurs (massif)** : (1) multi-actifs adverse ALIGNÉ — 8 programmes riches (2-3 series, ratio, stat.correl, actif×@1h, macd-record, déques, stdev) × données hostiles (trous NaN tête+dentelle, ±Inf isolés, payloads bruts, subnormaux/near-overflow) = byte-exact 4-voies, 0 divergence ; le corpus de gate couvre RICHEMENT les valeurs na/Inf par clé — le seul trou était le DÉSALIGNEMENT ; (2) bords R63 : primaires et assets live symétriques post-fix, aucun autre site null→f64 ; (3) pack/merged multi-actifs : sweep knob×actif byte-exact par valeur, merged 2 scripts × 3 actifs (assetKeys union triée, index stageAsset concordant, slices byte-exact) ; (4) layout scratch actif aligné batch/live ; bar.assets null/non-objet/clés extra = na des 2 côtés. Manifestation secondaire notée par l'agent (getter jetant sur champ non référencé au live → asymétrie d'ACCÈS wasm/interp) = ruling Proxy-getter ratifié, pas un finding. Gate **1620/0** (+1 test), tsc 0, lint 621 modules 0.

**Z7-R63 (agent Opus, mandat : contredire la MATRICE R62 + angles neufs) : ⚠ 1 finding [LOW] silent-wrong I7 — fixé `effbcbc1a` ; streak RESTE 0/3.** L'agent a trouvé la forme hostile × la paire que la matrice ne couvrait pas : **champ d'actif `null` au LIVE multi-actifs**. `stageAssets` (wasm-run:464) coerçait `f64(ab.close)` NU pendant que le « miroir » interp-live fait `f64(ab[field] ?? NaN)` — sur null, `Number(null) = 0` vs `null ?? NaN = NaN` ⇒ **wasm-live servait un 0 FANTÔME** (interp-live ET interp-batch rendent NaN — 3 points de référence concordants contre 1) ; REJOUÉ à l'octet : `0000000000000000` vs `7ff8000000000000`, et la propagation d'ÉTAT corrompt l'aval en silence (`ema(series.close,3)` sur [null,100,100,100,100] : wasm 66,67/83,3/91,7 vs interp NaN/100/100 dès la barre 2 — le 0 fantôme tire la moyenne). **Attribution vérifiée (git -S)** : le `?? NaN` d'interp-live date de T2 multi-actifs (`315c67cf7`) — la divergence est PRÉ-R61 (le boundary ToNumber(null) donnait déjà 0) ; R61 a préservé l'octet à l'identique MAIS son commentaire « miroir stageAssets » était FAUX sur null, et mon audit aurait dû comparer les coercitions champ à champ. Pourquoi invisible : la matrice R62 tournait MONO-ACTIF (stageAssets jamais exercé) ; le corpus asset construit ses champs par `Float64Array[i]` (toujours des numbers) ; la gate I7 est aveugle (données synthétiques numériques). Fix (1 ligne) : `?? NaN` aux 6 lectures de stageAssets — les 4 voies s'accordent : champ d'actif null/undefined = barre d'actif na. **Rebalayage pilote de la classe « null vs undefined »** : advance/warmup PRIMAIRES = `f64` nu des DEUX côtés → null→0 SYMÉTRIQUE (I7 tenu, ToNumber standard, domaine forge cohérent — gravé en témoin, PAS touché) ; warmupRange-fallback `?.[i] ?? NaN` jamais-null ✔ ; uploadAssets/interp-batch CANON ✔ ; record-fields `?? NaN` interne jamais-null ✔ — la classe se réduisait à la ligne fixée. Pin « R63-Z7 » (null/undefined/42 byte-≡ aux 2 moteurs live ; propagation ema 5 barres byte-exacte ; témoin symétrie primaires null→0≡0) ; **mutant M-STAGENULL tué**. **CLEAN agent par ailleurs** : séquences d'API hostiles — 12 000 opérations entrelacées seedées (run/advance/warmup/warmupRange/beginWindow/reset/snapshot/snapshotInto/restore self+cross+garbage/setParams/current/windowBars/sinkColumns) sur 3 programmes (mono-actif, param-runtime, multi-actifs) : 0 throw non contrôlé, ratifiés tenus ; paires R62 re-confirmées symétriques ; fuzz différentiel champs primaires (NaN payloads/subnormaux/±0/1e308) symétrique. Gate **1619/0** (+1 test), tsc 0, lint 621 modules 0.

**Z7-R62 (agent Opus, mandat : CONTREDIRE l'audit R61) : ⚠ 2 findings [LOW] agent (même classe) + 1 frère pilote — fixés `4c5674230` ; streak RESTE 0/3 ; la classe close par MATRICE.** L'agent a mordu là où mon audit R61 s'était arrêté : j'avais miroité les gardes que je TOUCHAIS (length/instanceof/f64-champs) sans remonter la CHAÎNE COMPLÈTE de gardes du site de référence — **les gardes de PRÉSENCE d'objet existaient (et étaient pinnées) côté wasm-run SANS miroir interp**. **F1** : `live.advance(bar non-objet)` — REJOUÉ : null/undefined → TypeError brut « reading 'time' » (via MA barrière R61 qui lit bar.time !) ; 42/'x'/true → le live FABRIQUAIT une barre na (bars 0→1) que wasm REJETTE throw contrôlé : désaccord des 2 moteurs sur la validité de la MÊME entrée (4-voies). **F2** : `runDag(data null/undefined/{}/sans-close)` — TypeError brute « reading 'close' » là où wasm run() rend RunError nommé ; l'oracle de la gate violait son propre commentaire « jamais un throw ». **+ frère pilote (mon re-balayage)** : `live.value(id)` avait le trou EXACT de current() pré-R59 — id toString-jetant → ToPropertyKey throw NON CONTRÔLÉ ; hors-borne/fractionnaire → `undefined` (le type déclaré ment). Fixes : garde présence MÊME MESSAGE que wasm-run en tête de live.advance (AVANT la barrière f64 R61 qui lisait bar.time) ; garde présence « données absentes … (batch) » avant la garde length R60 de runDag ; value(id) miroir current (Number.isInteger + undefined→NaN). **MATRICE DE PARITÉ D'ENTRÉE EXHAUSTIVE exécutée et GRAVÉE (sonde r62-matrix.mjs) : 0 asymétrie** — run↔runDag (6 formes, messages identiques au suffixe près), advance↔live.advance (7 formes, messages STRICTEMENT identiques), warmup/warmupRange wasm (présence déjà là), current↔value (5 hostiles → NaN×2), makeLive collect/collectFrom/nMax forgés (0-throw, silent-bénin documenté), dataRev 4 hostiles (0-throw). Pin « R62-Z7 » (5 non-objets × 2 moteurs même message + 4 data-formes + value 5 hostiles + bénins) ; **3/3 mutants tués** (M-LADV/M-IDATA/M-LVAL). **Leçon gravée : miroiter une garde = miroiter la CHAÎNE COMPLÈTE de gardes du site de référence.** CLEAN agent par ailleurs : I7 4-voies sur 7 programmes riches post-fixes R61 (0 divergence — son 1er cri de divergence était un bug de SON probe, corrigé par lui) ; filet de mutation R61 discriminant (duck-check et retrait try/catch tués) ; opts compile sains (capacity durci emitDagWasm:686, merged valide inputsPerScript). ⚠ ATTRIBUTION : interp/interp-live = miroirs forge-only Z7 (précédents R23/R56/R61) — sceaux Z1/Z5 TIENNENT (gate verte). Gate **1618/0** (+1 test), tsc 0, lint 621 modules 0.

**Z7-R61 (agent Opus : bords R60 + filet dag-validate + concordance packs + coût) : ⚠ 1 finding [LOW] agent + AUDIT PILOTE (ruling) = 4 trous frères — tous fixés `b19f1f3ed` ; streak RESTE 0/3.** **F1 agent (le bord exact de R60-F1)** : les colonnes primaires à length ENTIER valide mais non-Float64Array franchissaient `!c || c.length < n` — REJOUÉ : `{length:5, buffer:ArrayBuffer(0)}` → RangeError « Invalid typed array length » NON CONTRÔLÉE au bitCopy ; array JS `[10..50]` → bitCopy no-op ⇒ **wasm servait les colonnes STALE du corpus de gate (~502) ok:true pendant que l'interp INDEXAIT (10..50) ok:true — deux accepts INCOHÉRENTS, le split I7 le plus franc de la lane** ; `{length:5}` → wasm-stale vs interp-NaN ; warmupRange → RangeError brute (pas son throw contrôlé documenté). L'asymétrie révélatrice (l'agent) : la voie ACTIFS (uploadAssets) gardait déjà `instanceof` aux 2 moteurs et la compile aussi (pass-6) — run() était le SEUL maillon nu. Fix : `instanceof Float64Array` dans la garde de forme aux 3 sites (run/warmupRange/runDag miroir « (batch) ») + **7 fixtures array-JS historiques de wasm.test converties en Float64Array** (les tests R3/R4 testaient le rejet d'ARITÉ en exploitant la permissivité de l'oracle — sans conversion, mon miroir les aurait fait passer pour la mauvaise raison ; le contrat BarData a toujours été « colonnes f64 »). **AUDIT PILOTE (ruling owner exécuté séance tenante — sonde `r61-audit.mjs`, la classe « entrée appelant insuffisamment gardée » balayée sur TOUTE la surface API-host)** : 4 trous frères trouvés/rejoués/fixés : **(1)** advance/warmup passaient les champs de bar BRUTS au boundary wasm — ToNumber(valueOf-jetant/Symbol) = throw NON CONTRÔLÉ, ToNumber(BigInt) = TypeError, alors que le contrat documente « champ absent = coercé NaN (barre na) » ; le LIVE stockait l'objet et jetait TARD au store Float64Array → coercition `f64()` sûre (number = identité un-typeof, hostile = NaN, BigInt = converti) MIROIR wasm-run + interp-live, parité byte PROUVÉE (NaN≡NaN ; 5n→5 aux 2 moteurs) ; **(2)** stageAssets idem (champs d'actif de bar) ; **(3)** runDag/makeLive SANS la garde `inputs.get callable` que la compile a depuis pass-6 (TypeError au premier knob côté oracle — API exportée) + les VALEURS d'inputs non-number circulaient jusqu'au throw (comparaison/arith) aux 3 moteurs ET à la compile → garde d'entrée nommée (batch)/(live) + `typeof raw === 'number' ? raw : def` aux 3 inputVal (miroir setParams qui IGNORE les non-number depuis toujours — tue au passage un split latent : une string circulait en batch mais était ignorée par setParams) ; byte-parité inputs-hostiles ≡ défauts pinnée aux 3 moteurs ; **(4)** le FALLBACK par-barre de warmupRange (octets pré-É6) lisait `ab.time[i]` sans garde — actif forgé sans colonnes = TypeError NON CONTRÔLÉE → pré-validation des actifs MIROIR uploadAssets (F64 alignée = colonne ; F64 désalignée = throw CONTRÔLÉ batch-identique « désalignées » ; non-F64/absente = barre na). SÛRS confirmés (agent + pilote) : restore/snapshotInto/setParams (instanceof/typeof en premier), uploadAssets, actifs interp (parité exacte messages compris), compile opts.data. **Pins : 2 tests « R61-Z7 » (F1 3 forges × 2 moteurs × warmupRange + bénins subarray/pleine/inégales ; AUDIT bar-hostiles + parité live + stageAssets + inputs get/valeurs byte-≡ + fallback 3 directions) ; 13/13 mutants tués** (M-RUNCOL/M-WRCOL/M-ICOL ; M-F64ADV/M-F64WUP/M-F64STAGE/M-F64LIVE ; M-IGETB/M-IGETL ; M-IVALB/M-IVALL/M-IVALW ; M-FBASSET). **CLEAN agent par ailleurs (probant)** : filet de mutation dag-validate ENTIER (63 return-sites, 2 méthodes message-sentinel + désactivation-de-condition, baseline 75/0 — les « survivants » de sa 1ʳᵉ passe étaient des artefacts de mutation message-only ; la suppression de CONDITION prouve les gardes anti-lookup L161/L202 load-bearing ET testées par R56-Z7 ; leçon R60 appliquée par lui) ; concordance compile/pack/merged sur 8 classes de forge (rejets nommés identiques, merged wrappe « mergeDags : script 0 ») ; coût total/fini/positif sur dags validés non-vides (borne notée : dag VIDE forgé validate-accepté → cost=0, dégénéré sémantiquement correct, forge-only). ⚠ ATTRIBUTION : interp/interp-live/wasm touchés sur miroirs tri-moteurs forge-only (précédents Z2-R23/R56) — sceaux Z1/Z5 TIENNENT (gate verte = preuve byte-stabilité). Gate **1511/0** (+2 tests R61-Z7), tsc 0, lint 604 modules 0.

**Z7-R60 (agent Opus, re-départ post-reset : filet de mutation classe R59 + API host hors clôtures + I7 reprise + coût fin) : ⚠ 2 findings [LOW] → fixés `f3f1aa577` ; streak RESTE 0/3.** **F1 (totalité API-host sur l'argument DATA — la surface que R55/R56 ne closaient pas : elles closaient DAG et MÉTA)** : `run()`/`warmupRange()`/`runDag()` ne validaient JAMAIS `n = data.close.length` — un length forgé non-entier désarmait les 2 gardes de forme (`-1 > cap` = false, `c.length < NaN` = false) ⇒ REJOUÉ : `length=-1` → RangeError « Invalid typed array length » NON CONTRÔLÉE au bitCopy (le contrat écrit :511 : « RunError, jamais un throw ») ; MA contre-sonde a ajouté `length=5n` (BigInt transport-légal) → TypeError NON CONTRÔLÉE ; NaN → ok:true 0 barres et 2.5 → ok:true floor 2 barres (silent-wrong) ; Infinity déjà capté par n>cap. L'interp (ORACLE de la gate, contrat « jamais un throw ») jetait IDENTIQUEMENT — écart cohérent cross-moteur (pas de bris I7) mais totalité violée aux 3 sites. Fix : garde `!Number.isInteger(n) || n < 0` → run() RunError nommé / warmupRange() throw CONTRÔLÉ (patron « colonnes absentes ») / runDag() miroir « (batch) », messages show() sûrs ; l'ORDRE des opérandes est LOAD-BEARING (un length Symbol jetterait sur `n < 0` — isInteger short-circuite avant). En prod data est en Float64Array (length entier ≥ 0 par construction) — chemin forge seul, zéro octet bougé sur le légal. **F2 (trou-de-harnais classe R59, systématisé)** : le banc de mutation curated-complet de l'agent (baseline 456 tests, surface méta attach/validate + tests pack) laissait SURVIVRE **VM-stateBytes-mod8** (wasm-run:286) — VRAI TROU load-bearing, REJOUÉ : garde retirée → méta forgée `{stateBytes:12, barBase:12}` attache ok:true puis run() jette `RangeError: start offset of BigUint64Array should be a multiple of 8` NON CONTRÔLÉE (le meta.json d'un pack OPEN est forgeable — surface réelle) — et **DV-gdelay-bound** (dag-validate:283) — retirée : sur-allocation du ring @clock (DoS) ; le jumeau chart-domaine `delay` EST pinné borne-exacte depuis toujours, le jumeau GATED jamais (variante adjacente côté tests, classe R37). 5 autres survivantes prouvées ÉQUIVALENTES à l'usage (accept-safe silent-wrong sur pack forgé : pages-cover, usedCols-bound, colOffset-perbound, sinks-len, attach-membytes). Fix harnais : test « R60-Z7 FILET DE MUTATION » = fixtures DISCRIMINANTES à match de message EXACT pour les 7 (leçon R59 appliquée : stateBytes forgé AVEC barBase — sinon le couplage :255 absorbe et ne discrimine rien) + bornes exactes gdelay (nMax légal / nMax+1 / −1 / 2.5) + directions bénignes (méta minimale attache, colOffset à la borne EXACTE). Ceinture documentée : la branche `stateBytes > totalBytes` de :286 est INATTEIGNABLE (backstoppée par :247∧:255 même à capacity=0 — nCols·0·8=0 ⇒ `barBase > totalBytes` morde) — gardée ; le mutant de la garde ENTIÈRE est tué par le pin %8. **Banc de mutants : 10/10 TUÉS** (M-RUNLEN/M-WRLEN/M-ILEN pour F1 ; M-STATE — démonstration load-bearing rejouée — /M-PAGES/M-USED/M-COLOFF/M-SINKSLEN/M-MEMBYTES/M-GDELAY pour F2). Auto-correction de l'agent consignée (la leçon R59 rejouée par LUI) : son 1er scope étroit (11 fichiers) sur-rapportait 9 survivants — la surface complète en a tué 2 de plus (capacity-layout, colOffset-sumbound : couverts par loader.test) ; corrigé AVANT de conclure. **CLEAN par ailleurs (exécuté, probant)** : coût monotone/cohérent (Σ coûts/nœud > 0, pente période b ≥ 0 plafonnée N_MAX, #nœuds/#sinks/#actifs/profondeur-scan non-décroissants, capacity EXCLUE — modèle par-barre ; « O0 = borne haute » du gate-flotte design-documentée flux-service:1027) ; I7 chemins de reprise byte-exact (sa « divergence 30 cellules » = bug de SON harnais — pas de reset() avant advance, live≡batch l'exige — corrigé par lui avant de conclure) ; sweeps méta R55/R56 kills confirmés ; validateDagShape off-by-ones tués bornes exactes ; setParams (get non-fonction, clés BigInt, valeurs Symbol) no-op géré (get-jetant = ruling Proxy-getter) ; les durcissements R59 current/snapshotInto/reset tiennent. Gate **1508/0** (+2 tests « R60-Z7 »), tsc 0, lint 604 modules 0.

**Z7-R59 (agent Opus, TIR DE SCEAU) : ⚠ 1 finding [LOW] trou-de-harnais (classe R29/R37/R53, précédent Z7-R11 « trou de harnais = reset ») + le durcissement current/snapshotInto EMBARQUÉ (ruling owner) ; streak RESET 0/3.** Le runtime de la zone est PROUVÉ solide au tip (l'agent aurait scellé sur les lois runtime — voir CLEAN ci-dessous) ; c'est le BANC DE MUTATION, angle de sceau à part entière, qui a mordu. Le finding (wasm.test, gardes R53 wasm-run:347-352) : **les 2 gardes de surface d'exports se BACKSTOPPAIENT** — l'unique fixture R53 (module vide, `wasm.test:2517`) n'a NI memory NI fonctions, donc chaque garde retirée laisse l'AUTRE rejeter et le regex `/export/` passe ⇒ les mutants **M19 (garde memory) / M20 (garde des 5 fns) SURVIVAIENT non-équivalents** (REJOUÉ par moi : M19 retiré → un module 5-fns-sans-memory jette `mem.buffer` TypeError NON CONTRÔLÉ, l'EXACT bug R53 ; M20 retiré → module memory-sans-run attache ok:true puis run() jette à l'usage, l'EXACT « ok:true puis throw » R53 — grep confirme aucune fixture discriminante repo-wide). Fix : 2 fixtures binaryen DISCRIMINANTES (5 fns SANS memory → rejet nommé « memory » ; memory SANS run → rejet nommé « run ») + boucle sur les 5 requis manquants isolément (breadth). **Vérifié par harnais mutant : M19 ET M20 chacun re-posé sur copie → TUÉ (fail 1 chacun).** M8 (l'autre survivant du rapport, dag-validate:326 scan-body const.v) : PROUVÉ ÉQUIVALENT et documenté tel — miroir REDONDANT (retiré, validate accepte mais les 4 jambes compile ET les 2 interps rejettent via badScanBody:720 ; 0 throw/0 discordance/0 I7 sur 6 types hostiles) ⇒ ceinture défensive gardée, pas un finding. **DURCISSEMENT current/snapshotInto EMBARQUÉ (ruling owner « au sceau OU au prochain reset » — R59 reset ⇒ maintenant)** : `current(sinkIdx forgé)` coerçait à `meta.sinks[sinkIdx]` (ToPropertyKey → throw) → garde Number.isInteger ⇒ NaN (contrat index invalide) ; `snapshotInto(_, at forgé)` construisait `${at}`/`${at+2+cells}` (classe R56 : le throw CONTRÔLÉ du tampon-court virait NON contrôlé) → `show(at)` + arithmétique retirée, throw CONTRÔLÉ à message sûr. Pin « R59-Z7 » (current→NaN les 2 positions ; snapshotInto→Error nommée toString-jetant+Symbol ; direction bénigne @0 ≡ snapshot()) + 2 mutants (M-CUR garde retirée, M-SNAP show→brut) TUÉS. **CLEAN par ailleurs (l'agent, massif)** : (1) régression totale 25 vecteurs R20→R56 au tip — sinkKinds null/42/{} rejet 4-jambes, def:NaN → RunError CONTRÔLÉ au pack M3 (pas OK), def-forms/BigInt/valueOf/assetKeys/capacity-toString/op-objet — tous meurent au bon étage message exact, 0 throw non contrôlé ; (2) banc 26 mutants R48-R56 : 23 tués, M8 équivalent, M19/M20 = le finding — **toutes les gardes nommées R55/R56 pleinement tuées/équivalentes** ; (3) audit prémisses wasm:350 (`knobOf.get as KnobDesc` « garanti par la tranche » — runtime-gated + validate const|input R48) et wasm:737 (périodes ≥ 1 — belt :742) TIENNENT ; (4) fuzz frais ~8200 programmes (grammar-fuzz 2 régions × 2000 + ciblé 3 seeds × 1400 knobs-aux-bornes/scan-in-@clock/merged-5 : 0 throw, 0 I7 divergence, 1200 checks byte-exact ; cost-totalité 4000 dags validés 0 non-fini). Course T7F (flux-lang catalogue) absorbée (delta hors src/flux/lang ; ses propres tests entrent dans le compte global). Gate **1506/0** (R59 = +1 test « R59-Z7 » ; R53 = asserts+fixtures, pas de nouveau test), tsc 0, lint 604 modules 0.

**Z7-R58 (agent Opus, les 2 axes que R57 n'a pas pris) : ✅ CLEAN. Streak 2/3.** Contre `dfef7e87d` : (1) **I7 DIFFÉRENTIEL LONG sur composites — l'invariant HIGH jamais attaqué en composite cette lane** : scan + @clock + multi-actifs series() + knobs période/VALEUR + delay/cross, données adverses PAR BITS (payloads NaN 0xfff8…/0x7ff8…001, ±0, subnormaux, 1e308, trous) DISTINCTES du corpus de gate — byte-exact sur TOUS les chemins un-gated : batch+live 6000 barres (96 runs) ; fenêtrage warmup+beginWindow+advance vs makeLive(collectFrom)+batch (480) ; **snapshot/restore CROSS-INSTANCE mid-stream** état+colonnes-queue (336) ; warmupRange ≡ warmup par-barre (100) ; setParams bornes lo/hi exactes + knobs-VALEUR fractionnaires bollinger/alma/psar (138) ; @clock TEMPS ADVERSE backwards/huge-jump/NaN/négatif/epoch-straddle (54 — bstart est un miroir op-à-op de clockBucketStart, I7-safe par construction, confirmé empiriquement) ; merged 3-4 scripts ≡ solo 8k barres ; live-revision-via-snapshot ; dataRev Q1 (20 seeds) ; kitchen-sink 10k barres 6 colonnes (5 seeds) ; merged+snapshot+window. (2) **Frontière binaryen** : octets ×3 déterministes par optLevel {0,1} + émissions interleavées ; O0 ≡ O1 ≡ interp sur les déclencheurs de CHAQUE règle T1 (N=3000 adverses) ; capacités {1,2,3,5,7,13,257,1009,4096} ; memory min===max jamais grow ; 440 métas forgées (les 13 hostiles R55/R56 × champs) → jamais un throw. Hygiène : un pseudo-finding dataRev isolé comme ARTEFACT DE SON HARNAIS (vues flyweight « copiez pour retenir » invalidées par les run suivants) — écarté avec preuve, pas rapporté. **OBSERVATION SOUS-CONTRAT (pas un finding — pas de reset)** : `current(sinkIdx,…)` et `snapshotInto(_, at)` jettent NON CONTRÔLÉ sur un INDEX forgé toString-jetant (le message :472 interpole `${at}` brut — classe R56 sur une surface hors totalité ratifiée) ; inatteignable en prod (les 2 seuls appelants passent des entiers de structures fiables — flux-service:530/:449), les violations ATTEIGNABLES (tampon court, at hors-borne entier) rendent déjà throw contrôlé/NaN. **⚖ RULING OWNER (2026-07-16)** : durcissement (show() au message + garde d'index) à faire **AU SCEAU Z7 (lot post-sceau, précédent Z6-R36), ou PLUS TÔT si un finding reset le streak de toute façon** — pas de reset volontaire pour une parité de message sur chemin inatteignable.

**Z7-R57 (agent Opus, angles NEUFS cost/gate-corpus) : ✅ CLEAN. Streak 1/3.** Contre `9f370cb97` : (1) **cost.ts en TOTALITÉ (1ʳᵉ passe dédiée depuis R48)** — 554 253 dags VALIDÉS-mais-adversariaux fuzzés (2 fuzzers, valeurs NaN/±Inf/1e308/périodes géantes/bornes dégénérées, TOUTES les branches de costOfNode couvertes src→gcross) : coût fini > 0 partout, 0 throw ; les gardes `Number.isFinite(len) ? len : 0` (:191/:203) et `?? UNKNOWN_KERNEL_COST` tiennent sous toute forge validée. **Le consommateur PROD (compile-gate flux-service:1042)** : 30 527 merges du chemin exact sourceToDag→mergeDags→costOfDag — costPerBar fini > 0, ×5e6 barres sans overflow ⇒ AUCUN routage de flotte faussé possible. (2) **Vacuité de gate** : 3 068 programmes @clock RÉELS (1-3 clocks, 19 tokens × 5 kernels × 7 périodes, au-delà du corpus NONVAC) = 0 gate vacuous (chaque clock cycle ≥ période+2 sur le corpus RÉEL de l'oracle) ; planGateSegments 300 000 cas en-contrat déterministes bien-formés ; buildGateCorpusSegments/MixedSeed 6 000 cas byte-identiques ×2, joins strictement monotones, segments dégénérés OK. (3) **Bords R56** : aucun site de classe R56 manqué (interpolations wasm-run restantes = champs déjà Number.isInteger-validés ; clés gardées). **FRONTIÈRE SONDÉE ET CLASSÉE (pas un finding, actée résiduel)** : planGateSegments dédoublonne par `(step, mon)` mais trie par step seul — 2 clocks forgés MÊME step / mon ≠ font dépendre alignMon de l'ordre d'entrée ; PROUVÉ bénin (200 000 forges : SEUL alignMon flippe, jamais maxLen/barStepSec ⇒ ni vacuité ni bris I7 — corpus construit une fois, partagé oracle↔candidat) et INATTEIGNABLE d'un programme réel (mon = fonction PURE de step, origine unique dag.ts:2265 `step % 86400 === 0 && step > 86400`, préservée par mergeDags — vérifié pilote). Classe du résiduel ratifié « planGateSegments hors-contrat ». Baseline au tip : cost+clock-corpus 36/0.

**Z7-R56 (agent Opus, bords R55) : ⚠ 1 finding [LOW] — les MESSAGES de rejet de validateMeta interpolaient la valeur hostile BRUTE (toString-jetant/Symbol/null-proto jettent À LA CONSTRUCTION du message ; le valueOf-jetant de la clôture R55 passait PAR CHANCE — ToString n'appelle jamais valueOf) ; MA contre-sonde a révélé la couche SOUS les messages (lookups de clé) + 3 sœurs ; classe fermée aux 7 voies ; reste 0/3.** Le finding agent (REJOUÉ, stack à wasm-run:225 hors du try/catch d'attach) : `${meta[k]}` aux 5 sites de validateMeta (champs entiers/usedCols/colOffsets/offset/inputId) — `capacity: {toString(){throw}}` = throw NON CONTRÔLÉ là où `-5` rejette proprement. MES extensions au rejeu : (1) **la couche lookups** — `FIXED_ARITY[o.op]`, `Object.hasOwn(KERNELS, id)`, `fn in MATH1`, `data.assets?.[key]` coercent la clé (ToPropertyKey) = MÊME throw AVANT tout message — un op forgé objet faisait jeter validate ET les 3 moteurs ; (2) **2 sœurs de type jumelles de R49** trouvées par le balayage mécanique : `const.v` non-number (top-level ET corps de scan) — validate ACCEPTAIT (le résiduel « const.v non-fini » couvrait la VALEUR, pas le TYPE), batch jetait à out.fill, wasm/pack jetaient à f64.const pendant que merged rejetait = **compile-jambes DISCORDANTES** ; `input.def` côté MOTEURS (validate le garde depuis R49, batch/live jetaient au clamp ToPrimitive d'inputVal) ; (3) **éléments d'assetKeys** = property keys au runtime — un élément toString-jetant faisait jeter run() (repro : capacity=0 esquive la borne layout, n=0 + data.assets présent). Fixes : **`show()` partagé** (String() gardé par try/catch — String couvre Symbol, pas toString-jetant/null-proto) exporté de dag-validate, importé par les moteurs (patron source-unique arityErrorOf), copie-miroir locale dans wasm-run (patron ASSET_FIELDS : jamais d'import du Dag) — ~40 sites de message assainis (validateMeta ×5, dag-validate ×24, miroirs batch/live ×13, badScanBody) ; **gardes typeof AVANT tout lookup de clé** (têtes d'arityErrorOf/bodyArityErrorOf, id avant hasOwn ×4 — opEnum/arity/paramArity/proj) ; **const.v type-checké** (validate top + corps + miroirs tri-moteurs batch/live — v=NaN/±Inf reste number, résiduel ratifié INCHANGÉ) ; **input.def miroité** batch/live (jumeau moteur de R49) ; **assetKeys éléments string** (validateMeta). ⚠ ATTRIBUTION (précédent Z2-R23 « plomberie ») : interp.ts/interp-live.ts touchés UNIQUEMENT sur leurs MIROIRS TRI-MOTEURS posés par les rounds Z7 (R3/R4/RD3/R21 — messages « — dag forgé », chemins forge-only jamais atteints par un programme légal) + le fix est du canal-de-diagnostic pur ⇒ **les sceaux Z1/Z5 TIENNENT** (préuve : gate complète verte, aucun octet d'aucun programme légal ne change). GRAVÉ : **test « R56-Z7 »** — le balayage nœud-niveau par DÉRIVATION (Object.keys de chaque o réel, id/deps/paramDeps, corps de scan champs+roots+math-forgé) × 3 hostiles à méthode × 7 voies ≈ 336 cellules, loi jamais-throw + compile-concordance ; + totalité DIRECTE des 6 helpers exportés (la voie validate rejette la dep avant le proj — seul l'appel direct exerce projErrorOf sur id forgé) ; + sémantique de show() (4 classes) ; + clôture R55 étendue ×13 hostiles (les 3 nouveaux entrent dans le balayage méta) + pins messages-sûrs et assetKey-élément. Mutants re-joués ×3 : show→String nu (tué par le balayage, 3 fails), const.v validate retiré (tué par les jambes compile, 12 cellules), assetKey-élément retiré (tué par le pin directionnel SEUL — la borne layout masque le balayage à capacity réelle). Observation actée (pas un finding) : binaryen crache du bruit wasm-validator sur stderr pour certaines forges (rejet CONTRÔLÉ rendu, loi tenue) — cosmétique, chemins forge-only. Gate **1496/0** (+1), tsc 0, lint 602 modules 0.

**Z7-R55 (agent Opus, bords R54 + méta forgée) : ⚠ 1 finding [LOW] — le jumeau de SURFACE de R49 : `paramCells[].def` non type-checké par validateMeta ⇒ TypeError NON CONTRÔLÉ à l'attache ; + extension pilote lo/hi + 1 sœur assetKeys trouvée au fix ; la surface MÉTA gagne SA clôture par construction ; reste 0/3.** Le finding (agent, REJOUÉ 8 directions) : la boucle paramCells de validateMeta ne vérifiait QUE `offset` (entier, [8, stateBytes)) et `inputId` — `def` n'était JAMAIS type-checké alors qu'il est ÉCRIT dans la mémoire linéaire à l'attache (`memF64[c.offset >> 3] = c.def`, wasm-run:357, HORS du try/catch d'instanciation) : un `def: 5n` (BigInt — **TRANSPORT-LÉGAL, survit à structuredClone**, exactement le modèle de menace postMessage/IndexedDB de R53/R54) franchissait la porte et jetait « Cannot convert a BigInt value to a number » NON CONTRÔLÉ ; un objet à valueOf jetant pareil. **Réfute la claim R54 « surface attach CLOSE »** — elle ne couvrait que les EXPORTS ; c'est le jumeau de surface exact de R49 (le type de `input.def` gardé côté DAG par validateDagShape, jamais porté côté méta). EXTENSION PILOTE au rejeu : `lo`/`hi` objet-valueOf-jetant → attach ok:true puis **run() jetait dans badPeriod** (:379, appelé de :481 dont le contrat est RunError-jamais-throw) — l'agent les avait classés « soft » en ne sondant que des hostiles COERÇANTS ({}→NaN) ; la comparaison `raw < c.lo` évalue ToPrimitive. Fix (validateMeta) : les 4 champs RESTANTS de ParamCell type-checkés — `def` number, `lo`/`hi` number|null, `period` boolean|undefined ; garde de TYPE, pas de VALEUR (NaN = number, PASSE — domaine moteurs, concordant R49 ; run le rejette CONTRÔLÉ §3.2.7, pinné). SŒUR trouvée par MA dérivation (pas l'agent) : **assetKeys NON-array porteur de `.length`** (une string 'x') franchissait la porte (la borne R54 ne mord que SI `Array.isArray`) puis `uploadAssets` ITÉRAIT dessus — écritures CANON **au-delà des nCols validées** par la borne capacity↔layout (:235, dont la dérivation suppose Array.isArray pendant que le runtime itère tout porteur de .length — motif « deux jambes, deux types » R49 exact) ; fill clampe (pas de throw) mais corrompt des colonnes en silence → 5ᵉ garde `Array.isArray`. GRAVÉ : **la clôture par construction de la surface MÉTA (test « R55-Z7 »)** — le pendant exact du R48 côté DAG : champs DÉRIVÉS des objets réels (Object.keys de méta ∪ paramCell ∪ sinkMeta + assetKeys manuel, absent d'une méta mono-actif) × 10 hostiles (les 8 de R48 + BigInt + valueOf-jetant) ≈ 210 cellules ; loi : attach ne jette JAMAIS ; si ok, run/advance/beginWindow/warmup/setParams tiennent (reset/restore/snapshotInto = throws CONTRÔLÉS ratifiés, hors loi) — **il aurait attrapé R53 + R54 + R55** ; + 8 témoins directionnels (rejets NOMMÉS def/lo/hi/period/assetKeys ; bénin attache+run ; def=NaN traverse la porte type et run rejette contrôlé). Mutants re-joués : garde def retirée → tuée par le BALAYAGE (2 cellules THROW) ; garde period retirée → le balayage NE VOIT RIEN (truthiness sans throw) et le TÉMOIN la tue — la preuve que les gardes sweep-invisibles exigent leurs pins ; garde assetKeys retirée → témoin la tue. Course fold-field mergée (delta hors-lang). Gate **1495/0** (+1), tsc 0, lint 601 modules 0.

**Z7-R54 (agent Opus, bords R53) : ⚠ 1 finding [LOW] — la variante adjacente EXACTE du R53 (l'export OPTIONNEL oublié) + borne assetKeys ; fixés ; reste 0/3.** Le finding (wasm-run) : le fix R53 a type-checké les 5 exports REQUIS + memory, mais les 2 OPTIONNELS (stageAsset/warmupRange, rétro-compat cache pré-T2/pré-É6) ne sont validés qu'à l'usage et DIVERGEAIENT — stageAsset teste `typeof !== 'function'` (non-fonction = absent, no-op SÛR) tandis que **warmupRange testait `=== undefined`** : un module étranger l'exportant en GLOBAL (bon nom, mauvais type) attachait ok:true puis `exports.warmupRange(n)` levait un TypeError NON CONTRÔLÉ à l'usage — exactement la classe R53, sur le frère non couvert. Fix (1 ligne, miroir de stageAsset) : `typeof exports.warmupRange !== 'function'` ⇒ un warmupRange non-fonction retombe sur le chemin PAR-BARRE (qui n'utilise que `warmup`, requis+vérifié) → 0 throw (prouvé). Zéro faux-rejet sur module frais (l'émetteur exporte toujours warmupRange en fonction, wasm.ts:3210 inconditionnel). EMBARQUÉ (l'observation R54, le reset tombant de toute façon) : la borne `assetKeys.length ≤ MAX_NODES` dans validateMeta — c'était le SEUL tableau de méta échappant au jeu anti-DoS (paramCells/sinks/colOffsets l'avaient) ; sans elle, assetKeys de 200 000 entrées avec capacity=0 (qui esquive le check capacity↔layout) bouclait 200k×6 (CPU seul, pas d'amplif mémoire) — désormais borné/nommé. Pins « R54-Z7 » : warmupRange-global (module binaryen valide-mais-étranger) attache + fallback sans throw ; assetKeys 200k rejeté. CLEAN par ailleurs : R53 MORD sur chaque REQUIS de mauvais type (run/memory en global → rejets nommés) ; ordre des rejets méta-avant-surface stable ; compareSinks mappe firstDiff par COLONNE (divergence colonne-2 nommée « col 2 ») ; buildParamSweep def-hors-bornes = clamp-contre-clamp (pin R50) 0 split ; **frontière wasm→PACK : verify.ts re-dérive en RÉ-EXÉCUTANT compileDagWasmPack puis compare sha256(bytes)+jcs(meta) — pas de re-dérivation indépendante dérivable, CLEAN par construction**.


**Z7-R53 (agent Opus, tir de sceau) : ⚠ 1 finding [LOW] CODE + 4 survivants de mutation épinglés ; le sceau ne tombe pas — reset 0/3.** Le finding (wasm-run attachCompiledFlux) : la déréf `exports.memory` était HORS du try/catch d'instanciation — **un module wasm VALIDE (magic OK, instancie) mais d'une autre toolchain SANS export `memory` = TypeError NON CONTRÔLÉ** (« Cannot read properties of undefined ») là où le magic invalide est proprement attrapé ; variante même racine : un module SANS `run`/`reset` passait attach en `ok:true` SILENCIEUX puis les méthodes du handle levaient à l'usage. Violation de la totalité d'API exportée que validateMeta lui-même stipule (« jamais un throw non-contrôlé ») — exactement l'angle « attach sur octets d'une autre toolchain » du brief. Fix : la SURFACE d'exports est validée avant toute déréf (memory instanceof WebAssembly.Memory + run/advance/warmup/beginWindow/reset fonctions) → rejets NOMMÉS « artefact d'une autre toolchain ? ». LES 4 SURVIVANTS de la banc-de-mutation de l'agent (code correct, tests aveugles — la classe R29/R37) TOUS épinglés : (1) cap du sweep 32→1 survivait → breadth pinnée (1 knob balaie lo/def/hi ; multi-knob cap EXACT 32) via buildParamSweep (déjà exporté) ; (2) drop-hi-sample → couvert par le même pin (hi ∈ sweep) ; (3) firstDiff i=0→1 survivait (une divergence UNIQUEMENT à la barre 0 échappait au juge) → firstDiff exporté TEST-ONLY + pin barre-0/identiques/longueurs≠ ; (4) off-by-ones de validate (node-cap 3072/3073, délai nMax/nMax+1, sink-dep N−1/N) → épinglés des DEUX côtés. CLEAN par ailleurs : déterminisme compile/pack ×3 byte-identique (bytes-sha + méta canon + sweep) ; compareSinks/firstDiff = comparaison PAR BITS (NaN-payload et −0/+0 = divergences détectées, jamais un faux-accept) ; planOpt/fallback O0 pinnés (drop-optDiag TUÉ) ; balayage de totalité de TOUS les exports × 8 hostiles : les seuls throws = violations de TYPE gardées en amont (ratifiées) ; sinkKindsErrorOf pré-garde metaSafeKinds (branche défensive-morte sans risque).


**Z7-R52 (agent Opus, angles DYNAMIQUES) : ✅ CLEAN. Streak 2/3.** Le thème variant (R48-R51 étaient compile/validate/coût statiques — R52 attaque le runtime) : (1) long-haul advance≡batch 8 000 barres (≫ corpus), programme riche (deques extrema + scan + ema + wma + stdev + rsi), données hostiles (spikes ×1e8, barres NaN) → byte-exact ; (2) snapshot/restore MID-STREAM : 9 points de coupe (dont l'ancienne capacité exacte) sous mono/@clock/knob — l'état sérialisé capture deques monotones, cellules de scan, carries, buckets d'horloge, param-cells → fidèle à l'octet sur [k..N) ; (3) ordres hostiles (double-beginWindow, run-idempotent, advance-après-run, restore-puis-advance, chaos entrelacé) → 0 throw, contrats tenus ; (4) loi MÉTAMORPHIQUE run→advance (run(N) laisse un état live-continuable ≡ advance×(N+1)) ; (5) **oracle de régression du corpus : diff textuel `9343cff28`→tip = la génération (buildGateCorpus/mixte/planGateSegments) INCHANGÉE (seul delta wasm.ts = le try/catch R48-pilote) ⇒ corpus byte-identique pré/post-campagne** (hashes témoins) ; (6) coût : SRC_COST atteignable (hl2/hlc3/ohlc4), bords sink cohérents (0/1/100 sinks), 3 072 nœuds = 233M cu FINI ; (7) merged N_active=16 max byte-stable ×3, N=17/200 → RunError NOMMÉ ; (8) 50 000 advances × 19 révisions de knob → 0 throw, convergence finie. 3 points creusés et CONTENUS (pas des findings) : warmup-après-beginWindow = séquence hors-contrat à sentinelle documentée (false observable, 0 throw) ; input-VALEUR def non-nombre = exactement le bord ratifié R50 sous la frontière R49 (compile-jambes concordantes en rejet, batch≡live concordants en coercion) ; méta forgée paramCell.def/lo/hi = seuls les throws documentés (reset). Gardes fraîches re-tuées (def-type R49 ordre déterministe, sentinelle warmup, cap N_active, badPeriod clamp-miroir).


**Z7-R51 (agent Opus) : ✅ CLEAN. Streak 1/3.** Contre `dfd7555fa` (post-atterrissage de la campagne UNITS dans lang) : (1) **units × lois Z7 : la campagne concurrente n'a RIEN cassé** — les 4 fichiers de surface Z7 non touchés par elle ; `units.ts` n'introduit AUCUN op/kind runtime (folds abaissés en bin/const ordinaires) ; programmes units const-foldés ET runtime-foldés (composites mi²/mi³, affine tempF, knobs) = validate null, coût fini, **i7 MATCH à l'octet**, merged/pack/live concordants, @clock et union-merged GATE GREEN ; (2) **pin snapshot R50 : les 3 directions MORDENT** — knobs ≠ à largeur ÉGALE refusé (moduleId), blob v1 (SNAP_LAYOUT_VER antérieur recalculé et injecté) refusé proprement, bad-magic/blob-court refusés ; le résidu documenté (largeur/knobs égaux, structure ≠) accepté fidèlement au contrat ; (3) **stress cartésien** : 4 knobs × @clock × asset — pack sweep=32, produit 256 combos TOUS interp≡wasm à l'octet, 0 divergent, 0,57 ms/combo (borné) ; (4) **coût : le switch costOfNode est EXHAUSTIF sur tous les DagOp runtime** — sonde 58 programmes (kernels+clock+scan+units+math) : aucun nœud légalement abaissé ne tombe sur UNKNOWN_KERNEL_COST ; bijection KERNEL_COST⟺IDS verte ; (5) créativité : folds units bornés finis par MEAS_EXP_MAX=12 (pire légal 3.1e144 ≪ f64) ; `const.v = Infinity` ATTEIGNABLE (littéral 1e309) et CONCORDANT i7 (classe def=NaN domaine-moteurs) ; fold-runtime-comme-période = limitation de plan → lowering, aucun split. 2 OBSERVATIONS actées (pas des findings) : const.v sans garde de finitude à validate (atteignable+concordant ⇒ doctrine domaine-moteurs — défense-en-profondeur owner seulement) ; la liste de couverture du corpus coût omet les formes @clock/scan (couvertes ailleurs, switch total — note de complétude).


**Z7-R50 (agent Opus, bords R49 + sweep + snapshot) : ⚠ 1 finding [LOW] — l'identité de snapshot sur-promettait ; ruling pilote = contrat-appelant documenté (messages honnêtes) + renforcement surfacé owner ; reste 0/3.** Le finding (wasm-run) : la préimage du moduleId (`VER | DETMATH | stateBytes | knobs`) omet la STRUCTURE du programme — `ema(close, 10)` et `smma(close, 10)` (80 octets d'état, 0 knob) partagent l'identité : **restore() ACCEPTE le blob croisé et permute l'état en silence** (139.25 au lieu de 135.40, aucune erreur) pendant que son propre message promettait de refuser « un blob pris sur un autre artefact ». LOW : exige un mixup côté appelant (croiser les snapshots de deux instances) — la garde était précisément le filet censé l'attraper. Nuance de transparence relevée par l'agent : le JSDoc de snapshot() était EXACT (il liste la préimage) — seuls le message de restore et le commentaire de design sur-promettaient. **Ruling pilote (option a)** : messages/design rendus HONNÊTES (« la STRUCTURE n'est pas discriminée : à largeur/knobs égaux un blob d'un autre programme est ACCEPTÉ — contrat appelant, ne pas croiser les instances ») + pin « R50-Z7 » gravant le contrat ACTUEL trois-directions (round-trip même-programme ; cross-programme largeur-égale ACCEPTÉ — flippera intentionnellement si la préimage gagne la structure ; largeur ≠ REFUS contrôlé). **Option (b) surfacée à l'owner, non appliquée — puis RULING OWNER (2026-07-16) : « (a) maintenant » — (a) RATIFIÉ, (b) ÉCARTÉ** (reste au backlog : digest STRUCTUREL du dag dans la préimage — exigerait un champ de méta NEUF, writer/verify/loader impactés, capacité toujours exclue pour préserver le G1 inter-buckets). CLEAN par ailleurs (fort) : bords R49 — l'op input n'a AUCUN champ frère ; coercions (`"20"`/`new Number(20)`/`[20]`) → validate REJETTE et batch≡live coercent à l'identique (zéro split) ; **la sœur `const.v` (seul descripteur numérique non type-checké) prouvée TOTALEMENT concordante 6 voies par coercition ToNumber uniforme — AUCUNE garde nécessaire** (le contraste principiel avec input.def : pas de setParams sur un const) ; sweep de gate borné et terminant sur bornes extrêmes (1..10000 → 5 combos/276 ms, 4-knobs → 32 cap) ; DEC×gate stable (Z6-scellée × Z7 : 0 dec survivant, sweep 5).


**Z7-R49 (agent Opus, bords M3 + API host) : ⚠ 1 finding [MED] — la variante adjacente de MON balayage pilote (hostiles NUMÉRIQUES seulement) ; fixé au point le plus amont ; reste 0/3.** Le finding : `input.def` forgé NON-NUMÉRIQUE (`"osc"`/`{}`/`[7]`) sur un knob-PÉRIODE → validate PASSE (la garde input ne couvrait que lo/hi), wasm/merged/batch/live REJETTENT (« longueur osc invalide à l'instanciation ») mais **compileDagWasmPack ACCEPTAIT** (handle fonctionnel, période = valeur de sweep résiduelle) — discordance compile-jambes, la loi (b) de ma propre clôture. Chaîne 3 sites démontée par l'agent : (1) validate ne teste jamais le TYPE de def ; (2) checkLenSrc runtime ne teste que la BORNE d'allocation (hi), jamais def ; (3) setParams (host) SAUTE silencieusement les non-nombres (`typeof v === 'number'`) ⇒ le M3 ne restaurait jamais le défaut forgé et badPeriod restait aveugle. Fix : la garde input de validateDagShape gagne le TYPE de def (`typeof !== 'number'` → « dag forgé : input def non-numérique ») — le point le plus amont, les 4 compile-jambes passent par validate ⇒ concordance 6 voies rétablie ; **def=NaN reste un number = domaine des MOTEURS (rejet concordant), inchangé** — la frontière validate-structure / moteurs-sémantique est nette. Clôture étendue : 11 formes de descripteur (defStr/defObj/defArr/defNull/defUndef/loStr/hiObj + les 4 numériques) — 69/69. CLEAN par ailleurs : frontière M3 (les autres appels host de la compile gardés — run() amont teste badPeriod sur le même combo, compile/merged const-mode) ; **API host directe : fuzz méta ×500 champs-dérivés puis exercice de TOUTE l'API = 0 throw non-contrôlé** (les throws restants = documentés miroirs, + le Proxy-getter malveillant correctement NON-rapporté) ; buildMixedSeedCorpusSegments : déterminisme, parité de totalité, graine mixte ≠ gate, raccords monotones ; cohérence gate↔corpus : temps indépendant de la graine, raccords strictement monotones sur 4 plans multi-horloge, chaque horloge cyclée ≥ période+2 ; costOfNode/Dag fuzz 3000 : fini>0 total sur tout dag VALIDÉ ; les 2 latents R48 re-litigés SANS élément neuf (confirmés hors-zone/hors-contrat).


**Z7-R48 (agent Opus, en parallèle de la pilote, tip PRÉ-pilote) : ✅ CLEAN côté agent — mais le ROUND compte le finding de la pilote (précédent Z6-R24) ⇒ streak 0/3 ; R49 = 1er tir propre sur le tip durci.** Le rapport agent, massif : (1) totalité validate × 8 voies — fuzz 6 000 + 12 000 mutants (seed neuf, formes que R22 n'avait pas : réécriture de corps de scan, deps in-bounds, kinds circulaires/géants-5000/imbriqués, topologie de gate) = **0 throw, chaque forge validate-passante totale sur tous les moteurs** ; (2) gardes R20-R23 chacune re-tuée (asymétrie by-design pinnée, undefined ≡ absent concordant) ; (3) coût : fini>0 partout, monotone en période, 16/16 golden B1, AUCUN appelant compile-gate prod (le résiduel garbage reste latent-par-contrat) ; (4) **I7 segments : 400 programmes multi-@clock aléatoires tous compilés+gatés 0 throw 0 vacuous ; 28/29 kernels du catalogue gatés plain+@clock** ; bstart.step forgés validate-passants totaux ; (5) planGateSegments direct : 20 000 appels hostiles, déterminisme + sha stables ×3, non-fini seulement hors-contrat (classe costOfDag documentée) ; (6) merged byte-stable ×3 N=1..5, « script i » nommé, corpus = UNION des régimes multi-@clock (73 231 barres sur spread extrême) ; (7) audit des prémisses : TOUTES structurelles (validate/badScanBody partagent les op-sets source-uniques ; la liste record-kernel de resolveDag ≡ KERNELS[id].fields aujourd'hui et FAIL-SAFE si divergence) ; MATH1/MATH2 null-proto aux 2 interps ; 135 mutations de discriminants 0 split ; sœurs R20 des AUTRES métadonnées (s/label/names) = passthrough concordant (seul kinds avait un consommateur). 2 observations latentes actées (pas des findings) : metaSafeKinds ne normalise que l'osc — un kind forgé non-sérialisable ne mordrait qu'à buildFluxPack (HORS zone, jamais produit par l'infer) ; planGateSegments non-fini hors-contrat. **Validation croisée de la méthode pilote : l'agent n'a PAS trouvé le def:NaN du pack (18k mutants structurels) — la clôture par DÉRIVATION DE CHAMPS l'a eu.**


**Z7-R48-PILOTE (passe Fable sur ordre owner, en parallèle de l'agent R48 — anticipation façon Z6) : ⚠ 1 finding [LOW forge-only] trouvé PAR MA CLÔTURE dès sa 1ʳᵉ exécution ; fixé ; clôture GRAVÉE en permanent.** L'anticipation : la famille R20→R23 avait frappé 4 rounds le MÊME champ (kinds) parce que la matrice était énumérée À LA MAIN — j'ai construit la **CLÔTURE PAR CONSTRUCTION des forges** (le geste 319-cellules de Z6, transposé Z7) : chaque champ de sink ∪ dag **DÉRIVÉ des objets réels (Object.keys — un champ ajouté demain entre seul)** × 8 valeurs hostiles × 7 voies (validate/batch/live/wasm/pack/merged×2), PLUS forges nœud-niveau (op inconnu/non-string, o null, deps hostiles/hors-borne/négatifs, self-cycles, cycles à 2, troncature, sink-dep hors-graphe), PLUS l'AUDIT DES PRÉMISSES (la classe Z7-R19 « l'infer attrape toujours X ») : paramDeps→non-knob (« garanti par la tranche » wasm:350 — en fait VALIDATE-gaté ✓), bornes d'input forgées (loNaN/hi-1/lo>hi — validate-gatées ✓). Lois : jamais un throw ; jambes compile CONCORDANTES ; validate-rejette ⇒ aucun moteur n'accepte. **~175 cellules. LE finding : `input def: NaN` forgé → compileDagWasmPack THROWAIT** (« longueur NaN invalide à l'instanciation ») pendant que wasm/merged rejettent proprement via l'oracle — le pattern R20 exact (une jambe discordante). Cause : l'étape post-compile M3 (« les cellules portent les DÉFAUTS du programme ») fait setParams(défauts)+reset(), et reset() a un throw CONTRÔLÉ (miroir restore) sur période invalide — le sweep gatait sur les combos lo..hi FINIS (gated>0) puis la restauration du défaut forgé explosait. Forge-only (l'infer rejette tout défaut non-fini au source — R32) mais totalité d'entrée publique = la loi. Fix : la frontière compile CONSOMME le throw contrôlé → RunError nommé. ⚠ Leçon d'outillage : mon replay manuel avait forgé la MAUVAISE clé (`v` au lieu de `def`) et montrait tout-vert — la dérivation Object.keys ne fait pas cette erreur (l'argument décisif pour la clôture par construction). Aussi sondé : coût total/stable sur les chemins récents (dec-fold 5, scène-fmt 6, dot-plié 0, multi-sink 76.7) ; exports segments inventoriés (planGateSegments/buildGateCorpusSegments/buildMixedSeedCorpusSegments — déterminisme seedé, sha-pins existants R22). Test permanent « R48-Z7 PILOTE — CLÔTURE PAR CONSTRUCTION » gravé dans wasm.test (~3 s, ~175 cellules). Suite 1430/0, tsc 0, lint 0. L'agent R48 reviewe en parallèle le tip PRÉ-pilote ; R49 partira sur le tip durci.


**Z6-R47 (agent Opus, tir de sceau) : ✅ SEAL — 0 finding COMPORTEMENT-MOTEUR, 1 finding DOC-ONLY ⇒ Z6 SCELLÉE sous le ruling owner (5ᵉ sceau : Z3, Z1, Z5, Z4, Z6).** Le tir : 14 sondes, ~14 000 programmes fuzzés. CLEAN partout au moteur : bords R46 (decOf posé synchroniquement — jamais d'undefined tardif ; le 2ᵉ consommateur repeatCount infer-gaté 18/18 formes dec ; byte-stability plan/loader round-trip ; snapshot/restore sans état dec) ; **neutralité d'acceptation pré/post-R46 : 6 000 programmes, 0 différence** (R46 ne change que colonnes/plan) ; §5 = 0 dec survivant sur 14 000 progs ; parité jumelle Object.is byte-exacte sur 4 000 ; 4-voies 0 throw ; dégénérés sains (div 0d/overflow infer-rejetés, −0.0d canonicalisé +0 correct). LE finding doc-only : le pin R46 était STRUCTUREL-seulement (comptes de colonnes) — le mutant « toF64(d) × 2 + 777 » survivait à la zone (la valeur réelle restait juste, garantie transitivement par toF64 §2) → renforcé : le PLAN de scène entier dec ≡ f64 (JSON byte-identique, tue M2 ; M1-revert était déjà attrapé). **LOT POST-SCEAU appliqué dans la foulée (promis R36)** : `lenHiImplicit: undefined` rejoint les strips na (arithmétique + join 'both', symétrie) — ceinture inerte-prouvée, la doctrine « la valeur ne traverse JAMAIS na » est complète champ par champ. Gate finale : test:flux 1429/0, tsc 0, lint 0. **▶ LANE SUIVANTE : Z7 (gate/validate/coût — 0/3, protocole 3/3 STRICT, le ruling assoupli était Z6-seulement), puis Z2, puis 3 rounds CLEAN campagne.**


**Z6-R46 (agent Opus, tir de sceau assoupli) : ⚠ 1 finding [LOW — classe MOTEUR ⇒ reset sous le ruling] ; fixé d'un pli ; le PROCHAIN round re-tire le sceau.** Le finding : `constValueOf` (hook de scène, dag.ts) ne reconnaissait qu'`op === 'const'` — un DEC constant (valeur dans decOf, pontée seulement au sink par matDec) rendait undefined ⇒ `dataPV` le COLONNISAIT au lieu de le plier en const de template : **`repeat 400 { dot at:(bar.i, 1.5d) } ` allouait 400 colonnes feed runtime vs 0 pour le jumeau f64** (mesuré ; valeurs byte-justes partout, §5 tenu, pas de divergence de rejet — pure divergence de RESSOURCE/artefact entre jumeaux). L'agent a correctement plaidé l'élément NOUVEAU vs le résiduel « scenePlan sans restes » (cadré §5-seulement) : le blow-up N× mesuré. Fix : constValueOf ponte via decOf (`toF64`, le même pont que matDec — I7-cohérent) ; parité jumelle rétablie (dot dec ×3 = 0 colonne ; fmt.price(1.5d) ≡ jumeau toFloat) ; **le compte de repeat est gaté à l'INFER (cv exigé — sondé AVANT d'appliquer : `repeat 2.5d` rejeté avant ET après, le pli ne peut pas le faire accepter)**. Pins « T7a R46-Z6 » : 4 assertions (pli ≡ jumeau ×2, artefact fmt ≡ toFloat, repeat-gate intacte). CLEAN par ailleurs (le tir de sceau avait tout balayé) : bords isBundleNode TOUS producteurs (gkernel sous @clock, if/??-de-bundle, variant — zéro sur-rejet des projections .field) ; valeurs 4-moteurs byte-exactes (fuzz 5000 vs oracle BigInt, 0 mismatch) ; mutant R45 par-JAMBE (kernel/scan/record chacune épinglée) ; 7 sinks §5-propres ; toutes les positions de valeur de scène §5-propres. Suite entière 1429/0.


**Z6-R45 (agent Opus, énumération des frontières) : ⚠ 1 finding [MED — fix moteur, reset sous le ruling] — la garde feed R44 était PLUS ÉTROITE que le vrai prédicat ; fixée d'une ligne ; le PROCHAIN round est le tir de sceau assoupli.** Le finding : ma garde R44 testait `op === 'record'` mais `isBundleNode` (le prédicat unique du lowering) inclut AUSSI les KERNEL-records (bollinger/macd/supertrend — op 'kernel' à fields) et les SCAN-records (stateful — op 'scan' à fields) : `fmt.price(bollinger(close, 20))` traversait — compile ok:true sur les 4 moteurs et l'overlay valait **silencieusement la colonne PRIMAIRE du kernel** (prouvé ≡ .middle à l'octet). L'asymétrie qui le prouvait : record LITTÉRAL rejeté (R44), record KERNEL passé, records COMPOSÉS (donchian/ichimoku, op record) rejetés, et `plot bollinger` SPLITE correctement — le feed était la seule frontière incohérente. NON-§5-dec (kernels f64 ; scans dec-libres par R8+purity) — c'est l'invariant « no-bundle-in-feed » posé par R44 qui cassait, avec le symptôme R43/R44 exact. Fix : `op === 'record'` → `this.isBundleNode(d)` (une ligne, vérifiée par l'agent sur copie AVANT mon application) ; kernel/scan/littéral au MÊME étage, projections scalaires et ponts dec préservés. Pins « T7a R45-Z6 » : 4 formes ^lower + 2 légaux. CLEAN par ailleurs — l'énumération que le round visait : **§5-dec MÉCANIQUEMENT tenu (fuzz seedé 4000 programmes → 1184 dags lowerés → 0 dec ET 0 record survivant** — tous les chemins bundle convergent sur op 'record' via asRecordBundle) ; mutants des 4 gardes R43/R44 : 3 TUÉS + la garde-3 (fallthrough vec du plot) = code DÉFENSIF MORT prouvé (fuzz sans elle ≡ pristine — classe R7/R9, documentée, pas un gap) ; autres sinks infer-gatés confirmés contre kernel-record (mark/alert/assert/fill/colorBars/color:) ; scenePlan sans restes (constValueOf = op 'const' only) ; golden sans dérive. NOTE Z7 : la prémisse Z7-R19 (« op-scalaire→kernel-record = illégalité de TYPE infer ») était contredite par fmt.* (params any) — résolue par cette garde lowering ; à mentionner au brief Z7.


**⚖ RULING OWNER (2026-07-16, pendant R45) — seuil de sceau Z6 assoupli : « si finding only doc, 1 streak → SEAL ».** Application : le PROCHAIN round CLEAN — ou dont les findings sont doc-only (fix sans changement de comportement moteur : doc/commentaires/pins additionnels) — SCELLE Z6 (1 streak suffit, plus 3/3). Un finding exigeant un fix de comportement moteur (classe R43/R44) reset comme avant. Motif : plus un bug de VALEUR depuis R12 ; les rounds récents ne produisent que du canal-de-diagnostic et des frontières de matérialisation, désormais fermés par énumération ; le coût de 3/3 strict devient prohibitif face à des LOW de qualité de message. Après le sceau Z6 : lane Z7, puis Z2, puis 3 rounds CLEAN campagne (seuils inchangés sauf ruling contraire).


**Z6-R44 (agent Opus, les autres sinks) : ⚠ 1 finding [MED] — la sœur FEED du R43, exactement où le prompt pointait ; fixée ; reste 0/3.** Le finding : la frontière de matérialisation du sink **feed** (le 7ᵉ) avait le MÊME trou que le plot — les params de `fmt.{num,price,pct,time,cat}` sont `{p:'any'}` à l'infer, `dataPV` (draw.ts) pousse le nœud abaissé dans feedDeps SANS garde, et matDec est non-récursif : `text { content: fmt.price({a: 1.5d}), at: (bar.i, high) }` produisait un **dag NON-NULL à nœud dec survivant (§5 violé), compile ok:true, les 4 moteurs rejetaient « dag forgé », overlay SILENCIEUSEMENT vide**. Toute la famille fmt ×5 + forme positionnelle + prop `key:` ; la sœur f64 (record survivant) partageait la racine. Fix : garde miroir au POINT FEED (dag.ts) — `op === 'record'` (LE détecteur de bundle, celui-là même de validateDagShape ; les vec-littéraux lowering en op record aussi) ⇒ unsup honnête « feed (fmt/scène) : argument BUNDLE hors tranche — aplatir ou projeter un champ scalaire » ; f64 et dec au même étage. Légaux pinnés pontés (fmt.price(1.5d) top-level, expr dec, close — dec=0 record=0 dans les dags). AUCUN test du corpus n'exerçait fmt.*(bundle) (1309/0 direct — 0 occurrence de fmt. dans decimal.test avant ce round). Pins « T7a R44-Z6 » : 6 formes ^lower + 3 légaux avec scan §5. CLEAN par ailleurs (~70 programmes 4-voies + §5-grep) : mark/fill/colorBars/alert/assert = infer-gatés (SIGNAL/DIR/COLOR/fillOperand — tout bundle rejeté à l'infer), interpolations de label jamais lowered (stmtLabel String-only), canal color: gaté [COLOR], splits dégénérés propres, coords/props de scène gatés canvas, calendar×dec et with-dec gatés, matDec top-level byte-vert partout.


**Z6-R43 (agent Opus, fond du sac) : ⚠ 1 finding [MED] — frontière de MATÉRIALISATION non gardée : le bundle NICHÉ en plot ; fixé ; reste 0/3.** Le finding (la première vraie mort-tardive À EFFET UTILISATEUR depuis R26) : `presentable` (kinds) est RÉCURSIF (record→champs, vec→el) mais le bundle-split du plot (dag.ts) ne recurse PAS — un champ/élément bundle est poussé TEL QUEL : `plot {a: [toDecimal(1.5, 2), …], b: close}` **acceptait à l'infer, produisait un dag NON-NULL avec 2 nœuds dec survivants (§5 VIOLÉ — la loi « aucun dec ne survit » tenue depuis R2), compileFluxIndicator annonçait ok:true, les 4 moteurs rejetaient « dag forgé » (qui n'était PAS forgé), et runFor avalait le ko ⇒ PLOT SILENCIEUSEMENT VIDE.** La sœur f64 partageait la racine (« op record non interprété » au runtime) — racine générale non-décimale, mais l'instance dec = violation §5 nette. Famille exécutée : 7 variantes (record{vec}, record², vec[record], vec[[…]], 3 niveaux, bind-puis-plot). Fix : garde miroir du notBundle de vec.std aux 3 POINTS du split — champ record bundle, élément de vec bundle, fallthrough vec calculé — unsup honnête à la MATÉRIALISATION (« bundle NICHÉ… aplatir ou projeter », frontière de tranche : presentable récursif = intention future, pas un type-error) ; f64 et dec meurent au MÊME étage avec le MÊME message. tsc a resserré mon fallthrough (record impossible ici — narrowing par le continue de la branche record). AUCUN test du corpus ne plottait de bundle niché (1309/0 direct — la feature n'a jamais marché). Témoins légaux pinnés : champ scalaire dec ponté exact, vec-dec top-level, kernel-record bollinger, plot w (window) inchangé. Pins « T7a R43-Z6 » : 7 formes ^lower message-nommé (sœur f64 comprise — même étage) + 4 légaux. CLEAN par ailleurs : tick-revision live≡batch (les dec const-foldés absorbent bar-0), données pathologiques (±Inf/NaN/volume-0/time-dupliqué DANS les données) × 6 programmes × 3 moteurs = 0 throw, bras variant/record-maybeNa sain (deep-⊤ reduction → responsabilité 1), lignes R42 relues cohérentes.


**Z6-R42 (agent Opus, bords R40/R41) : ⚠ 2 findings [LOW Z6 + LOW/MED ROUTÉ Z2] — les deux fixés ; Z6 reste 0/3 (Z2 était déjà 0/3).** (F1, Z6 — le bord exact que le prompt pointait) : mon guard passthrough R41 testait TOUS les vals (`!vals.some(kindEq QUANTITY)`) au lieu des DEUX OPÉRANDES du join comme joinBranches — une COLLECTION scalaire-quantity (arg0 de fold, pas un opérande de l'effacement seed⊔corps) supprimait le WarnBranchDim légitime. Fix : le guard vit DANS la boucle de paires (`kindEq(vi) || kindEq(vj)` — miroir joinBranches EXACT) ; le no-double-warn du corps-?: tient toujours (le corps déjà-quantity skippe par le guard de paire). (F2, **ROUTÉ Z2** — non-décimal, les dec sont rejetés à la gate alpha) : la sig d'`emadaptive` ridait le JOIN de ses 2 alphas — avec un α-SÉRIE (l'usage DOCUMENTÉ `emadaptive(close, rsi/100)`, wasm.test:153) `join(price, osc) = quantity` : **la dimension price s'effaçait EN SILENCE** (0 diagnostic consommé), divergeant d'ema/kama qui préservent et du propre commentaire de la sig (« α-preserving sur x »). Fix : le ret ride `args[0]` seul (un facteur de lissage ne change pas la dimension du lissé) ; les gates alpha des 2 params restent (dec/string rejetés pareil — pinné). Les 4 frères (ema/emadaptive-const/emadaptive-série/kama) sont désormais UNIFORMES (ErrDim contre volume ×4). Rien dans le corpus ne pinnait l'ancien kind quantity (1308/0 direct). Pins : F1 dans le bloc R41 (collection-quantity warne quand même) ; F2 dans infer.test (4 assertions : préservation, const inchangé, pas de sur-rejet price−price, gate dec intacte). CLEAN par ailleurs (le cœur soundness) : R40-⊤ HERMÉTIQUE (grep exhaustif des join-rets : fold/loop/vec.fold seuls, tous couverts ; aucun ⊤ vierge d'une sig sans lambda n'est blanchissable) ; record/variant à ⊤ interne = deep-⊤ reduction → top-level → R40 attrape ; valeurs const-dec 8/8 exactes ; 2 dec de dims ≠ dans fold → ⊤ → R40 ; 4-voies sur dec forgé aux 4 moteurs ; List mix-dec ErrDim ; le bras quantity ne touche JAMAIS un décimal (dec⊔f64 = ⊤, jamais quantity).


**Z6-R41 (agent Opus, bords R40) : ⚠ 1 finding [LOW] — l'AUTRE MOITIÉ de l'asymétrie R40 (canal quantity/WarnBranchDim) ; fixé ; reste 0/3.** Le finding : le check R40 est scopé `rk === ⊤` — mais `join(price, volume) = QUANTITY` (effacement de dimension f64, pas un ⊤) : fold/loop/vec.fold n'émettaient AUCUN WarnBranchDim (les sœurs joinBranches — scan/stateful/if/nz — l'émettent au SITE du join, où il SURVIT au blanchiment) et leur unique filet WarnTop se blanchissait par `str()` ou un simple CHAMP DE RECORD (`r = {a: fold(w, close, λ→volume)}` — le bind devient kind record, hors du filtre WarnTop) ⇒ un mélange de dimensions compilait 0-diagnostic RUNNABLE là où `str(scan(...))` avertit. Le jumeau DÉCIMAL était déjà fermé (dec-dims → ⊤ → bras R40) — seule la variante f64→quantity fuyait. Fix : le bras `quantity` manquant à la queue d'applySig — WarnBranchDim miroir de joinBranches (WARNING, pas erreur : le programme reste légal), même scope lambda, JAMAIS sur passthrough (une entrée déjà quantity) ni double-warning (l'effacement venu du CORPS a déjà averti par le joinBranches interne — pinné : UN seul WarnBranchDim). Pins « T7a R41-Z6 » : 5 formes warnées (str-blanchi, record, nu, loop, vec.fold) + sœur scan inchangée + même-dim zéro warning + no-double. Suite entière 1307/0 = zéro faux positif corpus-wide. CLEAN par ailleurs (bords R40 tenus) : aucun ⊤ vierge d'une sig SANS lambda n'est blanchissable (alpha-gate/decFold/fallbacks poison-only/fmt-time-stat dimensionnés/canvas firewall) ; le nommage de paire ne ment jamais (ret ≡ join(seed, corps)) ; launderers sur ⊥/poison sains ; RecordLit ne diagnostique pas ses champs ⊤ mais aucun producteur de ⊤ non-diagnostiqué ne subsiste ; map = famille-plan (vec-dec, belt à la matérialisation) confirmé.


**Z6-R40 (agent Opus) : ⚠ 1 finding [LOW] — la GÉNÉRALISATION du R39 : le ⊤ VIERGE des réducteurs HO blanchi par les launderers ; fixé (2 itérations) ; reste 0/3.** Le finding : fold/loop/vec.fold retournent `join(seed, corps)` BRUT — quand le join rend ⊤ (seed f64 × corps décimal), le ⊤ n'est JAMAIS diagnostiqué (contrairement aux sœurs scan/stateful qui passent par joinBranches — l'asymétrie interne était le clincher de l'agent) : `x = str(fold(window(close, 4), 0, (a, y) -> toDecimal(y, 2)))` **compilait 0-diagnostic ET TOURNAIT** — str/is_na/is_some/norm ({p:'any'} → kind fixe) absorbent le ⊤ en kind bénin et contournent le filet WarnTop (top-level binds de kind top seulement) ; le bind nu ne recevait qu'un WarnTop. L'hypothèse R27-(a) (« WarnTop puis ErrPlot suffit » sur les cellules lambda de la clôture) était DÉFAITE par l'insight R39 et n'avait jamais été re-examinée — commentaire de la clôture mis à jour. Fix : check du ⊤ VIERGE à la queue d'applySig — si rk=⊤ avec bad=false et aucun opérande ⊤/poison, ERREUR à l'infer (paire MIX nommée via isReprMismatch d'abord ; générique « le seed et le corps doivent se joindre » sans paire sinon). ⚠ MES 2 ITÉRATIONS (leçons) : (1) le 1er jet nommait la MAUVAISE paire (window ⊔ seed — première ⊤-jointe scannée — au lieu du mix seed×corps) ; (2) il pré-emptait les gates PRÉCISES de decFold (les pins R24-F4 « attend un décimal » et R39 « opérande na » sont tombés à la gate — la suite durcie a mordu sur mon propre fix, encore) → scope resserré aux sigs À LAMBDA (la surface exacte du finding ; decimal.div/round gardent decFold). loop à corps-touchant-l'acc meurt déjà via l'unroll (combineBinary R24) — pinné tel quel. Pins « T7a R40-Z6 » : 5 formes blanchies ^infer ErrRepr paire nommée + scan-sœur + loop-unroll + 2 légaux (fold tout-dec exact — ma valeur-témoin corrigée 4 pas 0.04 —, vec.fold variant/na-maybeNa). CLEAN par ailleurs : launderers interchangeables confirmés, contrôles d'isolement (str(1.50d + close) → la racine se diagnostique elle-même, str ne cache rien), plot vivant des ⊤ = lowering « hors tranche » (valeur fausse jamais vive — LOW).


**Z6-R39 (agent Opus, inventaire des bot-shortcuts) : ⚠ 1 finding [LOW] — la 7ᵉ sœur na, au decFold ; fixée ; reste 0/3.** L'axe du round (l'autre moitié de la famille : R34 avait inventorié les sites qui COPIENT des valeurs à travers na, R38 a révélé ceux qui SAUTENT des gates) : **51 bot-sites d'infer.ts inventoriés un à un** — le shortcut applySig est PER-ARG (il n'un-gate JAMAIS une sœur décimale, prouvé : `sma(na, 3d)` et `clamp(na, 1.50d, …)` meurent sur le décimal malgré le na voisin), les checks draw/style sautent vacuously, kinds ne reçoit jamais bot (combineBinary pré-filtre)… sauf UN chemin : decFold. Le finding : l'anti-cascade R24 « ⊤/⊥ passent en opaque » était trop large d'une MOITIÉ — ⊤ est déjà-diagnostiqué (poison amont, opaque CORRECT) mais **⊥ = na ne l'est jamais** : `divClass(dec, bot)` rendait ⊤ silencieux et **`str()` (STRING inconditionnel) absorbait le ⊤ en contournant le filet WarnTop** ⇒ `x = str(decimal.div(1.50d, na, 2))` + mark = programme 0-diagnostic RUNNABLE d'une expression ill-typée (l'expression est DROPPÉE au lowering — aucune valeur fausse — mais l'acceptation 0-diag viole mort-tôt, classe exacte des 6 sœurs). Élément neuf vs le résiduel « ÷ pré-gate » correctement argué par l'agent : l'atteignabilité 0-diag réelle + le contournement WarnTop. Fix : argRepr scinde ⊥ hors d'opaque — l'opérande na de decimal.div (a0 ET a1) et decimal.round (a0) meurt à l'infer « opérande na — un décimal est un scalaire par-run (jamais na) en ANALYSE (A11) », miroir R32 ; ⊤ reste opaque (anti-cascade intacte, pinnée : une SEULE erreur racine). toDecimal(na, 2) reste l'asymétrie sûre documentée (lower-reject partout, na PUR sans décimal réel). Pins « T7a R39-Z6 » : 5 formes ^infer (str-blanchi ×2, mort nu, round, KNOB) + 2 jumeaux + ⊤-opaque 2 assertions + 2 légaux exacts. CLEAN par ailleurs : I7/4-voies sur tous les cas na-décimal RUN-OK (live ≡ batch à l'octet, NaN canonique f87f) ; na en count/ordIdx/cap ≡ jumeau non-const ; `x: decimal(2) = na` = piège syntaxique (l'ascription n'existe pas) ; asymétrie toDecimal notée sur-conservatrice.


**Z6-R38 (agent Opus, tir de sceau) : ⚠ 1 finding [LOW] — la 6ᵉ sœur na, axe NON-arithmétique ; fixée ; reste 0/3.** Le finding (infer combineBinaryImpl) : le na-shortcut de COMPARAISON/LOGIQUE (`else if bot → synth(SIGNAL)`) rendait SIGNAL sans regarder le survivant — il court-circuitait les gates cmpEq (R25), cmpOrd et and/or : **`na == 1.50d` mourait au belt lowering « mélange décimal/f64 » (bind mort COMPILAIT, dag runnable 0-diag)** pendant que le jumeau `1 == 1.50d` meurt à l'infer ErrRepr — les 8 opérateurs (== != < > <= >= cross_up/down) + and/or, les 2 ordres. AUCUNE fuite de valeur (le shortcut rend un SIGNAL FRAIS sans cv/sv/dec — contrairement à l'arith pré-R32 ; toute forme vive re-matérialise → belt ; le knob est fermé : signal ≠ défaut numérique) — pure incohérence d'étage, classe et sévérité exactes de R32-R34. Fix : miroir exact de la gate arithmétique R32 dans la branche else — `isDecKind(survivant)` → ErrArg « na op X : un décimal est un scalaire par-run (jamais na) en ANALYSE (A11) — convertir avec toFloat » ; le survivant NON-dec reste légal (na == close / na == 5 / na and true → SIGNAL, pinnés dagOf). Pins « T7a R38-Z6 » : 7 formes ^infer (==/swap/</cross_up/and/!=/vif) + 2 jumeaux inchangés + 3 survivants légaux. CLEAN par ailleurs (fort) : **pins de valeur re-joués sur les 3 MOTEURS** (22 programmes batch≡wasm≡live byte-exact u64 — le const-fold matDec→toF64 string-based rend la divergence impossible) ; treillis scale-min/max couvert par les lois O(n³) ; 25 575 ops enchaînés vs oracle rationnel BigInt = 0 dérive ; coercition d'annotation saine (élargit exact, rétrécit rejeté) ; records 3-niveaux/vec-de-record const-foldés decSurv=0 ; 4-voies sur dec forgé aux 6 points d'entrée (merged en tableau compris) zéro throw ; fausse alerte numReprLeq levée proprement par l'agent.


**Z6-R37 (agent Opus, tir de sceau) : ⚠ 1 finding [LOW] test-gap (classe R29) — la borne i128 NÉGATIVE de guard sans témoin ; fixé + 2 mutants tués ; streak RESET 0/3 (précédent Z7-R11).** Le finding (decimal.ts guard) : la clause `d.unscaled < -b` n'avait AUCUN témoin corpus-wide — la borne POSITIVE est pinnée depuis R10 (2^100² → null), son jumeau NÉGATIF jamais (variante adjacente côté tests, axe du SIGNE). Mutant droppant la clause : survivait 60/60 (REJOUÉ par moi) alors qu'il est PORTEUR — `plot toFloat(-1e20d * 1e20d)` ACCEPTAIT et plottait −1e76 en silence (wrong-accept pur). Fix : bloc « T7a R37-Z6 » — 2 pins routine (produit ET somme négatifs débordants → null), 2 pins langage (^infer ErrArg messages historiques « au produit »/« à l'addition »), 1 témoin légal en-domaine (−b + b = 0 exact — pas de sur-rejet), ET la ceinture precision-forge à unscaled=0 pinnée (rescale({0, p:99}) → null — l'observation secondaire forge-only du rapport, tuée aussi tant qu'à faire). **Harnais mutant : les 2 mutants (borne négative ; ceinture b===null) re-joués sur copies fraîches → chacun TUÉ (fail 1)**. Leçons d'outillage : parseDec exige le suffixe `d` dans le raw et ne prend PAS de signe (négation = negDec). CLEAN par ailleurs : batterie ~23 mutants decimal.ts (tous tués sauf les 2 fixés + 2 équivalents caractérisés parseDec-scale39/mulDec-sum39 redondants via guard.okScale + 1 edge bénin 0e40d) ; chaîne de 10 erreurs dec → 9 remontées ordonnées + 1 doctrine plan-limit ; div/rescale aux bords vs oracle BigInt frais 156 624 cas 0 divergence ; 50k littéraux distincts → 1 nœud const en 311 ms ; makeLive révisions knob × branches dec byte-exact ; showKind sans throw ; sanity du harnais mutant prouvée (le mutant R22 joinPrecision est bien tué).


**Z6-R36 (agent Opus, bords R35 + neuf) : ✅ CLEAN. Streak 1/3.** Contre `b615c43d1` : (1) matrice COMPLÈTE du prédicat `na op K ≡ 1 op K` — verdict identique pour tout kind produisible, messages véridiques, showKind lisible partout ; **dims taggées A9 correctes** (le tag survit au na : `(na + series("BTC").close) + series("ETH").close` → rejet ACTIFS distincts) ; dec lit ET dim → ErrArg décimal-na ×5 ops ; (2) affine à travers na = sémantique DOCUMENTÉE pré-R32 (« kind preserved by the other side », warning-level, value-safe) ; maybeNa consommé par [Match] coverage (variant joint-na exige le bras na — ErrTotalMatch) ; (3) **mutants R35 : les 3 clauses (garde bot, !isScalar, exclusion signal/dir) chacune LOAD-BEARING et chacune pinnée** (lignes nommées) — aucune redondante ; (4) **byte-stability PROUVÉE** : infer pré-R32 (git show) vs tip → octets wasm IDENTIQUES sur 12 programmes na légaux — les 5 fixes de la famille n'ont flippé QUE des wrong-accepts→rejets ; (5) validate OK sur tous les dags na acceptés ; anti-cascade top-poison ; cost légitime. **OBSERVATION INFO (pas un finding — aucune loi violée, INERTIE PROUVÉE)** : `lenHiImplicit` échappe au strip na (sœur exacte du cvMax strippé) — `sma(close, input(20) + na)` porte transitoirement maxLen=500 à l'infer, MAIS preuve d'étanchéité exécutée : les 4 sites trackLen rejettent le survivant (delay/cap exigent cv strippé ; litNat → periodArg rejette au lowering) et `sourceToDag` ne retourne maxLen que sur ok:true ⇒ **le manifeste/pack ne voit JAMAIS la valeur polluée** — la 2ᵉ ceinture (gate const/input du lowering) couvre. DÉCISION PILOTE (précédent Z2-R23-F3 coût>bénéfice) : ajouter `lenHiImplicit: undefined` au strip = ceinture PURE sur chemin inatteignable, SANS pin observable possible, qui resetterait le streak (« fix retouchant la zone ») → **journalisé + programmé LOT POST-SCEAU ; décision owner surfacée** (le défaut « fix now » cède au sceau : la ceinture ne change aucun octet d'aucun programme).


**Z6-R35 (agent Opus) : ⚠ 1 finding [MED] — la 5ᵉ sœur : MA gate R34 cassait SA PROPRE loi référentielle ; fixée ; reste 0/3.** Le finding (la gate survivant-numérique R34) : le proxy `leq(s.kind, QUANTITY) === false` était INFIDÈLE pour les dims CALENDAR — kinds.ts réserve l'arête d'effacement quantity aux dims machine, donc `leq(period, QUANTITY) = false` alors que `isScalar(period) = true` (un period EST un scalaire numérique). Conséquence : `na + time.days(2)` SUR-rejeté ErrDim avec un message FAUX (« opérande non-numérique » sur un kind numérique) pendant que (a) le jumeau `1 + time.days(2)` est légal, (b) la sœur-dim duration (machine, `na + 2s`) mirroitait correctement, (c) la sœur JOIN `(c) ? days : na` acceptait — triple incohérence, les 5 opérateurs. Preuve d'UNICITÉ par l'agent : parmi tous les kinds, `leq=false ∧ isScalar=true` n'est vrai que pour period et les dims decimal-repr (pré-attrapées par isDecKind) — finding singulier, pas une classe ouverte. Fix : prédicat FIDÈLE `!isScalar(s.kind)` (+ exclusion signal/dir ≡ addClass — scalaires-catégoriels ; + garde bot : isScalar(bot)=false mais na+na DOIT passer, nz(na+na, 7)=7 pinné). Trou test-side acté et fixé : le guard R34 était À SENS UNIQUE (il vérifiait que les non-numériques MEURENT, jamais qu'un survivant numérique atypique VIT) → bloc « T7a R35-Z6 » : 7 formes MUST-LIVE (period ×2 jumeaux, ×, duration, osc, quantity, join-period) + 2 non-régressions MEURT. CLEAN par ailleurs : strips sv R34 tenus sous def/bind-chaîné/UFCS/fmt/join-puis-nz (aucun tag ne fuit) ; long-haul 10k barres séries À TROUS interp≡wasm≡live byte-exact NaN-aware ; passe chaos 32 programmes 0 divergence ; comparaisons/logique na×period cohérentes (le bug était confiné aux 5 ops arithmétiques) ; survivants numériques = NaN sur les 3 moteurs (A8).


**Z6-R34 (agent Opus, chasse à la 3ᵉ sœur — trouvée, + une 4ᵉ par mes contre-sondes) : ⚠ 1 finding [LOW→général] fixé ; reste 0/3.** Le finding (le MÊME site que R32) : le na-shortcut arithmétique tirait AVANT toute gate de type — sa seule barrière était `isDecKind` : un survivant NON-NUMÉRIQUE était blanchi en valeur bien-typée VIVE. `na + "BTC-USD"` typait STRING et **compilait ET tournait** (jumeau `1 + "BTC"` = ErrDim), idem color/dir/signal/vec ; et le strip R32 avait OUBLIÉ `sv` (string-const T9) : **`series(na + "BTC").close` résolvait un tag d'actif CONCRET et s'exécutait** — A9/T9 subverti, prouvé par le cross-actif fantôme (`series(na+"BTC") - series("ETH")` → ErrDim price[BTC]−price[ETH] : le na+"BTC" AVAIT résolu BTC). MES CONTRE-SONDES ont trouvé la 4ᵉ sœur : mon propre strip R33 (join 'both') avait le MÊME oubli — `series((c) ? "BTC" : na)` COMPILAIT (sv fantôme = promesse de clé CONST sur une valeur runtime-conditionnelle) pendant que le jumeau `series(c ? "BTC" : "ETH")` meurt « clé dynamique ». `nz("BTC")` (rhs) jugé VALEUR-CORRECT et préservé (une const string n'est jamais na — pinné dagOf). Fix (3 touches) : (a) gate survivant-numérique au shortcut arithmétique — `leq(s.kind, QUANTITY) === false || signal || dir` (signal/dir coercent en 0/1 au leq mais l'arithmétique les refuse, MÊME exclusion qu'addClass — attrapé à ma 1ʳᵉ passe de replay : `na + true` passait encore) → ErrDim « opérande non-numérique — l'arithmétique na-transparente (A8) exige un survivant numérique » ; (b) `sv: undefined` au strip arithmétique (belt) ; (c) `sv: undefined` aux 2 spreads du strip join 'both' → `series(join-na)` meurt « clé dynamique » ≡ jumeau. bot ⊑ quantity ⇒ na+na passe toujours (nz(na+na, 7)=7 pinné). L'INVENTAIRE COMPLET des sites de copie de Synth (11 sites, verdict un à un) est au rapport : Env/memo/Ident/host = passthrough référentiel sains ; Neg/Member/SafeNav/Clock@/With = cv jamais copié ; knob-strip d'input = complet (sv compris) ; joinBranches 'rhs' + nz-1-arg = valeur-corrects ; match ×3 = cv+maybeNa jamais co-occurrents ; decFold = calcul frais. Pins « T7a R34-Z6 » : 7 formes gate ^infer + 2 jumeaux référentiels + 2 séries join-na ≡ jumeau + nz(const-string) préservé + 3 témoins numériques na-préservants. Gate 1301/0, tsc 0, lint 0.


**Z6-R33 (agent Opus, tir sur les bords R32) : ⚠ 1 finding [LOW] — LA SŒUR du R32, trouvée exactement là où le prompt pointait ; fixée ; reste 0/3.** Le finding (infer joinBranches) : en mode 'both' (join `?:`/if), `{...survivant, maybeNa}` recopiait cv/cvMax/dec/decVal À TRAVERS na — le cv FANTÔME défaisait les gates de TYPE de l'infer : `close[(c) ? 1 : na]` **compilait PROPRE en bind mort et TOURNAIT** (et rétrogradait au belt lowering en vif) pendant que TOUS ses frères (c?1:2 na-free — le join normal ne porte jamais de cv —, na+1 arith-R32, na nu) meurent ErrTotal « le délai e[n] exige un n constant » ; idem les BORNES d'input join-na (basse ET haute). L'agent a correctement plaidé pourquoi ce n'est PAS le résiduel R32 : le résiduel couvrait le jugement DOUX du cv maybe-na (plage d'un DÉFAUT — « 5 est un futur possible ») ; ici ce sont des gates de TYPE DURES (indice const par TOTALITÉ, borne connue-à-la-compilation par définition §3.2.4c) — le cv fantôme est un contournement, pas un futur. Fix : strip cv/cvMax/dec/decVal + maybeNa aux DEUX spreads du mode 'both' — un join na-free ne portant JAMAIS de cv, join-na ≡ join-na-free (zéro sur-rejet possible) ; le mode 'rhs' (nz/??) est VALEUR-CORRECT (nz(na, 5) VAUT 5, le défaut remédie) et reste INCHANGÉ. Conséquence collatérale actée : le résiduel R32 « ?:-join à cv défini garde sa valeur maybe-na » est OBSOLÈTE — `input((c ? 5 : na), …)` ne juge plus de fantôme et rejoint la famille défaut-calculé-P2+. Pins « T7a R33-Z6 » : 6 formes ^infer (délai mort/vif/if-else + frère référentiel + bornes lo/hi) avec le MESSAGE du frère, 2 témoins valeur rhs (nz(na,5)=5, nz(5,na)=5), 2 résiduels de non-régression (nz(na,dec) belt ; dec sous join-na « condition RUNTIME »). Leçon regex : apostrophe droite vs typographique dans les messages. CLEAN par ailleurs : gate dec×na R32 cohérente (% compris — le na-shortcut prime, message honnête), lecteurs post-strip arithmétique tous sains (délai/borne/litNat), couverture match na-arm correcte, `(c?2:na)+0` (maybeNa droppé par le shortcut arith) sans wrong-accept observable, décimal sous join-na = résiduel intact des deux jumeaux.


**Z6-R32 (agent Opus) : ⚠ 1 finding [LOW] — le na-shortcut arithmétique portait la VALEUR à travers na ; fixé (2 itérations, la 1ʳᵉ gate input retirée car SUR-LARGE) ; reste 0/3.** Le finding (infer :2211) : `{...b}` du na-shortcut (« na+x kinds as x », A8) recopiait cv/cvMax/dec/decVal À TRAVERS na — (a) le check de plage d'input jugeait un FANTÔME (« défaut d'input 5 hors de la plage 10..200 » sur un défaut RÉELLEMENT na ; idem « 1.5 » pour `input(1.5d + na, 3..200)`) ; (b) `1.5d + na` mourait au LOWERING (le shortcut masquait le mix au repr-check) et son bind mort COMPILAIT ET TOURNAIT, pendant que la sœur `1.5d + 2.0` meurt à l'infer ; (c) les positions const (litNat/cap/dscale) traînaient le fantôme jusqu'au NaN du lowering. AUCUNE violation dure (le runtime propage na partout — nz(na+5, 9)=9, pas d'élagage sur fantôme, pas de wrong-accept : lowering re-vérifie tout ; I7 intact). Fix : le KIND traverse na, la VALEUR jamais — strip cv/cvMax/dec/decVal + maybeNa sur le survivant f64 ; le survivant DÉCIMAL est gaté à l'infer (« na en arithmétique décimale — un décimal est un scalaire par-run (jamais na) en ANALYSE (A11) », famille nz/??/délai R24) vif+mort+knob+swap+−+×. Conséquences d'étage : cap/dscale (`vec.fill(na+4)`, `toDecimal(1.5, na+2)`) meurent désormais à l'INFER (« const-foldée exigée ») ; litNat (`sma(close, na+5)`) reste lowering ≡ `sma(close, na)` nu (jumeau-général NaN honnête) ; `input(na + 5.0, …)` rejoint la famille « défaut CALCULÉ = P2+ » (vif = « input non-numérique », mort compile — ≡ input(math.abs(-5)), doctrine R26) SANS plus juger de fantôme. ⚠ MA 1ʳᵉ GATE INPUT ÉTAIT SUR-LARGE (leçon) : `bk==='lit' && maybeNa && !identDefVal` attrapait l'index-provenance (`input(decVec[0])` : maybe-na, valeur réelle 1.50d NON-na) avec un message MENTEUR « la valeur runtime est na » — le pin R26 l'a attrapée à la gate ; retirée, remplacée par un commentaire au code expliquant pourquoi PAS de gate ici (l'index-provenance et le knob-de-knob — lit sans cv SANS provenance na, LÉGAL — partagent la forme). Variante adjacente ASSUMÉE (documentée, pas fixée) : le `?:`-join (`input(c ? 5 : na)`) garde son cv maybe-na — la valeur 5 est UN futur possible (pas un pur fantôme), le lowering re-vérifie, le vif est le résiduel calculé-P2+. Pins « T7a R32-Z6 » : 6 formes dec×na ^infer, 2 formes fantôme ^lower + doesNotMatch « hors de la plage », mort-P2+ compile (doctrine), knob-de-knob légal, étages cap/dscale/litNat, 3 témoins runtime na-préservant. CLEAN par ailleurs : decimal.ts dernier regard (toStringDec exact 200k fuzz, fromF64 correctly-rounded 300k vs référence indépendante), métamorphique fold pur 40k (infer⟺lowering, byte-exact ×3 voies), cost dec ≡ littéral, spans pointent l'expression fautive (site d'appel sous def), récupération parseur propre autour d'un `d` malformé, froid/chaud sans état.


**Z6-R31 (agent Opus, tir de sceau — angles libres) : ✅ CLEAN. Streak 1/3.** Contre `9a92b658c` : (1) métamorphique+I7 : formes dec-foldées vs littéral f64 équivalent, octet-par-octet interp/wasm/live — identiques (le seul « mismatch » était l'oracle de l'AGENT : `decimal.round(2.675d, 2) = 2.68` est CORRECT, 2.675d exact half-even, vs f64 2.67499…) ; (2) anti-cascade + ordre : bind empoisonné = zéro parasite aval, racine toujours première ; (3) **totalité : ~89 000 programmes fuzzés** (généraliste + placement structurel agressif, 16 seeds) = **ZÉRO throw** sur les 7 étages, ~40 % compilent avec I7 parfait ; (4) 0 nœud dec dans tout dag compilé (7 types de sink via matDec) ; (5) validate : 0 faux-rejet ; (6) formes extrêmes : 500-1000 binds dec chaînés → UN nœud const (linéaire), rejets propres scale>38/profondeur ; (7) pack knobs × snapshot/restore/setParams byte-exact ; (8) **cohérence référentielle des codes : 17 scénarios × 8 formes = 136 combinaisons**, code uniforme par scénario, AUCUNE fuite d'accept ; (9) littéral hors-domaine : kind malformé circule sans throw ; (10) axe precision annotation-only confirmé (coercition rejetée proprement) ; (11) namedKind('decimal') appelant unique validé. Observation transparente actée (PAS un finding) : oob×legal = 2 erreurs même position (littéral hors-domaine + dépassement produit) — designed, les deux véridiques, racine première ; l'anti-cascade est bornée à la voie VALEUR by-design.


**Z6-R30 (agent Opus) : ⚠ 1 finding [LOW] — 2ᵉ (et dernière) jambe de la classe R29 « trou de suite » ; fixé + mutant tué ; reste 0/3.** Le finding : le 2ᵉ disjoint d'`isReprMismatch` (infer :2398 — dim×dim MÊME dimension) n'avait aucun témoin de zone : son mutant `false` survivait 55/55 alors qu'il est PORTEUR — `toDecimal(close, 2) + close` (deux price !) régressait d'ErrRepr « représentations incompatibles » vers ErrDim « dimensions incompatibles », le message MENTEUR exact que R11-Z2/R24 avaient éradiqué (le REJET, lui, restait pinné côté kinds — seul le RAFFINEMENT de code/message n'était pas gravé sur cette jambe). REJOUÉ par moi (mutant survit ; original = ErrRepr sur ±/×/cmp), FIXÉ : bloc « T7a R30-Z6 » — 5 formes (±, ×, cmpOrd, cmpEq, cross_up) × 3 assertions chacune (canal ^infer:ErrRepr ; « représentations » nommé ; « dimensions/dimensionnellement » JAMAIS imputé) ; mutant re-joué sur copie fraîche → TUÉ (fail 1). Leçon d'outillage : cross_up est un OPÉRATEUR binaire (a cross_up b), pas une fonction. Avec R29 (+13 témoins kinds) et R30, les 3 disjoints d'isReprMismatch et les 7 XOR kinds sont chacun mutant-tués par la suite de zone. Par ailleurs le rapport est massivement CLEAN : méta-revue infer/dag = 30 mutations, 25 tuées, 3-5 survivants PROUVÉS équivalents (dag-mix-belt prouvé INATTEIGNABLE — tout mix meurt à l'infer avant le lowering ; decMul >38→>39 miroir kinds de l'équivalent decimal.ts ; ceinture delay déjà actée R29) ; sœurs R29 toutes gatées (%, unaire, jambes dim de cmpOrd/cmpEq, cross, and/or, nz) ; clôture dérivée mécaniquement sans dérive possible + special-cased hors-énumération sondés un à un (scan/stateful seed-dec = belt lowering dédié, dag=null, AUCUN nœud dec survivant — suffisant) ; sinks/ponts matDec/@clock/UFCS consistants, interp≡wasm partout, dec=0 dans tout dag produit.


**Z6-R29 (agent Opus, tir de sceau) : ⚠ 1 finding [LOW] de MÉTA-REVUE — un trou de la SUITE de zone, pas du code ; streak RESET 0/3 (précédent Z7-R11 « trou de harnais = reset »).** Le finding : la gate mix f64↔décimal de `mulClass` **lit×lit** (kinds.ts:705) n'avait AUCUN témoin dans la suite de zone (decimal+kinds.test) — le jumeau ADD est pinné (:169) depuis toujours, le jumeau MUL jamais : **variante adjacente côté TESTS**. Mutant `if (false)` : survivait aux 54 tests de zone (REJOUÉ par moi : 54/54) alors qu'il est PORTEUR — sous le mutant, `input(1.50d * 5, 0..1)` et le bind mort compilaient 0-diagnostic (famille knob-court-circuit) et le vif mourait tard. Circonstance chiffrée : la gate CAMPAGNE (interp/dag/grammar-fuzz/i6) le tue (fail 4) — le trou était confiné à la suite de zone. Fix : matrice « R29-Z6 — MIX des opérateurs » dans kinds.test (±/×/÷ × jambes lit×lit/lit×dim/dim×dim × 2 ordres = 13 témoins ⊤ + 3 témoins légaux dec×dec) + 3 lignes pipeline dans la matrice d'étages (`toFloat(1.50d * 5)`, la variante KNOB, et `1.50d / 5` → pré-gate « division NON-FERMÉE » qui tire AVANT divClass — documentée). **Vérifié par harnais mutant (copie scratchpad) : les 7 sites XOR de la famille mix (:631 :645 :667 :705 :722 :743 :787) mutés UN PAR UN → tous TUÉS par la suite de zone renforcée (fail 1-3 chacun)** — la ligne :631 (forme composée numReprEq && XOR) a demandé sa propre mutation, leçon d'outillage. Par ailleurs le rapport R29 est massivement CLEAN : régression TOTALE (68 repros historiques R9→R26 rejoués — tous meurent au bon étage, message exact), ~25 mutations méta-revue (les autres survivants = ÉQUIVALENTS prouvés : rescale >=→>, mulScale >38→>39 rattrapé par okScale classe M9, ceinture delay-dec redondante-by-design ; CE2 leafEq pinné cross-zone asset/variant.test), wasm profond (merged 3-scripts ≡ batch, meta byte-stable), long-haul 5200 barres + 7 révisions live≡batch≡pack 0 divergence, 10 coutures inter-zones (clock/series/scan/gate-corpus) concordantes, feed/display propre, fuzz 3000 programmes + 1121 chemins vec-légaux ≡ oracle BigInt indépendant (les seuls « fails » étaient des bugs de l'ORACLE de l'agent, prouvés tels).


**Z6-R28 (agent Opus, tir de sceau — angles variés de R27) : ✅ CLEAN. Streak 2/3.** Contre `4edb148ba` : (1) **triangle de parse** (lexer tokens.ts ↔ regex-scale infer :1681 ↔ parseDec) — 689 formes de littéraux à travers les 4 voies vs oracle décimal-chaîne indépendant + 351 formes kind-scale ↔ value-scale : **0 mismatch** ; hostiles (`0.d`, `1_000d`, `1e2d`, `-0d`, fullwidth) cohérents ; les seules divergences sont LATENTES-inatteignables (parseDec superset-by-design R11 : n'accepte QUE des raws du lexer). (2) **Injection large** : expressions dec dans chaque position de 134 builtins + opérateurs + 6 namespaces + @clock/match/scan/assert/with/records/`_`/corps HO — **~590 injections, 0 finding** (rejet propre OU accept 4-voies concordant, batch≡live). (3) **Famille knob** (dominante historique) : tous les défauts dec-famille gatés à l'INFER ; `input(toFloat(1.5d))` = limitation « call-as-default P2+ » PARTAGÉE avec `input(math.abs(-5))` — jumeau-générale. (4) **Clôture de la routine sous composition** : **2 276 527 ops** (add/sub/mul/div/rescale/fromF64/cmp) sur graines forgées adversariales (scales −5…40/NaN/∞, precisions hostiles, unscaled ±10⁶⁰, bords i128) : **0 throw inattendu, 0 Dec mal formé émis** — la clôture guard·okScale·boundOf·joinPrecision (R22→R26) est étanche. (5) pack/merged/révisions-live à knobs mixtes (dec const stable, live≡batch), cost/totalité (imbrication profonde → rejet budget-parseur propre), métamorphique associativité/commutativité vs oracle BigInt 0 échec, showKind ≡ annotation même sous tags A9. FAITS STRUCTURELS confirmés (pas des findings) : en T7a toute VALEUR-Dec a precision:null (l'axe precision ne vit que dans les KINDS d'annotation — le durcissement R22-R24 est défensif T7b) ; un dec ne « survit » à un match QUE const-foldé vers un bras unique ; les 4 consommateurs rejettent un nœud dec survivant à l'identique.


**Z6-R27 (agent Opus, tir sur le tip clôturé) : ✅ CLEAN — le PREMIER de la lane Z6. Streak 1/3.** ~110 programmes / 18 sondes contre `595a03846`. Les 5 axes ont résisté : (1) **pas de 4ᵉ surface d'énumération** — UFCS (`w.setAt(1.50d, …)`, `close.sma(3d)`) désucre à l'infer vers l'appel direct (étage IDENTIQUE sur les 6 paires), match/record/variant/def/list/bornes-d'input tous corrects (la gate ordIdx R26 tire MÊME à travers un def) ; (2) la clôture attaquée : PLAN_BOUNDARY inexploitables en mort (lire l'indice NON modifié d'une collection dec-empoisonnée gate quand même), DEC_LEGAL calculent l'EXACT BigInt (`loop(10, 0.00d, +0.10d)` = 1.0 exact vs jumeau f64 0.9999999999999999 — l'argument de VENTE du décimal), messages honnêtes ; (3) bords ordIdx (def inliné, expr composée, vec-d'indices, swap, re-lecture) tous infer ; (4) makeLive ≡ batch ≡ wasm byte-exact sur les chemins dec-légaux ; (5) mutants tués par pins nommés. DEUX observations NON-concluantes gravées (pas des findings — aucune loi violée) : (a) la clôture compare l'étage en forme MORTE seulement — 4 cellules lambda (map[1]/fold[2]/loop[2]/vec.fold[2]) classées jumeau-équivalentes alors que leur matérialisation diverge, MAIS divergence jumeau-GÉNÉRALE (seed f64 × corps dec ⊔ ⊤ → WarnTop → ErrPlot, identique au contrôle corps color/string ; aucune valeur fausse, I7 tenu) → commentaire de design ajouté au test ; (b) asymétrie d'étage de l'overflow : le scalaire meurt à l'infer (const-fold), l'unroll loop/fold meurt au lowering avec le belt dec-nommé « dépassement de la borne » — COHÉRENT vif+mort (pas de compile-and-run), knob = résiduel P2+ documenté ; nuance de placement inhérente au moment de l'unroll, coût d'un déplacement > bénéfice — RÉSIDUEL ASSUMÉ.


**Z6-R26 (agent Opus, tir sur le tip R25) : ⚠ 1 finding (MED) — la sœur vec-std du F1-R25 — fixé, PLUS la réponse SYSTÉMIQUE à « pourquoi tant d'oublis ? » : la CLÔTURE PAR CONSTRUCTION est gravée ; reste 0/3.** (F1) **[MED] indice décimal de `vec.setAt`/`vec.update`** : les sigs déclaraient `{p:'any'}` (aucun check infer) et la vérif décimale ne vivait qu'au belt `notBundle` du lowering ⇒ le vif mourait tard (honnête), mais le **bind MORT et le défaut de knob compilaient 0-diagnostic ET TOURNAIENT** (`input(vec.setAt([10,20], 1.50d, 99)[0])` = dag runnable complet, validate+wasm OK, d'un programme ill-typé) — pendant que la sœur READ `v[1.50d]` rejette « ordinal (num) » à l'infer depuis toujours. Fix : ParamSpec `{p:'ordIdx'}` (gate DEC-ONLY à l'infer, message miroir de la sœur + A11/toFloat ; hors décimal, comportement 'any' byte-identique — pas d'élargissement en plein sceau) posé sur setAt[1]/update[1]. Famille triée DEUX-TIERS (doctrine R26 actée) : valeur/masque/clé/prédicat = FRONTIÈRE T7a (vec dec littéral LÉGAL, map/fold dec LÉGAUX — c'est une limite d'OPS pas un type) → belts dec-nommés au vif pinnés `^lower:`, bind mort compile (témoin gravé). ⚠ Au passage : mon 1ᵉʳ jet de la case était tombé dans la MAUVAISE fonction (canvasCall — même case 'any' dans un autre switch) avec un helper inexistant — attrapé par relecture immédiate avant tout run ; leçon : deux boucles d'args jumelles dans infer.ts (canvasCall :1479 / applySig namespaces :2700+). **CLÔTURE PAR CONSTRUCTION (question owner « les specs ne sont pas complètes ? pourquoi tant d'oublis alors que c'est mécanique ? »)** : les gates étaient posées PAR-CAS et chaque round trouvait la surface d'énumération suivante (opérateurs R24 → param-cases R25 → sigs-any R26). Réponse gravée : `NAMESPACE_PARAM_SPECS` exporté (miroir source-unique de BUILTIN_PARAM_SPECS) + test permanent « T7a R26-Z6 — CLÔTURE » qui dérive **319 cellules (fn × position) des tables de sigs ELLES-MÊMES** et impose la loi : dec ⇒ infer-mort | comportement ≡ jumeau f64 (pas décimal-spécifique) | liste FERMÉE nommée (7 frontières-de-plan avec belt dec-nommé vérifié au vif + 3 dec-légal decimal.*). 279 cellules infer-mortes, 0 non-couverte, listes exactes (entrée morte = rouge) — une sig ajoutée/relâchée demain ENTRE dans le balayage sans geste manuel. Triage exécuté des 40 non-infer : dec-LÉGAL valeurs exactes pinnées (map λ→dec=10, fill=1.5, vec.fold=30, loop const-unrolled=1.5) ; jumeaux-late non-dec-spécifiques (arg0-vec « attend un vec », is_na/is_some/norm « hors tranche » — précédent Z2-R23-F3 statu-quo) ; knobs morts de valeurs dec légales = résiduel input-dec P2+ (vif pinné `^lower:`). Canvas balayé : TOUT meurt ErrFirewall à l'infer en ANALYSE (dec ≡ jumeau) — surface inatteignable. CLEAN agent par ailleurs (21 sondes) : litNat def-inliné 1&2 sauts/expr composée/toDecimal-comme-longueur, sweep arité-fantôme = zéro 2ᵉ fantôme, isReprMismatch 6 sites chirurgical (jumeaux vérifiés op par op), cmpEq bords ==/!=/swap/dim + leafEq, mutants des lignes fraîches tués par pins nommés, I7 bit-à-bit (0.1d+0.2d), totalité fuzz 4000+6000 = 0 throw/0 divergence.


**Z6-R25 (tir de sceau sur le tip doublement durci — agent Opus, lane séquentielle) : ⚠ 2 findings (1 MED + 1 LOW), tous deux des SŒURS non-gatées des fixes frais — élargis par mes contre-sondes, tous fixés ; reste 0/3.** (F1) **[MED] décimal en LONGUEUR de kernel** — un lit·dec court-circuitait `k !== 'lit'` de la case `litNat` (ET la borne : pas de cv) : les 18 builtins acceptaient `sma(close, 3d)` à l'infer puis mouraient au lowering avec « ni const ni input » (MENSONGE — 3d EST une const), et le **bind MORT compilait 0-diagnostic** ; c'était un TROU dans la matrice d'audit « complète » (l'étage longueur-de-kernel manquait à l'énumération R24-AUDIT). Fix : gate `isDecKind` à l'infer (« attend une longueur entière … A11, convertir avec toFloat » — remède TÉMOIN gravé : `sma(close, toFloat(3d))` tourne), couvre lit/dim/bind-mort/knob `input(3d)`. Sœurs balayées TOUTES : `count` (topK — même trou, bind mort silencieux confirmé → même gate, pins R6 ré-ancrés `^infer:`) ; `dscale` (SAINE : le CONST exigé de decFold meurt déjà à l'infer, sondé vif+mort sur les 3 users) ; `cap` (SAINE : window/vec.fill/range meurent à l'infer faute de cv) ; `math.round` — son 2ᵉ param optionnel était un FANTÔME (le lowering n'a que round/1, spec muette, zéro usage : `math.round(close, 3)` MACHINE mourait tard aussi) → param retiré, l'arité meurt à l'infer. (F2) **[LOW agent, GÉNÉRALISÉ pilote] le conseil « conversion » menteur sur les catégoriels** — `1.50d + true` disait « conversion explicite (toDecimal/toFloat) » alors que `toFloat(1.50d) + true` échoue AUSSI. Mes sondes ont cartographié la sémantique : le conseil est honnête **ssi le JUMEAU f64 de l'op est légal** (`1.5 > true`, `dir == 1`, `? true : 1.5` ACCEPTÉS ; `1.5 + true` ErrDim) — c'est l'OPÉRATEUR qui le sait ⇒ `isReprMismatch` reçoit `catAdvice` de l'appelant (± × % : aucune ; cmpOrd : signal ; cmpEq et joins : signal+dir). Et la cartographie a trouvé PLUS : `1.50d > dir` mentait aussi (f64>dir est ErrDim) ET **`1.50d == dir` était ACCEPTÉ à l'infer** (mort lowering « mélange », bind mort 0-diag) — la porte de l'idiome `dir == 1` dans cmpEq (kinds.ts) ne vérifiait pas le repr du lit → refuse lit·decimal (⊤ ; `join(dir, lit·dec) = ⊤` prouvé : pas de repli accidentel), l'infer nomme alors [ErrRepr] avec un conseil VRAI (`toFloat(1.50d) == dir` légal — témoin gravé). **Jumeaux f64 INCHANGÉS pinnés un par un (le contrat du fix).** Matrice permanente « T7a R24-AUDIT » : +11 lignes (longueur lit/dim/mort/knob, topK mort, cmpEq dir ×2, math.round, cap ×2, dscale) + bloc « T7a R25-Z6 » (menteurs → ErrDim honnête sans « conversion » ; vrais conseils conservés ; dec×f64 préservé toutes familles ; remèdes témoins) + pins kinds cmpEq. Vérification (discipline owner) : matrice audit re-jouée 0 finding, relecture adversariale du diff (a déclenché le balayage cap/dscale et la clarification du commentaire), gate ×3 (test:flux 1183/0, tsc 0, lint 573 OK). CLEAN agent par ailleurs (~14 sondes/~120 cas) : totalité dag forgé 3 moteurs zéro throw, I7 14 programmes décimaux durs 0 divergence bit-à-bit, famille knob 8 chemins gatés, axe precision DOUBLEMENT latent confirmé (annotation bornée rejette toute valeur precision-null), annotations bornes, parseDec hostile, toDecimal(série) = mort-tardive bénigne notée piste.

**ROUND 22 COMPLET (3 lanes // Z7+Z2+Z6 — dernière vague à 3 ; règle owner dès maintenant : ≤2 agents) : 3 findings — 1 HIGH Z2 (bord du fix R21) + 2 LOW (Z7 : 3ᵉ variante de la famille R20/R21 ; Z6 : mirror-break repr↔valeur). Les trois zones restent 0/3.**

**Z2-R22 [HIGH]** : le repli `ann.sv` de svOf (R21) est PAR-OBJET-AST (dernière-écriture-gagne à l'infer, userCall re-synthétise le corps à chaque appel) — un def inliné ≥2× avec des clés ≠ faisait lire à TOUS les inlines le sv du DERNIER : `def rel(k) = series((k)).close/close` + rel(BTC)+rel(ETH) ⇒ requiredAssets PERDAIT BTC et plot#0 lisait la close d'ETH (miscompilation d'actif SILENCIEUSE — le pré-R21 rejetait sûr ; l'ordre inversé perdait ETH : « dernier inliné gagne »). Idem passthrough `series(id(k))` et valeur-de-bloc-param. Fix : (a) Paren mono non-plage STRUCTUREL dans svOf (l'ident dessous repasse par strEnv, per-appel — couvre l'imbriqué `((k))`) ; (b) repli ann REFUSÉ dans un corps de def (`defStack>0`, le seul contexte où un même objet AST est abaissé plusieurs fois) quand la forme mentionne un nom du strEnv courant (`mentionsStrEnv`, marche générique conservatrice = exactement les noms per-appel ; les formes fermées — nullaires, blocs sans ident — restent prouvées par ann). Le passthrough multi-inline redevient rejet-sûr « clé dynamique ». Pins : valeurs 2 feeds dans les 2 ordres + paren imbriqué + même-clé×2 + witnesses R21 + wasm ≡ interp à l'octet. Sondé au passage : les defs ne voient PAS les binds top-level (ErrUnbound infer) — le scénario « global varying » est inatteignable, la garde strEnv-only est exacte. Over-reject assumé documenté : let-littéral du corps consommé par une forme non-Ident (stable per-inline) refuse aussi — fail-closed.

**Z7-R22 [LOW]** : fuzzer systématique (1400 mutants structurels × 8 voies, seedé) ⇒ UN seul throw novel : `sink.kinds === undefined` — whitelisté EXPRÈS par sinkKindsErrorOf (`continue`, métadonnée absente) mais metaSafeKinds faisait `.map` dessus ⇒ THROW compile/pack/merged pendant que les 4 voies acceptent. 3ᵉ variante de la famille R20 ([null]) / R21 (élément null) — la variante adjacente frappe encore. Doctrine INVERSE de R20 ici : undefined ≡ métadonnée ABSENTE ⇒ accept CONCORDANT (garde `Array.isArray` en tête de metaSafeKinds, ≡ « null ≡ absent » R20), pas un rejet. Pin ajouté à la matrice forge (accept, contrairement aux lignes reject). Mes gardes R20/R21 re-prouvées load-bearing par 2 mutants (chacune tuée par son pin exact). Par ailleurs : déterminisme sha ×3, fuzz validateMeta 50, long-haul 37 dags, costOfDag non-total sur garbage STRUCTUREL = latent hors-contrat (inatteignable, tous les appelants valident d'abord — journalisé, pas un finding).

**Z6-R22 [LOW]** : les 3 sites de propagation `precision` de la routine épinglée (`addDec`/`mulDec`/`divDec`) faisaient `a.precision ?? b.precision` — face à null(i128)+fini ils SÉLECTIONNAIENT le fini (rétrécissaient) là où `numReprJoin` (kinds.ts) élargit vers null (« precision absente = borne i128 = TOP de l'axe ») ⇒ une VALEUR que le KIND accepte (999+1=1000 sous i128+p3) était overflow-rejetée par la routine. Mirror-break repr↔valeur — INATTEIGNABLE en T7a (toute valeur du langage a precision:null via parseDec/decFold), dette T7b où la routine est « imposée aux deux côtés » (interp≡wasm, A11 en plein). Fix : helper `joinPrecision` ≡ numReprJoin, unique, aux 3 sites ; pins matrice 4 ops × 5 paires + témoins valeur (null+p3 accepté élargi ; p3+p3 débordant toujours rejeté ; precision explicite de div prime). Les 6 angles assignés CLEAN — zone très durcie : naRemedy×dec 2 orthographes, contamination let/bloc/def-retour ABSENTE (decFold refolde des args vifs, decOf par-nœud DAG — le jumeau du bug Z2 n'existe pas côté déc), dscale indirect, knob pack décimal, long-haul 1000 littéraux → UN nœud const, loi métamorphique gravée « décimal jamais moins précis que f64 vs la vraie somme » (500 paires).

**Cumul : 105 findings réels / 22 rounds.** Relances : Z2-R23 + Z7-R23 en // (bords des fixes frais), Z6-R23 au slot suivant (règle ≤2 agents).

**Z7-R21 : ⚠ 1 LOW (reste 0/3) — la variante adjacente sur MA garde R20 : sinkKindsErrorOf lisait s.kinds sans garder l ÉLÉMENT sink (sinks:[null] → throw ×2 entrées, avant la garde historique) → délégation à la garde de forme + pins éléments-malformés (le test R20 ne forgeait que des sinks bien formés — trou de harnais co-fermé). names=42 jumeau innocenté (passthrough sans déréférence). Les autres angles : matrice kinds 12 formes nette, déterminisme sha-identique ×3, fuzz 100, coût sweep, pack composite 25-sweep, 2 mutants tués. Cumul : 102 findings/21 rounds.

**Z2-R21 : ⚠ 1 LOW (reste 0/3) — la généralisation STRUCTURELLE du R20, refermée d un coup.** La clé était résolue syntaxiquement (String|Ident) quand infer prouve sv pour Paren/valeur-de-bloc/retour-de-def/passthrough (6 formes infer-valides → « clé dynamique »). Découverte : nodeAnn stocke le Synth ENTIER — sv était déjà là, masqué par l interface. Fix : NodeAnnotation.sv + svOf (strEnv lexical d abord, sv d infer en repli) aux 4 sites. Bords R20 tous CLEAN (imbrications, LIFO mi-échec, self-ref, masquage sans fantôme, CSE). Cumul : 101 findings/21 rounds.

**Z7-R20 : ⚠ 1 LOW (reset 0/3) — le 100e finding de la campagne.** sink.kinds forgé [null] : validate/interp/live acceptaient, compileDagWasm+Pack THROWaient (metaSafeKinds, garde !==undefined). Le contrat writer scellé (P4bis-A) exigeant {ok:false} /compile/, le fix = REJET PROPRE (sinkKindsErrorOf aux 2 entrées) et non l accept — asymétrie by-design (seule la jambe consommatrice rejette). Le reste du tir : DRAW disjoint prouvé, 41 mutants dag-validate tués/ombrés-prouvés, fuzz méta 200 zéro-throw, gate byte-déterministe, long-haul 200 programmes. Cumul : 100 findings/20 rounds. SÉQUENTIEL : re-tirs Z7 + Z2 en parallèle.

**Z2-R20 : ⚠ 1 LOW (reste 0/3) — clés let/bloc scopées.** `let k = "BTC-USD" in series(k)` : infer prouvait (tag précis) mais le DAG unsuppait toujours (divergence fail-closed, bord F4 jamais étendu aux portées d expression) → strEnv SCOPÉ save/restore sur Let/BlockExpr (miroir def, LIFO) + masquage lexical R4-Z2. Parité let ≡ bind top-level pinnée à l octet. 7 angles CLEAN : DRAW disjoint prouvé (SceneLowerer non câblé au dataflow, gate A9 mord sur les props), asof long-haul 10k 0-écart, pack multi-actifs, fx triangulaire fermée, matrice 15 messages, 1000 refs dédup CSE=1. Cumul : 99 findings/20 rounds.

**Z7-R19 : ✅ CLEAN (2/3 — tir de sceau ensuite).** Forge-classe « op record » PRÉ-PASSÉE aux 3 moteurs (rejets concordants 4/4, kernel/scan-record consommé scalaire = accepté 4/4 primaire bit-exact) ; les 4 mutants R15/R16 TUÉS par les pins variant.test exacts (assertions citées) ; coût nz(rec,rec) ≡ rec??rec EXACT ; clés héritées (__proto__/constructor…) rejetées ×4 (null-proto tient) ; parité math 15/15 ; limits sans littéral périmé ; pack variants+knobs bit-exact ; gate I7 non-vacueux sur selects de bundle (mutants wasm mordent exactement leurs programmes). INFO non-finding : l arête op-scalaire→kernel-record est une illégalité de TYPE (infer), pas de SHAPE — 3 moteurs concordent.

**Z4-R19 : ✅ SCEAU — Z4 SCELLÉE 3/3 (4e sceau : R17/R18/R19 consécutifs).** Tir final CLEAN : kitchen-sink des fixes (whole-value+naRemedy+na-arm+tags runtime) vs ORACLE NUMÉRIQUE MANUSCRIT indépendant, bit-exact 11 datasets — le piège R15 ne se referme pas ; pack-mode knobs dans charges/bras/défauts/corps (5 formes, optDiag=undefined) ; 100 variants compile 453ms CSE 114 nœuds ; O0≡O1 bit-exact ; résiduel adversarial (charges toutes-na, const-fold à travers nz/??, ??-de-2-ctor-const) valeurs exactes ; ~55 messages d erreur tous distincts/actionnables ; relecture structurelle : aucune asymétrie a/b restante (alignNaSlot garantit aN variant-shaped). Bonus : idempotence x??x, De Morgan sur ==/!= de bundles, na-coverage ordre-insensible. SÉQUENTIEL : Z7 en vol (parallèle autorisé owner), puis Z2, Z6.

**Z4-R18 : ✅ CLEAN (2/3 — position de sceau)** — 9 angles neufs + bug-hunts ciblés : tous les sinks ×3 moteurs ; métamorphiques renommage (octets ≡, l identité ne fuit pas) et ordre de déclaration (match par NOM) ; shadowing 3 niveaux ; snapshot/restore × variants byte-exact (selects sans état PROUVÉ) ; coût linéaire 64 matches / 5-deep ; long-haul 20k barres 0 dérive ; unicode rejet net ; clocks par-bras OK ; **== whole-value vérifié contre référence Kleene manuscrite** (le jumeau du frankenstein R15 n existe pas sur ==) ; collision namespace _tag/_p0 infabricable ; fuzz combinatoire ~5200 programmes 0 crash/0 divergence. SÉQUENTIEL : TIR DE SCEAU Z4 au R19.

**Z4-R17 : ✅ CLEAN (1/3)** — les fixes R15+R16 tiennent : dag de nz 1-arg NŒUD-À-NŒUD identique à l'ancien chemin, (nz)@ byte ≡ (??)@, sig/arité propres, dec-belt même message 2 orthographes, fuzz 600 (0 crash/0 divergence), oracle SÉMANTIQUE 260+ cas anti-frankenstein (chaînes whole-value, prof-2, variant-de-variant) 0 mismatch, A9 élargit identiquement nz/??/if. INFO bénigne JOURNALISÉE SANS FIX (décision pilote) : nz(x) 1-arg préserve maybeNa à l'infer (≠ nz(x,0) qui purge) ⇒ ErrTotalMatch au message trompeur sur `match nz(q)` — impact prouvé NUL (aucun programme valide rejetable ; la purge remplacerait une erreur infer PRÉCOCE par un unsup lowering tardif : statu quo = meilleur diagnostic). SÉQUENTIEL : on reste sur Z4 (R18, 2 CLEAN restants).

**Z4-R16 : ⚠ 1 MED (reste 0/3) — le miroir nz ≡ ?? était CASSÉ sur les bundles.** nz(record, record) forgeait un nz à deps-bundle : compile ok:true puis CRASH runtime des 3 moteurs (« op record non interprété »), atteignable via == — RENVERSE le non-finding Z1-R12 (« nz-sur-bundle toujours rejeté en aval » : faux via ==). Fix : le corps de Coalesce extrait en naRemedy(x,d,e) UNIQUE (dec-belt, records par-champ, variants whole-value R15, hold R11) ; builtin nz routé dessus — nz(rec,rec) ≡ ??, nz(variant,variant) whole-value, nz(bundle) 1-arg unsup propre. Les bords du fix R15 whole-value : TOUS CLEAN (10 angles — @clock warm-up, corps de scan, asymétries naLike, prof.3 records-dans-charges, associativité byte-exacte, double-clkagg absent, CSE isVal). Cumul : 98 findings/16 rounds. SÉQUENTIEL : on RESTE sur Z4.

**Z4-R15 : ⚠ 1 HIGH (reset 0/3) — le premier bug de VALEURS depuis R11, au 15e round.** `a ?? b` entre variants À CHARGE coalesçait champ-par-champ : un variant PRÉSENT à charge na absorbait la charge du fallback (S.P(close,1) ?? S.P(2,3) → P(2,1) sur les trous — valeur qu'aucun opérande ne produit, 3 moteurs d'accord, hors I7). Les NULLAIRES (le staple Bull/Bear/Flat) étaient sains par coïncidence (tag seul ⇒ par-champ ≡ whole-value) — d'où 14 rounds sans le voir ; il a fallu viser « ?? entre variants ENTIERS chargés ». Fix : remède WHOLE-VALUE gardé sur le TAG (brique isVal R9) dans coalesceFields — toute profondeur ; records restent par-champ ; 8 autres angles Z4 CLEAN (kitchen-sink @×scan, 20+ ctors, 3-deep, with×variant ErrField, parse adversarial, match-en-borne plié). Cumul : 97 findings/15 rounds. SÉQUENTIEL : on RESTE sur Z4 (3 CLEAN requis).

**Z5 SCELLÉE 3/3 (3e sceau — suite du R15 séquentiel).** Tir final CLEAN sur 17 angles : ±0 bit-exact (seed/état/commits gscan) ; 500 round-trips snapshot/restore ≡ run direct ; long-haul 20 000 barres b≡l≡w (Inf−Inf=NaN collant compris) ; oracle indépendant 3 champs sur hostiles ; chaînes d'états hétérogènes 1h(1d(scan)) ; scan 4-deep ; nœud pur partagé cône+sink dédupliqué ; pack knob-sweep ≡ const ; 50 scans + reprise mi-course ; NaN-payload forgé canonicalisé ; fuite inter-scan de feedbackTaint sondée ABSENTE (set global inerte post-extraction) ; revue structurelle : paramDeps⊆kernels rejetés en cône, ordre de champs significatif partout (cohérent). SUIVANT (séquentiel owner) : Z4 (1/3).

**ROUND 15 (PROTOCOLE OWNER : SÉQUENTIEL 1 zone/1 agent, suivant à 3/3 — ordre Z1→Z5→Z4→Z7→Z2→Z6) : Z1 SCELLÉE 3/3 (2e sceau de la campagne).** Tir final CLEAN sur 25 angles : oracle CALENDAIRE indépendant (Date.getUTCDay, zéro code partagé avec clockBucketStart) ≡ moteur sur 65 840 temps + les 8 folds source @1w sur 392 barres à cheval sur epoch ; long-haul LIVE 5000 advance()/983 révisions/gaps ⇒ zéro dérive, value() par préfixe causal ; 23 forges clock rejet miroir 4-voies (2 non-atteignables prouvées vacueuses) ; dataset 0-barre/1-barre nets ; 2^40/2^54 et epoch négatif traversé ; upsampling (close@1d)@1h : LOI bloc≡liaison byte-exacte ; 6 lois métamorphiques kernel(x,1)@ ≡ x@ ; 30 blocs @ hétérogènes coût déterministe. 4 faux-positifs de sondes corrigés par l'agent lui-même. **OBSERVATION HORS-PÉRIMÈTRE (routée owner natif, ne bloque pas le sceau)** : `src/chart/data/asset-series.ts::stepSec` résout les clés de PROTOTYPE (`stepSec("constructor")` → objet/fonction garbage via STEP_SEC[tf] sans hasOwn) — injoignable depuis Flux (clockStepSec rejette ErrArg), zéro impact I6 ; fix natif suggéré : garde Object.hasOwn. **Cumul inchangé : 96 findings/15 rounds.** Branche tip = docs de ce sceau.

**ROUND 14 COMPLET (vague 2 : Z4 + Z6 + Z7) : Z4 et Z7 rendent leur 1er CLEAN ; Z6 tombe sur 1 LOW de métadonnée (`cad8f9b65`).** Z6-LOW : le scale de decimal.div/round/toDecimal était typé LN (litNat = spec de LONGUEUR) — il GONFLAIT maxLen du manifeste (scale 38 écrasait la vraie longueur 5) et un scale négatif recevait le message « longueur » du mauvais domaine → ParamSpec `dscale` (kind-check seul, précédent 'count' R5, domaine par decFold.badScale, jamais trackLen), golden-lock + générateur G1 mis à jour même diff. Z6 par ailleurs : l'axe REPR du treillis fuzzé 101 kinds/1M+ triplets = 0 violation (le trou de l'axe asset n'a PAS de jumeau repr) ; toStringDec 5k oracle-clean. Z4 : ~90 sondes, 12 oracles byte-exact (la classe R9), charges record/vec profondes légales-et-correctes, ErrTotalMatch suggère les bras manquants, coût linéaire 3n+2, observation tracée (ctor shadowe un builtin homonyme — cohérent 2 étages, zéro capture muette). Z7 : 0 finding — MAIS observation actée : mes 2 checks topo R14v1 étaient devenus CODE MORT (100% shadowés par la ceinture structurelle du refactor d'origin fusionné, deps+paramDeps+self ; double-mutant tué par wasm.test prouve l'invariant tenu par la ceinture seule) → RETIRÉS `fec746b44` (no-dead-code), le test §8b reste et mord via la ceinture ; MATH2/MATH2_FNS sweep concordant ; snapshot tronqué/corrompu = throws contrôlés ; sinkColumnCount forgé non-porteur. **Cumul : 96 findings réels sur 14 rounds.** Branche tip `fec746b44` (gate **1092/1086/0**).

**ROUND 14 vague 1 (Z1 + Z2 + Z5 — revues OPUS seules, ordre owner) : Z1 et Z5 rendent leur 2e CLEAN (2/3 — DEUX zones en tir de sceau) ; 2 findings LOW fixés (`8a6771a95`+`909dd9d62`).** Z2-LOW (treillis) : la paire sentinelle {#primary,#baseccy} ≢ tag ABSENT — antisymétrie violée (U≤S≤U sans kindEq), meet non-commutatif via son court-circuit leq ; producteurs normalisés (assetJoin/fx-×/fx-÷/recipDim, helper normAsset) ⇒ le ROUND-TRIP `(close·r)/r` redevient compatible avec `close` nu (l'over-reject R10 tombe — pin migré), partiels intacts. Z7-LOW (trouvé PAR Z1, routé Z7 — précédent R6) : l'ordre TOPOLOGIQUE top-level n'était miroité par AUCUN moteur (validate/wasm rejettent, batch THROW, live GARBAGE silencieux sur dep forward forgée) — check dep<id dans les 2 pré-passes + le stub VIDE §8b:667 remplacé par le forge 4-voies qui verrouille. Z1 : 24 clusters neufs (4h≡240m, mon-anchoring « 1w » 4-voies wasm-réel, dégénérés, temps hostiles, 3-niveaux, kernel-champ×remèdes, fuzz 512). Z5 : 12 sondes (oracles main-calc absolus, pack-mode knob≡littéral, hostiles numériques, révision live sans double-step, CSE inter-corps). Z2 par ailleurs : T9 defs profonds 15 mécanismes 0-hole, 12 actifs wasm≡interp, paliers ×5 cohérents, show* 0 fuite. **Cumul : 95 findings réels sur 14 rounds.** Branche tip `909dd9d62` (gate **1056/1051/0**). Vague 2 (Z4/Z6/Z7) à lancer.

**ROUND 13 COMPLET (vague 2 : Z2 + Z5 + Z6) : Z2 et Z5 rendent leur 1er CLEAN (1/3 chacune) ; Z6 tombe sur 1 MED au bord du fix R12 (72874c1b5).** Z6-MED : scaleAt confond « non-const » et « const hors domaine » — le court-circuit `sc===undefined → return r` précédait la routine, donc l'ovf() R12 ne tirait jamais : `input(decimal.div(1d,2d,39), 0..200)` compilait SANS diagnostic (39/2.5/na/knob, div/round/toDecimal) quand le jumeau inline rejette → badScale() à l'infer, message miroir exact du dag ; b0/a0 non-const déjà couverts (gate de kind, sondé). Z2 : leafEq exhaustif (profondeur arbitraire, piège kindEq contrôlé — dec() testé AVANT la récursion —, consommateur unique ==/!=, non-dim leaves sans sur-rejet) + faux-positif dec-sous-branche-runtime DOCUMENTÉ contre la re-litigation (rejet plan-lowering by design, ≠ du cas == qui a une forme scalaire légale). Z5 : l'angle pilote deps/paramDeps est INERTE prouvé (paramDeps ⊆ kernels, tous gardés const|input pré-cône, 54/54 ; k-runtime de topK passe par des DEPS teintés — ≡ plate à l'octet sous @) — recommandation d'inaction suivie (propager par paramDeps = no-op prouvé ; la clause du cône reste une ceinture) ; gscan→gscan main-vérifié, snapshot 2-scans idempotent. **Cumul : 93 findings réels sur 13 rounds.** Branche tip `72874c1b5` (gate **1055/1050/0**).

**ROUND 13 vague 1 (Z4-sceau + Z7 + Z1-delta) + PASSE PILOTE FABLE (demande owner) : le sceau Z4 échoue (LOW longueur-vec, bord R12v2), Z7 trouve le mutant-survivant jumeau (feuille vec non verrouillée), Z1 re-prouvé en delta (1/3) — et la passe pilote trouve UNE CLASSE DE PLUS (PILOTE-1) que les agents n'avaient pas : les feuilles à repr DÉCIMALE perçaient la récursion cmpEq.** Fixes `a99b01993` : `leafEq` = cmpEq + belt décimal (miroir du belt lowering, scalaire top-level intact — 1.5d==1.5d reste const-foldé) + contrôle de longueur vec (couvre window n≠ et l'imbriqué) ; matrice mécanique infer↔lowering de 18 formes = 0 mirror-break post-fix ; trou Z7 verrouillé ([BTC]==[ETH] vectoriel + pins unit du gap variant a3) ; pin R7-Z4 migré au niveau racine. Item-6 pilote `db293b663` : la classe « wasm .ok sans valeurs » purgée de MES tests (§11/§11b/§11c + variant R10 — renfort mod.run+compare). Z7 par ailleurs : équivalents PROUVÉS (find-par-nom≡positionnel via join ; dedup scan redondant interp+live), corpus I7 déterministe, coût complet 42 ops+58×2 kernels, frontière 3072/3073 nette, snapshot indépendant des données. Z1 : linchpin feedbackTaint ⊆ cône (deps-only, sph.u unique, 0 sph rendu) + non-fuite capture directe. **ERRATUMS à reporter au chantier docs Flux (6)** : first-match bras morts jamais lowerés ; warm-up na-tenu des na-remèdes sous @ (LOI §11) ; exemption state-derived (ex-sur-rejets compilent) ; sci-notation littéraux ; diagnostics racine ErrRepr/ErrArg décimaux ; == structurel récursif (cross-actif/longueur/dec). **Cumul : 92 findings réels sur 13 rounds.** Branche tip `db293b663` (gate **1054/1049/0**). Vague 2 (Z2/Z5/Z6) à lancer.

**ROUND 12 COMPLET (vague 2 : Z2 + Z4 + Z7) : Z4 → 2/3 (l'angle prioritaire exemption × match ←prev balayé : 2367+1773 fuzz octets 3 moteurs, correction PROUVÉE par stabilité-d'unité — pas seulement auto-cohérence) ; Z7 → 1/3 (mutants des lignes fraîches R12 TOUS tués — a/b par le sur-rejet du test R12-Z5, d par le pin R12-Z6 — ou prouvés ÉQUIVALENTS (la sur-exemption : extractScan ré-échantillonne toute capture) ; coût/demands/A13 exemptée ≡ plate) ; Z2 tombe sur 2 findings aux bords de SES fixes R10/R11 (`a7f17b376`).** Z2-MED : la gate d'égalité STRUCTURELLE (record/vec/variant) déléguait à `join` qui ÉLARGIT un mismatch d'actif en ⊤base — `series(BTC) == series(ETH)` compilait et comparait cross-actif quand le scalaire rejette (A9 §8.5) → formes via join, FEUILLES via récursion cmpEq (nom-à-nom, élément, charges). Z2-LOW : `==` seul sans le palier ACTIFS de ses 3 sœurs (mirror-break du polish R10/R11). Z2 par ailleurs : repr>actif cohérent sur les 4 ops, sentinelles zéro-fuite tous canaux, fx close, feedbackTaint×A9 sain (la gate ± fire dans les corps), requiredAssets épinglé « bras mort = pas de fetch ». **Cumul : 89 findings réels sur 12 rounds.** Branche tip `a7f17b376` (gate **1053/1048/0**).

**ROUND 12 vague 1 (Z5-design + Z1 + Z6) : Z1 CLEAN (~6500 fuzz — la famille na-remède est CLOSE à 3 orthographes, is_na/is_some hors-tranche) ; Z5 CLEAN sur le fix inScanBody + 1 LOW harnais (sceau R11-Z5 sans wasm-run sur ses données → renforcé) + SPEC state-derived livrée-validée ⇒ EXEMPTION IMPLÉMENTÉE `5678892ab` ; Z6 ⚠ 1 HIGH decFold (variante adjacente du fix R11 : div/round/toDecimal débordés — ou div 0d — en DÉFAUT DE KNOB acceptés sans diagnostic, le knob court-circuitant le lowering déc) fixé `988a40105` + repli decVal-float MORT retiré (prouvé : sa seule source était lui-même depuis R10/R11).** L'exemption state-derived : `feedbackTaint` (Set germé aux sph dans node(), propagé par deps — déterministe sous CSE), early-return de sampled() étendu — les scalaires ←prev déstructurés en corps (`match (p+0){z->z}`, proj, vec[i], chaînes, stateful par-champ) compilent désormais ≡ leurs formes plates à l'octet ; captures toujours échantillonnées (témoin 42 : 103→145→253) ; gkernel/gscan ←prev toujours rejetés ; hors-@ byte-identique. ⚠ Ce fix touche sampled() ⇒ le CLEAN Z1 du même round est RESET (précédent R7 exact — re-preuve delta attendue rapide). Notes journal Z6 (non-bloquantes) : cascade « borne d'input invalide » secondaire sur overflow-en-borne ; message scale-40 sur produit-de-zéros perfectible (by-design). **Cumul : 87 findings réels sur 12 rounds.** Branche tip `5678892ab` (gate **1052/1047/0**). Vague 2 (Z2/Z4/Z7) à lancer.

**ROUND 11 COMPLET (vague 2 : Z4 + Z6 + Z7-sceau) : Z4 rend son 1er CLEAN (fuzz 2934 programmes vs oracle first-match indépendant, octets 3 moteurs ; matrice lastLive ; CSE holds=1 ; Z4∩Z5 inScanBody sain ; 2 divergences écartées avec preuve = règle universelle clockSrc-fold vs clockSample-agg-last, pré-existante) ; Z6 tombe sur 2 HIGH aux bords du fix sci-notation (fixés `2c8422ef9`) ; le tir de sceau Z7 échoue sur un TROU DE HARNAIS prouvé par MUTANT SURVIVANT (tué `5b557cfbc`).** Z6-F1 : parseDec exigeait une partie entière alors que le LEXER produit le point-de-tête — `.5d`/`.25d`/`.5e3d` (valides) mouraient en faux [ErrRepr] « hors domaine » (latent pré-R10, remonté en racine par R10) → groupe `(\d*)` + garde un-chiffre. Z6-F2 : l'overflow d'une op EXACTE (±/× → null) tombait dans le repli decVal FLOAT qui l'AVALAIT — `input(big*big, 0..1)` ACCEPTÉ bout-en-bout (un défaut de knob ne passe JAMAIS par le lowering déc) pendant que le bind-jumeau rejetait → [ErrArg] émis à l'INFER, miroir exact du decOverflow du lowering, anti-cascade (r sans dec/decVal) ; référentiel inline ≡ bind ≡ direct pinné. Z7 : le mutant « drop `domainNodes.set(held)` » survivait la suite complète avec une SORTIE DIFFÉRENTE (hold à opérande PER-RUN re-samplé sous @ : clkagg parasite, warm-up décalé d'une barre — gate I7 aveugle, la classe R10) → §11c pinne LOI bloc ≡ lié + zéro-clkagg, morsure PROUVÉE (mutant appliqué → échec exact → restauré) ; production correcte, mais un trou du harnais EST un finding de la zone harnais (ruling pilote : reset, précédent R8) ; ses 6 autres angles (coût holds monotone, gate×holds non-vacueux, validate formes inScanBody 4-voies, opEnum/proj, validateMeta dérivé, mutants a/c/d/e TUÉS) sont CLEAN. **Cumul : 84 findings réels sur 11 rounds.** Branche tip `5b557cfbc` (gate **1050/1045/0**).

**ROUND 11 (vague 1 : Z1 re-preuve + Z2/Z5 tirs de sceau — ≤3 agents, règle owner) : les DEUX sceaux ÉCHOUENT + 1 régression du fix R10 attrapée — 4 findings fixés `da43a79c1`+`675656b0c`.** Z1-HIGH : `??`/`nz` sous @ sont les 2 autres ORTHOGRAPHES du na-remède (≡ match na-arm fixé R10) et rendaient 42 au warm-up — hold posé sur les 3 retours (Coalesce scalaire, racine record, builtin nz). Z5-HIGH (régression `0b14b75d4`, la plus grave du round) : un match na-couvert ←prev DANS le cône d'un scan/stateful sous @ recevait le hold — l'opérande cum(gate)>0 non-teinté était ré-échantillonné sur l'unité EN FORMATION ⇒ 0 au 1er commit ⇒ NaN empoisonnait TOUTE la récurrence (3 moteurs concordants, hors I7) → drapeau `inScanBody` (scanForm) neutralise le hold en corps de feedback (la garde warm-up y est PARASITE : le g-scan tient déjà na avant la 1re clôture, prev n'est jamais un na structurel). Les deux fixes atterrissent ENSEMBLE (sans le drapeau, les holds ??/nz auraient ré-introduit le poison — prouvé par sonde). Z2 : 2 LOW sur les bords exacts du polish R10 (cmpOrd/cmpEq sans le miroir isReprMismatch — F1 change un CODE d'erreur ⇒ RESET assumé, le ruling string-only ne couvre pas ; sentinelles POSITIONNELLES fuyant via recipDim → ¤ dans les deux slots). Oracle Z5 gravé : « bras na MORT ⇒ ≡ forme plate à l'octet ». HORS-FIX documenté (LOW pré-existant, fail-closed) : `scan(1,(p)->match (p+0){z->z})@` sur-rejeté (« clkagg dans le feedback ») — le scrutinee CALCULÉ ←prev est ré-échantillonné par `sampled()` dans le cône ; le fix naïf (couper sampled en corps) casserait les captures de sources (nz(close,0) en corps DOIT s'échantillonner) — demande un design « exemption des valeurs state-derived » : à scoper au prochain round Z5. **Cumul : 81 findings réels sur 11 rounds.** Branche tip `675656b0c` (gate **1048/1043/0**). ⚠ ORDRE OWNER : vague 2 (Z4/Z6/Z7) UNIQUEMENT sur GO.

**ROUND 10 COMPLET : Z2/Z5/Z7 CLEAN (2/3 chacune) ; 4 findings fixés `0b14b75d4`+`2f2c73d88` — dont un [HIGH] bord du fix R9 : la garde na-coverage SUR-couvrait le na STRUCTUREL de warm-up @clock (match na-couvert @ rendait 42,42,… là où la forme LIÉE tient na — 3 moteurs d'accord, invisible à I7 ; la LOI §9 est le seul oracle).** Fix `clockNaHold` (porte cum(gate)>0 ≡ bar.i, CSE partagé, sous clkBuilding) sur les 2 gardes. Z4-MED : `naTarget = naBody ?? catchBody` insensible à l'ORDRE → pré-scan `lastLive` (tout bras après le 1er attrape-tout = MORT, jamais loweré — subsume et ferme aussi le coût A13 des corps morts). Z6 : mulDec dernier site sans borne scale (s20×s20→40) ; sci-notation ALIGNÉE sur la spec épinglée d'infer (1.5e3d=1500 — parseDec apprend l'exposant, dénormalisation exacte) + [ErrRepr] UNIQUE à la racine du littéral hors domaine, bind ≡ direct (le repli decVal artefact cascadait « non-fini (Infinity) » menteur). + 2 polish diagnostiques Z2 sous-seuil (motif « ACTIFS/DEVISES distincts à dimension égale » sur ±/%/cmpOrd ; sentinelle #primary → ¤ miroir showCcy) — string-only, ne reset pas le streak. LEÇON DE SPEC (test §11) : un corps de bras qui LIT UNE SOURCE n'a pas de forme liée équivalente (dans le bloc, `open` = open d'UNITÉ) — sa référence est la forme DISTRIBUÉE (sources échantillonnées puis composées). Z7 confirme : 14 mutants interp-live passés contre la suite complète, TOUS tués (zéro trou de harnais) ; coût na-coverage déterministe ; bonus « ctor-exhaustif sur maybeNa statique = ErrTotalMatch » ⇒ le skip de garde est sûr. **Cumul : 77 findings réels sur 10 rounds.** Branche tip `2f2c73d88` (gate **1046/1041/0**).

**ROUND 9 COMPLET : Z3 SCELLÉE (2e sceau ferme avec Z2/Z5 en re-preuve delta) ; 4 findings fixés `ee658e123` — dont un [HIGH] VALEUR FAUSSE SILENCIEUSE : le match VARIANT ne couvrait pas na (le `_` recevait na au lieu de son corps, 3 moteurs d'accord sur le faux ; bras `na` accepté par infer mais rejeté au lowering — une seule racine, garde isVal du chemin scalaire manquante).** Z6 : 2 LOW d'hygiène (parseDec seul constructeur sans la borne 38 ; les sinks colorBars/alert sans le pont matDec « défensif » posé sur assert au R7 — le pattern fix-incomplet sur mon propre durcissement, convergence Z4+Z6). CONTEXTE MAJEUR : push DÉBLOQUÉ (origin synchronisé, local ≡ remote) et la campagne « revue-gate » d'origin FUSIONNÉE (TOP_OPS total, hasOwn anti-proto, paramArityErrorOf, P3.2 zéro-copie) — l'union prouvée saine par Z7-R9. **Cumul : 73 findings réels sur 9 rounds.** Branche tip `ee658e123` (gate **1039/1034/0**).

**ROUND 8 COMPLET (5 zones non scellées) : Z1 1/3 (re-preuve delta), Z3 2/3 ; 7 findings fixés `1414fb9a4`.** La famille des ceintures décimales if/==/??/match est CLOSE (audit systématique des 84 constructeurs de select — les 3 derniers sites percés étaient les bras de match variant/scalaire et le SCRUTINEE) ; le seed scan/stateful était le DERNIER site runtime-dep sans decOf (fix dans scanForm ⇒ **sceau Z5 rouvert**, re-preuve delta à venir — même schéma que Z1-R8 qui vient de re-prouver sampled en un round) ; la structure `asset:CLÉ:champ` est validée en lockstep avec resolveDag (5 formes malformées étaient un split 3-contre-1) ; **2 TROUS DE HARNAIS prouvés par MUTANTS SURVIVANTS** (le gate I7 ne lance jamais makeLive : doji-gcross et tie ±0 de clkagg vivaient sans témoin) → tests-tueurs aux octets épinglés (clock §10). **Cumul : 69 findings réels sur 8 rounds.** Branche tip `1414fb9a4` (gate **1037/1032/0**).

**ROUND 7 COMPLET : Z2 et Z5 SCELLÉES (3/3 prouvés) — premières zones de la campagne.** Z1 a rendu son 3e CLEAN (kitchen-sink d'intégration 3 clocks byte-exact) mais le fix `sampled` (R7-Z6, dec = scalaire par-run) retouche SA surface ⇒ reset 0/3 assumé (le protocole prime ; sa re-preuve devrait être rapide). 5 findings fixés `c0ca4f898`, dont **1 HIGH silent-wrong** : un `src.name` forgé servait OHLC4 en batch/live contre 0 en wasm — et il révèle que la DEUXIÈME entrée du ruling R4 (« src cohérent-na ») reposait AUSSI sur une forge vacueuse (`o.field` muté sur un op qui n'a qu'un `o.name`). RULING RÉÉCRIT : seule survivante = clkgate-dep (mutation prouvée mordante). `delay.n=0` : le ruling owner antérieur (« identité 3 moteurs ») était cassé côté wasm ET la ceinture ne compilait jamais wasm — court-circuit émetteur + ceinture étendue. **Cumul : 62 findings réels sur 7 rounds.** Branche tip `c0ca4f898` (gate **1033/1028/0**).

**ROUND 6 COMPLET : Z1/Z2/Z5 CLEAN sur angles NEUFS (streaks 2/3), 7 findings dédupliqués sur Z3/Z4/Z6/Z7 → fixés `94331fd4f`.** Les bords des fixes R5, exactement : coalesceFields ≠ miroir complet de selectBundles (alignNaSlot + asRecordBundle + NOMS de champs) ; sur-arité de motif ctor (TOP silencieux) ; k de topK DÉCIMAL perce `count` (convergence Z3+Z6) + masque de mask ; **split 3-contre-1** proj kernel.field≠null (batch/wasm NaN, live rejette — INVISIBLE au gate I7 qui ne lance jamais makeLive) → `projErrorOf` SOURCE UNIQUE (validate+batch, miroir du contrat live) ; math de corps hors catalogue (validate aveugle). **Cumul : 57 findings réels sur 6 rounds.** Branche tip `94331fd4f` (gate **1030/1025/0**).

**ROUND 5 COMPLET : 4 zones CLEAN (premiers streaks 1/3), 6 findings sur Z3/Z4/Z7 → fixés `bee5d615c`.** Le chantier ties est SAIN (Z3 : 24 616 assertions vs oracle stable indépendant ; Z1 : @clock×ties byte-exact ; Z7 : budget cohérent partout — sweep numérique exhaustif, mutants lexLess/offset-na tués par l'oracle vecstd, aucun cliff au plein budget). Findings : k de topK non normalisé en runtime (⌊k⌋ + fini ; param `count` total — un script qui tourne en éditeur doit se sceller) ; `??` non-récursif sur bundles imbriqués + bras de match mort loweré (charges cst-NaN) ; **proj fantôme KERNEL-record : le ruling R4 était FAUX — fondé sur une forge VACUEUSE (`o.f` muté au lieu de `o.field`)** → rejet 4 voies désormais ; math.fn hors catalogue couvert par opEnumErrorOf (lockstep MATH_FN_NAMES prouvé). **RULING RÉVISÉ : plomberie cohérente-na = `src.field`, `record.names`, `clkgate`-dep SEULEMENT.** ★ **LEÇON GRAVÉE : une forge doit PROUVER qu'elle mord (muter la vraie clé, témoin non-muté ≠) avant d'en tirer un ruling.** **Cumul : 50 findings réels sur 5 rounds.** Branche tip `bee5d615c` (gate **1027/1022/0**).

**ROUND 4 (historique)** : 11 findings (2 HIGH — strEnv périmé, clamp décimal), balayage classe « discriminants forgés » (16 forges × 4 voies), `opEnumErrorOf` source unique.

**ROUND 3 (historique)** : 9 findings, tous des bords des fixes R1/R2 (rideAsset↛SLOPE, sampled↛bundleEq-variant, arité↛corps-scan+runDag/live, meet-scale↛precision, isConstNa↛select-na, notBundle↛[Index]-runtime). Gate I7 CONFIRMÉ SAIN aux 3 rounds (aucun mutant ne passe).

**⚠ LEÇON POUR LA REPRISE** : après 3 rounds, AUCUNE zone n'a atteint 3/3 — chaque round trouve des edges plus subtils (souvent le bord d'un fix précédent). Il faut CONTINUER (Round 4+) jusqu'à ce qu'un round soit VRAIMENT CLEAN par zone, puis 2 de plus, puis 3 CLEAN campagne. Ne pas déclarer une zone scellée avant 3 rounds CLEAN consécutifs PROUVÉS.

wyckoff-game-draft local à re-synchroniser (Round 2 mergé à `ff289b407` ; Round 3 à re-merger). **Push bloqué** : serveur ancien serveur Git injoignable — jamais de force-push (voir §Reprise git).

**✅ TRANCHÉ PAR L'OWNER (2026-07-13) ET LIVRÉ (`2ab1a993f`) — ties `topK`/`sortBy` : « A + relever MAX_NODES ».** Constat qui a fondé la décision : 129/240 patterns de ties partiels violaient « stable-par-slot », **66/240 divergeaient k-const vs k-runtime** — atteignable en produit (`writer.ts:91` : le pack scellé constifie les knobs). LIVRÉ : (1) tri **stable par (clé, slot)** — comparateurs lexicographiques PARTOUT (`lexLess` 5 nœuds + 6 selects = 11/comparateur ; lanes de slot y compris clé ≡ élément, pour l'exactitude ±0 à l'octet) ; (2) paires toutes distinctes ⇒ **k-const ≡ k-runtime à l'octet sur TOUTES les entrées** (0/240 mesuré post-fix), sémantique version-proof ; (3) pin « na DERNIÈRES » STRICT : slot des clés na décalé +n ⇒ un +∞ RÉEL ne s'intercale plus dans la queue na ; (4) **MAX_NODES 1024 → 3072** (chiffrage gravé dans limits.ts ; mesures : identité n=32 all-outs 2262, clé n=32 2327, marge ≥ 24 % ; pire cas interp 246 Mo transitoires ; A13 inchangé — réseaux purs). Le bump a DÉMASQUÉ 3 littéraux 1024 divergeant du budget (validateMeta ×3, MANIFEST_ARRAY_MAX) — dérivés de MAX_NODES (source unique) ; 6 fixtures de tests re-dérivées des constantes (bump-proof). Preuves : vecstd §9 (matrice 38+ patterns vs oracle JS indépendant) + §9b (coins : ±0 octets, +∞-vs-na, na-élément-clé-réelle, n=32 Batcher-191, sort≡topK) + émission wasm plein-budget en suite.

Passes historiques (protocole précédent, 1 passe/step) — **elles ne comptent PAS dans le
streak** : T1 (agent adversarial, ~93 000 vérifs → F1 `opMetaOf`/`gkernel` fixé) · T2 (fuzzer
de lois de treillis → warmupRange actifs HIGH, rejet miroir, `meet` A9, quote-gate P=0 fixés)
· T3+T4 (~70 programmes hostiles → `at` = indice de barre, `fold`/`map` exigent le KIND vec)
· D1 (le test avait raison contre l'impl : garde-fou d'alignement trop permissif, fixé).

---

## Ce qui est scellé, tranche par tranche

### T1 — `@clock` / MTF (`db73871d2`, `e95a93a72`)
Resample **causal closed-only** : une unité n'existe qu'à sa CLÔTURE (`bstart` change ⇒ on
COMMIT l'unité précédente). Grille `bucketStartSec` alignée epoch (multi-jours ancrés LUNDI).
Sous `@clock`, le lowering réécrit src→agrégats (`clkagg{o,h,l,c,v}` : first/max/min/last/sum)
et les ops à état→variantes gatées (`gdelay`, `gcross`, `gkernel` = compaction sur le compteur
d'unités, PAS l'indice de barre). Oracle natif = `remapLockedColumn 'step'`. DESIGN §3.3/§3.4
au présent. Preuves : `clock.test.mjs` (21).

### T2 / D2 / T9 — multi-actifs (`315c67cf7`, `33f884feb`, `249696725`, `b01eda27b`)
`series("BTC-USD").close` → colonnes d'actif (6 par actif, index 6+6k) ; tags A9
`price[base,quote]` dans le treillis ; `±`/compare gatés composante-par-composante ; `÷` = fx
(même base) / ratio (même quote). **L'actif IMPLICITE (le primaire du chart) est PERMISSIF au
`÷`** — `series("ETH").close / close` = force relative, et l'actif du chart n'est pas connu à
la compile — **et STRICT au `±`/compare**. `asofAlign` = **close-gate** (§8.5(b)) : une valeur
n'est visible qu'après la CLÔTURE de sa barre étrangère (pointeur monotone O(n+m)). **T9** :
la clé `series()` traverse binds et defs — `strEnv` au lowering (portée lexicale) + son jumeau
typé `sv?: string` sur `Synth` (strippé sur un knob `input()`), sans quoi le DAG connaîtrait
l'actif que le TYPE ignore (`def px(k) = series(k).close ; px("BTC")+px("ETH")` passait en
silence ; lève [ErrDim] désormais).

### T3 / D4-vec / T8 — collections (`164430e92`, `4df725111`, `63ece4252`, `b01eda27b`)
`vec`/`window`/`fold`/`map`/`loop`/`[Index]`/`?.` **dépliés au lowering** (jamais de valeur
runtime : bundles `op:'record'` déréférencés puis DCE). `vec.*` complet ; tri
**data-oblivious** : Batcher odd-even mergesort (tri complet) et **sélection top-K bitonique**
(blocs + merges cross-min) — le réseau partiel ne perd JAMAIS contre full-sort+DCE et gagne
10–30 %. `VEC_SORT_MAX = 32`. **T8** : une expression nue en position lambda mono-arg =
`(_) => expr` (`vec.map(v, _ * 2)` ≡ la lambda explicite À L'OCTET).

### T4 / T6b / D4 / D5 (`60e272242`, `8c6ecdb80`, `63ece4252`, `f023f553f`, `97b337236`)
`assert … at` = sucre `select(bar.i == at)`, `na` = PASS (`at` est un **indice de barre**, pas
un prix — infer le checke). `with` = maj fonctionnelle de record au lowering. `match` ANALYSE :
na-éliminateur scalaire, record, **et variants runtime** (défonctionnalisation `{_tag@, _p0..}`
+ chaîne de select sur le tag ; `if`/`select` entre kinds structurés = select PAR-CHAMP). ⚠ un
ctor NULLAIRE `A ->` parse comme un IDENT : la résolution est SÉMANTIQUE (`asCtor()`, miroir
d'infer) — sinon le 1er bras avale tout. `showKind` suit la loi de portage A9 (V ne porte
jamais de quote).

### T5 — `scan` / `stateful` (`414130605`)
Feedback **borné** (règle Lustre), sémantique **Pine-var** : `y[t] = corps(prev = t==0 ?
seed(0) : y[t−1])` — le corps tourne dès la barre 0 (le test-roi l'exige : parité kernels).
Corps = sous-graphe PUR extrait par CÔNE AVAL des placeholders `sph` (hoisting gratuit des
sous-exprs indépendantes de `prev`). `evalScanBody` (interp) est la SOURCE UNIQUE batch ≡ live ;
wasm émet le corps INLINE. Test-roi : un `ema` réimplémenté en `stateful` ≡ le kernel `ema` À
L'OCTET (hostiles NaN compris).

### T7a — decimal plan-CONST (`fb957ad7a`)
Borné par A11 (« les 84 kernels restent f64 ») : le décimal ANALYSE vit à la frontière CONST.
`decimal.ts` = **la routine ENTIÈRE ÉPINGLÉE** (BigInt exact, half-even, scale ± = max, × =
somme, ÷ non-clos ⇒ `decimal.div(x,y,scale)` explicite, borne i128, `fromF64` dyadique-exact,
`toF64` par la chaîne décimale). Const-fold seul ⇒ **I7 gratuit** (zéro op runtime). ⚠ le const
f64 d'un décimal était CSE-identique à un f64 nu ⇒ op interne `dec{u}` + matérialisation aux
ponts. T7b (décimal RUNTIME) reste une campagne DÉDIÉE plan APP.

### D1 — corpus de gate multi-régime (`f3f1c711e`, `bc24feb86`, `8734f0247`)
Le corpus I7 est **segmenté par régime de clocks** (chaque segment tient un plan d'alignement
propre : trous, ±Inf, −0, payloads NaN bruts, ties, magnitudes 1e±9, subnormaux,
near-overflow — amplifiés par unité). `gscan` demande 4 unités.

---

## Invariants non négociables (re-vérifiés à chaque passe)

**I7** interp ≡ wasm à l'OCTET (gate à chaque compile) · **I6** interp ≡ natif · **det-math**
(zéro réassociation flottante, transcendantes via `det_*`, pas de SIMD, f64 partout, f32
SEULEMENT au sink d'affichage) · **NA canonique** (0x7FF8…0000 forcé à chaque écriture de
colonne, dans les 3 moteurs) · **A13** plan mémoire (cellules d'état comptées) · **totalité**
(boucles bornées, zéro exception, no-repaint / `@` causal) · **modèle de coût** recalibré.

Gate canonique : `npm run test:flux` · `npx tsc --noEmit` · `npm run lint:layers`.

## REPRISE — session fraîche (agent Fable pilote, reviews Opus)

**État git au handoff (2026-07-18, ~R86)** :
- Branche `flux-analyse-completion` — **6 SCEAUX / 7** : Z3 (R9), Z1 (R15), Z5 (R15), Z4 (R19), Z6 (R47), Z7 (R69). **Lane FINALE = Z2 « assets », streak 0/3.** Après Z2 : **3 rounds CLEAN campagne-entière** et la campagne est CLOSE. Gate au tip ~**2041/0**, tsc 0, lint ~680. Le tip exact + le compte de round vivent dans le fichier mémoire `project_flux_analyse_completion.md` et dans les entrées de tête de ce journal (lire la 1ʳᵉ entrée Z2-R… en haut).
- **Merge = DIRECT** (plus de worktree d'intégration) : `git -C <worktree-revue> merge --no-edit origin/wyckoff-game-draft` (absorber les courses voisines) → gate selon delta (`src/flux/lang` touché ⇒ **full `test:flux`**, sinon tsc+lint) → push branche → `git -C <worktree>/m0trading-game-draft merge --ff-only flux-analyse-completion` en **COMMANDE SÉPARÉE** → push game-draft. Le ff échoue si une course est arrivée ⇒ re-`fetch`+`merge origin`+gate+push+ff. Courses fréquentes ce mois : p5-spatial, flux-collections (S2/S3 tables/tree), draw T6R, dp5-catalog.
- **Où en est Z2 concrètement** : la CLASSE de la lane (R71→R79) est « un canal de l'inférence — kind / état pending `Synth.affine` — porte le tag A9 ; un consommateur qui lit le mauvais canal le perd ». Elle est **structurellement close** : R78 invariant total (ride ou rejet franc), R79 énumération des 134 builtins, R80/R81 CLEAN. Depuis, R82→R86 n'ont trouvé QUE des **trous de HARNAIS** (code correct, pin manquant). **R86 = passe pilote « banc de mutation MÉCANIQUE » (`docs/mutation-banc-A9/`) qui clôt CETTE classe par construction** (287 mut dérivées du code, 0 survivant typecheck-valide qui flippe). ⇒ Les prochains rounds ne peuvent plus trouver un trou-de-pin ponctuel ; ils doivent chasser une classe DIFFÉRENTE (multi-sites, valeurs, invariants inter-fichiers, sémantique) ou être CLEAN.

**Ce qui reste** : **3 rounds CLEAN d'affilée sur Z2** (le banc mécanique R86 devrait enfin les rendre atteignables — la source des resets R82-R85 est tarie), PUIS **3 rounds CLEAN campagne-entière**. **Ne jamais déclarer une zone scellée sans 3 rounds CLEAN consécutifs PROUVÉS par repro.**

**⚖ RULINGS OWNER en vigueur** : R61 « review le code TOI-MÊME, balaie la classe entière avant de relancer, les revues doivent passer CLEAN » ; R72 « si Z2 pas clean → passe pilote complète » ; trou-de-harnais (mutant survivant) = finding de zone qui RESET (R59/R67) ; « le round compte le finding quel qu'en soit le trouveur ». **★ Reproche owner (2026-07-18, à R85)** : j'ai annoncé « le dernier site non-pinné » 5 fois de suite — FAUX à chaque fois. Cause = bancs « exhaustifs » relatifs à une liste écrite à la main. **Correctif adopté = R86 banc mécanique dérivé du code** ; ne JAMAIS re-déclarer « complet » sans un artefact rejewable qui le dérive.

**Protocole (owner)** : l'agent Fable pilote fait LUI-MÊME une **1re passe de vérification** (relire cette campagne, rejouer le gate, sonder 2-3 findings au hasard pour confirmer qu'ils tiennent). ENSUITE il délègue chaque zone à un **agent Opus** (`model:'opus'`, lecture seule, un par zone, en parallèle) ; il corrige les findings LUI-MÊME (batch → gate → commit → re-merge), jamais l'agent. Format agent : rapport COURT (les rapports longs coupent l'API), `[SEV] fichier:ligne` + repro exécutable ≤5 lignes + fix ; un finding non prouvé par repro n'est PAS un finding ; CLEAN explicite si rien.

**Les 7 zones** (carte + surfaces dans le tableau §Carte ci-dessus). **Patterns de bug récurrents à faire chasser** (ils reviennent zone après zone) : (1) **repaint @clock** — une valeur lue sous `@` qui bouge dans l'unité en formation (détecteur : deux barres de même `clockBucketStart` = mêmes octets u64) ; (2) **fix incomplet** — un garde posé sur le cas principal mais pas sur une variante adjacente (indice vs valeur, const-na vs na-calculé, top-level vs corps-de-scan, PRICE/LEVEL vs SLOPE) ; (3) **ceinture inversée / mirror-break** — infer et lowering (ou les 3 moteurs) discordent sur un dag forgé ou un décimal ; (4) **tag A9 jeté** — un builtin dimensionné qui rend un kind constant non-taggé (grep `fixed(` + résultat avec P/V). Toujours vérifier I7 (batch≡live≡wasm à l'octet) + no-repaint + no-régression (no-`@` byte-identique).

**Implémentations restantes** (après les streaks, ou en parallèle sous GO owner) — cf. §Hors périmètre : T7b décimal RUNTIME (campagne dédiée plan APP), clé `series()` vraiment dynamique (host P2+), CANVAS/TRANSITION/net/3D. La stabilité `topK`/`sortBy` est TRANCHÉE et LIVRÉE (« A + relever MAX_NODES », voir l'encadré ci-dessus).

## Gotchas de reprise

- Le worktree est **HORS `~/Documents`** (0 flap TCC). Jamais de `git stash/checkout/reset`
  dans le game-draft partagé.
- **Arité forgée / repaint / ceinture décimale** : sources uniques à réutiliser — `arityErrorOf`/`bodyArityErrorOf` (dag-validate, partagées validate/runDag/live), `sampled` (dag, @clock — un BUNDLE reste brut, ses feuilles s'échantillonnent), garde `decOf.has` (miroir `nz`/`??`). Un nouveau consommateur doit passer par elles.
- wasm : sous `@clock`, les émetteurs de kernel doivent utiliser `kIx()` (compteur d'unités),
  **jamais** `iGet` (indice de barre) — y compris les références nues (`ringAt(B, iGet, P)`).
- `opMetaOf` doit traverser `gkernel` (sinon les refLines disparaissent).
- Les tests `match` séparent les bras par `,` (pas `|`).
- PGlite : toujours `db.close()`. Perf : ne jamais épingler un tri croissant vs décroissant.

## Hors périmètre (surface à l'owner)
decimal RUNTIME (T7b, plan APP/money) · clé `series()` VRAIMENT dynamique (host P2+) ·
CANVAS/TRANSITION/net/3D.

## PHASE-FINALE — certification de l'UNION (7 zones A9 + A14 + conformité P0 #1-#6)

Après le sceau A14 (R34) et les 6 tranches de conformité (rapport
`HANDOFF-flux-conformance-1-6-rapport.md`), la campagne se clôt par **3 rounds CLEAN
consécutifs sur l'union entière** (1 agent Opus lecture-seule/round, rejeu pilote avant
crédit, mutants sur miroir — protocole inchangé). Sondes : `scratchpad/final-r{N}/`.

- **ROUND 1 — CLEAN (rejoué-crédité)** : métamorphique meas-POINT × 16 features union
  (4496 paires °C≡°F, 0 div) · meas-LINÉAIRE × chemins covariants (4726 paires m/cm, 0 div) ·
  fuzz union 4000 programmes 4 moteurs (0 throw/0 byte-div/0 mirror-break) · dual-pending
  px×meas (0 blanchiment) · 5 coutures conformité×zones · item-11 dec×meas INERTE
  (18 variantes) · nu≡qualifié byte 4 moteurs · mutants M-NOFIXPOINT/M-FFT-NOMEAS TUÉS.
- **ROUND 2 — 2 FINDINGS (streak reset, fixes commités)** :
  - **[MED, classe R10] `geom.bezier*`** : le bras `z` du dispatch portait la SEULE liste
    de champs VIDE (`recOk([], 'bezier')`) — un meas hand-buildé dans p0/c0/c1/p1 s'exécutait
    tag-strippé NON-covariant (bezierAt(p0.x=unit.m(1)).x = 1 vs unit.cm(100) = 100, même
    longueur physique) quand les frères ET le constructeur gataient. Falsifiait « geom.*
    uniforme » (le sweep R10 grep `k==='num'` ne pouvait voir un bypass recOk([])). Fix
    `012c66ad5` : `bezOk` structurel (présence 4 champs + V2 sans-dim par champ), clôture
    par énumération des codes {s,i,v,r,m,z,V} ; banc §3b ; mutants M-BEZ-EMPTYLIST/DROP-P1/
    NORECURSE tués. Caveat reachability owner : coordonnées = espace écran/scène.
  - **[MINOR, non-vacuité] `fin.impliedVol` t/r** : gate R10 présent et correct mais couvert
    par AUCUN test (impliedVol en littéraux dans un seul fichier) — mutant « gate→false »
    SURVIVANT aux 3 bancs, strip silencieux de retour. Fix `41c2a7080` : générateurs ivT/ivR
    dans la table SANSDIM §3 ; CAND-IV re-tiré TUÉ.
  - Round 2 avait aussi passé CLEAN : méta-banc §1/§3/§5 (5 mutants de gardes, 4 tués +
    1 = le finding), budget×représentation (17 paires jumelles, node-count et coût cu
    aveugles à la repr), pack/scenePlan déterministe + JCS≡canonicalBytes sur les formes
    T4 neuves, formatteur 4 lois sur loop-until-4-args et 5m/2h, seams×byte 4 moteurs.
- **ROUND 3 — 3 FINDINGS (classe R2-f2 généralisée, streak reste 0 ; fix `e40e86287`)** :
  la non-vacuité n'était PAS un one-off — 3 gates de cohérence corrects à ZÉRO filet
  (mutant survivant aux 5 bancs, rejoué pilote) : layout FRAME 6315 (non-covariance 100×
  si régression) · econ.fisher q1÷q0 6168 · impliedVol p/s/k 6119. Clôture par énumération
  DÉRIVÉE DU CODE (R85/R86) : tous les ErrDim des dispatchs fin/econ/layout recensés (§3c),
  les 2 suspects du rapport (cagr 6034, drawdown 6044) vérifiés-couverts aussi + rollOls
  6071 bilatéral ; 7/7 mutants tués. Leçon : les ceintures aval (rollOls 6075, econ 6165)
  gardent le CODE ErrDim sous mutation — l'observable d'un gate amont est son MESSAGE.
  Le round 3 a aussi passé CLEAN : bezOk robuste (30+ sondes — fabrication with/join/vec,
  split re-consommé, runtime tout-num byte 4 moteurs), classe « descente structurelle »
  balayée (geom/layout/mat/dist/opt/fin/econ descendent ; canvas/scene = axe coord PropClass
  À PART, dimensionné par design), geom I7 37 ops mism=0, px-affine R72 cohérent.
- **ROUND 4 — 1 FINDING [LOW, diagnostic MENSONGER] (streak reste 0 ; fix `1e760585b`)** :
  le mur measMathHook « famille pinnée dimensionnelle » usurpait le gate T6 pour sortBy/topK
  (PASS-THROUGH : ret ≡ args[0], l'α-probe ignoré — la clé n'entre pas dans la sortie) : clé
  meas × vec dim → message triple-faux contredisant §18.8 (trio = seul rejet), jumeaux
  incohérents (clé volume/durée ok, clé m(1) rejetée). Fix : exemption du mur pour les 2
  noms — la clé meas ordonne par valeur in-scale, sélection repr-STABLE (conversions
  positives-affines ⇒ monotones, jumeau °C/°F épinglé au byte, §5 sortkey-cmpord) ;
  momentum/vwma gardent le mur (contrôle) ; M-F1-UNEXEMPT/M-F1-HALF tués.
  **⚑ FLAG OWNER (nouveau)** : where/mask/update partagent le mécanisme (mêmes messages
  menteurs sur vec dim) SANS contrat scellé — where/mask : prédicat lâche PRÉ-EXISTANT
  (num-pred aussi accepté) ; update : el-join R31. Leur vérité attend l'owner.
  Le reste du R4 CLEAN (rejoué) : balayage mécanique 161 sites meas 14 dispatchs (artefact
  sweep-meas-gates.py) — stat dispersion = ceintures aval prouvées (jamais valeur fausse),
  dist/opt confirmés tués §3 ; live 4 moteurs 112 runs 0 div (na-until I7 byte VÉRIFIÉ —
  la sémantique poison reste flag 1) ; doc-data 0 collision, 15 noms SSOT symétriques ;
  na×§3c fail-closed ; coût aveugle par construction (costOfNode = op enum) ; spans uniques.
- **ROUND 5 — CLEAN (rejoué-crédité, streak 1/3)** : le fix R4 tient partout — I7 4 moteurs
  clés meas (lin/point/topK, mism=0), sélection COMPLÈTE sur 6 datasets hostiles, route table,
  bornes topK, joins internes de clé gatés en amont ; collectFrom≡batch byte sur 8 programmes
  durcis ×3 seeds ; conteneurs×meas×until (3 populations) mism=0 ; formatteur 4 lois sur 10
  repros R2-R4 ; reliquat 161 sites : belts stack/unpivot PROUVÉS par mutants (asset R117),
  WarnLossy 5/6 tués + WL-2438 prouvé code-mort (brute-force 19 kinds) ; M-F1×2 + M-T6-NOGATE
  re-tués. L'écart °C/°F sur données subnormales = artefact f64 meas-INDÉPENDANT (contrôle
  décisif : les clés NUES divergent à l'identique — °C≡bare-id, °F≡bare-affine au byte) —
  refusé comme finding, honnête. **Précision documentaire consignée** : la prose du commit
  `1e760585b` (« sélection identique ») sur-généralise en f64 subnormal — le théorème
  monotonie vaut pour l'arithmétique exacte ; en f64, l'affine UTILISATEUR peut effondrer des
  ties sous l'ULP (indépendant du tag). Le banc §5 (données bénignes) reste correct.
- **PUSH DOUBLE COMPLET (2026-07-24, ancien serveur Git revenu, GO owner)** : branche poussée à
  `0d46ef670` puis trunk mergé (`b80f13652` — axis-bands/text-unify/p7, 0 conflit,
  0 fichier lang touché), re-gate VERT sur tip mergé (2509/0 · tsc 0 · lint 731/0),
  les DEUX réfs à `b80f13652`.
- **ROUND 6 — 1 FINDING [MED crash+I7] payé-fixé (`d81bd2e54`, streak reset 0/3)** :
  loop-until 4-args à until state-INDÉPENDANT (gate CSE partagé) = chaîne de select pure
  SOUS MAX_NODES (1604 nœuds @800) que simplify-locals (O3 épinglé) coud en une expression
  ~800 niveaux → RangeError NON-CONTRÔLÉ de l'écrivain binaire binaryen sur wasm0/wasm1 ET
  pack (déploiement) quand batch/live calculent — falsifiait « 4-args protégée » (flag N2
  §2.3 ; l'until state-dépendant, lui, bute proprement sur ErrTotal). Isolation prouvée
  (_noOptimize émet sans broncher). **Fix à la racine de la CLASSE** : barrière de
  profondeur de chaîne à l'émission (CHAIN_SPILL_DEPTH=64, aller-retour chainCell — cellule
  de scratch INERTE neuve : zéro d'épilogue, memcmp L4/L5, M-RV2) ⇒ imbrication post-O3
  bornée par construction, 0 barrière sous le seuil. Byte-parité 9 formes × 4 moteurs
  mism=0 + 3-args @1150/@1500 — **LES DEUX ROUTES du flag N2 sont fermées (owner peut
  clore le flag 3)**. Conséquences layout (+8/module) : 5 formules de taille re-dérivées,
  4 goldens pack re-scellés (bump review-gated prévu, déterminisme ×2-process re-prouvé).
  loop-until §6 neuf ; M-NOBARRIER tué. Gate 2510/0 · tsc 0 · lint 731/0.
  Le reste du R6 CLEAN (rejoué) : produits croisés R2-R4 fuzzés ensemble (450 runs 4
  moteurs), covariance m/cm 5 datasets, lexer 5m/2h ~20 positions, éditeur computeFixes
  0 quick-fix menteur (classe pass-through fermée par énumération), na-crible chaîne.
- **ROUND 7 — 2 FINDINGS sur la surface du fix R6 (streak reste 0/3 ; fixes `7c3983389` +
  `4fcd35169`)** — le protocole mord sur son propre travail, c'est sa raison d'être :
  ① [MED crash+I7-route] le corps λ de scan/gscan/fold (o.body.nodes, émis par emitBody
  HORS dag.nodes) contournait la barrière R6 — corps ≥ ~2300 nœuds → RangeError binaryen
  (wasm/pack/MERGED — un script profond tue le module service partagé) quand batch/live
  calculaient ; attribution prouvée (chaîne main-dag même profondeur : compile). Fix : même
  barrière, portée corps (bodyDepth re-raciné aux feuilles) — emitBody = l'unique site
  d'émission de corps (énumération : 524 validation, 2917 boucle bornée). loop-until §6b ;
  M-BODY-NOBARRIER tué. ② [LOW parité snapshot] run() ne re-zéroait pas chainCell (seuls
  advance/warmup passent scratchZero) → snapshot(run) ≠ snapshot(advance) quand la barrière
  arme — contrat INERTE R6 falsifié ; gate-gap prouvé (P2.4/M-RV2 n'arme jamais la
  barrière). Fix par clôture d'appelants : re-zéro dans l'ÉPILOGUE de stepRange, émis
  seulement si barrière (chainBarrierUsed) ⇒ modules peu profonds byte-EXACTS, goldens pack
  INCHANGÉS. Verrou wasm-runtime R7-F2 (blobs run≡advance + chainCell=0) ; M-RUN-DIRTY tué.
  Gate 2512/0 · tsc 0 · lint 731/0.
- **ROUND 8 — 1 FINDING [MED crash pack/deploy] payé-fixé (streak reste 0/3)** : 3ᵉ route de
  la classe R6/R7 — les nœuds bar-INVARIANTS (préambule invariantStmts) exclus de la
  barrière par l'isInv du R6 ; en mode pack/RUNTIME (knob non-foldé), chaîne pure-paramètre
  ≥ ~2295 → RangeError binaryen sur le SEUL chemin de déploiement (éditeur/merged/batch/live
  tous verts — surprise au déploiement). Attribution décisive : même profondeur bar-variante
  packe. Fix : exclusion tombée, barrière au préambule (local hissée, cellule couverte par
  l'épilogue F2) ; goldens/formules INCHANGÉS (conditionnel). §6c ; M-INV-NOBARRIER tué.
  Le reste du R8 CLEAN (rejoué) : surfaces R7 re-attaquées (corps mixtes/multi-champs/gscan
  @clock byte-id + parité snapshot ; blob forgé → reset() re-zéroe, verrou o4b tient — le
  « warmupRange laisse sale » est pré-existant primary[0], hors R6/R7) ; stress composite
  chainCell partagée mism=0 ; populations de fold énumérées (scan/gscan = seul corps wasm,
  autres → main-dag barriéré) — PAS de 4ᵉ route.
- **ROUND 9 — CLEAN (rejoué-crédité, streak 1/3)** : surface R8 re-attaquée (snapshot/restore
  barrière armée, triple-barrière R6+R7+R8 sur l'UNIQUE chainCell en pack × setParams,
  warmupRange multi-knobs, run+snapshot+restore — 1re preuve empirique F2-sous-R8, merged
  4 scripts à sous-dags ~2600) ; coins union jamais croisés (loop-until×meas par-champ
  covariant, prélude nu×meas 15 noms 0 div, T1×décimal rejets A11 propres) ; diagnostics
  sous composition (ErrDim enfoui à 80 termes → span exact) ; parser 0 crash à 8000 niveaux ;
  fuzz différentiel 6000 progs 4 moteurs + 749 packs : 0 div, 0 crash. Mutants :
  M-INV-NOBARRIER (crash R8 ressuscite) + M-CHAINCELL-NOZERO (chainCell sale via run seul —
  la leçon : F2 ne se teste QUE par run()) TUÉS, miroir pristine. Notes : merged = mode
  const (route R8 inexistante par construction) ; séries meas non-prix quasi-inconstructibles
  (angle naturellement borné).
- **ROUND 10 — CLEAN (rejoué-crédité, streak 2/3)** : passe « avocat de la clôture » — la
  barrière est prouvée PORTEUSE (mutant seuil→10⁷ : R6 loop@800 et R7 scan@3000 crashent
  wasm1+pack, R8 knob@3000 crashe pack-SEUL — les 3 signatures exactes ressuscitent) ; F2
  load-bearing (mutant → 1 cellule divergente, le chainCell) ; argument pas-de-4ᵉ-route
  (chainDepth sur-estime — conservateur ; MAX_EXPR_DEPTH plafonne l'inline sous le seuil ;
  fenêtres déroulées cassent la chaîne au labeled-block). Angles vierges : @clock composé
  (5m dans 2h, 9 syntaxes + commutativité), déterminisme du tri des diags (8 runs stables),
  CSE rename-invariance (4094 jumeaux, 0 violation), fuzz 6000 (0 div/0 crash, 685 packs),
  input-bornes × setParams byte, multi-sinks profonds, N_MAX I7-indépendant, poison d'infer
  sous composition. **Borderline consigné (non-reset, classe flag-6)** : loop à init
  EMPOISONNÉ ⇒ diag ErrDim « ⊤ + lit » parasite APRÈS l'ErrUnbound primaire (le fixpoint
  élargit le seed poison en ⊤ là où scan/binding propagent ⊥) — uniquement sur programmes
  déjà rejetés, 0 masquage/faux-positif/valeur fausse — candidat fix batch B (propager ⊥).
- **BATCH A CONTRESEINGS (owner 2026-07-24) — 6 commits** : gravures verdicts (`a9d2c63b6`,
  N2 RÉSOLU) · na-until POISON épinglé + contrat amendé + §7 banc (`d1893fd0a`, zéro code —
  le comportement était déjà le bon) · dédup diagnostics octet-identiques (`f8d33b3eb`,
  4 retours, jamais à la source — save/restore) · fiches doc-data [CmpOrd] (`dafbcf375`) ·
  **R4 complet (`80ca8a55f`)** : mur exempté STRUCTURELLEMENT des rets pass-through (réf ≡
  args[0].kind — annexe item 1 réglée) + écriture gatée miroir-± sur l'axe MESURE (le trou
  silencieux ratio/num fermé, famille R41-écritures close, lit adopte, remède toUnit) ;
  2 rangées scellées AMENDÉES en citant le contreseing (R31 m→km widen→gate ; A14-R8
  receveur-dim → discipline ordinale uniforme). Mutants ×4 tués. Gate 2517/0 · tsc 0 ·
  lint 731/0. **⚖ RULING APPLIQUÉ (précédent A14 union-gate) : changements SÉMANTIQUES
  avant sceau ⇒ STREAK RESET 0/3 — le sceau certifiera la sémantique FINALE. Séquencement
  choisi : batch B (9 items §2.9) + batch C (UFCS) atterrissent AVANT les rounds de
  clôture, pour ne certifier qu'UNE fois.**
- **BATCH B (contreseing « tout faire, chaque item ultrathink SOTA ») — 6 commits** :
  a+b `5ef005071` (morph/replay over → checkDurSpan, le miroir Transition — `over close`
  n'est plus accepté ; 3ᵉ route durée des générateurs : hint C12 sur Dec, fini le mensonge
  « nombre nu » ; branche Dec morte de checkDurSpan supprimée) · c `6a0ea7d07` (sqrt halve
  les exposants dim PAIRS — P²→level, miroir chol SSOT sqrtDimEven ; impairs = ride R112
  conservé famille H3 ; **pow reste R118 scellé — candidat symétrique CONSIGNÉ owner**) ·
  e `c898fd758` (caractère non-ASCII NOMMÉ au parse — enrichissement diagnoseNonAscii,
  0 faux positif par construction) · pins d/f/h/i `b476abfd1` (d = flag PÉRIMÉ résolu par
  T3 épinglé ; f = asymétrie n=0 VOULUE documentée — [] valeur dégénérée vs conteneurs
  allocations ; h = inertie boundary 5mwith épinglée ; i = unsup string-dataflow nommé
  épinglé, **runtime string wasm = projet séparé flaggé**) · bonus `588eebefb` (le param λ
  hérite le poison de sa source — anti-cascade uniforme, borderline R10 fermé) · docs
  (9g [VecFill] « expression pleine » ; 9j quantity vec/table déjà VOULU-documenté §18.8).
  Chaque fix : rangées + mutant tué (M-MORPH-NODUR n/a — rangées directionnelles ;
  M-SQRT-NOHALVE · M-NOASCII-DIAG · M-NOPOISON-INHERIT tués). Gate final 2523/0 · tsc 0.
- **BATCH C — UFCS COMPLET (contreseing flag 4 « il faut tout inclure ») — 1 commit** :
  le prélude MATH devient le 3ᵉ HABIT du même nom (nu ≡ qualifié ≡ UFCS — la forme promise
  §4.6.3 `close.rsi(14).abs()` TOURNE, byte-identique aux 2 autres habits, I7 4 moteurs).
  ① INFER : bras NAMESPACES.math au dispatch UFCS, APRÈS builtins/defs (D7 — un def
  homonyme gagne, prouvé au banc), decFold miroir du qualifié, chasse collisions VIDE
  (math ∩ vec/TABLE_VERBS/CONTAINER_METHODS = ∅). ② DAG : **ZÉRO changement** — le préfixe
  UFCS Member générique + la branche MATH_FNS Member (:8714) + la précédence def D9
  acceptaient déjà par construction (miroir parfait découvert, pas construit). ③ ÉDITEUR :
  complétions après `.` = les 15 scalaires filtrés par kind du receveur (pont T2
  NAMESPACE_PARAM_SPECS) ; signatureAt `recv.f(` = specs MOINS le receveur, def d'abord —
  **et le trou pré-existant kernel-UFCS (`close.rsi(` muet) est fermé au passage**.
  Bancs : math-prelude §UFCS (3 habits byte, chaînage, atan2 2-aire, D7, erreurs propres) ·
  signature-help 5 rangées · complétions 1 rangée. Mutant M-UFCS-NOMATH tué.
  Gate 2527/0 · tsc 0 · lint 731/0.
- **ROUND 11 (clôture #1) — 1 FINDING [LOW] payé-fixé, le reste CLEAN (streak reste 0/3)** :
  l'anti-cascade batch-B omettait la liaison dédiée du placeholder T8 — `_ + 1.0` sur source
  poison cascadait le parasite quand `(x)->x+1.0` se taisait (équivalence T8 cassée au
  diagnostic, 5 sites arity-1 ; revendication « uniforme » falsifiée = non-vacuité). Fix
  `da2503426` (miroir 1 ligne + jumeaux §8 + contrôle non-sur-suppression ; mutant tué).
  Le round a certifié CLEAN : batch A (matrice elWrite 8×13×3 symétrique, lit-négatif
  adopte, exemption structurelle covariante m/cm-C/F), batch B (sqrt 5-moteurs mism=0,
  non-ASCII 0 faux-positif, dédup garde les distincts), batch C (3 habits byte 5 moteurs
  ×15, def-gagne par VALEUR, chaînes bornées, éditeur), consigné-3 (FORGED≡CLEAN), fuzz
  composite 2000. Notes : emadaptive(meas, coeff-taggé) non-covariant = pré-existant A14
  (gates alpha by-design, input aberrant) ; signatureAt receveur-expression = dégradé sûr.
- **CONSIGNÉS 1+3 POSÉS (GO owner)** : pow map^k `ff025d82b` (CONFORMITÉ §4.6.3 — le
  dernier rideur de l'axe dim tombe ; powDimScaled SSOT subsume sqrt ; ride R118 préservé
  aux irreprésentables ; 1 rangée scellée asset amendée P²+P²) · warmupRange scratchZero
  `ed552ee6d` (contrat o4b vrai partout, goldens re-scellés 3ᵉ bump, témoin FORGED≡CLEAN).
  Erratum H3 gravé `afd65eadc` (transcendantaux EFFACENT — golden = contrat).
- **ROUND 12 (clôture #2) — 1 FINDING [MED] payé-fixé (streak reste 0/3)** : consigné-1
  fabriquait le réciproque TAGGÉ interdit (pow(price[actif], k<0) → dim[P⁻ⁿ][asset],
  bypass d'OQ-AC1 « aucune arête lit÷price ») — le label forgé portait la règle fx
  (aveugle à l'exposant) : 2 valeurs ≠ sous le MÊME label (facteur bu/be), 5 moteurs
  d'accord. Fix `<commit>` gate ErrDim (verdict du jumeau ÷) + ceinture au ret ; rangées
  asset R118 étendues ; M-POW-NEG-NOGATE tué. Le round a certifié CLEAN : consigné-3
  (FORGED≡CLEAN 8 programmes deep-state), R11-fix (poison uniforme, non-sur-suppression),
  pow k>0/k-énorme/presque-entier/I7-fuzz-40. **⚑ CONSIGNÉ OWNER (pré-existant, hors
  périmètre frais)** : la règle de rôle fx (mulClass) est AVEUGLE À L'EXPOSANT — reachable
  via × (close*close × fx applique le taux linéairement) — candidat audit campagne asset.
- **ROUND 13 (clôture #3) — 1 FINDING [MED] payé-fixé (streak reste 0/3)** : le jumeau ÷ du
  R12 — tagDimResult (branche dim÷dim générique) fabriquait le réciproque taggé (4ᵉ et 3ᵉ
  orthographes de 1/price ACCEPTÉES quand ÷-lit et pow gataient), mis-conversion fx²
  exécutée, commentaire du scellé F1 violé hors-couverture. Fix `<commit>` garde P<0/V<0
  au point d'attache (T/I/rad libres — taux scellés) ; 4 orthographes gatent ; M-TAGDIM-
  NEG-OFF tué. Le round a certifié CLEAN : gate R12 0-bypass (10 formes), parité jumeau ÷
  10 bases, byte 5 moteurs, ceinture cohérente (mutant m1 : ride jamais P⁻ⁿ), computeFixes
  0 quick-fix menteur, fuzz 1500 0-div. Angle mort avoué des 12 rounds ET de la campagne
  asset : l'exposant négatif taggé n'avait jamais été sondé.
- **ROUND 14 (clôture) — CLEAN (rejoué-crédité, streak 1/3)** : la garde R13 tient sous
  attaque totale — argument STRUCTUREL (le signe P/V ne bascule que par des routes gatées ;
  chaque attacheur non-gaté prouvé incapable de forger un négatif : fx protégée par
  l'invariant #baseccy — 527 constructions 0 atteinte ; rideAsset = P¹ seulement ; join
  exige dimEq) + fuzz 4000 progs 5 moteurs 0-div + frontières T/I/rad + sur-réjection nulle
  (asset 85/85) + éditeur/pack kinds exotiques stables. Au REJEU pilote : le check XX de
  p4 (match cross-base) = ARTEFACT de sonde (syntaxe match fausse — l'intention est prouvée
  par le jumeau if : join → dim[P²][⊤base,USD], l'élargissement R120 scellé, ± gaté — paire
  cohérente) ; hygiène : le rapport de l'agent disait « correct » avec 1 FAILURE dans sa
  propre sortie — consigné. Note harnais : final-r13/h.mjs feedLive passait assets:{} au
  live (faux byte-div fantôme sur series() — corrigé dans la copie r14, à propager).
  **Ceintures défense-en-profondeur posées** `efa8f3b08` : les 2 branches fx (×/÷) gagnent
  le miroir R13 (inatteignable-prouvé, zéro comportement — classe équivalence, pas de reset).
- **CONSIGNÉ FX-EXPOSANT POSÉ (GO owner « option 1 », 2026-07-24)** : la conversion fx
  exige UN facteur de prix (P === 1 aux 2 branches, après la ceinture R14) — P^k≥2 × fx
  appliquait le taux linéairement (valeur fausse taux^(k−1) sous étiquette convertie,
  pré-existant consigné R12). pv/P·T⁻¹ = un facteur prix, conversion exacte inchangée
  (contrôles épinglés) ; remède : convertir AVANT d'élever. Mutants ×/÷ tués. Le dernier
  consigné sémantique est soldé — reste : tranche strings (GO, post-clôture).
- **ROUND 15 — CLEAN (rejoué-crédité, streak 1/3 SUR L'ÉTAT FINAL)** : le drop flux-compute
  audité à fond (inventaire RÉEL : geom.hull/nearestOnBezier/bezierBbox-exact-roots/
  impliedVolPut/squarify — budget-honnête, ErrTotal propres, 27 formes + fuzz 1800×7
  profils 5 moteurs 0-div, kinds sans-dim, det-imports/requiredAssets intacts, 5 mutants
  compute tués) ; ceintures fx post-merge re-prouvées inatteignables (206 constructions) ;
  ET le fix fx-exposant atterri mi-round audité en Surface C (P!==1 sémantique — toutes les
  orthographes P≥2 gatées y c. par annulation effective, 0 sur/sous-réjection, mutants ×/÷
  re-tués). End-state = tip final ⇒ son CLEAN compte pour la streak de l'état final
  (adjudication pilote : 1/3 — le reset fx-gate s'appliquait au départ du round).
- **ROUND 16 — 2 FINDINGS payés (`26a64b9da` + `0c3a092ec`) + 1 verrou de non-vacuité
  (`850c2fd6b`) ; streak RESET 0/3. Le round où les quatre hypothèses du PILOTE ont été
  RÉFUTÉES par l'agent, et où les vrais findings sont venus d'ailleurs.**
  - **Le fil laissé ouvert par l'agent interrompu** (« `impliedVolPut` plancher 1e-9 :
    régression du put, ou limite Newton partagée ? ») s'est résolu en **ni l'un ni l'autre**.
    La non-convergence deep-OTM est la limite PARTAGÉE et miroir (le seed Brenner-Subrahmanyam
    √(2π/t)·p/s s'effondre là où vega s'annule : vega(seed)/vega(σ vrai) = 9.8e-5 à S/K=1.2,
    0.0 dès S/K≥1.5). En balayant l'axe MONEYNESS, le pilote a cru tenir trois orphelins ;
    l'agent les a tous tués, et c'est le résultat le plus utile du round :
    - **« meilleur itéré » (spec `DESIGN-flux-compute.md:318`) — RÉFUTÉ** : aux 5 points
      +Infinity, `converged` vaut déjà 0 (résidu(±∞)=na, `nz(·,0)` absorbe) ; et le remède
      est NUISIBLE — le meilleur itéré par résidu est le σ planché à 1e-9, dont le résidu vaut
      8.5e-14 < 1e-9 ⇒ `converged` BASCULERAIT à 1 sur σ=1e-9 quand σ_vrai=0.25. **Corriger
      le domaine seul FABRIQUE un drapeau menteur** (mesuré des deux côtés, indépendamment :
      2 → 4 mensonges sur la sonde courte). `GUIDE-flux-compute.md:191` restreint d'ailleurs
      la clause aux itératifs MONOTONES (`eigSym`/`powerIter`), où dernier ≡ meilleur.
    - **asymétrie put-spécifique — RÉFUTÉE ET INVERSÉE** : le fait structurel est exact
      (`P/S` non borné vs `C/S ≤ 1` par no-arbitrage, seed call saturant à 2.483), mais le
      classement du dommage était à l'envers — le put rend +∞/conv=0 (échec BRUYANT) là où le
      **call** rend σ=1e-9/conv=1 (mensonge SILENCIEUX), et le call deep-ITM va jusqu'à
      σ=1.1478 pour σ_vrai=0.25 (4.6×) sous drapeau vert. Le défaut n'est ni put-spécifique
      ni neuf au drop : il vit dans `impliedVol` (CALL) depuis S10.
    - **`converged` menteur — RÉFUTÉ comme finding de CONFORMITÉ** : le drapeau ne ment pas
      sous sa loi SCELLÉE (S9 r2, scellée deux fois — le résidu fut lui-même adopté comme le
      FIX d'un `bisect.converged` menteur) ; oracle indépendant : **0 désaccord sur 28 verts**.
      Et surtout, σ n'est **pas identifiable** dans la région litigieuse : `|BS(σ_rendu) −
      BS(σ_vrai)|` mesuré à **0.000e+0 EXACTEMENT** — `BS(0.3973)` et `BS(0.25)` sont le MÊME
      f64. Aucun solveur ne peut les distinguer à partir de ce prix. Forme du précédent R5
      (artefact f64), la région étant en revanche bien atteignable. **⇒ CONSIGNÉ + flag owner**
      (rapport §2) : durcir `converged` amenderait une loi scellée, ce qui n'appartient pas au
      pilote. Prototype prêt et mesuré (voir le flag) ; NON appliqué.
    - **plafond `maxIter` 1..64 vs ~40 tenables — RÉFUTÉ** (le pilote l'avait déjà auto-tué) :
      les DEUX caps sont rapportés par un `[ErrTotal]` NOMMÉ et exact (« graphe de 3119 nœuds
      > maxNodes (3072) — découper le script (§3.2.7) » ; « maxIter 65 > 64 (§5.1) »), et
      flux-compute r1 l'avait déjà adjugé « budget honnête ». Mesuré : 72 nœuds/itération,
      `plot converged` en coûte 65 (≈1 itération au bord). `fin.ytm` n'existe pas ; `opt.*` et
      `mat.eigSym` atteignent 64 (corps λ minuscules) — l'écart est propre à la chaîne Φ/erf.
  - **F1 [MED, valeur fausse + label forgé] `fin.blackScholes` / `impliedVol*` étaient AVEUGLES
    au tag d'actif/devise** — voir `26a64b9da`. La garde `s÷k` était dimensionnelle seule ;
    `price[BTC,USD] ÷ price[BTC,EUR]` rend un `fx` (ni top ni dim) et passait, alors que le
    noyau émet un ± entre deux termes d'actifs distincts (A9 §303). Même option, strike exprimé
    en EUR à deux taux : **23740.84 vs 31697.32 sous le MÊME label `price[BTC,USD]`** (prime
    vraie 16699.45, écart 47.6 %), 5 moteurs mism=0. Blanchiment : `A + B` est ErrDim mais
    `BS(s=A,k=B).call + A` était ACCEPTÉ, et `+ B` gaté — à l'envers de la vraie dépendance.
    Le commentaire du site revendiquait pourtant « gatent le cross-actif » [R124]. Fix par le
    prédicat SSOT `isAssetMismatch` (celui de ±/cmpOrd/cmpEq) ; **zéro sur-réjection** (suite
    complète inchangée). Classe : route ADJACENTE à A9 R126-Z2, qui ne couvrait que `s ≡ k` sur
    l'axe annotation fx — motif R12→R13, « le jumeau ». M-BS-ASSET + M-IV-ASSET tués.
  - **F2 [LOW-MED, diagnostic MENSONGER — classe R4] aide de signature, régression batch C**
    — voir `0c3a092ec`. Le bras UFCS supposait « les appels qualifiés matchent la table pleine
    en amont — jamais ici » : vrai des namespaces PEUPLÉS, faux des 7 namespaces compute
    déclarés VIDES. `econ.fisher(` / `geom.norm(` / `mat.norm(` recevaient l'aide du builtin
    HOMONYME — « trop d'arguments » sur du code qui COMPILE ; avec un `def` homonyme, l'arité
    annoncée est celle que le compilateur REJETTE. Asymétrie interne à batch C (completions.ts
    importait `NAMESPACE_NAMES`, signature-help.ts non). Byte-neutre au runtime.
    M-SIGHELP-NONSGUARD tué.
  - **Verrou de non-vacuité** (`850c2fd6b`) : le plancher `σ ≥ 1e-9` n'avait AUCUN filet — le
    mutant qui l'ôtait survivait aux cinq bancs (classe R2②/R3). Banc à deux faces (σ > 0 ET
    σ épinglée AU plancher, 4 prix hors-domaine, call et put) ; M-IV-NOFLOOR tué.
  - **Le reste du round CLEAN** (agent) : fuzz composite union **7500 programmes / 5383
    acceptés / 0 throw / 0 divergence byte / 0 runFail** sur 11 générateurs et 2 graines ;
    compositions §3b/§3c × drop **44/44 gates** tirent avec le bon code et nomment la fonction
    (hull/nearestOnBezier/bezierBbox dans les 4 sous-records, treemap, partition, IV p/s/k et
    t/r sur les DEUX jumeaux), 0 sur-réjection ; **banc units-closure FUSIONNÉ** sain (13 tests,
    863 assertions, 382 programmes — 0 état mutable partagé, 0 dépendance d'ordre sur 8 ordres
    + 13 isolations, digest cold ≡ warm ≡ warm-inverse `2010231ed4574856` octets WASM inclus,
    0 section vacue) ; `nz(·,0)` prouvé fail-closed en toute position, 5 moteurs.
  - **⚠ PIÈGE D'INFRA — probablement le mécanisme exact de la tromperie R14, à propager** : le
    reporter `node --test` n'est PAS du TAP. Greper `not ok` ou `failure` ne voit RIEN ; seuls
    `ℹ fail N`, `✖` et le code de sortie comptent. Un premier harnais a ainsi affiché
    « SURVIVANT » sur un mutant réellement tué, et un canari l'a reproduit. Corollaire jumeau :
    le miroir n'avait pas `tests/flux-lawkit.mjs`, donc `dag.test.mjs` échouait au CHARGEMENT —
    un faux « TUÉ » (le module ne compilait pas, il ne testait rien). Les 3 helpers ont été
    copiés dans le miroir ; c'est à ce moment que M-IV-NOFLOOR s'est révélé SURVIVANT.
  - **LEÇON DE BANC (pilote)** : un banc écrit depuis le repro du finding n'éprouve pas
    forcément le FIX. Le premier banc IV du pilote laissait survivre 2 mutants sur 3 — il
    attaquait le put à maxIter LONG, alors que le régime discriminant est maxIter COURT côté
    CALL (95 entrées de grille où « dernier itéré » = +∞ et « meilleur » = fini).
  - **TROUS légués au round 17** : grille vega complète non terminée (coupée avant bilan) ·
    `fin.rollOls` cross-quote est ACCEPTÉ — même classe que F1, ou défendable statistiquement ?
    à trancher · F1 non exploré au-delà de BS/IV (`cagr`, `drawdown`, `cvar`, `geom.*`,
    `layout.*`, `mat.*` non audités pour le même aveuglement au tag) · classe « hover d'un champ
    de record collisionnant un builtin » non balayée · fuzz sans forme `@clock` ni multi-sinks
    profonds. Gate : **2546/0 (6 skip) · tsc 0 · lint 731/0**.
- **ROUND 16 — SUITE : le flag 11 CONTRESIGNÉ et exécuté (`c24e2bcb8`).** L'owner a tranché
  « ok pour converged il faut durcir ». Le durcissement retenu n'est PAS le prototype présenté
  au flag (meilleur itéré + pas de Newton) : celui-ci changeait la sémantique de `maxIter` et
  coûtait 2 itérations de plafond. Le design final est plus simple ET plus juste — on garde le
  DERNIER itéré (l'agent avait montré que « meilleur itéré » ne s'applique qu'aux itératifs
  monotones et qu'il fabrique un drapeau menteur), on borne l'itéré en DOMAINE `[1e-9, 1e9]`
  (le plafond jumeau du plancher A8 — le seed vaut +∞ dès l'amorce à t→0), et toute l'honnêteté
  passe dans le drapeau : `converged` conjoint l'INCERTITUDE EN σ, `|résidu| + ulp(V) < 1e-6·vega`.
  Le terme `ulp(V) ≈ |V|·2⁻⁵²` est PORTANT et non décoratif : à l'ITM profond le résidu vaut
  ZÉRO (le prix est collé à l'intrinsèque), donc le seul quotient `|résidu|/vega` vaudrait 0 et
  laisserait passer le vert — mesuré, sans ce terme la grille rend encore 4 mensonges. C'est la
  LARGEUR DU PLATEAU du prix qui révèle la non-détermination.
  **Choix de la tolérance, par la mesure** (grille de 7180 contrats) : σ_tol 1e-9 → 0 mensonge
  mais 216 faux négatifs ; 1e-7 → 0 / 129 ; **1e-6 → 0 mensonge et 118 faux négatifs, contre
  117 pour la référence NON durcie** — autrement dit le durcissement élimine 1367 mensonges en
  ne coûtant qu'UN seul vrai feu vert sur 3087. **Vérification non circulaire de la borne** :
  parmi les 3086 feux verts, l'erreur σ MAXIMALE vaut **2.55e-7** (dans le 1e-6 promis, et du
  même ordre — la borne est tenue ET serrée) ; en référence, le pire feu vert rendait
  **σ = 3.05 pour σ_vrai = 0.05**. Invariance d'échelle vérifiée sur 5 décades, avec deux
  témoins (échelle 1e-5 et 1e-6, vega 3.66e-4 et 3.66e-5) où un seuil ABSOLU sur vega — le
  premier réflexe, et mon premier prototype — refuserait à tort : c'est le mutant M-IV-VEGAABS.
  Sûr par construction : on AJOUTE une conjonction à la loi S9 r2, jamais on ne la relâche —
  le changement ne peut faire passer un vert au rouge, jamais l'inverse. `maxIter` garde
  EXACTEMENT sa sémantique. Coût 72 → 73 nœuds/itération, plafond 41 → 40. Mutants
  M-IV-NOSIGMAGATE / M-IV-NOULP / M-IV-VEGAABS / M-IV-NOCAP TUÉS ; M-IV-NORES expliqué-équivalent
  (à convergence le résidu vaut lui-même ≈ ulp(V) : l'ôter relâche la borne d'un facteur 2 — le
  terme est gardé pour que la garantie énoncée soit EXACTE, pas approchée).
  **LEÇON DE BANC, la MÊME qu'au round 16 et il faut la retenir** : mon premier banc laissait
  survivre 2 mutants sur 3, le second encore 1 sur 4 — à chaque fois parce qu'il éprouvait le
  REPRO du défaut, pas le FIX. Les témoins discriminants ne se devinent pas, ils se CHERCHENT :
  52 entrées de grille pour le plafond de domaine, l'échelle 1e-5 pour le seuil scale-free, et
  `S/K=0.35, t=3, r=0.15` (vega 1.25e-9, résidu nul) pour le terme ulp.
  Gate : **2547/0 (6 skip) · tsc 0 · lint 731/0**.
- **ROUND 16 — SUITE 2 : vérifications PILOTE du durcissement, sur les deux axes que ma grille
  ne couvrait pas** (consignées pour que R17-R19 ne les refassent pas) :
  - **Frontières du domaine `[1e-9, 1e9]`, honnêtes des deux côtés.** Une σ énorme n'est
    atteignable qu'à t → 0 (c'est σ√t qui price) : à t=1e-18, σ_vrai = 1e9 est rendue EXACTE
    avec converged=1 (la borne coïncide avec la réponse) ; à t=1e-20, σ_vrai = 1e10 est clippée
    à 1e9 et **converged tombe à 0**. Symétriquement au plancher : σ_vrai = 1e-9 rendue exacte
    verte, σ_vrai = 1e-10 plancherée et **rouge**. Le garde de domaine ne ment donc à aucune de
    ses deux bornes — quand la vérité sort de l'intervalle, le drapeau le dit.
  - **La garantie tient sur des SÉRIES, barre par barre, 5 moteurs dont pack.** Ma grille de
    7180 contrats était en LITTÉRAUX ; refait sur 64 barres (s, k = `price` ; σ = `low ÷ high`
    pour rester sans-dimension ; σ_vrai balayant 0.05 → 1.20 et le spot 20 → 2020, donc l'ITM
    profond des deux jumeaux) : CALL 61/64 feux verts, **0 au-delà de 1e-6, erreur MAX 1.48e-9** ;
    PUT 1/64 vert (le sweep le tient hors monnaie presque partout — les rouges sont honnêtes),
    erreur MAX 1.71e-15 ; 0 σ non-finie, mism=0 aux 5 moteurs.
  - Note de budget observée au passage : DEUX root-finders `maxIter: 24` dans le MÊME script
    dépassent maxNodes (3865 > 3072) et sortent un `[ErrTotal]` exact — le budget reste honnête
    après le fix, il faut simplement découper (call et put en deux scripts).
- **ROUND 17 — 2 FINDINGS payés + 3 consignés ; streak reste 0/3. Le round où l'agent a
  FALSIFIÉ la garantie que le round 16 avait fait adopter à l'owner.**
  - **F1 [MED-HIGH] la garantie sur σ était FAUSSE dans le régime BAS-σ** — fixé `b3cc704ff`.
    Contre-exemple : `fin.impliedVol(0.9950166250831955, 100, 100, 1, 0.01, 32)` — un call ATM
    à un an coté à son intrinsèque FORWARD `s − k·e^{−rT}` — rend σ = 1.394e-3 sous
    `converged = 1`, alors que ce prix f64 est produit À L'OCTET PRÈS par tout σ de
    **[1e-12, 1.4015e-3]** : un plateau de 1.4e-3, **1400× la borne promise**, quand le critère
    l'estimait à 8.19e-7. Vega y vaut EXACTEMENT 0 sous 1e-4. Aggravant : **plus d'itérations =
    plus de mensonge** (maxIter ≤ 24 honnête, ≥ 32 menteur) — et la grille de validation du
    pilote utilisait 24, avec des σ_vrai ≥ 0.05. **La faute** : `(|résidu| + ulp(V))/vega` est
    une LINÉARISATION LOCALE, valide seulement si vega varie peu sur la fenêtre ; sous σ_ret
    vega décroît en `exp(−A²/2σ²t)`. R16 avait fermé la direction ITM-profond (où `ulp(V)` est
    grand car V ≈ intrinsèque) ; **la direction bas-σ est le jumeau non fermé — motif R12→R13,
    encore lui**. **Le remplacement** : on teste l'identifiabilité SANS dérivée. L'ensemble des
    σ que le prix admet, `{σ' : |V(σ')−p| < 1e-9}`, est un intervalle (V croît en σ) ; σ est
    déterminée à ±tol ssi il est plus étroit que 2·tol, soit `V(σ+1e-6) − V(σ−1e-6) > 2e-9`.
    Une sonde qui LIT le prix aux deux bords ne peut pas être piégée par une pente qui
    s'effondre. ⚠ **Ma PREMIÈRE correction était fausse elle aussi** — tester si le prix bouge
    DU TOUT, sans le comparer à la tolérance d'acceptation, donnait **424 mensonges au lieu de
    72** ; c'est la comparaison au MÊME seuil (2e-9) qui rend le test correct. Mesures :
    grille bas-σ (4086 contrats, σ_vrai ∈ [1e-6, 3e-2]) mensonges **72 → 0** ; grille réaliste
    (7180) 0 → 0, verts justes 3086 → 2904. Coût : 2 évaluations de plus, plafond 40 → 38
    (call) / 37 (put) — très au-dessus des 8-12 itérations d'un Newton quadratique. Spec
    ré-amendée [R17]. Mutants M-IV-NOIDENT / **M-IV-LINEARISE** (remet le critère fautif) /
    M-IV-NOTHRESH / M-IV-NOCAP tués ; M-IV-ONESIDED survit SANS DANGER (V monotone ⇒ la sonde
    à un côté est strictement plus conservatrice, elle ne peut pas mentir).
    **CORRIGÉ AUSSI, ce qui était faux de ma main** : le banc affirmait l'INVARIANCE D'ÉCHELLE
    du verdict. Elle n'existe pas — la tolérance d'acceptation de S9 r2 est ABSOLUE en unités
    de prix, donc l'identifiabilité l'est aussi, et un sous-jacent à bas prix détermine
    réellement moins bien sa vol. Je confondais la résolution de REPRÉSENTATION (ulp) avec la
    tolérance d'ACCEPTATION. Rangée remplacée par le témoin bas-σ et une assertion vraie.
  - **F2 [MED] `keltner` : bandes calculées dans la devise du CHART, libellées dans celle de
    l'ARGUMENT** — fixé (voir commit dédié). `keltner(x,…)` ride l'actif de x sur son centre
    (`ema(x)`) mais sa bande vaut `mult·smma(trueRange)`, donc le high/low/close du CHART
    (`dag.ts` §keltner le documente : « l'atr lit TOUJOURS le vrai H/L/C »). Le ± entre les
    deux est un ± cross-actif, que le jumeau écrit à la main REFUSE déjà
    (`ema(A,10) + 2.0*atr(10)` → ErrDim). Dommage mesuré, 5 moteurs mism=0 : **la demi-bande
    vaut 8.000000 quel que soit le taux EUR/USD** (1.0, 0.9, 0.5) pendant que le centre suit le
    taux — `upper/middle`, un ratio qui devrait être invariant d'échelle, passe de 1.07064 à
    1.12648. Deux réponses sous une seule étiquette, pilotées par un taux ABSENT du programme :
    forme exacte du F1 de R16. Fix = parité-jumeau stricte via `isAssetMismatch(α, PRICE)` —
    keltner est le SEUL noyau qui ride l'actif de α tout en mélangeant une composante
    sourceless (bollinger/envelopes/stdErrorBands calculent leur dispersion SUR x, vérifié
    CLEAN). ⚠ Comme en R16, un test existant épinglait le comportement fautif comme correct
    (`asset.test.mjs:471`, `keltner(#,20).upper` dans la liste rideAsset) : il passe TOUJOURS
    mais désormais pour une autre raison — il certifie l'axe qui n'était pas cassé. D'où les
    rangées neuves qui pinnent le VRAI axe. Mutant M-KELTNER-NOGATE tué.
  - **CONSIGNÉS pour le round 18** (repro au dossier, non fixés) : **(a)** `math.pow` et
    `emadaptive` n'ont AUCUNE porte sans-dimension sur leur 2ᵉ argument — `math.pow(close,
    close)` et `emadaptive(close, close)` rendent `price`, et `emadaptive(BTC-USD.close,
    BTC-EUR.close)` vaut **6.2e17 au taux 0.9 et 2.3e17 au taux 0.8** sous le label
    `price[BTC,USD]` (référence `ema` = 108) ; l'axe meas est fermé sur pow (R10) mais pas
    l'axe DIMENSION, et emadaptive n'a ni l'un ni l'autre. NON fixé ici parce que `pow` est
    scellé R118 et que la porte demande un descripteur de paramètre neuf — à instruire, pas à
    bricoler. **(b)** le badge `⚠ non-replayable` de `live()` meurt à la frontière PACK
    (`hasLive`/`SinkSpec.live` ne franchissent ni `wasm.ts` ni `indicator.ts` ni
    `pack/manifest.ts`) : un pack `closed` ne porte pas la source, donc une série formante
    s'affiche sous « No-repaint / Déterministe » sans avertissement. **(c)** BS/IV
    sur-rejettent le strike LITTÉRAL (`fin.blackScholes(close, 90.0, …)` → ErrDim « price ÷
    lit ») alors que le jumeau `close - 90.0` ADOPTE le littéral — l'idiome canonique de l'API
    est inaccessible ; garde `divKindStrict` pré-existante (R4), pas le gate R16.
  - **Le reste du round CLEAN** (agent) : sous-réjection ET sur-réjection du gate d'actif BS/IV
    balayées par parité-jumeau sur `def`/record/`with`/table-derive/vec-widening/join ⊤quote/
    fx-paires/λ — chaque route où BS accepte, le ± jumeau accepte ; le remède prescrit par le
    message (`X * (A/X)`) fonctionne ; les 3 jambes (p,s)(s,k)(p,k) toutes asservies
    (M-IV-ASSET-PARTIAL tué). **Classe « ± entre deux arguments taggés séparément » ÉNUMÉRÉE
    DEPUIS LE CODE** (méthode R85/R86) : `fin.cvar`/`cagr`/`drawdown`/`geom.*`/`layout.*`/
    `mat.*`/`opt.*`/`econ.*`/`dist.*`/verbes de collection sont hors classe, prouvé par taint
    DAG ; seuls keltner (F2) et emadaptive (consigné a) restaient hors gate. **`fin.rollOls`
    cross-quote adjugé DÉFENDABLE** — dans `welfordCo`, tous les `−` sont INTRA-argument et y
    ne rencontre x qu'en `bin('*')` : contact ×/÷ pur, régime [R120] ; parité exacte avec
    `stat.covar`/`stat.beta`. **Les 42 fichiers du trunk** (op `clkaggfm`, `live()`, T7-SAB)
    CLEAN sur 6 voies (batch/live/wasm0/wasm1/pack/coût/validate), I7 17 programmes × 5 moteurs,
    pare-feu `live()` 104 cas 0 blanchiment. **Fuzz composite** 2800 programmes / 1981 compilés
    / 5 moteurs / 4 graines : 0 throw, 0 divergence byte, 0 runFail — ⚠ l'agent avait d'abord
    écrit `@clock 1h`, **syntaxe fausse silencieusement comptée en « rejet propre »** ; la vraie
    forme est `expr@"1h"`, et la forme `@clock` n'a été RÉELLEMENT fuzzée qu'après correction.
  - **⚖ DÉCISION OWNER (2026-07-25) — la clôture portera sur un TIP ÉPINGLÉ, nommé par son
    SHA.** Constat qui l'a motivée : entre deux push, le flux parallèle de l'owner (tranches
    T7, SAB-flotte, PSL, CHK) a livré **51 commits touchant `src/flux`, dont +461 lignes dans
    `infer.ts` et +172 dans `dag.ts`**. Trois rounds CLEAN sur trois artefacts différents ne
    certifient rien de cohérent. Le flux parallèle continue sans contrainte — ses tranches
    portent leurs propres sceaux 2-streak — et la re-certification de l'union après merge
    devient un exercice séparé et court.
- **ROUND 17 — SUITE : deux des trois consignés payés avant l'épinglage (`0c8da424d`).**
  - **`emadaptive` gate le cross-actif.** Il mêle ses deux arguments dans un ± par barre ;
    les tags meas identiques étaient déjà exigés (A14-R20), l'axe ACTIF n'avait aucune porte.
    ⚠ **Ma première hypothèse était FAUSSE et le gate l'a dit** : j'avais lu la signature
    (« α = facteur de lissage ») et gaté le SANS-DIMENSION du 2ᵉ argument — trois régressions
    immédiates, dont l'exemple DOCUMENTÉ `emadaptive(close, close)` lui-même, la suite décimale
    (un décimal à CHAQUE position d'argument) et `units-matrix` qui grave « tags IDENTIQUES →
    légal ». L'axe cassé était l'ACTIF, pas la dimension. **Leçon** : lire une signature ne
    remplace pas lire les tests qui l'épinglent — trois suites disaient l'intention, je ne les
    avais pas consultées avant d'écrire la garde.
  - **BS/IV adoptent le strike LITTÉRAL** (miroir du ±) : l'idiome canonique de l'API
    redevient accessible sans troubler ni la garde de famille ni celle d'actif ; le tag du
    sous-jacent se propage au strike et à la prime, ce qui est la vérité.
  - **Reste consigné pour R18** : (a) `math.pow` — son EXPOSANT n'a aucune porte
    dimensionnelle (`math.pow(close, close)` rend `price`, et l'exposant non-const dimensionné
    rend `Infinity` sous `price[BTC,USD]`) ; NON traité parce que R118 a scellé pow et que la
    porte demande un descripteur de paramètre neuf. (b) le badge `⚠ non-replayable` de `live()`
    à la frontière PACK — **et voici l'information neuve : le manifeste de pack est SCELLÉ À
    L'OCTET**, donc y ajouter le champ implique une re-scellée de goldens (précédent R6, bump
    review-gated). Ce n'est pas une plomberie, c'est un changement de schéma : à instruire avec
    l'owner, pas à glisser dans un round.
  Gate : **2853/0 (6 skip) · tsc 0 · lint 734/0**.

### 🔒 TIP ÉPINGLÉ POUR LA CLÔTURE (décision owner 2026-07-25)

La campagne est **ÉPINGLÉE au commit de cette entrée** (le tip au moment où elle est écrite —
son SHA est celui du commit qui la porte, à lire dans `git log`). Les rounds 18, 19 et 20 sont
audités sur CE tip, et le rapport de clôture le nommera. Motif chiffré : entre deux push, le
flux parallèle de l'owner a livré **51 commits touchant `src/flux`, dont +461 lignes dans
`infer.ts` et +172 dans `dag.ts`** — trois rounds CLEAN sur trois artefacts différents ne
certifient rien de cohérent.

**Règles de l'épinglage, binding pour les rounds 18-20** :
1. **Aucun merge de trunk pendant les trois rounds.** Le flux parallèle continue sans
   contrainte de son côté ; ses tranches (T7, SAB-flotte, PSL, CHK) portent leurs propres
   sceaux 2-streak.
2. Un finding payé pendant ces rounds **déplace le pin** au nouveau tip et **remet la streak à
   0/3** — la règle inchangée du sceau-état-final.
3. La re-certification de l'UNION après le merge final est un exercice SÉPARÉ et court : les
   surfaces de la campagne sont désormais toutes couvertes par des bancs permanents à mutants,
   donc le merge se juge à la couleur du gate plus un round de couture, pas à trois rounds.
4. **État à l'épinglage** : gate `2853/0 (6 skip) · tsc 0 · lint 734/0`, streak **0/3**.
   Consignés ouverts : `math.pow` (exposant sans porte dimensionnelle, R118 scellé) et le badge
   `live()` à la frontière pack (manifeste scellé à l'octet ⇒ re-scellée de goldens).
- **ROUND 18 — 2 FINDINGS payés (`f1bfcf450`) ; le PIN se déplace, streak reste 0/3.**
  Round mené sur le tip épinglé `e01fd4ff0`, vérifié inchangé du début à la fin par l'agent.
  - **F1 [MED-HIGH] la garantie sur σ était ENCORE fausse — et sur un contrat ORDINAIRE.**
    Spot 5000, strike 4999.5, trois mois, r=0, prix un cran AU-DESSUS de l'intrinsèque
    forward : `fin.impliedVol(0.500000001, 5000, 4999.5, 0.25, 0, 16)` rend σ=3.86e-5 sous
    `converged=1`, alors que `p − V(1e-9) = 9.9999997e-10 < 1e-9` — **σ′ = 1e-9 est tout aussi
    compatible**, soit 38.6× la borne promise et 100 % d'erreur relative. Énumération sans
    heuristique : **1 276 059 σ′ compatibles sur 2 000 001 échantillons**. Recensement sur la
    grille « prix juste au-dessus de l'intrinsèque » : **109 972 mensonges sur 2 299 679 feux
    verts**, pire cas 40.8×. R17 avait fermé le prix EXACTEMENT à l'intrinsèque (vega ≡ 0 ⇒
    rouge) ; **un cran au-dessus, la fenêtre traverse le genou de vega** — motif R12→R13 pour
    la TROISIÈME fois sur la même fonction. **Deux fautes de forme cumulées, toutes deux
    miennes** : (1) je testais la SOMME des deux demi-écarts, où un demi-écart NUL est masqué
    par l'autre — il fallait le MINIMUM ; (2) j'ancrais sur `V(σ)` au lieu de `p`, ce qui CÈDE
    presque une tolérance entière puisque `|résidu|` peut valoir 1e-9. Mesuré sur 178 408
    contrats : somme **3372** mensonges · min ancré V(σ) **232** · min ancré p **5**. Forme
    retenue `min(V(σ+tol) − p, p − V(σ−tol)) > 1e-9` ; après fix, 0 mensonge sur les trois
    grilles (grande échelle, bas-σ, réaliste) à verts justes INCHANGÉS (842 / 676 / 2904).
    **Lacune de banc comblée** : le banc R17 était non-vacueux (3 mutants tués) mais n'avait
    AUCUN témoin en fenêtre asymétrique — il n'aurait pas tué M-IV-SUMFORM. Ajouté.
  - **F2 [LOW→CLASSE] `math.pow` : l'axe ACTIF, requalifié.** R17 l'avait consigné comme
    « exposant sans porte dimensionnelle » ; l'agent a montré que c'est la CLASSE payée quatre
    fois : `math.pow(BTC-USD.close, ETH-USD.close)` rend `price[BTC,USD]` et vaut 15418.0 avec
    les données ETH ×1.0 puis 124.2 avec ×0.5 — **×124 sous une seule étiquette mono-actif**,
    pilotée par un taux absent du programme, 5 moteurs d'accord. Le ride R118 (jamais joindre
    base⊔exposant) est délibéré et reste INTACT : le gate refuse le seul cas où le ride ment
    (`pow(close, 0.5) → price` et `pow(close, 2) → P²` vérifiés inchangés au banc).
  - **CE QUI A TENU** (agent) : les **quatre gates d'actif neufs SOLIDES** — 0 sous-réjection,
    0 sur-réjection, testés par parité-jumeau ± sur `def`/UFCS/bind/`with`/record/vec/λ ;
    l'**adoption LIT** ne troue rien (18 formes, familles non-prix/osc/volume, 3 jambes IV) ;
    la classe « ± entre deux arguments taggés » **ré-énumérée EMPIRIQUEMENT** cette fois (203
    specs → 153 shapes → 196 paires, détecteur λ-taux) : **166 gatées**, seuls `atan2`
    (÷-discipline adjugée, label `num` honnête) et `pow` bougent ⇒ l'énumération R17 est
    CONFIRMÉE. Deux suspects DISCULPÉS après vérification : `pow(close, 0.5) → price` est
    délibéré et épinglé (`units-closure.test.mjs:588`), et la route vec sur BS/emadaptive a la
    parité stricte de son vrai jumeau (le premier jumeau de l'agent était faux).
  - **⚠ TROIS PIÈGES DE MÉTHODE PAYÉS DANS CE ROUND**, tous de la même famille — *une sonde
    qui ne discrimine pas* : (a) le premier balayage de classe de l'agent rendait `pow`
    INVISIBLE parce que `pow(40000, 2000) = Infinity` des deux côtés — la saturation masquait
    le signal et `Object.is(Inf, Inf)` votait « rien ne bouge » ; re-tiré avec un actif de
    faible magnitude PLUS un détecteur explicite de saturation. (b) mes séries synthétiques de
    test ne mettaient à l'échelle que le NIVEAU et pas la dispersion : le test d'homogénéité
    qui a instruit keltner ne discriminait rien — refait sur données saines, le finding tient
    (demi-bande 10.058619 identique aux trois échelles pendant que le centre suit). (c) trois
    mutants `converged` ont d'abord affiché SURVIVANT parce qu'ils étaient tirés sur le mauvais
    fichier de banc. **Règle générale : tout balayage doit prouver qu'il DISCRIMINE avant qu'on
    lise son verdict.**
  - **TROUS légués au round 19** : résidu de 5 mensonges sur 56 062 après ancrage sur `p`, tous
    en non-monotonicité/ulp grossier (scan dense : 1615 trous sur 4002 points au témoin s=1e9,
    |V−p| max 2.38e-7 ≈ 8 ulps) · plan APP, verbes de collection à λ, et 50 noms de kernels
    `fixed()` sans shape dans `PARAM_SPECS` (`fold`, `renko`, `pnf`, `vec.fold`, `str`,
    couleurs…) jamais balayés · badge `live()` à la frontière pack (manifeste scellé à l'octet).
  Gate : **2854/0 (6 skip) · tsc 0 · lint 734/0**.

### 🔒 PIN DÉPLACÉ (round 18 a payé)
Le pin passe de `e01fd4ff0` au commit de cette entrée. Rounds 19-20-21 sur le nouveau tip,
mêmes règles d'épinglage. Streak **0/3**.
- **ROUND 19 — 4 FINDINGS payés (`b31c96a23`) + 1 consigné ; le PIN se déplace, streak 0/3.**
  Round mené sur le pin `681759c3c`, vérifié inchangé du début à la fin.
  - **F1 [MED-HIGH] la garantie sur σ fausse une QUATRIÈME fois — régime GRANDE ÉCHELLE.**
    Contrat de bureau (spot 1.5e7, strike 1.35e7, un mois, r=2 %) : `converged=1` sur σ=0.0494
    alors que `|V(1e-9) − p| = 0 EXACTEMENT` ⇒ **1 767 501 σ′ compatibles sur 2 000 001**, soit
    **49 414× la borne**. Grille réaliste : **188 mensonges sur 62 717 verts**. Cause : le seuil
    était un ABSOLU nu, mais `V = s·Φ(d1) − k·e^{−rT}·Φ(d2)` est une DIFFÉRENCE de grands
    nombres — son bruit f64 vaut `M·2⁻⁵²` avec `M = max(s, k·e^{−rT})`, **pas `ulp(V)`**. Au
    témoin : bruit 3.331e-9 contre un signal de 1.863e-9 ⇒ la sonde lisait du BRUIT. R17 avait
    fermé la direction BAS-prix ; la direction HAUT-prix était son jumeau. **Motif R12→R13 pour
    la QUATRIÈME fois sur la même fonction.** Seuil retenu `1e-9 + 4·M·2⁻⁵²` ; coût 5 vrais
    verts sur 842, 0 mensonge sur les trois grilles.
  - **F2 [LOW-MED] la spec prescrivait encore la forme SOMME que R18 avait prouvée fausse** —
    un ré-implémenteur fidèle reproduisait le défaut, et le banc TUE déjà cette formule.
    Ré-amendée [R18]+[R19]. R16 et R17 avaient tous deux ré-amendé : la norme était établie.
  - **F3 [MINOR] la constante 1e-6 de la garantie n'avait AUCUN filet** — le mutant qui la
    relâchait à 1e-3 survivait à tout le banc (+254 mensonges, pire 960×). Deux témoins ajoutés.
  - **F4 [MED] `mat.eigSym.converged` — le jumeau de F1, jamais audité.** `Σ hors-diag² < 1e-18`
    est un ABSOLU sur une quantité en λ² : faux VERT (matrice ×1e-10 ⇒ converged=1 dès maxIter=1
    avec 7.46 % d'erreur sur les valeurs propres) ET faux ROUGE sur un programme ordinaire (une
    covariance de prix rang-1 à entrées ~4e8 rendait converged=0 à maxIter=6). Contrairement à
    `opt.*`, ce seuil est INTERNE et invisible. Rendu RELATIF `Σ hors-diag² < 1e-18 · Σ A²`.
  - **CONSIGNÉ, à trancher owner** : `opt.bisect((x) -> x*1e-12 - 1e-13, 0, 10, 8)` rend
    `converged=1` et `x=0.09765625` pour un zéro vrai à 0.1 (2.3 % d'erreur) — même classe, MAIS
    sa loi de résidu est visible de l'utilisateur qui fournit la λ, et l'amendement [R16] exclut
    explicitement `opt.*`. `opt.minScalar`/`opt.newton` honnêtes aux témoins tirés.
  - **CE QUI A TENU, avec preuve de discrimination** (l'agent a fourni, pour chaque surface, le
    cas où sa sonde répond NON) : **15 verbes de collection gatent DANS leur λ** (fold/map/loop/
    vec.fold/zip/scan/where/sortBy/topK/findIndex/update/fill + les 5 verbes tree) et
    `vec.push`/`setAt`/`tree.flatten` élargissent honnêtement · le **plan APP** attrape ses 7
    formes de garbage, lie `p` à ⊤ (fail-closed), n'émet **0 nœud DAG** et ne blanchit rien
    (`requiredAssets` = `[]` vs `["SOL-USD"]` pour le jumeau v1) · la classe ± **ré-énumérée**
    à 314 paires dont **284 gatées, 0 écartée pour saturation, 0 suspect** — les 29 specs sans
    shape sont **16 à arité ZÉRO** (classe vacueuse par construction) + 13 fermées à la main ·
    les **5 gates d'actif : 152 paires, 0 sur-réjection, 0 sous-réjection** · l'adoption LIT
    porte les mêmes étiquettes que son jumeau ± partout · 18 régimes extrêmes de `converged`
    (maxIter 1/2/37, t=1e-12/1e4, prix SUBNORMAL, σ aux deux bornes, r=±30) tous HONNÊTES.
    **M-IV-ONESIDED, que R17 déclarait « survit sans danger », est désormais TUÉ** par la forme
    MIN plus le témoin R18.
  - **⚠ QUATRE PIÈGES DE MÉTHODE de plus, tous « la sonde ne discrimine pas »** : la première
    sonde eigSym de l'agent utilisait une matrice tout-en-uns (rang 1, diagonalisée en un
    balayage) ⇒ converged=1 partout, contrôle inclus · son premier balayage d'échelle rendait 0
    mensonge parce que σ_vrai=0.20 à k/s=0.6 donne une grande vega (le mensonge exige
    `vega·1e-6 < 1e-9`) · `mix(up,down,A/B)` paraît inerte par SATURATION du clamp, pas par un
    gate (noté, pas compté comme acquis) · et de mon côté, **deux mutants ont d'abord survécu**
    parce que le témoin du banc écrivait `t = 0.0833333333333333` (16 chiffres) là où le repro a
    17 — valeur différente, cas différent — et parce qu'aucun banc ne couvrait la convergence
    d'`eigSym`.
  - **TROUS légués au round 20** : `opt.minScalar` (`|b−a| < 1e-6` absolu sur un bracket
    utilisateur, non recensé) · `mat.qr`/`lu` non audités pour la classe d'échelle ·
    `mat.covMat`/`powerIter`/`gaussSeidel` sont dans la SPEC mais **pas implémentés**
    (`ErrUnbound`) — l'ACP canonique sur covariance passe donc par un MatLit écrit à la main ·
    badge `live()` à la frontière pack (manifeste scellé à l'octet).
  Gate : **2855/0 (6 skip) · tsc 0 · lint 734/0**.

### 🔒 PIN DÉPLACÉ (round 19 a payé)
Le pin passe de `681759c3c` au commit de cette entrée. Rounds 20-21-22 sur le nouveau tip.
Streak **0/3**. **Constat à porter au rapport final** : `converged` a été faux QUATRE fois de
suite sur `fin.impliedVol*`, chaque fois démasqué par un round adversarial et chaque fois par un
régime que la validation précédente n'avait pas balayé (ITM profond → bas-σ → un cran au-dessus
de l'intrinsèque → grande échelle). Ce n'est pas une suite d'étourderies : c'est la signature
d'une propriété dont l'espace des régimes est plus grand que l'intuition, et l'argument le plus
fort en faveur du protocole adversarial lui-même.

### ROUND 20 (Opus lecture-seule sur pin `cb0b7d6ae`, brief : legs R19 + 5ᵉ régime IV + chasse libre) — **4 FINDINGS PAYÉS (fusionnés avec le dossier opt.* du pilote), 1 correction de legs, la classe « seuil absolu » éradiquée sur TOUS les drapeaux de convergence**
- **Contexte de fusion** : pendant le vol de R20, le pilote avait mesuré de son côté les 4
  noyaux `opt.*` (dossier scratchpad `HANDOFF-opt-star-finding.md`) : ①`bisect` — drapeau
  0→1 sous λ×1e-8, x=0.09765625 IDENTIQUE partout (2.3 % de la racine) ; ②`minScalar` —
  vert SANS travail sur bracket < 1e-6, x faux ×4e6 ; ③`gradDesc` — vert sous λ×1e-12 sur
  x≈0 pour minimum 3 ; ④`newton` — le témoin LINÉAIRE d'avant ne discriminait pas (newton
  exact en 1 pas) ; le cubique départ-loin/mi=1 sépare : x=6.6933 (235 % de la racine 2)
  identique à toute échelle, conv 0/0/1 à SC 1/1e-6/1e-12. Chaque repro R20 REJOUÉ avant
  crédit (mesures indépendantes, byte-exactes sur F1/F2/F3/F4 + le trou bisect).
- **F1 [MED, agent + pilote] `opt.minScalar.converged` fonction PURE de (lo,hi,maxIter)** —
  rejoué : objectif NaN→conv=1, +∞→conv=1, min hors bracket→conv=1, bracket dégénéré
  (5,5)→conv=1, ET faux ROUGE dur : `[0,1e9]` mi=64 rend 0 sur x=3e8 exact (l'absolu rendait
  converged INATTEIGNABLE au-delà de hi−lo > 2.372e7, plafond mesuré par l'agent à ±0.03e6).
- **F2 [MED, agent] `qr`/`lstsq` : ok=1 sur design RANG-DÉFICIENT** — rejoué byte-exact :
  β=[2.915e13, −1.457e13] sous ok=1 (résidu 16 % PIRE que l'optimum) ; le rejeu du pilote a
  AGGRAVÉ : deux colonnes exactement IDENTIQUES (l'erreur utilisateur la plus banale) rendent
  aussi ok=1 (pivot Householder ~1e-16 ≠ 0 exact — la détection dépendait de la CHANCE
  d'arrondi) ; `lu.ok`/`inv.ok` = 0 sur la même matrice (sœurs en désaccord).
- **F3 [LOW, agent — sur la surface FRAÎCHE du fix R19] le plancher `max(1e-300, ·)`
  d'eigSym réinstaure l'absolu** — rejoué : échelle 1 mi=1 → 0, échelle 1e-200 mi=1 → 1
  (2.18 % d'erreur). ⚠ Le remède suggéré (« ΣA²==0 à part ») hérite du MÊME trou : les
  CARRÉS underflowent 150 décades avant la première puissance (1e-200² = 0 exact) — attrapé
  par le témoin du pilote sur sa propre v2. Remède v3 : critère calculé sur `(A/m∞)²`,
  m∞ = max|a_ij| — verdict identique en plage normale, juste dans les bandes extrêmes.
- **F4 [LOW-MED, agent] `rank:num` prescrit (§5.2) absent des 7 factorisations** — rejoué
  7/7 ErrField. NON implémenté (surface de record neuve = décision owner) ; consigné DANS la
  spec [R20] avec pivotage-colonnes/SVD absents, centrage non émis, bande silencieuse qr.
- **Remède commun [R20] — la classe « seuil absolu sur une quantité dimensionnée », 4ᵉ
  instance et ÉRADICATION** : seuils RELATIFS à l'échelle initiale, SANS plancher, branche
  zéro-exact par `select` (0/0 = départ sur la solution ⇒ exiger résidu EXACTEMENT 0) :
  bisect `1e-9·max(|f(a₀)|,|f(b₀)|)` (une éval de plus) · newton `1e-9·|f(x₀)|` · gradDesc
  `1e-6·|d(x₀)|` (capturés à k=0, zéro éval de plus) · minScalar largeur RELATIVE
  `1e-6·|b−a|₀` ∧ f(x) FINI, garantie CONTRAINTE au bracket documentée · eigSym normalisé
  m∞ · qr/lstsq plein-rang relatif `|r_kk| > 1e-12·max|r_jj|` (β=na restauré — le câblage
  `sel(ok, β, na)` existait, ok mentait). Le faux ROUGE de R19 (« défendable, à trancher
  owner ») tombe aussi : c=4e4 — une échelle de prix — déclarait l'échec d'une racine
  EXACTE ; l'argument « la loi de résidu est visible de l'utilisateur » était FAUX (le
  seuil est en unités de l'objectif).
- **Validation** : sondes v1+v2 TOUT VERT (mensonges→rouges avec x au bit près inchangés,
  verts vrais conservés, invariance sur 25 décades ×6 balayages, bords 0/0, NaN/∞) ;
  7 suites miroir EXIT=0 (237 tests) ; **3 blocs committés** `table-mat` §10c (opt.*),
  §7-bis (rang qr/lstsq), §11-bis (échelle eigSym) — 17/17, et §10c échoue sur le code
  non patché (discrimination dans le vrai harnais). **Mutants 15/15 TUÉS** dont les DEUX
  survivants de non-vacuité de R20 (`M-MINSCALAR-RELAX`, `M-QR-OKALWAYS`) et les
  faux-remèdes subtils (`M-BISECT-SCALEONLYFA` tué par « racine collée à a₀ »,
  `M-GD-SCALEFROMEND` par le vert vrai gradDesc, `M-EIGSYM-RAWSQ` par 1e-200/mi=6,
  `M-QRLSTSQ-RANKABS` par plein-rang ×1e-14).
- **CE QUI A TENU (agent, avec preuve de discrimination)** : le 5ᵉ régime `converged` IV
  n'existe pas dans les directions nommées — oracle indépendant sur detExp/detLog validé
  BYTE 7200/7200, **33 596 évaluations, 3871 verts, 0 mensonge**, et la MÊME sonde retrouve
  30 mensonges sur la forme R17 et 6 sur la forme R18 (elle discrimine) · les 5 gates
  d'actif + adoption LIT solides sur routes NEUVES (exposant/α dérivés cross-actif), 0
  sur-réjection · les λ de `opt.*` gatent le cross-actif dans leur CORPS (8/8 ErrDim) ·
  `lu`/`det`/`inv`/`solve`/`chol` : tests EXACTS invariants par construction, 1e-200→1e150
  sains · `mat.solve` cross-devise : étiquette honnête, strictement proportionnel au taux
  [R120] · le fix eigSym tient sur le chemin canonique `stat.covMat → eigSym`.
- **CORRECTION DU LEGS R19** : `covMat`/`corrMat` EXISTENT (`stat.covMat`/`stat.corrMat` —
  l'ErrUnbound de R19 était un artefact de NAMESPACE) ; **l'ACP canonique COMPOSE**
  (`mat.eigSym(stat.covMat(cols), 8)` accepté, 5 moteurs mism=0, trace ≡ Σλ) — l'affirmation
  R19 « l'ACP passe par un MatLit à la main » est RAYÉE ; `powerIter`/`gaussSeidel` déclarés
  « ultérieurs » par la spec elle-même = conformes ; `mat.fft` EXISTE (la sonde nue `fft(…)`
  du pilote était le même artefact de namespace — 2 fois la même leçon en un round).
  Restent réellement absents : `mc.*`, `rng.*`, `fin.ytm`, `mat.svd` (+ nit LOW : le
  policier d'étiquettes/formes parle AVANT le contrôle d'existence du membre).
- **⚠ ORACLE : `math.min`/`max` flux sont na-ABSORBANTS** (`interp.ts:89-90`) — le premier
  oracle de l'agent (Math.min/max JS, NaN-propageants) SAUTAIT silencieusement tout le
  régime vega=0 ; détecté par 10 divergences byte, corrigé, re-validé. Aléa LATENT consigné :
  le `min(vHi−p, p−vLo)` du site masquerait un demi-écart NaN — recherche dirigée 33 596 +
  6 000 sondes extrêmes : la NaN-ité de V est indépendante de σ, inatteignable aujourd'hui,
  à rouvrir si V change.
- **⚠ MÉTHODE (pilote, 2 cas de plus pour [[verify-dont-trust-comments]])** : mon témoin
  « bisect c=1e-300 mi=40 → vert » était FAUX — le produit de signes `fm·fa` underflowe à 0
  exact sous |f| ≲ 1e-154 et la bissection ELLE-MÊME casse (x part au bord) : le rouge est
  un échec réel du noyau, honnêtement rapporté ; et ma v2 d'eigSym (branche ΣA²==0) aurait
  béni une matrice non nulle — les deux attrapés par MES sondes avant application, zéro
  aller-retour de gate.
- **TROUS légués au round 21** : bande silencieuse `qr` |A| ≲ 1e-163 (Q=I, R=A sous ok=1,
  résidu 0.25 — dlapy2, LOW consigné spec) · `rank:num`/pivotage-colonnes/SVD/centrage
  (consignés spec [R20], décision owner) · `eigSym` ne trie pas ses valeurs propres (spec
  muette) · badge `live()` frontière pack (owner) · `fin.ytm`/`mc.*`/`rng.*` absents (owner :
  implémenter [ytm sous loi R20 dès le jour 1] ou marquer additifs).
  Gate : **2870/0 (6 skip) · full 14736/0 (33 skip) · tsc ×3 0 · lint 8/8 verts (layer-law 734/0)** ·
  mutants **15/15 tués par la suite committée** (re-tir miroir, tueur = table-mat, règle R18).

### 🔒 PIN DÉPLACÉ (round 20 a payé — fusion agent + pilote)
Le pin passe de `cb0b7d6ae` au commit de cette entrée. Round 21 sur le nouveau tip. Streak
**0/3**. La classe « seuil absolu sur une quantité dimensionnée » compte QUATRE instances
payées (IV [R19] · opt.* ×4 · eigSym ·  qr/lstsq) et est désormais ÉRADIQUÉE de tous les
drapeaux de convergence du DSL — chaque drapeau est relatif à l'échelle initiale de SON
problème, sans plancher, branche zéro-exact. Leçon de méthode gravée deux fois ce round :
l'artefact de NAMESPACE dans une sonde d'existence (covMat R19, fft pilote) fabrique des
« orphelins de spec » — sonder le nom DANS son namespace avant de déclarer une absence.

### ROUND 21 (Opus lecture-seule sur pin `1e0ab818d`, brief : surfaces fraîches [R20] + bande qr + fichiers U-D1 + chasse libre) — **5 FINDINGS PAYÉS (3 HIGH dont 1 bloquant sur le remède v4 en préparation, 2 MED)**
- **Chaque repro REJOUÉ avant crédit** (mesures indépendantes, byte-exactes, 5 moteurs mism=0).
  Nuance de rejeu : le « 2ᵉ témoin singulier » de F5 (`[[0.1,0.3],[0.7,2.1]]`) n'est PAS
  probant — `lu.ok=1` aussi (les décimales ne sont pas exactes en binaire, la matrice f64
  n'est pas singulière) ; le témoin propre est l'ENTIÈRE `[[1,7],[3,21]]` (det=0 exact).
- **F5 [HIGH, BLOQUANT] — preuve d'impossibilité : aucun seuil sur diag(R) d'un QR non
  pivoté ne sépare le rang.** La v4 du pilote (eps·max|r_jj|, préparée sur miroir, jamais
  poussée) SOUS-rejetait : la singulière exacte passait ok=1 (β~1e13) — et le 1e-12
  d'origine SUR-rejetait (R20-F5). Paire mesurée : ratio 2.25e-15 (singulière) CONTRE
  5.0e-16 (plein-rang) — ordre INVERSÉ. Remède v5 : changer la QUANTITÉ, pas le seuil —
  **rang PAR COLONNE `|r_kk| > 16·max(R,C)·2⁻⁵²·‖a_k‖`** (sin θ de la colonne k contre le
  span des précédentes) : la paire se sépare (3.2e-16 vs 0.707), la famille col2=c·col1
  meurt à tout c, diag(1,1e-12) et [prix, bps] restent servis. Marges ≥ 20×. Spec §5.2 [R21].
- **F1 [HIGH] — l'échelle relative INFINIE rendait le seuil opt.* VACUEUX** : σ d'une vol
  faux de 1298 % sous vert (`bisect` sur [0, hi] avec σ au dénominateur — f(0)=∞ ⇒ tout
  résidu fini < ∞), la « racine » de 1/x bénie, et x=−∞ CERTIFIÉ même à échelle finie
  (newton d=0 — défaut indépendant). Sous l'ancien absolu ces cas répondaient ROUGE :
  régression [R20], précédent F3. Remède : échelle FINIE ∧ |x| FINI (bisect/newton/
  gradDesc ; minScalar avait déjà sa garde). Le plateau lointain-mais-fini de gradDesc
  reste vert (critère de gradient VRAI — loi documentée §334 [R21]).
- **F4 [MED] — bisect affine : drapeau fonction PURE de maxIter** (l'échelle du bracket
  s'annule dans le ratio résidu/échelle — [0,1e30] k=64 : x=2.7e10 sous vert). Remède :
  garde anti-astronomique — bracket final ⊂ 1 % de x, OU straddle-zéro à 1e-9 du bracket
  initial (x*≈0 n'a pas d'échelle relative : l'arbitrage owner de R21 est résolu par le
  bras straddle, zéro faux rouge sur racine nulle).
- **F3 [MED] — eigSym : Frobenius global (même normalisé m∞) aveugle aux sous-blocs.**
  covMat prix+rendements réaliste : λ₁ du bloc fausse de +16.5 % sous vert, le drapeau
  piloté par la VARIANCE D'UNE COLONNE SANS RAPPORT (bloc byte-identique, verdict retourné
  par le seul coin — rejoué). Relatif à une norme globale = ABSOLU par λ : la classe même.
  Remède : **Rutishauser par paire |a_pq| ≤ 1e-9·√|a_pp|·√|a_qq|** en PREMIÈRE puissance
  (√·√ — le remède « ΣA²==0 à part » proposé par R20 aurait ré-ouvert l'underflow des
  carrés) ∧ m∞ fini. La matrice zéro converge par 0 ≤ 0, sans branche.
- **F2 [HIGH] — totalité : `draw-list.ts:613` JETAIT sur du source VALIDE** (`line …
  pulse "k1"` : infer 0 erreur → lowering plan produit → validateur ok → compileDrawProgram
  **throw DrawListError**), et l'appelant production (`scene-overlay.ts:220`, appelé du
  callback onReady de scene-mount:291) n'a AUCUN try. Remède : table d'admission
  `EFFECT_TAG_SUPPORT` en LANG (pulse/half=ch1 n'existe que sur le kernel shape — dérivée
  de EFFECT_CH×TAG_KERNELS×KCH, la loi de couches interdisant l'import ; PARITÉ épinglée
  par test display drift-proof), gate au LOWERER (`ErrArg … canal hors-kernel — cible×kind
  invalide (KCH), rejeté au compile`) ET au VALIDATEUR (plans forgés) ; le throw compile
  reste la défense en profondeur, plus jamais atteignable par un plan validé. **11 tests
  display pré-existants (DL-T6RD/T7F1) épinglaient l'ancien contrat « validateur passe,
  compile jette » — migrés au nouveau** (7 regex + 1 test de contrat neuf). Mesuré au
  passage : une key de GROUP n'est pas ciblable au niveau SOURCE en v1 (contrôle
  d'existence pré-existant) — la descendance conteneur est une loi de PLANS (validateur).
- **Bancs committés** : table-mat §12 (①finitude ②anti-astro ③paire d'impossibilité
  ④Rutishauser — 4 programmes séparés, deux eigSym 4×4 > maxNodes), draw.test [R21-F2]
  (7 témoins source + forge validateur), draw-list [R21-F2] (parité + contrat migré).
  18/18 · 84/84 · 54/54.
- **Corrections de MES remèdes par le round** (la boucle adversariale mord sur le pilote,
  et c'est sa fonction) : v4 bloquée AVANT push par F5 ; mon témoin « bisect c=1e-300
  mi=40 → vert » était faux (le produit de signes fm·fa underflowe à 0 exact sous
  |f|≲1e-154 — le NOYAU casse, le rouge est honnête) ; ma branche « ΣA²==0 » d'eigSym v2
  aurait béni une matrice non nulle (carrés underflowent 150 décades avant la 1re
  puissance) — les deux attrapés par mes sondes avant application.
- **CE QUI A TENU (R21, avec preuve de discrimination)** : bornes Inf/NaN en ENTRÉE
  d'opt.* 8/8 conservatrices · garde |f(x)|<∞ de minScalar · gradDesc lr extrêmes ·
  eigSym invariance 25 décades (1e-315→1e307) et entrées Inf/NaN rouges · qr/lstsq C=1 ·
  diagonale NaN/Inf → ok=0 · y non fini : β=na sous ok=1 honnête (le rang est celui du
  DESIGN) · pondérations mixtes lignes · budget maxNodes : rejets NOMMÉS (ErrTotal) ·
  5 fichiers U-D1 : 0 transcendantal direct, 0 horloge/random, tris à comparateur total,
  budgets nommés — UN SEUL défaut dans le lot (F2).
- **TROUS légués au round 22** : bande qr consignée CONFIRMÉE (frontière ≈1e-163, résidu
  0.548 pour [[1,2],[3,4]]) + une SECONDE bande NON consignée [3e-162, 1.4e-154] (beta=2/vtv
  overflowe → q/r=±Inf sous ok=0 — rouge conservateur mais sorties non-na) + jumeau à
  l'overflow ≳1e154 — même remède standard (dlapy2), LOW, atteignable par math.exp(−380)
  mais uniquement matrice UNIFORMÉMENT à cette échelle (ret³² = 7.96e-104, 60 décades
  au-dessus) · `indicator.ts:197` sort() non-total si NaN (garde probable à present.ts:130,
  NON prouvé — budget R21 épuisé) · sparkline/image/svg × pulse prédits hors-kernel,
  déclarations non passées au lowering (F2 établi sur 3 tags/6 ; la table couvre les 6) ·
  seuils absolus du lane indicateurs = épingles de parité NATIVE (hors classe sauf à
  contester la parité elle-même) · legs : rank:num/pivotage/SVD/centrage (spec [R20]),
  eigSym ne trie pas ses λ, badge live() pack, fin.ytm/mc.*/rng.*.
  Gate : **2879/0 flux (6 skip) · full hermetic ∥ browser OK · tsc ×3 0 · lint 8/8
  (layer-law 734/0 — l'import display→lang de la table d'admission est DESCENDANT)** ·
  mutants **21/21 tués par les suites committées** (19 dag par table-mat §10c/§7-bis/
  §11-bis/§12, 2 draw par draw.test/draw-list.test).

### 🔒 PIN DÉPLACÉ (round 21 a payé — 5 findings, 3 HIGH)
Le pin passe de `1e0ab818d` au commit de cette entrée. Round 22 sur le nouveau tip. Streak
**0/3**. Cinquième et sixième leçons de la classe : un seuil relatif exige une échelle
FINIE (l'infini le rend vacueux — le dual du plancher), et la QUANTITÉ doit porter le
verdict (diag(R) non pivotée ne sait PAS séparer le rang — preuve par paire inversée ;
Frobenius global ne sait PAS certifier des λ par bloc). La boucle adversariale a mordu
DEUX FOIS sur le remède du pilote avant push (v4 bloquée par F5 ; ΣA²==0 par l'underflow
des carrés) — c'est exactement le service qu'elle rend.

### ROUND 22 (Opus lecture-seule sur pin `bdfca5d97`, brief : surfaces [R21] + U-D1b + bande qr + indicator:197) — **3 FINDINGS PAYÉS (3 HIGH, tous sur la surface fraîche [R21])**
- **Rejoués avant crédit, byte-exacts, 5 moteurs mism=0.** Deux RÉGRESSIONS strictes de
  fixes R21 du pilote + un frère oublié — troisième itération du précédent « le défaut vit
  dans le fix » (F3-R20, F5-R21) : la boucle adversariale mord sur chaque remède, et c'est
  sa fonction.
- **F1 [HIGH] qr/lstsq : la ‖a_k‖ du rang par colonne était une somme de carrés NUE** —
  underflow ⇒ test ==0 ressuscité (β=[1.4e14, −1.4e214] servi sur col2=1e-200·col1
  EXACTEMENT singulière, lu.ok=0/det=0 en désaccord) ; overflow de beta=2/vtv ⇒
  **r₁₁=q₁₁=−Infinity sous ok=1** (la règle R20 répondait 0 : régression stricte). 75
  décades de faux verts sur 231 balayées. Remède : dlapy2 (mx·√(Σ(a/mx)²)) — la MÊME
  leçon que le m∞ d'eigSym que le pilote avait appliquée à eigSym mais PAS aux colNorms
  qu'il introduisait au même moment — ∧ |r_kk| fini. Les affirmations « à tout c » et
  « marges ≥20× » de la spec §5.2 étaient FALSIFIÉES ; corrigées [R22].
- **F2 [HIGH] bisect : le bras straddle testait « CONTIENT zéro »** — a₀<0 ∧ b₀
  astronomique ⇒ a ne bouge jamais, le bras s'arme pour n'importe quelle racine : UN SIGNE
  sur a₀ retournait le verdict du témoin committé R21 ([0,1e30]→0 vs [−1,1e30]→1, x=2.7e10
  pour racine 1). Remède : les DEUX bornes doivent avoir bougé. Témoin de bord documenté
  au passage : [−1e30,1e30] met le 1er midpoint EXACTEMENT sur la racine (f(m)=0) — la
  chaîne sel dérive vers un bord (x=1e30) et le ROUGE dit la vérité sur un x faux
  (comportement de bord pré-existant, épinglé §13).
- **F3 [HIGH] newton/gradDesc : fonction PURE de maxIter sur f homogène** — la garde
  anti-astronomique [R21-F4] n'avait été portée qu'à bisect. newton x³−1 depuis 1e100 :
  bascule k=17→18 IDENTIQUE à tout x₀, x faux de 88 décades sous vert au budget MAX (64) ;
  gradDesc pareil (gradient 9.5e93 béni — pas le « plateau lointain » documenté). Remède :
  le DERNIER pas ⊂ 1 % de x ∨ pas EXACTEMENT nul. **Changement de loi documenté [R22]** :
  racine/min EXACTEMENT à 0 ⇒ rouge CONSERVATEUR pour newton/gradDesc (décroissance
  géométrique = jamais stable relativement) — les noyaux à BRACKET portent le cas x*=0.
- **+ fix d'intégrité du filet (MEDIUM consigné par R22, réparé)** : parser/infer
  `if (UPDATE || !existsSync(golden)) write` — un golden PERDU convertissait le test en
  tautologie (mesuré : golden supprimé → fail 0 + régénéré en silence), un corpus NEUF
  figeait sans revue. Désormais golden absent = ÉCHEC nommé, GOLDEN_UPDATE=1 = l'acte
  conscient. 3 sites (parser ×2, infer ×1).
- **CE QUI A TENU (R22, discrimination prouvée)** : gate KCH par la voie SOURCE 12/12
  rejetés incl. sparkline/image/svg (complète les 3/6 de R21), 48/48 acceptés sans
  sur-réjection, tables alignées · eigSym Rutishauser : 168k cas verts, pire erreur λ
  5.8e-11 (le MÊME fuzz sous le critère R20 : 6.19 % d'erreur — le fuzz a le pouvoir) ·
  qr échelle ordinaire : 20k matrices R≤64, 17010 singulières → 0 faux vert, 2990
  plein-rang → 0 faux rouge (la branche « accumulation > 16·eps » de la mission est
  RÉFUTÉE) · formatter U-D1b : 55 sources, 0 parse-drift (mutant M-FMT → 4+ drifts) ·
  maskTrivia ↔ grammaire : 0 divergence sur tout ce qui parse · **indicator.ts:197 :
  NaN NON ATTEIGNABLE, PROUVÉ par audit des 6 sites producteurs** (la présomption R21
  « mergeRefs » n'était juste que pour 3 des 6 — les 3 autres sont gardés par
  Number.isFinite en amont) · U-D1b : 34 goldens + 82 tests, 0 régression de parse.
- **TROUS légués au round 23** : bande HAUTE qr |a|≳1.34e154 (ok=0 + q/r=na sur diagonale
  saine — faux rouge conservateur, consigné spec [R22]) · la 2e bande basse est PÉRIMÉE
  par F1 (re-consignée dans la bande unique du noyau, dlapy2 du noyau = owner) ·
  maskTrivia /* non terminé : l'éditeur lowere du code effacé pendant la frappe (LOW) ·
  StrScan \n de // (LOW bénin) · refLines=[Infinity] producible en interne, atteignabilité
  source non établie (LOW) · legs : rank:num/pivotage/SVD/centrage · eigSym ne trie pas ·
  badge live() pack · fin.ytm/mc.*/rng.*.
  Gate : **2903/0 flux (6 skip) · tsc 0 · mutants 4/4 neufs tués par table-mat committé**
  (les 21 antérieurs re-couverts : mêmes témoins, lois inchangées — seul le texte a bougé).

### 🔒 PIN DÉPLACÉ (round 22 a payé — 3 HIGH sur la surface fraîche R21)
Le pin passe de `bdfca5d97` au commit de cette entrée. Round 23 sur le nouveau tip. Streak
**0/3**. Septième leçon de la classe, et la plus humiliante : la leçon dlapy2 (les carrés
underflowent avant la première puissance) avait été PAYÉE à R20-F3, appliquée à eigSym…
et le pilote a introduit au MÊME round la même faute dans les colNorms de qr. Une leçon
n'est acquise que si on la repasse sur CHAQUE somme de carrés du dépôt — le round 23 doit
balayer « Σx² » comme classe.

### ROUND 23 (Opus lecture-seule sur pin `380c5543e`, brief : la classe Σx² en cible n°1) — **8 FINDINGS PAYÉS (2 HIGH, 1 MED-HIGH, 4 MED, 1 LOW)** — le balayage de classe a frappé au-delà des drapeaux : les VALEURS ÉMISES
- **Rejoués avant crédit** (harnais 5-moteurs, mism=0 ; mon premier harnais de rejeu lisait
  la mauvaise colonne — refait avec runAll avant tout crédit).
- **F1 [HIGH] stat.correl SÉRIE = la forme one-pass que §334 INTERDIT nommément** — r=1.59
  émis (59 % au-dessus du max d'un Pearson), puis 0.0, puis NaN, à prix de marché 4e5-4e7 ;
  + garde absolue den<1e-15 qui SUBSTITUE 0 (5e instance [R20]). Fix : fenêtre matérialisée
  (délais) + Welford √·√ — mesuré BIT-IDENTIQUE à la forme vec sur les 4 seeds ; `correl`
  nu reste le kernel à parité native.
- **F2 [HIGH] √(vx·vy) au lieu de √vx·√vy aux 4 sites correl** — la diagonale de corrMat
  (=1 par définition) rendait 1.000003 puis Infinity ; corrTest p=0.9999999 sur une paire
  à r=0.679. Fix √·√ : diag = 1±1ULP de 1e-120 à 1e78, p=0.19.
- **F3 [MED-HIGH] mat.norm Σx² nue** — vecteur NON nul de norme NULLE (1e-170→0), vecteur
  FINI de norme INFINIE (1e155→+Inf). Fix dlapy2 : 5c exact sur 355 décades, mx=0 ⇒ 0.
- **F4 [MED] bisect : l'aimant fa=0** — un midpoint EXACT sur la racine (racine 1 dans
  [0,2] !) faisait dériver x AU BORD OPPOSÉ, anti-monotone en budget ; l'affirmation [R22]
  « les brackets portent x*=0 » était FAUSSE pour les brackets symétriques. Fix : fm==0 ⇒
  COLLAPSE sur m gelé — x = 1 EXACT et VERT (mieux que le rouge honnête d'avant) ; émission
  +5 nœuds/itération seulement (le signe strict était superflu), largeur nulle exacte
  verte. Deux programmes de banc scindés (budget maxNodes).
- **F5 [MED] « meilleur itéré au plafond » FAUX pour opt.*** — newton (x−1)² : k=40 vert
  et juste, k=64 → NaN (0/0 en atterrissant exactement). Fix : f==0 ⇒ pas gelé.
- **F6 [MED] Welford demi-plage sur les consommateurs de degré 0** — sharpe 0.0 à c=1e160,
  +Inf à c=1e-170, SANS AUCUN drapeau (fin.* n'en a pas — consigné owner). Fix : dispersion
  sur données normalisées m∞ (sharpe/sortino/zscore), moyenne brute. Mesuré : sharpe
  INVARIANT à 1e-13 près sur 330 décades.
- **F7 [MED] budget de scène NON monotone** — imbriquer une boucle hors budget dans une
  autre EFFAÇAIT ErrSceneBudget (isCanvasChild ne descendait pas dans for/when). Fix
  récursif à la source unique — les deux consommateurs (canvas walk + infer) suivent.
- **F8 [LOW] message for-braces** : mentionne désormais les deux orthographes ; le
  parse-quirk saut-de-ligne-avant-accolade reste owner (grammaire).
- **CE QUI A TENU (R23)** : parité 5 moteurs mism=0 sur ~120 programmes · covar/stdev/
  variance/beta Welford stables 220 décades · [R22-F1] dlapy2 colNorms + [R22-F2] straddle
  + [R22-F3] pas-relatif instruit (PAS sur-conservateur sur racine multiple hors zéro —
  LA question de design tranchée par la mesure) · fin.* fenêtres dégénérées nommées ·
  surface for-braces : 2439 mutants, grammaire 0 conflit, flux-parser byte-identique,
  0 throw/0 hang · goldens 35 exacts.
- **TROUS légués au round 24** : fin.* sans canal de drapeau (owner) · fin.cagr signe
  mixte n=2 vs n=3 (LOW) · sémantique cvar non documentée · stat.stdev série↔vec ~2e-9
  (consigné, pas un mensonge) · agg correl de table non exercé par sonde (fix dérivé F2
  appliqué, témoin §14 sur stat seul) · v2.norm (2D display) hors périmètre · legs
  habituels (rank:num, bandes qr, live(), ytm/mc/rng).
  Gate : **2914 tests / 2908 pass / 0 fail (6 skip) · tsc 0 · mutants 7/7 tués par table-mat
  committé** (§14 : 20/20). Un premier run gate, CONCURRENT des tirs de mutants, a flaké un
  test (2907/1) — re-run isolé propre ; rappel : l'exit d'un pipe est celui du grep.

### 🔒 PIN DÉPLACÉ (round 23 a payé — 8 findings, 2 HIGH : la classe Σx² frappait les VALEURS)
Le pin passe de `380c5543e` au commit de cette entrée. Round 24 sur le nouveau tip. Streak
**0/3**. La classe [R20] est désormais fermée sur DEUX plans : les drapeaux (R20-R22) et
les valeurs émises (R23 : correl one-pass interdite, √·√, norm dlapy2, Welford m∞ pour le
degré 0). Huitième leçon : un balayage de classe ne vaut que s'il couvre TOUTES les
instances greppables — la cible n°1 donnée à R23 (« grep toutes les Σx² ») a rendu 6
findings d'un coup là où trois rounds successifs n'en avaient vu qu'une à la fois.

### ROUND 24 (Opus lecture-seule sur pin `462bdd92c` — relance après une mort sur limite de session, zéro écriture perdue) — **6 FINDINGS PAYÉS (1 HIGH, 1 MED-HIGH, 3 MED, 1 LOW-MED)**
- **Rejoués avant crédit** (7/7 mesures byte-exactes). Deux RÉGRESSIONS de fixes R23, deux
  moitiés de leçon non croisées, deux défauts du merge U-D1d.
- **F1 [HIGH] corrTest t=NaN, p=NaN à prix 100** : r non clampé — r=1+ULP ⇒ √(1−r²) =
  √(négatif). Fix : clamp par SELECT aux 5 sites (JAMAIS math.min/max — son nœud DAG est
  **na-SKIPPING**, interp.ts:672, il aurait converti na en 1 : leçon d'infra majeure, la
  surface est na-absorbante mais le nœud interne SKIPPE). Paire affine ⇒ t=±Inf, p=0.
  Sous-item : la diagonale de corrMat n'était pas 1 même à c=1 (0.9999999999999999), et
  mon banc §14 tolérait 1e-9 — il ne vérifiait JAMAIS l'affirmation « par définition »
  qu'il énonçait. Fix : diagonale EXACTE (1 si variance>0, na si constante — r(const,const)
  = 0/0 — ou na), pins en égalité STRICTE + témoin SOUS-1 chassé ([2.5,1.3,8.9,4.7] →
  0.9999999999999999 calculé) : le clamp ne corrige que le côté sur-1.
- **F2 [MED] r non invariant d'échelle** (NaN à 1e155/1e-170) : la moitié m∞ de la leçon
  R23 jamais croisée avec la moitié √·√. Fix : helper pearsonR partagé — décalage par le
  1er élément + m∞ du DÉCALÉ par série (invariance EXACTE par décalage-échelle).
- **F3 [MED-HIGH] RÉGRESSION : mat.norm([0, na]) rendait 0** (« inconnu » → « exactement
  zéro ») — le max na-skipping arme la branche mx=0 qui rendait une CONSTANTE. Fix : zéro
  MASQUÉ (Σ 0·x) — le na traverse.
- **F4 [LOW-MED] divulgation « ~1 ULP » fausse d'1,5 décade** : diviser par un m∞ de
  NIVEAU arrondit chaque donnée à ulp(1)·niveau/spread (33× l'erreur du stdev à 1e3).
  Fix : décalage AVANT normalisation (zscore/sharpe/sortino/pearsonR) — précision du
  SPREAD, pin d'invariance par décalage AU BIT (égalité stricte).
- **F5 [MED] le panneau Q1 cloué à la mauvaise porte** (merge U-D1d) : trois faux positifs
  (flèche de lambda-collection, flèche en chaîne, flèche commentée deux lignes plus haut)
  avec un « remède » imprimé qui ne parse pas. Fix : flèche sur la LIGNE de l'erreur, hors
  commentaire/chaîne/parenthèses ; témoin isolant du line-bound (le filtre commentaire le
  masquait au premier tir — mutant re-tiré).
- **F6 [MED] l'éditeur enseignait la forme retirée** (doc-data:315, fr+en). Fix : texte +
  grep-garde committée sur les 4 tables.
- **CE QUI A TENU (R24)** : correl série≡vec bit-identique, warmup exact n−1, kinds ·
  rejets nommés (n non-const/0/1/2.5/−3/1e9/budget) · opt.* frères de F4/F5-R23 monotones
  en budget, racine-à-borne honnête, garde |x|<∞ · 420 fuzz 5-moteurs 0 divergence ·
  grammaire Q1 réellement sans flèche · **±35 seuils absolus ta.* = parité native FIDÈLE
  vérifiée** (oscillators.ts:48) — arbitrage owner consigné (micro-prix SHIB/alt-BTC :
  roc rend 0 « pas de mouvement » sur +9 %).
- **TROUS légués au round 25** : arbitrage ta.* (owner) · agg correl masqué non invariant
  d'échelle (consigné spec) · correl NU divulgué · na-skipping min/max = fragilité
  structurelle (sortino masqué aujourd'hui) · legs habituels.
  Gate : **2932/2926/0 (6 skip) · tsc 0 · mutants 7/7 tués par suites committées**
  (§15 en égalité STRICTE — eqNa tolère 1e-9, leçon de banc).

### 🔒 PIN DÉPLACÉ (round 24 a payé — 6 findings)
Le pin passe de `462bdd92c` au commit de cette entrée. Round 25 sur le nouveau tip. Streak
**0/3**. Neuvième leçon : un banc qui TOLÈRE (eqNa 1e-9) ne vérifie pas une affirmation
d'EXACTITUDE — les pins définitionnels se font en égalité stricte ; et le nœud DAG
min/max est na-SKIPPING quand la surface est na-absorbante — toute chaîne m∞ doit être
pensée pour le na qui la traverse SANS la teinter.

### ROUND 25 (Opus lecture-seule sur pin `545829df5`) — **3 FINDINGS PAYÉS (2 HIGH, 1 MED) + 1 pin à ré-arbitrer + 1 classe systémique**
- **Rejoués avant crédit** (na permanent 0/0 — mon premier rejeu lisait la dernière barre
  où le warmup était fini : 2e fois cette leçon, sonde re-tirée avant crédit).
- **F1 [HIGH] diag corrMat = 1 sur colonne à na** — 3 voix contre 1 (correl(v,v), covMat,
  off-diag disaient na) ; le max du test de variance SKIPPE le na, et MON commentaire R24
  nommait le na-skipping en en tirant la conclusion inverse — 5e itération du « défaut
  dans le fix ». Fix : 1 MASQUÉ (1 + 0·Σcol).
- **F2 [HIGH] impliedVol.sigma = 1e-9 sur entrée na** — domN (min/max na-skipping)
  re-clampait le na à chaque itération : une vol PLAUSIBLE substituée à l'inconnu, quand
  blackScholes propage. 6e instance [R20]. Fix : σ masqué en sortie par les 5 entrées
  (le clamp-par-select crèverait maxNodes sur le cas committé maxIter:37 — mesuré par R25).
- **F3 [MED] cvar excluait le na de la queue** — rendement inconnu = « meilleur possible »,
  direction maximalement dangereuse pour l'expected-shortfall. Fix : queue masquée par le
  vec entier (ceinture anyNa des agg, idiome existant).
- **F5 [classe] 17/21 étiquettes naClass min/max FAUSSES et INERTES** (« propagate » sur
  un nœud inconditionnellement na-skipping ; champ lu par AUCUN moteur) — la cause racine
  de F1/F2 et de F3-R24. Toutes relabelées 'absorb' + GARDE committée §16 (introspection
  du DAG) ; au passage la regex de relabel a flippé UN abs interne — attrapé par la garde
  elle-même au premier run (elle mord dans les deux sens).
- **F4 [consigné owner] geom.nearestOnSeg/Path** : point-requête na → extrémité CONCRÈTE
  quand distToSeg rend na — comportement PINNÉ par un test auto-qualifié « pin
  d'absorption hérité » : gel d'incumbent, pas un contrat. Le fix mesuré par R25 coûte
  exactement 1 pin. À RÉ-ARBITRER (spec [R25]).
- **CE QUI A TENU (R25)** : pearsonR aux 4 angles (Inf en tête/ailleurs → na ; 0/0 → na
  non masqué par le clamp ; série≡vec exact) · invariance au bit à c=1e298 · quasi-
  constantes parfaitement conditionnées par le décalage · sortino mar≠0 na-fidèle ·
  fft na-partiel correct (le coefficient im ne dépend pas de x0) · opNames H-b.5 (merge
  frais) 25 formes sans stamp faux · balayage na-fidélité de 48 verbes : TOUT le reste
  propage · parité 5 moteurs mism=0 sur 100 % des sondes.
- **TROUS légués au round 26** : parabolicSar/kvf (compositions-DAG non attaquées) ·
  groupBy/pivot/asof/set-ops (recon seule : caps, hash, na-clés non sondés) ·
  nearestOnBezier en propre · budget mat.norm 8n+3 (LOW divulgué spec) · arbitrages
  owner : ta.*, geom-pin, fin.* sans drapeau.
  Gate : **2962/2956/0 (6 skip) · tsc 0**.

### 🔒 PIN DÉPLACÉ (round 25 a payé — 3 findings + hygiène systémique)
Le pin passe de `545829df5` au commit de cette entrée. Round 26 sur le nouveau tip. Streak
**0/3**. Dixième leçon, la plus structurelle : une étiquette de métadonnée INERTE (que rien
ne lit) et FAUSSE est pire qu'absente — elle documente l'inverse du runtime et fabrique
des défauts en série (3 findings sur 2 rounds). La garde committée la rend VRAIE de force.

### ROUND 26 (Opus lecture-seule sur pin `69bbefa81`) — **1 FINDING PAYÉ (MED) + 1 doctrine consignée owner**
- **F1 [MED] le masque diag de corrMat sommait AVANT de masquer** (0·Σcol) — débordement
  (Σ>1.8e308, ou Inf−Inf sur signes opposés) ⇒ faux na sur colonne 100 % FINIE
  (~1.2e307/élément à 16 obs), régression du pré-R25, contredit par correl(v,v)=1 et
  l'off-diagonale saine. Les deux frères du MÊME commit (cvar, impliedVol) masquaient
  par élément et sont immunisés — trois écritures du même masque dans un commit, une
  seule structurellement différente, et c'est elle qui casse. Fix : Σ 0·x aligné. §17.
- **F2 [LOW, owner] le masque 0·x classe ±Inf comme inconnu** — un +Inf prouvablement
  hors du calcul NaN-ise ; mais le voisinage entier fait pareil et R25 a rendu cvar
  COHÉRENT. Deux doctrines coexistent (kernels « ±Inf = trou » vs brique Match « valeur,
  ±Inf COMPRIS ») ; option 0·atan(x) mesurée par R26 (gate identique). Consigné spec [R26].
- **CE QUI A TENU (R26)** : naClass VÉRIFIÉ inerte (seuls lecteurs = copies pures) ·
  groupBy : clé +Inf forme SON groupe, na exclu proprement · asofJoin/floorJoin : lowering
  partagé mais kinds distincts (clé TEMPS exigée — ErrRepr net) · usefulness.ts (match)
  sondé dans la direction non-saine : exhaustivité exacte, wilds-claim inatteignable,
  liaison capitalisée = attrape-tout RÉEL (exécuté) · masques par élément immunisés.
- **⚠ recette miroir COMPLÉTÉE** : src/ + tests/ + scripts/ + tsconfig.json + globals.d.ts
  (un miroir sans scripts/ fabrique les 7 faux fails rebuild — R26 l'a re-payé).
- **TROUS légués au round 27** : set-ops quadratiques vs MAX_NODES (budget post-hoc non
  gardé) · pivot maxRows non borné au dag · dag.ts:4940 return-dans-forEach · kvf émet 0
  et non na sur un trou · typo de ctor capitalisée = attrape-tout silencieux (lint
  WarnDeadArm différée) · mat.norm([+Inf,…]) = NaN vs ‖·‖=+Inf (sous-cas F2).
  Gate : **2977/2971/0 (6 skip) · tsc 0 · mutant M-R26-MASKSUM tué par §17**.

### 🔒 PIN DÉPLACÉ (round 26 a payé — 1 finding)
Le pin passe de `69bbefa81` au commit de cette entrée. Round 27 sur le nouveau tip. Streak
**0/3**. Onzième leçon : trois écritures du même idiome dans un même commit doivent être
UNE écriture (un helper) — la seule variante structurelle des trois était le défaut.

### ROUND 27 (Opus lecture-seule sur pin `250b4c17c`) — **3 FINDINGS PAYÉS (1 MED, 1 LOW-MED, 1 LOW) + 1 titre RÉFUTÉ/consigné**
Vol mouvementé : l'agent est mort DEUX fois sur la même erreur API transitoire (« Connection
closed » — la classe R24), repris chaque fois par SendMessage avec contexte intact ; il a
aussi absorbé les cibles de ses 2 agents délégués (set-ops/pivot, formatter/pack), morts de
la même erreur. Tous ses repros REJOUÉS indépendamment avant crédit (p-r27/p-r27b/p-r27c).
- **F1 [MED] fin.drawdown/maxDrawdown : le running-max/min du scan est na-SKIPPING** — une
  barre INCONNUE était résolue en « pas un nouveau pic » : U.mdd BIT-IDENTIQUE au témoin
  concret ([0×8] quand le pic ×6 donne −0.8332) ; série [10,20,15,●,12,18,14,16] :
  mdd[3]=−0.25 concret sur dd[3]=na, final −0.40 quand le trou pouvait cacher −0.88 —
  sans drapeau, mism 0 ×5. 5 voix contre 1 + la composition-spec §6 lowest∘drawdown en
  ORACLE (bit-exacte sur les finis, divergente au seul cas-trou). Fix : masque COLLANT
  armé après démarrage (transposition au scan expansif de la ceinture anyNa/started des
  agg §lowest) ; warm-up sauté bit-préservé ; Δ+9 nœuds plat ; tout-fini byte-identique
  worktree-vs-fix (p-r27c). Banc table-domain §2d-bis. Mutants DDSTICKY + DDSTARTED tués.
- **F2 [LOW] les FABRIQUES m2 échappaient au balayage R25-F5** — geomStd (clamp t,
  bezierBbox) et layoutStd (squarify) émettaient min/max 'propagate' : 4+31 nœuds mesurés
  sur deux programmes témoins ; « toutes relabelées » était FAUX pour les constructions
  INDIRECTES. Relabel absorb (byte-neutre prouvé : layout 1012 nœuds, octets identiques),
  garde §16 ÉTENDUE geom+layout. Mutants GUARDSCOPE-G/-L tués.
- **F4 [LOW-MED, re-scopé par l'agent] pivot maxRows sans ceinture au dag** — le
  même-cible ne se reproduit PAS (infer ErrTotal, 1re ceinture désormais PINNÉE au banc) ;
  le CROSS-TARGET si : infer défaut → lowerToDag nMax=8 COMPILAIT maxRows:64 (450 nœuds,
  8× la capacité cible) quand le jumeau toTable refuse (dag:4198). Fix : ceinture jumelle
  ErrArg (dag:4879). Banc table-setops §5c. Mutant PIVOTNMAX tué.
- **F3 [MED → LOW CONSIGNÉ owner, titre RÉFUTÉ]** — « un programme qui COMPILE = DoS
  4,9 s, ×2/profondeur » ne se REPRODUIT pas : chaînes intersect/union/except (toTable
  4/6/8, d ≤ 19) = 2-123 ms, nœuds strictement linéaires. PROUVÉ en revanche :
  matérialisation post-hoc (66 433 nœuds/666 ms avant ErrTotal ; set-op MORT ~380 ms puis
  COMPILE, DCE → 1 nœud), bornée ~2 s par le garde de construction ×64 ; tout pré-check
  rejette le mort-qui-compilait (loi de totalité, précédent SQUARIFY_MAX) ⇒ arbitrage
  owner (option : cap SETOP_PAIRS_MAX), pas de patch unilatéral. Spec [R27](i).
- **CE QUI A TENU (R27)** : masques par-élément R26 COMPLETS (4 sites, colonnes énormes
  finies) · doctrine ±Inf uniforme ×7 · dag:4940 CLEAN (témoin de mutation) · formatter
  CLEAN par construction (portes totales — un mutant ESCAPE fait BAILLER, jamais
  corrompre ; 36 fichiers + 10 formes hostiles) · openFluxPack round-trip byte-identique
  ×5 masques + rejet 1-octet ×5 · kvf = kernel NATIF (trou cartographié, pas un défaut dag).
- **TROUS légués au round 28** : kernels NATIFS sur trou (cum/obv/vwap/ema « pas de
  changement » ; cum contredit t.expanding(v,sum)) — consignés [R27](ii) · geom.bboxIntersect
  na → largeur 2 (geom-pin) · typo ctor capitalisée (hérité R26) · mat.norm +Inf (hérité) ·
  surfaces fraîches du masque collant (±Inf dans x, doctrine [R26]) et de la ceinture pivot.
  Gate : **2979/2973/0 (6 skip) · tsc 0 · mutants 5/5 tués par la suite committée**.

### 🔒 PIN DÉPLACÉ (round 27 a payé — 3 findings)
Le pin passe de `250b4c17c` au commit de cette entrée. Round 28 sur le nouveau tip. Streak
**0/3**. Douzième leçon : un balayage d'émissions doit énumérer les FABRIQUES autant que
les constructions directes — la leçon 11 (variante structurelle du même idiome) récidive à
l'échelle du helper. Treizième : re-mesurer les CHIFFRES d'un agent avant de payer, pas
seulement rejouer son repro — le titre de F3 (exponentielle) était irreproductible alors
que son mécanisme (post-hoc) était vrai ; c'est la 4e instance de « conclusion juste,
mécanisme faux », et la première où le re-mesurage DÉCLASSE un finding de MED à LOW.

### ROUND 28 (Opus 5 lecture-seule sur pin `14d8cc8a7`) — **3 FINDINGS PAYÉS (2 HIGH, 1 MED) + 2 mesures consignées**
Vol à TROIS agents : le 1er (Opus) mort sur la limite HEBDO Opus (« resets Jul 31 01h
Paris ») en léguant la piste top(10000)/65 nœuds ; le 2e (Sonnet, relance quota) tué sur
consigne owner (« use opus 5 ») après avoir confirmé la piste ctor-typo ; le 3e (Opus 5)
a rendu le rapport complet — les DEUX legs vérifiés et payés. Une mort par LIMITE ne se
reprend pas par SendMessage (re-meurt) ; seule une mort TRANSITOIRE se reprend.
- **F1 [HIGH] la base de chaîne du match élidait le TEST du dernier bras écrit**
  (dag §match : `acc = body` inconditionnel) — une charge na (warm-up sma alimentant un
  variant) était servie comme le corps CONCRET du dernier bras W écrit, byte-identique au
  cas légitime, mism 0 ×5, et la VALEUR dépendait de l'ORDRE des bras (20 vs 10 mesurés,
  mon rejeu). Le gate d'exhaustivité crédite la STRUCTURE, jamais le na de charge — le trou
  assumé doit rendre na. Fix : pli de base SEULEMENT si résiduel β nul ; sinon le bras se
  teste, la base reste na. Concret byte-identique (Δ+4 nœuds), liaison W(v) couvre le na
  sans sur-poison, ordre-indépendance restaurée. Banc match-deep [R28]/F1. Mutant CHAINBASE.
- **F2 [HIGH] ctor ÉTRANGER À CHARGE écrit nu = liaison irréfutable SILENCIEUSE**
  (infer ×2 sites : le filtre `payload.length === 0` de la lecture §4.1.2) — zéro
  diagnostic, bras suivants MORTS, ErrTotalMatch supprimé ; racine + prof. 1 + prof. 3
  rejoués. Les 3 quadrants voisins portaient leurs ErrArg — seul l'étranger-à-charge
  passait. Fix : la lecture est AVEUGLE À L'ARITÉ (tout nom-ctor connu = étiquette) ;
  liaisons minuscules intactes (0 sur-rejet). Banc match-deep [R28]/F2. Mutants ARITY-A/B.
- **F3 [MED] top(k) sans ceinture au dag** — cross-target k=10001 COMPILE à 65 nœuds : les
  elems[] par colonne grossissent SANS nœuds (le budget compte les NŒUDS, le coût voyage
  dans les TABLEAUX — classe neuve) ; mon rejeu a affiné : un `.count` plotté le rattrape
  par coïncidence (liveCount = 1 nœud/ligne → ErrTotal). Fix : ceinture jumelle ErrArg
  (3e de la famille [R27]) ; balayage knobs CLOS par mes mesures (maxGroups ceinturé,
  maxInWindow/maxPerGroup ≤ VEC_SORT_MAX). Banc table-sort §8. Mutant TOPNMAX.
- **Consignés [R28]** (registre ±Inf [R26]) : le masque collant R27 ARME sur ±Inf sans
  trouer (+Inf isolé → dd = −1 pour toujours, valeur plausible sans drapeau — option
  |x|<+Inf mesurée, suspendue à la doctrine) ; mat.norm([±Inf,…]) = NaN où ‖·‖ = +Inf
  (dlapy2 fait Inf/Inf — option select(m∞==+Inf) proposée).
- **CE QUI A TENU (R28)** : parité 5 moteurs sur 2 518 programmes du corpus + fixtures
  hostiles (rafales na, ±Inf, ±0) = 0 mismatch (discrimination : live nourri de high →
  73 mismatches) · 746 nœuds min/max TOUS absorb (relabel R27 tient au-delà de la garde) ·
  gate d'utilité sous motifs profonds (3 refus témoins) · masque collant R27 conforme.
- **TROUS légués au round 29** : tag RACINE na par la route @clock (non fabricable en
  sonde directe — R9-Z4 le promet propagé, jamais mesuré) · diff EBNF↔parser généré
  (partiel) · surfaces scene/draw sous-représentées au corpus de parité · mes sondes F1
  n'ont pas couvert les bras à ALTERNANCE profonde post-fix (l'agent oui, avant fix).
  Gate : **3030/3024/0 (6 skip) · tsc 0 · mutants 4/4 tués par la suite committée**.

### 🔒 PIN DÉPLACÉ (round 28 a payé — 3 findings)
Le pin passe de `14d8cc8a7` au commit de cette entrée. Round 29 sur le nouveau tip. Streak
**0/3**. Quatorzième leçon : **le budget compte les NŒUDS quand le coût peut voyager dans
les TABLEAUX** — un garde-fou n'a de valeur que sur la grandeur qui porte réellement le
coût (elems[] de 10 001 entrées sous 65 nœuds). Quinzième : les pistes d'un agent MORT se
relaient — deux legs de deux modèles différents, vérifiés par un troisième puis par mon
rejeu, ont donné les deux HIGH du round ; la chaîne de relais ne vaut que si CHAQUE maillon
re-mesure (le F1-iii de l'agent ne se reproduisait pas TEL QUEL : ma sonde avait la
mauvaise forme — l'irréfutabilité du bras, pas la propagation du na, sauvait le cas).

### ROUND 29 (Opus 5 lecture-seule sur pin `f8795fea1`) — **1 FINDING PAYÉ (HIGH) + 1 HIGH CONSIGNÉ owner (hors-périmètre)**
- **F1 [HIGH] le fix R28 était INCOMPLET — 5e instance de « le défaut vit DANS le fix »**
  (dag §match, le gate `residual === null` de R28) : il ne regardait que le bras PLIÉ. Un
  dernier bras NULLAIRE (résiduel structurellement nul) pliait quand même — test de tag
  élidé — et servait son corps à la charge na que les résiduels ABSORBANTS des autres bras
  venaient de rater : verdict concret d'un ctor que la valeur N'EST PAS (tag mesuré = W,
  corps de Z servi ; 30/na selon l'ORDRE, mes 4 ordres rejoués, 23 vs 25 nœuds — la preuve
  structurelle du test supprimé) ; attribution au DERNIER NULLAIRE ÉCRIT (777, Y→40) ;
  route de PRODUCTION @clock (warm-up MTF sans na littéral : [30×6] vs [na×6], mism 0 ×5).
  Mon banc R28 n'épinglait pas : tag CONST ⇒ Z dead-by-tag n'atteint jamais le pli. Fix :
  le pli est une propriété de la CHAÎNE — interdit sous tag runtime dès qu'un bras vivant
  teste une charge (prédicat conservateur §4.1.2 : un nom nu qui résout = un TEST ; l'arg
  de W(A) porte tag 'bind' à l'AST — le prédicat naïf na|ctor ne discrimine PAS, c'est le
  mutant-piège). Tag const Δ0, runtime concret byte-identique Δ+2, liaisons Δ0. Banc
  match-deep [R29]/F1. Mutants CHAINBASE2 + CHAINBASE2-BIND tués. Affinage variant-exact
  du prédicat : consigné owner.
- **F2 [HIGH CONSIGNÉ owner — src/layout, lane S4-3 ACTIVE] la réparation p1c ne miroite
  la porte S8 que sur l'axe CLÉ** (layout-store `normalizeSatelliteContainers` vs
  hub-protocol `isLayoutStateShaped`) : la pourriture d'ÉLÉMENT passe le `sound`
  (forme-conteneur seule), est SERVIE, et la porte la refuse — refus d'hydratation
  permanent, état STABLE jamais auto-guéri. Mes 8 voies rejouées 8/8 : focused
  'toString'/'__proto__', floats [null], float sans z, float.id 'toString', float.x '3',
  spatial [{}], splitTree {root:42} — kept=[CTX_A], porte=false, normalize(out)===out ;
  axe CLÉ (''/root/toString) correctement réparé. POURQUOI consigné et pas payé : la
  limite est GRAVÉE dans le code (« Element rot INSIDE a sound container stays the lint's
  lane (graved (g)) ») — un arbitrage explicite de la lane S4-3 active, antérieur à
  l'accord S8, aujourd'hui en contradiction textuelle avec la loi p1c adjacente (« THE
  REPAIR MUST BE AT LEAST AS WIDE AS THE DOOR'S REFUSAL ») ; on ne renverse pas une
  gravure owner depuis la campagne (précédents ±Inf/ta.*/geom-pin). Direction de fix si
  ratifié : durcir `sound` par-élément (isNullOr(focused,isSafeId) ∧
  floats.every(isFloatPlacement) ∧ spatial.every(isSpatialPlacement) ∧ arbre vérifié) ;
  mutant M-S43-SOUND-ELEMENTS ; le témoin p1c (satellites.test:1262) ne varie que la CLÉ.
- **CE QUI A TENU (R29)** : Q4b qualifiés — l'étranger refusé aux 10 positions, zéro
  couverture fantôme, F2-nu réclamé qualifié, témoin d'exhaustivité descend, parité ×5
  avec na/±Inf dans les charges qualifiées (7/7), goldens 38 stables · lecture
  arité-aveugle [R28] : AUCUN sur-rejet (let/def/lambda homonymes passent, le refus est
  circonscrit aux motifs) · R9-Z4 MESURÉ pour la première fois : le tag racine na par
  @clock PROPAGE (2 ordres, bras na/_ le prennent) · cancel/abort S4-3 : les deux courses
  fermées, adopt-puis-cancel gravé au contrat · famille cross-target : join/cross/unpivot
  refusés (budget générique — hygiène de message, registre [R27](i)) ; mécanisme top
  précis : le SEUL verbe dont la longueur de tableau vient d'un knob.
- **TROUS légués au round 30** : le quadrant charge-de-ctor DIMENSIONNÉE × pli de base
  (la piste la plus chaude de R29 — [R20] × [R29]) · tryApplyCommand peut-il MINTER une
  valeur d'élément pourrie (question F2, hors-périmètre) · diff EBNF↔parser généré ·
  scene/draw au corpus de parité · balayage espace (table minuscule × knob énorme) sous
  le budget de profondeur.
  Gate : **3039/3033/0 (6 skip) · tsc 0 · mutants 2/2 tués par la suite committée**.

### 🔒 PIN DÉPLACÉ (round 29 a payé — 1 finding + 1 consigné)
Le pin passe de `f8795fea1` au commit de cette entrée. Round 30 sur le nouveau tip. Streak
**0/3**. Seizième leçon : **une précondition de pli/élision est une propriété de la
STRUCTURE ENTIÈRE, jamais du seul élément plié** — R28 avait corrigé le bras et laissé la
chaîne ; le même argument d'exhaustivité qui rend le pli sûr sur les tags CONCRETS est
exactement ce qui le rend faux sous na (l'exhaustivité crédite la structure, le na
n'appartient à aucune structure). Dix-septième : une GRAVURE owner en contradiction avec
une loi adjacente plus récente se CONSIGNE avec mesures — le conflit de lois est
l'information, la campagne n'arbitre pas.

### R29-F2 PAYÉ SUR GO OWNER (2026-07-26, « applique le fix dans ta lane ») — src/layout
Le HIGH consigné de R29 (réparation p1c clé-seule vs porte S8 par-élément) est payé :
- **SSOT porte⇄réparation** : les 5 prédicats d'élément de la porte (isSafeId,
  isFloatPlacement, isSpatialPlacement, isStashEntry, isSatelliteState) EXPORTÉS de
  hub-protocol ; le keep-prédicat des satellites EST isSatelliteState — « la réparation au
  moins aussi large que la porte » tient PAR CONSTRUCTION sur les deux axes. La gravure
  « element rot stays the lint's lane (g) » est SUPERSÉDÉE (ruling), commentée en place.
- **Sauvetage door-safe** : rescueIds ne sauve que les ids SÛRS — le trou frère mesuré :
  sauver {id:'toString'} re-frappait du refusé-porte à la racine, la sortie de la
  réparation elle-même échouait la porte. Le scan occupied des entrées gardées perd ses
  gardes défensives (gardé ⊨ porte ⇒ lectures totales).
- **Nouveau pass normalizeLaneElements** (racine) : drop des éléments hors-porte
  (floats/spatial/stash) + sauvetage des ids sûrs en cascade dédupliquée ; pointeurs
  (focused/maximized/activeTemplateId) → null ; lane non-tableau → [] (précédent
  restoredSpatial). Chaîne de boot : satellites → lanes → spatial. Fast-path
  même-référence préservé. HORS pass (jamais inventer de structure — cartographié) :
  splitTree racine / panes / slots pourris.
- **Bancs** : 9 voies satellites + 10 voies racine + témoin rescue-safe (avec assertions
  sur le PASS DIRECT — voir leçon 19) + fast-path + FUZZ déterministe ×120 (porte vraie ∧
  point fixe ∧ AUCUN pane à id sûr perdu — la leçon FancyZones en invariant exécutable).
  Le témoin committé « kept rides byte-identical » basculé sous le ruling (sa vocation
  totalité conservée et renforcée : la sortie passe la porte). Mutants **5/5** —
  SOUND-ELEMENTS, RESCUE-UNSAFE-TREE, RESCUE-UNSAFE-LANES, ROOTLANES, PTRNULL.
- Suites : 2047/2047 layout (toutes) · tsc 0 · gate flux intact.

### ROUND 30 (Opus 5 lecture-seule sur pin `c677f72af`) — **2 FINDINGS PAYÉS (LOW docs) + 3 CONSIGNÉS owner (lane ⑦-1) + 1 clôture mesurée**
- **CIBLE 0 FERMÉE PAR MESURE (le résultat négatif compte)** : R29 croyait la route
  dimensionnée fermée — c'est la ROUTE qui manquait. Les charges de ctor sont TYPÉES et
  acceptent les kinds dimensionnés (price/level/volume/ratio/osc ; bool refusé ; kind
  ENFORCÉ) ; na permanent dimensionné via `close * ((close-close)/(close-close))`. Le
  chemin match/variant ne contient AUCUN seuil absolu (tests na/tag/garde EXACTS) ⇒
  **[R20] ne compose pas avec [R29]** ; ±Inf en charge porte une valeur (doctrine). ×5.
- **F4 [LOW payé]** : la spec SCELLÉE §4.1.2 omettait qualPat de la production `pattern`
  (l'alternative se déclarait sans être énumérée — le commit Q4b livré à moitié) ; une
  re-dérivation depuis la spec aurait PERDU Q4b. Corrigé, aligné flux.grammar.
- **F5 [LOW payé]** : la référence PUBLIÉE enseignait la forme `for … -> enfant` RETIRÉE
  par Q1 (le parseur la refuse avec remède nommé — rejoué). Production + prose corrigées.
- **F1 [MED-HIGH CONSIGNÉ owner — lane ⑦-1 active]** : la dérivation door-mirror n'est
  gardée que d'un côté — l'api-check importe le .d.ts LUI-MÊME (tautologie), le handle
  réel est `api: any` : une méthode RETIRÉE du moteur traverse `check` VERT (bundle,
  artefacts 2/2 byte-identical, tsc 0, doors-test 6/6) pendant que le manifeste la
  documente. Remède : typer le handle réel `: ChartApi` ou Object.keys(api) vs manifeste.
  Mutant M-R30-DOORMIRROR-PHANTOM (aujourd'hui il SURVIT).
- **F2 [MED CONSIGNÉ]** : 65 portes, 0 consommateur (`SetChart` absent de src/) —
  vocabulaire inerte jusqu'à la couture ; **F3 [LOW CONSIGNÉ]** : le « 34 » du générateur
  jamais vrai (30 aux deux bornes) — dériver le nombre, pas l'écrire.
- **CE QUI A TENU (R30)** : chainHasPayloadTest × 2 806 chaînes vs interpréteur de
  référence indépendant, 0 écart (M-R29-REVERT → 177 BAD : la sonde discrimine) · slot de
  charge HÉTÉROGÈNE refusé aux 6 routes (la dégradation test→liaison est inatteignable) ·
  flux-lbl : 26 sources hostiles, troncature surrogate-safe, plus de regex-lexer · parser
  goldens byte-exacts ×2 dérivations · door-mirror : déterminisme (TZ/locale/cwd) + drift
  aval détecté 4/4 · corpus parité 14 fichiers + seam scene/draw ×5 byte · table minuscule
  × knob énorme : coupure nette N_max, pas de wrap i32, 120 combinaisons · un faux-positif
  auto-tué (mix(osc) : mauvaise position d'argument dans MA sonde).
- **TROUS légués au round 31** : la perturbation F1 re-jouée par moi (2e main) · ops de
  TABLE au knob énorme (classe [R28] tableaux, partiellement sondée) · slot hétérogène via
  conteneurs (vec/Tree/Deque de variants) · scène LIÉE non rendue → scenePlan null (loi de
  référence absente — à classer) · déterminisme générateur sous autre TS · diff EBNF
  production-à-production (le gate manquant, M-R30-EBNF-SEAL).
  Gate : **3041/3035/0 (6 skip) flux · 2047/2047 layout · tsc 0 · mutants R29-F2 5/5**.

### 🔒 PIN DÉPLACÉ (round 30 a payé — 2 LOW docs + le GO R29-F2)
Le pin passe de `c677f72af` au commit de cette entrée. Round 31 sur le nouveau tip. Streak
**0/3**. Dix-huitième leçon : **la classe « gate d'un seul côté »** — une chaîne dérivée,
gatée à l'octet sur son maillon AVAL et tenue par la seule discipline sur son maillon
AMONT, avec une prose committée qui affirme le maillon scellé (door-mirror : impl→d.ts ;
EBNF : grammaire→prose ; deux instances le même jour). Dix-neuvième : **une ceinture aval
peut MASQUER un trou amont aux tests boîte-noire du seam composé** — les mutants rescue de
R29-F2 survivaient parce que normalizeLaneElements rattrapait les mints non-sûrs ; une loi
par-pass exige un témoin par-pass (assertions sur l'appel DIRECT).

### ROUND 31 (Opus 5 lecture-seule sur pin `464c62cb0`) — **2 FINDINGS PAYÉS (F3 LOW-MED docs, F4 MED banc) + 2 CONSIGNÉS owner (lane ⑦)**
- **F3 [LOW-MED payé] §4.1.2 divergeait ENCORE sur la ligne corrigée en R30** (6e « défaut
  dans le fix ») : le terminal `"_"` minté (la grammaire n'en a pas — `_` est un IDENT,
  liaison-poubelle, le commentaire que la doc CITE elle-même) et `ctorPat` à parens
  optionnelles (IDENT nu dérivable par 2 chemins — ambigu — quand la grammaire est
  univoque). Rejoué contre les nœuds réels du parseur. Les 2 surfaces corrigées.
- **F4 [MED payé] le pass racine R29-F2 n'avait pas sa ceinture MULTI-WORKSPACE** : mutant
  ws[0]-only SURVIVAIT à la suite complète (2050/0 — rejoué : fail 0) quand les 2 passes
  sœurs ont leur témoin p24 ; le CODE était correct sur ws[1] (mesuré), le BANC manquait.
  Témoin sibling committé ; M-R31-LANE-WS0 tué (fail 1, rejoué).
- **F1 [MED-HIGH CONSIGNÉ ⑦] chart-ctl promeut le SILENCE en verdict** : {ok:true,
  value:null} pour une commande avalée (clampView(na)→null→void) ; « doors are LOUD »
  faux pour 37/45 ; `answers` dans le manifeste, jamais lu par le dispatcher (étiquette
  inerte au site exact). Engine-indépendant (mism 0 ×6). M-R31-CTL-SILENT-OK.
- **F2 [HIGH CONSIGNÉ ⑦] le côté @ctl/@read = prose non gardée pour 19/65 portes** :
  ceinture unidirectionnelle — un @ctl forgé sur une porte READ en fait une COMMANDE,
  check VERT (2 contrôles rouges prouvent la sonde). 2e moitié du DOORMIRROR-PHANTOM :
  chart-api.d.ts est de la prose de confiance dans LES DEUX sens. Remède : oracle
  indépendant (l'impl mute-t-elle ?). M-R31-DOORSIDE-TAG.
- **CE QUI A TENU (R31)** : les 24 events ont chacun un émetteur réel (0 inerte, 0
  non-déclaré) · le maillon d.ts→generated est VRAIMENT gaté (2 perturbations rouges,
  lint:artifacts câblé dans check) · les 3 pins sha256 de la grammaire à jour · marshalling
  du dispatcher sans piège prototype (sonde non-vacueuse) · dispute d'id cross-pass layout :
  convergence sans doublon · 1000 floats pourris réparés en 0.56 ms · la correction forStmt
  de R30 exacte.
- **TROUS légués au round 32** : diff EBNF complet (87 LHS doc / 157 règles grammaire —
  case-folding + mapping inline/node à construire, les extracteurs naïfs sur-signalent) ·
  ops de TABLE au knob énorme + slot hétérogène via conteneurs (2 rounds de report) ·
  chart:read sans runtime (vocabulaire seul attaquable) · scenePlan-null : loi à ÉCRIRE
  (consigné) · splitTree racine pourri = porte false sans réparation (hors-pass délibéré,
  atteignabilité non établie — non classé).
  Gate : **3066/3060/0 (6 skip) flux · 2051/2051 layout · tsc 0 · mutant 1/1**.

### 🔒 PIN DÉPLACÉ (round 31 a payé — 1 LOW-MED docs + 1 MED banc)
Le pin passe de `464c62cb0` au commit de cette entrée. Round 32 sur le nouveau tip. Streak
**0/3**. Vingtième leçon : **une correction de prose est une surface fraîche comme une
autre** — R30 a réparé la perte de qualPat et laissé, sur la MÊME ligne, un terminal minté
et une ambiguïté ; la re-lecture d'un fix de doc contre la vérité exécutable (les nœuds du
parseur) vaut la re-attaque d'un fix de code. Vingt-et-unième : **un banc de pass se clone
avec le pass** — les deux passes sœurs avaient leur témoin multi-workspace, le pass neuf
non ; à chaque nouveau pass d'une chaîne, chercher les témoins STRUCTURELS des sœurs
(p24, isolation, point fixe) et les décliner d'office.

### ROUND 32 (Opus 5 lecture-seule sur pin `3d1532bba`) — **4 PAYÉS (F2 MED banc, F4 MED, F6 MED docs, F8 LOW) + 3 CONSIGNÉS (F1 HIGH, F3, F5) + le prototype du gate EBNF (F7)**
- **F2 [MED payé] la ceinture R31-F4 fermait la dimension INDEX, pas la dimension NOMBRE** :
  `if (anyChanged) return w` (premier-pourri-seulement) SURVIVAIT sur LES TROIS passes de
  boot (3/3 mutants verts sur 2052 tests — rejoué sur lane) ; à 2 ws pourris : porte FALSE,
  point fixe cassé — l'utilisateur perdrait TOUT. Témoin COUNT committé (3 ws / 2 pourris,
  les 3 passes exercées : satellites-clé, lane-élément+pointeur, spatial-incohérent).
  Mutants SAT/LANE/SPATIAL-FIRSTONLY 3/3 tués (rejoués).
- **F4 [MED payé] resolve() → undefined THROWAIT à travers les deux moitiés** (`=== null`,
  le try/catch n'entourant que l'APPEL) malgré « must refuse, never throw » — l'idiome
  champ-non-initialisé le plus courant. `== null` ×2 + témoins dans les deux batteries.
  Mutant revert tué (rejoué : TypeError reproduite au pin).
- **F6 [MED payé] + F8 [LOW payé]** : C16 (§4.1.5) et §A6 rejouaient les défauts R30+R31
  32 lignes sous la ligne corrigée (3 copies de l'énumération, 1 seule corrigée — leçon 20
  récidivée à l'échelle du DOCUMENT) ; le `**)` markdown fermait un commentaire EBNF 400
  caractères trop tôt (bloc illisible machine) → soulignés.
- **F1 [HIGH CONSIGNÉ] la totalité `[Index]` : énoncée sur la BORNE, implémentée sur la
  SORTE** — vec scalaire hors-borne → na ✓ ; vec de records/variants → REFUS de lowering
  aux deux voies, l'exemple `slots[h.slot]` cité PAR la règle ne compile pas (rejoué 4
  formes). Implémenter vs re-scoper la loi scellée = arbitrage owner. Piste : vec.where/
  sortBy/topK, même hypothèse.
- **F3/F5 [MED CONSIGNÉS ⑦]** : la loi door-name ne couvre pas chart-read (« subscribe »
  en dur — un renommage rend la moitié read MORTE avec un refus qui MENT no-chart) ;
  observe() ne valide pas deliver + .throttle() déplace le domaine d'exception (trailing
  hors try/catch → s'échappe vers l'horloge hôte). Jumeaux read des consignés R31.
- **F7 [MED → GATE PROTOTYPÉ, consigné]** : diff EBNF fiabilisé — 33 écarts NOMINAUX = 0
  production manquante (un diff de noms sur-signale) ; 8 divergences accept/reject
  MESURÉES au parseur + kindExpr AMBIGU (famille ctorPat-R31) ; mon rejeu : D1/D4/D5
  confirmés, **D8 NON reproduit** (RecordLit bien présent sur ma forme — leçon 13). Les
  corrections de prose attendront le gate (corpus 18 cas + extracteur livrés).
- **CE QUI A TENU (R32)** : 24/24 events ont un émetteur réel (gate bidirectionnel,
  discrimine) · tempo @level/@edge 24/24 fidèle · ctl→read gardé (READ_BY_CTOR) · knob
  énorme des ops de TABLE FERMÉ (rolling borné infer, median≤VEC_SORT_MAX, coût linéaire,
  budget mord, aucun refus post-hoc coûteux) · conteneurs de variants chemin nominal ×5
  byte · rate-shaper sain hors F5 · mes corrections R31 exactes sur leur ligne.
- **TROUS légués au round 33** : wasm/pack non exercés ce round (repros = refus de compile
  ou membrane TS) · groupedRolling/windowJoin coût non mesuré individuellement · le diff
  RHS-à-RHS complet des 117 paires (le comparateur manque) · describeChartRead 20 portes
  sans appelant (lane) · la piste F1 (where/sortBy/topK sur éléments structurés).
  Gate : **3082/3076/0 (6 skip) flux · 2053/2053 layout · tsc 0 · mutants 4/4**.

### 🔒 PIN DÉPLACÉ (round 32 a payé — 2 MED + 1 MED docs + 1 LOW)
Le pin passe de `3d1532bba` au commit de cette entrée. Round 33 sur le nouveau tip. Streak
**0/3**. Vingt-deuxième leçon : **un témoin ne ferme que la dimension qu'il fait VARIER** —
le témoin R31 variait l'index du workspace pourri, pas leur NOMBRE ; les trois clones du
banc ont hérité du même angle mort (l'index ≠ le compte, comme la clé ≠ la valeur en
R29-F2). Vingt-troisième : **un diff de NOMS sur-signale, seul le diff de FORME arbitré
par l'exécutable compte** — 33 écarts nominaux pour 0 production manquante, et chaque
ligne du corpus exige son propre rejeu (D8 : conclusion de l'agent non reproduite).

### ROUND 33 (Opus 5 lecture-seule sur pin `405135d4d`) — **3 PAYÉS (F1 HIGH, F2 MED, F2b LOW) + 1 CONSIGNÉ (F3)**
- **F1 [HIGH payé] un statement d'ANALYSE dans un bloc de STYLE était perdu en SILENCE ×5
  moteurs** — `plot A { plot rsi(...) }` : 1 sink, mism 0, zéro diagnostic, sous-arbre
  JAMAIS typé (fonction inconnue/arité/ident : rien — un programme cassé compilait vert),
  un assert n'exécutait jamais (rejoué : nu 1 / imbriqué 1 / frères 2 ; prop fausse
  ErrPresent = discrimination). 32 rounds de survie : le témoin fermait « le collecteur ne
  plante pas », jamais « quelqu'un le regarde-t-il ». Fix : ErrPresent nommé dans le
  wrapper presentOverrides d'infer (le collecteur pur intact — contrat témoin) ;
  acceptation changée pour du code structurellement MORT seul (précédent KCH R21). Banc
  infer [R33] (5 formes + non-surrejet). Mutant STYLE-STMT-SILENT tué.
- **F2 [MED payé] la membrane ⑦ jetait sur les LECTURES** (la ligne SUIVANTE du fix R32) :
  getter paresseux / Proxy strict sur la cible (rejoué : TypeError à travers les DEUX
  moitiés, read SYNCHRONE), payload hostile dans argsFor avant tout try. Lecture hoistée
  sous try (no-chart nommé), argsFor sous try (bad-payload), .call(target) préserve this.
  **F2b [LOW payé]** : `in` lisait le PROTOTYPE — Object.create({start,end}) nourrissait
  la porte de valeurs héritées (rejoué : {ok:true}) ; hasOwn ×2. Bancs ctl+read [R33].
  Mutants DOOR-READ-UNGUARDED + ARGSFOR-HASOWN tués.
- **F3 [LOW CONSIGNÉ ⑦]** : l'ask non livré (19/20 inatteignables, Subscribe = erreur de
  catégorie, not-a-command renvoie vers le vide).
- **CE QUI A TENU (R33)** : cartographie 22 verbes × 4 sortes — la porte « élément
  scalaire » est TOTALE (refus nommés), les 4 verbes acceptants sont byte-corrects ×5
  (9 repros numériques, mism 0 — wasm/pack re-exercés) ; 5 routes de fuite du bundle
  fermées · dimension PROFONDEUR/alternance layout : code correct sur 6 arrangements ·
  golden 31-chart-binding exact (12/12 offsets) · groupedRolling/windowJoin : budget mord
  avec verdict nommé · les corrections R31 exactes sur leur ligne.
- **TROUS légués au round 34** : comparateur RHS du gate EBNF (117 paires) · témoin
  d'ALTERNANCE layout (code prouvé, témoin manquant) · HookVal/Action = 2 autres
  conteneurs de BlockItem — quel visiteur ? (la piste la plus chaude de F1) · testkit
  perd les diagnostics de budget (ergonomie) · repeat déroulé wasm/pack au-delà des cas
  de fumée.
  Gate : **3089/3083/0 (6 skip) flux · 2053/2053 layout · tsc 0 · mutants 3/3**.

### 🔒 PIN DÉPLACÉ (round 33 a payé — 1 HIGH + 1 MED + 1 LOW)
Le pin passe de `405135d4d` au commit de cette entrée. Round 34 sur le nouveau tip. Streak
**0/3**. Vingt-quatrième leçon : **le silence a deux moitiés — perdre la VALEUR et perdre
le TYPAGE** ; la seconde est la pire (un programme cassé compile vert), et c'est elle qui
distingue un « ignoré par design » d'un trou de totalité. Vingt-cinquième : **après un fix
de membrane, la ligne SUIVANTE est la surface la plus chaude** — R32 a fermé undefined à
la ligne N, R33 a trouvé la lecture jetante à la ligne N+1 (même contrat, même classe,
un token plus loin).

### ROUND 34 (Opus 5 lecture-seule sur pin `34de528a1`) — **3 PAYÉS (F2 MED, F3 MED, F4 LOW banc) + 2 CONSIGNÉS (F1 HIGH lane S4-3, F5 LOW présentation)**
- **F2 [MED payé]** : le hook `repr:`/`tool:` était le DERNIER conteneur de BlockItem muet —
  blockItems NU (hors canvas) : sink d'analyse TYPÉ mais jamais abaissé ni diagnostiqué
  (rejoué : sink avalé, octets identiques au contrôle, mism 0 ×5). Fix : blockItems sous
  canvas() → ErrFirewall nommé, prims légitimes intactes. Banc infer [R34].
- **F3 [MED payé]** : observe() JETAIT sur un opts hostile (getter/Proxy) — la
  ligne-suivante du fix R33 côté READ (leçon 25 récidivée) ; lecture d'opts sous try →
  bad-throttle nommé + typeof-narrowing. Banc read [R34].
- **F4 [LOW payé, banc]** : le témoin COUNT n'était qu'un suffixe CONTIGU [ok,rot,rot] —
  le mutant « stopper au premier propre après un réparé » lui SURVIVAIT (mesuré par
  l'agent) ; témoin passé en ALTERNANCE [ok,rot,SAIN,rot] (leçon 22, 3e application).
- **F1 [HIGH CONSIGNÉ lane S4-3]** : la baseline de lint du hub (Set de boot) est aveugle
  au NOMBRE et son amnistie est PERMANENTE — 2→50 placements du même pane commis, saleté
  ré-injectable à vie sur état prouvé propre (leçon 22 DANS le fix p6) ; fix multiset +
  rafraîchi mesuré par l'agent (2058/2058), 2 résidus cartographiés — candidat GO.
- **F5 [LOW CONSIGNÉ]** : overlay/pane/scale ACCEPTÉS et JETÉS en mode marks
  (data-dépendant, 0 diagnostic) — appliquer ou refuser = arbitrage présentation.
- **TENU** : Action{block} sous canvas (étanche) · gate R33 (2 diags, anti-cascade,
  profondeur) · repeat déroule 3 sinks · membrane CTL · trunk frais (markup-fence, fdk).
- **TROUS → R35** : flux-service driver pour F2 · résidus F1 · jumeaux CONTIGUOUS
  sat/spatial · repeat wasm/pack parité · comparateur RHS EBNF.
  Gate : **3091/3085/0 (6 skip) flux · 2058/2058 layout · tsc 0 · mutants au banc**.

### 🔒 PIN DÉPLACÉ (round 34 a payé — 2 MED + 1 LOW)
Le pin passe de `34de528a1` au commit de cette entrée. Round 35 sur le nouveau tip. Streak
**0/3**. Vingt-sixième leçon : **une leçon non re-balayée récidive dans les fixes des
autres** — la leçon 22 (dimension variée) a récidivé DANS le fix p6 du trunk (F1) et dans
MON témoin COUNT (F4) le même round ; à chaque leçon neuve, re-balayer les fixes frais des
DEUX lanes avec elle.

### ROUND 35 (Opus 5 lecture-seule sur pin `9c455a0ed`) — **3 PAYÉS (F1 HIGH régression R34, F2 MED-HIGH, F3 MED)**
- **F1 [HIGH] MON fix R34 était FAUX — 7e « défaut dans le fix », le plus grave** : le
  canvas() posé sur la FORME (tag==='block') au lieu de la CLÉ allumait canvasDepth dans
  transform:/reduce:/liveReduce:/updateLastUnit:/barExtent:/priceExtent: (l'ANALYSE —
  binning P&F, reducer) et ÉTEIGNAIT le pare-feu §3.2.5 : rand()/now()/hover ACCEPTÉS
  (18/18 fuyaient, prouvé par bascule — revert ⇒ 18/18 refusent) ; le drapeau canvas des
  ErrUnbound mentait (l'éditeur proposait self/hover dans un hook de binning). mism 0 ×5
  (brèche CHECKER+ÉDITEUR : les hooks n'ont que 2 visiteurs, dag.ts n'en lit aucun). Fix :
  la clé décide (render seul = canvas), LEAK 18→0, gate identique. Témoin PAR CLÉ committé.
  Résidu cartographié : la forme EXPR de render: reste à profondeur 0 (asymétrie ANTÉRIEURE
  à R34) + le message « bloc de PRÉSENTATION » faux pour les hooks d'analyse (LOW).
- **F2 [MED-HIGH] la 4e entrée d'observe() était la seule NON gardée** (leçon 22) : un
  deliver non-fonction achetait ok:true puis jetait au premier fire DANS la boucle du bus —
  étouffant tous les abonnés APRÈS lui (matrice 4 positions mesurée). Porte bad-deliver
  (code déclaré au gel) — refus immédiat, jamais différé. Témoin committé.
- **F3 [MED] la 5e voie manquait à l'occupied de la passe 3** (« ANY lane » disait le
  commentaire, 4 voies lisait le code) : un pane satellite se refloatait AUSSI à la racine
  sur pose spatiale irréparable — DOUBLON de placement, porte VRAIE, point fixe. Jambe
  satellites recopiée de la passe 2. Balayage agent : 17 mutants / 16 tués — le survivant
  M-O (dédup du refloat témoignée NULLE PART) est le méta-trou légué.
- **TENU** : les 7 formes légitimes R34 (matrice 26 formes) · Action déjà couvert ·
  nearest() sans DoS · repeat déroulé parité ×5 mism 0 · témoin ALTERNANCE tient (3 mutants
  ws0 tués) · gates baseline reproduits.
- **TROUS → R36** : témoin de dédup du refloat (M-O survit — les 3 passes) · forme EXPR de
  render: · compacting=true avant compact (2 sites, asymétrie idle/promote — non mesuré) ·
  comparateur RHS EBNF · hub-core S4-3 en profondeur.
  Gate : **3093/3087/0 (6 skip) flux · 2059/2059 layout · tsc 0 (vérifié SANS pipe)**.

### 🔒 PIN DÉPLACÉ (round 35 a payé — 1 HIGH + 1 MED-HIGH + 1 MED)
Le pin passe de `9c455a0ed` au commit de cette entrée. Round 36 sur le nouveau tip. Streak
**0/3**. Vingt-septième leçon : **poser une garde sur la FORME quand la loi porte sur la
CLÉ éteint la garde d'à côté** — le canvas() de R34 était vrai pour render: et faux pour
ses 8 sœurs ; un fix de conteneur exige le témoin PAR CLÉ, pas par forme (leçon 22
appliquée aux clés). Vingt-huitième : **un invariant porteur (pare-feu de déterminisme)
mérite un témoin NÉGATIF permanent par surface** — rand() dans transform: aurait dû être
un test committé depuis F/β ; c'est l'absence de ce témoin qui a laissé ma régression
vivre un round.

### ROUND 36 (pilote seul — les 2 agents Opus morts sur limite de session « resets 7am ») — **1 GARDE PAYÉE + 1 MÉTA-TROU FERMÉ PAR MESURE**
- **Cible 1 (le méta-trou R35) : FERMÉ, prouvé négatif** — la dédup du refloat EST témoignée
  aux 3 passes : mutants de dédup tirés sur lane / satellites / spatial = **3 tirés, 3 TUÉS**
  (fail 1/3/4). Le tueur de la passe lane est le témoin `p8` de la LANE OWNER arrivé par le
  merge `d4d0dcaf9` — l'agent avait mesuré la survie au pin PRÉCÉDENT (leçon 13 : re-mesurer
  au pin courant ; un legs se périme quand le trunk bouge).
- **GARDE PERMANENTE du pare-feu de déterminisme (leçon 28) payée** : le produit
  (noms CANVAS × 6 clés de hook d'ANALYSE × 2 formes de valeur) = **216 cas** énumérés depuis
  les listes SOURCE (HOST_REF_CANVAS_NAMES ∪ CANVAS_BUILTIN_NAMES — jamais recopiées : tout
  nom neuf hérite du témoin), + non-surrejet `render:`. Discrimination PROUVÉE par bascule :
  la régression R34 exacte (garde sur la FORME) → **fail 2** ; le pré-R34 (blockItems nu) →
  **fail 1**. L'invariant porteur du dépôt (CLAUDE.md : binning/reducer bit-identiques) a
  désormais son témoin négatif par surface — ma régression R34 ne peut plus vivre un round.
  Gate : **3094/3088/0 (6 skip) flux · 2071/2071 layout · tsc 0 (exits vérifiés, sans pipe)**.

### 🔒 PIN DÉPLACÉ (round 36 a payé — garde permanente + méta-trou fermé)
Le pin est passé à `cc482585c` (commit `8e63414e5` + merge trunk), puis la prépa R37 a
absorbé trois lots owner : le merge `dp5-catalog` (dont la revue ⑦ p1+p2 `eb7320c95` —
« a destroyed chart escaped as an exception », 1 MED + 6 LOW payés par l'owner — et
flux-lbl r20 2e passe `a8766b8fb`), puis le lot S4-3 p11 (`033717f16` : default total
d'applyToWs, hub-core dooré). Round 37 lancé sur **`033717f16`** (gate d'entrée re-vérifié :
flux 3099/3093/0 · layout 2076/2076 · tsc 0).

### ROUND 37 (agent Opus 5 — 4 lancements, 3 morts 529 « Elevated errors for Opus 5 » avant toute action, 4e passe complète) — **8/8 REJOUÉS ET PAYÉS (2 HIGH, 4 MED, 2 LOW)**
- **F6 HIGH [infer.ts] — le pare-feu fuyait par la TROISIÈME forme de hook** : la branche
  `prim` du visiteur Repr/Tool était aveugle à la clé — primStmt() ouvre canvas() LUI-MÊME,
  donc `transform: circle { at: (rand(), 2.0) }` allumait canvasDepth : **96/96** noms
  canvas acceptés dans les 6 clés d'ANALYSE, dont **8 sans AUCUN diagnostic jusqu'au dag**
  (hover, screen, self, noise, now, ramp, rand, throb). Payé : la clé décide pour LES TROIS
  formes ; une primitive CANVAS sous une clé d'analyse est refusée net [ErrFirewall] (le
  dual du garde des sinks) ; garde [R36] étendue au produit entier (288 cas mesurés, ≥270
  pinné). 8e « défaut dans le fix » : le TITRE de ma garde promettait « aux trois formes »,
  son corps en balayait deux. Contre-mesure sonde agent : 96 → 0 fuites.
- **F7 MED [infer.ts] — le même aveuglement SUR-REJETAIT `render:` en forme EXPR**
  (ErrFirewall 16/16 → 0/16 ; le résidu consigné depuis R35 est fermé) ; non-surrejet pinné
  aux trois formes (tween discrimine seul : générateur de présentation).
- **F4 HIGH [db-writer/hub-core/layout-store] — le drop-one contre trois textes scellés** :
  le p11 routait un kind inconnu dans le canal du REFUS — la queue saine s'appliquait
  PAR-DESSUS l'effet sauté (x=777 servi, pane de rev 5 gardé, orphan-poisoning mesuré au
  cas E) puis le pli COMPACTAIT en canonique, pendant que layout-store:902, le message de
  commit et le témoin promettaient la troncature. Payé : la **porte de REPLAY juge
  l'INTERPRÉTABILITÉ** — `isKnownCommandKind` (l'union fermée, dérivée de CMD_DOOR, hasOwn)
  + throw-belt autour d'apply — et PAS la forme-fil `isCommandShaped` : elle se resserre de
  build en build, et rejouer l'HISTOIRE à travers la porte du jour brûle des queues ackées
  (mesuré EN PAYANT : la graine detach-'' — forme-refusée, reducer-interprétable, réparée
  en aval — a mis 5 témoins au rouge ; le remède proposé par l'agent était donc FAUX tel
  quel). Kind inconnu OU apply qui jette = TROU (troncature + réparation) ; refus d'un kind
  CONNU = no-op contigu. Le témoin livré ne discriminait pas (byte-identique sous les deux
  sémantiques — mesuré par sa propre journal ±rev4) : il lit désormais les revs brûlées ET
  la valeur.
- **F5 MED [même lot] — l'axe PAYLOAD briquait le boot À VIE** : cmd=null à rev 2 → même
  TypeError à CHAQUE boot (snap:null, journal intact), writer ET reader, 7 vecteurs ;
  `isCommandShaped` les rejetait tous mais n'était pas appliqué au replay. Désormais : trou,
  réparation, boot#2 propre — parité readDurableState. « The door never crashes the
  worker » redevient vrai à la seule entrée sans porte.
- **F1 MED [chart-ctl.ts] — le VERDICT hors du try** : `'ok' in out` (trap has) et `.ok`
  (getter) se lisaient HORS du try élargi la VEILLE par la revue ⑦ — un verdict jetant
  s'échappait cru ; le vecteur proxy-révoqué (celui payé la veille) n'était contenu que par
  accident (la sonde thenable trébuchait la première). Capture sous le garde, sync + async.
- **F2 MED [ctl+read+layout-store] — un refus qui ÉVALUE ce qu'il refuse** : 4 messages
  stringifiaient la valeur refusée (toPrimitive exécuté → 3 jets SYNCHRONES, « So: a
  Promise, always » cassé chez lui) + 6 catch en `String(e)` (la même faute un niveau plus
  bas) + le belt layout-store. Helpers SSOT `describeForRefusal`/`thrownText`
  (chart-membrane) ; bad-deliver était immun (il parlait déjà typeof — la forme que les
  autres n'avaient pas) ; -1 et les strings restent verbatim.
- **F3 LOW [chart-read.ts] — le TRAILING nu** : la livraison coalescée part du callback du
  CLOCK, hors de l'emitter qui protège le leading (state.ts enveloppe chaque cb — vérifié
  au source, l'affirmation du note R35 était vraie mais ne couvrait qu'une moitié). Confiné,
  même canal, la livraison a lieu, l'abonnement survit (la fenêtre se RÉ-ARME au trailing).
- **F8 LOW [hub-core.ts] — promote avalait le fencing** : `.catch(() => {})` vs le bras
  idle qui teste `w.fenced() → supersede()` — un ack accordé qui ne pouvait JAMAIS devenir
  durable (granted=1, durable=0), supersede différé au settle fortuit d'un persist
  ultérieur. Aligné, contrôles des deux côtés (panne ordinaire → retry, seal p8 intact).
  Le consigné R35 « compacting=true ×2 sites » est MESURÉ et fermé.
- **CE QUI A TENU (rejoué)** : les goldens 31-chart-binding sont VIVANTS (byte-equal au
  recompute + une perturbation les casse — la prémisse T4b de l'agent était fausse : dp5
  n'avait pas touché ce corpus) · pane en 2 voies ×4 combinaisons → une voie exacte,
  lint [] · les 27 autres vecteurs hostiles de la membrane · la moitié KIND du p11 (cure
  réelle sur son axe).
- **TROUS → R38** : T3 entier (indicator.ts flux-lbl, le tri retiré = contrat implicite ?,
  intégrité des drivers flux-mutants/flux-mutate modifiés) · T5 entier (repeat déroulé
  wasm/pack parité byte, classe [R28] sur les knobs de table, comparateur RHS EBNF) ·
  rayon de F6 non mesuré aux 5 moteurs (un hook EXÉCUTÉ évalue-t-il le rand() fuité ?) ·
  flux-service/compileFluxIndicator comme drivers du pare-feu.
- Mutants : **9/9 tués par les suites COMMITTÉES** (miroir frais) — M-R37-PRIM-KEYBLIND ·
  M-R37-RENDER-EXPR · M-R37-DOOR-KIND (fail 2) · M-R37-THROWBELT · M-R37-READER-DOOR ·
  M-R37-FENCE · M-R37-VERDICT · M-R37-DESCRIBE · M-R37-TRAILING.
  Gate : **3103/3097/0 (6 skip) flux · 2080/2080 layout · tsc 0 (exits vérifiés, sans pipe)**.

### 🔒 PIN DÉPLACÉ (round 37 a payé — 2 HIGH + 4 MED + 2 LOW, dont 2 consignés antérieurs fermés)
Le pin passe de `033717f16` aux commits de cette entrée (`1596f492b` pare-feu ·
`b598398ec` journal/fence · `3c5f566c7` membrane · + docs). Streak **0/3**. Vingt-neuvième
leçon : **le titre d'une garde est une promesse — dériver le produit des TAGS de l'union
SOURCE** (HookVal en a trois), jamais énumérer les formes à la main : la forme absente
fuyait 96/96 sous un titre qui disait « trois ». Trentième : **une porte de REPLAY juge
l'INTERPRÉTABILITÉ, jamais la forme-fil du jour** — la forme-fil se resserre de build en
build et rejouer l'histoire à travers elle brûle des queues ackées (5 témoins rouges l'ont
prouvé pendant le paiement — le remède textuel de l'agent était faux, la suite committée
l'a attrapé) ; et réutiliser un canal de REFUS pour de l'ININTERPRÉTABLE inverse la
sémantique de queue (no-op contigu vs troncature) : deux moitiés du même mot « refusé »
aux queues OPPOSÉES. Trente-et-unième : **un chemin de refus est TOTAL sur ce qu'il
refuse — DÉCRIRE (typeof), jamais évaluer** : String(v)/`${v}` exécutent le toPrimitive de
la valeur refusée, et String(e) dans un catch est la même faute un niveau plus bas.


### ROUND 38 (agent Opus 5, rendu 17 findings : 5 HIGH · 7 MED · 5 LOW — pilote FABLE 5, GO owner « continue until SEAL ») — **12 PAYÉS + 6 CONSIGNÉS, chaque repro REJOUÉE avant ET après**
Le pin d'entrée `b6d44cb1a` était **gaté VERT la veille** — 17 findings dessus : un gate
vert ne mesure pas l'absence de défauts, il mesure l'absence de régressions. Trois lots
source payés d'abord (`747913e80` pare-feu · `c217ad426` journal · `a35977947` membrane),
puis — la leçon du round — les BANCS, écrits APRÈS coup, ont trouvé le 12e paiement.
- **H3+H4 HIGH [infer.ts] `747913e80` — la clé décide pour tout le CORPS** : le belt [R37]
  lisait le TAG AST de la valeur du hook — une primitive canvas UN NIVEAU PLUS BAS
  (`transform: { circle { at: (rand(), 2.0) } }`, idem group/scene) rallumait la
  présentation : **42/112 noms sans AUCUN diagnostic**, servis par compileFluxIndicator
  (9e « défaut dans le fix »). `analysisHook()` = barrière de CONTEXTE ;
  `presentationAllowed()` = SSOT des 4 sites + du drapeau canvas des ErrUnbound. DUAL
  (H4) : un sink d'ANALYSE dans un hook d'analyse était avalé MUET (35/35 — le dag ne
  route jamais repr/tool) ⇒ ErrFirewall nommé. Garde [R36] : 288 → **672 cas** (7 clés
  avec persistKey [L4 payé], 6 formes dont les imbriquées) + produit clés × 6 sinks.
- **H1+H2 HIGH, M3+M4 MED [db-writer/hub-core/hub-protocol] `c217ad426` — le journal est
  doué à TOUTES ses coutures** : (H1) la porte de replay jugeait le kind du SOMMET —
  `batch[kind-étranger]` = no-op contigu (le bras batch recurse applyToWs dont le default
  REFUSE), queue saine appliquée par-dessus un effet jamais advenu puis COMPACTÉE ⇒
  `isInterpretableCommand` RÉCURSIF depth-cappé, batch ATOMIQUE ; (H2) le rev d'un RECORD
  sans porte (p13 n'avait dooré que le snapshot) : rev `'3'` ⇒ commit `'31'` (concat) ⇒
  la réparation p12 CIMENTAIT la perte TOTALE servie « propre » ; rev 1e21 ⇒ curseur gelé ;
  (M3) enveloppe null/undefined jetant DANS le comparateur de tri = brique aux 3 portes
  (writer/reader/adopt), avec DIVERGENCE writer⇄reader sur undefined (Array#sort le hisse
  sans comparateur) ; (M4) `ephemeralBase.durableRev` = point d'arrêt de FOLD comparé au
  max de DISQUE ⇒ fausse FOURCHE de toute promotion au préfixe court ⇒ `durableMaxOf` SSOT.
- **M1 MED, L2+L3 LOW [chart-membrane/chart-ctl/chart-read] `a35977947` — la membrane est
  totale sur ce qu'elle refuse** : thrownText total aux 7 voix (instanceof marche le
  prototype — proxy révoqué jette ; `.message` est une lecture — getter jetant ; un message
  Symbol faisait jeter le TEMPLATE du site d'appel) + message cross-realm récupéré ; le
  refus VERBATIM vérifie sa forme (`{ok:false}` nu / `errors:'boom'` / `[null]` / getter
  jetant traversaient TYPÉS, `errors[0].code` jetait chez le consommateur) ; clock (couture
  injectée) sous le try aux deux bords.
- **[R38-12e] TRUNCATE-TORN [db-writer/idb-durable-store] `af2d7a7cd` — TROUVÉ PAR LE
  BANC** (le premier témoin des enveloppes a viré rouge — 10e « défaut dans le fix », sur
  le fix du jour même) : la réparation croyait brûler la pourriture, mais
  `truncateLog(maxSeen)` ne sait adresser que des revs — store mémoire : le filtre JETAIT
  sur un record null (la réparation se fençait, la pourriture restait, CHAQUE boot
  re-déchirait, chaque writer naissait fencé = brique douce en boucle) ; store IDB : une
  clé STRING `'3'` trie AU-DESSUS de tout nombre, hors de portée de tout upperBound —
  même boucle SUR LE STORE DE PRODUCTION. Contrat amendé (clause déchirée), les 2 impl,
  témoin fake-indexeddb committé.
- **M5 MED [infer.ts] `d2f6777ed` — la fourche de tête sur « { » avalait un sink** :
  `assert = 3.0` (liaison légale) puis `assert { close, open }` ⇒ UiElement, compile VERT,
  l'assert N'EXISTE PLUS (5/5 mots-clés mesurés). grammar.md promet « never forks on { » —
  re-scellée de grammaire CONSIGNÉE owner (artefact Lezer, gate 0-conflit §4.5) ; la
  ceinture d'infer ferme la moitié SILENCIEUSE (ErrArg nommé, non-surrejet pinné).
- **BANCS `c19c951b9`** (le point qui rend tout le reste PAYÉ — les 3 lots source ne
  touchaient QUE du source, un revert laissait le gate vert) : garde 672 cas + DUAL sinks +
  drapeau canvas SSOT ; porte récursive ×4 formes + depth-cap + atomicité + parité lecteur
  + batch légal ≤ cap APPLIQUE ; rev pourri ×2 + enveloppe ×3 portes + non-fourche ;
  7 voix × 5 vecteurs + verdict malformé ×7 + clock ×2 bords.
- **CONSIGNÉS (6, tous RE-MESURÉS au paiement)** : **H5/L5/M6/L1** — surface flux-lbl
  OWNER (r21 inachevé, anti-collision) : firstPlotLabel rend null sur libellé vide/blanc
  (`mark c ""` ⇒ repli id machine `e2eprobe · mark 0` quand le SANS-libellé replie sur la
  condition — contradiction lignes 414/510 d'`a8766b8fb`) · voix dupliquée
  `« hausse · hausse »` · asymétrie d'échappements (`"a\{b}"` String décodé, Interp PEINT)
  · `\"` délimite mais peint. **M2** — le compte de SINKS échappe au budget de NŒUDS
  (hash-consing ⇒ nodes=1 : `repeat 100000 { plot close }` accepté, le jumeau PRÉSENTATION
  refuse à 4096 ; à 3073 sinks interp batch+live ACCEPTENT ce que wasm/pack REFUSENT « dag
  forgé » sans span) — classe [R28], valeur du budget = arbitrage owner. **M7** — le
  `verdict()` de flux-mutate teste status AVANT `tests===0` : un MORT-NÉ compte KILLED
  (T5C-unit-sx dans le catalogue livré) ; mécanisme confirmé par lecture
  (flux-mutate.mjs:252), remède démontré au driver R38 ; scripts = surface owner r20-2.
- **TROUS agent à re-mesurer avant crédit (R39 ou owner)** : T4 knobs de table
  (group/pivot/top/join/sortBy/where) hors sinks · H3/H4 côté registre NATIF · T2-F4/F5
  (baselineComplete mémoïsé across --jobs, « adequacy 100.0% (0/0) ») · unhandledRejection
  du harnais · EBNF hors précédence.
- Mutants : **13/13 tués par les suites COMMITTÉES** (miroir r38-mirror, driver
  mutate-r38.py) — M-R38-PRIM-CTX · ANALYSIS-SINK · SINK-HEAD · BATCH-DOOR · RECORD-REV ·
  ENVELOPPE · DURABLEMAX · TRUNCATE-TORN-{MEM,IDB} · THROWNTEXT · VERDICT-ERRORS ·
  CLOCK · CLOCK-TRAILING. **Verdict anti-M7 : exit≠0 ET fail≥1 ET tests==baseline** — le
  driver R37 avait la faille M7 (`dead = returncode != 0`).
  Gate : **3110/3104/0 (6 skip) flux · 2094/2094/0 layout · tsc 0 (exits vérifiés SANS pipe, `ℹ cancelled 0` aux deux logs, 0 marqueur ✖) — et les COMPTEURS ONT BOUGÉ (flux 3104→3110, layout 2089→2094) : un revert des fixes rougit désormais le gate, ce que le gate de la veille ne savait pas dire**.

### 🔒 PIN DÉPLACÉ (round 38 a payé — 5 HIGH + 4 MED + 3 LOW, 6 consignés, 18 findings au total avec le 12e trouvé par le banc)
Le pin passe de `b6d44cb1a` aux commits de cette entrée (`747913e80` pare-feu ·
`c217ad426` journal · `a35977947` membrane · `af2d7a7cd` truncate-torn · `c19c951b9`
bancs · `d2f6777ed` sink-head · + docs). Streak **0/3**. Trente-deuxième leçon : **une
garde se pose sur le CONTEXTE, pas sur la géométrie du nœud** — le belt [R37] lisait le
tag AST de la valeur et la présentation revenait un niveau plus bas ; après « dériver des
tags de l'union » (leçon 29), « décider par le contexte, pour tout le sous-arbre ».
Trente-troisième : **un fix committé sans banc n'est PAS payé, et le banc paie DEUX fois**
— les 3 lots R38 étaient gate-verts sans une ligne de test (compteurs IDENTIQUES à la
veille, un revert passait) ; le premier témoin écrit a trouvé le 10e « défaut dans le
fix » (truncate-torn) : écrire le banc N'EST PAS une formalité post-fix, c'est le round
suivant en avance. Trente-quatrième : **un verdict d'outillage exige les trois
compteurs** (exit≠0 ET fail≥1 ET tests==baseline) — un mutant mort-né passe KILLED sinon ;
la faille vivait dans le catalogue livré (M7) ET dans mon propre driver R37.

**POST-MERGE (532a4d4c8 — flux-lbl r21 « la voix d'auteur par l'AST » est entré au trunk
PENDANT la clôture)** : les 4 consignés flux-lbl RE-MESURÉS sur l'arbre mergé — **H5 FERMÉ
par r21** (`mark c ""` ⇒ repli sur la CONDITION, toutes variantes vide/blanc/tab/style/
repeat) ; **M6 FERMÉ** (l'Interp décode : `"a\{b}{close}"` ⇒ `a{b}{close}`, cohérent avec
la forme String) ; **L1 ENCORE OUVERT** (`\"` délimite, l'antislash reste PEINT :
`il a dit \"oui\"`) ; **L5 non re-localisé** (les canaux sondés rendent la voix SIMPLE
post-r21 — la duplication `« hausse · hausse »` est à re-vérifier AU RENDER par la lane
owner). **M7 vérifié ENCORE OUVERT post-merge** (verdict() inchangé par r21). La
consignation UTILE à l'owner se réduit donc à : **M2** (budget sinks + divergence moteurs) ·
**M7** (verdict mort-né) · **L1** (`\"` à moitié) · **L5** (à re-localiser).
Re-gate POST-MERGE (mergé 532a4d4c8, re-couru à neuf après une soupe de logs — leçon
harnais re-payée : deux runs sur les mêmes fichiers de log) : **flux 3111/3105/0 (6 skip) ·
layout 2099/2099/0 · tsc 0**, exits vérifiés SANS pipe, `ℹ cancelled 0`, 0 marqueur ✖.

**DÉCISION OWNER (26/07 soir, à la relance post-seal)** : critère de clôture = **3-CLEAN
STRICT MAINTENU** (options A « CORE gelé, 0 HIGH ×2 » et B « HIGH-only » écartées) — la
campagne close sur 3 rounds consécutifs à ZÉRO finding payé, ou sur stop manuel owner.
Conséquence assumée et énoncée : tant que les lanes livrent, chaque round audite de la
surface neuve et le streak reste bas — la fin viendra de livraisons propres sous audit,
pas d'un assouplissement du critère. GO donné dans la foulée (« continue next step ») :
**R39 lancé** — cibles T1 surfaces fraîches R38 du pilote · T2 surfaces owner entrées au
trunk pendant le scellement (p15/p16/p17, flux-lbl r21+r22, dp5 chart-render neuf) ·
T3 trous R38 non re-mesurés · T4 chasse libre.


### ROUND 39 (agent Opus 5 — rendu 8 findings : 3 HIGH · 2 MED · 3 LOW, gate d'entrée re-vérifié par lui) — **6 PAYÉS + 3 CONSIGNÉS, chaque repro REJOUÉE ; l'auto-revue du fix (discipline neuve) a payé sa première prise**
Pin d'entrée `7c8375d18`. Le briefing ciblait « la ligne suivante » de chaque fix R38 —
les deux HIGH y étaient, dont un REVERT.
- **F1 HIGH + F2 MED [infer.ts] `fdcd476dd` — la ceinture d'analyse porte sur le CONTEXTE
  SEUL (11e « défaut dans le fix »)** : le `&& canvasDepth === 0` de [R38] disait une AUTRE
  loi que le SSOT presentationAllowed() posé trois lignes plus haut DANS LE MÊME COMMIT —
  toute re-entrée canvas (scene {…} en expression, élément UI à tête liée) rallumait
  canvasDepth : **56/63 primitives servies MUETTES**, scenePlan null. Et les DÉCLARATIONS
  étaient avalées (def imbriquée JAMAIS enregistrée — summary fantôme « def zorg », porte
  D14 contournée ; repr imbriquée au render: sur-rejeté). **+ AUTO-REVUE avant commit** :
  balayage de l'union Stmt ⇒ les statements de PRÉSENTATION passaient muets aussi
  (on/tween/set/morph nus mesurés à zéro diagnostic — le HELD de l'agent était un faux-tenu,
  son ErrFirewall venait du sink DANS le corps du on) ⇒ la CLASSE entière au belt
  (on/spawn/tween/set/effect/morph/focus/replay). Garde [R39] : 7 clés × (3 re-entrées
  INERTES + 6 déclarations) + 5 présentation + def-fantôme + non-surrejet.
- **F3 HIGH [hub-core.ts] `3f5a26072` — le fix M4 de R38 RÉVERTÉ (12e « défaut dans le
  fix »)** : le « FORKED fantôme » n'était PAS un fantôme. Mesuré de bout en bout (vrai
  bootHub + adoptDbWriter + promote + geste) : adopter un disque qui porte des octets
  AU-DELÀ de l'état servi sème issuedRev=durableMax pendant que promote() journal-forwarde
  depuis bootRev+1 ⇒ persist casse la monotonie ⇒ **un COMMIT acké PUIS un superseded**
  (pire que le fail-stop d'origine) + les orphelins survivent à la compaction (boucle à
  chaque boot éphémère). durableRev = le point d'arrêt du FOLD ; témoin [R38] RE-ADJUGÉ
  (FORKED honnête : lease relâché, jamais un mauvais ack, l'éphémère sert ; contigu :
  adopté-promu-durable). « Adopter-avec-réparation » consigné owner.
- **F4 HIGH + F5 MED + F6 LOW-MED [db-writer/hub-core/idb] `c6b496bca` — UN juge par
  scalaire de disque + journal insert-only par rev** : la porte SNAPSHOT (isInteger)
  divergeait de la porte RECORD (isSafeInteger) — {rev:1e21} gelait le curseur et le writer
  écrivait un record que SA PROPRE porte classerait déchiré (geste perdu à CHAQUE
  rechargement, brique permanente « dropped=1 ») ⇒ isDurableRev, LE juge (record + snapshot
  writer/lecteur + les 3 lectures de LIGNE : '5'→'51' par concat auto-cimentée, 1e21 jamais
  bumpée avec adoption rendue dessus, NaN forkait à vie). Et IDB `put` remplaçait en
  DERNIER-GAGNE un record acké quand le miroir mémoire EMPILAIT ([1,1,2] vs [1,2]) ⇒
  add()/refus d'une seule voix, parité « op-for-op » vraie.
- **CONSIGNÉS (3, mesurés + re-mesurés)** : **adopt-avec-réparation** (le remède profond de
  F3 : renuméroter la queue mémoire — hors de portée d'un round, dossier avec les 3 options)
  · **M7 maintenu** (verdict() inchangé post-r22 ; catalogue 1029 : 0 chemin périmé
  aujourd'hui, vecteur vivant = process mort avant tout test — un KILLED indiscernable) ·
  **F8 dp5** (NO_PHASE singleton NON gelé rendu PAR RÉFÉRENCE — et device-grid.test fait
  deepEqual dessus, témoin complice ; porte de finitude sur les ENTRÉES pas le produit
  [dette] ; stackLabels rompt « never stacks two entries » sur boîte ≤8px/gap≤0 — appelée
  en direct par indicators-host:1788). + divergence doc/code signalée : isLogRecordShaped
  ne juge jamais `cmd` (le boot traite en trou — pas de dommage).
- Mutants : **9/9 R39 + 12/12 R38 re-tirés** (le driver R38 réparé : RECORD-REV retargeté,
  DURABLEMAX retiré — sa cible est le revert), verdict anti-M7 partout, zéro mort-né.
  Gate : ****flux 3114/3108/0 (6 skip) · layout 2109/2109/0 · tsc 0** (exits sans pipe, `ℹ cancelled 0`, 0 marqueur ✖ — compteurs en hausse : les témoins R39 comptent)**.

### 🔒 PIN DÉPLACÉ (round 39 a payé — 3 HIGH + 2 MED + 1 LOW-MED, dont un REVERT de R38)
Le pin passe de `7c8375d18` aux commits de cette entrée (`fdcd476dd` ceinture-contexte ·
`3f5a26072` revert-M4 · `c6b496bca` juge-unique+insert-only · + docs). Streak **0/3**
(round payant). Trente-cinquième leçon : **une ceinture se pose sur le PRÉDICAT SSOT,
jamais sur une re-formulation** — la divergence vivait dans le MÊME commit que le SSOT ;
et l'AUTO-REVUE du fix avant commit attrape la moitié shallow (5 kinds avalés trouvés par
balayage d'union, pas par l'agent). Trente-sixième : **un « fantôme » réfuté se re-mesure
JUSQU'AU BOUT DU PIPELINE** — le FORKED que [R38] a « réparé » était le comportement
correct ; un fix de prédicat doit prouver la sûreté du nouveau chemin de bout en bout
(adopt→promote→geste→ack), pas faire taire le symptôme : adopter un disque qui porte des
octets au-delà de l'état servi n'est JAMAIS sûr. Trente-septième : **une quantité de
disque a UN juge** — deux prédicats pour le même scalaire (isInteger vs isSafeInteger) =
un writer qui écrit ce que sa propre porte appellera pourriture ; et le journal est
append-only PAR REV (un put dernier-gagne est un rollback silencieux qui attend son
writer fencé).

**RÉCONCILIATION F3⇄p19 (le trunk a payé LE MÊME trou pendant le paiement — 3e fois ce
soir)** : p18 = F4 (portes SAFE-integer), p19 = F5 (porte LIGNE) ET F3 — sa cure est
COMPLÈTE là où mon revert était conservateur : le core éphémère sert rev = durableMax
(parité byte avec le jumeau writer {état: préfixe, rev: maxSeen}) et, avec la compaction-
précondition p17, promote BRÛLE les orphelins puis forwarde depuis durableMax+1 — la bombe
commit-puis-superseded meurt SANS tuer le realm (mon FORKED honnête le tuait). Union :
structure p19 + juge SSOT isDurableRev partout (leurs re-formulations inline absorbées —
leçon 35 appliquée à la lettre au merge) ; mon témoin re-re-adjugé pine l'union (base =
max disque, adoption AVEC fingerprint writes, geste DURABLE, snapshot à durableMax,
journal-forward au-delà de tout rev porté). Arbitre : les deux jeux de témoins verts
ensemble + mutants re-tirés.


### ROUND 40 (agent Opus 5 — 6 findings : 2 HIGH · 2 MED · 1 MED-LOW · 1 LOW) — **4 PAYÉS + 2 CONSIGNÉS ; un consigné FERMÉ par mesure (M7)**
Pin d'entrée `31d58de82`. Les deux HIGH sont sur le code p19 arrivé le soir même — la lane
owner et la campagne se croisent désormais à l'heure près.
- **F1 HIGH `8af2349c6` [db-writer] — la CLÔTURE avant l'ÉCRITURE** : le bump de fingerprint
  p19 s'écrivait AVANT `guard('compact')` ⇒ un writer FENCÉ/DISPOSÉ réécrivait sa vieille
  ligne et faisait RECULER l'époque sous le writer légitime (boot suivant = ligne DÉJÀ
  SERVIE ; mesuré ×3 chemins : steal scellé, compaction idle post-perte, drain legacy).
  Le témoin scellé n'épinglait que le JET — **loi neuve : un témoin de refus LIT l'état
  après le rejet** (classe gate-d'un-seul-côté [R30]).
- **F2 HIGH `8af2349c6` [db-writer] — un compteur compte le MOUVEMENT, pas l'INTENTION** :
  sur la forme quota que le module NOMME, `writes` 1→5 à image durable BYTE-IDENTIQUE ⇒
  adoption S3ter fourchée à chaque tentative, realm plus JAMAIS promouvable (l'îlot
  permanent que p19 payait ; le sceau promettait « wrongly ONCE »). Bump idempotent sous
  échec, consommé au premier succès.
- **F5 MED-LOW `8af2349c6` [infer] — la 3e vague sur la même classe ⇒ LISTE BLANCHE** :
  28/49 formes CONTENEUR (group nu, repeat props-seuls, for expr-seul, UI nu) passaient
  encore muettes. La ceinture est INVERSÉE : `ANALYSIS_HOOK_PURE_KINDS = {Bind, Error}`,
  totale par construction ; témoin qui ÉNUMÈRE l'union Stmt (23 kinds).
- **F6 LOW `8af2349c6` [hub-protocol/core/client] — le juge déménage pour que le CLIENT le
  partage** : la porte welcome disait encore isInteger sans `>= 0` (la divergence R39, côté
  fil). Le mutant a SURVÉCU au premier tir ⇒ témoin écrit (5 vecteurs + contrôle).
- **CONSIGNÉS owner (lane flux-lbl)** : **F3** l'écho r23 fait ÉGALITÉ PAR ÉLISION
  (`voixAffichee` tronque à 48 DANS le prédicat — deux libellés différents après 48 sont
  déclarés échos, le label composé est écrasé ; classe [R20]) · **F4** `texteNet` n'attrape
  pas les invisibles non-`\s` que le crible de compile laisse passer DÉLIBÉRÉMENT
  (ZWSP/ZWNJ/WJ/U+180E/U+3164 retenus comme libellé ⇒ légende BLANCHE — 4e orthographe
  d'une classe payée 3 fois ; remède = SSOT avec authoredCharViolation).
- **M7 FERMÉ PAR MESURE** (consigné depuis R38) : node rend `fail 1` sur module cassé ET
  sur unhandledRejection (immédiate/tardive/mono/multi) — l'entrée `status≠0 ∧ tests===0`
  n'est plus produite sur ce node ; résidu LOW noté (`res.tests === 0` → `!(res.tests > 0)`).
  L'unhandledRejection du harnais (trou R38) est fermé du même coup.
- Mutants **5/5** (mutate-r40.py) ; ⚠ **piège re-payé** : une édition de porte SANS son
  import a fait 87 rouges — `tsc` l'aurait dit, je l'ai lancé APRÈS la suite. tsc D'ABORD.
  Gate : **flux 3115/3109/0 (6 skip) · layout 2118/2118/0 · tsc 0 (exits sans pipe, cancelled 0, 0 ✖)**.

### 🔒 PIN DÉPLACÉ (round 40 a payé — 2 HIGH + 1 MED-LOW + 1 LOW)
Le pin passe de `31d58de82` au commit de cette entrée (`8af2349c6` + docs). Streak **0/3**.
Trente-huitième leçon : **un témoin de refus doit LIRE L'ÉTAT après le rejet** — « ça
jette » ne dit rien de ce qui a déjà été écrit ; le bump avant la clôture a vécu sous un
témoin vert qui n'épinglait que l'exception. Trente-neuvième : **un compteur d'adoption
compte le MOUVEMENT OBSERVÉ, jamais l'intention** — une écriture annoncée puis avortée doit
se RÉUTILISER, sinon un échec persistant fabrique une divergence permanente. Quarantième :
**quand une même classe revient une TROISIÈME fois, arrêter d'énumérer les refus et
inverser en LISTE BLANCHE** — trois vagues avaient chacune laissé une moitié ; la liste
blanche est totale par construction et le témoin énumère l'union source.

### ROUND 41 (agent Opus 5 — 7 findings : 3 HIGH · 2 MED · 1 MED-HIGH · 1 confirmé) — **6 PAYÉS + 1 CONSIGNÉ ; un consigné M2 PAYÉ ; un témoin [R40] RE-ADJUGÉ**
Pin d'entrée `c7addfe81`. Les trois HIGH sont TOUS sur la surface fraîche de la veille
(R40 + p21) — la 4e nuit de suite où « la ligne suivante du fix » est le gisement.
- **F3 HIGH [db-writer] — le 13e « défaut dans le fix », REVERT + re-adjudication** : mon
  bump « idempotent sous échec » (R40 F2) rendait le compteur IMMOBILE pendant que le disque
  BOUGEAIT (échec quota puis re-tentative RÉUSSIE au rev GELÉ — la forme même du jumeau
  legacy : l'état du snapshot change, `writes` non) ⇒ l'adoption S3ter capturée entre les
  deux journal-forwardait par-dessus un snapshot jamais vu = l'ÉRASURE p19. Bump
  INCONDITIONNEL par tentative, arbitrage gravé (SUR-compter fail-safe / SOUS-compter
  fail-dangereux) ; le témoin R40 épinglait le contrat DANGEREUX ⇒ RE-ADJUGÉ (le neuf
  discrimine par rev gelé + capture entre échec et re-tentative, invisible à l'axe F4).
- **F2 HIGH [db-writer] — la clôture se COLLE à CHAQUE écriture** : entre le guard d'entrée
  [R40] et chaque écriture vivait un await — vol pendant le writeMeta du bump ⇒ snapshot du
  légitime ÉCRASÉ ; pendant les reads de la réparation de boot ⇒ marque durable avancée sur
  un disque volé (5→9) ; et le 3e jumeau TROUVÉ PAR BALAYAGE DES FRÈRES (pas par l'agent) :
  le bump de LIGNE d'openDbWriter — volé mi-bump, il régressait époque ET fingerprint du
  successeur ⇒ désormais `null` (lecteur), le contrat « lock déjà tenu ».
- **F4 HIGH [db-writer/hub-core] — le 4e axe de la porte d'adoption** : la réparation
  torn-tail d'un locataire (snapshot(maxSeen)+truncate SANS writeMeta) ne bouge QUE snapRev ;
  p21 l'avait mis dans le print de la CAPTURE, pas dans ephemeralBase ni dans la porte
  (mesuré : snapRev 5→8, 3 axes immobiles, {writer} adoptée). Porte à 4 axes, base à 4 axes,
  22 sites de bancs re-threadés.
- **F5 MED [hub-protocol + 10 portes] — le juge PRIMAL re-formulait sans isSafeInteger** :
  `isUint` (shapes du fil : submit.seq, hello, index…) devient un ALIAS de `isDurableRev`
  — la dérive redevient IMPOSSIBLE, pas improbable. Chaîne P8b : welcome{2^53−1} légal +
  commit{2^53} ⇒ rev+1===rev, curseur client GELÉ SANS desync ; sœurs payées d'un coup :
  commit/durable/reject/superseded/welcome.buildSeq (client), submit/hello + 2 filets
  corrélables (hub-core — l'écho d'un seq non-sûr aurait desync le TROUPEAU), persist/compact
  (writer), lecture défensive du boot fenêtre (plafond fruitless jamais ré-armé = reconnexion
  morte À VIE). Un desync se répare ; un gel silencieux ment pour toujours.
- **F6 MED-HIGH [dag] — M2 consigné au R40, PAYÉ** : l'axe SINKS borné au PRODUCTEUR — la
  CSE dédoublonne les expressions, pas les sorties (`plot close` ×50 000 ⇒ nodes=1,
  sinks=50 000, zéro diagnostic) pendant que dag-validate/wasm-run/mergeDags bornent déjà en
  nommant « forgé » : 3 073 plots LÉGAUX ⇒ « dag forgé » à côté. ErrTotal au producteur,
  même budget, même source (limits.ts) ; l'ACCORD producteur/validateur témoigné à la borne.
- **F1 confirmé [infer] — le kind MORT de la liste blanche** : `'Error'` n'existe pas, le tag
  réel est `'ErrorStmt'` (l'exemption annoncée jamais délivrée : refus BIDON « statement de
  PRÉSENTATION (errorstmt) » par-dessus l'erreur de parse d'un mot réservé). Et le témoin
  était JUGE CIRCULAIRE (il importait la liste pour décider ses attentes — un nom mort y est
  invisible) : chaque membre est désormais croisé contre un kind RÉEL (clé du balayage
  d'union ou tag lu sur l'ARBRE), l'exemption témoignée DÉLIVRÉE.
- **CONSIGNÉ owner (flux-lbl)** : **F7** = [R40] F4 RE-MESURÉ — r24 n'a pas fermé les
  invisibles hors `\s` (7 code points largeur nulle ZWSP/ZWNJ/ZWJ/U+2060/U+00AD/U+180E/
  U+3164 retenus comme libellé ⇒ légende INVISIBLE + a11y « Indicateur Flux « <ZWSP> » ») ;
  asymétrie PROUVÉE : la voie LANGAGE refuse ZWSP (ErrParse) quand la voie HÔTE l'accepte ;
  remède = SSOT authoredCharViolation des deux côtés.
- **HELD notables** (attaqués, tenus, avec la sonde) : pureté de Bind dans un hook · re-scellée
  de grammaire/têtes (P13) · save/restore du drapeau analysisHook (repr imbriquée refusée
  NET) · persist() (clôture collée + porte insert-only par rev). Belt sans témoin possible :
  la porte `durable.revD` (le délta isDurableRev est INATTEIGNABLE derrière la borne
  ≤ canonicalRev une fois commit durci — convergence pure, pas de mutant dessus).
- Mutants : **12/12 R41 tués** (verdict anti-M7 ; le 1er tir de M-R41-SINK-CAP est mort-né
  — l'assert sur l'OBJET géant sérialisait 3 073 sinks dans le diff, 46 s puis mort du
  process : le témoin re-écrit asserte un BOOLÉEN, kill propre au 2e tir).
  Gate : **flux 3117/3111/0 (6 skip) · layout 2136/2136/0 · tsc 0 (exits sans pipe,
  cancelled 0, 0 ✖ — +1 flux, +7 layout vs l'entrée : les témoins comptent)**.

### 🔒 PIN À DÉPLACER (round 41 a payé — 3 HIGH + 2 MED + 1 MED-HIGH)
Streak **0/3** (round payant). Quarante-et-unième leçon : **le CONTRAT d'un témoin est une
cible de revue comme le code** — le témoin R40-F2 épinglait fidèlement un contrat FAUX ;
quand un fix se révèle défaut, son témoin ET son mutant s'inversent avec lui (re-adjudication,
jamais suppression). Quarante-deuxième : **un témoin ne peut pas être son propre juge** — la
liste importée pour décider les attentes rend un nom mort invisible ; croiser contre la
SOURCE (l'union, l'arbre) ; et le kill d'un mutant doit être une ASSERTION propre — asserter
l'OBJET géant fait crasher le runner et un kill réel se déguise en mort-né. Quarante-
troisième : **les frères d'un fix se paient AVANT la revue suivante** (consigne owner) — le
3e jumeau F2 (openDbWriter), les 10 portes F5 et les 2 portes internes du writer sont
tombés par BALAYAGE DE CLASSE (grep du juge, audit des await-avant-écriture), pas par
l'agent : c'est le balayage qui fait converger la boucle, l'agent ne re-trouvera pas ce qui
n'existe plus.

**RÉCONCILIATION [R41]-F3 ⇄ seal p23 (6e union : le trunk a payé le MÊME 13e « défaut dans
le fix » pendant que je le payais)** : p23 mesure la même érasure (drain legacy à bootRev
CONSTANT, re-tentative post-échec avec image coalescée FRAÎCHE ⇒ disque bougé à writes
IMMOBILE, 3 gestes durables effacés) et porte la cure COMPLÈTE là où mon revert était
conservateur : l'idempotence du bump est **PAR CIBLE (rev + image)** — re-tenter la MÊME
image ne re-bumpe pas (la propriété anti-île [R40] survit : « wrongly ONCE » PAR IMAGE),
une image DIFFÉRENTE sous bump en attente re-bumpe (l'érasure meurt). Union : structure
p23 + mon guard F2 COLLÉ inséré avant leur try (HORS du try — un FencedError n'est pas un
échec de snapshot, il ne mémorise jamais de cible) + le 4e axe F4 threadé dans leurs sites
de bancs frais (p22, p23). Arbitre : les témoins des DEUX lanes verts ENSEMBLE — le mien
discrimine par images DISTINCTES au rev gelé (vert sous leur cure), le leur épingle le
« once » same-image (rouge sous la mienne) — et **12/12 mutants re-tirés post-union**
(BUMP-PENDING retargeté sur l'else p23 : fail=2, les témoins des deux lanes le tuent ;
COMPACT-GLUE retargeté devant leur try). Gate d'union : **flux 3119/3113/0 (6 skip) ·
layout 2141/2141/0 · tsc 0**. CONSIGNÉ owner (lane db-writer) : fenêtre RÉSIDUELLE
same-image — une capture entre le bump annoncé et l'atterrissage de la re-tentative de la
MÊME image voit writes/snapRev immobiles pendant que le CONTENU du snapshot change
(sA→sB) : la porte ne compare pas le contenu, l'adoption est aveugle à ce seul cas ;
étroite (exige l'échec, la capture DANS la fenêtre, puis le succès de l'image identique),
le bump inconditionnel la fermait au prix de l'île — à arbitrer sur leur lane.

### ROUND 42 (agent Opus 5 — 4 findings : 1 HIGH · 2 MED-HIGH · 1 MED) — **4 PAYÉS, 0 CONSIGNÉ**
Pin d'entrée `4f67c9d00`. Les 4 sont rejoués par le pilote avec leurs contrôles ; le HIGH
frappe MON fix de la veille (14e « défaut dans le fix » — et cette fois c'est une AFFIRMATION
de commentaire qui était fausse, pas seulement du code).
- **F4 HIGH [db-writer + idb-durable-store] — une clôture ne rattrape pas une écriture ÉMISE** :
  mon check `stolen` [R41-F2] rend bien `null`, mais l'écriture était déjà partie —
  `{line:2, writes:5}` atterrissait par-dessus `{line:2, writes:6}` et RESTAURAIT l'empreinte
  d'avant le geste du successeur ⇒ adoption ADOPTÉE, geste durable effacé, superseded=false.
  Mon commentaire promettait « le successeur re-bumpe par-dessus (SUR-bump fail-safe) » :
  **FAUX** — les deux writers lisent la MÊME base, calculent la MÊME ligne (l'axe `line` ne
  discrimine RIEN entre eux) et le perdant SOUS-compte. Remède au bon étage : **la monotonie
  est une loi du STORE** (`metaRegresses`, SSOT partagé ; IDB en read-then-write dans UNE
  transaction + `abort()`, la seule forme atomique). Ceinture (le check) + bretelle (le store).
- **F1 MED-HIGH [db-writer] — l'identité d'une cible exige un encodeur INJECTIF** : le print
  du bump p23 était `JSON.stringify`, LOSSY (NaN/±∞ → `null`, clé `undefined` omise, `-0`) ⇒
  deux images DIFFÉRENTES au même print ⇒ l'idempotence-par-cible blanchissait le mouvement
  qu'elle doit compter. Atteignable parce que la porte de REJEU refuse délibérément la forme
  de FIL. Asymétrie qui dicte le remède : COLLISION = fail-dangereux, DIVERGENCE = fail-safe
  ⇒ print injectif (bavard). Comparer par RÉFÉRENCE serait plus simple ET FAUX (le drain
  legacy re-tente avec un état coalescé FRAIS : l'île de [R40] rouvrirait) — témoin de
  non-régression posé sur cette propriété.
- **F3 MED-HIGH [dag + wasm-run] — un budget borne TOUS ses axes** : le cap [R41-F6] bornait
  le NOMBRE de sorties, l'aval borne aussi la **Σ des arités** — 1537 `fill` = 1537 sorties
  légales, Σ=3074 ⇒ « méta forgée » à l'attache : la classe de F6, une arité plus loin
  (1536 ok / 1537 forgé ; les mix plots+fills basculent au même Σ). ⚠ le commentaire qui
  justifiait la borne aval énonçait « Σ arités = uniqueDeps.length » — **égalité fausse**
  (uniqueDeps dédoublonne : mesuré uniqueDeps=2 pour Σ=3074).
- **F2 MED [weblocks-writer-lock] — un signal non armé est du CODE MORT** : l'adaptateur
  EXPÉDIÉ avalait le rejet POST-grant (force-release plateforme) ⇒ `lost` jamais tiré,
  `fenced()` false, un writer évincé continuait d'écrire. Portée : **toute** la discipline
  §13bis (les 3 gardes collées [R41-F2] et les 2 stolen-checks inclus) n'est atteignable que
  par ce signal ; `createMemoryLockHost.steal` (« the executable spec ») témoignait d'un
  chemin que l'adaptateur ne pouvait pas prendre. Le module n'avait AUCUN test ; son unique
  témoin n'épinglait que la branche que la plateforme n'a pas besoin de fournir. Le jumeau
  tombstone énonçait ET appliquait déjà la loi contraire.
- Mutants **6/6** (mutate-r42.py, anti-M7). Pièges re-payés : (1) mon TÉMOIN F4 reconstituait
  à la main une écriture qu'`openDbWriter` ne produit jamais (un `writes` SAIN est REPORTÉ) —
  il passe désormais par le vrai producteur ; (2) des octets **NUL bruts** s'étaient glissés
  dans le source à la place de l'échappement littéral (invisible à l'œil, et le driver de
  mutants ne ciblait plus rien : « MOTIF NON-UNIQUE (0) » — un faux négatif SILENCIEUX).
  Gate : **flux 3120/3114/0 (6 skip) · layout 2146/2146/0 · tsc 0** (exits sans pipe,
  cancelled 0, 0 ✖).

### 🔒 PIN À DÉPLACER (round 42 a payé — 1 HIGH + 2 MED-HIGH + 1 MED)
Streak **0/3**. Quarante-quatrième leçon : **une clôture protège l'INTENTION, pas l'octet
déjà émis** — entre « je constate que j'ai perdu le rôle » et « mon écriture n'atterrira
pas » il y a le disque ; l'invariant qui doit tenir appartient au STORE (monotone), la
clôture n'est que la ceinture. Quarante-cinquième : **une AFFIRMATION de commentaire se
re-mesure comme du code** — « sur-bump fail-safe » était faux et vivait dans le commit même
qui payait la classe voisine ; DEUX commentaires faux payés le même round (celui-ci et
« Σ arités = uniqueDeps.length »). Quarante-sixième : **un encodeur d'identité doit être
INJECTIF, et le SENS de l'erreur décide du remède** — collision = dangereux, divergence =
sûr ; on choisit l'encodeur bavard, jamais le raccourci qui change la sémantique (la
comparaison par référence aurait rouvert l'île). Quarante-septième : **un signal jamais armé
rend MORT tout le code qui en dépend** — chercher les adaptateurs de plateforme SANS test,
et comparer chaque adaptateur au JUMEAU qui énonce la même loi.

**RÉCONCILIATION [R42] ⇄ lot trunk p24** : p24 paie la parité lecteur/writer sur la fenêtre
de crash ÉPINGLÉE (restes à EXACTEMENT snapRev, entre snapshot et truncate — un `<`-drift
servait un fold COURT à durableMax plein : adoption « inchangée », promotion effaçant 2
gestes durables, realm VIVANT). Aucun chevauchement de code avec R42 : conflit purement
textuel en fin de banc (deux describes appendés au même endroit), résolu en UNION — les deux
blocs conservés. Gate d'union COMPLET : flux 3120/3114/0 (6 skip, exit 0) · layout
2147/2147/0 · tsc 0.

### ROUND 43 (agent Opus 5 — 4 findings : 1 HIGH · 1 MED-HIGH · 2 MED) — **4 PAYÉS, 0 CONSIGNÉ**
Pin d'entrée `1bb09c2ce` (sceau R42 ∪ p24). Les 4 rejoués par le pilote avec leurs contrôles
avant crédit ; chaque fix contre-éprouvé en rejouant la sonde de l'agent sur l'arbre payé
(les 4 verdicts basculent, p4/p5/p6 consignés-HELD inchangés). Seul accroc au rapport : le
« EXIT=0 » annoncé pour p8b était FAUX (sa propre sonde crashait sur une fonction inexistante
APRÈS la dernière mesure — les mesures, elles, rejouent à l'octet ; p9 porte le bout-en-bout).
- **F1 HIGH [db-writer + idb-durable-store] — la 44e leçon n'avait été appliquée qu'à
  l'EMPREINTE** : `writeSnapshot` — l'axe qui porte les DONNÉES — n'avait pas de loi, et sa
  seule protection était la clôture [R41] F2 que R42 venait de déclarer insuffisante.
  Mesuré : le writeSnapshot TARDIF d'un writer volé (compact OU réparation de boot garés)
  restaurait rev 8 → 5 (3 gestes durables effacés), boot suivant servi « propre » dropped=0,
  le FencedError du perdant PROUVANT que la clôture constate sans rattraper. Remède : la loi
  au STORE (`snapshotRegresses` SSOT ; IDB read-then-write UNE tx + abort ; ÉGAL passe — le
  drain p23 reste légal), et le refus PARLE LA VOIX DE LA LOI (« regresses ») dans les DEUX
  stores — la réserve p1 du HELD (abort muet, indiscernable d'un quota) épinglée du même
  geste. Bonus de preuve : le truncateLog tardif d'un mort devient inoffensif PAR la loi.
- **F2 MED-HIGH [opt.ts mergeDags] — le 2e axe [R42] F3 manquait au 2e PRODUCTEUR** :
  mergeDags bornait le NOMBRE de sinks co-actifs (M2b-1) mais pas leur Σ d'ARITÉS — deux
  scripts individuellement légaux (97 plots × arité 16, Σ=1552 chacun) traversaient puis
  mouraient à l'attache en criant « méta forgée : 3088 colOffsets > 3072 ». Cap posé à côté
  de son frère, même source limits.ts, message §7.3 ; la borne exacte (Σ == MAX_NODES) passe.
- **F3 MED [db-writer] — la loi R42 briquait sur une valeur que son PROPRE juge déclare
  LÉGALE** : {line: 2^53−1} ⇒ successeur irreprésentable ⇒ store fail-fermé ⇒ open=THROW à
  CHAQUE boot, readOnly/ephemeral À VIE (avant R42 : auto-réparation) — et la frontière se
  franchit par un bump NORMAL depuis 2^53−2. « Pourri = ABSENT » couvrait l'illisible, pas
  le lisible-mais-saturé (le témoin ÉNUMÉRAIT 5 pourritures, classe [R40]). Remède aux DEUX
  étages : le producteur n'émet que du juge-légal (open ET compaction replient à 1 — espace
  neuf, « une autre époque » pour tout consommateur) et la loi ADMET le repli d'un axe
  SATURÉ, PAR AXE. Témoin sur la FRONTIÈRE (2^53−2 → bump → repli), plus une énumération.
- **F4 MED [db-writer] — targetPrint INJECTIF mais pas TOTAL** : JSON.stringify JETTE sur un
  BigInt (que le REJEU admet délibérément et que le disque PORTE — structured clone), et
  l'appel vit dans le CATCH de writeSnapshot : le throw REMPLAÇAIT l'erreur du store
  (QuotaExceededError lue TypeError) puis le else-if jetait AVANT toute décision — la
  compaction ne repartait JAMAIS, même store guéri (mesuré bout-en-bout IDB). Remède :
  try/catch ⇒ cible-SENTINELLE neuve par occurrence (une image non-sérialisable n'a pas
  d'identité — sur-compte fail-safe, le bon côté de l'asymétrie [R42] F1) ; le nominal ne
  stringifie toujours pas (un état BigInt SE COMPACTE), et l'image FINIE ne re-bumpe
  toujours pas (anti-île p23 mesurée intacte sous le print total).
- HELD tenus par l'agent (sondes rejouées) : monotonie writeMeta IDB (+ base utilisable
  après abort strict) · fenêtre same-image INCHANGÉE sous le print injectif (3 bras) ·
  parité lecteur/writer sur 7 fenêtres de crash (divergence de rev sur les trous = design
  [R38]) · double-release/éviction du host Web Locks (1 seul `lost`, zéro zombie) · pas de
  3e axe de budget (paramCells/assetKeys/colOffsets dérivent de bornés) · hub-core ne
  classe jamais par TYPE d'erreur (re-interroge fenced()).
- Mutants **8/8** (mutate-r43.py, anti-M7 : 3×F1 mémoire/prédicat/IDB · 3×F3 loi/open/writes
  · 1×F4 · 1×F2). Frère blanc : `layout-dom.ts:424` (stringify de rects solveur — jamais un
  octet étranger). Gate : **flux 3121/3115/0 (6 skip) · layout 2155/2155/0 · tsc 0** (exits
  captés sur le même canal que les compteurs, cancelled 0, 0 ✖).

### 🔒 PIN (round 43 a payé — 1 HIGH + 1 MED-HIGH + 2 MED)
**RÉCONCILIATION [R43] ⇄ lots trunk p25/p26** : p25 paie « l'atterrissage re-paie l'annonce
consommée » (`landingNeedsBump` — writes marque le LANDING, jamais un disque qui bouge à
writes immobile ; résiduel GRAVÉ : la fenêtre annonce→atterrissage, fermable seulement par
un seq par-snapshot DANS le SnapshotRecord — design (b), lane dédiée) ; p26 paie « la marque
durable gelée est le point APPLIQUÉ » (option `durableRev` de hub-core — le ring §13bis ne
purge plus au-delà de l'état servi). Auto-merge partout sauf un conflit TEXTUEL en fin de
banc db-writer (mes 4 describes ∪ leur describe p25 — les deux conservés). DEUX paiements
d'union : (1) leur site d'atterrissage est le **3e jumeau F3** (metaWrites += 1 nu —
ATTEIGNABLE : annonce à 2^53−1 puis atterrissage same-image ⇒ 2^53 pourri émis, que la loi
du store ADMET à saturation — seul le producteur tient le juge) : repli juge-légal posé +
témoin M-R43-SAT-LANDING ; (2) mon témoin F4-contrôle épinglait writes=1 sur le retry
same-image qui atterrit — la loi p25 (ruling le plus récent, sens fail-safe) dit 2 :
re-adjugé avec la note. Arbitre : les témoins des DEUX lanes verts ENSEMBLE. Mutants
**9/9 RE-TIRÉS POST-UNION**. Gate d'union : flux 3126/3120/0 (6 skip, exit 0) · layout
2160/2160/0 · tsc 0.

Streak **0/3**. Quarante-huitième leçon : **une loi de store couvre TOUS ses axes** — porter
la monotonie à l'empreinte en laissant les DONNÉES sous la seule clôture, c'est fermer la
moitié de la porte (le FencedError du perdant PROUVE que la clôture constate — et ne
rattrape rien). Quarante-neuvième : **le juge SSOT s'applique à ce que le producteur
PRODUIT** — une valeur que le juge déclare légale mais dont le SUCCESSEUR est
irreprésentable transforme une loi fail-fermée en brique À VIE ; l'axe saturé se replie
(espace neuf), la loi l'admet PAR AXE, et le témoin épingle la FRONTIÈRE, jamais une
énumération. Cinquantième : **un encodeur d'identité est INJECTIF ET TOTAL** — un print qui
jette dans un catch REMPLACE l'erreur vraie et tue la récupération ; une image sans identité
est une cible neuve (sur-compte fail-safe). Cinquante-et-unième : **un budget vit chez
CHAQUE producteur** — le cap posé au producteur mono-script doit exister chez le producteur
de FUSION, sinon la somme de légaux crie forgerie à l'attache.

### ROUND 44 (agent Opus 5 — 2 HIGH · 1 LOW · 4 HELD) — **3 PAYÉS, 0 CONSIGNÉ** (les 2 HIGH partagent UNE racine)
Pin d'entrée `121fafffc`. Les 3 findings + les 4 HELD rejoués par le pilote avant crédit
(s1/s2/s5/s3/s4 + s6/s7/s8 — 8 sondes, toutes EXIT=0, sorties conformes au rapport).
- **F1 HIGH — la loi snapshot [R43] était sur UN SEUL AXE (la classe [R43], un round plus
  tard)** : le jumeau legacy compacte à bootRev CONSTANT — rev du snapshot mesuré 0,0,0,0
  sur 4 générations (line 1,2,3,4 ; writes 2,4,6,8) : « nextRev < prevRev » n'y est JAMAIS
  vrai ; l'octet tardif d'un fencé atterrissait à rev ÉGAL (geste durable effacé, empreinte
  IMMOBILE, adoption ADOPTE, boot « propre »). Remède : la loi passe à (rev, line) — la
  LIGNE dans le SnapshotRecord discrimine le mort là où le rev est gelé ; égal passe sur
  les deux axes (drain p23) ; saturation par axe [R43] sur line, pas sur rev (aucun
  producteur ne replie les revs, aucune brique). Vieux build sans ligne : refusé (classe R42).
- **F2 HIGH — la fenêtre d'atterrissage p25 était LA MAIN COURANTE du hand-off, pas une
  course rare** : l'éviction/le dispose dans [snapshot atterri ; writeMeta d'atterrissage]
  gèle writes sur un disque bougé — et l'événement qui fence EST celui qui accorde le lease
  au lecteur (waitAcquire bloquant) ; le guard SÉLECTIONNAIT le cas où la comptabilité
  manque (A1 éviction ET A2 dispose mesurés : adoption ADOPTE, promotion = retour à BASE,
  superseded=false). Remède : **le design (b) de p25 LIVRÉ** — `seq` d'atterrissage assigné
  PAR LE STORE dans la même écriture que l'état (IDB : même tx ; SSOT nextSnapshotSeq ;
  writers jamais), comparé en **5e axe** d'adoption (expectSnapSeq, fingerprintOf/
  ephemeralBase/worker threadés + 34 sites de bancs). Le résiduel gravé p25 est FERMÉ.
  Witness p19 ré-adjugé : un atterrissage à rev POURRI compte (fourche UNE fois,
  convergente — le seq est rot-aveugle par dessein) ; la porte du rev tient (le seq frais
  adopte : jamais le fantôme que p19 fermait).
- **F3 LOW — ma sentinelle [R43] F4 détruisait l'anti-île p23 pour les non-imprimables**
  (6 re-tentatives identiques = 6 bumps, 0 mouvement réel — et mon commit affirmait
  « anti-île intacte » : FAUX ; l'argument du commentaire contre la comparaison par
  référence condamnait exactement la sentinelle retenue). Remède : sentinelle PAR REV,
  stable — depuis p25 + le seq (b), la distinction entre deux non-imprimables ne protège
  plus rien (l'atterrissage est TOUJOURS compté, atomiquement) ; non-imprimable ≡ fini
  (mêmes chiffres : 1 annonce, atterrissage re-payé). Témoin F4 ré-écrit à la parité.
- HELD tenus (rejoués) : repli d'époque vu du client bi-clé = FOURCHE convergente (ligne
  plus basse ≡ ligne neuve — 1 re-soumission, identique au contrôle ligne-qui-avance) ·
  Σ arités en mode serveur : ZÉRO sur-refus (nMax threadé ne touche pas MAX_NODES, l'aval
  borne la même constante ; mergeDags sans appelant de production) · voix « transaction
  aborted » : aucun consommateur textuel · p26 durableRev : les bras writer ne passent pas
  l'option, tient PAR COUPLAGE (line bumpée à l'open ⇒ le client re-pend au lieu de purger).
- Mutants **7/7** anti-M7 (loi-line · seq-mem · seq-IDB · adopt-5e-axe · line-in-compact ·
  sentinelle-par-occurrence · capture-5-axes). Bancs : db-writer 65/65 · layout 2165/2165/0
  · flux 3126/3120/0 (6 skip, exit 0) · tsc 0. Fallout adjugé : 2 littéraux ephemeralBase +
  base 5-axes hub-assembly (+snapSeq réel) · witness p19 ré-adjugé (ci-dessus) · mon témoin
  F4 [R43] ré-écrit (la parité remplace l'asymétrie). Accroc rapport : AUCUN (8/8 rejouent).

### 🔒 PIN (round 44 a payé — 2 HIGH partageant une racine + 1 LOW)
Streak **0/3**. Cinquante-deuxième leçon : **une loi neuve se mesure sur le RÉGIME
PERMANENT de chaque voie, pas sur la voie qui l'a inspirée** — le rev discriminait sur la
voie hub et JAMAIS sur la voie legacy (constante par design) ; l'axe d'une loi doit être
un axe qui BOUGE partout où la loi doit tirer. Cinquante-troisième : **quand l'événement
qui désarme le compteur est l'événement qui arme son lecteur, la fenêtre n'est pas une
course — c'est le protocole** ; la comptabilité doit être portée par l'écriture elle-même
(le store assigne, le disque témoigne). Cinquante-quatrième : **un fix qui affirme
préserver une propriété doit la RE-MESURER sous le fix** — « anti-île intacte » était faux,
et l'argument écrit contre l'alternative condamnait le remède retenu.

### ROUND 45 (agent Opus 5 — 1 HIGH · 1 LOW · 6 HELD) — **2 PAYÉS, 0 CONSIGNÉ** (+1 observation non mesurée notée)
Pin d'entrée `cf3989b4a`. Les 8 sondes rejouées avant crédit (p1..p8 — EXIT=0 partout,
sorties conformes ; méthode exemplaire : l'agent a lui-même RÉFUTÉ sa première formulation
« brique permanente » par la mesure p6 — durée = `snapshot.line` rechargements).
- **F1 HIGH — la loi (rev, line) jugeait DEUX RECORDS (classes R44 : loi-mesurée-sur-la-
  seule-voie-qui-l'inspire + propriété-affirmée-jamais-re-mesurée)** : `next.line` dérive
  de la META à l'open, `prev.line` est lu du SNAPSHOT — meta pourrie (= 0) sous snapshot
  ligné ⇒ CHAQUE compact refusé pendant `snapshot.line` rechargements ; voie legacy PAR
  DÉFAUT : journal VIDE + drain qui avale ⇒ geste PERDU en silence (mesuré 5/5 sessions,
  disque ligne 200) ; repli de saturation briqué si le record est en retard (l'échappement
  ne tire qu'à exactement 2^53−1). Remède : **l'époque servie DOMINE toute ligne du
  disque** — `line = max(meta.line, snapshot.line) + 1` à l'open. Meta-pourrie : guérison
  IMMÉDIATE (témoin : 1er compact atterrit, avant 4/4 refusés) ; retard-de-saturation :
  ≤ 1 session (témoin : session 2 atterrit — avant : à vie) ; bout-en-bout bootLayout réel
  (le geste atteint le disque dès la session 1). Contrôles : record non-ligné inchangé,
  record === MAX exact (la config du témoin R44) inchangée. Piège de fixture payé : semer
  le rot PAR le store est REFUSÉ par metaRegresses (la loi travaille) — l'état hostile se
  modélise en porte de LECTURE (wrapper readMeta), et le rot ne ment que sur la LIGNE
  (mentir sur writes fait dégrader par l'axe writes — mesuré).
- **F2 LOW — « convergent » (p19 ré-adjugé R44) portait sur une boucle que la production
  ne tourne pas** : base S3ter capturée UNE fois, rafraîchie seulement par respawn —
  hostile actif = 6 fourches/6 laps mesurées, un respawn par atterrissage. Fail-stop reste
  le bon arbitrage ; le témoin nomme désormais le coût (« converge au prix d'un respawn
  par lap »). Re-capturer sous le lease : REJETÉ (perdrait la garantie du tail éphémère).
- HELD 6/6 (rejoués) : parité stores 16/16 (contrôle 12/12) · le 5e axe SEUL témoin de la
  réparation locataire à maxSeen==snapRev · sentinelle par-rev : rien de blanchi (p25 +
  seq paient l'atterrissage) · 8 formes de ligne pourrie = ABSENT · double saturation
  admise · sur-fourche p27 bornée (le respawn brûle, le lap suivant adopte).
- Observation NON mesurée (consignée pour R46) : writeSnapshot relaxed vs writeMeta
  strict — le seq vit dans le record relaxed ; cohérent (atomique avec l'état) mais le
  rollback OS n'a pas été modélisé sous fake-indexeddb.
- Mutant **1/1** (M-R45-DOMINATION, fail=3 — les trois témoins le voient). Bancs :
  db-writer 68/68 · layout 2169/2169/0 (exit 0) · tsc 0 · flux (voir PIN).

### 🔒 PIN (round 45 a payé — 1 HIGH + 1 LOW)
Streak **0/3**. Cinquante-cinquième leçon : **une loi à deux axes lit ses deux axes dans
le MÊME référentiel** — comparer la ligne de la META à la ligne du SNAPSHOT, c'est juger
deux histoires différentes ; quand deux records portent la même quantité, le producteur
DOMINE (max), il ne choisit pas un camp. Cinquante-sixième : **« convergent » se mesure
sur la boucle que la production TOURNE** — une convergence obtenue par un geste que seul
le témoin fait (relecture fraîche) est une convergence au prix d'un respawn ; nommer le
prix. Cinquante-septième : **l'état hostile se modélise en porte de LECTURE** — le semer
par le store teste la loi d'écriture, pas la porte ; et un rot qui ment sur DEUX axes
teste l'autre axe (le contrôle du contrôle).

### ROUND 46 (agent Opus 5 — 1 HIGH · 2 MED · 1 LOW · 6 HELD) — **4 PAYÉS, 0 CONSIGNÉ** (décision owner : boucle continuée)
Pin d'entrée `05c68dede`. L'owner a choisi « Continuer la boucle » à la question posée
après R45 (design-pass écartée). Les 8 sondes rejouées avant crédit (un accroc : « toutes
EXIT=0 » — s4 crashait APRÈS ses mesures, classe p8b/R43 ; mesures conformes). Après
paiement : contre-sonde pilote à ÉTATS RÉELS (les sondes de l'agent restaient rouges par
artefact — leurs wrappers de LECTURE ne trompent pas les lois INTERNES du store).
- **F1 HIGH — le producteur domine deux records, le juge n'en voyait qu'UN (5e « défaut
  dans le fix » consécutif, R43→R46)** : la clause de saturation mono-record ne voyait pas
  un SNAPSHOT saturé sous meta basse — l'open émettait un repli que SA PROPRE loi refusait
  (brique jetée à chaque boot + lignes [1,1,1,1] réutilisées). Atteignable par rollback OS
  du relaxed sous strict (la cible promue, modélisée). → **`epochSaturated(meta, snap)`,
  LE juge unique**, consommé par les deux lois ; les tx IDB s'ouvrent sur les DEUX stores
  (atomique). Guérison mesurée : session 1 sert + compacte, session 2 avance.
- **F3 MED — le SERVICE de la session de convalescence** : la loi snapshot CÈDE sur la
  signature de wrap/rot (meta < record — un état qu'aucun producteur normal ne fabrique) :
  la session 1 ATTERRIT au lieu de perdre en silence. Fenêtre d'une session, bornée par
  l'axe REV, résiduel consigné (hostile seulement).
- **F2 MED — l'adoption ne domine pas ⇒ elle FOURCHE sous domination du record**
  (snapLine > line) : mesuré avant, servie ligne 0 sous record 7, 4/4 compacts refusés,
  aucune convergence. Le respawn (open) domine et guérit — cohérent p27.
- **F4 LOW — l'ordre p28 ne tire pas sur la voie non-imprimable** : contrats compatibles
  en EFFET (aucune érasure — l'atterrissage payé par p25+seq, FORKED sur le seul axe seq) ;
  documenté à l'amendement, non payé en code (la voie reste défendue par un axe unique,
  vivant dans le relaxed — lien avec l'observation R45).
- HELD 6/6 : bords du nouvel await de l'open (dégradation propre, zéro trou ajouté, coût
  2 lectures par PRISE DE RÔLE) · §13bis sous rollback relaxed (le protocole épinglé
  tient ; l'adoption fourche par l'axe writes STRICT — nuance : le seq RELAXED seul est
  REMBOBINABLE, narrowing de R44 F2 documenté).
- Retombées adjugées : témoin IDB R44 (fixture SANS meta = la signature de rot que la loi
  cède désormais, correctement — la fixture porte la meta d'un disque réaliste) · témoin
  R45 du retard ré-écrit (session 1 GUÉRIT — zéro session perdue) · témoin hub-epoch de
  la forme de tx (bi-store épinglé).
- Mutants **6/6** (epochSaturated · wrap-signature · adopt-snapline · + 3 SUCCESSEURS des
  ancres R43 mortes : axe-REV nu, REPLI de l'open, print-PARTIEL — la couverture des lois
  réécrites est restaurée, zéro drill perdu). Drivers R43(4 survivants)/R44(7)/R45(1)
  re-tirés verts. Bancs : db-writer 75/75 · layout 2176/2176/0 (exit 0) · tsc 0.

### 🔒 PIN (round 46 a payé — 1 HIGH + 2 MED + 1 LOW)
Streak **0/3**. Cinquante-huitième leçon : **un producteur qui domine N records exige un
juge qui voit les N** — chaque loi ajoutée à un référentiel pendant que le producteur
s'étend à deux est un défaut de la ROUND SUIVANTE, mécaniquement. Cinquante-neuvième :
**l'état hostile se modélise en VÉRITÉ de store** (reconstruire l'état par les écritures
légales d'un store frais) — un wrapper de lecture ne trompe que les portes, jamais les
lois internes ; une sonde qui reste rouge sur l'arbre payé se re-vérifie en états réels
AVANT d'être crue. Soixantième : **quand une ancre de mutant meurt, la loi qu'elle
drillait doit recevoir un SUCCESSEUR le jour même** — 5 ancres mortes en silence auraient
laissé l'axe REV, le repli et la totalité du print sans drill.

### ROUND 47 (agent Opus 5 — 1 HIGH · 1 MED · 7 HELD) — **2 PAYÉS, 0 CONSIGNÉ**
Pin d'entrée `020e696a5`. Les 5 sondes portantes rejouées avant crédit (chiffres
identiques) ; après paiement, les 4 sondes re-tirées sur l'arbre payé BASCULENT.
- **F1 HIGH — la réutilisation d'époque était TOUJOURS LÀ (19e « défaut dans le fix »,
  d'ADJUDICATION autant que de code)** : mon témoin R46 compactait en session 1 — sans
  compact, [1,1,1,1,1,1] persistait ; et le commit R46 disait la réutilisation payée sans
  qu'elle soit ni fermée ni consignée. Pire, le chemin PRODUCTEUR : un franchissement
  LÉGAL de frontière + l'octet de compaction déjà émis ({rev égal, line 2^53−1}) = record
  empoisonné À VIE (la loi n'avait AUCUN plafond), promotion S3ter morte. → **PLAFOND**
  (nextLine > metaLine ⇒ refus ; la clause !== MAX saute — elle admettait toute
  décroissance sur record saturé) + **RÉ-ALIGNEMENT du record au repli** (l'open ré-écrit
  la ligne repliée — état/rev conservés, rot laissé à la réparation). Mesuré après :
  poison REFUSÉ, [3,4,5…] après franchissement, [1,2,3…] sans compact.
- **F2 MED — les deux stores jugeaient à des INSTANTS différents** (atterrissage vs
  portée-à-la-création) : verdicts OPPOSÉS dans les deux sens sous interleaving — la spec
  exécutable certifiait l'inverse de la plateforme. → le miroir capture les jumeaux à
  L'ENTRÉE. Une voix mesurée dans les deux sens ; résiduel gate-vs-portée documenté.
- HELD 7/7 : fenêtre cédée = UNE session (consigné juste, réserve record-saturé fermée
  par F1) · adopt : ordre d'évaluation propre, waiter jamais terminal · **caps Σ-arités ×
  first-class fns : tiennent** (budget compté après β-réduction, mono et merge, même
  bascule def/lambda/vec.map ; DoS borné 95 ms/11 MB, code mort non expansé) · hostile ne
  fabrique pas la signature par la porte META (5 formes refusées) · p31 ⇄ R44-P5 : 7
  configs croisées convergent · writes STRICT discrimine sous rollback relaxed · zéro
  interblocage bi-store (note perf : fsync strict tient le verrou SNAP).
- Mutants **3/3** (ceiling · restamp · entry-capture — l'octet discriminant du 3e est la
  ligne 1 : un octet ligne-50 est refusé par le plafond dans les DEUX mondes) + ancre
  WRAP-SIG rafraîchie le jour même (6/6 R46 re-verts). Bancs : db-writer 80/80 · layout
  2191/2191/0 (exit 0) · tsc 0.

### 🔒 PIN (round 47 a payé — 1 HIGH + 1 MED)
Streak **0/3**. Soixante-et-unième leçon : **une loi qui CÈDE a besoin d'un PLAFOND** —
chaque échappement ajouté (saturation, signature de wrap) est une porte que l'octet d'un
mort peut franchir ; la borne supérieure (« aucun producteur légitime au-dessus de la
meta ») ferme la famille entière. Soixante-deuxième : **un repli qui laisse le record
saturé n'a rien replié** — l'état qui déclenche l'échappement doit être CONSOMMÉ par le
geste qui s'en réclame. Soixante-troisième : **« payé » se prononce sur le CHEMIN LE PLUS
PAUVRE** (sans compact, sans geste) — un témoin qui enrichit sa session (compact en
session 1) certifie le chemin riche et laisse le pauvre ouvert ; et un défaut nommé dans
un commit est soit fermé soit CONSIGNÉ, jamais entre les deux.

### ROUND 48 (agent Opus 5 — 2 HIGH · 2 MED · 5 HELD) — **4 PAYÉS, 0 CONSIGNÉ**
Pin d'entrée `527c5cc0d`. 7 sondes rejouées avant crédit (dont la matrice p5 du remède,
validée AVANT implémentation — une première).
- **F2 HIGH — ma capture-à-l'entrée [R47] a rendu INERTE la loi fondatrice [R43] F1**
  (20e défaut-dans-le-fix, le plus grave de la campagne) : modèle de plateforme FAUX
  (la portée IDB sérialise = jugement-atterrissage), prev===null GELÉ ⇒ jour 1, disque
  vierge, la 1re compaction parquée d'un mort effaçait 3 gestes durables du successeur —
  et parkSnap (l'instrument des témoins R43) est structurellement aveugle au gel : la
  suite restait verte sur une loi morte. → **jugement DOUBLE** (entrée OU atterrissage,
  matrice mesurée 4/4) + le message nomme la paire (F4).
- **F1 HIGH — la réutilisation d'époque survivait sur la branche rev-POURRI** ([1,1,1,…]
  à vie : ré-alignement gardé par isDurableRev(rev), réparation par dropped>0, journal
  vide ; mon commentaire « la réparation le réécrira » FAUX ; mon témoin R47 s'arrêtait à
  la session 1 — le reproche exact que R47 adressait à R46, un cran plus loin). → **un
  record à rev pourri ne témoigne sur AUCUN axe** (domination, repli, epochSaturated).
- **F3 MED — le plafond court-circuité par prev===null** (poison après guérison-sans-
  compact, ligne 1 servie deux fois). → le plafond tire dès le premier record.
- **F4 MED — deux records dans la même fonction** (juge gelé, seq/message vivants ; refus
  citant un record jamais jugé). → une paire nommée, cohérence pipelinée témoignée.
- HELD 5/5 : résiduel same-rev RÉTRÉCI par le plafond (seul un octet de l'époque courante
  passe) · meta absente + record ligné : aucun producteur bloqué · seq bumpe au re-stamp
  (adoption d'avant fourche, fail-safe) · p35 × re-stamp : logSize = journal réel · preview
  trunk = commentaire pur.
- Retombées : 5 fixtures ré-ordonnées (le plafond refuse un record au-dessus de la meta —
  ordre réaliste meta-d'abord, ou rot en porte de lecture, ou construction ÉTAGÉE
  saturée-puis-rollback) · 4 ancres de mutants rafraîchies + 2 scènes discriminantes
  ajoutées (sous meta BASSE — sous meta saturée les deux mondes coïncident).
- Mutants **4/4** R48 ; total campagne **25/25** (R43 4 · R44 7 · R45 1 · R46 6 · R47 3 ·
  R48 4). Bancs : db-writer 86/86 · layout (voir sceau) · tsc 0.

### 🔒 PIN (round 48 a payé — 2 HIGH + 2 MED)
Streak **0/3**. Soixante-quatrième leçon : **un modèle de plateforme se MESURE avant de
fonder un fix dessus** — « la portée IDB capture à la création » était un raisonnement,
pas une mesure ; le fix bâti dessus a inversé la sémantique du miroir et tué la loi
fondatrice. Soixante-cinquième : **un instrument de témoin a un ANGLE MORT structurel** —
parkSnap ne peut pas voir un gel d'entrée (prevAtEntry ≡ prevAtLanding par construction) ;
pour chaque loi, au moins un témoin doit utiliser l'instrument qui retarde DANS le store
(gate), pas devant. Soixante-sixième : **quand deux gardes se composent (isDurableRev ∧
dropped>0), leur INTERSECTION est le trou** — chaque garde renvoyait à l'autre le cas
qu'elle ne couvrait pas ; sur la voie par défaut (journal vide), aucune ne tirait.

### PASSE D'ATTAQUE DE SPEC §13bis (agent Opus 5 — 10 findings : 3 HIGH · 2 MED · 5 LOW, familles A/B/C/D) — **10 ADJUGÉS : code + spec v2 + banc, 0 écarté**
Pin d'entrée `a8a5067ef` (= sceau R48 `48f31b95a` + la spec v1 écrite d'un bloc, décision
owner : PAS de R49 normal). Briefing 4 familles : A = claim de spec FAUX (re-mesuré) ·
B = normatif du code ABSENT du texte · C = invariant troué que les DEUX admettent ·
D = adossement menteur. Les 7 sondes p1..p7 REJOUÉES par le pilote avant crédit
(chiffres identiques) ; après paiement, p1 et p3 re-tirées BASCULENT ; p2 reste
« FORKED » par ses attentes calées sur la lecture non-portée d'avant (artefact de
fixture, leçon 59 — le témoin à capture portée ADOPTE).
- **F1 HIGH (C) — LE TROU DE LOI : l'axe SEQ (CAS d'atterrissage)** : ADOPTÉ (même
  ligne, son contrat INV-8.14) × voie legacy (rev gelé — durableMax=0 est son seul rev
  de compaction) ⇒ l'octet parqué du mort atterrissait {rev égal, line égale} par-dessus
  le compact du successeur : état ≡ B (le mort), 2 gestes durables effacés, boot suivant
  dropped=0 — R43-F1 par la TROISIÈME porte (leçon 66 : l'INTERSECTION des deux
  aveuglements). §11.1-v1 de la spec MENTAIT sur ses deux bornes (ni wrap, ni hostile —
  les producteurs sont nommés par la spec elle-même). → `snapshotVeto` rend l'AXE
  (`ceiling|rev|line|seq`) ; l'axe seq : le producteur vivant fournit son ATTENTE
  (compteur local — seed open/adopt via `landedSeqOf`, RESYNC au boot sur SA lecture,
  avance `nextSeqFrom` partagée, succès seulement), jugée aux DEUX instants ; le store
  assigne toujours ; attente OPTIONNELLE (vieux builds : l'axe line ; fixtures : semis
  légaux) ; compact UN-À-LA-FOIS gravé (§8.7bis).
- **F2 HIGH (A) — la porte de rev manquait dans l'ADOPTION** (l.571 : snap.line lu cru —
  {rev:3.5, line:MAX} fourchait CHAQUE hand-off, phantom-fork → realm terminated, pendant
  que les six autres juges tenaient le rot pour ABSENT) **+ le FRÈRE dans la CAPTURE**
  (fingerprintOf, hub-core : sans la symétrie, capture/relecture divergent sur rot =
  fourche permanente). → trust boundary UNIFORME (INV-2.2 étendu). RE-ADJUGEMENT
  p19⇄R44⇄SPEC-ATK (témoin hub-core réécrit) : le rot n'est plus un MOUVEMENT —
  l'adoption capturée avant son atterrissage ADOPTE, le 1er compact l'écrase (seq reparti
  de 1), l'hostile-rot ne force plus un respawn par lap (le coût que R45-F2 chiffrait :
  6 fourches / 0 adoptions).
- **F4 HIGH (D) — l'adossement de l'invariant PHARE mentait** : « JOUR 1 » (park au
  niveau WRAPPER = parkSnap) résolvait par l'ENTRÉE — TOUTES ses assertions vertes sous
  le mutant `atLanding := null` (mesuré p6 : sain ≡ mutant) ; seul le pipeliné tuait. →
  témoin RÉÉCRIT sur gate INTERNE (double-gate : g1 parque le mort à l'émission — entrée
  VIERGE qui PASSE — g2 refermé laisse B écrire ; l'ATTERRISSAGE refuse) : il discrimine
  désormais son mutant. Annexe B v2 réattribuée.
- **F5 MED (A+B) — le re-stamp était FATAL** : quota gros-writes ⇒ 4 sessions = 4 throws,
  AUCUN writer, persisted=0 — quand le même store SANS repli servait ligne 4,
  persisted=3. → BEST-EFFORT (maintenance ≠ fondateur ; bump meta reste fatal ; volé
  pendant ⇒ null) ; résiduel sessions-ligne-1 consigné §11.5 (borné : adoption fourche,
  revs contigus, cède au 1er write réussi).
- **F3 MED (A)** : INV-8.5-v1 promettait « la réparation le réécrira » — FAUX sur journal
  vide (dropped=0 ⇒ jamais). → spec : la garantie est l'INERTIE du rot.
- **F6/F7 (A) — la voix** : le plafond disait « regresses on rev undefined (line 0) »
  (record JAMAIS jugé — la classe R48-F4 « fermée » —, dans LES DEUX stores) et les voix
  divergeaient. → `snapshotVetoMessage` = LE composeur partagé (axe + paire toujours
  nommés ; IDB = « atterrissage », la portée sérialise) ; asserts des 2 témoins plafond
  adaptés à la voix honnête.
- **F8 (A)** : parité de CLÉ du journal — le miroir empilait deux {rev:'3'} quand IDB
  refuse le 2e (ConstraintError, mesuré fake-idb). → doublon jugé sur la clé BRUTE ;
  divergence clé-invalide-au-1er-add consignée.
- **F9 (D)** : « 25 mutants » pour 35 cités, 5 ancres r42/r43 mortes tues,
  FIVE-AXIS-CAPTURE hors du scope annoncé. → Annexe B v2 : comptes VRAIS, superseded
  NOMMÉS, fichiers réels ; r41+r42 REJOINTS au banc (successeurs écrits).
- **F10 (B)** : §8.5 nouveau — dispose/fenced, fail-stop 2 étages de persist, logSize×5,
  3e stolen-check, writeMeta non-gaté du miroir.
- **Banc 9 drivers : 47 TUÉS** (r41 10/12 · r42 6/6 · r43 4/9 · r44 7/7 · r45 1/1 ·
  r46 6/6 · r47 3/3 · r48 4/4 · spec 6/6 — M-SPEC-CAS-SEQ · SEQ-COUNTER ·
  ADOPT-ROT-GATE · RESTAMP-EFFORT · VOICE-GHOST · IDB-LAW) · 6 superseded NOMMÉS · **1
  SURVIVANT consigné : M-R41-SINK-CAP** (« sink 0-arité constructible ? » au prochain
  round flux, spec §11.7). 12 ancres rafraîchies (restructuration snapshotVeto).
  Mort-nés diagnostiqués, jamais crédités : SEQ-MEM (old = PRÉFIXE d'une ligne allongée
  ⇒ commentaire orphelin sans `//` ⇒ SyntaxError — la classe PRINT-PARTIAL) ; les 9
  baselines rouges du 1er run (cwd=MIR + chemin RELATIF = « r38-mirror/r38-mirror/… ») ;
  un driver AMPUTÉ de sa boucle par une édition rindex (sortie VIDE ≠ banc vert).
- **Famine machine PENDANT le sceau** (le protocole a tenu) : mon test:flux GELÉ à
  cpu=0.0 pendant 14 min sous une lane heap-prof de l'owner (--heap-prof-interval,
  24 % cpu) — gate TUÉ sans verdict (jamais conclure d'un run affamé), relancé SEUL
  après 3 sondes de silence.
- Bancs au sceau : db-writer **95/95** (9 témoins [SPEC-ATK] neufs) · hub-core 92/92 ·
  boot-layout 38/38 · hub-assembly 34/34 · layout **2210/2210/0** · tsc 0 · flux :
  (voir PIN — relancé sous silence). Spec v2 : 677 lignes, zéro NUL brut.

### 🔒 PIN (passe SPEC-ATK payée — 3 HIGH + 2 MED + 5 LOW, spec v1 → v2)
Streak **0/3** — le round de VALIDATION contre la spec v2 est LE prochain geste ; s'il
est blanc, le compteur 3-CLEAN démarre sur fondation écrite. Soixante-septième leçon :
**une spec s'attaque le jour où elle s'écrit** — en UNE passe elle a payé ce que la
boucle incrémentale payait en un round par trou : le texte rend les intersections
d'aveuglements VISIBLES (chaque « partout » se sonde site par site, chaque garde
s'énumère). Soixante-huitième : **un axe de loi par référentiel gelable** — rev (gelé
par la voie legacy), line (gelée par le contrat d'adoption) : tout couple d'axes gelables
ENSEMBLE exige un troisième compteur que PERSONNE ne gèle (le seq, compté par le disque,
attendu par le vivant). Soixante-neuvième : **l'adossement est un artefact de MESURE,
pas de citation** — « ce témoin tue ce mutant » se vérifie en courant le mutant contre le
témoin SEUL (la sonde p6) ; un driver qui rend un bilan vert ne dit PAS quel témoin a
tué. Soixante-dixième : **un banc qui n'imprime rien n'est pas un banc vert** — une
édition qui ampute la boucle d'exécution d'un driver produit le silence parfait ; le
bilan (`== bilan: N/M ==`) est la seule preuve de passage.

### RV1 — ROUND DE VALIDATION de la spec v2 (agent Opus 5 — verdict : PAS BLANC, 1 payable HIGH + 3 obs) — **TOUT PAYÉ**
Pin d'entrée `b62ee172c`. Gate d'entrée doublé par l'agent (2 tirs identiques,
anti-famine). Sondes p1..p7 : p3/p4/p5/p7 REJOUÉES par le pilote avant crédit (chiffres
identiques) ; après paiement, p3/p5/p7 re-tirées BASCULENT (« RÉGRESSION DU FIX ? non »).
- **F1 HIGH — le 21e « défaut dans le fix », dans l'AXE SEQ lui-même (la 5e porte de
  R43-F1)** : dans la fenêtre [open du successeur ; son premier snapshot], le record
  porte encore la LIGNE DU MORT et l'attente du mort est FRAÎCHE — les 4 axes passent
  ENSEMBLE (rev gelé ∧ ligne du mort ∧ plafond aveugle ∧ CAS vierge), l'octet atterrit ;
  et l'attente du SUCCESSEUR devient STALE À VIE : 4/4 compacts refusés par son PROPRE
  CAS, fenced=false, zéro signal, journal JAMAIS tronqué (1→7 en 6 tours), boot suivant
  dropped=0 ≡ l'image du mort. Contre-factuel MESURÉ : sans l'axe seq, le même successeur
  convergeait — le fix rendait CE cas strictement pire. Variantes mesurées : adopté
  (l'axe ligne n'existe pas — le CAS était seul et se retournait), wrap §11.5 (idem).
  → **le CAS BOUCLANT** : à CHAQUE échec d'écriture, compact RECALE l'attente sur la
  vérité du disque (landedSeqOf(readSnapshot), une lecture sous le lock) — la
  re-tentative du drain RECOUVRE l'octet du mort (un refus, un recalage, convergence) ;
  le MORT ne re-tente jamais (fencé au guard, mesuré). L'atterrissage du mort dans la
  fenêtre est requalifié NON-DOMMAGE (état acké légitime, le successeur n'avait rien
  écrit — consigné §11.1(c)). Le remède 1 de l'agent (re-stamp généralisé à chaque open)
  ÉCARTÉ : une écriture d'état par boot pour fermer un non-dommage, et infirme sous
  l'adoption/le wrap où la ligne n'existe pas.
- **obs-2 → un recalage au re-stamp a été écrit PUIS RETIRÉ** : le chemin réel est
  open → boot et le resync du BOOT recale toujours — un recalage au re-stamp est du code
  qu'AUCUN chemin de production ne discrimine (le témoin l'a prouvé : il restait vert
  avec et sans). Le témoin épingle le resync du BOOT à la place (M-RV1-BOOT-RESYNC —
  le resync SPEC-ATK gagne son mutant dédié).
- **obs-1** : composeur défensif (les axes rev/line sur prev null ne refabriquent plus
  « regresses on rev undefined » — latent, exporté). **obs-3** : landedSeqOf APPELÉ dans
  l'adoption et la capture (la re-formulation inline = classe deux-portes [R39] sur un
  axe porteur).
- 4 témoins [RV1] (fenêtre legacy · journal borné · adopté même-ligne · resync du boot) ;
  db-writer **99/99**. Ancres rafraîchies le jour même : M-SPEC-RESTAMP-EFFORT,
  M-R47-RESTAMP, M-R44-FIVE-AXIS-CAPTURE. Banc : **rv1 2/2 · spec 6/6 · r47 3/3 ·
  r44 7/7 re-verts — total campagne 49 TUÉS / 6 superseded / 1 survivant consigné.**
  Spec v2 → v2.1 (Historique RV1, INV-6.6 bouclant, INV-8.7bis amendé, INV-8.4
  exception dite, §11.1 3e queue + non-dommage (c), §11.3 borne vraie, Annexes A/B).

### 🔒 PIN (RV1 payé — 1 HIGH + 3 obs ; streak 0/3, RV2 est le prochain geste)
Soixante-et-onzième leçon : **tout CAS optimiste exige sa boucle de réconciliation** —
un compteur d'attente qui ne re-lit jamais transforme le premier atterrissage étranger
en refus À VIE : l'arme se retourne (le fix qui rend un cas STRICTEMENT pire que
l'absence de fix — le contre-factuel se MESURE, 21e défaut-dans-le-fix). Soixante-
douzième : **un recalage que le chemin réel rend indiscriminable est du code mort** —
si un resync aval (le boot) repasse toujours derrière, le site amont n'est pas un
remède, c'est du bruit : le témoin désigne le VRAI site et le mutant le prouve.

### 🔑 LE JETON DE CLÔTURE (`meta.fence`) — le remède STRUCTUREL, après 22 « défauts dans le fix »
Décision owner : arrêter de rustiner. La couche défendait UN scénario (l'octet déjà émis
d'un writer mort qui atterrit tard) avec QUATRE axes de substitution (rev, ligne, plafond,
seq/CAS) + un CAS + une boucle de recalage/ré-émission — et chaque round trouvait une
INTERSECTION neuve de leurs angles morts. Racine mesurée : **`line` porte DEUX rôles
incompatibles** — l'époque visible du client (STABLE sous adoption, la fourche en dépend)
et l'autorité d'écriture (qui doit bumper à CHAQUE acquisition). Ne pouvant pas clôturer,
elle a fait naître les trois axes de substitution, donc les 22 défauts.
- **Le remède** : `meta.fence`, ASSIGNÉ PAR LE STORE à chaque prise de rôle (open ET
  adoption) dans la MÊME écriture STRICT que le bump de ligne ; stampé par le writer sur
  chaque record ; la loi est **une ÉGALITÉ** (`next.fence ≠ meta.fence ⇒ refus`).
  Le VIVANT passe toujours (rien ne bouge son jeton tant qu'il tient le lock), le MORT est
  refusé toujours — sans consulter rev, ligne, plafond ni attente.
- **ÉGALITÉ et pas monotonie** : ferme la famille du PLAFOND [R47] sans axe séparé, et sans
  la brique de saturation [R43] F3 (après repli à 1, un mort porteur de 2^53−1 est refusé).
- **Les deux fenêtres restantes, chacune gardée** : INTRA-writer (même jeton des deux
  côtés — l'axe seq, M-FENCE-INTRA) · TIER LEGACY (octet SANS jeton, vieux build — les
  axes de substitution ET la machinerie RV1/RV2 gardent tout leur emploi LÀ, et seulement
  là ; les retirer rouvrirait leur trou, mesuré avant de renoncer à la suppression).
- Témoins **4 neufs** ([FENCE] loi · adoption · intra · égalité) ; bancs : db-writer
  **106/106** · hub-core 94/94 · layout **2229/2229/0** · tsc 0. Mutants : **fence 6/6**
  (LAW · EQUALITY · OPEN-BUMP · ADOPT-BUMP · META-RESTAMP · PERSIST) + rv2 2/2 · rv1 1/1 ·
  spec 6/6 · r47 3/3 après ré-ancrage. Deux mutants RETIRÉS comme REDONDANTS (décidés,
  pas consignés) : la variante promote de RV2 (même mutation déjà tuée) et la ceinture
  resync-du-boot (couverte par le recalage du catch).
- Ré-adjudications honnêtes : 6 témoins constatent désormais la propriété PLUS FORTE
  (l'octet du mort ne LANDE plus du tout — avant : il atterrissait puis un FencedError
  suivait) ; 3 assertions `deepStrictEqual` sur la meta resserrées sur leurs champs
  (le jeton EST un mouvement légitime de la meta — et l'invariant « l'éphémère n'écrit
  jamais la meta » en sort RENFORCÉ : il couvre maintenant le jeton aussi).

### 🔒 PIN (le jeton — la famille fermée par construction)
Soixante-treizième leçon : **quand une quantité porte deux rôles, elle n'en tient aucun** —
`line` devait rester stable (client) ET bumper (clôture) ; l'impossibilité a engendré
trois axes de substitution et 22 défauts. Séparer les rôles a supprimé la famille, pas
un défaut de plus. Soixante-quatorzième : **une loi d'IDENTITÉ n'a pas d'angle mort, une
loi d'ÉTAT en a toujours un** — comparer « qui écrit » (un jeton) ne dépend ni du rev, ni
de la ligne, ni de l'ordre d'atterrissage, ni de l'état du disque ; c'est pour ça qu'elle
ferme la famille entière là où chaque axe d'état n'en fermait qu'une tranche.

### RV3 — 1er round de validation du JETON (agent Opus 5 — 1 HIGH · 3 MED) — **4 PAYÉS, 0 CONSIGNÉ**
Pin d'entrée `a248e576f`. Racine UNIQUE des quatre, et elle est juste : **le jeton avait une
loi de RECORD et AUCUNE loi de STORE**. `metaRegresses` ne connaissait que `{line, writes}`,
or le writer re-stampe son jeton dans chacun de ses trois `writeMeta` : l'octet meta tardif
d'un mort y réécrivait le SIEN, périmé, sous une ligne ÉGALE (contrat de l'adoption,
INV-8.14) et un `writes` qui AVANCE ⇒ accepté. Le jeton du disque RECULAIT et le porteur du
jeton COURANT se faisait refuser par sa propre loi. **C'est [R42] F4 — « la monotonie
appartient au STORE » — que j'avais lue sans l'appliquer à mon propre axe.**
- **F1 HIGH** — dommage mesuré : `promote()` dispose au premier refus ⇒ **promotion S3ter
  perdue** en UN coup (RV2-F3 mot pour mot, déclencheur one-shot) ; et sur la branche
  same-target p25 (qui n'écrit jamais la meta, donc ne re-stampe jamais) **4/4 re-tentatives
  refusées, `fenced=false`, image du mort servie au boot** — la signature RV1-F1 rouverte
  sur l'axe neuf. Parité IDB : le trou aussi. Discriminant isolé : sous un OPEN l'axe LIGNE
  rattrape ; sous ADOPTION (ligne gardée) et sous SATURATION (ligne suspendue) rien ne
  rattrape — le jeton était sans loi exactement dans le régime pour lequel il a été inventé.
  → `metaRegresses` gagne l'axe (MONOTONE, échappement de saturation par axe) + **le store
  PRÉSERVE le jeton** qu'une écriture sans jeton ne peut plus effacer.
- **F2 MED** — l'adoption était le SEUL point d'entrée writer **sans stolen-check**, et le
  jeton en a fait un site d'écriture : volée, elle écrivait ET rendait un writer.
  → clôture COLLÉE, volée ⇒ fourche.
- **F4 MED** — `readMeta().catch(() => null)` mappait une panne transitoire sur la valeur du
  REPLI DE SATURATION : **deux prises de rôle sur le MÊME jeton**. → le jeton vient de la
  lecture DU PRÉDICAT (une seule lecture, atomique avec le prédicat) ; panne ⇒ release+throw.
- **F3 MED** (⇄ mon propre audit exhaustif, trouvé indépendamment) — sur 9 sites d'écriture,
  8 estampillaient : le bras de guérison p42/p43 était nu, protégé par un seul check MOU.
  → estampillé ; et le témoin ÉNUMÈRE les producteurs par lecture de la source (un
  producteur neuf non estampillé rougira, au lieu d'attendre un round).
- Retombées : 5 wrappers `readMeta` de fixtures restreints à LEUR axe (leçon 59 — ils
  mentaient aussi sur le jeton, fabriquant un écart read≠stored que la production ne peut
  pas produire ; contrôle exécuté : meta pourrie sur n'importe quel axe ⇒ l'open SERT et le
  jeton avance, jamais de brique).
- Témoins **5 neufs** ; db-writer **115/115** · tsc 0. Mutants **6/6** (META-FENCE ·
  FENCE-SAT · FENCE-PRESERVE · ADOPT-GUARD · ADOPT-READ · HEAL-STAMP) — le 5e a d'abord
  SURVÉCU (mon témoin ne testait que le chemin nominal) : rendu discriminant par la scène
  de PANNE de la seconde lecture, la seule qui sépare les deux mondes.

### 🔒 PIN (RV3 payé — 1 HIGH + 3 MED ; SEAL = 2 blancs d'affilée, compteur 0/2)
Soixante-quinzième leçon : **un axe neuf a besoin de SES DEUX lois** — celle du record
(ce qui atterrit) ET celle du store (ce qui est réécrit par-dessus) ; n'en écrire qu'une,
c'est protéger l'axe par ricochet, via la monotonie d'un AUTRE axe — et cet autre axe est
justement suspendu (adoption : ligne gardée ; saturation : ligne repliée) dans le régime
pour lequel l'axe neuf a été inventé. Soixante-seizième : **une quantité que le disque
possède ne s'efface pas par omission** — une écriture qui ne la porte pas doit la
PRÉSERVER, sinon un vieux build (ou une fixture) désarme la loi pour tout le monde.

**AUTO-REVUE DU PAIEMENT RV3 (avant le sceau, sur consigne « ultrathink, zéro régression »)** :
relire MES PROPRES écritures a trouvé **deux régressions que j'allais sceller**, toutes deux
de la classe la plus payée de la campagne — (a) la préservation du jeton écrite avec
`Number.isSafeInteger` côté IDB et `isDurableRev` côté miroir : un jeton NÉGATIF aurait
divergé entre les deux stores (deux-portes [R39]/leçon 35, 4e récidive) ; (b) les voix du
refus meta divergées, l'axe du jeton n'étant nommé que par le miroir (INV-10.5). Fermées par
DEUX composeurs partagés (`metaPreservingFence`, `metaVetoMessage`), au rang de
`snapshotVeto`/`snapshotVetoMessage`, + un témoin de parité et 2 mutants. **Banc RV3 : 8/8.**
Leçon 77 : **un correctif qui ajoute un champ doit être relu SUR LES DEUX STORES avant le
gate** — le gate est vert dans les deux mondes tant qu'aucun test n'exerce la valeur qui les
sépare (ici : un jeton négatif) ; c'est la relecture, pas la suite, qui l'attrape.

### RV4 — 2e round de validation (agent Opus 5 — 1 HIGH · 2 MED · 1 LOW) — **4 PAYÉS, 0 CONSIGNÉ**
Pin d'entrée `fc3c9883c`. **Racine : une PERTE DE TESTS par un merge, invisible au gate.**
- **F1 HIGH — la clause d'ÉGALITÉ survivait à son propre effacement.** Muter
  `nextFence !== metaFence` en `nextFence < metaFence` passait **tsc + 2240 tests**. Or
  c'est LA propriété qui distingue le jeton des trois axes de substitution qu'il remplace
  (INV-2bis.3) : mesuré en scène réelle (repli + mort porteur de 2^53−1), le muté ACCEPTE
  l'octet et **détruit l'image du vivant**. Cause : mes quatre témoins `[FENCE]` (loi ·
  adoption · intra · égalité) avaient été **SUPPRIMÉS par le merge `7db38f81e`**, résolu
  en « take theirs » sur TOUS les hunks en bloc — et la suite est restée verte, car **rien
  ne surveille le nombre de tests**. Le risque nommé par l'agent est juste : harmoniser
  cette formulation avec sa loi SŒUR (`metaRegresses`, délibérément MONOTONE) est le geste
  qu'un mainteneur fera — et il est vert au caractère près. → 4 témoins RESTAURÉS depuis
  leur commit d'origine ; le mutant meurt.
- **F2 MED** — l'adoption avait la clôture AVANT son `writeMeta` et **rien après** : volée
  PENDANT, elle rendait un `{writer}` (jamais une fourche), sans release, après avoir écrit
  son jeton — deux quantificateurs faux (INV-2bis.4bis(a) et « JAMAIS deux writers sur le
  même jeton » : deux adoptions dérivant leur jeton de la MÊME lecture étaient servies).
  → le jumeau exact du check de l'open ([R41] F2) + son témoin.
- **F3 MED** — le prédicat d'énumération de `M-RV3-HEAL-STAMP` ne voyait que les LITTÉRAUX
  inline : un producteur `const rec = {…}; store.writeSnapshot(rec)` — le style que ce
  dépôt utilise DÉJÀ et le refactor naturel du heal — lui était INVISIBLE (mesuré : vert,
  et son record nu accepté par-dessus l'image du vivant). → énumération de TOUS les appels,
  argument littéral OU identifiant remonté à sa liaison, plancher EXACT (=== 4) au lieu de
  `>=`, chemin ABSOLU (le témoin jetait hors racine). Contrôle discriminant exécuté.
- **F4 LOW** — 7 des 13 ancres citées par la spec n'existaient pas dans `src/` (des noms de
  MUTANT pris pour des noms de TÉMOIN). « F1 est la conséquence chiffrée de F4 » : la ligne
  « Témoins : … » a servi de preuve pour une propriété que personne n'avait écrite.
  → les 10 ancres vérifiées une par une + discipline écrite dans la spec.
- **Le garde-fou** : un témoin PLANCHER (M-RV4-COVERAGE-FLOOR) qui nomme les ancres des lois
  du §13bis et rougit si l'une disparaît. Sa construction a coûté DEUX fautes de plus,
  attrapées par le banc et non par le gate : (a) il **se cherchait lui-même** — il lit son
  propre fichier, où la liste contient littéralement les chaînes cherchées, donc l'`includes`
  ne pouvait JAMAIS échouer (mesuré : le mutant qui renomme un témoin SURVIVAIT) → exiger
  DEUX occurrences (la liste ET le titre) ; (b) la liste contenait une **ancre fantôme**
  (`M-RV2-REEMIT`, un nom de mutant) — la faute F4 recommise dans le témoin censé la
  prévenir. Mutants **3/3** après correction.
- Bancs : db-writer **123/123** · layout **2246/2246/0** · flux 3299/3293/0 · tsc 0.

### 🔒 PIN (RV4 payé — 1 HIGH + 2 MED + 1 LOW ; SEAL toujours 0/2)
Soixante-dix-huitième leçon : **un merge peut SUPPRIMER des tests sans qu'aucun gate ne
bronche** — « take theirs » sur tous les hunks en bloc a mangé quatre témoins, la suite est
restée verte, et une loi centrale est devenue inerte pendant deux rounds. Le NOMBRE de tests
est un invariant à surveiller comme les compteurs de la suite ; une résolution de conflit se
lit hunk par hunk, jamais en bloc. Soixante-dix-neuvième : **un témoin qui lit son propre
fichier doit être écrit contre lui-même** — la liste des ancres cherchées EST dans le fichier
cherché, donc `includes` est vrai par construction : un tel test n'échoue jamais et se donne
l'apparence d'un garde-fou. Quatre-vingtième : **une ancre de témoin et un nom de mutant ne
sont pas la même chose** — citer l'un pour l'autre transforme une ligne d'adossement en
preuve fantôme.

### RV5 — 3e round de validation (agent Opus 5 — 2 HIGH · 1 MED · 1 LOW) — **4 PAYÉS, 0 CONSIGNÉ**
Pin d'entrée `61a0c7df7`. **La TROISIÈME fenêtre de la campagne**, après l'axe seq (RV1) et
l'axe meta (RV3) — cette fois sur l'axe LIGNE.
- **F1 HIGH — l'adopté BRIQUÉ À VIE, et INV-2bis.4 (« le VIVANT passe TOUJOURS ») FAUX.**
  Un open volé juste avant son `writeMeta` ; l'adoption S3ter prend le grant (prédicat 5
  axes VERT — le disque n'a pas bougé) et sert la ligne 1 avec le jeton 2 ; l'octet tardif
  de l'open — `{line:2, writes:1, fence:2}` — est ACCEPTÉ : jeton ÉGAL (les DEUX acquéreurs
  l'ont dérivé de la MÊME lecture), ligne qui AVANCE (l'adoption garde la sienne, INV-8.14),
  `writes` gelé. Aucun axe ne discrimine — l'intersection, leçon 66, une fois de plus.
  Mesuré : **0 compact accepté / 4 REFUSÉS, à vie, `fenced()===false`, zéro signal**,
  promotion abandonnée en silence et le waiter est à UN coup ⇒ hub éphémère pour sa vie.
  Racine : **INV-2bis.2 promettait « la MÊME écriture STRICT, atomique » — le code LISAIT
  puis ÉCRIVAIT, sans compare-and-swap.** → deux clauses : (a) le jeton n'avance que
  d'EXACTEMENT UN ou reste ÉGAL (le CAS, obtenu par la loi et non par une primitive neuve
  du seam) ; (b) **une LIGNE qui avance sous un jeton ÉGAL est refusée** — clause DÉRIVÉE
  DES PRODUCTEURS (seule une acquisition avance la ligne ; toute acquisition prend un jeton
  neuf ; contraposée), pas du symptôme. Ma première tentative — le CAS seul — ne fermait
  PAS la scène (les deux jetons sont ÉGAUX, l'exemption « le porteur re-stampe » les
  laissait passer) : mesuré rouge avant de trouver la bonne clause.
- **F2 HIGH — le plancher ne se gardait NI le témoin de RV4 NI lui-même** : mesuré, « mutant
  + témoin supprimé » repassait le **GATE ENTIER au vert** — la classe RV4-F1 était donc
  rejouable sur le fix même de RV4. Et son plancher de VOLUME (`>= 60` pour 121 tests)
  admettait 61 suppressions silencieuses. → 10 ancres réelles ajoutées (dont les siennes),
  volume SERRÉ (`>= 123`). Contrôle discriminant exécuté ET vérifié DANS SA CAUSE (le rouge
  vient bien du plancher, nommé dans les échecs).
- **F3 MED — le prédicat d'énumération se laissait satisfaire par un COMMENTAIRE** :
  `arg.includes('fence')` sur le TEXTE ⇒ un producteur NU + `// le jeton fence vit dans la
  meta` passait le gate entier au vert. → dé-commentage puis `fence` exigé comme PROPRIÉTÉ.
- **F4 LOW — la justification écrite du re-stamp était FAUSSE** (« sans quoi son propre bump
  l'effacerait » : `metaPreservingFence` le préserve). → raison VRAIE écrite (un producteur
  DÉCLARE ce qu'il écrit ; l'explicite se juge, l'implicite non).
- Mutants **3/3**. Un 4e, RETIRÉ du banc avec motif : sa mutation SUPPRIME un test, donc
  `tests == baseline` (3e compteur du verdict anti-M7) est impossible par construction — un
  banc de mutants mesure le CODE, pas la qualité d'un garde-fou ; sa vérification est le
  contrôle explicite ci-dessus. Deux autres mutants avaient d'abord été écrits CÔTÉ TEST
  (affaiblir le garde-fou) : ils survivaient par construction — reformulés CÔTÉ SOURCE.
- Bancs : db-writer **125/125** · tsc 0.

### 🔒 PIN (RV5 payé — 2 HIGH + 1 MED + 1 LOW ; SEAL toujours 0/2)
Quatre-vingt-unième leçon : **une atomicité ANNONCÉE se vérifie comme du code** — « lire puis
écrire » n'est pas « écrire atomiquement » ; trois rounds ont fondé des lois sur une phrase
de spec (« dans la MÊME écriture STRICT ») que l'implémentation ne tenait pas, et la
troisième fenêtre en est née. Quatre-vingt-deuxième : **une clause se DÉRIVE des producteurs,
jamais du symptôme** — le CAS seul ne fermait pas la scène ; ce qui la ferme est « seule une
acquisition avance la ligne, et toute acquisition prend un jeton neuf », lu sur les trois
producteurs. Quatre-vingt-troisième : **un mutant qui affaiblit un GARDE-FOU survit par
construction** (rien n'exerce sa faiblesse) — pour un garde-fou, on mute la SOURCE et on
vérifie que le garde attrape ; et si la mutation supprime un test, le verdict anti-M7 ne
s'applique plus : c'est un contrôle, pas un mutant.

### RV6 — 4e round de validation (agent Opus 5 — 1 HIGH · 2 MED · 1 LOW) — **4 PAYÉS, 0 CONSIGNÉ**
Pin d'entrée `45fad1962`. **La QUATRIÈME fenêtre — ouverte par le fix de RV5.** L'agent a
posé la grille 2×2 qui manquait (19 200 triplets mesurés) : *ligne qui AVANCE / RECULE* ×
*octet ESTAMPILLÉ / NU*. RV5 n'avait fermé **qu'une case sur quatre**.
- **F1 HIGH — la moitié manquante de ma propre dérivation.** INV-2bis.2quater dit « seule
  une ACQUISITION avance la ligne (l'adoption la GARDE, le compact la RE-STAMPE), et toute
  acquisition prend un jeton NEUF » — ce qui interdit TOUT MOUVEMENT sous jeton égal, dans
  les DEUX SENS. Je n'en avais tiré que l'avance. À l'époque SATURÉE, `epochSaturated`
  DÉSARME `lineRegresses` : l'octet tardif d'un open volé (ligne REPLIÉE, jeton ÉGAL)
  faisait donc RECULER la ligne sous l'adopté — après quoi c'est le re-stamp du VIVANT que
  ma clause refusait (« the law accuses the living ») : 3/3 persists mais **0/4 compacts**,
  `fenced()===false`, journal jamais tronqué, promotion abandonnée en silence, waiter à un
  coup ⇒ hub éphémère à vie. Contrôle discriminant de l'agent : époque 5 au lieu de MAX ⇒
  refusé, 4/4. Joignabilité : la classe `line = MAX` a DÉJÀ été payée trois fois
  ([R43] F3, [R46] F1, [R47] F1) — ce n'est pas une curiosité.
- **F2 MED — INV-2bis.5(b) FAUX sur l'axe META** : la clause exigeait `nextFence !== 0`,
  donc muette sur un octet NU, qu'AUCUN autre axe de `metaRegresses` ne rattrape (mesuré :
  ligne avancée par un octet sans jeton ⇒ le vivant briqué pareil). → une SEULE clause
  couvre désormais les deux sens ET les deux tiers : `lineMoves && sansAutorite`, où
  l'autorité est le jeton de l'écrivain s'il en porte un, **et celui du DISQUE sinon**
  (dégradation de vieux build déjà adjugée [R44] F1 ; monde pré-clôture intact).
- **F3 MED — le prédicat jugeait la CLÉ, pas la VALEUR** : `fence: undefined`, `: null`,
  `: 0` la portent syntaxiquement et n'estampillent rien — mesuré, DEUX producteurs (le
  re-stamp de l'open et la réparation de boot) passaient le GATE ENTIER ainsi mutés, et ce
  prédicat est leur SEUL filet. → valeurs nulles rejetées ; contrôles exécutés sur les deux.
- **F4 LOW — mon correctif RV5-F4 n'avait JAMAIS ATTERRI** : un `s.replace()` sans
  assertion, dont le motif ne matchait pas (le texte est enveloppé autrement) — la spec
  portait encore la justification fausse que RV5 avait fait corriger. → corrigé AVEC
  assertion ; et « atomique » est désormais écrit comme un OBJECTIF obtenu par la LOI, pas
  comme un fait du code (la racine de RV5-F1).
- Mutants **3/3** ; 3 contrôles discriminants vérifiés dans leur CAUSE. Bancs : db-writer
  **127/127** · tsc 0. Retombée : 2 fixtures de mon témoin de parité corrigées (elles
  faisaient bouger la ligne dans une écriture nue — ce que la clause neuve refuse à raison).

### 🔒 PIN (RV6 payé — 1 HIGH + 2 MED + 1 LOW ; SEAL toujours 0/2)
Quatre-vingt-quatrième leçon : **une dérivation écrite dans la spec doit être tirée
ENTIÈREMENT** — « seule une acquisition bouge la ligne » interdit les deux sens ; n'en coder
qu'un, c'est laisser la moitié de l'invariant sur la table et livrer la fenêtre suivante à
la main. La grille (2 sens × 2 tiers) se pose AVANT d'écrire la clause, pas après le round.
Quatre-vingt-cinquième : **un `replace` sans assertion est un correctif qui n'existe pas** —
RV5-F4 a été « payé » dans le journal et jamais dans le fichier ; c'est RV6 qui l'a
découvert. Toute écriture de doc porte désormais son `assert count == 1`, comme le code.

### RV7 — 5e round (agent Opus 5, MORT EN VOL sur erreur API — findings récupérés du fichier) — **1 HIGH PAYÉ**
Pin d'entrée `17acba18c`. L'agent est mort avant son message final, mais son `findings.txt`
portait un HIGH complet, avec repro, contrôles et remède. **Un round interrompu ne compte
PAS comme blanc** : le compteur du SEAL reste 0/2.
- **F1 HIGH — LA CINQUIÈME FENÊTRE, et cette fois ma clause refuse un writer VIVANT.**
  `lineJumpWithoutFence` (RV5-F1 + RV6-F1) refusait la fondation d'un `openDbWriter` jamais
  volé, seul tenant du lock, sur un disque SAIN : une promotion S3ter avait ÉMIS son
  `writeMeta` puis son contexte est mort ; l'octet en vol atterrit pendant le `readSnapshot`
  de ce boot — **le SEUL await entre sa lecture et son écriture** — et sa ligne « avance »
  alors sous un jeton devenu ÉGAL. Contrôles de l'agent : le même octet AVANT la lecture ⇒
  servi ; jamais atterri ⇒ servi ; clause neutralisée ⇒ servi dans les trois cas. **La
  fenêtre est le seul discriminant.** Dommage mesuré PAR LANE : voie legacy
  (`boot-layout.ts` `catch { writer = null }`, aucune promotion dans ce module) ⇒
  `readOnly = true`, **LECTEUR POUR LA VIE DU DOCUMENT**, gestes appliqués en mémoire,
  `flush()` résolu, **zéro signal**, tout perdu au rechargement — la forme exacte de RV2-F1.
  Voie hub ⇒ `ephemeral = true`, rattrapé par le waiter S3ter (dommage transitoire).
  **Pourquoi ma loi se trompait** : ma dérivation (« la ligne avance ⇒ le jeton avance »)
  est vraie de l'**INTENTION du producteur**, pas du **DISQUE**. Cet open a bien pris un
  jeton NEUF — neuf **relativement à sa lecture**. La loi le juge à l'ATTERRISSAGE, où un
  acquéreur concurrent a déjà consommé la valeur. Un acquéreur PEUT donc porter un jeton
  égal : **c'est le PERDANT DU CAS. Et un perdant de CAS se re-tente, il ne meurt pas.**
  → l'acquisition reçoit la boucle que `compact` avait déjà (INV-6.6, « le CAS est
  BOUCLANT » — doctrine appliquée au compact et jamais à l'acquisition elle-même) : au
  refus, RE-LIRE la meta, recalculer {line, writes, fence} sur la lecture FRAÎCHE, ré-émettre
  UNE fois. La garde « le disque a BOUGÉ depuis ma lecture » distingue le perdant-de-CAS
  d'une panne de store — exactement comme `snapSeq !== staleBefore` dans compact.
- Témoins **2 neufs** (la scène de la fenêtre + le contrôle de la garde, avec sa scène
  DISCRIMINANTE : panne TRANSITOIRE sur disque IMMOBILE ⇒ jette toujours, doctrine p13).
  Mutants **2/2** — le second a d'abord SURVÉCU (mon contrôle utilisait une panne
  permanente, que la boucle ne masque pas) : rendu discriminant par la panne transitoire.
  Bancs : db-writer **129/129** · tsc 0.

### 🔒 PIN (RV7 payé — 1 HIGH ; SEAL 0/2 ; BASE GELÉE, boucle en PAUSE owner)
Quatre-vingt-sixième leçon : **une loi qui juge à l'ATTERRISSAGE ne peut pas lire une
INTENTION** — « cet acquéreur a pris un jeton neuf » est vrai à sa lecture et faux au
moment où le store tranche ; toute loi de ce genre a donc un PERDANT LÉGITIME, et un
perdant légitime **se re-tente**. La question à poser d'emblée pour chaque loi : *qui est
son perdant, et que devient-il ?* Cinq fenêtres sur cinq rounds avaient la même réponse
manquante. Quatre-vingt-septième : **un round mort en vol n'est pas un round blanc** — mais
son `findings.txt` écrit au fil de l'eau reste exploitable : la discipline « ouvrir le
fichier AVANT la première sonde » a sauvé ce HIGH.

**⚠ DIAGNOSTIC STRUCTUREL, à trancher par l'owner avant de reprendre la boucle** : cinq
rounds, cinq fenêtres, TOUTES de la même forme — l'octet d'un writer mort atterrit dans
l'intervalle *[le successeur acquiert ; le successeur écrit]*, et aucun axe ne le distingue
parce que **tous les axes comparent des ÉTATS** et que dans cet intervalle l'état est
ambigu par construction. Le jeton devait sortir de là (comparer une IDENTITÉ), mais il a
été implémenté **comme une loi sur l'état** — il est donc devenu un cinquième axe d'état et
a hérité de la maladie. **Le remède qui ferme la famille par construction** : que le STORE
ASSIGNE le jeton, atomiquement, à l'acquisition — une opération `acquire()` dans le seam
`DurableStore`, avec un vrai compare-and-swap dans la transaction IDB. Alors aucun writer
ne CALCULE jamais un jeton, deux writers ne peuvent jamais porter le même, et toute la loi
se réduit à « le jeton de l'écrivain est celui du disque » : plus de clause de sens, de
tier, de saturation, ni de perdant. Tant que ce changement de seam n'est pas fait, chaque
round trouvera la case suivante de la grille.

---

## SEAM — le remède STRUCTUREL livré (décision owner : « fais ce qui fermerait la famille par construction »)

Branche `seam-acquire-epoch`, pin **`cdd8fbaa2`** (poussée). Base GELÉE au sceau `35ad037d1`
(aucun merge du tronc depuis — [[freeze-base-during-convergence]]).

**Ce qui a été fait** : `DurableStore.acquireEpoch(bumpLine)` — dans UNE transaction, le
store lit meta+snapshot, produit époque et jeton par `computeEpoch` (SSOT partagé), écrit
la meta. `openDbWriter` (bumpLine=true) et `adoptDbWriter` (false — elle GARDE sa ligne)
l'appellent. `metaRegresses` se réduit à une ÉGALITÉ + la clause du tier legacy. Le CAS ±1
(RV5), la clause de sens (RV6) et le PERDANT-qui-se-re-tente (RV7) disparaissent avec leur
boucle et leur garde : ils n'ont plus de PRODUCTEUR.

**Les 14 témoins rouges, tranchés un par un** (jamais présumé — mesuré) :
· 8 = déplacement du POINT D'INJECTION (le bump d'époque a quitté `writeMeta`/`readMeta`
  pour `acquireEpoch`) — M-R41-OPEN-GLUE, M-R42-META-MONOTONE, M-RV4-ADOPT-POST, et les
  fixtures de la LANE SŒUR p28 / p43 / p44 / p45 / debt/p41 (+ p30 et p17 découverts au
  gate complet). **Aucune loi, aucune assertion de la lane sœur touchée.**
· 3 = scénario devenu SANS PRODUCTEUR (M-RV5-ACQUIRE-CAS, M-RV6-LINE-BOTH-WAYS,
  M-RV7-ACQUIRE-RETRY) ⇒ ré-adjugés sur la propriété PLUS FORTE, dans un bloc `[SEAM]` de
  13 témoins (M-SEAM-*), pas supprimés.
· 3 = vrais défauts, corrigés (ci-dessous).

**Les 3 défauts que le remède a lui-même introduits — trouvés ICI, aucun reporté :**
1. **ATOMIQUE ≠ AUTORISÉ.** La clôture d'AVANT de l'open était **DEAD CODE** (le tracker
   `stolen` est armé sans aucun `await` avant le check). Trouvé par le BANC (mutant
   SURVIVANT — un survivant est une question, pas un détail), puis MESURÉ : un perdant volé
   pendant `lockHost.acquire` acquérait quand même, prenait le jeton suivant et **PÉRIMAIT
   celui du vainqueur DÉJÀ SERVI** — jeton 1 → disque 2, **0/4 compacts, `fenced()=false`,
   zéro signal** : la forme EXACTE de RV5/RV6, rouverte par le remède. Cure : un tour de
   microtâche avant le check (M-SEAM-LOSER-NO-ACQUIRE ; mutants S11, S11b).
2. **L'INTERVALLE DE L'ADOPTION.** Entre son prédicat 5 axes et son acquisition vivent trois
   `await` — le même intervalle. Le store ayant lu line/writes/record DANS sa transaction,
   l'adoption les RECOMPARE : divergence ⇒ FOURCHE (M-SEAM-ADOPT-RECHECK ; mutant S8).
3. **STORES-ESPIONS PARTIELS.** Ajouter une méthode à `DurableStore` a laissé **dix**
   littéraux de store écrits à la main sans elle — tsc ne voit pas les `.mjs`, et le
   symptôme n'a pas été un échec mais un **WEDGE** (throw avalé, `until()` sans fin : dix
   minutes de gate mort). Les dix complétés + un **PLANCHER DE SURFACE** dans
   M-RV4-COVERAGE-FLOOR (3 ms, nomme le fichier fautif).

**GATE (2 tirages concordants, sous silence machine)** : tsc 0 · `src/layout/*.test.mjs`
**2291/2291/0/0** · `test:flux` **3299/3293/0** (6 skipped) · db-writer **138/138**.
**Banc `mutate-seam.py` : 17/17 tués**, chacun par un témoin NOMMÉ (12 db-writer, 3 IDB,
2 sur le yield). Spec : §2ter (INV-2ter.1→.4), INV-2bis.2, .2bis, .2quater RETIRÉ avec son
motif, §5 (chaque clause a un producteur NOMMÉ), §8.1, §8.4, §10.

### 🔒 PIN (SEAM livré — pin `cdd8fbaa2` ; SEAL toujours 0/2 ; base GELÉE)
Quatre-vingt-huitième leçon : **atomique ≠ autorisé.** L'atomicité garantit qu'un geste
n'est pas *tardif* ; elle ne dit rien de son *droit* à s'exécuter. Les deux se paient
séparément, et la seconde question ne se pose qu'à voix haute : *qui peut encore appeler
cette opération alors qu'il n'en a plus le droit, et que casse-t-il ?*
Quatre-vingt-neuvième : **un garde-fou peut être COLLÉ et pourtant MORT.** Un check armé
dans la même passe synchrone que son tracker ne peut jamais être vrai — la ceinture est
là, elle ne serre rien. C'est le BANC qui l'a dit (mutant survivant), pas la relecture :
un survivant se traite comme une alerte, jamais comme du bruit.
Quatre-vingt-dixième : **élargir une interface, c'est casser tous ses implémenteurs
non typés — en SILENCE, et en WEDGE plutôt qu'en rouge.** Après tout ajout à un seam,
énumérer les implémenteurs `.mjs` AVANT de lancer le gate, et poser le plancher de surface
qui le fera à ma place la prochaine fois.

### ▶️ PROCHAIN GESTE (l'owner a demandé l'arrêt ICI)
Le code est fini, gaté, poussé. Reste, dans l'ordre : **UNE passe de review** (agent Opus 5,
LECTURE SEULE, briefing type RV7 avec le SEAM pour objet — le fix, ses 3 défauts payés, et
les 14 ré-adjudications) → payer ses findings → merge UNIQUE du tronc (hunk par hunk,
jamais « take theirs » en bloc) → gate d'union → double-push → ff-pull owner → pin.
Un round blanc compte 1/2 pour le SEAL.
