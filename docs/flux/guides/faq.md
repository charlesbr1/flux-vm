# FAQ

Most questions about a total, causal language turn out to be **already answered by the model** —
the guarantee is in the design, but it is not visible at first glance. This page makes those
answers explicit, and points at the section that is normative for each. The middle stretch is the
opposite: things Flux deliberately does **not** do, and what it offers instead.

One question comes first, because the whole design is an answer to it.

## Can I trust a program someone else wrote?

That is the question the whole design answers — which is why it leads this page rather than closing
it. A stranger's program runs in the same sandbox as ours, with **only** the capabilities its
manifest declared and you granted; that manifest travels with the binary, is inspectable before you
install it, and aggregates transitively so a dependency cannot hide its appetite. Whatever it draws
— a chart overlay, a dashboard, an animated island — it **cannot touch the numbers your decision
rests on**, because the firewall makes that a property, not a review. And its visual surface is
typed style props, not a CSS string, so there is no markup to sanitize.

→ [Guarantees](guarantees.md) · [The four planes](../book/04-the-four-planes.md)

## "How does Flux handle…?"

### Multiple timeframes

`@` is a causal resample: `ema(close, 20) @ tf("1h")` reads the **last closed** hourly unit.
`clock` is a first-class kind — composable, storable, passable through an `input` — and `@` is its
eliminator. One clock per series in v1, which is what keeps the dangerous mixtures out; and the
*confluence* idiom (`close > ema(close, 50) @ "1d"`) is the goal, not an error to forbid.

→ [Time and state](../reference/time-and-state.md)

### Values within the forming unit

`live(e)` reads the unit in formation (the forming bar, in charting), per frame, and it flows
**only** to display sinks. Feeding
it into a decision — an alert, an assertion, a calculation — is `[ErrFirewall]`. That wall *is*
no-repaint: you may look at a provisional value, and you may not act on it as if it were final.

→ [The four planes](../book/04-the-four-planes.md#live--the-one-exception-and-why-it-is-safe)

### Types

`rsi` really does have kind `osc(0,100)`. `price` and `osc` really are incompatible at compile
time. Bounds really do propagate (`rsi − 50 → osc(-50,50)`). And there is **no solver** — the
lattice is finite by family, so the laws are checked by enumeration rather than proved by
machinery.

→ [Kinds](../reference/kinds.md)

### Bit-for-bit determinism

Yes — across the interpreter, the compiled module, and the server, on ARM and on x86. Scalar
`f64`, no SIMD in the deterministic domain, no floating-point reassociation, a pinned reduction
order, and one pinned routine for every operation where two implementations could disagree
(transcendentals, decimals, Unicode, the calendar, randomness, sorting with absent values, and the
bit pattern of `na` itself).

→ [Compiler and runtime](../internals/compiler-and-runtime.md#determinism-the-pinned-routine-discipline)

### Persistent state, reducers, state machines

`scan(seed, (prev) -> …)` advances state one step per data unit (per bar, in charting). Composite state is a record; a state
machine is a `variant` plus a `match` (exhaustive, or it does not compile); bounded iteration is
`loop(max, …)`.

→ [Time and state](../reference/time-and-state.md)

### External data (funding, open interest, macro)

It enters the **APP plane** through typed subscriptions — never analysis directly, because the
firewall forbids an application from writing an indicator. To *become* an indicator, a stream must
be folded into closed bars and handed over through the `data:source` seam, which the host ingests
**append-only**: a closed bar is never revised, so no-repaint survives.

**Reserved.** The v1 limit is named rather than hidden: an indicator **driven by** a non-price
series is not expressible until the `metric` kind is armed. That seam is designed, and inert.

→ [net](../fdk/net.md#the-seam-into-analysis) · [compute](../fdk/compute.md#reserved-seams)

### Effects and "worlds"

There is no effect annotation, because there are **planes**. ANALYSIS / CANVAS / TRANSITION / APP,
with a one-way firewall checked statically. And you never declare which plane you are on — it is
inferred from what you write.

→ [The four planes](../book/04-the-four-planes.md)

### A dashboard, a 3-D view, an interactive island

The same language, not a second one. A **scene** is one word for a chart, a dashboard, a
data-visualisation, a 3-D view or a game — a value of kind `ui`, a pure function of the model,
painted by the host on the **GPU** (WebGPU, in 2-D and 3-D alike), the parts that move the most
costing **zero JavaScript per frame**. You place it
in an ordinary web page as an **island**: a `<div>` the engine paints, inside a static HTML shell
that keeps the page indexable. The chart is the island shape that ships today; a dashboard, a
`viz` plot and a 3-D scene are the same mechanism at other coordinate spaces.

**Reserved.** The 3-D/WebGPU scene surface is held open in v1, and the typed style vocabulary that
closes the gap with hand-written CSS lands prop by prop.

→ [display](../fdk/display.md) · [The vision](../book/00-vision.md#the-islands-model)

### Do I still need a UI framework?

No — and that is a design goal, not a boast. A conventional interactive page is assembled from a UI
framework, a charting library, a 3-D library, a state manager and — the moment any code is a
stranger's — a sanitizer. Flux is **one language** in the place of that assembly: the view tree, the
scene, the transitions and the application loop are the same expression algebra under one set of
guarantees. There is nothing to wire together, no glue to keep in sync between five libraries, no
version skew among them. What you give up is reaching for an arbitrary third-party package
mid-view; what you gain is an island that is a single artifact you can reason about — and styling
that arrives as typed props, so nothing needs sanitizing.

→ [The vision — the moat](../book/00-vision.md#the-moat--what-a-stack-does-not-give-you)

### Is this documentation built in Flux?

That is the intent, and the honest answer names where it is not yet. The design calls for this
documentation and the site around it to be **live Flux islands** rendered by the real engine — a
running example beside its own code, a hero that computes rather than depicts — because the most
credible thing a language can say about its reach is the reader watching it run on the page. Where
an example is not yet live, the page says so; a demo that does not run is not the honest form of a
demo, and the **Post-v1.** and **Reserved.** labels mark exactly what is design versus engine.

→ [The vision — dogfood](../book/00-vision.md#dogfood--this-site-is-the-proof)

### Tooling: why is this signal true here?

Global common-subexpression elimination, a dataflow view with a causal cone, an optimization
report, a performance budget, reversible time along the ordinal axis — step, scrub and jump, in
both directions, because replay is exact — and `assert` with goldens. The debugger's question is
not "what is the value" but "why", and the graph can answer it.

→ [The editor](editor.md)

## "Why does Flux *not*…?"

### …tag the timeframe in the type (`series<H1, price>`)?

The safety that would buy — a visible timeframe, an explicit conversion — is **already provided**
by `@` plus the one-clock-per-series rule. And the tag would *reopen the lattice* with a new axis,
and break the confluence idiom: `close > ema(close,50) @ "1d"` is the thing people actually want,
not a mistake to prevent. Time is first-class here through the `clock` **kind** and the `@`
operator — not through a type parameter.

### …support tick-by-tick and order-flow scripting?

**Post-v1.** Bar-centric in v1, and said out loud: the whole live infrastructure is bar-streaming,
and `live()` operates on the forming *bar*, not on ticks. Sub-bar granularity is a **named
extension** — a scope boundary drawn on purpose, with a mechanism already behind it, not an
oversight.

### …prove relational invariants (`high ≥ low`)?

That needs a solver, and Flux explicitly has none. Kind bounds are **presentation claims**, not
runtime invariants (only `clamp` makes a bound real). Refusing the solver is what keeps the type
system decidable, fast, and honest about what it checks — which is precisely the trap that the
people asking for invariants are usually trying to avoid.

### …add sign refinements (`price ≥ 0`)?

A new axis with a weak payoff, contradicting "bounds are claims" — and wrong on the data anyway: a
signed `volume` is *wanted* (that is how a cumulative volume indicator works), and a signed
volatility level is meaningful. Not retained.

### …ship an automatic converter from another scripting ecosystem?

Because a faithful one is impossible. Flux deliberately excludes what those ecosystems permit —
retroactive history edits, unbounded loops, ambient I/O — so a whole class of programs has **no**
faithful translation, and a converter that silently produced *something* would be worse than none.
The documentation teaches the equivalent patterns directly, by hand, which is the honest version
of the same help.

### …offer a market-wide screener or portfolio management?

Cross-series work over a handful of named instruments is first-class. Scanning the entire market,
and managing many simultaneous positions, are not v1 concerns.

**Post-v1.** A **bounded** screener — a total function mapped over a fixed-capacity universe, with
a keyed top-K — is a sealed pillar of its own: a bounded map-reduce, never an unbounded scan.

### …let me write an unbounded loop?

**Totality forbids it**, on purpose. Every window, every `loop`, every collection carries a
constant bound checked at compile time; a program that cannot state its bound does not compile
(`[ErrTotal]`). The payoff is that there is no runaway to time out, and no per-step cost that is
unknown before it runs — which is also what makes replay, and server-checkable results, possible.
Some algorithms have to be re-expressed with a declared cap; that is the price, paid deliberately.

→ [Guarantees — totality](guarantees.md#totality)

### …give a program ambient I/O — a file read, a fetch, a clock — when it asks?

There is none to give. The language has **no ambient authority**: no free file read, no network
call, no wall clock, no randomness a program can reach on its own. Every effect is a **declared
capability**, default-deny, carried in an inspectable manifest and executed by the host, never by
the program. A program that wants the network emits a *request*; if the manifest did not declare it
and you did not grant it, that is a compile error (`[ErrCapDenied]`), not a runtime surprise. This
is what turns running a stranger's program into a routine act rather than a risk assessment.

→ [Guarantees — capability security](guarantees.md#capability-security)

### …take a raw CSS or HTML string?

No — and this is the one place the language is *smaller* on purpose. A free CSS or HTML string is
the single real injection surface a UI language exposes: it can smuggle a script, an off-origin URL
or a tracking pixel past any reviewer. In Flux that surface is not filtered, it is **structurally
absent** — no constructor produces a raw style string and the lexer carries none. Visual richness —
background, border, radius, shadow, gradient, typography — arrives as **typed style props** the host
validates and applies. A closed, typed vocabulary has nothing to filter, which is why a stranger's
island can render beside yours and touch nothing that matters.

→ [display — typed style props](../fdk/display.md#typed-style-props-not-a-style-string) · [The vision — safety by construction](../book/00-vision.md#safety-by-construction)

## The questions people ask second

### Is it fast?

The speed comes from **algorithms and native kernels**, not from the execution language. A bare
`rsi(close, 14)` has nothing to optimize — it *is* the native kernel. What the design buys you is
that the *complicated* case does not cost what it looks like: shared sub-expressions are computed
once, dead code is never computed, element-wise chains fuse into one pass, and the parts of a
scene that move the most cost **zero JavaScript per frame**.

### What happens when I make a mistake?

You get a sentence, not a stack trace: what you did, what the kinds were, what it would have meant,
and a quick-fix. A refused repaint is *explained* — "this would make a past value change once the
bar closes" — because the refusal is the feature.

### What is genuinely hard about Flux?

Two things, honestly. **Totality is a real constraint** — you cannot write an unbounded loop, and
some algorithms have to be re-expressed with a declared cap. And the **asynchronous chain in the
APP plane is verbose** — every step is a message, because every step must be in the journal for
replay to work. Both are prices, and both are paid on purpose.

## See also

- [The vision](../book/00-vision.md) — the three pillars, the islands model, and the moat.
- [Guarantees](guarantees.md) — each promise, and its machine check.
- [What is Flux](../book/01-what-is-flux.md) — the mental model, and the non-goals.
- [Kinds](../reference/kinds.md) — the type system behind half the answers above.
- [The four planes](../book/04-the-four-planes.md) — the firewall behind the other half.
- [Glossary](glossary.md) — every term used here, defined.
