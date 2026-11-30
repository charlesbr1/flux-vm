# HANDOFF — Reprise session : P2 tranche verticale (P1 ✅ · #8 ✅ · #9/P0 ✅ tous CLOS)

> Cold-start pour une session fraîche. Tout l'état est ici + `docs/HANDOFF-flux-P1-asbuilt.md`
> (décisions actées, trail des passes, frontières délibérées) + la mémoire auto
> (`project_flux_lang_impl`). La spec reste FIGÉE : `docs/DESIGN-flux-lang.md` §3.2 (l.88-337),
> §4.1 (356-553), §4.2 (553-580).

> **⚠️ RELOCATION `flux/` → `src/flux/` (F3/P6, game-draft, 2026-07-06)** — le répertoire `flux/` a été
> déplacé sous `src/flux/`. AVANT de reprendre : rebase/merge `wyckoff-game-draft` dans `flux-lang`, puis lis
> tout chemin `flux/X` ci-dessous comme `src/flux/X`. Détail complet du recâblage = `docs/HANDOFF-flux-14b-resume.md`.

## ÉTAT 2026-07-02 (fin de session 3) — TOUT LE SOCLE EST CLOS

- **P1 CLOS** : 14 passes, 39 findings purgés, 2 CLEAN consécutives (passes 13-14).
- **#8 CLOS** : encodage binaire = chaînes-répétitions n-aires (100k termes/72ms — le flat
  @left CRASHE takeNode ~5k, piège documenté) + pli-gauche chain() dans ast.ts ; parser
  PRÉ-GÉNÉRÉ (fluxParser()=artefact 3 ms ; `npm run build:flux-parser` ; double gate :
  0-conflit source + FRAÎCHEUR byte-identique).
- **#9/P0 CLOS** : boucle dédiée 4 passes (1 LOW continuateur-.5, 1 LOW unescape-atomiques,
  CLEAN, CLEAN) — EBNF fidèle, C1-C35 35/35, §4.5 gatée, 17k fuzz-tokens, corpus 32 fichiers.
- **~100 tests verts** (3 suites), tsc strict, layer-law, goldens 3 couches review-gated.
- **PROCHAINE ACTION = P2, la tranche verticale MVP** (§ suivant).
- Issue #6 (docLink) reste bloquée P6. Table des passes + frontières actées =
  docs/HANDOFF-flux-P1-asbuilt.md (P1 14 passes + P0 4 passes).

## ÉTAT P2 AU 2026-07-02 (fin de session 4) — étapes 1-3 FAITES, boucle étape-3 en cours

- **Étape 1 (DAG IR) CLOSE** : 7 passes (11 findings + 4 durcissements), contrats gravés.
- **Étape 2 (interpréteur) CLOSE** : batch f64 + live O(1), LIVE≡BATCH à l'octet, canonical-na.
- **Décisions owner Q1-Q4 gravées** (spec §3.2.7) + re-validation CLEAN (313 progs old≡new).
- **Étape 3 CLOSE `87d3348a`** : 18 passes (17-18 CLEAN×2) — le code n'a changé qu'UNE fois
  post-pass-1 (fix round(−0)≡f64.nearest) ; la suite = FIREWALL (~50 mutations mordues,
  matrice complète, témoins auto-validés) ; gate I6 = 11 colonnes byte vs natifs. 165 tests.
- **Étape 4 (chart) IMPLÉMENTÉE + boucle de revue au stade CLEAN-candidate** (2026-07-03,
  commits f4d3c6c7→c2122cc7) : (4a) present.ts = table §3.2.6 (mode/scale/refLines/cssClass/
  dimLabel A3/precision A11/**a11y** FR par kind) + claim A5 + scaleJoin + ÉCLATEMENT RECORD
  au Plot (proj CSE, names par champ, traverse jusqu'à DisplaySink) ; (4b) flux/display/
  indicator.ts = script→def INDICATOR_REGISTRY citoyen-identique (un def par sink présentable ;
  knobs=input k<id>, step adaptatif 0.01 si domaine flottant — clampParam n'arrondit plus les
  défauts ; compute PUR+TOTAL f32 frais, RunError→na ; fill→band ; mark→markers DOT ;
  colorBars→SKIP déclaré ; contrat d'erreurs TENU : ErrParse à l'entrée + ErrUnsupported
  nommés, partiel rejette avec cause ; alias `as` jamais écrasé ; inThread flag→NEEDS_TIMEAT) ;
  (4c) ÉPREUVE E1 VERTE 5/5 browser (tests/chart/chart-flux-indicator.spec.mjs) : le d du
  path SVG RSI Flux ≡ BYTE le RSI natif + pane/refLines/label live/knob popup + marks
  visibles. parse.ts SCINDÉ browser-safe / parse-gate.ts node-only ; import map @lezer
  injectée par le spec. ⚠ DÉCOUVERTE pass-3 : « let x = 1 » en STATEMENT n'est PAS du Flux
  (liaison nue « x = 1 » ; let = expression let..in) — recovery GLR silencieuse ⇒ TOUT
  consommateur gate parseFlux().errors ; corpus reject/46 + harnais pipe() gatent.
  **ÉTAPE 4 CLOSE `d1ae09c3`** : 7 passes (4+2·+2+1·+1+CLEAN+CLEAN ; · = +2 audit owner) +
  hardening post-clôture re-validé. Tâche #13 completed.
  Baselines : 19 node ciblés (12 present + 7 indicator), 5 browser, 184 flux, 55 parser.
  Trail complet = as-built « Step-4 review loop » + deliberate boundaries (batch-only,
  run-dupliqué-par-def, #14 post-WASM…).
- **SÉQUENCEMENT OWNER (2026-07-03)** : étape 4 close → **étape 5 = WASM Binaryen + gate I7
  (tâche #15)** — les items en attente s'y activent (Memory min=max Q1, round≡f64.nearest
  réel, momentum-x64, mode LIVE du module + branchement descripteur 'recursive' chart) →
  **#14 étape 4bis** (props de bloc + plan couleur + colorBars data-complete — l'AST porte
  DÉJÀ style: BlockItem[] ; inventaire GPU = DESIGN-display.md §12 « Flux presentation
  bindings ») — APRÈS le WASM : la gate I7 translation-validera les programmes couleur
  gratuitement. PAS de gel de contrat chart (décision user).
- **ÉTAPE 5 IMPLÉMENTÉE (2026-07-03, commits `1af8709e`→`923ada98`)** : binaryen re-épinglé
  **130.0.0** (directive owner, spike RE-PROUVÉ sous 130 + digests ≡ l'évidence x64+b116
  archivée 11/11) ; (5a) plan A13 = VRAIES cellules steppers, `stateCellsOf` exporté =
  source unique plan↔allocation (`b6e8d06b`) ; (5b) flux/lang/wasm.ts = émission Binaryen
  par-DAG (12 kernels forme stepper, un corps par-barre partagé run/advance, canonical-na
  aux sinks + sérialisation, mémoire min=max exacte, imports det-math + fmod,
  round=f64.nearest, min/max=chaîne A8) + **gate I7 BLOQUANTE dans compileDagWasm** +
  surface 'recursive' (advance/snapshot/restore, checkpoint portable entre instances
  PROUVÉ) ; firewall étapes 2-3 porté en différentiel (`84606089`).
- **ÉTAPE 5 CLOSE (2026-07-03, 2 CLEAN consécutives — passes 9-10)** : boucle de 10 passes,
  8 findings purgés — pass-1 = 1 MED (clamp vv<0 stdev hors-gate → zone M, `7172f977`) ;
  pass-2 = 2+1 sœurs (bras rsiVal 50/100 + interruption-de-graine → tête A2/A3/A4,
  `c2d5c9a1`) ; pass-3 = 1 MED 4e sœur (graine rsi toujours plate → gate MULTI-CORPUS
  buildMixedSeedCorpus, `d67b2a48`) ; pass-4 CLEAN ; pass-5 = 2 LOW (témoin de
  sérialisation VACANT → auto-validé payload-brut-via-run(), + validateDagShape dags
  forgés, `b5c437a0`) ; pass-6 = 1 LOW (PRÉSENCE structurelle, `194a032b`) + auto-audit
  owner OPTS forgées (`fb5cce9b`) ; pass-7 = 1 LOW (garde advance, `21feb727`) ; pass-8 =
  1 LOW cosmétique (en-tête « aucune passe optimize » périmé, `2cfdea3d`) ; pass-9 CLEAN
  1/2 (audit prose-vs-code 28 claims) ; pass-10 CLEAN 2/2 (contre-preuves indépendantes +
  audit de la table as-built + ~371k comparaisons cumulées 0 divergence). **LEÇON DE
  CLASSE : « branche exécutée ≠ mutant tué » — la couverture de gate se prouve par
  MUTANTS + auto-validation par récurrence de référence.** Trail complet = table as-built
  « Step-5 review loop ».
- **DIRECTIVES OWNER 2026-07-03 (tout absolu, rigueur maintenue)** : (1) **OPTIMIZE
  OBLIGATOIRE** → pipeline épinglé O3/shrink0/fastMath(false)/Features.MVP + re-validate +
  jambe O0≡O3 explicite (`ecf4b0e7`) — sûr SANS confiance (gate par compile) ; (2) purge
  entrée morte 'sign' MATH_FNS (`25f1ea26`) ; (3) **compilation NAVIGATEUR décidée**
  (éditeur, compilateur lazy — binaryen = 2,57 Mo gz) ; (4) **packs = archives compilées
  SÉCURISÉES**. Tout le design d'intégration → **docs/DESIGN-flux-wasm-runtime.md**
  (`60d113da`) : §1 worker compile+gate, cache IndexedDB, def.live REC wasm
  (make=cache??null → fallback batch par instance ; interp-live PAS câblé en REC) ;
  §2 .fluxpack zip déterministe + mode émission param-RUNTIME (E2) + packs vérifiables
  (rebuild local depuis l'IR = autorité) ; §2.5 sécurité (allowlists, Worker+watchdog,
  section-scan mémoire, zip durci) ; §2.6 gate rebuild concrète. **SÉQUENCEMENT CONFIRMÉ
  owner : étape 6 = navigateur+def.live (tâche #3) → étape 7 = .fluxpack+rebuild (#4) →
  #14 (4bis présentation) ; P5 reste à sa place** (T0-T1 déjà mangé par dag.ts+wasm ;
  option actée si demandée plus tard : étape 8 = 2 brèches moteur + scan/records dans la
  tranche pour l'épreuve P&F). Baselines : 25 tests wasm, 211 node, 5 browser.
- **✅ ÉTAPE 6 CLOSE (2026-07-03, 2 CLEAN consécutives — passes 6-7)** : compilateur
  NAVIGATEUR + service + def.live REC + panneau public. Boucle de 7 passes, 5 findings LOW
  purgés (tous de la classe robustesse-frontière-injectée, réachabilité étroite ; la
  CORRECTION métier byte-exacte prouvée sous fuzz massif ~1650 comparaisons 0-div).
  Sous-livrables : (6a `1f7102f5`) split wasm-run.ts browser-safe (attachCompiledFlux =
  runtime UNIQUE node+navigateur, méta sérialisable) / wasm.ts (émetteur+gate, binaryen) ;
  (6b `1befa343`) cache de run PARTAGÉ opt-in cols.rev (purge « run-dupliqué-par-def ») +
  wasmRunner injectable + def.fluxMeta ; (6c `521bc48e`) flux-compiler-worker (compile+gate
  I7 ATOMIQUES) + flux-service (caches étagés mem/IDB source-hash·dag-hash·ABI, échec
  mémoïsé, worker lazy idle-30s) + def.live REC (make(cfg,n)=cache??null → fallback batch
  PAR INSTANCE, instance LIVE dédiée) ; (6d `89c45eb4`) seam engine-core descFor +
  cols.rev bumpé à chaque mutation ; (6e `1afb0efa`+`0c62ce8a`) panneau public flux-panel
  (<dialog>, check live sans binaryen, addToChart) + item toolbar 'flux-script' (λ) lazy.
  Boucle : pass-1 2 LOW (`f3ed6d30` handleCompile(null) + transitoire re-kickable) ; pass-2
  1 LOW (`9e3d0722` frère-throw) ; pass-3 1 LOW (`f2cc5902` résout-null) ; pass-4 1 LOW
  (`69efa826` safeAttach bytes-garbage — lignée transport close 4 variantes) ; pass-5 1 LOW
  (`7f73763d` entry.hash source non-string) + territoire neuf métier CLEAN ; pass-6 CLEAN
  franc ; pass-7 CLEAN + audit table as-built. Décisions owner : panneau PUBLIC minimal,
  merge UNIQUE après étape 7, CSP/CI séparés (DESIGN-flux-wasm-runtime §1.4). NON câblé
  (nommé) : esbuild worker-chunk = merge-time. **Baselines au sceau : 234 node + 6 browser
  + tsc main/worker/codex 0 + layer-law 410 + npm run check complet.**
- **✅ ÉTAPE 7 CLOSE (2026-07-03, 2 CLEAN consécutives — passes 6-7 ; sceau `69ed458a`)** :
  format de distribution `.fluxpack` + mode d'émission param-RUNTIME + gate rebuild
  (DESIGN-flux-wasm-runtime §2). Sous-livrables : (7a `470826a2`) mode param-runtime dans
  emitDagWasm — UN module sert tous les knobs (bloc de params mémoire, état aux BORNES, reset
  clampe = inputVal, $step dérive les scalaires inline ; mode const éditeur BYTE-IDENTIQUE) ;
  (7b `6cd1fb1f`) conteneur ZIP DÉTERMINISTE (STORED/trié/epoch-0 + reader durci TOTAL) +
  manifeste JCS (RFC 8785, own-property, distribution open/closed/licensed) ; (7c `4404b446`)
  compileDagWasmPack (gate à SWEEP de params) + loader SÉCURISÉ (allowlist de SECTIONS wasm
  avant instanciation + scan mémoire min=max + allowlist imports/exports) ; (7d
  `5fc209b7`+`ea97cfda`) writer buildFluxPack + reader openFluxPack (wasmHash scellé + det
  épinglé) + CLI scripts/flux-pack.mjs + LA gate rebuild (2 builds process-séparés
  byte-identiques ≡ golden `af46fe97…`) ; (7e `c9fc4454`) verifyPack (translation-validation
  consommateur : interp(IR) vs wasm à l'octet — un pack qui MENT démasqué). Boucle 7 passes,
  ~9 findings : deux CLASSES de sécurité de la surface non fiable NEUVE — (A) DoS/allocation
  (multi-mémoire→nœuds→colOffsets, fermée par ÉNUMÉRATION : tout multiplicateur non fiable
  borné O(1)) ; (B) parité de forme verifyPack (colonnes→kind→noms→label, fermée par
  COMPLÉTUDE). Décisions owner gravées : §2.4 RECADRÉE (sandbox = socle, IR/verifyPack =
  PROSPECTIF, pas la sécurité), §2.7 licensed (chiffré, hooks de format), §2.8 obfuscation
  (packs OPAQUES only, déterministe/épinglé), src/main.flux optionnel, frontière de garantie
  verifyPack (valeurs+forme, PAS la présentation manifeste). Différés NOMMÉS : serveur de
  clefs/AES, ed25519, obfuscateur, Worker+watchdog d'EXÉCUTION, harnais loader-fuzz dédié, UI
  éditeur, sanitization icône. **Baselines au sceau : 275 node + 6 browser + tsc
  main/worker/codex 0 + layer-law 415 + golden cross-process + npm run check complet (1
  flaky PRÉ-EXISTANT hors-périmètre : bootstrap CI §10 game/stats).**

## P2 — tranche verticale (plan d'origine, pour référence)

Séquence (chaque étape = boucle de revues adversariales, clôture à 2 CLEAN CONSÉCUTIVES — directive user 2026-07-02, même barre que P1/P0) :
1. **DAG IR** : AST typé → DAG (nœuds = ops/kernels/sources/sinks, arêtes = flux) ;
   causalité RÉELLE (scan/[Delay]/@-resample legality), plan mémoire A13 (pic-de-vivant,
   fenêtres allouées d'avance), na-flow par-nœud (raffine le maybeNa conservateur — les
   frontières « whole-record » et « params lambda sans provenance » de l'as-built).
   Le comptage maxNodes bascule AST→DAG ici. Surface d'entrée : inferProgram gagne une
   sortie STRUCTURÉE (node→kind map ; topBinds privé aujourd'hui — notes API pass-12).
2. **Interpréteur de DAG** : exécution barre-par-barre, REC incrémental (state par nœud),
   canonical-na aux frontières de stockage (spike étape-0 = germe : spike/det-ident/).
3. **~10 kernels** : ema/sma/rsi/… routés det-math ; ⚠ det-math n'exporte que detLog/detPow
   scalaires → ajouter exp/sin/cos/tan/atan/atan2 (det-transcend.ts + scripts/build-det-math.mjs,
   voir mémoire projet). Byte-identité I6 vs les kernels natifs indicators/ = le harnais.
4. **Branchement chart** : createChart + un puits plot (PAS de gel de contrat — décision
   user : s'adapter à la surface vivante, rework accepté).
Relire AVANT de commencer : docs/HANDOFF-flux-P1.md (étapes D/E/F du plan d'origine),
docs/DESIGN-flux-lang.md §5 (DAG/exécution) + §7 (optimiseur/budgets/gates), la mémoire
projet (gotchas det-math/binaryen pinned), et les « P2 API notes » de l'as-built.

## Où on en est (archive session 1-2)

- **Worktree ISOLÉ** : `<worktree>/m0trading-fluxlang`, branche `flux-lang`.
  JAMAIS éditer `m0trading-game-draft` (partagé). CHEMINS ABSOLUS partout.
- **Étape 0 (spike byte-identité)** : PROUVÉ, clos 2 passes (`spike/`, voir mémoire).
- **P0 (grammaire Lezer 0-conflit + corpus + AST)** : clos 2 passes — MAIS re-validation
  dédiée à rigueur P1 planifiée = tâche **#9** (post-#8).
- **P1 (treillis + inférence)** : implémenté (`flux/lang/{kinds,infer,ast,parse}.ts`) et
  dans la **boucle de revues « jusqu'à parfait »** (directive user) : cible = **2 passes
  CLEAN consécutives d'angles distincts**. Passes 1→9 faites, **35 findings tous purgés**
  (9→7→4→2→3→1→2→3→1), chaque fix a son test-qui-mord (audit pass-9 : 10/10 + assert durci).
  Dernier commit : `b62d3153`. **PROCHAINE ACTION = lancer la pass-10 (candidate CLEAN 1/2).**
- **Gates à chaque commit** : `npm run typecheck` (tsc strict) + les 3 suites
  (`node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test flux/lang/kinds.test.mjs
  flux/lang/infer.test.mjs flux/lang/parser.test.mjs` — ~90 verts, build grammaire 30-70 s
  au 1er parse) + `npm run lint:layers`. Goldens : 3 couches (CST, AST, DIAGNOSTICS) —
  refresh REVIEW-GATED (`GOLDEN_UPDATE=1` seulement après justification, un golden créé
  aveuglément bénit les bugs — leçon récidivée 3×).

## Le protocole de boucle (rôdé sur 9 passes)

1. Lancer UN agent relecteur (`Agent`, `model: opus`, background) avec le squelette ci-dessous.
2. À son verdict : purger TOUS les findings (fix racine, jamais symptôme) + test de
   régression = la preuve exacte du relecteur + gates + commit (message détaillé FR).
3. Mettre à jour la table « Review loop » de l'as-built (+ y adjuger en « deliberate
   boundaries » ce qui est un choix, pas un bug).
4. Relancer. CLEAN ⇒ pass suivante = confirmation ; 2 CLEAN consécutives ⇒ P1 CLOS.
5. Règle user durable : **tout ce que rien ne bloque se corrige MAINTENANT**
   (`feedback_fix_now_never_defer`) ; un différé = bloqueur RÉEL nommé. Tensions internes
   de spec (exemples vs normatif) : corriger la prose de la spec directement.

### Squelette de prompt relecteur (adapter N, commits, angles)

> Tu es un relecteur adversarial mais HONNÊTE — 0 nit manufacturé ; « CLEAN » est un verdict
> légitime et ATTENDU si c'est propre (boucle P1 : 9→7→4→2→3→1→2→3→1 findings, TOUS purgés ;
> tu es candidate CLEAN {1/2|2/2}). Ne fabrique RIEN ; prouve tout par exécution. PASS-{N}
> du step P1 de Flux. NE MODIFIE RIEN. Spec FIGÉE.
> CONTEXTE. Worktree <worktree>/m0trading-fluxlang (dernier commit {H}).
> Spec docs/DESIGN-flux-lang.md §3.2 (l.88-337) + §4.2 (553-580). Décisions ACTÉES +
> frontières délibérées + trail = docs/HANDOFF-flux-P1-asbuilt.md (LIS EN PREMIER, ne
> re-litige rien). Code flux/lang/{kinds,infer,ast}.ts + 3 suites + corpus/golden-{ast,diag}.
> LIS tout le code.
> HORS-SCOPE (tracké/acté) : #6 docLink ; #8 flatten+pregen (post-boucle) ; #9 boucle P0 ;
> asset-tags A9 ; canvas/APP non typés ; A13/causalité-DAG=P2 ; catalogue partiel sauf kind
> FAUX ; WarnBoundsØ/WarnNaNChain ; cvMax à travers − ; frontières délibérées de l'as-built.
> ANGLES : 1. CONTRE-VÉRIF pass-{N−1} (exécute chaque preuve : {liste}). 2. {batterie neuve
> — jamais reprise d'une passe antérieure}. 3. Balayage libre court.
> EXÉCUTE : cd <worktree>/m0trading-fluxlang && node
> --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test flux/lang/kinds.test.mjs
> flux/lang/infer.test.mjs flux/lang/parser.test.mjs (baseline ~90 verts) + scripts /tmp
> (imports .ts absolus ; réutilise le process, 1er parse 30-70 s). PROUVE chaque finding.
> FORMAT : VERDICT: CLEAN ou N findings ; [SEV] fichier:ligne — description + PREUVE + fix
> 1 ligne. Section « CONTRE-VÉRIF PASS-{N−1} : confirmés/non ». 3 lignes sur le solide.

Batteries DÉJÀ consommées (ne pas répéter) : fidélité règle-par-règle §3.2 ; principalité/
na/règles-jamais-testées ; métamorphique+hostile+catalogue-nominal ; interactions-entre-fixes ;
interactions-du-batch ; audit-phrase-par-phrase+galerie §4.4+mutation-lite ; audit goldens-diag
+ coins jamais balayés ; MATRICE flags 25×5 ; fermeture-de-classe+audit-couverture+hostiles-mixtes.
Pass-10 : contre-vérif pass-9 (les 3 réducteurs HO → ErrTotalMatch ; bras na fourni → clean ;
corps sûr → clean ; assert durci) + retours de builtins × flags (le trou pass-9 : balayer les
`ret` closures du CATALOGUE — records/vecs contenant variants ?) + libre.

## Après la boucle P1 (ordre ACTÉ, tâches harness #8/#9)

1. **#8** : ré-encoder la chaîne binaire de `flux.grammar` à l'idiome Lezer plat
   (`BinaryExpr { expr !prec op expr }` + @precedence) en PRÉSERVANT les strates nb* des
   positions mixtes (§4.1.4 pt 6) — cause : ~17 frames LR/terme → `Rec.CutDepth=8400`
   (@lezer/lr dist:1437) force-réduit vers ~500 termes (repros scratchpad bisect*.mts,
   voir tâche #8). + **parser pré-généré** (build script + artefact ; gate 0-conflit
   maintenue : CI rebuild + assert fraîcheur). Goldens CST à régénérer (review-gated).
   Test de sortie : 800 termes plats parsent propre.
2. **#9** : boucle P0 dédiée à rigueur P1 (fidélité EBNF production/production ; tokenizers
   vs ensembles NORMATIFS §4.1.1/§4.1.4 — écrire le check machine « continuateurs =
   complément de ⋃FIRST(item) » vs le set hard-codé ; C1-C35 un par un ; lowering) —
   2 passes clean consécutives.
3. **P2 — tranche verticale** (le MVP) : AST→DAG IR (+ A13 plan mémoire, causalité scan/@,
   maybe-na flow réel) → interpréteur de DAG sur barres → ~10 kernels (ema/sma/rsi) routés
   det-math → branchement chart (`createChart`, un puits plot ; PAS de gel de contrat —
   décision user : s'adapter à la surface vivante) → preuve « RSI+EMA calcule JUSTE et
   S'AFFICHE » + I6 byte-identité vs kernels natifs (le spike `spike/det-ident/` est le
   germe du harnais I7). Relire docs/HANDOFF-flux-P1.md (étapes D/E/F) + mémoire
   `project_flux_lang_impl` (gotchas : det-math n'exporte que detLog/detPow scalaires —
   ajouter exp/sin/cos/tan/atan/atan2 via det-transcend.ts + scripts/build-det-math.mjs).
4. Issue **#6** (docLink §17) s'ouvre avec la première page doc (P6).

## Gotchas récurrents (payés cher, ne pas re-payer)

- TS strip-only : PAS de parameter-properties ; types → `import type` (crash runtime sinon).
- Feuilles mot-clé + commentaires = nœuds Lezer : jamais slicer le source positionnellement
  (landmarks `getChild('in')`/`ARROW` + gapScan masque-commentaires).
- Flags Synth (poison/maybeNa/affine) : TOUT nouveau chemin (éliminateur OU retour de
  builtin) doit décider explicitement transmettre/absorber — la classe a produit 8 findings.
- `%` en zsh : `echo ===` casse ; heredocs python pour les patches multi-lignes.
- Relecteur en vol = ne pas éditer les fichiers qu'il lit ; SendMessage sur l'agentId pour
  le relancer après un 529 (efficace, contexte conservé).
- Amend pour insérer le hash du commit courant dans un doc = le hash change ; référencer
  au commit SUIVANT.

## #14 — étape 4bis PRÉSENTATION (plan détaillé, spec FIGÉE §3.2.6 règle 6 + §3.2.8 A6)

Le DERNIER jalon de la tranche verticale. ENTIÈREMENT spécifié (pas de choix de design ouverts) :
§3.2.6 l.257 (règle 6) énumère les overrides authorés du bloc de `plot`/`fill`/`mark` ; §3.2.8 A6
+ §4.1 l.420 (`colorBarsStmt = "color" "bars" ":" condExpr`) le bar-coloring. « 0 production
neuve » — les props sont des `propEntry` du bloc générique déjà parsé.

ÉTAT DE DÉPART (constaté) : l'AST porte `style: BlockItem[] | null` sur Plot/Fill/Mark/Prim/…
(ast.ts l.121-123) MAIS le sink DAG **laisse tomber `style`** à l'abaissement (dag.ts l.610 :
`{s:'plot', deps, label, kinds, names, from, to}` — pas de `style`). La présentation est dérivée
du SEUL kind (present.ts `presentationFor` + indicator.ts `sinkPresentation`/
`derivePackPresentation`). La sorte `color` EXISTE au treillis (kinds.ts l.79 `{k:'color'}`, COLOR,
`color==color→signal`) mais AUCUNE valeur couleur au runtime (rien dans interp.ts) — les
*valeurs* couleur sont à bâtir.

DEUX ARCS (séquence, chacun boucle 2-CLEAN + merge) :

**#14a — overrides MÉTADONNÉES (borné, pas de valeur runtime neuve).** Faire SURVIVRE `style`
jusqu'au sink (nouveau champ `SinkSpec.present?`), le kind-checker en infer, l'abaisser dans la
présentation :
- placement `{ overlay }` / `{ pane }` (force chart vs pane, supplante le D2) ; `{ scale: own |
  shared }` (+ `[WarnScale]` si `shared` sur un `level`, l.257) ; le kind rend l'override
  intelligent (un `level`/`osc` forcé overlay ⇒ SA PROPRE échelle, axe secondaire).
- cosmétiques passthrough : `{ title: <string> }`, `{ precision: <lit> }`, `{ width: <lit> }`,
  `{ offset: <lit ≥0> }` (offset ≥0 = causalité, kind-checké), `{ style: <enum clos> }`
  (glyphe host-allowlisté `histogram|columns|stepline|area|circles|cross` ; `line` = défaut) ;
  `{ guides: [<level|osc>…] }` (refLines AUTHORÉES, kind-checké level/osc, CANVAS-side ne pilote
  rien — comble le retrait de `hline`).
- kind-checks infer : `guides` items ∈ {level, osc}, `offset` lit≥0, `style` ∈ enum clos,
  `precision`/`width` lit ; `color:` → voir #14b (sorte color). Golden diagnostics + tests
  présentation (un plot avec overrides → present reflète l'override, pas le défaut).

**#14b — la sorte `color` END-TO-END (le gros arc).** Les VALEURS couleur au runtime :
- littéraux/ctors couleur (§4.1 : `color` contextuel ; ctors `Solid(c: color)`… — vérifier la
  surface exacte au §4.6.3 / grammaire) → valeur `color` dans interp ET wasm (encodage RGBA
  u32, un canal de valeur non-f64 — décider le stockage : u32 packé en cellule, gate I7 à
  l'octet comprise).
- le plan couleur `{ color: <color par-barre> }` = `if cond then c1 else c2` (l.257, « MACD hist
  coloré » §15) : une SÉRIE couleur par-barre attachée au sink → colonne couleur data-complete.
- `color bars: <condExpr>` (colorBarsStmt) + le kind `dir` (A6 {-1,0,+1}) colorant les barres :
  lever le SKIP indicator.ts l.257 (`colorBars/dir non rendu v1`) → produire la donnée
  couleur-par-barre (le host la consomme, cf. la frontière « host rend, Flux décide »).
- gate I7 pour les programmes couleur (interp ≡ wasm à l'octet sur le canal couleur) — « la
  gate translation-valide les programmes couleur gratuitement » (le wasm existe).

APRÈS #14 : tranche verticale Flux COMPLÈTE (langage→interp→wasm→compile-navigateur→.fluxpack→
chart→présentation). Reste alors : P5 perf (parqué), P6 docLink (bloqué), P&F/Renko (option),
largeur des kernels, infra marketplace — tous nommés/parqués.

## PROMPT DE REPRISE (à coller dans la session fraîche)

TOUTES les étapes Flux (1-8) sont CLOSES à 2 CLEAN consécutives. Les étapes 1-7 sont
MERGÉES dans wyckoff-game-draft (`024cfc92`, GO owner). L'étape 8 (binaryen COMPILE
in-browser : pass esbuild dédié + fix TLA/buffer du worker) est CLOSE dans le worktree
flux-lang (`9d222411`) et RESTE À MERGER. PROCHAINES ACTIONS :
1. MERGER l'étape 8 flux-lang→wyckoff-game-draft (à CONFIRMER owner — branche partagée ;
   petit merge : build.mjs [Pass A2 esnext dédié + WORKER_IMPORTERS/PRECACHE_EXCLUDED_WORKERS]
   + flux/display/{flux-compiler-worker.ts wrapper, flux-compile-impl.ts NOUVEAU, flux-service.ts
   timeout} + tests/chart/flux-browser-compile.spec.mjs). Post-merge : `npm run build` + browser
   + `npm run check` des DEUX côtés. ⚠ un worktree neuf depuis game-draft doit `npm install`
   (binaryen 130).
2. #14 — étape 4bis PRÉSENTATION (le DERNIER jalon de la tranche verticale) : props de bloc
   authorées + plan couleur + colorBars data-complete. L'AST porte DÉJÀ `style: BlockItem[]` ;
   les `presentationStmts` sont non-abaissés (frontière P3 actée étape-4). La gate I7
   translation-valide les programmes couleur GRATUITEMENT (le wasm existe). Après #14 : la
   tranche verticale Flux est COMPLÈTE (langage→interp→wasm→compile-navigateur→.fluxpack→chart→
   présentation).

RESTE (parqué/optionnel, priorisation owner) : P5 Perf & runtime (optimiseur CSE-global/DCE/
fusion — partie déjà dans dag.ts — + matérialisation fenêtrée+LOD + multi-worker 1≡N + arènes) ;
P6 issue #6 docLink (bloqué) ; représentations P&F/Renko (2 brèches moteur, owner-decided) ;
la LARGEUR (80+ indicateurs, tous les kernels/constructs §10 — expansion incrémentale, même
patron : récurrence native + gate I6). Follow-ups nommés : E2E complet service→worker→chart
contre _dist ; infra marketplace (serveur clefs/AES, ed25519, obfuscateur §2.8, Worker+watchdog
d'exécution, UI éditeur export/import, sanitization icône).

LIS D'ABORD : (1) ce fichier ; (2) docs/HANDOFF-flux-P1-asbuilt.md « P2 step-8 » + « P2 step-7 »
+ tables de boucle ; (3) docs/DESIGN-flux-wasm-runtime.md §1-§2 (dont §2.4 recadrée sandbox=socle,
§2.8 obfuscation) ; (4) mémoire auto project_flux_lang_impl ; (5) le plan #14 (props de bloc
+ couleur ; l'AST style: BlockItem[]).

Worktree ISOLÉ <worktree>/m0trading-fluxlang branche flux-lang, chemins absolus.
Règles inchangées : revue adversariale Opus background après chaque étape, 2 CLEAN consécutives
STRICTES, re-validation après tout fix, fix-now, goldens review-gated, JAMAIS deploy/push sans
go, AUTO-AUDIT « pas de deferred ? » après chaque passe, commits granulaires FR gatés (npm run
typecheck + typecheck:worker + node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test
flux/lang/*.test.mjs flux/display/*.test.mjs flux/pack/*.test.mjs + npm run lint:layers ;
heredocs pour les messages de commit — les backticks zsh cassent). Baselines flux-lang : 276 node
/ browser 1+6 / tsc main+worker+codex 0 / layer-law 416 / build vert. Rapporte à chaque livrable.
