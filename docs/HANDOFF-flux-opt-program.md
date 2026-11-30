# HANDOFF — programme d'optimisation du compilateur flux (reprise fresh session, machine dédiée)

**Mission : exécuter le programme gravé dans les deux catalogues, tranche par tranche,
ULTRATHINK chaque étape, validation 2-CLEAN à ZÉRO FINDING (toute sévérité) par tranche.**
GO FULL owner ; toutes les décisions du registre sont résolues (ne rien re-demander) ;
WATERMARK = REJETÉ ; RESPEC-V2 = FEU VERT owner sur le périmètre « seules les valeurs de
sortie des kernels scan changent » (exécution du dossier POST-migration chart→flux).

## 0. Installation sur la MACHINE DÉDIÉE (nouvelle — tu y es seul)

1. **Repo : `<historic remote>` — branche : `deque-extrema`** (poussée,
   tip = ce handoff). La cible de merge est `wyckoff-game-draft`.
   `git clone <historic remote> && cd m0trading && git checkout deque-extrema`
   puis `npm ci` (ou install). (« ancien serveur Git » = host SSH du serveur git — si le nom ne résout
   pas sur la nouvelle machine, reprendre l'entrée <local SSH configuration> de l'ancienne.)
2. **Régénérer l'oracle pristine** (déterministe cross-machine par det-math — les dumps
   seront identiques) :
   `git worktree add --detach /tmp/pristine 989f95d03` + symlink node_modules dedans, puis
   `node --experimental-strip-types scripts/flux-byte-oracle.mjs /tmp/pristine /tmp/deque-oracle/pristine dump`
   (utiliser le script du worktree COURANT — il pilote l'arbre passé en argv).
   Vérif : `… flux-byte-oracle.mjs <arbre-courant> /tmp/deque-oracle/pristine compare`
   ⇒ « 663 cas, 0 échecs ».
3. **RECALIBRATION ANCRE : re-FAITE POST-O4b (2026-07-10 soir)** — réf. 0.080 ns,
   bande stricte **[0.060, 0.100]** (la forme du payload de l'ancre a changé avec
   stepRange — preuve pré/post dos-à-dos au BENCH doc §0 ; l'ancienne réf 0.051/
   [0.038, 0.064] de `fbaa57ea` valait pour l'émission pré-O4b). Validité de run = ancre DÉBUT en bande + drift
   payload ≤ 3 % (détail : docs/BENCH-flux-instruments-baseline.md §0). **SONDE LÉGÈRE :
   `scripts/flux-anchor-probe.mjs`** (exit 0 = en bande, ~1-2 s) — sonder AVEC ELLE sur
   machine partagée ; sonder avec le bench (--quick compris) RE-BRÛLE la machine (vécu :
   0.089→0.098 en boucle sous visio + session claude concurrente ; 8 min d'idle strict
   n'ont PAS suffi tant que la contention externe durait).
4. Gate de référence : `npm run test:flux` = **721 (718 pass + 3 skips RUN_SLOW)** + tsc 0
   + oracle 663/0. Le compte MONTE à chaque étape livrée — en cas d'écart, la référence
   vivante est le dernier relevé du §2.9 ; les comptes plus bas dans ce doc (688, 691…)
   sont des relevés historiques datés. `npm run check` complet = long, réservé aux merges.

## 1. ÉTAT — fait / commité / mergé

**TRANCHE O4b SCELLÉE 2×2-CLEAN ET MERGÉE dans wyckoff-game-draft + origin (ff
`6c893eb0f..715784345`, 2026-07-10 soir)** — scellage : S1 (3 findings doc fixés) puis
S2 (A+B CLEAN) et S3 (A+B CLEAN) CONSÉCUTIFS zéro finding (S3-A = vérification au
niveau INSTRUCTION dans les octets + G1 cross-capacité byte ; S3-B = précédent
catalogue-vs-as-built tranché + NO-GO É5 reproduit) ; rebase sur le tip bougé
(games-chart-api) + re-gate complet (tsc 0, oracle 663/0, test:flux 688, npm run
check 8951/0) + WIP=0 dans la même invocation que le ff-only. RE-BENCH CERTIFIÉ :
mergé-16 −18.5 % (190 vs 233), taxes runtime ≈ 0, scaling plat à 215 locals, spots
ema 6.6→2.5 / sma 8.6→2.9 / bollinger 15→5.5 / stdErrorBands 77→31. **TRANCHE F
(latence) SCELLÉE 2×2-CLEAN (S4+S5 doubles CLEAN consécutifs, 2026-07-10 nuit —
détail complet des 5 rounds S1..S5 et des verdicts P2.8 NO-GO / P2.7 as-built au
§2.8) ET MERGÉE dans wyckoff-game-draft + origin (ff `715784345..` tip F rebasé.
`npm run check` de l'ARBRE MERGÉ RÉEL (50b1d8457) = **8969 = 8945+24 / 0**
[corrigé S5-B round 5 : le « 8962 = 8938+24 » consigné était le DRY-RUN S5-B sur
l'arbre PRÉ-rebase — la chaîne F a été rebasée sur bfa39ce64 au merge et la base
apportait +7 tests unitaires (amenager/zone-editor/overlay-geom-provider) ;
chaîne exécutée : 8951 (O4b) + 11 (tranche F) = 8962 (dry-run) + 7 (base) =
8969]. **TRANCHE P (packs & footprint) MERGÉE dans wyckoff-game-draft +
origin (ff `1aa05d9c5..`, 2026-07-11 — ORDRE OWNER : merge AVANT
l'achèvement du 2-CLEAN. Scellage effectué : 10 ROUNDS, 23 findings
purgés [3 MEDIUM dont 1 flaky de gate réel, 20 LOW], ZÉRO finding CODE
depuis le round 5 — les rounds 6-10 = doc/consignation/couverture ; la
CONTINUATION QUALITÉ = chantier retrofit couverture de tests,
docs/HANDOFF-flux-test-retrofit.md, branche flux-test-retrofit, session
dédiée. Rebase 26/26 sans conflit sur 1aa05d9c5, `npm run check` du tip
rebasé = 9366 = 9342+24 / 0 fail SOUS LINTERS DURCIS, test:flux 721 =
718+3, oracle 663/0 byte-identique). **2-CLEAN ACHEVÉ post-merge** (session validation
dédiée 2026-07-11, rounds 11-14 : 4 LOW purgés, R13-14 zéro-finding consécutifs ; le ff des
fixes a été TENU [lint:layers DP-3 rouge sur le trunk, hors flux — les hashes `acd522894`+
`25f31c211` consignés à chaud n'ont JAMAIS été poussés], puis FAIT le 2026-07-12 par la
session programme : rebase 3/3 sans conflit sur le trunk post-panier `7bb032003`, commits
`522ae6f04`+`33534ae72`+`7e305b51b`, ff + push — détail §6). PANIER MICRO-ITEMS + ceinture
runDag/n=0 + diagnostic parser #24 LIVRÉS ET MERGÉS par la session dédiée (journal complet :
docs/HANDOFF-flux-micro-items.md — #24 : 7 rounds de scellage [round 7 à finding, fixé
`f50ed610f`], candidats 2-CLEAN non courus, accepté EN L'ÉTAT par RULING OWNER 2026-07-12
« done and ok ». AMENDÉ plus tard le même jour : la session dédiée a COURU le round 8
post-ruling — HIGH réel fixé `a8dcb8a0c` SUR deque-extrema — PUIS DÉCISION OWNER
FINALE : **#24 COMPLETED avec ce fix, PAS de round 9** (bandeau STATUS + entrée
FINAL du handoff micro-items, §4 SUPERSEDED ; fix livré au trunk via fd01216c2)
— scellage U R2 B-F2 : cette ligne portait l'état intermédiaire. ÉVOLUTION
POST-DÉCISION (sync #4, 2026-07-12) : la session dédiée a FINALEMENT SCELLÉ #24
2-CLEAN en propre — rounds jusqu'à 13 (round 11 : fix masque O(n²)→O(n) ;
rounds 12+13 zéro-finding), mergé au trunk via `196b163f5` — l'état ci-dessus
était celui du ruling à son heure, celui-ci est le FINAL-final). REPRISE EFFECTIVE 2026-07-12 = Slice U —
voir §6.**
**TRANCHE U (const-scan unrolling, catalogue P2.3) SCELLÉE 2×CLEAN ET MERGÉE
(2026-07-12, périmètre b28e04f62..6eb71a2de — merge en continu par le protocole de
SYNC BIDIRECTIONNEL owner, 6 syncs, 4 refs alignées) : spike GO (harnais committé
flux-u-spike.mjs + auto-assert), É-U inline-au-site + déroulé (U_MAX wma 64/cci 64/
stderr 50/winw 200, budgets 16/64 Ko, percentrank NO-GO), spots cci(20) −39 %/
alma(200) −33 %/module 4-kinds −37 %, mergé-16 183.9 (réf 190), 3 items owner-GO
(lint host refs, ceinture RD3 tri-moteurs, verrou POISON — verdict R13 corrigé en
PORTEURS), cluster EU-* mécanisé au catalogue T2 (6/6, predeploy-gate), 6 rounds de
scellage (rounds 5+6 = CLEAN×CLEAN), gates finales tsc 0 / test:flux 866 / oracle
663/0 / check 9883/0 / mutate 36/36. Détail : §2.10. RECORD IMMUABLE : le message
du commit 158658b26 annonce « §1 + §2.10 » — le §1 n'est arrivé QU'ICI (ancre ratée,
politique records immuables). SUITE : retrofits vague-2 (#12, 3/4 faits en parallèle
du round 6) puis BENCH FINAL (#13).**
**TRANCHE RETROFITS VAGUE-2 (#12) SCELLÉE 2-CLEAN (2026-07-12 — rounds 3+4
CLEAN×CLEAN consécutifs ; 4 rounds au total, R2 : B-F1 LOW purgé 56ea592d8) :
P3-triggers no-fire CLOS · Q1 dirty-flag service (jeton WeakMap cols→rev→
monotone, borne 4-revs, câblé solo + runShared — le rev seul est un PIÈGE
bundle-switch, prouvé) · télémétrie visibilité step-0 (catalogue item 18,
Decision record « now » : visActive/Hidden instantanés + accumulateurs
session) · warmupRange CÂBLÉ engine-core:315 (feedRange générique du
descripteur REC, chunks bornés aux frontières K, densité checkpoints
barOf[c] = c·K PINÉE, fallbacks contiguïté/capacité, natifs intacts).
Gates finales : tsc 0 / test:flux 871 = 866+5/0 / oracle 663/0 / check
9919 = 9893+26/0 / mutate 36/36 / flux-engine 18/18. En PARALLÈLE du
scellage (voulu owner) : bench #13 écrit FEATURE-COMPLET (S1 74 paires =
les 29 kinds loi-6, S2 5 composites 23 col, S3 4, S4 streaming+batch
5k/100k/1M+démarrage — 11 kernels extraits d'interp byte-prouvés) ;
P2.11 étape-0 .wat faite (binaryen ne fusionne pas). Détail : §2.10.
PAUSE OWNER 2026-07-12 (« wait before starting next seal pass ») :
P2.11 (#14) et certification bench (#13) attendent l'instruction.**
Détail de la
tranche O4b (rédigé pré-merge) ;
oracle 663/0 BYTE-IDENTIQUE à CHAQUE étape, suite 688 = 685+3 (compte à jour post-round
4), mutants tués+RESTAURÉS : 25 tags dans o4b-range.test.mjs (M-A..M-X + M-STATE — dont
2 tags non-exécutés justifiés [M-R équivalent, M-T écarté] + 1 équivalence prouvée
non-lettrée [extend_u, bloc M-P]) + 4 dans wasm-window.test.mjs (M-Y/M-Z/M-AA + M-A1,
tous exécutés), fuzzer
3 régions RUN_SLOW après chaque changement d'émission :
- **É0** `5c0d28033` + verrous `0d7038312` : stepRange(i0,i1,cbBase,colStride) remplace
  step ; run = garde+reset+stepRange(0,n,barBase,cap·8) ; advance/warmup = barre →
  SCRATCH 6 cellules en queue d'état (stateWidth+6, barBase===stateBytes préservé,
  SNAP_LAYOUT_VER v2) puis plage-de-1 + RE-ZÉRO d'épilogue (scratch INERTE — invariant
  verrouillé : tout export return laisse scratch = 0). Tests neufs : matrice
  état-parité run(k) ≡ reset+advance×k (k singuliers × hostile) + inertie scratch
  (queue forgée sans effet).
- **É1** `7b25397c5` : colonnes UTILISÉES seules (usedCols dérivé des src du dag —
  composites hl2/hlc3/ohlc4 mappés) + writeIdx HISSÉ (local WL, garde/incréments en
  local, spill i32 4-octets @4 à l'épilogue).
- **É2a-d** `725222da6`/`91d3047ed`/`e77df2f48`/`20586ce3d` : famille CARRY inlinée par
  nœud + cellules hissées (ema/smma/macd ; mcginley/streak/cum/iirhalf/emadaptive/
  fisherv ; kdjs/kvf/supertrend/psar ; cross) — transplantation VERBATIM (args liés par
  barre, ret→local.set+br, labels ik<n>), spill EXACT (i32.store 4 octets, JAMAIS i64).
  Le site supertrend relit lastDir dans la LOCAL hissée (classe « consommateur externe
  d'une cellule hissée » — pareil pour Sd/Q du site bollinger à É3a).
- **É3a-c** `00a814c7f`/`8a58b9142`/`ddb8e7841` : famille RING+SCALAIRES inlinée —
  rings EN MÉMOIRE (loi), scalaires hissés en GROUPES À ADRESSE DYNAMIQUE
  (hoistCellsDyn : So = base + pPI·8 calculée UNE fois par plage — légal, cellule knob
  gelée intra-plage, L6 préservé par re-dérivation à chaque plage-de-1) : slide/stdev/
  boll (anch = M1 = −1 : i64-spill extend_s DIVERGENT ici — mutant M-P), rsi (6
  scalaires, ring de variations par compteur push hissé), winw (wSum read-only `ro`),
  hilo/aroon (déques, scalaires à base STATIQUE borne). Restent PARTAGÉS : wma, cci,
  change, stderr, percentrank (ring-scans purs).
- **É4** `32c178c87` + fixes `42f3b0cc8` : PARAMS PREAMBLE — hook pMemoHook devant les
  accesseurs (pf/pi/val/al/om/dn/m1 + sx/dd stderr), une dérivation (cellule, kind) =
  UNE local de préambule ; nœuds BAR-INVARIANTS (support ⊆ {const, input}, ops pures y
  compris det_*) hissés en locals DÉDIÉES hors A13 (L(id) redirigé, slot jamais écrit) ;
  ordre émis : dérivations → invariants → bases colonnes → WL → hoists état → adresses
  dynamiques. Const : NO-OP prouvé (hook inerte). Contract-neutral (L6 vert). Le param
  sx2 de k_stderr était MORT depuis toujours (découvert par MUTANT SURVIVANT en revue) :
  RETIRÉ (signature 7 params) ; stderr ajouté au sweep runtime.
- **REVUES ADVERSES INTER-STEP (exigence owner de cette session, EN PLUS du scellage
  2-CLEAN de tranche)** : round 1 (É0→É3a) A=1 LOW fixé `4fa5edfae`, B=1 LOW erratum ;
  round 2 (É3b/c) A2 CLEAN 0 finding (mutant M-STATE gt→ge tué par zerosign ±0),
  B2 3 LOW fixés `0cab430e9` ; round 3 (É4) A3+B3 CLEAN, 2 LOW code fixés `42f3b0cc8`.
  Protocole : UN CLONE PAR REVIEWER (/tmp/deque-review-a et -b — le partage d'un clone
  a fait apparaître le mutant transitoire d'A2 dans l'arbre de B2, sans dégât).
- **Instrument neuf** : `scripts/flux-anchor-probe.mjs` `161a41807` (sonde d'ancre seule).
- **DIFFÉRÉ EXTERNE OUVERT — certification perf protocolaire É0→É4** : ancre hors bande
  toute la session (contention externe : visio + session claude concurrente, load ~2-3).
  Payloads drift-valides sans signal de régression (mergé-16 227-230 vs baseline 233 ;
  locals 38→49 à É0, taxes runtime rt-axis --quick ≤ 0 post-É4 en lecture non-certifiée).
  OBLIGATOIRE au re-bench É6 ; sonder d'abord (§0.3), machine calme requise.


**MERGÉ dans wyckoff-game-draft + origin (ff `b9ece3ae5`)** :
- **Slice L SCELLÉE 2-CLEAN** — les 6 verrous (locks.test.mjs) : L1 SNAP-VER ; L2
  TOOLCHAIN-KEY (clé canonique limits.ts — fluxc|binaryen|detmath|features|mode|cap|nmax|
  programId — câblée aux 2 sites IDB, FLUX_ABI supprimée) ; L3 FEATURES-BYTE-GUARD (zéro
  custom section + MVP-strict, mutants du scanner) ; L4 GATE-RESTORE-RESUME (matrice
  instance-FRAÎCHE (k,j) singuliers × corpus hostile, sinks byte + état memcmp) ; L5
  GATE-CHUNK-INVARIANCE (run(k)+advance ≡ run(n), matrice) ; L6 SETPARAMS-MATRIX (contrat
  ratifié épinglé : re-lecture/barre, [1,bound]/lecture périodes, BRUT valeurs, lo/hi au
  reset seul) + **L6bis exception winw ÉPINGLÉE** (alma/hammingMa : table posée AU RESET ⇒
  setParams sans reset = état HYBRIDE jamais convergent — un futur knob-live doit reset
  ou re-poser). FIX en route : `compileDagWasm` ignorait `opts.mode` en silence → type
  verrouillé `Omit<'mode'>` (runtime = `compileDagWasmPack`, sweep compris).
- Docs : FEU VERT RESPEC-V2 gravé (catalogue Decision record + P4.12) ; instruments v1.

**MERGÉ dans wyckoff-game-draft + origin (ff `f09a71e73`, 2026-07-10 ; hash corrigé
S5-B : la coquille « f09a71e7d » ne résolvait pas) — tranche
Q1/Q2/seam/recalibration SCELLÉE 2-CLEAN** (7 rounds de revue adverse Opus sur clone
/tmp : A×4 mécanismes-mutants, B×3 intégration/doc ; 8 findings tous fixés — 2
couverture [mutants d/e survivants → cas (7) dirty-flag + test récence LRU + verrou
a-bis pack/merged], 6 doc [gate 664, recalibration marquée faite, polarités tiering,
copies « double ancre »] ; scellée par A-r6 + B-r4 CLEAN consécutives sur `e00ce57e`,
rebasée `f09a71e7` sur le tip bougé, re-gate complet : tsc 0, test:flux 664, oracle
663/0, npm run check 8785/0) :
- `b02c12595` seam `_sinkScratch` (variante no-store BENCH-ONLY : stores de sinks → une
  cellule fixe ; verrou d'isolation dans wasm.test.mjs : option forgée sur la voie servie
  = INERTE sha-prouvé, artefact scratch détectablement faux) + rigueur benchs (double
  ancre début+fin, bande ±25 % strict, synthétique = 16 scripts-chaînes MERGÉS cu-exacts).
- `65a9df2f7` standard owner gravé (gate 0-finding, clone git pour revues, ancres).
- `12914805c` **Q1 dirty-flag (P1.5)** : `run(data, dataRev?)` — jeton EXPLICITE, même
  jeton fini + même n ⇒ bitCopy des 6 colonnes SAUTÉ. Contrat au code : jamais
  d'auto-détection ; jeton unique PAR DATASET (classe de stale « rev=1 au switch d'actif ») ;
  n≠/NaN/undefined ⇒ copie. Matrice de tests (jeton 0 falsy, mutation-invisible
  contractuelle, ±Inf, restore neutre). CÂBLAGE service = SÉQUENCÉ É4/Slice P (tous les
  chemins batch actuels sont déjà mémoïsés au-dessus de run() — runFor cols.rev,
  runShared par tick : un câblage aujourd'hui = plomberie morte).
- `9d28352d1` **Q2 cache de modules (P1.4)** : étage LRU par service (cap 32,
  `opts.moduleCacheCap` seam de test) entre mem et IDB — entrée {WebAssembly.Module,
  bytes, meta, gate[, slices]}, clé canonique L2 ; `attachCompiledFlux(..., precompiled?)`
  (Module chaud — NativeModule partagé) ; attache LIVE servie du cache (slot.key) ;
  **intégrité IDB différée** : bytesSha posé à l'écriture, vérifié en tâche de fond
  trackée au hit, mismatch/record-pré-Q2 ⇒ ÉVICTION (idbDelete). Tests : compteur RÉEL de
  constructions de Module (sous-classement), étage prouvé par ré-acquisition
  post-éviction SetEntry (9 > MAX=8, idb null), LRU cap=1, intégrité ×2, precompiled ≡
  octets à l'octet.
- `73afd26da` **baselines Slice I** (docs/BENCH-flux-instruments-baseline.md — chiffres
  d'époque ANCIENNE machine, RE-POSÉS pour M4 par `fbaa57ea` : mergé-16 ≈ 233, aroon
  14.2, voir le doc à HEAD ; les LECTURES structurelles tiennent sur les deux machines) :
  courbe de scaling PLATE jusqu'à 24 co-actifs/52 locals (AUCUN genou pré-O4b — critère
  P4.1) ; priorités É4 : aroon ≫ stdErrorBands > wma ≈ kama (M4 ne résout pas < ~2 ns :
  attracteur bimodal V8 par micro-module, documenté) ; plancher de mode ≈ 0 partout =
  taxe 100 % knob ; Δstores petit (M4 : 0.5-4 ns ; ancienne : ~8) ; tiering (falaise
  octets-froids courte ; sur M4 NI les octets NI le post-gate ne servent chaud au
  run#1 — d'où Q2 : retenir l'OBJET WebAssembly.Module, le seul chemin chaud mesuré
  (mesure d'époque commit Q2, ancienne machine)). ⚠ variante
  « no-state » synthétique INVALIDÉE comme plancher (1.4-2× le réel à cu égal —
  sensibilité de forme du modèle cu, documentée) ; vrai plancher = seam no-state,
  différé justifié.

**Instruments Slice I (mergés)** : `scripts/flux-merged-bench.mjs` (+ variantes) et
`flux-runtime-axis-bench.mjs` — double ancre auto-validante (post-`fbaa57ea` : ancre
DÉBUT gate + drift payload ≤ 3 %, ancre fin diagnostique) ; `flux-tiering-telemetry.mjs`
— séquences run#1..10 SANS ancre (mesure des régimes transitoires par construction).
`scripts/flux-byte-oracle.mjs` (663 cas), `flux-spot-bench.mjs` (spots).

## 2. REPRISE EXACTE (dans l'ordre)

1. ~~SCELLER la tranche Q1/Q2~~ **FAIT** (ff `f09a71e73`, voir §1). Protocole de
   scellage éprouvé, à réutiliser tel quel pour CHAQUE tranche suivante : 2 revues
   adverses Opus séquentielles, angles complémentaires (A = mécanismes-mutants ;
   B = intégration/consommateurs/doc-vs-code/hygiène). **Standard : DIRTY = ≥1 finding
   TOUTE sévérité.** Copie = CLONE GIT (`git clone --local --branch deque-extrema
   <worktree> /tmp/deque-review` + symlink node_modules) — JAMAIS rsync (le pointeur
   .git frapperait le repo réel).
   Fix ⇒ streak à zéro. Puis rebase sur wyckoff-game-draft si le tip a bougé + re-gate +
   vérif WIP tracked concurrent = 0 DANS LA MÊME INVOCATION que `merge --ff-only` + push.
2. ~~FUZZER de grammaire (P2.9)~~ **FAIT — SCELLÉ 2-CLEAN ET MERGÉ** (ff `948f9354d`,
   2026-07-10) : src/flux/lang/grammar-fuzz.test.mjs — générateur seedé type-correct
   par construction (treillis dimensionnel SONDÉ sur pièces : pt/vec/num/qty, algèbre
   affine mesurée), N=40 fast + N=2000 RUN_SLOW + FUZZ_SEED, repro région+index,
   différentiel I7 AVEC optDiag=ROUGE (le fallback O0 ne masque plus une divergence
   d'optimiseur — finding MEDIUM de revue), déclencheurs T1 garantis dès la fast-lane
   (mutants des 4 règles actives TOUS tués, 2 côtés de mul-one compris). 6 rounds de
   revue (A×4, B×2), 6 findings fixés. Gate : 666 = 663+3. NOTE MERGE : lint:layers
   était DÉJÀ rouge sur la base (3 violations chart-render du workstream games-chart-api,
   signature prouvée identique avec/sans la tranche) — toutes les autres lanes de
   `npm run check` vertes (test:unit 8875/0). Le mandat d'origine :
   générateur SEEDÉ de sources valides type-correctes par construction (profondeur bornée ;
   terminaux séries/littéraux/input() ; unaires/binaires/cmp/cross/ternaire ; kernels du
   catalogue avec périodes const et input() ; chaînes de lets ; 1-4 plots), chaque
   échantillon → compileDagWasm (la gate I7 embarquée EST le différentiel interp≡wasm≡live
   sur corpus hostile) + une fraction en compileDagWasmPack (runtime+sweep). Suite rapide
   N~40 seedé fixe (déterministe) ; volume N~2000 derrière RUN_SLOW ; FUZZ_SEED env pour
   explorer ; sur échec : imprimer source+seed (repro). Fichier :
   `src/flux/lang/grammar-fuzz.test.mjs`. Sceller (0-finding).
3. ~~Q3 fold det-const (P1.3)~~ **FAIT — SCELLÉ 2-CLEAN ET MERGÉ** (ff `a3d65bd35`,
   2026-07-10) : règle `det-const-fold` dans opt.ts — TOUTE la famille det (log/exp/
   sin/cos/tan/atan + pow/atan2, = DET_WASM_EXPORTS ; natifs et A8 min/max exclus,
   scope-guard verrouillé) pliée en EXÉCUTANT la libm AS ; garde na miroir (2-args
   byte-PORTEUSE testée F1 ; 1-arg byte-redondante, note d'équivalence prouvée) ;
   DETMATH_ID → 'detmath-v1-cfold' (tous caches/packs/snapshots pré-Q3 invalidés) ;
   golden rebuild mis à jour (manifeste seul, octets rsi prouvés inchangés) ; matrice
   bit-exacte ±0/NaN/±Inf/subnormaux + constantes DISCRIMINANTES det≠Math.* par
   fonction ; fuzzer : 30 % du slot déclencheurs = formes foldables (mutant de pli
   divergent tué en fast-lane défaut). Oracle 663 BYTE-IDENTIQUE. Spot M4 :
   choppiness 32.3 → ~27.7 (−13-18 %). 5 rounds de revue (A×4, B×1), 4 findings +
   3 durcissements. Gate : 672 = 669+3. L'ancien mandat :
   foldant `math:log/exp/pow(const)` en EXÉCUTANT la libm AS embarquée (DET_WASM_EXPORTS —
   jamais Math.* hôte : bits différents = illégal). Byte-proof : même fonction même
   argument ⇒ mêmes 64 bits compile-time ou runtime (loi 4) ; la gate I7 le re-prouve par
   compile ; l'oracle 663 (SORTIES) reste vert par construction ; les goldens packHash
   qui contiennent des det-consts CHANGENT — mise à jour justifiée au commit (décision
   owner : FLUXC_VERSION reste '1' intra-v1, changements tracés aux goldens). Edge cases
   à matricer : log(-1)/log(0) (bits NaN/−Inf de LA libm), exp overflow → +Inf, pow(0,0)=1,
   pow(nég, frac), cascades de fold, non-const intouché. Gain visé : choppiness 47→~28
   (spot à re-mesurer avant/après). Sceller.
4. ~~Q4 batch T1 #1 (P2.2)~~ **FAIT — SCELLÉ 2-CLEAN ET MERGÉ** (ff `fa1c95671`,
   2026-07-10) : 5 règles (table 10) — div-pow2 (±2^k, |k|≤1022, détection par bits,
   hlc3 exclu à jamais) + peephole émetteur hl2 ×0.5 / ohlc4 ×0.25 (interp garde ÷,
   valeurs bit-égales, ANCRES LITTÉRALES 4/4/5 contre la dérive symétrique) ; not-cmp
   (3-valué) ; not-not-bool + select-b10 (domaine booléen PROUVÉ {cmp,logic,not,cross},
   verrous forgés contre l'élargissement à select) ; const-fold-mirror (foldPureOp
   SOURCE UNIQUE lowering↔optimiseur, plis %/±0 épinglés en littéral, Kleene
   conservatif). ORTHOGONALITÉ M4 préservée (tout-const → miroir ; /1 → div-one).
   + fix anti-prototype hors-tranche (Q3-B) : 8 tables de lookup à prototype null
   (math.constructor(1) jetait ; dag forgé fn:constructor violait pass-5 interp).
   Oracle 663 BYTE-IDENTIQUE (prouvé non-complice via pristine). Gain M4 honnête :
   micro div-dense −1.8 % (fdiv M4 rapides sous ILP — valeur = cross-machine, nœuds
   réduits, cascades). 4 rounds de revue (A×2+verrous, B×1), 9/9 mutants tués.
   Gate : 680 = 677+3. L'ancien mandat :
   div-par-±2^k → mul (+ peephole
   hl2/ohlc4, JAMAIS hlc3) ; not(cmp)→cmp(¬op) (légal par sémantique 3-valuée) ;
   not(not(x))→x et select(b,1,0)→b SOUS preuve de domaine booléen ; miroir const-fold
   dans opt.ts. Charte par règle (pourquoi IEEE + contre-exemples) + matrice exhaustive +
   budget fuzz. Sceller.
5. ~~O4b É0→É4~~ **FAIT — COMMITTÉ (voir §1)**. L'ancienne recon É0 et le mandat : (XL, 3-5 sessions, spec catalogue P1.1 + ordre
   É0-É6 au §Implementation order). RECON émetteur posée (2026-07-10, wasm.ts à
   `b81a2e098`) : step assemblé à wasm.ts:1688 (`t([i32, f64×6]) → none`, stepVars,
   stepStmts) ; reset :1774 (const-mode zéro-loop) et :1820 (runtime rParts) ; run
   :1827 (`t([i32])→i32`, guard + reset + boucle d'appels step par barre) ; advance
   :1847 et warmup :1862 (`t([f64×6])→i32`, barre en ARGUMENTS) ; beginWindow :1872
   (writeIdx@4 ← 0) ; les 25+ kernels partagés k_* (:525-1372) reçoivent des adresses
   i32 + valeurs f64 en params. SNAP_LAYOUT_VER = 'snap-layout-v1' (wasm-run.ts:36, à
   bumper É0 : scratch 6 cellules en QUEUE d'état, stateWidth+6, barBase === stateBytes
   préservé — le couplage anti-forge de validateMeta). É0 = stepRange(i0, i1, cbBase,
   colStride) avec boucle interne (j=0..i1−i0, i=i0+j rebâti par add ; colonnes
   adressées cb_k + (j<<3), bases par colonne en locals) ; run(n) = guard+reset+
   stepRange(0,n,barBase,cap·8) ; advance/warmup = store barre → scratch puis
   stepRange(bc,bc+1,scratchBase,8) + header. ±0.1 ns attendu (part d'appel 0.04),
   kernels RESTENT des fonctions, état RESTE en mémoire — le refactor pur se prouve
   AVANT tout hoisting (É2+). Gates par étape : I7 + suite + matrice état-parité
   (k ∈ {0,1,p−1,p,2p+1,N}) + continuité mixte + mutants (i64-spill, ±8 epilogue,
   scratch non-écrit, préambule-avant-reset) + chunk-invariance L5.
   order) : É0 stepRange infra ±0 prouvé (bump SNAP_LAYOUT_VER, scratch 6 cellules en
   queue d'état, stateWidth+6, sous SNAP-VER) → É1 used-columns + writeIdx local → É2
   famille carry → É3 ring+scalaires → É4 préambule params (priorités = les taxes du
   BENCH doc) → É5 curseurs dérivés (mesurer d'abord) → É6 warmupRange + re-bench +
   recalibration cost.ts + 2×2-CLEAN. Chaque étape : I7 + suite + matrice état-parité +
   continuité mixte + mutants (i64-spill, ±8 epilogue, scratch non-écrit,
   préambule-avant-reset) + chunk-invariance (L5 = LE test de coupe).
6. ~~É5 curseurs dérivés~~ **MESURÉ ET FERMÉ NO-GO sur M4 (2026-07-10 soir, harnais
   flux-e5-remu-spike, DEUX runs valides bande post-O4b)** : borne SUP par delay
   0.481 ns (2×rem_u + ring load+store + garde) — l'implémentation COMPLÈTE (delay
   cR/cW, S-ring curseur partagé éviction+écriture, winw) a été écrite, prouvée
   byte-identique (oracle 663/0, suite 688) puis A/B-mesurée : perDelay 0.512-0.517
   POST-curseurs (pas de baisse — l'udiv M4 ≈ 2 cycles ≈ le wrap-select qui le
   remplace, et les +2 locals/delay pèsent sur la regalloc en densité synthétique),
   spots choppiness/fisher/sma inchangés au bruit près. REVERTÉE (jamais committée).
   Même classe que le vécu Q4 (« fdiv M4 rapides sous ILP ») — la valeur résiduelle
   serait CROSS-MACHINE (udiv 10-20 cy sur cœurs plus vieux) mais le coût locals
   n'est pas nul : **OWNER-ASK consigné** (ré-ouvrir É5 seulement sur évidence d'une
   machine cible où udiv pèse, avec le harnais committé comme instrument). Les
   exclusions documentées tiennent : rsi pushSlot (slot mort post-graine), déques
   (mouvement variable), kernels partagés.
7. **É6** : ~~warmupRange~~ **FAIT (acae75777 + fixes round 4)** — l'API construite est
   **warmupRange(n)** (n ≤ cap barres lues des colonnes re-remplies par l'hôte, origine
   = barCount ABSOLU — le (from,to) du catalogue a été REJETÉ : un `from` d'API serait
   une surface de désynchronisation d'état ; sentinelle writeIdx=cap+1 ; n=0 no-op
   TOTAL wasm ET hôte ; gardes n<0/n>cap → 1 ; handle avec fallback par-barre pour les
   octets pré-É6, jeton Q1 invalidé sur le chemin batch seul). ~~docs~~ **FAIT**
   (DESIGN-flux-wasm-runtime §5 as-built). ~~RE-BENCH~~ **FAIT ET CERTIFIÉ** (`6592a0998` — double-run
   valide bande recalibrée : mergé-16 190.6/190.0 vs 233 = −18.5 %, scaling PLAT à 215
   locals, taxes runtime ≈ 0, BENCH doc §0bis ; le différé « certification É0→É4 » du
   §1 est SOLDÉ). ~~recalibration cost.ts~~ **FAITE** (même commit — intercepts O(1)
   effondrés mesurés, seuils MW tiennent, suite verte). RESTE : **SCELLAGE 2×2-CLEAN
   de LA TRANCHE ENTIÈRE** (2 rounds × 2 revues adverses Opus, clones SÉPARÉS, zéro
   finding toute sévérité, fix ⇒ streak 0 — round S1 fait : 3 findings doc fixés ici
   même, round S2 = le premier des 2 CLEAN consécutifs requis) ; puis fetch + rebase
   si tip bougé + re-gate + vérif WIP=0 DANS LA MÊME INVOCATION que merge --ff-only
   dans wyckoff-game-draft + push. RETROFIT identifié (revue B4, à
   câbler en vague-2 avec Q1) : la marche cold-seed d'engine-core.ts:315 (réf HISTORIQUE pré-#12d — la couture vit à coldCompute/replay, cf. §2.10 (d)) est LE premier
   consommateur client de warmupRange (boucle warmup par-barre existante) — chunking à
   préserver aux frontières K de checkpoint.
8. **Slice F — latence (EN COURS, commits sur deque-extrema, merge au scellage de
   tranche)** :
   - ~~P2.12 transport de Module~~ **FAIT** (`580c82191`) : CompiledFlux.wasmModule
     retenu par l'attache ; réponse compile (3 bras ok) + FleetTask/PartTask/RunMsg
     transportent le Module (clone structuré, NativeModule V8 partagé, code TurboFan
     de la gate compris) ; service et mw-worker le préfèrent en `precompiled`.
   - ~~P3.4 no-sync-compile~~ **FAIT** (`35d1c9c2e`) : safeModuleAsync via
     WebAssembly.compile sur les 4 sites service ; safeModule sync SUPPRIMÉ.
   - ~~Revue inter-step F1~~ **PURGÉE** (`cd6026778`) : A 3 MEDIUM (preuve P2.12
     aveugle à l'API async ; invariant P3.4 sans assertion sync-vs-async ; GEL SYNC
     RÉSIDUEL de l'attache live sur éviction modCache — fixé par
     `mc?.module ?? slot.mod.wasmModule`) + B 1 LOW (mkRun sans `module`) + B-obs
     (preuve flotte zéro-recompile committée). Mutants M-F1a/b/c tués+restaurés.
     Suite 691 = 688+3.
   - **P2.8 gate wall-clock : MESURÉ ET FERMÉ NO-GO (2026-07-10 soir, instrument
     `scripts/flux-gate-breakdown.mjs` committé, somme-contrôle 98-99 %)** — la
     prémisse du catalogue (« la gate 3-jambes domine le compile mergé ») est FAUSSE
     post-O4b sur M4 : l'ÉMISSION binaryen domine PARTOUT — mergé-16 92.7 % (141 ms
     sur 152), spot 90 %, packs 64-85 % (même au profil sweep ×16 combos l'oracle ne
     pèse que 7.9 %). Le memo d'oracle catalogué (b) plafonne à ~4.5 ms/compile
     mergé (~3 %) — le −40-70 % catalogué présupposait une domination de gate qui
     n'existe pas (même classe que le « −13 ns/kernel » fermé par P2.10). (a) jambe
     interp parallèle ≤ 3 % du chemin critique ; (c) hostile-short-first : les
     segments du corpus sont un RÉCIT ORDONNÉ (A2 trou-final → A3 graine plate → A4
     rampe, prouvé sur pièces) — le réordonnancement est sémantiquement interdit ;
     la seule variante honnête (jambe mixte courte d'abord) économiserait des ms en
     cas d'ÉCHEC seulement. AUDIT du partage d'oracle (mandat handoff) : nominal
     sans redondance (1 oracle/corpus, merged = 16 solos ×1, pack = 1/combo) ; seule
     redondance = recompute au FALLBACK O0 (opt écarté — événement rare et bruyant
     en CI), pas rentable à câbler. **OWNER-ASK consigné : le levier compile réel est
     l'ÉMISSION (hors charte P2.8 « zéro changement d'émission », hors catalogue) —
     candidat item nouveau [émission binaryen : construction IR/validate/emitBinary
     à profiler] SI la latence compile brute devient un objectif ; P2.7 la MASQUE.**
   - ~~P2.7 Flying Start~~ **VÉRIFIÉ AS-BUILT + VERROUILLÉ (2026-07-10 soir)** — le
     mécanisme catalogué (interp-first au submit, compile+gate en fond, swap par
     replay au boundary suivant) EST l'architecture étape-4/6 + S4-P2 + M2b déjà
     mergée, vérifiée sur pièces : make() re-sondé À CHAQUE pull values()
     (engine-core:276), miss ⇒ def.compute → runFor → wasmRunner null ⇒ runDag
     INTERP sert (indicator.ts:351-355, mémoïsé par (cols, rev, cfg)) ; post-ready
     le pull suivant upgrade (stepper + cold-seed persistant S4-P2 = le « replay
     run(n) » du catalogue) ; tick/setLive ne touchent que le bundle (ingestion de
     barres) + bump de rev — ni l'un ni l'autre n'appelle la compile. AUCUN chemin
     ne bloque sur la compile. Verrou EXPLICITE ajouté (flux-engine.test.mjs « P2.7
     Flying Start ») : identité du serveur par stats (liveNulls/runnerMisses ≥ 1,
     runnerServes = 0 pendant la compile ; liveMakes ≥ 1 après) + colonnes SERVIES
     byte-identiques à travers le swap ; mutant M-F2a (premier-paint supprimé
     engine-core) tué + restauré. Masquage chiffré (breakdown §4 BENCH) : compile
     mergé-16 152 ms masquée ; premier paint interp ≈ 103 ns/barre/script → fenêtre
     5k ≈ 0.5 ms/script, historique 200k entier ≈ 21 ms/script (mémoïsé par rev).
     ZÉRO code produit nouveau — l'item se solde par des verrous + la mesure.
   - ~~P3.5 pool de compile-workers~~ **FAIT** (`ced9da454`) : workerTransport
     généralisé en POOL exporté (2-4, ruling « cap 2 mobile » : compilePoolSize(hc)
     = hc ≥ 8 ? 4 : 2, navigator absent ⇒ 2) — LAZY à CROISSANCE SUR CONTENTION
     (séquentiel = 1 worker vivant réutilisé, zéro heap binaryen gratuit ; burst =
     spawn de slots froids jusqu'au cap ; les mergés restent UN job). Isolation
     d'erreur par-slot (l'ancien mono-worker échouait TOUT le pending), idle =
     terminaison du pool ENTIER, dispose règle tout + interdit le respawn, pick
     avant l'enregistrement pending (un new Worker qui jette ne laisse pas d'entrée
     orpheline). Opts : compileWorkers (override) + compileWorkerCtor (seam).
     4 tests (burst/routage désordre/erreur par-slot/idle-dispose + câblage service
     à réponses retenues), mutant M-F2b (croissance supprimée) tué par les 4,
     restauré. Suite 696 = 693+3.
   - **Round F2 de revues inter-step** (A mécanismes+mutants / B intégration+docs,
     clones séparés, tip ced9da454) : couvre cd6026778 + 71467761d + f92849ac0 +
     ced9da454. **B : RENDU — 1 seul LOW** (précision de formulation du présent
     handoff « tick/setLive ne font que bumper rev » → corrigée ici même ; tout le
     reste vérifié CLEAN : chiffres BENCH ≡ handoff ≡ commits, catalogue INTACT,
     pool sans conflit de seams, worker de compile sans état module-scope, gates
     reproduites 696 = 693+3 + oracle 663/0 dans le clone). **A : RENDU — 1 seul
     LOW, FIXÉ** : mutant M-e (`settle` sans clearTimeout) SURVIVAIT — pas un
     rouge mais un HANG de suite (fuite de timers 90 s, mal triable) ; verrou
     ajouté (spy timers globaux, signature de délai unique 77 777 ms — M-e tué en
     rouge franc, restauré). Le reste CLEAN : 8/8 scénarios adversariaux du pool
     (timeout+réponse tardive, throw sous contention SANS pending orphelin — le
     « pick avant pending » prouvé par discriminant —, dispose en vol, onerror du
     slot remplacé [garde d'identité], réentrance sync, size=1, throw au 1er
     spawn) ; reject du transport capté par les 3 callers ; P2.7 déterminisme plus
     fort que revendiqué (l'IIFE suspend au 1er await crypto) ; instrument P2.8
     fidèle (capacity/maxNodes/T1 vérifiés, NO-GO robuste au bruit --quick) ;
     5 autres mutants pool tous tués. **ROUND F2 PURGÉ** (suite 697 = 694+3).
   - **Scellage — round S1 (tip ced9da454+332aec6db)** : B CLEAN (diff total justifié,
     docs≡code à la lettre, catalogue intact, gates reproduites ; observation bénigne :
     la période contient aussi 3fa695fb9, bookkeeping handoff docs-only pré-tranche).
     A DIRTY — **1 MEDIUM RÉEL, FIXÉ** : kickPart reconstruisait les PartTask SANS
     copier raw.module → le forward flotte (kickFleetRun) était du code MORT, chaque
     worker MW recompilait les octets (single ✓, set-mono ✓, partition ✗ — la claim
     P2.12 « zéro recompile par worker MW » était fausse sur ce chemin ; correctness
     I7 intacte). Fix : spread `raw.module instanceof WebAssembly.Module` dans le
     parse (forgé ⇒ fallback octets) + verrou e2e flotte (RunMsg porte le Module +
     zéro compile worker pendant le lot, couture 2 API) ; MUTANT M-S1a (spread
     retiré) tué + restauré ; 5 mutants de scellage A tous tués (attach ignore
     precompiled, réponse sans module, routage inflight du mauvais slot,
     compilePoolSize inversé, safeModuleAsync qui re-jette). Suite 698 = 695+3.
     **STREAK À ZÉRO** ⇒ il faut S2 puis S3 CLEAN consécutifs.
   - **Round S2 (tip 508e0ebab) : DOUBLE CLEAN** — A : fix kickPart à la loupe
     (forgeage instanceof contenu par la frontière structured-clone — un Module
     menteur ne TRAVERSE PAS un vrai worker ; precompiled≠bytes inatteignable par
     provenance atomique du producteur ; verrou e2e jugé déterministe/non-vacueux,
     12/12 runs) ; 4 mutants neufs tués (kickFleetRun null, mw-core ignore module,
     double-post flotte, idle mono-slot) + M2a-4 survivant JUGÉ hors-tranche (garde
     pré-existante). B : chaîne de transport tracée VIVANTE jusqu'au worker, doc
     §2.8 cohérente post-fix, M-S1a rejoué tué/restauré.
   - **Round S3 (tip 508e0ebab) : A CLEAN / B DIRTY 1 LOW — FIXÉ ⇒ STREAK 0.**
     A (angles neufs) : protocole réel de flux-compiler-worker piloté sur 6 branches
     (module posté sur CHAQUE bras ok ; le transfert des bytes ne détache PAS le
     Module cloné — prouvé structuredClone+MessageChannel) ; shim mw-worker-browser
     traversé module non-null ; IDB×pool 2 clés en burst sans interférence
     (bytesSha ≡ sha256) ; dispose pendant vols+idbPut propre ; fuzzer fast-lane
     vert ; 5 mutants neufs tués. B (périmètre repo entier) : ZÉRO consommateur des
     surfaces touchées hors src/flux (grep exhaustif) ; test:unit GLOBAL 8961/0 ;
     lint:layers 0 ; §6 exécutable à sec — SAUF le compte de tests périmé
     (696 = 693+3 au lieu du réel) = LE finding LOW.
   - **Fix post-S3 (ce commit) — TOUT purgé, zéro différé (ordre owner)** :
     (1) comptes §6 et §3 rafraîchis (le §3 était périmé PRÉ-tranche, même classe) ;
     (2) verrou M2a-4 committé (l'idle ne s'arme pas avec un vol : 2 vols, settle
     d'un, l'autre survit à idleMs — mutant garde-retirée TUÉ, restauré) ;
     (3) verrou M-S3c committé (jambe module-non-null à travers le shim browser
     dans S1b : zéro recompile + colonnes ≡ témoin — mutant shim-strip TUÉ,
     restauré). Suite 699 = 696+3.
   - **Round S4 (tip f911e174e) : DOUBLE CLEAN** — A : delta f911e174e jugé
     correct/non-flaky (timings idle prouvés ordre-d'échéance libuv, 30/30 + 20/20
     sous CPU saturé ; try/finally des coutures sain) ; mutants documentés rejoués
     tués ; 2 mutants NEUFS tués (plancher Math.max(1,·) du pool via harnais ;
     `module: t.module ?? null` de la flotte) ; compileWorkers forgés
     {0,-1,NaN,1.9} plancher sûrs ; RunMsg.module hostile ×8 formes → done{error}
     gracieux ; whenIdle sous tempête de 50 kicks sans hang. B : comptes
     691→…→699 TOUS vérifiés par checkout+run de chaque tip ; blame de la garde
     idle = pré-existante confirmé ; hygiène delta propre. Observation hors-tranche
     (info owner) : moduleCacheCap=NaN désactive l'éviction LRU — seam de test de
     confiance, pré-tranche (9d28352d1), à durcir post-merge.
   - **Round S5 (tip f911e174e) : DOUBLE CLEAN — LA TRANCHE TIENT SON 2×2-CLEAN
     (S4+S5 consécutifs, zéro finding).** A (reconstruction INDÉPENDANTE, rapports
     précédents non lus) : les 3 promesses de latence vérifiées sur pièces — (i)
     zéro compile sync au main (les 3 `new WebAssembly.Module` de src/ tracés :
     gardé precompiled / pack-verify node-only / det-math one-shot) ; (ii) Module
     gaté réutilisé sur CHAQUE chemin de serve (single/set/partition/live/IDB-hit,
     câblage un par un) ; (iii) premier paint sans await de compile. 3 mutants de
     confirmation tués par les verrous en place ; 2 scénarios tordus inventés
     CLEAN (mort d'un worker du pool en vol = isolation stricte ; 2 services
     concurrents même IDB = byte-identiques sous course, 3e session zéro spawn).
     B (merge-readiness) : RÉPÉTITION GÉNÉRALE du merge à blanc dans le clone —
     ff-only PASSE (715784345..f911e174e, 12 fichiers +1028/−81), `npm run check`
     COMPLET post-merge VERT (8962 = 8938 pass + 24 skip / 0 fail, exit 0) vs base
     8951/0 : delta = exactement les +11 tests de la tranche ; 11 messages de
     commit jugés honnêtes ; aucun artefact ; mémoire du programme sans
     contradiction. Fuzzer fast-lane vert (les 2 agents).
   - ~~MERGE~~ : voir §1 (fait dans la foulée du scellage — fetch, puis REBASE de
     la chaîne F sur le tip bougé `bfa39ce64` [réconciliation games-P4/zones-S8 :
     jumeaux f911e174e→11c992f52 etc., contenu flux byte-identique — précisé S5-B
     round 5], re-gate complet sur le tip final, WIP=0 même invocation que
     ff-only, push).
9. **Slice P — packs & footprint (EN COURS, commits sur deque-extrema)** :
   - ~~micro-item hérité~~ **FAIT** (`1a9aa8de5`) : garde moduleCacheCap non-fini.
   - ~~P2.1 det_fmod~~ **FAIT — GO mesuré** : le `%` passait par le DERNIER trampoline
     JS (`(x,y)=>x%y`, wasm-run defaultDetImports). detFmod ajouté à la libm AS
     (det-transcend.ts, regen build-det-math) : l'AS `%` f64 = NativeMath.mod (port
     musl, algorithme entier EXACT) + **canonicalisation NaN DANS l'AS — trouvaille
     du spike : la NaN fabriquée (x=±Inf, y=±0) porte un signe NON-DÉTERMINISTE
     cross-moteur (2 divergences/1M paires sans la garde, 0 avec)**. Bit-identité
     % JS ≡ det_fmod prouvée : matrice 1M paires + la gate I7 de CHAQUE compile
     (interp % JS vs wasm AS) + tests committés (matrice hostile + 20k seedé + bits
     NaN canoniques qui tuent un regen sans garde). defaultDetImports = spread pur
     de DET_WASM_EXPORTS (mutant M-P1a trampoline rebranché : TUÉ, restauré).
     DETMATH_ID → 'detmath-v2-fmod' (artefacts en cache invalidés délibérément) ;
     GOLDEN_PACKHASH bumpé (manifeste seul — octets émis STRICTEMENT inchangés,
     oracle 663/0). PERF A/B (ancre en bande 0.088/0.070, 4 runs entrelacés) :
     **~20.2 ns/appel (JS) → ~9.8 ns (AS direct) = −52 %** ; cost.ts bin:% recalibré
     au harnais officiel (voir la ligne pour la valeur). Préparation obligatoire de
     la migration chart→flux (sessions/pivots : % chaud).
   - ~~P2.4 reset-vif~~ **FAIT — −97 % mesuré** (reset 28.5 µs → 0.8 µs sur un module
     8 kernels fenêtrés à knobs NON bornés, 860 Ko d'état — payé à chaque run() et
     fenêtre M5). Le reset RUNTIME zéroe PAR NŒUD borné par la géométrie runtime-p :
     familles PROUVÉES routées explicitement — CONTIG (sma/sum/stdev/rsi/boll : les
     dynStore d'init adressent (p+k) donc les scalaires FLOTTENT ; rings purs
     wma/cci/change/stderr/percentrank) via sonde d'affinité sur stateCellsOf
     (a=state(0), b=state(1)−state(0), vérifiée à state(7) ET à l'allocation) ;
     DÉQUE (highest/lowest p, aroon p+1 — sous-régions à bases FIXES à la borne :
     têtes vives des 2 rings + 3 scalaires) ; WINW (alma/hamming : ring vif seul,
     poids+wSum réécrits par la table) ; **défaut = plein-span CONSERVATEUR pour
     tout kind knobbé non listé**. Le pare-feu sweep a ATTRAPÉ au dev la géométrie
     déque naïve (span contigu faux — leçon : « sub-bases unchanged » du catalogue).
     Stale documenté : le blob de snapshot devient HISTOIRE-DÉPENDANT (test dédié :
     sorties chaud≡frais≡interp à l'octet PENDANT que les blobs divergent ; parité
     advance ; mutants M-P2a revert-plein-span et M-P2b scalaires-déque-sautés
     TUÉS+restaurés). Golden runtime bumpé (octets du reset changent, const
     intouché — oracle 663/0) ; fuzzer 3 régions RUN_SLOW vert.
   - **Round P2 de revues (a5046df60) : A CLEAN / B 1 LOW FIXÉ ici.** A : géométrie
     vérifiée kernel-par-kernel (scans partagés compris), PAS d'OOB possible
     (clamp [1,bound] = allocation prouvé), 10 mutants neufs — 4 TUÉS sur les
     parties porteuses (scalaires CONTIG/déque, naUntil, M10 = géométrie contiguë
     naïve sur highest qui REPRODUIT le bug de dev), 6 survivants ÉQUIVALENTS
     documentés (rings déque/winw écrits-avant-lus ⇒ leur zéro est une ceinture
     conservatrice ; la sonde affine rejette d'elle-même un kind à état fixe
     mal-listé ; scratch gardé pour l'invariant inerte) ; énumération des
     29 kernels : AUCUN kind à état n-dépendant hors des 3 listes. Observations :
     le classement des familles est un invariant maintenu-main adossé au sweep
     (une déque mal-listée n'est attrapée QUE par lui — il l'a fait 2×). B : LOW =
     l'instrument de mesure n'était pas committé (contra précédent É5) — FIXÉ :
     scripts/flux-reset-bench.mjs (imports relatifs, protocole base-vs-tip en
     en-tête, 0.8 µs reproduit) + BENCH §6 le cite + note d'histoire-dépendance
     du blob ajoutée au DESIGN runtime (découvrabilité). Consommateurs de
     snapshot/restore TOUS tracés (checkpoint-store indexe par slot/barre, jamais
     par contenu ; restore intégral ; aucun hash/dédup de blob nulle part).
   - **P2.5 DSL-bounds FAIT** : un knob de LONGUEUR sans hi déclaré reçoit
     `implicitLenHi(def) = min(max(5·⌈def⌉, 500), N_MAX)` (limits.ts, constantes
     LEN_BOUND_K/FLOOR) et se comporte ENSUITE comme borné-déclaré — prouvé À
     L'OCTET (`input(14, 1)` ≡ `input(14, 1..500)` : mêmes octets, même méta).
     « Quels inputs sont des longueurs » = UN point de vérité partagé
     (KERNEL_LEN_SLOTS [macd 0,1,2 + 20 kernels slot 0] + lengthInputIds, dag.ts),
     consommé par les TROIS moteurs (interp, interp-live, resolveDag fold-const +
     knobs runtime) ET l'UI (indicator.ts : le slider plafonne à la borne
     effective). Cap = CONSTANTE N_MAX, jamais le nMax de cible (invariant §3.2.7
     « nMax ne touche aucun octet » préservé — browser ≡ serveur) ; knob-VALEUR
     intouché (hi absent = pas de clamp) ; FLUXC_VERSION='1' épinglé owner (pas de
     bump — intra-v1 tracé aux goldens) ; golden INTACT (source à bornes
     déclarées) ; oracle 663/0 BYTE-IDENTIQUE (0 input dans le corpus). Footprint
     MESURÉ : 8-kernels non borné 860 Ko → 43.2 Ko (×19.9 — le ×20 catalogue,
     BENCH §7) ; le sweep de gate atteint désormais la borne PLEINE (hi fini
     ≤ CEIL 2048) — le mutant « wasm sans borne » meurt À la gate embarquée.
     6 mutants TUÉS+restaurés (M-P5a wasm / M-P5b interp / M-P5c table macd /
     M-P5d formule K / M-P5e live / M-P5f UI — un par surface porteuse). Le test
     « knob non borné = N_MAX » RÉÉCRIT en test P2.5 (spec change assumé, GO
     owner) ; l'instrument reset-bench re-géométrisé en hi=10000 DÉCLARÉ
     (pire-cas préservé, 860 Ko / 0.8 µs reproduits) ; consommateurs annexes
     jugés : opt.ts RULE_SMA_TO_SUM garde déclaré-seul (conservateur sain),
     planner A13 'dyn' intouché (le live alloue à la p réelle — mieux que
     statique-à-la-borne), infer inchangé (acceptation invariante). Spec
     consignée : DESIGN-flux-wasm-runtime §2.3 (DESIGN-flux-lang v1 épinglée à
     vie — modèle éditions, ruling résolu). **+ CEINTURE lo (audit propre
     post-commit, avant les verdicts P3)** : la borne implicite plancher aussi à
     ⌈lo⌉ — un lo déclaré > formule produisait un méta contradictoire
     {lo:600, hi:500} et une gate rouge (interp p=lo vs wasm p=bound).
     INATTEIGNABLE en source légale (infer rejette def<lo, wart #13 ⇒
     K·⌈def⌉ ≥ ⌈lo⌉) — ceinture pour les appelants qui ignorent les diagnostics
     et les dags forgés ; test défensif via lowerToDag-diagnostics-ignorés +
     mutant M-P5g (plancher retiré → gate rouge) tué+restauré.
   - **Round P3 de revues (37c10f06a) : A DIRTY (2 MEDIUM + 2 LOW, 12 mutants
     neufs, 3 survivants non-équivalents) / B DIRTY (1 MEDIUM + 4 LOW) — TOUT
     PURGÉ ici.** Convergence A-F1 ≡ B-F2 (cost.ts lenOf = 5ᵉ lecteur de hi non
     recensé : deux programmes byte-identiques coûtaient ×4.75 différent — FIXÉ,
     borne effective via KERNEL_LEN_SLOTS slot 0 + tests d'égalité). B-F1 MEDIUM
     (infer.trackLen : maxLen d'un knob de longueur non-borné restait nMax →
     manifeste 10000/100000 au lieu de 500, capacité gonflée, refus browser
     injustifié d'un pack serveur — FIXÉ : champ lenHiImplicit posé au site
     input, SEUL lecteur litNat→trackLen [acceptation INVARIANTE], maxLen=500
     browser≡serveur prouvé, test limits réécrit [il épinglait l'ancienne
     sémantique]). A-F2 MEDIUM (table recensée-main = seconde vérité sans filet,
     mutant « stderr retiré » survivait — FIXÉ : KERNEL_LEN_SLOTS DÉRIVÉE de
     KERNELS.freeParams [la vérité que call() applique déjà aux longueurs const],
     contenu épinglé par test ; M-A5' freeParams-corrompu TUÉ). A-F3 LOW (⌈def⌉
     non couvert — assertion 100.2 → 505, M-A3 ceil→floor TUÉ). A-F4 LOW
     (lo>hi-effectif constructible via def>N_MAX, ordre lo-avant-hi porteur non
     testé — test lockstep `input(20000, 15000)` : rejet miroir 3 moteurs sous
     lo, p=10000 au-dessus ; M-A9 live-hi-avant-lo TUÉ ; durcissement infer
     « def de longueur ≤ N_MAX » consigné possible, NON pris [acceptation
     gelée, comportement prouvé cohérent]). B-F3 LOW (« sweep : hi ≤ 2048 »
     sur-généralisé — BENCH §7 corrigé + portée ÉMETTEUR de la byte-identité
     précisée [chemin T1 : RULE_SMA_TO_SUM déclaré-seul peut différencier]).
     B-F4 LOW (raison du garde opt.ts périmée — réécrite : déclaré-seul
     VOLONTAIRE, extension = future vague T1). B-F5 LOW (« intra-v1 tracé aux
     goldens » non exercé par P2.5 — GOLDEN-2 `rsi(close, input(14))` scellé
     327b8fdf… dans rebuild.test : toute évolution de la borne casse LÀ ; + note
     purge IDB dev). Gates post-purge : tsc 0, 708 = 705+3, oracle 663/0 ;
     AUCUN changement d'émetteur dans ce round (fuzzer non re-dû — couvert au
     commit P2.5).
   - **Round P3bis (fixes 77b843673 + db87450b4) : DOUBLE CLEAN.** A : 9 mutants
     neufs (5 tués, 4 équivalents PROUVÉS — pose inconditionnelle court-circuitée
     par n ; loSeen inerte sur domaine légal = ceinture de symétrie volontaire ;
     jambe psar du garde isLen inobservable tant que b_psar=0 ; ordre ??
     redondant) ; axes tenus : fuites lenHiImplicit (contagion Neg/nz
     inoffensive — les longueurs calculées sont rejetées au dag), 4 sites
     trackLen exhaustifs, miroir cost exact (macd/psar b=0 sondés), dérivation
     ≡ interp 1:1. B : 12 claims vérifiés (golden-2 rebuild ×2 cross-process ;
     vieux pack pré-fix → verify échoue PROPREMENT « manifeste.maxLen 10000 ≠
     source (500) » ; régime capacité = normal, pas de régression). Observations
     purgées (db9c7940a + 7ccc6a67c) : census §2.3 complété (cost/infer/golden-2
     cités — la classe « 5ᵉ lecteur »), prose du chemin référentiel corrigée
     (Let/Ident = identités, AUCUN strip sur ce chemin), et PRÉ-EXISTANT fixé :
     le maxLen d'un hi fractionnaire légal (200.5) était non-entier ⇒ pack
     construit puis INVALIDÉ au chargement — désormais ⌈hi⌉ (= l'allocation
     réelle), mutant revert-ceil tué+restauré. Gates : tsc 0, 708 = 705+3,
     oracle 663/0. **P2.5 : CHAPITRE CLOS (P3 purgé + P3bis double CLEAN).**
   - **RULINGS CLOSED-PACK FAITS** (décisions §5, closed-ONLY — refus total sur
     open [verify recompile en NOMINAL : un open scellé/neutre honnête serait
     accusé de mentir], ZÉRO clé de manifeste [schéma fermé intact, verify
     jamais concerné : closed n'a pas de source]) : (1) labelPolicy 'neutral'
     par DÉFAUT closed — label = alias authoré (`plot … as nom`) sinon jeton
     `s{i}`, names (champs de record/idents = STRUCTURE) → jetons `s{i}.a/b/…`,
     présentation fonctionnelle (kinds) et cosmétiques authorés inchangés ;
     LINT (jamais refus) si alias/titre ∈ catalogue (KERNEL_IDS ∪
     KERNEL_FIELD_NAMES [dérivé de KERNELS, anti-drift] ∪ MATH_FN_NAMES),
     retourné `lints[]` + stderr CLI ; 'authored' explicite closed = souverain.
     (2) mode RUNTIME par défaut (déjà l'état — consigné) + sealedSettings=true
     opt-out CONST : défauts foldés, params [], méta sans paramCells,
     gate.paramSweep=1, run ≡ interp aux défauts À L'OCTET, octets ≠ runtime,
     déterministe. CLI : --label-policy/--sealed-settings (validation frontière
     JS) + lints sur stderr (le JSON --seal reste dernière-ligne pour la gate
     rebuild). 3 tests writer (+3 = 711), 5 mutants MU1-5 TUÉS+restaurés
     (défaut neutral perdu / names passthrough / lint désarmé / sealed ignoré /
     garde open retirée), goldens INTACTS (open authored = byte-identique),
     oracle 663/0. Doc : DESIGN runtime §2.4 (rulings consignés au trust model).
   - **Round P4 de revues (73ed8836f) : B CLEAN (fidélité au ruling point-à-point,
     verify n'accuse jamais un closed, goldens rebuild verts, CLI exercée) /
     A DIRTY — 1 HIGH + 1 MEDIUM + 2 LOW + 5 mutants survivants, TOUT PURGÉ ici.**
     F1 HIGH (central) : module/meta.json embarquait CompiledMeta.sinks[].label/
     names BRUTS — la structure cachée au manifeste voyageait EN CLAIR dans le
     MÊME artefact et ressortait par l'API (openFluxPack(...).run().sinks[].names
     = macd/signal/hist) — FIXÉ : sous 'neutral' le méta LIVRÉ porte les MÊMES
     labels/names que la présentation (manifeste ≡ méta ≡ API, une vérité ;
     kinds/colOffsets/attache intacts ; wasm sans noms — prouvé A par scan).
     F2 MEDIUM : le lint couvrait le registre INTERNE — les vanity-aliases
     PROBABLES (stochastic/ichimoku/tenkan…, compositions dissoutes au lowering)
     passaient sans lint — FIXÉ : BUILTIN_SURFACE_NAMES (133) +
     BUILTIN_FIELD_NAMES (55, extraction mécanique des rets records) exportés
     d'infer, catalogue = surface ∪ interne ∪ champs ∪ math. F3 LOW : alias en
     forme de jeton (« s0 » sur un autre sink) = collision silencieuse — lint
     dédié (l'alias = son propre jeton reste inerte). F4 LOW : le manifeste d'un
     pack SCELLÉ portait maxLen = ⌈hi⌉ du knob EFFACÉ (loader sur-exigeant +
     fuite résiduelle) — FIXÉ : compileDagWasm expose maxLen (résolu aux
     défauts), manifeste scellé = 14 pas 100. Les 5 mutants survivants de A ont
     leurs kills : MUT-A fallback ≥26 (jetons s0.26+), MUT-C log, MUT-D title,
     MUT-G casse, MUT-I fantôme couleur — TOUS re-exécutés TUÉS + 3 mutants
     neufs des fixes (M-F1'/F2'/F4') tués+restaurés. Observation A consignée :
     refLines/paneRange sont OP-DÉRIVÉS (OP_META par nom — rsi→[30,70]),
     fonctionnellement requis au rendu, signature d'op assumée (a11y/cssClass,
     eux, kind-purs vérifiés). Gates : 713 = 710+3, oracle 663/0, goldens
     intacts (open inchangé ; golden-2 runtime : manifestMaxLen = opts.maxLen).
   - **Round P4bis (fixes f692c8a54) : A DIRTY (1 MEDIUM + 1 LOW — le code des
     4 fixes prouvé fonctionnellement correct sur tous ses angles : appariement
     1:1 sous T1 empirique + inspection des 3 transforms, extraction de surface
     exhaustive [scan mécanique ≡ 133/55, zéro ret arg-dépendant], maxLen
     opt≡O0) / B DIRTY (1 LOW doc) — TOUT PURGÉ ici.** A-F1 MEDIUM : les clauses
     multi-sink et canal-couleur du méta livré n'avaient AUCUN kill (mon test
     était macd mono-sink sans couleur — 2 mutants survivaient : names-direct et
     appariement i+1) — FIXÉ : test E2 4-sinks (sma·1 T1-RÉÉCRIT + macd + plot
     coloré + plot), appariement méta ≡ manifeste par indice ∀i, méta couleur
     ['s2.a', null] longueur EXACTE, API run() bout-en-bout ; MUT-1/MUT-2
     re-exécutés TUÉS. A-F2 LOW : shippedMeta s'exécutait HORS du try de
     totalité (dag forgé names=42 → TypeError au lieu de {ok:false}) — FIXÉ :
     calcul déplacé SOUS le try + test dag-forgé + mutant M-TRY tué (vécu :
     git checkout pour restaurer un mutant a AUSSI annulé le fix non-committé —
     re-posé, leçon consignée). B-LOW : le DESIGN §2.4 ne nommait pas le canal
     méta (le trou F1 re-creusable par un futur lecteur) — FIXÉ : bloc rulings
     réécrit (manifeste ≡ méta ≡ API, wasmHash-identité neutral/authored,
     catalogue de surface, lint jeton). Observations consignées : kernel-less
     scellé maxLen 2 vs runtime 0 (cosmétique, les deux valides) ; lint S0-casse
     conservateur ; hypothèse « constructeurs purs » de l'extraction documentée
     au code (à re-vérifier à l'ajout d'un builtin à ret record arg-dépendant).
     Gates : 715 = 712+3, oracle 663/0, tsc 0. **RULINGS : CHAPITRE CLOS — tout
     le CONTENU de la tranche P est livré et revu.**
   - **SCELLAGE round 1 (tranche ENTIÈRE 50b1d8457..75b038208, 15 commits,
     2026-07-11)** : A DIRTY (1 MEDIUM + 1 LOW) / B DIRTY (2 LOW doc) — TOUT
     PURGÉ. **A-F1 MEDIUM** : la classe « swap des args implicitLenHi(def, lo) »
     SURVIVAIT à la suite entière dans interp/cost (non-équivalence PROUVÉE par
     A à l'exécution : pack légal `sma(close, input(150, 10))` refusé par la
     gate I7 ; coût 2302.6 ≠ 3444.35 silencieux) — tous les kills lockstep
     vivaient au régime PLANCHER (def ≤ 100 ⇒ les deux ordres donnent 500) ou
     sous le cap N_MAX qui écrase la différence. FIXÉ par kills de CLASSE sur
     les 4 jambes au régime K·⌈def⌉ > plancher (def=150, lo=10 → 750) :
     lockstep 3-moteurs à réglage 700 ∈ (500, 750] + byte-identité ≡ déclaré
     10..750 (wasm-runtime), coût 750 + égalité déclaré (cost.test), maxLen 750
     browser ≡ serveur (limits.test), max UI 750 (indicator.test). DEUX
     DÉCOUVERTES en re-tuant : (a) le swap NU ne compile PAS (TS2345 — lo est
     `number | undefined` ; écart avec le « tsc 0 » du rapport A) ; la forme
     COMPILANTE de la classe est `(lo ?? NaN, def)` — c'est elle qui est tuée ;
     (b) le mkData HOSTILE (trou NaN toutes les ~37 barres) rend TOUT
     différentiel-en-p invisible : sma(500) ≡ sma(700) ≡ NaN au bit (probe :
     0 diff hostile, 301 diffs propre dès la barre 499) — flag mkData
     `{clean: true}` opt-in (défaut hostile inchangé), les 2 tests
     différentiels l'utilisent. C'est la cause PROFONDE de l'obs-2 de A (le
     corpus court n'était que la moitié du problème). **A-F2 LOW** : la
     totalité de buildFluxPack ne couvrait que la voie neutral (P4bis-A F2) —
     en AUTHORED (open par défaut, closed+authored explicite),
     derivePackPresentation (sink.names.slice) jetait HORS du try sur dag
     forgé. FIXÉ : try étendu DEPUIS la présentation (lints/manifeste/
     shippedMeta compris), test forgé élargi aux 3 VOIES. Conséquence
     consignée : le kill-par-position du mutant MX10 de A (lint sur recalcul
     authored) disparaît — mutant déclaré équivalent sur le canal lint.
     [ARGUMENT CORRIGÉ AU ROUND 2 — S2-B F2 : « neutral s{i} → exempté » ne
     valait que pour la branche FORME-JETON, pas la branche CATALOGUE
     (pivotStandard.s1/s2/s3 ∈ BUILTIN_FIELD_NAMES) — le canal lint
     DISCRIMINAIT MX10 sur tout pack closed-neutral ≥ 2 sinks sans alias ;
     l'équivalence n'est devenue vraie qu'APRÈS le fix S2-B F1 (exemption
     own-token des deux branches), re-prouvée par EXÉCUTION : 5 cas, lints
     strictement identiques muté vs sain.] **A-obs-1** : les goldens 1+2 (rsi = CONTIG) ne
     traçaient PAS les octets DÉQUE (le mutant MX2 « ringB sans +1 » les
     laissait verts, équivalent en sorties) — GOLDEN-3 ajouté (`highest` +
     `aroonup` knobbés non bornés, hash 5a8ba536…, sweep 25 = 5×5) ; MX2
     RE-EXÉCUTÉ : golden-3 ROUGE (la classe est tracée), restauré ; par SYMÉTRIE,
     GOLDEN-4 pour la 3ᵉ famille du reset-vif — WINW (`alma` + `hammingMa`
     knobbés, hash 9a7a05cf…, sweep 25) : le mutant M-WINW-1 (reset qui rate
     la cellule 0) casse golden-4 SEUL (goldens 1-3 verts = le trou démontré),
     tué + restauré. **A-obs-2** :
     ceinture-lo durcie (capacity 750 + corpus 750 + clean + assert n ≥ 750).
     **B-F1 LOW** : §0.4 portait « gate de référence 688 » PÉRIMÉ non étiqueté
     — FIXÉ (compte courant + règle « le compte monte, référence vivante =
     dernier relevé §2.9 »). **B-F2 LOW** : la numérotation §6 sautait le (2)
     — FIXÉE (1)..(6) sans trou. B-obs purgées : DESIGN §2.3 formule complétée
     `implicitLenHi(def, lo?)` (ceinture ⌈lo⌉ documentée), emphase §6
     « surtout §2.8/Slice F » → « §2.9/Slice P ». MUTANTS du fix : M-SW-I/L/C/
     F/U (5 swaps — interp, live, cost, infer, UI), M-TRY-AUTH (présentation
     hors try), M-DEQ-1 (= MX2 de A re-tué par octets) — 7 tués + RESTAURÉS
     (diff --stat final = les seuls fichiers du fix). Les 22 claims de B tous
     vérifiés sur son clone (gates reproduites, BENCH §6/§7 à la lettre,
     as-built ≡ DESIGN, arithmétique des comptes exacte). Gates post-purge :
     tsc 0, **718 = 715+3** (+3 : lockstep def>100, golden-3, golden-4),
     oracle 663/0, goldens ×4. **Streak scellage : 0 — round suivant = 1er candidat du
     2-CLEAN.**
   - **SCELLAGE round 2 (tranche entière 50b1d8457..13df14844, 17 commits,
     2026-07-11)** : A DIRTY (1 MEDIUM + 2 LOW) / B DIRTY (2 LOW, une racine)
     — TOUT PURGÉ. **B-F1 LOW (code, introduit à f692c8a54)** : le lint
     catalogue mordait les jetons neutres AUTO-GÉNÉRÉS — pivotStandard
     (infer.ts) injecte s1/s2/s3 dans BUILTIN_FIELD_NAMES et l'exemption
     own-token ne vivait que sur la branche forme-jeton : tout pack
     closed-neutral ≥ 2 sinks SANS alias lintait ses propres jetons en
     « fuite de structure » (3 faux-positifs silencieux dans le test E2
     même ; tous les kills lint vivaient à s0 ∉ catalogue — l'angle mort).
     FIXÉ : exemption own-token EN TÊTE des deux branches + priorité
     COLLISION-sur-catalogue (un alias « s1 » — registre ET forme-jeton —
     reçoit le diagnostic UTILE : la collision F3, pas la fuite) ; E2 assert
     `lints ≡ []` (le kill naturel, obs O1 de B) + 2 cas dédiés ; mutants
     M-LINT-OWN (exemption retirée → 3 rouges) et M-LINT-ORD (priorité
     inversée → message catalogue → rouge) tués+restaurés ; goldens INTACTS
     (les lints sont hors-artefact). **B-F2 LOW (doc)** : l'argument
     d'équivalence MX10 consigné à l'entrée round 1 était FAUX (le canal lint
     discriminait sur ≥ 2 sinks) — entrée AMENDÉE in place [note datée] et
     équivalence RE-PROUVÉE PAR EXÉCUTION post-fix : 5 cas (multi-sink sans
     alias, E2, alias catalogue/forme-jeton/s1), lints strictement identiques
     muté vs sain. **A-F1 MEDIUM** : la classe « garde lenIds retirée »
     (`hi ?? implicitLenHi(…)` sans le test lenIds.has) survivait sur les
     jambes interp/live — clamp FANTÔME de la borne implicite sur un
     knob-VALEUR : `k = input(600)` réglé 5000 → interp servait 3000 pendant
     que wasm/live servaient 5000, LOCKSTEP CASSÉ SILENCIEUSEMENT (l'interp
     est l'oracle §7.1) ; AGGRAVANT structurel [BORNÉ AU ROUND 3 — S3-B F1 :
     l'universel initial « AUCUNE gate ne peut jamais mordre » était FAUX] :
     les combos HI-DÉRIVÉS du sweep — min(2048, max(lo+1, round(4·def) ∥
     200)), buildParamSweep — restent < max(5·⌈def⌉, 500) ∀ (def, lo)
     légaux, mais le combo def-VERBATIM mord si def > N_MAX (le cap clampe
     le DÉFAUT lui-même : `input(20000)` → gate I7 divergence ×2, contre-
     exemple EXÉCUTÉ par S3-B) — la classe n'est invisible à la gate QUE
     pour def ≤ N_MAX, tous les knobs réels ; le message du commit e5a8655b1
     porte l'universel faux, corrigé ici. FIXÉ : kill lockstep
     3-moteurs dédié (`plot k` = colonne constante, INSENSIBLE aux données —
     leçon mkData du round 1 —, réglages 5000 [> le fantôme 3000] et
     100000 [> N_MAX], assert
     valeur LIBRE servie + wasm ≡ interp ≡ live) ; mutants M-VALK-I/M-VALK-L
     tués+restaurés. **A-F2 LOW** : la jambe COMPILE de buildFluxPack
     (metaSafeKinds lit sinks[].kinds) s'exécute AVANT le try d'assemblage —
     dag forgé `kinds: 42` / `kinds: [null]` (la garde !== undefined laisse
     passer null) jetait un TypeError sur LES TROIS voies. FIXÉ : IIFE try
     locale autour de la compile (rejet propre « compile du pack
     impossible ») ; test totalité élargi 3 FORGERIES × 3 VOIES (names/
     kinds-42/kinds-null) ; mutant M-TRY-COMPILE tué+restauré. **A-F3 LOW** :
     le ⌈lo⌉ de la ceinture n'était épinglé qu'à lo ENTIER — le mutant ⌊lo⌋
     survivait et produisait le méta {lo: 800.5, hi: 800}, hi < lo,
     l'invariant MÊME que la ceinture jure (précédent : P3-A F3 ⌈def⌉).
     FIXÉ : cas fractionnaire au test ceinture (input(150, 800.5)
     diag-ignorés → {800.5, 801} + assert générique hi ≥ lo) ; mutant
     M-BELT-FLOOR (le M2-BELT-LO-FLOOR de A) tué+restauré. CAMPAGNES des
     reviewers consignées : A = 13 mutants M2-* valides (2 survivants → F1/
     F3 ; M2-COST-PSAR et M2-DYNEND-MUL équivalents PROUVÉS par exécution ;
     attribution des goldens PAR FAMILLE : M2-DEQ-SWAP → golden-3 SEUL,
     M2-WINW-PLUS1 → golden-4 SEUL, M2-COALESCE-OFF → golden-3) + 32 sondes
     def>100 (150.5→755 sur 4 jambes, cap 10000 pile et capé, ceinture×K·def,
     régime 600) + 37 interactions I1-I3 (sealed×def>100 : maxLen 150 résolu
     vs 750 runtime, wasmHash ≠ ; neutral×750 roundtrip loader ; multi-famille
     CONTIG+DÉQUE+WINW hi=1200 chaud≡frais≡interp + restore blob) + fuzz
     RÉGION 47 3/3 ×2 ; B = probe 301-diffs REPRODUIT au chiffre près,
     consumers du try (verify a son propre try, CLI intact), hygiène 0 défaut,
     §6 cold-restart OK. OBSERVATIONS consignées (frontière de confiance =
     LOADER, doctrine en place — à trancher owner si le writer doit refuser :
     label=42 → ok:true [manifeste porte le nombre], sinks=[] → ok:true
     [pack sans présentation, gate verte sur zéro colonne], colorIdx=1e18 →
     asymétrie {ok:false} neutral / ok:true authored — AUCUN throw, le
     contrat tient) ; dynEnd ternaire bC===1 cosmétique (binaryen fold,
     M2-DYNEND-MUL byte-identique) ; couverture 2-points-par-régime de la
     formule (plancher+K·def par jambe ; émission et cost portent ≥ 3 points).
     Gates post-purge : tsc 0, **719 = 716+3** (+1 : lockstep knob-VALEUR),
     oracle 663/0, goldens ×4, porcelain 0. **Streak scellage : 0 — round 3
     = 1er candidat du 2-CLEAN.**
   - **SCELLAGE round 3 (tranche entière 50b1d8457..e5a8655b1, 18 commits,
     2026-07-11 matin)** : **A CLEAN** (zéro finding — le 1er verdict CLEAN
     du scellage P) / B DIRTY (2 LOW doc) — B purgé, streak reste à 0.
     **Campagne A (tout tient)** : fixes round 2 sous adversité — kill
     knob-VALEUR discrimine les DEUX polarités de la garde (M3-VALK-INV →
     5 rouges) et la mauvaise-table se rabat sur l'épingle macd (mono-source
     3 moteurs = panne localisée au verrou) ; 10 sondes de contournement du
     lint own-token SANS trou (casse « S1 » → collision via /i ; closed+
     authored alias s1 → lint catalogue souverain ; titles conservateurs ;
     zéro fuite par names) ; IIFE try compile : 25 forgeries × 3 voies = 75
     cas ZÉRO throw + découverte POSITIVE (la classe lo>N_MAX-diag-ignorés
     fait jeter compileDagWasmPack direct [throw contrôlé pré-existant
     2026-07-04] et l'IIFE la capte — le fix porte au-delà de sa motivation) ;
     ceinture aux extrêmes (N_MAX+0.5 / entier>N_MAX / −5 / NaN / Infinity :
     rejets miroir ou neutralisation propre). Angles neufs : 4 builds
     concurrents Promise.all → hashes ≡ solo (déterminisme sous
     entrelacement) ; verifyPack × goldens 3/4 verts + octet flippé → CRC
     rejeté ; det_fmod × sealed × verify ; restore blob × def>100 multi-
     famille (300 advance ≡ interp) ; CLI exit 0/1/2 + lints stderr + JSON
     dernière-ligne ; flux-reset-bench REPRODUIT BENCH §6 (860 Ko, 0.8 µs).
     10 mutants M3-* (9 tués dont M3-DEQ-IDXSPAN → golden-3 SEUL [attribution
     par famille reconfirmée sur forme neuve] et M3-FMOD-XBIND → 5 rouges ;
     M3-COALESCE-ALL équivalent PROUVÉ [layouts denses ⇒ check d'adjacence =
     ceinture]) tous restaurés, git diff vide. Gates ×2 : tsc 0, 719 =
     716+3, oracle 663/0, fuzz RÉGION 313 3/3 ×2. **B-F1 LOW** : l'universel
     consigné au round 2 « AUCUNE gate ne peut jamais mordre la classe
     clamp-fantôme » était FAUX au régime def > N_MAX — buildParamSweep
     teste def/lo VERBATIM et le cap N_MAX clampe le DÉFAUT lui-même :
     contre-exemple EXÉCUTÉ `input(20000)` → gate I7 divergence ×2 sous le
     mutant. L'inégalité hi-dérivés < borne implicite reste vraie ∀ légaux ;
     c'est l'implication qui sur-généralisait (même classe que P3 B-F3 et
     que le B-F2 du round 2 : les universels non exécutés). FIXÉ aux 3
     occurrences (entrée round 2 [note S3-B datée], §6, commentaire du test)
     + citation buildParamSweep précisée (round(4·def) ∥ 200) + « 5000 ET
     100000 > N_MAX » corrigé (5000 > fantôme 3000 seulement) — obs 1/2 de
     B purgées dans la foulée. Le message du commit e5a8655b1 porte
     l'universel faux (immuable — corrigé ici, précédent O3 round 2).
     **B-F2 LOW** : DESIGN §2.4 disait encore « an authored alias/title
     that repeats a CATALOG name triggers a build LINT » sans le carve-out
     own-token du fix round 2 — un ré-implémenteur depuis §2.4 recréerait
     le faux-positif que S2-B F1 a tué (précédent : P4bis B-LOW). FIXÉ :
     §2.4 porte le carve-out (jeton propre jamais linté, les deux branches,
     auto ou authoré verbatim ; collision PRIORITAIRE sur catalogue). Les
     19 claims de B tous verts par ailleurs (amendement MX10 re-prouvé 5/5,
     M-LINT-OWN → exactement 3 rouges, formule sweep vérifiée au code,
     verify hors d'atteinte de l'IIFE, CLI stderr vide post-fix, hygiène 0
     défaut, §6 cold-restart OK). **OBS HORS-TRANCHE de A (micro-items
     PLANIFIÉS à l'ouverture post-merge, précédent S4-A → 1a9aa8de5)** :
     (1) CLI `--distribution` (ea97cfda9, 2026-07-03) coerce toute valeur
     ≠ closed vers open EN SILENCE — une typo (« close ») livrerait
     src/main.flux ; étendre le patron de validation stricte posé pour
     --label-policy. (2) `nMax` forgé NaN désactive la validation
     d'acceptation en silence (n > NaN = false) — poser la garde patron
     moduleCacheCap. Gates post-purge B : tsc 0, 719 = 716+3 (compte
     INCHANGÉ — fixes doc), oracle 663/0. **Streak : 0 — round 4 = 1er
     candidat du 2-CLEAN.**
   - **SCELLAGE round 4 (tranche entière ..60a6f599e, 19 commits)** :
     **A CLEAN × B CLEAN — le 1er round intégralement propre (streak 1 à
     l'époque)**. A : 11 mutants M4-* (9 tués — dont M4-CONTIG-DEMOTE →
     goldens 1+2 SEULS rouges et M4-SWEEP-CAP8 → goldens 3+4 SEULS :
     l'attribution par famille des 4 traceurs reconfirmée aux octets ;
     M4-LIVE-LOBELT équivalent PROUVÉ [ceinture lo jambe live : domaine
     forgé inatteignable, makeLive sans appelant produit — précédent P3bis]
     et M4-COST-PCT-REVERT inerte-correction [la table OP_COST épingle
     l'ORDRE, valeurs machine-mesurées]) ; les 3 skips RUN_SLOW réveillés
     (rien n'y dort) ; flux-service × borne implicite (dispatch, cache LRU
     cap=1, set co-actif, allocation const-résolue vs runtime-borne) ;
     setParams À CHAUD × borne (jumeaux mi-stream 5000 ≡ 750 à l'octet,
     convergence déque ≤ p, live 1100 barres) ; recompile + restart IDB
     (idbHits, octets sha-identiques) ; SNAP neutral→authored cross-restore
     à def>100 (4 familles, blob cross-programme refusé net) ; scan 236
     couples légaux → 0 violation de l'inégalité sweep ; fuzz région 89
     ×2 ; gates ×2. B : contre-exemple input(20000) REJOUÉ au bit (facteur
     ×2 exact), argument « invisible ssi def ≤ N_MAX » re-déroulé et
     VALIDE, chaîne des comptes 715→717→718→719 FERMÉE par exécution
     (worktree détaché à 13df14844 → 718 reproduit), carve-out §2.4 ≡ code
     5 cas exécutés, 60a6f599e message ≡ diff hunk par hunk, BENCH §6
     ré-exécuté à la lettre. AUCUN commit (round sans finding ne commite
     pas — d'où l'entrée à retardement, cf. exemption §3.4).
   - **SCELLAGE round 5 (même tip 60a6f599e — 2ᵉ CLEAN candidat)** :
     A DIRTY (1 LOW) / B DIRTY (3 LOW doc, sections §1/§4 jamais relues)
     — TOUT PURGÉ, streak à 0. **A-F1 LOW** : la frontière CLI des rulings
     (validation --label-policy + lints stderr, hunks DE la tranche)
     n'avait AUCUN kill committé — M5-CLI-LPV (validation retirée : une
     typo « --label-policy neutre » traversait en exit 0 vers un manifeste
     closed AUTHORED, la fuite P4-F1 rouverte) et M5-CLI-LINTOUT (lints
     déroutés stdout sans un rouge) survivaient, non-équivalence PROUVÉE.
     FIXÉ : test CLI dans rebuild.test (spawn --label-policy bogus → exit
     2 ; spawn closed+alias-catalogue → stderr porte « lint : », stdout =
     rapport dont la dernière ligne JSON --seal, jamais pollué ; rep.lints
     canal machine) — mutants M-CLI-LPV et M-CLI-LINTOUT re-tués +
     restaurés. S5-A OBS-2 batchée : assert `maxLen` sur la voie FALLBACK
     au test règle-MENTEUSE (sma·14 → 14 ; mutant M-FB-MAXLEN [maxLen: 0
     au fallback] tué + restauré — l'API brute dit vrai, P4-F4 toutes
     voies). Campagne A par ailleurs : 14 mutants M5-* (fallback
     compileDagWasm ×4 [MOD/OPTDIAG/MAXLEN/PANNE], refus de sceller,
     DET_WASM_EXPORTS cos↦detSin → golden-4 + gate I7 barre 25, NaN
     négative fmod → matrice bits, DETMATH_ID revert → golden-1 +
     inspection clé L2, paramSchemaOf hi:null → 4 goldens, KERNEL_FIELD_
     NAMES=[] équivalent prouvé [⊆ BUILTIN, delta ∅ — ceinture anti-drift],
     zeroSpan ré-évalué → 4 goldens) ; SELF-TEST de l'oracle POSITIF (1
     bit flippé → détecté+localisé, pristine restauré byte-exact sha256
     vérifié, re-compare 663/0). **B-F1 LOW** : §1 le hash de merge Q1/Q2
     « f09a71e7d » ne résolvait PAS (coquille, réel f09a71e73 — preuve :
     les descendants embarquent la chaîne de parents) — corrigé ×2 (§1,
     §2.5-item). **B-F2 LOW** : §1-F « npm run check post-merge 8962 »
     inexact — l'arbre mergé RÉEL (50b1d8457) compte 8969 = 8945+24 (le
     8962 = dry-run S5-B PRÉ-rebase ; la chaîne F a été rebasée sur
     bfa39ce64 au merge, +7 tests de la base [amenager/zone-editor/
     overlay-geom] ; chaîne exécutée par B : 8951 O4b + 11 F = 8962 + 7 =
     8969) — corrigé + §2.8 ligne MERGE précisée (le rebase sous-décrit,
     obs O4). **B-F3 LOW** : §4 gotcha benchs portait la bande d'ancre
     PÉRIMÉE [0.038, 0.064] contredisant §0.3/§6/BENCH §0/le code
     ([0.060, 0.100] post-O4b) — corrigé. Obs B purgées : O1 → EXEMPTION
     du commit docs-only de consignation post-2-CLEAN GRAVÉE au §3.4
     (précédent 50b1d8457/3fa695fb9) ; O2/O3 → DESIGN-final-bench :
     constats d'ouverture (lib indicators = Float32Array → byte-identité
     par les kernels d'interp f64 seuls ; kSma/kExtremum NON exportés →
     export à l'ouverture) + modalité S1-pré-U tranchée (patron
     base-vs-tip loi 5, pas de run S1 séparé avant U). **RÉPÉTITION
     GÉNÉRALE DU MERGE (B)** : rebase des 19 commits sur 5e32a745c à
     blanc = 19/19 SANS CONFLIT, les 29 fichiers de la tranche
     BYTE-IDENTIQUES post-rebase ; npm run check tip-tranche **8989 =
     8965+24/0** (delta +20 ≡ les tests de la tranche), post-rebase
     **9204 = 9180+24/0** ; séquence §3.4 rédigée (fetch → rebase →
     re-gate → re-fetch fenêtre-de-course + WIP=0 + ff-only ×2 + push).
     PANIER MICRO-ITEMS POST-MERGE (élargi) : --distribution coercition
     silencieuse + --out non discriminé (S5-A obs 4, pré-existant) +
     garde nMax NaN + fuzz région 1291 échantillon #1538 ROUGE
     PRÉ-EXISTANT à la base (budget GLR lezer sur triple-cond imbriquée,
     byte-identique base vs tranche — prouvé S5-A obs 1) + message de
     repro du fuzzer muet (errors[0]?.message undefined). Gates
     post-purge : tsc 0, **720 = 717+3** (+1 : test CLI), oracle 663/0,
     goldens ×4. **Streak : 0 — round 6 = 1er candidat du 2-CLEAN.**
   - **SCELLAGE round 6 (..737e78330, 20 commits)** : B CLEAN (claims de
     l'entrée rounds 4-5 tous re-vérifiés — dont regen COMPLET de la chaîne
     AS det-math → byte-identique au committé [provenance P2.1 prouvée],
     arithmétique 8969 fermée sur pièces [+4+2+1 tests exactement],
     exemption §3.4 triple-bornée confirmée ; relecture fraîche : corps du
     DESIGN-final-bench ≡ code [29 kernels, 5 pentes au centième], obs
     hors-tranche : commentaire pré-tranche merged-bench:127 « réf. 0.051 »
     → PANIER micro-items post-merge [routage corrigé S7-B]) / **A DIRTY (1 MEDIUM + 1 LOW) — PURGÉ,
     streak reste à 0**. **A-F1 MEDIUM** : le test « moduleCacheCap
     NON-FINI » (ajouté PAR la tranche, 1a9aa8de5) était NON DÉTERMINISTE —
     son discriminant supposait le 1er ENREGISTRÉ évincé, or l'ordre
     d'insertion LRU = l'ordre de COMPLÉTION des chaînes async de compile
     (2 awaits crypto.subtle par tâche), non contractuel : ~5 % de rouge
     mesuré (4/40 en boucle, dont 1 à la gate BASELINE du round même) —
     un flaky de gate sous politique zéro-flaky. FIXÉ : discriminant
     ORDRE-INSENSIBLE — make des 33 une fois chacun (make consulte le
     cache SANS re-put, le miss sert par slot.mod.wasmModule : zéro
     cascade) ⇒ hits = EXACTEMENT 32 sous la garde, quel que soit
     l'évincé ; 33 sous M-P0 ; PROUVÉ 30/30 vert (l'ancien : ~5 % rouge) ;
     mutant M-P0 re-tué + restauré (le kill est même PLUS discriminant :
     il attrape aussi un défaut déréglé). **A-F2 LOW** : les 2 PASSTHROUGHS
     CLI restants (--sealed-settings, --label-policy — le câblage, pas la
     validation S5-A) sans kill : débranchés, ils livraient en exit 0
     silencieux l'artefact RUNTIME (promesse scellée perdue : sweep 5,
     params exposés) ou NEUTRAL (souveraineté authored perdue) — M6-CLI-
     SEALEDDROP/M6-CLI-LPDROP survivants non-équivalents prouvés au
     packHash. FIXÉ : 3 spawns de plus au test CLI (source knob+record
     macd : runtime sweep 5, sealed sweep 1, authored packHash ≠ neutral) ;
     mutants M-CLI-SEALEDDROP et M-CLI-LPDROP re-tués + restaurés.
     Campagne A par ailleurs : 9 mutants M6-* (les 3 clauses du test CLI
     737e78330 attrapent [VALWARN/LINTDROP/SEALTRAIL/REPNOLINT], l'assert
     maxLen fallback attrape M6-FB-MAXLEN-FLOOR, la garde cap M6-SVC-
     CAPDEF1/CAPNANFALL) ; packHash ENV-STABLE (TZ×LANG×NODE_OPTIONS,
     4/4 ≡ golden) ; sealed CLI bout-en-bout (manifeste params [], sweep 1,
     maxLen 14, run ≡ interp 0 diff/2009 barres) ; scan des tests de la
     tranche : zéro tautologie ; fuzz région 733 3/3 ×2. Gates post-purge :
     tsc 0, **720 = 717+3** (compte inchangé — asserts dans des tests
     existants), oracle 663/0. **Streak : 0 — round 7 = 1er candidat du
     2-CLEAN.**
   - **SCELLAGE round 7 (..7b7640fa1, 21 commits)** : **A CLEAN** (le
     raisonnement ordre-insensible du dé-flakage relu LIGNE PAR LIGNE contre
     flux-service.ts — 5 claims VRAIS dont la robustesse au 2e make [slot.
     liveMod court-circuite, hits inchangé, prouvé 3 tours 32/32/32] ;
     STRESS 25/25 vert dont 10 runs SOUS 8 hogs CPU [l'ancien : ~5 %
     rouge] ; 8 mutants M7-* — M7-WR-SEALEDSWEEP et M7-WR-AUTHNEUTRAL tués
     DEPUIS LE CLI [les spawns S6 attrapent le writer], M7-DEQ-NOPLUS1
     [flag dynEnd jamais muté] → GOLDEN-3 SEUL [attribution par famille
     reconfirmée], M7-CAP-NOMAX équivalent PROUVÉ [plancher Math.max(1,·)
     pré-existant, non-équivalent que sur cap forgé < 1, perf-only —
     candidat panier optionnel] ; angles neufs : chemins d'ERREUR CLI
     bout-en-bout [parse/infer/lower/refus/fichier-manquant → exit 1
     propre, stdout jamais pollué], openFluxPack × pack TRONQUÉ 114 cas
     [3 formes de la tranche × coupes/balayage/queues EOCD : 0 throw,
     0 ok:true], dispose() en plein vol [0 unhandledRejection, whenIdle se
     pose, double-dispose idempotent], double-register même id [conçu,
     confirmé] ; fuzz 557 ×2 3/3 [note : la variable est FUZZ_SEED —
     « région N » = seed N] ; gates ×2) / **B DIRTY (1 LOW) — PURGÉ,
     streak reste à 0**. **B-F1 LOW** : l'entrée round 6 routait l'obs
     merged-bench:127 vers un « panier micro-nettoyage » INEXISTANT (grep
     repo : 1 seule occurrence — la ligne elle-même) et l'item était
     ABSENT des deux énumérations canoniques (RESTE + §6, §6 édité par le
     même commit) : l'exécutant post-merge l'aurait perdu en silence.
     FIXÉ ×4 : routage corrigé à l'entrée round 6, item ajouté aux DEUX
     énumérations, et créneau numéroté du panier accroché au (3) du §6
     (obs S7-B : « dérouler le PANIER … chaque item = fix + revue
     inter-step, précédent 1a9aa8de5 »). B par ailleurs : 6 hashes de
     purge = chaîne de parents git DIRECTE vérifiée, test dé-flaké 15/15
     (5 isolés + 10 re-runs), spawns CLI verts, ancien serveur Git ls-remote EN
     DIRECT : wyckoff-game-draft toujours à 5e32a745c (pas re-bougé).
     PANIER += assert cap-forgé < 1 → hits ≥ 1 (OPTIONNEL, S7-A obs 1 —
     ceinture du plancher pré-existant, à trancher owner). Gates
     post-purge : tsc 0, **720 = 717+3**, oracle 663/0. **Streak : 0 —
     round 8 = 1er candidat du 2-CLEAN.**
   - **SCELLAGE round 8 (..8534af144, 22 commits)** : **B CLEAN** (sweep
     INÉDIT : les 62 hashes git du handoff ENTIER résolus un à un — 61/61
     vivants, l'unique miss = la citation de la coquille corrigée
     f09a71e7d ; chaîne des 7 hashes de purge = parents directs ; fix
     routage ×4 re-prouvé pré/post ; ancien serveur Git ls-remote EN DIRECT :
     wyckoff-game-draft toujours 5e32a745c ET deque-extrema poussée au
     tip ; test dé-flaké 5/5 ; obs : l'item OPTIONNEL a sa place canonique
     au RESTE, l'owner-ask sera surfacé au commit final — §3.6) / **A
     DIRTY (1 LOW) — PURGÉ, streak reste à 0**. **A-F1 LOW** : la portée
     CLOSED-ONLY du lint de labels (writer.ts:143, hunk rulings) n'avait
     aucun kill DISCRIMINANT — l'unique assert de portée (« lint = closed
     seulement ») utilisait un open SANS alias : label null n'est jamais
     linté, l'assert passait VACUEUSEMENT ; le mutant « lint étendu à
     open » survivait à la suite entière (non-équivalence PROUVÉE : open
     + `as macd` → lint fantôme au texte absurde pour un pack qui LIVRE
     sa source). FIXÉ : le pendant exact du cas closed — MÊME source
     aliasée-catalogue en OPEN → `lints ≡ []` ; mutant M8-LINT-OPENSCOPE
     re-tué + restauré. Campagne A par ailleurs : 7 mutants M8-* (BFN
     extraction désarmée → kill tenkan ; frontière couleur j<= → kill E2 ;
     garde lenIds jambe ÉMISSION [resolveDag — les jambes S2 étaient
     interp/live] → 2 kills ; trackLen revert → kill limits ;
     M8-LINT-DOTARM équivalent surface légale [alias `s0.a` = erreur de
     syntaxe, ceinture doctrine loader] ; M8-CONTIG-A7DROP équivalent à
     l'octet [EMIT-HASH sha256 ≡ sur 5 programmes multi-familles —
     ceinture anti-mislisting]) ; probes neuves : knob PARTAGÉ
     longueur+valeur (hi implicite appliqué à TOUTES les lectures,
     lockstep exact libre/clampé), sealed × lint coexistent ; fuzz seed
     911 3/3 ×2 ; A déclare explicitement le pool d'angles ÉPUISÉ au-delà
     (« les mécanismes profonds sont verrouillés par des kills existants
     que mes mutants ont re-confirmés de neuf »). Gates post-purge :
     tsc 0, **720 = 717+3** (compte inchangé — assert dans un test
     existant), oracle 663/0. **Streak : 0 — round 9 = 1er candidat du
     2-CLEAN.**
   - **SCELLAGE round 9 (..924b31288, 23 commits)** : **B CLEAN** (kill
     open-aliasé exécuté isolé + vérification de confort MAXIMALE : B a
     ré-exécuté LUI-MÊME le mutant M8-LINT-OPENSCOPE et prouvé par
     exécution que l'ANCIEN assert passait sous le mutant [vacuité
     re-prouvée] pendant que le kill neuf l'attrape ; chaîne des 8 hashes
     de purge = parents directs ; §6 exact ; OBS-1 : origin/
     wyckoff-game-draft a RE-BOUGÉ 5e32a745c → fd157ab74 [+11 commits
     FAST-FORWARD prouvé par merge-base, chart/DP-3/e2e] — intersection
     fichiers avec la tranche : VIDE ; la répétition générale S5-B est
     désormais HISTORIQUE, le rebase au merge se fera contre le tip du
     jour comme la séquence §3.4 le prévoit) / **A DIRTY (2 LOW) —
     PURGÉS, streak reste à 0**. **A-F1 LOW** : la jambe FOLD-CONST de la
     borne implicite (resolveDag effHi, mode const) n'avait AUCUN kill —
     le mutant « effHi gaté runtime && » survivait à la suite entière
     (tous les cas const de la suite passent par un hi DÉCLARÉ ou par les
     défauts) ; non-équivalence prouvée : compile const override 5000 →
     ROUGE gate I7 sous mutant / VERTE maxLen 500 en sain (fail-LOUD,
     d'où LOW — le pendant silencieux interp/live était le S2-A F1
     MEDIUM). FIXÉ : clause const au test P2.5 (état alloué à la borne
     clampée ~40 Ko sous mutant vs < 9.6 Ko sain + colonnes ≡ interp) ;
     mutant M9-EFFHI-CONSTMODE re-tué + restauré. **A-F2 LOW** : le
     catalogue BUILTIN_FIELD_NAMES (55 champs) n'était épinglé qu'en UN
     point — tenkan, un PREMIER champ (ichimoku[0]) : le mutant
     « slice(0,1) » (corruption préservant les premiers champs) réduisait
     le catalogue à 18 noms et rouvrait la fuite vanity-alias P4-F2
     (kijun/senkouA/d ne lintaient plus) sans un rouge. FIXÉ : épingle du
     patron KERNEL_LEN_SLOTS — compte dérivé 55 + sous-ensemble
     NON-premier {kijun, senkouB, d} — 3 champs de DEUX records distincts
     (kijun ET senkouB ∈ ichimoku ; d ∈ stochastic — « 3 records » du
     message de commit 54c614e6d : inexact, corrigé S10-B, kill valide) ;
     mutant
     M9-BFN-TAILDROP re-tué + restauré. Campagne A par ailleurs :
     M8-LINT-OPENSCOPE re-mutation mandatée TUÉE par l'assert neuf,
     M9-LINT-SCOPE-INV (polarité inverse — le cas closed adjacent PAS
     affaibli, les 2 polarités épinglées), M9-FLOOR-512 → 3 rouges,
     M9-SHIPMETA-NAMESPAD → kill E2, M9-DEQ-SCALBASE → golden-3 SEUL
     (attribution par famille reconfirmée) ; fuzz seed 1789 3/3 ×2 ;
     A : « après leurs deux fixes-épingles, je ne vois plus de site
     porteur non couvert sur la tranche ». Gates post-purge : tsc 0,
     **721 = 718+3** (+1 : épingle BFN), oracle 663/0. **Streak : 0 —
     round 10 = 1er candidat du 2-CLEAN.**
   - **SCELLAGE round 10 (..54c614e6d, 24 commits)** : **B DIRTY (2 LOW)
     / A DIRTY (1 LOW) — TOUT PURGÉ** [le verdict A, d'abord cru perdu au
     passage de relais (82a8b0945), est ARRIVÉ après coup — consigné ici,
     commit d'amendement : son unique finding est le DOUBLON EXACT de
     B-F2 (« 3 records distincts » faux), déjà purgé à 82a8b0945 — rien à
     re-fixer. CAMPAGNE A (précieuse) : les 2 kills round 9 RE-MUTÉS et
     ATTRAPÉS (M9-EFFHI-CONSTMODE → « état 40080 o » au chiffre près, les
     4 réglages runtime passent sous le mutant = la clause const est LE
     discriminant ; M9-BFN-TAILDROP → compte 18, 31/32 autres tests verts
     = vacuité pré-fix re-prouvée) ⇒ LE MANDAT SPÉCIAL DU ROUND 11
     (re-muter les kills round 9) EST DÉJÀ SATISFAIT — round 11 = round
     normal ; census mécanique des 26 builtins-records → union 55 ≡
     BUILTIN_FIELD_NAMES à l'octet, d ∈ {stochastic, stochRsi, kdj} (plus
     robuste que consigné) ; 4 mutants M10-* tués+restaurés :
     M10-EFFHI-VALMODE [polarité inverse — les 2 polarités du gate effHi
     épinglées], M10-CAP-DROP [3ᵉ jambe cap N_MAX de la formule, la seule
     sans tag en 9 rounds — kill fail-loud mono-site « lo > hi-effectif »],
     M10-SWEEP-DEFDROP [k.def retiré du sweep → les 4 GOLDENS rouges + CLI
     : la COMPOSITION du sweep est tracée au packHash, filet plus large
     que les asserts de compte], M10-CONTIG-BASESKIP [forme M-WINW-1
     transplantée à CONTIG → goldens 1+2 SEULS — attribution par famille
     re-confirmée] ; la clause const n'affaiblit PAS P2.5 (commit additif,
     0 ligne retirée, sonde boucle-reset rouge à K=20 sous cap-10) ; fuzz
     seed 2027 3/3 ×2 (à AJOUTER aux seeds faites) ; gates ×2 vertes ;
     porcelain clone propre. OBS A : emitWinwTable câblé comme documenté
     (wasm.ts:2218 à `a04187f08` — réf ANCRÉE scellage R3 B-F2 : les insertions É-U de la même tranche l'ont fait dériver, :2473 au tip bba234bab ; standard du doc = ancrer au hash) ; opt.ts RULE_SMA_TO_SUM : aucune épingle byte ne
     discrimine l'extension future B-F4 (politique volontaire, à garder
     en tête à la vague T1)].
     **B-F1 LOW** : le §6 portait DEUX comptes contradictoires — « 721 =
     718+3 » (posé par 54c614e6d) ET un « 720 = 717+3 » nu résiduel
     (introduit par 8534af144 où il était exact ; 54c614e6d a mis à jour
     4 sites et raté ce 5ᵉ). FIXÉ : doublon supprimé (le compte vivant
     reste à son site unique du §6). **B-F2 LOW** : la claim « {kijun,
     senkouB, d} de 3 records distincts » était FAUSSE — kijun ET senkouB
     ∈ ichimoku : 3 champs NON-premiers de DEUX records distincts (le
     kill lui-même est VALIDE — B l'a re-prouvé : 18 noms sous mutant,
     tenkan présent, 55 sain). FIXÉ : handoff + commentaire du test
     corrigés avec note datée S10-B (le message de commit 54c614e6d est
     immuable — précédent e5a8655b1). B par ailleurs : les 2 kills round
     9 RE-MUTÉS par B lui-même (40 Ko et 18 noms reproduits au chiffre
     près), +1 test fermé PAR EXÉCUTION au parent, chaîne des 9 purges =
     parents directs, deque-extrema poussée au tip. **OBS S10-B (merge)** :
     origin/wyckoff-game-draft a RE-BOUGÉ fd157ab74 → 3298bd243 (+23
     commits FF, games-chart-api-p5/liquid-layout/mini-htf) — intersection
     fichiers TOUJOURS VIDE ; ATTENTION : f28e13e50 durcit les 5 linters
     de composition (scripts/check-*.mjs) sur la base → le npm run check
     du merge tournera sous linters durcis, WIP=0 crucial. Gates
     post-purge : tsc 0, **721 = 718+3**, oracle 663/0. **Streak : 0.**
   - **ORDRE OWNER 2026-07-11 (révisé — passage de relais)** : le scellage
     2-CLEAN restant + le MERGE s'exécutent dans une SESSION DÉDIÉE
     (prompt de mission : §6). La session PROGRAMME reprend ENSUITE, sur
     signal owner : sync du worktree, vérification que la tranche P est
     scellée-mergée dans les commits présents, PANIER micro-items
     post-merge, puis Slice U → retrofits → bench final (l'ordre non-stop
     initial reste la doctrine de fond).
   - **MERGE EXÉCUTÉ (ordre owner 2026-07-11, avant achèvement du
     2-CLEAN)** : rebase 26/26 sans conflit sur `1aa05d9c5` (le tip du
     jour — inclut le handoff retrofit), gates du tip rebasé : tsc 0,
     test:flux 721 = 718+3, oracle 663/0, **npm run check 9366 =
     9342+24 / 0 SOUS LINTERS DURCIS** ; ff-only + push (séquence §3.4,
     re-fetch fenêtre-de-course compris). Le scellage s'arrête à 10
     rounds / 23 findings purgés — la continuation qualité est le
     CHANTIER RETROFIT (docs/HANDOFF-flux-test-retrofit.md, branche
     flux-test-retrofit, session dédiée travaillant DIRECTEMENT dans
     ~/m0trading pendant que la session programme est EN PAUSE).
   - PANIER MICRO-ITEMS : DÉLÉGUÉ (ordre owner 2026-07-11) à une session
     dédiée — **docs/HANDOFF-flux-micro-items.md, branche
     flux-micro-items** (7 items : --distribution strict, kill --out,
     garde nMax NaN, fuzz #1538 GLR, message repro fuzzer, commentaire
     merged-bench:127, ceinture cap<1 [OWNER GO] — chaque item fix+kill,
     tranche scellée 2-CLEAN puis merge ff). RESTE (session programme, à
     la reprise sur signal owner) : REVIEW des livrables des sessions
     dédiées (validation Slice P + panier micro-items) puis Slice U.
10. **Slice U — const-scan unrolling (EN COURS 2026-07-12, commits sur deque-extrema ;
    catalogue P2.3, cap = Decision record : budget ≤16 Ko/site ≤64 Ko/module,
    const-mode only, U_MAX à la croisée gain-marginal/taille).**
    **SPIKE FAIT (harnais scripts/flux-u-spike.mjs, COMMITTÉ — patron o4-ceiling :
    binaryen O3 ≡ émetteur, parité BYTE inter-variantes vérifiée sur 50 000 barres
    à CHAQUE case — CAPTURÉE avant les timings, COMPARÉE avant publication, exit 1
    sur écart [mini-preuve byte du transform ; lettre précisée B-F3/R1-B-F2], médiane de 11,
    ancre 0.072 EN BANDE).** 3 variantes × 5 familles × p ∈ {5..200} : S = fonction
    partagée p-runtime (mergé aujourd'hui ; second call site `poke` pour bloquer
    l'inline binaryen à caller unique), CL = boucle inline p-const (mono-script
    aujourd'hui ≡ post-cloning), UR = déroulé ligne-droite (poids pF−k / j foldés —
    entiers exacts < 2^53, mêmes octets). VERDICT :
    - **GO unroll p-const** : cci (−30..−43 % jusqu'à p=64 : −6.9 ns@20, −18.2@64),
      alma/winw (−26..−35 %, gagne ENCORE à 200 : −11.7 ns, 12.3 Ko), wma (−31 %@14 ;
      2.6 ns/site dès p=5), stderr (−19 %@20, croise à ~50-64 : +1.3@64).
    - **U_MAX (M4)** : wma 64, cci 64, stderr 50, winw 200. Le budget 16 Ko/site ne
      mord JAMAIS sous ces U_MAX (max 12.3 Ko = alma@200) — crossover PERF-driven.
    - **percentrank NO-GO** (deux leviers ≈ 0/négatifs — scan linéaire déjà optimal,
      cohérent pente 2.83) : INTOUCHÉ.
    - **Cloning-fonctions : machinerie INUTILE** — l'inline-au-site (patron établi
      inlineWinw) EST le cloning par site ; le fallback boucle-const-inline (CL)
      pour p > U_MAX capture en prime le gain stderr mergé (−7.8@100, −27@200).
    - **OBS consignée** : pathologie CL wma p=5 (9.76 ns vs 2.6 S, REPRODUITE ×2 runs
      21) — la boucle const-5 inline est 3.8× plus lente que l'appel partagé runtime ;
      l'unroll la CORRIGE (3.8 ns). Les modules const mono-wma(petit p) actuels la
      portent peut-être — l'unroll ferme la question pour p ≤ U_MAX.
    - Δ(S→CL) cloning seul ≈ 0 pour wma/cci/percentrank (V8 n'exploite PAS le p const
      sans inline ; et il ne déroule PAS tout seul : les gains UR sont réels).
    **IMPLÉMENTATION FAITE (4618f424d, 2026-07-12)** : sites wma/cci/stderr à p CONST
    (mode const/sealed OU littéral runtime — discriminant ParamSrc) → émission INLINE
    au nœud (inlineScanWma/Cci/Stderr — l'inline par site EST le cloning du catalogue) :
    jambe DÉROULÉE si p ≤ U_MAX[kind] + budgets (16 Ko/site, 64 Ko/module, compteur
    ordre-dag ⇒ fallback boucle-const DÉTERMINISTE), sinon boucle const inline ;
    inlineWinwUnrolled pour alma/hammingMa ; percentrank INTOUCHÉ ; knobs → k_*
    INCHANGÉES ; usedKinds conditionné (pas de k_* morte si tous les sites const) ;
    `_disableUnroll` TEST-ONLY + `EmittedDag.unrolledScans`. Layout/SNAP intouchés.
    GATES : tsc 0 · **test:flux 848 = 845+3** (+4 tests É-U : A/B déroulé ≡ boucle ≡
    interp sur 15 srcs × hostile/propre/DÉCADES, pins U_MAX ±1, budget 5-sur-6,
    coexistence const+knob même-kind [ceinture usedKinds], live/continuation) ·
    oracle 663/0 BYTE-IDENTIQUE (corpus DÉQUE : non-régression — la parité VALEURS
    des jambes neuves É-U est portée par les 4 tests bit-compare, cf. OBS A(i) ;
    reformulé scellage R1 B-F4 ; le message du commit 4618f424d porte la même
    sur-vente, immuable) ·
    goldens ×4 intacts · fuzz I7 RUN_SLOW 3 régions neuves (3001/3313/3777).
    MUTANTS M-U1..M-U9 tués+RESTAURÉS. JURISPRUDENCE (consignée au test + DESIGN §5) :
    (a) une somme d'|écarts| TOURNÉE D'UN SLOT est bit-STABLE sur walk homogène
    (0/481, n=500/p=20) et ne diverge que sur amplitudes mêlées (193/481 au seed
    0xe001 ; ~35-40 % selon seed) ⇒ jambe DÉCADES ajoutée
    au test A/B — c'est elle qui arme les mutants d'ORDRE (M-U5) ; (b) early-out na
    cci pass1 = ÉQUIVALENT PROUVÉ (tout non-fini empoisonne mean ⇒ mad NaN toujours,
    |Inf−Inf|=NaN, canon sink) — CONTRASTE wma/winw : un ±Inf isolé TRAVERSE
    (M-U8 rouge : 7ff8… ≠ 7ff0… au message) ; (c) tout A/B spot base-vs-tip se fait
    ENTRELACÉ MONO-PROCESS (2 compilateurs par URL distincte — les runs séquentiels
    dérivaient de +10-40 % sur les CONTRÔLES).
    BENCH (BENCH doc §0ter, entrelacé, ancre 0.095/0.082) : cci(20) −39 %, cci(50)
    −27 %, stderr(20) −24 %, alma(50) −31 %, alma(200) −33 %, wma(5) −26 %, module
    4-kinds −37 % ; contrôles plats (percentrank −1.7 %, ema +1.0 %) ; **mergé-16
    183.9 ns (réf 190, −3 %)**, drift 2.57 % valide. **OBS PRÉ-EXISTANTE à
    challenger au scellage** : BASE wma(14) = 32.7 mesurée ×2 (31.83, 32.70) +
    corroborée par la FAMILLE du spike (analogie CL@p=5, pas une mesure directe —
    scellage R1 B-F1), incohérente en
    interne (> wma(50) = 25.6) ET vs spot certifié post-O4b (11.15) ET vs cost.ts
    (~10-14 ns selon la conversion cu→ns) — pathologie V8 de la boucle const inlinée-binaryen (cousine du CL@p=5 du
    spike), apparue post-certification (F/P/panier ou node/V8 — NON bisectée,
    hors-tranche) ; É-U la SUPPRIME sous U_MAX (tip 11.77 ≈ niveau certifié).
    DÉCISION : recalibration cost.ts des pentes const REPORTÉE au BENCH FINAL
    (suite cu prédit-vs-mesuré) — direction SÛRE (déroulé < modèle ⇒
    sur-budgétisation conservatrice).
    **REVUE INTER-STEP PASSE 1 : RENDUE ET PURGÉE (2026-07-12).**
    - **A (mécanismes/mutants) DIRTY 1 LOW → PURGÉ `d418d4e4f`** : frontière EXACTE
      du budget module non pinée (mutant neuf M-U10 `>`→`>=` SURVIVAIT à toute la
      suite) → pin posé [17 × wma(64) distincts = 65280 + alma(close,4) = 256 ⇒
      consommation PILE 65536 → 18 déroulés sous `>` strict, 17 sous mutant],
      M-U10 tué+restauré ; valeurs JAMAIS affectées (fallback ≡ déroulé re-prouvé
      par A y compris sous mutant). Acquis A : byte-preuve LIGNE-À-LIGNE des 4
      corps déroulés vs k_* (slots/ordre/folds/points de flot) ; M-U1/4/5/7
      rejoués tués (M-U5 : SEULE la jambe décades rougit, 1 ULP — la jurisprudence
      tient au détail) ; 3 mutants neufs TUÉS par la couverture existante
      [posInit pass2 stderr retiré → rouge dès HOSTILE : le pass2 apparie des
      PAIRES ring[pos]↔j, la rotation les désaligne — contraste cci/décades ;
      warm-up p−1→p−2 et store-ring décalé → rouges via la jambe ≡interp] ;
      edges p=1/2/3 (dd=0, PF−2=0) + budget-frontière byte-ok 3 moteurs ;
      kill-switch sans fuite (5 kinds → 0). OBS A (sans action, consignées) :
      (i) l'oracle 663 exerce le corpus DÉQUE seulement — la parité VALEURS É-U
      repose sur les 4 tests É-U (bit-compare u64, 15 srcs × 3 datasets), qui la
      portent ; (ii) warm-up/store du préambule PARTAGÉ des deux jambes — couverts
      par la jambe ≡interp du même test.
    - **B (intégration/doc/hygiène) DIRTY 1M+3L+5I, AUCUN HIGH (code sain) → TOUT
      PURGÉ (commit de cette entrée)** : F1 MEDIUM = RÉCIDIVE R12-L1 (13 chiffres
      A/B au §0ter sans instrument committé ni annotation one-off) → harnais
      entrelacé COMMITTÉ `scripts/flux-spot-ab.mjs` (généralisé du one-off, mêmes
      mécanique/panel) + réf au §0ter ; F2 « §5-U » fantôme au DESIGN → libellé
      réel ; F3 lettre du protocole spike (« vérifiée AVANT mesure » → réel :
      CAPTURÉE avant les timings, COMPARÉE avant publication, exit 1) → en-tête
      reformulé ; F4 usage `--ps` manquant → ajouté ×2 ; F6 le « 193/481 » sans
      seed → 0xe001 + n=500/p=20 gravés ×4 (wasm.ts, test, DESIGN, ici — B
      reproduit 167-180/481 selon seed, même ordre ~35-40 %) ; F7 « ×3 » → 2
      mesures directes + corroboration FAMILLE (spike) ; F9 conversion cu→ns non
      sourcée → bornée « ~10-14 ns » avec base citée. RECORDS immuables : F5 le
      message du commit 4618f424d dit « 14 srcs » (réel 15 — le §2.10 disait
      juste) ; F8 lettre du Decision record « const-mode only » vs as-built
      « const-p » (le littéral RUNTIME est déroulé aussi — l'esprit tient : un
      littéral n'a pas de paramCell, il est const à vie ; le catalogue est
      READ-ONLY, l'écart de lettre vit ICI). Acquis B : les 13 deltas du §0ter
      RECALCULÉS exacts ; consommateurs d'EmittedDag sondés (destructuration
      explicite, zéro spread — unrolledScans ne fuit dans aucune CompiledMeta) ;
      _disableUnroll intransmissible (hors WasmCompileOpts) ; usedKinds SONDÉ AU
      BINAIRE (100 % const ⇒ zéro k_* morte ; knob ⇒ k_* présente ; percentrank/
      change toujours émis) ; 4 mutants rejoués conformes AU BIT (7ff8…≠7ff0…
      compris) ; goldens 7/7 ; fuzz 3001 re-vert ; pristine intact (mtimes) ;
      « +4 tests É-U » prouvé par checkout a8dcb8a0c→tip.
    - Incident de passe : B mort UNE fois sur limite API en plein re-jeu M-U4,
      RELANCÉ par reprise de contexte (intégrité du clone vérifiée d'abord :
      diff vide, pristine intact) — protocole rounds 5/8 réappliqué.
    **ORDRE OWNER RÉVISÉ (2026-07-12, remplace le STOP)** : « continue to the
    final bench, fix any issue minor-to-high, nits » ⇒ DÉROULER SANS PAUSE :
    (a) les 3 items ci-dessous → (b) SCELLAGE 2-CLEAN tranche U → (c) merge §3.4
    → (d) retrofits vague-2 → (e) BENCH FINAL.
    **AUDIT ZÉRO-DIFFÉRÉ (2026-07-12, sync #1)** : (1) DIFFÉRÉ TROUVÉ — la télémétrie
    de VISIBILITÉ step-0 du partial-run (catalogue item 18 « Step 0 is free » +
    Decision record « step 0 = visibility telemetry now ») n'a JAMAIS été implémentée
    (zéro occurrence src/flux) → PLANIFIÉE dans les retrofits vague-2 (couche service,
    bundle avec Q1 dirty-flag ; elle décide si le partial-run ÷2-4 mérite son ruling).
    (2) CORRECTION DE LETTRE DU CATALOGUE (read-only, l'écart vit ici) : « div by ±2^k
    → mul … Neither binaryen nor V8 does this » — RÉFUTÉ pour le cas 2^k EXACT par la
    revue B du spike U (binaryen O3 folde x/4 → x·0.25, observé au WAT) ⇒ le peephole
    des composites émis hl2 (÷2)/ohlc4 (÷4) est SUBSUMÉ par la toolchain — la règle
    T1 DAG-niveau garde sa valeur pour l'INTERP-parité et les autres constantes.
    (3) P3-sur-triggers (retrofit) : le trigger « extreme-clamp semantics must be
    preserved » a probablement été ÉTEINT par le GO owner P2.5 (ruling qui CHANGE la
    sémantique clamp-extrême) — constat no-fire attendu au retrofit, à consigner.
    (4) cost.ts const : parké à #13 avec rationnel (direction sûre) — STAND.
    **SYNC BIDIRECTIONNEL entre CHAQUE passe de review (ordre owner 2026-07-12,
    FULL RIGOR)** : merge origin/wyckoff-game-draft → deque-extrema ; gates PLEINES
    sur l'arbre mergé (tsc + test:flux + oracle + npm run check) ; ff trunk → merge
    commit ; même-invocation (re-fetch + tip immobile + WIP=0) ; push des 2 refs.
    **SYNC #1 FAIT : les 4 refs = b6eefa349** (trunk apportait P16 capture-replay +
    skin-lab + reconcile #24 COMPLETED [fd01216c2 avait déjà absorbé la branche] ;
    merge sans conflit ; gates : tsc 0, test:flux 850 = 847+3, oracle 663/0,
    check 9810 = 9786+24/0).
    - **LES 3 ITEMS : FAITS (owner GO 2026-07-12).** (i) `50d3ec937` — HOST_REF_NAMES
      exporté d'infer (DÉRIVÉ de la table U7/U8 : hl2/hlc3/ohlc4 + close/open/high/
      low/volume/time/bar/up/down/neutral — même classe de fuite ; HOST_REFS_CANVAS
      consciemment hors périmètre) unioné au lint writer ; kills alias-hl2/title-
      ohlc4/alias-close + contrôle librement-authoré ; M-HR1 tué+restauré ; 33/33,
      aucun test existant bougé. (ii) `f7f248c41` — ceinture RD3 : bornes DÉCLARÉES
      forgées (lo > hi / non finies) rejetées en MIROIR tri-moteurs (validateDagShape
      + miroirs runDag/makeLive, patron MI-batch-delay) ; lo == hi et borne-seule
      (implicite P2.5) acceptés PINÉS ; test 3 forges × 3 jambes ; mutants
      M-RD3-V/B/L — chacun rougit SA jambe seule (indépendance des miroirs
      prouvée) ; test:flux 849, oracle 663/0. (iii) `f2f00e8cc` — **verdict R13
      CORRIGÉ** : les deux zéros (« défensifs-redondants ») sont PORTEURS via la
      surface SNAPSHOT — verrou POISON 3 jambes (restore forgé fini accepté
      verbatim : CONST plein-span snapshot ≡ frais ; RUNTIME À LA BORNE = géométrie
      vive totale, snapshot déterministe — M-RV1 [ring winw, cellule 8 poisonnée
      visible] et M-RV2 [scratch, cellule 147] TUÉS ici + restaurés ; RUNTIME
      p < borne : queues stales histoire-dépendantes par design, loi « jamais
      lues » = parité de SORTIES run/advance sous poison, params re-posés
      post-poison [bloc dans la région snapshotée]) ; notes PORTEUR aux 2 sites ;
      test:flux 850 = 847+3, oracle 663/0.
    - ⚠ COHABITATION : la session #24 committe AUSSI dans ~/m0trading sur
      deque-extrema (a8dcb8a0c posé pendant la Slice U) — avant CHAQUE commit :
      `git log --oneline -2` (le HEAD attendu est-il le tien ?), adds PATHSPEC
      seulement, re-gater l'union si un commit étranger s'est intercalé.
    **SCELLAGE ROUND 1 PURGÉ (2026-07-12, clones a6a8353cc — STREAK 0).**
    A DIRTY 1 LOW : mutant neuf M-U11 SURVIVANT (UNROLL_BYTES_EL.wma→1 traversait
    toute la suite — la comptabilité budget n'était pinée à la baisse que pour winw ;
    cci/stderr dans AUCUN pin) → 3 pins par-kind posés (18×wma(64)→17, 13×cci(64)→12,
    12×stderr(50)→11 — N sites qui débordent d'exactement UN), M-U11 tué sur les
    3 VARIANTES (wma/cci/stderr abaissés un à un) + restauré. Acquis A : 7/7 mutants
    consignés rejoués conformes (M-RD3-V/B/L chacun SA jambe ; M-RV1 cellule 8,
    M-RV2 cellule 147 exactes) ; 12 forges RD3 adverses étanches (non-finis seuls,
    null, string, bornes sur knob-VALEUR, input mort — parité STRICTE tri-moteurs) ;
    POISON étendu à TOUTES les familles (aroon plus1, macd 3-carries, bollinger p+5,
    14 knobs — aucune fuite) ; lint : zéro faux positif structurel (hl2 nu = 0 lint
    own-token/authored) ; M-A5 Number.isInteger = ÉQUIVALENT PROUVÉ (resolveDag
    rejette en amont — ceinture morte conforme) ; M-A3 (double-purge winw) tué par
    GOLDEN-4. OBS A purgées en nits : OBS-1 → libellés RD3 HARMONISÉS tri-moteurs
    (« non finie » ≠ « incohérentes », regex test élargies) ; OBS-2 → lint TRIMMÉ
    (« hl2 » espacé linte, M-HR2 ; alias espacé = imparsable ⇒ kill par dag FORGÉ
    au patron TOTALITÉ ; l'exemption own-token reste sur v EXACT) ; OBS-3 politique
    frères assumée ; OBS-4 message F3 « autres sinks » sur casse-own — PRÉ-EXISTANT
    P4-A, hors tranche, consigné.
    B DIRTY 5 LOW + 1 INFO, ZÉRO finding code — dérives doc nées des fixes
    successifs, TOUTES PURGÉES : B-F1 §2.10 « ×3/~14 » réaligné sur le §0ter
    post-F7/F9 ; B-F2 lettre parité pré-F3 propagée (handoff + BENCH §0ter) ;
    B-F3 DESIGN « M-U1..M-U9 » → M-U1..M-U11 ; B-F4 la parenthèse oracle
    « exerce exactement les jambes neuves » SUR-VENDAIT (corpus DÉQUE only,
    contradiction interne avec OBS A(i)) → reformulée, sur-vente du message de
    commit 4618f424d consignée immuable ; B-F5 §6 PÉRIMÉ (OBS « planifiées »
    soldées, #24 « waivés » dépassé, étape courante) → rafraîchi + bandeau
    ANTI-DÉRIVE (« l'état vivant = §1 + §2.10 ») ; B-F6 INFO → run.ok vérifié
    dans flux-spot-ab (jamais timer un échec) + note ancre-sonde. Acquis B :
    checkouts réels (849 à f7f248c41, 850 au tip ×2, +4 É-U re-prouvé),
    7 re-poses de mutants au bit, spot-ab EXÉCUTÉ sur 2 worktrees réels
    (fidèle, exit 0), npm run check COMPLET vert (9666 = 9642+24/0, 8 lanes
    lint individuellement), goldens 16/16, fuzz 3313/3777 re-courues, pristine
    hashé intact avant/après.
    **SYNC #2 FAIT (2026-07-12, post-round-1) : les 4 refs = 7ab1f06a4** — le trunk
    apportait le chantier COVERAGE-HARDENING (T2 harnais de mutation MÉCANISÉ
    `npm run mutate` + scripts/flux-mutants.mjs/flux-mutate.mjs ; B1 cost
    golden-lock ; D1 loader compile-guard) ; merge propre ; gates de l'union :
    tsc 0, **test:flux 857 = 854+3 (NOUVELLE RÉF — le +7 vient du chantier
    coverage, pas de la tranche U)**, oracle 663/0, **check 9817 = 9793+24/0**.
    LEÇON consignée : la condition tip-immobile du protocole se vérifie par
    ANCESTRY (`git merge-base --is-ancestor origin/trunk branche`), JAMAIS par
    comparaison d'un hash long recopié (fausse alerte vécue — hash fabriqué).
    ROUND 2 (candidat 2-CLEAN #1) lancé sur clones frais au tip 7ab1f06a4.
    RECORD IMMUABLE (scellage U R2 B-F3) : le message du commit `690e89a2b` dit
    « catalogue corrigé » — le catalogue est READ-ONLY et VIERGE (log vide depuis
    b28e04f62) ; la correction vit ICI (politique records immuables, même classe
    que la sur-vente 4618f424d).
    **SCELLAGE ROUND 2 PURGÉ (2026-07-12, clones 7ab1f06a4 — STREAK 0).**
    A DIRTY 2 LOW test-only (mutants neufs SURVIVANTS) : A2-F1 la regex ALTERNÉE
    du test RD3 acceptait l'ÉCHANGE des libellés harmonisés → pattern attendu
    PAR FORGE aux 3 jambes (mutant SWAP dag-validate prouvé rouge puis restauré —
    incident de restauration partielle vécu : script python sans asserts, purgé
    par checkout du seul fichier [zéro fix voulu dedans] ; LEÇON : toute
    restauration par script DOIT asserter ses replaces) ; A2-F2 le trim lint
    n'était verrouillé que sur 2 des 3 chemins → kills label-forgé espacé/tabulé
    (patron TOTALITÉ), mutant N6 (trim retiré du seul chemin label×catalogue)
    prouvé rouge puis restauré. Acquis A round 2 : 7/7 mutants du log rejoués
    exacts (cellules 8/147 re-confirmées) ; anti-tautologie des pins M-U11
    vérifiée par CALCUL et EXÉCUTION ; edges verts (setParams PENDANT advance
    sur mixte [sites déroulés insensibles au switch à chaud], warmupRange 100 %
    déroulé [n=0 no-op bit-intact, fenêtre ≡ batch], capacité PLANCHER au corpus
    de gate [design, pas un finding], winw p minimal [alma(1)/alma(2)/
    hammingMa(2) déroulés ≡ interp ; hammingMa(1) refus pré-existant propre]) ;
    fuzz 5150 3/3 ; T2 `npm run mutate` : AUCUNE cible É-U au catalogue du
    harnais (2/2 WA tuées) — **OBS pour le chantier coverage-hardening : ajouter
    des cibles É-U à son catalogue T2** (hors périmètre tranche U, à relayer).
    B DIRTY 2 LOW + 1 INFO zéro-code, PURGÉ cabafdf56 (§1 « #24 continue » →
    état FINAL owner COMPLETED pas-de-round-9 ; §6 « Slice P EN COURS » résiduel
    → CLOSE ; record immuable 690e89a2b « catalogue corrigé » consigné). Acquis
    B round 2 : purges R1 fidèles point par point, syncs BYTE-IDENTIQUES au
    merge-tree (les 2), +7 tests attribués au chantier coverage par git log,
    24/24 cibles T2 opérables post-É-U, check 9817 = 9793+24/0, consignation
    sync-2-en-vol vérifiée fidèle (pattern accepté).
    **SYNC #3 FAIT (2026-07-12, post-round-2)** : le trunk apportait la SUITE du
    chantier coverage (T3-T6) + skin-lab ssim (hors globs test:flux) ; le +3 de
    test:flux = infer G1 ×2 (`98690bbdf`, T4) + énumération de REJET parser/infer
    (`2f944499c`, T3) — ATTRIBUTION CORRIGÉE scellage R3 B-F1 (la première
    consignation créditait ssim, qui est playwright hors-suite ; contrôle
    d'attribution du round 2 réappliqué). Merge propre ; gates union : tsc 0,
    **test:flux 860 = 857+3 (nouvelle réf)**, oracle 663/0, **check 9877 =
    9853+24/0** ; refs : trunk ff au merge, la consignation docs suit d'un
    commit (pattern accepté round 2).
    **SCELLAGE ROUND 3 (2026-07-12, clones bba234bab) : A CLEAN / B 2L doc PURGÉS
    d5ac5417f — STREAK 0** (B dirty ⇒ le round ne compte pas ; rounds 4-5 = les
    candidats). B-F1 : l'attribution du +3 du sync 3 créditait ssim — réel = T3/T4
    coverage (infer G1 ×2 `98690bbdf` + REJECT `2f944499c`), corrigée ; B-F2 :
    line-ref emitWinwTable :2218 dérivée par les insertions É-U de la même tranche
    → ANCRÉE au hash (standard du doc). Acquis B R3 : purges round 2 re-prouvées
    PAR EXÉCUTION, oracle contre dump FRAIS régénéré (non-complice), §2.10
    bout-en-bout (10/10 hashes ancêtres, 11/11 descriptions mutants conformes).
    **A CLEAN — le premier du scellage** : re-jeux round 2 3/3 (swap, N6, cci→1) ;
    5 mutants neufs — N1 ordre PARTAGÉ deux-jambes (posDec inversé partout) TUÉ
    par la jambe ≡interp SEULE [l'angle « écart partagé invisible au A/B » a son
    filet] ; N2 warmup-if avant store-ring stderr TUÉ ≡interp 1re fenêtre ; N3
    unrolledScans++ avant le check budget TUÉ par le pin 5/6 [les pins mordent la
    télémétrie elle-même] ; N4 usedKinds inconditionnel (k_* morte en 100 % const)
    SURVIVANT à la suite MAIS ÉQUIVALENT-PROUVÉ AUX OCTETS (sha-identiques ×3
    modules témoins — binaryen O3 DCE la fonction morte ; classe M-A5) — **OBS à
    relayer au chantier T2 : la propriété « zéro k_* morte » est DOUBLEMENT portée
    [usedKinds + DCE], une cible coverage devrait sonder le temps d'émission, pas
    les octets** ; N5 boucle CL cci inversée (jambe else SEULE) TUÉE par DÉCADES
    SEULE (3 ULP) — **JURISPRUDENCE (a) GÉNÉRALISÉE : décades arme rotations ET
    inversions, hostile/propre aveugles même à une inversion complète**. Analyse
    ligne-à-ligne : jambes CL ≡ k_* VERBATIM (3 kernels), inlineWinwUnrolled ≡
    original, dispatch sans fall-through possible. Stress croisé 15 sinks (10
    déroulés + 1 fallback-budget RÉEL + 2 CL + percentrank + knob coexistant) :
    unrolledScans=10 exact, 3 moteurs AU BIT × 3 datasets, sweep, POISON,
    continuation — tout vert. Fuzz 6800 3/3.
    **SYNC #4 FAIT (2026-07-12, post-round-3)** : le trunk apportait **#24 SCELLÉ
    2-CLEAN EN PROPRE par la session dédiée** (rounds ≤ 13 : R11 fix masque
    O(n²)→O(n), R12+13 zéro-finding, merge `196b163f5`) + fix lint:timing (pin
    perf extrait en RUN_PERF ⇒ +1 skip) — §1 ré-ancré (l'état « pas de round 9 »
    était le ruling à son heure). Gates union : tsc 0, **test:flux 861 = 857+4
    (nouvelle réf — 3 RUN_SLOW + 1 RUN_PERF)**, oracle 663/0, **check 9878 =
    9853+25/0**.
    **OBS RELAYABLES → IMPLÉMENTÉES (owner GO 2026-07-12, commit `fa4148151`)** :
    cluster `EU-*` de 6 cibles ajouté au catalogue T2 du chantier coverage
    (scripts/flux-mutants.mjs + note au §5 de son handoff) — poids déroulé (M-U1),
    frontière budget (M-U10), tarif par-kind (M-U11), ré-init pass2 cci (M-U5 — la
    jurisprudence DÉCADES MÉCANISÉE), garde RD3 émission, scratch POISON (M-RV2).
    **6/6 KILLED** (`npm run mutate -- --only=EU`, adequacy 100 %) ; premier patch
    cci DÉGÉNÉRÉ détecté AU TEMPS DE KILL (0.2 s = erreur de syntaxe, queue de
    commentaire pendante) → corrigé (commentaire de ligne absorbant), re-tué en
    3.6 s = la vraie jambe décades — LEÇON : un kill anormalement rapide au
    harnais T2 = suspecter un mutant dégénéré. Consigne anti-DCE gravée AU
    CATALOGUE (jamais de cible usedKinds — équivalent-octets prouvé R3 N4 ;
    oracle = temps d'émission/census pré-optimize).
    **SCELLAGE ROUND 4 (2026-07-12, EN OPUS — ordre owner, clones 84e06d5b0) :
    A CLEAN / B 1L PURGÉ fc77f2a0e — STREAK 0** (B dirty ⇒ rounds 5-6 = les
    candidats). B-F1 : le §6 portait la TROISIÈME narration #24 (« 8 rounds/pas
    de round 9 » + citation d'un bandeau disant l'inverse) — le commit sync-4
    avait mis à jour le §1 mais pas le §6 sur le MÊME sujet → rafraîchi au
    patron §1. Acquis B R4 : attribution +3 re-comptée AU test() près
    (98690bbdf = 2, 2f944499c = 1, tous les autres commits du range = +0),
    ancres :2218/:2473 vérifiées AU BYTE (wasm.ts inchangé depuis bba234bab),
    consignation R3 confirmée code-ancrée N1..N5, chaînes des comptes
    re-vérifiables, check 9878/0.
    **A CLEAN (le 2ᵉ)** : M-U5/M-U10 rejoués exacts (décades 1-ULP, budget-PILE) ;
    6 mutants neufs — N-A décalage-poids DANS LA BOUCLE CL wma TUÉ via la jambe
    _disableUnroll (la jambe CL EST couverte) ; N-B garde mad→1e-3 SURVIT au test
    É-U mais TUÉE PAR LA GATE I7 INTERNE de compileDagWasm (métamorphique
    périodes-singulières cci(2) → {ok:false}) — l'oracle ne voit pas cci, la
    gate embarquée SI ; N-C garde |dd|→1e-3 BYTE-ÉQUIVALENT prouvé (dd const ≥ 6
    ∀ p ≥ 3, DCE — classe M-A5/N4) ; N-D CANON ema→0 TUÉ par le métamorphique
    (l'oracle reste 663/0 : cécité deque-only CONFIRMÉE EMPIRIQUEMENT) ;
    N-E poke du spike : fragilité d'auto-assertion du script de MESURE (classée
    OBS-hygiène) → **AUTO-ASSERT POSÉ ce round** (le binaire S doit garder ≥ 3
    fonctions post-optimize — poke inopérant ⇒ exit 1) ; N-F ro-wSum retiré :
    +8 octets/site, VALEURS INTACTES — propriété octets-winw non-pinée PAR
    DESIGN (classée OBS-coverage, relayable : cible octets/émission winw).
    DÉTERMINISME CROSS-PROCESS prouvé : sha wasm IDENTIQUES ×2 process sur
    4 scénarios (const déroulé, _disableUnroll, knob runtime, mixte 4-kinds) —
    zéro fuite d'ordre-Map/Date/random au codegen. Fuzz 7777 3/3.
    **SYNC #5 FAIT (2026-07-12, post-round-4) : PREMIER CONFLIT du protocole,
    résolu par UNION** — le trunk apportait la ventilation FDK scellée (13 docs
    2-CLEAN, owner GO §5.3) + D2 schema-close du loader + E2 seam WorkerCtor
    (changements PRODUCTION owner-approved du chantier coverage) + son cluster
    WK-* au catalogue T2 ⇒ conflit scripts/flux-mutants.mjs avec mon cluster
    EU-* → union (WK puis EU, déclarations fusionnées), catalogue re-listé
    opérable, **harnais re-couru sur LES DEUX clusters : EU 6/6 + WK 2/2
    KILLED**. Gates union : tsc 0, **test:flux 865 = 860+5 (nouvelle réf)**,
    oracle 663/0, **check 9882 = 9856+26/0**. RESTE (tranche U) : voir ci-dessous.
    **SCELLAGE ROUND 5 (2026-07-12, EN OPUS, clones b11afa426) : A CLEAN × B CLEAN
    — STREAK 1 (premier round intégralement propre).**
    A : cluster EU 6/6 ×2 runs + `--full` autoritaire (EU-cci 3.6 s via décades,
    temps tous > 1 s = non-dégénérés, outlier 13 s = contention re-couru 4.3 s) ;
    union WK+EU sans doublon/perte (36 mutants, ids uniques) ; AUTO-ASSERT du
    spike prouvé PORTEUR par double expérience (poke-retiré+assert-intact →
    exit 1 « 1 fonction » ; assert-muté → silence) ; seuil ≥ 3 TENDU ∀ familles
    S ∀ p ; alma exclu à raison. B : fidélité fa4148151/f59f3132f/3f989f3ac
    vérifiée au code ; 3 narrations #24 ALIGNÉES (hashes résolus) ; union sync-5
    prouvée dans LES DEUX SENS vs les 2 parents (rien perdu ; le trunk apportait
    aussi LD-meta-keys auto-mergé — catalogue complet 36/36 KILLED isolé) ;
    non-interférence D2/E2/FDK × tranche U (unrolledScans ABSENT de meta.json/
    META_KEYS — gate D2 verte ; workers orthogonal) ; 5ᵉ skip attribué
    (1fd06e2cc, trunk, sync 5) ; chaîne des comptes bouclée EMPIRIQUEMENT.
    LEÇON B (méthodo, consignée) : JAMAIS `npm run mutate` en concurrence avec
    `npm run check` dans le MÊME clone (mutation transitoire contamine — vécu,
    détecté, check relancé isolé vert). OBS RELAYABLE (chantier coverage, hors
    tranche) : le §5-body de son handoff dit encore « 24 mutants, 18/24 » —
    réel 36/36 (framing historique, à réconcilier par lui).
    **SYNC #6 FAIT (2026-07-12, post-round-5)** : premier push trunk REJETÉ non-ff
    (course — l'autre session poussait), re-fetch + merge PROPRE : le trunk
    apportait **le câblage `npm run mutate` en PREDEPLOY (le catalogue T2 — dont
    le cluster EU — gate désormais les déploiements)** + G2 pin fraîcheur
    grammaire↔artefact (+1 test) + cosmétique FDK. Gates union : tsc 0,
    **test:flux 866 = 861+5 (nouvelle réf)**, oracle 663/0, **check 9883 =
    9857+26/0**. **SCELLAGE ROUND 6 (LE SCELLANT — 2026-07-12, EN OPUS, clones 6eb71a2de) :
    A CLEAN × B CLEAN ⇒ TRANCHE U SCELLÉE 2×CLEAN (rounds 5+6 consécutifs
    zéro-finding).** A round 6 : nids DÉROULÉ∘DÉROULÉ jamais sondés — 11 nids
    const (triples + cci∘cci double-émission) × 3 datasets = 66 byte-compares +
    4 nids runtime × sweep = 32, TOUS verts (sûreté prouvée : dep() = local.get
    MÉMOÏSÉ ⇒ X() idempotent, l'anneau interne n'est jamais double-stocké) ;
    predeploy-wire exécuté tel quel (36/36, exit-1 sur survivant ⇒ un garde
    const-scan cassé BLOQUE le deploy) ; M-RV1 + M-RD3-B re-joués hors-harnais
    (cellule 8 exacte ; indépendance des miroirs re-confirmée). B round 6 :
    consignation R5 fidèle (36 = 7IL+4COST+8LD+6INF+2WA+1COLOR+2WK+6EU) ;
    merge sync-6 prouvé au merge-tree (0 conflit, arbre identique) ; G2 = +1
    test confirmé (866 = 865+1) ; relecture finale §2.10 propre (10 hashes
    résolus concordants, refs vivantes, seed 0xe001 ×4, BENCH §0ter ≡ état
    final) ; oracle NON-COMPLICE (réf re-dumpée de 989f95d03 par le reviewer) ;
    non-findings transparents (U_MAX prose vs UNROLL_MAX symbole : raccourci de
    spec légitime — le log mutant nomme le vrai symbole). GATES DE SCELLAGE :
    tsc 0 · test:flux 866 = 861+5 · oracle 663/0 · goldens ×4 · check 9883 =
    9857+26/0 · mutate 36/36. PÉRIMÈTRE SCELLÉ : b28e04f62..6eb71a2de (spike →
    feat É-U → revues inter-step → 3 items owner-GO → 6 rounds de scellage +
    6 syncs bidirectionnels — 1er conflit du protocole résolu par union au
    sync 5). Les commits POST-tip (6cee2d65b/b7b19aefc = retrofits #12) sont
    la TRANCHE SUIVANTE, hors périmètre du scellage — pipeline owner.
    **MERGE FINAL §3.4 : le protocole de sync bidirectionnel A DÉJÀ FAIT le
    travail (trunk ≡ branche à chaque round — 4 refs alignées au dernier
    sync)** ; la clôture = ce commit de consignation + ff final + push.
    **RETROFITS VAGUE-2 (#12) — OUVERTS EN PARALLÈLE DU ROUND 6 (pipeline owner,
    commit `6cee2d65b` POST-tip-de-round) :**
    (a) **P3-triggers : NO-FIRE CONSTATÉ, CLOS** — le trigger du catalogue
    (« the ladder [P3] only survives if extreme-clamp semantics must be
    preserved », §P2.5) a été ÉTEINT par le GO owner P2.5 (le ruling CHANGE
    précisément cette sémantique). Aucune échelle de variantes à construire.
    (b) **Q1 (P1.5) CÂBLÉ AU SERVICE** — DÉCOUVERTE : le handle portait DÉJÀ
    run(data, dataRev?) + skip du bitCopy (tranche F/É6) SANS test ni
    consommateur. Câblage : jeton NUMÉRIQUE minté du COUPLE (identité objet
    cols, rev) — JAMAIS rev seul (piège bundle-switch : un bundle neuf repart à
    rev=1 ⇒ colonnes STALE silencieuses — IMPOSSIBLE par construction, WeakMap
    cols → rev → jeton, borne 4 revs/bundle) ; 2 sites câblés (solo +
    runShared ; flotte N/A par design — workers one-shot par lot) ; stat
    dataRevRuns. Analyse honnête : les mémos service dédupliquent déjà les runs
    même-tick — le skip paie sur évictions/re-runs ; la valeur testable = la
    JUSTESSE du jeton. TESTS handle (skip/stale-contractuel/bump/sans-jeton/
    n-change — ORDRE PORTEUR consigné : la jambe sans-jeton désarme lastCopy,
    M-Q1H survivant puis TUÉ au réordonnancement) + service (piège
    bundle-switch discriminant). MUTANTS M-Q1 (rev seul) / M-Q1H (garde n) /
    M-VIS tués+restaurés (diff wasm-run final = 0).
    (c) **TÉLÉMÉTRIE VISIBILITÉ step-0 POSÉE (Decision record « now » — SOLDÉ)**
    — le signal existait : setActive reçoit `visible?` de la glue chart.
    Comptes FLUX-seuls (ordre du lookup PORTEUR — M-VIS), versés AVANT
    l'early-return « même ensemble » : visActiveTotal/Hidden + visSamples/
    TotalAccum/HiddenAccum (ratio de session = LA donnée du ruling partial-run).
    (d) **câblage warmupRange → engine-core : FAIT `d3932be87`** — couture
    feedRange OPTIONNELLE au descripteur REC (engine-core l'appelle sur les
    segments feed-only [coldCompute entier ; replay : préfixe < a, suffixe > b],
    chunks ARRÊTÉS à chaque frontière K — snapshots identiques, parité loi É6 ;
    natifs sans le champ = boucle historique INCHANGÉE) ; recFeedRange côté flux
    (scratch f64 grow-only, coercitions f32→f64 IDENTIQUES à recAdvance ⇒
    byte-parité par construction, fallback par-barre sur discontiguïté/capacité).
    TESTS : jumeau A/B ≡ oracle AU BIT (joints K) + preuve-de-chemin (comptage
    advance nA ≪ nB) + DENSITÉ des checkpoints sur persist-au-premier-pull
    (barOf[c] = c·K sans trou — le seul hasard réel du chunking est un
    checkpoint MANQUÉ, PERF-only jamais octets). MUTANTS M-WR1v (chunk non
    aligné values-walk) ROUGE via densité [variante coldCompute ÉQUIVALENTE par
    induction d'alignement — les départs de marche sont toujours c·K],
    M-WR2 (i1 sans nourrir) ROUGE contiguïté, M-WR3 (close←open) ROUGE au bit —
    restaurés. Adaptations structurelles §3.2 : témoins compte-advance → BARRES
    MARCHÉES 2 canaux ; MORSURE « nourrissage abandonné » masque feedRange avec
    son mutant (le batch contournerait l'advance muté).
    **#12 COMPLET (4/4)** — gates : tsc 0, **test:flux 871 = 866+5 (+2)**,
    oracle 663/0, **check 9888 = 9862+26/0** (engine-core touché : chemins
    natifs prouvés intacts par le check complet + le jumeau).
    **REVUE INTER-STEP RETROFITS : A DIRTY 1L / B CLEAN → PURGE 885a8e791**
    (A-F1 : la densité du chemin COLDCOMPUTE — constructeur PRIMAIRE des
    checkpoints, sa propre arithmétique de chunk — n'était verrouillée par RIEN :
    mutant M-WR4 [+2K] survivant à la suite ENTIÈRE [densité ÷2, sorties
    byte-correctes = régression perf indétectable] → assertions barOf[c] = c·8
    posées au jumeau sur le store d'engA [coldCompute module-prêt], M-WR4 tué
    slot 1 + restauré — BACK-ANNOTATION de scellage : cette purge n'était pas
    encore décrite ici, relais B-round-1 résorbé ; 4 équivalents prouvés par A :
    _win-retiré, garde i1<=i0 morte, coldCompute+K aligné-par-induction, borne
    4-revs correctness-neutre [jeton monotone ⇒ zéro collision] ; nit B : les
    2 refs :315 historiques ANCRÉES).
    **SCELLAGE RETROFITS ROUND 1 (Opus, clones 885a8e791) : A CLEAN × B CLEAN —
    STREAK 1.** A : M-WR4/M-WR3/M-Q1H rejoués exacts ; 6 sondes vierges vertes
    (setSeries répété [densité re-bâtie, zéro checkpoint stale], liveMod partagé
    sous interleaving [restore-intégral tient], télémétrie sur tableau muté
    en place [recomptage frais], feedScratch K=1→4096→1 [subarray borne],
    run(data,rev) post-warmupRange [recopie, n=0 préserve le jeton], borne
    4-revs [éviction ⇒ jeton neuf ⇒ recopie]) ; NON-VACUITÉ prouvée (M-WR2 posé
    ⇒ sondes feedRange rouges, orthogonales vertes). B : purge 885a8e791 FIDÈLE
    (M-WR4 reproduit mot-pour-mot + PROUVÉ survivant pré-purge par
    checkout-parent [18/18 vert avec le mutant sur l'arbre d8a3cbcd3] ; littéral
    c·8 anti-dérive-symétrique conforme GOTCHA §4(e) ; ancres :315 justes) ;
    FLAKY parser.test CARACTÉRISÉ pour le relais coverage (round 1 : 0 échec
    dur / ~33 observations dont 2 checks RUN_SLOW CONCURRENTS ; wall-time
    d'énumération ×12-45 sous famine ; round 2 : PREMIER ÉCHEC DUR observé —
    AssertionError de course grammaire-non-prête [parse erroné ⇒ garde de
    sous-arité manquée ⇒ « builtin sous-arité : ACCEPTÉ »] pendant le npm run
    check de B sous charge concurrente du workstream bench, VERT au re-run
    complet et en isolation ; l'exclusion initiale « mode attendu = timeout
    runner, pas AssertionError » est FALSIFIÉE [purge B-F1 round 2, classe
    B-F4-U : affirmation de consignation inexacte] et contredisait le remède
    grammaire-sérielle consigné à côté — modes réels = timeout runner OU
    AssertionError de course ; remèdes candidats INCHANGÉS : slowTests en série
    sous RUN_SLOW ou rebuild-grammaire en voie sérielle) ; gates
    871/9888/36-36/18-18 au chiffre. RELAIS PROTOCOLE
    (B) : le tip a bougé PENDANT le round (workstream bench #13 parallèle —
    voulu par l'owner) ⇒ SYNC avant round 2, clones au tip frais.
    **SCELLAGE ROUND 2 (Opus, clones f4bd9d91c) : A CLEAN × B DIRTY 1 LOW —
    STREAK 0, purge B-F1 = la correction de caractérisation flaky ci-dessus.**
    A : M-WR2 (recFeedRange prétend nourrir sans avancer mod.bars(), RED 14/18
    contiguïté) + M-Q1 (jeton rev-seul, RED PRÉCIS 2/68 = exactement les 2
    tests bundle-switch) rejoués distincts du round 1 ; mutate COMPLET 36/36 ;
    exports kernels × tranche : PURETÉ prouvée (les kernels ne lisent que src +
    CANON_NAN write-once, n'écrivent que le out fourni ⇒ un consommateur ne
    peut pas muter l'état interne) + ORTHOGONALITÉ STRUCTURELLE (wasm.ts
    n'importe d'interp.ts que types + runDag, AUCUN kernel ⇒ l'export ne peut
    pas changer les octets wasm — preuve plus forte qu'un sha) ; M-WRCLAMP :
    site JAMAIS muté (clamp fenêtre du replay engine-core:336 terme 3
    `i<a?a:walkEnd+1`) prouvé PORTEUR — retiré, RED 14/18 (le préfixe
    nourrirait DANS la fenêtre émise) ; atomicité warmupRange vérifiée dur
    (garde hôte n>cap AVANT wasm/bitCopy, garde codegen avant toute mutation,
    barCount écrit UNE fois en fin ⇒ le fallback contiguïté part d'un
    mod.bars() intact). B : consignation round 1 FIDÈLE (back-annotation A-F1
    exacte vs 885a8e791, lag « RESTE : revue inter-step » résorbé vérifié) ;
    comptes justes (871=866+5, 9888=9862+26, 36/36, 18/18) ; line-refs ✓
    (§4(e), §3.2, citation §P2.5 exacte au catalogue, :315 historique) ;
    doc-vs-code Q1/feedRange champ-à-champ (WeakMap cols→rev→jeton, borne
    4-revs, solo+runShared ; replay préfixe<a/suffixe>b, coercitions ≡
    recAdvance, fallbacks contiguïté/capacité) ; bench COHABITE (« zéro
    comportement » exact — diff = mot-clé export seul ; test:flux 871 CONSTANT
    avant/après bb40a01a8 ; le bench n'importe RIEN des retrofits, grep 0).
    Non-finding consigné : msg bb40a01a8 « 14 kernels (kSma..kCum) » — le 14ᵉ
    est kRolling, compte juste, libellé de plage lâche, msg immuable.
    **SCELLAGE ROUND 3 (Opus, clones 8dae3e75e — tip = union avec le merge
    étranger DP-3 T4 re-gatée) : A CLEAN × B CLEAN — STREAK 1.**
    A : M-WR1v rejoué (nextK désaligné values-walk → RED 2/18 : checkpoint
    184 troué [barOf −1 ≠ 184] + pan droit O(K+fenêtre) cassé [989 > 459]) ;
    M-VIS rejoué (comptage déplacé AVANT le guard registeredTypes → RED 1/68 :
    natif compté, 4 ≠ 3) — les 2 non-dégénérés (durées ≈ baseline, restaurations
    assertées sans git-checkout) ; mutate 36/36 ; angle vierge : jeton Q1
    CROSS-MODULE sur cols PARTAGÉ (2 modules d'un service, 6 rounds entrelacés,
    mutation in-place + bump rev + NaN, franchissement borne LRU 4-revs —
    serves=12/misses=0, chaque module ≡ SON oracle interp à l'octet,
    idempotence re-run même (cols,rev)) + accumulateurs télémétrie sous churn
    8 rounds (samples=8/totalAccum=36/hiddenAccum=15 exacts ; setActive vide et
    natif-seul ne SAMPLENT pas [garde visTotal>0] ; vide final zéroise le
    snapshot, cumulés intacts) — TOUT A TENU. B : consignation 56ea592d8
    re-dérivée mot à mot (correction B-F1 verbatim ; l'exclusion falsifiée ne
    survit NULLE part ailleurs dans docs/ [grep] ; M-WRCLAMP REJOUÉ RED 14/18 →
    restore byte-identique → 18/18 ; orthogonalité wasm.ts:63-64 = types +
    runDag SEULS ; pureté re-lue intégralement [26 sites d'écriture TOUS vers
    out, rings = allocations locales] ; comptes 871/36-36/2-68/:336 au chiffre ;
    non-finding kRolling exact) ; cohabitation DP-3 PROPRE (36 fichiers, 100 %
    chart/3D/gpu/docs, ZÉRO src/flux ni engine-core [hard-grep] ; registry.ts =
    'pf' ajouté à unsupportedOn de mfi/obv/vwap/cmf — orthogonal aux
    descripteurs REC/feedRange ; NOTE : périmètre réel plus large que la liste
    du mandat [chart-3d, gpu-oracle, 3 docs] mais zéro flux) ; gates UNION
    toutes vertes : tsc 0, test:flux 871=866+5/0, oracle 663/0, flux-engine
    18/18, **check 9919 = 9893+26/0 (le compte a monté 9888→9919, +31 = les
    tests chart DP-3 ; skips constants 26 ; tout-pass = critère)** ; flaky NON
    manifesté (zéro signature, aucun mode nouveau).
    **SCELLAGE ROUND 4 (SCELLANT — Opus, clones 3d9396a43) : A CLEAN × B CLEAN
    ⇒ STREAK 2 — TRANCHE RETROFITS VAGUE-2 SCELLÉE (2026-07-12).**
    A : re-jeu choisi M-WRCLAMP (la seule tenue correction-OCTET de
    l'échantillon — clamp fenêtre replay :336) RED 14/18 IDENTIQUE au record,
    restauration sha ≡ pristine ; MUTANT NEUF M-WALKEND (engine-core:326
    `walkEnd Math.max→Math.min` — site JAMAIS muté, propriété cardinale
    « cold-seed persiste JUSQU'À committedN », la falaise O(historique) du
    pan-droit) RED 2/18, assertions NOMMANT la propriété (989 > 459 + densité
    slot 23) — observation : l'assertion densité mord CE défaut ET M-WR1v
    (2 mécanismes distincts) ; mutate 36/36 ; angle vierge FINAL : Q1 ×
    setParams/reset/restore (« drag de knob », consommateur réel wasm-run:335,
    claim « reset/restore/setParams n'invalident pas [colonnes ≠ état] »
    couverte par AUCUN test committé) — TOUT TIENT (setParams entre runs
    même-jeton ⇒ SKIP garde D0 ET knob 50 lu par-barre ≡ interp(D0,50) ;
    reset/restore ne désarment PAS le jeton ; warmupRange invalide [re-copie] ;
    warmupRange(0) no-op n'invalide pas ; untoken désarme), NON-VACUITÉ
    prouvée (injection always-copy ⇒ rouge EXACT au test visé, restaurée).
    Traces sans-finding PORTEUSES : interaction warmupRange×Q1 INATTEIGNABLE
    via le service (slot.mod / slot.liveMod = instances STRICTEMENT séparées,
    flux-service:150/953-968 ; recFeedRange:492 = seul appelant warmupRange,
    sur liveMod ; la ligne wasm-run:383 couverte au niveau handle par
    wasm-window 806 [M-AA] + 824 [n=0] — PAS un trou) ; garde j>i du
    consommateur feedRange = équivalent-connu R1 (jamais j==i sur le chemin
    heureux) ; coercitions non-close de recFeedRange non-porteuses pour les
    kernels close-only (M-WR3 possède le seul champ porteur).
    B : re-dérivations EXACTES aux chiffres (M-WR1v 2/18 [989>459 + barOf
    −1≠184], M-VIS 1/68 [4≠3], M-WRCLAMP 14/18), restaurations
    sha256-assertées sans git-checkout ; extractions bench 22b1cd0d3/ae25db548
    BYTE-PRÉSERVANTES (diff ligne-à-ligne modulo len→period + sonde
    INDÉPENDANTE 32 cas interp≡wasm sur 4 fixtures hostiles — couverture que
    l'oracle-déqué n'a pas) et ZÉRO intersection tranche (interp.ts ∉ commits
    tranche ; wasm.ts intouché, n'importe que types + runDag) ; sondes
    angle-vierge de A (serves=12, samples=8…) non bit-reproduites PAR NATURE
    (hors-arbre), mécanisme committé-testé [garde visTotal>0 =
    flux-service.test:2504-2510] + cohérence interne — statut normal
    cross-vérifié par l'AUTRE relecteur ; grep exclusion falsifiée : 1 seule
    occurrence, taguée purge ; lint:purity 122 modules purs ; flaky NON
    manifesté (les 2 relecteurs).
    GATES DE SCELLAGE (les 2, indépendamment) : tsc 0 · test:flux 871 =
    866+5/0 · oracle 663/0 BYTE-IDENTIQUE · check 9919 = 9893+26/0 ·
    flux-engine 18/18 · mutate 36/36. Cohabitation observée par B : le
    checkout partagé portait des modifs non-commitées (workstream bench
    mid-increment, attendu) — clones figés non affectés.
    PÉRIMÈTRE SCELLÉ : 6cee2d65b (P3 no-fire + Q1 dirty-flag + télémétrie
    visibilité step-0) · d3932be87 (warmupRange→engine-core, feedRange
    générique) · 885a8e791 (purge A-F1 densité) + consignations
    f4bd9d91c/56ea592d8/3d9396a43 + celle-ci. Bilan scellage : 4 rounds
    (R2 : B-F1 LOW purgé), échantillon de tenues re-jouées à chaque round,
    2 mutants NEUFS de scellage (M-WRCLAMP R2, M-WALKEND R4 — tués,
    restaurés, consignés), 6 angles vierges (R1 sondes ×6, R2 exports/
    atomicité, R3 cross-module/churn, R4 drag-de-knob).
    SUITE (ORDRE OWNER 2026-07-12 : « wait before starting next seal pass ») :
    **PAUSE** — P2.11 (#14, GO antérieur, étape-0 .wat FAITE : binaryen ne
    fusionne pas [cmp-cond ne×4/select×4 vs idéal 2/2, chaîne Kleene ×10,
    cmp-sink fusion consommateur-seul possible]) et la certification bench
    (#13 : chrono machine calme + recalibration cost.ts + scaling mergé +
    rapport §8 + pré-U base-vs-tip) ATTENDENT l'instruction owner.
    PAUSE LEVÉE par le GO owner 2026-07-12 (« continue GO ultrathink best
    efficient state of the art implementation for P2.11 ») — voir item 11.
11. **Mini-tranche P2.11 — fusion cmp → consommateur-de-vérité (#14, owner GO
    2026-07-12, EN COURS — implémentation + tests + mutants FAITS, revue
    inter-step À LANCER).**
    DESIGN AS-BUILT (supérieur à la lettre du catalogue, découvert par le
    1er jet) : un cmp condition-consommé (cond de select, opérandes tx/ty de
    logic, opérande de not) pose ses 2 tests en locals i32 DÉDIÉES hors pool
    A13 — condNa = x≠x|y≠y, condRaw = prédicat brut (rawPred = LA table
    d'opérateurs partagée avec l'encode, zéro dérive) — À SON site d'émission ;
    son tri-state f64 se bâtit DESSUS (une seule évaluation) ; les
    consommateurs lisent les locals au lieu de décoder le f64 (c≠c puis c≠0 ;
    not : bras inversés). Multi-consommateurs : calcul UNIQUE (le « duplicate
    rawcmp » du catalogue est SANS OBJET). Sinks/consommateurs par-valeur :
    f64 émis, binaryen DCE quand mort. Kleene INTACT (fusion à l'opérande,
    JAMAIS à la combinaison and/or). Cmp bar-invariant É4 : sets au préambule,
    locals persistent — fusion valable aussi. Pré-scan condCmpIds : formes non
    concernées émises À L'IDENTIQUE. _disableCmpFusion TEST-ONLY.
    **LEÇON DU 1ER JET (jurisprudence)** : la forme catalogue naïve — re-tester
    les deps du cmp AU SITE CONSOMMATEUR — lisait un slot A13 RECYCLÉ (vivacité
    planifiée au cmp : close/open morts, slots réutilisés par high/low ⇒
    gt(low, high) ; bras inversés + NaN→bras). La GATE I7 EMBARQUÉE l'a tuée
    au 1er compile (60/105 divergences du smoke). Le design locals-dédiées
    n'étend AUCUNE vivacité — plan A13 et vérificateur I-M3-1 intouchés.
    Commits : 672e51c40 (émetteur), 47f3cc2be (tests + mutants).
    PREUVES : smoke 105 cas (21 progs × 5 datasets hostiles — instrument
    SCRATCHPAD non-committé, corrigé B-F1 : la 1ʳᵉ consignation disait
    « 17 » [17×5=85≠105], le libellé du script était faux ; le msg de
    672e51c40 porte le même 17 — record immuable) interp ≡ wasm à l'octet ;
    census .wat post-O3 — **SOURCES NOMMÉES** (scellage B-F3 : le chiffre était
    JUSTE mais la source n'était pas écrite ⇒ irreproductible ; un relecteur a
    mesuré une AUTRE forme [`and (volume > 500)`, dont l'opérande CONST se folde :
    ne 9→5] et a cru le chiffre faux) : sur `plot (close > open) ? high : low` →
    ne 4→2 / select 4→2 / nan 2→1 (forme IDÉALE du catalogue,
    matérialisation morte DCE'd) ; **TAILLE — MÉTRIQUE NOMMÉE** (scellage B-F2 : les %
    publiés étaient des CARACTÈRES du texte .wat, pas des octets — la leçon B-F3 était
    à moitié apprise : un census sans sa MÉTRIQUE est aussi irreproductible que sans sa
    source) : corps de step (section Code) **−15,5 %**, module entier **−5,3 %** ; sur `plot ((close > open) and (high > low)) ?
    high : low` [DEUX opérandes SÉRIE — pas de folding] → ne 10→6 / select 10→6 /
    nan 4→2 ; corps de step **−20,1 %**, module **−8,7 %** ; sur la forme à opérande
    const [`plot ((close > open) and (volume > 500)) ? high : low`] → ne 9→5, corps
    **−18,6 %**, module **−8,1 %**. cmp-sink : colonne préservée ;
    tests formels (table de cas engineered 16 barres [±0 : 0>−0 faux ;
    ±Inf PAS un trou ; NaN x/y/xy] + pivots Kleene épinglés [false-and-na →
    ELSE = le pivot, na-and-true → NaN, true-or-na → THEN] + fusé ≡ décodé
    8 progs × hostile/propre + knob runtime en condition via
    compileDagWasmPack [compileDagWasm RETIRE mode de son type — 1er jet du
    test divergeait fusion-ON ET OFF]) ; mutants M-P211-1..5 posés/tués/
    restaurés (script assertant, carte des rouges vérifiée) + cluster PF-*
    mécanisé (mutate 41/41) ; fuzz = la suite COMMITTÉE grammar-fuzz sous
    RUN_SLOW (3/3 dont volume 2000), seed session 77177 par env — chaque
    échantillon passe la gate I7 embarquée (= différentiel sémantique
    fusé-vs-interp) ; le SEED n'est pas un artefact du repo (B-F1 :
    étiquetage). GATES : tsc 0 · test:flux 875 = 870+5/0 (+4) · oracle 663/0.
    MESURE A/B ENTRELACÉE (ancre 0.100 HORS BANDE — INDICATIF, l'officiel =
    certification bench) : screener C2 −3,5 %, meanrev-signaux −7,0 %,
    signal-dense (6 cmp/3 and/3 selects) −14,6 %, contrôle kernel-pur +4,6 %
    (= plancher de bruit) — famille catalogue (−5..−10 % signal-heavy).
    NOTE cost.ts : la ligne cmp (**32,6 cu** — cost.ts:46 ; le catalogue P2.11 cite
    « cmp 26.9 », valeur PRÉ-O4b, relevée à 32,6 par la recalibration 8e86085d4 —
    DISCORDANCE consignée ici, le catalogue reste READ-ONLY) SURESTIME désormais
    les paires fusées —
    recalibration PARQUÉE à la certification bench (décision Slice U,
    inchangée).
    **REVUE INTER-STEP (passe 1/3 du budget owner « pause après la passe 3
    si pas SEAL » ; Opus, clones f2b7ee1a0) : A DIRTY (A-F1 MEDIUM + A-F2
    LOW, couverture — correction JAMAIS cassée) × B DIRTY (B-F1 LOW,
    doc-seul) → PURGE zéro-différé (ce commit).**
    A-F1 : la fusion n'était exercée sur le chemin LIVE/ADVANCE par AUCUN
    test (tous les tests advance existants = kernels sans cmp-condition ;
    merged pareil) — le régresseur manquant de la leçon slot-recyclé ; A a
    PROUVÉ live≡batch≡interp par sondes (table 16 barres + merged) puis
    exigé la garde. A-F2 : aucun cmp INVARIANT fusé testé (condNa/condRaw
    traversent préambule↔boucle — l'instance la plus aiguë d'A-F1) ; sonde
    A verte (sweep 5 combos). PURGE = test « LIVE/ADVANCE sur du FUSÉ +
    cmp INVARIANT sous sweep » : 4 progs fusés en advance barre-à-barre ≡
    batch ≡ interp sur la table engineered (volume désormais VARIÉ
    900/100/NaN — arme Kleene en live) + knob<knob invariant en cond des
    3 consommateurs + sink, batch ET advance × 5 combos (direction,
    égalité, bornes). B-F1 : arithmétique §2.11 « 17 progs × 5 = 105 »
    fausse (17×5=85 ; vrai compte 21 — libellé du smoke erroné, corrigé
    ci-dessus) + smoke/fuzz cités sans étiquette scratchpad/env (corrigé).
    A a aussi formé 2 mutants NEUFS value-bearing (NAN-arm du tri-state
    f64 [tué par la jambe colonne-sink SEULE — surface gardée par les
    value-sinks, jamais par les consommateurs] ; bras vrai/faux du triOf
    [tué par Kleene]) — TUÉS par la suite EXISTANTE = adéquation, pas de
    fix. Validations B : census re-dérivé EXACT, check 9923 = 9897+26/0,
    mutate 41/41 (fail-counts 2/5/4/2/2), find-strings uniques, tests
    re-dérivés à la main, cohabitation retrofits/É-U DISJOINTE (hunks
    1876-2039 vs unroll), étiquetage A/B honnête.
    **SCELLAGE ROUND 1 (= PASSE 2/3 du budget ; Opus, clones 16364127b) :
    A CLEAN × B CLEAN — STREAK 1.**
    A : PF-tri-nan rejoué (RED exact :1103 « true-and-na → NaN » [oracle
    7ff8 ≠ wasm 3ff0 = effondré en faux→ELSE], collatéraux cohérents, kill
    harness 12.9 s ≫ seuil dégénéré) ; ANTI-PURGE caractérisée par 2
    pistes : sabotage préambule-invariant → capté par la GATE PACK :1198
    (la jambe A-F2 est SUBSUMÉE par la gate de compileDagWasmPack [passe
    live incluse] — défensif, cohérent avec sa cotation LOW) ; lecture
    DÉCALÉE d'un consommateur fusé (not : f.raw→f.na, mutation neuve hors
    catalogue) → le NOUVEAU test de purge rougit PAR SA PROPRE assertion
    :1189 sur le chemin emitOK GATE-FREE (advance≡interp = l'assertion
    porteuse d'A-F1) — le test tue ce qu'il prétend garder ; mutate 41/41 ;
    2 angles vierges TENUS : chaîne select→cmp→select (4/4
    fusé≡interp≡décodé + batch≡advance, pivots NaN traversants épinglés)
    et snapshot/restore × fusé (restore+advance RE-DÉRIVE condNa/condRaw ≡
    advance ininterrompu ≡ interp ; snapshot octet HISTOIRE-INDÉPENDANT ⇒
    les locals i32 de fusion sont HORS de la région d'état snapshotée —
    preuve d'architecture).
    B : purge FIDÈLE mot à mot (test :1165-1210 = le § exactement ; volume
    varié :1046 ; 5 combos ; garde 2-knobs) ; B-F1 CLOS (21×5=105 fermé ;
    seed 77177 CONFIRMÉ absent du repo [git grep : la note doc seule,
    golden-vectors = seed 42] ; fuzz = grammar-fuzz COMMITTÉ,
    checkSample→compileDagWasm :345, BASE 0xf122d09a + env FUZZ_SEED) ;
    les 2 mutants neufs de la revue A REJOUÉS conformes (NAN-arm :
    Kleene/knob VERTS, table/décodé/live ROUGES sur les sinks-VALEUR
    seuls ; bras triOf : Kleene/logic ROUGES, table/knob VERTS) ;
    PF-raw-swap rejoué (THEN/ELSE inversés barre 0, 5/5 rouges → restore
    5/5 verts) ; gates aux chiffres : tsc 0 · test:flux 876 = 871+5/0 ·
    oracle 663/0 SELF-CONTAINED (dump base eb0f20c39 → compare tip : zéro
    collatéral P2.11 NI merge) · check 9924 = 9898+26/0 · mutate 41/41 ;
    RÉCONCILIATION fail-counts : consignés passe-1 (2/5/4/2/2, clones
    f2b7ee1a0 PRÉ-purge) vs tip (3/6/5/3/3) = +1 partout = le test de
    purge tue AUSSI les 5 PF-* — fermé, snapshots historiques fidèles ;
    cohabitation DISJOINTE par diff/grep (4 fichiers touchés ; wasm.ts :
    fusion 1876-2039 vs unroll/É-U 102-527/574/1200-1393/2103-2172 —
    zéro intersection ; bench et interp.ts INTOUCHÉS).
    STREAK 1 (sur le tip 16364127b — voir la RÉINITIALISATION ci-dessous).
    **DURCISSEMENT (GO owner 2026-07-13 : « full rigor... 2-streak à chaque
    step... traquer les différés solubles maintenant ») — 6 commits, chaque
    étape gatée :**
    (H1) 6885abfb5 — **merged × fusion** : le chemin mergé n'exerçait la
    fusion dans AUCUN test ; cas dur = 2 scripts partageant `close > open`,
    la CSE cross-script le dédupe en UN cmp fusé dont les consommateurs
    vivent dans DEUX tranches — chaque tranche byte-≡ à SON oracle solo.
    (H2) 912414d99 — **coutures committées** : snapshot/restore mid-walk sur
    du fusé (les locals condNa/condRaw sont RE-DÉRIVÉES après restore — la
    preuve d'architecture du round 1 devient une garde CI) + fenêtre
    post-warmupRange ≡ run. **Leçon de contrat** : warmupRange est un
    NOURRISSEUR D'ÉTAT — il NE PUBLIE PAS les sinks (colonnes à zéro, fusion
    ON comme OFF — discriminé AVANT d'écrire le test) ; le contrat produit
    est cold-feed du préfixe → beginWindow → advance (patron M5/É6).
    (H3a) 77aea58ac — matrice 12 combos (6 ops × and/or) + 2 lignes
    **PAYLOAD-NaN** (bits 7ff8…0001 et NaN NÉGATIF fff8…0123, posés par vue
    u64 — hors d'atteinte d'un littéral JS ; NON-VACUITÉ prouvée : les bits
    survivent au buffer et traversent la copie de colonnes) : sortie épinglée
    EN BITS au canon — une émission rendant x au lieu de NAN() passerait un
    test `!==` mais pas ce pin.
    (H3b) abd3dd242 — **DIFFÉRÉ TROUVÉ ET SOLDÉ : sha-lock des seams
    PERF-ONLY.** `_sinkScratch` avait son verrou (une fuite produit un
    artefact FAUX que la gate I7 rejette) ; `_disableUnroll` (É-U) et
    `_disableCmpFusion` (P2.11) n'en avaient AUCUN — or leur fuite produit un
    artefact CORRECT À L'OCTET mais LENT : gate verte, oracle vert, tous les
    tests de valeur verts, et le produit perd le déroulé (−39 %, étayé §2.10) ou la
    fusion (INDICATIF −14,6 % sur signal-dense ; plancher de bruit +4,6 % — chiffres
    officiels à la certification #13, scellage B-F4)
    EN SILENCE ET POUR TOUJOURS. Les 3 voies servies (compileDagWasm / Pack /
    Merged) sont désormais sha-lockées contre le forgeage. Mutant M-SEAM-LEAK
    (le refactor redouté : un spread d'opts dans compileDagWasm) TUÉ à
    l'assertion visée, restauré byte-identique.
    (H3c) a57978d19 — **LACUNE DE CLASSE SOLDÉE : rien n'assertait que la
    fusion A LIEU.** Une garde inversée / un pré-scan cassé laisse les VALEURS
    identiques ⇒ tsc, test:flux, oracle 663/0 et la gate I7 embarquée TOUS
    VERTS, pendant que le produit perd TOUTE l'optimisation (magnitude INDICATIVE :
    −14,6 % signal-dense, contrôle kernel-pur +4,6 % = le bruit — la fourchette
    « −5..−15 % » n'est PAS certifiée, scellage B-F4). Slice U avait résolu
    exactement cela (`unrolledScans`) ; P2.11 réplique le patron :
    **`EmittedDag.fusedConds`** (= cmpCond.size — additif, non-comportemental,
    oracle byte-identique) + **12 PINS structurels** (dérivés AVANT mesure :
    select/not → 1 ; logic and/or → 2 [les DEUX opérandes] ; multi-conso
    partagé → 2 [calcul UNIQUE : le « duplicate rawcmp » du catalogue reste
    sans objet] ; logic imbriqué → 3 [les cmps FEUILLES ; le logic interne
    reste décodé] ; cmp pur-sink / délai / nz → 0 [par-valeur] ; cond cross →
    0 [pas un cmp] ; kill-switch → 0 ; cmp INVARIANT 2-knobs → 1 [préambule])
    + mutant **PF-prescan-off** mécanisé au catalogue T2, **tué par les PINS
    SEULS**. Note langage apprise : `signal + signal` = ErrDim (l'arithmétique
    de signaux est interdite — le consommateur par-valeur testable est le DÉLAI).
    (H4) docs : bullet as-built P2.11 dans DESIGN-flux-wasm-runtime §5 (à côté
    du bullet É-U, avec la leçon du slot recyclé et la classe perf-invisible) ;
    statut de DESIGN-flux-final-bench rafraîchi (l'instrument est FEATURE-COMPLET
    — S1 74 paires / 29 kinds, S2 5, S3 4, S4 11 ; reste le run de certification) ;
    bannière anti-dérive du §6 corrigée (« §1 + la DERNIÈRE entrée du §2 »).
    GATES du durcissement : tsc 0 · test:flux **880 = 875+5/0** (+4 tests) ·
    oracle 663/0 BYTE-IDENTIQUE · **mutate 42/42** (+1 : PF-prescan-off).
    **AUDIT ZÉRO-DIFFÉRÉ (owner : « rien de différé ? rien qui puisse être fait
    maintenant ? ») — 3 items TROUVÉS et SOLDÉS (H8) :**
    (H8a) **ANCRAGE des voies servies à l'émission FUSÉE.** Le sha-lock (H3b)
    prouve qu'un seam FORGÉ est inerte ; il ne prouve PAS que les octets SERVIS
    sont la variante optimisée. Un `_disableCmpFusion: true` codé en dur dans la
    liste explicite de props (ou un flip du défaut) rendrait forgé ≡ normal —
    sha-lock VERT — en servant du DÉCODÉ, pendant que les pins fusedConds
    (qui interrogent emitDagWasm en direct) resteraient VERTS eux aussi.
    Témoin qui ferme la classe : `sha(servi) == sha(émission fusée)` et
    `!= sha(émission désarmée)`, sur les TROIS voies (compileDagWasm,
    compileDagWasmPack [runtime], compileMergedDagWasm). Les deux verrous
    COMPOSENT : (le seam ne peut pas ENTRER) ∧ (ce qui SORT est bien le fusé).
    **PREUVE EXPÉRIMENTALE** (mutant M-SERVED-DECODED, mécanisé
    `PF-served-decoded`) : sous le mutant, l'ANCRAGE rougit — le sha-lock, les
    pins fusedConds ET TOUS les tests de valeur restent VERTS. L'ancrage est
    donc démontré SEUL verrou de sa classe. mutate 43/43.
    (H8b) **P2.12, 2ᵉ puce du catalogue — « cold-tiering telemetry » : JAMAIS
    FAITE.** (La 1ʳᵉ puce, transport de Module, était faite en Slice F —
    580c82191 ; la 2ᵉ n'apparaissait dans aucun record.) Instrument committé
    `scripts/flux-tiering-probe.mjs` (axe A : courbe run#1..#10 sur module
    GATÉ vs module FRAIS ré-instancié [le cas IDB] ; axe B : bornes Liftoff/
    TurboFan par flags de VM en sous-processus). **MESURES M4** : le run #1
    d'un module FRAIS coûte jusqu'à **×2,4** (signaux fusés : 20,3 ns/barre →
    8,5 au run #10) ; le tier est **stable dès le run #2** partout ; **la gate
    I7 PRÉ-CHAUFFE gratuitement** (module gaté : 10,8 au run #1 contre 20,3 pour
    le frais — la gate absorbe ~la moitié du coût de tier, elle n'est pas
    qu'un coût) ; bornes **Liftoff = ×1,5 à ×2,2 le coût TurboFan** sur nos
    vrais kernels (kernels lourds 95-99 vs 59-61 ; signaux 17-18 vs 8,1) —
    et le run #1 frais (20,3) tombe PILE dans le régime Liftoff, ce qui
    CONFIRME que le premier run est du code non-optimisé. CONSÉQUENCES :
    le protocole du bench (warmup ≥ 3, médiane, process frais) est désormais
    JUSTIFIÉ PAR LA MESURE (2 runs suffisent — la ceinture est à 3) ; le régime
    « premier run » doit être publié À PART au §8 (c'est ce que voit un
    utilisateur qui ouvre un chart) ; et l'item P3.6 (warm-run post-IDB) est
    CHIFFRÉ : le pic existe (×2,2-2,4 sur les scripts à signaux) et UN SEUL run
    l'absorbe — sa valeur est réelle et son coût minuscule.
    (H8c) **cost.ts — la direction de l'erreur, jamais analysée.** P2.11 a rendu
    les paires cmp/select moins chères ⇒ la ligne `cmp` (**32,6 cu**, cost.ts:46 —
    et NON 26,9 : c'est la valeur pré-O4b du catalogue, scellage B-F3) SURESTIME
    désormais. Or `costOfDag` n'est PAS que de la télémétrie : il alimente le
    scheduler (scheduler.ts:157), les timeouts de la flotte MW (flux-service
    :1037 → mw-fleet-browser) et le SEUIL D'ACTIVATION de la flotte (limits.ts
    :67, S1e). Analyse : la surestimation est CONSERVATRICE partout — timeouts
    plus généreux (donc plus sûrs), scheduler prudent, et flotte activée un peu
    TÔT près du seuil (coût borné à l'overhead d'un lot, ~1-3 ms) ; **aucune
    borne de REJET n'est pilotée par le coût — donc aucun faux rejet possible.**
    C'est CE FAIT qui rend le parking légitime (si l'erreur avait été une
    SOUS-estimation, il aurait fallu recalibrer AVANT de servir). Recalibration
    maintenue à la certification bench (elle exige des mesures machine-calme).
    GATES après H8 : tsc 0 · test:flux **881 = 876+5/0** · oracle 663/0 ·
    **mutate 43/43**.
    **RÉINITIALISATION DU STREAK (rigueur, ordre owner) : le durcissement + H8
    ont changé le contenu de la tranche (dont un ajout à l'émetteur : fusedConds)
    ⇒ le STREAK-1 du round 1 (tip 16364127b) NE VAUT PLUS. Le scellage repart
    de zéro : il faut 2 rounds CLEAN×CLEAN CONSÉCUTIFS sur le tip FINAL.**
    **SCELLAGE POST-DURCISSEMENT, ROUND 1 (Opus, clones b35c51d14) : A DIRTY
    (2) × B DIRTY (4) — 6 findings, TOUS RÉELS, TOUS PURGÉS. Ils convergent sur
    UNE faille : mon garde `fusedConds` ne couvrait que l'ÉMISSION SOLO.**
    **A-F1 (MEDIUM) — le compteur observe QUI POSE, jamais QUI LIT.** Mutant
    d'UN JETON dans la jambe logic (`fusedCond(node.deps[k])` → `fusedCond(
    node.id)`) : le consommateur retombe sur le décode générique, le module
    GROSSIT de +9..+12 %, les VALEURS ne bougent pas, `fusedConds` continue
    d'annoncer « 2 » — tsc, test:flux, oracle, gate I7, les 12 pins : TOUT
    VERT. Et c'est la jambe du PLUS GROS GAIN (−21 % au census). Le témoin du
    sha-lock ne portait qu'un `select` : structurellement aveugle au logic.
    **PURGE : compteur `fusedReads`** (sites consommateurs qui LISENT
    réellement les locals) — les deux compteurs épinglent les DEUX côtés ;
    signature de l'optimisation : conds=1 / reads=N sur un cmp multi-consommé
    (calcul UNIQUE, lectures MULTIPLES). Témoins du sha-lock ET de l'ancrage
    élargis aux 2 jambes servies. Mutant mécanisé **PF-logic-lookup**.
    **B-F1 (MEDIUM) — la voie MERGÉE (production §7.1 T2) n'avait AUCUN pin,
    et compileMergedDagWasm JETAIT le champ.** Mutant « pré-scan désarmé pour
    les gros dags » (= le mergé, seule voie dont le dag a une autre forme —
    remap + CSE cross-script) : merged fusedConds 2→0, **100/100 tests verts,
    oracle byte-identique.** PURGE : les 3 voies servies EXPOSENT désormais
    fusedConds+fusedReads (compileDagWasm / Pack / **Merged**) et sont
    ÉPINGLÉES post-optimizeDag — c'est le dag RÉELLEMENT émis. Mutant
    mécanisé **PF-merged-off**.
    **CE QUI EST ÉTABLI** (scellage round 1/3, B-F1 — la formulation précédente était
    FAUSSE, et pour une raison instructive) : les mutants du cluster PF-* étaient scopés
    au seul `wasm-runtime.test.mjs`, si bien que `npm run mutate` ne faisait JAMAIS
    tourner `wasm.test.mjs` — où vivent l'ANCRAGE et le sha-lock. Ses compteurs `fail=N`
    étaient donc des comptes SCOPÉS, énoncés comme des kills ABSOLUS (« tué par X SEULS »,
    « ne rougit QU'ELLE »). Contre la suite COMPLÈTE, chaque mutant meurt sous PLUSIEURS
    gardes (PF-merged-off : pins voies-servies + ancrage-compteurs ; PF-logic-lookup : 4
    gardes). **AUCUNE famille de pins n'a de kill unique — la « nécessité » n'est PAS
    établie.** Ce qui EST établi, et qui suffit : 49/49 mutants tués, chacun par AU MOINS
    UN garde ajouté par la purge, et aucune purge cosmétique. FIX : le cluster PF-* est
    désormais scopé aux DEUX fichiers de gardes (T_FUSION) — le harnais voit enfin tout.
    **A-F2 (LOW) — la branche `not` fusée est PRODUCTION-MORTE** : la règle T1
    `RULE_NOT_CMP` réécrit `not(cmp(a,b,op))` → `cmp(a,b,¬op)` AVANT l'émission
    ⇒ la branche n'est joignable que sous optLevel 0 (rebuild O0 de provenance,
    fallback de panne). Le pin brut « not → 1 » certifiait une forme que la
    prod n'émet JAMAIS ; et les pins mesuraient le dag BRUT, pas le SERVI.
    PURGE : les DEUX vérités épinglées côte à côte (brut [1,1] = la branche
    existe pour la provenance/fallback ; servi [0,0] = T1 l'a réécrite, le cmp
    devient un sink pur). Le pin DIT la mortalité au lieu de la masquer.
    **B-F2 (LOW) — ma justification du pin payload-NaN était FAUSSE.** Je
    prétendais qu'il tuerait « une émission rendant x au lieu de NAN() » : faux
    — `canonAt` canonicalise TOUTE écriture de colonne, la menace est FORCLOSE
    par canonical-NA (B l'a prouvé : le mutant survit aux pins en bits). PURGE :
    le commentaire dit désormais ce que les lignes prouvent VRAIMENT (le test de
    nullité est `x ≠ x`, il attrape TOUT NaN — un test par égalité de bits au
    canon manquerait ces barres) et ne leur fait plus dire ce qu'elles ne font
    pas. **B-F3 (LOW)** : la ligne `cmp` de cost.ts vaut **32,6 cu** (cost.ts:46),
    pas 26,9 — 26,9 est la valeur PRÉ-O4b du catalogue (relevée par 8e86085d4) ;
    3 emplacements corrigés, discordance-catalogue consignée (le catalogue reste
    READ-ONLY). **B-F4 (LOW)** : les chiffres de perf (−14 %, −5..−15 %) étaient
    écrits comme des FAITS dans des docs durables alors que la mesure était
    HORS BANDE avec un plancher de bruit à +4,6 % — requalifiés INDICATIF
    partout (les officiels viennent de la certification #13).
    Relevé B non-finding intégré : **M-SEAM-LEAK n'était pas mécanisé** →
    ajouté (**PF-seam-leak**). GATES après purge : tsc 0 · test:flux **883 =
    878+5/0** · oracle 663/0 · **mutate 46/46** (43 + PF-logic-lookup +
    PF-merged-off + PF-seam-leak).
    **GÉNÉRALISATION DE B-F1 → UN TROU DANS LA TRANCHE SCELLÉE SLICE U (trouvé
    en appliquant la leçon du scellage à ma propre surface, owner « ultrathink
    each issue for best SOTA fix ») :** `unrolledScans` (É-U) n'était exposé sur
    AUCUNE voie servie, et TOUS les pins d'É-U interrogent emitDagWasm SOLO.
    **MUTANT PROUVÉ** (`EU-merged-off`, mécanisé) : désarmer le déroulé sur la
    SEULE voie MERGÉE (clé : `opts.maxNodes !== undefined` — le mergé est
    l'unique appelant à passer la borne globale) laissait VERTS **les pins d'É-U,
    les valeurs mergées, le scheduler, le sha-lock, l'ancrage ET l'oracle
    663/0** — le produit perdait **−39 % sur la voie de PRODUCTION**, en silence,
    pour toujours. FIX SOTA (symétrie avec P2.11) : `unrolledScans` exposé sur
    les 3 voies servies + PINS (solo 1, pack 1, **MERGÉ 2**).
    **DEUXIÈME TROU, dans ma propre méthode d'ancrage :** l'ancrage byte
    (`sha(servi) == sha(émission de référence)`) n'est valide que sur un témoin
    **OPT-INVARIANT** — dès que T1 réécrit le dag, les octets diffèrent
    LÉGITIMEMENT. Mon ancrage ne marchait donc que par CHANCE (son témoin l'était
    fortuitement). FIX : **deux ancrages de portées différentes** — (I) ancrage
    BYTE sur témoins opt-invariants VÉRIFIÉS (fusion : `(close>open)?h:l` ;
    déroulé : `wma(close,14)`), avec la limite de méthode ÉCRITE (« si une future
    règle T1 les réécrit, ce test rougit : c'est un signal de maintenance, pas un
    défaut ») ; (II) ancrage par COMPTEURS, robuste aux réécritures, sur un
    programme RÉALISTE portant les 2 leviers, aux 3 voies — dont le MERGÉ
    (dag remappé + CSE cross-script) : [2 déroulés, 2 fusés, 2 lectures].
    **TROISIÈME PIN — « quelle tentative les compteurs décrivent-ils ? »** :
    épinglé sur le cas où O0 et T1 DIVERGENT (`not(cmp)`) — servi T1 = [0,0] ;
    **FALLBACK** (règle menteuse ⇒ la gate rejette l'optimisé ⇒ O0 servi + optDiag)
    = **[1,1]**. Les compteurs décrivent le module RÉELLEMENT SERVI, jamais la
    tentative rejetée.
    GATES : tsc 0 · test:flux **885 = 880+5/0** · oracle 663/0 · **mutate 47/47**.
    Puis : **3 rounds CLEAN×CLEAN** (ordre owner 2026-07-13) sur le tip final,
    puis certification bench #13.
    PUIS : retrofits vague-2 (détails = catalogue §Implementation order) →
    **BENCH FINAL représentatif (tâche FINALE du programme, owner-ask 2026-07-11)** :
    TS ≡ interp ≡ wasm, 4 suites (matrice 29 kernels ×3 périodes + cu prédit-vs-
    mesuré, composites réels, patterns algorithmiques 1:1, régimes batch/streaming/
    scaling/démarrage) — plan complet : docs/DESIGN-flux-final-bench.md. LOI 6
    (owner) : ALGORITHME IDENTIQUE des deux côtés — le pare-feu byte ne suffit pas
    (rescan-max ≡ déque à l'octet) ; la jambe TS appelle les MÊMES algos que la
    spec kernel EN DIRECT (source partagée src/indicators/lib). S1 pré-U = la
    baseline que Slice U doit battre ; re-run post-U date l'apport.
    **ORDRE OWNER 2026-07-11 (RÉVISÉ — remplace « attendre avant U ») : la
    compaction a lieu AU POINT SCELLAGE-ROUND-1-EN-VOL (P4bis purgé) ; ensuite NE PLUS S'ARRÊTER jusqu'à
    la FIN DU BENCH FINAL : traiter les verdicts du scellage round 1 (en vol au compact — si perdus, relancer le round) → poursuivre le scellage 2-CLEAN (fix ⇒ streak 0) → rebase +
    npm run check + WIP=0 + merge --ff-only + push → Slice U (SPIKE d'abord) →
    retrofits vague-2 → bench final (docs/DESIGN-flux-final-bench.md). Jalons
    signalés au fil de l'eau ; zéro différé ; revues inter-step à CHAQUE étape
    comme toujours. Le scellage porte sur la TRANCHE ENTIÈRE (les commits depuis le merge F
    50b1d8457) — chaque round = 2 revues adverses A (mécanismes/mutants) +
    B (intégration/doc-vs-code/hygiène) sur clones git /tmp SÉPARÉS ; verdicts
    perdus post-compaction ⇒ relancer le round (protocole §3.4).**

12. **REVUE-GATE DE REPRISE (2026-07-14, fresh session — ordre owner : gate 1-streak Fable
    AVANT toute suite du programme).** CONTEXTE : P2.11 (#14) + le miroir tri-moteurs #17
    ont été SCELLÉS SUR TRUNK par la campagne parallèle « revue API / flux-analyse »
    (fusion `672e51c40` COMMUNE aux deux lignées ; #17 = arityErrorOf/opEnumErrorOf/
    projErrorOf/bodyArityErrorOf dans dag-validate.ts, appelées par runDag + makeLive,
    livrées par les rounds R2-R7 Z7) pendant que la ligne locale scellait un JUMEAU
    REDONDANT (tag `p211-preintegration` = `7f74d077e`, jamais poussé, ABANDONNÉ — ne
    JAMAIS le merger). Worktree resync sur trunk ; l'état vivant du programme = TRUNK.
    **ROUND 1 (Fable, READ-ONLY, clone /tmp) : mandat (a) P2.11 CLEAN sur toutes pièces**
    (pré-scan condCmpIds / locals condNa-condRaw hors A13 / rawPred partagé / Kleene /
    É4 / fusedConds+fusedReads 3 voies / pins brut-vs-servi / sha-lock / ancrage double
    portée / PF 12/12 — vérifiés un à un) ; **(b) #17 + (c) cross-audit jumeau : DIRTY —
    6 findings (2 HIGH + 3 MEDIUM + 1 LOW), tous REPRODUITS par sonde puis PURGÉS
    `164d4e969` (streak 0)** : F1 HIGH op top-level inconnu (validate PASSAIT, live
    TOURNAIT en NaN silencieux — fix : registre TOP_OPS dérivé des TABLES D'ARITÉ +
    rejet en tête d'opEnumErrorOf, 4 voies miroir) ; F2 HIGH lengthInputIds dérefs non
    gardés (TypeError BRUT des 2 moteurs sur paramDep forgé, makeLive l'appelle AVANT sa
    ceinture — fix : ?.o?.op + la ceinture topo couvre paramDeps) ; F3 MED arité kernel
    SÉRIE exacte dérivée de KERNELS[id].series (supertrend@1 dep : batch JETAIT, live
    TOURNAIT, wasm rendait « bug émetteur — signaler » ; sur-alimenté passait partout) ;
    F4 MED proto-pollution KERNELS (kernel.id constructor/toString/__proto__ passait
    validate ; la voie MERGÉE fuyait « .state is not a function » — fix : Object.hasOwn
    + stateCellsOf TOTAL) ; F5 MED ceinture TOPOLOGIQUE des moteurs (pré-pass présence +
    d ∈ [0, i) deps/paramDeps + sinks en graphe, miroir POSITIONNEL de validateDagShape —
    avant : batch THROW / live valeurs STALES silent-wrong ; id-density volontairement
    non mirroitée : validate-plus-strict = direction fail-safe) ; F6 LOW régresseur
    proj-OOB manquant via runDag/makeLive (le jumeau avait PROUVÉ le mutant survivant).
    OBS traitées : O1/O2 tables FIXED_ARITY/MIN_ARITY/OP_ENUMS/BODY_ARITY null-proto
    (patron Q3-B — plus de « en.has is not a function » ni de message interpolant du
    code natif) ; O4 MATH2_FNS DÉRIVÉ (export dag.ts MATH2_FN_NAMES, liste en dur
    éliminée). O3 CONSIGNÉE sans action : le proj inline de makeLive est
    verdict-ÉQUIVALENT à projErrorOf (messages ≠) — si projErrorOf gagne une branche,
    aligner. CROSS-AUDIT (c) : les 4 classes du sceau jumeau que trunk laissait ouvertes
    sont FERMÉES (F2/F3/F4/F6) ; sens inverse : trunk ⊃⊃ jumeau partout ailleurs
    (opEnumErrorOf complet, projErrorOf 4 branches, RD3, @clock, maxNodes anti-DoS,
    batteries R4-R7 — rapport O5). TESTS : batterie « revue-gate #17 » (12 forges ×
    4 voies MIROIR) + voie mergée × id hérité + pins directs des fabriques (totalité en
    appel direct). MUTANTS M-G1..M-G8 posés/TUÉS/restaurés sha-identiques (script
    assertant). **+ HYGIÈNE TRUNK `ef568c2cc`** : 3 needles T2 re-ancrées (COST-clamp-b2
    ambiguïsée par le clamp jumeau clkagg ; EU-cci-pass2-reinit iGet()→kIx() ;
    EU-poison-scratch 48→(6+6K)·8 multi-actifs) — dérive PRÉ-EXISTANTE, la
    predeploy-gate redevient exécutable (49/49, 0 invalid).
    GATES post-purge : tsc 0 · test:flux 1050 = 1045+5/0 (+3) · oracle 663/0
    BYTE-IDENTIQUE · mutate 49/49 · test:unit 10301 = 10275+26/0 · lanes lint TOUTES
    vertes SAUF **2 ROUGES PRÉ-EXISTANTES au trunk 6aca510c9, prouvées IDENTIQUES
    base-vs-branche (worktree détaché de la base ; fichiers intouchés par la purge) —
    À ROUTER OWNER (livrables flux-analyse scellés, hors mandat gate)** :
    (1) lint:det-math — decimal.ts:31 opérateur `**` en tier det-math (T7a « routine
    entière épinglée » : trancher routage det-pow vs exemption de tier) ;
    (2) lint:timing — clock-corpus.test.mjs:484 assert sur delta wall-clock (remède
    prescrit par le linter : perfTest/RUN_PERF, précédent cc3a1ce49). La chaîne
    `npm run check` s'arrête à det-math (lane 7/13) — lanes 8-13 courues une à une.
    Précédent du push sous lane rouge héritée : merge Slice P (lint:layers DP-3).
    **ROUND 2 (re-review Fable sur 83d6bd55b) : purge round 1 jugée correcte et
    non-vacueuse (ses 4 mutants propres tous tués, hashes légaux identiques vs base sur
    12 programmes riches) — DIRTY 2 MEDIUM sur la jambe PARAMDEPS que F3 n'avait fermée
    que côté deps. PURGÉ `abe605fd4` (streak 0)** : F-R2-A slot REQUIS manquant (défauts
    par-kernel en 3 copies non réconciliées — mcginley/stderr/percentrank : batch seul
    tournait sur défauts inline 14/21/100 ; alma/hammingMa : live seul rejetait). FAIT
    DÉCISIF vérifié sur pièces : les paramDeps COURTS sont LÉGAUX (`macd(close)` ⇒
    paramDeps=[] par lowerToDag ; alma matérialise ses défauts au lowering) ⇒ fix =
    `paramArityErrorOf` SOURCE UNIQUE (slot k requis ssi series.length + k < minArgs,
    DÉRIVÉ de KERNELS — patron F3, zéro table neuve ; sur-arité > paramCount rejetée
    aussi), consommée par les 4 voies (validate + runDag + makeLive ; wasm hérite) ; les
    3 SEULS kernels à slots optionnels (macd 0 requis / alma 1 / bollinger 1 —
    énumération mécanique) gardent leurs courts légaux, parité tri-moteurs de leurs
    défauts ÉPINGLÉE AU BIT (6 formes batch ≡ wasm ≡ live u64 — le tripwire anti-dérive
    des 3 copies) ; psar (3 requis TOUS LIBRES — badLen aveugle) = le discriminant de la
    jambe live ; trous sparse déjà rejetés par la ceinture topo round 1. F-R2-B contrôle
    paramDep-KIND (const|input) validate-seul — un param LIBRE re-câblé sur src
    (bollinger.mult, alma.sigma) servait des colonnes NaN ok:true EN SILENCE en batch ET
    live (la claim historique du commentaire dag-validate était FAUSSE pour les params
    libres, corrigée) ⇒ rejet KIND miroité dans les ceintures des 2 moteurs. O-R2-1 :
    MATH2 en dur d'interp-live (3ᵉ copie) + du lockstep (4ᵉ) DÉRIVÉES de MATH2_FN_NAMES
    + jambe LIVE ajoutée au lockstep. O-R2-3 : projErrorOf own-key (style F4, verdict
    déjà sûr). O-R2-2 (id-density) / O-R2-4 (maxNodes moteurs) : défendables, consignés
    sans action. Mutants M-R2A-req/formula/validate-leg/batch-leg/live-leg +
    M-R2B-batch/live + M-R2-O1 : 8/8 tués+restaurés sha (script assertant). GATES :
    tsc 0 · test:flux 1051 = 1046+5/0 (+1) · oracle 663/0 BYTE-IDENTIQUE · mutate 49/49.
    **ROUND 3 (re-review Fable sur 89d435944) : purge R2 jugée CORRECTE et NON-VACUEUSE —
    DIRTY 1 MEDIUM (F-R3-1, ceinture round 1) + 1 trou de tripwire (O-R3-1). PURGÉ
    `3205477fb` (streak 0)** : F-R3-1 la jambe « ids denses » manquait aux ceintures des
    2 moteurs — la claim round 1 « la position est la vérité » était FAUSSE côté
    ÉCRITURES (batch écrit cols[node.id]/fieldCols ; live écrit state/cur/hist[node.id]),
    réfutée par exécution : id forgé in-bounds ⇒ THROW batch ; hors-bornes/permutation ⇒
    VALEURS FAUSSES ok:true en live (écriture OOB typed-array ignorée ⇒ ema de zéros —
    classe silent-wrong-0 du R7) pendant que validate/wasm rejetaient. Fix : check
    id === i dans les 2 pré-pass (miroir « ids denses exigés ») + commentaires de
    ceinture réécrits. O-R3-1 : jambe GKERNEL de paramArityErrorOf sans AUCUN pin — le
    mutant « kernel seul » SURVIVAIT à la suite entière (non-équivalence prouvée par le
    reviewer : split F-R2-A ressuscité sur la jambe @clock) ⇒ forge miroir gkernel
    mcginleyDynamic [] + pins directs gkernel. Consignés sans action (adjugés R3) :
    O-R3-2 KERNELS[name] non-own au lowering (INATTEIGNABLE — infer rejette avant,
    probé 5 proto-clés × 2 arités) ; O-R3-3 streak(close) par nom = DÉLIBÉRÉ (« kernel
    PUBLIC », connorsRsi §9). Acquis R3 (reviewer) : formule requis/optionnel JUSTE
    pour les 29 kernels (balayage mécanique vs lowerToDag — mcginley cst(14)
    MATÉRIALISÉ :3346, aucun court-requis légal) ; parité AU BIT des courts-optionnels
    sous 6 datasets hostiles × jambe gkernel @clock ; kind-mirror bien placé ; hash
    témoin 20 programmes riches IDENTIQUE vs base. Mutants M-R3F-batch/M-R3F-live/
    M-R3-4-replay (LE survivant du reviewer, désormais TUÉ) : 3/3 tués+restaurés sha.
    GATES : tsc 0 · test:flux 1051 = 1046+5/0 · oracle 663/0 BYTE-IDENTIQUE ·
    mutate 49/49. **ROUND 4 (re-review Fable sur 4484a2c88) : purge R3 jugée saine (check
    id AVANT wanted/hist/lengthInputIds, forges mordantes, mutant kernel-seul re-tué ×2,
    hash témoin 17 programmes identique) — DIRTY 1 LOW + 1 obs actionnable. PURGÉ
    `acb174fcc` (streak 0)** : F-R4-1 la jambe proj du pré-pass makeLive restait INLINE
    (`field === null` STRICT) vs projErrorOf qui traite un field OMIS/undefined comme
    non-projeté — live SEUL rejetait un dag que les 3 autres voies acceptaient en servant
    des valeurs CORRECTES (fail-closed ⇒ LOW ; = le risque O3 round 1 matérialisé). Fix :
    bloc inline entier → appel projErrorOf (makeLive consomme LITTÉRALEMENT la source
    unique), parité field-OMIS épinglée AU BIT (kernel + gkernel @clock), commentaire
    fabrique rafraîchi. O-R4-1 : prédicat id épinglé sur sa seule moitié SUR-id — mutant
    `!==`→`>` SURVIVANT prouvé (duplicat BAS ⇒ live servait [na,na,3,3,3,3] ok:true) ⇒
    forge « id dupliqué BAS » ajoutée. O-R4-2 consignée (const.v forgés : convergents).
    Mutants M-R4F-projundef / idlow-live (le survivant, tué) / idlow-batch /
    liveproj-drop : 4/4 tués+restaurés sha. GATES : tsc 0 · test:flux 1051 = 1046+5/0 ·
    oracle 663/0 BYTE-IDENTIQUE · mutate 49/49. **ROUND 5 (re-review Fable sur d084a76f4) :
    purge R4 saine (matrice 41 cellules, 0 inversion, 0 bit-split, 10 programmes
    hash-identiques) — DIRTY 2 MEDIUM, une SEULE famille résiduelle (scan.fields forgés),
    PRÉ-EXISTANTE à la purge (base = tip). PURGÉ `5d2fafb58` (streak 0)** : F-R5-1
    projErrorOf jambe scan/gscan `fields == null` PARTIEL sur un fields truthy NON-array
    (42/true/{}) ⇒ `.includes` = TypeError, atteint par la ceinture batch (badScanBody vit
    à l'EXEC) — batch JETAIT vs validate/live/wasm rejet propre ⇒ `!Array.isArray`.
    F-R5-2 (sens miroir) l'idiome `nF = fields === null ? 1 : fields.length` des 2 moteurs
    JETAIT sur fields OMIS (undefined) — scan scalaire SANS proj (aucun projErrorOf pour
    rattraper) ⇒ garde « fields malformés » en TÊTE des blocs scan des 2 moteurs (miroir
    1re clause validate ; profond → badScanBody). O-R5-2 (record sinké direct convergent)
    et O-R5-3 (positif : purge R4 confirmée) consignés sans action. Tests : +6 forges
    (dont scan SCALAIRE sans proj — LE véhicule qui isole la garde des moteurs de
    projErrorOf, sinon le proj résiduel masque) + pins directs. Mutants
    M-R5F-projarray/batch-fields/live-fields 3/3 tués+restaurés sha (leçon : le batch a
    d'abord SURVÉCU sur un véhicule à proj résiduel — corrigé en scan scalaire). GATES :
    tsc 0 · test:flux 1051 = 1046+5/0 · oracle 663/0 BYTE-IDENTIQUE · mutate 49/49.
    **ROUND 6 (re-review Fable sur 75adb1061) : purge R5 saine (8 forges R5 all-reject,
    garde posée avant tout `.length`, badScanBody atteint 2 moteurs) — DIRTY 1 MEDIUM,
    RÉSIDU de la MÊME famille scan.fields : l'arête tableau VIDE `fields: []` (nF=0).
    PURGÉ `8cf9307e6` (streak 0)** : `Array.isArray([]) === true` traverse le garde R5
    (qui ne rejette que le NON-array) ; un scan/gscan forgé à fields:[] / roots:[] / corps
    SANS sprev (un seul `const`) sinké DIRECT passait validateDagShape ET badScanBody
    (roots.length 0 === nF 0) puis SPLITTAIT : batch+live ok:true (colonne NaN) vs wasm
    rejet « bug émetteur » (le codegen `stepRange` suppose nF≥1 → `local.get must have
    proper type`). VÉRIFIÉ SUR PIÈCES (probe 4-voies) : CONTROL A nF=1 → 4 OK (isole nF=0),
    FRONTIÈRE record nF=2 → 4 OK (distinct de O-R5-2) ; **la revue a SOUS-COMPTÉ** (« gscan
    → 4 rejet, seul scan splitte ») — son contrôle gscan gardait le sprev d'origine (rattrapé
    par `sprev.f < nF`) ; un gscan à corps const SPLITTE À L'IDENTIQUE ⇒ fix + test couvrent
    scan ET gscan. Fix = disjonct `o.fields.length === 0` aux 2 miroirs source-unique
    (badScanBody interp.ts = batch≡live ; validateDagShape dag-validate.ts = voie wasm, rejet
    AVANT codegen ⇒ message propre). Tests : + forges « scan/gscan fields:[] nF=0 » à la
    batterie R4-Z7 (4 voies MIROIR) + pin direct badScanBody (reject nF=0 / non-over-rejet
    nF=1). Mutants M-R6-batch-nf0 / M-R6-validate-nf0 2/2 tués+restaurés sha (véhicule
    'MIROIR|fabriques et helpers' — 'revue-gate' seul ne couvre PAS R4-Z7, M-R6-validate y
    survivait). GATES : tsc 0 · test:flux 1051 = 1046+5/0 · oracle 663/0 BYTE-IDENTIQUE ·
    mutate 49/49 · test:unit 10331 = 10305+26/0. **ROUND 7 (re-review Fable sur 09416c803) :
    CLEAN — GATE PASSÉE AU STREAK 1 (2026-07-14).** La revue a (a) reproduit la clôture R6
    par SA PROPRE probe 4-voies (scan+gscan nF=0 → reject×4, null-guard `fields:null` nF=1 →
    OK×4, frontières nF=1/nF=2 non over-rejetées) ; (b) VALIDÉ le choix de véhicule des mutants
    R6 (M-R6-validate-nf0 SURVIT sous 'fabriques' seul, TUÉ sous 'MIROIR|fabriques' ⇒ le terme
    MIROIR est load-bearing) ; (c) balayé 27+ arêtes nF/fields/roots (chaîne vide `['']`,
    trailing-space, nF grand cohérent/incohérent, roots à toutes les bornes, fields≠roots,
    captures sur-alimentées, gscan nF=0×gate @clock) — 0 split ; (d) saturation large (const.v
    NaN/±Inf, delay.n, bornes input, cross.o, sinks, clkgate, proj.field, math de corps, voie
    MERGÉE) — 0 split de calcul. **Un SEUL throw trouvé — sink.kinds non-array — CHASSÉ et
    RÉFUTÉ comme edge DÉJÀ SCELLÉ par design** (le raw compileDagWasm lit sinks[].kinds via
    metaSafeKinds et jette sur `kinds:42`/`[null]` ; MAIS writer.ts:96-112 l'enveloppe try/catch
    → {ok:false} « compile du pack impossible (sinks forgés ?) », scellé par writer.test.mjs:780+
    « TOTALITÉ … 3 VOIES », et verifyPack recompile+jcs → {ok:false} « méta forgée » sans throw ;
    un belt-reject RÉGRESSE le scellage — la revue l'a testé). C'est une classe de PRÉSENTATION,
    hors du miroir de CALCUL par design (validateDagShape valide la forme-calcul ; la couche pack
    valide présentation/méta). VÉRIFIÉ CÔTÉ OWNER-AGENT (Opus) sur pièces : writer.ts:107 wrapper +
    writer.test.mjs:780 seal + verify.ts:85 recompile-guard tous CONFIRMÉS ; 4 chiffres de gate
    re-courus indépendamment (tsc 0 / flux 1051 / oracle 663/0 / mutate 49/49). **TÂCHE GATE
    COMPLETED.** SUITE (ordre owner, gravée) : #15 P3
    phase 1 (P3.12 vues persistantes + P3.1 masque usedCols + P3.13 snapshotInto —
    design docs/DESIGN-flux-zero-alloc-datapath.md ; ⚠ PAS DESIGN-p3-governor.md,
    collision de nom avec le programme liquid-layout) → #16 P3 phases 2-5 → #13 bench
    FINAL de certification (chiffres officiels POST-P3 ; ancre en bande d'abord).

- **#15 — TRANCHE P3 PHASE 1 IMPLÉMENTÉE + SCELLÉE (A CLEAN × B CLEAN, 2026-07-14).**
  4 slices PERF-ONLY (octets invariants) sur trunk, tip tranche `1573910ef` : **P3.12**
  (vues persistantes memF64/memI32/memU64 — barCount/current/badPeriod/setParams/snapshot
  lisent le buffer WASM en direct, zéro `new *Array` par appel ; pin §2.1 allocs===0),
  **P3.13** (snapshotInto mémoïsé WeakMap<Float64Array,BigUint64Array> — régime chaud
  zéro-alloc, blob byte-identique à snapshot()), **P3.1** (masque usedCols 6 bits — run()/
  warmupRange() n'uploadent QUE les colonnes lues ; gate I7 fail-loud prouve masque⊇lectures
  à la compile ; pin colsCopied). DEFERRALS avoués : colBaseIdx (P3.12, micro-opt property-
  lookup → bench) et PACK (usedCols STRIPPÉ au writer.ts — NÉCESSAIRE, pas juste différé :
  loader META_KEYS fermé + verify.ts:85 jcs recompile exigent que shippedMeta s'aligne sur la
  méta compileDagWasmPack qui NE pose PAS usedCols ; packs au fallback 63, goldens inchangés).
  - **REVUE INTER-STEP A+B (Opus, clones /tmp séparés) : CLEAN × CLEAN.** B (claims) : 5 gates
    re-courus indépendamment, byte-préservation prouvée d'un dump pristine FRAIS, strip pack
    confirmé NÉCESSAIRE. A (code) : 4 chiffres re-courus + **11 mutants (7 rejoués + 4 NEUFS
    N1-N4) tués chacun par SON pin**, zéro corruption/crash/faux-résultat. UN SEUL actionnable
    PARTAGÉ (B MEDIUM / A LOW-1) : les mutants de non-vacuité P3 vivaient en scratch ad-hoc,
    HORS du catalogue mécanisé (`npm run mutate` restait à 49/49 = régression du catalogue
    ANTÉRIEUR, ne couvrait pas la tranche).
  - **CLÔTURE : mutants mécanisés `3c8037f0b`** — 7 entrées (M-P312-*×5, M-P313-realloc,
    M-P31-mask-ignore ; nouvelle constante WRUN=wasm-run.ts) foldées dans scripts/flux-mutants.mjs,
    `npm run mutate` 49→**56/56** (`tests: T_EU`, déjà dans l'union de scope — aucun bump de garde).
    Test-infra SEUL, source à 1573910ef byte-identique (zéro mutant collé, git-vérifié).
  - Dispositions des 2 LOW A restants (NON bloquants) : **A-LOW-2** (usedCols=0 forgé sur module
    lecteur = lecture stale silencieuse) ACCEPTÉ informational — NON atteignable LIVE (I7 sur le
    VRAI masque) ni PACK (strippé→63), même classe de confiance que colOffsets/barBase forgés (la
    correction sémantique = responsabilité de I7, documentée). **A-LOW-3** (réf commentaire
    loader.ts:143 ; rejet min!==max effectif à :48) DIFFÉRÉ à #16 — à rendre SYMBOLIQUE (règle
    owner : jamais un n° de ligne seul) quand #16 éditera wasm-run.ts. Les N1-N4 de A (current()-
    valeur oob, blob-offset, mask-shift-compile, growable-memory) = probes de ROBUSTESSE vérifiées
    tuées, non mécanisées (pas des trous de couverture).
  - **TRUNK HOT** : workstreams concurrents (dp3-class-a, liquid-layout…) poussent en continu ;
    la tranche a été rebasée 2× (8fbbe0554 puis d8a99c1c1 docs-only) avant push. Le commit
    concurrent `2ee09c756` (exemption det-math base-BigInt-littérale `10n**k` exact-ou-throw) a
    CLOS la lane rouge lint:det-math (decimal.ts:31 **) — **`npm run check` est désormais VERT DE
    BOUT EN BOUT**. GATES arbre intégré (tip phase-1 `3c8037f0b`) : tsc 0 · mutate 56/56 · check
    10338/0 · test:flux 1056=1050+0+6 (+1 skip = assert D1 §6 sous perfTest, concurrent
    17f851625) · oracle 663/0 BYTE-IDENTIQUE. **SUITE : #16 P3 phase 2 (P3.2 sink views + audit
    aliasing) → phases 3-5 → #13 bench.**

- **#16 P3.2 — SINKS EN VUES ZÉRO-COPIE, SCELLÉ 2-CLEAN (A CLEAN × B CLEAN, 2026-07-14, `45cc00778`).**
  readSinks : `bitRead` (alloc + copie une Float64Array/colonne/run) → `memF64.subarray` (VUE
  flyweight). Mêmes OCTETS (bitRead copiait DEPUIS mem.buffer) ⇒ oracle 663 byte-identique. PERF
  (micro-bench isolant l'opération, cas §0) : **8,8 Mo/run → ~0 (EXACT), ~×500-800 selon machine**
  (×807 M4, ×524-699 revue B — variance GC ; MÊME ordre, ~3 décades). CONTRAT : vue valide jusqu'au
  prochain run/advance/reset/restore ; le buffer ne se détache JAMAIS (§2.2). OBSERVABLE (loi de
  tranche) : pin d'IDENTITÉ (`columns[].buffer === mod.memoryBuffer`) + mutant M-P32-copy (catalogue
  → 57 ; tué par le pin, invisible aux valeurs).
  - AUDIT CONSOMMATEURS (census ~65 sites) : **PROD SÛRE** — display copie par élément
    (sink-f32.ts:42), worker + gate 3-arg byteOffset ; UNE rétention prod (flux-service.ts:1285
    runShared.lastRun) sûre PAR CONSTRUCTION (slot.mod BATCH-ONLY reset-par-run, single-writer, live
    via l'instance SÉPARÉE slot.liveMod :957). Signposts :562/:1285.
  - Le passage aux vues a exposé 2 classes de bugs LATENTS côté TESTS (valeurs inchangées AVANT,
    cassées/vacantes sous vues) — TOUS corrigés : 15 rétentions-across-mutation (12 devenaient
    VACANTES, 3 dures dont window-clobber wasm-window:373) → copie-à-la-capture `.slice()` ; 2
    `.buffer`-1-arg (writer.test:78/738, MANQUÉS par le census) lisaient l'offset 0 (en-tête) → 3-arg
    (buffer, byteOffset, length). Balayage PROD indépendant (A+B) : **0 offenseur** (byteOffset partout).
  - DÉLIBÉRÉMENT DROPPÉS (owner « prove useful, don't complicate » + census prod-safe) : mémoïsation
    des vues (gain 350 ns/render, chemin NON chaud — readSinks est par-render, pas par-barre) et filet
    de génération dev (Proxy) — B a PROUVÉ empiriquement qu'un Proxy sur TypedArray casse
    `ArrayBuffer.isView` et fait THROW `sink-f32.set(col)` (le vrai consommateur prod). Le pin
    d'identité + signposts + fixes de contrat couvrent ce que l'audit a trouvé. **RÉSERVE
    INFORMATIONAL A** (non bloquante, consignée) : plus de garde AUTOMATISÉE contre une FUTURE
    régression (nouveau consommateur retenant, ou live du set câblé via slot.mod) — mitigée par les
    signposts explicites (flux-service:562/1290, wasm-run:337).
  - GATES : tsc 0 · test:flux 1057=1051+0+6 · oracle 663/0 BYTE-IDENTIQUE · mutate 57/57 · check
    10339/0. Trunk HOT (rebasé 2× sur le workstream DP4 display, DISJOINT). **SUITE (ultrathink
    owner, chaque lever micro-benché AVANT scellage) : P3.6 warm-run [prochain — filet léger, sonde
    tiering] → colBaseIdx [MESURE d'abord, peut être un no-op] → SPIKE SIMD [go/no-go avant tranche
    émetteur] → P3.19 [rideau d'un bump de layout] → P3.3 + pack-pruning [bench-gated #13].**

## 3. LA MÉTHODE (non négociable)

1. **ULTRATHINK avant de coder** : relire l'item du catalogue, VÉRIFIER ses claims sur
   pièces (il s'est déjà trompé — corrigé par la mesure), recenser les consommateurs,
   écrire la preuve byte d'abord.
2. **Sanity oracle byte AVANT tests formels** : `flux-byte-oracle.mjs … compare` après
   chaque édit moteur. Les tests byte ne changent JAMAIS ; les structurels évoluent avec
   justification au commit.
3. **Gates par étape** : tsc 0 + `npm run test:flux` (721 = 718+3 à ce handoff — le
   compte MONTE avec les tests ajoutés, le vert total est la gate) + oracle 663. Perf :
   spot dos-à-dos MÊME harnais, double-run process-frais, ancre recalibrée machine.
4. **2-CLEAN par tranche — ZÉRO FINDING toute sévérité** (standard owner) : 2 revues
   adverses Opus séquentielles consécutives sur CLONE GIT /tmp autonome ; agents interdits
   du repo principal ; verdicts prouvés (repro exécutée, mutants restaurés, porcelain
   propre). TOUT finding ⇒ fix immédiat ⇒ streak à zéro. EXEMPTION (gravée S5-B,
   précédent 50b1d8457/3fa695fb9 jugé bénin S1-B tranche F) : le commit DOCS-ONLY
   de consignation des rounds CLEAN finaux + réécriture §6, posé APRÈS le 2-CLEAN
   acquis et AVANT le merge, n'entre pas dans le périmètre du streak — sans quoi
   consigner un round CLEAN relancerait le scellage à l'infini.
   **+ REVUES INTER-STEP (exigence owner 2026-07-10, en plus du scellage)** : à CHAQUE
   étape É/sous-tranche committée, un round A (mécanismes-mutants) + B (intégration/
   consommateurs/doc-vs-code/hygiène) en parallèle sur DEUX CLONES SÉPARÉS
   (/tmp/deque-review-a et -b — jamais un clone partagé : le mutant transitoire d'un
   reviewer apparaît dans l'arbre de l'autre) ; fix immédiat de tout finding avant
   l'étape suivante.
5. **Commits granulaires pathspec** (jamais -A), message via `-F /tmp/msg.txt` (backtick
   dans -m = substitution shell). Après chaque tranche scellée : rebase si tip bougé +
   re-gate + vérif WIP concurrent DANS LA MÊME INVOCATION que merge --ff-only + push.
6. **Fix-now** : tout défaut se corrige immédiatement ; optionnel ⇒ surfacer et demander ;
   audit deferred à chaque fin de passe. Couverture edge/corner/fuzz systématique.

## 4. GOTCHAS (vécus, campagne entière)

- Un write python/Edit peut être avalé : re-lire + assert DANS le même script.
- MEMORY.md = races inter-sessions : relire la ligne juste avant d'éditer.
- Workflows multi-agents : agent mort (Overloaded) → null (null-guard avant
  filter(Boolean)) ; synthèse longue → reconstruire du transcript agent-*.jsonl.
- Benchs : 2 instruments à ancre (merged, rtaxis) s'auto-valident par ancre DÉBUT en
  bande **[0.060, 0.100]** (recalibrée POST-O4b — §0.3 ; l'ancienne [0.038, 0.064]
  valait pré-O4b, corrigé S5-B round 5) + drift payload fin ≤ 3 % (l'ancre FIN est diagnostique
  post-recalibration M4 ; tiering-telemetry SANS ancre) — jeter tout run flaggé ; un
  pic de charge en FIN de run pollue les dernières sections (vécu, ancienne machine).
- `emitText`/WAT : les modules mergés n'exportent PAS step et les fonctions sont
  anonymes — compter les locals par max-de-fonction (patron stepLocals du bench).
- `compileDagWasm` = const-only par TYPE (Omit<'mode'>) ; runtime = compileDagWasmPack.
- fake-indexeddb pour les tests service ; le record IDB porte bytesSha depuis Q2.
- (Ancienne machine seulement : TCC ~/Documents flappait ; worktree hors ~/Documents.
  Sur la machine dédiée : sans objet a priori.)
- VÉCUS session O4b (2026-07-10 après-midi) : (g) la machine « dédiée » porte en
  pratique des workstreams concurrents (visio + autre session claude) — l'ancre reste
  hors bande des heures ; TOUJOURS sonder avec flux-anchor-probe (jamais le bench) et
  ne graver AUCUN chiffre perf d'un run à ancre invalide ; (h) un MUTANT doit COMPILER
  pour prouver quoi que ce soit (un mutant à l'API binaryen invalide fait un TypeError
  émetteur = kill non-probant — le rejeter et le remplacer) ; l'API est
  m.i64.extend_u(x) / m.i64.extend_s(x) ; (i) un mutant scopé RUNTIME exige un VÉHICULE
  de kill runtime (locks/L6/sweeps) — l'oracle 663 et o4b-range compilent en mode CONST
  où `res.mode !== 'runtime'` désarme le code É4 (vécu M-W : inerte sur o4b-range, tué
  sur locks) ; (j) un MUTANT SURVIVANT est parfois une TROUVAILLE de code mort, pas un
  trou de gate (vécu : sx2 de k_stderr, collision de clé byte-identique ⇒ argument
  jamais lu depuis toujours — retiré) ; (k) les édits python par blocs : borner la fin
  d'un bloc par SA dernière ligne unique (jamais par l'ouverture du bloc suivant — elle
  peut avoir été inlinée/supprimée par une étape antérieure) ; (l) deux reviewers sur
  UN clone = contamination croisée des arbres de travail (scratch logs, mutants
  transitoires) — un clone par reviewer.
- VÉCUS session M4 (2026-07-10) : (a) le tip de wyckoff-game-draft BOUGE plusieurs fois
  par jour (workstreams games-chart-api/foundation-harden/zones-vitrine) — TOUJOURS
  fetch + merge-base --is-ancestor avant merge, rebase --force-with-lease de
  deque-extrema fréquent ; un lint:layers rouge PRÉEXISTANT sur la base s'est déjà vu
  (prouver la signature identique base-vs-branche avant de merger) ; (b) l'invariant
  M4-ORTHOGONALITÉ de la table T1 (opt-confluence évidence 1) : toute règle nouvelle
  doit être DISJOINTE par nœud — le tout-const appartient au miroir ; (c) les tables de
  lookup par nom source = prototype null OBLIGATOIRE (classe math.constructor — 8 tables
  traitées) ; (d) pièges d'édition : `*/` dans un commentaire de bloc TS, littéraux hex
  inventifs (0xn0tc), TDZ des setPrototypeOf avant déclaration, printf %% dans les
  messages ; (e) les REVUES trouvent l'or dans les claims de commit/doc — n'écrire QUE
  du vérifiable, épingler les valeurs en LITTÉRAL contre les dérives symétriques
  (hl2=4), constantes DISCRIMINANTES det≠Math.* trouvées mécaniquement ; (f) mutants
  ÉQUIVALENTS prouvés (garde 1-arg, setPrototypeOf défensifs injoignables) = les
  documenter comme tels dans les tests, pas des findings.

## 5. DÉCISIONS RÉSOLUES (ne pas re-litiger — détail au Decision record du catalogue v1)

Budget O4b GO (module ×1,9, compile +25-30 %) · setParams épinglé (L6/L6bis — exception
winw documentée) · DETMATH_ID bumpe avec det_fmod/fold · bornes DSL GO · features MVP
(ouverture = UN bump FEATURESET-V2) · labels packs fermés = copy d'auteur (labelPolicy
neutral + lint) · packs fermés = runtime par défaut (effectif à É4) · cap unrolling =
budget 16 Ko/site–64 Ko/module · **RESPEC-V2 = FEU VERT owner** (périmètre : seules les
VALEURS DE SORTIE dernier-ulp des kernels scan re-spécifiés, nouvelles compilations ;
modèle ÉDITIONS, v1 épinglé à vie ; dossier POST-migration) · partial-run = stale interne
+ catch-up-on-reveal, télémétrie d'abord · **WATERMARK REJETÉ** · SoA ratifié ·
politiques à seuils vague 2 gravées · **standard revues = 0 finding toute sévérité**.

## 6. PROMPT DE REPRISE (à coller tel quel dans la fresh session, machine dédiée M4)

> ⚠ ANTI-DÉRIVE (scellage U R1 B-F5) : l'ÉTAT VIVANT du programme = §1 + la DERNIÈRE
> entrée du §2 (aujourd'hui §2.11 — P2.11 ; avant elle §2.10 — retrofits) — si ce §6 les
> contredit, CE SONT EUX QUI FONT FOI ; rafraîchir ce §6 fait partie du protocole de fin
> de tranche.

```
Reprise DIRECTE dans ~/m0trading (branche deque-extrema — vérifie : git log --oneline
-1 && git status --short ; si le tip a bougé, git pull --ff-only). Lis
docs/HANDOFF-flux-opt-program.md EN ENTIER (surtout §2.10 : l'état exact de la tranche
COURANTE — Slice U ; §2.9 = Slice P, close),
puis DESIGN-flux-wasm-runtime §5 (as-built O4b), BENCH doc §0/§0bis/§4 (bande d'ancre
[0.060, 0.100], baselines post-O4b, breakdown compile P2.8), et le catalogue
DESIGN-flux-wasm-opt-catalog §P1.1 + §Implementation order (plan read-only — il ne
porte JAMAIS d'annotations d'exécution).

ÉTAT : les tranches O4b (émission, −18.5 % mergé-16) ET F (latence) sont SCELLÉES
2×2-CLEAN ET MERGÉES dans wyckoff-game-draft + origin (§1). La tranche F a livré :
P2.12 transport de Module de bout en bout (single/set/partition/live), P3.4
no-sync-compile, P2.8 MESURÉ NO-GO (l'émission binaryen domine 90-93 % du compile —
owner-ask §2.8 ; instrument scripts/flux-gate-breakdown.mjs), P2.7 vérifié AS-BUILT
+ verrou flying-start, P3.5 pool de compile-workers (2-4, cap 2 mobile) ; 5 rounds
de scellage S1..S5 (2 findings réels fixés : Module perdu par kickPart, gel sync de
l'attache live), ~30 mutants tués+restaurés sur la tranche.

SLICE P (CLOSE — MERGÉE, historique ; §2.9 = son journal complet) —
TOUT LE CONTENU EST LIVRÉ : micro-item moduleCacheCap, P2.1 det_fmod (P1 double
CLEAN), P2.4 reset-vif (P2 purgé), P2.5 DSL-bounds (P3 purgé + P3bis double CLEAN
— chapitre clos), rulings closed-pack 73ed8836f (P4 : B CLEAN / A 1 HIGH+1M+2L
purgés à f692c8a54 — méta neutralisé, lint de surface, maxLen scellé). P4bis PURGÉ
(A 1M+1L / B 1L doc — §2.9 : test E2 multi-sink+couleur, totalité shippedMeta,
DESIGN §2.4 complété). SCELLAGE ROUND 1 PURGÉ (A 1M+1L / B 2L doc — §2.9 :
kills de CLASSE def>100 sur les 4 jambes, totalité 3-voies, GOLDEN-3 déque +
GOLDEN-4 WINW, mkData {clean} pour les différentiels-en-p ; 8 mutants tués+
restaurés). SCELLAGE ROUND 2 PURGÉ (A 1M+2L / B 2L — §2.9 : lint × jetons
pivotStandard.s1/s2/s3 [exemption own-token + priorité collision], clamp
fantôme knob-VALEUR interp/live [kill lockstep plot k — gate quasi-aveugle :
combos hi-dérivés < borne implicite ∀ légaux ; seul def-verbatim > N_MAX
mord (borné S3-B)], totalité jambe COMPILE
[kinds forgés, IIFE try], ⌈lo⌉ fractionnaire [800.5 → 801] ; argument MX10
du round 1 AMENDÉ et re-prouvé par exécution ; 6 mutants du fix tués+
restaurés). SCELLAGE ROUND 3 : A CLEAN / B 2L doc purgés (universel « aucune gate »
borné à def ≤ N_MAX ; DESIGN §2.4 carve-out). ROUND 4 : **A CLEAN × B
CLEAN** (streak 1 à l'époque — entrée §2.9 à retardement, exemption §3.4).
ROUND 5 : A 1L (frontière CLI rulings sans kill — test CLI posé : exit 2
sur typo --label-policy, lints STDERR/stdout JSON pur ; + assert maxLen
voie fallback) / B 3L doc §1/§4 (hash f09a71e73 corrigé, check post-merge
F réel = 8969 [8962 = dry-run pré-rebase], bande d'ancre §4 → [0.060,
0.100]) — PURGÉS. ROUND 6 : B CLEAN (regen det-math byte-identique,
8969 fermé sur pièces) / A 1M+1L PURGÉS (test moduleCacheCap NON
DÉTERMINISTE [~5 % rouge — discriminant ordre-insensible posé : make des
33 ⇒ hits = 32 exactement, prouvé 30/30] ; passthroughs CLI
--sealed-settings/--label-policy sans kill [3 spawns posés : sweep 5/1,
packHash authored ≠ neutral]). ROUND 7 : A CLEAN (dé-flakage validé + stress 25/25 ; 114 packs tronqués
0 throw) / B 1L doc PURGÉ (routage panier corrigé ×4). ROUND 8 : B CLEAN
(62 hashes du handoff 61/61) / A 1L PURGÉ (pendant open-aliasé posé).
ROUND 9 : B CLEAN / A 2L PURGÉS (jambe FOLD-CONST [M9-EFFHI-CONSTMODE
tué], épingle BUILTIN_FIELD_NAMES 55 + non-premiers [M9-BFN-TAILDROP
tué]). ROUND 10 : B 2L doc PURGÉS (compte doublon §6 ; « 3 records » →
DEUX) / A 1L = DOUBLON de B-F2, déjà purgé — verdict arrivé APRÈS le
relais, consigné par amendement ; les 2 kills round 9 RE-MUTÉS et
attrapés par A ⇒ le mandat spécial du round 11 est SATISFAIT, round 11 =
round normal. **ROUND 11 (session validation Slice P dédiée, 2026-07-11)** : A(code)
CLEAN — 4 piliers attaqués, mutants tués (det_fmod→f64.div, M-P2a, M-P2b [par le SWEEP],
arg-swap implicitLenHi, méta-neutralisation) + audit reset≡frais indépendant 16 kernels vert
/ B(claims) 1L (RECOMPTE : « 16 LOW » gelé au round 8 → +4 LOW rounds 9-10 ⇒ 23 = 3M+20L,
R10-A doublon exclu) + 1L (RD2-A vérifiée : le commentaire M-P2b de wasm-runtime.test
surclamait « ce test rougit » — SEUL le SWEEP catch M-P2b [mutant posé en clone → SWEEP
rouge, ce test vert] ; commentaire corrigé). RD1 ÉCARTÉE (NaN non-canon via % couverte par
buildGateCorpus zone-K sur l'I7 des scripts %). OBS owner (hors P) : RD3 (clamp lo>hi
DÉCLARÉ divergent — PRÉ-EXISTANT, dag forgé/diagnostics-ignorés requis) ; RD4 (offsets
par-série ichimoku non neutralisés en closed-neutral : signal structurel mais
numérique-fonctionnel au rendu — ruling owner). Fix appliqués, STREAK 0.
**ROUND 12 (2-CLEAN candidat #1)** : A2(code) 1L (F1) — le commentaire M-P2b corrigé au
round 11 donnait une RAISON fausse (« write-before-read ») ; réel : le dag ne portait que la
famille MAX (highest/aroonup) qui MASQUE le stale-0 (un 0 gagne comme MIN jamais comme MAX)
⇒ jambe `lowest` AJOUTÉE, le test dédié tue M-P2b (barre 6, vérifié en clone) + commentaire
réécrit ; RD3 CONFIRMÉ pré-existant (blame : clamps antérieurs à P2.5), RD4 CONFIRMÉ offsets
load-bearing + absents de meta.json (pas de fuite), affine-probe/lint/det_fmod (2M+841
paires) CLEAN ; OBS : hl2/hlc3/ohlc4 hors catalogue lint (conservateur possible, pas un
défaut). B2(claims) 1L (L1) — spike det_fmod −52 % (BENCH §5) sans instrument committé (≠
reset-bench §6) ⇒ annoté ONE-OFF non committé, cost-bench −38 % = officiel committé (ce que
cost.ts porte) ; compte 23=3M+20L RE-VÉRIFIÉ, « zéro finding code depuis round 5 » VRAI,
×19.9→19.89 + reset −97 % reproduits. STREAK 0.
**ROUND 13 CLEAN × CLEAN → STREAK 1** : A3(code) F1 vérifié (M-P2b posé → test dédié ROUGE
au sink `lowest` barre 6 ; M-P2a → ROUGE snapshot) + angles finaux WINW/scratch/DEFAULT/
ema-smma sondés (OBS : ring-zero :2190 + scratch-zero :2195 DÉFENSIFS-REDONDANTS, faiblement
verrouillés — PAS des défauts) ; B3(claims) L1 vérifié (flux-cost-bench tourne → jambe
−38 %, ZÉRO harnais spike committé = annotation correcte), compte 23 + CHAQUE figure bench
instrumentée/flaggée, 72/76 SHAs résolus.
**ROUND 14 CLEAN × CLEAN → STREAK 2 = 2-CLEAN** : A4(code) interactions CROISÉES CLEAN
(P2.5×sealed-const : manifestMaxLen=résolu-défaut, PAS la borne implicite ; reset-vif×borne
param-runtime : reset≡frais À L'OCTET à chaque p ; merged-pack ISOLÉ [mergeDags ne conse
jamais un input] ; det_fmod×cache : loader REFUSE un detHash altéré) + oracle 663/0 re-vérifié,
mutants posés attrapés ; OBS owner : un knob PARTAGÉ longueur+VALEUR voit la borne implicite
s'appliquer à son usage-valeur (byte-cohérent 3 moteurs, spec P2.5 GO owner). B4(claims) corps
des commits FEAT (blob det-math 18821 o décodé, routage familles, KERNEL_LEN_SLOTS, rulings)
≡ code scellé, DESIGN sans garantie non-étayée, entrées log R11/12 exactes.
**VALIDATION SLICE P 2-CLEAN SCELLÉE (session dédiée, rounds 11-14, 2026-07-11)** : 4 LOW
purgés (R11 : compte 19→23, commentaire M-P2b surclamé ; R12 : raison M-P2b fausse → jambe
`lowest` [le test dédié tue désormais M-P2b], spike −52 % non-committé annoté), R13-14
zéro-finding CONSÉCUTIFS. Fixes mergés ff le 2026-07-12 (commits post-rebase
`522ae6f04`+`33534ae72`+`7e305b51b` — les hashes à chaud `acd522894`+`25f31c211` de la session
dédiée n'ont jamais été poussés). OBS owner
planifiées — TOUTES SOLDÉES en tranche U (owner GO 2026-07-12, détail §2.10) : RD3 →
ceinture tri-moteurs f7f248c41 ; hl2/hlc3/ohlc4 → lint host refs 50d3ec937 ; resets
« défensifs-redondants » → verdict R13 CORRIGÉ (PORTEURS au témoin snapshot), verrou
POISON f2f00e8cc ; knob partagé longueur+valeur → spec P2.5 GO (documenté, rien à
faire). Seeds fuzzer
DÉJÀ FAITES : 11, 47, 313, 89, 1291 (#1538 rouge PRÉ-EXISTANT connu),
557, 733, 911, 1789, 2027. NOTE fuzzer : la
variable est FUZZ_SEED. 721 = 718+3.

**TRANCHE P MERGÉE (ordre owner 2026-07-11) puis VALIDATION 2-CLEAN
MERGÉE (2026-07-12, rebase 3/3 sans conflit sur le trunk post-panier).
LIVRABLES DE LA SESSION DÉDIÉE TOUS MERGÉS ET ACCEPTÉS — RULING OWNER
2026-07-12 « done and ok » : validation Slice P (rounds 11-14), panier
micro-items (7 items), ceinture runDag/n=0, diagnostic parser #24
(SCELLÉ 2-CLEAN EN PROPRE par la session dédiée, rounds ≤ 13 : R8 HIGH
faux-positif-frère `a8dcb8a0c`, R11 fix masque O(n²)→O(n) `eb0bfee2e`,
R12+13 zéro-finding, merge `196b163f5` — rafraîchi scellage U R4 B-F1 :
ce §6 portait la narration intermédiaire « COMPLETED/pas de round 9 »,
dépassée comme au §1 ; le bandeau STATUS micro-items dit l'état final).
Le chantier retrofit couverture (flux-test-retrofit) reste indépendant
et peut encore être actif — coordination §4 de son handoff ; ~m0trading
est rendu à la session programme.**

ÉTAPE COURANTE (2026-07-12, rafraîchie scellage U R1 — l'état FIN = §2.10) :
(4) Slice U : SPIKE + IMPLÉMENTATION + revue inter-step + 3 items owner-GO FAITS
(gates au dernier relevé : test:flux 850 = 847+3, oracle 663/0, check 9810/0) —
RESTE : achever le SCELLAGE 2-CLEAN (round 1 purgé A 1L + B 5L+1I, streak 0) avec
SYNC BIDIRECTIONNEL trunk↔branche entre CHAQUE round (protocole §2.10), puis merge
final §3.4 ; (5) retrofits vague-2 (P3-triggers [probable no-fire, trigger éteint
par GO P2.5], Q1 dirty-flag service, câblage warmupRange d'engine-core.ts:315 (réf HISTORIQUE pré-#12d — la couture vit à coldCompute/replay, cf. §2.10 (d)) aux
frontières K, TÉLÉMÉTRIE VISIBILITÉ step-0 [Decision record « now », audité
différé]) ; (6) BENCH FINAL (docs/DESIGN-flux-final-bench.md — loi 6 : ALGORITHME
IDENTIQUE des deux côtés ; + recalibration cost.ts const parquée là). Jalons
signalés au fil de l'eau.

Méthode : ultrathink CHAQUE étape avant de coder (vérifie les claims du catalogue sur
pièces — précédents P2.8/P2.7 : deux items du catalogue se sont soldés en NO-GO
mesuré / as-built vérifié, la vérification AVANT le code est la règle ; recense les
consommateurs ; écris la preuve byte d'abord) ; sanity oracle byte AVANT tests formels
(dump pristine réutilisable : /tmp/deque-oracle/pristine, sinon régénère —
scripts/flux-byte-oracle.mjs <root> <dir> dump|compare) ; gate test:flux VERTE TOTALE
(721 = 718+3 à ce handoff, le compte monte) + tsc + oracle 663/0 à chaque étape ;
fuzzer P2.9 en 3+ régions RUN_SLOW après tout changement d'émission ; mutants
obligatoires tués et RESTAURÉS (véhicule RUNTIME pour le code runtime ; un mutant
doit COMPILER pour prouver) ; REVUES INTER-STEP à chaque étape (A mécanismes +
B intégration, Opus, clones séparés), tout finding fixé immédiatement ; commits
granulaires pathspec -F /tmp/msg.txt ; jamais de différé faisable maintenant ; benchs
sous protocole BENCH §0 (sonde scripts/flux-anchor-probe.mjs d'abord ; ancre
durablement hors bande sur machine calme ⇒ suspecter un changement d'ÉMISSION,
comparer avec un worktree ancien). Toutes les décisions owner sont résolues (handoff
§5 + NO-GO É5 §2.6 + NO-GO P2.8 §2.8) — ne re-demande rien. Signale-moi les jalons
scellés.
```
