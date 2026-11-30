# HANDOFF — P3 CANVAS · T6-RUNTIME (session fraîche)

> 2026-07-17. T4, T5-core et T6-LANG sont SCELLÉES ; T6-runtime est DÉBLOQUÉE.
> Ce document est le point d'entrée d'une session fraîche : il consolide le scope
> (3 registres), l'état du monde, le protocole gravé et les pièges. Le détail
> normatif vit dans `docs/HANDOFF-flux-lang-P3-canvas.md` (§6bis T4 · §6ter T6-LANG ·
> §6quater T5) — CE handoff ne le remplace pas, il l'ordonne.

## 0. État du monde (au push 2026-07-17)

- **4 refs sync = `d7aa69053`** (deque-extrema ≡ wyckoff-game-draft ≡ origin ×2).
  Tip scellé T5 = `06faadfaa` ; chaîne T5 = 19 commits rebasés 0-conflit sur 109
  commits owner (p5-spatial, flux-analyse — lanes DISJOINTES actives).
- Sceaux : T4 (§6bis) · T6-LANG statique (§6ter) · T5-core (§6quater : T5.a r3+r4,
  T5.b r6+r7, T5.c r13+r14 — 25 rounds, 11 purges, 3 scellants T5.c ont mordu).
- Gates de référence au tip : tsc 0 · flux SÉRIEL **1676 = 1670+6/0** · gpu-oracle
  **91/91** · check:wgsl 27/18/14 · det-math **88/0** · e2e **4/4 chromium** ·
  `npm run check` **11898 = 11867+31/0** · mutate FULL **302 = 301 killed +
  DG-guard4 (équivalent documenté) + 0 invalid** · oracle lang 663/0.
- ⚠ jumeau `p211-preintegration` = tag LOCAL, JAMAIS poussé (refspecs explicites,
  jamais `--tags`). Worktree `~/m0trading-t5video` = lane VIDÉO (brief V5) — NE PAS
  toucher ; l'item atlas/assets ci-dessous s'y COORDONNE sans l'implémenter.

## 0bis. ÉTAT T6R.a SCELLÉE — as-built 2026-07-17 (le SOCLE ; sceau local, PUSH EN ATTENTE)

**T6R.a = la TOTALITÉ RUNTIME au chemin peint** : le paint ne throw JAMAIS et n'émet
jamais un non-fini — na mort-visible partout ; la frontière (staticPosPV/validateur
T6-LANG) reste la ligne AVANT. **SCELLÉE 2-STREAK (round 7 CLEAN×CLEAN + round 8
A-scellant CLEAN) + POUSSÉE** — **4 refs sync = `0aee985f3`** (deque-extrema ≡
wyckoff-game-draft ≡ origin ×2) : rebase trunk-hot **110 commits owner/lanes absorbés
0-conflit** (les 10 de la tranche sur `origin/wyckoff-game-draft` `04436a048` ;
`36d51e6e2` ancêtre ⇒ rebase-forward propre). Gates d'union au tip rebasé : tsc 0 ·
det-math **89/0** · flux SÉRIEL **1818 = 1812+6/0** · oracle **663/0 BYTE-IDENTIQUE**
(lang-orthogonale) · `npm run check` **12027/0** · **mutate `--changed` 336 = 334
killed + DG-guard4 + 1 INVALID ÉTRANGER** (`UN-pending-delay` cible `infer.ts` [lane
units], find-string dérivée par un co-lane sur le trunk — PROUVÉ invalid au trunk base
aussi, PAS ma régression ; adéquation load-bearing 100 % 334/334). p211 absent du
remote. **FLAKE {AN-12, AN-19} = RÉSOLU** par le dé-module-scope (0 occ / 15 runs
parallèles + 8 rounds sériels ; fix STRUCTUREL — surface de pollution éliminée —, sorti
du registre des flakes). Historique local pré-push (parent de tranche = `36d51e6e2`) :
chaîne 9 commits `992eca078`…`3f1d2f92e` (+ ce handoff `4e6947596`, rebasé).

**Découpage validé owner (AskUserQuestion) : T6R.a socle → b réouverture per-barre →
c budgets/batching/atlas+contrat-V5 → d routage T5.** Les 5 différés T5 non-mandatés
(overshoot pré-easé, anim-conteneur, colorMix, per-jambe opacité, K per-instance)
REPORTÉS → **T7 GARANTI** (T7-DoD = drainer le registre).

**Chaîne (9 commits)** : `992eca078` feat (draw-list evalScalarRaw TOTALE + scene-pack
DÉ-MODULE-SCOPE [`PackAnim {bake,alpha}` threadé en param `pk`, zéro `let` module-scope]
+ gates total-finis self/gen/ancre/affine/yProject + evalActionPV lerp/anchor gatés +
overlay d.alpha isFinite + draw.ts `show()` échappe C0/bidi/surrogates par ATOMES) →
`66d487a92` blindage (cluster T6R + TRIAGE) → `87774c674` P3.18-rejet (docs, hors
technique) → `7b5322318` r1 (na≡prop-absente aux OCTETS ; abstention≠set-0 ; f32
re-scopée) → `4d8eeb475` r2 (**MEDIUM : la « ceinture overlay inatteignable » était
ATTEIGNABLE** — l'interpolation de tween débordait ⇒ gatée À LA SOURCE [le vol
s'abstient→store] ; frères ancre-action + moitié ±Inf) → `de6f1e4e5` r3 (8 sites-frères
du schéma passent par show()) → `affa6814a` r4 (4 discriminants restants [sweep r3
tronqué par head -30] + ±Inf du gate affine isolé + **MATRICE DE CLÔTURE** qui a trouvé
2 gates PAR ANTICIPATION, ni A ni B) → `bb2a23ea3` r5 / `3f1d2f92e` r6 (DOC-ONLY :
records du sweep corrigés). 8 rounds, 6 purges (4 code + 2 doc).

**Gates du sceau (tip `3f1d2f92e`)** : tsc 0 · flux SÉRIEL **1693 = 1687+6/0** ·
**mutate `--changed=36d51e6e2` 336 = 335 killed + DG-guard4 (équivalent documenté) /
0 invalid — 100 %** · oracle lang **663/0 BYTE-IDENTIQUE** · det-math 88/0. Bench §9
`scratchpad/bench-t6r-socle.mjs` (A/B parent↔feat entrelacé) : pack600 +0,2 % /
packMix −0,4 % / evalScalarPV +0,5 % = tout bruit (les gates = 1 comparaison fp-class
par feuille). Blindage/TRIAGE : `scratchpad/t6ra-sweep/TRIAGE.md` (matrice 21 gates ×
{drop,→0,→!isNaN} × pin ; sweep diag 81 hits = 27 show + 54 classifiés-sûrs).

**FLAKE {AN-12, AN-19} : 0 occurrence sur les 8 rounds sériels full-suite.** Le
dé-module-scope (hypothèse racine r13-A = état module-scope de scene-pack) est le fix
probable ; **à CONFIRMER par un run dédié post-push** (item de la tâche push). Si
confirmé, sortir la classe du registre des flakes.

**REGISTRE → T7 (enrichi par les revues, GARANTI owner) :**
1. **Fenêtre-magnitude géométrique** (A-r1 F3 ÉTENDU par A-r8) : le validateur ne borne
   pas la magnitude des `const`/scalaires ⇒ l'étage d'ASSEMBLAGE (xfPoint de groupe,
   produit `taille × groupScale`) déborde en **F64** (Inf/NaN aux slots GPU) APRÈS les
   value-gates, via des plans **VALIDÉS** — plus fort que le seul cast f32. Bénin
   (GPU clippe, alpha clampé rgbaToLE). La BORNER = décision T7 (borne de magnitude au
   validateur OU re-gate à l'assemblage) — pas de code sans ruling.
2. **3 commentaires narratifs `canvas.ts:110/:133/:163`** périmés DE FACTO par la
   totalité (« jetterait au paint » → rend na ; :163 réf `draw-list:588` stale
   pré-existante) — fichier NON touché par la tranche ; rafraîchir quand O1/T7 touchera
   canvas.ts.
3. **`loader.ts:130`** (clé meta.json de premier niveau interpolée brute) = même patron
   trojan-source que show(), mais HORS périmètre §6quinquies#2 (schéma du loader pack) —
   à étendre AVEC la tranche pack **O1 assetKeys**. **✅ FAIT en O1.a (2026-07-18)** :
   la CLASSE loader.ts entière fermée (clé meta + noms d'imports/exports d'un module
   forgé) + LA valeur d'assetKey au rejet moteur — feuille partagée
   `src/flux/lang/show-forged.ts`, pins craft-binaryen + mutants. As-built :
   docs/HANDOFF-flux-o1-assetkeys.md §1.
4. Les 5 différés T5 (overshoot / anim-conteneur / colorMix / per-jambe / K-per-inst).

**LEÇONS HARNAIS de la tranche (gravées) :**
- **Fermer une CLASSE énumérée, pas un site nommé** (ruling owner « anticiper plutôt que
  payer la review ») : chaque purge pose au TRIAGE l'énoncé de la classe + l'énumération
  MÉCANIQUE `wc -l`-vérifiée + la matrice membre × direction × pin, AVANT commit. **Aucun
  filtre lossy** (`head`/`tail`/`grep -v`) sur un sweep — la sortie intégrale se classifie
  (le `head -30` de r3 et le `grep -v show` de r5 ont chacun coûté un round). Un record
  d'inventaire porte sa **commande de comptage verbatim** (et en forme portable `-F` — le
  `$` nu est une ancre sous `ugrep`).
- **Cadence (ruling owner, option C) : dès le round 7, un finding record-only sur le
  TRIAGE VIVANT (scratchpad) = corrigé+consigné SANS reset du streak** (classe
  « F-1-TRIAGE hors-streak ») ; le reset reste pour code/test/couverture/claims de COMMIT
  (immuables → ERRATA). Un compte de message faux reste un DIRTY.
- **Sous-agents reviewers : gates en AVANT-PLAN séquentiel uniquement** — un mutate lancé
  en arrière-plan par un sous-agent le fait s'arrêter SANS verdict (aucune notification ne
  lui revient ; 2 occurrences B, récupérées par SendMessage). Interdire `run_in_background`
  explicitement dans les mandats de review.

## 0ter. ÉTAT T6R.b SCELLÉE + POUSSÉE — as-built 2026-07-18 (réouverture per-barre)

**T6R.b = la RÉOUVERTURE PER-BARRE position par position** (b1 `opacity` → b2 couleurs
→ b3 tailles → b4 fx-conteneur), **SCELLÉE 2-STREAK** (r1 CLEAN×CLEAN A-code×B-claims +
r2 A-seul SCELLANT CLEAN « PRÊT AU SCEAU : oui », patron paires-jamais-croisées) **+
POUSSÉE : 4 refs sync = `690056335`** (rebase trunk-hot 30 commits owner 0-conflit sur
`origin/wyckoff-game-draft` `a328ff092` + npm install). Chaîne : `91ea20bb0` b1 →
`ee5494f2b` b2 → `9775934c5` b3 → `d958585d8` b4 → records-r1 → sceau (SHAs post-rebase :
`fc2b7665f` b4, `497cda8e8` r1, `690056335` sceau).

- **RULING B' (owner, gravé 2026-07-17)** : les prims MONO-instance (backdrop,
  sparkline) évaluent TOUTES leurs feuilles per-barre — props ET `when` — à la barre
  LIVE `scene.lastBar` (stable au scroll ; l'option « dernière barre visible » REJETÉE :
  strobe au pan ; le legacy any-visible-match du when mono est MORT). Extension b4 : le
  fx per-barre d'un conteneur sur un descendant STATIQUE (i=−1) → lastBar aussi (le
  « master dimmer » agit sur les enfants const). PV sans feuille per-barre = contexte
  −1 EXACT (parité provider) ; `content` de sparkline reste fenêtre-décimé.
- **Table finale `SCENE_STATIC_PROPS`** : CONTAINER (group/repeat) `['at','stagger']` ·
  path `['rotate']` · sparkline `['at']` · backdrop/text/UNIVERSAL `[]`. `path.rotate` =
  porteur FINAL de la couverture par-branche du walker `pvHasPerBarLeaf` (10 forges
  migrées) + `sparkline.at` (bar/anchor) + `repeat.stagger` (forge conteneur).
- **Packer (scene-pack.ts)** : classifieur per-prop `perB(pv)` (1×/nœud, gated
  `nd.perBar`) ; opacité `opacAt` (nœud×fx, 4 branches) ; path = résolution PAR ANCRE
  (fill/stroke/width, trous na ⇒ instance skippée ib-alignée, loi per-ib) ; text =
  per-instance (color/fill/size — pression atlas consignée → éviction T6R.c) ; fx
  conteneur = `fxDyn` {o,r,s} + résolveurs `fxOpacityAt/rotI/scaleI` au contexte
  `fxCtx(i)` ; chaîne pivot per-instance (rotPV/scPV dans xfPoint, captures mutables
  crC/srC zéro-alloc) ; GÉOMÉTRIE de path sous scale per-barre = node-level à lastBar
  (`gsPath` — pas de slot d'échelle au mesh ; per-ancre → registre T7).
- **PERF (bench §9, scratchpad/bench-t6rb-perbar.mjs)** : claim « Δ≈0 statique » CASSÉ
  (+24 %, v1 closures par instance) puis RÉPARÉ (ternaires par-site gardés
  dynS/dynR/opDyn + hoists opE/opI/rotT) → **+0,3 %/+1,1 % TENU** ; la capacité coûte
  +19-24 % SEULEMENT aux plans qui l'utilisent (~23-28 ns/inst ; fold-to-col = piste
  T7) ; mono −8/−10 %.
- **Corpus** : 3 goldens crash-latents ROUVERTS (#8/#35 dot.opacity-since b1, **#5
  l'AURORE §15 b2** — fill mixé par l'analyse VIVANT, re-entrée à la galerie
  zéro-unsup) ; M13 draw-list 92→95 ; oracle 663/0 ×5 (dump frais à chaque base).
- **Gates du sceau (tip `690056335`)** : tsc 0 · flux SÉRIEL **1839 = 1833+6/0** ·
  oracle **663/0 BYTE-IDENTIQUE** (dump frais au trunk-base `a328ff092`) · det-math
  **89/0** · `npm run check` **12090/0** · **mutate --changed 354 = 352 killed +
  DG-guard4 + UN-pending-delay (étranger units, pré-documenté)**, adequacy 100 % ·
  e2e **4/4** (avant sceau) · +18 mutants T6RB (find-strings re-basés ×5 au fil des
  refactors).
- **REGISTRE T7 enrichi (T6R.b)** : ① rot des labels text NUMÉRIQUES (chemin cluster
  pousse rot=0 — asymétrie pré-existante élargie par b4 ; fix = avances de plume
  tournées) ② F3 étendu aux résolveurs fx-conteneur (colonne FINIE ≥3,4e38 ⇒ cast f32
  ±Inf ; pack TOTAL ; DoS earClip RÉFUTÉ — tol-floor sature 512 segs) ③ scale de path
  PER-ANCRE (slot d'échelle au kernel mesh) ④ fold-to-col des props per-barre chaudes
  (si l'usage réel paie les +19-24 %). TRIAGE : `scratchpad/t6rb-sweep/TRIAGE.md`
  (matrice P1-P22 × C1-C12 + log des rounds).

## 0quater. ÉTAT T6R.c SCELLÉE + POUSSÉE — as-built 2026-07-18 (budgets + batching + mémoire)

**c1 — BUDGETS CPU-bound** : spawnInto tronqué-COMPTÉ (`counters().spawnTruncated`,
forge-only — la frontière borne burst ≤ cap) + LA LOI DU DÉBIT (rateAcc clampé ≤ ring
AVANT floor : une sonnerie pleine max/frame ; divergence burst=COMPTE / rate=DÉBIT
consignée). over/life = durées d'auteur, pas de clamp (décision).

**c2 — BATCH + HORLOGE PER-INSTANCE (le cœur ; streak dédié 4 rounds/2 purges)** :
les éphémères (8 prims stream-homogène) batchent en draws count-N à identité
per-instance (`rows[]∥ib`, merge post-passe, split-on-target) ; les ANIMÉS batchent
aussi (fin-purs, `ephBatchAnimOK` — source unique compile⇄pack⇄overlay via
`prog.ephBatchOps`) : kernels EphA (`clock_j = slot.z − slot.w·a_t0`, stream t0
step-instance @loc 8/5), slot.w = msInv (stagger sacrifié-compté — il était inerte
sur les count-1). **SENTINELLE t0s[j] = −1** pour une rangée settled (gate PAR-SLOT
kind-fin dans animDelta/animAlpha — les transitoires passent, un bounce joue sur un
pool au repos) ; settle per-ROW à maturité = âge ≥ MAX(ms du PACK-SET ENTIER — la
leçon de fond des purges : les populations PACK [slotRank figé, jamais de promotion]
et RENDER [budget si partagé effets+gens] se modélisent SÉPARÉMENT, maturité/marques
= pack, écriture = render) ; marques au bornMs EXACT f64 ; alphaOnly dé-classifié à
la compile pour les batchables (IV-14). **BENCH : 4096 éphémères EN VOL ANIMÉ =
0,20 ms/frame (1 % du budget — 24-26 % avant)**, le tout-animé au prix du statique.

**c3 — BUDGETS MÉMOIRE (streak de tranche 2 rounds, gap glue fermé)** : PAGER
d'atlas PUR (`createAtlasPager` — caps 8 SDF + 4 RGBA = 6 Mo, RECYCLAGE en-place de
la page LRU, JAMAIS destroy [draws steady], `recycled` signalé → purge des caches
[slots stales = glyphe faux à jamais], touch aux hits) ; caches glyph/run LRU vrai
cap 4096 (le filet des NULL-géants) ; assets budget OCTETS 64 Mo (LRU au service,
éviction sans destroy [GC], remplacement destroy gardé) ; `atlasCounters()` ADDITIF
(V5 non figé). Fenêtres consignées : glyphes-recyclés sur op steady non-repacké ;
aliasing intra-pack au-delà de ~648@24px/pack (seuils scellant).

Sceaux : c2 = 4 rounds (2 HIGH réels purgés : intersection-empoisonnée-par-prog-
droppé ; gen-évincé-du-render-gelé-par-sentinelle) ; tranche = 2 rounds. TRIAGE :
`scratchpad/t6rc-sweep/TRIAGE.md`.

## 0quinquies. ÉTAT T6R.d SCELLÉE + POUSSÉE — as-built 2026-07-18 (routage T5) + REGISTRE T7

**d1 — GARDE COMPILE cible×kind** : effet à cible STATIQUE (key) à canal hors-kernel
= DrawListError (TAG_KERNELS = le miroir des 14 prims du pack, **PIN DE COMPLÉTUDE
DL-T6RD-6** : SCENE_PRIMS non-conteneurs ⊆ TAG_KERNELS — le trou svg du streak ne se
ré-ouvrira jamais) ; dynamiques = r6-A ; key inconnue = double-couche frontière/forge ;
conteneur ciblé = skippé-consigné (registre T7 ↓).

**d4 — TERME DE BASE ALPHA** : sweep/tween/spring-sur-opacity ROUVERTS (B10 levé) —
`animA = clamp(animMeta.z + K·c)` (fa[14], rétro-par-zéro) ; sweep/tween ⇒ baseA =
k·a const ; spring ⇒ k·from RUNTIME + `SceneAnimCtx.springLive` gate le fold-immobile
(springFrom reste PERMANENT — genBase(spring)=arg@i trahirait la loi draw-uniforme).

**d3 — ROT-AUTOUR-ANCRE** : le rot animé des paths remplis ROUVERT aux DEUX kernels
(r5-A levée) — VS seg U += anchor{ax,ay,0,mode} : mode 1 = ancre uniforme projetée
(contour mono-ancre ≡ i_pos du fill, sync PROUVÉE) ; mode 0 = MILIEU du segment
(line/sparkline self-spin, zéro donnée) ; mesh rot = i_rot + animDelta(6) per-ancre
natif ; KCH seg/mesh += 6 ; BORNE DE SYNCHRONIE : multi-ancres droppe rot aux DEUX.

**d2 — MATCH PER-IB** : l'offset fill/contour des paths per-barre MORT — split-on-
target (patron c2.a) : la barre visée sort MONO-barre, r6-A applique SYNC ; scope
`fxOps` (pose + expiration — REMPLACE le dirtyEph sur-large c2.c) ; fxHits per-ib
exact. AN-16 ② flippé (zéro drop, résorption).

Streak : 2 rounds, 1 purge (svg omis de TAG_KERNELS — le déviant matériel de B).
17 mutants. TRIAGE : `scratchpad/t6rd-sweep/TRIAGE.md`.

### §6sexies — LE REGISTRE T7 (drainé — la passation)

**Différés GARANTIS (le contrat T7)** :
1. rot-labels-numériques-cluster (T6R.b r1 INFO-1).
2. F3-fx-conteneur (T6R.b r1 INFO-2).
3. scale-path-PER-ANCRE (T6R.b b4 — slot d'échelle au kernel mesh).
4. **rot-per-ancre au SEG** (T6R.d d3 — slot d'instance ; lève la borne de
   synchronie des paths multi-ancres ; MÊME chantier que #3).
5. fold-to-col des props per-barre chaudes (T6R.b bench — si l'usage paie +19-24 %).
6. overshoot pré-easé non-clampé (§12).
7. anim de prop de CONTENEUR (§12).
8. colorMix/paint-pairs (§12).
9. per-jambe opacité (§12).
10. K per-instance `amp: feed` (§12).
11. **résolution d'effet sur CONTENEUR ciblé** (T6R.d d1 — keyOps d'un group ne
    matche aucun draw ; skippé-consigné).
12. **invalidation atlas→overlay** (T6R.c c3 — SI la fenêtre glyphes-recyclés gêne
    en usage réel ; sinon les compteurs suffisent).
13. **ancre pixel composite `dataSignal + Npx`** (amendement owner 2026-07-23 — orphelin
    de conformité P0 #7, audit spec↔engine du 23/07 ; lang §5①/display §4.5 GELÉS ;
    état probé : le token `Px` lexe, `infer.ts` le synthétise `num` ⇒ `plot close + 8px`
    = `[ErrDim]`). DoD : règle **[Coord]** au typage plein — constructeur de coordonnée
    à DEUX composantes (data + offset écran), JAMAIS une addition inter-sorte —,
    **CANVAS-only** (consommée en ANALYSE ⇒ `[ErrFirewall]`, même classe que `screen`) ;
    consommation aux ancres (`at:`, mark, positions de scène) ; runtime = les
    SCREEN_FIELDS/scalarAt existants (P16i-b) ; golden accepté-CANVAS + rejeté-ANALYSE.
14. **`live(…)` + pare-feu RÉEL** (amendement owner 2026-07-23 — orphelin de conformité
    P0 #8, même audit ; §3.2.5 gelé le liste dans `[ErrFirewall]`, §4.6.3 écrit
    `e @ live(tf("1h"))` VERBATIM ; état probé : `[ErrUnbound]` — le pare-feu documenté
    ne fire JAMAIS pour `live`). DoD : symbole hôte au registre d'inférence (forme
    `live(src)` + resample `@ live(clock)`, valeur plan-CANVAS « unité en formation,
    display-only ») ; lecture ANALYSE ⇒ `[ErrFirewall]` **au nœud de lecture** (clause
    capture-de-lambda §3.2.3 comprise) ; consommation CANVAS légale (overlay) ; runtime
    = lecture de l'unité en formation via la machinerie `updateLastUnit`/`liveReduce`
    existante ; goldens des DEUX sens + page docs corrigée (solde l'item 3 du registre
    `HANDOFF-flux-docs.md`, « documented, not enforced »).

**Dégradés v1 délibérés (documentés-comptés-testés — PAS des trous)** : fenêtre
glyphes-recyclés + aliasing intra-pack (c3, seuils quantifiés) ; asset > 64 Mo
auto-évincé gracieux + quirk remplacement×position-Map (c3) ; over/life sans clamp
(c1) ; f32 des offsets d'horloge < 4,6 h (c2.b) ; solo-frappé devant ses sœurs
pendant l'effet + split-inerte du pulse dynamique + repack redondant cible-non-path
(d2, by-design scellant) ; éviction 3-effets du slot alpha = vol à opacité pleine
(d4, cap-3 pré-existant compté).

**Constants du harnais** : DG-guard4 (équivalent prouvé, expect=survives) ;
UN-pending-delay (étranger — infer.ts appartient au trunk) ; classe flake
capture-e2e-sous-charge (protocole : e2e au calme).

**⏭️ PROCHAINE ACTION = O1 assetKeys (#10, GO owner acquis — la tranche multi-actifs
du pack), puis T7** (typage plein — **dont les items 13–14 du registre : ancre `px`
[Coord] + `live()`/`[ErrFirewall]`, amendement owner 2026-07-23** — + multi-échelle Y +
le registre §6sexies ci-dessus + la liste « PAS dans T6-runtime » §fin-de-scope). T6-RUNTIME EST CLOS (a/b/c/d scellées-
poussées, ce document est la passation). **Trunk HOT** :
`origin/wyckoff-game-draft` bouge (lanes flux-collections/p5-spatial/flux-analyse/
flux-editor/dp5 + t5video) — rebase avant push, comptes au parent direct.

**COORDINATION T5-VIDÉO (lane ACTIVE `~/m0trading-t5video`, branche `t5video-lane`,
base `origin/wyckoff-game-draft`)** — SYNC reçu 2026-07-17 : `scene-hosts-browser.ts`
= FICHIER PARTAGÉ (leur délégation T5V.b ~10 lignes vs mon eviction T6R.c — second à
pousser rebase) ; types additifs FIGÉS `ext?: string` (retour `hosts.asset()`) +
`extFrame?(clé)` (SceneHosts, type-only) — NE PAS re-modeler sans sync ; ext-textures
HORS-eviction, fallback rgba8 = asset évinçable normal (re-création paresseuse) ; clés
d'asset PARTAGÉES = politique tolérante aux genres inconnus ; budgets vidéo = ma
politique mais NE PAS FIGER V5 avant leur brief formel T5V.c ; bench jamais simultané
(annoncer les fenêtres). Merge de leur branche aux 4 refs = GO owner uniquement.

## 1. LECTURES OBLIGATOIRES avant d'agir (dans cet ordre)

1. `docs/HANDOFF-flux-lang-P3-canvas.md` EN ENTIER — surtout §6ter (T6-LANG as-built
   + « CE QUI RESTE — REGISTRE T6-RUNTIME », la liste GARANTIE par ruling owner) et
   §6quater (T5 as-built + registre + flakes + errata).
2. Mémoire `m0trading-flux-program.md` (protocole gravé + leçons harnais).
3. `docs/DESIGN-flux-scene-anim.md` §12 (les différés T5 routés T6) et
   `docs/DESIGN-flux-scene-events.md` (T4 — pools/budgets/effets).

## 2. LE SCOPE T6-RUNTIME (consolidation des 3 registres — découpage à VALIDER owner)

**Cœur garanti (§6ter, ruling owner « tout le reste sera fait à T6 ») :**
1. **scalarAt/evalScalarRaw TOTAUX à i<0** — valeur neutre mort-visible, jamais un
   throw au paint (aujourd'hui le throw « col/bar/isLast en contexte statique » est
   la dernière ligne ; scene-pack/draw-list).
2. **Réouverture per-barre POSITION PAR POSITION** — per-instance attributes au pack
   (opacity/couleur/taille per-barre de text/backdrop/path/sparkline + fx de
   conteneur) ; à chaque position rouverte : RETIRER l'entrée de `SCENE_STATIC_PROPS`
   (canvas.ts), producteur/validateur suivent la table automatiquement.
3. **Clamps de VALEURS au pack/overlay** (NaN/±Inf/hors-bornes runtime) + la garde
   valeur-kind (résidu forgé de mauvaise classe — le sous-cas classe-valeur ; le
   typage PLEIN des args reste T7).
4. **Evict atlas + politique assets** (dont vidéo — COORDINATION brief V5/worktree
   t5video, pas d'implémentation vidéo ici).
5. **Budgets pools/events EN VIGUEUR au runtime** (les caps T6-LANG sont déclaratifs
   + frontière ; T4.b honore spawn — compléter la boucle : rate/burst/effets/latches).

**Hérité T4.d (§6bis) :** 6. **Batching des éphémères** (v1 = 1 draw/instance,
consigné DESIGN §4 — le pool 256 instances = 256 draws aujourd'hui ; batcher sans
casser l'identité (op,row,BAR) des effets T5 ni le settle per-rangée).

**Routage T5 (§6quater/§12 — chacun UN item, à trier au plan) :** garde compile
cible×kind des effets (canal hors-kernel → validation) · match per-ib des effets
inst multi-GPU-par-barre (ferme l'offset fill/contour du path per-barre) ·
rot-autour-ancre au contour seg (rouvre rot animé des paths remplis) · terme de
base alpha (rouvre sweep/tween/spring-sur-opacity) · overshoot pré-easé non-clampé ·
anim de prop de CONTENEUR (T6-runtime+) · colorMix/paint-pairs · per-jambe opacité ·
K per-instance (amp: feed) · **paramétrer animBakeMap/animAlphaPvs (sortir du
module-scope scene-pack) OU isolation-processus CI** — ferme la classe de flake
{AN-12, AN-19} (hypothèse racine r13-A).

**PAS dans T6-runtime :** typage plein (T7) ; multi-échelle Y (T7) ; vidéo (worktree
t5video) ; `now()`/rand/pick vifs, anim de when, bare-pair naissance, halo glow,
texte-size anim, stagger inter-rangs, replay when-toggle (T7/registre).

## 3. DÉJÀ FAIT (ne pas refaire — la « sous-tâche déjà faite »)

- **T6-LANG entière** (§6ter) : allowlists ×8, clés closes null-proto, règle
  positionnelle SCENE_STATIC_PROPS × pvHasPerBarLeaf (3 feuilles feed/bar/isLast),
  per EXACT, budgets RE-COMPTÉS miroir finish(), strings closed-neutral, resserrage
  pools.prim. La moitié STATIQUE du sanitizer est scellée — T6-runtime ne touche pas
  à la frontière, elle ferme le RUNTIME.
- **T5 a déjà fermé** : settle/anim complets, effets ciblés (identité (op,row,BAR)),
  invalidation freshOps/marques différées, admission KCH source unique — les items
  T5 listés ci-dessus sont des RÉOUVERTURES contrôlées, pas des trous.
- T4.b honore déjà les caps de spawn ; le validateur re-compte les budgets.

## 4. PROTOCOLE (gravé — invariants owner, NON négociables)

- **PLAN AVANT CODE** : découpage a/b/c/d proposé et VALIDÉ owner (AskUserQuestion),
  bench-gated (§9 : enrichir le banc à CHAQUE tranche + expliquer les ±).
- **2-STREAK par sous-tranche** (A code × B claims, Opus, clones figés /tmp,
  verdicts perdus ⇒ relancer) ; **max 2 reviewers en parallèle** ; cadence amendée :
  B per-round tant qu'il mord, A-seul + B-clôture quand B durablement CLEAN ;
  un CLEAN honnête est un CLEAN ; les CLEAN sont SUPERSÉDÉS par un finding
  postérieur dans la même surface.
- **BLINDAGE MÉCANIQUE avant revue** (sweep/pins) ; mutants SÉMANTIQUES (jamais un
  kill syntax-dégénéré) ; épingler les rejets PAR CODE (diagCodes), jamais par
  message ; chaque compte se RE-MESURE au parent direct (classe F-1).
- Gates à CHAQUE commit : tsc · test:flux sériel · mutate --only SEUL (jamais
  concurrent — et JAMAIS d'édition source tant qu'un mutate vit : pgrep, pas pkill) ·
  oracle 663 si lang touché · det-math (tout src/flux) · check avant push.
- Commits `git commit -F` (jamais -m), trailer
  `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.
- **TRUNK HOT** : fetch + rebase avant CHAQUE push, refspecs explicites, JAMAIS
  `--tags` ; npm install post-rebase ; gates d'union re-vérifiées au tip rebasé.
- RÉPONDRE AUX QUESTIONS owner EN TÊTE de message ; mémoire à jour à CHAQUE étape ;
  pas de zèle (aucun item sans propriétaire/ruling).

## 5. WATCH-OUTS

- **Flakes connus** (registre §6quater) : classe {AN-12 ~1/20, AN-19 ~1/39} sériel
  full-suite, 0 isolé, prod prouvé intact — relancer UNE fois, consigner. L'item
  « paramétrer les maps » du scope PEUT la fermer — si pris, re-caractériser après.
- gpu-oracle : une scène NEUVE = BOOTSTRAP seul (rm+run) — `--update` global
  re-enregistre LES 91.
- Les lanes owner bougent (p5-spatial, flux-analyse, dp5) — commits intercalés
  possibles dans le working tree ; comptes au parent direct.
- e2e HORS check (npm run test:flux-e2e — 4 chromium headed) : les lancer aux
  tranches qui touchent overlay/pack/events.
- Le bench T5 vit à `scratchpad/bench-t5c-anim.mjs` (packs≡1 = claim load-bearing).

## 6. PROMPT DE DÉMARRAGE

Le prompt prêt-à-coller vit en fin du HANDOFF maître (§7) pour le contexte général ;
pour T6-runtime, utiliser le prompt fourni par la session de clôture T5 (mémoire
`m0trading-flux-program.md`, entrée du 2026-07-17) — repo `~/m0trading`, branche
`deque-extrema`, ff `d7aa69053`, lectures §1 ci-dessus, REPRISE = T6-runtime,
PLAN AVANT CODE.
