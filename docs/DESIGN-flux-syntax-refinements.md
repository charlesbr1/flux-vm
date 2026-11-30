# DESIGN — flux syntax refinements: audit & plan (candidates A–G) + the row-polymorphism door-check

## 0. How to read — status

**DESIGN (proposed 2026-07-23) — LIVRÉ : S1+S2+S3 (A/B/C/D/E) implémentés au GO owner du 2026-07-25, journal §7. F reste DIFFÉRÉ (moteur matriciel), G CLOS.** Output of an **independent adversarial audit** of the seven proposed syntax refinements. Every claim carries a `file:line` anchor or a reproducible proof — **`scripts/flux-syntax-audit.mjs`** re-runs all of it: the current-state probes, the **Lezer regeneration of six grammar variants — the baseline control + five patches — under the 0-conflict gate** (`buildParserFile` with `warn → throw`, the same gate as `scripts/build-flux-parser.mjs`), and the **runtime instantiation** of the patched parsers on real snippets.

**REVIEW SEAL — SEALED 2-CLEAN (2026-07-23).** Independent adversarial re-audit of *this document* — two consecutive clean rounds (R4/R5) after three fix rounds. Re-run and reproduced each round: `scripts/flux-syntax-audit.mjs` — the current-state probes, **six 0-CONFLICT regenerations** (baseline + five patches A/C/D/E/F), runtime A all CLEAN, runtime C with its two ⚠ TERM-scanner witnesses still in *expected-error* (the hole is real and open — the doc characterizes it, does not paper over it). Every §1–§5 `file:line` anchor re-verified on trunk (`flux.grammar`, `tokens.ts`, `dag.ts`, `collections.ts`, `formatter.ts`, `build-flux-parser.mjs`); the churning `infer.ts` exhaustiveness ref moved to the `ErrTotalMatch` symbol. Cross-doc consistency confirmed: no C-number collision with [`DESIGN-flux-recursion.md`](DESIGN-flux-recursion.md)'s reserved **C36** (`recMod`); the exhaustiveness symbol-anchor mirrors [`DESIGN-flux-bounded-loops.md`](DESIGN-flux-bounded-loops.md); door-check §5 internally consistent; lang §3.2.7 / §4.1.4–§4.1.5 untouched. Adversarial challenges discharged: A's additivity (a `{` after a `ForStmt` is a parse-error today — no existing valid parse changes), the "comment = whitespace" law (silent-failure hunt surfaced the forward-scan gap, now documented), the guard/or/`na` exhaustiveness cross-products, and the qualified-ctor expression-vs-pattern split (probed). This certifies the document's evidence and internal consistency; the *plan* remains owner-to-seal (§6). **No §6 recommendation changed.**

**Findings paid (7, across R1–R3):** **R1** — *(MAJOR, §3-C)* the block-comment TERM-scanner fix was described **backward-only**, but the newline decision has two halves — `lineIsPending` (backward) **and** `nextIsContinuator` (forward) — and the doc's own second ⚠ witness (`x = close\n/* a\nb */\nplot x`) is closed *only* by the forward skip; the "real cost" paragraph now names both functions/directions and maps each witness to its half. *(MINOR, §0/§3-D)* the exhaustiveness anchor `infer.ts:7802/:7806` / region `7772-7806` had drifted onto Set-algebra → re-anchored to the `ErrTotalMatch` symbol. *(MINOR, §3-D)* the guard-skip was scoped to "covered ctors" → generalized to all three coverage tracks (`covered`/`wildcard`/`naCovered`) so a guarded catch-all (`_ if g`) or guarded `na` cannot forge totality; guarded-catch-all + guarded-`na` witnesses added. *(MINOR, §1)* cross-ref `§5.3` → `§5 note 3` (§5 has unlabeled notes). **R2** *(both residual to the R1 MAJOR)* — *(MINOR)* the audit-script closing note + witness labels still read backward-only → aligned to backward+forward (narration only; test results byte-identical); *(MINOR, §4)* the S1 note cited only `tokens.ts:92-113` → broadened to both scanner halves, `nextIsContinuator` anchor `:143`→`:144`. **R3** — *(MINOR, §0/§2)* "six **patched** grammar variants" over-counted → five patches (A/C/D/E/F) + the baseline control = six regenerations. **R4/R5 CLEAN.**

**Invariants**: 0-conflict regeneration (the build gate throws on any warning; the freshness gate keeps `flux-parser.js`/`flux-parser.terms.js` byte-reproducible); **strict additivity** (no existing valid parse changes — witnessed per slice); for D/E/F the exhaustiveness check `[ErrTotalMatch]` (the `ErrTotalMatch` emissions in `infer.ts` — symbol-anchored, since that file churns line numbers) is **load-bearing** (I7 replay, no-repaint, sandbox) — its edits get a dedicated 2-CLEAN review.

**Stale anchors in the commissioning brief, corrected**: exhaustiveness is the `ErrTotalMatch` emissions in `infer.ts` (not ~6883 — that region is Tree methods; symbol-anchored rather than by line, since `infer.ts` churns — as the sibling [`DESIGN-flux-bounded-loops.md`](DESIGN-flux-bounded-loops.md) §1 does for the same symbol); match desugar at `dag.ts:7736` (not ~7701); BlockExpr lowering at `dag.ts:7588` (not 7553).

---

## 1. Already-done ledger (re-confirmed empirically, then closed)

`def f(x) = { a = …; …; expr }` — **works** (BlockExpr C35, `flux.grammar:256`, probe: 0 diag). Paren-less mono-param lambda `x -> x + 1` — **works**. Placeholder `_` (`_ + 1`) — **works**. Match arms `->` = expression semantics — settled. First-class functions — rejected, out of scope (and §5 note 3 shows that rejection is precisely what keeps the row-poly door open).

---

## 2. Audit method — and one implementation law it surfaced

Three levels of proof, in `scripts/flux-syntax-audit.mjs`: (1) probes — A/B/C/D/E/F/G all **absent today** (parse errors), already-done items pass; (2) **all six regenerate 0-CONFLICT** — the baseline control + five patches A (for-braces), C (block comments), D (guards), E (or-patterns), F (recursive CtorPat) — the head-keyword discipline of the engineered grammar absorbs every candidate without a single `~`/`!` addition; (3) runtime instantiation of the patched parsers.

**The law surfaced by (3)**: adding a **token** shifts term ids ⇒ the external tokenizer (`tokens.ts:310` imports `flux-parser.terms.js`) must move in **lockstep** with the regenerated parser — the audit harness initially produced phantom newline errors from stale ids. In-repo this is exactly what the freshness gate enforces; the law matters for any out-of-tree experimentation and is now encoded in the audit script (per-variant terms+tokens+parser chain).

---

## 3. Per-candidate verdicts

### A — `for c in xs { … }` comprehension braces · **DO** (parser + small lowering) — estimation confirmed

State: `ForStmt { kw<"for"> Ident kw<"in"> condExpr ARROW uiChild }` (`flux.grammar:116`, "the ONE `for` production"); `UiBlock` (`:120`) already carries multi-children with separators. **Proven**: regeneration 0-conflict **without** needing `!attach`; runtime — mono-child, **multi-children**, call-expression collection followed by `{`, and the arrow form **preserved** (additivity witness). The `{` is deterministic after `condExpr` because a brace can never *continue* an expression (RecordLit/BlockExpr are expression-*start* primaries — `flux.grammar:19` note) — the LR state sees ARROW or `{`, nothing else.

Beyond grammar: `ast.ts` lowering of the UiBlock child form (splice each iteration's children **in block order** — multi-children per iteration is recommended: it is the point of braces); docs/examples migration (the guide uses `->`); formatter + grammar-fuzz corpus. **Arrow form stays legal** (strict additivity); deprecation is a docs stance, removal a separate owner decision (§6 Q1).

### B — numeric separators `1_000_000` · **DO** (tokens.ts only) — TRIVIAL confirmed, with a matrix

State: numbers are **external tokens** (`flux.grammar:29`; scanner `tokens.ts:198+`), `_` is an ident char (`tokens.ts:87`) — today `1_000` is a parse error (probed). **No grammar change, no regeneration** — pure `tokens.ts`. Pinned rule: `_` **strictly between two digits** — reject `1_`, `_1` (that's an Ident anyway), `1__2`, `1_.5`, `1._5`, `1e_5`; suffix munch untouched (`1_000.5d`, `24h`-family when it lands, `%`, `px`); ranges are safe by the digits-only rule (`2_0..1_000`). Deliverable = the boundary matrix test + formatter corpus lines (formatter re-emits tokens verbatim — separators survive by construction).

### C — block comments `/* … */` · **DO — but MOYEN-FAIBLE, not TRIVIAL** (the audit's headline correction)

The **token** is the trivial part — proven: non-nested three-rule form in `@tokens` + `@precedence { DocComment, LineComment, BlockComment, "/" }` regenerates 0-conflict; runtime: mid-line comment with continuation, whole-line, multi-line-swallows-TERM (loud error, by design), division, `///` all behave.

**The real cost — found by the runtime experiment**: the **newline-significance scanner** decides TERM-vs-continuation in **two halves**, and a raw `/` reads as a pending/continuing **division operator** in both, so an un-stripped comment breaks each differently. (i) The **backward** pending-check on the line just closed (`lineIsPending`, `tokens.ts:92-113`) classifies from that line's semantically-last character: after a trailing `*/` it sees `/` ⇒ pending ⇒ **continuation ⇒ statements merge** (`x = close /* tail */\nplot x`). (ii) The **forward** continuation-check on the line about to open (`nextIsContinuator`, `:144-180`) reads a *leading* `/*` as a `/` division-continuator and so **suppresses the TERM** before it (`x = close\n/* a\nb */\nplot x` — the multi-line-comment-between-statements witness fails here, not backward). Both halves are **already `//`-aware**: `lineIsPending` strips a trailing line comment with string-tracking so a `//` inside a string doesn't count; `nextIsContinuator` skips a leading `//` (`:149` comment-only lines; `:161` `/` = division *because* comments are handled). The work extends **both** the same way it already handles `//`: `lineIsPending` strips trailing `/* … */` runs (repeat for stacked comments) and walks **backward** across a multi-line comment to the matching `/*`; `nextIsContinuator` skips a leading `/* … */` and walks **forward** to its `*/` — keeping the string-tracking discipline throughout. ~40–60 careful lines + the matrix above (both witness directions) as tests.

Pinned decisions: **comment = whitespace, never emits TERM** (a mid-statement multi-line comment continues the statement — loud parse error when misused, witness kept as a test); **v1 non-nested** (`/* /* */ */` closes early, loud — a regular token cannot nest; nesting would force an external tokenizer, defer unless real friction; §6 Q2).

### D — match guards `pat if cond -> …` · **DO** (semantic, MOYEN-FAIBLE confirmed)

Grammar proven 0-conflict: `MatchArm { pattern (kw<"if"> expr)? ARROW expr }` — deterministic because `if` is Tier-0 (never an Ident pattern). The real work, in order of care:

1. **Exhaustiveness (the load-bearing edit)** — a guarded arm contributes **zero coverage** (conservative, standard) across **all three coverage tracks** `infer.ts` keeps separate — the covered-ctor set, the catch-all `wildcard` flag, and `naCovered`: the guard-skip must gate *each* of them, so a **guarded catch-all** (`_ if g` / a guarded binding `v if g`) does **not** set `wildcard` and a **guarded `na`** (`na if g`) does **not** set `naCovered` — else a guarded-only match reads as total yet falls off the end at runtime when every guard is false. A variant match with only guarded arms for some ctor ⇒ `[ErrTotalMatch]` unless an unguarded arm/catch-all covers it. Region: the `ErrTotalMatch` coverage block in `infer.ts` (the arm loop building `covered`/`wildcard`/`naCovered`, then the three `[ErrTotalMatch]` gates). Witness tests: guarded-only ctor → error; guard + unguarded same ctor → covered; **guarded catch-all `_ if g -> …` alone → still `[ErrTotalMatch]`**; guarded `na if g -> …` over a `maybeNa` scrutinee → still demands an unguarded `na`/catch-all.
2. **Desugar** (`dag.ts:7736` first-match select chains): arm condition becomes `tagMatch_i AND guard_i`; **payload bindings destructure before the guard** (in scope for it); first-match fallthrough works unchanged (a failed guard falls to the next arm).
3. **Pin: an `na` guard is NOT taken** (falls through, like a false) — `na` is not true; kinded `signal` at infer. Ratify §6 Q3.

### E — or-patterns `A | B -> …` · **DO with a v1 restriction** — MOYEN → **FAIBLE**

Grammar proven 0-conflict: `pattern ("|" pattern)*` — the `|` in matchArm states is disjoint from `VariantBody`'s separator (`flux.grammar:69`) and C29 inline kinds. The MOYEN in the estimate was **binding unification** across payload alternatives — so v1 cuts it: **alternatives are payload-less ctor names** (+ `na`) only, which covers the dominant enum-shaped variants (`Tool`, `Phase`, …). Coverage = the arm covers the **set** (small exhaustiveness edit, union semantics); desugar = OR of tag-matches. Payload alternatives (same bindings, same kinds — Rust rules) = v2, §6 Q4.

**Pre-existing gap noted by the baseline probe**: **qualified ctor patterns (`T.A ->`) do not parse today** (`CtorPat { Ident "(" … }`, `flux.grammar:263` — bare head only), although qualified ctors exist in *expressions* (C20). Out of scope here, but the or-pattern slice must not hard-code bare-only in new code paths, and the owner may want the gap closed for cross-variant homonyms (§6 Q4).

### F — deep patterns `Some(Pt(x, y))` · **DEFER** — MOYEN-HAUT confirmed, and the grammar is NOT the cost

The grammar side is a one-line recursive payload (`CtorPat { Ident "(" (pattern ("," pattern)*)? ")" }`) — **proven 0-conflict**. The data model already nests (`cellCountOf` recursive, `collections.ts:81/:90`) — a deep pattern is just more cell projections at desugar. The genuine cost is **matrix-based usefulness/exhaustiveness (Maranget)** — and the sequencing consequence matters: D and E's v1 restrictions (guards = zero coverage; or = nullary sets) are chosen precisely so their ad-hoc coverage stays trivially correct; **F is the point where all three migrate to one matrix engine**. Do not build a partial matrix earlier. Literal patterns (`Bar(close: 0)`) are separable and a f64 footgun (`0.1+0.2`, `−0`, `na`) — if ever adopted: restrict + lint (`[WarnFloatPattern]`, mirroring `[WarnFloatKey]`). Re-check pressure after D/E via the cookbook.

### G — `&&`/`||` aliases · **SKIP**

The formatter doctrine decides it: **« Une seule forme, zéro option »** (`src/flux/editor/formatter.ts` header) — a canonical formatter cannot host two spellings of the same operator, and `and`/`or`/`not` are deliberate Tier-0 keywords. Closed.

---

## 4. Implementation order & cross-cutting obligations

| Slice | Content | Size | Note |
|---|---|---|---|
| **S1** ✅ | B + C (lexer lane) | S + M-F | C carries the TERM-scanner extension (**both** halves — `lineIsPending` `tokens.ts:92-113` + `nextIsContinuator` `:144-180`, per §3-C) — the only non-trivial part of the lane; one boundary-matrix test file for both |
| **S2** ✅ | A (for-braces) | S | grammar + UiBlock-child lowering + docs/examples migration |
| **S3** ✅ | D + E (match ergonomics) | M-F | one slice, shared witnesses; the exhaustiveness edits reviewed **2-CLEAN dedicated** (load-bearing) |
| — | F deferred (matrix engine when justified) · G closed | | |

**Per slice, always**: regenerate via `scripts/build-flux-parser.mjs` (0-conflict + freshness byte-gate); grammar-fuzz corpus extension; **formatter round-trip corpus** gains the new forms (BlockComment falls under the comments-VERBATIM law — add its preservation witnesses); editor surfaces (semantic-tokens class for BlockComment; highlighting for guards); additivity witness = existing corpus reparses to byte-identical trees; doc page + goldens (P6 discipline).

---

## 5. Row-polymorphism door-check (evaluation axis — not designed here)

**Verdict: PORTE OUVERTE.** Three grounded notes:

1. **Grammar** — record-kind braces are their own LR state (`kindExpr` → `record { fieldDecl … }`), currently using neither `|` nor `..`: both future row spellings (`record{a: num | ρ}` or `record{a: num, ..ρ}`) remain addable without collision. E's `|` lives in matchArm states, `VariantBody`'s in variant braces — disjoint. **No decision in this review claims any token inside record-kind braces.** (`with {…}` stays update-only; a future extension form is additive.)
2. **Lattice** — none of A–G touches record typing; records stay monomorphic-v1 (lang §3.2.7) and the deferred row axis remains a governed lattice amendment. The « 0 new lattice axis » rule holds through this review.
3. **The hard constraint, documented** — A1's static cell geometry (`cellCountOf`, strides, state scans) requires **|G| static**; the realistic future row-poly is therefore *surface polymorphism, monomorphized at the def inline site* — and defs are **already inlined-and-retyped per call site** (`dag.ts:12`), the de-facto monomorphization the future feature needs. **None of A–G touches the inline mechanism.** Interacting decisions from this review: none beyond note 1's reservation.

---

## 6. Open questions (owner)

**Q1 (A)** arrow-form stance: keep-and-deprecate in docs (recommended) vs schedule grammar removal at a major — strict additivity forbids silent removal now. **Q2 (C)** non-nested pinned for v1 — ratify (revisit only on real comment-out friction). **Q3 (D)** `na`-guard = falls through (recommended) — ratify. **Q4 (E)** payload or-patterns v2 (binding-unification rules) and the pre-existing qualified-ctor-pattern gap (`T.A ->` unparseable) — schedule or leave. **Q5 (F)** literal-pattern stance if ever: restrict + `[WarnFloatPattern]` lint (recommended).

---

## 7. Journal de réalisation (as-built) — GO owner 2026-07-25

Le plan est en cours d'exécution, tranche par tranche, dans l'ordre §4. Cette section
enregistre ce qui a été LIVRÉ et les décisions prises en chemin ; elle n'amende pas l'audit
scellé ci-dessus (dont les constats restent datés du 2026-07-23).

### S1 — B (séparateurs) + C (commentaires de bloc) · LIVRÉE

Livrée conforme au §3-B/§3-C et au §4 (une seule tranche, un seul fichier de matrice de
bornes : `src/flux/lang/lexer-refinements.test.mjs`). Corpus : `34-lexer-refinements.flux`
(+ goldens CST/AST/diag — il traverse donc aussi la totalité parse→infer→dag et l'équivalence
O0 ≡ O(T1) de `opt-corpus`). Gates : régénération 0-conflit + fraîcheur byte (pins G2 mis à
jour dans le même diff), `npm run check` vert (14 772 tests), `check-flux-docs` CLEAN.

**Le coût de C était bien ailleurs que dans le token — mais pas seulement dans le scanner.**
L'audit avait vu les DEUX moitiés du scanner de newline (§3-C) ; l'exécution en a révélé
**quatre miroirs** de plus, qui lisent tous du source BRUT et ne connaissaient que `//` :

| Miroir | Ce qui cassait | Statut |
|---|---|---|
| `ast.ts` `kids()` | un nœud de commentaire pris pour l'enfant POSITIONNEL (`for … -> ⟨cmt⟩ dot(c)` → `ErrorExpr` ; `pub ⟨cmt⟩ x = 1` → `ErrorStmt`) — **parse propre, AST troué, zéro diagnostic** | corrigé (les commentaires ne sont plus des enfants) |
| `ast.ts` `gapScan()` | l'opérateur binaire lu À TRAVERS le commentaire (`close - /* + */ open` → addition) ; idem `cmpOp`, le signe de `kindArg`, `named` de CtorField, `hasCall` de UiElement | corrigé (une seule fonction `maskTrivia`, partagée) |
| `semantic-tokens.ts` | le gap d'opérateur masquait `//` par regex locale — `/*` aurait été peint en `fxe-op` | corrigé (même `maskTrivia`) |
| `lang-service.ts` `StrScan` | l'automate de l'éditeur ignorait les commentaires (« affaire des appelants », en **deux copies divergentes**) : une apostrophe dans un commentaire (`/* d'arbre */`) poussait un cadre de chaîne fantôme et **tuait la complétion sur tout le reste du fichier** | corrigé (les commentaires entrent dans l'automate ; les deux copies fusionnent) |

Les deux premiers étaient **déjà atteignables avec `//` seul** — prouvés par exécution avant
correction, et non par lecture. Le bloc ne les crée pas : il les rend quotidiens (un `//`
force un saut de ligne, un `/* */` s'écrit au milieu d'une expression). Le quatrième a été
attrapé par l'oracle métamorphique `automate ≡ lexer` dès que le corpus a porté un
commentaire à apostrophe — la démonstration que le corpus vaut la relecture.

**Décisions prises** (à contresigner) :

1. **« Un commentaire est du blanc » est la loi, et elle est appariée.** Un bloc décide du
   TERM exactement comme un `//` à la même position (loi L2, matrice appariée). En
   particulier une ligne qui ne porte qu'un commentaire est BLANCHE, donc elle **rompt** une
   continuation en attente — ce qui est le comportement `//` livré, pas une nouveauté : la
   preuve d'exécution (`x = close +` ⏎ `// c` ⏎ `open` échoue déjà aujourd'hui) est ce qui a
   tranché contre l'autre lecture possible du §3-C (« remonter par-dessus le commentaire »).
2. **Le séparateur ne survit pas à l'AST** (loi L3) : `raw` est canonique dès le lowering,
   donc aucun des ~15 lecteurs aval (`parseDec`, `litDurMs`, `litSpanBars`, `litPxValue`, la
   tranche `%`, la regex de scale) n'a été touché. Les spans continuent de pointer le source.
3. **Q2 ratifiée dans le code** : bloc NON imbriqué en v1 (`/* /* */ */` ferme tôt, bruyamment) ;
   un `/*` non terminé est une erreur, jamais un fichier avalé. Trois refus bruyants pinnés en test.
4. **Formateur** : commentaire en FIN de ligne = 2 espaces (gofmt, inchangé) ; commentaire
   INLINE = 1 espace (nouveau — sinon le canonique gonflait d'un espace un source propre).
   Un bloc multi-ligne est UN token : son corps ressort verbatim, l'indentation ne touche que
   sa première ligne, et `format∘format ≡ format` est vérifié dessus.
5. **Le fuzzer porte la loi L1** : les 40 échantillons seedés sont re-parsés avec séparateurs
   et commentaires injectés (dont un commentaire DEVANT chaque opérateur binaire — ses propres
   `/*` et `*/` sont des opérateurs-leurres), plus une variante qui COUPE la ligne après chaque
   opérateur avec un commentaire traînant (la seule forme qui exerce la moitié arrière du
   scanner à l'échelle) ; l'AST doit être identique aux spans près.
6. **`*/*` : l'OUVREUR gagne.** Seul recouvrement des deux lectures du scanner arrière. Le
   lexer scanne de gauche à droite depuis le CODE, donc `close */* c */` est une
   multiplication suivie d'un commentaire (prouvé sur une ligne : `MulExpr` + `BlockComment`).
   Laisser la récupération gagner blanchirait une ligne qui doit rester *pending* et
   **couperait un énoncé valide** ; l'erreur inverse — lire la queue d'un commentaire
   multi-ligne comme « code + ouvreur » — retombe de toute façon sur le même verdict.

### S2 — A (accolades de compréhension) · LIVRÉE

`ForStmt { kw<"for"> Ident kw<"in"> condExpr (ARROW uiChild | UiBlock) }` — 0-conflit sans
`!attach`, comme l'audit l'avait prouvé. Corpus : `35-for-braces.flux` (les deux formes).
Tests : `src/flux/lang/comprehension.test.mjs`. Docs : `grammar.md` (EBNF + prose + exemple),
`canvas.md`, `fdk/display.md`, le guide du site, et la fiche `for` de l'éditeur.

**La décision de conception, et c'est la seule qui compte** : `ForStmt.child: UiChild` devient
`children: UiChild[]`, et **la flèche est le cas à UN enfant**. Le doc ne prescrivait que le
« splice dans l'ordre du bloc » ; garder les deux formes distinctes dans l'AST aurait donné
deux chemins à chaque consommateur (budget de scène, inférence, overlay sémantique) — et le
chemin rare est celui qui pourrit. Avec une liste unique, `shape(for … -> e) ≡ shape(for … { e })`
est un TEST (loi L1), pas une intention, et aucun consommateur ne peut oublier la forme neuve.
Coût : 3 goldens d'AST re-générés (23/25/28), diff relu — `child: {…}` → `children: [{…}]`,
spans inchangés.

Conséquences dérivées, pas déclarées :

1. **La branche canvas se décide sur la LISTE** : `s.children.some(isCanvasChild)` — une
   primitive en 2ᵉ position exige la collection bornée autant qu'en 1ʳᵉ. Le prédicat est
   désormais **partagé** entre l'inférence et le budget de scène (il était dupliqué inline
   dans les deux, à l'identique — deux copies d'une même question).
2. **Le budget multiplie vraiment** : n éléments × k enfants (vérifié en instances, pas en
   intention) ; la flèche compte comme le bloc à un enfant.
3. **Limites pinnées** : le corps reste obligatoire (`for c in xs` rejeté, comme avant) ; une
   accolade UNIQUE après `in` est prise pour la **collection** (`for c in { dot }` rejeté —
   un `{` ne peut jamais *continuer* une expression, il en *commence* une), mais
   `for c in {a: 1} { … }` marche : la première accolade est la collection, la seconde le corps.
4. **Q1 TRANCHÉE (owner, 2026-07-25) : la flèche est RETIRÉE.** Deux écritures pour un même
   terme, dont une plafonnée à un enfant, ne valaient pas leur ambiguïté de lecture. Le retrait
   est une RUPTURE assumée (l'additivité stricte ne tenait que tant que la question restait
   ouverte) et il est **guidé** : `parse.ts` reconnaît la tête `for … in … ->`, nomme la forme
   retirée et donne le remède en citant la collection de l'auteur (`for … in <coll> { <enfant> }`)
   — un mur qui porte son panneau, exactement le move 2.12 du plan v2. Conséquence de
   documentation : la flèche perd une de ses lectures — **5 → 4** —, ce qui touche la table, la
   figure (`arrow-four-readings.svg`, panneau ⑤ retiré) et l'EBNF normative de
   `DESIGN-flux-lang.md` §4.1.2 (amendée sur place, marqueur `[AMENDEMENT Q1]`).

**Rounds de revue S1 (2-streak).** R1 (lecture adverse du diff) a payé **deux constats** : (i) le
défaut `*/*` ci-dessus, trouvé en cherchant les recouvrements de la branche de récupération —
`x = close */* c */` ⏎ `open` échouait ; (ii) un **survivant de mutation** (`S1-pending-blind`) :
la matrice L2 posait le commentaire là où la classification ne change pas, donc rendre la
moitié ARRIÈRE aveugle ne cassait rien. Le trou était dans le TEST, pas dans le code — la
branche de reset `*/` compensait la cécité et retombait sur « ligne blanche ». Payé par les
trois paires manquantes (opérateur pendant / mot pendant / parenthèse ouverte, commentaire
TRAÎNANT) + la variante de coupe du fuzzer. R2 (robustesse : terminaison de chaque boucle du
scanner, iso-longueur de `maskTrivia`, CRLF, faux-imbriqué) et R3 (relecture des tests comme
s'ils mentaient : assertions vacantes, replacer de spans, contrôles) : **CLEAN × CLEAN**.
Filet permanent : **8 mutants de catalogue** (`--only=S1-`), un par pièce, chacun remettant
l'état pré-S1 — 8/8 tués, 0 invalide, adéquation 100 %.

**Rounds de revue S2 (2-streak).** R1 (lecture adverse du diff + sondes de limites) : aucun
défaut — les cas-limites sondés (`for c in { dot }`, corps absent, flèche vide, collection
brace-led, `for` imbriqué, bloc vide) se comportent comme la conception le prévoit et sont
désormais pinnés. R2 (lentille « qu'ai-je omis de changer ? ») : trois surfaces manquaient à
l'appel — la table de `fdk/display.md`, le guide du site, et la fiche `for` de l'éditeur
(`doc-data.ts`, que l'auteur lit au survol) ; corrigées, aucun défaut de code. **CLEAN × CLEAN.**
Filet permanent : **3 mutants** (`--only=S2-`) — perdre les enfants au-delà du premier,
inverser leur ordre (le z-order bascule sans un mot), ne décider la branche canvas que sur le
1ᵉʳ enfant — 3/3 tués, 0 invalide.

### S3 — D (gardes) + E (alternances) · LIVRÉE

`MatchArm { pattern ("|" pattern)* (kw<"if"> condExpr)? ARROW expr }`. Corpus :
`36-match-guards.flux`. Tests : `src/flux/lang/match-guards.test.mjs` (13 tests, dont le
différentiel **interp ≡ wasm** sur six programmes des formes neuves). Docs : `grammar.md`
(EBNF + les deux lois + exemples).

**Le constat que seul le RUNTIME pouvait donner.** Le patch D de l'audit — `(kw<"if"> expr)?` —
régénère 0-conflit, et il est FAUX : `expr` inclut le stratum arrow, donc la garde **avalait la
flèche du bras** (`A if 1 > 0 -> 1` se lit « garde = `(1 > 0 -> 1)` », puis flèche manquante ⇒
erreur de parse sur TOUTE forme gardée). La garde doit être un **`condExpr`**, exactement comme
le scrutinee, l'événement d'un `on` et la collection d'un `for` (§4.1.4 pt 1 le disait déjà —
l'audit ne l'avait simplement pas appliqué à son propre patch, faute d'avoir lancé le runtime
de D : ses tests runtime ne couvraient que A et C). **0-conflit ne dit rien de ce piège.**

**Conception.** `MatchArm.pattern` devient `patterns: Pattern[]` + `guard: Expr | null` — même
choix qu'en S2 : une liste, dont le motif simple est le cas à un élément, pour qu'aucun
consommateur n'ait deux chemins. Le refactor a été validé SEUL d'abord (suite entière verte
avant d'activer la grammaire), ce qui sépare « ai-je cassé l'existant ? » de « la forme neuve
marche-t-elle ? ».

Côté lowering, la passe arrière de la chaîne de variant a été unifiée : `naBody`/`catchBody`
fusionnent en **un** accumulateur `naTarget`, sans quoi une garde faisait perdre la
première-qui-matche sur le chemin na (un `_ if g` avant un `na ->` élisait le mauvais). Trois
règles gravées : une garde se ramène à `nz(g, 0)` (**une garde `na` n'est pas prise** — Q3
ratifiée dans le code) ; un bras gardé **ne plie jamais**, même sur un tag const (la garde
reste une donnée d'exécution) ; un attrape-tout gardé **n'arrête plus la chaîne** (les bras
suivants restent vivants). L'alternance, elle, est la réunion des tags — et sa loi est
vérifiée comme telle : `A | B -> e` rend les mêmes valeurs que `A -> e` puis `B -> e`.

**Exhaustivité (l'édition porteuse).** La couverture est sautée sur les **trois** pistes quand
le bras est gardé — et il y a **quatre sites**, pas trois : `covered` s'écrit à trois endroits
(motif parenthésé `S(v)`, ctor nullaire nu lu comme membre, et l'alternance), plus `wildcard`
et `naCovered`. Le message porte la cause quand tous les bras sont gardés. v1 de E : les
alternatives sont des constructeurs SANS charge du variant scruté (plus `na`), refus nommés
avec leur remède pour les quatre écarts (charge, liaison, `_`, scalaire).

**Rounds de revue S3 (2-streak, revue dédiée exigée par le plan pour l'exhaustivité).** R1 a
payé **trois constats** : (i) le `condExpr` de la garde ci-dessus ; (ii) **deux survivants de
mutation** sur les pistes `covered` et `naCovered` — la matrice tapait bien la règle, mais par
un chemin où une AUTRE piste rougissait déjà (un ctor nu passe par le site « membre », pas par
le site « CtorPat » ; et sur un scalaire c'est `wildcard`, jamais `naCovered`, qui décide), donc
les mutants survivaient. Payé par un témoin à motif parenthésé et par un scrutinee **variant
maybeNa** (`if close > 0 then T.A else na`), le seul contexte où la piste `naCovered` décide
seule ; (iii) un bras statiquement mort à alternative `na` abaissait son corps pour rien
(R5-Z4 étendu). R2 (ordre textuel, bras morts, gardes en cascade, imbrication garde-dans-garde
et alternance-dans-bras — 11 sondes) : **CLEAN**. Filet permanent : **8 mutants** (`--only=S3-`),
un par site de couverture et un par règle de lowering — 8/8 tués, 0 invalide.

### F, sceau α — le moteur d'utilité Maranget + la BASCULE · LIVRÉ

Le ruling §3 du HANDOFF (2026-07-25) a tranché la question qui gâtait tout : **la matrice
REMPLACE les traqueurs — une seule autorité par commit dans le code livré — et la parité vit
dans la couche de test**, sous trois instruments : le moteur TOTAL dès le jour 1
(`usefulness.ts` : Σ finie car les littéraux sont Q5, NA pseudo-ctor ordinaire, témoin
déterministe NA-dernier), la **référence énumérative permanente** (famille algorithmique
différente — le patron interp≡wasm appliqué à l'exhaustivité), et la **batterie gelée**
(`match-battery` : 2301 programmes SOURCE générés, verdicts à l'octet + valeurs runtime sur
2 barres — garde vraie/fausse, na à la barre 1). La double comptabilité en prod a été
REJETÉE : sa parité aurait été vacue sur le fragment profond, et deux autorités vivantes
sont l'interdit du plan.

**L'oracle a payé au premier run.** La propriété seedée (bi-implication moteur ⟺ référence,
600 cas) a mordu à l'itération 49 : `A(na)` sur une charge non-maybe-na était « utile » —
le moteur répondait dans l'ALGÈBRE LIBRE des termes quand la vérité est celle de l'ESPACE DE
VALEURS. Payé par le juge d'HABITATION (`headInSig` : une tête de q hors Σ dénote l'ensemble
vide, couvert par vacuité), qui a REMPLACÉ le fallback `openArgs` fautif — et qui rendra les
questions de redondance (WarnDeadArm, différé) vraies sans retouche.

**Adéquation de la batterie, prouvée par mutation AVANT gel : 8/8 mutants S3 tués par la
batterie SEULE** — le critère n'exigeait que les 5 d'infer ; le scrutinee variant-par-barre
et la garde-na LITTÉRALE (une comparaison BLANCHIT le na — leçon d'exécution) ont donné les
3 de dag. **La bascule** : la marche de typage CONSTRUIT les lignes (un bras gardé n'apporte
rien ; l'étranger, une ligne inerte ; quatre sites ctor — l'héritage des quatre `covered`),
le NARROWING survit sous `naSeen` (le second métier des traqueurs, typage ≠ totalité), trois
requêtes `useful1` dans l'ordre historique. **La batterie est restée byte-verte À TRAVERS la
bascule** (le test ne change pas — c'était tout son sens), `npm run check` 14 843/0.

**Rounds (2-streak).** R1 (18 sondes hors batterie : bot/top — `na` littéral est
`synth(BOT)` SANS maybeNa, vérifié —, narrowing, imbrication, étranger+union, record) :
CLEAN. R2 : **un constat payé (F2.1)** — les récits d'implémentation RANCES (l'en-tête de
match-guards décrivait « les trois pistes que l'inférence tient séparées », la table
d'ancres §2 du HANDOFF pointait les variables mortes) ; compteur remis à zéro. R3 (audit de
mes propres tests : distribution de la propriété 38 % utile / 62 % couvert / 114 bi-colonnes
/ 108 profonds ; pureté double-inférence ; arité 20 hors cache d'internement) : CLEAN. R4
(relecture à froid du moteur entier — soundness du témoin en route par-défaut re-déroulée —,
RUN_SLOW parser 67/0, check complet) : CLEAN. **Scellé R3+R4.** (Relevé en R4 sans reset :
l'en-tête de la batterie SOUS-déclarait l'adéquation « 5 » — vrai mais incomplet ≠ faux ;
corrigé au commit de sceau.)

Filet permanent : les **5 mutants S3 d'infer RÉ-ANCRÉS** (jamais supprimés — leurs needles
visaient les `if (!guarded)` morts) + **8 mutants `F-*`** neufs, un par organe (headMatches
×2, sigOf ×2, headInSig, defaultRows, route Σ-complète, contrat d'octets du message).
`--only=F-` = 53/53 tués (le filtre englobe T7F-* par sous-chaîne — non-régression gratuite),
`--only=S3-` = 8/8, 0 invalide partout. Périmètre tenu : matrice INFER-ONLY (pas d'arbres de
décision au dag, pas de WarnDeadArm — différés §3), grammaire INTOUCHÉE (le sceau β l'ouvrira).

### F, sceau β — les motifs PROFONDS : grammaire ouverte, témoin, E levée · LIVRÉ

**La grammaire n'était pas le coût — vérifié.** Une ligne (`CtorPat { Ident "(" (pattern
("," pattern)*)? ")" }`, celle que `flux-syntax-audit` re-prouvait à chaque run), pins G2
même diff, et les arbres du corpus existant sont restés **byte-identiques** (la règle
`pattern` est minuscule — pas de nœud wrapper). L'AST a suivi : `binds: string[]` →
`args: Pattern[]` récursif (3 goldens-ast re-scellés : le pur `binds`→`args`, audité).

**Le coût était l'exhaustivité — et le moteur α l'a absorbé sans une retouche.** Zéro
édition d'usefulness.ts : `deepPattern` (infer) applique la lecture sémantique §4.1.2 à
CHAQUE profondeur (nu = ctor s'il résout, sinon liaison ; étranger = motif MORT nommé, le
bras ne produit aucune ligne ; F2/R6 aux mêmes remèdes), et les émissions deviennent la
**cascade hybride** : ctor absent EN BLOC → la liste historique À L'OCTET (`rowCtors`
départage) ; trou PROFOND → le **témoin** (« motif non couvert : « W(B) » », 3 niveaux :
« V(W(B)) ») ; na racine → l'émission historique. En plat, liste ≡ témoin par construction —
le fragment plat n'a pas bougé d'un octet.

**Doctrine na-de-charge TRANCHÉE par le code existant** : l'application de ctor ne vérifie
jamais maybeNa (le na coule dans les cellules) ET R9 grave « le maybeNa d'infer est une
provenance STATIQUE, pas une garantie runtime ». Le miroir honnête en profondeur =
maybe-na FAUX aux colonnes de charge : le gate crédite la STRUCTURE (W(A)+W(B)+Z est
total), le na de charge résiduel PROPAGE (défaut na), et un bras `na` de profondeur est
LÉGAL + effectif au runtime sans être crédité (la classe des gardes). Conséquence
documentée : le témoin na-en-profondeur du plan (`Some(Pt(_, na))`) n'existe pas — c'était
le piège nommé, sa résolution est la doctrine R9, pas un cas de matrice.

**Le desugar (dag)** : les bundles sont STRUCTURÉS au niveau dag (`_tag@`, `_p0…`) — la
descente est de la récursion de nœuds (`patResidual`), pas de l'arithmétique de cellules.
Chaque test profond est **NZ-enveloppé** (un na de charge rend le test FAUX — jamais un
poison de chaîne) ; le **pli tag-constant est gardé par `residual === null`** (LE piège
nommé : « tag matche ⇒ motif matche » est faux en profondeur — mutant
F-beta-tagconst-fold-blind, tué par la loi L5 [1,2]→[1,1]) ; l'alternance à charge se
**DÉPLIE en bras virtuels** (le desugar implémente la loi E « ≡ bras dépliés » à la
lettre), les nullaires gardant le chemin réunion-de-tags historique (zéro churn de nœuds).

**E levée (la moitié implémentée de Q4)** : les alternatives sont des motifs COMPLETS,
liaisons unifiées par ÉGALITÉ (mêmes noms — na n'alterne qu'avec des branches qui ne lient
rien —, kinds identiques ; le join est différé), la garde voit les liaisons, le corps est
typé une fois et abaissé PAR branche. Refusés avec remède : liaison / `_` / record en
alternance (irréfutables — ils rendraient les autres branches mortes ; le `_` avait
d'abord FUI mon `deepPattern` — attrapé par la loi E/v1 en réécriture, gardé par
bindingAllowed). **Cérémonie du golden** : 78/78 cas divergents audités par remap
d'index = exclusivement la classe alternance-à-charge. Le reste des 2301 : à l'octet.

**Filet** : lois `match-deep` L1-L9 (témoin/3-niveaux/na-racine/valeurs I7 via le
différentiel embarqué compileDagWasm/piège tag-const/na-de-charge/lecture sémantique en
profondeur/mort-ne-compte-pas/alternance×profondeur) ; corpus `37-deep-patterns.flux`
(diag `[]` — tout total) + en-tête de 36 dé-menti (E-v1) ; **6 mutants `F-beta-*`** (un par
organe neuf : args-wild, witness-mute, residual-dropped, tagconst-fold-blind,
unfold-skipped, na-depth-gone) ; **7 ré-ancrages** (5 S3/F déplacés par β + l'étranger
T7I8-variantBind-drop, qui couvre désormais TOUTES les profondeurs) — le contrôle statique
d'ancres du tronc (`a5dec5051`) les a exigés avant tout run, exactement son métier.
`--only=F-` = 59/59 tués 0-invalide (F-* + F-beta-* + T7F-*/PF-* étrangers re-validés).

**Constats payés en construction** (avant les rounds) : le `_`-en-alternance fuyant ;
`parser.test` assertait l'AST `binds` (un .mjs — hors typecheck) ; les goldens-ast portaient
la forme morte ; `{  }` dans le message d'unification (ensemble vide). EBNF normative :
matchArm réaligné (l'écart S3 est daté-marqué), pattern/ctorPat amendés [F/β], les DEUX
arbres de référence (flux + site — le site retardait même sur S3).

**Rounds (2-streak).** R1 (suites éditeur 20/0, formatteur idempotent-normalisant sur le
profond, bombe 200 niveaux = refus NET ErrArg jamais un crash, perf 1,1 ms/compilation d'un
match 25-bras-prof.-2, premier-qui-matche sur bras morts/dupliqués/garde-fausse) : CLEAN.
R2 : **un constat payé** — mon édition β de semantic-tokens peignait les ctors nullaires
IMBRIQUÉS en LIAISON (`W(A)` : A en bind) ; attrapé par le test que le round a ajouté, payé
par la lecture §4.1.2 GLOBALE (ensemble des ctors nullaires déclarés) ; + durcissement dag
(garde de forme du bind-nullaire, unsup bruyant sur l'inatteignable — classe
infer↔lowering). Compteur à zéro. R3 (intégrité 961 ancres, évier-de-cuisine alternances
mixtes×garde×na = [1,0] I7 byte-OK, check complet 14 904/0) : CLEAN. R4 (RUN_SLOW 68/0 —
0-conflit + byte-identité de l'artefact —, doc-gates des DEUX arbres, svg 67) : CLEAN.
**Scellé R3+R4.**

**Q4/Q5 — propositions au contreseing (fin de campagne A-G).** Q4a (unification par JOIN
des liaisons d'alternance) : DÉFÉRER sur friction mesurée — l'égalité stricte est livrée,
le join engage le treillis dims/units. **Q4b (ctor QUALIFIÉ en motif, `T.A ->`) : FAIRE en
micro-tranche au GO** — asymétrie expression↔motif réelle, ≈1 ligne de grammaire, lecture
qualifié-d'abord déjà en place (F1), future-proof packages. Q5 (littéraux) : DÉFÉRER
FERMEMENT et graver l'idiome `S(v) if v == 0 ->` — le piège f64 est réel, la finitude de
l'abstraction (PLAIN) est porteuse pour l'oracle, A11/A14 rendent l'égalité littérale
lourde. Différés consignés : [WarnDeadArm] (presque gratis via la matrice) · arbres de
décision au dag (perf, sur mesure) · record en charge de déclaration (trou kindExpr, pas
motifs) · fonctions première classe (track séparé, ni bloqué ni avancé par A-G).

### Q4b + G2 — le ctor QUALIFIÉ en motif, et le record-en-charge PROUVÉ · LIVRÉS (GO owner 2026-07-26)

**Statués owner 2026-07-26** : Q4 = FAIRE · Q5 = ne pas faire (l'idiome `S(v) if v == 0 ->`
fait foi, gravé) · les trois différés passent à FAIRE.

**Q4b.** `QualPat { Ident "." Ident QualArgs? }` — 0-conflit du premier build, pins G2 même
diff, le nœud `QualArgs` NOMMÉ pour que l'AST porte `bare` (la forme sans parens suit la
lecture-membre : F2 réclame les charges, remède QUALIFIÉ « écrire W.S(x0) »). Résolution
EXACTE par la clé `qual.name`, jamais de repli : un qualifieur étranger est refusé par son
nom QUALIFIÉ et n'apporte AUCUNE ligne (un `U.A` rejeté ne couvre pas le `A` homonyme — cas
d'ailleurs inconstructible : la sonde a montré que F1 refuse les homonymes À LA DÉCLARATION,
`ErrTotalType « A » déjà déclaré` ; le qualifié est symétrie C20 + auto-documentation +
future-proof packages, exactement l'argument du GO). Vaut à CHAQUE profondeur (`W(In.A)`)
et en alternance (`T.A | B`). AST : `qual: string | null` + `bare: boolean` (additifs — 4
goldens-ast re-scellés `qual: null, bare: false`, churn audité pur). Peinture : les DEUX
segments fxe-ctor ; cone : la clé composée collectée (sa doctrine l'exige). Corpus
`38-qualified-patterns.flux` (diag `[]`), lois Q4b (formes vivantes + refus), 2 mutants
`F-qual-*` (message qualifié, F2-nu) — la surface de mutation est MINCE par construction
(F1 ferme l'ambiguïté en amont).

**G2 — CORRECTION d'une revendication FAUSSE du sceau β.** L'as-built β disait le record en
charge de déclaration « inatteignable depuis la source v1 » : FAUX — ma sonde utilisait des
accolades nues ; la syntaxe C29 (`Pt(r: record { h: num, l: num })`, et le record NOMMÉ
`Pt(r: R)`) existait et TRAVERSE, parse→infer→dag→runtime. La machinerie record-à-profondeur
livrée « en défensif » au sceau β était donc VIVANTE et juste — mais sans un seul test
source. Payé : lois G2 (destructuration profonde inline/nommée, champs partiels, champ
inconnu nommé à profondeur, irréfutabilité = totalité, et **le na ride PAR CHAMP** à travers
la destructuration profonde, [3, NaN] pinné). Le troisième « différé » du GO owner se révèle
donc : RIEN à construire, une revendication à corriger et des lois à payer — c'est fait.

### W + D — [WarnDeadArm] livré, et les arbres de décision STATUÉS PAR LA MESURE (GO owner 2026-07-26)

**W — [WarnDeadArm].** La matrice donne la redondance presque gratis — presque : la doctrine
a dû être TRANCHÉE. La redondance juge dans **l'espace RUNTIME** (`colTyOfRuntime` :
maybe-na PARTOUT, racine et charges) — le complément EXACT de R9 : la totalité ne crédite
pas le na résiduel, la redondance ne PUNIT pas les bras qui l'attrapent. Conséquence : un
`_` défensif final, un bras `na` de charge (légal-non-crédité), un bras GARDÉ ne warnent
JAMAIS ; un « _ » écran, un doublon, une branche d'alternance couverte, un `W(In.A)` sous
`W(_)` warnent TOUJOURS (par-bras, tranches de lignes par compteurs — zéro churn des
needles). Émis seulement sur un match TOTAL (les émissions d'erreur retournent avant — le
bruit n'aide pas un match cassé). Lois « quatre morts / trois protégés », 2 mutants
(`W-dead-mute`, et `W-dead-space-static` — LE mutant de doctrine : totalité et redondance
jugent dans deux espaces différents, exprès). Cérémonie batterie : **426/426 lignes du diff
= des insertions WarnDeadArm**, auditées, zéro autre changement.

**D — arbres de décision au dag : ZÉRO CODE, preuve jointe.** La mesure a statué : le dag
fait du **hash-consing GLOBAL à la construction** (dag.ts ligne 6, T1 §7.1) — un match de
24 bras profonds sur 12 constructeurs ne compte que **15 nœuds cmp** (≈ 48 sans partage) :
chaque comparaison de tag répétée atterrit sur UN nœud. Sous la sémantique dataflow
éval-tout, c'est TOUT le bénéfice runtime d'un arbre de décision (le ré-ordonnancement ne
réduirait que la PROFONDEUR de chaîne, pas le travail) ; le reste n'aura de valeur qu'avec
la branch-laziness (différé owner, DESIGN-flux-bounded-loops S6 pt 7) — lien gravé.
Compile-time : 1,1 ms/compilation mesuré au sceau β, bruit. Mandat « prouver chaque gain » :
le gain existait déjà, la preuve est ici.

### CLÔTURE — contreseings owner (2026-07-26)

**CONTRESIGNÉS owner 2026-07-26** : Q1 (flèche de `for` retirée) · Q2 (bloc non imbriqué) ·
Q3 (garde na non prise) · §3-α (la matrice REMPLACE, parité dans les tests) · rulings β
(doctrine na-de-charge R9, lecture sémantique à chaque profondeur, cascade hybride
liste/témoin, refus d'alternance des irréfutables) · doctrine W (totalité et redondance
jugent dans DEUX espaces — R9 et son complément) · Q4b LIVRÉ · **Q5 REFUSÉ** (idiome
gardes) · **Q4a (join des liaisons d'alternance) DÉFÉRÉ sur friction mesurée**.

**LA CAMPAGNE EST CLOSE.** Le seul différé PROPRE à ce plan est Q4a. Deux liens sortants
gravés vers d'autres campagnes : le ré-ordonnancement de tests de match n'a de valeur
qu'avec la branch-laziness (DESIGN-flux-bounded-loops S6 pt 7, ajout owner) ; les fonctions
première classe sont un track de design séparé (ni bloqué ni avancé par A-G). Réouverture
= GO owner via docs/HANDOFF-flux-syntax-refinements.md.
