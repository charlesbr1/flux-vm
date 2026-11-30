# The four planes

A Flux program is not one kind of thing. Computing over an ordered stream, drawing a scene that
animates, morphing a rendering between two computed states, and running a stateful application
in an island are four different activities with four different clocks and four different sets of
rules (in charting: an indicator, a comet that eases toward the price, a chart that morphs when
the asset changes, and a pane that holds state). Most languages give you one plane and ask you
to be careful. Flux gives you four, and makes the boundary between them a property of the type
system.

![The four planes](../assets/four-planes.svg)
*Figure — the four planes and the one-way firewall.*

The payoff is a sentence worth reading twice: **a value can be animated, random, and
frame-dependent, and still be provably incapable of changing a computed number.** Not by
convention. By construction.

> **A note on the samples.** Flux has no expression-statements, so a bare expression is not a
> program. The lines marked `✗` on this page are therefore **expression fragments**: they exist to
> show what the *kind rules* refuse, not what the parser accepts. Every unmarked line is a legal
> statement.

## ANALYSIS — the plane that computes

| | |
|---|---|
| **Clock** | the data unit — it advances only on **closed** data (the bar, in charting) |
| **Guarantees** | total, causal, deterministic, sandboxed, **no-repaint** |
| **What lives here** | streaming causal computation over ordered data: the numbers a decision rests on (indicators, signals, representation transforms, in charting) |

The analysis plane is the most constrained, and therefore the most trustworthy. Everything in it
is a pure function of *the past*: delays reach backwards only, resampling reads only closed
units, feedback must cross a unit delay. What follows is not a promise but a theorem — **a value,
once produced for a step, can never change**.

```flux
plot rsi(close, 14)
plot ema(close, 20) @ tf("1h")            // a coarser clock — still causal
mark close cross_up ema(close, 50)
```

Analysis reads **nothing** from the planes above it. There is no symbol for the mouse, for the
wall clock, for the current frame, for a **style prop**, or for whether the scene is painted in
2-D or 3-D. Not "it is bad practice" — those names do not exist in the analysis namespace.

## CANVAS — the plane that shows

| | |
|---|---|
| **Clock** | the frame |
| **Allowed** | screen space, wall-clock time, randomness — explicitly outside the guarantees |
| **What lives here** | scenes, animated drawings, decoration, effects |

The canvas plane may **read** analysis. It may not write it.

```flux
circle {
  at:    (bar.i, spring(close)),   // reads analysis; the easing is cosmetic
  glow:  16 + 8 * throb(0.4),      // per-frame, time-only — the compositor owns it
  trail: 24
}

on close cross_up highest(close, 250)[1] -> burst(40) ring { at: (close), life: 2s }
```

Every property is a **signal** — a constant, a data value and an animation are the same kind of
thing here, so there is no animation API to learn. What a CANVAS block produces is a **scene**:
a typed UI *island* the host paints, and because the compiler knows which signals are
time-driven, it routes them to the host compositor — **zero JavaScript per frame** for the parts
that move the most. The scene's visual surface arrives as typed **style props**, never a CSS or
markup string the plane could smuggle a script through, which is what lets a scene render safely
even when its author is a stranger.

**GPU-native.** The paint target is host-owned, and it is a deliberate hybrid: WebGPU paints the
scene graphics in 2-D and 3-D, a Canvas 2-D path handles deterministic capture, and text stays
crisp DOM/SVG — the same scene value, however it lands.

## TRANSITION — the plane that interpolates

| | |
|---|---|
| **Clock** | the frame |
| **Rule** | it interpolates the *rendering* between two **already-computed** states |
| **Consequence** | it is cosmetic by definition — it cannot change a value, so it cannot repaint |

```flux
on switch(asset) -> morph chart over 500ms { ease: inOutCubic ; stagger: 0.3 }
on click        -> focus(view, at: (bar.i, close), zoom: 2.0, over: 600ms)
```

A transition's **settle value** — where it lands — is analysis data and lives in the oracle. Its
**trajectory** — how it gets there — is cosmetic and does not. That is why
`prefers-reduced-motion` can jump straight to the end state and change *nothing* that any
verdict depends on.

## APP — the plane that remembers

| | |
|---|---|
| **Clock** | events |
| **Shape** | a bounded `Model`, a pure `update`, a pure `view`, declarative `subs` |
| **Effects** | inert command data the host executes, under default-deny capabilities |

**Post-v1.** The APP plane is sealed in design and additive to the core; its rollout follows the
v1 language.

The other three planes cannot hold state that persists between events and decides *what is
displayed*. The APP plane adds exactly that, and pays for it with a strict recipe: everything
ambient — time, input, randomness, the network, analysis values — arrives **as a message**, and
the message journal is the single source of truth. That is what makes an application replayable,
testable without a mock, and re-executable by a server bit-for-bit.

See [App plane](../reference/app-plane.md) for the full contract.

## The firewall

One rule holds the whole design together:

> **Dependency arrows never point toward a weaker guarantee.**

Presentation may read analysis. Analysis may never read presentation. The APP plane may read
analysis (read-only, through a typed subscription) and may *orchestrate* presentation (through
commands) — but it may never write analysis either.

```
   APP  (mutable state + effects)          ← the most permissive plane
    │  reads ANALYSIS  (Sub OnSeries)              ✔ read-only
    │  orchestrates CANVAS / TRANSITION  (Cmd)     ✔
    ▼
 CANVAS / TRANSITION  (cosmetic, per frame)       ← reads ANALYSIS ✔
    ▼
 ANALYSIS  (pure, causal, no-repaint)             ← reads nothing above it ✘
```

What the firewall actually forbids is precise. These are the values that may never flow into
analysis:

| Forbidden in analysis | Why |
|---|---|
| `screen.*`, `hover`, the pointer | screen space is not data; it varies per device |
| `now()`, the wall clock | it is not replayable, and it would make a past value depend on when you looked |
| unseeded `rand`, `noise` | non-deterministic ⇒ two engines disagree |
| `live(e)` | it reads the **forming** unit — the one step that can still change (the forming bar, in charting) |

All four raise `[ErrFirewall]`, at compile time, with an explanation rather than a scolding.

> **Why this is worth a plane split rather than a lint.** A discipline you have to remember is a
> discipline you will forget at 2 a.m. under a deadline. A firewall enforced by the kind system
> is one you cannot forget: the name is not in scope, and the compiler will not let the value
> cross. That is what makes it safe to run a *stranger's* animated, random, interactive scene —
> a typed UI *island*, host-painted on the GPU, its visual surface typed **style
> props** rather than a CSS string — right next to the number your decision rests on. Two
> guarantees stack here: the firewall keeps the scene from reading your numbers, and the typed
> style surface keeps the scene from smuggling anything past the host.

## `live()` — the one exception, and why it is safe

Sometimes you want to watch a computation update *within* the forming unit of a stream — the
step still taking shape, before it closes (in charting: an indicator updating within the forming
bar). That reading is genuinely useful and genuinely non-causal, so Flux gives it a name, a
plane, and a wall:

```flux
plot live(ema(close, 20))          // ✓ display — the forming bar included, per frame
alert live(ema(close, 20)) > 100   // ✗ [ErrFirewall] — a decision may not read a forming value
rsi(live(close), 14) > 70          // ✗ [ErrFirewall] — analysis may not consume one either
```

`live(e)` re-evaluates the analysis sub-graph of `e` including the unit in formation, per frame.
Its result may flow **only** into display sinks (`plot`, `mark`, `fill`, `color bars`, a scene).
Any confirmed sink — an alert, an assertion, a value a calculation consumes — is
`[ErrFirewall]`.

Note **where** `live` sits, because the two placements are not variations on a theme. It **wraps**
the expression whose sub-graph is to be re-evaluated: `live(ema(close, 20))` asks for the average
*including the forming bar*, and lands in a display sink. Pushed inward, onto a kernel's argument
— `ema(live(close), 20)` — it stops being a display request and becomes a forming value handed to
a calculation, which is the breach itself. The firewall does not care that a `plot` is waiting at
the far end: the analysis kernel already consumed it.

Three consequences, all of which matter:

- The **confirmed** series of `e` stays byte-identical. `live()` adds a provisional view; it does
  not modify what was computed.
- `live()` is **excluded from the byte-identity oracle**, exactly as the wall clock is — so the
  guarantee that the two engines agree is untouched.
- A script that uses it is **flagged non-replayable** in the guarantees panel. You see the
  trade-off you made.

That is the general shape of every escape hatch in Flux: name it, bound it, wall it, and show
the user what it cost.

## Which plane am I on?

You never declare one. The plane is **inferred from what you write** — that is the point of
"write the maths, the machinery follows":

| You write | The plane |
|---|---|
| `plot`, `mark`, `fill`, `alert`, `assert`, an indicator expression | ANALYSIS |
| a primitive with props, `on … -> …`, `scene{…}`, `group`, `repeat` | CANVAS |
| `morph`, `focus`, `replay` | TRANSITION |
| an `app` block | APP |

And if you try to mix them in a way the firewall forbids, the compiler tells you which value
crossed which line, and what to do instead.

## See also

- [App plane](../reference/app-plane.md) — the full application contract.
- [Canvas](../reference/canvas.md) — signals, spaces, events, primitives, the performance model.
- [Transitions](../reference/transitions.md) — morph, replay, focus, and the transition descriptor.
- [Time and state](../reference/time-and-state.md) — causality, clocks, `live()` in depth.
- [Guarantees](../guides/guarantees.md) — what each plane promises, and how it is verified.
- [display](../fdk/display.md) — the two strata, and where presentation determinism ends.
