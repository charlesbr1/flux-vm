# DESIGN — les 11 kernels neufs du catalogue flux

La phase KERNEL-NEUF ship les 11 indicateurs irréductibles aux compositions (récurrences,
machines à état, fenêtres à poids). Ce doc fixe l'architecture et l'algorithme de CHAQUE
kernel — chaque tranche d'implémentation s'y réfère et le handoff pointe ici.

**✅ PHASE COMPLÈTE (2026-07-09)** — les 11 sections livrées, mises au natif et scellées
2-CLEAN (≈15 kernels neufs + E1 multi-séries + E2 tables hôte). Restent hors de ce doc :
goldens systématiques (#4 handoff) + bench de calibration des coûts (fin de phase).

## Contraintes qui définissent « SOTA » ici

Trois invariants durs bornent le choix algorithmique :
1. **interp ≡ wasm à l'octet** (gate I7) et **live ≡ batch** — deux implémentations d'un même
   kernel doivent produire les mêmes octets f64.
2. **O0 ≡ O3** — l'optimiseur ne doit jamais pouvoir observer l'algorithme interne.
3. **det-math** — aucun transcendantal (exp/ln/pow/cos/atan) n'est émissible DANS un `$step`
   wasm de kernel (le routage déterministe vit aux math-nodes du DAG).

Conséquences :
- **Kernels à comparaisons pures** (extrema, argmax) : tout algorithme correct est
  byte-identique — le choix est libre, on optimise la simplicité de revue.
- **Kernels arithmétiques** : l'ORDRE DE SOMMATION est la spec byte (chronologique,
  documenté par kernel) ; l'algorithme le plus efficace qui PRÉSERVE cet ordre gagne.
- **Zéro transcendantal interne** : extraire vers des math-nodes det-routés (fisher), réduire
  en multiplications (mcginley), ou précalculer côté hôte (poids alma/hamming).

## Les deux extensions d'infrastructure (une fois chacune)

### E1 — ABI kernel MULTI-SÉRIES
Aujourd'hui tout kernel lit UNE série (`dep(0)` interp ; `$step(x)` wasm ; `step(x)` live).
`KernelSpec.series: number[]` anticipe déjà le multi. Consommateurs : superTrend (3 séries),
klingerOscillator (3), parabolicSar (2), kama (2). Extension :
- interp : le dispatch kernel lit `deps[0..k]` (colonnes déjà calculées, ordre topo).
- wasm : au site d'appel du `$step`, les valeurs par-barre des deps sont DÉJÀ des locaux
  (ordre topo) — passer k arguments au lieu d'un ; la signature de chaque `k_<id>` est
  par-kernel (aucun ABI global à casser).
- live : interface `step(xs: number[])` pour les steppers multi (les mono gardent `step(x)`).
- Livrée AVEC son premier consommateur (superTrend), pas à vide.

### E2 — TABLES DE POIDS côté hôte (alma/hamming)
Les poids (gaussienne exp, fenêtre cos) dépendent des PARAMS, pas des barres. Ils sont
calculés par UNE fonction TS partagée, à l'instanciation, et injectés dans l'état des DEUX
moteurs (cells d'état wasm écrites à l'init ; tableau du stepper live) — byte-identité
structurelle, zéro transcendantal per-bar, zéro drift interp/wasm.

## Kernel par kernel

### 1. aroon — paire mono-série + shell compo
- **Décomposition** : builtin `aroon(n?)` (sourceless H/L) = record-composition
  `{ up: aroonup(high, n), down: aroondown(low, n) }`. Deux ids de kernel MONO-série
  (patron highest/lowest : un codegen partagé, flag hi/lo) — l'ABI actuel suffit.
- **Formule** (canon natif) : fenêtre de n+1 barres [i−n .. i] ;
  `up = 100·(n − (i − argmax))/n` ; égalités → DERNIÈRE occurrence (scan chronologique
  avec `>=`) ; première sortie à i = n.
- **Algorithme** : DÉQUE MONOTONE O(1) amorti — la famille extrema entière (highest/lowest/
  aroonup/aroondown), dans les 3 moteurs. Déque (valeur, index) strictement monotone du
  front au back ; éviction `<=` (max) / `>=` (min) ⇒ ties = DERNIÈRE occurrence (±0 compris :
  les comparaisons les disent égaux, le dernier index élu porte le bit de signe) ; expiration
  (index ≤ i−w) AVANT push ⇒ occupation ≤ w, rings exacts ; tête/queue = compteurs monotones,
  positions dérivées mod w (cursorless). Comparaisons pures ⇒ byte-identique au scan O(p)
  chronologique, qui reste la SPEC BYTE de la famille — embarqué comme oracle naïf dans
  `extrema-deque.test.mjs` (matrice hostile 3-moteurs, byte-locks ±0, mutants).
- **na** : full-window (un non-fini dans la fenêtre → na) — héritage williamsR documenté,
  cohérent avec highest/lowest (le natif est NaN-ignorant : divergence de classe connue).
  Tracking O(1) : naUntil = (dernier non-fini) + w — les non-finis n'entrent JAMAIS dans
  l'état (les cellules valeurs restent CANON-pures, la sérialisation snapshot y gagne).
- **État** : déque valeurs w + déque index w + tête + queue + naUntil, fenêtre w = n+1
  ⇒ `state(n) = 2n + 5` (hilo : w = n ⇒ `2n + 3`). Zéro-init = déque vide (aucun initCell).
- **Coût** : O(1) amorti par barre — pentes b ≈ 0 (cost.ts recalibré à la tranche déque).

### 2. kdj — un kernel récurrence + shell compo — ✅ LIVRÉ (mis au natif)
- **Décomposition** : RSV = compo (hh/ll fenêtre `période` + garde range<1e-9 → 50 patron
  stochastic, MASQUÉ `50 + close·0` — le natif gate close AVANT le rsv) ; `K = kdjs(RSV, kP)` ;
  `D = kdjs(K, dP)` (le kernel voit le K intra-barre ≡ natif) ; `J = 3K − 2D` (bins).
  UN kernel `kdjs(x, p)` PUBLIC : `y = (1 − 1/p)·y₁ + (1/p)·x` — α GÉNÉRAL 1/p (le (2y+x)/3
  de l'esquisse n'était que le cas p=3), **seed 50 NON gaté** (émis dès la 1ʳᵉ barre valide,
  pk natif = 50 dès bar0), carry conservé sur trou.
- **Ordre byte** : l'expression native LITTÉRALE `(1 − aK)·pk + aK·rsv`.
- **État** : `state() = 2` (y + flag d'init lazy — la mémoire wasm est zéro-init, le seed 50
  se pose au premier step). Sig α-preserving (seed 50 = transitoire, kdjs(close) reste price).

### 3. superTrend — machine à état multi-séries (premier consommateur E1) — ✅ LIVRÉ (mis au natif)
- **Décomposition** : bandes basiques = compo (`up = hl2 − mult·atr` [stop BAS — noms natifs
  INVERSÉS], `dn = hl2 + mult·atr`, atr = smma(trueRange) existant) ; kernel
  `supertrend(up, dn, close)` (3 séries — E1) ; sortie record `{st, dir}` (patron bollinger :
  fieldCols interp, extraOf wasm e1=dir masqué na, st.fields live).
- **Algorithme natif** : O(1)/barre — seed `close > dn ? (up, +1) : (dn, −1)` au 1er bar aux
  3 entrées finies ; lastDir=+1 → newUp = max(up, lastSt), close < newUp → flip (dn, −1)
  sinon (newUp, +1) ; symétrique en −1. UNE ligne de stop active (lastSt), pas deux bandes
  finales — plus maigre que l'esquisse, prouvé byte tri-moteurs. Gate : UNE entrée non-finie
  → carry, sortie na. Math.max/min ≡ f64.max/min (opérandes finis, ±0 inclus).
- **État** : `state() = 3` (lastSt@0, lastDir@8, seeded@16). mult = K(NUM) FRACTIONNAIRE.
- **Idiome d'usage** : `plot superTrend().st` + `color bars: superTrend().dir` (plot .dir
  seul = ErrPlot, un dir n'est jamais une ligne).

### 4. parabolicSar — machine à état 2-séries — ✅ LIVRÉ (mis au natif)
- Kernel `psar(high, low)` (E1) + 3 paramDeps SCALAIRES K(NUM) FREE (start, inc, max —
  jamais length-checkés ni maxLen). O(1)/barre. Règles Wilder EXACTES du natif, ordre byte
  littéral : seed 1ʳᵉ barre valide (sar=low, ep=high, LONG, sortie SANS accélération) ;
  accel `sar + af·(ep−sar)` ; clamp l₁ puis l₂ (resp. h₁/h₂) ; flip (sar=l'ANCIEN ep,
  af=start) ; extrême (af=min(af+inc, max)). Le natif n'expose que (afStep, afMax) :
  start=inc=afStep — défauts 0.02/0.02/0.2 ≡ natif à l'octet. Sortie série PRICE (dots).
- **État** : `state() = 8` (sar, ep, af, dir [0=non-seedé, mémoire wasm zéro-init], h₁, l₁,
  h₂, l₂ [sentinelles NaN tant que la 2ᵉ barre post-seed n'existe pas — clamp natif i≥2]).
- **Divergences de classe documentées+testées** : gate « une entrée non-finie → carry+na »
  (le natif accélère SUR le trou, fmin/fmax NaN-ignorants, et laisse ±Inf entrer dans ep) ;
  n<2 (garde batch `if (n<2)` natif — un kernel streaming ne connaît pas n, seed immédiat
  ≡ kdjs). Kernel JAMAIS appelable par nom → templates corpus dédiés (patron supertrend).
- Sig : `[K(NUM)×3 opt]`. ★ Durci post-revue : corpus de gate zone D ±Inf ISOLÉS h/l
  (l'autre jambe finie) ; byte-locks artisanaux des frontières d'égalité strictes (>/<,
  2 côtés — les mutants >= survivaient aux données aléatoires).

### 5. alma + hammingMa — UN kernel fenêtre-de-poids (E2) — ✅ LIVRÉ (mis au natif)
- Kernel partagé `k_winw` : deux ids = les NOMS BUILTINS (`alma`, `hammingMa` —
  constructibles par la grammaire via les lowerings dédiés, corpus cost/MW sans template),
  même codegen $step : dot-product O(p)/barre en ordre CHRONOLOGIQUE puis UNE division par
  wSum (ordre natif littéral — jamais de poids pré-normalisés). na full-window ≡ natif
  EXACT sur NaN (le dot natif recalculé chaque barre poisonne/recover pareil) ; ±Inf = trou
  (classe flux — le natif sortirait ±Inf).
- **E2 livré** : la table (alma : gaussienne detExp, m=offset·(p−1), s=p/sigma ; hamming :
  0.54−0.46·detCos(2πj/(p−1))) vit en STATE CELLS posées par le reset() wasm — boucle
  émise dans les 2 modes (const foldé / runtime lu du bloc clampé) appelant les imports
  det_exp/det_cos = les MÊMES fns hôte que `kernel-weights.ts` (source TS partagée
  interp/live ; scalaire ≡ batch natif PROUVÉ à l'octet). Zéro transcendantal per-bar ;
  snapshot/M5 gratuits (la table est de l'état) ; knobs setParams → re-posée au reset.
- **État** : ring n (cursorless i mod p, ≡ famille extrema) + poids n + wSum ⇒
  `state(n) = 2n + 1` (sous-régions à la BORNE en runtime).
- **Sigs** : alma sig PROPRE `[A, LN?, K(NUM)?, K(NUM)?]` (9/0.85/6 canon Legoux/TV) —
  dé-partagée de `ma` (freeParams [1,2]) ; hammingMa = `ma` `[A, LN?]` (défaut 20,
  période ≥ 2 const ErrArg — un knob runtime p=1 dégrade en na PARTOUT byte-cohérent,
  angle 0/0 = NaN ; alma p=1 reste VALIDE = identité).

### 6. kama — récurrence adaptative 2-séries — ✅ LIVRÉ (mis au natif)
- **Natif** (ma.ts::kama(input, period), défaut 10, garde period<2 → all-NaN) : fastSc=2/3,
  slowSc=2/31 FIGÉS (canon Kaufman 10/2/30) ; seed `out[p−1] = input[p−1]` BRUT (avant que
  sc existe) ; dès i≥p : direction=|x[i]−x[i−p]|, volatility=Σ des p derniers |Δ1| (fenêtre
  se terminant AU delta arrivant à i), er = vol<1e-15 ? **1** : dir/vol (plat → rapide !),
  sc = (er·(fastSc−slowSc)+slowSc)² par MULTIPLICATION, y = prev + sc·(x−prev) avec prev =
  carry **f32 RE-LU** (rechargé du Float32Array de sortie — PAS un ReLU ; flux f64 pur →
  ~3e-7 accumulé, tolérance standard ; corollaire : à |x| ≳ 3.4e38 le natif f32 overflow
  en ±Inf là où le f64 reste fini — hors domaine prix, classe non-testable). Gaps : x na OU dir/vol na
  → out na, carry conservé. ⚠ préfixe-NaN : le natif seed la barre p−1 LITTÉRALE (NaN) et
  avance lastIdx ⇒ mort-à-jamais — divergence de classe flux (seed reporté) à documenter.
- **Décomposition** : dir = abs(change(x, nD)) ; vol = sum(abs(change(x, 1)), nD) ;
  er = select(vol<1e-15, 1, dir/vol) ; scB = er·cst(2/3−2/31) + cst(2/31) ; sc = scB·scB ;
  **xM = x + 0·sum(x, nD)** (masque : sum full-window devient fini PILE à nD−1 = la barre
  de seed du natif ; O0≡O3-safe, pas de règle x·0→0) ; kernel `emadaptive(xM, sc)`.
- **Kernel `emadaptive(x, alpha)` PUBLIC** (sig [A, A], ret α-preserving ; réutilisable —
  tout lissage à α par-barre) : NON-seedé : x fini → seed y=x, ÉMIS (alpha IGNORÉ au seed
  — na à nD−1 par construction) ; x na → na. Seedé : x na OU alpha na → carry + na ;
  sinon y = y₁ + α·(x−y₁) (ordre byte littéral). `state() = 2` (y + seeded).
- ★ Post-revue (A+B CLEAN, sweeps exhaustifs) : trou balayé à TOUTE position × périodes
  {3,7,10,21} = parité na EXACTE en zone vivante (le masque n'est ni trop large ni trop
  étroit d'une barre) ; 6 mutants sémantiques tués par les tests livrés ; le masque
  + change −0 en +0 au seed (cosmétique, I7 intact, natif garderait −0) ; verrou CSE
  2-kama (change(x,1) partagé = 1 nœud) gardé par la gate.

### 7. mcginleyDynamic — récurrence mono-série, pow ENTIER — ✅ LIVRÉ (mis au natif)
- `y = y₁ + (x − y₁) / max(n·(x/y₁)⁴, 1e-15)` (pas de k — le natif n'en a pas) —
  **(x/y₁)⁴ = sq(sq(x/y₁))** : multiplications pures, AUCUN detPow (le natif appelle
  detPow(ratio, 4) — écart re-mesuré ≤ 2 ULP f64 sur r⁴, 0 ULP f32 sur le candidat).
- **Seed = SMA des p premières finies CONSÉCUTIVES** (patron k_ema run+sum — le natif
  seed sma[p−1] LITTÉRAL puis return si NaN ⇒ mort-à-jamais sur préfixe sale : LA seule
  divergence de classe de ce kernel). ★ initCell CANON_NAN au reset (2 modes) — la mémoire
  wasm zéro-init donnait y=0.0 et « y≠y = non-seedé » ne déclenchait jamais (attrapé par
  le sanity : I7 mordait). `state() = 3` (y@0, run@8 i32, sum@16).
- **Gates natifs mirror littéral** : `!(x>0)` → carry+na (NaN, ±0, NÉGATIF = trous ;
  +Inf PASSE puis meurt à la garde candidate — MÊME chemin que le natif : AUCUNE
  divergence ±Inf, cas unique du catalogue) ; candidate non-fini OU ≤0 (krach, sur-tir)
  → na local, carry conservé. Le plancher 1e-15 est PROUVÉ mutant-équivalent (brute-force
  — défensif miroir-natif, toujours dominé par la garde candidate). ⚠ l'oracle de la
  garde x>0 exige un négatif de MAGNITUDE ≥ carry (candidat POSITIF sans la garde) —
  un petit négatif est masqué par la garde candidate (leçon revue A).

### 8. fisher — v-kernel (clamp interne) + ln EXTERNE + lissage — ✅ LIVRÉ (mis au natif)
- **Formule NATIVE** (l'esquisse 0.66·(r−0.5) était fausse) : norm = select(range<1e-9, 0,
  2·(mid−ll)/range − 1) [mid=hl2, hh/ll fenêtre p] ; kernel `fisherv(norm)` : v = 0.33·norm
  + 0.67·v₁, **clamp ASYMÉTRIQUE dans le feedback** (seuil ±0.99 → valeur ±0.999, `>` strict
  — le v₁ suivant lit le clampé) ; L = ln((1+v)/(1−v)) = MATH-NODE det-routé ; fish =
  `iirhalf(L)` = 0.5·L + 0.5·fish₁ (NI ema(3) [seed SMA] NI kdjs [seed 50] — le natif part
  de prevFish=0) ≡ natif fish=0.5·log puis +0.5·prev (0.5 = puissance de 2, mêmes ops f64) ;
  trigger = delay(fish, 1). Builtin fisher(p?=9) → record {fisher, trigger} (l'ancienne sig
  OSC_FULL sans période ni record était PARASITE).
- **États** : fisherv.state() = 1, iirhalf.state() = 1 — carrys 0 ≡ natif (AUCUN seed) ⇒
  zéro-init wasm GRATUIT, aucun initCell (contraste mcginley). Kernels PUBLICS (fisherv
  sig osc(−0.999, 0.999) honnête ∀ entrée — le clamp borne toujours ; iirhalf α-preserving).
- ★ **ZÉRO divergence de classe** (unique avec mcginley) : le natif est LUI-MÊME full-window
  (cnt===period), gate isFinite (±Inf = trou NATIF) et carrys 0 (préfixe sain) — parité na
  EXACTE prouvée ~100k checks (sweep 51 840 + fuzz 48 000). NB : l'équivalence natif est en
  f64 (le carry natif prevFish est f32 re-arrondi via out[] — divergence sink ≤17 ULP f32,
  politique f64, précédent mcginley). paneScale auto-minmax vs auto-absmax natif = mapping
  famille OSC_FULL entière (pré-existant, owner-décision globale, hors tranche).

### 9. connorsRsi — 2 kernels + shell compo — ✅ LIVRÉ (mis au natif)
- Kernel `streak(x)` PUBLIC [NUM] O(1) : run-length signé mirror LITTÉRAL (x>prev / x<prev /
  SINON 0 — NaN-compare-false ⇒ 0 sur trou, ÉMET TOUJOURS, jamais na ; prev ← x TOUJOURS).
  `state() = 2` (prev@0 **CANON-init au reset ×2 modes** — la zéro-init donnerait « x>0 » à
  bar0 ⇒ streak 1 ≠ natif 0 ; run@8).
- Kernel `percentrank(x, p)` PUBLIC [osc(0,100)] O(p) : % STRICT (`<`) des valeurs FINIES
  parmi les p barres **strictement précédentes** (EXCLUT la courante — ring lu AVANT push,
  patron change) ; sortie (cnt/p)·100, cnt ENTIER ⇒ byte-safe par construction ; x na → na
  (co-gaté par les rsi du shell) ; warm-up générique i ≥ p. `state(n) = n`.
- Shell : `((rsi(x,3) + rsi(streak(x),2)) + prM) / 3` ordre natif littéral. roc1 composé À
  LA MAIN (garde native close₁ **== 0 STRICT** → 0 — le rocNode partagé garde |x₁|<1e-6,
  seuil ≠, mutant tué par un close 1e-8 sous-seuil). ★ masque tête prM = pr +
  `delay(cst(0), pRank+1)` (barZero généralisé batch H — na jusqu'à pRank inclus / 0 ensuite,
  INSENSIBLE aux trous glissants ; cale la 1ʳᵉ émission sur le natif i ≥ pRank+1, roc1[0]
  structurellement absent) ⇒ **pRank CONST-only ≤ nMax−1** (le masque réserve un cran de la
  borne délai — à nMax exact l'interp acceptait et le wasm rejetait, revue A).
- OP_META.connorsRsi = refLines [10, 90] (bandes signature ≡ natif — précédent eom/ASI #7 ;
  le repli kind donnait [50] seule, revue B). Divergence de classe : n<2 natif (batch).

### 10. klingerOscillator — kernel vf 3-séries + shell compo — ✅ LIVRÉ (mis au natif)
- Kernel `kvf(hlcSum, dm, volume)` (E1) `state() = 4` (prevHlc@0, cm@8, prevDm@16, trend@24
  [0 = non-seedé, zéro-init gratuit]) : graine MOBILE 1ʳᵉ barre (hlcSum, dm) finis [≈ h/l/c
  finis, plus strict d'un cheveu : somme débordante ±Inf à ~6e307 gate aussi — hors-marché]
  → cm=dm, trend=1, ÉMET 0 (natif vf[j]=0) ; pré-graine et trous → ÉMET 0 (jamais na, état
  gelé) ; sinon trend = hlc>prevHlc ? 1 : −1 (strict — plateau exact → −1), cm = continuité ?
  cm+dm : prevDm+dm, temp = cm === 0 EXACT ? 2 : |2·(dm/cm−1)|, vf = ((vol·temp)·trend)·100
  — un volume NaN sur barre finie donne vf NaN STOCKÉ (l'état avance, pas de gate volume).
  Parité na EXACTE (le préfixe est géré par la graine mobile NATIVE). JAMAIS appelable par
  nom → templates corpus dédiés.
- Shell : `kvo = ema(vf, fast) − ema(vf, slow)` (≡ priceOscillator natif, le bin propage na),
  signal = `ema(kvo, signal)` — record `{kvo, signal}`, défauts 34/55/13 (registry). Sig
  corrigée (l'ancienne fixed(VOLUME, []) sans params ni record était PARASITE).
- ★ Leçons de revue (7 passes A→H, 3 fixtures décoratives attrapées en chaîne) : (1) toute
  fixture adverse porte une SENTINELLE d'armement (témoin de mutation PROUVÉ mutant — les
  dms d'annulation ~e-17 dérivés silencieusement redeviennent inoffensifs) ; (2) les fixtures
  kernel doivent traverser LES 3 MOTEURS (interp/wasm/live — un mutant sur UN moteur seul
  survivait au corpus I7 aléatoire qui n'arme jamais cm ∈ (0, ε)) ; (3) dé-fusionner les
  angles (le plateau noyé sous l'échelle e21 de la fixture cm était indétectable). Vérif
  finale mécanique : 2 mutants × 3 moteurs + 2 de-arm = 8/8 mordent, pristine vert.

### 11. stdErrorBands — kernel SE 2-passes + middle lsma byte-id — ✅ LIVRÉ (mis au natif)
- Kernel `stderr(x, n)` PUBLIC mono-série O(p)/barre, `state(n) = n` (ring cursorless,
  idiome store-puis-warmup ≡ aroon) : scan 1 chronologique sy=Σx, sxy=Σj·x (≡
  rollingPosWeighted natif byte-id) → sl/ic FORME MOMENTS du natif (pour la droite —
  ~3.6 digits perdus à prix réels, safe) ; scan 2 = SSE par RÉSIDUS DIRECTS (la
  forme-moments Σx²−… cancellante est proscrite POUR LA SSE : à prix 1e8 elle diverge de
  540 % et fabrique des sse<0 → √ NaN). sx/sx2/dd dérivés de pF AU SITE wasm. Garde native
  |dd|<1e-10 mirror-MORTE (dd entier ≥ 1 ∀p≥2, prouvée intuable). Sig `delta` α-PRESERVING
  (≡ stdev — une dispersion suit la dimension de l'entrée : stderr(volume) va au pane
  volume, JAMAIS un point-prix ; gardé par un test de présentation).
- Shell : rawMid = 3·wma − 2·sma (nœuds ≡ lowering lsma → CSE structurel testé) ; middle =
  sma(rawMid, 3), se = sma(stderr, 3) (lissage Andersen FIXE) ; bandes = middle ± mult·se ;
  record {upper, middle, lower}, défauts 21/2 ; période ≥ 3 (÷0 p−2, patron hammingMa —
  p=2 du kernel nu dégrade Inf/NaN byte-cohérent tri-moteurs, verrouillé).
- ★ PARITÉ na EXACTE PARTOUT y compris ±Inf (club zéro-divergence : le natif co-gate par
  Inf−Inf — l'assertion de divergence initiale a été RÉFUTÉE empiriquement).
- ★ Défense à DEUX COUCHES (validée par mutation aux revues C/D/E) : (a) fixture
  cancellation 1e8 TRI-MOTEURS + sentinelles STRICTES (1e-3<|SE|<1e3 fini + magnitude
  ≥ 1e7 verrouillée — SE=0 exact n'arme pas) contre les mutants mono-moteur ; (b) le
  near() vs natif à 1e8 contre le mutant algébrique COHÉRENT 3-moteurs (que le tri-byte
  rate par construction). Les fixes eux-mêmes sont gardés (un revert du kind = test rouge).

## Ordre de livraison (dépendances)
1. **aroon** (exercice complet du pipeline mono-série, comparaisons pures) ;
2. **kdj** (première récurrence seedée) ;
3. **E1 multi-séries + superTrend** (premier consommateur) ;
4. **parabolicSar** ;
5. **E2 poids + alma + hammingMa** ;
6. **kama · mcginleyDynamic · fisher** (récurrences) ;
7. **connorsRsi · klingerOscillator** ;
8. **stdErrorBands** (referme sur lsma byte-id).

## Le contrat « shipper un kernel » (par tranche, 2-CLEAN chacune)
KERNELS entry (dag.ts : series/minArgs/maxArgs/fields/freeParams/state) · interp batch ·
wasm (usedKinds + codegen `k_<id>` + site $step + params/kparams) · interp-live stepper ·
cost.ts `{a,b}` · sig infer (B-arity : opt ⟺ défaut de lowering) · sanity-repro vs natif
AVANT les tests · tests = matrice défauts≡explicites≡knobs + na-trou (2 classes) + gardes +
I7 PROGRAMS (+ variante knob) + O0≡O3 + M5 loi-de-fenêtre + métamorphique ×2-byte (kernels
linéaires en échelle) + goldens flux-f64.
