# P1-b/c/d/e — contrats d'implémentation (SOTA, décisions gelées avant GO-code)

Réf : DESIGN-flux-first-class-fns §8 + as-built §9 (P1-a scellé). Préséance : le sceau
P1-a (2-streak R1…) doit être CLEAN avant tout code b/c (mêmes fichiers).

## P1-b — placeholder `_.champ` (2 sous-volets, FAIBLE)

**Constat d'ancrage** : `map(v, _.close)` marche DÉJÀ (le `_`-wrap T8 fait corps de
n'importe quelle expression nue — Member compris). Le VRAI trou : `order.by(_.close)` —
une position d'ARGUMENT DE DEF attendant une fonction. Là, `_.close` ne peeke pas fn →
synthExpr → ErrUnbound `_`.

**D-B1. Lecture `_`-implicite aux positions d'ARGUMENT (def-args + applies), PAS au bind.**
Règle : à une position fn-capable d'ARGUMENT, une expression qui MENTIONNE `_` LIBRE
(scan structurel pur, borné ; `_` non-lié dans l'env) se lit `lam{params: ['_'], body}`
(snapshot). Un bind `x = _ + 1` reste ErrUnbound (typo-protection ; l'idiome vit aux
arguments — Scala-style). Miroir exact au dag (fnEnv/env checks).

**D-B2. BYTE-COMPAT du chemin T8 : ordre de lecture dans lambdaArg.** Aux positions à spec
(`{p:'lambda'}`), le test « mentionne `_` libre » route vers le WRAP LEGACY (inline, PAS
de measPath — les clés A14 existantes ne bougent pas d'un octet), AVANT le peek fn. Sans
cette garde, `map(v, _ * 2)` basculerait wrap→applyFn-snapshot ⇒ clés meas changées =
régression A14. La lecture D-B1 ne s'applique qu'aux positions SANS spec (args de def).
*[AMENDÉ 2026-07-28, c-5 F-4 + b-20 F-2/F-4 : les APPELS-COMBINATEURS à positions-fn
(membres du prélude via appliedParamIdx, et defs utilisateur à corps-Arrow — « le
résultat est toujours une fonction : le wrap était toujours refusé, aucun programme
accepté capturé ») se SONDENT même aux positions à spec — leur `_` vit dans LEURS
arguments (lecture D-B1 interne). La byte-compat des programmes acceptés d'hier est
intacte (ils refusaient tous) — prouvée aux rounds b-20/c-6 (144 paires ≡ octets).
Lois FN-PB21/PB22, FN-C3-19 ; le titre de FN-PB4 porte l'exception.]*

Lois b.2 : chaînes `_.a.b`, `_.close * 2` composé, `_` LIÉ dans la portée ⇒ donnée
(pas de lambda implicite), 2 `_` dans le même corps = le MÊME paramètre, refus au bind,
équivalence `order.by(_.close)` ≡ `order.by((r) -> r.close)` à l'octet, non-régression
byte des clés meas T8 (mutant e.2 dessus).

## P1-c — le catalogue (3 sous-volets, MOYEN-FAIBLE)

**D-C1. Prélude FLUX-SOURCE, registre de defs QUALIFIÉS.** Aucun prélude n'existe (tout
est Sig TS). Nouveau `src/flux/lang/stdlib-fns.ts` : UNE chaîne de source flux par
namespace (order/pred/fn [+ agg partiel]) — noms PLATS dans la source (la grammaire def
ne connaît pas le point ; ZÉRO grammaire), table TS `{'order.asc': 'asc', …}` → parse
UNE FOIS au chargement, `Map<'ns.name', DefStmt>` partagée infer/dag (SSOT). La source
flux EST la doc (Q-C « auto-documenté ») ; le book la cite telle quelle.

**D-C2. Résolution `order.asc` (Member) — DERNIER recours, back-compat maximale.**
fnValueOf/peeksFn cas Member : (1) une liaison LOCALE `order` (record-fn P1-d, plus tard)
gagne ; (2) sinon, si le receveur-Ident n'est NI lié NI def NI ctor NI namespace existant
→ registre stdlib. Au callee (call()) : idem, inséré au point ErrUnbound (ces programmes
erroraient hier — aucune capture de nom existant). Les 4 namespaces ne sont PAS réservés :
un def/bind utilisateur `order` shadow (doctrine « noms jamais réservés »).

**D-C3. Contrat comparateur `(κ, κ) → dir` — la clé du design (Q-C statué).**
- dir = {−1, 0, +1} runtime ; PAS de littéral de surface MAIS `lit ≤ dir` (arête ≤safe) :
  un corps `if a < b then -1 else if a > b then 1 else 0` vérifie ⇐ DIR naturellement.
  `order.asc` s'écrit EXACTEMENT ainsi dans le prélude — auto-documenté.
- LE piège Java (comparateur-booléen) : `vec.sortBy(v, (a,b) -> a > b)` → le retour
  SIGNAL est refusé NOMMÉ : « un comparateur rend un dir (−1/0/+1 — order.asc/order.desc,
  fns §3) ; un booléen ne dit pas l'ÉGALITÉ ». Cellule de matrice obligatoire.
- Sémantique réseau (vec.sortBy/topK, forme comparateur) : compare-exchange(i,j) —
  `swap = g ? (c(eᵢ,eⱼ) == 1 ? 1 : (c == 0 ? slotᵢ > slotⱼ : 0)) : naSwap` avec
  g = isSome(eᵢ) ∧ isSome(eⱼ) ∧ isSome(c) ; naSwap pousse les na en QUEUE (pin identique
  forme-clé) ; flat ⇒ tie-break (clé, slot) lexicographique EXACT d'aujourd'hui — le tri
  reste STABLE et déterministe, mêmes octets que la forme-clé quand c = order.by(id).
  c(eᵢ,eⱼ) NA (comparateur qui rend na) ⇒ traité flat-avec-slot (total, jamais un blocage).
- DÉTECTION de forme : l'ARITÉ de la valeur-fn (lam.params.length / def.params.length /
  sel→branche t). Arité 1 = clé (chemin scellé inchangé) ; arité 2 = comparateur.
  ParamSpec étendu : `{p:'lambda', arity: 1 | [1,2], …}` — [1,2] SEULEMENT sur
  vec.sortBy/topK (liste fermée).
- BUDGET : corps inliné × #comparateurs (Batcher). MESURER (mandat) : borne dédiée
  comparateur N_CMP_MAX (probable ≤ 12-16 sous MAX_NODES 3072) → ErrTotal nommé
  « forme comparateur ≤ N ; au-delà, la forme CLÉ (réseau partagé) » ; la forme clé garde
  VEC_SORT_MAX=32. Chiffrage AVANT scellage, valeurs gravées.

**D-C4. Catalogue v1 (prélude) — liste FERMÉE :**
- `order.asc` / `order.desc` : (a,b) → dir (na-cmp → géré réseau).
- `order.by(p)` / `order.byDesc(p)` : (p:(κ)→κ') → comparateur — corps :
  `(a, b) -> order.asc(p(a), p(b))` (idem desc inversé).
- `order.then(c1, c2)` : `(a, b) -> let d = c1(a, b) in if d == 0 then c2(a, b) else d`.
- `order.reverse(c)` : `(a, b) -> c(b, a)`.
- `pred.above(k)/below(k)/between(a,b)/outside(a,b)` : (num) → signal.
- `pred.isNa` = `(x) -> is_na(x)` ; `pred.not(p)` ; `pred.all(p,q)` ; `pred.any(p,q)`.
- `fn.id` ; `fn.const(k)` ; `fn.compose(f,g)` = f∘g ; `fn.pipe(f,g)` = g∘f.
- `agg.*` v1 = le sous-ensemble FOLD-EXPRESSIBLE en (acc,x)→acc scalaire :
  `agg.sum/lowest/highest/first/last/count` (seeds documentés dans la source : 0/na/na/
  na/na/0 ; na-discipline par corps nz/is_na — byte-vérifiée contre les réducteurs table
  sur mêmes données). mean/stdev/median/quantile/correl/covar : PAS fold-scalaires
  (état composite) — HORS v1 du lift, consigné ; le vocabulaire table nu reste leur maison.
  (d pourra rouvrir mean via record-état si friction réelle.)
Chaque entrée : lois valeur-runtime (différentiel) + équivalence à la forme manuelle.

**ST10 (amendement D-C4, c-1 HIGH-2 — décision 2026-07-26, contreseing owner par « ok »
sur le message qui la livrait ; CONTRESIGNÉ FORMELLEMENT owner 2026-07-29 « ok
contresigne les trois ») : `agg.*` = na-SKIPPING ASSUMÉ.** La discipline na des
corps (nz/gardes is_na) n'est pas un détail d'impl : elle est le CONTRAT — un na dans la
donnée est SAUTÉ par tout agg.*, jamais absorbant. Le réducteur TABLE (`sum(·, n)`, …)
garde SA sémantique poison (na-in → na-out). Le CONTRASTE est documenté et épinglé des
deux côtés par la loi FN-C1-5 (mêmes données na-run : `vec.fold(w, 0, agg.sum)` = [2, 10]
là où `sum(y, 2)` = [na, na] — dumpé 2026-07-27). Raison du choix (option a) : un fold
scalaire ne peut pas rendre « na jusqu'ici » SANS état composite ; le poison ferait de
CHAQUE fold au warm-up un na définitif — inutilisable ; et la source-est-la-doc (D-C1)
montre le nz/is_na noir sur blanc.

**ST11 (c-2 MED-5 — statué par exécution 2026-07-27 ; CONTRESIGNÉ owner 2026-07-29) :
la clé na va en QUEUE ; c'est la CLÉ qui gouverne, l'élément VOYAGE.** `sortBy(v, order.by(p))` a la MÊME sémantique
na que la lambda-clé nue (parité totale, aucune divergence by/nue) : une clé na envoie
l'élément en queue de tri ; une clé qui REMAPPE le na (`by(nz)`) le place là où sa clé
tombe (nz → 0 ⇒ en tête sur des positifs). Aucune queue spéciale d'ÉLÉMENT n'existe.
Épinglé FN-C1-6 (head/tail by(fn.id) + head by(nz), dumpés) ; le corollaire lambda-nue
était déjà en loi (« clés na en QUEUE », FN-VAGUE).

**ST10-ter (rc3 F-1/F-2/F-3 — statué par exécution 2026-07-27) : l'enforcement de la
graine agg est PAR FAMILLE, à TOUS les accumulateurs, et refuse le PROUVABLE-POUR-TOUTES-
LES-FEUILLES seul.** (1) Familles : les réducteurs à bootstrap na (lowest/highest/first/
last) refusent un LITTÉRAL numérique — il gagnerait le fold en silence ; sum/count
refusent le na-LITTÉRAL (absorbant : chaque pas rend na), mais **un offset numérique
littéral est LÉGAL** (`fold(v, 10, agg.sum)` = somme + 10 — PRE-compat, la graine 0 n'est
pas structurelle pour eux ; F-3 corrige le sur-refus de la vague précédente). Les graines
canoniques restent documentées dans la source (AGG_SEEDS, assertion de chargement).
(2) Sites : LE helper unique `aggSeedError` garde vec.fold/scan/loop (accJoin),
deque.fold, Map/Set.fold, tree.scanDown, table foldAgg ET stateful (l'ex-consigné, payé) ;
scan-table et scanDownBatch sont INATTEIGNABLES par un agg.* (arités 1/3 ≠ 2 — l'arité
refuse avant). (3) Un if-fonction (sel) n'est refusé que si la graine est fausse pour
TOUTES ses feuilles-agg (F-2 : `if c then agg.lowest else agg.highest` + 0 ⇒ refus aux
deux noms) ; une feuille opaque (lambda, non-agg) rend le tout inprouvable — silence ;
`sum|lowest` + 0 passe (juste pour une branche, la branche prise est runtime). Épinglé
FN-C1-9/10/11 ; FN-C1-7 inchangée (ses cellules étaient déjà dans les familles).

**ST12 (b-17 F-1 — statué 2026-07-27) : un match qui REND une FONCTION est REFUSÉ NOMMÉ
à l'inférence — le sel (if-fonction) est LA voie de sélection de fonctions, v1.** L'infer
typait un match-de-fonctions comme fn (clean) pendant que le dag ne savait pas l'abaisser
(Match ∉ FN_CAPABLE_SHAPES) : la classe atteignait la PROD en [ErrUnsupported] au message
MENTEUR (« refusée à l'inférence » — qui acceptait ; 18/171 cellules d'audit b-17, toutes
match). Statué : refus symétrique plutôt qu'abaissement (pas de machinerie arbre-de-
décision×feuilles-fn en pleine campagne de sceau ; le jumeau if couvre l'usage). Les DEUX
chemins d'infer refusent (scalaire/variant + record-destructure) ; le match de DONNÉES ne
bouge pas. Épinglé FN-PB20. L'abaissement match-fn resterait une extension admissible
post-campagne (même classe que mean/stdev hors-v1 de D-C4) — ce n'est PAS un différé :
les deux étages refusent nommé, le miroir est restauré.

**ST13 (c-4 F-1 rév. de rc3 F-4 — statué 2026-07-27) : un def à paramètre PAR DÉFAUT
est AMBIGU à une position de tri — REFUS NOMMÉ aux deux remèdes.** La forme (x, y = d)
admet l'arité 1 ET 2 : la router en silence trahit UNE des deux intentions — c-3 F-4
(clé refusée au message « comparateur ») et c-4 F-1 (comparateur DÉMOTÉ en clé : l'entrée
sortait TELLE QUELLE, zéro diagnostic, pièges D-C3 éteints) sont les deux faces du même
faux choix. Remèdes cités par le refus : `order.by(f)` = clé ; `(a, b) -> f(a, b)` =
comparateur. Table de routage finale (miroir 2 étages) : feuille {1,2} ⇒ refus ambigu ·
feuilles {1}/{2} ⇒ refus mixte (inchangé) · 2 présent ⇒ comparateur (PRE-compat {3}/{2},
l'arité aval parle UNE fois — c-4 F-6) · sinon clé. Épinglé FN-C3-16 (réécrite).

**Post-b-18/c-4 (2026-07-27), gravé :** (1) la borne N_CMP_MAX juge sur le SLICE
SURVIVANT de diagnostics, jamais un compteur monotone — les sondes émettent-puis-
tronquent (4 sites) et leurs fantômes taisaient la borne (b-18 F-2/c-4 F-2, FN-C3-18) ;
(2) le scan `_` connaît les positions du PRÉLUDE par DÉRIVATION de la source
(appliedParamIdx : un param APPLIQUÉ dans le corps = position FONCTION, lecture interne
D-B1/FN-C3-2 ; les autres = DONNÉE, le `_` compose vers l'extérieur — fn.id(_) + 1 ≡
jumeau def, b-18 F-1, FN-PB21) — gardes shadow réutilisées verbatim (stdlibReceiver /
stdlibReceiverDag, jamais une copie) ; (3) le check graine ne cascade pas sur un pas en
faute (c-4 F-5, FN-C1-12) ; (4) l'éditeur juge le shadow SÉQUENTIELLEMENT (un bind ne
shadow qu'après sa ligne — avant, le prélude répond, comme le langage) et sur les 5
rails (defs hoistés + types/ctors/records — c-4 F-3/F-4, stdlibNsLiveAt).

**Post-b-19/c-5 (2026-07-27), gravé :** (1) le carve-out `_` des combinateurs est
ÉLARGI de order.* à TOUT membre à positions-FONCTION (stdlibFnArgCall/Dag, dérivé
d'appliedParamIdx — pred.not(_ > 1) / fn.compose(_ + 1, _ * 2) ≡ jumeaux lambda ; la
justification cmp « un combinateur rend toujours une fonction ⇒ le wrap était toujours
refusé » vaut mot pour mot, c-5 F-4, FN-C3-19) ; v1 n'a AUCUN membre à positions mixtes
(invariant vérifié par l'assertion de chargement qui ÉPINGLE les 24 sets dérivés — b-19
consigné-payé, le patron des arités). (2) La frontière séquentielle de l'éditeur est la
FIN de statement STRICTE (`to < pos`) — dans sa propre valeur un bind ne shadow pas
(`fn = fn.compose(` sert f,g ; le langage fait foi, c-5 F-2) ; les 6 lieurs LOCAUX
shadowent aussi (localBinderShadowsAt — param de def/Arrow/let/binds de bloc/motifs de
match/for-repeat, c-5 F-3) ; le hover est la 4e surface gatée (c-5 F-1). (3) b-19
signalé→PAYÉ : VEC_SORT_MAX a son gate à l'INFÉRENCE (les deux formes, message nommé —
l'éditeur n'est plus muet ; la constante vit dans limits.ts, dag ré-exporte ; FN-C3-20).
Consignés : `loop` inatteignable par un agg.* (arité 1 — rejoint la liste ST10-ter) ;
`order.by(<cmp à défaut>)` = passthrough silencieux COHÉRENT ST13 (by(f) est le remède
CLÉ — l'utilisateur qui y met un cmp a mal choisi son remède, la clé rend l'entrée) —
si un round le re-trouve, la réponse est cette note ; MAX_NODES à message UNSUP vide =
infra dag pré-campagne, HORS tranche (même famille que le signalé b-19, sans le gate) ;
le scan `_` juge les ns dans l'env EXTERNE (pré-existant, identique aux ns builtins).

**Post-b-21/c-7 (2026-07-28), gravé :** (1) le carve-out defs-Arrow porte les rails
COMPLETS : CTOR (résout avant les defs, loi b-7 — b-21 F-1) et l'invariant
TOUTES-POSITIONS-APPLIQUÉES (miroir de l'épinglage du prélude — un def MIXTE garde le
wrap partout, gate et scan lisent PAREIL ; b-21 F-2) ; la dérivation appliedParamIdxOf
est SCOPE-AWARE (un lieur interne homonyme masque le param — l'énumération des lieurs
du scan `_`, la MÊME vérité au 3e endroit, cross-référencée ; c-7 F-2, α-jumeaux
identiques). BORNE v1 gravée : l'éligibilité au carve-out = application DIRECTE du
param (un param PASSÉ à une position-fn d'un autre combinateur — `(x) -> pred.not(p)(x)`
— reste au wrap : refus honnête des deux côtés, extension admissible, PAS un différé).
(2) b-21 signalé (né P1-a, payé sous le GO-réouverture « pas de différé ») : une
LIAISON module gagne au CALLEE sur un def homonyme — les gates `!defs.has` du refus-
DONNÉE tombent, defEarly est env-gardé (ceinture) : le refus « lié à une DONNÉE » parle
à l'INFER, le miroir dag est restauré, la ceinture menteuse ne s'affiche plus en prod ;
le HOISTING des defs et la précédence def-avant-builtin (D1) ne bougent pas
(def-precedence 46/46). Lois FN-PB23/PB24. (3) c-7 F-1 : les porteurs de params
App/Tool/Repr shadowent à l'éditeur (localBinderShadowsAt) — la classe « un seul
porteur connu » payée.

**Post-b-22/c-8 (2026-07-28, sous le ruling owner « creuser — ne plus créer de
régressions ») — DEUX corrections de mes propres gravures, une table UNIQUE chacune :**

**(1) L'ÉCHELLE DU CALLEE (corrige le hunk b-21 « liaison gagne », qui créait pire —
b-22 F-1 : l'infer typait le BUILTIN homonyme pendant que le dag inlinait le DEF, sorte
fantôme aux octets ; F-2 : le refus-DONNÉE capturait les noms de MÉTHODE UFCS).**
L'échelle est UNE, aux DEUX étages : fn-liaison (non-UNSHADOWABLE) > DEFS > builtins >
refus-DONNÉE. Une liaison de DONNÉES n'a JAMAIS rang au callee (le def exécute — c'est
le comportement pré-campagne, miroir intact). La racine du signalé b-21 était au DAG
seul : dagFnValueOfCall gateait ses defs par `!env.has` (le seul site des trois) — payé
LÀ. Le hunk infer b-21 est REVERTI. Lois FN-PB24 (réécrite) + def-precedence (la
cellule de classe « def homonyme + liaison homonyme » qui manquait à la suite).

**(2) LE CONFINEMENT (corrige la borne « toutes-appliquées » b-21, TROP LARGE — c-8
F-1 : elle tuait 4/4 formes naturelles de combinateur-à-knob, `scaled9(_ + 1, 10)` ≠
jumeau λ alors que PRE valait 40).** La table du carve-out : (i) positions-fn =
dérivées (prélude épinglé / defs-Arrow scope-aware) ; (ii) rails morts = UNSHADOWABLE ∨
liaison ∨ ctors ∨ count-1-arg [c8-F3] ; (iii) SCAN = per-position (fn-pos skip interne,
données composent) ; (iv) GATE = éligible ssi CHAQUE argument mentionnant un `_` LIBRE
est à une position-fn — jugé par LE MÊME scan (scanK/scanKDag, une construction par
étage) : l'accord gate⟺scan est PAR CONSTRUCTION (gate-vrai ⟺ tous les `_` en
positions skippées ⟺ le scan ne voit rien ⟺ sonde ; gate-faux ⟹ wrap externe, les
deux étages). Un `_` touchant une position DONNÉE ⇒ wrap (pass9(_ + 1, _ * 2) refuse
PAREIL partout) ; confiné aux positions-fn ⇒ vit ≡ λ (scaled9/m9-défaut/pass9(_ + 1,
2) = 6). La dérivation : ctor-test ne masque pas (un motif nu homonyme d'un CTOR est
un TEST — isCtor passé par les appelants), l'ALTERNANCE ne lie rien (ast.ts v1).
Le contrôle C4bis de b-22 (« mixte = refus, l'acceptation b-20 était l'anomalie ») est
SUPERSÉDÉ par cette table — l'équivalence `_` ≡ λ est la loi de fond de la campagne.
Lois FN-PB23 (réécrite, 10 cellules).

**Post-b-23/c-9 (2026-07-28) — LA TABLE, version RÉCONCILIÉE (b-23 et c-9 ont pris les
deux gravures Post-b-22/c-8 en CONTRADICTION : la liste des rails du carve datait de
b-20 quand l'échelle disait déjà l'inverse — d9 = 3 + def d9 : d9(_ + 1, 10) refusait,
son λ valait 40. Les deux blocs précédents sont SUPERSÉDÉS par celle-ci) :**

**L'ÉCHELLE DU CALLEE (une, les 2 étages, tous modes — statement, valeur-fn, UFCS) :**
CTOR (loi b-7 — rung ajouté au dag, b23-F-1 : la valeur muette ctor-vs-def née P1-a R12
est morte, [1,1] aux deux étages) > fn-LIAISON (non-UNSHADOWABLE) > DEFS (hoistés,
D1 : avant les builtins) > BUILTINS > refus-DONNÉE (la voix du sans-def). Une liaison
de DONNÉES (module OU locale — param compris, c9-F3 : contrat ≡ pré-campagne, gravé,
réouverture au GO owner) n'a JAMAIS rang au callee. Position de VALEUR ≠ callee : une
référence NUE (`x = d9`) lit la liaison séquentielle — c'est le partage voulu
(« 2 sites env-gardés » de b-23 = la lecture-valeur, pas le callee).

**LES RAILS DU CARVE-OUT = L'ÉCHELLE (c9-F1) :** le carve d'un def-Arrow meurt ssi le
def ne recevrait PAS l'appel — CTOR ∨ fn-liaison ∨ UNSHADOWABLE ∨ count-1-arg (c9-F2 :
le rail vit dans defFnIdxOf, les 4 consommateurs — gate ET scan, par APPEL [argCount]).
Une liaison de DONNÉES ne tue PAS le carve (le def garde la main — `_` ≡ λ, FN-PB25).
Le CONFINEMENT (c8-F1) juge par la liaison D14 : la position d'un argument ÉTIQUETÉ est
celle de SON PARAMÈTRE, l'ordre d'écriture est libre (b23-F-3, les 2 ordres = [30,30]).
L'aide de signature lit la même échelle (c9-F4 : un def homonyme d'un builtin sert SES
params — 130/134 noms mentaient).

**Post-b-24/c-10 (2026-07-28) — amendements de LA table (Post-b-23/c-9), sans la
remplacer :** (1) le rung CTOR garde la FORME — Ident NU seul (b24-F-2/c10-F-1 : posé
sur le NOM, il tuait l'UFCS `close.m9(…)` d'un def-et-ctor — un ctor s'appelle nu,
jamais en méthode). (2) ctor×liaison = DEUX RÉGIMES, contrat ≡ pré-campagne (b-24
signalé, gravé, réouverture au GO owner) : une fn-LIAISON BAT le ctor ([10,10]) ; une
liaison de DONNÉES refuse-DONNÉE FACE AU CTOR — mais pas face au def (FN-PB24 [5,5]).
L'échelle n'est totale que pour les cibles DÉCLARÉES (ctor > def > builtin) ; les
liaisons ont leur régime propre par CLASSE de cible. Cellules FN-PB26. (3) le
CONFINEMENT lie les POSITIONNELS au COMPTEUR (b24-F-1 — la D14 lie positional[i] →
param i : une étiquette écrite avant décalait l'index d'écriture, sc9(k9: 10, _ + 1)
refusait). « L'ordre d'écriture est libre » (Post-b-23) était trop fort tant que les
positionnels n'étaient pas comptés — c'est vrai désormais. (4) c10-F-3 : les étiquettes
d'un membre QUALIFIÉ du prélude sont LÉGALES par SA table (stdlibLabelTarget — la
source EST la doc, ses params sont la D14) ; hier le gate lisait defs.has(CHAMP) : un
`def by` sans rapport débloquait, sans lui l'étiquette légitime refusait (23/24). Les
gates-confinement du prélude portent donc la D14 au compteur (le « mort » de b24-F-4
n'était vrai qu'avant ce déblocage). (5) sig-help : UN SEUL chemin def (defs-first D1
en tête) avec TOUS les rungs (UNSHADOWABLE, count-arité→builtin, fn-liaison, ctor) —
le chemin legacy post-builtins qui les court-circuitait est mort (c10-F-2/b24-F-3).
(6) Hygiène : .gitignore GÉNÉRIQUE (scratchpad/fns-*/*/ — tout sous-répertoire d'un
round est un oracle) + purge cached des 19 685 restants (14 noms inventés) ; la purge
d'HISTORIQUE (pack 435 Mo, remote ancien serveur Git) reste au GO owner, à demander au sceau.

**Post-v15-partie-2 (2026-07-29) — amendements de LA table (c15-F-5/F-6, sous l'ordre
owner « pas de différé » = GO-réouverture) :** (1) **le TRIPLE (ctor ∧ liaison-DONNÉES ∧
def) démet le ctor AU DAG AUSSI (c15-F-6b)** — le dag suit la lecture infer (la liaison
démet le ctor, le def gagne) : `ctorDemotedByTriple`, UN prédicat aux TROIS lecteurs
(dagFnValueOfCall, bloc ctor de call, def-inline D9 du corps-λ). Supersède la ligne
c14-F-5 « les deux étages REFUSENT partout » : le TRIPLE data-liaison EXÉCUTE le def aux
2 étages ([2,2]), l'arité fausse refuse par LE DEF (« argument manquant « y9 » ») — plus
jamais l'arité du CTOR ni « + sur un record/variant ». Guard ÉTROIT : sans liaison ou
sans def, dispatch Q4b intact (2 régimes Post-b-24 inchangés) ; ctor QUALIFIÉ jamais
démoté. Cellules FN-PB30 + FN-PB26 réécrite (pins MESSAGE, dag===null mort — c15-F-6c).
(2) **un nom de MÉTHODE n'est pas une référence, à l'INFER aussi (c15-F-6a)** : le
dispatch gate la fn-liaison par callee-Ident — l'échelle MEMBER est defs > builtins
(miroir dag), la conjonction UFCS liaison+def refuse par l'arité DU DEF (l'infer
appliquait la liaison sur e.args SANS receveur : muet, sortes fantômes, messages de la
liaison [« argument manquant « b » » d'order.by] sur un appel de méthode). FN-PB29.
(3) **la clé/le prédicat NON-SCALAIRE refuse NOMMÉ à l'infer (c15-F-5)** : miroir
verbatim du notBundle de lowering aux sites du CONTRAT c (clé sortBy/topK, prédicat
where, funnel des clés normalisées — la scalarité fait partie de « typer SES clés »
c-1 HIGH-1). 17 miroirs tués, FN-C3-21 ; voisins S1 consignés (Issues connues 5).
Balayages : p5-triple 288 = 0 rompu · p8-mirror 1820 = 0 rompu · 165 divergences↔PRE
TOUTES attribuées (fns-v15p2/p5-attribution : F5 1 · F6a 104 · F6b 60 · orphelines 0).

**Post-v16 (2026-07-29) — la vague b-30 × c-16 payée (LA table complétée, 12 paiements) :**
(1) **la démotion du TRIPLE atteint SES CINQ lecteurs** (b30-F-1 ≡ c16-F-1 HIGH) : les 2
RAILS DU CARVE (defFnIdxOfDag + le miroir inline d'infer.defFnIdxOf) suivent — la table
« rails = l'échelle » (c9-F1) redevient vraie, `_` ≡ λ sous le TRIPLE (156 paires
asymétriques → 0, garde étroite ctor-sans-liaison intacte). PIÈGE gravé : Env.lookup rend
NULL jamais undefined. Cellules FN-PB30 (paire `_`/λ arité-2) + 2 cellules harnais.
(2) **le refus-DONNÉE et l'anti-cascade poison sont gardés par la FORME** (b30-F-3) : un
callee Member ne tombe JAMAIS aux branches liaison du dispatch (canvas/container/table/ns
servent — 0/1470 α-paires capturées, était 1029 pré-vague ; le message auto-contradictoire
« DONNÉE (fn) » est mort). FN-PB29 (cellules canvas/poison) est désormais VRAIE au mot.
(3) **le rung ternaire : match/for/repeat = 'data'** (b30-F-4) — lieurs de DONNÉES par
construction (compte, élément, charge : le langage sert le def [103,103]) ; 'ambiguous'
réservé aux PORTEURS DE PARAMS (preuve-202). Fiche du def servie (5 cellules sig-help).
(4) **la scalarité à DEUX BRAS et UNE liste** (b30-F-2 + c16-F-2/F-3) : isBundleKind
partagé (record/vec/variant/map/set/deque/tree — miroir isBundleNode : les containers
SONT des records au dag) aux 3 sites + le bras DÉCIMAL verbatim (« convertir avec toFloat
(A11) », 20 cellules catalogue) + le bras STRING de where (le dag refusait infra sans
remède) ; **dir reste LÉGAL** (numérique, nz le teste — VAL au dag, pas de sur-refus).
Liste décimale T7a R26-Z6 purgée de where[1]/sortBy[1]/topK[1] (canal monté à l'infer).
(5) **sig-help = le 5e lecteur de l'échelle** (c16-F-4 ≡ b30-F-5) : ctorHom démoté sur le
TRIPLE (fiche du def quand le langage l'exécute) ; le ctor QUALIFIÉ sert SES charges
(aa,bb — la fiche params-du-def-moins-receveur était FAUSSE) ; localShadow mort retiré
(b30-F-6). (6) **deque/Set/Map.where = miroir + causes VRAIES** (c16-F-5) : refus nommé à
l'infer (sites de consommation du catalogue, pred.above [5,5] contrôle) ; au dag chaque
bras NOMME sa cause (le message unique « décimal » pour un record = classe ST12, mort).
Cellule S4-R4 réconciliée (canal monté). (7) docblock ctorDemotedByTriple corrigé
(« QUATRE lecteurs dag + miroir infer », c16-F-6) ; chiffres as-built corrigés (272
ciblés, REPRO rc15 = 13 rouges — c16-F-7, 3e récidive de sommande).

**Post-v17 (2026-07-29) — la vague b-31 × c-17 payée (10 paiements) :**
(1) **le trou de DÉLÉGATION vec fermé au point de délégation** (b31-F-1 ≡ c17-F-2) : la
sig vec est PASSE-PLAT sur l'arg 0 — un récepteur non-vec de where/sortBy/slice refusait
au seul dag (le refus-DONNÉE de PRE MASQUAIT le trou sous une liaison homonyme ; la
forme-garde b30-F-3 l'avait démasqué, 18 miroirs muets). Miroir verbatim dag « attend un
vec » à l'infer ; ⊤/⊥/poison passent (na-récepteur = consigné anti-cascade). 0/3888.
(2) **le 3e bras (STRING) des where CONTAINER** (b31-F-2 ≡ c17-F-3) — deque/Set/Map,
même texte-doctrine que vec.where.
(3) **la décimalité DÉRIVÉE de l'élément vit au funnel** (c17-F-1) : le widening lit→num
(piège C) effaçait la repr — le funnel type désormais ses clés sur l'élément EXACT
(elExact — c'est SA doctrine « miroir du chemin nu ») ; le corps-comparateur garde
l'élément élargi (piège C intact). 175 cellules → 0 rompu ; la purge PLAN_BOUNDARY
devient totalement juste.
(4) **rowKey reçoit le bras décimal** (b31-F-6 — la justification « [CmpOrd] suffit »
était fausse : le décimal est ordonné) — table.sortBy/top, texte verbatim dag.
(5) sig-help : **V8.champ-NON-ctor ⇒ fiche null** (b31-F-3 — le langage refuse
« constructeur inconnu », prouvé, y c. `variant agg` + agg.sum : la cellule c-4 qui
épinglait la fiche UFCS « n » épinglait une fiche FAUSSE — réconciliée) ; **ctor 0-aire
qualifié sans badge overflow** (b31-F-4 — narrow : le patron 0-param de def z9()/
typical( reste la convention scellée ailleurs).
(6) **garde dag-FORCÉ des messages 2-bras deque** (b31-F-5 — la moitié dag de c16-F-5
n'avait aucune garde : son ablation restait verte) — cellules dagForced dans S4-R4.
(7) Dispositions gravées : **color en prédicat where = LÉGAL** (c17-F-5b — valeur
numérique packée, nz la teste, VAL aux 2 étages ; le trio T6 vaut pour l'ORDRE, pas la
VÉRITÉ — refuser serait un sur-refus ; cellule contrôle FN-C3-21) ; message funnel
décimal ACCORDÉ (« est décimale » — nth toujours féminin, c17-F-5a) et « verbatim » →
« patron du funnel » ; docblocks isBundleKind/isDecKind réordonnés SANS compteur de
lecteurs (c17-F-4 — un compte périme à la première extension ; grep fait foi).

**Post-v18 (2026-07-29) — la vague b-32 × c-18 payée (9 paiements) :**
(1) **le gate récepteur vit au POST-PASS d'applySig** (b32-F-1/F-2 ≡ c18-F-1) — UNE
vérité pour les TROIS routes (qualifiée `vec.where(close,…)`, UFCS, nue via délégation
tableVerb), **topK couvert** (l'asymétrie de v17 morte), et les causes des ARGUMENTS
survivent PAR CONSTRUCTION (post-pass = args déjà synthétisés ; le gate v17 au point de
délégation faisait `return` avant applySig — 306 causes avalées, 48 badges pare-feu ;
nuance gravée : une cause d'arg FATALE [firewall d'une lambda] parle seule). La
**ceinture d'ÉLÉMENTS** du même site dag est mirroitée pour les verbes du contrat
(vec-de-bundle / vec-décimal — map/fold gardent leurs éléments-bundle LÉGAUX) ; le
remède nomme le REÇU (« un container se convertit d'abord (toVec) » — plus jamais
« projeter un champ » d'un Deque, b32-F-5i). FN-C3-3 RÉCONCILIÉE (le canal a monté).
(2) **overflow ctor 0-aire = Math.max(params.length, 1)** (b32-F-3 ≡ c18-F-2) — pas de
badge à l'index 0 (V8.A8() légal), badge VRAI dès l'index 1 (« attend 0, reçu 2 ») ;
l'intention annoncée réalisée, l'unité avec def z9()/typical( restaurée.
(3) **garde dag-FORCÉ du belt Map/Set.where** (c18-F-3 — jumeau du b31-F-5 deque :
son ablation restait 371/371 verte) — cellules dagForced, ablation re-prouvée rouge.
(4) rowKey décimal PAR VERBE (b32-F-4 : rankBy dit « clé décimale » au dag — un texte
unique n'était verbatim que pour 2/3 ; NB : la sonde Q7 de rc18 attendait « clé de tri
décimale » aux 3 verbes — attente SUPERSÉDÉE par la preuve b-32, le dag arbitre).
(5) **complétions `V8.` = SES ctors** (c18-LOW, jumeau b31-F-3 — hier 132 builtins que
le langage refuse et jamais les ctors ; early-return, jamais le repli builtin).
(6) **le harnais absorbe v17/v18** (c18-LOW : noall = 0 diff hier) — 5 cellules
(route qualifiée, causes-préservées, ceinture éléments, décimal-dérivé, container-
string), baseline 206, re-prouvé : noall du reviewer ⇒ 5 diffs ; doublon évité à la
source (mon 1er jet en recréait un — retiré).

**Post-v19 (2026-07-29) — la vague b-33 × c-19 payée (7 paiements courts) :**
(1) **le bind `el` d'un récepteur NON-vec = ⊤ AU SEUL site HO-funnel** (c19-F-1 MED —
la cause FANTÔME « la clé du comparateur doit être SCALAIRE » sur `order.asc` sain,
DEVANT la vraie cause, 171/420 cellules ; l'éditeur soulignait l'expression saine).
Les 2 AUTRES sites de bind (wrap `_`, params des lambdas ÉCRITES) restent `src.kind`
— ⊤ y fabriquerait « ⊤ et lit » sur les récepteurs scalaires ; leur diagnostic
container pré-existant est CO-ÉMIS avec la vraie cause (classe des 76 résiduels [MESURÉ au commit — le remède du reviewer en laissait 115], CONSIGNÉE ici). (2) la ceinture d'éléments NOMME le reçu + remède JOUABLE par sorte
(c19-F-2 — « map(v,(r)->r.champ) » sur un vec<vec> rendait ErrField). (3) **GARDE du
texte par-verbe rowKey** (b33-F-1 MED — 3e récidive « paiement sans garde » : cellule
fns + cellule harnais MSG, ablation re-prouvée 2-diffs). (4) complétions `V8.` :
JAMAIS la récupération de parse (b33-F-2 — `vd.to < pos` tue le variant non-fermé qui
servait « plot » ; labels non-vides ; un variant déclaré APRÈS pos rend le silence de
PRE — hoisting sacrifié à la sûreté d'édition, gravé). (5) **STATUAGE overflow-index-0
(b33-F-3)** : le ctor 0-aire est une EXCEPTION DÉLIBÉRÉE à la convention typical(/def
z9() — V8.A8() est un appel LÉGAL, badger l'index 0 serait un mensonge ; la convention
builtin scellée reste (pré-existante, réouverture générale hors tranche) ; l'index ≥ 1
badge VRAI partout. (6) harnais : cellules MSG/OVF/CPL des 3 paiements v18 aveugles +
MSG rankBy (baseline 210, ablations 2-diffs chacune). **LEÇON RE-PAYÉE (incident de
session, réparé avant commit) : une restauration perl GLOBALE a basculé 2 sites k0
FRÈRES du site visé — les swaps d'ablation se font à MOTIF UNIQUE VÉRIFIÉ (grep -c = 1
avant), et se REJOUENT au harnais après restauration (c'est lui qui l'a attrapé).**

**Post-v20 (2026-07-29) — la vague b-34 × c-20 payée (5 paiements, racine commune) :**
(1) **AUCUN kind d'élément inventé** (b34-F-1 HIGH ≡ c20-F-1/F-2 — le ⊤ de v19 tuait 10
fantômes et en créait 81 + 199 renommés « ⊤ », réf-de-def ≢ λ 64/104) : le funnel SE
TAIT sur un récepteur non-vec (garde à SON entrée — le récepteur = priorArgs[binds[0]
.arg], PAS vals[0] qui est l'ÉLÉMENT [mon 1er jet sautait le funnel de tout vec
scalaire — attrapé par MA sonde]) ; k0 = src.kind partout (les messages hors-gate
gardent le RÉCEPTEUR : « entre lit et Deque », jamais ⊤) ; ⊥/⊤ anti-cascade préservés
(na.map = le silence de PRE) ; elExact sans ⊤ (il ne sert que des vec). SUPERSÈDE la
disposition « co-émission 76 » de Post-v19 pour le FUNNEL (une seule cause désormais) —
la co-émission reste pour le comparateur ARBITRAIRE et les sites frères (corps typé
sur le récepteur, pré-existant). (2) **la branche variant des complétions DÉCIDE
toujours** (b34-F-2/F-3 ≡ c20-F-3) : récupération = pos DANS la décl ⇒ null ; sinon
SES ctors — jamais le repli 132-builtins ; AMENDEMENT du Post-v19 (4) : « hoisting
sacrifié » était une mauvaise lecture — quand la décl-après SURVIT au parse elle sert
(rare : un point pendant la détruit à la récupération, stmts sans VariantDecl — mesuré,
précondition épinglée dans la cellule). (3) gardes S6 posées (cellules récupération/
vide/nominal — ablS6i/ii rougissent). (4) **c20-F-4 STATUÉ : le PATRON, pas le
verbatim** — le dag ne PEUT PAS brancher par sorte (un vec-bundle EST un record-op) :
il garde le texte COMBINÉ (2 remèdes), l'infer qui connaît la sorte sert « (reçu …) »
+ LA branche jouable ; pin dag-forcé du combiné. (5) chiffres harmonisés (c20-F-5) :
UNE métrique de co-émission (le commentaire « 115 » retiré), « chaque ablation
2-diffs » re-mesuré à sa valeur.

**Post-v21 (2026-07-29) — la vague b-35 × c-21 payée (6 paiements) :**
(1) **LE PRÉDICAT PARTAGÉ `vecReceiverGateSpeaks`** (b35-F-1 ≡ c21-F-1 HIGH + c21-F-2)
— UNE fonction, DEUX lecteurs (le gate du post-pass ET le skip du funnel), accord PAR
CONSTRUCTION : v19 (⊤ trop large) et v20 (skip trop large — sur ⊥/⊤ PERSONNE ne
parlait, un live() de clé sur récepteur na COMPILAIT [210 sur-accepts]) étaient DEUX
écritures divergentes de la même décision. Sur ⊥/⊤ le funnel TYPE ses clés (leurs
fautes PROPRES parlent — firewall/mesure, ≡ PRE) ; sur vec<bundle/dec> il se tait (le
gate parle SEUL — le fantôme c21-F-2 des récepteurs vec-couverts mort). SENTINELLE
binds[0].arg===0 posée (7 sigs du fichier ont arg:1 — un futur flex dérogeant throwe).
Gardes : cellule fns (na+live ⇒ ErrFirewall ; vec<bundle> une-cause) + cellule harnais
— ablation 1-fail + 1-diff PROUVÉE (la 4e récidive « paiement sans garde » close AU
PAIEMENT). (2) complétions : **ctors des variants HOMONYMES CUMULÉS** (b35-F-2 — le
langage les admet tous, filter jamais find) ; spans vd sous gate de FRAÎCHEUR (périmée
⇒ service par nom, sans test de récupération) ; gardes U2a/U2b ablatées rouges aux 2
niveaux (c21-F-3 close). (3) gravure « jamais le repli 132 » AMENDÉE (c21-F-4) : sur
le chemin point-pendant la décl est DÉTRUITE et le repli générique sert — pré-existant,
la claim vaut pour les décls SURVIVANTES. (4) **statuage c20-F-4 CORRIGÉ** (c21-F-5) :
le dag PEUT discriminer par les noms de champs synthétiques (["0","1"] vec ; ["a9"]
record ; ["_tag@V8","_p0"] variant — mesuré au site) — le patron retenu reste
dag=combiné (l'heuristique de NOMS n'est pas contractuelle), infer=reçu+branche ; la
raison « ne peut pas » était FAUSSE, la raison vraie est « ne veut pas s'appuyer sur
des noms synthétiques ». (5) remède par-sorte affiné (c21-F-6) : l'élément VARIANT est
NOMMÉ (« matcher/projeter sa charge d'abord » — « CONTAINER/vec » était trompeur).
(6) commentaires k0/elExact réconciliés (b35-F-4 : AUCUN ⊤ inventé nulle part — les
deux inversions documentées à l'endroit UNIQUE).

**ST11-bis (le 3e volet, rc2/MED-5 complet — statué 2026-07-27 ; CONTRESIGNÉ owner
2026-07-29) : by(p) ≢ son corps MANUEL sur les ÉLÉMENTS na quand p REMAPPE le na — et
c'est CONTRACTUEL.** Les deux
réseaux ont chacun leur discipline na, toutes deux D-C4 : le réseau CLÉ (by/byDesc/
asc/desc/then/reverse normalisés, D-C3-bis) queue les CLÉS na — un élément na dont la
clé remappée est non-na (fn.const, nz) se place OÙ SA CLÉ TOMBE ; le réseau CMP (corps
écrit à la main) pré-queue les ÉLÉMENTS na (« na-cmp → géré réseau »). Dumpé sur
[2,1,na,3] × clé const(1) : by → [2,1,na,3] (stable, l'élément voyage avec sa clé 1) ;
corps manuel → [2,1,3,na] (élément na en queue). La ligne « corps : (a,b) ->
asc(p(a), p(b)) » de D-C4 décrit l'ORDRE des comparaisons non-na, PAS la discipline
na — amendement de lecture gravé ici. Raisons du choix (vs forcer l'émulation cmp) :
la parité by(p) ≡ clé-nue (ST11) est la fondamentale ; le réseau partagé est LE
mécanisme d'échelle (N_CMP_MAX 16 vs VEC_SORT_MAX 32) — le forker par provenance =
complexité sans valeur (mandat) ; et le remap de na est une FEATURE (by(nz) : trier
le na comme zéro). La divergence n'existe QUE si p(na) ≠ na — sur fn.id les deux
formes coïncident. Épinglé FN-C1-8 (les DEUX sorties, mêmes données).

## P1-d — records de config (2 sous-volets, MOYEN-FAIBLE→MOYEN)

**D-D1. Le 4e rail : `fnFields` ride le record — les data-fields restent un record NORMAL.**
Infer : RecordLit à ≥1 champ-fn → Synth{kind: record{data-fields SEULS}, fnFields:
Map<champ, FnVal>} (+ flag statique). Projections : Member(x, cmp) → FN-synth ;
Member(x, tol) → chemin record existant. If-de-configs : data = le JOIN record existant ;
fnFields = sel PAR CHAMP (cond partagée). Destructure : champs-fn → liaisons fn, champs-
data → liaisons data. Dag : le record-node ne porte QUE les data-fields ; les champs-fn
vivent dans fnEnv sous CLÉS COMPOSÉES `cfg.cmp` (le précédent exact : strEnv T9 des
chaînes à travers les defs) — Bind/Let/Block/def-params/apply étendent leur triage
(le 4e cas du même switch). selectBundles existant pour l'if data ; sel par champ-fn.

**D-D2. Matérialisation refusée NOMMÉE (règle UNE : ≥1 champ-fn ⇒ record statique).**
Les sites de refus fn EXISTANTS (vec-el, seed, plot, charge, delay, …) s'étendent aux
Synth à fnFields (helper unique `carriesFn(s)`). Lois : projections poussées sous if,
config entière passée à un def (composite-keys traversent), vec-de-configs refusé,
`cfg with {tol: …}` (update de data-field OK ; update de champ-fn → v1 ? REFUS nommé,
consigné — l'update fonctionnel de champ-fn attend un besoin réel).

## P1-e — sceau (3 sous-volets, FAIBLE)

e.1 docs : DESIGN-flux-lang.md — §3.2.3 amendé (« second-class » → renvoi fns, doctrine
étage statique), §4.6.3 `_`-étendu, note grammaire-zéro ; book. e.2 mutants `FN-*`
(~15-20) : peek-def-guard, snapshot-drop (FN-D1), lamStack-drop (le plafond garde la
terminaison du TEST), sel-swap (E1), measPath-drop (D6), triple-delete-drop (D7),
inline-flag-force (loi meas-inline à AJOUTER d'abord), triage-ordre, inlineDefCall-fn-drop,
comparateur-swap-stabilité, placeholder-libre-vs-lié, stdlib-registry-drop. Adéquation
--changed 0-invalid. e.3 : HANDOFF-flux-first-class-fns.md + mémoire + purge scratchpads.

## Alignement DESIGN-flux-bounded-loops (étage 1 — lu 2026-07-26, owner l'annonce APRÈS fns)

Le plan boucles (scellé 2-CLEAN 2026-07-23) lève le mur des nœuds via des boucles bornées
+ arène ; son PILOTE est `vec.sort` (§5.1). Trois conséquences gelées ici :

**D-C3-bis — la normalisation comparateur→clé(s) est LE design SOTA de c.3** (supersède la
partie « réseau comparateur généralisé » de D-C3) : les FnVals sont des ARBRES STATIQUES —
le lowering de `sortBy(v, C)` reconnaît STRUCTURELLEMENT le comparateur (identité des corps
du prélude, singletons AST) :
- `order.asc`/`order.desc` → la forme CLÉ identité (réseau scellé, asc/desc) — zéro coût neuf ;
- `order.by(p)`/`byDesc(p)` → extrait p (de la capture du lam) → forme CLÉ existante ;
- `order.reverse(C')` → normalise C' et inverse ;
- `order.then(C1, C2)` normalisés-clé → réseau LEXICOGRAPHIQUE (k1, k2, slot) — la
  généralisation naturelle du (clé, slot) scellé ;
- comparateur ARBITRAIRE (corps utilisateur) → réseau comparateur à borne DÉDIÉE mesurée
  (petite, temporaire — cf. ci-dessous).
Dividende de défonctionnalisation : la quasi-totalité des usages réels (le catalogue !) se
normalise en clés — qui sont EXACTEMENT ce que le sortLoop roulé de l'étage 1 (S3 : compare
(clé, slot) épinglé) consommera. Le chemin comparateur-arbitraire-roulé exige les RÉGIONS
(post-spike item 2) — sa borne v1 est donc doublement temporaire, et le message du refus
la nomme : « comparateur libre ≤ N (réseau) — la forme clé/catalogue passe à l'échelle ».

**Compatibilité fns↔loops (à graver au sceau e, amendement croisé)** : la ligne §4 du plan
loops « First-class functions stay rejected — that rejection is precisely what makes
defunctionalization (R4) and the static field-access analysis (§6) possible » décrit l'état
PRÉ-2026-07-26. Le GO fns (étage STATIQUE, effacement pré-DAG) PRÉSERVE la propriété
porteuse : chaque site d'appel reste monomorphisé ⇒ la matrice d'accès-champ reste
statiquement connue (§6 SoA/registerization intacte) ; la défonctionnalisation R4/palier 2
compose (les closure-variants naîtront SUR le match scellé). Amendement daté au plan loops
à l'e-tranche (contreseing owner — le doc est scellé).

**Bornes v1 = provisoires assumées** : W_MAX (F1 du plan) régira le travail runtime quand
les boucles arrivent ; mes bornes c.3 (réseau comparateur) et la borne VEC_SORT_MAX
existante deviennent « réseau en-dessous, boucle au-dessus » (S6/§5.2-fin). Aucun
sur-investissement d'unroll : mesurer, graver, passer.

## Issues connues (consignés P1-a → décision e)
1. Curry inline anonyme ≥2 étages : fail-closed (infer accepte / dag unsup nommé).
   Fermable proprement si un round le paie : peekFnTarget(Call) → cible structurelle du
   corps-Arrow de la cible du callee (récursion bornée par l'imbrication). Sinon reste
   consigné (précédent series-clé-dynamique).
2. UFCS de liaison-fn : hors v1 — AMENDÉ 2026-07-29 (c15-F-6a) : « refus nommé » était
   FAUX pour la conjonction liaison+def/builtin (l'infer suivait la liaison sur e.args
   sans receveur — muet, sortes fantômes). Gravé : un nom de MÉTHODE n'est pas une
   référence (b-22-F-2) — l'échelle MEMBER est defs > builtins, la liaison ne capture
   jamais ; liaison seule = ErrField nommé (FN-PB29).
3. Défauts-lambda de def : refus de GRAMMAIRE (literal-only) — attendre friction (la
   position se sert par argument).
4. mean/stdev non-liftables en fold scalaire (cf. D-C4) — consigné.
5. (2026-07-29, v15 partie 2) Ceinture bundle des VOISINS S1 de vec : mask (masque),
   setAt (valeur), update (résultat λ), push (valeur), findIndex (prédicat), zip
   (résultat λ), scan (seed/résultat) restent infer-clean/dag-UNSUP (« doit être
   SCALAIRE ») — la MÊME classe que c15-F-5, mais HORS contrat de forme de la tranche c
   et territoire collections S1 SCELLÉ dont la sig documente la ceinture-au-lowering
   (« la ceinture bundle/décimal vit au lowering », infer.ts vec.push). c15-F-5 a payé
   les sites du CONTRAT (clé sortBy/topK, prédicat where, funnel — FN-C3-21) ; les
   voisins = réouverture S1 au GO owner. Sonde d'inventaire :
   scratchpad/fns-v15p2/p1-classe-bundle.mjs (7 cellules ✗ROMPU listées, contrôles
   map/fold LÉGAUX inchangés).

**Post-v22 (2026-07-29) — la vague b-36 × c-22 payée (7 paiements ; le noyau v21 PROUVÉ
correct [2 496 cellules instrumentées, 0 skip∧gate-muet]) :**
(1) **CONTRAT NOUVEAU (b36-F-2 HIGH — première VALEUR FAUSSE de la campagne, PRÉ-
EXISTANTE) : la REDÉCLARATION d'un variant homonyme est REFUSÉE à la décl** (ErrTotal-
Type, famille du garde croisé F1 ; garde par IDENTITÉ de statement — l'inférence
re-visite les décls, un has(nom) nu refusait sa propre décl [attrapé par MA sonde]) ;
FIRST-WINS : la 1re décl reste LA vérité. Cause historique : chaque décl repartait du
tag 0 (match V8.A8 { B8 -> 2 } rendait 2, A8 == B8 rendait 1, en silence) ; la gravure
v21 « le langage les admet tous » reposait sur un témoin VACUOUS (== réflexif) —
RÉVERSÉE (Post-v21 (2) supersédé), l'éditeur suit first-wins (complétions vd0 seul ;
la récupération ne juge que LA décl propriétaire — b36-F-5 payé au passage).
(2) rem1 (b36-F-1) : le prédicat partagé aux **4 LECTEURS** — les gates T6/where
lisaient encore `=== 'vec'` en dur (⊥/⊤ : clé nue/λ-clé muettes, 36 sur-accepts).
(3) rem2 (b36-F-3 ≡ c22-F-3) : le skip du funnel LIT les canaux FATAUX des clés en
silence (pare-feu #8/poison traversent, les causes de KIND restent tronquées — le
fantôme c21-F-2 reste mort).
(4) gardes nées prouvées (b36-F-4 ≡ c22-F-2, 5e récidive close) : freshVd (cellule
périmée-spans-figés, ablation 1-fail), remède-VARIANT (cellule fns), redécl (cellules
fns), homonymes-first-wins (cellule compl + harnais) ; la claim d'ablation U2b de
l'as-built v21 était FAUSSE — corrigée.
(5) c22-F-5 STATUÉ : la clause poison du skip = le miroir EXACT de la condition du
gate (vals[0].poison !== true) — l'anti-cascade aux deux lecteurs, gravée ici.
(6) c22-F-4 : le commentaire dag:5262 porte le motif CORRIGÉ (noms synthétiques
mesurés, non contractuels). (7) **Protocole 8a exécuté PAR MOI avant commit** :
différentiel PRE(8e2a3b2cb)↔HEAD sur le corpus harnais = 1 diff, attribué (homonymes
first-wins), 0 orpheline.

**Post-v23 (2026-07-29) — la vague b-37 × c-23 payée (9 paiements) :**
(1) rem1/remC (b37-F-1 ≡ c23-F-1 MED) : le skip du funnel lit les **QUATRE** canaux
fataux — mesure/prix pendants RÉ-ÉMIS après la troncature (rem2 n'en lisait que 2 ; le
funnel normal les teste au même rang) ; po2 devient VIVANT par les pendings (b37-F-3
résolu — la gravure « poison parle » est vraie désormais). Garde : cellule fns
mesure-pendante + aPOISON une-cause. (2) remH (c23-F-3 MED) : le rung ctorHom de
sig-help lit les décls PROPRIÉTAIRES seules (first-wins — un ctor d'une redécl REFUSÉE
démotait un def homonyme). (3) **le contrat « une seule déclaration par nom » étendu
aux 3 FAMILLES** (b37-F-5 ≡ c23-F-5 : record = positionnel muet, alias = RÉTROACTIF
muet, prouvés b-37) — garde UNIFIÉ dans declareTypes (une écriture, identité de
statement), test:flux 3374/0 (aucun programme légitime ne redéclare). (4) **motif v22
CORRIGÉ** (c23-F-4) : la vraie cause du double passage = la PRÉ-POPULATION
declareTypes, pas une « re-visite » — gravé au bon endroit. (5) gardes b37-F-2/c23-F-2
posées (vd0-récupération : cellule pos-dans-décl-refusée ⇒ vd0 sert). (6) b37-F-4
STATUÉ précondition : sous point-pendant-AVANT-les-décls la récupération détruit la
1re — l'analyse est la seule vérité disponible de la surface (consigné, cellule
précondition existante). (7) b37-signalé CONSIGNÉ daté : la valeur fausse homonymes
survit en dag-FORCÉ (inobservable en prod — indicator.ts:398 gate). (8) MÉTHODE
(c23) : edlib.mjs RÉPARÉ (hover.ts/semantic.ts n'existaient pas — ide-extensions/
semantic-tokens ; 2 surfaces sur 5 jamais mesurées par les rounds ≤22) ; purge 13→7 Go
d'arbres oracles (reconstructibles par mk-oracles.sh). (9) b37-F-6 (3-routes 5→8) :
au périmètre du prochain round si reproduit sur l'arbre courant.

**Post-v24 (2026-07-29) — la vague b-38 × c-24 payée :**
(1) **le first-wins des RECORDS devient une SÉMANTIQUE** (b38-F-1 ≡ c24-F-1 : le garde
v23 vivait dans declareTypes [le placeholder] — la résolution de checkTypeAcyclicity
restait last-wins ; le continue-miroir posé — la leçon « énumérer qui ÉCRIT l'état »).
(1b) **clé par NOM inter-familles** (c24-F-1b : record N9 + type N9 coexistaient et
l'alias EFFAÇAIT le record — un nom de type = UNE décl, toutes familles ; test:flux 0
croisé légitime). (2) **les 3 lecteurs de ctors-FANTÔMES suivent first-wins** (b38-F-2
≡ c24-F-4 : remH n'en couvrait qu'un — stdlibNsLiveAt [un ctor fantôme « order » tuait
le prélude aux 3 surfaces] et nullaryCtors [une LIAISON peinte fxe-ctor] alignés).
(3) **remT2** (c24-F-3) : « propre à la clé » se décide PAR CONSTRUCTION — 2e passage
sur ⊤, seule l'INTERSECTION code§message se ré-émet (ErrUnbound/mesure-consommée/
firewall-consommé du CORPS traversent [480/1260 restaurées], le fantôme élément-
dépendant meurt par construction ; le naïf sans intersection sur-émettait [FN-PB29
rouge — rapporté c-24]). (4) gardes RÉELLES (7e récidive close) : aPOISON sur un
récepteur ÉVALUÉ (deque-poison — l'ancienne cellule ⊤ était vacuouse), branche PRIX
(series+clé-lambda, la cellule que c-23 disait inexhibable), remH (prélude-vit),
records-sémantique. (5) b37-F-3 RE-STATUÉ honnête (b38-F-4) : le READ du poison est
inerte — c'est le FLAG par pendings qui vit ; gravure corrigée. (6) b37-F-6/M-route
8/110 ≡ PRE : CONSIGNÉ daté (pré-existant, hors axe). (7) chiffres re-mesurés au
commit ; docblocks sans compte de lecteurs (c24-F-5). (8) POLITIQUE REPRO gravée : les
paiements se vérifient sur l'ARBRE COURANT (ce que font les rounds) — les REPRO
archivés sont des DOCUMENTS d'époque, leur rejouabilité n'est pas un contrat (la purge
7 Go l'a cassée pour 11/16 ; rb31/rc20 irrécouvrables — assumé).

**Post-v25 (2026-07-29) — la vague b-39 × c-25 payée (Y1–Y7) :**
(1) **remT2 RÉVERTÉ AU BANC** (b39-F-2/F-3 ≡ c25-F-1/F-2/F-3 convergents) : le 2e
⊤-passage ÉCRASE nodeAnn (hover ⊤ sur le corps entier — dernière-écriture-gagne), brûle
la borne de budget §3.2.7 et ressuscite le 2^profondeur (×231 à d=16, la pathologie
P1-a) ; l'intersection-TEXTE sous-émet (messages interpolant l'élément) ET ressuscite
le fantôme à 2 clés ; l'intersection-SPAN rougit FN-PB29. La dette (causes de KIND nées
DANS le corps de la clé, tronquées quand le gate parle) REDEVIENT consignée ≡ PRE ≡
pré-campagne — DATÉE par cellule (fns + harnais), pas bénie. [erratum v26 (b40-F-6 ≡
c26-F-4) : l'oracle exact était **v23** — la route gate+skip n'existait pas à la
pré-campagne (la clé parlait NUE) ; 0/27 ≡ precamp, 27/27 ≡ v23. Dette payée v26 par
le canal poison-élément **puis RE-CONSIGNÉE v26bis** — le canal changeait les KINDS du
corps de clé (voir Post-v26bis).] Le vrai remède = un CANAL
« élément-dépendant » marqué à l'ÉMISSION, hors tranche. (2) **ownerVariantStmts aux 5
lecteurs** (c25-F-4 : completions:184 et sig-help:205 étaient first-wins PAR FAMILLE —
faux depuis la clé par NOM) : helper PARTAGÉ exporté de lang-service (typé
VariantDeclStmt[]), lu par stdlibNsLiveAt, nullaryCtors, ctorHom, bras qualifié
sig-help, branche variant completions. Accord MESURÉ : 4 diffs éditeur HEAD↔PRE, tous
la classe inter-familles attendue (le variant MORT ne sert plus ses ctors ; le def
homonyme et le prélude re-vivent). (3) **continue-record APRÈS resolveKind** (b39-F-5) :
les fautes PROPRES de la décl refusée parlent (le miroir variant redevient VRAI —
3 diffs corpus, la gravure v24 « 6 lignes plus bas » corrigée). (4) **le message
inter-familles nomme la famille du PROPRIÉTAIRE** + la raison croisée « un nom de type
est UNIQUE, toutes familles confondues » (b39-F-6 — « type N9 déjà déclaré » après
`record N9` mentait ; intra-famille inchangé). (5) **la clause `recvS.poison !== true`
du skip RETIRÉE** (b39-F-4 : inerte prouvée 0/630 — structurellement poison ⇒ ⊤ ⇒
vecReceiverGateSpeaks faux ; 8e récidive « garde vacuouse » close) ; les cellules
c24-F-2 REMPLACÉES par les formes DISCRIMINANTES de b-39 (p19-recos 5/5 contre
ablation) : 4 en fns.test, 1 en semantic-tokens.test (1re cellule first-wins de cette
surface), 5 au corpus harnais + 1 cellule ED SEM (5e surface éditeur, jamais couverte).
(6) **§9 DESIGN re-fait foi** (c25-F-6 : v23/v24 ne vivaient que dans ces NOTES —
portées au journal) ; les comptes de lecteurs retirés des 2 commentaires infer
(c24-F-5 complété — grep fait foi). (7) harnais 216 → 222. (8) protocole 8a par MOI :
3 différentiels HEAD↔PRE (harnais : 2 diffs = messages Y4 ; corpus 1289 : 13 diffs =
10×Y1 [les 5 récepteurs-gate × 2 formes-clé zzINC9, sortBy seul — la classe exacte] +
3×Y3 [fautes propres record] ; éditeur 44 cellules : 4 diffs = accord Y2) — 0 orpheline.
[errata v26 : (c26-F-3) le corpus 8a mettait le comparateur de topK au slot COUNT —
0/630 programmes topK n'atteignaient le funnel ; chiffres corrigés : « 0/630 » ne
portait que sortBy, « 13 diffs » = 23 à l'arité corrigée. (c26-F-4) le 8a-harnais
donnait 6 diffs sur le corpus committé 222, pas 2.]

**Post-v26 (2026-07-29) — la vague b-40 (2 MH + 1 MED + 1 LM + 4 LOW) × c-26 (3 MED +
1 LOW) payée ENTIÈRE + la dette remT2 PAYÉE (ruling owner « aucun différé ») :**
(1) **Z1 (b40-F-1 ≡ c26-F-1 MED-HIGH)** : le skip lit la condition COMPLÈTE du gate —
prédicat partagé `vecReceiverGateWillSpeak` (poison ∧ kind), UNE écriture, DEUX
lecteurs (protocole 8c). La claim « poison ⇒ ⊤ » de b-39 était FAUSSE (5 sites poison
à kind parlant) et son « 0/630 » mesuré sur un corpus SANS la classe — leçon gravée :
un différentiel hérite des angles morts du corpus qu'il recopie ; l'ablation à faire
était aPOI, pas l'instrumentation. (2) **R1 — la dette c24-F-3 PAYÉE** : le canal
« élément-dépendant » EST le flag poison existant — les clés du skip se typent sur
l'élément MARQUÉ poison, l'anti-cascade de chaque site d'émission supprime À
L'ÉMISSION les causes dont un opérande dérive de l'élément (provenance par
propagation) ; AUCUNE troncature — les causes INDÉPENDANTES de l'élément (unbound,
faute const du corps) PARLENT. Les causes IMPLIQUANT l'élément restent gate-seul :
anti-cascade LÉGITIME statuée (l'élément est certifié faux), PAS une dette. Un seul
passage (nodeAnn kinds exacts, borne §3.2.7, pas de 2^d — les 3 remèdes à 2e passage
restent réfutés). Poison de retour = pendings SEULS (le lire de ks2 tuait le badge #8
— attrapé par MA matrice avant commit). (3) **Z2 (b40-F-2 MED-HIGH, remFT)** : la
branche variant de completions DÉCIDE — nom possédé par record/alias ⇒ null, JAMAIS
le repli builtin (4e résurgence close). (4) **Z4/Z5 (b40-F-4/F-5)** : pile de
résolution amorcée au PROPRIÉTAIRE seul (le cycle FABRIQUÉ sur décl morte est mort ;
le VRAI cycle reste détecté) ; resolveKind d'une décl morte n'écrit AUCUN état
(maxLen restauré, miroir variant compris). (5) **Z8 (b40-F-7)** : le 6e lecteur
`cone.ts::definedNames` ACCORDÉ (carte propriétaire first-wins par nom) — une décl
morte ne définit rien, le consommateur du prélude SURVIT au cône. (6) **Z3 (b40-F-3
≡ c26-F-2, 9e récidive)** : cellules INTER-FAMILLES installées (L1-L5 de c-26 + les
4 de b-40) et — le protocole DURCI, appliqué : **chaque cellule VUE ROUGIR sous
l'ablation de SON hunk avant commit** (7 arbres d'ablation fabriqués par MOI :
ablZ1/R1/Z2/Z4/Z5/Z8/OWN — 7/7 rougissent ; harnais discriminant sur ablR1 3-diffs,
ablOWN 5-diffs, ablZ1 1-diff). (7) **Z7 (c26-F-3)** : corpus 8a corrigé (topK 2-args
= cmp au slot LAMBDA) + contrôle de NON-VACUITÉ par route (sortBy 228 / topK 228
clés atteintes) + la classe poison-parlant AU corpus. (8) Z6/Z9 : errata datés
(oracle dette = v23 aux 4 sites ; commentaire intra-famille) ; gravure « le message
ne bouge pas » corrigée. Différentiels v26 par MOI : corpus 1634 → 42 diffs = 36×R1
(dette payée, 1 classe) + 6×Z4 (cycle fabriqué mort — invisible au niveau CODES,
comparé en MESSAGES pleins) ; éditeur 48 cellules → 6 diffs = 4×Z2 + 2×Z8 ; harnais
227→234, 1 diff (dette) attribué puis rebaseline, déterministe. Gates : test:flux
3386/3380/0 (6 skips) ; tsc 0 ; ancres 1055/46. Consignés RE-CRIBLÉS au ruling :
M-route 8/110 (hors axe, statué b-39), dag-forcé homonymes (inobservable prod,
gate indicator.ts), b37-F-4 (précondition), 7 voisins S1 vec (territoire collections
scellé — réouverture = GO owner) : tous STATUÉS avec preuve d'inobservabilité ou
frontière de territoire, aucun différé de travail actif.

**Post-v26bis (2026-07-29) — le canal poison-élément RÉVERTÉ À MON PROPRE BANC ;
rulings owner : « fixer tes derniers fix, ça suffit les reviews, il faut que ça
converge » — les rounds b-41×c-27 NE SONT PAS relancés :**
(1) L'AUTO-VÉRIFICATION (p6/p7, les axes des rounds joués par le payeur) a trouvé la
faute de MA vague : l'injection `{...el, poison: true}` change la DÉRIVATION DE KINDS
dans les éliminateurs (patron passthrough `if (r.poison) return r` — Member, Index,
if, ops-vec, appels…) : **kindIndex du corps de clé ≢ PRE sur 24/36 formes** (hover
MENTEUR — `x9.a9` rendait le record entier ; la classe c25-F-2 que le canal
prétendait éviter). La claim de l'as-built v26 « le poison est un flag, nodeAnn garde
les kinds EXACTS » était FAUSSE — jamais mesurée sur les éliminateurs (mesurée sur
les seules ops binaires). C'est très probablement la régression que b-41 confirmait
quand la panne API l'a tué. (2) **REVERT** : le corps du skip revient à la troncature
PROUVÉE — le corps v23 [erratum b41-F-3 : v24 contenait remT2 et ré-émettait ; les
oracles du round donnent v24 = ErrArg,ErrUnbound sur les cellules-dette] — (canaux
fataux lus en silence, pend2, causes de KIND tronquées) sous la
condition COMPLÈTE v26 (`vecReceiverGateWillSpeak` — Z1 CONSERVÉ, comme remFT, remCYC,
maxLen, cone, L1-L5, corpus corrigé). p7-forms : **0/36 divergence** post-revert ;
p6-autoverif TOUT VERT ; corpus 1634 → 22 diffs = ×16 classe-Z1 EXACTE (4 récepteurs
poison-parlants × 2 clés zzINC9 × 2 verbes, ≡ v24) + ×6 remCYC, 0 orpheline ;
éditeur 48 → 6 (4 remFT + 2 cône, inchangé) ; harnais 234/0 déterministe (3 flips
attribués au revert puis rebaseline) ; ablations 6/6 ROUGES (ablR1 caduque — le hunk
n'existe plus) ; test:flux 3386/3380/0 ; tsc 0 ; ancres 1055/46. (3) **La dette
c24-F-3 est RE-CONSIGNÉE, datée** (oracle v23 ; pins fns+harnais qui la DATENT) — en
CONFLIT assumé avec le ruling « aucun différé », tranché par le ruling POSTÉRIEUR
« ne pas créer de régression / converger » : le seul remède correct est un flag de
provenance NEUF (`elDep`) propagé à CHAQUE join de flags et lu à l'émission — une
tranche de DESIGN transverse (plomberie dans tous les joins), à ouvrir au GO owner,
pas un hack de vague. Les 3 remèdes 2e-passage restent réfutés (banc b-39/c-25) et le
4e (poison-élément) est désormais réfuté par CE banc. (4) LEÇON (la 10e du motif,
mais cette fois attrapée par MOI avant tout round) : une claim de neutralité
(« flag sans effet de kind ») se PROUVE par balayage de FORMES sur la surface qu'elle
quantifie — pas sur 3 exemples de la classe facile.

**Post-v27 (2026-07-30) — la paire de sceau b-41 (1 MED + 1 LOW-MED + 1 LOW) × c-27
(1 MED + 1 MED-LOW + 1 LOW) payée ENTIÈRE ; CONTRESEINGS ST10/ST11/ST11-bis GRAVÉS
(owner 2026-07-29) :**
(1) **W1 (b41-F-1 ≡ c27-F-1 MED, fixFT — régression née de v26)** : le garde remFT
sur-portait — une décl de TYPE ne shadow NI le namespace de valeur (record math +
math.abs(close) COMPILE ; le return-sec jetait les options ns/prélude déjà collectées)
NI une liaison-valeur homonyme (record V8 + V8=[1,2] : V8.map COMPILE). Remède mesuré
de c-27 appliqué verbatim : null ssi ownedType ∧ 0 option collectée ∧ (pas de valeur |
⊤ def-homonyme | fn liaison-fn hors-v1) — les 4 paiements remFT conservés 4/4, les 4
sous-classes restaurées. (2) **W2 (b41-F-2 ≡ c27-F-2, condition COMPLÈTE aux 4
lecteurs)** : les 2 lecteurs rem1 (clé d'arité 1, prédicat where) lisaient le
complément kind-only — la même faute de clé avait 2 verdicts selon l'orthographe
(by/nue) et « personne ne parle » subsistait sur poison∧parlant. Les 2 sites passent à
!vecReceiverGateWillSpeak (8c complet — grep fait foi) ; +causes secondes, 0 perte,
0 sur-refus, 0 valeur changée (mesuré par les DEUX rounds : remCOMP +90, fixR1B +18).
(3) **W3 (b41-F-3)** : la gravure « troncature v24 » corrigée aux 3 sites — le corps
restauré est celui de v23 (v24 contenait remT2 et ré-émettait, prouvé aux oracles du
round). (4) **W4 (c27-F-3, documentaire — réconcilié avec l'écarté b-41)** : l'ALIAS
mort est muet sur ses fautes propres PAR DESIGN (résolution paresseuse, params liés à
l'usage ; ≡ pré-campagne) — le « miroir » eager ne vaut que record/variant ; gravure
scopée + pin daté (fns + harnais). Ablations : ablW1/ablW2 fabriquées, 2/2 ROUGES ;
8a strict HEAD↔v26bis : 56 cellules ciblées → W1=4 exact, W2=6, 0 orpheline ; corpus
1634 ≡ (22 diffs, classes v26 inchangées) ; éditeur 48→6 inchangé. VALIDATIONS des
rounds : revert v26bis certifié ≡ v23 0/2873 (c-27) et kindIndex 0/3096 (b-41 — 30×
ma mesure) ; ~12 700 + ~10 000 verdicts, ablINJ (canal ré-injecté) rougit = le revert
est GARDÉ. Chiffres : test:flux 3389/3383/0 (6 skips) ; harnais 239/0 déterministe ;
ancres 1055/46 ; tsc 0. Streaks b et c remis à 0 par la paire — suite au GO owner.

**Post-v28 (2026-07-30) — la vague b-42 (1 MED + 1 MED-LOW) × c-28 (1 MED + 1 LOW-MED
+ 1 LOW) payée ENTIÈRE :**
(1) **X1/X2 (b42-F-1 ≡ c28-F-1 MED [nés de v27] + c28-F-2 LOW-MED [la classe complète,
≡ PRE])** : la porte remFT re-composée (remW1 de b-42 : les options COLLECTÉES se
servent SEULES et on RETOURNE — le conjoint options.length===0 de v27 laissait le flux
retomber dans ufcsBuiltins, 117 options refusables re-servies, 5e résurgence) + LA
SSOT d'ombrage EXPORTÉE (SHADOWABLE_NS_NAMES depuis infer — Map/Set/Tree/Deque/tree/
color) lue par UN prédicat éditeur `nsBuiltinLiveAt` (lang-service, jumeau de
stdlibNsLiveAt) aux QUATRE lecteurs : branche-ns completions (un ns cédé ne pousse
rien — c28-F-1 fermé du même coup), hover doc (la fiche d'un ns cédé se tait,
retombée kind/binding), semantic (plus de fxe-ns cédé), signature-help (table pleine
cède + le bras UFCS reprend). Mesuré : math 15/0-junk, vec 22, Set/color cédés null,
liaison Map = UFCS sans `of`, variant Map = Zz9 seul, ns sans décl inchangés.
(2) **X3 (b42-F-2 MED-LOW, remW2)** : les 3 noms partagés-par-forme (where/sortBy/
slice) délèguent à la stdlib vec MÊME sur récepteur poison dans tableVerb — la même
faute de clé a le même verdict aux 3 orthographes (qualifiée/UFCS/nue) ; résidu
where-UFCS = classe consignée pré-existante (pin daté). (3) **X4 (c28-F-3)** : les 5
gravures du prédicat corrigées (plus de compte de lecteurs — grep
vecReceiverGateWillSpeak fait foi ; sentinelle et docblocks renommés). (4) **X5 (la
leçon systémique de b-42)** : INSTRUMENTS DURCIS — helper harnais complFullV (compte
+ liste ENTIÈRE : la troncature à 6-8 labels est ce qui a laissé passer 2 classes),
6 cellules ED pleines-listes + 5 cellules corpus orthographes/ns-cédé ; le 8a v28
compare en listes entières. Ablations ablXa/ablXb/ablXc 3/3 ROUGES (ablXb sur les 4
surfaces), harnais discriminant 2/4/2 ; 8a strict HEAD↔v27 : 70 cellules → X1/X2=32,
X3=4, 0 orpheline. VALIDATIONS des rounds : W3 exacte (corps ≡ v23 ligne-à-ligne
15/15), W4 documentaire, 8/8 ablations v27 rouges, ~48 000 + ~30 000 verdicts,
byte-compat 229/229, 9/9 claims as-built rejouées. Chiffres : test:flux 3395/3389/0
(6 skips) ; harnais 249/0 déterministe ; ancres 1055/46 ; tsc 0. Streaks b/c à 0 —
suite au GO owner.

**Post-d.1 (2026-07-30) — P1-d IMPLÉMENTÉE (D-D1 + D-D2, GO owner « go P1-d ») :**
(1) **D-D1 posé INTÉGRALEMENT** : Synth.fnFields (I1-bis : kind = data seuls, noms
disjoints, I1 intact) ; RecordLit fn-capable partitionne (champ-fn statique → fnFields ;
réf-de-def nue liable en champ) ; Member projette (champ-fn → FN-synth ; champ absent
NOMME les deux familles) ; if-de-configs = join record data + sel PAR CHAMP (cond
partagée ; ensembles ≠ ou mixte = refus nommé fail-closed) ; destructure trie (champ-fn
→ liaison fn pleine) ; with = data-update seul (fnFields RIDENT ; update fn = refus
nommé v1). Dag : le nœud record ne porte QUE les data-fields ; les champs-fn vivent en
CLÉS COMPOSÉES `cfg.champ` du fnEnv (4e rail du patron strEnv T9) — triage étendu à
Bind top-level (+ clearConfigKeys dernier-bind-gagne), Let-donnée (masquage/restore
SCOPÉS prouvés par valeurs : shadow 2,2 / restore 3,9), Let-destructure, BlockExpr,
inlineDefCall (les clés composées TRAVERSENT le def) ; dagFnValueOf résout Member
composite (valeur ET callee — `r.a(close)` s'applique, ceinture D16 étiquettes) ;
configFieldsOf = LE résolveur unique (RecordLit/Ident/If→sel/With). (2) **D-D2 posé** :
carriesFn (prédicat UNIQUE, grep fait foi) + configRefusalMsg aux sites : slot 'any'
d'applySig (générique — couvre les positions-donnée builtins), élément de vec, plot,
seed de scan, @, pub/package. (3) **Lois FN-CFG1/FN-CFG2 (ex-FN-D1/D2 config, renommées d.5)** : 8 acceptations à VALEURS
prouvées + let/block/let-destructure + appel-projection ; 10 refus nommés + config
morte (rebind) + remède nommant les champs-fn. Les 4 lois HISTORIQUES évoluées (l'ancien
refus tranche-a supersédé ; parité orthographes RE-BASÉE sur le vrai-poison {a9: zzINC9}
— **P1-d TUE la classe-exemplaire poison∧kind-parlant** : {f9: fn.id} est une config
légale désormais, verdicts config datés à part). (4) Différentiels : harnais 7 flips
attribués (classe config unique) puis 255/0 déterministe ; corpus 183 → 12 diffs =
100 % classe-config, 0 orpheline ; test:flux 3397/3391/0 ; tsc 0 ; ancres 1055/46.
(5) **CONSIGNÉS v1 datés** : config IMBRIQUÉE refusée nommée ; update fn au with refusé
nommé ; projection ANONYME inline `{cmp: …}.cmp` = refus nommé infer (« le corps de
cette position rend une FONCTION ») — la forme LIÉE est la voie ; éditeur : les
champs-fn ne sont PAS offerts à `cfg.` (data+UFCS seuls) et sig-help d'une projection
est muette — accords éditeur = volet suivant si exigé ; vec-de-configs refusé (D-D2).
Restant P1-d : passes de review au GO owner ; puis P1-e.

**Post-d.2 (2026-07-30) — la vague b-43 (2H+2M+1LM) × c-29 (1H+3M+1L) payée ENTIÈRE ;
LA LOI DE CLÔTURE gravée :**
> **UNE clôture des deux côtés** (c-29) : les opérations kind-preserving par SPREAD
> (bind, with-data, projection, destructure, if-sel, def-param) PORTENT les fnFields
> et le dag a leur rail ; TOUT le reste — jonctions (??/nz-2/match), sorties (résultat
> de def/lambda/let/bloc), builders (with-niché), refus binaires (==) — REFUSE NOMMÉ
> (v1 fail-closed, rulings « pas de régression/converger » ; l'ÉLARGISSEMENT par forme
> = tranche future au GO owner, réversible).
(1) **c29-F-1 (HIGH, fixJOIN2 verbatim)** : joinBranches refuse nommé sur fnFields
(gate ÉTROIT — le fn nu garde son verdict aval, FN-R8-F3) ; l'if-de-configs passe des
copies DATA-seules au join (le sel par champ fait les fns). La porte ?? qui BLANCHISSAIT
une config devant les 5 gardes D-D2 est fermée. (2) **b43-F-2 (HIGH, VALEURS FAUSSES
mortes)** : le masquage SCOPÉ couvre les clés COMPOSÉES aux 2 sites manqués — capture
de lambda (racine d'une clé liée par un param = masquée) et BlockExpr-donnée (masque
LIFO + rail config du bind de bloc) ; 2,2/2,8/3,3 prouvés. (3) **b43-F-1 ≡ c29-F-4** :
refus nommés de SORTIE (invokeDef, lambda-result, bloc-result, let-result, lambda-ARG
[« une config se passe à un DEF »], match-scrutinee) — plus AUCUN infer-clean/dag-UNSUP
de la classe ; fixPAREN aux 3 lecteurs ((cfg).cmp ≡ cfg.cmp, mesuré c-29). (4)
**b43-F-3 (échelle ALIGNÉE)** : le rung projection-de-config à l'infer.call (Member-
callee, AVANT unit/meas/ns/UFCS — miroir de l'ordre dag) : cfg.f9(close) applique LE
CHAMP aux 2 étages (3,9 ; la divergence muette def-homonyme est morte). (5) **b43-F-4 ≡
c29-F-2/F-3** : ==/nz/live via carriesFn (messages config dédiés) ; with-niché = même
refus que [RecordLit] ; récepteur-config refusé à TOUS les verbes de table (toTable
matérialisait muet — VAL:1,1). (6) **b43-F-5 ≡ c29-F-5 (instruments)** : l'exemplaire
poison∧parlant VIVANT = {inner: {cmp: …}} (config imbriquée refusée ⇒ poison à kind
parlant ; {a9: zzINC9} était bad-gaté INERTE — gravé témoin) — les 2 lois de parité
re-basées, la clé PARLE aux 3 orthographes ; cellule scan à l'ARITÉ VRAIE (le |seed
blanchissait), cellule @ ajoutée. FN-CFG3 (15 cellules [erratum c-30 : « 17 » était faux]) + harnais 255→265 (10 cellules au diff [erratum c-30]
v29) ; 8a ciblé : 10/16 classe-v29, 0 orpheline sur témoins ; test:flux 3398/3392/0 ;
tsc 0 ; ancres 1055/46. Vivacité des hunks : prouvée par la SÉQUENCE de développement
(chaque cellule mesurée ROUGE avant son fix — b43-F-2 2,8→2,2, F-3 muet→3,9, toTable
VAL→refus) + les ablations des rounds (11 arbres b-43/c-29, 9/11 tuées → les 2
survivantes [ablSEED/ablAT] ont désormais leurs cellules).

**Post-d.3 (2026-07-30) — la vague b-44 (2H+3M+1L) × c-30 (3M+1L) payée ENTIÈRE :**
(1) **b44-F-1 (HIGH, fixC 2-mots)** : le rung projection CÈDE aux deux ns réservés
INCONDITIONNELS (unit/meas) — miroir exact de l'ordre dag ; la valeur fausse muette
(unit={m:…} ⇒ 2,8 au lieu du refus) est morte, PRE restauré. **GRAVÉ (b44-F-6a)** : une
config homonyme d'un AUTRE ns (vec/decimal/color/math…) GAGNE le nom — aligné aux 2
étages, c'est la sémantique P1-d (le rung précède le ns-call aux deux étages) ; seuls
unit/meas restent inconditionnels. (2) **b44-F-2 (HIGH, fixD)** : le masque COMPOSITE au
3e lieur (apply-lambda mode DONNÉE — les DEUX bras du triage) : le paramètre décide,
jamais la config du module (na,2 prouvé ; la bascule asc/desc avec la config externe est
morte). (3) **b44-F-3** : le rail config d'inlineDefCall lu AVANT les chemins
probe/{data}-continue — l'if-de-configs en argument DIRECT d'un def vit (2,2). (4)
**b44-F-4 (fixB)** : un match ne REND pas une config — le jumeau fnFields de b-17 F-1
aux DEUX chemins (mono-bras compris ; la loi scellée n'est plus contournable). (5)
**c30-F-1 (fixLETD)** : la branche destructure du scopedLetFn (mode-VALEUR) est
config-aware — le miroir exact du case Let data ; le 3e site bindPat aligné. (6)
**c30-F-2 (fixRUNG 1-ligne)** : le rung ANNOTE le callee-Member (this.synthExpr — le
case Member projette sans diagnostic) : kindIndex SPAN-EXACT restauré, semantic ≡ PRE,
le gain de la vague gardé. (7) **b44-F-6b** : SafeNav dit VRAI (« cmp est un
champ-FONCTION — projeter avec . » ; hint champs-fonction au champ absent). (8)
**b44-F-5 ≡ c30-F-3/F-4 (instruments)** : FN-CFG4 (14 cellules — les formes DISCRIMINANTES
fournies par les rounds : arité-1/via-def pour le rung, (cfg).f9(close), live(cfg),
lambda-rend, la forme SŒUR champ-DATA-homonyme [na,2] pour le masque de bloc) ; harnais
265→275 (11 cellules) ; les 2 cellules INERTES de d.2 restent en CTRL documentés ;
**ablLAMROOT statué CEINTURE datée** (0/1080 formes — le refus lambda-arg du même commit
ferme son chemin ; gardée par cohérence de patron, gravé au site). Errata d.2 : FN-CFG3 (ex-FN-D3 config) =
15 cellules (pas 17), harnais +10 au diff. Gates : test:flux 3399/3393/0 (6 skips) ;
harnais 275/0 déterministe ; tsc 0 ; ancres 1055/46. Validé par les rounds : la LOI
tient au catalogue (405 positions × 2 faces, 0 perte muette, 0 sur-refus), byte-compat
non-config ≡ PRE aux octets (150 + corpus c-30), 0 orpheline partout.

**Post-d.4 (2026-07-30) — la vague b-45 (1H+3M+1L) × c-31 (3H+2M+1L) payée ENTIÈRE ;
LEÇON GRAVÉE (c-31) : un remède COPIÉ d'un site vers un autre suppose le contexte
identique — avant de déclarer un miroir, ÉNUMÉRER les lecteurs du site MODÈLE et
vérifier que le site copie les a tous ; une claim de neutralité se prouve par BALAYAGE
DE RÉCEPTEURS, jamais par lecture :**
(1) **b45-F-1 ≡ c31-F-1 (HIGH, reco b-45 verbatim 2-lignes)** : fixRUNG annotait en
DIAGNOSTIQUANT (les ceintures ns/host/ctor du case Member précèdent la projection — 18
refus MENTEURS, dag divergent) ; remplacé par synthExpr(callee.receiver) +
nodeAnn.set(callee, FN) — la config homonyme d'un ns non-réservé GAGNE (3,9 aux 2
étages, la gravure b44-F-6a redevient VRAIE), gain kindIndex intact. (2) **b45-F-3
(fixC2) + c31-F-2 (fixVAL en forme NUE — déviation délibérée d'1 mot vs la reco c-31
pour LA MÊME règle de clôture aux 2 faces)** : unit/meas = réservés au DISPATCH NU
(l'Ident nu, comme le dispatch) — la forme parenthésée est une EXPRESSION, voie config
aux 2 faces ((unit).m = 200,800 ; meas nu au mode-VALEUR = 6,24 ≡ donnée) ; GRAVURE
AMENDÉE. (3) **c31-F-3 (fixMATCH verbatim)** : le motif de match = le 7e LIEUR —
withArmMask (triple + composite, LIFO) aux 4 sites d'abaissement de bras ; la config du
module ne répond plus (na,2). (4) **c31-F-4 (fixLETD2 verbatim)** : le site même de
fixLETD masque les composites des noms destructurés. (5) **b45-F-2 (LA LOI, borne v1)**
: une config se passe à un DEF appelé par son NOM — jamais à une VALEUR-fonction
(sel/curry/lam/def-1re-classe : refus nommé à la TÊTE d'applyFn, subsume le refus lam
de d.2 ; les 10/40 miroirs menteurs morts ; élargissement = GO owner). (6) **b45-F-4/
c31-F-5 (instruments)** : FN-CFG5 (10 cellules — math-config 3,9 ×2 formes, paren-unit,
meas-valeur, 7e-lieur, fixLETD2, LOI-valeur-fn, fixB-record-destructure) ; les cellules
unit/meas à MESSAGE réel (le /./ vacue mort) ; harnais 275→282. (7) Errata d.3 : FN-CFG4 (ex-FN-D4 config)
= 13 assertions/12 programmes (pas 14) ; harnais +10 (pas 11 — la MÊME +1 que d.2,
2e récidive du compte) ; « kindIndex ≡ PRE » = ≡ pre0. (8) **c31-F-6 CONSIGNÉ daté** :
l'accord ÉDITEUR unit/meas (les surfaces cèdent à une liaison homonyme là où le
langage route le dispatch NU) = volet accords-éditeur (avec les consignés d.1), à
trancher au GO. Gates : test:flux 3400/3394/0 (6 skips) ; harnais 282/0 ; tsc 0 ;
ancres 1055/46. Validations des rounds : fixD 3-bras propre, ablLAMROOT ceinture
confirmée (0/180), byte-compat non-config 50/50 + 330 programmes aux octets,
différentiel 95/977 et 12/12 REPRO 0-orpheline.

**Post-d.5 (2026-07-30) — la vague b-46 (2H+2M+1L) × c-32 (2H+3M+2L) payée ENTIÈRE ;
RÈGLE DURCIE : plus AUCUN compte à la main dans mes as-builts (3 récidives du +1) —
mesuré au commit ou OMIS (la doctrine c24-F-5 vaut pour le payeur) :**
(1) **b46-F-1 ≡ c32-F-1 (HIGH, fixF1/fixFACE3 IDENTIQUES des deux rounds — appliqué
verbatim)** : le 3e LECTEUR du carve-out unit/meas — la projection-VALEUR du case
Member ne projette pas un champ-fn d'un Ident NU réservé (refus NOMMÉ miroir du dag,
36 miroirs refermés). (2) **b46-F-2 ≡ c32-F-2 (HIGH, fixGUARD verbatim)** : la GARDE
d'un bras de match entre dans withArmMask aux 3 sites gardés — elle lisait les rails
du MODULE (valeur fausse muette 222-vs-111 ; le corps du même bras était déjà masqué).
(3) **c32-F-3** : fixC2 était ORPHELIN — LA cellule = la PAIRE des deux formes
((unit).m applique 200,800 ∧ unit.m NU refuse), vérifiée rouge sous ablC2 par c-32.
(4) **b46-F-3 CONSIGNÉ DATÉ (borne v1 assumée, option 2 de la reco b-46)** : LA LOI
refuse aussi la face DATA d'une config via valeur-fonction — perte mesurée 4/32
formes (12/108), le dag les portait ; la gravure « subsume » corrigée en « borne, pas
gain net » ; réouverture = GO owner. (5) **b46-F-4 CONSIGNÉ DATÉ** : le CURRY
(clôture échappée d'un def nommé capturant une config) reste miroir-menteur
(infer clean ∧ dag UNSUP, 12/12) — le rail dag applyDagResolved/applyDagFnToVal =
tranche au GO ; la gravure « 10/40 morts » corrigée en 8/10 routes. (6) **c32-F-4/F-5
CONSIGNÉS DATÉS, l'ACCORD ÉLARGI** : la face VALEUR ≠ face APPEL pour les ns
non-réservés (13/13 : math.zz9(close) applique, vec.sortBy(w, math.zz9) refuse) et
l'éditeur ne suit pas les 18 récepteurs cédés — les DEUX = LE volet
accords-éditeur/alignement-des-faces, UNE tranche au GO owner (la gravure « aligné
aux 2 étages » re-amendée : alignée à la face APPEL seule). (7) instruments :
FN-CFG1..6 (les 5 tests P1-d RENOMMÉS — c32-F-7 : doublons FN-D1..D5 avec les lois
historiques ; la cellule .length vacue MORTE — 4e récidive d'instrument, d'où la
règle durcie). Gates : test:flux 3401/3395/0 (6 skips) ; harnais 286/0 ; tsc 0 ;
ancres 1055/46.

**Post-d.6 (2026-07-30) — la vague b-47 (2M+2L) × c-33 (3M+3L) payée ENTIÈRE — 0 HIGH,
0 régression de comportement : les DEUX rounds certifient les hunks d.5 corrects et
complets au code ; tout le paiement est instrument/gravure/disposition :**
(1) **b47-F-1 ≡ c33-F-2** : fixC2 enfin GARDÉ — LA paire réelle = (unit).abs(close)
[3,9] (abs collisionne une méthode hôte — le « m » reconduit 2 fois était
verdict-NEUTRE) + le libellé d'arité de la voie config ((unit).m()) ; mon as-built d.5
MENTAIT (« vérifiée rouge par c-32 » — c-32 avait mesuré l'INVERSE) → RÈGLE : les
claims sur les mesures d'un reviewer se citent VERBATIM, jamais paraphrasées. (2)
**c33-F-1** : la garde du match SCALAIRE (le site du minimal b46-F-2) a sa cellule
(bind-mort ≡ témoin, rouge sous ablG748) ; le 3e site (attrape-tout variant) = ceinture
INERTE consignée (aucun témoin, c-33). (3) **c33-F-3 (fixWARN verbatim, coût nul)** :
la face APPEL d'un réservé LIÉ n'est plus muette — WarnShadowReserved dit la liaison
ignorée (symétrie avec le refus VALEUR). (4) **b47-F-3 ≡ c33-F-4 (fixMSG verbatim)** :
le refus VALEUR du réservé NOMME LA RÉSERVE (le « champ absent » auto-contradictoire
mort ; SafeNav ne prescrit plus la forme refusée). (5) **b47-F-2 ≡ c33-F-5** : les 2
gravures AMENDÉES AU SITE (« aligné aux 2 étages » → « face APPEL seule, asymétrie
consignée » ; LA LOI → « 8/10 routes, curry consigné, def-1re-classe VIT ») ; le
def-première-classe VIVANT ÉPINGLÉ daté (FN-CFG7 : dd = d9 ; dd(cfg) = 7,7 — route
légale, c32-F-6.3 payé). (6) **b47-F-4 ≡ c33-F-6** : les renvois FN-D→FN-CFG corrigés
aux docs (famille config seule — les lois historiques FN-D1..D8 gardent leurs noms).
Gates : test:flux 3402/3396/0 (6 skips) ; harnais 290/0 ; tsc 0 ; ancres 1055/46.

**Post-d.7 (2026-07-30) — la vague b-48 (3M+2L) × c-34 (3M+3L) payée ENTIÈRE — 0 HIGH,
0 régression aux DEUX rounds (vague d.6 certifiée message-seule) ; remèdes MESURÉS de
c-34 appliqués verbatim :**
(1) **b48-F-1 ≡ c34-F-1 (fixDEAD)** : fixMSG SUBSUMAIT fixF1 — le garde d.5 retiré
(équivalence prouvée 756 + 2592 programmes ; le carve-out est PORTÉ par le refus nommé
qui précède). (2) **b48-F-3 ≡ c34-F-2 (fixSN)** : SafeNav sur récepteur RÉSERVÉ nomme
LA RÉSERVE (il prescrivait la forme que fixMSG refuse — chaîne de 2 refus morte) ;
« SafeNav cohérent » avait été DÉCLARÉ sans être livré (1/2 volets) → la règle des
citations VERBATIM s'étend aux LIVRAISONS (déclarer = avoir mesuré le hunk présent).
(3) **b48-F-2 ≡ c34-F-3 (fixWARN2)** : le remède du warn ne se prescrit QUE s'il
marche (la voie config exige le champ-fn homonyme ; sinon le texte dit le VRAI —
« c'est le dispatch qui répond ») — 49/63 prescriptions fausses mortes ; le
DÉCLENCHEMENT était exact (48/864, 0 hors-cible). (4) instruments : doublon de corpus
retiré (le harnais le signalait LUI-MÊME sur stderr — l'écouter) ; ligne fixWARN
inerte retirée (les warnings ne sont pas au verdict du harnais — la cellule fns
garde) ; pin ABSOLU de la garde scalaire (111,111 MESURÉ — mon 1er jet inventait
113,119, attrapé par exécution) ; comptes RETIRÉS des gravures-site (règle durcie —
les REPRO font foi) ; dernier renvoi DESIGN corrigé. Gates : test:flux 3402/3396/0
(6 skips) ; harnais 289/0 ; tsc 0 ; ancres 1055/46. Les rounds confirment : c33-F-1/
F-2 réellement payés, byte-compat 0/80-0/161, 0 orpheline (154 écarts c-34 ; b-48 : 68 écarts / 1 308 programmes [erratum b-49/c-35]), 12 030 appels éditeur 0-throw.

**Post-d.8 (2026-07-30) — la vague b-49 (2M+3L) × c-35 (1M+2L) payée ENTIÈRE — 0 HIGH,
0 régression, d.7 certifiée message-seule PAR INSTRUMENTATION DIRECTE (b-49 :
0 passage sur la ligne fixDEAD ; c-35 : équivalence 0/3528 avec contrôle de
non-vacuité) :**
(1) **b49-F-1 ≡ c35-F-1 (fixCELLS verbatim)** : les 2 hunks message-seuls de d.7 ont
leurs cellules (fixSN : le message SafeNav ASSERTÉ au texte ; fixWARN2 : les DEUX
branches du remède conditionné) + la ligne harnais fixSN de b-49 (elle discrimine
ablSN) — la 7e récidive « garde sans cellule » était STRUCTURELLE (vague
message-seule ⇒ harnais aveugle par construction : les cellules à TEXTE dans fns.test
sont le bon instrument). (2) **b49-F-2 ≡ c35-F-2 (fixHINT verbatim + amendement
configRefusalMsg)** : sur un récepteur RÉSERVÉ, le hint « champs-fonction » dit la
voie VIVANTE (« atteignables par (unit).champ ») et la prescription générique de
configRefusalMsg mentionne la forme parenthésée — les prescriptions mortes 12/18 et
8/8 sont vivantes ou vraies. (3) errata : « 1308 écarts » corrigé (68 écarts / 1 308
programmes — la confusion corpus/écarts, 4e du motif) ; la gravure fixDEAD sans
comptes ; le placeholder « cfg » du SafeNav générique neutre sur non-Ident ; le renvoi
DESIGN reformulé. Gates : test:flux 3402/3396/0 (6 skips) ; harnais 291/0 ; tsc 0 ;
ancres 1055/46. Validations : hasF exact 0/2304, « le dispatch répond » vrai
2160/2160, 16 896 appels éditeur 0-throw, masse 4 023-4 060 0-orpheline aux 2 rounds.

**Post-d.9 (2026-07-30) — la vague b-50 (2M+4L) × c-36 (1M+2L) payée ENTIÈRE — 0 HIGH,
0 régression, d.8 certifiée message-seule AU CARACTÈRE (b-50 : 473/473 changements de
diagnostic reconstructibles ; c-36 : 0 code de verdict/579, 0 octet de dag/159,
0 écart éditeur hors-config/3 952) :**
(1) **b50-F-1 (fix2 verbatim, MED)** : les régex FN-CFG6/FN-CFG7 « RÉSERVÉ au dispatch
d'unités » étaient DÉSARMÉES — le texte de fixHINT (d.8) les satisfaisait, la cellule
validait le MAUVAIS message ⇒ régex ANCRÉES sur le refus exact (« unit » est RÉSERVÉ…
« unit.m » NE projette pas). PROUVÉ : ablMSG rougit 219/2 sous les cellules ancrées
(l'ablation du refus n'était plus détectée par la forme lâche). (2) **b50-F-2 ≡
c36-F-1 (fixCELLS2 verbatim, MED)** : les 3 hunks message-seuls de d.8 restés sans
cellule en ont — jumeau SafeNav du hint (ablHINTS 220/1), clause « (cfg).champ si le
nom est réservé » de configRefusalMsg (ablCFG 220/1), neutralité du placeholder sur
récepteur non-Ident + positif cfg9.m (ablPLACE 220/1) — chaque rouge RE-PROUVÉ par
exécution sur les arbres d'ablation. (3) **b50-F-3 ≡ c36-F-2 (LOW)** : la ligne
harnais fixHINT RETIRÉE — inerte PAR CONSTRUCTION (troncature 48, divergence au
caractère 65) ; corpus 291→290, re-baseline + déterminisme 0-diff. (4) **b50-F-4
(erratum, LOW)** : Post-d.8 sur-affirmait « harnais aveugle par construction aux
messages » — FAUX (la ligne fixSN discrimine ablSN : les 48 premiers caractères des
messages SONT dans l'empreinte) ; l'énoncé VRAI : le harnais est aveugle aux WARNINGS
et au texte AU-DELÀ de 48 caractères — c'est là que les cellules TEXT de fns.test
sont le seul instrument. (5) **b50-F-5 ≡ c36-F-3 (SSOT, LOW)** : `isReservedNs`
extrait et EXPORTÉ d'infer.ts (motif « source unique » existant, ligne d'import
dag→infer) — les 9 lecteurs (7 paires infer + 2 paires dag) passent par LE prédicat ;
grep « 'unit' || » = 1 seule occurrence restante = la définition. Les dispatchs
unitCtorCall/measExitCall (unit-seul / meas-seul) ne sont PAS le prédicat-paire et
restent nominatifs. (6) **b50-F-6 (LOW)** : le hint sur-affirmait « le nom nu est
RÉSERVÉ » alors que unit.tol (champ DATA) rend 7,7 par la LOI-face-DATA ⇒ précisé
« le nom nu réserve ses champs-FONCTION… les champs DATA se projettent normalement ».
Gates : test:flux 3402/3396/0 ; fns 221/0 ; harnais 290/0 déterministe ; tsc 0 ;
ancres 1055/46.

**Post-d.10 (2026-07-30) — la vague b-51 (3M+2L) × c-37 (1M+3L) payée ENTIÈRE — 0 HIGH,
0 régression ; d.9 doublement certifiée instruments-seule (b-51 : 0 verdict/11 678
formes, SSOT reconstruit au caractère [dag 0 hunk] ; c-37 : 0 verdict/7 206, éditeur
56 576 points 0-écart hors DIAG+LINT [erratum d.11 — c38-F-4 nommait CE document
aussi ; l'artefact rc37/out-p3.txt mesure par surface {"DIAG":749,"LINT":749}],
catalogue 42 neufs/42 perdus tous-le-hint) — MAIS les
tables se CONTREDISAIENT sur la ligne harnais et la RÉCONCILIATION est passée par MON
exécution :**
(1) **b51-F-2 (MED, LA CONTRADICTION)** : la ligne harnais retirée en d.9 n'était PAS
inerte — c-36/b-50 l'avaient dite « inerte par construction » et c-37 « inerte prouvé
par réintroduction » (9 arbres), mais b-51 a construit ablCARVE (le carve-out « le
champ EST un champ-fn » du refus réservé) et la ligne en est le SEUL témoin corpus.
RE-PROUVÉ MOI-MÊME : sans la ligne 0 diff, avec = 1 diff (« RÉSERVÉ au dispatch d'un »
tombe DANS les 48 premiers caractères). Ligne RESTAURÉE avec commentaire corrigé,
corpus 291 re-baseliné déterministe. Leçon consignée : « inerte » ne se prouve que
contre les ablations de TOUS les hunks qu'un témoin peut voir — une réintroduction
jouée sur N arbres ne couvre que ces N arbres. (2) **b51-F-1 ≡ c37-F-1 (MED, 9e
récidive)** : le hint précisé de d.9 (seul changement de texte de la vague) n'avait
aucune cellule — pin TXT9 posé AUX DEUX SITES (Member/SafeNav) × DEUX ns (unit/meas) ;
ablPREC rougit 220/1 (re-prouvé). (3) **b51-F-3 ≡ c37-F-2 (MED/LOW, erratum)** : la
gravure Post-d.9 « PROUVÉ : ablMSG rougit 219/2 — l'ablation du refus n'était plus
détectée par la forme lâche » attribuait la preuve au MAUVAIS état : sous ablMSG à
HEAD le message est VIDE, la lâche ET l'ancrée rougissent (219/2 des deux côtés —
preuve non discriminante) ; et à HEAD c'est le TEXTE précisé du hint (d.9) qui ne
satisfait plus la lâche. La VRAIE preuve du désarmement = l'état d.5→d.8 (le hint
satisfaisait la lâche : lâche VERTE à tort, ancrée rouge — matrice 2×2 de b-50/b-51,
une seule case 221/0). L'ancrage reste le garde DURABLE, indépendant du libellé du
hint. (4) **b51-F-4 (LOW)** : la LOI-face-DATA que le hint promet est PINNÉE — 5
positifs (unit.tol/meas.tol/unit?.tol + homonymes A14 durs unit.px/meas.value = 7,7).
(5) **b51-F-5 ≡ c37-F-3 (LOW, erratum)** : « chaque rouge RE-PROUVÉ » valait 3/4 —
le positif cfg9.m restait vert sous ablPLACE ; ablPLACE2 (le nom du récepteur
disparaît) construite : 220/1 (re-prouvé). Bonus : ablSSOT (prédicat rétréci à unit)
rougit 217/4 sous les pins neufs. (6) **c37-F-4 (LOW, CONSIGNÉ daté 2026-07-30)** :
surface d'exposition à la récidive b50-F-1 — 12 assertions match de fns.test restent
satisfaites par >1 message du catalogue mesuré (79 messages) : :2364(3) :2365(3)
:2371(12) :2375(3) :2379(3) :2387(15) :2421(2) :2472(2) :2476(8) :2479(7) :2481(7)
:2483(3) ; AUCUNE désarmée aujourd'hui (flip PRE↔HEAD = 0). Pas un défaut actif ;
resserrage de classe SANS remède-arbre mesuré = risque de régression d'instrument >
gain (ruling convergence). RÈGLE : toute vague-message future re-joue le balayage de
classe (fns-rc37/p5-vacuite.mjs §3) et ancre CE qu'elle touche.
Gates : fns 221/0 (PRISTINE) ; rouges : ablPREC 220/1, ablPLACE2 220/1, ablSSOT
217/4, ablCARVE harnais 0→1, et les 4 de d.9 conservés (ablMSG 219/2,
ablHINTS/ablCFG/ablPLACE 220/1) ; test:flux 3402/3396/0 ; harnais 291/0
déterministe ; tsc 0 ; ancres 1055/46.

**Post-d.11 (2026-07-30) — la vague b-52 (2M+2L) × c-38 (1M+4L) payée ENTIÈRE — 0 HIGH,
0 régression ; d.10 doublement certifiée PURE-INSTRUMENT (b-52 : 7 040 formes STRICT
0-écart ; c-38 : 7 206 programmes + éditeur 56 576 pts × 8 surfaces 0-écart 0-throw ;
tous les comptes gravés reproduits des DEUX côtés) — et une DEUXIÈME réconciliation de
remèdes, cette fois entre les DEUX fixes de la paire :**
(1) **b52-F-1 (MED)** : le pin TXT9 de d.10 était une DIAGONALE et sa régex ne nommait
pas le ns — la case (Member, meas) n'avait AUCUNE cellule : ablSWAPM (le remède
prescrit « (unit).champ » sur un récepteur meas = remède MENTEUR) passait tout vert.
c38-F-5 disait « la diagonale suffit » — vrai pour le TEXTE de précision (par-site,
ablPRECM/ablPRECS), FAUX pour l'attribution du ns : deux modes de défaillance
différents, le produit 2×2 ancré-au-ns ferme les deux. (2) **RÉCONCILIATION des
remèdes** : la fabrique TXT9(ns) de b-52 (régex CALCULÉE) était INVISIBLE à
l'extracteur de classe — la cécité exacte que c38-F-1 payait (vérifié : 0 mention aux
4 sites) ⇒ posé en 2 CONSTES LITTÉRALES TXT9U/TXT9M, même sémantique ancrée-ns,
résolues par l'extracteur (EXTRAITS 738→742, les 4 sites « via TXT9U/M »). RE-PROUVÉ
MOI-MÊME : les 4 cases rougissent (ablSWAPM/ablNSM/ablNSS/ablSWAPS 220/1), le texte
aussi (ablPREC/ablPRECM/ablPRECS 220/1), PRISTINE 221/0, aucun rouge perdu sur les
14 arbres re-joués. (3) **c38-F-1 ≡ b52-F-2 (MED)** : la RÈGLE de Post-d.10
prescrivait un balayage AVEUGLE aux régex nommées (sa table s'arrêtait à :2486 ; 207
vues/232 réelles) — l'extracteur corrigé de c-38 est ADOPTÉ instrument durable :
scratchpad/fns-nonreg/balayage-classe.mjs (résout les constes nommées, LISTE les
non-résolues [belt/a11/SCAL = fabriques calculées] au lieu de les taire). LA RÈGLE
est amendée : le balayage de classe = balayage-classe.mjs + confrontation catalogue.
(4) **c38-F-3 (LOW, le plus fort de la vague selon b-52 aussi)** : la LOI-face-DATA
n'avait AUCUN témoin corpus (regLOI — la projection DATA tombe, hint intact — passait
le harnais 0 diff/291) ⇒ +1 ligne unit.tol, corpus 292 re-baseliné déterministe,
regLOI 0→1 (re-prouvé), ablCARVE 1→2. (5) **errata** : « éditeur 0-écart hors DIAG »
→ hors DIAG+LINT (l'artefact source disait DIAG 749 + LINT 749 — la gravure avait
DÉGRADÉ un énoncé correct ; DESIGN corrigé in-place, c38-F-4) ; « seul témoin
d'ablCARVE » au DESIGN → seul témoin CORPUS (fns.test:2479 l'attrapait déjà 220/1,
b52-F-3). (6) **b52-F-4 (LOW)** : les 5 positifs LOI de d.10 avaient été posés sans
rouge mesuré (dans la vague même de l'erratum « 3/4 ») — b-52 les a prouvés porteurs
(assert-enregistreur, 3 761 assertions) et regLOI/ablCARVESN les gardent désormais ;
consigné. (7) **REGISTRE des lâches À JOUR (mesuré à HEAD d.11)** : 16 lignes —
:2200(7, PRÉ-EXISTANTE vec.where révélée par l'extracteur corrigé) + les 12 de
c37-F-4 (numéros inchangés, re-vérifiés verbatim) + :2500/:2501/:2502(7 chacune, les
cellules TXT9U/M — largeur de FAMILLE du hint, 7 messages partagent la queue ;
:2499 partage TXT9U avec :2500) ; flip = 0 partout, aucune désarmée.
Gates : fns 221/0 (PRISTINE) ; test:flux 3402/3396/0 ; harnais 292/0 déterministe ;
tsc 0 ; ancres 1055/46.

**RULING owner (2026-07-30, verbatim) : « si il n'y a plus que des lows, des updates de
comments ou tests, on va pouvoir considérer comme clean les passes »** — une passe de
revue dont la table ne contient que des LOW et/ou des mises à jour de
commentaires/tests/instruments (AUCUN défaut de code produit) compte CLEAN pour le
sceau. Appliqué : la passe b-52×c-38 (revue de d.10 — 3 MED tous updates de
tests/instruments, zéro produit) = CLEAN 1/2 ; la passe b-53×c-39 (revue de d.11 —
6 MED/7 LOW réconciliés, TOUS instruments/gravures, zéro produit, fond re-prouvé des
deux côtés) = CLEAN 2/2.

**Post-d.12 (2026-07-30) — la vague b-53 (3M+3L) × c-39 (3M+4L) payée ENTIÈRE — 0 HIGH,
zéro code produit ; d.11 doublement certifiée (b-53 : 14 389 formes STRICT 0-écart +
preuve structurelle ; c-39 : 7 249 programmes + éditeur 14 surfaces × 66 066 points
0-écart 0-throw ; TXT9U/M ≡ fabrique b-52 au caractère ; LOI 32/32). Le défaut était
d'UN bloc : la vague avait adopté un instrument puis gravé les chiffres de celui
qu'elle remplaçait :**
(1) **b53-F-1 ≡ c39-F-1 (MED, LE REGISTRE)** : le registre Post-d.11 était la sortie
verbatim du GLOUTON de c-38 rejoué — :2200(7) était un FAUX APPARIEMENT (le vrai
:2200 = vec.where, hors famille, 0 message — l'extracteur corrigé le SUPPRIME, il ne
le « révèle » pas) et :2499 manquait ; total 16 juste par compensation. LE REGISTRE
CORRIGÉ (mesuré par l'instrument adopté v2 + confrontation, re-joué par moi) :
16 lignes = :2364(3) :2365(3) :2371(12) :2375(3) :2379(3) :2387(15) :2421(2)
:2472(2) :2476(8) :2479(7) :2481(7) :2483(3) :2499(7) :2500(7) :2501(7) :2502(7).
À PRE (d.10) : 14 lignes (les 12 + :2491(14)/:2492(14), les cellules-diagonale
remplacées). (2) **b53-F-3 ≡ c39-F-3/F-4 (MED, L'INSTRUMENT v2)** : l'extracteur
adopté en d.11 ne listait pas les non-résolues et ma gravure lui prêtait 2 propriétés
fausses (belt/a11/SCAL sont des constes littérales qu'il résolvait ; 337 assertions
vraies invisibles à 67,3 %) — les remèdes des DEUX rounds CONVERGENT (1079/1102 =
97,9 %, 23 non-résolues TOUTES listées avec raison, 0 perte, 0 fausse entrée) ; la
version c-39 ADOPTÉE (alerte homonymes-par-fichier + export module + racine argv),
chiffres croisés b-53 identiques. (3) **b53-F-5 (LOW→structurel)** : la moitié
CONFRONTATION de la règle n'avait aucun instrument durable (cause mécanique du
registre faux) — confrontation-classe.mjs PROMUE verbatim (c-39 p3-registre, mesurée)
dans fns-nonreg ; LA RÈGLE re-amendée : balayage = balayage-classe.mjs (extraction)
+ confrontation-classe.mjs (catalogue famille + registre). (4) **b53-F-2 ≡ c39-F-6
(MED, erratum à moitié appliqué)** : c38-F-4 nommait DESIGN ET NOTES — seule
l'occurrence DESIGN avait été corrigée ; NOTES:1060 (bloc Post-d.10) corrigée
in-place [DIAG+LINT, artefact rc37/out-p3.txt {"DIAG":749,"LINT":749}]. (5)
**b53-F-6 ≡ c39-F-2 (erratum de preuve)** : « les 4 cases rougissent
(ablSWAPM/ablNSM/ablNSS/ablSWAPS 220/1) » — les rouges tombaient à :2501/:2501/
:2481/:2481 : UNE case neuve, :2481 pré-existante, la case (SafeNav, meas) :2502
n'avait AUCUNE ablation la visant. c-39 a construit ablNSS2/ablSWAPS2 ; RE-PROUVÉ
MOI-MÊME : 220/1, rouge EXACTEMENT à :2502 sous les deux. Les 4 cellules SONT
porteuses (b-53 par enregistreur 3 765 assertions × 22 arbres ; c-39 par isolation)
— c'est le COMPTE cité qui était hérité. (6) **b53-F-4 ≡ c39-F-7 (erratum)** :
« flip = 0 partout » FAUX — flip = 4 au sens c37-F-4 (les 4 cellules TXT9U/M neuves
n'existaient pas à PRE), 6 sur le changement de ns ; aucune cellule PRÉ-EXISTANTE ne
flippe (ce que « 0 » voulait dire — dit maintenant avec le vrai compte). (7)
**c39-F-5 (harnais)** : « SEUL témoin corpus » au commentaire :167 falsifié par d.11
elle-même (le témoin LOI :168 discrimine AUSSI ablCARVE : 2 diffs à HEAD, 1 si l'une
des deux retirée) — commentaire amendé (remède c-39 verbatim).
Gates : fns 221/0 ; test:flux 3402/3396/0 ; harnais 292/0 (diff 0 re-joué,
commentaires seuls) ; tsc 0 ; ancres 1055/46.

**🏁🏁 SCEAU P1-d (2026-07-30) — le volet « records de config » est SCELLÉ : 12 paires
payées (d.2..d.12), les 2 dernières passes CLEAN au critère owner (zéro code produit,
instruments/gravures seuls), 7 paires consécutives 0-HIGH/0-régression, verdicts du
langage inchangés depuis d.8 (certifié 0-écart à CHAQUE vague depuis, jusqu'à 14 389
formes STRICT + 66 066 points éditeur). Les contrats du volet = blocs Post-d.2..d.12
ci-dessus ; les consignés datés restent owner-gated. Réouverture = GO owner.**

**Post-e (2026-07-30) — P1-e LE SCEAU DE CAMPAGNE, payé entier :**
**(e.1) docs 3 arbres + book — 4 amendements DATÉS** : DESIGN-flux-lang §3.2.3 (le
paragraphe « second-class des lambdas » amendé — les valeurs-fn première-classe
existent dans la discipline STATIQUE-ENTIÈRE, 4 points, esprit préservé
[défonctionnalisation, 0 closure dans la donnée, byte-identité]) ; §4.6.3 (bullet
catalogue `order.*/pred.*/fn.*/agg.*`, contrat dir, normalisation D-C3-bis, graine
contractuelle) ; DESIGN-flux-bounded-loops §4 (« First-class functions stay
rejected » amendé daté — R4 et §6 tiennent par la résolution statique ; **CONTRESEING
owner dû**) ; book 01-what-is-flux (« Functions are values »).
**(e.2) cluster mutants FN-\* : 15 mutants, 15/15 KILLED, 0 invalid, adéquation
100 %** (scripts/flux-mutants.mjs, suite T_FN = fns.test ; ancres statiques 1070/47).
DEUX SURVIVANTS CREUSÉS avant le vert (discipline du fix — jamais consigner sans
racine) : (a) **FN-agg-seed-sum** — AGG_SEEDS est une table de VALIDATION : mutée
(sum 0→1) le refus SUBSISTAIT mais sa prescription MENTAIT (« écris fold(…, 1,
agg.sum) », qui calculerait faux) ; la loi :1823 ne lisait que le CODE ⇒ 2 lois
TEXTE pinnant le chiffre (« graine documentée 0 » / « documentée na ») → tué. (b)
**FN-armmask-guard-off** — mon ancre visait le site BIND :10571 = LA CEINTURE DE
SYMÉTRIE NON-EXPRIMABLE prouvée par c-33 (l'infer refuse ErrDim/ErrField/ErrArg sur
un variant AVANT la garde du dag — re-prouvé par MON exécution : site BIND muté seul
= 221/0, site CTOR muté seul = 220/1) ⇒ ré-ancré sur le site CTOR :10619 par ancre
2-LIGNES (la forme 12-espaces est SOUS-CHAÎNE de la 14-espaces — 1er ré-ancrage
INVALID au harnais, leçon : compter les occurrences CHEVAUCHANTES) → tué.
**L'adéquation `--changed` COMPLÈTE (~3 h de catalogue) = la gate du PUSH
protocolaire (§0.3 du HANDOFF, GO owner)** — proxy d'aujourd'hui : ancres statiques
vertes (le prédicat exact de l'invalid, calculé statique).
**(e.3)** HANDOFF-flux-first-class-fns.md ré-écrit à l'état de CLÔTURE (§0 :
les 5 volets, gates finales, owner-gated, protocole de push) ; purge scratchpads
31 G → 664 M (arbres oracles/ablations UNTRACKED seuls — 0 fichier tracké supprimé,
git-vérifié ; tout est reconstructible par les mk-*.mjs committés) ; mémoire à jour.
Gates de clôture : fns 221/0 · test:flux 3402/3396/0 · harnais 292/0 déterministe ·
tsc 0 · ancres 1070/47 · cluster FN-* 15/15.

**🏁🏁🏁 CAMPAGNE FNS CLOSE (2026-07-30) — P1-a scellée (2026-07-27), P1-d scellée,
P1-e payée. Owner-gated restants : sceau formel b∥c (pause 0/2) · élargissements
consignés · contreseing bounded-loops §4 · push protocolaire + purge historique
ancien serveur Git + adéquation --changed au push.**
