// src/flux/lang/limits.ts — §3.2.7 : les bornes structurelles du langage, SOURCE UNIQUE.
//
// Historiquement dupliquées (N_MAX dans infer + N_MAX_RUNTIME répliqué à la main dans interp /
// interp-live / wasm-run) : un drift entre la borne COMPILE (infer/dag valident les périodes) et
// la borne RUNTIME (interp/wasm revalident à l'instanciation) laisserait une période entre les deux
// passer la compilation puis échouer à l'instanciation. Unifiées ici, un seul nom `N_MAX`.
//
// N_MAX est une borne de VALIDATION pure (période/fenêtre/délai max d'un kernel), JAMAIS un
// paramètre de calcul ⇒ un programme qui compile sous deux valeurs de N_MAX produit des octets
// IDENTIQUES (gate I7 indépendant de N_MAX) et une mémoire dimensionnée par la période RÉELLE.
//
// « N_max DYNAMIQUE » (étape 2) : nMax est un paramètre de compilation PAR CIBLE — navigateur
// (`N_MAX`, conservateur) vs serveur/backtest (`N_MAX_SERVER`). Comme nMax n'entre dans AUCUN octet
// calculé, seule l'ACCEPTATION varie : un programme accepté sous deux nMax → octets identiques.
// Le compilateur enregistre `maxLen` (la période/délai RÉEL maximal du programme, bornes-hautes de
// knobs comprises) ; au chargement, un loader gate `nMax(env) ≥ maxLen(pack)` — un pack serveur
// (période 50 000) est REFUSÉ net au navigateur (nMax 10 000) au lieu d'échouer à l'instanciation.
//
// MAX_NODES borne la taille du graphe (budget anti-DoS ; l'AST est gardé à MAX_NODES × 64) — global
// (défense DoS identique par cible), hors du paramétrage par-cible.

export const N_MAX = 10_000; // cible NAVIGATEUR (défaut) — plafond conservateur
export const N_MAX_SERVER = 100_000; // cible SERVEUR / backtest
/** Budget de graphe. 1024 → 3072 (décision owner ties 2026-07-13, « A + relever MAX_NODES ») :
 * les comparateurs de tri passent au lexicographique (clé, slot) — 5 → 11 nœuds — pour la
 * stabilité §4.6.3 ; 3072 = le plus petit multiple de 1024 où TOUS les tris n ≤ VEC_SORT_MAX
 * vivent spec-exacts (mesuré, offset na compris : identité n=32 toutes-sorties = 2262 ; clé n=32 = 2327 — marge ≥ 24 %).
 * Chiffrage du pire cas : interp batch retient nœuds × barres × 8 o ⇒ 3072 × 10 k × 8 =
 * 246 Mo TRANSITOIRES pour un script pathologique plein-budget sur 10 k barres (le gate I7
 * tourne sur un corpus court ⇒ ~12 Mo ; wasm est bucketé par colonnes de SINK, pas par nœud) ;
 * A13 inchangé (les réseaux de tri sont PURS — zéro cellule d'état) ; l'anti-DoS reste O(1). */
export const MAX_NODES = 3_072;
/** Profondeur max d'imbrication d'une expression ABAISSÉE (garde déterministe du vérificateur,
 * métrique lhs-flat : la spine GAUCHE des chaînes a+b+c+… ne compte pas — chain() les abaisse
 * itérativement et l'inférence les traverse à coût ~nul, mesuré CLEAN à froid à 6 000 termes).
 * Calibrée par MESURE des planchers de débordement de pile à FROID (100 % interprété, entrée
 * +300 frames — le pire cas réel : premier chargement navigateur, runner de tests sous charge) :
 * pire forme = paren+contenu (2 niveaux comptés par niveau source), déborde à ≥ 600 comptés ⇒
 * 256 = marge ≥ 2,3×. Rend le verdict accept/reject INDÉPENDANT de l'état de tiering JIT — le
 * catch RangeError de lowerProgram/inferProgram redevient un filet de totalité, plus une
 * frontière. Un vrai programme nest < 100 ; au-delà : let-factoring (philosophie Q4). */
export const MAX_EXPR_DEPTH = 256;
/** P1-a fns (DESIGN-flux-first-class-fns §7.4) : plafond DÉFENSIF de la pile d'instanciation
 * des LAMBDAS (applyFn/applyDagFn — la classe diagnoseDeepNesting). NOUVEAU-CHEMIN-SEULEMENT :
 * il ne compte que les lambdas (jamais defStack — un plafond combiné rejetterait des chaînes
 * de defs légales aujourd'hui). La terminaison est déjà PROUVÉE par l'occurs-check
 * ([ErrTotalRec] : jamais d'auto-application) + l'acyclicité des defs + la finitude du
 * programme — ce plafond ne fait que NOMMER tôt une composition pathologiquement profonde
 * (le budget d'expansion bornerait de toute façon le travail). 32 ≫ toute composition réelle
 * (order.then de 5 étages ≈ profondeur 6). */
export const FN_LAM_DEPTH_MAX = 32;
/** P1-c c.3 (M10, mandat owner : borne MESURÉE avant gravure) : plafond du réseau de tri
 * en FORME COMPARATEUR (vec.sortBy/topK à lambda d'arité 2 NON normalisable en clés,
 * D-C3-bis) — le corps du comparateur s'INLINE par paire de Batcher (compare-échange pinné
 * ≈ 20 nœuds fixes + |corps| par paire), là où la forme CLÉ partage UN réseau (clé, slot).
 * Chiffrage harnais c.3 (2026-07-27, bench M4, corps représentatif 18 nœuds/application,
 * TOUTES sorties sinkées — plot[0] seul laisse la DCE amputer le réseau, mesuré) :
 * n=16 → 63 paires, 2 174 nœuds (marge 29 %), lower 2,6 ms + wasm 306 ms ·
 * n=17 → 85 paires, 2 924 nœuds (marge 4,8 % : un corps à peine plus gros déborde) ·
 * n=18 → 3 096 nœuds > MAX_NODES (3 072), [ErrTotal]. Borne = dernier n SPEC-EXACT avec
 * marge de sink/contexte : 16. VEC_SORT_MAX=32 reste la borne des formes CLÉ (asc/desc/
 * by/byDesc/then normalisés — le catalogue passe à l'échelle) ; provisoire assumé
 * « réseau en-dessous, boucle au-dessus » (plan loops S6/§5.2). */
export const N_CMP_MAX = 16;

/** b-19 (payé) : la borne du réseau de tri DÉPLIÉ (formes CLÉ — asc/desc/by/…, §4.6.3).
 * Vivait dans dag.ts ; ici depuis que l'INFER la gate aussi (miroir du refus dag —
 * l'éditeur était muet). dag.ts la ré-exporte (compat consommateurs). Déclarée APRÈS
 * N_CMP_MAX (c-6 F-3 : l'insertion au-dessus volait son JSDoc — prouvé à l'API ts). */
export const VEC_SORT_MAX = 32;
/** cap N_active (§7.3) : nombre max de scripts co-actifs d'un chart fusionnables en un DAG
 * global (CSE inter-scripts §7.1 T2, opt.ts mergeDags) — le budget du DAG global est
 * N_ACTIVE_MAX × MAX_NODES ; au-delà, la politique de dégradation (§7.3) prime sur la fusion. */
export const N_ACTIVE_MAX = 16;
/** largeur max d'un pivot (compute §3.7) — C colonnes DÉCLARÉES ≤ MAX_PIVOT_COLS ; constante
 * de design (sœur de Mat_max §5.1, HANDOFF-flux-compute §2), ajustable ici (source unique —
 * revue S6 r1 : le littéral vivait en dur dans infer.ts). */
export const MAX_PIVOT_COLS = 16;
/** Mat_max (compute §5.1, Q2 provisoire = 64) : borne PAR AXE d'une matrice numérique
 * (R ≤ MAT_MAX ∧ C ≤ MAT_MAX, au-delà → [ErrTotal]) — « non dérivable du gel », sœur de
 * maxBricksPerBar. L'enveloppe PRATIQUE A1 reste MAX_NODES (un LU 8×8 ≈ 2k nœuds) ; ce cap
 * est la borne de DESIGN, dimensionnée live (≈64 → ~262K flops/barre). */
export const MAT_MAX = 64;
/** S13e (complétion) : borne du hull JARVIS DÉROULÉ (geom.hull §6b) — n ≤ HULL_MAX,
 * [ErrTotal] au-delà (miroir lowering). La marche + garde dead-on-revisit coûte ~24·n²
 * nœuds MESURÉS (n=10 = 2 357 ; l'esquisse handoff « ~10/test d'orientation » était >2×
 * basse) : n=12 extrapole ≈ 3.4k > MAX_NODES à lui seul ; n=11 ≈ 2.9k tiendrait NU mais
 * mangerait toute marge de composition — 10 est la borne retenue (classe LU 8×8, loi
 * §4-⑤), PAS VEC_SORT_MAX=32 (déviation documentée au scoreboard, owner ratifie). */
export const HULL_MAX = 10;
/** S13a (complétion) : seuil du treemap SQUARIFY réel (BHvW, layout.treemap §6b amendement
 * #1) — n ≤ SQUARIFY_MAX passe par le squarify déroulé (~26·n² nœuds PLEIN-CONSOMMÉ
 * mesurés : n=10 = 2 591 < MAX_NODES, n=11 extrapole au-delà) ; AU-DELÀ le verbe RETOMBE
 * sur le slice-dice scellé S10d (même contrat positionnel + poids-0 zéro-aire — seule la
 * QUALITÉ d'aspect diffère, non-contractuelle) : totalité PRÉSERVÉE, jamais un rejet d'un
 * programme qui compilait (déviation vs l'amendement « squarify » intégral — owner ratifie
 * au merge, esquisse rowId du handoff réalisée). */
export const SQUARIFY_MAX = 10;

// ── P3 (Canvas) : budgets de SCÈNE — const-foldés au compile, [ErrSceneBudget] ──
//
// Trois bornes HOST-FIXES (display §7.3 : « trois budgets bornés distincts, tous const-foldés,
// vérifiés au compile — jamais d'OOM au run ») ; le 3ᵉ budget (travail GPU/shaders) est
// post-v1. Un dépassement/non-const est un diagnostic de COMPILE (jamais un clamp silencieux —
// le clamp runtime n'existe que pour le TAUX d'un émetteur, borné par le pool).

/** nœuds de TEMPLATE d'une scène (ops de draw-list retenues) — le VDOM sérialisé reste petit. */
export const MAX_SCENE_OPS = 256;
/** INSTANCES pire-cas (Σ feuilles × Π multiplicateurs repeat/for + pools spawn) — la borne
 * dure du « budget d'INSTANCES » ; côté GPU c'est le majorant du packInstances par scène. */
export const MAX_SCENE_INSTANCES = 4_096;
/** plafond CONST d'un pool d'émetteur spawn/burst/emit (§5 axe 3 « poolé, plafonné ») —
 * l'auteur ne déclare que life:/taux ; le taux runtime est CLAMPÉ à ce plafond. */
export const SPAWN_POOL_CAP = 256;

// ── P3-T2 : géométrie par-primitive (décision owner A0 — poly n: + path d:, prêts pour T6) ──

/** sommets max d'un `poly n:` (host-fixe — l'instancing GPU d'un polygone régulier reste
 * une op ; au-delà, `path`). n est CONST-foldé au compile ([ErrArg] sinon). */
export const POLY_N_MAX = 64;
/** arguments max d'un descripteur gen/fmt du ScenePlan (pick déroulé compris) — UNE vérité
 * producteur ⇄ validateur (purge A-F1 round 2 T2.a : un cap validateur-seul faisait de
 * l'auto-check l'issue d'un programme légal). */
export const SCENE_GEN_ARGS_MAX = 8;
/** profondeur max d'une VALEUR de prop du ScenePlan (arbres mod/gen imbriqués) — même
 * vérité partagée (le producteur borne par unsup PROPRE, le validateur re-vérifie). */
export const SCENE_VALUE_DEPTH_MAX = 32;
/** commandes max d'un `path d:` (M/L/Q/C/Z absolues — sous-ensemble clos, canvas.ts
 * parsePathData) : le descripteur retenu reste borné, jamais une géométrie non bornée. */
export const PATH_CMDS_MAX = 256;
/** longueur max (unités UTF-16) du LITTÉRAL `d:` avant parse — refus tôt d'un blob
 * dégénéré (le parse ne lit jamais plus loin). */
export const PATH_DATA_MAX_LEN = 4_096;

// ── P3-T6 : budgets DÉCLARATIFS du plan (sanitizer statique — caps de cardinaux que la
// forme ne portait pas ; producteur = diag [ErrSceneBudget], validateur = forge ; la mise
// en vigueur RUNTIME des pools/événements vivants = T6-runtime, post-T4) ──

/** événements déclarés au plan (`on … do`) — le dispatcher T4 itère cette liste par frame. */
export const MAX_SCENE_EVENTS = 64;
/** pools d'émetteurs déclarés — cohérent avec le re-compte d'instances : chaque pool pèse
 * SPAWN_POOL_CAP instances ⇒ 16 × 256 = MAX_SCENE_INSTANCES (la borne implicite, gravée). */
export const MAX_SCENE_POOLS = 16;
/** actions ambient (évaluées per-frame — le steady-state doit rester borné). */
export const MAX_SCENE_AMBIENT = 16;
/** actions par do-list d'un événement (un `on` reste un GESTE, pas un programme). */
export const MAX_EVENT_ACTIONS = 16;
/** longueur max (unités UTF-16) d'une STRING de plan (`str.v` : labels, clés d'asset,
 * motifs fmt.time) — aucun libellé d'overlay légitime n'approche ; borne le JCS. La
 * politique de CONTENU (contrôles, bidi, surrogates) vit dans canvas.ts et s'atteint par
 * `planStrViolation` = ce contenu + CETTE longueur. (Le variant AUTHORÉ, qui exempte les
 * blancs, est `authoredCharViolation` — même fichier ; le noyau commun est privé.) */
export const MAX_PLAN_STR_LEN = 256;

// ── P3-T7.a : bornes de MAGNITUDE du plan (ruling owner 2026-07-18 « borne au VALIDATEUR ») ──
//
// La fenêtre T6R.a A-r1-F3 : le validateur ne bornait pas la magnitude des const ⇒ l'étage
// d'ASSEMBLAGE du pack (chaîne de pivots xfPoint, produits taille × groupScale) pouvait
// déborder en F64 (Inf, puis Inf−Inf / Inf×0 = NaN) sur des plans VALIDÉS — APRÈS les
// value-gates T6R.a. Fermeture PAR CONSTRUCTION (théorème, test T7A-thm) : à consts bornés
// ici, le pire terme d'assemblage ≤ SCENE_CONST_ABS_MAX × SCENE_SCALE_CHAIN_MAX = 8,64e45
// ≪ DBL_MAX/4 ⇒ l'assemblage F64 d'un plan validé reste FINI ; le cast f32 des slots
// sature borné PAR SLOT (GPU clippe — dégradé v1 documenté), jamais un NaN fabriqué par
// Inf−Inf. PORTÉE (amendée purge r1-F1 — le premier énoncé était RÉFUTÉ aux positions
// coord, repro A-r1 : mod-tree ×19 forgé ≈ 6e302 fini → xfPoint NaN sur plan validé) :
// la clôture est UNIFORME — le validateur borne l'éval pire-cas de TOUT SOUS-ARBRE
// PUR-CONST (pvConstWorstAbs — éval EXACTE, ÷ comprise, purge r1' — à la racine de
// chaque position : props/when/key/
// actions/pools) ≤ SCENE_CONST_ABS_MAX, et le PRODUIT des chaînes de scale ≤
// SCENE_SCALE_CHAIN_MAX ⇒ tout terme d'assemblage dérivé de CONSTS ≤ ~ABS × CHAIN.
// Les émissions LÉGALES ne portent jamais un mod pur-const (foldé au lowering, borné
// numPV) — la règle uniforme est forge-only, miroir par construction. Le « résidu ÷ »
// du premier jet était RÉFUTÉ (A-r1' : mod{÷,1,1e-300} = 1e300 FINI compté 1 → NaN à
// xfPoint sous pivot) — l'éval EXACTE des purs le ferme (÷ réelle comptée, ÷0 → Inf →
// rejet). Résidu restant, consigné : les arbres MIXTES à feuilles RUNTIME
// (feed/screen/self — classe GIGO/F3, T7.c).
// Les données RUNTIME (feeds/colonnes absurdes ~1e300) restent HORS de cette
// clôture : GIGO consigné (doctrine saneBundle, HANDOFF-flux-o1-assetkeys §4.5) + gates F3
// des résolveurs fx per-barre = T7.c (registre #2). Le producteur porte les MÊMES bornes en
// diag ErrArg PROPRE (jamais l'auto-check — leçon finding B T6).

/** |const| max d'un PV de plan — couvre la plus grande famille légitime : les époques ms
 * (ECMA §21.4.1.1 : ±8,64e15). Vaut aussi pour l'offset d'ancre `dxPx` (px logiques). */
export const SCENE_CONST_ABS_MAX = 8.64e15;
/** ms max d'un littéral de durée du plan (~31,7 ans — TTL/durées d'auteur, jamais infini). */
export const SCENE_DUR_MS_MAX = 1e12;
/** barres max d'un littéral de span du plan. */
export const SCENE_SPAN_BARS_MAX = 1e9;
/** |dx| max du peephole `bar.i ± k` (10 × N_MAX_SERVER — aucun index de barre réel au-delà). */
export const SCENE_BAR_DX_MAX = 1_000_000;
/** Π max(1, |const|) des `scale` le long d'une chaîne de conteneurs (group/repeat) — borne
 * le PRODUIT (des consts chacun légaux composent sans borne par-feuille : 30 groupes ×10 =
 * 1e30) ; les scales non-const comptent 1 (le runtime per-barre = F3, T7.c). */
export const SCENE_SCALE_CHAIN_MAX = 1e30;

// ── P2.5 : borne implicite des knobs de LONGUEUR (décision owner « bornes DSL GO ») ──
//
// Un input SANS `hi` déclaré qui alimente un slot de LONGUEUR de kernel (table
// KERNEL_LEN_SLOTS + lengthInputIds de dag.ts) reçoit un hi implicite
// min(max(K·⌈def⌉, FLOOR), N_MAX), puis se comporte EXACTEMENT comme un hi déclaré
// (clamp inputVal interp/live, fold const, KnobDesc→paramCells→clamp émis en runtime) :
// UN point de spec, TROIS moteurs en lockstep. Sans lui, un knob de longueur non borné
// dimensionne l'état à N_MAX (10 000 cellules de ring par kernel fenêtré — plusieurs Mo
// par module mergé) pour des réglages qui n'iront jamais là.
//
// INVARIANT nMax (l.8-14) PRÉSERVÉ : le cap est la CONSTANTE N_MAX (spec du langage),
// JAMAIS le nMax de la CIBLE — sinon browser (10 k) et serveur (100 k) émettraient des
// OCTETS différents du même programme. Une période > N_MAX se DÉCLARE
// (`input(50000, 1..80000)`) : machinerie déclarée, acceptation par cible (loader gate).
//
// SPEC CHANGE assumé (catalogue P2.5, GO owner) : AU-DELÀ de la borne implicite le clamp
// mord plus tôt (réglage 5 000 sur `input(14)` : avant p=5 000, désormais p=500) ;
// ≤ borne : mêmes p réels, colonnes/octets STRICTEMENT identiques. Un knob-VALEUR
// (jamais slot de longueur) n'est PAS touché : son hi absent reste « pas de clamp ».
export const LEN_BOUND_K = 5; // marge d'exploration : ×5 le défaut
export const LEN_BOUND_FLOOR = 500; // plancher — couvre l'exploration UI des défauts usuels (5-125)
/** borne implicite d'un input de LONGUEUR non-borné (def invalide/≤0 → FLOOR).
 *
 * CEINTURE `lo` (audit post-commit P2.5) : la borne plancher aussi à ⌈lo⌉ — sans elle, un
 * couple lo > formule produirait hi IMPLICITE < lo DÉCLARÉ : clamp non-monotone (v<lo→lo,
 * v≥lo→hi !) et méta paramCells contradictoire {lo:600, hi:500}. INATTEIGNABLE en source
 * légale (infer rejette def<lo [ErrArg] wart #13 ⇒ def ≥ lo ⇒ K·⌈def⌉ ≥ ⌈lo⌉), mais un
 * appelant qui ignore les diagnostics (lowerToDag rend le dag malgré l'erreur) ou un dag
 * forgé l'atteint — la gate embarquée le refusait BRUYAMMENT (divergence interp p=lo vs
 * wasm p=borne) ; avec la ceinture il compile et sert p=lo, cohérent 3 moteurs. lo > N_MAX
 * reste erreur-cohérente des deux côtés (périodes > nMax rejetées à l'instanciation). */
export function implicitLenHi(def: number, lo?: number): number {
  const d = Number.isFinite(def) && def > 0 ? Math.ceil(def) : 0;
  const l = lo !== undefined && Number.isFinite(lo) && lo > 0 ? Math.ceil(lo) : 0;
  return Math.min(Math.max(LEN_BOUND_K * d, LEN_BOUND_FLOOR, l), N_MAX);
}

/** Seuil d'activation de la FLOTTE multi-worker (S1e, design optimiseur §10.1/§10.5) : le
 * service ne dispatche le run d'un set à la flotte browser QUE si le travail estimé
 * `costOfDag(mergé) × barres` (cu, modèle M3a) dépasse cette borne — en dessous, le
 * mergé-mono du main thread gagne TOUJOURS.
 *
 * Raisonnement (pas de magie) : l'overhead FIXE d'un lot flotte est de l'ordre du
 * milliseconde-bas quel que soit le travail — copie SAB des 6 colonnes hôtes (~0.25 ms à
 * 50 k barres), postMessage par tâche, instanciation wasm FRAÎCHE par tâche dans le worker
 * (premier jet sans InstancePool), latence de scheduling. Soit ~1-3 ms par lot. Le découpage
 * n'amortit cet overhead que si le calcul mono dure PLUSIEURS fois plus : à ~4-5 ms mono,
 * 2-4 workers passent sous la barre du mono overhead compris ; en dessous, le mono a fini
 * avant que la flotte démarre.
 *
 * Conversion cu→ns RE-ANCHRÉE certif #13 (2026-07-14) : le modèle KERNEL_COST est calibré à
 * optLevel 0 (flux-cost-bench.mjs, 1:1 nœud↔émission ⇒ ADDITIF/composable) ; la PROD tourne
 * OPTIMISÉE, où binaryen écrase non-uniformément. Sur des programmes RÉELS entiers, le ns
 * optimisé mesuré vaut ≈ 0.117 ns/cu (médiane #13 — le O0 SUR-coûte ~2× vs le 0.22 supposé
 * jadis). D'où la borne : 4.4 ms ÷ 0.117 ns/cu ≈ 38 M cu. La table KERNEL_COST reste O0 INTACTE
 * (composabilité/provenance) — SEULE cette conversion propre au routing flotte est re-anchrée ;
 * cf. cost.ts en-tête « écart O0-cu ↔ ns optimisé ». Sur-coûter est la direction SÛRE (dispatch
 * un peu zélé = gaspillage borné ~1-3 ms sur les sets frontières, jamais un heavy manqué), et
 * aucune gate correction ne dépend du coût (H8c) ⇒ ce re-anchrage est un raffinement perf, pas
 * un correctif. Ordres de grandeur : 16 scripts × 500 cu/barre × 50 k barres = 400 M cu
 * (≈ 47 ms mono) ⇒ flotte ; 3 EMA × 5 k barres ≈ 0.3 M cu (≈ 35 µs) ⇒ mono. Injectable dans les
 * tests (FluxServiceOpts.fleet.thresholdCu) — cette constante est le DÉFAUT produit. */
export const THRESHOLD_CU = 38_000_000;

/** Cible de compilation (§3.2.7, « N_max dynamique ») : porte le plafond de validation `nMax`. Passée
 * à `sourceToDag`/`compileFluxIndicator` ; défaut = navigateur. nMax ne touche jamais un octet calculé
 * ⇒ déterminisme (gate I7) indépendant de la cible. */
export interface CompileTarget { readonly nMax: number }
export const TARGET_BROWSER: CompileTarget = { nMax: N_MAX };
export const TARGET_SERVER: CompileTarget = { nMax: N_MAX_SERVER };

// ── identité TOOLCHAIN, SOURCE UNIQUE (verrou L2 TOOLCHAIN-KEY, catalogue optim §P1.2) ──
//
// Les octets émis sont une fonction pure de (programme, toolchain) : toute clé de cache
// d'artefact compilé DOIT porter la toolchain ENTIÈRE — sans FLUXC_VERSION, un bump de
// règle d'émission sert des octets périmés qu'une recompilation ne produirait plus ; sans
// DETMATH_ID, un module en cache se lie à une libm avec laquelle il n'a jamais été gaté
// (et le fold det-const rendra DETMATH_ID contributeur des octets EUX-MÊMES).
// Hébergées ICI (feuille, browser-safe, zéro import) car writer.ts (Node-only via binaryen)
// n'est pas importable du service navigateur ; writer/wasm-run RÉ-EXPORTENT (consommateurs
// intacts, test LOCKSTEP compris).

/** version du compilateur flux, estampillée dans manifest.compiler (writer la ré-exporte).
 * DÉCISION OWNER : reste '1' PENDANT toute la construction de la v1 (rien n'est publié —
 * les caches de dev sont jetables). Le bump lockstep FLUXC↔clé démarre au PREMIER artefact
 * PUBLIÉ (design optimiseur §5) ; les changements d'octets intra-v1 sont tracés aux goldens. */
export const FLUXC_VERSION = '1';
/** toolchain binaryen épinglée — prouvée contre package.json par wasm.test.mjs (pin dérivé). */
export const BINARYEN_PIN = '130.0.0';
/** identité de la libm déterministe embarquée (AS det-math) ET de sa contribution aux
 * octets — bumpée Q3 (fold det-const : la libm s'exécute À LA COMPILATION, ses résultats
 * sont bakés dans les octets) puis P2.1 (det_fmod : le `%` se lie DIRECT à la libm AS au
 * lieu du trampoline JS — un artefact en cache gaté avec l'ancienne liaison ne se re-sert
 * pas en silence ; décision owner résolue) ; wasm-run la ré-exporte (loader/writer). */
export const DETMATH_ID = 'detmath-v2-fmod';
/** enveloppe de features wasm ÉMISE — MVP épinglé (wasm.ts `setFeatures(Features.MVP)`,
 * verrouillé à l'octet par L3 FEATURES-BYTE-GUARD). Toute ouverture = UN bump versionné
 * (FEATURESET-V2 : bulk-memory+multivalue), jamais une capacité ajoutée en silence. */
export const FEATURESET = 'mvp';

/** composantes VARIABLES de la clé (les composantes toolchain sont les constantes ci-dessus). */
export interface CacheKeyParts {
  /** identité canonique du PROGRAMME résolu — sha (ou composite de shas) couvrant source(s)
   * ET inputs/overrides : en mode const les inputs entrent dans les octets. Une identité
   * PLUS FINE que le DAG (ex. sha de source : deux sources ≡ même DAG) est SÛRE — elle
   * sur-invalide, jamais l'inverse. */
  programId: string;
  /** mode d'émission des params (§2.3) : const (valeurs foldées) vs runtime (bloc de knobs). */
  mode: 'const' | 'runtime';
  /** capacité de colonnes du module (bucket) — dimensionne la mémoire ET le layout des colonnes. */
  capacity: number;
  /** plafond de validation de la cible (§3.2.7) — n'entre dans aucun octet calculé, mais
   * conditionne l'ACCEPTATION : un artefact accepté sous nMax serveur peut ne pas exister
   * sous nMax navigateur ; la clé les sépare. */
  nMax: number;
}

/** préimage CANONIQUE de la clé de cache — champs auto-descriptifs `|`-séparés, injective
 * (les 7 champs fixes ne contiennent jamais `|` ; programId, dernier, peut). C'est LE format
 * que les tests de verrou épinglent champ par champ. */
export function toolchainCachePreimage(k: CacheKeyParts): string {
  if (!Number.isInteger(k.capacity) || k.capacity <= 0) throw new Error(`toolchainCachePreimage : capacity entière > 0 attendue (${k.capacity})`);
  if (!Number.isInteger(k.nMax) || k.nMax <= 0) throw new Error(`toolchainCachePreimage : nMax entier > 0 attendu (${k.nMax})`);
  return `fluxc:${FLUXC_VERSION}|binaryen:${BINARYEN_PIN}|detmath:${DETMATH_ID}|features:${FEATURESET}|mode:${k.mode}|cap:${k.capacity}|nmax:${k.nMax}|prog:${k.programId}`;
}

/** L2 TOOLCHAIN-KEY : LA fonction canonique de clé de cache d'artefacts compilés —
 * sha-256 de la préimage. OBLIGATOIRE pour tout cache qui survit au process (IDB,
 * URLs de packs) ; un cache in-process d'instances peut s'en passer SEULEMENT si sa
 * durée de vie est bornée par le process (la toolchain y est invariante). */
export async function toolchainCacheKey(k: CacheKeyParts): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(toolchainCachePreimage(k)));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
