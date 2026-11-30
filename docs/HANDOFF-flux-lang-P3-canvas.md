# HANDOFF — flux-lang **P3 (Canvas)** kickoff

> Charge-moi dans une session FRAÎCHE avec le prompt du §7. Ce doc + la mémoire `m0trading-flux-program.md`
> = tout le contexte pour démarrer flux-lang P3. Écrit le 2026-07-15, correctifs scellés à `d692059e8` (le présent handoff = commit directement au-dessus).

## 0. TL;DR
Le **cœur du langage flux est livré et byte-vert** (compilateur + backend + features). La prochaine phase
roadmap (§12) est **P3 — Canvas** : le plan PRÉSENTATION (statements CANVAS/UI/TOOL/REPR) **parse** aujourd'hui
mais ne s'exécute pas. P3 l'**abaisse vers un plan draw** (scène retenue + signaux + events→actions +
WAAPI/instancing + sanitizer host + typage complet). NE PAS commencer à coder avant d'avoir cadré un plan.

## 1. Invariants de session (mandat owner — NON négociables)
- **Repo** `<worktree>/m0trading` · **branche** `deque-extrema` (≡ `wyckoff-game-draft`) · **tip** = correctifs `d692059e8` + le présent commit handoff ·
  origin `<historic remote>`.
- ⚠ **NE JAMAIS pousser le tag jumeau `p211-preintegration`** (`7f74d077e`). Push EXPLICITE des branches, jamais `--tags`.
- **Mandat** : MAX qualité + perf (« chaque ns compte ») · **PROUVER chaque gain au micro-bench AVANT d'implémenter** ·
  **NE PAS complexifier sans justification mesurée** · **gates COMPLETS à chaque étape** · push **rebase-aware** ·
  **2-streak** (2 passes adverses both-CLEAN consécutives) AVANT tout sceau · mémoire mise à jour à chaque étape.
- **Commits** : `git commit -F <fichier>` (**JAMAIS `-m`**), trailer `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.
- **Gates** : `npm run test:flux` (suite flux, ~1067/0) · `npm run typecheck` (tsc 0) · `npm run check` (full :
  typecheck + lints layers/purity/det-math/timing + test:unit) · `npm run build:flux-parser` (RÉGÉNÈRE le parser —
  OBLIGATOIRE avec toute édition de `flux.grammar`, + mettre à jour les **3 pins de hash** dans `parser.test.mjs`
  DANS LE MÊME diff, §4.5).
- **Sync multi-ref** : après un commit scellé sur `deque-extrema`, fast-forward `wyckoff-game-draft` au même tip,
  push les DEUX branches.
- ⚠ **TRUNK HOT** : un workstream **DP4 display** concurrent vit sur le trunk (disjoint) — **rebase avant push**.

## 2. État du programme flux-lang (établi cette session, code+commits, pas de mémoire)
**LIVRÉ (vert, byte-identique 3 moteurs I6/I7)** : compilateur `parse/ast/infer/kinds/dag/interp/interp-live/wasm/
wasm-run/opt(T1)/cost/limits/present` + backend (codegen O4b/déroulage É-U/fusion cmp P2.11, optimiseur M0→M3,
runtime P3-datapath zéro-alloc, flotte MW node+browser, pack open/closed) + **84 kernels** + kinds L1-L6 +
grammaire C1-C35 (0-conflit) + features **asof/decimal(plan-const)/color/asset-statique/vec**. Gate `test:flux 1067/0`.
**RESTE (roadmap §12)** : **P2 Éditeur** (non bâti) · **P3 Canvas (CE DOC)** · **P4 Transitions** · **P5 Représentations**
(= sprint S3, non commencé) · **P6 Doc** · les **streaks de certif 3-CLEAN de `flux-analyse-completion`** (6 zones à
0-2/3) · le **ledger déféré/v2** (bloc `test` post-v1, registre modules public, marketplace, backtest P7, decimal-runtime,
units/i18n/text/screener/orderflow design-seul, Map/Set/Deque/Tree, row-poly, metric kind, optimiseur T2/T3).
⚠ Les docs `DESIGN-flux-wasm-opt-catalog*.md` (10 juil) sont **PÉRIMÉS** (listent comme « restant » du code déjà livré).

## 3. Ce qui vient d'être scellé cette session (contexte immédiat)
- **Bench final #13** : pentes const-scan VALIDÉES (re-run O0 `flux-cost-bench`, drifts <3.5 % ou conservateurs,
  table O0 INTACTE). Scellé `6f1f9b96b`. Doc : BENCH §8.6 pt 4 + en-tête `cost.ts`.
- **`test` réservé (§4.1.1)** : hard `kw<"test">` (@specialize) — le lexer bloque le mot PARTOUT ; **aucune production
  de bloc figée** (ship-only, §4.6.4) ; stub `ReservedStmt { kw<"test"> }` → `ErrorStmt` + diagnostic clair (parse.ts
  `reason`). Validé 2-streak (0 fuite / 65 positions, exact-word, 0-conflit, artefact byte-identique). Test de non-régression
  ajouté. Scellé `45ffbe9bc` (feat test-reservation).
- **Note [ErrLen]** : inatteignable PAR DESIGN (subsumé par l'élargissement de capacité §193 ; 0 hit code) — documenté
  as-built `HANDOFF-flux-P1-asbuilt.md`, PAS une feature manquante.
- **Doc S5** : corrigé (`SPRINT` : hash pré-rebase périmés → réels ancêtres de HEAD ; « PAS mergé » → **mergé + supersédé**).
- **Polish futur optionnel** (INFO de revue, non-bloquant) : le message « mot réservé » n'apparaît qu'en TÊTE d'énoncé ;
  les autres positions donnent une erreur Lezer générique. Uniformiser = enrichir `parse.ts` (bas ROI ; ne pas complexifier
  sans demande explicite).

## 4. P3 — CANVAS (la phase à démarrer)
### 4.1 Ce que c'est (roadmap §12)
« scène retenue + signaux + events→actions + WAAPI/instancing ». Dépend de P1 (livré).
### 4.2 État AS-BUILT (VÉRIFIÉ dans le code — ne pas re-supposer)
- Les statements **CANVAS/UI/APP/TOOL/REPR PARSENT** (grammaire complète : `OnStmt`, `PrimStmt`/`ShapePrim`/`ContentPrim`,
  `SpawnStmt`, `TweenStmt`, `SetStmt`, `EffectStmt`, `GroupStmt`, `MorphStmt`/`FocusStmt`/`ReplayStmt`, `scene`/`SceneLit`,
  `uiChild`/`WhenChild`, `ReprStmt`/`ToolStmt`) mais produisent **ZÉRO nœud compute** : `dag.ts:23` verbatim
  « PLAN PRÉSENTATION : les statements CANVAS/UI/APP/TOOL/REPR ne produisent AUCUN nœud compute (pare-feu §3.2.5 —
  **P3 les abaisse vers le plan draw**) ; comptés » ; `dag.ts:192` `presentationStmts`.
- Leurs expressions embarquées sont **typées PERMISSIVEMENT** (`HANDOFF-flux-P1-asbuilt.md` : « full plane checking = P3 »).
### 4.3 Scope de P3 (ce que la phase livre)
1. **Abaisser** le plan présentation vers un **plan draw** / modèle de **scène retenue**.
2. **Scène retenue** : `[SceneLit]` → kind `ui` (§185) — la scène comme VALEUR, consommée par le rendu hôte
   (slot `overlay:` de `chartView`, **canal sanctionné CANVAS→pane**).
3. **Signaux + events→actions** : `on click`/`on hover`/`on drag`/`on enter`… (§5) → actions.
4. **Rendu WAAPI / instancing** (backend d'animation/draw ; cf. `DESIGN-multi-instance-indicators.md`).
5. **Sanitizer canvas** (§26, LOAD-BEARING) : primitives **rendues par l'hôte** (enum host-allowlisté).
6. **Typage COMPLET du plan canvas** (remplace le typage permissif actuel).
### 4.4 Le PARE-FEU (§3.2.5) — load-bearing
CANVAS = PRÉSENTATION pure : peut LIRE les sorties d'analyse + signaux de présentation (`screen`/`hover`/`rand`/`now`
autorisés ICI, contrairement à l'ANALYSE) mais **n'écrit JAMAIS l'analyse**. `[ErrFirewall]` le garde. Une scène ne
lit jamais « 3D actif ? » ni n'écrit l'analyse (§185).
### 4.5 Docs de design à lire
- `DESIGN-flux-lang.md` : **§55** (table des plans) · **§185** (SceneLit/scène-valeur) · **§257** (placement/style/guides
  du plot) · **§5** (canvas `on click`/`on hover`) · **§26** (sanitizer P3) · §203 (lag/offset = présentation).
- `DESIGN-flux-display.md` · `DESIGN-display.md` · `GUIDE-flux-display.md` (couche display).
- `PLAN-chart-render-factory.md` (fabrique de rendu) · `DESIGN-multi-instance-indicators.md` (instancing).
- `HANDOFF-dp4-display.md` (**workstream DP4 vivant** — coordonner, disjoint).
### 4.6 Dépendances & phases liées
- Couche display `src/flux/display/*.ts` + engine-core · DAG IR (livré). Coordonner avec **DP4** (disjoint, trunk).
- **P4 Transitions** (dépend de P3) : `DESIGN-asset-transition-reflow.md`. **P5 Représentations** (Heikin-Ashi/Renko/**P&F**) :
  `DESIGN-price-representations.md` + `HANDOFF-price-representations.md` (= sprint S3, non commencé).

## 5. Watch-outs
- **Grammaire FIGÉE §4.1 (C1-C35)** : ne pas rouvrir sans sign-off owner. Toute édition `flux.grammar` ⇒ `build:flux-parser`
  + MAJ des **3 pins** `parser.test.mjs` dans le même diff (§4.5). Le pattern `test`/§4.1.1 de cette session en est l'exemple.
- **Mémoire** : `<local agent archive>` (détail) + `MEMORY.md` (index) — MAJ à chaque étape.
- **DP4 display HOT** sur le trunk — rebase avant push. **Tag jumeau** `p211` — jamais poussé.
- Docs opt-catalog `*.md` (10 juil) **périmés** — vérité de statut = le code + `DESIGN-flux-zero-alloc-datapath.md` + `DESIGN-flux-simd-kernels.md`.

## 6. Carte des fichiers
- **Compilateur** : `src/flux/lang/{parse,ast,infer,kinds,dag,interp,interp-live,wasm,wasm-run,opt,cost,limits,present}.ts` + `grammar/{flux.grammar,tokens.ts,flux-parser.js,flux-parser.terms.js}`.
- **Display** : `src/flux/display/*.ts` (dont `indicator.ts`). **Pack** : `src/flux/pack/*.ts`. **MW** : `src/flux/lang/{scheduler,pool,workers,mw-core,mw-worker,mw-fleet-browser,mw-worker-browser}.ts`.
- **Tests** : `src/flux/lang/*.test.mjs`, `src/flux/display/*.test.mjs`, `src/flux/pack/*.test.mjs`.
- **Bench** : `scripts/{flux-final-bench,flux-cost-bench,flux-anchor-probe}.mjs`. Rapport : `docs/BENCH-flux-instruments-baseline.md`.

## 6bis. ÉTAT T4 SCELLÉE — as-built 2026-07-16 (ce bloc SUPERSÈDE l'as-built T3, conservé en Annexe B)

**T4 = les ÉVÉNEMENTS canvas complets** (T4.a hit-testing+dispatch · T4.b actions/pools/self ·
T4.c signaux+invalidation sélective §7.2 · T4.d e2e+clôture), sous-tranches 2-STREAK.
Chaînes : T4.a feat `482be440b` → blindage `48a140bcd` (sweep 573) → purges r1-r17 (19 rounds —
familles fermées une à une : jambes r4, colonnes per-instance r7-r8, mock conforme +
slots r9, charges de fire r10+r15, arithmétique SDF r11/r13/r14, ordre rotation r12,
termes de formule r16, garde rot=1 r17) → BLINDAGE HORS-SWEEP `49b1353bd` (batterie
617 générée [classes des reviewers], 1 trou pinné [hitDrawInstance asymétrique],
classes 19-20 posées, 2 inventaires exhaustifs) → **SCEAU rounds 18+19 A-CLEAN ×2 +
B-CLÔTURE @ 49b1353bd** (consigné `bd40664f9` ; cadence B rulée owner : par-round
jusqu à r15, clôture unique ensuite).
T4.b feat `cb4d1013e` → blindage `2327510f0` (sweep 625) → purges `6974e6ba2`/`a36ad8f8b`/
`6e8e19b89` → **SCEAU 2-STREAK r4+r5 @ 6e8e19b89** (consigné `f565325cc`, 7 INFO).
T4.c feat `95f5a42de` → blindage `a1d75f230` (catalogue IV ×8) → purges r1-r6
(`8a6b52bea` fix prod per-row · `1a7a835ff` IV-15 fold · `a720e9822` chaîne groupes ·
`907d0b027` C11 réfutée→IV-17 · `d186016c7` :259 route data · `cd2fce316` fix prod
per-niché) → **SCEAU rounds 7+8 CLEAN×CLEAN ×2 @ cd2fce316** (consigné `aa7956331` ;
règle des énumérations à 3 étages gravée : topologies → routes d espace → formes).
T4.d e2e `7592879ac` + BLINDAGE FINAL (fix LOG-pan rulé + needles IV ×2 + nettoyages).
Détail rounds/classes : `scratchpad/t4{a,b,c}-sweep/TRIAGE.md`. Catalogue mutants **210**
(SE ×16 · SA ×15 · IV ×10 — dont IV-fold-freeze + IV-comet-live du blindage T4.d) ;
réf **test:flux 1410 = 1404+6/0** (suites : scene-events 52 · actions 30 · IV 19 ·
pack 57 · mount 4 · overlay 6).

**As-built T4.a — picking + dispatch (`src/flux/display/scene-events.ts`).** SDF pick
VERBATIM-fs f64 (disc/annulus/roundbox iq/triangle circumradius pointe-haut/n-gon convexe
detCos-detSin ; sdCapsule) ; frontière `d ≤ 0 ∪ |d| ≤ sw/2`, invisible (fill.a=0 ∧
stroke.a=0 PER-INSTANCE) = non-pickable ; `pickScene` painter's INVERSÉ (dernier draw,
dernière instance), op<0 (voile) ne picke JAMAIS ; vue u32 hissée PAR DRAW + rejet
grossier par norme (bench : HIT 6,2 µs · MISS full-scan 10,1 µs/801 inst · steady 7,6 µs ·
immobile 28 ns — optim spatiale non justifiée). Identité `SceneDrawId {op,row,ib[]}` aux
9 sites d'émission du pack (invariant `ib.length===count`, octets GPU inchangés) ; identité
HOVER logique = (op,row,bar). Machine 7 verbes gelés (grammaire) : click=tap<4px pane-wide
(TAP_PX=4 partagé pan-zoom) · hover=changement d'instance vers non-null · enter/exit=pane
(bords NETS par frame : prevInside vs inside, flick silencieux ; cancel≡leave) · move
coalescé · drag=claim ssi déclaré∧down-sur-instance (capture-phase + window-follow, patron
pan-zoom) · wheel observationnel passif ; ordre d'émission ÉPINGLÉ enter→exit→hover→move→
drag→discrets ; les discrets portent LEURS charges (jamais le pointeur courant).
`wireSceneInput` pur (0-listener au dispose) ; couture mount : toLocal px CSS logiques
sans ÷DPR, processInput(ts rAF) avant render.

**As-built T4.b — actions/pools/self (`scene-events.ts` runtime + threading pack).**
Record self v1 FIGÉ U7/U8 = {opacity,x,y,glow}, PORTÉE SCÈNE (store) + GRAINES
par-instance au spawn (served[row] — chaque rang porte SA graine ; graine = pointeur si
dedans, sinon store, y compris ≠0) ; set/tween = settle IMMÉDIAT + trace 4 slots
(interpolation=T5) ; pools rings pré-alloués cap≤256 (forcé au VALIDATEUR),
drop-NOUVEAU+diag ancien-intact (ruling owner) ; latch {a:'nodes'} singleton budget-exact,
réarmable, persistant, ib re-gelé au re-fire post-avance ; effets ring 16, flash = voile
0,25×amp op−1 NON-pickable pane-wide ; TTL wall INJECTÉ (rAF ts) + barres au dataChanged,
frontières exactes ≥ ; cond 0/na→≠0 (base-sans-fire, na≡0, re-arme au retour) ;
every-bars rattrapage PAR PÉRIODE ; every-ms exact/approx ; rate = accumulateur
FRACTIONNAIRE armé, suit le POINTEUR VIVANT dedans, retombe au store dehors ; ambient
une-fois TOUJOURS au store ; evalActionPV TOTAL (feed@lastBar, na s'abstient) ;
`ephemeralOps` = exclusion TRANSITIVE du pack statique (LE gap T3 fermé) ; hover
per-instance = PAR-BARRE pour per-barre (patron tooltip `when hover` — anti poule-œuf) /
par-nœud statique ; presStale TOUJOURS drainé. Syntaxe validée pipeline réel :
`on click -> spawn dot {…}` · `flash { color: up; over: 900ms }` · `when` POSTFIX.

**As-built T4.c — invalidation sélective (`scene-pack.ts`/`scene-overlay.ts`/`draw-list.ts`).**
`stateDeps` au compile PAR NŒUD (hover/selfFields AU CHAMP/alphaOnly ; héritage conteneur
= jamais-routable) ; route ALPHA uniform-only (alphaOnly ⇔ opacity=self.opacity NUE sans
autre lecture self — l'opacité passe par d.alpha du draw ≡ premult, 0 repack au set,
re-évaluée PER-DRAW d.row) ; jambe FOLD (non-alphaOnly) : opacité foldée aux couleurs
= opacityOf(row) × fx.opacity — le RANG × le GROUPE (per-instance éphémères, per de
repeat ; fix r1+pin r2 IV-14/IV-15) ; invalidation par SCOPE granulaire
(consumeDirtyScope ∩ stateDeps → packScene onlyOps ; op −1 = pseudo-op fx, s'aplatit
DERNIER même sous repack partiel) ; CLÉS STABLES `flux:{op}:{row}:{seq}` (+ `fluxV:`
verts mesh — toggle = insertion sans shift), fraîcheur PAR-OP ; needsFrames (TTL
wall/effet/rate/every-ms — repos = 0 rAF, l'expiry du flash se peint SEUL) ; per
NICHÉ sous mod/neg en data-space = reclassé PX (r6 : coordData n'unwrap que le
top-level, contrat packer fail-closed — IV-18). Bench :
steady 0,3 µs · alpha-route 19,1 µs 0-repack · hover-transition 276,8 µs (le SEUL nœud
hover-dep per-barre 600 inst — l'auteur paie SA fenêtre, packedOps ≈ 1 op/pack).

**As-built T4.d — e2e scindé + arbitrage rendu.** DÉCOUVERTE (sonde
`scratchpad/t4d-headed-probe.mjs`) : AUCUN bug de rendu — dot flux VISIBLE headed en mode
SVG pur ET sous le flip GPU (canvas chandelles z4 composite TRANSPARENT au-dessus du flux
z3) ; l'invisibilité = angle mort headless CONNU (config B5, SwiftShader — chandelles
incluses). ⇒ `tests/gpu-oracle/flux-scene.spec.mjs` (HEADED, double opt-in GPU_ORACLE=1 +
chromium-headed-gpu, `npm run test:flux-e2e`) : voile de la COULEUR déclarée (signature
RGB du teal up=0x21a685 — arithmétique de blend documentée, discrimine down/neutral/
accent) + expiry needsFrames + éphémère persistant · hover→glow (crop discriminé du
crosshair) + exit → pane BYTE-EXACT · coexistence flip GPU pinnée. Discipline : clip PANE
obligatoire (le chrome anime — pleine-page ne se stabilise jamais), double-capture
byte-compare (patron aa-vs-svg), souris re-parquée avant égalité.
`tests/flux-scene-events.spec.mjs` (headless-safe, chromium-desktop+mobile) : mount +
tournée des verbes zéro-pageerror · pan JAMAIS volé sans `on drag` (drag vers la DROITE —
la vue initiale colle au bord droit, gauche = clampé no-op, sondé
`scratchpad/pan-probe.mjs`) ET claimé avec `on drag`+down-sur-instance (MÊME geste,
viewStart/viewEnd gelés). **ARBITRAGE CONSIGNÉ (zéro code — scene-mount = T3 scellé)** :
flip GPU ⇒ l'encre chandelles peint AU-DESSUS des décorations flux (z3<z4) ; mode SVG ⇒
l'inverse. Incohérence bénigne v1 ; raffinement (z5 + masquage vrai-3D) = backlog
présentation ci-dessous. **FIX LOG-PAN (ruling owner, blindage T4.d)** : viewEq ne
compare pas yProject et viewFrom gelait sy/ty=1/0 en log ⇒ le pan/zoom VERTICAL en
log ne repackait pas (marques à y périmé — trouvé r7 T4.c, pré-existant T3.c). Fix :
en log, sy/ty (INERTES au vp — packer tout-px P11) portent le FINGERPRINT
priceMax/priceMin que viewEq compare déjà ; pins V3 (amendé) + V4 scene-mount.test.

**PARE-FEU §3.2.5 — INTACT, re-vérifié à CHAQUE round** : l'input = PRÉSENTATION pure ;
le runtime lit scene/draws/view en LECTURE SEULE, n'écrit jamais colonnes/feeds/Model ;
imports type-only + SPAWN_POOL_CAP + det-math (preuve structurelle round A r5 T4.b :
zéro mutation, zéro repaint/invalidate, zéro réassignation scene/draws).

**REGISTRE DES DIFFÉRÉS → ÉTAPES (T4.d — consolidé, chaque item a UN propriétaire) :**
- **T5** (WAAPI/compositeur) : interpolation des tween (trace 4 slots POSÉE, settle v1) ;
  cibles d'effet au-delà du voile global ; bounce/pulse/shake ; ANIMER la strate-b ;
  VIDÉO ZÉRO-COPIE (directive owner, brief V5 : importExternalTexture + sceneTexExt +
  rVFC + fallback ImageDecoder).
- **T6-runtime** : batching des éphémères (1 draw/instance v1 — consigné DESIGN §4) ;
  mise en vigueur runtime des budgets pools/events ; charge/evict atlas ; politique
  assets/vidéo. (T6-LANG = session parallèle : allowlists/clé-profonde/strings/budgets
  déclaratifs + resserrage/diag pools.prim — gaps T4.c r3+r4 : prim=DESCENDANT
  accepté-mais-mort [tripwire IV-16] ET prim=CONTENEUR à per débordé cap>len = rendu
  clampé silencieux [IV-17] — couvrir les DEUX topologies ou lier cap ≤ per.len.)
- **T7** : typage self/gens ; multi-échelle Y §4.5 ; ratifier nesting-at + xfPoint
  imbriqué ; limitation group-per-row (T3 — groupFx gèle les `per` de groupe
  [opacity/rotate/scale] à row 0, adjugée C10 au r3 T4.c ; pin IV-group-per-freeze à
  la ratification) ; clamp/typage du n fractionnaire des n-gons (pick arrondit, le fs
  non — INFO r8 T4.a).
- **Backlog présentation** : z-ordre flux vs chandelles GPU (z5 + masquage vrai-3D) —
  l'arbitrage T4.d ci-dessus.
- **Backlog bench-first** (T3, inchangé) : optim colonne du pack ; re-serve data-space
  sous pan ; kerning inter-clusters par-cluster.
- **Candidats sans propriétaire** (zèle interdit sans consommateur/ruling) : SA-A28
  (nFires — si un consommateur naît) ; liaison gestes→tools §10 (post-P3, roadmap §12).
- **Post-T3 (session principale ~/m0trading)** : flake 1/21 ; O1 `assetKeys`.

## 6ter. ÉTAT T6-LANG SCELLÉE — as-built 2026-07-16 (sanitizer STATIQUE ; T6-runtime reste bloqué par T4)

**Chaîne de la tranche : `8fd24a7cf`+`6c79d09e9` (T6.a) → `fff6ee56c` (T6.b) → `6a6774e22`
(T6.c blindage) → purges du 2-streak `80d84c050` (finding B do-list) + `dd6031d41` (finding
A positions statiques) + `f80ea69d9` (finding A-r2 isLast)** — la moitié STATIQUE du
sanitizer §26/display §10.1, rulings owner 2026-07-16 (AskUserQuestion ×6 : découpage a/b/c
GO ; fmt.p2 FERMÉ ; 1 sceau global ; strings SOTA ; purge A « tout ce qui est possible
maintenant » + liste rivée partagée).

### Catalogues SOURCE UNIQUE (anti-dérive par construction)
- `ast.ts` : `SCENE_EVENT_NAMES` (hover/click/drag/enter/exit/move/wheel),
  `SCENE_EFFECT_NAMES` (flash/bounce/pulse/shake) — vocabulaire GRAMMAIRE exporté d'ast
  (canvas importe ast : la direction inverse est un cycle).
- `canvas.ts` : `COLOR_TOKENS` (up/down/neutral — déplacé de draw.ts), `SCREEN_FIELDS` (8),
  `SELF_FIELDS` (opacity/x/y/glow), `SCENE_TOKEN_NAMES` (= COLOR ∪ WAVE ∪ EASE ∪ BLEND),
  `SCENE_GEN_NAMES` (= CANVAS_BUILTIN_NAMES ∪ EASE_NAMES [eases APPLIQUÉS] ∪ hover/isLast/
  tween), `SCENE_FMT_NAMES` (num/price/pct/time/cat = catalogue evalFmt),
  `planStrViolation()` (politique strings — voir plus bas), **`SCENE_STATIC_PROPS` +
  `pvHasPerBarLeaf()` (purge A — positions statiques du pack, voir plus bas)**.
- `infer.ts` : records hôtes self/screen DÉRIVÉS des listes canvas (zéro doublon littéral).
- Copies indépendantes RIVÉES par pins : scalarAt×SCREEN_FIELDS (P16i-b, 8 valeurs px
  exactes), evalFmt×SCENE_FMT_NAMES (M7 anti-dérive, 5 rendus exacts).

### Validateur (`validateScenePlanShape` — la frontière NON FIABLE)
- **8 allowlists** : token.t / screen.f / self.f / gen.g / fmt.f / host.name / effect.fx /
  paths tween-set (`self.<f>` exact — SELF_PATH_SET).
- **Clés de props CLOSES par le modèle du tag** (note T2 #1 SOLDÉE) : propsForPrim(t) /
  GROUP_PROPS / EFFECT_PROPS — tables null-proto ⇒ `__proto__`/`constructor`/`prototype`
  n'existent JAMAIS comme clés légales (trio pinné, own-key via JSON.parse).
- **Règle POSITIONNELLE (purge A — finding HIGH r1, préexistant T2/T3 exhumé au 2-streak)** :
  le packer évalue certaines positions à i=-1 (fx conteneur groupFx scene-pack:272-276 ;
  opacity hissée :320 ; styles/tailles/ancre des cases backdrop :420, path :473-495,
  sparkline :522-539, text :569-570) — une feuille per-barre y jetait « col/bar/isLast en
  contexte statique » AU PAINT (overlay mort, packScene sans try/catch scene-overlay:82).
  Fermé des DEUX côtés par la table partagée `SCENE_STATIC_PROPS` (group/repeat :
  at/opacity/rotate/scale ; backdrop : color/fill/opacity ; path : color/fill/opacity/
  rotate/stroke/width ; sparkline : at/color/h/opacity/stroke/w/width ; text :
  color/fill/opacity/size ; toute autre prim : opacity) × le prédicat UNIQUE
  `pvHasPerBarLeaf` — miroir EXACT de drawPVPerBar (draw-list:361, la vérité DrawPV) :
  **TROIS feuilles per-barre : feed (col), bar, et gen-isLast** (bar.isLast, émis
  draw.ts:1014 seulement, résolu {r:'isLast'} qui jette à i<0 comme col/bar — la 3e
  feuille est le finding A-r2 HIGH du round 2 : le prédicat initial ne portait que
  feed/bar) ; anchor/neg/mod/pair/coord/gen/fmt/per descendent ; lastBar/screen/self/
  per-const = statiques-sûrs. Le validateur rejette APRÈS pv() (arbre shape-validé,
  profondeur déjà bornée — composition prouvée à la borne exacte 32/33, A-r4) ; `repeat`
  forgé fermé aussi (le producteur n'émet jamais de props de repeat — silent-drop
  as-built consigné T7 — mais groupFx lit TOUT parent). L'asymétrie path.at (lu à i,
  per-barre-légal) ↔ sparkline.at (lu à -1, statique) est réelle et encodée.
- **Resserrages producteur-exacts** : `count` seulement sur repeat ; `parent` = conteneur
  (group/repeat — les prims sont des feuilles) ; **per EXACT** (rangées ≥ 2 ET vals.length
  ≡ Π counts du chemin — miroir dataBoundary : émission ssi > 1 rangée non-collapsée).
- **Budgets RE-COMPTÉS** (miroir exact de finish() : ops = nœuds+pools, instances =
  Σ prims×Πcounts + Σ pools (cap−1)) — LE trou est mort : un claim menteur sous-déclarant
  (amplification 4096² par repeats imbriqués) forge désormais.
- **Strings closed-neutral** (note T2 #2 SOLDÉE — `planStrViolation`, 1 passe, ZÉRO
  transformation : la frontière valide, ne réécrit jamais) : cap 256 (MAX_PLAN_STR_LEN) ;
  contrôles C0/C1 interdits (\n compris — v1 single-line) ; contrôles BIDI explicites
  interdits (trojan-source, liste rustc — le RTL NATUREL passe, ZWJ/emoji admis) ;
  surrogates isolés interdits (UTF-16 mal formé ⇒ encode∘decode ≠ id, canonicité JCS).
  PAS de NFC (transformation — si l'i18n l'exige, règle PRODUCTEUR future). Couvre les
  motifs fmt.time (str-PV args, zéro code dédié). labelPolicy:'neutral' n'anonymise
  toujours PAS (by-design ratifié — feeds par index, strings = contenu rendu).
- **Caps de cardinaux** (limits.ts T6) : MAX_SCENE_EVENTS 64, MAX_SCENE_POOLS 16 (= la
  borne implicite gravée : 16×256 ≡ MAX_SCENE_INSTANCES), MAX_SCENE_AMBIENT 16,
  MAX_EVENT_ACTIONS 16 — le cap pools attrape le claim MENTEUR (le chemin honnête est
  déjà tué par le cap d'instances).

### Producteur (miroirs — mêmes lois, diags de LANGAGE propres)
- `fmt.<f>` hors catalogue = diag **ErrArg** early-return (« noms ouverts » as-built T3.a
  REFERMÉ — l'arg refusé n'alloue AUCUNE colonne) ;
- littéral String hostile = diag **ErrArg** (même prédicat planStrViolation) ;
- **positions statiques du pack = unsup PROPRE (purge A)** : `staticPosPV` (helper unique
  aux 2 sites d'attache primNode/groupNode) consulte la MÊME table × le MÊME prédicat —
  le PV refusé devient NA_PV (JAMAIS émettre le per-barre : l'auto-check porte le même
  prédicat, on retomberait en ErrTotal — la classe exacte du finding B). Doctrine
  « limite moteur v1 = unsup propre, jamais un crash » ; per-barre à ces positions =
  capacité per-instance T5/T6-runtime. content/key/when ne passent PAS par staticPosPV,
  CORRECTEMENT (content lu à i ; key jamais lu par le packer ; when couvert par la
  dérivation perBar draw-list:435) — prouvé r3/r4.
- finish() : **ErrSceneBudget** nets pour events/ambient/**do** (65 `on` = erreur de
  langage, jamais l'auto-check). **La garde do-list avait été retirée en T6.c sur une
  prémisse FAUSSE (« le tag 'block' n'a pas de production ») — RÉFUTÉE au round 1 du
  2-streak (finding B, MED) : `action { statement | Block }` (flux.grammar:106/112) émet
  1 do-action PAR item du bloc au lowering On ⇒ `on click -> { 17× set }` (LÉGAL)
  avortait en ErrTotal auto-check. Réintégrée à l'IDENTIQUE de T6.b (`80d84c050`, diff
  vide prouvé B-r2), pin on-bloc 16/17 ; les binds du bloc n'émettent pas d'action et ne
  comptent pas (A-r2).** Guard pools PROUVÉ mort côté producteur (17 pools ⇒ 4352 > 4096,
  le diag instances tire toujours avant — borne exacte re-prouvée A-r2), retiré avec
  argument en commentaire — LUI tient.
- evalFmt : `default` → 'na' mort-visible (TOTALE, jamais un throw — plus le cat-neutre
  T2 qui maquillait l'inconnu en valeur) ; bras screen-inconnu de scalarAt inatteignable
  post-validateur (reste total, commentaire à jour).

### FLIPS de corpus (tous ratifiés — inventaire complet scratchpad/t6-sweep/TRIAGE.md)
T6.a-c : 1 golden scène re-scellé CHIRURGICALEMENT (fmt.p2 : d []→['ErrArg']) ;
draw-list-goldens −1 entrée (porteuse de diag, filtrée M13) ; r18 corrupteur LÉGALISÉ
(clés du modèle, vocabulaire des catalogues, per ≡ count, budgets re-comptés) + **18
forges T6 neuves** + okCases coordonnés ; helpers mkPlan (scene-pack/draw-list tests) →
formule miroir exact ; M6b/M10/M12 re-clés ; M6 fixture légalisée + pin DIRECT-encodeur
(U+0000 préservé — la politique vit à la frontière, jamais dans l'encodeur).
**Purge A : +3 goldens scène re-scellés (CRASHS LATENTS scellés par T2/T3 → unsup net :
l'aurore backdrop-mix + 2 opacity per-barre [dont la variante def]) ; draw-list-goldens
95→92 (les 3 mêmes srcs sortent du filtre 0-unsup de M13, 0 entrée commune modifiée) ;
fixtures : l'aurore pinne le NOUVEAU contrat (refus NA_PV + survie de la strate b —
fixpoint JCS des re-sceaux prouvé A-r4), la galerie §15 sort l'idiome vers le test
aurore, le témoin d'audit « hover homonyme » migre opacity→glow (même témoignage de
résolution), M6 size→glow.** Chaîne des comptes (re-dérivée B-r4) : test:flux 1439
(T6.a) → 1442 (T6.b) → 1443 (T6.c, tenu purge B) → 1444 (purge A) ; goldens scène 126
CONSTANTS avec 4 re-scellés au total ; draw-list-goldens 96 → 95 (T6.a) → 92 (purge A) ;
catalogue mutants 169 → 179 (T6.c) → 181 (purge A) → 182 (A-r2).

### Adjudications consignées
- **radius (rect)** : capacité packer SANS producteur (aucune grammaire/design) — PAS
  ajouté au modèle (zéro invention de surface) ; pin direct-packer conservé (P15c) ;
  réactivation = tranche grammaire+design+modèle.
- **props.key** : clé admise par le modèle (la table spec la contient ; le producteur
  l'extrait vers node.key) — ligne permissive documentée, PV inerte au paint.
- **Divergence pré-existante** : templateInstances (compile) compte un repeat SANS enfants
  × count ; finish()/validateur comptent les prims seules — direction fail-closed, gardée,
  pinnée en commentaire M8.
- **repeat props = SILENT-DROP as-built (découverte purge A, sonde P5)** : le lowering
  Repeat pousse `props: {}` et saute les items `tag:'prop'` — un `opacity:` dans un bloc
  repeat est ignoré sans diag (group l'honore, repeat non ; l'infer l'accepte). Divergence
  modèle⇄as-built consignée → **T7 (typage)** : honorer ou rejeter, jamais ignorer.
- **Object.assign(Object.create(null)) de SCENE_STATIC_PROPS = ceinture équivalente-
  prouvée (A-r4 M-NEW-3)** : un tag forgé est rejeté à la gate NODE_TAGS AVANT le lookup
  (2 seuls appelants, tags validés) — même classe que DG-guard4, défense en profondeur.
- **LEÇON MUTATE (gravée au corrupteur)** : le re-compte budgets SHADOWE les couches
  count-range/self-parent — le corrupteur épingle la RAISON du rejet (motif d'erreur),
  sinon leurs mutants survivent (ok=false via le budget).
- **LEÇON finding B (2-streak round 1)** : ne JAMAIS retirer une garde sur un argument
  de non-production grammaticale sans SONDER la grammaire au pipeline réel — la forme
  bloc `action { statement | Block }` existait bel et bien.
- **LEÇON harnais** : `npm run mutate` avale silencieusement les flags inconnus (un run
  est parti tronqué 15/181 exit 0) — TOUJOURS vérifier le SUMMARY final ; flags réels :
  `--changed[=REF]` et `--only=<id>`.

### Gates du sceau (tip `f80ea69d9`)
tsc 0 · test:flux **1444 = 1438+6/0** (sériel `--test-concurrency=1` ET parallèle ce
run ; flake parallèle pré-existant CONNU hors-hunks — registre « flake 1/21 » — sceller
en sériel) · oracle byte **663/0** BYTE-IDENTIQUE · goldens scène/draw-list byte-stables
hors flips ratifiés (126 dont 4 re-scellés ; 92) · **mutate FULL 182 = 181 KILLED +
DG-guard4 / 0 invalide, adéquation 100 %** (T6-* ×13 dont T6-static-pos-{valid,prod,
islast} ; DR-key-drop/DR-group-props re-ciblés au site staticPosPV) · sweep mécanique
T6.c (739 mutants, 94,3 % tués, 42 équivalents adjugés) · **2-STREAK global A×B Opus
(clones figés) : r1 DIRTY×DIRTY (2 findings RÉELS → purges 80d84c050+dd6031d41) →
relancé de zéro : r2 A DIRTY (isLast) × B CLEAN (→ f80ea69d9) → r3 CLEAN×CLEAN →
r4 CLEAN×CLEAN scellant (A : two-ended + 4 mutants vierges [3 tués + M-NEW-3 équivalent-
prouvé] + 5 angles vierges ; B : consignation r3 re-dérivée + chaîne des comptes +
gates complètes) — STREAK 2.**

### CE QUI RESTE — REGISTRE T6-RUNTIME (bloqué par T4 + brief V5 ; GARANTI par ruling
owner 2026-07-16 « assure-toi que tout le reste sera fait à T6 »)
1. **scalarAt/evalScalarRaw TOTAUX à i<0** (défense en profondeur packer — aujourd'hui le
   throw « col/bar/isLast en contexte statique » reste LA dernière ligne ; après
   T6-runtime : valeur neutre mort-visible, jamais un throw au paint).
2. **Réouverture per-barre POSITION PAR POSITION** (per-instance attributes au pack —
   opacity/couleur/taille per-barre de text/backdrop/path/sparkline + fx de conteneur ;
   design T5 ; à chaque position rouverte : retirer l'entrée de SCENE_STATIC_PROPS, le
   producteur/validateur suivent la table automatiquement).
3. Clamps de VALEURS au pack/overlay (NaN/±Inf/hors-bornes runtime) — **y compris la
   garde valeur-kind** (INFO A-r2/A-r3 : un résidu FORGÉ de mauvaise classe [token/str/
   fmt en slot scalaire, ex. path.rotate=token] passe le validateur de forme et jette
   « résidu non scalaire » à tout i, draw-list:588 — forgeage-seul [l'infer type au
   compile], pré-existant T3.a, « typage plein des args » = T7 gravé draw-list:181 ;
   asymétrie consciente : T6 a fermé le sous-cas PER-BARRE du même crash-surface, le
   sous-cas classe-valeur reste ouvert jusqu'à T7/T6-runtime ; défense amont :
   provenance pack T2.c).
4. Evict atlas + politique assets (dont vidéo — brief V5).
5. Mise en vigueur RUNTIME des budgets pools/events (les caps T6 sont déclaratifs +
   frontière ; le runtime T4.b les honore déjà pour spawn — compléter la boucle).
6. → T7 (typage) : repeat props silent-drop (honorer ou rejeter) ; `backdrop ... when
   per-barre` = quads empilés par barre (sémantique à trancher, pas un crash) ;
   gen-isLast en arg couleur (mix/rgb) = unsup v1 position-indépendant (INFO B-r3,
   fail-safe, record).

## 6quater. ÉTAT T5-CORE SCELLÉE — as-built 2026-07-17 (compositeur d'animation : contrat+extraction [T5.a] · transport GPU [T5.b] · couture overlay⇄pack⇄events [T5.c])

**Chaîne de la tranche (append-only, mono-auteur, 1 intercalation T7F docs-only
inoffensive `4a27f09a9`)** : `f4d07a112` (T5.a feat contrat/extraction) → `54b59cf43`
(T5.a blindage : sweep 613 mutants, 2 trous réels fermés [diagCodes-pins, noiseHash seed
doré]) → `7d0d2d53e` (T5.b feat transport GPU) → `5527636db` (purge T5.a r1 : det-math
inOutCubic) → `d643c60d6` (T5.c feat couture + 3 fixes-sonde [slotScale par tag, dataUnit
coord-source, spring K×(to−from)]) → `de1479a1e` (T5.c blindage T5C ×6) → `c651eb386`
(e2e RÉPARÉ [M-shell] + test compositeur headed + purge T5.b r1 [stagger géométrique au
pixel, garde animMeta]) → `5375c0941` (purge T5.c r3 : F1 needsFrames∪settlePending,
F2 priorité effets+compteur) → `3d50e3d28` (✅ T5.a SCELLÉE 2-STREAK, pin @y) →
`2c9c1f32f` (records annotations : throb 0,0955, u32 sature) → `03548fd46` (purge T5.b
r2-A : settle au TEMPS BRUT rawU, stagger inerte pre ; annexe easeOutBack LOCAL [l'import
EASE intro-reveal cassait le bundle e2e]) → `9b9fea366` (purge T5.c r3-A : alpha-fold à 1
+ admission par kind + conteneurs sans prog ; settle PER-RANGÉE à identité t0 +
réconciliation éphémère ; extinction lifecycle) → `09afee76c` (purge wave-4 : collision
targetRow drop+compté) → `f08e8392a` (docs §12 : plus-bas-slot-vivant) → `d595c732d`
(purge T5.b r5-A : rot RETIRÉ du mesh, KCH⇄VS miroir) → `817d04a54` (purge T5.c r6-A :
effet inst mono-barre = draw ENTIER non-gaté / multi-barres = drop+compté ; slots d'effet
filtrés par KCH ; **KCH hissé scene-anim = SOURCE UNIQUE**) → `c7bfd308b` (purge T5.c
r8-A : identité inst (op,row,BAR) au count==1 [l'effet ne saute plus au tick
when:isLast] ; le set impératif TUE le tween en vol) → `5559ea196` (purge T5.c r10-A :
freshOps s'UNIT au scope partiel — l'upload du settle-rebake ne se perd plus) →
`06faadfaa` (purge T5.c r12-A : marques settled DIFFÉRÉES en fin de boucle — plus
jamais une frame de tear fill/contour au settle d'un path) = **LE TIP SCELLÉ
`06faadfaa`** — ✅ T5.a SCELLÉE (r3+r4, consignée `3d50e3d28`) · ✅ T5.b SCELLÉE
(r6+r7 — r7 scellant : sync du settle prouvée AU FIL base_a+K ≡ base_b canal par
canal, pre(1)=1 exact, parité verbatim 81 pts ≤ 2,22e-16) · ✅ T5.c SCELLÉE
(r13+r14 — r14 : triples + sonde de vie 60 frames + chemin d'erreur RÉCUPÉRABLE).

### Le contrat (normatif : docs/DESIGN-flux-scene-anim.md — §0 rulings owner ×4+2)
- **Invariant** : « peint = packé(bake zéroé) + K·c(clock_i) » — deltas ADDITIFS
  per-draw en uniforms ; alpha MULTIPLICATIF (animA = clamp(K·c), couleurs foldées à 1
  en vol, le vec4 PREMULT ENTIER est scalé — jamais un halo) ; courbes NORMALISÉES
  (finies : c(u≤0)=0 et c(u≥1)=1 EXACTS = la loi du settle byte-exact ; transitoires
  bounce/pulse/shake/hold settlent à 0 = le repos EST le bake zéroé, jamais de re-bake).
- **Deux transports** : A) compositeur GPU — 3 slots uniform {sel,K,clock,stag} + animMeta
  {targetRow,mask}, courbes in-shader (ANIM_WGSL ≡ curveValue CPU, mêmes constantes,
  hash bit-à-bit), stagger clock_i = clock − stag·i via instance_index ; B) CPU borné —
  tween self via provider interpolé (from+(to−from)·ease(u)) + machinerie T4.c existante
  (route alpha / repack sélectif).
- **Vocabulaire (source unique scene-anim.ts §1)** : ANIM_CH ×8 (alpha0..segW7),
  ANIM_KIND ×12, ANIM_EASE (linear/smooth/inOutCubic/outBack + pre=15 pré-easé CPU),
  packSel = ease·256+kind·16+ch (f32-exact < 2^24, bijectif), **KCH admission
  canal→kernel** (shape{0-6} · seg{0,4,5,7} · tex{0,4,5,6} · mesh{0,4,5} — le VS de
  chaque kernel en est le MIROIR EXACT ; partagée pack [attachAnim gens] ⊕ overlay
  [writeFa16 effets]).
- **Extraction (T5.a, compile — patron stateDeps)** : P1..P4 de la racine de prop (K
  const, additif commute per-barre) ; coords par composante (x/y, dataUnit = l'espace de
  la COORD SOURCE → K×view.sx/sy SIGNÉ au render, zoom-correct sans repack) ; opacité
  STRICTE P1/P3 + KINDS sans départ authoré (ramp/throb/wave/noise/hold — sweep/tween/
  spring inexprimables en multiplicatif pur ⇒ repos compté, idiome k·ramp) ; CONTENEURS
  (group/repeat) : AUCUN prog (pas de transport — armé ≡ nu = genBase), temps compté ;
  stagger = spread/(count−1) clampé (nearest-wins, non-const compté).
- **Settle** : PER-RANGÉE à IDENTITÉ — settled = Map<genRef, Map<rangée, t0-au-settle>> ;
  seuil au TEMPS BRUT rawU ≥ 1+stag·(n−1) (stagger inerte pour pre) ; settle-rebake =
  packScene(onlyOps) au render suivant (genBase = la loi, pick exact) ; bake {v, rows}
  per-rangée (rangée settlée → genBase, les autres volent côté a) ; RÉCONCILIATION
  éphémère au wrapper (rangée morte OU re-née [bornMs ≠ t0] dé-settlée ⇒ REPLAY —
  respawn même tick, latch re-fire dirtyEph, compaction couverts) + filet t0 au render ;
  springs JAMAIS settlés (re-armables, from/to runtime re-visés au dataChanged).
- **Effets (résolution AU FIRE)** : flash→veil ; key→ops ; shake→pane ; hit→inst
  {op,row,bar} ; sinon→scène. **L'identité inst = (op, row, BAR) PARTOUT** (un draw
  count==1 vérifie ib[0] — l'effet reste rivé à l'instance CLIQUÉE, inerte si plus
  rendue [when:isLast + tick ne fait plus sauter le bounce]). Au render : priorité aux
  effets (slots 0..), débordement COMPTÉ ; collision inst inter-instances = drop+compté
  (plus-bas-slot-VIVANT gagne, le perdant différé revit si le gagnant expire) ; inst
  sur draw multi-instances-GPU-par-barre : MONO-barre = draw ENTIER non-gaté (contour/
  run d'UN BLOC, sync fill), MULTI-barres = drop+compté ; canal hors-kernel (pulse=half
  sur seg/tex/mesh) = slot LIBÉRÉ (scoping §4).
- **Lifecycle** : époque au 1er battement (processInput AVANT render, contrat T4.a) ;
  setPlan(null)/dispose = extinction COMPLÈTE (epoch/settled/springs/springFrom/
  settlePending/animLive) ; needsFrames = events ∪ animLive ∪ settlePending. Le `set`
  impératif TUE le tween en vol (autorité immédiate T4 — jamais un snap posthume).
  **Invalidation** : le drain settlePending et un scope PARTIEL la même frame
  s'UNISSENT dans freshOps (jamais un remplacement) ; les marques settled d'une frame
  sont COMMITÉES APRÈS la boucle des draws (les frères multi-draws écrivent tous leur
  slot clock≥1 à la frame du settle — sync, rebake à N+1) ; packScene AVANT
  settlePending.clear ⇒ un throw pendant le drain est RÉCUPÉRABLE.
- **Pick (ruling ② hybride)** : périodiques = repos packé ; tween self = état courant
  (le pack sert l'interpolé) ; finies GPU = départ en vol, EXACT au settle-rebake ;
  l'invisibilité pick se juge aux octets packés (opacité animée foldée 1 ⇒ pickable).

### Transport GPU (T5.b) — prouvé aux pixels
- U des 4 kernels : 160 o (matrix f0-15 · p0 · vp · anim[3] f24-35 stride 16 ZÉRO pad ·
  animMeta f36-39) ; renderer setAnim @24..39, push 24→40 floats (≤ block 256, GRATUIT
  au bench Dawn 54-55 µs vs 53 réf) ; scratch re-zéroé chaque draw (zéro héritage sale,
  ordre-indépendant) ; ⚠ `meta` = mot réservé WGSL (→ animMeta).
- DÉFAUT INERTE PROUVÉ : sel=0 ⇒ skip ; gpu-oracle 90 scènes byte-stables + scène
  `flux-scene-anim-flat` (horloges INJECTÉES : throb+translate, stagger 0,15 half,
  targetRow rangée-1, seg sin+hold, spring au pic analytique u*=0,2049) — 9 dérivations
  pixel indépendantes ≡ golden au fil des rounds. Golden = BOOTSTRAP seul (⚠ LEÇON :
  `--update` global re-enregistre LES 91).
- Parité WGSL⇄CPU : 12 kinds × 4 eases ≤ 2,2e-16 sur grille serrée ; noiseHash u32≡imul
  bit-à-bit (seed doré ^0x9e3779b9 — hash(0) non-dégénéré) ; fract(<0) parité ;
  u32(f32<0) SATURE (spec W3C) + garde animMeta.x<0 défensive-pure.

### Tests / mutants / gates (au tip scellé `06faadfaa`)
- Suites : scene-anim.test 24 (A courbes · B extraction B1-B10 · S pins sweep · C
  constantes) ; scene-anim-runtime.test 20 (AN-1..19 + AN-12b — matrices settle/spring/
  effets/lifecycle/path/invalidation ; mockRCopy pour les pins multi-draws [effScratch
  partagé, le renderer réel COPIE par draw]) ; scene-actions +SA-A6b (set tue le tween) ;
  +flips ratifiés draw.test/scene-pack.test (P14b/P15a producteur-vrai)/scene-actions
  (SA-A6 interpolé).
- Mutants : T5A ×12 · SC-T5B ×3 · T5C ×23 — catalogue **302**, tous killed, unicité
  find/target prouvée mécaniquement ; sémantiques (jamais un kill syntax-dégénéré).
- Gates : flux SÉRIEL **1670 = 1664+6/0** · gpu-oracle **91/91** · check:wgsl 27/18/14 ·
  det-math 88/0 · e2e **4/4 chromium-headed** (compositeur : throb peint sans input,
  settle stable, régimes coexistents) · npm run check COMPLET vert · oracle lang 663/0
  (7 fichiers lang 0-diff sur la tranche) · SNAP_LAYOUT_VER intact.
- Bench §9/§11 : extraction 21,9/19,2 µs/plan-64 ; steady ANIMÉ 600 inst = 1,2-1,7
  µs/frame CPU **packs≡1 (ZÉRO repack prouvé)** ; tween route-alpha 1,2-2,3 µs 0-repack ;
  cycle settle-rebake 105-110 µs one-shot ; boucle mono-barre pire cas 1,10 µs (200 seg
  × 3 effets) ; pack anim-free BYTE-IDENTIQUE cross-arbre.

### Revue (2-STREAK par sous-tranche, A code × B claims, Opus, clones figés)
- T5.a : 4 rounds → SCELLÉE `3d50e3d28` (r3+r4 CLEAN×CLEAN).
- T5.b : r1 (stagger pixel) → r2-A (pre-settle rawU) → r3-A (collision targetRow) →
  r4 CLEAN×CLEAN → r5-A (mesh-rot) → r6 CLEAN×CLEAN → **r7 scellant CLEAN = SCELLÉE
  2-STREAK (r6+r7 ; transport byte-identique entre les deux, les 3 deltas writeFa16
  audités du fil)** — 7 rounds.
- T5.c : r2→r3-A (alpha-bake + contamination settled + lifecycle — 2 HIGH+1 MEDIUM) →
  r4 CLEAN×CLEAN (supersédé cross) → r5 CLEAN×CLEAN (supersédé cross) → r6-A (inst
  path/text) → r7 CLEAN×CLEAN (B = clôture transversale : carte section→gate SANS
  orphelin) → r8-A SCELLANT DIRTY (bar-check count==1 + set-vs-tween) → r9 CLEAN×CLEAN
  → r10-A SCELLANT DIRTY (course freshOps) → r11 CLEAN×CLEAN → r12-A SCELLANT DIRTY
  (tear settle multi-draws) → r13 CLEAN×CLEAN → **r14 scellant CLEAN = SCELLÉE
  2-STREAK (r13+r14)** — 14 rounds, 4 scellants dont 3 ont mordu, 8 purges.
- LEÇON DE COUTURE : les findings des rounds 2→12 vivaient PRESQUE TOUS dans la couture
  partagée scene-overlay/scene-pack — d'abord trouvés par la lane OPPOSÉE (r2→r6), puis
  par les SCELLANTS successifs (r8/r10/r12 : chaque paire de mécanismes jamais exécutée
  ensemble). Les surfaces b/c sont poreuses par construction (writeFa16 = producteur du
  payload transport). Cadence amendée appliquée en fin de programme : B per-round tant
  qu'il mord, A-seul + B-clôture quand B durablement CLEAN.

### REGISTRE T5 → différés (source normative : design §12 — chaque item UN propriétaire)
`now()` vif · rand/pick flicker · K per-instance (amp: feed) · anim de `when` ·
per-jambe opacité · colorMix/paires de peinture (pick/spring/hold couleur) ·
stagger×pre (inertie consignée) · replay-on-appearance (when-toggle) · bare-pair
naissance · halo/glow kernel · texte-size anim = repack · rangées de repeat staggées
inter-rangs (époque partagée v1) · anim de prop de CONTENEUR (T6-runtime+) ·
sweep/tween/spring-sur-opacity (terme de base, T6-runtime) · rot animé path rempli
(rot-autour-ancre seg, T6-runtime) · effet inst multi-GPU-par-barre (match per-ib,
T6-runtime — l'offset fill/contour du path PER-BARRE rempli subsiste v1 : fill gaté,
contour drop+compté ; alternative drop-uniforme-op DIFFÉRÉE [pré-passe boucle chaude]) ·
canal d'effet hors-kernel (garde compile cible×kind, T6 validation) · overshoot
pré-easé (springCurve clampé [0,1] in-shader — outBack porte l'overshoot v1) ·
K<0 sur opacity (invisible-mais-pickable, clamp-sûr) · nuance pick hold-sur-opacity
(pickable post-fenêtre) · multi-cibles inst (masque per-instance/slots per-row —
identité riche du re-arm latch inclus) · prop target: riche (T7 typage) ·
paramétrer animBakeMap/animAlphaPvs (sortir du module-scope scene-pack — hypothèse
racine de la classe de flake, r13-A) ou isolation-processus CI.

### ERRATA (classe F-1 — records de messages, consignés, immuables)
- `7d0d2d53e` : « catalogue 273→276 » — réels **276→279** (delta +3 exact ; absolus
  périmés-par-rebase, base owner 264 corroborée).
- `3d50e3d28` : attendu terminal « 1658 » — réel **1657** (le jumeau @y = ASSERTION
  dans AN-3, +0 test ; auto-corrigé au commit 03548fd46).

### FLAKES connus (registre — ni sceau ni gate bloqués)
- **CLASSE cross-fichier {AN-12 ~1/20, AN-19 ~1/39} full-suite SÉRIEL** (caractérisée
  r7-A + r13-A T5.c) : signatures CONSTANTES (AN-12 : `10 !== 2` — rangée B « baken »
  au settle en plein vol ; AN-19 : seg.u.anim undefined à la frame du settle) ; 0/10 000
  in-process, 0/30 isolé, delta-indépendantes (grep : zéro Date.now/random/timer dans
  la couture), invariant prod PROUVÉ intact (états logiquement impossibles
  séquentiellement) ; ne frappent que sous charge multi-process. Hypothèse racine
  (r13-A) : état MODULE-SCOPE de scene-pack (animBakeMap/animAlphaPvs) = surface de
  pollution — directions au registre (paramétrer les maps / isolation-processus CI).
  Conduite : relancer UNE fois, consigner l'occurrence. DISTINCT du flake lang 1/21
  (ErrArg vs ErrTotal, Annexe A).
- `counters().animDropped` monotone (jamais reset) : f64, ~17 M jours avant
  MAX_SAFE_INTEGER — non-problème consigné.
## 6quinquies. ÉTAT LOT T7-FRONTIÈRE SCELLÉ — as-built 2026-07-17 (V0 crash-légaux + V1 classe-valeur + V2 repeat-trio)

Lot mené en WORKTREE ISOLÉ `~/m0trading-t7f` (branche `t7f-lot`, base `5527636db` = tip T5.a-purge-r1) — ordre owner : la session T5-core possède `~/m0trading`, ma lane n'y committe/teste plus. Protocole : 2-STREAK PAR VOLET (A code-adversarial × B claims, Opus, clones /tmp figés, chaque finding prouvé par repro exécuté).

### Invariants livrés (3 volets)
- **V0 (scellé `96de88b38`, sur origin)** : « les args de gen d'un plan v1 sont SCALAIRES » (+ fmt = scalar ∪ str-ROOT-only). Les formes légales-crashantes refermées ; ease de tween ré-encodée (patron waveKind→gen-0-arg, consommé ensuite par la réouverture wave T5.a — le registre se consomme comme conçu).
- **V1 (scellé `4a27f09a9`)** : « la classe de la racine suit la position (PropSpec.t) ». 5 walkers SOURCE-UNIQUE producteur⇄validateur dans canvas.ts : pvScalarViolation / pvPaintViolation / pvContentViolation / pvCoordViolation / pvHasPerBarLeaf (ceinture fmt-arm BI-couche non-mordable). Descentes énumérées TOTALEMENT (46 branches coupées au r5, 20/20 re-tuées au r6).
- **V2 (scellé 2-streak r4+r5, tip `6d89ad7dd`)** : « REPEAT_PROPS = {opacity, rotate, scale} ⊂ GROUP_PROPS HONORÉ ; autres clés GROUP = unsup net » (AMENDÉ à l'union T5-CORE : + stagger — cf. AMENDEMENT infra) — le silent-drop est mort. 4 couches alignées : canvas.ts (table null-proto), infer.ts (case Repeat : items scindés — props [tag==='prop'] inférées DANS this.canvas() avec schéma REPEAT_PROPS, stmts HORS canvas ⇒ poly-plan préservé ; rejet par-clé actionnable « prop inconnue « X » sur repeat — props légales : opacity rotate scale »), draw.ts (lowering : trio attaché propPV portée-interne + staticPosPV ; clés group-seules ⇒ unsup « poser un group imbriqué » ; validateur : spec scindé group=GROUP_PROPS / repeat=REPEAT_PROPS / sinon propsForPrim), draw-list.ts (rowsOf : le count PROPRE d'un repeat compte pour SES props — miroir exact du validateur ; per rendu rangée-0 au pack).

### Chronologie des streaks
- **V0** : volet isolé, 2-streak complet (détail au message du sceau `96de88b38`).
- **V1** : 6 rounds — r1-r4 A-DIRTY ×4 (LA classe « descente non-épinglée », tuée par énumération totale) × B-CLEAN ×4, purges `9e288a351`/`be919e222`/`6c38780da`/`bba495541` ; r5+r6 CLEAN×CLEAN ×2 (référentiel de streak = `bba495541`).
- **V2** : 5 rounds — r1 A-DIRTY (HIGH : plan kd légal certifié JETAIT à compileDrawProgram — divergence du modèle de rangées validateur/compile, latente pré-V2, ouverte par l'attache) × B-CLEAN ⇒ purge `3e675c322` ; r2 CLEAN×CLEAN (streak 1) ; r3 A-DIRTY (HIGH : capacité PROD-INATTEIGNABLE — l'infer passait un schéma null pour repeat et le driver gate AVANT le lowering ; toute la batterie passait par scene() qui bypasse l'inférence by design ; le golden V2 lui-même était dim-illégal donc inatteignable) × B-CLEAN (tableau de lot rendu) ⇒ purge `6d89ad7dd`, streak reset ; r4 CLEAN×CLEAN ; r5 CLEAN×CLEAN SCELLANT — A : 16 branches du diff coupées une à une = 15 KILLED + 1 SURVIVED prouvé équivalent two-ended ; cross-volets V2×V0/V1/T6 nets aux 2 étages (9/9 matrice T6, contrat 2-étages EXERCÉ : isLast infer-clean puis ErrUnsupported au lowering) ; forge pack-boundary fail-closed cohérente 3 couches (nested per 2-niveaux bilatéral) ; trio honoré PHYSIQUEMENT (octets packés, parité pair repeat↔group byte-identique). B : claims des 3 commits VRAIS À LEUR ARBRE ; les 2 HIGH re-prouvées inter-arbres ; liens reachability non-vacueux PROUVÉS PAR SUBSTITUTION (.diags ⇒ le pin rejet-par-clé rougit) ; gates exactes.

### Tableau des jalons (B-r5, mesuré par exécution — SHA de mesure ÉPINGLÉS)

| Jalon (SHA de mesure) | Catalogue mutants | draw.test | canvas-infer | scene-goldens | dl-goldens |
|---|---|---|---|---|---|
| V0-seal `96de88b38` | 210 | 55 | 20 | 126 | 90 |
| V1 streak-tip `bba495541` (référentiel des tableaux) | 264 | 56 | 20 | 126 (≡ V0 à l'octet) | 90 (≡ V0 à l'octet) |
| V1-seal `4a27f09a9` = streak + union T5.a (+12 T5A-*, 0 retrait) | 276 | 58 | 20 | 126 ⁽ᵃ⁾ | 90 ⁽ᵃ⁾ |
| base worktree `5527636db` (pivot T4∪T5 ; +3 SC-T5B-* à `7d0d2d53e`) | 279 | 58 | 20 | 126 (≡ V1-seal) | 90 (≡ V1-seal) |
| V2 feat `8b8a1a518` (+T7F-repeat-trio, +T7F-repeat-unsup) | 281 | 59 | 20 | 127 (+1 append pur ⁽ᵇ⁾) | 91 (+1 append pur ⁽ᵇ⁾) |
| V2 r1 `3e675c322` (+T7F-rowsof-own) | 282 | 59 | 20 | 127 (≡ feat à l'octet) | 91 (≡ feat à l'octet) |
| V2 r2/tip `6d89ad7dd` (+T7F-infer-repeat) | 283 | 59 | 21 | 127 (swap DERNIÈRE entrée ⁽ᶜ⁾) | 91 (swap DERNIÈRE entrée ⁽ᶜ⁾) |

⁽ᵃ⁾ Re-scellements IN-PLACE entre `bba495541` et `4a27f09a9` (scene idx 5,8,10,35,60,72 ; dl idx 33–44) = union T5.a `f4d07a112` (AUTRE lane, consigné chez eux) ; aucun commit T7F ne touche les corpora sur cet intervalle. ⁽ᵇ⁾ lcp = 100,00 % du fichier précédent (divergence = fermeture JSON seule). ⁽ᶜ⁾ Divergence = exactement la dernière entrée (assainissement dim-clean `close + k` → `close), r: 3 + k`). CATALOGUE : set-based, ZÉRO retrait à chaque transition (l'ordre positionnel bouge aux unions — la règle append-only ne vise que les corpus GOLDENS). ⚠ Le « V1 264 » des tableaux historiques se mesure au référentiel de streak `bba495541` ; l'arbre du sceau `4a27f09a9` porte 276 (= 264 + les 12 T5A de l'union, delta exact vérifié).

### Gates du sceau (tip `6d89ad7dd`, re-jouées intégralement par B-r5)
tsc 0 · test:flux SÉRIEL 1650 = 1644 pass + 6 skipped / 0 fail · oracle byte 663/0 vs dump FRAIS régénéré à la base (harnais `scripts/flux-byte-oracle.mjs` — l'engine-orthogonalité du lot est prouvée À L'OCTET) · mutate FULL 283 = 281 KILLED + DG-guard4 (expect='survives' documenté) + 1 invalid ÉTRANGER (SC-shape-uniform-swap : cible renderer.ts lane T5, cassé par LEUR T5.b `7d0d2d53e` — pré-existence prouvée à l'octet ; l'exit-1 du harnais = cet invalid divulgué) · goldens byte-stables. Fail=N du lot : DR-wave-token 3, T7F-infer-repeat 2, T7F-repeat-trio 2, T7F-rowsof-own 1, T7F-repeat-unsup 1.
MANIFESTE DE LANE (10 fichiers) : src/flux/lang/{canvas,infer,draw}.ts · src/flux/display/draw-list.ts · src/flux/lang/{draw,canvas-infer}.test.mjs · src/flux/display/draw-list.test.mjs (flips M8/clés-par-prim) · src/flux/lang/corpus/scene-goldens.json · src/flux/display/corpus/draw-list-goldens.json · scripts/flux-mutants.mjs (+ ce HANDOFF).

### REGISTRE du lot (consigné, hors purge — pré-existants ou by-design, backstoppés)
1. **templateInstances — divergence de comptage au cap (pré-existant T3/M8, hors-lot, BYTE-IDENTIQUE au parent prouvé A-r5)** : sceneBudget infer = feuilles×mult vs re-compte compile = Σ(count ?? 1) + 1 (le CONTENEUR se compte) ⇒ `repeat 4096 as k { dot }` passe l'infer (4096 = cap) puis compile THROW « 4097 instances template > 4096 ». Fenêtre atteignable = exactement N=4096 avec 1 prim (4095 passe, 4097 rejeté à l'infer, les nested sous-comptent).
2. show()-messages : l'octet attaquant BRUT (bidi/NUL, borné 64) voyage verbatim jusqu'au loader — étranger (Z7), défense-en-profondeur tient (plan rejeté) ; sanitisation des messages = item T6-runtime.
3. flattenPath : explosion d'allocation sur `d:` forgé ~1e30 (registre durcissement-path, V1-r1).
4. Dup de prop = PREMIER-GAGNE au lowering (repeat/prim/group, même politique) — PROD-INATTEIGNABLE (l'infer gate le dup avant) ; mutant équivalent prouvé two-ended (A-r5) ; classe pré-existante, commentaire amendé A-r1.
5. dur/span forgés sur une prop fx = validé-INERTE au pack (défensif, alphas=[1,1], parité group) — conforme au ruling V1 « pas de règle dédiée ».
6. per sur les props PROPRES d'un conteneur = rendu à RANGÉE-0 au pack (limitation consignée depuis T2, à typer plus tard).
7. Props de repeat HOISTÉES à l'infer (V2-r2) : un `let` local du corps est INVISIBLE aux props (ErrUnbound, fail-closed ; non-régression — avant V2 TOUTES les props de repeat étaient rejetées ; la capacité-titre k-dépendante marche, k est lié avant). Corollaires : ordre des diags = ordre de traitement (props d'abord, offsets `from` corrects — piège pour le helper rejects qui asserte l'ordre) ; stmtsAllowed=false redondant avec le filtre = défense-en-profondeur à GARDER.

### AMENDEMENT D'UNION (2026-07-17, merge T5-CORE × T7F) — stagger REJOINT REPEAT_PROPS
Le contrat d'animation T5-CORE (scellé EN PARALLÈLE de ce lot) cadence les INSTANCES d'un
repeat staggé — AN-6/AN-10 scene-anim-runtime : stag = spread/(count−1), settle à la
DERNIÈRE instance, les rangées partagent l'époque (v1). L'invariant V2 « blend/stagger/clip
= group-seuls » était VRAI à ma base (5527636db), PÉRIMÉ à l'union (leurs tests forgent des
plans repeat staggés via mkPlan→validateur : 2 fails à la suite union). Fix TABLE-DRIVEN :
REPEAT_PROPS += stagger {t:'scalar', flag:true} (canvas.ts) ⇒ infer (message par-clé
« opacity rotate scale stagger »), validateur (clé légale) et lowering (attache propPV /
staticPosPV — drapeau nu = const 1, per-barre = unsup statique, CONTAINER_STATIC_PROPS)
suivent PAR LA TABLE, zéro logique nouvelle. at/blend/clip RESTENT group-seuls. Golden +1
(scène 128, INFER-CLEAN prouvé au driver ; dl 92 par régen M13) ; mutant T7F-repeat-stagger
(les DEUX lanes le tuent : pins T7F + AN-6/AN-10). LEÇON (7e du lot) : un invariant de
frontière négocié contre un trunk MOBILE se re-vérifie à l'union — dater les contrats dans
le tableau des jalons.

### LEÇONS (payées dans ce lot — à relire avant toute tranche lang)
1. **Reachability = PIPELINE RÉEL** (mordue 3×, une couche plus haut à chaque fois : pin producteur-seul r1 → batterie scene() r3 → golden dim-illégal r3) : scene() bypasse l'inférence BY DESIGN ; le driver de prod `sourceToDag` (indicator.ts) gate sur `inferProgram(...).diagnostics` AVANT lowerToDag ; toute capacité NOUVELLE doit avoir un pin qui traverse sourceToDag.
2. **Pin VACUEUX** : le champ est `diagnostics`, PAS `.diags` — un pin `.diags ?? []` passe sur un parent cassé. Anti-vacuité : prouver qu'un pin ROUGIT sous le mutant qu'il prétend garder (B-r5 : substitution .diags ⇒ draw.test:1997 rougit, les pins infer-clean deviennent vacueux mais le rejet-par-clé capte).
3. **Fixtures DIM-CLEAN** : `close + k` = price+num = ErrDim légitime ; idiome `dot { at: (bar.i, close), r: 4 + k }`. Un golden de capacité nouvelle DOIT être infer-clean-prouvé à l'écriture (les goldens historiques = contrat de LOWERING, mock-kinds by design, 27/127 infer-dirty mesuré = politique, PAS de claim rétroactif).
4. **Descente-par-branche** : chaque branche logique d'un walker récursif porte son pin dédié — les `case 'mod': case 'pair':` partagés MASQUENT des branches (split-case au catalogue).
5. **Stale-line-refs** : jamais de citation de ligne d'un fichier que l'autre lane fait bouger — réf SYMBOLIQUE (leçon A-LOW-3, re-vécue 2×).
6. **Tableaux SHA-précis** : tout compte de jalon cite le SHA de MESURE (le « 264 vs 276 » V1 = streak-tip vs arbre-du-sceau union T5.a — les deux vrais, à des arbres différents).

## 7. PROMPT à coller dans une session fraîche (réécrit au sceau T4, 2026-07-16)

Sceau de tranche : **T4 COMPLÈTE** (T4.a/b/c 2-STREAK + blindages sweep + T4.d e2e/clôture).
Le §6bis ci-dessus (as-built T4 + REGISTRE DES DIFFÉRÉS consolidé) fait foi.

```
Reprends le programme flux-lang — phase P3 (Canvas), repo <worktree>/m0trading, branche
deque-extrema. AVANT toute action : lis docs/HANDOFF-flux-lang-P3-canvas.md EN ENTIER (le
§6bis = l'as-built T4 qui fait foi, avec le REGISTRE DES DIFFÉRÉS) PUIS la mémoire
m0trading-flux-program.md.

ÉTAT (tip poussé 2026-07-17 : `5c9a74e4e` = origin/deque-extrema =
origin/wyckoff-game-draft ; la LOCALE deque-extrema de ~/m0trading doit se ff au
premier fetch) : P3-T1 (typage) + T2 (ScenePlan au pack) + T3 (renderer WebGPU direct
complet) + T4 (ÉVÉNEMENTS canvas complets : picking SDF pick≡paint, machine 7 verbes +
claim drag, actions/pools/self/effets, invalidation sélective par scope + route alpha +
clés stables + needsFrames, e2e pixel HEADED gpu-oracle + état headless, fix LOG-pan) +
T6-LANG (sanitizer statique, §6ter — MERGÉE au rebase T4) : TOUTES SCELLÉES ET
POUSSÉES. Catalogue mutants 261 (`npm run mutate` — la vague-2 T6 amont incluse) ; réf test:flux 1621 = 1615+6/0
(éditeur CM6 inclus) ; e2e : npm run test:flux-e2e (headed, GPU_ORACLE).
CO-ACTIF ailleurs (NE PAS marcher dessus) : T5-VIDÉO (worktree ~/m0trading-t5video,
brief V5). Le worktree ~/m0trading-t4 est retirable.

REPRISE = T5-core, puis le reste de P3, dans l'ordre :
  T5 — transitions/WAAPI (compositeur hôte, 0 JS/frame) : animer la strate-b (bases T3 →
       courbes), INTERPOLER les tween T4 (trace 4 slots posée, settle v1), alphaMul,
       stagger, cibles d'effet au-delà du voile global ; la VIDÉO zéro-copie appartient
       au worktree T5-vidéo ;
  T6-runtime — DÉBLOQUÉ (T4 scellée, T6-LANG mergée) : budgets pools/events en
       VIGUEUR, batching des éphémères (1 draw/inst v1), charge/evict atlas, politique
       d'assets dont vidéo (attend brief V5) + les 2 gaps validateur pools.prim
       consignés (§6bis registre) ;
  T7 — typage plan complet : multi-échelle Y par kind (règle §4.5), typage gens/self,
       ratifier nesting-at + xfPoint imbriqué + « group per-row », clôture P3.

PROTOCOLE (rulings owner gravés) : PLAN AVANT CODE (proposer le découpage de T5, owner
valide) ; tranches bench-gated (politique §9 : chaque tranche au banc + analyser pourquoi
±rapide) ; BLINDAGE MÉCANIQUE AVANT review (sweep/pins — T3.c : le sweep a trouvé 2 bugs
réels que 31 tests verts manquaient) ; 2-STREAK par sous-tranche SAUF ruling owner
explicite ; reviews OPUS uniquement, clones /tmp figés, verdicts perdus ⇒ relancer ;
gates à chaque commit (tsc + test:flux + mutate --changed + oracle 663 si lang touché +
gpu-oracle/check:wgsl si kernels touchés + check avant push) ; commits git commit -F
(jamais -m) avec trailer Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com> ;
TRUNK HOT : fetch + rebase avant CHAQUE push, refspecs de branche EXPLICITES, JAMAIS
--tags (tag jumeau p211-preintegration local = interdit de remote) ; npm run mutate mute
la source EN PLACE — jamais un gate concurrent, git checkout -- . après ; RÉPONDRE AUX
QUESTIONS de l'owner EN TÊTE de message avant d'agir ; mémoire à jour à CHAQUE étape ;
pas de zèle (ne joue les filets que quand leur cible a bougé, pas d'outillage spéculatif).
```

## Annexe A — as-built T2 (bloc historique, supersédé par l'Annexe B [T3] puis le §6bis T4)

### (ex-§6bis) ÉTAT T2 SCELLÉE — as-built 2026-07-16

**T1 (typage canvas) + T2.a (draw.ts : IR ScenePlan/encodeur JCS/classifieur) + T2.b (dag.ts :
hooks réels, sink `feed` avant DCE, scenePlan au DagResult, flips limite-v1) + T2.c (pack :
plan au meta.json, loader frontière, verify provenance) : TOUTES SCELLÉES 2-STREAK.** T2.d =
ce commit (clôture). Catalogue mutants **139** (`npm run mutate`, mode `--changed[=REF]` pour
les tranches) ; goldens scène 126 (`src/flux/lang/corpus/scene-goldens.json`).

**As-built pack (T2.c).** `buildFluxPack(dag, { scenePlan })` embarque le plan EN OBJET dans
`module/meta.json` (JCS ⇒ octets ≡ `encodeScenePlan`, prouvé char-à-char au scellage) ; clé
OPTIONNELLE (absente/null = pack byte-identique pré-T2.c) ; re-validation writer-side
fail-closed. `openFluxPack().scenePlan` = plan VALIDÉ (`validateScenePlanShape(plan, colonnes
du sink 'feed')`, AVANT instanciation wasm) ou null (legacy) ; le plan est STRIPPÉ de
`mod.meta` (CompiledMeta/cache IDB jamais gonflés — pinné). `verifyPack` (open) : provenance
TOTALE valeur+présence (omission ET injection = forges). `SNAP_LAYOUT_VER` NON bumpé (pinné :
le plan est du méta de pack, pas du layout d'état).

**Bench contrôle T2.d (M4, tier TF stabilisé, `scratchpad/bench-t2-canvas.mjs`).**
① analyse-pure `lowerToDag` A/B entrelacé (93d1e2abe pré-T2.b vs 44445415a feat, jambes
patch-propres) : **zéro régression** (B −3..−7 % — hypothèse : l'extraction `lowerTopStmt`
réduit la fonction chaude ⇒ meilleur JIT ; jamais revendiqué comme gain, seulement comme
non-régression). ② feed-vs-plot (20 k barres, warmup ×10) : plot-seul **1,5 ns/barre** ;
plot+dot CSE-partagé **1,5 ns/barre** — **la colonne feed partagée est GRATUITE** (hash-consing
T2.b prouvé au ns) ; dot à colonne PROPRE 15,7 ns/barre = le coût de SON kernel (wma20), pas
du feed.

**Clarification §7.1 (consigne T2.a round 14, ici la trace durable).** La phrase « draw-list »
de `DESIGN-flux-display.md` §7 décrit le RUNTIME de rendu (T3+, draw-list sérialisée en
mémoire linéaire par frame). Le **ScenePlan** de T2 est un artefact DISTINCT : le descripteur
STATIQUE du pack (discipline JCS, `encodeScenePlan`), compilé une fois — il ne préjuge en rien
du format runtime T3. Ne pas confondre les deux en lisant le design.

**Notes pour T6 (sanitizer hôte — consignées au scellage T2.c, à OWNER par T6) :**
1. Le validateur structurel (`validateScenePlanShape`) est schéma-clos à chaque niveau MAIS les
   CLÉS de `nodes[].props` sont libres by-design ⇒ un `__proto__`/clé hostile PROFONDE traverse
   la forme (non-exploitable aujourd'hui : le validateur retourne sans assigner ; open couvert
   par verify) — **T6 doit posséder explicitement le vecteur clé-profonde** (allowlist de clés).
2. `labelPolicy:'neutral'` (closed) n'anonymise PAS le plan — by-design (feeds par INDEX,
   strings du plan = contenu rendu à l'écran de toute façon) ; si un durcissement des strings
   de plan closed-neutral est un jour souhaité, c'est T6/T3.

**Brief couture DP-4 (flux-overlay — la lane display attendait ce brief post-T2).** Le contrat
disponible dès maintenant : ① `openFluxPack(bytes)` rend `scenePlan: ScenePlan | null` VALIDÉ
(forme + cohérence feeds↔colonnes) — consommez-le tel quel, ne re-validez pas la forme ; la
politique fine (allowlists tokens/gens, clamps) reste à T6 — un renderer pré-T6 doit clamper
défensivement ses entrées. ② Les colonnes du sink `s:'feed'` sortent du runtime comme toute
colonne sink (readSinks/toDisplaySinks, alignement 1:1 préservé ; `sinkPresentation` les mappe
`mode:'none'` — elles n'entrent PAS dans la présentation chart classique). ③ `plan.feeds` =
nombre de colonnes feed ; les PV `{p:'feed',col:k}` indexent ces colonnes dans l'ordre du sink.
④ Le plan est STATIQUE (JCS) ; signaux/événements per-frame = T3+, pas dans ce contrat.
⑤ Ne dépendez d'AUCUN champ de `mod.meta` pour la scène : le plan sort UNIQUEMENT par
`openFluxPack().scenePlan`.

**Différés connus (hors T2)** : dette P2 « 13 sites vieux-dispatch » (`scratchpad/t2b-sweep/TRIAGE.md`) ;
chasse flake 1/21 (ErrArg vs ErrTotal, hors sceau) ; 2 renforcements de test OPTIONNELS
(dag.test multi-stmt : asserter feeds/deps ; pin dag-scopé du champ `kinds` du sink feed —
couvert cross-tranche par T_PACK) ; record F-1 : le message T2.c porte « test:flux 1174 » =
gates pré-rebase, réalité au tip 1176 (delta +6 exact, base périmée — consigné, immuable).

**REPRISE = T3 (renderer WebGPU direct, décision owner : pas de SVG)** : scène retenue +
signaux + events→actions §5 + WAAPI + sanitizer T6 amont — relire ce bloc + la mémoire
programme, puis PLAN AVANT CODE, tranches bench-gated, 2-streak par sous-tranche.

## Annexe B — as-built T3 (bloc historique, supersédé par le §6bis T4 ci-dessus)

### (ex-§6bis) ÉTAT T3 SCELLÉE — as-built 2026-07-16

**T3 = le renderer WebGPU DIRECT complet** (T3.a draw-list runtime · T3.b1/b2 kernels scène ·
T3.c packer+overlay+hosts+mount+wiring+e2e · T3.d clôture), sous-tranches 2-STREAK.
Scellage T3.c : blindage `621307b86` (sweep 957) → purges r1-r3 `e92ac92a8`/`58333d7b6`/
`c2fa3ee5b` (P18/P19/P20, tests purement additifs zéro-prod) → r4 `87b70526c` (streak 1)
→ r5 SCEAU `54b1396c6` (streak 2) — détail : `scratchpad/t3c-sweep/TRIAGE.md`.
Catalogue mutants **169** (`npm run mutate`, `--changed[=REF]`) ; goldens draw-list 96
(`src/flux/display/corpus/draw-list-goldens.json`) ; oracle gpu **90 scènes** ; réf
**test:flux 1291 = 1285+6/0**.

**As-built T3.a — draw-list runtime (`src/flux/display/draw-list.ts`).** `compileDrawProgram`
(plan VALIDÉ → programme) + `materializeDrawScene(prog, feeds, n)` : fold strate-a
n-INDÉPENDANT {const, feed, bar} → colonnes CSE column-at-a-time (boucles monomorphes,
`%` ≡ det_fmod) ; `lastBar/isLast` et strate-b = RÉSIDUS scalaires jamais colonnes (mesuré
×129 vs colonnes usesN) ; `advanceDrawScene` = queue-seule O(Δ) TOUJOURS ;
`encodeDrawList` JCS draw-list-v1 (na/±Inf→null, règle TOTALE) ; `evalFmt` épinglé v1
(num/price/pct/time/cat exacts, spec-ECMA, PAS d'Intl — noms OUVERTS as-built fmt.p2,
inconnu→cat neutre ; allowlist=T6, typage=T7). Invariant per/repeat AMENDÉ au réel :
count sur l'ANCÊTRE repeat, per NICHÉ à toute position, per.len ≡ produit des counts
(walker profond props/key/when ; per hors repeat = forge).

**As-built T3.b — kernels WebGPU (idiome pfglyph, 32 rows + 16 twins = 48 pipelines).**
`SCENE_SHAPE` (SDF kinds 0 disc/1 annulus/2 round-box/3 triangle [half = CIRCUMRADIUS ×√3/2]/
4 n-gon ; fill+stroke 1 passe ; 9 f32/instance, couleurs unorm8x4 LE) · `SCENE_SEG` (capsule,
caps ronds, dégénéré→disque ; 6 f32) · `SCENE_TEX` (quads texturés 10 f32 ; mode par UNIFORM
BRANCH p0.y : 0=image, 1=glyphe SDF smoothstep fwidth ; bgl 'uniformTex', bind groups
par-texture WeakMap) · `SCENE_MESH` (fills tessellés, 2 streams verts+instances).
`src/flux/display/scene-geom.ts` : edt8 (EDT Felzenszwalb exacte, seeds FRACTIONNAIRES
tiny-sdf — sous-pixel), flattenPath (De Casteljau adaptatif 0,25 px, Q→C exact, plancher
tol), earClip (aire-conservée, anti-stall, dédup sommet terminal).

**As-built T3.c — la chaîne complète panel→pixels.**
`scene-pack.ts` : packScene(DrawScene, vue, hosts, cache) → SceneDraw[] neutres ;
classification PER-NODE **data-space** (vp GPU per-draw [sx,tx,sy,ty] — pan/zoom SANS
repack) vs **px-space** (ancres/screen/pivot/yProject) ; rangées repeat row-major (1 draw/
rangée v1), `per` par-rangée sur TOUTES les résolutions (paint/text/size/coord — wrappers
closure-row, bug per-row corrigé au blindage) ; transforms de groupe = chaîne scene-graph
pivot p′ = pivot + R·S·(p − pivot) inner→outer (pivot ⇒ px ; sans-pivot = rotate/scale
per-child) ; path = flatten+earClip cachés par nœud (scale≠1 = re-tessellé, tol÷scale) +
contour auto 1 px self-colored ; sparkline = décimation min-max par colonne px (m4) ;
text = runs de glyphes par-cluster (chiffres fmt.* chauds) OU slot par-RUN
(`SceneHosts.run?` — shaping natif kerning/ligatures) ; image/svg = clé d'asset hôte ;
strate-b à BASE (ramp→1, spring/hold→arg, sweep/tween/pair→settle b, lerp interpolé).
`scene-overlay.ts` : compile 1× / advance O(Δ) / repack sur (données ∪ vue) / frame STEADY
= upload 'skip' clés stables flux:i (idiome DP-4) ; même-plan ⇒ re-matérialise SANS
recompiler ; compteurs packs/skips/draws.
`scene-hosts-browser.ts` : atlas SDF (OffscreenCanvas 2× → edt8 → pages R8 shelf, allocateur
pur exporté) ; cache (cluster, bucket) ; émoji couleur → page RGBA mode image ; bake()
partagé cluster/run ; assets ImageBitmap→GPUTexture + MIPS (chaîne demi-taille, sampler
trilinéaire) ; palette tokens.
`scene-mount.ts` : couture ZÉRO changement chart-side — `internalOf(api).chartCoords()`
(surface privilégiée #90) + barToX/priceToY/makePriceToY T0 purs ; canvas transparent
pointer-events:none sur le SVG (patron chart-3D, clear α=0) ; **SONDE D'AFFINITÉ Y**
(3 échantillons, mode-agnostique) : log ⇒ `view.yProject` = makePriceToY EXACT (tout px),
linéaire ⇒ fast-path data-space ; RAF coalescé sur rendered/viewportChange/resize ; scissor
pane×DPR ; surface = LA fabrique expédiée `createSurface` + releaseMsaa() flat1x ; dégradés
TOTAUX (WebGPU absent ⇒ mount null une-fois).
WIRING : `indicator.ts` hook OPTIONNEL `onSceneRun(plan, feedCols, n)` (les 2 chemins
wasm/interp convergent sur DisplaySinks ; memo-hit silencieux PAR PLACEMENT ; TOTAL erreur-
avalée) ; `flux-panel.ts` monte LAZY au premier run scénique ; `flux-service.register(…,
{onSceneRun})`. **DOCTRINE FeedCol** : le paint consomme les colonnes DISPLAY f32/u32
ZÉRO-COPIE (couture sink-f32/I6) ; le f64 maître reste l'ORACLE des tests.
E2E `tests/flux-scene-overlay.spec.mjs` : chaîne complète sur chart.html RÉEL (panel
lazy-import, IMPORT MAP injectée par page.route [@lezer non résolu par le serveur e2e],
script canvas → pixels screenshot-diff, 0 erreur page) + dégradé sans-scène = 0 overlay.

**Blindage T3.c (sweep 957 mutants, TRIAGE `scratchpad/t3c-sweep/TRIAGE.md`).** 600→320
survivants (adéquation 66,6 %, solde = 13 classes d'équivalence documentées). **2 bugs réels
corrigés** : per-row paint (paintAt/textAt sans row — rangées peintes rangée-0) ; repeat
count 0 (garde divergente de draw-list — 1 rangée au lieu de 0 + chemin crash). Leçons
gravées : le fold strate-a absorbe les const AVANT le pack (pins pack-side = via
screen/gen/per/anchor) ; rgbaToLE pinné en LITTÉRAUX (tautologie sinon) ; fixtures à
composantes nulles = mutants ± invisibles.

**Bench §9 (`scratchpad/bench-t3a-drawlist.mjs`, `bench-t3b1-scene.mjs`,
`bench-t3c-overlay.mjs`).** draw-list full 0,017-16,4 ns/barre · advance 0,08-0,17 µs/tick ·
scène mixte GPU 6 draws/1200 inst 53 µs (Dawn réel) · overlay STEADY **38 µs** (upload skip
prouvé ; réf frame chart 133 µs) · TICK 393 µs / PAN 373 µs — dominés par le scalarAt
per-barre du pack (~150 ns/instance, 3 % du budget frame 60 Hz, acceptable) ; l'optim
COLONNE du pack est CONSIGNÉE prove-first (pas de complexité sans mesure).

**REGISTRE DES DIFFÉRÉS → ÉTAPES (gravé T3.d — chaque item a UN propriétaire) :**
- **T4** (signaux/events→actions §5) : events du plan (pools/ambient compilés mais inertes
  au pack), signaux per-frame, actions.
- **T5** (WAAPI/compositeur) : ANIMER la strate-b (les bases T3 deviennent des courbes),
  `alphaMul` du draw (hook posé), stagger ; **VIDÉO ZÉRO-COPIE consignée (directive owner)** :
  `importExternalTexture` + variante pipeline `texture_external` (sceneTexExt) + ré-import
  par frame cadencé `requestVideoFrameCallback` + `textureSampleBaseClampToEdge`, bind group
  par-frame borné ; FALLBACK copyExternalImageToTexture → ImageDecoder (GIF/APNG/WebP).
- **T6-LANG : FAIT (scellé 2026-07-16 — voir §6ter)** : allowlists (fmt/screen/self/
  tokens/gens/events/fx/paths), vecteur clé-profonde (note T2 #1), strings closed-neutral
  (note T2 #2), budgets déclaratifs + re-compte à la frontière. **T6-RUNTIME (reste,
  bloqué par T4 + brief V5)** : clamps de VALEURS au pack/overlay, mise en vigueur
  runtime des budgets pools/events, politique d'assets (dont vidéo), charge/evict atlas.
- **T7** (typage plan complet) : multi-échelle Y par kind (règle §4.5 — quel prix/indicateur
  projette sur quel axe), typage des gens/self, RATIFIER le nesting de `at` de groupe
  (jamais émis par le corpus v1) **et PINNER alors l'ordre inner→outer de xfPoint à
  pivots imbriqués** (r1 A-F2 : comportement réel dérivé — enfant (50,420) vs (50,380)
  inversé — mais geler avant ratification le préjugerait), clôture P3.
- **Backlog bench-first** (jamais sans mesure) : optim colonne du pack (TICK/PAN) ;
  re-servir les draws data-space sous pan (classés, l'overlay repacke tout v1) ; kerning
  inter-clusters du chemin par-cluster (le par-RUN couvre le besoin réel).
- **Limitation v1 consignée** : transforms de groupe PER-ROW (fx hoisté hors boucle rows —
  un groupe DANS un repeat à props per-row prend la rangée 0) ; à typer/ratifier T7.
- **Post-T3 (directive owner #4)** : dette P2 « 13 sites vieux-dispatch »
  (`scratchpad/t2b-sweep/TRIAGE.md`) ; flake 1/21 ; O1 `assetKeys` (tranche multi-actifs).
