# Getting started

This chapter is a guided first session. It starts with the shortest program that does something
real and grows it — parameters, styling, composition, bounded data, state, more than one clock, a
moving scene, an interactive island, a small application — explaining what the language did for you
at each step and, just as importantly, what it refused to do.

The computational examples are drawn from the flagship domain, financial charting, because the
streaming-analysis plane is what the engine runs live today; the data and application examples are
domain-neutral. Both are the same object — a pure dataflow graph over typed streams — so a program
reads the same whatever it computes. **Everything here is a complete program**, and every
analysis-plane sample runs in the editor as you read it. For what the language *is* — the three
pillars, the islands model, the honest frontier — see [The vision](00-vision.md); this page turns
that identity into code.

## One line

```flux
plot rsi(close, input(14))
```

That is a complete, publishable program: streaming causal computation over an ordered stream, then
presented. Nothing was configured, and yet:

![What one line produces](../assets/first-indicator.svg)
*Figure — one source line; the kind decides the rest.*

- `close` is a `price` — one value per **data unit** (the bar, in charting), the whole history up
  to now. `rsi` is a bounded oscillator family, so the expression has kind `osc(0,100)`.
- Because the kind is a **bounded oscillator**, it cannot share the price axis — it gets its
  **own pane**, with a **fixed 0–100 scale** and a midline. Because the operation is
  specifically `rsi`, its conventional **30/70 guides** are drawn too.
- Because you wrote `input(14)`, a **parameter control** appears, typed and ranged.
- Because the program is causal and total by construction, it is also **replayable**,
  **bounded**, and **byte-identical** on every engine — which the guarantees panel will tell
  you without being asked.

Delete `input(…)` and write `plot rsi(close, 14)`: same computation, no control. The `input`
wrapper is how a value becomes a knob.

> **What just happened.** You did not choose a pane, a scale, a colour or a reference line. The
> kind of the expression carried all of it. This is the single biggest ergonomic consequence of a
> dimensional type system, and it holds for everything you write next.

## Parameters and styling

`input` accepts a default, an optional range, and optional metadata:

```flux
len  = input(14, 2..200, title: "Length")
src  = input(close, title: "Source")
show = input(true, title: "Show band")

plot rsi(src, len)
```

The kind of the default decides the widget: a number gives a numeric field (a range makes it a
slider), `close` gives a source picker, `true` gives a checkbox, a list of strings gives an
enumeration.

Presentation defaults are inferred, but intent always wins:

```flux
m = macd(close)
plot m.hist { style: histogram, color: if m.hist > 0 then up else down }
plot m.macd, m.signal
plot ema(close, 200) { overlay }        // it is already a price — this is explicit
plot rsi(close, 14) { guides: [20, 80] } // your own reference lines, kind-checked
```

The `style` values are a closed set (`histogram`, `columns`, `stepline`, `area`, `circles`,
`cross`); a line is the default a `level` or a `price` infers. Forcing a `level` onto the chart
with `{ overlay }` gives it its **own secondary axis** — the compiler knows a shared price
scale would flatten it to nothing.

## Composition

`def` defines a pure function from streams to streams. It is inlined into the graph, so there
is no call cost to think about:

```flux
def zscore(x, n = 20) = (x - sma(x, n)) / stdev(x, n)

plot zscore(close)          // (price − price) ÷ level = level ÷ level → ratio
plot zscore(hlc3, 50)       // the same def on another price source — the kinds follow the argument
```

A z-score reads as cleanly over any ordered numeric stream as over a price; nothing in the
definition mentions a market. Any function can also be written as a **method-style chain** — the
receiver becomes the first argument — which is how most people end up writing analytics:

```flux
smoothRsi = close.ema(20).rsi(14)     // ≡ rsi(ema(close, 20), 14)
```

The payoff is not brevity. After you type `close.`, the editor offers **only the functions
whose first parameter accepts a `price`** — the type system becomes a discovery mechanism.

Several kernels return a record, and you project the field you want:

```flux
bb = bollinger(close, 20, 2)
plot bb.upper, bb.middle, bb.lower
fill bb.upper..bb.lower      // a band: both operands are `price`, so the fill is well-formed
```

`fill bb.upper..rsi(close,14)` would be `✗ [ErrDim]` — you cannot shade the region between a
price and a dimensionless oscillator, and the language says so rather than drawing nonsense.

## Bounded data

Streams are the spine, but not everything is a stream. When you need to hold a *set* of things —
per-key state, a de-duplicated collection, a small hierarchy — Flux gives you five value-semantic
containers with a **declared capacity**: `Vec`, `Deque`, `Map`, `Set`, `Tree`. They are ordinary
values, so they compose with everything above, and none of them is chart-shaped:

```flux
tags   = Vec.of(["red", "green", "green", "blue", "red", "green"])
counts = vec.fold(tags, Map.empty(16), (m, k) -> m.insert(k, m.getOr(k, 0) + 1))
```

`counts` is a frequency table, ordered by key and bounded to sixteen entries — no hash seed to
pin, no unbounded growth to cap. The capacity is a compile-time const, which is exactly what keeps
the memory account provable before the program runs.

**Post-v1.** `Vec` is in the v1 core; `Map`, `Set`, `Deque` and `Tree` are the collections
package, sealed and sequenced right after the language core. See
[collections](../fdk/collections.md) for the five kinds and the one vocabulary they share.

## Signals, marks and alerts

A comparison produces a `signal`, and a `signal` is presented as marks — never as a line:

```flux
cross = close cross_up ema(close, 50)

mark cross "crossed at {fmt.price(close)}"
alert cross "EMA-50 crossed up"
```

Strings interpolate, so a label or an alert message can carry live values. `cross_up` is an
infix operator: it is true on the step where the left side rises through the right side, and
its definition — like everything else here — reads only closed data.

## State

You never write a loop over the stream. When a value depends on its own past, you write a `scan`:
a seed, and a step that receives the previous state.

```flux
// a running maximum since the start
def runMax(x) = scan(x, (prev) -> math.max(prev, x))

// a trailing stop that only ever ratchets upward while long
def trail(mult) =
  let stop = close - mult * atr(14) in
  scan(stop, (prev) -> math.max(prev, stop))

plot trail(3)               // price − lit × level = price → it overlays
```

The step function sees `prev` — the state one step back — and the current unit's values. That is
the whole model: state advances one step per data unit (per bar, in charting), through a unit
delay, which is precisely why a value once emitted can never be rewritten.

Composite state is a record, and a state machine is a variant plus a `match`:

```flux
variant Trend { Up | Down }

def step(p, n) = match p.dir {
  Up   -> if close < p.ref - atr(n) then { dir: Trend.Down, ref: close } else p
  Down -> if close > p.ref + atr(n) then { dir: Trend.Up,   ref: close } else p
}

def flip(n) = scan({ dir: Trend.Up, ref: close }, (p) -> step(p, n))
```

`match` is the eliminator of a variant, and it must cover **every** constructor — an uncovered
case is `[ErrTotalMatch]`, a compile error, not a runtime surprise.

## More than one clock

The step axis of a series is itself a value, of kind `clock`. `@` reads an expression on another
clock, and it reads only **closed** units of it:

```flux
plot ema(close, 20) @ tf("1h")                 // hourly EMA, shown on whatever chart you are on
color bars: if close > ema(close, 50) @ tf("1d") then up else down
```

That second line is the confluence idiom: a fine-grained stream coloured by a coarser one — a fast
chart by a slow trend, in charting. It is not a special feature — it is the ordinary resample, and
it is causal, so what a unit showed yesterday it still shows today.

In charting, even price-driven step axes are clocks (`renko(box)`, `pnf(box, rev)`, `range(r)`),
which is why alternative chart representations are not a separate subsystem: they are a different
clock.

## A scene that moves

Presentation lives on its own plane, where every property is a **signal** — a constant, a data
value and an animation are the same kind of thing, so there is no animation API to learn. The
value it paints is a **scene**, and a scene is not chart-shaped: it is a chart, *or* a dashboard, a
data-visualisation, a 3-D view, a game — the chart is one of five. The host does the painting on
the GPU (WebGPU, in 2-D and 3-D alike), so a scene is safe to run even when its author is a stranger,
and its coordinate space is generic — data space, with price and bar-index the flagship case:

```flux
circle {
  at:    (bar.i, spring(close)),   // the position eases toward the data
  r:     6,
  glow:  16,
  trail: 24
}

on close cross_up highest(close, 250)[1] -> burst(40) ring { at: (close), r: 6 -> 24, life: 2s }
```

The scene may read analysis values. Analysis may **not** read the scene — that one-way rule is
what keeps the moving parts from ever touching the numbers. Try it and you get
`[ErrFirewall]`, with an explanation.

## A small interactive island

Nothing so far has needed a chart in the sense of a price series, and presentation in Flux is not
chart-shaped — it is **island-shaped**. An island is a Flux `<div>`: rendered by the real engine
inside an ordinary HTML page, painted by the host, and safe to run even when its author is a
stranger. A chart is one kind of island; a dashboard, a data-visualisation and a small application
are others. Here is one that is not a chart at all — a self-contained feedback panel:

```flux
variant Msg { Up | Down | Reset }

app feedback {
  capabilities: [ ]

  init(p)        = { up: 0, down: 0 }
  update(m, msg) = match msg {
                     Up    -> { model: m with { up:   m.up + 1 },   cmds: [] }
                     Down  -> { model: m with { down: m.down + 1 }, cmds: [] }
                     Reset -> { model: m with { up: 0, down: 0 },   cmds: [] }
                   }
  view(m)        = col {
                     text("up {m.up} · down {m.down}")
                     row {
                       button("up", Up)
                       button("down", Down)
                       button("reset", Reset)
                     }
                   }
  subs(m)        = []
}
```

It is an `app` block — the same plane as the counter below — but the point here is *where* it
lives: dropped into the page as a `<div>`, it carries its own state and paints its own view, with
no markup string anywhere. Every visual property is a **typed value**
the host validates, never a CSS string the script hands over, so the island touches nothing outside
its own box — which is what lets an untrusted one render beside your own.

This is not a hypothesis. **This documentation, and the editor it describes below, are built as
Flux islands rendered by the real engine** — a running program beside its own prose, the most
credible statement the language can make about its reach. Where a surface is not yet live, the page
says so; the honest form of a demo is one that runs. For the islands model — the static shell and
the live `<div>` — see [The vision](00-vision.md); for the surface a scene paints on,
[display](../fdk/display.md).

## A small application

The island above was already an application: the fourth plane, adding state that persists
**between events** and deciding *what is displayed* — a model, a pure update, a pure view, and
declarative subscriptions. Effects are inert data the host executes; capabilities are default-deny.
Here is the recipe named on the smallest possible example.

**Post-v1.** The APP plane is sealed in design and strictly additive to the frozen core; its
rollout follows the v1 language. What follows is normative for what an application *is*.

```flux
variant Msg { Tick | Reset }

app counter {
  capabilities: [ ]

  init(p)          = { n: 0 }
  update(m, msg)   = match msg {
                       Tick  -> { model: m with { n: m.n + 1 }, cmds: [] }
                       Reset -> { model: m with { n: 0 },       cmds: [] }
                     }
  view(m)          = row {
                       text("count: {m.n}")
                       button("reset", Reset)
                     }
  subs(m)          = [ OnTick(1000, Tick) ]
}
```

`OnTick(1000, Tick)` reads as "every second, apply the `Tick` constructor". A subscription
carries the **constructor** the host will wrap its payload in — that is how an event knows which
arm of `update` it belongs to, without any function value ever entering the language.

`update` is pure and total: it cannot read the clock, cannot reach the network, and must
handle every message. Everything ambient — time, randomness, data, input — arrives *as a
message*, which is exactly why an application can be replayed message by message and why its
tests are goldens over pure functions.

## What the editor is doing while you type

Kind-filtered completion after `.`, a hover card with the signature and a live sparkline of the
expression on the current data, diagnostics with quick-fixes, a preview that re-evaluates the
**typable part** of your program on every keystroke (a half-typed name blanks one value, never
the screen), and a dataflow view that answers "why is this signal true here?". The editor is
itself a Flux island, so as you read this you are watching the language run its own tooling. See
[the editor](../guides/editor.md).

## See also

- [The vision](00-vision.md) — the identity this session turns into code: pillars, islands, frontier.
- [The four planes](04-the-four-planes.md) — the firewall in depth, and what `live()` is for.
- [Kinds](../reference/kinds.md) — the type system that produced every default above.
- [Time and state](../reference/time-and-state.md) — delays, windows, `scan`, clocks, warm-up.
- [App plane](../reference/app-plane.md) — the island and application recipe, in full.
- [Cookbook](../guides/cookbook.md) — working recipes across every plane.
