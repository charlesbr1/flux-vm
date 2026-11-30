# DESIGN — fonctions PREMIÈRE CLASSE (statut : STATUÉ owner 2026-07-26 — prêt pour GO, découpage §8)

**GO owner 2026-07-26** (« combler l'écart avec les autres langages », v2 §2.1 ; et la demande
produit : des helpers auto-explicatifs qui remplacent l'écriture d'une lambda — `orderAsc`
à la Java `Comparator`). Ce document opérationnalise **DESIGN-flux-lang-v2.md §2.1** (les 3
tiers par défonctionnalisation de Reynolds) en s'appuyant sur la doctrine v1 déjà prouvée
(**DESIGN-flux-lang.md §3.2.3** : capture lexicale par-valeur, pare-feu qui traverse les
corps, défonctionnalisation au site = inline + arguments supplémentaires, ZÉRO
closure/pointeur de fonction dans l'artefact — constructif pour I7).

## 1. La doctrine en une phrase

**Les fonctions sont premières classes à l'ÉTAGE STATIQUE** : une valeur-fonction est une
donnée de COMPILATION, effacée par défonctionnalisation AVANT le DAG — le runtime reste
0-closure, 0-pointeur, byte-identique, budgeté. C'est la discipline Futhark/Dex, et c'est
la seule compatible avec le pare-feu de déterminisme, I7 et « 0 alloc » : on étend la
PORTÉE des valeurs-fonctions (liables, passables, retournables, nommables) sans toucher
d'un octet à la preuve v1 (l'effacement arrive avant tout ce que la preuve couvre).

## 2. Palier 1 — le cœur (la demande « configurer des APIs »)

1. **Sorte `fn` NON-DONNÉE dans le treillis** (le précédent existe : `ui`). Admise aux
   positions STATIQUES : valeur de `let`/bind, paramètre et retour de `def`, champ d'un
   record-littéral STATIQUE (un record portant un champ-fn ne peut jamais se matérialiser
   en cellules — le passer à `plot`/l'état/un élément de vec = `[ErrArg]` nommé). Refusée :
   `[CmpEq]`/`[CmpOrd]` (l'égalité de fonctions n'a pas de sens), Model/journal (palier 3).
2. **Réf-de-def NUE** : un Ident en position ⇐-fonction résout comme référence de def —
   la lecture sémantique §4.1.2, mot pour mot le patron des ctors. `vec.sortBy(xs, band)`.
   Zéro syntaxe neuve.
3. **Lambda liable ≡ def local** : `f = (a, b) -> a > b` est le sucre d'un def — comme un
   def, elle ne synthétise pas : elle se vérifie ⇐ à CHAQUE site d'usage (générique
   implicite, monomorphisée par site — la machinerie d'inline des defs, qui existe).
4. **HOFs utilisateur sans annotation** : `def applyTwice(f, x) = f(f(x))` — `Param` reste
   `Ident ("=" literal)?` ; l'inline par site instancie. L'appel data-sélectionné
   `(if c then g else h)(x)` pousse l'appel dans les branches (v2 Tier 1).
5. **Capture / pare-feu / I7 / totalité** : §3.2.3 verbatim ; le graphe des réf-de-def
   rejoint `[ErrTotalRec]` (jamais de récursion par valeurs-fonctions — « pas
   d'interpréteur in-app », v2). Rien de neuf à prouver : l'effacement précède le DAG.

## 3. La bibliothèque de combinateurs (les « lambdas auto-explicatives »)

Généralisation d'un patron MAISON : les tables nomment déjà leurs réducteurs
(`AGG_REDUCERS` : sum/mean/lowest/highest/first/last/count/stdev…). Un seul vocabulaire
(§10.1) — le même nom vaut partout. Tous = des defs de stdlib (palier 1, zéro mécanisme
par combinateur). Catalogue proposé (namespaces maison, cf. Q-B) :

```text
order.asc / order.desc          : (κ, κ) → dir        — κ [CmpOrd] ; up/flat/down NATIF (cf. Q-C)
order.by(p) / order.byDesc(p)   : projection → comparateur     (p : (κ) → κ')
order.then(c1, c2)              : départage en chaîne (thenComparing)
order.reverse(c)                : inversion (reversed)
pred.above(k) / below(k) / between(a,b) / outside(a,b) : (num) → signal
pred.isNa / pred.not(p) / pred.all(p, q) / pred.any(p, q)
agg.sum / agg.mean / agg.lowest / agg.highest / agg.first / agg.last / agg.count / agg.stdev
                                 — LIFT des réducteurs de table existants en valeurs-fn,
                                   utilisables dans fold/reduce/verbes de table à l'identique
fn.id / fn.const(k) / fn.compose(f, g) / fn.pipe(f, g)
```

Sucre de projection : étendre le placeholder mono-arg existant (`map(_ + 1)`) à l'accès
membre — `_.close` — pour `order.by(_.close)` (cf. Q-D). Exemple cible :

```text
top = vec.topK(bars, 5, order.byDesc(_.volume))
sorted = vec.sortBy(xs, order.then(order.by(_.sym), order.byDesc(_.close)))
alerts = vec.where(closes, pred.all(pred.above(sma20), pred.below(upper)))
total = fold(volumes, agg.sum)
```

## 4. Paliers 2 et 3 (séquence v2, inchangée)

**Palier 2** — valeurs-fonctions SÉLECTIONNÉES au runtime (fn dans une charge de variant
ou un élément de vec indexé dynamiquement) : défonctionnalisation de Reynolds — chaque
littéral devient un variant taggé (tag + captures), chaque apply un `match`. Le substrat
est FRAIS : le moteur d'utilité, les motifs profonds et le témoin (campagne
syntax-refinements, close 2026-07-26) sont exactement la machinerie sur laquelle le
dispatch défonctionnalisé compile et se vérifie exhaustif. **Palier 3** — persistance
Model/journal (le jeu de tags entre dans la surface de compatibilité du journal,
grows-only).

## 5. Ce que ça touche (palier 1)

Treillis (+1 sorte non-donnée `fn`) · inférence (⇐-fonction : réf-de-def, lambda liable,
HOF-param ; refus nommés aux positions données) · lowering (l'inline existant + push-into-
branches) · stdlib (le catalogue = des defs) · grammaire : **zéro obligatoire** (`_.champ`
= la seule option, Q-D) · docs/lois/mutants par la discipline de la maison (2-streak,
batterie si le fragment plat bouge — il ne bouge pas : tout est additif).

## 6. STATUÉS owner (2026-07-26)

**Q-A** palier 1 seul, puis 2 · **Q-B** namespaces maison (`order.*`/`pred.*`/`agg.*`/`fn.*`)
· **Q-C** comparateur `(κ,κ)→dir` (up/flat/down natif) · **Q-D** placeholder étendu
(`_.champ`) · **Q-E** records de config à champs-fn AU PALIER 1 (statiques, jamais
matérialisés).

## 7. LES LIMITES — ce que la TOTALITÉ impose (et pourquoi chacune est la bonne)

1. **Jamais de récursion PAR valeur-fonction** — l'extension d'`[ErrTotalRec]` : pendant la
   monomorphisation, un def en cours d'instanciation ne peut pas se recevoir lui-même
   (directement ou transitivement) en argument-fonction. Refuse `omega = (x) -> x(x)` /
   `omega(omega)`, le Y-combinator, et toute récursion déguisée par valeurs — occurs-check
   sur la PILE d'instanciation, témoin nommé dans le message. (v2 : « des fonctions
   première classe, pas la récursion mutuelle par valeurs » — l'interpréteur in-app
   appartient au tier fuel différé.)
2. **Une valeur-fonction n'est JAMAIS une donnée (palier 1)** — elle ne synthétise pas :
   il lui faut un site qui ATTEND une fonction (⇐-fn). Refusés, avec remèdes nommés :
   `plot f`, `f + 1`, `f == g` (l'égalité de fonctions n'a pas de sens — `[CmpEq]`),
   fn dans un élément de `vec`, une charge de `variant`, l'état `Model`, un journal.
   `if c then g else h` EST admis (les deux branches sont statiquement connues — l'appel
   se pousse dans les branches) : la SÉLECTION peut être runtime, les FONCTIONS jamais.
3. **Le record à champ-fn est ENTIER statique** — projections et destructurations libres,
   passage aux defs/APIs libre, `if` de configs entières admis (les projections se
   poussent) ; mais jamais de matérialisation en cellules : pas de vec-de-configs indexé
   runtime, pas d'état, pas de sink. Règle UNE et nette : ≥ 1 champ-fn ⇒ record statique.
4. **Le coût est PAR-SITE, jamais par-appel** — la monomorphisation duplique le corps par
   site d'usage (et `(if c then g else h)(x)` double le sien) : le budget statique existant
   (`maxNodes` §3.2.7, compté POST-expansion) borne tout — un script combinateur-lourd
   frappe `[ErrTotal]` PLUS TÔT, jamais un runtime plus lent. Garde défensive : plafond de
   profondeur d'instanciation (classe `diagnoseDeepNesting`).
5. **La capture reste §3.2.3 verbatim** — le pare-feu TRAVERSE (une fn d'ANALYSE capturant
   `hover`/`live` ⇒ `[ErrFirewall]` au nœud de lecture), par-valeur ≡ par-référence
   (immuable), I7 sans épinglage neuf. Une réf-de-def ne capture rien.
6. **Un paramètre-fonction s'unifie par instanciation** — `def h(f) = f(1) + f("a", 2)` ne
   passe que si UN argument concret satisfait les deux sites (jamais le cas d'arités
   mixtes) : le refus tombe au site fautif de l'instanciation, nommé.

Ce que le palier 2 lèvera (et SEULEMENT lui) : fn dans les charges de variant / éléments
de vec / sélection au-delà des chaînes if-match — par closure-variants de Reynolds +
dispatch `match` (exhaustif par le moteur d'utilité). Le palier 3 : Model/journal.

## 8. DÉCOUPAGE — 5 tranches, ~14 sous-volets (2-streak chacun)

| Tranche | Contenu | Sous-volets | Complexité |
|---|---|---|---|
| **P1-a** le noyau sémantique | sorte `fn` non-donnée (a.1) · ⇐-fn : réf-de-def nue, lambda liable ≡ def local, params-HOF (a.2) · monomorphisation + push-into-branches + **occurs-check [ErrTotalRec]** (a.3) · budget/plafond (a.4) | 4 | **MOYEN** — le seul dur ; l'inline des defs existe, le neuf = l'occurs-check et les refus nommés |
| **P1-b** placeholder `_.champ` | `_.close` parse déjà (Member sur Ident `_`) — étendre le DESUGAR mono-arg existant aux chaînes de membres (b.1) + lois (b.2) | 2 | **FAIBLE** |
| **P1-c** le catalogue | `order.*`/`pred.*`/`fn.*` en defs de stdlib (c.1) · `agg.*` = lift des réducteurs de table, UN vocabulaire — les verbes de table gardent les noms nus (compat), fold/reduce prennent les valeurs-fn (c.2) · contrat `dir` câblé dans sortBy/topK — vérifier si sortBy est clé-basé aujourd'hui, ajouter la forme comparateur (c.3) | 3 | **MOYEN-FAIBLE** — bibliothèque + plomberie ; c.3 est le seul vrai code |
| **P1-d** records de config | marquage statique-entier (d.1) · refus de matérialisation nommés + push des projections sous if (d.2) | 2 | **MOYEN-FAIBLE→MOYEN** — la discipline d'étage touche le lowering des records |
| **P1-e** sceau | EBNF/docs 3 arbres + book (e.1) · mutants cluster `FN-*` (occurs-off, data-position-accept, dir-contrat, desugar-`_.champ`, static-record-materialize…) (e.2) · HANDOFF+mémoire (e.3) | 3 | **FAIBLE** — la discipline |

Ordre : a → (b∥c) → d → e. Poids d'ensemble ≈ la tranche F α+β de syntax-refinements. Le
fragment plat de match ne bouge pas ⇒ AUCUNE cérémonie de batterie attendue.

## 9. AS-BUILT (journal de campagne — fait foi avec le code)

### P1-a — noyau sémantique (commit `abc987ce9`)

**Architecture livrée** (contrat détaillé : scratchpad P1a-design.md de la session, décisions
D-A1..D-A9) :

- **Sorte `fn`** (kinds.ts) : classe des sorts CONSOMMÉS — `join(fn, κ) = ⊤ TOUJOURS, même
  fn ⊔ fn` (AVANT kindEq ; un `f ?? g` fabriquerait sinon une sorte fn SANS valeur statique).
  cmpEq → ⊤ (ligne ui/clock). INVARIANT I1 : `kind fn ⟺ Synth.fn présent` — producteurs
  FERMÉS (Arrow-synth, réf-de-def par synthFnCapable, sel d'if-fonction, ride de corps).
- **Infer** : `FnVal = def | lam | sel` ride le Synth. Capture = `Env.snapshot()` à la
  CRÉATION (lexicalité stricte — « le dernier bind gagne » du Bind rend le snapshot
  obligatoire ; FN-D1/D2/D3 le prouvent). `peeksFn` = peek structurel PUR (zéro diagnostic,
  zéro budget) qui ROUTE les positions HO — l'ambiguïté centrale `map(v, myDef(2))`
  (corps-placeholder constant, légal) vs `map(v, above(70))` (combinateur) est indécidable
  sans lui, et un faux-positif ferait un ErrUnbound parasite sur les corps-`_`.
  `applyFn`/`invokeDef` (userCall refactoré byte-compat, mêmes messages D14).
  `sel` porte sa condition VÉRIFIÉE à la création ; l'apply DISTRIBUE (joinBranches + ride
  live). Positions fn-capables FERMÉES : RHS de Bind/Let/BlockExpr, branches d'if, args de
  def (params-HOF), lambdaArg post-peek, callee (Ident-liaison, expression, curry).
- **Dag** : `fnEnv` = généralisation EXACTE du patron `strEnv` (T9) — hors-dataflow, portée
  save/restore, traverse les defs, TRIPLE dernier-bind-gagne (fn/chaîne/donnée s'effacent
  mutuellement dans TOUTES les branches de Bind/Let/BlockExpr, masquages scopés compris).
  `isFnExpr`/`dagPeekTarget` = miroir exact du peek. `sel` abaisse sa cond À LA CRÉATION
  (capture-correcte par construction) ; l'apply émet `select` (op existant — **ZÉRO moteur
  touché, l'effacement est total** ; FN-F2 : apply ≡ inline manuel à l'octet).
  `applyDagResolved` tri-typé `{nœud | chaîne | fn}` (le miroir du triage de def-inline) ;
  `inlineDefCall` extrait verbatim (partagé call()/callee-fn). **Les 21 sites `lambdaOf`
  migrés vers UN apply** (`{apply(bound, at)}`) — la discipline de capture vit à UN endroit ;
  une migration partielle eût été la classe F1/F2 (accept/unsup) garantie.
- **Occurs-check §7.1** : `defStack` existant (moitié defs HÉRITÉE gratis) + `lamStack` neuf
  (identité = l'objet corps). Refuse omega, Y, `s(s)`, mutuel-par-valeurs — témoin nommé.
  Plafond `FN_LAM_DEPTH_MAX = 32` (limits.ts) **nouveau-chemin-seulement** : lamStack seul —
  un plafond combiné rejetterait des chaînes de defs légales (FN-C7 : 40 defs chaînés OK).
- **measPath (D-A7)** : une lambda LIABLE pousse son SITE d'apply (l'objet AST MÊME aux deux
  étages — Arg aux positions HO, CallExpr au callee) ⇒ clés de fold A14 distinctes par
  apply (FN-D6 : km/cm sans collision) ; une lambda INLINE ne pousse RIEN (byte-compat des
  clés existantes). Le mode-valeur (combinateur) pousse aussi (invokeFnBodyAsVal — un
  `let k = sma(…)` dans un corps de combinateur clé ses folds sous le bon segment).
- **Refus nommés §7.2** : plot · arith/Neg/Not · ==/</cross [CmpEq] · élément de vec
  (« palier 2 ») · charge de variant (leq nomme fn) · seed scan/stateful · scrutinee de
  match · pub/package sur bind-fn · « lié à une DONNÉE — pas appelable » (+ anti-cascade :
  un callee empoisonné se TAIT). Ceintures dag-forcé nommées partout (jamais un crash ni un
  abaissement silencieux) ; **les failedBinds se réalisent AU SITE D'APPEL aussi** (appeler
  est consommer — sinon la cause primaire d'un bind-fn échoué était avalée).

**Statués d'implémentation** (gravés ici, dans l'esprit des rulings §6) :
1. **Réf-de-def nue ADMISE aux positions fn-capables** (bind compris — `myCmp = band`) ; la
   protection historique « il manque ses arguments » SURVIT intégralement pour les BUILTINS
   (non-defs : `x = log` refuse comme avant, FN-B10) et à TOUTE position donnée.
2. **Builtins/kernels ne sont JAMAIS des valeurs-fn en v1** (pas de corps flux) — le
   catalogue (c) les enveloppe en defs là où c'est voulu.
3. **Défaut de paramètre = literal SEULEMENT** (grammaire `Param { Ident ("=" literal)? }`
   inchangée — un défaut-lambda ne parse pas ; la position se sert par argument, FN-I3).
4. **Une liaison-fn locale GAGNE sur un def homonyme au callee** (résolution la plus interne,
   miroir de l'ordre Ident-synth) ; les noms UNSHADOWABLE (formes D2 + nz/toUnit/series) ne
   sont NI appelables ni référençables comme fn (leur sémantique de forme est intouchable).
5. **Étiquettes** : lambda ≡ def local (résolution D14 byte-près) ; if-fonction = positionnel
   (les branches peuvent différer de paramètres) ; callee-EXPRESSION = positionnel (gate D16).
6. **UFCS d'une liaison-fn : hors v1** (le fallthrough Member refuse nommé).
7. ~~Curry inline anonyme à ≥ 2 étages : fail-closed consigné~~ — **LEVÉ au R3** (la borne
   était un artefact du peek, et R3 a prouvé qu'elle était en plus MAL décrite — le curry
   nommé divergeait aussi) : depuis l'architecture de SONDE, le curry passe à TOUT étage,
   nommé comme anonyme (lois FN-R3-F5).

**Preuves** : fns.test.mjs 59 lois (acceptation×runtime au différentiel I7 embarqué — le sel
FLIPPE par barre ; refus nommés ~20 cellules + balayage anti-acceptation-silencieuse ;
occurs/plafond/budget ; capture/pare-feu/sv/live/meas ; CSE réf ≡ lambda ≡ placeholder ≡
liée et apply ≡ inline à l'octet ; précédence ; dag-forcé). Corpus 39 + goldens ast/diag/
tree. Union : test:flux 3095/0 · npm run check 15088/0 (ancres de mutants comprises) ·
mutation changed-set vs tronc (voir sceau).

#### Round R1 (Opus, adversarial — 6 findings, TOUS payés ; ~130 sondes exécutées)

- **F-1 HIGH (classe F1/F2)** — `BlockExpr` absent du peek des deux étages et du mode-valeur
  du dag : `f = { g = (x) -> x*2; g }` typait puis unsuppait. PAYÉ : cas `BlockExpr` dans
  peeksFn/isFnExpr (portée séquentielle des binds), `scopedBlockFn` (mode-valeur, triage
  scopé 3-rails), destructure-donnée dans `scopedLetFn`. 5 repros → lois FN-R1-F1.
- **F-2 HIGH (octets FAUX)** — un PARAMÈTRE ne masquait pas l'homonyme de sa CAPTURE au dag
  (`pick = (scale) -> …` avec `scale` fn externe : [200,800] au lieu de [2,2] — I7 vert sur
  la mauvaise valeur, le pire mode). PAYÉ : masquage par-param sur LES TROIS rails dans
  applyDagResolved (overlay-on-collision) et invokeFnBodyAsVal (bound-set) — ferme AUSSI le
  trou strEnv PRÉ-EXISTANT des lambdas INLINE (`(k) -> series(k)…` sous `k = "BTC"` lisait
  la clé externe pendant que l'infer refusait). Lois FN-R1-F2 (a/b/c + rail chaîne + préex).
- **F-3 HIGH (perf)** — peek sans mémo ni budget : chaîne de defs DOUBLANTS ⇒ 2ⁿ (mesuré
  90 s d'inférence à n=28, ×1670). PAYÉ : mémo (nœud × signature de portée, remis par
  entrée) + `FN_PEEK_STEPS_MAX = 4096` (limits.ts, ceinture sous-approx-sûre, compteur
  déterministe jamais wall-clock — doctrine Q2). n=28 : 90 399 → 287 ms. Loi FN-R1-F3.
- **F-4 MED (I1 violé)** — un record-littéral à champ-fn fabriquait `kind fn` SANS valeur.
  PAYÉ : refus NOMMÉ au littéral (« records de config = tranche d »), champ droppé (patron
  pend). Loi FN-R1-F4.
- **F-5 MED (ceintures)** — le dag abaissait silencieusement 2 refus d'infer : étiquettes
  sur callee-EXPRESSION (l'interception précédait la ceinture D16) et `pub`-fn. PAYÉ :
  ceinture étiquette au callee-expression + ceinture pub au Bind (failedBinds). Loi FN-R1-F5.
- **F-6 LOW (messages)** — « rejeté à l'inférence » sur des programmes infer-CLEAN (mort par
  transitivité F-1/F-2/F-4) ; cascade du pub-fn. PAYÉ : le nom pub-refusé reste LIÉ-empoisonné
  (1 diagnostic). Loi FN-R1-F6.

Consigné neuf (R1) : le flake éditeur `M1 indentation` (flux-language.test.mjs:144) est
PRÉ-EXISTANT et intermittent (3/3 vert en isolation) — classe e2e:187, hors tranche.

#### Round R2 (Opus, adversarial — 7 findings, TOUS payés ; ~62 sondes, dont 2 RÉGRESSIONS R1)

- **F-1 HIGH (régression R1)** — le mémo de peek était DOUBLEMENT faux : clé = nœud d'APPEL
  (zéro partage entre 11 sites du même helper) SANS l'env (collision entre deux captures du
  MÊME corps : `A = mk(retFn)` / `B = mk(retNum)` partageaient l'entrée — l'ORDRE de deux
  binds indépendants changeait le verdict, infer-clean/dag-unsup). PAYÉ : clé re-fondée
  **(CORPS-CIBLE × portée-du-corps × identité des envs)** — les corps de def, CLOS (ids 0),
  se partagent GLOBALEMENT entre sites ; identités par WeakMap. `stack` reste hors clé
  (coupe de cycle ⇒ sous-approx sûre, aucun observable — constat R2 gravé). Loi FN-R2-F1
  (ordre-indépendance, let/bloc/HO).
- **F-2 HIGH (régression R1)** — le budget plat 4096 avait un PRÉCIPICE à la taille du
  programme : un bloc de 4095 binds triviaux — légal — divergeait accept(infer)/unsup(dag)
  (l'infer ne peeke pas aux binds ; le dag oui). PAYÉ : `FN_PEEK_STEPS_MAX = MAX_NODES × 64`
  — LA MÊME borne que le garde d'AST : une passe mémo-linéaire d'un programme légal ne peut
  PAS tripper (pas ≤ nœuds ≤ garde) ; seul l'empilement polynomial adversarial trippe →
  classe fail-closed consignée, et l'infer NOMME le trip au funnel HO (ErrTotal). Loi
  FN-R2-F2 (K=14×200-lets + bloc 4200).
- **F-3 HIGH (pré-existant, raté par R1)** — le peek du dag lisait `this.strEnv` du SITE :
  un homonyme-chaîne de l'appelant voilait un def d'un corps CLOS (infer-accepte/dag-unsup).
  PAYÉ : le rail CHAÎNE `strE` CIRCULE comme env/fnE (clos ⇒ null, capture de lam ⇒ la
  sienne) — l'infer était immunisé (un seul Env). Loi FN-R2-F3.
- **F-4 MED** — les QUEUES (corps de def/lam, `let … in`, résultat de bloc) refusaient la
  réf-de-def nue à l'infer pendant que le mode-valeur du dag l'ABAISSAIT silencieusement
  (et R1 avait élargi la surface aux blocs). STATUÉ ici par le statué #1 : les queues sont
  fn-capables — `def alias(a) = dbl` est l'idiome combinateur légitime ; 4 sites passent à
  synthFnCapable. Loi FN-R2-F4 (5 formes).
- **F-5 MED** — le plafond FN_LAM_DEPTH_MAX manquait au MODE-VALEUR (rail combinateur) :
  un refus [ErrTotal] d'infer s'abaissait silencieusement. PAYÉ : ceinture miroir dans
  invokeFnBodyAsVal. Loi FN-R2-F5 (n=40).
- **F-6 LOW** — ceintures lam : param répété/non-Ident JETÉS en silence par dagFnValueOf
  (l'arité abaissée changeait !) ; item-RANGE compté comme param par les extracteurs
  historiques (les deux étages, silencieux). PAYÉ : ceintures nommées à dagFnValueOf +
  gardes rangeTo aux DEUX extracteurs (l'arité refuse désormais, symétrique). Loi FN-R2-F6.
- **F-7 LOW** — messages : « refusée à l'inférence » retiré de la ceinture Ident-fn (un
  trip adversarial peut router un programme infer-clean) ; le gate D16 nomme « un
  callee-EXPRESSION » (fini le « ? ») ; le record à champ-fn refusé est EMPOISONNÉ (la
  projection ne cascade plus) ; `[f, f]` = UN diagnostic (drapeau dédié — un pend antérieur
  ne tait pas la cause fn). Loi FN-R2-F7.

#### Round R3 (Opus, adversarial — 5 findings, TOUS payés ; ~406 sondes) — et le VERDICT D'ARCHITECTURE

R3 a prouvé que F-1/F-5 partageaient une racine STRUCTURELLE avec les findings peek de
R1/R2 : le dag routait TOUTES ses décisions fn par un PEEK boolean (approximatif par
nature — cible-param invisible, callee-Call invisible) pendant que l'infer routait par
ÉVALUATION (exacte). Cinq findings sur trois rounds contre la même abstraction = le
verdict. **D-A2 est SUPERSÉDÉ : le peek est REMPLACÉ par la SONDE D'ÉVALUATION** —
`dagFnProbe` = filtre de FORME (`fnShapeCapable`, zéro surcoût sur les binaires/littéraux)
+ gate `_` (`mentionsUnderscore` — un corps-placeholder appartient au wrap T8) + le
protocole TROIS-ÉTATS de `dagFnValueOf` : DagFnVal (fonction, émissions conservées) ·
'data' (pas une fonction, ZÉRO émission — la voie données parle ; les nœuds créés en
route sont CSE-identiques, byte-sûr) · null (fn-formée CASSÉE — émissions conservées,
jamais de voie données ni de double-diagnostic). L'infer sonde au funnel HO par
`synthFnCapable` + restauration de diagnostics (marque/troncature sur donnée-propre).
Les DEUX étages routent désormais par LA MÊME évaluation : l'exactitude est structurelle.
Supprimés : peeksFn/isFnExpr, mémos, `FN_PEEK_STEPS_MAX` (le budget d'expansion §3.2.7
reste l'unique borne — celle qui a toujours gouverné l'évaluation).

- **F-1 HIGH** — `def partial(f, k) = f(k)` : cible-param invisible au peek ⇒ infer-clean/
  dag-unsup sur 6 positions. MORT par la sonde. Loi FN-R3-F1.
- **F-2 HIGH** — `(if c then mkA else mkB)(1)` : l'infer joignait (fn ⊔ fn = ⊤) ce que le
  dag abaissait déjà juste. PAYÉ : applyFn(sel) RECONSTRUIT le sel quand les deux applies
  rendent fn (miroir exact d'applyDagFnToVal). Loi FN-R3-F2.
- **F-3 MED** — `(dbl)(close)` : les 2 queues de callee d'infer passaient par synthExpr —
  synthFnCapable (statué #1). Loi FN-R3-F3.
- **F-4 HIGH** — l'occurs par identité de CORPS refusait `compose(compose(a,b),c)` (deux
  fermetures du MÊME Arrow) — l'idiome du catalogue §3, prouvé fini au témoin dédoublé.
  PAYÉ : identité de FERMETURE (`key` frais par évaluation d'Arrow, les deux étages) ;
  omega/Y/selfApp toujours attrapés (l'auto-application re-rencontre la MÊME fermeture) ;
  la terminaison absolue reste FN_LAM_DEPTH_MAX + budget. Loi FN-R3-F4 (then2 à 3 étages).
- **F-5 MED** — le consigné #7 était MAL BORNÉ (le curry NOMMÉ à 2 étages divergeait
  aussi). Par la sonde, le consigné est **LEVÉ EN ENTIER** : le curry passe à TOUT étage,
  nommé comme anonyme (`((a)->(b)->(c)->a*b*c)(2)(3)(close)` = [12,48]). Loi FN-R3-F5.

Constats R3 gravés sans finding : le mémo/stack hors-clé était sain (pureté par-entrée) —
académique depuis la suppression ; le dag n'a AUCUN budget d'expansion propre en dag-forcé
(2,7 s à n=21 doublant, chemin défense-en-profondeur seulement — consigné) ; masquage F-2
12 sondes, D-A7 byte-tenu, 21 sites HO 0-asymétrie, refus §7.2 à travers les queues intacts.

#### Round R4 (Opus, adversarial — 4 findings, TOUS payés ; ~2 900 programmes compilés)

R4 a d'abord CONFIRMÉ le refactor R3 : 108/108 cellules forme×position et 96/96
forme×verbe-HO aux octets exacts, corpus 39 fichiers BYTE-IDENTIQUE pre↔post-R3, la
classe « peek approximatif » est morte. Les 4 findings visent le gate `_` NEUF et l'état
de sonde :

- **F-1 HIGH (régression R3)** — le gate `_` était posé aux 8 sites de sonde du dag mais
  au seul funnel HO de l'infer ⇒ toute fn mentionnant `_` divergeait hors-HO. Racine
  VRAIE : sous un wrap T8 englobant, `_` est LIÉ (paramètre) — une fn le capturant
  (`vec.map(w, useF((y) -> y + _, 1))`) est légitime. PAYÉ : le gate ne vaut que si `_`
  est NON-LIÉ dans l'env (les deux étages — dag : env/fnEnv/strEnv ; infer : lookup).
  Lois FN-R4-F1 (4 formes, valeurs PRE-R3 restaurées).
- **F-2 HIGH (régression R3)** — `mentionsUnderscore` était aveugle à la PORTÉE :
  `(_) -> _ * 2` (lambda EXPLICITE à paramètre nommé `_`) routait wrap/data. PAYÉ : la
  marche est consciente des lambdas (un Arrow liant `_` couvre son sous-arbre ; le lhs
  n'est jamais une mention). Résidu consigné : un `_` re-lié par un let/bloc INTERNE
  compte encore libre (binder = string de pat — rare, et le gate env-conscient re-filtre).
  Lois FN-R4-F2 (4 positions).
- **F-3 MED (pré-existant, raté R1-R3)** — le CORPS d'une position HO rendant une fn
  passait CLEAN à l'infer pour where/findIndex/update/sortBy (résultat joint à rien) —
  divergence avec l'unsup dag. PAYÉ : `hoBodyResult` aux TROIS sorties du funnel
  (apply/wrap/inline) — refus nommé « le corps rend une FONCTION — une clé/un prédicat
  est une DONNÉE ». Loi FN-R4-F3.
- **F-4 MED (état de sonde)** — la sonde jetée restaurait les diagnostics mais PAS
  `expansionBudget` : `map(w, d16(close))` mourait ErrTotal à n=16 pendant que
  `t = d16(close); map(w, t)` passait — la borne § 3.2.7 mesurait la SYNTAXE. PAYÉ :
  save/restore du budget sur le chemin donnée-propre-jetée. Loi FN-R4-F4 (A ≡ C).

Constats R4 gravés : le commentaire « byte-sûr par hash-consing » de la sonde était
inexact — c'est la DCE (sweepDag) qui balaie les doublons non-hash-consés (input/scan)
d'une sonde jetée ; re-libellé, prouvé par différentiel. La récursion par RECRÉATION de
fermetures TERMINE toujours (chronométrée n=8..16 — le témoin defs-purs est PLUS LENT :
la perf est pré-existante, classe « dag sans budget propre » consignée R3).

#### Round R5 (Opus, adversarial TRANSVERSAL — 5 findings, TOUS payés ; ~445 sondes + 2 800 programmes)

- **F-1 HIGH** — le sel-apply émettait un `select` scalaire BRUT, sans AUCUNE des ceintures
  du if-donnée : un résultat DÉCIMAL forgeait le dag (« nœud dec » — colonne perdue à
  l'interp, wasm rouge : le pire mode), un résultat RECORD/VEC faisait accept/unsup
  pendant que le jumeau données passait par selectBundles. PAYÉ : `selectApplied` = le
  MIROIR EXACT du if-donnée (fold de cond const avec marqueurs/naLike — sans probeArm,
  les deux branches sont déjà des nœuds —, ceinture décimale A11 nommée, selectBundles
  champ-par-champ, gate cond-bundle [ColLift] à la CRÉATION du sel). Lois FN-R5-F1
  (record [4,8] ≡ jumeau, vec, HO, décimal unsup-miroir, fold const).
- **F-2 HIGH** — le slot `p:'any'` n'avait pas de ceinture fn : le « filet générique »
  (join → ⊤) ne se déclenche jamais sur un slot qui ne joint RIEN — `str(f)`, `fmt.num(f)`,
  `is_na(f)`, `vec.push(v, f)` passaient MUETS (ou accept/unsup). La loi FN-B11 avait
  balayé 11 cellules en évitant systématiquement la seule classe sans ceinture. PAYÉ :
  gate fn au slot 'any' (la MÊME classe et le même remède que la ceinture pending R77-Z2
  qui y vivait déjà). Loi FN-R5-F2.
- **F-3 MED** — `hasLive` (le badge non-replayable #8.4) fuyait d'une sonde JETÉE : un
  `live()` dans une branche MORTE const-foldée marquait le programme entier (dags
  byte-identiques, badge opposé — la DCE balaie les nœuds, pas les tables annexes).
  PAYÉ : save/restore de hasLive sur le chemin 'data' de dagFnProbe. Loi FN-R5-F3.
- **F-4 MED** — I1 rompu au « @ » : [At] est kind-preserving — il recopiait `kind fn` en
  PERDANT la valeur (« z est lié à une DONNÉE (fn) », auto-contradictoire ; `f@"1d"`
  passait sans diagnostic alors que D-A8 promet `@` nommé). Audit des 6 producteurs
  kind-preserving : Clock était le SEUL trou. PAYÉ : refus nommé au receveur fn. Loi FN-R5-F4.
- **F-5 LOW** — le message d'agg (« attend une lambda MONO-PARAMÈTRE ») était une
  contre-vérité sur une liaison qui EST une lambda mono-paramètre. La contrainte réelle :
  la forme est lue à l'AST (les sorties structurent les colonnes). PAYÉ : re-libellé aux
  deux étages (« lambda ÉCRITE SUR PLACE … liaison/réf : fns c.3 ») ; le support réel de
  la liaison à l'agg est CONSIGNÉ à la tranche c.3 (avec rowKey/sortBy/topK table).

Constats R5 gravés sans finding : fns × @clock/containers/table (94 cellules)/variant/
match/knobs/units/canvas/sinks/Interp — symétriques ; hoBodyResult 3-sorties zéro
faux-positif ; état de sonde étanche (hors hasLive) ; éditeur (cone/completions) zéro
crash ; terminaison — le budget §3.2.7 coupe la bombe de sels à n=18, zone acceptée
< 100 ms. La permissivité du bloc-props de mark (accepte size: fn MAIS AUSSI size: "abc")
est PRÉ-EXISTANTE (hors tranche, consignée).

#### Round R6 (Opus, adversarial — 4 findings, TOUS payés ; ~300 sondes/330 programmes)

- **F-1 MED (régression R5)** — la branche MORTE d'un sel const-foldé était ABAISSÉE (le
  if-donnée n'abaisse que le bras pris) : fuite hasLive par le FOLD (la classe R5 F-3, non
  couverte là) et un unsup de CODE MORT tuait un programme dont le jumeau données compile.
  PAYÉ : le fold const se décide AVANT d'abaisser — bras pris seul, l'autre en SONDE
  (`probeApplied` = le jumeau de probeArm : diagnostics + unsups + hasLive restaurés) ;
  cond-na : les deux bras en sonde, naLike (miroir R13 F1). Loi FN-R6-F1.
- **F-2 HIGH (VALEURS FAUSSES sous @clock)** — la cond d'un sel était échantillonnée à la
  CRÉATION (clockCtx du bind, souvent null) : sous `@"1d"`, la cond se lisait à la TF du
  chart pendant que les opérandes étaient au bucket ([3,4,2,2] vs [4,4,2,2] au jumeau —
  silencieux, I7 vert des deux côtés sur la MAUVAISE valeur). Le contrôle décisif : une
  capture-NŒUD relue, elle, s'échantillonne à la lecture. PAYÉ : la cond se porte BRUTE
  dans le sel, l'échantillonnage arrive à l'ÉMISSION (`selectApplied`, contexte d'horloge
  du site d'apply). Loi FN-R6-F2 (6 barres, octets ≡ jumeau).
- **F-3 LOW (régression R5 F-5)** — le re-libellé agg couvrait UNE cause sur trois (une
  lambda sur-place d'arité 2 recevait le message « liaison/réf c.3 »). PAYÉ : trois causes,
  trois messages exacts (MONO-PARAMÈTRE / ÉCRITE-SUR-PLACE-c.3 via fnShapeCapable / pas
  une lambda) aux deux étages. Loi FN-R6-F3.
- **F-4 HIGH (classe F1/F2)** — `live(f)` : le spread `{ ...r, live: true }` PRÉSERVAIT
  `.fn` — l'infer fabriquait une « valeur-fonction live » (contraire au statué #2) que le
  dag refuse. Le dernier trou de la famille kind-preserving (audit : @/With/Index/Delay/
  destructure gatés — live était l'unique `{...r}` non-poison laissant passer .fn).
  PAYÉ : refus nommé « live() tague une SÉRIE en formation — appliquer d'abord :
  live(f(…)) », jumeau exact du refus @. Loi FN-R6-F4.

Constats R6 gravés sans finding : selectApplied ≡ case-If sur cond-na/marqueurs/records/
containers (20 jumeaux byte-symétriques) ; ceinture any-slot NI sur- NI sous-large (tous
les ParamSpec refusent « reçu fn » ; le slot lambda pré-trié) ; chaîne PACK complète sur
6 programmes fns (build→open→verify→run ≡ interp bit-à-bit, mergeDags 8 scripts CSE
inter-scripts intacte) ; 25 formes × jumeau inline byte-identiques ; état de sonde étanche
hors hasLive-payé ; éditeur 0 crash ; terminaison — tout infer-clean < 200 ms, le seul
> 5 s est dag-forcé PRÉ-EXISTANT (mesuré identique sur l'arbre pré-P1-a).

#### Round R7 (Opus, adversarial — 5 findings, TOUS payés ; ~1 180 programmes, I7 zéro-rouge)

- **F-1 MED** — le badge live a DEUX canaux : R6 F-1 avait payé `hasLive` (dag), pas
  `sink.live` (l'ANN d'infer — sinkLive lit Synth.live, et l'infer ne fold pas les conds).
  PAYÉ aux deux canaux : (i) applyFn(sel) ET le if-donnée d'infer — à cond de cv CONNU,
  le live ne ride que de la branche PRISE (le type et les diagnostics du code mort
  restent) ; cond-na-foldée : seul le live de la cond ; (ii) probeArm (if-donnée du dag)
  restaure hasLive — la ligne que R6 avait ajoutée à probeApplied. RÉSIDU CONSIGNÉ : à
  cond na NON-cv-foldée à l'infer (`k = na ; k > 0`), le canal ANN sur-conserve — mais
  désormais SYMÉTRIQUE fn ≡ jumeau donnée (le cœur du finding), fail-closed #8 (sur-taguer
  bénin). Loi FN-R7-F1 (les deux canaux, 4 formes + témoin vivant + symétrie na).
- **F-2 HIGH (classe F1/F2)** — `nz(f)` 1-arg : `return { ...a0 }` préservait `.fn` — LE
  dernier producteur kind-preserving (hors BUILTINS, raté par les audits R5 F-4 et R6 F-4
  qui balayaient callBuiltin). PAYÉ : refus nommé « nz coalesce une SÉRIE — appliquer
  d'abord : nz(f(…)) », 1-arg ET 2-args. Loi FN-R7-F2.
- **F-3 LOW** — le 3ᵉ extracteur de lambda (aggBody, partagé agg/windowJoin) n'avait pas
  la garde rangeTo de R2 F-6 : `(g..h) ->` compilait comme `(g) ->` en silence. PAYÉ aux
  deux étages. Loi FN-R7-F3.
- **F-4 LOW** — aggBody lisait `a.value` BRUT : la lambda sur-place PARENTHÉSÉE recevait
  le message « écris-la sur place » (4ᵉ cause). PAYÉ : deparen aux deux étages (cohérent
  fnShapeCapable). Loi FN-R7-F4.
- **F-5 LOW (I1)** — les liaisons de PARAMÈTRES HO reconstruisaient le Synth du KIND seul :
  un param lié à une source FN perdait `.fn` (« lié à une DONNÉE (fn) », l'auto-
  contradiction R5 F-4). PAYÉ : les 3 sites de lambdaArg héritent `.fn` (b.el exclu — un
  élément n'est jamais fn) ; la VRAIE faute du programme parle désormais (ErrDim réel, ou
  hoBodyResult si le corps rend l'acc-fn). Loi FN-R7-F5.

Constats R7 gravés sans finding : probeApplied couverture complète (measPath/piles/rails
en try/finally, ré-entrance, profondeur) ; sel appliqué 2× sous @ ET hors @ à cond
PARTAGÉE — deux wrappers, valeurs justes, 10 paires zéro-asymétrie ; live() dans un corps
appliqué traverse le pare-feu ; 942 programmes de balayage — l'unique racine neuve était
nz ; treillis I1 total ; terminaison — budget coupe à n=18, tout infer-clean < 100 ms.

#### Round R8 (Opus, adversarial — 4 findings, TOUS payés ; ~6 100 programmes, oracle pré-P1-a `4377acc96` construit et consulté)

- **F-1 HIGH (classe F1 + badge)** — le bras MORT d'un if-fonction était CONSTRUIT en
  émissions réelles par `dagFnValueOf` (seul l'APPLY était sondé — le fold R6 F-1 arrivait
  TROP TARD) : un unsup A11 dans la construction du bras mort (arg de combinateur, bind de
  let/bloc, cond d'un sel imbriqué) tuait un programme dont le jumeau données compile
  (infer-clean/dag-unsup) ; un live() y badgeait hasLive. PAYÉ : le fold const se décide
  À LA CRÉATION aussi — miroir exact du if-donnée (expr case If) : bras pris RÉEL, bras
  mort en SONDE (`probeFnArm` = le jumeau de probeArm sur dagFnValueOf) ; bras mort cassé ⇒
  le fold prend le vif (expansion de marqueurs sautée, miroir « sonde échouée ») ; cond-na ⇒
  les deux bras en sonde (un cassé remplacé par le valide — l'apply ne sonde que des
  formes ; LES DEUX cassés : ré-évaluation réelle, unsup honnête — le jumeau données
  dégrade en cst(na), résiduel classe sonde-échouée R13, consigné) ; le MIXTE reste refusé
  sous fold (l'infer refuse indépendamment de cv). Loi FN-R8-F1 (A11-curry/bloc + jumeaux,
  badge 2 canaux then/else-mort, témoin VIVANT du bras pris, cond-na naLike, mixte forcé).
- **F-2 HIGH (I1 rompu ⇒ TypeError à l'infer ET à l'éditeur)** — fn à un slot DONNÉE 'any'
  (`vec.map(f, …)`) : la gate R5 F-2 refusait NOMMÉ mais ne POISONNAIT pas l'entrée de
  `vals` — le fallback el (source pas-un-vec) liait le param en kind fn SANS `.fn` ; un
  sel construit sur deux tels params portait `t/f = undefined` et applyFn déréférençait :
  `inferProgram` ET `analyze()` LEVAIENT (7/75 préfixes en frappe ; pré-P1-a rejetait
  proprement — régression 100 % P1-a ; 14 crashes + 42 messages auto-contradictoires sur
  912 programmes). PAYÉ : le refus any-fn POISONNE `vals[i]` (anti-cascade : la gate parle
  SEULE, les binds aval héritent le poison — « lié à une DONNÉE (fn) » disparaît). Loi
  FN-R8-F2 (12 formes × 9 verbes, 1-diagnostic, ceinture dag-forcé nommée).
- **F-3 HIGH (même crash, racine distincte — le 4e site)** — `deque.fold` reconstruisait
  les Synth de seed/acc du KIND seul (`[synth(seedA.kind), …]`) — `.fn` perdu (I1), le
  site de liaison HO HORS `lambdaArg` que l'audit R7 F-5 n'avait pas balayé (les frères
  Map/Set/tree/scanDown/window passent le Synth RÉEL). PAYÉ : `seedA`/`acc` circulent —
  la VRAIE faute parle (« le seed et le pas du fold ont des kinds inconciliables : fn ⊔
  quantity », la classe exacte des témoins Set.fold/tree.scanDown). Loi FN-R8-F3 (crash
  re-mort, classe-témoin, hoBodyResult intact, byte-compat du chemin donnée [2,10]).
- **F-4 MED (régression R2 F-6)** — un item-RANGE ACCOMPAGNÉ du bon compte
  (`(g..h, x) -> x`) était DROPPÉ en silence par les 2 extracteurs legacy (la garde R2 F-6
  ne refusait que par l'ARITÉ — un range accompagné ne la changeait pas ; pré-P1-a
  refusait par le compte). PAYÉ : l'item-range est refusé NOMMÉ (« identifiants nus »)
  aux deux étages, seul comme accompagné — FN-R2-F6 RENFORCÉE (le refus par arité devient
  explicite) ; le non-Ident nu et le doublon dernier-gagne restent droppés (pré-existants
  pré-P1-a, byte-compat T8, consignés — seule l'asymétrie avec le jumeau lié/parenthésé
  est neuve et assumée). Loi FN-R8-F4 (4 sites × 2 étages + jumeau lié).

Constats R8 gravés sans finding : canal ANN cv-aware 948 programmes 0-asymétrie (le
désaccord hasLive≠sinkLive est SYMÉTRIQUE fn ≡ jumeau, sens sur-conservateur — résidu R7
consigné) ; nz 64 cellules propres ; audit I1 des producteurs 1 308 programmes (BUILTIN_
SURFACE × NAMESPACE_MEMBER × positions) 0-accept/0-throw ; aggBody 15 cellules, 3 causes
cohérentes aux deux étages ; deparen manquant de lambdaOf/lambdaArg INOFFENSIF aux octets
(34 programmes, spans neutralisés) ; measPath 17 formes neuves justes ; capture/triple-rail
18 formes ; CSE 22 jumeaux équitables 0-écart de nœuds + 311 différentiels de valeurs
0-divergence ; occurs/curry/terminaison tout nommé ≤ 1,3 s ; refus §7.2 à travers queues/
branches/destructure 245 programmes ; PACK + I7 8 programmes ; corpus 39 : 38 fichiers
byte-identiques pré↔post-R3 (le 39e = fns, attendu). PRÉ-EXISTANTS consignés (tranchés à
l'oracle 4377acc96) : `stat.correl(close, 2, <non-nœud>)` crash dag AVEC jumeau données
IDENTIQUE (blâmé `fc9a14bfe8`, antérieur à P1-a — hors tranche) ; extracteurs legacy
non-Ident/doublon (compilaient pré-P1-a, cf. F-4).

#### Round R9 (Opus, adversarial — 3 findings, TOUS payés ; ~9 700 programmes, 2 616 de balayage de surface + 1 406 préfixes d'éditeur × 3 pipelines)

Les trois racines vivaient dans la moitié MODE-VALEUR (combinateur) et ses tables annexes
— la moitié nœud avait reçu R6 F-1/R8 F-1, la moitié valeur jamais.

- **F-1 HIGH (classe F1 — table annexe)** — `probeFnArm` restaurait diagnostics/unsups/
  hasLive mais PAS `formingGstar` (#8.3b : posée par node() quand un op à ÉTAT naît sous
  un `@ live(tf)` FORMANT, consommée par le handler @ APRÈS l'abaissement du receiver) :
  un kernel dans la CONSTRUCTION du bras mort (`mk(sma(close, 3))`) sondé pendant le
  fold-création faisait unsupper le handler @ après coup — un programme dont le jumeau
  données compile ([3,9,5,10,2,8]). PAYÉ : la sonde fn est factorisée en `probeFn<T>`
  générique (diagnostics + unsups + inProbe + hasLive + **formingGstar**) — servie par le
  fold-création ET le nouveau fold du 3e site. probeApplied/probeArm (site marqueur/apply)
  ont la même omission mais SYMÉTRIQUE fn ≡ jumeau (vérifié 4 cellules) — données
  intouchées, consigné. Loi FN-R9-F1 (repro + bind + jumeau + témoin bras-PRIS nommé
  2 côtés).
- **F-2 HIGH (VALEURS FAUSSES muettes)** — `applyDagFnToVal` (sel) ré-abaissait ses ARGS
  par bras : un nœud à IDENTITÉ CACHÉE (`input` — JAMAIS hash-consé, contrat du nœud)
  était DUPLIQUÉ (2 knobs au MÊME span pour UNE occurrence source, 2ⁿ en imbrication —
  256 knobs à n=8 ; les cellules de scan pareil) : bouger « le » knob ne mettait à jour
  qu'une branche sur deux, i7 vert, zéro diagnostic — et le doublon survivait à mergeDags.
  Le frère `applyFnCallSiteDag` documentait exactement l'interdit (« un sel n'abaisse
  jamais ses args deux fois »). PAYÉ : le callee-SEL triage ses args UNE fois (miroir du
  frère : belt étiquette « liaison positionnelle » — hier la feuille liait l'étiquette EN
  SILENCE en dag-forcé — puis distribution des vals tri-typés aux feuilles
  `applyDagLeafFromVals`, liaison positionnelle, DÉFAUTS restés per-leaf statué #3) ;
  l'infer synthétise déjà ses args une fois (miroir restauré). Loi FN-R9-F2 (1 knob sur
  4 formes dont sel-de-sel, valeurs ≡ jumeau, belt, défauts per-leaf [6,10]).
- **F-3 HIGH(a)/MED(b)** — le mode-VALEUR n'avait AUCUN fold de cond const (3e site
  d'apply — création R8 F-1 et apply-nœud R6 F-1 l'avaient) : (a) un unsup A11 dans le
  CORPS d'un combinateur MORT tuait le programme (jumeau compile) ; (b) un `live()` y
  badgeait `hasLive` (l'ANN restait juste — les deux canaux se contredisaient). PAYÉ :
  `applyDagSelToVal` porte le MÊME fold que la création (bras pris seul, bras mort en
  `probeFn`, cond-na 2 bras sondés avec remplacement du cassé, mixte refusé sous fold).
  Loi FN-R9-F3 (A11-mort, badge 2 sens + témoin vivant 2 canaux, cond-na naLike même
  bras-cassé).

Constats R9 gravés sans finding : fold-création différentiel 3 640 programmes (10 conds ×
14 × 14 bras) — divergences toutes consignées ; sonde du bras mort 0 fuite de nœuds/knobs
(66) ; poison any-fn : 376 programmes de `ret` passe-plat 0-throw/0-accept, anti-cascade
16/16 (le 2e défaut INDÉPENDANT parle toujours) ; deque.fold Synth réel 135 cellules
symétriques aux frères ; item-range ~190 cellules refus nommé partout — `((a..b), x)`
paren-range droppé = PRÉ-EXISTANT à l'oracle (classe non-Ident consignée) ; @clock × fn
204 programmes (seule divergence = F-1) ; marqueurs C.empty × sel-fn 30 cellules
symétriques ; grille 19 formes × 13 positions (494) 0-divergence ; éditeur 1 406 préfixes
× 3 pipelines 0-crash ; surface 2 616 programmes 0-accept-silencieux (17 THROWs tous
PRÉ-EXISTANTS oracle : famille color hsl/hsla/rgb/rgba/oklch/mixHue/seq sur na/vec/record/
décimal — la classe stat.correl consignée R8) ; refus §7.2 mode-valeur 12 cellules ;
I1 60 programmes ; terminaison : l'imbrication de sels est exponentielle EN TEMPS aux
deux modes (79 s à n=17 nœud / 73 s à n=13 valeur, infer 0 ms) = le consigné « dag sans
budget propre » — l'explosion EN NŒUDS, elle, était F-2 et est payée. Signalé HORS
tranche (sans fn, pré-existant) : `loop(3, unit.m(1), (a) -> a + 1)` accepte MUET un
seed MESURE (classe A14) ; divergence de message stateful (infer « stateful attend… » /
dag « identifiants nus ») — LOW, les deux refusent nommé.

#### Round R10 (Opus, adversarial — 2 findings ; ~11 900 programmes + ~3 100 appels éditeur, ~1 400 re-passés à l'oracle pré-P1-a)

Les deux findings vivent dans les CELLULES DE DÉCISION du triage 3-états des folds écrits
en R8/R9 — zéro strate architecturale neuve ; tous les correctifs R9 re-vérifiés à volume.

- **F-1 HIGH (classe F1 — RÉGRESSION pré-P1-a sur données PURES)** — la cellule
  `(taken='data', dead=null)` : le test MIXTE précédait le test `dead === null` — un if de
  DONNÉES PURES dont le bras MORT est cassé (`g = if 1 then close else { z = sma(close, 0);
  close }`) était refusé « if mixte fonction/donnée » : message doublement faux (infer
  CLEAN, zéro fonction au programme), 546 refus sur 5 110 programmes générés (10,7 %),
  4 cellules (création/mode-valeur × const/na) — le fold-NŒUD, lui, était correct. La
  même expression à une position DONNÉE (plot direct — aucune sonde) compilait :
  l'asymétrie de POSITION signait le bug. PAYÉ : le bras mort CASSÉ se juge AVANT le
  mixte — il n'oppose rien (sa sonde est jetée) : le fold prend le vif, données ('data'
  ⇒ la voie données re-lowere et re-fold) comme fonction ; sous cond-na, 'data' face à
  un bras cassé (doublement mort) rend 'data' (naLike de la forme du bras data). Le VRAI
  mixte (deux bras ÉVALUABLES) reste refusé. Loi FN-R10-F1 (4 cellules + invariance de
  position + témoins fn-cassé/vrai-mixte).
- **F-2 MED (classe F1 + message)** — un bind-fn à cause DIFFÉRÉE (`aBad = { z = <A11>;
  (x) -> … }` — failedBinds, programme sain tant que non-lu) référencé dans un bras de
  fold était reclassé **'data'** (fnEnv effacé → case Ident → nom inconnu) : le fold
  voyait `(fn, 'data')` et un « if mixte » USURPAIT la vraie cause — en bras mort (le
  programme devait compiler) comme en bras vif (la cause A11 réelle sait parler). PAYÉ :
  un nom à failedBinds SANS liaison vive rend **null + causes RÉALISÉES** (miroir exact
  des chemins Ident-donnée et appel ; pin (iii) : jamais consommé sous sonde — un bras
  MORT jette ses causes et le fold prend le vif). Loi FN-R10-F2 (mort [3,9], vif = la
  cause A11 sans « mixte », base saine).

Constats R10 gravés sans finding : R9 F-1 816 programmes (17 payloads × morts/vifs ×
plain/@/@ live × 4 formes, jumeau à chaque cellule) zéro divergence hors F-1 ; audit
STATIQUE des tables annexes hors probeFn — domainNodes/feedbackTaint étanches par
construction (sph/gate dans la clé CSE ⇒ jamais de partage inter-sonde), law9Roots fermé
par la garde op≠const|input|dec, failedBinds gardé par inProbe ; R9 F-2 3 970 programmes
— 270 contrôles de knobs, 1 input par occurrence PARTOUT (sel-de-sel 4 feuilles, liées,
2 args), à cond-na le knob disparaît COMME chez le jumeau, arités par feuille/défauts
mixtes/surplus/étiquettes propres ; R9 F-3 oracle de fold 504 programmes 0-divergence,
3 folds cohérents ; badges 144 programmes symétriques (le résidu = R7 F-1 consigné,
identique côté jumeau) ; ré-entrance/piles try-finally + RangeError budget capté ;
0 diagnostic dupliqué (80) ; cône scan/stateful × fn 60 (cellules d'état distinctes à
lambda partagée) ; A14/units × fn 40 (conversions par-bras sans collision) ; masquage
3-rails/curry/compose re-testés par applyDagLeafFromVals 0-divergence ; windowJoin/asof/
multi-sink 3-5/records-destructure/match-variants/PACK-mergeDags/éditeur 1 032 positions
× 3 pipelines 0-throw ; corpus 39 : les seuls écarts = 3 fichiers DÉJÀ rejetés portant
un unsup de plus (un bind aboutit plus tôt — progrès) ; terminaison linéaire en nœuds
(l'explosion EN TEMPS = consigné « dag sans budget propre », pas empirée). Pré-existants
re-tranchés oracle : `r with {a: close*2}` ErrDim sans fn · def masqué par bind
chaîne/donnée reste appelable (précédence historique) · `tf(<toute valeur>)` refusé.

#### Round R11 (Opus, adversarial — 1 finding ; ~24 000 programmes, dont 13 500 sur la matrice des folds et 4 472 appels éditeur)

- **F-1 HIGH (perf — RÉGRESSION pré-P1-a, classe R1 F-3 revenue côté dag)** — le bind
  fn-capable était abaissé DEUX FOIS (sonde jetée + voie données) : `T(d) = 2·T(d−1)` sur
  des blocs/let imbriqués de DONNÉES PURES — 8 787 ms à prof. 24 contre 0,03 ms pré-P1-a
  (×334 728), valeurs justes, ZÉRO diagnostic, INVISIBLE du garde MAX_NODES (les nœuds
  re-créés sont hash-consés — seul le TRAVAIL double). R3 avait supprimé le mémo/budget du
  peek (payés R1 F-3/R2 F-2) sans remplaçant côté dag. Contrôle décisif du round : gater
  chaque niveau dans un Binary (pas de sonde) redonnait PLAT. Impact corpus réel modeste
  (×1,5) — la pathologie est l'imbrication. PAYÉ : **filtre NÉGATIF de SPINE**
  (`spineSurelyData`) dans dagFnProbe — syntaxe + RAILS, zéro évaluation : une forme
  fn-capable dont toutes les feuilles de spine (résultat de bloc, corps de let, bras
  d'if, à travers les parens ; Idents résolus par rails — miroir EXACT du case Ident,
  failedBinds compris [R10 F-2] ; liaisons locales en marchant les binds, portée
  séquentielle) sont sûrement-données rend 'data' sans évaluation. NÉGATIF-seulement :
  jamais un verdict fn — le doute évalue (l'inexactitude positive est structurellement
  impossible ; Arrow/Call = toujours la sonde). Prof. 24 : 8 787 ms → 0,17 ms, plat
  8→28 sur bloc/spine-ident/let ; valeurs ≡ oracle ; corpus 39 : seule la divergence
  ATTENDUE (39-first-class-fns). Loi FN-R11-F1 (2^31 + spine-idents + case Let +
  fn-au-bout-de-spine + masquage local — le mutant du filtre meurt par non-terminaison,
  précédent FN-R1-F3).

Constats R11 gravés sans finding : matrice COMPLÈTE des cellules des 4 folds — 3×3
(taken,dead) × création/valeur × const/na × then/else 972 programmes, lois de fold
1 906, loi de distribution `(if C then A else B)(x) ≡ if C then A(x) else B(x)` 3 020
(plain ET @"1d"), oracle symbolique de sels imbriqués 7 168, fuzz structuré 1 400 —
**0 divergence, 0 I7 rouge** ; failedBinds : re-liaison vive gagne/cause morte se tait
(41 cellules), pin (iii) la cause parle EXACTEMENT une fois (10 configs) ; identité
input 1-nœud-par-occurrence partout, dags byte-identiques entre formulations ; corpus
39 POST ≡ PRÉ (seule 39-fns diverge, attendue) ; éditeur 4 472 appels 0-throw (analyze
n'appelle pas lowerToDag — F-1 ne gelait pas la frappe) ; surface 280 programmes ×
40 positions 0-accept/0-throw ; I1 13 formes 0-auto-contradiction ; messages if-mixte
IDENTIQUES par 6 routes. Pré-existants oracle-tranchés : le dag abaisse silencieusement
un if à cond const dont le bras MORT est infer-refusé (jumeau pré-P1-a IDENTIQUE — dag
et valeurs mêmes ; dag-forcé seulement) ; `plot dbl == dbl` double sa cause ; if
imbriqués exponentiels EN TEMPS ≈ PRE (le consigné « dag sans budget propre »).
Cellule (fn, cassé)→vif sur programme infer-REJETÉ = résiduel R8 F-1 consigné (jamais
atteignable en production).

#### Round R12 (Opus, adversarial — 1 finding ; ~107 000 programmes distincts, ~220 000 compilations, 140 500 verdicts du filtre re-vérifiés PAR ÉVALUATION) — et le 2e VERDICT D'ARCHITECTURE

R12 a d'abord PROUVÉ la sûreté du filtre R11 (zéro inexactitude positive sur 140 500
verdicts re-vérifiés par évaluation neutre ; le filtre restaurait même les messages de
ceinture pré-P1-a au callee-expression en tuant un double-diagnostic latent du
ré-abaissement). Puis il a prouvé son INCOMPLÉTUDE STRUCTURELLE :

- **F-1 HIGH (perf → FAUX REFUS, classe F1 — régression pré-P1-a)** — `case 'Call':
  return false` renvoyait à la sonde TOUTE spine à queue-appel — l'idiome DOMINANT
  (`abs(b)`, `sma(b, 2)`… : sur 4 584 programmes réels, le filtre ne se déclenchait que
  192 fois) : le 2^profondeur payé au R11 survivait intact (5 413 ms à d=22), et avec un
  `input` dans l'imbrication (le SEUL op jamais hash-consé ⇒ 2^d nœuds RÉELS) il heurtait
  le garde `MAX_NODES×64` : **[ErrTotal] à profondeur 16 sur un programme de DONNÉES
  PURES de 341 caractères que pré-P1-a exécute** ([5,11]). Témoin à un token près :
  queue `b + 1` passait à d=28, queue `abs(b)` mourait à d=16. L'analyse d'échappement
  est STRUCTURELLE : toute queue « peut-être-fn » (builtin, def, HOF, curry) exige
  l'évaluation — aucun filtre négatif ne peut clore la classe (une extension builtin
  laissait les defs ; une marche de corps de def laissait les HOF ; etc.). Deux findings
  contre la même racine (R11, R12) ⇒ **le patron R3 s'applique : l'abstraction est
  remplacée. D-… : LA SONDE NE JETTE PLUS SON TRAVAIL** — le protocole passe à QUATRE
  états : `{ data: nœud }` = « pas une fonction, et le conteneur (bloc/let/corps de
  combinateur via `completeData`) a DÉJÀ tout abaissé » — l'appelant RÉUTILISE le nœud
  (11 sites d'adoption : Bind, expr(Let/Block), scoped*Fn, triages d'args des 4 chemins
  d'apply, inlineDefCall) au lieu de ré-abaisser ; les émissions d'un {data} sont
  CONSERVÉES (elles SONT la voie données — le double-diagnostic meurt AUSSI) et hasLive
  n'y est plus restauré (badge réel — le restore ne vaut que pour le 'data' NU sans
  travail). Les positions callee/lambda traitent {data} comme 'data' (voies
  wrap/ceintures historiques, sans multiplicateur) ; les cellules d'if/sel normalisent
  ({data} ≡ 'data' — le nœud de bras ne se propage pas, la voie données re-fold).
  `spineSurelyData` est SUPPRIMÉ (60 lignes — plus d'approximation du tout). PROUVÉ :
  toutes les queues linéaires (abs d=22 : 5 413 → 1 ms ; dbl/HOF/if-tail 2-5 ms à
  d=21) ; le faux refus compile ([5,11], 1 seul knob) ; formes R11 toujours plates ;
  valeurs ≡ oracle ; corpus 39 : seule la divergence attendue. Loi FN-R12-F1 (faux-refus
  + 4 familles de queues profondes + badge-{data} réel ; le mutant meurt par
  non-terminaison, précédent FN-R1-F3).

Constats R12 gravés sans finding : sûreté du filtre par oracle d'évaluation 140 500
verdicts 0-violation (l'instrument `twin2` du round reste réutilisable) ; Ident/rails ×
masquage 64 064 programmes ; locaux/portées croisées 18 432 exhaustifs ; destructure
308 (aucune route de champ-fn v1) ; moment/envs 352 × 16 contextes ; cond d'If 1 280 ×
20 conds (hasLive/sinkLive/inputs/sph/valeurs — 0 divergence) ; différentiel
HEAD/TWIN-sans-filtre ~90 000 : les 2 054 diffs = messages de ceinture RESTAURÉS vers
pré-P1-a (amélioration) ; mergeDags inter-scripts 11 bit-à-bit ; interp-live 19 dags
live ≡ batch ; identité des knobs aux 22 sites HO (déroulés opt.* pré-existants
identiques) ; conteneurs 357 ; algèbre de combinateurs 1 200/1 200 à l'oracle
symbolique ; @clock imbriqués × sel 15 paires ; injection corpus 3 024 (asymétrie
« le dag n'est pas un typeur » pré-existante, 42,6 % ≈ 41,2 % contrôle données) ;
éditeur 10 008 appels 0-throw ; portées def-clos/lam-lexical 14 cellules ; agg 3-causes
cohérentes. Pré-existants oracle-tranchés : ceinture `until` de loop manquante au dag
(jumeau inline IDENTIQUE pré-P1-a) ; messages stateful réf/inline différents (les deux
nommés, classe consignée) ; `pub g = fn` non-lu = cause différée par design (FN-R10-F2).

#### Round R13 (Opus, adversarial — 5 findings, TOUS payés ; ~20 800 programmes, ~240 000 compilations sur 4 arbres [HEAD/R11/TWIN/PRE])

Le protocole {data} de R12 avait des trous à ses BORDS — la cellule If, l'échec de
complétion, et les positions non-consommatrices. Tous payés dans le sens du protocole
(compléter plus loin), aucun retour d'approximation :

- **F-1 HIGH (le 2^d re-vivait par l'IF)** — `norm3` (R12) JETAIT le nœud d'un
  bras-conteneur : l'if entier rendait 'data' NU et le conteneur au-dessus ré-abaissait
  tout — T(d) = 2·T(d−1) à travers les chaînes if-de-blocs (2 394 ms à d=20, ×2 995),
  jusqu'au FAUX REFUS [ErrTotal] à d=16 avec un input dans l'imbrication. R11 était PLAT
  sur cette forme (le filtre supprimé la couvrait) — vraie régression R12. PAYÉ : la
  cellule If COMPLÈTE ses verdicts données avec les nœuds — le miroir EXACT des trois
  queues d'expr(If) : fold const (bras pris complété + expansion de marqueurs sur la
  forme du bras mort sondé), queue na (naLike/marqueurs croisés/cst(NaN) — « sonde
  échouée » = absence de forme), queue runtime (ceinture décimale A11 + selectBundles +
  select BRUT — cond non-échantillonnée, miroir exact). Après quoi PLUS AUCUN conteneur
  récursif ne rend 'data' nu : la classe 2^d meurt par CONSTRUCTION. Loi FN-R13-F1
  (faux-refus [0,11] 1-knob, d=26, ternaire, bras-combinateur, queue na — mutant tué
  par non-terminaison).
- **F-2 MED** — `completeData` transformait un échec DONNÉES en null (« fn-formée
  cassée ») : la ceinture pub-fn tirait (« pub sur une liaison-fonction ») sur un
  programme SANS fonction. PAYÉ : **{data: null}** = échec données, causes déjà émises —
  les adoptants routent par leur chemin d'échec HISTORIQUE (le Bind data-échoué diffère
  ses causes comme avant). Loi FN-R13-F2 (+ témoin : le VRAI pub-fn garde sa ceinture).
- **F-3 LOW / F-4 LOW** — aux positions NON-consommatrices (callee ×2, position lambda),
  le {data} jeté laissait ses traces : la cause interne d'un callee-bloc cassé REMPLAÇAIT
  la ceinture « appel à cible non-nominale » (F-3), et le live()/warn d'un callee-bloc
  jeté FUYAIT (hasLive=true sans live vivant, WarnFloatKey fantôme — F-4). PAYÉ :
  `probeDataDiscarded` — la sonde de ces trois sites ROULE ARRIÈRE diagnostics/unsups/
  hasLive/formingGstar sur verdict {data} (le contrat « données = zéro trace » d'avant
  R12, préservé LOCALEMENT là où le nœud ne sert pas) ; fn et null gardent tout. Résiduel
  consigné : les cellules 'data' d'applyDagSelToVal re-résolvent au site nœud (design
  R10) — warns idempotents, unsups = programmes refusés, rien d'observable en compilant.
  Loi FN-R13-F3/F4 (ceinture restaurée, zéro fuite, témoin bloc CONSOMMÉ badge réel).
- **F-5 MED (bytes voie DONNÉES)** — expr(Let)/expr(BlockExpr) n'adoptaient PAS le nœud
  (2 sites oubliés du lot R12) : le double abaissement re-permutait les ids (const avant
  input) et des spans de CODE MORT fuyaient par CSE — 281/8 716 programmes divergeaient
  de pré-P1-a (valeurs identiques partout). PAYÉ : les 2 adoptions (+ hoist `probedNode`
  au Let) ; avec F-1/F-3/F-4, le différentiel re-passé ne montre PLUS QUE les 12 cas
  hasLive-cond-na PRÉ-R12 (le consigné R7 F-1) — la classe « shape » a disparu. Loi
  FN-R13-F5 (ordre d'ops pinné input-en-tête, let et bloc).

Constats R13 gravés sans finding : énumération des 60 comparaisons 'data' — AUCUN 12e
site, 0 {data} traité en DagFnVal, 0 crash (~17 000 programmes) ; double-diagnostic MORT
(0 doublon sur 14 784 + 2 075 fuzz) ; identité de knob ≡ PRE partout ; valeurs 0-divergence,
I7 0-rouge (2 075 fuzz) ; PACK bout-en-bout re-passé (12/12 : rebuild déterministe
packHash/wasmHash, open/verify ok, mergeDags 12 scripts) ; éditeur 1 794 appels 0-throw ;
infer PLAT sur les chaînes (rien à payer à cet étage), 0 abaissement silencieux d'un
refus fn (276) ; corpus 39 : HEAD ≡ TWIN 39/39, ≡ PRE 35/39 (3 déjà-rejetés à unsup
supplémentaire — constat R10 — + le fichier fns). Pré-existants re-tranchés : sels
appliqués imbriqués exponentiels IDENTIQUEMENT sur R11/TWIN (consigné « dag sans budget
propre ») ; hasLive perdu en bras mort/cond-na = le paiement délibéré R7 F-1.

#### R13bis — la gate rouge réparée (incident de PROCESSUS, gravé pour les reviewers)

Le commit R13 est parti avec UN test rouge (`A9 R21-Z2`, asset.test.mjs) : le lanceur de
gates enchaînait par `&&` des segments en `npm … | grep` — l'exit code observé était celui
du grep, jamais du test. Défaut de pipeline, détecté à la lecture des comptes, réparé en
R13bis : (i) le BUG — le mark de déferral de la voie données du Bind était pris APRÈS la
sonde : les causes d'un `{data: null}` (émises PENDANT la sonde — bind bloc-chaîne
`k = { z = 1; "BTC-USD" }` dont le résultat vit au rail sv, pas au dataflow) restaient
VIVES au lieu d'être différées, et le programme mourait pendant que `series(k)` résout
par le sv d'infer ; le mark remonte à `beforeBind` quand la valeur vient de la sonde.
(ii) le PROCESSUS — les gates s'exécutent désormais à exit-codes EXPLICITES (sorties en
fichiers, codes testés un à un, échec bruyant) ; plus jamais un `| grep` en position de
verdict. Gates re-passées vertes sur l'arbre réparé : fns 109/109 · test:flux 3145/0 ·
check 15105/0 · mutate 146/146 + doc-gap attendu, 0-invalid.

#### Round R14 (Opus, adversarial — 5 findings, TOUS payés ; ~36 000 programmes, ~75 000 compilations HEAD + oracle)

La revue-du-fix de R13 : le miroir sémantique de la cellule If TIENT (7 056 cellules
position-sondée ≡ position-données, 0 divergence observable) — les défauts étaient
l'ORDRE, la CLASSIFICATION des échecs et deux fuites de bord :

- **F-1 HIGH (3e résurgence du 2^d — position HO infer-CLEAN)** — `probeDataDiscarded`
  JETAIT le nœud {data} à la position lambda et le wrap T8 ré-abaissait : T(d)=2·T(d−1)
  sur des blocs imbriqués aux positions HO (22 091 ms à d=22, faux refus [ErrTotal] avec
  knob — mêmes [5,11] que R12). PAYÉ : la position HO **ADOPTE** — un corps {data} est
  `_`-libre par construction (gate `_`), son abaissement sondé ≡ wrap-appliqué (CSE) :
  l'apply rend le nœud, émissions RÉELLES. Arité ≠ 1 : refus historique, émissions du
  bloc conservées (consigné — programme refusé). d=22 : 22 091 → 0,4 ms. RÉSIDUEL
  consigné : les chaînes de callee-{data} du mode-valeur re-résolvent (dag-forcé
  SEULEMENT — l'infer refuse d'appeler une donnée ; jamais atteignable en prod).
- **F-2 HIGH (identité des KNOBS permutée + spans de code mort)** — la cellule If
  complétait le bras FEUILLE après l'autre bras : les ids d'input (= l'identité `k<id>`
  des réglages UI) étaient PERMUTÉS — le curseur agissait sur le MAUVAIS paramètre,
  silencieusement — et le span d'un `close` de bras MORT fuyait par CSE premier-arrivé.
  PAYÉ : chaque bras complète son nœud AVANT que l'autre ne commence (fold : pris ENTIER
  avant la sonde du mort ; runtime : then entier puis else entier, et les DEUX abaissés
  avant tout verdict — un échec du then n'avale plus la cause du else). Ordre ≡ expr(If),
  spans vivants premiers. Loi FN-R14-F2 (ids pinnés input(2)<input(9), span 14..19).
- **F-3 MED (pin (iii) violé)** — `probeDataDiscarded` ne posait pas `inProbe` : la
  réalisation d'un failedBind sous la sonde CONSOMMAIT l'entrée, puis le rollback
  effaçait les causes réalisées — la cause différée n'existait plus nulle part
  (« référence hors tranche » nue). PAYÉ : inProbe couvre la sonde (try/finally).
- **F-4 MED (symétrie #8.3b)** — R13 a confié la queue na des ifs de DONNÉES à la
  cellule fn, dont probeFn RESTAURE formingGstar — le jumeau probeArm ne le fait pas :
  un kernel de bras-na sous @ live(tf) compilait côté sondé, refusait côté données.
  PAYÉ : la queue na LAISSE FUIR formingGstar (probeNaFG — miroir exact de probeArm) ;
  le restore R9 F-1 ne vaut qu'au bras MORT d'un fold cv-DÉFINI (que le jumeau n'évalue
  jamais — témoin R9 pinné). Loi FN-R14-F4 (refus ≡ jumeau, témoin fold-cv intact).
- **F-5 MED (les BINDS de conteneurs)** — R13 F-2 n'avait couvert que le RÉSULTAT :
  un échec à un BIND (scoped*Fn → null « fn-formée cassée ») refaisait tirer la
  ceinture pub-fn sans fonction. PAYÉ : au Bind, l'ÉCHEC (null) se juge AVANT la
  ceinture pub-fn (un échec ne prouve pas une fonction ; les causes se difèrent, la
  lecture les réalise — le VRAI pub-fn à binds sains garde sa ceinture) ; l'échec d'un
  destructure-let rend {data: null} (données-sûr — un record ne porte pas de fn v1).
  RÉSIDUELS consignés (bind-échec = fn INCONNAissable — le null conserve les causes,
  qui sont VRAIES ; contre-exemple gravé : le bloc infer-CLEAN `{ zz = <A11>;
  (x) -> x + zz }` au callee DOIT parler par ses causes) : (i) callee-bloc à BIND cassé
  → la cause interne parle au lieu de la ceinture non-nominale (les deux refusent,
  dag-forcé) ; (ii) hasLive/warn d'un callee-bloc à bind cassé restent émis (contrat
  null = causes conservées ; programme refusé, inobservable en compilant).

Constats R14 gravés sans finding : cellule If sémantiquement juste (7 056 cellules,
0 divergence) ; {data:null}+beforeBind 11 configs HEAD ≡ PRE (aucune cause pré-existante
avalée) ; 784 paires sel-fn ≡ jumeau inline + 4 000 programmes fn 0-F1/F2 ; fuzz 15 000
0-throw ; corpus 38/39 byte-identiques ; pare-feu : relaxation R7 F-1 au code const-mort
PROUVÉE inoffensive (hasLive false, dag ≡ jumeau sans live, variantes atteignables toutes
refusées) ; bloc-props scene/canvas permissif = pré-existant §3 ; windowJoin/table par
VALEURS 11 paires 0-écart ; @clock imbriqués 5 paires 0-écart ; éditeur 407 préfixes
0-throw ; 13 familles de queues profondes PLATES ≡ PRE.

#### Round R15 (Opus, adversarial — 3 findings, TOUS payés ; ~69 000 programmes, ~154 000 compilations sur 3 arbres [HEAD/R13bis/PRE])

- **F-1 HIGH (VALEURS FAUSSES muettes — régression R14 F-1)** — « un corps {data} est
  `_`-libre par construction » était FAUX : le gate `_` de la sonde ne tire que si `_`
  est NON-LIÉ (la relaxation R4 F-1) — sous un wrap T8 ENGLOBANT (`_` lié), un corps-`_`
  fn-shaped se sondait, son {data} lisait le `_` EXTERNE et l'adoption `() => n` ignorait
  bound : 8 verbes à valeurs fausses, 39/50 cellules d'imbrication, et R9 F-2 (knobs
  dupliqués) ré-introduit. PAYÉ : l'adoption HO exige `!mentionsUnderscore` — un corps-`_`
  repasse par la sonde à ÉCART puis le wrap (re-lie `_` à chaque apply, le verdict FN
  R4 F-1 reste possible) ; un corps SANS `_` garde l'adoption et la linéarité R14.
  HEAD ≡ PRE re-prouvé sur les repros. CONSIGNÉ : les corps-`_` fn-shaped gardent le
  double sonde+wrap (les idiomes plats `_ * 2`/`_.close` — Binary/Member — ne sondent
  jamais : plats) ; décalage d'ids ABSOLUS aux corps adoptés (scan/loop : corps avant
  seed) sans swap d'identité ni valeur fausse (constat R15).
- **F-2 MED (trou P1-a — symétrie #8.3b au fold-MARQUEUR)** — le commentaire R14 F-4
  (« le jumeau n'évalue JAMAIS le bras mort d'un fold cv-défini ») était INFIRMÉ :
  expr(If) sonde le mort par probeArm (sans restore formingGstar) dès que le bras PRIS
  porte un MARQUEUR — un kernel du bras mort sous @ live(tf) compilait côté fn, refusait
  côté données (PRE refusait les deux). PAYÉ : `probeFGLeak` (hoist de probeNaFG en
  méthode) — la sonde de FORME du bras mort au fold-marqueur fuit formingGstar
  (ré-évaluation même pour un {data} déjà abaissé : node() re-déclenche #8.3b sur hit
  CSE, coût nul). Le restore R9 F-1 reste au bras mort SANS marqueur (le seul que le
  jumeau n'évalue pas — témoin FN-R14-F4 intact). Loi FN-R15-F2 (6 cellules
  {Map,Set,Deque} × {let,block} ≡ jumeau).
- **F-3 MED (pin (iii) — diagnostic TRIPLÉ, régression R14 F-3)** — l'inProbe BLANKET de
  probeDataDiscarded bloquait la purge de failedBinds sur verdict null : les causes
  réalisées restaient ET l'entrée survivait — la cause parlait TROIS fois. PAYÉ : le
  SNAPSHOT du registre remplace inProbe — {data} ⇒ tout restauré, l'entrée COMPRISE ;
  null/fn ⇒ consommation naturelle, une fois. Loi FN-R15-F3 (+ FN-R14-F3 intacte).

Constats R15 gravés sans finding : ordre de la cellule If 5 460 + 20 240 programmes —
0 divergence hors relaxation pare-feu consignée ; identité des knobs 0-swap (les seuls
écarts de compte = HEAD DÉ-duplique la clé de sortBy/findIndex appliquée 2× — la
pathologie R9 F-2 que PRE avait !) ; oracles métamorphiques L2/L3/L4 0-violation ;
pub/package 108 + destructure 32 configs = l'intention R14 F-5, réalignés PRE ; fuzz
3-arbres 24 000, 0 throw, toutes classes attribuées ; corpus 39/39 ≡ R13bis, 38/39 ≡
PRE ; perf 60 configs d=22 toutes < 400 ms ≡ PRE ; PACK build×2 déterministe + verify +
mergeDags 12 scripts ; I7 86 compils 0-rouge ; éditeur 6 307 appels 0-throw ;
formingGstar résiduel 8 cellules symétriques.

#### Round R16 (Opus, adversarial — 3 findings, TOUS payés ; ~53 000 programmes, ~131 000 compilations sur 5 arbres [HEAD/R14/PRE/2 TWINs chirurgicaux])

- **F-1 HIGH (5e résurgence du 2^d — régression R15 F-2)** — `probeFGLeak(expr(deadE))`
  RE-abaissait le bras mort au fold-marqueur là où R14 réutilisait le {data} :
  T(d)=2·T(d−1) (30 756 ms à d=20), FAUX REFUS [ErrTotal] à d=13 sur données pures.
  PAYÉ : la fuite SANS ré-abaissement — le FG se CAPTURE pendant la sonde de verdict
  (avant son restore) et se re-fuit au marqueur ; le nœud {data} se RÉUTILISE ; un bras
  'data'-NU (Call — le verdict bail avant les args) se sonde en forme sous fuite
  (PREMIER abaissement, pas un double) ; la fuite vaut aussi à sonde échouée quand le
  pris porte un marqueur (miroir probeArm). d=20 : 30 756 → 0,7 ms ; les cellules
  R15-F2 refusent TOUJOURS (conteneur compris). Loi FN-R16-F1 (+ knob de code mort
  DCE-balayé ≡ jumeau).
- **F-2 HIGH (poison-`_` FATAL au funnel — présent depuis R4, jamais croisé)** — sous un
  `_` externe de kind ≠ (record/chaîne/signal), la sonde du funnel évaluait un corps-`_`
  fn-shaped avec le MAUVAIS `_` et `if (fv.poison) return fv` BLOQUAIT le wrap T8 :
  faux refus au diagnostic MENSONGER (« record + lit » sans addition de record), 90/150
  cellules, équivalence T8 sondé ≡ plat ≡ arrow ROMPUE. PAYÉ : le poison d'un corps-`_`
  n'est jamais fatal — il RETOMBE sur le wrap (la restauration existante efface la
  sonde) ; un corps SANS `_` poisonné garde ses diagnostics réels ; la capture légitime
  R4 F-1 intacte. Le dag était déjà correct (le discard R15). Loi FN-R16-F2
  ([null,4,8,5] ≡ jumeau ARROW, kind≠, diagnostics réels préservés).
- **F-3 LOW (la loi FN-R15-F2 ne distinguait pas)** — ses cellules avaient des bras morts
  Call ('data'-NU) : le TWIN-revert passait 117/117. PAYÉ : cellule à bras mort CONTENEUR
  ajoutée (celle qui distingue) + le témoin de linéarité vit dans FN-R16-F1.

Constats R16 gravés sans finding : garde mentionsUnderscore SAINE (504+192 cellules,
« `_` réglé par un Arrow interne » = adoption et c'est juste) ; fold-marqueur symétrique
216+324 cellules 0-asymétrie 0-sur-fuite ; probeFGLeak ≡ probeArm exactement (le garde
fg0===null n'est pas une approximation — node() ne pose FG que s'il est null) ; consigné
R9 probeApplied TIENT au site apply (36 cellules, sonde non-vacue) ; snapshot failedBinds
— cause UNE fois sur 11 scénarios, identité d'objet préservée (copie plate ⇒ pin (iii)
v===failed matche), « failedBind créé pendant la sonde » structurellement inatteignable ;
interactions des 3 fixes 5 cellules composites ≡ jumeau ; fuzz 3-arbres ~41 000 0-throw
toutes divergences attribuées (classe R15 F-1 = le fix) ; détecteur F1/F2 6 049
programmes → 2 classes, toutes consignées ; knobs/I7 ≡ PRE (les écarts = la
DÉ-duplication R15, un gain) ; corpus 39/39 ≡ R14 ; perf fuzz 3 212 programmes
699/686/637 ms 0-outlier ; éditeur 84 673 appels 0-throw ; `_` n'est pas un joker de
motif ; clockCtx jamais modifié entre lambdaOf et l'apply (adoption sûre côté horloge).
CONSIGNÉS NEUFS : ordre RELATIF des knobs scan/loop à 2 knobs INVERSÉ vs PRE (corps
avant seed — auto-cohérent, valeurs identiques ; à confirmer owner si k<id> est persisté
côté UI). **QUESTION SÉMANTIQUE OUVERTE (owner, au sceau)** : `_` lié au rail FN ⇒ la
référence nue GAGNE (`_ = dbl` + `vec.map(w, _)` applique dbl — le map identité devient
dbl) pendant que les rails donnée/chaîne cèdent au placeholder (R15 F-1) et qu'un corps
COMPOSITE (`_ + 0`) reste wrap partout. Options : A statu quo (aucune exception au
modèle des rails — recommandé) · B le placeholder gagne toujours aux positions lambda
(`_` deviendrait le seul nom dont une liaison fn est ignorée). Loi à graver au choix.

#### Round R17 (Opus, adversarial — 3 findings, TOUS payés ; ~180 000 programmes, ~410 000 compilations sur 8 arbres) + les 2 STATUÉS owner

- **F-1 HIGH (le miroir DAG de R16 F-2 manquait)** — la sonde-`_` restait FATALE au
  funnel HO du lowering : `probeDataDiscarded` null → return null, le wrap jamais
  atteint (7 sites HO, 36/240 cellules — refus seulement, jamais de valeur fausse).
  PAYÉ : `probeUnderscoreBody` — NI {data} NI null n'est fatal pour un corps-`_` (la
  sonde évaluait avec le MAUVAIS `_` : son échec est aussi suspect que son verdict
  données) ; tout roulé arrière (diagnostics/unsups/badges/failedBinds), le wrap re-lie
  et re-juge ; seul un verdict FN sort (R4 F-1). Loi FN-R17-F1 ([null,4,8,5] + la cause
  réelle indépendante du `_` re-parle par le wrap).
- **F-2 HIGH (position-dépendance sur DONNÉES PURES, régression pré-P1-a)** — la queue
  cond-na de dagFnValueOf ré-évaluait POUR DE VRAI des bras DONNÉES-cassés (A11) que le
  jumeau expr(If) dégrade en cst(na) et COMPILE : 100/168 cellules, 18/122 576 au
  différentiel données-pures. Le consigné R8 ne visait que les bras FN-cassés. PAYÉ :
  la CLASSIFICATION voyage — un échec de complétion d'un bras DONNÉES rend {data: null}
  (fold cv-défini et queue runtime compris) ; la queue na à DEUX bras {data: null} rend
  {data: cst(na)} ≡ jumeau ; la ré-évaluation réelle ne reste que pour un bras FN-cassé
  (le consigné R8, intact). Loi FN-R17-F2 (ifs imbriqués ≡ jumeau position-donnée).
- **F-3 HIGH (6e résurgence du 2^d — le sel appliqué)** — `applyDagSelToVal` rendait
  'data' NU après avoir TOUT abaissé (triage + corps de feuilles) : les consommateurs
  ré-abaissaient l'appel entier — T(d)=2·T(d−1) par les chaînes de sels appliqués,
  faux refus [ErrTotal] à d=12 avec knob ; l'invariant R12/R13 (« plus aucun conteneur
  récursif ne rend 'data' nu ») était faux pour ce conteneur-là. PAYÉ : les cellules
  DONNÉES du sel appliqué se COMPLÈTENT — miroir EXACT du sel node-mode
  (applyDagResolved) : fold const + expansion de marqueurs sur la forme du mort sondé ;
  queue na naLike/markerish/cst(na) ; queue runtime selectApplied VERBATIM ; échecs
  données classifiés {data: null} ; les cellules FN (R3 F-2) et le MIXTE inchangés.
  d=18 : 17 580 → 0,7 ms. Loi FN-R17-F3 (chaîne + surface R16, knob unique).

**STATUÉ ST8 (owner, 2026-07-27)** — « Aux positions LAMBDA, `_` NU est TOUJOURS le
placeholder (l'élément) — aucune liaison externe de `_`, d'AUCUN rail, n'y capture ;
partout ailleurs, `_` reste un nom ordinaire. » Le privilège du rail fn (la réf nue
gagnait — `_ = dbl` changeait `map(w, _)` d'identité en dbl) était un ACCIDENT d'ordre
de résolution, pas un dessein : les rails donnée/chaîne cédaient déjà (R15, ≡ PRE), et
le SOTA inter-langages traite le placeholder comme de la syntaxe à ses positions.
`isBareUnderscore` partagé (ast.ts), exclusion au funnel infer ET à lambdaOf (miroir).
La question ouverte R16 est CLOSE. Loi FN-ST8 (le tableau complet + noms-parlent aux
positions non-lambda). Résiduel documenté : `_` dans une expression COMPOSITE suit la
lexicalité existante (wrap le plus proche pour un corps-donnée ; capture R4 pour une
valeur-fn ; un combinateur peut lire un `_`-fn par une réf INTERNE composite — nom
ordinaire, voulu).

**STATUÉ ST9 (owner, 2026-07-27)** — « Les args-DONNÉES s'abaissent AVANT lambdaOf aux
sites HO » : l'adoption {data} abaisse le corps À LA SONDE — l'ordre seed-avant-corps
préserve l'identité `k<id>` des scripts PRÉ-P1-a à corps-bloc (wrap) dont les réglages
UI sont potentiellement persistés. 6 sites ré-ordonnés (scanForm [scan/stateful],
deque.fold, tree.scanDown, tree.scanDownBatch, Tree.unfold, toMap) ; les autres étaient
déjà seed/receveur-first. Loi FN-ST9 (inputs [7,3] au scan-bloc et au deque-curry).
DIRECTION DURABLE consignée (hors tranche, vitrine display) : découpler l'identité des
knobs des ids de nœuds — clé stable par ordinal d'occurrence `input()` dans la source
(migration des packs = tranche dédiée).

Constats R17 gravés sans finding : fuite FG fold-marqueur 5 445 cellules × 3 arbres +
21 600 compilations 0-asymétrie (folds imbriqués : deadFG n'écrase pas) ; branche neuve
sonde-échouée observable et JUSTE ≡ PRE ; perf fold-marqueur ≡ PRE ×1,3 partout ;
budget/diagnostics du poison-`_` infer propres ; rails de `_` ≡ PRE ; différentiel
DONNÉES PURES 122 576 programmes → 0 divergence de nœuds, 18 refus = F-2 (payés) ;
fuzz 35 366 × 4 graines 0-throw ; corpus 39 : seule 39-fns ≠ PRE ; PACK build×2
déterministe + verify + mergeDags ; I7 2 483 dags 0-rouge ; éditeur 106 023 appels
0-throw ; refus §7.2 192 cellules ; aucune loi ne pinnait les comportements payés.

#### Round R18 (Opus, adversarial — 4 findings, TOUS payés ; ~36 000 programmes, ~71 000 compilations sur 4 arbres, ~9 700 appels éditeur)

- **F-1 HIGH (le 2^d à l'étage INFER — 7e et dernière strate de la classe)** — le funnel
  HO sondait (`synthFnCapable`) puis le wrap T8 RE-synthétisait : deux évaluations
  complètes par niveau — 5 550 ms d'INFER à d=20 sur DONNÉES PURES, `analyze()` gelait
  la frappe à 21 s (1 036 caractères). Falsifiait deux constats gravés (« infer PLAT »
  R13 ; « F-1 ne gelait pas la frappe » R11). Le dag était plat depuis R12/R14 — l'infer
  n'avait jamais reçu l'adoption. PAYÉ : l'ADOPTION à l'infer, miroir exact de R14/R15 —
  un corps DONNÉE sans `_` : la sonde EST l'évaluation (le bind `_` du wrap serait
  inutilisé, même env) → hoBodyResult(fv) direct, diagnostics et budget CONSERVÉS
  (réels) ; arité ≠ 1 : refus historique sans re-synthèse ; un corps-`_` garde sonde à
  écart + wrap (consigné). d=20 : 5 550 → 0,9 ms. Loi FN-R18-F1.
- **F-2 HIGH (la classification ne traversait pas les BINDS)** — un bind de conteneur
  cassé rendait null (« fn-cassée ») : la queue na ré-évaluait et refusait un programme
  de DONNÉES PURES que le jumeau et PRE compilent (7/10 formes × 2 causes). PAYÉ : le
  RÉSULTAT dit le genre — sur échec de bind, le résultat est sondé à écart sous l'env
  partiel : NON-fn ⇒ {data: null} (la queue na dégrade en cst(na) ≡ jumeau) ; fn-POSSIBLE
  ⇒ null (causes conservées — le contre-exemple R14 tient, loi-pinné). Idem scopedLetFn ;
  les échecs d'ARGS/défauts d'applyDagFnToVal sont DONNÉES par construction ({data:
  null} direct). Le site cond-cassée reste null (mort symétrique au jumeau). Loi
  FN-R18-F2.
- **F-3 MED (le gate `_` ignorait le rail DEFS)** — `def _(x) = …` + `g9 = _` :
  l'infer résout (nom ordinaire, ST8 hors-lambda), le dag gateait 'data' → ACCEPT/UNSUP
  (41/48 cellules hors-lambda). PAYÉ : le gate consulte `this.defs` (mirror complet des
  rails). Aux positions lambda, le placeholder gagne toujours (ST8 intact, def compris).
  Loi FN-R18-F3.
- **F-4 LOW (ST9 incomplet)** — deque.map/where créent des nœuds STRUCTURELS
  (NAc/hd/ln/deRotate) entre lambdaOf et l'apply : le corps adopté décalait k<id> vs
  PRE (k9≠k16, k6≠k8) à compte de knobs ÉGAL. PAYÉ : lambdaOf déplacé APRÈS les nœuds
  structurels (les 2 sites) — identité pré-P1-a restaurée, pinnée par loi (k16/k8).
  Audit des 21 appelants : plus aucun site inversé. Loi FN-R18-F4.

AMENDEMENTS de consignés (constats R18, non-findings) : (i) le consigné « corps-`_`
fn-shaped = double sonde+wrap » va jusqu'au FAUX REFUS [ErrTotal] aux DEUX étages sur
des chaînes de blocs-`_` imbriqués (d=16, 902 caractères — PRE compile) : la
consignation dit désormais « refus de compilation possible », pas seulement « perf,
rare » — la forme reste pathologique (le verdict fn d'un corps-`_` exige l'évaluation,
le wrap re-lie : structurel, hors budget v1) ; (ii) ST9 a changé l'ORDRE des causes
dag-forcé sur 6/14 cellules seed-cassé × lambda-cassée (programmes déjà refusés à
l'infer, aucune bascule — consigné).

Constats R18 gravés sans finding : oracle applyDagSelToVal ≡ node-mode ≡ jumeau 672
cellules × 5 canaux (seule classe = F-2, payée) ; @clock 28 cellules ≡ (divergence
kernel-sous-@ PRÉ-EXISTANTE au bind, données pures, PRE pareil) ; probeUnderscoreBody
19/20 identiques 3 arbres (20e = curry, P1-a) + captures fn 7 cellules ≡ jumeau ARROW +
rollback complet (tables restantes idempotentes/DCE) ; consommateurs {data:null} ≡ T16
≡ PRE 6 configs ; cst(na) naClass/hasLive/sinkLive ≡ jumeau ; ST8 250 cellules 0-asymétrie
hors F-3 ; ST9 byte-compat corps-ARROW 7/7 ≡ PRE ; différentiel DONNÉES PURES 27 000+
9 000 → 1 classe (F-2) ; valeurs HO 234 cellules × 4 arbres 0-faux ; fuzz 9 000
0-throw ; corpus 39 ≡ T16 12-canaux ; éditeur ~9 700 appels 0-throw ; I7 226 compilés
0-rouge ; perf : chaînes MIXTES sel×marqueur×bloc PLATES ≤ 3 ms à d=20.

#### Round R19 (Opus, adversarial — 4 findings, TOUS payés ; ~87 000 programmes, ~200 000 compilations sur 6 arbres, ~77 000 appels éditeur)

- **F-1 HIGH (VALEURS FAUSSES muettes — régression R18 F-3)** — la clause `!defs.has('_')`
  levait le gate `_` À TOUTES les positions : sous `def _`, un corps COMPOSITE
  `_`-mentionnant à une position LAMBDA sondait, résolvait `_` au def et l'APPLIQUAIT
  ([42,…] au lieu des éléments — infer clean, i7 vert ; 70/238 cellules). PAYÉ : le
  paramètre `atLambda` de dagFnProbe — le rail defs ne lève le gate que HORS positions
  lambda (le placeholder garde le corps-`_` au wrap, def compris — ST8 complet des deux
  côtés) ; hors-lambda le def `_` parle (R18 F-3 conservé). Loi FN-R19-F1.
- **F-2 MED (la classification jugait FAUX à 3 bords)** — (a) une fn liée APRÈS le bind
  cassé était invisible (env partiel) ; (b) `null` (fn-CASSÉE — la preuve la plus forte
  que le résultat EST une fonction) était mappé {data:null} ; (c) un ARG d'apply cassé
  était classé données d'office — trois pertes de CAUSE VRAIE sur programmes
  infer-CLEAN, plus un abaissement muet d'une fn en cst(na). PAYÉ :
  `classifyBrokenBlock` MARCHE LA SUITE du bloc sous sonde tolérante (les binds
  postérieurs peuplent leurs rails) ; le ternaire inversé partout (null ⇒ FN ⇒ causes) ;
  `classifyBrokenApply` sonde le CORPS avec des placeholders na (le corps dit le genre).
  Loi FN-R19-F2 (a/b/c, causes A11 pinnées).
- **F-3 MED (les échecs de SONDE ne classifiaient pas)** — les sorties « échec de
  sonde » (probe d'un bind-RHS, ceinture décimale de la queue runtime) rendaient null
  brut : position-dépendance résiduelle sur données pures (6/10 920). PAYÉ : l'échec de
  sonde route par la MÊME classification (classifyBrokenBlock/corps du let) ; la
  ceinture décimale runtime émet sa cause ET rend {data: null} ; selectApplied null =
  {data: null}. Loi FN-R19-F3 (cst(na) ≡ jumeau + A11-au-bind différé ≡ patron pré-P1-a).
- **F-4 MED-processus (la loi FN-R18-F1 ne tuait pas son mutant)** — l'adoption retirée,
  la loi passait en 47 s (suite verte 128/128 en 76 s) : la profondeur d=22 ne pendait
  pas. PAYÉ : d=30 (le mutant ≈ heures = non-terminaison effective, précédent
  FN-R1-F3) ; contrôle : les lois F2/F3/F4 de R18 pinnaient déjà (3 fail au revert).

Constats R19 gravés sans finding : adoption infer ≡ wrap 989 cellules 0-divergence
(8 canaux + tables annexes + poison-via-`_` + ANN) ; PERF 17 familles × 2 étages
PLATES (frappe d=24 : 1,8 ms) ; la sonde de classification LINÉAIRE ; fuzz 72 000 ×
3 arbres 0-throw ; différentiel données-pures 10 920 → 36 écarts = 30 consignés
pare-feu + 6 = F-3 (payés) ; corpus 39 ≡ T17 39/39 (octets compris) ; PACK 11
programmes byte-identiques ×2 + verify + run wasm ≡ interp bit-à-bit + mergeDags 92
nœuds ; surface I1 312 programmes 0-throw/0-accept ; ST9 k<id> : deque k8/k16 ≡ PRE
(R18 F-4 confirmé), scan ≡ PRE ; éditeur ~77 000 appels 0-throw. CONSIGNÉ RÉÉCRIT :
le décalage k<id> résiduel de `loop` ne vient PAS d'un ordre corps/seed (init s'abaisse
déjà avant lambdaOf) mais de la DÉ-DUPLICATION du corps adopté entre itérations
dépliées — PRE recréait le knob par itération et ne gardait que le DERNIER ; HEAD n'en
crée qu'UN (0 swap, valeurs identiques ; classe « HEAD dé-duplique », un GAIN — la
promesse ST9 vaut pour les scripts à corps-bloc NON-dépliés ; loop/until = consigné
précis, la direction durable clé-par-occurrence couvrira).

#### Round R20 (Opus, adversarial — 3 findings, TOUS payés ; ~43 000 programmes, ~112 000 compilations sur 6 arbres)

Le dernier coin : la CLASSIFICATION perdait encore des preuves. Le fixpoint de design est
gravé — **chaque échec préserve son ÉVIDENCE de genre, chaque sonde reçoit le contexte
RÉEL, chaque ternaire échoue vers les CAUSES** :

- **F-1 HIGH** — `classifyBrokenApply` liait TOUS les params à na : le triage déjà fait
  (rails fn !) était jeté — un corps rendant un PARAM-FONCTION était classé données,
  la faute A11 réelle AVALÉE (compilation muette [NaN…]). PAYÉ : `classifyApplyShape`
  reçoit inner/innerStr/innerFn RÉELS ; seuls les slots cassés/absents prennent le
  placeholder na. Loi FN-R20-F1.
- **F-2 HIGH (régression vs R18 — 414 programmes ; violation D-A8)** — la marche
  tolérante traitait un bind fn-CASSÉ comme « absent » : le résultat qui le nomme
  retombait 'data' → cst(na) MUET d'une fonction (l'infer refusait, le dag abaissait).
  PAYÉ : la marche PRÉSERVE L'ÉVIDENCE — bind fn-cassé ⇒ SENTINELLE fn (lam à corps =
  la RHS même : ré-appliquée elle re-casse ⇒ null ⇒ FN, sûr par le ternaire inversé) ;
  bind données-cassé ⇒ placeholder na (rail donnée) ; les 2 sites d'appel passent
  `from = bi` (la marche re-dérive l'évidence du bind d'entrée) ; scopedLetFn pareil
  (sentinelle au corps / placeholder). Loi FN-R20-F2 (2 niveaux + D-A8 + let).
- **F-3 MED** — le callee-SEL rendait {data:null} EN DUR sur arg cassé (jamais
  classifié). PAYÉ : placeholder na + le SEL APPLIQUÉ sous sonde dit le genre (même
  patron que la feuille). Loi FN-R20-F3 (HO-na + callee direct).

Constats R20 gravés sans finding : atLambda 245 + 63 cellules 0-divergence (les 6
écarts vs T18 = le fix R19 F-1 voulu) ; la symétrie infer du gate `_` est structurelle
(le funnel ne voit pas defs = le miroir exact d'atLambda) ; marche tolérante : effets
orphelins → DCE, canaux annexes ≡ T18 ≡ PRE, coûts PLATS, ré-entrance saine ;
placeholders na : 0 faux refus sur 11 corps ; belt décimale ≡ jumeau ≡ PRE (660
programmes de position) ; loi d=30 validée au chrono (sain 11 ms, mutant ≈ 2 h) ; fuzz
36 000 × 3 arbres 0-throw 0-H≠T18 ; corpus 39/39 byte-identiques ≡ T18 ; éditeur 9 256
appels 0-throw ; PACK 11 programmes 0-anomalie. ASYMÉTRIE ST8 re-confirmée et
DOCUMENTÉE (pas un finding) : à une position lambda, un corps COMPOSITE `_`-mentionnant
capture le rail fn-BIND mais pas le rail DEFS — les deux étages d'accord, résiduel ST8
(le bind-fn de `_` est une liaison VIVE locale ; le def est global — la distinction
suit le patron des rails, gravée au §3).

#### Round R21 (Opus, adversarial — 3 findings, TOUS payés ; ≈18 800 programmes, ≈40 000 compilations sur 5 arbres [HEAD, HEAD-instrumenté, T19 = 99f0ceaa4, T19-instrumenté, PRE], 9 880 appels éditeur)

Les trois tombent dans les TROIS hunks fonctionnels de R20 (71 lignes) et nulle part
ailleurs — revue-du-fix au sens strict. Le coin classification atteint sa forme finale :
**l'évidence est PASSÉE (jamais re-dérivée), la sentinelle a une sémantique
d'APPLICATION (données), le triage ne s'arrête JAMAIS avant la fin des slots.**

- **F-1 MED** — la sentinelle fn (R20 F-2 : lam params:[], corps = la RHS) sur-classait
  FN toute APPLICATION du bind cassé : arité 0 ⇒ « arguments en surplus » ⇒ null forcé ;
  un bloc infer-clean dont le résultat APPLIQUE le bind (z9(close), z9(), curry, if)
  était REFUSÉ (+ cause parasite « hors tranche ») là où T19/pré-R20 compilait
  na-avec-causes — 60/110 cellules du finder, bloc ET let. Violait « le résultat dit le
  genre » (R18 F-2) : une application n'est PAS la fonction. PAYÉ : clé partagée
  `BROKEN_FN_SENTINEL_KEY` + `brokenFnSentinel()` ; les DEUX portes d'apply
  (`applyDagFnToVal`, `applyDagLeafFromVals` — le bras de sel) la reconnaissent et
  rendent {data: cst(na)} SANS évaluer le corps ; nommée NUE elle reste FN (D-A8/R20-F2
  tenus : les cellules bare restent refusées). Loi FN-R21-F1 (2 portes + let +
  causes-hors-bras-mort).
- **F-2 HIGH (8e strate du 2^d)** — from=bi nu (R20) : la marche RE-sondait le bind
  d'entrée que l'appelant venait de sonder ⇒ T(d)=2·T(d−1) — 2^(d+4)−2 appels
  dagFnValueOf comptés (instrumentation déterministe), ≈4 s à d=16 sur 366 caractères,
  l'infer PLAT (strate purement dag), frappe aussi des programmes qui COMPILENT. PAYÉ :
  paramètre `entry` — l'évidence CONNUE ('fn' | 'data') est PASSÉE et SEEDÉE (miroir
  exact des deux bras cassés de la marche), la re-sonde meurt. d=30 : 1,3 ms les deux
  chaînes. Loi FN-R21-F2 (chaînes fn-cassée + données-cassée d=30 — le kill du mutant
  est le CHRONO).
- **F-3 HIGH (l'autre moitié de R20 F-1)** — la boucle de liaison SORTAIT au premier
  arg données-cassé : les slots SUIVANTS jamais triés ⇒ placeholder na sur un
  arg-LAMBDA écrit dans la source ⇒ le genre dépendait de l'ORDRE des paramètres —
  (g,k) refusait avec la cause VRAIE, (k,g) compilait cst(na) MUET d'une fonction
  (unsup=[] sous bras mort, D-A8) ou à cause générique hors bras mort. PAYÉ : le triage
  CONTINUE après la cassure (le slot cassé reste hors rails → placeholder au classify ;
  les suivants prennent leurs rails RÉELS), aux DEUX boucles (args + défauts du leaf).
  Loi FN-R21-F3 (miroir ordre-inversé de FN-R20-F1 + arité 3 + sain).

Constats R21 gravés sans finding : données pures ≡ PRE 7 200 programmes 0-divergence ;
mixte HEAD ≡ T19 3 000 0-divergence ; byte-identité des dags co-compilés 1 089 0-≠ ;
éditeur 9 880 appels 0-throw ; A14 2-applies = 2 clés ; I7 0-rouge sur fn-vives ;
occurs/curry/live/FG/@clock tenus ; sentinelle : AUCUNE fuite hors de la marche, aucune
double-émission (656 refus audités). Post-fix re-vérifié PAR EXÉCUTION (orchestrateur) :
finder 210 → 8 divergences = les bare voulues SEULES ; fuzz mixte → 158 divergences en
2 classes TOUTES H-refuse-cause-vraie/T19-compile-na-muet-d'une-fn (la direction D-A8
gravée : makers `mk9(cassé)` nommés nus, apply fn-cassé en position callee ; les
enveloppes `if na` relèvent du consigné R8 « deux bras fn-cassés ») ; causes des 656
co-refusés : la seule classe ≠ = A11 GAGNÉE ; défauts de params = LITTÉRAUX seuls
(grammaire) — la branche défauts-cassés du leaf est un miroir durci NON-exprimable
aujourd'hui, pas un doc-gap.

#### Round R22 (Opus, adversarial — CLEAN, 0 finding ; ≈66 000 programmes, ≈170 000 compilations sur 6 arbres, 137 040 appels éditeur — LE PREMIER ROUND CLEAN DE LA CAMPAGNE, streak 1/2)

Méthode décisive du round : un arbre `HEAD-sans-seed` (seed `entry` NEUTRALISÉ) prouve
l'équivalence seed ≡ re-dérivation par différentiel (7 050 programmes, 0 divergence —
verdicts, valeurs, hasLive, sinkLive, multiset de causes, registre failedBinds), avec
CONTRÔLE DE NON-VACUITÉ : sans le seed le 2^d ressuscite (×574 à d=16, ×613-675 à
d=18) — le harnais aurait vu le bug, le zéro est significatif. Re-joué par
l'orchestrateur : p04 0/900, p32 ×574-675, p15-order 0/1532.

Constats gravés : sentinelle CONFINÉE par instrumentation (compteurs : 0 hit hors
sonde sur 7 960 programmes + 8 cellules ciblées ; 0 message parasite [arité-0,
auto-application, surplus] sur 4 080 — le confinement repose sur l'invariant « une
sentinelle n'existe que dans une fermeture probeFn à save/restore de fnEnv » et sur le
fait qu'aucune classification ne RETOURNE de DagFnVal) ; invariance À L'ORDRE
exhaustive (1 532 cellules : arités 2-3 × multisets {bd,bf,gf,gd,sv} × permutations ×
corps-rendant-chaque-slot — 0 groupe non-invariant) ; coûts LINÉAIRES prouvés au
compteur (2d+5 appels dagFnValueOf) et au chrono ; knobs/live/formingGstar des args
tardifs ≡ T20 ≡ T19 (pas de knob fantôme, témoin R9-F1 conservé) ; cst(na) de la porte
consommé à 270 positions exigeantes (décimal digits, meas, fenêtre, delay…) : 0 dag
forgé ; bras porteurs de MARQUEURS (Map/vec/record × cond {1,0,na,runtime}) : 64
cellules 0-forgé 0-≠ ; masse H/T20/T19/PRE : toutes les divergences = les classes
D-A8/R21-F1 gravées §3, 0 « les-deux-compilent-mais-diffèrent », 0 cause manquante
(A11 présente 288/288), 0 throw ; données pures ≡ T19 ≡ T20 (248/248) ; byte-identité
co-compilée 4 arbres (PRE compris) ; A14 2-applies = 2 clés sur les routes neuves
(9 cellules) ; éditeur 137 040 appels 0-throw ; lois R19-R21 ré-exécutées 12/12.

CONSIGNÉS R22 (hygiène, PAS des findings — gravés §3 pour b/c/d) :
1. `applyDagResolved`/`applyFnCallSiteDag` (mode-NŒUD) n'ont PAS de porte sentinelle
   et la clé est PARTAGÉE (collision dagLamStack théorique entre deux sentinelles).
   Aujourd'hui INERTE ET PROUVÉ TEL. **INVARIANT à préserver : jamais installer une
   sentinelle hors d'une sonde probeFn** — un futur site qui le ferait verrait
   « attend 0 paramètre(s) » / « auto-application » à la place des vraies causes.
2. Un arg fn-CASSÉ COUPE le triage (return null — refus cause-vraie, côté sûr D-A8)
   là où un données-cassé CONTINUE (R21 F-3). Asymétrie ASSUMÉE (code pré-R20),
   invariance à l'ordre intacte (1 532 cellules).

#### Round R23 (Opus, adversarial — CLEAN, 0 finding ; ≈22 000 programmes / ≈60 000 compilations sur 4 arbres, 169 744 appels éditeur — DEUXIÈME CLEAN CONSÉCUTIF : STREAK 2/2)

Mandat d'ORTHOGONALITÉ tenu (inventaires R21/R22 lus, zéro duplication) : territoire
NEUF = `match`/gardes/alternances S3/ctor Q4b × fn (28 cellules) · **CANVAS/SCÈNE**
(scene{}, for-in S2, prims, tween, binder — jamais balayé R1-R22 : 51 cellules,
dag-forcé byte-identique au jumeau donnée, loi F portée au canvas) · matrice B des
REFUS NOMMÉS : **663 cellules** (17 routes × 39 ceintures D-A8 × 2 étages — 0 refus
muet, 0 throw, 0 abaissement hors-jumeau) · **les 30 sites lambdaOf** × 8-13 routes
(361 cellules, 0 asymétrie, I7 vert) · chaînes D14/sv-ride/décimaux 5-digits (62
paires) · 60 barres à RUNS de na (corpus fn-vif neuf, interp ≡ wasm) · fuzz ORTHOGONAL
19 874 programmes (9 causes de cassure NEUVES [projection/unbound/arité/étiquette/
series/@/bloc/let/occurs — pas le A11 de R21-R22] × 23 consommateurs neufs × 3
arbres : 0 throw, 0 refus muet, 0 I7 rouge, 0 ≠T19, 0 ≠T20) · attaque CIBLÉE du
consigné R22 #1 (26 formes construites pour atteindre expr() avec une sentinelle en
fnEnv : 0 message parasite, causes vraies) · **12/12 affirmations chiffrées du
journal §9 RE-EXÉCUTÉES et reproduites · 16/16 commentaires des hunks P1-a vérifiés
par exécution (0 mensonge)** · non-vacuité prouvée DANS LES DEUX SENS (le harnais
voit la divergence connue R21-F3 ; 9/11 routes de la matrice HO refusées sur PRE =
la machinerie NEUVE est bien exercée). Re-joué par l'orchestrateur : p07 journal
12/12, p29 sentinelle 0-parasite, p16 shard 3 711 progr. 0-anomalie.

Constats R23 (filtrés §3, gravés) : dérive documentaire CORRIGÉE au sceau (D-A6.5 :
`hoFnOf` n'existait pas — lambdaOf garde son nom et rend {apply} sur applyDagFn ; 30
sites, pas 21 ; substance prouvée vraie) · nuance D-A5 gravée (au callee NOMMÉ le
check historique tire via userCall ; le fn-flavored ne tire qu'hors callee nommé —
les deux étages refusent) · classe « dag-forcé seulement » : le DAG calcule
`y(fac)(n)` (niveaux CONST-FOLDÉS, ceinture effective n ≥ 20) là où l'infer refuse
(niveaux symboliques > 32) — identique T19/T20, refusé en production, §7.1 + FN-C4
veulent Y refusé · guides non-littéraux droppés (aucune valeur-fn dans les octets,
byte-identique ×4 variantes) · WarnDeadArm perdu sur bras mort à apply cassé ≡ jumeau
donnée · CSE : 2 blocs cassés identiques = 2 causes infer (par site) / 1 dag
(dé-dupliqué) · destructure : masquage correct du rail fn (D-A6.1).

#### 🏁 SCEAU P1-a — 2026-07-27

**La tranche P1-a est SCELLÉE : 2 rounds CLEAN consécutifs (R22 ≈66 k programmes/6
arbres + R23 ≈22 k/4 arbres orthogonal), après 23 rounds adversariaux Opus et 80
findings payés (R1-R7 : 36 ; R8-R21 : 44), 137 lois FN-*, 2 statués owner (ST8, ST9).**
Architecture finale : sonde d'évaluation D-A2″ à QUATRE états ({fn | 'data' |
{data: nœud} | null}), adoption du {data} aux 8 strates (le 2^profondeur mort :
peek R1, dag R11/R12, cellule If R13, HO-dag R14, fold-marker R16, sel appliqué R17,
INFER R18, marche de classification R21), classification-par-ÉVIDENCE (sentinelle fn
à sémantique d'application, placeholder na, seed `entry`, triage complet — l'ordre ne
change pas le genre), occurs par fermeture, capture-snapshot, `_` ST8 aux deux
étages. Gates du sceau (source = commit R21 `f90a8618c`, inchangée depuis) :
fns 137/137 · test:flux 3173/0 fail · check 15133 pass/0 fail · mutate
--changed=4377acc96 = 146 killed + DG-guard4 doc-gap attendu / 0 invalid / 100 %.
**Contreseings owner : DONNÉS 2026-07-27 (« ok continue » sur la liste des 3 points,
périmètre explicité au même tour).** Périmètre contresigné : le sceau lui-même · les
consignés §3 du handoff (direction D-A8 des divergences vs pré-P1-a, consigné R8
deux-bras-fn-cassés, asymétrie ST8 fn-bind/defs, invariant sentinelle-sous-sonde R22,
asymétrie fn-cassé-coupe-le-triage, classe Y dag-forcé R23) + D-A9 · le GO trunk +
tranches b ∥ c. Le push protocolaire trunk suit immédiatement (ce commit voyage
avec).

#### P1-b — la lecture `_`-implicite aux positions d'ARGUMENT (implémentée 2026-07-27, D-B1/D-B2 — EN REVUE, sceau 2-CLEAN à venir)

As-built minimal, le contrat (NOTES-fns-P1bcde) tenu à la lettre :
- **UN wrapper par étage**, appelé aux positions d'ARGUMENT seules :
  `synthArgFnCapable` (infer) — 3 sites, la TOTALITÉ des routes d'appel (userCall
  def-args ; applyFnCallSite sel + lam — les callees Ident/Member/expression y
  funnellent tous) ; `dagArgFnProbe` (dag) — 4 sites (inlineDefCall, triage
  d'applyFnCallSiteDag, les 2 boucles d'applyDagFnToVal). Le prédicat (amendé au
  paiement b-1) : `mentionsUnderscoreFreeArg(e)` — la liberté honore les DEUX binders
  de `_` (paramètre d'Arrow ET position d'argument à spec-lambda imbriquée, via
  HO_LAMBDA_ARG_INDICES dérivée des tables Sig [SSOT] + supplément câblé cité ;
  Member-UFCS = args sautés en bloc, conservateur) + `_` NON-LIÉ aux rails d'env
  + **le rail defs R19 F-1** (une position d'argument n'est PAS une position lambda :
  un `def _` y est un nom ordinaire qui GAGNE).
- La lecture = `lam{params: ['_'], body: e}` sous SNAPSHOT — la MÊME création que
  l'Arrow écrite à la même position ⇒ **byte-équivalence prouvée** (spans neutralisés,
  loi FN-B3, def-arg ET lam-callee).
- **D-B2 : ZÉRO changement aux positions à spec** — le funnel lambdaArg route déjà le
  `_`-libre vers le wrap legacy AVANT le peek (garde 7953, pré-existante) ; aucune clé
  A14 ne bouge (les suites T8 de l'union gardent les octets).
- Le bind reste ErrUnbound (typo-protection) ; `_` LIÉ ⇒ donnée (les deux étages).
Lois FN-PB1..PB7 (composé/nu/2×`_`/chaîne _.a.b/étiquette · applies lam+sel ·
byte-équiv · garde-fous · portée · binder-T8 · rail defs — préfixe PB : la matrice
historique des refus P1-a possède déjà FN-B*). **Trois décisions de PORTÉE gravées
(loi FN-PB5, prouvées par exécution)** : (1) aux positions IMBRIQUÉES, la position d'argument la plus EXTERNE
capture (`ap9(id9(_ * 2))` = ap9 reçoit λ_. id9(_·2) — miroir du wrap T8 « le corps
entier de la position » ; l'interne voit `_` LIÉ à l'apply) ; (2) SNAPSHOT à la
création (D-A3 : k9 re-lié après ⇒ la lambda voit l'ancien) ; (3) chaque position
d'argument porte SA lambda — `_` n'unifie JAMAIS à travers deux arguments. Constat :
`mk9(2)(_ * 3)` (corps non-HO) refuse NOMMÉ « "+" sur une valeur-FONCTION » — la
lecture s'applique, le corps juge (voulu).

**Round b-1 (Opus, adversarial — NOT-CLEAN : 1 HIGH, 1 MED, 1 LOW ; ~8 500 programmes
sur 2 arbres, oracle pré-b octet-à-octet) — PAYÉ 2026-07-27 :**
- **HIGH-1** : le scan de liberté était AVEUGLE au binder T8 — une position d'argument
  AVALAIT un wrap imbriqué (`avg9(vec.map(w9, _ * 2))` : pré-b [NaN,NaN,10,10.67],
  post-b REFUSÉ ; 11/11 verbes à spec régressaient en imbrication, 16 régressions au
  fuzz, invisible pour test:flux — 0 chaîne du repo ne combinait wrap+def). PAYÉ :
  `mentionsUnderscoreFreeArg` (ast) — le scan honore les DEUX binders : il ne descend
  ni sous un Arrow liant `_` ni dans un argument à spec-lambda (index dérivés des
  tables BUILTINS/NAMESPACES = SSOT + supplément câblé scan/stateful/agg/groupBy/
  groupedRolling/sortBy/rankBy/top/toMap, chacun cité) ; Member-UFCS/projections =
  args sautés EN BLOC (conservateur, ≡ pré-b) ; les positions DONNÉES des verbes HO
  et les builtins scalaires COMPOSENT (`ap9(nz(_) + 1)` = 4 ; mixte seed-`_`/step-
  spec'd = [NaN,13]). Lois FN-PB6.
- **MED-2** : le gate d'argument omettait le rail defs gravé R19 F-1 — `def _` +
  `ap9(_)` = VALEUR FAUSSE MUETTE (4 → 3, I7 vert des deux côtés). PAYÉ :
  `!defs.has('_')` aux deux wrappers (une position d'argument n'est pas une position
  lambda — le def gagne, ST8/R19 cohérents ; la phrase contraire de l'as-built
  initial était FAUSSE, corrigée ci-dessus). Lois FN-PB7.
- **LOW-3 CONSIGNÉ** (pré-existant, pas payé) : `let (_, b9) = (4, 5) in ap9(_ * 2)`
  = F1 infer-clean/dag-null « hors tranche » — la MÊME F1 existe pré-b avec une Arrow
  explicite : elle appartient au let-à-motif-parenthésé, la lecture `_` ne fait qu'y
  donner accès. Payable si un round la paie.
Constats b-1 conservés : byte-compat spec'd 0-divergence sur ~6 600 programmes
(A14/meas/décimal/live/conteneurs), équivalence-Arrow 140 paires, miroir infer⟺dag
0-F1-propre, I7 vert, coût plat, éditeur 835 préfixes 0-throw, audit des 7 sites
(défauts = non-exprimables). Post-paiement re-vérifié PAR EXÉCUTION : F1/t3 (22
cellules 0-div)/fuzz2 (0 régression)/F3/t6 morts ; suite 144/144.

**Round b-2 (Opus, adversarial — NOT-CLEAN : 1 HIGH, 1 MED ; ~6 500 programmes fuzz +
927 corpus-octets + audit indépendant des 29 sites lambdaArg) — PAYÉ 2026-07-27 :**
- **HIGH-1** : la carte HO_LAMBDA_ARG_INDICES n'était PAS exhaustive — le namespace
  `opt` est VIDE dans NAMESPACES (ses règles vivent dans optCall) : la dérivation ne
  produisait rien et le supplément l'omettait ⇒ les 6 positions lambda d'opt.*
  (bisect[0], newton[0,1], minScalar[0], gradDesc[0,1]) restaient des proies — 25
  régressions compile→refus mesurées (la classe b-1 revivait). La phrase « chacun
  cité » de l'as-built était FAUSSE. PAYÉ : les 4 verbes opt au supplément (index
  re-vérifiés par lecture d'optCall par l'orchestrateur). Loi FN-PB8. L'audit b-2
  clôt l'énumération PAR CONSTRUCTION : le wrap T8 n'existe qu'à lambdaArg, les 29
  sites sont reliés à leur surface, opt était la seule hors carte.
- **MED-2** : isApplyCallee ignorait UNSHADOWABLE sur la branche ENV — une LIAISON-fn
  homonyme (map/scan/loop/fold/stateful) désarmait le skip alors que l'appel reste
  résolu au BUILTIN (D-A6.2) ⇒ wrap avalé, symétrique aux 2 étages (0 F1). PAYÉ :
  le garde UNSHADOWABLE en TÊTE des deux classifiers. Loi FN-PB9 (+ contrôle
  shadowable : la liaison gagne ET ses args lisent le `_`).
- CONSIGNÉS b-2 (pré-existants, hors tranche) : dag-forcé CRASH sur arité-manquante
  (opt.gradDesc 3-args, groupBy label+clé — THROW identique sur pré-b, Arrow
  comprise) — payable par un round de leur territoire ; sur-skips INERTES agg:[1]/
  toMap:[0] (un sur-skip = pré-b, ne peut pas régresser).
Constats b-2 conservés : 927 programmes-octets 0-divergence (template-literals
compris, que b-1 sautait) ; 28 cellules par-entrée de la carte 0-div ; aucun
paramètre optionnel ne précède une position lambda (audit mécanique) ; rail defs 15
cellules 0-div ; classifiers 17 cellules 0-F1 ; I7 22 cellules bit-à-bit ; A14
équivalence-Arrow à l'octet ; éditeur 814 préfixes 0-throw ; perf ratio 1,002
(pathologique d=128×400 : 2,1×, borné, consigné). Post-paiement re-vérifié PAR
EXÉCUTION : opt.bisect ≡ PRE (2.000000476837158), newton 2-lams [2,2], map/scan
liés-fn ≡ PRE, shadowable [42,42] ; suite 146/146.

**Round b-3 (Opus, adversarial — NOT-CLEAN : 1 HIGH, 2 LOW ; 5 321 fuzz + 1 628
corpus-octets + 17 cellules conteneurs) — PAYÉ 2026-07-27 :**
- **HIGH-1** : le scan croyait qu'un NOM de namespace EST un namespace — un receveur
  OMBRÉ (`tree = Tree.node(close)` + `s9(tree.map(_ * 2)…)`) sortait du skip-en-bloc
  UFCS : 9 régressions compile→refus (tree/Map/Set/Deque/Tree ; hoIdx aux index de la
  forme NAMESPACE ≠ UFCS, et les méthodes conteneurs vivent dans le dispatch — comme
  opt dans optCall). Mes deux `isNamespace` étaient la 3e/4e copie NOM-PUR d'un
  prédicat dont la version SHADOW-AWARE existait (infer.nsReceiverLive D16-F1 ;
  dag.nsReceiverName) et dont le commentaire dénonçait EXACTEMENT cette classe
  (« seconde vérité »). PAYÉ : réutilisation verbatim — infer passe nsReceiverLive ;
  dag extrait le cœur nom-basé `nsNameLive` (une vérité, deux appelants). Loi
  FN-PB10 (+ contrôle namespace non-ombré). L'affirmation b-2 « énumération close
  par construction » est AMENDÉE : elle énumérait les SITES lambdaArg (exact), pas
  les FORMES DE SURFACE qui y mènent (namespace vs UFCS-ombré, index différents).
- **LOW-3 PAYÉ** : `_` en position de CALLEE n'était pas une mention (le gate T8 le
  voit, le scan non) — `hof9(_(3))` restait ErrUnbound. PAYÉ : une ligne au scan
  (callee-Ident `_` ⇒ mention, miroir T8) — `hof9(_(3))` = λ_. _(3) = [4,4] ; le
  refus donnée est NOMMÉ. Loi FN-PB11.
- **LOW-2 CONSIGNÉ** : le skip est positionnel sur l'index ÉCRIT — une étiquette
  policée AVANT la lambda (opt.bisect(maxIter: 20, _ - 2, …)) déplace la cible :
  cause dérivée (« sur une valeur-FONCTION ») au lieu de la cause vraie (étiquette
  inadmissible). REJ→REJ des deux côtés, NON-escaladable (prouvé : OPT_ARG_NAMES
  positionnel, builtins HO refusent toute étiquette, groupBy label-avant-lambda
  crashe déjà sur PRE) — indexer la position RÉSOLUE attendrait une friction réelle.
- Consigné hors-tranche (re-confirmé) : groupBy étiquette-avant-lambda THROW
  identique sur PRE, Arrow comprise (classe crash dag-forcé arité-manquante b-2).
Constats b-3 conservés : corpus sans-`_` 1 628 programmes 0-divergence-octet ; fuzz
5 321 → 17 régressions TOUTES HIGH-1, 0 valeur fausse, 0 F1, 0 throw neuf ; opt 14/14
≡ PRE et bornes-données COMPOSENT byte-équivalentes ; UNSHADOWABLE 25 cellules 0-F1 ;
I7 17/17 bit-à-bit ; éditeur 673 préfixes 0-throw ; `_`-objectif cassé 6 cellules ≡
jumeau-Arrow ; occurs/ErrTotalRec sains ; perf 1,12-1,37 borné ; F1 toUnit
pré-existante (jumeau Arrow identique). Post-paiement re-vérifié PAR EXÉCUTION :
final.mjs ≡ PRE [4,16], t3 = 0 divergence/17, Map/Deque ombrés [4,16],
hof9(_(3)) [4,4] ; suite 148/148.

**Round b-4 (Opus, adversarial — NOT-CLEAN : 1 MED, 1 LOW-à-graver ; ≈15 300
programmes sur 2 arbres, dont 1 847 corpus-octets neufs 0-div et 2 496 cellules
d'ombrage) — PAYÉ 2026-07-27 :**
- **MED-1** : le scan ignorait le TROISIÈME binder de `_` — un let/bloc/destructure
  INTERNE qui lie `_` (`d9(let _ = 3 in _ * 2)` : pré-b [7,7] — une DONNÉE — HEAD
  capturait et refusait ; 20/54 positions, 49 régressions au fuzz, fail-closed
  partout, 0 valeur fausse). Le consigné R4 du gate T8 (« un `_` re-lié par un
  let/bloc interne compte libre ») y est INERTE ; à une position d'argument la
  conséquence était neuve. PAYÉ : le scan honore le binder — la RHS du let voit le
  `_` EXTERNE, le corps/les binds suivants/le résultat sont couverts (Let pat
  ident/record ; BlockExpr en ordre). Le gate T8 garde son consigné (D-B2 : la
  cellule spec'd let-`_` produit le même dag). Loi FN-PB12 (+ contrôles : let
  non-`_` capture toujours ; la RHS voit l'externe). LE LANGAGE A TROIS BINDERS DE
  `_` : Arrow, position-à-spec (wrap T8), let/bloc — le scan les honore tous.
- **LOW-2 GRAVÉ (pas payé — pré-existant, inerte prouvé)** : le shadow-aware n'est
  pas un miroir EXACT sur les TYPES — infer.nsReceiverLive consulte
  types.aliases/records/variants (inexistants au dag) ; un `variant Map` ombre à
  l'infer seul. INERTE hors dag-forcé (2 496 cellules : 0 régression — un programme
  infer-clean exige un receveur-VALEUR, donc dans env au dag, ombrage symétrique) ;
  l'asymétrie est PRÉ-EXISTANTE au routage UFCS (dag.ts:10482) et seulement PORTÉE
  par le scan en dag-forcé. Même famille : un bind `_ = <cassé>` lié-poison à
  l'infer / libre au dag (programme refusé des deux côtés).
Constats b-4 conservés : corpus neuf 1 847 progr. 0-div-octet ; fuzz 10 657 → 49
régressions toutes MED-1, 0 valeur fausse, 0 F1, 0 throw ; `_`-callee 20 routes
cohérentes + byte-équiv 11/11 ; 4e classe cherchée (Member profond, receveur-Call,
ranges, RecordLit, options, motifs, scène) : RIEN ; énumération des surfaces
re-auditée (mat/dist/fin/econ/geom/layout : zéro position lambda) ; A14/T8 0-octet ;
éditeur 761 préfixes 0-throw ; perf 1,00-1,17. Post-paiement re-vérifié PAR
EXÉCUTION : let/bloc/destructure ≡ PRE ([7,7]/[7,7]/[5,5]), capture hors-binder
préservée, spec'd let-`_` intact ; suite 149/149.

**Round b-5 (Opus, adversarial — NOT-CLEAN : 1 MED, 1 LOW ; ≈11 300 programmes,
audit MÉCANIQUE des lieurs contre la grammaire) — PAYÉ 2026-07-27 :**
- **MED-1 (le QUATRIÈME binder)** : le MOTIF-RECORD d'un bras de match (racine OU
  charge de ctor, deepPattern) destructure et LIE `_` — le scan n'avait pas de cas
  Match : `d9(match r9 { {a, _} -> _ * 2 })` (donnée, pré-b [11,11]) refusé
  fail-closed, ET un cas FAIL-OPEN (`ap9(...)` compilait [10,10] en ignorant le
  paramètre là où pré-b refusait nommé). 387/387 régressions du fuzz de cette
  classe, 0 F1 (symétrique). PAYÉ : cas Match au scan — scrutinee = `_` EXTERNE ;
  par bras, un motif liant `_` (record avec champ '_', récursif dans les charges)
  couvre garde+corps ; le motif `_` NU reste un WILDCARD (miroir infer, ne lie
  rien). Loi FN-PB13 (fail-closed + fail-open→parité + charge profonde + wildcard
  + scrutinee). **L'AUDIT MÉCANIQUE de b-5 affirmait l'énumération close contre la
  GRAMMAIRE (Arrow · Let · BlockExpr · spec-T8 · MatchArm) — RÉFUTÉ par b-6 : le
  `for` d'une scène-EXPRESSION est un lieur atteignable manqué. CINQ lieurs (b-6).**
- **LOW-2 PAYÉ (4 lignes)** : l'entête du scan, les 2 wrappers et l'as-built
  disaient « les DEUX binders » (faux depuis b-4) — la classe « la phrase de
  l'as-built était fausse » des rounds b-1/b-2. Corrigés : QUATRE binders.
- CONSIGNÉS b-5 : lieurs de STATEMENT via scene-expression (`for _ in`,
  `repeat N as _`, bind `_`) — INERTES prouvés (PRE ne compile aucune de ces
  formes en argument ; à re-visiter si une scene devient un argument légal) ;
  classe ErrDim-sous-match-de-variant pré-existante (jumeau données identique).
Constats b-5 conservés : fix b-4 tenu (4 630 fuzz + 22 formes combinées 0-régr.,
miroir T8 22 cellules 0-octet, ordre du walk exact) ; corpus réel + neuf 0-div ;
I7 16/16 bit-à-bit ; éditeur 694 préfixes 0-throw ; perf 0,93-1,04 ; re-exécution
de 3 lois + 5 chiffres §9 = 20/20 conformes. Post-paiement re-vérifié PAR
EXÉCUTION : [11,11]/parité-REJ/[11,11]/[6,6]/[14,14] ; suite 150/150.

**Round b-6 (Opus, adversarial — NOT-CLEAN : 1 MED, 1 LOW ; ≈13 500 programmes /
≈30 000 compilations / 17 700 appels éditeur, corpus vierge 7 018 progr.
0-div-octet) — PAYÉ 2026-07-27 :**
- **MED-1 (le CINQUIÈME lieur, FAIL-OPEN)** : le `for` d'une SCÈNE-EXPRESSION
  (ForStmt.binder — une string, le patron exact de BlockBind.name) lie `_` sur ses
  enfants ; sans cas au scan, une scène-argument était lue λ_. scene{…} et le refus
  « valeur de présentation dans l'ANALYSE » DISPARAISSAIT : HEAD compilait [20,80]
  là où pré-b refusait (113/113 divergences du fuzz de cette classe ; l'α-rename
  `_`→`zz` basculait le verdict — la signature d'un lieur non honoré). Mon consigné
  b-5 « lieurs de scène INERTES » avait la prémisse vraie (PRE refuse) et la
  CONCLUSION FAUSSE (l'inertie exige HEAD ≡ PRE). PAYÉ : cas For/Repeat au scan —
  `coll`/`count` voient le `_` EXTERNE, binder `_` couvre le sous-arbre ; Repeat =
  même patron, couvert par symétrie (b-7 : PORTANT, pas inerte — atteignable via
  `;` dans le Block d'une primitive ; la phrase « inerte » était la 4e occurrence
  de la classe « affirmation non re-vérifiée »). Loi FN-PB14
  (fail-open mort + α-rename + témoin au bind). Les CINQ lieurs : Arrow · spec-T8 ·
  let/bloc · motif-record · for-de-scène.
- **LOW-2 PAYÉ** : la phrase de clôture b-5 était FAUSSE (3e occurrence de la
  classe « l'as-built ment ») — amendée en place + les 3 commentaires de code ;
  la leçon est désormais DANS l'entête du scan : « chaque clôture affirmée a été
  réfutée une fois (b-2, b-6) : la liste se RE-VÉRIFIE à tout nouveau nœud liant ».
Constats b-6 conservés : corpus vierge (7 546 littéraux des tests) 7 018 progr.
0-div ; oracle de liberté 1 596 expr. 0-div avec contrôles négatifs MORDANTS ;
fuzz match 1 782 0-neuf (F1 gardé-⇒-ErrTotalMatch pré-existante, 574/574 jumeaux) ;
33 cellules axe-b-5 + 53 d'interactions croisées 0-F1 ; byte-équiv 41/48 (3 = la
séparation VOULUE b-4, 4 = spans d'unsup) ; I7 19/19 ; A14 0-octet ; éditeur
14 838 appels 0-throw + parité HEAD/PRE 1 436 préfixes ; perf plat ; 41/41
affirmations/branches/lois re-vérifiées. Post-paiement re-vérifié PAR EXÉCUTION :
cellule A ≡ PRE (refus présentation), α-rename ≡, témoin bind [2,8] ; suite
151/151.

**VAGUE « SANS-DIFFÉRÉ » (ordre owner 2026-07-27 : « pas de defered, tu fixes ») —
tous les consignés/pré-existants relevés par la série b PAYÉS ou DISPOSÉS d'un coup :**
- **Crashs dag-forcé d'arité manquante (2 causes racines)** : `constOf` BORNÉ (une
  ligne — l'idiome maison `?? -1` des ~40 appelants déréférençait nodes[-1].o dès
  qu'un expr échouait) + garde d'arg manquant à opt.gradDesc/applyF/scalar/iters —
  les deux crashs (« reading 'value' », « reading 'o' ») sont des REFUS nommés.
- **Étiquette-avant-lambda (ex-consigné b-3)** : un label sur un verbe à spec ⇒ skip
  EN BLOC aux 2 branches hoIdx — la cause VRAIE parle (« étiquette maxIter
  inadmissible » au lieu de la cause dérivée de capture).
- **« F1 let-à-motif » requalifiée puis payée** : le programme a 8 erreurs de PARSE
  (la prod est gatée — la F1 n'existait que dans le pipeline tolérant de l'éditeur) ;
  payé par un REMÈDE NOMMÉ au parse (« le motif de let n'admet qu'un NOM ou un
  record — le tuple n'existe pas », patron diagnoseForArrow) + fix bonus : le
  mapping ErrParse de sourceToDag JETAIT e.reason — les remèdes nommés (flèche
  comprise) n'atteignaient jamais la prod.
- **Asymétrie types/rails du shadow-aware** : nsNameLive = le miroir COMPLET
  d'infer.nsReceiverLive (types utilisateur via userTypeNames rempli au run() + les
  3 rails d'env) — la F1 rb-4 (variant Map : infer-err + dag-produit) est morte.
- **ErrDim-sous-match / bras-gardé⇒ErrTotalMatch : DISPOSÉS non-bugs, preuve** :
  sourceToDag gate les erreurs d'infer AVANT lowerToDag (indicator.ts:396) — ces
  classes n'existent qu'en dag-forcé de harnais, inatteignables en production.
- **Round b-8 (court, Opus) : NOT-CLEAN — le SEPTIÈME rail, failedBinds** (un bind
  cassé fait env.delete PUIS failedBinds.set : `_` sortait de tous les rails, la
  cause A11 DISPARAISSAIT et une valeur naissait sur un programme infer-CLEAN —
  violation FN-R10-F2 ; 6/6 cibles, 0/5 contrôles, α-rename 18/21-vs-0). PAYÉ :
  `!failedBinds.has('_')` au gate dag (l'infer n'avait rien à payer — Env garde `_`
  lié-poison). b-8 VALIDE le fix b-7 (39 cellules ctor, byte-identique) et la
  relecture du diff. Incident consigné : mes édits de vague pendant son round —
  l'agent a re-prouvé sur archive pristine (tous ses constats portent sur ae43ccea4).
Lois FN-VAGUE-1/2 + FN-PB16 ; suite 155/155. Régime allégé owner GRAVÉ : trio
complet au sceau/push seulement, rounds courts, c en worktree parallèle (c.1 prélude
FAITE : 24 entrées, renames mots-clés, singletons, spans décalés — verte au 1er
chargement).

**Round b-9 (court, Opus — NOT-CLEAN : 2 findings sur la VAGUE + 1 LOW ; ≈250
compilations + 24 sourceToDag) — PAYÉ 2026-07-27 :**
- **F-1 (régression de vague)** : mon label⇒skip-en-bloc était AVEUGLE — le label
  PRESCRIT `maxIter:` d'opt.* éteignait la composition `_` aux positions DONNÉES
  (7/7 cellules légales perdues, prod-visible). PAYÉ : les labels des namespaces
  POLICÉS sont positionnels-documentaires — `k.labelAt` (OPT_ARG_NAMES) valide
  chaque label À SA PLACE : légal ⇒ skip par index (compose), illégal/déplacé ⇒
  skip en bloc (la cause vraie de policedLabels parle — l'ex-consigné b-3 reste
  payé). Branche Ident (table, labels par NOM) : conservateur inchangé.
- **F-2 (paiement b-8 incomplet)** : le rail failedBinds est VOLATIL — une lecture
  PARQUANTE (`y9 = _` qui échoue) consomme l'entrée et re-parque les causes sous
  l'autre nom : le gate se ré-ouvrait, 18/21 cellules sourceToDag ok=true 0-diag
  (FN-R10-F2 mot pour mot). PAYÉ : drapeau MONOTONE `underscoreBindFailed` (posé
  aux 3 sites failedBinds.set quand le nom est `_`, jamais consommé ; sur-fermeture
  de portée = direction PRE, fail-closed). Cellule parking → refus avec cause.
- **F-3 (LOW)** : l'anti-cascade ne portait que sur la POSE du reason — la prod
  rendait quand même 8 ErrParse (remède en 3e). PAYÉ : quand un remède nommé
  existe, SEULS les remèdes parlent (+ ligne/colonne conservées) — 1 diagnostic.
- Constats b-9 : constOf = borne EXACTE (30 sites `?? -1` relus, 9/9 ex-crashs
  refusent nommément, 0 restant) ; nsNameLive ≡ nsReceiverLive ligne à ligne (42
  cellules, 10 divergences = la F1 refermée, 0 sur infer-clean) ; ancre mutant 1×.
Cellules b-9 ajoutées aux lois FN-VAGUE-2/FN-PB16 ; suite 155/155.

**Round b-10 (court, Opus — NOT-CLEAN : 1 MED, 2 LOW ; 1 310 cellules labelAt +
26 drapeau, 4 arbres, mordant prouvé 14 cellules ressuscitées) — PAYÉ 2026-07-27 :**
- **F-1 (MED)** : mon anti-cascade b-9 était payée à UNE des DEUX surfaces — l'ÉDITEUR
  (lang-service.analyze, le moteur des diagnostics live) rendait toujours la cascade
  (1 vs 9, + format sans ligne/colonne). PAYÉ : `presentableParseErrors` dans
  parse.ts — la VÉRITÉ UNIQUE des deux consommateurs (sourceToDag ET analyze), même
  format. Les surfaces convergent (3 ≡ 3 sur la cellule mixte).
- **F-2 (LOW)** : le filtre était GLOBAL-fichier — une VRAIE erreur d'une autre ligne
  était avalée dès qu'un remède existait ailleurs. PAYÉ : règle PAR-LIGNE (un remède
  fait taire les sans-reason de SA ligne seulement). Loi : l'erreur réelle hors
  ligne-remède reste audible (le `+` pendant surface ligne 2 — assertion pinnée sur
  le réel après une première version fausse de MA loi, corrigée).
- **F-3 (LOW éditorial)** : mon champ b-9 détachait les JSDoc de nsNameLive (prouvé
  via l'API ts par l'agent) — replacé au-dessus, docs re-attachées ; nit
  labelsOk→labelAt corrigé.
- **Consigné b-10 PAYÉ dans la foulée** : underscoreBindFailed entre dans le
  snapshot des sondes (miroir failedBinds, leçon R15 F-3 — le chemin repeat
  poly-plan réentrant le rendait atteignable en théorie).
- Constats b-10 : labelAt CLEAN (1 310 cellules ≡ pré-vague, miroir exact de
  policedLabels, Object.create(null) sans pollution proto, 0 collision de champs) ;
  drapeau CLEAN (26 cellules, la sur-fermeture locale N'EST PAS atteignable — les 3
  sites vivent dans lowerTopStmt ; étanchéité inter-compilations 3 tours).
Suite 155/155 (avec la loi par-ligne).

**Round b-11 (court, Opus — NOT-CLEAN : 4 findings, TOUS sur mes paiements
b-9/b-10 ; 4 959 préfixes 2-surfaces 0-divergence par ailleurs) — PAYÉ 2026-07-27,
régime full-rigor owner appliqué (un paiement, complet, contrefactuels + 2 surfaces
+ API ts + relecture du diff) :**
- **F-1 MED** : le `break` de diagnoseLetTuplePat (posé sous le régime global)
  laissait la 2e occurrence SANS remède — sa cascade sortait brute (1→11, 1→21,
  dont des « syntaxe invalide » sur des lignes VALIDES). PAYÉ : un panneau PAR
  LIGNE de construct (done-set). Contrefactuels : 11→2, 21→3, tous nommés.
- **F-2 LOW-MED** : la LIGNE est un faux proxy du « même construct » (un let-tuple
  étalé sur 2 lignes fuyait 6 cryptiques). PAYÉ : la zone d'un remède = le
  STATEMENT top-level qui le contient (spans du Program abaissé — l'abaissement
  tolérant sur arbre d'erreur, que l'éditeur fait déjà, ajouté au chemin d'erreur
  de sourceToDag) ; la ligne reste le REPLI. Multi-ligne : 7→1.
- **F-3 LOW** : MA restauration de sonde était à moitié faite — probeDataDiscarded
  capturait savedUBF sans jamais restaurer (noUnusedLocals off : tsc muet). PAYÉ :
  restauration au 2e site ({data} ⇒ tout restauré, drapeau compris). Et MA théorie
  « repeat poly-plan réentrant atteignable » est RÉFUTÉE par l'agent (la
  scène-expression n'admet que `for`) — le commentaire dit désormais la vérité :
  défense préventive, chemin inexistant aujourd'hui.
- **F-4 LOW** : MES JSDoc étaient à moitié re-attachées (underscoreBindFailed
  portait encore la doc de nsReceiverName). PAYÉ : chaque symbole porte SA doc —
  VÉRIFIÉ PAR L'API ts (1/1/1), plus jamais à l'œil.
Constats b-11 conservés : vérité-unique 2-surfaces SOLIDE (4 959 préfixes 0-div,
0 throw), filtre pur/idempotent/copie, warnings intacts, quick-fixes bornés, coût
0,07-0,17 ms, loi b-9 F-2 tient. Cellules C1-C5 re-prouvées par MOI sur les 2
surfaces ; suite 155/155.

**Round b-12 (court, Opus — NOT-CLEAN : 2 findings, tous deux sur MA zone-STATEMENT
b-11 ; 2 168 programmes anti-throw + 256 cellules de zone) — PAYÉ 2026-07-27 par
RÉVERSION RAISONNÉE + doctrine gravée :**
- **F-1 MED→HIGH** : sur un arbre cassé, lowerProgram récupère souvent UN statement
  couvrant TOUT le fichier (152/256) — ma zone ressuscitait le filtre global-fichier
  payé en b-10 : 41 % du corpus AVALAIT la vraie faute d'un autre statement (la L5
  réelle invisible). **F-2** : « la ligne reste le repli » était FAUX (repli choisi
  par REMÈDE, borne demi-ouverte, cascade post-stmt.to) — pré=1 → HEAD=7 mesuré.
- **PAYÉ : RÉVERSION à la règle PAR-LIGNE pure** (l'état b-10) — les DEUX variantes
  de zone (statement, statement∪ligne testée en contrefactuel par l'agent) avalent
  en silence ; la par-ligne n'a AUCUNE perte silencieuse mesurée sur b-9..b-12.
  **DOCTRINE GRAVÉE (entête de presentableParseErrors) : du BRUIT, jamais du
  SILENCE** — l'imperfection assumée : un construct multi-ligne laisse sa cascade
  visible (7 diags, parité pré-b-11 exacte, loi pinnée). Le lowerProgram du chemin
  d'erreur prod DISPARAÎT (surface réduite).
- **Consignés b-12 PAYÉS dans le passage** : done-set pour diagnoseForArrow (6-8
  panneaux identiques par ligne → 1) ; le let COUPÉ (`let (a9,`⏎`b9)`) se remédie
  par fenêtre CONTINUATION-ONLY (la ligne précédente ne compte que si elle finit en
  virgule pendante — la première version sur-appliquait, resserrée sur dump B12-1).
- Constats b-12 conservés : b-11 F-1/F-3/F-4 CLEAN (done-set, restauration 2-sites
  + réfutation repeat confirmée 115 cellules, JSDoc 1/1/1) ; 0 throw sur 2 168
  programmes brutaux ; coût 1,01-1,08.
Cellules B12-1..7 re-prouvées par MOI sur les 2 surfaces (faute L2/L5 VISIBLE avec
1 remède, cascade post-stmt 1, 2-occ 2, let-coupé remédié, forArrow 1/ligne) ; loi
multi-ligne re-pinnée sur le dump COURANT (7) après une assertion écrite sur un
dump périmé — attrapée par la suite ; suite 155/155.

**Round b-13 (court, Opus — NOT-CLEAN : 1 LOW ; LA RÉVERSION EST VERTE : code
byte-identique à b-10 hors commentaires, 0 ligne muette sur 996+2 500 sources × 2
surfaces vs 3 oracles, perf 0,97-0,99× vs b-11, filtre pur/idempotent, 0 throw
/ 466 préfixes) — PAYÉ 2026-07-27 :**
- **LOW** : ma fenêtre continuation-only créait un panneau DOUBLON (L1 remédiée ET
  L2 re-remédiée par la virgule pendante — 36/72 paires) qui FILTRAIT les brutes
  VRAIES de L2. PAYÉ : la fenêtre ne s'ouvre pas si la ligne précédente est déjà
  remédiée (!done.has(e.line-1), le remède chiffré par l'agent : +1 brute sur 2
  cellules légitimes, le cas payé intact). B13-1 : 4 diags ≡ b-10, brutes L2
  audibles ; loi pinnée.
**Round b-14 (court, Opus) : ✅ CLEAN — LE PREMIER DE LA SÉRIE b. STREAK 1/2.**
La loi RÉELLE du garde b-13 identifiée et cohérente (« jamais la même phrase sur 2
lignes consécutives » — cross-famille : les 2 remèdes différents parlent, 3/3
prouvés ; commentaire précisé) ; ordonnancement des erreurs prouvé (2 seuls push,
ordre document) ; parité b-10 20/20 constructs coupés ; corpus réel 814 préfixes
0-muette prod≡éditeur 814/814, 25 remèdes vivants ; fuzz 3 000 0-muette ; surface b :
20/20 byte-compat pré-b + 180 paires Arrow-vs-`_` (165 byte-id, 15 = le sur-skip
conservateur documenté, refus nommé ≡ pré-b) ; rails 5-formes fail-closed +
étanchéité inter-compilations ; mat.eigSym (table MAT jamais échantillonnée) : la
lecture fire avec le label prescrit. Constat de méthode : le différentiel
corpus-entier est sans mordant pour `_` (aucun `_`-argument au corpus) — le mordant
vit dans les paires et les rails.

- Constats b-13 : GAIN non-consigné du done-set (2 familles sur une ligne → les
  DEUX parlent, là où b-10 n'en rendait qu'une ×9) ; consigné mineur accepté (2
  for-arrow sur UNE ligne → la 2e collection n'est plus nommée — même famille,
  même remède) ; les gardes commentaire/chaîne prouvées sur le bon segment par
  asymétrie ; 4/6 assertions de la suite b-12 DISCRIMINANTES vs pré-b-12.
Suite 155/155.

**Round b-7 (Opus, adversarial — NOT-CLEAN : 1 MED, 1 LOW ; ≈19 000 programmes /
≈39 000 compilations sur 3 ARBRES [dont « HEAD moins le fix b-6 » pour prouver que
les oracles MORDENT : 120/756 et 1 677/6 000 sur l'arbre pré-fix]) — PAYÉ
2026-07-27 :**
- **MED-1 (le SIXIÈME RAIL — pas un lieur)** : un CONSTRUCTEUR nommé `_`
  (`variant V9 { _ | B9 }`, légal) résout `_` AVANT les defs dans la chaîne
  case-'Ident' — les gates ne consultaient que env+defs : fail-CLOSED (programme
  légal pré-b refusé), fail-OPEN (les refus nommés « lié à une DONNÉE (V9) » /
  « attend 1 argument(s) » disparaissaient), et UN F1 NEUF (infer-err + dag
  produit). 53/144 divergences avec `_`, 0 avec `zz` (signature α-rename). PAYÉ :
  `!ctors.has('_')` aux DEUX gates (le miroir exact du paiement b-1 MED-2/rail
  defs). Loi FN-PB15. **La chaîne de résolution case-'Ident' est désormais
  AUDITÉE rail par rail (b-7) : env(3 rails dag) · HOST_REFS (tables gelées sans
  clé `_`) · ctors · defs/builtins · namespaces — le gate consulte env + defs +
  ctors ; HOST/builtins/namespaces ne peuvent pas porter `_` (tables gelées,
  vérifié).**
- **LOW-2 PAYÉ (2 lignes)** : « Repeat couvert par symétrie, INERTE » — la moitié
  « inerte » était FAUSSE (4e occurrence de la classe) : Repeat est ATTEIGNABLE
  via `;` dans le Block d'une primitive (expr → Scene → Prim → Repeat) — le cas
  Repeat du scan est PORTANT, pas décoratif (bonne nouvelle : le fix couvrait
  déjà ; seule la phrase mentait). Corrigé ast + as-built.
Constats b-7 conservés : le fix b-6 TIENT (756 cellules ciblées + 6 000 fuzz
d'arbres de lieurs aléatoires : 0 divergence, mordant prouvé) ; PAS de sixième
LIEUR (audit indépendant grammaire + AST + code : champs binder/name/pat de tous
les nœuds, les 23 env.bind d'infer, les set du dag) ; 10 paires de lieurs croisés
+ stack5 0-div ; corpus scène/canvas neuf 4 812 progr. 0-div-octet ; A14 6
cellules ≡ ; I7 10/10 ; classification 6/6 causes racine identiques ; éditeur 669
préfixes 0-throw ; perf plat (1,012 sur 100 enfants) ; 31/31 branches du scan
confrontées à une cellule ; 19 chiffres §9 re-exécutés. Post-paiement re-vérifié
PAR EXÉCUTION : les 8 cellules A..H ≡ PRE (F1 neuf mort, refus nommés revenus,
rail defs intact) ; suite 152/152.

#### Vague b-15 × c-1 (2 rounds ∥ sur l'arbre fusionné — 3 HIGH payés + lois catalogue, 2026-07-27)

- **b-15 HIGH (couture b×c)** : `ap9(fn.id(_))` F1 — le gate `_` de dagFnProbe mangeait
  l'appel-prélude entier ('data'→belt) pendant que l'infer lisait `_` à l'argument du
  def-prélude. PAYÉ : `argMode` — le fallback de dagArgFnProbe sonde SANS gate (miroir
  exact d'infer.synthFnCapable) ; le gate reste la loi aux positions à spec. Loi FN-PB17.
- **c-1 HIGH-1** : `order.by(clé)` refusait [ErrDim] 12/15 clés dimensionnées sur un dag
  BYTE-identique à la forme nue (le corps `asc(p(a),p(b))` typait un `<` jamais émis).
  PAYÉ : `cmpKeysOf` (le pendant extraction de cmpNormalizesToKeys) — un comparateur qui
  NORMALISE type SES CLÉS sur l'élément (miroir du chemin nu, T6 catégoriel + refus
  clé-rend-une-FONCTION pour by(by)), jamais son corps. Lois FN-C3-14 + C3-12 re-pinnée.
- **Prise LATENTE (via la loi FN-PB9)** : le mode-VALEUR du dag n'honorait pas
  UNSHADOWABLE à la branche fnEnv (une liaison `map` détournait l'appel — masqué par le
  gate jusqu'à argMode). PAYÉ : garde miroir D-A6.2.
- **c-1 MED-3 payé** : 17 entrées D-C4 sans loi → FN-C1-1/2/3 + FN-C2-1 (tables de
  vérité pred aux bornes, const-snapshot, compose/pipe non-commutants, agg aux graines
  documentées, résolution/refus-liste/M3-pirate/M4-span-au-site). Leçon de gravure
  re-payée 2× : dump avec LE harnais de la loi (full tolérant ≠ run2 infer-clean ;
  signal+price et signal+signal = ErrDim).
- **c-1 HIGH-2 (agg ≢ table sur na, 6/6) : QUESTION OWNER OUVERTE** — le pin D-C4
  « byte-vérifiée contre les réducteurs table » est infaisable en fold-scalaire pour
  first/last (l'ambiguïté graine/na est structurelle) ; options a) amender le contrat
  (agg.* = na-SKIPPING documenté + loi de CONTRASTE explicite) b) renommer la famille.
  Loi FN-C1-3 gravée sur les graines documentées EN ATTENDANT le statué.
- **c-1 LOW-6 (l'éditeur propose 132 noms faux sur `order.`) : EN FILE** (vague
  suivante avec c-2 — complétions/hover du prélude via stdlibNsMembers).
Constats c-1 conservés : oracle externe 2 367 + invariants 8 064 = 0 divergence ;
back-compat 319/323 byte-id (4 = erreur→erreur) ; M3/M4 sans faille ; 0 fuite de span
16M+ sur 5 surfaces ; b-15 : lois b 55/55 sur l'arbre fusionné, byte-compat 198
programmes 31 verbes. Suite 174/174.

#### Vague b-16 × c-2 (2 rounds ∥ — 4 HIGH + LOW-6 éditeur + F-4 graine + 3 gravures, 2026-07-27)

**b-16 (NOT-CLEAN → payé)** : mon argMode de b-15 était À MOITIÉ posé — les positions
d'ARGUMENT sondaient sans gate, les sondes RHS fn-capables du dag gardaient l'ancien gate
⇒ `q = twice(_ * 2)` mort au bind côté dag. Payé : argMode=true aux 7 sites — **6 BINDS
(RHS de statement/let/bloc) + la sonde de CALLEE (probeDataDiscarded 4534 ; correction
b-17 F-2 : ce 7e site n'est PAS un bind — l'argMode y a aussi tué la F1 « cible
non-nominale », loi FN-PB19)** — miroir synthFnCapable, qui n'a jamais eu de gate à ces
positions ; la protection anti-typo (`x = _ + 1` non-fn) reste ErrUnbound à l'infer.
Lois FN-PB18.

**c-2 (NOT-CLEAN → payé)** : mes fixes c-1 avaient créé 3 régressions HIGH — le
synth(DIR) synthétique du funnel clé AVALAIT les canaux : (H1) `live` jeté ⇒ pare-feu
muet à travers `order.by((x) -> … live(…))` ; (H2) mesures pendantes jetées ⇒ Σλ≠1
passait ; (H3) `cmpNormalizesToKeys` acceptait `by(p)` avec p NON-fonction ⇒ le refus
nommé « lié à une DONNÉE » perdu. Payé au funnel : kLive/kPoison propagés + measPendingOf/
pxPendingOf PAR CLÉ + « la Ne clé » (LOW-6) ; by/byDesc exigent `pv.fn`. Lois FN-C3-15.

**c-1 LOW-6 payé (5 surfaces éditeur, SSOT stdlib-fns)** : le prélude était invisible de
l'éditeur — jamais injecté dans NAMESPACE_NAMES (dag.ts:3703 exige les ensembles
DISJOINTS) ; pont dérivé du registre : stdlibNsNames/stdlibParamsOf (params du def SSOT,
marqueur `lit` rendu tel quel aux 2 sites de tokens — les 5 p-values builtins hors-map
gardent leur « … »). Complétions (point + top-level), didyoumean (SCOPE_BASE : « ordre »
→ fix « order »), semantic-tokens (fxe-ns), signature-help (specs qualifiées + gate R16
élargi : un `order.f(` n'est JAMAIS un UFCS), hover doc-render (`order.by(p)`,
`agg.sum(acc, x)`). Spam UFCS après `order.` = comportement PRÉ-EXISTANT uniforme
(vec. l'a aussi, 150 options, boost 3 remonte les membres) — hors périmètre, constaté.

**rc1 F-4 payé (la graine agg.* est CONTRACTUELLE)** : `fold(v, 0, agg.lowest)` rendait
0 en SILENCE (0 bat tout positif). Enforcement au bloc accJoin (fold/scan/loop) : table
AGG_SEEDS dans stdlib-fns (assertion de chargement anti-dérive) + capture du réducteur
aux positions lambda FIXES (slot flexOut étendu — flex byte-identique, consommateurs
flexArity/flexFv tous gatés sortBy/topK) ; refus NOMMÉ du PROUVABLE seul (littéral ≠
graine, na-où-numérique) ; graine calculée et lambda manuelle passent. Matrice 11
cellules ; loi FN-C1-7. Aparté consigné : stateful/scan TABLE (4889/4910) partagent
foldAccFixpoint mais pas la capture — composition non documentée, extension 5 lignes si
un round la réclame.

**Gravures** : ST10 (agg.* na-SKIPPING assumé, contraste table POISON épinglé FN-C1-5
[2,10] vs [na,na]) ; ST11 (la clé na en QUEUE, l'élément VOYAGE — parité by(p) ≡ clé
nue, FN-C1-6) ; ST11-bis (by(p) ≢ corps MANUEL sur les éléments na quand p remappe —
CONTRACTUEL : réseau CLÉ vs réseau CMP « na-cmp géré réseau », FN-C1-8 [2,1,na,3] ×
const(1) → [2,1,na,3] vs [2,1,3,na]). MED-4 : discriminants du catalogue en lois
(bornes STRICTES above/below, all≠any au même point, quatuor agg 4-distinct [2,9,1,5],
last/count na-skip) — FN-C1-4.

Suite fns 181 (+7 lois) ; anchors 1055 ✓ ; typecheck 0 ; suites éditeur 87/87 ;
REPRO rc1/rc2 re-runs exit 0 (rc2 : garde null ajoutée — mon H3 refuse à l'infer
désormais, le dag-forcé du script rend null). Contreseings à demander au sceau c :
ST10 (« ok » donné sur la décision HIGH-2), ST11/ST11-bis (statués par exécution sous
le mandat délégué — à confirmer).

#### Vague b-17 × c-3 (2 rounds ∥ — 10 findings payés dont 2 HIGH graine-agg, ST10-ter/ST12 gravés, 2026-07-27)

**b-17 (NOT-CLEAN, 2 findings — la vague b-16×c-2 elle-même : 0 régression sur ≈8 100
programmes / 686 paires 0-octet / fuzz 6 398 / perf ×0,99-1,02)** : F-1 MED pré-existant
P1-a élargi par b — un match RENDANT une fonction : infer clean, dag UNSUP au message
menteur, PROD atteinte (18/171 cellules, toutes match). **Statué ST12 : refus NOMMÉ à
l'inférence aux 2 chemins** (« la sélection de fonctions passe par l'if-fonction ») —
miroir restauré, match-DONNÉES intact, jumeau sel vivant (loi FN-PB20). F-2 LOW : le 7e
« site de bind » b-16 est en réalité la sonde de CALLEE (probeDataDiscarded, appelants
3975/10947) — le changement y était CORRECT (80 cellules auditées : il a tué la F1
« cible non-nominale », `(mk9(_ + 1))(3)` vit) mais mal décrit : commentaire précisé,
JSDoc, la présente correction d'as-built (« 6 binds + la sonde de callee »), loi FN-PB19.

**c-3 (NOT-CLEAN, 8 findings — mes fixes c-2/H1-H3 et l'argMode b-16 tiennent :
120+36 cellules canaux 0-perdu, A14 nue≡by, fuzz métamorphique 2 810 0-anomalie)** :
- **F-1 HIGH + F-2 HIGH + F-3 MED (graine agg) → refonte en helper UNIQUE
  `aggSeedError`** : (i) 4 sites non couverts (deque.fold / Map-Set.fold / tree.scanDown /
  table foldAgg — `d.fold(0, agg.lowest)` rendait 0 muet) + stateful (l'ex-consigné) =
  TOUS gardés ; piège de câblage trouvé en payant : deque PRÉ-type son pas — la capture
  vit au pré-typage, le callback du fixpoint ne re-tourne qu'à l'élargissement ;
  (ii) le sel contournait (`fk === 'def'` exigé) — feuilles walkées, refus ssi faux pour
  TOUTES (sum|lowest + 0 passe) ; (iii) le sur-refus de MA vague sur sum/count corrigé
  PAR FAMILLE : l'offset littéral est légal (`fold(v, 10, agg.sum)` = 16, PRE-compat),
  seul le na-absorbant refuse. Gravure ST10-ter ; lois FN-C1-9/10/11.
- **F-4 MED (pré-existant)** : un def à param PAR DÉFAUT était routé comparateur par
  `params.length` (`def k(x, y = 2)` refusé en flex avec un message de comparateur).
  Payé MIROIR aux 2 étages : arités par FEUILLE ([requis..len] pour un def à défauts,
  fnValLeafAritySets / dagFnValLeafAritySets) + routage par INTERSECTION (1 ∈ ∩ ⇒ clé
  priorité legacy ; 2 ∈ ∩ ⇒ cmp ; conflit {1}/{2} ⇒ refus mixte inchangé). Loi FN-C3-16.
- **F-5 LOW (ouvert par mon H3)** : la borne N_CMP_MAX cascadait sur un comparateur déjà
  en faute (remède auto-contradictoire citant order.by au programme qui l'utilise). Le
  poison de vals[1] se perd en route (constaté : kind lit) — payé au compteur d'erreurs
  O(1) (`errCount` snapshoté à l'entrée d'applySig : un argument déjà en faute ⇒ la borne
  se tait, anti-cascade §3.2.5) ; la borne SAINE tire toujours (FN-C3-10). Loi FN-C3-17.
- **F-6 LOW (éditeur)** : les ponts LOW-6 contredisaient D-C2 — un `agg = …` utilisateur
  recevait la signature du PRÉLUDE (info fausse, pire que le silence builtin). Payé aux
  3 surfaces : complétions (membres + option ns) et signature-help (specs + gate R16) ne
  répondent que NON-shadowé ; l'UFCS réel reprend la parole (`agg.sum(` → `(n)`).
- **F-7 LOW** : le « hover » de la vague précédente était INERTE (docOf null partout —
  les /// de la source n'atteignaient RIEN). Payé en SSOT : extractDocs au chargement du
  prélude (assertion : toute entrée documentée), stdlibDocOf, fiche DocRecord DÉRIVÉE
  dans docOf (summary = la ligne ///, params = les noms du def — zéro fiche à la main,
  zéro drift). renderDocCard('order.by') va au DOM.
- **F-8 polish** : « la 1re clé ».

Suite fns 188 (+7 lois FN-C1-9/10/11, FN-C3-16/17, FN-PB19/20) ; éditeur 90/90 (3
cellules rc3 ajoutées — completions/signature/doc-data) ; ancres 1055 re-vertes (T7I8-
fwLambda-off ré-ancré sur la nouvelle signature lambdaArgFw) ; tsc 0. REPRO rb17/rc3 :
les cellules de finding FLIPPENT (8 flips rb17 = tous F-1-match ; contrôles verts) —
c'est la preuve du paiement, les scripts épinglaient l'état TROUVÉ. Consignes d'audit
b-17 conservées : filtrer les classes pré-existantes `map(close, <fn>)` et for-canvas
des prochains fuzz.

#### Vague b-18 × c-4 (2 rounds ∥ — 8 findings payés, ST13 gravé, 2026-07-27)

**b-18 (NOT-CLEAN 2 — ST12 tient : 560 cellules 0-divergence, fuzz 1 755, byte-compat
189 progr. 0-octet)** : F-2 HIGH = régression de MON rc3-F-5 — errCount comptait les
FANTÔMES des sondes (émettent puis tronquent diagnostics, 4 sites) ⇒ la borne N_CMP_MAX
se taisait sur un programme légal (infer clean / dag refuse = F1 + silence éditeur).
Payé : le compteur MEURT, la borne juge sur le slice SURVIVANT de diagnostics (les
sondes le restaurent déjà — la vérité est dans le tableau, pas dans un monotone). Loi
FN-C3-18 (les deux variantes record/num tirent). F-1 MED (couture b×c, pré-existant) :
le scan `_` était AVEUGLE aux 4 ns du prélude (nsReceiverLive = NAMESPACES seuls) ⇒
`ap9(fn.id(_) + 1)` refusait « + sur une valeur-FONCTION » là où le jumeau def donne 4.
Payé SSOT : appliedParamIdx dérivé de la SOURCE (param appliqué dans le corps = position
FONCTION → lecture interne D-B1/FN-C3-2 inchangée [by/compose] ; position DONNÉE → le
`_` compose vers l'extérieur [id/const]) ; câblé aux 2 étages via les gardes shadow
EXISTANTES (stdlibReceiver/stdlibReceiverDag — leçon b-3, jamais une copie). Loi FN-PB21
(7 cellules dont shadowé = ErrField member-sur-donnée).

**c-4 (NOT-CLEAN 6 — la matrice graine 480 cellules irréprochable, ST12 solide,
docOf 24/24)** : F-1 HIGH = régression de MON rc3-F-4 — le routage « 1 ∈ ∩ ⇒ clé »
DÉMOTAIT un comparateur à défaut en clé (l'entrée sortait telle quelle, zéro diagnostic ;
pièges D-C3 éteints). **Statué ST13 : la forme à défauts est AMBIGUË — refus nommé aux
deux remèdes (by(f) / lambda 2-aire)** ; table finale : {1,2} ⇒ ambigu · {1}/{2} ⇒
mixte · 2 présent ⇒ cmp (PRE-compat {3}/{2} = c-4 F-6, UN message) · sinon clé — miroir
2 étages. FN-C3-16 réécrite (l'acceptation d'hier était le bug). F-2 MED = le même
errCount (payé ci-dessus). F-5 : gardes poison aux 5 sites graine (jamais en cascade
d'un pas en faute — FN-C1-12, Map poisonné = 2 causes, plus 3). F-3/F-4 : l'éditeur juge
le shadow SÉQUENTIELLEMENT (un bind ne shadow qu'APRÈS sa ligne — avant, le prélude
répond, prouvé par le langage) et sur les 5 rails (defs hoistés [prouvé], types/ctors/
records) — helper unique stdlibNsLiveAt (lang-service), 3 surfaces re-câblées, cellules
signature/complétions. Constat gravé ST10-ter inchangé : agg.last « bootstrap » = lecture
contractuelle (c-4 le note, non compté).

Suite fns 191 (+FN-C3-18, FN-C1-12, FN-PB21 ; FN-C3-16 réécrite) ; éditeur +2 cellules ;
ancres 1055 ; tsc 0. REPRO rb18/rc4 : flips attendus sur les payés.

#### Vague b-19 × c-5 (b-19 = ✅ CLEAN, STREAK b 1/2 ; c-5 = 4 trous de complétude payés + 1 signalé payé, 2026-07-27)

**b-19 CLEAN — le PREMIER de la série post-fusion (streak b 1/2).** Mes deux fixes b-18
re-prouvés indépendamment (dérivation appliedParamIdx ré-implémentée : 0 anomalie sur
36 params ; 390 cellules × jumeaux def/Arrow 2 étages ; 1 008 paires métamorphiques
E[_] ≡ (z)->E[z] ; fuzz 2 520 ; étiquettes prouvées INERTES [gate D16 amont] ; borne :
warnings seuls ⇒ tire, erreur survivante d'un frère ⇒ se tait [anti-cascade §3.2.5]).
PRE était en DÉSACCORD avec ses propres jumeaux sur 7 cellules (fn.const(_) 4 vs 3) —
HEAD aligne les trois. Signalé hors-verdict : VEC_SORT_MAX sans gate infer → PAYÉ dans
cette vague (voir plus bas). 5 consignés (2 payés ici : assertion fnIdx, cf. NOTES).

**c-5 NOT-CLEAN (4 — mes 5 fixes b-18×c-4 TIENNENT : 0 régression, ST13 attaqué sur
11 routes + 48 cellules)** : F-4 MED (né en c.3) — le carve-out `_` ne couvrait
qu'order.* : pred.not(_ > 1)/fn.compose(_ + 1, _ * 2) refusaient « rend une FONCTION »
là où les jumeaux lambda compilent. Payé : stdlibFnArgCall/Dag = tout membre à
positions-fn (dérivées), aux 2 gates de sonde ; loi FN-C3-19. F-1/F-2/F-3 LOW
(éditeur) : le hover gaté (4e surface) ; la frontière séquentielle = FIN de statement
STRICTE (fn = fn.compose( sert f,g — l'idiome du catalogue) ; les 6 lieurs LOCAUX
shadowent (localBinderShadowsAt, miroir des leçons b-4..b-7). Cellules signature/hover.

**b-19 signalé → payé** : le gate VEC_SORT_MAX à l'inférence (les 2 formes clé/cmp-
normalisé, après le N_CMP_MAX du réseau inliné, anti-cascade du slice survivant ;
constante déménagée dans limits.ts [maison de N_CMP_MAX], dag ré-exporte [5 suites
importatrices intactes]) — l'éditeur n'est plus muet sur un tri à 33. Loi FN-C3-20.
Pièges de MA pose payés en la posant : le 1er jet vivait dans le bloc flexArity===2
(la forme CLÉ ne l'atteignait jamais) ; la frontière `to <= pos` avalait le curseur en
fin de statement incomplet (`<` strict).

Suite fns 193 (+FN-C3-19/20) ; éditeur 84/84 + cellules ; assertion de chargement des
24 sets fnIdx (anti-dérive du scan) ; tsc 0.

#### Vague b-20 × c-6 (b-20 NOT-CLEAN 4 / c-6 NOT-CLEAN 3 — tous nés des vagues c-5, TOUS PAYÉS ; sceau b DIFFÉRÉ par lecture STRICTE, 2026-07-28)

**Arbitrage du sceau** : b-20 a prouvé le contrat b (D-B1/D-B2) VERT sur ≈9 800
programmes (638 cellules, 6 000 fuzz, 144 paires carve-out ≡ jumeau à l'octet, 0
régression) et proposé de classer ses 4 findings hors-tranche (⇒ sceau 2/2). **Refusé
par lecture stricte : un sceau se survit, il ne s'arbitre pas** — les 4 sont payés ici
et b-21 est le VRAI second round (streak reste 1/2 : b-19 CLEAN, b-20 = NOT-CLEAN au
verdict écrit).

**Payé (b-20 F-2 + symétrie complète)** : le carve-out c-5 F-4 privilégiait le prélude —
`not9(_ > 1)` (def utilisateur VERBATIM de pred.not) refusait là où pred.not compilait
(64/84 cellules ; PRE symétrique-les-deux-refusent). Le jumeau UTILISATEUR est payé aux
DEUX mécanismes et aux DEUX étages : userFnArgCall/Dag (sonde — def à corps-ARROW
[résultat structurellement fn : la justification du prélude tient mot pour mot] + ≥1
param appliqué, rails d'ombre complets, UNSHADOWABLE exclu) et defFnIdx au scan `_`
(les positions-fn du def lisent leur `_` en interne, les positions donnée composent).
Même dérivation appliedParamIdxOf (exportée). Loi FN-PB22 (8 cellules : spec'd ≡
jumeaux, def-arg symétrique [les deux ErrDim], non-Arrow gardé, liaison désarme).

**Payé (b-20 F-3)** : stdlibCmpCall (infer, MORT depuis c-5 F-4) supprimé ;
stdlibCmpCallDag supprimé et le gate de lambdaOf UNIFIÉ sur les prédicats du gate de
sonde (deux prédicats pour une décision divergeaient — leçon b-3). Témoin :
by(_ * 1) au flex reste interne.

**Payé (b-20 F-4)** : le titre de FN-PB4 porte l'exception combinateurs ; D-B2 amendé
DATÉ dans les NOTES (la byte-compat des acceptés d'hier prouvée intacte).

**Payé (c-6 F-1 = b-20 F-1)** : les 3 lieurs MORTS de localBinderShadowsAt — Arrow
parenthésée (la forme réelle est items[].value.name, dumpée), For/Repeat (corps =
TABLEAU sans span ⇒ inSpan toujours faux → portée = le nœud moins coll/count, miroir
scan b-6). Cellules signature-help. Leçon b-3 re-payée : ma copie divergeait de son
modèle (le scan fait les deux correctement).

**Payé (c-6 F-2/F-3)** : le remède VEC_SORT ne pointe plus dans le mur window-const
(« réduis la fenêtre à une CONSTANTE ≤ 32 ») — le mur lui-même est pré-existant
territoire window, consigné ; VEC_SORT_MAX déclaré APRÈS N_CMP_MAX (son insertion
volait le JSDoc voisin — prouvé à l'API ts).

Incident de vague : mon premier retrait-regex du code mort a MANGÉ les méthodes
voisines (rfind gourmand) — reset git + re-application par blocs EXACTS ; leçon :
les retraits se font par bloc lu, jamais par regex à reculons. Suite fns 194
(+FN-PB22) ; éditeur 85/85 ; ancres 1055 ; tsc 0.

#### Vague b-21 × c-7 (b-21 NOT-CLEAN 2 MED + 1 signalé P1-a payé ; c-7 NOT-CLEAN 2 MED — streak b remise à 0, 2026-07-28)

**b-21 (le « vrai second round » a fait son travail — mes 2 findings nés du hunk b-20
F-2, attribution MÉCANIQUE par gates commutables)** : F-1 le rail CTORS manquait aux 4
sites neufs (un variant `g9` + def `g9` : la VAL silencieuse du def pendant que le
langage résout le ctor) — payé ×4 (miroir stdlibReceiver). F-2 les positions MIXTES
d'un def : le gate ignorait les positions, le scan les honorait (lectures OPPOSÉES du
même texte selon la position) — payé par l'invariant TOUTES-APPLIQUÉES (miroir de
l'épinglage du prélude ; un def mixte garde le wrap partout). Le contrat b lui-même :
0 divergence sur ≈20 000 programmes / 65 000 abaissements, 0 octet d'écart sur tout le
corpus PRE-accepté.

**b-21 signalé → payé (P1-a, GO-réouverture)** : `c9 = 3` + def `c9` + appel — l'infer
prenait le DEF au callee (les gates `!defs.has` du refus-DONNÉE) pendant que le dag
routait la LIAISON : miroir rompu, ceinture menteuse en prod, bisecté au commit
d'implémentation P1-a. Cause racine payée (gates retirés + defEarly env-gardé en
ceinture) : le refus « lié à une DONNÉE » parle à l'infer ; hoisting, précédence D1,
poison-silence intacts (def-precedence 46/46). Loi FN-PB24.

**c-7 (mes 5 fixes b-20×c-6 tiennent : 432 cellules jumelles 0-divergence, 178 progr.
0-octet)** : F-2 la dérivation promue aux defs utilisateur SANS scope (un `let k`
interne homonyme comptait le param — `s9(_ * 2)` accepté en SILENCE, l'α-jumeau
refusait) — payée SCOPE-AWARE (l'énumération des lieurs du scan, 3e instance de la
même vérité, leçon b-3 ; les 24 sets du prélude re-prouvés identiques par l'assertion).
F-1 les porteurs de params App/Tool/Repr invisibles de localBinderShadowsAt — payé.
Borne v1 gravée : carve-out = application DIRECTE (le passage-à-position-fn reste au
wrap, refus honnête des deux côtés).

Lois FN-PB23/PB24 + cellules éditeur. Suite fns 196 ; def-precedence 46/46 ;
éditeur 73/73 (échantillon) ; ancres 1055 ; tsc 0.

#### Vague b-22 × c-8 (5 findings, 2 corrections de MES gravures — ruling owner « creuser ! ne plus créer de régressions » appliqué : tables uniques + accord par construction, 2026-07-28)

**Le ruling owner** (« fait attention lorsque tu fais un fix ! il faut bien creuser !
ne pas commencer a créer des regression pour les passes de reviews suivante et n'en
plus jamais finir ! ») **est gravé en mémoire avec le protocole du fix** : énumérer
TOUS les sites de la décision, écrire la table CIBLE unique, matrice rouge→verte
complète AVANT commit, rejouer les REPRO des rounds, ajouter les cellules de classe
manquantes. Cette vague est la première sous ce protocole — matrice 16/16 au premier
passage.

**b-22 (2 findings, tous nés de mon hunk b-21-signalé)** : F-1 HIGH — ma garde env sur
defEarly faisait typer le BUILTIN homonyme (sorte fantôme aux octets, 47/170 noms,
pare-feu défait) pendant que le dag inlinait le DEF ; F-2 MED — le refus-DONNÉE sans
`!defs.has` capturait les noms de MÉTHODE UFCS. **Payé par REVERT du hunk + la vraie
racine** : dagFnValueOfCall (mode valeur-fn) gateait ses defs par `!env.has` — le SEUL
site des trois échelles ; le gate tombe, l'échelle du callee est UNE (fn-liaison >
defs > builtins > refus-DONNÉE, gravée NOTES). Le def exécute (c9 = [5,5], rsi-homonyme
= [4,16] aux DEUX étages), l'UFCS revit, le refus-DONNÉE reste la voix du sans-def.
FN-PB24 réécrite + la cellule de classe ajoutée à def-precedence (b-22 avait prouvé
que la suite n'avait AUCUNE cellule « def + liaison homonymes »).

**c-8 (3 findings)** : F-1 MED — ma borne « toutes-appliquées » b-21 était TROP LARGE
(4/4 combinateurs-à-knob tués, scaled9(_ + 1, 10) ≠ λ, PRE = 40). **Payée par le
CONFINEMENT** : gate éligible ssi chaque arg mentionnant un `_` LIBRE est à une
position-fn — jugé par LE MÊME scan (scanK/scanKDag extraits, UNE construction par
étage) ⇒ accord gate⟺scan PAR CONSTRUCTION ; `_` en position donnée ⇒ wrap partout
(pass9 2×_ refuse pareil), confiné ⇒ vit ≡ λ (scaled9 40, m9-défaut 8, pass9(_ + 1,
2) = 6 — FN-PB23 réécrite, ses épinglages de la borne large étaient le bug). F-2 LOW —
patNames comptait un motif nu homonyme d'un CTOR comme lieur (c'est un TEST) et
ignorait « l'alternance ne lie RIEN » : dérivation ctor-aware (isCtor des appelants) +
règle alternance. F-3 LOW — rail count-1-arg aux 2 gates (le def n'a jamais la main,
D4 — le fantôme « _ » meurt).

REPRO rejoués : rb22 13/14 flips (le 14e = leur contrôle C4bis qui épinglait la
doctrine b-21 — supersédé, noté NOTES) ; rc8 7/7 flips (« 4 formes tuées attendues :
0 »). fns 196 + def-precedence 47 = 243/243 ; ancres 1055 ; tsc 0.

#### Vague b-23 × c-9 (les rounds ont RÉFUTÉ mes deux tables — payé par LA table réconciliée, 2026-07-28)

Mandat inversé (« réfutez les tables ») rempli : b-23 (2 MED + 1 HIGH pré-existant
signalé) et c-9 (2 MED + 2 LOW) ont pris les deux gravures Post-b-22/c-8 en
CONTRADICTION MUTUELLE — la liste des rails du carve (héritée b-20) démentait l'échelle
du callee de la même vague. Preuve-type : d9 = 3 + def d9 ⇒ d9(fn.id, 2)(close) exécute
le def, d9(_ + 1, 10) refusait (jumeau λ = 40 ; PRE ET pré-campagne symétriques).

**Payé (LA table réconciliée, gravée NOTES — les blocs précédents supersédés)** :
- rails du carve = l'échelle : liaison-DONNÉE ne tue plus (defFnIdxOf ×2 : env-rail
  restreint aux fn-liaisons ; isApplyCallee des scanK alignés — d9(_ + 1, 10) = [40,40]
  ≡ λ) ; count-1-arg déplacé DANS defFnIdxOf (c9-F2 : les 4 consommateurs, par APPEL —
  argCount au callback ; le « 3e état gate-faux ∧ scan-aveugle » de c-9 est mort).
- CONFINEMENT rév. b23-F-3 : la position d'un argument étiqueté = la liaison D14 (par
  nom), l'ordre d'écriture est libre — sc9(k9: 10, f9: _ + 1) ≡ sc9(f9: _ + 1, k9: 10)
  = [30,30] (les 2 gates user + les 2 gates prélude).
- b23-F-1 HIGH (pré-existant P1-a R12, payé sous GO-réouverture) : rung CTOR au dag
  (D9 + dagFnValueOfCall) — variant A9 + def A9 : l'infer typait le CTOR, le dag
  inlinait le DEF (valeur muette 7 vs 1 pré-campagne). Mort : [1,1] aux 2 étages.
- c9-F3 (pré-existant ≡ pré-campagne, GRAVÉ contrat) : les liaisons de données LOCALES
  (params) n'ont pas rang non plus — def g9(h9) = h9(2) : le def module exécute (200 ;
  h9 + h9(2) = 205, une portée deux liaisons — documenté, réouverture au GO owner).
- c9-F4 : l'aide de signature lit l'échelle (def homonyme d'un builtin sert SES params).
- FN-PB22 cellule « liaison tue » mise à l'échelle ([1,1] désormais — l'ancien rail
  était le bug) ; FN-PB25 (10 cellules) ; cellule signature-help.

**Hors-tranche (c-9) — INCIDENT REPO** : mes `git add -A` ont committé les ARBRES
ORACLES des rounds (9 755 fichiers, ≈240 Mo, pack 435 Mo) depuis plusieurs vagues.
Stoppé : .gitignore (9 motifs d'oracles) + `git rm -r --cached` des arbres committés.
La PURGE de l'historique déjà poussé (réécriture du remote ancien serveur Git partagé) = **GO owner
au sceau** — gravé ici, à demander avec les contreseings.

fns 197 + def-precedence 47 = 244/244 ; test:flux 3356/0 ; ancres 1055 ; tsc 0.

#### Vague b-24 × c-10 (8 findings convergents sur 2 rounds — la table amendée à 6 points, 2026-07-28)

b-24 (1 HIGH · 1 MED · 2 LOW + 1 signalé) et c-10 (1 HIGH · 1 MED · 2 LOW) convergent :
le MÊME HIGH (mon rung CTOR b23-F-1 posé sur le NOM — calleeNameOf rend le CHAMP d'un
Member : 9/9 formes UFCS d'un def-et-ctor droppaient au dag, infer et éditeur muets,
[4,16] à PRE et pré-campagne) — payé par la FORME (Ident nu seul, le site jumeau
dagFnValueOfCall l'avait juste). b24-F-1 : mon b23-F-3 ne liait que les étiquetés — les
POSITIONNELS restaient à l'index d'écriture (sc9(k9: 10, _ + 1) refusait, λ = 30) —
payé au COMPTEUR D14 aux 4 gates. c10-F-3 (pré-existant, compté) : le gate D16 des
étiquettes d'un membre QUALIFIÉ du prélude lisait defs.has(CHAMP) — un `def by` SANS
RAPPORT débloquait order.by(p: fn.id), sans lui l'étiquette légitime refusait (23/24
membres) — payé par stdlibLabelTarget (SA table) ; conséquence : les hunks-étiquettes
des gates prélude que b-24 déclarait morts (F-4, vrai AVANT ce déblocage) deviennent
vivants — portés au compteur, pas retirés. b24-F-3/c10-F-2 : sig-help — UN chemin def
avec TOUS les rungs (UNSHADOWABLE/count-arité/fn-liaison/ctor) ; le chemin legacy
post-builtins court-circuitait — mort (4/134 régressions + les rungs manquants).
b-24 signalé (gravé CONTRAT) : ctor×liaison = DEUX régimes ≡ pré-campagne (fn-liaison
bat le ctor [10,10] ; donnée→refus-DONNÉE face au ctor, pas face au def).

Hygiène (c-10) : la purge cached de la vague précédente était incomplète (19 685
fichiers oracles restants sous 14 noms inventés) — .gitignore GÉNÉRIQUE
(scratchpad/fns-*/*/) + purge par PROFONDEUR (ls-files 'scratchpad/*/*/*'), vérifiée
0 hors fns-*. La purge d'historique = GO owner au sceau.

Lois FN-PB26 (7 cellules) + FN-PB25 amendée (« ordre libre » trop fort) + cellules
sig-help (4 rungs). fns 198 + def-precedence 47 + sig 19 = 264/264 ; ancres 1055 ;
tsc 0.

#### Vague c-11 (3 findings — le 5e lecteur D14 ; + HARNAIS DE NON-RÉGRESSION installé, ruling owner « ensure no regression », 2026-07-28)

c-11 nomme la racine commune du 4e round consécutif : « la vague écrit UNE table et
n'énumère pas tous ses LECTEURS ». La D14 avait CINQ lecteurs — portée aux 4 gates,
omise au SCAN (fail-closed en bloc sur hasLabel) : `fn.id(x: _) + 1` refusait (« + »
sur une valeur-FONCTION — le message accusait l'arithmétique) là où le positionnel
calcule [8,32] ; 82/82 cellules réconciliées par le RETRAIT du blanket (les étiquettes
ne changent pas quelles positions sont fn — mixtes = 0/24 épinglé : skip-par-index ≡
skip-résolu, c'est le MÊME argument que F-3). F-3 : ma claim d'as-built « les hunks
prélude deviennent vivants » RÉFUTÉE par exécution (9 072 programmes, 0 divergence,
non-vacuité 3/3) — les gates prélude reviennent à la forme PLATE, l'invariant du
chargement les garde ; la claim est retirée. F-2 : les rungs de sig-help lisaient la
mauvaise table — une fiche Binding de DEF porte le kind de son RETOUR (un def rendant
une fn perdait sa fiche : l'idiome CENTRAL du catalogue), la fn-liaison devient
SÉQUENTIELLE (miroir stdlibNsLiveAt), count sert le def dès argIndex ≥ 1 (D4 = arité).

**HARNAIS DE NON-RÉGRESSION** (ruling owner « full rigor / ensure no regression ») :
`scratchpad/fns-nonreg/harnais.mjs` + baseline versionnée — 152 programmes couvrant
l'espace des 12 vagues (échelle × liaisons × ctors, carve × `_` × D14, prélude 24,
graines, bornes, ST12/13) ; verdict+valeur épinglés ; JOUÉ AVANT CHAQUE COMMIT (diff
contre la tête poussée précédente : chaque diff doit être un fix VOULU) ; baseline
re-capturée à chaque tête verte ; le corpus absorbe les cellules de chaque finding.
Premier usage réel sur cette vague : 0/152.

Lois FN-PB27 + 5 cellules sig. fns 200 ; sig 20 ; ancres 1055 ; tsc 0 [chiffres corrigés c-12 : l'as-built annonçait 199/21]. 

#### Vague b-25 (le 5e lecteur, branche DEF — et un manquement de protocole consigné, 2026-07-28)

b-25 (NOT-CLEAN : 1 HIGH + 1 MED + 2 LOW, revu sur 871834a6f) CONVERGE avec c-11 payé
en parallèle : ses F-2/F-3/F-4 (sig-help isDef/séquentiel/count-arité) et la moitié
valeur-fausse de son F-1 étaient déjà morts dans l'arbre vivant. **Sa vraie part** : la
branche DEF du scan gardait le blanket hasLabel→false — or un def est MIXTE par
définition (l'argument mixtes=0 qui a payé la branche PRÉLUDE n'y vaut PAS) : la D14
réelle y est posée (defParamNames aux 2 k — étiqueté par NOM, positionnel au COMPTEUR,
étiquette irrésoluble = fail-closed en bloc). Le pivot ho9(fn.const(k: _ * 2)) : hier
6 MUET (le `_` se liait à l'intérieur au lieu de composer — PRE et pré-campagne
refusaient au gate D16, c10-F-3 avait ouvert la porte), aujourd'hui [4,4] ≡ positionnel
≡ λ-externe. Lois FN-PB28 ; corpus du harnais +4 cellules, baseline re-capturée
(156 programmes), diff pré-commit 0-ou-attribué.

**MANQUEMENT DE PROTOCOLE (consigné, b-25 l'a relevé)** : j'ai payé c-11 dans l'arbre
pendant que b-25 y lisait encore (la notification c-11 m'a fait croire l'arbre libre).
b-25 s'était épinglé un oracle (git archive) — aucune mesure corrompue. Règle DURCIE :
l'arbre n'est libre que quand LES DEUX rounds de la paire sont rentrés.

#### Vague b-26 × c-12 (7 findings TOUS sur la PREUVE — le langage à 0 défaut sur ~66 000 programmes cumulés, 2026-07-28)

Pour la première fois de la campagne, AUCUN finding de comportement : b-26 (2 MED + 2
LOW) et c-12 (3 LOW) convergent sur les GARANTIES ÉCRITES — « les deux MED portent sur
des garanties qui n'existent pas ». Payé :
- **b26-F-1 ≡ c12-F-2** : l'invariant mixtes=0 invoqué par les formes PLATES n'était
  PAS épinglé (l'assertion itérait sa table figée — un 25e membre MIXTE chargeait sans
  un mot après le geste que le message d'à côté impose). Les DEUX sens + le no-mixte
  EXPLICITE au chargement (toute extension du catalogue s'épingle ; un membre mixte
  exige d'abord le passage des formes plates à la D14 résolue).
- **b26-F-2 ≡ c12-F-3** : le harnais était aveugle à ses propres vagues (0 diff en
  retirant b25-F-1 OU c11-F-2). Durci : section ÉDITEUR (20 sondes sig/complétions/
  docOf), pivot def-data-étiqueté discriminant, verdicts à message (2 causes ≠ ne
  s'écrasent plus), na dans les données, témoins D-B2/A14 aux OCTETS (hash de dag),
  détecteur de doublon, replace-inerte corrigé — 180 programmes, baseline re-capturée.
- **c12-F-1** : FN-PB28 n'épinglait pas son hunk (6/6 cellules survivaient au retrait ;
  le pivot ho9(fn.const…) était payé par c11-F-1 branche PRÉLUDE — attribution
  corrigée). Les cellules du hunk RÉEL ajoutées : ho9(sc9(k9: _ + 1, fn.id)) = [9,9]
  ≡ vrai jumeau positionnel (k9 en 2e) ≡ λ-externe — 2 erreurs de MES cellules
  attrapées en les prouvant (valeur ET jumeau : sc9(_ + 1, fn.id) est un AUTRE
  programme, `_` à la position FN).
- **b26-F-3** : count — l'arité se LIT dans la source (virgule top-level) : la fiche
  d'un appel complet ne change plus avec le curseur. **b26-F-4** (pré-existant, payé) :
  le rung LOCAL de sig-help (localBinderShadowsAt exporté — la classe c-5 F-3 exacte).
- Chiffres d'as-built corrigés (fns 200/sig 20 — c-12 les a vérifiés).
Consignés b-26 : « accord par construction » vaut pour les étiquettes RÉSOLUES (les
inconnues divergent inobservablement — fail-closed des deux côtés) ; message
wrap-vs-carve (4e récidive, polish) ; isApplyCallee sans rail ctor (classé) ;
allocations du scan (perf polish).

fns 200 + stdlib + def-prec 47 + sig 20 = 267/267 ; harnais 180 (0 diff) ; ancres
1055 ; test:flux 0 fail ; tsc 0.

#### Vague b-27 × c-13 (mes 2 fixes éditeur b-26 refaits EN PROFONDEUR + le protocole gagne l'ABLATION, 2026-07-28)

Convergence parfaite des 2 rounds sur mes fixes b-26 (le langage : 0 défaut sur ~14 000
programmes de plus ; le cœur parse/ast/infer/dag/interp était byte-identique à PRE —
le territoire réel de la vague précédente était l'ÉDITEUR, et c'est là qu'elle avait
cassé) :
- **b27-F-1 (count)** : mon compteur de virgules était un scanner de texte BRUT (3
  régressions : vecteurs/records/chaînes ; 1 trou : multi-lignes ; en désaccord avec la
  loi B9-D4). Refait PARSE-AWARE : StrScan (l'automate PARTAGÉ du lexer) + profondeur
  de tous les crochets, multi-lignes jusqu'à la parenthèse fermante.
- **b27-F-2 ≡ c13-F-1 (rung local)** : ma version jugeait le NOM et le SPAN, jamais la
  NATURE — l'échelle contresignée (c9-F3) démet les liaisons de DONNÉES, params
  compris : le langage exécute le DEF (103/200) et SA fiche doit se servir (5 pertes +
  5 MENSONGES [la fiche du builtin sur un param-homonyme] pour 4 gains). Version
  ÉTROITE localArrowBinderShadowsAt : seuls les lieurs locaux à RHS-ARROW (fn-liaisons
  let/bloc, syntaxiquement sûrs) suppriment.
- **b27-F-3 ≡ c13-F-2 (harnais encore aveugle à sa propre vague)** : 5 cellules
  DISCRIMINANTES ajoutées (count-B9D4/multi-lignes/vecteur, param-data, let-arrow) ;
  doublons DÉDUPLIQUÉS et comptés ; **ABLATION AU PROTOCOLE (pas 6, gravé mémoire) : un
  fix se valide en le RÉVERTANT — exécuté sur les 2 fixes de CETTE vague : loi ET
  harnais rougissent, restauration verte.**
- **c13-F-3** : les cellules de loi des hunks (count/local via sig-suite ; l'assertion
  no-mixte = MÉTA-GARDE du chargement, non-ablatable par loi sans catalogue mutable —
  sa preuve est l'oracle 25e-membre des rounds, rejoué par b-27 ET c-13 : consignée
  avec cette raison). **c13-F-4** : FN-C1-9 épingle LA cellule stateful qui passe par
  le CONTRAT de graine (stateful(na, agg.count) → « graine documentée 0 » — l'autre
  passait par le gate record).
Consignés : prélude LAZY (« casse au chargement » = au 1er usage — nuance de doc) ;
no-mixte nécessaire-pas-suffisant (68/1080 à #args>arité, TOUS refusés D14 avant
observation — 0 fail-open) ; callContextAt dans une liste de params de def ;
wrap-vs-carve (5e récidive) ; les 2 écarts pré-campagne filtrés (miroir stateful(na),
parité by(p) sur vec littéral).

fns 200 + sig 21 + def-prec 47 (268 ciblés) [sommande corrigée c-14] ; harnais 185 (0 diff, ablations rouges) ;
ancres 1055 ; tsc 0.

#### Vague b-28 × c-14 (mes fixes b-27 refaits sur les PATRONS CANONIQUES + le protocole gagne le BALAYAGE DE CLASSE, 2026-07-28)

Convergence exacte des 2 rounds sur mes fixes b-27 (le cœur langage : shasum 8/8
byte-identique à PRE, 4e paire à 0 défaut — ~95 000 programmes cumulés) :
- **b28-F-1 ≡ c14-F-1 (count)** : je lisais `scan.inText()` APRÈS le feed et je
  calculais `st.ev` sans le lire — les interpolations déséquilibraient la profondeur
  (150/650 fiches fausses). Refait sur LE patron de callContextAt (dispatch par
  ÉVÉNEMENT : openInterp/closeInterp = ±profondeur, seul 'code' porte crochets et
  virgules) + budget 4 Kio (c14-F-4 : un appel OUVERT scannait à l'EOF, ×14/frappe).
- **b28-F-2/F-3 ≡ c14-F-2 (rung local)** : je jugeais la SYNTAXE (Arrow) — 8 natures
  de fn-liaison sur 10 passaient de muet à MENTEUR, et ma branche Paren était du code
  MORT (ParenForm porte .items — le deparen canonique d'ast.ts existait). Refait :
  nature RÉSOLUE (kindAt sur le RHS quand l'analyse est fraîche, repli Arrow sinon) +
  lieur INNERMOST (un let-donnée interne re-démet l'arrow externe — l'échelle).
- **b28-F-4 (3 cellules inertes, prouvé par ablation)** : remplacées par les
  RÉVÉLATEURS de b-28 (count-1-arg avec un `_` DANS l'appel ; rail CTOR par le
  message ; stateful-contrat au harnais). Ma cellule d'interpolation visait d'abord le
  MAUVAIS paren (la liste de params du def — le piège que c-14 nommait) : positions
  par lastIndexOf, gravé dans la cellule.
- **c14-F-5 (pré-existant, GRAVÉ CONTRAT)** : le TRIPLE ctor+liaison+def — les deux
  étages REFUSENT partout (canaux ≠ selon l'arité : arité-def = infer-clean/dag-UNSUP
  ⇒ [ErrUnsupported] honnête en prod ; arité-ctor = l'infer refuse), JAMAIS une valeur
  fausse ; l'infer suit la lecture cohérente (la liaison démet le ctor, le def gagne),
  l'alignement des canaux dag = réouverture au GO owner (dispatch ctor = territoire
  scellé Q4b). 3 cellules épinglées (FN-PB26 + harnais).
- **PROTOCOLE 6bis gravé (le constat central de b-28)** : « réverter prouve qu'un fix
  AGIT, pas qu'il agit JUSTE » — le BALAYAGE DE LA CLASSE GRAMMATICALE que le fix
  prétend couvrir (7/7 cellules jouées ici avant commit) + RÉUTILISER les patrons
  canoniques (r.ev, deparen) au lieu de ré-écrire l'automate. ABLATIONS exécutées sur
  les 2 fixes : loi rougit, restauration verte.
- c14-F-6 : sommande d'as-built corrigée (fns 200), import orphelin retiré.

269 ciblés verts ; harnais 189 (0 diff, cellules discriminantes vérifiées par
ablation) ; ancres 1055 ; test:flux 3363/0 [chiffre corrigé b-29] ; tsc 0.

#### Vague b-29 × c-15, partie 1/2 — le rung TERNAIRE (l'impossibilité 202 fait foi) + budget retiré (2026-07-28)

b-29 (4) et c-15 (7) convergent encore sur mes fixes b-28. PAYÉ dans cette partie :
- **b29-F-1/F-2/F-3** : le rung local devient un verdict TERNAIRE — 'ambiguous'
  (params/match/for, SANS RHS : l'impossibilité statique est PROUVÉE, `g9(fn.id) +
  g9(3)` = 202, le même site route param OU def selon l'ARGUMENT — la seule fiche
  honnête est null, ni le builtin [le mensonge c-13] ni le def [ma cellule d'hier,
  arbitrée par la preuve]) ; 'fn'/'data' (let/bloc — kindIndex par SPAN EXACT, sans
  gate de fraîcheur : kindAt-à-from rendait la TÊTE d'une application [((x) -> x)(2) →
  fn pour un RHS lit], et `fresh` était toujours faux à la frappe [le repli = le
  prédicat condamné]) ; miss de span ⇒ 'ambiguous'. 'fn'/'ambiguous' ⇒ NULL PRÉCOCE
  (jamais la fiche du builtin) ; 'data' ⇒ le def sert (c9-F3). Balayage 6/6 (dont
  RHS-application et arg > 4 Kio).
- **b29-F-4 ≡ c15-F-1/F-2** : le budget 4 Kio RETIRÉ (inerte à l'ablation, régressif
  au-delà de 4 096 o, gain mesuré ×1,02 en placement réaliste — le coût dominant est le
  pré-scan inhérent partagé avec callContextAt ; l'appel OUVERT en tête d'un très gros
  fichier = consigné, count-spécifique et transitoire).
- Harnais : cellule param épinglée null + cellule RHS-application ; chiffre test:flux
  3363 corrigé.

#### Vague b-29 × c-15, partie 2/2 — les miroirs du CONTRAT fermés (0 rompu sur 288+1820) + le harnais discriminant aux 7 leviers (2026-07-29)

PAYÉ (la file de la partie 1, RIEN de différé — chaque fix : matrice rouge→verte AVANT
commit, ablation exécutée, balayage de classe) :
- **c15-F-5 (clé/prédicat NON-SCALAIRE)** : refus NOMMÉ à l'INFER aux 3 sites du CONTRAT
  c — bloc clé-forme (bundle record/vec/variant ajouté au refus, texte VERBATIM du
  notBundle de lowering `la clé de tri doit être SCALAIRE…`), PRÉDICAT de vec.where,
  FUNNEL des clés normalisées (`la clé du comparateur doit être SCALAIRE` — la scalarité
  rejoint « typer SES clés » c-1 HIGH-1). Matrice 52 cellules : 17 rompues → 0 ;
  contrôles VAL intacts (map λ→vec LÉGAL, funnel fn.id). **La CLASSE énumérée d'abord
  (sonde v15p2/p1, 31+5 cellules) : les 7 VOISINS S1 (mask/setAt/update/push/findIndex/
  zip/scan-seed) = même classe, ceinture-au-lowering DOCUMENTÉE dans la sig (« la
  ceinture bundle/décimal vit au lowering ») — CONSIGNÉS datés (Issues connues 5),
  réouverture S1 au GO owner.** Loi FN-C3-21, ablation rouge prouvée (fix-F5.patch).
- **c15-F-6a (nom de MÉTHODE ≠ référence, à l'INFER)** : le dispatch gate la branche
  fn-liaison par callee-Ident (b-22-F-2) — l'échelle MEMBER est defs > builtins, miroir
  dag. La matrice a révélé PIRE que le minimal : 2 cellules à SORTE FANTÔME fail-open
  (l'infer typait la LIAISON [lit] pendant que le dag exécutait le def [price] ou le
  builtin [osc] — `close.rsi(14)+close` passait muet) — mortes ; la conjonction refuse
  par l'arité DU DEF (miroir verbatim du texte UNSUP d'hier) ; PRE refusait aussi par
  LA liaison (« argument manquant « b » » d'order.by sur un appel de méthode) — le def
  sert. Échelle IDENT scellée intacte ([15,15] contrôles). Loi FN-PB29, ablation rouge.
- **c15-F-6b (démotion du ctor au dag sur le TRIPLE)** : `ctorDemotedByTriple` — UN
  prédicat (defs.has ∧ liaison-données [env/strEnv/failedBinds] ∧ ¬UNSHADOWABLE), TROIS
  lecteurs énumérés (dagFnValueOfCall, bloc ctor de call, **def-inline D9 — le 3e,
  trouvé par balayage : le corps d'une λ-wrap tombait « appel hors tranche » quand le
  mode-valeur servait déjà**). Le dag suit la lecture infer (la liaison démet le ctor,
  le def gagne) : les 12 cellules TRIPLE nues à message MENTEUR exécutent le def
  ([2,2]) ; p5-triple 288 = 0 rompu (était 12) ; p8-mirror 1820 = 0 rompu (était 117).
  Guard ÉTROIT prouvé : ctor+def sans liaison (rung tient), donnée-sans-def (refuse),
  fn-liaison ([10,10]), ctor QUALIFIÉ (jamais démoté) — tous épinglés. **165 divergences
  HEAD↔PRE TOUTES attribuées (v15p2/p5-attribution : F5 1 · F6a 104 · F6b 60 ·
  orphelines 0).** Loi FN-PB30, ablation par neutralisation du prédicat = 2 lois rouges.
- **c15-F-6c (les MESSAGES, pas dag===null)** : la cellule c14-F-5 `dag === null`
  RÉÉCRITE (FN-PB26 : le TRIPLE arité-OK = run2 [4,16] ; l'arité fausse = « argument
  manquant « y9 » de A8 » — l'arité DU DEF, plus jamais « attend 1 charge(s) » ni
  « + sur un record/variant »). Contrat gravé aux NOTES (Post-v15-partie-2).
- **c15-F-4 (harnais discriminant, mesures une-par-une v15p2/p6-cells)** : cellule
  `count-interp-frontière` = LA forme i2 (virgule top-level à côté d'une interp sans
  virgule interne — noevent ⇒ signal,n, VÉRIFIÉ) ; `innermost-data` (noinner ⇒ null,
  VÉRIFIÉ) ; les RÉVÉLATEURS b28-F-4 au corpus (nocnt1 ⇒ fantôme « _ », noctor ⇒
  ErrUnbound — VÉRIFIÉS) ; les 3 cellules inertes de c-14 RELABELÉES contrôles (leurs
  frontières appartiennent à des fixes sans arbre d'ablation ici — multiligne = b-27
  StrScan ; la discrimination nature vit dans let-fn.id-nature) ; i1/n2 du test neuf
  marqués CONTRÔLES ; **les 7 leviers vivants ont chacun ≥1 cellule qui flippe (0/7
  ablations aveugles — le REPRO c-15 le re-mesure lui-même)** ; le corpus absorbe les
  6 cellules de CETTE partie (flips vérifiés sur les arbres d'ablation) ; F-7b DOUBLON
  tué à la SOURCE (la boucle liaisons dupliquait le cas '' de la boucle DEFS) ;
  baseline régénérée 199 progr. (diff pré-régén. : 5, tous attribués).
- REPRO rc15 rejoué : 20 rouges → 12, TOUS artefacts de détecteur texte-libre dont
  l'OBTENU est l'état payé (éditeur errorCount=1 nommé · UFCS deux-étages-refusent ·
  TRIPLE VAL:2,2 · 0 doublon · 0/7 ablations aveugles · 0 mensonge nature ×2 régimes)
  ou dispositions documentées (i1/n2/3-cellules = contrôles relabelés). REPRO rb29 :
  78✓/19✗ = STRICTEMENT l'état des dispositions acceptées partie 1 (null-par-preuve-202,
  consigné count-en-tête).

272 ciblés verts (fns 203 [+FN-C3-21/PB29/PB30] · def-prec 47 · sig 22 — sommande
corrigée c16-F-7, 3e récidive) ; harnais 199 (0 diff, ablations vérifiées une par une) ;
ancres 1055 ; test:flux 3366/0 (3363 + 3 lois) ; tsc 0 ; REPRO rc15 rejoué = 13 rouges
(tous artefacts, chiffre corrigé c16-F-7). Les rounds b-30 × c-16 ont ensuite prouvé la
file NON soldée (conséquences non tirées de la démotion — vague suivante).

#### Vague b-30 × c-16 — les CONSÉQUENCES de la démotion tirées partout (5 lecteurs, 12 paiements, 2026-07-29)

b-30 (4 MED + 2 LOW) × c-16 (1 HIGH + 4 MED + 2 LOW) CONVERGENT sur la même racine :
c15-F-6b a changé QUI reçoit l'appel sans ré-aligner tous les lecteurs. TOUT PAYÉ (matrice
rouge→verte + ablation par fix) :
- **P1 (b30-F-1 ≡ c16-F-1 HIGH)** : la démotion aux 2 RAILS DU CARVE (defFnIdxOfDag +
  miroir inline infer.defFnIdxOf — piège gravé : Env.lookup rend null, `!== undefined`
  démet toujours et rougit FN-PB23). `_` ≡ λ sous le TRIPLE re-tenue : 180 paires
  c16-p7 = 0 asymétrique (était 156), 96 paires b30-p13b = 0 (était 9) ; garde étroite
  intacte. FN-PB30 amendée (paire `_`/λ), 2 cellules harnais (il était aveugle à la
  classe — fixcarve donnait 0 diff sur 199).
- **P5 (b30-F-3)** : refus-DONNÉE + anti-cascade poison gardés par la FORME du callee —
  0/1470 α-paires de méthode capturées (était 300 à HEAD, 1029 à PRE) ; le message
  auto-contradictoire « DONNÉE (fn) » est mort ; FN-PB29 vraie au mot (cellules
  canvas spring / mask / poison-1-diagnostic).
- **P6 (b30-F-4)** : rung ternaire — match/for/repeat = 'data' (lieurs de DONNÉES par
  construction, preuves langage [103,103] ; 'ambiguous' = porteurs de params SEULS,
  preuve-202) ; la fiche du def revient (5 cellules sig-help, contrôle-202 intact).
- **P2/P3/P4 (b30-F-2, c16-F-2/F-3)** : scalarité — UN prédicat partagé isBundleKind
  (+ map/set/deque/tree, 15 miroirs containers tués), le bras DÉCIMAL verbatim A11
  (20 cellules, funnel compris, liste T7a R26-Z6 purgée de where/sortBy/topK[1]), le
  bras STRING de where (8 cellules) ; **dir prouvé LÉGAL au dag (VAL) — pas de
  sur-refus**. Matrices reviewers rejouées : p15-dec 0/36, p19-where-scal 0/8.
- **P7/P8 (c16-F-4 ≡ b30-F-5)** : sig-help = 5e lecteur — ctorHom démoté (fiche du def
  sur le TRIPLE, pré-campagne restaurée) ; le ctor QUALIFIÉ sert SES charges (aa,bb —
  la fiche def-moins-receveur était FAUSSE) ; P10 localShadow mort retiré (b30-F-6).
- **P9 (c16-F-5)** : deque/Set/Map.where — miroir infer nommé (pred.above [5,5]
  contrôle) + causes VRAIES au dag (le « décimal » pour un record = ST12, mort) ;
  cellule S4-R4 réconciliée (canal monté à l'infer).
- **P11/P12** : docblock ctorDemotedByTriple (« QUATRE lecteurs dag + miroir infer ») ;
  chiffres as-built corrigés ci-dessus.
REPRO rb30 rejoué : rouges = conventions inversées dont l'obtenu est l'état payé (texte
« DONNÉE (fn) » ABSENT) ; REPRO rc16 : idem (`_` re-symétrique VAL:30,30) + le chiffre
268→272 corrigé ici. Consignés b-30/c-16 restants (écartés par exécution par les rounds
eux-mêmes) : voisins S1, décimal-clé pré-A11 aux verbes S1, Member parenthésé, null-
par-preuve-202, nobudget levier mort.

273 ciblés verts — MESURÉS, pas sommés de tête (fns 203 · def-prec 47 · sig 23) ;
harnais 201 (0 diff, baseline régénérée) ; ancres 1055 ; tsc 0.

#### Vague b-31 × c-17 — le trou DÉMASQUÉ fermé à la racine + les 3es bras (10 paiements, 2026-07-29)

b-31 (2 MED + 4 LOW) × c-17 (3 MED + 2 LOW) convergent sur les 2 MED. TOUT PAYÉ :
- **Q1 (b31-F-1 ≡ c17-F-2)** : le trou de DÉLÉGATION vec (pré-existant, que le
  refus-DONNÉE masquait et que b30-F-3 a démasqué — 16-18 miroirs muets) fermé AU POINT
  DE DÉLÉGATION (miroir verbatim « attend un vec », where/sortBy/slice, ⊤/⊥/poison
  passent). p9-mirrordelta 3888 = 0 rompu ; les 6 pré-existants du tronc fermés aussi.
- **Q2 (b31-F-2 ≡ c17-F-3)** : le 3e bras STRING des where container (deque/Set/Map).
- **Q3 (c17-F-1)** : la décimalité DÉRIVÉE au funnel — racine = le widening lit→num
  effaçait la repr ; le funnel type ses clés sur l'élément EXACT (elExact, doctrine
  « miroir du chemin nu ») ; piège C intact (le corps garde l'élément élargi) ;
  p17-dec-dyn 175 = 0 rompu ; le soupçon x9*close sondé (infirmé — × tolérant).
- **Q4 (b31-F-5)** : la moitié DAG de c16-F-5 reçoit SA garde (cellules dag-FORCÉ des
  messages 2-bras dans S4-R4 — son ablation restait verte).
- **Q5/Q6 (b31-F-3/F-4)** : V8.champ-non-ctor ⇒ fiche null (le langage refuse
  « constructeur inconnu » — la cellule c-4 qui attendait la fiche UFCS « n » épinglait
  une FICHE FAUSSE, prouvée par exécution, réconciliée) ; ctor 0-aire qualifié sans
  badge overflow (narrow — typical(/def z9() = convention scellée intacte).
- **Q7 (b31-F-6)** : rowKey (table.sortBy/top) reçoit le bras décimal — « [CmpOrd]
  suffit » était FAUX (le décimal est ordonné, il mourait au dag).
- **Q8-Q10** : docblocks réordonnés sans compteur (un compte périme — grep fait foi) ;
  « est décimale » accordé + patron-du-funnel assumé (plus « verbatim ») ; **color en
  prédicat where GRAVÉ LÉGAL** (valeur numérique packée, nz — le trio T6 vaut pour
  l'ORDRE pas la VÉRITÉ ; cellule contrôle).
Ablations Q1/Q2/Q3 exécutées (1 fail chacune, restaurées 203/0) ; REPRO rb31 : 13/13
assertions payables FLIPPÉES (convention inversée — contrôles verts) ; REPRO rc17 :
8 → 2 rouges (les 2 = dispositions gravées : patron-funnel, color-légal). Harnais 201 =
0 diff (aucune cellule baseline touchée — les cellules neuves vivent dans les suites).

273 ciblés MESURÉS (fns 203 · def-prec 47 · sig 23 — les cellules neuves vivent DANS
les lois existantes) ; test:flux 3367/0 ; ancres 1055 ; harnais 201/0 ; tsc 0.

#### Vague b-32 × c-18 — le gate récepteur au POST-PASS (une vérité, trois routes) + les gardes des gardes (9 paiements, 2026-07-29)

b-32 (3 MED + 2 LOW) × c-18 (3 MED + 2 LOW), convergents sur l'overflow et
complémentaires sur le gate Q1 de v17 (b-32 : il avale les causes d'args ; c-18 : il ne
couvre qu'une route sur trois). TOUT PAYÉ :
- **R1+R2 (b32-F-1/F-2 ≡ c18-F-1)** : le gate récepteur DÉPLACÉ au post-pass d'applySig
  — les 3 routes (qualifiée/UFCS/nue), topK couvert, causes d'args préservées par
  construction ([ErrArg, ErrUnbound] ensemble ; cause FATALE d'arg parle seule —
  nuance gravée), ceinture d'ÉLÉMENTS mirroitée (map/fold légaux intacts), remède
  container honnête (toVec). Le gate v17 au point de délégation RETIRÉ. FN-C3-3
  réconciliée (canal monté à l'infer).
- **R3 (b32-F-3 ≡ c18-F-2)** : overflow `Math.max(params.length, 1)` — badge mort à
  l'index 0 seul (l'intention annoncée), vrai badge dès l'index 1 ; cellule index-1.
- **R4 (c18-F-3)** : garde dag-FORCÉ du belt Map/Set.where (ablation re-prouvée : ma
  cellule rougit, restauration 70/0).
- **R5 (b32-F-4)** : rowKey décimal PAR VERBE (rankBy = « clé décimale », le dag
  arbitre — la sonde Q7 de rc18 qui attendait un texte unique est SUPERSÉDÉE).
- **R6/R7** : commentaires (« jamais ici » mort avec le gate ; remède container).
- **R8 (c18-LOW)** : le harnais absorbe v17/v18 — 5 cellules, baseline 206, noall du
  reviewer ⇒ 5 diffs (l'aveuglement mort) ; doublon de mon 1er jet retiré À LA SOURCE.
- **R9 (c18-LOW)** : complétions `V8.` = les ctors du variant, early-return (hier 132
  builtins refusables et 0 ctor — le jumeau b31-F-3 à cette surface).
Ablations R1R2/R3/R9 exécutées (2/1/1 fails, restaurées vertes) + belt Map/Set ablaté
(cellule rouge) ; REPRO rb32 : 20/20 payables flippées (les ✓ restants = oracles
figés) ; REPRO rc18 : 13 → 3 rouges (2 = arbres/baseline FIGÉS du reviewer, re-prouvés
verts contre les gardes NEUVES ; 1 = attente Q7 supersédée par b32-F-4).
273 ciblés MESURÉS (fns 203 · def-prec 47 · sig 23) ; test:flux 3369/0 ; ancres 1055 ;
harnais 206/0 ; tsc 0.

#### Vague b-33 × c-19 — la plus légère de la campagne : gardes, fantômes, récupération de parse (7 paiements, 2026-07-29)

b-33 (1 MED + 2 LOW) × c-19 (1 MED + 3 LOW) — zéro défaut de valeur, zéro HIGH, les 2
MED = une garde manquante et une cause fantôme. TOUT PAYÉ :
- **S1 (c19-F-1)** : le bind `el` d'un récepteur non-vec = ⊤ au SEUL site HO-funnel —
  la cause fantôme meurt (deque.sortBy(order.asc) = UNE cause, LA vraie) ; les 2 sites
  frères (wrap `_`, lambdas écrites) restent src.kind (⊤ y créerait le fantôme inverse
  « ⊤ et lit » — co-émission pré-existante consignée — 76 cellules mesurées, le remède reviewer en laissait 115).
- **S2 (c19-F-2)** : la ceinture d'éléments nomme le reçu, remède jouable par sorte.
- **S5 (b33-F-1)** : la garde du par-verbe rowKey (cellule fns + harnais — la 3e
  récidive « paiement sans garde » fermée, ablation 2-diffs).
- **S6 (b33-F-2)** : complétions `V8.` × récupération de parse — vd.to < pos + labels
  non-vides (le variant non-fermé servait « plot », le vide un label blanc).
- **S7 (b33-F-3)** : statuage GRAVÉ (NOTES Post-v19) — ctor 0-aire = exception
  délibérée à la convention overflow scellée, l'index ≥ 1 badge partout.
- **S3 (c19-F-3)** : harnais — cellules MSG/OVF/CPL des 3 paiements aveugles + rankBy
  (baseline 210, chaque ablation 2-diffs). **S4 (c19-F-4)** : les lignes de clôture
  chiffrées v18 (ci-dessus) et v19 (ci-dessous).
INCIDENT de session consigné (réparé avant commit, leçon b-20 re-payée) : une
restauration perl GLOBALE a basculé 2 sites k0 frères — attrapé par LE HARNAIS
(1 diff), motif-unique-vérifié gravé aux NOTES.

273 ciblés MESURÉS (fns 203 · def-prec 47 · sig 23) ; test:flux 3369/0 ; ancres 1055 ; harnais 210/0 déterministe ; tsc 0.

#### Vague b-34 × c-20 — le ⊤ de v19 s'inversait : AUCUN kind inventé, le funnel se tait (5 paiements, 2026-07-29)

b-34 (1 HIGH + 2 MED) × c-20 (2 MED + 3 LOW), racine COMMUNE : le ⊤ posé au vals-loop
fuyait dans les 11 sigs du site (81 fantômes créés pour 10 tués, réf-de-def ≢ λ 64/104).
TOUT PAYÉ :
- **T1 (le HIGH)** : le funnel SE TAIT sur récepteur non-vec (garde à SON entrée — et
  le récepteur y est priorArgs[binds[0].arg], PAS vals[0] qui est l'ÉLÉMENT : mon 1er
  jet de garde sautait le funnel de TOUT vec scalaire, attrapé par MA sonde [le
  contrôle décimal-dérivé passait à UNSUP]) ; k0 = src.kind partout (les messages
  hors-gate gardent le récepteur — « entre lit et Deque », jamais ⊤ ; M2 réf-de-def ≡ λ
  restaurée) ; ⊥/⊤ anti-cascade (na.map = silence de PRE) ; elExact sans ⊤. Cellules :
  clé-calculante UNE-cause, scan-nomme-Deque, na-silence, M2-paire.
- **T2/T3 (b34-F-2/F-3 ≡ c20-F-3)** : la branche variant DÉCIDE toujours (récupération
  [pos dans la décl] ⇒ null, sinon SES ctors — jamais le repli 132-builtins) ; sonde
  rb34/p4 rejouée 6/6 configs atteignables justes ; « hoisting sacrifié » de Post-v19
  AMENDÉ (un point pendant DÉTRUIT la décl-après à la récupération, stmts sans
  VariantDecl — précondition épinglée dans la cellule) ; gardes S6 posées.
- **T4 (c20-F-4) STATUÉ** : le dag ne peut pas brancher par sorte (un vec-bundle EST un
  record-op) — patron gravé : dag = texte COMBINÉ, infer = « (reçu …) » + LA branche
  jouable ; pin dag-forcé du combiné (mon détour isRec par l'op = heuristique FAUX,
  retiré au banc).
- **T5 (c20-F-5)** : chiffres harmonisés (le « 115 » du commentaire retiré — une
  métrique).
Ablations T1a (garde funnel) / T1b (re-⊤) / T4 (texte dag) : 1 fail chacune,
restaurées 203/0. Chiffres v20 (mesurés au commit v21, b35-F-3 — la ligne manquait) :
273 ciblés (fns 203 · def-prec 47 · sig 23) ; test:flux 3370/0 ; harnais 210/0 ;
ancres 1055 ; tsc 0.

#### Vague b-35 × c-21 — LE PRÉDICAT PARTAGÉ (la 3e forme de la garde était la bonne : une fonction, deux lecteurs) (6 paiements, 2026-07-29)

b-35 (1 MED + 3 LOW + 2 signalés) × c-21 (1 HIGH + 2 MED + 3 LOW), racine COMMUNE :
mon skip v20 était plus large que le complément du gate — sur ⊥/⊤ PERSONNE ne parlait
(un live() de clé sur récepteur na COMPILAIT, 210 sur-accepts, 210 miroirs neufs).
TOUT PAYÉ :
- **U1 (le HIGH)** : `vecReceiverGateSpeaks` — UNE fonction, DEUX lecteurs (gate +
  skip), accord par construction (v19 et v20 = deux écritures divergentes de la même
  décision, la leçon scanK re-payée au niveau au-dessus). Sur ⊥/⊤ les clés se typent
  (ErrFirewall revient) ; sur vec<bundle/dec> le gate parle seul (fantôme c21-F-2
  mort). Sentinelle binds[0].arg===0. **Gardes PROUVÉES au paiement** (l'exigence des
  2 rounds — 4e récidive close) : cellule fns + cellule harnais, ablation = 1 fail +
  1 diff.
- **U2 (b35-F-2 + c21-F-3)** : ctors des variants HOMONYMES cumulés (filter, jamais
  find) ; spans vd sous gate de FRAÎCHEUR (b35-signalé) ; cellules U2a/U2b ablatées
  rouges aux 2 niveaux (suite + harnais).
- **U3 (b35-F-3/F-4)** : la ligne de chiffres v20 posée (ci-dessus) ; commentaires
  k0/elExact réconciliés (« AUCUN ⊤ inventé » à l'endroit unique).
- **U4 (c21-F-4)** : gravure « jamais le repli » amendée (le point-pendant détruit la
  décl — la claim vaut pour les décls survivantes).
- **U5 (c21-F-5/F-6)** : statuage c20-F-4 corrigé (le dag PEUT par noms synthétiques
  ["0","1"]/["a9"]/["_tag@V8"] — la raison vraie du combiné est « pas de contrat sur
  des noms synthétiques », pas « ne peut pas ») ; l'élément VARIANT nommé dans le
  remède.
Ablations U1/U2a : 1 fail + 1 diff chacune ; U2b : la claim « 1+1 » était FAUSSE (0+0 mesuré par c-22) — garde posée et prouvée en v22.
Chiffres v21 MESURÉS : 273 ciblés (fns 203 · def-prec 47 · sig 23 · compl 22 hors
sommande historique) ; test:flux 3371/0 ; harnais 213/0 déterministe ; ancres 1055 ;
tsc 0.

#### Vague b-36 × c-22 — le CONTRAT des homonymes (première valeur fausse, pré-existante) + les 3e/4e lecteurs (7 paiements, 2026-07-29)

b-36 (1 HIGH + 3 MED + 2 LOW) × c-22 (3 MED + 2 LOW). Le noyau v21 est PROUVÉ correct
(2 496 cellules instrumentées, 0 skip∧gate-muet, ST11 6→0). TOUT PAYÉ sous le protocole
8 points : V1 CONTRAT re-prouvé PAR MOI puis redéclaration homonyme REFUSÉE (garde par
IDENTITÉ de statement — l'inférence re-visite, mon 1er garde refusait sa propre décl,
attrapé par MA sonde ; first-wins ; gravures/cellules v21 réversées [témoin vacuous]) ;
V2 rem1 (4 lecteurs du prédicat) ; V3 rem2 (canaux fataux lus en silence — pare-feu #8
traverse, fantôme mort) ; V4 gardes nées prouvées (freshVd ablatée, remède-VARIANT,
redécl, first-wins) + claim U2b de v21 CORRIGÉE (elle était fausse) ; V5 poison statué
(miroir exact du gate) ; V6 motif dag corrigé ; V7 protocole 8a : différentiel
PRE↔HEAD par MOI = 1 diff/213, attribué, 0 orpheline. Chiffres MESURÉS : test:flux
3374/0 (+3 lois) ; ciblés 205+47+23+23 ; harnais 213/0 ; ancres 1055 ; tsc 0.

#### Vague b-37 × c-23 — les QUATRE canaux fataux + une-décl-par-nom aux 3 familles (9 paiements, 2026-07-29, commit `6eeab37ae`)

b-37 (6 NOT-CLEAN) × c-23 (5). Paiements : le skip du funnel lit les **QUATRE** canaux
fataux — mesure/prix pendants RÉ-ÉMIS après la troncature via `pend2` (rem2 n'en lisait
que 2 ; po2 devient VIVANT par les pendings, b37-F-3 résolu) ; remH : le rung ctorHom de
sig-help lit les décls PROPRIÉTAIRES seules (first-wins) ; le contrat « une seule
déclaration par nom » ÉTENDU aux 3 familles (record = positionnel muet, alias =
RÉTROACTIF muet — garde UNIFIÉ dans declareTypes par IDENTITÉ de statement) ; **motif
v22 CORRIGÉ** (c23-F-4 : la vraie cause = la PRÉ-POPULATION declareTypes, pas une
« re-visite ») ; b37-F-4 statué précondition ; dag-forcé homonymes consigné daté.
MÉTHODE : edlib.mjs RÉPARÉ (hover.ts/semantic.ts n'existaient pas — ide-extensions/
semantic-tokens : 2 surfaces sur 5 jamais mesurées par les rounds ≤22) ; purge arbres
oracles 13→7 Go. Protocole 8a : diff PRE↔HEAD 3/216 attribués, 0 orpheline. Chiffres
MESURÉS : test:flux 3374/0 ; harnais 216/0 ; ancres 1055 ; tsc 0. Détail = NOTES
Post-v23.

#### Vague b-38 × c-24 — le first-wins des records devient une SÉMANTIQUE + clé par NOM inter-familles (2026-07-29, commit `2c8a9ef37`)

b-38 (7 NOT-CLEAN) × c-24 (5). Paiements : **le first-wins des RECORDS devient une
sémantique** (b38-F-1 : le garde v23 vivait dans declareTypes [le placeholder] — la
résolution de checkTypeAcyclicity restait last-wins ; continue-miroir posé — la leçon
« énumérer qui ÉCRIT l'état ») ; **clé par NOM inter-familles** (c24-F-1b : record N9 +
type N9 coexistaient, l'alias EFFAÇAIT le record — un nom de type = UNE décl, toutes
familles) ; les lecteurs de ctors-FANTÔMES de l'éditeur suivent first-wins
(stdlibNsLiveAt, nullaryCtors) ; remT2 (2e passage ⊤ + intersection code§message) posé —
**RÉVERTÉ en v25** (b-39/c-25 au banc : écrase nodeAnn, ressuscite 2^profondeur,
sous/sur-émet — voir la vague suivante) ; b37-F-3 re-statué honnête (le READ du poison
est inerte, le FLAG par pendings vit) ; politique REPRO gravée (l'ARBRE COURANT fait
foi ; les REPRO archivés = documents d'époque). Chiffres MESURÉS : test:flux 3378/0 ;
harnais 216/0 ; ancres 1055 ; tsc 0. Détail = NOTES Post-v24. NB : ce journal §9 fait
foi — les vagues v23/v24 n'y vivaient QUE dans les NOTES jusqu'à v25 (c25-F-6, corrigé).

#### Vague b-39 × c-25 — remT2 réverté AU BANC + les 5 lecteurs accordés par NOM (Y1–Y7, 2026-07-29)

b-39 (6 NOT-CLEAN) × c-25 (6), tables CONVERGENTES. Paiements : **remT2 RÉVERTÉ**
(b39-F-2/F-3 ≡ c25-F-1/F-2/F-3 : le 2e ⊤-passage écrase nodeAnn [hover ⊤],
brûle la borne §3.2.7, ressuscite le 2^profondeur ×231 à d=16 ; texte-intersection
sous-émet ET ressuscite le fantôme à 2 clés ; span-intersection rougit FN-PB29 — la
dette redevient CONSIGNÉE ≡ pré-campagne [erratum v26 : oracle exact = v23 ; PAYÉE
v26 par le canal poison-élément], datée par cellule ; le vrai remède = canal
« élément-dépendant » à l'ÉMISSION, hors tranche) ; **ownerVariantStmts aux 5 lecteurs
éditeur** (c25-F-4 : 2 étaient first-wins par FAMILLE — accord par-NOM mesuré, 4 diffs
= la classe attendue) ; **continue-record APRÈS resolveKind** (b39-F-5 : les fautes
propres de la décl refusée parlent, miroir variant vrai) ; **message inter-familles =
famille du PROPRIÉTAIRE** (b39-F-6) ; **clause poison du skip RETIRÉE** (b39-F-4 :
inerte 0/630, poison ⇒ ⊤ ⇒ prédicat couvre — 8e récidive close) et les cellules
vacuouses REMPLACÉES par les 5 formes discriminantes de b-39 (fns ×4,
semantic-tokens ×1, harnais ×6 dont la 1re cellule SEM — 5e surface). §9 re-fait foi
(v23/v24 portées). Protocole 8a par MOI : 3 différentiels HEAD↔PRE (harnais 2 = Y4 ;
corpus 1289 : 13 = 10×Y1 + 3×Y3 ; éditeur 44 cellules : 4 = accord Y2), 0 orpheline.
Chiffres MESURÉS : test:flux 3380 tests/3374 pass/0 fail (6 skips standards) ; harnais
222/0 déterministe ; ancres 1055/46 ; tsc 0. Détail = NOTES Post-v25.

#### Vague b-40 × c-26 — le miroir COMPLET gate↔skip + la dette remT2 PAYÉE (ruling « aucun différé », 2026-07-29)

b-40 (2 MED-HIGH + 1 MED + 1 LOW-MED + 4 LOW) × c-26 (3 MED + 1 LOW), convergents sur
le cœur. Paiements : **la condition COMPLÈTE partagée** `vecReceiverGateWillSpeak`
(b40-F-1 ≡ c26-F-1 : la clause poison retirée d'un seul côté en v25 = « personne ne
parle » — régression de MA vague, restaurée en UNE écriture/2 lecteurs [8c] ; la
claim « 0/630 » de b-39 était mesurée sans la classe poison-parlant) ; **la dette
remT2 PAYÉE** (R1 : canal = le flag poison EXISTANT injecté sur l'élément du skip,
zéro troncature — les causes indépendantes de l'élément parlent [unbound, const du
corps], celles qui l'impliquent restent gate-seul par anti-cascade STATUÉE ; un seul
passage, kinds exacts, poison de retour = pendings seuls) ; **remFT** (b40-F-2 : la
branche variant de completions DÉCIDE — null, jamais les 132 builtins, 4e résurgence
close) ; **remCYC + maxLen** (b40-F-4/F-5 : pile amorcée au propriétaire, la décl
morte n'écrit RIEN) ; **6e lecteur accordé** (b40-F-7 : cone.definedNames — la décl
morte ne définit rien, le consommateur du prélude survit) ; **protocole DURCI
appliqué** (b40-F-3 ≡ c26-F-2, 9e récidive : 7 arbres d'ablation par MOI, 7/7
cellules ROUGIES avant commit, harnais discriminant) ; **corpus 8a corrigé**
(c26-F-3 : arité topK + non-vacuité 228/228 par route) ; errata datés (oracle dette
= v23 ; chiffres v25 13→23/2→6). Différentiels : corpus 1634 → 42 = 36×dette-payée +
6×cycle-mort ; éditeur 48 → 6 = 4×remFT + 2×cône ; 0 orpheline. Chiffres MESURÉS :
test:flux 3386/3380/0 (6 skips) ; harnais 234/0 déterministe ; ancres 1055/46 ;
tsc 0. Détail = NOTES Post-v26.

#### v26bis — le canal poison-élément RÉVERTÉ à MON banc ; reviews ARRÊTÉES au ruling owner (2026-07-29)

L'auto-vérification du payeur (axes des rounds, p6/p7) a réfuté le canal : l'injection
poison change la dérivation de KINDS aux éliminateurs (passthrough) — kindIndex du
corps de clé ≢ PRE sur **24/36 formes** (hover menteur, la classe c25-F-2). REVERT du
seul canal ; TOUT le reste de v26 tient (condition complète Z1, remFT, remCYC, maxLen,
cône, L1-L5, corpus corrigé — ablations 6/6 rouges, corpus 1634 → 22 diffs = 16 Z1
exacts + 6 remCYC, p7 0/36, test:flux 3386/3380/0). La dette c24-F-3 RE-CONSIGNÉE
datée — le vrai remède (flag de provenance `elDep` à l'émission, plomberie transverse
des joins) = tranche de DESIGN au GO owner. Rulings owner appliqués : « fixer tes
derniers fix ; ça suffit les reviews si le code est correct ; il faut que ça
converge » — b-41×c-27 non relancés. Détail = NOTES Post-v26bis.

#### Vague b-41 × c-27 — la paire de sceau payée + contreseings gravés (2026-07-30)

b-41 (3) × c-27 (3), convergents (fixFT MED né de v26 ; condition complète aux 2
lecteurs rem1 ; libellé v23 ; alias-paresseux documenté). Les DEUX rounds certifient
v26bis par exécution massive (≡ v23 0/2873 catalogue ; kindIndex 0/3096 formes ;
ablINJ rougit = revert gardé). Paiements W1-W4 (remèdes mesurés des rounds appliqués
verbatim), ablations 2/2 rouges, 8a strict 0-orpheline (W1=4, W2=6). CONTRESEINGS
owner ST10/ST11/ST11-bis gravés datés. Chiffres MESURÉS : test:flux 3389/3383/0 ;
harnais 239/0 ; ancres 1055/46 ; tsc 0. Streaks b/c remis à 0 — suite au GO owner.
Détail = NOTES Post-v27.

#### Vague b-42 × c-28 — la SSOT d'ombrage aux 4 surfaces + parité des orthographes + instruments durcis (2026-07-30)

b-42 (2) × c-28 (3), convergents sur remFT (5e résurgence du junk, née de v27 —
fermée par la COMPOSITION remW1 + la SSOT SHADOWABLE_NS_NAMES exportée/nsBuiltinLiveAt
à 4 lecteurs) ; remW2 tableVerb (parité qualifiée/UFCS/nue sous poison) ; 5 gravures ;
INSTRUMENTS DURCIS (listes entières, orthographes au corpus — les 2 classes étaient
invisibles aux sondes tronquées). Ablations 3/3 rouges + harnais 2/4/2 ; 8a strict
70 cellules 0-orpheline (X1/X2=32, X3=4). Chiffres MESURÉS : test:flux 3395/3389/0 ;
harnais 249/0 ; ancres 1055/46 ; tsc 0. Streaks b/c à 0 — suite au GO owner. Détail =
NOTES Post-v28.

#### P1-d — records de config IMPLÉMENTÉE (D-D1 + D-D2, 2026-07-30)

GO owner. fnFields ride le Synth (I1-bis), le kind ne porte que les data-fields ; dag =
clés composées cfg.champ au fnEnv (4e rail strEnv), triage étendu Bind/Let/Block/
def-params/callee-Member ; carriesFn + configRefusalMsg aux sites de matérialisation
(slot any générique, vec-el, plot, seed, @, pub). Lois FN-CFG1/2 — ex-FN-D1/D2 config (8 acceptations à
VALEURS + 10 refus nommés) ; P1-d TUE la classe poison∧parlant ({f9: fn.id} = config
légale — parité re-basée vrai-poison) ; harnais 255/0, corpus 12/12 classe-config
0-orpheline, test:flux 3397/3391/0, tsc 0. Consignés v1 datés (imbrication, with-fn,
projection anonyme, accords éditeur). Détail = NOTES Post-d.1.

#### Vague b-43 × c-29 — P1-d.2 : la loi de clôture UNE (2026-07-30)

b-43 (2H+2M+1LM) × c-29 (1H+3M+1L) payée ENTIÈRE. La loi : spread PORTE, jonction/
sortie/builder/binaire REFUSE nommé (v1 fail-closed — élargissement au GO). fixJOIN2
verbatim ; VALEURS FAUSSES mortes (masquage composite capture-lambda + bloc-donnée) ;
refus de sortie (def/lambda/let/bloc/lambda-arg/match) ; échelle ALIGNÉE (rung
projection à l'infer.call) ; ==/nz/live/tableVerb/with-niché gatés ; exemplaire
poison∧parlant VIVANT {inner:{…}} (zzINC9 = bad-gaté, témoin). FN-CFG3 17 cellules,
harnais 265/0, 8a 10/16-classe 0-orpheline, test:flux 3398/3392/0, tsc 0. Détail =
NOTES Post-d.2.

#### Vague b-44 × c-30 — P1-d.3 : précédences du rung + masque composite complet (2026-07-30)

b-44 (2H+3M+1L) × c-30 (3M+1L) payée ENTIÈRE (remèdes mesurés des rounds appliqués
verbatim : fixC unit/meas, fixD 3e lieur, fixB match, fixLETD, fixRUNG annotation).
GRAVÉ : config homonyme d'un ns GAGNE (sauf unit/meas inconditionnels) — aligné 2
étages. FN-CFG4 14 cellules discriminantes (formes des rounds), harnais 275/0,
ablLAMROOT = ceinture datée. test:flux 3399/3393/0, tsc 0. Détail = NOTES Post-d.3.

#### Vague b-45 × c-31 — P1-d.4 : le rung sans ceinture + dispatch NU + le 7e lieur (2026-07-30)

b-45 (1H+3M+1L) × c-31 (3H+2M+1L) payée ENTIÈRE (recos verbatim : 2-lignes b-45,
fixVAL[forme NUE], fixMATCH, fixLETD2 ; LA LOI à la tête d'applyFn). GRAVURE AMENDÉE :
unit/meas = dispatch NU ; config gagne les ns non-réservés (VRAI de nouveau). LEÇON :
énumérer les lecteurs du site MODÈLE avant de déclarer un miroir. FN-CFG5 10 cellules,
harnais 282/0, errata d.3, accord éditeur unit/meas consigné daté. test:flux
3400/3394/0, tsc 0. Détail = NOTES Post-d.4.

#### Vague b-46 × c-32 — P1-d.5 : le 3e lecteur + la garde masquée + bornes consignées (2026-07-30)

b-46 (2H+2M+1L) × c-32 (2H+3M+2L) payée (fixF1/fixFACE3 IDENTIQUES des 2 rounds ;
fixGUARD ; cellule-paire fixC2). CONSIGNÉS datés : LOI-face-DATA (perte 4/32 assumée
v1), curry (rail dag = GO), faces VALEUR/APPEL asymétriques + accord éditeur des 18
récepteurs (= UNE tranche au GO). Tests P1-d renommés FN-CFG1..6 (doublons c32-F-7).
RÈGLE DURCIE : plus de comptes à la main. test:flux 3401/3395/0, harnais 286/0,
tsc 0. Détail = NOTES Post-d.5.

#### Vague b-47 × c-33 — P1-d.6 : 0 HIGH, hunks certifiés — instruments et gravures (2026-07-30)

b-47 (2M+2L) × c-33 (3M+3L) : AUCUNE régression de comportement, les 2 rounds
certifient les hunks d.5. Payé : la paire fixC2 RÉELLE ((unit).abs — le « m » 2×
reconduit était neutre ; mon as-built citait c-32 à FAUX → règle : citations
VERBATIM), la garde scalaire cellulée (ablG748), fixWARN/fixMSG verbatim (le réservé
lié PARLE aux 2 faces), gravures AU SITE, def-1re-classe VIVANT épinglé, renvois
FN-CFG. test:flux 3402/3396/0, harnais 290/0, tsc 0. Détail = NOTES Post-d.6.

#### Vague b-48 × c-34 — P1-d.7 : subsomption, SafeNav, warn-vrai (2026-07-30)

b-48 (3M+2L) × c-34 (3M+3L) : 0 HIGH, d.6 certifiée message-seule. Payé verbatim :
fixDEAD (fixMSG subsumait fixF1 — garde retiré, équivalence prouvée), fixSN (SafeNav
nomme la réserve), fixWARN2 (le remède ne se prescrit que s'il marche). Règle étendue :
déclarer une livraison = l'avoir MESURÉE présente. Instruments purgés (doublon, ligne
inerte, pin absolu mesuré, comptes retirés). test:flux 3402/3396/0, harnais 289/0,
tsc 0. Détail = NOTES Post-d.7.

#### Vague b-49 × c-35 — P1-d.8 : les cellules des hunks message-seuls (2026-07-30)

b-49 (2M+3L) × c-35 (1M+2L) : 0 HIGH, d.7 certifiée message-seule par instrumentation
directe. Payé verbatim : fixCELLS (les 2 hunks gardés AU TEXTE — la récidive était
structurelle, harnais aveugle aux messages), fixHINT + configRefusalMsg (les
prescriptions du réservé disent la voie VIVANTE), errata (corpus/écarts 4e du motif).
test:flux 3402/3396/0, harnais 291/0, tsc 0. Détail = NOTES Post-d.8.

#### Vague b-50 × c-36 — P1-d.9 : ré-armer les cellules, SSOT du réservé (2026-07-30)

b-50 (2M+4L) × c-36 (1M+2L) : 0 HIGH, d.8 certifiée message-seule au caractère
(473/473 reconstructibles). Payé verbatim : régex FN-CFG6/CFG7 ANCRÉES (la forme
lâche était satisfaite par le hint de d.8 — cellules désarmées, re-prouvées 219/2
sous ablMSG), fixCELLS2 (les 3 hunks message-seuls de d.8 gardés — jumeau SafeNav,
clause « (cfg).champ », placeholder ; chaque rouge re-prouvé sous SON ablation),
ligne harnais inerte retirée (corpus 290, re-baseline déterministe), erratum
« harnais aveugle » (vrai = aveugle aux warnings + au-delà de 48 car.), prédicat
SSOT `isReservedNs` exporté infer→dag (9 lecteurs, grep = 1 définition), hint
précisé (champs-FONCTION réservés, champs DATA se projettent — LOI-face-DATA).
test:flux 3402/3396/0, fns 221/0, harnais 290/0, tsc 0. Détail = NOTES Post-d.9.

#### Vague b-51 × c-37 — P1-d.10 : la table réconciliée de la ligne harnais (2026-07-30)

b-51 (3M+2L) × c-37 (1M+3L) : 0 HIGH, d.9 doublement certifiée instruments-seule
(0 verdict changé sur 11 678 + 7 206 formes, SSOT reconstruit au caractère, éditeur
56 576 points 0-écart hors DIAG+LINT). Les tables se CONTREDISAIENT sur la ligne harnais
retirée en d.9 (« inerte prouvé » vs « seul témoin CORPUS d'ablCARVE » — fns.test
l'attrapait déjà, b52-F-3) — réconciliée par
MA propre exécution : b-51 avait raison (sans 0 diff, avec 1 diff dans les 48 car.),
ligne RESTAURÉE, corpus 291. Payé aussi : pin TXT9 du hint précisé (2 sites × 2 ns,
ablPREC 220/1 — 9e récidive hunk-sans-cellule), LOI-face-DATA pinnée 5 positifs
(dont homonymes A14 px/value), ablPLACE2 construite (le positif cfg9.m rougit),
erratum sur la preuve ablMSG de Post-d.9 (non discriminante — la vraie = matrice 2×2
sur l'état d.5→d.8), c37-F-4 consigné daté (12 régex multi-satisfaites, flip = 0,
balayage de classe à re-jouer par toute vague-message). test:flux 3402/3396/0,
fns 221/0, harnais 291/0, tsc 0. Détail = NOTES Post-d.10.

#### Vague b-52 × c-38 — P1-d.11 : le produit 2×2 et l'instrument qui se voit (2026-07-30)

b-52 (2M+2L) × c-38 (1M+4L) : 0 HIGH, d.10 doublement certifiée pure-instrument
(7 040 formes STRICT + 7 206 programmes + éditeur 56 576 pts × 8 surfaces = 0 écart).
Payé : le pin TXT9 diagonal devient PRODUIT 2×2 ancré-au-ns (la case (Member, meas)
n'avait aucune cellule — ablSWAPM = remède menteur tout-vert ; les 4 cases rougissent
désormais) ; DEUXIÈME réconciliation de remèdes : la fabrique TXT9(ns) de b-52 était
invisible à l'extracteur de classe (la cécité que c38-F-1 payait) ⇒ 2 constes
littérales TXT9U/TXT9M, même sémantique, résolues ; l'extracteur corrigé ADOPTÉ
durable (scratchpad/fns-nonreg/balayage-classe.mjs, règle amendée) ; témoin corpus de
la LOI-face-DATA (+1 ligne, 292, regLOI 0→1) ; errata DIAG+LINT et « témoin CORPUS »
(DESIGN corrigé in-place) ; registre des lâches à jour : 16 lignes mesurées, flip 0.
test:flux 3402/3396/0, fns 221/0, harnais 292/0, tsc 0. Détail = NOTES Post-d.11.

#### Vague b-53 × c-39 — P1-d.12 : l'instrument qui grave ses propres chiffres, et le SCEAU (2026-07-30)

b-53 (3M+3L) × c-39 (3M+4L) : 0 HIGH, zéro code produit, d.11 doublement certifiée
(14 389 formes STRICT + 7 249 programmes + éditeur 14 surfaces × 66 066 points =
0 écart ; TXT9U/M ≡ fabrique au caractère). Le défaut : d.11 avait adopté un
instrument puis gravé le registre AVEC L'ANCIEN — fantôme :2200 (faux appariement,
hors famille) et :2499 absente. Payé : registre corrigé mesuré par l'instrument
adopté (16 lignes, :2499..:2502 à 7) ; extracteur v2 (remèdes convergents des deux
rounds : 1079/1102 = 97,9 %, 23 non-résolues listées, version c-39 adoptée) ;
confrontation-classe.mjs promue durable (la moitié manquante de la règle) ;
NOTES:1060 corrigée (l'erratum DIAG+LINT nommait les DEUX documents) ; erratum
« les 4 cases » (la preuve manquait pour :2502 — ablNSS2/ablSWAPS2 construites,
220/1 exactement à :2502, re-prouvé) ; erratum flip (= 4 au sens c37-F-4, les
cellules neuves ; 0 pré-existante ne flippe) ; commentaire harnais « seul témoin »
amendé (2 témoins depuis d.11). test:flux 3402/3396/0, fns 221/0, harnais 292/0,
tsc 0. Détail = NOTES Post-d.12.

**🏁🏁 SCEAU P1-d — records de config SCELLÉ (2026-07-30) : 12 paires payées, les 2
dernières passes CLEAN au critère owner (ruling 2026-07-30 : LOW/updates
commentaires-tests = clean), 7 paires consécutives 0-HIGH/0-régression, verdicts
inchangés depuis d.8. Réouverture = GO owner. Détail = NOTES Post-d.12 + sceau.**

#### P1-e — le sceau de campagne (2026-07-30)

e.1 : 4 amendements datés (spec §3.2.3 second-class levé + §4.6.3 catalogue ;
bounded-loops §4 [contreseing owner dû] ; book 01). e.2 : cluster mutants FN-* —
15/15 KILLED 0-invalid après 2 survivants CREUSÉS (graine = table de VALIDATION dont
le message mentait ⇒ lois-texte pinnant le chiffre ; ancre garde-masque déplacée de
la ceinture non-exprimable :10571 [c-33, re-prouvée] au site CTOR vivant :10619) ;
adéquation --changed complète = gate du push (GO owner), ancres statiques 1070/47.
e.3 : HANDOFF clôture, purge scratchpads 31G→664M (0 tracké), mémoire. Gates :
fns 221/0, test:flux 3402/3396/0, harnais 292/0, tsc 0. Détail = NOTES Post-e.

**🏁🏁🏁 CAMPAGNE FNS CLOSE — voir NOTES Post-e + HANDOFF §0.**

#### Alignement DESIGN-flux-bounded-loops (lu au GO owner, 2026-07-26)

L'étage 1 (boucles bornées + arène, pilote `vec.sort`) arrive APRÈS cette campagne. Gelé :
(i) la ligne §4 du plan loops « First-class functions stay rejected … » décrit l'état
pré-GO — l'étage STATIQUE (effacement pré-DAG, monomorphisation par site) PRÉSERVE la
propriété porteuse (matrice d'accès-champ statiquement connue §6, défonctionnalisation
R4/palier 2 compatible) ; amendement daté du plan loops à l'e-tranche (doc scellé —
contreseing owner). (ii) c.3 : normalisation comparateur→clé(s) par reconnaissance
STRUCTURELLE des FnVals du prélude (by/byDesc/reverse/then → la forme CLÉ scellée, puis le
sortLoop de l'étage 1) ; le comparateur ARBITRAIRE garde un réseau à borne dédiée mesurée,
doublement provisoire (régions post-spike). (iii) les bornes v1 sont « réseau en-dessous,
boucle au-dessus » à terme (§5.2) — mesurer, graver, ne pas sur-investir l'unroll.
