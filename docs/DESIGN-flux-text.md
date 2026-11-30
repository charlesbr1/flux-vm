# DESIGN — Flux : TEXT (structured text, rich text, editing, search) — ADDITIVE

> **Status: DESIGN/PLAN.** The text pillar of the generalist re-scope: Markdown-class structured
> text, sanitized rich rendering, a text-editing model, syntax highlighting, diff, and the search
> stack. Strictly **additive** to the P0 freeze: 0 lattice sort, 0 grammar symbol, 0 arrow.
> Every parser here is a **fixed grammar → declared kind, bounded depth** (A12 discipline —
> never a regex, never a data-dependent scan); every routine that computes joins the **pinned I7
> set** with a golden. Companion docs: `DESIGN-flux-lang.md` (A12, `str.*`/`fmt.*` §4.6.3),
> `DESIGN-flux-net.md` §4.4 (codec catalogue), `DESIGN-flux-collections.md` §3 (`Tree` node-pool),
> `DESIGN-flux-display.md` §4/§10 (ui primitives, sanitizer), `DESIGN-flux-i18n.md` (locale tables).

## 1. Thesis

After the generalist re-scope (forums, course/reader pages, editors, docs), **text is the #1
substrate** the finance-complete core does not cover. The wall is A12: no regex, no arbitrary
parse. The unlock is the same one that already carried `XmlFeed`, `Form` and the calendar/Unicode
tables: **fixed grammars compiled to declared kinds, pinned + versioned**, and **host-vetted
render** through the same sanitizer discipline as SVG. Nothing in this pillar relaxes A12 — it
populates it.

## 2. The `Md` structured-text codec (Markdown subset)

**Grammar (closed, versioned `md-v1`):** a strict CommonMark subset — ATX headings (1–6),
paragraphs, emphasis/strong, inline code, fenced + indented code blocks, blockquotes (bounded
nesting), ordered/unordered lists (bounded nesting), thematic breaks, links, images, GFM tables
(bounded columns), hard breaks. **Excluded permanently:** raw HTML passthrough (A12 + sanitizer). **Deferred to `md-v2+`** (later additive grammar bumps, not permanent exclusions): footnotes, definition lists.

**Output kind:** a node-pool tree (no recursive kinds — `DESIGN-flux-collections.md §11`):
`Tree(MdNode, N)` with
`variant MdNode { Doc | Heading(level:num) | Para | Em | Strong | Code | CodeBlock(lang:string)
| Quote | List(ordered:signal) | Item | Link(href:string) | Image(ref:string) | Table | Row
| Cell | Text(s:string) | Break | Rule }`.
Caps are declared at the decode site: `maxNodes`, `maxDepth`, `maxTextLen` — overflow = bounded
truncation + diagnostic (mirror of `vec[n]`), never unbounded work.

**Two entry points, one pinned routine:**
- **Boundary codec** `Md` in the net catalogue (`DESIGN-flux-net.md §4.4` family): decodes a
  fetched body straight to the AST kind (tolerant, versioned like every codec).
- **Pure in-script parse** `md.parse(s: string, caps) -> Tree(MdNode, N)` — required by editors
  (live preview of a `Model` draft). Same pinned routine as the codec (one SSOT), interpreter ≡
  WASM, golden per grammar version.

**Link/image discipline:** `href` is data (a `string`), it only *becomes* navigation/loading at
the render boundary (§3) under the host policy — the AST never carries authority.

## 3. Sanitized rich-text render

`richText(ast: Tree(MdNode,N)) -> ui` — a host-rendered primitive joining the closed `ui`
catalogue (gate A0 mechanism). The host walks the AST and renders **vetted constructs only**:
- text runs → `textContent` (never HTML), typography via tokens;
- `Link(href)` → host-vetted anchor: internal routes resolve via `ui:navigate` allowlist +
  app-owned routes; external hrefs render with the host's external-link affordance and open only
  through the host (never a script-held navigation);
- `Image(ref)` → resolved **only** through `asset:load` (allowlist + quota) or dropped with a
  placeholder + diagnostic — a fetched Markdown document cannot exfiltrate/track via hotlinked
  pixels unless the asset policy admits the source;
- `CodeBlock(lang)` → §5 highlighting;
- malformed nodes → **rejected** (agencement structurellement invalide, ou `Link`/`Image` à autorité non-allowlistée) — l'AST étant un `variant` FERMÉ (`MdNode`, via `md.parse` épinglé), aucune « classe de nœud inconnue » n'y transite : le sanitizer ne juge que le malformé (la règle SVG/HTML de l'inconnu, sur-généralisée ici).

A `prose` container (reader-width measure, vertical rhythm tokens) wraps long-form output —
codex/course pages and forum bodies are its consumers.

## 4. The editing model (caret, selection, IME) — the protocol, not just a widget

The rich-text **editor** widget (`ui` catalogue) needs a replay-exact protocol; this section IS
that protocol, designed once:

- **Positions are data, grapheme-safe:** `record Caret { node: num ; off: num }` (offset counted
  in **grapheme clusters**, §6 segmentation — never UTF-16 units, never bytes);
  `record Sel { anchor: Caret ; focus: Caret }`.
- **Edits are journalized msgs**, delivered by the host widget through declared ctors
  (carve-out `OnX(args,C)`):
  `variant EditOp { Insert(at: Caret, s: string) | Delete(r: Sel) | Replace(r: Sel, s: string)
  | SetSel(r: Sel) | SetMark(r: Sel, m: MarkKind) }` with
  `variant MarkKind { Em | Strong | Code | Link(href:string) }`.
- **Application semantics** — `text.apply(doc, op: EditOp) -> doc` is the single pinned, total reducer: positions are grapheme-safe (`Caret`/`Sel` in graphemes, §6); an out-of-range position clamps to the valid range (a wholly out-of-range op = no-op + diagnostic, the `vec.setAt` hors-borne precedent, SSOT lang §4.6.3 (app-plane §5b)); `Insert`/`Delete`/`Replace` spanning node boundaries split/merge the `Tree(MdNode, N)` node-pool deterministically (`Replace(r,s) ≡ Delete(r)∘Insert(…,s)`, so it inherits both the split/merge and the overflow discipline) (un `Insert`/`Replace`/`SetMark` qui ferait déborder le cap `N` du node-pool = **no-op + diagnostic**, jamais un dépassement — même discipline que le clamp de position hors-borne ci-dessus et la troncature bornée au décodage §2 ; la totalité du réducteur tient AU cap) ; `SetMark` over a partial `Text` run splits the run at the selection edges; only **committed** edits enter the app-plane §2 undo journal (app-plane §5c).
- **IME/composition:** intermediate composition states are **presentation-local** (never
  journalized — they are continuous-class input); only the **committed** text lands as an
  `Insert`/`Replace` msg. This is the `[HeldFromEdges]` discipline applied to text: the journal
  records committed edits, replay is byte-exact across IME engines.
- The widget renders `view(model.doc)` (the AST) + local composition overlay; **undo/redo is the
  app journal** (bounds + coalescing, app-plane §2 (a)) — no second undo stack.
- `textarea` (plain multi-line) = the same protocol minus `SetMark`.

## 5. Syntax highlighting

A **closed grammar catalogue** (like codecs): `hl.tokens(lang: string, s: string, caps) ->
vec(Tok, N)` with `record Tok { start: num ; len: num ; class: TokClass }` (`start`/`len` en **grapheme clusters**, §6 — alignés sur le rendu grapheme-indexé §3, comme `Caret`/`Edit`/`spans`) and
`variant TokClass { Kw | Ident | Num | Str | Comment | Op | Punct | Plain }` — bounded single-pass tokenizers,
pinned + versioned per language. Initial set: `flux`, `json`, `js`, `html-escaped`, `md`.
Consumed by `codeBlock(lang, text) -> ui` (render classes → theme tokens). Unknown `lang` →
plain rendering + diagnostic, never a guess.

## 6. Unicode segmentation (the foundation under §4)

Pinned + versioned tables (the A12 pattern, same rank as the pinned case tables; `normalize` NFC/NFD rides the sealed A12 case/normalization Unicode table (no new table — NFC/NFD are that table's normalization forms)):
- **Grapheme clusters** (UAX #29) — `str.graphemes(s) -> num`, `str.graphemeAt/slice` — the unit
  of caret math and of `truncate` (grapheme-safe, supersedes scalar truncation for display).
- **Word + line break** (UAX #29/#14) — caret word-jump, wrap hints (render-side — **but display §10.2 also consumes the UAX #14 table for ORACLE geometry, pinned+versioned: in that use it is an I7 contract, not merely render-side**; amendment 2026-07-13, API-quality review).
- `str.*` additions riding the same tables: `padStart/padEnd`, `replace` (literal, bounded),
  `normalize` (NFC/NFD, pinned), `truncate` (grapheme-safe). **Propagated into the `str.*` SSOT of lang §4.6.3** (amendment 2026-07-14, mirror of collections §3.1 / ledger Q-col-2: `string` is lang-owned like `vec`, this doc specifies its face).

Interpreter ≡ WASM by the shared pinned routine (never `Intl.Segmenter`), golden per table version.

## 7. Diff & patch

`txt.diff(a: string, b: string, maxD: lit) -> vec(Edit, K)` with
`variant Edit { Keep(len: num) | Ins(s: string) | Del(len: num) }` (les `len` comptées en **grapheme clusters**, §6 — comme `Caret`/`truncate`, jamais en scalaires — pour aligner le gutter d'édition §7 et le rendu §3) — Myers, **bounded** by declared
`maxD` (beyond → coarse fallback = a single `Del(len(a))·Ins(b)` pair in that same variant + diagnostic, total by construction);
`txt.patch(a, edits) -> string` total. Consumers: edit history (forums, codex revisions),
optimistic-UI reconciliation, the editor's "changes" gutter. Line-mode variant
`txt.diffLines(a, b, maxD)` shares the routine. Pinned (one canonical LCS tie-break), golden.

## 8. The search stack

Composes on collections — a membership index `Map(Token, Set(DocId))` (`Token ≜ string`, the tokenizer's output kind) (boolean/prefix) plus, for ranking, a **postings index** `Map(Token, vec(record{doc: DocId, tf: num}, N))` and a pinned corpus-stats record `record{ n: num, avgdl: num, docLen: Map(DocId, num) }` — this section supplies the
missing text-side pieces, all bounded + pinned:
- **Tokenizer** `search.tokens(s, caps) -> vec(string, N)` — UAX#29 word boundaries + pinned
  stopword tables (`en` = the base, per-locale tables uniform — `fr` simply the first consumer —
  riding `DESIGN-flux-i18n.md` versioning);
  optional pinned stemmer (Porter en / Snowball fr) as an explicit variant, off by default.
- **Fuzzy match** `search.fuzzy(q, s, maxDist: lit) -> record{ hit: signal ; dist: num }`
  (bounded Levenshtein) and `search.subseq(q, s) -> record{ hit: signal ; score: num }`
  (command palettes).
- **Prefix lookup** — the typeahead primitive: sorted-`Map` **range scan**
  `m.range(prefixLo, prefixHi, k: lit)` (no trie kind needed — the ordered backing already
  enumerates a prefix window in O(log N + k)).
- **Ranking** — `search.bm25(postings, stats, q, k: lit) -> vec(record{doc, score}, k)` as bounded `def`s (tf/length-norm sourced from `stats`)
  (tf-idf variant included); deterministic scoring, stable tie-break by doc id.
- **Highlight spans** `search.spans(q, s, caps) -> vec(record{start,len}, K)` (`start`/`len` en **grapheme clusters**, §6, alignés sur le rendu grapheme-indexé §3) — feeds §3 render.

## 9. Validators (fixed named formats — the regex-free catalogue)

Predicate `def`s over **fixed grammars**, each a closed catalogue entry (never a user pattern):
`valid.isEmail` (WHATWG email grammar) · `valid.isUrl` (the URL kind grammar,
`DESIGN-flux-net.md` URL codec) · `valid.isPhone` (E.164 shape) · `valid.luhn` ·
`valid.isSlug` · `valid.inRange(lo,hi)` · `valid.matches(fmt: NamedFormat)` with
`variant NamedFormat { Date(f: DateFmt) | Hex | Base64 | Uuid | Iban | … }` (closed, additive;
`DateFmt` = a closed enum of pinned date shapes — never a user pattern string, per the section's
own rule).
Form-level: `valid.form(form: record, rules: record) -> record` — `rules` **parallèle les champs de `form`** (chacun typé `Rule`), le résultat les parallèle en `variant{ Ok | Err(reason) }` : un **`record` à champs statiques** (le formulaire a un schéma déclaré), jamais une `Map` à clés dynamiques ni la notation `record{…→…}` ; `variant Rule { Format(NamedFormat) | Email | Url | Phone | Luhn | Slug | InRange(lo, hi) | Required }` (a **closed data descriptor**, one per field — the **value arms** each name one of the predicate `def`s above (`Format`→`matches`, `Email`→`isEmail`, `Url`→`isUrl`, `Phone`→`isPhone`, `Luhn`→`luhn`, `Slug`→`isSlug`, `InRange`→`inRange`), while **`Required` is a PRESENCE check** (the field is non-`na`/non-empty, evaluated BEFORE the value predicate); never a function value, so the no-arrow discipline holds — in notation and semantics) — the
per-field error map `metaForm`/`textInput` consume. All total; the field predicates return `signal`, `valid.form` returns the per-field `Ok|Err` record.

## 10. Constraints & additivity

- Every grammar here is **fixed + versioned + pinned** (md-v1, hl grammars, format catalogue,
  UAX tables, diff tie-break) — each joins §8.1① of the master and lands a golden (lang §16).
- **0 lattice change**: `MdNode`/`EditOp`/`Tok`/… are ordinary `variant`/`record` kinds;
  `Tree(…, N)` is the collections node-pool; `richText`/`prose`/`codeBlock`/`textarea`/editor are closed
  `ui` catalogue additions; `OnTextInput`-class delivery uses the sanctioned `OnX(args,C)`
  carve-out. **0 grammar symbol, 0 arrow.**
- **Sequencing dependency:** `Tree` (collections lot 2) ships **with or before** the `Md` codec;
  segmentation tables (§6) ship before the editor (§4); the search stack (§8) needs `Map`/`Set`
  (collections lot 1).
- **Firewall unchanged:** fetched text decodes at the boundary (codec) or lives as `string` data;
  render authority exists only host-side (§3).

## 11. Open questions

1. `md-v1` table refinements — tables are **in** the frozen grammar (§2, plain cells); residual: the column-alignment syntax subset and header-row inference.
2. Highlight catalogue order after the committed `flux`/`json`/`js`/`html-escaped`/`md` set (python? wgsl?) — driven by codex needs.
3. Stemmer languages beyond en/fr; stopword table ownership (i18n plan vs this plan).
4. `Link` policy for relative hrefs inside fetched docs (resolve against feed origin vs forbid).
5. **Const-literal pattern sugar (the principled regex door, by-consumer).** A pattern that is a
   compile-time LITERAL can be compiled at build to a **pinned DFA** (Thompson→DFA, RE2-class:
   linear time, no backtracking ⇒ no ReDoS), automaton size capped — at which point it is not
   "a regex" in the A12 sense but sugar over the fixed-grammar discipline (the const pattern IS
   a fixed grammar; the automaton IS the pinned routine). If a named consumer ever justifies it:
   `re.match(litPattern, s) -> signal` / `re.find -> spans`, **literal-only forever** — a
   runtime/data-borne pattern stays excluded permanently (that is the actual A12 wall).

---

> **Implémentation — partage de code (à lire AVANT d'implémenter ce plan)** : [`DESIGN-flux-factorisation.md`](DESIGN-flux-factorisation.md) — carte des patterns transverses & de leurs propriétaires (slotmap → app-plane §5b · codec → net §3/§4.4 · as-of / arène / tag-algèbre / FDK §4.6.3 → lang). **Référencer un propriétaire, jamais dupliquer** (le partage relève de la correction I7, pas du DRY).
