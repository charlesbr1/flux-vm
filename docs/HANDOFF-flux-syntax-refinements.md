# HANDOFF — campagne syntaxe flux (plan `DESIGN-flux-syntax-refinements.md`)

**État au 2026-07-26 (soir).** La campagne est **TERMINÉE, statués owner compris** : S1-S3 +
Q1 + **F α/β** (moteur d'utilité = autorité unique ; motifs profonds, témoin, E levée,
doctrine na-de-charge R9) + **Q4b** (ctor QUALIFIÉ en motif `T.A`/`W.S(v)`/`W(In.A)` —
résolution exacte, F2 sur le nu, statué FAIRE) + **G2** (record-en-charge C29 : la
revendication β « inatteignable » était FAUSSE — corrigée, lois payées) + **W**
([WarnDeadArm] dans l'espace RUNTIME — le complément de R9 ; quatre morts warnent, trois
protégés jamais) + **D** (arbres de décision : ZÉRO code — le hash-consing global du dag
fait déjà le partage, 15 cmp pour 24 bras profonds, preuve au §7). **Q5 statué : NE PAS
FAIRE** (idiome `S(v) if v == 0 ->` gravé). **Q4a (join des liaisons) : DÉFÉRÉ sur friction
mesurée.** TOUT est CONTRESIGNÉ owner 2026-07-26 — **LA CAMPAGNE EST CLOSE** (seul différé propre : Q4a, sur friction mesurée).
Worktree `~/m0trading-syntax`, branche `syntax-lane`. Journal complet = §7 du plan.

Ce fichier est la reprise ; le **journal as-built** vit dans `docs/DESIGN-flux-syntax-refinements.md` §7
(rounds de revue, constats payés, décisions), et fait foi sur le « pourquoi ».

---

## 1. Ce qui est livré

| Tranche | Candidats | Forme | Tests (lois) | Corpus |
|---|---|---|---|---|
| S1 | **B** séparateurs · **C** commentaires de bloc | `1_000_000` · `/* … */` | `src/flux/lang/lexer-refinements.test.mjs` | `34-lexer-refinements.flux` |
| S2 | **A** compréhension à accolades | `for c in xs { … }` | `src/flux/lang/comprehension.test.mjs` | `35-for-braces.flux` |
| S3 | **D** gardes · **E** alternances | `pat if c -> e` · `A \| B -> e` | `src/flux/lang/match-guards.test.mjs` | `36-match-guards.flux` |
| Q1 | retrait de la flèche de `for` | `for … ->` REFUSÉ, avec remède | dans `comprehension.test.mjs` | rejet `47-for-arrow.flux` |
| F/α | moteur d'utilité + bascule | `usefulness.ts` = l'autorité | `usefulness.test.mjs` (oracle énumératif) · `match-battery.test.mjs` (golden 2301 cas) | le golden EST le corpus |
| F/β | motifs PROFONDS + témoin + E levée | `W(A)`, `V(W(B))`, `S(v) \| R(v)` | `match-deep.test.mjs` (L1-L9 : témoin, piège tag-const, na-de-charge, I7) | `37-deep-patterns.flux` |

**A-G : CODE-COMPLET.** **G = CLOS** (doctrine formateur « une seule forme, zéro option »). La suite = contreseings + Q4b au GO (§7 du plan).

Gates au moment du push : `npm run check` vert (**14 820 tests, 0 échec**), `check-flux-docs`
CLEAN sur les **deux** arbres (`docs/flux` et `docs/site`), `check-flux-svg` CLEAN (67 figures),
**20/20 mutants** de catalogue neufs, 0 invalide.

### Les lois, et où elles vivent

- **S1/L1** « un commentaire est du BLANC » : retirer un commentaire ne change pas l'AST.
  Couvre les 4 miroirs qui lisent du source brut (`kids()`/`gapScan()` d'`ast.ts`, l'overlay
  d'opérateurs, l'automate `StrScan`). **S1/L2** « bloc ≡ ligne » (matrice appariée, décision
  de TERM position par position). **S1/L3** « le séparateur meurt à l'AST ».
- **S2/L1** « une seule forme d'enfant » (`children: UiChild[]`). **L2** splice dans l'ordre du
  bloc, budget n×k. **L3** un seul enfant canvas suffit à exiger la collection bornée
  (`isCanvasChild`, partagé infer ⇄ budget de scène).
- **S3/D** « une garde ne couvre RIEN » sur les **quatre** sites de couverture · « une garde
  `na` n'est pas prise » (`nz(g,0)`) · un bras gardé ne plie jamais · un attrape-tout gardé
  n'arrête pas la chaîne. **S3/E** « l'alternance couvre l'union » et `A|B -> e` ≡ les bras
  dépliés. Différentiel **interp ≡ wasm** sur 6 programmes des formes neuves.

### Filet de mutation (le contrat de non-vacuité)

`node --experimental-strip-types scripts/flux-mutate.mjs --only=S1-` (idem `S2-`, `S3-`, `Q1-`).
20 mutants, un par pièce/par site, chacun remettant l'état pré-tranche. **Tout doit être
`killed`, 0 `invalid`.** Un `invalid` = la needle ne matche plus (refactor) ⇒ **ré-ancrer**,
jamais supprimer (précédent : deux mutants S2 ré-ancrés après le refactor Q1 du lowering).

---

## 2. Le terrain (ancres SYMBOLES — `infer.ts`/`dag.ts` brassent leurs numéros de ligne)

| Pièce | Fichier | Ancre |
|---|---|---|
| Production des bras | `src/flux/lang/grammar/flux.grammar` | `MatchArm { pattern ("\|" pattern)* (kw<"if"> condExpr)? ARROW expr }` |
| Motif de ctor | idem | `CtorPat { Ident "(" (Ident ("," Ident)*)? ")" }` ← **le site de F** |
| AST | `src/flux/lang/ast.ts` | `interface MatchArm` (`patterns: Pattern[]`, `guard`), `type Pattern`, `matchArm()`, `patternOf()` |
| **Exhaustivité (post-bascule α)** | `src/flux/lang/infer.ts` | `private match(…)` → la marche CONSTRUIT `rows` (+ `naSeen` pour le narrowing), puis **trois requêtes** `useful1` dans l'ordre historique (missing-ctors / PLAIN / NA), `guardedOnly`/`hint` inchangés |
| **Le moteur (l'autorité)** | `src/flux/lang/usefulness.ts` | `usefulness(tys, rows, q)` → `sigOf` / `headMatches` / `headInSig` (HABITATION) / `specializeRows` / `defaultRows` / témoin `rebuildWitness` ; oracle énumératif + batterie gelée dans `usefulness.test.mjs` / `match-battery.{test.mjs,golden.txt}` |
| Desugar variant | `src/flux/lang/dag.ts` | dans le cas `'Match'` : `asCtor`, `lastLive`, `naTarget`, `sel2`, `guardOf` |
| Desugar scalaire | idem | `taken`, `guardOfS`, `selS`, `usedNaArm`, `clockNaHold` |
| Desugar record | idem | branche `skRoute === 'record'` (un bras, un motif, sans garde) |
| Diagnostic guidé | `src/flux/lang/parse.ts` | `diagnoseForArrow` (patron des deux voisins `diagnoseDeepNesting`/`diagnoseNonAscii`) |

**Quatre** sites apportent une ligne ctor (pas trois) : le motif parenthésé `S(v)`, le ctor
nullaire nu lu comme *membre*, l'alternance — plus la ligne wild et la ligne na. (Héritage
direct des quatre sites `covered` d'avant la bascule — c'est ce qui avait fait survivre deux
mutants en R1 de S3, et les mutants `S3-*` ré-ancrés gardent un œil sur chacun.)

---

## 3. F — motifs profonds : le plan d'attaque

### Ce que F est, et pourquoi il n'a pas été pris avec D/E

`Some(Pt(x, y))` — une charge qui est elle-même un motif. **La grammaire n'est pas le coût** :
une ligne (`CtorPat { Ident "(" (pattern ("," pattern)*)? ")" }`), déjà prouvée 0-conflit et
re-prouvée à chaque exécution de `scripts/flux-syntax-audit.mjs` (c'est la seule variante que ce
script garde encore). Le modèle de données imbrique déjà (`cellCountOf` récursif,
`collections.ts`) : un motif profond n'est que des projections de cellules en plus au desugar.

Le coût est **l'exhaustivité**. Les trois traqueurs plats marchent parce qu'un motif a UN
niveau : couvrir `A` couvre tout `A(…)`, une appartenance à un ensemble suffit. Dès que la
charge est un motif, la couverture devient un produit cartésien de colonnes — le problème que
résout **Maranget** (« Warnings for pattern matching », JFP 2007) : les bras en **matrice**
(lignes = bras, colonnes = sous-termes), deux récursions `specialize(c, P)` et `default(P)`,
qui décident **l'utilité** d'une ligne (bras redondant) et **l'exhaustivité** — et qui
**reconstruisent un témoin** du trou (`Some(Pt(_, na))`).

Et c'est le point de **migration** : les restrictions v1 de D et E ont été choisies pour que
leur couverture ad hoc reste trivialement correcte (garde = zéro couverture ; alternance = union
de noms). F force le changement de représentation, et une fois la matrice là, D et E veulent y
migrer (une garde = ligne qui ne contribue rien ; une alternance = ligne qui se déplie).
**Instruction du plan : « Do not build a partial matrix earlier »** — deux autorités
d'exhaustivité divergeraient sur les produits croisés (or-pattern gardé à payload imbriqué).

### La question qui décidait de tout — **TRANCHÉE 2026-07-25**

**La matrice REMPLACE les traqueurs — une seule autorité par commit dans le code livré — et la
parité vit dans la couche de test, où elle est plus forte ET permanente.** Ni remplacement nu
(pas d'oracle localisant : la R1 de S3 a prouvé par mutation que corpus+lois sous-échantillonnent
— deux survivants sur les sites `covered`-parenthésé et `naCovered`-variant), ni double
comptabilité en prod (deux autorités d'exhaustivité vivantes = l'interdit du plan, et sa parité
serait VACUE sur le fragment profond, que les traqueurs n'ont jamais su juger). Le patron
`_disableUnroll` reste le modèle *spirituel* (identité machine-vérifiée avant confiance), mais
roll/unroll sont deux chemins de PERF tous deux légitimes ; traqueurs/matrice sont deux
AUTORITÉS dont une doit mourir — l'instrument n'est pas un seam, c'est :

1. **Le moteur, total dès le jour 1** (`src/flux/lang/usefulness.ts`) — jamais une matrice
   partielle ; hors circuit aux étapes 1-2, autorité UNIQUE à l'étape 3. Forme normale de motif
   découplée de l'AST (`wild | ctor | na`, liaisons effacées, or dépliés à la construction) ;
   Σ(colonne) = ctors ∪ {NA si maybe-na}, scalaire = pseudo-ctor PLAIN (fini, car les littéraux
   sont Q5) ; témoin en ordre de déclaration, na dernier — déterministe donc corpus-stable.
2. **La référence énumérative — l'oracle permanent** (test-side, ~30 lignes volontairement
   bêtes, famille algorithmique DIFFÉRENTE : énumération, pas spécialisation). Bi-implication
   sur le verdict + soundness du témoin (sa vérité, pas son identité). Le patron interp≡wasm
   appliqué à l'exhaustivité ; elle reste pour toujours.
3. **La batterie énumérée + golden gelé** — générateur déterministe de SOURCE flux (pas d'AST
   synthétique : garde en jeu les 4 sites `covered` et le quirk membre-vs-ctor), golden
   index→(verdict+texte intégral), pin G2-style sur les paramètres. **Adéquation prouvée par
   mutation : la batterie SEULE doit tuer les 8 `S3-*` avant gel.** À la bascule, la matrice
   reproduit le golden à l'octet. Le test ne change pas à la bascule — il continue de passer.

**Faits de code pinnés qui ont décidé** (relecture 2026-07-25, ancres symboles) :
- `_`/liaison couvre **na compris** (« na est une valeur », site `wildcard = true` du bras
  liaison d'`infer.match`) ⇒ NA est un pseudo-ctor ORDINAIRE de Σ, le wild le matche.
- **Les traqueurs font DEUX métiers** : le verdict, et le NARROWING (`maybeNa: naCovered ?
  undefined : …` — le type vu par les bras suivants). Seul le verdict migre ; le narrowing
  reste dans la marche de typage sous un booléen local (`naSeen`) — typage ≠ totalité.
- **L'asymétrie des messages est un contrat** : hint `guardedOnly` sur les émissions 1
  (variant, avec `missing.join(', ')`) et 2 (scalaire), PAS sur la 3 (na). L'ordre des trois
  vérifications aussi. Le verdict du moteur doit régénérer les trois textes à l'octet.
- **Le piège du desugar** : le chemin tag-constant (`tagC`/`deadByTag`) suppose « tag matche ⇒
  motif matche » — vrai en plat, FAUX à charge profonde (les réfutations de charge devront
  rejoindre la condition de bras, chemins constant ET `sel2`). `deadByTag` lui-même reste sain
  (exclusion = condition nécessaire) ; `lastLive` aussi (un CtorPat profond n'est pas un
  attrape-tout).

**Clôtures de périmètre** (mandat : ne pas complexifier sans raison) : matrice **infer-only**
cette tranche — pas d'arbres de décision au dag (différé perf, sur mesure), pas de
`[WarnDeadArm]` (différé, presque gratis mais docs/goldens à payer).

### Séquence — DEUX SCEAUX 2-CLEAN, un push chacun

- **Sceau α (moteur→bascule)** : ① moteur nu + tests unitaires ; ② référence énumérative +
  propriétés moteur≡référence ; ③ batterie + golden gelé (adéquation 8/8 S3 avant gel) ; ④
  bascule EN UN COMMIT — `infer.match()` consulte le moteur, les traqueurs meurent dans le même
  diff, narrowing au typage, corpus byte-identique, lois D/E vraies mot pour mot ; 8 `S3-*`
  ré-ancrés (jamais supprimés) + ~8 `F-*` neufs (specialize-perd-colonne, default-garde-ligne,
  témoin-faux, or-perd-branche, NA-hors-signature, ligne-gardée-compte…).
- **Sceau β (F ouvert)** : grammaire une ligne (`CtorPat { Ident "(" (pattern ("," pattern)*)?
  ")" }` — aujourd'hui charge Ident-only) + pins G2 même diff ; AST récursif ; desugar en
  projections imbriquées ; levée de la restriction v1 de E (unification des liaisons entre
  alternatives = passe de bonne-formation AVANT la matrice, classe `[ErrArg]`) ; le témoin
  entre dans `ErrTotalMatch` (changement de goldens délibéré, à ce sceau seulement). Pièges
  nommés d'avance pour la revue : chemin tag-constant, na EN PROFONDEUR (`Some(Pt(_, na))`),
  record à profondeur.
- **Ensuite, statuer les différés** (§6 du plan) : **Q4** — or-patterns à payload (v2) *et* le
  trou PRÉ-EXISTANT du ctor qualifié en motif (`T.A ->` ne parse pas : tête nue, alors que les
  ctors qualifiés existent en expression, C20) ; **Q5** — motifs LITTÉRAUX (`Bar(close: 0)`),
  piège f64 (`0.1+0.2`, `−0`, `na`) : si adoptés, restreindre + lint `[WarnFloatPattern]`
  en miroir de `[WarnFloatKey]`.

### Ce qui manque pour commencer : **rien**

Grammaire prouvée, modèle de données prêt, D/E livrés avec leurs lois (= l'oracle), filet de
mutation en place. Le risque n'est pas le volume (~150 lignes pour le moteur) mais le fait que
`[ErrTotalMatch]` est un **gate de totalité** (I7 / no-repaint / sandbox) : une matrice trop
permissive laisse tomber un match en bout de chaîne, une matrice trop stricte rejette du code
correct — les deux silencieusement. D'où la **revue 2-CLEAN dédiée** qu'exige le plan.

---

## 4. Discipline de travail (rappel opérationnel)

- **2-streak par tranche** : deux rounds de revue adverse consécutifs SANS constat. Un constat
  payé (code *ou* test) remet le compteur à zéro.
- **Prouver par exécution**, jamais par lecture — c'est ce qui a produit les deux constats que
  l'audit scellé n'avait pas : les 4 miroirs de `//` (S1) et la garde qui avalait sa flèche (S3,
  `expr` → `condExpr` : 0-conflit ne dit RIEN des pièges de stratum).
- **Une passe mécanique ne touche jamais de la prose** (leçon Q1 : accolades posées en fin de
  phrase dans 6 docs ; refait en blocs ```flux puis remplacements littéraux).
- **Gates avant push** : `npm run check` · `RUN_SLOW=1 … parser.test.mjs` (0-conflit +
  fraîcheur byte) · `check-flux-docs` sur les DEUX arbres (le second :
  `FLUX_DOCS_ROOT=docs/site FLUX_SKIP_LINKS=1`) · `flux-mutate --only=<cluster>` ·
  `check-flux-svg` si une figure bouge.
- **Grammaire** : toute édition ⇒ `npm run build:flux-parser` + **mettre à jour les 3 pins G2**
  (`parser.test.mjs`, bloc `PINS`) dans le MÊME diff.
- **Push** : `git fetch` → `git rebase origin/wyckoff-game-draft` → re-gater → 
  `git push origin syntax-lane:wyckoff-game-draft --force-with-lease=wyckoff-game-draft:<sha>`.

## 5. Rulings owner (statués ; contreseing à donner)

- **Q1 TRANCHÉE** : la flèche de `for` est retirée, le refus est guidé (`diagnoseForArrow`).
  Conséquence documentaire : la flèche a **4** lectures, pas 5 (figure `arrow-four-readings.svg`,
  EBNF normative amendée dans `DESIGN-flux-lang.md` §4.1.2 avec marqueur `[AMENDEMENT Q1]`).
- **Q2 ratifiée dans le code** : bloc NON imbriqué (`/* /* */ */` ferme tôt, bruyamment) —
  imbriquer exigerait un tokenizer externe ; le seul usage réel perdu est « commenter un bloc
  déjà annoté ». Revisiter sur friction MESURÉE.
- **Q3 ratifiée dans le code** : une garde `na` n'est **pas prise**. La lecture inverse
  (`na` propage) casserait la totalité en pratique — le bras non gardé qui garantit la
  couverture ne serait jamais atteint.
- **Q4 / Q5** : ouvertes, elles appartiennent à F (§3.5 ci-dessus).
