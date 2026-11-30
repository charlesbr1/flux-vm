# DESIGN — Bench FINAL représentatif : TypeScript ≡ interpréteur ≡ wasm compilé

**Statut : INSTRUMENT ÉCRIT ET FEATURE-COMPLET (2026-07-13) — reste le RUN DE
CERTIFICATION.** Owner-ask 2026-07-11. Ce doc est le plan ; l'as-built est ci-dessous.

| Suite | État | Preuve |
|---|---|---|
| **S1 matrice kernels** | **74 paires — les 29 kinds de KERNEL_COST couverts** | pare-feu BYTE vert à chaque case (TS ≡ interp ≡ wasm) |
| **S2 composites** | **5/5 programmes du §2, 23 colonnes** | pare-feu BYTE vert |
| **S3 patterns 1:1** | 4 (P1/P2/P3 + P3-illustrative) | pare-feu BYTE vert |
| **S4 régimes** | 11 (streaming ×3, batch 5k/100k/1M, démarrage ×5) | pare-feu BYTE + axe démarrage séparé (loi 4) |

Pour tenir la loi 6 (algorithme IDENTIQUE des deux côtés), **11 kernels ont été
EXTRAITS** de l'interp en fonctions appelables (kPercentrank, kWinw, kMcginley, kPsar,
kStreak, kFisherv, kIirhalf, kEmadaptive, kSupertrend, kStderr, kKvf) — extractions
mécaniques, byte-prouvées (l'émission wasm étant intouchée, I7 fait oracle) ; les
composites abaissés (superTrend, fisher, kama, connorsRsi, stdErrorBands,
klingerOscillator) ont leurs jambes TS en MIROIR D'ABAISSEMENT du dag.
Piège de conception rencontré : `s.dir` (supertrend) n'est pas traçable par
construction (puits `color bars:`) — la ligne S1 plotte `st`, `dir` est calculé
conjointement dans la machine à état.

**RESTE (le run officiel, gaté par le scellage P2.11 — ordre owner)** : chrono de
certification sur machine CALME (protocole d'ancre §0), recalibration des constantes
`cost.ts` (la ligne `cmp` — **32,6 cu**, cost.ts:46 — SURESTIME désormais les paires
fusées par P2.11 ; l'erreur est CONSERVATRICE : elle ne pilote aucune borne de rejet,
seulement le scheduler, les timeouts de la flotte et son seuil d'activation),
scaling mergé (réutilise `flux-merged-bench`, jamais dupliqué), rapport
BENCH-flux-instruments-baseline §8, et le point PRÉ-U par worktree base-vs-tip (loi 5).

## 0. Objet

Une comparaison définitive et HONNÊTE à trois jambes :

| Jambe | Ce qu'elle mesure |
|---|---|
| **TS natif** | les MÊMES algorithmes que la spec kernel, appelés EN DIRECT (loi 6 : source partagée `src/indicators/lib`/kernels d'interp — zéro dispatch dag) + patterns S3 écrits à l'identique des deux côtés. V8-jitté, warmup ≥ 3 passes. |
| **Interpréteur** | `runDag` (batch) + `makeLive` (streaming). C'est AUSSI du JS V8-jitté ⇒ même discipline de warmup que TS. |
| **Wasm compilé** | const (chemin éditeur), runtime (chemin pack), `advance()` (streaming). |

But : quantifier la proposition de valeur (où se situe flux-wasm vs le TS natif que
tout code trader exécute aujourd'hui), alimenter les priorités (les pentes b·p de S1
sont les cibles de Slice U), et poser la baseline de régression long-terme.

## 1. Lois (non négociables, héritées de la campagne)

1. **Pare-feu BYTE avant chrono** : chaque paire TS↔flux est prouvée byte-identique
   (u64 par barre) ou sa divergence est DOCUMENTÉE (NaN natif vs canonique, préfixes
   warmup). Mode `--verify` de l'instrument : exécute les égalités, ZÉRO chrono —
   OBLIGATOIRE vert avant tout run publiable. Corpus perf = séries FINIES propres
   (l'hostile reste le corpus de CORRECTION, pas de perf).
2. **Protocole d'ancre BENCH §0** : sonde `flux-anchor-probe.mjs` d'abord (bande
   machine M4 [0.060, 0.100]), ancre DÉBUT + drift payload ≤ 3 %, tout run flaggé
   est JETÉ. Piège de l'attracteur bimodal V8 (vécu P2.1) : médiane de runs
   process-frais pour les lignes de titre ; ns bruts primaires, ratios ensuite.
3. **Symétrie des jambes** : mêmes Float64Array en entrée, sorties PUITSÉES
   (checksum accumulé — jamais de DCE silencieuse), warmup identique partout,
   réglages connus à la compile pour wasm-const (le produit) et en args monomorphes
   pour TS (équitable : V8 spécialise pareil).
4. **Régimes JAMAIS mélangés** : le coût compile+gate est un AXE SÉPARÉ (masqué
   Flying Start P2.7) — pas amorti en douce dans un débit.
5. **Instrument COMMITTÉ** (précédents É5/P2-B) : imports relatifs, protocole
   base-vs-tip en en-tête, sections re-jouables isolément.
6. **ALGORITHME IDENTIQUE des deux côtés (owner 2026-07-11)** : même récurrence,
   mêmes structures (déque↔déque, rolling↔rolling, mêmes compteurs anchored/finite),
   même ordre d'opérations f64. Le pare-feu byte NE SUFFIT PAS à le garantir (un
   rescan-max et une déque monotone rendent les MÊMES octets) — c'est une exigence
   SUPPLÉMENTAIRE. Concrètement : la jambe TS = les MÊMES algorithmes que la spec
   kernel — la lib `src/indicators/lib` et les kernels de l'interp (kSma, kExtremum…)
   SONT déjà ces algorithmes en TS ; la jambe TS les appelle EN DIRECT (zéro
   dispatch dag) — « le même code », littéralement, source partagée où c'est
   possible. Toute ligne à algorithme DIFFÉRENT (ex. rescan O(n·p) idiomatique)
   est HORS comparaison principale, étiquetée « illustrative », jamais un titre.
   DEUX CONSTATS D'OUVERTURE (relevés S5-B, scellage P round 5 — à trancher au
   démarrage de la tâche) : (a) `src/indicators/lib` travaille en **Float32Array**
   (ma.ts:21/39/72…) — la byte-identité u64 de la loi 1 ne peut venir QUE des
   kernels d'interp f64 (interp.ts, Float64Array partout) ; la lib f32 va en
   « divergence-documentée » (ligne séparée) ou via un lift f64 dédié ; (b) les
   kernels d'interp (kSma, kExtremum…) ne sont PAS exportés (seul runDag l'est) —
   « appelés EN DIRECT » exigera un export à l'ouverture (mécanique, mais c'est un
   commit src : revue inter-step comme toujours).

## 2. Suites

### S1 — Matrice kernels (COMPLÈTE : les 29)
Chaque kernel solo `plot k(src, p)` à p ∈ {14, 50, 200} (les kernels à vraie pente
O(p) — wma 4.57, cci 8.85, alma/hamming ~5.1, stderr 7.59, percentrank 2.83 —
exposent leur courbe ; les O(1) la prouvent plate). Records (macd/bollinger/
supertrend) : tous les champs plottés. TS = contrepartie `src/indicators` (statut
de preuve annoté par paire : `byte` | `divergence-documentée`). Batch 100k barres.
Sortie : ns/barre × 5 variantes + ratios vs TS.
**Sous-produit** : cu prédit (cost.ts) vs mesuré sur toute la matrice — la
calibration du modèle M3a re-vérifiée gratuitement.

### S2 — Composites représentatifs (ce que les utilisateurs ÉCRIVENT)
- **Chart classique** : ema 20/50/200 + rsi(14) + macd + bollinger + sma(volume) —
  ~8 plots, UN programme mergé (le vaisseau amiral à taille réaliste).
- **Ligne de screener** : `cross(ema(12), ema(26)) and rsi(14) < 70 and close > sma(close, 200)`
  — logique branchy, cross, comparaisons.
- **Squeeze volatilité** : bollinger + stdev-ratio + percentrank (fenêtres co-actives).
- **Mean-reversion** : zscore = (close − sma20)/stdev20, seuils croisés,
  stops highest/lowest (famille déque).
- **Lignes déplacées** : delay/offsets (rings de délai — classe ichimoku).
Contreparties TS : fichiers indicateurs du repo (représentatifs par construction).

### S3 — Patterns algorithmiques 1:1 (le « code commun » TS ↔ flux)
Chaque pattern ≤ 15 lignes des deux côtés, byte-firewallé :
- **P1 réduction fenêtrée** (sum/mean — l'archétype trafic mémoire) ;
- **P2 récurrence stateful** (cascade de 3 EMA — l'archétype chaîne de dépendance) ;
- **P3 extremum fenêtré** (highest — TS = la MÊME déque monotone que le kernel,
  loi 6 ; une ligne « illustrative » rescan O(n·p) séparée montre l'écart d'algorithme
  SANS polluer la comparaison principale) ;
- **P4 logique de signal branchy** (multi-conditions, selects) ;
- **P5 rang/percentile fenêtré** (percentrank — branches data-dépendantes) ;
- **P6 fmod + transcendantaux** (`time % 86400` + `log(close/close[1])` — det-math
  lié direct P2.1 vs `Math.*`) ;
- **P7 fan-out 1→10** (une source, 10 sorties : TS une-passe vs TS dix-passes vs
  flux mergé une-passe par construction — l'archétype CSE/localité).

### S4 — Régimes & échelle
- Batch : 100k (primaire), 1M (pression mémoire), 5k (overhead petit chart).
- **Streaming** : advance() ×50k barre-à-barre — la taxe de frontière JS→wasm vs
  interp/TS qui ne paient rien : l'histoire NUANCÉE et honnête ; + cycle M5
  reset→warmup fenêtré (pertinence reset-vif P2.4).
- Scaling mergé 1 → 4 → 16 scripts co-actifs (réutilise les instruments merged-bench).
- Axe démarrage : compile+gate wasm (~150-300 ms, masqué Flying Start) vs 0 — UNE
  table séparée.

## 3. Instruments

- `scripts/flux-final-bench.mjs` — orchestrateur : `--suite kernels|composites|algos|regimes`,
  `--verify` (pare-feu byte seul), sonde d'ancre embarquée, sortie JSON + markdown.
- Références TS : réutiliser `src/indicators/lib` où elle existe ; les patterns S3
  neufs vivent DANS l'instrument (annotés par paire avec leur statut de preuve).
- Budget wall-clock : ≤ ~20 min la matrice complète (les lignes de titre seules en
  médiane process-frais ×5 ; le reste single-pass ancre-sandwiché, re-run sur drift).
- CI : RUN_SLOW-gaté ; le rapport officiel est un run manuel protocole §0.

## 4. Rapport (BENCH §8 à venir)

ns/barre bruts (primaire) · ratios vs TS-incrémental · cu prédit/mesuré ·
octets module + état (footprint) · compile ms · ancres par section. Chaque
tableau porte son statut de pare-feu byte.

## 5. Séquencement

**Slice U (unrolling, spike d'abord) → Retrofits vague-2 → CE BENCH (tâche finale).**
S1 pré-U fournira d'ailleurs la baseline exacte que U doit battre (les pentes b·p),
et le bench final re-court APRÈS U : les deux points datent l'apport de U.
MODALITÉ DU « S1 pré-U » (tranchée S5-B round 5, obs O3) : l'ordre owner ne
planifie PAS un run S1 séparé avant U — le point pré-U s'obtient par le patron
base-vs-tip de la loi 5 (worktree détaché au tip pré-U, même harnais, même
machine, dos-à-dos avec le tip post-U) au moment du bench final ; si le spike U
a besoin d'une baseline PENDANT son développement, son harnais plafond la mesure
localement (spot ciblé, pas la matrice S1 complète).
