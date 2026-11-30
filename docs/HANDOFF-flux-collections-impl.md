# HANDOFF — flux-collections-impl (implémentation du framework de collections)

**Mission** : implémenter [`DESIGN-flux-collections.md`](DESIGN-flux-collections.md) (SCELLÉ 2/2) dans le
moteur flux as-built. GO owner 2026-07-16 (« GO with flux-collections implementation », worktree isolé,
ultrathink par étape, couverture edge/corner/matrice forte, **2-streak de validation PAR ÉTAPE**, zéro
item différé). L'implémentation sera reprise par une SESSION FRAÎCHE — ce doc est son point d'entrée.

## État à la passation (2026-07-16, session 2 — worktree `flux-collections-impl-v2`)

**FAIT — S0 (étude as-built + note de design + SCEAU) :**
- Recon moteur complet + **note de design** : [`DESIGN-flux-collections-asbuilt.md`](DESIGN-flux-collections-asbuilt.md)
  — architecture ACTÉE : **A1 = transcription en réseaux d'ops scalaires existantes, 0 op runtime neuf**.
  Moteurs/opt/validate/cost/scheduler/pack INTOUCHÉS.
- **Revue** : R1+R2 DIRTY (agents, session 1) → fixés. **S0-R3 = revue SOLO (décision owner « for S0 just
  review yourself then go »)** : 8 findings fixés, commit `a700f76dd` — (F1) mesure tri = **n=32 ≈ 2.3k**
  (pas n=16) ; (F2) 3 pins de la passe-SONDE (diag swap-restore, `sph` partagés sonde/réel = précondition
  CSE-identité, `failedBinds` non-consommé sous sonde) ; (F3) règle « exige la forme ⟺ appelle cellsOf »
  crisp (count/isEmpty/isFull EXIGENT, cap non) ; (F4) na des COMPOSITES par kind (clé Map sautée si 1
  cellule na ; valeur Map/Tree/Deque tout-na = présente ; élément vec tout-na = absent, divergence de
  REPRÉSENTATION nommée) ; (F5) injectivité grammaire `@` énumérée ⇒ **vec/variant EN ÉTAT restent UNSUP**
  (ceinture R4-Z3 gardée) ; (F6) précédence def-utilisateur vs container ; (F8) noms ambigus scan/count/
  range épinglés. **S0 CLOS** (l'owner a courtcircuité le 2-streak pour S0 uniquement).
- **Baseline gate VERTE** (base `19f5948e8`) : `npm run test:flux` **1436 tests / 1430 pass / 0 fail /
  6 skipped** · `npx tsc --noEmit` **0** · `npm run lint:layers` **0** (600 modules).

**FAIT — S1 : SCELLÉ 2-CLEAN (2026-07-17, R4+R5 CLEAN consécutifs après R1-R3 DIRTY→fixés).**
R4 (CLEAN) : optimiseur (charte des règles + O0≡O3 byte), wasm merged/windowed/pack + knobs runtime,
kinds/dimensions à travers les sigs, clôture décimale isolée, parse/collisions, defs 3 étages.
R5 (CLEAN, scellant, 0 finding) : chaînes profondes 4-5 étages vs oracles, const-fold ±0 au bit
(brut ≡ optimizeDag ≡ wasm(opt) ≡ live), cost/scheduler sains, pack round-trip verifiable:true
(lowering S1 déterministe), stress 22 usages = 326 nœuds post-CSE, claim cvOf exécuté.
Intégrité worktree : hashes épinglés par round, zéro flap R3-R5. Commits : `5d7ea8575` (a — is_na/is_some + isSomeNet/isNaNet), `253d555ce` (b — count/
isEmpty/isFull/cap + CONTAINER_METHODS/pre0 + fix divergence def↔VEC_STD latente), `e69b2ba2e` (c —
first/last), `bb4a56935` (d — push/pop), `2ad8ca1cc` (e — slice + param off), `4f6adcba6` (f —
zip/scan + gate arité scanForm + extension R40/R41 rkJoin), + fuzz-chaînes/budget. Tests =
`src/flux/lang/vec-completions.test.mjs` (48, harnais 3-moteurs u64). **Notes d'implémentation
au-delà du §S1 design (à re-vérifier au sceau)** :
- **Tranche S1 = éléments SCALAIRES pour toutes les complétions** (les gardes bundle/décimal du
  prélude vecStd s'appliquent uniformément — miroir where/mask/sortBy ; les composites F4 vec-élément
  vivront avec cellsOf en S2+). is_na/is_some, EUX, acceptent les composites (F4 OR/AND récursif).
- **Fix latent** : un def utilisateur homonyme d'un membre vec.* gardait l'UFCS à l'infer mais le dag
  abaissait vec.* (9 noms pré-S1 concernés) — garde `(nsRecv || !defs.has(name))` au dispatch VEC_STD.
- **R40/R41 à travers le vec** : le ret de vec.scan enveloppe le join seed⊔corps ⇒ `rkJoin` (el du
  vec) dans les deux blocs d'applySig — un dec-lambda scan meurt à l'INFER (ErrRepr), zéro blanchiment.
- **cvOf** (Sig, additif) : vec.cap rend lit+cv=N ⇒ `v.slice(0, v.cap())`/`vec.fill(v.cap(), x)` compilent.
- **@clock, 2 formes pinnées** : window DANS l'opérande @ = fenêtre d'UNITÉS (T3 §4b) ; window LIÉ
  HORS @ = fenêtre de BARRES échantillonnée au commit — les deux testées (S1b vs S1f).
- **Ripples faites** : M-doc 11 fiches vec.* neuves (gate §10.5 — is_na/is_some pré-existaient) ;
  decimal.test OVR push/slice/zip/scan + PLAN_BOUNDARY vec.push[1]/vec.zip[2].
- **Revue R1 (DIRTY → fixée, streak 0)** : MAJOR — l'extension R40/R41 rkJoin sur-tirait sur les
  rets PASSTHROUGH (vec.update/topK : WarnBranchDim fabriqué nommant indice/compteur, régression
  pré-S1) ⇒ scope par flag `Sig.joinRet` (posé sur vec.scan SEUL) + tests de non-régression ;
  MINOR — le sampled() de la récursion composite isSomeNet/isNaNet n'était tué par aucun test
  (mutant survivant) ⇒ test @clock composite dédié (record + vec liés hors-@, warm-up 0/1).
- **Revue R2 (DIRTY → fixée, streak 0)** : MAJOR — is_na/is_some sur un bundle NON-record
  (kernel-record macd, scan-record stateful) itéraient les deps BRUTS (= les ENTRÉES de l'op,
  pas ses cellules) ⇒ is_some(macd(…)) ≡ isSome(close), faux tout le warm-up, là où pré-S1
  rejetait proprement. Fix : MATÉRIALISER d'abord (asRecordBundle, la norme selectBundles/
  naLike/naRemedy) + scission isSomeCell/isNaCell (brique scalaire, jamais null — consommée
  par les réseaux vec) vs isSomeNet/isNaNet (surface F4 composites, null propagé) + tests
  (macd = OR des colonnes, stateful mono-champ is_some(st) ≡ is_some(st.a) à l'octet, nesté).
  ⚠ incident d'environnement : une session concurrente a TRANSITOIREMENT ramené infer.ts/
  vec-completions.test.mjs à l'état pré-`f200c301c` pendant la revue R2 (résorbé, git status
  propre re-vérifié) — épingler les hashes des fichiers au début de chaque round.
- **Revue R3 (DIRTY → fixée, streak 0)** : 2 MINOR de HARNAIS seulement (le code jugé
  fonctionnellement correct sur tous les angles exécutés, intégrité worktree sans flap) —
  (1) capture lexicale des lambdas zip/scan non tuée (mutant `new Map()` survivait la suite
  entière ; toutes les lambdas des tests étaient closes) ⇒ test capture-dans-le-corps
  (zip 111/122, scan 6/13) ; (2) happy-path UFCS `w.scan(seed, f)` jamais EXÉCUTÉ (matrice
  scan : feedback/bare/arité/qualifié seulement) ⇒ test byte-id UFCS ≡ qualifié 3 moteurs.
  1 NIT écarté avec preuve (cv exact de cap : aucun scénario d'échec observable).

**FAIT — S2 Map/Set : IMPLÉMENTÉ S2.0→S2.5 (2026-07-17), gate verte à chaque commit — sceau 2-CLEAN
en cours.** Commits : `0146e101a` (S2.0 kinds map/set N-RIGIDE + collections.ts cellCountOf/keyReject/
containerSigOf/noms F5 + resolveKind gardé user-decl + admissibilité §4 motifs nommés) ; `bed85e0db`
(S2.2 ctors empty NAMESPACES capitalisés + containerCall ⊥-crispe/joins + réseau écriture UNIFIÉ
insert-replace-remove-skip M1 + update=DONNEUSE §5.2 + getOr composite par TEMPLATE + Lower.warn() +
WarnFloatKey provenance AST + WarnNaUpdate sonde + T6b slice-ssi-préfixé réparé) ; `2dabe1cf1` (S2.3
NavigableMap + ponts 0-nœud + fold M1 + dispatch container AVANT la branche T3 fold/map) ; `804dc4fde`
(S2.4 where-RETIRE/map-purge/Set.map re-clée + algèbre complète + setFromLane tri (clé,slot) + budget
frontière MESURÉE : union 4×4=1395/cap-6=2815 vivent, 8×8 add-chains=ErrTotal — Set.of S5 relèvera) ;
`d0f2d4661` (S2.5 état inter-barres 4 portes + passe-SONDE 3 pins + record-de-records légalisé +
projField/bindPat regroupement par préfixe + F5 belts gardés messages SCALAIRE).
**Tranches S2 NOMMÉES (à re-vérifier au sceau)** : composites sans template co-abaissé = tranche
(get/update/minKey/keys/values/entries/fold/where/map composites → messages vers getOr/entries ;
getOr composite = SEUL résurrecteur — structurel R23-immune) ; marqueur C.empty NESTÉ (en valeur ou
en état profond) = tranche ; probe-na floor/ceil → na (hygiène uniforme, écart nommé vs ordre pur) ;
Map.of/Set.of/toSet/toVec = S5 (conversions §8) ; révisions intra-barre : l'API live n'en expose pas
(R5 S1 l'a établi). Oracles : RefMap (round HALF-EVEN épinglé — jamais Math.round dans un oracle !).

- **Revue S2 R1 (DIRTY → fixée, streak 0)** : MAJOR1 — le site donneur selectBundles §5.2
  manquait (marqueur en bras de select/if → « champs différents » ; l'idiome RESET mourait
  avec un diagnostic mensonger via la sonde) ⇒ expandMarker au frère concret ; MAJOR2 —
  l'ARGUMENT d'algèbre n'était pas matérialisé (Set-résultat-de-scan rejeté côté argument,
  accepté côté receveur) ⇒ asRecordBundle norme ; MINOR3 — la sonde WarnNaUpdate doublait
  les warnings du corps de f ⇒ swap-restore (pin i) ; MINOR4/5 — kill-vectors ajoutés
  (lexLessNet/allEq : union désordonnée mêmes-clés ; sampled-lectures : container hors-@
  lu sous @) ; MINOR6 — bornes na de range ⇒ plage VIDE pinnée (hygiène uniforme) ; NITs —
  message stateful-container → scan ; garde ENV sur Map/Set des DEUX côtés (un binding
  utilisateur nommé Set marche en receveur UFCS).

- **Revue S2 R2 (DIRTY → fixée, streak 0)** : MAJOR — `??`/nz entre containers coalesçait
  PAR-CHAMP (map DÉNORMALISÉE : minKey > maxKey, clés perdues — le Frankenstein R15-Z4
  jamais étendu aux containers ; + le sous-cas marqueur court-circuité avant expandMarker)
  ⇒ whole-value gardé sur l'OCCUPATION (isSomeNet → selectBundles, le vide EST le
  na-de-la-forme) ; MINOR — warn() rendu IDEMPOTENT (le fallthrough du pré-dispatch
  re-abaissait arg0 : nœuds CSE-dédupliqués mais warnings re-poussés) ; MINOR — kill-vectors
  canonicité (values()/keys() après map-purge = na, jamais f(na) fantôme ; insert composite
  partiellement-na : aucune cellule mi-écrite ne fuit).

- **Revue S2 R3 (DIRTY → fixée, streak 0)** : MAJOR — le fix R2 ??-whole-value ne voyait que
  op 'record' : deux ÉTATS-SCAN containers (scan-records) en ?? retombaient au par-champ
  Frankenstein ⇒ contOf matérialise les scan/gscan-records containers (asRecordBundle,
  miroir porte 3) avant le check + test s1??s2 [1,10,10,1,-1] ; MINOR harnais — kill-vector
  FM-A (2 sites de clé calculée = 2 warnings, la dédup ne fusionne QUE les vrais duplicats) ;
  NIT — message vec-éléments : clause « élément CONTAINER hors tranche vec ». Mutants R3 :
  FM-B/D/F tués ; FM-C (expandMarker sans N) et FM-E (dedup keep-first) prouvés ÉQUIVALENTS
  (infer N-rigide gate toutes les routes ; runs d'égaux bit-identiques post-canon).

- **Revue S2 R4 (DIRTY → fixée, streak 0)** : 1 seul MINOR de HARNAIS — le sampled() du
  seed d'état CONCRET data-dépendant sous @ (R2 F12b) n'était tué par aucun test (les seeds
  testés étaient tous MARQUEUR = cellules na constantes ; mutant survivant à gate entière
  verte, chaque côté auto-cohérent 3 moteurs — seul un test à VALEUR épinglée l'attrape)
  ⇒ kill-vector : seed Map.empty(4).insert(close[1], 2) lié sous @1h, minKey ÉPINGLÉ 101.
  Tout le reste vert : fix R3 toutes coutures, pré-dispatch defs homonymes 2 étages,
  500 barres ≡ RefMap, u-unicité sphs inter-scans, wasm-window/merged, mutants M2/M5/M6
  tués + M1/M3 prouvés équivalents/inatteignables.

- **Revue S2 R5 (DIRTY → fixée, streak 0)** : 2 MINOR — (1) les lectures qui RENDENT une clé
  VARIANT-nullaire (minKey/maxKey/floor/ceil/keys/entries/fold/range) sortaient un tag NU qui
  mourait au dag en unsup DÉFENSIF (jamais enseigné ; le dag structurel R23 ne peut pas
  ressusciter la forme du tag) ⇒ tranche ENSEIGNÉE à l'INFER (« sonder par has(Ctor)/get,
  ou discriminant num ») — l'ÉCRITURE/le PROBE par clé variant restent NATIFS (§6 : insert/
  has/get/count + ordre index-de-ctor prouvés verts 3 moteurs, values() légal) ; relais
  futur : match-scalaire-sur-bras-ctors / eq-tag rendrait ces lectures ressuscitables ;
  (2) harnais — la branche RECORD du regroupement par préfixe (projField porte 4) n'était
  traversée par AUCUN test (mutant strip-prefix survivant à gate entière verte) ⇒ kill-vector
  état 3-NIVEAUX concret {a: {b: Map, c}, d} : st.a.b.count()/sub = st.a/{b, c} = st.a.

- **Revue S2 R6 (DIRTY → fixée, streak 0)** : 2 MINOR — (1) le gate R5 était TROUÉ (where/
  Set.map non gatés ; composites MONO-cellule record{a}/vec(κ,1) passaient les checks kc≠1)
  ⇒ règle UNIFORME structGate : toute op exposant une clé/valeur STRUCTURÉE (variant/record/
  vec/container) hors du container = tranche ENSEIGNÉE à l'infer (lectures + binds de lambda),
  SEULE la résurrection par TEMPLATE reste légale — et getOr mono-cellule composite devient
  POSITIVEMENT réparable (le défaut bundle route le template même à vc=1, l'unsup « SCALAIRE
  exigé » était mensonger) ; (2) le chemin CONTAINER_METHODS shuntait l'anti-cascade poison
  (receveur TOP-poison → dispatch → « fonction inconnue » mensonger + dérivées par maillon)
  ⇒ court-circuit poison miroir du fallthrough historique. NIT acté : la sonde WarnNaUpdate
  reste STATIQUE (contrat), le na-propagatif non-const ne warn pas — amélioration possible.

- **Revue S2 R7 (DIRTY → fixée, streak 0)** : MAJOR — 3e route du Frankenstein ?? : les
  stateful MIXTES {m: Map, x} rendent des scan-records à champs PRÉFIXÉS (m@k0@0…) que
  contOf ne voyait pas ⇒ unflattenPrefixed (l'inverse de l'aplatissement S2.5 : les groupes
  de préfixe à signature container redeviennent des bundles container, whole-value par
  champ ; les feuilles scalaires gardent leur nz par-champ) — GARDE variant (_tag@ jamais
  désaplati : la quasi-régression variant.test a été attrapée par la gate pré-commit) ;
  MINOR — where ne gatait pas la VALEUR (élément record{key,val}) + update-marqueur à
  résultat structuré passait l'infer (couture) ⇒ structGate étendu ; MINOR harnais —
  kill-vector clé VEC dans structured() (le mutant sans 'vec' survivait).

- **Revue S2 R8 (DIRTY → fixée, streak 0)** : 1 MINOR — 4e route de la famille
  représentation-mixte : selectBundles (if/match) entre un littéral NESTÉ et un résultat
  de stateful APLATI rejetait des champs IDENTIQUES au niveau langage ({m, seen} vs
  {m@k0@0, …, seen}) — même le pur scalaire nesté ({r: {x, y}, s}) était touché ⇒
  unflattenPrefixed HISSÉ en méthode partagée (naRemedy R7 + selectBundles R8 ; per-cell
  à cond PARTAGÉE ≡ whole-value, sain) + retrait de la garde marqueur MORTE (NIT prouvé :
  mono-champ marqueur ⟹ containerSigOf ≠ null). Idiome RESET top-level testé (Map + pur
  scalaire, valeurs épinglées). La famille est close sur 4 routes : ??-bundles purs (R2),
  ??-scan-records purs (R3), ??-mixtes préfixés (R7), if/match-nesté-vs-aplati (R8).

- **Revue S2 R9 (DIRTY → fixée, streak 0)** : 1 MINOR — 5e route de la famille
  représentation-mixte : bundleEq (`==`/`!=`) ne désaplatissait pas — un état
  record-de-records PUR SCALAIRE comparé à un littéral NESTÉ (ou à un if-résultat
  désaplati post-R8) rejetait « { r@x, r@y, s } vs { r, s } » (4 variantes prouvées :
  état==littéral, évoluant, !=, if-résultat==état) ⇒ miroir R8 dans bundleEq
  (unflattenPrefixed des DEUX côtés ; variants _tag@ et containers purs intouchés —
  gardes internes). 1 MINOR harnais — deux mutants NON-équivalents d'unflattenPrefixed
  survivaient (tous les mixtes testés avaient le container en TÊTE + UNE feuille) :
  (a) leaves.find→leaves[0] tué par {x, m, y} 2-feuilles valeurs divergentes ;
  (b) itération order→groups-first tué par {seen, m} feuille-AVANT-container
  ([1,2,3,0,0,0] épinglé). La famille est close sur 5 routes : ??-bundles purs (R2),
  ??-scan-records purs (R3), ??-mixtes préfixés (R7), if/match (R8), ==/!= (R9).

- **Revue S2 R10 (DIRTY → fixée, streak 0)** : 1 MINOR — 6e route de la famille
  représentation-mixte : `with` sur un résultat de stateful/scan — l'infer accepte
  ([With] ne gate que kind ≠ record), le lowering tombait dans la branche défense
  « with hors record/kernel-record » (au commentaire mensonger « jamais atteint ») ;
  le jumeau par if-résultat marchait (dépendance à la représentation prouvée, 3
  scénarios exécutés : scalaire pur, mixte champ scalaire, mixte champ container) ⇒
  miroir R7/R8/R9 dans le case With : asRecordBundle (scan/gscan) + unflattenPrefixed
  AVANT la branche record — les feuilles scalaires ET le champ container entier
  redeviennent adressables ; sampled bundle-idempotent, aval projField/containerOp
  inchangé. Kill-vectors : plat, record-de-records (feuille + sous-record remplacés),
  mixte (scalaire remplacé / container ENTIER remplacé), jumeau if≡direct, stateful-with
  sous @1h (w.acc const toutes barres, w.m.count par unités commitées). Mutants R10 :
  M1-M4/M6/M7 TUÉS (claims R9 vérifiés), M5 (récursion groupes non-container) prouvé
  ÉQUIVALENT (les 3 consommateurs ré-désaplatissent à chaque niveau). La famille est
  close sur 6 routes : ??-purs (R2), ??-scan (R3), ??-mixtes (R7), if/match (R8),
  ==/!= (R9), with (R10).

- **Revue S2 R11 (DIRTY → fixée, streak 0)** : 1 MAJOR + 3 MINOR, convergents avec un
  audit interne parallèle (balayage complet des sites `op === 'record'`).
  F1 MAJOR — 7e route : match SCALAIRE à bras na + corps scan-record → select FORGÉ,
  valeurs fausses SILENCIEUSES 3 moteurs (is_some(r)=0 vs 1 ; la isBundle locale ratait
  scan/gscan — classe R45-Z6) ⇒ fix RICHE : miroir exact de la garde na du match VARIANT
  (selectBundles) ; la tranche « bras record hors tranche v1 » est LEVÉE — son « même loi
  que if » était périmé depuis T6b/R8 (le if sur records marche). F2/F3 — 8e/9e positions :
  seed (`stateful(s1, …)`) et pas (`(p, bar) -> other`) nourris par un stateful NU —
  unsup mensongers, jumeaux par-champ verts. F4 — `with { m: Map.empty(N) }` : l'infer
  (kind-preserving) accepte, la lecture mourait au lowering ⇒ le with devient site
  DONNEUR (§5.2) : expandMarkerLike (hissé de selectBundles), idiome RESET-par-with
  vivant, écriture post-reset testée, N discordant rejeté à l'infer (N-rigide).
  En corrigeant : 10e/11e positions trouvées par l'audit interne — la racine de SONDE
  (probeRoot) et son champ (probeField) lisaient fields/sig sans matérialiser (le pas NU
  sur seed-marqueur donnait « ne CONCRÉTISE pas » mensonger, jumeau littéral vert).
  **Helper `normBundle` HISSÉ** (matérialiser scan/gscan + unflattenPrefixed) — le patron
  devient greppable ; sites refactorés : With, seed, root, probeRoot, probeField (les
  sites R7-R9 gardent leur flux propre, scellés-testés). Kill-vectors : is_some épinglé,
  routage na trouée (barre 3), mixte whole-value, jumeau if ≡ match colonne à colonne,
  seed/pas nus purs+mixtes gelés barre 0, sonde stf5≡stf6, RESET-par-with + écriture.
  Positions closes : 11 (R2 ??-purs, R3 ??-scan, R7 ??-mixtes, R8 if/match-bras-bind,
  R9 ==/!=, R10 with, R11 match-na + seed + pas + probeRoot + probeField).

- **Revue S2 R12 (DIRTY → fixée, streak 0)** : 1 MINOR unique — le donneur `with` (R11 F4)
  était PLAT : un marqueur C.empty NESTÉ dans le littéral de remplacement
  (`st with { a: { b: Map.empty(2), c: 5 } }`) survivait en silence dans le record — la
  lecture perçait l'invariant « l'infer gate en amont (défensif) » (:1334, message devenu
  mensonger), l'écriture aval le concrétisait en silence, le jumeau if marchait
  (selectBundles récurse). Fix (option a du rapport) : `expandMarkerDeep` — miroir de la
  récursion selectBundles : expandMarkerLike au niveau courant sinon descente
  champ-par-champ des records alignés (variants _tag@ et containers concrets intouchés) ;
  branché au seul site `with`. Cohérence finale des 3 familles : if/match/with ÉTENDENT
  (récursif), insert-valeur/getOr-défaut/seed REJETTENT en nommant la tranche (belts
  R12-vérifiées honnêtes). Kill-vectors : reset nesté (count 0, feuille 5, d évoluant),
  écriture post-reset, jumeau if ≡ with, workaround chaîné toujours vert.
  R12 a aussi VERT : 8 angles match-na (kernel-records, 2 marqueurs, 2 bras na, @1h
  byte-id), chaîne stateful³, sonde fam-discordante → infer, with-marqueur ×9 angles,
  mutants normBundle M-A/M-B/M-C TUÉS, **chasse 12e position : grep élargi, chaque hit
  classé, AUCUNE 12e position dans dag.ts** (vec/variant-en-état couvrent :1867/:3164/
  :3294 par F5 ; plot couvert par presentable=false ; naLike re-normalisé par ses 3
  consommateurs).

- **Revue S2 R13 (DIRTY → fixée, streak 0)** : 2 MINOR + 1 MINOR harnais — sites DONNEURS
  adjacents (unsup mensongers sur programmes infer-légaux, zéro valeur fausse silencieuse).
  F1 — le const-fold du if/ternaire court-circuitait les donneurs : bras pris MARQUEUR
  jamais confronté à son frère (l'infer joint ⊥⊔concret) ⇒ l'AUTRE bras s'abaisse en
  SONDE (swap-restore, pins S2.5, inProbe) et expandMarkerDeep étend ; sonde échouée
  (code mort hors-tranche) = comportement d'avant (pass-1 préservé) ; cond STATIQUEMENT
  na + bras bundles rendait cst(NaN) scalaire (violait « if à cond na dégrade en vide
  canonique » côté statique) ⇒ naLike(normBundle(concret)) / 2 marqueurs = marqueur
  VIVANT (miroir runtime) / records purs = tout-na (aligne le legacy « projection hors
  record »). S13b — charge de ctor variant MARQUEUR entrait telle quelle ⇒ ctorValue
  devient DONNEUR : la table ctors exportée par l'infer gagne les kinds DÉCLARÉS des
  charges (`payload` — structurelle, R23-safe, jamais une nodeAnn) ; expandMarkerFromKind
  (récursif : container direct + record-contenant-container apparié par NOM) ; discordant
  = inchangé (l'aval parle). m2 harnais — mutant « garde _tag@ retirée » : POST-fix S13b
  il devient DÉFENSE PURE, preuve structurelle : aucun producteur ne place un marqueur
  sous _tag@ (ctorValue étend à la construction ; naLike/selectBundles/rebuildLike n'en
  produisent jamais ; les états ne portent pas de variants — belt R4-Z3) — équivalent,
  documenté comme le mutant (iii) container-sig. Kill-vectors committés : 3 formes de
  fold + nesté + cond-na containers/records + 2-marqueurs-vivant + charge nue/nestée/
  concrète/donneur-aval. R13 a aussi VERT : fix R12 sous 14 angles (multi-sous-records,
  sibling-marqueur vivant, kernel, @1h, fuzz 48 programmes byte-id 3 moteurs + O0≡O3),
  mutants R12 (i) tué / (iii)(iv) prouvés équivalents.

- **Revue S2 R14 (DIRTY → fixée, streak 0)** : 3 MINOR + 1 harnais + 1 NIT doc.
  F1 — chemin cond-na du fold R13 : `naLike(normBundle(bras))` ne confrontait pas au
  frère — un marqueur NESTÉ du bras survivait (naLike d'un marqueur ≡ marqueur) ⇒
  expansion CROISÉE avant naLike (`naLike(expandMarkerDeep(normBundle(t), normBundle(f)))`)
  quand les 2 bras sont bundles ; 2-marqueurs-même-champ VIVANT par construction ; un
  seul bras bundle = sonde-échouée (doctrine R13, résiduel honnête). F2 — charge de ctor
  container à clé/valeur STRING : infer accepte (⊥ coercible, string admis-décl §4),
  cellCountOf=null refusait l'expansion EN SILENCE → marqueur sous _tag@, lecture au
  défensif mensonger ⇒ expandMarkerFromKind rend null + unsup NOMMANT la tranche
  string-container (miroir « string dans le dataflow ») ; ctorValue propage. F3 harnais —
  les mutants sonde-sans-swap-restore et sans-inProbe survivaient (aucun test de sonde
  ÉCHOUÉE) ⇒ 2 kill-vectors committés : frère F5-unsup jeté (compile 0-unsup, donneur
  aval = 1) + cause F5 PRÉSERVÉE à la vraie référence. NIT doc — la note m2 R13
  (« aucun producteur ») était FAUSSE dans sa prémisse : ctorValue ÉTAIT ce producteur
  sur la route string (F2) ; POST-F2 la route est fermée (unsup tranche) — l'équivalence
  m2 redevient structurelle : ctorValue étend ou unsup, jamais un marqueur sous _tag@.
  **F4 (adjacent PRÉ-EXISTANT S2.2, RELAIS OWNER OUVERT)** : warm-up fantôme @ — une
  écriture const sur container à cellules const est engloutie par le clkagg aval
  (`Map.empty(2).insert(5,5).count() @ "1h"` = [0,0,0,1,…] ; le scalaire const 7 @ = 7
  partout ; jumeaux vide-écrit/select-runtime = [1,1,1,…]). Valeur fausse bornée au
  warm-up @, 13e position côté domaine ; fix candidat = exemption sampled() par cône
  PAR-RUN (aucune source/kernel/delay/scan/clkagg transitif, mémoïsée) — LOI de
  sémantique @ à trancher owner (touche le cœur sampled partagé) ; les rounds R15+
  traitent F4 comme ACTÉ-en-attente, pas un finding.

- **Revue S2 R15 (CLEAN, streak 1/2)** : ~92 scénarios + 44 paires métamorphiques (graine
  0x15b4d : na-statique≡na-runtime, fold≡runtime, with≡if, ctor≡vide-concret, nz≡??) +
  6 mutants — zéro finding. Notes actées : mutant `markerish(tN)` ÉQUIVALENT-prouvé
  (naLike d'un marqueur reconstruit le marqueur — redondance d'intention) ; asymétrie de
  langage ASSUMÉE (ctor = donneur → match-bind au kind déclaré compile ; lecture nue sur
  ⊥ = ErrArg crisp — cohérent spec).

- **Revue S2 R16 (CLEAN — ROUND SCELLANT, streak 2/2)** : relecture spec LIGNE À LIGNE
  avec table phrase→témoin (T: tests scellés / P: exécutés au round) ; hostiles
  numériques vierges (N=1 ×20 sondes, dénormaux 5e-324/ε tri exact, valeur −0 PRÉSERVÉE
  au byte — canonicalisation clés-seules conforme, ±Inf clés légales, NaN-payload custom
  jamais stocké/sorties canoniques, update(k,f→na)=RETRAIT — loi entry-API complète,
  chaînes 24 ops zéro dérive) ; goldens re-mesurés tous verts + budget ErrTotal
  structuré ; éditeur ciblé (M-doc 0 membre sans fiche, signature-help, complétions) ;
  décimal 15 routes fermées zéro traversée (incl. ctor-donneur, with-marqueur,
  fold-const) ; stress L2 : stateful Map(16) + reset with-marqueur ×15 + 200 barres à
  trous/+Inf ≡ RefMap au byte ×8 colonnes, 647 nœuds, puis @1h gscan 66 unités
  (remplacement-à-plein inter-unités) ; fuzz graine vierge 0x9160F5 36 programmes.
  4 moteurs (batch≡wasm≡live + O0≡O3) partout. NITs consignés (non-scellants) :
  commentaire test budget « 1395 » → réel 1389 (amélioration) ; coût insert N=64
  CONCRET ≈1224 (~19/slot) vs formule indicative §6 (le ≈700 = 1er insert sur marqueur,
  CSE massif) — à porter à la re-mesure S5 ; mask/sortBy/take sur container = rejet
  classe générique pré-existante (messages non « enseignés », zéro valeur).

## ★★ SCEAU S2 Map/Set — ACQUIS 2-CLEAN (R15 + R16, tip `dabd3b293`) ★★

16 rounds au total (R1-R14 DIRTY fixés immédiatement, R15+R16 CLEAN consécutifs).
Patron représentation-mixte : 16 positions closes, helper normBundle greppable, sites
donneurs complets (if/match/with/fold-const/ctor). Seul relais ouvert : F4-R14
(warm-up @ des containers const — LOI sampled()/cône par-run, owner).

## LOT F4-LOI par-run — IMPLÉMENTÉ (ruling owner 2026-07-17 : option (a))

**La loi** : sous @, un nœud au cône PAR-RUN (feuilles {const, input, dec} — la politique
feuille EXISTANTE de sampled()/R7-Z6 — et intérieurs PURS {bin, neg, not, cmp, logic,
select, nz, math, record, proj} exclusivement, deps ET paramDeps) est EXEMPTÉ
d'échantillonnage : sa valeur d'unité ≡ sa valeur (identité sémantique), et le clkagg
fabriquait un na de warm-up FANTÔME (R14 F4 : `Map.empty(2).insert(5,5).count() @ "1h"`
= [0,0,0,1…] vs jumeau const-foldé [1,1,1…] — dépendance à la ROUTE du const-fold).
`isPerRun` : allowlist FAIL-CLOSED (op inconnu = bar-dépendant, jamais une fausse
exemption), mémoïsé, parcours itératif post-ordre. **Knobs = SOTA sans politique neuve** :
input était DÉJÀ par-run au niveau feuille — la loi le rend transitivement cohérent
(`Map.empty(2).insert(k, k+1).get(k) @ "1h"` = visible dès la barre 0).

**Barrière LOI §9 (le point dur, R11-Z7)** : les chaînes à COUVERTURE NA (??/nz/match-na)
restent NA-TENUES au warm-up (LOI §9/§11 SCELLÉE flux-analyse, bloc ≡ lié épinglé octets) —
leur forme LIÉE l'implémentait par le clkagg aval que l'exemption aurait retiré. Résolution :
`law9Roots` — clockNaHold (l'entonnoir unique des 3 sites §9) TAGUE sa racine quand
ctx=null/inScanBody ; `isPerRun` s'arrête à la barrière. §9 prime sur les FORMES, par-run
couvre les réseaux SANS forme de couverture. Garde d'élision (feuilles nues jamais taguées).
Bord accepté documenté : collision CSE inter-provenances (tag-après-consommation possible,
par-site, graphe figé, jamais une divergence 3-moteurs). R11-Z7 passe AU BYTE.

Test committé « F4-LOI par-run » : marqueur/écrit-retiré/fold-if IDENTIQUES [1,1,…],
knob 6 dès barre 0, Set const, bar-dep INCHANGÉS (clé close [0,0,0,1…], clé sma 2-unités),
scalaire const nu 7. Gate : 1551 tests 1545 pass 0 fail (R11-Z7 compris) ; clock.test 30/30.

- **Revue F4-R1 (DIRTY → fixée, streak 0)** : 2 MAJOR + 1 MINOR + 2 harnais + 1 NIT.
  MAJOR-1 (introduit par F4) — le chemin BUNDLE de clockNaHold ne teignait que la racine :
  les cellules du hold (selects de selectBundles), privées du clkagg d'opérande que
  l'exemption a retiré, refabriquaient un clkagg PARASITE (+1 unité) à la re-consommation —
  4 formes exécutées dont un match-variant routant le bras `_` sur le na paresseux
  (VALEUR FABRIQUÉE 0, 3 moteurs d'accord, classe R9-Z4) ⇒ `taintDomainDeep` (teinte
  récursive de chaque cellule, miroir du fix scalaire R11-Z7). MAJOR-2 — getOr HORS
  entonnoir §9 : (a) pré-existant, le DÉFAUT fuyait au warm-up en forme bloc (maladie
  R11-Z1 jamais couverte pour getOr) ; (b) nouveau, les orthographes `m.getOr(k,d)` et
  `nz(m.get(k),d)` divergeaient sous @ ⇒ les DEUX chemins de getOr (scalaire + composite
  template) routent par clockNaHold — byte-identiques, défaut ne fuit jamais. MINOR-1 —
  tagLaw9 : `perRunMemo.clear()` (delete(id) seul laissait un mémo ANCÊTRE périmé exempter
  une consommation post-tag ; post-MAJOR-2 la fenêtre se referme structurellement — le
  clear() est la ceinture). Harnais : kill-vectors committés — sma(7.0,2)@ épinglé
  [na×3,7…] (tue kernel∈PURE) ; granularité tag/ancêtres. NIT prose : mutants (i)
  paramDeps = défensif-par-construction (paramDeps ≠ ∅ seulement kernel/gkernel, hors
  allowlist) ; (iv) garde d'élision et (vi) record∈PURE = équivalents-par-inatteignabilité
  (aucune racine feuille n'atteint tagLaw9 ; aucun cône PUR ne porte un dep record
  bar-dépendant sans être dénié par ses feuilles) — défense en profondeur, témoignabilité
  non survendue. Vert R1 : frontière du cône op par op, §9 scalaire bloc≡lié à l'octet,
  stateful/scan pré≡post byte-exact, teinte domaine, perf 7 ms / 2009 nœuds, O0≡O3+wasm.

- **Revue F4-R2 (DIRTY harnais → fixée, streak 0)** : 0 défaut comportemental (~50
  scénarios byte-id 3 moteurs + O0≡O3, bloc≡lié à l'octet partout) ; 3 MINOR harnais —
  3 des 4 mutants des fixes R1 survivaient à la suite : (H-1) taintDomainDeep
  non-récursif (les 4 formes committées étaient PLATES) → kill-vector record-de-records
  profond ; (H-2) getOr COMPOSITE sans hold (seul le scalaire était couvert) →
  kill-vectors présent/absent bloc≡lié ; (H-3) clear→delete — et le témoin CSE
  inter-provenances est RÉEL (le nz interne `usable` d'un map per-run, canonKey k+0,
  CSE-partagé avec une forme ?? utilisateur : pré-tag exempté [1,…], post-tag barrière
  [0,0,0,1…]) ⇒ la prose R1 « la fenêtre se referme structurellement » était FAUSSE au
  sens strict — le clear() est LOAD-BEARING (corrigée ici et au commentaire code, témoin
  GRAVÉ en test = doc vivante du bord par-site). Vert R2 : holds profonds 3 niveaux,
  vc=2, hold×3-lecteurs, hold-de-hold, teinte ne fuit pas hors @, 2 gates indépendants,
  getOr composite/inScanBody/défaut-bar-dep/chaîné, update lu+exécuté (pas de nz caché),
  floorKey/ceilKey/first/last/expandMarker sous @, perf 41 ms / 2914 nœuds / 20 tags,
  fuzz 0xF4B2 25/25. Note hors-F4 : la dichotomie « réseau-sous-@ vs série-liée-
  échantillonnée » sur un COUNT lié est PRÉ-EXISTANTE (byte-identique base pré-F4,
  présente sans ??) — hors loi §9.

- **Revue F4-R3 (CLEAN, streak 1/2, Opus)** : 7/7 mutants tués par les témoins committés
  (H-1 R2 prouvé UNIQUEMENT-load-bearing ; law9-check mid-cône load-bearing — V2 tué par
  la projection profonde) ; 7 angles vierges A1-A7 (trous × §9 × per-run avec Inf=présent ;
  témoin CSE ordre INVERSE = order-déterministe, bord owner-accepté ; law9 × sonde S2.5 ;
  expandMarkerDeep × hold ; §9 imbriquées ; getOr² ; L2-réaliste oracle à la main EXACT) ;
  table bloc→témoin SANS orphelin.

- **Revue F4-R4 (CLEAN — SCELLANTE, streak 2/2, Opus)** : pack/verify round-trip
  (2 lowerings byte-identiques, buildFluxPack→verifyPack verifiable:true, pack pré-F4
  rejeté « toolchain antérieure » = la recompile-provenance voulue) ; live × horloge
  dégénérée (bucket unique : per-run visible/§9 na-à-jamais/défaut jamais fui) ;
  gscan/stateful/gkernel/gdelay × per-run PARTAGÉ 2 mondes, 5 moteurs byte-id ; hostiles
  (dénormal/−0/±Inf/max-double byte u64 préservés à travers l'exemption ; na canonique
  0x7ff8 zéro payload) ; échelle 150 sinks/1757 nœuds, clear()-par-tag NON superlinéaire ;
  surface units hors-worktree (notée) ; 7 mutants vierges — 5 tués, V2 (ordre des checks)
  et V3 (tagLaw9-feuilles) prouvés ÉQUIVALENTS (0 feuille n'atteint tagLaw9 sur toute la
  suite — valide le NIT R1(iv)) ; relecture ligne à ligne (diamants/deps-vides/paramDeps/
  acyclicité) ; fuzz 0x4A7C3E11 40/40 ; métamorphique per-run ≡ const byte-exact 35
  paires ; PARTITION PROUVÉE : lectures (count/get/has/minKey) = per-run visibles,
  remèdes (getOr/nz/??) = §9-tenus uniformes — l'asymétrie get/getOr est INTENTIONNELLE
  (getOr = forme de couverture, ≡ nz(get) aux octets).

## ★★ LOT F4-LOI par-run — SCELLÉ 2-CLEAN (R3 + R4, tip `b565186b8`) ★★

4 rounds (R1 2-MAJOR fixés, R2 3-harnais fixés, R3+R4 CLEAN Opus). La LOI : par-run
transitif exempté de sampled() (fail-closed), knobs par politique feuille existante,
barrière law9Roots (§9 prime sur les formes — clear() LOAD-BEARING, témoin CSE gravé),
taintDomainDeep (cellules des holds bundle), getOr dans l'entonnoir §9 (≡ nz(get)).

## ▶ S3 Tree — EN COURS (plan ultrathink : `docs/S3-TREE-PLAN.md`)

Plan détaillé pré-validé (préparé pendant le sceau S2, ratifié au kickoff) — décisions
clés : (0) AMENDEMENT as-built §3 « fc des slots libres = na » = bit de vivacité O(1)
harmonisé M1 (sinon triple incohérence isEmpty/count/isFull démontrée via orphelins) ;
(2) brique eulerTourNet partagée ≈24N² (pile explicite, ≤3N mouvements, CSE inter-ops) ;
(3) fold/scanUp = shift-reduce sur le tour (jamais fixpoint N⁴) ; (4) structGate uniforme
κ composite + seed-template scanDown/Batch, fold/scanUp R SCALAIRE v1 ; (5) tree.map peut
créer un VIVANT-na (vivacité = fc-bit, jamais isSome(valeur)) ; (6) insertChild PREPEND
pinné + insertChild(na)=inchangé (racine via unfold — idiome RESET cap-N :
`Tree.unfold(v, s -> {value: s, kids: []}, N)`) ; (7) node() free-list index croissant,
kid-liens via défauts DU kid (R2 F8) ; (8) unfold BFS FIFO ⇒ frères CONTIGUS ;
(9) budget honnête tour-ops N≤8-10, kid-batch 6N³ N≤6-8, treemap N=7 ;
(10) sous-commits S3.0→S3.6, gate verte à chacun, sceau 2-CLEAN (reviewers Opus).

### État S3 précis (handoff de reprise — 2026-07-18)

**FAIT (tout committé/mergé game-draft, gate verte à chaque commit)** :
- S3.0 `6a5be9be7` : kind Tree(κ,N) N-rigide + treeCellNames/cellCountOf/marqueur/sig
  anti-forgerie + resolveKind + FieldPlan élargi + compte-par-noms de la sonde.
- S3.1a `ff631aa81` : Tree.empty + treeCall/treeOp occupation FC-BIT (count=Σ isSome(fc)
  3N ; isEmpty rt ; isFull fh) + root + FIX trou pré-existant S2 (précédence user-decl
  au membre-nullaire-qualifié `Map.A`).
- S3.1b `16bbb5e05` : Tree.node VARIADIQUE (remap défauts-du-kid, kid vide sauté,
  free-list croissante, x-na→vide) + Tree.unfold BFS (file FIFO positions STATIQUES,
  refus value-na = trou threadé) + flatCells uniformisé (belt dec) + 4e gabarit container
  clôture décimale.
- S3.2 `77946cedb`+`a435eca56` : eulerTourNet (cur/mode+pile, ≤2N+1 pas, enterVal/spAt/
  leaveVal=POST-ORDRE) + children (chaîne 3N²) + parent (marche-aînés POINT FIXE 4N²) +
  depth + flatten + insertChild (probe fc-RAW orphan-proof, PREPEND pinné,
  record{tree;node}) + prune (latch inSub — clear `<=` PAS `<` [le frère !], libération
  post-ordre EXACTE fh'=h, ABA démontré). ⚠ fiches M-doc = MEMBRES DE NAMESPACE seulement.
- S3.3 `e5e4ede76` : tree.map (masque fc-bit, liens VERBATIM node-ids 0-nœud, vivant-na
  pin) + fold/scanUp (shift-reduce SENTINELLE-PARALLÈLE sur leaveVal ; kids = au-dessus
  de la dernière sentinelle ; OPT gather q>j −35 % ; fold(vide)=na PIN) + infer
  passe-SONDE kidResults (⊥→R1, diags jetés) ; R composite = pont scanDown-seed.
- S3.4 `e09809de5` : scanDown (pile d'accs, racine=seed, C composite template) +
  scanDownBatch (pile de LOTS + rang O(1)/pas ; CONTRAT SCELLÉ count==nbKids ET
  pushPos==nbKids, sous-arité/trou-compensé REJETÉS→seed, racine REÇOIT seed) + ns tree
  minuscule (interception, ombrage R1 F9 env+types 2 côtés, 7 fiches M-doc, OVR
  lambdas-cata) + FLAGSHIP treemap-1D [0,0,0,1] N=4 3014n + frontière N=6=6870n ErrTotal.

**Suite tests** : collections-tree.test.mjs (13 tests) — harnais run3 EXACT (3 moteurs
u64). Frontières budget GRAVÉES en tests (prune+flatten N=7 ; chaînage cata N=6).

**S3.5 FAIT `7be001411`** : naRemedy probe ?? PAR FAMILLE (tree = nz(rt,N)≠N — le piège
ns/fh-SOME du vide canonique fermé, épinglé « tree-VIDE ?? tb = tb ENTIER ») ; treeOp
laisse passer insertChild sur MARQUEUR (donneuse §5.2, miroir isWrite S2 — la sonde S2.5
concrétise un seed Tree.empty ; l'arbre reste VIDE à jamais, racine = unfold, pin
honnête) ; état inter-barres COMPLET : stateful {t: Tree, x} croissance [2,3,4,4]
rejet-plein, gscan @1h [0,0,0,2,2,2,3,…] byte-id (count crisp jamais na, convention Map
R10) ; routes if/==/N-rigide épinglées. 14 tests collections-tree.

**▶ S3.5 RÉSIDU (plié dans S3.6)** :
1. stateful {t: Tree(num,N), x: num} : S2.5 hérite via containerSigOf-tree (flatOne/
   rebuildLike/projField/bindPat pattern-agnostiques) — VÉRIFIER les chemins @ terminal
   (`t@fc0@` split/regroupement) ; sonde marqueur-tree seed (probe : donneur = insertChild
   — le pas doit concrétiser sinon message sonde honnête) ; gscan @1h byte-id.
2. ⚠ PIÈGE naRemedy/?? : l'occupation whole-value d'un TREE = nz(rt,N) ≠ N PAR FAMILLE —
   JAMAIS isSomeNet-des-cellules (le VIDE canonique a ns=i+1/fh=0 SOME ⇒ un ?? sur tree
   vide ne fallback-erait JAMAIS avec la probe actuelle contOf/isSomeNet). Brancher la
   probe par famille dans naRemedy (et vérifier selectBundles/expandMarker — fam tree déjà
   couverte par sig ; l'expandMarkerLike marche [kCells null ⇔ marqueur ✓]).
3. 5 routes représentation-mixte TRANSPOSÉES tree (??-purs/??-scan/??-mixtes/if/==) —
   == record-contenant-tree = ⊤ infer (leafEq cmpEq fallthrough ✓ vérifier test).
4. Éditeur : complétions Tree./tree. suivent mécaniquement (tables) — vérifier gate.
**▶ S3.6 À FAIRE** : fuzz vs RefTree JS (pool miroir : insertChild PREPEND, prune
post-ordre-LIFO, unfold BFS, node offsets — byte-compare flatten+children+depth par pas,
mulberry32) ; goldens de compte de nœuds par op + re-mesure table §6 (tour ~24N² réel) ;
handoff final ; audit deferred (grep TODO/tranches) ; PUIS SCEAU S3 2-CLEAN (reviewers
OPUS séquentiels, pins md5, protocole §10 — kill-vectors exécutés, mutants prouvés).
**Puis S4 Deque (plan §S4 note) → S5 conversions/clôture campagne (sceau final 2-CLEAN
sur le diff ENTIER + push, JAMAIS merge sans GO owner).**

**S3.6 FAIT** : FUZZ seedé 12 programmes vs oracle RefTree JS (miroir EXACT du pool :
fc-bit, PREPEND, prune post-ordre-LIFO, unfold positions statiques — byte-id 3 moteurs ≡
oracle sur count/root/flatten) ; GOLDENS de nœuds PAR OP (bandes absolues ±40 %,
re-mesure §6 à N=4 : count 106 · root 14 · children 166 · parent 220 · depth 640 ·
flatten 660 · insertChild 170 · prune 843 · map 106 · fold 1408 · scanDown 956 —
la dérive quadratique casse le test) ; audit deferred 0 TODO. 16 tests collections-tree.

- **Sceau S3 R1 (DIRTY → fixée, streak 0, Opus)** : 1 MAJOR — le `rang`-parmi-frères de
  scanDownBatch (comptabilité de deltas de pile) était DOUBLE-INCRÉMENTÉ au pop-then-side :
  tout enfant de rang ≥ 1 suivant un frère À SOUS-ARBRE recevait na (le treemap usuel
  root→[A(sous-arbre), B] cassé — offset de B na). Fix STRUCTUREL : APPARIEMENT PAR SLOT —
  pile kidSlots parallèle au lot, acc(X) = l'élément dont le kidSlot == X ; le contrat
  « par index » est honoré par construction (ret[j] ↔ children[j] figé au push) et les 2
  défauts LATENTS du même bloc (pop multi-niveaux non géré, off-by-one de restauration)
  meurent avec la comptabilité. Kill-vectors : repro [0,1,2] + treemap réel offset=2 +
  frontière budget batch N=5 structurée. NIT-1 tranché par DOC : map((v) -> na) à corps
  statiquement ⊥ bloque les LECTEURS à l'infer — JUSTIFIÉ structurellement (el ⊥ ⇒
  gc/stride inconnu ⇒ les offsets des blocs fc/ns/rt illisibles) ; l'asymétrie avec
  Map.map((v)->na).count() est STRUCTURELLE (Map garde le stride |K| de sa clé concrète) ;
  le chemin réaliste (na conditionnel) garde el=num et vit. NIT-2 (mask sur containers,
  hérité S2, message lowering) : hors périmètre S3, consigné.

- **Sceau S3 R2 (CLEAN, streak 1/2, Opus)** : mutants du fix (a)(b)(c) TUÉS 0-survivant ;
  preuve par mutant-compteur (le kill-vector garde la régression — l'étoile seule était
  aveugle) ; slot-vs-index discriminé (prepend ordre inversé) ; slots non-contigus
  post-prune ; cascade [0,1,2,3] ; per-run×tree @1h cohérent F4 ; fuzz single-parent.
  NIT doc plan (kids: [] → [na]) fixé `b8c05e319`.

- **Sceau S3 R3 (DIRTY → fixée, streak 0, Opus)** : 1 MINOR — le prédicat `structured` de
  containerCall (S2) OMETTAIT 'tree' : un Tree en VALEUR de Map tombait sur l'unsup
  DÉFENSIF du lowering au lieu de la tranche ENSEIGNÉE à l'infer (invariant structGate R6
  uniforme violé — même classe que R5 variant-nullaire et R7 clé-VEC ; 0 impact
  correctness, la COUCHE d'erreur seule) ⇒ fix 1 ligne (`|| k.k === 'tree'`, miroir
  structuredEl) + NIT keyReject (tree en clé = motif 'hidden', pas 'no-cells') +
  kill-vector committé (6 ops exposantes → infer ; clé-tree → cachée ; getOr-template
  exécuté présent/absent). R3 a aussi VERT : plein→prune→RESET-dans-if free-list
  cohérente à travers le select ; dénormales byte-préservées ; valeurs toutes-identiques
  (l'appariement matche des SLOTS) ; chaîne N=8 depth+flatten sous budget ; stateful
  {m: Map, t: Tree, n} DEUX containers aplatis S2.5 ; décimal scanDown/Batch/λ/kid-seed
  fermés ; parité éditeur ; mutants vierges tour/remap/enterRank 3/3 tués ; témoins §3.5
  (type récursif ErrTotalType, pont, cata-du-vide, borne-N).

- **Sceau S3 R4 (DIRTY → fixée, streak 0, Opus)** : 1 MINOR HARNAIS — l'assertion du
  kill-vector R3 « clé-tree rejetée » passait par le keyGate RUNTIME, qui rabat
  « représentation cachée » et « 0 cellules » sur le MÊME message ⇒ le mutant revert de
  keyReject (case tree → 'hidden') SURVIVAIT. Fix : assertion sur le chemin type-DÉCLARÉ
  (`record W { m: Map(Tree(num, 2), num, 4) }` → `/représentation CACHÉE/`,
  motif-sensible) `9d528d41c` — delta = fichier de TEST seul, code source byte-identique.
  R4 a aussi VERT : mutant structured-tree tué ; honnêteté couche-d'erreur ; symétries S2
  (update/getOr/with-reset sur tree) ; programmes chaînés ; fuzz 90 programmes.

- **Sceau S3 R5 (CLEAN, streak 1/2 frais, Opus)** : fix-harnais R4 tué par les 2 voies ;
  Tree(dir/color) round-trip ; def per-N (h(t8)=8 remplissage BFS, 0 contamination
  entre Ns) ; SSA no-alias ; SELECT FORMES-MIXTES (chaîne vs étoile même N, chemins if ET
  match, children(0) prouve la cohérence PER-CELLULE des liens fc/ns aux barres
  frontières) ; scanUp handles recyclés (oracle main [102,101,99], ABA) ; getOr
  N-mismatch ErrDim ; stress composite stateful 12 barres insert/prune/rejet-plein
  byte-id RefTree. Note méthodo : 3 oracles du REVIEWER étaient faux — le moteur avait
  raison à chaque fois. Gate 1565/0 fail, code byte-identique depuis R3-fix.

- **Sceau S3 R6 (CLEAN — SCELLANT 2/2, Opus)** : AUDIT BLOC→TÉMOIN du diff S3 ENTIER
  (14 blocs fonctionnels — treillis/cellules/marqueur/resolveKind/treeCall/treeCtorCall/
  node/unfold/treeOp-par-case/eulerTourNet/naRemedy-rt/FieldPlan-sonde/structGate/
  batch-slot — CHACUN apparié à un témoin committé exécutable, 0 bloc orphelin,
  0 divergence) ; pack/verify verifiable:true + 2 lowerings BYTE-IDENTIQUES (packHash
  déterministe) ; live × horloge dégénérée (bucket unique jamais clos : count crisp
  [0,0,0], scalaire clocké na jusqu'au commit — convention Map R10 ; arbre const per-run
  visible barre 0, LOI F4) ; perf sanity 1.3-2.1 µs/nœud de 1408→2300 nœuds (0
  quadratique accidentelle) ; mutants VIERGES : unfold scatter-pos, insertChild fh-pop,
  needForm ⊥ → 3/3 TUÉS + 2 survivants PROUVÉS ÉQUIVALENTS (~310 programmes × 4 graines :
  `hit` drop-ok doublé par qLen-advance+alloc ; défaut ns j+1→j atteignable que sur
  cellule na qu'un arbre concret ne porte jamais) ; fuzz graine VIERGE 60/60 + 4 graines,
  oracle élargi depth/parent ; 5 lois MÉTAMORPHIQUES neuves byte-exactes 3-moteurs
  (map(id)≡id, map∘map≡map(∘), fold(+)≡Σflatten, insertChild prepend, prune
  count−|sous-arbre|).

**★★ S3 Tree SCELLÉ 2-CLEAN (R5+R6 frais ; 6 rounds : R1 MAJOR batch-slot, R3 MINOR
structured-tree, R4 MINOR harnais — chacun fixé + kill-vector gravé).** Pins scellés @
`9d528d41c` : dag.ts `4118014b84e7bb381e4bfeac5c1a6724` · infer.ts
`af7ebd91541aefd25543990c2b6ea213` · collections.ts `ed6e6b2d66a8eb9728e80ca038fcb94c` ·
collections-tree.test.mjs `bdc24c6da783b53627f5692943dcf4a1` (+ commit doc du sceau
par-dessus). 18 tests collections-tree, gate 1565/0 fail.

### État S4 précis (handoff de reprise — 2026-07-18)

**FAIT (tout committé, gate verte VÉRIFIÉE à chaque commit — leçon S4.3 : jamais chaîner
gate `&&` commit, le grep masque l'exit ; gate en étape séparée, LIRE les compteurs, PUIS
commit)** — plan ultrathink = `docs/S4-DEQUE-PLAN.md` (D-1…D-14) :
- S4.0 `0ab404c60` : kind {k:'deque';el;n} + treillis N-RIGIDE (4 sites kinds.ts) +
  dequeCellNames e-bloc+hd@/ln@ + cellCountOf N·|G|+2 + MARKER_RE + containerSigOf (suffixe
  hd@/ln@ discriminant vs tree rt@/fh@) + resolveKind + gates PROACTIVES leçon R3
  (structured ×2 + keyReject 'hidden' + **structuredEl UNIFIÉ — l'énumération dupliquée de
  flatten avait dérivé**) + sonde FieldPlan 4-familles + present.ts total.
- S4.1 `a5773a921` : Deque.empty (⊥-forme) + lecteurs O(1) sur ln@ (count=nz(ln,0) crisp,
  isEmpty/isFull cmp, cap const) + peekFront/peekBack **gather NU** (canonicité D1 rend
  peek(vide)=na — det_fmod négatif ⇒ 0 match) + at(i) **fenêtre-GARDÉ** (l'alias plein-tour
  exige 0≤i<ln) + dequeCall (needForm/exposeGate structGate R6/messages API croisés) +
  dispatch infer+dag + gardes user-decl nsRecv/ctor + fiche M-doc + kill-vector
  structuredEl EXÉCUTABLE (Tree(Deque).flatten → STRUCTURÉ).
- S4.2 `8ea2945a7` : pushBack/pushFront/popFront/popBack — **UN bit ok** gate hd'/ln'/
  écriture (D-3, ln±ok arithmétique) ; push* DONNEUSES (isMarker/g2/cellAt miroir
  insertChild §5.2) ; pop* NETTOIENT (canonicité — kill-vector peekBack-post-pops lit le
  slot sale) ; plein/vide/na-scalaire INCHANGÉS silencieux ; composite tout-na STOCKÉ
  (doctrine (d) discriminante vs vec) ; naRemedy probe ln (D-10 : « deque-VIDE ?? d2 = d2
  ENTIER » — hd/ln SOME-0 = piège tree-S3.5 transposé) ; CONTAINER_VERBS 7 noms ; matrice
  wraparound (plein-tour slot réutilisé, pushFront wrap immédiat, ABA, at-garde).
- S4.3 `b028d1d92` : Deque.of(v) — compaction na-sautée **rank-prefix stable** (N nœuds +
  N² selects), hd=0, cap=N source, ordre source ; el ⊥ légal ([na] pur → lecteurs
  needForm) ; **−0 SOME byte-préservé** (piège d'oracle : 0−0.0=+0 IEEE — le −0 se fabrique
  (0−1)*0) ; fiche M-doc + OVR décimale Deque.of.
- S4.4 `45053318e` : fold/map/where — fold = dé-rotation (gather nu ×N, j≥ln na PAR
  CANONICITÉ, 0 garde) + pli ordonné front→back **na-skip par VALEUR** (D-6 : le vivant-na
  créé par map est sauté — count≠nb-pliés dans ce seul cas exotique, pinné) ; **map
  IN-PLACE slot-wise** (D-5 : hd/ln VERBATIM, N(|λ|+7) vs ~6N², vivant-na miroir tree.map,
  R composite STOCKÉ) ; where = dé-rotation + keep=isSome∧truthy0 (pred-na=FAUX S2 ;
  **kill-vector fantômes λ-constante-vraie** : sans isSome, ln gonflerait) + compaction
  PARTAGÉE compactDequeCells (of/where) hd'=0 ; briques gatherCell/deRotate hissées.
- S4.5 `30617a822` : état inter-barres — stateful croissance/rejet-plein byte-id ;
  **FENÊTRE GLISSANTE** (l'anneau TOURNE à travers les barres — hd fait des tours
  physiques via le scan) ; **PIN idiome seed-CONCRET-VIDE** : le pas d'un stateful sur
  seed-⊥ n'a droit qu'aux DONNEUSES — isFull/pop* au pas ⇒ seed
  `Deque.empty(N).pushBack(0.0).popBack()` (miroir RESET tree) ; gscan @1h count crisp
  warm-up + **??-scan fallback au warm-up** (le deque d'état VIDE → probe ln) ; per-run
  LOI F4 barre 0 ; if plat-vs-wrappé per-cell COHÉRENT ; == ErrDim ; if N-rigide ; sonde
  honnête.
- S4.6 : FUZZ 12 programmes seedés vs **RefDeque JS miroir exact** (anneau hd/ln, pops
  nettoyants, bit ok — byte-id 3 moteurs ≡ oracle, préfixe 1-push-some : le treillis ⊥ a
  ses tests dédiés) ; goldens ABSOLUS ±40 % par op (N=4 : count 18 · isEmpty 20 · isFull
  21 · cap 1 · peekFront 93 · peekBack 99 · at 104 · push+lectures 139 · pop+lectures 135
  · fold 154 · map+peek 123 · where+count 163 — **les push se mesurent AVEC lecture,
  leçon S3.6 anti-DCE**) ; frontières GRAVÉES : 8 pushes lus N=64 ≈ 2400 OK ; fold/where
  N=20 plafond (3000/3041), N=24 [ErrTotal] ; audit deferred 0 TODO ; as-built §S4 AMENDÉ
  (map in-place, coûts mesurés, idiome seed-concret-vide).

**Suite tests** : collections-deque.test.mjs (15 tests, harnais run3 EXACT 3 moteurs u64).
Gate au dernier commit : test:flux 1578/0, tsc 0, lint:layers vert.

**Différés NOMMÉS (plan as-built §S5, jamais silencieux)** : toVec (les 4 familles
ensemble en S5) ; el/seed COMPOSITE pour of/fold/where/peek/at (structGate enseigné S4
v1 — pont d.map/v.map) ; Deque.of depuis container (le pont §8 passe par toVec S5).

### Sceau S4 (6 rounds, reviewers Opus séquentiels)

- **R1 (DIRTY → fixée `9bb85ac68`, streak 0)** : [MINOR] expandMarkerFromKind — cases
  tree+deque MANQUANTES (marqueur en charge de ctor variant à kind déclaré concret ⇒ les
  lecteurs perçaient l'unsup « défensif » au message FAUX ; trou CROSS-FAMILLE hérité S3,
  jamais testé) ⇒ 2 cases miroir map/set (vide toutes-na canonique-dégradé, tranche string
  NOMMÉE) + kill-vectors 2 familles. [harnais] at alias-plein-tour jamais construit sur
  slot VIVANT (+ commentaire de test arithmétiquement faux) ⇒ kill-vector at(3)
  plein/wrappé, mutant garde-retirée PROUVÉ tué. [harnais] map-inWindow non défendu (tests
  tous sur deques PLEINS) ⇒ kill-vector map(na→some) non-plein relu fold/where (99-vs-297),
  mutant PROUVÉ tué. Le runtime était CORRECT partout (fuzz 40 indépendant, 8 mutants).
- **R2 (CLEAN, streak 1/2)** : reverts R1 load-bearing (les kill-vectors échouent PENDANT
  que les vieilles suites survivent) ; symétrie 3 sites d'expansion (Like/Deep
  famille-AGNOSTIQUES par containerSigOf, FromKind 4/4, grep exhaustif) ; compositions §8 ;
  pack/verify verifiable:true 2-lowerings byte-id ; horloge dégénérée × dérotants ; perf
  3.70× quadratique ; mutants vierges rank-occ (of ET where voient la compaction PARTAGÉE),
  pushFront-hd'-croisé, popBack-cpos, peekBack-sans-−1, naRemedy-always ; fuzz 36 + 4 lois.
- **R3 (DIRTY → fixée `f9569d192`, streak 0)** : [MINOR] Deque.of SEUL writer sans belt
  décimal A11 (dec CUIT ⇒ « op dec non interprété » aux lecteurs — mauvaise couche,
  non-récupérable même par map(toFloat)) + at(index dec) ⇒ belts miroir flatCells +
  kill-vectors. [harnais] base-NAc de la donneuse jamais relue par DÉROTATION (mutant
  NAc→cst(0) survivait — le fuzz ne lisait que du fenêtre-gardé, aveugle aux cellules
  mortes par construction) ⇒ kill-vector where/fold/map+fold (1-vs-3, 20-vs-2000), mutant
  PROUVÉ tué. [NIT] toVec ErrField cryptique ⇒ routé CONTAINER_METHODS, message ENSEIGNANT
  « toVec = S5 conversions ». Le reste de l'audit VERT (bloc→témoin, 3 disciplines,
  frontières, 4 mutants vierges, fuzz 96).
- **R4 (DIRTY → fixée `97aef9056`, streak 0)** : 2 [MINOR] de la MÊME classe R3-#1 —
  fold-SEED et where-PRED sans belt (crash 3-moteurs sur programmes infer-propres ;
  asymétrie PROUVÉE : fold-container :2663 et set.where :2575 beltaient déjà) ⇒ 2 belts
  miroirs + bundle-pred bonus + kill-vectors 4 couches (3 DAG, fold-body INFER). Reverts
  R3 4/4 ; λ-map-dec déjà belté (flatCells) ; toVec sans régression ; fuzz 394
  injection-dec (UNE racine) + 475 byte-id 0 divergence.
- **R5 (CLEAN, streak 1/2)** : reverts R4 tués au grain DEC-ARM-SEUL ; audit décimal
  DÉFINITIF 51 positions boucle-générée (0 suspect — jamais « op dec non interprété »,
  jamais « dag forgé ») ; miroirs map/set tiennent ; fuzz balayages-oracle comblé (angle
  du reviewer : fold/map/where n'étaient jamais fuzzés) ; neg-modulo + sonde-?? 32
  checks ; fuzz 25/96 checks. **+ CADEAU HORS-SCOPE : [MINOR] cross-famille PRÉ-EXISTANT
  S3.3 (survécu aux 6 rounds du sceau S3) — tree.fold/scanUp λ-résultat dec NON belté
  (kernels catamorphes SANS SEED : aucun garde infer seed-vs-pas) ⇒ FIXÉ fix-now
  `b12e2a5f1` (zone TREE seule, 0 ligne deque — pins deque byte-identiques) +
  kill-vectors.**
- **R6 (CLEAN — SCELLANT 2/2)** : prémisse VÉRIFIÉE (diff 97aef9056..b12e2a5f1 = zone
  tree pure, le code deque bit-pour-bit celui du R5-CLEAN) ; delta-audit fix-tree (belt
  AVANT le split fold/scanUp ⇒ couvre les 2 kernels ; mutant-revert ⇒ crash 3-moteurs,
  INFER 0 erreur = le belt est le SEUL garde ; zéro faux-positif — f64 et l'échappatoire
  toFloat tournent) ; relecture À FROID du diff cumulé (gc-as-number court-circuit-safe,
  closures gc==1-seules, anti-forgerie hd@/ln@ vs rt@/fh@ mutuellement exclusifs) ;
  anneau lourd + of-tout-na + composite-stockage-seul ; fuzz vierge 39/40 (le 1 = rejet
  ⊥-kind CORRECT uniforme) ; témoin transversal §3.2 20/20 colonnes oracle-main.
  [NIT divulgué : label « tranche S4.1 » périmé dans un message défensif inatteignable —
  fixé au commit du sceau.]

**★★ S4 Deque SCELLÉ 2-CLEAN (R5+R6 sur code deque BYTE-IDENTIQUE depuis `97aef9056` ;
6 rounds : R1 3-findings, R3 2+NIT, R4 2 même-classe — chacun fixé + kill-vector gravé ;
la classe « writer sans belt A11 » ÉTEINTE cross-famille).** Pins scellés @ `b12e2a5f1` :
dag.ts `795323845944341a722b3df543bd5d8b` · infer.ts `f5c197b8daddfeb9902fe2bd275013b9` ·
collections.ts `7447813f6cb8c0e9395150b890c432d3` · kinds.ts
`43a741b16eacfabd76a6340d42b07a6f` · collections-deque.test.mjs
`6265b1961bc8613a7ae749215349bb7b` · collections-tree.test.mjs
`5c67b6fbc5e2311456d916cbda7648a0` (+ commit sceau par-dessus : NIT-label + ce bloc).
18 tests collections-deque, gate 1585/0.

### État S5 précis (conversions §8 + compositions — plan = docs/S5-CONVERSIONS-PLAN.md)

**FAIT (tout committé, gate verte VÉRIFIÉE à chaque commit)** :
- S5.1 `cc6bafb2d` : **toVec — le PIVOT §4 sur les 4 familles par réseaux VERBATIM**
  (Set ≡ keys triées ; Map ≡ entries records-projetables ; Deque ≡ deRotate public,
  préfixe dense + queue na canonique ; Tree ≡ flatten pré-ordre) ; gates hérités
  (structGate/needForm/arité) ; round-trip of∘toVec ; témoin R3-NIT supersédé.
- S5.2 `c85f6635d` : **Set.of(v) + v.toSet()** — réseau PARTAGÉ vecToSetNet (belt A11
  immédiat leçon R3/R4, canonCellNet −0, setFromLane S2.4 verbatim tri+dedup+compact) ;
  admissibilité clé §4 motifs nommés ; composite = tranche ENSEIGNÉE mono-cellule
  (miroir fold/union S2 — les composites ne sont admis qu'aux point-ops) ; fiche M-doc
  + OVR.
- S5.3 `98c8320aa` : **Map.of(pairs) + v.toMap(keyFn)** — mapFromLanes (le SEUL réseau
  neuf S5 : tri Batcher (clé, slot) stable avec valeurs en LOCKSTEP, dedup
  DERNIÈRE-GAGNE §8, compact 2 lanes) ; forme {key, val} EXACTE miroir entries
  (**round-trip Map.of(m.toVec()) ≡ m**) ; clé-na sautée ; clés keyFn beltées+canonisées,
  neutralisées sur slot vide ; gates 5 couches.
- S5.4 `870f08720` : **auto-PONT §8 « C.of(foldable) »** — un container en arg de
  Set.of/Deque.of/Map.of se projette par SON réseau toVec (bridgeOfArg dag +
  bridgeOfKind infer). ⚠ PIÈGE résolu : le pont tire ⇒ BYPASS vecElems (la route
  re-vérifiée sur l'expr SOURCE — kind container — mentirait « attend un vec ») ;
  ⊥-container = unsup honnête. Map.of(m) round-trip DIRECT ; Set.of(tree) = dédup du
  flatten ; Deque.of(set) = file triée.
- S5.5 `a9ccffbee` : **compositions §8 — la preuve « tout compose »** : compteur (Map
  upsert ; **l'idiome seed-CONCRET-VIDE s'étend aux Map/Set** :
  `Map.empty(N).insert(0.0, 0.0).remove(0.0)` — le pas d'un stateful sur seed-⊥ n'a
  droit qu'aux donneuses, getOr est un LECTEUR ; le défaut getOr-template doit être
  concret-vide aussi) ; multimap (valeur-Set stockée) ; **BFS borné 3-FAMILLES**
  (Deque frontière + Set visités + loop, 649n) ; file de priorité (pop-min =
  minKey+remove) ; LRU (évict-min explicite) ; replay ring (fenêtre + fold).
- S5.6 : goldens ABSOLUS ±40 % des ops S5 (toVec deque 110 / set 130 / map 50 / tree
  420 ; Set.of N4 220 ; Map.of N3 164 ; toMap 278 ; pont 205) ; **frontières tri-based
  GRAVÉES : Set.of/Map.of plafond N=16 (2707), N=32 [ErrTotal]** — la table §6 as-built
  « ≤ 8-16 » confirmée, le « budget lift » du backlog est TRANCHÉ par la mesure ;
  audit deferred 0 TODO.

**Suite tests** : collections-deque.test.mjs (24 tests — S4 + S5), collections-tree
(19), collections-map-set (69+). Gate au tip : test:flux 1591/0, tsc 0, lint vert.

### Sceau de CAMPAGNE (8 rounds, reviewers Opus séquentiels — le diff ENTIER S0→S5)

- **R1 (CLEAN)** : delta S5 profond (spec §4/§8 ligne-à-ligne, mapFromLanes adversarial
  au byte, 12 combinaisons du pont, belts ×7) + intégration transversale (chaîne
  4-familles, stateful mixte 5 champs, gscan @1h, ?? ×4, pack/verify) ; 3 mutants tués ;
  fuzz 210 cas/840 sondes/7 graines.
- **R2 (DIRTY → `c755fbc8c`)** : [harnais] toMap-neutralisation-na SANS témoin (mutant
  survivait avec un count FAUX sur keyFn non-na-propagatrice) ⇒ témoin + mutant PROUVÉ
  tué ; [NIT] pont-⊥ sans témoin ⇒ ×3 familles ; + NIT hérité S2 : mask-sur-container
  routé CONTAINER_METHODS (defaults ENSEIGNANTS, vec dual-home inchangé). Mutants
  setFromLane-someK PROUVÉS ÉQUIVALENTS.
- **R3 (DIRTY → `aa860bdeb`)** : [MINOR] le routing mask créait un désaccord
  infer↔lowering pour def-homonyme + receveur vec (la classe frappait AUSSI toSet/toMap
  pré-existants S5) ⇒ fallthrough def AVANT la route builtin = pin S1 (R2-F6) restauré
  aux 2 étages.
- **R4 (DIRTY → `5dd802921`)** : **[MAJOR]** la même classe depuis S2.2 sur
  cap/isEmpty/isFull/where/update (isEmpty rendait une VALEUR FAUSSE silencieuse) ⇒
  garde def MIROIR du lowering sur la route vec-builtin, count builtin-wins
  (occupation), sentinelle anti-dérive ; fix VALIDÉ par le reviewer 677/677.
- **R5 (DIRTY → `7d363a022`)** : fix R4 validé EXHAUSTIF (clôture 12 noms PAR CODE,
  range tranché def-inerte, fuzz 2400×6) ; [MINOR] Deque.at(indice BUNDLE) forgeait un
  dag crashant les 3 moteurs ⇒ gate infer + notBundle dag + kill-vectors ×3 ;
  observation PRÉ-EXISTANTE transmise (def-vs-builtin-hors-tranche à l'appel nu,
  2026-07-02, ticket langage séparé).
- **R6 (DIRTY → `9aeee9552`)** : **[MAJOR]** la classe R5 s'étendait aux 4 handles TREE
  (children/parent/insertChild/prune — le cas NATUREL parent(children(0)) passe un vec
  et crashait les 3 moteurs) ⇒ fix miroir aux 8 emplacements (4 gardes infer + 4 paires
  notBundle/A11 dag), kill-vectors ×5 + témoin handles-sains.
- **R7 (CLEAN, streak 1/2)** : **la classe fermée PAR CODE** — balayage GÉNÉRÉ (~560
  cas : toutes ops × positions × {bundle, record, décimal}, 2 portes de dispatch,
  hostiles littéraux+computés, route T8 dé-DCE-isée par readers value-forcing, index [])
  → ZÉRO crash moteur ; mutants A/B : 2 couches load-bearing prouvées.
- **R8 (CLEAN — SCELLANT 2/2)** : les 5 fixes cohérents comme un TOUT (grammaire
  identique, sentinelle R4 encore exacte, aucun fix n'en défait un autre) ; véracité
  DOC (pins des sceaux reconstruits À L'OCTET depuis git) ; témoin de synthèse composé
  par le reviewer (2685 nœuds, 4 familles + conversions + clocké + ?? + per-run,
  20 colonnes byte-id, pack déterministe verifiable:true) ; clôture classe re-prouvée ;
  def-homonyme insensible à l'ORDRE de déclaration ; fuzz 80×4.
  [Erratums rédactionnels fixés au commit du sceau : E1 réfs-de-lignes du commentaire
  R4 → ancres textuelles ; E2 gates du handoff rafraîchies. E3 pré-existant hors-tranche
  consigné : le message budget ErrTotal n'imprime que nodes.length sans scanBodyNodes —
  rejet correct, nombre affiché incomplet, ticket cosmétique générique.]

**★★★ CAMPAGNE flux-collections SCELLÉE 2-CLEAN (R7+R8 sur code byte-identique
`9aeee9552`).** Gate finale : test:flux **1596/0** · tsc 0 · lint:layers vert (601
modules). Pins scellés : dag.ts `78596fd7bc99245d2586424f3ff47e40` · infer.ts
`7bb061f20e2ab35ee685fe591b9070ec` · collections.ts `7447813f6cb8c0e9395150b890c432d3`
· kinds.ts `43a741b16eacfabd76a6340d42b07a6f` · collections-deque.test.mjs
`c34157aed7fd9f6a3af46408162959e9` · collections-tree.test.mjs
`e0542ad4289f790bb8ed62c251b4d6e4` · collections-map-set.test.mjs
`e8ca22d93bbcc8ea9bb5ae6652a2eb62` (+ le commit du sceau par-dessus : E1/E2 + ce bloc).

**CAMPAGNE TERMINÉE. Branche poussée. STOP — le merge vers main et tout déploiement =
GO owner EXCLUSIVEMENT.** Tickets transmis hors-campagne : (1) précédence defs à
l'appel NU (prompt livré à l'owner, mini-lot dédié) ; (2) message budget ErrTotal
scanBodyNodes (cosmétique).**

## §S1 design — CAPTURÉ (implémenter tel quel, ultrathink validé session 2)

**Périmètre S1** : `push`/`pop`/`first`/`last`/`slice`/`count`/`isEmpty`/`isFull`/`cap`/`zip`/`scan` (vec)
+ abaissement `is_na`/`is_some`. Aucun kind neuf (vec existe). collections.ts PAS créé en S1 (vec a déjà
sa forme = bundle record ; cellsOf devient load-bearing en S2). isSomeNet/isNaNet = méthodes privées du
Lower (style `trueRangeNode`/`donchianNodes` existant).

**Surface de collision (VÉRIFIÉE empiriquement)** : seul `count` collide (BUILTINS `ta.count(signal,n)`) ;
`scan` est dispatch-special-case (feedback). `isEmpty/isFull/cap/first/last/push/pop/slice/zip` = 0
collision → marchent via `NAMESPACES.vec` + UFCS directement (le path `NAMESPACES.vec[fname]` infer:2526,
et `VEC_STD.has(name)` dag:2717). `map`/`fold` déjà dual-home (BUILTINS + vec), inchangés.

**Réseaux (les math sont faites — 0 op neuve)** :
- `isSome(x)=nz(x==x,0)` [2 nœuds] ; `isNa(x)=nz(x!=x,1)` [2]. Byte-id : isSome≡not(isNa). Décimal :
  toujours présent (isSome=1, isNa=0). BUNDLE : is_some=OR des cellules, is_na=AND (récursif, §note F4).
- `push(v,x)` : `sufNa[N-1]=isNa(cell[N-1])`, `sufNa[k]=isNa(cell[k]) AND sufNa[k+1]` (droite→gauche) ;
  `atPush[0]=sufNa[0]`, `atPush[k]=sufNa[k] AND isSome(cell[k-1])` (k≥1) ; `cell'[k]=select(atPush[k],x,
  cell[k])`. **PAS de garde na-x** (note §6 DÉJÀ corrigée, ≈7/slot) : `push(na)` est un no-op AUTOMATIQUE —
  la cellule d'écriture = 1re du suffixe-na, déjà na canonique, `select(atPush,na,cellNa)`=na ⇒ byte-id.
  Full ⇒ aucun atPush=1 ⇒ inchangé. Vide ⇒ atPush[0]=1 ⇒ écrit à l'index 0.
- `pop(v)` : `atPop[k]=isSome(cell[k]) AND sufNa[k+1]` (sufNa[N]=1) ; `cell'[k]=select(atPop[k],na,cell[k])`.
  Vide ⇒ inchangé silencieux. ~6/slot.
- `first(v)` : `acc=na ; pour k=N-1..0 : acc=select(isSome(cell[k]),cell[k],acc)` → premier is_some.
  `last(v)` : k=0..N-1 → dernier is_some. ~3/slot. Rendent κ|na.
- `count(v)`=Σ isSome. `isEmpty`=not(any isSome) (≡ count==0). `isFull`=isSome(cell[N-1]) [2 nœuds!].
  `cap`=const N [0 nœud, cv=n à l'infer].
- `slice(v, at:off, len:cap)` : re-bundle STATIQUE `bundle(cells.slice(at, at+len))`, hors-borne→cst(NaN).
  0 nœud runtime. Résultat vec[len]. `at` = param kind **`off`** (TRANCHÉ, recette ci-dessous) ; `len` =
  `{p:'cap'}` (const, 0<len≤nMax, trackLen, = result cap).
- `zip(a,b,(x,y)->r)` : combine élément-par-élément, résultat vec[min(na,nb)] (choix : forme lambda
  3-args — Flux n'a pas de tuple ; miroir map/fold). ~1/slot + |lambda|.
- `scan(v,seed,(acc,x)->acc')` : préfixe INCLUSIF, result[i]=fold des i+1 premiers, longueur n. N×|f|.

**Dispatch** :
- vec completions → `NAMESPACES.vec` (qualifié `vec.f` + UFCS `v.f`), PAS bare BUILTINS (pas de pollution ;
  miroir where/sortBy/setAt). Ajouter au set `VEC_STD` (dag:665) + handler dans `vecStd` (dag:1425).
- **`scan` en DAG** : réordonner — `scanForm` gate sur `name==='scan' && args.length===2` (feedback) ;
  3-args → `vecStd('scan')`. Ajouter 'scan' à VEC_STD. Infer : `scan` reste dispatch-case pour 2-args
  (feedback) ; `v.scan(seed,f)`/`vec.scan(v,seed,f)` → `NAMESPACES.vec.scan` (pas dans BUILTINS ⇒ UFCS
  tombe au bon path). Bare `scan(v,seed,f)` 3-args → laisser errer « scan attend (seed,…) » (les users
  écrivent v.scan / vec.scan). Infer gate ⇒ dag jamais atteint sur forme mal-typée.
- **`count`** — 3 chemins d'entrée, tous couverts :
  (1) **qualifié** `vec.count(v)` → ajouter `count: { params: [{p:'any'}], ret: () => NUM }` à `NAMESPACES.vec`
      (route déjà via infer:2500 namespace).
  (2) **UFCS** `v.count()` → collide avec `BUILTINS.count` (infer:2517 le happe AVANT le namespace). FIX :
      interception `CONTAINER_METHODS` dans la branche UFCS AVANT le check `BUILTINS[fname]` — synth le
      receveur UNE fois ; kind vec → occupancy (NUM) ; sinon fallthrough en THREADANT le synth (param
      `pre0` sur dispatch/applySig/userCall — note §5 R1 F3/R2 F5, évite les diagnostics dupliqués). Ainsi
      `s.count(20)` (ta.count via UFCS sur signal) reste correct.
  (3) **bare** `count(v)` → laisser l'erreur d'arité `ta.count` (2 args) ; les users écrivent `v.count()`/
      `vec.count(v)`. (Optionnel : intercepter en dispatch « 1 arg + container → occupancy » ; PAS requis S1.)
  Pour S1, `CONTAINER_METHODS = {count}` suffit (seul collisionneur) ; en S2 étendre aux kinds Map/Set/…
  et aux verbes map/fold/where/toVec (dispatch par kind du receveur, note §5).

**Param kind `off` — recette TRANCHÉE (const offset ≥0 pour `slice.at`)** — aucun param existant ne colle
(`cap` rejette 0 ; `count`/`litNat` n'imposent pas const). Ajouter `off` (miroir de `cap`, sans `>0` ni
trackLen) :
1. **`applySig` switch** (infer, la case `cap` ≈ ligne 2843 est le patron) :
   ```
   case 'off': {
     if (v.kind.k !== 'lit') { this.err('ErrArg', a, `« ${name} » attend un offset const-foldé (at:lit) — reçu ${showKind(v.kind)}`); bad = true; break; }
     const n = v.cvMax ?? v.cv;
     if (n === undefined || !Number.isInteger(n) || n < 0 || n > this.nMax) { this.err('ErrTotal', a, `offset invalide — entier 0 ≤ at ≤ N_max (${this.nMax}), const-foldé`); bad = true; }
     break;  // PAS de trackLen (un offset n'alloue rien)
   }
   ```
   Un décimal-lit y meurt à l'INFER (k==='lit' passe, mais `cv` undefined ⇒ err) — même comportement que
   `cap`, donc law (a) de la clôture décimale satisfaite SANS entrée de liste fermée.
2. **sig `slice`** dans `NAMESPACES.vec` : `slice: { params: [{p:'any'}, {p:'off'}, {p:'cap'}], ret: (_a, args) => vec(elemOf(args[0]?.kind), args[2]?.cvMax ?? args[2]?.cv ?? 0) }`.
3. **RIPPLE test unique** — `decimal.test.mjs` clôture (≈ligne 866) itère `NAMESPACE_PARAM_SPECS` : ajouter
   `'vec.slice': ['[10, 20]', '0', '2']` au map **`OVR`** (PAS `VALID` : arg0 doit être un vec littéral,
   comme `'vec.map': ['[10, 20]']`). Les cellules off/cap y meurent à l'infer sous substitution décimale
   (comme `vec.fill[0]`=cap), aucune liste fermée à toucher.
4. G1 `infer.test.mjs` n'itère QUE `BUILTIN_PARAM_SPECS` ⇒ intouché. Aucun golden-lock namespace n'existe.
   ⚠ Attendre un ajustement des **goldens de complétion éditeur** (ils comptent les membres `vec.*`) — c'est
   une conséquence mécanique attendue d'ajouter des méthodes, pas un bug ; régénérer/mettre à jour au gate.

## Pièges d'environnement (vécus)

- **`node_modules` : faire un VRAI `npm install` dans le worktree** — le symlink vers
  `<worktree>/m0trading/node_modules` (patron des vieux worktrees) est PÉRIMÉ : game-draft a ajouté
  les devDeps `@codemirror/*` que la branche du checkout principal a retirées ⇒ 4 suites éditeur + tsc
  cassent avec le symlink. Install propre ≈ 2 min, gate verte ensuite.
- **Ne JAMAIS travailler dans `<worktree>/m0trading`** (checkout partagé, switché par d'autres sessions).
- **Agents SÉQUENTIELS uniquement** (jamais de parallel — morts par rate-limit, mémoire projet).
- Campagnes concurrentes sur les mêmes fichiers : `flux-analyse-completion` (revue Z2/Z7 en vol) et
  `flux-compute-impl` (en vol) — nos ajouts restent des blocs additifs auto-contenus (module
  `collections.ts` neuf + branches d'aiguillage bornées) ; rebase de courtoisie avant sceau final.

## Reprise — ordre exact (session 3+)

1. **Worktree EXISTANT** `<worktree>/flux-collections-impl-v2` (branche `flux-collections-impl-v2`,
   npm install DÉJÀ fait). Re-vérifier la gate avant de coder : `npm run test:flux` (≈1430 pass/0 fail) ·
   `npx tsc --noEmit` (0) · `npm run lint:layers` (0). Si worktree perdu : `git -C <worktree>/m0trading
   worktree add … -b flux-collections-impl-v2 origin/flux-collections-impl-v2` PUIS **vrai `npm install`**.
2. **S0 = CLOS** (revue solo owner-actée `a700f76dd`). NE PAS re-tirer de rounds S0. Passer direct à S1.
3. **S1** : implémenter le §S1 design ci-dessus (analyse déjà faite, ne pas re-dériver). Ordre suggéré :
   (a) `is_na`/`is_some` lowering + isSomeNet/isNaNet (Lower méthodes) → test → gate ;
   (b) `count`/`isEmpty`/`isFull`/`cap` (+ interception `count` CONTAINER_METHODS + `pre0` threading) ;
   (c) `first`/`last` ; (d) `push`/`pop` (droppe la garde na-x redondante, corrige note §6) ;
   (e) `slice` (trancher param `off` vs special-case — recommandé `off`) ; (f) `zip`/`scan` (routage arité).
   Puis tests forts (lois L-…, matrices, hostiles, fuzz-oracle, goldens compte-de-nœuds, u64 batch≡live≡wasm)
   + gate verte à chaque commit + **2-CLEAN adversarial** avant S2.
4. **S2 → S5**, chaque étape : implémentation (voir « Périmètre par étape » ci-dessous) + tests
   (lois-verbatim nommées « L-… », matrices, hostiles, fuzz-oracle seedé, goldens de COMPTE DE NŒUDS,
   byte-identité u64 batch ≡ live ≡ wasm) + gate complète verte à CHAQUE commit + **2-streak adversarial
   par étape**. Zéro item différé : tout écart = nommé dans la note (§0 hors-moteur / §11) ou fixé.
4. **Clôture S5** : sync éditeur (tables dérivées), `npm run mutate` scopé si possible, re-mesure de la
   table des N contre les goldens, handoff final, sceau campagne 2-CLEAN sur le diff entier, rebase de
   courtoisie, **push de la branche** — puis STOP : **merge vers game-draft = décision owner (demander
   GO) ; JAMAIS `npm run deploy`**.

## Périmètre par étape (résumé — le détail fait foi dans la note §5/§6/§7)

- **S1 vec** : `push`/`pop` (suffixe-na maximal, LENGTH-PRESERVING, push(na) no-op, pop-vide silencieux),
  `first`/`last` (lecteurs → κ|na), `slice(at:lit, len:lit)` (sucre drop.take, SSOT Table.slice),
  `count`/`isEmpty`/`isFull`/`cap`, `zip`/`scan` (SSOT lang §4.6.3 l.671 — le moteur ne les a pas),
  abaissement `is_na`/`is_some` (2 nœuds : `nz(x==x,0)`/`nz(x!=x,1)`).
- **S2 Map/Set** : kinds + gate d'admissibilité §4 de la note (par CELLULE ; variant nullaire = tag ;
  composites lexicographiques ; exclusions motivées ; ceintures tranche dec/string) ; ops §3.3/§3.4
  complets (NavigableMap : minKey/maxKey/floorKey/ceilKey/range/rangeDesc ; entry-API `update` + sonde
  [WarnNaUpdate] ; hygiène −0/na/[WarnFloatKey] provenance-lowering) ; algèbre Set à caps dérivés
  ([ErrTotal] au débordement) ; **marqueur C.empty + passe-sonde** ; état container inter-barres
  (stateful, les 4 gates §7) ; vocabulaire uniforme (fold/map/where-RETIRE/toVec…).
- **S3 Tree** : node-pool T1 (liens NA-LIBRES, sentinelle N, défauts par-index, free-list LIFO épinglée,
  pops gatés isFull) ; node/unfold/empty ; fold(cata)/map/flatten/depth/children/parent/root/
  insertChild→record{tree;node}/prune ; scanUp/scanDown/**scanDownBatch au contrat scellé** (lecture
  par-index, préfixe-dense count ET position-de-push, rejet→seed) ; anti-ABA documenté+testé ;
  hygiène na-valeur ; treemap flagship à N=7 (kid-batch Θ(N³), table §6).
- **S4 Deque** : anneau D1 (hd/ln, cellules hors fenêtre na, dense, push(na) no-op, plein ⇒ inchangé —
  éviction EXPLICITE), push/pop/peek Front/Back, at(i), fold/map/where via dé-rotation, of (compaction
  na-sautée), matrice wraparound (toutes têtes × ops).
- **S5** : conversions §8 (toVec/toSet/toMap/entries/of/flatten — fusion des ponts = re-bundles 0 nœud
  quand la forme le permet), compositions en TESTS d'intégration (compteur, multimap, index inversé,
  BFS/DFS loop(N)+Deque+Set, PQ Map-ordonnée, LRU, anneau de replay), sync éditeur, clôture.

## Règles non négociables

Gate verte à chaque commit · agents séquentiels · pas de parallel() · pas de nouvelles ops runtime
(architecture A1 — toute exception = STOP + demander owner) · sampled() sur tout accès cellule (§6 —
classe repaint) · pas de merge sans GO owner · JAMAIS deploy · mémoire projet à tenir à jour
(`flux-collections-impl-campaign.md`).
