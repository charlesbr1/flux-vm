# HANDOFF — panier micro-items post-merge tranche P (7 items, scellé 2-CLEAN)

> **✅ STATUS 2026-07-12 — #24 SCELLÉ 2-CLEAN (+ 2ᵉ 2-streak de confirmation).** Le diagnostic d'imbrication a
> passé DEUX 2-streaks à ZÉRO finding (ROUND 12+13, puis — après l'item hors-#24 — ROUND 14+15), après les fixes
> round-8 (faux positif frère `a8dcb8a0c`, sur le trunk via `fd01216c2`), round-9 (commentaire), round-11 (perf
> masque O(n²)→O(n), A11-1), et l'item HORS-#24 base-loop `parseFlux` O(erreurs×n)→O(n) (débuts de ligne
> pré-calculés). Gate : tsc 0 · test:flux 863 (2 perfTests opt-in RUN_PERF=1) · oracle 663/0 byte-identique ·
> 9 mutants MI-DIAG-* tués. Détails = notes ROUND en §3. CLÔTURE / AMENDEMENT / FINAL en bas = HISTORIQUE.

**Mission : purger le PANIER MICRO-ITEMS hérité du scellage de la tranche P — 7 défauts
HORS-TRANCHE (pré-existants, découverts par les reviewers de scellage, consignés au §2.9
de docs/HANDOFF-flux-opt-program.md) — chaque item = fix + kill prouvé, la tranche
entière scellée 2-CLEAN à ZÉRO FINDING (toute sévérité), puis merge ff-only dans
wyckoff-game-draft + push.** Précédent exact : la garde moduleCacheCap non-fini
(`1a9aa8de5`), micro-item du même panier historique. Ce chantier est court (7 items,
majoritairement 1-10 lignes chacun) — la rigueur, elle, est entière.

## 0. Setup

1. **Repo : `<historic remote>` — branche : `flux-micro-items`**
   (elle EXISTE sur origin, ce handoff à son tip, basée sur wyckoff-game-draft
   `eb34f6a4c` qui contient la tranche P mergée). AVANT TOUT : `git fetch origin &&
   git rebase origin/wyckoff-game-draft` — le trunk a pu bouger (validation Slice P,
   chantier retrofit) ; rebase + `git push --force-with-lease origin flux-micro-items`.
2. **Oracle byte pristine** : `/tmp/deque-oracle/pristine` (663 cas) doit exister — vérif
   `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/flux-byte-oracle.mjs
   <worktree> /tmp/deque-oracle/pristine compare` ⇒ « 663 cas, 0 échecs ». S'il est
   absent : `git worktree add --detach /tmp/pristine 989f95d03` + symlink node_modules
   + `… flux-byte-oracle.mjs /tmp/pristine /tmp/deque-oracle/pristine dump`.
3. **Gate de référence au point de branche** : `npm run test:flux` = **721 (718 pass +
   3 skips RUN_SLOW)** + `npx tsc --noEmit` = 0 + oracle 663/0. Le compte MONTE avec
   les kills ajoutés — justifier chaque nouveau compte au commit. `npm run check`
   complet réservé au merge (référence au merge de la tranche P : 9366 = 9342+24/0,
   linters durcis).
4. **Catalogue DESIGN-flux-wasm-opt-catalog.md : READ-ONLY** (jamais annoté).
   Historique complet des rounds qui ont découvert ces items :
   docs/HANDOFF-flux-opt-program.md §2.9 (S3-A, S5-A/B, S6-B, S7-A, S10-B).

## 1. LES 7 ITEMS (fix + kill chacun ; ULTRATHINK : vérifier chaque claim SUR PIÈCES avant de coder)

### 1. CLI `--distribution` laxiste [scripts/flux-pack.mjs ~:42 et ~:54]
Toute valeur ≠ `closed` est coercée vers `open` EN SILENCE
(`distribution === 'closed' ? 'closed' : 'open'`) — une typo `--distribution close`
livrerait `src/main.flux` dans le pack (fuite de source, la classe P4-F1). Découvert
S3-A (blame `ea97cfda9`, pré-tranche). **Fix** : validation stricte à la frontière JS —
le patron EXACT déjà posé pour `--label-policy` (flux-pack.mjs:45-47) : valeur ∉
{open, closed} ⇒ `console.error` + `process.exit(2)`, AVANT toute construction.
**Kill** : spawn dans le test CLI de rebuild.test.mjs (le harnais spawnSync y est déjà,
test « CLI frontière rulings ») : `--distribution close` → status 2 + stderr
/invalide/ ; et `--distribution open`/`closed` explicites → status 0 (pas de
régression). Mutant (validation retirée) → rouge → restauré.

### 2. CLI `--out` sans kill [scripts/flux-pack.mjs ~:65 ; rebuild.test.mjs buildOnce]
La suite ne discrimine PAS `--out` : buildOnce demande `--out <tmpdir>/x.fluxpack` qui
COÏNCIDE avec le défaut dérivé de `x.flux` — un mutant qui ignore --out survit (S5-A
obs 4 : sonde `--out /tmp/…/ailleurs.fluxpack` → fichier demandé ABSENT, suite verte).
Ligne pré-existante. **Fix** : rien au code (le câblage est correct) — poser LE KILL :
spawn avec `--out` vers un nom SANS rapport avec la source (`autre-nom.fluxpack`,
autre dossier) + assert le fichier existe AU CHEMIN DEMANDÉ (et pas au défaut).
Mutant (--out ignoré : `const out = srcPath.replace(…)` forcé) → rouge → restauré.

### 3. Garde `nMax` non-fini [seam : wasm-run.ts ~:302 + opts de compile]
Un `nMax` forgé NaN désactive EN SILENCE la validation d'acceptation (`v > NaN` =
false ⇒ aucune période n'est jamais rejetée). Découvert S3-A, re-confirmé S5-B
(claim 7). En produit nMax vient de TARGET_BROWSER/TARGET_SERVER — seam de confiance.
**Fix** : garde patron moduleCacheCap (`1a9aa8de5`) au(x) point(s) d'entrée —
`Number.isFinite(nMax) ? nMax : N_MAX` (retombée au défaut navigateur, conservateur)
OU refus propre ; ULTRATHINK le seam exact (recenser TOUS les lecteurs de nMax :
wasm-run, wasm.ts compile opts, writer, limits — la garde se pose UNE fois au bon
étage, pas partout). ATTENTION MOTEUR : oracle 663/0 OBLIGATOIRE après ce fix (aucun
octet ne doit bouger — la garde ne touche que le chemin forgé). **Kill** : test à nMax
forgé NaN → le comportement GARDÉ (rejet des périodes > N_MAX redevient actif) ;
mutant (garde retirée) → rouge → restauré.

### 4. Fuzz échantillon #1538 [seed 1291 ; générateur P2.9 vs parser lezer]
`RUN_SLOW=1 FUZZ_SEED=1291 node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON
--experimental-strip-types --test src/flux/lang/grammar-fuzz.test.mjs` → l'échantillon
#1538 (seed dérivé 662750752) produit un programme que parseFlux REJETTE (erreur au
DERNIER caractère, `{from:490,to:490,line:4,col:427}`). Bissection déjà faite (S5-A
obs 1) : parens équilibrées (profondeur ≤ 5), chaque branche cond/then/else parse OK
isolément ET par paires — seule la combinaison TRIPLE-imbriquée échoue : signature d'un
budget GLR / récupération lezer, pas d'une construction illégale. PROUVÉ pré-existant
(échec byte-identique à la base 50b1d8457). **Fix** : investiguer et trancher le côté —
(a) parser (config lezer : budget/ambiguïté — ATTENTION : toute modif du parser exige
oracle 663/0 + goldens parser [artefact regen byte-identique, parser.test] + les seeds
fuzz déjà faites re-vertes : 11/47/313/89/557/733/911/1789/2027) OU (b) générateur
(borner la profondeur d'imbrication émise + documenter POURQUOI le programme est
au-delà du budget accepté — un carve-out consigné, pas un tapis). Livrable : cause
racine écrite + le seed 1291 passe 3/3.

### 5. Message de repro du fuzzer muet [grammar-fuzz.test.mjs, bloc repro]
Quand le fuzz échoue, le message affiche `errors[0]?.message` = **undefined** —
ParseError = `{from,to,line,col}` SANS champ message (S5-A obs). **Fix** : imprimer les
champs structurés (from/to/line/col + extrait de source autour de l'offset). Trivial,
test-only. **Kill** : pas de mutant requis (harnais de diagnostic) — démontrer le
nouveau message sur l'échantillon #1538 AVANT que l'item 4 ne le fasse passer (ordre
conseillé : 5 avant 4, le diagnostic servira l'investigation).

### 6. Commentaire périmé merged-bench:127 [scripts/flux-merged-bench.mjs:127]
« réf. calibration 0.051 ns … bande stricte ±25 % ([0.060, 0.100]) » —
auto-contradictoire (0.051·1.25 = 0.064 ≠ 0.100 ; la réf réelle de cette bande est
0.080, documentée lignes 128-132 et dans l'en-tête :19-21). Pré-tranche (S6-B).
**Fix** : corriger le commentaire (réf 0.080), UNIQUEMENT le commentaire — les seuils
exécutables (:164) sont déjà justes. Doc-only, zéro comportement.

### 7. Ceinture du plancher cap < 1 [flux-service.ts:553 — OWNER GO 2026-07-11]
Le plancher `Math.max(1, ·)` du cap du cache de modules (pré-existant) n'a AUCUN kill
pour un cap forgé < 1 : mutant « plancher retiré » survivant (S7-A obs 1) — sous
mutant, cap 0.5 ⇒ éviction permanente ⇒ cache désactivé en silence (perf-only, le make
sert toujours). **Fix** : rien au code — poser l'assert dans flux-service.test.mjs
(patron du test « moduleCacheCap NON-FINI », discriminant ORDRE-INSENSIBLE : sous cap
forgé 0.5, N registers puis N makes ⇒ hits = 1 EXACTEMENT [plancher ⇒ cap 1 ⇒ un seul
module en cache] ; sous le mutant : hits = 0). Mutant (Math.max(1,·) retiré) → rouge →
restauré. ATTENTION flaky : réutiliser le discriminant ordre-insensible (leçon S6-A F1
— jamais « le 1er enregistré est évincé »).

## 2. LA MÉTHODE (identique au programme d'optim, non négociable)

1. **ULTRATHINK par item** : relire la consignation d'origine au §2.9 du handoff
   opt-program, vérifier le claim SUR PIÈCES (le code a pu bouger depuis le relevé),
   recenser les consommateurs du point touché.
2. **Un commit granulaire PAR ITEM** (pathspec, jamais -A ; message via `-F
   /tmp/msg.txt`) — l'item 5 peut précéder l'item 4 (diagnostic d'abord).
3. **Gates par item** : tsc 0 + `npm run test:flux` VERT TOTAL (compte justifié) ;
   oracle 663/0 dès qu'un fichier moteur est touché (items 3 et 4-côté-parser) ;
   les seeds fuzz historiques re-vertes si le parser/générateur bouge (item 4).
4. **Mutants** : chaque kill posé est PROUVÉ (mutant → tsc 0 → suite/test rouge →
   restauré chirurgicalement, `git diff` final vide, tags neufs MI-1..n — ne pas
   réutiliser les tags M-*/MX*/M2-M10-* consommés, inventaire au §2.9 opt-program).
5. **SCELLAGE 2-CLEAN de la tranche entière** (les 7 items) : 2 rounds consécutifs
   zéro-finding TOUTE sévérité — chaque round = 2 revues adverses A
   (mécanismes/mutants) + B (intégration/doc-vs-code/hygiène) en PARALLÈLE sur clones
   git SÉPARÉS (`git clone --local --no-hardlinks -b flux-micro-items <worktree>
   /tmp/mi-review-a` idem `-b`, symlink node_modules — JAMAIS rsync, agents INTERDITS
   du worktree principal) ; tout finding ⇒ fix immédiat + consignation + commit + push
   + streak à 0.
6. **MERGE** (après 2-CLEAN) : fetch ; rebase sur origin/wyckoff-game-draft DU JOUR +
   push --force-with-lease ; re-gate complet (`npm run check` + test:flux + oracle) ;
   MÊME INVOCATION : re-fetch (fenêtre de course) + tip immobile + WIP=0
   (`--untracked-files=no`) + checkout wyckoff-game-draft + ff-only origin + ff-only
   flux-micro-items + push + retour. Tip re-bougé pendant la fenêtre ⇒ retour au
   rebase, JAMAIS de ff sur base périmée.
7. **Zéro différé** ; optionnel ⇒ surfacer et demander à l'owner ; consigner chaque
   item purgé dans CE handoff (§3 ci-dessous, à créer au fil de l'eau).

## 3. JOURNAL D'EXÉCUTION (item par item, rounds, verdicts)

**Setup (2026-07-11)** : `flux-micro-items` rebasée sur origin/wyckoff-game-draft (381e2afd6,
workstream DP-3 chart — ZÉRO overlap flux, rebase 1/1) → `76fc436b1`, push --force-with-lease.
Gate de référence au point de branche : test:flux 721 = 718+3, tsc 0, oracle 663/0.

**Items purgés** (ordre 6 → 5 → 1 → 2 → 7 → 3 → 4 ; 5 avant 4 [le diagnostic sert l'investigation]) :

1. **Item 6** (`6348ca07f`, doc-only) — commentaire ancre merged-bench:127 : 0.051 → 0.080
   ([0.060,0.100] = 0.080·0.75..1.25, réf post-O4b lignes 129-131). Pas de mutant (comment).
   Gates : tsc 0, test:flux 721 (∉ glob).
2. **Item 5** (`9feaac5d5`, test-only) — repro fuzzer : ParseError {from,to,line,col} SANS
   `.message` (« undefined ») → formateur structuré + extrait ⟨ICI⟩. Démontré sur #1538 (sert
   l'item 4). Pas de mutant (harnais). Gates : tsc 0, test:flux 721.
3. **Item 1** (`83f85fae5`) — CLI --distribution strict : coercition silencieuse ≠closed→open
   (typo `close` livrait src, P4-F1). Validation frontière (patron --label-policy) : exit 2.
   Kill dans rebuild.test « CLI frontière rulings ». **MI-1** (garde→false) → rouge → restauré.
   Gates : tsc 0, test:flux 721 (test existant).
4. **Item 2** (`c5c19433c`, test-only) — routage CLI --out : buildOnce --out coïncidait avec le
   défaut (mutant --out-ignoré survivait, S5-A obs 4). Nouveau test : --out sans rapport + assert
   chemin demandé + absence au défaut. **MI-2** (--out débranché) → rouge → restauré. test:flux 722 (+1).
5. **Item 7** (`88881ba99`, OWNER GO, test-only) — ceinture cap<1 du cache de modules :
   Math.max(1,·) sans kill (S7-A obs 1). Nouveau test (patron NON-FINI, discriminant
   ORDRE-INSENSIBLE S6-A F1) : cap 0.5 planché ⇒ hits=1 exact. **MI-7** (plancher retiré) ⇒ hits=0
   → rouge → restauré. test:flux 723 (+1).
6. **Item 3** (`09d8c13b4`, MOTEUR) — garde nMax non-fini : nMax forgé NaN désarmait `len/v>NaN`
   (aucune longueur > N_MAX rejetée, S3-A/S5-B). Garde `Number.isFinite(nMax)?nMax:N_MAX` posée
   UNE fois par VOIE (resolveDag CONST + attachCompiledFlux/badPeriod RUNTIME) ; autres lecteurs
   sûrs (toolchainCachePreimage throw déjà, TARGET_* finis). Kill 2 jambes cross-target
   (wasm-runtime.test). **MI-3a** (resolveDag) + **MI-3b** (attach) → chaque jambe rouge → restaurés.
   ORACLE 663/0 BYTE-IDENTIQUE (la garde ne mord que le forgé). test:flux 724 (+1).
7. **Item 4** (`c0334d10e`, générateur) — fuzz #1538 (seed 1291) : budget GLR du parser lezer sur
   ternaires imbriqués ÉQUILIBRÉS (les DEUX bras ⇒ explosion des états ⇒ rejet @490 col 427).
   CONSTRUCTION LÉGALE (flux.grammar:198) — limite d'IMPLÉMENTATION parser, pas du langage. DÉCISION
   owner : côté GÉNÉRATEUR (parser INTOUCHÉ ⇒ oracle/goldens/re-green-seeds évités), borne
   TERN_MAX_NEST=2 (carve-out consigné). Seed 1291 passe **3/3** ; 9 seeds historiques
   (11/47/313/89/557/733/911/1789/2027) RE-VERTES 3/3 ; fast-lane défaut vert. **MI-4** (cap 2→99)
   → seed 1291 rouge au MÊME #1538 → restauré. test:flux 724.

**Tags mutants neufs** : MI-1, MI-2, MI-3a, MI-3b, MI-4, MI-7 (MI-5/MI-6 sans mutant : doc/harnais).
Aucun tag M-*/MX*/M2..M10-* réutilisé.

**Gate au tip 7-items** (`c0334d10e`) : tsc 0 · test:flux 724 = 721+3 · oracle 663/0 byte-identique.
ZÉRO différé.

### Rounds de scellage 2-CLEAN

**ROUND 1 — DIRTY (A 1 MEDIUM ; B CLEAN) → STREAK 0.**
- **B (intégration/doc-vs-code/hygiène) CLEAN** : journal ≡ commits/diff (7 hashes résolus,
  ordre exact 6→5→1→2→7→3→4), compte 724=721+3 re-vérifié en clone, comptes par-item justes,
  commentaires (items 3/4/6) ≡ code, tags MI-* neufs (zéro réutilisation M-*/MX*), scope = 9
  fichiers attendus, catalogue DESIGN READ-ONLY.
- **A (mécanismes/mutants) 1 MEDIUM (finding A)** : la garde nMax de l'item 3 était INCOMPLÈTE
  — resolveDag/badPeriod ne couvraient PAS `validateDagShape` (borne de délai `n > nMax`,
  dag-validate:47), atteinte par emitDagWasm(via compileDagWasm)/compileDagWasm*/optimizeDag/
  mergeDags avec le nMax BRUT de l'appelant. PROUVÉ : `plot close[50000]` lowered-serveur, sous
  nMax=NaN → ÉMIS 11.7 Mo (comportement SERVEUR, pas le défaut N_MAX conservateur promis par
  l'invariant du fix). Frères de même classe : `runDag` (interp:420), `makeLive` (interp-live:637).
  **Fix** : garde `Number.isFinite(nMax)?nMax:N_MAX` aux 3 lecteurs manquants (validateDagShape
  + runDag + makeLive) — les 5 lecteurs `> nMax` sont désormais tous gardés. 3 jambes de test
  neuves (DÉLAI/INTERP/LIVE) ajoutées → test item 3 à **5 jambes** ; mutants **MI-3c**
  (validateDagShape) / **MI-3d** (runDag) / **MI-3e** (makeLive) : chacun posé → sa jambe ROUGE →
  restauré. ORACLE 663/0 BYTE-IDENTIQUE (les gardes ne mordent que le forgé). [infer/dag
  `> this.nMax` front-end : rattrapés EN AVAL par ces gardes — pas de gap vif.]
- **Correction item 4 (round 1, suite d'une question owner)** : la CAUSE RACINE du budget parser
  était MAL caractérisée (« seul l'imbriqué équilibré explose, linéaire OK ») — mesure : c'est un
  budget de ~15-31 nœuds CONDITIONNELS par expression, INDÉPENDANT de la forme (linéaire-31
  échoue AUSSI [12 OK, 31 FAIL] ; if/then/else dès 14 imbriqués ; l'équilibré atteint juste le
  compte à profondeur plus basse). Commentaire grammar-fuzz réécrit ; le fix TERN_MAX_NEST=2 reste
  INCHANGÉ (empiriquement robuste : 10 seeds neufs verts [revue A] + plafond ctx.nodes≤35).
- Gates après fix : tsc 0 · test:flux 724=721+3 · oracle 663/0 · seed 1291 3/3. STREAK 0 →
  round 2 = 1er candidat 2-CLEAN.

**ROUND 2 — DIRTY (A 2 LOW ; B 1 LOW) → STREAK 0.** (sur aefcdde7c ; 1er candidat 2-CLEAN)
- **A (mécanismes/mutants) 2 LOW** :
  1. **loader.ts:90 — 6ᵉ lecteur `> nMax` non recensé au round 1** : `const envNMax = opts?.nMax ?? N_MAX` — `??` ne capture PAS NaN ⇒ `maxLen > NaN` = false ⇒ le loader-gate `§3.2.7` était DÉSARMÉ sous un `opts.nMax` forgé NaN. PROUVÉ : `openFluxPack(serverPack, {nMax:NaN}).ok === true` (pack SERVEUR maxLen 50000, module ≈2,8 Mo, CHARGÉ sur cible navigateur). **Fix** : `let envNMax = …; if (!Number.isFinite(envNMax)) envNMax = N_MAX;` (repli conservateur, miroir des 5 gardes moteur). Jambe neuve dans le test loader-gate existant (writer.test.mjs) ; mutant **MI-loader** : posé → jambe `nMax forgé NaN REFUSE` ROUGE → restauré.
  2. **interp-live.ts:649 — anneau par-délai non borné** : la garde `makeLive` du round 1 réarmait `badLen` (PÉRIODES de kernel) mais PAS l'anneau `st.ring = new Float64Array(node.o.n)` (DÉLAIS). Un dag forgé/serveur atteignant `makeLive` sans passer par `validateDagShape` (la voie d'émission SEULE gardée) sur-alloue : `close[50000]` sous navigateur alloue un anneau 50000 pendant que `validateDagShape` le rejette ; `close[2e8]` sous nMax=NaN ≈ 1,6 Go. **Fix** : borne `!Number.isInteger(n)||n<0||n>nMax` AVANT l'alloc (miroir EXACT de `validateDagShape` dag-validate:47 — rejet propre, totalité préservée, pas de RangeError). 6ᵉ jambe (DÉLAI-LIVE) au test item 3 ; mutant **MI-live-delay** : posé → jambe ROUGE → restauré. [`runDag`(batch) SÛR : le délai réutilise la colonne data-length interp:507 ; voie d'émission gardée. LOW — non atteignable en prod.]
- **B (framing/doc) 1 LOW** : le commentaire item 4 (grammar-fuzz) restait imprécis (« budget de conditionnels INDÉPENDANT de la forme », « if à 14 ») — mesures owner-driven : la cause n'est NI le conditionnel NI la forme mais un **budget de PILE d'analyse ~100-125 nœuds dans UNE chaîne de PARENTHÉSAGE imbriqué** ; chaque forme l'épuise à un coût/niveau ≠ (parens nues ~125, `(x+0)` ~42, ternaire ~21, `if` EMBALLÉ ~14, `if` NU ≥200). Le « if à 14 » ne vaut que EMBALLÉ ; le compte de nœuds au point de rupture est ~constant, le seuil de profondeur chute quand le coût/niveau monte. Le fuzzer emballe chaque ternaire ⇒ ternaires imbriqués = parens imbriquées. **Fix** : commentaire réécrit au cadre pile-parenthèses ; `TERN_MAX_NEST=2` INCHANGÉ (le fix reste correct — la chaîne de parens générée reste sous le budget).
- Gates après fix : tsc 0 · test:flux 724=721+3 (jambes ajoutées à des tests EXISTANTS — compte inchangé) · oracle 663/0 BYTE-IDENTIQUE (gardes loader/live sur voies forgées seules) · les 2 mutants (MI-loader, MI-live-delay) prouvés mordre. STREAK 0 → round 3 = nouveau 1er candidat 2-CLEAN.

**ROUND 3 — CLEAN (A CLEAN ; B CLEAN) → STREAK 1.** (sur 8b5eeaaae ; 1er candidat 2-CLEAN)
- **A (mécanismes/mutants) CLEAN** : chasse au 7ᵉ lecteur `> nMax` / site d'allocation non gardé — AUCUN. Traçage complet : les 7 lecteurs (resolveDag/badPeriod/validateDagShape/runDag/makeLive-badLen/makeLive-délai/loader) tous gardés ; `implicitLenHi` hard-cappé `Math.min(…, N_MAX)` (limits:64) ; builders de corpus-gate en aval de validateDagShape+resolveDag ; poids-kernel `Float64Array(period)` sur len déjà `badLen`-checké ; delay batch (interp:507) n'alloue RIEN sur n (memory-safe par construction). Les 2 mutants (MI-loader, MI-live-delay) re-posés → mordent → restaurés. item-4 : nombres re-mesurés via parseFlux (parens nues 125, ternaire 21, `if` NU >300) — cohérents avec « compte-nœuds ~constant, coût/niveau variable ». test:flux 724 · oracle 663/0.
- **B (intégration/doc/hygiène) CLEAN** : journal ROUND 2 ≡ diff 8b5eeaaae (3 findings, file:line, code des fixes, tags, « jambes dans tests EXISTANTS → compte inchangé », gate) ; 0 bloc `test(` net ajouté ; compte 724=721+3 re-vérifié ; item-4 spot-check parseFlux (bare 124→125, ternaire 20→21, `if` nu >400) — cadre pile-parenthèses exact ; scope = exactement les 6 chemins attendus ; tags MI-loader/MI-live-delay uniques (zéro collision) ; hygiène nette (ni debug, ni `.only/.skip`, ni TODO, ni mojibake).

**ROUND 4 — CLEAN (A CLEAN ; B CLEAN) → STREAK 2 = 2-CLEAN ✅.** (sur 8b5eeaaae, code tip IMMOBILE depuis round 3 ; 2ᵉ candidat, angles délibérément ≠ round 3)
- **A (interactions/régressions) CLEAN** : le nouvel early-return `makeLive` préserve la TOTALITÉ (rejet avant l'alloc, état local GC'd, type `LiveEngine|{ok:false}` intact) ; AUCUN faux-positif (délais légitimes ≥1 et ≤nMax — n=0 folded dag:821, infer borne :969-971) ; parité batch/live intentionnelle et bénigne (makeLive rejette le délai forgé, runDag batch NaN sans alloc — les deux memory-safe, divergence sur dags FORGÉS seuls, jamais légitimes). Walk-back des allocations depuis chaque `new Float64Array`/`pages`/`capacity` : pack borné par `MAX_POLICY_PAGES` (512 Mo) INDÉPENDAMMENT du gate nMax, unzip cappé 64 Mo. Ordre du gate loader correct (avant compile/instanciation ; maxLen validé int≥0 avant confiance). Mutants re-posés → mordent. test:flux 724 · oracle 663/0 · fuzz seed 1291 3/3.
- **B (tranche entière/merge-readiness) CLEAN** : gates ré-exécutés indépendamment (tsc 0 · oracle 663/0 · test:flux 724=721+3 · fuzz 1291 3/3) ; §3 cohérent bout-en-bout (compte stable 724, tags jamais réutilisés, progression 5→6 jambes corroborée) ; les 7 items INTACTS à HEAD (aucun fix défait par un commit ultérieur) ; chaîne 76fc436b1..HEAD = exactement les 10 commits attendus (0 merge/fixup/revert) ; 14 fichiers, 0 stray/WIP/debug. (Rappel : wyckoff RED sur DP-3 lint:layers — hors flux, owner-held.)

**═══ SCELLAGE 2-CLEAN ATTEINT (rounds 3+4, A+B, sur 8b5eeaaae). ═══**
Note latente (non-finding, remontée par les revues) : `runDag` batch ne garde pas les délais forgés (NaN sans alloc — memory-safe, pas un OOM comme l'anneau makeLive) ⇒ asymétrie de forme (NaN vs `{ok:false}`) sur dags forgés seuls. Décision owner : AJOUTER une **ceinture de parité runDag** (item séparé, propre kill+seal) APRÈS le merge sync, puis le **diagnostic parser #24**.

### Merge sync #1 (post-2-CLEAN) — FAIT
`c0caf86b3` (2-CLEAN) merge-syncé avec `origin/wyckoff-game-draft` (avait avancé 381e2afd6→**48592a1ae**, 55 commits : DP-3 chart + chantier retrofit flux mergé). Merge PROPRE (`2b3aad7df`, 2 parents ; seuls rebuild/writer.test.mjs se recouvraient, auto-mergés en régions disjointes). `wyckoff-game-draft` ff→`2b3aad7df` ; les 2 refs origin POUSSÉES et EN SYNC à `2b3aad7df`. Gate du tree mergé : **`npm run check` VERT bout-en-bout** (12 gates statiques ✓ + test:unit 9518, 0 fail) · test:flux 833 (830+3) · oracle 663/0 byte-id. **⇒ Le blocage DP-3 lint:layers qui tenait Slice P est RÉSOLU** (corrigé par les 55 commits wyckoff — Slice P dé-holdable, décision owner).

### Item post-2-CLEAN — CEINTURE DE PARITÉ runDag (délai forgé) — FAIT (sur 2b3aad7df)
Origine : note latente rounds 3+4 (non-finding). `runDag` (batch) est memory-safe par construction sur un délai forgé (`a[i-k]` interp:507 → NaN, aucune alloc sur n) mais l'ACCEPTAIT en silence (`ok:true`, colonne NaN) là où `validateDagShape` (émission) et `makeLive` (live) REJETTENT — asymétrie de lockstep tri-moteurs. **Fix** : garde `!Number.isInteger(n)||n<0||n>nMax` dans la pré-validation `runDag` (interp.ts, miroir EXACT de dag-validate:47) ⇒ les 3 moteurs rejettent identiquement un délai forgé. PAS une correction de sûreté (pas d'OOM) — parité stricte. 7ᵉ jambe (DÉLAI-INTERP) au test item 3 ; mutant **MI-batch-delay** : posé → jambe ROUGE (`ok:true` NaN silencieux) → restauré. Gate : tsc 0 · test:flux 833 (jambe dans test EXISTANT — compte inchangé) · oracle 663/0 BYTE-IDENTIQUE (le délai légitime ≤ nMax ; la garde ne mord que le forgé).

**Complément — parité n=0 (owner GO, remonté en transparence par A round 3).** Les 3 moteurs ACCEPTENT un délai `n=0` (`validateDagShape` : `n<0` faux) mais le CALCULAIENT différemment : batch = identité (`a[i-0]=a[i]`), makeLive = garbage (ring vide `new Float64Array(0)` + `(pos+1)%0`=NaN), wasm = auto-rejet I7. **Fix** : court-circuit `if (k===0) { v = d(0); break; }` dans le step délai de makeLive (interp-live.ts) ⇒ makeLive rend l'identité comme batch. `n=0` est FOLDED au lowering (dag:821 `if(n===0) return r`) ⇒ INATTEIGNABLE légitimement — durcissement de lockstep sur dag FORGÉ (aucun impact prod). Test dédié (batch≡live≡identité barre-à-barre sur délai forgé 0) ; mutant **MI-n0-live** : posé → ROUGE (garbage NaN barre 0) → restauré. Gate : tsc 0 · test:flux **834** (nouveau bloc test — +1) · oracle 663/0 BYTE-IDENTIQUE.

**═══ CEINTURE DE PARITÉ (runDag belt + n=0) SCELLÉE (2026-07-11, sur 0845ee4d0). ═══**
Scellage : plusieurs rounds A+B adverses (belt : rounds 1-3 A CLEAN + matrice d'équivalence 3-moteurs 12×2 ; n=0 : preuve bit-à-bit batch≡live sur données hostiles −0/±Inf/NaN 15/15). Les SEULS findings furent de la péremption de refs de lignes de journal/commentaire (5 `:497`/`:406`/`:634`/`:40`/`62`-count purgées, sweep exhaustif final zéro-restant). **Owner GO « accept-on-clean » : round A+B CLEAN sur 0845ee4d0 ⇒ SCELLÉ** (code prouvé de façon répétée ; refs exhaustivement balayées). Note pré-existante HORS-item (B, transparence) : `validateDagShape:197` dans writer.test.mjs (×3) est un ref dérivé PRÉ-merge-base, dans un fichier que la ceinture ne touche pas — dette antérieure, à traiter séparément si besoin.

### Item post-2-CLEAN — DIAGNOSTIC PARSER #24 « expression trop profondément imbriquée » — FAIT (sur 7cd3ab563)
Motivation (owner) : au dépassement du budget de PILE lezer (item 4), l'erreur (« nœud d'erreur à EOF »)
ne disait PAS la cause. **Approche (owner GO « ultrathink SotA efficient »)** : diagnostic POST-PARSE dans
`parse.ts` (`diagnoseDeepNesting`) — enrichit la dernière erreur d'un champ ADDITIF `reason?` + la
RELOCALISE à la parenthèse la plus profonde. **AUCUN plafond dur** : on n'ajoute jamais d'erreur ni ne
rejette un programme valide — on n'enrichit qu'une erreur DÉJÀ produite ⇒ robuste à toute évolution du
budget lezer. **Mécanisme (état FINAL après rounds 1-8 de scellage — cf. notes ROUND n ci-dessous) :
VÉRIFICATION par re-parse, PAS une heuristique.** On isole le GROUPE de parenthèses le plus externe
finissant à EOF (dernier char sig = `)`/`]`, blancs/commentaires de fin ignorés), profondeur
≥ 13, puis DEUX vérifs tranchent « la profondeur est-elle LA cause ? » : **(a) CAUSALITÉ-EN-CONTEXTE** —
RÉDUIRE la profondeur du SEUL GROUPE diagnostiqué [openPos,end) (un sous-groupe au-delà du cap → `close`), le
RESTE DU SOURCE VERBATIM, RÉPARE le parse ⇒ profondeur = cause ; sinon (construct INCOMPLET / opérateur pendant
frère / `.`-pendant / erreur de contexte / erreur NON-profondeur dans un FRÈRE hors du groupe [round 8], testés
au BUDGET RÉEL, ≠ isolé) ⇒
décline ; **(b) ISOLATION** — le groupe seul déborde aussi en EXACTEMENT **1 nœud d'erreur** (`count===1`) :
un débordement AUTHENTIQUE = 1 nœud vide en fin ; une récupération de typo PROFONDE ou un mé-appariement de
brackets recouvre en ≥ 2 nœuds ⇒ écartés (le `count===1` général SUBSUME la pile-de-types spécifique).
Loi let-factoring EXÉCUTÉE (robuste au budget-de-pile ≠ selon la position ET au TYPE de parenthèses).
- **Efficacité** : chemin dominant (programme valide, 0 erreur) = coût nul ; les 2 re-parses ne servent
  QU'AU cas rare (erreur + `)`-final + groupe ≥ seuil) ; masque String/Comment (feuilles, via l'arbre)
  PRÉ-CALCULÉ en Uint8Array O(n) — coût du chemin rare LINÉAIRE (item A11-1 : le scan de `skip` PAR CARACTÈRE
  était O(n²) sur une source à nombreuses feuilles, coût sur le SPAN du groupe ≠ la profondeur ; corrigé round 11).
- **Correction du masque** : masque les FEUILLES String/StrHead/StrMid/StrTail/Comment (`!firstChild`)
  PAS le conteneur `InterpStr` ⇒ le code d'une interpolation `${…}` COMPTE ; les brackets d'une chaîne/
  commentaire littéral ne comptent pas ; un `)` parasite de commentaire AVANT un débordement ne l'occulte
  pas (masque load-bearing dans les 2 sens).
- **Tests forts** : `parse-diag.test.mjs` (10 blocs hermétiques + 1 perfTest A11-1 [opt-in RUN_PERF=1] ; test:flux **844** au commit d'ancrage 7cd3ab563 ; **849** sur `flux24-seal` = +4 tests Slice-U HORS #24 +1 perfTest A11-1 skippé) — matrices MORD (bare/
  ternaire/if-emballé × profondeurs, N exact, relocalisation) / NE-MORD-PAS (valides profonds, index
  imbriqué [parse], superficielles, non-fermé, en-trop, typo-milieu, valide+typo-final, jeton-parasite-
  après-`)`-hors-EOF, erreur-dans-un-FRÈRE-de-construct-complet [round 8]), lois métamorphiques (immunité String/Comment, let-factoring [over-imbriqué mord ⇒
  binds/let-in parsent], monotonie [frontière unique parse→mord par forme], déterminisme, totalité), ancre
  #1538. **9 mutants de CORRECTION MI-DIAG-{OFF,CAUSALITY,GROUP,REPARSE,COUNT,DEPTH,CAP,MASK,LOC}** posés → chacun
  ROUGE → restaurés ; gardes `chaîne-finit-par-)` et `openPos<0` (+ ex-pile-de-TYPES) = efficacité/robustesse
  SUBSUMÉES par (4)+(5). [Liste FINALE ; notes ROUND 1-8 = évolution.]
- Gate : tsc 0 · test:flux 844=841+3 (au commit d'ancrage ; 849=845+4 sur `flux24-seal` : +4 Slice-U hors #24, +1 perfTest A11-1 skippé sauf RUN_PERF=1) · oracle 663/0 BYTE-IDENTIQUE (parse.ts amont ; les programmes VALIDES
  parsent à l'identique — le diagnostic ne touche QUE les erreurs).
- **ROUND 1 scellage — DIRTY (A 2 MEDIUM+1 LOW ; B CLEAN) → fixé, STREAK 0.** A a trouvé un FAUX POSITIF
  (MEDIUM) : `plot <expr profonde VALIDE, sous budget> <jeton parasite : 5 / then / }>` mordait — l'expr
  n'est PAS trop profonde, l'erreur est le jeton. **Fix (SotA)** : le cœur de la signature devient un nœud
  d'erreur **VIDE** (`from==to`) à EOF (le débordement échoue en voulant réduire à EOF SANS consommer de
  jeton ; un jeton parasite produit un nœud qui le COUVRE, from<to). Fusionne les gardes zéro-largeur+EOF en
  UNE condition (plus de garde EOF redondante). A-2 (MEDIUM, borne basse du seuil non épinglée) : réglé par
  construction — après le fix, aucune entrée < 14 n'a la signature (le seuil est pré-filtre d'efficacité +
  source du N ; correction assurée par vide-à-EOF+équilibré+`)`-final). A-3 (LOW, faux négatif débordement+
  code-valide-après) : ACCEPTÉ by-design (portée = débordement en DERNIER ; conservateur, l'erreur de base
  reste). Tests neufs (jeton-parasite-à-EOF ×3, `)`-manquant-équilibre, opérateur-final). Gate inchangé (844/663-0).
- **ROUND 2 scellage — DIRTY (A 1 HIGH ; B 2 MEDIUM) → REDESIGN, STREAK 0.** A a trouvé un FAUX POSITIF
  HIGH que la signature heuristique ne pouvait pas fermer : un CONSTRUIT INCOMPLET à bras profond VALIDE
  (`plot if up then <13-deep>` sans else ; idem `let x=`, `a ? `) produit AUSSI un nœud d'erreur VIDE à EOF
  — indiscernable d'un débordement par (vide+équilibré+`)`-final) ; le parser tournant LIVE, l'input
  incomplet est la norme. B a confirmé que la garde EOF fusionnée était load-bearing (A-3) mais mal
  étiquetée. **REDESIGN (SotA robuste)** : abandon des heuristiques pour une **VÉRIFICATION par RE-PARSE**
  (`overflowsInIsolation`) — on ISOLE le groupe de parenthèses le plus externe finissant à EOF et on le
  re-parse SEUL ; il ne mord que s'il déborde AUSSI (nœud vide à sa fin). C'est la **loi let-factoring
  EXÉCUTÉE** : tranche directement « la profondeur est-elle LA cause ? ». Ferme TOUTE la classe (constructs
  incomplets, jeton parasite, typo interne : groupe isolé « sain » ⇒ ne mord pas) ; overflows (bare/
  ternaire/if) : groupe isolé déborde ⇒ mord. Efficace : 0 erreur → coût nul ; le re-parse ne sert qu'au
  cas rare (erreur + `)`-final + groupe ≥ seuil). **6 mutants de correction MI-DIAG-{OFF,REPARSE,DEPTH,
  ENDS,MASK,LOC} chacun ROUGE** ; la garde `openPos<0` = robustesse (slice(-1)) subsumée par le re-parse
  (documentée). Tests neufs : `if/let/ternaire <profond>` sans mot-clé, typo interne, `)` de commentaire/
  chaîne AU MILIEU de l'imbrication (masque). Gate : tsc 0 · test:flux 844 · oracle 663/0.
- **ROUND 3 scellage — DIRTY (A 1 HIGH ; B 1 MEDIUM+2 LOW) → fixé, STREAK 0.** A a trouvé que la vérif
  re-parse ISOLÉE (`'plot ' + group`) parse au budget TOP-LEVEL, PLUS BAS que le budget d'un bras
  then/in/`:` — donc un bras profond À LA LIMITE (`wif` d=14 / `tern` d=21) dans un construct incomplet
  débordait EN ISOLATION sans déborder EN CONTEXTE ⇒ faux positif (le parser tourne LIVE ⇒ fréquent). **Fix** :
  ajout d'une garde **(a) CAUSALITÉ-EN-CONTEXTE** AVANT l'isolation — remplacer le groupe par un placeholder
  `close` DANS le source ; si le réparé erre encore, la profondeur n'est PAS la cause (teste au budget RÉEL).
  L'isolation (b) reste (exclut la typo interne, que (a) supprimerait). Effet de bord accepté : débordement +
  chaîne SIGNIFICATIVE parasite finale ⇒ ne mord plus (conservateur, base préservée) ; commentaire final OK.
  B (doc) : signature/liste-de-mutants du corps #24 périmées + docstring/`everNeg` → RÉÉCRITS (re-parse+causalité,
  7 mutants MI-DIAG-{OFF,CAUSALITY,REPARSE,DEPTH,ENDS,MASK,LOC}). Tests neufs (bras `wif14`/`tern21` à la
  limite). Gate : tsc 0 · test:flux 844 · oracle 663/0.
- **ROUND 4 scellage — DIRTY (A 1 MEDIUM ; B 1 MEDIUM+1 LOW) → fixé, STREAK 0.** A : le placeholder `close`
  NU de la causalité (4) GUÉRISSAIT un `.`/`?.` pendant (`plot a.(profond)` → `plot a.close`, valide) ⇒
  faux positif (l'erreur = le `.(` malformé, pas la profondeur). **Fix** : le placeholder GARDE la parenthèse
  externe du groupe (`(…profond…)` → `(close)`, réduit la PROFONDEUR sans changer la FORME) ⇒ `a.(close)`
  erre comme l'original ⇒ causalité décline. B : 2 commentaires de test périmés (référencaient les gardes
  ÉQUILIBRE/ZÉRO-LARGEUR retirées au redesign round-2) → réécrits ; effet de bord du fix : la garde
  « chaîne finit par `)` » devient subsumée par (4) (efficacité seule — documentée). Tests neufs
  (`a.(profond)`, `a?.(profond)`). 6 mutants de correction + sous-mutant placeholder-nu, chacun ROUGE.
  Gate : tsc 0 · test:flux 844 · oracle 663/0.
- **ROUND 5 scellage — DIRTY (A 1 MEDIUM ; B 1 MEDIUM+1 LOW) → fixé, STREAK 0.** A : un compte de parenthèses
  ÉQUILIBRÉ mais de TYPE mé-apparié (un `]` fermant un `(`) à profondeur ≥13 débordait faux — le comptage
  nu de (3) et l'isolation (5) lisent le `]` mal typé comme un débordement, et la réduction (4) l'efface.
  **Fix** : (3) devient une PILE de TYPES (`(`↔`)`, `[`↔`]`) — un mé-appariement de type ⇒ erreur de bracket,
  pas d'imbrication ⇒ décline. B : doc:265 (ledger 7→6 périmé, ENDS subsumé au round 4) + test:121
  (`close`→`(close)`) réécrits. Tests neufs (`]`/`(` profond ×2). 7ᵉ mutant MI-DIAG-TYPE. Gate : tsc 0 ·
  test:flux 844 · oracle 663/0.
- **ROUND 6 scellage — DIRTY (A 1 MEDIUM ; B CLEAN) → REDESIGN causalité, STREAK 0.** A : un groupe profond
  dans un contexte COMPLET à HAUT budget (`a + (<profond> +)`, `f((<profond>))`) avec une erreur non-
  profondeur À L'INTÉRIEUR débordait faux — le placeholder `(close)` de (a) EFFAÇAIT l'opérateur pendant, et
  l'isolation (b) re-parse au budget TOP-LEVEL (plus bas qu'un contexte réel `a + (…)`). Root cause :
  « aucune vérif ne teste le débordement DANS son VRAI contexte ». Owner GO « continuer le cas général ».
  **REDESIGN (a) → RÉDUCTION-EN-CONTEXTE** (`reduceNesting`) : réduit la profondeur de TOUT le source (un
  groupe au-delà d'un cap → `close`, structure-aware pour préserver ternaire/`if`) en GARDANT tout le reste
  (frères, opérateurs pendants, typos) ; si le réduit parse encore, la profondeur ≠ la cause — testé au
  budget RÉEL. Ferme TOUTE la classe contexte-dépendante d'un coup (budget/opérateur-pendant/membre/incomplet).
  (b) isolation conservée (exclut la typo interne effacée par la réduction). 8ᵉ mutant MI-DIAG-CAP (cap ≥14
  ⇒ réduit déborde). Tests neufs (`a + (profond +)`, `f((profond +))`). Docs (mécanisme/mutants/commentaires
  placeholder→réduction) réécrits. Gate : tsc 0 · test:flux 844 · oracle 663/0.
- **ROUND 7 scellage — DIRTY (A 1 MEDIUM ; B CLEAN) → count===1, STREAK 0.** A : une TYPO PROFONDE (≥13)
  dans une expression par ailleurs bien-imbriquée (`(((… x y …)))` — deux jetons collés au fond) mordait
  faux — la réduction (a) l'effaçait avec la profondeur, et l'isolation (b), qui n'exigeait qu'UN nœud
  d'erreur VIDE en fin, l'acceptait car la typo profonde laisse justement un nœud terminal. Root cause :
  « (b) ne comptait pas les nœuds d'erreur ». **Fix** : `overflowsInIsolation` exige `count===1` (exactement
  un nœud d'erreur) — un débordement de pile AUTHENTIQUE = 1 seul nœud vide en fin ; une récupération de typo
  profonde = ≥ 2 nœuds (vérifié : débordement nErr=1, typo profonde nErr=4). Ce `count===1` général SUBSUME
  la pile-de-TYPES du round 5 (tout mé-appariement de brackets recouvre aussi en ≥ 2 nœuds) ⇒ **pile-de-types
  RETIRÉE** — (3) redevient un compteur de profondeur nu, architecture orthogonale minimale. Mutant
  MI-DIAG-TYPE → **MI-DIAG-COUNT** (`if(count!==1)`→`if(false)` tue). Tests neufs (ternaire-16-typo-profonde,
  if-13-typo-profonde) ; commentaire test:116 (types→count) + ledger/mécanisme MAJ. Gate : tsc 0 · test:flux
  844 · oracle 663/0. **Scellage 2-CLEAN en cours.**
- **ROUND 8 scellage — DIRTY (A 1 HIGH ; B 1 MEDIUM) → fix causalité + doc, STREAK 0.** A a trouvé un FAUX
  POSITIF HIGH d'une CLASSE NOUVELLE : une erreur NON-profondeur (opérateur/typo/mé-appariement pendant) dans un
  FRÈRE d'un construct COMPLET (`if a then (<9-deep> +) else (<125-deep>)` ; idem `let x = (…+) in (…)`, `a ? (…+)
  : (…)`) dont le bras FINAL profond mais BÉNIN finit à EOF. La causalité (a)/(4) réduisait TOUT le source ⇒
  EFFAÇAIT l'erreur du frère (collabée avec la profondeur) ⇒ réduit propre ⇒ ne déclinait pas ; et l'isolation
  (b)/(5) re-parse le bras final au budget TOP-LEVEL (< budget d'un bras then/in/`:`) ⇒ le voit déborder ⇒ MORD
  faux, `reason` relocalisée sur le bras INNOCENT. VÉRIFIÉ SUR PIÈCES (3 témoins : bras profond bénin SEUL = 0
  erreur ⇒ profondeur ≠ cause ; le `+` seul à faible profondeur = erreur SANS reason ; factoriser le bras selon
  le conseil du message ne corrige PAS l'erreur). Classe NEUVE vs rounds antérieurs : round 3 (bras à la limite)
  = construct INCOMPLET (le réduit erre) ; round 7 (typo profonde) = typo DANS le groupe isolé (count≥2) ; round
  8 = host COMPLET (réduit = squelette valide) + erreur dans un FRÈRE (≠ groupe isolé, donc count===1 ne protège
  pas) + gap de budget bras-vs-top-level. **Fix (SotA minimal)** : (a)/(4) ne réduit QUE le groupe diagnostiqué
  `[openPos, end)` (le reste du source VERBATIM, dont le frère) ⇒ l'erreur du frère SURVIT à la réduction ⇒ le
  réduit erre ⇒ décline. Préserve TOUS les cas rounds 1-7 (bare/tern/wif mordent ; `.`-pendant / incomplet /
  opérateur-pendant-`a+(…+)` / typo-interne déclinent — le frère y est DANS le groupe à faible profondeur, donc
  toujours préservé). **9ᵉ mutant MI-DIAG-GROUP** (réduire TOUT le source au lieu du groupe ⇒ faux positif frère)
  posé → tsc 0 → ROUGE (fail=1) → restauré ; les 9 tuent. B (doc:247) : « état FINAL après rounds 1-**6** » périmé
  (le corps décrit déjà le count===1 du round 7, et la ligne 271 disait « 1-7 ») → corrigé en « 1-8 ». Tests neufs :
  5 cas NE-MORD-PAS (if/let/ternaire × op/typo/mé-appariement dans le frère) + 1 témoin VALIDE (bras profond
  bénin) dans les blocs (d)/(c) — 844 inchangé (cases, pas de bloc neuf). Docs (mécanisme (a), NE-MORD-PAS,
  liste 8→9 mutants, header test parse-diag) MAJ. Gate : tsc 0 · test:flux 844 · oracle 663/0 · 9 mutants rouges.
  **STREAK 0 — ROUND 9 = candidat 2-CLEAN #1.**
- **ROUND 9 scellage (2026-07-12, branche isolée `flux24-seal` tirée du trunk `ae6bfc9bd`) — DIRTY (A CLEAN ;
  B 1 MEDIUM) → fix commentaire, STREAK 0.** A (adverse, cible = le fix round-8) : **CLEAN** — gate vert (tsc 0 ·
  test:flux 848 · oracle 663/0), **9/9 mutants tués**, chasse exhaustive (décalage du skip `−openPos`, réduction
  groupe-seul, erreur-dans-un-frère, bornes lexicales — des centaines de sondes) SANS faux positif ni morsure
  manquée ; 2 comportements confirmés by-design (multi-débordement à EOF décline = conservateur ; cascade
  régime-2 à d≈2800 en contexte non-top-level jamais mordue, `count===1` l'exclut). B : **1 MEDIUM** —
  `parse-diag.test.mjs:11` (bloc en-tête « CŒUR ») décrivait encore « RÉDUIRE la profondeur de TOUT le source »
  (comportement PRÉ-round-8 = ce que le mutant MI-DIAG-GROUP définit comme le BUG) + la liste « sinon » omettait
  le cas frère round-8. **Fix** : en-tête réécrit « SEUL GROUPE diagnostiqué [openPos,end), reste verbatim » +
  cas frère ajouté (aligné sur parse.ts:41/113/155 + doc mécanisme, déjà corrects). Commentaire-SEUL (parse.ts
  INTACT ⇒ oracle/mutants/tsc inchangés ; test:flux 848). **STREAK 0 — ROUND 10 = candidat 2-CLEAN #1.**
- **ROUND 10 scellage (2026-07-12, `flux24-seal`) — CLEAN → STREAK 1.** A (adverse) : CLEAN — gate vert, 9/9
  mutants tués, ~50 sondes neuves (bornes lexicales `\f`/`\v`/NBSP déclinent correctement, relocalisation
  multiligne, mé-appariements `count===1`) SANS finding. B : mécanisme/mutants/constantes CLEAN ; 1 nit LOW
  BORDERLINE — le compte `test:flux 844` de la section #24 (ancré au commit `7cd3ab563`) vs 848 sur `flux24-seal`
  (drift = +4 tests Slice-U HORS #24). Traité NON-finding (snapshot historique, contenu porteur correct) ;
  clarifié proactivement (« 844 @ancre / 848 courant, +4 Slice-U ») pour un round de confirmation vierge. STREAK 1.
- **ROUND 11 scellage (2026-07-12, `flux24-seal`) — DIRTY (A 1 MEDIUM perf ; B CLEAN) → fix O(n²), STREAK 0.**
  B : CLEAN (les 6 sites de description s'accordent, 9 mutants, constantes). A : correctness CLEAN (0 faux positif,
  0 morsure manquée, 9/9 mutants) MAIS **finding A11-1 (MEDIUM perf)** — `diagnoseDeepNesting` était **O(n²)** :
  `masked(i)` scannait linéairement le tableau `skip` (O(n) feuilles) PAR CARACTÈRE dans 3 boucles O(n). Sur une
  source large à nombreuses feuilles String/Comment (~80 KB, erreur `@@`, groupe large PEU profond) `parseFlux`
  = 2770 ms vs 28 ms brut (~100×) — hang du thread principal (parse.ts importé LIVE par la page chart). Vérifié
  SUR PIÈCES (ratio croissant 20×→36×→100× = quadratique ; `reason=none` ⇒ contrat intact, PUR perf). **Fix** :
  masque PRÉ-CALCULÉ en `Uint8Array` O(n) (lookup O(1)) dans `reduceNesting` ET `diagnoseDeepNesting` ⇒ LINÉAIRE
  (ratio ~1.2× ; 32 ms à 80 KB, ×86 plus rapide). Sémantique du masque INCHANGÉE ⇒ oracle 663/0 byte-identique,
  848 inchangé, 9/9 mutants (MI-DIAG-MASK toujours rouge). Test neuf : pin A11-1 dans le bloc (e) (source 80 KB
  décline + borne LINÉAIRE ratio 30×). Commentaires efficacité (parse.ts + doc §Efficacité) MAJ. **STREAK 0 —
  ROUND 12 = candidat 2-CLEAN #1.**
- **ROUND 12 scellage (2026-07-12, `flux24-seal` tip `eb0bfee2e`) — CLEAN → STREAK 1.** A (adverse) : CLEAN —
  gate vert, 9/9 mutants tués, A11-1 CONFIRMÉ corrigé (ratio plat ~1.08, linéaire), TOUS les autres chemins
  vérifiés linéaires (back-match, depth-scan, reduceNesting inner, isolation, relocation) ; chasse correctness
  épuisée (faux positif budget-haut+typo-profonde RÉFUTÉ via count===1, mé-appariements, relocalisation, totalité)
  SANS finding. B : CLEAN — commentaires Uint8Array O(n) collent au code, 6 sites groupe-seul d'accord, 9 mutants,
  constantes, 10 blocs. STREAK 1.
- **ROUND 13 scellage (2026-07-12, `flux24-seal` tip `eb0bfee2e`) — CLEAN → STREAK 2 = 2-CLEAN.** A (adverse,
  confirmation) : CLEAN — gate vert, 9/9 mutants, 0 faux positif / 0 morsure manquée, chemins du diagnostic tous
  linéaires. B : CLEAN — aucun drift. **Observation HORS-SCOPE (A, non-finding #24, NON bloquant)** : la BOUCLE
  DE BASE de `parseFlux` (collecte des erreurs, `upTo.split('\n')` PAR nœud d'erreur — ≠ `diagnoseDeepNesting`)
  est O(erreurs×n) ; isolée par A (`parseFlux − parseFluxNoDiag` = LINÉAIRE), pré-existante, ne se déclenche que
  sur une entrée pathologique (des milliers de jetons d'erreur). **→ IMPLÉMENTÉ hors #24 (owner « zéro-différé »)** :
  débuts de ligne PRÉ-CALCULÉS dans `parseFlux` (nlPos + recherche binaire) ⇒ line/col par nœud O(log n),
  BYTE-IDENTIQUES (0 mismatch vérifié) ; linéaire (24 ms à 16700 erreurs). Tests dans `parser.test.mjs` (hors #24 :
  correctness byte-identity + perfTest). Un 2-streak de confirmation (ROUND 14 + 15) valide diagnostic + ce fix.
- **ROUND 14 scellage (2026-07-12, `flux24-seal2` tip `1fd06e2cc`) — CLEAN → STREAK 1.** A (adverse, diagnostic
  ET base-loop) : CLEAN — gate vert (863), 9/9 mutants #24 tués, base-loop VÉRIFIÉ byte-identity (0 mismatch sur
  ~9500 position-checks + 4807 nœuds + fuzz astral/CRLF) + linéaire + 5/5 mutations de `lineColOf` ROUGES. B :
  CLEAN — commentaire `lineColOf` ≡ code (math), note ROUND 13 « IMPLÉMENTÉ hors #24 » confirmée, 9 mutants,
  constantes. STREAK 1.
- **ROUND 15 scellage (2026-07-12, `flux24-seal2` tip `1fd06e2cc`) — CLEAN → STREAK 2 = 2-CLEAN (confirmation).**
  A (adverse, confirmation) : CLEAN — 9/9 mutants, base-loop byte-identity 0 mismatch sur 22 000+ entrées fuzz +
  linéaire + 3/3 mutations ROUGES ; chasse faux-positif fraîche (constructs incomplets ENFOUIS profond, batterie
  de jetons-parasites finaux après débordement) toutes déclinent correctement. B : CLEAN — aucun drift. **⇒
  diagnostic #24 + fix base-loop CONFIRMÉS par un 2ᵉ 2-streak (ROUND 14 + 15). AUCUN item différé restant.**
  **⇒ #24 SCELLÉ 2-CLEAN au tip `eb0bfee2e` (ROUND 12 + ROUND 13 consécutifs à zéro finding).**
- **POST-SEAL (lint:timing) — non-régressif.** Le gate trunk `npm run check` a rejeté le pin perf A11-1 : une
  assertion wall-clock (`assert(diag < …)`) dans un test hermétique FLAKE le gate parallèle (`lint:timing`). Fix :
  l'assertion de TEMPS est extraite dans un **`perfTest`** (`tests/perf-guard.mjs`, opt-in `RUN_PERF=1`, skippé
  sinon) ; la vérif de CORRECTNESS (source 80 KB à nombreuses feuilles → décline) reste hermétique dans le bloc (e).
  **parse.ts INCHANGÉ ⇒ le scellage 2-CLEAN du MÉCANISME (`eb0bfee2e`) tient** ; seul le fichier de test bouge.
  test:flux 848→849 (le perfTest compte comme skip ⇒ 845 pass + 4 skip). Vérifié : `lint:timing` vert ;
  `RUN_PERF=1` fait passer le perfTest (overhead ~1.1× linéaire).

## 4. COLD RESUME — état au 2026-07-12 (à lire EN PREMIER)

> **⚠ SUPERSEDED — #24 est CLOS (fix livré sur le trunk `fd01216c2`). Le « ROUND 9 » et le
> « merge sync #4 » décrits ci-dessous NE S'APPLIQUENT PLUS. Voir l'entrée FINAL en bas.**

**Baseline CODE : `fe35647b8`** (merge sync #3) — où `flux-micro-items` ET `wyckoff-game-draft` étaient
alignées (4 refs). Depuis, `flux-micro-items` porte le handoff doc-only `7bb032003` PUIS le fix ROUND 8 ⇒ elle
est **2 commits devant game-draft** (le merge sync #4, après 2-CLEAN, réaligne). **Tip réel : `git rev-parse
HEAD`.** Arbre PROPRE.

**Ce qui vient d'être fait (dans l'ordre) :**
1. **#24 round-7 scellé** (commit `f50ed610f`) — `overflowsInIsolation` exige `count===1` (fix du faux
   positif « typo PROFONDE au fond d'une expr bien-imbriquée ») ; pile-de-TYPES RETIRÉE (subsumée) ;
   mutant `MI-DIAG-TYPE`→`MI-DIAG-COUNT`. Cf. note ROUND 7 ci-dessus. Gate vert (tsc 0 · test:flux 844 ·
   oracle 663/0 · 8 mutants MI-DIAG-{OFF,CAUSALITY,REPARSE,COUNT,DEPTH,CAP,MASK,LOC} rouges).
2. **MERGE SYNC #3 (bidirectionnel) fait + poussé** — `origin/wyckoff-game-draft` (+52 : liquid-layout
   waves 1-2, DP-3, chrome/resize/template-switch) mergé DANS `flux-micro-items` (merge `fe35647b8`, auto,
   0 conflit), puis `wyckoff-game-draft` FF au tip mergé, `git push` des DEUX. **`npm run check` complet
   VERT : 9660 tests, 9636 pass, 0 fail, 24 skip.**
3. **#24 ROUND 8 scellé** (commit ci-dessus, sur `7bb032003`) — FAUX POSITIF HIGH (reviewer A) : erreur
   NON-profondeur dans un FRÈRE d'un construct COMPLET (`if a then (<9-deep> +) else (<125-deep>)`) ⇒ la
   causalité (4) réduisait TOUT le source (effaçait le frère) + l'isolation (5) re-parse au budget top-level ⇒
   MORD faux, `reason` sur le bras innocent. **Fix** : (4) ne réduit QUE le groupe diagnostiqué `[openPos, end)`
   ⇒ l'erreur du frère survit ⇒ décline. **9ᵉ mutant MI-DIAG-GROUP** ajouté. + drift doc:247 « rounds 1-6 »→
   « 1-8 » (reviewer B). Cf. note ROUND 8 ci-dessus. Gate vert (tsc 0 · test:flux 844 · oracle 663/0 · 9 mutants
   MI-DIAG-{OFF,CAUSALITY,GROUP,REPARSE,COUNT,DEPTH,CAP,MASK,LOC} rouges).

**CE QUI RESTE — sceller #24 en 2-CLEAN (streak = 0) :**
- ROUND 8 était un ROUND-À-FINDING ⇒ **streak reste 0**. Il faut **2 rounds CONSÉCUTIFS à ZÉRO finding**
  (méthode « 2 streak », owner). Le prochain (**ROUND 9**) = candidat 2-CLEAN #1.
- Méthode NON négociable : reviewers **A (mécanismes/mutants, adverse) + B (intégration/doc) EN PARALLÈLE**
  sur **DEUX clones SÉPARÉS** `git clone --local --no-hardlinks -b flux-micro-items` (node_modules
  symlinké). **Agents INTERDITS du worktree principal** `<worktree>/m0trading`. Tout finding ⇒ fix +
  consigner (note ROUND n) + commit + push + streak→0.
- Deux clones `/tmp/mi-review-a`, `/tmp/mi-review-b` — **les REBÂTIR à neuf au tip courant** à chaque round
  (`git clone --local --no-hardlinks -b flux-micro-items <worktree>/m0trading`, node_modules symlinké).
- Cible de l'adversaire A : un **FAUX POSITIF** (le diagnostic pose `reason` alors que l'imbrication n'est
  PAS la vraie cause) — priorité haute ; ou une **MORSURE MANQUÉE** (sévérité moindre, conservateur). Terrain
  déjà défriché rounds 1-8 : ternaire/if/let entrelacés, commentaires/chaînes à parenthèses, `${…}` code,
  mé-appariements de brackets profonds, opérateurs pendants, constructs incomplets, multi-erreurs, seuils de
  budget lezer, erreur-dans-un-FRÈRE-de-construct-complet (round 8). B : chaque line-ref (docs ET commentaires
  de code) dérive — vérifier sur pièces.
- **Gate de chaque round** : `npx tsc --noEmit` = 0 · `npm run test:flux` = 844 (841+3 skip) · oracle
  `node --experimental-strip-types scripts/flux-byte-oracle.mjs "$(pwd)" /tmp/deque-oracle/pristine compare`
  = 663/0 · **sweep des 9 mutants** MI-DIAG-{OFF,CAUSALITY,GROUP,REPARSE,COUNT,DEPTH,CAP,MASK,LOC} (chacun posé
  ⇒ tsc 0 ⇒ suite ROUGE ⇒ restauré) : les 9 tuent. ⚠ Sweep : utiliser `node_modules/.bin/tsc` (PAS `npx`) +
  execSync maxBuffer ≥ 64M — sinon `npx` + buffer 1M donnent de FAUX `tsc=2`/échecs sur les mutants bruyants
  (MASK/LOC, ~32 fails chacun).

**Après 2-CLEAN de #24 :** merge sync #4 (même protocole bidirectionnel) puis tâche #24 → completed.

**Slice P : HELD** (statu quo owner) — NE PAS merger, même si DP-3 débloqué.

---

**CLÔTURE (2026-07-12, session programme)** — RULING OWNER : livrables acceptés EN L'ÉTAT
(« done and ok ») ; #24 reste scellé au round 7 (fix `f50ed610f`), les rounds 8+ (candidats
2-CLEAN) sont WAIVÉS — le merge sync #4 n'aura pas lieu, le trunk porte déjà tout le contenu
(`fe35647b8` + ce handoff à `7bb032003`). Slice P DÉ-HELD ET MERGÉE : les 3 commits de
validation (rounds 11-14, ex-`2c5303491`) rebasés sur le trunk et mergés ff par la session
programme. Tâche #24 → completed. Ce handoff est CLOS (journal historique — ne plus exécuter).

**AMENDEMENT (2026-07-12, session programme — plus tard le même jour)** : la clôture
ci-dessus est DÉPASSÉE PAR LES FAITS sur #24 — la session dédiée a COURU le round 8
post-ruling et trouvé un HIGH réel (faux positif FRÈRE-de-construct-complet), fixé
**`a8dcb8a0c`** — commit posé SUR `deque-extrema` (dans le worktree principal, PENDANT que
la session programme y travaillait Slice U ; les gates de l'union [tsc 0, test:flux 848,
oracle 663/0] ont été RE-PASSÉES d'un seul tenant sur l'arbre poussé 27f8dfe13).
Conséquences : (a) le scellage #24 CONTINUE (streak 0, ROUND 9 = candidat 2-CLEAN #1) —
ce handoff n'est PAS clos pour le chantier #24 ; (b) ⚠ les prochains clones de review
doivent partir de **`-b deque-extrema`** (le fix round-8 n'existe PAS sur
flux-micro-items) et la gate de round y vaut **848 = 845+3** (+4 = tests É-U de Slice U,
commits 4618f424d/27f8dfe13 — HORS périmètre du scellage #24) ; (c) la règle « agents
INTERDITS du worktree principal » (§4 ci-dessus) vaut aussi pour les COMMITS de fix —
coordination demandée à l'owner (deux sessions committent dans ~/m0trading).

---

**FINAL (2026-07-12) — #24 LIVRÉ SUR LE TRUNK + COMPLETED.** Le fix round-8 `a8dcb8a0c` (faux
positif : erreur NON-profondeur dans un FRÈRE d'un construct COMPLET — cf. note ROUND 8 en §3) a
été LIVRÉ sur le trunk par le merge `deque-extrema`→`wyckoff-game-draft` = commit **`fd01216c2`**
(2 parents : trunk `65ae06672` + deque-extrema `53c2c47bf` ; apporte aussi le Slice-U committé),
poussé sur origin. Gate de l'UNION re-passée sur `fd01216c2` : **`npm run check` 9800/0**, tsc 0,
oracle 663/0 byte-identique, test:flux 848/0, 9 mutants MI-DIAG-{OFF,CAUSALITY,GROUP,REPARSE,COUNT,
DEPTH,CAP,MASK,LOC} tués. **DÉCISION OWNER (2026-07-12) : #24 est COMPLETED avec ce fix — PAS de
ROUND 9** (le fix corrige un vrai défaut de correction, jugé suffisant ; cohérent avec la tolérance
owner antérieure). ⇒ La CLÔTURE (waive) ET l'AMENDEMENT (« sealing continue / clones
`-b deque-extrema` / fix seulement sur deque-extrema ») ci-dessus sont TOUS DEUX DÉPASSÉS : le fix
est désormais SUR LE TRUNK (plus « seulement deque-extrema ») ; aucun round supplémentaire ; pas de
merge sync #4 séparé (la livraison EST ce merge). `flux-micro-items` reste au tip pré-fix
`7bb032003` (branche historique — ne PAS rejouer le scellage depuis là ; le fix vit sur le trunk).
**Ce handoff est CLOS — journal historique, ne plus exécuter.**
