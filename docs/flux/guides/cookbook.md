# Cookbook

Working recipes, ordered from the first line you will write to the last. Every one is complete —
paste it and it runs.

The recipes are written on the flagship — a live chart — because that is what the engine runs
today. Each *shape*, though, is general: a causal kernel over an ordered stream, a boolean that
drives an output, a reducer that carries state. Where a section reads the same off the chart, an
*off the chart* line says so. The last recipes leave the chart entirely — a standalone scene, an
application, a typed style surface — because a scene is a chart **or** a dashboard, a data-viz, a
3-D view or a game, and an island is any of them dropped into an ordinary web page.

A convention used throughout: a line marked `// ✗` is a **rejected** example. It is there because
knowing what the language refuses, and why, teaches more than another thing that works.

## Streaming computation

*Off the chart: every recipe below is a causal kernel over an ordered stream. On the chart the
stream is a price series and the result is an indicator; the same kernels run over any series a
step at a time — a sensor trace, a request log, a game's turns — and infer their presentation the
same way.*

### An indicator, and everything it infers

```flux
plot rsi(close, input(14))
```

Own pane, fixed 0–100 scale, midline, 30/70 guides, a parameter control. All from the kind.

### A band, and a fill

```flux
bb = bollinger(close, 20, 2)
plot bb.upper, bb.middle, bb.lower
fill bb.upper..bb.lower

// ✗ fill bb.upper..rsi(close, 14)   — [ErrDim]: a price and an oscillator do not bound a region
```

### A histogram with a sign-driven colour

```flux
m = macd(close)
plot m.hist { style: histogram, color: if m.hist > 0 then up else down }
plot m.macd, m.signal
```

### Your own function

```flux
def zscore(x, n = 20) = (x - sma(x, n)) / stdev(x, n)

plot zscore(close)            // (price − price) ÷ level → ratio
```

### A ribbon

```flux
repeat 8 as i {
  plot ema(close, 10 + i * 10) { color: mix(down, up, i / 7) }
}
```

### A divergence

```flux
def bearDiv(n) =
  let ph  = pivot_high(close, n, n) in           // (source, left, right) — confirms n bars later
  let px  = valuewhen(ph, close[n]) in           // this pivot's price
  let osc = valuewhen(ph, rsi(close, 14)[n]) in  // and its RSI
  px > valuewhen(ph, px[1]) and osc < valuewhen(ph, osc[1])

mark bearDiv(5) "bearish divergence"
```

A higher high in price against a lower high in RSI — which means the recipe has to reach **one pivot
back**, and that is the part worth stealing. `valuewhen(ph, px[1])`: at the bar where a pivot
confirms, `px` has just taken this pivot's value, so `px[1]` still holds the **previous** one —
sampling it exactly there, and holding it, is how you compare two successive pivots.

`valuewhen` has no occurrence argument, and `ph[1]` is not a substitute for one: it delays the
*signal* by a bar, not by a pivot.

Pivots are **confirmed** pivots — they carry a lag, which is why the price of the pivot is
`close[n]` and not `close`, and they are final once emitted. A pivot that mutated until confirmation
would be a repaint, and there is no way to write one.

## Boolean streams and their outputs

*Off the chart: a boolean stream drives a mark, an alert or an assert. The predicate happens to be
a trading setup here; any condition over any series reaches an output the same way.*

```flux
cross = close cross_up ema(close, 50)

mark  cross "crossed at {fmt.price(close)}"
alert cross "EMA-50 crossed up"
assert rsi(close, 14) <= 100 "rsi is bounded"     // a self-check; `na` during warm-up passes
```

A multi-condition setup reads as one expression, because that is what it is:

```flux
setup = close > ema(close, 200)
    and rsi(close, 14) < 35
    and volume > sma(volume, 20) * 1.5
    and in_session("09:30-16:00 America/New_York")

mark setup { shape: triangle }

// ✗ mark setup { shape: triangle, color: up }   — [ErrArg]: `color:` is a `plot` channel; a mark has none
```

## Clocks and resampling

*Off the chart: `@` reads a stream on a coarser clock, taking its last closed unit. In charting
the clocks are timeframes; the eliminator is the same for any nested cadence — a daily roll-up of
an hourly log, a per-session summary of a per-event stream.*

```flux
// paint the bars by the daily trend, on whatever chart you are looking at
color bars: if close > ema(close, 200) @ tf("1d") then up else down

// a higher-timeframe oscillator, shown here
plot rsi(close, 14) @ tf("4h")

// a miniature of the daily series, in the corner
sparkline close @ tf("1d") { at: (screen.right - 24px, screen.top + 24px) }
```

Each of these reads the **last closed** unit of the coarser clock. The value a bar showed
yesterday is the value it shows today.

## Multiple sources

*Off the chart: `series(…)` names one more stream and the dimensional algebra keeps them honest —
a ratio types, a raw sum of two bases does not. In charting the sources are instruments; the same
rule aligns any two ordered streams. A **fixed** set of them is first-class; an unbounded universe
is a bounded map-reduce, not a free scan (see [collections](../fdk/collections.md)).*

```flux
btc = series("BTC-USD")
eth = series("ETH-USD")

plot btc.close / eth.close                                       // ratio — relative strength
plot stat.correl(returns(btc.close), returns(eth.close), 30)     // osc(-1,1)

// ✗ plot btc.close + eth.close     — [ErrDim]: different bases
// ✗ plot btc.close + series("BTC-EUR").close   — [ErrDim]: a dollar is not a euro
```

## State

*Off the chart: `scan` is a reducer over a stream and `variant` + `match` is a state machine. The
ratchet and the trend flip below are trading examples of one general thing — carrying bounded
state forward one step at a time, over any ordered input.*

```flux
// a stop that ratchets and never loosens
def trail(mult) =
  let stop = close - mult * atr(14) in
  scan(stop, (prev) -> math.max(prev, stop))

plot trail(3)
```

A mode, as a variant and a `match`:

```flux
variant Trend { Up | Down }

def step(p, n) = match p.dir {
  Up   -> if close < p.ref - atr(n) then { dir: Trend.Down, ref: close } else p
  Down -> if close > p.ref + atr(n) then { dir: Trend.Up,   ref: close } else p
}

def flip(n) = scan({ dir: Trend.Up, ref: close }, (p) -> step(p, n))

color bars: match flip(14).dir { Up -> up ; Down -> down }
```

Note the `def step` pulled out of the `scan(…)` call: a `match` written *inside* a call's
parentheses needs explicit separators between its arms, and lifting it out is the readable fix.

## Canvas

### A comet

```flux
circle { at: (bar.i, spring(close)), r: 6, glow: 16, trail: 24 }
```

### Fireworks on a breakout

```flux
on close cross_up highest(close, 250)[1] -> burst(40) ring { at: (bar.i, close), r: 6 -> 24, opacity: 100% -> 0%, life: 2s }
```

### A heartbeat

```flux
on every(1 bar) -> spawn ring { at: (bar.i, close), r: 4 -> 20, opacity: 80% -> 0%, life: 900ms }
```

### A trend aurora

```flux
backdrop { fill: mix(down, up, norm(ema(close, 50) - ema(close, 200))) }
```

### A session highlight

```flux
backdrop { fill: token.grid, opacity: 8% } when in_session("09:30-16:00 America/New_York")
```

### Auto support and resistance

```flux
group {
  line { at: (bar.i, valuewhen(pivot_high(close, 5, 5), close[5])), w: screen.w, stroke: down }
  line { at: (bar.i, valuewhen(pivot_low(close, 5, 5),  close[5])), w: screen.w, stroke: up }
}
```

The last confirmed swing high and the last confirmed swing low, each held until the next pivot
replaces it.

Why not the last *four* pivots? Because a window is a window over **bars**, not over pivots:
`window(valuewhen(ph, close), 4)` takes four bar-samples of a step-held series, and between two
pivots that is the same level, four times over. A sparse series — N pivots, however far apart they
fall — is not a window at all. It is a **representation with a declared `maxPivots`**, the same
bounded pattern as Point & Figure further down this page. An unbounded list of pivots is not
something you can ask for, and that is the totality rule doing its job.

## Transitions

```flux
on switch(asset) -> morph chart over 500ms { ease: inOutCubic ; stagger: 0.3 ; surplus: collapse }
on click        -> focus(view, at: (bar.i, close), zoom: 2.0, over: 600ms, ease: outBack(1.2))
replay from close cross_up ema(close, 200) over 8s
```

`replay from` takes a **signal**, not a bar: you replay from *the moment something became true*, and
the engine finds the bar. A replay anchored to an ordinal would mean something different on every
chart it ran on.

## The forming unit

*Off the chart: `live()` reads the unit still forming — the bar in charting, the open window of any
stream — and the firewall lets it reach the screen and nothing that decides.*

```flux
plot live(ema(close, 20))                  // ✓ display only — updates within the forming bar
// ✗ alert live(ema(close, 20)) > 100      — [ErrFirewall]: a decision may not read a forming value
// ✗ plot ema(live(close), 20)             — [ErrFirewall]: analysis may not consume it; live must be outermost
```

The first line is flagged **non-replayable** in the guarantees panel — visibly, at the moment you
make the trade.

## Money and exactness

```flux
qty    = 3d                                  // decimal(scale 0) — the glued `d` makes it exact
px     = 41.25d                              // decimal(scale 2)
gross  = qty * px                            // `×` sums the scales → decimal(scale 2)
fee    = decimal.round(gross * 0.001d, 2)    // to 2 decimals, half-even, deterministic

// ✗ plot toFloat(fee) + fee                 — [ErrRepr]: an f64 and a decimal do not mix
```

Rounding is not a mode you pick: `decimal.round` is **half-even and pinned**, one routine shared by the
interpreter, the compiled module and the server — because a rounding that differed by engine would
put two machines a cent apart, and byte-determinism would be a word.

## Text

```flux
sym = "BTC-USD"
mark close cross_up ema(close, 50) "{sym} {fmt.price(close)} ({fmt.pct(change(close, 1) / close[1])})"
```

A message slot takes a **string literal**, never a binding that happens to hold one. The label is
therefore written where it is read.

Interpolation is a formatter call, and the formatter is pinned — so the label reads the same on
every engine.

## Calendar

```flux
expiry = time + time.months(3)      // period — calendar, DST-aware
cutoff = time + 86400s              // duration — exactly 24 hours, DST or not

// ✗ plot time.days(1) + 86400s      — [ErrRepr]: a calendar span and a machine span do not add
```

"One day" and "24 hours" are different things twice a year, and the type system knows which one you
meant. A **period** is built from `time.*` and resolved against a calendar; a **duration** is a
literal carrying an `s` or `ms` suffix, and is exactly as long as it says.

## An application

```flux
variant Msg { Tick | Reset | Got(v: num) }

app watch {
  capabilities: [ clock, chart:read, sfx ]

  init(p)        = { n: 0, last: na }
  update(m, msg) = match msg {
                     Tick   -> { model: m with { n: m.n + 1 }, cmds: [] }
                     Reset  -> { model: m with { n: 0 },       cmds: [ PlaySfx("reset") ] }
                     Got(v) -> { model: m with { last: v },    cmds: [] }
                   }
  view(m)        = row {
                     text("ticks: {m.n}")
                     text("rsi: {fmt.num(m.last)}")
                     button("reset", Reset)
                   }
  subs(m)        = [ OnTick(1000, Tick), OnSeries("rsi", Got).throttle(200) ]
}
```

Everything ambient arrives as a message; every effect leaves as data. Which is why an application is
tested at **four grains** — *step* (one `update`), *trace* (a `fold` over a literal list of
messages), *view* (a snapshot of the view tree) and *property* (an invariant asserted over a
generated trace) — all of them assertions over pure functions, with no mock anywhere. The first two:

```flux
assert update({ n: 0, last: na }, Tick) == { model: { n: 1, last: na }, cmds: [] }
```

That is the *step* grain. The *trace* grain folds a **literal list of messages** through the same
`update` — `assert fold(init(p), [ Tick, Tick, Reset ]) == { n: 0, last: na }` — and the literal
list is the whole point: it *is* the mock. There is no `Sub` to stub, no clock to fake, no network
to intercept, because none of them ever reach `update`. They only ever produced messages, and a
message is a value you can type out by hand.

## Islands

An **island** is a Flux `<div>` the real engine paints inside an ordinary web page — the live half
of a static HTML shell. None of the three below reads a price series; the flagship's chart is one
island shape among several.

### A standalone scene

A scene needs no chart under it. In `screen.*` space — viewport pixels, not the price axis — the
same primitives and animation verbs make a self-contained visual:

```flux
circle { at: (screen.cx, screen.cy), r: 40, glow: 20, stroke: up }
on every(1s) -> spawn ring { at: (screen.cx, screen.cy), r: 8 -> 64, opacity: 70% -> 0%, life: 1200ms }
```

A scene is a value of kind `ui` whatever it draws — a chart overlay, a dashboard tile, a 3-D view
or this pulse. What differs is the coordinate space, and the compiler tracks it: a `price` mixed
with a `screen` pixel in one coordinate is `[ErrDim]`, so there is no geometrically incoherent scene.

### A non-chart application

An application need not touch a chart either. This one carries a counter and a clock, and its
manifest declares no chart capability at all:

```flux
variant Msg { Tick | Bump }

app timer {
  capabilities: [ clock, sfx ]

  init(p)        = { n: 0 }
  update(m, msg) = match msg {
                     Tick -> { model: m with { n: m.n + 1 },  cmds: [] }
                     Bump -> { model: m with { n: m.n + 10 }, cmds: [ PlaySfx("bump") ] }
                   }
  view(m)        = col {
                     text("count: {m.n}")
                     button("+10", Bump)
                   }
  subs(m)        = [ OnTick(1000, Tick) ]
}
```

The capability list is `clock` and nothing else — no `chart:read`, no network — and the same TEA
(The Elm Architecture) core drives it: everything ambient arrives as a message, every effect
leaves as inert data. The plane does not know or care whether a chart is anywhere near it.

### Typed style props, not a CSS string

Visual richness on an island arrives as **typed values**, never as a string the script hands over:

```flux
rect { at: (screen.cx, screen.cy), w: 120px, h: 48px, fill: token.grid, stroke: up, opacity: 90% }

// ✗ rect { style: "border-radius: 8px; box-shadow: 0 0 12px" }   — there is no style string to hand over
```

`fill`, `stroke`, `opacity` and the `px` lengths are each a bounded, kind-checked value the host
validates and applies. A raw style string is not filtered here — it is **inexpressible**: no
constructor produces one, and the lexer carries no such literal, so the one injection surface a UI
language exposes is structurally absent, not guarded. See
[display · typed style props](../fdk/display.md#typed-style-props-not-a-style-string).

## A representation — a chart type as a script

```flux
representation pnf(box, rev) {
  transform:      rebin(close, box, rev)   // re-bin price into X/O columns
  render:         column { at: (clock.index, lo), h: hi - lo, fill: if dir == 1 then up else down }
  reduce:         cols.merge()             // the column-correct decimator
  liveReduce:     cols.last()              // extend the head column, or reverse → append
  updateLastUnit: cols.patch()            // mutate the head column in place
  persistKey:     "pnf-v1"                 // a price + box-ordinal anchor
}
```

All six hooks are **mandatory and carry a value** — there is no eliding one behind a comment. A
representation that could not say how it decimates, or how it extends its head unit live, would not
be a chart type; it would be a chart type's first half.

The type system forces the physics: `box` **must** be a `level` (a displacement), because
`anchor + count * box` only types that way. Model the box as a price and the compiler refuses —
which is the moment you learn something about Point & Figure.

## Things that do not compile, and why

```flux
close + rsi(close, 14)        // ✗ [ErrDim]      — a point plus a dimensionless number
close[-1]                     // ✗                — there is no negative index; the future has no syntax
window(close, len)            // ✗ [ErrTotal]     — a window bound must be a constant
close @ renko(50) @ tf("1d")  // ✗                — one clock per series in v1
w.filter((x) -> x > 0)        // ✗                — a data-dependent length would break totality;
                              //                    use `vec.where(w, (x) -> x > 0)` — same length, `na` where false
match dir { 1 -> up }         // ✗                — `dir` is a scalar; discriminate it with `==`
```

Each of these is a design decision you can read about, not a limitation you have to work around
blindly: [kinds](../reference/kinds.md), [time and state](../reference/time-and-state.md),
[the four planes](../book/04-the-four-planes.md).

## See also

- [Getting started](../book/03-getting-started.md) — the guided version of the first few recipes.
- [FDK overview](../fdk/index.md) — the namespaces these recipes draw on.
- [Kinds](../reference/kinds.md) — why the rejected examples are rejected.
- [Canvas](../reference/canvas.md) — the signal algebra behind the moving ones.
- [App plane](../reference/app-plane.md) — the full contract behind the application.
- [display](../fdk/display.md) — `viz.*`, for data that is not a price series.
