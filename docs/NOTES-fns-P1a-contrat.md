# P1-a — noyau sémantique des fonctions première classe (contrat d'implémentation)

Réf : docs/DESIGN-flux-first-class-fns.md §2/§7/§8 (STATUÉ owner). Sceau = tranche entière (a.1–a.4), 2-streak.

## Architecture (décisions gelées)

**D-A1. Le FnVal ride le Synth à l'infer ; le dag a un `fnEnv` jumeau de `strEnv`.**
`strEnv` (T9) est LE gabarit maison : valeur hors-dataflow, scopée save/restore, traverse les
defs. `fnEnv: Map<string, DagFnVal>` le généralise. À l'infer, pas de second env : `Synth.fn`
porte la valeur, `kind {k:'fn'}` porte la sorte.
**INVARIANT I1 : `kind.k === 'fn'` ⟺ `synth.fn` présent** (tout producteur, tout consommateur).
`join(fn, quoi-que-ce-soit) = ⊤` (ligne des sorts consommées, classe ui/clock) — aucun merge
non-intercepté ne peut fabriquer un fn sans valeur.

**D-A2 (SUPERSÉDÉ au R3 — l'historique reste pour les reviewers).** La « lecture à deux
niveaux » (peek structurel boolean puis évaluation) a payé CINQ findings sur trois rounds
(R1 F-3, R2 F-1/2/3, R3 F-1/5) : un peek approximatif routant un étage pendant que l'autre
évalue = divergences mécaniques. **D-A2′ (l'architecture actuelle) : LA SONDE D'ÉVALUATION**
**— amendée R12 (D-A2″) : la sonde ne JETTE plus son travail.** Le protocole dag passe à
QUATRE états ({fn | 'data' nu | {data: nœud} | null}) : un verdict données d'un CONTENEUR
(bloc/let/corps de combinateur) porte le nœud déjà abaissé, réutilisé par l'appelant —
le ré-abaissement (2^profondeur, R11 F-1/R12 F-1) et le double-diagnostic meurent ; le
filtre négatif de spine R11 (approximation) est supprimé. Journal : DESIGN §9 R11/R12.
Les deux étages routent par LA MÊME évaluation — dag : `dagFnProbe` = `fnShapeCapable`
(filtre de forme, zéro surcoût binaires/littéraux) + `mentionsUnderscore` (gate `_` : un
corps-placeholder appartient au wrap T8) + `dagFnValueOf` TROIS-ÉTATS (DagFnVal | 'data'
zéro-émission | null fn-cassée-émissions-conservées) ; infer : sonde au funnel HO par
`synthFnCapable` + restauration de diagnostics (marque/troncature sur donnée-propre),
`synthFnCapable` partout ailleurs (binds, queues, branches, args, callees). Le budget
d'expansion §3.2.7 est l'unique borne. Formes fn-capables : Arrow · Ident (bind-fn, def —
les BUILTINS ne sont PAS des defs : `x = log` garde le refus historique) · If/Ternary ·
Call (curry à TOUT étage — consigné #7 levé) · Let · BlockExpr · Paren.

**D-A3. Capture = SNAPSHOT à la CRÉATION, les deux étages.** Le « dernier bind gagne » du dag
(env.delete/set) rend le snapshot obligatoire (une lambda capturant x puis x re-lié voit
l'ANCIEN x). Infer : `Env.snapshot()` (aplatissement de la chaîne, identités de Synth
préservées — consumed/sourceSynths intacts). Dag : triple copie {env, strEnv, fnEnv}.
Lexicalité STRICTE : capturer un nom non-lié = ErrUnbound à l'APPLY (le corps se vérifie
par site), jamais de résolution différée.

**D-A4. FnVal = def | lam | sel.**
- `lam { params, body: Expr, env }` — l'Arrow ET le placeholder `_` (corps nu arité-1)
  normalisent ici. Identité d'occurs = l'OBJET `body`.
- `sel { cond (VÉRIFIÉE/ABAISSÉE à la création — capture-correcte par construction), t, f }` —
  l'apply DISTRIBUE : infer joinBranches, dag op `select` existant. ZÉRO moteur touché.
- `def { def: DefStmt }` — corps clos (new Env(null)), le miroir exact d'aujourd'hui.

**D-A5 (amendé R3 F-4). Occurs-check : `defStack` existant (moitié defs GRATUITE) +
`lamStack` neuf — identité = la FERMETURE (`key` frais par évaluation d'Arrow), JAMAIS le
corps.** L'identité de corps refusait `compose(compose(a,b),c)` (deux fermetures du même
Arrow) — un programme fini, prouvé au témoin dédoublé. omega/Y/selfApp restent attrapés
(l'auto-application re-rencontre la MÊME fermeture) ; FN_LAM_DEPTH_MAX + budget = la
terminaison absolue.
Apply d'un def déjà sur defStack via valeur-fn → message fn-flavored AVANT le check
historique. *(Amendé au sceau R23 : au callee NOMMÉ, applyFnCallSite route vers
userCall → le check HISTORIQUE tire ; le fn-flavored ne tire que hors callee nommé
[atteignable, prouvé]. Les deux étages refusent dans tous les cas — divergence de
message seule.)* Plafond de profondeur : `lamStack` SEUL (nouveau-chemin-seulement — un
plafond combiné rejetterait des chaînes de defs légales aujourd'hui). Budget :
`expansionBudget` décrémenté à CHAQUE apply de lam (les defs décrémentent déjà).

**D-A6. Routes (les deux étages, miroir exact) :**
1. Bind/Let : peek → fn-bind (infer env.bind FN-synth ; dag fnEnv.set + env.delete +
   strEnv.delete). Dernier-bind-gagne sur les TROIS envs, dans TOUTES les branches
   (un bind donnée/chaîne EFFACE la liaison fn périmée — miroir R4-Z2).
2. Callee Ident : liaison fn locale AVANT defs, SAUF noms UNSHADOWABLE_CALL_NAMES
   (sentinelles D1/D9 amendées aux deux étages). Labels admis (lambda ≡ def local :
   même résolution d'étiquettes que userCall, partagée).
3. Callee non-Ident : peek → fnValueOf → apply (couvre `(if c then g else h)(x)`,
   `((x)->x)(3)`, curry `f(1)(2)` — CallT postfix parse déjà tout).
4. lambdaArg (funnel infer des positions HO) : Arrow → chemin legacy BYTE-COMPAT ;
   sinon peek → apply ; sinon `_`-wrap arité-1 legacy.
5. Les 30 appelants de `lambdaOf` (dag) sont TOUS unifiés sur UN apply — as-built :
   `lambdaOf` garde son nom et rend `{apply}` bâti sur `applyDagFn` (`hoFnOf` du plan
   n'existe pas ; amendé au sceau R23, substance prouvée : 361 cellules × 8-13 routes,
   0 asymétrie). Une migration partielle = classe F1/F2 accept/unsup garantie.
   Post-traitements (extraction de cône scan/stateful) INCHANGÉS (ils lisent le nœud
   résultat).
6. userCall/def-inline : par-argument, sv d'abord (chaînes), peek-fn ensuite, donnée sinon.
   Les défauts de params passent par le même triage.

**D-A7. measPath (A14) : les applies de lam BOUND poussent le site d'apply (les deux étages,
même objet AST) ; les Arrow INLINE legacy ne poussent RIEN (byte-compat des clés de fold).**
Sans le push, deux applies d'une même lambda liée collisionneraient leurs clés meas
(dernière-écriture-gagne = classe A14).

**D-A8. Refus NOMMÉS (§7.2)** : plot/mark/fill · arithmétique/Neg/Not · ==/</cross [CmpEq] ·
élément de vec · charge de variant · seed scan/stateful · scrutinee de match · delay/index/@ ·
`pub` sur bind-fn (hors palier 1, consigné) · appel d'une liaison DONNÉE (« x est lié à une
donnée — pas appelable »). Filet générique : join→⊤ + showKind 'fn'. Dag-forcé : ceintures
unsup miroir à chaque route (jamais un abaissement silencieux d'un refus d'infer).

**D-A9. Consignés (différés v1, à graver §7 as-built)** : réf-de-def nue au bind-RHS ADMISE
(la protection « il manque ses arguments » survit pour les BUILTINS — non-defs — et à toute
position donnée) · builtins/kernels comme valeurs-fn = jamais en v1 (le catalogue c les
enveloppe en defs) · `fn` absent de namedKind (pas d'annotation de type fn) · rowKey table
(sortBy/topK table) legacy jusqu'à c.3.

## Lois de test (fns.test.mjs) — matrices

A. ACCEPTATION × RUNTIME (run2 différentiel I7) : formes {arrow lié, réf-de-def, sel,
combinateur-user (def→lam), curry, placeholder} × positions {appel direct, vec.map/fold/
where/update/findIndex/zip/scan, scan/stateful/window/fold/map/loop plats, tree/deque,
param-HOF de def, imbrications}.
B. REFUS NOMMÉS (~20 cellules, substrings épinglés) + balayage anti-acceptation-silencieuse.
C. OCCURS : omega, Y, selfApp(selfApp), mutuel par valeurs, plafond, budget.
D. CAPTURE : snapshot vs re-bind, let-scope échappé, ErrUnbound lexical, firewall traverse
(hover capturé → ErrFirewall au site de lecture), live ride, sv ride (series(k) dans un
corps de lambda), meas-folds à 2 sites d'apply.
E. SEL : flip runtime par barre (différentiel), sel-de-sel, mixte nommé, cond non-signal,
cond live ride.
F. ÉQUIVALENCE/CSE : `map(v, double)` ≡ `map(v, (x)->x*2)` ≡ inline — dag byte-identique.
G. PRÉCÉDENCE : bind-fn local vs def vs UNSHADOWABLE ; dernier-bind-gagne triple-env.
H. DAG-FORCÉ : chaque ceinture.
