# HANDOFF — campagne fonctions PREMIÈRE CLASSE (🏁🏁 CAMPAGNE CLOSE 2026-07-30)

## 0. CLÔTURE DE CAMPAGNE (état final — fait foi avec DESIGN §9 et les deux NOTES)

**Les 5 volets sont TERMINÉS. Tout est COMMITTÉ LOCAL sur `syntax-lane`, RIEN n'est
poussé depuis la reprise post-v25 (push protocolaire = GO owner, §0.3).**

- **P1-a** (cœur : FnVal def|lam|sel, sonde, occurs-fermeture, poison) : SCELLÉE
  2026-07-27, 2/2, 23 rounds, 80 findings, trunk `a167944d5`.
- **P1-b** (`_`-implicite positions d'argument) + **P1-c** (catalogue order/pred/fn/agg,
  normalisation comparateur→clé) : IMPLÉMENTÉES, vagues b-16..b-42×c-2..c-28 payées ;
  **sceau formel b∥c EN PAUSE owner (streak 0/2)** — les invariants sont depuis
  re-certifiés à chaque vague P1-d (0-écart), le risque résiduel est documentaire.
- **P1-d** (records de config, D-D1/D-D2) : **SCELLÉE 2026-07-30** — 12 paires
  (d.2..d.12), RULING owner « LOW/updates comments-tests = passe CLEAN » gravé,
  b-52×c-38 + b-53×c-39 = 2 passes CLEAN consécutives, 7 paires 0-HIGH/0-régression,
  verdicts inchangés depuis d.8. Contrats = NOTES-fns-P1bcde-contrats.md
  Post-d.2..d.12 + sceau.
- **P1-e** (sceau de campagne, 2026-07-30) : **e.1** docs 3 arbres — amendements datés
  posés dans `DESIGN-flux-lang.md` (§3.2.3 second-class levé discipline
  statique-entière ; §4.6.3 bullet catalogue première-classe),
  `DESIGN-flux-bounded-loops.md` §4 (« stay rejected » amendé, **contreseing owner
  dû**), book `01-what-is-flux.md` (« Functions are values ») ; **e.2** cluster
  mutants **FN-\*** (15, `scripts/flux-mutants.mjs`, suite T_FN = fns.test) — ancres
  statiques 1070/47 vertes, run `--only=FN-` = voir le commit e.2 ; **e.3** = ce bloc.

### 0.1 Gates finales (arbre de clôture)
tsc 0 · fns.test 221/0 · test:flux 3402/3396/0 (6 skips) · harnais non-régression
292/0 déterministe (`scratchpad/fns-nonreg/`, baseline committée) · ancres mutants
1070/47 · balayage de classe = `scratchpad/fns-nonreg/balayage-classe.mjs` (extraction
97,9 %) + `confrontation-classe.mjs` (registre : 16 lignes lâches, flip 4, Post-d.12).

### 0.2 Owner-gated (consignés datés, TOUS dans les NOTES — rien d'autre en vol)
sceau formel b∥c (0/2, pause) · élargissement LOI/sorties · rail dag du curry ·
alignement faces VALEUR/APPEL + accord éditeur 18 récepteurs · dette elDep (remT2) ·
contreseing bounded-loops §4 · push protocolaire + purge historique ancien serveur Git.

### 0.3 Push protocolaire (au GO owner)
fetch → rebase sur le tronc → re-gate UNION vert → push refspecs explicites
`--force-with-lease` (alias ssh `ancien serveur Git` SEUL porteur de clé, remote = origin ;
`ls-remote` d'abord, jamais de lease devinée) ; JAMAIS wyckoff-game-draft sans GO.
La purge HISTORIQUE ancien serveur Git (incident arbres oracles, 435 Mo) reste due au même GO.

---

# (ARCHIVE) HANDOFF P1-a — état au 2026-07-26 (pause owner en plein streak)
Worktree `~/m0trading-syntax`, branche `syntax-lane`. Plan qui fait foi :
`docs/DESIGN-flux-first-class-fns.md` (§8 découpage owner-contresigné ; §9 as-built = LE
journal détaillé, fait foi avec le code). Contrats d'implémentation :
`docs/NOTES-fns-P1a-contrat.md` (D-A1..D-A9, amendés D-A2′/D-A5) et
`docs/NOTES-fns-P1bcde-contrats.md` (tranches suivantes, D-B/C/D + alignement loops).

## 1. Où en est la tranche P1-a

**🏁 P1-a SCELLÉE 2026-07-27 — STREAK 2/2 (R22 + R23 CLEAN consécutifs), 23 rounds
adversariaux Opus, 80 findings payés, 137 lois FN-*, ST8/ST9 contresignés. As-built
final = DESIGN §9 (bloc SCEAU). CONTRESEINGS OWNER : DONNÉS 2026-07-27
(« ok continue », périmètre explicité) ; push protocolaire trunk enclenché ;
tranches b ∥ c AU TRAVAIL.**

Chaîne de commits (locale + poussée sur `origin/syntax-lane` à la pause) :
`abc987ce9` impl → `37caa2859` as-built → `58f45ae3e` R1 (6) → `ea716cc64` R2 (7) →
`2a8616115` R3 (5 — ARCHITECTURE : la SONDE d'évaluation remplace le peek ; occurs par
FERMETURE ; curry levé) → `795d770c9` R4 (4 — gate `_` env+portée-conscient ; hoBodyResult ;
budget de sonde) → `377887370` R5 (5 — selectApplied miroir du if ; ceinture any-slot ;
hasLive ; @ ; agg) → `bdbacbb77` R6 (4 — bras mort du sel-fold + probeApplied ; cond @clock
à l'ÉMISSION ; live(f) ; agg 3-causes) → `ba111448b` R7 (5 — badge live 2-canaux ; nz(f) ;
agg range/paren ; params HO héritent .fn) → `d08ccfcdd` handoff → `52f0053ad` R8 (4 — le
bras MORT d'un if-fn se SONDE à la CRÉATION [miroir du if-donnée] ; le refus any-fn
POISONNE [TypeError infer+éditeur mort] ; deque.fold passe le Synth RÉEL [4e site R7 F-5] ;
item-range ACCOMPAGNÉ refusé nommé) → `0d32ad545` R9 (3 — LE MODE-VALEUR : `probeFn` restaure
`formingGstar` [#8.3b — kernel du bras mort sous @ live(tf)] ; le callee-SEL triage ses
args UNE fois [input dupliqué par bras = 2 knobs pour 1 occurrence, valeurs fausses
muettes] ; fold const au 3e site d'apply [applyDagSelToVal — unsup A11 + badge du corps
mort d'un combinateur]) → `b48a52278` R10 (2 — les CELLULES du triage 3-états : le bras mort CASSÉ
se juge AVANT le mixte [un if de DONNÉES PURES à bras mort cassé était refusé « mixte »,
régression pré-P1-a, 4 cellules] ; un bind ÉCHOUÉ référencé rend null+causes réalisées,
jamais 'data' [le « mixte » usurpait la vraie cause A11]) → `ac559b7c5` R11 (1 — le 2^PROFONDEUR :
le bind fn-capable s'abaissait DEUX fois [sonde jetée + voie données], 8,8 s à prof. 24
sur des blocs imbriqués de DONNÉES PURES ; payé par un filtre NÉGATIF de spine) → `cdb0889a4` R12
(1 — le filtre était STRUCTURELLEMENT incomplet : toute queue « peut-être-fn » [abs(b),
l'idiome dominant] re-doublait, jusqu'au FAUX REFUS [ErrTotal] à prof. 16 avec un input
dans l'imbrication ; 2e VERDICT D'ARCHITECTURE, patron R3 : **la sonde ne JETTE plus son
travail** — protocole à QUATRE états, `{data: nœud}` réutilisé, `spineSurelyData`
SUPPRIMÉ) → `48d461377`+`b7aead5dc` R13+R13bis (5 — les BORDS du protocole {data} : cellule If
COMPLÉTÉE [miroir des 3 queues], {data: null}, `probeDataDiscarded`, 2 adoptions ;
R13bis = incident de gate réparé [mark de déferral → beforeBind ; gates à exit-codes
explicites désormais]) → R14 (5 — la revue-du-fix R13 : la position HO ADOPTE le {data}
[3e résurgence du 2^d, 22 s → 0,4 ms à d=22] ; la cellule If abaisse dans l'ORDRE de la
voie données [l'IDENTITÉ DES KNOBS était permutée — le curseur agissait sur le mauvais
paramètre — et les spans de code mort fuyaient] ; probeDataDiscarded sous inProbe [pin
(iii) — la cause différée survivait plus à une sonde jetée] ; la queue na laisse FUIR
formingGstar [miroir probeArm — symétrie #8.3b] ; l'échec d'un BIND de conteneur se juge
AVANT la ceinture pub-fn) → `390dc9b1c` R14 → R15 (3 — la revue R14 : l'adoption HO
exige un corps SANS `_` [le gate ne tire pas quand `_` est LIÉ — l'adoption lisait le
`_` EXTERNE : valeurs fausses muettes 8 verbes, HEAD ≡ PRE restauré] ; `probeFGLeak` au
fold-MARQUEUR [le jumeau sonde le mort dès que le pris porte un marqueur — #8.3b tire
≡ jumeau] ; le SNAPSHOT de failedBinds remplace l'inProbe blanket [la cause parlait
3 fois]) → `9fe9bd917` R15 → R16 (3 — revue R15 : la fuite FG au fold-marqueur SANS
ré-abaissement [5e résurgence du 2^d payée : FG capturé pendant la sonde de verdict,
{data} réutilisé] ; le poison d'une sonde-`_` n'est JAMAIS fatal au funnel [le wrap T8
re-lie — faux refus au diagnostic mensonger depuis R4, jamais croisé] ; la loi
FN-R15-F2 renforcée [cellule conteneur qui distingue]) → `671621ba9` R16 → R17
(3 — le miroir DAG du poison-`_` [probeUnderscoreBody : ni {data} ni null fatal, le
wrap re-juge] ; cond-na DONNÉES-cassés → {data: cst(na)} ≡ jumeau [la classification
{data:null} voyage — fold cv-défini et runtime compris] ; applyDagSelToVal COMPLÈTE
ses cellules données [miroir du sel node-mode : marqueurs/naLike/selectApplied — 6e
résurgence du 2^d payée, d=18 : 17 580 → 0,7 ms]) + STATUÉS ST8/ST9 owner (voir §9)
→ `3cd68e16f` R17+ST → R18 (4 — le 2^d à l'étage INFER [l'ADOPTION portée au funnel :
un corps donnée sans `_` ne se re-synthétise plus — 5 550 ms → 0,9 ms d'infer à d=20,
frappe éditeur dégelée] ; la classification {data:null} TRAVERSE les binds de conteneurs
[le RÉSULTAT dit le genre — sondé à écart ; contre-exemple R14 pinné] ; le gate `_` du
dag consulte le rail DEFS [ST8 hors-lambda] ; ST9 complété à deque.map/where [k16/k8 ≡
PRE, audit des 21 appelants clos]) → `3a287e0a4` R18 → R19 (4 — atLambda : le rail defs
ne lève le gate `_` que HORS positions lambda [def `_` appliquait au lieu du wrap :
valeurs fausses muettes] ; la classification juge JUSTE [suite-du-bloc marchée, null =
preuve FN, le corps dit le genre d'un apply — les causes VRAIES parlent] ; les échecs
de SONDE classifient [cst(na) ≡ jumeau, belt décimale classifiée] ; la loi FN-R18-F1
tue son mutant [d=30]) → `99f0ceaa4` R19 → R20 (3 — le FIXPOINT de la classification :
chaque échec PRÉSERVE son évidence de genre [sentinelle fn pour un bind fn-cassé,
placeholder na pour un données-cassé, from=bi], chaque sonde reçoit le contexte RÉEL
[classifyApplyShape aux rails triés], le callee-SEL classifie [placeholders + sonde du
sel appliqué] — plus JAMAIS de cst(na) muet d'une fonction [D-A8], plus jamais de
cause avalée) → `643247332` R20 → R21 (3 — les 3 hunks R20 eux-mêmes, la FORME FINALE
du coin : la sentinelle a une sémantique d'APPLICATION [{data: na} aux 2 portes
d'apply, clé partagée — appliquer un bind fn-cassé n'est pas la fonction], l'évidence
du bind d'entrée est PASSÉE à la marche [seed `entry`, la re-sonde faisait
T(d)=2·T(d−1), 8e strate du 2^d], le triage ne s'arrête JAMAIS avant la fin des slots
[l'ordre des paramètres ne change plus le genre — D-A8]) → R22 CLEAN (0 finding —
seed ≡ re-dérivation 7 050 programmes AVEC contrôle de non-vacuité [le 2^d ressuscite
×574-675 seed neutralisé], sentinelle confinée par instrumentation [0 hit hors-sonde
/ 7 960], invariance-à-l'ordre exhaustive [0/1 532], ≈66 k programmes sur 6 arbres,
137 040 appels éditeur 0-throw ; 2 consignés d'hygiène gravés §3) → R23 CLEAN
(0 finding — ORTHOGONAL : match/canvas/scène jamais balayés, matrice B 663 cellules
[17 routes × 39 ceintures × 2 étages], les 30 sites lambdaOf × routes = 361 cellules
0-asymétrie, fuzz 19 874 progr. à 9 causes de cassure NEUVES 0-anomalie, journal §9
re-exécuté 12/12, commentaires 16/16, non-vacuité DANS LES DEUX SENS, attaque ciblée
du consigné R22 tenue ; 2 corrections éditoriales gravées [hoFnOf→lambdaOf/30 sites ;
nuance D-A5 du message d'occurs]) = tête de lane. **STREAK = 2/2 — SCELLÉE.**

**Gates d'union — TOUTES VERTES sur l'arbre exact du commit R21 (exit-codes explicites)** :
`fns.test.mjs` 137/137 · `test:flux` 3173/0 · `npm run check` 15133 pass/0 fail (33
skips ; ancres de mutants comprises) · mutation `node scripts/flux-mutate.mjs
--changed=4377acc96 --jobs=6` = 147 → 146 killed / 1 doc-gap attendu (DG-guard4) /
0 invalid / 100 %. (R22/R23 = CLEAN docs-seuls : l'arbre SOURCE est resté celui du
commit R21 — ces gates SONT les gates du sceau.)

## 2. L'architecture livrée (résumé — le détail est §9 du design doc)

Sorte `fn` non-donnée (join → ⊤ toujours) ; FnVal `def|lam|sel` ride le Synth (I1 : kind
fn ⟺ .fn) ; capture = SNAPSHOT lexical (Env.snapshot / triple {env,strEnv,fnEnv}) ;
**routage par SONDE D'ÉVALUATION** aux deux étages (dagFnProbe = fnShapeCapable +
mentionsUnderscore(portée+env-conscient) + dagFnValueOf QUATRE-ÉTATS {fn|'data'|
{data: nœud}|null} — R12 : la sonde ne JETTE plus son travail, un verdict données de
conteneur porte le nœud déjà abaissé et l'appelant le réutilise ;
infer = synthFnCapable + sonde au funnel HO avec restauration diagnostics+budget) ;
occurs-check par identité de FERMETURE (key) + FN_LAM_DEPTH_MAX ; sel = cond abaissée à la
création, échantillonnée @clock à l'ÉMISSION, apply via `selectApplied` (miroir exact du
if-donnée : fold const bras-pris-seul + `probeApplied`, ceinture décimale A11,
selectBundles) ; 30 sites HO (`lambdaOf`) unifiés sur UN apply ; fnEnv = généralisation de strEnv
(triple dernier-bind-gagne, portées scopées) ; refus nommés §7.2 partout (plot/arith/
[CmpEq]/vec-el/charge/seed/match/@/live/nz/any-slot/pub) ; curry levé à tout étage.

## 3. Consignés (la liste ANTI-FAUX-POSITIFS des reviewers — NE SONT PAS des findings)

UFCS d'une liaison-fn hors v1 · défauts-lambda ne parsent pas (grammaire literal-only) ·
builtins/kernels jamais valeurs-fn (statué #2) · réf-de-def nue ADMISE aux binds ET aux
queues (statués #1, R2 F-4) · statué #7 curry = LEVÉ (plus une borne) · dag sans budget
d'expansion propre en dag-forcé (perf pré-existante mesurée identique pré-P1-a) · `_`
re-lié par let/bloc INTERNE compte libre (résidu R4, re-filtré par le gate env) · flake
éditeur M1 indentation (pré-existant, 3/3 vert isolé) · agg : réducteurs composites
(mean/stdev…) hors lift v1 ET liaison-à-agg différée c.3 (message honnête posé) ·
permissivité du bloc-props de mark (accepte size: fn MAIS AUSSI size: "abc" — pré-existant)
· décimal-sous-cond-runtime = infer-clean/dag-unsup SYMÉTRIQUE au jumeau données (patron
A11 pré-existant) · cond-na NON-cv-foldée à l'infer : le canal ANN (sink.live) sur-conserve
mais SYMÉTRIQUE fn ≡ jumeau (fail-closed #8, R7 F-1 résidu) · `stat.correl(close, 2,
<non-nœud>)` crash dag PRÉ-EXISTANT, jumeau données IDENTIQUE (blâmé `fc9a14bfe8` — hors
tranche, consigné R8) · extracteurs legacy (lambdaOf/lambdaArg) : item non-Ident nu DROPPÉ
et doublon dernier-gagne = pré-existants pré-P1-a (byte-compat T8) — seule l'asymétrie
avec le jumeau lié/parenthésé (refusé à la création) est consignée ; l'item-RANGE, lui,
refuse nommé partout (R8 F-4) · if-fonction à cond-na dont LES DEUX bras fn sont cassés :
ré-évaluation réelle → unsup honnête (le jumeau données dégrade en cst(na) — classe
« sonde échouée » R13, consigné R8) · le deparen manquant de lambdaOf/lambdaArg est
INOFFENSIF aux octets (constat R8, 34 programmes) · probeApplied/probeArm (site
marqueur/apply) omettent formingGstar mais SYMÉTRIQUE fn ≡ jumeau (R9 — données
intouchées) · famille color (hsl/hsla/rgb/rgba/oklch/mixHue/seq) crash PRÉ-EXISTANT sur
na/vec/record/décimal (oracle-tranché R9, classe stat.correl) · paren-range `((a..b), x)`
droppé = pré-existant (classe non-Ident) · imbrication de sels exponentielle EN TEMPS aux
deux modes d'apply (infer 0 ms) = « dag sans budget propre » (l'explosion EN NŒUDS était
R9 F-2, payée) · `loop` accepte un seed MESURE muet (A14, SANS fn — hors tranche, signalé
R9) · divergence de message stateful×range (infer arité / dag « identifiants nus ») —
LOW, les deux refusent nommé · chaînes de callee-{data} du MODE-VALEUR re-résolues
(dag-forcé seulement — l'infer refuse d'appeler une donnée ; consigné R14) · position
lambda à arité ≠ 1 sur un {data} : émissions du bloc conservées (programme refusé —
PRE ne l'abaissait pas ; R14) · les corps-`_` FN-SHAPED imbriqués : le double sonde+wrap
va jusqu'au FAUX REFUS [ErrTotal] aux DEUX étages (d≈16 — PRE compile ; STRUCTUREL : le
verdict fn d'un corps-`_` exige l'évaluation, le wrap re-lie — amendé R18, hors budget
v1) · ST9 a changé l'ordre des causes dag-forcé sur 6/14 cellules seed-cassé ×
lambda-cassée (déjà refusées à l'infer, aucune bascule — R18) · callee-bloc à BIND cassé : la cause interne (VRAIE)
parle au lieu de la ceinture non-nominale, hasLive/warn émis (contrat null = causes
conservées — contre-exemple gravé §9 R14 F-5 : le bloc infer-CLEAN à résultat-fn DOIT
parler par ses causes ; dag-forcé, inobservable en compilant) · relaxation pare-feu
R7 F-1 au code const-MORT (`if 1 then close else live(close) + _` compile, ErrFirewall
pré-P1-a) : PROUVÉE inoffensive R14 (hasLive false, dag ≡ jumeau sans live, toutes les
variantes atteignables refusent) — le fail-open est borné au code mort · les corps-`_`
FN-SHAPED aux positions HO gardent le double sonde+wrap (R15 — le verdict fn exige
l'évaluation, le wrap re-lie `_` ; les idiomes plats `_ * 2`/`_.close` ne sondent
jamais : plats ; pathologique = chaînes de BLOCS-`_` imbriqués, rare) · décalage d'ids k<id> résiduel à `loop`/`loop+until` UNIQUEMENT : la
DÉ-duplication du corps adopté entre itérations dépliées (PRE recréait le knob par
itération, ne gardait que le DERNIER ; HEAD n'en crée qu'un — 0 swap, valeurs
identiques, un GAIN ; réécrit R19, la cause « corps avant seed » était périmée ; la
direction durable clé-par-occurrence couvrira) · les 2 questions R16 sont
CLOSES par statués owner 2026-07-27 : ST8 (`_` nu = placeholder aux positions lambda,
aucun rail n'y capture — loi FN-ST8) et ST9 (seed avant corps, identité k<id> pré-P1-a
préservée — loi FN-ST9 ; direction durable clé-par-occurrence consignée hors tranche)
· un combinateur peut lire un `_`-fn par une réf INTERNE composite (nom ordinaire hors
position lambda — voulu, ST8) · à une position lambda, un corps COMPOSITE
`_`-mentionnant capture le rail fn-BIND (liaison vive locale) mais PAS le rail DEFS
(global — atLambda) : les deux étages d'accord, distinction gravée R20 · l'exponentiel dead-if/dead-tern imbriqués ≡ PRE
(consigné « dag sans budget propre ») · les divergences vs T19/pré-R20 de la classe
« H refuse avec la cause VRAIE là où T19 compilait un cst(na) muet d'une FONCTION »
(makers nommés nus, corps rendant un param-fn quel que soit l'ORDRE des args, apply
fn-cassé en callee) = la direction D-A8 GRAVÉE (R20 F-1 + R21 F-3), pas des
régressions ; les enveloppes `if na` de ces cellules relèvent du consigné R8 « deux
bras fn-cassés sous cond na » · les défauts de paramètres sont des LITTÉRAUX seuls
(grammaire) : la branche défauts-cassés d'applyDagLeafFromVals est un miroir durci
NON-exprimable (pas un doc-gap) · appliquer un bind fn-cassé rend {data: na} → le
programme COMPILE na-avec-causes (≡ T19/pré-R20, R21 F-1) — le REFUS ne vaut que pour
le bind nommé NU ou consommé à une position fn · (R22) un arg fn-CASSÉ coupe le
triage (refus cause-vraie, côté sûr) là où un données-cassé continue — asymétrie
ASSUMÉE pré-R20, invariance à l'ordre prouvée 0/1 532 : pas une violation R21 F-3 ·
(R22) la sentinelle n'existe QUE dans les fermetures probeFn de
classifyBrokenBlock/scopedLetFn ; applyDagResolved/applyFnCallSiteDag n'ont pas de
porte et la clé est partagée — INERTE PROUVÉ (0 hit hors-sonde / 7 960, 0 message
parasite / 4 080) ; invariant pour b/c/d : JAMAIS installer une sentinelle hors
sonde.

## 4. Après le sceau (l'ordre du plan §8, au GO owner)

P1-a scellée ⇒ push protocolaire trunk (`git fetch → rebase → re-gate → git push origin
syntax-lane:wyckoff-game-draft --force-with-lease=wyckoff-game-draft:<sha-vu>`) ⇒ tranches
**b ∥ c** (contrats dans NOTES-fns-P1bcde-contrats.md — b : `_`-implicite aux positions
d'ARGUMENT avec byte-compat T8/A14 [D-B1/D-B2] ; c : prélude flux-source + registre
qualifié + contrat comparateur (κ,κ)→dir avec piège-Java nommé + NORMALISATION
comparateur→clé par reconnaissance structurelle des FnVals [D-C1..C4 + D-C3-bis]) ⇒ **d**
records de config (fnFields, clés composées fnEnv `cfg.cmp` — 4ᵉ rail du patron strEnv)
⇒ **e** sceau (docs 3 arbres [dont l'amendement daté du plan bounded-loops §4 « First-class
functions stay rejected » — pré-GO, contreseing owner], cluster mutants `FN-*`, HANDOFF).
L'étage 1 du plan loops (`DESIGN-flux-bounded-loops.md`) arrive APRÈS la campagne — c.3
doit produire des CLÉS (ce que le sortLoop consommera), pas sur-investir l'unroll.

## 5. LE PROMPT DE REPRISE (à coller dans une session fraîche)

```
lire docs/HANDOFF-flux-first-class-fns.md puis docs/DESIGN-flux-first-class-fns.md §9
(as-built, journaux R1..R14) et les deux NOTES-fns-*. Contexte : tranche P1-a implémentée,
14 rounds adversariaux payés (57 findings), streak de sceau à ZÉRO, tête de lane = le
commit R14 sur syntax-lane, gates TOUTES CONFIRMÉES vertes sur cet arbre (§1 — fns
114/114, test:flux 3150/0, check 15110/0, mutate 146/146 0-invalid).
LA TRANCHE EST SCELLÉE (streak 2/2, R22 + R23). Ce qui reste, dans l'ordre :
1. ✅ CONTRESEINGS OWNER DONNÉS 2026-07-27 (« ok continue ») : le sceau · les
   consignés §3 (direction D-A8 vs pré-P1-a, consigné R8, asymétrie ST8, invariant
   sentinelle-sous-sonde R22, fn-cassé-coupe-le-triage, classe Y dag-forcé R23) +
   D-A9 · le GO b ∥ c.
2. ✅ PUSH PROTOCOLAIRE TRUNK FAIT 2026-07-27 : rebase 28/28 commits 0-conflit sur
   `3edcf3885` (le tronc portait lbl r29-33 + s4-3 p31-33) → re-gate UNION vert sur
   l'arbre rebasé (tsc 0 · fns 137/137 · test:flux 3279/0 fail · check 15440/0 fail ·
   mutate --changed=3edcf3885 = 151 → 150 killed + DG-guard4 attendu / 0 invalid /
   100 %) → push --force-with-lease : `origin/wyckoff-game-draft = a167944d5` =
   `origin/syntax-lane` (SYNC). Protocole pour les prochains push : fetch → rebase →
   re-gate → push refspecs explicites --force-with-lease (ancien serveur Git = URL explicite
   <historic remote> + update-ref manuel) ; JAMAIS
   wyckoff-game-draft sans GO owner ; JAMAIS une lease devinée depuis un sha court —
   `ls-remote` d'abord (leçon 2026-07-27 : un push lane rejeté « stale info » sur une
   lease fabriquée).
3. Tranches b ∥ c (contrats dans NOTES-fns-P1bcde-contrats.md) — chacune sa revue
   2-CLEAN, même discipline (sondes, lois, gates, §9). **ÉTAT : b IMPLÉMENTÉE + b-1 PAYÉ (scan 2-binders
   + rail defs) + b-2 PAYÉ (opt.* au supplément [namespace vide dans les tables,
   câblé optCall] ; UNSHADOWABLE sur la branche env des classifiers) ; consignés :
   F1 let-à-motif (b-1), crash dag-forcé arité-manquante pré-existant (b-2),
   sur-skips inertes agg/toMap. b-3 PAYÉ (HIGH-1 receveur-namespace OMBRÉ ⇒
   scan SHADOW-AWARE par réutilisation verbatim de nsReceiverLive/nsNameLive [une
   seule vérité] ; LOW-3 `_`-callee = mention [hof9(_(3)) vit] ; LOW-2 consigné
   [étiquette-avant-lambda = cause dérivée, REJ→REJ non-escaladable]). b-4 PAYÉ (MED-1
   TROISIÈME binder — let/bloc/destructure interne liant `_` couvre sa suite, le
   langage a TROIS binders et le scan les honore tous ; LOW-2 GRAVÉ : asymétrie
   types du shadow-aware, pré-existante, inerte hors dag-forcé prouvée 2 496
   cellules). b-5 PAYÉ (MED le QUATRIÈME binder — motif-record
   de match, racine + charges profondes ; l'audit mécanique clôt l'énumération
   contre la GRAMMAIRE : Arrow · Let · BlockExpr · spec-T8 · MatchArm(RecordPat),
   tous honorés ; LOW commentaires « deux binders » corrigés ×4). b-6 PAYÉ (MED le CINQUIÈME
   lieur — for-de-scène, FAIL-OPEN tué [le refus présentation-dans-l'analyse ne
   disparaît plus], Repeat couvert par symétrie ; LOW la clôture b-5 réfutée —
   la leçon gravée dans l'entête du scan : toute clôture se re-vérifie à chaque
   nouveau nœud liant). b-7 PAYÉ (MED le SIXIÈME
   RAIL — un ctor nommé `_` résout avant les defs : !ctors.has('_') aux 2 gates,
   miroir du rail defs b-1 ; la chaîne case-'Ident' auditée rail par rail ; LOW
   « Repeat inerte » réfuté — le cas est PORTANT, atteignable via `;`). Lois
   FN-PB1..PB15, suite 152/152. STREAK b : 0 — round b-8 À LANCER. **RÉGIME ALLÉGÉ
   (owner 2026-07-27, « on perd du temps ») : par PAIEMENT = typecheck + suite fns +
   lint d'ancres + re-run des repros (~3 min) ; le TRIO COMPLET (test:flux/check/
   mutate) ne tourne qu'au SCEAU de tranche et au push TRUNK (protocole inchangé) ;
   rounds restants = format COURT ciblé (dernier fix + échantillon, plus de
   différentiel de masse — 6 rounds × 0-div l'ont prouvé ; UN différentiel final au
   sceau) ; c.2/c.3 s'implémentent EN PARALLÈLE dans un worktree séparé.** c ENSUITE
   (design c.0 posé : c.1 prélude [module mort] → c.2 résolution → c.3
   comparateurs — c.2/c.3 APRÈS le sceau b).**
```
