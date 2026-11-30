# HANDOFF — campagne post-SAB (5 items), état au 2026-07-27

Worktree `~/m0trading-t7`, lane `t7-lane`.
**🏁 ITEM #1 `def.label` SCELLÉ (2026-07-27). Ordre des items : ① ✅ CLOS · ② dérive EN/FR
guarantees ← EN COURS · ③ multi-échelle Y · ④ T-forming-kernel · ⑤ per-sink live→renderers.**
Tout est poussé sur les deux branches ; le tronc bouge vite, la convergence se refait à chaque
item (RULING PERMANENT owner : merger + pousser dans `wyckoff-game-draft` AVANT chaque item).

⚠ une version antérieure de cette ligne annonçait `850642423` : c'était l'état AVANT le commit de
ce handoff lui-même. Le SHA d'un document qui se commite ne peut pas être celui qu'il annonce —
lire `git log --oneline -1 origin/t7-lane`, jamais ce fichier, pour connaître la tête.

---

## 0. 🏁 ITEM #1 `def.label` — **SCELLÉ le 2026-07-27** (GO owner)

**Le volet est CLOS.** Refs du sceau : `origin/t7-lane = a204181ec`,
`origin/wyckoff-game-draft = 4647cc9f8` (ne pas se fier aux SHA — lire `git log -1 origin/t7-lane`).

### Le critère, et pourquoi il est atteint

Le ruling owner du 2026-07-26 posait DEUX portes : (a) deux rounds CLEAN consécutifs ; (b) trois
rounds consécutifs sans trouvaille de COMPORTEMENT. La porte (b) est franchie **avec quatre
rounds au lieu de trois**, à condition de lire la courbe avec la distinction que le r30 a
introduite et que les rounds suivants ont confirmée :

> **Les « comportements » d'un round de HARNAIS sont des JAMBES SANS GARDIEN — le code est
> correct, c'est la surveillance qui manque. Ce ne sont pas des bugs du livrable.**

Défauts RÉELS du **code** du livrable, par round : 2 au r27 · 2 au r28 · **1 au r29 · 1 au
r30 · 0 au r31 · 0 au r32 · 0 au r33 · 0 au r34**. Et les défauts des rounds 28 à 34 étaient
tous, sans exception, **des TEXTES de la purge précédente ou des GARDE-FOUS qu'elle venait
d'écrire sans les surveiller** — jamais le comportement de `def.label`.

### Ce qui a décidé le sceau : la récursion n'a pas de fond, et c'est MESURÉ

La campagne a glissé d'objet. À partir du r31, chaque round trouvait des défauts dans la purge
du round précédent : r31 écrit un gate → r32 mesure qu'il n'est pas sondé (18/31 décisions
aveugles) → r33 mesure que les outils de surveillance ne sont pas dans le dépôt → r34 mesure que
la fixture du r33 ne discrimine rien et que la boucle des fichiers n'a jamais été sondée. Ce
n'est pas une convergence, c'est une régression contrôlée : **la purge fabrique les trouvailles
du round suivant.**

Et le fond n'existe pas — la revue B du r34 l'a prouvé par sondage : **sur 16 décisions du gate
prises HORS de toute liste de contraste, 7 sont aveugles et 1 est PORTEUSE.** Il y aura toujours
une décision non surveillée un cran plus bas. Continuer aurait produit d'autres trouvailles
vraies, et aucune sur le livrable.

### L'état livré, mesuré sur l'état FINAL poussé

`npm run check` **15 478 / 15 445 pass / 0 fail** · flux sériel **3 285 / 3 279 / 0** · catalogue
ENTIER `--jobs=8 --no-cache` **1 055 = 1 044 tués / 11 survivants TOUS documentés / 0 invalide /
0 erreur, adéquation 100,0 %** · gpu-oracle **104** · e2e flux-scene **4/4** · contraste markup
**46/46** · contraste invisible-source **30/32** (2 aveugles DÉCLARÉES, ceintures dominées,
prouvées par portée) · `markup-escape-fence` **709 LUS sur 709 listés** · `invisible-source`
**814 + 509 fixtures = 1 323 listés** · anchors **1 055 mutants / 46 cibles** · occ ×2 +
post-mutate propres.

### Ce que le volet a produit, au-delà du libellé

- **Le libellé lui-même** : voix d'auteur pour les 4 sinks d'analyse (dont `repeat` imbriqué),
  écho jugé ENTIER-à-ENTIER par un prédicat unique, « vide ≡ absent » dérivé une seule fois,
  libellé INTERPOLÉ traité comme le littéral, la classe invisible échappée sur toutes les voies.
- **Quatre gates** avec échec fermé et invariant de complétude : `markup-escape-fence`,
  `svg-series-fence`, `tsc-coverage`, `gpu-display-fence`, plus le NÉ du volet
  **`check-invisible-source`** (aucun contrôle de direction brut hors fixture).
- **Le catalogue** passe de ~1 020 à **1 055 mutants et 46 cibles** — `scripts/` y entre pour la
  première fois (2 graines `GATE-*`), ce qui lève le résidu « scripts/ sans mutants ».
- **Une méthode**, transférable aux items suivants : le CONTRASTE (muter le garde-fou et exiger
  qu'un contrôle rougisse), la carte JAMBE→GARDIEN, et la règle « une décision non sondée n'est
  pas gardée, quelle que soit la couleur de la suite ».

### ⚠ CE QUI RESTE OUVERT — chantier SÉPARÉ, chiffré, NON bloquant pour l'item #1

1. **Migration contraste→catalogue** : verdict **GO sous deux conditions** (revue B r34, mécanisme
   prouvé à l'échelle : 75 entrées portées, 73 killed / 2 survived, croisement 75/75 avec le
   contraste, zéro ligne de harnais neuve). Conditions : les 2 aveugles déclarées se portent en
   `expect:'survives'` + `documented-equivalent` ; et le budget est un choix d'owner —
   **+12 min 09 s** sur le run de clôture `--jobs=8` (qui TRIPLE), **≈ 32 min** sur un
   `predeploy` à cache froid (le cache est `.gitignore`d : toute machine neuve paie ce prix).
   ⚠ **Elle ne CLÔT PAS la dette** : elle verse le NUMÉRATEUR, le DÉNOMINATEUR reste une liste à
   la main. Ordre des lots au verdict `scratchpad/LBL-review-r34-B.md`.
2. **`expectLeg`** (asserter la JAMBE de mort d'un mutant) : faisabilité prouvée, **moitié
   STATIQUE recommandée** (8 lignes dans `check-mutant-anchors`, 0 exécution, ~78 ms, rougit 11
   notes — c'est un gate d'HYGIÈNE de note, pas de sûreté, et il faut l'écrire en le disant). La
   moitié DYNAMIQUE ne vaut que si elle est EXHAUSTIVE et court-circuite le cache d'élagage.
3. **Les 5 gates NON-fence** (`purity`, `layers`, `timing`, `det-math`, `codex-drift`) passent
   VERTS sur un pathspec entièrement neutralisé — DIFFÉRÉ OWNER depuis le r27, correctif
   mécanique (patron r26/r34).
4. **89 jambes de propriété sans gardien** dans le volet, classées en entier (r30/r34) : 10
   porteuses — toutes gardées depuis —, 20 par proxy, 16 témoins, 18 sans site, 6 hors volet,
   plus la 6ᵉ classe « couverte par un autre fichier ». **Question utile pour la suite : pas
   « le compte baisse-t-il ? » mais « une purge a-t-elle touché le volet ? » — `git diff --quiet`
   y répond en 3 s au lieu de 38.**

### Résidus DÉCLARÉS du livrable (assumés, écrits dans le code)

`escapeHtml` est HTML pas CSS · le crible ne lit que l'AST (un commentaire INTERNE à l'expression
tracée atteint le libellé — échappé par `safeLabel`) · gate : VALEUR non littérale en syntaxe
d'attribut, exemption ATTRIBUT JSX · `plot close as z` ⇒ « close as z · z » · `paneLabel` élidé vs
`def.label` entier · le pack lit BRUT · `opts.label` non-string jette (frontière typée) ·
`opts.id` atteint-mais-mort · nowsp/crlf équivalents par redondance DOUBLE · jumeaux multi-def
identiques (choix d'auteur) · la branche COMPOSÉE n'échappe pas (défendu au commentaire de queue).

---

## 0ter. ITEM #2 — rés. B livrée, purges CONTINUES, SANS DIFFÉRÉ — l'état courant vit au DERNIER bloc rN (cet en-tête ne porte plus ni compte ni round COURANTS — r14 A-4 : les jetons historiques r5/r13/r11-A de cette parenthèse sont des DATES, pas des états ; il datait de r5 quand r13 tournait, R-3 11ᵉ occ.) — **PAS SCELLÉ tant que 2 CLEAN strict sur un même round (ruling owner)**

**Ouvert le 2026-07-27, après le sceau de #1.** Design : `scratchpad/GUAR-design.md` ·
mesure I7 : `scratchpad/GUAR-i7-mesure.md`.

### La dérive consignée n'était pas la bonne — et le vrai défaut est ailleurs

La note d'origine disait « guarantees.md anglais / 5ᵉ-ligne vs UI 4-items FR ». Mesuré :
1. **La langue MIXTE du panneau est CONFORME** — `No-repaint`/`No-lookahead` en anglais,
   `Déterministe`/`Mémoire bornée` en français, c'est LITTÉRALEMENT ce que
   `DESIGN-flux-lang.md` écrit à ses DEUX endroits (:999, :1240). **Franciser serait s'écarter
   de la spec.** À ne PAS faire sans ruling.
2. **La vraie dérive documentaire** : `guarantees.md` (guide ET site) décrit **SEPT** garanties,
   100 % en anglais, d'une nomenclature ENTIÈREMENT différente des cinq puces du panneau, et
   **aucun des deux ne renvoie à l'autre**. C'est le travail restant de l'item.
3. **Le défaut de conformité** : la spec exige CINQ entrées, l'implémentation en a QUATRE —
   `Byte-identique` **n'a jamais été implémentée** (aucun commit).

### FAIT CORRIGÉ CE JOUR : la liste n'avait AUCUN gardien

Le design supposait qu'un pin avait « gravé le compte faux ». **Mesuré : pire.** Le « les 4
statiques restent » vivait dans un **MESSAGE**, pas dans une assertion ; aucune assertion du
dépôt ne contraignait la longueur ni le contenu de `GUARANTEES` (11 usages : que des
`.includes`/`.some` sur le badge live et la ligne per-série ; les 3 mutants `T7I84` visent le
badge). **Prouvé par exécution** : ajouter une entrée laissait la suite éditeur **336/336
VERTE**. C'est exactement la classe du round 34 de l'item #1 — une propriété que rien ne tient,
dans un panneau dont la spec dit qu'il liste des propriétés DÉMONTRÉES.
⇒ **CORRIGÉ** : un pin de CONTENU et d'ORDRE (`deepEqual` sur la liste, + l'interdiction
explicite de `Byte-identique` tant que la décision n'est pas prise), et **DEUX mutants** qui le
gardent dans les deux directions — `GUAR-static-drop` (une entrée retirée) et
`GUAR-byte-unproven` (la 5ᵉ ajoutée sans preuve). Les deux KILLED.

### ⚖️ LA DÉCISION QUI REVIENT À L'OWNER : la spec se contredit

`DESIGN-flux-lang.md:999` dit que le panneau liste les propriétés **« démontrées
STATIQUEMENT »** — puis y met `✓ Byte-identique`, qui ne peut pas l'être. Mesuré :

| fait | mesure |
|---|---|
| I7 est-il tenu ? | **OUI, solidement** — gate BLOQUANTE dans `compileDagWasm`, comparaison **64 bits** (payload de NaN et signe du −0 compris), corpus hostile ~2 000 barres, **29/29 kernels**, **305 sites d'appel dans 50 fichiers de test**, et la gate MORD (vérifié : 1 LSB retourné sur les imports det-math ⇒ compilation refusée) |
| …mais QUAND ? | **APRÈS** que le panneau a parlé — la compilation WASM est **asynchrone, en Worker**, et le panneau n'en apprend **jamais** l'issue |
| …sur QUELLES données ? | le corpus SYNTHÉTIQUE, **jamais celles de l'utilisateur** : `realDataChecked` mesuré **faux 57/57** au navigateur (la requête ne porte pas `data`) |
| …pour QUELS programmes ? | **17/272** de la doc n'ont AUCUN dag (hors tranche moteur ⇒ pas de WASM) ; **150/272** passent une gate **VIDE** (`ok:true` sans une seule colonne comparée) |

**Trois résolutions, chiffrées :**
- **A — afficher inconditionnellement : À REJETER.** Affirmation non tenue pour les quatre
  raisons ci-dessus. C'est la faute que #1 a mis quinze rounds à extirper.
- **B — conditionner à un FAIT observable** (`✓ Byte-identique (interp ≡ WASM : N barres × M
  colonnes)`, rien tant que la gate n'a pas rendu, rien si `sinkColumns === 0`). La matière
  existe (`handle.gate` voyage déjà jusqu'au service et y est stocké). **Coût mesuré** : le fait
  est ASYNCHRONE ⇒ notification depuis `flux-service.ts` (**7 sites** `slot.state = 'ready'`) ou
  interrogation depuis `realBridge`, + un fil de bridge, + le re-rendu (`preview.onChange`
  existe). Change la NATURE du panneau : de « propriétés statiques de ce programme » à
  « statiques + un fait dynamique ». **Bonus quasi gratuit** : refaire remonter `optDiag`,
  aujourd'hui PERDU (`grep -c optDiag` = 0 dans `flux-service.ts` et `indicator.ts`) — une
  divergence d'optimiseur est absorbée en silence côté navigateur (les valeurs servies restent
  celles de l'interpréteur, le repli O0 étant gaté : c'est un signal perdu, pas un bug de
  correction).
- **C — ne pas afficher, amender la spec** : retirer `✓ Byte-identique` des trois endroits
  (:999, :1240, `guarantees.md`) et renvoyer à la page « guarantees », où *Byte-determinism* est
  déjà l'une des sept. Le panneau redevient intégralement cohérent avec sa propre clause
  « démontrées statiquement ». **Coût : trois éditions doc, zéro risque.**

**Ce qu'il ne faut PAS faire** : formuler la 5ᵉ entrée comme une propriété du SYSTÈME (« le
pipeline ne sert jamais un moteur divergent ») dans un panneau qui décrit ce que **CE programme**
a gagné — vraie ou non, ce serait une erreur de catégorie, et la catégorie est précisément ce que
l'item #1 a rétabli.

### ✅ ARBITRÉ : RÉSOLUTION B (GO owner 2026-07-27 — « la conditionner à un fait réel ») — LIVRÉE

Design : `scratchpad/GUARB-design.md`. Revue r1 (2 jambes Opus, verdicts
`scratchpad/GUARB-review-r1-{A,B}.md`) : A DIRTY (F1 majeur + F2/F3/F6) · B DIRTY (B-1/B-2) —
TOUT PURGÉ le jour même. As-built POST-PURGE :

- **Le fait (service)** : `gateFactOf(id)` — la slot des **DÉFAUTS du register** (r1 A-F5 :
  « première prête » DÉRIVAIT sous l'éviction LRU d'un drag de knob, 2009 → 2193 barres
  mesuré ; l'épinglage `ik` le tue, et les buckets d'une même cfg portent le même corpus)
  sur l'entrée COURANTE de l'id (`idEntries`, écrasée au re-register OK : la course
  d'identité meurt là ; un register REFUSÉ ne remappe rien — jambe r1-B4). VÉRITÉ BRUTE
  (gate vide rendue telle quelle — la politique est au panneau). `onCompileSettled(cb)` :
  bus dans le `finally` de `track` — UN point d'étranglement (6 sites track : kickCompile,
  kickSet, kickPart, **kickFleetRun — le plus fréquent, un règlement par LOT de flotte**,
  intégrité IDB, keyP). ⚠ L'ABONNÉ DOIT FILTRER : un règlement n'implique pas un re-render.
- **La politique (panneau)** : `byteLine()` dans `state()`, PULL-on-read. Garde SYMÉTRIQUE
  (r1 A-F3/B-B8) : `bars` ET `sinkColumns` doivent être des nombres FINIS > 0 sans coercition
  (« 0 barres × 2 col » serait une preuve sur zéro barre — le littéral existe, gate par
  défaut de wasm-run ; un toString hostile n'atteint jamais le template). **DELTA-GUARD**
  (r1 A-F1, le majeur) : le cb settle ne tire `notify()` — canal GÉNÉRAL où params-overlay
  reconstruit son panneau (innerHTML='', patch de knob purgé) et la sonde ré-arme 12
  relectures — que si la LIGNE AFFICHÉE change ; un règlement de flotte/même-fait est un
  no-op (démolition par RÈGLEMENT éteinte — mesurée jsdom par la revue ; reste UNE
  démolition déterministe à l'ÉVICTION de la slot épinglée, r2 R-2 ci-dessous).
  Le `status==='ok'?` devant byteLine est LOAD-BEARING (r1 A-F2, mutant survivant de la
  revue) : seul gardien de la paresse de gateFact (ensureService au boot sinon) — désormais
  muté-gardé. Abonnement PARESSEUX au 1er register **ok** (un refus ne s'abonne pas — r1-B3).
- **Bonus livré** : `optDiag` remonte (transport-frais → slot → fait → panneau, échappé
  showForgedLong NON-BORNÉ — gardé par une fixture 161 unités, r1 B-B2 : les fixtures
  courtes laissaient survivre la borne 64). JAMAIS persisté (session-only — les DEUX pages
  guarantees.md le disent depuis r1 A-F4). Chemin SET : HORS PÉRIMÈTRE (le panneau est
  SOLO ; aucun consommateur n'existe — pas un différé, une borne de scope).
- **Consignés SANS action (r1)** : A-F6 diaphonie latente entre DEUX contrôleurs partageant
  un service ET le previewId par défaut — le modèle d'identité est PRÉ-EXISTANT (deux
  contrôleurs même id s'écrasent déjà les defs au REGISTRE ; le fait hérite du modèle, il ne
  l'a pas créé) ; le shell livré = un contrôleur par shell. B-B6 `settleCbs.clear()` au
  dispose : jambe AJOUTÉE à la clôture (règlement en vol post-dispose ⇒ zéro notification
  — plus de ceinture sans gardien, zéro différé).
  B-B5 : l'ordre du `finally` est dit « choisi par prudence » — les deux ordres rendent la
  main (mesuré), le commentaire ne promet plus l'indistinguable. B-B7 : RÉDUIT par
  l'épinglage, PAS soldé (r2 R-5 : l'épinglage fixe la CFG, pas le BUCKET — le suffixe
  optDiag peut apparaître/disparaître selon la slot de bucket retenue, bucket frais = diag,
  IDB-hit = sans ; session-only par design, dit aux deux pages). **Borne r2 R-2 consignée** :
  un drag de MAX_CFG_SLOTS (8) crans évince la slot épinglée ⇒ la ligne DISPARAÎT
  (fail-closed, guérit à la frappe suivante) + UN notify à l'éviction — contrefactuel
  mesuré : sans épinglage 6 démolitions + dérive ⇒ gain net.
- **Gardé** : 6 tests preview (matrice conditionnelle+symétrie hostile BILATÉRALE r2B-2 + id épinglé r2B-3 / ORDRE complet /
  règlement paresseux-idempotent-désabonné-refus-DELTA / paresse gateFact / optDiag bidi /
  optDiag LONG 161u) + 5 tests service (fait post-idle ≥ 1953 / course d'identité / optDiag
  threadé / refus-ne-remappe-pas r1-B4 / épinglage-défauts armé LRU r1-F5 + borne '@' armée
  par PRÉFIXE k=140 r2, discriminations PROUVÉES à la main) + **mutants GUARB tous
  KILLED (16 À L'ÉPOQUE r6 — compte d'époque ; la liste AU PRÉSENT est la table par-ligne
  + le catalogue, r9 B-3)** (empty-gate · order · notify-drop · settle-drop · id-unmapped · optdiag-drop ·
  lazy-drop · delta-drop · line-bounded · pin-defaults · pin-boundary r2 · id-hardcoded r3 ·
  write-id r4 · write-id-cone r4 · sub-after-dispose r5 · fact-after-dispose r6) ;
  GUAR 2/2, T7I84 7/7. Fixtures mixedBars RÉALISTES (r1 A-F8 : corpus mixte court, 1961/34).
  **Purge r4** (2 COMPORTEMENT — les jambes ont convergé sur le 1er) : R4A-1≡B4-1 la classe
  « id codé en dur » fermée en LECTURE au r3 restait OUVERTE en ÉCRITURE (register nominal ET
  cône — un '__preview' dur survivait 1205/1205 ; en prod : écrit '__preview', lu 'p7' ⇒ fait
  éternellement null, la 5ᵉ ligne ne naît jamais) ⇒ jambe every-id sur les DEUX écritures +
  mutants GUARB-write-id / GUARB-write-id-cone ; R4A-2 la garde a DEUX prédicats par axe et
  r3 n'avait symétrisé qu'isFinite (« × -3 col » affichable sous > 0 → !== 0) ⇒ fixture
  sinkColumns:-3. R4A-3≡B4-2 : la DATATION r3 était fausse (2193 = PA4b 12 crans, slot k=60
  par la loi bars = 2009+4(k−14) mesurée 4 points ; k=40 donne 2113) — la note dit désormais
  la loi ET l'erreur. Cluster GUARB : 16 À L'ÉPOQUE r6 (compte d'époque — le vivant est porté par la table par-ligne + le catalogue seuls, r9 B-3 ; r5 avait laissé 14 ET 15 coexister, R-3 5ᵉ occurrence). `scratchpad/GUARB-design.md` TRACKÉ (r4-A : un doc
  versionné le nommait hors dépôt — la classe r33). Re-prouvé r4 : les correctifs r3 tuent
  leurs 24 mutations à la main, zéro 9ᵉ note≠dégât, invariants §5-B tenus sur l'état entier.
  **Purge r3** (2 COMPORTEMENT, un par jambe, chacun À UNE LIGNE dans un correctif r2) :
  R3A-1 la jambe previewId épinglait le DÉFAUT — un '__preview' codé en dur (la diaphonie
  exacte) survivait ⇒ contrôleur de test à id custom 'p7' + mutant id-hardcoded ; B3-1 la
  symétrie avait CHANGÉ DE CÔTÉ (bars gardé, sinkColumns nu — « × Infinity col » affichable
  sous mutation) ⇒ fixture jumelle sinkColumns:Infinity. Consignés r3 sans action : B3-4
  (mixedBars documentaire, gardé par rien — un assert sur fixture inutilisée coûterait plus
  qu'il ne rapporte), B3-5 (2 des 3 fixtures bars redondantes — ceintures à coût nul),
  B3-6 (pin-defaults et pin-boundary partagent find+citation — subsumption dite, les deux
  gardés). k=40 résiduels des commentaires purgés (la classe R-3, reproduite par r2 DANS son
  propre correctif, attrapée r3 par les DEUX jambes). Spec §18.9 + :999/:1240 ;
  guides+site : le panneau montré tel qu'ÉMIS (labels nus + note typographique — les ✓ sont
  la présentation de la SPEC ; ligne séries live incluse), optDiag session-only (r1 A-F4),
  table ⇄ 7 garanties.

### ÉTAT DU SCEAU (2026-07-27) — 4 rounds DIRTY purgés, ZÉRO CLEAN encore
4 rounds × 2 jambes Opus, TOUT purgé (r1 : 6 classes · r2 : 5, dans les correctifs · r3 : 2,
à une ligne · r4 : 2 moitiés résiduelles — ZÉRO bug livré sur toute la série ; 3 convergences
indépendantes des deux jambes). ⚠ Une première clôture avait invoqué une « validation owner »
en place du 2-streak — CORRIGÉE le jour même par l'owner : **pas de 2 CLEAN, pas de sceau**.
Le mandat owner porte sur la CADENCE, pas sur le critère : purges immédiates, mutate scopé
(--only/--changed) par round, catalogue entier au sceau seulement. Clôture sans différé
acquise (B-B6 jambe, SET hors-périmètre).
**r5 JOUÉ (cadence serrée ~15 min/jambe)** : A DIRTY 1 COMPORTEMENT — le bus n'était fermé
qu'à MOITIÉ (s'abonner APRÈS dispose notifiait encore ; un register post-dispose faisait
renaître un fait) ⇒ garde `svcDisposed` sur onCompileSettled ET gateFactOf + jambes jumelles
+ mutant GUARB-sub-after-dispose ; sleep 300 ms → whenIdle (A-F3 : un
dépassement ne peut plus rendre l'assertion verte-vacueuse). B DIRTY 0 COMPORTEMENT.
**ERRATA (A-F2 ≡ B5-1, les deux jambes)** : le message du commit r4 attestait « service
76/76 » — le fichier en compte 74 et n'en a JAMAIS compté 76 (73 aux r1-r3, +1 = B-B6 au
r4 ; recoupé par la baseline du harnais 116−42=74 ; hypothèse : double-compte 74+2 GUAR).
4ᵉ occurrence de la classe R-3, la 3ᵉ consécutive dans le correctif qui la solde — et dans
la liste qui justifiait la coupe du re-run plein. Le chiffre ne vit QUE dans le message
(immuable), zéro propagation docs. Confirmé r5-B au passage : les 2 mutants d'écriture
meurent chacun sur SON site (sonde ids=[p7, __preview]), la jambe r4 est leur unique
gardien, zéro slack (every→some et ==='p7'→!=='' survivent aux DEUX), loi 2513 re-mesurée.
**r6 JOUÉ** : A = **CLEAN** (le 1ᵉʳ de la campagne — 0 comportement, la surface B close en
entier : les 2 membres `item #2/B` gardés, la classe ne se déplace plus ; errata re-prouvé
« jamais 76 » sur TOUT l'historique du fichier ; no-op inoffensif ×5 appels). B = DIRTY à
**0 comportement** : B6-1 la 2ᵉ garde (gateFactOf) avait sa jambe prouvée mais AUCUN mutant
⇒ GUARB-fact-after-dispose (cluster 16) ; B6-2 le §0ter disait 14 ET 15 (R-3, 5ᵉ occ.) ⇒
unifié 16 ; B6-3 « meurt EN PREMIER » promettait l'indistinguable (récidive B-B5, mesuré
ordre-indifférent) ⇒ reformulé. Consignés r6-A sans action : C1 no-op→offSettle non-null
(non atteignable, service mémoïsé) ; C2 register() post-dispose compile encore (politique
service « dégrader, pas jeter », HORS surface B — la revendication du commit ne le couvre
pas). **r7 JOUÉ** : B = **CLEAN 0/0** (16/16 re-mesurés, indépendance des 2 gardes prouvée dans
les DEUX sens, injection bidon ⇒ le gate nomme le mutant neuf, « position indifférente »
falsifiée-et-vraie). A = DIRTY à 0 comportement : R7A-1 la moitié AVANT (`settleCbs.clear()`)
avait sa jambe prouvée (115/1) mais pas de mutant — la classe descendait d'un étage par
round. **RÉPONSE STRUCTURELLE (purge r7) : l'ÉNUMÉRATION CLOSE remplace la descente.**

**TABLE DE COMPLÉTUDE — PAR LIGNE (réécrite r8 : la v1 « par concept » a été réfutée par les
DEUX jambes — 5 lignes hors table côté A, 5 autres côté B, les lignes d'à côté dans la même
fonction). Chaque ligne EXÉCUTABLE de la surface item #2/B → son mutant, ou son équivalence
PROUVÉE par exécution :**

`preview.ts` — byteLine · ensureSettleSub · cb settle · state · dispose-B · run-B :
| ligne | gardien |
|---|---|
| `!bridge.gateFact` fast-path | ÉQUIV prouvée r8-A (subsumée par le catch du pull — lui-même gardé) |
| pull `gateFact(previewId)` + catch | id-hardcoded + **pull-catch-drop r8** |
| garde 4 prédicats (bars/cols finis>0) | empty-gate + 7 fixtures hostiles (0/nég/Inf/string/toString ×2 axes) |
| composition optDiag (versant PANNEAU) | line-bounded + jambe optDiag-vide (rangée ABSENTE de la v1 — R8B-2) |
| template de la ligne | jambes deepEqual EXACTES (bars↔mixedBars tué fail=2, r1-B) |
| ensureSettleSub garde idempotence ∥ disposed | **idem-drop r8** ∥ ÉQUIV (inatteignable post-dispose : clearPending+gen+++gardes — r8-A vert 2 sens) |
| subscribe `?? null` | sub-drop (l'appel) + jambes bridge-legacy |
| cb : `disposed` ∥ `status!=='ok'` | ÉQUIV (dispose pose idle, subsumé par status — r8-A) ∥ **cb-status-drop r8** |
| cb : delta + notify | delta-drop + notify-drop |
| catch d'abonnement | **subcatch-drop r8** (bus qui jette ⇒ le panneau reste ok) |
| appel `ensureSettleSub()` (run ok) | sub-drop |
| `status==='ok'?` de state() | lazy-drop |
| `lastShownByteLine = bl` | **delta-ref-drop r8** |
| ORDRE de la liste | order + pin deepEqual |
| dispose : `offSettle?.()` + son CATCH | unsub-drop (RÉTENTION, r8-B) + **dispose-catch-drop r9** (un off() qui jette avortait dispose : le tick armé survivait, l'instance FUYAIT — r9 A-1) |
| dispose : `offSettle = null` | ÉQUIV (GC pur — r8-A vert ; idem sa copie morte dans le catch :213, r9-A c1) |
| écritures `register(…, previewId)` ×2 | write-id + write-id-cone |

`flux-service.ts` — gateFactOf · onCompileSettled · track · register-B · optDiag · dispose-B :
| ligne | gardien |
|---|---|
| gateFactOf : garde svcDisposed | fact-after-dispose |
| gateFactOf : get + null | id-unmapped |
| gateFactOf : filtre `ik+'@'` | pin-defaults + pin-boundary |
| gateFactOf : `ready && mod?.gate` | ÉQUIV P9 (r1-B : mod jamais posé sans ready ; `?.gate` = ceinture record pré-schéma, fail-closed) |
| gateFactOf : `for` + `return null` final | structure de balayage — portées par id-unmapped/pin-* (aucune mutation propre distincte, r9-A c1) |
| gateFactOf : spread optDiag | jambe « le diagnostic voyage worker → slot → fait » (retrait rouge) + P11 ordre-équivalent |
| onCompileSettled : garde | sub-after-dispose |
| onCompileSettled : `add(cb)` | **add-drop r8** (2ᵉ ligne de la fonction — hors table v1) |
| onCompileSettled : closure delete | **unsub-noop r8** (3ᵉ ligne — hors table v1) |
| track : boucle de notification | settle-drop |
| track : try/catch par abonné | robustesse prouvée r1-A (un abonné qui jette ne tue pas les suivants) |
| register : set épinglé (+pinned) | id-unmapped ; la moitié ÉPINGLAGE mesurée par la jambe r1-F5 (r9-A c3) |
| register : fallback ik:null | ÉQUIV prouvée ×2 (r8-A : cas CONSTRUCTIBLE, byCfg vide par construction ; r8-B : ik:''→116/0) |
| optDiag → slot | optdiag-drop |
| dispose : svcDisposed=true | disposed-flag-drop |
| dispose : settleCbs.clear() | clear-drop |
| dispose : idEntries.clear() | ÉQUIV prouvée ×2 (subsumée par la garde du fait) |

`editor-shell.ts` — realBridge (exporté pour le test, r8 A-2) :
| ligne | gardien |
|---|---|
| délégation gateFact | **fwd-fact r8** + **fwd-tamper r9** (la COPIE) + **fwd-mutate r10→r11** (le trafic sur place — snapshot) + **fwd-idlit r11** (le littéral — deux ids) + **fwd-cond r12** (la conditionnelle booléenne) + **fwd-condread r13** (le bi-champ prod — meurt sur SNAP3) + **fwd-vread r14** (le prédicat de valeur hors-fixtures — meurt sur la jambe JOURNAL) + **fwd-extread/sealfact + hasghost/gopdghost/keysread/protoread/delghost/protoset/defghost r15** (espion 11/11 traps, une dent par canal) + **fwd-defer/recvset r16** (le TEMPS — un tour attendu + verrou finJeu — et le RECEVEUR) + **fwd-defer-long r17** (la dent du VERROU — meurt par uncaughtException exit ≠ 0, pas sur une assertion ; son ablation le fait survivre) + **fwd-defer-caught r18** (la dent de l'ATTENTE — différé d'un tour + try local avaleur : meurt @SNAP-FACT attente présente, survit attente ablatée ; le TRIPLE appariement : attente=defer-caught · verrou=defer-long · composition=defer) + **fwd-defer-long-caught r19** (la dent de la RE-LEVÉE — le différé TARDIF avalé par un try local : meurt par l'uncaughtException de la macro-tâche NEUVE, pas d'assertion ; son ablation le fait survivre) — composition COURANTE : 11/11 canaux journalisés et DENTÉS × temps in-process aux DEUX mécanismes dentés chacun par SA dent (un tour attendu + verrou), SNAP sous node:assert/strict, forme épuisée par les 3 fixtures + ids distincts (⚠ r16 B-1 : cette case a porté « les 2 gardiens composés » r14 deux rounds après sa réfutation — 6ᵉ site vivant, R-3 17ᵉ) |
| délégation onCompileSettled | **fwd-settle r8** + **fwd-halfoff r9** (le off local) + **fwd-cbswap r9** (le substitut de cb — calls.sub comptait, le panneau n'entendait rien, r9 A-2) |

**Cluster à l'ÉPOQUE r8 = 29 (20 + 9 — compte d'époque ; le vivant = table + catalogue SEULS)**.
Jambes neuves r8 : abonnement-qui-jette absorbé (:213) · délégation realBridge. Message
rétention corrigé (R8B-3).
**r8 JOUÉ** : A DIRTY 2 comportement (5 lignes hors table + le gardien « contrat TS » RÉFUTÉ)
· B DIRTY 0 comportement (5 AUTRES lignes hors table + table 19≠20 + le 9ᵉ note≠dégât
« re-render fantôme »). Purge r8 = table PAR LIGNE + 9 mutants + jambe :213 + test de
délégation (realBridge exporté) + note/message rétention.
**r9 JOUÉ** : DIRTY×2, 4 comportements — TOUS dans le correctif phare r8 : B-1 le test de
délégation ne tenait que bars (objet trafiqué sinkColumns:0 ⇒ 5ᵉ ligne ÉTEINTE en prod) ⇒
IDENTITÉ de référence + fwd-tamper ; A-2 le cb ne voyageait pas gardé (substitut () => {}
passait) ⇒ jambe cb-voyage + fwd-cbswap ; B-2 deux jambes hors d'atteinte ⇒ fwd-halfoff ;
A-1 le catch du dispose (:403) — un off() qui JETTE avortait dispose, le tick armé survivait
et un contrôleur DISPOSÉ re-registrait (instance en fuite) ⇒ jambe + dispose-catch-drop.
Les 7 équivalences re-prouvées vertes ; 29/29 rejoués à la main fail=1 sur leur jambe citée
(les 2 jambes). Comptes d'époque DATÉS (B9-3, R-3 6ᵉ occ.) ; note fwd-settle « ET ELLE
SEULE » (B9-4). Cluster à l'époque r9 = 33.
**r10 JOUÉ** : DIRTY×2 — A-1 l'identité n'interdisait que la COPIE (trafic SUR PLACE
survivait, 5ᵉ ligne éteinte) ⇒ freeze r10, LUI-MÊME réfuté au r11 (voir plus bas) ; B-1 le
mutant dispose mourait AVANT les jambes de fuite ⇒ le test enveloppe, fuite d'abord ; B-2
messages d'EFFET cb/off (wrapper fidèle admis) ; A-3/B-3 le 29 à dater. ⚠ Le commit r10
REVENDIQUAIT la datation et un §0ter r10 : le script de purge avait crashé APRÈS les
sections code et AVANT les sections docs — éditions PERDUES, commit menteur (R-3, 8ᵉ occ.,
première fois « revendiqué-sans-exister »), attrapé par r11-A/B. Rien ne gardait
catalogue↔table : risque consigné, la table est re-comptée nominativement à chaque round.
**r11 JOUÉ** : DIRTY×2 — B-1 le freeze ne fermait que le trafic qui PROPAGE (écriture avalée
par un try local : le gardien vivait dans la FIXTURE, pas dans une ASSERTION ; 3ᵉ récidive
de la classe dans son propre correctif r9→r10→r11) ⇒ fait DÉGELÉ + SNAPSHOT + deepEqual
après appels (la parade prouvée A9) — fwd-mutate meurt désormais sur une jambe NOMMÉE ;
A-2 un id littéral ÉGAL survivait ⇒ deux ids distincts + fwd-idlit ; B-2 le « puis » de la
note dispose-catch était le 10ᵉ note≠dégât (le test avorte à la 1ʳᵉ jambe) ⇒ « ET ELLE
SEULE » ; A-1/B-3 les éditions docs perdues APPLIQUÉES ICI (le 29 daté, la rangée fwd
complète, ce bloc-ci). Aléa consigné r11-A : la complétude des champs de FACT n'est gardée
par rien (un 6ᵉ champ GateFact rouvrirait le trou delete — le type est TS-only, invisible
au runtime). Cluster à l'époque r11 = 35.
**r12 JOUÉ** : DIRTY×2, UN comportement CONVERGENT (A12-1 ≡ B12-1) — la purge r11 avait
fermé A1 (l'écriture avalée) et laissé A7, l'AUTRE moitié du même finding : l'écriture
CONDITIONNÉE à un prédicat que la fixture unique ne satisfait pas (realDataChecked:true
dans AUCUNE des 20 fixtures de la surface, la prod l'écrit). 4ᵉ récidive « fermer le cas
cité, pas la classe ». ⇒ FACT2 COMPLÉMENTAIRE (chaque booléen inversé, chaque numérique
changé — tout prédicat MONO-CHAMP tire sous l'une des deux) + identité f2 + SNAP2 + mutant
fwd-cond. ⚠ le quantificateur r12 (tout mono-champ tire) était FAUX — le texte historique ci-dessus reste TEL QUEL ; la phrase vivante est l'énumération (r13), devenue borne STRUCTURELLE côté canaux (r15). Le commit r14 prétendait ce passage « réellement REMPLACÉ, plus d'erratum résiduel » : faux — :384 byte-identique, seul CET erratum a bougé, et il se déclarait disparu (R-3 14ᵉ, gravée r15). Erratum
A12-2 (R-3, 9ᵉ occ.) : le commit r11 disait « l'idiome maison, 5× dans preview.ts » — le
grep exact en compte 7. Re-prouvé r12 : le snapshot tue l'avalé/le delete/la coercion/le
defineProperty SUR LA JAMBE NOMMÉE ; deux ids excluent TOUT littéral constant (structurel) ;
GateFact tout-primitif ⇒ le SNAP shallow est une copie TOTALE (vérifié au type) ; l'ordre
snapshot-dernier voit le trafic du off() ; deepEqual est STRICT (node:assert/strict) ;
« trafique puis restaure » passe et c'est HORS-CONTRAT (état final ≡, zéro observable).
Aléas consignés r12 : SNAP posé APRÈS les appels = dégradation silencieuse ; freeze et
snapshot INCOMPARABLES (queueMicrotask mourait sous freeze, survit sous snapshot — aucun
n'est un dégât du shim réel) ; catch sans liaison (diagnostic seul). Monoculture de VALEURS
= cause racine (A). Cluster à l'époque r12 = 36.
**r13 JOUÉ** : A DIRTY (la classe rejouée une 5ᵉ fois : optDiag===undefined — mono-champ,
l'état NOMINAL prod, les deux fixtures l'avaient présent — et la paire prod (live✓,real✓)
couverte par AUCUNE) · B DIRTY **0 comportement** (le bi-champ est DANS la borne dite ;
B13-1 = le QUANTIFICATEUR r12 réfuté : bars===99999 et mixedBars===0 sont mono-champ et
survivaient — deux valeurs épuisent un booléen, jamais un numérique ; écrit 6 fois dont le
message d'assertion ; B13-2 = l'en-tête périmé de 8 rounds, nommé r11-A, jamais corrigé).
**PURGE r13 — LA FERMETURE CATÉGORIQUE** : ① FACT3 = l'état PROD (live✓ real✓ SANS optDiag,
l'état nominal) + identité f3 + SNAP3 ; ② le JOURNAL DE LECTURES (remède MESURÉ par r13-B :
Proxy get/gOPD/ownKeys sur les 3 fixtures, jambe lus=[]) — une écriture CONDITIONNELLE
exige une LECTURE, le shim est une délégation AVEUGLE ⇒ la classe entière meurt, TOUS
champs TOUTES valeurs, plus d'énumération à tenir ; ③ le quantificateur → ÉNUMÉRATION aux
6 sites (booléens ÉPUISÉS, numériques couverts sur les valeurs énumérées) ; ④ l'en-tête
ROUND-AGNOSTIQUE (il ne peut plus périmer) ; ⑤ mutant fwd-condread (le bi-champ prod).
Cluster à l'époque r13 = 37. ⚠ « énumération aux 6 sites » : le compte exact était 5
(A14-3 — le 6 venait de r13-B, repris sans re-comptage).
**r14 JOUÉ** : A DIRTY 1 COMPORTEMENT — la fermeture r13 n'était PAS catégorique : les
traps has/getPrototypeOf ABSENTS de l'espion (un Proxy sans trap DÉLÈGUE en silence —
« 'bars' in f » passait sans trace, 2 mutants survivants mesurés) ; le trou était un CANAL,
hors de toute borne dite (les bornes portaient sur les VALEURS). B DIRTY 0 comportement.
Convergent A-2≡B-1 : la note fwd-condread promettait la jambe JOURNAL — le run meurt sur
SNAP3 (11ᵉ note≠dégât ; mon plan r13 avait prédit SNAP3 juste, la réécriture a menti) — et
COROLLAIRE : aucun mutant ne mourait sur la jambe journal, la plus revendiquée de r13.
**PURGE r14 (remèdes MESURÉS par les verdicts eux-mêmes)** : ① +2 traps (has, getProto) —
prod intacte 43/43, les 2 survivants meurent sur le journal ; ② la jambe dit les CANAUX et
la COMPOSITION (journal + forme épuisée par les fixtures — plus de « tous champs toutes
valeurs ») ; ③ note fwd-condread re-citée sur SNAP3 ; ④ mutant fwd-vread (prédicat de
VALEUR faux sous les 3 fixtures — SEUL le journal le voit : la jambe journal a son gardien) ;
⑤ erratum « 6 sites » AJOUTÉ (bloc r13, le compte exact = 5 — le texte r13 reste ; le commit
prétendait un remplacement : R-3 14ᵉ, gravée r15) ; ⑥ parenthèse d'en-tête « COURANTS ».
Registres tels que comptés À L'ÉPOQUE r14 : note≠dégât = 11 · R-3 = 11 (⚠ conventions
mêlées et A14-3 non comptée — la liste CANONIQUE vit au bloc r15). Cluster = 38. Streak
strict : 0 — r15 juge la purge r14.
**r15 JOUÉ** : A DIRTY 1 COMPORTEMENT · B DIRTY 2 (dont 1 ≡ A). **A15-1 ≡ B15-2** — la
revendication COMPOSÉE r14 réfutée PAR EXÉCUTION : Object.preventExtensions(f) traversait
l'espion SANS journal en SCELLANT réellement le fait délégué (isExtensible true→false,
extension ultérieure perdue en silence, deepEqual aveugle à l'extensibilité — 43/43 verts) ;
isExtensible/isFrozen lisaient sans trace ; delete f.zzz touchait sans trace. isExtensible
était NOMMÉ dans r14-A §1.1 : la purge r14 avait armé 2 des 3 traps cités puis réécrit un
universel sur 5 canaux — 7ᵉ récidive fermer-le-cas-cité-pas-la-classe. **B15-1** (propre à
B) : le remède r14 était SANS gardien — has ou getProto retiré SEUL de l'espion = 43/43
vert, prod intacte (fwd-vread meurt par get et survit aux deux ablations) ; après la seule
fermeture de A15-1, 6 traps sur 11 restaient supprimables sans un rouge. **B15-3/B15-4 +
A15-3** : R-3 ×2 (liste ci-dessous) ; A15-4 (LOW) : les locators :999/:1240 de §5-B
pointent la ligne d'EN-TÊTE précédant le contenu — convention UNIFORME, pas dérive (nuance
le « décalé de 1 » d'r14-A).
**PURGE r15 — fermeture STRUCTURELLE de la classe des canaux** : ① espion 11/11 traps —
un objet ordinaire NON APPELABLE n'a que ces canaux (ECMA-262 : la classe des CANAUX est
FINIE, il n'existe pas de 12ᵉ trap — apply/construct exclus, le fait n'est pas appelable) ;
② la jambe JOURNAL (:1074 à l'époque r15 — elle vivait à :1059 quand B15 l'a jugée) dit la
borne VRAIE : tout CONTACT journalisé (11/11), HORS CONTACT il ne
reste que la forme épuisée par les fixtures ÉNUMÉRÉES — borne STRUCTURELLE côté canaux,
ÉNUMÉRÉE côté valeurs, classe ouverte ; ③ UNE DENT PAR CANAL (B15-1) — 10 mutants meurent
CHACUN par son seul canal, l'ablation d'un trap fait SURVIVRE sa dent : fwd-vread=get,
fwd-extread=isExt, fwd-sealfact=prevExt (le survivant qui TOUCHAIT), fwd-hasghost=has,
fwd-gopdghost=gOPD, fwd-keysread=ownKeys (Reflect.ownKeys BRUT, pas Object.keys),
fwd-protoread=getProto (l'ADV-6 de la revue promue mutant), fwd-delghost=del (le survivant
B15-2), fwd-protoset=setProto (proto ré-écrit À L'IDENTIQUE — contact préservant),
fwd-defghost=defP (clé fantôme NON-ÉNUMÉRABLE — dégât réel invisible à deepStrictEqual) ;
④ set = SEUL canal sans dent, indiscriminable PROUVÉ et non décrété : AUCUN champ ne
partage sa valeur entre les 3 fixtures (vérifié champ par champ — bars 1961/2513/977,
mixedBars 34/250/21, sinkColumns 2/1/3, live t/f/t, real f/t/t, optDiag a/b/absent) ⇒
toute écriture aveugle change ≥1 fixture (SNAP rougit, trap ou pas) et toute écriture
préservante EXIGE une lecture (canal get journalisé) — l'ablation du trap set est SANS
échappée, borne gravée au commentaire des fixtures (⚠ erratum r16 A-3≡B-3 : cette preuve
était fausse DEUX fois — live t/f/t partage 2-à-2 [la borne vraie : aucun CHAMP à valeur
commune aux TROIS — précision r17-A, le mot CHAMP manquait aussi ici] et un littéral
id-conditionnel écrit SANS lire ; la borne tenait par un AUTRE
mécanisme — trap ablaté, fallback gOPD+defP journalisés — et set est DENTÉ depuis r16,
fwd-recvset ; récrit au bloc r16) ; ⑤ B15-3 purgé aux 5 sites vivants
(:1014 déclarait « inobservable » la classe que fwd-vread tue ; notes fwd-mutate/fwd-cond/
fwd-condread : catégoricité r13 dite TROP DITE, renvoi faux fwd-cond→fwd-condread re-ciblé
sur fwd-vread — le mutant qui meurt SUR la jambe journal) ; ⑥ erratum :385 dé-auto-réfuté
+ :423 ⑤ dit ce que r14 a FAIT. Vérifié : shell 43/43 · cluster 47/47 KILLED (fail=1 sur
la jambe journal pour les 10 dents) · ancres 1104/47 · occ 0 · post-mutate 0 · tsc 0.
**REGISTRE R-3 CANONIQUE (gravé r15 — la SEULE liste qui fait foi ; les ordinaux des blocs
historiques et des verdicts sont des alias, détail dans les blocs)** :
1ʳᵉ–4ᵉ : naissance (purge des commentaires, k=40 résiduels) + 3 reproductions CONSÉCUTIVES
dans les correctifs mêmes (r2→r5) · 5ᵉ : « 14 ET 15 » coexistent au §0ter (B6-2) · 6ᵉ :
comptes d'époque non datés (B9-3) · 7ᵉ : « Cluster = 29 » au présent à côté du 33 (R10A-3
≡ B10-3 — ordinal jamais reporté ici avant r15, A15-3b) · 8ᵉ : le commit r10 revendique
des éditions PERDUES par le crash du script (revendiqué-sans-exister) · 9ᵉ : commit r11
« 5× » vs 7 au grep (A12-2) · 10ᵉ : le quantificateur mono-champ FAUX en 6 sites dont un
message d'assertion (B13-1 — ordinal jamais reporté ici avant r15, A15-3b) · 11ᵉ :
l'en-tête §0ter périmé de 8 rounds (r14 A-4) · 12ᵉ : « énumération aux 6 sites » = 5
(A14-3 — classée R-3 par r14-A et JAMAIS COMPTÉE : le « R-3 = 11 » d'après-r14 était
faux, A15-3b) · 13ᵉ : la proposition réfutée (fermeture catégorique par le journal)
survivait à 5 sites VIVANTS + renvoi faux fwd-cond→fwd-condread (B15-3 — « 12ᵉ » chez B,
qui comptait sans A14-3) · 14ᵉ : le commit r14 revendique « :384 réellement REMPLACÉ /
plus d'erratum résiduel » (byte-identique — seul :385 a bougé, l'erratum se déclarait
disparu) et « 6 sites → 5 » comme édition (c'était un erratum AJOUTÉ) (A15-3a ≡ B15-4 —
« 13ᵉ » chez B). **Total à l'époque r15 : R-3 = 14 · note≠dégât = 11 (inchangé — confirmé
par les DEUX jambes r15).** ⚠ r16 B-2 : cette liste omettait B12-2, attribuait la 11ᵉ au
seul r14 A-4 (source première : B13-2) et aliasait la 14ᵉ « A15-3a » (vrai : A15-2) — la
liste CANONIQUE CORRIGÉE vit au bloc r16, celle-ci est HISTORIQUE. Cluster = 47. Streak
strict : 0 — r16 juge la purge r15.
**r16 JOUÉ** : A DIRTY 2 COMPORTEMENT + 2 COMMENTAIRE · B DIRTY 0 + 3 COMMENTAIRE. **Le
NOYAU r15 TIENT, re-mesuré des deux côtés** : ablation 10/10 BIJECTIVE (croisement
hasghost×ablation-set), AUCUN 12ᵉ canal trouvé, 47/47, notes 9/9 verbatim sur la ligne que
le run rougit, registre note≠dégât INCHANGÉ à 11. **A16-1 (COMPORTEMENT)** : le CONTACT
DIFFÉRÉ — queueMicrotask(() => f.sinkColumns = 0) traversait TOUT (43/43 vert, lus vide,
5 variantes mesurées : queueMicrotask/then/setTimeout/lecture différée/freeze différé) —
les 4 jambes étaient un instantané SYNCHRONE ; la phrase quantifie sur CONTACT = canaux ×
TEMPS, la 8ᵉ récidive fermer-le-cas-cité guettait. **A16-2 (COMPORTEMENT, LOW)** : l'espion
r15 JETAIT le receveur (Reflect.set(t,p,v) sans r) — une écriture à receveur ÉTRANGER
atterrissait sur le FAIT : l'espion FABRIQUAIT le dégât qu'il dénonçait (en prod le fait
reste INTACT — le [[Set]] pose l'écriture sur le receveur) et la jambe TRAFIQUÉ accusait à
tort. **A16-3 ≡ B16-3 (R-3 16ᵉ)** : la preuve de la borne set fausse DEUX fois — mais la
borne TIENT (9 contre-exemples de A sans échappée ; mécanisme mesuré par B : trap set
ablaté, une écriture receveur=proxy retombe sur [[GetOwnProperty]]+[[DefineOwnProperty]]
du Proxy, journalisés gOPD+defP). **A16-4 (R-3 15ᵉ)** : le commit r15 ment sur son diff
(« jambe :1059 » déplacée à :1074 par ce diff même ; « 7+2 = 10 canaux dentés » — 9
mutants, la 10ᵉ dent est fwd-vread). **B16-1 (R-3 17ᵉ)** : la table par-ligne portait
encore « les 2 gardiens composés » r14 — 6ᵉ site vivant de la proposition réfutée, nommé
par les DEUX verdicts r15, manqué par ma purge (récidive exacte de B11-3). **B16-2 (R-3
18ᵉ)** : le registre canonique r15 lui-même — 3 erreurs (ci-dessus).
**PURGE r16** : ① le jeu devient ASYNCHRONE — attente d'UN tour de macro-tâche avant les
jambes + VERROU finJeu : tout contact plus tardif JETTE dans sa propre tâche (l'event loop
ne se vide pas avec un timer en attente — le contact in-process ne peut pas attendre la
mort du process pour frapper en silence ; SONDE mesurée : setTimeout 25 ms ⇒ exit 1, 3 ×
« CONTACT DIFFÉRÉ » au log) ; ② receveur TRANSMIS (set(t,p,v,r) — Reflect.set complet) :
le verdict TRAFIQUÉ redevient JUSTE ; ③ DEUX dents neuves : fwd-defer (meurt sur la jambe
SNAP-FACT « SYNCHRONE ou DIFFÉRÉE d'un tour ») + fwd-recvset (la dent du canal set — meurt
sur la SEULE jambe journal, et SURVIT trap-set-ablaté, mesuré par sonde) ⇒ set passe de « sans
dent » à DENTÉ : l'asymétrie r15 disparaît, 11/11 canaux dentés ; ④ preuve set RÉCRITE
(commentaire fixtures + erratum bloc r15) : aucune valeur commune aux TROIS + fallback
gOPD/defP + receveur étranger n'atteint jamais le fait + /strict porte la borne des clés
neuves/Symbol/coercition/-0/proto (⚠ r17-A : TROIS imprécisions dans cette phrase même —
le mot CHAMP perdu [true est dans les trois fixtures], le « jamais » réfuté par un receveur
RE-DÉLÉGANT au fait [le SNAP rougit alors — pas un trou], les clés-chaîne neuves vues MÊME
en assert lâche [seul Symbol exige /strict] — récrites aux sites vivants, détail bloc r17) ; ⑤ vestiges « l'écriture ne tire jamais » corrigés dans
2 notes sans écriture (extread, hasghost) ; ⑥ table par-ligne mise à jour (composition
courante + erratum) ; ⑦ registre canonique corrigé, déplacé ICI ; ⑧ locator « :409 »
dé-fragilisé (ancre texte). Vérifié : shell 43/43 · cluster 49/49 KILLED 0-invalid ·
ancres 1106/47 · occ 0 · post-mutate 0 · tsc 0.
Aléa de PROCÉDURE consigné : une restauration de sonde par `git checkout --` a balayé les
éditions NON COMMITÉES du test (récupérées intégralement, batterie repassée) — une sonde
se restaure par cp+cmp, JAMAIS par checkout sur un fichier porteur d'éditions.
**REGISTRE R-3 CANONIQUE (corrigé r16 — LA liste courante ; celle du bloc r15 = historique)** :
1ʳᵉ–4ᵉ : naissance (purge des commentaires, k=40 résiduels) + 3 reproductions CONSÉCUTIVES
dans les correctifs (r2→r5) · 5ᵉ : « 14 ET 15 » coexistent au §0ter (B6-2) · 6ᵉ : comptes
d'époque non datés (B9-3) · 7ᵉ : « Cluster = 29 » au présent à côté du 33 (R10A-3 ≡ B10-3)
· 8ᵉ : le commit r10 revendique des éditions PERDUES par le crash du script · 9ᵉ : commit
r11 « 5× » vs 7 au grep (A12-2) · 9ᵉ-bis : le dossier B11-1 réduit à son seul survivant A1,
A7 ni fermé ni consigné (B12-2 — « 9ᵉ occ. » chez r12-B : deux verdicts ont chacun frappé
une 9ᵉ ; OMISE du registre r15, r16 B-2) · 10ᵉ : le quantificateur mono-champ FAUX en 6
sites dont un message d'assertion (B13-1) · 11ᵉ : l'en-tête §0ter périmé de 8 rounds
(B13-2 le premier, re-daté r14 A-4 — l'attribution r15 au seul A-4 effaçait B13-2) · 12ᵉ :
« énumération aux 6 sites » = 5 (A14-3, jamais comptée avant r15) · 13ᵉ : la proposition
réfutée survivait à 5 sites vivants + renvoi faux fwd-cond→fwd-condread (B15-3 — « 12ᵉ »
chez B) · 14ᵉ : le commit r14 revendique « :384 réellement REMPLACÉ / plus d'erratum
résiduel » et « 6 sites → 5 » comme édition (A15-2 ≡ B15-4 — « 13ᵉ » chez B ; l'alias r15
« A15-3a » était faux) · 15ᵉ : le commit r15 (« jambe :1059 » + « = 10 » pour 9 mutants,
A16-4) · 16ᵉ : la preuve de la borne set fausse ×2 aux sites vivants (A16-3 ≡ B16-3) ·
17ᵉ : la table par-ligne, 6ᵉ site de la proposition réfutée (B16-1, récidive de B11-3) ·
18ᵉ : le registre r15 lui-même — B12-2 omise, 11ᵉ mal attribuée, 14ᵉ mal aliasée (B16-2).
**Total à l'époque r16 : R-3 = 19 ENTRÉES (ordinal max 18 + 9ᵉ-bis : le compte est la
LONGUEUR de la liste, pas le dernier ordinal) · note≠dégât = 11 (inchangé — confirmé
r15 ×2 et r16-B).** Cluster = 49. Streak strict : 0 — r17 juge la purge r16.
**r17 JOUÉ** : A DIRTY 0 COMPORTEMENT + 4 COMMENTAIRE · B DIRTY 1 COMPORTEMENT + 0. **Le
noyau r16 TIENT des deux côtés, re-mesuré.** A (34 essais, restaure cp+cmp 34/34) : dents
defer/recvset sur leurs jambes promises ; recvset SURVIT trap-set-ablaté et meurt sous
ablation has/defP (bijectif) ; sonde verrou rejouée (exit 1, 3 × CONTACT DIFFÉRÉ) ; 12
sondes TEMPS (⚠ r18 : ce compte disait 11 — l'énumération qui suit en nomme 12, classe du
9ᵉ) — setTimeout 0/1/2, chaînes de micro-tâches, then, nextTick, setImmediate
atterrissent AVANT les jambes ; setTimeout imbriqué ×2/×3, timer 3 s, rejet de promesse
non géré, process.on('exit') ⇒ tous exit 1 ; l'échappée unref/AbortSignal est réelle et
DITE par 1fa94826c ; bonus : toc() jette AVANT Reflect.*, un throw avalé par le shim
laisse le fait INTACT. B : croisement 49 dans les 2 sens 0-orphelin (la table par-ligne
passe de 38/47 à 49/49 — B16-1 payé) ; notes 21/21 verbatim, 5 REJOUÉES sur leurs jambes
(⚠ r18 : ce texte disait « 21/21 rejouées » — le rejeu manuel portait sur 5, r17-B le dit
lui-même ; +3 rejouées au r18-B, 8/8 conformes cumulé) ; REGISTRE 19
AUDITÉ exact contre ses sources, balayage des 32 verdicts : 0 occurrence non classée
(B16-2 payé) ; zéro compte périmé ; « sonde 25 ms exit 1 » rejouée vraie.
**B17-1 (COMPORTEMENT)** : la purge r16 posait DEUX mécanismes temporels et n'en dentait
qu'UN — le VERROU finJeu ablaté : suite verte, defer/recvset meurent quand même, et le
différé-25 ms (le dégât fondateur AU-DELÀ du tour) ÉCHAPPE. C'est B15-1 mot pour mot
appliqué au remède du round : la sonde était COURUE et laissée en PROSE au lieu d'être
cataloguée. **A17 ×4 (COMMENTAIRE — R-3 19ᵉ, les textes de la purge r16)** : ① « receveur
étranger n'atteint JAMAIS le fait » — un receveur qui RE-DÉLÈGUE (proxy du fait) l'atteint,
le SNAP rougit alors (mesuré — pas un trou) ; ② le mot CHAMP perdu (true est dans les
trois — 2ᵉ round consécutif où cette phrase est fausse) ; ③ « /strict porte la borne des
clés neuves » — les clés-CHAÎNE sont vues même en lâche (mesuré), seul Symbol exige
/strict ; ④ la jambe SNAP-FACT allongée sans rallonger la citation de fwd-mutate (10/11 en égalité
EXACTE ; ⚠ r18 A-3 : la clause r17 « régression du 21/21 validé r16-B » était fausse ×2 —
r16-B avait mesuré 9/9 [« 21/21 » n'apparaît nulle part chez r16], et le 21/21 est r17-B
MÊME round en test d'INCLUSION ⊂ là où le 10/11 est une ÉGALITÉ exacte : deux métriques,
aucune régression possible ; convention figée : « verbatim » = égalité exacte).
**PURGE r17** : ① la dent du VERROU — GUARB-fwd-defer-long (setTimeout 25 ms : meurt PAR
LE VERROU — toc() jette dans sa tâche après finJeu, uncaughtException, exit ≠ 0, le
harnais tue sur status ≠ 0 — PAS sur une assertion nommée, réserve r17-B respectée pour ne
pas fabriquer un 12ᵉ note≠dégât ; l'ablation du verrou le fait SURVIVRE) ⇒ les DEUX
mécanismes temporels sont dentés, symétriques (⚠ r18 A-1 : FAUX à l'écriture — l'attente
n'avait pas de dent, fwd-defer dente la COMPOSITION ; vrai depuis fwd-defer-caught, et le
⚠ manquait encore ici au r18 : posé au r19, R19A-3) ; ② les 4 textes récrits aux sites vivants
(commentaire fixtures : CHAMP restauré + re-délégation dite + clés-chaîne re-attribuées à
l'assert lâche ; jambe journal : « Symbol, coercition, -0, proto (les clés-chaîne neuves :
vues même en lâche, r17) » + les 11 citations re-répliquées ; citation fwd-mutate
rallongée ; erratum ④ r15 corrigé EN PLACE ; ⚠ posé au ④ r16) ; ③ registre : entrée 19ᵉ.
Aléas de conduite consignés (r17-B, zéro dégât mesuré, arbre réel cmp-intact) : 2 fichiers
pristine écrits hors copie ; une course suite-propre × rejeu sur la même racine (rejouée
seule : 43/43). Vérifié : shell 43/43 · cluster 50/50 KILLED 0-invalid · ancres 1107/47 ·
occ 0 · post-mutate 0 · tsc 0.
**REGISTRE R-3 — entrée nouvelle** : 19ᵉ : les textes de la purge r16 — « JAMAIS » du
receveur, CHAMP perdu, clés-neuves→/strict, citation non rallongée (A17 ×4, une seule
entrée : un seul événement d'écriture). **Total à l'époque r17 : R-3 = 20 ENTRÉES ·
note≠dégât = 11.** Cluster = 50. Streak strict : 0 — r18 jugera la purge r17, AU GO OWNER
(pause demandée après ce round).
**r18 JOUÉ** : A DIRTY 1 COMPORTEMENT + 2 COMMENTAIRE · B DIRTY 0 + 2 COMMENTAIRE. **Le
noyau r17 TIENT, re-mesuré des deux côtés** : defer-long meurt PAR le verrou (exit 1,
0 AssertionError, 3 × uncaughtException — la note dit EXACTEMENT le run, réserve tenue,
pas de 12ᵉ note≠dégât ; le fail=1 du log est le pseudo-test FICHIER, tests 44 = 43+1) et
SURVIT verrou-ablaté sans que rien d'autre ne bouge ; les 4 textes A17 re-mesurés VRAIS
(0/6 champs à valeur commune ; en lâche : clé-chaîne @SNAP, Symbol @journal seul ;
receveur sans-lien intact / re-délégant @SNAP ; toc avant Reflect) ; harnais : 50/50,
croisement ×2 sens 0-orphelin (l'auto-audit table avait fermé l'orphelin AVANT la revue,
mesuré : à ecc8936c5 la table était 49/50), 21/21 citations verbatim (0 perdue au
replace_all), expectLeg muet À RAISON sur la note sans-jambe, registre 20 audité exact,
« 38/47 → 49/49 » rejoué vrai sur 5 révisions. (⚠ r19 B-1 : le « 21/21 citations
verbatim » ci-dessus était faux sous la convention d'égalité exacte que CE bloc fige —
19/21 à l'époque : fwd-halfoff et fwd-cbswap citaient des TRONCATURES antérieures à r18,
hors du champ du contrôle r17-A ; rallongées au r19 ⇒ 22/22 exactes.)
**A18-1 (COMPORTEMENT)** : l'ATTENTE d'un tour livrée SANS dent — la purge r17 a denté le
verrou et revendiqué LES DEUX : await ablaté ⇒ cluster 50/50 INCHANGÉ, baseline verte
(fwd-defer tombe alors dans le VERROU au lieu de sa jambe — il dente la COMPOSITION, pas
l'attente). B17-1 mot pour mot, sur l'AUTRE moitié du même remède. Le mécanisme est
PORTANT, discriminé par sonde : le différé d'un tour AVALÉ par un try local (l'idiome
maison r10) — attente présente : KILLED @SNAP-FACT, dégât réel ; ablatée : SURVIT, le
verrou jette dans la tâche du shim qui l'AVALE. **A18-2 ≡ B18-1** : « 11 sondes » —
l'énumération en nomme 12. **A18-3** : « régression du 21/21 validé r16-B » fausse ×2
(r16-B avait mesuré 9/9 ; le 21/21 est r17-B MÊME round, inclusion ⊂ vs égalité exacte —
deux métriques, aucune régression possible). **B18-2** : « 21/21 rejouées » — 5 rejouées.
**PURGE r18** : ① la dent de l'ATTENTE — GUARB-fwd-defer-caught, remède PRIS TEL QUE
MESURÉ (JSON du verdict r18-A : setTimeout-0 + try local avaleur ; meurt sur la jambe
SNAP-FACT attente présente, SURVIT attente ablatée) ⇒ l'appariement VRAI est un TRIPLE —
attente=defer-caught · verrou=defer-long · composition=defer ; la note defer-long récrite
(son « symétrique de fwd-defer pour l'attente » était un appariement FAUX) ; les clauses
« DEUX mécanismes dentés » (5 sites) deviennent VRAIES la dent posée (⚠ R19A-3 : le
« inchangées sinon » écrit ici était FAUX — 4 des 5 sites ONT été modifiés par cette purge,
seul le ① du bloc r17 restait tel quel, et sans ⚠ jusqu'au r19) ;
② les 3 comptes/claims corrigés EN PLACE avec ⚠ (12 sondes ; 5 rejouées ; régression
inexistante — convention FIGÉE : verbatim = égalité exacte) ; ③ ERRATA de commits
immuables : ecc8936c5 (« les deux mécanismes temporels sont dentés, symétriques ») et
40e580517 (« la case dit aussi désormais que les DEUX mécanismes temporels sont dentés »
— citation rendue EXACTE au r19, B19-3 : la version r18 paraphrasait en guillemets) —
écrits AVANT que la dent de l'attente existe : FAUX à leur époque, vrais depuis
defer-caught. Aléas consignés : flake
harnais « SUITE ROUGE À VIDE » au contrôle propre du run verrou-ablaté (mesure directe
43/43, conclusion intacte — r18-A) ; le rsync des racines DOIT exclure GUARB-*-copy
(~7,5 Go de copies imbriquées r16→r18, exit 23 sinon — mandats r19 amendés, racines
laissées en place, ruling owner).
**REGISTRE R-3 — entrée nouvelle** : 20ᵉ : les textes de la purge r17 — « DEUX mécanismes
dentés » (5 sites + 2 commits — le versant textuel du comportement A18-1), « 11 sondes »
pour 12, « 21/21 rejouées » pour 5, « régression du 21/21 » inexistante (A18-1/2/3 +
B18-1/2 — UN événement d'écriture, convention de la 18ᵉ). **Total à l'époque r18 : R-3 =
21 ENTRÉES · note≠dégât = 11 (confirmé par les deux jambes).** Cluster = 51. Streak
strict : 0 — r19 juge la purge r18.
**r19 JOUÉ** : A DIRTY 1 COMPORTEMENT + 2 COMMENTAIRE · B DIRTY 0 + 3 COMMENTAIRE. **LA
MATRICE 3×2 EST EXACTE — 9 cellules mesurées, suite entière par cellule** (pristine /
defer / defer-long / defer-caught × aucune / attente-blanchie / verrou-blanchi) :
attente=defer-caught (SURVIT attente-blanchie, seul), verrou=defer-long (SURVIT
verrou-blanchi, seul), composition=defer (aucune ablation simple ne le libère) — le triple
gravé r18 est EXACTEMENT ce que la matrice montre ; la note defer-caught tient MOT À MOT ;
51/51 rejoué des deux côtés ; « 49/50 à ecc8936c5 » recroisé exact ; SNAP2/SNAP3 gardés
pour les différés (id-conditionnel px10/px11 + différé ⇒ KILL @SNAP2) ; lecture différée
seule ⇒ KILL @journal ; fenêtre journal→finJeu = ZÉRO statement ; registre 21 compté,
remède A18 repris octet-identique (seul le locateur volatil retiré).
**R19A-1 (COMPORTEMENT)** : le VERROU était AVALABLE — le différé TARDIF (25 ms) enveloppé
d'un try local passait TOUT sur l'arbre intact : exit 0, 43/43, 0 uncaught, 0 CONTACT
DIFFÉRÉ (cluster de sonde 52 = 51 killed + 1 survived, l'unique survivante) — le jet du
verrou atterrissait DANS la tâche du shim, que son try AVALAIT ; en PROD pas de proxy,
rien à avaler, le dégât fondateur frappe. La 4ᵉ cellule (tard-AVALÉ), hors du triple et
hors de la borne dite. **R19A-2 ≡ B19-1/B19-3 (convergence indépendante)** : « 21/21
citations verbatim » = 19/21 en égalité exacte (halfoff/cbswap tronquaient — antérieur à
r18, hors du champ du contrôle r17-A) ; l'erratum 40e580517 citait par ÉLISION ; le gate
réel teste ⊂ émoussé, jamais l'égalité (convention documentaire). **R19A-3** : le 5ᵉ site
« dentés, symétriques » (① du bloc r17) vivait SANS ⚠ quand son jumeau gelé en recevait
un ; « inchangées sinon » était faux (4 des 5 sites modifiés). **B19-2** : la note
defer-caught portait « le cluster reste 50/50 » au présent NON DATÉ — réfuté deux fois
(51 depuis elle-même ; et CE mutant survit sous l'ablation qu'il décrit).
**PURGE r19** : ① la RE-LEVÉE — toc() re-lève dans une macro-tâche NEUVE qu'aucun try du
shim n'entoure (remède mesuré des deux côtés par r19-A : sonde KILLED, pristine verte,
defer-long toujours KILLED [effet de bord chiffré : 3→6 CONTACT DIFFÉRÉ], ablation de la
re-levée ⇒ sa dent survit — bijective) + mutant GUARB-fwd-defer-long-caught (le différé
tardif AVALÉ — meurt par la re-levée, uncaughtException hors de portée du try, exit ≠ 0,
pas d'assertion nommée : même réserve que defer-long) ; ② citations halfoff/cbswap
RALLONGÉES à l'égalité exacte (⇒ 22/22) + ⚠ au bloc r18 ; ③ note defer-caught DATÉE
(cluster d'époque + l'aveu qu'elle survit sous sa propre ablation) ; ④ erratum 40e580517
rendu EXACT ; ⑤ ⚠ posés (① r17 « symétriques », « inchangées sinon » r18) ; ⑥
l'auto-citation à guillemets de defer-long désamorcée (borne consignée par r19-B). Aléas :
le flake harnais « SUITE ROUGE À VIDE » RÉCIDIVE (2ᵉ occurrence, mesure directe verte les
deux fois — à surveiller, HORS item) ; la purge des findings B a couru pendant la revue A
(copies épinglées par cmp, zéro dégât, recoupement au §6 du verdict A).
**REGISTRE R-3 — entrée nouvelle** : 21ᵉ : les textes de la purge r18 — « 21/21 verbatim »
(= 19/21), compte d'époque non daté (defer-caught), élision d'erratum, « inchangées
sinon » (4/5 modifiés), 5ᵉ site sans ⚠ (B19-1/2/3 + R19A-2/3 — UN événement d'écriture).
**Total à l'époque r19 : R-3 = 22 ENTRÉES · note≠dégât = 11.** Vérifié : shell 43/43 ·
cluster 52/52 KILLED 0-invalid · ancres 1109/47 · occ 0 · post-mutate 0 · tsc 0.
Cluster = 52. Streak strict : 0 — r20 jugera la purge r19, AU GO OWNER (⏸️ pause).

---

## 0bis. L'HISTORIQUE DES ROUNDS (archive)

### Round 18 (2026-07-26) — DIRTY, purgé

Six rounds avaient cherché le défaut dans le puits de balisage et le crible. Il était dans la
troisième pièce, celle que personne n'avait attaquée : **`firstPlotLabel`, qui re-lexait la source
à la regex**. Les DEUX relecteurs l'ont trouvé indépendamment, par deux chemins différents.

- **Le faux invariant.** « Aucune source compilable ne rend un `firstPlotLabel` hostile », affirmé
  en CINQ endroits dont le message du commit du volet. FAUX : la justification n'énumérait que les
  commentaires `//`, or le langage a AUSSI le commentaire de BLOC, qui n'entre pas dans l'AST (donc
  jamais criblé) et que le strip `//`-seul ne touchait pas.
- **Trois dégâts mesurés, deux sur du source ORDINAIRE** : un commentaire de bloc de fin s'affichait
  dans la légende ; `plot close /* voir http://… */` rendait `close /* voir http:` (le strip `//`
  mordait sur l'URL) ; et un bloc multi-ligne contenant le mot `plot` FORGEAIT le libellé — la
  source traçait `ema(close, 9)`, la légende affichait `FORGE`.
- **`LBL-hostbelt-narrow` n'était pas équivalent.** Il est désormais `expect:'killed'` : le volet
  n'a plus AUCUN mutant survivant.
- **Le harnais** : la garde de baseline ne couvrait que le worker 0 (injection mesurée ⇒ faux
  KILLED silencieux avec « adéquation 100 % ») ; et en séquentiel — le mode de `npm run mutate`,
  donc de `predeploy` — une édition concurrente était écrasée par l'instantané de début de run.
- **Le gate** : SIX règles sur huit pouvaient être neutralisées sans qu'aucun contrôle ne rougisse,
  dont les trois contournements que son en-tête cite comme ayant tué ses versions précédentes.
  Contraste re-mesuré après correctif : **8/8 surveillées, 0 aveugle**.

Le correctif de fond : **le libellé vient du PARSEUR** (span du premier statement `Plot`), plus
d'une regex qui approxime un lexer. Détail complet : `scratchpad/R18-purge-design.md`.

### Round 34 (2026-07-27) — **DIRTY (les DEUX jambes) — 3 COMPORTEMENT + 5 COMMENTAIRE, entièrement purgé. LES DEUX GATES GAGNENT UN INVARIANT DE COMPLÉTUDE : la boucle des FICHIERS était l'échelon que ni le r32 ni le r33 n'avaient sondé.**

Verdicts `scratchpad/LBL-review-r34-{A,B}.md` ; purge = `fix(flux-lbl): round 34 …`.

**B-① — LA PORTEUSE, et elle éclaire toute la série.** Le r32 a fermé la boucle des LIGNES, le
r33 la liste des MOTIFS ; **la boucle des FICHIERS n'a jamais été sondée**. Mesuré :
`files.slice(0, 100)` — un plafond, une pagination, un « ne scanner que ce qui a changé », tous
des gestes NATURELS — et le gate rend **VERT sur un arbre portant son défaut FONDATEUR**, ses
trois sondes VERTES, sa ligne de succès affichant fièrement un compte **plus petit**. **Aucune
fixture ne pouvait le voir** : les racines jetables des sondes portent ~8 fichiers quand le
périmètre en compte 1 323 — **une sonde bornée par sa fixture est structurellement aveugle à un
défaut d'ÉCHELLE**. Le gate FRÈRE, lui, échoue fermé sur la même mutation : il porte des
invariants d'ANCRE depuis le r19. C'est, une fois de plus, « le gate neuf écrit sans l'invariant
que l'ancien avait payé ».
⇒ **INVARIANT DE COMPLÉTUDE dans les DEUX gates** : tout chemin listé est scanné, exempté ou
déclaré illisible/absent — **pas de quatrième sort**. Le gate REFUSE en NOMMANT l'écart, et la
ligne verte publie l'**ÉGALITÉ** (`814 + 509 = 1 323` · `709 lus sur 709 listés`) au lieu d'un
compte invérifiable. La parade n'est pas une fixture de plus : c'est un invariant que le gate
vérifie sur SON PROPRE balayage.

**A-② — le gate FRÈRE portait le défaut que le r33 avait corrigé chez son jumeau.** `git ls-files`
CITE les chemins non-ASCII ⇒ `readFileSync` ENOENT ⇒ la branche « fichier supprimé » l'avale : le
fichier existe, porte une émission NUE, et n'est ni lu ni signalé (mesuré : `✓ 2 fichier(s) ·
EXACTEMENT 1 émission(s)`, exit 0). SECOND canal propre à ce gate : un nom portant un SAUT DE
LIGNE était **coupé en deux** par `.split('\n')`. **La piste avait été NOMMÉE au r33 sans être
suivie.** ⇒ `-z`, `split('\0')`, ENOENT resserré.

**A-① — la fixture que le r33 avait écrite pour fermer SON PROPRE défaut ne discriminait rien.**
`faux.ts` restait porteur de deux charges : le gate était déjà rouge avec le motif attendu quand
le contrôle tournait, donc **les deux assertions étaient satisfaites par le RÉSIDU** — le
correctif `-z` était revertible à l'octet près sans qu'un test bouge. Et l'entrée de contraste
censée le couvrir mesurait un **EFFONDREMENT TOTAL** (retirer `-z` en gardant `split('\0')` ⇒ 0
fichier scanné), jamais la citation. ⇒ nettoyage avant le contrôle, assertion **ANCRÉE sur le
chemin**, et la mutation de contraste défait les DEUX moitiés (l'effondrement reste gardé à part,
c'est une décision réelle). Contraste invisible-source : **30/32**.

**B-④ — la règle du r33 n'avait pas été appliquée à la SECONDE référence du MÊME fichier** :
`check-markup-escape-fence.mjs:57` nomme `scratchpad/remesure-racines.mjs` comme LE PRÉDICAT du
compte « 32 racines / 120 interpolations », trois lignes au-dessus d'une phrase qui dénonce des
comptes « qui ne se reproduisaient par AUCUNE lecture de leur méthode déclarée ». ⇒ versionné,
avec `fence-adv-v2.py`. ⚠ **RECTIFICATION de la revue, par mesure** : les trois autres
(`chevron-scan2`, `r11-scan`, `r17-scan`) étaient DÉJÀ suivis.

**Textes** : le chiffrage de la migration contraste→catalogue était un **÷8, pas une mesure** — la
revue l'a JOUÉ : **12 min 09 s** à `--jobs=8` (×2,8 l'annonce, parce qu'un mutant de gate consomme
déjà 1,5 cœur : huit workers en réclament 12 sur une machine qui en a 10), et **`predeploy`
n'emprunte ce mode ni l'autre** — il tourne `--jobs=1`, cache `.gitignore`d donc FROID sur toute
machine neuve ⇒ **≈ 32 min**. Les trois régimes sont écrits · « la moitié statique attrape 14/42 »
⇒ écrite et passée sur les 1 055 mutants, elle en attrape **10** (les 4 autres existent dans le
fichier scopé : c'est le travail de la moitié dynamique) · « trois versions du gate » n'avait
**aucune source** (le dépôt dit SIX versions, HUIT formes, sans attribution) · « les 14 mutants qui
jouent `infer.test.mjs` » était **réfuté par l'existence de son porteur** (15 depuis, dont lui).

**VERDICT DE MIGRATION contraste→catalogue (mission principale de la revue B) : GO, sous deux
conditions, et PAS en clôture de la dette.** Les 75 entrées portées et jouées dans une copie :
**73 killed / 2 survived, 0 invalid, 0 error** ; croisement entrée par entrée avec le contraste :
**ACCORD 75/75, DÉSACCORD 0** ; toute la batterie statique passe (anchors 1 128/46 cibles,
self-test 0 FN/0 FP, occ 0 problème) — **zéro ligne de harnais neuve**. Conditions : (1) les 2
aveugles DÉCLARÉES se portent en `expect:'survives'`+`documented-equivalent`, jamais en `killed`
(sinon adéquation 97,3 % et deux survivants-surprise permanents) ; (2) le budget est un choix
d'owner : **+12 min** sur le run de clôture (qui TRIPLE), **+32 min** sur un `predeploy` à froid.
⚠ **Et la migration ne clôt PAS la dette** : elle verse le NUMÉRATEUR (les 75 décisions listées),
le DÉNOMINATEUR reste une liste à la main — **prouvé ce round : sur 16 décisions HORS LISTE
sondées, 7 sont aveugles et 1 est PORTEUSE** (B-①). Elle doit donc SUIVRE la fermeture de B-①,
pas la précéder. Ordre des lots chiffré au verdict.

**Carte jambe→gardien, 5ᵉ passe : 89 orphelines, et cette fois la stabilité est DÉMONTRÉE, pas
constatée** — les trois entrées de la mesure sont byte-identiques entre les deux têtes
(`indicator.test.mjs` 0 octet de diff ; les 74 tuples de mutants même sha1 ; `indicator.ts` touché
en 0 ligne de CODE). **La question utile n'est pas « le compte baisse-t-il ? » (38 s) mais « une
purge a-t-elle touché le volet ? » — et `git diff --quiet` y répond en 3 s.**

**Union sur l'état FINAL, rebasé tronc `020e696a5`** : check 15 478 / 15 445 pass / 0 fail · flux sériel 3 285 / 3 279 / 0 ·
**catalogue ENTIER `--jobs=8 --no-cache` 1 055 = 1 044 tués / 11 survivants TOUS documentés / 0 invalide / 0 erreur, adéquation 100,0 %** · gpu-oracle 104 · e2e flux-scene
4/4 · contraste markup **46/46** · contraste invisible-source **30/32** (2 aveugles DÉCLARÉES,
ceintures dominées) · **markup 709 LUS sur 709 listés** · **invisible-source 814 + 509 = 1 323** ·
anchors 1 055 / 46 cibles · occ ×2 + post-mutate propres.

### Round 33 (2026-07-27) — **DIRTY (les DEUX jambes) — 3 COMPORTEMENT + 5 COMMENTAIRE. Le trou que QUINZE rounds n'avaient pas vu : trois outils que du code VERSIONNÉ nomme comme SA surveillance n'étaient pas dans le dépôt. Et la décision `expectLeg` est tranchée PAR LA MESURE.**

Verdicts `scratchpad/LBL-review-r33-{A,B}.md` ; purge = `fix(flux-lbl): round 33 …`.

**B-① — LA SURVEILLANCE N'ÉTAIT PAS DANS LE DÉPÔT.** `scripts/check-markup-escape-fence.mjs`
NOMME son contraste (« le contraste qui vérifie *chaque décision de ce gate a un contrôle* ») ;
`flux-mutate.mjs` nomme QUATRE FOIS `post-mutate-check.mjs` comme le détecteur de « source restée
mutée » — un incident CONSIGNÉ de ce dépôt ; le handoff lance `occ-check.mjs` à chaque clôture.
**Les trois étaient `??` (non suivis), zéro `git log`.** Un clone frais, ou `git clean -xdf`,
laisse les **46 décisions du gate sans gardien**. Ce n'était pas une politique « scratchpad =
jetable » : 79 fichiers de `scratchpad/` SONT suivis, et la purge r32 avait ajouté SON contraste
au dépôt — pointeur et cible inversés. ⇒ **les trois sont versionnés**.
⇒ Et le correctif STRUCTUREL, **mécanisme PROUVÉ par la revue** (2 entrées essayées, 2 KILLED,
ZÉRO ligne de harnais neuve) : **les décisions de gate deviennent des MUTANTS**. Deux graines
posées — `GATE-markup-nom-nu` (la décision ⓑ, le NOM NU d'attribut : la forme que trois versions
du gate ont payée) et `GATE-invsrc-lignes` (la boucle des lignes, l'aveugle exacte du r32, celle
qui laissait repasser le défaut FONDATEUR du gate). **Le catalogue passe à 46 cibles : `scripts/`
y entre pour la première fois**, ce qui lève le résidu « scripts/ sans mutants » et donne aux
décisions le versionnement, la vérification d'ancre, le rejeu par `predeploy` et le comptage dans
l'adéquation. Coût mesuré de la migration complète (73 entrées) : **≈ 4,3 min à `--jobs=8`**,
contre ≈ 8,5 min de rejeu manuel aujourd'hui.

**A-① — ma ré-écriture r32 avait ÉCHANGÉ UN GARDE CONTRE UN TROU.** Le périmètre DÉRIVÉ garde
« chaque motif ramène ≥ 1 fichier » ; la liste réellement scannée en est une AUTRE, et rien ne les
reliait. Mesuré : `scripts/*.mjs` retiré du flatten ⇒ **110 fichiers de production sortent du
scan** (dont **TOUS les autres gates du dépôt**), le gate imprime « 704 fichier(s) » au lieu de
814, et la suite reste **19/19 VERTE**. **La forme r31 attrapait ce retrait.** Cause : la boucle
« UNE CHARGE PAR EXTENSION » en couvrait **cinq sur six**. ⇒ la sixième charge (une ligne).

**A-② — un fichier que `git ls-files` CITE n'était jamais lu.** `core.quotePath` échappe tout
chemin non-ASCII : le gate recevait `"src/caf\303\251.ts"`, guillemets compris, `readFileSync`
tombait en ENOENT, et la branche « fichier supprimé » l'avalait — le fichier existait, était
lisible, portait la charge, et n'était NI lu NI compté NI signalé. **Contre-exemple qui tranche :
un fichier dont le NOM porte le contrôle de direction était invisible au gate écrit pour refuser
les contrôles de direction.** LATENT (0 chemin cité aujourd'hui) mais dans un dépôt dont la prose
est en français, `parité.mjs` n'a rien d'exotique. ⇒ `ls-files -z` + `split('\0')`, ENOENT
resserré par `existsSync`, et sa fixture.

**B-③ — la jambe FF vivait dans l'ombre de la VT.** `LBL-wsp-toolarge` promet « les jambes VT/FF
rougissent » ; mesuré, la jambe FF n'est le point de mort d'AUCUN des 14 mutants qui jouent
`infer.test.mjs`, et le 2×2 (jambe VT RETIRÉE ⇒ le mutant meurt sur la FF) prouve qu'elle est
VIVANTE, pas satisfaite. ⇒ `LBL-wsp-ff`, jumeau qui n'élargit la carve-out qu'à FF.

**Textes** : la justification `scratchpad/` que le commit r32 déclarait **« corrigée »** était
TOUJOURS dans le fichier, **30 lignes sous sa propre réfutation** — le correctif avait été AJOUTÉ
sans que l'énoncé faux soit RETIRÉ ; le **message d'ÉCHEC** portait la même thèse une TROISIÈME
fois, et c'est la surface qu'on lit AU MOMENT où le gate tire (les deux alignés sur le mesuré :
509 exemptions sur 509 viennent du NOM) · la consignation du treillis d'`estEcho` avait perdu le
mot **« NEUVE »** qui la rendait vraie (deux jambes rougissent bien ; aucune n'observe le dégât
de ②) · l'assertion de compte « 2 anomalie(s) » ancrée (« 12 » la satisfaisait).

**LE VERDICT `expectLeg` (mission n°2, prototype COMPLET hors dépôt, 10/10 auto-contrôles) —
tranché PAR LA MESURE.** **SEPT** fragilités, pas six : la 7ᵉ trouvée ce round est le **cache
d'ÉLAGAGE**, par lequel `npm run mutate` (donc `predeploy`) obtient sa sortie — **9 mutants sur
37 tuent avec un ensemble de jambes STRICTEMENT plus petit, 46 jambes invisibles** ; un
`expectLeg` y serait muet là où on le relit et bruyant là où personne ne le lit. Et la mesure qui
décide : **il ne rougirait qu'UN défaut réel sur 55 mutants / 42 prédictions** (celui de B-③,
corrigé ici) — six rounds de purge ont drainé la classe. Trois couches mesurées : 35 notes
portent 42 prédictions ; 27 vérifiées rouges, **14 HORS SURFACE** (la formule n'existe ni en
titre ni en message — aucune machine ne pourra jamais les vérifier), 1 visant une surface VERTE.
**Recommandation retenue, NON implémentée ce round** (c'est le harnais : son propre round, sa
propre surveillance) : la moitié **STATIQUE** d'abord — 8 lignes dans `check-mutant-anchors`,
**0 exécution**, elle attrape les 14/42 — la moitié DYNAMIQUE seulement si **EXHAUSTIVE**
(`expectLegExact` : c'est l'exhaustivité que les notes ratent, pas l'appartenance) et
court-circuitant le cache. **Ne PAS rétro-remplir depuis les notes.**

**Carte jambe→gardien, 4ᵉ passe : 89 orphelines, INCHANGÉ — et c'est explicable au fichier près**
(les 6 fixtures du r32 vivent dans `indicators-host.test.mjs`, HORS du volet : elles ne POUVAIENT
pas bouger ces points de mort). Aucune porteuse trouvée dans le volet ; la seule du round est
hors volet (la jambe FF).

**Union sur l'état FINAL, tronc `82beb27b5` inchangé** : check 15 335 / 15 302 pass / 0 fail · flux sériel 3 147 / 3 141 / 0
· **catalogue ENTIER `--jobs=8 --no-cache` 1 055 = 1 044 tués / 11 survivants TOUS documentés / 0 invalide / 0 erreur, adéquation 100,0 %** · gpu-oracle 104 · e2e
flux-scene 4/4 · **contraste markup 46/46** · **contraste invisible-source 27/29** (2 aveugles
DÉCLARÉES : le `padStart` d'un libellé, prouvé bénin par portée — U+061C est le seul point de code
de la classe à 3 chiffres hex ; et la garde `existsSync`, ceinture DOMINÉE par le `-z`, gardée en
défense en profondeur) · invisible-source **814 fichiers** · anchors 1 055 / **46 cibles** · occ
×2 + post-mutate propres.

### Round 32 (2026-07-27) — **DIRTY (les DEUX jambes) — 4 COMPORTEMENT + 7 COMMENTAIRE, entièrement purgé. Les deux jambes convergent sur le MÊME objet : le gate écrit au r31 pour fermer une classe était NON SONDÉ, et désarmable CONTRE SON PROPRE DÉFAUT FONDATEUR.**

Verdicts `scratchpad/LBL-review-r32-{A,B}.md` ; purge = `fix(flux-lbl): round 32 …`.

**LE DÉFAUT CENTRAL.** `scripts/check-invisible-source.mjs` est né au r31 avec trois sondes,
écrites avec soin. La revue B lui a appliqué le **protocole du contraste** (r18/r19) : 31
décisions dérivées, mutées une à une ⇒ **18 AVEUGLES**, et quatre contournements NATURELS
prouvés — dont, mesuré, la **ré-admission du défaut r30 lui-même** : le `U+202E` brut re-injecté
à sa VRAIE ligne (l. 986 d'`indicator.ts`, pas la ligne 1) passe avec le **gate VERT et les trois
sondes VERTES**, parce que la boucle des lignes n'était gardée que par une charge en ligne 1.
Leçon de méthode, écrite par la revue : *« écrire les sondes AVANT le contraste, c'est
échantillonner ; le contraste est l'énumération »*.

**Le périmètre — trois formes essayées, deux mesurées insuffisantes, la troisième DÉRIVÉE :**
- `scripts/*.ts` **manquait au pathspec** (revue A) — or `scripts/build-blog.ts` (639 l.) **ÉCRIT
  des pages HTML publiées** : un contrôle de direction y serait parti dans le site, pas seulement
  dans une revue de code.
- Deux témoins pour cinq motifs ⇒ **trois motifs mouraient en silence**, et ils portent 7 fichiers
  de production réels (la leçon r25 — « le seul glob vivant sans fixture est retirable en
  SILENCE » — rejouée dix rounds plus tard).
- Un témoin PAR motif ⇒ mais la **LISTE elle-même n'était gardée par rien** : 4 de ses 6 entrées
  retirables sans un seul rouge (mesuré au contraste).
- ⇒ **PÉRIMÈTRE DÉRIVÉ** : chaque motif doit ramener ≥ 1 fichier, sinon le gate REFUSE en NOMMANT
  le motif mort. Plus rien à maintenir des deux côtés — patron « dériver au lieu de maintenir »
  (r26 dérivation AST, r28 périmètre dérivé des build-scripts). La sonde boucle sur les SIX
  motifs.

**Six fixtures neuves, chacune fermant une aveugle PORTEUSE mesurée** : la charge posée LIGNE 3
(la boucle des lignes, l'aveugle qui laissait repasser le défaut r30) + la LIGNE exacte exigée ·
**une charge par SOUS-PLAGE** (ALM, RLM, RLE, RLI, LS) — chacune aveugle prise séparément ·
une charge par EXTENSION · **chaque orthographe de l'exemption** (`.test.mjs`, `.test.ts`,
`.spec.ts`, répertoire `tests/`) · le COMPTE de la ligne verte · DEUX charges sur une même ligne ·
l'**ÉCHEC FERMÉ de lecture** (fichier illisible), la décision que le r19 avait trouvée aveugle sur
le gate frère et qui y a gagné sa fixture.
⚠ **U+2028 est le membre le plus dangereux de la classe, mesuré** : il TERMINE un commentaire
`//` pour le moteur JS/TS — `// note <LS> vu = 42;` **exécute** `vu = 42` sous les yeux d'un
lecteur qui croit lire un commentaire.
⇒ **contraste dédié `scratchpad/R32-invsrc-contrast.py` : 26/27 décisions surveillées**, l'unique
aveugle restante DÉCLARÉE bénigne avec sa portée (le `padStart` d'un libellé de diagnostic : le
verdict du gate est identique sous la mutation).

**Textes — sept rectifications, toutes mesurées :**
- « l'exemption est l'EMPLACEMENT, **jamais une liste de noms** » : mesuré, **509 exemptions sur
  509 viennent du NOM**. La note dit le mesuré ; les deux bras d'emplacement sont donnés pour ce
  qu'ils sont (une précaution), et la justification `scratchpad/` — recopiée d'un gate frère au
  pathspec RACINE — est corrigée : ce pathspec-ci est ANCRÉ, il ne peut pas l'atteindre.
- Le détecteur de **substituts isolés ne pouvait JAMAIS rougir** (`readFileSync('utf8')` rend
  U+FFFD avant que le code ne voie la séquence), pendant que l'en-tête les déclarait HORS
  périmètre et que le message d'échec les promettait — trois positions, trois désaccords. Bloc
  RETIRÉ, fait DIT : **hors d'atteinte**, pas hors périmètre. Le message ne promet plus les C0/C1
  non plus (le gate ne les regarde pas).
- **`estEcho` : la carte des rôles était une PAIRE là où la grille 2×2×2 donne un TRIPLE** — ⑤
  domine ① **et ②** (c'est par elle que ② est « inerte », ce que la ligne de ② ne disait pas), et
  il n'y a **pas de réciproque**. Trou consigné : ②+⑤ retirés ensemble rendent l'octet nu sans
  qu'aucune jambe ne rougisse.
- Les chiffres de l'éclatement r31 gravés dans le **LIVRABLE** étaient ceux de l'éclatement
  MAXIMAL (borne haute, jamais livrée) : 7 et 11 au lieu de **4 et 6**. Le handoff, lui, était
  juste — c'est la source qui mentait, et c'est elle que lit le prochain refactor.

**Mission n°4 (revue B) — le PROTOTYPE `expectLeg`, verdict de FAISABILITÉ : FAISABLE, et la
conception est l'inverse de l'intuition — asserter le MESSAGE, pas la ligne.** Éprouvé sur 74
mutants / **184 jambes de mort** : la paire (fichier, ligne) est extraite **184/184 = 100 %**, le
message d'assertion nommé **165/184**, **0 discordance**, **99 messages distincts, 0 ambigu** ;
coût **58 µs/mutant** (~61 ms sur le catalogue), **0 exécution de test supplémentaire**. Mais les
**numéros de ligne BOUGENT à chaque purge** (mesuré deux rounds de suite) : un champ portant un
numéro rougirait pour une raison FAUSSE et serait ré-écrit sans être lu — la dette déplacée. Le
message, lui, est stable et unique. Six fragilités nommées avec leur parade (plafond de capture
8 Mio ⇒ « bloc absent » = jambe NON enregistrée, jamais « discordante » ; 9/184 sans message
d'auteur ⇒ champ FACULTATIF ; 10/184 morts par THROW ⇒ à distinguer ; frame de pile ; mutants
multi-fichiers ; dépendance au rapporteur). **NON IMPLÉMENTÉ ce round** — c'est une modification
du harnais lui-même, elle mérite son propre round et sa propre surveillance.

**Union sur l'état FINAL, rebasé tronc `0d96d325f`** : check 15 335 / 15 302 pass / 0 fail · flux sériel 3 147 / 3 141 / 0 ·
**catalogue ENTIER `--jobs=8 --no-cache` 1 052 = 1 041 tués / 11 survivants TOUS documentés / 0 invalide / 0 erreur, adéquation 100,0 %** · gpu-oracle 104 · e2e flux-scene
4/4 · contraste markup **46/46** · **contraste invisible-source 26/27** · invisible-source
**814 fichiers** · anchors + occ ×2 + post-mutate propres.

### Round 31 (2026-07-27) — **DIRTY (les DEUX jambes) — 4 COMPORTEMENT + 5 COMMENTAIRE. La trouvaille du round : MA purge r30 avait écrit un U+202E BRUT dans un commentaire de PRODUCTION. Un gate ferme la classe ; les deux derniers tests cumulés sont éclatés (+8 points de mort MESURÉS) ; la 10ᵉ porteuse gagne son gardien.**

Verdicts `scratchpad/LBL-review-r31-{A,B}.md` ; purge = `fix(flux-lbl): round 31 …`.

**LA TROUVAILLE (revue A, HAUTE).** La purge r30 a déposé un **U+202E BRUT** dans un commentaire
de `src/flux/display/indicator.ts` — **dans la phrase même qui annonçait une graphie ÉPELÉE**.
C'était le SEUL octet de direction brut d'un fichier de production du dépôt : les 35 autres sont
des fixtures hostiles, toutes dans des `*.test.mjs`, toutes dans un littéral de charge. RLO n'a ni
PDF ni fin de paragraphe avant le saut de ligne ⇒ **tout le reste de la ligne rend À L'ENVERS**
dans n'importe quel afficheur bidi (éditeur, revue de code, `git show`). Zéro effet programme —
d'où le classement COMMENTAIRE — mais un commentaire est LA carte qu'un fichier oppose au prochain
refactor, et la campagne entière existe pour qu'un octet invisible n'atteigne pas une surface lue
par un humain. **Il a traversé la revue r30, l'union verte, le rebase et le push : aucun gate ne
regardait nos propres sources.**
⇒ **`scripts/check-invisible-source.mjs`**, câblé dans `npm run check` : refuse tout contrôle de
DIRECTION (U+061C, U+200E/F, U+202A-E, U+2066-9) et séparateur de ligne/paragraphe (U+2028/9)
écrit BRUT hors fixture. L'exemption est l'**EMPLACEMENT** (`tests/`, `*.test.*`, `scratchpad/`),
jamais une liste de noms qui dériverait. **ÉCHEC FERMÉ à DEUX témoins**, un par moitié de pathspec
(doctrine r28 — et ce n'est pas théorique : avec un témoin unique, la sonde a ROUGI en prouvant
que la moitié `src/` mourait en silence). **Portée BORNÉE et déclarée** : les C0/C1 et substituts
isolés restent dehors — un NUL brut sert de SENTINELLE dans plusieurs lanes (`head.mjs`,
`glossaire-parity.mjs`, `flux-chart-wiring.ts`), c'est une VALEUR, il ne renverse aucun rendu, et
les inclure demanderait de distinguer littéral et commentaire (donc un parse : un autre gate, avec
son propre inventaire). Trois sondes le surveillent : contrôle négatif (l'octet brut rougit et est
NOMMÉ), témoin de fixture (la même charge dans un `*.test.mjs` reste légitime), périmètre mort.

**REVUE B — le RESTE DÉCLARÉ du r30 n'était PAS un no-op, et c'est mesuré.** Le r30 avait écrit
« le trou de SURVEILLANCE est fermé, il ne reste que l'observabilité ». **Faux dans les deux
sens** : les jambes de l'ombre sont ROUGES sous les mutants voisins, elles ne sont simplement
jamais atteintes. Éclatement SÉMANTIQUE des deux derniers tests cumulés (mark/fill → 6 tests,
repeat → 5) ⇒ **`LBL-sink-voice` 14 → 19 jambes rouges, `LBL-nested-plot` 1 → 4**, sans un seul
mutant neuf. Troisième récurrence du travers « prendre une branche de son propre correctif en
croyant qu'elle emporte l'autre » (r28→r29→r30→r31) — cette fois chiffrée.

**La 10ᵉ porteuse du r30 était restée SANS GARDIEN** (revues A et B, indépendamment) : le r30
avait écrit « absorbée par `LBL-warn-cotrace` SI la note l'énonce, sinon `LBL-a11y-cotrace` » et
n'a pris AUCUNE des deux branches — l'absorption étant de toute façon impossible, le WarnUnits et
la description étant DEUX sites. C'est le correctif r26 (« co-tracées » FAUX sur la ⊤-composante à
UNE colonne) qui redevenait sans surveillance sur la surface a11y. ⇒ `LBL-a11y-cotrace`.

**TAXONOMIE de la carte, corrigée (revue B)** : l'échantillonnage adversarial (5 « proxy » + 5
« témoins » attaqués par régression naturelle) a validé les cinq proxys et **mis un témoin en
défaut** — `le ruban se dé-roule bien en 8 sinks` est, DANS CE FICHIER, le seul observateur d'un
off-by-one du dé-roulage (la propriété est gardée ailleurs : `draw.test.mjs` 9 fois,
`dag.test.mjs` 1 fois). Il manquait donc une **6ᵉ classe : « couverte par un AUTRE fichier de
test »**, sans quoi « témoin » sert de fourre-tout à tout ce qui ne meurt pas ici. Et une jambe
était rangée dans DEUX classes incompatibles par le verdict r30. Les deux corrections sont
consignées ; la jambe a désormais SON test.

**Textes** : l'énumération d'`estEcho` recense enfin **CINQ** termes — le 5ᵉ (`safeLabel` de la
voie table) est celui dont dépend la domination de ① : ils forment une paire redondante, ce
qu'aucun des **trois** audits précédents ne disait (r28 : 2 sur 3 · r29 : 3 sur 4 · r30 : 4 sur 5,
chacun corrigeant le précédent) · les renvois se font désormais au JETON, plus au numéro de ligne
(le « l. ~985 » du r30 était faux de 9 lignes au moment où il s'écrivait, décalé par le bloc de
commentaire qui le portait) · note `LBL-fold-nowsp` corrigée par exécution (le pli SURVIT partout
où safeLabel passe — sa propre fixture rend la même légende à l'octet : classe note≠dégât,
5ᵉ exemplaire).

**Deux pièges de terrain ajoutés au playbook** (mesurés par les deux jambes) : ① `git status`
lancé DEPUIS une copie jetable à `.git` symlinké **ment sur l'arbre qu'il décrit** — le `git` de
clôture se lance depuis l'arbre, jamais depuis la copie ; ② une racine jetable = **UN SEUL
écrivain** (deux processus qui mutent `src/` dans la même copie se contaminent — variante du piège
« source restée mutée », et sa variante MULTI-CIBLE échappe à un garde `diff` mono-fichier).

**Union sur l'état FINAL, rebasé tronc `864496a19`** : check 15 331 / 15 298 pass / 0 fail · flux sériel 3 147 / 3 141 / 0 ·
**catalogue ENTIER `--jobs=8 --no-cache` 1 052 = 1 041 tués / 11 survivants TOUS documentés / 0 invalide / 0 erreur, adéquation 100,0 %** · LBL 55 = 53 tués / 2 documentés (run dédié sur copie ; LBL-a11y-cotrace tué sur SA jambe, fail=1) · gpu-oracle 104 ·
e2e flux-scene 4/4 · contraste **46/46** (`scratchpad/R31-contrast.log`) · **invisible-source
812 fichiers** · anchors + occ ×2 + post-mutate propres.

### Round 30 (2026-07-27) — **DIRTY (les DEUX jambes) — 6 COMPORTEMENT + 6 COMMENTAIRE, entièrement purgé sauf un reste DIT. LA CARTE JAMBE→GARDIEN EST ACHEVÉE : les 70 jambes orphelines sont classées PAR MESURE, et les 10 porteuses ont leur mutant.**

Verdicts `scratchpad/LBL-review-r30-{A,B}.md` ; purge = `fix(flux-lbl): round 30 …`.

**⚠ LES SIX COMPORTEMENTS DE LA REVUE B NE SONT PAS DES BUGS** : ce sont des **jambes sans
gardien** — le code est correct dans les six cas, c'est la SURVEILLANCE qui manquait. La
distinction compte pour lire la courbe : le livrable n'a eu qu'UN défaut réel ce round (revue A),
et c'était encore un texte de la purge précédente.

**LA MESURE DU ROUND (revue B) — l'inventaire vidé.** 65 mutants joués, chaque mort ramenée à sa
LIGNE d'assertion : **124 jambes de propriété, 56 points de mort, 70 orphelines**. Les 70 sont
CLASSÉES, pas échantillonnées — **28 régressions naturelles forgées et mesurées** pour trancher :
**10 PORTEUSES** (une régression ne tue QU'ELLES ; toutes supprimables à catalogue 100 %, prouvé
par exécution : retirées ensemble, la suite reste verte) · **20 couvertes par PROXY** (leur
régression emporte AUSSI une jambe gardée) · **16 TÉMOINS/prémisses/méta** (leur valeur est de NE
PAS bouger ; une inatteignable par construction) · **18 sans SITE dans le fichier** (décision
transférée au PARSEUR au r18, ou vivant dans `infer.ts` et gardée par sa suite) · **6 hors volet**.

**REVUE A (livrable) — 1 COMPORTEMENT + 5 COMMENTAIRE, les deux défauts réels dans la purge r29 :**
- **L'éclatement r29 avait remplacé un oracle ABSOLU par un oracle RELATIF** : le tronc « le
  critère est NET » comparait à `absent.label` sans épingler `absent` ⇒ « blanc ≡ absent » était
  satisfait par « les deux valent l'ID MACHINE » — le bug r21 redevenu invisible à la jambe même
  qui l'interdit (mesuré sous `LBL-sink-voice` : les deux sorties tombaient à « e2eprobe » et le
  tronc restait VERT, pendant que 13 autres jambes rougissaient). ⇒ ancre absolue restaurée.
- **L'énumération d'`estEcho` comptait TROIS termes pour QUATRE** et plaçait l'émission dans le
  prédicat ; le 4ᵉ — le `safeLabel` de `label` — est PORTEUR de la même classe que ③ (mesuré : le
  retirer rouvre le bégaiement sur une entrée LÉGALE des deux côtés — `opts.label` portant
  U+202E vs une source qui ÉPELLE l'échappement) et sa moitié-PRÉDICAT n'a pas de mutant isolant.
  **DEUXIÈME sous-énumération consécutive de la MÊME expression** (r28 : 2 sur 3 ; r29 : 3 sur 4)
  ⇒ énumération réécrite avec les rôles, les sites et la voie de réouverture.
- COMMENTAIRE : le 1ᵉʳ tronc `title:` gardait le nom d'avant l'éclatement (il annonçait la
  décision de son voisin) · la note `LBL-title-echo-wins` disait que `paneLabel` peint le title
  d'un `mark` — un `mark` est TOUJOURS overlay, l'erreur r21 que le fichier documente avoir
  rectifiée deux fois · **RLM → RLO** (U+202E est un OVERRIDE, U+200F la MARQUE : le contresens
  s'était propagé du r26 au r29 dans les textes neufs).

**Les 8 mutants NEUFS (catalogue 1 051), un par jambe porteuse :**
- `LBL-fill-voice` · `LBL-repeat-flat` · `LBL-voix-ordre` — la table des voix a QUATRE bras et
  TROIS décisions de parcours ; `fill`, la RÉCURSION et l'ordre PRÉFIXE n'avaient AUCUN gardien.
  Les deux premières rendent `null` ⇒ **l'ID MACHINE en légende** (le bug r18/r20 rejoué sur le
  sink que le r20 avait ajouté sans mutant). La troisième garde la propriété dont le CODE dit
  lui-même « ce qui la garde, ce n'est pas une ligne de tri, c'est la jambe de test *un repeat
  AVANT un plot top-level* » — transfert de garde jamais inscrit au catalogue depuis le retrait
  du `plots.sort` au r22.
- `LBL-a11y-remplace` · `LBL-warn-cotrace` — les correctifs **r25** (« le suffixe s'AJOUTE, ne
  remplace pas : sinon le lecteur d'écran perd le nom de l'unité ») et **r26** (« co-tracées »
  faux sur la source ⊤) étaient SANS GARDIEN. La surface a11y n'avait jamais été auditée jambe
  par jambe.
- `LBL-title-blank` — 4ᵉ site de vacuité sur l'axe NET-vs-BRUT (les trois autres ont leur mutant
  depuis les r22/r24/r29 ; celui-ci n'avait qu'un mutant TOTAL mourant sur l'orthographe VIDE).
- `T7PSL-live-champ-plein` (le contrat « champ live ABSENT = replayable », hors volet def.label —
  dit pour ce qu'il est) · `LBL-fold-nowsp` (le PLI des blancs : la redondance texteNet+safeLabel
  masque la SUBSTITUTION, pas la RÉPÉTITION).

**⚠ RESTE OUVERT, DIT** : B-BASSE-6 (la classe « une note promet une jambe jamais évaluée »,
6ᵉ occurrence) est purgée à MOITIÉ — les jambes concernées ont désormais leurs mutants dédiés,
ce qui ferme le trou de SURVEILLANCE, mais deux tests cumulés (`:181` mark/fill, `:518` repeat)
ne sont pas éclatés : leurs jambes restent INOBSERVABLES sous les mutants voisins. À faire au
r31, avec la réécriture des notes restantes.

**Union sur l'état FINAL, rebasé tronc `3c249a323`** : check 15 320 / 15 287 pass / 0 fail · flux sériel 3 139 / 3 133 / 0 ·
**catalogue ENTIER `--jobs=8 --no-cache` 1 051 = 1 040 tués / 11 survivants TOUS documentés / 0 invalide / 0 erreur, adéquation 100,0 %** · LBL 54 = 52 tués / 2 documentés (run dédié sur copie ; les 7 neufs du cluster tués chacun sur SA jambe, + T7PSL-live-champ-plein vérifié isolément) · gpu-oracle 104 ·
e2e flux-scene 4/4 · contraste **46/46** (`scratchpad/R30-contrast.log`) · anchors +
occ ×2 + post-mutate propres.

### Round 29 (2026-07-27) — **DIRTY (les DEUX jambes) — 4 COMPORTEMENT + 5 COMMENTAIRE, entièrement purgé. La courbe baisse (6+4 aux r27/r28), et TROIS des quatre défauts sont des jambes ORPHELINES : la suite voit la régression, le catalogue non.**

Verdicts `scratchpad/LBL-review-r29-{A,B}.md` ; purge = `fix(flux-lbl): round 29 …`.

**REVUE A (livrable) — UN SEUL comportement, et c'est encore un TEXTE de la purge précédente :**
- Le commentaire r28 énumérait **DEUX** `safeLabel` dans `estEcho` et déclarait la classe entière
  retirable « sans mutant dédié ». Le prédicat en porte **TROIS**, et le troisième
  (`safeLabel(voixEntiere)`) est **PORTEUR** : il aligne l'ÉCHAPPEMENT des deux comparés —
  safeLabel DÉTEND (un RLM de commentaire devient `\uXXXX` ×6), donc sans lui la gauche est
  échappée, la droite brute, et le bégaiement « élidé… · entier » revient sur du source
  ORDINAIRE, zéro `opts.label`. **Aucun des 3 135 tests ne rougissait.** ⇒ énumération corrigée
  (① ② ceintures mesurées inertes, ③ porteur), mutant `LBL-echo-detente` + sa jambe. C'est
  l'« échantillon au lieu d'énumération » — la faute que la JSDoc voisine grave — commise sur
  l'audit d'une expression de trois termes.
- COMMENTAIRE ×3 : notes de `LBL-stmt-voice` (la jambe promise est VERTE sous ce mutant : le r28
  a éclaté le test pour la rendre observable, sans re-mesurer la promesse — elle est passée
  d'invérifiable à mesurément fausse) · `T7PSL-register-empty` (« LUI SEUL » exact au r25, dérivé
  depuis) · `LBL-stmtvoice-drop` ≡ `LBL-live-voice` (équivalence sémantique : `stmtVoice` n'a
  qu'UN lecteur — DÉCLARÉE, les deux sondent les deux moitiés de la décision r28).

**REVUE B (harnais) — 3 COMPORTEMENT + 2 COMMENTAIRE, chaque jambe orpheline prouvée PORTEUSE par
une régression NATURELLE forgée** (le catalogue restait à 100 % sans elles ⇒ supprimables en
silence) :
- **« Le title est la voix de la LÉGENDE aussi »** : `LBL-title-clobber`, qui la revendiquait,
  meurt 14 lignes plus bas sur la normalisation TAB — sa fixture est un `mark` LIBELLÉ, donc
  `loneAlias ≠ null` désamorce la clause post-boucle. La certification r28 (§ SAIN) avait été
  faite à la granularité du NOM DE TEST et présentée comme faite à la jambe. ⇒
  `LBL-title-echo-wins` (l'inversion `??` : l'écho passe avant le title).
- **Le critère de vacuité NET de la VOIX** n'avait aucun mutant sur l'axe NET-vs-BRUT —
  l'orthographe-pour-classe corrigée sur les TROIS autres sites de vacuité (hoteLbl r24, titreNet
  r22, stmtLbl r22-r23). ⇒ `LBL-empty-blank`.
- **Gate** : l'entrée de contraste du glob RACINE meurt sur le témoin de racine saine (retirer
  `'*.ts'` sort aussi le fichier du volet ⇒ les invariants d'ancre tirent d'abord) — la fixture
  dédiée n'était atteinte par personne. ⇒ entrée « `'*.ts'` RESSERRÉ en `'src/*.ts'` », qui est
  l'orthographe que la purge r25 avait ôtée comme doublon mort (le rangement le plus naturel).
- COMMENTAIRE ×2 : QUATRE notes promettaient des jambes jamais évaluées (la classe pour la
  **5ᵉ** fois) ⇒ tests éclatés · la note `LBL-stmt-voice` (doublon de A).

**Tests ÉCLATÉS** : le test `title:` en TROIS (jamais écrasé · vide/blanc ≡ absent · valeur
nette) ; le test « vide ≡ absent » en DEUX (VIDE · le critère est NET sur BLANC/TAB/NBSP) — ce
qui rend les jambes de `LBL-empty-blank` observables. La doctrine « une assertion par fixture »
(r18) était écrite deux lignes sous le test title, et appliquée à la seule voie hôte.

**Mesure d'ensemble de la revue B (dite, non comptée)** : le volet compte **123 jambes de
propriété pour 49 points de mort, 27 tests cumulés, 74 jambes sans aucun point de mort** — la
surveillance du catalogue est partielle PAR CONSTRUCTION. Beaucoup de ces jambes sont des
témoins (leur valeur est de ne pas bouger) ; seules les trois ci-dessus ont une régression
naturelle qui ne tue qu'elles.

**Union sur l'état FINAL, rebasé tronc `5729719dc`** : check 15 318 / 15 285 pass / 0 fail · flux sériel 3 139 / 3 133 / 0 ·
**catalogue ENTIER `--jobs=8 --no-cache` 1 043 = 1 032 tués / 11 survivants TOUS documentés / 0 invalide / 0 erreur, adéquation 100,0 %** · LBL 47 = 45 tués / 2 documentés (run dédié `--no-cache` sur copie ; les 3 neufs tués chacun sur SA jambe : fail 1/1/2) · gpu-oracle 104 ·
e2e flux-scene 4/4 · contraste **46/46** (`scratchpad/R29-contrast.log`) · anchors + occ ×2 +
post-mutate propres.

### Round 28 (2026-07-27) — **DIRTY (les DEUX jambes) — 6 COMPORTEMENT + 4 COMMENTAIRE, entièrement purgé. Le lecteur NEUF du r27 contournait la ceinture : un U+202E des trous d'interpolation atteignait la légende. Et l'écart de dérivation du gate est VIDÉ de ses six familles.**

Verdicts `scratchpad/LBL-review-r28-{A,B}.md` ; purge = `fix(flux-lbl): round 28 …`.

**REVUE A (livrable/véracité) — 2 COMPORTEMENT + 2 COMMENTAIRE :**
- **RÉGRESSION r27 : `libelleAuSpan` contournait `safeLabel`.** Le `texte` d'un Interp recoud la
  **TRANCHE DE SOURCE des trous**, que le crible ne voit JAMAIS (AST seul) : un U+202E écrit
  dans un commentaire de bloc **d'un trou** voyageait BRUT jusqu'à `def.label` composé ET
  `liveSeries` — et `escapeHtml` du puits ne couvre pas la classe invisible (les deux moitiés
  sont complémentaires, la JSDoc le dit). Source ORDINAIRE, zéro `opts.label` requis. ⇒ la voie
  table porte **SA ceinture À SA SOURCE** : `stmtLbl` est SÛR par construction (String criblé au
  compile OU table ceinturée), l'asymétrie d'émission disparaît ; JSDoc de `safeLabel` : la
  QUATRIÈME voie de texte source nommée. Mutant `LBL-interp-belt`.
- **La table était reconstruite à CHAQUE `register`** (compile + register = 2 parses, hôte
  compris, sans qu'aucun sink live l'exige) — et les TROIS textes qui chiffraient ce coût
  disaient l'inverse du mesuré. ⇒ la voix résolue voyage par **`fluxMeta.stmtVoice`** (pas un
  champ redondant : la voix d'un Interp n'est pas dans `dag.sinks`) ; `liveSeries` lit LA
  VALEUR, le register ne parse plus RIEN. Mutant `LBL-stmtvoice-drop` ; `LBL-live-interp`
  SUPPRIMÉ (sa décision n'existe plus).
- COMMENTAIRE ×2 : « échapper bornerait et tronquerait un label légitime » — réfuté par la
  branche voisine (safeLabel ne borne ni ne tronque, sa JSDoc le dit) · deux renvois « comme la
  clause post-boucle » visaient le bras supprimé par le commit qui les écrivait.

**REVUE B (gate/harnais) — 4 COMPORTEMENT + 2 COMMENTAIRE. Mission n°1 : les SIX familles de
l'écart sont VIDÉES** (50 décisions sondées : 33 surveillées, 17 aveugles dont **2 porteuses**,
**15 bénignes DITES en clair** au verdict — et les atomes de traversée sondés 6/6 surveillés) :
- **La sonde gpu r27 ne tuait QU'UNE moitié** du périmètre : retirer le témoin de la moitié
  DÉRIVÉE (build-scripts) ne faisait rougir aucun test — la simplification d'une ligne remettait
  le gate dans l'état que le r27 venait de payer. ⇒ 2ᵉ sonde (glob des builders typoté).
- **La borne `f === FICHIER` de l'ancre CLÉ — l'ÉTALON de parité invoqué par le r27 — était
  elle-même AVEUGLE** : la retirer rendait VERT le déménagement de la couture clé. ⇒ fixture
  symétrique + entrée de contraste. (La preuve de parité du r27 reposait sur une décision que
  rien ne tenait.)
- **La jambe « bords rognés au panneau » n'avait AUCUN gardien** (mesuré sur les 61 mutants de sa
  suite ; une régression naturelle forgée n'y meurt QUE là) et vivait en queue d'un test cumulé
  ⇒ SON test ; son gardien est désormais la normalisation du compile via `stmtVoice`.
- **Le `\s*` de la règle ⓐ** était aveugle : `data-inst-key ="…"` est de la syntaxe d'attribut
  pour le tokenizer HTML (mesuré parse5) et redevenait une simple MENTION ⇒ fixture + entrée.
- COMMENTAIRE ×2 : les notes de `LBL-stmt-voice` et `LBL-live-voice` annonçaient une 2ᵉ jambe
  jamais évaluée (queue de test cumulé — la classe que le r27 venait de payer sur son voisin) ⇒
  test « vide ≡ absent » éclaté, notes réécrites · le renvoi « comme la post-boucle » (doublon
  de A).

**Les ceintures d'écho (`estEcho` interne + émission per-def) sont DOCUMENTÉES inertes-mesurées**
(revue B) : `stmtLbl` est sûr par construction, leur retrait laisse la suite verte. Gardées en
défense en profondeur, **sans mutant dédié** — patron nowsp/crlf : un mutant à site dominé est
le survivant-surprise du prochain refactor.

**Union sur l'état FINAL, rebasé tronc `bee467255`** (le tronc a encore bougé sur
`check-gpu-display-fence` — 3ᵉ fois en deux rounds — rebase 0-conflit) : check 15 311 / 15 278 pass / 0 fail · flux
sériel 3 135 / 3 129 / 0 · **catalogue ENTIER `--jobs=8 --no-cache` 1 040 = 1 029 tués / 11 survivants TOUS documentés / 0 invalide / 0 erreur, adéquation 100,0 %** · LBL 44 = 42 tués / 2 documentés (run dédié `--no-cache` sur copie ; les 2 neufs tués sur leurs jambes) ·
gpu-oracle 104 · e2e flux-scene 4/4 · contraste **45/45**
(`scratchpad/R28-contrast.log`) · anchors + occ ×2 + post-mutate propres.

### Round 27 (2026-07-27) — **DIRTY (les DEUX jambes), entièrement purgé — l'écho per-def rejoue la doctrine r25 par LE prédicat partagé, le libellé INTERPOLÉ parle dans les TROIS lecteurs, et le catalogue attrape la domination du refactor LE JOUR MÊME. Premier round jugé sous le critère à deux portes : 6 COMPORTEMENT + 4 COMMENTAIRE.**

Verdicts `scratchpad/LBL-review-r27-{A,B}.md` ; purge = `fix(flux-lbl): round 27 …` (le SHA :
`git log`).

**REVUE A (livrable/véracité) — 2 COMPORTEMENT + 3 COMMENTAIRE :**
- **La clause per-def r26 jugeait sur l'ÉLIDÉ** : dès 49 unités, « élidé… · entier » (98 unités
  mesurées) pendant que pane/description n'affichaient que l'élision — la doctrine r25
  (« ENTIER-à-ENTIER, JAMAIS sur des élisions ») violée par le correctif r26 lui-même, à 120
  lignes du commentaire qui la grave. ⇒ **`estEcho`, LE prédicat partagé** (per-def +
  post-boucle), émission = le libellé EXPLICITE ENTIER (safeLabel) ; mutant neuf
  `LBL-multidef-elide` (la forme r26 exacte, tuée par la jambe 49 seule).
- **L'orthographe INTERPOLÉE du libellé rendait le jeton machine** (« v {close} u · mark 0 »
  quand le String rendait nu) : `sink.label` (dag.ts stmtLabel) est String-seul — et il sert
  aussi alert/assert, donc PAS touché. ⇒ **LA table des voix** (`tableDesVoix` extraite de
  firstPlotVoix + `libelleAuSpan` + `premiereVoix`), lue par les TROIS lecteurs (stmtLbl
  per-def, liveSeries, voix dérivée) — la classe fermée là où elle vit ; mutants
  `LBL-interp-stmtlbl` / `LBL-interp-hote` / `LBL-live-interp`.
- COMMENTAIRE ×3 : les deux troncs r26 gardaient leurs NOMS cumulés (renommés sur ce qu'ils
  prouvent) · le WarnUnits prescrivait « convertir via toUnit », INAPPLICABLE sur les deux
  sources A9 (toUnit convertit une MESURE A14, refus mesuré) — le warning dit désormais MOT
  POUR MOT ce que dit la description · l'en-tête de la note crlf disait encore « TRIPLE » quand
  son corps corrigé r26 disait DOUBLE (la classe « corriger un compte en en laissant un
  autre », mesurée sur sa propre correction).

**REVUE B (gate/harnais) — 4 COMPORTEMENT + 1 COMMENTAIRE. Mission n°1 : l'écart de la
dérivation re-fait et SONDÉ** (194 décisions à granularité fine, 92 couvertes, 32 sondées :
23 surveillées, 9 aveugles dont 4 porteuses ; 5 sondées-bénignes DITES ; 70 non sondées,
classées — l'écart n'est PAS vide, la dette d'outillage reste ouverte) :
- **Les DEUX boucles de la règle ② étaient aveugles ET porteuses** (« tous les attributs d'une
  racine » · « toutes les interpolations d'un attribut ») — neutralisées « première seule »,
  rien ne rougissait, quand la boucle jumelle de la règle ① avait sa fixture depuis le r20.
  Naturalité mesurée avec l'algorithme du gate : les racines multi-style et les attributs
  multi-interpolations existent dans src/. ⇒ 2 fixtures (1ᵉʳ site SAIN, la faute au 2ᵉ — seule
  la CONTINUATION de la boucle l'atteint) + 2 entrées de contraste.
- **L'ancre STYLE se satisfaisait depuis N'IMPORTE quel fichier** : la couture style pouvait
  DÉMÉNAGER avec son marqueur (valeur NUE comprise) en laissant le gate vert — l'événement
  exact que l'échec fermé existe pour attraper, et le déménagement n'est pas spéculatif (la
  note crlf en documente trois). ⇒ borne `f === FICHIER` (parité avec l'ancre CLÉ) + fixture
  déménagement + entrée de contraste.
- **La classe « périmètre mort ⇒ vert » n'était PAS close** : un 4ᵉ `*-fence`
  (check-gpu-display-fence, « mirrors the sibling fences ») passait vert neutralisé ET portait
  le dernier doublon `**` vivant du dépôt (mesuré MORT — la déclaration r25 « plus aucun ** ;
  pas de 4ᵉ gate » était fausse, inventaire 8 sites vs 9 réels). ⇒ échec fermé (porte marquée
  vue) + sonde + doublon retiré. **Les 5 gates NON-fence encore ouverts (purity, layers,
  timing, det-math, codex-drift) : DIFFÉRÉ OWNER — hors volet, § « Signalé à l'owner ».**
- **La branche identifiant-NU d'argDomSur** était aveugle et discriminante (sa jumelle
  accès-propriété témoignée r26) ⇒ témoin « appel nu d'une API listée » au positif + entrée.
- COMMENTAIRE : la note de `LBL-multidef-echo` annonçait deux jambes rouges — la seconde vivait
  en QUEUE du test cumulé, jamais évaluée (la doctrine que le même commit venait de re-payer
  sur le test d'écho) ⇒ le multi-def ÉCLATÉ, chaque jambe dans SON test.

**Le catalogue a attrapé la purge LE JOUR MÊME (4ᵉ fois : nowsp r24, crlf r25, et maintenant
lone-echo r27)** : `LBL-lone-echo` SURVIVED sur expect=killed — le prédicat partagé rendait la
branche d'écho post-boucle DOMINÉE (loneAlias EST le stmtLbl du lone def). **SUPPRIMÉE comme
code mort** (plutôt que documentée-équivalente) ; ne reste que la ré-écriture NUE du lone def
sans libellé, en one-liner. 7 mutants re-ciblés (echo-collision/echo-r24 visent désormais le
CORPS d'estEcho : la régression mord les deux clauses d'un coup).

**Union sur l'état FINAL, rebasé tronc `eff62d9b5` — le tronc a bougé DEUX fois pendant le round, dont le lot ⑥ sur check-gpu-display-fence MÊME (doublon `**` retiré par le tronc, périmètre DÉRIVÉ des build-scripts) : l'échec fermé r27 est re-écrit en DEUX témoins, un par moitié de périmètre (chart-boot · flux-demos), un compte de portes ne suffisant plus** : check 15 294 / 15 261 pass / 0 fail · flux sériel 3 131 / 3 125 / 0 · **catalogue
ENTIER `--jobs=8 --no-cache` 1 039 = 1 028 tués / 11 survivants TOUS documentés / 0 invalide / 0 erreur, adéquation 100,0 %** · LBL 43 = 41 tués / 2 documentés (run dédié `--no-cache` sur copie : les 4 neufs tués chacun sur SA jambe) · gpu-oracle 104 · e2e
flux-scene 4/4 · contraste **43/43** (`scratchpad/R27-contrast.log`) · anchors +
occ ×2 + post-mutate propres.

### Round 26 (2026-07-26) — **DIRTY (les DEUX jambes), entièrement purgé — la revue B a CONSTRUIT la dérivation AST des décisions du gate ; les gates FRÈRES gagnent leur échec fermé, SONDÉ.**

Verdicts `scratchpad/LBL-review-r26-{A,B}.md` ; purge = le commit `fix(flux-lbl): round 26 …`
(le SHA : `git log`). ⚠ La purge a été COUPÉE EN DEUX par un arrêt owner (compact de session) :
reprise via `scratchpad/HANDOFF-COMPACT-r26.md`, terminée le soir même — les deux moitiés sont
dans LE MÊME commit.

**REVUE A (livrable/véracité) :**
- **La forme r24 exacte de l'écho n'avait AUCUN gardien** : la jambe « collision de
  production » était SUPPRIMABLE avec catalogue à 100 % (echo-collision meurt sur la jambe r23,
  jamais la r25). ⇒ mutant NEUF `LBL-echo-r24` (tué par cette jambe SEULE, mesuré) et le test
  d'écho ÉCLATÉ EN TROIS — en queue d'un test cumulé, une jambe n'est JAMAIS évaluée quand une
  antérieure meurt d'abord (la doctrine r18 « une assertion par fixture », re-payée côté tests).
- **Le bégaiement multi-def était ROUVERT** : r21 l'avait fermé pour le def UNIQUE seulement —
  `mark "hausse"` + `plot ema` rendait « hausse · hausse » sur le premier def (pré-existant
  r21→r25, aucun test multi-def). ⇒ suppression d'écho PAR-DEF
  (`stmtLbl === texteNet(label) ⇒ forme nue`), mutant `LBL-multidef-echo`, résidu DÉCLARÉ :
  deux sinks au même libellé rendent deux lignes identiques (choix d'auteur).
- **`[WarnUnits]` mentait sur la source ⊤** (« co-tracées » pour UNE colonne) — la même
  orthographe que la description corrigée au r25, restée à 120 lignes de distance. ⇒ libellé
  accordé (« unités d'axe mixtes ou indéterminées »), test a11y éclaté en trois.

**REVUE B (gate/harnais) — le round de la DÉRIVATION :**
- Au lieu de relire la liste du contraste, la revue a **DÉRIVÉ les décisions du gate par AST**
  (96 décisions) et sondé l'écart : **6 décisions AVEUGLES, dont 3 PORTEUSES** prouvées par
  contournement 2×2 (casse de la règle ② `STYLE=` · `.trim()` du nom nu — l'idiome
  `const A = ' data-inst-key'` + gabarit collé passait — · argDomSur non discriminé). ⇒ 6
  entrées + fixtures ; témoins d'argDomSur dans les DEUX sens (setAttribute, nom NU en argument
  de `querySelector`) ; le compte d'attributs `style` de la sortie contraint par la propriété
  « une interpolation vit dans un attribut ». Le REMPLACEMENT de la liste à la main par la
  dérivation = dette d'outillage actée ; la mission n°1 du round 27-B est de VIDER l'écart par
  sondage.
- **Les gates FRÈRES passaient VERTS avec un périmètre entièrement neutralisé** (« 0 setter » /
  « 0 orphans » exit 0 — le compte affiché par tsc-coverage est la taille des programmes tsc,
  INVARIANTE sous tout pathspec). ⇒ échec fermé (invariant d'ancre `fence:mini-svg-candles` /
  témoin `src/flux/lang/infer.ts`) **ET la sonde qui le surveille** : un test PAR gate frère,
  copie à pathspec-TYPO ⇒ rougit et NOMME le périmètre mort, copie intacte ⇒ témoin vert (« un
  correctif que rien ne surveille est une intention », r18 — appliqué cette fois AVANT la revue
  suivante, pas après).
- Notes re-mesurées : la redondance crlf est **DOUBLE, pas triple** (le chemin d'écho normalise
  la COMPARAISON, pas ce qui atteint def.label — paires nommées dans la note) ; la classe
  latente des mutants de lecteurs consignée près de `texteNet` (ils basculeront ENSEMBLE au
  prochain refactor amont) ; référents de comptes remplacés par « le log d'un run `--no-cache`
  fait foi ».

**Union sur l'état FINAL, rebasé tronc `f9b5e8b72`** (le tronc avait avancé pendant l'arrêt —
convergences p7-xwindow/flux-conformance/dp5-catalog, zéro recouvrement avec nos fichiers) :
check 15 268 / 15 235 pass / 0 fail · flux sériel 3 124 / 3 118 / 0 · **catalogue ENTIER
`--jobs=8 --no-cache` 1 035 = 1 024 tués / 11 survivants TOUS documentés / 0 invalide / 0
erreur, adéquation 100,0 %** · gpu-oracle 104 · e2e flux-scene 4/4 · contraste **39/39**
(`scratchpad/R26-contrast-final.log`) · anchors + occ ×2 + post-mutate propres.

### Round 25 (2026-07-26) — **DIRTY (les DEUX jambes), entièrement purgé — la clause d'écho atteint sa FORME CLOSE (entier-à-entier), la classe pathspec purgée dans les 3 gates.**

11 trouvailles (6 A + 6 B, 1 recouvrement) ; verdicts `scratchpad/LBL-review-r25-{A,B}.md` ;
purge = `fix(flux-lbl): round 25 (2 jambes)`.

**REVUE A :** MOY la garde r24 « droite ≤ 48 » était INERTE en production (la voix dérivée est
≤ 48 PAR CONSTRUCTION) — l'écho comparait TOUJOURS deux élisions, la collision vivait SANS
`opts.label` (voix venue d'un AUTRE statement : `color bars` filtré + `mark`), et elle était
PRÉ-r23 à l'octet (généalogie r24 fausse ; la voie hôte r24 est MORTE en production). ⇒
**`firstPlotVoix`** : la voix ENTIÈRE exposée à part, écho = égalité EXACTE ou égalité à la voix
ENTIÈRE — plus AUCUNE branche ne compare des élisions ; jambe collision-de-production + témoin ;
`LBL-echo-collision` re-ciblé. · MOY « co-tracées incompatibles » FAUX sur la 2ᵉ source
d'unitMixed (⊤-composante A9 : UNE colonne) et le remplacement EFFAÇAIT une a11y vraie ⇒ la
phrase s'AJOUTE (patron paneLabel) ; mutant `LBL-mixed-a11y` (la décision n'en avait aucun). ·
BASSES : promesse « single-source » du pack rectifiée (JCS interdit d'en changer la sortie) ;
« fail=3 » srclabel-raw supprimé (2 mesuré) ; le 4ᵉ bras de nowsp réécrit ; 3 textes r24
rectifiés.

**REVUE B :** MOY la purge pathspec r24 = ORTHOGRAPHE, pas classe — 4 doublons morts restants
(`src/*.ts`/`codex/*.ts` du gate, subsumés par `'*.ts'` qui traverse ; `src/**/*.ts` de
svg-series-fence ; `src/**/*.ts`+`codex/*.ts` de tsc-coverage) ⇒ tous retirés, périmètres
identiques à l'octet ; règle gravée : jamais retirer `src/*.X` en gardant `src/**/*.X`. · MOY
`src/*.js` était le SEUL glob VIVANT sans surveillance (porteur de flux-parser.js — 709→707,
silencieux) ⇒ fixture js + codex/*.mjs + entrées ⇒ contraste **33/33**. · MOY la preuve du
re-classement nowsp était FAUSSE sur le bras porteur (sonde : `opts.id` ATTEINT par safeLabel ;
l'invariant réel : fpl null ⇒ ZÉRO def, label MORT — alert/assert compilent) ⇒ réécrite. ·
BASSES : test 3-décisions ÉCLATÉ (une-assertion-par-fixture — la jambe bords était
inobservable) ; exemption JSX précisée (la SYNTAXE est exemptée, pas la classe — spread/clé
calculée retombent sous ⓑ) ; note host-blank rectifiée.

### Round 24 (2026-07-26) — **DIRTY (les DEUX jambes), entièrement purgé — la convergence se CONFIRME : une seule régression de code, le reste = notes/chiffres/surveillance.**

12 trouvailles (7 A + 8 B, recouvrements) ; verdicts `scratchpad/LBL-review-r24-{A,B}.md` ; purge
= `fix(flux-lbl): round 24 (2 jambes)`.

**REVUE A — 1 MOY (code), 6 BASSES (textes/chiffres), 2 obs :**
- **MOY l'écho r23 était une égalité AVEC PERTE** : comparer deux ÉLISIONS égalisait deux textes
  d'auteur DISTINCTS partageant leur préfixe net de 45 caractères — la clause tirait et le label
  de l'HÔTE disparaissait de la légende (paneLabel/a11y l'affichaient : surfaces divergentes).
  Régression r23 ; témoin décisif (1 caractère différent avant l'index 45 ⇒ compose). ⇒
  comparaison sur TEXTES NETS, ré-élision du seul côté déjà élidé par construction ; jambe
  paire-distincte + témoin ; **mutant `LBL-echo-collision`** (la FORME de la comparaison a
  désormais son mutant — `lone-echo` ne mesurait que la suppression).
- BASSES : valeur hôte nette (`texteNet(opts.label)` — les QUATRE lecteurs alignés) · « safeLabel
  la borne » rectifié · l'exception LONGUEUR du « toujours vrai » écrite · « 0/707 » ⇒ 709 (le
  dénominateur SUIT L'ARBRE) · la série 9/11/12 de split-toolarge décalée d'UN round ⇒ toute
  série chiffrée supprimée · unités MIXTES : la description a11y contredisait le pane (« mesure
  en km » sur un axe déclaré sans symbole) ⇒ même décision que le pane, jambe + témoin.
- OBS déclarées : `derivePackPresentation` lit BRUT (byte-identité JCS, aucun consommateur
  d'affichage — l'alias VIDE rend `""` en neutral, dit) ; opts.label non-string jette (frontière
  typée, consigné).

**REVUE B — 5 MED (outillage), 3 LOW :**
- **MED le self-test AFFIRMAIT « catalogue balayé » sans l'avoir fait** (son CWD naturel
  scratchpad/ tombait dans la branche silencieuse — l'asymétrie r21⑤ reproduite une fonction
  plus loin) ⇒ échec FERMÉ hors racine (EXIT=2) + compte du RÉELLEMENT balayé.
- **MED l'entrée PÉRIMÈTRE du contraste n'était PAS discriminante** (bloc ⇒ « surveillée » dès
  qu'UN morceau ; la fixture .tsx passait par `--files` qui court-circuite le glob) ⇒ fixtures
  invariants PAR EXTENSION + entrées contraste par glob. **En le faisant, découverte : `*` de
  pathspec git TRAVERSE les séparateurs — les doublons `src/**/*.X` étaient MORTS depuis
  toujours** (les neutraliser était inerte) ⇒ retirés, périmètre re-mesuré IDENTIQUE (709).
- MED×3 notes re-mesurées (split-toolarge 12⇒13 le jour même — 4ᵉ révision manuelle, plus AUCUN
  chiffre ; T7PSL « jambe preview » inexistante ; srclabel-raw « mode éteint » FAUX — vivant par
  la voie commentaire de BLOC, 3 jambes).
- LOW : exemption ATTRIBUT JSX déclarée + contrôle positif ; résidu re-tranché (« toute VALEUR
  non littérale dans la SYNTAXE d'attribut ») ; ScriptKind.JS inerte + continue consignés.

### Round 23 (2026-07-26) — **DIRTY (les DEUX jambes), entièrement purgé — et le PREMIER signal de convergence MESURÉ.**

11 trouvailles (5 A + 6 B), toutes purgées ; verdicts `scratchpad/LBL-review-r23-{A,B}.md` ; purge
= le commit `fix(flux-lbl): round 23 (2 jambes)`. **Le signal** : la revue B a neutralisé une à
une les 7 décisions du LIVRABLE r22 sans mutant dédié — les 8 (avec témoin) rougissent TOUTES.
« Le livrable est couvert ; la saleté est dans l'outillage. »

**REVUE A (livrable) — 2 MED, 2 LOW, 1 LOW-textes :**
- **MED la détection d'écho r22 était ASYMÉTRIQUE** (`voixAffichee` appliqué à GAUCHE seulement) :
  l'écho ROUVRAIT sur la voie `opts.label` — bords, 49+ (« élidé · entier ») — solde −4/+2
  mesuré par matrice PRE/POST. ⇒ les DEUX côtés passent par `voixAffichee` ; matrice 8 sous-cas
  en jambe ; `LBL-lone-echo` re-ciblé (2ᵉ fois).
- **MED le TROISIÈME lecteur de `sink.label`** (noms liveSeries du panneau) était resté BRUT :
  `"\t"` ⇒ « séries live : <TAB échappé> » au panneau, `" "` ⇒ nom BLANC (le test :118 affirmait
  le contraire), et le commentaire « aligné sur :551 » avait un numéro faux depuis toujours.
- **LOW title : la VALEUR restait brute** (r22 ne partageait que le critère de vide — TAB/bords
  voyageaient vers label/paneLabel/a11y, seule orthographe non normalisée). **LOW opts.label :
  `''` ≡ absent mais `' '`/TAB/NBSP ≢ absent** ⇒ ligne de légende BLANCHE (pré-existant,
  contredisait « partout »). **LOW 4 textes r22 faux** (dont « loneAlias déjà en voix
  d'affichage » — celui qui MASQUAIT la trouvaille MED).
- **⇒ LA PURGE STRUCTURELLE** : `texteNet`, LA dérivation unique du « sans contenu ≡ absent »
  (+ normalisation), routée par TOUS les lecteurs — libellé de statement, title (valeur nette),
  voie hôte, liveSeries, filtre de voix — sites énumérés par grep. La classe se fermait
  orthographe par orthographe depuis r21 parce que chaque site portait SA copie du prédicat.
  Mutants : `LBL-host-blank`, `LBL-live-voice` neufs ; `empty-title`/`lone-echo`/`crlf-label`/
  `stmt-voice`/`empty-voice`/`hostbelt-narrow`/`srclabel-raw` re-ciblés.
- SAIN prouvé : loneTitle toutes combinaisons + skip/barcolor structurels · contrat LONG
  47-200 entiers · byte-identité voixAffichee (86 sources) · citations truthiness exactes ·
  puits innerHTML e2e hostile · crible courant · assert.throws témoin-appariés.

**REVUE B (garde-fou+harnais) — 2 MOY, 4 BASSES, 1 obs :**
- **MOY `.tsx` COMPTÉ mais ILLISIBLE** : le r22 l'avait ajouté au glob en le laissant parser en
  TS — un `.tsx` AVEC JSX (le contenu même de l'extension) passait VERT, émission pas même
  mentionnée — et le MÊME commit déclarait « ScriptKind : aucun contrôle discriminant connu » :
  l'élargissement CRÉAIT le discriminant. ⇒ ScriptKind TSX (`.tsx/.jsx`) + **échec fermé NON
  PARSABLE** (même famille qu'ILLISIBLE ; 0/707 diagnostics réels — gratuit) + fixtures.
- **MOY l'élargissement du périmètre (le correctif r22) n'était surveillé par RIEN** — la 21ᵉ
  décision hors liste, violant la doctrine du volet (« un correctif que rien ne surveille n'est
  pas un correctif, c'est une intention »). ⇒ fixtures invariants (émission `.mjs` de src/
  ROUGIT ; `.test.mjs` hors scan) + 3 entrées contraste ⇒ **23/23, 0 aveugle**.
- **BASSES** : `.cts`/`.jsx` ajoutés (le filtre du même commit épelait déjà `.cts`) · la note
  split-toolarge re-révisait son compte à la main (3→9→11→12 : le compte suit la SUITE, plus
  jamais promis) · « les 12 replace vides » étaient 13 le jour de l'écriture (le 13ᵉ créé par le
  même commit) ⇒ comptés par `--self-test` · `occ-check` durci (jumeau non porté des correctifs
  r21⑤/r22⑤B : arbre NOMMÉ, échecs fermés nommés).
- **OBS ⑦ ⇒ FAIT** : `--self-test` balaie désormais le CATALOGUE ENTIER (sain/muté reconstitué
  par mutant, ~50 ms : **0 faux négatif / 0 faux positif** — le prédicat r21 en avait 2) — la
  boucle qui aurait rendu l'angle mort additif visible le jour même.
- Écartés honnêtement : argDomSur-argument (mutation INERTE) · 2 décisions en direction PLUS
  STRICTE (aucun contrôle « doit rougir » ne peut les voir).
- 2 ancres cassées par le refactor r23 lui-même, attrapées par `lint:mutant-anchors` et
  re-ciblées (`T7PSL-register-empty`, `LBL-srclabel-raw`) — le gate a fait exactement son
  travail.

### Round 22 (2026-07-26) — **DIRTY (les DEUX jambes), entièrement purgé.**

Deux jambes Opus sur la tête poussée du r21, briefs pointés sur la purge r21 (jamais relue).
**14 trouvailles (5 A + 9 B, 1 recouvrement), toutes purgées** — le motif r21 au carré : les
trouvailles majeures visaient la purge r21 ELLE-MÊME, et deux d'entre elles étaient des textes
que le r21 venait d'écrire. Verdicts archivés `scratchpad/LBL-review-r22-{A,B}.md` ; purge = le
commit `fix(flux-lbl): round 22 (2 jambes)`.

**REVUE A (livrable) — 2 HIGH, 3 MED :**
- **HIGH la clause d'écho r21 ÉCRASAIT le `title:` authoré.** Pour un mark libellé,
  `label === loneAlias` est TOUJOURS vrai ⇒ la clause tirait systématiquement (légende
  « hausse », paneLabel « Signal … » : surfaces divergentes) — trois textes du fichier
  promettaient « jamais écrasé », et le seul test title passait un `opts.label` qui désamorçait
  la clause. ⇒ garde `loneTitle` À PART ; mutant `LBL-title-clobber` (fail=3).
- **HIGH `title: ""` ⇒ ID MACHINE en légende** — la classe « vide ≡ absent » rouverte sur
  l'orthographe VOISINE, masquée par TROIS citations fausses écrites au r21 (`base = def.label
  ?? inst.type` — le code réel est une TRUTHINESS, et la différence EST le bug). ⇒ displayTitle
  blanc = absent ; citations rectifiées ×3 ; mutant `LBL-empty-title`.
- **MED l'écho ne restait fermé que pour les libellés INVARIANTS par la normalisation** (deux
  espaces ou 49 caractères le rouvraient — « élidé · entier », pire qu'avant). ⇒ détection en
  VOIX D'AFFICHAGE (`voixAffichee` factorisée) ; la forme nue d'un écho = le label EXPLICITE
  ENTIER — le contrat « un label explicite long n'est JAMAIS tronqué » a d'abord fait rougir la
  première version du correctif (le harnais a fait son travail), la version finale le tient.
- **MED « vide ≡ absent » ne valait que dans firstPlotLabel** — un étage plus bas, `sink.label
  || 'mark 0'` recomposait le JETON MACHINE sur un def unique et un TAB voyageait BRUT. ⇒
  `stmtLbl` normalisé (sans troncature) en amont des trois lecteurs ; mutant `LBL-stmt-voice` ;
  jambes def.label byte-identiques à l'ABSENT.
- MED-5 ≡ B-HAUTE (post-mutate-check), voir revue B. SAIN prouvé : reconstruction Interp fidèle
  (26 formes + fuzz 117×3, 0 divergence) · le crible couvre les frags · `\s` couvre TOUS les Zs ·
  rectifications paneLabelSvg VRAIES (amenager.ts:108 n'est PAS un lecteur — autre espace de
  noms) · chiffres 32/120, 39, 42/37 reproduits · notes des mutants r21 exactes PAR CONTRASTE.

**REVUE B (garde-fou+harnais) — 1 HAUTE, 3 MOY, 5 BASSES :**
- **HAUTE `post-mutate-check` structurellement AVEUGLE aux mutants ADDITIFS** (`replace ⊃ find`
  ⇒ le find survit ⇒ jamais signalé) — 2/1029 dans la classe, dont `LBL-bypass-paren` AJOUTÉ
  PAR LE MÊME COMMIT r21 qui réécrivait le script, l'angle mort étant DÉJÀ écrit dans
  `flux-mutate.mjs` (qui n'en nommait qu'UN). Le mutant invisible = une 2ᵉ émission
  `data-inst-key` nue en production. ⇒ prédicat additif-conscient (signature = le REPLACE
  entier), `--self-test` 6/6, échec fermé NOMMÉ ; commentaire flux-mutate rectifié.
- **MOY le refus parent-PLUS — jumeau littéral du trou parenthèse — absent du contraste et
  AVEUGLE** : un ctor CONCATÉNÉ faisait rougir le gate sur un arbre SAIN (compté morceau +
  entier ; les fixtures ctor n'employaient que des gabarits — invisible par construction). La
  faiblesse « liste-pas-fichier » déclarée au r21 a produit son 2ᵉ exemplaire IMMÉDIAT, sur la
  ligne d'à côté. ⇒ fixture invariants + entrée contraste.
- **MOY le CONTENU d'`APPELS_SURS` sans contrôle** (l'élargir désarmait la règle ② — le seul
  tueur de `LBL-mafill-raw` — en silence ; le témoin « estSur toujours vrai » ne couvre que la
  neutralisation TOTALE). ⇒ fixture « appel NON listé rougit » + entrée contraste.
- **BASSE le glob excluait `.mjs`/`.cjs`/`.mts`/`.tsx`** en se déclarant « toute la source »
  (une émission dans un `.mjs` de `src/` était INVISIBLE ; 4 `.mjs` non-test au périmètre, 0
  porteur aujourd'hui). ⇒ périmètre élargi à **707 fichiers**, filtre `.test` étendu à
  `[mc]?[jt]s` (sans quoi les FIXTURES des `.test.mjs` entreraient au scan), ScriptKind
  `[mc]?js`. **BASSE** ScriptKind sans contrôle discriminant connu ⇒ DÉCLARÉ (0 JSX). **BASSE**
  la note de `LBL-bypass-paren` disait « la retirer le fait re-survivre » : FAUX (il reste
  KILLED par les contrôles de suite du r21 ; l'invisibilité au GATE, elle, est exacte — 2×3) —
  4ᵉ exemplaire note≠dégât, rectifiée. **BASSE** `LBL-split-toolarge` : 11 jambes rougissent
  (pas 3) + l'alias DOUBLÉ (« as z as z ») que la note taisait ⇒ rectifiée (mutant LARGE
  assumé). **BASSE** post-mutate-check hors catalogue ⇒ ENOENT nommé.
- SAIN prouvé : clause parenthèse — TOUS les coins (((x)), span, +, non-string, as/satisfies,
  virgule, flèche, return), les 3 refus = exactement les 3 parents qui INLINENT · coût : 2 M de
  nœuds, profondeur paren max 6, pas de quadratique · pré-filtre : sortie IDENTIQUE À L'OCTET ·
  contraste 18/18 reproduit · les 4 mutants r21 meurent pour la raison écrite · résidu : 8
  contournements naturels — 7 attrapés, 1 dans le résidu déclaré · 30/30 LBL reproduit.

Le motif du round, encore durci : **le correctif du correctif est le premier suspect** — et une
FAIBLESSE DÉCLARÉE n'est pas une faiblesse fermée (le 2ᵉ exemplaire liste-pas-fichier est arrivé
le round suivant, sur la ligne voisine).

### Round 21 (2026-07-26) — **DIRTY (les DEUX jambes), entièrement purgé.**

Les deux jambes ont ENFIN tourné (agents Opus, le 529 n'a pas récidivé). Avant lancement, les
briefs ont été RE-POINTÉS : la cible prioritaire n'était plus la purge r19 (déjà relue une fois)
mais les TROIS commits jamais relus par un agent (`7608723cd`, `a8766b8fb`, `990bc8104`) + le
tronc bougé sous `infer.ts` (3 commits flux-conformance). Et deux dettes soldées AVANT la revue :
`LBL-interp-delim` n'avait AUCUNE preuve de kill (ajouté en `990bc8104`, jamais mesuré — run
ciblé 27/27 sur la tête) ; le « 15 119 » de `R21-check.log` datait d'avant les merges de tronc
(re-mesuré : 15 163 — le piège exact du chiffre recopié). Verdicts complets archivés :
`scratchpad/LBL-review-r21-A.md` / `-B.md` ; purge = le commit `fix(flux-lbl): round 21
(2 jambes)`.

**REVUE A (livrable+véracité) — 2 HIGH, 2 MED, 3 LOW :**
- **HIGH** le correctif interp du r21 défaisait les DÉLIMITEURS mais pas les ÉCHAPPEMENTS A12 —
  un antislash authoré s'affichait DOUBLÉ, et le commentaire justifiant la tranche (« la valeur
  n'existe qu'à l'exécution ») était FAUX (l'AST porte les frags déséchappés). ⇒ la voix se
  RECONSTRUIT depuis l'AST (frags + source des trous) ; `LBL-interp-delim` re-ciblé sur la
  régression exacte (la jambe délimiteurs reste verte sous le mutant — seule la jambe
  échappements discrimine).
- **HIGH** un libellé VIDE/blanc (`""`, `" "`, TAB, NBSP) jetait la voix ⇒ « e2eprobe · mark 0 »
  en LÉGENDE. « Vide » n'était pas « absent » pour le `??` — l'orthographe-pour-classe une couche
  plus bas. ⇒ vide = absent, la CONDITION reprend ; mutant `LBL-empty-voice`, 4 jambes.
- **MED** la justification « `indicators-host.ts` PEINT via `paneLabelSvg` » était FAUSSE dans
  4 artefacts : ce chemin est gaté `mode === 'pane'`, un `mark` est TOUJOURS overlay PAR
  CONSTRUCTION — le consommateur réel est la LÉGENDE (`indicator-legend.ts:129`, aucun filtre de
  mode). Correctif r20 juste sur le fond, faux sur son mécanisme. ⇒ rectifiée partout.
- **MED** « 33 racines / 125 interpolations » irreproductible (~28 lectures croisées, 125 ne sort
  JAMAIS). ⇒ `scratchpad/remesure-racines.mjs` EST le prédicat : **32 racines /
  120 interpolations**, gravé dans le gate.
- **LOW** l'écho « hausse · hausse » d'un `mark` libellé seul (le r20 avait remplacé la moitié
  machine de « e2eprobe · hausse » par une répétition) ⇒ forme nue si `loneAlias === label`,
  mutant `LBL-lone-echo`, témoin « l'alias distinct compose toujours ». **LOW** le « 16 Mo »
  rectifié en en-tête au r20 survivait à `flux-mutate.mjs:190`. **LOW** « 36 sources du parc » :
  39 au recompte.
- SAIN prouvé : énumération des conteneurs DÉRIVÉE des voies d'entrée (`h.lowerStmt` a UN site
  d'appel, dans `case 'Repeat'`) · monotonie de `from` machine-vérifiée sur 46 programmes ·
  le crible TIENT sur l'`infer.ts` courant (R33-R35 ne touchent pas la scission des prédicats) ·
  la ceinture couvre le chemin neuf (U+202E dans un commentaire DANS une interpolation ⇒ échappé).

**REVUE B (garde-fou+harnais) — 1 HAUTE, 2 MED, 1 BASSE-MED, 1 BASSE :**
- **HAUTE** le gate était AVEUGLE à toute racine de chaîne ENTRE PARENTHÈSES : le refus
  parent-paren (anti double-compte) faisait qu'une chaîne parenthésée n'était racine POUR
  PERSONNE — une 2ᵉ émission `data-inst-key` parenthésée passait VERTE (pas même comptée comme
  mention), 4 formes manquées sur 18, et le mutant de preuve `LBL-bypass-paren` SURVIVAIT.
  Latent (1 093 racines parenthésées / 224 fichiers, 0 porteuse aujourd'hui) — la même latence
  que le gabarit imbriqué du r19. ⇒ une parenthèse dont le contenu se reconstitue EST une racine
  (une ligne) ; `((x))` compté UNE fois ; sortie du gate identique à l'octet ; `LBL-bypass-paren`
  au catalogue (KILLED) ; contrôle de suite au COMPTE EXACT qui discrimine les DEUX régressions
  couplées (clause retirée = invisible · refus retiré = comptée 2×).
- **MED** la SEULE décision du gate non surveillée par le contraste était CELLE du trou —
  « 16/16, aucune règle aveugle » était vrai DE SA LISTE, et neutraliser la décision manquante
  FERMAIT le contournement ①. ⇒ 2 entrées ajoutées, contraste re-mesuré **18/18 · 0 aveugle** ;
  la faiblesse « la liste, pas le fichier » est DÉCLARÉE dans l'en-tête du gate.
- **MED** la « sortie » écrite pour le résidu (élargir la sonde à `data-inst`) fermait UNE
  orthographe sur trois (2×2×2 mesuré) — et n'avait JAMAIS été écrite dans le code (seul le texte
  l'était). ⇒ LE PRÉ-FILTRE EST RETIRÉ : tout fichier est reconstitué (0,96 s au lieu de 0,27 s,
  sortie identique à l'octet, 0 faux positif) ; résidu re-déclaré : nom coupé par une VALEUR non
  littérale + le marqueur de sanction.
- **BASSE-MED** la note de `LBL-split-toolarge` décrivait un dégât INEXISTANT (le commentaire de
  FIN ne revient pas — trivia après `st.to`, mesuré) et taisait le réel (le MOT-CLÉ entre dans la
  voix ; 9 jambes rougissaient au lieu des 2 annoncées — ancre ÉMOUSSÉE, 3ᵉ exemplaire de la
  classe plots.sort/TemplateSpan). ⇒ note rectifiée + jambe « commentaire médian avant bloc de
  style » (le seul cas réel).
- **BASSE** `post-mutate-check.mjs` auditait le CWD en silence (depuis une copie mutée : « ✓ »
  qui se lisait comme un vert du dépôt). ⇒ l'arbre audité est NOMMÉ + échec fermé hors racine.
- SAIN prouvé : les DEUX handlers + SIGTERM nettoient (0 répertoire abandonné) · baselineComplete
  ⇒ ERROR + réserve d'adéquation + EXIT=1 · comptes inter-workers (worker amputé ⇒ EXIT=2) ·
  `porteUneMutation` sans divergence · `fullSuiteFiles` dérivée à jour (59/59 couverts) ·
  27/27 LBL avec cache = verdicts identiques au --no-cache (l'élagage ne fabrique pas de faux
  KILLED).

Le motif du round : **le correctif du correctif est le premier suspect** — les deux HIGH de la
jambe A visaient le correctif r21 lui-même et sa classe voisine ; la HAUTE de la jambe B était
la décision qui portait le trou de sa propre surveillance.

### Round 20 (2026-07-26) — DIRTY. **PARTIELLEMENT purgé — À REPRENDRE.**

Deux relecteurs, quinze trouvailles. **Traitées :**
- ✅ **La justification de la garde `TemplateSpan` était une MESURE FAUSSE.** Le commentaire du
  gate affirmait que la retirer faisait PLANTER le gate, et en concluait qu'elle n'avait pas besoin
  de contrôle. Les deux « mesures » tournaient dans une racine incomplète (l'une sans
  `node_modules`, l'autre sans `.git`) : le gate mourait d'une cause ÉTRANGÈRE. Racine complète :
  la retirer est **silencieuse** (code 0, sortie identique). ⇒ commentaire rectifié + contrôle
  ajouté ; contraste re-mesuré **16/16, aucune règle aveugle**.
- ✅ Les chiffres de clôture du round 19 (ci-dessus).

**TRAITÉES DEPUIS** (2ᵉ passe du round 20) :
- ✅ **Le repli « voix humaine » couvre désormais les QUATRE sinks d'analyse.** `mark` rend son
  LIBELLÉ s'il en a un (sa valeur, pas la tranche de source avec ses guillemets), sinon sa
  condition ; `fill` ses deux bornes ; `color bars` sa condition. Justification « scene-only »
  rectifiée aux deux endroits (code + test). Mutant neuf `LBL-sink-voice`. Mesuré :
  `mark close > open` ⇒ `"close > open"` au lieu de `"e2eprobe"`.
- ✅ **Le tri `plots.sort(...)` était un NO-OP** : RETIRÉ, et la raison DÉRIVÉE écrite à la place
  (parcours préfixe sur des statements en ordre source ⇒ `from` déjà croissant). Les trois textes
  qui le déclaraient porteur sont rectifiés. Ce qui garde la propriété est la jambe de test
  « un repeat AVANT un plot top-level », pas une ligne de tri.
- ✅ **`uncaughtException` et `unhandledRejection` nettoient les workers.** Prouvé par injection :
  une mort brutale laissait 427 Mo, elle laisse maintenant **0**. Les **1,5 Go** de résidus des
  rounds 18/19 ont été supprimés.
- ✅ **`baselineComplete` distingue le DÉPASSEMENT de « suite rouge »** : il rend `error` au lieu
  d'accuser une suite verte que la machine n'a pas eu le temps de finir.
- ✅ Trois ancres cassées par le refactor, re-ciblées (le gate `lint:mutant-anchors` les a
  attrapées, exactement comme prévu).

**TRAITÉES aussi (2ᵉ passe, commit « round 20, 2e passe ») :**
- ✅ La BOUCLE multi-occurrence du gate a son contrôle (deux émissions dans UNE racine).
- ✅ Le résidu du gate est RÉ-ATTRIBUÉ : ce n'est pas « la syntaxe vs le flot de données », c'est
  le pré-filtre par octets `raw.toLowerCase().includes(ATTR)`. La sortie n'est donc pas un chantier
  « trusted types » mais l'élargissement de la sonde à `data-inst`.
- ✅ Chiffres faux rectifiés par re-mesure : « ~16 Mo par worker » (réel **107 Mo**) · « ~109 » et
  « ~102 » interpolations (réel : **33 racines porteuses, 125 interpolations**).
- ✅ Un run avec un mutant en ERREUR n'affiche plus « adequacy 100 % » sans réserve.
- ✅ Trois ancres cassées par le refactor, re-ciblées (attrapées par `lint:mutant-anchors`).

**⇒ LE ROUND 20 EST ENTIÈREMENT PURGÉ.** Reste `check-mutant-anchors` qui compte les occurrences
CHEVAUCHANTES là où `applyMutant` compte non-chevauchant : strictement plus strict (fail-closed),
0 divergence (mesuré sur 1 022 mutants au r20 ; re-vérifié au r21 à **1 026** — anchors et
occ-check verts) — consigné, non corrigé, car le corriger RELÂCHERAIT le gate.

**Les rounds 21 à 25 sont JOUÉS et purgés (DIRTY ×2 chacun).** Le compteur des 2-CLEAN est à
zéro (rounds 18 à 25 tous DIRTY) : **la reprise = le round 26**, puis 27 — deux rounds propres
CONSÉCUTIFS. ⚠ trajectoire : r23 livrable-couvert (8/8) · r24 une régression (écho double
élision) · r25 la MÊME clause, dont la garde r24 était inerte — fermée cette fois en FORME
CLOSE (`firstPlotVoix`, entier-à-entier : plus aucune élision comparée, la propriété est
structurelle et non plus une garde) ; côté harnais la classe pathspec est purgée dans les
3 gates et la surveillance du périmètre est TOTALE (33/33, chaque glob porteur a sa fixture ET
son entrée). Les demi-corrections des rounds précédents étaient le générateur ; les deux purges
r25 ferment des CLASSES.

### Round 19 (2026-07-26) — DIRTY, purgé

Neuf trouvailles, dont **quatre régressions de la purge du round 18**. Un correctif est le premier
suspect, pas le dernier — trois rounds d'affilée le confirment.

- **Le libellé d'un ruban `repeat` retombait sur l'ID MACHINE.** `firstPlotLabel` n'itérait que les
  statements de PREMIER NIVEAU, or `repeat n as i { plot … }` est le SEUL conteneur qui héberge un
  sink d'ANALYSE (établi par ÉNUMÉRATION : `group`/`on`/`for` sont refusés). ⇒ descente récursive
  + tri par position SOURCE. Nouveau mutant `LBL-nested-plot`.
  ⚠ **Pourquoi ça a échappé** : l'outil qui a MESURÉ la surface du refactor faisait lui aussi
  `prog.stmts.find(...)`. La mesure partageait l'angle mort du code mesuré ; son « 35 des 44
  fichiers identiques » ne pouvait rien dire de ce cas.
- **`restoreAll` ne restaurait pas 62 des 1 004 mutations (6,2 %)** et affichait « l'arbre est à
  jour ». Mon prédicat se disait celui de `post-mutate-check` : FAUX, et aveugle sur les `replace`
  vides et ceux déjà présents dans la cible. ⇒ prédicat EXACT (reconstitution), 0 angle mort,
  0 faux positif — les deux mesurés.
- **La suite qui tranche chaque survivant n'était jamais baselinée** en mode scopé (celui de
  `predeploy`). Un rouge systématique s'y lisait « la mutation a été détectée ». ⇒ baseline À VIDE
  en mémo + refus de conclure sur deux dépassements de délai.
- **Trou RÉEL du gate** : une émission dans un gabarit IMBRIQUÉ était invisible
  (`` `<g>${`<path data-inst-key=…`}</g>` `` ⇒ « ✓ 0 émission », code 0). ⇒ `texteDe` inline les
  interpolations qui sont elles-mêmes des chaînes.
- **Sept décisions du gate n'étaient surveillées par rien**, dont l'échec FERMÉ ajouté au round 18.
  ⇒ contrôles ajoutés ; contraste **15/16** (la 16ᵉ, la garde `TemplateSpan`, n'a pas de contrôle
  DÉLIBÉRÉMENT : la retirer fait PLANTER le gate, échec bruyant qu'attrape `npm run check`).
- Plus : comptes de tests non comparés entre workers · coût de la baseline-par-worker faux d'un
  facteur 8 · 215 Mo laissés par deux sorties d'erreur · portée du résidu sous-estimée (« bloc »
  au lieu de « tout commentaire ») · un commentaire faux au présent.

⚠ **Les deux trouvailles les plus graves des rounds 18 et 19 ne viennent PAS d'une relecture** :
l'une d'une COMPARAISON entre deux runs, les deux autres de l'exigence de PROUVER par contraste un
correctif qu'on venait d'écrire. C'est la méthode qui paie, pas la lecture attentive.

---

## 1. La campagne

| # | item | état |
|---|---|---|
| 1 | Durcissement `def.label` (trojan-source) | **poussé, NON CLOS** (2-CLEAN manquant) |
| 2 | Dérive EN/FR `guarantees.md` | prémisse VÉRIFIÉE, pas commencé |
| 3 | Multi-échelle Y — solde registre post-T7 | recon faite, pas commencé |
| 4 | T-forming-kernel | 2 jets de conception mis de côté |
| 5 | Per-sink live → renderers | pas commencé |

**Ruling owner permanent de cette campagne : merger + pousser dans `wyckoff-game-draft` AVANT
chaque item.** (Il lève la règle historique « JAMAIS wyckoff-game-draft sans GO » pour la durée
de la campagne.)

---

## 2. Item #1 — ce qui est livré (4 commits d'origine + les purges de rounds)

⚠ les purges des rounds 18-21 s'empilent par-dessus la chaîne d'origine (un commit `fix(flux-lbl)`
par round, cf. §0) ; la dernière est `fix(flux-lbl): round 21 (2 jambes)`.

`a3feab122` → rebasé en `850642423^^^` … chaîne actuelle :

1. **`fix(flux-lbl)`** — le volet. Trois frontières :
   - **Puits de balisage** (`src/chart/indicators-host.ts`) : `def.label`, `def.paneLabel(cfg)`,
     la clé d'instance et les couleurs d'hôte étaient interpolés BRUTS dans du balisage assigné à
     `svg.innerHTML`. Une **XSS** réelle, plus un **bug d'a11y en production** (l'`aria-label` de
     tout indicateur multi-actifs était tronqué au premier guillemet de `series("BTC-USD")`).
     Corrigé par `escapeHtml` ; les deux attributs à valeur d'hôte passent par des constructeurs
     uniques `instKeyAttr` / `instStyleAttr`, l'appel étant hissé une fois par instance.
   - **Règle de langage** (`astScan` dans `src/flux/lang/infer.ts` + `src/flux/lang/canvas.ts`) :
     tout littéral String authoré est criblé à la racine (bidi trojan-source, contrôles C0/C1,
     substituts isolés). Prédicat **dédoublé** : `planStrViolation` (plan, canonique-JCS, blancs
     REFUSÉS) vs `authoredCharViolation` (texte authoré, blancs TAB/LF/CR EXEMPTÉS — **les trois
     sont ATTEIGNABLES**, le LF par continuation d'antislash).
   - **Voie hôte** (`src/flux/display/indicator.ts`) : `opts.label` assaini par `safeLabel`.
   - Plus : un gate neuf `scripts/check-markup-escape-fence.mjs` (câblé dans `npm run check`),
     `src/chart/indicators-host.test.mjs` (13 tests au r21, dont les contrôles du gate), 30
     mutants `LBL-*` (au r21 — 24 à l'origine, +nested-plot r19, +sink-voice r20, +interp-delim
     re-ciblé, +empty-voice, +lone-echo, +bypass-paren r21),
     et `chart-verify.js` régénéré (le gate `lint:artifacts` du tronc le rend bloquant).
2. **`perf(flux-mutate)`** — `--jobs=N` (workers isolés) + élagage par cache de noms de tests.
3. **`fix(flux-t7f)`** — `DL-T7F1-1/2/5` testaient le validateur du LANGAGE, pas la garde du PACK.
4. **`fix(flux-mutate)`** — `restoreAll` écrasait ROOT en `--jobs>1`.

### Gates, dernière mesure

**Union du ROUND 25, sur l'état FINAL commité — purge r25 rebasée 0-conflit sur le tronc
`c7addfe81` (+14), chiffres RELUS dans les logs de CET état** (`scratchpad/R25-lbl.log`,
`R25-mutate-final2.log`) :
`npm run check` **EXIT=0 — 15 247 tests / 15 214 pass / 0 fail** · `test:flux` sériel **3 118 /
3 112 / 0 fail** · **catalogue ENTIER `--jobs=8 --no-cache` : 1 033 mutants — 1 022 tués,
11 survivants TOUS documentés, 0 invalide, 0 erreur, adéquation 100 % (1022/1022)** — ⚠ le 11ᵉ
est une TROUVAILLE DU CATALOGUE, la 2ᵉ du même patron en deux rounds : `LBL-crlf-label`
(expect=killed) a SURVÉCU parce que le refactor r25 (`texteNet` à chaque frontière) a DOMINÉ la
normalisation de `voixAffichee` qu'il mesurait ; le RE-CIBLAGE sur `firstPlotVoix` a survécu
AUSSI (redondance TRIPLE mesurée : source / affichage / écho se re-nettoient mutuellement) ⇒
re-classé équivalent-par-redondance, la PROPRIÉTÉ gardant ses jambes CRLF/blancs ·
post-mutate-check + occ-check + anchors verts (1 033) · self-test 6/6 + catalogue balayé 0 FN /
0 FP · gpu-oracle **104** · e2e flux-scene **4/4** · gates fence **709** / svg-series vert /
tsc-coverage **702** — les TROIS identiques après purge des doublons pathspec morts · contraste
**33/33, 0 aveugle** (chaque glob porteur a fixture + entrée) · mutate ciblé LBL **37**
(35 killed + nowsp + crlf documentés).

— Union du round 24 ci-dessous (historique). —

**Union du ROUND 24, sur l'état FINAL commité — purge r24 rebasée 0-conflit sur le tronc
`31d58de82` (+9), chiffres RELUS dans les logs de CET état** (`scratchpad/R24-lbl.log`,
`R24-mutate-final.log`) :
`npm run check` **EXIT=0 — 15 232 tests / 15 199 pass / 0 fail** · `test:flux` sériel **3 116 /
3 110 / 0 fail** · **catalogue ENTIER `--jobs=8 --no-cache` : 1 032 mutants — 1 022 tués,
10 survivants TOUS documentés, 0 invalide, 0 erreur** — ⚠ le 10ᵉ survivant est une TROUVAILLE DU
CATALOGUE : `LBL-hostlabel-nowsp` (expect=killed) a SURVÉCU parce que la purge r24 (`texteNet`
en amont de safeLabel sur tout chemin atteignable) a DOMINÉ la ceinture qu'il mesurait —
re-classé ÉQUIVALENT par REDONDANCE (patron DG-guard4, preuve par énumération des 4 bras, le
4ᵉ inatteignable dérivé), ceinture conservée (défense en profondeur), re-mesuré expect=survives ·
post-mutate-check + occ-check + anchors verts (1 032) · self-test : 6/6 + catalogue balayé
1032/1032, 0 FN / 0 FP, ÉCHEC FERMÉ hors racine (EXIT=2) · gpu-oracle **104** · e2e flux-scene
**4/4** · gate **709 fichiers** (doublons `src/**` morts RETIRÉS — pathspec git : `*` traverse —
sortie identique) · contraste **31/31, 0 aveugle** (périmètre par extension) · mutate ciblé LBL
**36/36** (`LBL-echo-collision` neuf, KILLED).

— Union du round 23 ci-dessous (historique). —

**Union du ROUND 23, sur l'état FINAL commité — purge r23 rebasée 0-conflit sur le tronc
`95c6f9cc8` (+23, qui contenait déjà notre merge r22), chiffres RELUS dans les logs de CET
état** (`scratchpad/R23-lbl.log`, `R23-mutate-final.log`) :
`npm run check` **EXIT=0 — 15 222 tests / 15 189 pass / 0 fail** · `test:flux` sériel **3 114 /
3 108 / 0 fail** · **catalogue ENTIER `--jobs=8 --no-cache` : 1 031 mutants — 1 022 tués,
9 survivants TOUS documentés (les mêmes 9), 0 invalide, 0 erreur, adéquation 100 %
(1022/1022)** · post-mutate-check + occ-check (les DEUX nomment l'arbre) + anchors verts
(1 031) · self-test : fixtures 6/6 + **catalogue balayé 0 FN / 0 FP** · gpu-oracle **104** ·
e2e flux-scene **4/4** · gate markup-escape-fence **707 fichiers · 1 émission / 4 mentions ·
style 5/5** (ScriptKind TSX + échec NON PARSABLE) · contraste **23/23, 0 aveugle** · mutate
ciblé LBL **35/35** + `T7PSL-register-empty` re-ciblé KILLED.

— Union du round 22 ci-dessous (historique). —

**Union du ROUND 22, sur l'état FINAL commité — purge r22 rebasée 0-conflit sur le tronc
`87428c0b1` (+2), chiffres RELUS dans les logs de CET état** (`scratchpad/R22-final-check.log`,
`R22-lbl.log`, `R22-mutate-final.log`) :
`npm run check` **EXIT=0 — 15 151+ pass / 0 fail** (mesuré pré-rebase à 15 151, re-passé
post-rebase EXIT=0) · `test:flux` sériel **3 107 tests / 3 101 pass / 0 fail** · **catalogue
ENTIER `--jobs=8 --no-cache` : 1 029 mutants — 1 020 tués, 9 survivants TOUS `expect=survives`
documentés (mêmes 9 qu'au r21), 0 invalide, 0 erreur, adéquation 100 % (1020/1020)** ·
post-mutate-check (additif-conscient, self-test 6/6) + occ-check + anchors verts (1 029) ·
gpu-oracle **104 scènes** · e2e flux-scene **4/4** · gate markup-escape-fence **707 fichiers
(périmètre élargi aux `.mjs/.cjs/.mts/.tsx`) · 1 émission / 4 mentions · style 5/5** · contraste
du gate **20/20, 0 aveugle** · mutate ciblé LBL **33/33**.

— Union du round 21 ci-dessous (historique). —

**Union du ROUND 21, sur l'état FINAL commité — purge r21 rebasée 0-conflit sur le tronc
`f1edb134a` (+14 commits), chiffres RELUS dans les logs de CET état** (`scratchpad/R21-final-check.log`,
`R21-final-flux.log`, `R21-mutate-final.log`) :
`npm run check` **EXIT=0 — 15 149 pass / 0 fail** · `test:flux` sériel **3 105 tests / 3 099 pass
/ 0 fail** · **catalogue ENTIER `--jobs=8 --no-cache` : 1 026 mutants — 1 017 tués, 9 survivants
TOUS documentés (4 `MT-show-wasm-*`, `DG-guard4`, `DR-genargs-cap`, `T7C2-groupscale-raw`,
`T7C3-pick-collapse`, `S11-blank-keeps-color`), 0 invalide, 0 erreur, adéquation 100 %
(1017/1017)** · post-mutate-check + occ-check + anchors verts (1 026, l'arbre audité NOMMÉ) ·
gpu-oracle **104 scènes** (apple metal-3, offscreen, déterministe) · e2e flux-scene **4/4** ·
gate markup-escape-fence **703 fichiers · 1 émission / 4 mentions · style 5/5 · 0,96 s**
(pré-filtre retiré, sortie identique à l'octet) · contraste du gate **18/18, 0 aveugle** ·
mutate ciblé LBL **30/30** · det-math via `lint:det-math` (dans `check`).

— Historique des rounds antérieurs ci-dessous. —

Mesurés APRÈS la purge du round 18 **ET APRÈS le rebase sur les 30 commits de tronc** — c'est
l'état FINAL qui compte, pas celui d'avant :
`npm run check` **EXIT=0 — 15 035 tests / 0 fail** (gates du tronc `lint:mutant-anchors` et
`lint:artifacts` compris) · `test:flux` sériel **3 040 / 0 fail** · occ-check **1 003 / 0** ·
gpu-oracle **104 scènes** (apple metal-3, offscreen, déterministe) · e2e flux-scene **4/4** ·
det-math **107 modules** · gate markup-escape-fence vert.
Contraste du gate re-mesuré : **8/8 règles surveillées, 0 aveugle** (`scratchpad/R18-gate-contrast.py`).

**Catalogue relancé après la purge du round 19, sur l'état FINAL commité `a89859296`**
(`--jobs=8 --no-cache`, log `scratchpad/R19-mutate2.log`) : **1 021 mutants — 1 012 tués,
9 survivants TOUS attendus, 0 invalide, 0 erreur, 0 survivant inattendu**, et **1 kill NON
REPRODUCTIBLE attrapé et dégradé** (`MT-show-wasm-src`) — la garde ajoutée au round 19 a mordu dès
son premier run réel : sans elle, ce run annonçait la réfutation d'une équivalence documentée.
`npm run check` EXIT=0, **15 119 tests / 0 fail** (`scratchpad/R19-check3.log`).
`post-mutate-check` propre. Gate : `703 fichiers · 1 émission sur 4 mentions · style 5/5`.

⚠ **UNE VERSION ANTÉRIEURE DE CE PARAGRAPHE ANNONÇAIT 1 004 mutants / 8 survivants /
`T7C2-groupscale-raw` / 15 047 tests** — les chiffres du run d'AVANT le rebase, alors que ce même
document écrit dix lignes plus haut que « c'est l'état FINAL qui compte ». Le catalogue avait gagné
17 mutants (lane couleur S10/S11) pendant le rebase. **Règle qui en sort : ne jamais recopier un
chiffre depuis un log antérieur au dernier rebase — le relire dans le log de l'état commité.**

Historique — catalogue du round 18, sur l'état FINAL (post-rebase), sans cache (`--jobs=8
--no-cache`, donc suite complète par mutant, aucun raccourci) : **1 003 mutants — 995 tués,
8 survivants TOUS attendus, 0 invalide, 0 erreur, 0 kill non reproductible, adéquation 100 %**,
suivi de `post-mutate-check` (aucune source restée mutée). `LBL-hostbelt-narrow` a quitté la liste
des survivants : **le volet n'en a plus aucun**. Les 8 restants appartiennent à d'autres tranches
(4 `MT-show-wasm-*`, `DG-guard4`, `DR-genargs-cap`, `T7C2-groupscale-raw`, `T7C3-pick-collapse`)
et tiennent désormais face à une suite de confirmation STRICTEMENT PLUS LARGE (cf. ci-dessous).

### ⚠ Un verdict de mutant a CHANGÉ entre deux runs — trouvaille du round 18, corrigée

`DR-genargs-cap` (équivalent documenté par INATTEIGNABILITÉ) a été scoré **tué** au premier run du
round, puis **survivant** aux trois mesures suivantes. Le kill venait de la voie « suite complète »
qu'emprunte le harnais quand les tests scopés ne tuent pas — et il était présenté comme
« SURPRISE KILL : audit pessimism overturned », c'est-à-dire comme la RÉFUTATION d'une analyse
d'équivalence écrite à la main. Un test instable, ou un simple dépassement de délai (que
`verdict()` compte AUSSI comme un kill), pouvait donc démentir un raisonnement documenté.
⇒ **un kill venu de la suite complète est désormais REJOUÉ une fois avant d'être cru** ; s'il ne se
reproduit pas, le mutant est compté survivant et le harnais l'annonce en clair. Le coût ne se paie
que sur les surprises, qui sont rares. C'est la même famille que le faux-KILLED de worker : *un
« KILLED » sans information ne se distingue pas d'un vrai.*

### ⚠ Et la « suite complète » n'en était pas une — trouvée en PROUVANT le correctif ci-dessus

En construisant le contraste qui devait montrer qu'un VRAI kill survit à la confirmation, le mutant
est ressorti `SURVIVED` au lieu de `SCOPE-GAP`. Cause : `fullSuiteFiles()` n'énumérait que
`src/flux/{lang,display,pack,editor}`. **`src/chart` et `src/chart-3d/webgpu` en étaient absents** —
or `src/chart/indicators-host.test.mjs` porte les CONTRÔLES du gate, et `LBL-mafill-raw` n'est tué
que par eux. La question à laquelle cette fonction sert à répondre — « un test HORS de la portée du
mutant le tuerait-il ? » — était donc sans objet pour deux répertoires entiers, en silence.
C'était la DEUXIÈME fois : le commentaire en place documentait déjà l'oubli de `src/flux/editor`.
⇒ la liste ne s'énumère plus à la main, elle se **dérive du catalogue** (union des répertoires
flux et de tout répertoire cité par un `tests` de mutant) : elle ne peut plus être en retard.
Contraste re-mesuré : avant ⇒ `SURVIVED`, après ⇒ `SCOPE-GAP`, et le vrai kill survit bien à la
confirmation. **Leçon : c'est en exigeant la preuve de mon propre correctif que le défaut est
sorti — pas en relisant le code.**

### ⚠ DEUX ERREURS DANS LE MESSAGE DU COMMIT `a3feab122` — tranchées par exécution

Le commit est poussé, son message est immuable ; le CODE livré est correct dans les deux cas. On
les consigne ICI parce que le message est ce que lira quelqu'un qui remonte l'historique.

1. **« Mesuré : seuls TAB et CR sont atteignables dans un littéral »** — FAUX. Un antislash devant
   un vrai saut de ligne dépose un U+000A dans la valeur et le programme compile SANS aucun
   diagnostic (`scratchpad/probe-lf-verify.mjs`). Sans antislash c'est `ErrParse`, et c'est ce
   cas-là, mesuré seul, qui fait conclure à tort à l'inatteignabilité. `canvas.ts:528` dit la
   vérité (« LES TROIS SONT ATTEIGNABLES ») ; le message de commit dit le contraire.
   C'est le défaut r13-(c) réintroduit EN LE CORRIGEANT.
2. **« 25 sites préexistants MESURÉS »** pour la portée de la règle `style` — chiffre de grep
   périmé. Re-mesuré avec l'algorithme du gate sur 697 fichiers : **42 au total, 37 hors du
   fichier du volet** (`scratchpad/remesure-style.mjs`), ce que disent le gate et ce handoff.
   ⚠ `remesure-style.mjs` porte depuis une copie PÉRIMÉE de `texteDe` (pré-inlining) : pour
   rejouer une mesure du gate COURANT, c'est `remesure-racines.mjs` qui fait foi (r21).

### ⚠ TROIS AUTRES MESSAGES DE COMMIT IMMUABLES, tranchés par exécution au round 21

Même famille que ci-dessus — le CODE est corrigé, les messages resteront faux dans l'historique :

1. **`7608723cd`** annonce « contraste re-mesuré 16/16, aucune règle aveugle » — vrai DE LA LISTE
   du contraste, qui ne contenait PAS la décision portant le trou parenthèse (revue B ②). Depuis
   la purge r21 : 18/18, et la faiblesse liste-pas-fichier est déclarée dans le gate.
2. **`a8766b8fb`** justifie la voix des sinks par « un def …, que indicators-host.ts PEINT
   (paneLabelSvg) » — le chemin cité est gaté `mode === 'pane'`, un `mark` est toujours overlay ;
   le consommateur réel est la LÉGENDE (revue A, MED-1).
3. **`990bc8104`** présente le retrait des délimiteurs comme la fermeture du bug interp — il en
   restait la moitié (les échappements A12, revue A HIGH-2) ; la fermeture réelle est la
   reconstruction depuis l'AST (purge r21).

### Résidus DÉCLARÉS (assumés, écrits dans le code)

- Le gate lit la **syntaxe** : lui échappent un nom coupé par une VALEUR non littérale (la
  sentinelle coupe le nom reconstitué) et le marqueur de sanction. ⚠ le PRÉ-FILTRE par octets est
  RETIRÉ depuis le r21 — les noms assemblés de morceaux LITTÉRAUX sont attrapés PARTOUT (0,96 s,
  sortie identique), et la « sortie » du r20 (« élargir la sonde ») était fausse ET jamais écrite.
  **Fermer la classe restante demanderait des « trusted types »** (gabarit taggé vérifié par
  `tsc`) — chantier dimensionné **32 racines / 120 interpolations** par
  `scratchpad/remesure-racines.mjs`, qui EST le prédicat (les « 33/125 » du r20, comme les
  « ~102/~109 » d'avant, ne se reproduisaient par aucune lecture de leur méthode déclarée — r21).
- `escapeHtml` échappe le **HTML**, pas le **CSS** : `;` et `:` passent ⇒ des déclarations CSS
  peuvent s'ajouter (pas de balise, pas d'attribut, pas de script ; Flux n'atteint pas `cfg.color`).
- La règle ② du gate ne porte que sur le fichier du volet. Mesuré avec l'algorithme du gate :
  **42 attributs `style` interpolés en production, dont 37 hors de ce fichier** — un audit XSS de
  toute l'application est un chantier distinct.
- **(round 18)** Le libellé vient désormais du span AST, ce qui ferme les classes « commentaire de
  FIN » et « fausse ligne plot ». Reste OUVERTE la classe **commentaire de bloc INTERNE à
  l'expression** : `plot ema(close /* … */, 9)` fait voyager ce texte — jamais criblé, puisque le
  crible ne lit que l'AST — jusqu'à `def.label`. C'est mesuré, pas supposé, et c'est exactement ce
  que la ceinture `safeLabel` couvre : c'est ce qui TUE `LBL-hostbelt-narrow`. La fermer
  demanderait de RÉ-IMPRIMER l'expression depuis l'AST (un pretty-printer) au lieu de trancher la
  source — autre volet, et autre voix que celle que l'auteur a écrite.

### Signalé à l'owner, PAS avalé dans ce volet

**Cinq fichiers de test portent un U+202E BRUT** (`preview.test.mjs` 2, `draw.test.mjs` 14,
`wasm.test.mjs` 13, `loader.test.mjs` 1, `writer.test.mjs` 5) — pré-existants, vérifiés présents
sur `HEAD` avant toute modification de ce round. Le round 13 avait appliqué la doctrine « nos
sources n'écrivent pas le vecteur qu'elles décrivent » à un fichier de PRODUCTION (`wasm-run.ts`) ;
l'étendre aux fixtures serait cohérent, mais c'est un travail distinct, avec son propre inventaire.
Consigné plutôt qu'élargi en silence.

**Cinq gates de `npm run check` passent VERTS sur un pathspec entièrement neutralisé** (r27,
revue B, mesuré par copie mutée : `check-purity`, `check-layers`, `check-timing`,
`check-det-math`, `check-codex-drift` — « ✓ 0 modules », « ✓ 0 hermetic test files », etc.,
exit 0). La famille `*-fence` est fermée (markup r19, svg-series + tsc-coverage r26,
gpu-display r27, chacun avec sa sonde) ; ces cinq-là sont des linters GÉNÉRAUX du dépôt, hors
du périmètre def.label — le correctif est mécanique (témoin connu au périmètre, patron r26)
mais c'est un inventaire à part. Consigné plutôt qu'avalé. `check-mutant-anchors`, lui, n'a
pas de pathspec (pas de périmètre mort possible — classe différente, dit au r27).

---

## 3. Les leçons — à appliquer aux items #2 à #5

Détail complet : `scratchpad/LBL-lecons.md`. L'essentiel :

1. **Un garde-fou syntaxique ne peut pas être complet.** Six versions de la barrière ont été
   contournées, chacune par une *orthographe alternative* de la même construction. Il fallait
   s'arrêter au deuxième et **déclarer le résidu**, au lieu de patcher la forme trouvée.
2. **Le mode d'échec récurrent : affirmer une NON-ATTEIGNABILITÉ.** ~15 commentaires faux, dont
   plusieurs introduits *en corrigeant les précédents*. Règle : une non-atteignabilité se dérive
   des **voies d'entrée** (littéral, commentaire, échappement, API hôte, doc), jamais d'un
   échantillon de cas.
3. **Ne pas croire ses propres outils.** Un `mutate` a laissé une source MUTÉE, qui a été
   **commitée** ; ni le harnais ni l'occ-check ne l'ont dit. ⇒ `scratchpad/post-mutate-check.mjs`
   après CHAQUE mutate.
4. **Comparer deux réponses ne vaut pas preuve quand la bonne réponse est la même.** La validation
   du parallélisme comparait « ancien vs nouveau » et concluait « identiques » — les deux
   répondaient « tué », l'un pour la bonne raison, l'autre parce que l'environnement du worker
   était cassé. Le test qui tranche est le **2×2** (`scratchpad/verif-2x2.py`).
5. **Un garde-fou sans contrôle NÉGATIF ne prouve rien.** La règle `style` du gate n'en avait pas,
   et elle est le seul tueur d'un mutant : un gate affaibli passait toutes les assertions.
6. **Ne pas faire bouger l'arbre pendant une revue.** Les campagnes adversariales tournent
   désormais sur une racine jetable (`scratchpad/fence-adv-v3.py`).

---

## 4. Outillage écrit pendant l'item #1 (dans `scratchpad/`, non versionné)

| fichier | rôle |
|---|---|
| `post-mutate-check.mjs` | **après chaque `npm run mutate`** : aucune source ne porte un `replace` — l'arbre audité = le CWD, NOMMÉ, échec fermé hors racine (r21) ; prédicat ADDITIF-CONSCIENT (r22 : `replace ⊃ find` a sa signature propre — l'ancien était aveugle à `LBL-bypass-paren`), `--self-test` après toute modification |
| `occ-check.mjs` | chaque `find` apparaît exactement 1× dans sa cible |
| `remesure-racines.mjs` | LE prédicat des « racines porteuses / interpolations » du gate (r21 : 32/120) — copie du texteDe/estRacineChaine COURANT ; `remesure-style.mjs` est resté périmé |
| `fence-adv-v3.py` | 18 contournements du gate, sur racine jetable (18/18 conformes) |
| `verif-2x2.py` | le verdict d'un mutant porte-t-il de l'information ? |
| `verif-restore.py` | une modification concurrente survit-elle à un run `--jobs>1` ? |
| `remesure-style.mjs` | compte les sites `style` avec l'algorithme du gate |
| `LBL-lecons.md` | les leçons, en détail |
| `LBL-merge-prep.md` | protocole de rebase (le tronc bouge vite) |

---

## 5. Items #2 à #5 — ce qui est déjà établi

- **#2 Dérive EN/FR guarantees** — *prémisse VÉRIFIÉE* : `src/flux/editor/preview.ts:94` déclare
  **quatre** garanties, la spec en décrit **cinq** aux deux endroits qui documentent le panneau
  (`docs/DESIGN-flux-lang.md` lignes 999 et 1240), la cinquième étant `✓ Byte-identique`. Elle est
  donc **spécifiée deux fois, implémentée zéro fois**. ⚠ RÉSERVE consignée dans
  `scratchpad/GUAR-design.md` : le panneau affirme des propriétés **démontrées**, et
  byte-identique = l'invariant I7. **Premier livrable : établir ce que le pipeline PROUVE
  réellement sur I7 aujourd'hui, avant de toucher à la liste** — sinon on ajoute une affirmation
  non tenue, exactement la faute que l'item #1 a passé 17 rounds à extirper.
- **#3 Multi-échelle Y** — `scratchpad/MULTIY-recon.md`. Le registre (`HANDOFF-flux-p3-canvas-t7.md:32`)
  dit « solde **éventuel** » : le premier livrable est un **verdict mesuré** (reste-t-il quelque
  chose ?), pas une implémentation présumée.
- **#4 T-forming-kernel** — deux jets de conception : `scratchpad/Tfk-design-jet1.md`,
  `Tfk-design-jet2.md` (ghost-close). **L'owner a demandé de re-ultrathinker l'implémentation au
  moment d'y arriver**, pas de reprendre le jet tel quel.
- **#5 Per-sink live → renderers** — rien de fait.

---

## 6. Pièges de terrain (coûteux, tous rencontrés)

- **Le tronc bouge très vite** : 5 rebases pendant le seul sceau de l'item #1 (121, 30, 2, 3, 5
  commits). Rebaser JUSTE avant de pousser, et re-passer les gates sur l'état final.
- `npm run mutate` **sans `--jobs`** mute l'arbre principal en place. Toujours `--jobs=8`.
- Un `kill -9` sur un mutate séquentiel laisse une source patchée (aucun handler ne survit à
  SIGKILL). En `--jobs>1` c'est structurellement impossible.
- Les caractères de contrôle littéraux **ne survivent pas** aux éditions de fichier : dans les
  fixtures, écrire les séquences d'échappement.
- Pour affirmer qu'une source Flux est refusée, **montrer le diagnostic** : une fixture malformée
  est refusée par `ErrParse` et « confirme » n'importe quoi. API :
  `parseFlux(src)` rend `{tree, errors}` ; `lowerProgram(src, tree)` — **dans cet ordre**.
- Les agents de revue peuvent laisser des sondes dans l'arbre de production (un round y a laissé
  **616 Ko**, non ignorés). Vérifier `git status src/ scripts/` après chaque round.
- `git ls-files --cached` liste un fichier **3 fois** pendant un rebase en conflit (un par étage).

---

## 7. Un régressif de tronc, corrigé au passage

`T7F1-judged-unexpanded` survivait au catalogue, **y compris sur le tronc pur**. Diagnostic : pas
un bug de code. `compileValid` appelait d'abord `validateScenePlanShape` — le validateur du
LANGAGE — qui rejette la fixture avec **le même libellé** que la garde du pack. `assert.throws`
attrapait cette erreur-là et `compileDrawProgram` n'était jamais atteint. Corrigé par
`forge = true` ; le mutant meurt maintenant avec `fail=3`.
