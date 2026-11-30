# The CANVAS plane

The canvas plane is where a program *shows* things, and what it produces is an **island**: a
live, interactive `<div>` the host paints inside an ordinary web page — one language in the
place of a UI framework, a charting library and a 3-D library. The output is host-painted and
**GPU-native** — WebGPU for the scene graphics, the
`world3D` space for 3-D — with zero JavaScript per frame, and it is safe to render even when its
author is a stranger, because neither a primitive nor a property can name markup, a URL, or a raw
byte.

The plane runs on the frame. It is allowed to use screen space, wall-clock time and randomness,
and it may read everything the analysis plane computed — while being structurally unable to write
back into it.

The mechanism is general. The same `scene{}`, the same signal-valued properties and the same
closed primitive set draw a dashboard, a data-visualisation, a 3-D world and a game's heads-up
display; the chart overlay — anchored in `bar.i` and `price` — is the flagship instantiation and
serves as the running illustration through this page.

It has one axiom, and the axiom is the whole design:

> **Every property is a signal.** A constant, a data value and an animation are the same kind of
> thing. There is therefore **no animation API** — animating a property means giving it a signal
> that varies, exactly as plotting a value means giving it one that does.

```flux
dot { at: (bar.i, close), r: 4 }                    // a constant radius
dot { at: (bar.i, close), r: 2 + norm(volume) * 8 } // a data-driven radius
dot { at: (bar.i, close), r: tween(2 -> 10, 400ms) }// an animated radius
```

Three programs, one property model, one algebra.

> **A note on the samples.** Flux has no expression-statements, so a bare expression is not a
> program. The lines marked `✗` on this page are therefore **expression fragments**: they exist to
> show what the *kind rules* refuse, not what the parser accepts. Every unmarked line is a legal
> statement.

## The four axes

A canvas program is organized along four orthogonal axes: **spaces** (where a coordinate lives),
**signals** (what a property is), **events → actions** (what interaction does), and
**composition** (how elements are grouped and repeated).

### 1. Spaces — the coordinate derives its axis from its kind

| You write | The axis it lands on |
|---|---|
| `price` | the price axis |
| `time`, `bar.i` (`barindex`) | the time / ordinal x axis |
| `screen.cx`, `screen.w`, … | viewport pixels |
| `pane`, `ratio` | a sub-pane fraction |
| `z` (`depth`) | the depth axis — projected in 3-D, flattened in 2-D |

Mixing two spaces inside one coordinate is `[ErrDim]` at compile time. **A geometrically
incoherent scene is not expressible.**

```flux
dot  { at: (bar.i, close), r: 4 }                    // the time axis × the price axis
line { at: (bar.i, ema(close, 200)), w: screen.w, stroke: token.grid }
dot  { at: (bar.i, close + volume) }                 // ✗ [ErrDim] — price + volume: two axes, one coordinate
```

The exception that everyone needs — pinning a label eight pixels above a candle — is the
**composite anchor**. Written `high + 8px` inside a coordinate, it is a *two-component coordinate
constructor* — a data anchor plus a pixel offset — and **not** an arithmetic sum across sorts. The
two components keep their own axes and are never added to one another; the `+` is the constructor's
notation, not the operator.

The pixel part must be a **const**. A screen-derived offset (`screen.h * 0.05`) would make the
whole position screen-dependent, and the position is one of the things that must stay
deterministic. [display](../fdk/display.md#coordinates) states the same rule from the renderer's
side.

### 2. Signals — the generators and the combinators

| Family | Members |
|---|---|
| **Generators** | `tween(a -> b, d, ease)` · `sweep(a -> b, d)` · `wave(sin\|tri\|saw, amp, T)` · `spring(target, k?)` · `noise(seed, v)` · `ramp` · `throb` |
| **Combinators** | `mix` · `lerp` · `clamp` · `norm` · `stagger` · `since` · `hold` · `pick` · `rand` |
| **Host facts** | `now()` / `clock:wall` · `screen.*` · `bar.isLast` · `chart.lastBar` |
| **The forming-bar reader** | `live(e)` — display sinks only |

The generator `spring` takes its target and an optional scalar stiffness: `spring(target)` or
`spring(target, k)`.

Every one of the "host facts" is **canvas-only**: reading it from analysis raises
`[ErrFirewall]`. That includes randomness — seeded or not:

```flux
dot { at: (bar.i, close), opacity: rand() }   // ✓ legal in canvas: per-frame presentation randomness
jitter = rand(1337)   // ✗ [ErrFirewall] in analysis — rand stays per-frame even when seeded (v1)
```

Randomness is a presentation signal — per-frame, non-replayable — and it stays on the
presentation side of the wall. **Post-v1.** A pinned integer generator — replayable,
byte-identical — that would admit `rand(seed)` into analysis is designed and deferred.

### 3. Events → actions

```flux
ema50 = ema(close, 50)
on click                    -> burst(40) ring { at: (bar.i, close), life: 2s }
on every(1 bar)             -> spawn ring { at: (bar.i, close), r: 6 -> 24, opacity: 100% -> 0%, life: 900ms }
on close cross_up ema50     -> flash
on switch(asset)            -> morph chart over 500ms
```

The event operand may be a **boolean stream** from analysis (`close cross_up ema50`), a **timer**
(`every(1 bar)`, `every(300ms)`, `every(~2s)` for a jittered period), or a **pointer event**
(`hover`, `click`, `drag`, `enter`, `exit`, `move`, `wheel`).

The action may be a spawn (`spawn`, `burst(n)`, `emit rate(r)` — all drawn from a **capped pool**
with a `life:`), a tween of a property, a bounded effect (`flash`, `bounce`, `pulse`, `shake`), or
a `set`.

Interaction on this plane stays **cosmetic**: it may spawn, tween, flash, and set presentation
properties. It cannot change a computed value, and it cannot persist anything. When you need
state that survives an event and decides *what is displayed*, you have crossed into the
[APP plane](app-plane.md) — and the language makes you say so.

### 4. Composition

```flux
group  { dot { at: (bar.i, close), r: 3 } }             // transform / blend / clip a subtree
repeat 8 as i { dot { at: (bar.i, close), r: 2 + i } }  // instancing — `i` parameterizes the shape
for lvl in window(close, 5) { dot { at: (bar.i, lvl) } }  // a comprehension over a BOUNDED collection
```

`repeat` and `for` are the two ways to make many things. Both are **bounded by construction** —
a const count, or a collection whose capacity is declared — which is what makes the instance
budget computable at compile time rather than discovered at 3 a.m. in production.

A comprehension that emits **several** shapes per element takes a brace body instead of the
arrow; the children are spliced in block order, once per element. The arrow is exactly the
one-child case — same tree, same budget (`n` elements × `k` children instances):

```flux
for lvl in window(close, 5) {
  dot  { at: (bar.i, lvl), r: 3 }
  text "{lvl}" { at: (bar.i, lvl) }
}
```

To iterate over the **indices** `0 … N−1` rather than over data, take them as a collection:
`vec.range(N)` is the vector of those indices, and the comprehension consumes it like any other.

```flux
step = atr(14)
for i in vec.range(5) { dot { at: (bar.i, close + i * step), r: 3 } }
```

The rule to remember is not that indices are unavailable — it is that **the count must be const**.
`vec.range` takes a literal, exactly as `window` and `repeat` do. A data-dependent count would make
the instance budget data-dependent, and the budget is precisely the thing that has to be known
before the first frame is drawn.

## The primitives

The set is **closed and vetted** — a script cannot invent a primitive, and therefore cannot
smuggle markup, a URL or a raw byte buffer into the renderer:

```
dot · circle · ring · rect · square · triangle · poly · line · path
text · image · svg · sparkline · backdrop
```

They share one property model: `at`, `size` / `r` / `w` / `h`, `rotate`, `fill`, `stroke`,
`width`, `opacity`, `glow`, `blend`, `z`, `life`, `color`, `trail`, `paintOrder`. The model is the
whole vocabulary — there is no per-primitive dialect on top of it. A `line` is positioned with `at`
and sized with `w` / `h`, exactly as a `dot` is; it has no endpoint properties of its own.

> **Why the set is closed.** The closedness is the pillar's safety thesis, not an aesthetic
> restriction. The one injection surface a UI language exposes — a free string that can smuggle
> markup, an off-origin URL, or a raw byte past any reviewer — is here neither *filtered* nor
> *guarded*: it is **inexpressible**. No primitive names it, no property is a style string, and
> the lexer carries no such literal; visual richness arrives instead as **typed style props** the
> host validates and applies. This is what lets an island whose author is a stranger render beside
> yours and touch nothing your logic depends on — it is why the plane is safe for user-generated
> code. [display](../fdk/display.md#typed-style-props-not-a-style-string) states the property side
> of the same closure.

A scene can also be a **value**:

```flux
def overlayOf(m) = scene {
  line { at: (bar.i, m.anchor), w: screen.w, stroke: token.grid, width: 2 }
  for lvl in m.levels { dot { at: (bar.i, lvl), r: 3, opacity: 60% } }
}
```

`scene{…}` has kind `ui`, so it can be returned from a function and handed to a window — which is
how a drawing overlay reaches a chart pane without the canvas plane and the app plane having to
know about each other.

The overlay above is the **flagship** shape, anchored in `bar.i` and `price`. The same construct
in domain-neutral `screen` space is a dashboard tile or a status indicator, and nothing about
`scene{}` changes:

```flux
def statusLamp(m) = scene {
  ring { at: (screen.cx, screen.cy), r: 24, stroke: token.grid }
  dot  { at: (screen.cx, screen.cy), r: m.size, fill: token.bull, glow: throb(0.3) }
}
```

Same kind, same signal model, same closed primitives — only the coordinate space and the values
feeding it differ.

## The performance model

You never write a render loop, and you never optimize one. The scene compiles **once**, and the
compiler **classifies every signal** and routes it:

| Class | Example | Route | Cost per frame |
|---|---|---|---|
| **static** | `stroke: token.grid` | cached — never recomputed | **0** |
| **per-bar** | `at: (bar.i, ema(close, 20))` | pre-allocated buffers; identical shapes **instanced** | O(Δ bars) |
| **per-frame, time-only** | `glow: throb(0.4)` | the **host compositor** | **0 JavaScript per frame** |

That third row is the one that matters. The properties that move the most — a glow, a pulse, a
parallax — are exactly the ones that cost nothing, because they never touch the language's
runtime at all.

Emitters (`spawn`, `burst`, `emit rate`) draw from a **capped pool** with a mandatory `life:`, so
a particle storm has a compile-time ceiling. Exceeding a scene budget — draw-list operations,
instances, or worst-case GPU work — is `[ErrSceneBudget]` **at compile time**. There is no
runtime out-of-memory, and no device reset.

## What canvas may and may not do

| May | May not |
|---|---|
| read any analysis value | write any analysis value |
| use `now()`, `screen.*`, `rand` | let any of them reach a decision |
| read the forming bar through `live()` | feed `live()` into an alert, an assertion, or a calculation |
| spawn, tween, flash, set | persist, enable another script, reconfigure the app |
| toggle the visibility of **its own** output | touch anything else's |

Everything in the right-hand column raises a compile error with an explanation — usually
`[ErrFirewall]`, and usually with the suggestion of the plane you actually wanted.

## See also

- [The four planes](../book/04-the-four-planes.md) — the firewall, and where canvas sits in it.
- [Transitions](transitions.md) — the plane that interpolates between two computed states.
- [display](../fdk/display.md) — the retained scene, the two strata, `viz.*`, panes and windows.
- [Time and state](time-and-state.md) — `live()`, clocks, and what "the forming bar" means.
- [App plane](app-plane.md) — when interaction needs to remember something.
- [color](../fdk/color.md) — tokens, explicit colours, and the perceptual interpolation.
