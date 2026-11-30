# What is Flux

Flux is a **total, causal, deterministic language for streaming computation and typed user
interface**, compiled to WebAssembly and the GPU. It is general-purpose; financial charting and
market analytics are its **flagship domain**, not its definition. You can write a streaming
computation in one line, an animated scene in five, or a complete interactive application in
fifty; all of them are the same kind of object: a **pure dataflow graph over typed streams**,
executed by a host that guarantees — by construction, and verified by machine — that the program
terminates, never rewrites its own past, produces the same bytes on every machine, and can touch
nothing it was not explicitly granted.

This chapter gives you the shape of the whole language: the one idea underneath it, the four
planes a program is made of, what programs look like, where they run, whom they are for, and
what Flux deliberately does not do. The full identity it serves — the three pillars, the islands
model, safety by construction, and the flagship — is stated once in [The vision](00-vision.md);
this chapter assumes it and builds the *mental model*. Everything here is unpacked in later
chapters; nothing here requires prior knowledge of Flux or of trading.

## One idea: every value is a stream

A Flux value is not a number sitting in a variable. It is a **stream**: a value *as it
evolves along an ordered axis of data units* — sensor readings, log entries, game turns, or
(in the flagship domain) market bars. `close` is not "the latest price"; it is the whole
history of closing prices, one value per unit, up to now.

Everything follows from taking that seriously:

- A **constant is a degenerate stream** — the same value at every unit. `2` and `close` are
  the same kind of thing, so they combine freely.
- **Arithmetic is element-wise.** `fast - slow` subtracts two entire histories, unit by
  unit — yet the engine evaluates it incrementally, one new value per new unit.
- **There is no index and no loop.** You never write `for i`, never manage a buffer, never
  decide when to recompute. You describe *what a value is*, not *when to update it*.

```flux
fast = ema(close, 12)          // a stream: the 12-unit exponential average of a causal series
slow = ema(close, 26)          // close is that series — the price, in the charting flagship
plot fast - slow               // element-wise difference of two streams — itself a stream
```

Because streams are values, ordinary functional composition is the whole programming model:
functions from streams to streams (`def`), records of streams (`bb.upper`), streams of
records, streams driving visual properties. There is one algebra, applied everywhere.

## Describe an expression; the engine evaluates

The mental model in one sentence: **you describe a pure expression, the engine evaluates
it.** You never write the loop, the buffer, or the `await`. The compiler inlines your
definitions into a **typed incremental DAG** (directed acyclic graph) of operations, checks
it — kinds, causality, totality, plane boundaries — chooses a native kernel for each node it
recognizes, plans its memory statically, and then runs it either **per unit** (live, one
step per new data unit) or **in batch** (full-history replay). Both runs are the same
function and produce the same bytes.

This is why a Flux program has no lifecycle code. There is no "on new bar" callback, no
subscription management inside ANALYSIS code, no cache invalidation: the DAG *is* the
dependency graph, and the engine advances it. It is also why the engine can make strong
promises — a pure, typed, bounded, acyclic graph is an object you can verify, schedule,
parallelize and optimize without changing its meaning.

## Four planes, one one-way firewall

A complete application has parts with very different needs. A computation must be exact and
reproducible. An animation must read the clock and may use randomness. A screen transition
must be able to interpolate freely without corrupting data. Application state must respond
to user events and drive effects. Flux does not average these needs into one compromise; it
separates them into **four cooperating planes** — one language, one expression algebra, four
sets of rules:

| Plane | Role | Clock | Rules |
|---|---|---|---|
| **ANALYSIS** | streaming causal computation over ordered data — the numbers a decision rests on (indicators, signals, representation transforms, in charting) | the data unit — the bar, in charting | total, causal, deterministic, no-repaint, sandboxed |
| **CANVAS** | presentation: animated drawing, decor, effects, pointer interaction | the frame | screen, wall-time and randomness *allowed* — outside the guarantees, by design |
| **TRANSITION** | interpolates the *render* between two computed states | the frame | cosmetic by construction: it can never change a value |
| **APP** | application state and UI: Model · update · view · Sub / Cmd | events | pure, total, deterministic update; replayable message journal; capability-gated effects |

![The four planes](../assets/four-planes.svg)
*Figure — the four planes: computation on the left, presentation on the right, applications
below, and the one-way firewall between them.*

The planes are joined by a **firewall** with a single direction: **presentation may read
analysis; analysis never reads presentation.** A CANVAS scene may glow brighter when an
ANALYSIS value rises; an ANALYSIS expression that tries to read the mouse, the wall clock or
an unseeded random signal is rejected at compile time with `[ErrFirewall]`. The APP plane
reads series through typed subscriptions and can never write into ANALYSIS.

> **Why this rule exists.** The firewall is what lets guarantees and freedom coexist in one
> program. Your signal remains provably **no-repaint** — *a value, once produced for a step,
> never changes* — even while an animated, randomized effect dances right next to it,
> because the language makes it impossible for the effect to feed back into the signal. Every
> value that matters lives on the disciplined side of the wall; everything decorative lives
> on the free side.

Chapter [The four planes](04-the-four-planes.md) covers each plane in depth.

## What a program looks like — three tastes

### An analytic, in one line

```flux
plot rsi(close, input(14))     // rsi : osc(0,100) → own pane, 0–100 scale, guides 30/70
```

That single line is a complete, shippable program. Everything else is **inferred from the
kind** of the expression — the dimensional type that says what the value *is physically*,
not merely how wide it is:

- `close` has kind `price`; `rsi` maps any scalar quantity to `osc(0,100)` — a bounded,
  dimensionless oscillator.
- An `osc(0,100)` shares no scale with price, so it materializes in its **own pane** rather
  than on the price chart — with a **fixed 0–100 scale**.
- The conventional **guide lines at 30 and 70** come from the operation's metadata and are
  drawn automatically.
- `input(14)` declares a **parameter**: the editor derives a control for it, the tuned value
  lives with the chart instance (the source keeps the default), and adjusting it re-runs the
  graph without recompiling.
- The series is registered — name, render style, semantic class, even its accessibility
  description — all derived from the kind.

Nothing about placement, scale, reference lines or parameter plumbing is written anywhere,
and none of it needs to be. When you *do* want control, every one of these defaults is
overridable in place — see [Getting started](03-getting-started.md).

### A scene that moves

```flux
circle { at:(spring(close)); glow: 16; trail: 24 }         // a mark easing toward a target signal (the price, in charting)
on every(1 bars) -> spawn ring { at:(close); r: 6->24; life: 200 bars }
```

This is the CANVAS plane, and what it produces is a **scene** — a typed UI *island* the host
paints on the GPU (WebGPU; the 3-D scene surface is held open), safe to run even when its
author is a stranger. A chart overlay is one scene; a dashboard, a data-visualisation, a 3-D
view or a small game are others. Its axiom: **every property is a signal.** A constant, a data
stream, and an animation generator like `spring(close)` — a signal that continuously eases
toward its target — are the same kind of thing and combine with the same algebra. There is no
separate animation API to learn: you wire signals into properties, and events (`on … ->`) spawn
or tween primitives. The scene compiles once into a retained structure; the host routes each
signal to the cheapest execution path (cached, per-unit, or compositor-driven), and its visual
surface arrives as typed **style props**, never a CSS string — **zero JavaScript per frame** for
the parts that move the most.

### An application

```flux
variant Msg { Inc | Reset }
app counter {
  init(p) = { n: 0 }
  update(m, msg) = match msg {
    Inc   -> { model: m with { n: m.n + 1 }, cmds: [] }
    Reset -> { model: m with { n: 0 }, cmds: [] }
  }
  view(m) = panel(slot: right.panel) { text("count {m.n}") ; button("+1", Inc) }
  subs(m) = []
}
```

This is the APP plane: **The Elm Architecture** (TEA), hardened. A `Model` (bounded, typed
state), a pure and total `update` that folds messages into new state plus a list of
**commands** — inert effect descriptions the host may execute — a pure `view` that returns a
tree of vetted UI primitives, and declarative subscriptions (`subs`) through which the
ambient world (time, data, user gestures) enters as messages. Because `update` is a pure
fold over a message journal, application state is replayable by construction: the journal is
the single source of truth. This app requests no capabilities, so the host will let it do
nothing beyond drawing its view and receiving its own messages.

## One arrow, four readings

You have now seen the arrow `->` three times, meaning three different things — an event's
action, an arm of a `match`, and (in the next chapter) a lambda. That is deliberate, and it is
the one piece of syntax worth learning up front, because Flux has **exactly one arrow token**
and it carries four readings, each selected by its context:

![The four readings of the arrow](../assets/arrow-four-readings.svg)
*Figure — one token; the head keyword, or the kind the position expects, decides the reading.*

| Reading | Example | What selects it |
|---|---|---|
| lambda | `vec.map(v, (x) -> x * 1.1)` | the position **expects a function** |
| event → action | `on click -> burst(40) ring { }` | the head keyword `on` |
| tween pair | `tween r 6 -> 24 over 300ms` | no function is expected — the arrow pairs two values |
| match arm | `match m.phase { ask -> … }` | the head keyword `match` |

The parser never has to guess: a keyword head claims the arrow, and everywhere else the kind of
the position decides.

> **Functions are values** *(amended 2026-07-30)*. A lambda is no longer confined to the call
> site that expects it: you can **bind** a function to a name (`up = (a, b) -> …`), pass it
> around, **compose** it (`fn.compose`, `fn.pipe`), pick one with an `if`, and group several in
> a **config record** (`cfg = {cmp: order.asc, tol: 2}`) whose function fields project as
> `cfg.cmp`. The discipline stays fully static — every call site resolves its function at
> compile time, so determinism and the byte-identical replay guarantee are untouched. Data
> positions (vector elements, message payloads…) still refuse functions, with a named error. The reward is that you never carry a table of arrow-like symbols in your
head — there is one, and you read it from its context.

## Where programs run

A Flux program has two execution vehicles and one meaning. While you edit, an **interpreter**
evaluates the DAG directly — instant feedback, per-node values the debugger can read, live
preview on every keystroke. When a program runs for real — or ships to someone else — it is
compiled to a **WebAssembly module** and executed in a sandbox. The two are not "close": they
are **bit-identical**. Invariant **I7** requires the interpreter and the compiled module to
produce exactly the same bytes on the same inputs, and the toolchain *verifies* this at every
compilation by running both and asserting equality — a divergence blocks the artifact from
shipping. The same discipline extends across machines: floating-point evaluation is scalar
and unreassociated, and every routine with room for platform variance (transcendental math,
decimal arithmetic, Unicode, calendars, random generation, the representation of missing
values) is pinned to one shared implementation. What you saw in the editor is what runs,
everywhere, to the last bit. The machinery is specified in
[Compiler and runtime](../internals/compiler-and-runtime.md).

## The language of a platform: two trust tiers

Flux is not an embedded extension niche; it is the language the platform itself is written
in, and the language its users extend it in. Both audiences share **one language and one
sandbox**, distinguished only by **trust — the capabilities granted, never the code**:

- **Tier A — first-party.** The platform's own interface, including its most demanding tools,
  is written in Flux — and so is this documentation: the live charts, playgrounds and computed
  heroes on these pages are built to be Flux **islands** rendered by the real engine, running on
  the page rather than pictured in a screenshot; where a surface is not yet live, the page says
  so. First-party source stays private and ships as compiled WASM, and the strongest possible
  statement that the language is sufficient for real applications is the site making it. See
  [The vision](00-vision.md#dogfood--this-site-is-the-proof).
- **Tier B — authors and users.** Anyone can write indicators, representations, drawing
  tools and applications. A shared or purchased artifact arrives as **WASM only, never
  source**: the author's work is protected, and the consumer runs an untrusted binary
  safely — because scripts are total (they cannot run away), sandboxed (the language has no
  I/O primitives to abuse), and **default-deny**: every effect requires a capability, and an
  artifact carries an inspectable, transitively aggregated manifest of everything it may
  ask for, visible before installation.

**Post-v1.** The public sharing and marketplace *rollout* is deferred; the trust model that
makes it safe is v1 and is not weakened anywhere.

## What Flux deliberately does not do (v1)

Honest limits are part of the design. Each of these is a choice with a rationale, not a gap.
They come in two kinds: limits of the **language** — true whatever you build with it — and
limits of the **flagship domain** — scope choices for charting, not a ceiling of the language.

### Language non-goals

- **No free-running loops.** Flux is total, not Turing-general — by choice. Windows, folds and
  loops exist, but every bound is a compile-time constant under a cap. A program that cannot
  state its bound is rejected with `[ErrTotal]` at compile time rather than killed by a timeout
  at runtime. (**Open decision.** An opt-in `unsafe` escape for an unbounded loop is discussed
  in the design and discouraged by default; nothing in the catalogue needs it.) See [Design
  pillars](02-design-pillars.md).
- **No direct I/O from scripts.** The language has no fetch, no DOM, no eval, no file handles.
  Effects are **host-mediated**: a script emits inert command data under declared capabilities,
  and the host executes it. This is what makes running untrusted code a routine act rather than
  a risk assessment.
- **No free CSS or HTML string.** A UI language that lets a script hand the host a raw style or
  markup string exposes the one real injection surface — a smuggled script, an off-origin URL, a
  tracking pixel — and no sanitizer closes it for good. Flux has no such literal: no constructor
  produces one, and the lexer carries none. Visual richness — background, border, shadow,
  typography — arrives as typed **style props** the host validates and applies. The surface is
  not filtered; it is structurally absent. See [The vision](00-vision.md#safety-by-construction).
- **No automatic code migration.** Flux does not ship a converter from other script ecosystems.
  Its semantics deliberately exclude patterns some ecosystems permit (retroactive history edits,
  unbounded loops, ambient I/O), so a faithful automatic translation is impossible for a whole
  class of programs; the documentation instead teaches the equivalent Flux patterns directly.

### Flagship-domain non-goals

- **Bar-centric time grain.** The ANALYSIS clock advances on closed data units — the bar, in
  charting. Tick-level and order-flow granularity are a **named post-v1 extension**, not an
  implicit promise.
- **External non-price data stays out of ANALYSIS.** Network-fed data enters the APP plane
  through typed subscriptions; it cannot silently become an indicator. **Reserved.** The
  `metric` kind names the seam through which a causal external data stream could later enter
  ANALYSIS, deliberately held open and inert in v1.
- **No market-wide scan, no portfolio management.** Cross-series work over a handful of named
  instruments is first-class; scanning the whole market, and managing many simultaneous
  positions, are not v1 concerns. (A **bounded** screener — a total function mapped over a
  fixed-capacity universe, with a keyed top-K — is a sealed **Post-v1.** pillar; it is a bounded
  map-reduce, never an unbounded scan.)
- **Post-v1.** Strategy backtesting harnesses, remote alert delivery, and multi-device sync are
  designed but deferred; local alerts (`alert`) are v1.

## How to read this documentation

The book (this section) builds the mental model in order:

1. **What is Flux** — this chapter.
2. [Design pillars](02-design-pillars.md) — the seven guarantees, why each exists, and what
   each buys you.
3. [Getting started](03-getting-started.md) — a guided first session, from one line to a
   small application.
4. [The four planes](04-the-four-planes.md) — ANALYSIS, CANVAS, TRANSITION and APP in depth,
   including the firewall and live values.

Around the book:

- **[Reference](../reference/grammar.md)** — the normative language: [lexical
  structure](../reference/lexical-structure.md), [grammar](../reference/grammar.md),
  [kinds](../reference/kinds.md), [operators](../reference/operators.md),
  [inference](../reference/inference.md), [time and state](../reference/time-and-state.md),
  [canvas](../reference/canvas.md), [transitions](../reference/transitions.md), [the APP
  plane](../reference/app-plane.md).
- **[FDK](../fdk/index.md)** — the Flux Development Kit: the stdlib prelude and the pillar
  APIs (compute, collections, color, text, i18n, units, net, display, host services, server,
  asset/currency) plus the capability catalogue.
- **[Internals](../internals/compiler-and-runtime.md)** — how the guarantees are
  implemented: compiler and runtime, memory model, optimizer, concurrency, packages, host
  integration.
- **[Guides](../guides/cookbook.md)** — the [cookbook](../guides/cookbook.md), the
  [guarantees page](../guides/guarantees.md), the [editor](../guides/editor.md), the
  [FAQ](../guides/faq.md) and the [glossary](../guides/glossary.md).

If you read only one more page, read [Design pillars](02-design-pillars.md): every design
decision in the language traces back to one of the seven.

## See also

- [The vision](00-vision.md) — the identity this chapter assumes: the three pillars, islands, the flagship.
- [Design pillars](02-design-pillars.md) — the seven guarantees behind everything above.
- [Getting started](03-getting-started.md) — write your first program in the next ten minutes.
- [The four planes](04-the-four-planes.md) — the plane model and the firewall, in depth.
- [Guarantees](../guides/guarantees.md) — what is promised and how each promise is machine-verified.
- [FDK index](../fdk/index.md) — the author-facing API surface and the capability model.
