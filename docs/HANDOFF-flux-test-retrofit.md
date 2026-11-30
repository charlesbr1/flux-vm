# HANDOFF — retrofit couverture de tests flux lang (matrice exhaustive + métamorphique)

**Mission : appliquer la directive permanente owner à la surface de tests CRITIQUE de
flux lang — « jamais de tests au coup par coup : matrice data-driven + lois
métamorphiques ; retrofit des tests critiques existants ». Audit d'abord, retrofit par
tranches scellées 2-CLEAN à ZÉRO FINDING (toute sévérité), preuves de morsure par
mutants.** Ce chantier est ORTHOGONAL au programme d'optimisation (qui a son propre
handoff `docs/HANDOFF-flux-opt-program.md`) — voir §4 coordination.

## 0. Setup

1. **Repo : `<historic remote>` — branche : `flux-test-retrofit`**
   (elle EXISTE déjà sur origin, ce handoff à son tip, basée sur wyckoff-game-draft).
   `git clone <historic remote> && cd m0trading && git checkout
   flux-test-retrofit && npm ci` — ou en worktree dédié si un clone existe (JAMAIS de
   stash/checkout dans un clone partagé). Rebaser sur wyckoff-game-draft au départ si
   son tip a bougé.
2. **Oracle byte pristine** (référence des sorties, déterministe cross-machine) : si
   `/tmp/deque-oracle/pristine` absent — `git worktree add --detach /tmp/pristine 989f95d03`
   + symlink node_modules, puis
   `node --experimental-strip-types scripts/flux-byte-oracle.mjs /tmp/pristine /tmp/deque-oracle/pristine dump` ;
   vérif : `… flux-byte-oracle.mjs <worktree> /tmp/deque-oracle/pristine compare` ⇒ 663/0.
3. Gate de référence au point de branche : `npm run test:flux` = **663 (661 pass + 2
   skips RUN_SLOW)** + `npx tsc --noEmit` = 0. La suite GRANDIT à chaque tranche —
   justifier le nouveau compte au commit. Aucun bench ici (pas d'ancre à recalibrer).

## 1. LE STANDARD (ce que « exhaustif » veut dire ici)

La directive owner : un domaine s'ÉNUMÈRE (matrice data-driven), il ne s'échantillonne
pas à la main ; les propriétés se gravent en LOIS MÉTAMORPHIQUES re-testables ; chaque
verrou PROUVE qu'il mord (mutants posés → suite rouge → restaurés). Exemplaires DÉJÀ
dans le repo, à répliquer tels quels :
- `src/flux/lang/locks.test.mjs` — L4/L5 : matrices (k, j) aux points singuliers
  {0, 1, p−1, p, 2p+1} × ancrages hostiles SCANNÉS × 8 familles d'état ; L6 : contrat
  épinglé par témoins + exception (L6bis) verrouillée ; L3 : mutants du scanner.
- `src/flux/lang/extrema-deque.test.mjs` — oracle scan EMBARQUÉ (la spec byte), matrice
  3-moteurs, métamorphiques ×2/miroirs, énumération exhaustive 1,88 M de motifs, 7+3
  mutants mordus mécaniquement.
- `src/flux/lang/wasm-runtime.test.mjs` — sweep différentiel runtime+setParams(K) ≡
  const(K) ≡ interp(K) sur liste × combos.
- `src/flux/lang/wasm.test.mjs` (récents) — matrice du contrat Q1 (jeton 0 falsy,
  NaN/±Inf, n≠, mutation-invisible contractuelle) ; verrou d'isolation du seam Q2.

## 2. PHASE 0 — AUDIT (livrable : `docs/AUDIT-flux-test-coverage.md`)

Inventorier CHAQUE fichier de test de `src/flux/{lang,display,pack}` (~30 fichiers) et
classer : **style** (matrice / mixte / au-coup-par-coup), **criticité** (loi-byte >
contrat runtime > infra), **trous** (domaines non énumérés, lois métamorphiques
absentes, morsure non prouvée). Produire un tableau + un ordre de retrofit priorisé
par (criticité × écart au standard). L'audit est une TRANCHE : il se committe, se
revoit (1 passe adverse suffit pour un doc), et fige le plan — ne pas retrofitter au
fil de l'eau sans lui.

## 3. TRANCHES DE RETROFIT PRESSENTIES (l'audit arbitre l'ordre final)

1. **Golden validation systématique des kernels** (= NEXT #4 du portage catalogue,
   docs/HANDOFF-catalogue-port.md — le seul item de couverture encore ouvert d'une
   liste numérotée) : câbler flux dans `golden-vectors.json` / étendre `i6.test.mjs` —
   matrice kernels × jeux de données × politique de tolérance (byte-exact vs la
   référence f64 flux ; borne ~6e-8 vs le natif f32, by design). Aujourd'hui 77/83
   goldens : énumérer le manque, le combler.
2. **Harnais métamorphique RÉUTILISABLE** (`metamorphic.test.mjs`) : les lois × les
   programmes en UNE matrice — préfixe/coupe (déjà L5 pour wasm : généraliser interp
   et live), shift temporel (données décalées ⇒ sorties décalées, kernels
   time-invariants), permutation des scripts d'un merge (ordre canonique ⇒ mêmes
   octets), invariance de capacité (G1), invariance de seed du corpus (mêmes stats de
   forme), sous-ensemble de plots (DCE ⇒ colonnes restantes identiques). Remplacer les
   métamorphiques éparpillés ad hoc par des renvois au harnais.
3. **Matrices kernel × domaine** dans interp/wasm : pour chaque kernel du catalogue,
   périodes {lo, défaut, hi, singuliers} × segments hostiles (trous de tête, graine
   interrompue, plat, ±Inf, ties, magnitudes) — remplacer les tests mono-exemple.
   S'appuyer sur `buildGateCorpus` (les segments sont déjà étiquetés) plutôt que de
   fabriquer des données neuves.
4. **infer/kinds/dag par énumération** : tous les builtins × arités/kinds d'erreur
   (ErrArg attendu par CONSTRUCTION de la table des sigs, pas par échantillon) ;
   frontières des bornes (lo/hi/fractionnaire/négatif) systématiques.
5. **Discipline mutants transverse** : chaque matrice retrofittée prouve sa morsure
   (mutant posé en prod OU dans le harnais → rouge → restauré, arbre propre au commit).

## 4. COORDINATION avec le programme d'optimisation (CRITIQUE — deux sessions parallèles)

Le programme d'optim (machine dédiée, branche `deque-extrema`) possède ACTIVEMENT :
`locks.test.mjs`, `opt*.test.mjs` (Q4 batch T1 + fuzzer P2.9), `flux-service.test.mjs`
et `wasm.test.mjs` (Q1/Q2 récents), `wasm.ts`/`opt.ts`/`limits.ts`/`wasm-run.ts` (Q3/O4b).
- **NE PAS toucher ces fichiers-là ici** tant que son §2 n'est pas passé (vérifier
  `git log origin/wyckoff-game-draft` et l'état de HANDOFF-flux-opt-program.md avant de
  réclamer un fichier). Le harnais métamorphique (tranche 2) se crée en FICHIER NEUF ;
  les matrices kernel (tranche 3) visent `interp.test.mjs`/goldens/i6 — hors de sa zone.
- Le fuzzer P2.9 (formes ALÉATOIRES seedées) appartient au programme d'optim ; ce
  chantier-ci couvre les matrices DÉTERMINISTES et les lois — complémentaires, zéro
  duplication. Si le fuzzer existe déjà au moment de la tranche 2, y brancher les lois
  métamorphiques comme oracles additionnels plutôt que de les re-tester à part.
- Rebaser fréquemment sur `wyckoff-game-draft` ; merger par tranche scellée (ff-only,
  vérif WIP concurrent dans la MÊME invocation que le merge, push).

## 5. LA MÉTHODE (identique au programme d'optim, non négociable)

1. ULTRATHINK avant de coder : lire le test existant EN ENTIER, recenser ce qu'il prouve
   déjà (ne rien perdre au retrofit — un test supprimé = une preuve dont la matrice doit
   hériter explicitement), vérifier les claims sur pièces.
2. Sanity oracle byte (663 compare) après tout édit qui touche du code moteur — le
   retrofit ne touche EN PRINCIPE que des tests ; tout écart = STOP et question.
3. Gates par tranche : tsc 0 + test:flux (compte justifié) + oracle si moteur touché.
4. **2-CLEAN à ZÉRO FINDING par tranche** : 2 revues adverses Opus séquentielles sur
   CLONE GIT autonome (`git clone --local --branch flux-test-retrofit <worktree>
   /tmp/retrofit-review` + symlink node_modules — JAMAIS rsync du worktree) ; verdicts
   prouvés ; tout finding ⇒ fix ⇒ streak à zéro.
5. Commits granulaires pathspec, message via `-F /tmp/msg.txt`. Fix-now ; zéro différé
   faisable maintenant ; audit deferred en fin de passe.
6. Zéro flaky : RNG seedé partout ; volume derrière RUN_SLOW (patron slowTest,
   tests/slow-guard.mjs).

## 6. PROMPT DE REPRISE (à coller tel quel dans la fresh session)

```
Setup : git clone <historic remote> && cd m0trading &&
git checkout flux-test-retrofit && npm ci (la branche existe sur origin, ce handoff à
son tip ; rebase-la sur wyckoff-game-draft si son tip a bougé).
Lis docs/HANDOFF-flux-test-retrofit.md EN ENTIER et exécute-le : (0) setup §0 (oracle
pristine 663 si absent) ; (1) PHASE 0 = audit exhaustif de la surface de tests
src/flux/{lang,display,pack} → docs/AUDIT-flux-test-coverage.md (style/criticité/trous
par fichier + ordre de retrofit priorisé), 1 revue adverse sur le doc ; (2) retrofit
par tranches dans l'ordre arbitré par l'audit (pressenties §3 : goldens systématiques
[NEXT #4 du portage], harnais métamorphique réutilisable, matrices kernel×domaine,
infer/kinds par énumération, discipline mutants) — chaque tranche scellée 2-CLEAN à
ZÉRO FINDING (toute sévérité, fix => streak à zéro) puis rebase + re-gate + merge
--ff-only dans wyckoff-game-draft + push (vérif WIP concurrent même invocation).

RESPECTE §4 (coordination) : ne touche PAS locks.test.mjs, opt*.test.mjs,
flux-service.test.mjs, wasm.test.mjs ni le moteur (wasm.ts/opt.ts/limits.ts/wasm-run.ts)
— ils appartiennent au programme d'optimisation qui tourne en parallèle sur la branche
deque-extrema ; vérifie son avancement (git log origin/wyckoff-game-draft +
HANDOFF-flux-opt-program.md) avant de réclamer un fichier limitrophe.

Méthode : ultrathink chaque tranche (lire les tests existants EN ENTIER — aucune preuve
existante ne se perd au retrofit) ; matrice data-driven + lois métamorphiques + morsure
prouvée par mutants ; gate tsc + test:flux (compte justifié) + oracle 663 si moteur
touché ; RNG seedé, zéro flaky, volume derrière RUN_SLOW ; commits granulaires
pathspec -F ; jamais de différé faisable maintenant. Signale-moi l'audit puis chaque
tranche scellée.
```
