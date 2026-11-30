# HANDOFF — Revue de QUALITÉ D'API des plans `net` · `display` · `collections` (game-draft)

> **READ FIRST.** Clone **`<worktree>/m0trading-retrofit`** (libre — le programme retrofit est
> CLOS et mergé `b1a118f14`), branche **`wyckoff-game-draft`** (= « game-draft »), base de revue =
> tip **`0dfaeb8f8`** (ff-only depuis origin le 2026-07-12). Travailler en chemins absolus.
> `~/m0trading` appartient à la session programme d'optim (deque-extrema) — NE PAS y toucher.
> **Push : GO OWNER DONNÉ (2026-07-13) — POUSSÉ `76c5749e6`.** Sync origin (Slice U/P2.11 flux-opt,
> 11 commits, DISJOINT des 4 fichiers de campagne) mergé + poussé sur `origin/wyckoff-game-draft`.
> HOLD LEVÉ ; re-pousser aux JALONS (scellage d'un plan, ou batch de rounds) via fetch-check-merge-push
> — origin BOUGE sous les sessions flux-opt concurrentes (vérifier le tip à chaque fois).
> **État vivant = §É** (mis à jour entre chaque étape — c'est l'assurance-interruption).

## ⟳ SUB-CAMPAGNE (2026-07-14) — RE-SCELLAGE FRAIS 2-streak individuel de 4 plans (ordre owner)
Les 4 plans **orderflow · screener · asset-dynamic · execution-intent** furent scellés 2/2 le **2026-07-05**
(flux-review-resume, HANDOFF-flux-review-resume.md §28.1-4), MAIS le master a BOUGÉ depuis (cette campagne :
Q1-Q5 amendements compute/lang + P0 join-law). Fresh 2-CLEAN **sur le texte courant** (byte-identique au seal
07-05) contre le master COURANT. **Motif fort** : ces plans citent le master, et certaines refs ont dérivé —
notamment **orderflow l.109 « compute §376 »** (= `geom.bezier` désormais ; A8=lang §3.2.8) que le sweep B a
déjà signalé. Exposition : orderflow (§376 + §2.1) · screener (Universe[N]/C31 + compute §3.4) · asset-dynamic
(§2.1/§2.3 + fx tags + FV(Mat) skolem) · execution-intent (§92/§217 refs-ligne + avg-SSOT + position/partiels).
**RÉSULTATS (live)** :
· **screener ✅ SCELLÉ 2/2** (R1+R2 CLEAN — Universe[N]/C31 intact, éviction I7, map-reduce parallèle §7.3, [CmpOrd] keyFn, préfixe-dense ; byte-id au seal 07-05).
· **asset-dynamic ✅ SCELLÉ 2/2** (R1+R2 CLEAN — FV(Mat)/skolem sain, withAsset grammaire SAINE-par-disclosure [patron test], ÷fx/peg/firewall devise, cross-doc screener/orderflow fidèles ; byte-id).
· **execution-intent ✅ SCELLÉ 2/2** (R1+R2 CLEAN — fills adversariaux [pos=somme commutative], re-exec serveur depuis journal, reprice piecewise exhaustif, Match total ; byte-id).
· **orderflow 0/2** : R1 **DIRTY (1 MINOR)** — `§376` CONFIRMÉ périmé (=`geom.bezier` après expansion §6b Q1/Q5 ; A8=lang §3.2.8) ; le payload `on trade(t)` TRANCHÉ SAIN (événement classifié distinct). **FIX appliqué** (re-pointé `compute §376`→`lang §3.2.8 (A8)`) → reset → **R1-redo CLEAN → 1/2** (fix §376 fidèle à A8 courant, ancres survivent au merge) → **R2 scellant `af4cd96195c34e6cd` EN VOL** (angles neufs : imbalanceBar bornage/I7, aggressor-v1, agrégation kernel vec<record>). CLEAN ⇒ orderflow 2/2 ⇒ SOUS-CAMPAGNE CLOSE (4/4).
**🏁 SOUS-CAMPAGNE CLOSE — 4/4 RE-SCELLÉS 2/2** (screener · asset-dynamic · execution-intent · orderflow). orderflow R2 CLEAN (imbalanceBar bornage/I7, aggressor-v1 total, kernel-agg vec<record>, ordre cross-canal upsert≠dedup, pare-feu CANVAS/ANALYSE). Les 4 plans, scellés 07-05, sont re-validés contre le master COURANT (post Q1-Q5 + merge flux-opt). Seul orderflow avait dérivé (§376, fixé). **Reste = push des commits bookkeeping.**
**[RELAIS §F — compute A8-set périmé]** : orderflow R1-redo a noté que **compute:106/197/364/393 citent le set A8 PÉRIMÉ `{max/min/highest/lowest/nz}`** vs le courant `{max/min/nz}` (l'amendement 2026-07-02 a sorti highest/lowest = réducteurs-fenêtre PROPAGEANT `na`). Défaut de COMPUTE (master gelé, sealed), NIT-level (la loi gouvernante A8 en lang §3.2.8 est correcte ; ces 4 citations sont des sets-illustratifs stale). → **RELAIS owner**, non édité (ne pas dé-sceller compute pour un NIT de prose ; territoire master/flux-opt).
**MERGE ORIGIN + PUSH** : origin avait bougé (+78 commits flux-opt) ; **merge réconcilié PROPRE** (union additive : mes C31 journal#2 + §4.6.3 vec ⊕ leurs maxNodes-3072/@-closed-only/reciprocal-tag ; seul overlap = lang, 0 contenu perdu des 2 côtés, vérifié). **✅ PUSHÉ `34e30e663` (origin sync 0/0, 2026-07-14).**byte-identique ; fix additif reset le plan ; NIT-only=CLEAN. Push MOOT (SSH ancien serveur Git timeout = offline).

## ⟳ PASSE 1-STREAK API (ordre owner 2026-07-14) — SÉQUENTIEL, un plan à la fois
Revue FRAÎCHE **1 round CLEAN par plan API** (pas 2-CLEAN), contre le master COURANT (post-merge flux-opt :
maxNodes 3072 / @-closed-only / as-of close-gate / réciproque-tag / ties (clé,slot)). **UN À LA FOIS** (pas de //).
**EXCLUS** : lang (ordre owner) ; impl/perf/runtime/bench (optimizer/wasm-*/zero-alloc/final-bench/kernels-neuf =
track flux-opt, PAS des plans API) ; orderflow/screener/asset-dynamic/execution-intent (déjà re-scellés 2/2 CE
session vs master courant = 1-streak satisfait).
**SÉQUENCE (12 + lang)** : net→display→collections→compute→app-plane→asset-currency→color→units→host-services→server→i18n→text **→ lang** (13ᵉ, GO owner 2026-07-14, **MANDAT UPGRADÉ 2×**) : **(1) FIX ce qu'il faut** (plus report-only) — racine OQ-AC1 §8.5c prose ↔ §4.6.4 énum [incohérence interne `1÷price` ; reco B = refus `[ErrDim]`, à confirmer vs goldens existants], miscite lang:207 §5→§4, ambiguïté label §4.6.4 (en-tête « Tests » l.682 vs bullet « vérification » l.687), + findings du round. **(2) AMENDEMENT** : entrée au journal (style C31 owner-signé) documentant TOUTES les modifs lang de la session (Q3 Bar/Tick C31 `978d859f8`, Q-col-2 vec §4.6.3 `0378075ba`/`8edd01d3e`, ties (clé,slot) `2ab1a993f`, A14/A15 `85a5a8d84`, bits.* r1–r16, as-of close-gate `249696725`, @clock closed-only `db73871d2`, + les fixes OQ-AC1/lang:207/§4.6.4 de ce round). **(3) 2-CLEAN SEAL** : éditer lang casse le scellé ⇒ re-sceller par 2 rounds CLEAN consécutifs (≥MINOR réel → reset 0) contre le lang édité. Master gelé = 0 renumérotation, amendements additifs uniquement.
CLEAN ⇒ 1-streak du plan OK ; DIRTY ⇒ verify-in-source + fix (API en remit) ou relais. Reviewers Opus, report-only.
**RÉSULTATS** : **net ✅ 1-streak CLEAN** (6 changements-merge stress-testés, ancres net→lang survivent [ancres SÉMANTIQUES pas n°-ligne], codec join-law aligné, soundness fraîche ; 2 sous-NITs pré-merge). **display ✅ 1-streak CLEAN** (A6 dir=`==` jamais match [les champs `dir` sont vec/variant disjoints du kind], @-clock closed-only cohérent [oracle=Model/OnSeries clôturé], citations §N.M sémantiques 0-dérive ; 1 NIT cosmétique). **collections ✅ 1-streak CLEAN** (ties (clé,slot)↔slot-stabilité cohérent, push/pop/slice⊕ties coexistent en §4.6.3 mergé ; NIT-relais : compute:298 maxNodes 1024→3072 stale). **compute R1 DIRTY (1 MAJOR + 1 MINOR)** — les 2 stalenesses connues CONFIRMÉES : A8-set périmé {max/min/highest/lowest/nz}→{max/min/nz} (5 sites, dont :188 catalogue « absorbe »→« propage » = risque byte-identité I6) + maxNodes:298 1024→3072. **FIXÉ `e762990b7`** (Q1/Q2/Q5 + loi ∥ 1≡N restent SAINS). **compute ✅ 1-streak CLEAN** (R1-redo — A8-set+maxNodes fixés, exhaustif, fidèle oracle I6 ; Q1/Q2/Q5 + loi ∥ 1≡N SAINS). **+ mirror-fix GUIDE-flux-compute.md:186** (même défaut A8 « absorbe »→« propage », même risque I6). **RELAIS §F** : 1024 résiduel as-built (optimizer:190, P1 handoffs) derrière la SSOT lang 3072 = retard d'impl (flux-opt). **app-plane ✅ 1-streak CLEAN** (0 staleness — app-plane ne cite AUCUNE valeur de constante ; le merge maxNodes 1024→3072 fut CAUSÉ par le slotmap `(clé,slot)` d'app-plane §5b [lang:278 « stabilité §4.6.3 coûte 11 nœuds/comparateur »] ; @-clock closed-only COHÉRENT avec le fold `(init,[msg])→Model` [`update` pur, ne lit ANALYSE que via `Sub OnSeries` clôturé, no-repaint I3 hérité] ; 60 citations app-plane→lang résolvent toutes au lang MERGÉ, réciproques §3.2.9-C/C15–C25/§4.6.3 verbatim ; TEA+pare-feu ocap+slotmap anti-ABA+journal[msg]+sole-producer SOUND). **2 NIT-relais** (défauts LANG hors-scope, pré-merge, NON édités car lang exclu du pass) : lang:207 cite « app-plane §5 » pour les slots `ui` alors que le carve-out réel est app-plane §4 ; app-plane:3 raccourci « pare-feu §1 » (home formel lang §3.2.5). **asset-currency ⚠ 1-streak DIRTY (1 MINOR) → RELAYÉ owner-Q (PAS auto-fixé)** : divergence réciproque-PRIX `1÷price[B,Q]`. Vérifié en source 3 voies : (i) **lang §8.5c:919** (prose) dit `1/price[B,Q]→[Q,B]` tag INVERSÉ, pour fermer le bypass `1/price[BTC,USD]+1/price[ETH,USD]` sur la gate `±` ; (ii) **asset-currency §3.3:102–130** n'énumère AUCUNE arête `1÷price` → tag-drop gelé → `ratio` (donc la somme PASSE en silence), ET §3.3:130 argue DÉLIBÉRÉMENT « le ratio suffit sur l'axe base » (doctrine raisonnée opposée) ; (iii) **lang §4.6.4:687** (énumération close FORMELLE) ne liste que `réciproque lit(1)÷fx`, **OMET** `1÷price` → lang INTERNEMENT INCOHÉRENT (prose §8.5c ≠ énum §4.6.4), et asset-currency reflète fidèlement l'ÉNUMÉRATION. ⇒ Résolution = décision OWNER (touche lang GELÉ §8.5c↔§4.6.4 + override une doctrine délibérée §3.3:130), classe Q1–Q5/P0 → **NON auto-fixé, escaladé** (voir §D owner-Q OQ-AC1). Reste-DU-pass : 0 P0/MAJOR ; maxNodes/citations/§8.5-lettering/@-as-of/byte-identité tous CLEAN côté asset-currency. **color ✅ 1-streak CLEAN** (négatif STRUCTUREL : `color` est catégoriel-FLAT **sans paramètre** — sibling plat de `string`/`clock`/`ui`, PAS un `shader<υ>` → le défaut P0 de covariance est structurellement INAPPLICABLE [pas de `υ` à rendre covariant] ; gradients/palettes = `def`s produisant du `color` plat ou `vec<color>[N]` structurels légitimes, SANS rendre `color` structurel ; 0 constante `maxNodes`/budget portée → staleness impossible ; citation `lang §4.6.3` det-math résout post-merge [puce « Complétion det-math » l.679 nommant color] ; [ColorBars]/[Fill] jamais [Plot], round demi-pair épinglé = byte-id 3 moteurs). **2 NITs cosmétiques** : color:92/:46 réfs cross-doc non-préfixées (résolvent quand même) ; color:82 « absent from det-math » phrasé (levé par :133). **units ✅ 1-streak CLEAN** (A14 `meas[u]` landé lang §3.2.8 [lang:313], sibling A15 `metric[id]` co-réside [lang:315] ; **hunt asset-currency ÉPUISÉ = SAIN** : (a) pas de staleness [seul `1024` = `KiB=1024 B`, pas maxNodes] ; (b) **réciproque `1÷meas[u]→meas[u⁻¹]` TOTALE/dérivable par composition d'exposants — n'HÉRITE PAS la divergence `1÷price` d'asset-currency** car le tag meas EST une carte d'exposants [réciproque = négation mécanique] là où fx est une paire de devises [réciproque = swap → décision explicite = OQ-AC1] ⇒ **confirme OQ-AC1 spécifique à asset-currency, pas systémique** ; (c) meas PLAT, 0 hauteur, pas de `meas<κ>` covariante ; conversions exactes [rationnels épinglés, °F=5/9·+45967/180, seul arrondi=A11 half-even scellé, 0 arrondi neuf → I6/I7] ; affine A2 SAIN [points jamais en produit → composite delta-linéaire] ; couplage compute §3.5/§10-Q7 orthogonal par-axe [meas compose exposants ⊥ metric droppe id]). **3 NITs optionnels** : réciproque `1÷meas` non exemplifiée (parité fx §4.6.4) ; renvoi A15 maintenant que `metric[id]` landé ; épinglage explicite ORDRE-de-fold (pas que les tables). **host-services ✅ 1-streak CLEAN** (l'adversaire a CORRECTEMENT recadré : host-services = **couche EFFETS généraliste** [fichiers, presse-papier, notif, paiements, fontes, embed], **PAS** le plan des sortes C31 marché [`Bar`/`Tick`/`Tf`/`Universe[N]` vivent en lang §C31 l.552, consommés par net/display, pas ici] ⇒ mes hot-points C31/@-clock étaient N/A par construction, signalé au lieu de fabriquer ; **bonne intégrité adversariale** ; 0 staleness [profil app-plane, cite 0 constante lang] ; pare-feu ocap INTACT [default-deny + `[ErrCapDenied]` compile / `[ErrCapRevoked]` runtime = 2 entrées journal distinctes, jamais ambiant, grants non-hérités en embed, ABA/gen couvert par id-domaine/slot-gen] ; catalogue Cmd/Sub §11 ↔ app-plane §3 EXACT ligne-à-ligne ; `[TextMetric]` fontes ↔ display §9 byte-stable I7 ; citations §4.6.3/§4.6.5 résolvent au mergé). **1 NIT** : notation témoin-complétion `C` (déjà dropé au scellé plan-validation). **server ✅ 1-streak CLEAN** (le + sensible byte-identité = le 3ᵉ moteur de l'oracle ; **négatif STRUCTUREL fort** : le serveur n'a AUCUNE surface de réimplémentation — il exécute le MÊME artefact WASM épinglé [server:124-132 §8], donc @-clock closed-only / ties (clé,slot) / round demi-pair / as-of close-gate sont DANS LES OCTETS qu'il rejoue, jamais dans du code serveur divergent ; **lang §4.6.3:671 EXIGE explicitement la byte-id serveur** pour topK/sortBy [« à l'identique à l'interpréteur, au WASM ET au serveur »] ⇒ le changement ties est validé serveur par construction ; 0 staleness [le serveur ne réénonce AUCUNE constante, défère au plan mémoire A13 `Memory min=max` — LE design que compute n'avait pas] ; anti-triche = re-pli du journal clôturé [grader ne resample jamais] ; non-déterminisme tous médiés [rev backend, elapsed hôte, seed PRNG entier épinglé] ; prerender = fold pur write-triggered jamais per-request → 0 barre en formation servie ; 5 docs cross-checkés). **1 NIT** : server:132 clause FP « même-runtime » plus LARGE que le résidu rétréci lang:763 (ULP-transcendantaux) = SOUS-revendication, sens sûr, ne touche pas le lang gelé. **i18n ✅ 1-streak CLEAN** (piège I7 formatage-localisé FERMÉ **par invariant de fermeture UNIVERSEL, pas énumération** : i18n:16 « all locale-dependent behavior reads pinned+versioned CLDR subsets » ⇒ donnée locale non-épinglée IMPOSSIBLE par construction ; 0 staleness [défère build-hash/lock, profil app-plane] ; `fmt.num/price/pct/time` = routine épinglée PARTAGÉE [lang:309 A12, jamais `toString`], DISTINCTE de `math.round` demi-pair lang:668 → 0 citation manquante ; CLDR/MF2/bidi joignent §8.1① lang:699 ; A10 IANA embarquée+épinglée lang:305 ; locale=zone entrée épinglée jamais ambiante [pare-feu] ; **frontière UAX nette : i18n OWNS #9 bidi, text OWNS #29/#14, 0 chevauchement version-locked** ; server prerender locale=client server:148). **2 NITs sous-MINOR** : « plural » vs cardinal/ordinal CLDR (i18n:48, déterminisme tient) ; renvoi A11 en tête pour `fmt.price` decimal (déjà porté transitivement). **text ✅ 1-streak CLEAN** (dernier des 12 ; piège I7 segmentation-UAX FERMÉ : tables #29/#14 pinned+versioned au rang §8.1① [= rang case-table A12], routine partagée interp≡WASM, golden/version, **JAMAIS `Intl.Segmenter`**, 0 version Unicode littérale/plateforme ; **frontière tri-doc NETTE+réciproque** : text OWNS #29/#14 [text:94-103], i18n OWNS #9 [i18n:92-94], display §10.2 CONSOMME les deux + `[TextMetric]` [display:632/816/828, single-owner] → 0 chevauchement ; le « sorted-Map range scan » sur clés string = ordre CODE-POINT du backing [collections:55/126/230, compute §3.5 SSOT] ≠ collation exclue [CmpOrd] lang:155/A12 ; totalité/bornage/ocap OK ; 0 littéral maxNodes → 0 staleness). **3 NITs** : collision lexicale `maxNodes` (cap décode-site paramétrique text:33 ≠ budget graphe 3072 ; PAS de littéral → 0 staleness) ; **SSOT-sync `str.*` plus légère que collections §3.1** (text:98-101 ajoute `graphemes/graphemeAt/graphemeSlice/normalize/replace/truncate/padStart/padEnd` au namespace str.* dont la SSOT = lang §4.6.3, SANS la note datée « répercuté SSOT » que collections §3.1 porte → **À VÉRIFIER au round lang : ces additions pilier sont-elles DANS lang §4.6.3 ou à propager comme Q-col-2 l'a fait pour vec ?**) ; phrasé « interp≡WASM » abrégé.

---
## 🏁 PASS 1-STREAK API — COMPLET 12/12 (2026-07-14)
**11 CLEAN** : net · display · collections · compute(après fix) · app-plane · color · units · host-services · server · i18n · text. **1 owner-Q relayé** : asset-currency → **OQ-AC1** (`1÷price` réciproque, reco B, touche lang gelé + doctrine). **1 DIRTY réel fixé en vol** : compute R1 (A8-set MAJOR périmé `{max/min/highest/lowest/nz}`→`{max/min/nz}` risque byte-id I6 + maxNodes MINOR 1024→3072) `e762990b7` + mirror GUIDE:186. **Valeur du pass** : 2 stalenesses compute + 1 divergence dimensionnelle réelles trouvées contre le lang MERGÉ + frontières UAX/ocap/byte-id confirmées. NITs cosmétiques relayés par plan (voir scoreboard ci-dessus). **Push : synchro origin (fast-forward, 0 clobber).**

**lang (13ᵉ, MANDAT FIX+AMEND+2-CLEAN)** — **round 1 revue DONE** : 4 items confirmés en source (1 MAJOR + 3 MINOR), 0 nouveau ≥MINOR en soundness fraîche. **FIXES APPLIQUÉS `c4a8a6c65`** (additifs, 0 renumérotation) : **[A] OQ-AC1 RÉSOLU option B** — `1÷price[B,Q]→[ErrDim]` (§8.5c:919 ; DÉCISIF : 0 golden n'exerce `1÷price` → 0 casse ; §4.6.4 inchangé ; concordance miroir asset-currency §3.3:130) ; **[B]** lang:207 §5→§4 ; **[C]** en-tête §4.6.4 += « couche de vérification » ; **[D]** `str.*` text §6 propagées SSOT §4.6.3 + note text §6 (fmt.* i18n = note-ledger). **+ §18 Journal d'amendements** (toutes les modifs lang de la session : round OQ-AC1, campagne A14/A15/Q3-C31/Q-col-2/bits.*/A8, intégration flux-opt maxNodes/ties/@clock/as-of). **✅ lang SCELLÉ 2/2** (round A CLEAN [4 fixes CORRECTS & COMPLETS, §18 fidèle, soundness SAINE ; 1 NIT §18 « galerie 1÷fx » corrigé `99eef401c`] + round B CLEAN [scellant — **soundness PREMIÈRE d'option B** : `1` synthétise `lit` jamais élargi en synthèse §3.2.9 B ⇒ A2 ne fire pas ⇒ seul `lit(1)÷fx` énuméré ; **0 idiome `1÷price` légitime sur les 10 plans** ; tout autre `price⁻¹` (num÷price, inv(Mat)) préserve le tag → `±` cross-actif→[ErrDim], défense en profondeur ; treillis/byte-id/totalité/ocap SAINS ; 8/8 str.* propagées ; 4 miroirs cross-doc exacts]). **3 NITs sous-MINOR relayés** (N1 `1÷ratio/num/osc` aussi [ErrDim] = pré-existant/intentionnel ; N2 asset-currency:36 repr-temps sur price = cross-doc ; N3 lang:672 phrasé gating fmt.*).

## 🏁🏁 CAMPAGNE COMPLÈTE (2026-07-14) : PASS 12/12 + OQ-AC1 RÉSOLU + lang RE-SCELLÉ 2/2
**Bilan** : (1) pass 1-streak des 12 plans API — 11 CLEAN + 1 owner-Q (compute 1 DIRTY fixé en vol). (2) OQ-AC1 (`1÷price`) RÉSOLU option B (`→[ErrDim]`) en lang §8.5c + asset-currency §3.3 + §18 journal. (3) lang FIX+AMEND (§18)+RE-SCELLÉ 2/2. **Tout poussé, synchro origin.** Prochaine tâche (owner) : analyse de factorisation/partage de code des plans API (utils/helpers ?) — voir §G.

## §G. CARTE DE FACTORISATION — `docs/DESIGN-flux-factorisation.md` (2026-07-14)
**Livrable** : carte ADDITIVE, NON-NORMATIVE, DESCRIPTIVE du partage de code + topologie de dépendances des plans flux. **Réponse** à la question owner « les plans partagent-ils du code / faut-il un package utils ? » : **PAS de fourre-tout `utils`** (anti-pattern qui casserait la SSOT) ; le partage existe déjà **verticalement** (les plans = COUCHES sur lang, pas des pairs) et pour flux il relève de la **CORRECTION (I7 interdit de dupliquer une routine déterministe), pas du DRY**. Modèle en couches **L0 noyau → L1 FDK épinglé (§4.6.3, cité 13/13) → L2 patterns transverses → L3 surfaces pilier**, graphe de deps **ACYCLIQUE vers le bas** (jumeau `[ErrTotalType]`). **SSOT-par-préoccupation** : un propriétaire unique par pattern (tag-algèbre/as-of/arène→lang ; **slotmap→collections §3.1** [9 citeurs] ; **codec→net** [13 citeurs] ; ocap→host-services ; TEA→app-plane). **2 cibles build-once** : slotmap + codec (bcp cités, 0 module impl). Perf préservée (lambdas inlinées §3.2.9 + monomorphe + WASM ⇒ source partagée spécialisée à la compile) ; API préservées (factoriser l'impl, pas l'interface ; signatures canoniques `vec.slice≡Table.slice`). **Référencement (Q owner, TRANCHÉ)** : **footer labellisé appendé en EOF dans les 16 plans** (net…collections ; PAS de CLAUDE.md — décision owner) nommant les propriétaires (slotmap→app-plane §5b · codec→net §3/§4.4 · …→lang) ⇒ un agent qui lit un plan pour l'implémenter voit la discipline sans ouvrir la carte. **Line-safe** : append-EOF ⇒ 0 numéro de ligne existant ne bouge (vérifié `compute:383` intact, protège les ~44 réfs-ligne inter-plans fragiles). **✅ VALIDATION 3-STREAK COMPLÈTE (SCELLÉ 3/3, 2026-07-14)** : round 1 CLEAN + round 2 CLEAN (re-vérif factuelle indép.) + round 3 CLEAN (complétude/actionnabilité/cohérence footer↔carte↔§9) — 0 finding ≥MINOR. Un round-1 ANTÉRIEUR avait trouvé 2 MAJOR + 2 MINOR RÉELS (owner slotmap faux « collections §3.1 »→app-plane §5b ; consommateurs fabriqués screener/server/pack ; compteur 13/13→honnête ; modules L1 vecstd/det-math) — corrigés+vérifiés en source, PLUS §9 corrigé (décrivait « étendre header » alors qu'un footer fut employé). **NITs résiduels non-bloquants (optionnels)** : §6 cite lang §3.2.9 pour la défonctionnalisation dont le verbatim est en §3.2.3 (§3.2.3 déjà co-citée) ; §4 pourrait ajouter une ligne Tree/node-pool (collections §3.5) ; liste as-of §4 sous-inclusive ; formulation « grep renvoie 16 ».

## ✅ LIVE (2026-07-13 — CAMPAGNE COMPLÈTE : 3 piliers scellés + Q1-Q5 + P0 join-law + 7 owner-Qs, TOUT re-validé 2-CLEAN + COHÉRENCE CROSS-DOC confirmée. RESTE = SEULEMENT LE PUSH [bloqué SSH].)
- **🏁 SCELLAGE COMPLET : net ✅ · display ✅ (re-seal) · collections ✅ (2/2 chacun).** Synthèse owner LIVRÉE
  (verdict ×3, grille « API parfaite » C1–C8, spine de réutilisation, question import). Capturer ici si re-demandée.
- **4 DÉCISIONS OWNER revue-API APPLIQUÉES (2026-07-13, toutes = solution SOTA)** : **Q1** `layout.treemap`
  POSITIONNEL + poids-nul→rect zéro-aire (compute §6b `78ae3059d`) ; **Q2** clés `variant` NULLAIRES natives
  par index-de-constructeur (compute §3.5 + collections §6/§11 `47e78de1e`) ; **Q3** `Bar`/`Tick` projection
  kindée en lecture, opaques à la construction (lang C31 journal #2 `978d859f8`) ; **Q4** concordance
  chart-types (treemap = scanUp/scanDownBatch, pas tree.fold) + text §6 (usage oracle UAX) (`c77409667`).
  Compute/lang/text = piliers **HORS-campagne**, édités sur GO owner, additifs + amendements datés owner-signés
  → réconciliation avec sessions concurrentes AU PUSH.
- **✅ DÉCISIONS Q1-Q4 RE-VALIDÉES 2-CLEAN (5/5 plans impactés — ordre owner « 2 streak les plans impactés »)** :
  gate cohérence (DIRTY : 3 défauts de mes édits → corrigés `3a8258b04`) puis 2 CLEAN par plan : text ✅ · lang ✅ ·
  compute ✅ · collections ✅ (R1 DIRTY §11-propagation `272b099d0`) · chart-types ✅ (R2 DIRTY sunburst→layout.radial
  `dde79d893`). Détail = §S scoreboard RE-VALIDATION. **Contrat scellé scanDownBatch INCHANGÉ (word-diff).**
- **✅ TASK 1 (passe cosmétique NITs) + TASK 2 (Q5) FAITES (`f7c026cb7`, owner GO « do 1 and 2 ultrathink SOTA »)** :
  **Q5** a résolu l'owner-Q layout.radial/sunburst par la SOTA (≠ le « pin layout.radial » naïf) : `layout.radial(tree,r)`
  est un placement WHOLE-TREE de nœuds (dendrogramme) — PAS le sunburst ; le sunburst = partition proportionnelle 1-D
  mono-niveau ⇒ **nouveau primitif `layout.partition(weights, arc)`** (compute §6b Amdt#3, positionnel + poids-0→dégénéré,
  miroir 1-D de layout.treemap ; scission D3 treemap/partition/tree). chart-types sunburst → `layout.partition`. **Cosmétiques**
  appliqués (compute l.173 glose/l.179 composite ; chart-types l.104/note ; lang bar.close) ; collections/text NITs
  SKIP (R2 les a bénis non-issues, éviter de perturber le scellé). **Q5 touche compute+chart-types (scellés) → RE-VAL EN
  VOL** (compute R1 `a5dfa0a977fd442a6`, chart-types R1 `a9df7c510c56def9c`). CLEAN ⇒ 1/2 puis R2 ; DIRTY ⇒ fix+reset.
  lang cosmétique = NIT (reste scellé). Voir §S RÉSULTATS pour l'état live.
- **✅ Q5 SCELLÉ 2/2** (compute + chart-types re-validés post-`layout.partition`) + NIT « Deux »→« Trois » corrigé (`a00b04842`).
- **🔴 VAGUE FINALE « fix everything » (owner GO) — EN COURS.** L'item de ledger `[net-R]` (que j'avais annoncé
  in-scope puis OUBLIÉ — dette) a été traité… et a fait tomber un **P0 CROSS-DOC PRÉ-EXISTANT** :
  - **P0 : deux lois de join SCELLÉES incompatibles.** display §3 déclarait `shader<υ>` **COVARIANT**
    (`⊔` porté sur `υ`, « hauteur = celle de `υ` »), **dérivé de** net §3 (« `codec<κ>` paramétré comme `vec<κ>[n]` ») ;
    or compute §2.1 (scellé) dit **« identité-ou-`⊤`, sans join paramétrique »** et le **master GELÉ lang C31** range
    `shader` parmi les **NŒUDS PLATS**. display était l'outlier ⇒ **amendé PLAT/INVARIANT** (`316e27256`).
  - **Mes 3 justifications initiales étaient FAUSSES** (attrapées) : « comme le `n` de `vec<κ>[n]` » (FAUX — `vec` est
    un AXE DE COERCITION : `κ` covariant, `n` élargissable, join `max`) ; « ajouterait de la HAUTEUR » (non concluant) ;
    « I7 cassé » (faux invariant). **Argument DIRIMANT réel** : lang **définit** STRUCTUREL par le join
    **composant-à-composant** ⇒ un `codec`/`shader` covariant SERAIT structurel, ce que net §3 (scellé) interdit.
  - **Q-col-2 FAIT** (`0378075ba`) : dérive SSOT réelle — lang §4.6.3 (propriétaire de `vec`) ignorait
    `push`/`pop`/`first`/`last`/`slice` déclarés par collections §3.1 ⇒ répercutés + sémantique d'occupation épinglée.
  - **TOUS LES R1 ONT RENDU DIRTY — 5 défauts RÉELS dans mes propres édits, tous corrigés** :
    · **net R1** : 3 justifications fausses + le **P0** display⇄compute. · **display R1** : mon amendement
      AFFIRMAIT « les gloses covariantes sont retirées » — **FAUX en source** (2 résidus NORMATIFS) + mis-pointer.
    · **net R1-redo** : 2 citations encore fausses — dont une **RÉ-IMPORTANT le parallèle `vec`** par lequel le P0
      s'était propagé. **+ PREUVE adoptée (bien plus forte) : un codec est BIDIRECTIONNEL** (il encode aussi) ⇒ `κ`
      produit ET consommé ⇒ **DOIT être invariant** (règle `Cell<T>`/`IORef`) ⇒ **la covariance est UNSOUND**, point.
    · **lang R1 + collections R1 (CONVERGENTS)** : j'avais écrit une **LOI FAUSSE dans la SSOT** — « les 5 complétions
      sont Toutes LENGTH-PRESERVING » alors que `slice` = « sucre take/drop » **raccourcit (const)** [loi T1 gelée] et
      que `first`/`last` sont des **LECTEURS**. + `slice(i,j)` collisionnait avec le `Table.slice(at,len)` **GELÉ**.
      + `pop` sur vide non épinglé (impl naïve : `idx = −1` ⇒ hors-borne). **Corrigé : 3 classes distinctes.**
  - **VAGUE DE REDOS — TOUS LES 4 PLANS À 1/2, R2 SCELLANTS EN VOL.** Chaque édit de cette vague a été
    DIRTY ≥1× (jusqu'à 4× pour net), TOUS corrigés ; désormais 4 CLEAN d'affilée sur texte corrigé :
    · **lang ✅ SCELLÉ 2/2** (R1-redo + R2 CLEAN — dispatch par-kind, slice total, FBIP×A13) · **display ✅ SCELLÉ 2/2** (R1-redo-2 + R2 CLEAN — shader P0 vs 3 autorités convergentes, Q-disp-1/2/3 validés, pose n'enfle pas le journal)
    · **collections ✅ SCELLÉ 2/2** (R1-redo + R2 CLEAN — face-séquence, slice=drop.take verbatim, Q1/Q2 re-confirmés) · **net ✅ SCELLÉ 2/2** (R1-redo-3 + R2 CLEAN — retrait de la preuve invalide ne laisse AUCUN trou de soundness [monomorphisation suffit] ; Recv reste covariant [variant structurel] ; cross-doc net/compute/lang/display alignés plat-invariant).
    **🏁🏁 TOUT SCELLÉ + CROSS-COHÉRENT.** Vague « fix everything » close (net/display/lang/collections 2/2) ; display re-scellé 2/2 après complétion `layout.partition` ; les 2 sweeps cross-doc CONFIRMENT la cohérence (0 P0-sibling join-law, 0 divergence de signature). net/display/lang/collections re-scellés. Reste : (1) **sweep cross-doc A (join-laws) = ✅ 0 contradiction — le P0 shader était UNIQUE** (couverture exhaustive : toutes sortes catégorielles/host-opaques/paramétrées/structurelles + tags dimensionnels fx/metric/meas/decimal/(B,Q) sur 10 docs, tous cohérents master lang §3.2) ; **sweep B (primitives/citations) = ✅ 0 divergence de signature, 2 bug-templates (slice, §2.1→§2.3) confirmés corrigés** — 1 MINOR + NITs, tous hors classe-signature :
    · **[relais §F — §376 périmé]** orderflow:109 / REVIEW-gap-closure:205,211 / HANDOFF-review-resume:36 citent « compute §376 » pour la loi A8 (na-absorption) — mais compute:376 = `geom.bezier` (le `§`=n° de ligne a dérivé après l'expansion §6b Q1/Q3/Q5) ; l'autorité A8 = **lang §3.2.8** (co-citée par NOM ⇒ non-load-bearing). Docs SECONDAIRES hors campagne + risque d'ownership concurrent ⇒ **RELAIS owner, non édité** (fix : re-pointer → lang §3.2.8 / compute l.197).
    · **[FAIT]** display §4.7 l.207 + l.808 : énumération `layout.*` **omettait `layout.partition`** (ma propre lacune de propagation Q5) → **complété** ; display re-validé.
    · **[ledger cosmétique]** chart-types:256 glose `partition(nodes,…)` = NIT mining-golden déjà adjugé ; nom « display » surchargé sur 2 fichiers (DESIGN-display.md moteur vs DESIGN-flux-display.md pilier) = hazard structurel, note d'en-tête suffit.
  **🏁 COHÉRENCE CROSS-DOC CONFIRMÉE** (2 sweeps : 0 P0-sibling join-law + 0 divergence de signature primitive). (2) push bloqué SSH.
    ⚠ NE PAS ÉDITER net/display/lang/collections avant leurs verdicts R2.
  - **LEÇON (à retenir)** : ma faiblesse systématique = **propager un édit à TOUS ses sites** + **vérifier CHAQUE
    citation**. 5 rounds l'ont attrapée. Méthode imposée désormais : après tout édit, **grep jusqu'à ZÉRO** le motif
    retiré (et vérifier que chaque `§N.M` cité RÉSOUT en source) — ne jamais faire confiance à sa propre édition.
  - **PRÊTS À APPLIQUER dès le verdict display** (Q-disp-1/2/3, préparés) : (1) **pose de vue sous `controls:`** —
    épingler la doctrine (rappel additif A0 émettant un record de pose BORNÉ, journalisé ⇒ rejeu déterministe, pose
    `[SlotGeom]` verdict-exclue ; l'échappatoire v1 `controls: None` + pose-dans-le-Model EXISTE déjà, l.366) ;
    (2) **lint d'unicité des `key:`** statiquement décidables + **épingler le comportement RUNTIME d'une clé dupliquée**
    (déterministe + diagnostic, jamais UB) ; (3) **valeurs A0 à figer** (`LIGHT_MAX` l.240, liste `controls` l.650,
    formats d'`Export` l.686) → **registre CLOS owner-amendable** (patron C31).
- **Reste après ça** : push (bloqué SSH).
- À cette date, neuf commits étaient en attente sur le remote historique.
- Snapshots des bases de round : `scratchpad/*@R*base.md` (l'orchestrateur lit les snapshots).

## 1. Mission (ordre owner 2026-07-12, verbatim essentiel)
Revue de **QUALITÉ D'API** en profondeur des 3 plans `docs/DESIGN-flux-net.md` (596 l.) ·
`docs/DESIGN-flux-display.md` (758 l.) · `docs/DESIGN-flux-collections.md` (195 l.) :
« c'est complet ? les interfaces proposées sont state of the art ? élégantes ? flexibles ?
performantes ? sans pièges ni défauts ? **Définir les critères d'une API parfaite**, suffisamment
complète et flexible pour tout réaliser. » Ce sont des **fondations critiques scellées à la base
de tout l'écosystème** — performance et correctness critiques. Les agents ont le droit de **mettre
à jour les plans in place**, avec une section « ## Amendement — revue de qualité API (2026-07-12) »
en fin de fichier expliquant les modifications. Travailler **directement dans game-draft**.
Consignes additionnelles : prioriser les tâches les plus difficiles ; l'orchestrateur fait AUSSI
son propre ultrathink de tous les plans ; handoff entre chaque étape.

**Distinction vs campagnes passées** : api-ventilation (r1–r18, scellage cohérence/anti-dérive —
ces 3 plans y furent scellés 2-CLEAN en vagues) ; flux-plan-validation (validation individuelle
des 5 plans API récents units/text/i18n/host-services/server — ces 3 docs y étaient HORS scope).
CETTE campagne = qualité de DESIGN (complétude/SOTA/élégance/flexibilité/perf/pièges), pas
anti-dérive. Ne pas re-litiger les décisions scellées SAUF défaut réel de design dessous.

## 2. Setup / invariants de campagne
- Chaque agent ne touche QU'À son fichier (possession exclusive) — pas de conflit possible.
- Édits : ADDITIFS (aucun gel P0 rouvert — treillis §3.2, grammaire §4.1, 4 contrats §8.1,
  pare-feu APP §5, [SceneLit], frontière WASM/rendu §7.2) ; JAMAIS renuméroter/supprimer une
  section (ancres §N.M citées par les autres docs — sous-sections « b »/« bis » seulement) ;
  style maison (français dense, corps clean-spec sans dates) ; amendement = seul endroit méta.
- Si un fix exigerait de rouvrir un gel → PAS d'édit, question owner dans le rapport.

## 3. Agents en vol (Fable, background, lancés 2026-07-12 ~depuis ce clone)
| Agent | Fichier | Livrable |
|---|---|---|
| A-net | docs/DESIGN-flux-net.md | rapport (verdict/grille/findings par sévérité/questions owner) + édits in place + Amendement |
| A-display | docs/DESIGN-flux-display.md | idem |
| A-collections | docs/DESIGN-flux-collections.md | idem |

Si un agent MEURT sans rapport (précédent connu : Fable × limite de session pendant les
scellages) : vérifier `git -C <worktree>/m0trading-retrofit diff` — si édits partiels
NON expliqués par un Amendement, `git checkout -- <fichier>` puis RELANCER avec le mandat §4
(1 relance Fable ; 2ᵉ mort → fallback Opus, précédent owner du 2026-07-12).

## 4. Mandat agent (squelette de relance — un agent par plan)
« ultrathink. Reviewer d'API senior. Repo `<worktree>/m0trading-retrofit`, branche
wyckoff-game-draft tip 0dfaeb8f8. N'édite QUE ton plan. (1) Lis ton plan EN ENTIER puis
DESIGN-flux-lang.md + DESIGN-flux-app-plane.md EN ENTIER + le GUIDE de ton pilier + lectures
ciblées (frères, host-services/server pour net ; compute/text/i18n pour display ; compute pour
collections). (2) DÉFINIS ta grille d'API parfaite : complétude d'expression, orthogonalité/
composabilité, économie de concepts, misuse-resistance, performance par construction (garbage-less,
borné, coûts prédictibles), flexibilité/évolutivité additive, cohérence maison, précision de spec
(implémentable sans deviner), + critères du domaine (net : résilience/livraison/contre-pression/
auth/observabilité ; display : layout/identité-diff/animation/interaction/texte/3D/a11y/DPR/
2-strates ; collections : éviction/débordement, itération déterministe, clés composées, curseurs/
handles, coûts amortis réels). (3) ANALYSE section par section vs SOTA (net : Elm Cmd/Sub, Rx,
WHATWG Streams, gRPC, MQTT, Kafka, libcurl, QUIC, Protobuf/FlatBuffers/SBE/simdjson ; display :
SwiftUI/Compose/Flutter, React/Solid, ImGui, Skia, three.js/Bevy, WebGPU, WAAPI, D3/Vega-Lite,
moteurs de jeu ; collections : Rust std, Swift Collections, persistantes HAMT/im-rs, Python,
flat_map, NavigableMap, APL, Arrow) + scénarios exigeants en pseudo-Flux (net : L2 10k msg/s
snapshot+delta+resync, OAuth2+réabonnement 200 subs/1 WS, download 2 Go Range+progress, RSS ETag,
GraphQL sub keep-alive+jitter, webhook HMAC, pagination curseur invalidée, throttling+coalescing,
skew/late-data, failover WS→SSE→poll ; display : chart 100k barres×40 indicateurs 120 Hz, heatmap
L2 temps réel, dashboard 50 tuiles responsive, treemap 3 niveaux, jeu 60 Hz rejouable, 3D 10k
instances+LOD, scrub replay, a11y, multi-DPR, thème live, RTL/CJK, export déterministe,
spectateur ; collections : carnet L2 Map+top-K, fenêtre glissante+agrégats, LRU Map+Deque,
union/intersection Sets, Tree scene-graph re-layout, groupBy+topK, heap ?, Counter, index 2-clés,
replay borné+éviction). Cherche des CONTRE-EXEMPLES aux invariants revendiqués. (4) AMÉLIORE in
place (contraintes §2 de ce handoff). (5) Amendement fin de fichier. (6) Vérifie cross-refs/ancres
(grep) + relis tes hunks. Rapport : VERDICT, grille+notes avant/après, findings numérotés
HIGH/MEDIUM/LOW/NIT avec action (FIXÉ/CONSIGNÉ/DROPPÉ+raison), findings hors-périmètre,
questions owner, liste des § touchés. »

## 5. Protocole post-agents (triage — discipline des campagnes, elle a payé)
1. **Verify-in-source CHAQUE édit** : `git -C … diff -- docs/DESIGN-flux-<x>.md` hunk par hunk —
   le fix est-il sain ? additif ? ancres intactes ? amendement fidèle au diff ? (les campagnes ont
   attrapé ×4 des fixes eux-mêmes défectueux). DROP les nits manufacturés avec justification.
2. Cross-plan seam audit (passe orchestrateur, §É steps 2-4) : réconcilier avec les findings agents.
3. Commit PAR PLAN : `fix(flux-<x>): revue qualité API — <résumé des fixes>` (granulaire, fichiers
   nommés seuls). Le handoff se committe à chaque étape (`docs(flux): handoff revue API — step N`).
4. Findings hors-périmètre croisés (agent X sur le doc Y) : arbitrage orchestrateur — appliquer
   via l'agent propriétaire ou en direct APRÈS la fin des agents (jamais pendant), ou question owner.
5. Synthèse finale owner : verdict par plan, LA grille canonique (fusion des 3 + la mienne),
   findings majeurs, questions owner, décision push (HOLD par défaut).

## S. PHASE 2 — SCELLAGE FULL-RIGOR 2-CLEAN (ordre owner 2026-07-12, 2ᵉ msg)
« we go back to full rigor 2 streak validation each step, tracking any deferred items and
issue that could be solved directly. Make 2 streak validation seal on each step that previously
did not seal 2 streak, then continue SOTA implementation. » + « you take the lead » (les Fable
mouraient ; orchestrateur = **Opus 4.8 1M ctx**, reviewer-of-record + triage + fix).

**Méthode (méthode §3 des campagnes flux-program, adaptée)** : chaque plan a reçu 1 passe de
revue qualité (pass 1, committée) — AUCUN n'est scellé 2-CLEAN dans CETTE campagne. Round de
scellage = adversaire(s) Opus INDÉPENDANT(s) attaquant le **texte committé courant** (défauts
réels restants, **Y COMPRIS dans les fixes de pass 1** — les campagnes ont pris ×4 des fixes
défectueux), REPORT-ONLY (verdict CLEAN/DIRTY + findings + fidélité amendement/cross-refs) ;
l'orchestrateur fait SA passe ultrathink en parallèle (reviewer-of-record). **CLEAN du round ⟺
adversaire ∧ orchestrateur ne trouvent AUCUN défaut réel** (nits droppés motivés). DIRTY ⇒
fix-in-source + commit + **streak→0**. **SEAL = 2 CLEAN consécutifs.** Base de round = tip
committé ; snapshots figés `scratchpad/*@sealbase.md`.

**Scoreboard scellage (tous 0/2 au départ de la phase 2)** — prioriser le plus dur d'abord :
| Plan | L | Streak | Rounds |
|---|--:|---|---|
| **display** (le + dur : 5 surfaces, 2 strates, 3D/input/a11y) | 845 | **✅ 2/2 RE-SCELLÉ** | SCELLÉ 2/2 (R1-R4) → dé-scellé (treemap §4.7) → **re-seal R1 CLEAN · re-seal R2(scellant) CLEAN** (§4.7 cite `scanDownBatch` EXACTEMENT vs collections COURANT dont contrat R8 ; 0 régression ; défère à juste titre le contrat à collections ; 1 couture RELAIS→collections l.71 « flat, profondeur const » corrigée `ba9f4cb5d`) |
| **net** (théorème de placement, contre-pression, résilience) | 664 | **✅ 2/2 SCELLÉ** | R1/R2 DIRTY · R3 CLEAN · R4 DIRTY (WT) · **R5 CLEAN · R6(scellant) CLEAN** (fix WT re-éprouvé chemin neuf, Recv=7, 2 candidats ≥MINOR downgradés NIT, C31↔§7.3=escalade owner) |
| **collections** (le - éprouvé hors campagne, mais + court) | 306 | **✅ 2/2 SCELLÉ** | …R9 DIRTY (ancre R8 « positionnel » réfutée) · R10 DIRTY (fix R9 re-ancrait sur l'INVERSE « permute » — `applyAll` compute §6b l.375 POSITIONNEL le réfute → ré-ancrage AGNOSTIQUE `3e5629e01` + préfixe-dense `ee8e06443`) · **R11 CLEAN · R12(scellant) CLEAN** (R12 mort 2× infra [0-outil + socket FailedToOpenSocket], RESUMÉ 2× via SendMessage ; 304 l. relues, 30 citations gelées vérifiées EXACTES, surface hors-§3.5 ré-auditée à neuf + 3 sondes §3.5 ; `git diff ee8e06443..HEAD` collections vide ⇒ R11≡R12 byte-id) |

**Display R2** : adversaire Opus a trouvé que **mon fix R1 §4.3b était lui-même défectueux** (auto-fit
wrap/flow rangé « [SlotGeom] hors-oracle » contredisait §4.3/§7.4). Re-corrigé : deux axes ORTHOGONAUX
(byte-identique au REJEU à largeur journalisée VS teinté [SlotGeom]/verdict-exclu) ; §4.3 = source
canonique ; const-fold gaté Start aux 2 axes (F2) ; citation weights (F3). 5 autres fixes R1 sains.
**Leçon 2-CLEAN confirmée : 2 rounds de suite ont trouvé des fixes défectueux — le streak DOIT rester
0 tant qu'un round n'est pas CLEAN.** R3 auditera la reformulation §4.3 (3ᵉ passe sur cette zone).

**Net R1** : adversaire Opus DIRTY — MEDIUM = §5.3 `dedup(byKey)` (premier-gagne) est le combinateur
INVERSE du coalescing carnet (dernier-écrit-gagne) → `scan` upsert slotmap ; 5 LOW (net:source via
CAPACITÉ pas contributes, « A0 autorise », [ErrField] au lien, verbatim/injection, pacing sortant
app-side). `Recv` intact 7 bras. **Collections R1** : adversaire Opus DIRTY — 4 MEDIUM (treemap
multi-doc réconcilié = mon O-2 + display MED-1 ; ABA handle Tree ; floorKey §3.6 hors-[CmpOrd] ;
map×na) + 6 LOW. Substrat sain, 0 HIGH. **Les 3 plans : R1 DIRTY+purgé, streak 0/2, besoin R2+R3.**

**Display R1 (base 5b456d647→fix 93ab74aea)** : adversaire Opus DIRTY (2 MEDIUM treemap+UAX#14,
4 LOW/NIT gap/SSOT/ErrDim/arité) + finding orchestrateur O-1 (offsets flex [SlotGeom], manqué par
l'adversaire — convergence sur le treemap = mon O-2). Tout verify-in-source + purgé. Streak reste
0/2 (R1 DIRTY) ⇒ besoin R2+R3 CLEAN. **Un fix pendant : collections §3.5 « scanDown (rects) »
sur-vend encore** (à corriger au triage collections : scanDown INVOQUE layout.treemap, ne le
remplace pas) — display §4.7 est déjà correct de son côté.

**🏁🏁 DEUXIÈME SCELLAGE : net 2/2 (2026-07-13).** Le pilier RÉSEAU (664 l.) est SCELLÉ 2-CLEAN.
Parcours : pass-1 (23 findings, 3 HIGH) → R1 DIRTY (coalescing dedup) → R2 DIRTY (injection frame) →
R3 CLEAN → R4(scellant) DIRTY (livraison WT `s: Stream` mal-typé) → R5 CLEAN → R6(scellant) CLEAN
(R6 mort sur erreur API mid-analyse, RESUMÉ via SendMessage, a conclu ses 2 candidats ≥MINOR en
downgrade NIT). Reste net : 2 NITs de polish (labelling `[ErrQuota]`/`[ErrCapDenied]`-runtime ;
`Sample(clk:clock)` sur-admissif hérité de la sorte clock plate) + escalade owner-lang C31↔§7.3.
**Il reste collections (1/2, R7 scellant en vol).**

**🏁 SCOREBOARD RE-VALIDATION post-décisions — COMPLET 5/5 (ordre owner « il faut 2 streak les plans impactés », 2026-07-13).**
Les 4 décisions owner ont amendé 5 plans → chacun **RE-VALIDÉ 2-CLEAN** : text ✅ · lang ✅ · compute ✅ · collections ✅ · chart-types ✅.
2 DIRTY en route (collections §11-propagation, chart-types sunburst→layout.radial), tous deux corrigés + re-CLEAN. **Le lot de décisions Q1-Q4 est intégralement 2-streak validé.**
| Plan impacté | Édit décision | Streak | Note |
|---|---|:--:|---|
| **collections** | Q1 note §3.5 + Q2 admission §6/§11 | **0/2** | était 2/2 PUIS amendé (surface scellée) → re-seal |
| **compute** | Q1 §6b positional + Q2a §3.5 SSOT variant | **0/2** | pilier hors-campagne amendé (amendement daté) |
| **lang** | Q3 C31 Bar/Tick projection (journal #2) | **0/2** | pilier hors-campagne amendé |
| **chart-types** | Q4 treemap = scanUp/scanDownBatch | **0/2** | doc tiers, clause concordance (édit mineur) |
| **text** | Q4 §6 usage oracle UAX #14 | **0/2** | doc tiers, clause concordance (édit mineur) |
Séquence : (1) gate cohérence `ad9790e412efa04f1` = **DIRTY** (1 MAJOR `bar.volume: quantity`≠net §7.3 `volume` + 2 MINOR
`bar.ts`→openTime, concordance chart-types incomplète) → **corrigé `3a8258b04`** (+ slip `close−open→level`) ; (2) **ROUND-1 PAR
PLAN EN VOL** (tip `3a8258b04`, angles dédiés) : compute=`a8bcf0a1b355ed5e8` · collections=`ac155b5f3c321b7db` · lang=`aea2b346cc2f39b46`
· chart-types=`a8a40cbd89396770d` · text=`acfeb31f8e98ab399` ; (3) CLEAN⇒plan 1/2 puis round-2 ; DIRTY⇒fix+reset (re-gate si cross-cutting). Reviewers Opus.
**RÉSULTATS (MàJ live — ✅ 5/5 RE-VALIDÉS)** : **text ✅ 2/2** · **lang ✅ 2/2** · **compute ✅ 2/2** · **collections ✅ 2/2** (R1 DIRTY §11-propagation → fix `272b099d0` → R1-redo+R2 CLEAN) · **chart-types ✅ 2/2** (R2 DIRTY sunburst→`layout.radial` → fix `dde79d893` → R1-redo+R2 CLEAN). **Les 5 plans impactés par Q1-Q4 sont re-scellés 2-CLEAN.**
**+ Q5 (nouveau primitif `layout.partition` pour le sunburst, `f7c026cb7`) + passe cosmétique** ré-ouvrent compute+chart-types →
**✅ RE-VAL Q5 COMPLÈTE** : **chart-types ✅ 2/2 · compute ✅ 2/2** (R1+R2 CLEAN chacun ; compute R2 mort infra ConnectionRefused → resumé → CLEAN). golden `layout.partition` I7-solide (cumsum ordre-figé + snap borne-externe → Σ=arc exact), ledger §9 = même statut stub que treemap (0 asymétrie), 1-thread≡N-thread, sert sunburst+icicle, dégénérés backstopés. lang cosmétique = NIT (reste scellé). NIT « Deux »→« Trois » corrigé post-seal (`a00b04842`). **Q5 SCELLÉ. Reste : push (bloqué SSH).** · **chart-types 1/2** : R1 CLEAN → R2 DIRTY (sunburst mal-cité `layout.treemap`, doit être `layout.radial` compute §6b) → fix `dde79d893` → R1-redo CLEAN ; **R2 scellant `a2901d89ebb13003b` EN VOL**. Bilan re-val : 2 DIRTY (collections §11 propagation, chart-types sunburst) — les deux du MÊME type (propagation/primitif incomplète), attrapés par angles frais R2. Contrat scellé scanDownBatch NON régressé (word-diff). Reste : collections R2 + chart-types (R1-redo + R2).

**🏁🏁🏁🏁 CAMPAGNE — 3/3 PILIERS SCELLÉS 2-CLEAN (2026-07-13).** net ✅ · display ✅ (re-seal) ·
**collections ✅** — la phase de SCELLAGE full-rigor est CLOSE. collections a scellé au R12 (R11 CLEAN
1/2 → R12 CLEAN 2/2) ; la zone chaude §3.5 `scanDownBatch` a absorbé R7→R11 (5 fix, dont 2 dans mes
propres fix R9/R10) puis atteint son point fixe (ré-ancrage AGNOSTIQUE : le contrat n'asserte RIEN sur
l'ordre de `layout.treemap`, plus rien à falsifier) ; R12 a relu 304 l. + 30 citations gelées + toute
la surface hors-§3.5 → 0 finding ≥ MINOR. **Reste (post-scellage)** : (a) passe cosmétique NITs
(ledger §D, owner-gated) ; (b) **synthèse finale owner** (§É step 6) ; (c) push des 9 commits (bloqué SSH).

**🏁🏁🏁 QUATRIÈME SCELLAGE (collections) : détail R12.** R12 (round scellant) est mort DEUX fois sur
infra — 1ʳᵉ fois abort 0-outil (spurieux), 2ᵉ fois `FailedToOpenSocket` mid-lecture — RESUMÉ 2× via
SendMessage (patron net R6). Au 3ᵉ run : CLEAN. Couverture vérifiée : §3.1-§3.4 (Vec/Deque/Map/Set),
§4 Foldable/toVec, §6/§11 zone-clé, §8 compositions, §5/§7/§9/§10/§12 + 3 sondes neuves §3.5 (where/mask
×scanDownBatch ; « aveugle-permutation » ×§10 additivité ; treemap composé ×§8) — toutes cohérentes.
2 sous-NITs cosmétiques seulement (→ ledger). collections `docs/DESIGN-flux-collections.md` = SCELLÉ.

**🏁🏁🏁 TROISIÈME SCELLAGE (re-seal) : display 2/2 (2026-07-13).** display avait été dé-scellé pour
la citation treemap §4.7 (le R7 collections avait prouvé la composition `scanDown` non-exprimable).
Re-seal R1 CLEAN → re-seal R2(scellant) CLEAN : l'adversaire a confronté §4.7 au collections COURANT
(dont le contrat R8) sous un angle NEUF (après R8) et confirmé la citation `scanDownBatch` exacte,
0 régression, 9 `[ObsDeterminism]` intacts. **Découverte-clé convergente** : display §4.7 DÉFÈRE à
juste titre le contrat de réconciliation à collections §3.5 (ne sur-couple PAS le contrat interne) —
donc quand R9 (collections, concurrent) a trouvé que l'ANCRE de ce contrat était fausse, le défaut
était PUREMENT côté collections ; display est resté correct/scellé. Seule couture : le relais l.71
(collections), corrigé `ba9f4cb5d`. **display = 3 fois scellé, définitivement 2/2.**

**⚑ R9 collections (le finding le + profond de la campagne, 3ᵉ couche sur `scanDownBatch`).** R7 =
primitif manquant ; R8 = comment `ret` est lu (par index) ; **R9 = l'ANCRE du « par index » est-elle
vraie ?** Le contrat R8 justifiait la lecture par-index comme « miroir de la sortie POSITIONNELLE de
`layout.treemap` » — or l'autorité GELÉE citée compute §6b (`docs/DESIGN-flux-compute.md` l.383) est
un STUB « by-consumer » qui n'épingle PAS l'ordre de sortie, nomme **squarify** (qui TRIE les poids
décroissants), et contient `hull` (l.378, `vec→vec` longueur ≤ n) qui PROUVE qu'un `vec→vec` de §6b
n'est pas positionnel par défaut. Si `layout.treemap` émet trié, `ret[j]` = rect du j-ᵉ plus GROS
poids ≠ enfant j ⇒ mésattribution déterministe cassant le use-case FONDATEUR (treemap). Classe
précédent-R4 (un scellé repose sur une propriété que son gel cité n'établit pas). **Fix voie-(a)
collections-locale `ba9f4cb5d`** : re-basé sur l'obligation-de-LAMBDA (la lambda DOIT rendre `ret` en
ordre-enfants ; dé-permute si layout.treemap trie) — règle de lecture PAR INDEX inchangée (I7), seule
l'ancre change ; + occupation = `count` (§3.1) ferme le `na`-interne (⇒ rejet, jamais un trou). **Voie
(b) owner-relais tracée §D** : épingler `layout.treemap` POSITIONNEL à compute §6b rendrait la
dé-permutation inutile (display §4.7 partage alors la citation légitimée). Streak collections 0/2, R10 scelle.

**🏁 PREMIER SCELLAGE : display 2/2 (2026-07-13).** Le pilier AFFICHAGE (842 l.) est SCELLÉ
2-CLEAN. Parcours : pass-1 (18 findings, 2 HIGH) → R1 DIRTY (2 MED) → R2 DIRTY (mon propre fix
§4.3b défectueux, attrapé) → R3 CLEAN → R4(scellant) CLEAN. Le round scellant a re-prouvé §4.3/
§4.3b sain par contre-exemple frontière indépendant, 8/8 coutures conformes, comptes d'invariants
vérifiés (0 sorte/grammaire/flèche/[ObsDeterminism] neuve). Reste sur display : NITs cosmétiques
(aucun ouvert de mémoire — display n'a laissé que le relais collections childWeights, côté collections).

## D. LEDGER DES ITEMS DIFFÉRÉS / QUESTIONS (tracking owner — résoudre en direct si in-scope)
Résolus en direct = marqués [FAIT]. Questions owner = [Q]. Différés hors-scope = [DIFF].

**✅ DÉCISIONS OWNER TRANCHÉES + APPLIQUÉES (2026-07-13, revue qualité API — toutes = solution SOTA)** :
- **Q1 [FAIT — supersede relais-R9b]** `layout.treemap` POSITIONNEL + poids-nul→rect zéro-aire → compute §6b (amendement #1, `78ae3059d`) ; collections §3.5 voie-(b) « adoptée », lambda passe-plat (`47e78de1e`).
- **Q2 [FAIT — supersede Q-col-4]** clés `variant` NULLAIRES natives (index de constructeur) → compute §3.5 SSOT étendue (`78ae3059d`) + collections §6/§11 admet (`47e78de1e`). `Map(Side,Book)` natif. Variant à charge reste exclu.
- **Q3 [FAIT — supersede escalade C31↔§7.3]** `Bar`/`Tick` = données host, projection de champs kindés en lecture, opaques à la construction → lang C31 journal #2 (`978d859f8`).
- **Q4 [FAIT — supersede relais-treemap + relais-uax14]** chart-types (treemap = scanUp/scanDownBatch, pas tree.fold) + text §6 (usage oracle UAX) (`c77409667`).
- **Validation** de ce lot EN VOL (`ad9790e412efa04f1`) ; Q2 a amendé une surface scellée de collections ⇒ re-validation.
- Reste [Q]/[DIFF] non tranchés ci-dessous (défauts recommandés statu-quo), + [net-R] codec-join (passe cosmétique).
- **[OQ-AC1 — ✅ FAIT via OPTION B, 2026-07-14, `c4a8a6c65`] RÉCIPROQUE-PRIX `1÷price[B,Q]` : soundness `±` vs doctrine « ratio suffit » (surfacé par le pass 1-streak, asset-currency).** **RÉSOLU** sur GO owner « corrige ce qu'il faut » : round-1 lang a confirmé (a) l'incohérence interne §8.5c↔§4.6.4, (b) **DÉCISIF : 0 golden n'exerce `1÷price`** (§16 galerie = `price÷price→ratio/fx` + `price×fx` + `price+price→[ErrDim]` seulement) ⇒ option B sans casse. Appliqué : `1÷price[B,Q]`(et `1÷level`)`→[ErrDim]` en §8.5c:919 (§4.6.4 inchangé), concordance miroir asset-currency §3.3:130, journalisé §18 lang. Ferme le bypass `±` sans kind `P⁻¹` taggé. Incohérence à 3 voies vérifiée EN SOURCE : **(i)** lang §8.5c:919 (prose) : `1/price[B,Q]` porte le tag INVERSÉ `[Q,B]` (« sans quoi `1/price[BTC,USD]+1/price[ETH,USD]` contournerait la gate `±` en silence ») ; **(ii)** asset-currency §3.3:102–130 n'énumère AUCUNE arête `1÷price` (seul `1÷fx` réciproque l.115) ⇒ tag-drop gelé → `ratio` ⇒ la somme `1/price[BTC]+1/price[ETH]` PASSE (bypass réel), ET §3.3:130 argue DÉLIBÉRÉMENT « le ratio suffit sur l'axe base » (doctrine opposée, raisonnée : ne PAS réintroduire de kind base-swappé) ; **(iii)** lang §4.6.4:687 (énumération close FORMELLE, la « loi de compilation ») ne liste que « réciproque `lit(1)÷fx` » et **OMET** `1÷price` ⇒ **lang est internement incohérent** (prose §8.5c ≠ énumération §4.6.4) et asset-currency reflète fidèlement l'énumération. **Sévérité : MINOR** (l'idiome `1/price` est quasi-inexistant — la force relative s'écrit `a.close/b.close`→`ratio` proprement ; le bypass est étroit) mais touche la thèse-phare du plan (sûreté dimensionnelle ≫ Pine). **Pourquoi NON auto-fixé** : toute résolution SAINE touche le lang GELÉ (§8.5c prose ↔ §4.6.4 énum, mutuellement contradictoires — je ne peux pas trancher lequel gagne dans le master), override une doctrine délibérée (§3.3:130), et « quel sens » est un choix (voir options) ⇒ décision OWNER classe Q1–Q5/P0, pas un fix de reviewer. **Options owner** : **(A)** lang §8.5c gagne — ajouter l'arête `1÷price[B,Q]→P⁻¹[Q,B]` à asset-currency §3.3 ET à l'énum lang §4.6.4 (ferme le bypass, mais introduit un kind base-swappé `price[USD,BTC]` que §3.3:130 évitait exprès + amende lang gelé) ; **(B)** REFUS — `1÷price` = `[ErrDim]`/non-énuméré (ferme le bypass SANS kind bizarre, aligne §4.6.4 qui l'omet déjà ; force l'utilisateur à écrire un cross-rate explicite) — mais contredit la prose §8.5c:919 « porte le tag inversé » ⇒ amende lang §8.5c ; **(C)** statu quo `ratio` — assumer le bypass étroit, adoucir la prose §8.5c:919 (« porte le tag inversé » → « OU droppe vers ratio ; `1/price` déconseillé, préférer un cross-rate explicite ») ⇒ amende lang §8.5c. **Reco : (B)** (soundness sans kind bizarre, cohérent avec l'énum formelle qui l'omet déjà ; coût = 1 phrase de prose lang §8.5c). — 2 sous-NITs hérités : asset-currency:115 « SEULE voie d'inversion » à scoper « d'orientation fx » ; label lang §4.6.4 ambigu (en-tête « Tests » l.682 vs bullet « vérification » l.687 où vit l'énum-tag).
- [Q-col-1] push/pop sur `vec` brut (suffixe-na) vs cantonner à un alias `Stack` sur Deque — statu quo recommandé.
- [Q-col-2] répercuter les complétions Vec (push/pop/first/last/slice) dans lang §4.6.3 (SSOT) — hors ce fichier.
- [Q-col-3] durcir `[WarnFloatKey]` en INTERDIT (casserait l'exemple scellé `Map(price,num,64)` §5) — lint retenu.
- [Q-col-4 / relais compute] **Admission NATIVE des clés `variant` NULLAIRES** (`Map(Side, Book)` directement,
  ordre par index de constructeur — comme `dir`) : vraie complétude (map-par-énum type-safe), mais exige
  d'ÉTENDRE la table SSOT d'ordre compute §3.5 (cas « énuméré » → variants nullaires). CHANGEMENT du substrat
  gelé (compute) ⇒ co-signature owner/compute, HORS périmètre de cette campagne. v1 collections = discriminant
  `num`/`string` (§6, fix R3). Décision owner : étendre la SSOT, ou rester au discriminant ?
- [Q-net-1] 8ᵉ bras `Done` dans `Recv` vs idiome documenté — idiome recommandé (pas de dé-scellement des 7 bras).
- [Q-disp-1] persistance de pose de vue sous `controls:` (onViewChanged? committé) — additif ultérieur, v1 ?
- [Q-disp-2] lint compile-time complémentaire sur unicité des `key:` statiquement décidables — durcissement optionnel.
- [Q-disp-3] valeurs à figer à l'implémentation (`LIGHT_MAX`, liste `controls`, formats d'`Export`) — enums/caps A0.
- Findings HORS-PÉRIMÈTRE (docs tiers) : voir §F — À ARBITRER owner (aucun doc tiers édité ; relais seul).
- [relais-treemap] **chart-types-general.md** L103 route le treemap par « tree-layout fn over `Tree(κ,N)` » /
  `tree.fold` — devrait pointer la COMPOSITION `scanUp`/`scanDown` (collections §3.5) × `layout.treemap`
  squarify (compute §6b), désormais énoncée en display §4.7. (Hors périmètre des 3 fichiers de campagne.)
- [relais-R9b / voie-b du fix R9 collections] **compute §6b (`layout.treemap`, DESIGN-flux-compute.md l.383)**
  est un STUB « by-consumer » qui n'épingle PAS l'ORDRE de sortie (squarify TRIE les poids) ni la sémantique
  d'un poids NUL. Le fix R9 (voie-a) a rendu collections auto-cohérent SANS toucher ce gel, en plaçant sur la
  LAMBDA l'obligation de dé-permuter. **Voie-b complémentaire (owner/compute)** : épingler `layout.treemap`
  **POSITIONNEL** (rect `j` ↔ poids `j`, ordre-d'entrée restauré après le tri interne) + son rect **dégénéré
  zéro-aire** pour un poids nul. Cela SUPPRIMERAIT le besoin de dé-permutation côté lambda ET légitimerait la
  citation de collections §3.5 / display §4.7 (qui partagent l'hypothèse). CHANGEMENT du substrat gelé compute
  ⇒ co-signature owner/compute, HORS périmètre de cette campagne. Décision owner : épingler §6b positionnel, ou
  laisser l'obligation-de-lambda (v1 collections, déjà scellable) ?
- [relais-uax14] **text.md §6** qualifie sa table UAX #29/#14 de « render-side / segmentation-only » ;
  display §10.2 la consomme pour la géométrie d'ORACLE (épinglée+versionnée) — text §6 devrait reconnaître
  cet usage oracle (une clause) pour que les deux docs concordent. (Hors périmètre ; net/display/collections.)
- [net-R] **net §3 L118** double cadrage `codec<κ>` « statut de clock » + « paramétré comme `vec<κ>[n]` » —
  à clarifier au triage NET (position de treillis PLATE + join-sur-paramètre `κ`, lang §3.2.2) ; display §3 en
  dépend et est correct. IN-SCOPE (net est un fichier de campagne) ⇒ à traiter au round net.
- [col-R2 — FAIT] collections §3.5 citait `layout.treemap(childWeights, rect)` → aligné sur la SSOT
  compute §6b `layout.treemap(weights, rect)` au R8 (`ffe42c3c0`), display §4.7 déjà aligné en R2. Clos.
- [COSMÉTIQUE-collections] **3 NITs du R2 collections (droppés du chemin de scellage — un edit resetterait
  le streak ; à appliquer en passe cosmétique post-seal, owner-gated)** : (1) §3.3/§6 « −0→+0 miroir
  canonical-na lang §3.2.5 » — §3.2.5 canonicalise le NaN, PAS le −0 ; reformuler « routine épinglée
  DISTINCTE, famille canonical-na » + nommer `canonical-negzero` + golden §16 (design CORRECT, citation
  imprécise). (2) §3.3 rationale « na==na→introuvable » secondaire — la vraie raison est na⇔absence ;
  épingler « identité de clé = équivalence de l'ordre par-sorte §6, jamais `==` » (clôt le cas clé
  COMPOSITE à champ na). (3) §3.5 parenthèse « BspNode enfants = Handle » — display l.443 : enfants = `num`,
  le pane par Handle ; reformuler « enfants = index num dans le pool ». + le [col-R2] childWeights ci-dessus.
- [COSMÉTIQUE-collections R11] **3 NITs du R11 (droppés du chemin scellant — post-seal, owner-gated)** :
  (1) **`§D` nu** dans §3.5 (contrat l.74 + addendums R9/R10 : « owner-gated — §D » / « voie (b) … §D ») —
  `§D` n'est PAS une section de collections (§0–§12) ; il renvoie au ledger `## D` de CE handoff (éphémère).
  La substance de voie (b) est INLINE (« épingler `layout.treemap` POSITIONNEL + poids-nul à compute §6b »)
  ⇒ 0 impact technique, mais renvoi PENDANT si le handoff est archivé post-seal. Fix : remplacer « §D » par
  un renvoi AUTO-CONTENU (relais owner en Amendement collections, ou inline seul) — un doc gelé ne doit pas
  pointer une pièce de campagne. (2) **`Tree.unfold(seed, step, N)` §3.5 l.68** — signature de `step`
  implicite (seul kernel d'arbre non-typé ; fold/scanUp/scanDown/scanDownBatch typés) : NIT (0 consommateur
  nommé, 0 surface I7 vive ; `Tree` post-v1 §0) mais **complétude à fermer avant ship LOT 2 §12** (typer
  `step`, dont le vec de child-seeds a une surface de réconciliation LATENTE — même classe que `ret`). (3)
  **nœud `κ`=`na` non spécifié** — rien ne dit si `insertChild(parent, na)`/`Tree.node(na,…)` est no-op
  (miroir `push(na)` §3.1) ; non-load-bearing (host connaît `nb` structurel ⇒ reject déterministe, 0
  divergence I7 ; use-case fondateur = nœuds record jamais `na`) — épingler « nœud `na` = no-op + diagnostic ».
- [COSMÉTIQUE-collections R12] **2 sous-NITs du R12 scellant (purement cosmétiques)** : (1) §8 l.166
  `Map(Id, Set(Id), N)` élide le cap du `Set` interne (notation de composition illustrative ; caps const,
  hauteur finie) — expliciter le cap interne si on veut la rigueur notationnelle. (2) §3.1 l.46 : la clause
  « `na` = ⊥ scalaire, un container tout-`na` reste présent » n'est énoncée qu'en §3.3 l.58, pas re-répétée
  pour `push(v,na)=no-op` — cohérence globale OK (principe `na`-sémantique lang §3.2.5), une glose la clôt.
- [COSMÉTIQUE / RELAIS — NITs des sweeps cross-doc + rounds finaux (2026-07-13)] : (a) **§F relais §376** —
  orderflow/REVIEW-gap-closure/HANDOFF-review-resume citent « compute §376 » (=`geom.bezier`) pour la loi A8 ;
  re-pointer → lang §3.2.8 (SSOT A8) / compute l.197 (docs SECONDAIRES, owner de ces docs) ; A8 co-citée par NOM ⇒ non-load-bearing.
  (b) **relais icicle** — `layout.partition` est décrit « sunburst/**icicle** » (compute §6b) mais chart-types §0 (catalogue clos)
  ne livre aucun chart icicle first-party ; « icicle » = mot-capacité du primitif, pas un chart livré ; relais owner si un icicle est un jour visé.
  (c) display l.808 : annotation `(Amdt#3, sunburst)` inline vs la convention parenthétique-datée du ledger (item 15) — style, non-load-bearing.
  (d) NITs collections R2 (C.empty(N) « chaque kind » vs vec.fill « seule voie » ; first/last non-annotés §4 l.90 ; toVec vs flatten pour Tree).
  (e) NITs lang/net résiduels non-porteurs (net:154 « bidirectionnel » = symétrie encode ; net:81 « même statut » = axe-2 inférence-au-site).
- [COSMÉTIQUE — NITs de la re-validation décisions (2026-07-13, post-seal, owner-gated)] rounds re-val ont laissé
  des NITs cosmétiques (tous non-scellants, texte contrôlant tranche déjà) : **compute** l.173 (glose `[CmpEq]`
  n'énumère pas `variant` — restaurer les 2 conditions + lister variant nullaire) · l.179/l.487 (liste composite
  n'ajoute pas « variant nullaire→ctor » ni « à-charge exclu » explicitement — couvert par règle générale) · §6b
  poids dégénérés ≠ 0 (`na`/tous-nuls/négatif non spécifiés — backstopés stub+préfixe-dense). **lang** C31 `bar.close`
  cité comme consommateur (réel = `tick.*` fold + `openTime` watermark) · restatement opacité-conteneur · nom `[Proj]`
  vs `[HostProj]`. **collections** l.74 clause « OUVERTE » réconciliée in-line (⚠-pointer possible) · notes R4/R5
  l.267/l.271 non-pointées. **text** pointeur #29/search.tokens · tag amendement inline vs journal fin-de-fichier
  (harmoniser la convention d'amendement entre docs). **chart-types** l.214 signature squarify locale ≠ SSOT · A13
  non-nommé. Détail complet dans les transcripts de round (journal.jsonl). À balayer en UNE passe cosmétique post-seal.

## É. État (MàJ ENTRE CHAQUE ÉTAPE — cocher + takeaways)
- [x] **step 0** — setup : clone vérifié libre, ff `ffccc731c`→`0dfaeb8f8`, 3 agents Fable lancés
  en parallèle (mandats complets = §4 enrichi), handoff posé + mémoire
  (`<local agent archive>`).
  Snapshots figés des 3 plans au tip → `/private/tmp/claude-501/-Users-skirb/…/scratchpad/*@0dfaeb8f8.md`
  (l'ultrathink orchestrateur lit les snapshots, pas les fichiers vivants sous édition agent).
- [x] **step 1 (allégé, assumé)** — ancrage substrat par TÊTES + ancres grep (compute
  §3.5/§3.6/§3.7/§4.2/§4.5, app-plane §5b slotmap, net §5.3 Latest — toutes résolues) ;
  la lecture INTÉGRALE de lang/app-plane est déléguée aux agents (chacun l'a faite),
  l'orchestrateur vérifie par ancres ciblées (économie de contexte).
- [x] **step 5a** — A-collections RENDU → diff relu INTÉGRALEMENT hunk par hunk, ancres
  croisées spot-checkées, **COMMITTÉ `ef51efba4`** (23 findings, 5 HIGH : push/pop
  suffixe-na, ordre de clé par sorte [code-point, hors-collation], na⇔absence+entry-API,
  NavigableMap top-of-book, tree.scanUp/scanDown). Verdict agent : à la hauteur après fixes.
- [x] **step 5b** — A-net RENDU → diff relu INTÉGRALEMENT (240 l.), 24 entrées d'amendement
  conformes aux hunks, fixes techniquement vérifiés (limite WHATWG WS réelle ; temps-événement
  = LE fix correctness domaine ; credentials-omit = modèle ocap), **COMMITTÉ `36e28e80b`**
  (23 findings, 3 HIGH : Block 3 étages, at-most-once Sink, Trade/Bar+temps-événement).
  Verdict agent : à la hauteur après fixes.
- [x] **step 5c** — A-display RENDU (n'était pas mort — rapport complet) → diff relu
  INTÉGRALEMENT (214 l.), cross-refs vérifiées EXACTES (compute §6b les 5 layout.*, i18n §6
  textDir/UAX#9, lang §3.5 loop, §3.2.7 budget, asset-currency §4.4 Metric), **COMMITTÉ
  `5b456d647`** (18 findings, 2 HIGH : mécanisme [SceneLit*], échelles viz épinglées).
  **⇒ PASS 1 COMPLÈTE POUR LES 3 PLANS** (collections ef51efba4, net 36e28e80b, display 5b456d647).
- [ ] **SCELLAGE display** (round 1 en vol : adversaire Opus report-only + ultrathink orchestrateur ;
  base 5b456d647). Streak visé 2/2.
- [ ] **SCELLAGE net** (round 1 en vol, idem).
- [ ] **SCELLAGE collections** (round 1 en vol, idem).
- [ ] **step 4** — audit COUTURES inter-plans (à FONDRE dans le round de scellage — chaque
  adversaire vérifie les coutures que SON plan expose) : net `Latest(n)` hôte ↔ Deque éviction
  explicite user-land ; `dedup` fenêtre-K ↔ anneau collections ; Tree/scanUp ↔ display treemap
  (viz.* consomme layout.treemap compute §6b — PAS tree.scanUp ⇒ VÉRIFIER la cohérence du
  finding hors-périmètre A-collections vs le fix A-display §4.7) ; Recv/Sink ↔ collections.
- [ ] **step 6** — synthèse finale owner : verdict ×3 (SCELLÉ 2/2 ?), grille canonique, ledger
  §D, décision push (HOLD par défaut).

## F. Findings HORS-PÉRIMÈTRE relayés (à arbitrer owner — AUCUN doc tiers édité)
De **A-collections** : (1) `DESIGN-chart-types-general.md` l.59/85 cite « tree.fold (bounded) »
comme moteur du layout treemap/sunburst — le fold seul ne produit pas les rects, citer
`tree.scanUp`/`scanDown` (collections §3.5) ; (2) `DESIGN-flux-wasm-opt-catalog-general.md`
§COLLECTIONS : « mutation during iteration = ErrTotal » à reformuler en règle d'ABAISSEMENT
(en value-semantics, plier m en construisant m' est légal) + sa « na-key policy to ratify »
est désormais RATIFIÉE côté collections (aligner) ; (3) lang §4.6.3 : répercuter une ligne
additive des complétions Vec (push/pop/first/last/slice) — question owner Q2.
De **A-net** : (4) `GUIDE-flux-net.md` 5 dérives (exemple §5 URL-avec-query vs clé allowlistée ;
aide-mémoire §6 stale [codecs Csv/Tsv/Url, champs params/range/dest/progressEveryMs/
idempotencyKey/pace, verbe NetCancel] ; §4 « Block : jamais de drop » à harmoniser 3-étages ;
§3c ErrCapRevoked-comme-msg à harmoniser fail-closed ; §3e toSource sans défaut ⊤base/⊤quote) ;
(5) `DESIGN-flux-app-plane.md` §3 : « proxy durci anti-SSRF » laisse croire que le proxy existe
en v1 (net §6.3 et lang §8.6 pt 10 le diffèrent) — micro-tension de formulation ;
(6) `DESIGN-flux-host-services.md` §1 : gagnerait la réf symétrique à `dest: File`.
**Questions owner accumulées** : [collections] Q1 push/pop sur vec brut vs alias Stack
(statu quo épinglé recommandé) · Q2 répercussion lang §4.6.3 · Q3 durcir `[WarnFloatKey]`
en interdit (casserait l'exemple scellé `Map(price,num,64)`) ? [net] aucune bloquante
(8ᵉ bras `Done` : idiome documenté recommandé, pas de dé-scellement des sept bras).

Ordre de priorité si interruption : step 5 (ne pas perdre le travail agent non committé) >
step 4-couture > le reste.

- [COSMÉTIQUE-net] **4 NITs du R3 net (droppés du chemin de scellage — à appliquer en passe cosmétique
  post-seal, owner-gated)** : (1) §2.2/§10 « social/wallet/**chart:read**, lang §8.6 » — §8.6 item 5 liste
  social:*/wallet:*/chain:*/context:*/app:launch mais PAS chart:read (qui n'y est qu'en négatif item 10) ;
  remplacer par « context:*/app:launch » ou ré-attribuer chart:read à app-plane (claim non-exclusif solide
  via social/wallet présents). (2) §6.3 FIX-over-WS « credentials host-injectés §7.2 » — l'auth FIXP est
  in-frame (Logon) ; résolu par l.357/l.75 (hors-périmètre), mais préciserait. (3) §7.2 « rote le jeton sans
  que l'app le sache » sur WS tenu — la rotation prend effet à la reconnexion (préciser). (4) §7.3 « patron
  standard de sync d'order-book » au splice temps-de-barre — la resync carnet réelle est séquence-basée
  (analogie lâche). Tous < MINOR, résolus par le texte ; cosmétique.

- [relais-C31 / owner-lang] **COHÉRENCE lang C31 ↔ net §7.3 (escaladée R5 net, PRÉ-EXISTANTE, hors campagne).**
  lang C31 (§4.1.5) liste `Bar`/`Tick` en **sortes host-OPAQUES** (« internals jamais lus », groupées avec
  `Handle`/`Cursor`) ; or net §7.3 les déclare `record` à **champs nommés lisibles** (machinerie splice/dedup
  + `aggregate` auteur lit `tick.qty`/`tick.price`). Réconciliation : le phrasé C31 « internals jamais lus »
  est OVER-BROAD (exact pour `Handle`, imprécis pour `Bar`/`Tick` = kinds host-form à champs canoniques
  LISIBLES, statut codecs §4.4). Le côté net est CORRECT/nécessaire ; le fix = **journal d'amendements
  owner-signé de C31 (lang)**, PAS net. Décision owner : préciser C31 (Bar/Tick = lisibles) ?
- [COSMÉTIQUE-collections R6] 3 seams doux droppés (non-scellants, post-seal owner-gated) : (1) §7 pt4
  « `toVec` zéro-copie pour `Map` en ordre-d'insertion » imprécis pour la Map TRIÉE v1 (`entries()`/`toVec`
  zippe keys+vals = matérialise ; seuls `keys()`/`values()` zéro-copie) — PERF, adouci par « souvent » ;
  (2) §6 l.127 hash/insertion-order vs NavigableMap §3.3 (qui EXIGE le tri) — gap gardé par le différé §11
  (v1 = trié seul) ; (3) §3.5 `Tree.unfold` : ordre d'expansion (DFS/BFS) + comportement au débordement N
  non explicités (dérivables du contrat handles-I7 + pré-ordre DFS + free-list LIFO ; usage normal
  déterministe, seul le résidu chemin-erreur est lâche). Tous < MINOR.
- [COSMÉTIQUE-net R6] 2 candidats ≥MINOR downgradés + LOWs (post-seal, owner-gated) : (1) §7.1 l.349/351,
  §8.4 : le dépassement de budget net dit « `[ErrQuota]` livré comme msg » / consentement refusé « façon
  `[ErrCapDenied]` » — or `Recv` (7 bras) n'a pas de bras Quota/CapDenied ; la CLAIM (msg, jamais crash) est
  FOURNIE (plafond dur → `NetErr(Refused)` ; shaping → `Dropped`/`Lagged`), seul manque un discriminant typé
  dédié → préciser « le dépassement budget surface via `NetErr(Refused)`(plafond)/`Dropped`·`Lagged`(shaping) »
  + remplacer « façon [ErrCapDenied] » par le bras concret ; politique de dépassement AMONT = question app-plane
  ouverte. (2) §5.3 : `Sample(clk: clock)` type-check avec renko/pnf/range (data-dépendants) alors que la
  sémantique n'est définie que pour tf — sur-admission HÉRITÉE de la sorte clock plate (lang §3.2.4, non-net-fixable
  sans sous-type de clock) ; l'hôte devrait REJETER un clk non-tf dans Sample (clarif prose §5.3). + LOWs droppés :
  SSE prose « backoff+jitter » vs reconnexion native EventSource ; `Cursor` « record » vs ctors variant.
- [COSMÉTIQUE-net R5] 3 NITs droppés (post-seal, owner-gated) : (1) §4.1/l.149 — pour `Wt`, préciser que
  l'hôte ENVELOPPE la sortie codec (streamId/edge) avant confrontation [Sub] (l'exemple `subscribe(wt("book"))`
  avec `OnBook` ne dit pas qu'`OnBook` porte l'enveloppe — parallèle trompeur à `OnTrade`=Trade) ; (2) perte de
  flow-control PAR-SOUS-FLUX WT (modèle plat = une `back` unique) non documentée (feature `later`) ; (3) sous
  `Latest(256)` défaut, les bords Open/Close WT évinçables ⇒ reconstruction par-streamId fiable seulement sous
  `Block` — relève du GUIDE. Tous < MINOR, résolus/bornés.

## R. Reprise à froid (session neuve)
1. Lire ce handoff EN ENTIER. `git -C <worktree>/m0trading-retrofit status --porcelain` +
   `log --oneline -5`.
2. Édits agents présents non committés ? → step 5 (verify-in-source PUIS commit par plan —
   ne jamais committer sans relire les hunks). Agents encore en vol ? → attendre/vérifier ;
   morts sans rapport ? → §3 (checkout du fichier orphelin + relance mandat §4).
3. Continuer à la première étape non cochée de §É. La synthèse finale exige : les 3 rapports
   (ou relances), les diffs committés, et la grille canonique fusionnée.
