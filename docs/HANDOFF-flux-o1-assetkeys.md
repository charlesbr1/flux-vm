# HANDOFF — O1 assetKeys : la tranche PACK→DISPLAY du multi-actifs `series("id")`

**STATUT 2026-07-18 : O1.a + O1.b SCELLÉES 2-STREAK ; O1.c livrée (streak de volet au
sceau final de tranche).** Ce document est l'AS-BUILT + la passation. Le journal intégral
(rounds, purges, rulings) : `scratchpad/o1-sweep/TRIAGE.md` (non versionné — les faits
durables sont ICI).

## 0. Périmètre — ce qu'O1 est, ce qu'il n'est pas

Le MOTEUR multi-actifs (compile/gate/wasm/interp/live/merged : sources `asset:CLÉ:champ`,
`requiredAssets`, layout 6+6K, `uploadAssets`/`stageAssets`, gardes R54/R55/R56-Z7,
contrat « l'hôte fetch + aligne » asofAlign §8.5) EXISTAIT et est SCELLÉ par la campagne
flux-analyse (docs/HANDOFF-flux-analyse-completion.md). O1 = rendre cette capacité
VIVANTE de bout en bout : les packs multi-actifs CHARGEABLES (O1.a) et le display NOURRI
en données réelles (O1.b câblé prod par O1.c). Zéro changement de sémantique moteur.

## 1. O1.a — PACK (3 commits, tip `4c3942301`, scellée r3 CLEAN×CLEAN + r4 scellant)

- **Les DEUX verrous du différé T2** (un pack multi-actifs était inchargeable) :
  `META_KEYS` += 'assetKeys' (loader — le schéma ADMET, `validateMeta` à l'attache
  VALIDE : types/bornes/layout, jamais de validation dupliquée) et `EXPORT_ALLOW` +=
  'stageAsset' (ALLOW-seul, jamais REQUIRED — patron warmupRange É6 ; la 2e moitié
  découverte par le test bout-en-bout, pas par le scout statique).
- **Décision no-dup** : le manifeste ne duplique PAS les clés (une vérité = meta.json ;
  découverte consommateur = `mod.meta.assetKeys` post-open — miroir P3.1 usedCols).
  MANIFEST_KEYS/goldens manifeste intacts ; le golden packHash existant reste la
  sentinelle format (writer non touché — pack mono byte-identique).
- **Classe trojan-source FERMÉE** (registre T7 item 3 de T6-runtime) : la feuille
  `src/flux/lang/show-forged.ts` (échappement C0/C1/bidi/surrogates + borne 64 atomes,
  SANS import — wasm-run voyage dans les workers de flotte) est LA présentation sûre,
  consommée par draw.ts (`const show = showForged`, messages byte-identiques), loader
  (clé meta.json inconnue + noms d'imports/exports d'un module forgé — noms wasm =
  UTF-8 arbitraire) et wasm-run (LA valeur d'assetKey au rejet de désalignement
  d'uploadAssets — le seul message moteur que l'admission O1 rend vivant).
- Tests writer.test +6 (bout-en-bout run≡interp à l'octet, forges R55/R56/hors-layout,
  permutation démasquée par verify-provenance, bidi échappés aux 3 frontières) ;
  loader.test +1 (craft binaryen import/export bidi). Mutants O1 ×6 KILLED.

## 2. O1.b — DISPLAY-CŒUR (3 commits, tip `da4ae4f4b`, scellée r2 CLEAN×CLEAN + r3 scellant)

- **`FluxAssetSource`** (opts.assetSource — duck bridge, frontières non-fiables :
  saneBundle + try/catch partout) : `seriesOf(clé)` → bundle BRUT {6×F64, stepSec} |
  null-kick ; `chartStepSec()` ; `onSettle(cb)`.
- **Aligneur du service** : `asofAlignBars` (LE contrat moteur close-gaté — PAS
  l'alignAsOf LOCF de compare-series, sémantique distincte par design) ; memo WeakMap
  par identité cols × (rev duck-lu, assetsGen) ; record null-prototype (clé DSL
  `__proto__` = own-key inerte, R65) ; les clés non résolues restent null
  intra-génération (le règlement bump).
- **Invalidation par GÉNÉRATION** : l'entry du runCache (indicator.ts) devient
  {rev, agen, byCfg} REMPLACÉE à tout changement — miroir alignCache (purge r1-A : la
  forme gen-dans-la-clé laissait les générations passées résidentes — leak prouvé
  51 gens/0 éviction, régime streaming nominal). Cache-TOUJOURS par frame (un na
  incomplet est stable — une clé morte ne re-run pas 10k barres par pull) ; le settle
  invalide par entry neuve + repaint. `tick.drop` garde (rev, agen) — défensif.
- **Jeton Q1 COMPOSITE** `dataRevOf(tick, agen)` (solo ET set) : le contrat du handle
  exige un jeton « unique par dataset, actifs COMPRIS » (wasm-run) — un règlement à
  (cols, rev) inchangés force le re-upload, JAMAIS de colonnes d'actif périmées au
  bitCopy-skip. Éviction croisée du cap-4 (pane mixte streaming ⇒ ~1 re-copie sûre
  des primaires par 4 settles) ACCEPTÉE explicitement (A-r2, mandat anti-complexité)
  — commentaire in-code, « caps séparés » différé T7.
- **SET** : `enrichAssets` complète data à l'UNION du module MERGÉ avant `runShared`
  (l'ordre des pulls est indifférent — la classe S4 « data fonction pure de cols ») ;
  memo du run partagé gen-checké (un set SANS actifs garde le hit inconditionnel).
- **Garde FLOTTE amont (D7 v1)** : le SAB (hostColumnsToSab) porte les 6 primaires
  EXACTEMENT — un set à actifs ne memo/kick/spawn JAMAIS la flotte (prouvé au
  constructeur-espion) ; le mergé-mono sert (1≡N byte-exact).
- **Skip LIVE REC (D8 v1)** : un def à actifs n'attache pas de live (le stepper
  stagerait na — live-na ≠ batch-données) ; le batch memoïsé sert les mêmes octets.
- Stats : assetAligns / assetMisses / assetSettles / assetLiveSkips.
- Tests `flux-assets.test.mjs` AS-1..11 (I7 display interp≡wasm avec actifs, règlement
  au même rev + jamais-périmé, grille 2×, union both-orders + 2-actifs-distincts,
  éviction AS-10, flotte espionnée, live, __proto__, totalité ×5, tf-switch).
  Mutants O1B ×8 KILLED.

## 3. O1.c — CÂBLAGE PROD + E2E + BENCH + DOCS

- **`windowAssetSource(getChart)`** (flux-chart-wiring) : le data-layer AssetSeries
  (seam `getAssetSeries()` de chart-ui/data-layer-registry — T2 sans-import, importable
  légalement) au TF COURANT du chart (`liveSeries()` duck {tf, st}, hybride B3-c).
  `ensure` async → cache par clé@tf → règlement notifie ; « failed » STABLE (une typo
  ne martèle pas le réseau) jusqu'au `dataChanged` (tf-switch/live-append — patron
  reloadCompares : purge + notification) ; bundles = instantanés STABLES (le
  data-layer réalloue au reload). Branchée à `editor-shell` (ensureService — même
  cycle de vie que le service, dispose ordonné).
- Tests AS-W1..6 au seam réel (setAssetSeries) — kick unique, failed stable + retry
  au dataChanged, purge, totalité bridge/layer absents, série malformée, intégration
  service complète. Mutants O1C ×3 KILLED.
- **E2E chart réel** `tests/flux-assets-e2e.spec.mjs` (CPU-only, invocation explicite
  `npx playwright test tests/flux-assets-e2e.spec.mjs --project=chromium-desktop`) :
  chart btc 1d + `plot series("eth").close / close` via la chaîne PROD entière
  (data-layer réel) → assetSettles ≥ 1, assetAligns ≥ 1, valeurs finies majoritaires.
  VERT (1,5 s).
- **Bench §9** `scripts/flux-assets-bench.mjs` (médiane de 9, N=50k) — mesuré
  2026-07-18 sur M4 : asofAlignBars 37,9 ns/barre identité / 33,9 ns/barre grille 2×
  (le pointeur parcourt moins d'étrangères — coût PAR RÈGLEMENT seulement, memoïsé) ;
  run wasm 1-actif 3,13 vs mono 1,92 ns/barre (delta 1,2 = taxe bitCopy 6 colonnes
  d'actif + lecture croisée) ; jeton stable 1,69 ns/barre (plancher drag-de-knob).

## 4. DIFFÉRÉS (garantis — le registre O1 → T7)

1. **SAB colonnes d'actifs** (flotte pour les sets à actifs — aujourd'hui garde amont,
   mergé-mono sert) ; inclut « ne pas kicker la partition » si le coût one-shot est
   mesuré utile.
2. **Live REC as-of par curseur monotone** (aujourd'hui skip D8, batch sert).
3. **Caps séparés number/string de colsRevTokens** (éviction croisée acceptée — si
   mesurée utile).
4. **validateMeta (moteur scellé)** : champs NUMÉRIQUES forgés-string présentés via le
   show() local NON-échappant (repro : totalBytes bidi — pré-existant, non aggravé
   par O1 ; à statuer à la prochaine tranche moteur). **Sœur (scellant de tranche
   OBS-1)** : le rejet de désalignement d'uploadAssets échappe désormais la clé
   (showForged) mais son MIROIR oracle `interp.ts:886` l'interpole brute — divergence
   de TEXTE seulement, inobservable dans les chemins O1 (l'aligneur produit toujours
   des colonnes de longueur n ; le pin R64 « message identique » utilise une clé
   légale, invariante sous showForged) — à traiter ENSEMBLE.
5. saneBundle : ni tri temporel ni longueurs égales validés (GIGO conforme au contrat
   producteur asof.ts — record).
6. Découverte manifeste (si une UI veut lister les actifs requis SANS ouvrir le
   module — aujourd'hui no-dup, mod.meta.assetKeys post-open).

## 5. Gates de la tranche (au moment d'écrire)

tsc 0 · flux-assets 17/17 · pack writer/loader 55/0 · mutants O1×6 + O1B×8 + O1C×3
KILLED 100 % · test:flux sériel complet vert (2338+ / 0) · e2e O1 1/1 · bench §9
chiffré ci-dessus. Push : fin de tranche (rebase trunk-hot, gates union, 4 refs).
