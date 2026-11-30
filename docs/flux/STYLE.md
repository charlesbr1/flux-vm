# Flux documentation — style contract (read me first)

This file is the **binding contract** for every page under `docs/flux/`. It exists so that
thirty-plus chapters written by many hands read as **one book**. Follow it exactly; when a
rule here conflicts with personal taste, the rule wins. When a rule conflicts with a sealed
design plan (`docs/DESIGN-flux-*.md`), **the plan wins on substance, this file wins on form**.

---

## 1. What this documentation is

The complete engineering documentation of **Flux** — a total, causal, deterministic
application language for the web platform — and of the **FDK** (*Flux Development Kit*), the
author-facing API surface: the stdlib prelude, the pillar APIs (compute, collections, color,
text, i18n, units, net, display, host services, server, asset/currency) and the capability
catalogue.

**Positioning (normative).** Flux is a **general-purpose, total, deterministic language for
streaming computation and typed user interface** — financial charting and market analytics
are its **flagship domain**, not its definition. The full identity — the three pillars
(streaming compute · bounded data · typed GPU-native UI), the islands model,
safety-by-construction, and the moat — is stated once in [The vision](book/00-vision.md);
every page assumes it and refers back rather than re-pitching. Pages must read correctly to a
reader who has never traded: generic concepts first (streams, planes, kinds, determinism),
domain examples as *illustrations*.

**Positioning, operationally (the rule authors actually apply).** Reframing is a change of
*prose*, never of the engine:

- Prose and figures are general-purpose; the domain name is a parenthetical gloss ("the data
  unit — the bar, in charting"). Never de-freeze a sealed name (`no-repaint`, `the bar`);
  present it as the charting name of a general property.
- A **runnable** ANALYSIS-plane sample stays a charting sample where that is what the engine
  runs today: the gate type-checks the analysis plane, so an invented domain variable
  (`temperature`, `sensor`) is a stray it rejects. That is not skew — it is pillar 1 being
  real while pillars 2–3 land. For neutral runnable code, use the `app` / collections / net /
  display vocabulary the gate carves out (§4), never a free domain variable.
- Contrast Flux with the *category* it replaces — one language instead of a UI framework, a
  charting library, a 3-D library, a state manager, and a sanitizer — freely; that names no
  product and is the clearest statement of scope. What stays banned is naming a product (§2).
- Anything designed-not-shipped carries its status label (§6); the status matrix lives in
  `README.md` and `fdk/index.md`, never sprinkled through pages.

**Audience.** Professional developers evaluating or learning the language, and future
contributors. Assume fluency in at least one typed language; assume **zero** prior knowledge
of Flux, of our host chart, or of any trading platform.

**Sources of truth.** Every claim must trace to the sealed design plans
(`docs/DESIGN-flux-lang.md` and the pillar plans) or to the implementation under `src/flux/`.
**Never invent** an API, a kind, a rule, an error code, a constant, or a name. If a plan
marks something open (`⟦DECISION⟧`) or deferred (post-v1, reserved), say so with the exact
status the plan gives it. Do not resolve open questions yourself.

## 2. Hard bans

- **No competitor comparisons.** Never mention Pine Script, TradingView, or any other
  product/language as a foil. Where a plan says "X fixes a defect of Y", the page states the
  design decision positively and gives its rationale ("Why this rule exists"), full stop.
  The words "Pine", "TradingView", "≫", "unlike other languages" must not appear.
- **Category contrast is allowed; product comparison is not.** Stating Flux's scope by
  contrast with the *general shape* of a conventional solution — "one language instead of a UI
  framework, a charting library, a 3-D library, a state manager, and a sanitizer" — is
  sanctioned, and is often the clearest statement of what the language is. It names no
  product, disparages nothing, and trips none of the banned literals. The line is bright: the
  *shape* of a solution (a stack of libraries) is fair game; a named product or language is not.
- **No marketing prose.** Banned outright: "blazing", "amazing", "powerful", "world-class",
  "state of the art". Also banned as **filler/minimizers**: "simply", "just" — never write
  "simply do X" or "it just works" (they minimize what the reader is about to find hard). The
  *contrastive* use is fine and often clearer: "not just X, but Y". Precision carries the
  authority.
- **No dates, commit hashes, review ids, "recently", "new".** The documentation is timeless
  (clean-spec rule). Traceability lives in the plans, not here.
- **No TODOs, no "to be documented", no stubs.** A page ships complete or names its scope
  honestly in the intro ("This chapter covers X; Y is specified in [link]").
- **No stack traces, no internal file paths** in user-facing pages (book/, reference/, fdk/,
  guides/). Internals pages (internals/) MAY cite `src/flux/...` paths and plan sections.
- **No invented status.** Features the spec marks **post-v1 / reserved / deferred** are
  labelled inline with a short status note (see §6). Everything else is documented in plain
  present tense as normative v1 behavior — do NOT sprinkle "not yet implemented" through
  pages; implementation status lives centrally in `README.md` and `fdk/index.md`.

## 3. The file map (frozen — link against it)

All links are relative. Every file below exists (or will, this campaign); link freely.

```
docs/flux/
├── README.md                     Landing page: what Flux is, doc map, reading paths, status
├── book/
│   ├── 00-vision.md              The identity (SSOT): three pillars, islands, the moat, the flagship, honest status
│   ├── 01-what-is-flux.md        The mental model: streams, the four planes at a glance, what a program is
│   ├── 02-design-pillars.md      Total · causal · deterministic · dimensional · plane-fire-walled · capability-secure · optimizable
│   ├── 03-getting-started.md     First program → parameters → styling → composition → first app
│   └── 04-the-four-planes.md     ANALYSIS / CANVAS / TRANSITION / APP in depth; the firewall; live()
├── reference/
│   ├── lexical-structure.md      Tokens, literals, interpolation, keywords (hard/contextual), newline rules
│   ├── grammar.md                Normative grammar, the single arrow (5 readings), precedence, disambiguation, formal properties
│   ├── kinds.md                  The dimensional type system: sorts, lattice, coercion, join/meet, tags, named types
│   ├── operators.md              Dimensional algebra per operator; UFCS; `with`; `?`-family; `_`
│   ├── inference.md              Bidirectional kind inference; presentation inference (kind → registry); error policy; na
│   ├── time-and-state.md         Streams, delay, clocks & `@`, scan/loop/fold, causality, live(), warm-up
│   ├── canvas.md                 The CANVAS plane: signals, spaces, events → actions, primitives, performance model
│   ├── transitions.md            The TRANSITION plane: morph, replay, focus, view; the transition descriptor
│   └── app-plane.md              The APP plane: TEA core, Msg/update/view/Sub/Cmd, slots, capabilities, patterns
├── fdk/
│   ├── index.md                  The FDK: prelude, namespaces, capability model, doc-as-data, pillar map, status matrix
│   ├── compute.md                math/stat/vec/decimal/time/ta · Table/Col/Mat dataframes · domain libraries · spreadsheet
│   ├── collections.md            Vec/Deque/Map/Set/Tree — bounded, ordered, value-semantic, FBIP
│   ├── color.md                  color kind, construction, OKLab interpolation, output channels
│   ├── text.md                   string, str/fmt, Md codec, editing protocol, highlighting, segmentation, diff, search, validators
│   ├── i18n.md                   Locales, message catalogues, MessageFormat 2, collation, RTL
│   ├── units.md                  meas[u] quantities: conversions, affine point/delta, walls, entrance maps
│   ├── net.md                    Verbs, transports, codecs, streams, backpressure, presets, cache/offline, auth
│   ├── display.md                Scenes as values, two strata, 2D/3D models, viz.* encoding, panes, tool bindings
│   ├── host-services.md          Resource-handle doctrine; file/clip/notify/schedule/auth/pay/media/print/fonts/embed
│   ├── server.md                 Server plane: headless TEA, storage:shared, tiered ACLs, prerender, third leg
│   └── asset-currency.md         Asset tags (B,Q[,@v]), fx and money, venue/source model, toSource
├── internals/
│   ├── compiler-and-runtime.md   Pipeline, interpreter ≡ WASM (I7), pinned routines, budgets, fault isolation, verification harness, reproducible builds
│   ├── memory-model.md           Value representation, SoA columns, ring windows, liveness plan (A13), slotmaps, arenas, linear-memory map
│   ├── optimizer.md              Correctness law, translation validation, tiers T0–T3, cost model, deterministic tie-breaks
│   ├── concurrency.md            The scheduler on the pure DAG; barriers vs work-stealing; SAB/Atomics; 1 ≡ N
│   ├── packages.md               fluxpack, content addressing, MVS, lockfile, linking ABI, transitive capabilities
│   └── host-integration.md       EXPRESSES vs APPLIES; the five descriptors; registries; representations; extension seams
├── guides/
│   ├── cookbook.md               Recipes: indicators, signals, MTF, canvas, transitions, representations, tools, apps, cross-series
│   ├── guarantees.md             The trust page: what is guaranteed, how each guarantee is enforced and machine-verified
│   ├── editor.md                 The IDE: kind-aware completion, hover doc, diagnostics, live preview, dataflow debug, time-travel
│   ├── faq.md                    Common questions, answered by the model; deliberate non-goals
│   └── glossary.md               Terms, precisely defined, cross-linked
└── assets/                       All SVG diagrams (see §7)
```

## 4. Page anatomy

Every page:

1. `# Title` — noun phrase, no "chapter", no numbering except book/.
2. One or two paragraphs stating **what this page covers and why it matters** — no heading.
3. Body in `##` / `###` sections. Prefer many short sections over walls of prose.
4. A final `## See also` — 3–6 relative links with a half-line each.

**Register.** Write like a language reference that respects the reader: precise, calm,
complete sentences. Second person ("you write…") is fine; "we" only for design rationale
("we pin the reduction order because…"). Present tense. Explain **why** as well as **what**
— every non-obvious rule gets its rationale, usually as a short *Why:* paragraph or a
`> **Why this rule exists.**` blockquote. Rationale is the soul of this documentation;
the plans are full of it — carry it over, reframed positively (§2).

**Concept pattern.** definition → intuition → minimal example → edge cases → errors.

**Tables** for catalogues (kinds, operators, API functions, error codes, capability verbs).
Keep cells short; put explanation in surrounding prose.

**Code samples.**
- Fenced with ` ```flux ` for Flux, ` ``` ` for grammar/EBNF/diagrams-as-text, ` ```ts ` for host-side TypeScript.
- Every sample is **self-contained and kind-correct** under the sealed grammar (single arrow
  `->`, `match`/`variant`/`record`, UFCS `.`, `@` for clocks, `with {}` for record update,
  `//` comments). Use real names from the catalogue/plans only.
- Annotate kinds in trailing comments where it teaches: `plot rsi(close, 14)   // osc(0,100) → own pane, guides 30/70`.
- Show **negative examples** where the type system rejects something; mark them:
  `close + rsi(close, 14)   // ✗ [ErrDim] — point + dimensionless: no affine meaning`.
  **Convention:** a negative example may be a bare *expression fragment* — Flux has no
  expression-statements, so such a line is an illustration of the kind rule, not a program.
  When a page's negatives could be mistaken for statements, say so once at the top of the page.
  A **positive** sample, by contrast, must always be a legal statement that parses — with one
  sanctioned exception: a page may show a **member of an `app` block** (`update`, `view`, `subs`,
  `init`) in isolation, since a member is only legal inside its block. State that convention once,
  at the top of the page, and never let it leak to any other construct.
- **Samples must parse under the sealed grammar.** Two traps found the hard way, both worth
  re-checking in every new page: there is **no unary `+`** (write `dir == 1`, never `== +1`),
  and a **newline is not a separator inside parentheses** (a `match` or a record written inside
  a call needs an explicit `,` or `;` between its items — pull it out into a `def` instead).
- Keep samples ≤ 15 lines each; prefer several small ones over one big one.

**The gate, and the one way to lie to it.** `scripts/check-flux-docs.mjs` runs every sample
through the shipped parser, the shipped inference engine and the engine's own arity table, and
checks the bans, the traps and every link. **Run it before you claim a page is done.** It has
found defects that six rounds of careful reading did not, and it will find yours.

It carves out exactly two things, and it does so **automatically** — you do not mark them, and
you must not:

- an **`app` block**, and a sample that constructs a `Map` / `Set` / `Deque` / `Tree` / `Vec`.
  Both are parsed and arity-checked but not kind-checked, because the engine implements the
  ANALYSIS plane and neither of those lives in it. Note the capital: `Map.` is the collections
  pillar's kind; `vec.map(…)` is the analysis namespace, and it stays fully checked.

The one manual opt-out is `<!-- flux:fragment -->` on the line before a fence, and its meaning
is narrow: **this is not a program.** An `app` member shown in isolation is one. A signature
listing is not a sample at all — give it a neutral fence instead. Nothing else qualifies.

> **The opt-out is not a way to make a red line go away, and reaching for it that way is a
> defect in its own right.** It disables the *parse* check too, so it does not merely hide the
> error — it stops the sample being checked at all, and buys silence at the price of coverage.
> Two separate passes have now done this: one silenced three bare expression statements that
> simply needed binding; another silenced complete, correct pillar programs that the gate was
> mis-reporting, when the fix belonged in the gate. If the gate flags a sample you believe is
> right, **the gate is the thing to fix** — and say so, loudly, because a gate that can be
> talked out of a finding protects nothing.

**Terminology (frozen).** planes are the **ANALYSIS**, **CANVAS**, **TRANSITION** and
**APP** planes (all-caps). "kind" (never "type") for the dimensional system; "sort" for the
lattice strata; "join/meet"; coercion edges `≤safe` / `≤lossy`; "the firewall"; "no-repaint"
(define on first use per page area: *a value, once produced for a step, never changes*);
"byte-identity" / invariants **I1–I7**; amendment rules **A1–A15**; error codes verbatim in
backticks: `[ErrDim]`, `[ErrFirewall]`, `[ErrTotal]`, `[ErrRepr]`, `[ErrCausal]`, `[WarnTop]`….
Names: **Flux** (the language), **FDK** (the kit), **fluxpack** (the package artifact),
**TEA** (spell out "The Elm Architecture" once per page that uses it). French plan names
translate: plan ANALYSE → ANALYSIS plane; "sorte" → sort; "treillis" → lattice;
"pare-feu" → firewall; "brèche" → breach; "épinglé" → pinned; "gelé" → frozen/sealed.

**Surface vocabulary (frozen this campaign).** **island** — a Flux `<div>` rendered by the
real engine inside an ordinary web page; **scene** — a CANVAS value (a chart overlay, a
dashboard, a data-viz, a 3-D view, a game), never merely "an overlay"; **view** — the APP
plane's UI tree (`col`/`row`/`grid`/`panel`…); **style prop** — a typed, host-applied visual
property, the sanctioned alternative to a CSS string; **viz** — data-visualisation.

## 5. Length and depth

Target **300–700 lines** per page (cookbook and big pillar references may exceed). Depth
beats breadth: cover fewer things completely rather than everything thinly. A page must
answer the questions a serious reader actually asks — including the awkward ones (limits,
deliberate exclusions, failure modes). Honest limits are part of the design and are
documented as such ("v1 is bar-centric by design; tick-level data is a named post-v1
extension").

## 6. Status labels

Exactly three inline labels, used sparingly, always bold at the start of the affected
paragraph or table row:

- **Post-v1.** — mechanism designed, rollout deferred (e.g. remote alerts, public registry).
- **Reserved.** — seam deliberately held open, inert in v1 (e.g. `metric[id]`, `pinVenue`, scene-3D).
- **Open decision.** — the plan itself leaves it open (`⟦DECISION⟧`); state the options neutrally.

## 7. Diagrams (SVG) — the house style

Diagrams are first-class: each page listed with diagrams in its brief MUST ship them.
They live in `docs/flux/assets/`, referenced as
`![alt text](../assets/<name>.svg)` followed by an italic caption line:
`*Figure — one-sentence caption.*`

**Reference exemplar: `assets/four-planes.svg` — copy its conventions exactly.**

Rules:
- `<svg viewBox="0 0 960 H" xmlns="http://www.w3.org/2000/svg" role="img">` — width 960,
  height as needed; no `width`/`height` attributes; **transparent background** (no full-bleed rect).
- First children: `<title>` and `<desc>` (accessibility), then a `<defs>` with the arrow
  marker, then a `<style>` block. These classes are the **base set** every figure uses; a figure
  may add its own purpose-specific class (a dashed wall, a curve, a rail) **provided it draws
  only from the sanctioned palette below** — no new hues, ever:
  - `.t`  — primary label text: `fill:#7f8b96; font:600 13px ui-sans-serif,system-ui,sans-serif`
  - `.t2` — secondary/annotation text: `fill:#7f8b96; opacity:.8; font:400 11.5px ui-sans-serif,system-ui,sans-serif`
  - `.tc` — code label: `fill:#7f8b96; font:500 12px ui-monospace,SFMono-Regular,Menlo,monospace`
  - `.tt` — diagram title: `fill:#7f8b96; font:700 15px ui-sans-serif,system-ui,sans-serif`
  - `.ta` — accent text: `fill:#17a583; font:600 12px ui-monospace,SFMono-Regular,Menlo,monospace`
  - `.tw` — warning/negative text: `fill:#c25b66; font:600 12px ui-monospace,SFMono-Regular,Menlo,monospace`
  - `.box` — `fill:rgba(127,139,150,.07); stroke:#7f8b96; stroke-opacity:.55; stroke-width:1.5; rx handled per-rect`
  - `.boxa` — accent box: `fill:rgba(34,211,163,.08); stroke:#22d3a3; stroke-opacity:.8; stroke-width:1.5`
  - `.boxw` — warning box: `fill:rgba(217,107,118,.07); stroke:#d96b76; stroke-opacity:.7; stroke-width:1.5`
  - `.edge` — connector: `stroke:#7f8b96; stroke-opacity:.6; stroke-width:1.5; fill:none`
  - `.edgea` — accent connector: `stroke:#22d3a3; stroke-opacity:.85; stroke-width:1.8; fill:none`
  - `.edgew` — forbidden connector: `stroke:#d96b76; stroke-opacity:.8; stroke-width:1.6; fill:none; stroke-dasharray:6 4`
- **Arrowheads.** Marker ids are file-unique: `aw-<file-slug>` (grey, for `.edge`), `awa-` (mint,
  for `.edgea`), `aww-` (warn, for `.edgew`). **A marker's fill must match the stroke of the line
  it terminates** — a grey arrowhead on a mint line is a defect, gate-enforced. Every marker is
  `orient="auto-start-reverse"` so the head points along the path, and every edge is drawn tail→head
  in the direction of the flow it depicts.
- Rounded rects `rx="10"`; 1.5px strokes; generous whitespace; align to an 8px grid.
- Text must never overflow its box; wrap by using multiple `<text>` lines (no `foreignObject`).
- Colors: exactly the palette above (mid-gray #7f8b96, mint #22d3a3 / text-mint #17a583,
  warn #d96b76 / text-warn #c25b66). It must stay readable on BOTH light and dark
  backgrounds — never pure black/white fills, never other hues.
- No external references, no images, no `<script>` — self-contained. **Animation is allowed and
  encouraged where it teaches**; see the discipline below.
- Every diagram teaches ONE thing; if it needs a legend, add a small legend group.

**Pedagogy first — represent what is explained.** A figure earns its place by making the page's
idea *visible*: a flow, a data layout, a cycle, a proof — and that idea is rarely "the price went
up". Before polishing a diagram, ask whether it shows the concept the prose is teaching (a memory
map, a message loop, kinds flowing bottom-up, slots being recycled). If it can be made to show that
better, do so. If it already does, or if the concept is a flat structure that motion would not
clarify, leave it — do not force change.

**Animation — meaningful motion only.**
Add motion only when it makes a **flow**, a **layout evolving over time**, or a **cycle** legible
in a way a static image cannot. Decorative motion is banned; a lattice, a ladder or a catalogue
stays still.
- **CSS only**, inside the SVG `<style>` (`@keyframes`) — never SMIL, never `<script>` — so it is
  declarative and can be disabled.
- **Always ship a reduced-motion fallback**: a `@media (prefers-reduced-motion: reduce)` block that
  freezes every animation to a legible static state. Non-negotiable (accessibility), gate-enforced.
- **Calm and looping**: a slow, seamless loop (≈2–4 s), gentle timing, no flashing, nothing that
  jumps. The reader should feel a current, not a strobe.
- **Palette only**, and **nothing may leave its box or the 960 canvas at any keyframe** — the
  geometry gate measures the static frame; the animated extremes are your responsibility.
- The house technique for a flow is a **travelling pulse**: a short bright dash riding a connector
  in the flow direction — a duplicate path with `pathLength="100"`, a dashed overlay, an animated
  `stroke-dashoffset`. **Animation exemplar: `assets/tea-loop.svg`.**

## 8. Process rules (for authoring agents)

- Write your assigned files at their exact paths in the map (§3). Do not touch other files.
- Do NOT run `git` commands; the orchestrator commits.
- Read your listed sources IN FULL before writing; where a brief cites plan sections
  (e.g. "lang §3.2.2"), locate them by grepping the heading in the plan file.
- Verify every API name / kind / rule against the source; if two plans disagree, the more
  specific pillar plan wins over the master plan summary, and note the tension in your
  completion report (not in the page).
- Your completion report (final message): ≤ 10 lines — files written, diagram files written,
  line counts, and any source ambiguities you hit. No content dump.
