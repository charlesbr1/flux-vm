# Flux

The examples below appear as source on GitHub. Open the [interactive presentation](https://flux.xmit.dev/) to run the live demos.

**A total, deterministic dataflow language for the web platform.** One small VM — with its
compiler — runs inside the browser and stands behind a broad class of **data-rich** application: a live
chart, a dashboard, a data-visualisation, an animated scene, a server-checked game. The usual
move bundles a browser engine to ship web apps on the desktop; Flux runs the mirror move — it
makes the **web page itself** the home for rich, **verifiable interactive islands**: GPU-drawn, reproducible
to the byte, and safe to run code you did not write. You describe what a value *is*; the engine decides when to
compute it, and proves it can never repaint, escalate, or drift a byte. Financial charting is
the flagship — not the boundary.

**[Start the Guide →](guide/01-what-is-flux.md)**  ·  **[Browse the Reference →](reference/language/overview.md)**

![Streams flowing through one FVM into many kinds of application](../flux/assets/streams-one-vm-many-apps.svg)
*Figure — feeds, inputs and pointer events pass through one FVM that drives a chart, an app UI, an animated scene, and a server-checked game.*

## One line, a whole chart

Everything Flux is meant to feel like is in a single line. This is a complete, shippable
program:

[Open the interactive demo](https://flux.xmit.dev/#one-line-a-whole-chart).

```flux
plot rsi(close, input(14, 2..50, title: "Length"))     // rsi : osc(0,100) → own pane, 0–100 scale, guides 30/70
```

Nothing about placement, scale, reference lines or parameter plumbing is written anywhere,
and none of it needs to be — it is all **inferred from the kind** of the expression, the
dimensional type that says what the value *is physically*:

- `close` has kind `price`; `rsi` maps any scalar quantity to `osc(0,100)` — a bounded,
  dimensionless oscillator.
- An `osc(0,100)` shares no scale with price, so it materializes in its **own pane** with a
  **fixed 0–100 scale**.
- The conventional **guide lines at 30 and 70** come from the operation's metadata and are
  drawn automatically.
- `input(14)` declares a **parameter**, and the engine derives a **typed control** from it — the
  slider below this live chart. Dragging it retunes the value and re-runs the graph; a range like
  `input(14, 2..50, title: "Length")` bounds the slider, and deleting the wrapper removes the control.
- The series is registered — name, render style, semantic class, even its accessibility
  description — all from the kind.

![One line of Flux expanding into a fully furnished chart pane](../flux/assets/one-line-to-a-chart.svg)
*Figure — the kind of the expression furnishes the pane, the scale, the guides and the parameter control; nothing is configured by hand.*

One line. Nothing configured — the kind said everything needed. And it is replayable,
bounded, and byte-identical for free. When you *do* want control, every one of these defaults
is overridable in place; [Your first session](guide/03-your-first-session.md) walks
through it.

This site is built to *show* that, not only describe it: where the engine is wired, an example
like the one above renders as a live Flux **island** — a `<div>` the real engine paints inside an
otherwise static page — rather than a screenshot; where it is not yet wired, you see the code and
a note. The honest form of a demo is one that runs.

## One idea: every value is a stream

A Flux value is not a number sitting in a variable. It is a **stream**: a value *as it
evolves along an ordered axis of data units* — sensor readings, log lines, an RSS or WebSocket
feed, the cells of a spreadsheet, game turns, or (in the flagship domain) market bars. Where
the data comes from is the host's business: the `net` pillar speaks generic verbs and codecs,
so a stream is a stream whether it arrives over a socket, a feed, or a file. `close` is not
"the latest price"; it is the whole history of closing prices, one value per unit, up to now.
Everything else follows from taking that seriously:

- A **constant is a degenerate stream** — the same value at every unit — so `2` and `close`
  are the same kind of thing and combine freely.
- **Arithmetic is element-wise:** `fast - slow` subtracts two entire histories, unit by unit,
  yet the engine evaluates it incrementally, one new value per new unit.
- **There is no index and no loop.** You never write `for i`, never manage a buffer, never
  decide when to recompute.

```flux
fast = ema(close, 12)          // a stream: the 12-unit exponential average, over all history
slow = ema(close, 26)
plot fast - slow               // element-wise difference — itself a stream
```

That is the mental model in one sentence: **you describe a pure expression, the engine
evaluates it.** No `for i`, no buffer, no `await`, no "on new bar" callback, no cache
invalidation. The compiler inlines your definitions into a typed incremental DAG, checks it —
kinds, causality, totality, plane boundaries — and advances it either live (one step per new
unit) or in batch (full-history replay). Both runs are the same function and produce the same
bytes.

## Guaranteed by construction

Six properties the language enforces **by construction** — each proven about every accepted
program, each linked to the page that specifies it.

**No-repaint is a theorem, not a discipline.** A value produced for a step can never change
afterwards, because reading the future is *inexpressible*: a negative delay does not parse
into a meaning. The stream you compute live and the stream you replay over history are the
same function. → [Guide §11](guide/11-determinism-replay-trust.md) · [Spec · Time & state](reference/spec/time-and-state.md)

![A replay timeline in which every past value is fixed and cannot move](../flux/assets/no-repaint-replay-timeline.svg)
*Figure — once a value is produced for a step, nothing downstream can shift it; live and replay trace the same line.*

**Byte-exact determinism gives you real replay and golden tests.** The same program on the
same data produces the same bytes — between the editing interpreter and the compiled WASM,
between two runs, ARM ≡ x86 — because every source of floating-point variance is pinned as
language policy. The equivalence is not assumed: it is verified at every compilation by
running both and asserting bit-equality (invariant **I7**). → [Guarantees](support/guarantees.md) · [FVM · Verification](reference/fvm/verification.md)

![One graph compiled to two engines whose outputs meet at a verification gate](../flux/assets/one-graph-two-engines-one-gate.svg)
*Figure — interpreter and compiled module run on real data and must agree to the byte, or the artifact does not ship.*

**Kinds infer your presentation.** Every stream carries a dimensional type — `price` is a
point, `level` a displacement, `ratio` a dimensionless scalar — so `high - low` is a `level`
and `close + rsi(close, 14)` is rejected at compile time with a dimensional explanation. The
kind is rich enough to *derive* the presentation, which is why one line of mathematics
becomes a correctly furnished chart. → [Guide §5](guide/05-kinds.md) · [Spec · Kinds](reference/spec/kinds.md)

![A single value carrying its dimension, from which pane, scale and guides are derived](../flux/assets/a-kind-carries-a-dimension.svg)
*Figure — the dimension travels with the value; presentation falls out of it.*

**One dataflow VM, many kinds of app.** The four planes span *compute → show → animate →
interact*, so a live chart, a dashboard, a data-visualisation, an animated scene and a
server-checked game are all the same kind of object, built from one algebra on one VM.
Financial charting is the flagship specialization, not the definition; nothing in the model is
specific to markets. → [Guide §8](guide/08-the-four-planes.md)

**The four-plane firewall lets guarantees survive decoration.** Computation and presentation
are separate planes, and dependence crosses in exactly one direction: presentation may read
analysis; analysis may never read presentation. An animated, randomized effect can sit pixels
away from a signal without any possibility of contaminating it, because the dependency cannot
be expressed — a violation is `[ErrFirewall]` at compile time. → [Guide §8](guide/08-the-four-planes.md)

![The four planes with a one-way arrow from presentation into analysis](../flux/assets/four-plane-firewall.svg)
*Figure — decoration reads the numbers; the numbers never read decoration.*

**Untrusted code runs as a routine.** Scripts have no ambient authority: the language has no
fetch, no DOM, no eval, no file handles, and every effect is default-deny. A `Cmd` carries
inert data — a sound name, a storage key, a score — never a token or handle, and the host
executes it only under a capability the user granted. A shared artifact arrives as WASM only,
with an inspectable, transitively aggregated manifest of everything it may ask for, visible
before installation. → [Guide §11](guide/11-determinism-replay-trust.md)

![A command leaving a sandboxed script as inert data for the host to execute under a granted capability](../flux/assets/effects-are-inert-data.svg)
*Figure — the script hands the host a description; the host holds the resource and decides whether it runs.*

## One VM, many surfaces

A complete application has parts with very different needs. A computation must be exact and
reproducible. An animation must read the clock and may use randomness. A screen transition
must interpolate freely without corrupting data. Application state must respond to user events
and drive effects. Flux does not average these into one compromise; it separates them into
**four cooperating planes** — one language, one expression algebra, four sets of rules:

| Plane | Role | Clock | Rules |
|---|---|---|---|
| **ANALYSIS** | computation over data units: indicators, signals, transforms | the data unit | total, causal, deterministic, no-repaint, sandboxed |
| **CANVAS** | presentation: animated drawing, decor, effects, pointer interaction | the frame | screen, wall-time and randomness *allowed* — outside the guarantees, by design |
| **TRANSITION** | interpolates the *render* between two computed states | the frame | cosmetic by construction: it can never change a value |
| **APP** | application state and UI: Model · update · view · Sub / Cmd | events | pure, total, deterministic update; replayable message journal; capability-gated effects |

The same three programs — an analytic, a scene, an application — read the same way, each with
one small twist of the same algebra. On the CANVAS plane, **every property is a signal**: a
constant, a data stream and an animation generator like `spring(close)` are the same kind of
thing, and events (`on … ->`) spawn or tween primitives. On the APP plane, a pure, total
`update` folds a message journal into new state plus a list of inert commands — so state is
replayable by construction.

Scene **graphics and text both render on the WebGPU path** — text as an **SDF glyph atlas**, crisp
at any zoom and DPR — sidestepping HTML-DOM layout cost entirely.
Determinism here means bit-identical **compute** and a deterministic **scene**: the same
numbers and the same scene on every machine, not the same pixels across different GPUs.

And that GPU path is not flat by necessity. Here is the same kind of chart lifted into **real 3-D
depth** — each candle standing into the depth axis by its **volume**, tilted into perspective and
slowly turning, rendered live on WebGPU as you read:

[Open the interactive demo](https://flux.xmit.dev/#one-vm-many-surfaces).

```flux
plot ema(close, 20)
```

Each surface is delivered as an **island**: the page around it stays an ordinary static HTML
shell — cheap, fast, indexable — while the island carries the live, visual, interactive parts
a static page cannot. Visual richness inside an island — background, border, radius, shadow,
type — arrives as **typed style props** the host validates and applies, never a raw CSS
string, so the one injection surface a UI language usually exposes is not filtered but
structurally absent. That is what lets a stranger's island render beside yours and touch none
of the data your own logic depends on.

## One language, not a stack

Assembled the usual way, an interactive, data-rich page is a stack: a UI framework, a charting
library, a 3-D library, a state manager, and — the moment any of the code is not yours — a
sanitizer. Flux is **one language for the island's logic, in the place of that stack**, and it carries four
properties the stack cannot: every program terminates and states its bounds (**totality**); the same program
produces the same bytes on every machine, so replay and server-checked anti-cheat become possible
(**byte-identical determinism**); the memory plan is fixed at compile time (**bounded memory, zero
steady-state allocation**); and every effect is a declared, default-deny capability, so running a
stranger's island is routine, not a risk assessment (**capability-safety by construction**).

## Four pillars, one book

The documentation is organized around the owner's distinction — the ideas, the semantics, the
execution model, and the batteries — so a returning reader routes in one click.

- **The Language** — the mental model, the four planes, the seven design pillars, the
  non-goals. Start here to understand the shape of the whole thing. → [Overview](reference/language/overview.md)
- **Language Spec** — the formal semantics: lexical structure, grammar, kinds, operators,
  inference, and the plane rules, stated normatively. → [Grammar](reference/spec/grammar.md)
- **The FVM** — the execution model: the compiler pipeline, interpreter ≡ WASM (I7), the
  optimizer with translation validation, memory, concurrency, and verification. → [Overview](reference/fvm/overview.md)
- **The FDK** — the batteries: the standard prelude and the pillar APIs, all held to the same
  determinism bar as the core. → [Overview](reference/fdk/overview.md)

## Batteries included

The **FDK** (*Flux Development Kit*) ships the standard prelude and the pillar APIs —
**compute · collections · color · text · i18n · units · net · display · host-services ·
server · asset/currency** — all bounded, capability-gated, and specified to the same
determinism bar as the language core. → [FDK overview](reference/fdk/overview.md)

## What Flux deliberately won't do

A trust page that only lists strengths is a sales page. Flux is **client-side and reactive**,
and that is a boundary, not a boast: it is not a backend, not a general-purpose systems
language, and not for unbounded or SIMD-heavy computation. It is **total** — every program
provably terminates — which by definition makes it *not Turing-complete*: unbounded over time,
bounded per step, in the synchronous-dataflow lineage of Lustre and SCADE. A program that
cannot state its bound is rejected with `[ErrTotal]` at compile time rather than killed by a
timeout, and an unbounded inner loop on a render path — the one thing that limit rules out —
is a hung tab you never wanted. Determinism also forecloses SIMD, floating-point
reassociation, and true ambient randomness in the pure planes; presentation goes through
vetted primitives rather than free-form DOM. Each of these is a choice with a rationale, named
with the same confidence as the strengths. → [What Flux deliberately doesn't do](guide/14-what-flux-doesnt-do.md) · [Guarantees — what is *not* guaranteed](support/guarantees.md)

The public sharing and marketplace *rollout* follows v1; the trust model that makes it safe is v1
and is not weakened anywhere.

## Three doors

- **Learn** — read the [Guide](guide/01-what-is-flux.md) in order: it builds the mental
  model from one line to a small application, one runnable idea at a time.
- **Look up** — the [Reference](reference/language/overview.md): the normative language
  across four pillars, plus the full FDK surface and the capability catalogue.
- **Evaluate trust** — the [Guarantees](support/guarantees.md) page: what is promised, and
  the machine check that enforces each promise.

Reading paths for where you stand:

- **New to Flux** — [What is Flux](guide/01-what-is-flux.md) → [Why it is built this
  way](guide/02-why-built-this-way.md) → [Your first
  session](guide/03-your-first-session.md) → [The four
  planes](guide/08-the-four-planes.md).
- **Writing programs** — the [Cookbook](guide/13-cookbook.md), then the [FDK
  reference](reference/fdk/overview.md) for the API you need.
- **Evaluating the guarantees** — [Guarantees](support/guarantees.md), then [Compiler &
  runtime](reference/fvm/compiler-and-runtime.md) and [Kinds](reference/spec/kinds.md).

## See also

- [What is Flux](guide/01-what-is-flux.md) — start here if the language is new to you.
- [The seven design pillars](reference/language/seven-design-pillars.md) — the guarantees behind everything above.
- [Kinds](reference/spec/kinds.md) — the dimensional type system the rest leans on.
- [Guarantees](support/guarantees.md) — what is promised, and how each promise is machine-checked.
- [FDK overview](reference/fdk/overview.md) — the libraries and the capability model.
- [Glossary](support/glossary.md) — every term, precisely defined.
