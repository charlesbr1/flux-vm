# BENCH — baselines des instruments Slice I (pré-O4b) — machine M4

**Machine : Apple M4 (4 P + 6 E), recalibration 2026-07-10.** Les baselines de l'ancienne
machine (mergé-16 ≈ 348, ancre 0.20) restent lisibles dans l'historique git de ce fichier ;
les RATIOS et PRIORITÉS y étaient annoncés machine-indépendants — confirmé ici sur pièces
(ratio mergé/Σ 0.81 vs 0.80 ; scaling plat ; priorités É4 identiques en tête de liste).

## 0. Protocole (recalibré M4 — redesign de la validité de run)

Double run process-frais par instrument. **Validité d'un run** :
1. **ancre f64.add DÉBUT ∈ [0.060, 0.100]** (réf. 0.080 ns = médiane sur 25 sondes
   process-fraîches ; ±25 % — **RECALIBRÉE POST-O4b, 2026-07-10 soir**). ⚠ L'ancre est
   un DIFFÉRENTIEL de payloads flux (chaîne 72 adds − chaîne 24 adds) : tout changement
   d'émission qui touche sa FORME la recalibre. O4b/stepRange a mis les 72 adds chaînés
   dans UNE frame de boucle (~91 locals vivants) ⇒ coût marginal de l'add ×2 par
   pression regalloc V8 — PROUVÉ pré/post dos-à-dos au même instant machine saine :
   worktree pré-O4b (989f95d03) 0.039/0.034/0.040, arbre O4b 0.090/0.095/0.074 ;
   capture 25 sondes post-O4b UNIMODALE 0.071..0.099, médiane 0.080. (Signal utile à
   la gate d'escalade P4.1 : un genou de locals apparaît quelque part entre ~64 —
   mergé-24, plat — et ~91 locals ; les modules RÉELS cappent à 49-64.) L'ancienne
   calibration (réf. 0.051, bande [0.038, 0.064], distribution bimodale P ≈ 0.051 /
   E ≈ 0.26) reste lisible dans l'historique git — le mode E-core et le vieillissement
   intra-process restent vrais.
2. **drift payload fin de run ≤ 3 %** (mergé : re-run frais du mergé-16 vs palier ;
   rtaxis : re-run du plus gros spot stdErrorBands-runtime). C'est LE détecteur de
   pollution intra-run — il gate sur la métrique de décision elle-même.

**L'ancre FIN ne gate plus (différence machine mesurée, pas un choix)** : sur M4 l'ancre
chaîne-différentielle VIEILLIT intra-process — ~0.045 frais → ~0.108 en fin de bench
(reproductible ±3 % sur 10 runs), settle 2.5 s AGGRAVE (~0.24), gc() sans effet : état
d'ordonnancement durable post-burn (migration/démotion du thread après travail soutenu),
pas des threads de fond. Le PAYLOAD est lui IMMUNE : merged16 231–236 (±1 %) sur 11 runs
pendant que les ancres variaient ×3 — l'ancre vieillie ne prédit pas la validité du
payload, une bande absolue de fin serait en plus dépendante du workload de l'instrument.
Elle reste imprimée en diagnostic. (Ancienne machine : fresh≈aged≈0.23, le problème
n'existait pas.)

**Caveat M4 — attracteur bimodal par micro-module** : les spots des plus petits modules
(ema/smma pack ~40 instrs) tombent par process sur l'un de DEUX attracteurs stables
(~2.7 ou ~5.7 ns/barre — placement/tiering V8, médiane-de-9 stable dans le process,
bascule entre process). Conséquence : **les taxes < ~2 ns ne sont pas résolues sur cette
machine** (ema affiche une « taxe négative » −2.2/−3.2 : artefact) ; les grosses taxes
(aroon, stdErrorBands, wma, kama) sont solides et se reproduisent à ±0.5 ns.

N = 50 000 barres, médiane de 9 runs (+2 warmup). Outils : `scripts/flux-merged-bench.mjs`,
`scripts/flux-runtime-axis-bench.mjs`, `scripts/flux-tiering-telemetry.mjs`.

**Sonde d'ancre légère : `scripts/flux-anchor-probe.mjs`** (exit 0 = en bande) — l'ancre
SEULE, sans payload (~1-2 s). Sur machine partagée/chargée, sonder AVEC ELLE jusqu'au
retour en bande avant de payer un run complet : sonder avec le bench (--quick compris)
re-brûle la machine et entretient l'état post-burn (vécu 2026-07-10). ⚠ Si la sonde
reste durablement hors bande sur machine CALME : suspecter un changement d'ÉMISSION
(la forme du payload de l'ancre) avant un changement de machine — comparer dos-à-dos
avec un worktree ancien (vécu O4b : 17 min de « post-burn » qui étaient en fait la
nouvelle forme d'émission).

## 0bis. BASELINES POST-O4b (2026-07-10 soir — machine dédiée, bande recalibrée [0.060, 0.100])

**LA certification de la tranche O4b** (double-run valide : ancres 0.079/0.086, drifts
1.05 %/0.24 %) :

| métrique | run 1 | run 2 | pré-O4b | lecture |
|---|---|---|---|---|
| **mergé-16 ns/barre** | **190.6** | **190.0** | 233 ± 1 % | **−18.5 %** (−43 ns/barre) |
| Σ spots mono | 245.8 | 244.6 | 285-288 | −14 % |
| ratio mergé/Σ | 0.776 | 0.777 | 0.81 | l'inline par-nœud coûte un peu de co-résidence, le net gagne |
| Δstores (no-store) | ≈ 0 | ≈ 0 | 0.5-4 | idem M4 |

Courbe de scaling (ns/barre/script — X = locals du corps de plage) : 15.7 (4 scripts,
60 locals) → 12.5 (8, 96) → 10.7 (12, 137) → 11.9 (16, 163) → **10.8 (24-méga, 215
locals)**. **PAS DE GENOU à 215 locals** — la crainte regalloc P4.1 ne se matérialise
pas sur les modules réels (le signal du chain-72 de l'ancre est un artefact de forme
synthétique : N locals f64 TOUS vivants en chaîne ; les kernels réels ont des durées de
vie courtes, coalescées par O3). Module ×1.44 octets (budget ×1.9 ✓) ; compile mergé-16
150 ms vs 79.5 pré-É2 (+89 % — au-dessus du « +25-30 % » énoncé au budget owner GO ;
l'esprit de la décision [compile = édition/chargement] tient, le chiffre exact est
consigné ICI. ⚠ la croyance « la gate reste la dominante UX » de cette paraphrase est
RÉFUTÉE par le breakdown §4 : c'est l'ÉMISSION binaryen qui domine, 90-93 %).

Axe runtime (post-É4, run valide 0.078/drift 1.06 %) : **taxes rt−const ≈ 0 partout**
(ema −0.21 [était +1.31], stdev −0.02 [+0.88], wma −0.30, sma −0.10, boll +0.08 ;
résidus aroon +1.32, stderr +0.73) — « closed packs = runtime par défaut » est
effectivement GRATUIT (décision owner, effective).

Spots certifiés vs pré-O4b : ema 2.46 (6.6), sma 2.85 (8.6), bollinger 5.52 (15),
wma 11.15 (14), stdErrorBands 31.4 (77), choppiness ~26 (47 pré-Q3), fisher ~25-26 (37).
É5 curseurs : mesuré NO-GO sur M4 (voir handoff §2.6 — udiv ≈ wrap-select, harnais
flux-e5-remu-spike). cost.ts RE-calibré post-O4b (intercepts O(1) effondrés — table et
provenance dans le fichier).

## 0ter. SLICE U (É-U, 2026-07-12) — déroulage des scans const-p (catalogue P2.3)

**Spike** : scripts/flux-u-spike.mjs (3 variantes S/CL/UR × 5 familles × p ∈ {5..200},
parité byte inter-variantes sur 50 k barres à chaque case — capturée avant les timings, comparée avant publication (lettre B-F3) —, ancre 0.072).
Verdict : GO wma/cci/stderr/winw (U_MAX 64/64/50/200 — croisée du gain marginal, le
déroulé s'inverse à p≈100 sauf winw), NO-GO percentrank (les 2 leviers ≈ 0).

**A/B implémentation (méthode : ENTRELACÉ MONO-PROCESS — les deux compilateurs chargés
par URL distincte dans un process, rounds B/T alternés ; les runs séquentiels séparés
dérivaient de +10-40 % sur les CONTRÔLES — jurisprudence : tout A/B spot base-vs-tip
se fait entrelacé, harnais COMMITTÉ : `scripts/flux-spot-ab.mjs` [généralisé du one-off
de la tranche, mêmes mécanique et panel par défaut — consigné revue B-F1])** ;
base = b28e04f62, tip = 4618f424d, ancre 0.095 :

| spot (const) | base | tip | Δ |
|---|---|---|---|
| wma(14) | 32.70 ⚠ | **11.77** | −64 % |
| wma(5) / wma(50) | 4.17 / 25.60 | 3.08 / 25.53 | −26 % / −0.3 % |
| cci(20) / cci(50) | 19.28 / 53.21 | **11.81** / 38.68 | **−39 % / −27 %** |
| stderr(20) / stderr(50) | 23.75 / 63.29 | 18.16 / 56.94 | −24 % / −10 % |
| alma(9) / alma(50) / alma(200) | 5.84 / 34.49 / 147.90 | 4.47 / 23.85 / **99.88** | −24 / −31 / **−33 %** |
| percentrank(20) [contrôle intouché] | 10.26 | 10.09 | −1.7 % (bruit) |
| ema(20) [contrôle] | 2.15 | 2.17 | +1.0 % (bruit) |
| module 4 kinds (wma14+cci20+stderr20+alma9) | 59.63 | **37.44** | **−37 %** |

**⚠ ANOMALIE PRÉ-EXISTANTE consignée** : la BASE wma(14) = 32.7 (mesurée ×2 : 31.83,
32.70 — corroborée par la FAMILLE du spike [pathologie CL@p=5, analogie pas mesure
directe, revue B-F7]) est incohérente en interne (> wma(50) = 25.6 !), vs le spot
certifié post-O4b (11.15) et vs cost.ts (a+b·14 ≈ 79 cu ≈ ~10-14 ns selon la
conversion cu→ns [0.13 brut f64.add → ~0.18 effectif — revue B-F9]). La forme
« k_wma caller-unique inliné par binaryen avec p const » déclenche une pathologie V8
(cousine du CL@p=5 = 9.76 vs 2.6 du spike) apparue quelque part post-certification
(tranches F/P/panier, ou changement node/V8 — non bisecté, hors-tranche). É-U la
SUPPRIME pour p ≤ U_MAX (le déroulé remplace la boucle) — à re-challenger au scellage.
COMPLÉMENT (même jour) : la voie KNOB RUNTIME est SAINE — spot compileDagWasmPack au
défaut : wma(input 14) = 9.50 ns, wma(input 50) = 27.05, cci(input 20) = 20.51 (scaling
normal) ⇒ l'anomalie était STRICTEMENT const-p ; au-dessus d'U_MAX la boucle CL du spike
est saine (22.7@50, 50.4@100). AUCUNE occurrence vivante connue post-É-U — bisect =
archéologie, non planifié.

**Mergé-16 post-É-U : 183.86 ns/barre** (re-run 188.6, drift 2.57 % ≤ 3 % VALIDE,
ancre 0.082 ; réf post-O4b 190) → **−3 %** : la composition mergée porte quelques
sites const, pas de régression. Scaling intact (24-méga 10.03 ns/script). RESTE : la
recalibration cost.ts des pentes CONST **RÉSOLUE au bench final** (2026-07-15, §8.6 pt 4 :
re-run O0 `flux-cost-bench.mjs` + suite cu prédit-vs-mesuré → pentes VALIDÉES, tous drifts
< 3.5 % ou conservateurs, table O0 intacte) — direction confirmée SÛRE (déroulé ≤ modèle,
sur-budgétisation, jamais l'inverse).

## 1. Mergé-16 (P1.6) — LA référence de décision O4b

| métrique | run 1 | run 2 | lecture |
|---|---|---|---|
| ancre début / drift | 0.046 / 0.82 % | 0.048 / 0.34 % | valides |
| **mergé-16 ns/barre** | **231.6** (re-run 233.5) | **233.8** (re-run 233.0) | **≈ 233 ± 1 %** |
| Σ spots mono | 285.0 | 288.3 | ratio mergé/Σ ≈ **0.81** (CSE + co-résidence — ancien 0.80) |
| Δstores (no-store) | 0.5 | 3.7 | **~0.5–4 ns ≈ 0.2–1.6 %** du mergé — encore plus faible qu'annoncé (ancienne machine ~8 ; catalogue estimait 10–25) |

Courbe de scaling (ns/barre/script — X = locals du step) :

| scripts | 4 | 8 | 12 | 16 | 24† |
|---|---|---|---|---|---|
| locals | 16 | 24 | 27 | 39 | 52 |
| ns/b/script (r1) | 17.4 | 14.8 | 12.5 | 14.5 | 13.2 |
| ns/b/script (r2) | 17.7 | 14.7 | 12.7 | 14.6 | 13.3 |

**AUCUN genou de pression de registres** jusqu'à 24 co-actifs (52 locals) — courbe PLATE
(le palier 4 paie l'amortissement des coûts fixes). † = méga-script mono-dag (mergeDags
CAPPE à N_active=16 §7.3). Post-O4b (~146 locals projetés), re-mesurer ICI : critère de
la gate d'escalade P4.1.

Compile (mergé-16) : ~85 ms dont plancher de gate ~5 ms ; mergeDags < 1 ms. Modules :
10 516 o (16 scripts), 11 986 o (24). RSS : ~232 → ~468 → ~557 Mo post-run.

⚠ **Variante « no-state » (synthétique cu-apparié) : invalidation CONFIRMÉE sur M4.**
À cu égal (2593 vs cible 2599), 16 chaînes mul+add MERGÉES coûtent **~326 ns/barre =
1.4× le mix réel** (0.126 vs 0.089 ns/cu ; ancienne machine : 2×). Le synthétique mesure
la sensibilité de FORME du modèle cu, pas le coût de l'état — datapoint conservé, vrai
plancher = seam no-state (différé, justification inchangée).

## 2. Axe runtime (P2.10) — taxes knob par kernel, priorités É4

**Plancher de mode ≈ 0 partout** hors artefacts bimodaux (|rt-const − const| ≤ 1.8,
médiane ~0.2) : en mode runtime à params CONST l'émission reste foldée — **la taxe est
100 % portée par les knobs**, reconfirmé sur M4. Taxes (runtime − const, ns/barre,
run1/run2) :

| kernel | taxe r1 | taxe r2 | | kernel | taxe r1 | taxe r2 |
|---|---|---|---|---|---|---|
| **aroon** | **14.5** | **14.0** | | bollinger | 1.7 | 0.7 |
| stdErrorBands | 10.1 | 10.2 | | macd | 1.5 | −0.1 |
| wma | 4.0 | 4.3 | | sum | 1.6 | 1.7 |
| kama | 3.1 | 3.1 | | sma | 1.4 | 0.3 |
| highest | 3.7 | 0.5‡ | | stdev / change / lowest | ≤ 1.2 | ≤ 1.2 |
| mcginleyDynamic | −0.1‡ | 2.3‡ | | ema / rsi / smma | bruit‡ | bruit‡ |

‡ = attracteur bimodal V8 (voir §0) : sous ~2 ns la taxe n'est pas résolue sur M4.

Priorité du préambule de params O4b É4 (M4, cohérente avec l'ancienne machine en tête) :
**aroon (déques + division runtime) ≫ stdErrorBands > wma ≈ kama** ; highest/lowest et
bollinger/macd dans le bruit de cette machine (l'ancienne les résolvait : highest/lowest
~9, boll/macd ~4 — l'ORDRE des gros postes est le même) ; ema/rsi/mcginley : rien à gagner.

## 3. Tiering (P2.12b) — courbes run#1/#2/#5/#10

- **Octets froids** (chemin IDB, `new Module(bytes)`) : falaise run#1 réelle mais courte —
  ema 10.8 → 6.5 dès run#2 (×1.65, ancienne machine au calme ×1.6 : confirmé).
- **Post-gate** : sur M4, AUCUNE pré-chauffe mesurable au run#1 (ema postGate 11.4 ≈
  coldBytes 10.76, au bruit single-shot près — l'ancienne machine sous charge montrait
  32 vs 95, l'effet a disparu au calme M4) : le corpus de gate est trop court pour
  tiérer le run 50k ; le tier-up s'achève à run#2 (7.0) comme sur les autres voies.
- **3e instanciation des mêmes octets : part FROIDE** (revue B r2 — la polarité de
  l'ancienne lecture était inversée face aux chiffres) : third run#1 10.43 ≈ coldBytes
  10.76, régime chaud ~6.5 seulement à run#2+ — le tier-up est PAR-INSTANCE quand on
  ré-instancie depuis les octets (`new Module(bytes)` frais ; un cache per-bytes V8
  accélérerait la COMPILE, pas le RUN mesuré ici). C'est exactement ce qui NÉCESSITE
  Q2 : seule la réutilisation du MÊME objet `WebAssembly.Module` sert chaud
  (NativeModule partagé, TurboFan retenu — mesure d'époque du commit Q2 sur l'ancienne
  machine : run#1 14 vs 95 ns/barre octets-froids sous charge).
- bollinger : bimodal inter-runs sur M4 (~8–44 selon la voie et le run) — lecture par
  médiane de famille, pas par point ; wma/fisher plats (~28) dès run#2.
- Prix P3.6 (warm-run post-IDB) : faible au calme (~4 ns × 1 run) — à re-priser sous
  contention réelle avant d'implémenter.

## 4. Gate breakdown (P2.8) — décomposition du wall-clock de COMPILE

Instrument : `scripts/flux-gate-breakdown.mjs` (réplication étage-par-étage des
pipelines compileDagWasm / compileMergedDagWasm / compileDagWasmPack, somme-contrôle
vs le total réel — 98.3 %/98.9 % aux runs de référence ; warmup process obligatoire :
sans lui la 1re passe absorbe l'init binaryen et le spot ment à 187 %). Compile-bench
ms-scale : l'ancre ns/barre ne gate pas, sonde de bande quand même passée (0.078).

Run de référence (médiane 7, M4, 2026-07-10 soir, tip cd6026778) :

| profil | compile réel | émission binaryen | oracle interp | jambes wasm + compare |
|---|---|---|---|---|
| spot boll(20,2) | 6.1 ms | 5.45 ms = **90.0 %** | 0.08 ms = 1.3 % | ~5 % |
| mergé-16 (mix P1.6) | 152.3 ms | 141.1 ms = **92.7 %** | 4.8 ms = 3.1 % | ~2.5 % |
| pack 1 knob (5 combos) | 5.0 ms | 4.26 ms = **84.6 %** | 0.18 ms = 3.6 % | 7.4 % |
| pack 2 knobs (16 combos) | 9.1 ms | 5.84 ms = **64.4 %** | 0.71 ms = 7.9 % | 14.0 % |

Lectures (le verdict P2.8 NO-GO du handoff §2.8 s'appuie ICI) :
- **L'émission binaryen domine TOUS les profils** — même le sweep de pack ×16 combos
  ne fait monter l'oracle qu'à 7.9 %. La prémisse catalogue P2.8 (« la gate 3-jambes
  domine ») n'a jamais été mesurée — même classe que le « −13 ns/kernel » fermé P2.10.
- Le memo d'oracle (P2.8b) plafonne à ~4.5 ms/compile mergé (économie 15/16 parfaite)
  sur 152 ms ; la jambe interp parallèle (P2.8a) déplace ≤ 3 % ; le hostile-short-first
  (P2.8c) est de toute façon interdit par la sémantique du corpus (récit ordonné
  A2→A3→A4 — les segments dépendent de l'état amont).
- Étages non-émission tous < 3 ms sur le mergé : lower 2.3, merge 0.2, T1 0.5,
  Module V8 sync 0.02 (!), corpus 0.1, compare ×3 2.6.
- Le levier compile réel = l'émission (construction IR JS→binaryen + validate +
  emitBinary — sous-split à profiler SI un item émission est ouvert un jour,
  owner-ask au handoff). La latence PERÇUE, elle, relève de P2.7 Flying Start qui
  masque le compile entier.
- **P2.7 Flying Start — VÉRIFIÉ AS-BUILT** (handoff §2.8) : l'interp sert le premier
  paint à ~103 ns/barre/script (mesuré ici : oracle principal 4.55 ms / 2753 barres /
  16 scripts) — fenêtre 5k ≈ 0.5 ms/script, historique 200k entier ≈ 21 ms/script,
  mémoïsé par (cols, rev, cfg) — pendant que les 152 ms de compile tournent en fond ;
  swap byte-invisible verrouillé (flux-engine.test.mjs « P2.7 Flying Start »).

## 5. det_fmod (P2.1) — le dernier trampoline JS

Spike + A/B officiels (2026-07-10 nuit, ancres en bande 0.088/0.085/0.070) :

| mesure | JS trampoline | AS direct-linké | delta |
|---|---|---|---|
| spike chaîne-dépendante (K=16, ctl soustrait, 4 runs entrelacés — ONE-OFF non committé) | 20.2-20.9 ns/appel | 9.7-10.0 ns/appel | **−52 %** |
| harnais officiel cost-bench (brut, 2 runs) | 10.86 ns (calibration O4b) | **6.76/6.77 ns** (stable) | −38 % |
| table cost.ts (cu, run baseline P-mode bin:+ 0.12 ns) | 81.6 cu | **53.3 cu** | −35 % |

Lectures :
- La bit-identité % JS ≡ det_fmod AS est prouvée par matrice 1M paires + la gate I7 de
  chaque compile ; la NaN FABRIQUÉE (x=±Inf, y=±0) exigeait une canonicalisation DANS
  l'AS (signe non-déterministe cross-moteur — 2 divergences/1M sans la garde, 0 avec).
- Piège de mesure : le cu est un RATIO intra-run — un run à bin:+ 0.26 ns (attracteur
  lent V8 documenté §2) donne 25.5 cu pour le MÊME brut 6.77 ns ; la table prend le run
  à baseline ≡ calibration (0.12 ns). Le brut %, lui, est insensible (6.76/6.77).
- Les deltas diffèrent par la forme de chaîne (spike = dépendante latency-bound −52 % ;
  officiel = chaîne du bench −38 %) — les deux réels, la table porte l'officiel. Le SPIKE
  (K=16) est une mesure ONE-OFF NON COMMITTÉE (≠ reset-bench §6, lui committé) : le
  reproducteur committé est `scripts/flux-cost-bench.mjs` (−38 %, −35 % cu — ce que cost.ts
  porte) ; le −52 % corrobore direction + ordre de grandeur mais n'est pas re-jouable en l'état.

## 6. reset-vif (P2.4) — le reset borné à la géométrie vive

Instrument : `scripts/flux-reset-bench.mjs` (imports relatifs — il mesure l'arbre qui
le porte ; protocole base-vs-tip par worktree dans son en-tête). Module runtime
8 kernels fenêtrés (sma/stdev/rsi/highest/lowest/alma/wma/sum), rings à N_MAX
(10 000) via `hi=10000` DÉCLARÉ (post-P2.5 : un knob non borné reçoit la borne
implicite 500 — l'instrument déclare le hi pour préserver ce pire-cas), état
860 Ko — médiane de 51 resets :

| | pré-P2.4 (plein-span) | post-P2.4 (vif) | delta |
|---|---|---|---|
| reset() | 28.5 µs (p10 28.4, p90 28.5) | **0.8 µs** (p10 0.7, p90 0.8) | **−97 %** |

Payé à CHAQUE run() (batch) et à chaque fenêtre M5 reset→warmup. Le catalogue
annonçait 200-600 µs → 5-15 µs sur un mergé complet : l'ordre de grandeur (÷30-40)
est confirmé sur ce payload ; un mergé-16 runtime plein multiplierait les deux
colonnes sans changer le ratio.

## 7. Bornes DSL implicites (P2.5) — footprint des knobs de longueur non bornés

Mesure directe (sonde `emitDagWasm` runtime, même programme 8 kernels que §6 mais
knob `k = input(14)` NON borné — le profil éditeur/pack réel) :

| | pré-P2.5 (bound = N_MAX) | post-P2.5 (bound = implicite 500) | delta |
|---|---|---|---|
| état (stateBytes) | 860 Ko | **43.2 Ko** | **×19.9 plus petit** |
| module (bytes) | — | 5.7 Ko | (les rings sont de la MÉMOIRE, pas des octets de module) |

Le ×20 du catalogue (« state ×20-150 smaller ») est le plancher exact : 10 000/500.
Reset (§6) et snapshot suivent proportionnellement. La sémantique ≤ 500 est
strictement inchangée (mêmes p réels) ; au-delà, clamp à la borne — spec change
GO owner, lockstep interp/live/wasm prouvé par tests + gate embarquée. Le sweep
balaye la valeur de borne (hi fini) dans TOUS les cas ; le corpus de gate
l'exerce en fenêtre pleine quand la borne ≤ RUNTIME_CORPUS_CEIL (2048) — le cas
plancher-500 majoritaire ; au-delà (implicite > 2048 dès def ≥ 410), régime
pré-existant des hi déclarés > 2048 (combo à-la-borne sur fenêtre > corpus,
compare na-lourd). Note de portée (revue P3-A) : la byte-identité
implicite ≡ déclaré vaut au niveau ÉMETTEUR ; sur le chemin optimisé T1,
RULE_SMA_TO_SUM (garde volontairement déclaré-seul) peut différencier les
octets des deux formes — I7 les gate chacune.

## 8. CERTIFICATION FINALE (#13, 2026-07-14 — machine M4 dédiée, calme)

Run de certification de l'instrument `scripts/flux-final-bench.mjs` (FEATURE-COMPLET),
base trunk `257ca1283`. **Fenêtre calme** enfin obtenue (elle manquait toute la session
É-U/retrofits) : ancre **0.081–0.096 EN BANDE** stable sur les 12 runs. Protocole : loi 1
(pare-feu byte AVANT chrono) VERT les 4 suites ; loi 2 (ancre + drift) ; **médiane de 3 passes ×
4 suites** ; n = 100 000. **Tout byte-identique `TS ≡ interp ≡ wasm`** (les 74+5+4+13 titres).

### 8.1 S1 — kernels (extraits ; 74 paires, médianes ns/barre)
| kernel | wasm | wasm/ts | note |
|---|---|---|---|
| stdErrorBands 14/50/200 | 24.9 / 99.9 / 376.7 | **0.07–0.11** | plus gros gain wasm (×9–14) |
| aroondown 14/50/200 | 8.5 | 0.15–0.19 | déque O(1), TS rescan |
| fisher 14/50/200 | ~26 | 0.20–0.27 | |
| bollinger / superTrend / connorsRsi | 6.7 / 5.8 / 47.8 | 0.25 / 0.32 / 0.27 | |
| wma 14/50/200 | 9.5 / 28.8 / 115.5 | 0.60–0.65 | O(p) scan (backward-wrap — reorder REJETÉ, cf. §8.5) |
| cci 14/50/200 | 7.9 / 38.8 / 240.3 | 0.39–0.94 | 2 scans O(p) |
| alma / hammingMa 50 | 23.9 / 23.9 | 0.51–0.52 | dot pondéré O(p) |
| percentrank 14/50/200 | 8.2 / 21.6 / 82.0 | 0.29–0.39 | |
| sma / ema / rsi / stdev / highest 50 | 3.0 / 2.2 / 4.7 / 3.5 / 9.4 | 0.33–0.78 | O(1) amorti / déque |

Le wasm bat TS partout (`wasm/ts` de 0.07 à 0.96) ; l'écart est maximal sur les kernels lourds
à sortie multi-colonnes (stdErrorBands, bollinger, fisher) que TS recalcule naïvement.

### 8.2 S2 — composites (charts réalistes, 5 programmes)
| | wasm ns/bar | wasm/ts | drift |
|---|---|---|---|
| C1 chart classique (11 plots mergés) | 21.5 | 0.40 | 0.8 % |
| C2 ligne de screener (Kleene) | 10.1 | 0.51 | 0.7 % |
| C3 squeeze volatilité (3 co-actifs) | 57.5 | 0.41 | 0.0 % |
| C4 mean-reversion (zscore + stops déque) | 26.0 | 0.63 | 2.7 % |
| C5 lignes déplacées (rings de délai) | 8.1 | 0.52 | 3.3 % |

**wasm 1.6–2.5× plus rapide** sur les charts réalistes, drift ≤ 3.3 % (stable).

### 8.3 S3 — algos / 8.4 S4 — regimes
- S3 (patterns) : P1 sma 3.5, P2 cascade-ema 3.1, P3 déque-highest 9.7 ns/bar — tous byte.
- S4 batch C1 @5k/100k/1M : wasm 22.2 / 21.4 / 21.4, `wasm/ts` 0.37 / 0.50 / 0.53, **drift ≤ 0.4 %**
  (scaling plat, l'amorti par-barre domine dès 100k).
- S4 streaming O(1) (ema/rsi) : le **natif f32** reste devant (`wasm/ts` 7.8 / 5.1) —
  *divergence-documentée* (loi 6), JAMAIS un titre : le natif est une lib à pas simple, flux
  paie l'appel wasm par barre ; wma/highest streaming n'ont AUCUN stepper natif (le produit
  recalcule en batch).

### 8.5 base-vs-tip « pré-U » (jambe wasm, dos-à-dos, `961565cf4` vs `257ca1283`)
Gain CUMULÉ des tranches (É-U déroulage/inline + P3 datapath + P2.11), un seul process chargeant
les deux arbres, passes interleaved (drift auto-annulé, loi 5) :

| programme | pré-U | cur | speedup | | programme | pré-U | cur | speedup |
|---|---|---|---|---|---|---|---|---|
| sma(50) | 3.0 | 2.2 | ×1.38 | | cci(50) | 51.4 | 36.4 | ×1.41 |
| ema(50) | 2.3 | 1.5 | ×1.50 | | stdev(50) | 3.4 | 2.7 | ×1.28 |
| wma(14) | 8.4 | 5.4 | **×1.56** | | highest(50) | 8.3 | 7.5 | ×1.11 |
| wma(50) | 25.3 | 24.2 | ×1.05 | | alma(50) | 33.7 | 22.6 | ×1.49 |
| wma(200) | 112 | 112 | ×1.00 | | mix ema/rsi/sma | 6.3 | 4.4 | ×1.45 |

**Gain cumulé ~×1.3–1.6** sur kernels typiques + composite. **Contrôles VALIDÉS** :
`percentrank(50)` ×1.04 et `wma(200)` ×1.00 — tous deux NO-GO-unroll / chemin loop, donc
inchangés par les tranches, exactement comme attendu (le harnais ne fabrique pas de gain).

### 8.6 cost.ts — RECALIBRATION FAITE (2026-07-14) : re-anchrage du seuil flotte, table O0 INTACTE
L'analyse « mal calibré des deux sens » du run #13 a été **instruite avant de toucher quoi que
ce soit** (mandat mesure-d'abord). Trois constats, tous mesurés :

1. **« Bug sous-coût des kernels lourds » RÉFUTÉ** (`scratchpad/probe-kernel-ids.mjs`). Les 7
   suspects `cuPred=null` (stdErrorBands, superTrend, fisher, kama, connorsRsi, klingerOscillator,
   parabolicSar) sont des **composites ABAISSÉS** dont CHAQUE `o.id` est au registre : stdErrorBands
   → `wma,sma,stderr,sma,sma` ; klinger → `kvf,ema×3` ; parabolicSar → `psar` ; etc. `costOfDag`
   somme correctement les constituants — **aucun `UNKNOWN=100`**. Le golden-lock (`KERNEL_IDS ↔
   KERNEL_COST` bidirectionnel) le garantit structurellement. Le `cuPred=null` était un **lookup
   cosmétique par nom DSL** dans le banc (la table est indexée par `o.id` lowered) ⇒ corrigé :
   `cuPred = Σ costOfNode` sur les nœuds kernel du dag. Ajouter des clés composites aurait été un
   **double-comptage** — la mesure l'a évité.

2. **La « miscalibration ± » est l'écart O0-cu ↔ ns-optimisé, BY-DESIGN — pas une erreur de table.**
   `KERNEL_COST` est calibré à **optLevel 0** (`flux-cost-bench.mjs`, 1:1 nœud↔émission) ⇒
   **additif/composable** (`costOfDag = Σ nœuds`, exact) et **relatif**. La PROD tourne OPTIMISÉE, où
   binaryen écrase non-uniformément : le O0 sur-prédit les kernels optimizer-friendly (rsi/stdev/sma/
   cci/wma ×2–4 en ns réel) et sous-prédit les résistants (smma/ema/extrema/kdjs ×1.5–2.9). Ré-anchrer
   la table aux ns **casserait la composabilité** (Σ kernels isolés ≠ composite fusionné par
   l'optimiseur) + la provenance ⇒ **table NON touchée** (voir en-tête `cost.ts`).

3. **Le SEUL fix actionnable : l'anchor du seuil flotte** (`scratchpad/probe-anchor.mjs`). Sur des
   PROGRAMMES RÉELS ENTIERS (ce que le seuil voit, où la dispersion par-kernel se moyenne),
   `costOfDag×0.22` sur-prédit le ns réel **~2×** (facteur médian 0.53 ⇒ ns/cu réel ≈ **0.117**, pas
   0.22). Conséquence : `THRESHOLD_CU=20M` (censé = break-even 4.4 ms) déclenchait le dispatch flotte
   dès ~2.3 ms de mono réel — **trop tôt ×2**. ⇒ re-anchré **`THRESHOLD_CU` 20M → 38M** (`limits.ts`,
   4.4 ms ÷ 0.117 ns/cu). Direction **SÛRE** (sur-coûter = dispatch zélé = gaspillage borné, jamais
   un heavy manqué) ; **aucune gate correction ne dépend du coût (H8c)** ⇒ raffinement perf, pas
   correctif. `KERNEL_COST` + golden-lock `cost.test.mjs` **INCHANGÉS**.

| programme entier | costOfDag | prédit @0.22 | mesuré | facteur |
|---|---|---|---|---|
| C1 chart 11-plots | 206 cu | 45.3 ns | 21.5 | 0.47 |
| C2 screener | 291.8 | 64.2 | 10.1 | **0.16** |
| C3 squeeze | 504.2 | 110.9 | 57.5 | 0.52 |
| P3 highest50 (résistant-optim) | 31.8 | 7.0 | 9.65 | **1.38** |

⇒ médiane 0.53 ; l'écran C2 (rsi-lourd, optimizer-friendly) tire à 0.16, l'extrema P3 (résistant) à
1.38 : **aucun anchor unique n'est « juste »** (le modèle est ordre-de-grandeur par design) ; 0.117
restaure le break-even du programme médian, la borne reste injectable (`fleet.thresholdCu`).

**4. Pentes CONST-scan — VALIDÉES au bench final (2026-07-15).** Le point différé (l.133 « recalibration
des pentes CONST reportée ») est CLOS. Re-run O0 (`flux-cost-bench.mjs`, différentiel frais) vs la table figée :

| kernel | figée `cost.ts` | O0 frais 2026-07-15 | lecture |
|---|---|---|---|
| wma | b 4.567 | b 4.617 | +1.1 % (bruit) |
| cci | a 67.1 · b 8.853 | a 55.1 · b 8.917 | pente stable ; `a` plus bas ⇒ **figée conservatrice** |
| percentrank | b 2.832 | b 2.924 | +3.2 % (bruit) |
| stderr | b 7.587 | b 6.786 | figée plus haute ⇒ **conservatrice** |
| alma / hammingMa | b ~5.1 | b 3.56 / 3.68 | figée plus haute ⇒ **conservatrice** |

⇒ **tout drift est < 3.5 % OU dans le sens conservateur** (over-budget), jamais l'inverse ; croisé avec la
suite optimisée cu-prédit-vs-mesuré (§8.1 : wma ±6 %, les autres dans l'enveloppe by-design ×1.5–4).
**Décision : table O0 NON touchée** — re-paster la sortie brute perdrait les jugements curatés (`supertrend`
overhead-soustrait, `kvf` dérivé, artefact de mesure cmp/cross) ; les pentes figées sont exactes-ou-conservatrices,
le prédictif reste sain. `KERNEL_COST` + golden-lock `cost.test.mjs` **INCHANGÉS** (conforme à la règle en-tête
« NE PAS ré-anchrer CETTE table aux ns »). Capture : `scratchpad/cost-bench-o0.txt`, `scratchpad/bench-kernels.txt`.

### 8.7 Notes & captures
- **Drift** : kernels lents / composites / batch STABLES (≤ 5 %) ; les fast sub-4 ns montrent
  10–17 % = granularité de bruit (l'ancre est restée en bande) — resserrable par + de passes si un
  titre fast doit être publié au chiffre.
- **Régime premier-run** (H8b) à lire à part : run #1 frais ≈ ×2.4 (tier se stabilise dès #2 ;
  la gate I7 pré-chauffe et absorbe ~½ du coût de tier) — les titres ci-dessus sont en régime chaud.
- Captures : `scratchpad/cert/*.json` (12 runs) + `certified-medians.txt` (agrégat médianes+drift) ;
  base-vs-tip `scratchpad/base-vs-tip-wasm.mjs` ; calibration `scratchpad/analyze-cost.mjs`.

### 8.8 POURQUOI wasm ≷ TS — décomposition mécaniste (loi 6 : MÊME algorithme)
Cadre : la jambe TS appelle les kernels interp (`kSma`/`kEma`/…) directement sur des `Float64Array`,
la jambe wasm compile le MÊME dag ; sortie **byte-identique f64** (pare-feu loi 1). L'écart n'est
donc PAS algorithmique — il se décompose en **4 axes indépendants**, et le ratio de chaque kernel =
quels axes dominent. (Confiance : B est CONSTATÉ — on lit les allocations des jambes TS ; la
décomposition F+S·p est DÉRIVÉE des ratios mesurés ; les micro-mécanismes sont les candidats
dominants, étiquetés « probable ».)

**Axe A — Moteur (JIT-JS vs AOT-wasm), par-opération.** Wasm = machine-code typé ordonnancé à
l'avance, ops f64 mono-instruction (`sqrt`/`div`), pas de bounds-check dynamique sur un accès
mémoire-linéaire prouvé en-borne à la compilation, pas de déopt. V8 : TurboFan produit du bon code
f64 déboxé pour une boucle chaude monomorphe MAIS paie (probable) (a) des bounds-checks qu'il ne peut
pas toujours éliminer (surtout indices ring/non-linéaires), (b) des gardes de représentation
occasionnelles, (c) aucun hissage d'état inter-appels. Sur une boucle typed-array serrée TurboFan est
PROCHE du wasm ⇒ **axe le plus faible (~×1.1–2)** — il explique la quasi-parité des O(1) triviaux.

**Axe B — Datapath (matérialiser vs fusionner), par-intermédiaire. LE plus gros axe quand présent.**
Un indicateur multi-étages : la jambe TS **matérialise un `Float64Array` plein par étage** (écrit +
relit n·f64 à chaque fois), le wasm **fusionne en une passe** en gardant les intermédiaires en
locals/rings (datapath P3 zéro-copie). Chaque intermédiaire matérialisé = ~2 passes mémoire pleines
de pur overhead. Ex. `stdErrorBands` : la jambe TS alloue **8 tableaux** (w, s, rawMid, rawSE, mid,
se, up, lo) + relit chacun ; le wasm émet une passe fusionnée ⇒ **×14**. L'axe scale avec le NOMBRE
d'étages/colonnes ⇒ domine les composites lourds (stdErrorBands ×14, fisher ×5, connorsRsi ×3.7,
bollinger ×4). *Honnêteté : matérialiser est la façon IDIOMATIQUE de composer des indicateurs en JS
(chacun rend un tableau) — c'est exactement le travail que le compilateur flux SUPPRIME. B mesure la
valeur réelle du compilateur, pas un handicap artificiel.*

**Axe C — Spécialisation du scan (unroll const-p, hissage d'état), par-élément-de-fenêtre.** Pour les
O(p), le codegen wasm (É-U/O4b) hisse les accumulateurs en locals, déroule à p-const, indexe le ring
masqué sans bounds-check par élément ; le scan TS est une boucle JS avec arithmétique d'indice +
(parfois) bounds-check par élément. Décomposition formelle : temps/barre ≈ **F** (fixe/barre) +
**S·p** (scan) ⇒ `ratio(p) = (F_w + S_w·p)/(F_ts + S_ts·p)`, de `F_w/F_ts` (p→0) à `S_w/S_ts` (p→∞).
Cela explique EXACTEMENT les deux formes mesurées :
- **cci** `0.39 → 0.94` : `F_w/F_ts ≈ 0.39` (le wasm hisse le fixe/barre, TS le refait) mais
  `S_w/S_ts ≈ 1` (le double-scan moyenne+MAD est aussi efficace des deux côtés) ⇒ **converge vers la
  parité à grand p** (le scan noie l'avantage fixe).
- **wma** `0.60 → 0.65` (≈ plat) : `F_w/F_ts ≈ S_w/S_ts ≈ 0.6` — le wasm gagne ~1.6× à la fois sur le
  fixe ET par-élément (il évite l'arithmétique d'indice / bounds-check JS du dot-produit) ⇒ **avantage
  PERSISTANT à grand p**.

**Attribution par kernel** (point dans l'espace A/B/C) :
- **ema/smma** (×1.1–2, plus PETIT gain wasm — ratio ema 0.47→0.90) : récurrence O(1) pure, zéro
  intermédiaire (B=0), zéro scan (C=0). SEUL l'axe A joue, et TurboFan excelle sur la récurrence
  serrée ⇒ frôle la parité à grand p amorti (le fixe/barre domine, les deux moteurs sont efficaces).
- **sma ×3 vs ema ×2** : sma roulant lit **DEUX éléments/barre** (entrant `i` + sortant `i−p`) contre
  UN pour ema — double trafic de charge + arithmétique d'indice `i−p`, que le wasm adresse en offset
  direct et que TS paie plus cher (probable : le delta wasm/ts est plus grand ⇒ ratio sma plus bas).
- **stdev ~×3, plat** : variance roulante O(1) des DEUX côtés (somme + somme-des-carrés incrémentales,
  MÊME algo) ; l'avantage wasm = le fixe arithmétique (sqrt mono-instruction, état O4b hissé).
- **highest/lowest** : déque monotone O(1) des DEUX côtés (loi 6) ⇒ parité relative ; le rescan
  O(n·p) (S3 P3-illustrative) est BEAUCOUP plus lent mais c'est un algo DIFFÉRENT, hors titre.

**Axe D — le SEUL endroit où wasm PERD : streaming natif-f32.** Ce n'est PAS la jambe TS-interp : c'est
le stepper natif de prod (`emaStepper`/`rsiStepper`) en **f32**, une barre par appel. Pour un O(1) pur
en streaming, le natif f32 (demi-largeur, zéro franchissement de frontière wasm par barre) passe
devant (`wasm/ts` 7.8 / 5.1). Comparaison **f32 vs f64** (valeurs divergentes ⇒ *divergence-documentée*,
jamais dans le pare-feu byte). Dans le banc apples-to-apples f64 même-algorithme, **wasm ne perd
JAMAIS** (pire cas ema ~×0.9 = quasi-parité, jamais < 1).

**Synthèse** : gain wasm ≈ A (×1.1–2, moteur) × B (×1–14, fusion datapath — domine les composites) ×
C (×1–2.6, scan — gouverne l'asymptote grand-p). Minimal sur les O(1) triviaux (A seul, TurboFan
suit) ; maximal sur les composites multi-étages (B explose). La seule « défaite » wasm est hors-cadre
(f32 natif ≠ f64 même-algo).

## 9. POLITIQUE — enrichir le banc à CHAQUE tranche d'API flux (net, app, display, compute…)
**Consigne owner (2026-07-14), PERMANENTE.** Toute tranche future d'API flux (net, app, display,
compute, …) DOIT enrichir ce banc de nouveaux titres couvrant ses parties **significatives** — pas
de « tout réécrire en JS », mais les chemins chauds et les nouveaux kernels/opérateurs/datapaths.
L'agent qui implémente un plan :
1. **AJOUTE des paires** à `scripts/flux-final-bench.mjs` pour les nouveautés significatives — kernel
   neuf, opérateur, chemin de compilation, datapath (une jambe TS-miroir loi 6 pour le pare-feu byte
   + le ratio ; le sous-produit `cuPred = Σ costOfNode` vient gratis).
2. **COMPLÈTE dans la mesure du possible** : couvre les régimes (petit/moyen/grand p, mono/composite,
   batch/streaming) — ne jamais publier une accélération sans que le banc la PROUVE.
3. **ANALYSE le résultat** selon la décomposition §8.8 (axes A moteur / B datapath / C scan / D
   natif-f32) : **POURQUOI plus rapide, ou POURQUOI moins rapide ?** Un titre sans explication
   mécaniste est incomplet ; un `wasm/ts > 1` (wasm plus lent) DOIT être expliqué (probable axe D, ou
   un anti-pattern datapath à corriger).
4. **RE-CALIBRE si besoin** : un kernel neuf au registre ⇒ entrée `KERNEL_COST` (via `flux-cost-bench.mjs`,
   O0) + golden-lock `cost.test.mjs` dans le MÊME diff (l'écart O0-vs-opt est by-design, §8.6).

But : le banc reste la **preuve vivante** que chaque tranche tient sa promesse de perf, avec la RAISON
à côté du chiffre.

## SUMMARYs bruts (M4, 2026-07-10)

- merged r1 : anchor 0.046, drift 0.82 % — merged16 231.62/233.51 ; Σmonos 285.0 ;
  Δstores 0.51 ; synth 326.77 (63 maillons, cu 2593/2599) ; tiers/script 17.42/14.75/
  12.54/14.48/13.16 ; RSS 231/467/559
- merged r2 : anchor 0.048, drift 0.34 % — merged16 233.84/233.04 ; Σmonos 288.3 ;
  Δstores 3.72 ; synth 325.68 ; tiers/script 17.69/14.70/12.69/14.61/13.27 ; RSS 232/469/555
- rtaxis r1 : anchor 0.063, drift 0.27 % — taxes : aroon 14.49, seb 10.13, wma 4.02,
  highest 3.73, kama 3.10, boll 1.69, sum 1.59, macd 1.52, sma 1.44 ; ema −2.24‡
- rtaxis r2 : anchor 0.055, drift 0.19 % — taxes : aroon 14.04, seb 10.19, wma 4.25,
  kama 3.12, mcginley 2.29‡, sum 1.69, smma 1.20, lowest 1.20 ; ema −3.18‡
- tiering : ema postGate 11.4/7.04/6.78/7.8 · coldBytes 10.76/6.53/7.12/6.39 · third
  10.43/6.58/6.61/6.55 ; MERGÉ-4 postGate 43.5/36.4/35.2/32.6
- fichiers de capture : /tmp/M4-merged-valid{1,2}.txt, /tmp/M4-rtaxis-valid{1,2}.txt,
  /tmp/M4-tiering.txt
