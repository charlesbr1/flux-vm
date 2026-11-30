# DESIGN — Flux language v2: widening the client-app reach without spending the core

**Status: DESIGN / DIRECTION.** A forward-looking plan, additive to the sealed v1 core. Nothing
here reopens the frozen ANALYSIS plane; every move is either upstream of lowering, confined to a
non-analysis plane, or a generalization of the determinism discipline that *preserves* the
analysis byte-exact guarantee. Fuel-metering the APP plane is **out of scope for v2** and recorded
as a deferred option in §4.

---

## 0. What this is, and what it is not

Flux v1 is excellent at one shape — **compute over an ordered history, draw it, interact a little**:
a chart, a dashboard, a data-visualisation, a verifiable analytic. An adversarial design review
established the honest map, and it is the premise of this plan:

- **Well served (the crown):** deterministic, data-rich islands — charting/analytics (the flagship),
  dashboards, discrete-commit data-viz, turn-based / server-verified games, distribution of
  untrusted code, causal strategies under object-capabilities.
- **Blind spot:** real-time *simulation* (per-frame physics/AI on continuous input), continuously
  interactive *non-quantitative* UI, and generic app logic where the guarantees are pure tax.

The review's one-line verdict — **"asset at the core, tax at the periphery"** — is the design
principle this plan turns into architecture. Every strong v1 constraint (structural totality,
byte-exact determinism, bounded memory, the closed UI vocabulary) is an **asset at the analytical
core** and **dead weight one step out**. The fix is not to weaken the core; it is to **stop applying
the core's rules globally** and instead scope them *by plane* and *by demand*.

Two framing corrections this plan bakes in (both already reflected in the honest positioning, see
[positioning](DESIGN-flux-positioning.md)):

- Flux is **specialized over a broad reactive-visual domain**, not general-purpose. The v2 moves
  widen the domain; they do not make it "any client app".
- Flux **inhabits** the page as **islands** and orchestrates native hot-paths; it does not replace
  the browser or the native engine.

## 1. The invariant that must not move

Everything below is measured against one non-negotiable: **the ANALYSIS plane keeps all three of
its v1 properties** —

1. **Structural totality** (no free loops/recursion; bounds are compile-time constants),
2. **Byte-exact determinism cross-machine** (pinned routines, no SIMD, fixed reduction order, I7),
3. **Zero steady-state allocation** (the static `min = max` memory plan).

And two structural rules stay exactly as they are:

- **The one-way firewall** (presentation may read analysis; analysis never reads presentation).
- **The optimizer's translation-validation foundation** — the reference semantics is the
  *unoptimized* graph, and every compilation asserts the optimized module is *bit-identical* to it.
  This law is only usable because a byte-exact reference *exists*; §2.7 is designed to keep that
  true on ANALYSIS.

Consequence: **the WASM optimizer work is not called into question.** It operates on the analysis
dataflow DAG, which is untouched. First-class functions are lowered (defunctionalized) *before* the
optimizer sees the graph; the APP-plane moves live in a different plane; the strictness work in §2.7
preserves the byte-exact reference on the cone the optimizer validates.

## 2. The moves (v2 scope)

Ratings: **XS/S/M/L** effort. "Reopens seal?" asks whether it touches the frozen ANALYSIS core
(the answer is "no" for all of them — they are additive, upstream, or determinism-preserving).

| # | Move | Unlocks | Effort | Depends | Reopens seal? |
|---|---|---|---|---|---|
| 0 | Honest positioning | dissolves the "over-sell" critique | XS | — | no — **done** ([commit](DESIGN-flux-positioning.md)) |
| 2.1 | First-class functions (defunctionalization) | dispatch/strategy/handlers/visitor/DI | S–M | — | no (additive, upstream of optimizer) |
| 2.2 | Kernels on the APP journal | rolling stats over app/game events | S | — | no (additive to APP) |
| 2.3 | Parametric `live()` | live cross-filter (the data-viz blind spot) | M | — | no (presentation, firewalled) |
| 2.4 | Composable component | a real nestable state+view+behavior unit | M | 2.1 | no (additive to APP) |
| 2.5 | `ui:raw` escape (capability-gated) | third-party widgets (Stripe/map/editor) | S | — | no (capability addition) |
| 2.6 | Versioned host style schema | track CSS without a compiler release | M | — | no |
| 2.7 | **Strictness by inference** | APP fast-by-default · safe GPGPU · safe `@fast` | M+ | — | no — *preserves* analysis byte-exact |
| 2.8 | **Typed inter-app intents** | an app ecosystem (iOS/Android-style invocation) | S–M | — | no (additive to APP; reuses the `context:*` bus) |
| 2.9 | Curated component catalogue | native widgets (combobox/tree/grid/date) — shrinks the `ui:raw` need | S each, L aggregate | — | no (additive catalogue, like codecs) |
| 2.10 | **Safe component marketplace** | a distributable component ecosystem `npm` cannot offer | M–L | 2.1, 2.4 | no (untrusted-safe by the sandbox) |
| 2.11 | **Accessibility by construction** | a11y baked into each primitive, centrally vetted, non-regressable | M | 2.9 | no (rides the a11y membrane) |
| 2.12 | Guided-restructure diagnostics | turn the walls from cognitive spikes into a guided path | S–M | — | no (compiler diagnostics; pure DX) |

### 2.1 First-class functions — via defunctionalization

**Problem.** v1 has no arrow sort; lambdas are second-class and inlined at their use site. A lambda
can never be a record/Model field, a `vec` element, a `Cmd`/`Sub`/`variant` payload, a `def`/`update`
return, or a `let`-binding. This is the sharpest "is this even a real language" objection: it kills
the strategy pattern, dispatch tables, callback registries, and dependency injection — the daily
bread of app code — and it is surfaced only in the kind spec, not in the honest non-goals.

**Mechanism (three tiers, honest about cost).**

- **Tier 1 — higher-order `def`s with a statically-known function argument.** Handled by the
  *existing* inlining pass (a `def` body is already inlined into the graph). Writing your own
  `map`-like helpers costs essentially nothing. Even data-selected calls (`(if c then g else h)(x)`)
  lower by pushing the call into the branches. **Effort ~XS–S; the machinery exists.**
- **Tier 2 — runtime-selected, transient function values.** Reynolds **defunctionalization**: each
  lambda literal becomes a tagged `variant` (a closure record: tag + captured free variables), and
  each `apply` becomes a `match` dispatch. Whole-script defunctionalization is possible because the
  `def` call graph is acyclic (the lambda set is enumerable) and captures are bounded by totality.
  The output is ordinary `variant`+`match` nodes the optimizer already handles, and the emitted
  artifact stays **free of closures / function pointers** (bounded memory preserved). **Effort M.**
- **Tier 3 — functions persisted in the Model / journalled.** The closure-variant must be
  serializable and obey the journal's schema-evolution discipline (the tag set becomes part of the
  journal-compatibility surface; the grows-only rule extends to it). **Effort M–L.**

**Totality.** Preserved for Tiers 1–3, because the defunctionalized dispatch stays **acyclic**. The
*only* case that collides with structural totality is a stored function that calls other stored
functions in a **data-dependent cycle** — i.e. an in-app interpreter. That case is **rejected here**
("you get first-class functions, not mutual recursion through function values"); it belongs to the
deferred fuel tier (§4), not to v2.

**Touches:** the lattice (accept function syntax at binding sites), inference, one lowering pass —
all **upstream of the optimizer**. **Additive:** it accepts more programs; existing semantics are
unchanged.

### 2.2 Kernels on the APP journal

**Problem.** The dataflow algebra (`scan`, `window`, `@`, the kernel catalogue) lives only in
ANALYSIS, on the bar clock. The APP `update` is a bare `fold` over messages. A game/app whose
substance is a rolling statistic over player events (a streak, the mean of the last 10 response
times, the slope of a score) must unroll a ring buffer by hand — the very algebra Flux exists to
provide is walled off from the app's own history.

**Mechanism.** Expose `window`/`scan`/`@` over the **journal history** (a bounded window of the last
N messages) on the **event clock**. The journal is already a deterministic causal stream, so the
existing kernels wire onto it mechanically. `fold(init, [msg])` gives the fold; this gives the
*algebra* on top of it.

**Effort S.** Touches the FDK-APP surface + a bounded-window state in the Model. Additive.

### 2.3 Parametric `live()` — the live cross-filter

**Problem.** The signature data-viz gesture is the **live cross-filter** (Crossfilter/Vega-Lite/
Tableau): linked views re-aggregate *continuously* while you drag a brush. In v1 this is
structurally out of reach — the pointer is CANVAS, firewalled from analysis, and the APP plane only
receives edge-committed brushes (`viz.brush` journals a range at pointer-up). Flux serves the
discrete *select-then-commit* half well; the *live* half hits the same wall as real-time simulation.

**Mechanism.** Generalize the `live()` doctrine — *name it, bound it, wall it, flag it
non-replayable*. Introduce a **presentation-side aggregate parameterized by a live control** (a brush
range), recomputed per-frame, **bounded**, flowing **only to display sinks**, never to the
Model/verdict. It sits behind the same firewall wall as today's forming-bar `live()`, and is
**outside the byte-identity oracle** by construction — so it cannot contaminate a deterministic value.

**Effort M** (a bounded per-frame presentation-compute path). Touches CANVAS/display + the firewall
classifier. Additive; presentation is already outside the oracle.

### 2.4 Composable component

**Problem.** The firewall plus the closed `ui` set means there is **no nestable
state+view+behavior unit** — no Flux equivalent of a React component. The trusted unit of reuse is a
`def`, a scene, or a heavy `app`; and untrusted islands only **juxtapose** (sealed tiles with a
`postMessage`-style bus), they do not **compose** into a tree of parts.

**Mechanism.** A `component` = a **bounded Model + view + typed props + up-message**, instantiable as
a child. Props are inert data (they compose with 2.1's defunctionalized handlers as up-message
constructors). Trusted: ordinary nesting. Untrusted: capability-gated, props inert. The firewall
stays — a component still cannot write ANALYSIS.

**Keep it minimal** (props + up-messages; **no** lifecycle hooks, **no** context) or it balloons into
a React re-implementation. **Effort M. Depends on 2.1.** Additive to the (still-design) APP plane.

### 2.5 `ui:raw` escape — capability-gated

**Problem.** An enumerated `ui` vocabulary can never equal open DOM/CSS, and v1 offers **no author
escape** (no `ports`, no `dangerouslySetInnerHTML`). Worse, the closed membrane is applied
*universally*, so the trusted first-party pays a sanitizer tax it does not need, and no page can host
a third-party widget (a Stripe Element, a map, a rich text editor, an embed).

**Mechanism.** A host-mediated **`ui:raw` / foreign-widget capability** that mounts a host-provided
foreign widget or raw markup — granted to **trusted** islands, **structurally refused** to untrusted
ones (no grant, no name). This is Elm's `ports` / React's escape hatch, but **under a capability**:
the safety comes from "untrusted never receives the grant," not from filtering.

**Effort S.** Touches the capability catalogue + the host embedding layer. Additive.

### 2.6 Versioned host style schema

**Problem.** A closed, typed style vocabulary cannot track evolving CSS: every new `:has()`,
container-query or filter requires a **language revision**, where a string-consumer gets it for free.

**Mechanism.** Make the typed style vocabulary a **host-side versioned schema**, so adding the
equivalent of a new CSS capability is a **host schema update**, not a compiler release. It still lags
CSS, but the lag is decoupled from the language toolchain.

**Effort M.** Touches the style-prop validation layer + schema versioning + the sanitizer. Additive.

### 2.7 Strictness by inference — the linchpin

**Problem.** Byte-exact determinism is not one thing. Separate two:

- **run-determinism** — same input → same output *on the same machine* (for undo/replay/time-travel).
  Cost is near-zero: it only needs **purity** (no wall-clock/unseeded-random leaking in). It permits
  platform `Math`, and even SIMD/GPU where those are stable on the machine.
- **cross-machine byte-identity** — same *bytes* on ARM and x86 (for a **second party** that
  re-executes and compares). Cost is heavy: pinned libm, no SIMD, fixed reduction order, canonical
  `na`, pinned decimal/Unicode/calendar/PRNG.

The heavy discipline earns its keep **only where a value is verified by a second party** — a ranked
score, shared state, a cross-device sync, an `OnReveal`-graded outcome. On ANALYSIS almost every
value feeds such a sink, so it is right there. In APP the overwhelming majority of computation is
local UI state that is **never verified** — yet v1 taxes all of it, and forecloses SIMD/GPGPU
everywhere.

**Mechanism.** **Infer strictness backward from the verified sinks.** The verified sinks are a small,
identifiable, capability-gated set (ranked-score submission, `storage:shared` write, graded outcome,
cross-device sync). A **strictness taint** propagates backward over the pure dataflow graph:
everything in the **cone** feeding a verified sink is byte-exact (pinned routines); everything else is
**free** — platform `Math`, SIMD, GPGPU. A **non-strictifiable op (a GPU kernel, a platform-`Math`
call) inside the strict cone is a compile error**, pointing exactly where. `@fast` is the explicit
inverse (relaxed FP — reassociation/FMA — that *forces* a value out of the verified cone); `@strict`
remains available as a manual override.

**Consequences, derived rather than declared:**

- **ANALYSIS** ≈ all-strict (almost everything feeds a verified sink) — the byte-exact invariant of
  §1 holds, and the optimizer's bit-identical reference is preserved.
- **APP** = only the verified cone is strict; **everything else is free** — the **fast-by-default**
  behavior the owner wants, with **no footgun**: a non-strict value reaching a verified sink is a
  *compile error*, not a silent cross-machine divergence.
- **CANVAS/TRANSITION** = free (no verified sink) — the GPU already lives here.

**This one move unlocks three things at once:** APP fast-by-default, **safe GPGPU** (confined to the
non-verified / presentation path, firewalled from verdicts — see below), and a **safe `@fast`**.

**On GPGPU specifically.** GPU floating-point is byte-identical neither CPU-vs-GPU nor GPU-vs-GPU
(approximated transcendentals, parallel-reduction reassociation, FMA contraction,
implementation-defined WebGPU-compute precision). So byte-exact **does** forbid GPGPU **in the
verified cone** — the same reason SIMD is off — and this is the design's chief performance ceiling
(heavy matrix/FFT/ML/physics compute stays scalar `f64` in that cone). But GPGPU is **not forbidden
to Flux**: the firewall gives it a home on the presentation / relaxed path, marked non-replayable and
walled from any verdict. §2.7 is exactly the machinery that makes that safe.

**Effort M+.** A backward effect/taint analysis on the pure graph + the "non-strictifiable op in the
strict cone = error" rule. Touches the I7 gate (scoped to the strict cone), the pinned-routine
dispatch (conditional on strictness), and the verification harness. **It generalizes the determinism
discipline rather than weakening it**, and it is what keeps §1 true while freeing the periphery.

### 2.8 Typed inter-app intents — an app ecosystem

**Problem.** Flux already has the *isolation + mediated-messaging* model that mirrors iOS/Android
apps: sandboxed islands, a host-mediated bus (`context:publish` / `context:subscribe`), shared
collections (`storage:shared` / `OnSharedChange`), peer messages (`OnPeerMsg` over `net:rtc`), deep
links (`OnRoute`). Inter-app *communication* is therefore **not missing** — it is the design, and it
is the exact shape of Android Intents / the iOS share sheet / URL schemes: apps never call each other
directly; they hand an inert message to the host, which routes it. What is missing for a real **app
ecosystem** is a **typed, discoverable, host-routed intent layer** on top of that low-level bus — the
equivalent of **App Intents (iOS) / Intents (Android)**.

**Distinguish from 2.4.** This is **inter-app** (island ↔ island, host-arbitrated), not the
**intra-app** parent↔child composition of 2.4. They are orthogonal: 2.4 builds *one* island's UI from
parts; 2.8 lets *independent* islands invoke one another.

**Mechanism.**

- An app **declares** the intents it handles in its descriptor (a sibling of `capabilities:` /
  `contributes:`): `handles: [ OpenChart(symbol: string), ImportData(rows: Table) ]` — each with a
  **payload kind**.
- An app **emits** an intent as an inert `Cmd` under a capability (`intent:emit`, or scoped
  `intent:emit:OpenChart`): `emit Intent(OpenChart("BTC-USD"))`.
- The **host routes** it: it finds the declared handlers, **disambiguates** when several exist (a
  user picks — the "Open in…" sheet), and delivers the payload as the **first journaled message(s)**
  of the target app's session — reusing the existing relaunch rule (a notification tap / deep link is
  already delivered this way).
- The payload is **inert data, kind-checked at the boundary** (the same discipline as `net` codecs
  and every `Cmd`): no handle, no live reference, no shared memory — just typed data.
- It **composes with capabilities** (an app can only emit/handle intents it declared, so the manifest
  surfaces them **before install**) and with the **firewall** (an intent can never write another
  app's ANALYSIS; it enters as an ordinary message).

**Honest boundary.** This is message-passing *invocation*, not shared state: it does **not** let one
app read another's Model or nest it as a rich child — the same limit iOS/Android enforce (cross-app
embedding stays confined to host extension points). So 2.8 brings Flux to **parity** with the mobile
app-ecosystem model, no further.

**Effort S–M.** A typed intent **registry** + a host **router** + a **disambiguation** surface, built
on the **existing** `context:*` bus. The hard parts — isolation, inert-data messaging, capability
gating, the relaunch-as-first-message rule — already exist; 2.8 is the typed layer over them.
**Reuses** 2.1 (the handler is an up-message constructor, which defunctionalization makes ergonomic)
and the existing kind-check-at-the-boundary machinery. Additive to the (design-stage) APP plane.

### 2.9–2.11 The UI-reach cluster — closing the render-wall residual

Moves 2.9–2.11 form a coherent cluster answering one question: what closes the residual gap that
makes Flux awkward for a **general reactive-visual client** — custom widgets, novel embeds, and the
mature accessible-component ecosystem — *without* spending the render-safety guarantee? Where **2.4**
composes components and **2.5** *escapes* the closed vocabulary, these three **shrink the need to
escape it**: grow the vetted catalogue (2.9), distribute components safely (2.10), and make
accessibility a by-construction property rather than a per-app chore (2.11). They narrow the
render-wall and the ecosystem gap by *staying inside* the guarantees; the genuinely-arbitrary tail
still needs 2.5 / host-islands, and — critically — none of this manufactures a crown (see §0): they
remove *reasons-not-to*, they do not make Flux the default for a crown-less generic client.

### 2.9 Curated component catalogue — shrink the gap instead of escaping it

**Problem.** 2.5 (`ui:raw`) is an *escape* from the closed `ui` vocabulary; the more an app reaches
for it, the more of its UI leaves the vetted, deterministic, a11y-inferred membrane. A closed
vocabulary of a dozen primitives forces that escape for everyday widgets — a combobox, a tree view, a
date picker, a virtualized data grid — that are neither exotic nor untrusted, just **absent**.

**Mechanism.** Grow the `ui` set the way the codec catalogue ([net §4.4](DESIGN-flux-net.md)) and the
text pillar ([text §2–5](DESIGN-flux-text.md)) already grow theirs: **an additive, closed, versioned
catalogue of host-rendered primitives**, each a named entry + a golden, each with its a11y baked in
(2.11) and its behavior deterministic. Target the **common 50–100 components** that cover the large
majority of app UIs — the shape of a *design system* (Material/Radix), not an open toolkit. This does
not chase "arbitrary": it **shrinks the residual** that `ui:raw` (2.5) and host-islands must cover,
pulling everyday widgets back inside the membrane.

**Honest boundary.** A curated catalogue is **finite** — broad coverage of the common set, named
limits at the exotic tail (a novel bespoke widget still needs 2.10 authoring, `ui:raw`, or a
host-island). It is the "specialized over a broad domain" discipline (§0) applied to UI.

**Effort S per component (ongoing), L in aggregate.** Touches the `ui` catalogue + the sanitizer +
the a11y membrane. Additive; reduces reliance on 2.5.

### 2.10 Safe component marketplace — close the ecosystem gap on Flux's own terms

**Problem.** The sharpest generic-client weakness is the **ecosystem**: there is no `npm` — no vast
library of drop-in components. 2.4 makes components *composable* and 2.9 grows the *host* catalogue,
but neither gives a **distributable third-party component ecosystem**, the thing a modern web stack
leans on daily.

**Mechanism.** A **registry of distributable Flux components** — a 2.4 `component` (bounded Model +
view + typed props + up-message), content-addressed and versioned, installable into an app. The turn
is that an **untrusted** Flux component is *safe by construction*: it **cannot hang** (totality),
**cannot leak** (bounded memory/resources), **cannot exfiltrate or XSS** (default-deny capabilities +
the sanitized render membrane), and its capability manifest is **inspectable before install**
([app-plane](DESIGN-flux-app-plane.md)). So Flux can offer an ecosystem `npm` structurally cannot:
**components you install without auditing** — the guarantee-crown (untrusted-code safety) pointed at
the component supply chain.

**Honest boundary.** This closes the ecosystem gap **on Flux's terms, not `npm`-parity**: the
components are Flux (total, sandboxed, closed-vocabulary + `ui:raw` for trusted), not arbitrary
JS/React. It is a *different, safer* ecosystem, not a wrapper over the existing one — and it must be
**grown**, which is maturity/time, not a design toggle.

**Effort M–L. Depends on 2.1, 2.4.** A component registry + content-addressing/versioning + the
install-time manifest surface — all reuse the untrusted-island distribution machinery. Additive; it
is the guarantee-crown applied to the ecosystem residual.

### 2.11 Accessibility by construction — flip the residual into a guarantee

**Problem.** On the GPU / non-DOM render path, accessibility rides the host `describe:`/`a11y:`
membrane ([positioning](DESIGN-flux-positioning.md)), not DOM semantics. The residual worry is the
**mature accessible-component ecosystem** (battle-tested ARIA comboboxes, grids, dialogs) the
DOM/React world spent years perfecting — a body of work a closed catalogue seems to start behind on.

**Mechanism.** Invert it. In the DOM/React world a11y is **bolt-on and re-implemented per team**,
which is *why* SPAs are so often inaccessible. Because Flux's UI is a **closed, host-rendered
catalogue** (2.9), each primitive can bake in **gold-standard a11y once, centrally** — correct
roles/states/keyboard model, screen-reader-tested, derived from the kind where possible ("even the
accessibility label is derived", [inference](DESIGN-flux-positioning.md)). Then **every app built on
the catalogue is accessible by construction**, and cannot regress — a11y correctness lives in the
vetted primitive, not in each app's hand-rolled markup.

**Honest boundary.** This holds **for the catalogue and native components** (2.9/2.10). Content that
leaves the membrane — `ui:raw` widgets (2.5) and host-islands — is a11y-*mediated*, not
a11y-*by-construction*: it must bridge to the membrane manually, the seam every escape carries. So
a11y-by-construction is a property of **staying inside the vocabulary**, exactly like every other
Flux guarantee.

**Effort M. Depends on 2.9.** Per-primitive a11y investment + membrane completeness + the golden/test
harness extended with a11y assertions. Additive; turns a perceived deficit into a by-construction
guarantee.

### 2.12 Guided-restructure diagnostics — make the constraints livable

**Problem.** The DX cost that dings Flux below a general stack is not the walls themselves — it is
the **cognitive spike** of hitting one. Today a wall is a bare rejection: `[ErrTotalRec]` (recursion),
the closed-vocabulary refusal (arbitrary DOM), "no such library" (the missing `npm`). The author
must *already know* the Flux idiom that replaces what they reached for; the wall stops them to
re-plan — exactly the "makes you turn your brain inside out" objection the honest DX review names.

**Mechanism.** Map every structural rejection to the **canonical Flux pattern that replaces it**, in
the diagnostic itself — the rejection *carries the fix*, the way a linked type error already does.
For example: recursion → "for a bounded-depth walk, `fold` over the node-pool; for unknown depth,
this is the deferred fuel tier (§4) or a backend"; an unbounded loop → "give a const bound
`loop(max,…)`, or the `scan`/`window` kernel"; arbitrary DOM → "use `ui:raw` (trusted, §2.5) or a
host-island"; a missing component → "the catalogue primitive is X, or author one (§2.10)". Each wall
becomes a **signpost** instead of a dead end — and, reusing the property `for-ai-codegen` already
relies on ("every rejection is a fix the model can self-correct against on recompile"), it makes
generated code converge faster too.

**Honest boundary.** This removes **not one wall** (pure DX, category-A): the constraints are
unchanged, only their *ergonomics*. It cannot guide what has no Flux idiom — the genuinely
out-of-domain (a solver, an interpreter), where the honest diagnostic says "this belongs in a
backend / the fuel tier (§4)", not a pattern. And it softens the *per-wall* spike, not the upfront
cost of learning the four-plane model itself.

**Effort S–M.** A rejection→pattern catalogue wired into the **existing** linked-diagnostic machinery
(the parser/type-checker are already total and emit linked, actionable rejections). Additive; no
plane touched.

## 3. Phasing & dependencies

1. **2.1 first-class functions** — makes Flux credible *as a language* for a modest cost, without
   touching totality, and it is the **prerequisite for 2.4**.
2. **2.2 kernels-on-journal, then 2.3 parametric `live()`** — these fill the blind spot *inside the
   crown itself* (live data-viz, rolling game/app stats), not at the far periphery.
3. **2.7 strictness by inference** — high ROI (three payoffs, one mechanism: APP perf + GPGPU +
   `@fast`), and it is what makes the periphery cheap while preserving the core.
4. **Scope decision:**
   - **If the crown suffices** — add only **2.5 (`ui:raw`)** for real pages, and stop. Flux is a
     without-equal language on a narrow, honestly-named domain.
   - **If broad "app/page/game" reach is the goal** — do **2.4 + 2.6**, and **design them now**,
     while the APP/CANVAS/display planes are still on the drawing board: the marginal cost of
     designing them in is a fraction of retrofitting them later. Then grow the **UI-reach cluster
     (2.9–2.11)** — curated catalogue, safe marketplace, a11y-by-construction — which shrink the
     render-wall and address the ecosystem/a11y residuals *without* spending render-safety. Note the
     ceiling this branch cannot pass on its own (§0): the cluster removes *reasons-not-to*, but a
     crown-less generic client still has the guarantees dormant, so Elm/TS-React stays the rational
     default there; the cluster makes Flux a *viable* generic client, not the *preferred* one.
   - **If an app *ecosystem* is the goal** (islands invoking one another, the iOS/Android feel) —
     add **2.8**; it is independent of the composition work and rides the existing `context:*` bus.

**Key leverage:** most of these are additive to planes that are **not yet built** (APP/CANVAS/
display are sealed-but-unshipped). Designing them *with* these moves now — rather than as
bounded-TEA and retrofitting — is the cheapest this decision will ever be. Only 2.1 (lattice/
inference) and 2.7 (determinism machinery) touch shipped code, and both are additive / preserving.

## 4. Deferred (out of v2 scope): fuel-metered APP totality

**What it would add.** Replace structural totality in the APP plane with a **deterministic fuel
counter** (a constant budget `F` per `update`, decremented per op; deterministic, so replay still
holds bit-for-bit). This unlocks the one class the existing patterns cannot express: **data-dependent
unbounded *shape*** — an in-app interpreter/evaluator over arbitrary user input, a recursive-descent
parser over arbitrary depth, a runtime-sized structure held in the Model without worst-case
reservation. (Exactly the class [positioning](DESIGN-flux-positioning.md) lists as inexpressible.)
It is also the home of the **fully-general first-class functions** (mutually-recursive stored
functions) that 2.1 deliberately rejects.

**Why it keeps the guarantee.** Fuel-metering keeps totality's *guarantee* (termination bounded by
`F`, determinism, replay, the firewall) and gives up only totality's *static bonuses* (exact cost,
the zero-alloc `min = max` plan). It is scoped to APP (event-driven, not the per-frame hot loop), so
the trade is acceptable there.

**Why it is excluded from v2.** For the common app/game (todo, chat, board games, dashboards,
flood-fill on a bounded board) the existing patterns already suffice — a bounded `loop(max)` + `Deque`
+ `Set` covers the flood-fill, the **Feed** pattern covers the growing chat, the **slotmap** covers
the bounded mutable collection — and moves 2.1–2.3 close most of the ergonomic gap. Fuel adds one
narrow expressiveness class at **effort L**, dominated by a **bounded *deterministic* allocator/GC**
that Flux does not have today (and whose GC must be deterministic — reference-counting with a pinned
drop order, or a bounded semispace triggered at the allocation cap, **never** wall-clock or
heuristic — or two engines diverge).

It also **perturbs the compiler's clean invariants**, which is a third reason to keep it out of v2:

- Fuel must be **counted on the reference (unoptimized) semantics**, so the optimizer cannot move
  the point at which a run exhausts `F` — otherwise a program completes at one optimization level and
  runs out at another, breaking the "reference = unoptimized" law. That constrains what the APP
  optimizer may do.
- The **static memory plan and the zero-alloc optimizations do not apply** to dynamically-allocating
  code — the liveness plan, buffer sharing and in-place donation are traded away by definition.
- The APP plane would therefore need its **own lighter, separate compilation path** — a genuinely
  different beast from the analysis DAG.

The upside, and why this is contained rather than corrosive: these are the optimizations that matter
**least** in APP (a click handler needs no fused zero-alloc dataflow), and the **analysis-DAG
optimizer is entirely untouched** — fuel never enters ANALYSIS, so the hard-won byte-exact
translation-validation work is not complicated by it at all. The complication is real but **confined
to the one plane fuel would live in.**

**Trigger to revisit.** A concrete need for an in-app scripting / formula engine, an arbitrary-
structure parser, or runtime-sized in-Model data. If adopted, fuel must be **counted on the reference
(unoptimized) semantics**, so the optimizer cannot change the fuel verdict.

## 5. What v2 does NOT threaten

- **The WASM optimizer** — untouched: it works on the analysis DAG; 2.1 lowers before it; 2.2–2.6
  are other planes; 2.7 preserves the byte-exact reference on the cone it validates. (Honest caveat:
  code that *uses* runtime-selected functions produces branchy `match`-dispatch that is less
  optimizable than a hand-inlined kernel — a localized "pay for what you use" trade at the feature's
  use sites, not an invalidation.)
- **Determinism** — scoped by inference (2.7), never abandoned; ANALYSIS stays byte-exact.
- **The sandbox & firewall** — every new surface (components, `ui:raw`, GPGPU, live aggregates) is
  either capability-gated or firewalled from verdicts.

## 6. Open questions

- **2.7 verified-sink catalogue.** The exact, closed set of "verified sinks" (and how a host declares
  one) needs pinning — it is the root of the taint analysis and must not drift.
- **2.4 component boundary.** How much of a component model is enough before it becomes a React
  re-implementation? Props + up-messages is the floor; is a minimal `context`-like channel worth the
  scope, or does it reopen the composition-safety question for untrusted nesting?
- **2.1 Tier 3 serialization.** The journal-compatibility surface of a persisted closure-variant
  (schema evolution when lambdas are added/removed) needs the same grows-only discipline as `Msg`;
  worth confirming it composes cleanly with migration.
- **2.3 budget.** The per-frame budget for a live parametric aggregate — bounded by construction, but
  the ceiling and the degradation policy under load need the same treatment as the scene budget.
- **2.8 intent registry.** Whether the intent-kind registry is closed (a vetted catalogue) or open
  (author-declared); the disambiguation UX when several apps handle one intent; and whether an intent
  may carry a **completion** (a typed reply, journaled as a message) or stays fire-and-forget — each
  to be pinned against the inert-data and capability discipline.
- **2.9 catalogue scope & order.** Which components enter the curated set, in what order (the
  design-system question), and where the line sits between a catalogue *primitive* and a
  2.10-*authored* component — the same "host vocabulary vs author composition" seam 2.4/2.5 already
  straddle.
- **2.10 marketplace trust & discovery.** Content-addressing + the capability manifest give
  install-without-audit, but discovery, ranking, versioning of a component registry, and the
  *untrusted-render performance envelope* (many sandboxed components on one page — cf. the
  per-side/context-count ceiling) need pinning before the "safer than npm" claim is operational.
- **2.11 a11y membrane completeness.** How complete the `describe:`/`a11y:` membrane must be to host
  the full catalogue — focus order, live regions, complex-widget ARIA patterns (grid, combobox,
  tree), reduced-motion — before "accessible by construction" is a shipped property rather than an
  aspiration; and how the a11y golden/test harness asserts it per primitive.
- **2.12 diagnostic catalogue honesty.** The rejection→pattern map must stay honest — a signpost only
  where a genuine Flux idiom exists, and an explicit "this belongs in a backend / the fuel tier (§4)"
  where it does not; over-promising a pattern for an out-of-domain need would mislead more than the
  bare error does.
- **§1.3 static-memory headroom — TO VERIFY (unmeasured, not a sealed finding).** The `min = max`
  plan makes every over-reservation *permanent* (no `memory.grow` is ever emitted), so slack in
  `buildLayout` is resident memory, not address space. Two candidates, in order of stake:
  **(a) the six primary bar columns are reserved unconditionally.** `sinkBase = barBase + (6 + 6·K)·stride`
  (`src/flux/lang/wasm.ts`) always books `time/open/high/low/close/volume` at `capacity·8` bytes
  each, while the *upload* path already prunes to the primaries the module actually reads
  (`usedMask` / `meta.usedCols`, P3.1, `src/flux/lang/wasm-run.ts`). A `close`-only program thus
  carries five never-written, never-read columns — at a 65 536-bar bucket, ≈2.6 MB dormant per
  instance, and instances multiply (per chart × per indicator × the fleet). The mask exists and is
  already in the meta; applying it to the *layout* costs the direct `barBase + k·stride` column
  indexing (a base table replaces the arithmetic), which is likely why it was deferred — the same
  trade as the deferred `colBaseIdx` note in `wasm-run.ts`.
  **(b) runtime-mode knob rings are allocated at `bound`, not at value** — `implicitLenHi` = `max(5·def, 500)`
  capped at `N_MAX`, so an unbounded `sma(close, 14)` books 500 cells instead of 14. Correct by
  design (one module must serve every knob value without a compiler) and ~3 orders of magnitude
  smaller than (a); listed only so the comparison is on the record.
  Both are to be *chiffrés at the bench* before any codegen change — the invariant in §1 is the
  static plan itself, not the current column count, so (a) is a layout-density question, not a
  weakening of the guarantee. **The 2.6 MB is arithmetic on the declared layout, not a measurement**:
  an untouched region of a `min = max` memory may stay lazily committed by the engine/OS, in which
  case the resident cost of (a) is far below the reserved cost and the item is not worth its codegen
  complexity. Measuring *resident* (not declared) bytes across engines is therefore the first step,
  before any layout change is even designed.
- **Input-column duplication across instances — TO VERIFY, and largely already adjudicated.** Each
  module's linear memory holds *its own* copy of the bar columns it reads (`run()` bit-copies the host
  columns in — `src/flux/lang/wasm-run.ts`), so N co-resident modules hold N copies of the same OHLCV
  window. Wasm cannot address memory it does not own, so this is structural, not an oversight.
  **Already solved, and not to be re-litigated:** *transport* duplication (the SAB-fleet tranche copies
  host columns once into a `SharedArrayBuffer` and hands workers views — `hostColumnsToSab` / `runTask`,
  `src/flux/lang/mw-core.ts`); *amortization* (co-active members of a set compile to ONE merged module,
  M2b-2); *pruning* (only the primaries the module actually reads are uploaded — `usedMask`); and
  *sizing* (the live path is dimensioned by the emission window, never by history — S4-P2 windowed pull,
  so the steady state is O(window) at bucket 2048/4096, not O(history)).
  **Closed by an earlier audit — do NOT reopen by accident:** eliminating the copy by giving modules a
  shared or imported columns memory. [DESIGN-flux-wasm-opt-catalog.md](DESIGN-flux-wasm-opt-catalog.md)
  rejected it under *"Threads or shared memory in emitted modules (SAB-imported columns included)"* —
  the shared flag changes the emitted binary (provenance + law 7), and non-atomic host f64 writes during
  worker execution can tear (2×32 bits) ⇒ non-reproducible bytes ⇒ **I7 broken by construction, and no
  gate covers races**. The legal alternative named there is exactly the per-data-change SAB→Memory copy
  that ships today. `multi-memory` sits in the same closed list ("measured/known negative"). Reopening
  either is *"one owner decision + provenance re-pin + determinism re-certification"* — a v2-scale
  decision, not a refactor, and it trades away the invariant §1 exists to protect.
  **What remains open is therefore POLICY, not codegen:** how many distinct instances a page actually
  holds, and how wide the merge reaches. Concretely — what fraction of co-active programs land in the
  merged set module versus fall back solo (the fallback paths are enumerated at `readySlot` / `kickSet`,
  `src/flux/display/flux-service.ts`); whether solo instances sharing a `(script, cfg, bucket)` could be
  unified *by construction* rather than by cache luck; and the *measured* resident footprint of a
  realistic page (K charts × N indicators). Instrument before designing: if set-merging already amortizes
  the duplication to irrelevance, the correct outcome is a record saying so, not a mechanism.

## See also

- [DESIGN-flux-lang.md](DESIGN-flux-lang.md) — the v1 master spec this plan is additive to.
- [DESIGN-flux-positioning.md](DESIGN-flux-positioning.md) — the honest strengths/limits this plan honors.
- [DESIGN-flux-app-plane.md](DESIGN-flux-app-plane.md) — the APP plane (2.1–2.4 land here).
- [DESIGN-flux-display.md](DESIGN-flux-display.md) — CANVAS/display (2.3, 2.5, 2.6, and the GPGPU home).
- [DESIGN-flux-optimizer.md](DESIGN-flux-optimizer.md) — the translation-validation law §1 preserves.
